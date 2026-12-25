import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDates } from '../../src/shared/extract.js';
import { datesToEvents } from '../../src/shared/ics.js';
import { findXLinks, splitThread, xLength } from '../../src/shared/social-text.js';
import { fileName } from '../../src/shared/words.js';
import { tools as textTools } from '../../src/tools/text.js';
import { tools as socialTools } from '../../src/tools/social.js';
import { tools as kitTools } from '../../src/tools/textkit.js';
import { assertEven, processorTime } from './processor-time.mjs';

const tools = { ...textTools, ...socialTools, ...kitTools };
const run = (id, values) => tools[id].run({ ...Object.fromEntries(tools[id].fields.map((field) => [field.id, field.value])), ...values });

test('LK-484 an unchanged last line is not shown as removed and added', async () => {
  for (const id of ['diff-checker', 'text-diff', 'markdown-diff']) {
    const added = await run(id, { before: 'a\nb', after: 'a\nb\nc', mode: 'Lines' });
    assert.deepEqual(added.stats, { Added: 1, Removed: 0 });
    assert.deepEqual((await run(id, { before: 'a\nb\nc', after: 'a\nb', mode: 'Lines' })).stats, { Added: 0, Removed: 1 });
    assert.deepEqual((await run(id, { before: 'a\nb\n', after: 'a\nb', mode: 'Lines' })).stats, { Added: 0, Removed: 0 });
    assert.deepEqual((await run(id, { before: '', after: 'a', mode: 'Lines' })).stats, { Added: 1, Removed: 0 });
  }
});

const posts = async (values) => (await run('thread-splitter', values)).text.split('\n\n---\n\n');

test('LK-237 a thread keeps line breaks and paragraphs', async () => {
  assert.deepEqual(await posts({ input: 'Title line\n\n- item one\n- item two' }), ['1/1 Title line\n\n- item one\n- item two']);
  assert.deepEqual(await posts({ input: 'First paragraph here.\r\n\r\nSecond paragraph.\nLine two', limit: 40, numbered: false }), ['First paragraph here.\n\nSecond paragraph.', 'Line two']);
});

test('LK-650 X counts Chinese and emoji as 2 and every link as 23', async () => {
  const x = async (input) => (await run('social-character-counter', { input })).table.rows[0][2];
  assert.equal(await x('你'.repeat(200)), -120);
  assert.equal(await x('🙂'.repeat(150)), -20);
  assert.equal(await x('👨‍👩‍👧 🇺🇸 1️⃣'), 280 - 8);
  assert.equal(await x('https://x.org/' + 'a'.repeat(306)), 257);
  assert.equal(await x('see example.com, docs.example.org/a_b and bbc.co.uk.'), 280 - ('see , '.length + ' and .'.length + 3 * 23));
  assert.equal(await x('README.md e.g. 3.5 see.this a@b.com'), 280 - 35);
  assert.equal(await x('plain English text'), 262);
  for (const [limit, text] of [[280, '你好世界。'.repeat(200)], [40, '🙂 '.repeat(100)], [50, 'https://example.com/' + 'x'.repeat(200) + ' word'.repeat(40)]]) {
    const weight = (post) => [...post.replace(/https:\/\/\S+/g, 'x'.repeat(23))].reduce((sum, c) => sum + (c.codePointAt(0) > 4351 ? 2 : 1), 0);
    for (const post of await posts({ input: text, limit })) assert.ok(weight(post) <= limit, `${weight(post)} > ${limit}: ${post}`);
  }
  // With the switch off, every character counts as one.
  assert.equal((await posts({ input: '你'.repeat(200), limit: 280, weighted: false })).length, 1);
});

const chinese = '我喜欢学习中文。今天天气很好。';

test('LK-650 a link that touches Chinese text stays whole and the posts fit', () => {
  const cases = [
    [280, chinese.repeat(4) + 'https://t.co/a' + chinese.repeat(8)],
    [280, chinese.repeat(9) + 'https://example.com/a/long/path/article?id=12345 再见'],
    [100, chinese.repeat(8) + 'example.com' + chinese.repeat(3)],
    [50, '详情见「https://example.com/page」。' + chinese.repeat(5)],
    // Links written without any space, in a run longer than a post.
    [62, 'ok.www.example.orghttps://en.wikipedia.org/wiki/A_(b)www.example.org…https://t.co/a'.repeat(3)],
    [48, 'www.example.orgwordbbc.co.uk/newshttps://en.wikipedia.org/wiki/A_(b)bbc.co.uk/news。'],
  ];
  for (const [limit, text] of cases) {
    const result = splitThread(text, limit);
    for (const post of result) assert.ok(xLength(post) <= limit, `${xLength(post)} > ${limit}: ${post}`);
    const bare = result.map((post) => post.replace(/^\d+\/\d+ /, ''));
    assert.equal(bare.join('').replace(/\s/g, ''), text.replace(/\s/g, ''));
    for (const { text: link } of findXLinks(text)) if (xLength(link) <= limit - 8) assert.ok(bare.some((post) => post.includes(link)), `${link} is cut: ${bare.join(' | ')}`);
  }
  // Words beside a link are still kept whole.
  for (const post of splitThread('看example.com' + '中文'.repeat(100), 41, { numbered: false })) assert.ok(!/^文|中$/.test(post), post);
});

