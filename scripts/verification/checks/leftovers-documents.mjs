// PDF tools, books, Markdown, LaTeX and mail text: leftovers of the review. Compared with QPDF and Poppler.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Uint8ArrayWriter, TextReader, Uint8ArrayReader, ZipReader, TextWriter, ZipWriter } from '@zip.js/zip.js';
import { manualPdf, numberedPages, pdfFile, textPdf } from '../pdf-samples.mjs';
import { hasInk, qpdfCheck, render, words } from '../pdf-read.mjs';

const file = (name, buffer, mimeType = 'application/pdf') => ({ name, mimeType, buffer: Buffer.from(buffer) });
const pdf = (name, ...rest) => file(name + '.pdf', textPdf(...rest));
function inFolder(work) {
  const folder = mkdtempSync(join(tmpdir(), 'localkit-documents-'));
  try { return work(folder); } finally { rmSync(folder, { recursive: true }); }
}
const qpdf = (bytes, ...args) => inFolder((folder) => {
  writeFileSync(join(folder, 'in.pdf'), bytes);
  execFileSync('qpdf', [...args, join(folder, 'in.pdf'), join(folder, 'out.pdf')], { stdio: 'pipe' });
  return readFileSync(join(folder, 'out.pdf'));
});
const locked = () => file('locked.pdf', qpdf(textPdf(numberedPages(3)), '--encrypt', '--user-password=abc', '--owner-password=boss', '--bits=256', '--'));
const restricted = () => file('restricted.pdf', qpdf(textPdf(numberedPages(3)), '--encrypt', '--user-password=', '--owner-password=boss', '--bits=256', '--modify=none', '--'));
const flat = (text) => text.replace(/\s+/g, ' ').trim();
async function run(session, tool, values, options) {
  const result = await session.runTool(tool, values, { timeout: 120000, ...options });
  assert.equal(result.error, undefined, `${tool}: ${result.error}`);
  const { bytes } = result.files.find(({ name }) => name.endsWith('.pdf')) || {};
  if (bytes) qpdfCheck(bytes);
  return { ...result, bytes };
}
const failure = async (session, tool, values) => (await session.runTool(tool, values, { timeout: 60000 })).error || '';
const entry = async (bytes, name) => (await (await new ZipReader(new Uint8ArrayReader(bytes)).getEntries()).find(({ filename }) => filename.endsWith(name)).getData(new TextWriter()));
const zip = async (entries) => {
  const writer = new ZipWriter(new Uint8ArrayWriter());
  for (const [name, text] of Object.entries(entries)) await writer.add(name, new TextReader(text));
  return Buffer.from(await writer.close());
};
const timeout = 240000;

