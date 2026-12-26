// Pictures with a wrong name, damaged and moving pictures, palettes, long text on pictures, areas that apps cover, and
// photo sheets. Compared with ImageMagick.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { toolCommand } from '../fixtures.mjs';
import { heicSample } from '../heif-samples.mjs';
import { editor } from '../image-editor-page.mjs';
import { engine, onMac } from '../other-browsers.mjs';

let folder;
const path = (name) => {
  if (!folder) {
    folder = mkdtempSync(join(tmpdir(), 'localkit-images-'));
    process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  }
  return join(folder, name);
};
const file = (name, contents) => { writeFileSync(path(name), contents); return path(name); };
const magick = (name, ...args) => { toolCommand('magick', [...args, path(name)]); return path(name); };
const ask = (from, ...args) => toolCommand('magick', [from, ...args]).toString();
const good = (result) => { assert.equal(result.error, undefined); return result; };
const saved = (result, name = 'result.png') => file(name, good(result).files[0].bytes);
const colorAt = (from, x, y) => [...toolCommand('magick', [from, '-crop', `1x1+${x}+${y}`, '-depth', '8', 'rgba:-'])];
const pixels = (from) => toolCommand('magick', [from, '-depth', '8', 'rgba:-']);
// assert.deepEqual() would need minutes and gigabytes to list what differs between two pictures.
const samePixels = (one, other, about) => assert.ok(pixels(one).equals(pixels(other)), `${about}: the pixels differ`);
const photo = () => magick('photo.jpg', '-size', '640x480', '-seed', '3', 'plasma:tomato-steelblue');
const start = (name, from, share) => { const bytes = readFileSync(from); return file(name, bytes.subarray(0, Math.floor(bytes.length * share))); };
const part = 'a part of the picture is missing', first = 'Only the first picture of the animation was used.';
const film = (name) => magick(name, '-size', '40x30', '-delay', '10', 'xc:red', 'xc:lime', 'xc:blue', '-loop', '0');

// Where the letters are on a picture of one color: { left, right, top, bottom } and the number of lines
function letters(from, background, width, height) {
  const gray = toolCommand('magick', [from, '-alpha', 'off', '-fill', 'black', '-opaque', background, '-fill', 'white', '+opaque', 'black', '-colorspace', 'Gray', '-depth', '8', 'gray:-']);
  assert.equal(gray.length, width * height);
  const rows = Array.from({ length: height }, (_, y) => gray.subarray(y * width, (y + 1) * width));
  const used = rows.map((row) => row.includes(255)), all = rows.filter((row) => row.includes(255));
  return {
    left: Math.min(...all.map((row) => row.indexOf(255))), right: width - 1 - Math.max(...all.map((row) => row.lastIndexOf(255))),
    top: used.indexOf(true), bottom: height - 1 - used.lastIndexOf(true),
    lines: used.filter((is, y) => is && !used[y - 1]).length,
  };
}

// A BMP with two colors in stripes whose rows are packed with 4 bits for each pixel (RLE4)
function fourBits(width, height) {
  const head = Buffer.alloc(62), row = [], rows = [];
  for (let left = width; left; left -= Math.min(left, 100)) row.push(Math.min(left, 100), left % 200 ? 0x11 : 0);
  for (let y = 0; y < height; y++) rows.push(...row, 0, y === height - 1 ? 1 : 0);
  head.write('BM');
  for (const [at, value] of [[2, 62 + rows.length], [10, 62], [14, 40], [18, width], [22, height], [30, 2], [34, rows.length], [46, 2], [54, 0xff0000], [58, 0x0000ff]]) head.writeUInt32LE(value, at);
  head.writeUInt16LE(1, 26);
  head.writeUInt16LE(4, 28);
  return Buffer.concat([head, Buffer.from(rows)]);
}

