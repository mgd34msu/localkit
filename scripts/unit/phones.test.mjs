// Phone, card and account numbers in texts: what Text Redactor hides and what Extract Phone Numbers lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import './asset-urls.mjs';
import { plainDigits } from '../../src/shared/extract-phones.js';
import { findPhones, redact } from '../../src/shared/extract.js';
import { findPersonalData } from '../../src/shared/personal-data.js';
import { processorTime } from './processor-time.mjs';

const phones = (text) => findPhones(text).map((phone) => phone.text);
// Each line: what Text Redactor makes of it, and the phone numbers that are listed.
function compare(cases) {
  for (const [line, [hidden, ...listed]] of Object.entries(cases)) {
    assert.equal(redact(line, {}), hidden, line);
    assert.deepEqual(phones(line), listed, line);
  }
}
let seed = 1;
const random = (below) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % below; };
const written = (layout) => layout.replace(/[NX]/g, (sign) => (sign === 'N' ? 2 + random(8) : random(10)));

test('digits without separators behind a phone word or in a link are phone numbers, time stamps and ids are none', () => {
  compare({
    'WhatsApp 5511912345678, Mobil 4917612345678, phone 8613800138000, Phone 1712345678': ['WhatsApp [phone], Mobil [phone], phone [phone], Phone [phone]', '5511912345678', '4917612345678', '8613800138000', '1712345678'],
    'https://wa.me/5511987654321': ['https://wa.me/[phone]', '5511987654321'], 'tel:5511987654321': ['tel:[phone]', '5511987654321'], 'https://api.whatsapp.com/send?phone=5511912345678': ['https://api.whatsapp.com/send?phone=[phone]', '5511912345678'],
    '"phone": "5511912345678"': ['"phone": "[phone]"', '5511912345678'], 'Mobil Anna 4917612345678': ['Mobil Anna [phone]', '4917612345678'], 'Phone (work): 1712345678': ['Phone (work): [phone]', '1712345678'], 'call me at 1712345678': ['call me at [phone]', '1712345678'],
    'Tel: 12345678': ['Tel: [phone]', '12345678'], 'Phone 98765432': ['Phone [phone]', '98765432'], 'Tlf 22334455': ['Tlf [phone]', '22334455'], 'Tel: 5551234': ['Tel: [phone]', '5551234'], 'Tel: 12345678, 87654321 / 5551234': ['Tel: [phone], [phone] / [phone]', '12345678', '87654321', '5551234'],
    'Phone 12345678 10115 Berlin': ['Phone [phone] 10115 Berlin', '12345678'], '电话 12345678': ['电话 [phone]', '12345678'], 'Телефон: 5551234': ['Телефон: [phone]', '5551234'], 'τηλ. 22334455': ['τηλ. [phone]', '22334455'], '전화 5551234': ['전화 [phone]', '5551234'], 'Teléfono 12345678': ['Teléfono [phone]', '12345678'], 'Telefonnummer: 12345678': ['Telefonnummer: [phone]', '12345678'], '电话号码：12345678': ['电话号码：[phone]', '12345678'], 'mobile_number=98765432': ['mobile_number=[phone]', '98765432'],
  });
  // With the check digit of a card as well, but listed in any case
  assert.deepEqual(phones('https://wa.me/4915112345678 Telefon 4915112345678'), ['4915112345678', '4915112345678']);
  for (const line of ['ts 1712345678901', 'ts 1712345678', 'last call 1712345678901', 'call at 1712345678901', 'phone_id: 1712345678901', 'phone_verified_at: 1712345678', 'telemetry 12345678', 'calls 12345678', 'phone order 12345678', 'id 12345678', '4912345678903', 'CEP: 22041080', 'user 12345678 5551234567890']) compare({ [line]: [line] });
});

test('an account number touches text of a script without spaces', () => {
  compare({
    '银行账号DE89370400440532013000，IBAN DE89370400440532013000': ['银行账号[account]，IBAN [account]'], '口座DE89370400440532013000': ['口座[account]'], 'счётDE89370400440532013000': ['счёт[account]'], '账号DE89 3704 0044 0532 0130 00': ['账号[account]'],
    'XDE89370400440532013000': ['XDE89370400440532013000'], '1DE89370400440532013000': ['1DE89370400440532013000'],
  });
});

test('24/7 behind a phone number is no part of it', () => {
  compare({
    'Hotline 0800 123 4567 24/7': ['Hotline [phone] 24/7', '0800 123 4567'], '+13125550147 24/7': ['[phone] 24/7', '+13125550147'], '300 1234567 24/7': ['[phone] 24/7', '300 1234567'], '+49 30 1234567 24/7': ['[phone] 24/7', '+49 30 1234567'],
    '0800 1234567 (24/7)': ['[phone] (24/7)', '0800 1234567'], '0800 123 4567-24/7': ['[phone]-24/7', '0800 123 4567'], '0800 123 4567, 24/7': ['[phone], 24/7', '0800 123 4567'], '24/7 0800 123 4567': ['24/7 [phone]', '0800 123 4567'], '1-800-555-0199 24/7': ['[phone] 24/7', '1-800-555-0199'],
    '0800 123 4567 24 h': ['[phone] 24 h', '0800 123 4567'], '0800 123 4567 24h': ['[phone] 24h', '0800 123 4567'], '444 1 234 7/24': ['[phone] 7/24', '444 1 234'], '0212 345 67 89 7/24': ['[phone] 7/24', '0212 345 67 89'], '312 555 0147 24 hours': ['[phone] 24 hours', '312 555 0147'],
    '0171 1234 24': ['[phone]', '0171 1234 24'],
  });
});

test('a number filled up with zeros in front of a phone number does not keep it readable, the code of a country belongs to it', () => {
  compare({
    '00241 0171 1234672': ['00241 [phone]', '0171 1234672'], '00242 0171-1234567': ['00242 [phone]', '0171-1234567'], '00271 030 12345678': ['00271 [phone]', '030 12345678'], '00849 0171 1234567': ['00849 [phone]', '0171 1234567'], '00184 0171-4610152': ['00184 [phone]', '0171-4610152'], '00184 06 12 34 56 78': ['00184 [phone]', '06 12 34 56 78'],
    '00225 01 71 23 45 67': ['[phone]', '00225 01 71 23 45 67'], '00353 087 123 4567 10115': ['[phone] 10115', '00353 087 123 4567'], '00351 912 345 678 10115': ['[phone] 10115', '00351 912 345 678'], '00234 0803 123 4567': ['[phone]', '00234 0803 123 4567'], '00358 050 123 4567': ['[phone]', '00358 050 123 4567'], '0049 01517 1234567': ['[phone]', '0049 01517 1234567'], '00331 45 67 89 10': ['[phone]', '00331 45 67 89 10'],
  });
  for (let number = 10; number < 1000; number += 7) for (const phone of ['0171 1234567', '0171-1234567', '030 12345678', '06 12 34 56 78', '040 1234567', '09 1234 5678', '333 1234567']) for (const gap of [' ', '  ']) {
    const line = String(number).padStart(5, '0') + gap + phone;
    assert.doesNotMatch(redact(line, {}).slice(5), /\d/, line);
    assert.ok(phones(line).some((found) => found.endsWith(phone)), line);
  }
});

test('a phone number between an amount and another number is hidden and listed whole', () => {
  compare({
    'EUR 25 717.802.7947 10115 Berlin': ['EUR 25 [phone] 10115 Berlin', '717.802.7947'], 'EUR 25 480.960.1433 2024': ['EUR 25 [phone] 2024', '480.960.1433'], 'EUR 25 082-875-2835 2024': ['EUR 25 [phone] 2024', '082-875-2835'], 'EUR 25 664-218-530 42': ['EUR 25 [phone] 42', '664-218-530'], 'EUR 25 555.123.4567 10115 Berlin': ['EUR 25 [phone] 10115 Berlin', '555.123.4567'],
    '$1,299 555.123.4567 2024': ['$1,299 [phone] 2024', '555.123.4567'], '25,50 555.123.4567 2024': ['25,50 [phone] 2024', '555.123.4567'], '25,50 € 958-876-566 2024': ['25,50 € [phone] 2024', '958-876-566'], '$45 030/3183573': ['$45 [phone]', '030/3183573'],
    'EUR 25 011 15-3592-8597': ['EUR 25 [phone]', '011 15-3592-8597'], '021 072 683 90210': ['[phone] 90210', '021 072 683'], 'EUR 12 500 812 3456 7890': ['EUR 12 500 [phone]', '812 3456 7890'], 'EUR 25,00 0171 1234567\nEUR 404 812 4410 1400\n5\tEUR 25 612 345 678': ['EUR 25,00 [phone]\nEUR 404 [phone]\n5\tEUR 25 [phone]', '0171 1234567', '812 4410 1400', '612 345 678'], 'Ada,$450,312-555-0147 42': ['Ada,$450,[phone] 42', '312-555-0147'],
  });
  assert.equal(redact('since 2019 6307 8557', {}), 'since 2019 [phone]');
  // Whatever the digits are, none of the phone number stays readable. Which digits belong to it cannot always be told.
  let listed = 0, lines = 0;
  const open = [];
  for (const lead of ['EUR 25 ', '$1,299 ', '25,50 ', '25,50 € ', 'CHF 120 ']) for (const tail of [' 10115 Berlin', ' 2024', ' 42']) for (const layout of ['NXX.NXX.XXXX', '0NX-NXX-XXXX', 'NXX NXX XXXX', 'NXX NXX XXX', '0NXX NXXXXXX', '0N NX XX XX XX', '0NX NXX XX XX', '(NXX) NXX-XXXX', '+49 171 NXXXXXX']) for (let i = 0; i < 40; i += 1) {
    const phone = written(layout), line = lead + phone + tail, shown = redact(line, {});
    let from = 0, end = 0;
    while (from < lead.length && shown[from] === line[from]) from += 1;
    while (end < tail.length && shown.at(-1 - end) === line.at(-1 - end)) end += 1;
    if (/\d/.test(shown.slice(from, shown.length - end))) open.push(`${line}: ${shown}`);
    listed += phones(line).includes(phone);
    lines += 1;
  }
  assert.deepEqual(open, []);
  assert.ok(listed > lines * 0.65, `${listed} of ${lines} phone numbers listed exactly`);
});

