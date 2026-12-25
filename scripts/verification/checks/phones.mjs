// Phone, card and account numbers in texts: Text Redactor and Extract Phone Numbers in the page.
import assert from 'node:assert/strict';

const compare = (tool, name, cases) => ({
  tool,
  name,
  async run({ open }) {
    const session = await open();
    assert.equal((await session.runTool(tool, { input: Object.keys(cases).join('\n') })).text, Object.values(cases).filter(Boolean).join('\n'));
  },
});

export const checks = [
  compare('text-redactor', 'numbers behind a phone word, between amounts, in front of 24/7 and in other scripts are hidden whole', {
    'WhatsApp 5511912345678, Phone 1712345678, Tel: 12345678': 'WhatsApp [phone], Phone [phone], Tel: [phone]',
    'https://wa.me/5511987654321': 'https://wa.me/[phone]',
    '银行账号DE89370400440532013000': '银行账号[account]',
    'Hotline 0800 123 4567 24/7': 'Hotline [phone] 24/7',
    '00242 0171-1234567': '00242 [phone]',
    'EUR 25 717.802.7947 10115 Berlin': 'EUR 25 [phone] 10115 Berlin',
    'EUR 25 082-875-2835 2024': 'EUR 25 [phone] 2024',
    '電話 ０９０－１２３４－５６７８, هاتف ٠٥٠ ١٢٣ ٤٥٦٧': '電話 [phone], هاتف [phone]',
    'card ４１１１ １１１１ １１１１ １１１１': 'card [card]',
  }),
  compare('text-redactor', 'time stamps, amounts with full stops and decimal numbers below one stay', Object.fromEntries(['ts 1712345678901', 'Umsatz 1.234.567,89 €', 'Kunde 12.237.700.479.375,00 €', 'Rp 12.500.000', 'step 0.000000123', '3.1415926535'].map((line) => [line, line]))),
  compare('extract-phone-numbers', 'numbers without separators behind a phone word are listed, hours, amounts and decimals are not', {
    'WhatsApp 5511912345678': '5511912345678',
    'https://wa.me/4915112345678': '4915112345678',
    'Phone 1712345678': '1712345678',
    'Tel: 12345678, Umsatz 1.234.567,89 €': '12345678',
    'Hotline 0800 123 4567 24/7': '0800 123 4567',
    'EUR 25 480.960.1433 2024': '480.960.1433',
    'step 0.000000123': '',
    '電話 ０９０－１２３４－５６７８': '０９０－１２３４－５６７８',
  }),
  compare('text-redactor', 'an extension, a trunk 8, a date, a row number and an amount tear no phone number, mixed numbers stay', {
    '138 0013 8000-12': '[phone]',
    'Call 8 029 491 19 11 now': 'Call [phone] now',
    '8 (029) 491-19-11': '[phone]',
    '2024-01-05-0171 1234567': '2024-01-05-[phone]',
    '08-138 1234 5075': '08-[phone]',
    'no 5 9 8368 1131 42': 'no 5 [phone] 42',
    '$5 030/123456': '$5 [phone]',
    '48 32 0 96': '48 32 0 96',
  }),
  compare('extract-phone-numbers', 'a number is listed without the date, the row number and the amount in front of it', {
    '138 0013 8000-12': '138 0013 8000-12',
    '8 029 491 19 11': '8 029 491 19 11',
    '2024-01-05-0171 1234567': '0171 1234567',
    '08-138 1234 5075': '138 1234 5075',
    '$2,350 415 555 0132': '415 555 0132',
    '$27,966 138 7304 1925': '138 7304 1925',
    '48 32 0 96': '',
  }),
  compare('pii-scanner', 'an extension, a date and a row number tear no phone number', {
    '138 0013 8000-12': '[PHONE]',
    '2024-01-05-0171 1234567': '2024-01-05-[PHONE]',
    '08-138 1234 5075': '08-[PHONE]',
  }),
  compare('text-redactor', 'a country code before a spaced hyphen, a cut card and years; marks, ports and a dump stay', {
    'Tel 49 - 171 1234567': 'Tel [phone]',
    'WhatsApp 11 - 98765-4321': 'WhatsApp [phone]',
    'Room 12 - 206 555-0147': 'Room 12 - [phone]',
    'Tel. 011 1234-2059 614 94 17 69 x': 'Tel. [phone] [phone] x',
    'Paid 9 1234 3962 8123 3036': 'Paid [card]',
    '311 693 0527 9614763': '[phone]',
    '2003 532 123 64 44 1993': '2003 [phone] 1993',
    'Scores 98 87 76 91 88': 'Scores 98 87 76 91 88',
    'ports 80 443 8080 8443': 'ports 80 443 8080 8443',
    'Paid $1,200 45 60 80': 'Paid $1,200 45 60 80',
    '00000000: 00171234 56700000 03010200 40506070  ..4Vp.......@P`p': '00000000: 00171234 56700000 03010200 40506070  ..4Vp.......@P`p',
    '00000010: 03003000 01000000 40600000 00000000  ..0.....@`......': '00000010: 03003000 01000000 40600000 00000000  ..0.....@`......',
  }),
  compare('extract-phone-numbers', 'a number is listed with its country code and without years, postcodes and row numbers', {
    'Tel 49 - 171 1234567': '49 - 171 1234567',
    'Phone: 44 - 20 7946 0958': '44 - 20 7946 0958',
    'Room 12 - 206 555-0147': '206 555-0147',
    '03415 - 011 1234-2051 - 219': '011 1234-2051',
    '01283 0812 3456 2719 2024': '0812 3456 2719',
    '#17 912 320 816 10115 Berlin': '912 320 816',
    '2003 532 123 64 44 1993': '532 123 64 44',
    '$1,200 45 60 80': '',
    'Scores 98 87 76 91 88': '',
  }),
  compare('pii-scanner', 'a country or area code before a spaced hyphen does not leave the phone number readable', {
    'Tel 49 - 171 1234567': 'Tel [PHONE]',
    'WhatsApp 11 - 98765-4321': 'WhatsApp [PHONE]',
    'Phone: 44 - 20 7946 0958': 'Phone: [PHONE]',
    'Tel. 7 - 912 345-67-89': 'Tel. [PHONE]',
    'Room 12 - 206 555-0147': 'Room 12 - [PHONE]',
  }),
];
