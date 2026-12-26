// Text with zero bytes, IPv6 in SPF records, icons in subtitles, endless async calls, clear parts in the GIF Editor, crops
// that are too large, TIFF files with several pages, Stop, and sound for unusual speakers. Compared with ImageMagick,
// ffmpeg and ffprobe.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolCommand } from '../fixtures.mjs';
import { imageDimensions } from '../images.mjs';
import { openStudio } from '../studio.mjs';

let folder, count = 0;
const path = (name) => {
  if (!folder) {
    folder = mkdtempSync(join(tmpdir(), 'localkit-leftovers-'));
    process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  }
  return join(folder, name);
};
const made = new Map();
const once = (name, make) => {
  if (!made.has(name)) { make(path(name)); made.set(name, path(name)); }
  return made.get(name);
};
const file = (name, contents) => once(name, (to) => writeFileSync(to, contents));
const magick = (name, ...args) => once(name, (to) => toolCommand('magick', [...args, to]));
const saved = ({ name, bytes }) => file(`${++count}-${name}`, bytes);
const good = (result) => { assert.equal(result.error, undefined); return result; };
const timeout = 240000;

export const checks = [
  {
    tool: 'encoding-detector', name: 'words with zero bytes between them are plain text, and a doubtful encoding is called likely', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const of = async (name, bytes) => good(await session.runTool('encoding-detector', { files: file(name, bytes) })).stats.Encoding;
      assert.equal(await of('words.txt', 'foo\0bar\0'), 'UTF-8');
      assert.equal(await of('settings.txt', 'k=v\0x=y\0'), 'UTF-8');
      assert.match(await of('digits.txt', Buffer.from('c1a1bcf600300031', 'hex')), /\(likely\)$/);
      assert.equal(await of('wide.txt', Buffer.from('Name;Preis\nPrénom;€ 10\n', 'utf16le')), 'UTF-16 LE');
    },
  },
  {
    tool: 'mail-auth-records', name: 'an IPv6 address alone goes into the SPF record as ip6', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const { table } = good(await session.runTool('mail-auth-records', { domain: 'example.com', spfIncludes: '2001:db8::/32\n192.0.2.1' }));
      assert.equal(table[0][2], 'v=spf1 ip6:2001:db8::/32 ip4:192.0.2.1 ~all');
    },
  },
  {
    tool: 'env-example-generator', name: 'an empty setting with a digit in its name stays below a long secret', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const { text } = good(await session.runTool('env-example-generator', { input: `SECRET=${'aB3xY7kLmN0pQrStUvWx9zA1bC2dE3fG4hI5jK6l'}\nDB2NAME=\nS3STATES=\nZ=1\n` }));
      assert.match(text, /^DB2NAME=$/m);
      assert.match(text, /^S3STATES=$/m);
    },
  },
  {
    tool: 'javascript-playground', name: 'a script can catch its own endless async calls, and an uncaught one names a line', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const run = (input) => session.runTool('javascript-playground', { input });
      const chains = {
        returned: 'async function r() { return await r() }\nr().catch(e => console.log("c", e.name));',
        listed: 'async function r() { await Promise.all([1].map(async () => r())) }\nr().catch(e => console.log("c", e.name));',
        made: 'const r = () => new Promise((done, fail) => { r().then(done, fail); });\nr().catch(e => console.log("c", e.name));',
      };
      for (const [name, code] of Object.entries(chains)) assert.equal(good(await run(code)).text, 'c InternalError', name);
      const { error } = await run('let n = 0;\n\nasync function r() { n++; await r(); }\nr();');
      assert.match(error, /^Uncaught InternalError: stack overflow \(line 3\)\. .*Look for a function that calls itself/);
      // Calls that end still work, as many as the message says.
      const [, deep] = /Async functions can go about (\d+) calls deep/.exec(error);
      assert.equal(good(await run(`async function f(n) { return n && 1 + await f(n - 1); }\nf(${deep}).then(n => console.log(n));`)).text, deep);
    },
  },
  {
    tool: 'gif-editor', name: 'clear parts of an added picture stay clear, and bars beside a solid one are white', timeout,
    async run(context) {
      const studio = await openStudio(context, 'gif-editor');
      const png = (name, ...args) => ({ name, mimeType: 'image/png', buffer: toolCommand('magick', [...args, 'png:-']) });
      await studio.choose('[data-add-frames]', [png('clear.png', '-size', '60x40', 'xc:none', '-fill', 'red', '-draw', 'rectangle 0,0 29,39'), png('solid.png', '-size', '20x40', 'xc:blue')]);
      await studio.says(/^2 frames · 60×40/);
      const { bytes } = await studio.exported(() => studio.click('[data-export]'));
      const at = (frame, x) => toolCommand('magick', [`gif:-[0-${frame}]`, '-coalesce', '-delete', frame ? '0' : '1--1', '-format', `%[hex:p{${x},20}]`, 'info:-'], bytes).toString().slice(0, 8);
      assert.match(at(0, 10), /^FF0000(FF)?$/);
      assert.match(at(0, 50), /00$/);
      assert.match(at(1, 3), /^FFFFFF(FF)?$/);
      assert.match(at(1, 30), /^0000FF(FF)?$/);
    },
  },
  {
    tool: 'image-crop', name: 'a crop that is too large says its size and what to do', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true }), large = magick('large.jpg', '-size', '9000x8000', 'xc:teal');
      for (const tool of ['image-crop', 'batch-crop']) assert.match((await session.runTool(tool, { files: large }, { timeout: 120000 })).error, /9000 × 8000 pixels.*smaller area.*Image Resizer/, tool);
      const { files } = good(await session.runTool('image-crop', { files: large, x: '100', y: '100', width: '300', height: '200' }, { timeout: 120000 }));
      assert.deepEqual(imageDimensions(files[0].bytes)[0], [300, 200]);
    },
  },
  {
    tool: 'image-convert', name: 'a TIFF with several pages gets a note that names TIFF Converter', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const pages = magick('pages.tif', '-size', '40x30', 'xc:red', 'xc:lime', 'xc:blue'), one = magick('one.tif', '-size', '40x30', 'xc:red');
      const { note, files } = good(await session.runTool('image-convert', { files: pages }));
      assert.match(note, /3 pages.*only the first.*TIFF Converter/);
      assert.equal(toolCommand('magick', ['png:-', '-format', '%[hex:p{5,5}]', 'info:-'], files[0].bytes).toString().slice(0, 6), 'FF0000');
      assert.doesNotMatch(good(await session.runTool('image-convert', { files: one })).note || '', /pages/);
      assert.equal(good(await session.runTool('tiff-converter', { files: pages })).files.length, 3);
    },
  },
  {
    tool: 'phash-duplicates', name: 'a page of text with a wider margin is a duplicate, other pages are not', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const words = 'milk bread butter apples cheese tomatoes coffee rice pasta onions sugar flour eggs salmon carrots beans soap paper lamp cable pencil water juice'.split(' ');
      const receipt = (seed, name, ...more) => magick(name, '-size', '600x900', 'xc:white', '-fill', 'black', ...Array.from({ length: 14 }, (_, i) => {
        // Bars in place of letters, so that no font is needed
        let x = 60;
        return ['-draw', Array.from({ length: 4 }, (_, k) => { const wide = 20 + words[(seed * 7 + i * 5 + k * 3) % words.length].length * 11, from = x; x += wide + 14; return `rectangle ${from},${120 + i * 48} ${Math.min(540, from + wide)},${138 + i * 48}`; }).join(' ')];
      }).flat(), ...more);
      const pages = [1, 2].map((seed) => receipt(seed, `receipt-${seed}.png`));
      for (const edge of ['36x54', '18x27']) {
        const padded = receipt(1, `receipt-1-${edge}.png`, '-bordercolor', 'white', '-border', edge);
        assert.deepEqual(good(await session.runTool('phash-duplicates', { files: [...pages, padded] })).table.map((row) => row[1]).sort(), ['receipt-1.png', `receipt-1-${edge}.png`].sort());
      }
      assert.equal(good(await session.runTool('phash-duplicates', { files: pages })).stats.Groups, '0');
    },
  },
  {
    tool: 'perceptual-duplicate-finder', name: 'Stop ends the work before the next picture', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true, init: () => {
        const before = window.createImageBitmap;
        window.opened = 0;
        // Slower, so that Stop always comes in time.
        window.createImageBitmap = async (...input) => { window.opened++; await new Promise((done) => setTimeout(done, 150)); return before(...input); };
      } });
      const photo = magick('photo.jpg', '-seed', '1', '-size', '800x600', 'plasma:tomato-steelblue');
      const page = await session.openTool('perceptual-duplicate-finder');
      await page.locator('#tool-form [name=files]').setInputFiles(Array.from({ length: 40 }, (_, i) => once(`copy-${i}.jpg`, (to) => copyFileSync(photo, to))));
      await page.locator('#tool-form button[type=submit]').click();
      await page.waitForFunction(() => window.opened > 1);
      await page.getByRole('button', { name: 'Stop', exact: true }).click({ timeout: 20000 });
      const atStop = await page.evaluate(() => window.opened);
      await new Promise((done) => setTimeout(done, 1500));
      const later = await page.evaluate(() => window.opened);
      assert.ok(later <= atStop + 1, `${later} pictures were opened, ${atStop} of them before Stop`);
    },
  },
  {
    tool: 'audio-converter', name: 'every speaker keeps its place in Opus and Ogg files', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const tones = { FL: 300, FR: 500, FC: 700, LFE: 60, BL: 900, BR: 1100, BC: 1300, SL: 900, SR: 1100 }, layouts = { hexagonal: 'FL FR FC BL BR BC', '6.1(back)': 'FL FR FC LFE BL BR BC', '5.0': 'FL FR FC BL BR' };
      const loudness = (from, channel, hertz) => Number(/mean_volume: (-?[\d.]+)/.exec(toolCommand('sh', ['-c', 'ffmpeg -hide_banner -i "$1" -af "pan=mono|c0=c$2,bandpass=f=$3:w=40,bandpass=f=$3:w=40,volumedetect" -f null - 2>&1', 'sh', from, String(channel), String(hertz)]).toString())[1]);
      for (const [layout, speakers] of Object.entries(layouts)) {
        const names = speakers.split(' ');
        const wav = once(`${layout}.wav`, (to) => toolCommand('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=${names.map((name) => `0.2*sin(2*PI*${tones[name]}*t)`).join('|')}:c=${layout}:s=48000:d=1.5`, '-c:a', 'pcm_s16le', to]));
        for (const format of ['OPUS', 'OGG']) {
          const result = saved(good(await session.runTool('audio-converter', { files: wav, format })).files[0]);
          const [channels, written] = toolCommand('ffprobe', ['-v', 'error', '-show_entries', 'stream=channels,channel_layout', '-of', 'csv=p=0', result]).toString().trim().split(',');
          const places = { '6.1': 'FL FR FC LFE BC SL SR', '5.0': 'FL FR FC BL BR' }[written]?.split(' ');
          assert.ok(places && places.length === Number(channels), `${layout} ${format}: ${written}`);
          for (const [channel, place] of places.entries()) for (const name of names) {
            const same = tones[name] === tones[place], level = loudness(result, channel, tones[name]);
            assert.ok(same ? level > -40 : level < -40, `${layout} ${format}: ${name} is at ${level} dB in ${place}`);
          }
        }
      }
    },
  },
];
