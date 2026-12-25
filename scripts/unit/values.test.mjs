// Mail addresses, links, numbers, IP addresses and dates in texts: src/shared/extract-mail.js and extract-values.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findDates, findEmails, findIPs, findLinks, findNumbers, markdownLinks, readDates, redact } from '../../src/shared/extract.js';
import { marked } from 'marked';
import { splitFrontmatter } from '../../src/shared/frontmatter.js';
import { datesToEvents } from '../../src/shared/ics.js';
import { findPersonalData } from '../../src/shared/personal-data.js';
import { readTimestamp } from '../../src/shared/timestamps.js';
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
    ['---\n\n[a](b)\n\n---', ['a', 'b']], ['![i](p.png) [![one](1.png) and ![two](2.png)](n)', ['one and two', 'n']], ['nothing (here) [at] all'],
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

test('accounts of Windows in brackets and behind the names of log fields keep their first letter', () => {
  const keys = ['src_user=', 'Account_Name=', 'SamAccountName=', 'TargetUserName=', 'UserPrincipalName=', 'accounts=', 'member=', 'assignee=', 'owners: ', 'Account Name: ', 'user_id=', 'locked_by=', 'suser=', 'caller='];
  compare(mails, keys.map((key) => [`${key}"CORP\\nina@corp.com", "CORP\\rob@corp.com"`, 'nina@corp.com', 'rob@corp.com']));
  compare(mails, [
    ['locked ("CORP\\nina@corp.com")', 'nina@corp.com'], ['locked ("CORP\\nina@corp.com"); try again', 'nina@corp.com'], ['locked (domain "CORP\\nina@corp.com")', 'nina@corp.com'], ['users (admin, "CORP\\nina@corp.com", "CORP\\tim@corp.com") left', 'nina@corp.com', 'tim@corp.com'],
    ['security alert ("CORP\\nina@corp.com")', 'nina@corp.com'], ['status = locked ("CORP\\nina@corp.com")', 'nina@corp.com'], ['user = nina ("Corp\\nina@corp.com")', 'nina@corp.com'], ['He was at example.com ("CORP\\nina@corp.com")', 'nina@corp.com'], ['User logged in ("CORP\\nina@corp.com")', 'nina@corp.com'], ['status=ok, logged in ("CORP\\nina@corp.com")', 'nina@corp.com'],
    // Strings of programs
    ...['println ("Hi\\nbob@x.com")', 'fmt.Println ("Hi\\nbob@x.com")', 'alert ("Hi\\nbob@x.com")', 'a = 1; send ("Hi\\nbob@x.com")', 'logger.error ("Hi\\nbob@x.com")', 'console.log ("Hi\\nbob@x.com")', 'if x in ("NAME\\nbob@x.com")', 'x = y or ("NAME\\nbob@x.com")', 'result = foo ("Hi\\nbob@x.com")', 'printf ("NAME\\nbob@x.com");', 'print ("NAME\\nbob@x.com")', 'my_log ("NAME\\nbob@x.com")', 'addLine ("NAME\\nbob@x.com")', 'foo ("NAME\\nbob@x.com");', 'foo (a, "NAME\\nbob@x.com");', 'x = ("NAME\\nbob@x.com")', 'if ("NAME\\nbob@x.com" in s)', 'foo("NAME\\nbob@x.com")',
      'message="NAME\\nbob@x.com"', 'remember: "NAME\\nbob@x.com"', 'refactor: "NAME\\nbob@x.com"', '{"user":"NAME\\nbob@x.com"}'].map((text) => [text, 'bob@x.com']),
  ]);
  assert.equal(redact('src_user="CORP\\tim@corp.com" locked ("CORP\\nina@corp.com")'), 'src_user="CORP\\[email]" locked ("CORP\\[email]")');
});

