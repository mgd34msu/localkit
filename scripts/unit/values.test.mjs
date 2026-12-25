// Mail addresses, links, numbers, IP addresses and dates in texts: src/shared/extract-mail.js and extract-values.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findEmails, findIPs, findLinks, findNumbers, markdownLinks, readDates, redact } from '../../src/shared/extract.js';
import { datesToEvents } from '../../src/shared/ics.js';
import { findPersonalData } from '../../src/shared/personal-data.js';
import { processorTime } from './processor-time.mjs';

const texts = (found) => found.map(({ text }) => text);
// Each line: the text, then what is found in it.
const compare = (find, rows) => { for (const [text, ...wanted] of rows) assert.deepEqual(find(text), wanted, text); };
const mails = (text) => texts(findEmails(text)), links = (text) => texts(findLinks(text)), numbers = (text) => texts(findNumbers(text)), addresses = (text) => texts(findIPs(text));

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
  assert.deepEqual(found(`[a](https://x.com ${'word '.repeat(2000)}) [b](c)`), [['a', 'https://x.com'], ['b', 'c']]);
  assert.deepEqual(found('[a](b(c)d) [e](f \n\n) [g](<h>)\n[open](x'), [['a', 'b(c)d'], ['g', 'h']]);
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
    [findEmails, ['a@b.1.1.', '关注@bob.smith@x.com', '"\\u0020a@b.co', '%25', '\\', 'a@b.co.csv ']], [findLinks, ['http://a.b/x*,', '\\', '\\/', 'http://a.b/\\u0026']],
    [markdownLinks, ['[a](', '[a](<b>', '[a](b ', '(']], [findNumbers, ['1,234,', '1.234.', '0,', '1']], [findIPs, ['10.0.0.1.443 > ', '10.0.0.1.70 1.2.3.4.9999 ']],
  ];
  const measure = (find, text) => { const start = processorTime(); find(text); return processorTime() - start; };
  for (const [find, rows] of units) for (const unit of rows) {
    const time = measure(find, unit.repeat(3e5 / unit.length));
    assert.ok(time < 2000, `${find.name} ${unit}: ${time} ms`);
  }
});
