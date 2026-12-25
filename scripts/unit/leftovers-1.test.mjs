// Small faults in the text, date, file and developer tools that turned up while others were fixed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as X from '../../src/shared/extract.js';
import { diffTextLines } from '../../src/shared/diff.js';
import { uniqueNames } from '../../src/shared/file-names.js';
import { parseYAML, parseYAMLDocuments, readYAMLStream } from '../../src/shared/numbers.js';
import { tools as developer } from '../../src/tools/developer.js';
import { packageFiles, tools as files } from '../../src/tools/files.js';
import { tools as text } from '../../src/tools/text.js';
import { tools as textkit } from '../../src/tools/textkit.js';
import { processorTime } from './processor-time.mjs';

const run = (tools, id, values) => tools[id].run({ ...Object.fromEntries(tools[id].fields.map((field) => [field.id, field.value])), ...values }, { progress() {} });
const redacted = async (input) => { const result = await run(text, 'text-redactor', { input }); return result.text ?? result; };
const texts = (found) => found.map((item) => item.text);

// The same numbers in every run.
let seed = 20261224;
const random = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
const pick = (list) => list[random(list.length)];
const digits = (count) => Array.from({ length: count }, () => random(10)).join('');
function card() {
  const start = pick(['4', '51', '55', '6011', '34', '37']), size = start.startsWith('3') ? 15 : 16;
  const body = start + digits(size - 1 - start.length);
  let sum = 0;
  [...body].reverse().forEach((digit, i) => { const value = digit * (i % 2 ? 1 : 2); sum += value > 9 ? value - 9 : value; });
  const number = body + ((10 - (sum % 10)) % 10), joint = pick([' ', '-', '']);
  return (size === 15 ? [number.slice(0, 4), number.slice(4, 10), number.slice(10)] : number.match(/.{4}/g)).join(joint);
}
const area = () => `${2 + random(8)}${digits(2)}`;
const phone = () => pick([() => `${area()}-${area()}-${digits(4)}`, () => `(${area()}) ${area()}-${digits(4)}`, () => `${area()} ${area()} ${digits(4)}`, () => `+1 ${area()} ${area()} ${digits(4)}`, () => `+44 20 ${digits(4)} ${digits(4)}`, () => `+49 30 ${digits(4)} ${digits(4)}`])();

test('Text Redactor takes digits of two phone numbers for no card', async () => {
  assert.equal(await redacted('337-883-9510 874-670-6059'), '[phone] [phone]');
  assert.equal(await redacted('576 972 0957 407 724 7192 272 844 6625'), '[phone] [phone] [phone]');
  assert.equal(await redacted('card 4111 1111 1111 1111 or 337-883-9510'), 'card [card] or [phone]');
  assert.equal(await redacted('5500 0000 0000 0004 4111-1111-1111-1111'), '[card] [card]');
  assert.equal(await redacted('3782 822463 10005'), '[card]');
});

test('Text Redactor hides phone numbers and cards in 3,000 lines of both', async () => {
  // Version 1.1.0 left digits readable in 161 of these lines.
  let phones = 0, cards = 0, seen = 0;
  for (let i = 0; i < 3000; i++) {
    const parts = Array.from({ length: 2 + random(2) }, () => (random(4) ? ['phone', phone()] : ['card', card()]));
    const shown = await redacted(parts.map(([, value]) => value).join(pick([' ', '  ', ', ', ' / ', '; ', '\t'])));
    for (const [kind] of parts) if (kind === 'phone') phones++; else cards++;
    if (/\d{3}/.test(shown)) seen++;
  }
  assert.ok(phones > 5000 && cards > 1500, `${phones} ${cards}`);
  assert.equal(seen, 0, `${seen} of 3000 lines have readable digits`);
});

// How phone numbers are written in about 60 countries, without "+" and without the zero in front.
const LAYOUTS = `8312 3456|628 123 456|27 12 34 56|611 1234|512 3456|21 234 567|70 123 45 67|65 01 23 45|01 23 45 6789|6 71 23 45 67|991 12 34|34 10 1234|555 12 34 56|917 12 3456|8 66 123456|8 771 000 9998|66 66 12 12
  812 3456 7890|62 812 3456 7890|21 1234 5678|82 10 1234 5678|138 1234 5678|1381 234 5678|98765 43210|91 98765 43210|9876 543 210|92 301 2345678|91234 5678|55 11 91234 5678|11 9 1234 5678|54 9 11 1234 5678|52 1 55 1234 5678
  55 12 34 56 78|222 1 23 45 67|56 9 1234 5678|9 1234 5678|57 300 123 4567|33 6 12 34 56 78|6 12 34 56 78|1 23 45 67 89|49 171 1234567|49 30 123456|49 1711 234567|176 12 34 56 78|49 176 12 34 56 78|49 151 1234 5678|89 12 34 56
  44 7700 900123|7700 900123|20 7946 0958|161 496 0000|61 2 9123 4567|1300 123 456|13 12 34 56|64 21 123 456|234 803 123 4567|712 345678|8 916 123 45 67|380 67 123 45 67|90 532 123 45 67|972 50 123 4567|84 91 234 56 78
  39 347 123 4567|347 1234567|347 12 34 567|612 345 678|612 34 56 78|91 1234567|93 412 34 56|351 912 345 678|31 6 12345678|6 12345678|32 470 12 34 56|2 512 34 56|79 123 45 67|43 664 1234560|2030 4050|45 20 30 40 50
  912 34 567|8 123 456 78|12 345 67 89|61 23 45 678|420 777 123 456|1 234 5678|694 123 4567|6941 234567|210 12 34 567|555 123 4567|1 800 555 0199|375 29 123 45 67|6 12 34567|212 612 345678`.split(/[|\n]/).map((layout) => layout.trim());

