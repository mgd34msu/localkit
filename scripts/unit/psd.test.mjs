import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writePsdUint8Array } from 'ag-psd';
import { PIXEL_BLENDS, blendPixels, canvasBlendToPsd, flattenLayers, pixelsTo8Bit, psdBlendToCanvas, psdNotes, readPsdFile, trimPixels, writePsdFile } from '../../src/shared/psd.js';
import { group, layer, layerRecords, makePsd } from '../verification/psd-samples.mjs';

const [red, green, blue, white] = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]];
const at = ({ width, data }, x, y) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
const seen = (psd, x, y) => at(flattenLayers(psd.layers, psd.width, psd.height), x, y);
const names = (psd) => psd.layers.map((item) => item.name);
const dot = (color) => ({ width: 1, height: 1, data: Uint8ClampedArray.from([...color, 255].slice(0, 4)) });

// Composes the layer tree in floating point, group by group, as Adobe describes it.
const mixes = {
  norm: (b, s) => s, 'mul ': (b, s) => b * s, scrn: (b, s) => b + s - b * s, fsub: (b, s) => Math.max(0, b - s), lddg: (b, s) => Math.min(1, b + s),
  lbrn: (b, s) => Math.max(0, b + s - 1), diff: (b, s) => Math.abs(b - s), lLit: (b, s) => Math.max(0, Math.min(1, b + 2 * s - 1)),
};
// In these modes Fill moves the color towards the one that changes nothing, wherever something lies below.
const towards = { lddg: 0, 'idiv': 1, lbrn: 1, 'div ': 0, diff: 0, vLit: 0.5, lLit: 0.5 };
const over = (below, color, a, blend, fill = 1) => {
  if (blend in towards && below[3]) color = color.map((value, c) => (c < 3 ? towards[blend] + (value - towards[blend]) * fill : value));
  else a *= fill;
  const alpha = a + below[3] - a * below[3];
  if (!alpha) return [0, 0, 0, 0];
  return [...[0, 1, 2].map((c) => ((1 - a) * below[3] * below[c] + (1 - below[3]) * a * color[c] + a * below[3] * mixes[blend](below[c], color[c])) / alpha), alpha];
};
const maskAt = (mask, x, y) => {
  if (!mask || mask.off) return 1;
  const [left, top, width, height] = mask.box;
  return (x >= left && y >= top && x < left + width && y < top + height ? mask.value(x - left, y - top) : mask.outside || 0) / 255;
};
const sourceOf = (item, x, y) => {
  const col = x - item.left, row = y - item.top;
  if (col < 0 || row < 0 || col >= item.width || row >= item.height) return [0, 0, 0, 0];
  const [r, g, b, a = 255] = typeof item.color === 'function' ? item.color(col, row) : item.color;
  return [r / 255, g / 255, b / 255, (a / 255) * maskAt(item.mask, x, y)];
};
const strength = (item) => item.opacity / 255, fillOf = (item) => (item.fill ?? 255) / 255;
const showsUp = (item) => !item.hidden && item.opacity > 0 && fillOf(item) > 0 && (!item.children || item.children.some((child) => !child.clipped && showsUp(child)));
function reference(items, below, x, y) {
  for (let i = 0; i < items.length; i++) {
    const item = items[i], clipped = [];
    while (items[i + 1]?.clipped) clipped.push({ ...items[++i], clipped: false });
    if (item.hidden) continue;
    if (item.children) {
      // Visible layers that are clipped to a group make it a picture of its own, also when it is a pass-through group.
      const alone = clipped.some(showsUp), share = strength(item) * maskAt(item.mask, x, y) * (item.blend === 'pass' ? fillOf(item) : 1);
      if (item.blend === 'pass' && !alone) {
        const inside = reference(item.children, below, x, y), alpha = below[3] * (1 - share) + inside[3] * share;
        below = alpha ? [...[0, 1, 2].map((c) => (below[c] * below[3] * (1 - share) + inside[c] * inside[3] * share) / alpha), alpha] : [0, 0, 0, 0];
      } else {
        const inside = reference(item.children, [0, 0, 0, 0], x, y), color = alone && inside[3] ? reference(clipped, [...inside.slice(0, 3), 1], x, y) : inside;
        below = item.blend === 'pass' ? over(below, color, inside[3] * share, 'norm') : over(below, color, inside[3] * share, item.blend, fillOf(item));
      }
    } else {
      const source = sourceOf(item, x, y);
      const inside = clipped.length ? reference(clipped, [source[0], source[1], source[2], 1], x, y) : source;
      below = over(below, inside, source[3] * strength(item), item.blend, fillOf(item));
    }
  }
  return below;
}
const W = 60, H = 44;
const soft = (color, cx, cy, radius, edge) => (x, y) => [...color, Math.max(0, Math.min(255, Math.round(((radius - Math.hypot(x - cx, y - cy)) / edge) * 255 + 128)))];
const back = layer('back', [0, 0, W, H], (x, y) => [40 + x * 3, 200 - y * 3, 90]);
const texture = (x, y) => [(x * 5) % 256, (y * 7) % 256, 128];
const ball = (extra) => layer('ball', [6, 4, 36, 36], soft([20, 180, 60], 18, 18, 14, 7), extra);

async function matchesReference(layers, { depth, kept, notes = [] }) {
  const psd = await readPsdFile(makePsd({ width: W, height: H, depth, layers, merged: white }));
  const picture = flattenLayers(psd.layers, W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const expected = reference(layers, [0, 0, 0, 0], x, y), real = at(picture, x, y);
    const far = [0, 1, 2].some((c) => Math.abs(real[c] * real[3] / 255 - expected[c] * expected[3] * 255) > 2.6) || Math.abs(real[3] - expected[3] * 255) > 2;
    assert.ok(!far, `${x},${y}: ${real} instead of ${expected.map((v) => Math.round(v * 255))}`);
  }
  if (kept) assert.deepEqual(names(psd), kept);
  assert.deepEqual(psdNotes(psd).filter((note) => !/16 to 8/.test(note)), notes);
  return psd;
}

test('LK-034: layers are listed and drawn from bottom to top', async () => {
  const psd = await readPsdFile(makePsd({ width: 20, height: 10, layers: [layer('bottom', [0, 0, 20, 10], red), layer('middle', [2, 2, 10, 5], green), layer('top', [4, 3, 3, 3], blue)], merged: white }));
  assert.deepEqual(names(psd), ['bottom', 'middle', 'top']);
  assert.deepEqual([seen(psd, 0, 0), seen(psd, 3, 3), seen(psd, 5, 4)], [[...red, 255], [...green, 255], [...blue, 255]]);
  assert.deepEqual([psd.layers[2].left, psd.layers[2].top, psd.layers[2].width, psd.layers[2].height], [4, 3, 3, 3]);
});

