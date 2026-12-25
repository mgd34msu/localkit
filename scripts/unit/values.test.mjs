// Mail addresses, links, numbers, IP addresses and dates in texts: src/shared/extract-mail.js and extract-values.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findDates, findEmails, findIPs, findLinks, findNumbers, markdownLinks, readDates, redact } from '../../src/shared/extract.js';
import { marked } from 'marked';
import { datesToEvents } from '../../src/shared/ics.js';
import { findPersonalData } from '../../src/shared/personal-data.js';
import { processorTime } from './processor-time.mjs';

const texts = (found) => found.map(({ text }) => text);
// Each line: the text, then what is found in it.
const compare = (find, rows) => { for (const [text, ...wanted] of rows) assert.deepEqual(find(text), wanted, text); };
const mails = (text) => texts(findEmails(text)), links = (text) => texts(findLinks(text)), numbers = (text) => texts(findNumbers(text)), addresses = (text) => texts(findIPs(text)), dates = (text) => texts(findDates(text));
const hide = (text) => findPersonalData(text).reduceRight((rest, { type, start, end }) => `${rest.slice(0, start)}[${type}]${rest.slice(end)}`, text);

test('a mail address with a file ending, a date or a footnote behind it is found without them', () => {
  compare(mails, [
    ['Open bob@example.com.csv, contact ann@example.org.2 and joe@x.org', 'bob@example.com', 'ann@example.org', 'joe@x.org'],
    ...['.json', '.html', '.jpg', '.pdf', '.docx', '.xlsx', '.txt', '.js', '.zip', '.xml', '.eml', '.PDF', '.2', '.15', '.2026', '.csv.gz', '.tar.gz', '.2024-01-05.zip', '.2024.csv'].map((ending) => [`bob@example.com${ending}`, 'bob@example.com']),
    ['bob@example.photos.csv', 'bob@example.photos'], ['bob@bücher.de.csv', 'bob@bücher.de'], ['bob@a.xn--p1ai.pdf', 'bob@a.xn--p1ai'], ['bob@2x.com.csv', 'bob@2x.com'],
    ['git@10.0.0.1.json', 'git@10.0.0.1'], ['a@example.org-b@example.net.csv', 'a@example.org', 'b@example.net'],
    ['bob@example.zip', 'bob@example.zip'], ['a@x.js.org', 'a@x.js.org'], ['me@host.lan', 'me@host.lan'],
    ...['logo@2x.png', 'icon@3x.webp', 'photo@1.5x.jpg', 'logo@2x.dark.png', 'react@18.2.0', 'pkg@1.0.0-rc.1', 'pkg@1.0.0-beta.2', 'brief@final.pdf', 'brief@final.v2.pdf', 'style@media.css', 'style@app.min.css'].map((name) => [name]),
  ]);
  assert.equal(redact('Open bob@example.com.csv, contact ann@example.org.2'), 'Open [email].csv, contact [email].2');
});

test('the name of a handle behind Chinese, Japanese or Thai text begins behind its first @', () => {
  compare(mails, [
    ['关注@bob.smith@example.com', 'bob.smith@example.com'], ['関注@bob.smith@example.com谢谢', 'bob.smith@example.com'], ['ติดตาม@ann.lee@example.org', 'ann.lee@example.org'],
    ['关注@bob.smith_x@example.com', 'bob.smith_x@example.com'], ['关注@bob@mastodon.social', 'bob@mastodon.social'], ['关注 @bob.smith@example.com', 'bob.smith@example.com'],
    ['用户@例子.中国', '用户@例子.中国'], ['用户@例子.中国@bastion', '用户@例子.中国'], ['张三@mail.example.jp@gw.example.org', '张三@mail.example.jp'], ['张三@example.com@gw.example.org', '张三@example.com'],
  ]);
  assert.equal(redact('关注@bob.smith@example.com'), '关注@[email]');
  assert.deepEqual(findPersonalData('关注@bob.smith@example.com').map(({ value }) => value), ['bob.smith@example.com']);
});

