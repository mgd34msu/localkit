import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { deflateSync } from 'node:zlib';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { beginning, expandTabs, nameCharacters, pdfText, signs, splitLines, subsets } from '../../src/shared/pdf-text.js';
import { jpegOrientation, pictureKind, pngState } from '../../src/shared/pdf-image.js';
import { readWordLists, wordMarker, writeWordLabels } from '../../src/shared/word-lists.js';
import { processorTime } from './processor-time.mjs';

const packages = new URL('../../node_modules/', import.meta.url);
const load = (face, subset) => readFile(new URL(subset === 'liberation'
  ? `pdfjs-dist/standard_fonts/LiberationSans-${face === 'bold' ? 'Bold' : 'Regular'}.ttf` : face === 'mono'
  ? `@fontsource-variable/jetbrains-mono/files/jetbrains-mono-${subset}-wght-normal.woff2`
  : `@fontsource/noto-sans/files/noto-sans-${subset}-${face === 'bold' ? 700 : 400}-normal.woff`, packages));
const color = rgb(0, 0, 0);
async function start(texts) {
  const document = await PDFDocument.create();
  return { document, page: document.addPage([612, 792]), type: await pdfText(document, { ...texts, load }) };
}
// The text items of the first page as another PDF reader sees them.
async function read(document) {
  const loading = getDocument({ data: await document.save(), useSystemFonts: false, verbosity: 0 });
  const page = await (await loading.promise).getPage(1);
  const { items } = await page.getTextContent();
  await loading.destroy();
  return items.filter((item) => item.str);
}

const names = [
  'Zoë Müller €5 £3', 'Łukasz Dvořák', 'Őrség utca', 'İstanbul Şişli Ağa', '₹154.98', 'Żółty kubek', 'Привет мир', 'Ελληνικά ὦ',
  'Nguyễn Thị Ánh', 'नमस्ते दुनिया', '→ ✓ ≤ ■', '├── └─ │ ═╬ ♪ ♥',
];
for (const face of ['regular', 'bold', 'mono']) {
  test(`LK-106 LK-497: names, prices and symbols of many scripts are in the PDF (${face})`, async () => {
    const { document, page, type } = await start({ [face]: names });
    names.forEach((name, i) => type[face].draw(page, name, { x: 40, y: 750 - i * 20, size: 12, color }));
    assert.deepEqual(type.missing, []);
    const found = (await read(document)).map((item) => item.str).join('').replace(/\s/g, '').normalize('NFC');
    // This reader lists joined Devanagari glyphs in drawing order.
    for (const name of names.filter((value) => !/न/.test(value))) assert.ok(found.includes(name.replace(/\s/g, '').normalize('NFC')), `${name} in ${found}`);
  });
}

test('LK-106: only the fonts a text needs are loaded', async () => {
  const loaded = [];
  await pdfText(await PDFDocument.create(), { regular: ['Zoë €5'], bold: ['Łódź'], load: (face, subset) => { loaded.push(face + ' ' + subset); return load(face, subset); } });
  assert.deepEqual(loaded, ['regular latin', 'bold latin', 'bold latin-ext']);
});

test('LK-106: characters no font has are drawn as ? and named', async () => {
  const { document, page, type } = await start({ regular: ['日本 🎉 ok'] });
  type.regular.draw(page, '日本 🎉 ok', { x: 40, y: 700, size: 12, color });
  assert.equal((await read(document)).map((item) => item.str).join(''), '?? ? ok');
  assert.deepEqual(type.missing, ['日', '本', '🎉']);
  assert.equal(type.note(), 'The PDF shows ? instead of characters that the installed fonts do not have: 日 (U+65E5), 本 (U+672C), 🎉 (U+1F389).');
  assert.equal(nameCharacters(['a', 'b', 'c'], 2), 'a (U+0061), b (U+0062) and 1 more');
  assert.equal((await start({ regular: ['ok'] })).type.note(), '');
  assert.throws(() => type.regular.width('Łódź'), /Name this text/);
  await type.regular.use('Łódź');
  assert.ok(type.regular.width('Łódź') > 0);
});

