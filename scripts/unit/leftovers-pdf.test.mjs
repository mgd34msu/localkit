// PDF files as pdf-lib reads and splits them, documents that are ZIP files, LaTeX files and settings blocks: leftovers of the review.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { frontmatterNote, splitFrontmatter } from '../../src/shared/frontmatter.js';
import { assemblePdf, openPdf, pdfSource } from '../../src/shared/pdf-pages.js';
import { svgText } from '../../src/shared/svg.js';
import { explainTeXError, missingNote, texSources } from '../../src/shared/tex.js';
import { openZip } from '../../src/shared/zip.js';
import { zipFile } from '../verification/file-samples.mjs';
import { numberedPages, pdfFile, textPdf } from '../verification/pdf-samples.mjs';

// One page whose contents give their length through object 6. `where` is the object that holds it.
const lengthPdf = (content, where) => pdfFile({
  1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 200 200] >>', 3: '<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F 5 0 R >> >> >>',
  4: `<< /Length 6 0 R >>\nstream\n${content}\nendstream`, 5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', ...where,
});
async function contentOf(bytes) {
  const document = await openPdf(bytes), saved = await PDFDocument.load(await document.save());
  const { context } = saved, held = (node, name) => context.lookup(node.get(PDFName.of(name)));
  const page = saved.getPage(0).node;
  return { content: Buffer.from(held(page, 'Contents').contents).toString('latin1'), font: String(held(held(held(page, 'Resources'), 'Font'), 'F')?.get(PDFName.of('BaseFont'))) };
}

test('the data of a PDF stream keeps its last byte and ends where the file says', async () => {
  const inStream = (length) => ({ 7: ['<< /Type /ObjStm /N 1 /First 4 >>', `6 0 ${length}`] });
  for (const content of ['0 g\r', '0 g\n', '0 g\r\n', '0 g', 'BT /F 9 Tf (a stream of water) Tj ET', 'BT /F 9 Tf (up endstream down) Tj ET']) {
    assert.deepEqual(await contentOf(lengthPdf(content, { 6: String(content.length) })), { content, font: '/Helvetica' }, JSON.stringify(content));
  }
  // The length can stand in an object that is unpacked later.
  for (const content of ['0 g\r', '0 g\n', '0 g']) assert.equal((await contentOf(lengthPdf(content, inStream(content.length)))).content, content, JSON.stringify(content));
  // A wrong length, one that is missing and one that is no number: the data ends before the next "endstream", as before.
  for (const where of [{ 6: '2' }, { 6: '999999999' }, {}, { 6: '(4)' }]) assert.equal((await contentOf(lengthPdf('0 g 1 1 1 RG', where))).content, '0 g 1 1 1 RG', JSON.stringify(where));
  // Of several versions of a number the last one counts. The first one still fits its own stream.
  const packed = deflateSync('0 0 1 rg').toString('latin1');
  assert.equal((await contentOf(Buffer.concat([lengthPdf('0 g\r', { 6: '4' }), lengthPdf(packed, { 6: String(packed.length) })]))).content, packed);
});

test('the parts of a split PDF share fonts and pictures, and look only at bookmarks that matter to them', async () => {
  const count = 300, bookmarks = Array.from({ length: count }, (_, i) => [`(Part ${i + 1})`, i + 1]);
  const pages = numberedPages(count).map((text) => ({ text, extra: '/Resources << /Font << /F 4 0 R >> /XObject << /Logo 6 0 R >> >>' }));
  const document = await openPdf(textPdf(pages, { bookmarks, more: { 6: ['<< /Type /XObject /Subtype /Image /Width 100 /Height 100 /ColorSpace /DeviceGray /BitsPerComponent 8 >>', 'x'.repeat(10000)] } }));
  const source = await pdfSource(document), picture = document.context.enumerateIndirectObjects().find(([, object]) => object instanceof PDFRawStream && object.contents.length === 10000)[1];
  const titles = [], first = source.bookmarks[0].dict.constructor.prototype, { get } = first;
  let reads = 0;
  first.get = function (...args) { reads++; return get.apply(this, args); };
  try {
    for (const index of [0, 150, count - 1]) {
      reads = 0;
      const { document: part, report } = await assemblePdf([{ document: source, index }], { part: true });
      assert.equal(report.bookmarks, count - 1);
      assert.ok(part.context.enumerateIndirectObjects().some(([, object]) => object.contents === picture.contents), 'the picture was copied');
      const outlines = part.catalog.lookup(PDFName.of('Outlines'));
      titles.push(outlines.lookup(PDFName.of('First')).lookup(PDFName.of('Title')).decodeText());
      if (index) assert.ok(reads < 2 * count, `${reads} entries were read for one page`);
    }
  } finally { first.get = get; }
  assert.deepEqual(titles, ['Part 1', 'Part 151', 'Part 300']);
});

