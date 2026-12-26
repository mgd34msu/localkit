import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { tools } from '../../src/tools/security.js';
import { jpegOf, partsWith, samples, unzip, zip } from '../verification/metadata-samples.mjs';
import { readPdf } from '../verification/pdf-read.mjs';
import { phoneShapes } from '../verification/scanner-corpus.mjs';
import { logLines, marked, noSecrets, notPersonal, pemBlock, personalData, phoneRows, secrets } from '../verification/scanner-samples.mjs';
import { assertEven, processorTime } from './processor-time.mjs';

const run = (id, values) => tools[id].run({ files: [], ...values }, { progress() {} });
const textOf = async (id, values) => (await run(id, values)).text;
// The tool returns only a text when it has nothing to say about it.
const redacted = async (input, options) => {
  const { tools: texts } = await import('../../src/tools/text.js'), result = await texts['text-redactor'].run({ input, names: '', emails: true, phones: true, cards: true, ...options });
  return result.text ?? result;
};

test('LK-234 A1Z26 joins the numbers of a word with hyphens and reads its own output', async () => {
  const encode = (input) => textOf('a1z26-codec', { input, mode: 'Letters to Numbers' });
  const decode = (input) => textOf('a1z26-codec', { input, mode: 'Numbers to Letters' });
  assert.equal(await encode('Hello World'), '8-5-12-12-15 23-15-18-12-4');
  assert.notEqual(await encode('AAA'), await encode('AK'));
  for (const text of ['Hello World', 'AAA', 'AK', 'KA', 'I am', 'A B', 'x - y', 'Hello, World!', 'well-known a-b', 'one\ntwo three']) {
    assert.equal(await decode(await encode(text)), text.toUpperCase());
  }
  for (const text of ['8 5 12 12 15', '8,5,12, 12,15', '8-5-12-12-15']) assert.equal(await decode(text), 'HELLO');
  assert.equal(await decode('8 5 / 23 15'), 'HE WO');
  for (const text of ['27', '8-27', '0', '8-5-x', '85121215']) await assert.rejects(async () => decode(text), /is not a number from 1 to 26/);
  assert.match((await run('a1z26-codec', { input: 'Route 66', mode: 'Letters to Numbers' })).note, /digits/);
});

test('LK-235 XOR and RC4 decrypt what they encrypt', async () => {
  for (const [id, hex] of [['xor-cipher', '230015070a554b3d363944'], ['rc4-cipher', undefined]]) {
    const locked = await textOf(id, { input: 'Hello, XOR!', mode: 'Encrypt', key: 'key' });
    if (hex) assert.equal(locked, hex);
    assert.equal(await textOf(id, { input: locked, mode: 'Decrypt', key: 'key' }), 'Hello, XOR!');
  }
  // Published test vector for RC4.
  assert.equal(await textOf('rc4-cipher', { input: 'Plaintext', mode: 'Encrypt', key: 'Key' }), 'bbf316e8d940af0ad3');
});

test('LK-236 LK-928 hashes match published values', async () => {
  const hash = (algorithm, input, seed = 0) => textOf('legacy-hashes', { algorithm, input, seed });
  const fox = 'The quick brown fox jumps over the lazy dog';
  for (const [algorithm, values] of Object.entries({
    'Jenkins one-at-a-time': { a: 'ca2e9442', [fox]: '519e91f5', '': '00000000' },
    // From the test list of the FNV authors.
    'FNV-1 32-bit': { '': '811c9dc5', a: '050c5d7e', foobar: '31f0b262' },
    'FNV-1a 32-bit': { '': '811c9dc5', a: 'e40c292c', foobar: 'bf9cf968' },
    'FNV-1 64-bit': { '': 'cbf29ce484222325', a: 'af63bd4c8601b7be', foobar: '340d8765a4dda9c2' },
    'FNV-1a 64-bit': { '': 'cbf29ce484222325', a: 'af63dc4c8601ec8c', foobar: '85944171f73967e8' },
    'MurmurHash3 x86 32-bit': { '': '00000000', [fox]: '2e4ff723' },
  })) for (const [input, value] of Object.entries(values)) assert.equal(await hash(algorithm, input), value, `${algorithm} of "${input}"`);
  const offered = tools['legacy-hashes'].fields.find((field) => field.id === 'algorithm').options;
  assert.ok(offered.includes('FNV-1 64-bit'));
});

const key24 = '000102030405060708090a0b0c0d0e0f1011121314151617';
test('LK-649 AES key wrap gives the values of RFC 3394', async () => {
  const kek = '000102030405060708090a0b0c0d0e0f1011121314151617 18191a1b1c1d1e1f'.replace(' ', ''), data = '00112233445566778899aabbccddeeff000102030405060708090a0b0c0d0e0f';
  for (const [bits, size, wrapped] of [
    [128, 16, '1fa68b0a8112b447aef34bd8fb5a7b829d3e862371d2cfe5'],
    [192, 16, '96778b25ae6ca435f92b5b97c050aed2468ab8a17ad84e5d'],
    [256, 16, '64e8c3f9ce0f5ba263e9777905818a2a93c8191e7d6e8ae7'],
    [192, 24, '031d33264e15d33268f24ec260743edce1c6c7ddee725a936ba814915c6762d2'],
    [256, 24, 'a8f9bc1612c68b3ff6e6f4fbe30e71e4769c8b80a32cb8958cd5d17d6b254da1'],
    [256, 32, '28c9f404c4b810f4cbccb35cfb87f8263f5786e2d80ed326cbc7f0e71a99f43bfb988b9b7a02dd21'],
  ]) {
    const key = kek.slice(0, bits / 4), input = size === 24 ? '00112233445566778899aabbccddeeff0001020304050607' : data.slice(0, size * 2);
    assert.equal(await textOf('aes-cipher', { mode: 'Wrap key', key, input }), wrapped);
    assert.equal(await textOf('aes-cipher', { mode: 'Unwrap key', key, input: wrapped }), input);
  }
  await assert.rejects(run('aes-cipher', { mode: 'Unwrap key', key: key24, input: '1fa68b0a8112b447aef34bd8fb5a7b829d3e862371d2cfe5' }), /Wrong key/);
});

test('an AES key in hex may have blanks, colons or 0x between its bytes', async () => {
  const pairs = '00112233445566778899aabbccddeeff'.match(/../g), values = { mode: 'Encrypt CBC', iv: '000102030405060708090a0b0c0d0e0f', input: 'hi' };
  // openssl enc -aes-128-cbc -K 00112233445566778899aabbccddeeff -iv 000102030405060708090a0b0c0d0e0f -base64
  for (const key of ['', ' ', ':', '-', ', 0x', '\\x'].map((between) => `${{ ', 0x': '0x', '\\x': '\\x' }[between] ?? ''}${pairs.join(between)}`)) assert.match(await textOf('aes-cipher', { ...values, key }), /Key bits: 128\n\nRtbZ3BztgKzjT\+mIVIdCNg==$/, key);
  assert.match(await textOf('aes-cipher', { ...values, key: Buffer.from(pairs.join(''), 'hex').toString('base64') }), /RtbZ3BztgKzjT\+mIVIdCNg==$/);
  await assert.rejects(run('aes-cipher', { ...values, key: pairs.slice(1).join(' ') }), /Key is 15 bytes; AES needs 16, 24, or 32 bytes/);
  // Eleven bytes with dashes, and 22 bytes without the last digit, have the length of a key in Base64. They were used as such without a word.
  for (const between of [' ', ':', '-', ', ', ';', '|', '\n']) await assert.rejects(run('aes-cipher', { ...values, key: pairs.slice(0, 11).join(between) }), /Key is 11 bytes; AES needs 16, 24, or 32 bytes/, between);
  for (const key of [[...pairs, ...pairs].slice(0, 22).join(' ').slice(0, -1), pairs.join('-').slice(0, -1), `0x${pairs.join('').slice(0, -1)}`]) await assert.rejects(run('aes-cipher', { ...values, key }), /The key is not complete hexadecimal text/, key);
  // Unpadded Base64 of zeros has hex digits only.
  assert.match(await textOf('aes-cipher', { ...values, key: 'A'.repeat(22) }), /Key bits: 128\n/);
  assert.match(await textOf('aes-cipher', { ...values, key: Buffer.from(Array(32).fill(251)).toString('base64url') }), /Key bits: 256\n/);
  await assert.rejects(run('aes-cipher', { ...values, key: 'a key?!' }), /neither valid hex nor valid base64/);
});

