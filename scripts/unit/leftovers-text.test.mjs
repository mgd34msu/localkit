// Scanners, redaction and security tools: small faults that were found while other things were repaired.
import test from 'node:test';
import assert from 'node:assert/strict';
import './asset-urls.mjs';
import { processorTime } from './processor-time.mjs';
import { X509Certificate } from 'node:crypto';
import { findEmails, findPhones, redact } from '../../src/shared/extract.js';
import { findPersonalData } from '../../src/shared/personal-data.js';
import { cleanPdf } from '../../src/shared/document-metadata.js';
import { findSecrets, findSecretsInBinary } from '../../src/shared/secrets.js';
import { tools } from '../../src/tools/security.js';
import { samples, zip } from '../verification/metadata-samples.mjs';
import { readPdf } from '../verification/pdf-read.mjs';

const run = (id, values) => tools[id].run({ ...Object.fromEntries(tools[id].fields.map((field) => [field.id, field.value])), ...values }, { progress() {} });
const hide = (text) => findPersonalData(text).reduceRight((rest, { type, start, end }) => `${rest.slice(0, start)}[${type}]${rest.slice(end)}`, text);
const compare = (work, cases) => { for (const [text, wanted] of Object.entries(cases)) assert.deepEqual(work(text), wanted, text); };

