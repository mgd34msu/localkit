// Calculators of the business tools, formatting inside the paragraphs of PDFs, what Word files hold besides text, and
// struck-out text, tasks and tables in Markdown.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { marked } from 'marked';
import * as lib from 'pdf-lib';
import prettier from 'prettier';
import { pdfText } from '../../src/shared/pdf-text.js';
import { htmlToMarkdown, markdownTable } from '../../src/shared/render.js';
import { addLinks, linkTarget, styledFace, textStyles, withoutMarks } from '../../src/shared/text-styles.js';
import { numberWordLists, prepareWordText, wordLeftOut } from '../../src/shared/word-lists.js';
import { tools } from '../../src/tools/business.js';
import { processorTime } from './processor-time.mjs';

const run = (id, values = {}) => {
  const tool = tools[id];
  return tool.run({ ...Object.fromEntries(tool.fields.map((field) => [field.id, field.value ?? field.options?.[0]?.[0] ?? field.options?.[0]])), ...values });
};

test('rest-50 012 a zero hides only the values that need another number', async () => {
  assert.deepEqual(await run('profit-margin', { cost: 0, price: 50 }), { stats: { Profit: 50, Margin: '100%' }, note: 'Enter a number above 0 for Cost to see the markup.' });
  assert.deepEqual(await run('profit-margin', { cost: 0, price: 0 }), { stats: { Profit: 0 }, note: 'Enter a number above 0 for Selling price to see the margin. Enter a number above 0 for Cost to see the markup.' });
  assert.deepEqual(await run('profit-margin'), { stats: { Profit: 40, Margin: '40%', Markup: '66.6666666667%' } });
  assert.deepEqual(await run('roi-calculator', { cost: 0 }), { stats: { Gain: 13000 }, note: 'Enter a number above 0 for Investment to see the ROI.' });
  assert.deepEqual((await run('roas-calculator', { cost: 0 })).stats, { 'Revenue less spend': 4500 });
  assert.deepEqual((await run('freelance-rate-calculator', { billable: 0 })).stats, { 'Annual revenue goal': 78500 });
  await assert.rejects(async () => run('conversion-rate', { visits: 0 }), { message: 'Enter a number above 0 for Visits.' });
});

test('rest-50 020 the fee text has the chosen currency, and values of 1.1.0 without one stay in dollars', async () => {
  const values = { amount: 1234.56, days: 30, rate: 9.5 }, squeeze = (text) => text.replace(/\s/g, ' ');
  assert.equal((await run('late-fee-calculator', values)).stats['Fee text'], '$9.64 at 9.5% per year');
  assert.match(squeeze((await run('late-fee-calculator', { ...values, currency: 'EUR' })).stats['Fee text']), /^€9\.64 at 9\.5% per year$/);
  assert.deepEqual((await run('late-fee-calculator', { ...values, currency: 'JPY' })).stats, { 'Days charged': 30, 'Late fee': 10, Total: 1245, 'Fee text': '¥10 at 9.5% per year' });
  assert.equal((await run('late-fee-calculator', { ...values, currency: undefined })).stats['Fee text'], '$9.64 at 9.5% per year');
});

// ---- Formatting inside paragraphs

test('rest-48 005 marked text can be joined and taken apart', () => {
  const styles = textStyles(), strike = { strike: true }, text = `The price is ${styles.mark('100 or 90', strike)} 80 ${styles.mark('👩‍👩‍👧 e\u0301', { bold: true })}${styles.mark('2', { rise: 'super' })}`;
  assert.equal(withoutMarks(text), 'The price is 100 or 90 80 👩‍👩‍👧 e\u03012');
  assert.deepEqual(styles.split(text).map(({ text, style }) => [text, Object.keys(style).join()]), [['The price is ', ''], ['100 or 90', 'strike'], [' 80 ', ''], ['👩‍👩‍👧 e\u0301', 'bold'], ['2', 'rise']]);
  assert.equal(styles.mark('plain', { bold: false, link: '' }), 'plain');
  // A space between two parts of one link belongs to it.
  const link = 'https://example.com/', parts = styles.split(`${styles.mark('our', { link })} ${styles.mark('shop', { link, bold: true })} x`);
  assert.deepEqual(parts.map(({ text, style }) => [text, style.link || '']), [['our', link], [' ', link], ['shop', link], [' x', '']]);
  // More styles than one mark can count.
  const many = Array.from({ length: 700 }, (_, i) => styles.mark('x', { link: `https://example.com/${i}` }) + ' ').join('');
  assert.deepEqual([0, 239, 240, 699].map((i) => styles.split(many).filter(({ text }) => text === 'x')[i].style.link), [0, 239, 240, 699].map((i) => `https://example.com/${i}`));
});

