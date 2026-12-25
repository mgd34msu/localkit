// Formatting, links and left-out parts in the PDFs made from Markdown, HTML and Word, and the calculators with a zero.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';

function poppler(program, bytes, ...options) {
  const folder = mkdtempSync(join(tmpdir(), 'localkit-pdf-'));
  try {
    writeFileSync(join(folder, 'a.pdf'), bytes);
    return execFileSync(program, [...options, join(folder, 'a.pdf'), ...(program === 'pdftotext' ? ['-'] : [])], { maxBuffer: 1e8 });
  } finally { rmSync(folder, { recursive: true, force: true }); }
}
const squeeze = (text) => text.toString().replace(/\s+/g, ' ').trim();
const pdfOf = (result) => { assert.equal(result.files.length, 1, result.error); return result.files[0].bytes; };
const wordsOf = (bytes) => squeeze(poppler('pdftotext', bytes));
// Every word with its place in points.
const placed = (bytes) => [...poppler('pdftotext', bytes, '-bbox').toString().matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g)]
  .map(([, left, top, right, bottom, word]) => ({ word, left: +left, top: +top, right: +right, bottom: +bottom }));
// Whether a line runs through the whole word.
function isStruck(bytes, wanted) {
  const { left, right, top, bottom } = placed(bytes).find(({ word }) => word === wanted), scale = 4;
  const image = poppler('pdftoppm', bytes, '-f', '1', '-l', '1', '-r', String(72 * scale), '-gray'), [head, width] = image.subarray(0, 40).toString('latin1').match(/^P5\s(\d+)\s\d+\s\d+\s/);
  const pixels = image.subarray(head.length), middle = (top + bottom) / 2, reach = (bottom - top) / 5;
  for (let y = Math.round((middle - reach) * scale); y < (middle + reach) * scale; y++) {
    let dark = true;
    for (let x = Math.ceil(left * scale) + 1; dark && x < Math.floor(right * scale) - 1; x++) dark = pixels[y * Number(width) + x] < 190;
    if (dark) return true;
  }
  return false;
}
async function linksOf(bytes) {
  const pdf = await PDFDocument.load(bytes), out = [];
  for (const page of pdf.getPages()) {
    for (const ref of page.node.Annots()?.asArray() || []) {
      const note = pdf.context.lookup(ref), dest = note.lookup(PDFName.of('Dest'));
      out.push(dest ? pdf.getPages().findIndex((other) => other.ref === dest.get(0)) + 1 : note.lookup(PDFName.of('A'), PDFDict).lookup(PDFName.of('URI')).decodeText());
    }
  }
  return out;
}

