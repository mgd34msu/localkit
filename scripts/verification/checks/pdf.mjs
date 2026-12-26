// Text of PDFs in every script, scans, comparisons, ticks and fonts from LibreOffice, files without their end, and the title of
// a book. Compared with Poppler, which reads the same files.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { PDFDocument, PDFName } from 'pdf-lib';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { heicSample } from '../heif-samples.mjs';
import { pdfFile, textPdf } from '../pdf-samples.mjs';
import { difference, hasInk, readPicture, render } from '../pdf-read.mjs';
import { scriptLines, scriptsText } from '../pdf-script-samples.mjs';
import { onMac } from '../other-browsers.mjs';
import { outsidePlaces } from '../places.mjs';

const file = (name, buffer, mimeType = 'application/pdf') => ({ name, mimeType, buffer: Buffer.from(buffer) });
async function run(session, tool, values) {
  const result = await session.runTool(tool, values);
  assert.equal(result.error, undefined, `${tool}: ${result.error}`);
  return { ...result, note: result.note || '' };
}

const scripts = file('scripts.pdf', scriptsText());
// A page that only shows a picture, as a scanner makes it
const scan = '0 0 0 rg q 200 0 0 60 72 600 cm BI /W 8 /H 1 /BPC 1 /CS /G ID \x5a EI Q';
const scanned = (...pages) => file('scan.pdf', textPdf(pages.map((page) => page ?? { content: scan })));
// Three pages of a contract. Page 2 names the rent.
const contract = (name, rent, more = []) => file(name, textPdf(['First page', { content: `BT /F 5 Tf 72 700 Td (The rent is ${rent} Euro.) Tj ET` }, 'Last page', ...more]));