test('phone numbers in the layout of any country are hidden whole', async () => {
  assert.ok(LAYOUTS.length > 90);
  for (const phone of LAYOUTS) {
    assert.deepEqual(texts(X.findPhones(phone)), [phone]);
    // An age, a year or a house number behind it, with one space or as the next column of a table, never uncovers a part of it.
    for (const line of [phone, `My number is ${phone}.`, `| Anna | ${phone} | 42 |`, `${phone} 2024`, `${phone} 42`, `42 ${phone}`, `Anna  ${phone}  42`, `Anna   12   ${phone}   1800`, `Anna  ${phone}  2024`, `${phone} notes/a.txt`]) {
      const rest = (await redacted(line)).replace(/ (?:42|1800|2024)\b|^42 | 12 /g, '');
      assert.doesNotMatch(rest, /\d/, `${line} -> ${await redacted(line)}`);
    }
  }
  // With the code of the country, or with the last digits next to an amount.
  for (const phone of ['+49 151 6468 3312', '0049 151 6468 3312', '+20 150 4595 3676', '+44 20 7946 0958', '49 151 1234 5679']) { assert.equal(await redacted(phone), '[phone]', phone); assert.deepEqual(texts(X.findPhones(phone)), [phone]); }
  assert.equal(await redacted('eth0: 3125550147 4155550132 0 0 0 0 0 0'), 'eth0: [phone] [phone] 0 0 0 0 0 0');
  assert.equal(await redacted('Anna  161 496 0000  42\nBob   6 12 34 56 78  42\nCid   49 171 1234567  42'), 'Anna  [phone]  42\nBob   [phone]  42\nCid   [phone]  42');
  assert.deepEqual(texts(X.findPhones('Anna  161 496 0000  42\n302  812 3456 9009\n612 345 678 652 164 131')), ['161 496 0000', '812 3456 9009', '612 345 678', '652 164 131']);
});

test('rows of ordinary numbers are no phone numbers', async () => {
  const rows = [
    '8080 8443 9090', 'ports 8080 8443 9090', 'ports 8080 8443 9090 9091', 'size 1024 2048 4096 8192', '1024 2048 4096 8192', '512 1024 2048', '16 32 64 128 256', '100 200 300 400 500', '8 16 24 32 40 48', '1 2 3 4 5 6 7 8 9 10 11 12',
    // Lines that "wc" writes.
    '  415  1402 10253 src/app.js', '   57   512  2891 src/b.js', '    172    1105    7622 src/autosave.js', '   1805   11248  100494 src/image-editor.js', '  17904  114832 1073775 total', '325  2399 19113 words.js', '1805 11248 100494 src/image-editor.js', '   4137  276075 main.js', '   1105    7622     171 autosave.js',
  ];
  for (const line of [...rows, rows.join('\n')]) {
    assert.equal(await redacted(line), line);
    assert.deepEqual(X.findPhones(line), [], line);
  }
  // The same numbers behind the word "Tel", and a phone number in front of the name of a file, are phone numbers.
  for (const line of ['Tel 8080 8443 9090', '312 555 1234 notes/a.txt', '42  612 345 678 notes/a.txt', '812 3456 7890 a/b.md', 'Call 415 555 0132', 'Tel. 030 1234 5678', '+44 20 7946 0958', '01 42 68 53 00', '(212) 555-0123', '138 0013 8000']) assert.equal(X.findPhones(line).length, 1, line);
});

// Phone numbers of one layout with other digits, none of which begins a group with a zero.
const other = (layout) => layout.split(' ').map((group, i) => (i ? `${1 + random(9)}${digits(group.length - 1)}` : group)).join(' ');
test('a word such as "ports" uncovers lists, but no phone numbers and cards behind it', async () => {
  for (const line of ['ports 8080 8443 9090', 'ports 3000 5173 8080 9090', 'ports 80 443 3306 5432 8080', 'sizes 256 512 1024', 'Size: 640 1280 2560', 'offsets 1024 5120 9216 20480', 'rgb 255 255 255 128', 'rgba 255 128 0 200', 'RGB: 255 87 51']) {
    assert.equal(await redacted(line), line);
    assert.deepEqual(X.findPhones(line), [], line);
  }
  for (const line of ['True Colors 555 123 4567', 'Anna, shirt size 38 555 123 4567', 'Port 6 12 34 56 78', 'Pixel 8 612 345 678', 'Color 49 171 1234567', 'tel size 555 123 4567', 'Tel. ports 8080 8443 9090', 'sizes 8 10 213 456 789', 'rgb 20 30 40 51']) {
    assert.doesNotMatch(await redacted(line), /\d/, line);
    assert.equal(X.findPhones(line).length, 1, line);
  }
  for (const line of ['color 4111 1111 1111 1112', 'size 4000 1234 5678 9017', 'Port 9123 4567 8123 4568']) assert.match(await redacted(line), /^\w+ \[card\]$/);
  // The first digits of 555 12 34, 612 34567 and so on are fixed, the others change.
  let open = 0;
  for (const word of ['True Colors', 'First Steps', 'Power Grid', 'Port', 'size 38', 'Port 22', 'size:']) for (let i = 0; i < 5; i++) for (const layout of LAYOUTS) if (/\d{5}/.test((await redacted(`${word} ${other(layout)}`)).replace(/\D/g, ''))) open++;
  // Version 1.1.0 hid all of them. Two short numbers in front of eight digits may still be read another way.
  assert.ok(open < 5, `${open} of ${35 * LAYOUTS.length} phone numbers behind such a word stay readable`);
});

