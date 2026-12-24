import assert from 'node:assert/strict';
import test from 'node:test';
import { PIXEL_SQUARE, around, aroundPoints, cutPixels, mixPixels, overlap, pastePixels } from '../../src/shared/pixels.js';
import { createHistory } from '../../src/shared/studio.js';

// The part of a canvas context that cutPixels() and pastePixels() use. It counts what is read and written.
const canvasLike = (width, height) => {
  const data = new Uint8ClampedArray(width * height * 4);
  const count = { read: 0, written: 0 };
  const rows = (x, y, w, h, use) => { for (let row = 0; row < h; row++) use(row * w * 4, ((y + row) * width + x) * 4, w * 4); };
  return {
    canvas: { width, height }, data, count,
    getImageData(x, y, w, h) {
      count.read++;
      const image = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
      rows(x, y, w, h, (to, from, length) => image.data.set(data.subarray(from, from + length), to));
      return image;
    },
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData({ width: w, height: h, data: bytes }, x, y) {
      count.written++;
      rows(x, y, w, h, (from, to, length) => data.set(bytes.subarray(from, from + length), to));
    },
    dot(x, y, ...color) { data.set(color, (y * width + x) * 4); },
  };
};

test('LK-030 undo steps share the squares of a picture that did not change', () => {
  const ctx = canvasLike(700, 520); // 3 × 3 squares
  const empty = cutPixels(ctx);
  assert.deepEqual([empty.width, empty.height, empty.parts], [700, 520, Array(9).fill(0)], 'one number for a square with one color');
  ctx.dot(300, 10, 1, 2, 3, 255);
  ctx.count.read = 0;
  const dotted = cutPixels(ctx, empty, { x: 290, y: 0, w: 30, h: 30 });
  assert.equal(ctx.count.read, 1, 'only the square around the change is read');
  assert.deepEqual(dotted.parts.map((part, i) => part !== empty.parts[i]), [false, true, false, false, false, false, false, false, false]);
  assert.equal(cutPixels(ctx, dotted, { x: 0, y: 0, w: 700, h: 520 }), dotted, 'nothing changed: the same object');
  assert.equal(cutPixels(ctx, dotted), dotted);
  ctx.dot(699, 519, 9, 9, 9, 255);
  const both = cutPixels(ctx, dotted);
  assert.equal(both.parts[1], dotted.parts[1], 'the picture of the other square is shared');
  // Back and forth. Only the squares that differ are written.
  ctx.count.written = 0;
  pastePixels(ctx, empty, both);
  assert.equal(ctx.count.written, 2);
  assert.ok(ctx.data.every((value) => value === 0));
  const other = canvasLike(700, 520);
  pastePixels(other, both);
  assert.equal(other.count.written, 2);
  assert.equal(cutPixels(other, both), both);
  assert.notEqual(cutPixels(canvasLike(PIXEL_SQUARE, 520), both).width, 700, 'another size is another picture');
});

test('LK-031 a selection decides how much of a change is kept, also where the picture is transparent', () => {
  const mix = (before, after, share) => {
    const bytes = Uint8ClampedArray.from(after);
    mixPixels(Uint8ClampedArray.from(before), bytes, Uint8ClampedArray.of(0, 0, 0, share));
    return [...bytes];
  };
  const [white, black, clear] = [[255, 255, 255, 255], [0, 0, 0, 255], [0, 0, 0, 0]];
  assert.deepEqual(mix(white, black, 0), white);
  assert.deepEqual(mix(white, black, 255), black);
  assert.deepEqual(mix(white, black, 51), [204, 204, 204, 255]);
  assert.deepEqual(mix(white, clear, 51), [255, 255, 255, 204], 'erased white stays white');
  assert.deepEqual(mix(clear, [200, 100, 0, 255], 51), [200, 100, 0, 51], 'paint on nothing keeps its color');
  assert.deepEqual(mix(clear, clear, 128), clear);
  assert.deepEqual(mix(clear, [200, 100, 0, 255], 0), clear);
  // As a canvas would mix both with premultiplied colors
  for (const share of [1, 60, 128, 200, 254]) {
    const [before, after] = [[10, 200, 90, 80], [240, 20, 130, 210]], result = mix(before, after, share), s = share / 255;
    const alpha = before[3] * (1 - s) + after[3] * s;
    assert.ok(Math.abs(result[3] - alpha) <= 0.5);
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(result[c] - (before[c] * before[3] * (1 - s) + after[c] * after[3] * s) / alpha) <= 0.51, `${share}: ${result}`);
  }
});

test('LK-003 rectangles of whole pixels', () => {
  const [a, b] = [{ x: 0, y: 0, w: 10, h: 10 }, { x: -5, y: 8, w: 10, h: 10 }];
  assert.deepEqual(overlap(a, b), { x: 0, y: 8, w: 5, h: 2 });
  assert.equal(overlap(a, { x: 10, y: 0, w: 5, h: 5 }), null, 'side by side');
  assert.equal(overlap(a, null), null);
  assert.deepEqual(around(a, b), { x: -5, y: 0, w: 15, h: 18 });
  assert.deepEqual([around(null, a), around(a, null), around(null, null)], [a, a, null]);
  assert.deepEqual(aroundPoints([{ x: 1.5, y: 2 }, { x: -3, y: 7.2 }], 1), { x: -4, y: 1, w: 7, h: 8 });
});

test('LK-030 a change can become part of the current undo step, and `state` is what is stored for it', () => {
  let value = 1;
  const history = createHistory({ capture: () => ({ value }), restore: (state) => { value = state.value; } });
  assert.equal(history.state, undefined);
  history.reset('Open');
  value = 2;
  history.commit('Two');
  value = 3;
  assert.equal(history.commit('Three', { amend: true }), true);
  assert.deepEqual([history.steps, history.index, history.state], [['Open', 'Three'], 1, { value: 3 }]);
  history.undo();
  assert.equal(value, 1, 'both changes are taken back at once');
  history.redo();
  assert.equal(value, 3);
  assert.equal(history.commit('Nothing', { amend: true }), false);
  value = 1;
  history.commit('One', { amend: true });
  assert.deepEqual([history.steps, history.index], [['Open'], 0], 'a step that ends where it began goes away');
  value = 5;
  history.commit('Five', { amend: true });
  assert.deepEqual(history.steps, ['Open', 'Five'], 'the first state cannot be changed');
});