const main = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', packaged = 'http://schemas.openxmlformats.org/package/2006/';
const names = `xmlns:w="${main}" xmlns:r="${office}" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"`;
const run = (text, format = '') => `<w:r><w:rPr>${format}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
async function wordFile(name, body) {
  const parts = [['document', 'document.main', `<w:document ${names}><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="h1"/><w:headerReference w:type="first" r:id="h2"/><w:footerReference w:type="default" r:id="f1"/></w:sectPr></w:body></w:document>`],
    ['header1', 'header', `<w:hdr ${names}><w:p>${run('HEADERWORD')}</w:p></w:hdr>`], ['header2', 'header', `<w:hdr ${names}><w:p>${run('NOTUSED')}</w:p></w:hdr>`],
    // The number of the page, which the PDF has as well.
    ['footer1', 'footer', `<w:ftr ${names}><w:p><w:fldSimple w:instr=" PAGE ">${run('1')}</w:fldSimple></w:p></w:ftr>`]];
  const files = {
    '[Content_Types].xml': `<Types xmlns="${packaged}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>${parts.map(([part, type]) => `<Override PartName="/word/${part}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `<Relationships xmlns="${packaged}relationships"><Relationship Id="r1" Type="${office}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `<Relationships xmlns="${packaged}relationships">${[['h1', 'header', 'header1.xml'], ['h2', 'header', 'header2.xml'], ['f1', 'footer', 'footer1.xml']].map(([id, type, target]) => `<Relationship Id="${id}" Type="${office}/${type}" Target="${target}"/>`).join('')}<Relationship Id="l1" Type="${office}/hyperlink" Target="https://example.com/shop" TargetMode="External"/></Relationships>`,
    ...Object.fromEntries(parts.map(([part, , content]) => [`word/${part}.xml`, content])),
  };
  const writer = new ZipWriter(new Uint8ArrayWriter());
  for (const [path, content] of Object.entries(files)) await writer.add(path, new TextReader('<?xml version="1.0" encoding="UTF-8"?>' + content), { useWebWorkers: false });
  return { name, mimeType: '', buffer: Buffer.from(await writer.close()) };
}

export const checks = [
  {
    tool: 'markdown-to-pdf',
    name: 'rest-48 005 struck, raised and bold text and links are kept in a PDF from Markdown',
    async run({ open }) {
      const session = await open();
      const input = 'The price is ~~100~~ 80 Euro. Text with **bold**, *it*, `code`, [Link](https://example.com). E=mc<sup>2</sup> [below](#more), [file](other.md).\n\n| Item | Price |\n| --- | --- |\n| [Desk](https://example.com/desk) | ~~77~~ 66 |\n\n```\nlong code\n```\n\n' + 'Filler.\n\n'.repeat(35) + '## More';
      const result = await session.runTool('markdown-to-pdf', { input }), bytes = pdfOf(result), words = placed(bytes);
      assert.match(wordsOf(bytes), /^The price is 100 80 Euro\. Text with bold, it, code, Link\. E=mc2 below, file\./);
      assert.deepEqual(['100', '80', '77', '66'].map((word) => isStruck(bytes, word)), [true, false, true, false]);
      assert.deepEqual(await linksOf(bytes), ['https://example.com/', 2, 'https://example.com/desk']);
      const raised = words.find(({ word }) => word === 'E=mc2' || word === '2'), line = words.find(({ word }) => word === 'Link.');
      assert.ok(raised.top < line.top + 1, JSON.stringify([raised, line]));
      assert.match(poppler('pdffonts', bytes).toString(), /Bold[^]*JetBrainsMono|JetBrainsMono[^]*Bold/);
      assert.match(result.content, /1 link to another file is ordinary text in the PDF/);
    },
  },
  {
    tool: 'html-to-pdf',
    name: 'rest-48 005 styles inside elements reach the PDF from HTML, and plain text stays where it was',
    async run({ open }) {
      const session = await open();
      const html = (price, link) => `<h2>Offer</h2><p>${price} 80 Euro and x2 and ${link}.</p><ul><li>one ${price} two</li></ul><pre>a\t${price}\nbbb\tc</pre>`;
      const plain = pdfOf(await session.runTool('html-to-pdf', { input: html('100', 'Link') }));
      const styled = pdfOf(await session.runTool('html-to-pdf', { input: html('<span style="text-decoration: line-through">100</span>', '<a href="//example.com/a">Link</a>') }));
      assert.deepEqual(placed(styled), placed(plain));
      assert.deepEqual([isStruck(plain, '100'), isStruck(styled, '100')], [false, true]);
      assert.deepEqual(await linksOf(styled), ['https://example.com/a']);
    },
  },
  {
    tool: 'docx-to-pdf',
    name: 'rest-48 001 002 hidden text is not in the PDF from Word, and the note names what is left out',
    async run({ open }) {
      const session = await open();
      const equation = '<m:oMath><m:r><m:t>alpha</m:t></m:r></m:oMath>', chart = '<w:r><w:drawing><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></w:drawing></w:r>';
      const file = await wordFile('offer.docx', `<w:p>${run('Visible start ')}${run('SECRETREMARK ', '<w:vanish/>')}${run('visible end. ')}${run('100', '<w:strike/>')}${run(' 80')}</w:p><w:p>${equation}</w:p><w:p>${chart}</w:p><w:p><w:hyperlink r:id="l1">${run('Our shop')}</w:hyperlink></w:p>`);
      const result = await session.runTool('docx-to-pdf', { files: file }), bytes = pdfOf(result);
      assert.equal(wordsOf(bytes), 'Visible start visible end. 100 80 Our shop 1');
      assert.match(result.content, /Left out: 1 header, 1 equation, 1 chart, hidden text\./);
      assert.deepEqual([isStruck(bytes, '100'), isStruck(bytes, '80')], [true, false]);
      assert.deepEqual(await linksOf(bytes), ['https://example.com/shop']);
    },
  },
  {
    tool: 'docx-to-pdf',
    name: 'rest-48 011 an old Word file that holds a ZIP archive inside is named as such',
    async run({ open }) {
      const session = await open(), { buffer } = await wordFile('inner.docx', '<w:p/>');
      const old = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504), Buffer.from('WordDocument', 'utf16le'), Buffer.alloc(488), buffer]);
      assert.match((await session.runTool('docx-to-pdf', { files: { name: 'old.docx', mimeType: '', buffer: old } })).error || '', /^"old\.docx" is in the old format of Word 97 to 2003 \(\.doc\)\. Open it in Word or LibreOffice and save it as \.docx\.$/);
    },
  },
  {
    tool: 'profit-margin',
    name: 'rest-50 012 020 a cost of 0 leaves profit and margin, and the late fee has the chosen currency',
    async run({ open }) {
      const session = await open();
      const { stats, content } = await session.runTool('profit-margin', { cost: '0', price: '50' });
      assert.deepEqual(stats, { Profit: '50', Margin: '100%' });
      assert.match(content, /Enter a number above 0 for Cost to see the markup\./);
      assert.equal((await session.runTool('late-fee-calculator', { amount: '1234.56', days: '30', rate: '9.5', currency: 'EUR' })).stats['Fee text'], '€9.64 at 9.5% per year');
    },
  },
  {
    tool: 'html-to-markdown',
    name: 'u-text 4 18 21 struck-out text, tasks and tables from HTML, without the title of the page',
    async run({ open }) {
      const session = await open();
      const input = '<!doctype html><html><head><title>Tab name</title></head><body><h1>Real</h1><p><del>99 €</del> 79 € x<sup>2</sup></p><ul><li><input checked disabled type="checkbox"> done</li><li><input disabled type="checkbox"> open</li></ul>'
        + '<table><tr><th>都市</th><th>x</th></tr><tr><td><del>1</del> 2</td><td><input type="checkbox" checked></td></tr></table></body></html>';
      const markdown = (await session.runTool('html-to-markdown', { input })).text;
      assert.equal(markdown.trim(), '# Real\n\n~~99 €~~ 79 € x<sup>2</sup>\n\n*   [x] done\n*   [ ] open\n\n| 都市    | x     |\n| ------- | ----- |\n| ~~1~~ 2 | \\[x\\] |');
    },
  },
];