test('the settings at the start of a Markdown text are recognized by a key', async () => {
  const texts = ['---\nurl: https://no.com\n---\n[a](b)', '---\nSee https://x.example and [y](https://y.example)\n---\n[a](b)', '---\n# comment\nurl: https://no.com\n---\n[a](b)', '---\nüberschrift: https://no.com\n---\n[a](b)', '---\nRead #5 at https://x.example\n---\n[a](b)', '---\nhomepage : https://no.com\n---\n[a](b)', '\ufeff---\r\n"a b": https://no.com\r\n...\r\n[a](b)', '---\n\nurl: https://x.example\n---\n[a](b)'];
  // As the tool reads it: splitFrontmatter() takes the settings away.
  const urls = async (text) => markdownLinks((await splitFrontmatter(text))[1]).map(({ url }) => url);
  assert.deepEqual(await Promise.all(texts.map(urls)), [['b'], ['https://x.example', 'https://y.example', 'b'], ['b'], ['b'], ['https://x.example', 'b'], ['b'], ['b'], ['https://x.example', 'b']]);
  assert.deepEqual(await urls('---\nNote: we meet on Friday,\nsee [agenda](https://a.example/).\nBring a pen.\n---\n[b](c)'), ['https://a.example/', 'c']);
  assert.deepEqual(await urls('---\n{"url":"https://no.com"}\n---\n[a](b)'), ['b']);
});

test('the text and the address of a Markdown link are those of the page', () => {
  const found = (text) => markdownLinks(text).map(({ label, url }) => [label, url]);
  compare(found, [
    ['<a title="see href=x" href="https://y.example">T</a>', ['T', 'https://y.example']], ["<a data-href=n title='href=\"n\"' HREF = z>t</a>", ['t', 'z']], ['<a data-href="n">t</a> <a href>u</a>'],
    ['[`co`](g) [n\\_m](o) [**B** &copy;](k) [z](x&ouml;)', ['co', 'g'], ['n_m', 'o'], ['B ©', 'k'], ['z', 'xö']], ['[~~s~~ _e_ **`x*y`** a <b>b</b>c<br>d](r)', ['s e x*y a bc d', 'r']], ['[![*i* &copy;](p) &rarr;](q)', ['i © →', 'q']],
    // Code and a sign behind a backslash stand as they are.
    ['[`&copy;` \\&copy; &nosuch;](y)', ['&copy; &copy; &nosuch;', 'y']], ['[&#246;&#xF6;&#0;](x&amp;ouml;)', ['öö\ufffd', 'x&ouml;']], ['<a href="x&ouml;">*b* `t<i>` &amp; <img alt="B &copy;"></a>', ['b t<i> & B ©', 'xö']],
  ]);
});

test('short names of months that are words elsewhere are dates only with a sign of their language', () => {
  compare(dates, [
    ['GTA 6 out 2026\nThe board in Q3 set 2025 targets\nRyzen 5 Gen 2024'], ['timer 2 set 1500'], ['iPad 10. Gen 2024, iPad 5e gen 2024 case'], ['Intel, 13 Gen 2024, 16GB'], ['les 3 des 2024 candidats'], ['the 5 lug 2019 wheels'], ['Q3 mai 2025'], ['5 mai 2600'], ['GTA 6 out 2026-01-05', '2026-01-05'],
    ['x 9 de set de 2025 y 1º set 2025 z 9 set. 2025 w', '9 de set de 2025', '1º set 2025', '9 set. 2025'], ['9 set 2025', '9 set 2025'], ['a;9 set 2025;13 gen 2024 14:30\nData: 3 out 2025', '9 set 2025', '13 gen 2024', '3 out 2025'], ['9 set 2025 – 3 out 2025', '9 set 2025', '3 out 2025'],
    ['Visita Il 5 set 2025 ore 9', '5 set 2025'], ['Consegna 9 set 2025 oppure 12 ott 2025', '9 set 2025', '12 ott 2025'], ['reunião geral 6 out 2026 aqui', '6 out 2026'], ['Nytt møte 3 des 2024 klart', '3 des 2024'], ['spotkanie w Łodzi 5 sie 2024 rano', '5 sie 2024'],
  ]);
});

