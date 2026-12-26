import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as W from '../../src/shared/words.js';
import * as X from '../../src/shared/extract.js';
import { tools } from '../../src/tools/text.js';
import { processorTime } from './processor-time.mjs';

const run = async (id, input, values = {}) => {
  const fields = Object.fromEntries(tools[id].fields.map((field) => [field.id, field.value]));
  const result = await tools[id].run({ ...fields, input, ...values });
  return id === 'text-redactor' ? result.text ?? result : result;
};
const list = async (id, input) => {
  const result = await run(id, input);
  return (typeof result === 'string' ? result : result.text).split('\n');
};
const texts = (found) => found.map((item) => item.text);
const family = '👨‍👩‍👧', usa = '🇺🇸';

test('LK-019 redactor replaces addresses before names and finds names in any letter case', async () => {
  assert.equal(await run('text-redactor', 'smith@acme.com SMITH', { names: 'smith' }), '[email] [redacted]');
  assert.equal(await run('text-redactor', 'bob@x.com', { names: 'bob, Bob' }), '[email]');
  assert.equal(await run('text-redactor', 'Alice met ANNA', { names: 'Al, Anna' }), 'Alice met [redacted]');
  assert.equal(await run('text-redactor', 'Ed Tim', { names: 'Ed, ed, Tim' }), '[redacted] [redacted]');
  assert.equal(await run('text-redactor', 'Anna Smith and Smith', { names: 'Smith, Anna Smith' }), '[redacted] and [redacted]');
  assert.equal(await run('text-redactor', 'O’Neil, Jose\u0301, 我是张伟的朋友', { names: "o'neil, José, 张伟" }), '[redacted], [redacted], 我是[redacted]的朋友');
  assert.equal(await run('text-redactor', 'bob_smith SMITH42 smithson', { names: 'Smith' }), 'bob_[redacted] [redacted]42 smithson');
  assert.equal(await run('text-redactor', 'email a@b.co', { names: 'email' }), '[redacted] [email]');
});

test('LK-019 names with hyphens and signs, and names with attached prefixes', async () => {
  assert.equal(await run('text-redactor', 'Mary-Ann Smith met Bob, mary-ann@x.com and MARY\u2011ANN', { names: 'Mary-Ann' }), '[redacted] Smith met Bob, [email] and [redacted]');
  for (let code = 33; code < 127; code++) {
    const char = String.fromCharCode(code);
    if (char === ',') continue;
    for (const name of [`${char}Zoë${char}`, `Zoë${char}Fox`]) assert.equal(await run('text-redactor', `met ${name} there`, { names: name }), 'met [redacted] there', name);
  }
  // "and", "to", "the" and similar words are written together with a name in Arabic and Hebrew.
  assert.equal(await run('text-redactor', 'محمد ومحمد وبمحمد والمحمد محمدان', { names: 'محمد' }), '[redacted] و[redacted] وب[redacted] وال[redacted] محمدان');
  assert.equal(await run('text-redactor', 'مُحَمَّد محمدًا', { names: 'محمد' }), '[redacted] [redacted]ا');
  assert.equal(await run('text-redactor', 'ומשה הלך למשה', { names: 'משה' }), 'ו[redacted] הלך ל[redacted]');
  assert.equal(await run('text-redactor', 'გიორგის', { names: 'გიორგი' }), '[redacted]ს');
});

test('LK-019 names inside text of another script, and names with ß', async () => {
  const names = 'Anna, Smith, Иван, محمد, राम, 張偉';
  const cases = {
    '我是Anna的朋友': '我是[redacted]的朋友', 'Annaさんに会った': '[redacted]さんに会った', 'Smith씨는': '[redacted]씨는', '田中とANNAが来た': '田中と[redacted]が来た', 'คุณAnnaมาแล้ว': 'คุณ[redacted]มาแล้ว',
    '我是Иван的朋友': '我是[redacted]的朋友', '我是محمد的朋友': '我是[redacted]的朋友', '我是राम的朋友': '我是[redacted]的朋友', 'وAnna هنا': 'و[redacted] هنا', 'Mr張偉': 'Mr[redacted]',
    'Joanna Annas Annà Smithson Иванов रामा': 'Joanna Annas Annà Smithson Иванов रामा',
  };
  for (const [text, wanted] of Object.entries(cases)) {
    assert.equal(await run('text-redactor', text, { names }), wanted);
    assert.equal(await run('text-redactor', text.normalize('NFD'), { names }), wanted.normalize('NFD'));
  }
  assert.equal(await run('text-redactor', 'Herr GROSS, Groß', { names: 'Groß' }), 'Herr [redacted], [redacted]');
});

test('LK-019 names behind a line break or another sign written out in letters', async () => {
  const names = 'Anna, Smith';
  assert.equal(await run('text-redactor', '{"note":"Dear all,\\nSmith called\\tAnna"}', { names }), '{"note":"Dear all,\\n[redacted] called\\t[redacted]"}');
  assert.equal(await run('text-redactor', String.raw`\u201cSmith\u201d \\nAnna %20Smith%0AAnna` + ' \x1b[31mSmith\x1b[0m', { names }), String.raw`\u201c[redacted]\u201d \\n[redacted] %20[redacted]%0A[redacted]` + ' \x1b[31m[redacted]\x1b[0m');
  assert.equal(await run('text-redactor', 'nSmith Joanna /nAnna', { names }), 'nSmith Joanna /nAnna');
  assert.equal(await run('text-redactor', String.raw`Call\n5551234567\t0171 1234567\nCard\n4111111111111111\nbob@x.com`), String.raw`Call\n[phone]\t[phone]\nCard\n[card]\n[email]`);
  assert.deepEqual(await list('extract-emails', String.raw`To:\nbob@x.com\tnina@x.com nora@x.com`), ['bob@x.com', 'nina@x.com', 'nora@x.com']);
});

test('LK-238 title case keeps contractions and ordinals', async () => {
  assert.equal(await run('title-case', "DON'T STOP o'neil’s 3rd ANNUAL"), "Don't Stop O'Neil’s 3rd Annual");
  assert.equal(await run('title-case', "it's the 2nd time we're here. JOHN’S café"), "It's The 2nd Time We're Here. John’s Café");
  assert.equal(await run('case-converter', "it's 1st", { style: 'title-case' }), "It's 1st");
  assert.equal(await run('title-case', 'e\u0301lan हिन्दी see https://a.test/Path NODE.JS'), 'É'.normalize('NFD') + 'lan हिन्दी See https://a.test/Path Node.js');
  assert.equal(await run('sentence-case', 'MAIL BOB@SITE.ORG, e.g. NOW. ÉTÉ IS HOT. OK'), 'Mail bob@site.org, e.g. now. Été is hot. Ok');
  assert.equal(await run('sentence-case', "Now I think I'm RIGHT"), "Now I think I'm right");
  assert.equal(await run('title-case', 'ﬁrst ﬂoor straße'), 'First Floor Straße');
});