test('bookmarks stay in order and under those above them', async () => {
  // A (page 3) > [B (page 1) > [C (page 2)], D (no page) ], E (page 9 of the web)
  const item = (title, rest) => `<< /Title (${title}) ${rest} >>`;
  const bytes = textPdf(numberedPages(4), { catalog: '/Outlines 10 0 R', more: {
    10: '<< /Type /Outlines /First 11 0 R /Last 15 0 R /Count 5 >>', 11: item('A', '/Parent 10 0 R /Dest [102 0 R /Fit] /First 12 0 R /Last 14 0 R /Count 3 /Next 15 0 R'), 12: item('B', '/Parent 11 0 R /Dest [100 0 R /Fit] /First 13 0 R /Last 13 0 R /Count 1 /Next 14 0 R'),
    13: item('C', '/Parent 12 0 R /Dest [101 0 R /Fit]'), 14: item('D', '/Parent 11 0 R /Prev 12 0 R'), 15: item('E', '/Parent 10 0 R /Prev 11 0 R /A << /S /URI /URI (https://example.com/) >>'),
  } });
  const source = await pdfSource(await openPdf(bytes));
  const shown = async (...pages) => {
    const { document, report } = await assemblePdf(pages.map((page) => ({ document: source, index: page - 1 })));
    const list = (dict) => { const found = []; for (let at = dict?.lookup(PDFName.of('First')); at; at = at.lookup(PDFName.of('Next'))) found.push(at.lookup(PDFName.of('Title')).decodeText() + (at.has(PDFName.of('First')) ? `(${list(at)})` : '')); return found.join(' '); };
    return `${list(document.catalog.lookup(PDFName.of('Outlines')))} -${report.bookmarks}`;
  };
  assert.equal(await shown(1, 2, 3, 4), 'A(B(C) D) E -0');
  assert.equal(await shown(2), 'A(B(C) D) E -0');
  assert.equal(await shown(1), 'A(B D) E -1');
  assert.equal(await shown(4), 'A(D) E -2');
  assert.equal(await shown(3, 3), 'A(D) E -2');
});

test('documents that are ZIP files inside say what is wrong with a file of another kind', async () => {
  const said = (bytes, options) => openZip(new File([bytes], 'book.epub'), options).then(() => '', ({ message }) => message);
  const kind = 'an EPUB file', pdf = textPdf(['Not a book']);
  assert.equal(await said(pdf, { kind }), '"book.epub" is not an EPUB file.');
  assert.equal(await said(pdf), '"book.epub" is not a ZIP archive.');
  assert.equal(await said('PK\x03\x04' + 'x'.repeat(100), { kind }), '"book.epub" is cut off: the list of its parts at its end is missing.');
  const old = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600)]);
  assert.match(await said(old, { kind }), /has a password or is in an older Office format/);
  assert.equal(await said(old), '"book.epub" is not a ZIP archive.');
  // A chart in such a document can be a ZIP archive of its own.
  const chart = Buffer.concat([old, zipFile([['Series1.txt', '1 3']])]);
  assert.equal(await said(chart), '');
  assert.match(await said(chart, { kind }), /has a password or is in an older Office format/);
});

test('a damaged place in a LaTeX file is called that', async () => {
  const note = async (...parts) => (await texSources([new File([Buffer.concat(parts.map((part) => Buffer.from(part)))], 'm.tex')], 'pdfLaTeX')).note;
  const words = 'Grüße Grüße größer ';
  assert.equal(await note(words, [0xff], ' ok'), 'm.tex has a place that is not UTF-8. It was read as \ufffd. Correct it in the file and save it as UTF-8.');
  assert.match(await note(words, [0xff], ' and ', [0xfe], ' ok'), /^m\.tex has 2 places that are not UTF-8\. They were/);
  assert.equal(await note(words), '');
  assert.equal(await note([0x47, 0x72, 0xfc, 0xdf, 0x65]), 'm.tex is not in UTF-8 and was read as Windows-1252.');
  const error = explainTeXError('! LaTeX Error: Unicode character \ufffd (U+FFFD)\n               not set up for use with LaTeX.\n');
  assert.match(error, /a character could not be read/);
  assert.doesNotMatch(error, /XeLaTeX|font/);
  const missing = (character, code) => `Missing character: There is no ${character} (U+${code}) in font x!\n`;
  assert.doesNotMatch(missingNote(missing('\ufffd', 'FFFD')), /font/);
  assert.match(missingNote(missing('\ufffd', 'FFFD') + missing('П', '041F')), /leaves out \ufffd.* a character that its font does not have: П\./);
});

