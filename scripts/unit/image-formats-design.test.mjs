// Reading TIFF pages and icons, and the size of WebP files.
import assert from 'node:assert/strict';
import test from 'node:test';
import utif from 'utif';
import { sizeInFile } from '../../src/shared/canvas.js';
import { iconImages } from '../../src/shared/icons.js';
import { tiffPage, tiffPages, tiffPixels } from '../../src/shared/pictures.js';

const width = 20, height = 18;
const samples = Uint8Array.from({ length: width * height * 3 }, (_, i) => i * 37 % 256);
const shown = [...Array(width * height).keys()].flatMap(i => [...samples.subarray(i * 3, i * 3 + 3), 255]);
// A TIFF file in little-endian order without compression. Its parts are strips or tiles.
function tiffFile(parts, tags, { next = 0 } = {}) {
  const entries = Object.entries({ 256: [width], 257: [height], 258: [8, 8, 8], 259: [1], 262: [2], 277: [3], ...tags });
  const places = parts.map((_, i) => 8 + parts.slice(0, i).reduce((sum, part) => sum + part.length, 0));
  entries.push([tags[322] ? 324 : 273, places], [tags[322] ? 325 : 279, parts.map(part => part.length)]);
  entries.sort((a, b) => a[0] - b[0]);
  const list = 8 + parts.reduce((sum, part) => sum + part.length, 0);
  let extra = list + 6 + entries.length * 12;
  const view = new DataView(new ArrayBuffer(extra + entries.reduce((sum, [, values]) => sum + values.length * 4, 0)));
  const put = (at, value) => view.setUint32(at, value, true);
  view.setUint16(0, 0x4949); view.setUint16(2, 42, true); put(4, list);
  parts.forEach((part, i) => new Uint8Array(view.buffer).set(part, places[i]));
  view.setUint16(list, entries.length, true);
  entries.forEach(([tag, values], i) => {
    const at = list + 2 + i * 12;
    view.setUint16(at, tag, true); view.setUint16(at + 2, 4, true); put(at + 4, values.length);
    if (values.length === 1) put(at + 8, values[0]);
    else { put(at + 8, extra); values.forEach((value, k) => put(extra + k * 4, value)); extra += values.length * 4; }
  });
  put(list + 2 + entries.length * 12, next);
  return view.buffer;
}
// Tiles of 16 × 16 pixels. With a predictor each value is stored as the difference to the pixel on its left.
function tiles(channels, predictor) {
  const out = [];
  for (const channel of channels) for (let top = 0; top < height; top += 16) for (let left = 0; left < width; left += 16) {
    const own = Array.isArray(channel) ? channel : [channel], tile = new Uint8Array(256 * own.length);
    const value = (x, y, c) => x < width && y < height ? samples[(y * width + x) * 3 + c] : 0;
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) own.forEach((c, k) => { tile[(y * 16 + x) * own.length + k] = value(left + x, top + y, c) - (predictor && x ? value(left + x - 1, top + y, c) : 0); });
    out.push(tile);
  }
  return out;
}

test('LK-596 tiles, planes and predictors in every combination give the same picture', () => {
  const plane = c => samples.filter((_, i) => i % 3 === c);
  const files = {
    strips: tiffFile([samples.subarray(0, 600), samples.subarray(600)], { 278: [10] }),
    planes: tiffFile([0, 1, 2].map(plane), { 278: [height], 284: [2] }),
    tiles: tiffFile(tiles([[0, 1, 2]]), { 322: [16], 323: [16] }),
    'tiles with a predictor': tiffFile(tiles([[0, 1, 2]], true), { 322: [16], 323: [16], 317: [2] }),
    'planes of tiles with a predictor': tiffFile(tiles([0, 1, 2], true), { 322: [16], 323: [16], 317: [2], 284: [2] }),
  };
  for (const [name, file] of Object.entries(files)) {
    const { data, incomplete } = tiffPixels(utif, file);
    assert.deepEqual([...data], shown, name);
    assert.equal(incomplete, false, name);
  }
});