test('LK-106: measuring the beginning of a text never cuts a character in two', async () => {
  assert.equal(beginning('abc', 3), 'abc');
  assert.equal(beginning('abcd', 3), 'abc');
  assert.equal(beginning('ab🎉d', 3), 'ab');
  assert.equal(beginning('ab🎉d', 4), 'ab🎉');
  assert.equal(beginning('a👩‍👩‍👧b', 5), 'a');
  assert.equal(beginning('e\u0301e\u0301', 3), 'e\u0301');
  assert.equal(beginning('👩‍👩‍👧b', 3), '👩‍👩‍👧');
  const text = 'x'.repeat(199) + '🎉z';
  const { type } = await start({ regular: [text] });
  type.regular.widestWord(text, 10, 200);
  [...type.regular.tabbed('a\t' + text, 300, 10)];
  assert.deepEqual(type.missing, ['🎉']);
});

test('LK-106: decomposed letters, invisible characters and special spaces need no other font', async () => {
  const { type } = await start({ regular: ['e\u0301 a\u00a0b\u202fc soft\u00adhyphen \ufb01'] });
  assert.equal(type.regular.width('e\u0301'), type.regular.width('\u00e9'));
  assert.equal(type.regular.width('soft\u00adhyphen'), type.regular.width('softhyphen'));
  assert.equal(type.regular.width('a\u202fb'), type.regular.width('a b'));
  assert.equal(type.regular.width('\ufb01'), type.regular.width('fi'));
  assert.deepEqual(type.missing, []);
});

test('the list of characters per font file matches the installed package', async () => {
  const listed = async (name) => JSON.parse(await readFile(new URL(`@fontsource/${name}/unicode.json`, packages)));
  const [{ hebrew }, { arabic }] = [await listed('noto-sans-hebrew'), await listed('noto-sans-arabic')];
  // Without the Arabic letters for formulas
  const installed = { ...await listed('noto-sans'), hebrew, arabic: arabic.replace(/,U\+1EE\S*/g, '') };
  const expected = Object.fromEntries(Object.entries(installed).map(([name, list]) => [name, list.split(',').map((range) => range.replace('U+', '').split('-').map((code) => parseInt(code, 16)))]));
  assert.deepEqual({ ...subsets }, expected);
});

test('LK-106: Liberation Sans has every sign in its list', async () => {
  for (const face of ['regular', 'bold']) {
    const has = new Set(fontkit.create(await load(face, 'liberation')).characterSet);
    for (const [from, to = from] of signs.liberation) for (let code = from; code <= to; code++) assert.ok(has.has(code), code.toString(16));
  }
});

test('LK-107: a file tree in fixed-width text keeps its columns', async () => {
  const lines = ['├── a.js', '│   └── b.js', '└── c.js'];
  const { document, page, type } = await start({ mono: lines });
  lines.forEach((line, i) => type.mono.draw(page, line, { x: 40, y: 700 - i * 14, size: 10, color }));
  assert.equal(type.note(), '');
  for (const line of lines) assert.ok(Math.abs(type.mono.width(line) - line.length * 0.6) < 0.001, line);
  const items = await read(document), at = (y, letter) => items.find((item) => Math.abs(item.transform[5] - y) < 1 && item.str.includes(letter)).transform[4];
  assert.ok(Math.abs(at(700, 'a.js') - 64) < 0.1 && Math.abs(at(686, 'b.js') - 88) < 0.1 && Math.abs(at(672, 'c.js') - 64) < 0.1);
});

test('measured width is the width another PDF reader finds', async () => {
  const lines = ['Affine office AVATAR 1,234.50', 'Привет мир', 'Nguyễn Thị Ánh ₹5'];
  const { document, page, type } = await start({ regular: [...lines, 'X'], mono: lines });
  lines.forEach((line, i) => {
    type.regular.draw(page, line, { x: 40, y: 700 - i * 40, size: 20, color });
    type.regular.draw(page, 'X', { x: 40 + type.regular.width(line, 20), y: 700 - i * 40, size: 20, color });
  });
  const items = await read(document);
  lines.forEach((line, i) => {
    const row = items.filter((item) => Math.abs(item.transform[5] - (700 - i * 40)) < 1 && item.str.trim());
    const end = Math.max(...row.map((item) => item.transform[4] + item.width));
    assert.ok(Math.abs(end - 40 - type.regular.width(line + 'X', 20)) < 0.1, `${line}: ends at ${end}`);
  });
  for (const line of lines) assert.ok(Math.abs(type.mono.width(line) - line.normalize('NFC').length * 0.6) < 0.001, line);
});