test('LK-648 AES with keys of 16, 24 and 32 bytes gives the same data as Node', async () => {
  for (const key of [key24.slice(0, 32), key24, key24 + key24.slice(0, 16)]) for (const mode of ['CBC', 'CTR', 'GCM']) {
    const iv = (mode === 'GCM' ? 'a1'.repeat(12) : 'a1'.repeat(16)), input = 'Meet me at the park, Zoë';
    const name = `aes-${key.length * 4}-${mode.toLowerCase()}`;
    const output = await textOf('aes-cipher', { mode: 'Encrypt ' + mode, key, iv, input });
    const bytes = Buffer.from(output.split('\n\n')[1], 'base64');
    const cipher = createCipheriv(name, Buffer.from(key, 'hex'), Buffer.from(iv, 'hex'));
    const expected = Buffer.concat([cipher.update(input), cipher.final(), ...(mode === 'GCM' ? [cipher.getAuthTag()] : [])]);
    assert.deepEqual(bytes, expected, name);
    const decipher = createDecipheriv(name, Buffer.from(key, 'hex'), Buffer.from(iv, 'hex'));
    if (mode === 'GCM') decipher.setAuthTag(bytes.subarray(-16));
    assert.equal(decipher.update(mode === 'GCM' ? bytes.subarray(0, -16) : bytes, undefined, 'utf8') + decipher.final('utf8'), input);
    assert.equal(await textOf('aes-cipher', { mode: 'Decrypt ' + mode, key, input: output }), input);
  }
});

test('LK-929 AES decrypts text with empty lines around it and names a wrong key', async () => {
  for (const mode of ['CBC', 'GCM', 'CTR']) {
    const output = await textOf('aes-cipher', { mode: 'Encrypt ' + mode, key: key24, input: 'abc' });
    for (const input of [output, output + '\n', output + '\n\n', '\n\n' + output + '\n \n\n', output.replaceAll('\n', '\r\n') + '\r\n\r\n', output.replace('\n\n', '\n')]) {
      assert.equal(await textOf('aes-cipher', { mode: 'Decrypt ' + mode, key: key24, input }), 'abc');
    }
    // CBC has no check of its own: with one IV in 256 the last byte looks right with a wrong key as well. This IV is none of them.
    const sealed = mode === 'CBC' ? await textOf('aes-cipher', { mode: 'Encrypt CBC', key: key24, iv: '101112131415161718191a1b1c1d1e1f', input: 'abc' }) : output;
    if (mode !== 'CTR') await assert.rejects(run('aes-cipher', { mode: 'Decrypt ' + mode, key: key24.replace('00', 'ff'), input: sealed }), /Wrong key or IV, or the data was changed/);
  }
  assert.equal(tools['aes-cipher'].fields.find((field) => field.id === 'key').value, '');
  await assert.rejects(run('aes-cipher', { mode: 'Encrypt GCM', key: '', input: 'abc' }), /Enter a key/);
});

// Made by version 1.1.0 from 'wallet pin 9274 blue', 3 of 5.
const oldShares = [
  'AVgyhTCfxfCLUPDC2xa1K9FqwyOs',
  'AhpWBHUw_7RPW_J0ch9s0xNWAEFU',
  'AzUF7SnKTmS0YmyWkDvuzOJerxed',
  'BGFxGuAFiLF5EIWG3eGUpFGaCEfF',
  'BU4i87z_OWGCKRtkP8UWu6CSpxEM',
];
const combine = (...shares) => run('shamir-secret-sharing', { mode: 'Combine shares', shareInput: shares.join('\n') });
const split = async (values) => (await textOf('shamir-secret-sharing', { mode: 'Split secret', secret: 'wallet pin 9274 blue', shares: 5, threshold: 3, ...values })).split('\n');
test('LK-647 Shamir shares say how many are needed and notice wrong ones', async () => {
  const shares = await split(), others = await split();
  for (const chosen of [[0, 1, 2], [4, 1, 3], [0, 1, 2, 3, 4]]) {
    const result = await combine(...chosen.map((i) => shares[i]));
    assert.equal(result.text, 'wallet pin 9274 blue');
    assert.equal(result.note, undefined);
  }
  await assert.rejects(combine(shares[0], shares[1]), /needs 3 different shares\. You entered 2/);
  await assert.rejects(combine(shares[0], shares[0], shares[1]), /You entered 2/);
  await assert.rejects(combine(shares[0], shares[1], others[2]), /line 3 is from another secret/);
  await assert.rejects(combine(shares[0], shares[1], others[1]), /line 3 is from another secret/);
  for (let i = 0; i < shares[1].length; i++) {
    const typo = shares[1].slice(0, i) + (shares[1][i] === 'A' ? 'B' : 'A') + shares[1].slice(i + 1);
    await assert.rejects(combine(shares[0], typo, shares[2]), /Line 2 is not a complete share|another secret/, `character ${i}`);
  }
  assert.equal((await combine(...(await split({ secret: 'Zoë 🔒', shares: 255, threshold: 255 })))).text, 'Zoë 🔒');
});
test('LK-647 shares made by version 1.1.0 still combine, with a warning', async () => {
  for (const chosen of [[0, 1, 2], [4, 2, 1], [0, 1, 2, 3, 4]]) {
    const result = await combine(...chosen.map((i) => oldShares[i]));
    assert.equal(result.text, 'wallet pin 9274 blue');
    assert.match(result.note, /cannot tell/);
  }
  await assert.rejects(combine(oldShares[0], oldShares[1]), /do not give the secret/);
});

test('OpenPGP Tool says that the passphrase may be wrong', async () => {
  const input = await textOf('openpgp-tool', { mode: 'Encrypt', input: 'note', passphrase: 'pp' });
  assert.equal(await textOf('openpgp-tool', { mode: 'Decrypt', input, passphrase: 'pp' }), 'note');
  await assert.rejects(run('openpgp-tool', { mode: 'Decrypt', input, passphrase: 'bad' }), /Wrong passphrase, or the message was changed/);
});

