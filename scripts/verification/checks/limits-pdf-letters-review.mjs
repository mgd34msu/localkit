// Letters without a bundled font are pictures with unseen letters behind them. Every reader has to find those, also pdf.js,
// which Firefox and LocalKit read PDFs with, and in the order in which they were typed.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { slides, unzip, zip } from '../metadata-samples.mjs';
import { qpdfCheck, words } from '../pdf-read.mjs';
import { file } from './pdf-studio.mjs';

const plain = (text) => text.replace(/[\u200e\u200f\u061c\u202a-\u202e]/g, '').replace(/[^\S\n]+/g, ' ');
const pdfOf = ({ error, files }) => { assert.equal(error, undefined); qpdfCheck(files[0].bytes); return Buffer.from(files[0].bytes); };
const check = (tool, name, run, timeout = 60000) => ({ tool, name, timeout, run });
export const checks = [
  check('text-to-pdf', 'text behind pictures is found by Poppler, by pdf.js and by PDF to Text, in the right order', async ({ open }) => {
    const session = await open(), lines = ['ܫܠܡܐ ܥܠܡܐ', 'ภาษาไทย', 'ქართული ენა', '日本語', 'မြန်မာ'];
    const bytes = pdfOf(await session.runTool('text-to-pdf', { input: lines.join('\n\n') })), read = plain(words(bytes));
    const { items } = await (await (await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise).getPage(1)).getTextContent(), shown = items.map(({ str }) => str).join('');
    const { content } = await session.runTool('pdf-to-text', { files: file('a.pdf', bytes) });
    for (const line of lines) {
      assert.ok(read.includes(line), `Poppler: ${line} in ${read}`);
      for (const word of line.split(' ')) assert.ok(shown.includes(word), `pdf.js: ${word} in ${shown}`);
      assert.ok(plain(content).includes(line), `PDF to Text: ${line} in ${content}`);
    }
  }),
  check('text-pagination', 'fixed-width text with Thai has no gaps inside its words, and no command without a font', async ({ open }) => {
    const session = await open(), bytes = pdfOf(await session.runTool('text-pagination', { input: 'العربية: السعر\nภาษาไทย  x' }));
    const { stdout, stderr } = spawnSync('pdftotext', ['-layout', '-', '-'], { input: bytes, encoding: 'utf8' });
    assert.ok(stdout.includes('ภาษาไทย'), stdout);
    assert.doesNotMatch(stderr, /No font/);
  }),
  check('odt-studio', 'the preview of a document from the right has its lines and tables where the PDF has them', async ({ open }) => {
    const session = await open(), paragraph = (text) => `<text:p text:style-name="P1">${text}</text:p>`, cell = (text) => `<table:table-cell>${paragraph(text)}</table:table-cell>`;
    const content = `<office:document-content xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"><office:automatic-styles><style:style style:name="P1" style:family="paragraph"><style:paragraph-properties style:writing-mode="rl-tb"/></style:style><style:style style:name="T1" style:family="table"><style:table-properties style:writing-mode="rl-tb"/></style:style></office:automatic-styles><office:body><office:text>${paragraph('LocalKit הוא כלי')}<table:table table:style-name="T1"><table:table-row>${cell('ID')}${cell('מחיר')}</table:table-row><table:table-row>${cell('PDF')}${cell('12')}</table:table-row></table:table></office:text></office:body></office:document-content>`;
    const files = [{ name: 'a.odt', mimeType: 'application/vnd.oasis.opendocument.text', buffer: await zip({ mimetype: 'application/vnd.oasis.opendocument.text', 'content.xml': content }) }];
    const bytes = pdfOf(await session.runTool('odt-studio', { files, mode: 'PDF' }));
    const left = Object.fromEntries([...execFileSync('pdftotext', ['-bbox', '-', '-'], { input: bytes, encoding: 'utf8' }).matchAll(/<word xMin="([\d.]+)"[^>]*>([^<]*)</g)].map(([, x, word]) => [word, Number(x)]));
    assert.ok(left.LocalKit > 300 && left.ID > 300 && left['12'] < 300, JSON.stringify(left));
    await session.runTool('odt-studio', { files, mode: 'Text and preview' });
    const shown = await session.page.evaluate(() => {
      const table = document.querySelector('td').closest('table'), middle = (node) => { const { left, right } = node.getBoundingClientRect(); return (left + right) / 2; };
      return { idAtRight: middle(table.rows[0].cells[0]) > middle(table.rows[0].cells[1]), direction: getComputedStyle([...document.querySelectorAll('p')].find(({ textContent }) => textContent === 'LocalKit הוא כלי')).direction };
    });
    assert.deepEqual(shown, { idAtRight: true, direction: 'rtl' });
  }),
  check('pptx-to-pdf', 'a paragraph of a slide that is set from the right begins at the right, also with a Latin word first', async ({ open }) => {
    const session = await open(), parts = await unzip(await slides()), slide = 'ppt/slides/slide1.xml', line = (text, side = '') => `<a:p>${side}<a:r><a:rPr/><a:t>${text}</a:t></a:r></a:p>`;
    parts[slide] = parts[slide].toString().replace('</p:spTree>', `<p:sp><p:nvSpPr><p:cNvPr id="90" name="T"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/>${line('LocalKit הוא', '<a:pPr rtl="1"/>')}${line('LocalKit הוא')}</p:txBody></p:sp></p:spTree>`);
    const files = [{ name: 'a.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: await zip(parts) }];
    const boxes = execFileSync('pdftotext', ['-bbox', '-', '-'], { input: pdfOf(await session.runTool('pptx-to-pdf', { files })), encoding: 'utf8' });
    const [first, second] = [...boxes.matchAll(/<word xMin="([\d.]+)"[^>]*>LocalKit</g)].map(([, x]) => Number(x));
    assert.ok(first > 600 && second < 60, `${first} and ${second}`);
  }),
];