export const checks = [
  {
    tool: 'pdf-to-text', name: 'Arabic, Hebrew and Japanese text comes out in reading order with ordinary letters, and the viewer finds it',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const { text, files, stats } = await run(session, 'pdf-to-text', { files: scripts });
      assert.deepEqual(text.trim().split('\n'), scriptLines);
      assert.equal(Buffer.from(files[0].bytes).toString(), text);
      assert.doesNotMatch(text, /[\0-\x08\x0b-\x1f\u2e80-\u2fdf\ufb50-\ufeff]/);
      for (const [query, found] of [['مرحبا', '1'], ['بالعالم 2024', '1'], ['שלום עולם', '1'], ['日本語', '1'], ['LocalKit Studio', '1'], ['مرحبتين', 'None']]) {
        assert.equal((await run(session, 'pdf-viewer', { files: scripts, query })).stats['Matching pages'], found, query);
      }
      assert.equal((await run(session, 'pdf-word-counter', { files: scripts })).stats.Words, stats.Words);
      assert.match((await run(session, 'pdf-to-html', { files: scripts })).text, /<pre>مرحبا بالعالم 2024 \(اختبار\)\n/);
    },
  },
  {
    tool: 'pdf-word-counter', name: 'a PDF whose pages are pictures says so and names OCR Studio',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      for (const tool of ['pdf-to-text', 'pdf-word-counter', 'pdf-to-html']) {
        const { note, stats, files, text } = await run(session, tool, { files: scanned(null, null) });
        // The statistics are no text of the PDF that a next tool could use.
        if (tool !== 'pdf-word-counter') assert.equal(text, '', tool);
        assert.equal(note, 'This PDF has no selectable text. The pages are probably pictures, such as scans. OCR Studio can read them.', tool);
        assert.deepEqual([stats, files], [{ Pages: '2', Words: '0' }, []]);
        assert.match((await run(session, tool, { files: scanned('Cover', null, 'End') })).note, /^Page 2 has no selectable text\. .*OCR Studio/);
        // A blank page is no scan.
        assert.equal((await run(session, tool, { files: scanned('Cover', { content: 'q Q' }, 'End') })).note, '');
      }
      assert.match((await run(session, 'pdf-viewer', { files: scanned(null), query: 'invoice' })).note, /^Page 1 has no selectable text\. .*OCR Studio/);
      assert.equal((await run(session, 'pdf-viewer', { files: scanned(null), query: '' })).note, '');
      assert.equal((await run(session, 'pdf-to-text', { files: scanned({ content: '' }, { content: '' }) })).note, 'This PDF has no selectable text. All pages are blank.');
      assert.match((await run(session, 'pdf-text-diff', { files: scanned('Cover'), other: scanned(null, null) })).note, /^The second PDF has no selectable text\./);
    },
  },
  {
    tool: 'pdf-compare', name: 'a page with one changed digit counts as different and shows where',
    async run({ open }) {
      const session = await open({ plainHttp: true }), first = contract('a.pdf', '1.500'), second = contract('b.pdf', '1.600');
      const { table, note } = await run(session, 'pdf-compare', { files: first, other: second, mode: 'Difference', page: 2 });
      assert.match(table[1][1], /^less than 0\.01% \(\d+ pixels\)$/);
      assert.deepEqual([table[0], table[2], note], [['1', 'No difference'], ['3', 'No difference'], 'Page 2 differs (1 of 3 pages).']);
      // Poppler finds the digit in the same place. The frame lies around it.
      const shown = await session.page.locator('.canvas-output canvas').evaluate((canvas) => {
        const { width, height } = canvas, { data } = canvas.getContext('2d').getImageData(0, 0, width, height), box = [width, height, 0, 0];
        for (let i = 0; i < data.length; i += 4) if (data[i] === 194 && data[i + 1] === 24 && data[i + 2] === 91) { const x = i / 4 % width, y = Math.floor(i / 4 / width); box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
        return { width, height, box };
      });
      const pages = [first, second].map(({ buffer }) => render(buffer, 2)), digit = [Infinity, Infinity, 0, 0];
      for (let y = 0; y < pages[0].height; y++) for (let x = 0; x < pages[0].width; x++) {
        const at = (y * pages[0].width + x) * 3;
        if (pages[0].pixels[at] !== pages[1].pixels[at]) { digit[0] = Math.min(digit[0], x); digit[1] = Math.min(digit[1], y); digit[2] = Math.max(digit[2], x); digit[3] = Math.max(digit[3], y); }
      }
      assert.ok(shown.box[0] <= digit[0] && shown.box[1] <= digit[1] && shown.box[2] >= digit[2] && shown.box[3] >= digit[3] && shown.box[2] - shown.box[0] < 60, `${JSON.stringify(shown)} around ${digit}`);
      assert.ok(difference(...pages) > 0);

      const same = await run(session, 'pdf-compare', { files: first, other: first, mode: 'Difference', page: 1 });
      assert.deepEqual([same.note, same.table.map(([, share]) => share)], ['No difference: all 3 pages look the same in both PDFs.', ['No difference', 'No difference', 'No difference']]);
      const longer = await run(session, 'pdf-compare', { files: first, other: contract('c.pdf', '1.500', ['Annex']), mode: 'Side by side', page: 1 });
      assert.deepEqual([longer.note, longer.table[3][1]], ['No difference: the first 3 pages look the same in both PDFs. Page 4 is only in one of the PDFs.', 'Missing page']);
      const large = file('large.pdf', textPdf([{ content: '', size: [1200, 1200] }])), small = file('small.pdf', textPdf([{ content: '', size: [2400, 2400] }]));
      const sizes = await run(session, 'pdf-compare', { files: large, other: small });
      assert.deepEqual([sizes.note, sizes.table[0][1]], ['Page 1 differs.', 'another page size']);
    },
  },
  {
    tool: 'pdf-text-diff', name: 'comparing texts tells how much was added and removed, and when nothing was',
    async run({ open }) {
      const session = await open({ plainHttp: true }), first = contract('a.pdf', '1.500'), second = contract('b.pdf', '1.600');
      const words = await run(session, 'pdf-text-diff', { files: first, other: second });
      assert.deepEqual([words.stats.Added, words.stats.Removed, words.note], ['1', '1', '']);
      const same = await run(session, 'pdf-text-diff', { files: first, other: first });
      assert.deepEqual([same.stats.Added, same.stats.Removed, same.note], ['0', '0', 'The text of both PDFs is the same.']);
      const lines = await run(session, 'pdf-compare', { files: first, other: second, mode: 'Text' });
      assert.deepEqual(lines.stats, { 'Original pages': '3', 'Compared pages': '3', 'Added lines': '1', 'Removed lines': '1' });
      assert.equal((await run(session, 'pdf-compare', { files: first, other: first, mode: 'Text' })).note, 'The text of both PDFs is the same.');
    },
  },
  {
    tool: 'pdf-form-inspector', name: 'a box that LibreOffice ticked is listed as checked',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      // LibreOffice stores the value /Yes and names the drawing after the value of the box.
      const box = (name, state, drawing, x) => `<< /Type /Annot /Subtype /Widget /FT /Btn /T (${name}) /V /${state} /AS /${state} /AP << /N << /${drawing} 8 0 R /Off 9 0 R >> >> /Rect [${x} 100 ${x + 20} 120] /P 3 0 R /F 4 >>`;
      const form = file('form.pdf', pdfFile({
        1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R 6 0 R 7 0 R 10 0 R] /DA (/Helv 12 Tf 0 g) >> >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 300 200] >>',
        3: '<< /Type /Page /Parent 2 0 R /Resources << >> /Contents 4 0 R /Annots [5 0 R 6 0 R 7 0 R 10 0 R] >>', 4: ['<< >>', ''],
        5: box('agree', 'Yes', 'on', 20), 6: box('empty', 'Off', 'on', 60), 7: box('gold', 'Yes', 'gold', 100), 10: box('usual', 'on', 'on', 140),
        8: ['<< /Type /XObject /Subtype /Form /BBox [0 0 20 20] >>', '0 0 20 20 re f'], 9: ['<< /Type /XObject /Subtype /Form /BBox [0 0 20 20] >>', ''],
      }));
      const { table, text } = await run(session, 'pdf-form-inspector', { files: form });
      assert.deepEqual(table.map((row) => row.slice(0, 3)), [['agree', 'Checkbox', 'Checked'], ['empty', 'Checkbox', 'Unchecked'], ['gold', 'Checkbox', 'Checked'], ['usual', 'Checkbox', 'Checked']]);
      assert.deepEqual(JSON.parse(text).map(({ value }) => value), ['Checked', 'Unchecked', 'Checked', 'Checked']);
    },
  },
  {
    tool: 'pdf-form-inspector', name: 'a box whose value and state differ is listed as readers show it',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      // [name, value, state, name of the drawing]
      const boxes = [['noValue', '', '/Yes', 'Yes'], ['stateOff', '/Yes', '/Off', 'on'], ['textValue', '(Yes)', '/Yes', 'Yes'], ['valueOff', '/Off', '/Yes', 'Yes'], ['same', '/Yes', '/Off', 'Yes'], ['usual', '/Yes', '/Yes', 'Yes'], ['off', '/Off', '/Off', 'Yes']];
      const button = (value, state, drawing, x) => `/Type /Annot /Subtype /Widget ${value && `/V ${value}`} /AS ${state} /AP << /N << /${drawing} 8 0 R /Off 9 0 R >> >> /Rect [${x} 100 ${x + 20} 120] /P 3 0 R /F 4`, at = (i) => 20 + i * 40;
      const own = boxes.map((_, i) => `${20 + i} 0 R`).join(' '), radio = boxes.length;
      const form = file('form.pdf', pdfFile({
        1: `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${own} 40 0 R] /DA (/Helv 12 Tf 0 g) >> >>`, 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 600 200] >>',
        3: `<< /Type /Page /Parent 2 0 R /Resources << >> /Contents 4 0 R /Annots [${own} 41 0 R 42 0 R] >>`, 4: ['<< >>', ''],
        8: ['<< /Type /XObject /Subtype /Form /BBox [0 0 20 20] >>', '0 0 20 20 re f'], 9: ['<< /Type /XObject /Subtype /Form /BBox [0 0 20 20] >>', ''],
        ...Object.fromEntries(boxes.map(([name, ...box], i) => [20 + i, `<< /FT /Btn /T (${name}) ${button(...box, at(i))} >>`])),
        // The value of this group is the first button, and the second one is shown.
        40: '<< /FT /Btn /Ff 49152 /T (choice) /V /one /Kids [41 0 R 42 0 R] >>', 41: `<< /Parent 40 0 R ${button('', '/Off', 'one', at(radio))} >>`, 42: `<< /Parent 40 0 R ${button('', '/two', 'two', at(radio + 1))} >>`,
      }));
      const page = render(form.buffer, 1), scale = page.width / 600;
      const isTicked = (i) => page.pixels[(Math.round(90 * scale) * page.width + Math.round((at(i) + 10) * scale)) * 3] < 128;
      const drawn = boxes.map(([name], i) => [name, isTicked(i) ? 'Checked' : 'Unchecked']);
      assert.deepEqual(drawn.map(([, state]) => state), ['Checked', 'Unchecked', 'Checked', 'Checked', 'Unchecked', 'Checked', 'Unchecked']);
      const { table } = await run(session, 'pdf-form-inspector', { files: form });
      assert.deepEqual([isTicked(radio), isTicked(radio + 1)], [false, true]);
      assert.deepEqual(table.map(([name, , value]) => [name, value]), [...drawn, ['choice', 'two']]);
    },
  },
  {
    tool: 'pdf-header-footer', name: 'headers, footers and page numbers stand on narrow pages, not beside them',
    async run({ open }) {
      const session = await open({ plainHttp: true }), sizes = [[612, 792], [30, 792], [100, 400]];
      const pages = file('narrow.pdf', textPdf(sizes.map((size) => ({ content: '', size }))));
      for (const [tool, values, words] of [['pdf-header-footer', { header: 'one two three four five six', footer: 'aa bb cc dd ee', size: 24 }, 11], ['pdf-page-numbers', {}, 1], ['pdf-bates', {}, 1]]) {
        const { files, note } = await run(session, tool, { files: pages, ...values });
        assert.equal(note, '', tool);
        const found = execFileSync('pdftotext', ['-bbox', '-', '-'], { input: Buffer.from(files[0].bytes) }).toString().split('<page ').slice(1)
          .map((page) => [...page.matchAll(/xMin="([\d.-]+)" yMin="[\d.-]+" xMax="([\d.-]+)"/g)].map(([, left, right]) => [Number(left), Number(right)]));
        for (const [i, [width]] of sizes.entries()) {
          assert.ok(found[i].length >= words, `${tool} on a page of ${width}: ${found[i].length} words`);
          for (const [left, right] of found[i]) assert.ok(left >= 0 && right <= width && right - left > 1, `${tool} on a page of ${width}: ${left} to ${right}`);
        }
        // Wide pages keep their usual edge of half an inch.
        assert.ok(tool === 'pdf-header-footer' ? Math.abs(found[0][0][0] - 36) < 1 : Math.abs(found[0][0][1] - 576) < 1, tool);
      }
    },
  },
  {
    tool: 'odt-studio', name: 'links to headings by name and to a bookmark in a heading with a footnote lead there, others are named, and rare characters stay in the text',
    async run({ open }) {
      const session = await open({ plainHttp: true }), names = ['office', 'text', 'style'].map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`).join(' ');
      const written = async (body) => {
        const writer = new ZipWriter(new Uint8ArrayWriter());
        await writer.add('content.xml', new TextReader(`<office:document-content ${names} xmlns:xlink="http://www.w3.org/1999/xlink"><office:body><office:text>${body}</office:text></office:body></office:document-content>`), { useWebWorkers: false });
        return file('a.odt', await writer.close(), 'application/vnd.oasis.opendocument.text');
      };
      // The pages that the links of a PDF lead to, and those on which a word stands
      const ends = async (bytes, word) => {
        const document = await PDFDocument.load(bytes), pages = document.getPages();
        const links = pages.flatMap((page) => page.node.Annots()?.asArray().map((ref) => pages.findIndex((other) => other.ref === document.context.lookup(ref).lookup(PDFName.of('Dest')).get(0)) + 1) || []);
        return [links, execFileSync('pdftotext', ['-', '-'], { input: Buffer.from(bytes) }).toString().split('\f').flatMap((text, i) => (text.includes(word) ? [i + 1] : []))];
      };
      const link = (name) => `<text:p><text:a xlink:href="#${name}">Go there</text:a></text:p>`, filler = '<text:p>filler</text:p>'.repeat(60);
      const files = await written(`${link('1.Chapter one|outline')}${link('mark')}${link('Gone|outline')}${filler}<text:h text:outline-level="1"><text:bookmark-start text:name="mark"/>Chapter one<text:note><text:note-body><text:p>note text</text:p></text:note-body></text:note></text:h>${filler}`);
      const made = await run(session, 'odt-studio', { files, mode: 'PDF' }), [links, pages] = await ends(made.files[0].bytes, 'Chapter one');
      assert.deepEqual([pages.length, links], [1, [pages[0], pages[0]]]);
      assert.ok(pages[0] > 1);
      assert.equal(made.note, '1 link leads to a place that was not found in the document and is ordinary text in the PDF.');
      const field = (name) => String.raw`{\field{\*\fldinst HYPERLINK "#${name}"}{\fldrslt Go there}}\par `;
      const other = await run(session, 'rtf-converter', { files: file('a.rtf', String.raw`{\rtf1\ansi ${field('Chapter one|outline')}${field('Prices|table')}${'filler\\par '.repeat(60)}\pard\outlinelevel0 Chapter one\par}`, 'application/rtf'), mode: 'PDF' });
      assert.deepEqual(await ends(other.files[0].bytes, 'Chapter one'), [[2], [2]]);
      assert.equal(other.note, made.note);
      const text = '\u845b\u{e0100}\u57ce\u5e02 \u845b\u57ce\u5e02', read = await run(session, 'odt-studio', { files: await written(`<text:p>${text}</text:p>`), mode: 'Text and preview' });
      assert.equal(Buffer.from(read.files[0].bytes).toString(), text + '\n');
    },
  },
  {
    tool: 'pdf-to-png', name: 'a PDF without its end opens in every tool, with the same note',
    async run({ open }) {
      const session = await open({ plainHttp: true }), whole = textPdf(['First sheet', 'Second sheet']);
      const cut = file('cut.pdf', whole.subarray(0, whole.lastIndexOf('xref\n', whole.lastIndexOf('startxref') - 1)));
      const said = /^The end of “cut\.pdf” is missing\. Everything that could be found was used, but pages or parts of them can be missing\./;
      for (const tool of ['pdf-to-text', 'pdf-viewer', 'pdf-to-png', 'pdf-page-counter', 'pdf-page-numbers', 'pdf-extract']) {
        const { note, stats, text } = await run(session, tool, { files: cut });
        assert.match(note, said, tool);
        assert.equal(stats.Pages ?? stats['Total pages'], '2', tool);
        if (tool === 'pdf-to-text') assert.match(text, /First sheet\s+Second sheet/);
      }
      assert.equal((await run(session, 'pdf-to-text', { files: file('whole.pdf', whole) })).note, '');
      assert.match((await session.runTool('pdf-to-text', { files: file('none.pdf', '%PDF-1.7\nnothing') })).error, /^none\.pdf could not be opened\. It is damaged or not a PDF\./);
    },
  },
  {
    tool: 'pdf-fonts', name: 'a font whose letters are drawings has a name in the list',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const drawn = (more) => `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1000 1000] /FontMatrix [.001 0 0 .001 0 0] /CharProcs << /a 20 0 R >> /Encoding << /Type /Encoding /Differences [97 /a] >> /FirstChar 97 /LastChar 97 /Widths [1000] ${more} >>`;
      const fonts = file('fonts.pdf', pdfFile({
        1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 300 200] >>',
        3: '<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R /F4 8 0 R >> >> >>', 4: ['<< >>', 'BT /F1 20 Tf 20 100 Td (a) Tj ET'],
        5: drawn('/Name /NotoColorEmoji'), 6: drawn('/FontDescriptor << /Type /FontDescriptor /FontName /MAAAAA+Emoji /Flags 4 >>'), 7: drawn(''), 8: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', 20: ['<< >>', '1000 0 d0 0 0 500 500 re f'],
      }));
      assert.deepEqual((await run(session, 'pdf-fonts', { files: fonts })).table, [['/NotoColorEmoji (Type 3)', '1'], ['/MAAAAA+Emoji (Type 3)', '1'], ['/F3 (Type 3)', '1'], ['/Helvetica', '1']]);
    },
  },
  {
    tool: 'epub-reader', name: 'the title and the authors of a book stand above its chapters',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const book = async (metadata) => {
        const writer = new ZipWriter(new Uint8ArrayWriter());
        for (const [name, content] of Object.entries({
          'META-INF/container.xml': '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
          'b.opf': `<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">${metadata}</metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>`,
          'a.xhtml': '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>Once upon a time.</p></body></html>',
        })) await writer.add(name, new TextReader(content), { useWebWorkers: false });
        return file('book.epub', await writer.close(), 'application/epub+zip');
      };
      const tales = await book('<dc:title>Märchen &amp; &lt;b&gt;Mehr&lt;/b&gt;</dc:title><dc:creator opf:role="aut">Jacob Grimm</dc:creator><dc:creator opf:role="aut">Wilhelm Grimm</dc:creator><dc:creator opf:role="ill">A. Painter</dc:creator>');
      await run(session, 'epub-reader', { files: tales, mode: 'Read preview' });
      const shown = session.page.locator('.prose-preview');
      assert.equal(await shown.locator('h1').first().innerText(), 'Märchen & <b>Mehr</b>');
      assert.match(await shown.innerText(), /^Märchen & <b>Mehr<\/b>\s+Jacob Grimm, Wilhelm Grimm\s+Chapter 1\s+Once upon a time\./);
      const { text, stats } = await run(session, 'epub-reader', { files: tales, mode: 'Export text' });
      assert.deepEqual([text, stats.Words], ['Märchen & <b>Mehr</b>\nJacob Grimm, Wilhelm Grimm\n\nOnce upon a time.\n', '4']);
      const newer = await book('<dc:title id="s">Series</dc:title><dc:title id="t">Main title</dc:title><meta refines="#t" property="title-type">main</meta><dc:creator id="c">Tr. Anslator</dc:creator><meta refines="#c" property="role">trl</meta><dc:creator>Ann Author</dc:creator>');
      assert.match((await run(session, 'epub-reader', { files: newer, mode: 'Export text' })).text, /^Main title\nAnn Author\n\nOnce/);
      const roles = (id, name, ...list) => `<dc:creator id="${id}">${name}</dc:creator>${list.map((role) => `<meta refines="#${id}" property="role">${role}</meta>`).join('')}`;
      const several = await book(roles('a', 'Ann Both', 'ill', 'aut') + roles('b', 'Bob', 'AUT') + roles('c', 'Tr. Anslator', 'trl'));
      assert.match((await run(session, 'epub-reader', { files: several, mode: 'Export text' })).text, /^Ann Both, Bob\n\nOnce/);
      assert.equal((await run(session, 'epub-reader', { files: await book(''), mode: 'Export text' })).text, 'Once upon a time.\n');
    },
  },
  {
    tool: 'pdf-to-text', name: 'a scan gives no text to the next step of a recipe, and a PDF without form fields none either',
    async run({ open }) {
      const session = await open({ plainHttp: true }), { page } = session;
      await page.goto(session.origin);
      await page.evaluate(() => {
        const step = (id) => ({ id, values: {}, kind: 'auto' }), stored = JSON.parse(localStorage.getItem('localkit:preferences') || '{}');
        localStorage.setItem('localkit:preferences', JSON.stringify({ ...stored, recipes: [{ id: 'c1', title: 'Count a scan', text: 'x', glyph: 'cyan', icon: 'layers', steps: [step('pdf-to-text'), step('word-counter')] }] }));
      });
      await page.goto('about:blank');
      await page.goto(session.origin + '/#/recipes');
      await page.locator('#recipe-files').setInputFiles(scanned(null, null));
      await page.locator('.recipe-row', { hasText: 'Count a scan' }).first().locator('[data-recipe-run]').click();
      await page.waitForFunction(() => /^(?:Done|Failed|Stopped)/m.test(document.querySelector('#recipe-log')?.innerText || ''), null, { timeout: 60000 });
      assert.match((await page.locator('#recipe-log').innerText()), /no selectable text/);
      assert.match((await page.locator('#recipe-result').innerText()).replace(/\s+/g, ' '), /Words:? 0 Characters:? 0 /);
      const { text, note } = await run(session, 'pdf-form-filler', { files: scanned('Cover') });
      assert.deepEqual([text, note], ['', 'This PDF has no AcroForm fields to fill.']);
    },
  },
  {
    tool: 'pdf-to-text', name: 'a page whose text stands in form fields or in notes is not called blank',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const look = (words) => ['<< /Type /XObject /Subtype /Form /BBox [0 0 300 20] /Resources << /Font << /Helv 7 0 R >> >> >>', `BT /Helv 12 Tf 2 5 Td (${words}) Tj ET`];
      const over = (more, rect = '20 100 320 120') => `<< /Type /Annot /DA (/Helv 12 Tf 0 g) /AP << /N 8 0 R >> /Rect [${rect}] /F 4 ${more} >>`;
      const name = '/Subtype /Widget /FT /Tx /T (n) /V (Filled in name)';
      const made = (annotation, content = '') => file('over.pdf', pdfFile({
        1: `<< /Type /Catalog /Pages 2 0 R ${/Widget/.test(annotation) ? '/AcroForm << /Fields [20 0 R] /DR << /Font << /Helv 7 0 R >> >> /DA (/Helv 12 Tf 0 g) >>' : ''} >>`, 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 600 200] >>',
        3: '<< /Type /Page /Parent 2 0 R /Resources << >> /Contents 4 0 R /Annots [20 0 R] >>', 4: ['<< >>', content], 7: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', 8: look('Filled in name'), 20: annotation,
      }));
      const field = made(over(name));
      assert.match(execFileSync('pdftotext', ['-', '-'], { input: field.buffer }).toString(), /Filled in name/);
      for (const [pdf, said] of [
        [field, 'Page 1 has no selectable text. What it shows stands in form fields. PDF Form Inspector lists them with their values.'],
        [made(over('/Subtype /FreeText /Contents (Filled in name)')), 'Page 1 has no selectable text. What it shows was put on it later, such as a text, a stamp or a drawing. OCR Studio can read text in it.'],
        [made(over(name), scan), 'Page 1 has no selectable text. It is probably a picture, such as a scan. OCR Studio can read it. PDF Form Inspector lists the form fields with their values.'],
        // The page shows an icon of a sticky note, but not its text.
        [made(over('/Subtype /Text /Contents (Read me)', '20 100 40 120')), 'Page 1 has no selectable text. It holds only comments. A PDF reader opens their text.'],
        // Fields and notes can be hidden from every page or from the screen.
        ...[2, 32].flatMap((flag) => [name, '/Subtype /FreeText /Contents (Filled in name)'].map((kind) => [made(over(kind).replace('/F 4', `/F ${flag}`)), 'Page 1 has no selectable text. It is blank.'])),
        // Nobody sees a link without a frame or a signature without a size.
        [made(over('/Subtype /Link /Border [0 0 0]')), 'Page 1 has no selectable text. It is blank.'], [made(over('/Subtype /Widget /FT /Sig /T (s)', '0 0 0 0')), 'Page 1 has no selectable text. It is blank.'],
      ]) assert.equal((await run(session, 'pdf-to-text', { files: pdf })).note, said);
      assert.match((await run(session, 'pdf-form-inspector', { files: field })).text, /Filled in name/);
    },
  },
  {
    tool: 'pdf-page-counter', name: 'a PDF for fast web view without its end gets the note as well',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const whole = pdfFile(Object.fromEntries([[1, '<< /Type /Catalog /Pages 2 0 R >>'], [2, '<< /Type /Pages /Count 40 /Kids [' + Array.from({ length: 40 }, (_, i) => `${i + 3} 0 R`).join(' ') + '] /MediaBox [0 0 300 200] >>'], ...Array.from({ length: 40 }, (_, i) => [i + 3, `<< /Type /Page /Parent 2 0 R /Note (${'x'.repeat(200)}) >>`])]), '/Root 1 0 R', { fastView: true });
      const cut = file('fast.pdf', whole.subarray(0, Math.floor(whole.length * .8)));
      assert.match((await run(session, 'pdf-page-counter', { files: cut })).note, /^The end of “fast\.pdf” is missing\./);
      assert.equal((await run(session, 'pdf-page-counter', { files: file('fast.pdf', whole) })).note, '');
      assert.equal((await run(session, 'pdf-page-counter', { files: file('fast.pdf', Buffer.concat([whole, Buffer.alloc(5000)])) })).note, '');
    },
  },
  {
    tool: 'images-to-pdf', name: 'a JPEG without its end is named, also as the cover of a book and as a logo, and a photo is known by its content',
    async run({ open }) {
      const session = await open({ plainHttp: true }), whole = execFileSync('magick', ['-seed', '3', '-size', '600x400', 'plasma:tan-blue', '-quality', '90', 'jpg:-'], { maxBuffer: 1e8 });
      const picture = (buffer) => file('photo.jpg', buffer, 'image/jpeg'), half = picture(whole.subarray(0, whole.length >> 1));
      // Firefox makes the missing part white, and that could be paper. macOS fills it too.
      const said = process.env.ENGINE === 'firefox' || onMac ? 'The file is cut off, so a part of the picture can be missing or blurred.' : 'The file is cut off or damaged, so a part of the picture is missing.';
      assert.equal((await run(session, 'images-to-pdf', { files: half })).note, said);
      assert.equal((await run(session, 'images-to-pdf', { files: picture(whole) })).note, '');
      assert.equal((await run(session, 'epub-builder', { cover: half })).note, said);
      assert.match((await run(session, 'rtf-converter', { files: file('a.rtf', '{\\rtf1 Text\\par}', 'application/rtf'), mode: 'PDF', logoImage: half })).note, new RegExp(said));
      // A photo goes into the PDF as JPEG and a drawing as PNG, whatever their names say.
      const drawing = execFileSync('magick', ['-size', '80x60', 'xc:red', 'png:-']), stored = async (chosen) => /DCTDecode/.test(Buffer.from((await run(session, 'images-to-pdf', { files: chosen })).files[0].bytes).toString('latin1'));
      assert.deepEqual([await stored(file('IMG_1.jpg', heicSample, 'image/jpeg')), await stored(file('photo.heic', heicSample, '')), await stored(file('photo.heic', drawing, 'image/heic'))], [true, true, false]);
    },
  },
  {
    tool: 'rtf-converter', name: 'PDFs from RTF and ODT show what is struck through, raised and bold, and their links work',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const source = (strike) => file('price.rtf', String.raw`{\rtf1\ansi The price is {\strike${strike} 100} 80 Euro, x{\super 2}, see {\field{\*\fldinst HYPERLINK "https://example.com/a"}{\fldrslt our shop}} or {\field{\*\fldinst HYPERLINK "other.rtf"}{\fldrslt this}}.\par}`, 'application/rtf');
      const converted = async (strike) => run(session, 'rtf-converter', { files: source(strike), mode: 'PDF' });
      const struck = await converted(''), plain = await converted(0);
      assert.equal(struck.stats.Words, plain.stats.Words);
      assert.equal(struck.note, '1 link to another file is ordinary text in the PDF.');
      const text = (bytes) => execFileSync('pdftotext', ['-', '-'], { input: Buffer.from(bytes) }).toString();
      assert.match(text(struck.files[0].bytes), /The price is 100 80 Euro, x\s*2\s*, see our shop or this\./);
      // The only difference is a dark line across the number.
      const [a, b] = [struck, plain].map(({ files }) => render(Buffer.from(files[0].bytes), 1)), rows = new Map();
      for (let i = 0; i < a.pixels.length; i += 3) if (a.pixels[i] + 60 < b.pixels[i]) { const row = Math.floor(i / 3 / a.width); rows.set(row, (rows.get(row) || 0) + 1); }
      assert.ok(rows.size >= 1 && rows.size <= 3 && Math.max(...rows.values()) >= 8, JSON.stringify([...rows]));
      const addresses = async (bytes) => (await PDFDocument.load(bytes)).getPages().flatMap((page) => page.node.Annots()?.asArray().map((ref) => page.doc.context.lookup(ref).lookup(PDFName.of('A'))?.lookup(PDFName.of('URI')).decodeText()) || []);
      assert.deepEqual(await addresses(struck.files[0].bytes), ['https://example.com/a']);
      assert.match((await run(session, 'rtf-converter', { files: source(''), mode: 'Text' })).note, /^Some text is struck through in the file\./);
      assert.equal((await run(session, 'rtf-converter', { files: source(0), mode: 'Text' })).note, '');

      const writer = new ZipWriter(new Uint8ArrayWriter()), names = ['office', 'text', 'style'].map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`).join(' ');
      await writer.add('content.xml', new TextReader(`<office:document-content ${names} xmlns:xlink="http://www.w3.org/1999/xlink"><office:automatic-styles><style:style style:name="S" style:family="text"><style:text-properties style:text-line-through-style="solid"/></style:style></office:automatic-styles><office:body><office:text><text:p>Now <text:span text:style-name="S">100</text:span> 80 at <text:a xlink:href="https://example.com/b">our shop</text:a></text:p></office:text></office:body></office:document-content>`), { useWebWorkers: false });
      const odt = file('price.odt', await writer.close(), 'application/vnd.oasis.opendocument.text'), made = await run(session, 'odt-studio', { files: odt, mode: 'PDF' });
      assert.deepEqual(await addresses(made.files[0].bytes), ['https://example.com/b']);
      assert.equal(made.stats.Words, '6');
      const read = await run(session, 'odt-studio', { files: odt, mode: 'Text and preview' });
      assert.equal(Buffer.from(read.files[0].bytes).toString(), 'Now 100 80 at our shop\n');
      assert.match(read.note, /^Some text is struck through/);
    },
  },
  {
    tool: 'pdf-sign', name: 'a place outside of the page is named with its page, and nothing is given out without the addition',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const one = file('one.pdf', textPdf([{ text: 'Page', size: [300, 200] }])), sizes = file('sizes.pdf', textPdf([{ text: 'Small', size: [300, 200] }, { text: 'Large', size: [900, 900] }]));
      const picture = { name: 'dot.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') };
      const wide = (left) => `Left ${left} lies outside page 1, which is 300 points wide.`, high = 'Top 1000 lies outside page 1, which is 200 points high.';
      for (const [tool, values, message] of [
        ['pdf-sign', { x: 1000, y: 20, label: 'Jo' }, wide(1000)], ['pdf-sign', { x: 20000, y: 20, label: 'Jo' }, wide(20000)], ['pdf-sign', { x: 20, y: 1000, label: 'Jo' }, high],
        ['pdf-sign', { x: 1000, y: 20, overlay: picture }, wide(1000)], ['pdf-annotate', { x: 20000, y: 20, label: 'Jo' }, wide(20000)], ['pdf-annotate', { action: 'Highlight', x: 20000, y: 1000 }, `${wide(20000)} ${high}`],
        ['pdf-annotate', { action: 'Rectangle', x: 299.8, y: 20 }, 'Left 299.8 lies at the edge of page 1, which is 300 points wide.'], ['pdf-add-date', { x: 1000, y: 20 }, wide(1000)],
        ['pdf-editor', { action: 'Text', x: 1000, y: 20 }, wide(1000)], ['pdf-studio', { action: 'Replace text', x: 1000, y: 20 }, wide(1000)],
      ]) {
        const { error, files } = await session.runTool(tool, { files: one, ...values });
        assert.deepEqual([error, files?.length || 0], [message, 0], `${tool} ${JSON.stringify({ ...values, overlay: undefined })}`);
      }
      // Where the place fits on some of the pages, these are changed and the others are named.
      const some = await run(session, 'pdf-sign', { files: sizes, x: 700, y: 20, label: 'Jo' });
      assert.match(some.note, /^The chosen place lies outside page 1, so nothing was added there\./);
      assert.deepEqual([1, 2].map((page) => difference(render(some.files[0].bytes, page), render(sizes.buffer, page)) > 0), [false, true]);
      // Actions without a place do not look at it, and a word that is cut off on the right names this edge.
      assert.equal((await run(session, 'pdf-editor', { files: one, action: 'Rotate', x: 1000, y: 20 })).note, '');
      assert.match((await run(session, 'pdf-add-date', { files: one, x: 297, y: 5, size: 10 })).note, /^Some text runs over the right edge on page 1\./);
      assert.equal((await run(session, 'pdf-add-date', { files: one, x: 36, y: 36 })).note, '');
      // The preview says it before anything is made.
      const page = await session.openTool('pdf-sign');
      await page.locator('#tool-form input[type=file]').first().setInputFiles(one);
      await page.locator('#tool-form [name=x]').fill('1000');
      await page.locator('#tool-form [name=label]').fill('Jo');
      await page.locator('[data-tool-preview]').click();
      await page.getByText(wide(1000)).first().waitFor();
    },
  },
  {
    tool: 'pdf-crop', name: 'every tool that takes a place as numbers says when it lies outside of the page, picture or video',
    async run({ open, fixtures }) {
      const session = await open({ plainHttp: true });
      const video = `${await fixtures()}/video.mp4`, picture = { name: 'white.png', mimeType: 'image/png', buffer: execFileSync('magick', ['-size', '300x200', 'xc:white', 'png:-']) };
      const page = file('page.pdf', textPdf(['Page']));
      for (const [tool, [values, said]] of Object.entries(outsidePlaces)) {
        const { error, note } = await session.runTool(tool, { files: tool.startsWith('pdf') ? page : tool.startsWith('video') ? video : picture, ...values });
        assert.match(error || note || '', said, tool);
      }
    },
  },
  {
    tool: 'photo-editor', name: 'an overlay or annotation outside of the picture is named, in the preview too',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const drawn = (name, size, color) => ({ name, mimeType: 'image/png', buffer: execFileSync('magick', ['-size', size, `xc:${color}`, 'png:-']) });
      const files = drawn('white.png', '300x200', 'white'), layers = drawn('red.png', '40x40', 'red');
      const overlay = 'Overlay left 5000 lies outside the picture, which is 300 pixels wide. The overlay was not added.', shape = 'Annotation top 5000 lies outside the picture, which is 200 pixels high. The annotation was not added.';
      for (const [values, note, inked] of [
        [{ layers, layerX: 5000 }, overlay, false], [{ shape: 'Ellipse', shapeY: 5000 }, shape, false], [{ layers, layerX: 5000, shape: 'Line', shapeY: 5000 }, `${overlay} ${shape}`, false],
        [{ layers, layerX: 299 }, '', true], [{ shape: 'Rectangle', shapeX: 310, stroke: 50 }, '', true], [{ layers, layerX: 5000, shape: 'Line' }, overlay, true],
        // The size after the cut counts.
        [{ layers, layerX: 150, cropWidth: 100, cropHeight: 100 }, 'Overlay left 150 lies outside the picture, which is 100 pixels wide. The overlay was not added.', false],
      ]) {
        const result = await run(session, 'photo-editor', { files, layerX: 20, shape: 'None', shapeX: 30, shapeY: 30, stroke: 4, cropWidth: 0, cropHeight: 0, ...values }), what = JSON.stringify({ ...values, layers: undefined });
        assert.equal(result.note, note, what);
        assert.equal(hasInk(readPicture(result.files[0].bytes)), inked, what);
      }
      await session.page.locator('[data-tool-preview]').click();
      await session.page.getByText('The overlay was not added. Preview only.').first().waitFor();
    },
  },
];
