// What picture files say about their content, notes about several files, and pictures with a palette.
import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { formatOfBytes, inspectPicture, pictureNote } from '../../src/shared/pictures.js';
import { indexedPicture } from '../../src/shared/png.js';
import { rememberNote, rememberRemoved, withRemovedNotes } from '../../src/shared/removed-notes.js';
import { pageNotes, pageText } from '../../src/tools/images.js';
import { avifSample, heicSample } from '../verification/heif-samples.mjs';
import { processorTime } from './processor-time.mjs';

// The answer of the OCR engine for words given as 'word:confidence'
const answer = (list) => {
  const words = list.map((word) => ({ text: word.split(':')[0], confidence: Number(word.split(':')[1]) }));
  return { text: words.map((word) => word.text).join(' ') + '\n', blocks: [{ paragraphs: [{ lines: [{ words }] }] }] };
};
const times = (count, ...words) => Array.from({ length: count }, (_, i) => words[i % words.length]);

test('rest-48 006 signs read into a page without text are left out, and text stays', () => {
  // What the engine reads on blank scans with noise and dust
  assert.equal(pageText(answer(['bd:34', '>:88', '*:0', '_:48', '=:79', '=:58', '-:0', '1\":0', 'a:45', 'an:27', '|:49', '=:56'])), '');
  assert.equal(pageText(answer(['.:52', 'oe?:0', 'A:3', 'e:64', 'e:49', 'od:13', 'e:73', 'e:74'])), '');
  assert.equal(pageText(answer([...times(40, 'ee:20', '.:60', '-:85'), 'Re:77'])), '');
  assert.equal(pageText({ text: '\n', blocks: null }), '');
  for (const words of [['Page:95', '2:96'], ['7:96'], ['$5:95'], ['KX7:86', '9QF:77', '42:96'], ['Helo:62', 'wrld:64'], ['STOP:91', '=:20', '|:10']]) assert.equal(pageText(answer(words)), answer(words).text.trim());
  // A full page of a very poor copy
  const poor = answer([...times(250, 'teh:30', 'Phe:25'), 'send:83']);
  assert.equal(pageText(poor), poor.text.trim());
});

test('rest-48 006 pages without text and pages that are hard to read are named', () => {
  const good = { text: 'a', confidence: 95 }, poor = { text: 'b', confidence: 30 }, empty = { text: '', confidence: 95 };
  assert.deepEqual(pageNotes([good, good]), []);
  assert.deepEqual(pageNotes([empty]), []); // The result itself says it.
  assert.deepEqual(pageNotes([good, empty, good]), ['No text was found on page 2.']);
  assert.deepEqual(pageNotes([empty, poor, empty, poor]), ['No text was found on pages 1, 3.', 'The text on pages 2, 4 is hard to read, so many of its words are probably wrong. A sharper scan helps.']);
  assert.match(pageNotes([poor])[0], /^The text on this page is hard to read/);
});

const big = (value) => { const out = Buffer.alloc(4); out.writeUInt32BE(value); return out; };
const little = (value, size = 4) => { const out = Buffer.alloc(size); out.writeUIntLE(value, 0, size); return out; };
const join = (...parts) => new Uint8Array(Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part)))));
const chunk = (name, data) => Buffer.concat([big(data.length), Buffer.from(name), data, big(0)]);
const png = ({ colour = 2, more = [], frames } = {}) => join('\x89PNG\r\n\x1a\n', chunk('IHDR', Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, colour, 0, 0, 0])), ...(frames ? [chunk('acTL', Buffer.concat([big(frames), big(0)]))] : []), ...more, chunk('IDAT', deflateSync(Buffer.alloc(14))), chunk('IEND', Buffer.alloc(0)));
// A GIF of 1 × 1 pixel with this many pictures
const gif = (count) => join('GIF89a', [1, 0, 1, 0, 128, 0, 0, 0, 0, 0, 255, 255, 255], ...Array.from({ length: count }, () => [0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0]), [0x3b]);
const part = (name, data) => join(name, little(data.length), data, Buffer.alloc(data.length & 1));
const webp = (...parts) => { const body = join('WEBP', ...parts); return join('RIFF', little(body.length), body); };
const frame = part('ANMF', join(Buffer.alloc(16), part('VP8 ', Buffer.alloc(30))));
const jpeg = join([0xff, 0xd8, 0xff, 0xda, 0, 2, 1, 2, 0xff, 0, 3, 0xff, 0xd9]);
const bmp = join('BM', little(54 + 8), little(0), little(54), little(40), little(1), little(2), little(1, 2), little(24, 2), Buffer.alloc(24), Buffer.alloc(8));
const icon = join([0, 0, 1, 0, 2, 0], [16, 16, 0, 0, 1, 0, 32, 0], little(4), little(38), [32, 32, 0, 0, 1, 0, 32, 0], little(4), little(42), Buffer.alloc(8));