test('amounts with full stops between the thousands are no phone numbers', () => {
  for (const line of ['Umsatz 1.234.567,89 €', '€ 1.234.567,89', '€1.234.567,89', '1.234.567,89 EUR', 'EUR1.234.567,89', '1.234.567,89', '1.234.567 €', '1.234.567,- €', 'Rp 12.500.000', 'Rp12.500.000', 'R$ 1.234.567,89', '3.500.000 VND', '12.237.700.479,00 €', 'Kunde 12.237.700.479.375,00 €', '12,237,700,479,375.00 €', '612.345.678 €']) compare({ [line]: [line] });
  compare({
    // The sign belongs to the other number, and the comma begins the next cell.
    '612.345.678 €25': ['[phone] €25', '612.345.678'], '25 € 612.345.678': ['25 € [phone]', '612.345.678'], '612.345.678,25': ['[phone],25', '612.345.678'], '34.612.345.678,25': ['[phone],25', '34.612.345.678'], 'TEL612.345.678': ['TEL[phone]', '612.345.678'],
    '1.234.567,89 0171 1234567': ['1.234.567,89 [phone]', '0171 1234567'], '€95.531,11 93924-6042': ['€95.531,[phone]', '11 93924-6042'], 'Tel: 12345678, Umsatz 1.234.567,89 €': ['Tel: [phone], Umsatz 1.234.567,89 €', '12345678'],
  });
});

test('decimal numbers below one are no phone numbers', () => {
  for (const line of ['step 0.000000123', '0.0123456', '0.123456789', 'lat 0.1234567 lon 51.5074123', '3.1415926535', 'Tel: 0.0123456']) compare({ [line]: [line] });
  compare({ '0171.1234567': ['[phone]', '0171.1234567'], 'step 0.0123456 0171 1234567': ['step 0.0123456 [phone]', '0171 1234567'] });
});

test('digits of other scripts count, and the result keeps them as they were written', () => {
  compare({
    '電話 ０９０－１２３４－５６７８, هاتف ٠٥٠ ١٢٣ ٤٥٦٧': ['電話 [phone], هاتف [phone]', '０９０－１２３４－５６７８', '٠٥٠ ١٢٣ ٤٥٦٧'], 'फोन ९८७६५ ४३२१०': ['फोन [phone]', '९८७६५ ४३२१०'], 'تلفن ۰۲۱-۸۸۸۸۱۲۳۴': ['تلفن [phone]', '۰۲۱-۸۸۸۸۱۲۳۴'], 'โทร ๐๒ ๑๒๓ ๔๕๖๗': ['โทร [phone]', '๐๒ ๑๒๓ ๔๕๖๗'],
    '电话（010）12345678': ['电话[phone]', '（010）12345678'], '+８１ ９０ １２３４ ５６７８': ['[phone]', '+８１ ９０ １２３４ ５６７８'], 'IBAN：ＤＥ８９ ３７０４ ００４４ ０５３２ ０１３０ ００ x': ['IBAN：[account] x'],
    'سنة ٢٠٢٤/٠١/٠٥': ['سنة ٢٠٢٤/٠١/٠٥'], '１２３ 個': ['１２３ 個'],
  });
  assert.equal(redact('card ４１１１ １１１１ １１１１ １１１１, ٤١١١ ١١١١ ١١١١ ١١١١', {}), 'card [card], [card]');
  assert.equal(plainDigits('٠١٩ ۰۵۹ ०५९ ๐๕๙ ０５９ é 𝟏 \u3000－'), '019 059 059 059 059 é 𝟏  -');
  // Every digit of the first plane has its value: each script has ten in a row.
  const digits = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code)).filter((char) => /\p{Nd}/u.test(char));
  assert.equal(digits.map(plainDigits).join(''), '0123456789'.repeat(digits.length / 10));
});

test('5,000 rows with amounts, phone words and other scripts are read quickly', () => {
  const rows = { word: 'Mobil 4917612345678, 12345678', amount: 'EUR 25 717.802.7947 10115, 1.234.567,89 €', zeros: '00241 0171 1234672', script: 'هاتف ٠٥٠ ١٢٣ ٤٥٦٧' };
  for (const row of Object.values(rows)) redact(`${row}\n`.repeat(200), {});
  for (const [name, row] of Object.entries(rows)) {
    const text = `${row}\n`.repeat(5000), start = processorTime();
    redact(text, {});
    const time = processorTime() - start;
    assert.ok(time < 4000, `${name}: ${Math.round(time)} ms`);
  }
});

test('an extension, the 8 dialled in Belarus and the number of a row do not tear a phone number', () => {
  compare({
    '138 0013 8000-12': ['[phone]', '138 0013 8000-12'], '手机 138 0013 8000-1234': ['手机 [phone]', '138 0013 8000-1234'], '139 1234 5678-123': ['[phone]', '139 1234 5678-123'], '138 0013 8000-12 139 1234 5678': ['[phone] [phone]', '138 0013 8000-12', '139 1234 5678'], '138 0013 8000 12': ['[phone] 12', '138 0013 8000'],
    'Call 8 029 491 19 11 now': ['Call [phone] now', '8 029 491 19 11'], '8 (029) 491-19-11': ['[phone]', '8 (029) 491-19-11'], '8 017 200 12 34': ['[phone]', '8 017 200 12 34'], '8 029 4911911': ['[phone]', '8 029 4911911'], '8 0162 12-34-56': ['[phone]', '8 0162 12-34-56'], '8 (0162) 123456': ['[phone]', '8 (0162) 123456'], '8 (057) 234-56-78': ['[phone]', '8 (057) 234-56-78'],
    '8 727 250 12 34 10:00': ['[phone] 10:00', '8 727 250 12 34'], '8 800 555 35 35 24/7': ['[phone] 24/7', '8 800 555 35 35'],
    // Row 8 of a list of numbers in Switzerland and Finland, and "8)" in front of one in Ukraine
    '8 079 123 45 67': ['8 [phone]', '079 123 45 67'], '7 044 668 18 00': ['7 [phone]', '044 668 18 00'], '8 050 1234988': ['8 [phone]', '050 1234988'], '8)  067 123 93 14': ['8)  [phone]', '067 123 93 14'],
    '08-138 1234 5075': ['08-[phone]', '138 1234 5075'], '01-139 1234 5075 10115 Berlin': ['01-[phone] 10115 Berlin', '139 1234 5075'], '012-187 9920 1998': ['[phone] 1998', '012-187 9920'],
  });
});

test('a date in front of a phone number is no phone number', () => {
  compare({
    '2024-01-05-0171 1234567': ['2024-01-05-[phone]', '0171 1234567'], '2024-01-05-030 123456 2024': ['2024-01-05-[phone] 2024', '030 123456'], '2024-01-05-138 1234 5678': ['2024-01-05-[phone]', '138 1234 5678'], '2024-01-05-555-123-4567': ['2024-01-05-[phone]', '555-123-4567'],
  });
});

test('thousands that are also the code of a country belong to the amount, also at the start of a line', () => {
  compare({
    '$2,350 415 555 0132': ['$2,350 [phone]', '415 555 0132'], '$27,966 138 7304 1925': ['$27,966 [phone]', '138 7304 1925'], 'Ada $2,350 415 555 0132': ['Ada $2,350 [phone]', '415 555 0132'], 'x\n$2,350 415 555 0132': ['x\n$2,350 [phone]', '415 555 0132'], '$1,350 612 345 678': ['$1,350 [phone]', '612 345 678'],
    // The number has as many digits as one in Kenya and Saudi Arabia.
    'Ada,$450,254 712 769 745': ['Ada,$450,[phone]', '254 712 769 745'], '$450,966 52 916 0762': ['$450,[phone]', '966 52 916 0762'],
    '$5 030/123456': ['$5 [phone]', '030/123456'], 'costs $5 064/123-4567': ['costs $5 [phone]', '064/123-4567'], '$5 000/123': ['$5 000/123'],
  });
});

test('a single digit and one more number beside a phone number, numbers of mixed lengths', () => {
  compare({
    'no 5 9 8368 1131 42': ['no 5 [phone] 42', '9 8368 1131'], 'no 5 9 8368 1131 10115 Berlin': ['no 5 [phone] 10115 Berlin', '9 8368 1131'], 'CHF 120 011 15-4606-9859': ['CHF 120 [phone]', '011 15-4606-9859'], '+966 52 916 0762 10115 Berlin': ['[phone] 10115 Berlin', '+966 52 916 0762'],
    'Tel. 48 32 0 96': ['Tel. [phone]', '48 32 0 96'], '22 12 72 05 1': ['[phone]', '22 12 72 05 1'], '1 23 45 67 89': ['[phone]', '1 23 45 67 89'],
  });
  for (const line of ['48 32 0 96', '9 31 886 32', '21 53 0 88', 'items 4 18 652 36', '3 7 11 18 25 39 00813']) compare({ [line]: [line] });
});

test('an account number in small letters counts in groups of four or with the right check digits', () => {
  compare({ 'at611904300234573201': ['[account]'], 'at61 1904 3002 3457 3201': ['[account]'], 'at 62 1904 3002 3457 3201': ['[account]'], 'at621904300234573201': ['at621904300234573201'] });
});

