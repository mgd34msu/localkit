// Which pictures keep their file when PDF Studio puts them on a page.
import assert from 'node:assert/strict';
import test from 'node:test';
import { hasPlainColours } from '../../src/shared/pdf-image.js';
import { placeOnPage, placeSeen, turnedSize } from '../../src/shared/pdf-places.js';
import { CURVES, DISPLAY_P3, SRGB, colourProfile, withPngChunk, withProfile } from '../verification/colour-profiles.mjs';

// Only the headers count here.
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001080200000000000000', 'hex'), Buffer.from('0000000049444154', 'hex'), Buffer.alloc(4)]);
const jpeg = (colours) => Buffer.from(`ffd8ffe000104a46494600010100000100010000ffc0${(8 + colours * 3).toString(16).padStart(4, '0')}0800010001${colours.toString(16).padStart(2, '0')}${'011100'.repeat(colours)}ffda0008010100003f0000`, 'hex');
const numbers = (...values) => { const out = Buffer.alloc(values.length * 4); values.forEach((value, i) => out.writeUInt32BE(value, i * 4)); return out; };

test('LK-388 a stamp keeps its file only when its numbers are sRGB colours', async () => {
  const profiles = [
    ['sRGB', true, colourProfile(SRGB)], ['sRGB with a table', true, colourProfile(SRGB, CURVES.table(1024))], ['grey', true, colourProfile(null)],
    ['Display P3', false, colourProfile(DISPLAY_P3)], ['sRGB primaries, gamma 1.8', false, colourProfile(SRGB, CURVES.gamma(1.8))], ['sRGB primaries, gamma 2.2', false, colourProfile(SRGB, CURVES.gamma(2.2))],
    ['linear', false, colourProfile(SRGB, CURVES.gamma(1))], ['grey, gamma 1.8', false, colourProfile(null, CURVES.gamma(1.8))], ['cut off', false, colourProfile(SRGB).subarray(0, 200)], ['empty', false, Buffer.alloc(0)],
  ];
  for (const [name, plain, profile] of profiles) {
    for (const [kind, picture] of [['PNG', withProfile(png, profile)], ['JPEG', profile.length ? withProfile(jpeg(3), profile) : null], ['JPEG in parts', profile.length ? withProfile(jpeg(3), profile, 90) : null]]) {
      if (picture) assert.equal(await hasPlainColours(picture), plain, `${name}, ${kind}`);
    }
  }
  assert.equal(await hasPlainColours(jpeg(1)), true, 'grey JPEG');
  assert.equal(await hasPlainColours(jpeg(3)), true, 'JPEG without a profile');
  assert.equal(await hasPlainColours(jpeg(4)), false, 'CMYK JPEG');
  assert.equal(await hasPlainColours(png), true, 'PNG without a profile');
  const p3 = withProfile(png, colourProfile(DISPLAY_P3));
  for (const [name, plain, picture] of [
    ['sRGB', true, withPngChunk(png, 'sRGB', Buffer.from([0]))],
    ['cICP for sRGB wins over a profile', true, withPngChunk(p3, 'cICP', Buffer.from([1, 13, 0, 1]))],
    ['cICP for Display P3', false, withPngChunk(png, 'cICP', Buffer.from([12, 13, 0, 1]))],
    ['a profile wins over sRGB', false, withPngChunk(p3, 'sRGB', Buffer.from([0]))],
    ['gAMA of sRGB', true, withPngChunk(png, 'gAMA', numbers(45455))], ['gAMA 1.0', false, withPngChunk(png, 'gAMA', numbers(100000))],
    ['cHRM of sRGB', true, withPngChunk(png, 'cHRM', numbers(31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000))],
    ['cHRM of Display P3', false, withPngChunk(png, 'cHRM', numbers(31270, 32900, 68000, 32000, 26500, 69000, 15000, 6000))],
  ]) assert.equal(await hasPlainColours(picture), plain, name);
});

test('a place on a turned page is found from where it is seen, and the other way round', () => {
  const size = { w: 600, h: 800 };
  // The top left corner as it is seen, and a place 10 to the right and 30 down from there, on the page before it is turned
  const places = { 0: [[0, 0], [10, 30]], 90: [[0, 800], [30, 790]], 180: [[600, 800], [590, 770]], 270: [[600, 0], [570, 10]] };
  for (const [rot, [corner, inside]] of Object.entries(places)) {
    assert.deepEqual([placeOnPage(0, 0, rot, size), placeOnPage(10, 30, rot, size)], [corner, inside], rot);
    assert.deepEqual([placeSeen(...corner, rot, size), placeSeen(...inside, rot, size)], [[0, 0], [10, 30]], rot);
  }
  assert.deepEqual([0, 90, 180, 270].map(rot => turnedSize(size, rot).w), [600, 800, 600, 800]);
});
