import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { statedTexts } from '../../src/shared/pdf-erase.js';
import { readOdt } from '../../src/shared/odt.js';
import { pngState } from '../../src/shared/pdf-image.js';
import { checkEnd, isCutOff } from '../../src/shared/pdf-open.js';
import { openPdf } from '../../src/shared/pdf-pages.js';
import { hasLetters, pageStrings, readPage, usualLetters } from '../../src/shared/pdf-reading.js';
import { besideArea } from '../../src/shared/place.js';
import { readRtf } from '../../src/shared/rtf.js';
import { blocksForPDF, blocksMarkup, blocksText, blocksWords } from '../../src/shared/text-blocks.js';
import { textStyles, withoutMarks } from '../../src/shared/text-styles.js';
import { pdfFile, textPdf } from '../verification/pdf-samples.mjs';
import { scriptLines, scriptsText, stated, writtenPdf } from '../verification/pdf-script-samples.mjs';
import { outsidePlaces } from '../verification/places.mjs';
import './asset-urls.mjs';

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

test('a PDF for fast web view, or one that was changed later, has an end in its middle too', () => {
  const cut = (bytes) => { const file = {}; checkEnd(file, new Uint8Array(bytes)); return isCutOff(file); };
  const objects = { 1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 300 200] >>', 3: '<< /Type /Page /Parent 2 0 R >>', 4: `<< /Linearized 1 /More (${'x'.repeat(6000)}) >>` };
  const whole = pdfFile(objects), fast = pdfFile(objects, '/Root 1 0 R', { fastView: true });
  assert.deepEqual([cut(whole), cut(fast)], [false, false]);
  for (const share of [.3, .6, .95, .999]) assert.equal(cut(fast.subarray(0, Math.floor(fast.length * share))), true, `${share} of the file`);
  const changed = Buffer.concat([whole, Buffer.from('5 0 obj\n(new)\nendobj\nxref\n0 1\n0000000000 65535 f \n')]);
  assert.equal(cut(changed), true);
  assert.equal(cut(Buffer.concat([changed, Buffer.from('trailer\n<< >>\nstartxref\r\n120\r\n%%EOF')])), false);
  // The number or the last mark is missing.
  for (const gone of [6, 7, 9]) assert.equal(cut(whole.subarray(0, whole.length - gone)), true, `without the last ${gone} bytes`);
  // Bytes that a server or a disk has added are no part of the file.
  for (const more of [Buffer.alloc(9000), Buffer.from('<!-- served in 12 ms -->\n'.repeat(400))]) assert.equal(cut(Buffer.concat([whole, more])), false);
  // The file ends exactly behind its first page.
  const front = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Linearized 1 /L 90000 >>\nendobj\ntrailer\n<< >>\nstartxref\n0\n%%EOF\n');
  assert.equal(cut(front), true);
});

// Texts as [text, style] with only the settings that are on.
const shown = (styles, text) => styles.split(text).map(({ text, style }) => [text, Object.fromEntries(Object.entries(style).filter(([, value]) => value))]);
const rtf = (source, styles) => readRtf(Buffer.from(`{\\rtf1\\ansi ${source}}`, 'latin1'), styles);
const plainText = (blocks) => withoutMarks(blocksText(blocks)).trim();

test('RTF for a PDF: struck-out, raised, bold and linked text is marked, and counts and plain texts stay the same', () => {
  const source = String.raw`The price is {\strike 100} 80 Euro, x{\super 2}, H{\sub 2}O, {\b bold \i both\b0  one}{\ul line}{\uldb two}{\ulnone none}{\striked1 gone}{\b\plain not}.\par`;
  const styles = textStyles(), { blocks, struck } = rtf(source, styles), [{ text }] = blocks;
  const word = (part) => shown(styles, text).find(([own]) => own.includes(part))[1];
  assert.deepEqual([word('100'), word('80 Euro'), word('bold'), word('both'), word('one'), word('gone'), word('not')], [{ strike: true }, {}, { bold: true }, { bold: true, italic: true }, { italic: true }, { strike: true }, {}]);
  assert.deepEqual(shown(styles, text).filter(([, { rise }]) => rise).map(([own, style]) => [own, style.rise]), [['2', 'super'], ['2', 'sub']]);
  assert.deepEqual([word('line'), word('two'), word('none')], [{ underline: true }, { underline: true }, {}]);
  assert.equal(struck, 2);
  const plain = rtf(source).blocks;
  assert.equal(plain[0].text, 'The price is 100 80 Euro, x2, H2O, bold both onelinetwononegonenot.');
  assert.equal(blocksWords(blocks), blocksWords(plain));
  assert.equal(withoutMarks(blocksText(blocks)), blocksText(plain));
});