test('the number of a version is no date', () => {
  compare(dates, [
    ...['Microsoft Windows [Version 5.1.2600]', 'Version 1.2.2024', 'version: 1.2.2024', 'ver. 1.2.2024', 'release 5.1.2024', 'Release: 5.1.2024', 'build 5.1.2024', 'build_1.2.2024.zip', '<version>1.2.2024</version>', 'version number 1.2.2024', 'Versión 1.2.2024', 'Version 2026.12.24', 'v 1.2.2024', 'about 5.1.2600'].map((text) => [text]),
    ['Release: 24.12.2026', '24.12.2026'], ['Urteil v. 1.2.2024', '1.2.2024'], ['Version vom 1.2.2024', '1.2.2024'], ['Version 2.0 (1.2.2024)', '1.2.2024'], ['Version\n24.12.2026', '24.12.2026'], ['Conversion 24.12.2026', '24.12.2026'],
  ]);
});

test('times as they are written in other languages are read behind a date', () => {
  const read = (time) => readDates(`5 mai 2026${time}`).dates.map((date) => [date.instant?.toISOString() ?? date.time, date.minutes].filter(Boolean).join(' ')).join();
  for (const [wanted, ...times] of [
    ['14:30:00', ' um 14.30 Uhr', ' 14.30 Uhr', ', 14:30 Uhr', ' um 14 Uhr 30', ' à 14h30', ' 14h30', ' à 14 h 30', ' à 14 heures 30', ' kl. 14.30', ' kl 14:30', ' klokken 14.30', ' 14.30 uur', ' om 14.30 uur', ' om 14u30', ' alle ore 14:30', ' alle 14.30', ' ore 14.30', ' a las 14.30 h', ' às 14h30', ' o godz. 14:30', ' godz. 14.30', ' at 14.30', ' um 14.30'],
    ['14:00:00', ' um 14 Uhr', ' 14 h', ' à 14h', ' à 14\u00a0h', ' à 14 heures', ' a las 14 horas', ' 14 uur', ' kl. 14', ' alle ore 14', ' um 14 Uhr 30 Gäste', ' um 14 Uhr - 3 Personen'],
    ['14:00:00 120', ' von 14 bis 16 Uhr', ' 14–16 Uhr', ' von 14 Uhr bis 16 Uhr', ' kl. 14.00–16.00', ' de 14h à 16h', ' das 14h às 16h', ' dalle 14 alle 16', ' dalle ore 14.00 alle ore 16.00', ' van 14.00 tot 16.00 uur', ' de 14 a 16 h'],
    ['08:00:00', ' 8h', ' à 8 h', ' 08 h'], ['22:00:00 480', ' von 22 Uhr bis 6 Uhr'], ['2026-05-05T12:30:00.000Z', ' um 14.30 Uhr UTC+2', ' à 14h30 +02:00'],
    // Amounts, lengths of time and other numbers
    ['20:00:00', ' um 8 Uhr abends', ' à 8 heures du soir', ' 8 heures du soir', ' a las 8 de la tarde', ' alle 8 di sera', " om 8 uur 's avonds", ' o godz. 8 wieczorem', ' um 20 Uhr abends'], ['15:00:00', " à 3 heures de l'après-midi", ' um 3 Uhr nachmittags', ' alle 15.00 di pomeriggio'], ['20:30:00', ' 8:30 abends', ' à 8:30 du soir'],
    ['20:00:00 120', ' von 8 bis 10 Uhr abends'], ['10:00:00 240', ' von 10 bis 2 Uhr nachmittags'], ['08:00:00', ' um 8 Uhr morgens', ' um 08 Uhr, abends Kino'], ['02:00:00', ' um 2 Uhr nachts'],
    // The next date, a price, a share and a number of people are no part of the time.
    ['14:00:00', ' 14 Uhr - 06.01. 12 Uhr', ' um 14 Uhr 15. Februar', ' kl. 14 til 7. januar', ' 14 Uhr 20-30 Personen', ' 14 Uhr 20/30 Personen', ' 14 Uhr 20+ Personen', ' 14 Uhr - 06.01.', ' 14.00 Uhr - 06.01.', ' 14 Uhr - 06.01 12 Uhr', ' 14 Uhr bis 6. 2. 12 Uhr'], ['14:15:00', ' um 14 Uhr 15. Danach Essen', ' 14 Uhr 15, 3 Personen', ' 14 Uhr 15. 3 Personen'], ['14:20:00 130', ' 14 Uhr 20 bis 16 Uhr 30'], ['14:30:00', ' um 14.30 - 5 Euro Eintritt', ' at 14.30 a day later', ' at 14.30 to 3 PM', ' alle 14.30 per la riunione', ' um 14.30 per Telefon'], ['14:20:00 100', ' 14 Uhr 20 - 16 Uhr', ' 14 Uhr 20-16 Uhr'], ['14:30:00 100', ' von 14.30 Uhr bis 16.10. Danach Essen', ' von 14.30 Uhr bis 16.10.'],
    ['', ' at 12.50 per share', ' at 12.50 per barrel', ' at 12.50 apiece', ' at 12.50 Swiss francs', ' à 12.50 par action', ' at 4.25 percent', ' at 4.25 basis points', ' um 1.50 bis 2.30 Prozent', ' um 1.50 auf 14.30 Punkte', ' um 3.20 Prozent', ' um 3.20 Punkte', ' um 14 Teilnehmer', ' um 14.30 €', ' um 14.30 Euro teurer', ' alle 14 Tage', ' 14 Personen', ' 14.30', ' um 25 Uhr', ' um 24.30 Uhr', ', 3 h de travail', ' at 2.30 pm', ' à 14h75'],
  ]) for (const time of times) assert.equal(read(time), wanted, time);
  // Lengths of work in a list
  for (const text of ['2026-01-05 8 h', '2026-01-05 7.50 h', '5 Jan 2026 8h']) assert.equal(readDates(text).dates[0].time, null, text);
  for (const time of ['24 Uhr', '12 Uhr nachts']) assert.equal(readDates(`5. Januar 2026 um ${time}`).dates[0].day, '2026-01-06');
  assert.deepEqual(datesToEvents('5. januar 2026 kl. 14 til 7. januar 2026 kl. 12, 5. Januar 2026 um 14 Uhr 15. Februar 2026 um 9 Uhr').events.map(({ start }) => start).sort(), ['2026-01-05T14:00:00', '2026-01-05T14:00:00', '2026-01-07T12:00:00', '2026-02-15T09:00:00']);
  assert.deepEqual(readDates('5. Januar 2026 14 Uhr 15. 2. 2026').dates.map(({ day, time }) => [day, time]), [['2026-01-05', '14:00:00'], ['2026-02-15', null]]);
  assert.ok(readDates('5. Januar 2026 um 14:30 Uhr MEZ').unzoned);
  assert.deepEqual(datesToEvents('2026-12-31 Treffen am 5. Januar 2026 um 14.30 Uhr, 6 janvier 2026 à 14h30, 7. Januar 2026 um 14 Uhr').events.map(({ start }) => start), ['2026-01-05T14:30:00', '2026-01-06T14:30:00', '2026-01-07T14:00:00', '2026-12-31T09:00:00']);
});

