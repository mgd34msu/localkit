// The points of Vector Studio: new sizes and regular polygons. And the places of shapes that are added without a pointer.
import assert from 'node:assert/strict';
import test from 'node:test';
import { freePlace, pathBox, polygonPoints, readPath, resizedPoints, rounded } from '../../src/shared/svg-path.js';

const near = (seen, wanted) => assert.deepEqual(Object.fromEntries(Object.entries(seen).map(([key, value]) => [key, rounded(value, 6)])), wanted);

test('a path gets the size that is asked for, and its left upper corner stays', () => {
  const { points, closed } = readPath('M100 100C100 0 200 0 200 100L150 200Z'), box = pathBox(points, closed);
  assert.deepEqual(box, { x: 100, y: 25, w: 100, h: 175 });
  near(pathBox(resizedPoints(points, closed, { w: 300 }), closed), { x: 100, y: 25, w: 300, h: 175 });
  near(pathBox(resizedPoints(points, closed, { h: 50 }), closed), { x: 100, y: 25, w: 100, h: 50 });
  near(pathBox(resizedPoints(points, closed, { w: 20, h: 700 }), closed), { x: 100, y: 25, w: 20, h: 700 });
  assert.deepEqual(pathBox(points, closed), box, 'the points themselves stay as they are');
  // Clearing the field and typing a number anew passes through a width of 1.
  near(pathBox(resizedPoints(resizedPoints(points, closed, { w: 1 }), closed, { w: 100 }), closed), box);
});
test('an upright line has no width that could grow', () => {
  const { points, closed } = readPath('M50 50L50 150');
  assert.deepEqual(resizedPoints(points, closed, { w: 80 }), points);
  near(pathBox(resizedPoints(points, closed, { w: 80, h: 20 }), closed), { x: 50, y: 50, w: 0, h: 20 });
});
test('the corners of a regular polygon are equally far from its middle and from each other', () => {
  const corners = polygonPoints(10, 20, 5, 5), apart = (a, b) => rounded(Math.hypot(a.x - b.x, a.y - b.y), 9);
  assert.deepEqual(corners[0], { x: 10, y: 15 });
  assert.deepEqual(new Set(corners.map(point => apart(point, { x: 10, y: 20 }))), new Set([5]));
  assert.equal(new Set(corners.map((point, i) => apart(point, corners[(i + 1) % 5]))).size, 1);
});

test('shapes that are added one after the other stay in the area and each has a place of its own', () => {
  for (const [area, box, step] of [
    [{ x: 0, y: 0, w: 24, h: 24 }, { w: 6, h: 6 }, 1.2],
    [{ x: 0, y: 0, w: 1600, h: 200 }, { w: 400, h: 50 }, 30],
    [{ x: 272, y: 222, w: 180, h: 148 }, { w: 45, h: 37 }, 7.4],
    [{ x: 5, y: -3, w: 100, h: 60 }, { w: 25, h: 0 }, 6],
  ]) {
    const taken = [], all = (Math.floor((area.w - box.w) / 2 / step + 1e-9) * 2 + 1) * (Math.floor((area.h - box.h) / 2 / step + 1e-9) * 2 + 1);
    for (let place; (place = freePlace(area, box, step, taken)); taken.push(place)) {
      assert.ok(place.x > area.x - 1e-6 && place.y > area.y - 1e-6 && place.x + box.w < area.x + area.w + 1e-6 && place.y + box.h < area.y + area.h + 1e-6, `number ${taken.length + 1} at ${place.x},${place.y}`);
      assert.ok(taken.every(other => Math.max(Math.abs(other.x - place.x), Math.abs(other.y - place.y)) >= step / 2));
      assert.ok(taken.length < all);
    }
    assert.equal(taken.length, all, 'every place is used');
    assert.deepEqual(taken[0], { x: area.x + (area.w - box.w) / 2, y: area.y + (area.h - box.h) / 2 });
    near({ x: taken[1].x - taken[0].x, y: taken[1].y - taken[0].y }, { x: step, y: step });
  }
});
test('a place that has become free is used again, and what is larger than the area covers all of it', () => {
  const area = { x: 0, y: 0, w: 100, h: 100 }, box = { w: 25, h: 25 };
  assert.deepEqual(freePlace(area, box, 5, [], Math.round), { x: 38, y: 38 });
  assert.deepEqual(freePlace(area, box, 5, [{ x: 43, y: 43 }], Math.round), { x: 38, y: 38 });
  assert.deepEqual(freePlace(area, box, 5, [{ x: 38, y: 39 }], Math.round), { x: 43, y: 43 });
  const taken = [], large = { w: 130, h: 140 };
  for (let i = 0; i < 10; i++) {
    const place = freePlace(area, large, 5, taken);
    assert.ok(place.x <= 0 && place.y <= 0 && place.x + large.w >= 100 && place.y + large.h >= 100, `${place.x},${place.y}`);
    taken.push(place);
  }
});
