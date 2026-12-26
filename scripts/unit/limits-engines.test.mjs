// What Firefox and WebKit do otherwise than Chromium, as far as it can be tested without a browser.
import assert from 'node:assert/strict';
import test from 'node:test';
import { playableDuration } from '../../src/shared/media.js';
import { colorsIn, toSRGB } from '../../src/shared/picture-colors.js';
import { unstatedLength } from '../../src/shared/webm-length.js';
import { DISPLAY_P3, SRGB, colourProfile, withProfile } from '../verification/colour-profiles.mjs';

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

test('a picture that a browser plays as a film without a length is refused', async () => {
  await assert.rejects(playableDuration(media(0), new File([Buffer.from('89504e470d0a1a0a', 'hex')], 'cover.png')), /cannot play cover\.png/);
});
