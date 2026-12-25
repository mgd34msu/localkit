// Path data and its geometry in src/shared/svg-path.js, which Vector Studio uses for opened files.
import assert from 'node:assert/strict';
import test from 'node:test';

const load = path => import(path).catch(() => ({}));
const { ellipsePoints, mappedBox, mappedPoints, multiply, numbersIn, partsOf, pathBox, pathText, pointOn, readPath, rectPoints, segmentsOf, splitSegment, withoutPoint } = await load('../../src/shared/svg-path.js');
const { declarations } = await load('../../src/shared/svg.js');

const text = (d, digits = 3) => { const { points, closed } = readPath(d); return pathText(points, closed, digits); };
const box = d => { const { points, closed } = readPath(d); return pathBox(points, closed); };
const near = (actual, expected, by = 1e-6) => { for (const key of Object.keys(expected)) assert.ok(Math.abs(actual[key] - expected[key]) <= by, `${key}: expected ${expected[key]} but saw ${actual[key]}`); };
// Many places along a path, to compare two of them.
const places = ({ points, closed }) => segmentsOf(points, closed).flatMap(([from, to]) => [0, .2, .5, .8].map(t => pointOn(points[from], points[to], t)));

test('LK-093 reads relative and absolute lines, and pairs of numbers behind a move', () => {
  const square = 'M20 20 L120 20 L120 120 L20 120 Z';
  for (const d of ['M20 20 L120 20 L120 120 L20 120 Z', 'm20 20 l100 0 l0 100 l-100 0 z', 'M20,20H120V120H20Z', 'm20 20h100v100h-100z', 'M20 20 120 20 120 120 20 120z', 'm20,20 100,0 0,100-100,0z', ' \n M 20 20 H 120 V 120 H 20 L 20 20 Z']) assert.equal(text(d), square, d);
  assert.equal(text('M0 0h1 2 3v4'), 'M0 0 L1 0 L3 0 L6 0 L6 4');
});

test('LK-093 reads curves, smooth curves and quadratic curves', () => {
  assert.equal(text('M10 10c5 0 10 5 10 10s5 10 10 10'), 'M10 10 C15 10 20 15 20 20 C20 25 25 30 30 30');
  assert.equal(text('M10 10S20 20 30 30'), 'M10 10 C10 10 20 20 30 30', 'without a curve before it, the first handle is the start');
  assert.equal(text('M0 0Q30 60 60 0'), 'M0 0 C20 40 40 40 60 0');
  assert.equal(text('M0 0Q30 60 60 0T120 0'), 'M0 0 C20 40 40 40 60 0 C80 -40 100 -40 120 0');
  assert.equal(text('M0 0q30 60 60 0t60 0'), text('M0 0Q30 60 60 0T120 0'));
  assert.equal(text('M0 0C0 9 9 9 9 0T18 0'), 'M0 0 C0 9 9 9 9 0 C9 0 12 0 18 0', 'T mirrors only Q and T');
});