test('the cents of an amount are not the beginning of a phone number', async () => {
  for (const [line, shown] of [
    ['$45.00 612 345 625  07700 978047', '$45.00 [phone]  [phone]'], ['$45.00 9123 4548  612 345 667', '$45.00 [phone]  [phone]'], ['$45.00 912 34 577  612 34 56 81', '$45.00 [phone]  [phone]'],
    ['$45.00 612 345 678', '$45.00 [phone]'], ['€45,00 612 345 678', '€45,00 [phone]'], ['$1,234.06 12 34 56 78', '$1,234.06 [phone]'], ['£5.99 0171 1234568', '£5.99 [phone]'],
    // The comma begins the next cell of a table, and a number of its own may follow a full stop.
    ['Ada,$450,312-555-0147', 'Ada,$450,[phone]'], ['Ada,$450,06 12 34 56 78', 'Ada,$450,[phone]'], ['It costs $20.0171 1234567 is my number', 'It costs $20.[phone] is my number'],
  ]) assert.equal(await redacted(line), shown);
});

test('the end of an amount, a room number and a year are no part of the phone number beside them', async () => {
  const cases = {
    // Thousands, and cents behind a comma, with and without a sign in front.
    'Paid $1,050 415 555 0132': 'Paid $1,050 [phone]', 'Paid $2,000 212 555 0132': 'Paid $2,000 [phone]', 'Paid $26,050 469 925 4423': 'Paid $26,050 [phone]', '$8,011 336 508 6504': '$8,011 [phone]', '$12,500 812 3456 7890': '$12,500 [phone]', '$5,180 0812 7281 7242': '$5,180 [phone]',
    'EUR 37,02 07 33 80 70 55': 'EUR 37,02 [phone]', 'EUR 25,00 06 12 34 56 78': 'EUR 25,00 [phone]', '25,00 06 12 34 56 78': '25,00 [phone]', 'EUR 8,098 06 8477 7247': 'EUR 8,098 [phone]', 'EUR 5.419 9915 6889': 'EUR 5.419 [phone]', 'EUR 12 500 812 3456 7890': 'EUR 12 500 [phone]',
    'EUR 404 812 4410 1400': 'EUR 404 [phone]', 'EUR 4320 - 91 99174 41246': 'EUR 4320 - [phone]', 'EUR 65,365 - 44 7080 442215': 'EUR 65,365 - [phone]', '26 € 0812 9893 5015': '26 € [phone]',
    // The comma begins the next cell of a table.
    'Ada,$450,312-555-0147': 'Ada,$450,[phone]', 'Ada,$450,312-555-0147 42': 'Ada,$450,[phone] 42', 'Ada,$450,34 612 345 678,x': 'Ada,$450,[phone],x', 'Ada,5,0812 2745 1882': 'Ada,5,[phone]', 'Ada,42,06 12 34 56 78': 'Ada,42,[phone]', '$450,870.678.7409': '$450,[phone]', '$1.870.678.740': '$1.870.678.740',
    // A number of one digit beside a phone number that has one too.
    'Room 5 9 1234 5678': 'Room 5 [phone]', '2 6 12 34 56 78': '2 [phone]', 'Unit 7 (33 6 62 54 02 63)': 'Unit 7 ([phone])', 'Building 5 6 12 05 81 59': 'Building 5 [phone]', 'Unit 7 8 849 52 55': 'Unit 7 [phone]', 'Night Shift 2 11 9 4124 6422': 'Night Shift 2 [phone]', 'Port 3 (54 9 11 3774 9576)': 'Port 3 ([phone])', 'Apt 4 20 34 56 83 1': 'Apt [phone] 1', '5 9 1234 5678 2024': '5 [phone] 2024',
    '1 2 3 4 5 6 7 8': '1 2 3 4 5 6 7 8', 'Numbers: 3 7 12 23 34 45': 'Numbers: 3 7 12 23 34 45',
    // Both 404 812 4410 and 812 4410 1400 may be the number: all of it is hidden.
    'Suite 404 812 4410 1400': 'Suite [phone]', 'Suite 300 - 11 8645 4206': 'Suite 300 - [phone]', 'US$3886 254 712 077 481': 'US$[card]', 'Suite 300 380 67 430 10 99': 'Suite [card]', '512 083 295 2024': '[phone]', '693 193 8960 2024': '[phone]', '312-555-0147 2024': '[phone] 2024',
    // Eight digits in two groups, but not in two columns.
    'Tel. 612 34567': 'Tel. [phone]', 'Tel. 500 12345': 'Tel. [phone]', '21 234567': '[phone]', '325  19113': '325  19113', '52.520008 13.404954': '52.520008 13.404954',
  };
  for (const [line, shown] of Object.entries(cases)) assert.equal(await redacted(line), shown, line);
  for (const [line, phone] of [['Paid $1,050 415 555 0132', '415 555 0132'], ['Paid $2,000 212 555 0132', '212 555 0132'], ['EUR 37,02 07 33 80 70 55', '07 33 80 70 55'], ['Room 5 9 1234 5678', '9 1234 5678'], ['Tel. 612 34567', '612 34567']]) assert.equal((await run(text, 'extract-phone-numbers', { input: line })).text ?? await run(text, 'extract-phone-numbers', { input: line }), phone);
});