test('LK-034: a file exported by LocalKit 1.1.0 is put back in order, other files are not', async () => {
  const photo = layer('photo', [0, 0, 20, 10], green), shape = layer('shape', [4, 3, 3, 3], blue);
  const old = await readPsdFile(makePsd({ width: 20, height: 10, likeLocalKit110: true, layers: [shape, photo] }));
  assert.deepEqual(names(old), ['photo', 'shape']);
  assert.deepEqual(seen(old, 5, 4), [...blue, 255]);
  assert.match(psdNotes(old).join(' '), /This looks like a file from LocalKit 1\.1\.0.*Reverse layer order/);
  const glass = (x, y) => [40, 200, 90, x + y > 4 ? 255 : 120];
  for (const [above, below] of [[layer('badge', [3, 3, 9, 5], blue), layer('logo', [1, 1, 12, 8], glass)], [layer('copy', [0, 0, 20, 10], blue), layer('photo', [0, 0, 20, 10], green)], [layer('copy', [0, 0, 20, 10], blue, { opacity: 90 }), layer('photo', [0, 0, 20, 10], glass)]]) {
    const open = await readPsdFile(makePsd({ width: 20, height: 10, likeLocalKit110: true, layers: [above, below] }));
    assert.deepEqual(names(open), [below.name, above.name]);
    assert.match(psdNotes(open).join(' '), /1\.1\.0.*order was reversed/);
  }
  const loose = await readPsdFile(makePsd({ width: 20, height: 10, likeLocalKit110: true, layers: [layer('a', [2, 2, 9, 6], (x) => [...red, x ? 255 : 0]), layer('b', [5, 1, 9, 6], blue)] }));
  assert.deepEqual(names(loose), ['a', 'b'], '1.1.0 left no transparent border around a layer');
  const right = await readPsdFile(makePsd({ width: 20, height: 10, likeLocalKit110: true, layers: [photo, shape] }));
  assert.deepEqual(names(right), ['photo', 'shape']);
  assert.match(psdNotes(right).join(' '), /If LocalKit 1\.1\.0 exported this file, its layers are upside down\. .*Reverse layer order/);
  const other = await readPsdFile(makePsd({ width: 20, height: 10, layers: [shape, photo] }));
  assert.deepEqual(names(other), ['shape', 'photo']);
  assert.deepEqual(psdNotes(other), []);
});

test('LK-290: every Photoshop blend mode gives the documented color', () => {
  const expected = {
    'linear-dodge': [240, 150, 80], subtract: [120, 30, 0], divide: [255, 255, 85], 'linear-burn': [0, 0, 0], 'linear-light': [45, 0, 0],
    'vivid-light': [96, 0, 0], 'pin-light': [120, 90, 20], 'hard-mix': [0, 0, 0], 'darker-color': [60, 60, 60], 'lighter-color': [180, 90, 20],
    multiply: [42, 21, 5], screen: [198, 129, 75], darken: [60, 60, 20], lighten: [180, 90, 60], difference: [120, 30, 40], 'color-burn': [0, 0, 0], 'color-dodge': [235, 118, 26],
  };
  for (const [blend, color] of Object.entries(expected)) {
    const result = at(blendPixels(dot([180, 90, 20]), dot([60, 60, 60]), { blend }), 0, 0);
    assert.ok(color.every((value, i) => Math.abs(value - result[i]) <= 1), `${blend}: ${result} instead of ${color}`);
  }
  assert.deepEqual(at(blendPixels(dot([200, 200, 0]), dot([200, 0, 0]), { blend: 'linear-dodge', opacity: 0.5 }), 0, 0), [228, 200, 0, 255]);
  const speckled = blendPixels({ width: 100, height: 100, data: new Uint8ClampedArray(40000) }, { width: 100, height: 100, data: new Uint8ClampedArray(40000).fill(255) }, { blend: 'dissolve', opacity: 0.3 });
  const shown = speckled.data.filter((value, i) => i % 4 === 3 && value === 255).length;
  assert.ok(shown > 2800 && shown < 3200 && speckled.data.every((value) => value === 0 || value === 255), `${shown} of 10000`);
});

test('LK-290: blend modes keep their name on the way in and out', async () => {
  const keys = 'norm diss dark mul  idiv lbrn dkCl lite scrn div  lddg lgCl over sLit hLit vLit lLit pLit hMix diff smud fsub fdiv hue  sat  colr lum '.match(/.{4} ?/g).map((key) => key.slice(0, 4));
  const psd = await readPsdFile(makePsd({ width: 4, height: 4, merged: white, layers: keys.map((blend) => layer(blend, [0, 0, 4, 4], red, { blend })) }));
  assert.equal(new Set(psd.layers.map((item) => item.blend)).size, 27);
  assert.ok(PIXEL_BLENDS.every((blend) => psd.layers.some((item) => item.blend === blend)));
  const bytes = Buffer.from(await writePsdFile({ ...psd, merged: psd.merged }));
  assert.deepEqual(layerRecords(bytes).map((item) => [item.name.trim(), item.blend]), keys.map((key) => [key.trim(), key]));
  for (const { blend } of psd.layers) assert.equal(psdBlendToCanvas(canvasBlendToPsd(blend)), blend);
});

test('LK-300: visibility, opacity and fill of layers and groups', async () => {
  const psd = await matchesReference([
    back, group('draft', [layer('secret', [0, 0, W, H], red)], { hidden: true }), group('faded', [layer('one', [2, 2, 20, 20], red), layer('two', [30, 2, 20, 20], blue)], { opacity: 128 }),
    layer('filled', [0, 30, 30, 10], blue, { fill: 100, opacity: 200 }), group('closed', [layer('lone', [40, 30, 10, 10], [90, 90, 90], { blend: 'fsub' })], { blend: 'mul ' }),
  ], { kept: ['back', 'secret', 'one', 'two', 'filled', 'lone'] });
  assert.deepEqual(psd.layers.map((item) => item.visible), [true, false, true, true, true, true]);
  assert.equal(psd.layers[5].blend, 'multiply');
});

test('LK-300: groups that a flat list cannot show become one layer', async () => {
  const pair = [layer('a', [4, 4, 34, 30], red), layer('b', [16, 10, 36, 30], blue, { opacity: 180 })];
  const merged = (name) => ({ kept: ['back', name], notes: [`Merged into single layers to keep the look: "${name}".`] });
  await matchesReference([back, group('faded', pair, { opacity: 140 })], merged('faded'));
  await matchesReference([back, group('shade', pair, { blend: 'mul ', opacity: 200 })], merged('shade'));
  await matchesReference([back, group('closed', [pair[0], layer('b', [16, 10, 36, 30], [90, 200, 90], { blend: 'mul ' })], { blend: 'norm' })], merged('closed'));
  await matchesReference([back, group('inside', [layer('a', [4, 4, 50, 36], red), layer('b', [16, 10, 20, 20], [90, 200, 90], { blend: 'mul ' })], { blend: 'norm' })], { kept: ['back', 'a', 'b'] });
  await matchesReference([back, group('outer', [layer('x', [54, 0, 6, 20], blue), group('inner', pair, { opacity: 128 })], { opacity: 180 }), layer('sub', [0, 20, W, 10], [30, 60, 90], { blend: 'fsub', opacity: 200 })], {
    kept: ['back', 'x', 'inner', 'sub'], notes: ['Merged into single layers to keep the look: "inner".'],
  });
});

