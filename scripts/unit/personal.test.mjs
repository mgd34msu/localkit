// What Text Redactor and PII Scanner find in the same lines: phone numbers beside words and other numbers, bank accounts, and names in any letter case.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findAccountNumbers, redact } from '../../src/shared/extract.js';
import { findDoubtful, findPersonalData } from '../../src/shared/personal-data.js';
import { NUMBER_WORDS, PHONE_NAMES } from '../../src/shared/phone-words.js';
import { assertEven, processorTime } from './processor-time.mjs';

const marks = { IBAN: '[account]', 'Credit card': '[card]', Phone: '[phone]' };
const scan = (text) => { let out = '', at = 0; for (const { start, end, type } of findPersonalData(text)) { out += text.slice(at, start) + (marks[type] ?? `[${type}]`); at = end; } return out + text.slice(at); };
const both = (line, wanted) => { assert.equal(scan(line), wanted, `PII Scanner: ${line}`); assert.equal(redact(line), wanted, `Text Redactor: ${line}`); };

test('a plain row of digits behind a word for the phone is hidden, in 30 languages', () => {
  const words = ['Phone', 'Ph:', 'Mob.', 'Cell', 'Mobile no.', 'WhatsApp', 'Telefon:', 'Tel.', 'Handy', 'téléphone :', 'portable', 'teléfono', 'móvil', 'celular', 'telemóvel', 'telefone', 'cellulare', 'mobiel', 'telefoon', 'gsm', 'cep', 'tlf.', 'mobilnummer', 'puhelin', 'puh.', 'komórka', 'mobil', 'mobitel', 'telepon', 'điện thoại', 'sími',
    'тел.', 'телефон', 'моб.', 'мобильный:', 'мобільний', 'τηλ.', 'κινητό', 'טלפון', 'נייד:', 'هاتف', 'رقم الهاتف:', 'جوال', 'تلفن', 'موبایل', '手机', '手机号码：', '手機', '电话', '電話番号：', '携帯', '전화', '휴대폰', 'โทร', 'มือถือ', 'फ़ोन', 'मोबाइल', 'ফোন', 'தொலைபேசி', 'ტელ.', 'հեռ.'];
  for (const word of words) for (const number of ['9876543210', '89161234567']) both(`Ada, ${word} ${number}`, `Ada, ${word} [phone]`);
  both('手机：13800138000、13900139000', '手机：[phone]、[phone]');
  both('9876543210 (手机)', '[phone] (手机)');
  // Without such a word it may be a count or an ID, also behind words that only contain one.
  for (const word of ['', 'hotel', 'mobility', 'telling', 'graph', 'intelligence', 'total', 'файл', '文件']) assert.equal(scan(`${word} 9876543210`), `${word} 9876543210`);
});
test('such a word is also the heading of a column', () => {
  for (const heading of ['phone', '手机', 'Телефон', 'celular', 'Mob.', 'هاتف', 'τηλέφωνο']) for (const mark of [';', ',', '\t', '|']) for (const number of ['13800138000', '9876543210', '2123 4567', '12 34 56 78', '555-0147'])
    both(`name${mark}${heading}\nAda${mark}${number}`, `name${mark}${heading}\nAda${mark}[phone]`);
  assert.equal(scan('name,phone,bytes\nAda,9876543210,1234567890'), 'name,phone,bytes\nAda,[phone],1234567890');
  // Postcodes in Brazil
  assert.equal(scan('CEP: 22041-080'), 'CEP: 22041-080');
  both('Cep: 5321234567', 'Cep: [phone]');
});
test('the patterns of the words are valid and match only whole words where a language has spaces', () => {
  const word = new RegExp(`^${PHONE_NAMES}$`, 'iu'), number = new RegExp(`^${NUMBER_WORDS}$`, 'iu');
  for (const name of ['Tel', 'PHONE', 'Téléfon', 'handynummer', 'ТЕЛ', 'الهاتف', '手机']) assert.match(name, word);
  for (const name of ['', 'ada', 'number', 'port', 'id']) assert.doesNotMatch(name, word);
  for (const name of ['number', 'Nr', '号码']) assert.match(name, number);
});

test('every phone number of a list behind one word is hidden', () => {
  const forms = ['2123 456#', '9123 456#', '4123 456#', '12 34 56 7#', '98 76 54 3#', '555-014#', '312-555-014#', '0171 123456#', '+49 30 123456#', '612 345 67#', '(312) 555-014#', '020 7946 095#'];
  for (const form of forms) for (const word of ['Tel: ', 'Phone: ', '电话：', 'Call me at ']) for (const gap of [', ', ' / ', '; ', ' & ', ' or ', ' und ', ' – ', '\n', '\n- ', ' (office), ']) {
    const list = [1, 2, 3].map((digit) => form.replace('#', digit)).join(gap);
    both(word + list, `${word}[phone]${gap}[phone]${gap}[phone]`);
  }
  both('Tel: 0049 30 1234567, 2123 4568', 'Tel: [phone], [phone]');
  for (const line of ['Reach me on 2123 4567', 'Reach me on 555-0147']) both(line, 'Reach me on [phone]');
  // What follows a list is no part of it.
  assert.equal(scan('Phone: 555-0147\n555-0199\n\nPorts: 8080 8443'), 'Phone: [phone]\n[phone]\n\nPorts: 8080 8443');
  for (const rest of ['\n100 200 300 rows', ', room 12-34 5', ', 0900-1230', ', 100 200 300 kg', ', 192.168.1.20 is the server'.replace('192.168.1.20', '1.5 GB'), ', order 1234567']) assert.equal(scan(`Tel: 555-0147${rest}`), `Tel: [phone]${rest}`);
  const long = `Tel: ${Array.from({ length: 3000 }, (_, i) => `2${100 + i % 900} ${1000 + i}`).join(', ')}`;
  assert.doesNotMatch(scan(long), /\d/);
});

