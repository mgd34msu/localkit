// Pictures that every browser has to show whole: PNG files with wrong checksums, round corners of an svg element, and style
// rules about neighbors.
import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { mendedPNG } from '../../src/shared/png-mend.js';
import { limitedCSS, markedRules, specificity } from '../../src/shared/svg.js';
import { entersCorners, IDENTITY, pathBox, rectPoints, roundedPoints } from '../../src/shared/svg-path.js';
import { assertEven } from './processor-time.mjs';

const chunk = (name, data, isWrong) => {
  const part = Buffer.alloc(data.length + 12);
  part.writeUInt32BE(data.length);
  part.write(name, 4, 'latin1');
  part.set(data, 8);
  part.writeUInt32BE((crc32(part.subarray(4, -4)) ^ (isWrong ? 1 : 0)) >>> 0, data.length + 8);
  return part;
};
const signature = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');
const partsOf = bytes => { const parts = []; for (let at = 8; at < bytes.length; at += bytes.readUInt32BE(at) + 12) { const end = at + 8 + bytes.readUInt32BE(at); parts.push([bytes.toString('latin1', at + 4, at + 8), bytes.subarray(at + 8, end), crc32(bytes.subarray(at + 4, end)) === bytes.readUInt32BE(end)]); } return parts; };