test('signs written as \\u003c, \\x3c or %3C in front of a mail address are no part of it', () => {
  compare(mails, [
    ['{"from":"Bob \\u003cbob@x.com\\u003e"}', 'bob@x.com'], ['Bob\\u00a0bob@x.com', 'bob@x.com'], ['Bob \\u003Cbob@x.com\\u003E', 'bob@x.com'], ['\\x3cbob@x.com\\x3e', 'bob@x.com'], ['{"m":"a\\u0020bob@x.com"}', 'bob@x.com'],
    ['"{\\"from\\":\\"\\\\u003cbob@x.com\\\\u003e\\"}"', 'bob@x.com'], ['{"a":"\\u5173\\u6ce8bob@x.com"}', 'bob@x.com'], ['{"m":"To\\nbob@x.com"}', 'bob@x.com'],
    ['%3Cbob@x.com%3E', 'bob@x.com'], ['to=%20bob@x.com', 'bob@x.com'], ['Bob%20Smith%20%3Cbob@x.com%3E', 'bob@x.com'], ['a=%0Abob@x.com', 'bob@x.com'], ['a=%253Cbob@x.com', 'bob@x.com'],
    ['bob%2Bshop@x.com', 'bob%2Bshop@x.com'], ['o%27brien@x.com', 'o%27brien@x.com'], ['ftp://bob%40example.com@mail.example.com', 'bob%40example.com@mail.example.com'], ['user%10.0.0.1@gw.example.com', 'user%10.0.0.1@gw.example.com'],
    // The account of a Windows domain. It holds a number, not a sign.
    ['CORP\\u1234567@corp.com', 'u1234567@corp.com'], ['"CORP\\u1234567@corp.com"', 'u1234567@corp.com'], ['CORP\\x12345@corp.com', 'x12345@corp.com'], ['DOMAIN\\nina@corp.com', 'nina@corp.com'],
    // Letters of a name and of a domain
    ['{"a":"j\\u00fcrgen@m\\u00fcller.de"}', 'j\\u00fcrgen@m\\u00fcller.de'], ['{"a":"Micha\\u0142@x.pl"}', 'Micha\\u0142@x.pl'],
  ]);
  assert.equal(redact('{"from":"Bob \\u003cbob@x.com\\u003e","cc":"j\\u00fcrgen@m\\u00fcller.de"}'), '{"from":"Bob \\u003c[email]\\u003e","cc":"[email]"}');
});

test('links in JSON are whole, and a star stays unless it ends bold or slanted text', () => {
  compare(links, [
    ['{"next":"https://api.example.com/items?page=2\\u0026limit=50"}', 'https://api.example.com/items?page=2&limit=50'], ['{"u":"https:\\/\\/a.com\\/x"}', 'https://a.com/x'], ['"{\\"u\\":\\"https:\\\\/\\\\/a.com\\\\/x\\"}"', 'https://a.com/x'],
    ['"https://a.com/M\\u00fcnchen?q\\u003d1"', 'https://a.com/München?q=1'], ['"\\u003ca href=\\u0022https://a.com/x\\u0022\\u003e"', 'https://a.com/x'], ['"see https://a.com/x\\nNext"', 'https://a.com/x'], ['\\u0027https://a.com/x\\u0027', 'https://a.com/x'],
    ['"\\x1b]8;;https://a.com\\x1b\\\\Click"', 'https://a.com'], ['\x1b]8;;https://a.com/x\x07Click', 'https://a.com/x'],
    // Search patterns of programs
    ['/https:\\/\\/example\\.com\\/x/'], ['/^https:\\/\\/[^\\s]+/'],
    ['https://*.example.com/*', 'https://*.example.com/*'], ['https://a.com/files/*', 'https://a.com/files/*'], ['(https://a.com/*)', 'https://a.com/*'], ['["https://a.com/*","https://b.com/*"]', 'https://a.com/*', 'https://b.com/*'],
    ['* https://a.com/*', 'https://a.com/*'], ['rm *.txt https://a.com/*', 'https://a.com/*'], ['**Link:** https://a.com/*', 'https://a.com/*'], ['**a\nb https://a.com/*', 'https://a.com/*'],
    ['**https://a.com/x**', 'https://a.com/x'], ['*https://a.com/x*.', 'https://a.com/x'], ['***https://a.com/x***', 'https://a.com/x'], ['**see https://a.com/x**', 'https://a.com/x'], ['**https://a.com/***', 'https://a.com/*'],
    ['**see https://a.com/* and https://b.com/x**', 'https://a.com/*', 'https://b.com/x'],
  ]);
  const text = 'a \\u00fc https:\\/\\/a.com\\/x?a=1\\u0026b=2, b', [{ index, end }] = findLinks(text);
  assert.equal(text.slice(index, end), 'https:\\/\\/a.com\\/x?a=1\\u0026b=2');
});

test('Markdown links with addresses of any length are found', () => {
  const long = 'https://mermaid.live/edit#pako:' + 'eNpVjk'.repeat(900), picture = 'data:image/png;base64,' + 'QUJD'.repeat(1600);
  const found = (text) => markdownLinks(text).map(({ label, url }) => [label, url]);
  assert.deepEqual(found(`[diagram](${long}) and [b](c)`), [['diagram', long], ['b', 'c']]);
  assert.deepEqual(found(`[![logo](${picture})](https://x.com)`), [['logo', 'https://x.com']]);
  assert.deepEqual(found(`[d](<${long}> "title (1)") [e](${long} "title")`), [['d', long], ['e', long]]);
  // Words behind an address without quotation marks: Markdown shows no link there, only the address in the text.
  assert.deepEqual(found(`[a](https://x.com ${'word '.repeat(2000)}) [b](c)`), [['https://x.com', 'https://x.com'], ['b', 'c']]);
  assert.deepEqual(found('[a](b(c)d) [e](f \n\n) [g](<h>)\n[open](x'), [['a', 'b(c)d'], ['g', 'h']]);
});