const packages = new URL('../../node_modules/', import.meta.url);
const load = (face, subset) => readFile(new URL(face === 'mono' ? `@fontsource-variable/jetbrains-mono/files/jetbrains-mono-${subset}-wght-normal.woff2`
  : `@fontsource/noto-sans/files/noto-sans-${subset}-${face === 'bold' ? 700 : 400}-normal.woff`, packages));

test('rest-48 005 formatted text is measured with its own fonts and broken into lines like other text', async () => {
  const document = await lib.PDFDocument.create(), sample = ['The price is 100 80 Euro. Text with bold, it, code and a link that goes on and on. हिन्दी 0123456789'];
  const type = await pdfText(document, { regular: sample, bold: sample, mono: ['The price is 100 80 Euro code'], load });
  const styles = textStyles(), found = [], face = styledFace(type, 'regular', styles, lib, (...link) => found.push(link)), size = 11;
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
  near(face.width(sample[0], size), type.regular.width(sample[0], size));
  near(face.width(styles.mark('Text with', { bold: true }), size), type.bold.width('Text with', size));
  near(face.width(`x${styles.mark('2', { rise: 'super' })}`.replace('x', 'T'), size), type.regular.width('T', size) + type.regular.width('2', size * .65));
  near(face.width(styles.mark('हिन्दी', { strike: true }), size), type.regular.width('हिन्दी', size));
  // Formatting that does not change the width does not change the lines.
  for (const width of [40, 90, 200]) assert.deepEqual(face.wrap(styles.mark(sample[0], { italic: true }), width, size).map(withoutMarks), type.regular.wrap(sample[0], width, size));
  // Half a word in another style is not taken apart.
  assert.deepEqual(face.wrap(`Euro ${styles.mark('bold', { bold: true })}Text`, 52, size).map(withoutMarks), ['Euro', 'boldText']);
  const page = document.addPage([300, 200]), link = 'https://example.com/a_(b)?q=%C3%BC';
  let y = 180;
  for (const line of face.wrap(`Text with ${styles.mark('a link that goes on and on', { link })} and ${styles.mark('it', { link: '#part' })}, ${styles.mark('no', { link: '#nowhere' })}.`, 100, size)) { face.draw(page, line, { x: 20, y, size, color: lib.rgb(0, 0, 0) }); y -= 15; }
  addLinks(document, found.map(([page, target, area]) => ({ page, target, area })), new Map([['doc-part', { page, y: 120 }]]), lib);
  const read = (await lib.PDFDocument.load(await document.save())).getPage(0), notes = read.node.Annots().asArray().map((ref) => read.doc.context.lookup(ref));
  const addresses = notes.map((note) => note.lookupMaybe(lib.PDFName.of('A'), lib.PDFDict)?.lookup(lib.PDFName.of('URI')).decodeText());
  assert.ok(addresses.filter((address) => address === link).length > 1, 'a link over two lines has an area on each');
  assert.equal(notes.filter((note) => note.has(lib.PDFName.of('Dest'))).length, 1);
  assert.equal(notes.length, addresses.filter(Boolean).length + 1, 'a link to a place that does not exist is only text');
});

test('rest-48 005 which addresses a link in a file can have', () => {
  for (const [href, target] of [['https://example.com/ü', 'https://example.com/%C3%BC'], ['//example.com/x', 'https://example.com/x'], [' mailto:a@b.c ', 'mailto:a@b.c'], ['#t%C3%A4', '#tä'], ['#', ''], ['other.html', ''], ['javascript:alert(1)', ''], ['https://', '']]) assert.equal(linkTarget(href), target, href);
});

test('rest-48 005 a long formatted text takes time in proportion to its length', () => {
  const styles = textStyles(), time = (words) => { const text = 'some words '.repeat(words), start = processorTime(); assert.equal(styles.split(styles.mark(text, { bold: true }) + 'x').length, 2); return processorTime() - start; };
  time(2000);
  const short = time(6000);
  assert.ok(time(48000) < Math.max(short, 20) * 24);
});

// ---- Word files

const { DOMParser } = createRequire(createRequire(import.meta.url).resolve('mammoth'))('@xmldom/xmldom');
const space = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const parse = (name, content) => new DOMParser().parseFromString(`<w:${name} xmlns:w="${space}" xmlns:m="m" xmlns:a="a" xmlns:v="v" xmlns:o="o" xmlns:mc="mc">${content}</w:${name}>`, 'application/xml').documentElement;
const piece = (text, format = '') => `<w:r><w:rPr>${format}</w:rPr><w:t>${text}</w:t></w:r>`;
const empty = () => ({ headers: 0, footers: 0, equations: 0, charts: 0, diagrams: 0, drawings: 0, comments: 0, deleted: 0, hidden: 0 });
function prepare(content, styles = '') {
  const root = parse('body', content), lost = empty(), changed = prepareWordText(root, parse('styles', styles), lost);
  return { root, lost: Object.fromEntries(Object.entries(lost).filter(([, count]) => count)), changed, lines: Array.from(root.getElementsByTagNameNS(space, 'p'), (node) => node.textContent) };
}