const cpu = (work) => { const start = processorTime(), result = work(); return [result, processorTime() - start]; };
const scan = (input) => run('pii-scanner', { input, redact: true });
test('LK-231 LK-232 PII Scanner finds every listed value and hides all of it', async () => {
  assert.ok(personalData.length >= 40 && notPersonal.length >= 40);
  for (const [type, sample] of personalData) {
    const { value, text } = marked(sample), result = await scan(text);
    assert.equal(result.stats[type], 1, `${type} in "${text}": ${result.text}`);
    assert.equal(result.stats.Matches, 1, text);
    assert.equal(result.text.replace(/\[[A-Z]+\]/, value), text);
    const open = await run('pii-scanner', { input: text, redact: false });
    assert.deepEqual([open.text, open.table.rows], [text, [[type, value, text.indexOf(value)]]]);
  }
});
test('LK-231 LK-232 phone numbers side by side are not taken for a card, and cards next to them are found', async () => {
  const { tools: texts } = await import('../../src/tools/text.js');
  const redactor = redacted;
  for (const row of phoneRows) {
    const { stats, text } = await scan(row);
    assert.match(text, /^\[PHONE\](?: \[PHONE\])+$/, row);
    assert.equal(stats['Credit card'], undefined);
    assert.equal(await redactor(row), text.toLowerCase());
  }
  // Two and three numbers in a row, written in four ways. 1.1.0 and the first version of this fix left digits of about a third of them.
  let state = 11;
  const digits = (count) => Array.from({ length: count }, () => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >>> 8) % 10; }).join('');
  const area = () => 2 + digits(1) % 8 + digits(2);
  for (const make of [() => `${area()}-${area()}-${digits(4)}`, () => `${area()} ${area()} ${digits(4)}`, () => `(${area()}) ${area()}-${digits(4)}`, () => `030 ${area()}${digits(5)}`]) {
    for (let i = 0; i < 300; i++) {
      const row = Array.from({ length: 2 + i % 2 }, make).join(' '), { text } = await scan(row);
      assert.doesNotMatch(text, /\d|CARD/, row);
    }
  }
  const cards = {
    '4111 1111 1111 1111 312-555-0147': '[CARD] [PHONE]', '312-555-0147 4111 1111 1111 1111': '[PHONE] [CARD]', '312 555 0147 3782 822463 10005': '[PHONE] [CARD]',
    '4111 1111 11111111 12/27': '[CARD] 12/27', '41111 11111 111111 123': '[CARD] 123', '4111 111 111 111 111 12/27': '[CARD] 12/27', '41 11 11 11 11 11 11 11 12/27': '[CARD] 12/27',
  };
  for (const [input, wanted] of Object.entries(cards)) assert.equal((await scan(input)).text, wanted);
  assert.equal(await redactor('Ada (+1 (312) 555-0147)'), 'Ada ([phone])');
  assert.equal(await texts['extract-phone-numbers'].run({ input: 'Ada (+1 (312) 555-0147), Bob (+49 (0)89 123456, home)' }), '+1 (312) 555-0147\n+49 (0)89 123456');
});
test('LK-231 LK-232 phone numbers of many countries are hidden next to house numbers, postcodes and dates, and cards of 18 digits', async () => {
  const { tools: texts } = await import('../../src/tools/text.js');
  const redactor = redacted;
  let state = 77;
  const digit = (count) => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >>> 8) % count; };
  const fill = (shape) => shape.replace(/#/g, () => digit(10)).replace(/N/g, () => 2 + digit(8));
  // 1.1.0 found none of these, the first version of this fix missed all of the numbers with a hyphen and spaces.
  const shapes = ['0170-N## ## ##', '070-N## ## ##', '08-N## ### ##', '0561-N## ###', '020 7### ####', '0170-N######', '06-N#######', '090-N###-####', '8 (9##) N##-##-##', '8 9## N##-##-##'];
  const places = [(phone) => phone, (phone) => `Hauptstr. 5 ${phone}`, (phone) => `17 ${phone}`, (phone) => `${phone} 17`, (phone) => `${phone} 12345 Berlin`, (phone) => `2024-05-01 ${phone}`, (phone) => `${phone}; ${phone}`];
  for (const shape of shapes) for (const place of places) for (let i = 0; i < 20; i++) {
    // The short number next to it may be hidden as well, nothing else.
    const text = place(fill(shape)), without = (value) => value.replace(/(?:5|17) (?=\[PHONE\])|(?<=\[PHONE\]) 17$/g, '');
    assert.equal(without((await scan(text)).text), without(place('[PHONE]')), text);
  }
  const check = (digits) => [...digits].reverse().reduce((sum, value, i) => sum + (i % 2 ? value * 2 - (value > 4 ? 9 : 0) : Number(value)), 0) % 10;
  for (const gap of [' ', '-']) for (let i = 0; i < 200; i++) {
    const start = fill('6759############'), card = Array.from({ length: 10 }, (_, last) => `${start}9${last}`).find((digits) => !check(digits));
    const text = `Card ${card.match(/.{1,4}/g).join(gap)}`;
    assert.equal((await scan(text)).text, 'Card [CARD]', text);
    assert.equal(await redactor(text), 'Card [card]', text);
  }
  assert.equal(await redactor('020 7305 8813 12345 Berlin'), '[phone] 12345 Berlin');
  assert.equal((await scan('(312) 404-4123 4111 1111 1111 1111')).text, '[PHONE] [CARD]');
});
test('LK-231 LK-232 PII Scanner leaves other numbers and ordinary logs alone', async () => {
  for (const input of notPersonal) { const { stats, text } = await scan(input); assert.deepEqual([stats.Matches, text], [0, input]); }
  const input = logLines(20000).join('\n'), result = await scan(input);
  assert.deepEqual(result.table?.rows, undefined);
  assert.equal(result.text, input);
});
test('LK-231 LK-232 PII Scanner leaves tables of numbers alone, and finds lists of phone numbers', async () => {
  let state = 5;
  const random = (from, to) => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return from + (state >>> 8) % (to - from); };
  const table = (columns, from, to) => Array.from({ length: 100 }, () => Array.from({ length: columns }, () => random(from, to)).join(' ')).join('\n');
  for (const [columns, from, to] of [[3, 1000, 10000], [6, 10, 100], [4, 100, 1000], [3, 100, 1000], [4, 10, 100], [5, 0, 1000], [2, 10000, 100000], [6, 0, 20000]]) {
    const { stats } = await scan(table(columns, from, to));
    assert.ok(stats.Matches < 4, `${columns} numbers from ${from} to ${to}: ${stats.Matches}`);
  }
  const lines = Array.from({ length: 40 }, (_, i) => `${String(random(10, 2000)).padStart(6)} ${String(random(100, 9000)).padStart(6)} ${String(random(4000, 99999)).padStart(6)} src/part${i}.js`).join('\n');
  assert.equal((await scan(lines)).stats.Matches, 0);
  for (const make of [() => `6${random(10, 100)} ${random(100, 1000)} ${random(100, 1000)}`, () => `6${random(10, 100)} ${random(10, 100)} ${random(10, 100)} ${random(10, 100)}`, () => `9${random(1000, 10000)} ${random(10000, 100000)}`]) {
    const { stats } = await scan(Array.from({ length: 100 }, (_, i) => `${i % 2 ? 'Ada ' : ''}${make()}`).join('\n'));
    assert.ok(stats.Phone > 95, make());
  }
});
test('LK-232 PII Scanner finds phone numbers of many countries in tables, whatever stands in the other columns', async () => {
  let state = 19;
  const digit = (count) => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >>> 8) % count; };
  const fill = (shape) => shape.replace(/#/g, () => digit(10)).replace(/N/g, () => 2 + digit(8));
  const tables = [
    (phone, i) => `${101 + i}\t${phone}`, (phone) => `${phone}\t${fill('N####')}`, (phone, i) => `${i + 1}\t${phone}\t${fill('N####')}\t${fill('##')}`, (phone, i) => `${101 + i}\tAda Lovelace\t${phone}\t${fill('N###')}`,
    (phone, i) => `${i + 1}  ${phone}  ${fill('N####')}`, (phone, i) => `${i + 1}    ${phone}     ${fill('N##')}`, (phone, i) => `${i + 1};${phone};${fill('N####')}`, (phone, i) => `| ${i + 1} | ${phone} | ${fill('N####')} |`,
  ];
  for (const [land, shapes] of Object.entries(phoneShapes)) for (const shape of shapes) for (const [at, table] of tables.entries()) for (const heading of ['', 'ID\tPhone\tCode\n']) {
    const text = heading + Array.from({ length: 6 }, (_, i) => table('#', i)).join('\n'), filled = text.replace(/#/g, () => fill(shape));
    assert.equal((await scan(filled)).text, text.replace(/#/g, '[PHONE]'), `${land} ${shape}, table ${at}`);
  }
  for (const row of ['101 312 555 0147 60601', '5000 312 555 0147 60601']) assert.equal((await scan(row)).text, row.replace('312 555 0147', '[PHONE]'));
});
test('LK-231 PII Scanner finds every card with the right check digit, also with round groups and in tables', async () => {
  let state = 23;
  const digit = (count) => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >>> 8) % count; };
  const check = (digits) => [...digits].reverse().reduce((sum, value, i) => sum + (i % 2 ? value * 2 - (value > 4 ? 9 : 0) : Number(value)), 0) % 10;
  const places = [(card) => card, (card) => `Card ${card}`, (card) => `101\t${card}\t60601`, (card) => `1024 2048 4096 8192\n${card}\n1024 2048 4096 8192`, (card) => `Size ${card}`, (card) => `${card} 12/27`, (card) => `Total\t${card}`];
  for (const step of [10, 16, 64, 100, 1]) for (let found = 0; found < 60;) {
    const groups = Array.from({ length: 4 }, (_, i) => i ? digit(Math.ceil(10000 / step)) * step : Math.ceil((4000 + digit(1900)) / step) * step).map((group) => String(group).padStart(4, '0'));
    if (check(groups.join(''))) continue;
    found++;
    for (const place of places) { const text = place(groups.join(found % 2 ? ' ' : '-')); assert.equal((await scan(text)).text, place('[CARD]'), text); }
  }
});
test('LK-231 PII Scanner finds cards of 13 to 19 digits in every layout, whatever stands around them', async () => {
  const { findPersonalData } = await import('../../src/shared/personal-data.js');
  let state = 41;
  const digit = (count) => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >>> 8) % count; };
  const fill = (shape) => shape.replace(/#/g, () => digit(10)).replace(/N/g, () => 2 + digit(8));
  const check = (digits) => [...digits].reverse().reduce((sum, value, i) => sum + (i % 2 ? value * 2 - (value > 4 ? 9 : 0) : Number(value)), 0) % 10;
  const kinds = { 4: ['4-4-4-4', '4-4-4-1', '4-3-3-3'], 36: ['4-4-4-2', '4-6-4'], 37: ['4-4-4-3', '4-6-5'], 5018: ['4-4-5', '4-4-4-2'], 6304: ['4-4-4-1', '4-4-4-4-1', '4-4-4-5'], 6759: ['4-4-4-4-2'], 62: ['4-4-4-4-3', '6-13'] };
  const places = [
    '#', 'Total #', 'size #', '1024 2048 4096 8192\n#\n256 512 1024 2048', '4832 407 397 720\n#\n5018 8709 8025 4\n4984 322 079 584', 'N###  #  N###', '19##  #  N##.##', '1 # N##', 'N### # N#', '#, exp 03/28', '$N##,#,N##.##', 'ID\tCard\n7\t#\tN##', '0171 1234567 #', '# N##-N##-####',
  ].map((place) => place.split(/(?<![#N])#(?![#N])/));
  for (const [first, layouts] of Object.entries(kinds)) for (const layout of layouts) for (const gap of [' ', '-']) for (let i = 0; i < 60; i++) {
    const sizes = layout.split('-').map(Number), length = sizes.reduce((sum, size) => sum + size);
    let digits, at = 0;
    do digits = fill(first.padEnd(length, '#')); while (check(digits));
    // Every third card has round numbers in its groups.
    let groups = sizes.map((size) => digits.slice(at, at += size));
    if (i % 3 === 0) { const round = groups.map((group, n) => n && group.length > 1 ? group.slice(0, -1) + '0' : group); if (!check(round.join(''))) groups = round; }
    const card = groups.join(gap), [before, after] = places[i % places.length].map(fill), text = before + card + after;
    const hidden = findPersonalData(text).some(({ start, end }) => start <= before.length && end >= before.length + card.length);
    assert.ok(hidden, text);
  }
});
test('LK-232 a phone number keeps its country code, and an amount in the next cell takes nothing from it', async () => {
  const { tools: texts } = await import('../../src/tools/text.js');
  const { tools: security } = await import('../../src/tools/security.js');
  const extract = (input) => texts['extract-phone-numbers'].run({ input }), redactor = redacted;
  const abroad = ['+49 151 6468 3312', '+49 171 1234 5678', '+49 (0)160 9876 5432', '+20 150 4595 3676', '+44 131 4960 1234', '+61 131 1234 5679', '+86 139 1234 5678', '0049 151 1234 5678', '0086 138 1234 5678', '+90 0 532 410 14 81'];
  assert.equal(await extract(abroad.map((phone) => `Ada ${phone}`).join('\n')), abroad.join('\n'));
  for (const phone of abroad) {
    assert.equal(await redactor(`Ada ${phone}, Bob`), 'Ada [phone], Bob');
    assert.equal((await security['pii-scanner'].run({ input: `Ada ${phone}, Bob`, redact: true }, { progress() {} })).text, 'Ada [PHONE], Bob');
  }
  assert.equal(await extract('+44 20 7807 2257 0 532 410 14 81\nLi 138 0013 8000 12345'), '+44 20 7807 2257\n0 532 410 14 81\n138 0013 8000');
  assert.equal(await extract('Ada,$450,312-555-0147\nBob,$1,200,415.555.0132\nEve,€45,612 34 56 78\n06 84 71 96 20,159.23\nZoe,0532 279 99 51,714.10\n0171 1234567 20,159.23\nLi,$47,8 916 129-20-17\nMia,€22,079 346 14 95'), '312-555-0147\n415.555.0132\n612 34 56 78\n06 84 71 96 20\n0532 279 99 51\n0171 1234567\n8 916 129-20-17\n079 346 14 95');
  for (const amounts of ['$1,234,567.89', '$450,312', '$1,500-2,000', '12 345 678,159.23', '05 12 30 45,159.23', '1,234.50 20,159.23']) assert.equal((await extract(amounts)).note, 'No phone numbers were found.', amounts);
});
test('LK-232 an international number ends in front of a year or another number of four digits', async () => {
  const { tools: texts } = await import('../../src/tools/text.js');
  const extract = (input) => texts['extract-phone-numbers'].run({ input });
  const phones = ['+971 52 197 1931', '+971 50 123 4567', '+20 100 138 2222', '+49 151 6468 3312', '+44 131 4960 1234', '+1 312 555 0147', '+55 11 91234 5678', '+39 333 123 4567', '+81 90 1234 5678', '+62 812 3456 7890', '+86 138 1234 5678', '0049 151 6468 3312'];
  for (const phone of phones) for (const place of ['#', 'Ada # 2024', '# 5555', '#, 2024']) {
    assert.equal(await extract(place.replace('#', phone)), phone, place.replace('#', phone));
    assert.equal((await scan(place.replace('#', phone))).text, place.replace('#', '[PHONE]'), place.replace('#', phone));
  }
  // A complete number also ends at a hyphen. A short extension belongs to it.
  for (const [text, phone] of [['0043 1 638812-97648380', '0043 1 638812'], ['+49 171 0659669-41.71', '+49 171 0659669'], ['0033 6 15 83 63 06-200', '0033 6 15 83 63 06'], ['+49 30 123456-78', '+49 30 123456-78']]) {
    assert.equal(await extract(text), phone, text);
    assert.equal(await texts['text-redactor'].run({ input: text, names: '', emails: true, phones: true, cards: false }), text.replace(phone, '[phone]'), text);
  }
  // So does a version behind a complete number belong to nothing in front of it.
  for (const [text, phone] of [['+49 155 7537 3987 5.0.22', '+49 155 7537 3987'], ['+44 20 3818 9366 3.12.3', '+44 20 3818 9366'], ['+33 6 12 34 56 78 1.2.3', '+33 6 12 34 56 78'], ['+971 50 123 4567 1.2.3', '+971 50 123 4567'], ['0049 151 1234 5678 5.0.22', '0049 151 1234 5678'], ['+49 155 7537 3987 10.0.19041', '+49 155 7537 3987'], ['+43 1 23.45.67', '+43 1 23.45.67'], ['+49 30 12.34.56', '+49 30 12.34.56'], ['+49 155.7537.3987', '+49 155.7537.3987']]) {
    assert.equal(await extract(text), phone, text);
    assert.equal((await scan(text)).text, text.replace(phone, '[PHONE]'), text);
  }
  // Two numbers in a row stay two.
  for (const two of [['+49 30 123456', '0171 1234567'], ['+43 1 234567', '0664 1234567'], ['+43 1 234567', '(312) 555-0147'], ['0043 1 234567', '(312) 555-0147'], ['+47 22 12 34 56', '22 12 34 57'], ['+44 20 7807 2257', '0 532 410 14 81'], ['+1 312 555 0147', '415 555 0132'], ['+49 5021 123', '0171 1234567'], ['174 5885', '0165 9286014']]) assert.equal(await extract(two.join(' ')), two.join('\n'));
});
test('LK-232 a card or phone number next to an address or social security number never takes a part of it', async () => {
  const texts = {
    '93.184.216.213 200 5120\n93.184.216.34 200 5120': '[IP] 200 5120\n[IP] 200 5120', '4439 2402 9516 0589 72.9.6.229': '[CARD] [IP]', '0043 1 864732 73.107.217.154': '[PHONE] [IP]', '12/27/81.20.112.90': '12/27/[IP]',
    '6304 6567 3409 9368 4.12.13.14': '[CARD] [IP]', '01.44.56.00.00': '[PHONE]', '415.555.0132 200 5120': '[PHONE] 200 5120', '5518812052-583-18-1991': '[CARD]', '612 345 67 89.1.2.3': '612 345 67 [IP]',
  };
  for (const [text, wanted] of Object.entries(texts)) assert.equal((await scan(text)).text, wanted, text);
  // A Belgian account number that is right together with the first digits of a card: all of it is hidden.
  assert.equal((await scan('BE33 4934 8530 7984 9894')).text, '[IBAN]');
});
test('LK-232 PII Scanner reads numbers with 00 in front by the code of the country and leaves what stands next to them', async () => {
  const phones = ['0033 6 12 34 56 78', '00 33 6 12 34 56 78', '0033612345678', '0031 6 12345678', '0032 2 123 45 67', '0036 1 234 5678', '0046 8 123 456 78', '0049 151 1234 0850', '0049 (0)30 1234567', '0044 20 7946 0958', '001 312 555 0147', '011 33 6 12 34 56 78', '(0033) 6 12 34 56 78'];
  const places = ['#', 'Ada # 75001 Paris', '10115 #', '7\t#\t1970', '1;#;75001', '2024-05-01 #', '10:30 #', '#,159.23', 'Tel. #', '2. #'];
  for (const phone of phones) for (const place of places) assert.equal((await scan(place.replace('#', phone))).text, place.replace('#', '[PHONE]'), place.replace('#', phone));
  for (const text of ['0036000291452', 'EAN 0033612345678', '00 15 30 45', '0,0033612345678', '00:33:12.123456']) assert.equal((await scan(text)).text, text);
  // Austrian numbers have no fixed length.
  for (const text of ['0043 1 234567', '0043 664 1234567', '0043 1 234567 0043 1 234568']) assert.match((await scan(text)).text, /^\[PHONE\]( \[PHONE\])?$/, text);
  // Two other numbers, and a card with a mistyped digit
  assert.equal((await scan('235 980 0053 361 208 5816')).text, '[PHONE] [PHONE]');
  assert.equal((await scan('Kreditkarte 4126 0082 3466 8015')).text, 'Kreditkarte [CARD]');
});
test('LK-232 PII Scanner takes ten or eleven digits without separators for a phone number only next to a word that says so', async () => {
  for (const number of ['3125550147', '4155550132', '13125550147', '9876543210']) {
    for (const place of ['#', 'size #', '# bytes', 'ID,Bytes\n7,#', 'Used\tAvailable\n5120\t#', 'const rows = #;', 'Name,Phone,Bytes\nAda,none,#']) assert.equal((await scan(place.replace('#', number))).stats.Matches, 0, place);
    for (const place of ['phone #', 'Tel: #', 'call # now', 'Fax #', '"mobile": "#"', '# (cell)', 'Name,Phone\nAda,#', 'Ada\tPhone\tBytes\n7\t#\t13492019200']) assert.equal((await scan(place.replace('#', number))).text, place.replace('#', '[PHONE]'));
  }
});
test('LK-231 LK-232 the Text Redactor hides whole cards behind other digits and written line breaks', async () => {
  const { tools: texts } = await import('../../src/tools/text.js');
  const redactor = redacted;
  for (const [text, wanted] of Object.entries({
    '866-61-7507 6304 3317 1246 07008': '[phone] [card]', '7507 6304 3317 1246 07008': '7507 [card]', '66-6212 0837 3261 1375 190 x': '66-[card] x', '312-555-4123 4111 1111 1111 1112': '[phone] [card]', '08/20/2013\\n6759-7725-3848-4980-88:85.234': '08/20/2013\\n[card]:85.234', '9792591700219307 GB72 WEST': '[card] GB72 WEST',
    '5384 1991-06-10 14': '5384 1991-06-10 14', '138 0013 0800 100000': '[phone] 100000',
  })) assert.equal(await redactor(text), wanted, text);
});
// [text, what Extract Phone Numbers gives, the Text Redactor, the PII Scanner]. Without the last one it is the same as the Text Redactor.
const besideNumbers = [
  // The end of an amount is no area code.
  ['Paid £1,250 020 7946 0958', '020 7946 0958', 'Paid £1,250 [phone]'], ['Ada $22,014 293 780 2877', '293 780 2877', 'Ada $22,014 [phone]'], ['$1,050 415 555 0132', '415 555 0132', '$1,050 [phone]'],
  ['€1.250 020 7946 0958', '020 7946 0958', '€1.250 [phone]'], ['€1.250 415 555 0132', '415 555 0132', '€1.250 [phone]'], ['$450 020 7946 0958', '020 7946 0958', '$450 [phone]'], ['$450 612 34 56 78', '612 34 56 78', '$450 [phone]'],
  ['Ada $2,350 415 555 0132', '415 555 0132', 'Ada $2,350 [phone]'], ['$2,000 415 555 0132', '415 555 0132', '$2,000 [phone]'], ['EUR 37,02 07 33 80 70 55', '07 33 80 70 55', 'EUR 37,02 [phone]'], ['EUR 29,06 020 7763 1603', '020 7763 1603', 'EUR 29,06 [phone]'],
  ['$36,862-02-123-7391', '02-123-7391', '$36,862-[phone]'], ['$84,615-090-9517-1726', '090-9517-1726', '$84,615-[phone]'], ['EUR 25 664-218-530 42', '664-218-530', 'EUR 25 [phone] 42'], ['25,50 555.123.4567 2024', '555.123.4567', '25,50 [phone] 2024'],
  // In a table the comma may begin the next cell. 350 612 34 56 78 may begin with 350 or with 612.
  ['Ada,$450,254 712 769 745,x', '254 712 769 745', 'Ada,$450,[phone],x'], ['$1,350 612 34 56 78', '612 34 56 78', '$1,350 [phone]'],
  // The number of a row or room, a day, and cents in front of five pairs
  ['01 06 12 34 56 78\n02 06 98 76 54 32\n03 07 11 23 58 13', '06 12 34 56 78\n06 98 76 54 32\n07 11 23 58 13', '[phone]\n[phone]\n[phone]', '01 [PHONE]\n02 [PHONE]\n03 [PHONE]'], ['le 05 06 28 60 64 47', '06 28 60 64 47', 'le [phone]', 'le 05 [PHONE]'],
  ['1,05 06 28 60 64 47', '06 28 60 64 47', '1,05 [phone]'], ['EUR 35,06 06 28 60 64 47', '06 28 60 64 47', 'EUR 35,06 [phone]'], ['01 - 06 12 34 56 78', '06 12 34 56 78', '01 - [phone]'], ['01-06 12 34 56 78', '06 12 34 56 78', '01-[phone]'], ['01  06 12 34 56 78', '06 12 34 56 78', '01  [phone]'],
  // A short number in front. The PII Scanner took it for an area code and left the end of the phone number.
  ['460 020 7268 5939', '020 7268 5939', '460 [phone]', '[PHONE]'], ['350 612 34 56 78', '350 612 34 56 78', '[phone]'], ['912 345 604 2000', '912 345 604', '[phone]'], ['04313 912 345 612 70869', '04313 912 345\n612 70869', '[phone] [phone]', '[PHONE]'],
  ['01806 55 1234 5890 447', '01806 55 1234', '[phone]'], ['11:49 912 345 651 2010', '912 345 651', '11:49 [phone]'], ['Room 5 9 1234 5678', '9 1234 5678', 'Room 5 [phone]', null], ['since 2019 6307 8557', '6307 8557', 'since 2019 [phone]', null], ['Order 1234 6307 8557', '6307 8557', 'Order 1234 [phone]', null],
  // A postcode with 00 in front is no prefix of a country.
  ['00184 0171-4610152', '0171-4610152', '00184 [phone]'], ['00184 030/52480417', '030/52480417', '00184 [phone]'], ['00184 1-312-555-0147', '1-312-555-0147', '00184 [phone]'], ['00184 06 12345678', '06 12345678', '00184 [phone]'], ['0033 6 12 34 56 78', '0033 6 12 34 56 78', '[phone]'],
  // Numbers joined with a hyphen
  ['06 12 34 56 78-06 98 76 54 32', '06 12 34 56 78\n06 98 76 54 32', '[phone]-[phone]'], ['37543-07743 256974', '07743 256974', '37543-[phone]'], ['17225-0171 1787541', '0171 1787541', '17225-[phone]'], ['020 7162 7750-34558', '020 7162 7750', '[phone]-34558'], ['070-123 45 60-00281', '070-123 45 60', '[phone]-00281'],
  ['1-604-828-0131 10115', '1-604-828-0131', '[phone] 10115'], ['(593) 630-0413 10115', '(593) 630-0413', '[phone] 10115'], ['11 91234-0393 16752', '11 91234-0393', '[phone] 16752'], ['030 12345678-12', '030 12345678-12', '[phone]'],
  // A year behind a number whose second half begins with a zero
  ['01385 002012 2024', '01385 002012', '[phone] 2024'], ['5 93718 06436 2024', '06436 2024', '5 [phone]', null],
  // The end of a table cell behind a time, and the number of a process in a log
  ['2024-01-05 10:30:00,612 34567', '612 34567', '2024-01-05 10:30:00,[phone]', null], ['1,2024-01-05 10:30:00,612 34567,Bob', '612 34567', '1,2024-01-05 10:30:00,[phone],Bob', null], ['2024-01-05 10:30:00,612 34567 INFO start', '', '2024-01-05 10:30:00,612 34567 INFO start'],
];
test('LK-232 LK-658 amounts, row numbers, postcodes and years beside a phone number take none of its digits', async () => {
  const { tools: texts } = await import('../../src/tools/text.js');
  const redactor = redacted;
  for (const [text, phones, hidden, scanned = hidden.replaceAll('[phone]', '[PHONE]')] of besideNumbers) {
    const found = await texts['extract-phone-numbers'].run({ input: text });
    assert.equal(found.text ?? found, phones, text);
    assert.equal(await redactor(text), hidden, text);
    // null: written like other numbers too, so the PII Scanner wants a word such as "phone" in front.
    if (scanned) assert.equal((await scan(text)).text, scanned, text);
  }
  // Behind amounts and short numbers of every size, no digit of the number stays. The PII Scanner may take a row such as 295 643 434 593 for
  // other numbers and leave all of it, never a part.
  let scannedWhole = 0, rows = 0;
  let state = 61;
  const digit = (count) => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >>> 8) % count; };
  const fill = (shape) => shape.replace(/#/g, () => digit(10)).replace(/N/g, () => 2 + digit(8));
  // "$604 673 770 645" is an amount.
  for (const amount of ['$N##', '$N,###', '£1,###', '€N.###', '€N#.###', 'EUR N#,##', '$N##.##', 'N##', 'N', '0N', '0N###']) for (const shape of ['020 7### ####', 'N## N## ####', '06 N# ## ## ##', '6## ## ## ##', '6## ### ###', '138 #### ####', '0171 #######']) for (let i = 0; i < 25; i++) {
    if (amount === '$N##' && shape === '6## ### ###') break;
    const front = fill(amount), phone = fill(shape), text = `Ada ${front} ${phone}`;
    const { text: scanned } = await scan(text);
    for (const result of [await redactor(text), scanned]) if (result !== scanned || scanned !== text) assert.doesNotMatch(result.slice('Ada '.length + front.length), /\d/, `${text} gives ${result}`);
    rows++;
    scannedWhole += scanned !== text;
  }
  assert.ok(scannedWhole > rows * 0.9, `${scannedWhole} of ${rows}`);
});
test('LK-231 LK-658 a phone number that has the check digit of a card together with other digits is hidden whole', async () => {
  const { tools: texts } = await import('../../src/tools/text.js');
  const redactor = redacted;
  for (const [text, wanted] of Object.entries({
    '61 412 345 678 2024': '[card]', '+44 7318 739771 2024': '[phone] 2024', 'Fax 512 345 610 98765 43432': 'Fax [card]', '9123 4552 07700 905129 10115 Berlin': '[card] 10115 Berlin', '44 7700 943363 68049': '[card]',
    // Those with the first digits and the layout of a card take nothing along.
    '0170 4111 1111 1111 1111': '0170 [card]', '2024 4111 1111 1111 1112': '2024 [card]', '2024 3782 822463 10005': '2024 [card]',
  })) assert.equal(await redactor(text), wanted, text);
  // Without phone numbers, only the card is hidden.
  assert.equal(await redactor('9123 4552 07700 905129 10115 Berlin', { phones: false }), '9123 [card] 10115 Berlin');
});
// A time that grows with the square of the length is found as well as with a longer text: for a quarter of the text, the limit is
// a sixteenth.
test('LK-232 rows with phone numbers beside other numbers are read quickly', async () => {
  const { findPhones, redact } = await import('../../src/shared/extract.js'), { findPersonalData } = await import('../../src/shared/personal-data.js');
  const rows = Array.from({ length: 5000 }, (_, i) => `${besideNumbers[i % besideNumbers.length][0]} ${i}`).join('\n');
  for (const work of [findPhones, redact, findPersonalData]) { const [, time] = cpu(() => work(rows)); assert.ok(time < 3000, `${work.name}: ${Math.round(time)} ms`); }
  for (const unit of ['37543-07743 256974 ', '0171 1234567-', '0171-1234567 ', '01385 002012 2024 ', '61 412 345 678 2024 ', '93718 06436 2024 ', '460 020 7268 5939 ', '350 612 34 56 78 ', '10:30:00,612 34567,']) {
    for (const work of [findPhones, redact, findPersonalData]) { const [, time] = cpu(() => work(unit.repeat(1000))); assert.ok(time < 375, `${work.name} ${unit}: ${time} ms`); }
  }
});
test('PII Scanner stays fast with many matches and with long rows of digits', async () => {
  const { findPersonalData } = await import('../../src/shared/personal-data.js');
  const [found, time] = cpu(() => findPersonalData('from 192.168.1.20 to ada@example.org\n'.repeat(10000)));
  assert.equal(found.length, 20000);
  assert.ok(time < 1000, `${time} ms`);
  for (const unit of ['12 ', '1', '1.', 'ab ', 'GB82 ', '4111 ', '312-555-0147 874-670-6059\n', '612 345 678 ', '612 345 678\n', '98765 43210\n', '1024 2048 4096 8192\n', '4111 1111 1111 1112\n', '$450,', '06 84 71 96 20,', '(', '+1 (', '4111 1111 1111 1111 12-', '0 ', '5 5-', '4111111111111111,', '1.2.3.4.', 'DE89 3704 0044 0532 0130 00 ', '+49 155 7537 3987 5.0.22 ', '5.0.22 ']) assert.ok(cpu(() => findPersonalData(unit.repeat(2500)))[1] < 875, unit);
  // These take longer for each number.
  for (const unit of ['312-555-0147 ', '4111 1111 1111 1111 ', '0171-4111 1111 1111 1111 ', '0033 6 12 34 56 78 ']) await assertEven((count) => unit.repeat(count), findPersonalData, 100, unit);
});

const zipOf = async (entries, options = {}) => {
  const { BlobWriter, TextReader, Uint8ArrayReader, ZipWriter } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false, ...options });
  for (const [name, content] of Object.entries(entries)) await writer.add(name, typeof content === 'string' ? new TextReader(content) : new Uint8ArrayReader(content));
  return new File([await writer.close()], 'sample.zip', { type: 'application/zip' });
};
const secretScan = (input) => run('secret-scanner', { input, mode: 'Text' });
test('LK-017 LK-646 Secret Scanner finds every listed secret and hides all of it', async () => {
  assert.ok(secrets.length >= 40 && noSecrets.length >= 40);
  for (const [type, sample] of secrets) {
    const { value, text } = marked(sample), result = await secretScan(text);
    assert.equal(result.text, text.replace(value, () => `[REDACTED ${type}]`));
    assert.deepEqual([result.stats.Findings, result.table.rows.length, result.table.rows[0][0]], [1, 1, type], text);
    if (type === 'Password assignment') assert.ok(!result.table.rows[0][2].includes(value), result.table.rows[0][2]);
    assert.equal(await result.files[0].blob?.text() ?? result.text, result.text);
  }
});
test('LK-646 Secret Scanner leaves ordinary text and logs alone', async () => {
  for (const input of noSecrets) { const { stats, text } = await secretScan(input); assert.deepEqual([stats.Findings, text], [0, input]); }
  const input = logLines(20000).join('\n'), result = await secretScan(input);
  assert.equal(result.stats.Findings, 0);
  assert.equal(result.text, input);
  assert.match(result.note, /not a guarantee/);
});
test('LK-229 Secret Scanner reads values on the next line and in several parts', async () => {
  const names = ['password', 'db_password', 'token', 'apiKey', 'client_secret'], breaks = ['\n', '\n  ', '\r\n\t', ' \n\n    ', ' // see the notes\n  ', ' # see the notes\n  '];
  for (const name of names) for (const sign of [' =', ':', '=', ' :=', ' ??=', ' ||=']) for (const gap of breaks) for (const quote of ['"', "'"]) {
    const text = `${name}${sign}${gap}${quote}correct-horse-battery-9${quote};\nnext = 1`;
    assert.ok(!(await secretScan(text)).text.includes('horse'), JSON.stringify(text));
  }
  for (const joint of [' +\n  ', '\n  + ', ' + ', '\n  ', ' \\\n  ']) {
    const { text } = await secretScan(`const password =\n  'correct-horse'${joint}'battery-staple-9';\nconst user = 'ada';`);
    assert.doesNotMatch(text, /horse|staple/, joint);
    assert.match(text, /user = 'ada'/);
  }
  // Nothing follows the sign, and the next line begins with something else.
  for (const text of ['password:\nuser: "ada"', 'password=\nUSER="ada"', 'token =\n  getToken("ada");']) assert.equal((await secretScan(text)).text, text);
});
test('LK-017 a private key without its last line is hidden, the text behind it stays', async () => {
  const pem = pemBlock('RSA PRIVATE KEY'), cut = pem.slice(0, pem.lastIndexOf('\n'));
  const result = await secretScan(`before\n${cut}\nThe rest of the note stays here.\n`);
  assert.equal(result.text, 'before\n[REDACTED Private key]\nThe rest of the note stays here.\n');
  assert.equal((await secretScan(`${pem}\n\n${pem}`)).stats.Findings, 2);
});
test('LK-229 LK-646 Secret Scanner names every file of a ZIP that it could not read', async () => {
  const key = 'key AKIAIOSFODNN7EXAMPLE\n', scan = async (file) => run('secret-scanner', { mode: 'ZIP archive', files: [file] });
  const mixed = await scan(await zipOf({ 'a.txt': key, 'big.sql': 'line of text\n'.repeat(400000) + key, 'huge.sql': 'x'.repeat(26 * 1024 ** 2), 'pic.png': new Uint8Array([137, 80, 78, 71, 0, 0, 0]), 'inner.zip': 'PK' }));
  assert.deepEqual(mixed.stats, { 'Files scanned': 2, Findings: 2, 'Partly scanned': 1, 'Not scanned': 2 });
  assert.deepEqual(mixed.table.rows.map((row) => row.slice(0, 2).join(' ')), ['AWS access key ID a.txt', 'AWS access key ID big.sql', 'Not scanned huge.sql', 'Partly scanned pic.png', 'Not scanned inner.zip']);
  const locked = await scan(await zipOf({ 'a.txt': key }, { password: 'pw' }));
  assert.deepEqual(locked.stats, { 'Files scanned': 0, Findings: 0, 'Not scanned': 1 });
  assert.match(locked.table.rows[0][2], /password/);
  assert.match(locked.text, /^No file could be scanned/);
  const clean = await scan(await zipOf({ 'a.txt': 'hello' }));
  assert.equal(clean.text, 'No secrets matched the built-in patterns. This is not a guarantee of cleanliness.');
});
test('Secret Scanner stays fast with awkward text', async () => {
  const { findSecrets } = await import('../../src/shared/secrets.js');
  for (const unit of ['password: ', 'sk-', '"password":"', 'a://b:c', 'name: password value ', '-----BEGIN PRIVATE KEY-----', 'eyJ', 'a-', ' ', 'requirepass ', 'requirepass a b\n', '\t', 'password="Add add add token"\n', 'password: "Enter ', ' --password  Password for', '--password,', 'sk-a1-', 'password = "', "password:\n  'a' +\n", 'password = (', 'password: # ', 'postgres://a:\'', 'redis://a:1",', '"redis://a:1",', 'http://a:80#', 'password: ")', 'password="+a+', '\\"']) assert.ok(cpu(() => findSecrets(unit.repeat(5000)))[1] < 2000, unit);
});