test('the format of a picture is read from its content', () => {
  for (const [format, bytes] of Object.entries({ PNG: png(), GIF: gif(1), WebP: webp(part('VP8 ', Buffer.alloc(4))), JPEG: jpeg, BMP: bmp, ICO: icon, AVIF: avifSample, HEIC: heicSample, SVG: join('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>'), JXL: join([0xff, 0x0a, 1, 2]) })) {
    assert.equal(formatOfBytes(new Uint8Array(bytes)), format);
  }
  assert.equal(formatOfBytes(join([0, 0, 2, 0, 1, 0, 32, 32, 0, 0])), 'ICO', 'a pointer file');
  assert.equal(formatOfBytes(join([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 64, 0])), '', 'a TGA file');
  assert.equal(formatOfBytes(join('BMW 320, 2019')), '');
});

test('a picture file tells whether it moves', () => {
  const moves = (bytes) => Boolean(inspectPicture(new Uint8Array(bytes)).animated);
  for (const bytes of [gif(2), png({ frames: 3 }), webp(part('VP8X', Buffer.alloc(10)), frame, frame), join(big(20), 'ftypavis', big(0), 'avif')]) assert.equal(moves(bytes), true);
  for (const bytes of [gif(1), png(), png({ frames: 1 }), webp(part('VP8 ', Buffer.alloc(30))), webp(part('VP8X', Buffer.alloc(10)), frame), avifSample, heicSample, jpeg, bmp, icon]) assert.equal(moves(bytes), false);
});

test('a picture file tells whether it ends too early', () => {
  const state = (bytes, end) => { const { incomplete, short } = inspectPicture(new Uint8Array(bytes).subarray(0, end)); return incomplete ? 'incomplete' : short ? 'short' : 'whole'; };
  const whole = { png: png(), gif: gif(1), film: gif(3), webp: webp(part('VP8 ', Buffer.alloc(30))), moving: webp(part('VP8X', Buffer.alloc(10)), frame, frame), jpeg, bmp, icon, avif: avifSample, heic: heicSample };
  for (const [name, bytes] of Object.entries(whole)) {
    assert.equal(state(bytes), 'whole', name);
    // Something behind the end, such as the clip of a moving photo, is no fault.
    if (!['avif', 'heic'].includes(name)) assert.equal(state(join(bytes, [1, 2, 3])), 'whole', name);
  }
  assert.equal(state(whole.png, -20), 'incomplete');
  assert.equal(state(whole.png, -12), 'whole', 'only the end mark is missing, so all pixels are there');
  assert.equal(state(whole.gif, -4), 'incomplete');
  assert.equal(state(whole.film, -4), 'whole', 'the first picture is complete');
  assert.equal(state(whole.webp, -4), 'incomplete');
  assert.equal(state(whole.moving, -4), 'whole');
  assert.equal(state(whole.bmp, -1), 'incomplete');
  assert.equal(state(whole.icon, -1), 'incomplete');
  assert.equal(state(join(whole.icon.subarray(0, 14), little(400), whole.icon.subarray(18))), 'whole', 'the smaller icon is not the one that is shown');
  for (const name of ['jpeg', 'avif', 'heic']) assert.equal(state(whole[name], -2), 'short', name);
  // Every place to cut, and every single changed byte: an answer, never an error or an endless loop
  for (const bytes of Object.values(whole)) for (let i = 0; i < bytes.length; i++) {
    inspectPicture(new Uint8Array(bytes).subarray(0, i));
    const changed = new Uint8Array(bytes);
    changed[i] = 255;
    inspectPicture(changed);
  }
  assert.match(pictureNote({ incomplete: true, animated: true }), /^The file is cut off or damaged, so a part of the picture is missing\. Only the first picture of the animation was used\.$/);
  assert.match(pictureNote({ short: true }), /can be missing or blurred/);
  assert.equal(pictureNote({}), '');
});