test('mail addresses joined by a hyphen or full stop are found one by one', () => {
  compare((text) => findEmails(text).map((entry) => entry.text), {
    'bob@example.org-m-l15@mail.example.co.uk': ['bob@example.org', 'm-l15@mail.example.co.uk'],
    'a@example.org-b@example.net-c@example.com': ['a@example.org', 'b@example.net', 'c@example.com'],
    'bob@example.org.ann@example.net': ['bob@example.org', 'ann@example.net'],
    'bob@a.xn--p1ai-ann@x.org': ['bob@a.xn--p1ai', 'ann@x.org'],
    'bob@example.org-first.last@x.org': ['bob@example.org', 'first.last@x.org'], 'bob@example.co.uk.first.last@x.org': ['bob@example.co.uk', 'first.last@x.org'], 'bob@mail.example.com_ann.lee@x.org': ['bob@mail.example.com', '_ann.lee@x.org'],
    'bob@a.xn--p1ai-first.last@x.org': ['bob@a.xn--p1ai', 'first.last@x.org'], 'bob@example.photos-ann@x.org': ['bob@example.photos', 'ann@x.org'],
    'bob@example.org-jane.do@x.org': ['bob@example.org', 'jane.do@x.org'], 'bob@example.co.uk-ann+shop@x.org': ['bob@example.co.uk', 'ann+shop@x.org'], 'bob@example.org-j_doe@x.org': ['bob@example.org', 'j_doe@x.org'],
    'git@my-host.example-corp': ['git@my-host.example-corp'], 'me@host-name.lan@proxy': ['me@host-name.lan'],
  });
  assert.equal(hide('bob@example.org-m-l15@mail.example.co.uk'), '[Email]-[Email]');
});
test('a complete domain with @ behind it stays whole, as in logins through another computer', () => {
  for (const domain of ['db.example.com', 'example.co.uk', 'web01.dev.example.org', 'db-1.eu-west-1.shop.internal', 'myserver.postgres.database.azure.com', 'my-host.example-corp.lan', 'a.b.xn--p1ai', 'mail.\u043f\u0440\u0438\u043c\u0435\u0440.\u0440\u0444', 'db.shop.photos', 'db.net-ops.de', 'db.org-west.example.com'])
    for (const behind of ['@bastion', '@10.0.0.5', '@', '@gw.example.org', '@1.2.0']) assert.equal(findEmails(`ssh user@${domain}${behind} ok`)[0].text, `user@${domain}`, domain + behind);
  assert.equal(redact('ssh user@db.example.com@bastion', {}), 'ssh [email]@bastion');
  assert.equal(hide('ssh user@db.example.com@bastion, root@web01.example.com@10.0.0.5'), 'ssh [Email]@bastion, [Email]@[IP address]');
});
test('the letter of a line break in a C++ string with u8 in front belongs to no address', () => {
  compare((text) => findEmails(text).map((entry) => entry.text), { 'u8"abc\\tbob@x.com"': ['bob@x.com'], 'u8"hello\\nann@x.com"': ['ann@x.com'], 'L"abc\\tbob@x.com"': ['bob@x.com'] });
});
test('PII Scanner finds addresses at domains such as 2x.com and leaves the names of pictures', () => {
  assert.equal(hide('mail bob@2x.com and carol@3x.org'), 'mail [Email] and [Email]');
  for (const text of ['logo@2x.png', 'icon@3x.webp', 'photo@1.5x.jpg', 'brief@final.pdf']) assert.equal(hide(text), text);
});
test('a year behind a complete international number is no part of it', () => {
  compare((text) => findPhones(text).map((entry) => entry.text), {
    '+34 612 345 678 2024': ['+34 612 345 678'], '+33 6 12 34 56 78 2024': ['+33 6 12 34 56 78'], '0033 6 12 34 56 78 2024': ['0033 6 12 34 56 78'], '+33 6 12 34 56 78 75001 Paris': ['+33 6 12 34 56 78'],
    '+44 20 7946 0958 42': ['+44 20 7946 0958'], '+1 312 555 0147 7': ['+1 312 555 0147'],
    // Too long because of a slip: all of it is hidden.
    '+34 612 345 6789': ['+34 612 345 6789'], '+33 6 12 34 56 789': ['+33 6 12 34 56 789'], '+49 171 1234567': ['+49 171 1234567'],
  });
});
test('a hyphen between spaces ends a phone number', () => {
  compare((text) => redact(text), {
    'contact 011 1234-4196 - 912 366 177': 'contact [phone] - [phone]', '011 1234-8592 - 011 1234-7519': '[phone] - [phone]', '92163 03943 - 05': '[phone] - 05', '020 - 7946 0958': '[phone]',
  });
  compare(hide, {
    'contact 011 1234-4196 - 912 366 177': 'contact [Phone] - [Phone]', '2024-05-17 - 0033 6 67 22 01 81': '2024-05-17 - [Phone]', '404 3558 - 0033 6 67 22 01 81': '404 3558 - [Phone]', '92163 03943 - 05': '[Phone] - 05',
  });
});
test('PII Scanner: numbers in Austria and Budapest beside others, and Indian numbers with close groups', () => {
  compare(hide, { '0043 1 588926 928-465-6612': '[Phone] [Phone]', '06 1 002 6442 1987': '[Phone] 1987', '06-1-002-6442': '[Phone]', '$450,06 1 510 4083': '$450,[Phone]', '77027 77103': '[Phone]', '71234 71250': '71234 71250' });
});
test('PII Scanner takes no row of a hex dump for a phone number', () => {
  for (const text of ['00000000  00 11 22 33 44 55 66 77', '00000000  00 11 22 33 44 55 66 77\n00000010  00 01 02 03 04 05 06 07  08 09 10 11 12 13 14 15  |................|', '0000010: 00 11 22 33 44 55 66 77']) assert.equal(hide(text), text);
  // A customer number and two phone numbers
  assert.equal(hide('01234560  06 12 34 56 78 06 98 76 54 32'), '01234560  [Phone] [Phone]');
});
test('rows of a hexadecimal or octal dump hold no phone numbers and cards, customer numbers beside them do not hide any', () => {
  for (const text of ['00000000  00 11 22 33 44 55 66 77', '00000010  00 01 02 03 04 05 06 07  08 09 10 11 12 13 14 15  |................|', '00000020  31 32 33 34 35 36  |123456|\n00000026', '00000000  7f 45 4c 46 02 01 01 00  00 00 00 00 00 00 00 00  |.ELF............|',
    '00000010: 0300 3e00 0100 0000 5010 0000 0000 0000  ..>.....P.......', '00000030: 3031 3233 3435 3637 3839 3031 3233 3435  0123456789012345', '0000000 005 134 220 011 003 000 007 040', '0000020 0000 0000 0000 0000 0000 0001 0002 0003', ' 7f 45 4c 46 02 01 01 00 00 00 00 00 00 00 00 00\r\n']) {
    assert.deepEqual([redact(text, {}), findPhones(text), hide(text)], [text, [], text]);
  }
  for (const text of ['0123450 4111 1111 1111 1111 5500 0000 0000 0004', '01234560  06 12 34 56 78 06 98 76 54 32', '01234560  06 12 34 56 78  |Anna|', '01234560: 0171 1234567  Ann']) {
    assert.ok(!/\d/.test(redact(text, {}).slice(8)), text);
    assert.ok(!/\d/.test(hide(text).slice(8)), text);
  }
});
test('the other layouts of od and hexdump hold no phone numbers and cards either', () => {
  for (const text of ['0000000 042577 043114 000402 000001 000000 000000 000000 000000', '0000000 17791 17996   258     1     0     0     0     0\n0000020     3    62     1     0 22048     0     0     0', '0000040   -121      0      0      0 -31824      2      0      0',
    '0000000 177   E   L   F 002 001 001  \\0  \\0  \\0  \\0  \\0  \\0  \\0  \\0  \\0', '0004240       3   4   2   8   9   1   2   8   0   4   8   9   9   3   4', '0000000  042577  043114  000402  000001  000000  000000  000000  000000', '0000000   17791   17996   00258   00001   00000   00000   00000   00000',
    '0000000    457f    464c    0102    0001    0000    0000    0000    0000', ' 042577 043114 000402 000001 000000 000000 000000 000000', '0000000 127  69  76  70   2   1   1   0   0   0   0   0   0   0   0   0', '0000000 10623042577 00000200402 00000000000 00000000000', '0000020 003e0003 00000001 00005620 00000000',
    // The last row of a file, with the address at which it ends behind it
    '0014420 000006 000000 000003 000000 000000\n0014432', '0000020   a   b   1   2   3   4   5   6   7   8\n0000032', '0002700 015 014 067 005 076 135 037 044 067 130 013 016 056 034 063    \r\n000270f\r\n']) assert.deepEqual([redact(text, {}), findPhones(text), hide(text)], [text, [], text]);
  assert.equal(redact('0000020 030061 032463 033065 034067 026470 030460 030462 031463  >0171 1234567 ab<', {}), '0000020 030061 032463 033065 034067 026470 030460 030462 031463  >[phone] ab<');
  // Customer numbers with phone numbers and cards beside them
  for (const text of ['0123456 3125550147 4155550132 2125550188 6175550199', '0123440  4111  1111  1111  1111', '0123450  98  87  76  91', '0123440 0171 1234567\n0123456', '0123440 0171 1234 5678\n0123446', '0000020 1791 312 555 0147', '0123456 0171 1234567 030 123456', '0123440   0171   1234567', '0000020 4111111111111111 5500000000000004']) {
    assert.ok(!/\d/.test(redact(text, {}).split('\n')[0].slice(8).replace(/^1791 /, '')), text);
  }
  const lines = `${' '.repeat(2000)}x\n`.repeat(2000), start = processorTime();
  assert.equal(findPhones(lines).length, 0);
  assert.ok(processorTime() - start < 2500);
});
test('a short number in front of a phone number is no part of it and does not keep it readable', () => {
  const numbers = {
    'Room 12 - 206 555-0147': '206 555-0147', '1042 - 312 867-5309': '312 867-5309', 'id 1042 - 312 867-5309 - active': '312 867-5309', '12 - 1 312 867-5309': '1 312 867-5309', '1042 - 206 555 0147': '206 555 0147', '1042 312-867-5309': '312-867-5309', '1042 (312) 867-5309': '(312) 867-5309', 'Apt 3 312 867-5309': '312 867-5309',
    '54321 - 206 555-0982 - 100': '206 555-0982', '02115 - 312 867-5309': '312 867-5309', '7 - 612 345 678': '612 345 678', '7431 020 7742 0890': '020 7742 0890', '773 0171 0902531 - 872': '0171 0902531', '1 - 312 867-5309': '1 - 312 867-5309', '312 - 867 - 5309': '312 - 867 - 5309', '020 - 7946 0958': '020 - 7946 0958',
  };
  for (const [text, number] of Object.entries(numbers)) {
    if (!text.startsWith('Apt')) assert.deepEqual(findPhones(text).map((entry) => entry.text), [number], text);
    assert.equal(hide(text).match(/.*\[Phone\]/)?.[0].slice(-7), '[Phone]', text);
    assert.ok(!hide(text).includes(number.slice(-4)) && !redact(text, {}).includes(number.slice(-4)), text);
  }
  compare(hide, { 'Room 12 - 206 555-0147': 'Room 12 - [Phone]', 'Suite 400 - 312 867-5309': 'Suite 400 - [Phone]', 'Suite 400 312 867-5309': 'Suite [Phone]', '42 - 06 12 34 56 78 100': '42 - [Phone]', '2563 06 35 47 96 39 196': '2563 [Phone]', '688 592 509-3360': '[Phone]', '12 - 100 200 3000': '12 - 100 200 3000' });
});
test('a row that is a North American and a local number, or a short number and one with 0 in front, is hidden whole', () => {
  compare((text) => redact(text, {}), { '+1 408 968 9406-512 762 0171 4621191 paid': '[phone]-[phone] paid', '512 762 0171 4621191': '[phone]', '3512 762 0171 4621191': '3512 762 [phone]' });
  compare(hide, { '+1 408 968 9406-512 762 0171 4621191 paid': '[Phone]-[Phone] paid', '512 762 0171 4621191': '[Phone]' });
});
test('PII Scanner hides thirteen digits that are a number in the USA as it is dialled from abroad, unless a word says what they are', () => {
  // +1 234 567 8905 in Ohio, which has the check digit of an article number by chance
  compare(hide, { '0012345678905': '[Phone]', 'EAN 0012345678905': 'EAN 0012345678905', 'barcode: 0012345678905': 'barcode: 0012345678905' });
});
test('numbers side by side that earlier versions cut stay whole', () => {
  compare((text) => redact(text), {
    '96 123456': '[phone]', 'Tel 612 34567': 'Tel [phone]', 'Phone 500 12345': 'Phone [phone]', 'Li +86 138 1234 5678': 'Li [phone]', 'Tel: 917 123 8053 912 34 228': 'Tel: [card]',
    '0033 6 15 83 63 06-530-13-1676': '[phone]-[phone]', '+33 6 12 34 56 78 75001 Paris': '[phone] 75001 Paris',
  });
  compare(hide, {
    '4439 2402 9516 0589 72.9.6.229': '[Credit card] [IP address]', '2024-04-10-0171 5293855': '2024-04-10-[Phone]', '0427 0171 9296173': '0427 [Phone]', '06 11 73 39 97-53467': '[Phone]-53467', '0171 1349822-516-13-1749': '[Phone]-[SSN]',
    '91070281.1.192.242.97': '91070281.[IP address]', '160.151.31.134.4964113924': '[IP address].4964113924', '404.5658062335577742': '404.[Credit card]', 'frame 0049 0050 0051 0052': 'frame 0049 0050 0051 0052',
  });
});