test('the second number of a list is hidden behind plural words, between words, signs, gaps, extensions and quotes', () => {
  const words = ['Phones: ', 'Telephones: ', 'Telefones: ', 'Text ', 'Tel: ', 'Contact: ', 'Numbers: ', 'WhatsApp: '], forms = ['555-014#', '2036 265#', '2123 456#', '987654321#'];
  const gaps = [', ', ' • ', ' · ', ' bzw. ', ' respectively ', '  ', '\t', ' x12, ', ' ext. 12, ', ' home, ', ' Ada, ', ', work ', ' home\n', ' (home) or ', '\n• '];
  for (const word of words) for (const form of forms) for (const gap of gaps) if (!/Text|Numbers/.test(word) || form !== '987654321#') both(word + [1, 2, 3].map((digit) => form.replace('#', digit)).join(gap), `${word}[phone]${gap}[phone]${gap}[phone]`);
  for (const form of ['555-014#', '2123 456#', '312-555-014#']) {
    const [one, two] = [1, 2].map((digit) => form.replace('#', digit));
    for (const make of [(a, b) => `Phone: "${a}", "${b}"`, (a, b) => `Phones: '${a}', '${b}'`, (a, b) => `Tel: “${a}”, “${b}”`, (a, b) => `Tel: (${a}), (${b})`, (a, b) => `Tel: [${a}, ${b}]`, (a, b) => `{"phones": ["${a}", "${b}"]}`, (a, b) => `{"phones": [\n  "${a}",\n  "${b}"\n]}`, (a, b) => `phones:\n  - "${a}"\n  - "${b}"`]) both(make(one, two), make('[phone]', '[phone]'));
  }
  both('Tel: 555-0147 home, 555-0199 work', 'Tel: [phone] home, [phone] work');
  assert.equal(scan('Phones: 0049 30 1234567 home, 2123 4568 work'), 'Phones: [phone] home, [phone] work');
  // Something else that is written in another way, or behind a word that says so
  for (const rest of [' room, 123-4567', ', order 123-4567', ' part 123-4567', ', 5 628 629 kr', '\n100 200 300 rows', ' (home), 0900-1230']) assert.equal(scan(`Tel: 555-0147${rest}`), `Tel: [phone]${rest}`);
  assert.equal(scan('name,phone,part\nAda,555-0147,123-4567'), 'name,phone,part\nAda,[phone],123-4567');
});
test('behind a word for the phone two groups of four digits are a phone number, also when one looks like a year or both are round', () => {
  for (const word of ['Call', 'Call me on', 'Contact:', 'Text', 'Text me on', 'No.', 'my number is', 'Reach me on', 'Tel:']) for (const number of ['2036 2653', '6194 1998', '6200 9000', '1987 2653', '6194 8383']) for (const extension of ['', ' x12']) both(`${word} ${number}${extension}`, `${word} [phone]${extension}`);
  both('Ada 6194 8383 x12', 'Ada [phone] x12');
  for (const line of ['Ada 2036 2653', 'screen 2560 1440 x 2', '6194 8383 x20 x30', 'size 6194 8383 x20', '1410 x 3336 5423']) assert.equal(scan(line), line);
});
test('cards, account numbers and social security numbers in digits of other scripts are found and returned as written', () => {
  for (const [line, type, value] of [['card ４１１１ １１１１ １１１１ １１１１!', 'Credit card', '４１１１ １１１１ １１１１ １１１１'], ['٤١١١ ١١١١ ١١١١ ١١١١', 'Credit card', '٤١١١ ١١١١ ١١١١ ١١١١'], ['कार्ड ४१११ ११११ ११११ ११११', 'Credit card', '४१११ ११११ ११११ ११११'],
    ['SSN ２１９-０９-９９９９', 'SSN', '２１９-０９-９９９９'], ['IBAN：ＤＥ８９ ３７０４ ００４４ ０５３２ ０１３０ ００ x', 'IBAN', 'ＤＥ８９ ３７０４ ００４４ ０５３２ ０１３０ ００'], ['Tel: ５５５-０１４７', 'Phone', '５５５-０１４７'], ['１９２.１６８.１.２０', 'IP address', '１９２.１６８.１.２０']]) {
    const start = line.indexOf(value);
    assert.deepEqual(findPersonalData(line), [{ type, value, start, end: start + value.length }], line);
  }
});
test('the number in a link to WhatsApp is hidden, other numbers in links are not', () => {
  for (const [before, after] of [['https://wa.me/', ''], ['see wa.me/', '?text=Hi'], ['WA.ME/', ' now']]) both(`${before}5511987654321${after}`, `${before}[phone]${after}`);
  for (const line of ['https://example.org/5511987654321', 'mywa.me/5511987654321']) assert.equal(scan(line), line);
});
test('a postcode or customer number with two zeros in front leaves no digit of the phone number behind it open', () => {
  for (const line of ['00184 #', '00271 #', '00120 #', '00184-#', '00184 # 75001 Paris']) assert.equal(scan(line.replace('#', '06 12 34 56 78')), line.replace('#', '[phone]'));
  for (let number = 101; number < 1000; number += 7) for (const phone of ['06 12 34 56 78', '0171 1234567', '030 12345678', '081 234 0486', '08-123 477 45']) for (const gap of [' ', '-']) {
    const line = String(number).padStart(5, '0') + gap + phone;
    assert.doesNotMatch(scan(line).slice(5), /\d/, line);
  }
  assert.equal(scan('00225 01 71 23 45 67'), '[phone]');
});

