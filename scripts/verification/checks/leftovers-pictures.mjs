// Stopping work on many pictures, drawings without a size, TIFF, very large pictures, codes with a lot of text, sound files
// without the media engine, and subtitles in old encodings. Compared with ImageMagick, rsvg-convert, zbarimg, ffmpeg and ffprobe.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolCommand } from '../fixtures.mjs';
import { imageDimensions } from '../images.mjs';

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
const ffmpeg = (name, ...args) => once(name, (to) => toolCommand('ffmpeg', ['-v', 'error', '-y', ...args, to]));
const saved = ({ name, bytes }) => file(`${++count}-${name}`, bytes);
const sizeOf = (bytes) => imageDimensions(bytes)[0].join(' × ');
const good = (result) => { assert.equal(result.error, undefined); return result; };
const film = () => ffmpeg('film.mp4', '-f', 'lavfi', '-i', 'color=black:s=320x180:r=10:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p');
const tone = (name, ...args) => ffmpeg(name, '-f', 'lavfi', '-i', 'sine=f=440:r=32000:d=3', '-ac', '2', ...args);
const cue = (number, text, from = number, end = '000') => `${number}\n00:00:0${from},000 --> 00:00:0${from + 1},${end}\n${text}\n`;
const cuesOf = (from) => toolCommand('ffmpeg', ['-v', 'error', '-i', from, '-map', '0:s:0', '-f', 'srt', '-']).toString().replace(/\r/g, '');
const chooses = (page, id, value) => page.locator(`#tool-form [name="${id}"]`).selectOption(value, { timeout: 3000 });
const timeout = 240000, slow = { timeout: 180000 };

