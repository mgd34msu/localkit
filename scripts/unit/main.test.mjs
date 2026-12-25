// The page is made of src/main.js and four files that it imports: page-parts.js, recipes-page.js, result-view.js and your-files.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fitText } from '../../src/shared/file-routing.js';
import * as lib from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { redact } from '../../src/shared/extract.js';
import { findHexColors } from '../../src/shared/hex-colors.js';
import { findLookAlikes } from '../../src/shared/look-alikes.js';
import { pageStrings, readPage } from '../../src/shared/pdf-reading.js';
import { findPersonalData } from '../../src/shared/personal-data.js';
import { findPorts } from '../../src/shared/ports.js';
import { drawResultChart } from '../../src/shared/result-chart.js';
import { styledFace, textStyles } from '../../src/shared/text-styles.js';
import { asHex, fromHex } from '../../src/tools/schema.js';
import { mixedLines, mixedText } from '../verification/pdf-line-samples.mjs';
import { processorTime } from './processor-time.mjs';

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

test('hex colors in lists, tables, code and beside an emoji are found', () => {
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
  const time = (unit, length) => { const start = processorTime(); findHexColors(unit.repeat(length / unit.length)); return processorTime() - start; };
  for (const unit of ['#fff/', 'https://a.org,#fff\n', '#fff\\n']) {
    time(unit, 5e4);
    const short = time(unit, 1e5), long = time(unit, 8e5);
    assert.ok(long < Math.max(short, 20) * 24, `${unit}: ${Math.round(short)} ms, ${Math.round(long)} ms`);
  }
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