test('LK-107: indentation, runs of spaces and tabs are kept', async () => {
  const source = 'def total(items):\n    result = 0\n\tdeep\n\nName      Qty';
  const { type } = await start({ mono: [source] });
  assert.deepEqual(type.mono.wrap(source, 500, 10), ['def total(items):', '    result = 0', '        deep', '', 'Name      Qty']);
  assert.deepEqual(type.mono.wrap('            result', 60, 10), ['    result']);
  assert.equal(expandTabs('ab\tc\t\td'), 'ab      c               d');
  assert.deepEqual(splitLines('a\r\nb\rc\n'), ['a', 'b', 'c', '']);
});

test('LK-107: tabs lead to shared columns behind the longest entry', async () => {
  const rows = ['Name\tQty\tPrice', 'Watermelon seeds\t12\t10.25', 'Pear\t\t1.50'], prose = '\tIt was a dark and stormy night, and the rain fell in torrents over the town.';
  const { type: { regular } } = await start({ regular: [rows, prose] });
  const stops = regular.stops(rows, 500, 11);
  assert.deepEqual(stops, [108, 144]);
  assert.deepEqual([...regular.tabbed(rows.join('\n'), 500, 11, stops)].map((line) => line.map(({ x, text }) => [x, text])),
    [[[0, 'Name'], [108, 'Qty'], [144, 'Price']], [[0, 'Watermelon seeds'], [108, '12'], [144, '10.25']], [[0, 'Pear'], [144, '1.50']]]);
  // Different numbers of tabs: every tab goes to the next multiple of 36, as the writer saw it.
  const typed = ['Pear\t\t4', 'Watermelon\t12'];
  assert.deepEqual(regular.stops(typed, 500, 11), []);
  assert.deepEqual([...regular.tabbed(typed.join('\n'), 500, 11)].map((line) => line.at(-1).x), [72, 72]);
  // The first line starts at the stop, the others at the margin. No line is wider than the room.
  const lines = [...regular.tabbed(prose, () => 200, 11)];
  assert.deepEqual(lines.map((line) => line[0].x), [36, 0, 0]);
  for (const line of lines) for (const { x, text } of line) assert.ok(x + regular.width(text, 11) <= 200.01, text);
  assert.equal(lines.flat().map(({ text }) => text).join(' '), prose.trim());
  // Tabs beyond the edge continue on the next line, and no entry is lost or broken.
  const many = Array.from({ length: 40 }, (_, i) => 'word' + i);
  await regular.use(many);
  const wrapped = [...regular.tabbed(many.join('\t'), 300, 11)];
  assert.deepEqual(wrapped.flat().map(({ text }) => text), many);
  assert.ok(wrapped.flat().every(({ x, text }) => x + regular.width(text, 11) <= 300.01));
});

test('lines stay inside the width, lose no text and do not break at a no-break space', async () => {
  const words = 'The quick brown fox — «Привет, мир» — costs 100\u00a0€ and Donaudampfschifffahrtsgesellschaftskapitän runs. '.repeat(20);
  const { type } = await start({ regular: [words] });
  for (const width of [60, 123, 400]) {
    const lines = type.regular.wrap(words, width, 11);
    for (const line of lines) assert.ok(type.regular.width(line, 11) <= width + 0.01, line);
    assert.equal(lines.join('').replace(/\s/g, ''), words.replace(/\s/g, ''));
    if (width > 60) assert.ok(!lines.some((line) => /100$|^€/.test(line)));
  }
  const room = [200, 200, 50];
  const lines = type.regular.wrap(words, () => room.length > 1 ? room.shift() : room[0], 11);
  assert.ok(lines.length > 40);
});