test('LK-093 reads arcs in all four directions, turned, too small and without a radius', () => {
  // Every place on the curves has to lie on the ellipse.
  const off = (d, cx, cy, rx, ry, turn = 0) => Math.max(...places(readPath(d)).map(({ x, y }) => {
    const angle = turn * Math.PI / 180, a = Math.cos(angle) * (x - cx) + Math.sin(angle) * (y - cy), b = Math.cos(angle) * (y - cy) - Math.sin(angle) * (x - cx);
    return Math.abs(Math.hypot(a / rx, b / ry) - 1);
  }));
  assert.ok(off('M50 100A50 50 0 0 1 150 100', 100, 100, 50, 50) < 3e-4);
  near(box('M50 100A50 50 0 0 1 150 100'), { x: 50, y: 50, w: 100, h: 50 }, .02);
  near(box('M50 100A50 50 0 0 0 150 100'), { x: 50, y: 100, w: 100, h: 50 }, .02);
  // From (0, 10) to (10, 0) with radius 10: around (0, 0) or around (10, 10), the short or the long way.
  for (const [flags, x, y, area] of [['0 0', 0, 0, { x: 0, y: 0, w: 10, h: 10 }], ['0 1', 10, 10, { x: 0, y: 0, w: 10, h: 10 }], ['1 0', 10, 10, { x: 0, y: 0, w: 20, h: 20 }], ['1 1', 0, 0, { x: -10, y: -10, w: 20, h: 20 }]]) {
    assert.ok(off(`M0 10A10 10 0 ${flags} 10 0`, x, y, 10, 10) < 3e-4, flags);
    near(box(`M0 10A10 10 0 ${flags} 10 0`), area, .01);
  }
  // The end points of the long axis of an ellipse that is turned by 30 degrees.
  assert.ok(off('M-17.320508 -10A20 8 30 0 1 17.320508 10', 0, 0, 20, 8, 30) < 3e-4);
  assert.ok(off('M0 0A5 5 0 0 1 40 0', 20, 0, 20, 20) < 3e-4, 'a radius that is too small grows');
  assert.equal(text('M0 0A0 9 0 0 1 40 5'), 'M0 0 L40 5');
  assert.equal(text('M5 5a9 9 0 1 1 0 0h3'), 'M5 5 L5 5 L8 5', 'an arc to where it starts draws nothing');
  assert.equal(text('M10 80a30 15 30 1040-20', 1), text('M10 80 a30,15,30,1,0,40,-20', 1), 'flags need no spaces');
  assert.equal(text('M10 80a30 15 30 11.5-20', 1), text('M10 80 a30 15 30 1 1 .5 -20', 1));
});

test('LK-093 reads compact numbers', () => {
  assert.equal(text('M1.5.5-.5+2L1e1-1E1.5.25'), 'M1.5 0.5 L-0.5 2 L10 -10 L0.5 0.25');
  assert.equal(text('M1e2 5e-1l-0-1'), 'M100 0.5 L100 -0.5');
  assert.deepEqual(numbersIn(' 0, 0 , 24 24.5e0'), [0, 0, 24, 24.5]);
  assert.deepEqual(numbersIn('1,,2'), [1]);
  assert.deepEqual(numbersIn(null), []);
});

test('LK-093 stops at a mistake and keeps what comes before, as browsers do', () => {
  for (const [d, expected] of [['M10 10h50 X 5 L9 9', 'M10 10 L60 10'], ['M10 10L20', ''], ['M10 10 20 20 L 30 30 5', 'M10 10 L20 20 L30 30'], ['L5 5', ''], ['M0 0L5 5,,6 6', 'M0 0 L5 5'], ['M0 0h5.h9', ''], ['M0 0A5 5 0 2 1 9 9', ''], ['', ''], ['none', '']]) assert.equal(text(d), expected, d);
  assert.deepEqual(readPath(undefined), { points: [], closed: false });
});

test('LK-093 keeps several parts, open and closed ones, and joins them again', () => {
  const ring = readPath('M20 20h160v160h-160zM60 60h80v80h-80z');
  assert.equal(ring.closed, true);
  assert.deepEqual(partsOf(ring.points, true), [{ from: 0, to: 4, closed: true }, { from: 4, to: 8, closed: true }]);
  assert.equal(pathText(ring.points, true), 'M20 20 L180 20 L180 180 L20 180 Z M60 60 L140 60 L140 140 L60 140 Z');
  assert.equal(text('M0 0h9v9zl5-5'), 'M0 0 L9 0 L9 9 Z M0 0 L5 -5', 'behind a Z the pen is back at the start');
  assert.equal(text('m5 5h9v9zm1 1h2v2z'), 'M5 5 L14 5 L14 14 Z M6 6 L8 6 L8 8 Z');
  assert.equal(text('M0 0h9M5 5v9'), 'M0 0 L9 0 M5 5 L5 14');
  assert.equal(text('M1 1M2 2M3 3h1M9 9'), 'M3 3 L4 3', 'moves without a line draw nothing');
  assert.equal(text('M0 0C0 5 5 9 9 9S0 5 0 0Z'), 'M0 0 C0 5 5 9 9 9 C13 9 0 5 0 0 Z', 'the point that closes a path is not doubled');
  assert.equal(readPath('M0 0C0 5 5 9 9 9S0 5 0 0Z').points.length, 2);
});