test('the code of a country or an area in front of a hyphen with spaces belongs to the phone number, a room or row number does not', () => {
  compare({
    'Tel 49 - 171 1234567': ['Tel [phone]', '49 - 171 1234567'], 'WhatsApp 11 - 98765-4321': ['WhatsApp [phone]', '11 - 98765-4321'], 'Phone: 44 - 20 7946 0958': ['Phone: [phone]', '44 - 20 7946 0958'], 'Tel. 7 - 912 345-67-89': ['Tel. [phone]', '7 - 912 345-67-89'],
    'Fax 33 - 6 12 34 56 78': ['Fax [phone]', '33 - 6 12 34 56 78'], 'Tel. 86 - 138 1234 5678': ['Tel. [phone]', '86 - 138 1234 5678'], 'Tel. 52 - 312 867-5309': ['Tel. [phone]', '52 - 312 867-5309'], '49 - 171 1234567': ['[phone]', '49 - 171 1234567'], '11 - 98765-4321': ['[phone]', '11 - 98765-4321'], '49 - 171 1234567 10115 Berlin': ['[phone] 10115 Berlin', '49 - 171 1234567'],
    'Room 12 - 206 555-0147': ['Room 12 - [phone]', '206 555-0147'], 'Room 44 - 20 7946 0958': ['Room 44 - [phone]', '20 7946 0958'], 'Suite 11 - 98765-4321': ['Suite 11 - [phone]', '98765-4321'], 'id 49 - 171 1234567': ['id 49 - [phone]', '171 1234567'], 'Phone list, row 12 - 206 555-0147': ['Phone list, row 12 - [phone]', '206 555-0147'],
    '1042 - 312 867-5309': ['1042 - [phone]', '312 867-5309'], '12 - 312 867-5309': ['12 - [phone]', '312 867-5309'], 'Tel. 12 - 0171 1234567': ['Tel. 12 - [phone]', '0171 1234567'], '55 - 1-786-284-8283': ['55 - [phone]', '1-786-284-8283'],
    '57 - 011 1234-0355 - 29545': ['57 - [phone] - 29545', '011 1234-0355'], '03415 - 011 1234-2051 - 219': ['03415 - [phone] - 219', '011 1234-2051'], '16 - 011 1234-0206 - 16184': ['16 - [phone] - 16184', '011 1234-0206'],
  });
  for (const label of ['Tel. ', 'Phone: ', 'WhatsApp ', 'Fax: ']) for (const layout of ['11 - 9XXXX-XXXX', '49 - 171 NXXXXXX', '44 - 20 7XXX XXXX', '91 - 9XXXX XXXXX', '33 - 6 XX XX XX XX', '43 - 664 NXXXXXX', '7 - 912 XXX-XX-XX', '39 - 347 NXXXXXX']) for (let i = 0; i < 10; i += 1) {
    const phone = written(layout);
    compare({ [label + phone]: [`${label}[phone]`, phone] });
  }
});

test('00 and 011 are a prefix only in front of the code of a country', () => {
  compare({
    'Tel. 011 1234-2059 614 94 17 69 x': ['Tel. [phone] [phone] x', '011 1234-2059', '614 94 17 69'], '011 1234-5456 22 12 36 01': ['[phone] [phone]', '011 1234-5456', '22 12 36 01'], '2221 6229 2526 8310  067 123 00 87 55 1234 6122  82': ['[card]  [phone] [phone]  82', '2221 6229', '2526 8310', '067 123 00 87', '55 1234 6122'],
    '0099499   00 33 6 00 72 57 91   00 33 6 80 99 63 21   00 33 6 47 08 65 65': ['0099499   [phone]   [phone]   [phone]', '00 33 6 00 72 57 91', '00 33 6 80 99 63 21', '00 33 6 47 08 65 65'],
    '011 1 312 555 0147': ['[phone]', '011 1 312 555 0147'], '011 44 20 7946 0958': ['[phone]', '011 44 20 7946 0958'], '00 49 171 1234567': ['[phone]', '00 49 171 1234567'], '0011 61 412 345 678': ['[phone]', '0011 61 412 345 678'],
  });
});

test('years, postcodes and numbers in front and behind are no part of a phone number', () => {
  compare({
    '2003 532 123 64 44 1993': ['2003 [phone] 1993', '532 123 64 44'], '#17 912 320 816 10115 Berlin': ['#17 [phone] 10115 Berlin', '912 320 816'], 'EUR 817 067 123 53 29 170': ['EUR 817 [phone] 170', '067 123 53 29'], '05 0532 123 92 15': ['05 [phone]', '0532 123 92 15'], '2024 (21) 2386-8937 10115 Berlin': ['2024 [phone] 10115 Berlin', '(21) 2386-8937'],
    '04-07700 900 009': ['04-[phone]', '07700 900 009'], 'Apt 3 312 867-5309': ['Apt 3 [phone]', '312 867-5309'], '7. (450) 873-9568': ['7. [phone]', '(450) 873-9568'], 'EUR 1.250,00 0800 554 6378 90210': ['EUR 1.250,00 [phone] 90210', '0800 554 6378'], 'since 2019 33 94 07 91 10115 Berlin': ['since 2019 [phone] 10115 Berlin', '33 94 07 91'], '02 051 2141': ['[phone]', '02 051 2141'], '07401 098 204': ['[phone]', '07401 098 204'], '020 7403 2023': ['[phone]', '020 7403 2023'],
  });
  assert.deepEqual(phones('01283 0812 3456 2719 2024'), ['0812 3456 2719']);
  assert.doesNotMatch(redact('01283 0812 3456 2719 2024', {}).slice(5), /\d/);
});

test('a card that is none hides the rest of the phone number that it cuts', () => {
  assert.equal(redact('Paid 9 1234 3962 8123 3036', {}), 'Paid [card]');
  // The last two groups and the local number behind them have the check digit of a card by chance.
  compare({ '311 693 0527 9614763': ['[phone]', '311 693 0527'], '512 762 0171 4621191 paid': ['[phone] paid', '512 762 0171'] });
  assert.equal(redact('x 4111 1111 1111 1111 9', {}), 'x [card] 9');
});

test('marks, scores and ports behind their word stay, phone numbers behind it do not', () => {
  for (const line of ['Scores 98 87 76 91 88', 'Grades 98 87 76 91', 'Marks 81 72 93 64 55', 'Results: 98 87 76 91 88', 'Points 100 98 87 76', 'ports 80 443 8080 8443', 'ports 22 80 443 8080 8443', 'ports 8080 8443 9090', 'SIM card slots 1024 2048 4096 8192']) compare({ [line]: [line] });
  compare({ 'Scores 555 123 4567': ['Scores [phone]', '555 123 4567'], 'Marks 012 345 678': ['Marks [phone]', '012 345 678'], 'Tel. Marks 98 87 76 91': ['Tel. Marks [phone]', '98 87 76 91'], 'port 49 151 1234 5679': ['port [phone]', '49 151 1234 5679'], 'ports 139 1234 5678': ['ports [phone]', '139 1234 5678'], 'Results 98 87 76 91, 0171 1234567': ['Results 98 87 76 91, [phone]', '0171 1234567'] });
});

test('an amount of thousands keeps the small numbers behind it, a phone number in the next cell is found', () => {
  for (const line of ['$1,200 45 60 80', 'Paid $1,200 45 60 80', 'Paid $1,500 45 60 80']) compare({ [line]: [line] });
  compare({ '$45,612 34 56 78': ['$45,[phone]', '612 34 56 78'], 'Ada,$45,900 12 34 56': ['Ada,$45,[phone]', '900 12 34 56'], '$1,350 612 34 56 78': ['$1,350 [phone]', '612 34 56 78'] });
});

test('dumps with 8 or 32 bytes in a row, groups of four bytes or addresses of four digits hold no phone numbers', () => {
  let state = 5;
  const bytes = Uint8Array.from({ length: 200 }, (_, i) => { state = (state * 1103515245 + 12345) & 0x7fffffff; return i % 3 ? 0 : (state >> 8) % 100; });
  const hex = (part) => Array.from(part, (byte) => byte.toString(16).padStart(2, '0'));
  const rows = (size, line) => { let all = ''; for (let at = 0; at < bytes.length; at += size) all += `${line(at, bytes.subarray(at, at + size))}\n`; return all; };
  const shown = (part) => Array.from(part, (byte) => (byte > 31 && byte < 127 ? String.fromCharCode(byte) : '.')).join('');
  const octal = (value, size) => value.toString(8).padStart(size, '0');
  const dumps = {
    'od -w8': rows(8, (at, part) => octal(at, 7) + Array.from({ length: part.length / 2 }, (_, i) => ` ${octal(part[i * 2] + part[i * 2 + 1] * 256, 6)}`).join('')) + octal(200, 7),
    'od -w32 -t x1': rows(32, (at, part) => `${octal(at, 7)} ${hex(part).join(' ')}`) + octal(200, 7),
    'xxd -g 4': rows(16, (at, part) => `${at.toString(16).padStart(8, '0')}: ${(hex(part).join('').match(/.{1,8}/g).join(' ')).padEnd(35)}  ${shown(part)}`),
    Wireshark: rows(16, (at, part) => `${at.toString(16).padStart(4, '0')}  ${`${hex(part.subarray(0, 8)).join(' ')}  ${hex(part.subarray(8)).join(' ')}`.padEnd(48)}   ${shown(part)}`),
  };
  for (const [name, dump] of Object.entries(dumps)) { assert.deepEqual(phones(dump), [], name); assert.equal(redact(dump, {}), dump, name); }
  // Customer numbers and rows beside phone numbers and cards are no addresses.
  for (const table of ['1000000 4111 1111 1111 1111\n1000001 5500 0000 0000 0004', '0001  06 12 34 56 78\n0002  06 12 34 56 79', '0010  06 12 34 56 78\n0015  06 12 34 56 79', '100000: 0171 1234567\n100008: 0171 1234568', '10000000 4111111111111111\n10000008 4111111111111111', '0000 4111 1111 1111 1111\n0008 4111 1111 1111 1111']) for (const row of redact(table, {}).split('\n')) assert.doesNotMatch(row.slice(8), /\d{2}/, table);
});