test('LK-106: text joined by no-break spaces stays on one line, and is broken at these spaces before a word is', async () => {
  const amount = 'CHF\u00a01,234,567.00', french = '12\u202f345\u202f678,90\u202f€', phrase = 'The\u00a0committee\u00a0reviewed\u00a0international\u00a0telecommunications\u00a0infrastructure';
  const { type: { regular } } = await start({ regular: [amount, french, phrase, 'Total Kreuzschlitz\u2007x'] });
  const all = regular.width(amount, 10);
  assert.deepEqual(regular.wrap('Total ' + amount, all + 1, 10), ['Total', amount]);
  assert.deepEqual(regular.wrap(amount, all - 1, 10), ['CHF', '1,234,567.00']);
  assert.deepEqual(regular.wrap(french, regular.width(french, 10) - 1, 10), ['12\u202f345\u202f678,90', '€']);
  assert.deepEqual(regular.wrap('Kreuzschlitz\u2007x', regular.width('Kreuzschlitz', 10), 10), ['Kreuzschlitz', 'x']);
  const lines = regular.wrap('Now ' + phrase, 200, 10);
  assert.deepEqual(lines.flatMap((line) => line.split(/\s/)), ('Now ' + phrase).split(/\s/));
  assert.ok(lines.length > 1 && lines.every((line) => regular.width(line, 10) <= 200.01));
  // A single word that is too wide is still broken.
  assert.equal(regular.wrap('a\u00a0infrastructure', 30, 10).slice(1).join(''), 'infrastructure');
  // The narrowest column for a text is measured by the same rule.
  assert.equal(regular.widestWord(amount, 10), regular.width('1,234,567.00', 10));
  assert.equal(regular.widestWord(amount, 10, 2000, all), all);
  assert.equal(regular.widestWord(amount, 10, 2000, all - 1), regular.width('1,234,567.00', 10));
  for (const text of [amount, french, phrase]) for (const room of [0, 70, 100, 200, 600]) {
    const narrow = regular.widestWord(text, 10, 2000, room);
    const words = regular.wrap(text, Math.max(room, narrow), 10).flatMap((line) => line.split(/\s/));
    assert.deepEqual(words, text.split(/\s/), `${text} in ${room}`);
  }
  assert.deepEqual(regular.fit(phrase, { width: 128, height: 60, size: 9 }).lines.flatMap((line) => line.split(/\s/)), phrase.split(/\s/));
  // An amount behind a tab moves to the next line as a whole.
  assert.deepEqual([...regular.tabbed('Total\t' + amount, all + 10, 10)], [[{ x: 0, text: 'Total' }], [{ x: 0, text: amount }]]);
});

test('LK-449: 200,000 characters joined by no-break spaces are wrapped quickly', async () => {
  const source = 'telecommunications infrastructure '.repeat(6000).trim().replaceAll(' ', '\u00a0');
  const { type } = await start({ regular: [source] });
  const started = processorTime(), lines = type.regular.wrap(source, 516, 11);
  type.regular.widestWord(source, 11, 2000, 500);
  assert.ok(processorTime() - started < 4000);
  assert.ok(lines.every((line) => line.split(/\s/).every((word) => /^(telecommunications|infrastructure)$/.test(word))));
});

test('LK-449: 200,000 characters without spaces are wrapped quickly and completely', async () => {
  const source = Buffer.alloc(150000, 'LocalKit!?').toString('base64');
  const { type } = await start({ regular: [source] });
  const started = processorTime();
  const lines = type.regular.wrap(source, 516, 11);
  assert.ok(processorTime() - started < 4000);
  assert.equal(lines.join(''), source);
  for (const line of lines) assert.ok(type.regular.width(line, 11) <= 516.01);
});

test('LK-144 LK-451: fit() shrinks before it breaks words and refuses what is too long', async () => {
  const { type } = await start({ regular: ['MAXIMILIAN Wolfgang'], bold: ['CONFIDENTIAL DRAFT'] });
  const small = type.regular.fit('MAXIMILIAN Wolfgang', { width: 45, height: 30, size: 10 });
  assert.deepEqual(small.lines, ['MAXIMILIAN', 'Wolfgang']);
  assert.ok(small.size < 10 && small.size >= 6);
  assert.equal(type.regular.fit('MAXIMILIAN Wolfgang '.repeat(9), { width: 45, height: 30, size: 10 }), null);
  assert.equal(type.regular.fit('Wolfgang', { width: 500, size: 10 }).size, 10);
  assert.ok(type.regular.shrink('MAXIMILIAN Wolfgang', 50, 10) < 6.001);
});

