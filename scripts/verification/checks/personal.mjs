// Text Redactor and PII Scanner in the page: phone numbers beside words of many languages, lists of them, bank accounts and names in capitals.
import assert from 'node:assert/strict';

const check = (tool, name, run) => ({ tool, name, async run({ open }) { const session = await open({ plainHttp: true }); await run(session); assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []); } });
const numbers = ['手机：13800138000', 'тел. 89161234567', 'Celular: 5512345678', 'Ph: 9876543210', 'Mob. 9876543210', 'Phone 9876543210', 'Tel: 2123 4567, 2123 4568', 'Phone: 555-0147 or 555-0199', 'Reach me on 2123 4567', 'since 2019 6307 8557', 'Room 5 9 1234 5678', 'EUR 25 664-218-530 42', '5 93718 06436 2024'];
const hidden = ['手机：[PHONE]', 'тел. [PHONE]', 'Celular: [PHONE]', 'Ph: [PHONE]', 'Mob. [PHONE]', 'Phone [PHONE]', 'Tel: [PHONE], [PHONE]', 'Phone: [PHONE] or [PHONE]', 'Reach me on [PHONE]', 'since 2019 [PHONE]', 'Room 5 [PHONE]', 'EUR 25 [PHONE] 42', '5 [PHONE]'];
const accounts = ['DE 89 3704 0044 0532 0130 00', 'DE89  3704  0044  0532  0130  00', 'DE12 3456 7890 1234 5678 90', 'SN08 SN01 0015 2000 0485 0000 3035', 'DZ58 0002 1000 0111 3000 0005 70', 'MA64 0115 1900 0001 2050 0053 4921', '银行账号DE89370400440532013000'];