test('phone numbers beside other numbers are hidden whole', () => {
  const lines = {
    '44 7700 943363 68049': '[card]', 'Fax 512 345 610 98765 43432': 'Fax [card]', '9123 4552 07700 905129 10115 Berlin': '[card] 10115 Berlin', '5 93718 06436 2024': '5 [phone]',
    'EUR 25 664-218-530 42': 'EUR 25 [phone] 42', 'since 2019 6307 8557': 'since 2019 [phone]', 'Order 1234 6307 8557': 'Order 1234 [phone]', 'Room 5 9 1234 5678': 'Room 5 [phone]', '2018-050 123 9590': '[phone]',
  };
  for (const [line, wanted] of Object.entries(lines)) both(line, wanted);
  assert.equal(scan('#17 912 320 816 10115 Berlin'), '#17 [phone] 10115 Berlin');
  assert.equal(scan('0171-8932692 003'), '[phone] 003');
  // The date of a card, its security number and the number of a row are no part of it.
  assert.equal(scan('4111 1111 11111111 12/27'), '[card] 12/27');
  assert.equal(scan('41111 11111 111111 123'), '[card] 123');
  assert.equal(scan('01 06 12 34 56 78'), '01 [phone]');
});
test('a card found by chance opens no digit of the phone number that it cuts', () => {
  for (const line of ['Fax 5830 0532 530 30 16 9', 'Fax 6475 089 514 937 47', '25190-070-123 51 48', 'ext. 361-0176 12 34 56 36', '090-5042-7024-07385', '11 94263-5494-00555']) assert.doesNotMatch(scan(line), /\d/, line);
  // The date and the security number of a real card stay as they were.
  for (const [line, wanted] of Object.entries({ '4222 012 345 670 12/27': '[card] 12/27', '4111 1111 11111111 12/27': '[card] 12/27', '4111 1111 1111 1111 123': '[card]', '9 3645 4658 4505 46 289': '9 [card] 289' })) assert.equal(scan(line).replace(/\] 123$/, ']'), wanted, line);
});
test('phone numbers between years, amounts and dates that version 1.1.0 took for cards stay hidden', () => {
  // The check digit of a card is right in the first of each two lines only.
  for (const [line, wanted] of Object.entries({
    'since 2020 089 350 421 41 2023': 'since 2020 [phone] 2023', 'since 2020 089 350 421 42 2023': 'since 2020 [phone] 2023', 'EUR 908 30 123 9910 2022-11-19': 'EUR 908 [phone] 2022-11-19', 'EUR 908 30 123 9911 2022-11-19': 'EUR 908 [phone] 2022-11-19',
    '1997-09-06 1800 378 818 804': '1997-09-06 [phone]', '1997-09-06 1800 378 818 805': '1997-09-06 [phone]', '03-1234-4428-932.29': '[phone]', '03-1234-4428-933.29': '[phone]',
  })) assert.equal(scan(line), wanted, line);
  // Rows with such a check digit that hold no phone number
  for (const line of ['and 7 425 689 978-9-40-785527-0', '2014 2020-06261 22:55:18']) assert.equal(scan(line), line);
});
const scanAll = (lines) => { for (const [line, wanted] of Object.entries(lines)) assert.equal(scan(line), wanted, line); };
test('a phone number directly in front of a card is hidden whole and apart from it', () => {
  for (const card of ['4111 1111 1111 1111', '5555 5555 5555 4444', '3782 822463 10005']) for (const phone of ['1800 152 161', '06 1 130 5136', '612 345 138', '0171 234 53 99', '+49 30 1234 138', '312-555-0147', '8 029 491 19 11']) assert.equal(scan(`${phone} ${card}`), '[phone] [card]', `${phone} ${card}`);
  // The last group of the number and the first three of the card have the check digit of one as well.
  scanAll({ '06 1 136 5726 6011 8908 7734 6005': '[phone] [card]', '812 3497 2467 5188 5735 8409 2737': '[phone] [card]', '2132 4761 5130 2822 6242 9125': '[card]', '9722 4722-4016-2669-5372 35': '9722 [card]', '1800 795 653 4541 3943 2932 2395 812 4614 5528': '[phone] [card] [phone]' });
});
test('a row that is a card by chance leaves no digit of the phone number open that it cuts', () => {
  scanAll({ 'Fax 99578 06494 0171 4225565': 'Fax [phone] [phone]' });
  for (const line of ['Fax 3646 089 435 215 35 6196', 'Fax 97160 14196 333 5525992', 'Fax 90630 04460 98765 86293', 'Fax 95369 05718 312-555-5115', 'Fax 812 3468 8975 68602']) assert.equal(scan(line), 'Fax [card]', line);
  // The number beside it stays. 93647 07769 is written like a mobile number in India, so the 93647 is hidden too.
  scanAll({ 'Fax 98186 08985 06 1 117 4380 2024': 'Fax [phone] [phone] 2024', 'Fax 93647 07769 06 1 942 4555 99851 14554': 'Fax [phone] [phone] [phone]', 'Fax 3735 0171 397 65 87 44651': 'Fax [card] 44651', '41111 11111 111111 12/27': '[card] 12/27' });
});
test('a phone number with another number on both sides, behind a year with a hyphen or in front of an amount is hidden', () => {
  scanAll({
    // 345 678 2023 may be a phone number too, so the 2023 is hidden as in the Text Redactor.
    '2020 612 345 678 2023': '2020 [phone]', '1234 0171 234 56 78 1234': '1234 [phone] 1234', '1997-09-06 612 345 678 804': '1997-09-06 [phone]', '2018-0171 1234567': '[phone]', '2018-030 1234567': '[phone]',
    '812 3456 5101': '[phone]', 'Ada $57,872 812 3456 5101': 'Ada $57,872 [phone]', '$57,872 812 3456 5101': '$57,872 [phone]', '$91,283 9123 6436 271,86': '$91,283 [phone] 271,86',
  });
  for (const line of ['2018-01 12345678', '2026-05474 37266', '842 1024 2048', '857 2016 2014', '407.311.22 622,13', '1 24 883 922,67', '2024-01-05 612 345 678 804\n2024-01-06 611 345 678 804\n2024-01-07 612 348 678 804']) assert.equal(scan(line), line);
});
test('the second of two numbers with two spaces between them is hidden whatever the first one ends with', () => {
  for (const first of ['312-555-0147', '+1 312-555-0072', '089 333593-0', '0171-1234567', '3125550147', '(312) 555-0204']) for (const second of ['13802478090', '9876543210', '7700 986084']) for (const word of ['Phone:', 'Handy:', 'Tel.']) { const line = `${word} ${first}  ${second}`; assert.equal(scan(line), `${word} [phone]  [phone]`, line); assert.doesNotMatch(redact(line), /\d/, line); }
  for (const rest of ['2024-01-05', '1700000000000', '5 628 629', '1234567']) assert.equal(scan(`Tel: 555-0147  ${rest}`), `Tel: [phone]  ${rest}`);
});
test('counts, sizes and amounts below a heading that only mentions phones stay, numbers below "Phone" and "Mobile" are hidden', () => {
  for (const table of ['Phone calls per day\n100 200 300\n120 230 310', 'country;mobile;fixed\nDE;107 400 000;38 200 000\nFR;77 800 000;37 900 000\nUS;327 500 000;100 200 000', 'móvil;fijo\n107 400 000;38 200 000', 'iPhone 15 sizes\n1179 2556\n1290 2796', 'stem cells\n2200 1800', 'Headphones test\n20 20000 105',
    'Cell counts\n1200 3400 5600\n2200 1800 900', 'Mobile screens\n1080 1920', 'Phone models\n1080-1920', 'Mobile traffic (MB)\n512 1024 2048\n600 1100 2100', 'iPhones sold\n12 300 000', 'Phone cases\n12 30 45 10', 'Number of phones\n1 200 300', 'Calls per phone\n100 200 300', 'New headphones\n20 20000 105']) assert.equal(scan(table), table);
  const names = ['Phone', 'Phone no.', 'Telefon', 'Handynummer (privat)', 'Customer phone', 'phone_number', 'Teléfono casa', 'Mobile number', '电话', 'Телефоны', 'Phones', 'Tel. 1', 'Fax', 'Sales phone', 'Test phone no.', 'Phone number of customer'], others = ['Mobile', 'Cell', 'iPhone', 'WhatsApp', 'Contact', 'Phone Germany', 'móvil'];
  for (const heading of [...names, ...others]) for (const number of ['71 123 456', '610 230 450', '12 34 56 78', '1200 3400', '3125550147', ...names.includes(heading) ? ['12 34 567', '100 200 300'] : []]) {
    assert.equal(scan(`${heading}\n${number}`), `${heading}\n[phone]`, `${heading}, ${number}`);
    assert.equal(scan(`name;${heading};bytes\nAda;${number};5120`), `name;${heading};bytes\nAda;[phone];5120`, `${heading}, ${number}`);
  }
});
test('numbers with the 8 that is dialled first, and Chinese numbers with an extension, are hidden whole', () => {
  for (const number of ['8 (029) 491-19-11', '8 (0162) 12-34-56', '8 029 491 19 11', '8 017 200 12 34', '8 0162 123456', '8 029 4911911', '8 727 250 12 34', '8 800 555 35 35', '8 (916) 123-45-67', '8 916 123 45 67', '8 (4852) 12-34-56', '13800138000-12'])
    for (const [before, after] of [['', ''], ['Ada ', ' 24/7'], ['Tel: ', ', 2nd floor']]) both(before + number + after, `${before}[phone]${after}`);
  for (const line of ['8 336 817', '13800138000', 'Order 13800138000 12']) assert.equal(scan(line), line);
});
test('two groups of four digits are a phone number as in Hong Kong, but not beside words, addresses and tables that say otherwise', () => {
  for (const number of ['2123 4567', '6307 8557', '9123 4567', '4123 4567']) both(`Ada ${number}`, 'Ada [phone]');
  for (const line of ['ports 5616 5520', 'size 6307 8557', '5616 5520 kWh', '2048 4096', '2000 3000', '2019 2724', '6307 1998', '6307 8557 5124', '1410 x 3336 5423', '3336 5423 x 20', '1234 5678', '2024-01-05 10:30:00,612 34567']) assert.equal(scan(line), line);
  assert.equal(scan('TCP 64.230.96.149 5616 5520 ESTABLISHED'), 'TCP [IP address] 5616 5520 ESTABLISHED');
  const table = Array.from({ length: 60 }, (_, i) => `${1000 + (i * 1571) % 9000} ${1000 + (i * 2417) % 9000}`).join('\n');
  assert.equal(scan(table), table);
});