test('LK-451: rotated text is centred in its box', async () => {
  const { document, page, type } = await start({ bold: ['CONFIDENTIAL DRAFT COPY'] });
  const size = type.bold.drawCentred(page, 'CONFIDENTIAL DRAFT COPY', { x: 18, y: 18, width: 576, height: 756, size: 54, angle: 35, color });
  const [item] = await read(document), [cos, sin, , , x, y] = item.transform, length = type.bold.width('CONFIDENTIAL DRAFT COPY');
  assert.ok(size > 30 && size < 54);
  const middle = [x + length / 2 * cos - 0.357 * sin, y + length / 2 * sin + 0.357 * cos];
  assert.ok(Math.abs(middle[0] - 306) < 1 && Math.abs(middle[1] - 396) < 1, String(middle));
  assert.ok(x > 18 && x + length * cos < 594);
});

test('LK-450: pictures are told apart by their contents, and the rotation of a photo is read', () => {
  assert.equal(pictureKind(Uint8Array.of(0x89, 0x50, 0x4e, 0x47)), 'image/png');
  assert.equal(pictureKind(Uint8Array.of(0xff, 0xd8, 0xff)), 'image/jpeg');
  assert.equal(pictureKind(new TextEncoder().encode('RIFF')), '');
  const exif = (value) => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, value, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xda, 0, 2, ...Array(20).fill(0)]);
  assert.equal(jpegOrientation(exif(6)), 6);
  assert.equal(jpegOrientation(exif(1)), 1);
  assert.equal(jpegOrientation(Uint8Array.of(0xff, 0xd8, 0xff, 0xdb, 0, 4, 1, 1, 0xff, 0xda, 0, 2, 0, 0, 0, 0)), 1);
});

test('LK-450: a PNG that was cut off is recognised', async () => {
  const chunk = (name, data) => { const size = Buffer.alloc(4); size.writeUInt32BE(data.length); return Buffer.concat([size, Buffer.from(name), data, Buffer.alloc(4)]); };
  const head = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), pixels = deflateSync(Buffer.from(Array.from({ length: 4000 }, (_, i) => i * i * 31 % 65537 % 251)));
  const make = (...parts) => Buffer.concat([head, chunk('IHDR', Buffer.alloc(13)), ...parts, chunk('IEND', Buffer.alloc(0))]);
  const whole = make(chunk('IDAT', pixels.subarray(0, 100)), chunk('IDAT', pixels.subarray(100)));
  assert.equal(await pngState(whole), 'whole');
  for (const size of [8, 20, 60, 400, whole.length - 12, whole.length - 1]) assert.equal(await pngState(whole.subarray(0, size)), 'cut off', String(size));
  assert.equal(await pngState(make(chunk('IDAT', pixels.subarray(0, 900)))), 'odd');
  assert.equal(await pngState(make()), 'odd');
});