// Phone numbers as they are written in the country itself, N for 2 to 9 and X for any digit.
const NATIONAL = `NXX-NXX-XXXX|(NXX) NXX-XXXX|NXX.NXX.XXXX|1-800-NXX-XXXX|07XXX XXXXXX|020 7XXX XXXX|0161 NXX XXXX|+44 7XXX XXXXXX|030 NXXXXXXX|0171 NXX XX XX|0171-NXXXXXX|+49 171 NXXXXXX|06 XX XX XX XX|+33 6 XX XX XX XX|06 NXXX XXXX|06 NXXXXXXX|0664 XXX XX XX|04XX XX XX XX|070-NXX XX XX|08-NXX XXX XX
  8 (9XX) XXX-XX-XX|+7 9XX XXX-XX-XX|010 NXXX XXXX|090-XXXX-XXXX|03-NXXX-XXXX|010-XXXX-XXXX|11 9XXXX-XXXX|(11) 9XXXX-XXXX|04XX XXX XXX|(02) 9XXX XXXX|05XX XXX XX XX|050-NXX-XXXX|0812 XXXX XXXX|072X XXX XXX|067 XXX XX XX|021 XXX XXX|0917 XXX XXXX|01X-XXX XXXX|09XX XXX XXX|0803 XXX XXXX|0712 XXXXXX
  NXX NXX XXXX|812 XXXX XXXX|62 812 XXXX XXXX|91 9NXXX XXXXX|65 9XXX XXXX|44 7XXX XXXXXX|254 712 XXX XXX|380 67 XXX XX XX|54 9 11 NXXX XXXX|56 9 XXXX XXXX|9 XXXX XXXX|33 6 XX XX XX XX|6 XX XX XX XX|6 NXXXXXXX|8 6XX XXXXX|8 XXX XX XX|6XX XXXXX|5XX XXX XXX|NX XX XX XX|138 XXXX XXXX|3XX XXX XXXX|39 3XX XXX XXXX`.split(/[|\n]/).map((layout) => layout.trim());
const written = (layout) => layout.replace(/[XN]/g, (sign) => (sign === 'N' ? 2 + random(8) : random(10)));
// What is left of a phone number that stands in a line between two texts.
async function leftOpen(before, phone, after) {
  const line = before + phone + after, shown = await redacted(line);
  let from = 0, end = 0;
  while (from < before.length && shown[from] === line[from]) from++;
  while (end < after.length && shown.at(-1 - end) === line.at(-1 - end)) end++;
  return shown.slice(from, shown.length - end).match(/\d/g)?.length ?? 0;
}
test('every phone number behind words, names and amounts is hidden whole in 4,000 lines', async () => {
  // Version 1.1.0 hid all of them, apart from those with letters or commas inside.
  const words = 'the my new our main office hotel doctor taxi room floor flat street unit table line page level build model group set box seat gate track bus port ports size sizes step grid pixel colors offset bytes rgb score total sum count number zip age weight speed price tax rent about from to until at call text ask find'.split(' ');
  const names = ['Anna', 'Dr. Lee', 'True Colors', 'First Steps', 'Power Grid', 'Tom & Co.', 'Night Shift 2', 'Studio 54', 'Room 12', 'Suite 300', 'Unit 7', 'Apt. 4', 'Pixel 8', 'Size 38', 'Port 3', 'Level 9', 'Bus 100', 'Building 5'];
  const amounts = ['N', 'NX', 'NXX', 'NXXX', 'N.XX', 'NXX.00', 'N,XXX', 'NX,0XX', 'NX,XX', 'NX,00', 'NX,0X', 'N.XXX', 'N,XXX.XX'];
  const open = [];
  for (let i = 0; i < 4000; i++) {
    const lead = pick([() => Array.from({ length: 1 + random(3) }, () => pick(words)).join(' '), () => pick(names), () => pick(['$', '€', '£', 'US$', 'CHF ', 'EUR ']) + written(pick(amounts)), () => written(pick(['NX €', 'NXX EUR', 'NX,XX €', 'NX kg', 'NX min']))])();
    const gap = pick([' ', ' ', ' ', ': ', ', ', ' - ', '  ', '\t', ' (']), phone = written(pick(pick([NATIONAL, LAYOUTS])));
    if (await leftOpen(lead + gap, phone, gap === ' (' ? ')' : pick(['', '', ' ', ', thanks', '.', ' after 6 pm']))) open.push(lead + gap + phone);
  }
  assert.deepEqual(open, []);
});
test('phone numbers in the cells of a table are hidden whole, also behind an amount', async () => {
  const open = [];
  for (const cells of ['Ada,%', 'Ada,42,%,Berlin', '5,%', 'Ada;5;%', '2024-01-05,%', 'Ada,$450,%,x', '€5,%', '$20 %', 'EUR 1.250 %', '1,250.50 %', '25,50 %', '%, 25,50', '5 %', '% 5', '5 % 5', '5) %', '7\t%\t8', '7  %  8'])
    for (const layout of [...NATIONAL, ...LAYOUTS]) { const [before, after] = cells.split('%'), phone = written(layout); if (await leftOpen(before, phone, after)) open.push(before + phone + after); }
  assert.deepEqual(open, []);
});

