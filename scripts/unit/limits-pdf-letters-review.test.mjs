// Hebrew, Arabic and other letters in PDFs: long paragraphs, gaps in fixed-width lines, files that state a direction, previews.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { PDFDocument, rgb } from 'pdf-lib';
import { isRight, paragraph, runs } from '../../src/shared/bidi.js';
import { readOdt } from '../../src/shared/odt.js';
import { pageStrings } from '../../src/shared/pdf-reading.js';
import { beyond, clusters, pdfText } from '../../src/shared/pdf-text.js';
import { readRtf } from '../../src/shared/rtf.js';
import { blocksForPDF, blocksMarkup, blocksText } from '../../src/shared/text-blocks.js';
import { textStyles } from '../../src/shared/text-styles.js';
import { prepareWordText } from '../../src/shared/word-lists.js';
import { render } from '../verification/pdf-read.mjs';
import { processorTime } from './processor-time.mjs';

const { DOMParser } = createRequire(createRequire(import.meta.url).resolve('mammoth'))('@xmldom/xmldom');
const packages = new URL('../../node_modules/', import.meta.url), color = rgb(0, 0, 0);
const load = (face, subset) => readFile(new URL(subset === 'liberation' ? `pdfjs-dist/standard_fonts/LiberationSans-${face === 'bold' ? 'Bold' : 'Regular'}.ttf`
  : face === 'mono' ? `@fontsource-variable/jetbrains-mono/files/jetbrains-mono-${subset}-wght-normal.woff2`
  : `@fontsource/noto-sans${/hebrew|arabic/.test(subset) ? '-' + subset : ''}/files/noto-sans${/hebrew|arabic/.test(subset) ? '-' + subset : ''}-${subset}-${face === 'bold' ? 700 : 400}-normal.woff`, packages));

test('a long paragraph with numbers or direction marks is broken into lines in even time', () => {
  for (const source of ['א ' + '12 345 '.repeat(15000), '\u202bאבג\u202c ' + 'abc שלום '.repeat(11000)]) {
    const words = source.split(' '), lines = Array.from({ length: Math.ceil(words.length / 20) }, (_, i) => words.slice(i * 20, i * 20 + 20).join(' '));
    const started = processorTime();
    assert.equal(isRight(source), true);
    const result = lines.map(paragraph(source)), used = processorTime() - started;
    assert.ok(used < 2000, `${used} ms`);
    // Every line still knows that its paragraph begins at the right.
    assert.ok(result.filter((line) => line.trim()).every(isRight));
  }
});

test('the first letter outside of isolated parts decides where a line begins', () => {
  for (const [line, right] of [['12 (שלום) a', true], ['a שלום', false], ['\u2067שלום\u2069 a', false], ['\u2068a\u2069 שלום', true], ['\u2067שלום', false], ['\u2069 שלום', true], ['1\nשלום', false], ['𞤀', true], ['😀 שלום', true], ['12', false]]) assert.equal(isRight(line), right, JSON.stringify(line));
  // A line knows what stood before and after it, and which embedded parts were still open.
  const source = '\u202bשלום abc\u202c def 12', marked = paragraph(source), first = marked('\u202bשלום abc\u202c'), second = marked('def 12');
  assert.equal(isRight(first) && isRight(second), true);
  assert.deepEqual(runs(second).filter(({ right }) => !right).map(({ from, to }) => second.slice(from, to).replace(/\p{Cf}/gu, '')), ['def 12']);
});

test('a fixed-width line from the right begins at the edge, also as the first text of a page', async () => {
  const document = await PDFDocument.create(), page = document.addPage([612, 200]), text = 'العربية: السعر';
  const { mono } = await pdfText(document, { mono: [text], load });
  for (const y of [150, 100]) mono.draw(page, text, { x: 40, y, size: 20, color, room: 500 });
  const { width, pixels } = render(await document.save());
  const last = (top) => { let found = -1; for (let y = top; y < top + 45; y++) for (let x = 0; x < width; x++) if (pixels[(y * width + x) * 3] < 160) found = Math.max(found, x); return found; };
  assert.ok(Math.abs(last(25) - last(75)) <= 1, `${last(25)} and ${last(75)}`);
});

test('vowel signs stay with their letter, and full-width letters are ordinary ones', () => {
  assert.deepEqual([...clusters('မြန်မာ')], ['မြ', 'န်', 'မာ']);
  assert.deepEqual([...clusters('שָׁל👨‍👩‍👧')], ['שָׁ', 'ל', '👨‍👩‍👧']);
  assert.equal(beyond.test('ＡＢ！'), false);
  assert.equal(beyond.test('ไ'), true);
});

test('letters beyond U+FFFF that are read from the right come out in order', () => {
  const item = (str) => ({ str, dir: 'ltr', width: 50, transform: [10, 0, 0, 10, 0, 0], hasEOL: false });
  assert.equal(pageStrings([item('𞤥𞤢𞤤𞤣𞤀')]), '𞤀𞤣𞤤𞤢𞤥');
});

const parse = (source) => new DOMParser().parseFromString(source, 'text/xml');
const spaces = 'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"';
const odt = (body) => parse(`<office:document-content ${spaces}><office:automatic-styles>
  <style:style style:name="Base" style:family="paragraph"><style:paragraph-properties style:writing-mode="rl-tb"/></style:style><style:style style:name="P1" style:family="paragraph" style:parent-style-name="Base"/>
  <style:style style:name="T1" style:family="table"><style:table-properties style:writing-mode="rl-tb"/></style:style>
  </office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`);