test('RTF for a PDF: raised letters as LibreOffice writes them, initials, characters in two parts, tabs, cells and footnotes', () => {
  const read = (source) => { const styles = textStyles(), { blocks } = rtf(source, styles); return blocks.map(({ text, rows }) => (rows ? rows.map((row) => row.map(({ text }) => shown(styles, text))) : shown(styles, text))); };
  const strike = { strike: true }, sup = { rise: 'super' };
  assert.deepEqual(read(String.raw`\pard\plain x{{\*\updnprop8000}\up8 2} H{{\*\updnprop8000}\dn2 2}{\up0 O}\par`), [[['x', {}], ['2', sup], [' H', {}], ['2', { rise: 'sub' }], ['O', {}]]]);
  assert.deepEqual(read(String.raw`\pard\dropcapli3\dropcapt1\dn9 T\par\pard\plain his\par`), [[['T', {}]], [['his', {}]]]);
  assert.deepEqual(read(String.raw`{\strike \u-10179?\u-8704?e\u769?}\'e9\par`), [[['😀e\u0301', strike], ['é', {}]]]);
  assert.deepEqual(read(String.raw`a\tab{\strike b\tab c}\par`), [[['a\t', {}], ['b\tc', strike]]]);
  assert.deepEqual(read(String.raw`\trowd\cellx1000\cellx2000\intbl Tea\cell{\strike 5} 4\cell\row\pard end\par`), [[[[['Tea', {}]], [['5', strike], [' 4', {}]]]], [['end', {}]]]);
  assert.deepEqual(read(String.raw`One{\super {\footnote small {\b print}}}\par`), [[['One', {}], ['[1]', sup]], [['[1] small ', {}], ['print', { bold: true }]]]);
  // Word and LibreOffice show letters without a setting that only their style has. The bold of Arabic letters has its own word.
  assert.deepEqual(read(String.raw`{\stylesheet{\s1\b\strike S;}{\*\cs2\i C;}}\pard\plain\s1 a {\cs2 b}\par\pard\plain\rtlch\ab x \ltrch y\par`), [[['a b', {}]], [['x', { bold: true }], [' y', {}]]]);
});

test('RTF for a PDF: links to addresses and places are kept, and links to other files are counted', () => {
  const styles = textStyles(), link = (code, text) => String.raw`{\field{\*\fldinst{ ${code} }{\*\datafield 00}}{\fldrslt{\cs1\ul ${text}}}}`;
  const { blocks, links } = rtf(String.raw`${link('HYPERLINK "https://example.com/a?b=1" \\\\o "A tip"', 'shop')} ${link('HYPERLINK "https://example.com/" \\\\l "part"', 'part')} ${link('HYPERLINK  \\\\l "_Toc1"', 'below')} ${link('HYPERLINK "#later"', 'later')} ${link('HYPERLINK "C:\\\\\\\\dir\\\\\\\\other.doc"', 'file')} ${link('PAGEREF _Toc1 \\\\h', '7')}\par
{\*\bkmkstart _Toc1}{\*\bkmkend _Toc1}\par\outlinelevel0 Head\par\pard\trowd\cellx1000\intbl{\*\bkmkstart later}Cell{\*\bkmkend later}\cell\row\pard`, styles);
  assert.deepEqual(shown(styles, blocks[0].text).filter(([text]) => text.trim()).map(([text, { link }]) => [text.trim(), link]),
    [['shop', 'https://example.com/a?b=1'], ['part', 'https://example.com/#part'], ['below', '#_Toc1'], ['later', '#later'], ['file 7', undefined]]);
  assert.equal(links, 1);
  assert.deepEqual(blocksForPDF(blocks).map(({ type, ids }) => [type, ids]), [[undefined, undefined], ['heading', ['_Toc1']], ['table', ['later']]]);
  assert.deepEqual(rtf(String.raw`{\*\bkmkstart b}Text{\*\bkmkend b}\par`).blocks, [{ text: 'Text' }]);
});