test('Markdown links are those that a reader sees', () => {
  const found = (text) => markdownLinks(text).map(({ label, url }) => [label, url]);
  compare(found, [
    ['See [docs][d], <https://a.example/x> and `[not](a link)`.\n\n```\n[code](no)\n```\n\n[d]: https://d.example/\n', ['docs', 'https://d.example/'], ['https://a.example/x', 'https://a.example/x']],
    ['[a](b "say \\"hi\\"") [c](d "un)paired") [e](f\\_g)', ['a', 'b'], ['c', 'd'], ['e', 'f_g']], ["[a](b 'it') [c](d (t)) [e](<f g> \"t\") [h]( i )", ['a', 'b'], ['c', 'd'], ['e', 'f g'], ['h', 'i']],
    ['[Docs][] and [docs] and [x][DOCS] and [none][no]\n\n[docs]: <a b> "t"', ['Docs', 'a b'], ['docs', 'a b'], ['x', 'a b']], ['[a](b?x=1&amp;y=2) [c &amp; d](e)', ['a', 'b?x=1&y=2'], ['c & d', 'e']],
    ['<ann@x.org> www.a.com https://b.com/x.', ['ann@x.org', 'mailto:ann@x.org'], ['www.a.com', 'http://www.a.com'], ['https://b.com/x', 'https://b.com/x']],
    ['~~~\n[a](b)\n~~~\n\n    [c](d)\n\n``[e`](f)`` \\[g](h) [i\\]](j)', ['i]', 'j']], ['- item\n\n      [code](no)\n\n  [li](yes)\n> [q](r)', ['li', 'yes'], ['q', 'r']], ['| a |\n|---|\n| [x](y) |\n| `[n](o)` |', ['x', 'y']],
    ['<p align="center"><a href="https://x.com?a=1&amp;b=2"><img src="b.svg" alt="Build"></a> <a name="t"></a>[no](md)</p>\n\n[yes](md)', ['Build', 'https://x.com?a=1&b=2'], ['yes', 'md']], ["one <a class=k href='q'>two *three*</a> [b](c)", ['two three', 'q'], ['b', 'c']], ['<!-- <a href="x">n</a> -->\n\n<script>"<a href=x>n</a>"</script>'],
    ['---\nurl: https://no.com\n---\n[a](b)', ['a', 'b']], ['---\n\n[a](b)\n\n---', ['a', 'b']], ['![i](p.png) [![one](1.png) and ![two](2.png)](n)', ['one and two', 'n']], ['nothing (here) [at] all'],
    // The Markdown package calls itself for each of these.
    ['> '.repeat(20000) + '[a](b)', ['a', 'b']], ['1. '.repeat(20000) + '[a](b)', ['a', 'b']], ['- '.repeat(20000) + '[a](b)', ['a', 'b']],
  ]);
});

test('a backslash with n, r or t in front of a mail address is a line break in code and JSON, and part of a Windows account or folder elsewhere', () => {
  compare(mails, [
    // Strings of programs and of JSON
    ["print('NAME\\nbob@x.com')", 'bob@x.com'], ['log("a", "NAME\\nbob@x.com")', 'bob@x.com'], ["log('a', 'NAME\\nbob@x.com')", 'bob@x.com'], ['echo "NAME\\nbob@x.com"', 'bob@x.com'], ['const a = `NAME\\nbob@x.com`', 'bob@x.com'], ["f'NAME\\nbob@x.com'", 'bob@x.com'],
    ['{"m":"NAME\\nbob@x.com"}', 'bob@x.com'], ['{\\"m\\":\\"NAME\\nbob@x.com\\"}', 'bob@x.com'], ['[\n  "a",\n  "NAME\\nbob@x.com"\n]', 'bob@x.com'], ['{"m":"DRIVE C:\\nbob@x.com"}', 'bob@x.com'], ['m: "NAME\\nbob@x.com"', 'bob@x.com'], ['"Hi\\nbob@x.com"', 'bob@x.com'],
    // Other written breaks in the same text
    ['NOTE\\nSent to\\nbob@x.com', 'bob@x.com'], ['To\\nbob@x.com\\nann@y.org', 'bob@x.com', 'ann@y.org'], ['He wrote "NAME\\nbob@x.com\\nbye"', 'bob@x.com'], ['He wrote "Sent to\\nbob@x.com" today', 'bob@x.com'],
    // Accounts and folders
    ['user "CORP\\nina@corp.com" logged in', 'nina@corp.com'], ["user 'CORP\\nina@corp.com' logged in", 'nina@corp.com'], ['"CORP\\nina@corp.com" logged in', 'nina@corp.com'], ['"Domain\\robert@corp.com" logged in', 'robert@corp.com'], ['"CORP\\nina@corp.com"', 'nina@corp.com'],
    ['user="CORP\\nina@corp.com" ip=10.0.0.1', 'nina@corp.com'], ['"Ann","CORP\\nina@corp.com","x"', 'nina@corp.com'], ['CORP\\nina@corp.com;CORP\\tim@corp.com', 'nina@corp.com', 'tim@corp.com'], ['"CORP\\rnd\\nina@corp.com" is offline', 'nina@corp.com'],
    ['"see D:\\tim@x.com"', 'tim@x.com'], ['see D:\\tim@x.com', 'tim@x.com'], ['"open D:\\new\\tim@x.com"', 'tim@x.com'], ['path = "D:\\new folder\\tim@x.com"', 'tim@x.com'],
  ]);
  assert.equal(redact('user "CORP\\nina@corp.com" logged in'), 'user "CORP\\[email]" logged in');
});