test('a PNG with all of its pixels becomes one with the right checksums, and a sound one stays as it is', async () => {
  const wide = 40, high = 30, pixels = Buffer.from(Array.from({ length: high * (wide * 3 + 1) }, (_, i) => i % (wide * 3 + 1) ? i * i * 31 >> 3 & 255 : 0));
  const head = Buffer.concat([Buffer.from([0, 0, 0, wide, 0, 0, 0, high]), Buffer.from([8, 2, 0, 0, 0])]), packed = deflateSync(pixels), note = Buffer.from('Title\0A picture');
  const file = ({ data = packed, wrong = [], end = true } = {}) => Buffer.concat([signature, chunk('IHDR', head, wrong.includes('IHDR')), chunk('tEXt', note, wrong.includes('tEXt')), chunk('IDAT', data.subarray(0, 700), wrong.includes('IDAT')), chunk('IDAT', data.subarray(700)), ...end ? [chunk('IEND', Buffer.alloc(0), wrong.includes('IEND'))] : []]);
  const sum = Buffer.from(packed);
  sum[sum.length - 1] ^= 1;
  const sound = file();
  assert.equal(await mendedPNG(sound), sound);
  // Browsers and newer versions of Node say that something follows the pixels. Node 22.13 passes over it.
  const isStrict = await new Response(new Blob([packed, note]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer().then(() => false, () => true);
  for (const [about, bytes, names] of [
    ['a wrong checksum behind the pixels', file({ data: sum })], ['none', file({ data: packed.subarray(0, -4) })], ['half of it', file({ data: packed.subarray(0, -2) })],
    ...(isStrict ? [['further bytes', file({ data: Buffer.concat([packed, note]) })]] : []), ['no end mark', file({ end: false })], ['cut off in the last checksum', file({ end: false }).subarray(0, -2)],
    ['a wrong checksum of a part of the pixels', file({ wrong: ['IDAT'] })], ['of the header', file({ wrong: ['IHDR'] })], ['of the end mark', file({ wrong: ['IEND'] })], ['of a text', file({ wrong: ['tEXt'] }), 'IHDR IDAT IEND'],
  ]) {
    const parts = partsOf(Buffer.from(await mendedPNG(bytes)));
    assert.equal(parts.map(([name]) => name).join(' '), names ?? 'IHDR tEXt IDAT IEND', about);
    assert.ok(parts.every(([, , fits]) => fits), about);
    assert.deepEqual(parts[0][1], head, about);
    assert.ok(inflateSync(parts.find(([name]) => name === 'IDAT')[1]).equals(pixels), about); // It throws when the checksum is wrong.
  }
  // A picture with a wrong size in its header, and one that lacks pixels
  const taller = Buffer.from(head);
  taller[7] = high - 1;
  assert.equal(await mendedPNG(Buffer.concat([signature, chunk('IHDR', taller, true), chunk('IDAT', packed), chunk('IEND', Buffer.alloc(0))])), null);
  for (const data of [packed.subarray(0, -40), deflateSync(pixels.subarray(121))]) assert.equal(await mendedPNG(file({ data })), null);
});

test('what round corners cut off: outlines, areas and the ends of lines', () => {
  const round = { box: { x: 0, y: 0, w: 100, h: 100 }, radii: [[30, 30], [30, 30], [30, 30], [30, 30]] };
  const cut = (points, closed, look) => entersCorners(points, closed, round, look), rect = (...box) => rectPoints(...box);
  assert.equal(cut(rect(0, 0, 100, 100), true), true);
  assert.equal(cut(rect(0, 0, 100, 100, 30, 30), true), false, 'the same corners');
  assert.equal(cut(rect(0, 0, 100, 100, 25, 25), true), true);
  assert.equal(cut(rect(9, 9, 82, 82), true), false);
  assert.equal(cut(rect(8, 8, 84, 84), true), true);
  assert.equal(cut(rect(-50, -50, 200, 200), true), true, 'an area whose outline is far away');
  assert.equal(cut(rect(-50, -50, 200, 200), true, { fill: '' }), false);
  assert.equal(cut([...rect(-50, -50, 200, 200), ...rect(-20, -20, 140, 140).map((point, i) => ({ ...point, move: !i }))], true, { fill: 'evenodd' }), false, 'a hole');
  assert.equal(cut(rect(30, 0, 40, 100), true), false);
  assert.equal(cut([{ x: 0, y: 10 }, { x: 100, y: 10 }], false, { fill: '' }), true);
  assert.equal(cut([{ x: 30, y: 2 }, { x: 70, y: 2 }], false, { fill: '', reach: 1 }), false);
  assert.equal(cut([{ x: 11, y: 11 }, { x: 80, y: 80 }], false, { fill: '', reach: 1 }), false);
  assert.equal(cut([{ x: 11, y: 11 }, { x: 80, y: 80 }], false, { fill: '', reach: 1, tips: 6 }), true);
  // Compared with points: a circle around every place is cut off where a point of it lies behind an arc
  const behind = ({ x, y }) => { const [dx, dy] = [Math.max(0, 30 - x, x - 70), Math.max(0, 30 - y, y - 70)]; return Math.hypot(dx, dy) - 30; };
  for (let x = 4; x < 100; x += 8) for (let y = 4; y < 100; y += 8) {
    const most = Math.max(...Array.from({ length: 720 }, (_, i) => behind({ x: x + 4 * Math.cos(i * Math.PI / 360), y: y + 4 * Math.sin(i * Math.PI / 360) })));
    if (Math.abs(most) > .1 && x - 4 >= 0 && y - 4 >= 0) assert.equal(cut(rectPoints(x - 4, y - 4, 8, 8, 4, 4), true), most > 0, `${x} ${y}`);
  }
  assert.deepEqual(pathBox(roundedPoints({ x: 1, y: 2, w: 30, h: 20 }, [[5, 8], [0, 0], [30, 2], [0, 0]]), true), { x: 1, y: 2, w: 30, h: 20 });
  assert.equal(IDENTITY.length, 6);
});

test('rules about neighbors keep their weight and their conditions when elements are marked', () => {
  // A document that knows which selectors match which of its elements
  const asked = [], page = known => ({ querySelectorAll(selector) { asked.push(selector); if (/\bx\|/.test(selector)) throw new SyntaxError(selector); return known[selector] ?? []; } });
  const marked = (css, known = {}) => { const { css: text, marks } = markedRules(css, page(known), 'data-m'); return { text, marks: marks && Object.fromEntries(marks) }; };
  assert.deepEqual(marked('@media print{#a .b{fill:red}}'), { text: '@media print{#a .b{fill:red}}', marks: null });
  const { text, marks } = marked('@media print{#a:first-child .b,rect{fill:red;stroke:blue}}@font-face{font-family:x}', { '#a:first-child .b': ['one', 'two'] });
  assert.equal(text, '@media print{#a:first-child .b:where(:not(:root [data-m])),:where(:root) :where([data-m~="1"]):not(#_):not(._):not(._),rect{fill:red;stroke:blue}}\n@font-face{font-family:x}');
  assert.deepEqual(marks, { one: [1], two: [1] });
  for (const selector of ['#a:first-child .b', 'g > rect + path', 'g:has(#x) text', ':nth-child(2n of .q) ~ circle', '#a #b + #c.d:hover']) {
    const [own, other] = marked(`${selector}{fill:red}`, { [selector.replace(':hover', ':not(_)')]: ['one'], [selector.replace(':hover', '')]: ['one'] }).text.replace(/\{.*/, '').split(/,(?=:where\(:root)/);
    assert.equal(specificity(own), specificity(selector), selector);
    assert.equal(specificity(other), specificity(selector), selector);
    assert.equal(other.endsWith(':hover'), selector.endsWith(':hover'));
    // Limited to a part of a page, both weigh one class more.
    const css = limitedCSS(`${selector}{fill:red}`, 'kept').replace(/\{.*/, '');
    for (const one of [own, other]) assert.equal(specificity(limitedCSS(`${one}{fill:red}`, 'kept').replace(/\{.*/, '')), specificity(css), one);
  }
  assert.deepEqual([':where([a])', ':is([a],[b]) c', 'c[a="]"][b]'].map(specificity), [0, 101, 201]);
  // Rules in rules
  assert.equal(marked('g{fill:red;& #a{fill:blue;stroke:red}stroke:lime;@media print{rect+&{fill:none}}}').text, 'g{fill:red}\n:is(g) #a{fill:blue;stroke:red}\ng{stroke:lime}\n@media print{rect+:is(g):where(:not(:root [data-m])){fill:none}}');
  assert.equal(marked('x|a + b{fill:red}').text, 'x|a + b{fill:red}');
});

test('marking thousands of rules about neighbors takes time in proportion to them', () => {
  const css = count => Array.from({ length: count }, (_, i) => `@media print{#a${i}:first-child,g>rect:nth-child(${i}){fill:red}}`).join('\n');
  return assertEven(css, text => markedRules(text, { querySelectorAll: () => [] }, 'data-m'), 2000);
});