test('sentence case starts list items with a capital and leaves links and operators alone', async () => {
  assert.equal(await run('sentence-case', '1. first step\n2. second step'), '1. First step\n2. Second step');
  assert.equal(await run('sentence-case', 'a. first\nb. second\n- third\n(c) fourth'), 'A. First\nB. Second\n- Third\n(c) Fourth');
  assert.equal(await run('sentence-case', '1.1. first step\nj. r. tolkien wrote. next'), '1.1. First step\nJ. R. Tolkien wrote. Next');
  assert.equal(await run('sentence-case', 'see https://x.com/watch?v=abc now'), 'See https://x.com/watch?v=abc now');
  assert.equal(await run('sentence-case', 'a!=b is true'), 'A!=b is true');
  assert.equal(await run('sentence-case', 'A) ONE\nB) TWO\n(C) THREE'), 'A) One\nB) Two\n(C) Three');
  assert.equal(await run('sentence-case', 'a) one\nI) two'), 'a) One\nI) Two');
});

test('LK-240 numbers keep thousands separators and hyphens are not signs', async () => {
  assert.deepEqual(await list('extract-numbers', '1,234,567.89 2024-01-05 3-5 -4.5 1e6'), ['1,234,567.89', '2024', '01', '05', '3', '5', '-4.5', '1e6']);
  assert.deepEqual(await list('extract-numbers', '12, 45, 7 and 1,2,3 +12 .25 COVID-19 1.234.567,89'), ['12', '45', '7', '1', '2', '3', '+12', '.25', '19', '1.234.567,89']);
  assert.deepEqual(await list('extract-numbers', '192.168.1.1 is 3.14.'), ['192', '168', '1', '1', '3.14']);
  const grouped = ['12,34,567', '1,23,45,678.90', '1\u202f234\u202f567,89', '1\u00a0234,5', '1\u2009234\u2009567', '1.234,56'];
  for (const value of grouped) assert.deepEqual(await list('extract-numbers', `is ${value} here`), [value]);
  assert.deepEqual(await list('extract-numbers', '温度-5度 気温は-12.5度 อุณหภูมิ-3 COVID-19 3月-5月'), ['-5', '-12.5', '-3', '19', '3', '5']);
  assert.deepEqual(await list('extract-numbers', '12,34 and 1.234,56,7'), ['12', '34', '1.234', '56', '7']);
});

test('LK-242 mail addresses with accents and apostrophes stay whole', async () => {
  const mails = ['jürgen@müller.de', "o'brien@x.com", 'søren@example.dk', 'josé.garcia@x.es', 'jose\u0301@x.es', 'information@bücher.de', 'r&d@corp.com'];
  assert.deepEqual(texts(X.findEmails(mails.join(' '))), mails);
  assert.equal(await run('text-redactor', mails.join(' ')), mails.map(() => '[email]').join(' '));
  assert.deepEqual(await list('extract-emails', "'a@b.co', <c@d.org>. 请联系bob@example.com谢谢 a.b+c@d-e.co.uk."), ['a@b.co', 'c@d.org', 'bob@example.com', 'a.b+c@d-e.co.uk']);
  const unusual = ['bob..smith@x.com', 'taro..yamada@docomo.ne.jp', 'taro.@docomo.ne.jp', 'root@my_host.example.com', 'a_b@x_y.com', 'user@_dmarc.example.com'];
  assert.deepEqual(texts(X.findEmails(unusual.join(' '))), unusual);
  assert.equal(await run('text-redactor', unusual.join(' ')), unusual.map(() => '[email]').join(' '));
  assert.deepEqual(texts(X.findEmails('see...bob@x.com, eve@x.com_ and al@x.com_new')), ['bob@x.com', 'eve@x.com', 'al@x.com']);
  assert.deepEqual(texts(X.findEmails('用户@例子.中国 react@18.2.0 git@10.0.0.1')), ['用户@例子.中国', 'git@10.0.0.1']);
});

test('LK-243 LK-661 readability scores', async () => {
  assert.equal((await run('readability-scorer', 'Interesting information considerably complicates everything.')).stats['Gunning fog'], 42);
  // 0.4 * (18 / 2 + 100 * 5 / 18)
  assert.equal((await run('readability-scorer', 'Our organization eventually completed the difficult renovation. It was a long and slow job for all of us.')).stats['Gunning fog'], 14.7);
  assert.equal((await run('readability-scorer', 'He paid $4.25 for it. She lives in the U.S.A. now.')).stats.Sentences, 2);
  assert.equal((await run('readability-scorer', 'The cat sat. The dog ran')).stats.Sentences, 2);
  const syllables = { 'Simple table people little circle apple': 12, 'Middle purple bottle': 6, 'while whole make smile': 4, 'walked wanted makes boxes tables': 8, 'handled settled troubled struggled twinkled': 10, 'called ruled filled curled crawled': 5, 'café': 2, 'hundred sacred hatred naked wicked rugged crooked infrared': 17, 'embed misled newlywed Mohammed bobsled': 12, 'offered liked hugged bed red shed': 7 };
  for (const [words, count] of Object.entries(syllables)) assert.equal((await run('readability-scorer', words)).stats.Syllables, count, words);
  for (const empty of ['', 'Привет мир.']) {
    const result = await run('readability-scorer', empty);
    assert.equal(result.stats, undefined);
    assert.ok(result.note);
  }
});

const threeSentences = 'Rates rose from 1.75 to 2.25 percent. Dr. Jones of the U.S. office agreed. See docs.example.org for version 3.2.1 details.';
test('LK-244 summarizer keeps numbers, abbreviations and domain names whole', async () => {
  const result = await run('text-summarizer', threeSentences);
  assert.equal(result.stats.Sentences, 3);
  assert.equal(result.text, threeSentences);
  const link = 'Watch https://x.com/watch?v=abc today. Cats are nice.';
  assert.equal((await run('text-summarizer', link)).stats.Sentences, 2);
  assert.equal((await run('text-summarizer', link)).text, link);
  const chinese = await run('text-summarizer', '我喜欢学习中文。今天天气很好。公园很大。', { count: 2 });
  assert.equal(chinese.stats.Sentences, 3);
  assert.match(chinese.note, /天气/);
  assert.ok((await run('keyword-extractor', '天气 天气 今天')).table.rows.some(([word, count]) => word === '天气' && count === 2));
});