test('PII Scanner hides both of two joined mail addresses', () => {
  compare((text) => [hide(text)], [['ada54@example.org-ada9@example.org', '[Email]-[Email]'], ['bob.lee@shop.example.net-ann@example.net', '[Email]-[Email]'], ['x@a.dev-y@b.dev', '[Email]-[Email]'], ['a@b.photos-c@d.photos', '[Email]-[Email]']]);
});

test('names such as DB::add in program code are no IP addresses', () => {
  compare(addresses, [
    ['Error in DB::add at line 5'], ['use B::C; Ace::Bad'], ['AC::DC A::B ::add DB:: f(DB::add)'], ['Error:DB::add'], ['DB::add/2 DB::add%s DB::add%d'], ['#[ab::cd] [[ab::cd]] x[A::B]'], ["/^::ffff:/ and '::1'", '::1'],
    ['abcd::beef/32 ab::cd/64', 'abcd::beef', 'ab::cd'], ['[abcd::beef]:80 http://[ab::cd]/x', 'abcd::beef', 'ab::cd'], ['fe::ab%eth0', 'fe::ab%eth0'], ['abcd:ef::ab abc:cd:ef:ab:cd:ef:ab:cd', 'abcd:ef::ab', 'abc:cd:ef:ab:cd:ef:ab:cd'],
    ['fe80::1 2001:db8::/32 ::1 ff02::fb', 'fe80::1', '2001:db8::', '::1', 'ff02::fb'],
  ]);
  for (const text of ['Error in DB::add at line 5', 'use B::C; Ace::Bad']) assert.equal(hide(text), text);
  assert.equal(hide('from [abcd::beef]:80 to fe80::1'), 'from [[IP address]]:80 to [IP address]');
});

test('dates written with full stops, with the year first and with month names of ten languages are found', () => {
  compare(dates, [
    ['2026-12-24, 24.12.2026, 12/24/2026, December 24, 2026, 2026/12/24', '2026-12-24', '24.12.2026', '12/24/2026', 'December 24, 2026', '2026/12/24'],
    ['Nr. 1.2.2024, 24. 12. 2026.', '1.2.2024', '24. 12. 2026'], ['report_24.12.2026.pdf 24.12.2026-31.12.2026', '24.12.2026', '24.12.2026', '31.12.2026'], ['https://b.com/2026/12/24/title 2026/1/5', '2026/12/24', '2026/1/5'], ['2026.12.24', '2026.12.24'],
    ['v1.2.2024 1.2.3.2024 20.10.14 1.234.567 192.168.1.20 2026.1.5'], ['2026/13/05 2024/01/05/12/03/2026 1/2026/12/24 32.12.2026 24.13.2026'], ['24.12.20261 24.12.2026.5 5.2026/12/24', '2026/12/24'],
    ['Am 5. Januar 2024 5. januar 2024 5. juni 2024 5. Mai 2024 5.März 2024', '5. Januar 2024', '5. januar 2024', '5. juni 2024', '5. Mai 2024', '5.März 2024'], ['3.–5. Mai 2024, Kapitel 3.5. Mai 2024', '5. Mai 2024'],
    ['1er janvier 2025; 2 févr. 2025; 3 fe\u0301vrier 2025; 4 AOÛT 2025; 5 aout 2025', '1er janvier 2025', '2 févr. 2025', '3 fe\u0301vrier 2025', '4 AOÛT 2025', '5 aout 2025'],
    ['1º de maio de 2024 3 de marzo de 2025 3 de marzo del 2025 1° gennaio 2025', '1º de maio de 2024', '3 de marzo de 2025', '3 de marzo del 2025', '1° gennaio 2025'], ['11 listopada 2024r. 3 maja 2024 5:e maj 2024 5 mei 2024', '11 listopada 2024', '3 maja 2024', '5:e maj 2024', '5 mei 2024'],
    // Lines of a numbered list, and a device
    ['1. January 2024\n5. March 2024\n6. Oct 2024'], ['the 13th Gen 2024 laptop, PCIe 4.0 Gen 2024'], ['5. Mai\n2024', '5. Mai\n2024'], ['Zimmer 5.\nMai 2024'],
  ]);
  const read = (text) => { const { dates, skipped } = readDates(text); return [...dates.map(({ day, time, minutes }) => [day, time, minutes].filter(Boolean).join(' ')), ...skipped.map((skip) => `skipped ${skip}`)]; };
  compare(read, [
    ['24.12.2026 um 14:30 Uhr', '2026-12-24 14:30:00'], ['5. Januar 2024 von 14:00 bis 15:30 Uhr', '2024-01-05 14:00:00 90'], ['3 de marzo de 2025 a las 14:30', '2025-03-03 14:30:00'], ['2026/12/24 14:30:05 [error]', '2026-12-24 14:30:05'], ['2026/1/5', '2026-01-05'], ['1.2.2024', '2024-02-01'], ['24. 12. 2026', '2026-12-24'],
    ['31.02.2026', 'skipped 31.02.2026'], ['2026/02/30', 'skipped 2026/02/30'], ['30. Februar 2024', 'skipped 30. Februar 2024'], ['5 lis 2024', '2024-11-05'], ['5 sie 2024', '2024-08-05'], ['5 ago 2024', '2024-08-05'], ['5 lug 2024', '2024-07-05'],
  ]);
  // The names as the browser writes them
  for (const language of ['de', 'de-AT', 'da', 'nb', 'sv', 'nl', 'fr', 'it', 'es', 'pt', 'pl', 'en']) for (const month of ['long', 'short']) for (let i = 0; i < 12; i++) {
    const date = new Date(Date.UTC(2025, i, 9)), text = date.toLocaleDateString(language, { day: 'numeric', month, year: 'numeric', timeZone: 'UTC' });
    assert.deepEqual([...dates(text), ...read(`(${text})`)], [text, date.toISOString().slice(0, 10)], `${language}: ${text}`);
  }
});

