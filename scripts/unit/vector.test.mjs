// The points of Vector Studio: new sizes and regular polygons.
import assert from 'node:assert/strict';
import test from 'node:test';
import { pathBox, polygonPoints, readPath, resizedPoints, rounded } from '../../src/shared/svg-path.js';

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