test('LK-244 footnote marks and quotes without a space stay in one piece', async () => {
  const wiki = 'The sky is blue.[1] It is wide.[2][3] Birds fly there.[note 4]';
  assert.deepEqual(W.sentences(wiki), ['The sky is blue.[1]', 'It is wide.[2][3]', 'Birds fly there.[note 4]']);
  assert.equal((await run('text-summarizer', wiki)).text, wiki);
  assert.equal((await run('text-summarizer', 'Cats like milk. Python was released in 1991.[1] Dogs like bones.[2]', { count: 2 })).text, 'Cats like milk. Python was released in 1991.[1]');
  assert.equal((await run('text-summarizer', 'It ended.“Good” she said.')).text, 'It ended. “Good” she said.');
  const cases = {
    'It ended."Good" she said. "Bye."': ['It ended.', '"Good" she said.', '"Bye."'],
    'Es endete.„Gut“, sagte er. Er rief „Halt.“ Dann ging er.': ['Es endete.', '„Gut“, sagte er.', 'Er rief „Halt.“', 'Dann ging er.'],
    '他走了。「好」他说。': ['他走了。', '「好」他说。'],
    'He asked "Why?"[2] Then left.[3]\nIs it?(No) Yes. [4]': ['He asked "Why?"[2]', 'Then left.[3]', 'Is it?', '(No) Yes. [4]'],
    'Lee, A. Title. [2] Jones, B. Other.': ['Lee, A. Title.', '[2] Jones, B. Other.'],
    'It is so.² Then x.² more. Use array.[0] here.': ['It is so.²', 'Then x.² more.', 'Use array.[0] here.'],
    'It works.(see below) Then stop.': ['It works.(see below) Then stop.'],
  };
  for (const [text, wanted] of Object.entries(cases)) assert.deepEqual(W.sentences(text), wanted);
});

test('LK-244 LK-655 a full stop or another mark in front of a word begins it', async () => {
  const cases = {
    'I use .NET every day.': 1, 'We moved to .NET. It works.': 2, 'Save it as .PDF please.': 1, 'Open the .ENV file now.': 1, 'A !IMPORTANT note.': 1, '.NET is good. Yes.': 2,
    'C#/.NET, (.NET) and ".NET" work. Good.': 2, '我用.NET开发。很好。': 2, 'Take .5 mg. Good.': 2, 'It ends ! Then it goes on.': 2,
  };
  for (const [text, count] of Object.entries(cases)) {
    for (const id of ['sentence-counter', 'word-counter', 'text-summarizer']) assert.equal((await run(id, text)).stats.Sentences, count, `${id}: ${text}`);
    if (!text.includes('很')) assert.equal((await run('text-summarizer', text)).text, text);
  }
  assert.deepEqual(W.sentences('Hello!How are you? Wait ...Then go.'), ['Hello!', 'How are you?', 'Wait ...', 'Then go.']);
  assert.equal(await run('sentence-case', 'Save it as .PDF please. .NET IS GOOD. yes.'), 'Save it as .pdf please. .net is good. Yes.');
});

test('LK-245 IPv6 addresses stay whole, times and hardware addresses are left out', async () => {
  const real = ['2001:db8:85a3::8a2e:370:7334', '2001:db8::1', '::1', '2606:4700:4700::1111', 'fe80::1%eth0', '::ffff:10.0.0.1', '2001:db8:0:0:0:0:2:1', '192.168.1.20'];
  assert.deepEqual(await list('extract-ips', real.join(' ')), real);
  assert.deepEqual(await list('extract-ips', '[2001:db8::2]:443, addr:fe80::1/64. 10.0.0.1:80'), ['2001:db8::2', 'fe80::1', '10.0.0.1']);
  assert.equal((await run('extract-ips', '09:15:00 12:30:45 00:1A:2B:3C:4D:5E 00:11:22:33:44:55:66:77 std::string 1::2::3 1.2.3.4.5')).note, 'No addresses were found.');
  for (const value of ['::', '1::', '1:2:3:4:5:6:7::', '::2:3:4:5:6:7:8']) assert.ok(X.isIPv6(value), value);
  for (const value of ['', ':', '1:2', '1:2:3:4:5:6:7:8:9', '1::2:3:4:5:6:7:8', '12345::', 'g::1', '::1.2.3.256', '1.2.3.4::']) assert.ok(!X.isIPv6(value), value);
});

test('LK-482 words keep the marks of Hindi, Thai and decomposed Latin letters', async () => {
  assert.equal(await run('camel-case', 'हिन्दी भाषा'), 'हिन्दीभाषा');
  assert.equal(await run('snake-case', 'नमस्ते दुनिया'), 'नमस्ते_दुनिया');
  assert.equal(await run('camel-case', 'école naïve'.normalize('NFD')), 'écoleNaïve');
  assert.equal(await run('snake-case', "XMLHttpRequest größeWert don't"), 'xml_http_request_größe_wert_dont');
  assert.equal((await run('word-counter', 'हिन्दी भाषा बहुत सुन्दर है।')).stats.Words, 5);
  assert.equal((await run('word-counter', 'école naïve'.normalize('NFD'))).stats.Words, 2);
  assert.deepEqual(await list('extract-hashtags', '#हिन्दी #दुनिया #ภาษาไทยที่'), ['#हिन्दी', '#दुनिया', '#ภาษาไทยที่']);
  assert.deepEqual(await list('extract-mentions', '@café, (@ada-x) @joséx. a@b.co'.normalize('NFD')), ['@café', '@ada', '@joséx']);
});

test('LK-485 extractors count whole values once and name them correctly', async () => {
  const ips = await run('extract-ips', '10.0.0.1 10.0.0.10 10.0.0.11 10.0.0.10');
  assert.deepEqual(ips.table.rows, [['10.0.0.1', 1], ['10.0.0.10', 2], ['10.0.0.11', 1]]);
  assert.deepEqual(ips.stats, { 'Addresses found': 3 });
  assert.deepEqual((await run('extract-hex-colors', '#abcd and #abcdef01 #abcdef')).table.rows, [['#abcd', 1], ['#abcdef01', 1], ['#abcdef', 1]]);
  assert.equal((await run('extract-mac-addresses', '')).note, 'No MAC addresses were found.');
  assert.equal((await run('extract-uuids', '')).note, 'No UUIDs were found.');
  assert.deepEqual(await list('extract-mac-addresses', '00:11:22:33:44:55 AA:BB:CC:DD:EE:FF:00:11'), ['00:11:22:33:44:55']);
  for (const label of ['mac:', 'eth0:', 'device:', 'node:', 'bssid:', 'iface-', 'face:', 'mac_', '(']) assert.deepEqual(await list('extract-mac-addresses', `${label}00:1a:2b:3c:4d:5e`), ['00:1a:2b:3c:4d:5e'], label);
  assert.deepEqual(await list('extract-mac-addresses', 'IN=eth0 MAC=00:1a:2b:3c:4d:5e:ff:ee:dd:cc:bb:aa:08:00 SRC=10.0.0.1'), ['00:1a:2b:3c:4d:5e', 'ff:ee:dd:cc:bb:aa']);
  assert.equal((await run('extract-mac-addresses', '2001:db8:00:11:22:33:44:55')).note, 'No MAC addresses were found.');
});