test('between other numbers, more phone numbers are listed whole and fewer digits stay readable', () => {
  let listed = 0, lines = 0;
  const open = [];
  for (const lead of ['', '05 ', 'since 2019 ', '2024 ', '08542 ', '$1,299 ', 'EUR 25 ']) for (const tail of ['', ' 2024', ' 105', ' 10115 Berlin', ' 24/7']) for (const layout of ['0532 123 NX XX', '0NX NXX XX XX', '+49 171 NXXXXXX', 'NXX NXX XXXX', '(0NX) NXX XXXX', '011 NXXX-XXXX']) for (let i = 0; i < 10; i += 1) {
    const phone = written(layout), line = lead + phone + tail, shown = redact(line, {});
    let from = 0, end = 0;
    while (from < lead.length && shown[from] === line[from]) from += 1;
    while (end < tail.length && shown.at(-1 - end) === line.at(-1 - end)) end += 1;
    if (/\d/.test(shown.slice(from, shown.length - end))) open.push(`${line}: ${shown}`);
    listed += phones(line).includes(phone);
    lines += 1;
  }
  assert.deepEqual(open, []);
  assert.ok(listed > lines * 0.7, `${listed} of ${lines} listed whole`);
});

test('short groups and whole numbers are found behind the phone words of every language', () => {
  for (const word of ['手机', '电话:', 'Celular', 'Cellulare:', 'Puhelin', 'τηλ.', 'هاتف', '전화', 'Gsm', 'Handynummer']) compare({
    [`${word} 48 32 0 96`]: [`${word} [phone]`, '48 32 0 96'], [`${word} 100 200 300 400`]: [`${word} [phone]`, '100 200 300 400'], [`${word} 1701234567`]: [`${word} [phone]`, '1701234567'], [`${word} Anna 4917612345678`]: [`${word} Anna [phone]`, '4917612345678'],
  });
  compare({ '电话号码12345678': ['电话号码[phone]', '12345678'], '전화번호는 1012345678': ['전화번호는 [phone]', '1012345678'], '電話番号は12345678': ['電話番号は[phone]', '12345678'] });
  for (const line of ['Headphones 100 200 300 400', 'iPhone 100 200 300 400', 'iPhone sizes 256 512 1024', 'Preis 100 200 300 400', 'microphone 48 32 0 96']) compare({ [line]: [line] });
});

test('no pieces of an account number are listed for countries that are not on the official list', () => {
  compare({
    'MA64 0115 1900 0001 2050 0053 4921': ['[account]'], 'SN08 SN01 0015 2000 0485 0000 3035': ['[account]'], 'DZ58 0002 1000 0111 3000 0005 70': ['[account]'], 'MA64 0115 1900 0001 2050 0053 4921 or 0171 1234567': ['[account] or [phone]', '0171 1234567'],
  });
  // With other check digits it may be anything.
  assert.notDeepEqual(phones('ML11 0115 1900 0001 2050 0053 4921'), []);
});

test('the number of a row with a zero stays out of a number that is dialled with 00 or 011', () => {
  compare({
    '01 0049 30 1234567': ['01 [phone]', '0049 30 1234567'], 'Row 01 0049 30 1234567': ['Row 01 [phone]', '0049 30 1234567'], '03 00 49 30 1234567': ['03 [phone]', '00 49 30 1234567'], '02 0033 6 12 34 56 78': ['02 [phone]', '0033 6 12 34 56 78'],
    '01 00 1 312 555 0147': ['01 [phone]', '00 1 312 555 0147'], '012 0049 30 1234567': ['012 [phone]', '0049 30 1234567'], '05 011 44 20 7946 0958': ['05 [phone]', '011 44 20 7946 0958'],
    // Here the zeros are digits like others.
    '06 00 33 61 23': ['[phone]', '06 00 33 61 23'], '06 00 49 30 12 10115': ['[phone] 10115', '06 00 49 30 12'], '020 0049 3012': ['[phone]', '020 0049 3012'], '090-0082-9132 2024': ['[phone] 2024', '090-0082-9132'], '(03) 0046-3590 10115 Berlin': ['[phone] 10115 Berlin', '(03) 0046-3590'], '02 006 9932 10115 Berlin': ['[phone] 10115 Berlin', '02 006 9932'],
    // No country has the code 003 42.
    '003 421 35 40 0170-0479765': ['[phone] [phone]', '003 421 35 40', '0170-0479765'],
  });
});

test('of phone numbers that have the check digit of a card together, no digits stay readable', () => {
  for (const line of ['138 5441 5438 0438 695 506', '11 95028-5665 0170 9631520', '6011 4593 8919 0184 089/280646', '138 8606 1814 10115']) assert.doesNotMatch(redact(line, {}), /\d/, line);
  compare({ '138 8606 1814 10115 Berlin': ['[card] Berlin', '138 8606 1814'] });
  // Numbers beside a card stay.
  for (const card of ['4111 1111 1111 1111', '4917 6100 0000 0000 003', '4222 2222 2222 2', '4222 222 222 222', '3782 822463 10005']) for (const line of [`74 ${card} 12/27`, `495 ${card} 12/27`, `${card} 12/27`]) assert.equal(redact(line, {}), line.replace(card, '[card]'), line);
});

test('a phone number is found in front of a hyphen with an amount, a year or a social security number, and behind a date', () => {
  compare({
    '0171 5703740-16.624 €': ['[phone]-16.624 €', '0171 5703740'], '0171-1272364-78.340 €': ['[phone]-78.340 €', '0171-1272364'], '090-1234-5812-87.723 €': ['[phone]-87.723 €', '090-1234-5812'], '0171-1272364-1.278.340,50 EUR': ['[phone]-1.278.340,50 EUR', '0171-1272364'], '0171-5703740-116.624': ['[phone]-116.624', '0171-5703740'],
    '2.500-3.500 €': ['2.500-3.500 €'], '612-345.678': ['[phone]', '612-345.678'],
    '2017-10-05-0412 397 929': ['2017-10-05-[phone]', '0412 397 929'], '2017-10-05-0412 397929': ['2017-10-05-[phone]', '0412 397929'], '2017-10-05-0412 backup': ['2017-10-05-0412 backup'], '2017-10-05-041233 12345': ['2017-10-05-041233 12345'],
    '044 668 53 98-2006': ['[phone]-2006', '044 668 53 98'], '089 605 984 81-2016': ['[phone]-2016', '089 605 984 81'], '06 12 34 56 78-2006': ['[phone]-2006', '06 12 34 56 78'], '416.371.2055-1994': ['[phone]', '416.371.2055'], '138 9459 2077-1986': ['[phone]', '138 9459 2077-1986'], 'in 2019-2024': ['in 2019-2024'],
    '0171-1254258-554-24-2735': ['[phone]-[phone]', '0171-1254258', '554-24-2735'], '030-12345678-554-24-2735': ['[phone]-[phone]', '030-12345678', '554-24-2735'],
  });
  const open = [];
  for (const layout of ['0NX NXX XX XX', '0NXX NXXXXXX', '0NXX-NXXXXXX', '0N XX XX XX XX', 'NXX.NXX.XXXX', '(NXX) NXX-XXXX', '+49 171 NXXXXXX', '09N-NXXX-XXXX']) for (const tail of ['-NX.XXX €', '-NXX.XXX EUR', '-5NN-NN-NNNN']) for (let i = 0; i < 40; i += 1) {
    const phone = written(layout), end = written(tail), shown = redact(phone + end, {});
    if (/\d/.test(tail.includes('.') ? shown.slice(0, -end.length) : shown)) open.push(`${phone}${end}: ${shown}`);
  }
  assert.deepEqual(open, []);
});

test('an amount without cents ends in front of a phone number', () => {
  compare({
    '25,- € 612 345 678 2024': ['25,- € [phone]', '612 345 678'], '99,- € 312.555.0147 10115 Berlin': ['99,- € [phone] 10115 Berlin', '312.555.0147'], '25.- CHF 612 345 678': ['25.- CHF [phone]', '612 345 678'], '25,50 € 613 098 909': ['25,50 € [phone]', '613 098 909'],
  });
  const open = [];
  for (const lead of ['25,- € ', '99,-- € ', '25,– € ', '€ 25,- ', '1.250,- EUR ', '25,50 € ']) for (const tail of ['', ' 2024', ' 10115 Berlin', ' 42']) for (const layout of ['NXX NXX XXX', 'NXX.NXX.XXXX', 'NXX 098 909', '0NXX NXXXXXX', 'NXX XX XX XX']) for (let i = 0; i < 20; i += 1) {
    const phone = written(layout), line = lead + phone + tail, shown = redact(line, {}), from = shown.startsWith(lead) ? lead.length : 0;
    if (!from || /\d/.test(tail && shown.endsWith(tail) ? shown.slice(from, -tail.length) : shown.slice(from))) open.push(`${line}: ${shown}`);
  }
  assert.deepEqual(open, []);
});

test('amounts with full stops stay with the names of currencies, in brackets and behind a sign', () => {
  for (const line of ['1.234.567 Euro', '1.234.567 euros', '(1.234.567,89 €)', '(1.234.567) €', '+1.234.567,89 €', '+1.234.567 €', '-1.234.567,89 €', '1.234.567 US$', 'US$ 1.234.567', 'A$ 1.234.567', '12.500.000 đ', '12.500.000 đồng', '1.234.567 Dollar', '1.234.567 Franken', '+1.234.567,89']) compare({ [line]: [line] });
  compare({ '+34.612.345.678 €': ['[phone] €', '+34.612.345.678'], '1.234.567 Euro 0171 1234567': ['1.234.567 Euro [phone]', '0171 1234567'], '1.234.567 € 0171 1234567': ['1.234.567 € [phone]', '0171 1234567'], '612.345.678 Eurostar': ['[phone] Eurostar', '612.345.678'] });
});

