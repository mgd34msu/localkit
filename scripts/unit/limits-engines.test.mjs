// What Firefox and WebKit do otherwise than Chromium, as far as it can be tested without a browser.
import assert from 'node:assert/strict';
import test from 'node:test';
import { playableDuration } from '../../src/shared/media.js';
import { colorsIn, hasPlainColours, toSRGB, understood } from '../../src/shared/picture-colors.js';
import { unstatedLength } from '../../src/shared/webm-length.js';
import { CURVES, DISPLAY_P3, SRGB, colourProfile, tableProfile, withPngChunk, withProfile } from '../verification/colour-profiles.mjs';

const part = (id, content) => [...id, 0x40 | content.length >> 8, content.length & 255, ...content];
// A recording as browsers write it: pictures at some milliseconds, and its length only if one is given.
const recording = (times, length = []) => new Blob([new Uint8Array([
  ...part([0x1a, 0x45, 0xdf, 0xa3], []),
  0x18, 0x53, 0x80, 0x67, 1, 255, 255, 255, 255, 255, 255, 255,
  ...part([0x15, 0x49, 0xa9, 0x66], [...part([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40]), ...length]),
  ...part([0x16, 0x54, 0xae, 0x6b], part([0xae], [...part([0xd7], [1]), ...part([0x83], [1])])),
  ...part([0x1f, 0x43, 0xb6, 0x75], [...part([0xe7], [0]), ...times.flatMap((time) => part([0xa3], [0x81, time >> 8, time & 255, 0x80, 7]))]),
])]);
const media = (duration) => ({ duration, currentTime: 0, addEventListener() {}, removeEventListener() {} });

test('a recording has its whole length also in WebKit on Linux, which states only the part that it has read', async () => {
  const live = recording([0, 1000, 1950, 2900]);
  assert.equal(await unstatedLength(live), 3);
  assert.equal(await playableDuration(media(0.9), live, 1), 3);
  // Safari on a Mac says 0 or nothing. No media engine is needed for it.
  for (const none of [0, NaN]) assert.equal(await playableDuration(media(none), live, 1), 3);
  // What the browser says counts where the file states its length, or where it knows more than the file.
  const stated = recording([0, 1000, 2900], part([0x44, 0x89], [0x45, 0x3b, 0x80, 0]));
  assert.equal(await unstatedLength(stated), 0);
  assert.equal(await playableDuration(media(2.95), stated, 1), 2.95);
  assert.equal(await playableDuration(media(3.2), live, 1), 3.2);
  assert.equal(await playableDuration(media(5), new Blob(['RIFF']), 1), 5);
});

test('the colors of a picture with a profile become those of sRGB, as browsers convert them', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 0, 0, 0, 0, 0, 0, 0]);
  const colorsOf = async (profile) => (await colorsIn(withProfile(jpeg, profile))).icc;
  assert.deepEqual(Buffer.from(await colorsOf(colourProfile(DISPLAY_P3))), colourProfile(DISPLAY_P3));
  const curves = (curve) => ({ curves: [curve, curve, curve] }), encoded = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  const changed = (given, pixels) => { const data = Uint8ClampedArray.from(pixels); toSRGB(given)(data); return [...data]; };
  assert.deepEqual(changed({ ...curves(encoded), primaries: DISPLAY_P3 }, [212, 61, 52, 255, 128, 128, 128, 40]), [231, 40, 40, 255, 128, 128, 128, 40]);
  const all = Array.from({ length: 256 }, (_, i) => [i, 255 - i, i ^ 90, 255]).flat();
  assert.deepEqual(changed({ ...curves(encoded), primaries: SRGB }, all), all);
  assert.deepEqual(changed({ ...curves((x) => x), primaries: null }, [55, 55, 55, 255]), [128, 128, 128, 255]);
  assert.equal(toSRGB({ ...curves(() => NaN), primaries: SRGB }), null);
});

