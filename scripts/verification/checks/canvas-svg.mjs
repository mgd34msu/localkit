// Picture tools: export formats, transparent parts, SVG cleaning, metadata removal and batches with bad files.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { processorTime } from '../browser.mjs';
import { readEntries } from '../images.mjs';
import { inWebKit, onMac } from '../other-browsers.mjs';

const folder = mkdtempSync(join(tmpdir(), 'canvas-svg-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
const at = name => join(folder, name);
const magick = (args, input) => execFileSync('magick', args, { input, maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'] });
const made = new Set();
// Creates a test picture once and returns its path.
function picture(name, ...args) {
  if (!made.has(name)) { magick([...args, at(name)]); made.add(name); }
  return at(name);
}
function file(name, contents) { writeFileSync(at(name), contents); return at(name); }
// Whether two pictures have the same pixels. assert.deepEqual() would need minutes and gigabytes to list what differs.
const sameRgba = (a, b) => rgba(a).equals(rgba(b));
const rgba = bytes => magick(['-', '-alpha', 'on', '-colorspace', 'sRGB', '-depth', '8', 'rgba:-'], bytes);
const sizeOf = bytes => magick(['identify', '-format', '%w %h\n', '-'], bytes).toString().trim().split('\n')[0].split(' ').map(Number);
const pixel = (bytes, x, y) => { const data = rgba(bytes), at = (y * sizeOf(bytes)[0] + x) * 4; return [...data.subarray(at, at + 4)]; };
const near = (actual, expected, by = 3) => assert.ok(actual.length === expected.length && actual.every((value, i) => Math.abs(value - expected[i]) <= by), `expected ${expected} but saw ${actual}`);
const alphas = bytes => rgba(bytes).filter((_, i) => i % 4 === 3);
const meanAlpha = bytes => alphas(bytes).reduce((sum, value) => sum + value, 0) / alphas(bytes).length;

const font = fileURLToPath(new URL('../../../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf', import.meta.url));
const word = (text = 'TOKEN77', name = 'token.png') => picture(name, '-size', '300x100', 'xc:none', '-fill', 'black', '-font', font, '-pointsize', '48', '-annotate', '+20+65', text);
const photo = (name = 'photo.jpg', size = '640x480') => picture(name, '-seed', '1', '-size', size, 'plasma:red-blue', '-attenuate', '.2', '+noise', 'Gaussian', '-quality', '88');
const shape = (name, draw, fill = 'black') => picture(name, '-size', '128x128', 'xc:none', '-fill', fill, '-draw', draw);
const circle = () => shape('circle.png', 'circle 64,64 64,20');
const bar = () => shape('bar.png', 'rectangle 10,50 118,78');
const triangle = () => shape('triangle.png', 'polygon 64,10 118,118 10,118');
const broken = () => file('broken.png', 'this is not a picture');

const pngChunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const head = Buffer.alloc(4), tail = Buffer.alloc(4);
  head.writeUInt32BE(data.length); tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
};
const jpegSegment = (marker, data) => Buffer.concat([Buffer.from([255, marker, data.length + 2 >> 8, data.length + 2 & 255]), data]);
const tiff = orientation => Buffer.from([73, 73, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0]);
const riff = (type, data) => { const head = Buffer.alloc(8); head.write(type); head.writeUInt32LE(data.length, 4); return Buffer.concat([head, data, Buffer.alloc(data.length & 1)]); };
const shown = async (session, bytes, mime) => session.page.evaluate(async ({ data, mime }) => {
  const image = new Image(); image.src = `data:${mime};base64,${data}`; await image.decode(); return [image.naturalWidth, image.naturalHeight];
}, { data: bytes.toString('base64'), mime });
const noFilter = () => { delete CanvasRenderingContext2D.prototype.filter; };
const only = result => { assert.equal(result.error, undefined); assert.ok(result.files.length, result.content); return result.files[0].bytes; };
const svg = (inner, attributes = 'viewBox="0 0 120 60" width="120" height="60"', before = '') => `${before}<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attributes}>${inner}</svg>`;
// How many pixels of a drawing are clearly not the same as in the reference, both drawn by rsvg-convert or given as PNG.
const drawn = input => rgba(execFileSync('rsvg-convert', ['--unlimited'], { input }));
const differing = (a, b, by = 40) => {
  assert.equal(a.length, b.length);
  let count = 0;
  for (let at = 0; at < a.length; at += 4) if ([0, 1, 2, 3].some(c => Math.abs(a[at + c] - b[at + c]) > by)) count++;
  return count;
};
const dot = `data:image/png;base64,${magick(['-size', '8x8', 'xc:#ff8800', 'png:-']).toString('base64')}`;

async function editorWith(open, path, options) {
  const session = await open(options);
  const page = await session.openTool('image-editor');
  await page.locator('[data-open]').setInputFiles(path);
  await page.waitForFunction(() => /loaded|opened|×/i.test(document.querySelector('#tool-widget [role=status]')?.textContent || '') && !document.querySelector('[data-start-panel]:not([hidden])'));
  return { session, page };
}
const editorExport = async (page, format, before) => {
  await page.evaluate(value => { const list = document.querySelector('[data-format]'); list.value = value; list.dispatchEvent(new Event('change', { bubbles: true })); }, format);
  await before?.();
  await page.evaluate(() => document.querySelector('[data-export]').click());
  await page.waitForSelector('[data-export-link] a', { state: 'attached' });
  const link = await page.locator('[data-export-link] a').evaluate(async node => ({ name: node.download, bytes: [...new Uint8Array(await (await fetch(node.href)).arrayBuffer())] }));
  return { name: link.name, bytes: Buffer.from(link.bytes), status: await page.locator('#tool-widget [role=status]').first().textContent() };
};

export const checks = [
  {
    tool: 'remove-metadata',
    name: 'LK-005 takes out every block that is not needed to draw a PNG, WebP or JPEG',
    async run({ open }) {
      const secret = Buffer.from('SECRETNOTE');
      const source = readFileSync(photo());
      const png = readFileSync(picture('plain.png', photo(), '-strip'));
      const extra = ['caBX', 'dSIG', 'prVW', 'zxIf', 'tEXt', 'eXIf'].map(type => pngChunk(type, secret));
      const webp = readFileSync(picture('plain.webp', photo(), '-strip', '-define', 'webp:lossless=true'));
      const [width, height] = [640, 480];
      const vp8x = Buffer.from([0x0c, 0, 0, 0, width - 1 & 255, width - 1 >> 8, 0, height - 1 & 255, height - 1 >> 8, 0]);
      const body = Buffer.concat([Buffer.from('WEBP'), riff('VP8X', vp8x), webp.subarray(12), riff('EXIF', secret), riff('XMP ', secret), riff('C2PA', secret)]);
      const files = [
        file('secret.png', Buffer.concat([png.subarray(0, 33), ...extra, png.subarray(33)])),
        file('secret.webp', Buffer.concat([Buffer.from('RIFF'), Buffer.from(Uint32Array.of(body.length).buffer), body])),
        file('secret.jpg', Buffer.concat([source.subarray(0, 2), jpegSegment(0xe0, Buffer.concat([Buffer.from('JFXX\0\x10'), secret])), jpegSegment(0xe1, secret), jpegSegment(0xe5, secret), jpegSegment(0xeb, secret), jpegSegment(0xfe, secret), source.subarray(2)])),
      ];
      const session = await open();
      const result = await session.runTool('remove-metadata', { files });
      assert.equal(result.files.length, 3);
      for (const [i, { name, bytes }] of result.files.entries()) {
        assert.ok(!bytes.includes('SECRETNOTE'), name + ' still contains the marker');
        assert.ok(sameRgba(bytes, readFileSync(files[i])), name + ' pixels changed');
      }
    },
  },
  {
    tool: 'remove-metadata',
    name: 'LK-038 keeps the rotation of phone photos and nothing else',
    async run({ open }) {
      const source = readFileSync(photo('small.jpg', '200x100'));
      const png = readFileSync(picture('small.png', photo('small.jpg', '200x100'), '-strip'));
      const exif = jpegSegment(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), tiff(6), Buffer.from('Camera of Ada')]));
      const files = [
        file('turned.jpg', Buffer.concat([source.subarray(0, 2), exif, source.subarray(2)])),
        file('turned.png', Buffer.concat([png.subarray(0, 33), pngChunk('eXIf', Buffer.concat([tiff(6), Buffer.from('Camera of Ada')])), png.subarray(33)])),
      ];
      const session = await open();
      for (const id of ['remove-metadata', 'metadata-scrubber']) {
        const result = await session.runTool(id, { files });
        for (const [i, mime] of ['image/jpeg', 'image/png'].entries()) {
          const { bytes } = result.files[i];
          // WebKit on Linux does not turn a PNG by what it says.
          const turned = inWebKit && !onMac && mime === 'image/png' ? [200, 100] : [100, 200];
          assert.deepEqual(await shown(session, readFileSync(files[i]), mime), turned);
          assert.deepEqual(await shown(session, bytes, mime), turned, `${id} ${mime}`);
          assert.ok(!bytes.includes('Camera of Ada'));
          assert.equal(magick(['identify', '-format', '%[EXIF:Orientation]', '-'], bytes).toString().trim(), '6', `${id} ${mime}`);
        }
        assert.equal(magick(['identify', '-format', '%[EXIF:*]', '-'], result.files[0].bytes).toString().trim(), 'exif:Orientation=6');
      }
    },
  },
  {
    tool: 'remove-metadata',
    name: 'LK-726 cleans a JPEG whose end marker is missing',
    async run({ open }) {
      const source = readFileSync(photo());
      const session = await open();
      const result = await session.runTool('remove-metadata', { files: file('cut.jpg', source.subarray(0, -2)) });
      assert.deepEqual([...only(result).subarray(-2)], [255, 217]);
      assert.ok(sameRgba(only(result), source), 'the pixels changed');
      assert.match(result.content, /cut\.jpg/);
    },
  },
  ...['image-redact', 'image-pixelate'].map(tool => ({
    tool,
    name: 'LK-013 leaves nothing of the text that was pixelated on a transparent background',
    async run({ open }) {
      const session = await open();
      const bytes = only(await session.runTool(tool, { files: word(), x: 0, y: 0, width: 300, height: 100, mode: 'Pixelate' }));
      // The sharp text consists of fully opaque black pixels. Averaged blocks have none.
      const count = data => { const all = rgba(data); let n = 0; for (let i = 0; i < all.length; i += 4) if (all[i + 3] === 255 && all[i] < 20) n++; return n; };
      assert.ok(count(readFileSync(word())) > 1500);
      assert.ok(count(bytes) < 100, count(bytes) + ' sharp pixels are left');
    },
  })),
  {
    tool: 'svg-to-png',
    name: 'LK-114 keeps style blocks, style attributes, reused shapes and embedded pictures',
    async run({ open }) {
      const source = file('styled.svg', svg(`<defs><circle id="c" cx="75" cy="15" r="12" fill="#ff00ff"/></defs><style>@import url(http://example.test/a.css);.st0{fill:#00aa00}</style>
        <rect class="st0" width="30" height="30"/><rect x="30" width="30" height="30" style="fill:#0000ff"/><use xlink:href="#c"/><use href="#c" y="30"/><image x="90" width="30" height="30" xlink:href="${dot}"/>`));
      const reference = execFileSync('rsvg-convert', ['--unlimited', source]);
      const session = await open();
      const bytes = only(await session.runTool('svg-to-png', { files: source }));
      for (const [x, y, expected] of [[15, 15, [0, 170, 0, 255]], [45, 15, [0, 0, 255, 255]], [75, 15, [255, 0, 255, 255]], [75, 45, [255, 0, 255, 255]]]) {
        near(pixel(reference, x, y), expected);
        near(pixel(bytes, x, y), expected);
      }
      near(pixel(bytes, 105, 15), pixel(reference, 105, 15), 4);
      assert.equal(pixel(bytes, 105, 15)[3], 255);
    },
  },
  ...['svg-optimizer', 'svg-tools'].map(tool => ({
    tool,
    name: 'LK-114 returns an SVG that looks like the original, without scripts and outside links',
    async run({ open }) {
      const input = svg(`<style>.a{fill:#00aa00;stroke:#ff0000;stroke-width:4px} g > .b{fill:url(#g)} rect.b{fill:#123456} #z{fill:#0000ff!important} .bad{fill:url(http://example.test/x#y)}</style>
        <linearGradient id="g"><stop offset="0" style="stop-color:#ff8800"/><stop offset="1" stop-color="#0088ff"/></linearGradient>
        <defs><path id="p" d="M0 0h20v20h-20z"/></defs><g font-size="4"><rect class="a" x="4" y="4" width="20" height="20"/><rect class="b" x="30" y="4" width="26" height="20"/>
        <rect id="z" class="a" x="62" y="4" width="20" height="20" style="fill:#ffffff;stroke:none"/><use href="#p" x="90" y="4" style="fill:#aa00aa"/></g>
        <a href="http://example.test/link" transform="translate(4 32)"><circle cx="10" cy="10" r="9" fill="#445566"/></a><script>alert(1)</script><rect class="bad" onclick="alert(2)" x="40" y="34" width="9" height="9"/><image href="http://example.test/p.png" width="9" height="9"/>`);
      const reference = execFileSync('rsvg-convert', ['--unlimited'], { input });
      const session = await open();
      const result = await session.runTool(tool, { input });
      assert.doesNotMatch(result.text, /example\.test|alert|onclick/);
      const output = execFileSync('rsvg-convert', ['--unlimited'], { input: result.text });
      const a = rgba(reference), b = rgba(output);
      let different = 0;
      for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 12) different++;
      assert.ok(different < 60, different + ' values differ from the original drawing');
      if (tool === 'svg-optimizer') assert.ok(result.text.length < input.length);
      assert.match(result.content, /Left out/);
    },
  })),
  {
    tool: 'svg-optimizer',
    name: 'LK-114 stays fast with large style blocks and deep nesting, and keeps hover rules and media queries',
    async run({ open }) {
      const rules = Array.from({ length: 1500 }, (_, i) => `.k${i} > g .m${i}:not(.x):nth-child(2n+1),.c${i}{fill:#${(i + 4096).toString(16)}00}`).join('');
      const input = svg(`<style>${rules}</style>${'<g>'.repeat(200)}${Array.from({ length: 1500 }, (_, i) => `<rect class="c${i}" x="${i % 50}" y="${i / 50 | 0}" width="1" height="1"/>`).join('')}${'</g>'.repeat(200)}`);
      const session = await open();
      const page = await session.openTool('svg-optimizer');
      let result;
      const time = await processorTime(page, async () => { result = await session.runTool('svg-optimizer', { input }); });
      assert.ok(time < 15000, `${Math.round(time)} ms`);
      assert.match(result.text, /fill="#100500"/);
      const live = await session.runTool('svg-optimizer', { input: svg('<style>@media (prefers-color-scheme:dark){.q{fill:#fff}}.q:hover{fill:red}@keyframes spin{to{opacity:0}}</style><rect class="q" width="9" height="9"/>') });
      assert.match(live.text, /prefers-color-scheme[\s\S]*:hover[\s\S]*@keyframes spin/);
      assert.match(live.text, /<rect[^>]*class="q"/);
      const moving = await session.runTool('svg-optimizer', { input: svg('<rect width="9" height="9"><animate attributeName="x" from="0" to="5" dur="1s" repeatCount="indefinite"/></rect>') });
      assert.match(moving.text, /<animate(?=[^>]*from="0")(?=[^>]*to="5")(?=[^>]*dur="1s")/);
    },
  },
  {
    tool: 'svg-to-png',
    name: 'LK-114 keeps colors from rules that name links or count positions',
    async run({ open }) {
      const session = await open();
      const drawings = {
        link: '<style>a rect{fill:red}a{stroke:blue;stroke-width:2}text a{fill:lime}</style><a xlink:href="http://example.test/"><rect x="5" y="5" width="40" height="40"/></a><text x="50" y="50" font-family="monospace" font-size="60" font-weight="bold"><a xlink:href="http://example.test/">M</a></text>',
        count: '<metadata>m</metadata><style>rect:nth-child(5){fill:red}rect:last-child{fill:#00f}</style><rect width="30" height="60"/><script>1</script><rect x="40" width="30" height="60"/><rect x="80" width="30" height="60"/>',
        first: '<style>g rect:first-child{fill:red}rect + rect{fill:lime}</style><g><metadata/><rect width="30" height="60"/><metadata/><rect x="40" width="30" height="60"/><rect x="80" width="30" height="60"/></g>',
        choice: '<style>rect:nth-child(2){fill:red}</style><switch><foreignObject requiredExtensions="http://example.test/x"/><g><rect width="30" height="60"/><rect x="40" width="30" height="60"/></g></switch>',
      };
      for (const [name, inner] of Object.entries(drawings)) {
        const source = file(name + '.svg', svg(inner)), reference = rgba(execFileSync('rsvg-convert', ['--unlimited', source]));
        const outputs = [only(await session.runTool('svg-to-png', { files: source }))];
        for (const tool of ['svg-optimizer', 'svg-tools']) outputs.push(execFileSync('rsvg-convert', ['--unlimited'], { input: (await session.runTool(tool, { files: source })).text }));
        for (const [i, output] of outputs.entries()) {
          // The letter may be of another font than in the reference, so there only the color counts.
          const [seen, wanted] = [rgba(output), reference].map(data => name === 'link' ? data.map((value, at) => (at >> 2) % 120 < 48 ? value : 0) : data);
          const different = differing(seen, wanted);
          assert.ok(different < 260, `${name}, result ${i}: ${different} pixels differ from the original drawing`);
          if (name === 'link') {
            const letter = rgba(output);
            let lime = 0;
            for (let at = 0; at < letter.length; at += 4) if ((at >> 2) % 120 >= 48 && letter[at] < 20 && letter[at + 1] > 235 && letter[at + 2] < 20) lime++;
            assert.ok(lime > 40, `result ${i}: ${lime} pixels of the letter have its color`);
          }
        }
      }
      const pseudo = await session.runTool('svg-to-png', { files: file('pseudo.svg', svg('<style>a:link{fill:red}</style><a href="http://example.test/"><rect width="60" height="60"/></a>')) });
      near(pixel(only(pseudo), 20, 20), [255, 0, 0, 255]);
    },
  },
  {
    tool: 'svg-optimizer',
    name: 'LK-114 keeps the look of rules that name elements in mixed case, and of values that depend on a group',
    async run({ open }) {
      const session = await open();
      const drawings = {
        gradient: '<style>linearGradient stop{stop-color:red}[gradientUnits] stop.z{stop-color:blue}</style><linearGradient id="g" gradientUnits="objectBoundingBox"><stop offset="0"/><stop class="z" offset="1"/></linearGradient><rect fill="url(#g)" width="120" height="60"/>',
        clip: '<style>clipPath rect{display:none}</style><clipPath id="c"><rect width="60" height="60"/><circle cx="90" cy="30" r="25"/></clipPath><rect clip-path="url(#c)" width="120" height="60" fill="green"/>',
        path: '<style>textPath{fill:red}</style><defs><path id="t" d="M5 45H115"/></defs><text font-size="40" font-weight="bold"><textPath xlink:href="#t">MMM</textPath></text>',
        flood: '<style>feFlood{flood-color:lime}</style><filter id="f"><feFlood/><feComposite in2="SourceGraphic" operator="in"/></filter><rect filter="url(#f)" x="10" y="10" width="40" height="40"/>',
        spelling: '<style>RECT{fill:red}circle{fill:lime}</style><rect width="50" height="50"/><circle cx="90" cy="30" r="25"/>',
        text: '<style>rect[data-x="a;}{:hover,b)"]{fill:red}</style><rect data-x="a;}{:hover,b)" width="50" height="50"/>',
        opacity: '<g opacity=".5"><rect opacity=".5" width="50" height="50"/></g><g style="opacity:.5"><g style="opacity:.5"><rect x="60" width="50" height="50"/></g></g>',
        mask: '<mask id="m"><rect width="120" height="60" fill="#888"/></mask><g mask="url(#m)"><g mask="url(#m)"><rect width="60" height="60"/></g></g>',
        em: '<g style="font-size:16px;font-weight:bold"><text x="4" y="40" style="font-size:2.5em">MMM</text></g>',
        percent: '<style>g{font-size:16px}.big{font-size:250%}</style><g font-weight="bold"><text class="big" x="4" y="40">MMM</text></g>',
        same: '<g font-size="1.6em" font-weight="bold"><text font-size="1.6em" x="4" y="40">MMM</text></g>',
        both: '<g font-size="60" font-weight="bold"><text font-size=".5em" x="4" y="25">MM</text><text font-size=".5em" x="4" y="55">MM</text></g>',
        inherit: '<g fill="red"><rect fill="inherit" width="50" height="50"/><rect fill="inherit" x="60" width="50" height="50"/></g>',
      };
      for (const [name, inner] of Object.entries(drawings)) {
        const input = svg(inner), result = await session.runTool('svg-optimizer', { input });
        const different = differing(drawn(result.text), drawn(input));
        assert.ok(different < 40, `${name}: ${different} pixels differ from the original drawing in ${result.text}`);
        assert.doesNotMatch(result.text, /<style/, name);
      }
    },
  },
  {
    tool: 'svg-tools',
    name: 'LK-114 names removed links, keeps links inside the file and the colors that depend on an address',
    async run({ open }) {
      const session = await open();
      const input = svg('<style>a[href*="x.test"] rect{fill:red}a:not([href*="x.test"]) circle{fill:lime}.x\\:link{fill:blue}</style><a href="https://x.test/page"><rect width="30" height="60"/></a><a href="#here"><circle id="here" cx="60" cy="30" r="20"/></a><rect class="x:link" x="90" width="30" height="60"/>');
      const png = pixel(only(await session.runTool('svg-to-png', { files: file('address.svg', input) })), 15, 30);
      near(png, [255, 0, 0, 255]);
      for (const tool of ['svg-tools', 'svg-optimizer']) {
        const result = await session.runTool(tool, { input });
        assert.ok(differing(drawn(result.text), drawn(input)) < 40, tool + ' changes the colors: ' + result.text);
        assert.doesNotMatch(result.text, /x\.test/);
        assert.ok(result.content.includes('Left out of this SVG: link addresses.'), result.content.slice(0, 300));
        const [, target] = result.text.match(/<a [^>]*href="#(\w+)"/) ?? [];
        assert.ok(target && result.text.includes(`id="${target}"`), 'the link inside the file is gone');
      }
      const inside = await session.runTool('svg-tools', { input: svg('<a href="#here"><rect id="here" width="30" height="60"/></a>') });
      assert.doesNotMatch(inside.content, /Left out/);
    },
  },
  {
    tool: 'svg-tools',
    name: 'LK-114 names what was left out of an embedded SVG, and linked style sheets, and removes every outside address',
    async run({ open }) {
      const session = await open();
      const label = '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="gold"/><foreignObject width="60" height="60"><div xmlns="http://www.w3.org/1999/xhtml">LABEL</div></foreignObject><a href="https://x.test"><g/></a></svg>';
      const input = svg(`<image width="60" height="60" xlink:href="data:image/svg+xml;base64,${Buffer.from(label).toString('base64')}"/>`);
      const linked = svg('<rect width="60" height="60"/>', undefined, '<?xml-stylesheet href="colors.css"?>');
      const address = svg('<style>.a{mask-image:image-set("https://x.test/a(b.png" 1x);fill:red}</style><rect class="a" width="60" height="60"/>');
      for (const tool of ['svg-tools', 'svg-optimizer']) {
        const result = await session.runTool(tool, { input });
        assert.ok(result.content.includes('Left out of this SVG: embedded HTML.'), result.content.slice(0, 300));
        near(pixel(execFileSync('rsvg-convert', ['--unlimited'], { input: result.text }), 30, 30), [255, 215, 0, 255]);
        assert.match((await session.runTool(tool, { input: linked })).content, /Left out of this SVG: linked style sheets\./);
        const cleaned = await session.runTool(tool, { input: address });
        assert.doesNotMatch(cleaned.text, /x\.test|image-set/);
        assert.match(cleaned.content, /Left out of this SVG: links to other files\./);
        near(pixel(execFileSync('rsvg-convert', ['--unlimited'], { input: cleaned.text }), 30, 30), [255, 0, 0, 255]);
      }
    },
  },
  {
    tool: 'svg-optimizer',
    name: 'LK-114 removes only the class names that its own style block used',
    async run({ open }) {
      const session = await open();
      const icon = (await session.runTool('svg-optimizer', { input: svg('<path class="icon-line" style="fill:none;stroke:#ff0000" d="M3 12L12 3l9 9"/><path class="icon-door" d="M9 21v-6h6v6"/>', 'class="icon icon-home" viewBox="0 0 24 24" width="24" height="24"') })).text;
      for (const part of ['class="icon icon-home"', 'class="icon-line"', 'class="icon-door"', 'stroke="red"']) assert.ok(icon.includes(part), part + ' is missing in ' + icon);
      const block = (await session.runTool('svg-optimizer', { input: svg('<style>.a,.b\\:c{fill:red}.box rect{stroke:#00f}</style><g class="box"><rect class="a hook" width="9" height="9"/><rect class="b:c" x="20" width="9" height="9"/></g>') })).text;
      assert.match(block, /class="hook"/);
      assert.match(block, /class="box"/);
      assert.match(block, /fill="red"/);
      assert.doesNotMatch(block, /<style|class="a|b:c/);
    },
  },
  {
    tool: 'svg-optimizer',
    name: 'LK-114 keeps a style block whose selectors have a namespace prefix',
    async run({ open }) {
      const session = await open();
      const prefixed = await session.runTool('svg-optimizer', { input: svg('<style>@namespace svg url(http://www.w3.org/2000/svg);svg|rect{fill:green}</style><rect width="50" height="50"/>') });
      assert.equal(prefixed.error, undefined);
      assert.match(prefixed.text, /@namespace svg url\([^)]*\);\s*svg\|rect\s*\{\s*fill:\s*green/);
      const plain = await session.runTool('svg-optimizer', { input: svg('<style>@namespace "http://www.w3.org/2000/svg";rect{fill:red}</style><rect width="50" height="50"/>') });
      assert.match(plain.text, /fill="red"/);
      const other = await session.runTool('svg-optimizer', { input: svg('<style>@namespace "http://www.w3.org/1999/xhtml";rect{fill:red}</style><rect width="50" height="50"/>') });
      assert.doesNotMatch(other.text, /fill="red"/);
    },
  },
  {
    tool: 'svg-to-png',
    name: 'LK-114 opens files with thousands of nested groups',
    async run({ open }) {
      const session = await open();
      const nested = (group, count) => svg(`${`<${group}>`.repeat(count)}<rect width="60" height="60" style="fill:#ff0000"/>${'</g>'.repeat(count)}`);
      for (const [name, text] of [['plain', nested('g', 4000)], ['moved', nested('g transform="translate(0)"', 4000)]]) {
        const source = file(`nested-${name}.svg`, text);
        near(pixel(only(await session.runTool('svg-to-png', { files: source })), 20, 20), [255, 0, 0, 255]);
        const result = await session.runTool('svg-optimizer', { files: source });
        assert.equal(result.error, undefined);
        assert.match(result.text, /fill="(red|#f00|#ff0000|rgb\(255, 0, 0\))"/);
        assert.ok(result.text.length < 400, 'groups without a purpose are left');
      }
      // The groups move the square 20 to the right and turn it by 90 degrees in the end. Browsers crash with too many levels, so groups that do more are refused.
      const steps = `<g transform="translate(20)">${'<g transform="rotate(.03)">'.repeat(3000)}<rect y="-30" width="30" height="30" style="fill:#ff0000"/>${'</g>'.repeat(3001)}`;
      const turned = only(await session.runTool('svg-to-png', { files: file('turned.svg', svg(steps)) }));
      near(pixel(turned, 35, 15), [255, 0, 0, 255]);
      assert.deepEqual([pixel(turned, 10, 15)[3], pixel(turned, 35, 45)[3]], [0, 0]);
      assert.match((await session.runTool('svg-to-png', { files: file('deep.svg', nested('g opacity=".999"', 3000)) })).error, /^This SVG has (?:3002 levels of elements inside each other\. Browsers can crash|\d+ levels of elements inside each other\. Safari leaves out what lies deeper than 512, so it was not opened\.)/);
    },
  },
  {
    tool: 'batch-convert',
    name: 'LK-114 every tool that opens an SVG says what was left out',
    async run({ open }) {
      const label = file('label.svg', svg('<rect width="60" height="60" fill="gold"/><foreignObject width="60" height="20"><div xmlns="http://www.w3.org/1999/xhtml">Label</div></foreignObject><image href="http://example.test/a.png" width="9" height="9"/><script>1</script>'));
      const parts = 'embedded HTML, pictures from outside the file, scripts.';
      const session = await open();
      for (const tool of ['svg-to-png', 'batch-convert', 'image-combine', 'image-viewer', 'favicon-generator', 'images-to-pdf', 'cursor-generator', 'image-palette']) {
        const { content } = await session.runTool(tool, { files: label });
        assert.equal(content.split('Left out of this SVG: ' + parts).length, 2, tool + ' shows ' + content.slice(0, 200));
      }
      const plain = file('plain.svg', svg('<rect width="60" height="60" fill="gold"/>'));
      const both = await session.runTool('batch-convert', { files: [plain, label] });
      assert.ok(both.content.includes('Left out of label.svg: ' + parts));
      assert.ok(!both.content.includes('plain.svg:'));
      assert.doesNotMatch((await session.runTool('image-combine', { files: plain })).content, /Left out/);
    },
  },
  {
    tool: 'svg-to-png',
    name: 'LK-463 opens files with a non-breaking space, a DOCTYPE with entities or an svg: prefix',
    async run({ open }) {
      const files = {
        'nbsp.svg': svg('<rect width="60" height="60" fill="#ff0000"/><text x="70" y="30">10 km</text>'),
        'doctype.svg': '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [<!ENTITY ns_svg "http://www.w3.org/2000/svg">]>\n<svg xmlns="&ns_svg;" width="120" height="60"><rect width="60" height="60" fill="#ff0000"/></svg>',
        'prefix.svg': '<svg:svg xmlns:svg="http://www.w3.org/2000/svg" width="120" height="60"><svg:rect width="60" height="60" fill="#ff0000"/></svg:svg>',
        'loose.svg': '<svg width=120 height=60><rect width=60 height=60 fill="#ff0000"></svg>',
      };
      const session = await open();
      for (const [name, text] of Object.entries(files)) {
        near(pixel(only(await session.runTool('svg-to-png', { files: file(name, text) })), 20, 20), [255, 0, 0, 255]);
        assert.match((await session.runTool('svg-optimizer', { files: at(name) })).text, /<svg[^>]*>[\s\S]*(#f00|red)/);
      }
    },
  },
  {
    tool: 'image-filters',
    name: 'LK-115 blurs, brightens, shifts hues and inverts in a browser without canvas filters',
    async run({ open, fixtures }) {
      const source = picture('cells.png', '-size', '160x120', 'gradient:#d04020-#2060c0', '-depth', '8');
      const jobs = [
        ['blur-image', { files: word(), amount: 40 }], ['hue-shift', { files: source, amount: 30 }], ['image-filters', { files: source, filter: 'Hue shift', amount: 60 }],
        ['photo-editor', { files: source, brightness: 160, contrast: 80, saturation: 40 }],
      ];
      const plain = await open(), without = await open({ init: noFilter });
      for (const [id, values] of jobs) {
        const a = rgba(only(await plain.runTool(id, values))), b = rgba(only(await without.runTool(id, values)));
        const original = rgba(readFileSync(values.files));
        const gap = (one, two) => { let sum = 0; for (let i = 0; i < one.length; i += 4) for (let c = 0; c < 4; c++) sum += c < 3 ? Math.abs(one[i + c] * one[i + 3] - two[i + c] * two[i + 3]) / 255 : Math.abs(one[i + 3] - two[i + 3]); return sum / one.length; };
        assert.ok(gap(b, original) > 3, id + ' changed nothing');
        assert.ok(gap(a, b) < 1.5, `${id} differs from the built-in filter by ${gap(a, b)}`);
      }
      const pdf = join(await fixtures(), 'document.pdf');
      const mean = async session => {
        const { bytes } = (await session.runTool('pdf-color-adjust', { files: pdf, mode: 'Invert' })).files[0];
        const path = file('inverted.pdf', bytes);
        execFileSync('pdftoppm', ['-r', '40', '-png', '-singlefile', path, at('inverted')]);
        return Number(magick([at('inverted.png'), '-format', '%[fx:mean]', 'info:']).toString());
      };
      assert.ok(await mean(without) < .3);
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-115 the Image Editor applies its adjustments in a browser without canvas filters',
    async run({ open }) {
      const source = picture('cells.png', '-size', '160x120', 'gradient:#d04020-#2060c0', '-depth', '8');
      const results = [];
      for (const init of [undefined, noFilter]) {
        const { page } = await editorWith(open, source, init && { init });
        await page.evaluate(() => { for (const [name, value] of [['brightness', 150], ['hue', 90]]) { const slider = document.querySelector(`[data-adj="${name}"]`); slider.value = value; slider.dispatchEvent(new Event('input', { bubbles: true })); } });
        results.push((await editorExport(page, 'image/png')).bytes);
      }
      assert.ok(Math.abs(pixel(results[1], 80, 10)[0] - pixel(readFileSync(source), 80, 10)[0]) > 20);
      for (const y of [10, 60, 110]) near(pixel(results[1], 80, y), pixel(results[0], 80, y));
    },
  },
  {
    tool: 'photo-editor',
    name: 'LK-115 brightness changes the photo but not the chosen color of the annotation',
    async run({ open }) {
      const session = await open();
      const bytes = only(await session.runTool('photo-editor', { files: photo(), brightness: 160, shape: 'Rectangle', shapeX: 30, shapeY: 30, shapeWidth: 110, shapeHeight: 70, shapeInk: '#205080', stroke: 10 }));
      near(pixel(bytes, 80, 30), [0x20, 0x50, 0x80, 255], 1);
    },
  },
  {
    tool: 'blur-image',
    name: 'LK-116 keeps an opaque photo opaque, and strength 0 changes nothing',
    async run({ open }) {
      const session = await open();
      for (const init of [undefined, noFilter]) {
        const session = await open(init && { init });
        const bytes = only(await session.runTool('blur-image', { files: photo() }));
        assert.ok(alphas(bytes).every(value => value === 255));
        const wanted = magick([photo(), '-virtual-pixel', 'edge', '-blur', '0x12.5', 'png:-']);
        const a = rgba(bytes), b = rgba(wanted);
        let sum = 0;
        for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
        assert.ok(sum / a.length < 1.5, `mean difference from ImageMagick ${sum / a.length}`);
      }
      const source = picture('cells.png', '-size', '160x120', 'gradient:#d04020-#2060c0', '-depth', '8');
      assert.ok(sameRgba(only(await session.runTool('blur-image', { files: source, amount: 0 })), readFileSync(source)), 'the pixels changed');
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-116 blurring a photo in the Image Editor keeps its borders opaque',
    async run({ open }) {
      const { page } = await editorWith(open, photo());
      await page.evaluate(() => { const slider = document.querySelector('[data-adj="blur"]'); slider.value = 12; slider.dispatchEvent(new Event('input', { bubbles: true })); });
      assert.ok(alphas((await editorExport(page, 'image/png')).bytes).every(value => value === 255));
    },
  },
  {
    tool: 'batch-compress',
    name: 'LK-196 makes photos smaller with the default settings and shows both sizes',
    async run({ open }) {
      const files = [photo(), photo('second.jpg', '800x600')];
      const before = files.reduce((sum, path) => sum + readFileSync(path).length, 0);
      const session = await open();
      const result = await session.runTool('batch-compress', { files });
      const entries = [...(await readEntries(only(result))).entries()];
      assert.ok(entries.every(([name, bytes]) => name.endsWith('.webp') && bytes.subarray(8, 12).toString() === 'WEBP'));
      const after = entries.reduce((sum, [, bytes]) => sum + bytes.length, 0);
      assert.ok(after < before);
      assert.equal(result.stats['Original bytes'], String(before));
      assert.equal(result.stats['Compressed bytes'], String(after));
    },
  },
  {
    tool: 'png-quantize',
    name: 'LK-203 keeps logos on a transparent background visible',
    async run({ open }) {
      const session = await open();
      for (const dither of [true, false]) {
        const text = only(await session.runTool('png-quantize', { files: word(), dither }));
        assert.equal(Math.max(...alphas(text)), 255);
        assert.ok(Math.abs(meanAlpha(text) - meanAlpha(readFileSync(word()))) < 2);
        const red = shape('red.png', 'circle 64,64 64,20', 'red');
        const bytes = only(await session.runTool('png-quantize', { files: red, dither, colors: '32' }));
        near(pixel(bytes, 64, 64), [255, 0, 0, 255], 12);
        assert.equal(pixel(bytes, 2, 2)[3], 0);
        const fade = picture('fade.png', '-size', '64x256', 'gradient:rgba(40,90,200,1)-rgba(40,90,200,0)');
        assert.ok(Math.abs(meanAlpha(only(await session.runTool('png-quantize', { files: fade, dither }))) - meanAlpha(readFileSync(fade))) < 3);
      }
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-302 exports JPEG with a white or chosen background instead of black',
    async run({ open }) {
      const source = picture('half.png', '-size', '200x100', 'xc:none', '-fill', 'red', '-draw', 'rectangle 0,0 99,99');
      const { page } = await editorWith(open, source);
      const white = await editorExport(page, 'image/jpeg');
      near(pixel(white.bytes, 50, 50), [255, 0, 0, 255], 4);
      near(pixel(white.bytes, 150, 50), [255, 255, 255, 255], 2);
      assert.match(white.status, /background/i);
      await page.evaluate(() => { document.querySelector('[data-export-link]').innerHTML = ''; });
      const green = await editorExport(page, 'image/jpeg', () => page.evaluate(() => { document.querySelector('[data-export-background] input').value = '#00ff00'; }));
      near(pixel(green.bytes, 150, 50), [0, 255, 0, 255], 4);
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-725 writes real WebP data in a browser that cannot encode WebP',
    async run({ open }) {
      const init = () => { const { toBlob } = HTMLCanvasElement.prototype; HTMLCanvasElement.prototype.toBlob = function (done, type, quality) { return toBlob.call(this, done, type === 'image/webp' ? 'image/png' : type, quality); }; };
      const { page } = await editorWith(open, photo(), { init });
      const { name, bytes } = await editorExport(page, 'image/webp');
      assert.equal(name, 'edited-image.webp');
      assert.equal(bytes.subarray(8, 12).toString(), 'WEBP');
      assert.deepEqual(sizeOf(bytes), [640, 480]);
    },
  },
  {
    tool: 'batch-convert',
    name: 'LK-465 goes on when one image is damaged and names it',
    async run({ open }) {
      const files = [circle(), broken(), bar()];
      const session = await open();
      for (const [id, expected] of [['batch-convert', ['circle.png', 'bar.png']], ['batch-watermark', ['circle-watermarked.png', 'bar-watermarked.png']]]) {
        const result = await session.runTool(id, { files });
        assert.deepEqual([...(await readEntries(only(result))).keys()], expected);
        assert.match(result.table.flat().join(' '), /broken\.png This PNG file could not be read\. It may be damaged\./);
      }
      const cleaned = await session.runTool('remove-metadata', { files: [circle(), broken(), photo()] });
      assert.deepEqual(cleaned.files.map(entry => entry.name), ['circle-clean.png', 'photo-clean.jpg']);
      assert.match(cleaned.table.flat().join(' '), /broken\.png/);
      for (const id of ['image-combine', 'sprite-sheet', 'thumbnail-ab-sheet']) assert.match((await session.runTool(id, { files })).content, /broken\.png/);
      assert.match((await session.runTool('batch-convert', { files: [broken()] })).content, /broken\.png/);
    },
  },
  {
    tool: 'phash-duplicates',
    name: 'LK-590 tools that look at brightness do not count transparent pixels as black',
    async run({ open }) {
      const session = await open();
      const icons = [circle(), bar(), triangle()];
      assert.equal((await session.runTool('phash-duplicates', { files: icons })).stats.Groups, '0');
      const light = [shape('light1.png', 'circle 64,64 64,20', 'white'), shape('light2.png', 'rectangle 10,50 118,78', 'white')];
      assert.equal((await session.runTool('phash-duplicates', { files: light })).stats.Groups, '0');
      const copy = picture('circle2.png', circle(), '-resize', '90%');
      assert.equal((await session.runTool('phash-duplicates', { files: [circle(), copy] })).stats.Groups, '1');
      assert.equal((await session.runTool('perceptual-duplicate-finder', { files: icons, threshold: 4 })).table.length, 0);

      const changed = Number((await session.runTool('image-diff-heatmap', { files: circle(), other: bar() })).stats['Changed pixels (%)']);
const [one, two] = [circle(), bar()].map(path => alphas(readFileSync(path)));
      const difference = one.filter((value, i) => Math.abs(value - two[i]) > 8).length / one.length * 100;
      assert.ok(changed > 20 && Math.abs(changed - difference) < .2, `${changed}% against ${difference}%`);

      const ascii = (await session.runTool('image-to-ascii', { files: circle(), width: 40 })).text;
      assert.match(ascii, /^@.* {9}.*@$/m);
      const white = (await session.runTool('image-to-ascii', { files: light[0], width: 40 })).text;
      assert.match(white, /^ +.*@{9}/m);
      const braille = (await session.runTool('braille-art-converter', { files: circle(), columns: 40 })).text;
      assert.ok(braille.includes('⣿') && braille.includes('⠀'));
      assert.match((await session.runTool('ansi-art-converter', { files: circle(), columns: 40 })).text, /38;2;255;255;255/);

      const red = shape('redhalf.png', 'rectangle 0,0 63,127', 'red');
      assert.equal((await session.runTool('color-inspector', { files: red })).stats['Average color'], '#ff0000');
      assert.equal((await session.runTool('image-histogram', { files: red })).stats['Mean red'], '255');
      const code = picture('bars.png', '-size', '60x30', 'xc:none', '-fill', 'black', '-draw', 'rectangle 10,0 20,30');
      near(pixel(only(await session.runTool('barcode-preparer', { files: code })), 90, 20), [255, 255, 255, 255]);
      const outline = only(await session.runTool('edge-detection', { files: circle() }));
      assert.ok(rgba(outline).some((value, i) => i % 4 === 0 && value > 100), 'outline of a black shape');
      const hash = (await session.runTool('blurhash', { files: circle() })).text;
      assert.notEqual(hash, (await session.runTool('blurhash', { files: picture('black.png', '-size', '128x128', 'xc:black') })).text);
    },
  },
  {
    tool: 'batch-watermark',
    name: 'LK-595 saves transparent images as JPEG on white',
    async run({ open }) {
      const session = await open();
      const [bytes] = [...(await readEntries(only(await session.runTool('batch-watermark', { files: word(), caption: 'x', format: 'JPEG' })))).values()];
      near(pixel(bytes, 2, 2), [255, 255, 255, 255]);
      assert.ok(Number(magick(['-', '-format', '%[fx:mean]', 'info:'], bytes).toString()) > .7);
    },
  },
  {
    tool: 'stego-tool',
    name: 'LK-600 hides messages in images that start with transparent pixels and still reads old ones',
    async run({ open }) {
      const message = 'hello wörld 🙂';
      const old = (() => {
        // The layout of version 1.1.0: every pixel in order, here with half-transparent ones after the message.
        const raw = Buffer.alloc(80 * 40 * 4, 255);
        const text = Buffer.from(message), payload = Buffer.concat([Buffer.from([0, 0, 0, text.length]), text]);
        let bit = 0;
        for (const byte of payload) for (let shift = 7; shift >= 0; shift--, bit++) raw[Math.floor(bit / 3) * 4 + bit % 3] = 254 | byte >> shift & 1;
        for (let i = 40 * 80 * 2 + 3; i < raw.length; i += 4) raw[i] = 0;
        const rows = Buffer.concat(Array.from({ length: 40 }, (_, y) => Buffer.concat([Buffer.from([0]), raw.subarray(y * 320, y * 320 + 320)])));
        const head = Buffer.alloc(13); head.writeUInt32BE(80); head.writeUInt32BE(40, 4); head[8] = 8; head[9] = 6;
        return file('old.png', Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', head), pngChunk('IDAT', deflateSync(rows)), pngChunk('IEND', Buffer.alloc(0))]));
      })();
      const session = await open();
      const tools = [['stego-tool', { mode: 'Hide message', message }, 'Reveal message'], ['steganography-tool', { mode: 'Embed text', secret: message }, 'Extract text']];
      for (const [id, hide, reveal] of tools) {
        assert.equal((await session.runTool(id, { files: old, mode: reveal })).text, message);
        for (const source of [circle(), photo('cover.png', '90x60')]) {
          const path = file('hidden.png', only(await session.runTool(id, { files: source, ...hide })));
          for (const [other, , mode] of tools) assert.equal((await session.runTool(other, { files: path, mode })).text, message);
        }
        const empty = picture('empty.png', '-size', '90x60', 'xc:none');
        assert.match((await session.runTool(id, { files: empty, ...hide })).content, /opaque pixels/);
      }
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-821 says that a PNG is too large and still shows the artboard at 400%',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('vector-suite');
      await page.evaluate(() => {
        const set = (selector, value, type = 'input') => { const node = document.querySelector(selector); node.value = value; node.dispatchEvent(new Event(type, { bubbles: true })); };
        set('[data-board-w]', 8000); set('[data-board-h]', 8000);
        document.querySelector('[data-apply-board]').click();
        set('[data-board-bg]', 'white', 'change');
        set('[data-png-scale]', 4, 'change');
        set('[data-zoom-slider]', 400);
      });
      const shown = await page.locator('[data-stage]').evaluate(stage => ({ pixel: [...stage.getContext('2d').getImageData(stage.width >> 1, stage.height >> 1, 1, 1).data], width: stage.getBoundingClientRect().width }));
      assert.equal(shown.pixel[3], 255);
      assert.equal(Math.round(shown.width), 32000);
      await page.evaluate(() => document.querySelector('[data-export-png]').click());
      await page.waitForFunction(() => /32000.*smaller/.test([...document.querySelectorAll('#tool-widget [role=status]')].map(node => node.textContent).join()));
      assert.equal(await page.locator('[data-export-link] a').count(), 0);
    },
  },
  {
    tool: 'image-viewer',
    name: 'LK-836 accepts very thin images and very low areas',
    async run({ open }) {
      const wide = picture('wide.png', '-size', '5000x2', 'xc:#336699'), tall = picture('tall.png', '-size', '2x5000', 'xc:#336699');
      const session = await open();
      session.page.setDefaultTimeout(60000); // The browser needs seconds to lay out the longest results.
      for (const id of ['image-viewer', 'image-dimensions', 'image-metadata']) assert.equal((await session.runTool(id, { files: wide })).stats.Width, '5000');
      assert.deepEqual(sizeOf(only(await session.runTool('image-resize', { files: wide }))), [800, 1]);
      assert.deepEqual(sizeOf(only(await session.runTool('pixel-art-maker', { files: wide }))), [5000, 2]);
      assert.match((await session.runTool('image-resize', { files: tall })).content, /800 × 2000000/);
      for (const [id, values] of [['image-to-ascii', {}], ['ansi-art-converter', {}], ['braille-art-converter', {}]]) {
        const result = await session.runTool(id, { files: tall, ...values }, { timeout: 60000 });
        assert.equal(result.error, undefined, id);
        assert.match(result.content, /squeezed/);
      }
      for (const [width, height] of [[150, 8], [400, 8], [60, 3]]) only(await session.runTool('image-pixelate', { files: photo(), x: 20, y: 20, width, height }));
    },
  },
  {
    tool: 'batch-convert',
    name: 'LK-837 finds a free name when a numbered one is taken',
    async run({ open }) {
      const files = [picture('3-scan.png', '-size', '9x9', 'xc:red'), picture('scan.jpg', '-size', '9x9', 'xc:lime'), picture('scan.png', '-size', '9x9', 'xc:blue')];
      const session = await open();
      const entries = await readEntries(only(await session.runTool('batch-convert', { files })));
      assert.equal(entries.size, 3);
      assert.deepEqual([...entries.keys()].slice(0, 2), ['3-scan.png', 'scan.png']);
    },
  },
];