test('LK-300: masks of layers and groups', async () => {
  const fade = { box: [0, 0, W, H], value: (x) => Math.min(255, x * 5) };
  for (const depth of [8, 16]) await matchesReference([
    back, layer('half', [0, 0, W, 20], red, { mask: { box: [0, 0, 30, 20], value: () => 255 } }), layer('window', [0, 20, W, 24], blue, { mask: { box: [10, 24, 20, 10], outside: 255, value: () => 0 } }),
    layer('off', [50, 0, 10, 10], green, { mask: { box: [50, 0, 10, 10], value: () => 0, off: true } }), group('fading', [layer('a', [4, 4, 34, 30], red), ball()], { mask: fade }),
  ], { depth, kept: ['back', 'half', 'window', 'off', 'a', 'ball'] });
});

test('LK-300: groups with a partly transparent mask or opacity that hold other blend modes', async () => {
  const fade = { box: [0, 0, W, H], value: (x) => Math.min(255, x * 5) }, all = [0, 0, W, H];
  const shade = (extra) => layer('shade', all, [120, 60, 60], { blend: 'mul ', ...extra }), paint = (extra) => layer('paint', [0, 16, W, 28], [250, 200, 40], extra);
  const kept = ['back', 'shade', 'paint'];
  await matchesReference([back, group('grade', [shade(), paint()], { mask: fade })], { kept });
  await matchesReference([back, group('grade', [shade(), paint({ opacity: 150 })], { mask: fade, opacity: 200 })], { kept });
  await matchesReference([back, group('grade', [paint(), layer('sub', [10, 20, 30, 12], texture, { blend: 'fsub', opacity: 220 }), ball()], { mask: fade })], { kept: ['back', 'paint', 'sub', 'ball'] });
  await matchesReference([back, group('grade', [paint(), layer('sub', [10, 20, 30, 12], texture, { blend: 'fsub' })], { opacity: 120 })], { kept: ['back', 'grade'], notes: ['Merged into single layers to keep the look: "grade".'] });
  await matchesReference([back, group('outer', [group('inner', [shade(), paint()], { mask: fade }), ball()], { mask: { ...fade, value: (x, y) => 255 - y * 5 } })], { kept: ['back', 'shade', 'paint', 'ball'] });
  const open = await readPsdFile(makePsd({ width: W, height: H, layers: [back, group('grade', [paint({ opacity: 150 }), shade()], { mask: fade })], merged: white }));
  assert.deepEqual(psdNotes(open), ['Colors can differ where layers overlap in "grade".']);
});

test('LK-300: random layer trees look right or say that colors can differ', async () => {
  let seed = 7, count = 0, noted = 0;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const pick = (list) => list[Math.floor(random() * list.length)], int = (low, high) => low + Math.floor(random() * (high - low + 1));
  const [w, h] = [24, 20], blends = ['norm', 'norm', 'norm', 'norm', 'mul ', 'scrn', 'fsub', 'lddg', 'lbrn', 'diff', 'lLit'];
  const mask = () => {
    const value = pick([() => 255, () => 128, () => 0, (x) => Math.min(255, x * 25)]);
    return random() < 0.3 ? { box: [int(0, 10), int(0, 8), int(4, 14), int(4, 12)], outside: pick([0, 0, 255]), value, off: random() < 0.15 } : undefined;
  };
  const single = (clipped = false) => {
    const box = random() < 0.3 ? [0, 0, w, h] : [int(-4, 14), int(-4, 12), int(3, 18), int(3, 16)], color = [int(0, 255), int(0, 255), int(0, 255)];
    const paint = random() < 0.5 ? color : soft(color, int(0, 12), int(0, 12), int(3, 12), 4);
    return layer(`L${++count}`, box, paint, { opacity: pick([255, 255, 255, 180, 90]), fill: random() < 0.25 ? 120 : 255, blend: pick(blends), hidden: random() < 0.1, clipped, mask: mask() });
  };
  const several = (depth, clipped = false) => group(`G${++count}`, tree(depth + 1), { opacity: pick([255, 255, 140]), fill: random() < 0.15 ? 120 : 255, blend: pick(['pass', 'pass', 'norm', 'mul ', 'lddg']), hidden: random() < 0.08, clipped, mask: mask() });
  const one = (depth, share, clipped) => (depth < 2 && random() < share ? several(depth, clipped) : single(clipped));
  const tree = (depth) => Array.from({ length: int(1, 3) }, () => [one(depth, 0.35, false), ...Array.from({ length: random() < 0.3 ? int(1, 2) : 0 }, () => one(depth, 0.15, true))]).flat();
  for (let run = 0; run < 150; run++) {
    const start = seed, layers = [...(random() < 0.7 ? [layer('back', [0, 0, w, h], [int(0, 255), int(0, 255), int(0, 255)])] : []), ...tree(0)];
    const psd = await readPsdFile(makePsd({ width: w, height: h, layers, merged: white })), picture = flattenLayers(psd.layers, w, h);
    // The note about pass-through groups is about Photoshop, not about the reference here, so those trees are compared too.
    if (psdNotes(psd).some((note) => /^(Fill is shown|Colors can differ where)/.test(note))) { noted++; continue; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const expected = reference(layers, [0, 0, 0, 0], x, y), real = at(picture, x, y);
      const far = Math.max(Math.abs(real[3] - expected[3] * 255), ...[0, 1, 2].map((c) => Math.abs(real[c] * real[3] / 255 - expected[c] * expected[3] * 255)));
      assert.ok(far <= 4, `seed ${start}, ${x},${y}: ${real} instead of ${expected.map((v) => Math.round(v * 255))}`);
    }
  }
  assert.ok(noted < 20, `${noted} of 150 with the note`);
});

