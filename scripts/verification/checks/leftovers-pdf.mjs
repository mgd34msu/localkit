// Barcodes of forms, very large pages, long PDFs, files of the wrong kind, SVG logos and settings blocks: leftovers of the
// review. Compared with QPDF and Poppler.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';
import { numberedPages, pdfFile, textPdf } from '../pdf-samples.mjs';
import { difference, hasInk, qpdfCheck, readPicture, render, words } from '../pdf-read.mjs';
import { editor } from '../image-editor-page.mjs';
import { studio } from './pdf-studio.mjs';

const file = (name, buffer, mimeType = 'application/pdf') => ({ name, mimeType, buffer: Buffer.from(buffer) });
const flat = (text) => text.replace(/\s+/g, ' ').trim();
const timeout = 240000;
async function run(session, tool, values) {
  const result = await session.runTool(tool, values, { timeout: 120000 });
  assert.equal(result.error, undefined, `${tool}: ${result.error}`);
  const bytes = result.files?.[0]?.bytes;
  if (result.files?.[0]?.name.endsWith('.pdf')) qpdfCheck(bytes);
  return { ...result, bytes, note: result.note || '' };
}
const failure = async (session, tool, values) => (await session.runTool(tool, values, { timeout: 60000 })).error || '';

// A form with a barcode as Acrobat stores it: a text field with the data, and mostly a drawing of the bars.
let bars = '0 g\n';
for (let i = 0; i < 1200; i++) if ((i * 7919) % 13 > 5) bars += `${(i % 60) * 3} ${Math.floor(i / 60) * 3} 3 3 re f\n`;
const barcode = ({ drawn = true, value = 'SUM 1499.00', flags = 4 } = {}) => pdfFile({
  1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R] /DR << /Font << /Helv 5 0 R >> >> /DA (/Helv 0 Tf 0 g) >> >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 300 200] >>',
  3: '<< /Type /Page /Parent 2 0 R /Resources << /Font << /Helv 5 0 R >> >> /Contents 8 0 R /Annots [6 0 R] >>', 5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  6: `<< /Type /Annot /Subtype /Widget /FT /Tx /Ff 4097 /T (code) /V (${value}) /Rect [20 60 200 120] /P 3 0 R /F ${flags} ${drawn ? '/AP << /N 7 0 R >>' : ''} /DA (/Helv 0 Tf 0 g) /PMD << /Type /PaperMetaData /Symbology /PDF417 /ECC 5 /XSymWidth 3 /Version 1 >> >>`,
  7: ['<< /Type /XObject /Subtype /Form /BBox [0 0 180 60] /Resources << >> >>', bars], 8: ['<< >>', 'BT /Helv 12 Tf 20 170 Td (Tax form) Tj ET'],
});
const area = [22, 82, 198, 138]; // of the bars, from the top left
const large = () => file('plan.pdf', textPdf([{ content: 'BT /F 900 Tf 1000 7000 Td (Plan 1499) Tj ET', size: [14400, 14400] }]));