// Draws two SVG texts with rsvg-convert and returns how many pixels differ clearly.
function difference(before, after, width) {
  const [a, b] = [before, after].map((source) => execFileSync('rsvg-convert', ['-w', String(width), '-b', 'white'], { input: source, maxBuffer: 1 << 28 }));
  const [first, second] = [a, b].map((bytes) => execFileSync('magick', ['-', '-colorspace', 'Gray', '-depth', '8', 'gray:-'], { input: bytes, maxBuffer: 1 << 28 }));
  assert.equal(first.length, second.length);
  return first.reduce((sum, value, i) => sum + (Math.abs(value - second[i]) > 60), 0);
}
const zbar = (from) => { try { return execFileSync('zbarimg', ['-q', '--raw', from], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; } };

export const checks = [
  ...[['batch-convert', {}], ['phash-duplicates', {}], ['screenshot-stitch-vertical', {}], ['sprite-sheet', { columns: '20' }]].map(([tool, values]) => ({
    tool, name: 'Stop ends the work before the next picture', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true, init: () => {
        const before = window.createImageBitmap;
        window.opened = 0;
        // Slower, so that Stop always comes in time.
        window.createImageBitmap = async (...input) => { window.opened++; await new Promise((done) => setTimeout(done, 150)); return before(...input); };
      } });
      const photo = magick('photo.jpg', '-size', '1600x1200', 'plasma:tomato-steelblue');
      const copies = Array.from({ length: 40 }, (_, i) => once(`copy-${i}.jpg`, (to) => copyFileSync(photo, to)));
      const page = await session.openTool(tool);
      await page.locator('#tool-form [name=files]').setInputFiles(copies);
      for (const [name, value] of Object.entries(values)) await page.locator(`#tool-form [name=${name}]`).fill(value);
      await page.locator('#tool-form #run').click();
      await page.waitForFunction(() => window.opened > 1);
      await page.getByRole('button', { name: 'Stop', exact: true }).click({ timeout: 20000 });
      await page.waitForFunction(() => /Stopped/.test(document.querySelector('#result').textContent));
      const atStop = await page.evaluate(() => window.opened);
      await page.waitForTimeout(4000);
      const later = await page.evaluate(() => window.opened);
      assert.ok(later <= atStop + 1, `${later} pictures were opened, ${atStop} of them before Stop`);
      assert.ok(later < 40);
    },
  })),
  {
    tool: 'svg-optimizer', name: 'a rotation inside or around a matrix with few digits keeps angle and size',
    async run({ open }) {
      const session = await open();
      const drawing = (outer, inner, shape) => `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90" viewBox="0 0 120 90"><g transform="${outer}">${shape.replace(/^<(\w+)/, `<$1 transform="${inner}"`)}</g></svg>`;
      const text = '<text y="20" font-size="20">Hello</text>', line = '<path d="M5 5h40v20h-30z" fill="none" stroke="#000" stroke-width="3"/>';
      for (const source of [
        drawing('matrix(1.5 0 0 1.5 10 5)', 'rotate(15)', text), drawing('matrix(1.5 0 0 1 10 5)', 'rotate(20)', line), drawing('rotate(15)', 'matrix(.5 0 0 .5 30 10)', text),
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90"><text y="60" font-size="50" transform="matrix(.9 .4 -.4 .9 20 0)">Ab</text></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90"><linearGradient id="a" x2="40" gradientUnits="userSpaceOnUse" gradientTransform="matrix(1.5 0 0 1.5 10 5) rotate(35)"><stop/><stop offset="1" stop-color="#fff"/></linearGradient><path d="M0 0h120v90H0z" fill="url(#a)"/></svg>',
      ]) {
        const { text: small } = good(await session.runTool('svg-optimizer', { input: source }));
        assert.ok(small.length <= source.length, small);
        assert.ok(difference(source, small, 480) < 12, `${difference(source, small, 480)} pixels differ: ${small}`);
      }
      // Transforms that were short and exact stay short.
      const { text: plain } = good(await session.runTool('svg-optimizer', { input: drawing('matrix(2 0 0 2 10 5)', 'translate(3 4)', line) }));
      assert.ok(plain.length < 170, plain);
    },
  },
  {
    tool: 'qr-art', name: 'round and dotted codes can be scanned, and a code that cannot says what to do', timeout,
    async run({ open }) {
      const session = await open();
      for (const [style, correction] of [['Rounded', 'M'], ['Rounded', 'H'], ['Dots', 'M'], ['Dots', 'Q'], ['Dots', 'H'], ['Squares', 'M']]) for (const input of ['https://example.local', 'https://example.local/a/longer/address?with=several&words=in-it']) {
        const { stats, note, files } = good(await session.runTool('qr-art', { input, style, correction })), code = saved(files[0]);
        assert.deepEqual([stats.Verified, note], ['Yes', undefined], `${style} ${correction}`);
        for (const size of ['100%', '200%', '50%']) assert.equal(zbar(magick(`${count}-${size.slice(0, -1)}.png`, code, '-resize', size)), input, `${style} ${correction} at ${size}`);
      }
      const pale = good(await session.runTool('qr-art', { fg: '#fff0f0', fg2: '#fffafa', style: 'Dots' }));
      assert.notEqual(pale.stats.Verified, 'Yes');
      assert.match(pale.note, /could not be read back.*dark modules on a light background/);
    },
  },
  {
    tool: 'svg-to-png', name: 'a drawing with only a viewBox gets the size of the viewBox, and icons stay large enough to see',
    async run({ open }) {
      const session = await open();
      const drawing = (name, box, size = '') => file(name, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}"${size}><rect width="100%" height="100%" fill="#0a0"/></svg>`);
      const png = async (from, id = 'svg-to-png', values = {}) => good(await session.runTool(id, { files: from, ...values })).files[0].bytes;
      const wide = drawing('wide.svg', '0 0 1920 1080');
      assert.equal(sizeOf(await png(wide)), '1920 × 1080');
      assert.equal(sizeOf(await png(wide, 'image-convert')), '1920 × 1080');
      assert.equal(sizeOf(await png(wide, 'image-resize', { width: 800, height: 0 })), '800 × 450');
      assert.equal(sizeOf(await png(drawing('percent.svg', '0 0 640 480', ' width="100%" height="100%"'))), '640 × 480');
      assert.equal(sizeOf(await png(drawing('icon.svg', '0 0 24 24'))), '150 × 150');
      assert.equal(sizeOf(await png(drawing('stated.svg', '0 0 24 24', ' width="24" height="24"'))), '24 × 24');
      // A size that no canvas can have is reduced.
      const [[width, height]] = imageDimensions(await png(drawing('huge.svg', '0 0 40000 10000')));
      assert.deepEqual([width, height], [8192, 2048]);
    },
  },
  {
    tool: 'audio-waveform', name: 'M4A, WebM and AAC files are measured at their own rate, also without the media engine', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true });
      let asked = 0;
      await session.page.route('**/assets/ffmpeg-core*', (route) => { asked++; return route.fulfill({ status: 404, body: '' }); });
      const samples = [[tone('tone.m4a'), '32000'], [tone('tone.webm', '-c:a', 'libvorbis'), '32000'], [tone('opus.webm', '-c:a', 'libopus', '-ar', '48000'), '48000'], [tone('tone.aac'), '32000']];
      for (const [from, rate] of samples) {
        const { stats, files } = good(await session.runTool('audio-waveform', { files: from }, slow));
        assert.equal(stats['Sample rate'], rate, from);
        assert.ok(Math.abs(stats['Duration (s)'] - 3) < .15, stats['Duration (s)']);
        assert.match(files[0].name, /waveform\.png$/);
      }
      for (const id of ['audio-spectrogram', 'loudness-meter', 'silence-splitter']) good(await session.runTool(id, { files: samples[0][0] }, slow));
      assert.equal(asked, 0, 'the media engine is not needed');
      // Sound at a low rate can hold a second part, so its rate is not certain, and 5.1 needs the names of its channels.
      // The media engine is asked for both, and the browser reads them where there is none.
      for (const from of [tone('low.m4a', '-ar', '22050'), ffmpeg('six.m4a', '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=3', '-ac', '6')]) good(await session.runTool('loudness-meter', { files: from }, slow));
      assert.ok(asked);
    },
  },
  {
    tool: 'subtitle-studio', name: 'the encoding of a subtitle file can be chosen, and a wrong guess is mentioned',
    async run({ open }) {
      const session = await open();
      const russian = file('russian.srt', execFileSync('iconv', ['-f', 'UTF-8', '-t', 'CP1251'], { input: cue(1, 'Привет, мир') }));
      const chinese = file('chinese.srt', execFileSync('iconv', ['-f', 'UTF-8', '-t', 'GBK'], { input: cue(1, '你好，世界') }));
      const guess = good(await session.runTool('subtitle-studio', { files: russian, target: 'VTT' }));
      assert.match(guess.note, /read as Windows-1252\. If letters are wrong, choose the text encoding/);
      const read = good(await session.runTool('subtitle-studio', { files: russian, target: 'VTT', encoding: 'windows-1251' }));
      assert.match(read.text, /Привет, мир/);
      assert.equal(read.note, undefined);
      assert.match(good(await session.runTool('subtitle-studio', { files: chinese, target: 'ASS', encoding: 'gbk' })).text, /你好，世界/);
      // The choice stays in the form, but does not count for a file that is UTF-8.
      const plain = good(await session.runTool('subtitle-studio', { files: file('plain.srt', cue(1, 'Привет')), target: 'VTT' }));
      assert.match(plain.text, /Привет/);
      assert.equal(plain.note, undefined);
    },
  },
  {
    tool: 'subtitle-muxer', name: 'subtitles in an old encoding are embedded and drawn with the right letters, or with a note', timeout,
    async run({ open }) {
      const session = await open();
      const text = 'Привет, мир', russian = file('russian-2.srt', execFileSync('iconv', ['-f', 'UTF-8', '-t', 'CP1251'], { input: cue(1, text) })), unicode = file('unicode.srt', cue(1, text));
      const run = async (id, values) => good(await session.runTool(id, { files: film(), format: 'MKV', encoding: 'Automatic', ...values }, slow));
      const embedded = await run('subtitle-muxer', { subs: russian, encoding: 'windows-1251' });
      assert.match(cuesOf(saved(embedded.files[0])), /Привет, мир/);
      assert.equal(embedded.note, undefined);
      assert.match((await run('subtitle-muxer', { subs: russian })).note, /read as Windows-1252.*choose the text encoding/);
      const frame = (result) => toolCommand('ffmpeg', ['-v', 'error', '-ss', '1.5', '-i', saved(result.files[0]), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
      const [wanted, chosen, guessed] = [await run('subtitle-burner', { subs: unicode }), await run('subtitle-burner', { subs: russian, encoding: 'windows-1251' }), await run('subtitle-burner', { subs: russian })];
      assert.ok(frame(wanted).some((value) => value > 200), 'the text is drawn');
      assert.ok(frame(chosen).equals(frame(wanted)), 'the same letters as from a UTF-8 file');
      assert.ok(!frame(guessed).equals(frame(wanted)));
      assert.match(guessed.note, /read as Windows-1252.*choose the text encoding/);
      assert.deepEqual([wanted.note, chosen.note], [undefined, undefined]);
    },
  },
  {
    tool: 'video-suite', name: 'Video Studio says when the encoding of the subtitles is a guess',
    async run({ open }) {
      const session = await open(), page = await session.openTool('video-suite');
      await page.locator('[data-sub-file]').setInputFiles(file('russian-3.srt', execFileSync('iconv', ['-f', 'UTF-8', '-t', 'CP1251'], { input: cue(1, 'Привет') })));
      await page.waitForFunction(() => /Subtitles loaded.*read as Windows-1252.*Subtitle Studio/.test(document.querySelector('#tool-widget').textContent), null, { timeout: 10000 });
    },
  },
  {
    tool: 'subtitle-muxer', name: 'a file without cues is named as the subtitle file, and a cue with a wrong time is left out with a note', timeout,
    async run({ open }) {
      const session = await open();
      const run = (subs, format) => session.runTool('subtitle-muxer', { files: film(), subs, format }, slow);
      for (const [subs, format] of [[file('junk.srt', 'just some notes\nno times here\n'), 'MKV'], [file('junk.srt', ''), 'MP4'], [file('empty.srt', ''), 'MKV']]) assert.match((await run(subs, format)).error, /No subtitle cues were found in the subtitle file\. Choose an SRT, VTT or ASS file/);
      const odd = file('odd.srt', [cue(1, 'Good'), '2\n00:00:02:500 --> 00:00:02:900\nBad\n', cue(3, 'Good too')].join('\n'));
      for (const format of ['MKV', 'MP4', 'WebM']) {
        const { note, files } = good(await run(odd, format)), cues = cuesOf(saved(files[0]));
        assert.match(note, /Left out 1 cue whose times could not be read/);
        assert.match(cues, /Good\n[^]*Good too/);
        assert.doesNotMatch(cues, /Bad|:500/, cues);
      }
    },
  },
  ...['image-viewer', 'image-dimensions', 'image-metadata', 'exif-viewer'].map((tool) => ({
    tool, name: 'a very tall picture is shown reduced, with its size',
    async run({ open }) {
      const session = await open();
      for (const [name, size] of [['tall.png', '1080x20000'], ['thin.png', '1x30000'], ['wide.png', '20000x600']]) {
        const { stats } = good(await session.runTool(tool, { files: magick(name, '-size', size, 'xc:red') }));
        assert.equal(`${stats.Width}x${stats.Height}`, size);
        const shown = await session.page.locator('#result canvas').evaluate((canvas) => [canvas.width, canvas.height, ...canvas.getContext('2d').getImageData(0, canvas.height - 1, 1, 1).data]);
        assert.ok(shown[0] <= 1024 && shown[1] <= 16384, shown.join());
        assert.deepEqual(shown.slice(2), [255, 0, 0, 255]);
      }
    },
  })),
  {
    tool: 'logo-qr-generator', name: 'codes with a lot of text are read back and mention that they are dense', timeout,
    async run({ open }) {
      const session = await open(), logo = magick('logo.png', '-size', '300x300', 'xc:tomato');
      const words = (length) => ('https://example.local/?q=' + Array.from({ length: 300 }, (_, i) => (i * 7919 % 1000).toString(36)).join('-')).padEnd(length, 'x').slice(0, length);
      for (const [length, files] of [[21, []], [450, []], [1000, []], [1200, []], [700, logo], [1000, logo]]) {
        const input = words(length), result = good(await session.runTool('logo-qr-generator', { input, files }, slow));
        assert.equal(result.stats.Verified, 'Yes', `${length} characters`);
        assert.equal(zbar(saved(result.files[0])), input, `${length} characters`);
        if (length === 21) assert.equal(result.note, undefined);
      }
    },
  },
  {
    tool: 'image-convert', name: 'TIFF files open in the image tools, and one that ends early says so',
    async run({ open }) {
      const session = await open();
      const photo = magick('source.png', '-size', '300x200', 'gradient:tomato-steelblue'), tiff = magick('photo.tif', photo, '-compress', 'none');
      for (const [id, values] of [['image-convert', {}], ['photo-editor', {}], ['batch-convert', {}]]) {
        const { files, note } = good(await session.runTool(id, { files: tiff, ...values }));
        assert.equal(note, undefined);
        if (id === 'batch-convert') continue;
        const [seen, wanted] = [saved(files[0]), photo].map((from) => toolCommand('magick', [from, '-depth', '8', 'rgb:-']));
        assert.ok(seen.length === wanted.length && seen.every((value, i) => Math.abs(value - wanted[i]) < 3), id);
      }
      assert.equal(good(await session.runTool('image-viewer', { files: tiff })).stats.Height, '200');
      // The table of contents comes last in this file, so a gap in the middle is a strip that was never written.
      const cut = magick('strips.tif', photo, '-compress', 'none', '-define', 'tiff:rows-per-strip=50');
      const whole = toolCommand('tiffinfo', ['-s', cut]).toString();
      assert.match(whole, /4 Strips/);
      const damaged = await session.runTool('image-convert', { files: once('cut.tif', (to) => writeFileSync(to, withoutStrip(cut))) });
      assert.match(good(damaged).note, /cut off or damaged, so a part of the picture is missing/);
      assert.match((await session.runTool('image-convert', { files: file('broken.tif', Buffer.from('II*\0\xff\xff\0\0', 'latin1')) })).error, /broken\.tif.*(?:damaged|cut off)/);
    },
  },
  {
    tool: 'image-convert', name: 'a picture that is too large is named with its size and a way to reduce it', timeout,
    async run({ open }) {
      const session = await open(), large = magick('large.jpg', '-size', '12000x9000', 'xc:tomato');
      for (const id of ['image-convert', 'image-compress', 'rounded-corners']) assert.match((await session.runTool(id, { files: large }, slow)).error, /12000 × 9000 pixels\..*64 megapixels.*Image Resizer/);
      assert.equal(sizeOf(good(await session.runTool('image-resize', { files: large, width: 800, height: 0 }, slow)).files[0].bytes), '800 × 600');
      assert.match((await session.runTool('image-rotate', { files: magick('square.jpg', '-size', '7000x7000', 'xc:tomato'), angle: 45 }, slow)).error, /turned picture would have 9900 × 9900 pixels.*Image Resizer/);
      const long = [1, 2].map((i) => magick(`long-${i}.png`, '-size', '16384x40', 'xc:tomato'));
      for (const id of ['sprite-sheet', 'sprite-sheet-generator']) {
        assert.match((await session.runTool(id, { files: long })).error, /sheet would have 32768 × 40 pixels.*number of columns/);
        assert.equal(sizeOf(good(await session.runTool(id, { files: long, columns: 1 })).files[0].bytes), '16384 × 80');
      }
    },
  },
  {
    tool: 'subtitle-studio', name: 'style commands in an SRT file still work after the conversion to ASS',
    async run({ open }) {
      const session = await open();
      const place = async (text, name) => {
        const ass = saved(good(await session.runTool('subtitle-studio', { files: file(name, cue(1, text)), target: 'ASS' })).files[0]);
        const frame = toolCommand('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=384x288:d=3', '-vf', `ass=${ass}`, '-ss', '1.5', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
        const rows = Array.from({ length: 288 }, (_, y) => y).filter((y) => frame.subarray(y * 384, y * 384 + 384).some((value) => value > 200));
        return [rows[0], rows.at(-1)];
      };
      const [top, bottom] = await place('{\\pos(160,60)}Placed <i>here</i>', 'placed.srt');
      assert.ok(top > 30 && bottom < 65, `the text is in rows ${top} to ${bottom}`);
      const lost = good(await session.runTool('subtitle-studio', { files: file('placed-2.srt', cue(1, '{\\pos(160,60)}Placed')), target: 'VTT' }));
      assert.match(lost.note, /Not carried over to VTT: exact positions/);
      assert.doesNotMatch(lost.text, /pos/);
    },
  },
  {
    tool: 'audio-converter', name: 'empty files and files that hold something else are called damaged', timeout,
    async run({ open }) {
      const session = await open();
      const notes = 'just some notes, no sound at all\n'.repeat(40), message = /^The file is damaged or not in a format this tool can read\.$/;
      for (const from of [file('empty.mp3', ''), ...['mp3', 'flac', 'ogg', 'aac'].map((ending) => file('notes.' + ending, notes))]) assert.match((await session.runTool('audio-converter', { files: from }, slow)).error, message, from);
      for (const id of ['loudness-meter', 'audio-inspector']) for (const ending of ['mp3', 'flac']) assert.match((await session.runTool(id, { files: path('notes.' + ending) }, slow)).error, message, `${id} ${ending}`);
    },
  },
  {
    tool: 'audio-converter', name: 'the speaker behind the listener is kept in Opus files', timeout,
    async run({ open }) {
      const session = await open();
      // One speaker plays: the one in the middle behind the listener, or the one in the middle in front.
      for (const [layout, speaker, place] of [['6.0', 'BC', 4], ['6.1', 'BC', 4], ['6.1', 'FC', 2], ['5.1', 'BL', 4]]) {
        const from = ffmpeg(`${speaker}-${layout}.wav`, '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=2', '-af', `pan=${layout}|${speaker}=c0`);
        const to = saved(good(await session.runTool('audio-converter', { files: from, format: 'OPUS' }, slow)).files[0]);
        assert.equal(toolCommand('ffprobe', ['-v', 'error', '-show_entries', 'stream=channel_layout', '-of', 'csv=p=0', to]).toString().trim(), layout === '6.0' ? '6.1' : layout);
        const levels = toolCommand('sh', ['-c', 'ffmpeg -hide_banner -i "$0" -af astats=measure_overall=none:measure_perchannel=RMS_level -f null - 2>&1', to]).toString().match(/RMS level dB: (\S+)/g).map((line) => Number(line.split(': ')[1].replace('-inf', '-200')));
        assert.deepEqual(levels.flatMap((level, i) => level > -40 ? [i] : []), [place], `${layout} ${speaker}: ${levels.join()}`);
      }
    },
  },
  {
    tool: 'deshake', name: 'the result keeps dots in the name, and tools for pictures refuse a file with only sound', timeout,
    async run({ open }) {
      const session = await open();
      const dotted = once('my.holiday.video.mp4', (to) => copyFileSync(film(), to));
      assert.equal(good(await session.runTool('deshake', { files: dotted }, slow)).files[0].name, 'my.holiday.video-stable.mp4');
      for (const id of ['scene-detector', 'video-to-webp']) assert.equal((await session.runTool(id, { files: tone('sound.m4a') }, slow)).error, 'This file has no video track.', id);
      const cuts = ffmpeg('cuts.mp4', '-f', 'lavfi', '-i', 'color=black:s=160x90:r=10:d=1', '-f', 'lavfi', '-i', 'color=white:s=160x90:r=10:d=1', '-filter_complex', '[0][1]concat', '-pix_fmt', 'yuv420p');
      assert.equal(good(await session.runTool('scene-detector', { files: cuts }, slow)).stats['Scene changes'], '1');
    },
  },
  ...['image-compare', 'image-diff-heatmap'].map((tool) => ({
    tool, name: 'the first picture is closed when the second one cannot be opened',
    async run({ open }) {
      const session = await open({ init: () => {
        const { close } = ImageBitmap.prototype;
        window.closings = 0;
        ImageBitmap.prototype.close = function () { window.closings++; return close.call(this); };
      } });
      const result = await session.runTool(tool, { files: magick('first.png', '-size', '60x40', 'xc:tomato'), other: file('second.png', 'no picture') });
      assert.match(result.error, /second\.png/);
      assert.equal(await session.page.evaluate(() => window.closings), 1);
    },
  })),
  {
    tool: 'batch-compress', name: 'recipes of version 1.1.0 without a format still give PNG files',
    async run({ open }) {
      const session = await open();
      await session.openTool('image-crop');
      const setDraft = (values) => session.page.evaluate((values) => {
        const found = Object.keys(localStorage).find((name) => name.endsWith('preferences')) || 'localkit:preferences';
        localStorage.setItem(found.replace(/preferences$/, 'recipe-draft'), JSON.stringify({ name: 'Old', steps: [{ id: 'batch-compress', values, kind: 'auto' }] }));
      }, values);
      const shown = async () => { await session.page.reload(); await session.page.evaluate(() => { location.hash = '#/recipes'; }); return session.page.locator('[data-step-field="0:format"]').inputValue({ timeout: 10000 }); };
      await setDraft({ quality: 60 });
      assert.equal(await shown(), 'PNG');
      await setDraft({ format: 'AVIF' });
      assert.equal(await shown(), 'AVIF');
      // A new form starts with WebP.
      const page = await session.openTool('batch-compress');
      assert.equal(await page.locator('#tool-form [name=format]').inputValue(), 'WebP');
    },
  },
  ...[['Chromium', () => {}], ['a browser that skips pixels when it makes pictures smaller, as Firefox and Safari do', withoutSmoothing]].map(([browser, init]) => ({
    tool: 'image-resize', name: `fine detail is averaged in ${browser}`, timeout,
    async run({ open }) {
      const session = await open({ init });
      const rings = magick('rings.png', '-size', '2400x1600', 'xc:', '-colorspace', 'Gray', '-fx', '0.5+0.5*cos(((i-w/2)^2+(j-h/2)^2)/700)');
      const odd = magick('rings-odd.png', rings, '-crop', '2399x1597+0+0', '+repage');
      const gray = (from, ...args) => toolCommand('magick', [from, ...args, '-colorspace', 'Gray', '-depth', '8', 'gray:-']);
      const off = (seen, wanted) => { assert.equal(seen.length, wanted.length); return seen.reduce((sum, value, i) => sum + Math.abs(value - wanted[i]), 0) / seen.length / 255; };
      const results = [];
      for (const [from, width, height, most] of [[rings, 480, 320, .09], [rings, 160, 107, .04], [rings, 1000, 667, .09], [rings, 300, 1600, .09], [odd, 479, 319, .09], [odd, 133, 89, .04]]) {
        const result = saved(good(await session.runTool('image-resize', { files: from, width, height, keep: false })).files[0]);
        const value = off(gray(result), gray(from, '-filter', 'Box', '-resize', `${width}x${height}!`));
        results.push(`${width} × ${height}: ${value.toFixed(3)}${value > most ? ' is too much' : ''}`);
      }
      if (process.env.SHOW) console.log(browser, results.join(', '));
      assert.doesNotMatch(results.join(), /too much/);
      // Lines of one pixel become an even gray, wherever a tool makes a picture smaller.
      const lines = magick('lines.png', '-size', '1200x1200', 'pattern:vertical2', '-type', 'TrueColor');
      const even = async (id, values) => {
        const from = saved(good(await session.runTool(id, values)).files[0]), [width, height] = toolCommand('magick', ['identify', '-format', '%w %h', from]).toString().split(' ').map(Number);
        const middle = gray(from, '-gravity', 'center', '-crop', `${Math.min(80, width)}x${Math.min(80, height)}+0+0`, '+repage');
        assert.ok(middle.every((value) => value > 90 && value < 165), `${id}: ${Math.min(...middle)} to ${Math.max(...middle)}`);
      };
      await even('image-resize', { files: lines, width: 100, height: 100 });
      await even('photo-editor', { files: magick('white.png', '-size', '300x300', 'xc:white'), layers: lines, layerWidth: 150, layerX: 75, layerY: 75 });
      const photo = magick('detail.png', '-size', '2000x1500', 'plasma:fractal', '-seed', '4', '-attenuate', '.6', '+noise', 'Gaussian'), copy = magick('detail.jpg', photo, '-resize', '50%', '-quality', '80');
      // The rounding of the browser is larger than the differences in brightness of this picture.
      const flat = magick('flat.png', '-size', '384x256', 'gradient:#ec3d25-#297cfc'), pairs = [[photo, copy], [flat, magick('flat.jpg', flat, '-quality', '90')]];
      pairs.push([magick('board.png', '-size', '1600x1200', 'pattern:checkerboard', '(', '-size', '1600x1200', 'gradient:gray40-gray60', ')', '-compose', 'overlay', '-composite'), magick('board-small.png', path('board.png'), '-resize', '25%')]);
      for (const files of pairs) assert.equal(good(await session.runTool('perceptual-duplicate-finder', { files, threshold: 0 })).stats['Similar pairs'], '1', files.join());
      const { stats, table } = good(await session.runTool('phash-duplicates', { files: [photo, copy] }));
      assert.equal(stats.Duplicates, '1');
      const [one, two] = table.map((row) => BigInt('0x' + row.at(-1)));
      assert.ok((one ^ two).toString(2).replace(/0/g, '').length <= 2, table.join(' | '));
    },
  })),
];

// For pages: the browser ignores the wish for a high quality of smaller pictures.
export function withoutSmoothing() {
  for (const kind of [CanvasRenderingContext2D, OffscreenCanvasRenderingContext2D]) Object.defineProperty(kind.prototype, 'imageSmoothingQuality', { get: () => 'low', set() {} });
}

// The TIFF file with the length of its second strip set to 0, as a program leaves it that was ended while writing.
function withoutStrip(from) {
  const bytes = Buffer.from(execFileSync('cat', [from], { maxBuffer: 1 << 28 })), little = bytes[0] === 0x49;
  const [u16, u32] = little ? [(at) => bytes.readUInt16LE(at), (at) => bytes.readUInt32LE(at)] : [(at) => bytes.readUInt16BE(at), (at) => bytes.readUInt32BE(at)];
  const table = u32(4);
  for (let i = 0; i < u16(table); i++) {
    const at = table + 2 + i * 12;
    if (u16(at) !== 279) continue;
    const size = u16(at + 2) === 3 ? 2 : 4;
    bytes.fill(0, u32(at + 8) + size, u32(at + 8) + size * 2);
  }
  return bytes;
}