test('AES in CBC and CTR mode says that it cannot check the key, and when the result is no text', async () => {
  const key = '000102030405060708090a0b0c0d0e0f', iv = '101112131415161718191a1b1c1d1e1f', input = 'Meet me\n\tat the park';
  for (const mode of ['CBC', 'CTR', 'GCM']) {
    const sealed = (await run('aes-cipher', { mode: `Encrypt ${mode}`, key, iv, input })).text, { text, note } = await run('aes-cipher', { mode: `Decrypt ${mode}`, key, input: sealed });
    assert.equal(text, input);
    if (mode === 'GCM') assert.equal(note, undefined);
    else assert.equal(note, `AES-${mode} cannot tell whether the key and IV are right. AES-GCM can.`);
    if (mode === 'CTR') assert.match((await run('aes-cipher', { mode: 'Decrypt CTR', key: key.replace('00', 'ff'), input: sealed })).note, /^This is not readable text, so the key or IV is probably wrong\./);
  }
  // With this key, the last byte of a wrong decryption looks right by chance.
  const sealed = (await run('aes-cipher', { mode: 'Encrypt CBC', key, iv, input })).text;
  let noted = 0, passed = 0;
  for (let i = 1; i < 1500; i++) await run('aes-cipher', { mode: 'Decrypt CBC', key: i.toString(16).padStart(32, '0'), input: sealed }).then(({ note }) => { passed++; noted += /probably wrong/.test(note); }, () => {});
  assert.ok(passed > 0 && noted === passed, `${noted} of ${passed}`);
});