const scrub = async (files) => {
  const result = await run('metadata-scrubber', { files: Object.entries(files).map(([name, bytes]) => new File([bytes], name)) });
  return { ...result, bytes: await Promise.all(result.files.map(async ({ blob }) => Buffer.from(await blob.arrayBuffer()))) };
};
// Every part that a document lists or points to has to be there.
async function assertWhole(name, bytes) {
  const parts = await unzip(bytes), names = Object.keys(parts), text = (part) => parts[part].toString();
  const listed = names.includes('mimetype') ? [...text('META-INF/manifest.xml').matchAll(/full-path="([^"]*[^/"])"/g)].map((match) => match[1])
    : [...text('[Content_Types].xml').matchAll(/PartName="\/([^"]+)"/g)].map((match) => match[1]);
  for (const part of listed) assert.ok(parts[part], `${name} lists ${part}`);
  for (const part of names.filter((part) => part.endsWith('.rels'))) {
    const owner = part.replace(/_rels\/([^/]*)\.rels$/, '$1'), ids = [];
    assert.ok(!owner || owner.endsWith('/') || parts[owner], `${name}: ${part} without ${owner}`);
    for (const [, attributes] of text(part).matchAll(/<Relationship\s([^>]*)>/g)) {
      ids.push(attributes.match(/Id="([^"]*)"/)[1]);
      if (!attributes.includes('External')) assert.ok(parts[new URL(attributes.match(/Target="([^"]*)"/)[1], `http://x/${owner}`).pathname.slice(1)], `${name}: ${attributes}`);
    }
    if (parts[owner]) for (const [, id] of text(owner).matchAll(/\sr:id="([^"]*)"/g)) assert.ok(ids.includes(id), `${name}: ${owner} uses ${id}`);
  }
}
test('LK-018 LK-927 Metadata Scrubber takes every name out of Office and OpenDocument files and leaves them whole', async () => {
  for (const [name, make] of Object.entries(samples)) {
    if (name.endsWith('.pdf')) continue;
    const source = await make();
    assert.ok((await partsWith(source, 'Zq')).length > 3, name);
    const { bytes: [clean], table: { rows: [[, result, left]] }, stats } = await scrub({ [name]: source });
    assert.deepEqual(await partsWith(clean, 'Zq'), [], name);
    assert.match(result, /^Removed: .*file properties/);
    assert.match(left, /text of 1 comment/);
    assert.equal(stats.Scrubbed, 1);
    await assertWhole(name, clean);
    const parts = Object.values(await unzip(clean)).join('\n');
    assert.match(parts, /Visible (?:text|comment|slide)/);
  }
  const { bytes: [clean] } = await scrub({ 'note.odt': await samples['note.odt']() });
  assert.equal(clean.subarray(30, 85).toString(), 'mimetypeapplication/vnd.oasis.opendocument.textPK\x03\x04\x14\0\0\0');
});
test('LK-018 Metadata Scrubber says where a removed name can still be read', async () => {
  const parts = await unzip(await samples['letter.docx']());
  parts['word/document.xml'] = Buffer.from(parts['word/document.xml'].toString().replace('Visible text ', 'Signed: Zqada </w:t></w:r><w:r><w:t>Author'));
  parts['customXml/item1.xml'] = Buffer.from('<a/>');
  const { table: { rows: [[, , left]] }, note } = await scrub({ 'letter.docx': await zip(parts) });
  assert.match(left, /“Zqada Author” in word\/document\.xml/);
  assert.match(left, /custom XML data/);
  assert.match(note, /last column/);
});
test('LK-018 Metadata Scrubber takes every name out of a PDF', async () => {
  const source = await samples['paper.pdf']();
  assert.ok((await readPdf(source)).text.includes('Zqprivate'));
  const { bytes: [clean], table: { rows: [[, result, left]] } } = await scrub({ 'paper.pdf': source });
  const { text, pictures } = await readPdf(clean);
  assert.ok(!text.includes('Zq') && text.includes('Visible remark'));
  assert.equal(pictures, 1);
  assert.match(result, /document information.*XMP metadata/);
  assert.equal(left, '1 comment or drawing');
});
test('Metadata Scrubber says plainly when it cannot clean a file', async () => {
  const { table: { rows }, stats, files } = await scrub({ 'locked.docx': Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.from('EncryptedPackage', 'utf16le')]), 'broken.docx': Buffer.from('PK\x03\x04no'), 'broken.pdf': Buffer.from('%PDF-1.4'), 'locked.odt': await zip({ mimetype: 'application/vnd.oasis.opendocument.text', 'META-INF/manifest.xml': '<manifest:manifest><manifest:file-entry><manifest:encryption-data/></manifest:file-entry></manifest:manifest>' }), 'plain.txt': Buffer.from('text'), 'photo': jpegOf('Zq') });
  assert.deepEqual(rows.map((row) => row[1].slice(0, 45)), ['Failed: The file is protected with a password.', 'Failed: The file could not be read. It may be', 'Failed: The PDF could not be read. It may be ', 'Failed: The file is protected with a password.', 'Passed through (no stripper for this type)', 'Image metadata stripped'].map((text) => text.slice(0, 45)));
  assert.deepEqual([stats, files.length], [{ Files: 6, Scrubbed: 1 }, 2]);
});

