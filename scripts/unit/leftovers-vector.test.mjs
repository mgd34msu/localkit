// What Vector Studio uses for opened files: the place that an outline takes, rules for a part of a page, ids of copies,
// characters that a file may have, and the encoding of SVG files.
import assert from 'node:assert/strict';
import test from 'node:test';
import { processorTime } from './processor-time.mjs';

const load = path => import(path).catch(() => ({}));
const { readPath, strokeBox } = await load('../../src/shared/svg-path.js');
const { idsOf, limitedCSS, reusedInClass, withOtherIds, withoutForbidden } = await load('../../src/shared/svg.js');
const { decodedSVG, svgText } = await load('../../src/shared/pictures.js');

const box = (d, width, options) => { const { points, closed } = readPath(d), found = strokeBox(points, closed, width, options); return found && [found.x, found.y, found.x + found.w, found.y + found.h].map(value => Math.round(value * 1000) / 1000); };

test('the box of an outline holds its width, its ends and its corners', () => {
  assert.deepEqual(box('M10 50H90', 20), [10, 40, 90, 60]);
  assert.deepEqual(box('M10 50H90', 20, { cap: 'round' }), [0, 40, 100, 60]);
  assert.deepEqual(box('M10 50H90', 20, { cap: 'square' }), [0, 40, 100, 60]);
  assert.deepEqual(box('M10 10H90V90H10Z', 20), [0, 0, 100, 100]);
  assert.deepEqual(box('M10 10H90V90H10Z', 20, { join: 'round' }), [0, 0, 100, 100]);
  // A corner of 60 degrees reaches as far as the line is wide. With a lower limit it is cut off.
  const corner = 'M0 0L86.602540378 50L0 100', reach = 86.6025;
  assert.ok(Math.abs(box(corner, 10)[2] - (reach + 10)) < .01);
  for (const options of [{ miter: 1.9 }, { join: 'bevel' }]) assert.ok(box(corner, 10, options)[2] < reach + 5.01, JSON.stringify(options));
  assert.ok(Math.abs(box(corner, 10, { join: 'round' })[2] - (reach + 5)) < .01);
  assert.deepEqual(box('M20 20L20 20', 10, { cap: 'round' }), [15, 15, 25, 25], 'a dot');
  assert.equal(box('M20 20L20 20', 10), null, 'a line without a length and without ends');
  assert.deepEqual(box('M10 50H90', 20, { cap: 'round', dashed: true }).slice(0, 1), [-10]);
  const curve = box('M0 0C0 40 100 40 100 0', 10);
  assert.ok(curve[3] >= 35 && curve[3] < 35.1, `the curve reaches 30 and its outline 35, not ${curve[3]}`);
});

test('rules are limited to a class and keep their weight to each other', () => {
  assert.equal(limitedCSS('rect{fill:red}', 'k'), '.k rect{fill:red}');
  assert.equal(limitedCSS('rect, #a > .b{fill:red}', 'k').replace(/\s+/g, ' '), '.k rect,.k #a > .b{fill:red}');
  assert.equal(limitedCSS('@media (min-width:1px){rect{fill:red}}', 'k'), '@media (min-width:1px){.k rect{fill:red}}');
  assert.equal(limitedCSS('@media (min-width:1px){@supports (fill:red){a,b{fill:red}}}', 'k'), '@media (min-width:1px){@supports (fill:red){.k a,.k b{fill:red}}}');
  assert.equal(limitedCSS(':root{--a:red}', 'k'), '.k.k>*{--a:red}');
  assert.equal(limitedCSS('svg:root > g{fill:red}', 'k'), '.k.k>svg > g{fill:red}');
  assert.equal(limitedCSS('rect:is(a,b){fill:red}', 'k'), '.k rect:is(a,b){fill:red}');
  for (const css of ['@keyframes a{from{fill:red}to{fill:blue}}', '@font-face{font-family:a;src:url(a)}', '@import "a";']) assert.equal(limitedCSS(css, 'k'), css, css);
  // The time grew with the product of the lengths of all states in a selector.
  const states = ':hover:focus:active:visited'.repeat(2) + ':enabled:checked', start = processorTime();
  assert.equal(limitedCSS(`a${states}{fill:red}`, 'k'), `.k a${states}{fill:red}`);
  assert.equal(limitedCSS(`svg${states}:root g{fill:red}`, 'k'), `.k.k>svg${states} g{fill:red}`);
  assert.ok(processorTime() - start < 1000);
});