// Photoshop's settings that need long records come from ag-psd's writer.
const solid = (width, height, color) => ({ width, height, data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => [...color, 255][i % 4]) });
const written = (children, { real = true, picture = solid(30, 20, [9, 9, 9]) } = {}) => writePsdUint8Array({
  width: 30, height: 20, children, ...(picture ? { imageData: picture } : {}), ...(real === null ? {} : { imageResources: { versionInfo: { hasRealMergedData: real, writerName: 'a', readerName: 'a', fileVersion: 1 } } }),
}, { generateThumbnail: false });
const words = (name, text = 'Hello', extra) => ({ name, text: { text, transform: [1, 0, 0, 1, 10, 10], style: { font: { name: 'ArialMT' }, fontSize: 9 } }, ...extra });
const invert = { name: 'invert', adjustment: { type: 'invert' } };
const corner = (x, y) => ({ linked: true, points: [x, y, x, y, x, y] });
const path = { vectorMask: { paths: [{ open: false, operation: 'combine', fillRule: 'non-zero', knots: [corner(6, 6), corner(9, 6), corner(9, 9)] }] } };
const gradient = (extra, alpha = 1) => ({
  name: 'grad', vectorFill: { type: 'solid', name: 'g', style: 'linear', angle: 0, scale: 100, colorStops: [{ color: { r: 255, g: 0, b: 0 }, location: 0, midpoint: 50 }, { color: { r: 0, g: 0, b: 0 }, location: 1, midpoint: 50 }], opacityStops: [{ opacity: 1, location: 0, midpoint: 50 }, { opacity: alpha, location: 1, midpoint: 50 }] }, ...extra,
});
const maskOf = (left, right, extra) => ({ mask: { left, top: 0, right, bottom: 20, defaultColor: 0, imageData: solid(right - left, 20, white), ...extra } });
const base = { name: 'base', left: 0, top: 0, imageData: solid(30, 20, blue) }, square = (extra) => ({ name: 'square', left: 5, top: 5, imageData: solid(8, 8, red), ...extra });
const styled = { effects: { solidFill: [{ present: true, showInDialog: true, enabled: true, color: { r: 0, g: 255, b: 0 }, opacity: 1, blendMode: 'normal' }] } };
const range = { blendingRanges: { compositeGrayBlendSource: [0, 0, 100, 100], compositeGraphBlendDestinationRange: [0, 0, 255, 255], ranges: [] } };
const pass = (name, children, extra) => ({ name, opened: true, blendMode: 'pass through', children, ...extra });

test('LK-300: settings of groups that are not applied are named, but not in something hidden', async () => {
  const notes = async (...children) => psdNotes(await readPsdFile(written([base, ...children])));
  assert.deepEqual(await notes(pass('styled', [square()], styled)), ['Shadows, outlines and other layer effects are not shown on "styled".']);
  assert.deepEqual(await notes(pass('picky', [square()], range)), ['"Blend If" settings are not applied to "picky".']);
  assert.deepEqual(await notes(pass('deep', [square()], { knockout: true })), ['Knockout and channel settings are not applied to "deep".']);
  assert.deepEqual(await notes(pass('cut', [square()], path)), ['Vector masks are not applied to "cut".']);
  const all = [invert, square({ ...styled, ...range })];
  assert.equal((await notes(...all)).length, 3);
  assert.deepEqual(await notes(pass('off', all, { hidden: true })), []);
  assert.deepEqual(await notes(pass('off', [pass('inner', all, styled)], { hidden: true })), []);
  assert.deepEqual(await notes(pass('clear', all, { opacity: 0 })), []);
  assert.deepEqual(await notes({ ...square(), hidden: true }, square({ name: 'clipped', clipping: true, ...styled })), []);
  assert.deepEqual(await notes(pass('empty', [], styled)), []);
});

test('LK-300: artboards show their background and only what lies inside them', async () => {
  const rect = { left: 2, top: 1, right: 10, bottom: 40 }, open = async (artboard, extra) => readPsdFile(written([base, pass('Board', [square()], { artboard: { rect, ...artboard }, ...extra })]));
  const colors = (psd) => [[1, 3], [2, 1], [6, 6], [9, 19], [10, 6]].map(([x, y]) => seen(psd, x, y).slice(0, 3));
  const paper = await open({ color: { r: 0, g: 255, b: 0 }, backgroundType: 4 });
  assert.deepEqual(names(paper), ['base', 'Board background', 'square']);
  assert.deepEqual(colors(paper), [blue, green, red, green, blue]);
  assert.deepEqual(psdNotes(paper), []);
  assert.deepEqual(colors(await open({ color: { r: 0, g: 255, b: 0 }, backgroundType: 1 })), [blue, white, red, white, blue]);
  assert.deepEqual(colors(await open({ color: { r: 0, g: 255, b: 0 }, backgroundType: 2 })), [blue, [0, 0, 0], red, [0, 0, 0], blue]);
  assert.deepEqual(colors(await open({ color: { r: 0, g: 255, b: 0 }, backgroundType: 3 })), [blue, blue, red, blue, blue]);
  assert.ok((await open({}, { hidden: true })).layers.slice(1).every((item) => !item.visible));
});

test('LK-300: layers that the file stores without pixels are named', async () => {
  const psd = await readPsdFile(written([base, words('Title'), { name: 'blank' }, words('Nothing typed', '')]));
  assert.deepEqual(names(psd), ['base', 'blank', 'Nothing typed']);
  assert.deepEqual(psdNotes(psd), ['Left out text and other layers that the file stores without their picture: "Title".']);
  assert.deepEqual(psdNotes(await readPsdFile(written([base, words('Title', 'Hello', { hidden: true })]))), []);
  const alone = await readPsdFile(written([words('Title')]));
  assert.deepEqual([names(alone), seen(alone, 3, 3)], [['Background'], [9, 9, 9, 255]]);
  const empty = await readPsdFile(written([words('Title'), { name: 'blank' }]));
  assert.deepEqual([names(empty), seen(empty, 3, 3)], [['Background', 'blank'], [9, 9, 9, 255]], 'the picture is not lost next to an empty layer');
  assert.deepEqual(names(await readPsdFile(written([words('Title'), { ...base, hidden: true }]))), ['Background', 'base'], 'nor next to a hidden one');
  assert.deepEqual(names(await readPsdFile(written([{ name: 'blank' }, { ...base, hidden: true }]))), ['blank', 'base'], 'nothing visible is missing');
});

test('LK-300: a vector mask that the file stores without its picture is named, also next to a pixel mask', async () => {
  const notes = async (...children) => psdNotes(await readPsdFile(written([base, ...children])));
  const named = (name) => [`Vector masks are not applied to "${name}".`];
  assert.deepEqual(await notes(square(path)), named('square'));
  assert.deepEqual(await notes(square({ ...path, ...maskOf(0, 30) })), named('square'));
  assert.deepEqual(await notes(pass('cut', [square()], { ...path, ...maskOf(0, 30) })), named('cut'));
  assert.deepEqual(await notes(square({ ...path, ...maskOf(0, 30, { disabled: true }) })), named('square'));
  assert.deepEqual(await notes(square({ vectorMask: { ...path.vectorMask, disable: true }, ...maskOf(0, 30) })), []);
  assert.deepEqual(await notes(square({ ...path, ...maskOf(6, 9, { fromVectorData: true }) })), [], 'the picture of the vector mask is there');
  assert.deepEqual(await notes(square({ ...path, ...maskOf(6, 9, { fromVectorData: true }), realMask: maskOf(0, 30).mask })), []);
});