// Random lines: whether a digit of the phone number stays readable, and how many are listed whole
function readable(count, make) {
  const open = [];
  let listed = 0;
  for (let i = 0; i < count; i += 1) {
    const [lead, layout, tail] = make(), phone = written(layout), end = written(tail), line = lead + phone + end, shown = redact(line, {});
    const kept = shown.endsWith(end) ? shown.slice(0, shown.length - end.length) : shown.replace(/ \p{L}+$/u, '');
    if (!shown.startsWith(lead) || /\d/.test(kept.slice(lead.length))) open.push(`${line}: ${shown}`);
    listed += phones(line).includes(phone);
  }
  return { open, listed };
}

test('the first half of a phone number in front of a postcode or year is hidden and listed with it', () => {
  compare({
    'Raj 98765 04321 400001 Mumbai': ['Raj [phone] Mumbai', '98765 04321'], 'Mobile: 90699 68956 400044 Mumbai': ['Mobile: [phone] Mumbai', '90699 68956'], 'Raj 98765 04321 2024': ['Raj [phone]', '98765 04321'], '91 98765 04321 400001': ['[phone] 400001', '91 98765 04321'],
    'Ana 912 034 567 28001 Madrid': ['Ana [phone] Madrid', '912 034 567'], 'Ana 912 034 567 28001': ['Ana [phone]', '912 034 567'], 'Jan 501 023 456 00-950 Warszawa': ['Jan [phone] 00-950 Warszawa', '501 023 456'],
    // A postcode in Germany and a number whose area code belongs to its region. From 60000 on it can also be a mobile number and a postcode in India, as
    // 62026 06084 506446, so all of it is hidden.
    '69115 06221 543210': ['[phone]', '06221 543210'], '88212 07511 234567': ['[phone]', '07511 234567'], 'Raj 62026 06084 506446': ['Raj [phone]', '06084 506446'],
    '10115 03012 345678': ['10115 [phone]', '03012 345678'], '69115 06221 54321': ['69115 [phone]', '06221 54321'],
  });
  for (const lead of ['Raj ', 'Mobile: ']) for (const [layout, tail] of [['9XXXX XXXXX', ' 4000XX Mumbai'], ['7XXXX 0XXXX', ' 1100XX Delhi'], ['91N XXX XXX', ' 280XX Madrid'], ['6XX 0XX XXX', ' 280XX'], ['50X XXX XXX', ' 00-XXX Warszawa']]) {
    const { open, listed } = readable(150, () => [lead, layout, tail]);
    assert.deepEqual(open, [], layout + tail);
    assert.equal(listed, 150, layout + tail);
  }
});

test('the 24 of a phone number that is not complete without it does not count as hours', () => {
  compare({
    'Tel. 06 12 34 56 24 H. Martin': ['Tel. [phone] H. Martin', '06 12 34 56 24'], 'Tel. 06 12 34 56 24 Hélène Martin': ['Tel. [phone] Hélène Martin', '06 12 34 56 24'], 'Tel 0212 345 67 24 Höfer': ['Tel [phone] Höfer', '0212 345 67 24'], '01 42 68 53 24 Hôtel du Nord': ['[phone] Hôtel du Nord', '01 42 68 53 24'],
    '+34 612 34 56 24 H. Ruiz': ['[phone] H. Ruiz', '+34 612 34 56 24'], '+41 79 123 45 24 H. Meier': ['[phone] H. Meier', '+41 79 123 45 24'], '612 34 56 24 H. Ruiz': ['[phone] H. Ruiz', '612 34 56 24'], '8 (495) 123-45-24 Хасан': ['[phone] Хасан', '8 (495) 123-45-24'], 'Tel. 0800-24-7': ['Tel. [phone]', '0800-24-7'],
  });
  for (const phone of ['0800 123 456', '0171 1234567', '01 42 68 53 00', '+34 612 345 678', '+33 6 12 34 56 78', '312-555-0147', '612 345 678', '0171 123 45 67']) for (const hours of ['24 h', '24h', '24 H', '24 hours', '24 Std.', '24/7', '24 / 7', '24 x 7', '24x7', '24-7', '24h/24', '24h/24 7j/7', '7j/7', '24/24', '7/7', '24時間', '24小时', '24 часа', '24 ore', '24/7/365']) compare({ [`Tel. ${phone} ${hours}`]: [`Tel. [phone] ${hours}`, phone] });
});

test('the currency of an amount with ,- or Mio. or % is not the sign of the phone number behind it', () => {
  compare({
    'Preis 25,- € 612.345.678': ['Preis 25,- € [phone]', '612.345.678'], '25,-- EUR 612.345.678 2024': ['25,-- EUR [phone] 2024', '612.345.678'], '12 Mio. € 612.345.678': ['12 Mio. € [phone]', '612.345.678'], '3 Mrd. EUR 612.345.678': ['3 Mrd. EUR [phone]', '612.345.678'], '25% € 612.345.678': ['25% € [phone]', '612.345.678'],
    '612.345.678 € (25)': ['[phone] € (25)', '612.345.678'], '612.345.678 EUR  25': ['[phone] EUR  25', '612.345.678'],
  });
  for (const line of ['612.345.678 €', '€ 612.345.678', 'Umsatz 612.345.678 € (2023)', '612.345.678 €  512.345.678 €', '612.345.678 €  25,3 %', '1.234.567 € (12)']) compare({ [line]: [line] });
});

test('numbers without separators are found behind a counted phone field and on the lines below its label', () => {
  for (const label of ['Phone 1: ', 'Phone 2: ', 'phone1=', 'Phone (2): ', 'Phone no. 2: ', 'Fax #2: ', 'Tel. nr. 3 = ', 'Phone 1 (home): ', 'Phone:\n', 'Phone 1:\r\n', 'Phone numbers:\n', 'Telefon\n']) for (const phone of ['4917612345678', '12345678', '1712345678']) compare({ [label + phone]: [`${label}[phone]`, phone] });
  const many = Array.from({ length: 30 }, (_, i) => String(12345600 + i));
  assert.deepEqual(phones(`Phone numbers:\n${many.join('\n')}`), many);
  for (const line of ['iPhone 15: 12345678', 'Phone:\n\n12345678', 'Phone:\nID 12345678', 'Mobile\n1234567 users', 'Phone:\n20240105', 'Phone 1: 1712345678901']) compare({ [line]: [line] });
  // A long list whose end does not fit is given up at once.
  const start = processorTime();
  for (const sign of [' ', '\n', ', ']) for (const count of [8, 45]) phones(`Phone: ${`1234567${sign}`.repeat(count)}7: 12345678`);
  assert.ok(processorTime() - start < 500);
});

test('amounts with ,-- and in dong stay', () => {
  for (const line of ['1.234.567,-- EUR', '1.234.567,- €', '1.234.567,— €', '12.500.000 VNĐ', 'VNĐ 12.500.000', '12.500.000 vnđ', '1.234.567 EURO']) compare({ [line]: [line] });
});

test('a full-width colon and the hyphens, minus signs and long signs of other keyboards are read between digits', () => {
  compare({
    '０９０－１２３４－５６７８　１０：３０': ['[phone]　１０：３０', '０９０－１２３４－５６７８'], 'Tel：０３－１２３４－５６７８　１０：３０': ['Tel：[phone]　１０：３０', '０３－１２３４－５６７８'], '会議 １０：３０－１１：３０': ['会議 １０：３０－１１：３０'],
    '4111−1111−1111−1111': ['[card]'], '2024−01−05 10:30': ['2024−01−05 10:30'], 'コード ー12345678': ['コード ー12345678'],
  });
  for (const sign of ['−', '‐', '‒', '―', 'ー', 'ｰ', '﹣']) for (const phone of ['090-1234-5678', '03-1234-5678', '0120-123-456']) {
    const usual = phone.replaceAll('-', sign), wide = usual.replace(/\d/g, (digit) => String.fromCharCode(digit.charCodeAt(0) + 0xfee0));
    compare({ [`Tel：${usual}`]: ['Tel：[phone]', usual], [`スーパー${wide}`]: ['スーパー[phone]', wide] });
  }
  // Every sign keeps its place.
  assert.equal(plainDigits('a−1−2ー３：４ ー－'), 'a−1-2-3:4 ー-');
});

test('a date behind words such as call and SMS stays, and words that only begin like a phone word are none', () => {
  for (const line of ['last contact 20240105', 'Next call: 20261225', 'Call on 20240105 at 10:30', 'SMS 20240105 10:30', 'contact 19991231, 20240229', 'Phone call 20240105']) compare({ [line]: [line] });
  compare({ 'Tel 20240105': ['Tel [phone]', '20240105'], 'Phone: 20240105': ['Phone: [phone]', '20240105'], 'call 20240230': ['call [phone]', '20240230'], 'call 21000105': ['call [phone]', '21000105'], 'Contact mobile 20240105': ['Contact mobile [phone]', '20240105'] });
  for (const word of ['telemetry', 'callId:', 'cellId', 'cellar', 'contactless']) for (const digits of ['4912345678903', '12345678']) compare({ [`${word} ${digits}`]: [`${word} ${digits}`] });
});

