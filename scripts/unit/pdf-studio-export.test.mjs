// Text of PDF Studio: which font writes it, and where the text on every page goes.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument } from 'pdf-lib';
import { pageStamps, pageText, textParts, textWriter } from '../../src/shared/page-text.js';
import { inLiberation } from '../../src/shared/pdf-text.js';
import { words } from '../verification/pdf-read.mjs';

const packages = new URL('../../node_modules/', import.meta.url);
const load = (face, subset) => readFile(new URL(subset === 'liberation' ? `pdfjs-dist/standard_fonts/LiberationSans-${face === 'bold' ? 'Bold' : 'Regular'}.ttf` : `@fontsource/noto-sans/files/noto-sans-${subset}-${face === 'bold' ? 700 : 400}-normal.woff`, packages));

test('LK-396 the characters listed for Liberation Sans are those in both font files', async () => {
  const [regular, bold] = await Promise.all(['regular', 'bold'].map(async (face) => new Set(fontkit.create(await load(face, 'liberation')).characterSet)));
  for (let code = 32; code < 0x10000; code++) {
    if (code >= 0xe000 && code < 0xf900 || code === 0xffff) continue;
    assert.equal(inLiberation(code), regular.has(code) && bold.has(code), code.toString(16));
  }
});
test('LK-396 only characters without a bundled font become pictures', () => {
  const parts = (text) => { const { font, parts: list } = textParts(text); return [font, ...list.map(({ text: part, drawn }) => (drawn ? `[${part}]` : part))]; };
  assert.deepEqual(parts('\u0141\xf3d\u017a \u20ac'), ['sans', '\u0141\xf3d\u017a \u20ac']);
  assert.deepEqual(parts('\u041f\u043e\u0434\u043f\u0438\u0441\u044c'), ['sans', '\u041f\u043e\u0434\u043f\u0438\u0441\u044c']);
  assert.deepEqual(parts('Approved \u2713'), ['sans', 'Approved ', '[\u2713]']);
  assert.deepEqual(parts('\u65e5\u672c \u8a9e 5'), ['sans', '[\u65e5\u672c \u8a9e]', ' 5']);
  assert.deepEqual(parts('\u20b9500 M\xfcller'), ['noto', '\u20b9500 M\xfcller']);
  assert.deepEqual(parts('No 5 \u05e9\u05dc\u05d5\u05dd'), ['noto', 'No 5 \u05e9\u05dc\u05d5\u05dd']);
  assert.deepEqual(parts('\u0633\u0644\u0627\u0645 \u65e5\u672c'), ['noto', '\u0633\u0644\u0627\u0645 ', '[\u65e5\u672c]']);
  assert.deepEqual(parts('ok \xa9\ufe0f'), ['sans', 'ok ', '[\xa9\ufe0f]']);
  assert.equal(pageText('a\tb\u00adc\n d\u200be'), 'a bc  de');
});
test('LK-396 text in several scripts is in the file and can be read back', async () => {
  const document = await PDFDocument.create(), page = document.addPage([400, 200]);
  const write = await textWriter(document, { load });
  for (const [i, text] of ['\u0141\xf3d\u017a', '\u041f\u043e\u0434\u043f\u0438\u0441\u044c', '\u20b9500 \u0110\u1eb7ng'].entries()) await write(page, text, { x: 20, y: 150 - i * 40, size: 20, color: '#102030' });
  assert.equal(write.note(), '');
  const found = words(await document.save()).normalize('NFC');
  for (const text of ['\u0141\xf3d\u017a', '\u041f\u043e\u0434\u043f\u0438\u0441\u044c', '\u20b9500 \u0110\u1eb7ng']) assert.ok(found.includes(text), found);
});

const usual = { watermark: '', header: '', footer: '', size: 10, align: 'left', numbers: false, format: 'plain', place: 'br', number: 1, last: 1, markSize: 14, markColor: '#9aa0a6', markOpacity: 0.32 };
const measured = (text, { size, bold }) => text.length * (bold ? 0.7 : 0.5) * size;
test('LK-083 a watermark is centred and its corners stay on the page', () => {
  for (const [width, height] of [[612, 792], [842, 595], [200, 900]]) for (const watermark of ['DRAFT', 'CONFIDENTIAL', 'NOT TO BE PUBLISHED BEFORE FRIDAY']) for (const markSize of [2, 14, 60]) {
    const [{ x, y, size, angle }] = pageStamps({ width, height }, { ...usual, watermark, markSize }, measured);
    assert.equal(angle, 45);
    const long = measured(watermark, { size, bold: true }), turn = Math.SQRT1_2;
    // From 0.21 below the line to the top of the capitals
    const corners = [[0, -0.21], [0, 0.73], [long / size, -0.21], [long / size, 0.73]].map(([along, up]) => [x + (along - up) * size * turn, y + (along + up) * size * turn]);
    for (const [left, bottom] of corners) assert.ok(left > 0 && left < width && bottom > 0 && bottom < height, `${watermark} at ${markSize} on ${width} x ${height}: ${left}, ${bottom}`);
    const middle = [x + (long / 2 - 0.365 * size) * turn, y + (long / 2 + 0.365 * size) * turn];
    assert.ok(Math.abs(middle[0] - width / 2) < 0.01 && Math.abs(middle[1] - height / 2) < 0.01);
  }
  // One that fits keeps the chosen size.
  assert.equal(pageStamps({ width: 612, height: 792 }, { ...usual, watermark: 'DRAFT' }, measured)[0].size, 612 * 0.14);
});
test('LK-799 LK-801 page numbers, and lines that are wider than the page', () => {
  const label = (values) => pageStamps({ width: 612, height: 792 }, { ...usual, numbers: true, ...values }, measured)[0];
  assert.deepEqual([label({ format: 'of', number: 0, last: 2 }).text, label({ format: 'page', number: 0 }).text, label({ number: 7 }).text], ['0 of 2', 'Page 0', '7']);
  assert.deepEqual([[label({ place: 'bl' }).x, label({ place: 'bl' }).y], [label({ place: 'br' }).x, label({ place: 'tr' }).y], label({ place: 'bc' }).x], [[36, 24], [612 - 36 - 5, 764], 303.5]);
  const [header] = pageStamps({ width: 612, height: 792 }, { ...usual, header: 'x'.repeat(200) }, measured);
  assert.deepEqual([header.x, header.size], [36, 5.4]);
});