test('LK-300: Fill changes the color in the modes where Photoshop treats it that way', async () => {
  const under = [180, 90, 200], paint = [200, 100, 30], open = (blend, extra) => readPsdFile(makePsd({ width: 8, height: 4, merged: white, layers: [layer('under', [0, 0, 8, 4], under), layer('mixed', [2, 0, 9, 4], paint, { blend, fill: 128, ...extra })] }));
  const near = (psd, color, name) => { const real = seen(psd, 4, 2); assert.ok(color.every((value, c) => Math.abs(value - real[c]) <= 1), `${name}: ${real} instead of ${color}`); };
  // Calculated apart from this code from the formulas for each mode, with the color below b, the layer's color s and Fill f:
  // b + fs, b - f(1 - s), b + f(2s - 1), |b - fs|, b / (1 - fs), 1 - (1 - b) / (1 - f(1 - s)), and Vivid Light from the last two.
  const expected = { lddg: [255, 140, 215], lbrn: [152, 12, 87], lLit: [253, 62, 102], diff: [80, 40, 185], 'div ': [255, 112, 213], 'idiv': [171, 17, 156], vLit: [252, 70, 166] };
  for (const [blend, color] of Object.entries(expected)) {
    const psd = await open(blend);
    near(psd, color, blend);
    assert.deepEqual([psdNotes(psd), psd.layers[1].opacity, seen(psd, 1, 1)], [[], 1, [...under, 255]]);
  }
  near(await open('mul '), [161, 63, 111], 'Multiply, where Fill is the same as Opacity');
  const half = await open('lddg', { opacity: 128 });
  near(half, [218, 115, 208], 'Fill and Opacity together');
  assert.ok(Math.abs(half.layers[1].opacity - 128 / 255) < 1e-6);
  const named = ['Fill is shown like Opacity on "mixed", so colors can differ there.'];
  assert.deepEqual(psdNotes(await open('hMix')), named);
  assert.deepEqual(psdNotes(await open('hMix', { fill: 255 })), []);
  assert.deepEqual(psdNotes(await open('hMix', { hidden: true })), []);
  const over = (color, extra) => readPsdFile(makePsd({ width: 8, height: 4, merged: white, layers: [layer('under', [0, 0, 4, 4], color, extra), layer('mixed', [0, 0, 8, 4], paint, { blend: 'lddg', fill: 128 })] }));
  const edge = await over(under);
  assert.deepEqual([psdNotes(edge), seen(edge, 6, 1)], [[], [...paint, 128]], 'like Opacity where nothing lies below');
  assert.deepEqual(psdNotes(await over(under, { opacity: 90 })), named);
});

test('LK-300: Fill of groups, of clipped layers and of the layer they are clipped to', async () => {
  const all = [0, 0, W, H], glow = (extra) => layer('glow', [10, 6, 30, 30], [120, 60, 200], { blend: 'lddg', fill: 140, ...extra });
  await matchesReference([back, group('grade', [glow()], { fill: 128 })], { kept: ['back', 'glow'] });
  await matchesReference([back, group('light', [layer('a', [4, 4, 34, 30], red), layer('b', [16, 10, 36, 30], blue, { opacity: 180 })], { blend: 'lddg', fill: 100, opacity: 200 })], { kept: ['back', 'light'], notes: ['Merged into single layers to keep the look: "light".'] });
  await matchesReference([back, ball(), glow({ clipped: true })], { kept: ['back', 'ball', 'glow'] });
  await matchesReference([back, ball({ blend: 'lddg', fill: 90 }), layer('texture', all, texture, { clipped: true })], { kept: ['back', 'ball'], notes: ['Merged into single layers to keep the look: "ball".'] });
  const fading = await readPsdFile(makePsd({ width: W, height: H, merged: white, layers: [back, group('fading', [layer('a', [4, 4, 34, 30], red), glow()], { mask: { box: all, value: (x) => Math.min(255, x * 5) } })] }));
  assert.deepEqual(psdNotes(fading), ['Fill is shown like Opacity on "glow", so colors can differ there.']);
});

test('LK-300: layers clipped to one that cannot be drawn are shown or named', async () => {
  const open = async (...children) => { const psd = await readPsdFile(written([base, ...children])); return { psd, notes: psdNotes(psd), row: [6, 9, 12, 20].map((x) => seen(psd, x, 8).slice(0, 3)) }; };
  const tex = (extra) => square({ name: 'tex', clipping: true, ...extra }), missing = (kind, ...names) => [
    kind === 'fill' ? 'Left out adjustment and fill layers, which cannot be drawn here: "grad".' : kind === 'invert' ? 'Left out adjustment and fill layers, which cannot be drawn here: "invert".' : 'Left out text and other layers that the file stores without their picture: "Title".',
    ...(names.length ? [`Not shown, because they are clipped to a layer that cannot be drawn here: ${names.map((name) => `"${name}"`).join(', ')}.`] : []),
  ];
  const over = await open(gradient(), tex());
  assert.deepEqual([names(over.psd), over.row, over.notes], [['base', 'tex'], [red, red, red, blue], missing('fill')]);
  assert.deepEqual((await open(gradient(maskOf(8, 11)), tex())).row, [blue, red, blue, blue], 'the mask of the gradient gives the shape');
  const faded = await open(gradient({ opacity: 0.6 }), tex());
  assert.deepEqual([faded.row, faded.notes], [[[153, 0, 102], [153, 0, 102], [153, 0, 102], blue], missing('fill')]);
  const light = await open(gradient({ blendMode: 'linear dodge' }), tex(), tex({ name: 'second', left: 11, imageData: solid(8, 8, green) }));
  assert.deepEqual(light.row, [[255, 0, 255], [255, 0, 255], [0, 255, 255], blue]);
  assert.deepEqual((await open(gradient({ hidden: true }), tex())).notes, []);
  for (const [below, kind] of [[words('Title'), 'text'], [invert, 'invert'], [gradient({}, 0), 'fill'], [gradient(path), 'fill']]) {
    const { psd, notes, row } = await open(below, tex(), tex({ name: 'more' }), tex({ name: 'off', hidden: true }));
    assert.deepEqual([names(psd), psd.layers.map((item) => item.visible), row], [['base', 'tex', 'more', 'off'], [true, false, false, false], [blue, blue, blue, blue]]);
    assert.deepEqual(notes, missing(kind, 'tex', 'more'));
    assert.deepEqual((await open({ ...below, hidden: true }, tex())).notes, []);
  }
  assert.deepEqual((await open({ name: 'blank' }, tex())).notes, [], 'clipped to an empty layer, which shows nothing in Photoshop either');
});

test('LK-300: masks that count from the corner of their layer', async () => {
  const open = (box, mask) => readPsdFile(makePsd({ width: 60, height: 40, layers: [layer('back', [0, 0, 60, 40], blue), layer('masked', box, red, { mask: { value: () => 255, relative: true, ...mask } })], merged: white }));
  const shown = (psd) => [...Array(60).keys()].filter((x) => seen(psd, x, 25)[0] === 255), span = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);
  const note = (psd) => psdNotes(psd).join();
  const corner = await open([30, 20, 20, 15], { box: [0, 0, 8, 10] });
  assert.deepEqual([shown(corner), note(corner)], [span(30, 38), '']);
  const page = await open([30, 20, 20, 15], { box: [32, 20, 8, 10] });
  assert.deepEqual([shown(page), note(page)], [span(32, 40), ''], 'a place that lies outside the layer when it counts from the layer');
  const either = await open([6, 5, 40, 30], { box: [6, 5, 20, 30] });
  assert.match(note(either), /mask may be in the wrong place on "masked"/);
  const whole = await open([6, 5, 40, 30], { box: [0, 0, 60, 40], value: (x) => (x < 20 ? 255 : 0) });
  assert.deepEqual(shown(whole), span(6, 20), 'a mask of the size of the document');
});

