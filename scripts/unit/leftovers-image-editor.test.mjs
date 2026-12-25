// The pixels of a brush stroke in the Image Editor.
import assert from 'node:assert/strict';
import test from 'node:test';
import { joinCover, paintPixels } from '../../src/shared/retouch.js';

const cover = (...shares) => Uint8ClampedArray.from(shares.flatMap((share) => [0, 0, 0, share]));
const paint = (before, ink, share) => [...paintPixels(Uint8ClampedArray.from(before), ink && Uint8ClampedArray.from(ink), cover(share))];

test('a brush paints with its color, and as much as it covers', () => {
  assert.deepEqual(paint([10, 20, 30, 255], [200, 100, 50, 255], 255), [200, 100, 50, 255]);
  assert.deepEqual(paint([10, 20, 30, 255], [200, 100, 50, 255], 0), [10, 20, 30, 255]);
  assert.deepEqual(paint([0, 0, 0, 255], [200, 100, 50, 255], 51), [40, 20, 10, 255]);
  // On a transparent pixel the color is the painted one, without a dark edge.
  assert.deepEqual(paint([0, 0, 0, 0], [200, 100, 50, 255], 51), [200, 100, 50, 51]);
});
test('a half transparent color is laid over the pixel, as the Porter-Duff rule for "over" says', () => {
  assert.deepEqual(paint([0, 0, 0, 0], [255, 0, 0, 128], 255), [255, 0, 0, 128]);
  // 0.5 over 0.5: opacity 0.75, two thirds of the upper color
  const [r, g, b, a] = paint([0, 0, 255, 128], [255, 0, 0, 128], 255);
  assert.ok(Math.abs(a - 191.7) <= 1 && Math.abs(r - 170.2) <= 1 && !g && Math.abs(b - 84.8) <= 1, `${[r, g, b, a]}`);
});
test('overlapping pieces of a stroke cover a pixel as much as the strongest of them', () => {
  const whole = new Uint8Array(12), place = { x: 1, y: 1, w: 2, h: 2 };
  assert.equal(joinCover(whole, 4, place, cover(10, 200, 0, 128)), true);
  const second = cover(90, 128, 0, 128);
  assert.equal(joinCover(whole, 4, place, second), true);
  assert.deepEqual([[...whole], [...second]], [[0, 0, 0, 0, 0, 90, 200, 0, 0, 0, 128, 0], [...cover(90, 200, 0, 128)]]);
  assert.equal(joinCover(whole, 4, place, cover(90, 5, 0, 1)), false, 'nothing new');
});
test('without a color the brush erases, and the bytes that are given stay as they are', () => {
  assert.deepEqual(paint([10, 20, 30, 200], null, 51), [10, 20, 30, 160]);
  assert.equal(paint([10, 20, 30, 200], null, 255)[3], 0);
  const before = Uint8ClampedArray.of(1, 2, 3, 255);
  paintPixels(before, Uint8ClampedArray.of(9, 9, 9, 255), cover(255));
  assert.deepEqual([...before], [1, 2, 3, 255]);
});