test('LK-596 a file whose end is missing says so, and other files are refused', () => {
  const file = tiffFile([samples.subarray(0, 600), samples.subarray(600)], { 278: [10] });
  const [page] = tiffPages(utif, file);
  page.t273[1] = file.byteLength - 50;
  const { data, incomplete } = tiffPage(utif, file, page);
  assert.equal(incomplete, true);
  assert.deepEqual([...data.subarray(0, 800)], shown.slice(0, 800));
  assert.throws(() => tiffPages(utif, new TextEncoder().encode('this is only a text').buffer), /not a TIFF file/);
  assert.throws(() => tiffPages(utif, file.slice(0, 900)), /damaged or cut off/);
  // The library would read a list of pages that leads back to its start for ever.
  const list = new DataView(file).getUint32(4, true);
  assert.throws(() => tiffPages(utif, tiffFile([samples.subarray(0, 600), samples.subarray(600)], { 278: [10] }, { next: list })), /damaged or cut off/);
});

test('LK-596 parts without data are reported, and a page without any data is damaged', () => {
  const parts = [samples.subarray(0, 600), samples.subarray(600)];
  // The place and the length of a part, or only one of them, are 0. In tags 273 and 279 for strips, 324 and 325 for tiles.
  for (const [name, file, place, length] of [['strips', () => tiffFile(parts, { 278: [10] }), 't273', 't279'], ['tiles', () => tiffFile(tiles([[0, 1, 2]]), { 322: [16], 323: [16] }), 't324', 't325'], ['planes', () => tiffFile([0, 1, 2].map(c => samples.filter((_, i) => i % 3 === c)), { 278: [height], 284: [2] }), 't273', 't279']]) {
    for (const gone of [[place, length], [place], [length]]) {
      const buffer = file(), [page] = tiffPages(utif, buffer);
      for (const tag of gone) page[tag][page[tag].length - 1] = 0;
      const { data, incomplete } = tiffPage(utif, buffer, page);
      assert.equal(incomplete, true, `${name} ${gone}`);
      assert.deepEqual([...data.subarray(0, 4)], name === 'planes' ? [samples[0], samples[1], 0, 255] : shown.slice(0, 4), name);
      const [empty] = tiffPages(utif, buffer);
      for (const tag of gone) empty[tag].fill(0);
      assert.throws(() => tiffPage(utif, buffer, empty), /No picture data/, `${name} ${gone}`);
    }
  }
  // The first page of a whole file as the Studios open it, with no data at all.
  const file = tiffFile([samples], { 278: [height] }), view = new DataView(file), list = view.getUint32(4, true);
  const entry = number => { for (let at = list + 2; ; at += 12) if (view.getUint16(at, true) === number) return at + 8; };
  // Like ImageMagick: the length of the only part follows from the file, its place does not.
  view.setUint32(entry(279), 0, true);
  assert.deepEqual([...tiffPixels(utif, file).data], shown);
  view.setUint32(entry(273), 0, true);
  assert.throws(() => tiffPixels(utif, file), /No picture data/);
  // Every part lies behind the end of the file.
  view.setUint32(entry(273), file.byteLength + 10, true);
  assert.throws(() => tiffPixels(utif, file), /No picture data/);
});

test('LK-596 the error names what cannot be read', () => {
  const reason = tags => { try { tiffPixels(utif, tiffFile([samples], { 278: [height], ...tags })); return ''; } catch (error) { return error.detail; } };
  assert.equal(reason({}), '');
  assert.equal(reason({ 259: [50000] }), 'ZSTD compression');
  assert.equal(reason({ 259: [2] }), 'CCITT RLE compression');
  assert.equal(reason({ 259: [12345] }), 'Compression type 12345');
  assert.equal(reason({ 262: [8] }), 'CIE Lab color');
  assert.equal(reason({ 258: [32, 32, 32] }), 'Color with 32 bits per channel');
});

