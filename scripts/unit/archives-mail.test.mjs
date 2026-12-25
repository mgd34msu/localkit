import './windows-1252.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readlink, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { decodeMailWords, decodeText, encodingNote, mailBase64, mailParameters, repairMojibake, rewriteLines } from '../../src/shared/decode.js';
import { gunzip, gunzipParts } from '../../src/shared/gzip.js';
import { mailHtmlToText, parseMail, splitMbox } from '../../src/shared/mail.js';
import { isTar } from '../../src/shared/tar.js';
import { readTar, writeTar } from '../../src/shared/tar-files.js';
import { packageFiles } from '../../src/tools/files.js';
import { sampleBytes } from '../verification/archive-mail-samples.mjs';
import { processorTime } from './processor-time.mjs';

const sample = (name) => new Uint8Array(sampleBytes(name));
const string = (bytes) => Buffer.from(bytes).toString();
const latin1 = (bytes) => Buffer.from(bytes).toString('latin1');
const list = (name) => readTar(sample(name)).entries;
const mail = (name) => parseMail(sample(name));
const encode = (value) => new TextEncoder().encode(value);

test('LK-174 each TAR entry has its own size', () => {
  assert.deepEqual(list('sizes.tar').map((e) => [e.name, e.size, string(e.read()).slice(0, 5)]), [['a.txt', 5, 'hello'], ['b.txt', 3000, 'BBBBB'], ['c.txt', 3, 'ccc']]);
});

test('LK-175 long paths in archives that LocalKit 1.1.0 wrote', () => {
  assert.deepEqual(list('old-localkit.tar').map((e) => [e.name, string(e.read())]), ['one', 'two'].map((n) => [`folder-${n}/${'x'.repeat(100)}/a.txt`, n]));
});

const longPath = `long/${[0, 1, 2, 3, 4].map((i) => 'a-folder-with-a-long-name-' + i).join('/')}/annual report final version.txt`;
for (const name of ['gnu.tar', 'pax.tar', 'python.tar', 'bsd.tar', 'bsd-ustar.tar']) {
  test(`LK-175 names, links and folders in ${name}`, () => {
    assert.deepEqual(list(name).map((e) => [e.type, e.name, e.link, e.read ? string(e.read()) : null]), [
      ['file', 'links/target.txt', '', 'target data\n'],
      ['hardlink', 'links/hard', 'links/target.txt', 'target data\n'],
      ['symlink', 'links/sym', 'target.txt', null],
      ['folder', 'links/empty/', '', null],
      ['file', longPath, '', 'long path data\n'],
      ['file', 'names/résumé.txt', '', 'resume\n'],
      ['file', 'names/日本語.txt', '', 'nihongo\n'],
    ]);
  });
}
test('LK-175 older TAR forms: no mark, access times, Latin-1 names', () => {
  assert.deepEqual(list('v7.tar').map((e) => [e.type, e.name]), [['file', 'links/target.txt'], ['symlink', 'links/sym'], ['folder', 'links/empty/']]);
  assert.deepEqual(list('gnu-incremental.tar').map((e) => [e.type, e.name, e.size]), [['folder', 'sizes/', 0], ['file', 'sizes/a.txt', 5], ['file', 'sizes/b.txt', 3000], ['file', 'sizes/c.txt', 3]]);
  assert.equal(list('latin1.tar')[0].name, 'café.txt');
});
test('files with holes are filled in', () => {
  const expected = Buffer.alloc(1500000);
  expected.write('start');
  for (let i = 1; i < 8; i++) expected.write('part' + i, i * 200000);
  for (const kind of ['gnu', '0.0', '0.1', '1.0']) {
    const [entry, ...rest] = list(`sparse-${kind}.tar`);
    assert.equal(rest.length, 0);
    assert.deepEqual([entry.name, entry.size], ['sparse.bin', 1500000]);
    assert.ok(Buffer.from(entry.read()).equals(expected), kind);
  }
});
test('LK-557 damaged and cut archives are reported, and foreign files refused', () => {
  assert.throws(() => list('cut.tar'), /cut off: "big\.bin" should have 5000 bytes, but only 988/);
  const damaged = readTar(sample('damaged.tar'));
  assert.match(damaged.problem, /damaged after "a\.txt".*files are missing/);
  assert.equal(damaged.entries[0].name, 'a.txt');
  assert.throws(() => list('notes.tar'), /may not be a TAR/);
  assert.throws(() => readTar(new Uint8Array(10240)), /may not be a TAR/);
  assert.throws(() => readTar(new Uint8Array(0)), /may not be a TAR/);
  const sizes = sample('sizes.tar');
  // Cut in every block: an error when no entry is complete, else the complete ones and a message.
  for (let length = 512; length < 5632; length += 100) {
    let result;
    try { result = readTar(sizes.subarray(0, length)); } catch (error) { assert.match(error.message, /TAR archive/); continue; }
    assert.equal(result.complete, false, String(length));
    const whole = list('sizes.tar').slice(0, result.entries.length);
    assert.deepEqual(result.entries.map((entry) => [entry.name, string(entry.read())]), whole.map((entry) => [entry.name, string(entry.read())]));
  }
  assert.equal(isTar(sample('notes.tar')), false);
});