test('LK-650 a thread keeps hashtags written without spaces, and marks stay with their words', async () => {
  const sentence = '今日は東京タワーに行きました。とても楽しかったです。';
  const tagged = sentence.repeat(5) + ' #東京タワー #旅行日記';
  for (let limit = 60; limit <= 300; limit++) {
    const result = splitThread(tagged, limit);
    for (const tag of ['#東京タワー', '#旅行日記']) assert.ok(result.some((post) => post.includes(tag)), `${tag} at ${limit}: ${result.join(' | ')}`);
  }
  const cases = [['今天天气很好#旅行日记 喜欢', '#旅行日记'], ['วันนี้อากาศดีมาก #ท่องเที่ยวไทย สวัสดี', '#ท่องเที่ยวไทย'], ['今天天气很好＃旅行日记 喜欢', '＃旅行日记'],
    ['很好我喜欢学习中文 @小明 今天天气很好', '@小明'], ['今天天气很好我喜欢「#旅行日记」喜欢', '「#旅行日记」']];
  for (const [text, whole] of cases) {
    for (let limit = xLength(whole); limit < 60; limit++) {
      const result = splitThread(text, limit, { numbered: false });
      assert.ok(result.some((post) => post.includes(whole)), `${whole} at ${limit}: ${result.join(' | ')}`);
    }
  }
  for (const text of ['今天天气很好 "东京塔" 今天天气很好', '今天天气很好"东京塔"今天天气很好', '今天很好 "东京塔 很好" 今天']) {
    for (let limit = 8; limit < 40; limit++) {
      // No post ends with the mark that opens the quotation, and none begins with the mark that closes it.
      const fault = text.includes('很好"东京') ? /很好"$|^"今/ : /(^|\s)"$|^"($|\s)/;
      for (const post of splitThread(text, limit, { numbered: false })) assert.ok(!fault.test(post), `${limit}: ${post}`);
    }
  }
  // An inch sign and a currency sign behind a number stay with the number.
  for (let limit = 6; limit < 20; limit++) {
    for (const post of splitThread('长度是5"左右价格是100¥左右', limit, { numbered: false })) assert.ok(!/^["¥]/.test(post), post);
  }
  // A tag longer than a whole post is still divided.
  const long = '#' + '东京'.repeat(40);
  const divided = splitThread(long, 40, { numbered: false });
  assert.equal(divided.join(''), long);
  for (const post of divided) assert.ok(xLength(post) <= 40, post);
});

test('X reads a site name written in Chinese or Japanese as part of a link', () => {
  for (const link of ['https://例え.jp/x', 'https://münchen.de/x', 'https://中文.中国', 'https://www.例え.jp']) assert.equal(xLength(link), 23, link);
  // Text behind the ending or in the path is not part of it: each such character counts 2.
  for (const [text, length] of [['https://example.com再见', 27], ['https://t.co/a我喜欢', 29], ['https://例え.jp再见', 27], ['https://example.museum再见', 27], ['https://example.com。好', 27]]) assert.equal(xLength(text), length, text);
});

test('LK-650 text messages switch to 70 characters outside the GSM alphabet', async () => {
  const sms = async (input) => {
    const result = await run('social-character-counter', { input });
    return [...result.table.rows.at(-1), result.stats['SMS messages'] ?? 1];
  };
  assert.deepEqual(await sms('Price: 5 € [a] ~ Ωπ'.replace('π', '')), ['SMS (GSM-7)', 160, 160 - 22, 1]);
  assert.deepEqual(await sms('a'.repeat(160)), ['SMS (GSM-7)', 160, 0, 1]);
  assert.deepEqual(await sms('a'.repeat(159) + '€'), ['SMS (GSM-7)', 160, -1, 2]);
  assert.deepEqual(await sms('a'.repeat(306)), ['SMS (GSM-7)', 160, -146, 2]);
  assert.deepEqual(await sms('a'.repeat(307)), ['SMS (GSM-7)', 160, -147, 3]);
  assert.deepEqual(await sms('ы'.repeat(70)), ['SMS (Unicode)', 70, 0, 1]);
  assert.deepEqual(await sms('ы'.repeat(135)), ['SMS (Unicode)', 70, -65, 3]);
  assert.deepEqual(await sms('🙂'.repeat(36)), ['SMS (Unicode)', 70, -2, 2]);
});

test('LK-650 the counter counts words and characters as people see them', async () => {
  assert.deepEqual((await run('social-character-counter', { input: '我喜欢学习中文。今天天气很好。' })).stats, { Characters: 15, Words: 7 });
  assert.equal((await run('social-character-counter', { input: '👨‍👩‍👧 ok' })).stats.Characters, 4);
});

test('LK-651 hashtags keep vowel signs, accents and joiners', async () => {
  const input = 'नमस्ते दोस्तों #हिन्दी #भारत #cafe\u0301 #ภาษาไทยที่ #می‌خواهم';
  const tags = ['#हिन्दी', '#भारत', '#cafe\u0301', '#ภาษาไทยที่', '#می‌خواهم'];
  assert.equal(await run('caption-formatter', { input, hashtags: true }), 'नमस्ते दोस्तों\n\n' + tags.join(' '));
  assert.equal(await run('hashtag-formatter', { input: '#दिल्ली #मुंबई दिल्ली' }), '#दिल्ली #मुंबई');
  assert.deepEqual((await run('hashtag-analytics', { input: '#हिंदी #हिन्दी #हिंदी' })).table.rows, [['#हिंदी', 2], ['#हिन्दी', 1]]);
});

test('LK-652 the part of a link behind "#" is no hashtag', async () => {
  for (const link of ['https://example.com/docs#install', 'https://x.org/p/#top', 'example.com/a#b', 'x.com/#top', 'https://a.org/?q=#x']) {
    const input = `Read ${link} today`;
    assert.equal(await run('caption-formatter', { input, hashtags: true }), input);
    assert.equal((await run('extract-hashtags', { input })).note, 'No hashtags were found.');
    assert.equal((await run('hashtag-analytics', { input })).stats.Hashtags, 0);
  }
  assert.equal(await run('caption-formatter', { input: 'Guide: https://x.org/p#setup now #tips', hashtags: true }), 'Guide: https://x.org/p#setup now\n\n#tips');
  assert.equal(await run('extract-hashtags', { input: '今天很好#旅行#美食 C# a#b &#39; (#ok) “#q” ❤️#love Great.#sun ##h' }), '#旅行\n#美食\n#ok\n#q\n#love\n#sun\n#h');
});

test('moving hashtags leaves no doubled spaces and no stray signs', async () => {
  assert.equal(await run('caption-formatter', { input: 'I love #cats and #dogs\n#a b ##h', hashtags: true }), 'I love and\nb\n\n#cats #dogs #a #h');
});

const output = async (id, values) => {
  const result = await run(id, values);
  return typeof result === 'string' ? result : result.text;
};
const braille = (input) => output('braille-translator', { mode: 'Text to Braille', input });
const plain = (input) => output('braille-translator', { mode: 'Braille to Text', input });
// Cells by their dot numbers, as in the Unicode Braille chart: U+2800 plus one bit for each dot.
const dots = (...cells) => cells.map((cell) => String.fromCodePoint(0x2800 + [...String(cell)].reduce((sum, dot) => sum | (1 << (dot - 1)), 0))).join('');
const printable = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');

test('LK-246 digits are written with the letters a to j, 0 as j', async () => {
  const digits = { 1: 1, 2: 12, 3: 14, 4: 145, 5: 15, 6: 124, 7: 1245, 8: 125, 9: 24, 0: 245 };
  for (const [digit, cell] of Object.entries(digits)) {
    assert.equal(await braille(digit), dots(3456, cell));
    assert.equal(await plain(dots(3456, cell)), digit);
  }
  assert.equal(await braille('2026'), dots(3456, 12, 245, 12, 124));
  assert.equal(await braille('1a 3.14 1,000'), [dots(3456, 1, 56, 1), dots(3456, 14, 256, 1, 145), dots(3456, 1, 2, 245, 245, 245)].join(' '));
  for (const value of ['123', 'Room 123', '1a', '5b 7k', '2.a', '1,j', '10:30', '555-123', '3.14.', '4K']) assert.equal(await plain(await braille(value)), value);
});

test('LK-664 Braille keeps line breaks, capitals, quotes and brackets', async () => {
  assert.equal(await braille('Hello (x)'), [dots(6, 125, 15, 123, 123, 135), dots(5, 126, 1346, 5, 345)].join(' '));
  assert.equal(await braille("It's \"OK\""), [dots(6, 24, 2345, 3, 234), dots(6, 2356, 6, 6, 135, 13, 6, 2356)].join(' '));
  const all = [printable, 'Room 123\nFloor 4', 'line one\r\n\ttab', "O'Neil ‘a’ “b” – — €5 £3 90° × ÷", 'NASA 1ST ABC1a', 'Привет 😀 👨‍👩‍👧 é', '(1) [2] {3} <4>', '1/2 5% #3 a@b.co'];
  for (const value of all) assert.equal(await plain(await braille(value)), value.replace(/\r\n/g, '\r\n'), value);
  for (let code = 32; code < 127; code++) {
    for (const value of [String.fromCharCode(code), `1${String.fromCharCode(code)}a`, `A${String.fromCharCode(code)}2`]) assert.equal(await plain(await braille(value)), value, value);
  }
  assert.ok(!(await braille(printable + '\nПривет 😀')).includes('⍰'));
  assert.match((await run('braille-translator', { input: 'я 😀' })).note, /я 😀/);
  // Braille written by 1.1.0 still reads: it had no capital sign and ⠐ for brackets.
  assert.equal(await plain('⠓⠊ ⠐⠭⠐'), 'hi ⠐x⠐');
});

test('LK-665 NATO spelling decodes to the same words and lines', async () => {
  const spell = (input) => output('nato-phonetic', { mode: 'Text to NATO', input });
  const read = (input) => output('nato-phonetic', { mode: 'NATO to text', input });
  assert.equal(await read('Golf Oscar / Hotel Oscar Mike Echo \n November Oscar Whiskey'), 'go home\nnow');
  for (const value of ['SOS 911 help me.', 'go home\nnow', 'a/b and 1/2', 'two  spaces\n\nblank line', 'привет мир 😀 👨‍👩‍👧', printable, 'constructor __proto__']) {
    assert.equal(await read(await spell(value)), value.toLowerCase(), value);
  }
  assert.equal(await read('Alfa Juliet Whisky X-ray constructor'), 'ajwxconstructor');
  // Every kind of space inside a line is written as "/".
  for (const space of ['\u00a0', '\u3000', '\u2009', '\u202f']) assert.equal(await read(await spell(`a${space}b`)), 'a b', space.codePointAt(0).toString(16));
  assert.equal(await read(await spell('\ufeffa')), 'a');
});

test('LK-663 pairs are read as CSV, and a line without a separator changes nothing', async () => {
  const replace = (input, pairs) => run('bulk-replace-csv', { input, pairs });
  const csv = await replace('Hello, World and Sir, or Madam', '"Hello, World","Bye"\n"Sir, or Madam", "Friend"');
  assert.equal(csv.text, 'Bye and Friend');
  assert.equal((await replace('Dear Sir', 'Sir,"Sir, or Madam"')).text, 'Dear Sir, or Madam');
  assert.equal((await replace('a "q" b', '"""q""",r')).text, 'a r b');
  const single = await replace('foo bar secret', 'foo\nsecret,x,y\n"open,a');
  assert.equal(single.text, 'foo bar secret');
  assert.match(single.note, /lines 1 \(foo\), 2 \(secret,x,y\), 3 \("open,a\)/);
  assert.equal((await replace('foo bar', 'foo,\nbar =>')).text, ' ');
  assert.equal((await replace('"x" a=1', '"x" => "y"\n=>nothing')).text, '"y" a=1');
  assert.equal((await replace('6" nail', '6",six')).text, 'six nail');
});

const scale = (recipe, factor = 2) => run('recipe-scaler', { recipe, factor });

test('LK-250 whole numbers with fraction signs, ranges and joined units are scaled whole', async () => {
  const cases = [['1 ½ cups milk', '3 cups milk'], ['1½ cups flour', '3 cups flour'], ['1 to 2 kg potatoes', '2 to 4 kg potatoes'], ['1–2 cloves', '2–4 cloves'],
    ['1 - 2 eggs', '2 - 4 eggs'], ['1½—2 cups', '3—4 cups'], ['200g flour', '400g flour'], ['500ml milk', '1000ml milk'], ['1½tsp salt', '3tsp salt'], ['1-1/2 cups', '3 cups'],
    ['1/4–1/2 tsp', '1/2–1 tsp'], ['1⁄2 cup', '1 cup'], ['1,000 g', '2,000 g'], ['1,5 kg', '3 kg'], ['- 2 eggs', '- 4 eggs'], ['  3 tbsp oil', '  6 tbsp oil'], ['200г муки', '400г муки'], ['2个鸡蛋', '4个鸡蛋'], ['2x eggs', '4x eggs'], ['2 or 3 eggs', '4 or 6 eggs'], ['1 1/2 to 2 1/2 cups', '3 to 5 cups'], ['1. Preheat the oven', '1. Preheat the oven'], ['2) Mix', '2) Mix']];
  for (const [line, wanted] of cases) assert.equal((await scale(line)).text, wanted, line);
  assert.equal((await scale('1 ½ cups', 3)).text, '4 1/2 cups');
  // What is no amount stays, and is named.
  const kept = await scale('Preheat to 180 °C\n2% milk\n180°C oven\n9x13 pan\n1st layer\nSalt to taste\n2 eggs');
  assert.equal(kept.text, 'Preheat to 180 °C\n2% milk\n180°C oven\n9x13 pan\n1st layer\nSalt to taste\n4 eggs');
  assert.deepEqual(kept.stats, { Scaled: 1, 'Not scaled': 5 });
  assert.match(kept.note, /Preheat to 180 °C/);
  assert.match((await scale('1 cup (240 ml) milk')).note, /first amount/);
  assert.equal((await scale('3/4 cup sugar\n1 1/2 cups flour\n2 eggs\n½ tsp salt')).text, '1 1/2 cup sugar\n3 cups flour\n4 eggs\n1 tsp salt');
});

test('LK-250 ranges with a word of another language and "1 and 1/2" are scaled whole', async () => {
  const cases = [['1 à 2 oignons', '2 à 4 oignons'], ['1 a 2 cebollas', '2 a 4 cebollas'], ['1 ou 2 oeufs', '2 ou 4 oeufs'], ['1 oder 2 Eier', '2 oder 4 Eier'], ['2 o 3 huevos', '4 o 6 huevos'],
    ['1 and 1/2 cups milk', '3 cups milk'], ['1 & 1/2 cups', '3 cups'], ['1 and ½ cups', '3 cups'], ['1&½ cups', '3 cups'], ['1 und 1/2 TL Salz', '3 TL Salz'], ['1 to 1 and 1/2 cups', '2 to 3 cups'], ['2 and 3 eggs', '4 and 3 eggs'], ['2 a day', '4 a day']];
  for (const [line, wanted] of cases) {
    const result = await scale(line);
    assert.equal(result.text, wanted, line);
    assert.equal(result.note, undefined, line);
  }
});

test('LK-250 an amount is scaled whole or the line is left and named', async () => {
  const left = ['1 1/2-pound chicken', '1 1/2-inch piece ginger', '1 ½-inch piece ginger', '1 ½-lb steak', '1 and 1/2-pound bird', '1 & ½-inch dice', '1 1/2-cups', '1 1/2cans', '1 1/2" piece ginger',
    '1 1/2: flour', '1 1/2. cup', '1 1/2 % milk', '2 3/4–ounce packs', '1 to 2-inch piece', '1 to 1 1/2-inch piece', '1 1/2-to-2-pound roast', '3 1/2- to 4-pound chicken', '1 - 2-pound bags',
    '1 1/2+2 cups', '1 1 / 2 cups', '1 / 2 cup', '1 - 1/2 cups'];
  for (const line of left) {
    const result = await scale(line);
    assert.equal(result.text, line);
    assert.ok(result.note?.startsWith('Not scaled') && result.note.includes(line), line);
  }
  for (const [line, wanted] of [['2 1-inch pieces', '4 1-inch pieces'], ['1 1/2pints milk', '3pints milk'], ['1tablespoon', '2tablespoon'], ['1 1/2; divided', '3; divided'], ['1 1/2+ cups', '3+ cups'], ['1-1/2 cups', '3 cups']]) {
    assert.equal((await scale(line)).text, wanted, line);
  }
});

test('LK-250 a second amount with a spelled-out unit is named', async () => {
  for (const line of ['1 cup plus 2 tablespoons flour', '1 cup + 2 teaspoons sugar', '1 pound 8 ounces beef', '1 cup (240 milliliters) milk', '1 can (15 ounces) beans', '1 cup plus 2 fl oz cream', '1 cup (2 sticks) butter', '1 quart plus 1 pint stock']) {
    assert.match((await scale(line)).note ?? '', /Only the first amount/, line);
  }
  assert.equal((await scale('2 eggs plus 1 yolk')).note, undefined);
});

test('LK-250 a range that repeats its unit is scaled at both ends', async () => {
  const cases = [['200 g to 250 g flour', '400 g to 500 g flour'], ['200g-250g flour', '400g-500g flour'], ['200 g - 250 g', '400 g - 500 g'], ['1 cup to 1 1/2 cups', '2 cup to 3 cups'],
    ['800 g - 1 kg flour', '1600 g - 2 kg flour'], ['2 tbsp. to 3 tbsp. oil', '4 tbsp. to 6 tbsp. oil'], ['100 g à 150 g', '200 g à 300 g']];
  for (const [line, wanted] of cases) {
    const result = await scale(line);
    assert.equal(result.text, wanted, line);
    assert.equal(result.note, undefined, line);
  }
  assert.equal((await scale('16 oz - 1 package')).text, '32 oz - 1 package');
});

test('LK-674 small amounts are never 0, and decimals stay decimals', async () => {
  assert.equal((await scale('1 g yeast\n2 g salt\n1/4 tsp soda', 0.01)).text, '0.01 g yeast\n0.02 g salt\n0.0025 tsp soda');
  assert.equal((await scale('1/4 tsp', 0.1)).text, '0.025 tsp');
  const same = '1.02 kg beef\n0.02 g saffron\n2.35 kg\n1.27 l\n1.125 l\n0,75 l';
  assert.equal((await scale(same, 1)).text, same);
  assert.equal((await scale('1.5 kg', 0.5)).text, '0.75 kg');
  assert.equal((await scale('1 cup', 1 / 3)).text, '1/3 cup');
  assert.equal((await scale('1 cup', 0.99)).text, '1 cup');
  assert.equal((await scale('1 egg', 0.05)).text, '0.05 egg');
  assert.equal((await scale('100 g', 1.02)).text, '102 g');
});

test('a fraction stays an exact fraction while the number below its line is at most 16', async () => {
  const written = '1/6 tsp\n1/16 tsp\n1/7 cup\n1/10 cup\n1/5 cup\n2/9 cup\n1 5/12 cups';
  assert.equal((await scale(written, 1)).text, written);
  assert.equal((await scale('⅐ cup\n⅒ cup\n⅚ cup', 1)).text, '1/7 cup\n1/10 cup\n5/6 cup');
  assert.equal((await scale('1/3 cup\n1/6 tsp\n1/5 l', 0.5)).text, '1/6 cup\n1/12 tsp\n1/10 l');
  // Beyond that it is rounded as before.
  assert.equal((await scale('1/16 tsp', 0.5)).text, '0.031 tsp');
});

const phone = (input, country = 'US / Canada') => {
  const fields = tools['phone-formatter'].fields;
  const result = run('phone-formatter', { input, defaultCountry: fields[1].options.find((option) => option.startsWith(country)) });
  const lines = Object.fromEntries(result.text.split('\n').map((line) => line.split(': ')));
  return [lines['E.164'], lines.National, result.stats.Valid, lines.Country];
};

test('LK-251 phone numbers with and without the prefix dialled within the country', () => {
  const cases = [
    ['US / Canada', '+12125550123', '(212) 555-0123', ['(212) 555-0123', '1 (212) 555-0123', '1-212-555-0123', '+1 212 555 0123', '001 212 555 0123']],
    ['United Kingdom', '+442079460018', '02079460018', ['020 7946 0018', '+44 20 7946 0018', '+44 (0)20 7946 0018', '+44 020 7946 0018', '(0)20 7946 0018']],
    ['Germany', '+49301234567', '0301234567', ['030 1234567', '+49 30 1234567', '+49 (0) 30 1234567', '0049 30 1234567']],
    ['France', '+33142685300', '0142685300', ['01 42 68 53 00', '+33 1 42 68 53 00', '+33 (0)1 42 68 53 00']],
    ['Italy', '+390669821234', '0669821234', ['06 6982 1234', '+39 06 6982 1234', '0039 06 6982 1234']],
    ['Italy', '+393471234567', '3471234567', ['347 123 4567', '+39 347 123 4567']],
    ['India', '+919876543210', '09876543210', ['098765 43210', '98765 43210', '+91 98765 43210', '+91-098765-43210']],
    ['Brazil', '+5511912345678', '(11) 91234-5678', ['(011) 91234-5678', '11 91234-5678', '+55 11 91234-5678', '+55 (11) 91234-5678']],
    ['Russia', '+79123456789', '89123456789', ['8 912 345-67-89', '+7 912 345-67-89', '912 345-67-89']],
    ['Spain', '+34912345678', '912345678', ['912 345 678', '+34 912 345 678']],
  ];
  for (const [country, e164, national, inputs] of cases) {
    for (const input of inputs) {
      const [got, shown, valid] = phone(input, country);
      assert.deepEqual([got, shown, valid], [e164, national, 'Yes'], input);
    }
  }
  assert.equal(phone('1-555-123-4567')[0], '+15551234567');
  assert.deepEqual(phone('+1 242 555 1234'), ['+12425551234', '(242) 555-1234', 'Yes', 'Bahamas']);
  assert.deepEqual(phone('555-1234', 'Bahamas'), ['+12425551234', '(242) 555-1234', 'Yes', 'Bahamas']);
  assert.equal(phone('011 44 20 7946 0018')[0], '+442079460018');
  // In Italy the 0 in brackets belongs to a landline number, and mobile numbers have none.
  for (const input of ['+39 (0)6 6982 1234', '+39 (0) 06 6982 1234', '0039 (0)6 6982 1234']) assert.equal(phone(input)[0], '+390669821234', input);
  assert.equal(phone('+39 (0) 347 1234567')[0], '+393471234567');
  // The "x" of "Fax" is no sign for an extension, and an extension follows a number.
  for (const input of ['Fax 22334455', 'Fax: 22334455', 'Telefax 22 33 44 55', 'Fax# 22334455']) assert.equal(phone(input, 'Norway')[0], '+4722334455', input);
  for (const input of ['22334455x12', '22 33 44 55 x 12', '22334455 ext 12', '22334455#12']) assert.match(run('phone-formatter', { input, defaultCountry: 'Norway (+47)' }).text, /Extension: 12/, input);
  const extended = run('phone-formatter', { input: '+1 212 555 0123 ext. 45' });
  assert.equal(extended.stats.E164, '+12125550123');
  assert.match(extended.text, /Extension: 45/);
});

test('LK-675 short lines are masked whole and nothing is repeated', () => {
  const hide = (input, values) => run('string-obfuscator', { input, ...values });
  assert.equal(hide('abc\n1234\npin12\n\n4111-1111').text, '***\n****\n*in12\n\n*****1111');
  assert.match(hide('abc\n1234\npin12').note, /2 lines/);
  assert.equal(hide('abcdefgh', { keepFirst: 5, keepLast: 5 }).text, '********');
  assert.equal(hide('abcdefgh', { keepFirst: 2, keepLast: 2 }).text, 'ab****gh');
  assert.equal(hide('👨‍👩‍👧a👨‍👩‍👧bc', { keepFirst: 1, keepLast: 1, maskChar: '🔒' }).text, '👨‍👩‍👧🔒🔒🔒c');
});

const escape = (input, format, mode = 'Escape') => run('string-escape', { input, format, mode }).text;
const formats = ['Unicode', 'Hex', 'Octal', 'JSON string'];

test('LK-676 Hex and Octal escape bytes and come back unchanged', () => {
  assert.equal(escape('€', 'Hex'), '\\xe2\\x82\\xac');
  assert.equal(escape('é€', 'Octal'), '\\303\\251\\342\\202\\254');
  const samples = [printable, 'a\nb\r\n\tc', 'price €9 日本 😀 naïve Привет 👨‍👩‍👧', '\0\u0001\b\f\v\u007f\u0085\u2028\ufeff', '\\x41 \\101 \\u0041 "q" \'', '1\u00012', 'a\ud800b'];
  for (let code = 0; code < 256; code++) samples.push(String.fromCharCode(code));
  for (const format of formats) for (const value of samples) assert.equal(escape(escape(value, format), format, 'Unescape'), value, format + ' ' + JSON.stringify(value));
  // Python reads the same bytes: bytes.fromhex('e282ac').decode()
  assert.equal(escape('\\xe2\\x82\\xac', 'Hex', 'Unescape'), Buffer.from('e282ac', 'hex').toString('utf8'));
  // A single byte that is not UTF-8 stands for the character of that number, as written by 1.1.0.
  assert.equal(escape('caf\\xe9 \\351 \\403', 'Hex', 'Unescape'), 'café é ă');
});

test('LK-677 JSON strings are valid JSON both ways', () => {
  for (const value of [printable, 'a\u0001b\b\f', 'naïve a"b\\c', 'x\u2028y', '😀\ud800']) {
    const written = escape(value, 'JSON string');
    assert.equal(JSON.parse(written), value);
    assert.equal(escape(written, 'JSON string', 'Unescape'), value);
  }
  assert.equal(escape('"hello \\"w\\""\n', 'JSON string', 'Unescape'), 'hello "w"');
  assert.match(run('string-escape', { input: '"a" and "b\\n"', format: 'JSON string', mode: 'Unescape' }).note, /not a valid JSON string/);
  assert.equal(escape('a\\nb', 'JSON string', 'Unescape'), 'a\nb');
});

test('LK-936 numeronyms keep accented words and contractions whole', () => {
  assert.equal(run('numeronym-generator', { input: "Zürich café don't привет Ångström, naïveté (internationalization) 我喜欢学习中文" }).text,
    'Z4h c2é d3t п4т Å6m, n5é (i18n) 我喜欢学习中文');
  assert.equal(run('numeronym-generator', { input: 'Zu\u0308rich accessibility x86 3rd' }).text, 'Z4h a11y x16 3rd');
});

// Engines of 2024, as in Node 22.13, look back from every position when a pattern begins with a look behind.
test('long runs of marks, spaces and dots are read in one pass', async () => {
  const limit = (name, work) => {
    const start = processorTime();
    work();
    const time = processorTime() - start;
    assert.ok(time < 1000, `${name} took ${Math.round(time)} ms`);
  };
  const marks = 'क' + '\u093c'.repeat(3e4) + '\u200dख';
  limit('invisible characters', () => run('invisible-char-inspector', { input: marks }));
  for (const unit of [' ', '.', '-', '\n']) limit('file name', () => fileName(unit.repeat(1e5) + 'a'));
  limit('hashtags', () => run('extract-hashtags', { input: '#a https://x.org/b '.repeat(2e4) }));
  limit('threads', () => run('thread-splitter', { input: '你好。'.repeat(4e3) + 'word '.repeat(4e3) }));
  for (const id of ['thread-splitter', 'line-break-formatter']) await assertEven((length) => 'a' + ' '.repeat(length) + 'b \t\nc', (input) => run(id, { input, hashtags: true }), 4000, id);
});

const nbsp = '\u00a0', narrow = '\u202f';
const read = (id, value) => output(id, { input: value });

test('LK-658 a fixed space does not make the first groups of a phone number an amount', async () => {
  for (const number of [`8${nbsp}916${nbsp}123-45-67`, `8${nbsp}800${nbsp}555-35-35`, `91${nbsp}123 45 67`, `22${nbsp}123 45 67`, `+34 612 345${narrow}678`, `10${narrow}123 456 78`, `1${nbsp}800 555 0199`]) {
    assert.equal(await read('text-redactor', number), '[phone]', JSON.stringify(number));
    assert.equal(await read('extract-phone-numbers', number), number, JSON.stringify(number));
  }
  for (const amount of [`1${nbsp}000${nbsp}000 €`, `1${narrow}234${narrow}567,89 €`, `1${nbsp}000${nbsp}000 25 times`, `5${nbsp}000-1200 €`, `10${nbsp}000–20${nbsp}000 km`]) assert.equal(await read('text-redactor', amount), amount, JSON.stringify(amount));
});

test('a range of amounts behind a fixed space is no phone number', async () => {
  for (const value of [`Budget 2${nbsp}500-3500 €`, `1${nbsp}200–1500 kr`, `1${nbsp}250-1500 kg`, `18${nbsp}500-2400 kr`, `ca. 12${nbsp}500-1200 Einwohner`, `€ 2${nbsp}500-3500`, `2${nbsp}500-3500 visitors`, `2${narrow}500-3500 per year`]) {
    assert.equal(await read('text-redactor', value), value, JSON.stringify(value));
    assert.equal(await read('extract-phone-numbers', value), '', JSON.stringify(value));
  }
  for (const number of [`1${nbsp}800${nbsp}555-0199`, `8${nbsp}800${nbsp}555-3535`]) assert.equal(await read('text-redactor', number), '[phone]', JSON.stringify(number));
});

test('a full stop inside 3.A or in front of .NET ends no sentence', async () => {
  const count = async (value) => (await run('word-counter', { input: value })).stats.Sentences;
  for (const value of ['Section 3.A covers it.', 'See item 2.B now.', 'Version 2.Beta is out.', 'Room 4.A12 is free.', 'x!Y is here.']) assert.equal(await count(value), 1, value);
  assert.equal(await count('The .NET Core is ok. .NET 8 is new. Good.'), 3);
  assert.equal(await count('Wait . . .'), 1);
  assert.equal(await count('Is it x? Y is next.'), 2);
  assert.equal(await read('text-summarizer', 'Section 3.A covers it.'), 'Section 3.A covers it.');
});

test('the first letter of a Windows account address is kept', async () => {
  assert.equal(await read('text-redactor', 'Domain\\robert@corp.com'), 'Domain\\[email]');
  assert.equal(await read('extract-emails', 'Domain\\robert@corp.com'), 'robert@corp.com');
  assert.equal(await read('extract-emails', '{"a":"Hi,\\nbob@x.com"}'), 'bob@x.com');
  assert.equal(await read('extract-emails', '{"a":"Hi\\nbob@x.com"}'), 'bob@x.com');
  assert.equal(await read('extract-emails', 'To:\\tnina@x.com'), 'nina@x.com');
  // Folders that begin with n, r or t are no line breaks or tabs, and an inch sign opens no quoted string.
  const paths = [['C:\\temp\\rob@x.org', 'rob@x.org'], ['C:\\rob@x.org', 'rob@x.org'], ['C:\\Program Files\\new\\tina@x.org', 'tina@x.org'], ['\\\\server\\tools\\robert@corp.com', 'robert@corp.com'],
    ['CORP\\rnd\\nina@corp.com', 'nina@corp.com'], ['it is 5" CORP\\nina@corp.com', 'nina@corp.com'], ['"C:\\temp\\nina@corp.com"', 'nina@corp.com'],
    ['{"size":"5 in","a":"Hi\\nbob@x.com"}', 'bob@x.com'], ['{"a":"room 5","b":"x\\ty\\nbob@x.com"}', 'bob@x.com'], ['"C:\\\\temp\\nbob@x.com"', 'bob@x.com']];
  for (const [input, wanted] of paths) assert.equal(await read('extract-emails', input), wanted, input);
});

test('LK-658 a line that begins in capitals inside a quoted string is no Windows folder', async () => {
  const cases = [['{"m":"REPORT\\nSent to\\nbob@x.com"}', 'bob@x.com'], ['{"t":"ID\\tEMAIL\\nbob@x.com\\tal@y.org"}', 'bob@x.com\nal@y.org'], ['{"log":"INFO\\tstart\\nbob@x.com"}', 'bob@x.com'],
    ['"NAME\\tEMAIL\\r\\nbob@x.com\\r\\n"', 'bob@x.com'], ["print('REPORT\\nSent to\\nbob@x.com')", 'bob@x.com'], ['x = `TODO\\nSent to\\nbob@x.com`', 'bob@x.com'], ["print('Sent to\\nbob@x.com')", 'bob@x.com'], ["user = 'Domain\\robert@corp.com'", 'robert@corp.com'],
    // The string began more than 500 characters earlier.
    ['{"log":"' + 'x '.repeat(400) + 'INFO\\tstart\\nbob@x.com"}', 'bob@x.com'],
    // Names behind a drive or a server, and a domain outside quotes, stay whole.
    ["the users' share CORP\\rnd\\nina@corp.com", 'nina@corp.com'], ['say "yes" to CORP\\rnd\\nina@corp.com', 'nina@corp.com'], ["'C:\\temp\\rob@x.org'", 'rob@x.org'], ['"\\\\server\\tools\\robert@corp.com"', 'robert@corp.com']];
  for (const [input, wanted] of cases) assert.equal(await read('extract-emails', input), wanted, input);
});

test('LK-658 phone numbers behind Contact id and ISBN are replaced', async () => {
  assert.equal(await read('text-redactor', 'Contact id 5551234567'), 'Contact id [phone]');
  assert.equal(await read('text-redactor', 'ISBN 555-123-4567'), 'ISBN [phone]');
  assert.equal(await read('text-redactor', 'EAN 555.123.4567'), 'EAN [phone]');
  for (const value of ['Order id 5551234567', 'ISBN 0-306-40615-2', 'ISBN 0306406152', 'ISBN 978-3-16-148410-0', 'EAN 4006381333931', 'UPC 036000291452']) assert.equal(await read('text-redactor', value), value);
});

test('LK-485 the second of two joined dates is found', async () => {
  assert.equal(await read('extract-dates', '2024-01-05/12/03/2026'), '2024-01-05\n12/03/2026');
  assert.equal(await read('extract-dates', '2024-01-05T10:30-12/03/2026'), '2024-01-05T10:30\n12/03/2026');
});

test('LK-650 a thread keeps addresses, times, dates and names whole between Chinese and Japanese text', () => {
  const items = ['info@example.com', '10:30', '10：30', '１０：３０', '2026/12/24', '1,980', 'iPhone-15', 'C++', '.NET', '+81-3-1234', '@tokyo_tower'];
  for (const item of items) {
    const text = `今日は東京タワーに行きました。詳しくは${item}まで。とても楽しかったです。`.repeat(3);
    for (let limit = 36; limit <= 90; limit++) {
      const result = splitThread(text, limit, { numbered: false });
      assert.equal(result.join(''), text);
      assert.equal(result.reduce((count, post) => count + post.split(item).length - 1, 0), 3, `${item} at ${limit}: ${result.join(' | ')}`);
      for (const post of result) assert.ok(xLength(post) <= limit, post);
    }
  }
  // A quotation mark inside such a run still opens or closes.
  for (let limit = 8; limit < 30; limit++) {
    for (const post of splitThread('彼はA "B"と言いました', limit, { numbered: false })) assert.ok(!/^"($|と)|(^| )"$/.test(post), `${limit}: ${post}`);
    for (const post of splitThread('値はsay"OK"です"東京"です', limit, { numbered: false })) assert.ok(!/です"$|^"です/.test(post), `${limit}: ${post}`);
  }
  // A run longer than a whole post is divided, and a kana stays with its separate voicing mark.
  assert.equal(splitThread('日' + 'a-'.repeat(40), 30, { numbered: false }).join(''), '日' + 'a-'.repeat(40));
  for (let limit = 4; limit < 12; limit++) for (const post of splitThread('か\u3099abcか\u3099def', limit, { numbered: false, weighted: false })) assert.ok(!post.startsWith('\u3099'), post);
});

test('LK-485 an offset is taken whole or not at all, also in an interval', async () => {
  const intervals = [
    ['2024-01-05T10:30+05:30/2024-01-05T12:00+05:30', ['2024-01-05T10:30+05:30', '2024-01-05T12:00+05:30'], ['05:00', '06:30']],
    ['2024-01-05T10:30:00-03:30/2024-01-05T12:00:00-03:30', ['2024-01-05T10:30:00-03:30', '2024-01-05T12:00:00-03:30'], ['14:00', '15:30']],
    ['2024-01-05 10:30+05:30/2024-01-05 12:00+05:30', ['2024-01-05 10:30+05:30', '2024-01-05 12:00+05:30'], ['05:00', '06:30']],
    ['2024-01-05T10:30+0530/PT2H', ['2024-01-05T10:30+0530'], ['05:00']],
    ['2024-01-05T10:30+01:00/12:00+01:00', ['2024-01-05T10:30+01:00'], ['09:30']],
    ['2024-01-05T10:30+05/PT2H', ['2024-01-05T10:30+05'], ['05:30']],
    ['see 2024-01-05T10:30+05:30/', ['2024-01-05T10:30+05:30'], ['05:00']],
  ];
  for (const [text, found, times] of intervals) {
    assert.equal(await read('extract-dates', text), found.join('\n'), text);
    const instants = times.map((time) => `2024-01-05T${time}:00.000Z`);
    assert.deepEqual(readDates(text).dates.map((date) => date.instant.toISOString()), instants, text);
    assert.deepEqual(datesToEvents(text).events.map((event) => event.start.toISOString()), instants, text);
  }
  // Two dates joined to each other stay two dates, and the second one is no offset.
  const joined = [['2024-01-05T10:30', '12/03/2026', '-'], ['2024-01-05T10:30', '12/3/26', '-'], ['2024-01-05T10:30', '12-03-2026', '-'], ['2024-01-05T10:30', '12/03/2026', '/'],
    ['2024-01-05T10:30+05:30', '12/03/2026', '/'], ['2024-01-05T10:30+0530', '12/03/2026', '/'], ['2024-01-05T10:30+05:30', '2024-01-06', '-'], ['2024-01-05 10:30+05:30', '2024-01-06', '-']];
  for (const [first, second, mark] of joined) assert.equal(await read('extract-dates', first + mark + second), `${first}\n${second}`, first + mark + second);
  // "-2026" is a year, not an offset of 20 hours.
  assert.equal(await read('extract-dates', '2024-01-05T10:30-2026/01/05'), '2024-01-05T10:30\n2026/01/05');
});

test('small faults beside the findings: phone grouping, thread lengths', async () => {
  assert.match(run('phone-formatter', { input: '+44 20 7946 0018' }).text, /^International: \+44 20 7946 0018$/m);
  // 1.1.0 kept 12 characters free for the number of a post.
  const [first] = await posts({ input: 'abcd '.repeat(60), limit: 100 });
  assert.equal(first, '1/4 ' + 'abcd '.repeat(19).trim());
});
