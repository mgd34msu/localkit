// The known limits of 1.2.0 for PII Scanner and Text Redactor: numbers in two groups without a zero in front, rows with a group that looks like a German
// postcode, and the choice that hides what the text does not explain.
import assert from 'node:assert/strict';
import test from 'node:test';
import { processorTime } from './processor-time.mjs';
import { makeCorpus, readMarks } from '../verification/scanner-corpus.mjs';
import { redact } from '../../src/shared/extract.js';
import { findPersonalData } from '../../src/shared/personal-data.js';
import { tools as security } from '../../src/tools/security.js';
import { tools as text } from '../../src/tools/text.js';

const scan = (line) => { let out = '', at = 0; for (const { start, end } of findPersonalData(line)) { out += line.slice(at, start) + '#'; at = end; } return out + line.slice(at); };
const scanner = (input, values) => security['pii-scanner'].run({ input, redact: true, ...values }, { progress() {} });
const redactor = (input, values) => text['text-redactor'].run({ input, names: '', emails: true, phones: true, cards: true, ...values }, {});

test('PII Scanner hides numbers in two groups where the words around them decide', () => {
  for (const [line, wanted] of Object.entries({
    'Table 22 - 171 2431424': 'Table 22 - #', 'Table 22 - 171 2431424 10115 Berlin': 'Table 22 - # 10115 Berlin', 'Ada Lovelace 160-3784100': 'Ada Lovelace #', '7732 067061': '#', '171 2431424 10115': '#', '333 6408454 10115': '#',
    'Building 26 - 30 12345679 10115 Berlin': 'Building 26 - # 10115 Berlin', 'Room 12: 87 1983015': 'Room 12: #', 'Zimmer 4 - 711 438332': 'Zimmer 4 - #', 'Room 12 - 555-0147': 'Room 12 - #', 'Building 75 - 6123 4083 10115': 'Building 75 - #',
    'Room 12: 91368 42411 10115': 'Room 12: #', '711 438332 70173 Stuttgart': '# 70173 Stuttgart',
  })) assert.equal(scan(line), wanted, line);
});

test('counts, sizes, tables, ranges and order numbers in two groups stay', () => {
  for (const line of ['171 2431424 big.log', '171 2431424 total', '  7421 294331 README.md', 'Table 3 - 512 1048576', 'Table 3: 120 5000000', 'Table 7: 1501 250312', 'Table 4 - 250-1275', 'Order 171 2431424', 'Part 171-2431424', '171-2431424-1234567',
    'Room 12 - 20240131 0900', 'Room 12 - 2024-07-10', 'Room 101 - 12.50', 'Floor 3 - 120 200 340', 'Room 3, 20 40 60 80', 'House 12 - 325 000 000', 'Door 5: 850 1230 1675', 'Size 171 2431424', '171 2431424 bytes',
    '171 2431424\n180 2551200\n190 2500100\n141 2600300\n171 2700400', 'Version 1.2.3, table 4: 12 345 678']) assert.equal(scan(line), line);
});

test('Text Redactor hides a group that looks like a German postcode, unless the area code behind it belongs to that place', () => {
  for (const [line, wanted] of Object.entries({
    'Building 75 - 99198 03404 10115': 'Building 75 - [phone]', '99198 03404 8000 Aarhus': '[phone] Aarhus', '71234 03404 10115': '[phone]', '7766 012345 10115': '[phone]', '９９１９８ ０３４０４ １０１１５': '[phone]',
    '69115 06221 54321': '69115 [phone]', '80331 08912 34567': '80331 [phone]', '99084 03612 34567': '99084 [phone]', '10115 03404 99198': '10115 [phone]',
  })) assert.equal(redact(line), wanted, line);
  assert.equal(scan('65432 01234 56789 80331'), '#');
});

