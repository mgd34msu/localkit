// The points of Vector Studio: new sizes and regular polygons. And the places of shapes that are added without a pointer, the
// shapes of borders, and rules for reused elements that got other ids.
import assert from 'node:assert/strict';
import test from 'node:test';
import { limitedCSS, withCopiedIds } from '../../src/shared/svg.js';
import { borderShapes, freePlace, pathBox, polygonPoints, readPath, resizedPoints, rounded } from '../../src/shared/svg-path.js';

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

test('rules for an id count for the copies of its element too, and nothing else in them changes', () => {
  const before = globalThis.CSS;
  globalThis.CSS = { escape: text => text.replace(/^\d/, digit => `\\${digit.charCodeAt(0).toString(16)} `).replace(/[.:]/g, '\\$&') };
  try {
    const copies = new Map([['a', ['a-2', 'a-3']], ['x.y', ['x.y-2']], ['1b', ['1b-2']], ['fff', ['fff-2']]]), asked = new Set(), changed = css => withCopiedIds(css, copies, asked);
    for (const [css, wanted] of Object.entries({
      '#a path{fill:red}': ':is(#a,#a-2,#a-3) path{fill:red}',
      '@media (min-width:1px){#ab{fill:red}g:not(#a),.b{fill:blue}}': '@media (min-width:1px){#ab{fill:red}g:not(:is(#a,#a-2,#a-3)),.b{fill:blue}}',
      '#x\\.y>g{fill:red}': ':is(#x\\.y,#x\\.y-2)>g{fill:red}',
      '#\\31 b g{fill:red}': ':is(#\\31 b,#\\31 b-2) g{fill:red}',
      '.c{fill:#fff;stroke:url(#a) #fff;#a &{fill:#fff}}': '.c{fill:#fff;stroke:url(#a) #fff;:is(#a,#a-2,#a-3) &{fill:#fff}}',
      '[id="1b"],[id^=ff],[data-x="#a"],[id=no]{x:y}': ':is([id="1b"],[id="\\31 b-2"]),:is([id^=ff],[id="fff-2"]),[data-x="#a"],[id=no]{x:y}',
      '@layer a,b;@keyframes a{from{fill:#fff}}@supports (fill:#fff){@layer{#a{x:y}}}': '@layer a,b;@keyframes a{from{fill:#fff}}@supports (fill:#fff){@layer{:is(#a,#a-2,#a-3){x:y}}}',
    })) assert.equal(changed(css), wanted);
    // Elements that are in an exported file more than once get other ids too.
    assert.equal(limitedCSS('@media (min-width:1px){g :not(#a),#b{x:y}}', 'k', [{ a: 'a-2' }, { a: 'a-3', b: 'b-2' }]), '@media (min-width:1px){.k g :not(:is(#a,#a-2,#a-3)),.k :is(#b,#b-2){x:y}}');
    assert.deepEqual([...asked].sort(), ['1b-2', 'a-2', 'a-3', 'fff-2', 'x.y-2']);
  } finally { globalThis.CSS = before; }
});