test('a note between two lines of --- stays text, and settings with mistakes are named', async () => {
  for (const kept of ['---\nImportant: the meeting is on Friday.\nPlease come.\n---\nText', '---\nNote: a: b\nSee you there.\nBye\n---\nText']) {
    assert.deepEqual(await splitFrontmatter(kept), [null, kept]);
    assert.equal(await frontmatterNote(kept), '');
  }
  for (const [block, line] of [['title: My post: part 2', 2], ['title: a\nauthor: b\ndescription: A long story about\na dog and a cat', 5], ['title: a\ntitle: b', 3], ['title: a: b\ntags:\n- x\n- y', 2]]) {
    assert.deepEqual(await splitFrontmatter(`---\n${block}\n---\nText`), [{}, 'Text'], block);
    assert.match(await frontmatterNote(`---\n${block}\n---\nText`), new RegExp(`have a mistake on line ${line}\\. They were left out`), block);
  }
  for (const fine of ['---\ntitle: a\n---\nText', '# Text', '---\n---\nText']) assert.equal(await frontmatterNote(fine), '', fine);
  // Where a quotation mark or a bracket opens that nothing closes, not where the settings end.
  for (const [block, line] of [['title: "Unclosed\nauthor: me\ndate: 2024', 2], ['title: a\ntags: [a, b', 3], ['title: a\ntags: [a, b\nauthor: me\nx: 1', 3], ['a: "x\n  b"\nc: \'y\nd: 1', 4], ['x: 1\ntitle: *this*\ny: 2', 3]])
    for (const end of ['---', '...']) assert.match(await frontmatterNote(`---\n${block}\n${end}\nText`), new RegExp(`^The settings at the start of the text have a mistake on line ${line}\\. `), block);
});

test('an SVG file is read in the encoding it has, also when it names another one', async () => {
  const markup = (encoding) => `<?xml version="1.0"${encoding ? ` encoding="${encoding}"` : ''} standalone="yes"?><svg xmlns="http://www.w3.org/2000/svg"><title>Grüße</title></svg>`;
  const plain = markup('');
  for (const [name, bytes] of [['Latin-1', Buffer.from(markup('ISO-8859-1'), 'latin1')], ['Latin-1 without a name', Buffer.from(plain, 'latin1')], ['UTF-8', markup('UTF-8')], ['UTF-8 with an old name', markup('ISO-8859-1')],
    ['UTF-16', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(markup('UTF-16'), 'utf16le')])], ['UTF-8 with a mark', '\ufeff' + markup('utf-8')]]) assert.equal(await svgText(new File([bytes], 'a.svg')), plain, name);
});

test('the change to the worker of pdf.js fits the installed version', async () => {
  const { default: config } = await import('../../vite.config.js'), [plugin] = config.worker.plugins(), require = createRequire(import.meta.url);
  for (const name of ['pdf.worker.min.mjs', 'pdf.worker.mjs']) {
    const path = require.resolve('pdfjs-dist/legacy/build/' + name), { code } = plugin.transform(readFileSync(path, 'utf8'), path);
    assert.doesNotMatch(code, /Barcodes are not supported/);
    assert.match(code, /this\.data\.barcode = /);
  }
  // The development server must not pack the worker in advance, because that goes past the plugin.
  assert.ok(config.plugins.includes(plugin) && config.optimizeDeps.exclude.includes(readFileSync(new URL('../../src/shared/pdf-worker.js', import.meta.url), 'utf8').match(/import '(pdfjs-dist[^']+)'/)[1]));
  assert.throws(() => plugin.transform('export {}', '/node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'), /pdfBarcodes/);
  assert.equal(plugin.transform('export {}', '/src/main.js'), null);
});