test('a time range ends at the second that is given', () => {
  const ends = (text) => datesToEvents(text).events.map(({ end }) => end.toISOString?.() ?? end).join();
  for (const [text, end] of [
    ['2026-01-05 10:30:15 - 11:30:45', '2026-01-05T11:30:45'], ['2026-01-05 09:00:30 – 17:00:00', '2026-01-05T17:00:00'], ['2026-01-05 10:00:00 - 10:00:30', '2026-01-05T10:00:30'], ['2026-01-05 10:00:00 UTC - 11:30:20 UTC', '2026-01-05T11:30:20.000Z'],
    ['2026-01-05 10:30:15 - 11:30', '2026-01-05T11:30:00'], ['2026-01-05 23:59:50 - 00:00:10', '2026-01-06T00:00:10'], ['2026-01-05 00:00:00 - 24:00:00', '2026-01-06T00:00:00'], ['5. Januar 2026 von 14.30.15 bis 15.30.45 Uhr', '2026-01-05T15:30:45'],
    ['January 5, 2026 9:15:30 AM - 10:00:00 AM', '2026-01-05T10:00:00'], ['January 5, 2026 1:59:50 – 2:00:10 PM', '2026-01-05T14:00:10'], ['2026-01-05 10:00:30 UTC - 11:30:20 -05:00', '2026-01-05T16:30:20.000Z'],
    // A range without a length lasts an hour as before.
    ['2026-01-05 10:00:30 - 10:00:30', '2026-01-05T11:00:30'], ['2026-01-05 10:00:30 - 10:00', '2026-01-05T11:00:30'],
  ]) assert.equal(ends(text), end, text);
  // Every length is whole seconds in the calendar file.
  for (let second = 1; second < 3600; second++) {
    const time = `10:${String(Math.floor(second / 60)).padStart(2, '0')}:${String(second % 60).padStart(2, '0')}`;
    assert.equal(ends(`2026-01-05 10:00:00 - ${time}`), `2026-01-05T${time}`);
  }
});

