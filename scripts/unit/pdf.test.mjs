import assert from 'node:assert/strict';
import test from 'node:test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { statedTexts } from '../../src/shared/pdf-erase.js';
import { checkEnd, isCutOff } from '../../src/shared/pdf-open.js';
import { openPdf } from '../../src/shared/pdf-pages.js';
import { hasLetters, pageStrings, readPage, usualLetters } from '../../src/shared/pdf-reading.js';
import { textPdf } from '../verification/pdf-samples.mjs';
import { scriptLines, scriptsText, stated, writtenPdf } from '../verification/pdf-script-samples.mjs';

async function read(bytes, look) {
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  try {
    const document = await task.promise, pages = [];
    let origin;
    for (let i = 1; i <= document.numPages; i++) pages.push(await (look || readPage)(await document.getPage(i), () => origin ??= openPdf(new Uint8Array(bytes))));
    return pages;
  } finally { await task.destroy(); }
}

test('text of a PDF: Arabic and Hebrew come in reading order, with what the file states for its signs', async () => {
  assert.deepEqual((await read(scriptsText()))[0].split('\n'), scriptLines);
});

test('text of a PDF: the stated text is found in the content, under a name and in a drawing', async () => {
  const parts = await statedTexts(await openPdf(new Uint8Array(scriptsText())), 0);
  assert.deepEqual(parts.map(({ text }) => text), ['(اختبار)', 'بالعالم', 'مرحبا', 'الآن', '日本語の本文', 'fleur']);
  for (const { tag, from, to, size } of parts) assert.ok(tag === 'Span' && to > from && size === 12);
});

test('text of a PDF: an outer part counts, an empty one hides its letters, and a hyphen that only joins a word stays', async () => {
  const page = (content) => read(textPdf([{ content }])).then(([text]) => text);
  assert.equal(await page(`BT /F 12 Tf 72 700 Td ${stated('outer')} ${stated('inner')} (abc) Tj EMC (def) Tj EMC ( end) Tj ET`), 'outer end');
  assert.equal(await page('BT /F 12 Tf 72 700 Td (seen) Tj /Span << /ActualText () >> BDC (hidden) Tj EMC ET'), 'seen');
  assert.equal(await page('BT /F 12 Tf 72 700 Td (exam) Tj /Span << /ActualText <FEFF00AD> >> BDC (-) Tj EMC 0 -14 Td (ple) Tj ET'), 'exam-\nple');
  assert.equal(await page('BT /F 12 Tf 72 700 Td /Span << /ActualText (a \\(b\\) \\\\) >> BDC (x) Tj EMC ET'), 'a (b) \\');
  assert.equal(await page('BT /F 12 Tf 72 700 Td (Plain) Tj /P << /MCID 0 >> BDC ( words) Tj EMC 0 -14 Td (next line) Tj ET'), 'Plain words\nnext line');
});

test('text of a PDF: without what the file states the page keeps the text of its letters', async () => {
  const [items] = await read(scriptsText(), (page) => page.getTextContent({ includeMarkedContent: true }).then((content) => content.items));
  assert.match(pageStrings(items), /שלום עולם 1\.5\.2024 עד 24\/12/);
  const [text] = await read(writtenPdf([[{ words: [{ shown: 'fine', says: 'other' }] }]]), (page) => readPage(page, async () => { throw new Error('Only pdf.js reads this file.'); }));
  assert.equal(text, 'fine');
});

test('text of a PDF: columns stay in the order of the file, and accents stay in their own line', () => {
  const item = (str, x, y, width, more) => ({ str, transform: [12, 0, 0, 12, x, y], width, hasEOL: false, ...more });
  // A table in the order of its cells: the letters of one Arabic word come from the left.
  assert.equal(pageStrings([item('Widget', 60, 700, 40), item('ت', 200, 700, 6), item('د', 206, 700, 6), item('و', 212, 700, 6), item('9.99', 300, 700, 20)]), 'Widget ودت 9.99');
  // The unseen sign between two Persian letters follows the letter that it is drawn on.
  assert.equal(pageStrings([item('و', 100, 700, 6), item('\u200c', 106.0001, 700, 3), item('ت', 106, 700, 6), item('ف', 112, 700, 6)]), 'فت\u200cو');
  // pdf.js breaks the line behind the first accent of the next one.
  assert.equal(pageStrings([item('ב', 100, 700, 6), item('א', 106, 700, 6), item('ِ', 103, 672, 0, { hasEOL: true }), item('د', 100, 676, 6), item('و', 106, 676, 6)]), 'אב\nودِ');
});

test('text of a PDF: radicals and joined forms become ordinary letters', () => {
  assert.equal(usualLetters('⽇⽂⾒⽤ ⻑⻘⻝⻢⻥ ﻣﺮﺣﺒﺎ ﻻ ﷲ Ä½²'), '日文見用 長青食马鱼 مرحبا لا الله Ä½²');
});

test('text of a PDF: letters that nobody can name keep a page from counting as blank', async () => {
  assert.deepEqual(await read(textPdf(['word', { content: '0 0 10 10 re f' }]), hasLetters), [true, false]);
});

test('a PDF without its end is known as such', () => {
  const whole = new Uint8Array(textPdf(['one'])), file = {}, cut = {};
  checkEnd(file, whole);
  checkEnd(cut, whole.slice(0, whole.length - 60));
  checkEnd(cut, new Uint8Array(3));
  assert.deepEqual([isCutOff(file), isCutOff(cut)], [false, true]);
});
