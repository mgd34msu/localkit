import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StandardFonts, PDFDocument, TextAlignment, layoutMultilineText } from 'pdf-lib';
import { characters } from '../../src/shared/words.js';
import { splitChapters } from '../../src/shared/epub.js';
import { splitFrontmatter } from '../../src/shared/frontmatter.js';
import { eraseText } from '../../src/shared/pdf-erase.js';
import { drawChangedFields, flattenForm, openPdf, pdfSource, assemblyNote, readerFont } from '../../src/shared/pdf-pages.js';
import { jpegEnds } from '../../src/shared/pdf-image.js';
import { htmlToMarkdown } from '../../src/shared/render.js';
import { blocksText, trimmed } from '../../src/shared/text-blocks.js';
import { texSources } from '../../src/shared/tex.js';
import { tools } from '../../src/tools/textkit.js';
import { tools as pdfTools } from '../../src/tools/pdf.js';
import { pdfFile, textPdf } from '../verification/pdf-samples.mjs';
import { readPdf, words } from '../verification/pdf-read.mjs';
import { processorTime } from './processor-time.mjs';

const seconds = async (work) => { const start = processorTime(); await work(); return (processorTime() - start) / 1000; };
const form = (field, more = {}, extra = '') => pdfFile({
  1: `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R] ${extra} /DR << /Font << /Helv 5 0 R >> >> >> >>`, 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 600 800] >>', 3: '<< /Type /Page /Parent 2 0 R /Resources << >> /Annots [6 0 R] >>',
  5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', 6: `<< /Type /Annot /Subtype /Widget /FT /Tx /T (n) /P 3 0 R /F 4 ${field} >>`, ...more,
});
const lorem = (count) => 'Please deliver the goods before noon and ring the bell twice. '.repeat(count);

test('letters are split without Intl.Segmenter too, and the app loads without it', async () => {
  const { execFileSync } = await import('node:child_process');
  const url = (file) => JSON.stringify(new URL(file, import.meta.url).href);
  execFileSync(process.execPath, ['--input-type=module', '-e', `delete Intl.Segmenter; await import(${url('../../src/shared/pdf-text.js')}); await import(${url('../../src/tools/pdf.js')});`], { stdio: 'pipe' });
  assert.equal(characters('ab').length, 2);
});

test('a field that holds the data of a barcode keeps its drawing, and is reported when the form was filled in', async () => {
  const code = '/Ff 4097 /V (SUM 1499) /Rect [20 60 200 120] /DA (/Helv 0 Tf 0 g) /PMD << /Symbology /PDF417 >>', bars = { 7: ['<< /Subtype /Form /BBox [0 0 180 60] >>', '0 0 9 9 re f'] };
  for (const extra of ['', '/NeedAppearances true']) {
    const document = await openPdf(form(`${code} /AP << /N 7 0 R >>`, bars, extra)), report = await flattenForm(document);
    assert.equal(report.lost, 0);
    assert.doesNotMatch(words(await document.save()), /1499/);
  }
  assert.equal((await flattenForm(await openPdf(form(code)))).lost, 1);
  const document = await openPdf(form(`${code} /AP << /N 7 0 R >>`, bars));
  assert.deepEqual(await drawChangedFields(document), {});
  document.getForm().getTextField('n').setText('SUM 2');
  const report = await drawChangedFields(document);
  assert.equal(report.barcodes, 1);
  assert.match(assemblyNote(report), /1 barcode in this form may still hold the data from before/);
});

test('long form texts are laid out as pdf-lib would, but without its long time', async () => {
  const font = await readerFont(await PDFDocument.create(), StandardFonts.Helvetica);
  for (const size of [0, 10]) for (const text of [lorem(12), lorem(6) + '\n\n' + lorem(3)]) {
    const document = await openPdf(form(`/Ff 4096 /V (${text}) /Rect [10 10 500 700] /DA (/Helv ${size} Tf 0 g)`));
    await flattenForm(document);
    const expected = layoutMultilineText(text, { alignment: TextAlignment.Left, fontSize: size, font, bounds: { x: 0, y: 0, width: 488, height: 688 } });
    assert.deepEqual(words(await document.save()).split(/\n+/).map((line) => line.trim()).filter(Boolean), expected.lines.map(({ text }) => text.trim()).filter(Boolean));
  }
  const document = await openPdf(form(`/Ff 4096 /V (${lorem(400)}) /Rect [10 10 500 700] /DA (/Helv 0 Tf 0 g)`));
  assert.ok(await seconds(() => flattenForm(document)) < 5);
});

test('a word that is wider than its box goes on in the next line', async () => {
  const document = await openPdf(form(`/Ff 4096 /V (See ${'x'.repeat(90)}END and more) /Rect [10 10 150 700] /DA (/Helv 10 Tf 0 g)`));
  await flattenForm(document);
  assert.match(words(await document.save()).replace(/\s/g, ''), /^Seex{90}ENDandmore$/);
  assert.ok(words(await document.save()).trim().split(/\n+/).length > 3);
});

