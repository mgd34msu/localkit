// The page is made of src/main.js and four files that it imports: page-parts.js, recipes-page.js, result-view.js and your-files.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import './asset-urls.mjs';
import { ownDirection } from '../../src/shared/direction.js';
import { fittingText, writeNames } from '../../src/shared/chart-names.js';
import { drawChart } from '../../src/shared/charts.js';
import { contentTypes, fieldFit, fitText, typeOf, typesInFile } from '../../src/shared/file-routing.js';
import { readHolidays } from '../../src/shared/holidays.js';
import * as lib from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { redact } from '../../src/shared/extract.js';
import { findHexColors } from '../../src/shared/hex-colors.js';
import { findLookAlikes } from '../../src/shared/look-alikes.js';
import { pageStrings, readPage } from '../../src/shared/pdf-reading.js';
import { findPersonalData } from '../../src/shared/personal-data.js';
import { findPorts } from '../../src/shared/ports.js';
import { runSteps } from '../../src/shared/recipes.js';
import { repeatedKeys, repeatedNote } from '../../src/shared/repeated-keys.js';
import { drawResultChart } from '../../src/shared/result-chart.js';
import { fileText } from '../../src/shared/results.js';
import { styledFace, textStyles } from '../../src/shared/text-styles.js';
import { readTimestamp } from '../../src/shared/timestamps.js';
import { tools as data } from '../../src/tools/data.js';
import { asHex, fromHex } from '../../src/tools/schema.js';
import { mixedLines, mixedText } from '../verification/pdf-line-samples.mjs';
import { assertEven, processorTime } from './processor-time.mjs';

const root = new URL('../../src/', import.meta.url);
const read = (name) => readFileSync(new URL(name, root), 'utf8');
const MADE = { createRecipesPage: 'recipes-page.js', createResultView: 'result-view.js', createYourFiles: 'your-files.js' };

test('every part of the page gets from main.js what it takes', () => {
  const main = read('main.js');
  for (const [name, file] of Object.entries(MADE)) {
    const taken = read(file).match(new RegExp(`function ${name}\\(page\\) \\{\\n  \\(\\{ ([^}]+) \\} = page\\);`))[1].split(', ');
    const given = main.match(new RegExp(`^${name}\\(\\{ (.+) \\}\\);$`, 'm'))[1].split(', ').map((part) => part.match(/^\w+/)[0]);
    assert.deepEqual(given, taken, `src/main.js gives ${name}() other names than src/${file} takes. A missing one is undefined there.`);
    assert.ok(read(file).includes(`\nlet ${taken.join(', ')};\n`), `src/${file} declares what it takes`);
  }
});