// 1.1.0 searched the whole text again for every value it had found, and its mail pattern tried every position of a long
// word. It takes a second or more for each of the first three inputs. The others catch patterns that do the same.
test('LK-485 many different values and long words are read in one pass', async () => {
  const rows = (count, row) => Array.from({ length: count }, (_, i) => row(i, `10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`, `550e8400-e29b-41d4-a716-${String(i).padStart(12, '0')}`)).join('\n');
  const values = rows(10000, (i, ip, uuid) => `${ip} ${uuid}`);
  const log = rows(500, (i, ip, uuid) => `2026-01-05T10:00:00Z user${i}@example.com ${ip} 2001:db8::${i.toString(16)} ${uuid} https://example.com/p/${i} #t${i} 415-555-${String(i).padStart(4, '0')}`);
  const long = ['a', '1 ', 'a:', '[', 'Dr. ', '1. ', 'a. b) ', 'a?', '！', '!', '"', '.', '1,', '00:', '12-', '4111 1111 1111 1111 ', '![a](b)', '_'].map((unit) => unit.repeat(2e4 / unit.length) + (unit === '_' ? '1' : ''));
  // One tool for each way of reading the text.
  const ids = ['text-redactor', 'extract-phone-numbers', 'extract-ips', 'extract-dates', 'extract-mac-addresses', 'markdown-link-extractor', 'extract-urls', 'extract-hashtags', 'extract-numbers', 'text-summarizer', 'sentence-case', 'fancy-to-plain-text'];
  const measure = async (id, text, limit) => {
    const start = processorTime();
    try { await run(id, text, { names: 'alice' }); } catch (error) { assert.match(error.message, /No sentences/); }
    const time = processorTime() - start;
    if (process.env.SHOW_TIMES && time > limit / 4) console.log(id, JSON.stringify(text.slice(0, 20)), Math.round(time));
    assert.ok(time < limit, `${id} took ${Math.round(time)} ms on ${JSON.stringify(text.slice(0, 20))}`);
  };
  for (const id of ['extract-ips', 'extract-uuids']) await measure(id, values, 700);
  for (const id of ['extract-emails', 'text-redactor']) await measure(id, 'a'.repeat(3e4), 700);
  for (const id of ids) for (const text of [log, ...long]) await measure(id, text, 2700);
});

test('LK-654 slugs change only accented Latin and Greek letters', async () => {
  const slugs = {
    'がぎぐ ハパ': 'がぎぐ-ハパ', 'Чайный домик ёлка': 'чайный-домик-ёлка', 'हिन्दी भाषा': 'हिन्दी-भाषा', '한글 제목': '한글-제목',
    'Crème brûlée': 'creme-brulee', 'naïve café': 'naive-cafe', 'Größe': 'große', 'ภาษาไทยที่ดี': 'ภาษาไทยที่ดี', '新しい 文書': '新しい-文書', 'مرحبا بالعالم': 'مرحبا-بالعالم',
    '❤️ love 1️⃣': 'love-1', "Don't panic": 'dont-panic', [family]: '',
  };
  for (const [title, wanted] of Object.entries(slugs)) {
    assert.equal(await run('slug-generator', title), wanted);
    assert.equal(await run('slug-generator', title.normalize('NFD')), wanted);
  }
});

test('LK-655 word and sentence counts in several scripts', async () => {
  const count = async (text) => { const { stats } = await run('sentence-counter', text); return [stats.Words, stats.Sentences]; };
  assert.deepEqual(await count('我喜欢学习中文。今天天气很好。'), [7, 2]);
  assert.deepEqual(await count('It costs 3.14 dollars, i.e. $1,000,000 — well-known.'), [7, 1]);
  assert.deepEqual(await count('Pi is 3.14 and e.g. $2,500,000 is big.'), [8, 1]);
  assert.deepEqual(await count('Dr. Smith went to St. Louis.'), [6, 1]);
  assert.equal((await count('これは日本語の文章です。とても長いです。今日は良い天気です。'))[1], 3);
  const [thaiWords] = await count('ภาษาไทยง่ายมาก');
  assert.ok(thaiWords >= 3 && thaiWords <= 5);
  assert.deepEqual(await count(''), [0, 0]);
  assert.deepEqual((await count('Watch https://x.com/watch?v=abc today.'))[1], 1);
  assert.equal((await run('readability-scorer', 'Watch https://x.com/watch?v=abc today.')).stats.Sentences, 1);
  assert.deepEqual(W.words('U.S.A. now, e.g. node.js 3.2.1 key:value ½ cup x² a..b don’t'), ['U.S.A', 'now', 'e.g', 'node.js', '3.2.1', 'key', 'value', '½', 'cup', 'x', 'a', 'b', 'don’t']);
  assert.equal((await run('character-counter', `${family}${usa} e\u0301`)).stats.Characters, 4);
});

test('sentences keep abbreviations, initials, quotes and wrapped lines together', () => {
  const cases = [
    ['Mr. and Mrs. A. B. Smith vs. Dr. Who.', 'Next one.'],
    ['We live in the U.S.', 'It is big.'],
    ['On Jan. 5 Mr. Lee left at 5 p.m. on foot.', 'See No. 5 and Fig. 2 there.'],
    ['"Really?" she asked.', 'He said "Go."', 'Then left.'],
    ['Use Node.js 3.2.1.', 'See www.example.com/a.b now!'],
    ['it works.', 'now try, etc. and so on'],
    ['نص عربي؟', 'نعم.'],
    ['Он писал.', 'А. С. Пушкин родился.'],
    ['यह अच्छा है।', 'हाँ।'],
    ['1. Open the box', '2. Close it'],
    ['See https://x.com/a?Yes=1!b&c=2?', 'Then www.x.com/?q=1 opens.', 'Good'],
    ['If a!=b then x?y:z holds.', 'Wow!!!ok'],
  ];
  for (const parts of cases) assert.deepEqual(W.sentences(parts.join(/^\d/.test(parts[0]) ? '\n' : ' ')), parts);
  assert.deepEqual(W.sentences('Hello!How are you? 真的吗?今天好!是'), ['Hello!', 'How are you?', '真的吗?', '今天好!', '是']);
  const wrapped = 'This paragraph was wrapped at sixty characters by some\nprogram and still holds one sentence.';
  assert.deepEqual(W.sentences(wrapped), [wrapped]);
  assert.deepEqual(W.sentences('Heading\n\nBuy milk\nCall Bob'), ['Heading', 'Buy milk', 'Call Bob']);
  const text = '  One.  Two two!  ';
  assert.deepEqual(W.sentenceRanges(text), [{ start: 2, end: 6 }, { start: 8, end: 16 }]);
});