const { DOMParser } = createRequire(createRequire(import.meta.url).resolve('mammoth'))('@xmldom/xmldom');
const main = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const parse = (name, content) => new DOMParser().parseFromString(`<w:${name} xmlns:w="${main}">${content}</w:${name}>`, 'application/xml').documentElement;
const level = (at, format = 'decimal', text = `%${at + 1}.`, more = '', start = 1) => `<w:lvl w:ilvl="${at}"><w:start w:val="${start}"/><w:numFmt w:val="${format}"/>${more}<w:lvlText w:val="${text}"/></w:lvl>`;
const outline = (id, ...levels) => `<w:abstractNum w:abstractNumId="${id}">${levels.join('')}</w:abstractNum>`;
const list = (id, outlineId, more = '') => `<w:num w:numId="${id}"><w:abstractNumId w:val="${outlineId}"/>${more}</w:num>`;
const from = (at, value) => `<w:lvlOverride w:ilvl="${at}"><w:startOverride w:val="${value}"/></w:lvlOverride>`;
// A paragraph 'list level', 'style' or 'style list level', with - for what is not given, or ordinary text for ''.
const item = (given) => {
  const [style, id, at] = /^[A-Z]/.test(given) ? given.split(' ') : ['-', ...given.split(' ')];
  const own = (at && at !== '-' ? `<w:ilvl w:val="${at}"/>` : '') + (id && id !== '-' ? `<w:numId w:val="${id}"/>` : '');
  return `<w:p><w:pPr>${style === '-' ? '' : `<w:pStyle w:val="${style}"/>`}${own ? `<w:numPr>${own}</w:numPr>` : ''}</w:pPr><w:r><w:t>x</w:t></w:r></w:p>`;
};
function labels(items, numbering, styles = '') {
  const root = parse('body', items.map(item).join(''));
  writeWordLabels(root, readWordLists(parse('numbering', numbering), styles && parse('styles', styles)));
  return Array.from(root.getElementsByTagNameNS(main, 'p')).map((paragraph) => paragraph.textContent.match(wordMarker)?.[2] ?? '');
}
const letters = outline(0, level(0), level(1, 'lowerLetter', '%2)')), legal = outline(0, level(0), level(1, 'decimal', '%1.%2'), level(2, 'decimal', '%1.%2.%3'));

// The expected labels are those LibreOffice prints for the same files, except where a comment says so.
test('LK-109: Word lists go on after a paragraph, start anew where they should and count inner items', () => {
  assert.deepEqual(labels(['1 0', '1 0', '', '1 0', '1 1', '1 1', '1 0', '1 1'], letters + list(1, 0)), ['1.', '2.', '', '3.', 'a)', 'b)', '4.', 'a)']);
  // Lists with the same outline are counted together, unless one sets its own start. That applies once.
  assert.deepEqual(labels(['1 0', '1 0', '2 0', '2 1', '1 0'], letters + list(1, 0) + list(2, 0)), ['1.', '2.', '3.', 'a)', '4.']);
  assert.deepEqual(labels(['1 0', '1 0', '2 0', '2 0', '1 0', '2 0', '3 0', '3 0'], letters + list(1, 0) + list(2, 0, from(0, 1)) + list(3, 0, from(0, 5))), ['1.', '2.', '1.', '2.', '3.', '4.', '5.', '6.']);
  assert.deepEqual(labels(['1 0', '1 1', '1 1', '2 0', '2 1', '2 0', '2 1'], letters + list(1, 0) + list(2, 0, from(1, 3))), ['1.', 'a)', 'b)', '2.', 'c)', '3.', 'a)']);
  assert.deepEqual(labels(['1 0', '1 0', '2 0', '2 0'], letters + outline(1, level(0)) + list(1, 0) + list(2, 1)), ['1.', '2.', '1.', '2.']);
  assert.deepEqual(labels(['1 0', '1 1', '2 1', '2 0'], legal + list(1, 0) + list(2, 0, from(0, 1))), ['1.', '1.1', '1.2', '1.']);
  // Inner items without an item above them.
  assert.deepEqual(labels(['1 1', '1 1', '1 0', '1 2', '1 0'], legal + list(1, 0)), ['1.1', '1.2', '2.', '2.1.1', '3.']);
  // lvlRestart as the file format defines it: 0 is never, 1 only after the first level. LibreOffice does not follow it.
  assert.deepEqual(labels(['1 0', '1 1', '1 0', '1 1'], outline(0, level(0), level(1, 'decimal', '%2.', '<w:lvlRestart w:val="0"/>')) + list(1, 0)), ['1.', '1.', '2.', '2.']);
  assert.deepEqual(labels(['1 0', '1 1', '1 2', '1 1', '1 2', '1 0', '1 2'], outline(0, level(0), level(1), level(2, 'decimal', '%3)', '<w:lvlRestart w:val="1"/>')) + list(1, 0)), ['1.', '1.', '1)', '2.', '2)', '2.', '1)']);
});