const cell = (text, name = '') => `<table:table-cell><text:p${name && ` text:style-name="${name}"`}>${text}</text:p></table:table-cell>`;
test('ODT: paragraphs, tables and cells that the file reads from the right keep that direction', () => {
  const { blocks } = readOdt(odt(`<text:p text:style-name="P1">LocalKit הוא</text:p><text:p>LocalKit הוא</text:p><text:p text:style-name="P1">English</text:p>
    <table:table table:style-name="T1"><table:table-row>${cell('ID')}${cell('PDF הוא', 'P1')}</table:table-row></table:table>`));
  assert.deepEqual(blocks.map(({ direction }) => direction), ['rtl', undefined, undefined, 'rtl']);
  const [first, second, , table] = blocksForPDF(blocks);
  assert.equal(first.direction, 'rtl');
  assert.equal('direction' in second, false);
  assert.equal(table.direction, 'rtl');
  assert.equal(isRight(table.headers[1].text), true);
  const html = blocksMarkup(blocks);
  assert.match(html, /<p dir="rtl"[^>]*>LocalKit/);
  assert.match(html, /<table dir="rtl"><tbody><tr><td dir="auto">ID<\/td><td dir="rtl">PDF/);
  assert.doesNotMatch(blocksText(blocks), /\p{Cf}/u);
});

test('the preview of a table has its first column where the PDF has it', () => {
  const table = (...rows) => blocksMarkup([{ rows: rows.map((cells) => cells.map((text) => ({ text, span: 1 }))) }]);
  // dir="auto" on the table would pass over the cells, which have a dir of their own.
  assert.equal(table(['שם', 'מחיר'], ['PDF', '-5%']), '<table dir="rtl"><tbody><tr><td dir="auto">שם</td><td dir="auto">מחיר</td></tr><tr><td dir="auto">PDF</td><td dir="ltr" style="text-align:right">-5%</td></tr></tbody></table>');
  assert.equal(table(['Name', 'שם'], ['a', '1']), '<table><tbody><tr><td>Name</td><td dir="auto">שם</td></tr><tr><td>a</td><td>1</td></tr></tbody></table>');
});

test('RTF: paragraphs and table rows from the right keep that direction', () => {
  const he = "\\u1513?\\u1500?", read = (source, marks) => readRtf(Buffer.from(`{\\rtf1\\ansi ${source}}`, 'latin1'), marks).blocks;
  assert.deepEqual(read(`\\pard\\rtlpar PDF ${he}\\par\\pard PDF ${he}\\par\\pard\\rtlpar PDF\\par`).map(({ direction }) => direction), ['rtl', undefined, undefined]);
  const row = `\\trowd\\rtlrow\\cellx1000\\cellx2000\\pard\\intbl ID\\cell\\pard\\intbl\\rtlpar PDF ${he}\\cell\\row`;
  const [table] = read(row, textStyles());
  assert.equal(table.direction, 'rtl');
  assert.equal(isRight(table.rows[0][1].text), true);
  assert.doesNotMatch(read(row)[0].rows[0][1].text, /\p{Cf}/u);
});

test('Word: a paragraph or table from the right that begins with a Latin word is marked for the PDF', () => {
  const space = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', part = (name, content) => parse(`<w:${name} ${space}>${content}</w:${name}>`).documentElement;
  const p = (text, properties = '') => `<w:p>${properties && `<w:pPr>${properties}</w:pPr>`}<w:r><w:t>${text}</w:t></w:r></w:p>`;
  const styles = part('styles', '<w:style w:type="paragraph" w:styleId="Right"><w:pPr><w:bidi/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Sub"><w:basedOn w:val="Right"/></w:style>');
  const texts = (content) => {
    const root = part('body', content);
    prepareWordText(root, styles, { hidden: 0, equations: 0, comments: 0, deleted: 0, charts: 0, diagrams: 0, drawings: 0 });
    return Array.from(root.getElementsByTagName('w:p')).map((node) => node.textContent);
  };
  assert.deepEqual(texts(p('PDF הוא', '<w:bidi/>') + p('PDF הוא', '<w:pStyle w:val="Sub"/>') + p('PDF הוא') + p('PDF הוא', '<w:pStyle w:val="Sub"/><w:bidi w:val="0"/>') + p('PDF', '<w:bidi/>') + p('הוא', '<w:bidi/>')),
    ['\u200fPDF הוא', '\u200fPDF הוא', 'PDF הוא', 'PDF הוא', 'PDF', 'הוא']);
  const table = (properties) => `<w:tbl><w:tblPr>${properties}</w:tblPr><w:tr><w:tc>${p('ID')}</w:tc><w:tc>${p('שם')}</w:tc></w:tr></w:tbl>`;
  assert.deepEqual(texts(table('<w:bidiVisual/>') + table('')), ['\u200fID', 'שם', 'ID', 'שם']);
});

test('the names of a chart load and are split in a browser without Intl.Segmenter', async () => {
  const { Segmenter } = Intl;
  try {
    delete Intl.Segmenter;
    const { fittingText } = await import('../../src/shared/chart-names.js?without');
    assert.equal(fittingText({ measureText: (text) => ({ width: text.length }) }, 'Zoe\u0301 and others', 5), 'Zoe\u0301…');
  } finally { Intl.Segmenter = Segmenter; }
});