test('numbers with thousands are whole for any number of groups, and rows of codes are cut at their signs', () => {
  compare(numbers, [
    ['Population 8.234.567.890', '8.234.567.890'], ['1.234.567.890,12 and -1.234.567.890', '1.234.567.890,12', '-1.234.567.890'], ['1.234.567.890.123', '1.234.567.890.123'], ['1.234.567', '1.234.567'], ['1.200.000.000', '1.200.000.000'],
    ['1,234,567,890', '1,234,567,890'], ["1'234'567'890.5", "1'234'567'890.5"], ['1_234_567_890', '1_234_567_890'], ['1\u202f234\u202f567\u202f890,5', '1\u202f234\u202f567\u202f890,5'], ['12,34,56,789.5', '12,34,56,789.5'],
    ['192.168.100.200', '192', '168', '100', '200'],
    ['codes 001,002,003', '001', '002', '003'], ['0,100,200', '0', '100', '200'], ['007,008', '007', '008'], ['01,02,003', '01', '02', '003'], ['000,123', '000', '123'], ['0\u00a0100\u00a0200', '0', '100', '200'], ["001'002", '001', '002'], ['0.100.200', '0', '100', '200'],
    ['0,125 l', '0,125'], ['-0,125', '-0,125'], ['5,1,234', '5', '1', '234'],
    ['1,234.567.8', '1,234', '567', '8'], ['1,250.12.2024', '1,250', '12', '2024'], ['1,234,567.891.2', '1,234,567', '891', '2'], ['1,000,000.5.6', '1,000,000', '5', '6'], ['1\u00a0234,567,89', '1\u00a0234', '567', '89'], ["1'234.56.78", "1'234", '56', '78'], ['1.234.567,89,12', '1.234.567', '89', '12'],
    ['1,234.567', '1,234.567'], ['1,250.12', '1,250.12'],
  ]);
  // Whatever the row: every digit is in a number, and no number begins or ends between two digits.
  let state = 7;
  const random = (limit) => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) % limit; };
  for (let i = 0; i < 20000; i++) {
    let text = '';
    for (let parts = 1 + random(5); parts--;) text += String(random([10, 100, 1000, 1000, 100000][random(5)])).padStart(1 + random(3), '0') + [',', '.', ',', '.', "'", '\u00a0', '_', ' ', '-'][random(9)];
    let last = 0;
    for (const { index, text: value } of findNumbers(text)) {
      assert.ok(!/\d/.test(text.slice(last, index)) && !/\d/.test(text[index + value.length] ?? '') && !(/^\d/.test(value) && /\d/.test(text[index - 1] ?? '')), `${text}: ${value}`);
      last = index + value.length;
    }
    assert.ok(!/\d/.test(text.slice(last)), text);
  }
});

test('IP addresses with a port behind a full stop are found, versions with five parts are not', () => {
  compare(addresses, [
    ['10:30:00.123 IP 10.0.0.1.51234 > 10.0.0.2.443: Flags [S]', '10.0.0.1', '10.0.0.2'], ['8.8.8.8.53 > 9.9.9.9.70: UDP', '8.8.8.8', '9.9.9.9'], ['192.168.1.20.51234', '192.168.1.20'], ['192.168.1.20.53', '192.168.1.20'], ['127.0.0.1.80', '127.0.0.1'],
    ['tcp4 0 0 10.0.0.5.22 10.0.0.9.51234 ESTABLISHED', '10.0.0.5', '10.0.0.9'], ['tcp4 0 0 10.0.0.5.51234 10.0.0.9.22 ESTABLISHED', '10.0.0.5', '10.0.0.9'], ['IP6 fe80::1.5353 > ff02::fb.5353: UDP', 'fe80::1', 'ff02::fb'], ['::ffff:10.0.0.1.443', '::ffff:10.0.0.1'],
    ['1.2.3.4.5'], ['version 1.2.3.4.5000'], ['1.2.3.4.70000'], ['11.2.0.4.180717'], ['1.2.3.4.05000'], ['1.2.3.4.5.6'], ['1.2.3.4.5000.6'], ['v1.2.3.4'], ['::1.2.3.256'],
    ['10.0.0.1. Then 10.0.0.2:80', '10.0.0.1', '10.0.0.2'],
  ]);
});