test('Secret Scanner searches the readable parts of files that are no text', async () => {
  const key = 'AKIAIOSFODNN7EXAMPLE', bytes = (...parts) => new Uint8Array(Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part) : part))));
  const zeros = Buffer.alloc(40), token = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
  // SQLite stores the columns of a row without a sign between them.
  const database = bytes('SQLite format 3\0', zeros, `\x04\x01githubb${token}`, zeros), wide = bytes('MZ\0\0', zeros, Buffer.from(`key ${key} end`, 'utf16le'), zeros);
  assert.deepEqual(findSecretsInBinary(database).map(({ type }) => type), ['GitHub token']);
  const part = (value) => Buffer.from(value).toString('base64url'), jwt = (head, body) => `${part(JSON.stringify(head))}.${part(JSON.stringify(body))}.${part('0123456789abcdef0123456789abcdef')}`;
  for (const value of [jwt({ alg: 'HS256', typ: 'JWT' }, { sub: '1234567890', name: 'Ada Lovelace', email: 'ada@example.org', iat: 17e8, exp: 18e8, scope: 'read write admin' }), jwt({ alg: 'ES256', jwk: { kty: 'EC', x: 'q'.repeat(90) }, a: { b: 1 }, ab: { c: 1 } }, { sub: '1' })]) {
    const [found, ...rest] = findSecretsInBinary(bytes('SQLite format 3\0', zeros, `\x04\x01session${value}`, zeros));
    assert.deepEqual([found?.type, found?.end - found?.start, rest.length], ['JWT', value.length, 0]);
  }
  // Behind a column of any length, such as a SHA-256 hash or a picture in Base64.
  const mixed = 'aB3dE7kQ', session = jwt({ alg: 'HS256' }, { sub: '1' });
  for (const column of ['a3'.repeat(32), 'A3'.repeat(32), 'x'.repeat(200), mixed.repeat(400)]) for (const [value, type] of [[token, 'GitHub token'], [session, 'JWT'], [key, 'AWS access key ID']])
    assert.deepEqual(findSecretsInBinary(bytes('SQLite format 3\0', zeros, `\x04\x01ada${column}${value}`, zeros)).map((found) => found.type), [type], column.slice(0, 9) + type);
  // Random letters hold the first three or four by chance.
  assert.deepEqual(findSecretsInBinary(bytes('data\0', zeros, `${`${mixed}-_`.repeat(40)}${mixed}sk-${mixed.repeat(9)}-${mixed.repeat(9)}`, zeros)), []);
  assert.deepEqual(findSecretsInBinary(bytes('data\0', zeros, `sessioneyJ${'a'.repeat(300)}.${'b'.repeat(300)}`, zeros)), []);
  assert.deepEqual(findSecretsInBinary(bytes('\x7fELF\0\0', zeros, 'usage: tool --password=VALUE password=Zk7pqR2vX')), []);
  assert.deepEqual(findSecretsInBinary(bytes('data\0', zeros, 'DB_PASSWORD=Zk7!pqR2vX', zeros)).map(({ type }) => type), ['Password assignment']);
  // Long rows of letters: random ones hold the beginnings of tokens by chance, and nothing may stop or take minutes.
  let seed = 7;
  const letters = Array.from({ length: 6e6 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[(seed = (seed * 16807) % 2147483647) >> 25]).join('');
  const start = processorTime();
  for (const part of [letters, 'eyJ'.repeat(5e5), 'xghp_'.repeat(3e5), Buffer.from(letters.slice(0, 3e6), 'utf16le')]) assert.ok(findSecretsInBinary(bytes('data\0\0', part)).length <= 1);
  assert.ok(processorTime() - start < 8000);
  const { stats, table, note, text } = await run('secret-scanner', { mode: 'ZIP archive', files: [new File([await zip({ 'app.db': database, 'tool.exe': wide, 'pic.png': bytes(Buffer.from([137, 80, 78, 71]), zeros), 'inner.zip': 'PK' })], 'a.zip')] });
  assert.deepEqual(stats, { 'Files scanned': 0, Findings: 2, 'Partly scanned': 3, 'Not scanned': 1 });
  assert.deepEqual(table.rows.map((row) => row.slice(0, 2)), [['GitHub token', 'app.db'], ['AWS access key ID', 'tool.exe'], ['Partly scanned', 'app.db'], ['Partly scanned', 'tool.exe'], ['Partly scanned', 'pic.png'], ['Not scanned', 'inner.zip']]);
  assert.match(note, /^4 files were not scanned completely/);
  assert.equal(text, undefined);
});