// A form with a name and a barcode as Acrobat stores it: a text field that holds the data, with a drawing of bars.
let bars = '0 g\n';
for (let i = 0; i < 1200; i++) if ((i * 7919) % 13 > 5) bars += `${(i % 60) * 3} ${Math.floor(i / 60) * 3} 3 3 re f\n`;
const barcodePdf = (ask = true) => pdfFile({
  1: `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R 9 0 R] ${ask ? '/NeedAppearances true' : ''} /DR << /Font << /Helv 5 0 R >> >> /DA (/Helv 0 Tf 0 g) >> >>`, 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 300 200] >>',
  3: '<< /Type /Page /Parent 2 0 R /Resources << >> /Annots [6 0 R 9 0 R] >>', 5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  6: '<< /Type /Annot /Subtype /Widget /FT /Tx /Ff 4097 /T (code) /V (SUM\tJane Doe\t1499.00) /Rect [20 60 200 120] /P 3 0 R /F 4 /AP << /N 7 0 R >> /DA (/Helv 0 Tf 0 g) /PMD << /Type /PaperMetaData /Symbology /PDF417 /ECC 5 /XSymWidth 3 /Version 1 >> >>',
  7: ['<< /Type /XObject /Subtype /Form /BBox [0 0 180 60] /Resources << >> >>', bars],
  8: ['<< /Type /XObject /Subtype /Form /BBox [0 0 100 20] /Resources << /Font << /Helv 5 0 R >> >> >>', '/Tx BMC q BT /Helv 10 Tf 2 6 Td (Jane Doe) Tj ET Q EMC'],
  9: '<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (Jane Doe) /Rect [20 20 120 40] /P 3 0 R /F 4 /AP << /N 8 0 R >> /DA (/Helv 10 Tf 0 g) >>',
});
const manyWords = (from) => Array.from({ length: 10 }, (_, p) => ({ content: `BT /F 8 Tf 10 TL 40 760 Td ${Array.from({ length: 45 }, (_, i) => `(${Array.from({ length: 9 }, (_, k) => 'w' + (from + p * 405 + i * 9 + k).toString(36)).join(' ')}) '`).join(' ')} ET` }));
const noise = () => execFileSync('magick', ['-size', '1200x900', '-seed', '5', 'plasma:red-blue', '-attenuate', '0.6', '+noise', 'Gaussian', '-quality', '88', 'jpg:-'], { maxBuffer: 1e8 });
const stopButton = (page) => page.locator('button', { hasText: /^Stop$/ }).first();

export const checks = [
  {
    tool: 'word-counter', name: 'the app starts in a browser that cannot split text into letters by itself',
    async run({ open }) {
      const session = await open({ init: () => { delete Intl.Segmenter; } });
      const { bytes } = await run(session, 'pdf-header-footer', { files: pdf('one', ['Body']), header: 'Zoë 5 ‰ note ‡' });
      assert.match(words(bytes), /Zoë 5 ‰ note ‡/);
    },
  },
  {
    tool: 'pdf-flatten', name: 'a barcode in a form keeps its bars', timeout,
    async run({ open }) {
      const session = await open(), area = [30, 85, 190, 135], original = barcodePdf(false);
      assert.ok(hasInk(render(original), area));
      for (const tool of ['pdf-flatten', 'pdf-n-up']) {
        const { bytes } = await run(session, tool, { files: file('tax.pdf', barcodePdf()) });
        assert.doesNotMatch(words(bytes), /SUM|1499/, tool);
        assert.ok(tool !== 'pdf-flatten' || hasInk(render(bytes), area), tool);
      }
      const filled = await run(session, 'pdf-form-filler', { files: file('tax.pdf', original), valuesToFill: 'name=Мария' });
      assert.match(words(filled.bytes), /Мария/);
      assert.match(filled.note, /1 barcode in this form may still hold the data from before/);
      assert.ok(hasInk(render(filled.bytes), area));
    },
  },
  {
    tool: 'pdf-form-filler', name: 'a long text in a form field is laid out at once and stays one text', timeout,
    async run({ open }) {
      const session = await open(), text = 'Please deliver the goods before noon and ring the bell twice. '.repeat(240).trim();
      const form = pdfFile({ 1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R] /DR << /Font << /Helv 5 0 R >> >> >> >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 600 800] >>', 3: '<< /Type /Page /Parent 2 0 R /Resources << >> /Annots [6 0 R] >>', 5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', 6: '<< /Type /Annot /Subtype /Widget /FT /Tx /Ff 4096 /T (n) /Rect [10 10 590 790] /P 3 0 R /F 4 /DA (/Helv 6 Tf 0 g) >>' });
      const { bytes } = await run(session, 'pdf-form-filler', { files: file('form.pdf', form), valuesToFill: 'n=' + text }, { timeout: 25000 });
      assert.equal(flat(words(bytes)), text);
      const read = await run(session, 'pdf-flatten', { files: file('filled.pdf', bytes) }, { timeout: 25000 });
      assert.equal(flat(words(read.bytes)), text);
    },
  },
  {
    tool: 'pdf-form-filler', name: 'a form that asks readers to draw its values shows letters of any alphabet',
    async run({ open }) {
      const widget = (name, top) => `<< /Type /Annot /Subtype /Widget /FT /Tx /T (${name}) /V (Older) /Rect [20 ${top} 200 ${top + 20}] /P 3 0 R /F 4 /DA (/Helv 10 Tf 0 g) >>`;
      const form = pdfFile({ 1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R 7 0 R] /NeedAppearances true /DR << /Font << /Helv 5 0 R >> >> >> >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 300 200] >>', 3: '<< /Type /Page /Parent 2 0 R /Resources << >> /Annots [6 0 R 7 0 R] >>', 5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', 6: widget('n', 20), 7: widget('o', 60) });
      const { bytes } = await run(await open(), 'pdf-form-filler', { files: file('form.pdf', form), valuesToFill: 'n=Мария' });
      assert.match(words(bytes), /Older\s+Мария/);
    },
  },
  {
    tool: 'pdf-to-images', name: 'Stop ends the drawing of pages', timeout,
    async run({ open }) {
      const session = await open(), { page } = session;
      await session.openTool('pdf-to-images');
      await page.locator('#tool-form [name=files]').setInputFiles(pdf('sixty', numberedPages(60)));
      await page.locator('#tool-form [name=scale]').fill('4');
      await page.evaluate(() => { window.made = 0; const { toBlob } = HTMLCanvasElement.prototype; HTMLCanvasElement.prototype.toBlob = function (...args) { window.made++; return toBlob.apply(this, args); }; });
      await page.locator('#run').click();
      await page.waitForFunction(() => window.made >= 2, null, { timeout: 60000 });
      await stopButton(page).click();
      const at = await page.evaluate(() => window.made);
      await page.waitForTimeout(6000);
      const later = await page.evaluate(() => window.made);
      assert.ok(later <= at + 1, `${later - at} more pages after Stop`);
    },
  },
  {
    tool: 'images-to-pdf', name: 'a photo goes into the PDF as it is, and margins leave room for it', timeout,
    async run({ open }) {
      const session = await open(), photo = file('photo.jpg', noise(), 'image/jpeg');
      const { bytes } = await run(session, 'images-to-pdf', { files: photo });
      assert.ok(bytes.length < photo.buffer.length + 5000, `${bytes.length} bytes from ${photo.buffer.length}`);
      assert.ok(bytes.includes(photo.buffer));
      assert.ok(hasInk(render(bytes)));
      // run() checks each file with QPDF, which finds damaged pictures.
      const cut = file('cut.jpg', photo.buffer.subarray(0, photo.buffer.length / 3), 'image/jpeg');
      assert.ok(hasInk(render((await run(session, 'images-to-pdf', { files: cut })).bytes)));
      await run(session, 'pdf-sign', { files: pdf('letter', ['Body']), overlay: cut });
      assert.match(await failure(session, 'images-to-pdf', { files: photo, paper: 'A4', margin: 300 }), /margins leave no room/);
    },
  },
  {
    tool: 'pdf-text-diff', name: 'texts with little in common do not block the page', timeout,
    async run({ open }) {
      const session = await open(), { page } = session;
      const same = await run(session, 'pdf-text-diff', { files: pdf('a', ['The old house']), other: pdf('b', ['The new house']) });
      assert.equal(flat(same.text), 'The oldnew house');
      assert.equal(same.note, undefined);
      await session.openTool('pdf-text-diff');
      await page.locator('#tool-form [name=files]').setInputFiles(pdf('left', manyWords(1000)));
      await page.locator('#tool-form [name=other]').setInputFiles(pdf('right', manyWords(9000)));
      await page.evaluate(() => { window.longest = 0; let last = performance.now(); setInterval(() => { const now = performance.now(); window.longest = Math.max(window.longest, now - last); last = now; }, 50); });
      await page.locator('#run').click();
      await page.waitForFunction(() => /compared line by line|w\w+/.test(document.querySelector('#result .diff-output, #result .result-note')?.textContent || ''), null, { timeout: 120000 });
      const longest = await page.evaluate(() => window.longest);
      assert.ok(longest < 4000, `the page did not answer for ${Math.round(longest)} ms`);
    },
  },
  {
    tool: 'pdf-protect', name: 'a file that everybody could open is not called protected',
    async run({ open }) {
      const session = await open();
      assert.match(await failure(session, 'pdf-protect', { files: pdf('letter', numberedPages(2)), owner: 'boss' }), /reader password/);
      assert.match(await failure(session, 'pdf-change-password', { files: locked(), password: 'abc', owner: 'boss' }), /reader password/);
      const { files } = await session.runTool('pdf-protect', { files: pdf('letter', numberedPages(2)), newKey: 'abc', owner: 'boss' });
      assert.throws(() => words(files[0].bytes), /password/i);
    },
  },
  {
    tool: 'pdf-rotate', name: 'the note says that a changed file is no longer protected', timeout,
    async run({ open }) {
      const session = await open();
      assert.match((await run(session, 'pdf-rotate', { files: locked(), password: 'abc' })).note || '', /The new file has no password\. Use Protect PDF/);
      assert.match((await run(session, 'pdf-rotate', { files: restricted() })).note || '', /The new file has no editing restrictions/);
      assert.doesNotMatch((await run(session, 'pdf-rotate', { files: pdf('letter', numberedPages(2)) })).note || '', /The new file has/);
    },
  },
  {
    tool: 'pdf-redact', name: 'very large pages can be redacted and adjusted', timeout,
    async run({ open }) {
      const session = await open(), large = file('large.pdf', textPdf([{ content: 'BT /F 900 Tf 1000 7000 Td (Plan 1499) Tj ET', size: [14400, 14400] }]));
      const { bytes, note } = await run(session, 'pdf-redact', { files: large, x: 700, y: 6000, width: 7000, height: 2000 });
      assert.match(note, /page 1 shows fewer details, because the page is very large/);
      assert.equal(flat(words(bytes)), '');
      const shown = render(bytes, 1, 10);
      assert.equal(shown.width, 2000);
      const at = (x, y) => shown.pixels[(y * shown.width + x) * 3];
      assert.deepEqual([at(600, 900), at(100, 100)], [0, 255]);
      assert.match((await run(session, 'pdf-color-adjust', { files: large })).note, /fewer details/);
    },
  },
  {
    tool: 'pdf-to-text', name: 'a file with one page is said to have 1 page',
    async run({ open }) {
      assert.match(await failure(await open(), 'pdf-to-text', { files: pdf('one', ['Body']), pages: '2' }), /This PDF has 1 page\./);
    },
  },
  {
    tool: 'pdf-editor', name: 'replaced text is gone from the copies that other programs keep of the page', timeout,
    async run({ open }) {
      const bytes = pdfFile({
        1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 600 800] >>', 3: '<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> /Thumb 8 0 R /PieceInfo 9 0 R >>', 4: ['<< >>', 'BT /F1 12 Tf 50 700 Td (Page one) Tj ET'], 5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        8: ['<< /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 >>', 'x'], 9: '<< /App << /LastModified (D:2020) /Private 10 0 R >> >>', 10: ['<< >>', 'PRIVATE COPY OF Page one'],
      });
      const session = await open();
      const result = await run(session, 'pdf-editor', { files: file('art.pdf', bytes), action: 'Replace text', label: 'New', x: 40, y: 85, width: 200, height: 20 });
      const text = qpdf(result.bytes, '--qdf').toString('latin1');
      assert.doesNotMatch(text, /PRIVATE COPY|\/Thumb|Page one/);
      assert.match(words(result.bytes), /New/);
    },
  },
  {
    tool: 'epub-reader', name: 'web links work although the reading order names a missing file, and hidden text stays hidden',
    async run({ open }) {
      const book = await zip({
        mimetype: 'application/epub+zip', 'META-INF/container.xml': '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
        'b.opf': '<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Book</dc:title></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="cover"/><itemref idref="a"/></spine></package>',
        'a.xhtml': '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>A</title></head><body><h1>One</h1><p><a href="https://example.com/">web</a> <a href="mailto:a@b.c">mail</a> shown <span style="display:none">page 7</span></p></body></html>',
      });
      const session = await open();
      await run(session, 'epub-reader', { files: file('book.epub', book, 'application/epub+zip') });
      const frame = session.page.locator('#result iframe').first(), body = await frame.count() ? frame.contentFrame().locator('body') : session.page.locator('#result');
      assert.deepEqual(await body.locator('a').evaluateAll((links) => links.filter((link) => ['web', 'mail'].includes(link.textContent)).map((link) => link.getAttribute('href'))), ['https://example.com/', 'mailto:a@b.c']);
      assert.doesNotMatch(await body.innerText(), /page 7/);
    },
  },
  {
    tool: 'epub-builder', name: 'the settings at the start of a Markdown text do not become part of the document', timeout,
    async run({ open }) {
      const session = await open(), text = '---\ntitle: Settings title\nauthor: Y\n---\n\nIntro\n\n# One\n\nBody\n';
      const preview = await run(session, 'markdown-preview', { input: text });
      assert.doesNotMatch(preview.html || preview.preview || preview.content, /Settings title|<hr/);
      const book = await run(session, 'epub-builder', { chapters: text });
      const nav = await entry(book.files[0].bytes, 'nav.xhtml');
      assert.doesNotMatch(nav, /author/);
      assert.match(nav, /One/);
      const word = await run(session, 'markdown-to-docx', { input: text });
      const document = await entry(word.files[0].bytes, 'document.xml');
      assert.doesNotMatch(document, /author/);
      assert.match(document, /Intro[^]*One[^]*Body/);
      const party = '---\n\nNote: bring your own cup\n\n---\n\n# Party\n';
      assert.match((await run(session, 'markdown-to-html', { input: party })).text, /<hr>\s*<p>Note: bring your own cup<\/p>/);
      assert.match(await entry((await run(session, 'markdown-to-docx', { input: party })).files[0].bytes, 'document.xml'), /bring your own cup/);
      assert.match(await entry((await run(session, 'epub-builder', { chapters: party })).files[0].bytes, 'chap1.xhtml'), /bring your own cup/);
    },
  },
  {
    tool: 'html-to-markdown', name: 'web addresses with underscores and stars get no backslashes',
    async run({ open }) {
      const { text } = await run(await open(), 'html-to-markdown', { input: '<p>see https://a.b/c_d_e and https://a.b/?q=x*y*z not_this_ or *that*</p>' });
      assert.equal(text.trim(), 'see https://a.b/c_d_e and <https://a.b/?q=x*y*z> not\\_this\\_ or \\*that\\*');
      assert.equal((await run(await open(), 'html-to-markdown', { input: '<p>Call <code><a href="https://x.y/a_b">foo_bar</a></code> now</p>' })).text.trim(), 'Call [`foo_bar`](https://x.y/a_b) now');
    },
  },
  {
    tool: 'quoted-printable-codec', name: 'joins soft breaks with a blank and reads Western European bytes',
    async run({ open }) {
      const session = await open(), mode = { mode: 'Decode' };
      assert.equal((await run(session, 'quoted-printable-codec', { input: 'soft= \nbreak', ...mode })).text, 'softbreak');
      const german = await run(session, 'quoted-printable-codec', { input: 'Gr=FC=DFe aus K=F6ln', ...mode });
      assert.equal(german.text, 'Grüße aus Köln');
      assert.match(german.note, /not UTF-8|Windows-1252/i);
    },
  },
  {
    tool: 'mermaid-studio', name: 'type names in angle brackets stay in the diagram',
    async run({ open }) {
      const result = await run(await open(), 'mermaid-studio', { input: 'classDiagram\nclass Stream~S~{\n+List~U~ items\n}' });
      const svg = result.files.find(({ name }) => name.endsWith('.svg')).bytes.toString(), shown = svg.replace(/<style[^]*?<\/style>/g, '').replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      assert.match(shown, /Stream<S>/);
      assert.match(shown, /List<U> items/);
    },
  },
  {
    tool: 'latex-editor', name: 'a LaTeX file in Latin-1 keeps its letters', timeout,
    async run({ open }) {
      const session = await open(), tex = (head) => Buffer.from(`\\documentclass{article}\n${head}\\usepackage[T1]{fontenc}\n\\begin{document}\nGr\xfc\xdfe aus K\xf6ln\n\\end{document}\n`, 'latin1');
      for (const head of ['\\usepackage[latin1]{inputenc}\n', '']) {
        const { bytes, note } = await run(session, 'latex-editor', { files: file('brief.tex', tex(head), 'text/x-tex') }, { timeout: 180000 });
        assert.match(words(bytes), /Grüße aus Köln/, head);
        assert.equal(/UTF-8/.test(note || ''), !head);
      }
      const project = [file('main.tex', '\\documentclass{article}\n\\usepackage{brief}\n\\begin{document}\n\\input{teil}\n\\end{document}\n', 'text/x-tex'), file('brief.sty', '\\RequirePackage[latin1]{inputenc}\n\\RequirePackage[T1]{fontenc}\n', 'text/plain'), file('teil.tex', Buffer.from('Gr\xfc\xdfe aus K\xf6ln', 'latin1'), 'text/x-tex')];
      assert.match(words((await run(session, 'latex-editor', { files: project }, { timeout: 180000 })).bytes), /Grüße aus Köln/);
    },
  },
  {
    tool: 'receipt-generator', name: 'a logo without a size of its own fills its place', timeout,
    async run({ open }) {
      const session = await open(), rect = (width, height) => `<rect width="${width}" height="${height}" fill="#ff0000"/>`;
      for (const [size, content, least] of [['', '<rect x="10" y="10" width="280" height="130" fill="#ff0000"/>', 1500], ['width="80"', rect(80, 150), 1500], ['height="60"', rect(300, 60), 6000],
        ['', `<symbol id="s" viewBox="0 0 10 10"><path d="M0 0h1"/></symbol>${rect(300, 150)}`, 5000]]) {
        const logo = file('logo.svg', `<svg xmlns="http://www.w3.org/2000/svg" ${size}>${content}</svg>`, 'image/svg+xml');
        const { width, height, pixels } = render((await run(session, 'receipt-generator', { logoImage: logo })).bytes);
        let red = 0;
        for (let i = 0; i < width * height; i++) if (pixels[i * 3] > 200 && pixels[i * 3 + 1] < 60 && pixels[i * 3 + 2] < 60) red++;
        assert.ok(red > least, `${size}: ${red} red points`);
      }
    },
  },
  {
    tool: 'pdf-stamp-overlay', name: 'a stamp does not point at the tags of the page below',
    async run({ open }) {
      const stamp = file('stamp.pdf', pdfFile({ 1: '<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 10 0 R >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 600 800] >>', 3: '<< /Type /Page /Parent 2 0 R /Contents 6 0 R /Resources << /XObject << /X 8 0 R >> >> >>', 6: ['<< >>', '/X Do'], 8: ['<< /Type /XObject /Subtype /Form /BBox [0 0 9 9] /StructParent 0 >>', '0 0 9 9 re f'], 10: '<< /Type /StructTreeRoot /K 11 0 R /ParentTree << /Nums [0 11 0 R] >> >>', 11: '<< /Type /StructElem /S /Figure /P 10 0 R /K << /Type /OBJR /Obj 8 0 R /Pg 3 0 R >> >>' }));
      const { bytes } = await run(await open(), 'pdf-stamp-overlay', { files: file('manual.pdf', manualPdf(2)), stamp });
      const keys = qpdf(bytes, '--qdf').toString('latin1').match(/\/StructParents? \d+/g);
      assert.equal(new Set(keys.map((key) => key.split(' ')[1])).size, keys.length, keys.join());
    },
  },
];