test('LK-300: mask density, a pixel mask together with a vector mask, and the note about feathered masks', async () => {
  const left = (extra) => ({ box: [0, 0, 30, 8], value: () => 255, ...extra });
  const open = async (mask) => readPsdFile(makePsd({ width: 60, height: 8, layers: [layer('back', [0, 0, 60, 8], blue), layer('masked', [0, 0, 60, 8], red, { mask })], merged: white }));
  const colors = (psd) => [10, 25, 50].map((x) => seen(psd, x, 4).slice(0, 3));
  assert.deepEqual(colors(await open(left())), [red, red, blue]);
  assert.deepEqual(colors(await open(left({ density: 51 }))), [red, red, [204, 0, 51]]);
  const vector = { box: [20, 0, 40, 8], value: () => 255 };
  assert.deepEqual(colors(await open(left({ vector }))), [blue, red, blue]);
  assert.deepEqual(colors(await open({ ...left({ density: 51 }), vector: { box: [0, 0, 60, 8], value: () => 255 } })), [red, red, [204, 0, 51]]);
  const feathered = await open(left({ feather: 4 }));
  assert.deepEqual(psdNotes(feathered), ['Masks with a feather have hard edges on "masked".']);
  assert.deepEqual(psdNotes(await open(left())), []);
});

test('LK-300: clipped layers follow the shape, opacity and visibility of the layer below', async () => {
  const stripe = layer('stripe', [0, 18, W, 6], [240, 220, 40], { clipped: true, opacity: 128 });
  await matchesReference([back, ball(), layer('texture', [0, 0, W, H], texture, { clipped: true }), stripe], { kept: ['back', 'ball', 'texture', 'stripe'] });
  await matchesReference([back, ball(), layer('shade', [12, 0, 20, H], [90, 90, 90], { clipped: true, blend: 'mul ' }), stripe], { kept: ['back', 'ball', 'shade', 'stripe'] });
  await matchesReference([back, ball({ opacity: 150, blend: 'mul ' }), layer('texture', [0, 0, W, H], texture, { clipped: true })], { kept: ['back', 'ball'], notes: ['Merged into single layers to keep the look: "ball".'] });
  const hidden = await matchesReference([back, ball({ hidden: true }), layer('texture', [0, 0, W, H], texture, { clipped: true })], { kept: ['back', 'ball', 'texture'] });
  assert.equal(hidden.layers[2].visible, false);
  await matchesReference([back, layer('edge', [-20, -10, 50, 40], soft(red, 25, 20, 18, 3)), layer('texture', [-30, 5, 70, 70], texture, { clipped: true })], { kept: ['back', 'edge', 'texture'] });
});

test('LK-300: a group that layers are clipped to keeps its blend mode and opacity', async () => {
  const flat = [100, 100, 100], squares = [layer('a', [5, 5, 15, 15], flat), layer('b', [30, 5, 15, 15], flat)], over = [squares[0], layer('b', [10, 5, 35, 15], flat)];
  const tex = (extra) => layer('tex', [0, 0, W, 12], [50, 50, 50], { clipped: true, ...extra }), merged = ['Merged into single layers to keep the look: "g".'];
  for (const blend of ['mul ', 'lddg', 'fsub']) for (const opacity of [255, 128]) for (const inside of [squares, over]) {
    const psd = await matchesReference([back, group('g', inside, { blend, opacity }), tex()], { kept: ['back', 'g'], notes: merged });
    assert.equal(canvasBlendToPsd(psd.layers[1].blend), { 'mul ': 'multiply', lddg: 'linear dodge', fsub: 'subtract' }[blend]);
  }
  await matchesReference([back, group('g', squares, { blend: 'lddg', fill: 120, opacity: 200, mask: { box: [0, 0, W, H], value: (x) => Math.min(255, x * 6) } }), tex({ blend: 'mul ' })], { kept: ['back', 'g'], notes: merged });
  await matchesReference([back, group('g', squares, { blend: 'norm' }), tex()], { kept: ['back', 'g', 'tex'], notes: merged });
});

test('LK-300: a group stays as it is when nothing visible is clipped to it', async () => {
  const flat = [100, 100, 100], squares = (extra) => [layer('a', [5, 5, 15, 15], flat, extra), layer('b', [30, 5, 15, 15], flat, extra)];
  const tex = (extra) => layer('tex', [0, 0, W, 12], [50, 50, 50], { clipped: true, ...extra });
  const groups = [group('g', squares(), { blend: 'mul ', opacity: 128 }), group('g', squares({ blend: 'mul ' })), group('g', squares(), { blend: 'norm' }), group('g', squares({ blend: 'fsub' }), { mask: { box: [0, 0, W, H], value: (x) => Math.min(255, x * 6) } })];
  for (const one of groups) {
    const { layers: plain } = await matchesReference([back, one], { kept: ['back', 'a', 'b'] });
    for (const off of [tex({ hidden: true }), tex({ opacity: 0 }), group('off', [tex({ clipped: false })], { hidden: true, clipped: true })]) {
      const { layers } = await matchesReference([back, one, off], { kept: ['back', 'a', 'b', 'tex'] });
      assert.deepEqual(layers.slice(0, 3), plain);
      assert.ok(at(layers[3], 8, 6 - layers[3].top)[3] > 0 && at(layers[3], 32, 6)[3] > 0 && at(layers[3], 25, 6)[3] === 0, 'the hidden layer has the shape of the group');
    }
  }
  const box = (name, left, extra) => ({ name, left, top: 5, imageData: solid(8, 8, [100, 100, 100]), ...extra }), shade = (children, extra) => ({ name: 'shade', blendMode: 'multiply', children, ...extra });
  const open = async (...children) => { const psd = await readPsdFile(written([{ ...base, imageData: solid(30, 20, [200, 180, 100]) }, ...children])); return [names(psd), [4, 17].map((x) => seen(psd, x, 9).slice(0, 3)), psdNotes(psd)]; };
  const dark = [78, 71, 39], left = ['Left out adjustment and fill layers, which cannot be drawn here: "invert".'], boxes = [box('a', 2), box('b', 15)], mixed = boxes.map((item) => ({ ...item, blendMode: 'multiply' }));
  assert.deepEqual(await open(shade(boxes), { ...invert, clipping: true }), [['base', 'a', 'b'], [dark, dark], left]);
  assert.deepEqual(await open(shade(boxes), { ...invert, clipping: true, hidden: true }), [['base', 'a', 'b'], [dark, dark], []]);
  assert.deepEqual(await open(pass('shade', mixed), { ...invert, clipping: true }), [['base', 'a', 'b'], [dark, dark], left]);
  assert.deepEqual(await open(pass('outer', [shade(boxes), { ...invert, clipping: true, hidden: true }])), [['base', 'a', 'b'], [dark, dark], []]);
  assert.deepEqual(await open(shade(boxes, { blendClippendElements: false }), box('red', 0, { imageData: solid(10, 8, red), clipping: true })), [['base', 'a', 'b', 'red'], [red, dark], []], 'with "Blend Clipped Layers as Group" switched off');
});