// main.js starts the page. A file that imported it would run before main.js has defined anything.
test('no file imports main.js', () => {
  const files = readdirSync(root, { recursive: true }).filter((name) => name.endsWith('.js'));
  assert.ok(files.length > 100);
  assert.deepEqual(files.filter((name) => /(?:from|import|import\()\s*'[./]*\/main\.js'/.test(read(name))), []);
});

test('a field of one line gets one line of a text', () => {
  const line = { type: 'text' }, box = { type: 'textarea' };
  assert.deepEqual(fitText(box, 'a\nb'), { text: 'a\nb', lines: 1 });
  assert.deepEqual(fitText(line, 'a b'), { text: 'a b', lines: 1 });
  assert.deepEqual(fitText(line, 'a b\n'), { text: 'a b', lines: 1 });
  assert.deepEqual(fitText(line, '\r\n \r\n10.0.0.1\r\n10.0.0.2\r10.0.0.3\n'), { text: '10.0.0.1', lines: 3 });
  assert.deepEqual(fitText(line, '\n \n'), { text: '', lines: 0 });
});

test('hex colors in lists, tables, code and beside an emoji are found', async () => {
  const cases = {
    // Lists with slashes
    '#ec3d25/#297cfc/#ffffff': '#ec3d25 #297cfc #ffffff',
    'R/G/B: #f00/#0f0/#00f': '#f00 #0f0 #00f',
    'R/G/B:#f00/#0f0/#00f #abc/white/#def/black/#123': '#f00 #0f0 #00f #abc #def #123',
    '#111/#222/#333/#444 page.html#add docs/a.b/#add': '#111 #222 #333 #444',
    // Minified CSS, and colors without anything between them
    'a{font:12px/1.5#333;color:#000} a{font:80%/20px#fff}': '#333 #000 #fff',
    '#fff#000#111 page#fff#000 docs/1.5#add a/12px/1.5#add': '#fff #000 #111',
    '#abc docs/a.html/#add /#add a.org/x/#fade/#fff': '#abc',
    // Tables with an address in front of the color
    'Site,Color\nhttps://a.org,#ff0000\nhttps://b.org/x?y=1,#00ff00,#0000ff\n': '#ff0000 #00ff00 #0000ff',
    'https://a.org;#ff0000 https://a.org|#ff0000| www.a.org,#abc': '#ff0000 #ff0000 #abc',
    'https://a.org/#fade,#123456 https://a.org/p,#add-comment https://a.org/p,#section': '#123456',
    // Emoji of two signs, letters with marks
    '❤️#ff0000 ▪️#ff0000 🔴#00ff00 1️⃣#abc': '#ff0000 #ff0000 #00ff00 #abc',
    'e\u0301#fff 葛\u{e0100}#abc': '#abc',
    // Signs written with a backslash
    '"#fff\\n#000\\t#111\\r\\n#222" "\\"#fff\\\\n#000\\""': '#fff #000 #111 #222 #fff #000',
    'style=\\u0022color:\\u0020#fff\\u0022 \\u003e#abc': '#fff #abc',
    '<a href=\\"#add\\"> <a href=\\u0022#add\\u0022> docs\\/a.b\\/#add': '',
    'https:\\/\\/a.org\\/p\\/-#abc https://a.org/p/-#abc https://a.org/?a=1\\u0026b=2\\u0026c=3/#fade url(https:\\/\\/a.org\\/b.png)#def': '#def',
  };
  for (const [text, colors] of Object.entries(cases)) assert.equal(findHexColors(text).map(({ index, text: color }) => { assert.equal(text.slice(index, index + color.length), color); return color; }).join(' '), colors, text);
  assert.equal(findHexColors(Array(3000).fill('#ec3d25').join('/')).length, 3000);
  for (const unit of ['#fff/', 'https://a.org,#fff\n', '#fff\\n']) await assertEven((length) => unit.repeat(length / unit.length), findHexColors, 1e5, unit);
});

test('bytes are read as hex from dumps, lists and program code', () => {
  const cases = {
    '0xD 0xA': '0d0a', '0xD0xA': '0d0a', '0xD, 0xA': '0d0a', '\\xC3\\xA9': 'c3a9', '"\\xC3" "\\xA9"': 'c3a9', '{ 0x48, 0x65, 0x6C };': '48656c',
    '48 65': '4865', '48:65-6c': '48656c', '0x4865': '4865', '48,65': '4865', '4 8': '48', '': '',
  };
  for (const [input, bytes] of Object.entries(cases)) assert.equal(asHex(fromHex(input)), bytes, input);
  for (const input of ['abc', 'D, A', '4,8', '0xABC 0xD', '0xG1', 'xyz', '48%65']) assert.throws(() => fromHex(input), /^Error: Enter complete hexadecimal bytes/, input);
});

// The page draws the chart of a result, and csv-chart saves it. Both have to show the same.
test('the saved chart is drawn like the one on the page', () => {
  const body = (source, name) => new RegExp(`function ${name}\\((canvas[^]*?\n)\\}\n`).exec(source)?.[1];
  const page = body(read('result-view.js'), 'drawChart');
  if (page) assert.equal(body(read('shared/result-chart.js'), 'drawResultChart'), page, 'src/shared/result-chart.js draws another chart than src/result-view.js');
  else assert.match(read('result-view.js'), /from '\.\/shared\/result-chart\.js'/);
  const written = [], { document, getComputedStyle } = globalThis;
  Object.assign(globalThis, { document: {}, getComputedStyle: () => ({ getPropertyValue: () => '#000' }) });
  try {
    const context = new Proxy({ canvas: { width: 720, height: 340 }, measureText: (text) => ({ width: text.length * 7 }), fillText: (text) => written.push(text) }, { get: (own, name) => own[name] ?? (() => {}), set: () => true });
    drawResultChart({ width: 720, height: 340, getContext: () => context }, { mode: 'Bar', points: [['Northern region', 1], ['Southern region', 2], ['Eastern region', 3]], label: 'Sales' });
  } finally { Object.assign(globalThis, { document, getComputedStyle }); }
  for (const name of ['Northern region', 'Southern region', 'Eastern region']) assert.ok(written.includes(name), `${name} is cut: ${written}`);
});

test('look-alikes of the slash are found behind each other and behind a colon', () => {
  const cases = { 'https:\u2044\u2044paypal.com': [2, 'https://paypal.com'], 'a.com\u2044\u2044b': [2, 'a.com//b'], 'file:\u2215\u2215\u2215x': [3, 'file:///x'], '時間：／１': [1, '時間：／1'], '注意:／あ': [0, '注意:／あ'], '「／／」': [0, '「／／」'] };
  for (const [text, [count, plain]] of Object.entries(cases)) { const { found, plain: read } = findLookAlikes(text); assert.deepEqual([found.length, read], [count, plain], text); }
});

test('ports are found by names with a hyphen that the list writes without one', () => {
  const numbers = (query) => findPorts(query).map(([port]) => port).join(' ');
  assert.deepEqual(['pi-hole', 'Home-Assistant', 'node-red', 'pi-', '22/tcp', 'smtp-imap'].map(numbers), ['53', '8123', '1880', numbers('pi'), '22', '']);
  assert.equal(numbers('e-mail'), numbers('email'));
});

test('numbers behind compound words for a phone or fax are personal data', () => {
  const hidden = (text) => findPersonalData(text).map(({ type, value }) => `${type} ${value}`).join();
  for (const word of 'Faxnummer Faxnummern Faxnr. Telefaxnummer Telefaxnr. Telnr. TelNo MobileNo mobileNumber CellNo cellNumber faxNumber telNumber Mobilnummern Handynummern Mobilfunk Mobilfunknummer Mobilrufnummer Mobilnumre Faxes Whatsappnummer smsnummer mobilszám Faxszám Rufnummern Hotlines Faks puhelinnumerot'.split(' '))
    for (const number of ['555-0147', '9876543210']) for (const text of [`${word}: ${number}`, `{"${word}": "${number}"}`, `name;${word}\nAda;${number}`]) {
      assert.equal(hidden(text), `Phone ${number}`, text);
      assert.ok(!/\d/.test(redact(text)), text);
    }
  assert.equal(hidden('Handynummern: 555-0147, 555-0199'), 'Phone 555-0147,Phone 555-0199');
  for (const word of ['Mobility', 'hotel', 'cello', 'telnet', 'Taxnummer', 'Artikelnummer', 'cellar', 'Geschäft']) assert.equal(hidden(`${word}: 9876543210`), '', word);
});

test('a link to a place that the PDF does not have looks like other text', () => {
  const styles = textStyles(), drawn = [], links = [], black = lib.rgb(0, 0, 0);
  const plain = { width: (text, size) => text.length * size, draw: (page, text, { color }) => drawn.push([text, color === black]) }, page = { drawLine: () => drawn.push('line') };
  const face = styledFace({ regular: plain, bold: plain, mono: plain }, 'regular', styles, lib, (page, target) => links.push(target));
  const draw = (link) => { drawn.length = links.length = 0; face.draw(page, styles.mark('word', { link }), { x: 0, y: 0, size: 10, color: black }); return [...drawn, ...links]; };
  const blue = (link) => [['word', false], 'line', link], text = [['word', true]];
  assert.deepEqual(draw('#nowhere'), blue('#nowhere'));
  styles.places = new Set(['end', 'doc-part']);
  assert.deepEqual(['#end', '#Part', '#nowhere', 'https://a.org/'].map(draw), [blue('#end'), blue('#Part'), text, blue('https://a.org/')]);
});

test('text of a PDF: English lines with Arabic or Hebrew words keep their order, and rows of numbers begin with the first', async () => {
  const task = getDocument({ data: new Uint8Array(mixedText()), verbosity: 0 });
  try { assert.deepEqual((await readPage(await (await task.promise).getPage(1))).split('\n'), mixedLines); } finally { await task.destroy(); }
  const item = (str, x, width, dir = 'ltr') => ({ str, dir, transform: [12, 0, 0, 12, x, 700], width, hasEOL: false });
  assert.equal(pageStrings([item('Phone (', 6, 37), item('הטלפון', 43, 31, 'rtl'), item('): 4567 123 03', 74, 67)]), 'Phone (הטלפון): 03 123 4567');
  assert.equal(pageStrings([item('מותק ❤️ 2 1', 6, 60, 'rtl')]), 'מותק ❤️ 2 1');
});

test('a repeated key without visible characters is named in quotes', () => {
  assert.equal(repeatedNote('{"":1,"":2}', 'x.'), 'This key appears more than once in the same object: "". x.');
  for (const [text, ...names] of [['{"a":{"":1,"":2}}', 'a.""'], ['{"":{"b":1,"b":2}}', '"".b'], ['[{" ":1," ":2}]', '[]." "'], ['{"\u200b":1,"\\u200b":2,"\\n":1,"\\n":1}', '"\\u200b"', '"\\n"'], ['{"a b":1,"a b":2,"\u00e9":1,"\u00e9":1}', 'a b', '\u00e9']]) assert.deepEqual(repeatedKeys(text), names, text);
});

test('ranges of holidays are refused in many words and signs, and lists of single days are read', () => {
  const range = /^Holiday dates, line 1: write each day of a range as a date of its own\.$/;
  const between = ['up to and including', 'to and including', 'tot en met', 'do', '>', 'ending', 'to', 'tot', '->', 't/m', 't.e.m.', 'bis und mit', 'bis zum', 'bis einschlie\u00dflich', 'til og med', 'till och med', 't.o.m.', 'hasta el', 'jusqu\u2019\u00e0', 'fino al', 'at\u00e9', 'a\u017c do', 'a\u017e do', 'a\u017e',
    '\u0434\u043e', '\u043f\u043e', 'p\u00e2n\u0103 la', 'ile', '\u00bb', '\u25ba', '\u27f6', '\u2194', '=>', ':', '_', 'and ending', 'ends on', 'end', 'to Boxing Day', 'do poniedzia\u0142ku', 'do poniedzia\u0142ek', 'Wigilia do', '(Thu) >', 'Break ending', 'Break to and including'];
  for (const text of [...between.map((words) => `2026-12-24 ${words} 2026-12-28`), '2026-12-24>2026-12-28', '2026-12-24-t\u0151l 2026-12-28-ig', 'od 2026-12-21 do 2026-12-24', 'poniedzia\u0142ek 2026-12-21 do czwartek 2026-12-24', '2026-12-25 Do 2026-12-28', 'tussen 2026-12-24 en 2026-12-28', 'mi\u0119dzy 2026-12-24 a 2026-12-28', '2026-12-24 tot en met maandag'])
    assert.throws(() => readHolidays(text), (error) => range.test(error.message), text);
  // "Do" and "do" are also a Thursday, a comma ends a name, and signs of lists and tables are no range.
  for (const text of ['2026-12-24 Do 2026-12-28 Mo', '2026-12-24 Do, 2026-12-28 Mo', '2026-12-24 do 2026-12-28 ma', 'ma 2026-12-21 do 2026-12-24', '2026-12-21, do 2026-12-24', '2026-12-24 (do) 2026-12-28', '2026-12-18 School ends, 2027-01-04 School starts', 'Christmas 2026-12-25 Year end 2026-12-31', 'Christmas: 2026-12-25 New Year: 2027-01-01',
    '2026-12-25 \u2022 2027-01-01', '2026-12-25 \u{1f384} 2027-01-01', '<td>2026-12-25</td><td>2027-01-01</td>', '["2026-12-25","2027-01-01"]', '2026-05-01 \u015awi\u0119to Pracy 2026-05-03 Konstytucja']) {
    const { times, note } = readHolidays(text);
    assert.deepEqual([times.length, note], [2, undefined], text);
  }
  assert.throws(() => readHolidays('2026-12-24 > 28'), /"28" is not a date/);
  // The time grows with the length of a line and not with its square.
  const time = (words, count) => {
    const start = processorTime();
    try { readHolidays(`2026-12-24 ${words.repeat(count)}x 2026-12-28 y`); } catch { /* a range */ }
    return processorTime() - start;
  };
  for (const words of [' ', 'Do, ', '>', 'to and ']) assert.ok(time(words, 100000) < 2000, words);
});

test('a date is read with its label, quotes, signs and a weekday in brackets', () => {
  const at = {
    '2026-01-05T08:00:00.000Z': ['Date: Mon, 05 Jan 2026 10:00:00 +0200', 'Date: 2026-01-05 10:00:00 +0200', 'AuthorDate: Mon Jan 5 10:00:00 2026 +0200', 'Received: from a.example (a.example [10.0.0.1])\n by b.example with ESMTPS id x1y2;\n Mon, 05 Jan 2026 10:00:00 +0200'],
    '2026-01-05T10:00:00.000Z': ['Last-Modified: Mon, 05 Jan 2026 10:00:00 GMT', 'expires=Mon, 05-Jan-26 10:00:00 GMT', 'expires=Mon, 05-Jan-26 10:00:00 GMT;', '"date": "2026-01-05T10:00:00Z",', 'Not Before: Jan  5 10:00:00 2026 GMT', 'notBefore=Jan  5 10:00:00 2026 GMT', 'DTSTART:20260105T100000Z', '2026-01-05 (Mon) 10:00 UTC', 'UTC time: 2026-01-05 10:00', 'Created (UTC): 2026-01-05 10:00', 'UTC 2026-01-05 10:00', '2026-01-05 10:00 (UTC)', '- 2026-01-05 10:00Z', '\u201c2026-01-05 10:00Z\u201d'],
    '2026-01-05T15:00:00.000Z': ['EST Jan 5 2026 10:00', 'Jan 5 2026 10:00 (EST)'],
    '2026-01-05T00:00:00.000Z': ['"2026-01-05"', "date='2026-01-05'", '2026-01-05 (Mon)', '2026-01-05(\u6708)', '2026-01-05.', '(2026-01-05)', 'Date - 2026-01-05'],
  };
  for (const [iso, values] of Object.entries(at)) for (const value of values) {
    const { date, note } = readTimestamp(value);
    assert.deepEqual([date.toISOString(), note], [iso, ''], value);
  }
  for (const [value, ...local] of [['Jan 5 2026 (Monday)', 2026, 0, 5], ['05 Jan 2026 (Mo.)', 2026, 0, 5], ['2026 01 05', 2026, 0, 5], ['2026 1 5 10:00', 2026, 0, 5, 10], ['2026 Jan', 2026, 0, 1], ['2026-Jan', 2026, 0, 1], ['Mon-05-Jan-2026', 2026, 0, 5], ['La date est: 5 Jan 2026 10:00', 2026, 0, 5, 10]]) assert.equal(+readTimestamp(value).date, +new Date(...local), value);
  for (const value of ['Date:', 'Date: tomorrow', 'x: 1 2 3', '26 01 05', '2026-01-05 (approx) 10:00', 'Date: ' + 'x'.repeat(1e5)]) assert.throws(() => readTimestamp(value), /^Error: Enter a valid date or timestamp\.$/, value.slice(0, 40));
  assert.throws(() => readTimestamp('Jan 5 2026 10:00 (CET)'), /hours of the time zone CET are not known/);
});

test('a date that could begin with its year in two digits is read with a note', () => {
  const read = (value) => { const { date, note } = readTimestamp(value); return [+date, note]; };
  assert.deepEqual(read('26-01-05'), [+new Date(2005, 0, 26), 'Read as 26 January 2005, with the day first. For 5 January 2026, write 2026-01-05.']);
  assert.deepEqual(read('26/12/05 10:00'), [+new Date(2005, 11, 26, 10), 'Read as 26 December 2005, with the day first. For 5 December 2026, write 2026-12-05.']);
  assert.deepEqual(read('1/5/2026'), [+new Date(2026, 0, 5), 'Read as 5 January 2026, with the month first. For 1 May 2026, write 2026-05-01.']);
  // February 2026 has no 30th, 32 is no day, and nobody writes the year first with points.
  for (const value of ['26-02-30', '31/12/49', '26.01.05', '26/01/2005']) assert.equal(read(value)[1], '', value);
});

test('a short text with a byte order mark is text for a recipe too', async () => {
  const marked = (text, big) => { const bytes = Buffer.from('\ufeff' + text, 'utf16le'); return new Uint8Array(big ? bytes.swap16() : bytes); };
  for (const [text, first] of [['\u0151,\u0171\n1,2\n', '\u0151'], ['a,\u4e09\u4e07\n1,2\n', 'a'], ['\u4e07,\u4e08\n1,2\n', '\u4e07'], ['\u010c,\u0107\n1,2\n', '\u010c']]) for (const big of [false, true]) {
    const bytes = marked(text, big), file = new File([bytes], 'a.csv'), found = await typesInFile(file);
    assert.ok(bytes.length < 32);
    assert.deepEqual(found, ['txt'], text);
    const { text: made } = await runSteps([{ id: 'csv-to-json', values: {} }], { files: [file] }, { find: (id) => data[id] && { id, name: id, ...data[id] }, accepts: (field, item) => fieldFit(field, item, found) });
    assert.equal(Object.keys(JSON.parse(made)[0])[0], first);
  }
  // Control characters and damaged letters are no text, and neither are bytes without the mark.
  for (const bytes of [marked('a\u0001\u0002\u0003'), Uint8Array.of(0xff, 0xfe, 1, 2, 0, 0xd8, 1, 2, 3, 4), Uint8Array.of(0xff, 1, 78, 3, 78, 8, 78)]) assert.deepEqual(contentTypes(bytes), []);
});

test('only a text with letters from the right has the style for its direction, and none with a very long line', () => {
  const hebrew = '\u05e9\u05dc\u05d5\u05dd';
  for (const text of [hebrew, `a\n${hebrew}`, '\u0645\u0631\u062d\u0628\u0627 1', '\ufeb3', '\u200f(1)', '\u{10900}', '\u{1e900}', `${'a'.repeat(100000)}\n${hebrew}`, `${hebrew}\n`.repeat(50000)]) assert.equal(ownDirection(text), true, text.slice(0, 20));
  for (const text of ['', 'abc', '\u4e07 \u{1f600} \u00e9', 'x'.repeat(1e6), hebrew + 'a'.repeat(100000), `a\n${'a'.repeat(100001)}\n${hebrew}`]) assert.equal(ownDirection(text), false, text.slice(0, 20));
});

test('moving pictures, HEIC and camera raw files are pictures, not films', () => {
  const box = (...brands) => { const [major, ...others] = brands, size = 16 + others.length * 4; return new Uint8Array(Buffer.concat([Buffer.from([0, 0, 0, size]), Buffer.from(`ftyp${major}\0\0\0\0${others.join('')}`, 'latin1'), Buffer.from([0, 0, 1, 0, 1, 2, 3])])); };
  const pictures = { type: 'files', accept: 'image/*' }, films = { type: 'files', accept: 'video/*' };
  for (const [brands, first, name, type] of [
    [['avis', 'avif', 'msf1', 'iso8', 'mif1'], 'avif', 'moving.avif', 'image/avif'], [['avif', 'mif1'], 'avif', 'still.avif', 'image/avif'], [['mif1', 'avif', 'miaf'], 'avif', 'a.avif', 'image/avif'],
    [['msf1', 'hevc', 'mif1'], 'heic', 'burst.heic', 'image/heic'], [['hevc', 'msf1'], 'heic', 'burst.heic', 'image/heic'], [['heic', 'mif1'], 'heic', 'a.heic', 'image/heic'], [['mif1', 'heic'], 'heic', 'a.heif', 'image/heif'],
  ]) {
    const bytes = box(...brands), found = contentTypes(bytes);
    assert.deepEqual(found, [first], brands.join());
    for (const given of [type, '']) {
      const file = { name, type: given };
      assert.match(typeOf(file, found), /^image\//, name);
      assert.deepEqual([fieldFit(pictures, file, found), fieldFit(films, file, found)], [2, 0], `${name} as ${given}`);
    }
  }
  const raw = contentTypes(box('crx ', 'isom'));
  assert.deepEqual(raw, ['cr3']);
  assert.equal(typeOf({ name: 'a.cr3', type: 'image/x-canon-cr3' }, raw), 'image/x-canon-cr3');
  // A picture with other letters in front keeps its type too.
  assert.equal(typeOf({ name: 'a.avci', type: 'image/avci' }, contentTypes(box('avci', 'mif1'))), 'image/avci');
  for (const [brands, first] of [[['isom', 'avc1'], 'mp4'], [['qt  '], 'mov'], [['M4A ', 'isom'], 'm4a'], [['M4V ', 'isom'], 'mp4'], [['3gp4'], 'mp4']]) assert.deepEqual(contentTypes(box(...brands)), [first]);
});

test('a recording that was cut anywhere is a film, packed data and texts are not', () => {
  // The bytes 0x47 are the starts of the parts, the others are made of their place.
  const made = (step, cut, parts = 11) => Uint8Array.from({ length: 2048 }, (_, i) => (i + cut) % step === (step === 192 ? 4 : 0) && i < parts * step ? 0x47 : (i * 7919 >> 3) % 0x40);
  for (const step of [188, 192]) for (let cut = 0; cut < step; cut++) assert.deepEqual(contentTypes(made(step, cut)), ['m2ts'], `${step} ${cut}`);
  assert.deepEqual(contentTypes(made(188, 50, 3)), []);
  // Texts full of the letter G, among them one in columns of 188 letters
  for (const text of ['G'.repeat(2048), `${'G'.repeat(187)}\n`.repeat(10), 'ACGTGGCA'.repeat(256), `ab${`G${'x'.repeat(186)}\n`.repeat(10)}`]) assert.deepEqual(contentTypes(new Uint8Array(Buffer.from(text))), ['txt']);
  let seed = 7, wrong = 0;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed >> 16 & 255; };
  for (let i = 0; i < 2000; i++) wrong += contentTypes(Uint8Array.from({ length: 2048 }, random)).includes('m2ts');
  assert.equal(wrong, 0);
});

// A cut label stands for the names that have its parts in their order. None of the cuts goes through a number.
function namesBehind(label, all) {
  const parts = label.split('\u2026'), pattern = new RegExp(`^${parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*?')}$`);
  const found = all.map((name) => name.replace(/\s/g, ' ')).filter((name) => pattern.test(name));
  for (const name of found) {
    let at = 0;
    for (const [i, part] of parts.entries()) {
      const from = i && i === parts.length - 1 ? name.length - part.length : name.indexOf(part, at), to = from + part.length;
      for (const [cut, end] of [[from, i], [to, i < parts.length - 1]]) if (end && part) assert.doesNotMatch(name.slice(0, cut) + '|' + name.slice(cut), /\d[ '\u2019._]?\|[ '\u2019._]?\d/, `${label}: ${name}`);
      at = to;
    }
  }
  return found;
}
const joined = (plan) => plan.labels.map(({ lines }) => lines.join(' '));

test('names with a number are cut under a chart when they stay clear, dates and numbers are not', () => {
  const names = (list, width = 720) => joined(writeNames({ canvas: { width }, measureText: (text) => ({ width: text.length * 7 }), fillText() {} }, list, { left: 60, step: (width - 95) / list.length, y: 300 }));
  assert.deepEqual(names(['Laptop 13 inch silver', 'Laptop 15 inch silver', 'Laptop 17 inch black', 'Tablet 10 inch black', 'Phone 6 inch blue case']), ['Laptop 13 inch\u2026', 'Laptop 15 inch\u2026', 'Laptop 17 inch\u2026', 'Tablet 10 inch\u2026', 'Phone 6 inch bl\u2026']);
  assert.deepEqual(names(Array.from({ length: 7 }, (_, i) => `${i + 1} January 2026`)), Array.from({ length: 7 }, (_, i) => `${i + 1} January\u2026`));
  // The number is not split, and no name that is left out looks the same.
  for (const list of [
    Array.from({ length: 31 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')}`), Array.from({ length: 20 }, (_, i) => `2026-01-05 ${String(i).padStart(2, '0')}:00`),
    Array.from({ length: 12 }, (_, i) => `Order number 10000${i + 10}`), Array.from({ length: 12 }, (_, i) => `Sensor 1.${i + 10} on the roof`), Array.from({ length: 9 }, (_, i) => `Room 12 on floor ${i + 1}`),
  ]) for (const text of names(list)) assert.equal(namesBehind(text, list).length, 1, text);
});

test('no chart writes a part of a number as if it were the whole one', () => {
  const paper = (width = 720) => { const written = [], nothing = () => {}; return { written, canvas: { width, height: 330 }, measureText: (text) => ({ width: text.length * 6.5 }), fillText: (text) => written.push(text), clearRect: nothing, fillRect: nothing, beginPath: nothing, moveTo: nothing, arc: nothing, closePath: nothing, fill: nothing, stroke: nothing }; };
  const list = (count, name) => Array.from({ length: count }, (_, i) => name(i + 1));
  const forms = [
    (i) => `Umsatz ${i} 250 000 Euro`, (i) => `Haus ${i}2 450 000 Euro Kaufpreis`, (i) => `Umsatz ${i}'250'000 CHF`, (i) => `Umsatz ${i}\u2019250\u2019000 CHF`, (i) => `Umsatz ${i}\u202f250\u202f000 Euro`,
    (i) => `Umsatz ${i}.250.000 Euro Ertrag`, (i) => `Tel 030 12 34 ${i + 10} Mustermann`, (i) => `Order ${i}_200 delivered`,
  ];
  for (const form of forms) for (let count = 4; count <= 26; count++) {
    const all = list(count, form), own = writeNames(paper(), all, { left: 60, step: (720 - 95) / count, y: 300 });
    const studio = paper();
    drawChart(studio, { type: 'bar', labels: all, values: all.map((_, i) => i + 1), color: '#fff' });
    const under = joined(own);
    assert.ok(under.length > 1 && new Set(under).size === under.length, `${count}: ${under}`);
    for (const text of under) assert.equal(namesBehind(text, all).length, 1, `${count}: ${text}`);
    // In Data Studio every line under the bars is a part of one name, and no line ends or begins inside a number.
    for (const text of studio.written) {
      if (/^[\d.,]+K?$/.test(text)) continue;
      for (const name of all.map((name) => name.replace(/\s/g, ' '))) {
        const at = name.indexOf(text.replace(/\u2026/g, ''));
        if (at >= 0 && text.length > 3) assert.doesNotMatch(name.slice(0, at + text.replace(/\u2026/g, '').length) + '|' + name.slice(at + text.replace(/\u2026/g, '').length), /\d[ '\u2019._]?\|[ '\u2019._]\d/, `${text}: ${name}`);
      }
    }
  }
  // All seven names are told apart, although none has room for all of its words.
  const wide = writeNames(paper(), list(7, (i) => `Umsatz Filiale S\u00fcd ${i} 250 000 Euro netto`), { left: 60, step: 625 / 7, y: 300 });
  assert.deepEqual(joined(wide), list(7, (i) => `\u2026${i} 250 000\u2026`));
  // A title or a box without room for the number shows the words alone.
  assert.equal(fittingText(paper(), 'Umsatz 1 250 000 Euro', 85), 'Umsatz\u2026');
  assert.equal(fittingText(paper(), 'Umsatz 1 250 000,50 Euro', 125), 'Umsatz\u2026');
  assert.equal(fittingText(paper(), 'Umsatz 1 250 000 Euro', 120), 'Umsatz 1 250 000\u2026');
  assert.equal(fittingText(paper(), 'Host 192.168.100.200', 85), 'Host\u2026');
  assert.equal(fittingText(paper(), '1 250 000 inhabitants', 40), '\u2026');
  // Ten short names stand under a chart of Data Studio, as many as have room.
  const studio = paper();
  drawChart(studio, { type: 'bar', labels: list(20, (i) => 'Q' + i), values: list(20, (i) => i), color: '#fff' });
  assert.equal(studio.written.filter((text) => text.startsWith('Q')).length, 20);
});

test('a very short text with a stray zero byte is a text', async () => {
  const text = (value) => contentTypes(new TextEncoder().encode(value));
  for (const value of ['a,b\n1,\0\n', 'abc\0', '\0abc', 'a.js\0b.js\0', 'n\u00e4\u00e4\0', '\u6771\u4eac\0', 'one\0two\0six\0'.repeat(300)]) assert.deepEqual(text(value), ['txt'], JSON.stringify(value).slice(0, 30));
  assert.deepEqual(text('{"a":\0}'), ['json', 'txt']);
  // Zero bytes alone, more of them than letters, and other control characters are data.
  for (const value of ['\0', '\0\0\0\0', 'ab\0\0\0', '\0\0\0ab', 'abc\0\u0001']) assert.deepEqual(text(value), [], JSON.stringify(value));
  const file = new File(['a,b\n1,\0\n'], 'zero.csv'), found = await typesInFile(file);
  assert.equal(await fileText(file), 'a,b\n1,\0\n');
  const { text: made } = await runSteps([{ id: 'csv-to-json', values: {} }], { files: [file] }, { find: (id) => data[id] && { id, name: id, ...data[id] }, accepts: (field, item) => fieldFit(field, item, found) });
  assert.deepEqual(JSON.parse(made), [{ a: '1', b: '\0' }]);
});

test('two digits follow \\x, and more are refused in every tool that takes typed hex', async () => {
  const long = /^Error: "\\x43af" has more than two digits after \\x\. Write each byte as \\x and two digits\.$/;
  assert.throws(() => fromHex('\\x43af'), long);
  assert.throws(() => fromHex('\\x41 \\x43af'), long);
  assert.throws(() => fromHex('\\X' + 'a'.repeat(1e5)), /^Error: "\\Xa{17}\u2026" has more/);
  for (const [input, bytes] of Object.entries({ '\\x43\\x61': '4361', '\\x43 af': '43af', '\\xA': '0a', '\\x4': '04', '0x43af': '43af', '43af': '43af' })) assert.equal(asHex(fromHex(input)), bytes, input);
  await assert.rejects(async () => data['msgpack-viewer'].run({ input: '\\x43af' }), long);
  // Every tool leaves the blanks to this reader: behind one, the next byte starts.
  const [{ tools: files }, { tools: security }, { tools: developer }] = await Promise.all(['files', 'security', 'developer'].map((name) => import(`../../src/tools/${name}.js`)));
  const file = new File(['0123456789'], 'a.bin'), patched = await files['hex-patcher'].run({ files: [file], offset: 2, patch: '\\x43 af 0x4 0x8', mode: 'Replace' });
  assert.equal(patched.stats['Patched bytes'], 4);
  assert.equal((await developer['hex-decoder'].run({ input: '\\x43 61 \\x66' })).text ?? await developer['hex-decoder'].run({ input: '\\x43 61 \\x66' }), 'Caf');
  for (const id of ['rc4-cipher', 'xor-cipher']) assert.equal((await security[id].run({ input: '\\x43 af 1 2', mode: 'Decrypt', key: 'k', hexKey: false })).text, (await security[id].run({ input: '43af12', mode: 'Decrypt', key: 'k', hexKey: false })).text, id);
});