test('rows of a dump stay when they are indented or quoted, or have four digits or 0x in front', () => {
  const bytes = '97 01 02 69 08 63 10 40  10 47 03 17 92 63 78 83', words = '9701 0269 0863 1040 1047 0317 9263 7883', characters = '...i.c.@.G...cx.';
  const rows = [`00000050  ${bytes}  |${characters}|`, `00000050: ${words}  ${characters}`, `0050   ${bytes}   ${characters}`, `0050  ${bytes}  ${characters}`, `0x0050:  ${words}  ${characters}`, '0x0060:  1047 0317 92                             .G...', '0060   10 47 03 17 92 63 78 83   .G...cx.'];
  for (const margin of ['', '    ', '\t', '> ', '> > ', '>']) for (const row of rows) compare({ [margin + row]: [margin + row] });
  const dump = `> ${rows[4]}\n> ${rows[5]}`;
  compare({ [`Tel. 0171 1234567\n${dump}\nTel. 0171 1234568`]: [`Tel. [phone]\n${dump}\nTel. [phone]`, '0171 1234567', '0171 1234568'] });
  // Phone numbers in lines like these are found.
  compare({
    '    0171 1234567 Anna': ['    [phone] Anna', '0171 1234567'], '> 0171 1234567': ['> [phone]', '0171 1234567'], '0170  12 34 56 78  Anna': ['[phone]  Anna', '0170  12 34 56 78'], '  0171  12 34 56 78  Anna': ['  [phone]  Anna', '0171  12 34 56 78'], '0x0050: 0171 1234567': ['0x0050: [phone]', '0171 1234567'],
  });
});

test('a row that is a card by chance leaves no digit of the phone numbers that it cuts', () => {
  compare({
    'Fax 99578 06494 0171 4225565': ['Fax [phone] [phone]', '99578 06494', '0171 4225565'], 'Fax 97160 14196 333 5525992': ['Fax [card]', '97160 14196', '333 5525992'], 'Fax 138 6866 8011 62619 57791': ['Fax [card]', '138 6866 8011', '62619 57791'],
  });
  for (const line of ['06 1 136 5726 6011 8908 7734 6005', 'Fax 4538 8649 9550 8282 333 9198697', 'Fax 4888 0217 0063 9540 651 153 844']) assert.doesNotMatch(redact(line, {}), /\d/, line);
  // Two phone numbers side by side of which some groups have the check digit of a card
  const layouts = ['9XXXX XXXXX', '6XX XXX XXX', '0171 NXXXXXX', '06 XX XX XX XX', '333 NXXXXXX', '06 1 NXX XXXX', '138 XXXX XXXX', '020 7XXX XXXX', '11 9XXXX-XXXX', '312 NXX XXXX'];
  const isCard = (digits) => digits.length > 12 && digits.length < 20 && [...digits].reverse().reduce((sum, digit, i) => sum + (i % 2 ? digit * 2 - (digit > 4 ? 9 : 0) : Number(digit)), 0) % 10 === 0;
  const open = [];
  for (let found = 0; found < 400;) {
    const line = `${written(layouts[random(10)])} ${written(layouts[random(10)])}`, groups = line.split(/\D/);
    if (!groups.some((_, from) => groups.some((__, to) => isCard(groups.slice(from, to + 1).join(''))))) continue;
    found += 1;
    if (/\d/.test(redact(`Fax ${line}`, {}))) open.push(`${line}: ${redact(line, {})}`);
  }
  assert.deepEqual(open, []);
});

test('numbers of towns in Belarus and Russia with an area code of five digits are hidden and listed with the 8', () => {
  for (const phone of ['8 (01512) 2-34-56', '8 01512 2-34-56', '8 01597 2 34 56', '8-01770-2-34-56', '8 (01597) 21234', '8 0174 123456', '8 0177 12-34-56', '8 0176 123-456', '8 (49624) 2-34-56', '8 49624 2-34-56', '7 (49624) 2-34-56', '8 (48762) 6-12-34', '8 (39543) 5-12-34', '8 (4852) 10-12-24', '+7 (4852) 10-12-24']) for (const lead of ['', 'тел. ', 'Phone: ']) compare({ [lead + phone]: [`${lead}[phone]`, phone] });
  compare({ '8 (01512) 2-34-56, 8 (01512) 2-34-57': ['[phone], [phone]', '8 (01512) 2-34-56', '8 (01512) 2-34-57'], '12 8 (49624) 2-34-56': ['12 [phone]', '8 (49624) 2-34-56'], '8 (06221) 12345': ['8 [phone]', '(06221) 12345'] });
  for (const line of ['scores 8 49624 2 34 56', 'room 8 6-12-34', '5 49624 2-34-56']) compare({ [line]: [line] });
});

test('the 8 of a numbered list, a room or a row is no part of the number behind it', () => {
  for (const phone of ['(030) 1234567', '0221 123456', '044 668 18 00', '(044) 234 56 78', '0151 123456']) for (const sign of ['', '> ']) {
    compare({ [`${sign}7 ${phone}\n${sign}8 ${phone}\n${sign}9 ${phone}`]: [`${sign}7 [phone]\n${sign}8 [phone]\n${sign}9 [phone]`, phone, phone, phone] });
    compare({ [`8 ${phone}\r\n9 ${phone}`]: ['8 [phone]\r\n9 [phone]', phone, phone], [`7 ${phone}\n\n8 ${phone}`]: ['7 [phone]\n\n8 [phone]', phone, phone] });
  }
  compare({
    'Zimmer 8 0221 123456': ['Zimmer 8 [phone]', '0221 123456'], 'Room 8 (044) 234 56 78': ['Room 8 [phone]', '(044) 234 56 78'],
    // Here the 8 is dialled.
    '8 (029) 491-19-11\n8 (029) 491-19-12': ['[phone]\n[phone]', '8 (029) 491-19-11', '8 (029) 491-19-12'], '7 Anna\n8 029 491 19 11': ['7 Anna\n[phone]', '8 029 491 19 11'], '8 029 491 19 11': ['[phone]', '8 029 491 19 11'],
  });
});

test('a row number with a zero, a hyphen or a full stop leaves the phone number behind it whole', () => {
  for (const row of ['08-', '03-', '08.']) for (const phone of ['020 7946 0958', '0812 6882 2486', '0532 900 52 82', '0171 123 45 67', '0171 1234567', '030 12345678', '06221 543210', '138 1234 5075']) compare({ [row + phone]: [`${row}[phone]`, phone], [`${row}${phone} 10115 Berlin`]: [`${row}[phone] 10115 Berlin`, phone] });
  compare({
    '08-1381234 5075': ['08-[phone]', '1381234 5075'], '08.1381234 5075 10115 Berlin': ['08.[phone] Berlin', '1381234 5075'], '010-138 1234 5075': ['010-[phone]', '138 1234 5075'], '010-0171 1234567': ['010-[phone]', '0171 1234567'], '08-0171-1234567': ['08-[phone]', '0171-1234567'], '03-0812 9858 5333 5': ['03-[phone] 5', '0812 9858 5333'],
    // These begin with an area code.
    '08-123 456 78': ['[phone]', '08-123 456 78'], '02-051 2141': ['[phone]', '02-051 2141'], '010-1234 5678': ['[phone]', '010-1234 5678'], '03-0574 2631 7': ['[phone]', '03-0574 2631 7'], '03-1490007 2024': ['[phone] 2024', '03-1490007'], '012-187 9920 1998': ['[phone] 1998', '012-187 9920'], '02-133-2866 1998': ['[phone] 1998', '02-133-2866'], '06.04.38.70.88 35': ['[phone] 35', '06.04.38.70.88'],
    '12 02 307 43 31 10115 Berlin': ['12 [phone] 10115 Berlin', '02 307 43 31'],
  });
});

test('a date with the day in front or with a time and a hyphen stays in front of a phone number', () => {
  for (const date of ['05-01-2024', '05/01/2024', '2024-01-05', '2024-01-05-11:30', 'IMG-05-01-2024']) for (const phone of ['0171 1234567', '0221 457935', '030 717794', '415-555-0132', '415 555 0132', '612 345 678', '06 12 34 56 78', '0532 123 45 67', '01712345678', '138 1234 5075']) compare({ [`${date}-${phone}`]: [`${date}-[phone]`, phone] });
  compare({ '05-01-24-0171 1234567': ['05-01-24-[phone]', '0171 1234567'] });
  for (const line of ['05-01-2024-06-01-2024', '2024-01-05-11:30-12:30', '2024-01-05-1130 123456']) compare({ [line]: [line] });
});

test('one more number of any length behind a phone number with a single digit does not keep it readable', () => {
  compare({
    'no 5 9 8368 1131 42': ['no 5 [phone] 42', '9 8368 1131'], 'no 5 9 8368 1131 421': ['no 5 [phone]', '9 8368 1131'], 'no 5 9 8368 1131 1234': ['no 5 [phone] 1234', '9 8368 1131'], 'Room 5 9 1234 5678 1200': ['Room 5 [phone] 1200', '9 1234 5678'], 'CHF 5 9 8368 1131 42': ['CHF 5 [phone] 42', '9 8368 1131'],
    'Room 3 4 555 123 4567': ['Room 3 4 [phone]', '555 123 4567'], '12 36 32 266,248': ['12 36 32 266,248'], '48 32 0 96': ['48 32 0 96'], '612 345 678,250': ['[phone],250', '612 345 678'], '20 32 02 55 2,298': ['[phone],298', '20 32 02 55 2'],
  });
});