test('LK-300: blend modes in a pass-through group that layers are clipped to get a note', async () => {
  const flat = [100, 100, 100], tex = layer('tex', [0, 0, W, 12], [50, 50, 50], { clipped: true }), named = ['Colors can differ in "g", because a layer is clipped to a group that holds blend modes.'], joined = 'Merged into single layers to keep the look: "g".';
  const [a, b] = [layer('a', [5, 5, 15, 15], flat, { blend: 'mul ' }), layer('b', [30, 5, 15, 15], flat, { blend: 'mul ' })];
  await matchesReference([back, group('g', [a]), tex], { kept: ['back', 'a', 'tex'], notes: named });
  await matchesReference([back, group('g', [a, b]), tex], { kept: ['back', 'g', 'tex'], notes: [joined, ...named] });
  await matchesReference([back, group('g', [layer('c', [0, 0, 50, 30], texture), a, b]), tex], { kept: ['back', 'g', 'tex'], notes: [joined] });
});

test('LK-300: a layer clipped to a hidden group has its shape', async () => {
  const pair = [layer('a', [5, 5, 15, 15], red), layer('b', [30, 5, 15, 15], red, { opacity: 90 })], tex = layer('tex', [0, 0, W, H], blue, { clipped: true });
  for (const [children, extra] of [[pair, { hidden: true }], [pair.map((item) => ({ ...item, hidden: true })), {}], [pair, { opacity: 0, blend: 'mul ' }]]) {
    const { layers } = await matchesReference([back, group('g', children, extra), tex], { kept: ['back', 'a', 'b', 'tex'] }), last = layers[3];
    assert.equal(last.visible, false);
    assert.deepEqual([[6, 6], [31, 6], [25, 6], [6, 30]].map(([x, y]) => at(last, x, y)[3]), [255, 255, 0, 0]);
  }
});

test('LK-301: a file without layers opens as one Background layer', async () => {
  for (const depth of [8, 16]) {
    const psd = await readPsdFile(makePsd({ width: 6, height: 4, depth, merged: [12, 200, 90] }));
    assert.deepEqual(names(psd), ['Background']);
    assert.deepEqual(seen(psd, 5, 3), [12, 200, 90, 255]);
  }
});

test('LK-466: 16-bit and 32-bit colors become 8 bits', async () => {
  const psd = await readPsdFile(makePsd({ width: 8, height: 4, depth: 16, layers: [layer('a', [0, 0, 8, 4], (x) => [x * 30, 100, 7, 255 - x])], merged: [1, 2, 3] }));
  assert.equal(psd.depth, 16);
  assert.ok(psd.merged.data instanceof Uint8ClampedArray && psd.layers[0].data instanceof Uint8ClampedArray);
  assert.deepEqual(at(psd.layers[0], 7, 2), [210, 100, 7, 248]);
  assert.deepEqual(at(psd.merged, 0, 0), [1, 2, 3, 255]);
  assert.deepEqual([...pixelsTo8Bit({ width: 1, height: 1, data: Float32Array.from([0.2158605, 0, 2, 0.5]) }).data], [128, 0, 255, 128]);
});

test('LK-603: a missing merged picture is noticed', async () => {
  const layers = [layer('back', [0, 0, 8, 8], red), layer('off', [0, 0, 8, 8], white, { hidden: true }), layer('dot', [2, 2, 2, 2], blue)];
  assert.equal((await readPsdFile(makePsd({ width: 8, height: 8, layers }))).merged, null);
  assert.equal((await readPsdFile(makePsd({ width: 8, height: 8, layers, merged: white, realMerged: false }))).merged, null);
  assert.deepEqual(at((await readPsdFile(makePsd({ width: 8, height: 8, layers, merged: green }))).merged, 0, 0), [...green, 255]);
  const black = [layer('night', [0, 0, 8, 8], [0, 0, 0])];
  assert.ok((await readPsdFile(makePsd({ width: 8, height: 8, layers: black }))).merged, 'a picture that really is black');
  const text = [layer('text on nothing', [2, 2, 3, 3], [0, 0, 0])];
  assert.equal((await readPsdFile(makePsd({ width: 8, height: 8, layers: text }))).merged, null, 'black on transparent');
  const bytes = makePsd({ width: 8, height: 8, layers });
  assert.deepEqual(names(await readPsdFile(bytes.subarray(0, bytes.length - 8 * 8 * 3 - 2))), ['back', 'off', 'dot'], 'a file that ends before the merged picture');
});

test('LK-603: a file with neither a merged picture nor layers that can be drawn says so', async () => {
  const nothing = 'This PSD holds neither a merged picture nor visible layers that can be drawn here.', white30 = solid(30, 20, white);
  const text = 'Left out text and other layers that the file stores without their picture: "Title".', adjusted = 'Left out adjustment and fill layers, which cannot be drawn here: "invert".';
  const cases = [
    [written([words('Title')], { real: false, picture: null }), text], [written([words('Title')], { real: null, picture: null }), text], [written([invert], { real: false, picture: null }), adjusted],
    [written([words('Title')], { real: false, picture: white30 }), text], [written([words('Title'), { name: 'blank' }], { real: false }), text], [written([words('Title'), { ...base, hidden: true }], { real: false }), text],
    [makePsd({ width: 6, height: 4, palette: [red, green], merged: [1, 0, 0], realMerged: false, layers: [layer('one', [0, 0, 6, 4], [1, 0, 0])] }), 'Layers in bitmap and indexed color cannot be drawn here.'],
    [makePsd({ width: 6, height: 4, realMerged: false })],
  ];
  for (const [bytes, ...why] of cases) for (const need of ['layers', 'picture', 'list']) {
    const psd = await readPsdFile(bytes, { need });
    if (need === 'list' && psd.entries.some((entry) => entry.pixels) && !psd.notes.palette) { assert.equal(psd.merged, null); continue; }
    assert.deepEqual([psd.merged, psd.notes.nothing, psdNotes(psd)], [null, true, [nothing, ...why]]);
    assert.ok(psd.layers.every((item) => !item.visible || !item.width));
  }
  const black = solid(30, 20, [0, 0, 0]);
  assert.ok((await readPsdFile(written([words('Title')], { picture: black }))).merged, 'marked as real, so the text can stand on black');
  assert.deepEqual(names(await readPsdFile(makePsd({ width: 6, height: 4 }))), ['Background'], 'a flattened black picture');
  assert.deepEqual(names(await readPsdFile(makePsd({ width: 6, height: 4, realMerged: false, merged: green }))), ['Background']);
});

