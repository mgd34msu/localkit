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
];