test('names in program code behind the number of a line or a word are no IP addresses', () => {
  compare(addresses, [
    ['ab:cd::ef fd:ab::cd 1:2:3:4::AbC 2001::Ab [Dead::Beef]:80', 'ab:cd::ef', 'fd:ab::cd', '1:2:3:4::AbC', '2001::Ab', 'Dead::Beef'], ['[Dead::Beef] AB:CD::EF'],
    ['grep a.rb:12:DB::add(x)'], ['at 5:DB::add'], ['Bad:DB::add'], ['x.c:7:3:add::f(1)'], ['main.c:2001:db::add x'], ['at 2001:db::add(x)'], ['add:db::add'], ['[Bad:DB::add] [12:DB::add]'],
    ['2001:db::add 2001:DB::ADD', '2001:db::add', '2001:DB::ADD'], ['12:ab::cd/64 ::ab:cd ab::cd:ef abcd:ef::ab', '12:ab::cd', '::ab:cd', 'ab::cd:ef', 'abcd:ef::ab'], ['64:ff9b::1 100::1 ::ffff:1.2.3.4 2001:10::ab', '64:ff9b::1', '100::1', '::ffff:1.2.3.4', '2001:10::ab'],
  ]);
});

test('names of computers such as build-host and any name beside the arrow of tcpdump leave the addresses there', () => {
  compare(addresses, [
    ...['10:30:00.123 IP build-host.example.com.22 > ', 'IP release.corp.com.443 > ', 'IP subversion.corp.com.3690 > ', 'IP v.example.com.443 > ', 'Build output -> ', 'build => ', 'a <b> build > '].map((before) => [`${before}10.0.0.5.51234: Flags [P.]`, '10.0.0.5']), ['build agent 10.0.0.1.5000 -> 10.0.0.2.443', '10.0.0.1', '10.0.0.2'],
    ...['IP localhost.80 > 10.0.0.2.90: x', 'IP 10.0.0.2.80 > ws.lan.postgresql: x', 'IP 10.0.0.2.53 > router.lan.80: x', 'a.b.example.com.80 > 10.0.0.2.90: Flags', '10:30:00.1 IP 10.0.0.2.80 > ws: x', '2026-01-05 10:30:00.1 eth0  In  IP ws.80 > 10.0.0.2.90: x', '    web1.80 > 10.0.0.2.90: Flags [S]', '10.0.0.2.80 > web1.90: UDP, length 5', 'localhost.80 > 10.0.0.2.90'].map((text) => [text, '10.0.0.2']),
    ...['foo > 1.2.3.4.5', 'python3.11 > 1.2.3.4.5', 'log4j-2.17 > 1.2.3.4.5', 'IP 1.2.3.4.5', 'x.y > 1.2.3.4.5', '<version x="1">10.2.0.4.5000', '<buildNumber>10.2.0.4.5000</buildNumber>', 'build 1.2.3.4.5000'].map((text) => [text]), ['<value>10.0.0.5.51234</value>', '10.0.0.5'],
  ]);
});