test('bank account numbers are hidden as one piece', async () => {
  // The examples of the IBAN registry.
  const accounts = ['GB29 NWBK 6016 1331 9268 19', 'DE89 3704 0044 0532 0130 00', 'FR14 2004 1010 0505 0001 3M02 606', 'NL91 ABNA 0417 1643 00', 'BE68 5390 0754 7034', 'NO93 8601 1117 947', 'CH93 0076 2011 6238 5295 7', 'ES91 2100 0418 4502 0005 1332', 'MT84 MALT 0110 0001 2345 MTLC AST0 01S', 'SE45 5000 0000 0583 9825 7466'];
  for (const account of accounts) {
    for (const written of [account, account.replaceAll(' ', ''), account.replaceAll(' ', '-'), account.replaceAll(' ', '\u00a0'), account.toLowerCase(), account.replace(/^(..)/, '$1 ')]) {
      assert.equal(await redacted(`IBAN: ${written}, Tel 0171 1234567`), 'IBAN: [account], Tel [phone]');
      assert.equal(await redacted(`Pay ${written} 0171 1234567`), 'Pay [account] [phone]');
      assert.deepEqual(texts(X.findPhones(`${written} 0171 1234567`)), ['0171 1234567']);
    }
    // One wrong digit: still an account when it is written in groups of four.
    assert.equal(await redacted(account.replace(/\d(?=\D*$)/, (digit) => (Number(digit) + 1) % 10)), '[account]', account);
  }
  // More examples of the registry: countries with only digits, and with a fixed start.
  for (const account of ['AT61 1904 3002 3457 3201', 'AL47 2121 1009 0000 0002 3569 8741', 'BY13 NBRB 3600 9000 0000 2Z00 AB00', 'DO28 BAGR 0000 0001 2124 5361 1324', 'IS14 0159 2600 7654 5510 7303 39', 'IT60 X054 2811 1010 0000 0123 456', 'QA58 DOHB 0000 1234 5678 90AB CDEF G', 'RO49 AAAA 1B31 0075 9384 0000', 'KW81 CBKU 0000 0000 0000 1234 5601 01'])
    for (const written of [account, account.replaceAll(' ', ''), account.toLowerCase(), account.replace(/^(..)/, '$1 ')]) assert.equal(await redacted(`Pay ${written}, please`), 'Pay [account], please');
  // Words that are also codes of countries. These lines have the length of an account, and most of them its check digits by chance.
  for (const line of ['We live at 10 Park Road on Monday', 'We live at 10 Hill Lane on Monday', 'We live at 10 East Road in Boston', 'We meet at 13 Hill Lane 1848 1376', 'We live at 53 Baker St 07455-8260', 'We can do 99 Station Lane in 2018 and 1993', 'We found it 81 Hill St Boston 35627 from 10', 'It is by 79 Queen Street in 2019 and 2029'])
    assert.equal(X.findAccounts(line).length, 0, line);
  for (const line of ['We live at 10 Park Road on Monday', 'AT20 FOUR CHAR WORD HERE', 'Order GB22 1234', 'commit de89370400440532013001', 'SE24 is a model']) assert.equal(await redacted(line), line);
  assert.equal(await run(text, 'text-redactor', { input: 'GB29 NWBK 6016 1331 9268 19 and 0171 1234567', cards: false }), 'GB29 NWBK 6016 1331 9268 19 and [phone]');
});

test('four groups of four digits are hidden as a card with any first digit', async () => {
  for (const line of ['Kartennummer %', 'Kreditkartennummer: %', 'card %', '%', '42 %', 'Membership %']) for (const number of ['1234 5678 9012 3456', '7000 1234 5678 9012', '4111 1111 1111 1112', '1111 2222 3333 4444']) {
    // No card begins with 1 or 70, so 42 1234 5678 may be a phone number, and the 42 is hidden too.
    const shown = line === '42 %' && !number.startsWith('4') ? '[card]' : line.replace('%', '[card]');
    assert.equal(await redacted(line.replace('%', number)), shown);
  }
});

test('lines with phone numbers, cards, accounts, dates and ordinary numbers side by side', async () => {
  const sample = () => pick([['phone', () => pick(LAYOUTS)], ['phone', phone], ['card', card], ['account', () => `GB${digits(2)} NWBK ${digits(4)} ${digits(4)} ${digits(4)} ${digits(2)}`], ['date', () => `202${random(10)}-0${1 + random(9)}-1${random(10)}`], ['number', () => String(2 + random(9998))], ['number', () => `${2 + random(8)}.${digits(2)}`]]);
  let hidden = 0, numbers = 0, open = 0;
  for (let i = 0; i < 3000; i++) {
    const parts = Array.from({ length: 1 + random(4) }, () => { const [kind, make] = sample(); return [kind, make()]; });
    const shown = await redacted(parts.map(([, value]) => value).join(pick(['  ', ', ', ' / ', '; ', '\t', ' | ', ' and '])));
    const ordinary = parts.filter(([kind]) => kind === 'number' || kind === 'date').map(([, value]) => value);
    const left = shown.match(/\d[\d.-]*/g) ?? [];
    numbers += ordinary.length;
    hidden += ordinary.filter((value) => !left.includes(value)).length;
    if (left.some((value) => !ordinary.includes(value))) open++;
  }
  // Version 1.1.0 hid 1 of 5 ordinary numbers. Two numbers in columns may still look like one phone number.
  assert.ok(numbers > 2500 && hidden < numbers * 0.03, `${hidden} of ${numbers} numbers hidden`);
  assert.ok(open < 3, `${open} of 3000 lines have readable digits of a phone number, card or account`);
});

test('the search for numbers stays fast in long rows and lines', async () => {
  const start = processorTime();
  for (const input of ['612 345 678 '.repeat(3000), '612 345 678, '.repeat(3000), '1 2 34567 a/b, '.repeat(3000), Array.from({ length: 6000 }, (_, i) => 1000 + i * 7).join(' '), 'DE89 '.repeat(9000), 'DE89 3704 0044 0532 0130 00 '.repeat(2000), '  325  2399 19113 src/words.js\n'.repeat(2000), `$1${'.612'.repeat(20000)} 5`, `EUR ${'612 '.repeat(20000)}`, '404 812 4410 1400 '.repeat(2000)]) await redacted(input);
  const time = processorTime() - start;
  assert.ok(time < 8000, `${Math.round(time)} ms`);
  // A row of 150,000 groups does not end in an error.
  assert.equal(X.findPhones('1 2 '.repeat(75000)).length, 0);
});