test('two phone numbers of different countries side by side are hidden whole', () => {
  const lines = {
    'Tel: 917 123 8053 912 34 228': 'Tel: [card]', 'Tel. 011 1234-3335 - 55 1234 5321 x': 'Tel. [phone] - [phone] x', '918,00 - 9 1234 8257 - 718,81': '918,00 - [phone] - 718,81',
    '+44 20 7299 2180 11 91443-8431': '[phone] [phone]', '+33 6 58 80 52 69 11 96952-8731': '[phone] [phone]', '0170-1475692 11 90718-6874': '[phone] [phone]', '089 966502-0 11 90911-2526': '[phone] [phone]',
    '090-9740-7618 11 96913-6686': '[phone] [phone]', '089 818827-0 009 625 92 20': '[phone] [phone]', '014 259 52 00 0 532 635 04 72': '[phone] [phone]', '070-001 12 14 0 532 852 86 65': '[phone] [phone]',
    '0170 0064208 424 499 8164': '[phone] [phone]', '06 84 00 82 19 972-571-6182': '[phone] [phone]', '065 006 27 67 - 090-5541-3185': '[phone] - [phone]', '089 008182-0 - 709 362 1305': '[phone] - [phone]',
    '8 (969) 008-25-57 - 096 302 31 38': '[phone] - [phone]', '0 532 344 24 00 - 456 794 9092': '[phone] - [phone]', '138 0064 9335 - 089/454817': '[phone] - [phone]', '497 551 8300 11 94669-4311': '[card]', '612 752 7278 138 6714 1143': '[card]',
  };
  for (const [line, wanted] of Object.entries(lines)) both(line, wanted);
  // PII Scanner divides these rows in another way than Text Redactor. No digit of a phone number stays in either.
  const own = { '089 003895-0  365 831 5893': '[phone]  [phone]', '089 696899-0 767 845 8091': '[phone]-[phone]', '74,00 - 20 38 73 56 - 815': '74,00 - [phone] - 815', '0049 30 1234 0171 1234567': '[phone]', '0043 1 58892 0171 1234567': '[phone]', '06 12 95 31 80 2.17.53': '[phone] 2.17.53' };
  for (const [line, wanted] of Object.entries(own)) assert.equal(scan(line), wanted, line);
  // What is no number of a person stays beside one.
  for (const [line, wanted] of Object.entries({ '415.555.0132 200 5120': '[phone] 200 5120', '0049 30 1234567 10115 Berlin': '[phone] 10115 Berlin', '0049 151 1234 0850 75001 Paris': '[phone] 75001 Paris', '4111 1111 11111111 12/27': '[card] 12/27', '74,00 - 8080 - 815': '74,00 - 8080 - 815', '1 - 483.787.01': '1 - 483.787.01' })) assert.equal(scan(line), wanted, line);
});
test('a row number, date or phone number in front of a number dialled with 00 opens none of its digits', () => {
  const numbers = ['0033 6 12 34 56 78', '00 33 6 12 34 56 78', '0049 30 1234567', '00 49 30 1234567', '0049 171 - 2143062', '0044 20 7946 0958', '0090 532 123 45 67', '007 916 123 45 67', '00351 912 345 678'];
  for (const number of numbers) for (const front of ['', '3 ', '08 ', '17. ', '2024-01-05 ', '0171 1234567 ', '+49 171 1234567 ']) for (const back of ['', ' 10115 Berlin', ' - 0171 1234567']) {
    const line = front + number + back, open = scan(line).replace(front.trim(), '').replace(' 10115 Berlin', '');
    assert.doesNotMatch(open, /\d/, line);
  }
});
test('the end of a number dialled with 00 does not lie in the next number', () => {
  scanAll({
    '0033 6 80 35 09 84 0177 066 6184': '[phone] [phone]', '0049 171 586 0204 0176 060 8537': '[phone] [phone]', '0044 7612 059 243 07927 336763': '[phone] [phone]', '0090 532 566 03 57 0090 532 960 45 41': '[phone] [phone]', '0049 30 502 59 05 0049 30 531 35 57': '[phone] [phone]',
    '0049 30 9486448 11 91189-4464': '[phone] [phone]', '0049 30 9486448 (11) 91189-4464': '[phone] [phone]', '0032 487 86 62 03 11 92297-0253': '[phone] [phone]', '0049 89 8757050 85 06 11 39': '[phone] [phone]', '0043 664 593 0860 612 730 402': '[phone] [phone]',
    '2966 1387 / 0033 6 45 46 93 56': '[phone] / [phone]', '2966 1387 0033 6 45 46 93 56': '[phone] [phone]', '29 66 74 00 0033 6 63 36 90 76': '[phone] [phone]', '0531 019 00 53 620 38 68 96': '[phone] [phone]', '011 1234-4795-011 1234-6959': '[phone]-[phone]',
    // What is no number stays.
    '0033 6 12 34 56 78 75001 Paris': '[phone] 75001 Paris', '0043 1 234567 1010 Wien': '[phone] Wien', '0039 383 004 9231 93731 Berlin': '[phone] 93731 Berlin', '0039 323 003 0327 - 1740': '[phone] - 1740', '0033 5 70 57 00 57 145 955': '[phone] 145 955',
  });
  let state = 5;
  const digit = () => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >>> 8) % 10; }, fill = (form) => form.replace(/#/g, digit);
  for (const front of ['0033 6 ## ## ## ##', '0032 47# ## ## ##', '0041 79 ### ## ##', '0044 7### ### ###', '0049 171 5## ####', '0049 30 5## ## ##', '0043 664 5## ####', '0090 532 5## ## ##']) for (const next of ['017# ### ####', '06 ## ## ## ##', '415-5##-####', '11 9####-####', '020 7### ####', '+49 171 5######', front]) for (let i = 0; i < 6; i++) {
    const line = `${fill(front)} ${fill(next)}`;
    assert.doesNotMatch(scan(line), /\d/, line);
  }
});
test('a customer number such as 00572 in front of a phone number leaves none of its last digits open', () => {
  for (const line of ['00572 134 0877 3317', '00823 - 135 8214 9829', '00849 8 901 273-17-27', '00854 - 0772-685-886', '00637  8 945 361-81-57', '00878 - 02.53.02.72.36', '00418 664 90 00 41']) assert.equal(scan(line), '[phone]', line);
  both('00601 0567 370 03 48', '00601 [phone]');
  for (let number = 101; number < 1000; number += 11) for (const phone of ['134 0877 3317', '8 901 273-17-27', '0567 370 03 48', '09.31.31.20.07', '312-555-0147']) for (const gap of [' ', '  ', ' - ']) {
    const line = String(number).padStart(5, '0') + gap + phone;
    assert.doesNotMatch(scan(line).slice(5), /\d/, line);
  }
});
test('the area code 11 in front of a Brazilian mobile number belongs to it', () => {
  for (const front of ['0173-2095633', '090-3439-1782', '010-2474-0183', '+49 173 2095633']) both(`${front} (11) 97748-3412`, '[phone] [phone]');
  assert.equal(scan('(11) 97748-3412 0173-2095633 (21) 97748-3412'), '[phone] [phone] [phone]');
});
test('numbers of two countries in one row are hidden whole', () => {
  for (const line of ['621 340 520 2377 2368', '81 73 59 37 920 209 065', '9012 3164 69 77 26 59', '66 17 59 58 80000 32787', '60731 43387 6457 6243', '673 375 741 2125 4936']) both(line, '[phone] [phone]');
  for (const line of ['1200 1800 22 33 44 55', '100 200 300 20 30 40 50', '512 768 1024 2048']) assert.equal(scan(line), line);
  scanAll({ '99019 97718 24h': '[phone] 24h', 'since 2018 0161 847 2433 2026': 'since 2018 [phone] 2026' });
});
test('numbers behind "Phone 1:" are hidden, also with 13 digits, in the next line and in a column', () => {
  for (const label of ['Phone 1: ', 'Phone 1 (home): ', 'Phone (2): ', 'Phone #2: ', 'phone_2=', '"phone1":"', 'Mobile no. 2: ', 'Telefon 3: ', '手机1：', 'Phone:\n', 'Phone\n', 'name;phone 1\nAda;']) for (const number of ['5511912345678', '9876543210', '555-0147', '2036 2653']) assert.equal(scan(label + number), `${label}[phone]`);
  scanAll({ 'Phone 2: 9876543210\nPhone 3: 9876543211': 'Phone 2: [phone]\nPhone 3: [phone]', 'Phone: 5511912345678, 5511912345679': 'Phone: [phone], [phone]' });
  for (const line of ['iPhone 15: 9876543210', 'iPhone 15: 1179 2556', 'ts 1712345678901', 'Phone 1: 1712345678901', '5511912345678', 'Order 1: 9876543210']) assert.equal(scan(line), line);
});
test('lists with words, notes, empty lines and quotes with backslashes are hidden whole', () => {
  for (const form of ['555-01##', '98765432##', '2036 26##']) {
    const [one, two] = ['47', '99'].map((end) => form.replace('##', end));
    for (const make of [(a, b) => `Tel: ${a} home ${b} work`, (a, b) => `Tel: ${a} (home) ${b} (work)`, (a, b) => `Tel: ${a} (home)  ${b} (work)`, (a, b) => `Tel: ${a} (home)\t${b} (work)`, (a, b) => `Phones:\n- ${a} home\n- ${b} work`, (a, b) => `Phone numbers\n${a} home\n${b} work`, (a, b) => `Phones:\r\n${a}\r\n\r\n${b}\r\n`,
      (a, b) => `Phones:\n${a}, home\n${b}, work`, (a, b) => `Phones:\n- home: ${a}\n- work: ${b}`, (a, b) => `Phones\nAda ${a}\nBob ${b}`, (a, b) => `Phones:\n${a} home\n\n${b} work`, (a, b) => `{\\"phones\\":[\\"${a}\\",\\"${b}\\"]}`, (a, b) => `"{\\\\\\"phones\\\\\\": [\\\\\\"${a}\\\\\\", \\\\\\"${b}\\\\\\"]}"`, (a, b) => `{\\"phones\\":[\\n\\"${a}\\",\\n\\"${b}\\"]}`]) both(make(one, two), make('[phone]', '[phone]'));
  }
  // Other things in such places
  scanAll({
    'Tel: 555-0147 room 123-4567': 'Tel: [phone] room 123-4567', 'Tel: 555-0147 order 123-4567': 'Tel: [phone] order 123-4567', 'Phone: 555-0147\nZip: 90210-1234\nBox 1234567': 'Phone: [phone]\nZip: 90210-1234\nBox 1234567', 'Phones\nAda 555-0147\nOrder 1234567': 'Phones\nAda [phone]\nOrder 1234567',
    'Mobile\n1234567 users\n2345678 users': 'Mobile\n1234567 users\n2345678 users', 'Mobile\nGermany 107 400 000': 'Mobile\nGermany 107 400 000', 'New York\nAda 9876543210': 'New York\nAda 9876543210', 'Phones:\n555-0147 home\nWe sold 1234567 units': 'Phones:\n[phone] home\nWe sold 1234567 units',
    '{\\"phones\\": [\\"555-0147\\"], \\"ids\\": [\\"123-4567\\"]}': '{\\"phones\\": [\\"[phone]\\"], \\"ids\\": [\\"123-4567\\"]}',
  });
});
test('Text Redactor hides the groups in front of a phone number in digits of other scripts as well', () => {
  for (const line of ['93718 06436 2024', '512 762 0171 4621191', '07 06 28 60 64 47']) for (const zero of ['0', '０', '٠', '०', '๐']) {
    const written = line.replace(/\d/g, (digit) => String.fromCharCode(zero.charCodeAt(0) + Number(digit)));
    assert.equal(redact(written), '[phone]', written);
    assert.equal(scan(written), scan(line).replace('07', written.slice(0, 2)), written);
  }
});
test('full stops that a dump writes for other bytes make no mail address, in any layout', () => {
  const bytes = [0x86, 0xdb, 0x4e, 0x40, 0x44, 0xc5, 0x71, 0x83, 0x90, 0xe9, 0xfc, 0xb3, 0xd2, 0x5c, 0x40, 0x40], real = [1, ...[...'ada@example.org'].map((char) => char.charCodeAt(0))];
  const hex = (list) => list.map((byte) => byte.toString(16).padStart(2, '0')), chars = (list) => list.map((byte) => byte > 31 && byte < 127 ? String.fromCharCode(byte) : '.').join(''), pairs = (list) => hex(list).join('').match(/.{4}/g);
  const layouts = {
    'hexdump -C': (list) => `000000e0  ${hex(list.slice(0, 8)).join(' ')}  ${hex(list.slice(8)).join(' ')}  |${chars(list)}|`, quoted: (list) => `>     000000e0  ${hex(list.slice(0, 8)).join(' ')}  ${hex(list.slice(8)).join(' ')}  |${chars(list)}|`,
    xxd: (list) => `000000e0: ${pairs(list).join(' ')}  ${chars(list)}`, 'xxd -g1 -u': (list) => `000000E0: ${hex(list).join(' ').toUpperCase()}  ${chars(list)}`, 'od -t x1z': (list) => `0000340 ${hex(list).join(' ')}  >${chars(list)}<`,
    'od -t o1z': (list) => `0000340 ${list.map((byte) => byte.toString(8).padStart(3, '0')).join(' ')}  >${chars(list)}<`, 'od -t u1z': (list) => `0000340 ${list.map((byte) => String(byte).padStart(3)).join(' ')}  >${chars(list)}<`, 'od -t x2z': (list) => `0000340 ${pairs(list).map((pair) => pair.slice(2) + pair.slice(0, 2)).join(' ')}  >${chars(list)}<`,
    Wireshark: (list) => `00e0   ${hex(list.slice(0, 8)).join(' ')}  ${hex(list.slice(8)).join(' ')}   ${chars(list)}`, 'tcpdump -X': (list) => `\t0x00e0:  ${pairs(list).join(' ')}  ${chars(list)}`, 'last row': (list) => `000000e0: ${pairs(list.slice(0, 12)).join(' ').padEnd(39)}  ${chars(list.slice(0, 12))}`,
  };
  for (const [name, layout] of Object.entries(layouts)) {
    const row = layout(bytes);
    for (const text of [row, `${row}\r\n${row}\n`]) { assert.ok(!findPersonalData(text).some(({ type }) => type === 'Email'), `${name}: ${row}`); assert.doesNotMatch(redact(text), /\[email\]/, `${name}: ${row}`); }
    if (name === 'last row') continue;
    // An address that is really there is found without the full stop in front of it, which stands for the byte 01.
    const [found] = findPersonalData(layout(real)).filter(({ type }) => type === 'Email');
    assert.equal(found?.value, 'ada@example.org', name);
    assert.match(redact(layout(real)), /\.\[email\]/, name);
  }
  for (const line of ['a@b.co', 'N@D.qq 4e 40 44', 'mail ada@example..org 01 02 03 04 05 06']) assert.equal(findPersonalData(line)[0]?.type, 'Email', line);
});
test('the characters behind the rows of a dump are no mail addresses, a real one is', () => {
  const row = '00000050  97 01 02 69 08 63 10 40  10 47 03 17 92 63 78 83  |...i.c.@.G...cx.|';
  assert.equal(scan(row), row);
  assert.equal(scan(`${row}\n`.repeat(3)), `${row}\n`.repeat(3));
  // "Ask ada@example.org" as hexdump -C writes it
  const hex = [...'ada@example.org.'].map((char) => char.charCodeAt(0).toString(16));
  assert.match(scan(`00000060  ${hex.slice(0, 8).join(' ')}  ${hex.slice(8).join(' ')}  |ada@example.org.|`), /\|\[Email\]\.\|$/);
  assert.equal(scan('Write to ada@example..org today'), 'Write to [Email] today');
});

