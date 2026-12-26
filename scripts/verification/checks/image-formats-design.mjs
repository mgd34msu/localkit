// TIFF, icons, QR codes with a logo, BlurHash, text pictures, text recognition, and the CSS and color tools.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from '../browser.mjs';
import { imageDimensions, readEntries } from '../images.mjs';
import { engine, inWebKit } from '../other-browsers.mjs';

const folder = mkdtempSync(join(tmpdir(), 'image-formats-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
const run = (command, args, input) => execFileSync(command, args, { input, maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'] });
const magick = (args, input) => run('magick', args, input);
const place = name => join(folder, name);
function picture(name, ...args) { magick([...args, place(name)]); return place(name); }
function file(name, contents) { writeFileSync(place(name), contents); return place(name); }
const sizeOf = bytes => imageDimensions(bytes)[0];
const rgba = (source, input) => magick([source, '-alpha', 'on', '-colorspace', 'sRGB', '-depth', '8', 'rgba:-'], input);
const only = result => { assert.equal(result.error, undefined); assert.ok(result.files.length, result.content); return result.files[0].bytes; };
// The mean and the largest difference of two pictures, as they look on black.
function difference(a, b) {
  assert.equal(a.length, b.length);
  let sum = 0, most = 0;
  for (let i = 0; i < a.length; i++) {
    const off = (i & 3) === 3 ? Math.abs(a[i] - b[i]) : Math.abs(a[i] * a[i | 3] - b[i] * b[i | 3]) / 255;
    sum += off; most = Math.max(most, off);
  }
  return { mean: sum / a.length, most };
}
const near = (actual, expected, by) => assert.ok(actual.every((value, i) => Math.abs(value - expected[i]) <= by), `expected ${expected} but saw ${actual}`);
const photo = ['-seed', '5', '-size', '70x52', 'plasma:red-blue', '-blur', '0x1', '-depth', '8'];
// BlurHash values from a separate implementation of github.com/woltapp/blurhash, Algorithm.md.
const SPLIT_4X3 = 'L^Imbo|An~J;n|jwfRa_fPfRfQfP', SPLIT_2X5 = 'b^Imbo|An|jwfPfRo4jqfQfQ';
// Colors at the top left, top right, middle, bottom left and bottom right of 32 × 24 pixels.
const DECODED = [
  ['LEHV6nWB2yk8pyo0adR*.7kCMdnj', [135, 164, 177, 137, 166, 181, 158, 125, 108, 136, 144, 147, 132, 142, 147]],
  ['LGF5]+Yk^6#M@-5c,1J5@[or[Q6.', [176, 118, 163, 225, 84, 129, 107, 126, 130, 170, 161, 89, 142, 97, 99]],
  ['LKO2?U%2Tw=w]~RBVZRi};RPxuwH', [251, 193, 161, 228, 204, 177, 196, 161, 159, 235, 213, 184, 192, 191, 182]],
];
// Shows a page of its own that holds only this CSS and markup. Returns what `read` finds there.
async function inPage(session, css, markup, read, argument) {
  const page = await session.context.newPage();
  try { await page.setContent(`<!doctype html><style>${css}</style>${markup}`); return await page.evaluate(read, argument); }
  finally { await page.close(); }
}

// An icon file whose picture has a color table. `depth` is 1, 4 or 8. The mask hides the pixels where x + y < 8.
function icon(depth, side = 20) {
  const table = Array.from({ length: 2 ** depth }, (_, i) => [i * 53 % 256, i * 101 % 256, 255 - i * 29 % 256]);
  const index = (x, y) => (x * 3 + y) % table.length;
  const packed = (width, bits, value) => { const row = Buffer.alloc(Math.ceil(width * bits / 32) * 4); for (let x = 0; x < width; x++) row[x * bits >> 3] |= value(x) << 8 - bits - (x * bits & 7); return row; };
  const rows = Array.from({ length: side }, (_, i) => side - 1 - i), head = Buffer.alloc(40);
  head.writeUInt32LE(40, 0); head.writeInt32LE(side, 4); head.writeInt32LE(side * 2, 8); head.writeUInt16LE(1, 12); head.writeUInt16LE(depth, 14);
  const data = Buffer.concat([head, Buffer.from(table.flatMap(([r, g, b]) => [b, g, r, 0])), ...rows.map(y => packed(side, depth, x => index(x, y))), ...rows.map(y => packed(side, 1, x => Number(x + y < 8)))]);
  const pixels = Buffer.from(Array.from({ length: side * side }, (_, i) => { const x = i % side, y = Math.floor(i / side); return x + y < 8 ? [0, 0, 0, 0] : [...table[index(x, y)], 255]; }).flat());
  return { data, depth, side, pixels };
}
function iconFile(name, icons) {
  const head = Buffer.alloc(6 + icons.length * 16);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(icons.length, 4);
  let at = head.length;
  icons.forEach(({ data, side, depth }, i) => {
    head[6 + i * 16] = side; head[7 + i * 16] = side; head.writeUInt16LE(depth, 12 + i * 16);
    head.writeUInt32LE(data.length, 14 + i * 16); head.writeUInt32LE(at, 18 + i * 16);
    at += data.length;
  });
  return file(name, Buffer.concat([head, ...icons.map(({ data }) => data)]));
}

export const checks = [
  {
    tool: 'tiff-converter',
    name: 'LK-596 converts JPEG, planar, tiled, CMYK, gray and fax TIFF files like ImageMagick',
    async run({ open }) {
      const session = await open();
      const kinds = {
        'jpeg-rgb': ['-compress', 'jpeg'], planar: ['-interlace', 'plane', '-compress', 'lzw'], 'planar-16': ['-interlace', 'plane', '-depth', '16', '-endian', 'MSB', '-compress', 'zip'],
        'tiled-predictor': ['-define', 'tiff:tile-geometry=32x16', '-define', 'tiff:predictor=2', '-compress', 'lzw'], 'cmyk-16': ['-colorspace', 'CMYK', '-depth', '16', '-compress', 'lzw'],
        'gray-4': ['-colorspace', 'Gray', '-depth', '4', '-compress', 'none'], fax: ['-monochrome', '-compress', 'fax'], palette: ['-colors', '14', '-type', 'Palette', '-depth', '4', '-compress', 'lzw'],
      };
      for (const [name, options] of Object.entries(kinds)) {
        const source = picture(name + '.tif', ...photo, ...options);
        const { mean, most } = difference(rgba('-', only(await session.runTool('tiff-converter', { files: source }))), rgba(source));
        assert.ok(mean < 1 && most < 9, `${name}: mean ${mean.toFixed(2)}, largest ${most}`);
      }
    },
  },
  {
    tool: 'tiff-converter',
    name: 'LK-596 names the pages and files that cannot be read instead of giving a wrong picture',
    async run({ open }) {
      const session = await open();
      // Not every ImageMagick can write ZSTD and WebP, so the number of the compression is changed in a readable file.
      const packed = (name, number) => {
        const bytes = Buffer.from(readFileSync(picture(name + '.tif', ...photo, '-define', 'tiff:endian=lsb', '-compress', 'lzw'))), list = bytes.readUInt32LE(4);
        for (let i = 0; i < bytes.readUInt16LE(list); i++) if (bytes.readUInt16LE(list + 2 + i * 12) === 259) bytes.writeUInt16LE(number, list + 2 + i * 12 + 8);
        return file(name + '.tif', bytes);
      };
      for (const [source, reason] of [[packed('zstd', 50000), /ZSTD compression cannot be read here/], [packed('webp', 50001), /WebP compression/], [picture('lab.tif', ...photo, '-colorspace', 'Lab'), /CIE Lab color/]]) {
        const result = await session.runTool('tiff-converter', { files: source });
        assert.match(result.error || '', reason);
        assert.equal(result.files.length, 0);
      }
      assert.match((await session.runTool('tiff-converter', { files: file('text.tif', 'hello, this is a text file') })).error, /This is not a TIFF file/);
      // Two readable pages with one between them that is not: its compression is changed to ZSTD in the file.
      const bytes = Buffer.from(readFileSync(picture('three.tif', ...photo, '(', '-clone', '0', '-negate', ')', '(', '-clone', '0', '-resize', '30x20!', ')', '-define', 'tiff:endian=lsb', '-compress', 'lzw')));
      let page = bytes.readUInt32LE(4);
      page = bytes.readUInt32LE(page + 2 + bytes.readUInt16LE(page) * 12);
      for (let i = 0; i < bytes.readUInt16LE(page); i++) if (bytes.readUInt16LE(page + 2 + i * 12) === 259) bytes.writeUInt16LE(50000, page + 2 + i * 12 + 8);
      const result = await session.runTool('tiff-converter', { files: file('mixed.tif', bytes) });
      assert.equal(result.stats.Pages, '3');
      assert.deepEqual(result.files.map(entry => [entry.name, ...sizeOf(entry.bytes)]), [['mixed-page-1.png', 70, 52], ['mixed-page-3.png', 30, 20]]);
      assert.deepEqual(result.table.map(row => row[0]), ['Page 2']);
      assert.match(result.table[0][1], /ZSTD/);
      // The end of the picture is missing, although the list of its parts is complete.
      const cut = Buffer.from(readFileSync(picture('whole.tif', ...photo, '-define', 'tiff:endian=lsb', '-compress', 'none'))), list = cut.readUInt32LE(4);
      for (let i = 0; i < cut.readUInt16LE(list); i++) if (cut.readUInt16LE(list + 2 + i * 12) === 273) cut.writeUInt32LE(cut.length - 5000, list + 2 + i * 12 + 8);
      assert.match((await session.runTool('tiff-converter', { files: file('cut.tif', cut) })).content, /cut off or damaged, so a part of the picture is missing on page 1/);
    },
  },
  {
    tool: 'tiff-converter',
    name: 'LK-596 reports parts of the picture that hold no data, here and in Image Editor',
    async run({ open }) {
      const session = await open();
      const source = readFileSync(picture('strips.tif', ...photo, '-define', 'tiff:endian=lsb', '-define', 'tiff:rows-per-strip=13', '-compress', 'lzw'));
      // Sets the place and length of the strips from number `first` on to 0.
      const without = (name, first) => {
        const bytes = Buffer.from(source), list = bytes.readUInt32LE(4);
        for (let at = list + 2; at < list + 2 + bytes.readUInt16LE(list) * 12; at += 12) if ([273, 279].includes(bytes.readUInt16LE(at))) {
          const width = bytes.readUInt16LE(at + 2) === 3 ? 2 : 4, count = bytes.readUInt32LE(at + 4);
          assert.equal(count, 4);
          bytes.fill(0, bytes.readUInt32LE(at + 8) + first * width, bytes.readUInt32LE(at + 8) + count * width);
        }
        return file(name, bytes);
      };
      const half = await session.runTool('tiff-converter', { files: without('half.tif', 2) });
      assert.match(half.content, /cut off or damaged, so a part of the picture is missing on page 1/);
      const top = bytes => bytes.subarray(0, 70 * 26 * 4);
      assert.equal(difference(top(rgba('-', only(half))), top(rgba(place('strips.tif')))).most, 0);
      const none = without('none.tif', 0);
      const empty = await session.runTool('tiff-converter', { files: none });
      assert.match(empty.error || '', /This page is damaged and could not be read/);
      assert.equal(empty.files.length, 0);
      const page = await session.openTool('image-editor');
      await page.locator('input[type=file]').first().setInputFiles(none);
      await page.getByText('This TIFF file could not be read. It may be damaged.').first().waitFor();
    },
  },
  {
    tool: 'ico-extractor',
    name: 'LK-597 extracts icons with 2, 16 and 256 colors as PNG files with the right colors and transparent parts',
    async run({ open }) {
      const session = await open();
      const icons = [1, 4, 8].map(depth => icon(depth));
      for (const one of icons) {
        const result = await session.runTool('ico-extractor', { files: iconFile(`icon${one.depth}.ico`, [one]) });
        assert.equal(result.files[0].name, 'icon-20x20.png');
        assert.equal(difference(rgba('-', only(result)), one.pixels).most, 0, `${one.depth} bits`);
      }
      // Colors with 24 and 32 bits, as ImageMagick writes them, and several icons of one size.
      const large = picture('large.png', '-size', '48x48', 'gradient:red-blue', '-fill', 'none', '-draw', 'color 0,0 point', '-depth', '8');
      const deep = only(await session.runTool('ico-extractor', { files: picture('deep.ico', large) }));
      assert.ok(difference(rgba('-', deep), rgba(large)).most <= 1);
      const all = await session.runTool('ico-extractor', { files: iconFile('all.ico', [...icons, icons[2]]) });
      const entries = await readEntries(only(all));
      assert.deepEqual([...entries.keys()], ['icon-20x20.png', 'icon-20x20-4-bit.png', 'icon-20x20-8-bit.png', 'icon-20x20-8-bit-2.png']);
      assert.equal(difference(rgba('-', entries.get('icon-20x20-8-bit.png')), icons[2].pixels).most, 0);
      const cut = await session.runTool('ico-extractor', { files: file('cut.ico', readFileSync(place('all.ico')).subarray(0, 1000)) });
      assert.deepEqual([cut.stats.Icons, cut.stats['Not extracted'], cut.files.length], ['4', '2', 1]);
    },
  },
  {
    tool: 'id-photo-sheet',
    name: 'LK-598 keeps fine detail when a large photo is made much smaller',
    async run({ open }) {
      const session = await open();
      // Thin rings. Skipping pixels turns them into false circles where a correct reduction is almost plain gray.
      const rings = file('rings.pgm', Buffer.concat([Buffer.from('P5 2400 2400 255\n'), Buffer.from(Uint8Array.from({ length: 2400 * 2400 }, (_, i) => 127.5 + 127.5 * Math.sin(((i % 2400 - 1200) ** 2 + (Math.floor(i / 2400) - 1200) ** 2) / 900)))]));
      const source = picture('rings.png', rings);
      const error = (bytes, crop, cropSize, target, inner = target + '+0+0') => {
        const reduced = magick([rings, '-gravity', 'center', '-crop', cropSize + '+0+0', '+repage', '-filter', 'Lanczos', '-resize', target + '!', '+gravity', '-crop', inner, '+repage', '-depth', '8', 'gray:-']);
        const shown = magick(['-', '-crop', crop, '+repage', '-colorspace', 'Gray', '-depth', '8', 'gray:-'], bytes);
        assert.equal(shown.length, reduced.length);
        return Math.sqrt(shown.reduce((sum, value, i) => sum + (value - reduced[i]) ** 2, 0) / shown.length);
      };
      const found = {
        'id-photo-sheet': error((await session.runTool('id-photo-sheet', { files: source, copies: 1 })).files[1].bytes, '401x519+66+66', '1867x2400', '413x531', '401x519+6+6'),
        'thumbnail-ab-sheet': error(only(await session.runTool('thumbnail-ab-sheet', { files: source, labels: false })), '640x360+8+8', '2400x1350', '640x360'),
        'instagram-post-image': error(only(await session.runTool('instagram-post-image', { files: source, width: 400, height: 400 })), '400x400+0+0', '2400x2400', '400x400'),
        'social-safe-zone-checker': error(only(await session.runTool('social-safe-zone-checker', { files: source, platform: 'Feed post (4:5)' })), '720x600+0+150', '1920x2400', '720x900', '720x600+0+150'),
        'photo-editor': error(only(await session.runTool('photo-editor', { files: picture('blank.png', '-size', '400x400', 'xc:white'), layers: source, layerX: 0, layerY: 0, layerWidth: 400, layerOpacity: 100 })), '400x400+0+0', '2400x2400', '400x400'),
      };
      for (const [id, amount] of Object.entries(found)) assert.ok(amount < 30, `${id}: ${amount.toFixed(1)} levels off. ${JSON.stringify(found)}`);
    },
  },
  {
    tool: 'logo-qr-generator',
    name: 'LK-200 codes with a logo can be scanned at every level of error correction',
    timeout: 180000, // eleven codes, each read back several times
    async run({ open }) {
      const session = await open();
      const logo = picture('square.png', '-size', '300x300', 'xc:tomato');
      const result = await session.runTool('logo-qr-generator', { files: logo });
      assert.deepEqual([result.stats.Verified, result.stats['Error correction']], ['Yes', 'H']);
      for (const input of ['hello', 'https://github.com', 'WIFI:T:WPA;S:Home;P:secret123;;']) for (const correction of ['M', 'Q', 'H']) {
        const { stats } = await session.runTool('logo-qr-generator', { input, correction, files: logo });
        assert.deepEqual([stats.Verified, stats['Error correction']], ['Yes', correction], input);
      }
      const plain = await (await open()).runTool('logo-qr-generator');
      assert.deepEqual([plain.stats.Verified, plain.stats['Error correction'], plain.stats.Dimensions], ['Yes', 'M', '462 × 462']);
    },
  },
  {
    tool: 'logo-qr-generator',
    name: 'LK-599 a wide logo keeps its shape',
    async run({ open }) {
      const session = await open();
      const bytes = only(await session.runTool('logo-qr-generator', { correction: 'H', files: picture('wide.png', '-size', '400x100', 'xc:#ff0000') }));
      const [width] = sizeOf(bytes), data = rgba('-', bytes);
      let left = width, right = 0, top = width, bottom = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 90) {
        const x = i / 4 % width, y = Math.floor(i / 4 / width);
        left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
      const ratio = (right - left + 1) / (bottom - top + 1);
      assert.ok(ratio > 3.7 && ratio < 4.3, `the logo is ${right - left + 1} × ${bottom - top + 1}`);
      assert.ok(Math.abs(left + right - width) <= 2 && Math.abs(top + bottom - width) <= 2);
    },
  },
  {
    tool: 'blurhash',
    name: 'LK-201 gives and reads the same strings as the published algorithm',
    async run({ open }) {
      const session = await open();
      const split = file('split.ppm', Buffer.concat([Buffer.from('P6 64 40 255\n'), Buffer.from(Array.from({ length: 64 * 40 }, (_, i) => i % 64 < 32 ? [220, 30, 20] : [20, 40, 200 + (Math.floor(i / 64) > 19 ? 50 : 0)]).flat())]));
      const files = picture('split.png', split);
      assert.equal((await session.runTool('blurhash', { files })).stats.Hash, SPLIT_4X3);
      assert.equal((await session.runTool('blurhash', { files, componentsX: 2, componentsY: 5 })).stats.Hash, SPLIT_2X5);
      for (const [hash, corners] of DECODED) {
        const data = rgba('-', only(await session.runTool('blurhash', { mode: 'Decode BlurHash', hash, width: 32, height: 24 })));
        near([0, 31, 12 * 32 + 16, 23 * 32, 24 * 32 - 1].flatMap(at => [...data.subarray(at * 4, at * 4 + 3)]), corners, 1);
      }
      assert.match((await session.runTool('blurhash', { mode: 'Decode BlurHash', hash: 'LEHV6nWB2yk8' })).error, /should have 28 characters but has 12/);
    },
  },
  {
    tool: 'ansi-art-converter',
    name: 'LK-202 LK-601 a wide picture keeps its proportions in a terminal and in the preview',
    async run({ open }) {
      const session = await open();
      const files = picture('quarters.png', '-size', '100x50', 'xc:red', 'xc:lime', '+append', '(', '-size', '100x50', 'xc:blue', 'xc:yellow', '+append', ')', '-append');
      const { text, stats } = await session.runTool('ansi-art-converter', { files, columns: 100 });
      const rows = text.trimEnd().split('\n');
      assert.deepEqual([rows.length, stats.Rows, stats.Columns], [25, '25', '100']);
      const first = '\x1b[38;2;255;0;0m\x1b[48;2;255;0;0m▀';
      assert.ok(rows[0].startsWith(first.repeat(49)) && rows[24].startsWith('\x1b[38;2;0;0;255m'));
      const shown = await session.page.locator('#result pre[style]:not(.text-output)').evaluate(pre => { const range = document.createRange(); range.selectNodeContents(pre); const { width, height } = range.getBoundingClientRect(); return { width, height, lines: pre.textContent.split('\n').length }; });
      assert.equal(shown.lines, 25);
      assert.ok(shown.width / shown.height > 1.5 && shown.width / shown.height < 3, JSON.stringify(shown));
      // A single row of pixels still fills both halves of its line.
      assert.equal((await session.runTool('ansi-art-converter', { files: picture('line.png', '-size', '400x2', 'xc:red'), columns: 40 })).text.trimEnd().split('\n').length, 1);
    },
  },
  {
    tool: 'ocr-studio',
    name: 'LK-602 reads a long screenshot with the default settings',
    async run({ open }) {
      const session = await open();
      const long = picture('long.png', '-size', '600x9000', 'xc:white', '-fill', 'black', '-pointsize', '40', '-annotate', '+40+80', 'Hello world', '-annotate', '+40+8900', 'Last line');
      const { text, error } = await session.runTool('ocr-studio', { files: long }, { timeout: 90000 });
      assert.equal(error, undefined);
      assert.match(text, /Hello world[\s\S]*Last line/);
    },
  },
  {
    tool: 'ocr-studio',
    name: 'reads a scanned PDF that needs a password',
    async run({ open, fixtures }) {
      const session = await open();
      const page = file('scan.pdf', magick(['-size', '600x200', 'xc:white', '-fill', 'black', '-pointsize', '40', '-annotate', '+40+80', 'Hello world', '-density', '100', 'pdf:-']));
      run('qpdf', ['--encrypt', 'letmein', 'owner', '256', '--', page, place('locked.pdf')]);
      const { text, error } = await session.runTool('ocr-studio', { mode: 'Scanned PDF', pdfFile: place('locked.pdf'), password: 'letmein' }, { timeout: 90000 });
      assert.equal(error, undefined);
      assert.match(text, /Hello world/);
      assert.match((await session.runTool('ocr-studio', { mode: 'Scanned PDF', pdfFile: place('locked.pdf') }, { timeout: 90000 })).error, /password/i);
    },
  },
  {
    tool: 'stego-tool',
    name: 'LK-905 hides and reveals a message in a 48-megapixel photo',
    async run({ open }) {
      const session = await open();
      const hidden = await session.runTool('stego-tool', { files: picture('huge.jpg', '-size', '8064x6048', 'xc:steelblue'), message: 'Meet at noon' }, { timeout: 90000 });
      const revealed = await session.runTool('stego-tool', { files: file('hidden.png', only(hidden)), mode: 'Reveal message' }, { timeout: 90000 });
      assert.equal(revealed.text, 'Meet at noon');
    },
  },
  {
    tool: 'sprite-sheet',
    name: 'LK-906 the map lists every frame, whatever the files are called',
    async run({ open }) {
      const session = await open();
      const files = ['idle.png', 'idle.webp', '__proto__.png'].map((name, i) => picture(name, '-size', `${10 + i}x10`, 'xc:red'));
      const { text } = await session.runTool('sprite-sheet', { files, columns: 3 });
      assert.deepEqual(Object.entries(JSON.parse(text)).map(([name, frame]) => [name, frame.x, frame.w]), [['idle.png', 0, 10], ['idle.webp', 12, 11], ['__proto__', 24, 12]]);
    },
  },
  {
    tool: 'image-convert',
    name: 'a WebP file states its real size when the picture is wider than the format allows',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('image-convert', { files: picture('broad.png', '-size', '16384x64', 'gradient:red-blue'), format: 'WebP' }, { timeout: 60000 });
      const [width, height] = magick(['-', '-format', '%w %h', 'info:'], only(result)).toString().split(' ').map(Number);
      assert.deepEqual([result.stats.Dimensions, width, height], ['16383 × 64', 16383, 64]);
      assert.match(result.content, /at most 16,383 pixels per side/);
    },
  },
  {
    tool: 'scrollbar-generator',
    name: 'LK-155 width, corners and hover color work in the browser',
    async run({ open }) {
      const session = await open();
      const made = {};
      for (const [name, values] of Object.entries({ slim: { width: 10 }, wide: { width: 30, radius: 0 }, round: { width: 30, radius: 15 }, light: { thumb: '#ffffff' } })) made[name] = (await session.runTool('scrollbar-generator', values)).text;
      const browser = await launchBrowser({ scrollbars: true });
      try {
        // A new page for each style, because Safari keeps the scrollbar of a page that is there already.
        let page;
        const show = async css => { page = await browser.newPage({ viewport: { width: 300, height: 200 } }); await page.setContent(`<!doctype html><style>${css}</style><body style="margin:0"><div style="height:400px">`); return page.evaluate(() => innerWidth - document.documentElement.clientWidth); };
        const slim = await show(made.slim);
        // Firefox knows only a thin scrollbar and its two colors, and lays it over the page. Playwright hides them all.
        if (engine === 'firefox') {
          const [width, color] = await page.evaluate(() => {
            const rules = [...document.styleSheets[0].cssRules].filter(rule => rule instanceof CSSSupportsRule && CSS.supports(rule.conditionText)).flatMap(rule => [...rule.cssRules]);
            return [rules.map(({ style }) => style.scrollbarWidth).join(''), getComputedStyle(document.querySelector('div')).scrollbarColor];
          });
          assert.equal(width, 'thin');
          assert.match(color, /^rgb\(98, 104, 212\) /);
          return;
        }
        assert.equal(slim, 10);
        assert.equal(await show(made.wide), 30);
        if (inWebKit) return; // Playwright's pictures of WebKit leave out the scrollbars.
        const square = await page.screenshot();
        const color = async (x, y) => [...rgba('-', await page.screenshot({ clip: { x, y, width: 1, height: 1 } }))].slice(0, 3);
        assert.deepEqual(await color(285, 50), [0x62, 0x68, 0xd4]);
        await page.mouse.move(285, 50);
        const lit = await color(285, 50);
        assert.ok(lit.every((value, i) => value > [0x62, 0x68, 0xd4][i] + 5), `hover color ${lit}`);
        await page.mouse.move(5, 5);
        await show(made.round);
        assert.notDeepEqual(rgba('-', await page.screenshot()), rgba('-', square));
      } finally { await browser.close(); }
      assert.match(made.light, /thumb:hover \{\s+background: #bfbfbf;/);
      assert.match(made.slim, /@supports not selector\(::-webkit-scrollbar\) \{\s+\* \{\s+scrollbar-width: thin;/);
    },
  },
  {
    tool: 'oklch-converter',
    name: 'LK-156 the Display P3 row agrees with the browser',
    async run({ open }) {
      const session = await open();
      for (const color of ['#808080', '#ff0000', '#7c5cff', '#00ff00', '#000005']) {
        const { table } = await session.runTool('oklch-converter', { color });
        // Firefox keeps every canvas in sRGB, so there the row is drawn, and has to look like the color.
        const known = await session.page.evaluate(([color, row]) => {
          if (document.createElement('canvas').getContext('2d', { colorSpace: 'display-p3' }).getContextAttributes?.().colorSpace === 'display-p3') return null;
          const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d'), seen = style => { ctx.fillStyle = style; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
          return [seen(`color(display-p3 ${row.map(value => value / 255).join(' ')})`), seen(color)];
        }, [color, table.at(-1)[1].split(', ').map(Number)]);
        if (known) { near(...known, 4); continue; } // The row has whole numbers.
        const expected = await session.page.evaluate(color => {
          const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { colorSpace: 'display-p3' });
          ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1);
          return [...ctx.getImageData(0, 0, 1, 1, { colorSpace: 'display-p3' }).data].slice(0, 3);
        }, color);
        near(table.at(-1)[1].split(', ').map(Number), expected, 1);
      }
    },
  },
  {
    tool: 'color-tools',
    name: 'LK-869 keeps translucent colors exact and refuses words that are not colors',
    async run({ open }) {
      const session = await open();
      const { stats } = await session.runTool('color-tools', { value: 'rgb(100 150 200 / 0.1)' });
      assert.deepEqual([stats.HEX, stats.RGB], ['#6496c81a', 'rgb(100 150 200 / 0.1)']);
      assert.equal((await session.runTool('color-tools', { value: '#d3f57810' })).stats.HEX, '#d3f57810');
      // The other rows describe the same translucent color.
      for (const id of ['HSL', 'OKLCH']) assert.equal((await session.runTool('color-tools', { value: stats[id] })).stats.HEX, '#6496c81a', stats[id]);
      assert.equal((await session.runTool('color-tools', { value: 'color-mix(in srgb, red, transparent)' })).stats.HEX, '#ff000080');
      for (const value of ['var(--brand)', 'initial', 'unset', 'currentcolor', 'nothing']) assert.match((await session.runTool('color-tools', { value })).error || '', /Enter a valid CSS color/, value);
    },
  },
  {
    tool: 'palette-contrast-matrix',
    name: 'LK-517 LK-873 reads rgb() with commas, names what it cannot read and measures translucent text as it looks',
    async run({ open }) {
      const session = await open();
      const list = await session.runTool('palette-contrast-matrix', { input: '#000000\nrgb(255, 255, 255), hsl(0, 100%, 50%)\nteel-ish' });
      assert.deepEqual([list.stats.Colors, list.stats.Pairs], ['3', '6']);
      assert.deepEqual(list.table[0].slice(1), [list.table[0][0] === '#000000' ? 'rgb(255, 255, 255)' : '#000000', '21', 'AAA']);
      assert.match(list.content, /Not read as a color: teel-ish\./);
      const faint = await session.runTool('palette-contrast-matrix', { input: 'rgba(0 0 0 / 0.05)\n#ffffff' });
      assert.deepEqual(faint.table, [['rgba(0 0 0 / 0.05)', '#ffffff', '1.11', 'Fail'], ['#ffffff', 'rgba(0 0 0 / 0.05) on white', '1.11', 'Fail']]);
    },
  },
  {
    tool: 'design-tokens-exporter',
    name: 'LK-157 LK-517 LK-518 every variable and color reaches both files',
    async run({ open }) {
      const session = await open();
      const tokens = async values => {
        const { files, stats, content, error } = await session.runTool('design-tokens-exporter', values);
        assert.equal(error, undefined);
        const flat = (node, path = '') => '$value' in node ? [[path, node.$value, Object.keys(node).length]] : Object.entries(node).flatMap(([key, value]) => flat(value, path ? `${path}.${key}` : key));
        const { default: theme } = await import('data:text/javascript,' + encodeURIComponent(files[1].bytes.toString()));
        return { list: Object.fromEntries(flat(JSON.parse(files[0].bytes)).map(([path, value, size]) => { assert.equal(size, 2, `${path} holds other tokens`); return [path, value]; })), colors: theme.theme.extend.colors, stats, content };
      };
      const css = ':root { /* --old: red; */ --primary: #111; --primary-foreground: #222; --card-foreground: #333;\n--card: white; --icon: url("data:a;b"); --radius: 8px }\n.dark { --shade: #fff }\n.a--b:hover { color: red; }';
      const { list, colors, stats } = await tokens({ input: css });
      assert.deepEqual(list, { 'primary.DEFAULT': '#111', 'primary.foreground': '#222', 'card.foreground': '#333', 'card.DEFAULT': 'white', icon: 'url("data:a;b")', radius: '8px', shade: '#fff' });
      assert.deepEqual(colors, { primary: '#111', 'primary-foreground': '#222', 'card-foreground': '#333', card: 'white', shade: '#fff' });
      assert.deepEqual([stats.Tokens, stats.Colors], ['7', '5']);
      const palette = await tokens({ mode: 'Palette lines', input: '#000000\nrgb(255, 255, 255), red\nteel-ish' });
      assert.deepEqual(palette.colors, { 'color-1': '#000000', 'color-2': 'rgb(255, 255, 255)', 'color-3': 'red' });
      assert.match(palette.content, /Not read as a color: teel-ish\./);
      assert.match((await tokens({ mode: 'CSS variables', input: '--a: 1px; --a: 2px; --__proto__-b: red;' })).content, /last one was used: --a\./);
      // Without a semicolon a value ends before the next variable or property.
      const three = { a: '#000', b: '#fff', c: '3px' };
      for (const input of ['--a: #000\n--b: #fff\n--c: 3px', '--a: #000\r\n  --b: #fff\r\n  --c: 3px', ':root { --a: #000; --b: #fff\n --c: 3px; }', '--a: #000 --b: #fff --c: 3px', ':root {\n  --a: #000\n  color: red;\n  --b: #fff /* white */\n  --c: 3px\n}']) assert.deepEqual((await tokens({ input })).list, three, input);
      const long = { f: 'Inter,\n  "A;b: c",\n  sans-serif', g: 'linear-gradient(\n  red,\n  blue\n)', h: 'var(--a, --b)', i: 'calc(1px --c)' };
      assert.deepEqual((await tokens({ input: Object.entries(long).map(([name, value]) => `--${name}: ${value};`).join('\n') })).list, long);
    },
  },
  {
    tool: 'gradient-generator',
    name: 'LK-870 the PNG looks like the CSS for every type of gradient',
    async run({ open }) {
      const session = await open();
      for (const shape of ['Linear', 'Radial', 'Conic', 'Mesh']) {
        const { text, files } = await session.runTool('gradient-generator', { shape, width: 360, height: 220 });
        const page = await session.context.newPage();
        await page.setViewportSize({ width: 360, height: 220 });
        await page.setContent(`<!doctype html><style>html { height: 100%; ${text} }</style>`);
        const shown = rgba('-', await page.screenshot());
        await page.close();
        const { mean, most } = difference(rgba('-', files[0].bytes), shown);
        assert.ok(mean < 1 && (most < 6 || shape === 'Conic'), `${shape}: mean ${mean.toFixed(2)}, largest ${most}`);
      }
    },
  },
  {
    tool: 'font-pairing',
    name: 'LK-871 quotes only the names of real fonts',
    async run({ open }) {
      const session = await open();
      assert.equal((await session.runTool('font-pairing', { heading: 'monospace' })).text, 'h1, h2 { font-family: monospace, serif; }\nbody { font-family: system-ui, sans-serif; }');
      assert.equal((await session.runTool('font-pairing', { heading: 'Times New Roman', body: 'sans-serif' })).text, 'h1, h2 { font-family: "Times New Roman", serif; }\nbody { font-family: sans-serif; }');
    },
  },
  {
    tool: 'keyframes-generator',
    name: 'LK-872 the browser runs the animation whatever its name is',
    async run({ open }) {
      const session = await open();
      for (const name of ['2fade', '-3x', '-', 'none', 'linear', 'pulse-fade', 'größer']) {
        const { text } = await session.runTool('keyframes-generator', { name });
        const running = await inPage(session, text, '<div id="box">', css => {
          const box = document.querySelector('#box');
          box.className = /\n\.(\S+) \{/.exec(css)[1];
          return box.getAnimations().map(animation => [animation.effect.getKeyframes().length, animation.effect.getTiming().duration]);
        }, text);
        assert.deepEqual(running, [[3, 2000]], `${name}: ${text.slice(0, 40)}`);
      }
    },
  },
];