// 60 passwords with the best or worst verdict that is still right for them
const verdicts = ['Very weak', 'Weak', 'Fair', 'Strong', 'Excellent'];
const atMost = {
  'Very weak': ['a'.repeat(32), 'a'.repeat(24), 'password', 'P@ssw0rd', 'P@ssw0rd2024!', 'Password1!', 'letmein123456789', 'qwertyqwertyqwerty', 'Summer2024!', 'Michael1985', 'iloveyou123', '1qaz2wsx3edc', 'qwertyuiop[]', 'abcdefghijklmnop', 'zyxwvutsrqponm',
    'abcabcabcabc', 'correcthorsebatterystaple', '12.05.1987', '19870512', 'drowssap', '987654321', 'ILoveYou!', 'liverpool1892', 'Qwertz123!', '1234', 'zxcvbnmasdfghjkl', 'monkeymonkey1', 'Berlin2023', 'hello world', 'trustno1!!!!', 'Passwort1!', '147258369', 'M0nk3y!', '1111111111111111', 'Hannah&Thomas'],
  Weak: ['Tr0ub4dor&3', 'Tr0ub4dor&3xample!', 'aB3$aB3$aB3$', 'mississippi', 'blorfington77', 'DavidMiller1990!', 'sunshine-dragon-7', 'Welcome2Berlin!', 'x'.repeat(200) + '7Q'],
  Fair: ['ada.lovelace1815'],
};
const atLeast = {
  Fair: ['qzvkxjwpfhbt', 'correct horse battery staple', 'wq8zkf3mxa'],
  Strong: ['xK9$vR2mQz7!', 'x7Gp2LqN9wTz', 'Kx9!mB2@pL5#', '4f9a1c7e2b8d6035', 'velvet-anchor-mosaic-puzzle-lantern', 'vT4#qLz9@Wm2x', 'Zr7gX2pKq9Lw3v'],
  Excellent: ['gK#8vP!2zR@5mW^7', 'tundra ivory quilt mango dagger flute orbit', 'q7Rz!x4Kp@9Wv#2Lm$8T', '9c1185a5c5e9fc54612808977ee8f548', 'jV8xQ2mZ7rK4wP9tL3nB'],
};
test('LK-233 Password Strength rates 60 passwords by how soon they are guessed', async () => {
  const lists = [atMost, atLeast].flatMap((list, i) => Object.entries(list).flatMap(([verdict, passwords]) => passwords.map((password) => [password, verdicts.indexOf(verdict), i])));
  assert.equal(lists.length, 60);
  const wrong = [];
  for (const [password, limit, isLeast] of lists) {
    const { stats } = await run('password-strength', { password }), seen = verdicts.indexOf(stats.Verdict);
    if (isLeast ? seen < limit : seen > limit) wrong.push(`${password}: ${stats.Verdict}, ${stats['Entropy bits']} bits`);
  }
  assert.deepEqual(wrong, []);
});
test('LK-233 random passwords keep most of their bits, and long input is quick', async () => {
  const { guessPassword } = await import('../../src/shared/password-guesses.js');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*';
  let sum = 0;
  for (let i = 0; i < 200; i++) sum += (await guessPassword(Array.from(createHash('sha256').update(`password ${i}`).digest().subarray(0, 16), (byte) => alphabet[byte % alphabet.length]).join(''))).bits;
  assert.ok(sum / 200 > 90 && sum / 200 < 106, `${sum / 200} bits`);
  const start = processorTime();
  assert.equal((await guessPassword('password'.repeat(1000))).shortened, true);
  assert.ok(processorTime() - start < 3000);
});