test('both tools hide the same account numbers', () => {
  const accounts = ['DE 89 3704 0044 0532 0130 00', 'DE89  3704  0044  0532  0130  00', 'DE12 3456 7890 1234 5678 90', 'DE89370400440532013000', 'de89370400440532013000', 'GB29-NWBK-6016-1331-9268-19',
    'SN08 SN01 0015 2000 0485 0000 3035', 'SN08SN0100152000048500003035', 'SN 08 SN01 0015 2000 0485 0000 3035', 'DZ58 0002 1000 0111 3000 0005 70', 'MA64 0115 1900 0001 2050 0053 4921', 'MA64  0115  1900  0001  2050  0053  4921'];
  for (const account of accounts) for (const [before, after] of [['', ''], ['Pay ', ', please'], ['银行账号', '，谢谢'], ['счёт ', ' 0171 1234567'], ['', '\n']]) {
    const phone = after.includes('0171');
    both(before + account + after, `${before}[account]${phone ? ' [phone]' : after}`);
    assert.deepEqual(findAccountNumbers(before + account + after), [{ index: before.length, text: account }]);
  }
  both('BE68 5390 0754 7034 0171 1234567', '[account] [phone]');
  both('Pay GB29 NWBK 6016 1331 9268 19 and SN08SN0100152000048500003035', 'Pay [account] and [account]');
  // The last groups of a card that begins with the account number
  both('BE14 4574 1662 4957 3673', '[account]');
  for (const line of ['We live at 10 Park Road on Monday', 'CI 28 and GA 27 are models', 'SN 08 is a model', 'ABDE89370400440532013000', 'Order GB22 1234']) both(line, line);
});