test('file names keep their script and are valid on Windows', () => {
  assert.equal(W.fileName('Größe: Eröffnung.pdf'), 'Größe-Eröffnung.pdf');
  assert.equal(W.fileName('写真.jpg'), '写真.jpg');
  assert.equal(W.fileName('a/b\\c?.txt'), 'a-b-c.txt');
  for (const name of ['CON.txt', 'COM¹.txt', 'lpt³', 'CONOUT$']) assert.equal(W.fileName(name), '_' + name);
  assert.equal(W.fileName('tail. '), 'tail');
  assert.equal(W.fileName(' .. ', { fallback: 'document' }), 'document');
  const long = W.fileName(family.repeat(40) + '.png');
  assert.ok(new TextEncoder().encode(long).length <= 200);
  assert.ok(long.endsWith(family + '.png'));
  for (const extension of ['', '.pdf']) {
    const marks = W.fileName('a' + '\u0301'.repeat(200) + extension);
    assert.ok(marks.startsWith('á') && marks.endsWith(extension) && new TextEncoder().encode(marks).length <= 200);
  }
  assert.equal(W.fileName('.'.repeat(300) + 'x', { fallback: 'document' }), 'document');
  assert.equal(W.slug('Größe Eröffnung', { accents: true }), 'größe-eröffnung');
  assert.equal(W.slug('the quick brown fox', { max: 10 }), 'the-quick');
  assert.equal(W.slug('!', { fallback: 'untitled' }), 'untitled');
});

test('LK-656 links keep balanced brackets and are listed once', async () => {
  assert.deepEqual(await list('extract-urls', 'https://en.wikipedia.org/wiki/Foo_(bar) (https://a.org/x), https://b.com/q?x=1!, https://b.com/q?x=1. https://b.org/y] https://c.org/z。'),
    ['https://en.wikipedia.org/wiki/Foo_(bar)', 'https://a.org/x', 'https://b.com/q?x=1', 'https://b.org/y', 'https://c.org/z']);
  assert.deepEqual(await list('extract-urls', "'https://a.com','https://b.com' https://e.org/Rubik's_Cube"), ['https://a.com', 'https://b.com', "https://e.org/Rubik's_Cube"]);
  assert.equal(await run('markdown-link-extractor', '[M](https://en.wikipedia.org/wiki/Mercury_(planet)) [![build](b.svg)](https://ci.test/x) ![no](n.png) [t](<a b> "T")'),
    'M\thttps://en.wikipedia.org/wiki/Mercury_(planet)\nbuild\thttps://ci.test/x\nt\ta b');
  assert.equal(await run('markdown-link-extractor', '[![a](b_(1).svg)](z) [x ![c [d]](<e f> "t") y](w)'), 'a\tz\nx c [d] y\tw');
});

test('LK-658 dates, IP addresses and order numbers are not phones or cards', async () => {
  const plain = '192.168.100.200 on 2024-03-07; ticket 2024-03-07 987654321; ISBN 978-3-16-148410-0; order 2024-01-05 123456789; Backup 2024-03-07 12:30';
  assert.equal(await run('text-redactor', plain), plain);
  assert.deepEqual(await list('extract-phone-numbers', '2024-01-05 (555) 123-4567 192.168.100.200 +1 202-555-0123'), ['(555) 123-4567', '+1 202-555-0123']);
  for (const phone of ['5551234567', '612345678', '+44 20 7946 0958', '+49 (0)30 123456', '06 12 34 56 78', '0171/1234567', '1-800-555-0199', '555.123.4567', '555-1234', '(01234) 567890']) assert.equal(await run('text-redactor', `Call ${phone}, please`), 'Call [phone], please');
  // Test numbers published by the card companies.
  for (const card of ['4111 1111 1111 1111', '4111-1111-1111-1111', '378282246310005', '3782 822463 10005', '5555555555554444', '6011000990139424']) assert.equal(await run('text-redactor', `Paid with ${card} 123.`), 'Paid with [card] 123.');
  assert.equal(await run('text-redactor', 'serial 4111111111111112, ms 1700000000000'), 'serial 4111111111111112, ms 1700000000000');
  for (const card of ['4111  1111  1111  1111', '4111.1111.1111.1111', '4111 - 1111 - 1111 - 1111', '5105 - 1051 - 0510 - 5100', '3782.822463.10005', '4111 1111 1111 1112']) assert.equal(await run('text-redactor', `Paid with ${card}, 12.50`), 'Paid with [card], 12.50');
  // Digits in front of a card do not hide where it starts.
  assert.equal(await run('text-redactor', '2024 4111 1111 1111 1111, 12/26 4111 1111 1111 1111 123, 2024 4111 1111 1111 1112'), '2024 [card], 12/26 [card] 123, 2024 [card]');
  const names = 'file_202401051030.log report_123456789.pdf id_123456789012 tel_555-123-4567 years 2020 2021 2022 2023';
  assert.equal(await run('text-redactor', names), names);
  assert.equal(await run('text-redactor', '_555-123-4567_ x_+49 171 1234567'), '_[phone]_ x_[phone]');
  const joined = '12/03/2026-12/04/2026 01/01/24-01/02/24 01-02-24-03-02-24 2024-01-05-2024-01-06 2024-01-05-10:30 2024-01-05-10.30.00 2024-01-05-10-30-00 2024-01-05 10:30 +0200';
  assert.equal(await run('text-redactor', joined), joined);
  assert.equal(await run('text-redactor', '2024-01-05 10:30 +1415 555 1234, 0123-12-12-12'), '2024-01-05 10:30 [phone], [phone]');
});

