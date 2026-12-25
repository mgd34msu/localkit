// What a second look at the choice "Hide uncertain numbers too" and at numbers in two groups found: figures and order numbers taken for phone numbers,
// postcodes, plates and named numbers that stayed readable, and a note that named what the choice does not hide.
import assert from 'node:assert/strict';
import test from 'node:test';
import { processorTime } from './processor-time.mjs';
import { redact } from '../../src/shared/extract.js';
import { findPersonalData } from '../../src/shared/personal-data.js';
import { findPossible } from '../../src/shared/possible-numbers.js';
import { tools as security } from '../../src/tools/security.js';
import { tools as text } from '../../src/tools/text.js';

const scan = (line) => findPersonalData(line).reduceRight((rest, { start, end }) => `${rest.slice(0, start)}#${rest.slice(end)}`, line);
const scanner = (input, values) => security['pii-scanner'].run({ input, redact: true, ...values }, { progress() {} });
const redactor = (input) => text['text-redactor'].run({ input, names: '', emails: true, phones: true, cards: true, uncertain: true }, {});

test('PII Scanner leaves figures, tables and order numbers in two groups, as 1.2.0 did', () => {
  for (const line of ['Files Bytes\n171 2431424', 'Files and bytes:\n171 2431424', 'Total\n171 2431424', 'Population 171 2431424', 'Visitors and page views: 171 2431424', 'Einwohner 171 2431424',
    'Bestellnummer 171 2431424', 'PO 171-2431424', 'P.O. 7700-123456', 'Job 160-3784100', 'Document 160-3784100', 'Contract 7421-294331', 'Lieferschein 171-2431424', 'Aktenzeichen 171-2431424',
    'Store 12 - 250 1245300', 'Store 12: 250 1245387\nStore 13: 261 1300254\nStore 14: 240 1100921', 'Apartment 4, 120 450500',
    '15 123456 2024 March', '171 2431424 1024 Total', '7421 294331 5000 Units', '250 1245300 5000 Euro', 'Revenue 45 235100 2023 Report']) assert.equal(scan(line), line);
});

test('the numbers in two groups that the words around them explain are still hidden', () => {
  for (const [line, wanted] of Object.entries({
    'Table 22 - 171 2431424': 'Table 22 - #', 'Ada Lovelace 160-3784100': 'Ada Lovelace #', 'Kontaktnummer 171 2431424': 'Kontaktnummer #', 'Phones\n171 2431424': 'Phones\n#', 'Room 12: 87 1983015\nRoom 13: 87 1983016\nRoom 14: 87 1983017': 'Room 12: #\nRoom 13: #\nRoom 14: #',
    'Room 1: 171 2431424\nRoom 2: 160 3784100\nRoom 3: 151 1234567': 'Room 1: #\nRoom 2: #\nRoom 3: #', '711 438332 70173 Stuttgart': '# 70173 Stuttgart',
  })) assert.equal(scan(line), wanted, line);
});

test('Text Redactor knows the area codes around more German postcodes', () => {
  for (const line of ['92318 09181 12345', '96515 03675 12345', '74889 07261 12345', '86899 08191 12345', '89312 08221 12345', '95643 09631 12345']) assert.equal(redact(line), `${line.slice(0, 5)} [phone]`);
  assert.equal(redact('99198 03404 10115'), '[phone]');
});

const hidden = {
  'sw1a 1aa, k1a 0b6, m1 2pt': '#, #, #', 'SW1A\u00a01AA': '#', 'GIR 0AA': '#', 'DNI 12345678 B': 'DNI # B', 'M-AB 123, AB12 CDE, AB 123 CD': '#, #, #', '00:1A:2B:3C:4D:5E': '#',
  'CVC 263, PIN 881, PLZ 101': 'CVC #, PIN #, PLZ #', 'ext. 123': 'ext. #', 'Ticket 1.234, customer no. 12,345': 'Ticket #, customer no. #', 'Kundennummer 4.711': 'Kundennummer #',
  '0\ufe0f\u20e31\ufe0f\u20e37\ufe0f\u20e31\ufe0f\u20e3': '#', '\u2070\u00b9\u2077\u00b9 \u00b2\u2074\u00b3': '#', '100 臺北市': '# 臺北市',
};
const kept = ['Order 2 kg rice', 'order 5,000 people', 'case 10:30', 'a4 2nd, mp3 4th', 'cost 12.50 or 1,234', '25 m² and 10³', '250 Einwohner', '½ ¼ cup', 'Ticket 12.50 €'];
test('with the choice on, small postcodes, plates and numbers behind a word such as "Ticket" are hidden too', async () => {
  for (const [line, wanted] of [...Object.entries(hidden), ...kept.map((line) => [line, line])]) {
    assert.equal((await scanner(line, { uncertain: true })).text.replace(/\[[A-Z]+\]/g, '#'), wanted, `PII Scanner: ${line}`);
    assert.equal((await redactor(line)).text.replace(/\[[a-z]+\]/g, '#'), wanted, `Text Redactor: ${line}`);
  }
});

test('the note of PII Scanner names only numbers that its button hides', async () => {
  const { notes, offer } = await scanner('Paid 8 313 577 kr');
  assert.deepEqual([notes.length, offer], [1, undefined]);
  const both = await scanner('Paid 8 313 577 kr, order 171 2431424');
  assert.equal(both.notes[0], 'Not counted as personal data, but possibly a phone number or card: “171 2431424”.');
  assert.equal(both.offer.label, 'Hide the uncertain number too');
});

test('the search for uncertain numbers stays quick in long runs of letters', () => {
  for (const part of ['nummer', 'id-', '1\ufe0f\u20e3', '\u00b9 ', '1A:']) {
    const before = processorTime();
    findPossible(part.repeat(100000 / part.length));
    assert.ok(processorTime() - before < 5000, part);
  }
});