const lines = {
  'Order 171 2431424': 'Order #', '91135 39865 10115': '#', 'Kim 3125550147': 'Kim #', 'in 10115 Berlin': 'in # Berlin', '101 Reykjavík': '# Reykjavík', 'SW1A 1AA, K1A 0B6, 1234 AB': '#, #, #', 'QQ 12 34 56 C': '#',
  'ID 12, customer no. 7, order AB-17': 'ID #, customer no. #, order #', 'passport C01X00T47, INV_17_42A': 'passport #, #', '19900101-1234': '#', '12.345.678': '#', '٢٠ ٧٩٤٦ ٠٩٥٨': '#', '𝟎𝟏𝟕𝟏 𝟐𝟑𝟒': '#', '3 12 25 33 41 49': '#', '4294967295': '#', '1984-07-10-1234': '#', '612 345 678 people': '# people',
  // What the way of writing explains
  'On 2024-07-10 at 10:30, 5 people paid $1,200.50 for 12 kg.': 0, '10.07.2024, 10 July 2024, July 10, 2024 and März 2024': 0, '2024-07-10T10:30:15.123Z +0200': '2024-07-10T10:30:15.123Z #', '3.14, 1,234,567 and 45%, 1024x768, 1990s, 25000 kB': 0,
  'chapter 3, page 12, room 5': 0, 'COVID-19, MP3, H2O, A4': 0,
};
test('with the choice on, every number that the text does not explain is hidden in both tools', async () => {
  for (const [line, wanted] of Object.entries(lines)) {
    const [one, two] = [await scanner(line, { uncertain: true }), await redactor(line, { uncertain: true })];
    assert.equal(one.text.replace(/\[[A-Z]+\]/g, '#'), wanted || line, `PII Scanner: ${line}`);
    assert.equal(two.text.replace(/\[[a-z]+\]/g, '#'), wanted || line, `Text Redactor: ${line}`);
  }
});

test('the result says how many numbers were hidden because of the choice, and offers it when it is off', async () => {
  const input = 'Order 171 2431424, 10115 Berlin, ada1234@example.org, +49 171 2345678', off = await scanner(input), on = await scanner(input, { uncertain: true });
  assert.equal(off.text, 'Order 171 2431424, 10115 Berlin, [EMAIL], [PHONE]');
  assert.deepEqual([off.offer, on.offer], [{ values: { uncertain: true, redact: true }, label: 'Hide the 2 uncertain numbers too' }, undefined]);
  assert.ok(off.notes.includes('2 numbers that could be phone numbers, cards, postcodes or IDs stay readable. Switch on “Hide uncertain numbers too” to hide them.'));
  assert.equal(on.text, 'Order [NUMBER], [NUMBER] Berlin, [EMAIL], [PHONE]');
  assert.deepEqual(on.stats, { Matches: 4, Email: 1, Phone: 1, 'Uncertain numbers': 2 });
  assert.match(on.notes[0], /^2 uncertain numbers were hidden as \[NUMBER\]\./);
  assert.deepEqual((await scanner(input, { uncertain: true, redact: false })).table.rows.filter(([type]) => type === 'Uncertain number').map(([, value]) => value), ['171 2431424', '10115']);
  // Without the field, as in links and recipes of 1.2.0
  const left = await redactor(input);
  assert.equal(left.text, 'Order [phone], 10115 Berlin, [email], [phone]');
  assert.equal(left.note, 'One number that could be a phone number, card, postcode or ID stays readable. Switch on “Hide uncertain numbers too” to hide it.');
  assert.deepEqual(left.offer, { values: { uncertain: true }, label: 'Hide the uncertain number too' });
  // Who keeps the phone numbers knows that numbers stay.
  assert.equal(await redactor(input, { phones: false }), 'Order 171 2431424, 10115 Berlin, [email], +49 171 2345678');
  const hidden = await redactor(input, { uncertain: true, emails: false, names: 'Berlin' });
  assert.equal(hidden.text, 'Order [phone], [number] [redacted], ada1234@example.org, [phone]');
  assert.deepEqual([hidden.stats, /^One uncertain number was hidden as \[number\]\./.test(hidden.note)], [{ 'Uncertain numbers': 1 }, true]);
  assert.match((await scanner('Ada, page 3', { uncertain: true })).notes[0], /^No uncertain numbers were found\./);
  for (const [tools, id] of [[security, 'pii-scanner'], [text, 'text-redactor']]) assert.equal(tools[id].fields.find((field) => field.id === 'uncertain').value, false);
});

test('with the choice on, no phone number, card, account or social security number of the made-up texts stays', async () => {
  for (const { text: marked } of makeCorpus(11).filter(({ tool }) => tool === 'pii').filter((_, i) => i % 6 === 0)) {
    const { plain, marks } = readMarks(marked);
    for (const { text: out } of [await scanner(plain, { uncertain: true }), await redactor(plain, { uncertain: true })]) for (const [start, end] of marks) if (/\d{4}/.test(plain.slice(start, end))) assert.ok(!out.includes(plain.slice(start, end)), out);
  }
});

test('the search for uncertain numbers grows with the length of the text', async () => {
  const { findPossible } = await import('../../src/shared/possible-numbers.js');
  for (const part of ['1234 56-78, ', '+(', '1 2 3 ', 'a-', '1,234,', '1.']) {
    const before = processorTime();
    findPossible(part.repeat(100000 / part.length));
    assert.ok(processorTime() - before < 5000, part);
  }
});