const png = Buffer.alloc(45), words = (...values) => Buffer.from(Uint32Array.from(values).buffer).swap32();
png.write('89504e470d0a1a0a0000000d49484452', 'hex');
png[25] = 2; // with colors
png.write('IDAT', 37);
const read = async (bytes) => understood(await colorsIn(bytes));
const numbered = (...values) => withPngChunk(png, 'cICP', Buffer.from(values));
// A BMP that gives the places of red, green and blue, and the exponents of their curves.
const bitmap = (places, exponent) => {
  const bytes = Buffer.alloc(138);
  bytes.write('BM');
  bytes[14] = 124;
  places.forEach((value, i) => bytes.writeInt32LE(Math.round(value * 2 ** 30), 74 + i * 4));
  for (let i = 0; i < 3; i++) bytes.writeInt32LE(exponent * 65536, 110 + i * 4);
  return bytes;
};
const ADOBE = [[0.6097, 0.3111, 0.0195], [0.2053, 0.6257, 0.0609], [0.1492, 0.0632, 0.7446]];

test('tables, curves and numbers of colors in a picture give what Firefox shows on a screen without a profile', async () => {
  const given = [200, 120, 40, 255, 128, 128, 128, 255, 30, 180, 90, 255, 60, 90, 160, 255, 240, 200, 180, 255], table = (type, isLab) => withProfile(png, tableProfile(ADOBE, (x) => x ** (isLab ? 1 : 2.2), type, isLab));
  const places = withPngChunk(withPngChunk(png, 'gAMA', words(55556)), 'cHRM', words(31270, 32900, 64000, 33000, 21000, 71000, 15000, 6000));
  for (const [name, bytes, wanted] of [
    ['mft1, XYZ', table('mft1', false), [224, 121, 17, 129, 129, 129, 0, 182, 84, 34, 90, 164, 253, 201, 180]],
    ['mft1, Lab', table('mft1', true), [232, 159, 57, 174, 158, 143, 0, 185, 108, 116, 117, 168, 255, 220, 193]],
    ['mft2, XYZ', table('mft2', false), [224, 121, 25, 129, 129, 129, 0, 181, 83, 35, 90, 164, 253, 201, 181]],
    ['mft2, Lab', table('mft2', true), [230, 158, 58, 172, 157, 143, 0, 185, 108, 114, 117, 168, 255, 219, 193]],
    ['mAB, XYZ', table('mAB ', false), [224, 121, 25, 129, 129, 129, 0, 181, 83, 35, 90, 164, 253, 201, 181]],
    ['mAB, Lab', table('mAB ', true), [232, 159, 57, 174, 158, 142, 0, 186, 108, 116, 117, 167, 255, 220, 193]],
    ['curve 1', withProfile(png, colourProfile(DISPLAY_P3, CURVES.para(1, 2.4, 0.95, 0.05))), [213, 115, 0, 128, 128, 128, 0, 183, 78, 50, 91, 165, 248, 198, 177]],
    ['curve 2', withProfile(png, colourProfile(DISPLAY_P3, CURVES.para(2, 2.4, 0.9, 0.05, 0.02))), [205, 115, 36, 127, 127, 127, 0, 177, 83, 62, 94, 160, 237, 191, 171]],
    ['curve 4', withProfile(png, colourProfile(DISPLAY_P3, CURVES.para(4, 2.4, 0.94, 0.05, 0.08, 0.04, 0.001, 0.001))), [211, 114, 0, 127, 127, 127, 0, 181, 77, 50, 90, 163, 245, 196, 175]],
    ['BT.2020', numbered(9, 14, 0, 1), [237, 105, 0, 128, 128, 128, 0, 190, 74, 0, 92, 166, 255, 194, 176]],
    ['PQ', numbered(9, 16, 0, 1), [129, 0, 0, 24, 24, 24, 0, 77, 0, 0, 6, 53, 240, 80, 63]],
    ['HLG', numbered(9, 18, 0, 1), [184, 59, 0, 82, 82, 82, 0, 134, 44, 0, 59, 111, 255, 141, 121]],
    ['P3, linear', numbered(12, 8, 0, 1), [238, 180, 97, 188, 188, 188, 0, 222, 155, 126, 161, 212, 252, 228, 217]],
    ['XYZ, logarithm', numbered(10, 9, 0, 1), [255, 0, 47, 89, 89, 89, 0, 186, 13, 0, 78, 123, 255, 0, 141]],
    ['gAMA and cHRM', places, [231, 139, 45, 146, 146, 146, 0, 193, 103, 58, 109, 178, 255, 210, 192]],
    ['BMP', bitmap([0.64, 0.33, 0.03, 0.21, 0.71, 0.08, 0.15, 0.06, 0.79], 1.8), [231, 139, 45, 146, 146, 146, 0, 193, 103, 58, 109, 178, 255, 210, 192]],
  ]) {
    const data = Uint8ClampedArray.from(given);
    toSRGB(await read(bytes))(data);
    const seen = [...data].filter((_, i) => i % 4 < 3);
    assert.ok(seen.every((value, i) => Math.abs(value - wanted[i]) <= 1), `${name}: ${seen} instead of ${wanted}`);
  }
});