const { DOMParser } = createRequire(createRequire(import.meta.url).resolve('mammoth'))('@xmldom/xmldom');
const names = [...['office', 'text', 'table', 'style'].map((name) => [name, name]), ['draw', 'drawing'], ['svg', 'svg-compatible'], ['fo', 'xsl-fo-compatible']].map(([name, space]) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${space}:1.0"`).join(' ');
const odt = (body, styles = '') => new DOMParser().parseFromString(`<office:document-content ${names} xmlns:xlink="http://www.w3.org/1999/xlink"><office:automatic-styles>${styles}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`, 'text/xml');
const link = (href, text = 'go') => `<text:p><text:a xlink:href="${href}">${text}</text:a></text:p>`;
const footnote = '<text:note><text:note-body><text:p>note text</text:p></text:note-body></text:note>';
// The texts of the blocks that each link leads to
const ends = (blocks) => Object.fromEntries(blocks.flatMap(({ ids = [], text, rows }) => ids.map((id) => [id, rows ? 'table' : withoutMarks(text)])));

test('ODT and RTF as text: the signs that choose the form of a Japanese character stay', () => {
  const text = '\u845b\u{e0100}\u57ce\u5e02 \u845b\u57ce\u5e02', { blocks } = readOdt(odt(`<text:p>${text}</text:p>`));
  assert.equal(blocksText(blocks), text + '\n');
  assert.ok(blocksMarkup(blocks).includes(text));
  const written = rtf(String.raw`\uc0 ` + Array.from({ length: text.length }, (_, i) => `\\u${text.charCodeAt(i) << 16 >> 16} `).join('') + String.raw`\par`).blocks;
  assert.equal(blocksText(written), text + '\n');
});

test('ODT for a PDF: a bookmark belongs to the paragraph it stands in, not to a footnote or text box there', () => {
  const read = (body) => ends(readOdt(odt(body), undefined, textStyles()).blocks);
  const box = (text) => `<draw:frame><draw:text-box><text:p>${text}</text:p></draw:text-box></draw:frame>`, mark = (name) => `<text:bookmark-start text:name="${name}"/>`;
  assert.deepEqual(read(`<text:h>${mark('a')}Chapter${footnote}</text:h><text:p>${mark('b')}${box('In it')}Beside</text:p>`), { a: 'Chapter[1]', b: 'Beside' });
  assert.deepEqual(read(`<text:p>${mark('a')}${box('In it')}</text:p><text:p>Next</text:p>`), { a: 'In it' });
  assert.deepEqual(read(`<text:p>${mark('a')}</text:p><text:p>Next</text:p><text:p>${mark('end')}</text:p>`), { a: 'Next', end: 'Next' });
  assert.deepEqual(read(`<text:p>One<text:note><text:note-body><text:p>${mark('n')}small</text:p></text:note-body></text:note></text:p>`), { n: '[1] small' });
});

test('ODT and RTF for a PDF: links lead to headings, tables, sections and frames by name, and those that lead nowhere are counted', () => {
  const head = (level, text) => `<text:h text:outline-level="${level}">${text}</text:h>`, styles = textStyles();
  const wanted = ['Intro|outline', '2.Intro|outline', '1.1.Second part|outline', 'Second%20part%7Coutline', 'Sec|outline', '9.9.Second part|outline', 'With note|outline', 'Prices|table', 'Part|region', 'Box|frame'];
  const { blocks, lost, links } = readOdt(odt(`${[...wanted, 'Nowhere|outline', 'gone'].map((name) => link('#' + name)).join('')}${link('../a.odt')}<text:p text:style-name="H"><text:a xlink:href="#hidden">x</text:a></text:p>${head(1, 'Intro')}${head(2, 'Second <text:span>part</text:span>')}${head(1, 'Intro')}${head(1, 'With note' + footnote)}
<table:table table:name="Prices"><table:table-row><table:table-cell><text:p>a</text:p></table:table-cell></table:table-row></table:table><text:section text:name="Part"><text:p>In the part</text:p></text:section><text:p><draw:frame draw:name="Box"><draw:text-box><text:p>In the box</text:p></draw:text-box></draw:frame>Beside</text:p>`,
  '<style:style style:name="H" style:family="paragraph"><style:text-properties text:display="none"/></style:style>'), undefined, styles);
  assert.deepEqual([lost, links], [2, 1]);
  const at = (name) => blocks.findIndex(({ ids = [] }) => ids.includes(decodeURIComponent(name))), heads = blocks.flatMap(({ heading }, i) => (heading ? [i] : []));
  assert.deepEqual(wanted.slice(0, 7).map((name) => heads.indexOf(at(name))), [0, 2, 1, 1, 1, 1, 3]);
  const { 'Prices|table': table, 'Part|region': part, 'Box|frame': box } = ends(blocks);
  assert.deepEqual([table, part, box], ['table', 'In the part', 'In the box']);
  assert.deepEqual([styles.leads('#Prices|table'), styles.leads('#gone')], [true, false]);

  const field = (address) => String.raw`{\field{\*\fldinst HYPERLINK "${address}"}{\fldrslt go {\b on}}}\par `;
  const read = rtf(String.raw`${field('#Chapter one|outline')}${field('#2.1.Same|outline')}${field('#Prices|table')}${field('other.rtf')}{\field{\*\fldinst HYPERLINK "#gone"}{\fldrslt {\v go}}}\pard\outlinelevel0 Chapter one{\footnote note}\par\outlinelevel1 Same\par\outlinelevel0 Two\par\outlinelevel1 Same\par`, textStyles());
  assert.deepEqual([read.lost, read.links], [1, 1]);
  assert.deepEqual(read.blocks.flatMap(({ heading, ids }) => (heading ? [ids] : [])), [['Chapter one|outline'], undefined, undefined, ['2.1.Same|outline']]);
  assert.equal('lost' in rtf('Text\\par'), false);
});

test('a PNG whose pixels cannot be unpacked from the start is known as damaged', async () => {
  const chunk = (name, data) => { const size = Buffer.alloc(4); size.writeUInt32BE(data.length); return Buffer.concat([size, Buffer.from(name), data, Buffer.alloc(4)]); };
  const head = Buffer.alloc(13), pixels = deflateSync(Buffer.from(Array.from({ length: 40 * 181 }, (_, i) => (i % 181 ? i * i * 31 % 65537 % 251 : 0))));
  head.writeUInt32BE(60, 0); head.writeUInt32BE(40, 4); head.set([8, 2], 8);
  const state = (at) => { const data = Buffer.from(pixels); if (at !== undefined) data[at] ^= 255; return pngState(Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', data), chunk('IEND', Buffer.alloc(0))])); };
  // The last bytes are only a checksum.
  assert.deepEqual([await state(), await state(0), await state(2), await state(pixels.length - 2)], ['whole', 'damaged', 'damaged', 'odd']);
});

test('ODT for a PDF: the formatting of styles, the styles they are based on, and links are marked', () => {
  const style = (name, look, parent = '', family = 'text') => `<style:style style:name="${name}" style:family="${family}" style:parent-style-name="${parent}"><style:text-properties ${look}/></style:style>`;
  const looks = [style('S', 'style:text-line-through-style="solid" style:text-line-through-type="single"'), style('S2', '', 'S'), style('Off', 'style:text-line-through-style="none" fo:font-weight="normal"'), style('B', 'fo:font-weight="bold"', '', 'paragraph'),
    style('I', 'fo:font-style="italic" style:text-underline-style="solid"'), style('Up', 'style:text-position="super 58%"'), style('Down', 'style:text-position="-33% 58%"'), style('Flat', 'style:text-position="0% 100%"')].join('');
  const span = (name, text) => `<text:span text:style-name="${name}">${text}</text:span>`, link = (href, text) => `<text:a xlink:href="${href}">${text}</text:a>`;
  const body = `<text:p>Price ${span('S2', `100<text:s/>${span('Off', 'x')}`)} 80${span('Up', '2')}${span('Down', '3')}${span('Flat', '4')}</text:p><text:p text:style-name="B">all ${span('Off', 'not')} ${span('I', 'more')}</text:p>
<text:p>${link('https://example.com/?a=1', 'shop')} ${link('#later', 'below')} ${link('../other.odt', 'file')}<text:note><text:note-body><text:p>small ${span('S', 'print')}</text:p></text:note-body></text:note></text:p>
<table:table><table:table-row><table:table-cell><text:p><text:bookmark-start text:name="later"/>${span('S', '5')} 4</text:p></table:table-cell></table:table-row></table:table>`;
  const document = new DOMParser().parseFromString(`<office:document-content ${names} xmlns:xlink="http://www.w3.org/1999/xlink"><office:automatic-styles>${looks}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`, 'text/xml');
  const styles = textStyles(), { blocks, links, struck } = readOdt(document, undefined, styles), strike = { strike: true };
  assert.deepEqual(blocks.filter(({ rows }) => !rows).map(({ text }) => shown(styles, text)), [
    [['Price ', {}], ['100', strike], [' x 80', {}], ['2', { rise: 'super' }], ['3', { rise: 'sub' }], ['4', {}]],
    [['all', { bold: true }], [' not ', {}], ['more', { bold: true, italic: true, underline: true }]],
    [['shop', { link: 'https://example.com/?a=1' }], [' ', {}], ['below', { link: '#later' }], [' file', {}], ['[1]', { rise: 'super' }]],
    [['[1] small ', {}], ['print', strike]],
  ]);
  const table = blocks.find(({ rows }) => rows);
  assert.deepEqual([shown(styles, table.rows[0][0].text), table.ids, links, struck], [[['5', strike], [' 4', {}]], ['later'], 1, 3]);
  const plain = readOdt(document);
  assert.equal(plainText(blocks), plainText(plain.blocks));
  assert.match(plainText(plain.blocks), /^Price 100 x 80234\n/);
  assert.equal(blocksWords(blocks), blocksWords(plain.blocks));
  assert.ok(plain.blocks.every((block) => !block.ids || block.rows));
});

test('LK-005 a stream that an appended update stores again keeps its last byte, wherever its new length stands', async () => {
  const contents = (data) => `<< /Length 6 0 R >>\nstream\n${data}\nendstream`;
  const first = (data, length = { 6: String(data.length) }) => pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 200 200] >>', 3: '<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F 5 0 R >> >> >>',
    4: contents(data), 5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', ...length,
  });
  const packed = (length) => `<< /Type /ObjStm /N 1 /First 4 /Length ${4 + String(length).length} >>\nstream\n6 0 ${length}\nendstream`;
  // The parts are read in the order of the file, so an update only needs its objects here.
  const update = (...objects) => objects.map(([number, body]) => `${number} 0 obj\n${body}\nendobj\n`).join('');
  const newer = '0 0 1 rg 0 0 9 9 re f\n', last = '1 0 0 rg 0 0 100 100 re f\r', water = 'BT /F 9 Tf (a stream of water) Tj ET';
  const again = (data) => update([4, contents(data)], [6, data.length]);
  const files = {
    'one update': [first('0 g\n'), again(last)], 'two updates': [first('0 g\n'), again(newer), again(last)], 'the length comes first': [first('0 g\n'), update([6, last.length], [4, contents(last)])],
    'the old text holds the word stream': [first(water), again(last)], 'the new length is packed': [first('0 g\n'), update([4, contents(last)], [7, packed(last.length)])],
    'both lengths are packed': [first('0 g\n', { 8: packed(4) }), update([4, contents(last)], [7, packed(last.length)])],
  };
  for (const [name, parts] of Object.entries(files)) {
    const saved = await PDFDocument.load(await (await openPdf(Buffer.concat(parts.map((part) => Buffer.from(part, 'latin1'))))).save());
    const page = saved.getPage(0).node;
    assert.equal(Buffer.from(page.Contents().contents).toString('latin1'), last, name);
    assert.ok(page.Resources().toString().includes('/F 5 0 R'), name);
  }
});