const paths = [
  'plain.txt', 'café.txt', '日本語.txt', 'Ünicode ✓ Ā.txt', '資料'.repeat(20) + 'A.txt', '資料'.repeat(20) + 'B.txt',
  'Документы/Квартальный отчёт за третий квартал 2024 года, финальная версия.docx',
  'Projects/client-documents/' + 'quarterly/'.repeat(8) + 'report-final.txt', 'a'.repeat(60) + '/' + 'b'.repeat(60) + '.txt',
  'dir/' + 'c'.repeat(150) + '.txt', 'd'.repeat(100), 'e'.repeat(101), 'f'.repeat(155) + '/' + 'g'.repeat(100), 'f'.repeat(156) + '/' + 'g'.repeat(100),
];
test('LK-552 LK-555 LK-556 written names survive in this reader, tar and any order of lengths', async () => {
  const items = [...paths.map((name) => ({ name, data: encode('data of ' + name), mtime: 1700000000 })), { name: 'empty folder ü', type: 'folder', mtime: 1700000000 }, { name: 'link', type: 'symlink', link: 'café.txt' }, { name: 'zero', data: new Uint8Array(0) }];
  const archive = Buffer.concat(writeTar(items));
  assert.equal(archive.length % 512, 0);
  const back = readTar(new Uint8Array(archive)).entries;
  assert.deepEqual(back.filter((e) => e.read).map((e) => [e.name, string(e.read())]), [...paths.map((name) => [name, 'data of ' + name]), ['zero', '']]);
  assert.deepEqual(back.filter((e) => !e.read).map((e) => [e.type, e.name, e.link]), [['folder', 'empty folder ü/', ''], ['symlink', 'link', 'café.txt']]);
  assert.equal(back[0].mtime, 1700000000);
  const folder = await mkdtemp(join(tmpdir(), 'localkit-tar-'));
  try {
    await writeFile(join(folder, 'x.tar'), archive);
    execFileSync('tar', ['-xf', join(folder, 'x.tar'), '-C', folder], { env: { ...process.env, LC_ALL: 'C.UTF-8' }, stdio: 'pipe' });
    for (const name of paths) assert.equal(await readFile(join(folder, name), 'utf8'), 'data of ' + name);
    assert.ok((await stat(join(folder, 'empty folder ü'))).isDirectory());
    assert.equal(await readlink(join(folder, 'link')), 'café.txt');
  } finally { await rm(folder, { recursive: true, force: true }); }
});
test('LK-552 PAX record lengths around the point where they gain a digit', () => {
  for (let length = 80; length < 130; length++) {
    const name = 'ü'.repeat(length / 2) + 'x'.repeat(length % 2);
    assert.equal(readTar(new Uint8Array(Buffer.concat(writeTar([{ name, data: encode('1') }])))).entries[0].name, name);
  }
});

test('LK-893 joined gzip parts, compared with zlib', async () => {
  assert.equal(string((await gunzip(sample('joined.txt.gz'))).bytes), 'first\nsecond\n');
  assert.equal(string((await gunzipParts(sample('joined.txt.gz'))).bytes), 'first\nsecond\n');
  assert.deepEqual((await gunzipParts(sample('joined.tar.gz'))).bytes, sample('sizes.tar'));
  const text = Buffer.from(Array.from({ length: 30000 }, (_, i) => createHash('md5').update(String(i % 977)).digest('hex').slice(0, i % 13)).join(' '));
  const data = [Buffer.alloc(0), Buffer.from('a'), Buffer.alloc(300000, 'ab'), randomBytes(200000), text, Buffer.concat([text, randomBytes(70000), text])];
  for (const options of [{ level: 0 }, { level: 1 }, { level: 9 }, { strategy: 2 }, { strategy: 4 }]) {
    const joined = new Uint8Array(Buffer.concat([...data.map((part) => gzipSync(part, options)), Buffer.alloc(600)]));
    const result = await gunzipParts(joined);
    assert.ok(Buffer.from(result.bytes).equals(Buffer.concat(data)), JSON.stringify(options));
    assert.equal(result.ignored, 0);
  }
  const whole = new Uint8Array(gzipSync(text));
  assert.equal((await gunzipParts(new Uint8Array([...whole, 1, 2, 3]))).ignored, 3);
  for (const length of [5, 15, 100, whole.length >> 1, whole.length - 9, whole.length - 1]) await assert.rejects(gunzipParts(whole.subarray(0, length)), /cut off/, String(length));
  const changed = whole.slice();
  changed[whole.length >> 1] ^= 1;
  await assert.rejects(gunzipParts(changed), /damaged|cut off/);
  // A header with file name, comment and extra field
  const [head, tail] = [whole.slice(0, 10), whole.slice(10)];
  head[3] = 4 | 8 | 16;
  assert.ok(Buffer.from((await gunzipParts(new Uint8Array([...head, 2, 0, 9, 9, ...encode('name\0comment\0'), ...tail]))).bytes).equals(text));
});