test('signs written as %XX in front of a name are no part of it, and those in it stay', () => {
  compare(mails, [
    ['uri=%40bob@mastodon.social', 'bob@mastodon.social'], ['q=%27bob@x.com%27', 'bob@x.com'], ['%26bob@x.com', 'bob@x.com'], ['%2540bob@x.com', 'bob@x.com'], ['%E2%80%9Cbob@x.com%E2%80%9D', 'bob@x.com'], ['said%E2%80%9Cbob@x.com', 'bob@x.com'], ['%A0bob@x.com', 'bob@x.com'],
    ['%C3%BCnal@x.com', '%C3%BCnal@x.com'], ['%c3%bcnal@x.com', '%c3%bcnal@x.com'], ['%25C3%25BCnal@x.com', '%25C3%25BCnal@x.com'], ['%E9ric@x.com', '%E9ric@x.com'], ['%2Bbob@x.com', '%2Bbob@x.com'], ['%62%6F%62@x.com', '%62%6F%62@x.com'], ['%E2%80%9Cj%C3%BCrgen@x.com', 'j%C3%BCrgen@x.com'],
    ['%E7%BB%99bob@x.com', 'bob@x.com'], ['o%27brien@x.com', 'o%27brien@x.com'], ['r%26d@x.com', 'r%26d@x.com'], ['O%E2%80%99Brien@x.com', 'O%E2%80%99Brien@x.com'], ['%dean@x.com', 'dean@x.com'], ['%25bob@x.com', 'bob@x.com'], ['%40@x.com'],
  ]);
  assert.equal(redact('uri=%40bob@mastodon.social&u=%C3%BCnal@x.com'), 'uri=%40[email]&u=[email]');
});

test('Windows accounts such as ub1234 are whole, and hold no written sign', () => {
  for (const name of ['ub1234', 'uc01234', 'ua12345', 'ue1234', 'u7a123', 'u01a234', 'x5b', 'x2c12']) compare(mails, [
    `CORP\\${name}@corp.com`, `LOGIN ok "CORP\\${name}@corp.com"`, `{"user":"CORP\\\\${name}@corp.com"}`, `C:\\Users\\${name}@corp.com`, `C:\\\\Users\\\\${name}@corp.com`,
    ...name === 'u01a234' || name[0] === 'x' ? [] : [`corp.local\\${name}@corp.com`, `.\\${name}@corp.com`, `\\\\server\\${name}@corp.com`],
  ].map((text) => [text, `${name}@corp.com`]));
  assert.equal(redact('LOGIN ok CORP\\ub1234@corp.com {"user":"CORP\\\\ub1234@corp.com"}'), 'LOGIN ok CORP\\[email] {"user":"CORP\\\\[email]"}');
  compare(mails, [['{"p":"a\\\\b"}\nCORP\\x5b@corp.com', 'x5b@corp.com']]);
  assert.equal(hide('LOGIN ok CORP\\ub1234@corp.com'), 'LOGIN ok CORP\\[Email]');
  compare(mails, [
    ['NAME\\u003cbob@x.com\\u003e', 'bob@x.com'], ['NAME\\x3cbob@x.com\\x3e', 'bob@x.com'], ['Bob\\u200bbob@x.com', 'bob@x.com'], ['{"a":"\\ub123\\uc548bob@x.com"}', 'bob@x.com'], ['"{\\"a\\":\\"\\\\ub123\\\\uc548bob@x.com\\"}"', 'bob@x.com'], ['Hi\\ud83d\\udc49bob@x.com', 'bob@x.com'], ['{"a":"\\u2b50bob@x.com"}', 'bob@x.com'],
    ['{"a":"\\uae40@x.com"}', '\\uae40@x.com'], ['{"a":"kim\\uae40@x.com"}', 'kim\\uae40@x.com'], ['Mi\\u015bka@x.com', 'Mi\\u015bka@x.com'], ['{"a":"b@a\\uae40.com"}', 'b@a\\uae40.com'],
  ]);
});

test('an address with written signs has a readable form beside its text', () => {
  const found = findEmails('{"a":"j\\u00fcrgen@m\\u00fcller.de"} jürgen@müller.de bob@x.com');
  assert.deepEqual(found.map(({ address }) => address), ['jürgen@müller.de', 'jürgen@müller.de', 'bob@x.com']);
  assert.deepEqual(texts(found), ['j\\u00fcrgen@m\\u00fcller.de', 'jürgen@müller.de', 'bob@x.com']);
});