test('what browsers pass over in a picture does not change its colors', async () => {
  const gray = colourProfile(null, CURVES.gamma(1.8)), jpeg = (parts) => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 9, 0, 9, parts, ...Array(9).fill(0), 0xff, 0xda, 0, 0, 0, 0, 0, 0, 0, 0]);
  for (const [name, bytes] of Object.entries({ 'gray profile in a PNG': withProfile(png, gray), 'gray profile in a JPEG': withProfile(jpeg(3), gray), 'numbers with a matrix': numbered(9, 13, 1, 1), 'a curve without a number': numbered(9, 2, 0, 1), 'a curve that Firefox does not know': numbered(9, 17, 0, 1), 'an empty BMP header': bitmap([], 0) })) assert.equal(await read(bytes), 'plain', name);
  assert.equal((await read(withProfile(jpeg(1), gray))).primaries, null);
  assert.equal(await read(withProfile(jpeg(4), tableProfile(ADOBE, (x) => x))), null);
  // Other browsers use some of these, so a PDF gets the picture as the browser shows it.
  for (const bytes of [withProfile(png, gray), numbered(9, 13, 1, 1), numbered(1, 7, 0, 1), numbered(9, 2, 0, 1)]) assert.equal(await hasPlainColours(bytes), false);
  // A damaged profile claims four billion numbers.
  const damaged = colourProfile(DISPLAY_P3, CURVES.table(9));
  damaged.writeUInt32BE(0xffffffff, damaged.indexOf('curv') + 8);
  await assert.rejects(read(withProfile(png, damaged)), RangeError);
  // The first of two parts with the same name counts, and what comes after a part that is passed over.
  assert.deepEqual((await colorsIn(withPngChunk(numbered(9, 13, 0, 1), 'cICP', Buffer.from([12, 13, 0, 1])))).cicp, [12, 13, 0, 1]);
  assert.ok((await read(withPngChunk(withProfile(png, tableProfile(ADOBE, (x) => x)), 'cICP', Buffer.from([9, 13, 1, 1])))).table);
  // In an AVIF, 2 stands for sRGB, and a profile counts more than numbers.
  const avif = (...parts) => Buffer.concat([Buffer.from('\0\0\0\x10ftypavif\0\0\0\0'), ...parts, Buffer.alloc(20)]), box = (kind, data) => Buffer.concat([words(12 + data.length), Buffer.from('colr' + kind), data]);
  assert.equal(await read(avif(box('nclx', Buffer.from([0, 2, 0, 2, 0, 6, 128])))), 'plain');
  assert.ok((await read(avif(box('nclx', Buffer.from([0, 9, 0, 16, 0, 9, 128])), box('prof', tableProfile(ADOBE, (x) => x))))).table);
});

test('a picture that a browser plays as a film without a length is refused', async () => {
  await assert.rejects(playableDuration(media(0), new File([Buffer.from('89504e470d0a1a0a', 'hex')], 'cover.png')), /cannot play cover\.png/);
});