test('limited rules also reach shapes that are reused, because the copy of a <use> has no groups around it', () => {
  const both = (selector) => limitedCSS(selector + '{fill:red}', 'k', [], 'r').replace('{fill:red}', '');
  assert.equal(both('rect.a > b'), '.k rect.a > b,.r rect.a > b,rect.r.a > b');
  assert.equal(both('#a .y'), '.k #a .y,.r #a .y,.r#a .y');
  assert.equal(both('*|rect:hover'), '.k *|rect:hover,.r *|rect:hover,*|rect.r:hover');
  assert.equal(both('*'), '.k *,.r *,*.r');
  assert.equal(both('[id="a"]'), '.k [id="a"],.r [id="a"],.r[id="a"]');
  assert.equal(both('a\\.b-ü x'), '.k a\\.b-ü x,.r a\\.b-ü x,a\\.b-ü.r x');
  assert.equal(both(':root'), '.k.k>*');
  assert.equal(both('g:not(:root)'), '.k g:not(.k>*),.r g:not(.k>*),g.r:not(.k>*)');
  assert.equal(limitedCSS('@media (min-width:1px){rect{fill:red}}', 'k', [], 'r'), '@media (min-width:1px){.k rect,.r rect,rect.r{fill:red}}');
  const markup = '<g id="a" class="b"><path id="c"/></g><rect id="d"/><use href="#a"/><use xlink:href="#c"/>';
  assert.equal(reusedInClass(markup, 'k'), '<g id="a" class="k b"><path class="k" id="c"/></g><rect id="d"/><use href="#a"/><use xlink:href="#c"/>');
  assert.equal(reusedInClass('<g id="a"><text>&lt;use href="#a"/&gt;</text></g>', 'k'), '<g id="a"><text>&lt;use href="#a"/&gt;</text></g>');
});

test('ids are found and changed in tags, and not in the text between them', () => {
  const markup = '<g id="a"><title>id="t" #a</title><rect id="b&amp;c" data-id="x"/><use href="#a" xlink:href="#b&amp;c" aria-labelledby="a z"/><set begin="a.click+1s;z.end" id="s"/></g>';
  assert.deepEqual(idsOf(markup), ['a', 'b&c', 's']);
  assert.equal(withOtherIds(markup, { a: 'a-2', 'b&c': 'n' }), '<g id="a-2"><title>id="t" #a</title><rect id="n" data-id="x"/><use href="#a-2" xlink:href="#n" aria-labelledby="a-2 z"/><set begin="a-2.click+1s;z.end" id="s"/></g>');
  assert.equal(withOtherIds(markup, {}), markup);
  assert.equal(withOtherIds('<a id="constructor" href="#toString"/>', {}), '<a id="constructor" href="#toString"/>');
});

test('characters that XML forbids go, and all others stay', () => {
  assert.equal(withoutForbidden('a\u0000\u0001\u0008\u000b\u000c\u001f\ufffe\uffffb'), 'ab');
  assert.equal(withoutForbidden('\ud800a\udc00'), 'a', 'half an emoji');
  const fine = 'a\t\n\r \u007f\u0085ü漢😀\ue000\ufffd';
  assert.equal(withoutForbidden(fine), fine);
});

test('an SVG file is read in the encoding that it names, and the text no longer names one', async () => {
  const text = '<text>Gü</text>', head = name => `<?xml version="1.0" encoding="${name}"?>`, plain = '<?xml version="1.0"?>';
  for (const name of ['ISO-8859-1', 'latin1', 'windows-1252']) assert.equal(decodedSVG(Buffer.from(head(name) + text, 'latin1')), plain + text, name);
  for (const name of ['UTF-8', 'unknown-1', 'UTF-16']) assert.equal(decodedSVG(Buffer.from(head(name) + text)), plain + text, name);
  assert.equal(decodedSVG(Buffer.from('\ufeff' + text, 'utf16le')), text);
  assert.equal(decodedSVG(Buffer.from('\ufeff' + text, 'utf16le').swap16()), text);
  assert.equal(decodedSVG(new Uint8Array()), '');
  assert.equal(await svgText(new Blob([Buffer.from(head('ISO-8859-1') + text, 'latin1')])), plain + text);
});