test('LK-169 LK-548 attachments keep every byte', () => {
  assert.deepEqual(mail('attachments.eml').attachments.map((a) => [a.filename, string(a.bytes)]), [['n3.bin', 'ABC'], ['n4.bin', 'ABCD'], ['n5.bin', 'ABCDE']]);
  const { attachments, bodyText } = mail('eightbit.eml');
  assert.equal(bodyText, 'déjà vu');
  assert.deepEqual(attachments.map((a) => [a.filename, latin1(a.bytes)]), [['raw.bin', '\0\xff\xe9\x80=\r\n\x01'], ['mid.csv', 'a,b\r\n1,2'], ['last.csv', 'line one\r\nline  two\xc3\xa9']]);
});
test('LK-169 damaged base64 is reported', () => {
  const { attachments, notes } = mail('broken.eml');
  assert.equal(string(attachments[0].bytes), 'ABCDEFGHI');
  assert.match(notes.join(), /"a\.pdf": its encoded data is damaged/);
  assert.deepEqual(mailBase64('QUJD\r\nRA==\r\n'), { bytes: encode('ABCD'), damaged: false });
  assert.deepEqual(mailBase64('QUJDRA'), { bytes: encode('ABCD'), damaged: false });
  assert.deepEqual(mailBase64('QQ==QUI='), { bytes: encode('AAB'), damaged: false });
  assert.equal(mailBase64('QUJ*D').damaged, true);
});
test('LK-170 LK-171 nested parts, text before the first part and after the last', () => {
  assert.equal(mail('nested.eml').bodyText, 'plain body here\n');
  assert.deepEqual(mail('nested.eml').attachments.map((a) => [a.filename, string(a.bytes)]), [['x.pdf', '%PDF-1.4 fake']]);
  assert.equal(mail('preamble.eml').bodyText, 'the real body\n');
  assert.deepEqual(mail('preamble.eml').attachments.map((a) => string(a.bytes)), ['%PDF-1.4']);
  // A boundary that begins like another one, and one that also occurs inside a line
  const { bodyText, attachments } = parseMail(encode('Content-Type: multipart/mixed; boundary=ab\n\n--ab\nContent-Type: multipart/alternative; boundary="ab-in"\n\n--ab-in\n\nsee --ab here\n--ab-in\nContent-Type: text/html\n\n<b>no</b>\n--ab-in--\n--ab\nContent-Type: image/png\n\nP\n--ab--\n'));
  assert.equal(bodyText, 'see --ab here');
  assert.deepEqual(attachments.map((a) => a.filename), ['attachment-1.png']);
});
test('text without an empty line after the headers is kept', () => {
  assert.equal(parseMail(encode('Subject: a\nX: b\n c\nfirst line\n indented\n\nmore')).bodyText, 'first line\n indented\n\nmore');
  assert.equal(parseMail(encode('Content-Type: multipart/mixed; boundary=foo\n\n--foo\nContent-Type: text/plain\nbar\n\n--foo--')).bodyText, 'bar\n');
  assert.equal(parseMail(encode('Subject: a\nbroken line\nX-Next: b\n\nbody')).headers['x-next'], 'b');
});
test('LK-170 a mail whose text part has a name or another text type is shown', () => {
  const body = (head, text = 'The message itself.') => parseMail(encode(`Subject: x\n${head}\n\n${text}`));
  for (const head of ['Content-Type: text/plain; charset=utf-8; name="message.txt"', 'Content-Disposition: inline; filename="message.txt"', 'Content-Type: text/markdown', 'Content-Type: text/enriched']) {
    const { bodyText, attachments } = body(head);
    assert.equal(bodyText, 'The message itself.', head);
    assert.equal(string(attachments[0].bytes), 'The message itself.');
  }
  assert.equal(body('Content-Type: text/html; name="x.html"', '<p>The <b>message</b></p>').bodyText, 'The message');
  assert.equal(body('Content-Type: text/plain; name="a.txt"\nContent-Disposition: attachment').bodyText, '');
  assert.equal(body('Content-Type: application/json; name="a.json"').bodyText, '');
  // Other text comes first, wherever it stands.
  const parts = (...list) => body('Content-Type: multipart/mixed; boundary=b', list.map((part) => `--b\n${part}\n`).join('') + '--b--').bodyText;
  assert.equal(parts('Content-Type: text/csv; name=a.csv\n\n1,2', 'Content-Type: text/html\n\n<p>hello</p>'), 'hello');
  assert.equal(parts('Content-Type: text/csv; name=a.csv\nContent-Disposition: attachment\n\n1,2', 'Content-Type: text/plain; name=b.txt\n\nhello'), 'hello');
});
test('number codes of Windows-1252 in HTML mail', () => {
  assert.equal(mailHtmlToText('<p>It&#146;s &#147;ok&#148; &#150; 5 &#128; &#x85; &#160;&#8364;</p>'), 'It’s “ok” – 5 € … €');
});
test('LK-170 lines in HTML mail', () => {
  const cases = {
    '<p>Backup log</p><pre>disk 1 ok\ndisk 2 ok\n  disk 3 FAILED</pre>': 'Backup log\ndisk 1 ok\ndisk 2 ok\n  disk 3 FAILED',
    'see<pre class="x">\r\n  a\tb\r\n\r\n\r\n\r\nc &lt;x&gt; <b>bo\nld</b>&nbsp; &nbsp;z\r\n</pre>\n<i>after\nall</i>': 'see\n  a\tb\n\n\n\nc <x> bo\nld   z\n\nafter all',
    '<div style="white-space: pre-wrap;">one\ntwo<div>in\nner</div>three</div>four\nfive': 'one\ntwo\nin\nner\nthree\nfour five',
    '<br style="white-space:pre">a\nb<p style="white-space:pre">c\nd<p>e</p>f\ng': 'a b\nc\nd\ne\nf g',
    '<pre>not\nclosed': 'not\nclosed',
    // Mail programs write each line but the first in its own <div>.
    'one<div>two</div><div><br></div><div>three</div>': 'one\ntwo\n\nthree',
    '<p>a</p>\n\n<p>b</p>\n<div>\n<div>c</div>\n</div>': 'a\nb\nc',
    '<table><tr><td>Sum</td><td><div>5</div></td></tr></table><b>T</b>est': 'Sum 5\n\nTest',
  };
  for (const [html, text] of Object.entries(cases)) assert.equal(mailHtmlToText(html), text, html);
});
test('long rows of white space in HTML mail take no time', () => {
  for (const [row, kept] of [[' ', ' '], ['\n', '\n'], ['&nbsp;', ' ']]) {
    const start = processorTime(), long = 50000;
    assert.equal(mailHtmlToText('<pre>a' + row.repeat(long) + 'x' + row.repeat(9) + '</pre>'), 'a' + kept.repeat(long) + 'x');
    assert.ok(processorTime() - start < 1000);
  }
  assert.equal(mailHtmlToText('<pre>\n\n  a \n\n</pre>'), '  a');
});
test('HTML mail that still names UTF-16 after it was converted', () => {
  for (const name of ['utf-16', 'UTF-16LE', 'unicode', 'utf-32']) for (const header of ['', `; charset=${name}`]) for (const end of ['', ' ']) {
    assert.equal(parseMail(encode(`Content-Type: text/html${header}\n\n<meta charset="${name}"><p>Grüße</p>${end}`)).bodyText, 'Grüße');
  }
  const wide = Buffer.from('<p>Grüße</p>', 'utf16le').toString('base64');
  assert.equal(parseMail(encode(`Content-Type: text/html; charset=utf-16le\nContent-Transfer-Encoding: base64\n\n${wide}`)).bodyText, 'Grüße');
});
test('mails and mailboxes that a text editor saved again', () => {
  const text = 'From a@b.c Mon Jan  1 10:00:00 2024\r\nSubject: héllo\r\nContent-Type: text/plain; charset=iso-8859-1\r\n\r\nbody é €\r\n';
  const quoted = 'Subject: q\r\nContent-Type: text/plain; charset=iso-8859-1\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\ncaf=E9';
  const forms = { 'UTF-16 LE': (t) => Buffer.from('\ufeff' + t, 'utf16le'), 'UTF-16 BE': (t) => Buffer.from('\ufeff' + t, 'utf16le').swap16(), 'UTF-8': (t) => Buffer.from('\ufeff' + t) };
  for (const [name, save] of Object.entries(forms)) {
    const { headers, bodyText } = parseMail(new Uint8Array(save(text)));
    assert.deepEqual([headers.subject, bodyText], ['héllo', 'body é €\n'], name);
    const box = splitMbox(new Uint8Array(save(text + '\r\n' + text)));
    assert.deepEqual(box.map((bytes) => parseMail(bytes).bodyText), ['body é €\n', 'body é €\n'], name);
    assert.equal(parseMail(new Uint8Array(save(quoted))).bodyText, 'café', name);
  }
  // Only a mark in front of a mail that is not UTF-8
  assert.equal(parseMail(new Uint8Array([0xef, 0xbb, 0xbf, ...encode('Content-Type: text/plain; charset=koi8-r\n\n'), 0xf0, 0xd2])).bodyText, 'Пр');
});
test('LK-545 headers are complete', () => {
  const { headers } = mail('subject.eml');
  assert.equal(headers.subject, 'Réunion de planification trimestrielle — préparation des budgets, présentation des résultats et clôture de l’année été');
  assert.equal(headers.from, 'José Núñez de la Torre y Fernández García <jose@example.test>');
  // Examples from RFC 2047, section 8
  assert.equal(decodeMailWords('(=?ISO-8859-1?Q?a?= b)'), '(a b)');
  assert.equal(decodeMailWords('(=?ISO-8859-1?Q?a?=  =?ISO-8859-1?Q?b?=)'), '(ab)');
  assert.equal(decodeMailWords('(=?ISO-8859-1?Q?a_b?=)'), '(a b)');
  assert.equal(decodeMailWords('(=?ISO-8859-1?Q?a?= =?ISO-8859-2?Q?_b?=)'), '(a b)');
  // A character split between two words, a language mark, a wrong name for the encoding
  assert.equal(decodeMailWords('=?utf-8?b?4oI=?= =?utf-8?b?rA==?='), '€');
  assert.equal(decodeMailWords("=?us-ascii*en?q?Hi?= there"), 'Hi there');
  assert.equal(decodeMailWords('=?utf-8?q?caf=E9?='), 'café');
  assert.equal(decodeMailWords('=?x-unknown?q?caf=C3=A9?='), 'café');
  assert.equal(decodeMailWords('no words = ? here'), 'no words = ? here');
});
test('LK-545 LK-546 Japanese mail split into several ISO-2022-JP words', () => {
  const { headers, bodyText, attachments, notes } = mail('iso-2022-jp-long.eml');
  assert.deepEqual([headers.subject, headers.from, bodyText], ['次回の会議についての重要なお知らせと資料の送付について', '山田 <y@example.test>', '本文です。\n']);
  assert.deepEqual([attachments[0].filename, notes], ['次回の会議についての重要なお知らせと資料.pdf', []]);
  assert.equal(decodeMailWords('=?ISO-2022-JP?B?GyRCSnM5cBsoQg==?= =?ISO-2022-JP?B?GyRCPXEbKEI=?='), '報告書');
  const body = (text, name = 'iso-2022-jp') => { const { text: found, encoding, lost } = decodeText(encode(text), name); return [found, encoding, lost]; };
  assert.deepEqual(body('\x1b$BK\\J8\x1b(B\x1b$BK\\J8\x1b(B'), ['本文本文', 'iso-2022-jp', 0]);
  assert.deepEqual(body('a\x1b(J\x1b(B\x1b$BK\\J8\x1b(B b', 'CP50221'), ['a本文 b', 'iso-2022-jp', 0]);
  // A damaged character is reported, and the codes are not shown as text.
  assert.deepEqual(body('\x1b$BK\\\x1b(Bok\x1b$BJ\x1b(B'), ['本ok\ufffd', 'iso-2022-jp', 1]);
});
test('LK-546 attachment names in every form', () => {
  assert.deepEqual(mail('names.eml').attachments.map((a) => a.filename), ['Résumé 2024.pdf', 'plain.pdf', 'attachment-3.pdf', 'Très long nom de fichier — compte rendu détaillé de la réunion annuelle à Besançon, été 2024 (version finale).pdf']);
  const name = (header) => mailParameters(header).params.filename;
  assert.equal(name('attachment; filename="a; b.pdf"; size=3'), 'a; b.pdf');
  assert.equal(name('attachment; filename=My report.pdf'), 'My report.pdf');
  assert.equal(name('attachment; filename="say \\"hi\\".txt"'), 'say "hi".txt');
  assert.equal(name('attachment; filename="old.pdf"; filename*=UTF-8\'\'n%C3%A9w.pdf'), 'néw.pdf');
  assert.equal(name('attachment; filename*0="part one "; filename*1="two.pdf"'), 'part one two.pdf');
  // Example from RFC 2231, section 4.1
  assert.equal(mailParameters('application/x-stuff; title*0*=us-ascii\'en\'This%20is%20even%20more%20; title*1*=%2A%2A%2Afun%2A%2A%2A%20; title*2="isn\'t it!"').params.title, "This is even more ***fun*** isn't it!");
  assert.equal(name('attachment; filename="=?utf-8?B?w6lsw6h2ZS56aXA=?="'), 'élève.zip');
  assert.equal(parseMail(encode('Content-Type: application/zip;\n name="=?utf-8?B?w6lsw6h2ZS56aXA=?="\n\nx')).attachments[0].filename, 'élève.zip');
});
test('LK-547 the declared encoding is used', () => {
  for (const name of ['windows-1252-8bit', 'windows-1252-quoted-printable', 'iso-8859-15-base64']) assert.equal(mail(name + '.eml').bodyText, 'Café déjà vu, prix 10 €\n', name);
  assert.equal(mail('koi8-r.eml').bodyText, 'Привет, как дела?\n');
  assert.equal(mail('iso-2022-jp.eml').bodyText, 'こんにちは世界\n');
  assert.equal(mail('gb2312.eml').bodyText, '你好，世界\n');
  assert.equal(mail('utf-16.eml').bodyText, 'héllo wörld\n');
  const eight = (head) => parseMail(new Uint8Array([...encode(head + '\n\ncaf'), 0xe9, 10])).bodyText;
  assert.equal(eight('Subject: none'), 'café\n');
  assert.equal(eight('Content-Type: text/plain; charset=utf-8'), 'café\n');
  assert.equal(eight('Content-Type: text/plain; charset=nonsense'), 'café\n');
});
test('HTML mail without a text version, and forwarded mail', () => {
  assert.equal(mail('html.eml').bodyText.replaceAll('&eacute;', 'é'), 'Hello & welcome back\nPrix\u202f: 10 € été');
  assert.equal(mailHtmlToText('<style>a{}</style>1 < 2<br>x<!-- no'), '1 < 2\nx');
  const { bodyText, attachments } = mail('forwarded.eml');
  assert.equal(bodyText, 'see below\n');
  assert.deepEqual(attachments.map((a) => [a.filename, a.type]), [['Größe der Lieferung.eml', 'message/rfc822']]);
  assert.deepEqual(parseMail(attachments[0].bytes).attachments.map((a) => a.filename), ['in.pdf']);
});
test('LK-549 mailbox separators', () => {
  const subjects = (name) => splitMbox(sample(name)).map((bytes) => parseMail(bytes).headers.subject);
  assert.equal(subjects('thirteen.mbox').length, 13);
  assert.deepEqual(subjects('mailman.mbox'), ['Message 1', 'Message 2', 'Message 3']);
  assert.deepEqual(subjects('py.mbox'), ['Größe one', 'Größe two']);
  assert.equal(parseMail(splitMbox(sample('py.mbox'))[0]).bodyText, 'Café 10 €\nFrom the start\n');
  for (const line of ['From - Tue Jan 02 03:04:05 2024', 'From MAILER-DAEMON Mon Jan  1 10:00:00 2024', 'From 17@xxx Mon Jan 01 12:00:00 +0000 2024', 'From a@b.c Mon, 1 Jan 2024 10:00:00', 'From "a b"@c.d Mon Jan  1 10:00 2024']) assert.equal(splitMbox(encode(line + '\r\nSubject: x\r\n\r\nbody\r\n')).length, 1, line);
  assert.equal(splitMbox(encode('From a Mon Jan 1 10:00:00 2024\nSubject: x\n\nFrom Monday on\nFrom the Sun we get light\n')).length, 1);
  assert.equal(splitMbox(encode('hello\n')).length, 0);
});