test('names are found in the letter case of Turkish, Greek and German', () => {
  const cases = { Işık: ['IŞIK', 'ışık', 'Işık', 'I\u015fIK', 'IS\u0327IK'], İpek: ['İPEK', 'ipek', 'İpek', 'i\u0307pek', 'I\u0307PEK'], Ali: ['ALİ', 'ALI', 'ali'], 'ALİ': ['Ali', 'ali'], Çağrı: ['ÇAĞRI', 'çağrı'], Yılmaz: ['YILMAZ', 'yılmaz'],
    Νίκος: ['ΝΙΚΟΣ', 'νίκος', 'Νικος', 'ΝΊΚΟΣ', 'Νι\u0301κος'], ΝΙΚΟΣ: ['Νίκος', 'νίκος'], Μάιος: ['ΜΑΪΟΣ', 'ΜΑΙΟΣ'], Μαΐου: ['ΜΑΪΟΥ', 'ΜΑΙΟΥ'], 'Γεώργιος Παπάς': ['ΓΕΩΡΓΙΟΣ ΠΑΠΑΣ', 'γεώργιος  παπάς'], Ἀθηνᾶ: ['ΑΘΗΝΑ', 'Αθηνά'], Müller: ['MÜLLER', 'mu\u0308ller'], Groß: ['GROSS', 'GROẞ', 'groß'], GROSS: ['Groß', 'gross'] };
  for (const [name, written] of Object.entries(cases)) for (const text of [...written, name]) {
    assert.equal(redact(`(${text}), ${text}.`, { names: [name] }), '([redacted]), [redacted].', `${name} as ${text}`);
    assert.equal(redact(`${text}`.toLocaleUpperCase(/[ıİşğ]/i.test(name) ? 'tr' : /\p{Script=Greek}/u.test(name) ? 'el' : 'de'), { names: [name] }), '[redacted]', `${name} in capitals`);
  }
  // The program of the page writes capitals by the same rules.
  for (const [language, name] of [['tr', 'Dilşah Işıl Yiğit'], ['az', 'İlqar Əliyev'], ['el', 'Ελευθέριος Βενιζέλος'], ['el', 'Αΐντα Ρωμαίου'], ['de', 'Strauß']]) for (const text of [name.toLocaleUpperCase(language), name.toLocaleLowerCase(language)]) assert.equal(redact(text, { names: [name] }), '[redacted]', text);
  // Still whole words
  assert.equal(redact('Alinin, Kalİ, ΝΙΚΟΣΑ, Alo, Aki', { names: ['Ali', 'Νίκος'] }), 'Alinin, Kalİ, ΝΙΚΟΣΑ, Alo, Aki');
});

test('the number behind a phone number and the amount in front of a card stay', () => {
  scanAll({
    '0033 8 56 43 13 08 1225 2024 x': '[phone] 1225 2024 x', '0033 3 35 02 09 65 1626 2024 x': '[phone] 1626 2024 x', '0033 5 27 53 02 18 2246-240 Lisboa': '[phone] 2246-240 Lisboa', '0033 6 53 94 06 96 413.05': '[phone] 413.05',
    '0171-1234567 - 1 250 000 EUR': '[phone] - 1 250 000 EUR', '089/123456 - 2 500 000 Stück': '[phone] - 2 500 000 Stück', '089-1234567 - 120.50 - 2024': '[phone] - 120.50 - 2024', '0171-1234567 - 1 250 000': '[phone] - 1 250 000',
    '0171-1234567 - 71 123 456': '[phone] - [phone]', '065 006 27 67 - 090-5541-3185': '[phone] - [phone]',
    'Paid $1,850 4111 1111 1111 1111': 'Paid $1,850 [card]', 'Paid $1,380 4111 1111 1111 1111': 'Paid $1,380 [card]', 'Order 850 4111 1111 1111 1111': 'Order 850 [card]', '2024-06-14 5903 378636403725596': '2024-06-14 [card]', 'Order 850 3782 822463 10005': 'Order 850 [card]',
    '812 7390 5249 680 618 368': '[card]',
  });
});

test('Egyptian numbers with 002 and numbers behind an extension are hidden to the last digit', () => {
  scanAll({
    '138 002 0100 892 7873': '138 [phone]', '030 002 0102 062 9305': '030 [phone]', '084 002 0109 087 8950': '084 [phone]', '01 002 01023731505': '01 [phone]', '065 006 27 67': '[phone]',
    '089 003895-0 365 831 5893': '[phone]-[phone]', '089 003712-0 415 831 5893': '[phone]-[phone]', '089 003895-0  365 831 5893': '[phone]  [phone]', '089 003895-0 0171 1234567': '[phone] [phone]',
  });
});

test('numbers behind the code of a country and a hyphen between spaces are hidden, as in Text Redactor', () => {
  for (const line of ['33 - 6 12 34 56 78', '49 - 171 1234567', '49 - 30 09780890', '11 - 98765-4321', '44 - 20 7946 0958', '44 - 7700 900123', '34 - 612 345 678', '45 - 20 12 34 56', '86 - 138 0013 8000', '972 - 52 369 1939']) {
    for (const word of ['', 'Tel ', 'Fax ', 'Contact: ', '2024-01-05 ']) both(word + line, `${word}[phone]`);
  }
  both('Tel 33 - 6 12 34 56 78, 33 - 6 98 76 54 32', 'Tel [phone], [phone]');
  both('33 - 6 12 34 56 78\n33 - 6 98 76 54 32\n33 - 7 98 71 54 32', '[phone]\n[phone]\n[phone]');
  for (const [line, front] of [['Room 44 - 20 7946 0958', 'Room 44 - '], ['Suite 11 - 98765-4321', 'Suite 11 - '], ['Row 33 - 6 12 34 56 78', 'Row 33 - '], ['04507 - 11 1234 9842', '04507 - '], ['04507 - 171 1234567', '04507 - '], ['Room 12 - 206 555-0147', 'Room 12 - '], ['1042 - 312 867-5309', '1042 - ']]) both(line, `${front}[phone]`);
  // Scores, amounts, draws of a lottery and numbers of files
  for (const line of ['Score 33 - 6 12 34 56 78', '33 - 100 200 300', '49 - 250 000 000', '94 - 2021-76701', '91,385 - 899.667.80', '20 - 30 40 50 60', '49 - 171 1234567 EUR', '30 - 5 12 23 34 45\n31 - 1 2 33 40 41\n32 - 3 4 5 16 17\n33 - 6 12 34 46 48\n34 - 1 7 9 22 31\n35 - 2 8 9 12 40']) assert.equal(scan(line), line);
});

test('Chinese numbers with an extension of four digits are hidden', () => {
  for (const line of ['13800138000-1234', '13800138000-8001', 'Ada 13800138000-1234', 'Tel: 15912345678-1234', '电话 13800138000-1234']) both(line, line.replace(/\d{11}/, '[phone]'));
  for (const line of ['order 13800138000-1234', 'id 13800138000-1234', '12800138000-1234', '13800138000']) assert.equal(scan(line), line);
});

test('011 is the area code of Buenos Aires in front of four digits and four', () => {
  for (const area of ['011', '(011)']) for (const local of ['1234-2059', '1234 2059', '12342059']) for (const next of ['614 94 17 69', '614 941 769', '0171 1234567']) both(`Tel. ${area} ${local} ${next} x`, 'Tel. [phone] [phone] x');
  for (const line of ['011 1 234 205 9614', '011 1-234-205-9614', '011 1234 205 9614', '011 44 20 7946 0958', '011 1234-2059-12']) both(line, '[phone]');
});

test('a number with the code of its country is hidden whole when the next cell begins with a digit', () => {
  for (const number of ['254 712 345 678', '254 798 612 907', '86 138 0013 8000', '61 412 345 678']) for (const next of ['60601', '12', '7', 'x']) both(`Ada,$450,${number},${next}`, `Ada,$450,[phone],${next}`);
  // The last group of these is the beginning of an amount.
  scanAll({ '$91,283 9123 6436 271,86': '$91,283 [phone] 271,86' });
});

test('findPersonalData finds the same in a table as in its lines, when only some of them are read again', () => {
  // Cards and account numbers are blanked out between the steps, and the words in front of a number may stand in the line above.
  let state = 5;
  const random = (count) => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >>> 8) % count; };
  const lines = Array.from({ length: 600 }, () => ['4111 1111 1111 1111 0171 1234567', 'DE89 3704 0044 0532 0130 00 030 12345678', 'Ada (312) 555-0147, ada@example.org', '+49 171 1234567 5555 5555 5555 4444', 'Tel. 089/123456-0', '0033 6 12 34 56 78 4111 1111 1111 1111'][random(6)]);
  const wanted = new Map(lines.map((line) => [line, scan(line)]));
  assert.equal(scan(lines.join('\n')), lines.map((line) => wanted.get(line)).join('\n'));
  // A word in front of a list counts for up to 400 characters: once the card in the middle is blanked out, the rows around it are read again.
  const rows = ['65521059.06811338.65381595.40727277.39878881', '46747175.37553421.49759365.72455849.44852724', '54066534.04018468.35312300.75306160.28840204', '94485123.66968089.00070899.87338245.29764257', '93181295.04555780.39316731.18068109.50221767', '13391135.52869447.27726335.25551323.30050743', '46693476.09002294.84146334.59928234.17062917', '22856955.85819540.11577360.22639717.58585278'];
  // The list goes on behind the card.
  assert.equal(scan(['Fax', ...rows].join('\n')), ['Fax', ...rows.slice(0, 3).map((row) => row.replace(/\d+$/, '[phone]')), '94485123.[card].87338245.[phone]', ...rows.slice(4).map((row) => row.replace(/\d+$/, '[phone]'))].join('\n'));
  // The same text again, after another one of the same length
  assert.equal(scan(lines.toReversed().join('\n')), lines.toReversed().map((line) => wanted.get(line)).join('\n'));
});

