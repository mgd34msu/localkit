// Phone, card and account numbers in texts: what Text Redactor hides and what Extract Phone Numbers lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import './asset-urls.mjs';
import { plainDigits } from '../../src/shared/extract-phones.js';
import { findPhones, redact } from '../../src/shared/extract.js';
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
  assert.equal(redact('since 2019 6307 8557', {}), 'since [phone]');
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