export const checks = [
  {
    tool: 'pdf-redact', name: 'the bars of a barcode in a form are on the page after redacting, adjusting and in pictures', timeout,
    async run({ open }) {
      const session = await open(), form = file('tax.pdf', barcode()), original = render(form.buffer);
      assert.ok(hasInk(original, area));
      for (const [tool, values] of [['pdf-redact', { x: 250, y: 5, width: 20, height: 20 }], ['pdf-color-adjust', {}]]) {
        const { bytes, note } = await run(session, tool, { files: form, ...values });
        assert.ok(hasInk(render(bytes), area), tool);
        assert.doesNotMatch(note, /barcode/i, tool);
        assert.doesNotMatch(words(bytes), /1499/, tool);
      }
      const { bytes, note } = await run(session, 'pdf-to-png', { files: form, scale: 2 });
      const share = difference(readPicture(bytes), render(form.buffer, 1, 144));
      assert.ok(share < 0.1, `${share} of the picture differs from the one that Poppler draws`);
      assert.doesNotMatch(note, /barcode/i);
    },
  },
  {
    tool: 'pdf-to-png', name: 'a barcode without a drawing in the file is reported', timeout,
    async run({ open }) {
      const session = await open(), form = file('tax.pdf', barcode({ drawn: false }));
      for (const [tool, values] of [['pdf-to-png', {}], ['pdf-viewer', {}], ['pdf-screenshot', {}], ['pdf-contact-sheet', {}], ['pdf-color-adjust', {}], ['pdf-redact', { x: 250, y: 5, width: 20, height: 20 }]]) {
        assert.match((await run(session, tool, { files: form, ...values })).note, /A barcode on page 1 (?:of the new file )?is missing, because the file holds only its data and no picture of it\./, tool);
      }
      // Nothing is missing where no program shows bars: a field without data, and a hidden one.
      for (const options of [{ value: '' }, { flags: 2 }]) assert.doesNotMatch((await run(session, 'pdf-to-png', { files: file('tax.pdf', barcode({ drawn: false, ...options })) })).note, /barcode/i, JSON.stringify(options));
    },
  },
  {
    tool: 'pdf-suite', name: 'the preview shows the bars of a barcode, or the status line says that they are missing', timeout,
    async run({ open }) {
      const app = await studio(open, file('tax.pdf', barcode()));
      const picture = () => app.page.locator('[data-rotor]').screenshot().then(readPicture);
      const inside = ({ width, height }) => [Math.ceil(width * 0.1), Math.ceil(height * 0.45), Math.floor(width * 0.6), Math.floor(height * 0.65)];
      const status = () => app.page.locator('#tool-widget [role=status]').textContent();
      let shown = await picture();
      assert.ok(hasInk(shown, inside(shown)));
      assert.doesNotMatch(await status(), /barcode/);
      await app.page.locator('[data-merge-file]').setInputFiles(file('second.pdf', barcode({ drawn: false })));
      await app.until(/^Merged second\.pdf.*A barcode on page 2 of the preview is missing/);
      assert.ok(hasInk(render(await app.exported()), area));
      await app.load(file('other.pdf', barcode({ drawn: false })));
      assert.match(await status(), /A barcode on page 1 of the preview is missing/);
      shown = await picture();
      assert.ok(!hasInk(shown, inside(shown)));
    },
  },
  {
    tool: 'pdf-screenshot', name: 'very large pages are drawn as large as possible, with a note on the scale', timeout,
    async run({ open }) {
      const session = await open();
      for (const [tool, values] of [['pdf-screenshot', {}], ['pdf-viewer', { scale: 4 }], ['pdf-to-jpg', { scale: 2 }], ['pdf-presentation', {}]]) {
        const { bytes, note } = await run(session, tool, { files: large(), ...values });
        assert.match(note, /page 1 has the scale 0\.55 instead of \d.*Browsers cannot draw larger ones/, tool);
        if (/screenshot|jpg/.test(tool)) {
          const [width, height] = execFileSync('magick', ['identify', '-format', '%w %h', '-'], { input: bytes, encoding: 'utf8' }).split(' ').map(Number);
          assert.ok(width > 7800 && Math.abs(width - height) < 2, `${tool}: ${width} x ${height}`);
          const small = readPicture(execFileSync('magick', ['-', '-resize', '720x720!', 'png:-'], { input: bytes, maxBuffer: 1e8 }));
          assert.ok(difference(small, render(large().buffer, 1, 3.6)) < 0.5, tool); // 0.35 in Firefox and Safari
        }
      }
      assert.doesNotMatch((await run(session, 'pdf-screenshot', { files: file('letter.pdf', textPdf(['Letter'])) })).note, /scale/);
    },
  },
  {
    tool: 'pdf-redact', name: 'an area can be as large as the largest page', timeout,
    async run({ open }) {
      const session = await open(), plan = (extra) => file('plan.pdf', textPdf([{ content: 'BT /F 900 Tf 1000 7000 Td (Plan 1499) Tj ET', size: [14400, 14400], extra }]));
      for (const [extra, side] of [['', 14400], ['/UserUnit 2', 28800]]) {
        const { bytes } = await run(session, 'pdf-redact', { files: plan(extra), x: 0, y: 0, width: side, height: side });
        assert.equal(flat(words(bytes)), '');
        const { width, height, pixels } = render(bytes, 1, 5);
        assert.equal(width, side * 5 / 72);
        for (const [x, y] of [[2, 2], [width - 3, 2], [2, height - 3], [width - 3, height - 3], [width >> 1, height >> 1]]) assert.equal(pixels[(y * width + x) * 3], 0, `${side}: ${x},${y}`);
      }
    },
  },
  {
    tool: 'epub-reader', name: 'a book or office file that is something else is named in plain words', timeout,
    async run({ open }) {
      const session = await open(), wrong = (name) => file(name, textPdf(['Contract']), 'application/octet-stream');
      for (const [tool, name, message] of [['epub-reader', 'contract.epub', /^"contract\.epub" is not an EPUB file\.$/], ['pptx-to-pdf', 'contract.pptx', /^"contract\.pptx" is not a PowerPoint file \(\.pptx\)\.$/],
        ['docx-to-pdf', 'contract.docx', /^"contract\.docx" is not a Word document \(\.docx\)\.$/], ['odt-studio', 'contract.odt', /^"contract\.odt" is not an ODT file\.$/]]) assert.match(await failure(session, tool, { files: wrong(name) }), message, tool);
      const locked = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(4000)]);
      for (const [tool, name] of [['docx-to-pdf', 'old.docx'], ['pptx-to-pdf', 'old.pptx']]) assert.match(await failure(session, tool, { files: file(name, locked, 'application/octet-stream') }), /has a password or is in an older Office format/, tool);
      for (const [content, message] of [['Just some text', 'Passed through (no stripper for this type)'], ['PK\x03\x04' + 'x'.repeat(300), 'Failed: The file could not be read. It may be damaged.']]) {
        const { table } = await run(session, 'metadata-scrubber', { files: file('letter.docx', content, 'application/octet-stream') });
        assert.deepEqual(table[0].slice(0, 2), ['letter.docx', message]);
      }
    },
  },
  {
    tool: 'pdf-rotate', name: 'compressed data that ends with a line break stays whole', timeout,
    async run({ open }) {
      // Stored blocks end with a checksum. This text gives one whose last byte is 13.
      let text, data;
      for (let i = 0; data?.at(-1) !== 13; i++) data = deflateSync(text = `BT /F 12 Tf 20 100 Td (Number ${i}${'!'.repeat(i)}) Tj ET`);
      const source = pdfFile({ 1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 300 200] >>', 3: '<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F 5 0 R >> >> >>',
        4: `<< /Filter /FlateDecode /Length 6 0 R >>\nstream\n${data.toString('latin1')}\nendstream`, 5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', 6: String(data.length) });
      qpdfCheck(source);
      const { bytes } = await run(await open(), 'pdf-rotate', { files: file('one.pdf', source) });
      assert.ok(bytes.includes(data), 'the last byte is gone');
      assert.match(words(bytes), new RegExp(text.match(/Number \d+/)[0]));
    },
  },
  {
    tool: 'pdf-split', name: 'the parts of a long PDF go straight into the ZIP file', timeout,
    async run({ open }) {
      const session = await open({ init: () => {
        window.readBack = 0;
        for (const name of ['arrayBuffer', 'stream', 'slice']) { const before = Blob.prototype[name]; Blob.prototype[name] = function (...args) { if (!(this instanceof File) && this.type === 'application/pdf') window.readBack++; return before.apply(this, args); }; }
      } });
      const count = 120, book = file('book.pdf', textPdf(numberedPages(count), { bookmarks: Array.from({ length: count }, (_, i) => [`(Part ${i + 1})`, i + 1]) }));
      for (const [tool, values] of [['pdf-split', { each: 1 }], ['pdf-split-bookmarks', {}]]) {
        const { files } = await run(session, tool, { files: book, ...values });
        assert.equal(await session.page.evaluate(() => window.readBack), 0, `${tool}: parts are read back`);
        const parts = (await new ZipReader(new Uint8ArrayReader(new Uint8Array(files[0].bytes))).getEntries()).filter(({ filename }) => filename.endsWith('.pdf'));
        assert.equal(parts.length, count, tool);
        for (const i of [0, 57, count - 1]) {
          const part = Buffer.from(await parts[i].getData(new Uint8ArrayWriter()));
          qpdfCheck(part);
          assert.equal(flat(words(part)), `Body of page ${i + 1}`);
        }
      }
    },
  },
  {
    tool: 'receipt-generator', name: 'an SVG logo in an older encoding is drawn with its letters', timeout,
    async run({ open }) {
      const session = await open(), svg = (named, encoding, size = 'width="400" height="200"') => file('logo.svg', Buffer.from(`<?xml version="1.0" encoding="${named}"?>\n<svg xmlns="http://www.w3.org/2000/svg" ${size}><rect width="400" height="200" fill="#ff0000"/><text x="10" y="150" font-size="120" font-family="sans-serif">Größe</text></svg>`, encoding), 'image/svg+xml');
      const usual = render((await run(session, 'receipt-generator', { logoImage: svg('UTF-8', 'utf8') })).bytes);
      let red = 0;
      for (let i = 0; i < usual.pixels.length; i += 3) if (usual.pixels[i] > 200 && usual.pixels[i + 1] < 60) red++;
      assert.ok(red > 1000);
      for (const [named, encoding] of [['ISO-8859-1', 'latin1'], ['ISO-8859-1', 'utf8']]) {
        assert.ok(difference(usual, render((await run(session, 'receipt-generator', { logoImage: svg(named, encoding) })).bytes)) < 0.01, `${named} in ${encoding}`);
      }
      await run(session, 'images-to-pdf', { files: svg('ISO-8859-1', 'latin1', 'viewBox="0 0 400 200"') });
    },
  },
  {
    tool: 'image-editor', name: 'an SVG file in an older encoding opens with its letters', timeout,
    async run({ open }) {
      const svg = (named, encoding) => file('logo.svg', Buffer.from(`<?xml version="1.0" encoding="${named}"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#ffffff"/><text x="10" y="150" font-size="120" font-family="sans-serif">Größe</text></svg>`, encoding), 'image/svg+xml');
      const drawn = async (chosen) => { const { width, height, at } = await (await editor(open, chosen)).out(); return Array.from({ length: width * height }, (_, i) => at(i % width, Math.floor(i / width))[0] < 128); };
      const usual = await drawn(svg('UTF-8', 'utf8'));
      assert.ok(usual.filter(Boolean).length > 3000);
      const old = await drawn(svg('ISO-8859-1', 'latin1'));
      assert.equal(old.filter((dark, i) => dark !== usual[i]).length, 0);
    },
  },
  {
    tool: 'markdown-to-html', name: 'a note between two lines of --- stays in the document, and settings with mistakes are named', timeout,
    async run({ open }) {
      const session = await open(), text = '---\nImportant: the meeting is on Friday.\nPlease come.\n---\nText', broken = '---\ntitle: My post: part 2\nauthor: me\n---\n# Text\n\nBody';
      const kept = await run(session, 'markdown-to-html', { input: text });
      assert.match(kept.text, /the meeting is on Friday/);
      assert.equal(kept.note, '');
      const said = /The settings at the start of the text have a mistake on line 2\. They were left out/;
      for (const [tool, values] of [['markdown-to-html', {}], ['markdown-preview', {}], ['markdown-toc', {}], ['markdown-slides', {}], ['markdown-to-docx', {}], ['markdown-to-pdf', {}], ['epub-builder', { chapters: broken }]]) {
        const { note, text: shown = '' } = await run(session, tool, tool === 'epub-builder' ? values : { input: broken, ...values });
        assert.match(note, said, tool);
        assert.doesNotMatch(shown, /part 2/, tool);
      }
      assert.doesNotMatch((await run(session, 'markdown-to-html', { input: broken.replace(': part', ' part') })).note, /settings/);
    },
  },
  {
    tool: 'text-suite', name: 'the preview names settings with mistakes', timeout,
    async run({ open }) {
      const session = await open(), page = await session.openTool('text-suite');
      const show = async (text) => {
        await page.locator('[data-editor]').evaluate((node, value) => { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); }, text);
        await page.locator('[data-mode-preview]').evaluate((node) => node.click());
        await page.waitForFunction((last) => document.querySelector('[data-preview-view]').textContent.includes(last), text.split('\n').at(-1));
        return page.locator('[data-preview-view]').textContent();
      };
      assert.match(await show('---\ntitle: a: b\n---\nBody one'), /have a mistake on line 2[\s\S]*Body one/);
      await page.locator('[data-mode-edit]').evaluate((node) => node.click());
      assert.doesNotMatch(await show('---\ntitle: a\n---\nBody two'), /mistake|title/);
    },
  },
  {
    tool: 'latex-editor', name: 'a damaged letter in a LaTeX file is not called another encoding', timeout,
    async run({ open }) {
      const source = Buffer.concat([Buffer.from('\\documentclass{article}\n\\usepackage[T1]{fontenc}\n\\begin{document}\nGrüße aus Köln, Größe 5% '.replace('%', '\\%')), Buffer.from([0xff]), Buffer.from(' end\n\\end{document}\n')]);
      const { error = '', note = '' } = await (await open()).runTool('latex-editor', { files: file('brief.tex', source, 'text/x-tex') }, { timeout: 180000 });
      assert.match(error + note, /brief\.tex has a place that is not UTF-8/);
      assert.doesNotMatch(error + note, /not in UTF-8 and was read as/);
    },
  },
];