test('rest-48 001 hidden text of a Word file is taken out, also when a style hides it', () => {
  const style = (id, format, based = '', type = 'character') => `<w:style w:type="${type}" w:styleId="${id}">${based && `<w:basedOn w:val="${based}"/>`}<w:rPr>${format}</w:rPr></w:style>`;
  const styles = style('Hidden', '<w:vanish/>') + style('Child', '', 'Hidden') + style('Note', '<w:vanish/>', '', 'paragraph') + style('Loop', '', 'Loop');
  const { lines, lost, changed } = prepare(`<w:p>${piece('a')}${piece('b', '<w:vanish/>')}${piece('c', '<w:vanish w:val="0"/>')}${piece('d', '<w:rStyle w:val="Child"/>')}${piece('e', '<w:rStyle w:val="Child"/><w:vanish w:val="false"/>')}${piece('f', '<w:rStyle w:val="Loop"/>')}</w:p>`
    + `<w:p><w:pPr><w:rPr><w:vanish/></w:rPr></w:pPr>${piece('whole', '<w:vanish/>')}</w:p>`
    // Hidden by the style of the paragraph, and shown again by a style that would hide it as well.
    + `<w:p><w:pPr><w:pStyle w:val="Note"/></w:pPr>${piece('g')}${piece('h', '<w:rStyle w:val="Hidden"/>')}</w:p>`, styles);
  assert.deepEqual([lines, Object.keys(lost), changed], [['acef', 'h'], ['hidden'], true]);
  // Index entries are hidden instructions, not text.
  const field = prepare(`<w:p>${piece('a')}<w:r><w:rPr><w:vanish/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:vanish/></w:rPr><w:instrText>XE "a"</w:instrText></w:r><w:r><w:rPr><w:vanish/></w:rPr><w:fldChar w:fldCharType="end"/></w:r></w:p>`);
  assert.deepEqual([field.lost, field.changed], [{}, false]);
  assert.deepEqual(prepare(`<w:p>${piece('plain', '<w:b/>')}</w:p>`).changed, false);
});

test('rest-48 005 formats that a Word style sets reach the text', () => {
  const styles = '<w:style w:type="character" w:styleId="Gone"><w:rPr><w:strike/><w:vertAlign w:val="superscript"/></w:rPr></w:style>';
  const { root } = prepare(`<w:p>${piece('a', '<w:rStyle w:val="Gone"/>')}${piece('b', '<w:dstrike/>')}${piece('c', '<w:rStyle w:val="Gone"/><w:strike w:val="0"/>')}${piece('d', '<w:position w:val="-6"/>')}</w:p>`, styles);
  assert.deepEqual(Array.from(root.getElementsByTagNameNS(space, 'r'), (node) => Array.from(node.getElementsByTagNameNS(space, 'rPr')[0].childNodes, (format) => format.localName + (format.getAttributeNS(space, 'val') || '')).join(' ')),
    ['rStyleGone strike vertAlignsuperscript', 'dstrike strike', 'rStyleGone strike0 vertAlignsuperscript', 'position-6 vertAlignsubscript']);
});

test('rest-48 002 what a PDF from Word does not have is counted and named', () => {
  const graphic = (kind, inside = '') => `<w:drawing><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/${kind}">${inside}</a:graphicData></w:drawing>`;
  const { lost } = prepare(`<w:p><m:oMath><m:r/></m:oMath><m:oMathPara><m:oMath/></m:oMathPara><w:r>${graphic('chart')}</w:r><w:r>${graphic('diagram')}</w:r><w:r>${graphic('picture', '<a:blip/>')}</w:r>`
    // A box whose older version has its text, and a line, whose older version has nothing.
    + `<w:r><mc:AlternateContent><mc:Choice>${graphic('shape')}</mc:Choice><mc:Fallback><w:pict><v:textbox>${piece('text')}</v:textbox></w:pict></mc:Fallback></mc:AlternateContent></w:r>`
    + `<w:r><mc:AlternateContent><mc:Choice>${graphic('shape')}</mc:Choice><mc:Fallback><w:pict><v:line/></w:pict></mc:Fallback></mc:AlternateContent></w:r><w:r><w:pict><v:rect o:hr="t"/></w:pict></w:r>`
    + '<w:r><w:commentReference/></w:r><w:del><w:r><w:delText>old</w:delText></w:r></w:del></w:p>');
  assert.deepEqual(lost, { equations: 2, charts: 1, diagrams: 1, drawings: 1, comments: 1, deleted: 1 });
  assert.equal(wordLeftOut({ headers: 1, footers: 2, equations: 1, charts: 1, hidden: 3 }), 'Left out: 1 header, 2 footers, 1 equation, 1 chart, hidden text.');
  assert.equal(wordLeftOut(empty()), '');
});