test('tables of small numbers are read in a few seconds', () => {
  let state = 5;
  const random = (count) => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >>> 8) % count; };
  const time = (row) => { let text = ''; while (text.length < 100000) text += `${row()}\n`; const start = processorTime(); findPersonalData(text); return processorTime() - start; };
  // 1.7 and 0.9 seconds of processor time on a busy computer, 2.8 and 1.6 before the steps shared the phone numbers of the text
  const pairs = time(() => Array.from({ length: 20 }, () => String(random(100)).padStart(2, '0')).join(' ')), numbers = time(() => Array.from({ length: 12 }, () => random(99999)).join(' '));
  assert.ok(pairs < 8000 && numbers < 5000, `${Math.round(pairs)} ms and ${Math.round(numbers)} ms`);
});

test('headings with a word such as line, hours or room name phone numbers, those of counts do not', () => {
  for (const heading of ['Phone line', 'Phone lines', 'Emergency phone line', 'Phone (office hours)', 'Phone, office hours', 'Phone 24 hours', 'Phone (hours 9-5)', 'Phone (days)', 'Phone user', 'Phone (users)', 'Phone room', 'Telefon Zimmer', 'Phone, unit 4', 'Phone (max. 2)', 'Phone, 2 per person', 'Phone number of sales team'])
    for (const number of ['71 123 456', '555 0147']) scanAll({ [`${heading}\n${number}`]: `${heading}\n[phone]`, [`Name;${heading}\nAda;${number}`]: `Name;${heading}\nAda;[phone]` });
  for (const heading of ['Phone calls per day', 'Phones sold', 'Phone users', 'Phone lines per country', 'Mobile data', 'Phone (calls, 24 hours)']) for (const number of ['71 123 456', '2200 1800']) scanAll({ [`${heading}\n${number}`]: `${heading}\n${number}` });
});

test('sizes such as 850 1230 1675 are no Indonesian numbers', () => {
  for (const text of ['id;w;h;d\n1;850 1230 1675;4\n2;861 1330 1675;4', 'id;w;h;d\n1;853 1231 1677;4\n2;861 1333 1678;4', '840 3490 1125', '850 1200 1600\n860 1250 1700']) assert.equal(scan(text), text);
  scanAll({ 'Budi;812 3456 5101\nAda;813 4567 6202': 'Budi;[phone]\nAda;[phone]', '812 3456 5101': '[phone]', '812 9305 8692 9619 7678': '[phone] [phone]', '812 9361 6232 98357 96884': '[phone] [phone]', '812 7428 1571 689 510 862': '[phone] [phone]' });
});

test('numbers in front of a postcode, beside a card and behind a counted word are hidden to the last digit', () => {
  // Six digits behind a mobile number are a postcode in India, and the start of 00-712 is no number of a sorted row.
  scanAll({
    'Raj 98765 04321 400001 Mumbai': 'Raj [phone] Mumbai', 'Raj 98765 43210 400001': 'Raj [phone]', '88428 09102 846048': '[phone]', '12345 67890 123456': '12345 67890 123456',
    'Ana 500 419 331 00-712 Warszawa': 'Ana [phone] 00-712 Warszawa', 'Ana 629 509 506 31-842 Kraków': 'Ana [phone] 31-842 Kraków', 'Ana 918 008 893 28662 Madrid': 'Ana [phone] Madrid', '900 800 700 600': '900 800 700 600',
    '003 421 35 40 312 555 0147': '[phone]', 'Tel. nr. 2: 98765432': 'Tel. nr. 2: [phone]', 'Tel. 2: 98765432': 'Tel. 2: [phone]',
  });
  // The digits of the card and of the number beside it, or of two numbers, have the check digit of a card together.
  for (const row of ['4538 8649 9550 8282 333 9198697', '138 5441 5438 0438 695 506', '6011 4593 8919 0184 089/280646']) assert.equal(scan(`Fax ${row}`), 'Fax [card]');
  assert.equal(scan('4222 012 345 670 12/27'), '[card] 12/27');
  for (const [layout, tail] of [['9XXXX XXXXX', ' 4000XX Mumbai'], ['50X XXX XXX', ' 00-XXX Warszawa'], ['91N XXX XXX', ' 280XX Madrid']]) {
    let open = 0, state = 3;
    const random = () => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >>> 8) % 10; };
    for (let i = 0; i < 300; i++) { const [phone, end] = [layout, tail].map(part => part.replace(/[NX]/g, sign => sign === 'N' ? 2 + random() % 8 : random())); if (/\d/.test(scan(`Ana ${phone}${end}`).slice(0, 9))) open++; }
    assert.ok(open < 4, `${layout}${tail}: ${open} of 300 stay readable`);
  }
});

test('numbers that Text Redactor hides are hidden as well: pairs with 00, 98765-4321, behind an amount, towns with five digits, nine digits and two more', () => {
  scanAll({
    'Tel. 011 1234-2059 614 94 17 69 x': 'Tel. [phone] [phone] x',
    // Denmark and Norway, with another pair of zeros. A row of bytes and hours has other groups.
    '12 00 45 22 14 00 84': '12 [phone]', '00 47 22 00 00 84': '[phone]', '00 45 01 00 02 30': '00 45 01 00 02 30', '00 00 27 38 00 92': '00 00 27 38 00 92',
    // Mobile numbers in Brazil without their area code, but no American postcodes and other numbers
    '9 - 98765-4320\n10 - 98765-4321': '9 - [phone]\n10 - [phone]', '1. 98765-4320': '1. [phone]', '9 98765-4320': '9 [phone]', 'Ada 98765-4320': 'Ada [phone]', 'My email address and 98765-4320': 'My email address and [phone]',
    ...Object.fromEntries(['Seattle, WA 98765-4320', 'Portland, Oregon 97201-1234', 'Fresno;CA;93650-1234;x', 'ZIP: 98765-4320', 'Fresno 93650-1234 USA', 'name,zip\nAda,98765-4320', 'Zip codes:\n98765-4320\n98765-4321', '10001-1234\n98765-4320', 'Order 98765-4320', 'part no. 98765-4320', 'pages 98765-4320'].map((line) => [line, line])),
    // The 200 belongs to the amount.
    '$1,200 6268 8841 2024': '$1,200 [phone] 2024', '$1,200 6268 8841': '$1,200 [phone]', '€1.200 6268 8841 2024': '€1.200 [phone] 2024', '$1,200 6268 8841 10115': '$1,200 [phone] 10115',
    '$1,200 1410 1536 2024': '$1,200 1410 1536 2024', '1,200 2048 4096\n1,300 2050 4100\n1,400 2060 4200': '1,200 2048 4096\n1,300 2050 4100\n1,400 2060 4200',
    // Towns in Belarus and Russia with area codes of five digits
    ...Object.fromEntries(['8 (01512) 2-34-56', '8 01512 2-34-56', '8 01597 2 34 56', '8-01770-2-34-56', '8 49624 2-34-56', '8 (49624) 23-456', '8 48762 6-12-34', '8 (01512) 6-12-24', '8 01770 23456'].map((line) => [line, '[phone]'])),
    // An age or a day behind the number
    'Ada,$450,612 345 678 12': 'Ada,$450,[phone]', 'Ada,$450,612 345 678 123': 'Ada,$450,[phone]', '612 345 678 12': '[phone] 12', 'Ada,$450,254 712 345 678 12': 'Ada,$450,[phone] 12', '605 022 834 12': '[phone]',
    '612 345 678 123': '612 345 678 123', '612 345 678 12%': '612 345 678 12%', '448 113 386 56\n512 234 401 61\n633 218 377 48\n559 201 340 52': '448 113 386 56\n512 234 401 61\n633 218 377 48\n559 201 340 52',
    // The digits of both numbers have the check digit of a card.
    '11 95028-5665 0170 9631520': '[card]', '4282 1734 6645 2246 86796 20600': '[card]', '82040 48440 675 680 082': '[card]', '06 05 91 51 06 11 95396-6246': '[phone] [phone]', '01 05 91 51 06 11': '01 [phone]', '2024-4111 1111 1111 1111 12/27': '2024-[card] 12/27',
  });
});