test('LK-109: Word lists use their own number format', () => {
  const nth = (format, count) => labels(Array(count).fill('1 0'), outline(0, level(0, format, '(%1)')) + list(1, 0)).at(-1);
  for (const [format, count, label] of [['decimal', 12, '(12)'], ['decimalZero', 9, '(09)'], ['lowerLetter', 28, '(bb)'], ['upperLetter', 3, '(C)'], ['upperRoman', 49, '(XLIX)'], ['lowerRoman', 4, '(iv)'],
    ['ordinal', 11, '(11th)'], ['ordinal', 22, '(22nd)'], ['cardinalText', 21, '(Twenty-one)'], ['ordinalText', 12, '(Twelfth)'], ['ordinalText', 30, '(Thirtieth)'], ['russianLower', 3, '(в)'], ['none', 2, '()'], ['bullet', 2, '•']]) {
    assert.equal(nth(format, count), label, format);
  }
  assert.deepEqual(labels(['1 0', '1 0'], outline(0, level(0, 'decimal', '%1.', '', 7)) + list(1, 0)), ['7.', '8.']);
  const custom = level(0).replace('<w:numFmt w:val="decimal"/>', '<w:numFmt w:val="custom" w:format="001, 002, 003, ..."/>');
  assert.deepEqual(labels(['1 0'], outline(0, custom) + list(1, 0)), ['001.']);
  assert.deepEqual(labels(['1 0', '1 0', '1 1', '1 2'], outline(0, level(0, 'upperRoman', 'Article %1.'), level(1, 'decimal', 'Section %1.%2'), level(2, 'lowerLetter', '%1.%2.%3', '<w:isLgl/>')) + list(1, 0)), ['Article I.', 'Article II.', 'Section II.1', '2.1.1']);
  assert.deepEqual(labels(['1 0', '2 0', '2 0', '1 0'], letters + list(1, 0) + list(2, 0, `<w:lvlOverride w:ilvl="0"><w:startOverride w:val="4"/>${level(0, 'upperLetter', '%1:')}</w:lvlOverride>`)), ['1.', 'D:', 'E:', '6.']);
});

test('LK-109: Word paragraphs take their list from their style', () => {
  const style = (id, own, based, type = 'paragraph') => `<w:style w:type="${type}" w:styleId="${id}">${based ? `<w:basedOn w:val="${based}"/>` : ''}<w:pPr>${own ? `<w:numPr>${own}</w:numPr>` : ''}</w:pPr></w:style>`;
  const one = '<w:numId w:val="1"/>', linked = (id) => `<w:pStyle w:val="${id}"/>`;
  const headings = outline(0, level(0, 'decimal', '%1.', linked('Heading1')), level(1, 'decimal', '%1.%2', linked('Heading2'))) + list(1, 0);
  const styles = style('Heading1', one) + style('Heading2', '<w:ilvl w:val="1"/>' + one) + style('Mine', '', 'Heading2') + style('Off', '<w:numId w:val="0"/>', 'Heading1') + style('Bare', '');
  assert.deepEqual(labels(['Heading1', '', 'Heading2', 'Heading1 0', 'Off', 'Mine', 'Heading1', 'Heading2', 'Heading1 - 1', 'Heading2 1'], headings, styles), ['1.', '', '1.1', '', '', '1.2', '2.', '2.1', '2.2', '2.3']);
  // The list names the style, but the style has no list.
  assert.deepEqual(labels(['Bare', 'Bare'], outline(0, level(0, 'decimal', '%1.', linked('Bare'))) + list(1, 0), styles), ['', '']);
  // An outline that is kept in a list style.
  assert.deepEqual(labels(['2 0', '2 1', '1 0'], letters + outline(1, '<w:numStyleLink w:val="Out"/>') + list(1, 0) + list(2, 1), style('Out', one, '', 'numbering')), ['1.', 'a)', '2.']);
  // Lists that do not exist, and paragraphs that are marked as deleted, are not counted.
  assert.deepEqual(labels(['9 0', '1 0', '1 7'], letters + list(1, 0)), ['', '1.', '']);
  const root = parse('body', item('1 0') + item('1 0').replace('</w:pPr>', '<w:rPr><w:del/></w:rPr></w:pPr>') + item('1 0'));
  assert.deepEqual([...readWordLists(parse('numbering', letters + list(1, 0)), null)(root)].map(({ label }) => label), ['1.', '2.']);
});