test('Extract Dates: a time range with seconds and an interval behind an offset stay whole', () => {
  const dates = (input) => texts(X.findDates(input));
  for (const end of ['11:30:00', '11:30', '05:00:30']) assert.deepEqual(dates(`2026-01-05 10:30:00-${end}`), ['2026-01-05 10:30:00'], end);
  assert.deepEqual(dates('2026-01-05T10:30-11:30'), ['2026-01-05T10:30']);
  assert.deepEqual(dates('2024-01-05T10:30+05:30-2024-01-06'), ['2024-01-05T10:30+05:30', '2024-01-06']);
  for (const whole of ['2026-01-05T10:30:00-05:00', '2026-01-05 10:30:00-0330', '2026-01-05T10:30+12:30', '2026-01-05T10:30:00-05']) assert.deepEqual(dates(whole), [whole]);
});

test('dates for the calendar: rare zones are read or named', () => {
  const read = (input) => { const { dates: [{ time, instant }], unzoned } = X.readDates(input); return [instant?.toISOString() ?? time, unzoned]; };
  assert.deepEqual(read('2026-01-05 10:30 +5:30'), ['2026-01-05T05:00:00.000Z', undefined]);
  assert.deepEqual(read('1/5/2026 10:30 +05'), ['2026-01-05T05:30:00.000Z', undefined]);
  for (const input of ['2026-01-05 10:30 +5', '1/5/2026 10:30 MET', '1/5/2026 10:30 EST/EDT', '1/5/2026 10:30 CET/CEST', '1/5/2026 10:30 +1230', '1/5/2026 10:30 +13:30', '1/5/2026 10:30 -1130']) assert.deepEqual(read(input), ['10:30:00', input], input);
  // None of these is a zone.
  for (const input of ['1/5/2026 10:30 +5 guests', '1/5/2026 10:30 +1 555 123 4567', '1/5/2026 10:30 +5%', '1/5/2026 10:30 -11:30', '1/5/2026 10:30 met Bob']) assert.deepEqual(read(input), ['10:30:00', undefined], input);
});

test('mail addresses: pictures are none, and the letter of a written line break is no part of one', () => {
  const found = (input) => texts(X.findEmails(input));
  assert.deepEqual(found('logo@2x.png icon@3x.webp brief@final.pdf style@media.css'), []);
  assert.deepEqual(found('bob@2x.com a@x.js.org'), ['bob@2x.com', 'a@x.js.org']);
  for (const input of ['f"INFO\\n{x}\\nbob@x.com"', "rb'INFO\\nbob@x.com'", '{"m":"DRIVE C:\\nbob@x.com"}', 'print(f"To\\tbob@x.com")']) assert.deepEqual(found(input), ['bob@x.com'], input);
  for (const input of ['"C:\\nbob@x.com"', 'copy C:\\nbob@x.com']) assert.deepEqual(found(input), ['nbob@x.com'], input);
  assert.deepEqual(found("b's DOMAIN\\nina@corp.com and f's"), ['nina@corp.com']);
});

test('Recipe Scaler scales both numbers of a range or names the line', async () => {
  const scale = (recipe) => run(text, 'recipe-scaler', { recipe, factor: 2 });
  for (const [line, expected] of [
    ['1 cup to 2', '2 cup to 4'], ['1 cup or 2', '2 cup or 4'], ['1 1/2 cups to 2', '3 cups to 4'], ['1 tbsp to 3, chopped', '2 tbsp to 6, chopped'], ['1 egg to 2 eggs', '2 egg to 4 eggs'],
    ['1 large egg to 2 large eggs', '2 large egg to 4 large eggs'], ['1 Ei bis 2 Eier', '2 Ei bis 4 Eier'], ["1 gousse à 2 gousses d'ail", "2 gousse à 4 gousses d'ail"], ['1 egg – 2 eggs, beaten', '2 egg – 4 eggs, beaten'], ['200 g to 250 g flour', '400 g to 500 g flour'],
  ]) { const { text: scaled, note } = await scale(line); assert.deepEqual([scaled, note], [expected, undefined], line); }
  for (const [line, expected] of [['1 cup to 2.', '2 cup to 4.'], ['1 cup to 2 (heaped)', '2 cup to 4 (heaped)'], ['1 cup to 1 1/2', '2 cup to 3']]) assert.equal((await scale(line)).text, expected);
  // A number in front of another word may be something else than an amount.
  for (const [line, expected] of [['1 cup to 4 people', '2 cup to 4 people'], ['10 g to 12 minutes', '20 g to 12 minutes'], ['1 EL bis 3 Personen', '2 EL bis 3 Personen'], ['1 cup to 2 sugar', '2 cup to 2 sugar']]) assert.deepEqual([(await scale(line)).text, (await scale(line)).note], [expected, `Only the first amount was scaled in “${line}”. Check the others.`]);
  for (const line of ['1 onion or 2 shallots', '1 cup sugar or 2 tablespoons honey', '1 egg to 2']) assert.match((await scale(line)).note, /Only the first amount was scaled/, line);
  for (const [line, expected] of [['1 l à 20 °C', '2 l à 20 °C'], ['200 g butter, cut in 1 cm cubes', '400 g butter, cut in 1 cm cubes'], ['1 T-bone steak', '2 T-bone steak']]) { const { text: scaled, note } = await scale(line); assert.deepEqual([scaled, note], [expected, undefined], line); }
});

