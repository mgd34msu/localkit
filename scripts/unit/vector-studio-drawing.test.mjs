// What the Nodes tool of Vector Studio does to the points of a path, in src/shared/svg-path.js.
import assert from 'node:assert/strict';
import test from 'node:test';

const load = path => import(path).catch(() => ({}));
const { handlesOf, movedPoint, pathText, pointOn, readPath, withoutPoint } = await load('../../src/shared/svg-path.js');

const wave = 'M100 300 C100 200 200 200 300 300 C400 400 500 400 500 300';
const ring = 'M0 0 C10 -10 20 -10 30 0 C40 10 40 20 30 30 C20 40 10 40 0 30 C-10 20 -10 10 0 0 Z';
const edited = (d, edit) => { const { points, closed } = readPath(d), before = structuredClone(points), text = pathText(edit(points, closed), closed); assert.deepEqual(points, before, 'the points themselves stay'); return text; };
const moved = (d, index, dx, dy) => edited(d, (points, closed) => movedPoint(points, closed, index, dx, dy));
const without = (d, index) => edited(d, (points, closed) => withoutPoint(points, closed, index));

test('LK-434 a point takes its own two handles along and leaves those of its neighbors', () => {
  assert.equal(moved(wave, 1, 0, 50), 'M100 300 C100 200 200 250 300 350 C400 450 500 400 500 300');
  assert.equal(moved(wave, 0, -10, 5), 'M90 305 C90 205 200 200 300 300 C400 400 500 400 500 300');
  assert.equal(moved(wave, 2, 7, 0), 'M100 300 C100 200 200 200 300 300 C400 400 507 400 507 300');
  assert.equal(moved('M0 0 L10 0 C20 0 30 10 30 20 L0 20', 1, 1, 1), 'M0 0 L11 1 C21 1 30 10 30 20 L0 20', 'between a line and a curve');
});

test('LK-434 in a closed path the first and the last point are neighbors', () => {
  assert.equal(moved(ring, 0, 1, 2), 'M1 2 C11 -8 20 -10 30 0 C40 10 40 20 30 30 C20 40 10 40 0 30 C-10 20 -9 12 1 2 Z');
  assert.equal(moved(ring, 3, 1, 2), 'M0 0 C10 -10 20 -10 30 0 C40 10 40 20 30 30 C20 40 11 42 1 32 C-9 22 -10 10 0 0 Z');
  assert.equal(moved(wave + ' M0 0 C1 1 2 2 3 3', 2, 5, 5), 'M100 300 C100 200 200 200 300 300 C400 400 505 405 505 305 M0 0 C1 1 2 2 3 3', 'the next part of a path stays');
});

test('LK-434 every handle belongs to the point where its curve begins or ends', () => {
  const pairs = d => { const { points, closed } = readPath(d); return handlesOf(points, closed).map(([point, handle]) => [point.x, point.y, handle.x, handle.y]); };
  assert.deepEqual(pairs(wave), [[100, 300, 100, 200], [300, 300, 200, 200], [300, 300, 400, 400], [500, 300, 500, 400]]);
  assert.deepEqual(pairs(ring).at(-1), [0, 0, -10, 10]);
  assert.deepEqual(pairs('M0 0 L9 9 L0 9 Z'), []);
});

test('LK-434 without a point, the curves beside it still leave and arrive in their direction', () => {
  assert.equal(without(wave, 1), 'M100 300 C100 200 500 400 500 300');
  assert.equal(without(wave, 0), 'M300 300 C400 400 500 400 500 300');
  assert.equal(without(wave, 2), 'M100 300 C100 200 200 200 300 300');
  assert.equal(without('M0 0 L10 0 C20 0 30 10 30 20', 1), 'M0 0 C0 0 30 10 30 20');
  assert.equal(without('M0 0 C5 -5 10 -5 10 0 L30 20', 1), 'M0 0 C5 -5 30 20 30 20');
  assert.equal(without(ring, 0), 'M30 0 C40 10 40 20 30 30 C20 40 10 40 0 30 C-10 20 20 -10 30 0 Z');
  assert.equal(without(ring, 3), 'M0 0 C10 -10 20 -10 30 0 C40 10 40 20 30 30 C20 40 -10 10 0 0 Z');
  assert.equal(without('M0 0 L9 0 L9 9 Z', 2), 'M0 0 L9 0 Z');
  assert.equal(without('M0 0 C1 1 2 2 9 0 Z', 1), 'M0 0 Z');
});

test('LK-434 a moved point of a long path changes at most two points', () => {
  const { points, closed } = readPath('M0 0' + 'c1 1 2 1 3 0'.repeat(5000)), next = movedPoint(points, closed, 2500, 4, 4);
  assert.deepEqual(next.flatMap((point, i) => point === points[i] ? [] : i), [2500, 2501]);
  assert.deepEqual(pointOn(next[2499], next[2500], 0), { ...pointOn(points[2499], points[2500], 0), after: pointOn(next[2499], next[2500], 0).after });
});
