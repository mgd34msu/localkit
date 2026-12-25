// Text Redactor and PII Scanner in the page: phone numbers beside words of many languages, lists of them, bank accounts and names in capitals.
import assert from 'node:assert/strict';

const check = (tool, name, run) => ({ tool, name, async run({ open }) { const session = await open({ plainHttp: true }); await run(session); assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []); } });
const numbers = ['手机：13800138000', 'тел. 89161234567', 'Celular: 5512345678', 'Ph: 9876543210', 'Mob. 9876543210', 'Phone 9876543210', 'Tel: 2123 4567, 2123 4568', 'Phone: 555-0147 or 555-0199', 'Reach me on 2123 4567', 'since 2019 6307 8557', 'Room 5 9 1234 5678', 'EUR 25 664-218-530 42', '5 93718 06436 2024'];
const hidden = ['手机：[PHONE]', 'тел. [PHONE]', 'Celular: [PHONE]', 'Ph: [PHONE]', 'Mob. [PHONE]', 'Phone [PHONE]', 'Tel: [PHONE], [PHONE]', 'Phone: [PHONE] or [PHONE]', 'Reach me on [PHONE]', 'since [PHONE]', 'Room 5 [PHONE]', 'EUR 25 [PHONE] 42', '5 [PHONE]'];
const accounts = ['DE 89 3704 0044 0532 0130 00', 'DE89  3704  0044  0532  0130  00', 'DE12 3456 7890 1234 5678 90', 'SN08 SN01 0015 2000 0485 0000 3035', 'DZ58 0002 1000 0111 3000 0005 70', 'MA64 0115 1900 0001 2050 0053 4921', '银行账号DE89370400440532013000'];

export const checks = [
  check('pii-scanner', 'hides phone numbers behind words of other languages, in lists and beside other numbers', async (session) => {
    const { text, table } = await session.runTool('pii-scanner', { input: numbers.join('\n\n'), redact: true });
    assert.deepEqual(text.split('\n\n'), hidden);
    assert.ok(table.every(([type]) => type === 'Phone'));
    const column = await session.runTool('pii-scanner', { input: 'name;手机\n张三;13800138000\n李四;2123 4567', redact: true });
    assert.equal(column.text, 'name;手机\n张三;[PHONE]\n李四;[PHONE]');
    const cards = await session.runTool('pii-scanner', { input: '44 7700 943363 68049\n\n9123 4552 07700 905129 10115 Berlin', redact: true });
    assert.equal(cards.text, '[CARD]\n\n[CARD] 10115 Berlin');
  }),
  check('pii-scanner', 'hides two phone numbers of different countries side by side, and finds no address in a dump', async (session) => {
    const lines = { '0170-1475692 11 90718-6874': '[PHONE] [PHONE]', '089 003895-0  365 831 5893': '[PHONE]  [PHONE]', '89,00 - 20 38 73 56 - 815': '89,00 - [PHONE] - 815', '065 006 27 67 - 090-5541-3185': '[PHONE] - [PHONE]', '0049 30 1234 0171 1234567': '[PHONE]' };
    const dump = '00000050  97 01 02 69 08 63 10 40  10 47 03 17 92 63 78 83  |...i.c.@.G...cx.|';
    const { text } = await session.runTool('pii-scanner', { input: [...Object.keys(lines), dump].join('\n\n'), redact: true });
    assert.deepEqual(text.split('\n\n'), [...Object.values(lines), dump]);
  }),
  check('pii-scanner', 'hides whole lists, numbers behind phone words, cards in other digits and links to WhatsApp', async (session) => {
    const lines = {
      'Phones: 555-0147, 555-0199': 'Phones: [PHONE], [PHONE]', 'Tel: 555-0147 home, 555-0199 work': 'Tel: [PHONE] home, [PHONE] work', 'Tel: 9876543210 • 9876543211': 'Tel: [PHONE] • [PHONE]', '{"phones": ["555-0147", "555-0199"]}': '{"phones": ["[PHONE]", "[PHONE]"]}',
      'Tel: 555-0147 x12, 555-0199': 'Tel: [PHONE] x12, [PHONE]', 'Call 2036 2653': 'Call [PHONE]', 'Contact: 6200 9000': 'Contact: [PHONE]', 'Contact: 6194 8383 x12': 'Contact: [PHONE] x12', 'https://wa.me/5511987654321': 'https://wa.me/[PHONE]', '00184 06 12 34 56 78': '00184 [PHONE]',
      'Fax 5830 0532 530 30 16 9': 'Fax [CARD]', 'since 2020 089 350 421 41 2023': 'since 2020 [PHONE] 2023', 'EUR 908 30 123 9910 2022-11-19': 'EUR 908 [PHONE] 2022-11-19', '1997-09-06 1800 378 818 804': '1997-09-06 [PHONE]', '03-1234-4428-932.29': '[PHONE]', 'card ４１１１ １１１１ １１１１ １１１１': 'card [CARD]',
    };
    const { text } = await session.runTool('pii-scanner', { input: Object.keys(lines).join('\n\n'), redact: true });
    assert.deepEqual(text.split('\n\n'), Object.values(lines));
    const listed = await session.runTool('pii-scanner', { input: 'card ４１１１ １１１１ １１１１ １１１１', redact: false });
    assert.equal(listed.table[0][1], '４１１１ １１１１ １１１１ １１１１');
  }),
  check('pii-scanner', 'hides the same account numbers as Text Redactor', async (session) => {
    const wanted = accounts.map((line) => line.replace(/[A-Z]{2}.*/, '#')).join('\n');
    assert.equal((await session.runTool('pii-scanner', { input: accounts.join('\n'), redact: true })).text, wanted.replaceAll('#', '[IBAN]'));
    assert.equal((await session.runTool('text-redactor', { input: accounts.join('\n') })).text, wanted.replaceAll('#', '[account]'));
  }),
  check('text-redactor', 'finds Turkish and Greek names in capitals', async (session) => {
    const { text } = await session.runTool('text-redactor', { input: 'IŞIK and ΝΙΚΟΣ and ALİ, Işık, Νίκος, ÇAĞRI, ipek, MÜLLER, Alinin', names: 'Işık, Νίκος, Ali, Çağrı, İpek, Müller' });
    assert.equal(text, '[redacted] and [redacted] and [redacted], [redacted], [redacted], [redacted], [redacted], [redacted], Alinin');
  }),
];
