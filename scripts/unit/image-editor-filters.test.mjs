// Pixel work of the Image Editor: kernels, levels, areas of a similar color, healing.
import assert from 'node:assert/strict';
import test from 'node:test';
import { convolvePixels, healPixels, posterizePixels, similarPixels } from '../../src/shared/retouch.js';

const SHARPEN = [0, -1, 0, -1, 5, -1, 0, -1, 0], EMBOSS = [-2, -1, 0, -1, 1, 1, 0, 1, 2];
const picture = (width, height, color) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) data.set(color(x, y), i);
  return data;
};
const gray = (value) => [value, value, value, 255];

test('LK-028 a kernel is used as rows of a square, and the border repeats', () => {
  // One bright pixel in the middle of 3 × 3
  const dot = picture(3, 3, (x, y) => gray(x === 1 && y === 1 ? 110 : 100));
  const red = (data) => Array.from({ length: data.length / 4 }, (_, i) => data[i * 4]);
  assert.deepEqual(red(convolvePixels(dot, 3, 3, SHARPEN)), [100, 90, 100, 90, 150, 90, 100, 90, 100]);
  assert.deepEqual(red(convolvePixels(dot, 3, 3, EMBOSS)), [120, 110, 100, 110, 110, 90, 100, 90, 80]);
  assert.deepEqual(convolvePixels(picture(4, 3, () => [9, 80, 200, 255]), 4, 3, EMBOSS), picture(4, 3, () => [9, 80, 200, 255]));
  assert.deepEqual(red(convolvePixels(dot, 3, 3, Array(25).fill(1 / 25))).length, 9);
});

test('LK-028 transparent neighbors leave no seam', () => {
  const half = picture(6, 4, (x) => x < 3 ? [200, 100, 50, 255] : [0, 0, 0, 0]);
  assert.deepEqual(convolvePixels(half, 6, 4, SHARPEN), half);
  assert.deepEqual(convolvePixels(half, 6, 4, EMBOSS), half);
});

test('LK-293 posterize keeps black and white and rounds to the nearest level', () => {
  const steps = posterizePixels(picture(256, 1, (x) => gray(x)));
  // The values of `magick -size 256x1 gradient: -posterize 5`
  assert.deepEqual([0, 31, 32, 95, 96, 159, 160, 223, 224, 255].map((x) => steps[x * 4]), [0, 0, 64, 64, 128, 128, 191, 191, 255, 255]);
  assert.equal(steps[7], 255);
});

test('LK-718 areas of a similar color: tolerance, borders and a mask', () => {
  const ramp = picture(256, 3, (x) => gray(x)), count = (found) => found.reduce((sum, value) => sum + value, 0);
  assert.equal(count(similarPixels(ramp, 256, 3, 100, 1, 0)), 3);
  assert.equal(count(similarPixels(ramp, 256, 3, 100, 1, 1)), 9);
  assert.equal(count(similarPixels(ramp, 256, 3, 100, 1, 40)), 81 * 3);
  // Against a plain search over all neighbors, in a maze of random walls
  const width = 61, height = 47;
  let seed = 5;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const maze = picture(width, height, () => gray(random() < 0.36 ? 0 : 200)), mask = picture(width, height, (x, y) => [0, 0, 0, x + y < 70 ? 9 : 0]);
  const start = maze.findIndex((value, i) => i % 4 === 0 && value === 200 && i > 4 * width * 9 + 80) / 4;
  for (const allowed of [null, mask]) {
    const wanted = new Uint8Array(width * height), open = [start];
    while (open.length) {
      const at = open.pop(), x = at % width;
      if (wanted[at] || maze[at * 4] !== 200 || (allowed && !allowed[at * 4 + 3])) continue;
      wanted[at] = 1;
      if (x) open.push(at - 1);
      if (x < width - 1) open.push(at + 1);
      if (at >= width) open.push(at - width);
      if (at + width < wanted.length) open.push(at + width);
    }
    assert.ok(count(wanted) > 300);
    assert.deepEqual(similarPixels(maze, width, height, start % width, Math.floor(start / width), 0, allowed), wanted);
  }
});

test('LK-033 a fill of four million pixels needs no long list', () => {
  const size = 2048, plain = new Uint8ClampedArray(size * size * 4).fill(255);
  assert.ok(similarPixels(plain, size, size, 1000, 1000, 10).every((value) => value === 1));
});

test('LK-029 healing keeps the texture of the source and the light around the spot', () => {
  const width = 80, height = 60, inside = (x, y) => (x - 40) ** 2 + (y - 30) ** 2 < 18 ** 2;
  const wall = (x, y) => [60 + x * 1.5, 90 + y, 200 - x, 255], painted = picture(width, height, (x, y) => [255, 255, 255, inside(x, y) ? 255 : 0]);
  const before = picture(width, height, (x, y) => inside(x, y) && (x - 40) ** 2 + (y - 30) ** 2 < 12 ** 2 ? [255, 0, 0, 255] : wall(x, y));
  const worst = (healed, wanted) => { let most = 0; for (let i = 0; i < healed.length; i++) most = Math.max(most, Math.abs(healed[i] - wanted[i])); return most; };
  // From even ground of any color the wall comes back.
  assert.ok(worst(healPixels(before, picture(width, height, () => [20, 180, 90, 255]), painted, width, height), picture(width, height, wall)) <= 2);
  // Stripes of 10 levels are added to the wall. Next to the spot they average out only roughly.
  const stripes = picture(width, height, (x, y) => gray(100 + (x % 4 < 2 ? 5 : -5)));
  const striped = healPixels(before, stripes, painted, width, height);
  assert.ok(worst(striped, picture(width, height, (x, y) => inside(x, y) ? wall(x, y).map((value, c) => c < 3 ? value + (x % 4 < 2 ? 5 : -5) : value) : wall(x, y))) <= 7);
  // In cells of more than one pixel, as for a very large spot
  assert.ok(worst(healPixels(before, picture(width, height, () => gray(20)), painted, width, height, 600), picture(width, height, wall)) <= 6);
});

test('LK-029 healing leaves the rest alone, also where a picture is transparent', () => {
  const before = picture(20, 20, (x) => x < 10 ? [100, 100, 100, 255] : [0, 0, 0, 0]);
  const painted = picture(20, 20, (x, y) => [0, 0, 0, y < 10 ? 255 : 0]);
  const hidden = healPixels(before, picture(20, 20, () => [0, 0, 0, 0]), painted, 20, 20);
  assert.deepEqual(hidden, before);
  const healed = healPixels(before, picture(20, 20, () => [30, 60, 90, 255]), painted, 20, 20);
  assert.deepEqual([...healed.subarray(15 * 80, 16 * 80)], [...before.subarray(15 * 80, 16 * 80)]);
  assert.equal(healed[3 * 80 + 15 * 4 + 3], 255);
  assert.deepEqual(healPixels(before, before, picture(20, 20, () => [0, 0, 0, 255]), 20, 20)[3], 255);
});