const csv = 'Name;Preis\nPrénom;€ 10\nZoë;5\n';
test('LK-560 encodings are found and characters are kept', () => {
  for (const [name, encoding, certain] of [['cp1252.csv', 'windows-1252', false], ['utf8bom.csv', 'utf-8', true], ['u16le.csv', 'utf-16le', true], ['u16be.csv', 'utf-16be', true], ['u16le-nobom.csv', 'utf-16le', true], ['u32le.csv', 'utf-32le', true]]) {
    const found = decodeText(sample(name));
    assert.deepEqual([found.text, found.encoding, found.certain, found.lost], [csv, encoding, certain, 0], name);
  }
  assert.equal(decodeText(sample('sjis.txt'), 'shift_jis').text, '日本語\nソ表能\n');
  assert.equal(decodeText(sample('sjis.txt'), 'CP932').text, '日本語\nソ表能\n');
  // One broken place in a UTF-8 text does not make it Windows-1252.
  const broken = decodeText(new Uint8Array([...encode('été à Besançon '), 0xff]));
  assert.deepEqual([broken.encoding, broken.lost], ['utf-8', 1]);
  assert.match(encodingNote(broken), /1 character could not be read as UTF-8/);
  assert.equal(decodeText(encode('real \ufffd mark')).lost, 0);
  assert.equal(decodeText(new Uint8Array(0)).text, '');
  // Zero bytes between file names, as written by find -print0, are not UTF-16.
  assert.equal(decodeText(encode('abc.txt\0def.txt\0')).encoding, 'utf-8');
  for (const text of ['привет.txt\0мир.txt\0\nстрока\n', 'Отчёт за квартал\r\nстрока\0\n', '文件一.txt\0资料.txt\0', 'أهلا\0عالم\n\0']) {
    assert.deepEqual([decodeText(encode(text)).encoding, decodeText(encode(text)).text], ['utf-8', text]);
    assert.equal(string(rewriteLines(encode(text), { ending: '\r\n' }).bytes), text.replace(/\r?\n/g, '\r\n'));
  }
  for (const text of ['Привет, мир\n', '한국어 텍스트입니다\n', 'مرحبا بالعالم\n', 'שלום עולם\n', 'Čeština ž €\n', '日本語のテキスト\n']) {
    const little = Buffer.from(text, 'utf16le');
    assert.deepEqual([decodeText(new Uint8Array(little)).text, decodeText(new Uint8Array(Buffer.from(little).swap16())).text], [text, text]);
  }
  assert.equal(decodeText(new Uint8Array(Buffer.from('一二三，你好世界。\n第二行', 'utf16le'))).text, '一二三，你好世界。\n第二行');
});
test('LK-560 UTF-16 without a mark in both byte orders', () => {
  const both = (text) => { const little = Buffer.from(text, 'utf16le'); return [little, Buffer.from(little).swap16()].map((bytes) => decodeText(new Uint8Array(bytes))); };
  for (const text of ['Аргументом опции', 'фильтруемые.', 'Режим докладних повідомлень.\rпри заданих', 'Грешка коришћења или синтаксе', 'حدث خطأ واحد أو أكثر. من غير', 'Бікіні і Кілі', 'το νέο αρχείο εξαρτάται', 'процессор=XGATE]', '2500 هرتز', 'शाम तक रोक कर रखें', 'เนปาล (ภาษาเอกเทศ)', '오디오 볼륨 낮추기', "'<' の後", 'hello', 'WWW',
    // Without a space or line break there is no zero byte.
    'Привет', 'ターゲットは通常、コマンドライン上で指定される', '今後作られるすべての新規ユーザアカウントに適用される。', 'ひらがなだけのぶんしょうです。',
    // Short Japanese texts with a zero byte
    'さくら　さく', 'これは　とても　おいしいです', 'これは\nそれは', 'さくらさく\n', 'さくら さく', 'さくら1', 'きのう一つたべた']) {
    assert.deepEqual(both(text).map((found) => [found.text, found.encoding, found.certain]), [[text, 'utf-16le', true], [text, 'utf-16be', true]]);
  }
  // The zero byte of a colon stands in one order only.
  assert.deepEqual(both('警告:').map((found) => [found.text, found.certain]), [['警告:', true], ['警告:', true]]);
  // Both readings are possible.
  const unclear = both('가이아나')[0];
  assert.equal(unclear.text, '가이아나');
  assert.equal(unclear.certain, false);
  assert.match(encodingNote(unclear), /does not say in which order its bytes are stored, so it was read as UTF-16 LE/);
  // Other text with bytes that also occur in UTF-16
  for (const text of ['1\t2\t3\t4\n', '0a0b0c0d0e0f\n', '\x1b[31mred\x1b[0m\n', 'a\x01b\x02c', '8=FIX.4.2\x0135=A\x01']) assert.deepEqual([decodeText(encode(text)).encoding, decodeText(encode(text)).text], ['utf-8', text]);
  assert.equal(decodeText(sample('sjis.txt')).encoding, 'windows-1252');
});
test('LK-560 tables of digits in Windows-1252 and other old encodings are not UTF-16', () => {
  const latin = (text) => Uint8Array.from(Buffer.from(text, 'latin1'));
  let seed = 4;
  const digit = () => (seed = (seed * 48271) % 2147483647) % 10;
  const table = (head, columns, separator, line, cell = digit) => head.join(separator) + line + Array.from({ length: 40 }, () => Array.from({ length: columns }, cell).join(separator) + line).join('');
  const heads = [['é'], ['Größe'], ['Qualité', 'Prix', 'Service', 'Délai', 'Accueil', 'Note'], ['Élève', 'Maths', 'Français', 'Histoire']];
  for (const head of heads) for (const separator of ['\t', ';', ',', ' ', '|', '.', '']) for (const line of ['\n', '\r\n', '\r']) for (const columns of [1, 2, 4, 6, 9]) for (const cell of [digit, () => 0, () => digit() % 2, () => '0' + 'ABCDEFabcd'[digit()], () => 1 + digit() % 5]) {
    const text = table(head, columns, separator, line, cell), found = decodeText(latin(text));
    assert.deepEqual([found.encoding, found.certain, found.text], ['windows-1252', false, text]);
    const changed = rewriteLines(latin(text), { ending: '\r\n', finalNewline: true });
    assert.deepEqual([Buffer.from(changed.bytes).toString('latin1'), changed.lf + changed.crlf + changed.cr], [text.replaceAll(line, '\r\n'), 41]);
  }
  for (const [name, head] of [['shift_jis', '93fa957409936990940a'], ['gbk', 'd0d5c3fb09b3c9bca80a'], ['euc-kr', 'c0ccb8a709c1a1bcf60a'], ['windows-1255', 'f9ece5ed097809780a78']]) {
    const bytes = new Uint8Array([...Buffer.from(head, 'hex'), ...latin(table([], 4, '\t', '\n').slice(1))]);
    assert.equal(decodeText(bytes).encoding, 'windows-1252', name);
    assert.equal(decodeText(bytes, name).encoding, name);
    assert.equal(rewriteLines(bytes, { ending: '\r\n' }).lf, 41, name);
  }
  assert.equal(decodeText(latin('é0.0.0.txt')).text, 'é0.0.0.txt');
  // A stray zero byte does not change that.
  const stray = latin(table(['Größe'], 6, '\t', '\n') + '\0');
  assert.equal(decodeText(stray).encoding, 'windows-1252');
  // Hindi and kana have the same bytes at every second place.
  for (const text of ['पूर्वावलोकन', 'सरकारी काम\nदूसरी पंक्ति\n', 'おはようございます', 'スーパー', 'ひらがな\nだけの\nぶんしょう\n']) {
    const little = Buffer.from(text, 'utf16le');
    for (const bytes of [little, Buffer.from(little).swap16()]) assert.equal(decodeText(new Uint8Array(bytes)).text, text);
  }
  // A declared UTF-16 without a byte order is read in the order that makes sense.
  for (const bytes of [Buffer.from('प्रदेश', 'utf16le'), Buffer.from('प्रदेश', 'utf16le').swap16()]) assert.equal(decodeText(new Uint8Array(bytes), 'utf-16').text, 'प्रदेश');
});
test('LK-560 line endings change without touching other bytes', () => {
  const crlf = csv.replaceAll('\n', '\r\n');
  const cases = { 'cp1252.csv': (t) => Buffer.from(t.replaceAll('€', '\x80'), 'latin1'), 'utf8bom.csv': (t) => Buffer.from('\ufeff' + t), 'u16le.csv': (t) => Buffer.from('\ufeff' + t, 'utf16le'), 'u16be.csv': (t) => Buffer.from('\ufeff' + t, 'utf16le').swap16(), 'u16le-nobom.csv': (t) => Buffer.from(t, 'utf16le') };
  for (const [name, make] of Object.entries(cases)) {
    const source = sample(name);
    assert.ok(Buffer.from(source).equals(make(csv)), name);
    const there = rewriteLines(source, { ending: '\r\n' });
    assert.ok(Buffer.from(there.bytes).equals(make(crlf)), name);
    assert.deepEqual([there.lf, there.crlf, there.cr], [3, 0, 0]);
    assert.ok(Buffer.from(rewriteLines(there.bytes, { ending: '\n' }).bytes).equals(make(csv)), name);
  }
  assert.equal(rewriteLines(sample('u32le.csv'), { ending: '\r\n' }).bytes.length, 132);
  // Same results as the text version in 1.1.0 for UTF-8
  const old = (text, ending, trim, finalNewline) => {
    let body = text.replace(/\r\n|\r|\n/g, '\n');
    if (trim) body = body.split('\n').map((line) => line.replace(/[ \t]+$/, '')).join('\n');
    if (finalNewline) body = body.replace(/\n+$/, '') + '\n';
    return body.replaceAll('\n', ending);
  };
  const pieces = ['a', ' ', '\t', '\n', '\r', '\r\n', 'é', ' b'];
  let seed = 7;
  const next = () => (seed = (seed * 48271) % 2147483647) % pieces.length;
  for (let i = 0; i < 600; i++) {
    const text = Array.from({ length: i % 14 }, () => pieces[next()]).join('');
    for (const ending of ['\n', '\r\n', '\r']) for (const trim of [true, false]) for (const finalNewline of [true, false]) assert.equal(string(rewriteLines(encode(text), { ending, trim, finalNewline }).bytes), old(text, ending, trim, finalNewline), JSON.stringify([text, ending, trim, finalNewline]));
  }
});