test('Recipe Scaler and the search for addresses stay fast in long lines', async () => {
  const start = processorTime();
  for (const line of ['1 ' + 'egg '.repeat(20000), '1 ' + 'egg to '.repeat(20000), '1 egg to 2 '.repeat(20000), '1 a' + ' -'.repeat(20000)]) await run(text, 'recipe-scaler', { recipe: line, factor: 2 });
  for (const input of ['f"'.repeat(100000), '"x C:\\nbob@x.com" '.repeat(5000), 'a@b.png '.repeat(20000)]) X.findEmails(input);
  assert.ok(processorTime() - start < 4000, `${processorTime() - start} ms`);
});

test('the comparison of lines knows the line ends of Windows', async () => {
  const parts = async (before, after) => (await diffTextLines(before, after)).map((part) => (part.added ? '+' : part.removed ? '-' : ' ') + part.value);
  assert.deepEqual(await parts('a\r\nb', 'a\r\nb\r\nc'), [' a\r\nb\r\n', '+c']);
  assert.deepEqual(await parts('a\r\nb\r\nc', 'a\r\nb'), [' a\r\nb\r\n', '-c']);
  assert.deepEqual(await parts('a\nb', 'a\nb\nc'), [' a\nb\n', '+c']);
  assert.deepEqual(await parts('a\r\nb', 'a\nb'), ['-a\r\n', '+a\n', ' b']);
});

test('one function numbers repeated file names', async () => {
  assert.deepEqual(uniqueNames(['a.csv', 'A.csv', 'a.csv', 'a-2.csv'], { ignoreCase: true }), ['a.csv', 'A-3.csv', 'a-4.csv', 'a-2.csv']);
  // An é of one character and one of a letter with a mark are the same name on macOS.
  assert.deepEqual(uniqueNames(['caf\u00e9.txt', 'cafe\u0301.txt']), ['caf\u00e9.txt', 'cafe\u0301-2.txt']);
  assert.equal((await import('../../src/shared/words.js')).uniqueNames, undefined);
  // The ZIP archives of the tools, of "Download all" and of the library backup.
  const { ZipReader, BlobReader, TextWriter } = await import('@zip.js/zip.js');
  const archive = await packageFiles(['a/x.txt', 'x.txt', 'x.txt', 'a/x.txt', 'x-2.txt', '..'].map((name, i) => ({ name, blob: new Blob([String(i)]) })));
  const entries = await new ZipReader(new BlobReader(archive.blob), { useWebWorkers: false }).getEntries();
  assert.deepEqual(await Promise.all(entries.map(async (entry) => `${entry.filename} ${await entry.getData(new TextWriter())}`)), ['a/x.txt 0', 'x.txt 1', 'x-3.txt 2', 'a/x-2.txt 3', 'x-2.txt 4', 'file 5']);
});

const inFolder = (path, value, lastModified = 1000, own = {}) => Object.defineProperties(new File([value], path.split('/').at(-1), { lastModified }), { webkitRelativePath: { value: path }, ...own });
test('Folder Compare says what was compared and reads every file when asked', async () => {
  const large = 'x'.repeat(5 * 1024 * 1024);
  const folderA = [inFolder('a/same', 'one'), inFolder('a/damaged', 'one'), inFolder('a/empty', ''), inFolder('a/moved', 'one'), inFolder('a/end', large + '1')];
  const folderB = [inFolder('b/same', 'one'), inFolder('b/damaged', 'two'), inFolder('b/empty', ''), inFolder('b/moved', 'one', 9000), inFolder('b/end', large + '2')];
  const compare = async (values) => { const { stats, table, note, text: list } = await run(files, 'folder-compare', { folderA, folderB, ...values }); return { stats, rows: Object.fromEntries(table.rows.map((row) => [row[0], row[3]])), note, list }; };
  const quick = await compare({});
  assert.deepEqual(quick.rows, { damaged: 'Same size and date', empty: 'Same contents', end: 'Same size and date', moved: 'Same contents', same: 'Same size and date' });
  assert.deepEqual(quick.stats, { 'Only in A': 0, 'Only in B': 0, Changed: 0, 'Same contents': 2, 'Same size and date': 3 });
  assert.match(quick.note, /the contents were not read/);
  assert.match(quick.list, /^Same size and date: damaged$/m);
  const complete = await compare({ contents: true });
  assert.deepEqual(complete.rows, { damaged: 'Changed', empty: 'Same contents', end: 'Changed', moved: 'Same contents', same: 'Same contents' });
  assert.deepEqual(complete.stats, { 'Only in A': 0, 'Only in B': 0, Changed: 2, 'Same contents': 3 });
  // A file that went away since it was chosen is named, and the others are still compared.
  const gone = inFolder('b/same', 'one', 1000, { slice: { value: () => ({ arrayBuffer: async () => { throw new DOMException('gone', 'NotFoundError'); } }) } });
  const rest = await run(files, 'folder-compare', { folderA, folderB: [gone, ...folderB.slice(1)], contents: true });
  assert.deepEqual([rest.stats['Not read'], rest.stats['Same contents']], [1, 2]);
  assert.match(rest.note, /could not be read: same\./);
});

