// Reading GIF frames as browsers show them, and the colors of written frames.
import assert from 'node:assert/strict';
import test from 'node:test';
import gifenc from 'gifenc';
import { gifColors, hasClearPixels, isGif, readGif, shownDelay } from '../../src/shared/gif.js';
import { COLORS, gifFile } from '../verification/gif-samples.mjs';

const { GIFEncoder } = gifenc;
// The color of some points in every frame, '-' where it is transparent.
function look(bytes, points) {
  const gif = readGif(bytes), shown = [];
  for (const data of gif.pictures()) {
    shown.push(points.map(([x, y]) => {
      const at = (y * gif.width + x) * 4;
      return data[at + 3] ? COLORS.findIndex(color => color.every((value, i) => value === data[at + i])) : '-';
    }).join(' '));
  }
  return shown;
}
const small = { width: 60, height: 40 }, points = [[0, 0], [15, 15], [35, 25]];
const patch = (left, top, color, rest) => ({ left, top, width: 15, height: 10, fill: () => color, ...rest });
const full = (color, rest) => ({ fill: () => color, ...rest });

test('LK-846 a stored delay of 0 or 1 hundredths of a second, or none, is 100 ms', () => {
  const { frames } = readGif(gifFile({ ...small, frames: [full(0, { delay: 0 }), full(1, { delay: 1 }), full(2, { delay: 2 }), full(3, { delay: null }), full(1, { delay: 700 })] }));
  assert.deepEqual(frames.map(frame => frame.delay), [100, 100, 20, 100, 7000]);
  assert.deepEqual([10, 14, 15, 20, 777].map(shownDelay), [100, 100, 15, 20, 777]);
});
test('LK-853 the loop count: none, forever or a number', () => {
  const frames = [full(0), full(1)];
  assert.deepEqual([undefined, 0, 1, 700].map(loop => readGif(gifFile({ ...small, loop, frames })).loop), [null, 0, 1, 700]);
});
test('LK-140 areas that no frame covers and areas cleared after a frame are transparent, whatever the background color is', () => {
  assert.deepEqual(look(gifFile({ ...small, background: 3, frames: [patch(10, 10, 1), patch(30, 20, 2)] }), points), ['- 1 -', '- 1 2']);
  assert.deepEqual(look(gifFile({ ...small, background: 3, frames: [full(4, { dispose: 2 }), patch(10, 10, 1, { dispose: 2 }), patch(30, 20, 2)] }), points), ['4 4 4', '- 1 -', '- - 2']);
  assert.deepEqual(look(gifFile({ ...small, background: 3, frames: [full(4, { dispose: 1 }), patch(10, 10, 1, { dispose: 2 }), patch(30, 20, 2)] }), points), ['4 4 4', '4 1 4', '4 - 2']);
});
test('LK-140 frames that give back what was there, transparent colors and own color tables', () => {
  for (const dispose of [3, 4]) assert.deepEqual(look(gifFile({ ...small, frames: [full(4), patch(10, 10, 1, { dispose }), patch(30, 20, 2)] }), points), ['4 4 4', '4 1 4', '4 4 2']);
  assert.deepEqual(look(gifFile({ ...small, frames: [{ fill: x => x < 20 ? 1 : 5, clear: 5 }, { fill: x => x < 5 ? 2 : 5, clear: 5, dispose: 2 }, { fill: () => 5, clear: 5 }] }), points), ['1 1 -', '2 1 -', '- - -']);
  assert.deepEqual(look(gifFile({ ...small, shared: false, frames: [full(0, { colors: [COLORS[2]] }), full(1, { colors: [COLORS[1], COLORS[3]] })] }), points), ['2 2 2', '3 3 3']);
});
test('GIF files with rows in four passes, frames beyond the picture and a missing size are read', () => {
  const fill = (x, y) => (x + y * 3) % 6;
  assert.deepEqual(look(gifFile({ ...small, frames: [{ fill, interlaced: true }] }), points), look(gifFile({ ...small, frames: [{ fill }] }), points));
  assert.deepEqual(look(gifFile({ ...small, frames: [full(4), { left: 30, top: 20, width: 80, height: 90, fill: () => 1 }] }), points), ['4 4 4', '4 4 1']);
  const { width, height } = readGif(gifFile({ width: 0, height: 0, frames: [patch(5, 5, 1)] }));
  assert.deepEqual([width, height], [20, 15]);
});
test('A GIF that ends too early keeps its whole frames, and other files are refused', () => {
  const file = gifFile({ ...small, frames: [full(0), full(1), full(2)] });
  const early = readGif(file.subarray(0, -200));
  assert.deepEqual([early.cut, early.frames.length, readGif(file).cut], [true, 2, false]);
  const only = gifFile({ ...small, frames: [full(1)] });
  assert.deepEqual(look(only.subarray(0, -1500), [[0, 0], [30, 39]]), ['1 -']);
  assert.throws(() => readGif(file.subarray(0, 700)), /no picture/);
  assert.throws(() => readGif(new Uint8Array(100)), /not a GIF/);
  assert.equal(isGif(new TextEncoder().encode('GIF89')), false);
  for (let i = 0; i < file.length; i += 97) { // Damage anywhere must not end in an endless loop.
    const damaged = file.slice();
    damaged[i] ^= 0xff;
    let count = 0;
    try { for (const data of readGif(damaged).pictures()) { count += data.length ? 1 : 0; if (count > 3) break; } } catch (error) { assert.match(error.message, /GIF|Invalid|allocation/i); }
  }
});