test('LK-178 mojibake is repaired and other characters stay', () => {
  const damage = (text) => new TextDecoder('windows-1252').decode(encode(text));
  for (const text of ['Don’t', '10 €', '“quoted” – dash — …', 'Привет, как дела', '日本語', '😀 ok', 'naïve café']) {
    assert.equal(repairMojibake(damage(text)).text, text);
    assert.equal(repairMojibake(damage(damage(text))).text, text);
    assert.deepEqual(repairMojibake(text), { text, repaired: 0 });
  }
  assert.equal(repairMojibake('naÃ¯ve 你 😀 €5').text, 'naïve 你 😀 €5');
  assert.equal(repairMojibake('It’s a cafÃ©').text, 'It’s a café');
  assert.equal(repairMojibake('caf\u00c3\u00a9 \u00e2\u0080\u0094 d\u00c3\u00a9j\u00c3\u00a0vu').text, 'café — déjàvu');
  // Text with little around it that shows the damage
  for (const text of ['Škoda', '“Łódź”', 'PIÙ TARDI', 'SESSIÓN', 'Là-bas', 'Dû', 'Où', 'Một', 'Hồ Chí Minh', 'Nước', 'a → b', '└── file', '⅓', '5 µm', '2πr', '10 kΩ', '25 °C', 'В мае', 'הבית', 'مرحبا', '한국', 'și țara', 'Gəncə', '/həˈloʊ/', '🏴\u{e0067}\u{e0062}\u{e007f}', '«\u00a0café\u00a0» été', '“CAFÉ” était', 'PARIS\u00a0!', '日', 'ZÜRICH', 'SCHÖN', 'RÔLE', '3 × 4', 'e\u0301', 'ĮVADAS „ŽODIS“']) {
    assert.equal(repairMojibake(damage(text)).text, text);
    assert.equal(repairMojibake(damage(damage(text))).text, text);
  }
});
test('LK-178 Korean characters that look like a letter and two quotes', () => {
  const damage = (text) => new TextDecoder('windows-1252').decode(encode(text));
  for (const text of ['2024년 10월 30일', '1월, 2월, 3월', '회의: 10월', '(월)', '월', 'x 월 y', '월 1일', 'PC월 5일']) assert.equal(repairMojibake(damage(text)).text, text);
  // Every Korean character behind a digit and near another one
  for (let code = 0xac00; code <= 0xd7a3; code += 3) for (const text of [`10${String.fromCharCode(code)} 5`, `${String.fromCharCode(code)} 5일`]) assert.equal(repairMojibake(damage(text)).text, text);
  for (const text of ['„ë“–', '‹ì›”', 'í…”', 'Mì›”', 'così”…']) assert.deepEqual(repairMojibake(text), { text, repaired: 0 });
});
test('LK-178 correct letters before quotes, dashes and no-break spaces stay', () => {
  const correct = ['Le mot «\u00a0café\u00a0» est correct', '“CAFÉ”', '„MENÜ“', 'L’ÉTÉ\u00a0!', '“MAÇÃ”', 'CAFÉ–BAR', 'É\u00a0!', '«É»', 'die Buchstaben „Ü“, „Ä“ und „Ö“', '3\u00a0×\u00a04', '3×½', 'Ø½', 'Fuß“', 'viel Spaß\u00a0!', 'NESCAFÉ™', 'NÍŽE', 'MÔŽE', 'Úžasný', 'váš\u00a0“byt”', 'à\u00a0«\u00a0café\u00a0»', 'payé\u00a0€5', '„Größe ä“ – à', '”BLÅ”', 'PÅ–AV', 'HYVÄ…', 'café»”', 'coborâ”…', 'Ä–Ö–Ü', 'DEGRÉ°C', 'NÃO…', 'AMANHÃ…', '“GENÇ”', 'NOVÝ–STARÝ', '“LÀ”'];
  for (const text of correct) {
    assert.deepEqual(repairMojibake(text), { text, repaired: 0 });
    // Beside damaged words, they stay as well.
    assert.equal(repairMojibake(text + ' “donnÃ©” Donâ€™t').text, text + ' “donné” Don’t');
  }
  assert.equal(repairMojibake('Le mot «\u00a0café\u00a0» est donnÃ©').text, 'Le mot «\u00a0café\u00a0» est donné');
});

test('repeated paths in a ZIP result stay in their folder', async () => {
  const { ZipReader, BlobReader } = await import('@zip.js/zip.js');
  const result = await packageFiles(['a/b.txt', 'a/b.txt', 'c.txt', 'c.txt'].map((name) => ({ name, blob: new Blob(['x']) })));
  const names = (await new ZipReader(new BlobReader(result.blob)).getEntries()).map((entry) => entry.filename);
  assert.deepEqual(names, ['a/b.txt', 'a/b-2.txt', 'c.txt', 'c-2.txt']);
});