test('LK-603: the layers are prepared only when they are needed', async () => {
  const layers = [layer('back', [0, 0, 8, 8], red), group('g', [layer('dot', [2, 2, 2, 2], blue, { fill: 90, blend: 'hMix' })], { mask: { box: [0, 0, 8, 8], value: () => 128 } })], file = (extra) => makePsd({ width: 8, height: 8, layers, merged: green, ...extra });
  const open = async (bytes, need) => { const { layers: list, merged, cut, entries } = await readPsdFile(bytes, { need }); return [Boolean(list), Boolean(merged), cut, entries.length]; };
  const cases = [[file(), [true, true, false, 3], [false, true, false, 3], [false, true, false, 3]], [file({ depth: 16 }), [true, true, false, 3], [false, true, false, 3], [false, true, false, 3]]];
  cases.push([file({ realMerged: false }), [true, false, false, 3], [true, false, false, 3], [false, false, false, 3]], [file({ merged: [0, 0, 0] }), [true, false, false, 3], [true, false, false, 3], [true, false, false, 3]]);
  cases.push([file().subarray(0, -40), [true, false, true, 3], [true, false, true, 3], [false, false, true, 3]]);
  for (const [bytes, ...expected] of cases) assert.deepEqual([await open(bytes), await open(bytes, 'picture'), await open(bytes, 'list')], expected);
});

test('LK-603: a merged picture that is cut off is not used when there are layers', async () => {
  const layers = [layer('back', [0, 0, 8, 8], red), layer('dot', [2, 2, 2, 2], blue)], options = { width: 8, height: 8, merged: green };
  for (const depth of [8, 16]) for (const missing of [1, 40, 8 * 8 * 3 * depth / 8 - 1]) {
    const bytes = makePsd({ ...options, depth, layers }), psd = await readPsdFile(bytes.subarray(0, bytes.length - missing));
    assert.deepEqual([psd.merged, psd.cut, names(psd)], [null, true, ['back', 'dot']]);
  }
  const whole = await readPsdFile(makePsd({ ...options, layers }));
  assert.deepEqual([whole.cut, Boolean(whole.merged)], [false, true]);
  const flat = makePsd(options), part = await readPsdFile(flat.subarray(0, flat.length - 30));
  assert.deepEqual([names(part), part.cut, seen(part, 1, 1)], [['Background'], true, [...green, 255]]);
  assert.match(psdNotes(part).join(), /damaged or incomplete, so parts of the picture are missing/);
  const glass = makePsd({ ...options, alpha: true, layers });
  assert.equal((await readPsdFile(glass.subarray(0, glass.length - 9))).cut, true);
  assert.deepEqual(psdNotes(await readPsdFile(flat)), []);
  const packed = await writePsdFile({ width: 8, height: 8, merged: solid(8, 8, green), layers: [{ name: 'a', left: 0, top: 0, ...solid(8, 8, red), opacity: 1, blend: 'source-over', visible: true }] });
  assert.equal((await readPsdFile(packed)).cut, false);
  assert.equal((await readPsdFile(packed.subarray(0, packed.length - 1))).cut, true);
});

test('LK-603: layers of a file in indexed color are listed, and the merged picture is shown', async () => {
  const psd = await readPsdFile(makePsd({ width: 6, height: 4, palette: [red, green, blue], merged: (x) => [x % 3, 0, 0], layers: [layer('one', [0, 0, 6, 4], [1, 0, 0]), layer('two', [2, 1, 3, 2], [2, 0, 0])] }));
  assert.deepEqual(psd.entries.map(({ name, width, height }) => [name, width, height]), [['one', 6, 4], ['two', 3, 2]]);
  assert.deepEqual([names(psd), seen(psd, 1, 1), seen(psd, 2, 2)], [['Background'], [...green, 255], [...blue, 255]]);
  assert.match(psdNotes(psd).join(), /indexed color cannot be drawn here, so the merged picture is used/);
  assert.deepEqual(psdNotes(await readPsdFile(makePsd({ width: 6, height: 4, palette: [red, green, blue], merged: [1, 0, 0] }))), []);
});

test('LK-036: a written file holds the merged picture, and every layer comes back', async () => {
  const half = { width: 3, height: 2, data: Uint8ClampedArray.from({ length: 24 }, (_, i) => (i % 4 === 3 ? 100 + i : i * 9)) };
  const layers = [
    { name: 'Hintergrund 日本', left: 0, top: 0, ...flattenLayers([], 5, 4), opacity: 1, blend: 'source-over', visible: true },
    { name: 'a <b> & "c"', left: 1, top: 2, ...half, opacity: 0.4, blend: 'linear-dodge', visible: false },
    { name: 'empty', left: 0, top: 0, width: 0, height: 0, data: new Uint8ClampedArray(0), opacity: 1, blend: 'multiply', visible: true },
  ];
  const picture = { width: 5, height: 4, data: Uint8ClampedArray.from({ length: 80 }, (_, i) => (i % 4 === 3 ? 255 : i * 3)) };
  const psd = await readPsdFile(await writePsdFile({ width: 5, height: 4, layers, merged: picture }));
  assert.deepEqual([...psd.merged.data], [...picture.data]);
  assert.deepEqual(psd.layers.map(({ name, left, top, width, height, blend, visible }) => ({ name, left, top, width, height, blend, visible })), layers.map(({ name, left, top, width, height, blend, visible }) => ({ name, left, top, width, height, blend, visible })));
  assert.deepEqual([...psd.layers[1].data], [...half.data]);
  assert.ok(Math.abs(psd.layers[1].opacity - 0.4) < 0.003);
  assert.deepEqual(psdNotes(psd), []);
});

test('trimPixels keeps the position', () => {
  const picture = { width: 5, height: 4, data: new Uint8ClampedArray(80) };
  picture.data[(1 * 5 + 2) * 4 + 3] = 9;
  picture.data[(3 * 5 + 1) * 4 + 3] = 255;
  const { left, top, width, height, data } = trimPixels(picture, 10, 20);
  assert.deepEqual([left, top, width, height, data[7], data[2 * 8 + 3]], [11, 21, 2, 3, 9, 255]);
  assert.equal(trimPixels({ width: 2, height: 2, data: new Uint8ClampedArray(16) }).width, 0);
});

test('files that cannot be read say why', async () => {
  await assert.rejects(readPsdFile(new Uint8Array([137, 80, 78, 71, 13, 10])), /not a Photoshop PSD file/);
  await assert.rejects(readPsdFile(new Uint8Array(0)), /not a Photoshop PSD file/);
  const bytes = makePsd({ width: 4, height: 4 });
  await assert.rejects(readPsdFile(bytes.subarray(0, 30)), /damaged or incomplete/);
  bytes[25] = 9;
  await assert.rejects(readPsdFile(bytes), /color mode Lab/);
});