test('the number of a row stays when a card in this row or beside it is blanked out', () => {
  let state = 11;
  const random = (count) => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >>> 8) % count; };
  for (let run = 0; run < 60; run++) {
    const first = 1 + random(20), extras = ['', '', '', ' 5555555555554444', ' 4111 1111 1111 1111', ' DE89 3704 0044 0532 0130 00'];
    const rows = Array.from({ length: 14 }, (_, i) => [`${first + i} - 9${1000 + random(9000)}-${1000 + random(9000)}`, extras[random(6)]]);
    const wanted = rows.map(([row, extra]) => row.replace(/ 9\d{4}-.*/, ' [phone]') + extra.replace(/ [45].*/, ' [card]').replace(/ DE.*/, ' [account]')).join('\n');
    assert.equal(scan(rows.map((row) => row.join('')).join('\n')), wanted);
  }
  // 8 is a number here, because 7 and 9 stand above and below, also when a card stands between them.
  const list = [7, 8, 9].map((number) => `${number} (091) 260403${number} 4111 1111 1111 1111`);
  assert.equal(scan(list.join('\n')), [7, 8, 9].map((number) => `${number} [phone] [card]`).join('\n'));
});

test('the time for long tables, lists and texts with many names grows with their length and not with its square', async () => {
  let state = 7;
  const random = (count) => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >>> 8) % count; };
  const make = (row, size) => { let text = ''; while (text.length < size) text += row(); return text; };
  const rows = {
    'pairs of four digits': () => `${1000 + random(9000)} ${1000 + random(9000)}\n`, 'a list': () => `${2000 + random(7000)} ${1000 + random(9000)}, `,
    accounts: () => `DE${10 + random(90)} ${1000 + random(9000)} ${1000 + random(9000)} ${1000 + random(9000)} ${1000 + random(9000)} ${10 + random(90)}\n`, letters: () => 'aa11 ',
    'numbers with 00 in one row': () => `0049 30 1${100 + random(900)} 0171 ${1000000 + random(9000000)} `, 'numbers with 00 inside': () => `0170 006${1000 + random(9000)} 424 ${100 + random(900)} ${1000 + random(9000)}\n`,
    'a list with words': () => `${2000 + random(7000)} ${1000 + random(9000)} home, `, 'numbers in one line': () => `EUR ${100 + random(900)} 30 ${100 + random(900)} ${1000 + random(9000)} 2022-11-19 `, 'cards by chance': () => `Fax ${5000 + random(900)} 0532 5${10 + random(90)} 30 16 9\n`,
    'numbers in front of cards': () => `1800 152 ${100 + random(900)} 4111 1111 1111 1111 `, 'cards on phone numbers': () => '6475 089 514 937 47 ',
    'pairs side by side': () => `0170-${1000000 + random(9000000)} 11 9${1000 + random(9000)}-${1000 + random(9000)}\n`, 'addresses with two full stops in one line': () => `ada@example..org `, 'rows of a dump with addresses': () => `000000${10 + random(90)}  86 db 4e 40 44 c5 71 83  90 e9 fc b3 d2 5c 40 40  |..N@D.q......\\\\@@|\n`,
    'numbers with 00 and shorter ones behind them': () => `0049 30 5${10 + random(90)} 59 05 0049 171 ${100 + random(900)} 0204 11 9${1000 + random(9000)}-4464 `, 'numbered rows with cards': () => `${1 + random(900)} - 9${1000 + random(9000)}-${1000 + random(9000)}${random(4) ? '' : ' 4111 1111 1111 1111'}\n`, 'numbers in Brazil': () => `98${100 + random(900)}-${1000 + random(9000)}\n`, 'amounts in front': () => `$1,${100 + random(900)} 6268 ${1000 + random(9000)} 2024\n`,
    'a list with names': () => `Ada 555-0${100 + random(900)}\n`,
    'rows of a dump': () => `000000${10 + random(90)}  97 01 02 69 08 63 10 40  10 47 03 17 92 63 78 83  |...i.c.@.G...cx.|\n`,
  };
  for (const [name, row] of Object.entries(rows)) await assertEven((size) => `Tel: ${make(row, size)}`, (text) => { findPersonalData(text); redact(text, { names: ['Işık', 'Νίκος'] }); }, 16000, name, { doublings: 0 });
});

test('a phone number that can be read in two ways beside a postcode or another number is hidden whole in both tools', () => {
  const lines = {
    'Anna 2062 0244 2100': 'Anna [phone]', 'Anna 3162 0244 2100 København': 'Anna [phone] København', 'Zeile 3162 0244 2100': 'Zeile [phone]', // 3162 0244 or 0244 2100
    'Anna 659 007 500 2100': 'Anna [phone]', 'Tel. 639 036 549 2100': 'Tel. [phone]', '942 021 219 2100': '[phone]', 'No. 7 701 049 247 2100': 'No. 7 [phone]',
    'Order 4711, 06 04 85 29 54 12': 'Order 4711, [phone]',
  };
  for (const [line, hidden] of Object.entries(lines)) both(line, hidden);
  // The code of London without its zero. Text Redactor leaves the postcode, which PII Scanner takes for a part of the number in some of them.
  for (const line of ['Tel. 20 7431 7683 10115 Berlin', 'Order 4711, 20 7090 4493 2100 København', '12 20 7823 7936 10115 Berlin']) assert.doesNotMatch(scan(line), /20 |7431|7683|7090|4493|7823|7936/, line);
  assert.doesNotMatch(scan('Tel. 06 00 95 88 12 2026'), /06|00|95|88|12/);
  // Years, amounts, days and the numbers of lines stay.
  for (const [line, hidden] of Object.entries({ 'since 2019 6307 8557': 'since 2019 [phone]', '$450 020 7946 0958': '$450 [phone]', 'le 05 06 28 60 64 47': 'le 05 [phone]', '01 06 12 34 56 78\n02 06 98 76 54 32': '01 [phone]\n02 [phone]' })) assert.equal(scan(line), hidden, line);
});

test('numbers that stay readable in the PII Scanner although they could be phone numbers or cards are named', async () => {
  const doubtful = (text) => findDoubtful(text, findPersonalData(text));
  for (const [text, named] of [
    ['Building 26 - 171 2431424 10115 Berlin', ['171 2431424']], ['Room 3 12 25 33 41 49', ['3 12 25 33 41 49']], ['٢٠ ٧٩٤٦ ٠٩٥٨', ['٢٠ ٧٩٤٦ ٠٩٥٨']],
    ['Building 26 - 171 2431424\nBuilding 27 - 171 2431424\nAda, +49 171 2345678', ['171 2431424']], // what is hidden is not named, and a number that occurs twice is named once
    ['Ada, +49 171 2345678, 4111 1111 1111 1111, 2024-01-05 10:30, order 4711', []],
    ['CVE-2026-54369, 10.0.19041.1234, 114.61 0 256, 2026 -0400, 0000 0001, 4294967295 and 2147483648', []],
  ]) assert.deepEqual(doubtful(text), named, text);
  const { tools } = await import('../../src/tools/security.js'), notes = async (input) => (await tools['pii-scanner'].run({ input, redact: true }, { progress() {} })).notes;
  assert.deepEqual((await notes('Building 26 - 171 2431424 10115 Berlin'))[0], 'Not counted as personal data, but possibly a phone number or card: “171 2431424”.');
  assert.match((await notes(Array.from({ length: 11 }, (_, i) => `171 24314${i + 10}`).join('\n')))[0], /^Not counted as personal data, but possibly phone numbers or cards: “171 2431410”, .*“171 2431417” and 3 more\.$/);
  assert.equal((await notes('Ada, +49 171 2345678')).length, 1);
});