test('one backslash in a string of JSON or of a program begins a written sign, whatever stands beside it', () => {
  compare(mails, [
    ...['{"text":"QQ \\u7ed912345@qq.com"}', '{"a":"Mail \\u2b5012345@qq.com"}', '{"t":"\\u260e12345@qq.com"}', '{"t":"QQ \\u516912345@qq.com"}'].map((text) => [text, '12345@qq.com']),
    ...['{"text":"EMAIL\\u7ed9bob@x.com"}', '{"t":"MAIL\\u27a1bob@x.com"}', '{"t":"\\u5173bob@x.com"}', 'x = "EMAIL\\u7ed9bob@x.com";', 'f("EMAIL\\u7ed9bob@x.com")'].map((text) => [text, 'bob@x.com']),
    ['{"user":"CORP\\u1234567@corp.com"}', 'u1234567@corp.com'], ['{"t":"QQ\\u516912345@qq.com"}', '12345@qq.com'],
    // Fields of a log file, and accounts in JSON
    ...['name="CORP\\ub1234@corp.com" ip=1', 'src_user="CORP\\ub1234@corp.com"', '{"user":"CORP\\\\ub1234@corp.com"}', 'locked ("CORP\\ub1234@corp.com")'].map((text) => [text, 'ub1234@corp.com']),
  ]);
  // Every sign that JSON.parse() reads
  for (let code = 0x2010; code < 0xfffe; code += 61) if (!/[\p{L}\p{M}\p{N}\p{Cs}]/u.test(String.fromCharCode(code))) for (const [before, name] of [['QQ', '12345'], ['a ', 'bob'], ['EMAIL', 'eve']]) {
    assert.deepEqual(mails(`{"t":"${before}\\u${code.toString(16).padStart(4, '0')}${name}@x.com"}`), [`${name}@x.com`]);
  }
});

test('an account behind another text in quotation marks or in brackets at the start of a line keeps its first letter', () => {
  compare(mails, [
    ...['event="logon" "CORP\\nina@corp.com"', 'msg="login" "CORP\\nina@corp.com"', 'status: "ok" "CORP\\nina@corp.com"', 'level="info"\n"CORP\\nina@corp.com"', '"status": "ok" "CORP\\nina@corp.com"', '("CORP\\nina@corp.com") logged in', 'Members:\n("CORP\\nina@corp.com")', '("CORP\\nina@corp.com") is offline', '("CORP\\nina@corp.com"); try again'].map((text) => [text, 'nina@corp.com']),
    ['event="a" "b" "CORP\\nina@corp.com" "CORP\\tim@corp.com"', 'nina@corp.com', 'tim@corp.com'], ['  ("CORP\\nina@corp.com", "CORP\\tim@corp.com") left', 'nina@corp.com', 'tim@corp.com'],
    // Strings of programs
    ...['const char *s = "a"\n  "NAME\\nbob@x.com"\n  "c";', 's = ("a"\n  "NAME\\nbob@x.com")', 'f(msg="a" "NAME\\nbob@x.com")', '{"k": "a" "NAME\\nbob@x.com"}', '$x = "a" . "NAME\\nbob@x.com";', 'x =\n  ("NAME\\nbob@x.com")', 'x = [\n  ("NAME\\nbob@x.com"),\n]', '(\n  "NAME\\nbob@x.com"\n)', '("NAME\\nbob@x.com" + x)', '("NAME\\nbob@x.com").strip()', '("NAME\\nbob@x.com") + x', '("NAME\\nbob@x.com") if x else y', 'f\n("NAME\\nbob@x.com");'].map((text) => [text, 'bob@x.com']),
  ]);
  assert.equal(redact('event="logon" "CORP\\nina@corp.com"\n("CORP\\tim@corp.com") logged in'), 'event="logon" "CORP\\[email]"\n("CORP\\[email]") logged in');
});

