import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { PDFDocument, PDFHexString, StandardFontEmbedder } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { bookIdentifier, languageOf, splitChapters } from '../../src/shared/epub.js';
import { readOdt } from '../../src/shared/odt.js';
import { drawChangedFields, drawFormValues } from '../../src/shared/pdf-pages.js';
import { isRtf, readRtf } from '../../src/shared/rtf.js';
import { blocksForPDF, blocksMarkup, blocksText, leftOutNote, symbolChar } from '../../src/shared/text-blocks.js';

const rtf = (source) => readRtf(Buffer.from(source, 'latin1'));
const textOf = (source) => blocksText(rtf(source).blocks).trim();

test('LK-213: the replacement characters after a \\u code are left out', () => {
  assert.equal(textOf(String.raw`{\rtf1\ansi It\u8217\'92s caf\u233\'e9 \u1055\'3f\u1088\'3f\u1080\'3f\u1074\'3f\par}`), 'It’s café Прив');
  assert.equal(textOf(String.raw`{\rtf1\ansi\uc0 \u1055\u1088!}`), 'Пр!');
  // The count belongs to its group.
  assert.equal(textOf(String.raw`{\rtf1\ansi{\uc2 \u1055ab}\u1056?c}`), 'ПРc');
  assert.equal(textOf(String.raw`{\rtf1\ansi \u-10179?\u-8704?}`), '😀');
});
test('LK-214: hidden groups, links, quotes and table cells', () => {
  const source = String.raw`{\rtf1\ansi{\*\generator LibreOffice;}{\field{\*\fldinst{HYPERLINK "https://example.com/p"}}{\fldrslt{the link}}} Don\rquote t \ldblquote x\rdblquote  a\emdash b\par
\trowd\cellx1000\cellx2000\intbl Name\cell Amount\cell\row\trowd\cellx1000\cellx2000\intbl Rent\cell 1200\cell\row\pard end\par}`;
  assert.equal(textOf(source).replace(/\n+/g, '\n'), 'the link Don’t “x” a—b\nName\tAmount\nRent\t1200\nend');
});
test('LK-215: the header Word writes, and pictures in a page header', () => {
  assert.equal(textOf(String.raw`{\rtf1\adeflang1025\ansi\ansicpg1252\uc1\themelang1033\themelangfe0{\fonttbl{\f0 Arial;}}\pard Body text\par}`), 'Body text');
  const { blocks, pictures } = rtf(String.raw`{\rtf1\ansi{\header{\pard{\*\shppict{\pict\pngblip 89504e47}}{\nonshppict{\pict 0102}}\par}}\pard Body text\par{\pict\pngblip 89504e47}}`);
  assert.equal(blocksText(blocks).trim(), 'Body text');
  assert.equal(pictures, 1);
});
test('LK-215: bytes of a picture that look like braces', () => {
  assert.equal(textOf(String.raw`{\rtf1 a{\pict\bin7 {}}}{}x}b\par}`), 'ab');
});
test('LK-626: the character sets a file names', () => {
  assert.equal(textOf(String.raw`{\rtf1\ansi\ansicpg1251 \'cf\'f0\'e8\'e2\'e5\'f2\par}`), 'Привет');
  assert.equal(textOf(String.raw`{\rtf1\ansi\ansicpg1252{\fonttbl{\f0\fcharset0 Arial;}{\f1\fcharset204 Arial;}{\f2\fcharset161 Arial;}}\f1\'cf\'f0 {\f2\'c1\'c2} \f0\'e9\par}`), 'Пр ΑΒ é');
  assert.equal(textOf(String.raw`{\rtf1\ansi{\fonttbl{\f0\fcharset128 MS Gothic;}}\f0\'93\'fa\'96\'7b\'8c\'ea\par}`), '日本語');
  // The second byte of a pair can be a plain letter or a bracket.
  assert.equal(textOf(String.raw`{\rtf1\ansi\ansicpg932 \'83e\'83X\'83g\par}`), 'テスト');
});
test('LK-214: comments, deleted and hidden text are left out and counted', () => {
  const { blocks, comments, deleted, hidden } = rtf(String.raw`{\rtf1\ansi Start{\*\annotation private} {\deleted gone}{\v secret}end\par}`);
  assert.equal(blocksText(blocks).trim(), 'Start end');
  assert.deepEqual([comments > 0, Boolean(deleted), Boolean(hidden)], [true, true, true]);
  assert.match(leftOutNote({ comments, deleted, hidden, pictures: 0 }), /comment/);
});
test('LK-214: title and author as LibreOffice stores them, and texts stored twice', () => {
  const info = String.raw`{\info{\upr{\title Draft}{\*\ud{\title Draft}}}{\upr{\author Bob}{\*\ud{\author B\u246\'f6b}}}}`;
  assert.equal(textOf(String.raw`{\rtf1\ansi${info}Body text.\par}`), 'Body text.');
  assert.equal(textOf(String.raw`{\rtf1\ansi{\header{\upr{x}{\*\ud{HEAD}}}end\par}Body\par}`), 'Body');
  assert.equal(textOf(String.raw`{\rtf1\ansi{\*\unknown{\upr{x}{\*\ud{y}}}}Body\par}`), 'Body');
  assert.equal(textOf(String.raw`{\rtf1\ansi {\upr{P?}{\*\ud{\u1055?${info}\u1088?}}} end\par}`), 'Пр end');
});
test('LK-214: a footnote in hidden text is left out with its number', () => {
  const { blocks, hidden } = rtf(String.raw`{\rtf1\ansi Seen{\v gone{\footnote\pard\plain secret}}{\footnote\pard\plain Note}\par}`);
  assert.equal(blocksText(blocks).trim(), 'Seen[1]\n\n[1] Note');
  assert.ok(hidden);
});
test('LK-214: hidden text of an RTF file, by a style or a style it is based on', () => {
  const sheet = String.raw`{\stylesheet{\s0 Normal;}{\s33\sbasedon32\b HidB;}{\s32\sbasedon0\v HidA;}{\s34\sbasedon33\v0 Vis;}{\s40\sbasedon41 X;}{\s41\sbasedon40 Y;}{\*\cs15\v HidC;}{\*\cs16\sbasedon15\b HidD;}{\*\cs17\sbasedon15\v0 VisD;}{\*\cs18\b Bold;}}`;
  const styled = (source) => { const { blocks, hidden } = rtf(`{\\rtf1\\ansi${sheet}${source}}`); return [blocksText(blocks).trim().replace(/\s+/g, ' '), hidden]; };
  // Every expected text is what LibreOffice shows of the file.
  for (const [source, wanted] of [
    [String.raw`\pard\plain\s33\b no\par\pard\plain\s0 a {\cs15\v no}{\cs15 no}{\cs16 no} b\par`, 'a b'],
    [String.raw`\pard\plain\s33 no {\plain no}\par\pard yes\par`, 'yes'],
    [String.raw`\pard\plain\s33\v0 a\par\pard\plain\s33 {\v0 b} no\par\pard\plain\s34 c\par`, 'a b c'],
    [String.raw`\pard\plain\s33 no {\cs17 a} {\cs18 no}\par\pard\plain\s0 {\cs16\v0 b}{\v0\cs16 c}\par`, 'a bc'],
    [String.raw`\pard\plain\cs15 no\par\pard no \cs18 a \cs15 no \plain b\par`, 'a b'],
    [String.raw`\trowd\cellx3000\cellx6000\pard\plain\intbl\s33 no\cell\pard\plain\intbl\s0 a\cell\row\pard\plain b\par`, 'a b'],
    [String.raw`\pard\plain\s33 no{\footnote\pard\plain\s0 no}{\shp{\*\shpinst{\shptxt\pard\plain\s0 no\par}}}\par\pard\plain a{\shp{\*\shpinst{\shptxt\pard\plain\s33 no\par}}}\par`, 'a'],
  ]) {
    const [text, hidden] = styled(source);
    assert.equal(text, wanted, source);
    assert.ok(hidden, source);
  }
  assert.deepEqual(styled(String.raw`\pard\plain\s40 a\par\pard\plain{\*\cs18 b}\par`), ['a b', 0]);
  // Paragraphs that name no style have the first one.
  assert.equal(textOf(String.raw`{\rtf1\ansi{\stylesheet{\v Normal;}{\s1\sbasedon0 A;}{\s2\sbasedon222 B;}}\pard\plain no\par\pard\plain\s1 no\par\pard\plain\s2 a\par}`), 'a');
});
test('RTF: the level of a heading comes from its style, the style that one is based on, or the paragraph', () => {
  const { blocks } = rtf(String.raw`{\rtf1\ansi{\stylesheet{\s0 Normal;}{\s50\sbasedon0\outlinelevel1 H;}{\s51\sbasedon50\b I;}{\s52\sbasedon51\outlinelevel9 J;}}\pard\plain\s51 a\par\pard\plain\s51\outlinelevel9 b\par\pard\plain\s52 c\par\pard\plain d\par}`);
  assert.deepEqual(blocks.map(({ text, heading }) => [text, heading]), [['a', 2], ['b', undefined], ['c', undefined], ['d', undefined]]);
});
test('LK-214: signs that are stored only as a SYMBOL field', () => {
  const fonts = String.raw`{\fonttbl{\f0 Arial;}{\f14\fnil\fcharset2 Wingdings;}{\f3\froman\fcharset2 Symbol;}}`;
  const sign = (code, result = '', page = 1252) => textOf(String.raw`{\rtf1\ansi\ansicpg${page}\deff0${fonts}{\field{\*\fldinst ${code}}{\fldrslt${result}}}\par}`);
  for (const [code, wanted] of [
    [String.raw`SYMBOL 252 \\f "Wingdings" \\s 12`, '✓'], [String.raw`{\f0 SYMBOL 174 \\f "Symbol" \\s 10}`, '→'], [String.raw`SYMBOL 0xFC \\f Wingdings`, '✓'], [String.raw`SYMBOL 61692 \\f "Wingdings"`, '✓'],
    [String.raw`{\f3 SYMBOL 97}`, 'α'], [String.raw`SYMBOL 97`, 'a'], [String.raw`SYMBOL 233 \\f "Arial"`, 'é'], [String.raw`SYMBOL 8364 \\u \\f "Arial"`, '€'],
    [String.raw`SYMBOL 33440 \\j \\f "MS Mincho"`, 'あ'], [String.raw`SYMBOL 99999999`, ''], [String.raw`SYMBOL x`, ''], [String.raw`PAGE`, ''],
  ]) assert.equal(sign(code), wanted, code);
  assert.equal(sign(String.raw`SYMBOL 233 \\f "Arial"`, '', 1251), 'é');
  // A stored result counts, even if it is hidden.
  assert.equal(sign(String.raw`SYMBOL 252 \\f "Wingdings"`, String.raw`\f14 \'4a`), '☺');
  assert.equal(sign(String.raw`SYMBOL 252 \\f "Wingdings"`, String.raw`{\v x}`), '');
});
test('RTF: other files, open groups and extra closing brackets', () => {
  assert.equal(isRtf(Buffer.from('plain text')), false);
  assert.equal(isRtf(Buffer.from('{\\rtf1 a}')), true);
  assert.deepEqual(rtf('{\\rtf1 }').blocks, []);
  assert.equal(textOf('{\\rtf1 a{\\b b'), 'ab');
  assert.equal(textOf('{\\rtf1 '.padEnd(100000, '{') + 'x'), 'x');
});
test('Letters of the Symbol font are the ones pdf-lib knows', () => {
  const { encoding } = StandardFontEmbedder.for('Symbol'), known = new Set(encoding.supportedCodePoints);
  let checked = 0;
  for (let code = 0x21; code < 0xff; code++) {
    const char = symbolChar('symbol', code);
    if (!char || !known.has(char.codePointAt(0))) continue;
    assert.equal(encoding.encodeUnicodeCodePoint(char.codePointAt(0)).code, code, char);
    checked++;
  }
  assert.ok(checked > 140, `${checked} characters`);
});