test('the same note about several files is said once, with their names', async () => {
  const files = Array.from({ length: 8 }, (_, i) => new File(['x'], `${i + 1}.gif`));
  const { all, mixed, many } = withRemovedNotes({
    all: { fields: [{ type: 'files' }], run: ({ files }) => { for (const file of files) rememberNote(file, 'Only the first picture was used.'); return {}; } },
    mixed: { fields: [{ type: 'files' }], run: ({ files }) => { rememberNote(files[0], 'It is cut off.'); rememberRemoved(files[1], ['scripts']); rememberRemoved(files[2], ['scripts']); return { note: 'Done.' }; } },
    many: { fields: [{ type: 'files' }], run: ({ files }) => { files.forEach((file, i) => rememberNote(file, `Note ${i}.`)); return {}; } },
  });
  assert.equal((await all.run({ files })).note, '1.gif, 2.gif, 3.gif, 4.gif, 5.gif and 3 more files: Only the first picture was used.');
  assert.equal((await all.run({ files: files.slice(0, 1) })).note, 'Only the first picture was used.');
  assert.equal((await mixed.run({ files })).note, 'Done. 1.gif: It is cut off. Left out of 2.gif, 3.gif: scripts.');
  assert.match((await many.run({ files })).note, /^1\.gif: Note 0\. .*5\.gif: Note 4\. 3 more files were not used completely either\.$/);
});

const picture = (width, height, colourAt) => {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) pixels.set(colourAt(i % width, Math.floor(i / width)), i * 4);
  return pixels;
};
const shown = ({ palette, indexes }) => Uint8ClampedArray.from([...indexes].flatMap((index) => palette[index]));
const coloursOf = (palette) => new Set(palette.map((color) => color.join())).size;

test('a picture with no more colors than the palette may have keeps every pixel', () => {
  const small = picture(600, 400, (x, y) => (x === 301 && y === 203 ? [208, 0, 0, 255] : y < 20 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  for (const dither of [true, false]) {
    const result = indexedPicture(small, 600, 32, dither);
    assert.equal(result.palette.length, 3);
    assert.deepEqual(shown(result), small);
  }
  const full = picture(32, 32, (x, y) => [x * 8, y >> 2, 7, 255]);
  assert.deepEqual(shown(indexedPicture(full, 32, 256, true)), full, 'exactly 256 colors');
  // Clear pixels are all the same, whatever color they have.
  const logo = picture(20, 20, (x) => (x < 10 ? [x, 9, 9, 0] : [200, 10, 10, x < 12 ? 100 : 255]));
  assert.deepEqual(indexedPicture(logo, 20, 32, true).palette, [[0, 0, 0, 0], [200, 10, 10, 100], [200, 10, 10, 255]]);
});

test('with more colors, a small spot of its own color stays and no color stands twice in the palette', () => {
  // A smooth picture with 4,096 colors, and a red spot of 3 × 3 pixels on it
  const busy = picture(512, 512, (x, y) => (x > 99 && x < 103 && y > 99 && y < 103 ? [255, 0, 0, 255] : [20, 60 + (x >> 3), 100 + (y >> 3), 255]));
  for (const limit of [32, 64, 128, 256]) for (const dither of [true, false]) {
    const { palette, indexes } = indexedPicture(busy, 512, limit, dither);
    assert.ok(palette.length <= limit && palette.length > limit / 2, `${palette.length} of ${limit}`);
    assert.equal(coloursOf(palette), palette.length);
    assert.equal(new Set(indexes).size, palette.length, 'all of them are used');
    assert.deepEqual(palette[indexes[101 * 512 + 101]], [255, 0, 0, 255]);
  }
  const fade = indexedPicture(picture(256, 256, (x, y) => [x, y, 0, y < 9 ? 0 : x < 128 ? 255 : Math.max(1, 255 - (y >> 1))]), 256, 64, true);
  assert.ok(fade.palette.length <= 64);
  assert.deepEqual(fade.palette[fade.indexes[5]], [0, 0, 0, 0]);
  assert.ok(Array.from({ length: 200 }, (_, y) => fade.palette[fade.indexes[(y + 20) * 256 + 5]][3]).every((alpha) => alpha === 255), 'opaque pixels stay opaque');
});

test('the time for a palette grows with the picture, not faster', () => {
  const time = (side) => {
    const many = new Uint32Array(side * side).map((_, i) => 0xff000000 | (i * 7919 % 20011) * 513), pixels = new Uint8ClampedArray(many.buffer);
    const start = processorTime();
    indexedPicture(pixels, side, 256, false);
    return processorTime() - start;
  };
  time(200);
  const short = time(424), long = time(1200);
  assert.ok(long < 24 * Math.max(20, short), `${short} ms and ${long} ms`);
});