test('a % in front of a name that begins with letters from A to F is no written byte', () => {
  compare(mails, [
    ['%Admin@x.com', 'Admin@x.com'], ['%25Admin@x.com', 'Admin@x.com'], ['%ADMIN%@corp.com', 'ADMIN%@corp.com'], ['%ABEL@X.COM', 'ABEL@X.COM'], ['%BC12@x.com', 'BC12@x.com'], ['%Debbie@x.com', 'Debbie@x.com'],
    ['%ABbob@x.com', 'bob@x.com'], ['%AB%20bob@x.com', 'bob@x.com'], ['%A0Bob@x.com', 'Bob@x.com'], ['%FCnal@x.com', '%FCnal@x.com'],
  ]);
  assert.equal(redact('%Admin@x.com'), '%[email]');
});

test('stars behind another link open bold text, and one behind a backslash opens none', () => {
  compare(links, [
    ...['<https://a.com/x>**https://b.com/y**', '<https://a.com/x>，**see https://b.com/y**', 'https://a.com/x。**https://b.com/y**', '"https://a.com/x"**https://b.com/y**', '[a](https://a.com/x)**https://b.com/y**'].map((text) => [text, 'https://a.com/x', 'https://b.com/y']),
    ['\\*https://a.com/x*', 'https://a.com/x*'], ['\\\\*https://a.com/x*', 'https://a.com/x'], ['\\**https://a.com/x*', 'https://a.com/x'], ['**<https://a.com/x>** https://b.com/y**', 'https://a.com/x', 'https://b.com/y**'],
  ]);
});