const { DOMParser } = createRequire(createRequire(import.meta.url).resolve('mammoth'))('@xmldom/xmldom');
const names = [...['office', 'text', 'table', 'style', 'draw'].map((name) => [name, name]), ['svg', 'svg-compatible'], ['fo', 'xsl-fo-compatible']].map(([name, space]) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${space}:1.0"`).join(' ');
const odt = (body, styles = '') => readOdt(new DOMParser().parseFromString(`<office:document-content ${names} xmlns:dc="http://purl.org/dc/elements/1.1/"><office:automatic-styles>${styles}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`, 'text/xml'));

test('LK-625: recorded deletions, comments, spaces and tabs of an ODT file', () => {
  const { blocks, comments, deleted } = odt(`<text:tracked-changes><text:changed-region><text:deletion><text:p>Deleted words</text:p></text:deletion></text:changed-region></text:tracked-changes>
<text:p>Start here<office:annotation><dc:creator>Bob</dc:creator><dc:date>2024-01-01T00:00:00</dc:date><text:p>private remark</text:p></office:annotation> end.</text:p><text:p>a<text:s text:c="4"/>b<text:tab/>c<text:s/>d<text:line-break/>e</text:p>`);
  assert.equal(blocksText(blocks).trim().replace(/\n+/g, '\n'), 'Start here end.\na    b\tc d\ne');
  assert.deepEqual([comments, Boolean(deleted)], [1, true]);
});
test('LK-625: hidden text of an ODT file, by a style, a style it is based on, a section or a field', () => {
  const style = (name, family, parent, display) => `<style:style style:name="${name}" style:family="${family}"${parent ? ` style:parent-style-name="${parent}"` : ''}>${display ? `<style:text-properties text:display="${display}"/>` : ''}</style:style>`;
  const styles = [style('Hid', 'paragraph', '', 'none'), style('Mid', 'paragraph', 'Hid'), style('P1', 'paragraph', 'Mid'), style('P2', 'paragraph', 'Mid', 'true'), style('C', 'text', '', 'none'),
    style('T1', 'text', 'C'), style('T2', 'text', 'T1', 'true'), style('A', 'paragraph', 'B'), style('B', 'paragraph', 'A')].join('');
  const p = (text, name = 'Standard') => `<text:p text:style-name="${name}">${text}</text:p>`, span = (text, name) => `<text:span text:style-name="${name}">${text}</text:span>`;
  const section = (text, condition) => `<text:section text:name="S" ${condition}>${p(text)}</text:section>`, field = (state) => `<text:hidden-paragraph text:condition="ooow:1==1"${state}/>`;
  const note = '<text:note><text:note-body><text:p>no 8</text:p></text:note-body></text:note>';
  const { blocks, hidden } = odt([
    p('no 1', 'Hid'), p('no 2', 'P1'), p('yes 1', 'P2'), p('yes 2', 'A'), p(`yes 3${span(`no 3${note}${span(', yes 4', 'T2')}`, 'T1')}`), p(`no 4${span('yes 5', 'T2')}`, 'P1'),
    section('no 5', 'text:display="condition" text:condition="ooow:1==1" text:is-hidden="true"'), section('no 6', 'text:display="none"'), section('yes 6', 'text:display="condition" text:condition="ooow:1==2"'),
    p('no 7' + field(' text:is-hidden="true"')), p('yes 7' + field('')),
  ].join(''), styles);
  assert.deepEqual(blocks.map((block) => block.text), ['yes 1', 'yes 2', 'yes 3, yes 4', 'yes 5', 'yes 6', 'yes 7']);
  assert.ok(hidden);
  assert.equal(odt(p('yes', 'P2'), styles).hidden, 0);
});
test('LK-129: signs of the fonts Wingdings and Symbol in the text of an ODT file', () => {
  const style = (name, family, parent, font) => `<style:style style:name="${name}" style:family="${family}" style:parent-style-name="${parent}"><style:text-properties ${font}/></style:style>`;
  const styles = ['<style:font-face style:name="Wingdings1" svg:font-family="Wingdings"/><style:font-face style:name="Symbol2" svg:font-family="\'Symbol\'"/>', style('W', 'text', '', 'style:font-name="Wingdings1"'), style('X', 'text', 'W', ''),
    style('S', 'text', '', 'style:font-name="Symbol2"'), style('A', 'text', 'W', 'fo:font-family="Arial"'), style('P', 'paragraph', '', 'fo:font-family="Wingdings"'), style('I', 'text', '', 'fo:font-family="FontAwesome"')].join('');
  const span = (text, name) => `<text:span text:style-name="${name}">${text}</text:span>`;
  const { blocks } = odt([
    `<text:p>a ${span('\uf0fc', 'W')} ${span('\uf04aü Ж\u00a0J', 'X')}</text:p>`, `<text:p>b ${span(`\uf061g${span('\uf0ae', 'none')}`, 'S')}</text:p>`, `<text:p text:style-name="P">\uf0fc${span('J', 'A')}</text:p>`, `<text:p>c ${span('\uf0fc', 'I')}</text:p>`,
  ].join(''), styles);
  assert.deepEqual(blocks.map(({ text }) => text), ['a ✓ ☺✓ Ж\u00a0☺', 'b αγ→', '✓J', 'c \uf0fc']);
});
test('LK-625: headings, lists, tables and notes of an ODT file keep their order', () => {
  const { blocks } = odt(`<text:h text:outline-level="2">Head</text:h><text:list text:style-name="L"><text:list-item><text:p>one</text:p><text:list><text:list-item><text:p>inner</text:p></text:list-item></text:list></text:list-item><text:list-item><text:p>two</text:p></text:list-item></text:list>
<table:table><table:table-row><table:table-cell><text:p>A</text:p></table:table-cell><table:table-cell><text:p>B</text:p></table:table-cell></table:table-row></table:table><text:p>With note<text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p>Small print</text:p></text:note-body></text:note></text:p>`,
  '<text:list-style style:name="L"><text:list-level-style-number text:level="1" style:num-format="1" style:num-suffix="."/><text:list-level-style-number text:level="2" style:num-format="a" style:num-suffix=")"/></text:list-style>');
  const text = blocksText(blocks);
  assert.match(text, /Head[\s\S]*1\. one[\s\S]*a\) inner[\s\S]*2\. two[\s\S]*A\tB[\s\S]*With note\[1\][\s\S]*Small print/);
  assert.equal(blocks[0].heading, 2);
  assert.ok(blocksForPDF(blocks).length);
});
test('Text of a document goes into the preview as text', () => {
  const html = blocksMarkup(odt('<text:p>&lt;img src=x onerror=alert(1)&gt; &amp; more</text:p><table:table><table:table-row><table:table-cell><text:p>&lt;b&gt;</text:p></table:table-cell></table:table-row></table:table>').blocks);
  assert.doesNotMatch(html, /<img|<b>/);
  assert.match(html, /&lt;img/);
});