const source = new URL('../../src/', import.meta.url);
test('LK-005 every part opens PDFs with openPdf(), which reads the whole streams', () => {
  const parts = readdirSync(source, { recursive: true }).filter((name) => name.endsWith('.js') && /PDFDocument\s*\.load\(/.test(readFileSync(new URL(name, source), 'utf8')));
  assert.deepEqual(parts, ['shared/pdf-pages.js']);
});

test('a typed place outside of a page or picture is named with the size of the area', () => {
  const page = { area: 'page 2', unit: 'points' }, A4 = { width: 595.276, height: 841.89 };
  assert.equal(besideArea({ x: 594, y: 841 }, A4, page), '');
  assert.equal(besideArea({ x: 595, y: 0 }, A4, page), 'Left 595 lies at the edge of page 2, which is 595.28 points wide.');
  assert.equal(besideArea({ x: 20000, y: 900 }, A4, page), 'Left 20000 lies outside page 2, which is 595.28 points wide. Top 900 lies outside page 2, which is 841.89 points high.');
  const line = { area: 'the picture', unit: 'pixels', names: ['Annotation left', 'Annotation top'], reach: 25 };
  assert.equal(besideArea({ x: 320, y: 0 }, { width: 300, height: 200 }, line), '');
  assert.equal(besideArea({ x: 325, y: 0 }, { width: 300, height: 200 }, line), 'Annotation left 325 lies outside the picture, which is 300 pixels wide.');
});

// Add a new tool to scripts/verification/places.mjs, so that the check runs it with a place outside of its page or picture.
test('every tool with fields for a place on a page or picture is checked with a place outside of it', async () => {
  const found = [];
  for (const name of readdirSync(new URL('tools/', source))) {
    if (!name.endsWith('.js') || name.endsWith('-worker.js') || name === 'schema.js') continue;
    const { tools } = await import(new URL('tools/' + name, source));
    for (const [id, { fields = [] }] of Object.entries(tools || {})) {
      if (fields.some(({ type, label = '' }) => type === 'number' && /\bleft( \((px|points)\))?$|hotspot x/i.test(label) && !/(top|bottom) left/i.test(label))) found.push(id);
    }
  }
  assert.deepEqual(found.sort(), Object.keys(outsidePlaces));
});