test('what follows a domain with an underscore or a hyphen in the name of a file is no part of it', () => {
  compare(mails, [
    ...['_2024-01-05.csv', '_export.csv', '-2024.csv', '-backup.csv', '_backup', '-backup', '_my.file.csv', '_2024.01.05.tar.gz', '-2024.zip', '_old.csv.zip'].flatMap((ending) => ['example.com', 'example.co.uk'].map((domain) => [`bob@${domain}${ending}`, `bob@${domain}`])),
    ['bob@example.photos-2024.csv', 'bob@example.photos'], ['bob@a.xn--p1ai-2024.csv', 'bob@a.xn--p1ai'], ['bob@a.xn--p1ai.csv', 'bob@a.xn--p1ai'], ['git@10.0.0.1_backup.csv', 'git@10.0.0.1'], ['a@db.net-ops.de.csv', 'a@db.net-ops.de'], ['git@my-host.example-corp', 'git@my-host.example-corp'],
    ...['logo@2x.dark-mode.png', 'logo@2x_dark.png', 'logo@2x-dark.png', 'pkg@1.0.0-rc.1', 'brief@final.v2-copy.pdf', 'style@app.min_v2.css'].map((name) => [name]),
  ]);
});

test('the stars of bold or slanted text are no part of a link, wherever the text begins', () => {
  compare(links, [
    ...['请看**https://a.com/x**。', '**Read this:\nhttps://a.com/x**', '参见*https://a.com/x*', '👉**https://a.com/x**', '•**https://a.com/x**', '→**https://a.com/x**', '（*https://a.com/x*）', 'x**bold https://a.com/x**', '**重要：**请看**https://a.com/x**。'].map((text) => [text, 'https://a.com/x']),
    ['5*3 https://a.com/*', 'https://a.com/*'], ['*a\nhttps://a.com/*', 'https://a.com/*'], ['*a\n\nhttps://a.com/x*', 'https://a.com/x*'], ['https://a.com/x*y\nhttps://b.com/z*', 'https://a.com/x*y', 'https://b.com/z*'], ['**a** https://a.com/x*', 'https://a.com/x*'], ['a**b**c https://a.com/x**', 'https://a.com/x**'],
    ['/**\n * See https://a.com/*\n */', 'https://a.com/*'], ['* a\n* https://a.com/x*', 'https://a.com/x*'], ['"a *b",\n"https://a.com/--*"', 'https://a.com/--*'], ['"*.txt" and "a/*" https://a.com/*', 'https://a.com/*'], ['**a https://a.com/x** b https://a.com/y**', 'https://a.com/x', 'https://a.com/y**'],
  ]);
  // The package that Markdown Preview uses finds the same links.
  const signs = ['*', '**', '***'], before = ['', 'a ', '请看', '👉', '• ', 'see *this* ', '**b** ', 'x', '(', '（', 'b\n', '- '], inside = ['', 'read ', 'Read this:\n', '看', 'see *it* '], after = ['', ' then', '。', '.', ')', '）', '\nnext', ' and https://b.com/z'];
  for (const sign of signs) for (const front of before) for (const start of inside) for (const end of after) {
    const text = `${front}${sign}${start}https://a.com/x${sign}${end}`, wanted = [];
    marked.walkTokens(marked.lexer(text), (token) => { if (token.type === 'link') wanted.push(token.href); });
    assert.deepEqual(links(text), wanted, text);
  }
});

test('strings of C++ and C#, and those that go on from the line above, hold line breaks', () => {
  compare(mails, [
    ['cout << "NAME\\nbob@x.com";', 'bob@x.com'], ['cout << "NAME\\nrob: nrob@x.com";', 'nrob@x.com'], ['Console.WriteLine($"NAME\\nbob@x.com")', 'bob@x.com'], ['throw $"NAME\\nbob@x.com"', 'bob@x.com'], ['NSLog(@"NAME\\nbob@x.com");', 'bob@x.com'], ['#define X "NAME\\nbob@x.com"', 'bob@x.com'],
    ['printf("a"\n  "NAME\\nbob@x.com");', 'bob@x.com'], ['f("a" "b"\n"c \\" d"\n  "NAME\\nbob@x.com");', 'bob@x.com'], ["print('a'\n  'NAME\\nbob@x.com')", 'bob@x.com'], ['echo "a" . "NAME\\nbob@x.com"', 'bob@x.com'],
    // C# reads no escapes in @"...".
    ['new NetworkCredential(@"CORP\\nina@corp.com")', 'nina@corp.com'], ['"CORP\\tim@corp.com"\n"CORP\\nina@corp.com"', 'tim@corp.com', 'nina@corp.com'], ['user $"CORP\\nina@corp.com" ok', 'nina@corp.com'], ['He met "Ann" "CORP\\nina@corp.com"', 'nina@corp.com'],
  ]);
});