test('LK-216: chapters start at "# " headings, not at comments in code', async () => {
  const parts = await splitChapters('Before\n\n# One\n\n```sh\n# comment\n```\n\n    # indented code\n\n## Sub\n\nTwo\n===\n\ntext\n\n# Three #\n');
  assert.deepEqual(parts.map((part) => part.trim().split('\n')[0]), ['Before', '# One', 'Two', '# Three #']);
  assert.deepEqual(await splitChapters('  \n'), []);
});
test('LK-920: identifiers and languages of books', () => {
  const ids = new Set(Array.from({ length: 50 }, bookIdentifier));
  assert.equal(ids.size, 50);
  for (const id of ids) assert.match(id, /^urn:uuid:[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  assert.deepEqual(['My Book', 'Война и мир', 'Кобзар її', '罪と罰', '紅樓夢', '한국어', '', '123'].map(languageOf), ['en', 'ru', 'uk', 'ja', 'zh', 'ko', 'en', 'en']);
});

const packages = new URL('../../node_modules/', import.meta.url);
const load = (face, subset) => readFile(new URL(subset === 'liberation'
  ? `pdfjs-dist/standard_fonts/LiberationSans-${face === 'bold' ? 'Bold' : 'Regular'}.ttf`
  : `@fontsource/noto-sans/files/noto-sans-${subset}-${face === 'bold' ? 700 : 400}-normal.woff`, packages));
async function form() {
  const document = await PDFDocument.create(), page = document.addPage([400, 400]), fields = document.getForm();
  const name = fields.createTextField('who'), plain = fields.createTextField('plain'), many = fields.createTextField('many'), city = fields.createDropdown('city');
  many.enableMultiline();
  for (const [i, field] of [name, plain, city, many].entries()) { field.addToPage(page, { x: 20, y: 350 - i * 40 - (i === 3 ? 60 : 0), width: 200, height: i === 3 ? 80 : 22 }); field.setFontSize(0); }
  city.addOptions(['Łódź', 'Oslo']);
  return { document, name, plain, many, city };
}
// What the fields show, read by another PDF reader.
async function shown(document) {
  const loading = getDocument({ data: await document.save({ updateFieldAppearances: false }), useSystemFonts: false, verbosity: 0 });
  const page = await (await loading.promise).getPage(1), operators = await page.getOperatorList();
  const text = operators.argsArray.flat(3).filter((item) => item?.unicode).map((item) => item.unicode).join('');
  await loading.destroy();
  return text;
}
test('LK-473: form values in any script are drawn, others keep the standard font', async () => {
  const { document, name, plain, many, city } = await form();
  name.setText('Анна Żak'); plain.setText('Plain'); many.setText('Привет, это довольно длинный текст, который занимает несколько строк.'); city.select('Łódź');
  assert.deepEqual(await drawChangedFields(document, { load }), { lost: 0 });
  const text = await shown(document);
  for (const part of ['Анна Żak', 'Plain', 'Привет, это', 'строк.', 'Łódź']) assert.ok(text.includes(part), `${part} in ${text}`);
  assert.equal(name.getText(), 'Анна Żak');
  const again = await PDFDocument.load(await document.save({ updateFieldAppearances: false }));
  assert.equal(again.getForm().getTextField('who').getText(), 'Анна Żak');
  assert.deepEqual(await drawChangedFields(again, { load }), {});
});
test('LK-473: missing characters of a form value are named', async () => {
  const { document, name } = await form();
  name.setText('Ł 日');
  assert.deepEqual(await drawChangedFields(document, { load }), { lost: 0, missing: ['日'] });
});
test('LK-473: a value that a form holds without a drawing is drawn when the form becomes part of the page', async () => {
  const { document, name } = await form();
  name.setText('Łukasz');
  document.getForm().markFieldAsClean(name.ref);
  for (const { dict } of name.acroField.getWidgets()) dict.delete(document.context.obj('AP').constructor.of('AP'));
  assert.equal((await drawFormValues(document, [0], { load })).lost, 0);
  assert.match(await shown(document), /Łukasz/);
});
test('LK-473: a list that stores other values than it shows is drawn with the shown text', async () => {
  const { document, city } = await form();
  const { context } = document, name = (text) => context.obj(text).constructor.of(text), hex = (text) => PDFHexString.fromText(text);
  city.acroField.dict.set(name('Opt'), context.obj([['ru', 'Москва'], ['de', 'Berlin']].map((pair) => pair.map(hex))));
  for (const [stored, wanted] of [['ru', 'Москва'], ['de', 'Berlin']]) {
    city.select(wanted);
    city.acroField.dict.set(name('V'), hex(stored));
    assert.deepEqual(await drawChangedFields(document, { load }), { lost: 0 });
    const text = await shown(document);
    assert.ok(text.includes(wanted) && !text.includes(stored), text);
    assert.equal(city.acroField.getValues()[0].decodeText(), stored);
  }
});