test('LK-658 numbers behind a time stamp, next to other scripts and next to other numbers are found', async () => {
  const cases = {
    // Rows of a table: the comma behind the seconds starts the next column.
    '2024-01-05 10:30:00,5551234567,Bob': '2024-01-05 10:30:00,[phone],Bob',
    '2024-01-05 10:31:00,4111111111111111,Bob': '2024-01-05 10:31:00,[card],Bob',
    '2024-01-05 10:30:00,4111 1111 1111 1111': '2024-01-05 10:30:00,[card]',
    '1/2/2024 10:30:15,555-123-4567': '1/2/2024 10:30:15,[phone]',
    '10:30:00,089 123456': '10:30:00,[phone]',
    '2024-01-05 10:30:00,612 345 678 2024-01-05 10:30:00,138 0013 8000': '2024-01-05 10:30:00,[phone] 2024-01-05 10:30:00,[phone]',
    '2024-01-05T10:30:00,020 7946 0958;10:30:00,171 1234567;10:30:00,06 12 34 56 78': '2024-01-05T10:30:00,[phone];10:30:00,[phone];10:30:00,[phone]',
    '2024-01-05 10:30:00,123 4567 INFO': '2024-01-05 10:30:00,123 4567 INFO',
    '10:30:00.5551234567': '10:30:00.[phone]',
    '2024-01-05T10:30:00.123456789Z,5551234567': '2024-01-05T10:30:00.123456789Z,[phone]',
    '2024-01-05 10:30:00,123 [main] INFO': '2024-01-05 10:30:00,123 [main] INFO',
    '2024-01-05-555-123-4567': '2024-01-05-[phone]',
    // No spaces in Chinese and Japanese, attached words in Arabic.
    '卡号4111111111111111谢谢': '卡号[card]谢谢', '我的电话是5551234567谢谢': '我的电话是[phone]谢谢', '电话13800138000': '电话[phone]',
    'カード4111 1111 1111 1111です': 'カード[card]です', '電話090-1234-5678です': '電話[phone]です', 'тел89161234567, факс': 'тел[phone], факс', 'وهاتفي5551234567 شكرا': 'وهاتفي[phone] شكرا',
    'SKU5551234567 tel+49 171 1234567': 'SKU5551234567 tel[phone]',
    // Other numbers next to a phone number.
    'Ring 913 1352 8571. 2024 was good, 83381 742067 10115 Berlin': 'Ring [phone]. 2024 was good, [phone] 10115 Berlin',
    'Call +49 171 1234567. 2024 was good.': 'Call [phone]. 2024 was good.',
    '0171 1234567 0171 7654321': '[phone] [phone]', '07700 900123 07700 900456': '[phone] [phone]', '5551234567 5559876543': '[phone] [phone]', '98765 43210 98765 43211': '[phone] [phone]',
    '+49 30 1234567 10115 Berlin': '[phone] 10115 Berlin', '0171 1234567 10115 Berlin': '[phone] 10115 Berlin', '+15551234567 90210 Beverly Hills': '[phone] 90210 Beverly Hills',
    '90210 020 7946 0958': '90210 [phone]', '5 5 555 123 4567': '5 5 [phone]', '133 0868 7067': '[phone]', '49 511 123 4567': '[phone]', 'order 1234 0171 1234567': 'order 1234 [phone]',
    // Area codes with a full stop or two digits, and wide gaps.
    '0171.1234567, 030.12345678, 030.123456, 08-123456, 09 123456, 312.5551234': '[phone], [phone], [phone], [phone], [phone], [phone]',
    '0171 / 1234567, +49 171/1234567, Rechnung 012/2024': '[phone], [phone], Rechnung 012/2024',
    '513    404    8297': '[phone]',
    'Card 4111    1111    1111    1111, 3782    822463    10005': 'Card [card], [card]',
    '45994455  83938671, 40963306.28929653, Visa4205.4283.4664.4089, SKU4111111111111111': '[card], [card], Visa[card], SKU4111111111111111',
  };
  for (const [text, wanted] of Object.entries(cases)) assert.equal(await run('text-redactor', text), wanted);
  const plain = '$1 000 000 000, €12 345 678, 52.520008 13.404954 100, 52.5200081 13.4049541, 3 7 12 23 34 45, 2019 - 2020 - 2021, 978 3 16 148410 0, 3.14159265358979 5.123456789012345';
  assert.equal(await run('text-redactor', plain), plain);
  assert.equal(await run('text-redactor', '$20 555 123 4567, $500 612 345 678'), '$20 [phone], $500 [phone]');
  assert.deepEqual(await list('extract-phone-numbers', '10:30:00,5551234567 我的电话是5551234568谢谢 $1 000 000 000'), ['5551234567', '5551234568']);
  assert.deepEqual(await list('extract-phone-numbers', '0171 1234567 0171/7654321 (5551234567) (030) 1234567'), ['0171 1234567', '0171/7654321', '5551234567', '(030) 1234567']);
});

test('LK-658 phone numbers behind words such as tickets and order are found', async () => {
  const texts = ['Tickets: %', 'To order: %', 'Orders: %', 'Invoices: %', 'Reference: % (Bob)', 'In any case % works', 'case %', 'Caller ID: %', 'WhatsApp ID %', 'order no. %', 'Item: %', 'Serial %'];
  for (const phone of ['030 12345678', '0800 123 4567', '0171 1234567', '07700 900123', '(030) 12345678', '01712345678', '+15551234567', '555-123-4567']) {
    for (const text of texts) assert.equal(await run('text-redactor', text.replace('%', phone)), text.replace('%', '[phone]'));
  }
  assert.equal(await run('text-redactor', 'Caller ID: 5551234567, caller-id 5551234567, WhatsApp ID 447700900123, to order 5551234567, in any case 5551234567'), 'Caller ID: [phone], caller-id [phone], WhatsApp ID [phone], to order [phone], in any case [phone]');
  assert.deepEqual(await list('extract-phone-numbers', 'Tickets: 030 12345678, order 987654321'), ['030 12345678']);
  const plain = 'ticket 987654321, tickets: 987654321, order 2024-01-05 123456789, Order ID: 987654321, case 987654321, invoice no. 5551234567, ref #987654321 10115 Berlin';
  assert.equal(await run('text-redactor', plain), plain);
  const books = 'ISBN 978-3-16-148410-0, ISBN-13: 978-0-306-40615-7, ISBN 3-16-148410-0, ISBN 81-7525-766-0, UPC 0 12345 67890 5, EAN 4006381333931';
  assert.equal(await run('text-redactor', books), books);
  assert.equal(await run('text-redactor', 'ticket 987654321 5551234567, ISBN 0-306-40615-2 0171 1234567'), 'ticket 987654321 [phone], ISBN 0-306-40615-2 [phone]');
  assert.equal(await run('text-redactor', 'Tel030 12345678, Tel(030) 12345678, SKU5551234567'), 'Tel[phone], Tel[phone], SKU5551234567');
});