test('thousands stay in front of a phone number, and in a table the comma behind an amount begins the next cell', () => {
  compare({
    '$1,234 415 555 0132': ['$1,234 [phone]', '415 555 0132'], '$1,234 415-555-0132': ['$1,234 [phone]', '415-555-0132'], '$1,225 212 555 0132': ['$1,225 [phone]', '212 555 0132'], '$1,880 415 555 0132': ['$1,880 [phone]', '415 555 0132'], '$1,234 803 123 4567': ['$1,[phone]', '234 803 123 4567'],
    '$2,350 612 345 678 2024': ['$2,350 [phone]', '612 345 678'], 'Ada $57,872 812 3456 5101': ['Ada $57,872 [phone]', '812 3456 5101'], 'Ada $57.872 812 3456 5101': ['Ada $57.872 [phone]', '812 3456 5101'], '$31,880 8 916 123 18 41': ['$31,880 [phone]', '8 916 123 18 41'], '$1,877,542 729-941-5601': ['$1,877,542 [phone]', '729-941-5601'],
  });
  assert.deepEqual(phones('$2,254 712 769 745 2024'), ['254 712 769 745']);
  // Of the numbers in a table no digit stays readable, and they are listed without what stands behind them.
  for (const front of ['Ada,$450,', '$450,', 'Ada,$1,250,', 'Ada;€450,']) for (const layout of ['NNN-NNN-XXXX', 'NNN NNN XXXX', 'NNN.NNN.XXXX', '6XX XXX XXX', '4XX XXX XXX', '6XX XX XX XX', '138 XXXX XXXX', '5XX XXX XX XX', '254 7XX XXX XXX']) for (const tail of ['', ' 60601', ' 2024', ' 123', ' 12']) {
    let listed = 0;
    for (let i = 0; i < 12; i += 1) {
      const phone = written(layout), line = front + phone + tail, shown = redact(line, {});
      assert.doesNotMatch(shown.slice(front.length).replace(tail.trim() || '-', ''), /\d/, `${line}: ${shown}`);
      assert.ok(shown.startsWith(front), line);
      listed += phones(line).includes(phone);
    }
    assert.ok(listed > 9, `${front}${layout}${tail}: ${listed} of 12`);
  }
  compare({ 'Ada,$450,851-841-9024 1234': ['Ada,$450,[phone] 1234', '851-841-9024'], 'Ada,$450,592 521 22 70 12': ['Ada,$450,[phone]', '592 521 22 70'], 'Ada,$450,612 345 678-12': ['Ada,$450,[phone]', '612 345 678-12'], '$450,671 307-920-1234': ['$450,671 [phone]', '307-920-1234'] });
});

// Digits of the number in braces that stay readable in Text Redactor and in the PII Scanner
function staysOpen(line) {
  const [front, phone, back = ''] = line.split(/[{}]/), text = front + phone + back;
  const scanned = findPersonalData(text).reduceRight((all, { start, end }) => `${all.slice(0, start)}[phone]${all.slice(end)}`, text);
  return [redact(text, {}), scanned].map((shown) => {
    let from = 0, end = 0;
    while (from < front.length && shown[from] === text[from]) from += 1;
    while (end < back.length && shown.at(-1 - end) === text.at(-1 - end)) end += 1;
    return /\d/.test(shown.slice(from, shown.length - end).replace(front.slice(from), ''));
  });
}
const year = () => String(1960 + random(70));

test('card numbers behind customer numbers with a colon are no file dump', () => {
  const card = () => {
    let digits = random(2) ? '4' : `5${1 + random(5)}`;
    while (digits.length < 15) digits += random(10);
    const sum = Array.from(digits).reverse().reduce((all, digit, i) => all + (i % 2 ? Number(digit) : digit * 2 - (digit > 4 ? 9 : 0)), 0);
    return digits + ((10 - (sum % 10)) % 10);
  };
  for (const [first, step] of [[100010, 10], [1000010, 10], [10000010, 10], [10000008, 8], [10000010, 16]]) for (const behind of ['', '  Ada']) {
    const rows = Array.from({ length: 60 }, (_, i) => `${first + i * step}: ${card().match(/.{4}/g).join(' ')}${behind}`);
    assert.equal(redact(rows.join('\n'), {}), rows.map((row) => `${row.slice(0, row.indexOf(':') + 2)}[card]${behind}`).join('\n'));
  }
  compare({
    '100010 4111 1111 1111 1111\n100020 5500 0000 0000 0004\n100030 3400 0000 0000 0091': ['100010 [card]\n100020 [card]\n100030 [card]', '4111 1111', '1111 1111', '5500 0000', '0000 0004', '3400 0000', '0000 0091'],
  });
  for (const line of redact('10000010: 2038 8721 2145 8876\n10000020: 2038 8721 2145 8876\n10000030: 2038 8721 2145 8876', {}).split('\n')) assert.doesNotMatch(line.slice(9), /\d/);
  // Eight bytes in a row as xxd -c 8 and xxd -e -c 8 write them: the characters show that the digits are bytes.
  for (const dump of ['00000008: 3132 3334 3536 3738  12345678\n00000010: 3941 4243 2020 3132  9ABC  12\n00000018: 3132 3334                1234', '00000008: 34333231 38373635  12345678\n00000010: 34333231 38373635  12345678']) compare({ [dump]: [dump] });
});

test('a name behind two groups of five digits does not make the second one a postcode', () => {
  compare({
    '1042 - 98765 43210 Ravi': ['1042 - [phone] Ravi', '98765 43210'], 'Emp 1042 - 98765 43210 Priya Sharma': ['Emp 1042 - [phone] Priya Sharma', '98765 43210'], '1042 – 98765 43210 Ravi': ['1042 – [phone] Ravi', '98765 43210'], '1042 - 01234 56789 Priya': ['1042 - [phone] Priya', '01234 56789'],
    '01 02 1042 - 98765 43210 Ravi': ['[phone] - [phone] Ravi', '01 02 1042', '98765 43210'], '1043. 98765 43210 Ravi Kumar': ['1043. [phone] Ravi Kumar', '98765 43210'],
    // Here it is one.
    '49 - 171 1234567 10115 Berlin': ['[phone] 10115 Berlin', '49 - 171 1234567'], '12 - 488-3912 10115 Berlin': ['[phone] 10115 Berlin', '12 - 488-3912'], '0221 - 4712345 50667 Köln': ['[phone] 50667 Köln', '0221 - 4712345'],
  });
  for (const front of ['1042 - ', 'Tel 1042 - ', '2024 - ', '1043. ']) for (let i = 0; i < 40; i += 1) assert.deepEqual(staysOpen(written(`${front}{9XXXX XXXXX} Ravi`)), [false, false]);
});

test('an age in brackets and the number of a row are no part of a phone number with 00 or a zero', () => {
  compare({
    'Ada (42) 0049 171 3963391': ['Ada (42) [phone]', '0049 171 3963391'], 'Ada (42) 0044 7700 900617': ['Ada (42) [phone]', '0044 7700 900617'], 'Ada (42) 0043 664 1234567': ['Ada (42) [phone]', '0043 664 1234567'], 'Ada (42) 0171 7940790': ['Ada (42) [phone]', '0171 7940790'], 'No. (12) 020 7946 0958': ['No. (12) [phone]', '020 7946 0958'],
    '12 00 33 6 12 34 56 78': ['12 [phone]', '00 33 6 12 34 56 78'], '#12 00 33 6 12 34 56 78': ['#12 [phone]', '00 33 6 12 34 56 78'], '12 - 00 33 6 12 34 56 78': ['12 - [phone]', '00 33 6 12 34 56 78'], '12 00 45 26 04 97 27': ['12 [phone]', '00 45 26 04 97 27'], '105 00 45 99 57 46 43': ['105 [phone]', '00 45 99 57 46 43'],
    '(312) 555-0147': ['[phone]', '(312) 555-0147'], '(21) 2386-8937': ['[phone]', '(21) 2386-8937'],
  });
  for (const line of ['Ada (42) {0049 171 NXXXXXX}', 'Ada (42) {0049 30 NXXXXXXX}', 'Ada (42) {0044 7700 900XXX}', '12 {00 45 NX NX NX NX}', '12 {00 47 9XX XX XXX}', '105 {00 48 5XX XXX XXX}']) for (let i = 0; i < 30; i += 1) assert.deepEqual(staysOpen(written(line)), [false, false], line);
});

test('a phone number of eight digits that begins like a year keeps its first half', () => {
  compare({
    'Tel 2038 8721 1050': ['Tel [phone]', '2038 8721 1050'], 'Tel. 2012 3456 2100 Copenhagen': ['Tel. [phone] Copenhagen', '2012 3456 2100'], 'Phone 2038 8721 10115': ['Phone [phone]', '2038 8721 10115'], 'Tel 2038 8721': ['Tel [phone]', '2038 8721'],
  });
  assert.equal(redact('since 2019 6307 8557', {}), 'since 2019 [phone]');
  for (const line of ['Tel {20XX XXXX} 1050', 'Tel {20XX XXXX} 2100 Copenhagen', 'Tel {20XX XXXX} 10115 Berlin', 'Phone {20XX XXXX} 10115']) for (let i = 0; i < 40; i += 1) assert.deepEqual(staysOpen(written(line)), [false, false], line);
});

test('without a phone word, eight digits that begin like a year stay together in front of a postcode of four or five digits', () => {
  compare({
    'Anna 2066 6211 2100 København': ['Anna [phone] København', '2066 6211 2100'], '2071 0484 0150 Oslo': ['[phone] Oslo', '2071 0484 0150'], 'Anna 2066 6211 2100': ['Anna [phone]', '2066 6211 2100'], '2084 0695 10115 Berlin': ['[phone] Berlin', '2084 0695 10115'], 'since 2026 2095 9846 10115 Berlin': ['since 2026 [phone] Berlin', '2095 9846 10115'],
    // A word in front shows that it is a year, and no number of eight digits begins with 19.
    'since 2019 6307 8557': ['since 2019 [phone]', '6307 8557'], 'März 2019: 6307 8557 1050': ['März 2019: [phone]', '6307 8557 1050'], 'im Jahr 2019 6307 8557': ['im Jahr 2019 [phone]', '6307 8557'], 'Anna 1984 6307 8557': ['Anna 1984 [phone]', '6307 8557'],
    '2019 2020 2021': ['2019 2020 2021'],
  });
  for (const line of ['Anna {20XX XXXX} 2100 København', '{20XX XXXX} 2100 Copenhagen', '{20XX XXXX} 0150 Oslo', '{20XX XXXX} 10115 Berlin', 'since 2019 {20XX XXXX} 10115 Berlin']) for (let i = 0; i < 40; i += 1) {
    const made = written(line);
    if (!/20\d\d (?:19|20)\d\d/.test(made)) assert.deepEqual(staysOpen(made), [false, false], made);
  }
  for (let i = 0; i < 40; i += 1) assert.equal(staysOpen(written('Anna {20XX XXXX} 2100'))[0], false);
});