test('LK-817 reads and measures a path with 200,000 curves', () => {
  let d = 'M0 500';
  for (let i = 0; i < 200000; i++) d += `c.01 ${i % 7} .01-${i % 5} .015 ${((i * 7919) % 11) - 5}`;
  // Processor time, because a busy computer keeps the test waiting.
  const from = process.cpuUsage(), { points, closed } = readPath(d), area = pathBox(points, closed), out = pathText(points, closed);
  assert.equal(points.length, 200001);
  near(area, { x: 0, w: 3000 }, .1);
  assert.ok(out.length > 4000000);
  const { user, system } = process.cpuUsage(from);
  assert.ok((user + system) / 1000 < 8000, `${(user + system) / 1000} ms`);
});

test('LK-095 a circle, an ellipse and round corners as curves are off by less than a thousandth', () => {
  for (const [cx, cy, rx, ry] of [[50, 60, 40, 40], [-5, 3, 90, 7]]) {
    const points = ellipsePoints(cx, cy, rx, ry);
    for (const { x, y } of places({ points, closed: true })) assert.ok(Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) < 1e-3);
    near(pathBox(points, true), { x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 });
  }
  assert.equal(pathText(rectPoints(1, 2, 30, 40), true), 'M1 2 L31 2 L31 42 L1 42 Z');
  const round = rectPoints(0, 0, 100, 60, 20, 10);
  near(pathBox(round, true), { x: 0, y: 0, w: 100, h: 60 });
  for (const { x, y } of places({ points: round, closed: true })) if (x < 20 && y < 10) assert.ok(Math.abs(Math.hypot((x - 20) / 20, (y - 10) / 10) - 1) < 1e-3);
  assert.equal(rectPoints(0, 0, 20, 20, 50, 50).length, 4, 'corners that take up all sides leave no lines');
});

test('LK-099 puts matrices together and moves, scales and turns points and boxes', () => {
  const turn = [0, 1, -1, 0, 0, 0];
  assert.deepEqual(multiply([1, 0, 0, 1, 80, 90], [2, 0, 0, 2, 5, 5]), [2, 0, 0, 2, 85, 95]);
  assert.deepEqual(mappedBox(turn, { x: 1, y: 2, w: 3, h: 4 }), { x: -6, y: 1, w: 4, h: 3 });
  const { points } = readPath('M1 1C2 2 3 3 4 4M9 9h1');
  assert.equal(pathText(mappedPoints(multiply([1, 0, 0, 1, 10, 0], turn), points)), 'M9 1 C8 2 7 3 6 4 M1 9 L1 10');
  assert.equal(points[0].x, 1, 'the points themselves stay');
});

test('LK-093 splits a segment without changing the curve, and removes a point from its part', () => {
  const { points, closed } = readPath('M0 0C0 40 60 40 60 0L0 0M9 9h5v5z'), before = pathBox(points, closed);
  const split = splitSegment(points, [0, 1]);
  assert.equal(split.length, points.length + 1);
  near(split[1], { x: 30, y: 30 });
  near(pathBox(split, closed), before);
  const ring = readPath('M0 0h9v9h-9zM2 2h5v5h-5z').points;
  assert.equal(pathText(withoutPoint(ring, true, 4), true), 'M0 0 L9 0 L9 9 L0 9 Z M7 2 L7 7 L2 7 Z');
  assert.equal(pathText(withoutPoint(ring, true, 0), true), 'M9 0 L9 9 L0 9 Z M2 2 L7 2 L7 7 L2 7 Z');
  const last = segmentsOf(ring, true).find(([from, to]) => from === 3 && to === 0);
  assert.equal(pathText(splitSegment(ring, last), true), 'M0 0 L9 0 L9 9 L0 9 L0 4.5 Z M2 2 L7 2 L7 7 L2 7 Z', 'the line that closes a part can be split as well');
});

test('LK-098 the names of CSS variables keep their capital letters', () => {
  assert.deepEqual(declarations('FILL: var(--Main); --Main: Red'), [['fill', 'var(--Main)', false], ['--Main', 'Red', false]]);
});