// The colors and widths of the stripes were read from the pixels of Chromium 158.
const border = (kind, width, rgb = [136, 136, 255], more = {}) => borderShapes({ w: 100, h: 80, widths: Array(4).fill(width), kinds: Array(4).fill(kind), colors: Array(4).fill('own'), channels: Array(4).fill(rgb), radii: Array(4).fill([0, 0]), ...more });
test('a double border has two lines with the widths that browsers give them', () => {
  for (const [width, line] of Object.entries({ 3: 1, 4: 1, 5: 2, 7: 2, 8: 3, 10: 3, 11: 4, 13: 4, 14: 5 })) {
    const shapes = border('double', Number(width));
    assert.deepEqual(shapes.map(([name, { x, 'stroke-width': size, stroke }]) => [name, rounded(x - size / 2), rounded(size), stroke]), [['rect', 0, line, 'own'], ['rect', width - line, line, 'own']], width);
  }
  assert.equal(border('double', 2).length, 1);
  assert.equal(border('double', 6, undefined, { px: 1 / 3 }).length, 1, 'the width in pixels counts');
});
test('groove, ridge, inset and outset have a light and a dark shade', () => {
  const seen = (...input) => border(...input).map(([name, { points, fill }]) => { assert.equal(name, 'polygon'); return [fill, points.split(' ').length]; });
  assert.deepEqual(border('groove', 5).map(([, { points, fill }]) => [fill, points]), [
    ['#5b5bab', '0,80 0,0 100,0 97,3 3,3 3,77'], ['#8888ff', '100,0 100,80 0,80 3,77 97,77 97,3'], ['#8888ff', '3,77 3,3 97,3 95,5 5,5 5,75'], ['#5b5bab', '97,3 97,77 3,77 5,75 95,75 95,5'],
  ]);
  for (const [kind, colors] of [['ridge', ['#8888ff', '#5b5bab', '#5b5bab', '#8888ff']], ['inset', ['#5b5bab', '#8888ff']], ['outset', ['#8888ff', '#5b5bab']]]) assert.deepEqual(seen(kind, 10), colors.map(color => [color, 6]), kind);
  for (const [rgb, dark, light] of [[[0, 0, 0], '#545454', '#a8a8a8'], [[255, 255, 255], '#ababab', '#ffffff'], [[153, 102, 51], '#452e17', '#ee9e4f'], [[64, 64, 64], '#000000', '#949494'], [[17, 17, 17], '#656565', '#b9b9b9']]) {
    const near = (seen, wanted) => [1, 3, 5].forEach(at => assert.ok(Math.abs(parseInt(seen.slice(at, at + 2), 16) - parseInt(wanted.slice(at, at + 2), 16)) <= 1, `${rgb}: ${seen}, not ${wanted}`));
    near(border('inset', 9, rgb)[0][1].fill, dark);
    near(border('inset', 9, rgb)[1][1].fill, light);
  }
  assert.deepEqual(border('groove', 1).map(([name, { stroke }]) => [name, stroke]), [['rect', 'own']]);
  assert.equal(border('inset', 9, [136, 136, 255, .5])[0][1].fill, 'rgba(91, 91, 171, 0.5)');
});
test('the shapes of a border cover its area once, with corners and sides of every size', () => {
  const area = ([name, { d, points }]) => {
    const list = name === 'polygon' ? points.split(' ').map(point => { const [x, y] = point.split(',').map(Number); return { x, y }; }) : readPath(d).points.flatMap((to, i, all) => {
      const from = all[i - 1];
      return to.c1 ? Array.from({ length: 50 }, (_, k) => { const t = (k + 1) / 50, u = 1 - t, at = side => u ** 3 * from[side] + 3 * u * u * t * to.c1[side] + 3 * u * t * t * to.c2[side] + t ** 3 * to[side]; return { x: at('x'), y: at('y') }; }) : [to];
    });
    return Math.abs(list.reduce((sum, { x, y }, i) => { const next = list[(i + 1) % list.length]; return sum + x * next.y - next.x * y; }, 0) / 2);
  };
  const widths = [20, 6, 9, 14], colors = ['a', 'b', 'c', 'd'], cut = (rx, ry) => (1 - Math.PI / 4) * rx * ry;
  for (const radii of [Array(4).fill([0, 0]), [[40, 40], [20, 30], [50, 25], [10, 10]]]) {
    const outside = radii.reduce((sum, [rx, ry]) => sum + cut(rx, ry), 0), inside = radii.reduce((sum, [rx, ry], i) => sum + cut(Math.max(0, rx - widths[i === 0 || i === 3 ? 3 : 1]), Math.max(0, ry - widths[i < 2 ? 0 : 2])), 0);
    const wanted = 200 * 150 - outside - ((200 - 20) * (150 - 29) - inside);
    for (const kind of ['solid', 'groove', 'inset']) {
      // Without the opacity the halves of a round groove lie on each other.
      const shapes = border(kind, 1, [0, 0, 255, .5], { w: 200, h: 150, widths, colors, radii }), seen = shapes.reduce((sum, shape) => sum + area(shape), 0);
      assert.ok(Math.abs(seen - wanted) < 3, `${kind}, ${JSON.stringify(radii)}: ${seen}, not ${wanted}`);
    }
  }
});