test('versions with five parts in tags and comparisons are no IP addresses, and small ports of netstat and arrows are', () => {
  compare(addresses, [
    ...['<version>1.2.3.4.5</version>', '> 1.2.3.4.5 is out', '<td>1.2.3.4.5</td>', '<td> 1.2.3.4.5 </td>', '<FileVersion>10.2.0.4.7</FileVersion>', '<FileVersion>10.2.0.4.5000</FileVersion>', 'foo > 1.2.3.4.5', 'if 1.2.3.4.5 < x.y', 'FileVersion 1.2.3.4.5000', '"version": "1.2.3.4.5000"', '1.2.3.4.5 and 1.2.3.4.6', '1.2.3.4.5 1.2.3.4.6', 'Versions 1.2.3.4.5 1.2.4.4.6', 'tcp4 0 0 *.22 *.* LISTEN'].map((text) => [text]),
    ['udp4  0  0  10.0.0.5.123  *.*', '10.0.0.5'], ['tcp4 0 0 10.0.0.5.22 *.* LISTEN', '10.0.0.5'], ['tcp4 0 0 10.0.0.5.139 10.0.0.9.80 TIME_WAIT', '10.0.0.5', '10.0.0.9'], ['10.0.0.5.139   10.0.0.9.80', '10.0.0.5', '10.0.0.9'], ['conversion 10.0.0.1.5000', '10.0.0.1'],
    ...['->', ' -> ', ' => ', ' > ', ' < ', ' <-> ', '=>'].map((arrow) => [`IP 10.0.0.1.80${arrow}10.0.0.2.90`, '10.0.0.1', '10.0.0.2']), ['10.0.0.1.53 > host.example.com.51234: UDP', '10.0.0.1'], ['host.example.com.domain > 10.0.0.1.53: UDP', '10.0.0.1'], ['10.0.0.1.53 > fe80::1.53', '10.0.0.1', 'fe80::1'],
  ]);
});

test('24:00 and a leap second are the moment that follows', () => {
  const read = (text) => { const { dates, skipped } = readDates(text); return [...dates.map(({ day, time, instant }) => instant?.toISOString() ?? `${day} ${time}`), ...skipped.map((skip) => `skipped ${skip}`)]; };
  compare(read, [
    ['Ends 2026-01-05 24:00', '2026-01-06 00:00:00'], ['2026-01-05 24:00:00', '2026-01-06 00:00:00'], ['5 Jan 2026 24:00', '2026-01-06 00:00:00'], ['12/31/2026 24:00', '2027-01-01 00:00:00'], ['2028-02-28T24:00', '2028-02-29 00:00:00'],
    ['2026-01-05T24:00:00Z', '2026-01-06T00:00:00.000Z'], ['2026-01-05T24:00:00-05:00', '2026-01-06T05:00:00.000Z'],
    ['2016-12-31T23:59:60Z', '2017-01-01T00:00:00.000Z'], ['2017-01-01T08:59:60+09:00', '2017-01-01T00:00:00.000Z'], ['2017-01-01T05:29:60+05:30', '2017-01-01T00:00:00.000Z'], ['31 Dec 2016 23:59:60', '2017-01-01 00:00:00'],
    ['2026-01-05 24:01', 'skipped 2026-01-05 24:01'], ['2026-01-05 25:00', 'skipped 2026-01-05 25:00'], ['2026-01-05T10:59:60Z', 'skipped 2026-01-05T10:59:60Z'], ['2026-02-30 24:00', 'skipped 2026-02-30 24:00'], ['9999-12-31 24:00', 'skipped 9999-12-31 24:00'],
    ['2026-01-05 23:59:59', '2026-01-05 23:59:59'],
  ]);
  const { events: [{ title, start, end }] } = datesToEvents('Ends 2026-01-05 24:00');
  assert.deepEqual([title, start, end], ['Found in result: 2026-01-05 24:00', '2026-01-06T00:00:00', '2026-01-06T01:00:00']);
});

test('the search for addresses, links and numbers takes time in proportion to the length', () => {
  const units = [
    [findEmails, ['a@b.1.1.', '关注@bob.smith@x.com', '"\\u0020a@b.co', '%25', '\\', 'a@b.co.csv ', 'a@b.co\\n', '"a(b,"C\\nd@x.co",', '"C\\nina@x.co ', '%20', '%E2%80%9C', '\\ub123', 'CORP\\ub1234@x.co ', '"C\\nd@x.co"\n', 'a@b.com_x.csv ']], [findLinks, ['http://a.b/x*,', 'http://a.b/x*\n', '**a http://a.b/x**\n', '*', '\\', '\\/', 'http://a.b/\\u0026']],
    [markdownLinks, ['[a](', '[a](<b>', '[a](b ', '(', '[a][b] ', '<a "', '&#1']], [findDates, ['5. ', '24.12.', '2026/12/', '5. de ', '5       ']], [findNumbers, ['1,234,', '1.234.', '0,', '1']], [findIPs, ['10.0.0.1.443 > ', '10.0.0.1.70 1.2.3.4.9999 ', '[ab::cd]', 'a::', '1.2.3.4.5  *.*', '1.2.3.4.5->', '<version>1.2.3.4.5', 'a.a.']],
  ];
  const measure = (find, text) => { const start = processorTime(); find(text); return processorTime() - start; };
  for (const [find, rows] of units) for (const unit of rows) {
    const time = measure(find, unit.repeat(3e5 / unit.length));
    assert.ok(time < 2000, `${find.name} ${unit}: ${time} ms`);
  }
});