export const checks = [
  {
    tool: 'image-convert', name: 'opens pictures by their content, whatever their names say',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const jpeg = photo(), wrong = file('IMG_2.HEIC', readFileSync(jpeg)), phone = file('IMG_1.jpg', heicSample);
      assert.equal(good(await session.runTool('image-convert', { files: phone })).stats.Dimensions, '64 × 48');
      const same = saved(await session.runTool('image-convert', { files: wrong }));
      samePixels(same, saved(await session.runTool('image-convert', { files: jpeg }), 'plain.png'), 'IMG_2.HEIC');
      assert.equal(good(await session.runTool('image-metadata', { files: wrong })).stats.Width, '640');
      assert.equal(good(await session.runTool('images-to-pdf', { files: [phone, wrong] })).stats.Pages, '2');
      const drawing = file('logo.png', '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect width="60" height="40" fill="lime"/></svg>');
      const named = file('photo.svg', readFileSync(jpeg));
      assert.deepEqual(colorAt(saved(await session.runTool('image-convert', { files: drawing })), 30, 20), [0, 255, 0, 255]);
      assert.equal(good(await session.runTool('image-convert', { files: named })).stats.Dimensions, '640 × 480');
    },
  },
  {
    tool: 'batch-convert', name: 'a picture that cannot be read is named with the reason',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const cut = start('cut.heic', file('whole.heic', heicSample), .5), empty = file('empty.png', ''), whole = photo();
      const reason = 'This HEIC file could not be read. It may be damaged.';
      const { table, stats } = good(await session.runTool('batch-convert', { files: [whole, cut, empty] }));
      assert.deepEqual(table, [['cut.heic', reason], ['empty.png', 'This file is empty.']]);
      assert.equal(stats.Images, '1');
      assert.equal((await session.runTool('image-convert', { files: cut })).error, `cut.heic could not be opened. ${reason}`);
      assert.equal((await session.runTool('image-combine', { files: [whole, cut] })).error, `cut.heic: ${reason}`);
      assert.match((await session.runTool('batch-convert', { files: [cut, empty] })).error, /^None of the 2 images could be processed\. cut\.heic: This HEIC file .* empty\.png: This file is empty\.$/);
      assert.match((await session.runTool('gif-maker', { files: cut })).error, /cut\.heic.*This HEIC file could not be read/);
      assert.equal((await session.runTool('images-to-pdf', { files: cut })).error, `cut.heic could not be opened. ${reason}`);
    },
  },
  {
    tool: 'image-convert', name: 'a picture file that ends too early says so',
    async run({ open }) {
      const session = await open({ plainHttp: true }), whole = photo(), filled = onMac || engine === 'firefox';
      const made = ['png', 'webp', 'gif', 'bmp', 'avif'].map((kind) => magick(`whole.${kind}`, whole));
      for (const from of [whole, ...made, magick('stages.jpg', whole, '-interlace', 'Plane')]) assert.equal(good(await session.runTool('image-convert', { files: from })).note, undefined, from);
      const cut = [whole, ...made].map((from) => start(from.split(/[/\\]/).at(-1).replace(/^\w+/, 'cut'), from, .5));
      for (const from of cut) {
        const result = await session.runTool('image-convert', { files: from });
        // Most browsers draw nothing at all of a WebP or AVIF file without its end.
        if (result.error && /webp|avif/.test(from)) assert.match(result.error, /^cut\.\w+ could not be opened\. This \w+ file (?:is cut off or damaged, and there is nothing to see|could not be read)/);
        // macOS shows what is there of them.
        else if (/webp|avif/.test(from)) assert.match(good(result).note || '', /^The file is cut off/, from);
        // macOS and Firefox fill the missing part of a photo, and that could belong to it.
        else assert.match(good(result).note || '', filled && from.endsWith('.jpg') ? /cut off, so a part of the picture can be missing or blurred/ : new RegExp(`cut off or damaged, so ${part}`), from);
      }
      // A photo in stages is there as a whole from the first stage on, only blurred.
      assert.match(good(await session.runTool('image-convert', { files: start('early.jpg', path('stages.jpg'), .5) })).note || '', /can be missing or blurred/);
      const { note, table } = good(await session.runTool('batch-convert', { files: [whole, ...cut] }));
      assert.equal(note.match(new RegExp(part, 'g'))?.length, 1);
      assert.match(note, filled ? /cut\.png, (?:cut\.webp, )?cut\.gif, cut\.bmp:/ : /cut\.jpg, cut\.png, cut\.gif, cut\.bmp:/);
      for (const name of ['cut.webp', 'cut.avif']) assert.ok(note.includes(name) !== table.some(([other]) => other === name), name);
    },
  },
  {
    tool: 'image-convert', name: 'rest-49 008 what is there of a cut-off file is shown with a note, also between two parts and with packed pixels',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const logo = magick('logo.png', '-size', '600x400', '-seed', '3', 'plasma:tomato-steelblue', '(', '-size', '600x400', 'xc:black', '-fill', 'white', '-draw', 'circle 300,200 300,20', ')', '-alpha', 'off', '-compose', 'CopyOpacity', '-composite');
      const packed = magick('packed.bmp', '-size', '300x200', 'xc:white', '-fill', 'red', '-draw', 'circle 150,100 150,10', '-type', 'Palette', '-compress', 'RLE', '-define', 'bmp:format=bmp3');
      assert.equal(readFileSync(packed).readUInt32LE(30), 1, 'packed');
      const bytes = readFileSync(logo), places = [];
      for (let at = 8; at < bytes.length; at += bytes.readUInt32BE(at) + 12) if (bytes.toString('latin1', at + 4, at + 8) === 'IDAT') places.push(at);
      assert.ok(places.length > 3, `${places.length} parts`);
      const middle = places[places.length >> 1], photograph = readFileSync(photo());
      // The share of the pixels that are seen in the result
      const seen = async (from) => {
        const result = good(await session.runTool('image-convert', { files: from })), [red, green, blue, alpha] = [0, 1, 2, 3].map((channel) => pixels(saved(result)).filter((_, i) => i % 4 === channel));
        return { note: result.note || '', share: alpha.filter(Boolean).length / red.length, colored: red.filter((_, i) => alpha[i] && (red[i] || green[i] || blue[i])).length / red.length };
      };
      const all = await seen(logo);
      assert.equal(all.note, '');
      for (const end of [middle, middle + 4]) {
        const half = await seen(file('between.png', bytes.subarray(0, end)));
        assert.match(half.note, new RegExp(part));
        assert.ok(half.share > all.share * .2 && half.share < all.share * .8, JSON.stringify(half));
      }
      assert.equal((await seen(packed)).note, '');
      const rows = await seen(start('rows.bmp', packed, .5));
      assert.match(rows.note, /a part of the picture (?:is|can be) missing/);
      assert.ok(rows.colored > .2, JSON.stringify(rows));
      // Only the last two bytes are missing. Safari made an empty picture of it.
      const last = await seen(file('last.jpg', photograph.subarray(0, -2)));
      assert.match(last.note, /a part of the picture (?:is|can be) missing/);
      assert.ok(last.colored > .9, JSON.stringify(last));
    },
  },
  {
    tool: 'image-convert', name: 'a cut-off file is only said to lack a part when pixels are missing, and then every tool says it',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      // A logo and an empty picture with a clear border, without the end mark, and without the checksums in front of it too
      const logo = magick('logo.png', '-size', '300x200', '-seed', '3', 'plasma:tomato-steelblue', '(', '-size', '300x200', 'xc:black', '-fill', 'white', '-draw', 'circle 150,100 150,20', ')', '-alpha', 'off', '-compose', 'CopyOpacity', '-composite');
      const stages = magick('stages.png', logo, '-interlace', 'PNG'), blank = magick('blank.png', '-size', '30x20', 'xc:none', '-define', 'png:color-type=6');
      for (const [name, from] of Object.entries({ logo, stages, blank })) for (const end of [12, 14, 18]) {
        const result = good(await session.runTool('image-convert', { files: file('no-end.png', readFileSync(from).subarray(0, -end)) }));
        assert.equal(result.note, undefined, `${name} without ${end} bytes`);
        samePixels(saved(result), saved(await session.runTool('image-convert', { files: from }), 'whole.png'), `${name} without ${end} bytes`);
      }
      const half = start('half.png', logo, .6), missing = new RegExp(`cut off or damaged, so ${part}`);
      assert.match(good(await session.runTool('image-convert', { files: half })).note || '', missing);
      // The upper rows of a BMP stand at its end. These are packed, with 8 and 4 bits for each pixel.
      const cut = [], disc = magick('rows8.bmp', '-size', '300x200', 'xc:white', '-fill', 'red', '-draw', 'circle 150,100 150,10', '-type', 'Palette', '-compress', 'RLE', '-define', 'bmp:format=bmp3');
      for (const [name, from, kind] of [['rows8', disc, 1], ['rows4', file('rows4.bmp', fourBits(300, 200)), 2]]) {
        assert.equal(readFileSync(from).readUInt32LE(30), kind, name);
        assert.equal(good(await session.runTool('image-convert', { files: from })).note, undefined, name);
        assert.equal(good(await session.runTool('image-convert', { files: file('no-mark.bmp', readFileSync(from).subarray(0, -2)) })).note, undefined, `${name} without its end mark`);
        cut.push(start(`${name}-cut.bmp`, from, .6));
        assert.match(good(await session.runTool('image-convert', { files: cut.at(-1) })).note || '', missing, name);
      }
      const it = await editor(open, null);
      for (const from of [...cut, half]) {
        await it.page.setInputFiles('[data-open]', from);
        await it.page.waitForFunction((name) => document.querySelector('[data-layer-name]')?.value === name, from.split(/[/\\]/).at(-1).replace(/\.\w+$/, ''));
        await it.says(new RegExp(`(?:The file|\\.(?:bmp|png)) is cut off or damaged, so ${part}`));
      }
      await it.page.setInputFiles('[data-open]', path('no-end.png'));
      await it.says(/^Loaded 30×20px\./);
      assert.doesNotMatch(await it.status(), /cut off/);
    },
  },
  {
    tool: 'image-convert', name: 'a PNG with damaged pixels is named, also when it has transparent parts',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      // The same file with other packed pixels and the right checksums
      const changed = (name, from, change) => {
        const bytes = readFileSync(from), parts = [], packed = [];
        for (let at = 8; at < bytes.length; at += bytes.readUInt32BE(at) + 12) {
          const part = bytes.subarray(at, at + bytes.readUInt32BE(at) + 12);
          if (part.toString('latin1', 4, 8) !== 'IDAT') { parts.push(part); continue; }
          if (!packed.length) parts.push(null);
          packed.push(part.subarray(8, -4));
        }
        const data = Buffer.concat([Buffer.from('IDAT'), change(Buffer.concat(packed))]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
        size.writeUInt32BE(data.length - 4);
        sum.writeUInt32BE(crc32(data));
        return file(name, Buffer.concat([bytes.subarray(0, 8), ...parts.map((part) => part || Buffer.concat([size, data, sum]))]));
      };
      const convert = (from) => session.runTool('image-convert', { files: from });
      const plasma = ['-size', '300x200', '-seed', '3', 'plasma:tomato-steelblue', '-depth', '8'];
      const opaque = magick('opaque.png', ...plasma, '-define', 'png:color-type=2'), white = magick('white.png', '-size', '300x200', 'xc:white', '-define', 'png:color-type=2');
      const logo = magick('logo.png', '-size', '300x200', 'xc:none', '-fill', 'red', '-draw', 'circle 150,100 150,20', '(', ...plasma, ')', '-compose', 'atop', '-composite', '-define', 'png:color-type=6');
      for (const [name, from] of Object.entries({ opaque, logo })) {
        const { error, files } = await convert(changed('start.png', from, (bytes) => bytes.fill(0xff, 2, 40)));
        assert.equal(error, 'start.png could not be opened. This PNG file is cut off or damaged, and there is nothing to see in the part that could be read.', name);
        assert.equal(files.length, 0);
        // The lower rows are not in the file.
        const some = await convert(changed('some.png', from, (bytes) => { const raw = inflateSync(bytes); return deflateSync(raw.subarray(0, raw.length * .6)); }));
        assert.match(good(some).note || '', new RegExp(`cut off or damaged, so ${part}`), name);
      }
      // Whole files with a last row of one color, and one with further bytes behind its pixels
      for (const from of [white, logo, changed('more.png', logo, (bytes) => Buffer.concat([bytes, Buffer.alloc(40, 7)]))]) assert.equal(good(await convert(from)).note, undefined, from);
    },
  },
  {
    tool: 'batch-convert', name: 'the note about six files counts one more file',
    async run({ open }) {
      const session = await open({ plainHttp: true }), films = [film('a1.gif')];
      for (let i = 2; i < 7; i++) films.push(file(`a${i}.gif`, readFileSync(films[0])));
      assert.equal(good(await session.runTool('batch-convert', { files: films })).note, `a1.gif, a2.gif, a3.gif, a4.gif, a5.gif and 1 more file: ${first}`);
    },
  },
  {
    tool: 'image-optimizer', name: 'a moving picture that becomes a still one is named',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const moving = [film('film.gif'), film('film.webp')];
      moving.push(path('film.png'), path('film.avif'));
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-i', moving[0], '-f', 'apng', moving[2]]);
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-i', moving[0], '-c:v', 'libaom-av1', '-crf', '30', moving[3]]);
      const still = magick('still.gif', moving[0] + '[0]');
      for (const from of moving) assert.equal(good(await session.runTool('image-optimizer', { files: from })).note, first, from);
      for (const id of ['image-convert', 'image-compress', 'gif-to-png', 'batch-convert', 'batch-resize']) assert.equal(good(await session.runTool(id, { files: moving[0] })).note, first, id);
      assert.equal(good(await session.runTool('image-optimizer', { files: still })).note, undefined);
      assert.equal(good(await session.runTool('batch-compress', { files: [...moving, still] })).note.endsWith(`film.gif, film.webp, film.png, film.avif: ${first}`), true);
      assert.match(good(await session.runTool('gif-maker', { files: moving.slice(0, 2) })).note, new RegExp(`film\\.gif, film\\.webp: ${first}`));
    },
  },
  {
    tool: 'png-quantize', name: 'a picture with few colors keeps every pixel, and the number of colors is right',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const spot = (color, at) => ['-fill', color, '-draw', `rectangle ${at},${at} ${at + 3},${at + 3}`];
      const screen = magick('screen.png', '-size', '2000x2000', 'xc:white', '-fill', 'black', '-draw', 'rectangle 0,0 1999,99', ...spot('#d00000', 1003), ...spot('#00d000', 1103), ...spot('#0000d0', 1203));
      for (const dither of [true, false]) {
        const result = await session.runTool('png-quantize', { files: screen, dither }), out = saved(result);
        samePixels(out, screen, `dither ${dither}`);
        assert.equal(result.stats['Colors used'], '5');
        assert.equal(ask(out, '-format', '%k', 'info:'), '5');
      }
      for (const colors of ['32', '256']) {
        const result = await session.runTool('png-quantize', { files: photo(), colors }), out = saved(result);
        assert.equal(result.stats['Colors used'], colors);
        assert.equal(ask(out, '-format', '%k', 'info:'), colors);
        assert.match(toolCommand('magick', ['identify', '-verbose', out]).toString(), /Type: Palette/);
      }
      // Widths that do not fill the last byte of a row, with 1, 2 and 4 bits for each pixel
      for (const [count, width] of [[2, 13], [4, 7], [9, 5]]) {
        const strip = file('strip.ppm', Buffer.concat([Buffer.from(`P6 ${width} 9 255\n`), Buffer.from(Array.from({ length: width * 9 }, (_, i) => [i % count * 25, 10, 200 - i % count]).flat())]));
        const from = magick(`strip-${count}.png`, strip), out = saved(await session.runTool('png-quantize', { files: from }));
        samePixels(out, from, `${count} colors`);
      }
    },
  },
  {
    tool: 'png-quantize', name: 'a soft shadow keeps its steps in a picture with more colors than allowed',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const card = magick('card.png', '(', '-size', '640x420', 'xc:none', '-fill', 'black', '-draw', 'roundrectangle 170,130 470,310 30,30', '-channel', 'A', '-blur', '0x40', '+channel', ')', '(', '-size', '120x240', 'gradient:#c82840-#28c840', '-rotate', '90', ')', '-geometry', '+200+160', '-composite');
      const opacities = (from) => new Set(pixels(from).filter((_, i) => i % 4 === 3)).size;
      assert.ok(opacities(card) > 100 && Number(ask(card, '-format', '%k', 'info:')) > 256, `${opacities(card)} opacities`);
      for (const [colors, least, most] of [['256', 85, 4], ['32', 12, 16]]) {
        const result = await session.runTool('png-quantize', { files: card, colors, dither: false }), out = saved(result), wanted = pixels(card), made = pixels(out);
        assert.equal(result.stats['Colors used'], colors);
        assert.ok(opacities(out) >= least, `${opacities(out)} opacities with ${colors} colors`);
        const away = wanted.reduce((most, value, i) => (i % 4 === 3 ? Math.max(most, Math.abs(value - made[i])) : most), 0);
        assert.ok(away <= most, `an opacity is ${away} away with ${colors} colors`);
      }
    },
  },
  {
    tool: 'instagram-story-image', name: 'long text on a picture is broken into lines and stays inside',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const headline = 'Sehr lange Überschrift, die auf eine schmale Story passen soll und umbrochen werden müsste';
      const story = letters(saved(await session.runTool('instagram-story-image', { caption: headline, background: '#26363a' })), '#26363a', 1080, 1920);
      assert.ok(story.lines >= 4 && Math.min(story.left, story.right) >= 25, JSON.stringify(story));
      const plain = magick('plain.png', '-size', '900x600', 'xc:#336699'), narrow = magick('narrow.png', '-size', '300x200', 'xc:#336699');
      const on = async (id, from, size, values) => {
        const result = good(await session.runTool(id, { files: from, ...values }));
        const place = letters(saved(result), '#336699', ...size);
        assert.ok(Math.min(place.left, place.right, place.top, place.bottom) >= 5, `${id}: ${JSON.stringify(place)}`);
        return { ...place, note: result.note };
      };
      for (const id of ['image-watermark', 'add-caption', 'meme-generator', 'add-text-to-image']) {
        const { lines, note } = await on(id, plain, [900, 600], { caption: headline, position: 'Top' });
        assert.ok(lines >= 2, id);
        assert.equal(note, undefined);
      }
      assert.equal((await on('image-watermark', plain, [900, 600], { caption: 'Hello' })).lines, 1);
      // Japanese is broken without spaces, and a long word gets smaller letters instead of being cut.
      assert.ok((await on('add-caption', plain, [900, 600], { caption: '日本語の長い文章は単語の間に空白がないので、行の途中で折り返す必要があります。' })).lines >= 2);
      const word = await on('image-watermark', narrow, [300, 200], { caption: 'ada.lovelace@example.org' });
      assert.equal(word.lines, 1);
      assert.match(word.note, /made smaller, from 42 to \d+ px/);
      // More text than fits at the wanted size
      const long = await on('photo-editor', narrow, [300, 200], { caption: `${headline}. `.repeat(3) });
      assert.match(long.note, /made smaller/);
      assert.match((await on('image-watermark', narrow, [300, 200], { caption: `${headline}. `.repeat(80) })).note, /too long for this picture, so its end is missing/);
      const label = letters(saved(await session.runTool('placeholder-image', { width: 400, height: 300, label: 'A longer label for this placeholder', background: '#ffffff', foreground: '#263229' })), 'white', 400, 300);
      assert.ok(label.lines >= 2 && Math.min(label.left, label.right, label.top, label.bottom) >= 5, JSON.stringify(label));
      assert.match(good(await session.runTool('batch-watermark', { files: [plain, narrow], caption: 'ada.lovelace@example.org' })).note, /made smaller on one picture/);
    },
  },
  {
    tool: 'image-watermark', name: 'a word that is a little too wide becomes only a little smaller, and a very low picture is named',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const wide = magick('wide.png', '-size', '600x200', 'xc:#336699'), low = magick('low.png', '-size', '8000x5', 'xc:#336699');
      const sizeOf = async (fontSize) => {
        const result = good(await session.runTool('image-watermark', { files: wide, caption: 'MÜLLER', fontSize })), { left, right } = letters(saved(result), '#336699', 600, 200);
        return { free: left + right, small: +(/from \d+ to (\d+) px/.exec(result.note ?? '')?.[1] ?? fontSize), note: result.note };
      };
      const largest = await sizeOf(400);
      for (const fontSize of [150, 200, 300]) {
        const { small, free } = await sizeOf(fontSize);
        assert.ok(Math.abs(small - largest.small) <= 4 || small === fontSize, `${fontSize}: ${small}, not ${largest.small}`);
        if (small < fontSize) assert.ok(free < 60, `${fontSize}: ${free} free pixels beside the word`);
      }
      // The size that fits stays without a note.
      assert.equal((await sizeOf(largest.small - 4)).note, undefined);
      const flat = 'This picture is too low for a text that can be read.';
      assert.equal(good(await session.runTool('image-watermark', { files: low, caption: 'Hallo' })).note, flat);
      assert.match(good(await session.runTool('batch-watermark', { files: [wide, low], caption: 'Hallo' })).note, /One picture is too low for a text that can be read\./);
      assert.match(good(await session.runTool('image-watermark', { files: low, caption: 'Hallo\nzweite Zeile' })).note, /its end is missing/);
    },
  },
  {
    tool: 'batch-convert', name: 'a damaged drawing is named once, and nothing is said about parts of a picture that is left out',
    async run({ open }) {
      const session = await open({ plainHttp: true }), damaged = 'This SVG file could not be read. It may be damaged.';
      const cut = file('cut.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"><rect width="50'), whole = magick('whole.png', '-size', '90x60', 'xc:#336699');
      for (const id of ['image-combine', 'contact-sheet']) assert.equal((await session.runTool(id, { files: [cut, whole] })).error, `cut.svg: ${damaged}`, id);
      assert.equal((await session.runTool('batch-convert', { files: [cut] })).error, `cut.svg: ${damaged}`);
      const some = good(await session.runTool('batch-convert', { files: [cut, whole] }));
      assert.deepEqual(some.table, [['cut.svg', damaged]]);
      assert.doesNotMatch(some.note, /can be missing/);
      // A drawing that still shows something is used, and its note stays.
      const part = file('part.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"><rect width="50" height="50" fill="red"/><rect wid');
      assert.match(good(await session.runTool('batch-convert', { files: [part, whole] })).note, /The SVG file is cut off or damaged, so a part of the picture can be missing\./);
    },
  },
  {
    tool: 'social-safe-zone-checker', name: 'the buttons at the right edge are marked for every app that has them',
    async run({ open }) {
      const session = await open({ plainHttp: true }), white = magick('white.png', '-size', '900x1600', 'xc:white');
      for (const platform of ['TikTok (9:16)', 'Reels (9:16)', 'Shorts (9:16)']) {
        const result = await session.runTool('social-safe-zone-checker', { files: white, platform }), out = saved(result);
        assert.equal(result.files[0].name, `safe-zones-${platform.toLowerCase().split(' ')[0]}-9-16.png`);
        assert.equal(result.stats.Zones, '3');
        const marked = (x, y) => { const [red, green] = colorAt(out, x, y); return red - green > 60; };
        // From the middle of the picture down to the corner
        for (let y = 460; y < 895; y += 15) assert.ok(marked(498, y), `${platform} at ${y}`);
        assert.ok(!marked(250, 460) && !marked(10, 600) && !marked(400, 300), platform);
        // The names stay inside their areas: there is nothing white beside the right one.
        const beside = pixels(magick('beside.png', out, '-crop', '60x200+350+420', '+repage'));
        assert.ok(beside.every((value) => value === 255), platform);
      }
    },
  },
  {
    tool: 'id-photo-sheet', name: 'uses all the room of the sheet and says which copies did not fit',
    async run({ open }) {
      const session = await open({ plainHttp: true }), portrait = magick('portrait.png', '-size', '700x900', 'xc:#336699');
      for (const [preset, room, size, columns] of [['Passport 35x45 mm', 25, [413, 531], 5], ['US 2x2 inch', 15, [600, 600], 3], ['Square 40x40 mm', 24, [472, 472], 4]]) {
        const result = good(await session.runTool('id-photo-sheet', { files: portrait, preset, copies: 32 }));
        assert.equal(result.stats.Placed, String(room));
        assert.match(result.note, new RegExp(`room for ${room} photos of this size, so ${32 - room} of the 32 copies are missing`));
        const sheet = file('sheet.png', result.files.find(({ name }) => name.endsWith('.png')).bytes);
        for (let i = 0; i < room; i++) {
          const x = 60 + i % columns * (size[0] + 60), y = 60 + Math.floor(i / columns) * (size[1] + 60);
          for (const [across, down] of [[10, 10], [size[0] - 10, size[1] - 10]]) assert.deepEqual(colorAt(sheet, x + across, y + down), [0x33, 0x66, 0x99, 255], `${preset} ${i}`);
        }
        assert.ok(60 + columns * (size[0] + 60) <= 2480 && 60 + room / columns * (size[1] + 60) <= 3508, 'the whole photos are on the sheet');
      }
      const full = good(await session.runTool('id-photo-sheet', { files: portrait, preset: 'Passport 35x45 mm', copies: 25 }));
      assert.deepEqual([full.stats.Placed, full.note], ['25', undefined]);
    },
  },
  {
    tool: 'vignette-effect', name: 'transparent parts stay transparent',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const logo = magick('logo.png', '-size', '400x300', 'xc:none', '-fill', 'red', '-draw', 'circle 200,150 200,20'), full = magick('full.png', '-size', '400x300', 'xc:red');
      const opacity = (from) => toolCommand('magick', [from, '-alpha', 'extract', '-depth', '8', 'gray:-']), before = opacity(logo);
      for (const [id, values] of [['vignette-effect', {}], ['image-filters', { filter: 'Vignette' }], ['photo-editor', { filter: 'Vignette' }]]) {
        const out = saved(await session.runTool(id, { files: logo, amount: 50, ...values })), solid = saved(await session.runTool(id, { files: full, amount: 50, ...values }), 'solid.png');
        assert.ok(opacity(out).every((value, i) => Math.abs(value - before[i]) <= 1), id);
        // Where the logo is, it is as dark as a picture without transparent parts.
        assert.deepEqual(colorAt(out, 200, 30), colorAt(solid, 200, 30), id);
        assert.ok(colorAt(solid, 2, 2)[0] < 140, id);
      }
    },
  },
  {
    tool: 'image-watermark', name: 'rest-49 011 text on a low picture is drawn whole, and only as small as it has to be',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      for (const [size, text, fontSize, least] of [['600x200', 'SALE', 150, 100], ['600x60', 'Hallo', 42, 28], ['8000x20', 'Hallo', 42, 8], ['600x200', 'SALE', 400, 90]]) {
        const [width, height] = size.split('x').map(Number), plain = magick('low.png', '-size', size, 'xc:#336699');
        for (const position of ['Bottom', 'Center', 'Top']) {
          const result = good(await session.runTool('image-watermark', { files: plain, caption: text, fontSize, position }));
          const place = letters(saved(result), '#336699', width, height), about = `${size} ${fontSize} ${position}: ${JSON.stringify(place)}`;
          assert.ok(place.top >= 1 && place.bottom >= 1 && height - place.top - place.bottom >= least, about);
          assert.equal(/made smaller/.test(result.note || ''), height === 20 || fontSize === 400, about);
        }
      }
    },
  },
  {
    tool: 'image-watermark', name: 'rest-49 011 dots and accents on capital letters stay on a low picture, at the place that was chosen',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      // How high the ink of the text is where it has all the room it wants
      const free = magick('free.png', '-size', '900x900', 'xc:#336699');
      const inkOf = async (from, [width, height], values, id = 'image-watermark') => {
        const result = good(await session.runTool(id, { files: from, ...values })), { top, bottom } = letters(saved(result), '#336699', width, height);
        return { top, bottom, high: height - top - bottom, note: result.note || '' };
      };
      for (const [size, caption, fontSize] of [['600x200', 'ÄÖÜ', 150], ['600x200', 'ÉCOLE', 150], ['600x200', 'Ågjpqy', 150], ['600x60', 'MÜLLER', 42]]) {
        const sides = size.split('x').map(Number), low = magick('low.png', '-size', size, 'xc:#336699'), whole = await inkOf(free, [900, 900], { caption, fontSize, position: 'Center' }), places = [];
        for (const position of ['Top', 'Center', 'Bottom']) places.push(await inkOf(low, sides, { caption, fontSize, position }));
        const [above, middle, below] = places;
        for (const place of places) {
          const about = `${caption}: ${JSON.stringify(place)}, whole: ${whole.high}`;
          assert.ok(Math.abs(place.high - whole.high) <= 1 && place.top >= 1 && place.bottom >= 1, about);
          assert.equal(place.note, '', about);
        }
        assert.ok(above.top <= above.bottom && Math.abs(middle.top - middle.bottom) <= 4 && below.bottom <= below.top, `${caption}: ${JSON.stringify(places)}`);
      }
      const low = magick('low.png', '-size', '600x200', 'xc:#336699');
      const { top, high } = await inkOf(low, [600, 200], { caption: 'ÄÖÜ', fontSize: 150, position: 'Top' }, 'meme-generator');
      assert.ok(top >= 1 && high >= 130, `${high} rows from row ${top}`);
      // Letters that are too large use the room that is there.
      const large = await inkOf(low, [600, 200], { caption: 'ÄÖÜ', fontSize: 400, position: 'Bottom' });
      assert.match(large.note, /made smaller, from 400/);
      assert.ok(large.top >= 1 && large.bottom >= 1 && large.high >= 165, JSON.stringify(large));
    },
  },
  {
    tool: 'text-favicon', name: 'LK-197 the letters stand in the middle where the browser measures them only roughly',
    async run({ open }) {
      // Safari names the place that a letter takes in a line, and a larger box for an emoji than it draws.
      const session = await open({ plainHttp: true, init: () => {
        const { measureText } = CanvasRenderingContext2D.prototype;
        CanvasRenderingContext2D.prototype.measureText = function (text) {
          const box = measureText.call(this, text), size = Number(/([\d.]+)px/.exec(this.font)[1]);
          return { width: box.width, actualBoundingBoxLeft: 0, actualBoundingBoxRight: box.width + size * .1, actualBoundingBoxAscent: box.actualBoundingBoxAscent + size * .1, actualBoundingBoxDescent: box.actualBoundingBoxDescent };
        };
      } });
      for (const label of ['g', '1', 'ABC', '🚀']) {
        const { files } = good(await session.runTool('text-favicon', { label, background: '#ffffff', foreground: '#000000' }));
        const { left, right, top, bottom } = letters(file('icon.png', files.find(({ name }) => name === 'icon-256.png').bytes), 'white', 256, 256);
        assert.ok(Math.abs(left - right) <= 3 && Math.abs(top - bottom) <= 3, `${label}: ${[left, right, top, bottom]}`);
        assert.ok(Math.abs(Math.min(left, top) - 18) <= 3, `${label} fills the icon: ${[left, right, top, bottom]}`);
      }
    },
  },
  {
    tool: 'image-watermark', name: 'rest-49 015 a watermark without a text is asked for',
    async run({ open }) {
      const session = await open({ plainHttp: true }), from = photo();
      for (const [id, message] of [['image-watermark', 'Enter the watermark text.'], ['batch-watermark', 'Enter the watermark text.'], ['meme-generator', 'Enter the text for the image.'], ['add-caption', 'Enter the text for the image.'], ['add-text-to-image', 'Enter the text for the image.']]) {
        for (const caption of ['', ' \n']) assert.equal((await session.runTool(id, { files: from, caption })).error, message, id);
      }
      // Here the text is an extra.
      for (const id of ['photo-editor', 'instagram-post-image']) good(await session.runTool(id, { files: from, caption: '' }));
    },
  },
  {
    tool: 'color-inspector', name: 'rest-49 012 013 every pixel counts for the average color, and no hue is 360',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const column = Buffer.from([0, 0, 0, ...Array(9).fill(255)]), stripes = file('stripes.ppm', Buffer.concat([Buffer.from('P6 400 300 255\n'), ...Array(400 / 4 * 300).fill(column)]));
      const from = magick('stripes.png', stripes);
      const wanted = '#' + toolCommand('magick', [from, '-resize', '1x1!', '-depth', '8', 'rgb:-']).toString('hex');
      assert.equal(wanted, '#bfbfbf');
      assert.equal(good(await session.runTool('color-inspector', { files: from })).stats['Average color'], wanted);
      for (const [color, hsl] of [['rgb(255,0,1)', '0, 100%, 50%'], ['rgb(255,0,40)', '351, 100%, 50%'], ['rgb(0,0,255)', '240, 100%, 50%']]) {
        assert.equal(good(await session.runTool('color-inspector', { files: magick('plain.png', '-size', '10x10', `xc:${color}`) })).stats.HSL, hsl);
      }
    },
  },
  {
    tool: 'image-convert', name: 'rest-49 016 a damaged SVG file says so, and markup copied from a page does not',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const start = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">', square = '<rect width="50" height="50" fill="red"/>';
      const convert = (source, id = 'image-convert') => session.runTool(id, { files: file('drawing.svg', source) });
      const nothing = await convert(start + '<rect width="50"');
      assert.equal(nothing.error, 'drawing.svg could not be opened. This SVG file could not be read. It may be damaged.');
      assert.deepEqual(nothing.files, []);
      const note = 'The SVG file is cut off or damaged, so a part of the picture can be missing.';
      for (const rest of ['<circle cx="70" cy="7', '', '<g></svg>']) {
        const result = await convert(start + square + rest);
        assert.deepEqual(colorAt(saved(result), 20, 20), [255, 0, 0, 255]);
        assert.equal(result.note, note, rest);
      }
      assert.equal((await convert(start + square + '<image href="https://example.com/a.png"/><circle cx="7')).note, 'Left out of this SVG: pictures from outside the file. ' + note);
      // An address without a namespace, a space as in HTML and a bare "&" are no damage, and neither is an empty drawing.
      for (const source of [`<svg width="100" height="100"><defs><g id="a">${square}</g></defs><use xlink:href="#a"/></svg>`, `<svg width="100" height="100">${square}<text y="90">a&nbsp;b</text></svg>`, `${start}<text y="90">R&D</text>${square}</svg>`]) {
        const result = await convert(source);
        assert.deepEqual(colorAt(saved(result), 20, 20), [255, 0, 0, 255], source);
        assert.equal(result.note, undefined, source);
      }
      assert.equal(good(await convert(start + '</svg>')).note, undefined);
      // The Studios open pictures in another way, and only whole ones.
      const page = await session.openTool('image-editor');
      const choose = (name, source) => page.setInputFiles('[data-open]', file(name, source));
      await choose('cut.svg', start + square + '<circle cx="70" cy="7');
      await page.getByText('This SVG file could not be read. It may be damaged.').first().waitFor();
      await choose('copied.svg', `<svg width="100" height="100"><defs><g id="a">${square}</g></defs><use xlink:href="#a"/><text y="90">R&D</text></svg>`);
      await page.getByText('copied', { exact: true }).first().waitFor();
    },
  },
  {
    tool: 'image-convert', name: 'rest-49 016 names of characters keep their meaning, and markup as pages have it is not called damaged',
    async run({ open }) {
      const session = await open({ plainHttp: true }), it = await editor(open, null), square = '<path fill="red" d="M0 0h50v50H0z"/>';
      const drawn = async (name, source) => {
        await it.page.setInputFiles('[data-open]', { name: `${name}.svg`, mimeType: 'image/svg+xml', buffer: Buffer.from(source) });
        await it.page.waitForFunction((name) => document.querySelector('[data-layer-name]')?.value === name, name);
        return it.out();
      };
      for (const [name, source] of Object.entries({
        unquoted: '<svg width=100 height=100 viewBox="0 0 100 100"><path fill=red d="M0 0h50v50H0z"/></svg>',
        valueless: `<svg width="100" height="100" focusable>${square}</svg>`,
        behind: `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">${square}</svg>\n</div>\nMore text`,
        inside: `<div class="logo"><svg width="100" height="100">${square}</svg></div>`,
        breaks: `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">${square}<foreignObject width="9" height="9"><p xmlns="http://www.w3.org/1999/xhtml">a<br>b</p></foreignObject></svg>`,
      })) {
        const from = file(`${name}.svg`, source), result = await session.runTool('image-convert', { files: from });
        assert.deepEqual([colorAt(saved(result), 20, 20), colorAt(saved(result), 70, 70)], [[255, 0, 0, 255], [0, 0, 0, 0]], name);
        assert.equal(result.note, name === 'breaks' ? 'Left out of this SVG: embedded HTML.' : undefined, name);
        assert.doesNotMatch(good(await session.runTool('svg-optimizer', { files: from })).note || '', /damaged/, name);
        assert.deepEqual((await drawn(name, source)).at(20, 20), [255, 0, 0, 255], `${name} in the Image Editor`);
      }
      // The Studios read these names in another way than Image Converter. Named characters, one of the file itself and one without a meaning.
      const drawing = (text, before = '') => `${before}<svg xmlns="http://www.w3.org/2000/svg" width="600" height="80"><rect width="600" height="80" fill="white"/><text x="10" y="60" font-size="50" font-family="sans-serif">${text}</text></svg>`;
      const shown = async (name, source) => {
        const out = await drawn(name, source);
        return Buffer.from(Array.from({ length: out.width * out.height }, (_, i) => out.at(i % out.width, Math.floor(i / out.width))[0]));
      };
      const wanted = await shown('plain', drawing('Café © 5€♥ &lt;R&amp;D&gt; &amp;what;'));
      assert.ok(wanted.filter((value) => value < 128).length > 2000);
      assert.ok((await shown('names', drawing('Caf&eacute; &copy; 5&euro;&hearts; &LT;R&D&#X3e; &what;'))).equals(wanted), 'the names are drawn as other characters');
      const own = await shown('own', drawing('&firm; &copy;', '<!DOCTYPE svg [<!ENTITY firm "Ada">]>'));
      assert.ok(own.equals(await shown('meant', drawing('Ada ©'))), 'a name that the file explains itself');
    },
  },
  {
    tool: 'image-to-base64', name: 'rest-49 017 an empty file and a file without a picture are named',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      assert.equal((await session.runTool('image-to-base64', { files: file('empty.png', '') })).error, 'empty.png is empty, so there is nothing to encode.');
      const words = good(await session.runTool('image-to-base64', { files: file('text.jpg', 'no picture\n') }));
      assert.equal(words.text, `data:image/jpeg;base64,${Buffer.from('no picture\n').toString('base64')}`);
      assert.equal(words.note, 'No picture was recognized in text.jpg. The data URL holds the file as it is.');
      for (const from of [photo(), magick('small.png', '-size', '9x9', 'xc:red'), file('phone.heic', heicSample), file('drawing.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>')]) {
        const { text, note } = good(await session.runTool('image-to-base64', { files: from }));
        assert.equal(text.split(',')[1], readFileSync(from).toString('base64'));
        assert.equal(note, undefined, from);
      }
    },
  },
  {
    tool: 'ocr-studio', name: 'rest-48 006 blank pages of a scan give no words, and rows and tilted pages are read',
    async run({ open }) {
      const session = await open({ plainHttp: true }), size = ['-size', '620x877'];
      const paper = (name, ...more) => magick(name, ...size, 'xc:gray95', '-fill', 'gray20', '-pointsize', '20', ...more, '-seed', '7', '-attenuate', '0.12', '+noise', 'Gaussian', '-colorspace', 'Gray', '-density', '75');
      const first = paper('one.png', '-annotate', '+60+100', 'The first page has this line'), blank = paper('two.png', '-draw', 'circle 200,300 201,301', '-draw', 'circle 420,610 421,611');
      const last = paper('three.png', '-annotate', '+60+100', 'Paper  12  3.40', '-annotate', '+60+140', 'Pencils  7  1.95', '-annotate', '+60+180', 'Folders  30  18.20');
      const scan = magick('scan.pdf', first, blank, last);
      const { text, note, stats } = good(await session.runTool('ocr-studio', { mode: 'Scanned PDF', pdfFile: scan }, { timeout: 90000 }));
      assert.deepEqual(text.split('\n').filter(Boolean), ['The first page has this line', 'Paper 12 3.40', 'Pencils 7 1.95', 'Folders 30 18.20']);
      assert.match(note, /^No text was found on page 2\. /);
      assert.ok(Number(stats['Mean confidence (%)']) > 80, stats['Mean confidence (%)']);
      const only = good(await session.runTool('ocr-studio', { mode: 'Image', files: blank }, { timeout: 90000 }));
      // A sentence in the place of the text would go on to the next step of a recipe.
      assert.deepEqual([only.text || '', only.files.length], ['', 0]);
      assert.match(only.note, /^No text was recognized\. Try a sharper scan/);
      const bytes = readFileSync(scan), cut = good(await session.runTool('ocr-studio', { mode: 'Scanned PDF', pdfFile: file('cut.pdf', bytes.subarray(0, bytes.lastIndexOf('\nxref'))) }, { timeout: 90000 }));
      assert.match(cut.text, /The first page has this line/);
      assert.match(cut.note, /The end of this PDF is missing\. .* can be missing\.$/);
      assert.doesNotMatch(note, /is missing/);
      const tilted = magick('tilted.png', '-size', '900x300', 'xc:white', '-pointsize', '26', '-annotate', '+60+100', 'Costs for heating rose by twelve percent', '-annotate', '+60+150', 'while rent stayed the same this year', '-background', 'white', '-rotate', '4');
      assert.equal(good(await session.runTool('ocr-studio', { mode: 'Image', files: tilted }, { timeout: 90000 })).text.replace(/\n+/g, ' '), 'Costs for heating rose by twelve percent while rent stayed the same this year ');
      const digit = magick('digit.png', '-size', '60x60', 'xc:white', '-pointsize', '34', '-annotate', '+20+42', '7');
      assert.equal(good(await session.runTool('ocr-studio', { mode: 'Image', files: digit }, { timeout: 90000 })).text, '7\n');
    },
  },
  {
    tool: 'ocr-studio', name: 'tables with lines are read whole, and a blurred page keeps its text with a note',
    async run({ open }) {
      const session = await open({ plainHttp: true }), cells = [['Name', 'City', 'Amount'], ['Anna', 'Berlin', '1250'], ['Peter', 'London', '3480'], ['Oliver', 'Vienna', '9024']];
      const table = (name, [width, height], points, line, [across, down]) => magick(name, '-size', `${width}x${height}`, 'xc:white', '-pointsize', String(points),
        ...cells.flatMap((row, j) => row.flatMap((word, i) => ['-stroke', 'black', '-strokewidth', String(line), '-fill', 'none', '-draw', `rectangle ${40 + i * across},${40 + j * down} ${40 + (i + 1) * across},${40 + (j + 1) * down}`, '-stroke', 'none', '-fill', 'black', '-annotate', `+${60 + i * across}+${40 + j * down + Math.round((down + points * .7) / 2)}`, word])));
      const read = async (files) => good(await session.runTool('ocr-studio', { mode: 'Image', files }, { timeout: 90000 }));
      for (const [name, size, points, line, cell] of [['thin.png', [1000, 560], 28, 1, [300, 110]], ['usual.png', [1000, 560], 28, 2, [300, 110]], ['thick.png', [1000, 560], 24, 4, [300, 110]], ['large.png', [1920, 500], 24, 3, [400, 90]], ['screen.png', [620, 220], 16, 2, [180, 34]], ['heavy.png', [1000, 480], 20, 6, [300, 90]]])
        assert.deepEqual((await read(table(name, size, points, line, cell))).text.split(/\s+/).filter(Boolean), cells.flat(), name);
      const lines = ['The committee met on Tuesday to discuss the new budget', 'for the city library and several members asked for more', 'money for books and longer opening hours in the summer', 'and the final vote will take place on the last day of May'];
      const blurred = (blur) => magick(`blurred${blur}.png`, '-size', '1100x300', 'xc:white', '-pointsize', '24', ...lines.flatMap((text, i) => ['-annotate', `+40+${60 + i * 60}`, text]), '-blur', `0x${blur}`, '-seed', '3', '-attenuate', '0.1', '+noise', 'Gaussian', '-colorspace', 'Gray');
      // It depends on the font of this computer how much a page has to be blurred to be hard to read.
      const notes = [];
      for (const blur of [2.9, 3.2, 3.5, 3.8, 4.1, 4.4]) {
        const { text, note, files } = await read(blurred(blur));
        assert.ok(text.split(/\s+/).length > 20 && files.length === 1, `${blur}: ${JSON.stringify(text)}`);
        notes.push(note);
        if (/^The text on this page is hard to read, so many of its words are probably wrong\./.test(note)) return;
      }
      assert.fail(JSON.stringify(notes));
    },
  },
  {
    tool: 'ocr-studio', name: 'LK-320 a missing file of the text recognition is named as OCR in every browser, and the next run works when it is back',
    async run({ open }) {
      const session = await open({ plainHttp: true }), files = magick('words.png', '-size', '900x200', 'xc:white', '-pointsize', '48', '-annotate', '+40+120', 'Bring bread and butter');
      // Safari and Firefox do not say which script a worker could not load.
      for (const missing of ['worker.min.js', 'tesseract-core*', 'eng.traineddata.gz']) {
        const refused = [], refuse = (route) => { refused.push(route.request().url()); return route.fulfill({ status: 404, body: '' }); };
        await session.page.route(`**/ocr/${missing}`, refuse);
        const { error } = await session.runTool('ocr-studio', { mode: 'Image', files }, { timeout: 90000 });
        assert.ok(refused.length, `${missing} was not asked for`);
        assert.match(String(error), /^OCR could not be loaded\. Check that the LocalKit server is running/, missing);
        await session.page.unroute(`**/ocr/${missing}`, refuse);
      }
      assert.match(good(await session.runTool('ocr-studio', { mode: 'Image', files }, { timeout: 90000 })).text, /Bring bread and butter/);
    },
  },
  {
    tool: 'batch-convert', name: 'start p4 a part that cannot be loaded is not blamed on the pictures',
    async run({ open }) {
      const session = await open({ plainHttp: true }), both = [photo(), magick('second.png', '-size', '9x9', 'xc:red')];
      const page = await session.openTool('batch-convert');
      await page.route('**/assets/**', (route) => route.abort());
      for (const id of ['batch-convert', 'image-combine']) {
        if (id !== 'batch-convert') { await page.unroute('**/assets/**'); await session.openTool(id); await page.route('**/assets/**', (route) => route.abort()); }
        await page.locator('#tool-form input[type=file]').first().setInputFiles(both);
        await page.locator('#tool-form button[type=submit]').click();
        const said = page.getByText('This part of LocalKit could not be loaded.');
        await said.first().waitFor();
        const shown = await page.locator('body').innerText();
        assert.doesNotMatch(shown, /None of the|(?:photo|second)\.\w+: This part/, id);
      }
    },
  },
];
