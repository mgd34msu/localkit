// Page numbers next to a header or footer, fonts for a PDF, word counts and the reading time.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { pageStamps, textWriter } from '../../src/shared/page-text.js';
import { pdfText } from '../../src/shared/pdf-text.js';
import { blocksWords } from '../../src/shared/text-blocks.js';
import { countWords, readingMinutes } from '../../src/shared/words.js';

const packages = new URL('../../node_modules/', import.meta.url);
const load = (face, subset) => readFile(new URL(subset === 'liberation' ? `pdfjs-dist/standard_fonts/LiberationSans-${face === 'bold' ? 'Bold' : 'Regular'}.ttf`
  : face === 'mono' ? `@fontsource-variable/jetbrains-mono/files/jetbrains-mono-${subset}-wght-normal.woff2` : `@fontsource/noto-sans/files/noto-sans-${subset}-${face === 'bold' ? 700 : 400}-normal.woff`, packages));
const usual = { watermark: '', header: '', footer: '', size: 10, align: 'left', numbers: true, format: 'page', place: 'br', number: 1, last: 1, markSize: 14, markColor: '#9aa0a6', markOpacity: 0.32 };
const measured = (text, { size }) => text.length * 0.5 * size;

test('a page number never covers the header or the footer', () => {
  for (const [width, height] of [[612, 792], [200, 300]]) for (const size of [6, 10, 36]) for (const words of ['Head', 'A header that is wide '.repeat(4)])
    for (const align of ['left', 'center', 'right']) for (const place of ['br', 'bc', 'tr', 'bl']) {
      const stamps = pageStamps({ width, height }, { ...usual, header: words, footer: words, size, align, place }, measured), label = stamps.at(-1);
      for (const other of stamps.slice(0, -1)) {
        const apart = label.x >= other.x + measured(other.text, other) || label.x + measured(label.text, label) <= other.x || Math.abs(label.y - other.y) >= size;
        assert.ok(apart, `${place} on "${words}" ${align} at ${size} on ${width} x ${height}`);
      }
      assert.ok(label.y > 0 && label.y + size * 0.73 < height);
    }
});
test('a page number with enough room stays on the line of the header or footer', () => {
  const y = (values) => pageStamps({ width: 612, height: 792 }, { ...usual, ...values }, measured).at(-1).y;
  assert.deepEqual([y({}), y({ footer: 'Left' }), y({ place: 'tr' }), y({ place: 'tr', header: 'Left' })], [24, 24, 764, 764]);
  assert.deepEqual([y({ footer: 'Right', align: 'right' }), y({ place: 'tr', header: 'Right', align: 'right' })], [38, 750]);
});
test('all fonts for a PDF are asked for before the first one has arrived, each once', async () => {
  const asked = [];
  let most = 0, now = 0;
  const slow = async (face, subset) => { asked.push(face + ' ' + subset); most = Math.max(most, ++now); await new Promise((resolve) => setTimeout(resolve, 100)); now--; return load(face, subset); };
  const type = await pdfText(await PDFDocument.create(), { regular: ['Łódź Москва'], bold: ['Đặng देव'], mono: ['Αθήνα'], load: slow });
  assert.equal(new Set(asked).size, asked.length);
  assert.equal(most, asked.length, asked.join());
  assert.ok(asked.length >= 6, asked.join());
  assert.deepEqual(type.missing, []);
  asked.length = most = 0;
  await textWriter(await PDFDocument.create(), { plain: ['Head', '₹ देव'], bold: ['DRAFT', ''], load: slow });
  assert.ok(most === asked.length && most >= 3, `${most} of ${asked}`);
});
test('a font that cannot be loaded is reported', async () => {
  await assert.rejects(pdfText(await PDFDocument.create(), { regular: ['a'], load: async () => { throw new Error('no font'); } }), /no font/);
});
test('ODT and RTF files count words like the word counter', () => {
  const texts = ['one – two', '今日は天気です', '- three -'];
  assert.equal(blocksWords([{ text: texts[0] }, { rows: [[{ text: texts[1] }, { text: texts[2] }]] }]), texts.reduce((sum, text) => sum + countWords(text), 0));
});
test('the reading time is rounded up at 230 words a minute', () => assert.deepEqual([0, 1, 230, 231, 2300].map(readingMinutes), [0, 1, 1, 2, 10]));