test('repeated YAML keys are found without comparing every key with every other', async () => {
  const start = processorTime();
  const keys = Array.from({ length: 30000 }, (_, i) => `k${i}: v`).join('\n');
  assert.equal((await readYAMLStream(keys))[0].errors.length, 0);
  assert.equal(Object.keys(await parseYAML(keys)).length, 30000);
  await assert.rejects(parseYAML(`${keys}\nk7: v`), /Map keys must be unique at line 30001, column 1:\n\nk29999: v\nk7: v\n\^/);
  assert.ok(processorTime() - start < 8000, `${processorTime() - start} ms`);
});

test('messages about repeated YAML keys are those of the yaml package', async () => {
  const { parseAllDocuments } = await import('yaml');
  for (const input of ['a: 1\na: 2', 'x:\n  - {a: 1, b: 2, a: 3}\n', 'a: 1\n---\nb: 1\nb: 2\nb: 3', '"a": 1\na: 2', '1: a\n1: b', '~: a\nnull: b', 'true: a\ntrue: b', `${'long '.repeat(18)}: {${'k: 1, '.repeat(20)}}`, 'a: [\n b: 1\n', '? [a]\n: 1\n? [a]\n: 2', '&x a: 1\na: 2']) {
    const errors = (documents) => documents.map((document) => document.errors.map(({ name, code, message, pos, linePos }) => ({ name, code, message, pos, linePos })));
    assert.deepEqual(errors(await readYAMLStream(input)), errors(parseAllDocuments(input)), input);
  }
  await assert.rejects(parseYAMLDocuments('a: 1\nb:\n  c: 1\n  c: 2'), { name: 'YAMLParseError', code: 'DUPLICATE_KEY' });
  assert.deepEqual({ ...(await parseYAML('a: 1\na: 2', { uniqueKeys: false })) }, { a: 2 });
});

test('Regex Explainer keeps an emoji in one row', async () => {
  const rows = async (input) => (await run(developer, 'regex-explainer', { input })).table.rows;
  assert.deepEqual(await rows('é😀'), [['é', 'Literal "é"'], ['😀', 'Literal "😀"']]);
  assert.deepEqual(await rows('\\😀'), [['\\😀', 'Literal "😀"']]);
  // Without a flag, "+" repeats only the second half of the emoji.
  assert.deepEqual((await rows('😀+[😀]')).map((row) => row[1]), ['Literal "😀" (needs the u or v flag)', 'One or more of the previous token', 'Character class 😀 (needs the u or v flag)']);
});

test('Tailwind Class Sorter writes the side of a margin behind a hyphen', async () => {
  const { table } = await run(developer, 'tailwind-sorter', { input: 'mt-4 mt-2 px-1 px-2 m-1 m-3 gap-x-1 gap-x-2' });
  assert.deepEqual(table.rows.map((row) => row[0]), ['margin-t', 'padding-x', 'margin', 'gap-x']);
});

test('Phone Formatter keeps the groups that were typed and makes up none', async () => {
  const groups = async (input, country = 'US / Canada (+1)') => (await run(textkit, 'phone-formatter', { input, defaultCountry: country })).text.match(/^International: (.*)$/m)[1];
  for (const [input, expected] of [
    ['+55 11 91234-5678', '+55 11 91234-5678'], ['+5511912345678', '+55 11 91234-5678'], ['+44 (0)20 7946 0958', '+44 20 7946 0958'], ['+39 06 69821234', '+39 06 69821234'], ['+39 (0)6 6982 1234', '+39 06 6982 1234'], ['+39 (0) 347 1234567', '+39 347 1234567'],
    ['+33 1 42 68 53 00', '+33 1 42 68 53 00'], ['+442079460958', '+44 2079460958'], ['212.555.0123', '+1 212 555 0123'], ['+1 2125550123 ext. 5', '+1 212 555 0123'], ['+7 (912) 345-67-89', '+7 912 345 67 89'],
  ]) assert.equal(await groups(input), expected, input);
  assert.equal(await groups('020 7946 0958', 'United Kingdom (+44)'), '+44 20 7946 0958');
  assert.equal(await groups('Fax: 22 33 44 55', 'Norway (+47)'), '+47 22 33 44 55');
});

test('a tap on a notification shows the tab of its tool', async () => {
  const listeners = {}, seen = [];
  const page = (url, focus = async () => { seen.push('focus ' + url); return {}; }) => ({ url: 'http://localhost:8318/' + url, focus });
  let pages = [];
  const self = { addEventListener: (name, listener) => { listeners[name] = listener; }, location: { origin: 'http://localhost:8318' }, clients: { matchAll: async () => pages, openWindow: async (url) => { seen.push('open ' + url); } } };
  vm.runInNewContext(readFileSync(new URL('../service-worker.js', import.meta.url), 'utf8'), { self, encodeURIComponent });
  const tap = async (tag, open) => {
    pages = open; seen.length = 0;
    let done;
    listeners.notificationclick({ notification: { tag, close: () => seen.push('close') }, waitUntil: (work) => { done = work; } });
    await done;
    return [...seen];
  };
  const settings = page('#/settings'), hash = page('#/tool/hash-text?chain=json-formatter');
  assert.deepEqual(await tap('localkit-hash-text', [settings, hash]), ['close', 'focus #/tool/hash-text?chain=json-formatter']);
  assert.deepEqual(await tap('localkit-json-formatter', [settings, hash]), ['close', 'focus #/tool/hash-text?chain=json-formatter']);
  assert.deepEqual(await tap('localkit-json', [settings, hash]), ['close', 'focus #/settings']);
  assert.deepEqual(await tap('localkit-hash-text', []), ['close', 'open /#/tool/hash-text']);
  assert.deepEqual(await tap('localkit-hash-text', [page('', async () => { throw new Error('closed'); })]), ['close', 'open /#/tool/hash-text']);
});