test('LK-658 phone numbers next to list numbers, decimals and amounts, and numbers dialled with 011', async () => {
  const cases = {
    '1) 8 (916) 123-45-67': '1) [phone]', '1) 8 916 123 45 67': '1) [phone]', 'Ivan 8 (916) 123-45-67 2': 'Ivan [phone] 2', '8-916-123-45-68 24/7': '[phone] 24/7',
    'Bob 612 34 56 78 1.5': 'Bob [phone] 1.5', '91 123 45 67 1.5': '[phone] 1.5', '1.5 612 34 56 78': '1.5 [phone]', '612 34 56 78 1.5 km': '[phone] 1.5 km', '12.50 612 345 678 99.90': '12.50 [phone] 99.90',
    'Li 138 0013 8000 12': 'Li [phone] 12', '1.5 138 0013 8000': '1.5 [phone]', '1,234.50 0171 1234567': '1,234.50 [phone]',
    '011 44 20 7946 0958': '[phone]', 'Dial 011 44 7700 900123': 'Dial [phone]', '011 86 138 0013 8000': '[phone]', '011442079460958': '[phone]', '011 44 20 7946 0958 2': '[phone] 2', '0118 496 0000 12345': '[phone] 12345',
  };
  for (const [text, wanted] of Object.entries(cases)) assert.equal(await run('text-redactor', text), wanted);
});

test('LK-658 numbers with thousands in fixed spaces are no phone numbers', async () => {
  const plain = ['CA 1\u202f234\u202f567,89 €', '1\u00a0234\u00a0567 km', '12\u202f345\u202f678 habitants', '123\u202f456\u202f789', '123\u00a0456\u00a0789 €', '123\u00a0456\u00a0789,50', '1\u2009234\u2009567', '4\u00a0123\u00a0456\u00a0789\u00a0010', '2024 12\u202f345\u202f678 t'];
  for (const text of plain) {
    assert.equal(await run('text-redactor', text), text);
    assert.deepEqual(X.findPhones(text), []);
  }
  for (const phone of ['+34\u00a0612\u00a0345\u00a0678', '+34 612\u202f345\u202f678', '0171\u00a0123\u00a0456', '06\u202f12\u202f34\u202f56\u202f78', '612\u00a0345\u00a0678', '(030)\u00a0123\u00a0456']) assert.equal(await run('text-redactor', `Call ${phone} now`), 'Call [phone] now');
});

test('LK-658 a phone number is replaced whole whatever stands beside it', async () => {
  const phones = ['555-123-4567', '(555) 123-4567', '5551234567', '+15551234567', '+49 171 1234567', '0171 1234567', '0171.1234567', '020 7946 0958', '06 12 34 56 78', '13800138000'];
  const beside = ['2024-01-05', '10:30', '10:30:00', '10:30:00.5', '2024-01-05 10:30:00', '2024-01-05T10:30:00Z', '01/05/2024', '05.01.2024', '192.168.1.1', '2024', '1999-2000', '3.14', '$5', '10115', '90210', 'Bob', '电话', 'です', 'тел', '我'];
  for (const phone of phones) for (const other of beside) for (const gap of [',', ';', ' ', '\t', '\n', ' - ', ', ', '|', '    ', /[\d$a-z]/i.test(other) ? ':' : '']) {
    for (const text of [other + gap + phone, phone + gap + other]) {
      const result = await run('text-redactor', text);
      assert.ok(/\[(?:phone|card)\]/.test(result) && !/4567|0958|8000|56 78/.test(result), `${text} gives ${result}`);
    }
  }
});

test('LK-659 every invisible character is found and removed', async () => {
  const hidden = ['\u2066', '\u2069', '\u061c', '\u{e0041}', '\u{e0068}', '\u200b', '\u202e', '\ufeff', '\u00ad', '\u3164', '\u0007'];
  const result = await run('invisible-char-inspector', 'a' + hidden.join('b') + 'c');
  assert.equal(result.stats.Invisible, hidden.length);
  assert.equal(result.text, 'a' + 'b'.repeat(hidden.length - 1) + 'c');
  assert.deepEqual(result.table.rows.map((row) => row[0]), hidden.map((_, i) => 1 + i * 2));
  assert.equal((await run('invisible-char-inspector', 'one\u2028two')).text, 'one\ntwo');
  assert.equal((await run('invisible-char-inspector', 'a\ufe0f 😀\ufe01\ufe02')).stats.Invisible, 3);
});

test('LK-660 joiners inside emoji and words stay', async () => {
  for (const text of [family, '\u{1f469}\u200d\u{1f4bb}', '👁️\u200d🗨️', '👩🏽\u200d🚀', 'می‌خواهم', 'क्\u200dष', '❤️ 1️⃣ 🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}']) {
    const result = await run('invisible-char-inspector', text);
    assert.equal(result.text, text);
    assert.equal(result.files.length, 0);
  }
  assert.equal((await run('invisible-char-inspector', 'pay\u200dpal pay\u200cpal')).text, 'paypal paypal');
});

test('LK-662 dates keep seconds and time zone, and month names are whole words', async () => {
  const dates = ['2024-01-05T10:30:00Z', '2025-06-07T08:09:10+05:30', '2025-06-07T08:09:10.250Z', '2024-01-05 10:30:00 +0200', '2024-01-05', '12/03/2026', 'March 5, 2024', '5th Sept 2024'];
  assert.deepEqual(await list('extract-dates', dates.join('; ')), dates);
  assert.equal((await run('extract-dates', 'decades 12, 2024 Marching 5 2024 Junk 12, 2024')).note, 'No dates were found.');
  assert.deepEqual(await list('extract-dates', '2024-01-05 10:30-11:30'), ['2024-01-05 10:30']);
  for (const stamp of ['2024-01-05 10:30+02:00', '2024-01-05 10:30 +0200', '2024-01-05 10:30Z', '2024-01-05 10:30:00-05:00']) assert.deepEqual(await list('extract-dates', `at ${stamp}.`), [stamp]);
  for (const [first, second] of [['12/03/2026', '12/04/2026'], ['01/01/24', '01/02/24'], ['01-01-24', '02-02-24'], ['05-01-2024', '06-01-2024'], ['2024-01-05', '2024-01-06']]) assert.deepEqual(await list('extract-dates', `${first}-${second}`), [first, second]);
  assert.deepEqual(await list('extract-dates', 'start,end\n2024-01-05 10:30:00,2024-01-05 10:45:00\n1,2024-01-05T10:30:00,2024-01-05T11:00:00'), ['2024-01-05 10:30:00', '2024-01-05 10:45:00', '2024-01-05T10:30:00', '2024-01-05T11:00:00']);
  for (const next of ['21.5,OK', '250,OK', '250', '5551234567', '555-123-4567', '612 345 678', '12/03/24']) assert.equal((await list('extract-dates', `2024-01-05 10:30:00,${next}`))[0], '2024-01-05 10:30:00', next);
  assert.deepEqual(await list('extract-dates', '2024-01-05 10:30:00,123 INFO 2024-01-05T10:30:00,123+0100 2024-01-05 10:30:00.123456-05:00'), ['2024-01-05 10:30:00,123', '2024-01-05T10:30:00,123+0100', '2024-01-05 10:30:00.123456-05:00']);
  for (const time of ['10:30', '10.30.00', '10-30-00', '103000']) assert.deepEqual(await list('extract-dates', `2024-01-05-${time}`), ['2024-01-05']);
  assert.equal((await run('extract-dates', 'March 45, 2024; 45 March 2024; 01-02-03-04-05')).note, 'No dates were found.');
});