// One icon in an .ico file. `rows` holds the lines from the bottom to the top, then those of the mask.
function icon(depth, rows, { side = 2, colors = 0, packing = 0, table = [], count = 1 } = {}) {
  const data = [...table.flat(), ...rows.flat()], bytes = new Uint8Array(62 + data.length), view = new DataView(bytes.buffer);
  view.setUint16(2, 1, true); view.setUint16(4, count, true);
  bytes.set([side, side], 6); view.setUint32(14, bytes.length - 22, true); view.setUint32(18, 22, true);
  view.setUint32(22, 40, true); view.setInt32(26, side, true); view.setInt32(30, side * 2, true); view.setUint16(34, 1, true); view.setUint16(36, depth, true);
  view.setUint32(38, packing, true); view.setUint32(54, colors, true);
  bytes.set(data, 62);
  return bytes;
}
test('LK-597 reads the color table, the mask and the opacity of icons', () => {
  const table = [[0, 0, 255, 0], [0, 255, 0, 0], [255, 0, 0, 0]], mask = [[0, 0, 0, 0], [0x80, 0, 0, 0]];
  const colors = [0, 0, 0, 0, 0, 0, 255, 255, 255, 0, 0, 255, 0, 255, 0, 255];
  assert.deepEqual([...iconImages(icon(4, [[0x01, 0, 0, 0], [0x12, 0, 0, 0], ...mask], { colors: 3, table }))[0].data], colors);
  assert.deepEqual([...iconImages(icon(8, [[0, 1, 0, 0], [1, 2, 0, 0], ...mask], { colors: 3, table }))[0].data], colors);
  // 32 bits with opacity: the mask does not count. Without any opacity it does.
  const sheer = [[1, 2, 3, 255, 4, 5, 6, 128], [7, 8, 9, 0, 10, 11, 12, 255]];
  assert.deepEqual([...iconImages(icon(32, [...sheer, ...mask]))[0].data], [9, 8, 7, 0, 12, 11, 10, 255, 3, 2, 1, 255, 6, 5, 4, 128]);
  const plain = sheer.map(row => row.map((value, i) => i % 4 === 3 ? 0 : value));
  assert.deepEqual([...iconImages(icon(32, [...plain, ...mask]))[0].data], [0, 0, 0, 0, 12, 11, 10, 255, 3, 2, 1, 255, 6, 5, 4, 255]);
  assert.deepEqual([...iconImages(icon(16, [[0x1f, 0x7c, 0xe0, 0x03], [0x1f, 0, 0, 0], ...mask]))[0].data], [0, 0, 0, 0, 0, 0, 0, 255, 255, 0, 255, 255, 0, 255, 0, 255]);
});
test('LK-597 a damaged icon does not hide the others', () => {
  const whole = icon(8, [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], { colors: 1, table: [[1, 2, 3, 0]] });
  assert.match(iconImages(whole.subarray(0, 60))[0].problem, /damaged or cut off/);
  const odd = icon(8, [[0]], { packing: 1 });
  assert.match(iconImages(odd)[0].problem, /This kind of icon cannot be read/);
  assert.throws(() => iconImages(new TextEncoder().encode('no icon at all')), /not a valid ICO or CUR file/);
});

test('a WebP file has at most 16,383 pixels per side', () => {
  assert.deepEqual(sizeInFile(16384, 100, 'WebP'), { width: 16383, height: 100 });
  assert.deepEqual(sizeInFile(100, 16384, 'WebP'), { width: 100, height: 16383 });
  assert.deepEqual(sizeInFile(16384, 100, 'PNG'), { width: 16384, height: 100 });
  assert.deepEqual(sizeInFile(16383, 1, 'WebP'), { width: 16383, height: 1 });
});