test('replacing text on every page of a tagged file reads the file once', async () => {
  const tagged = (count) => {
    const objects = { 3: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' }, pages = [], tops = [], nums = [];
    let next = 10;
    for (let p = 0; p < count; p++) {
      const page = next++, content = next++, mine = [];
      let shown = '';
      for (let k = 0; k < 40; k++) { const id = next++; mine.push(id); objects[id] = `<< /Type /StructElem /S /P /P 5 0 R /Pg ${page} 0 R /K ${k} ${k ? '' : '/ActualText (Page line 1)'} >>`; shown += `/P << /MCID ${k} >> BDC BT /F1 8 Tf 40 ${780 - k * 7} Td (Page ${p + 1} line ${k + 1}) Tj ET EMC\n`; }
      pages.push(`${page} 0 R`); tops.push(...mine); nums.push(`${p} [${mine.map((id) => `${id} 0 R`).join(' ')}]`);
      objects[page] = `<< /Type /Page /Parent 2 0 R /Contents ${content} 0 R /StructParents ${p} >>`;
      objects[content] = ['<< >>', shown];
    }
    objects[1] = '<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 4 0 R /MarkInfo << /Marked true >> >>';
    objects[2] = `<< /Type /Pages /Count ${count} /Kids [${pages.join(' ')}] /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> >>`;
    objects[4] = `<< /Type /StructTreeRoot /K 5 0 R /ParentTree << /Nums [${nums.join(' ')}] >> >>`;
    objects[5] = `<< /Type /StructElem /S /Document /P 4 0 R /K [${tops.map((id) => `${id} 0 R`).join(' ')}] >>`;
    return pdfFile(objects);
  };
  const document = await openPdf(tagged(150)), source = await pdfSource(document);
  const spent = await seconds(async () => { for (let i = 0; i < 150; i++) assert.ok((await eraseText(source, i, { x: 30, y: 55, width: 200, height: 9 })).letters > 0); });
  assert.ok(spent < 6, `${spent} seconds`);
  const { text } = await readPdf(await document.save());
  assert.doesNotMatch(text, /ActualText/);
  assert.match(text, /Page 150 line 2/);
});

test('one page is not called pages', async () => {
  await assert.rejects(pdfTools['pdf-rotate'].run({ files: [new File([textPdf(['x'])], 'a.pdf')], pages: '2', rotation: '90' }, { progress() {} }), /This PDF has 1 page\./);
});

test('PDF tools need a reader password to protect a file', async () => {
  for (const id of ['pdf-protect', 'pdf-change-password']) await assert.rejects(pdfTools[id].run({ files: [new File([textPdf(['x'])], 'a.pdf')], owner: 'boss', newKey: '' }, { progress() {} }), /reader password/);
});

test('the indentation of a list does not depend on the lists before it', () => {
  const nested = { level: 1, marker: '-', text: 'indented' }, first = { level: 0, marker: 'Article 1.', text: 'first' };
  assert.equal(blocksText([nested]), '   - indented\n');
  assert.equal(blocksText([first, { text: 'between' }, nested]), 'Article 1. first\n\nbetween\n\n   - indented\n');
  assert.equal(blocksText([first, nested]), `Article 1. first\n${' '.repeat(11)}- indented\n`);
});

test('blanks are trimmed in a time that grows with the text only', async () => {
  assert.equal(trimmed('  a  \n b '), '  a  \n b '.replace(/[^\S\n]+(?=\n)|[^\S\n]+$/g, ''));
  assert.ok(await seconds(() => trimmed(`a${' '.repeat(200000)}b`)) < 1);
});

test('settings at the start of a Markdown text are not content', async () => {
  const text = '---\ntitle: X\nauthor: Y\n---\n\nIntro\n\n# One\n\nBody';
  assert.match(JSON.stringify(await splitFrontmatter(text)), /Intro/);
  assert.doesNotMatch(JSON.stringify(await splitChapters(text)), /author/);
  assert.match(JSON.stringify(await splitChapters('---\n\nA line and then text')), /A line/);
  // An empty line after the first --- makes it a rule, also when the text up to the next one looks like settings.
  for (const kept of ['---\n\nNote: bring your own cup\n\n---\n\n# Party\n', '---\r\n \r\nNote: a\r\n---\r\nBody']) assert.deepEqual(await splitFrontmatter(kept), [null, kept]);
  // Numbers of many digits stay whole.
  assert.equal(String((await splitFrontmatter('---\nid: 9007199254740993\n---\n'))[0].id), '9007199254740993');
});

test('links inside code get no backslashes', async () => {
  assert.equal(await htmlToMarkdown('<p>Call <code><a href="https://x.y/a_b">foo_bar</a></code> or <a href="https://x.y/">foo_bar_</a></p>'), 'Call [`foo_bar`](https://x.y/a_b) or [foo\\_bar\\_](https://x.y/)');
  assert.equal(await htmlToMarkdown('<code><b><a href="https://x.y/">a*b*</a></b></code>'), '[`a*b*`](https://x.y/)');
});

test('a JPEG that was cut off is told from a whole one', () => {
  const small = [0xff, 0xe1, 0, 8, 0xff, 0xd8, 0xff, 0xd9, 1, 2], scan = [0xff, 0xda, 0, 4, 1, 2, 7, 0xff, 0, 0xd9, 0xff, 0xd0, 8], start = [0xff, 0xd8, ...small, ...scan];
  assert.equal(jpegEnds(Uint8Array.from([...start, 0xff, 0xd9])), true);
  assert.equal(jpegEnds(Uint8Array.from([...start, 0xff, 0xff, 0xd9, 0, 0, 0])), true);
  for (let length = 2; length <= start.length; length++) assert.equal(jpegEnds(Uint8Array.from(start.slice(0, length))), false, String(length));
});

test('web addresses in plain text get no backslashes', async () => {
  assert.equal(await htmlToMarkdown('<p>see https://a.b/c_d_e and https://a.b/?q=x*y*z, a_b_c</p>'), 'see https://a.b/c_d_e and <https://a.b/?q=x*y*z>, a\\_b\\_c');
  assert.equal(await htmlToMarkdown('<p><a href="https://a.b/c_d">https://a.b/c_d_e_f</a></p>'), '[https://a.b/c\\_d\\_e\\_f](https://a.b/c_d)');
});

test('quoted-printable text is decoded with its character set', async () => {
  const decode = (input) => tools['quoted-printable-codec'].run({ input, mode: 'Decode' });
  assert.equal((await decode('soft= \nbreak=\r\nhere  \nend=')).text, 'softbreakhere\nend');
  const german = await decode('Gr=FC=DFe aus K=F6ln');
  assert.equal(german.text, 'Grüße aus Köln');
  assert.ok(german.note);
  const utf8 = await decode('Caf=C3=A9 =E2=82=AC');
  assert.deepEqual([utf8.text, utf8.note], ['Café €', undefined]);
});

test('LaTeX files in Latin-1 keep their letters', async () => {
  const file = (text) => new File([Buffer.from(text, 'latin1')], 'a.tex');
  const plain = file('\\documentclass{article}Gr\xfc\xdfe'), named = file('\\usepackage[latin1]{inputenc}Gr\xfc\xdfe');
  const read = async (list, engine) => { const { contents, note } = await texSources(list, engine); return [[...contents.values()].map((held) => typeof held === 'string' ? held : Buffer.from(held).toString('latin1')).join(), Boolean(note)]; };
  assert.deepEqual(await read([plain], 'pdfLaTeX'), ['\\documentclass{article}Grüße', true]);
  assert.deepEqual(await read([named], 'pdfLaTeX'), ['\\usepackage[latin1]{inputenc}Grüße', false]);
  // The encoding may be stated in any other file of the project. Notes and pictures state none.
  const other = (name, text) => new File([Buffer.from(text, 'latin1')], name), part = file('Gr\xfc\xdfe');
  const stated = async (...list) => !(await read([part, ...list], 'pdfLaTeX'))[1];
  for (const [name, text] of [['brief.sty', '\\RequirePackage[latin1]{inputenc}'], ['brief.cls', '\\PassOptionsToPackage{ansinew}{inputenc}'], ['kopf.inc', '\\usepackage[latin1]{inputenc,babel}'],
    ['a.sty', '\\RequirePackage[utf8,latin1]{inputenc}'], ['a.sty', '\\RequirePackage[\\brief@code]{inputenc}'], ['a.sty', '\\usepackage[latin1]{inputenx}'], ['a.sty', '\\inputencoding{latin1}']]) assert.equal(await stated(other(name, text)), true, text);
  for (const [name, text] of [['brief.sty', '\\RequirePackage[utf8]{inputenc}'], ['brief.sty', '% \\RequirePackage[latin1]{inputenc}'], ['a.sty', '\\RequirePackage[latin1,utf8]{inputenc}'], ['a.sty', '\\usepackage[utf8]{inputenc}\\usepackage[ngerman]{babel}'], ['a.png', '\0\\usepackage[latin1]{inputenc}']]) assert.equal(await stated(other(name, text)), false, text);
  assert.equal((await read([part, other('a.sty', '\\RequirePackage[latin1]{inputenc}')], 'XeLaTeX'))[1], true);
  assert.equal((await read([part, other('a.sty', '\\XeTeXinputencoding "latin1"')], 'XeLaTeX'))[1], false);
});