test('rest-48 011 old Word files and files with a password are named', async () => {
  const file = (part) => new File([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504), Buffer.from(part, 'utf16le'), Buffer.alloc(101)], 'a.docx');
  await assert.rejects(numberWordLists(file('EncryptedPackage')), { message: '"a.docx" has a password. Open it in Word and save a copy without a password.' });
  await assert.rejects(numberWordLists(file('WordDocument')), { message: '"a.docx" is in the old format of Word 97 to 2003 (.doc). Open it in Word or LibreOffice and save it as .docx.' });
});

// ---- Markdown

const back = async (html) => { const markdown = await htmlToMarkdown(html); return [markdown, (await marked.parse(markdown)).trim()]; };

test('u-text 4 struck-out text, tasks and raised characters stay in Markdown', async () => {
  assert.deepEqual(await back('<p><del>99 €</del> 79 € x<sup>2</sup></p>'), ['~~99 €~~ 79 € x<sup>2</sup>', '<p><del>99 €</del> 79 € x<sup>2</sup></p>']);
  assert.equal(await htmlToMarkdown('<ul><li><input checked disabled type="checkbox"> done</li><li><label><input type="CHECKBOX">open</label></li></ul>'), '*   [x] done\n*   [ ] open');
  // What Markdown to HTML makes of it comes back.
  const source = '- [x] done ~~99~~\n- [ ] open\n\n1. [ ] one\n\n   more', html = await marked.parse(source);
  assert.equal((await back(html))[1].replace(/\s/g, ''), html.replace(/\s/g, ''));
  assert.equal(await htmlToMarkdown('<p><input type="checkbox" checked> I agree</p>'), '\\[x\\] I agree');
  for (const [html, markdown] of [
    ['<p>a<s>b</s>c, <strike>d</strike>!</p>', 'a~~b~~c, ~~d~~!'], ['<p>x<del>(y)</del>z</p>', 'x<del>(y)</del>z'], ['<p><del>a</del><del>b</del></p>', '<del>a</del><del>b</del>'],
    ['<p><b>a</b><del>b</del> <del><b>c</b> d</del> <s><del>e</del></s></p>', '**a**~~b~~ ~~**c** d~~ ~~e~~'], ['<p><a href="https://q.r/"><s>old</s></a> <del><code>x</code></del></p>', '[~~old~~](https://q.r/) ~~`x`~~'],
    ['<p><del>https://a.b/c</del> x</p>', '~~https://a.b/c~~ x'],
  ]) {
    const [written, shown] = await back(html);
    assert.equal(written, markdown);
    assert.equal(shown.replace(/<\/?a[^>]*>/g, ''), html.replace(/<(\/?)(?:s|strike)>/g, '<$1del>').replace(/<(\/?)b>/g, '<$1strong>').replace('<del><del>', '<del>').replace('</del></del>', '</del>').replace(/<\/?a[^>]*>/g, ''));
  }
  assert.equal((await back('<del><p>one</p><h2>two</h2><ul><li>a</li></ul><pre><code>k = 1</code></pre></del>'))[0], '~~one~~\n\n## ~~two~~\n\n*   ~~a~~\n\n```\nk = 1\n```');
  assert.equal(await htmlToMarkdown('<p><del>99</del> 79 x<sup>2</sup></p>', { plain: true }), '99 79 x2');
});

test('u-text 18 the title of a page is not part of its text', async () => {
  assert.equal(await htmlToMarkdown('<!doctype html><html><head><title>Tab name</title></head><body><h1>Real</h1></body></html>'), '# Real');
});

test('u-text 21 bars stand below each other beside characters of two columns', async () => {
  const table = markdownTable([['City', 'Note'], ['東京', 'capital'], ['Oslo', '한국 👍 é'], ['ｱ', 'x']], { align: ['', 'right'] });
  assert.match(table, /^\| 東京 \| capital   \|$/m);
  const theirs = await prettier.format(table, { parser: 'markdown' });
  assert.deepEqual(table.split('\n').map((line) => line.match(/^\| \S+ *\|/)[0]), theirs.trim().split('\n').map((line) => line.match(/^\| \S+ *\|/)[0]));
});