test('Secret Scanner hides a token of several million letters whole', async () => {
  const input = `token xoxb-${'aB3d'.repeat(2e6)} end`;
  assert.deepEqual(findSecrets(input).map(({ start, end }) => [start, end]), [[6, input.length - 4]]);
  assert.equal((await run('secret-scanner', { mode: 'Text', input })).text, 'token [REDACTED Slack token] end');
});

test('Secret Scanner hides a JWT with long parts whole', async () => {
  const head = 'eyJhbGciOiJIUzI1NiJ9', part = (size) => 'aB3dE_7-'.repeat(size / 8);
  for (const token of [`${head}.${part(60000)}.${part(48)}`, `${head}${part(60000)}.${part(80)}.${part(48)}`, `${head}.${part(80)}.${part(60000)}`, `${head}.${part(2e7)}.${part(48)}`, `${head}.${part(8)}.${part(8)}`])
    assert.equal((await run('secret-scanner', { mode: 'Text', input: `t ${token} end` })).text, 't [REDACTED JWT] end');
  for (const text of [`${head}.${part(48)}`, `${head}.abc.${part(48)}`, `${head}.${part(48)}.abcdefg`, `eyJab.${part(48)}.${part(48)}`]) assert.deepEqual(findSecrets(text), []);
  // The beginning of a JWT that is none does not cover the token behind it.
  assert.deepEqual(findSecrets('eyJabcdefgh-ghp_abcdefghijklmnopqrstuvwxyz0123456789').map(({ type }) => type), ['GitHub token']);
  const start = processorTime();
  assert.deepEqual(findSecrets('eyJabcdefgh_'.repeat(3e5)), []);
  assert.ok(processorTime() - start < 5000);
});

