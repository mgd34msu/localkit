import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { Uint8ArrayReader, TextReader, TextWriter, Uint8ArrayWriter, ZipReader, ZipWriter } from '@zip.js/zip.js';

// Runs a program on a file with these bytes.
function run(program, options, bytes, last = []) {
  const folder = mkdtempSync(join(tmpdir(), 'localkit-doc-'));
  try {
    writeFileSync(join(folder, 'a'), bytes);
    return execFileSync(program, [...options, join(folder, 'a'), ...last], { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  } finally { rmSync(folder, { recursive: true, force: true }); }
}
const squeeze = (value) => value.replace(/\s+/g, ' ').trim();
// The text of the first PDF of a result, after a check of the file.
function pdfText(result) {
  assert.equal(result.error, undefined);
  run('qpdf', ['--check'], result.files[0].bytes);
  return squeeze(run('pdftotext', ['-layout'], result.files[0].bytes, ['-']));
}
// Every word has to lie on its page. `edge` is the smallest distance to the left and right side, `below` what the lower ends of
// letters may take below the page.
function assertInside(result, edge = 0, below = 1) {
  const words = [...run('pdftotext', ['-bbox'], result.files[0].bytes, ['-']).matchAll(/<page width="([\d.]+)" height="([\d.]+)">|<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([^<]*)</g)];
  let page;
  for (const [, width, height, left, top, right, bottom, word] of words) {
    if (width) { page = [+width, +height]; continue; }
    assert.ok(+left >= edge && +right <= page[0] - edge && +top >= -1 && +bottom <= page[1] + below, `“${word}” at ${left} to ${right} of ${page[0]}, ${top} to ${bottom} of ${page[1]}`);
  }
}
const sheet = (name, source) => ({ name, mimeType: 'application/rtf', buffer: Buffer.from(source, 'latin1') });
async function odt(body, styles = '') {
  const names = ['office', 'text', 'table', 'style'].map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`).join(' ');
  const writer = new ZipWriter(new Uint8ArrayWriter());
  await writer.add('mimetype', new TextReader('application/vnd.oasis.opendocument.text'), { level: 0, useWebWorkers: false });
  await writer.add('content.xml', new TextReader(`<?xml version="1.0" encoding="UTF-8"?><office:document-content ${names} xmlns:dc="http://purl.org/dc/elements/1.1/"><office:automatic-styles>${styles}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`), { useWebWorkers: false });
  return { name: 'letter.odt', mimeType: 'application/vnd.oasis.opendocument.text', buffer: Buffer.from(await writer.close()) };
}
const paragraphs = (...lines) => lines.map((line) => `<text:p>${line}</text:p>`).join('');
async function entriesOf(bytes) {
  const reader = new ZipReader(new Uint8ArrayReader(new Uint8Array(bytes)));
  const entries = await reader.getEntries(), texts = {};
  for (const entry of entries) texts[entry.filename] = await entry.getData(new TextWriter(), { useWebWorkers: false });
  await reader.close();
  return { names: entries.map((entry) => entry.filename), texts };
}
const wide = 'https://example.com/' + 'a-very-long-address-without-any-space/'.repeat(8);
const capitals = 'THIS WHOLE PARAGRAPH IS WRITTEN IN WIDE CAPITAL LETTERS WWWW MMMM WWWW MMMM '.repeat(4);
const mixed = 'It’s “quoted” – 5 € … Привет мир, Ελληνικά, Łódź, Nguyễn';

async function blankPDF(fields) {
  const document = await PDFDocument.create(), page = document.addPage([500, 500]);
  page.drawText('Base page');
  if (fields) {
    const form = document.getForm(), who = form.createTextField('who'), note = form.createTextField('note'), city = form.createDropdown('city');
    note.enableMultiline();
    for (const [i, field] of [who, city, note].entries()) { field.addToPage(page, { x: 30, y: 430 - i * 50 - (i === 2 ? 60 : 0), width: 300, height: i === 2 ? 90 : 24 }); field.setFontSize(0); }
    city.addOptions(['Łódź', 'Oslo']);
  }
  return { name: 'base.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save({ updateFieldAppearances: false })) };
}

export const checks = [
  {
    tool: 'odt-studio',
    name: 'LK-129 LK-476 ODT to PDF keeps every letter and stays on the page',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const file = await odt(paragraphs(mixed, wide, capitals));
      const result = await session.runTool('odt-studio', { files: file, mode: 'PDF', docTitle: 'A long title that needs more than a single line of the page, Заголовок '.repeat(3), headerText: 'Header words '.repeat(20), footerText: 'Footer words '.repeat(20), watermarkText: 'Черновик' });
      const text = pdfText(result);
      assert.ok(text.includes(mixed), text);
      // The letters of the watermark can lie between two lines.
      assert.ok(text.replace(/[^!-~]/g, '').includes(wide), 'the address is complete');
      assert.equal(text.match(/CAPITAL/g).length, 4);
      assert.ok(text.replace(/\s/g, '').includes('Заголовок'));
      assert.doesNotMatch(text, /\?/);
      assertInside(result, 10);
    },
  },
  {
    tool: 'rtf-converter',
    name: 'LK-129 LK-476 RTF to PDF keeps every letter and stays on the page',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const code = (text) => Array.from(text, (char) => (char < '\x7f' ? char : `\\u${char.charCodeAt(0)}?`)).join('');
      const result = await session.runTool('rtf-converter', { files: sheet('letter.rtf', `{\\rtf1\\ansi ${code(mixed)}\\par ${wide}\\par ${capitals}\\par}`), mode: 'PDF', watermarkText: 'Черновик' });
      const text = pdfText(result);
      assert.ok(text.includes(mixed), text);
      assert.ok(text.replace(/[^!-~]/g, '').includes(wide));
      assert.equal(text.match(/CAPITAL/g).length, 4);
      assertInside(result, 10);
    },
  },
  {
    tool: 'rtf-converter',
    name: 'LK-213 LK-214 replacement characters, hidden groups, quotes and tables',
    async run({ open }) {
      const session = await open();
      const source = String.raw`{\rtf1\ansi\ansicpg1252{\*\generator LibreOffice;}{\info{\upr{\title x}{\*\ud{\title x}}}}It\u8217\'92s caf\u233\'e9 \u1055\'3f\u1088\'3f\u1080\'3f\par
{\field{\*\fldinst{HYPERLINK "https://example.com/p"}}{\fldrslt{the link}}} Don\rquote t\par
\trowd\cellx1000\cellx2000\intbl Name\cell Amount\cell\row\trowd\cellx1000\cellx2000\intbl Rent\cell 1200\cell\row\pard end\par}`;
      const result = await session.runTool('rtf-converter', { files: sheet('a.rtf', source) });
      assert.equal(result.text.trim().replace(/\n+/g, '\n'), 'It’s café При\nthe link Don’t\nName\tAmount\nRent\t1200\nend');
      assert.equal(result.files[0].bytes.toString(), result.text);
    },
  },
  {
    tool: 'rtf-converter',
    name: 'LK-215 LK-626 files of Word and WordPad, and a message when there is no text',
    async run({ open }) {
      const session = await open();
      const word = String.raw`{\rtf1\adeflang1025\ansi\ansicpg1251\uc1\themelang1049\themelangfe0{\fonttbl{\f0\fcharset204 Arial;}}{\header{\*\shppict{\pict\pngblip 89504e47}}{\nonshppict{\pict 0102}}\par}\f0 \'cf\'f0\'e8\'e2\'e5\'f2\par}`;
      const result = await session.runTool('rtf-converter', { files: sheet('b.rtf', word) });
      assert.equal(result.text.trim(), 'Привет');
      assert.equal(result.stats.Words, '1');
      const empty = await session.runTool('rtf-converter', { files: sheet('c.rtf', '{\\rtf1 }') });
      assert.equal(empty.error, 'No readable text was found in this RTF file.');
      const other = await session.runTool('rtf-converter', { files: sheet('d.rtf', 'plain') });
      assert.equal(other.error, 'This file does not start with {\\rtf. It may not be an RTF file.');
    },
  },
  {
    tool: 'rtf-converter',
    name: 'LK-214 text hidden by a style is left out and mentioned, signs stored as a field are shown',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const source = String.raw`{\rtf1\ansi{\stylesheet{\s0 Normal;}{\s32\sbasedon0\v HidA;}{\s33\sbasedon32\b HidB;}{\*\cs15\v HidC;}}\pard\plain\s33\b SECRET one\par\pard\plain\s0 a {\cs15\v SECRET two}{\cs15 three}{\field{\*\fldinst SYMBOL 252 \\f "Wingdings" \\s 12}{\fldrslt}}{\field{\*\fldinst SYMBOL 150 \\f "Arial"}{\fldrslt}} b\par}`;
      const result = await session.runTool('rtf-converter', { files: sheet('styles.rtf', source) });
      assert.equal(result.text.trim(), 'a ✓– b');
      assert.match(result.content, /hidden text/);
      const print = await session.runTool('rtf-converter', { files: sheet('styles.rtf', source), mode: 'PDF' });
      assert.match(pdfText(print), /a ?✓ ?– ?b/);
      assert.match(print.content, /hidden text/);
    },
  },
  {
    tool: 'odt-studio',
    name: 'LK-129 signs of the font Wingdings in an ODT file',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const file = await odt('<text:p>Done <text:span text:style-name="W">\uf0fc</text:span> ok</text:p>', '<style:font-face style:name="W1" svg:font-family="Wingdings" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"/><style:style style:name="W" style:family="text"><style:text-properties style:font-name="W1"/></style:style>');
      assert.equal((await session.runTool('odt-studio', { files: file })).text.trim(), 'Done ✓ ok');
      const print = await session.runTool('odt-studio', { files: file, mode: 'PDF' });
      assert.match(pdfText(print), /Done ✓ ok/);
      assert.doesNotMatch(print.content || '', /shows \?/);
    },
  },
  {
    tool: 'odt-studio',
    name: 'LK-625 deleted text and comments are left out, spaces are kept, names of tags stay text',
    async run({ open }) {
      const session = await open();
      const file = await odt(`<text:tracked-changes><text:changed-region><text:deletion><text:p>Deleted words</text:p></text:deletion></text:changed-region></text:tracked-changes><text:p>Start here<office:annotation><dc:creator>Bob</dc:creator><dc:date>2024-01-01T00:00:00</dc:date><text:p>private remark</text:p></office:annotation> end.</text:p><text:p>a<text:s text:c="4"/>b &lt;img src="x"&gt;</text:p><text:p text:style-name="P1">Hidden by its style</text:p><text:section text:name="S" text:display="condition" text:condition="ooow:1==1" text:is-hidden="true"><text:p>Hidden section</text:p></text:section>`,
        '<style:style style:name="Hid" style:family="paragraph"><style:text-properties text:display="none"/></style:style><style:style style:name="P1" style:family="paragraph" style:parent-style-name="Hid"/>');
      const result = await session.runTool('odt-studio', { files: file });
      assert.equal(result.text.trim().replace(/\n+/g, '\n'), 'Start here end.\na    b <img src="x">');
      assert.match(result.content, /comment[^.]*hidden text/);
      assert.equal(await session.page.locator('#result img').count(), 0);
      const wrong = await session.runTool('odt-studio', { files: sheet('no.odt', 'not a zip') });
      assert.equal(wrong.error, '"no.odt" is not an ODT file.');
    },
  },
  {
    tool: 'epub-builder',
    name: 'LK-216 Markdown becomes the text of the book',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const chapters = `# One & "two"\n\n### Sub heading\n\nSee [the site](https://example.com/?a=1&b=2), [next](#three) and \`code\`.<br>Line &nbsp; two\n\n1. first\n2. second\n\n> quote\n\n\`\`\`\n# comment\n\`\`\`\n\n![dot](data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7) ![far](https://example.com/a.png)\n\n<script>alert(1)</script>\n\n# Three\n\nПривет`;
      const result = await session.runTool('epub-builder', { title: 'My Book', chapters });
      assert.equal(result.error, undefined);
      assert.equal(result.stats.Chapters, '2');
      assert.equal(result.files[0].name, 'my-book.epub');
      assert.match(result.content, /1 picture is left out/);
      const { names, texts } = await entriesOf(result.files[0].bytes);
      for (const name of names.filter((item) => /\.(?:xhtml|opf|xml)$/.test(item))) run('xmllint', ['--noout', '--nonet'], Buffer.from(texts[name]));
      const one = texts['OEBPS/chap1.xhtml'];
      for (const part of [/<h1[^>]*>One &amp; "two"<\/h1>/, /<h3[^>]*>Sub heading<\/h3>/, /<a href="https:\/\/example\.com\/\?a=1&amp;b=2">the site<\/a>/, /<a href="chap2\.xhtml#[\w-]+">next<\/a>/, /<code>code<\/code>/, /<ol>\s*<li>first<\/li>\s*<li>second<\/li>/, /<blockquote>/, /<pre><code>#\s?comment/, /<img src="images\/picture1\.gif" alt="dot" ?\/>/]) assert.match(one, part);
      assert.doesNotMatch(one, /<script|far\.png|\[the site\]/);
      assert.ok(names.includes('OEBPS/images/picture1.gif'));
      assert.match(texts['OEBPS/nav.xhtml'], /<a href="chap2\.xhtml">Three<\/a>/);
      assert.match(texts['OEBPS/content.opf'], /href="images\/picture1\.gif" media-type="image\/gif"/);
    },
  },
  {
    tool: 'epub-builder',
    name: 'LK-920 LK-921 every book has its own identifier and name, and a plain first entry',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const found = [];
      for (const title of ['Война и мир', '罪と罰']) {
        const { files } = await session.runTool('epub-builder', { title });
        const { bytes, name } = files[0], { texts } = await entriesOf(bytes);
        found.push([name, texts['OEBPS/content.opf'].match(/<dc:identifier[^>]*>([^<]*)/)[1]]);
        assert.equal(bytes.readUInt32LE(0), 0x04034b50);
        assert.deepEqual([bytes.readUInt16LE(6) & 8, bytes.readUInt16LE(8), bytes.readUInt16LE(26), bytes.readUInt16LE(28)], [0, 0, 8, 0], 'flags, method, length of the name and of the additional field');
        assert.equal(bytes.subarray(30, 58).toString(), 'mimetypeapplication/epub+zip');
      }
      assert.deepEqual(found.map(([name]) => name), ['война-и-мир.epub', '罪と罰.epub']);
      for (const [, id] of found) assert.match(id, /^urn:uuid:[\da-f-]{36}$/);
      assert.notEqual(found[0][1], found[1][1]);
    },
  },
  {
    tool: 'epub-reader',
    name: 'LK-627 LK-628 LK-629 a book with an empty title, a picture and special characters',
    async run({ open }) {
      const session = await open();
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>';
      const files = {
        'META-INF/container.xml': '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="O/b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
        'O/b.opf': '<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><manifest><item id="a" href="text/a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="text/gone.xhtml" media-type="application/xhtml+xml"/><item id="p" href="images/pic.svg" media-type="image/svg+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
        'O/text/a.xhtml': '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title/><script src="s.js"/></head><body><p>snake_case_name [1].</p><p>1986. A year</p><p><img src="../images/pic.svg" alt="pic"/></p></body></html>',
        'O/images/pic.svg': svg,
      };
      const writer = new ZipWriter(new Uint8ArrayWriter());
      for (const [name, content] of Object.entries(files)) await writer.add(name, new TextReader(content), { useWebWorkers: false });
      const book = { name: 'book.epub', mimeType: 'application/epub+zip', buffer: Buffer.from(await writer.close()) };
      const shown = await session.runTool('epub-reader', { files: book });
      assert.match(shown.content, /snake_case_name \[1\]\./);
      assert.match(shown.content, /Not found in the file or empty: chapter 2\./);
      assert.equal(shown.stats.Chapters, '1');
      const picture = session.page.locator('.prose-preview img');
      await session.page.waitForFunction(() => document.querySelector('.prose-preview img')?.complete);
      assert.equal(await picture.evaluate((node) => node.naturalWidth), 20);
      const { text } = await session.runTool('epub-reader', { files: book, mode: 'Export text' });
      assert.match(text, /^snake_case_name \[1\]\.\n\n1986\. A year\n\npic\n/);
    },
  },
  {
    tool: 'pdf-sign',
    name: 'LK-473 signature, watermark, header, date, number and text in any script',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const base = await blankPDF();
      for (const [tool, values, wanted] of [
        ['pdf-sign', { label: 'Łukasz Żak' }, 'ŁukaszŻak'], ['pdf-header-footer', { header: 'Αναφορά', footer: 'Подпись' }, 'Αναφορά'], ['pdf-bates', { prefix: 'ДОК-' }, 'ДОК-000001'],
        ['pdf-editor', { action: 'Text', label: 'Zażółć Привет' }, 'ZażółćПривет'], ['pdf-annotate', { action: 'Text', label: 'Nguyễn' }, 'Nguyễn'],
      ]) {
        const text = pdfText(await session.runTool(tool, { files: base, ...values })).replace(/\s/g, '').normalize('NFC');
        assert.ok(text.includes(wanted) && text.includes('Basepage'), `${tool}: ${text}`);
      }
      const watermark = await session.runTool('pdf-watermark', { files: base, label: 'Черновик' });
      assert.deepEqual(Array.from(pdfText(watermark).replace(/Base page|\s/g, '')).sort().join(''), Array.from('Черновик').sort().join(''));
      // Only letters that the usual font for signatures lacks lead to another one, a tab does not.
      for (const [label, wanted] of [['Mike Müller', /Times-Italic/], ['Mike\tMüller', /Times-Italic/], ['Mike\tŻak', /NotoSans/]]) {
        const signed = await session.runTool('pdf-sign', { files: base, label });
        assert.match(run('pdffonts', [], signed.files[0].bytes), wanted, label);
        assert.ok(pdfText(signed).includes(label.replace('\t', ' ')), label);
      }
    },
  },
  {
    tool: 'pdf-sign',
    name: 'LK-473 LK-476 a signature that runs over the edge is broken or named, in both of its fonts',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const base = await blankPDF();
      for (const label of ['Łukasz Żak', 'Mike Müller']) {
        const low = await session.runTool('pdf-sign', { files: base, label, x: 50, y: 490, size: 28 });
        assert.match(low.content || '', /Some text runs over the bottom edge on page 1\./, label);
        const high = await session.runTool('pdf-sign', { files: base, label, x: 50, y: 400, size: 28 });
        assert.doesNotMatch(high.content || '', /bottom edge/, label);
      }
      const long = 'a.very.long.name.without.any.space.in.it@mail.example.com';
      const result = await session.runTool('pdf-sign', { files: base, label: long, x: 50, y: 200, size: 28 });
      assert.ok(pdfText(result).replace(/\s/g, '').includes(long));
      // The text of the page itself stands on its lower edge.
      assertInside(result, 0, 6);
    },
  },
  {
    tool: 'images-to-pdf',
    name: 'LK-473 LK-476 titles and footers of pictures in any script stay on the page',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const dot = { name: 'a.gif', mimeType: 'image/gif', buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64') };
      const long = 'Фото из отпуска, a long title that goes on for more than one line of the page '.repeat(3);
      const result = await session.runTool('images-to-pdf', { files: dot, title: long, footer: 'Подпись ' + long.repeat(2) });
      const text = pdfText(result);
      assert.equal(result.stats.Pages, '2');
      // Three times in the title, and six times below each of the two pages.
      assert.equal(text.match(/Фото/g).length, 15);
      assertInside(result, 20);
    },
  },
  {
    tool: 'pdf-form-filler',
    name: 'LK-473 form values in any script, filled and made part of the page',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const base = await blankPDF(true);
      const filled = await session.runTool('pdf-form-filler', { files: base, valuesToFill: 'who=Анна Żak\ncity=Łódź\nnote=Это довольно длинный текст, который занимает в поле несколько строк.' });
      assert.match(pdfText(filled), /Анна Żak[\s\S]*Łódź[\s\S]*Это довольно[\s\S]*строк\./);
      const form = (await PDFDocument.load(filled.files[0].bytes)).getForm();
      assert.equal(form.getTextField('who').getText(), 'Анна Żak');
      const flat = await session.runTool('pdf-flatten', { files: { name: 'filled.pdf', mimeType: 'application/pdf', buffer: filled.files[0].bytes } });
      assert.match(pdfText(flat), /Анна Żak[\s\S]*Łódź[\s\S]*строк\./);
      assert.doesNotMatch(flat.content, /could not be drawn/);
      const single = await session.runTool('pdf-editor', { files: base, action: 'Fill form field', formField: 'who', label: 'Анна' });
      assert.match(pdfText(single), /Анна/);
    },
  },
];