test('dates with short Italian, Portuguese, Polish and Norwegian names are found in statements, sentences and cells', () => {
  compare(dates, [
    ['13 Gen 2024  Bonifico 100,00\n15 Mag 2024  Prelievo 50,00\n3 Lug 2024  Stipendio 900,00\n9 Set 2024  Affitto 700,00', '13 Gen 2024', '15 Mag 2024', '3 Lug 2024', '9 Set 2024'],
    // A second date: another month, another line, or another date at the start of a line
    ['13 gen 2024 Aaa\n15 mag 2024 Bbb', '13 gen 2024', '15 mag 2024'], ['Aaa 9 set 2025 bbb 3 out 2025', '9 set 2025', '3 out 2025'], ['Aaa 13 Gen 2024 1\nBbb 15 Gen 2024 2', '13 Gen 2024', '15 Gen 2024'], ['13 Gen 2024 Aaa\n15 Nov 2024 Bbb', '13 Gen 2024', '15 Nov 2024'], ['3 Ago 2024 Aaa\n9 Set 2024 Bbb', '3 Ago 2024', '9 Set 2024'], ['3 Des 2024 Aaa\n15 Des 2024 Bbb', '3 Des 2024', '15 Des 2024'],
    ...['Appuntamento 9 set 2025 alle 10', 'Scadenza 9 set 2025', 'Riunione 13 gen 2024 a Roma', 'Xyz 13 gen 2024 alle 10', 'Xyz 9 set 2025 às 10h', 'Xyz 9 set 2025 a Roma', '9 Set 2025', '13 Gen 2024 14:30', 'Conto;13 Gen 2024;100,00', '| 9 Set 2025 | x |', 'Xyz 5 mag 2024 klm', 'Xyz 5 Lug 2024 klm', 'Zakupy 5 Lip 2024 abc', 'Xyz 5 sie 2024 abc', '3 Des 2024', 'Conto;13 GEN 2024;100'].map((text) => [text, /\d+ \p{L}+ \d{4}/u.exec(text)[0]]),
    ...['GTA 6 out 2026 and we pick 3 set 2025 goals', 'Core i7 (13 Gen 2024)', '13 Gen 2024 Intel laptop\n14 Gen 2024 Intel laptop', 'wer 5 mag 2024 noch', 'iPad\n10. Gen 2024', 'ich habe 5 sie 2024', 'the 3 lip 2024 colors', '5 lug 2019 wheels', 'Top 5 set 2025 goals for the team'].map((text) => [text]),
  ]);
  for (const [text, month] of [['9 Set 2025', 9], ['3 Out 2025', 10], ['13 Gen 2024 14:30', 1], ['5 Mag 2024', 5], ['5 Lug 2024', 7], ['5 Lip 2024', 7], ['5 SIE 2024', 8]]) assert.equal(readTimestamp(text).date.getMonth() + 1, month, text);
});

test('the search for addresses, links and numbers takes time in proportion to the length', () => {
  const units = [
    [findEmails, ['a@b.1.1.', '关注@bob.smith@x.com', '"\\u0020a@b.co', '%25', '\\', 'a@b.co.csv ', 'a@b.co\\n', '"a(b,"C\\nd@x.co",', '"C\\nina@x.co ', '%20', '%E2%80%9C', '\\ub123', 'CORP\\ub1234@x.co ', '"C\\nd@x.co"\n', 'a@b.com_x.csv ', 'a (b, "C\\nd@x.co" ', 'a (', 'user_', '"a" "C\\nd@x.co" ', 'a="b" "C\\nd@x.co" ', '{"a":"C\\u7ed91a@x.co"} ', '("C\\nd@x.co") a\n', '%ABa']], [findLinks, ['http://a.b/x*,', 'http://a.b/x*\n', '**a http://a.b/x**\n', '*', '\\', '\\/', 'http://a.b/\\u0026', '\\*http://a.b/x*', '<http://a.b/x>**', '\\\\*']],
    [markdownLinks, ['[a](', '[a](<b>', '[a](b ', '(', '[a][b] ', '<a "', '&#1', '<a x=y', '[`a` &copy;](b) ', '---\n#']], [readDates, ['5 mai 2024 14', '5 mai 2024 um 14 Uhr - ', '3 set 2025 x ', 'Version 1.2.2024 ', '3 set 2025 – ', '3 Set 2025 the x\n', '13 Gen 2024 GB ']], [findDates, ['5. ', '24.12.', '2026/12/', '5. de ', '5       ']], [findNumbers, ['1,234,', '1.234.', '0,', '1']], [findIPs, ['10.0.0.1.443 > ', '10.0.0.1.70 1.2.3.4.9999 ', '[ab::cd]', 'a::', '1.2.3.4.5  *.*', '1.2.3.4.5->', '<version>1.2.3.4.5', 'a.a.', '12:DB::add ', '1:', 'IP a.80 > 10.0.0.1.90: x\n', 'a.80 > ', '<build ']],
  ];
  const measure = (find, text) => { const start = processorTime(); find(text); return processorTime() - start; };
  for (const [find, rows] of units) for (const unit of rows) {
    const time = measure(find, unit.repeat(3e5 / unit.length));
    assert.ok(time < 2000, `${find.name} ${unit}: ${time} ms`);
  }
});