test('the sample certificates stay valid, and the expiry report shows one that ended and one that ends soon', async (t) => {
  for (const day of ['2026-12-24', '2027-02-28', '2031-07-01', '2048-02-29']) {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(`${day}T23:30:00Z`) });
    assert.ok((await run('cert-inspector')).stats['Days left'] > 600);
    assert.ok((await run('cert-chain-sorter')).table.rows[0][4] > 600);
    const { stats, table } = await run('cert-expiry-report');
    assert.deepEqual(stats, { Certificates: 3, Expired: 1, 'Not yet valid': 0, 'Expiring within 30 days': 1 });
    assert.deepEqual(table.rows.map((row) => [row[0].split(',')[0], row[3]]), [['CN=expired.local', 'Expired'], ['CN=renewal.local', 'Expiring soon'], ['CN=example.local', 'Valid']]);
    t.mock.timers.reset();
  }
  const sample = new X509Certificate(tools['cert-inspector'].fields[0].value);
  assert.ok(sample.verify(sample.publicKey));
  for (const pem of tools['cert-expiry-report'].fields[0].value.match(/-----BEGIN[\s\S]+?-----END.*?-----/g)) assert.match(new X509Certificate(pem).subjectAltName, /^DNS:\w+\.local, IP Address:192\.168\.1\.20$/);
});

test('Metadata Scrubber opens a PDF with restrictions and asks for the password of a locked one', async () => {
  const { PDFDocument } = await import('pdf-lib'), plain = await samples['paper.pdf']();
  // Only the entry in the trailer: nothing is encrypted, but pdf-lib refuses the file as it does others.
  const document = await PDFDocument.load(plain, { updateMetadata: false });
  document.context.trailerInfo.Encrypt = document.context.register(document.context.obj({ Filter: 'Standard', V: 1, R: 2, P: -44 }));
  const restricted = await document.save({ useObjectStreams: false });
  await assert.rejects(cleanPdf(restricted), /protected with a password/);
  const { bytes, removed } = await cleanPdf(restricted, () => PDFDocument.load(plain, { updateMetadata: false }));
  assert.ok(!(await readPdf(bytes)).text.includes('Zq'));
  assert.equal(removed[0], 'restrictions on editing and printing');
  await assert.rejects(cleanPdf(restricted, async () => { throw Object.assign(new Error('needs a password'), { password: true }); }), /^Error: The PDF is protected with a password\. Remove the password first/);
  await assert.rejects(cleanPdf(restricted, async () => { throw new Error('protected with a certificate'); }), /certificate/);
});