export const checks = [
  check('pii-scanner', 'LK-231 numbers dialled with 00, behind customer numbers, counted labels and in lists with words are hidden to their last digit', async (session) => {
    const lines = {
      '0033 6 80 35 09 84 0177 066 6184': '[PHONE] [PHONE]', '0090 532 566 03 57 0090 532 960 45 41': '[PHONE] [PHONE]', '0049 30 9486448 (11) 91189-4464': '[PHONE] [PHONE]', '0173-2095633 (11) 97748-3412': '[PHONE] [PHONE]', '2966 1387 / 0033 6 45 46 93 56': '[PHONE] / [PHONE]',
      '00572 134 0877 3317': '[PHONE]', '00849 8 901 273-17-27': '[PHONE]', '621 340 520 2377 2368': '[PHONE] [PHONE]', '551 630 198 4111 1111 1111 1111': '[PHONE] [CARD]', 'Phone 1: 5511912345678': 'Phone 1: [PHONE]', 'Phone:\n5511912345678': 'Phone:\n[PHONE]',
      'Tel: 555-0147 home 555-0199 work': 'Tel: [PHONE] home [PHONE] work', 'Tel: 555-0147 (home)  555-0199 (work)': 'Tel: [PHONE] (home)  [PHONE] (work)', 'Phones:\n- 555-0147 home\n- 555-0199 work': 'Phones:\n- [PHONE] home\n- [PHONE] work', 'Phones:\n555-0147\n\n555-0199': 'Phones:\n[PHONE]\n\n[PHONE]',
      '{\\"phones\\":[\\"555-0147\\",\\"555-0199\\"]}': '{\\"phones\\":[\\"[PHONE]\\",\\"[PHONE]\\"]}', 'card ４１１１ １１１１ １１１１ １１１１': 'card [CARD]', 'ts 1712345678901': 'ts 1712345678901',
    };
    const { text } = await session.runTool('pii-scanner', { input: Object.keys(lines).join('\n\n\n\n'), redact: true });
    assert.deepEqual(text.split('\n\n\n\n'), Object.values(lines));
  }),
  ...['pii-scanner', 'text-redactor'].map((tool) => check(tool, 'LK-232 finds no address in the characters behind a dump, and the one that is there', async (session) => {
    const rows = '000000e0  86 db 4e 40 44 c5 71 83  90 e9 fc b3 d2 5c 40 40  |..N@D.q......\\@@|\n0x0010:  864e 4044 c571 8390 e9fc b3d2 5c40 4044  .N@D.q......\\@@D', real = '\n00000060  01 61 64 61 40 65 78 61  6d 70 6c 65 2e 6f 72 67  |.ada@example.org|';
    const { text } = await session.runTool(tool, { input: rows + real, ...tool === 'pii-scanner' && { redact: true } });
    assert.equal(text, rows + real.replace('ada@example.org', tool === 'pii-scanner' ? '[EMAIL]' : '[email]'));
  })),
  check('pii-scanner', 'LK-232 340,000 characters with addresses in one line do not hold up the page', async (session) => {
    const { text } = await session.runTool('pii-scanner', { input: 'ada@example..org '.repeat(20000), redact: true });
    assert.equal(text.trimEnd(), '[EMAIL] '.repeat(20000).trimEnd());
  }),
  check('text-redactor', 'LK-231 hides the groups in front of a phone number in full-width, Arabic and Hindi digits', async (session) => {
    const lines = ['９３７１８ ０６４３６ ２０２４', '５１２ ７６２ ０１７１ ４６２１１９１', '९३७१८ ०६४३६ २०२४', '93718 06436 2024'];
    const { text } = await session.runTool('text-redactor', { input: lines.join('\n\n') });
    assert.deepEqual(text.split('\n\n'), lines.map(() => '[phone]'));
  }),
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
  check('pii-scanner', 'hides phone numbers beside cards, years, amounts and two spaces whole, and those dialled with an 8', async (session) => {
    const lines = {
      '1800 152 161 4111 1111 1111 1111': '[PHONE] [CARD]', '06 1 130 5136 4111 1111 1111 1111': '[PHONE] [CARD]', 'Fax 3646 089 435 215 35 6196': 'Fax [CARD]', '2020 612 345 678 2023': '2020 [PHONE]', '1997-09-06 612 345 678 804': '1997-09-06 [PHONE]', '2018-0171 1234567': '[PHONE]',
      'Phone: 312-555-0147  13802478090': 'Phone: [PHONE]  [PHONE]', 'Handy: +1 312-555-0072  7700 986084': 'Handy: [PHONE]  [PHONE]', '8 (029) 491-19-11': '[PHONE]', '8 727 250 12 34': '[PHONE]', '8 0162 123456': '[PHONE]', '13800138000-12': '[PHONE]', '812 3456 5101': '[PHONE]', '$91,283 9123 6436 271,86': '$91,283 [PHONE] 271,86',
    };
    const { text } = await session.runTool('pii-scanner', { input: Object.keys(lines).join('\n\n'), redact: true });
    assert.deepEqual(text.split('\n\n'), Object.values(lines));
  }),
  check('pii-scanner', 'leaves counts and amounts below a heading that only mentions phones', async (session) => {
    const tables = ['Phone calls per day\n100 200 300\n120 230 310', 'country;mobile;fixed\nDE;107 400 000;38 200 000\nFR;77 800 000;37 900 000', 'iPhone 15 sizes\n1179 2556', 'stem cells\n2200 1800', 'Headphones test\n20 20000 105'];
    assert.equal((await session.runTool('pii-scanner', { input: tables.join('\n\n'), redact: true })).text, tables.join('\n\n'));
    assert.equal((await session.runTool('pii-scanner', { input: 'name;Mobile\nAda;71 123 456\n\nPhone\n100 200 300', redact: true })).text, 'name;Mobile\nAda;[PHONE]\n\nPhone\n[PHONE]');
  }),
  check('pii-scanner', 'LK-231 amounts, years and sizes beside phone numbers and cards stay, numbers below "Phone line" and behind 002 are hidden', async (session) => {
    const lines = {
      '0033 8 56 43 13 08 1225 2024 x': '[PHONE] 1225 2024 x', '0171-1234567 - 1 250 000 EUR': '[PHONE] - 1 250 000 EUR', '089/123456 - 2 500 000 Stück': '[PHONE] - 2 500 000 Stück', '089-1234567 - 120.50 - 2024': '[PHONE] - 120.50 - 2024',
      'Paid $1,850 4111 1111 1111 1111': 'Paid $1,850 [CARD]', 'Order 850 4111 1111 1111 1111': 'Order 850 [CARD]', '2024-06-14 5903 378636403725596': '2024-06-14 [CARD]', '138 002 0100 892 7873': '138 [PHONE]', '030 002 0102 062 9305': '030 [PHONE]', '089 003895-0 365 831 5893': '[PHONE]-[PHONE]',
      '812 9305 8692 9619 7678': '[PHONE] [PHONE]', 'id;w;h;d\n1;850 1230 1675;4\n2;861 1330 1675;4': 'id;w;h;d\n1;850 1230 1675;4\n2;861 1330 1675;4',
      'Name,Phone line\nAda,71 123 456\nBob,555 0147': 'Name,Phone line\nAda,[PHONE]\nBob,[PHONE]', 'Name;Phone (office hours)\nAda;555 0147': 'Name;Phone (office hours)\nAda;[PHONE]',
    };
    const { text } = await session.runTool('pii-scanner', { input: Object.keys(lines).join('\n\n'), redact: true });
    assert.deepEqual(text.split('\n\n'), Object.values(lines));
  }),
  check('pii-scanner', 'LK-231 hides numbers behind the code of a country and a hyphen, Chinese ones with an extension, and whole numbers in cells', async (session) => {
    const lines = {
      '13800138000-1234': '[PHONE]-1234', 'Tel 33 - 6 12 34 56 78': 'Tel [PHONE]', 'Fax 33 - 6 12 34 56 78': 'Fax [PHONE]', '49 - 171 1234567': '[PHONE]', '11 - 98765-4321': '[PHONE]', '44 - 20 7946 0958': '[PHONE]', '04507 - 11 1234 9842': '04507 - [PHONE]',
      'Room 44 - 20 7946 0958': 'Room 44 - [PHONE]', 'Suite 11 - 98765-4321': 'Suite 11 - [PHONE]', 'Tel. 011 1234-2059 614 94 17 69 x': 'Tel. [PHONE] [PHONE] x', 'Ada,$450,254 712 345 678,60601': 'Ada,$450,[PHONE],60601', 'Ada,$450,254 712 345 678,12': 'Ada,$450,[PHONE],12',
      'Score 33 - 6 12 34 56 78': 'Score 33 - 6 12 34 56 78', '33 - 100 200 300': '33 - 100 200 300', 'order 13800138000-1234': 'order 13800138000-1234',
    };
    const { text } = await session.runTool('pii-scanner', { input: Object.keys(lines).join('\n\n'), redact: true });
    assert.deepEqual(text.split('\n\n'), Object.values(lines));
  }),
  check('pii-scanner', 'LK-231 hides what Text Redactor hides: Danish numbers with 00, 98765-4321 in lists, numbers behind an amount and in towns with five digits', async (session) => {
    const lines = {
      '12 00 45 22 14 00 84': '12 [PHONE]', '9 - 98765-4320\n10 - 98765-4321 5555555555554444\n11 - 95811-4234': '9 - [PHONE]\n10 - [PHONE] [CARD]\n11 - [PHONE]', '$1,200 6268 8841 2024': '$1,200 [PHONE] 2024', '8 (01512) 2-34-56': '[PHONE]', '8 49624 23-456': '[PHONE]',
      'Ada,$450,254 712 345 678 12': 'Ada,$450,[PHONE] 12', '11 95028-5665 0170 9631520': '[CARD]', 'Seattle, WA 98765-4320': 'Seattle, WA 98765-4320', 'part no. 98765-4320': 'part no. 98765-4320', '$1,200 1410 1536 2024': '$1,200 1410 1536 2024',
    };
    const { text } = await session.runTool('pii-scanner', { input: Object.keys(lines).join('\n\n'), redact: true });
    assert.deepEqual(text.split('\n\n'), Object.values(lines));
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