test('behind a word such as No. or Building, a hyphen and a phone number, a postcode or short number is no part of it', () => {
  // Text Redactor hides the postcode too when it could be the end of a number: 8913 10115.
  compare({
    'no. 26 - 93525-8913 10115': ['no. 26 - [phone]', '93525-8913'], 'No. 26 - 93525-8913 1050': ['No. 26 - [phone]', '93525-8913'], 'Room 12 - 93525-8913 42': ['Room 12 - [phone] 42', '93525-8913'], 'Building 26 - 98685 56202 1050': ['Building 26 - [phone]', '98685 56202'], 'No. 26 - 90822 98815 400001 Mumbai': ['No. 26 - [phone] Mumbai', '90822 98815'],
    'No. 82 - 92800-0446 10115': ['No. 82 - [phone]', '92800-0446'], 'Table 22 - 171 2431424 10115': ['Table 22 - [phone] 10115', '171 2431424'], 'Building 26 - 0171 1234567 10115 Berlin': ['Building 26 - [phone] 10115 Berlin', '0171 1234567'],
    // Here the last digits belong to the number.
    'Room 12 - 612 34 56 78': ['Room 12 - [phone]', '612 34 56 78'], 'Room 12 - 06 12 34 56 78': ['Room 12 - [phone]', '06 12 34 56 78'], 'Room 12 - 49 171 1234 5678': ['Room 12 - [phone]', '49 171 1234 5678'], 'Room 12 - 351 912 345 678': ['Room 12 - [phone]', '351 912 345 678'], 'Room 12 - 0221 4768 1936': ['Room 12 - [phone]', '0221 4768 1936'], 'Room 12 - 55 11 98765 4321': ['Room 12 - [phone]', '55 11 98765 4321'], 'Room 12 - 069 1234 567 89': ['Room 12 - [phone]', '069 1234 567 89'],
  });
  for (const word of ['no.', 'Building', 'Room', 'Table']) for (const phone of ['9XXXX-XXXX', '9XXXX XXXXX']) for (const tail of ['10115', '1050', '10115 Berlin', '42']) for (let i = 0; i < 10; i += 1) {
    // 99 and 03 are a region of Germany, so 99198 may also be a postcode.
    const made = `${word} ${11 + random(89)} - {${written(phone)}} ${tail}`;
    if (/ [1-9]0 - |\{(\d)\d{4} 0|- \{9\d{4} \d{5}\} 42/.test(made)) continue;
    assert.deepEqual(staysOpen(made), [false, false], made);
    assert.equal(phones(made.replace(/[{}]/g, ''))[0], made.match(/\{(.*)\}/)[1], made);
  }
});

test('four digits at the end that look like a year belong to a number that is too short without them', () => {
  compare({
    '10115 0221 4768 1936 Berlin': ['10115 [phone] Berlin', '0221 4768 1936'], 'Room 12 (02) 9045 2019': ['Room 12 [phone]', '(02) 9045 2019'], 'Ada (42) 010 8909 1959': ['Ada [phone]', '(42) 010 8909 1959'],
    '105 020 7606 1981 Berlin': ['105 [phone] Berlin', '020 7606 1981'], '105 010 8761 1977': ['105 [phone]', '010 8761 1977'], '1042 0800 822 1975': ['1042 [phone]', '0800 822 1975'],
    // Here a year stands behind a whole number.
    '022 0937 9396 1998': ['[phone] 1998', '022 0937 9396'], 'Anna (21) 0264-6117 42': ['Anna [phone]', '(21) 0264-6117 42'], '624 00 46 21 - 87007': ['[phone] - 87007', '624 00 46 21'], '012-187 9920 1998': ['[phone] 1998', '012-187 9920'], '12 138 0549 1980 2024': ['12 [phone]', '138 0549 1980'],
  });
  for (const line of ['10115 {0221 47XX Y} Berlin', '54321 {0221 47XX Y}', 'Room 12 {(02) 9XXX Y}', 'Ada (42) {010 NXXX Y}', '105 {020 7XXX Y} Berlin', '1042 {0800 NXX Y}']) for (let i = 0; i < 30; i += 1) assert.deepEqual(staysOpen(written(line).replace('Y', year)), [false, false], line);
});

test('years and postcodes beside a number of seven, eight or nine digits', () => {
  assert.deepEqual(phones('2024 739 0189 10115'), ['739 0189']);
  assert.doesNotMatch(redact('2024 739 0189 10115', {}), /739|0189/);
  assert.equal(redact('1042 3036 7511 - 2024', {}), '1042 [phone]');
  assert.equal(redact('Order 1234 6188 6547 - 2024', {}), 'Order 1234 [phone]');
  let open = 0;
  for (let i = 0; i < 200; i += 1) {
    open += staysOpen(written('1042 {NXXX XXXX} - 2024'))[0];
    for (const line of ['2024 {NXX 0XXX} 10115', '2024 {5NX XXX XXX} 10115']) assert.equal(staysOpen(written(line))[0], false);
  }
  assert.ok(open < 16, `${open} of 200`);
  compare({ '#12 347 2943804 10115': ['#12 [phone] 10115', '347 2943804'], '#12 612 345 678 28001': ['#12 [phone] 28001', '612 345 678'] });
  assert.deepEqual(phones('#12 98213 32337 10115'), ['98213 32337']);
  for (const line of ['#12 {9XXXX-XXXX}', '#12 {347 NXXXXXX} 10115', '#12 {347 NXXXXXX}']) for (let i = 0; i < 40; i += 1) assert.deepEqual(staysOpen(written(line)), [false, false], line);
});

test('the row numbers of a list and the numbers of buildings, tables and gates are no codes', () => {
  compare({
    '2 - 98765-4322\n11 - 98765-4323\n12 - 98765-4324\n13 - 98765-4325': ['2 - [phone]\n11 - [phone]\n12 - [phone]\n13 - [phone]', '98765-4322', '98765-4323', '98765-4324', '98765-4325'],
    '48 - 171 1234567\n49 - 171 1234568\n50 - 171 1234569': ['48 - [phone]\n49 - [phone]\n50 - [phone]', '171 1234567', '171 1234568', '171 1234569'],
    'Building 44 - 20 7946 0958': ['Building 44 - [phone]', '20 7946 0958'], 'Table 11 - 98765-4321': ['Table 11 - [phone]', '98765-4321'], 'No. 11 - 98765-4321': ['No. 11 - [phone]', '98765-4321'], 'Gate 49 - 171 1234567': ['Gate 49 - [phone]', '171 1234567'],
    'Phone no. 11 - 98765-4321': ['Phone no. [phone]', '11 - 98765-4321'], '49 - 171 1234567\n49 - 171 1234568': ['[phone]\n[phone]', '49 - 171 1234567', '49 - 171 1234568'],
  });
  for (const word of ['Level', 'House', 'Extension', 'Team']) assert.deepEqual(phones(`${word} 44 - 20 7946 0958`), ['20 7946 0958'], word);
});

test('lists of usual ports stay, whatever their lengths are', () => {
  for (const line of ['ports 21 22 80 443', 'open ports 135 139 445 3389', 'ports 80 8080 8443', 'Ports 20 21 22 23 25 53', 'ports: 80 443']) compare({ [line]: [line] });
  compare({ 'ports 555 123 4567': ['ports [phone]', '555 123 4567'], 'port 22 33 44 55': ['port [phone]', '22 33 44 55'], 'Tel. ports 21 22 80 443': ['Tel. ports [phone]', '21 22 80 443'] });
});

test('a list goes on behind a number that is hidden already, names may stand behind a number or above its column', () => {
  assert.equal(redact('Phone numbers:\n4917612345679\n5511912345678', {}), 'Phone numbers:\n[card]\n[phone]');
  compare({
    'Phone:\n5511912345678': ['Phone:\n[phone]', '5511912345678'], '5511912345678 (WhatsApp)': ['[phone] (WhatsApp)', '5511912345678'], '1712345678 cell': ['[phone] cell', '1712345678'],
    'name;phone 1\nAda;5511912345678\nBob;4917612345678': ['name;phone 1\nAda;[phone]\nBob;[phone]', '5511912345678', '4917612345678'], 'id\tMobile (private)\n1712345678\t1712345679': ['id\tMobile (private)\n1712345678\t[phone]', '1712345679'],
  });
  for (const text of ['Calls per phone;x\n1712345678;4', 'iPhone;x\n1712345678;4', 'phone_id,x\n1712345678,2', 'ts;phone_verified\n1;1712345678', '1712345678901 (mobile)', '4917612345678 mobile phones sold', 'x;phone\n\n1;1712345678']) compare({ [text]: [text] });
});

test('the time grows with the length of a row of numbers and of a table, not with its square', () => {
  const time = (text) => Math.min(...Array.from({ length: 3 }, () => { const start = processorTime(); findPhones(text); return processorTime() - start; }));
  for (const [front, unit] of [['', '01 - 02 - '], ['', '01 02 03 04 05 06 07 08 09 10 11 12 '], ['', '10 - 20 - 30 '], ['', '00 33 6 '], ['x;phone\n', '1712345678;1712345678\n']]) {
    const [short, long] = [16000, 128000].map((size) => time(front + unit.repeat(size / unit.length)));
    assert.ok(long < Math.max(short, 20) * 24, `${JSON.stringify(unit)}: ${Math.round(short)} and ${Math.round(long)} ms`);
  }
  // Time stamps in one long line, as in minified JSON
  for (const unit of ['{"t":1712345678},', '1712345678;']) {
    const [short, long] = [32000, 256000].map((size) => time(`x\n${unit.repeat(size / unit.length)}`));
    assert.ok(long < Math.max(short, 20) * 24, `${unit}: ${Math.round(short)} and ${Math.round(long)} ms`);
  }
});