const pixels = (count, pixel) => Uint8ClampedArray.from({ length: count * 4 }, (_, i) => pixel(i >> 2)[i % 4]);
const colorsBack = ({ index, palette }, clear) => [...index].map(number => clear && number === 0 ? '-' : palette[number].join());
test('LK-140 up to 256 colors are kept exactly, and one of them stands for transparency when it is needed', () => {
  const opaque = pixels(256, i => [i, 255 - i, i >> 1, 255]);
  const kept = gifColors(opaque, gifenc);
  assert.deepEqual([kept.palette.length, colorsBack(kept)], [256, Array.from({ length: 256 }, (_, i) => [i, 255 - i, i >> 1].join())]);
  const partly = pixels(256, i => [i, 255 - i, i >> 1, i === 9 ? 127 : i === 8 ? 128 : 255]);
  assert.deepEqual([hasClearPixels(opaque), hasClearPixels(partly)], [false, true]);
  const cleared = gifColors(partly, gifenc, true);
  assert.deepEqual([cleared.palette.length, colorsBack(cleared, true)], [256, Array.from({ length: 256 }, (_, i) => i === 9 ? '-' : [i, 255 - i, i >> 1].join())]);
  assert.deepEqual([...gifColors(pixels(4, () => [9, 9, 9, 0]), gifenc, true).index], [0, 0, 0, 0]);
});
test('LK-140 with more colors, transparent pixels stay transparent and the others stay close', () => {
  const many = pixels(20000, i => [i % 200, i % 141, i % 90, i % 7 ? 255 : 0]);
  const { index, palette } = gifColors(many, gifenc, true);
  assert.ok(palette.length <= 256 && palette.length > 200);
  let worst = 0;
  for (let i = 0; i < index.length; i++) {
    assert.equal(index[i] === 0, i % 7 === 0);
    if (index[i]) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(palette[index[i]][c] - many[i * 4 + c]));
  }
  assert.ok(worst < 40, `${worst} levels off`);
});
test('LK-140 a compressed GIF comes back with the same pixels', () => {
  const { width, height } = { width: 180, height: 150 }, encoder = GIFEncoder();
  const frame = turn => pixels(width * height, i => { const v = ((i * 7919 + turn) >> 3) % 251; return [v, v * 3 % 256, turn, (i % 180) < 20 ? 0 : 255]; });
  for (const turn of [0, 90]) {
    const { index, palette } = gifColors(frame(turn), gifenc, true);
    encoder.writeFrame(index, width, height, { palette, delay: 40, repeat: 4, transparent: true, transparentIndex: 0, dispose: 2 });
  }
  encoder.finish();
  const gif = readGif(encoder.bytes()), shown = [];
  assert.equal(gif.loop, 4);
  for (const data of gif.pictures()) shown.push(data.slice());
  for (const [i, turn] of [0, 90].entries()) {
    const wanted = frame(turn);
    for (let at = 0; at < wanted.length; at += 4) if (!wanted[at + 3]) wanted.fill(0, at, at + 4);
    assert.ok(Buffer.compare(Buffer.from(shown[i]), Buffer.from(wanted)) === 0);
  }
});