test('LK-662 month names of other languages that begin like the English ones', async () => {
  const dates = ['15 juli 2024', '5 Januar 2024', '15 januari 2024', '3 Februar 2024', '15 juni 2024', '15 augustus 2024', '1 augusti 2024', '2 marts 2024', '1 mars 2024', '15 septembre 2024', '3 novembre 2024', '4 febrero 2024', '4 octubre 2024'];
  assert.deepEqual(await list('extract-dates', dates.join('; ')), dates);
  assert.equal((await run('extract-dates', 'decades 12, 2024 Marching 5 2024 Junk 12, 2024 Marketing 5 2024 Mayor 5 2024 Decent 5 2024 Mary 5 2024 12 months 2024')).note, 'No dates were found.');
});

test('LK-931 numbers sort by value', async () => {
  assert.equal(await run('sort-lines', '10\n9\n-5\n-10'), '-10\n-5\n9\n10');
  assert.equal(await run('sort-lines', '1.5\n1.05\n1.25', { reverse: true }), '1.5\n1.25\n1.05');
  assert.equal(await run('sort-lines', 'b\n$1,200\n-3 C\n30', { sort: 'Numeric' }), '-3 C\n30\n$1,200\nb');
  assert.equal(await run('sort-lines', 'file10\nfile2'), 'file2\nfile10');
  assert.equal(await run('sort-lines', '1.10\n1.9'), '1.9\n1.10');
});

test('LK-932 styles keep joined emoji and flags whole', async () => {
  assert.equal(await run('upside-down-text', `${family} ${usa} 👍🏽 ab`), `qɐ 👍🏽 ${usa} ${family}`);
  assert.equal(await run('strikethrough-text', `${family} ${usa}a`), `${family}\u0336 ${usa}\u0336a\u0336`);
});

test('LK-933 plain text keeps superscripts and reverses the own styles', async () => {
  assert.equal(await run('fancy-to-plain-text', 'E = mc² ½ ™ ×10³ …'), 'E = mc² ½ ™ ×10³ …');
  assert.equal(await run('fancy-to-plain-text', 'ʜᴇʟʟᴏ Ｈｅｌｌｏ！ ˢᵐᵃˡˡ ﬁt'), 'hello Hello! small fit');
  const source = 'Hello World 1234567890';
  for (const id of ['bold-text-generator', 'italic-text-generator', 'cursive-text-generator', 'strikethrough-text', 'bubble-text']) assert.equal(await run('fancy-to-plain-text', await run(id, source)), source);
  assert.equal(await run('fancy-to-plain-text', await run('small-caps-text', source)), source.toLowerCase());
  assert.equal(await run('fancy-to-plain-text', await run('upside-down-text', source), { upsideDown: true }), source.toLowerCase());
  assert.equal(await run('fancy-to-plain-text', 'ˈkɪtən'), 'ˈkɪtən');
  assert.equal(await run('fancy-to-plain-text', 'ℂ𝕠𝕠𝕝 ⒜⒝⒞ ⅅⅆⅇⅈⅉ ⑩⑴ ℹ️ 你好！'), 'Cool (a)(b)(c) Ddeij 10(1) ℹ️ 你好！');
  // Every letter and digit that Unicode lists as a style of another one, except the signs ℹ and ⅀.
  for (const [first, last] of [[0x2102, 0x2102], [0x210a, 0x2113], [0x2115, 0x2115], [0x2119, 0x211d], [0x2124, 0x2124], [0x2128, 0x2128], [0x212c, 0x212d], [0x212f, 0x2131], [0x2133, 0x2134], [0x213c, 0x213f], [0x2145, 0x2149], [0x2460, 0x24ea], [0xfb20, 0xfb28], [0x1d400, 0x1d7ff]]) {
    for (let code = first; code <= last; code++) {
      const char = String.fromCodePoint(code);
      assert.equal(await run('fancy-to-plain-text', char), char.normalize('NFKC'), code.toString(16));
    }
  }
});

test('words count the same in Firefox, which calls the last word of a Chinese or Thai text and some Hindi words no word', async () => {
  const own = Intl.Segmenter;
  // As Firefox does it: a word directly in front of a space, a sign or the end is none.
  Intl.Segmenter = class {
    constructor(...options) { this.by = new own(...options); }
    segment(text) { const all = [...this.by.segment(text)]; return all.map((part, i) => ({ ...part, isWordLike: part.isWordLike && (/^[\x20-\x7e]/.test(part.segment) || Boolean(all[i + 1]?.isWordLike)) })); }
  };
  try {
    const firefox = await import('../../src/shared/words.js?firefox');
    for (const text of ['我喜欢学习中文。今天天气很好。', '天气 今天 東京 서울', 'हिन्दी भाषा बहुत सुन्दर है।', 'สวัสดีชาวโลก วันนี้อากาศดี', '時々、人々', "It's rock-'n'-roll at 24-hour ½ U.S.A. cafés", '々 〻 ・ 「」 … -']) {
      assert.deepEqual(firefox.words(text), W.words(text), text);
      assert.equal(firefox.countWords(text), W.countWords(text), text);
    }
  } finally { Intl.Segmenter = own; }
  assert.deepEqual([W.countWords('我喜欢学习中文。今天天气很好。'), W.countWords('हिन्दी भाषा बहुत सुन्दर है।'), W.countWords('々 … -')], [7, 5, 0]);
});
