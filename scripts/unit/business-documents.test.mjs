import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { tools } from '../../src/tools/business.js';
import { tools as utilities } from '../../src/tools/utilities.js';
import { readAmounts, sumDecimals, toDecimal } from '../../src/shared/numbers.js';
import { csvTable, documentBlocks, documentSpec, documentTotals, moneyText, plainMoney, priceText, readItemList, readItems } from '../../src/shared/invoice.js';

const defaults = (tool) => Object.fromEntries(tool.fields.map((field) => [field.id, field.type === 'files' ? [] : field.value ?? '']));
const run = (id, values = {}, from = tools) => from[id].run({ ...defaults(from[id]), ...values });
const csv = async (result) => (await result.files[0].blob.text()).trim().split(/\r?\n/);

// Calculated with Python's decimal module: currency, [quantity, price], discount %, tax %, lines, subtotal, discount, tax, total.
const INVOICES = [
  ['JPY', [['3.164', '3.7'], ['32', '3'], ['4.578', '2.17']], '0', '0.5', ['12', '96', '10'], '118', '0', '1', '119'],
  ['CHF', [['32.2', '98237.54'], ['3.249', '4.39']], '5', '7.25', ['3163248.79', '14.26'], '3163263.05', '158163.15', '217869.74', '3222969.64'],
  ['KWD', [['36', '297'], ['19.0', '0.30'], ['25.4', '78115.03']], '33.333', '8.875', ['10692.000', '5.700', '1984121.762'], '1994819.462', '664933.171', '118027.408', '1447913.699'],
  ['EUR', [['38.608', '0.02']], '5', '8.875', ['0.77'], '0.77', '0.04', '0.06', '0.79'],
  ['CHF', [['28', '181.65']], '12.5', '19', ['5086.20'], '5086.20', '635.78', '845.58', '5296.00'],
  ['EUR', [['13.4', '2'], ['21.75', '4.096']], '50', '7', ['26.80', '89.09'], '115.89', '57.95', '4.06', '62.00'],
  ['JPY', [['18', '34829'], ['33.486', '350.4']], '0', '0.5', ['626922', '11733'], '638655', '0', '3193', '641848'],
  ['EUR', [['20', '2.9866']], '33.333', '0.5', ['59.73'], '59.73', '19.91', '0.20', '40.02'],
  ['USD', [['14.893', '7129'], ['36', '267'], ['21.87', '1.9736']], '33.333', '7', ['106172.20', '9612.00', '43.16'], '115827.36', '38608.73', '5405.30', '82623.93'],
  ['CHF', [['12.6', '26998.62'], ['16.7', '1'], ['12', '406']], '10', '20', ['340182.61', '16.70', '4872.00'], '345071.31', '34507.13', '62112.84', '372677.02'],
  ['JPY', [['25.93', '1925.86'], ['3.6', '17030.87'], ['11.9', '4.01']], '5', '7', ['49938', '61311', '48'], '111297', '5565', '7401', '113133'],
  ['JPY', [['31.763', '5'], ['8.316', '239.96']], '10', '8.875', ['159', '1996'], '2155', '216', '172', '2111'],
  ['USD', [['6.2', '2'], ['23.0', '47955']], '100', '20', ['12.40', '1102965.00'], '1102977.40', '1102977.40', '0.00', '0.00'],
  ['EUR', [['5.482', '4'], ['35.66', '8614.876'], ['7.858', '33419.2']], '33.333', '7', ['21.93', '307206.48', '262608.07'], '569836.48', '189943.59', '26592.50', '406485.39'],
  ['JPY', [['10', '58383.85']], '12.5', '20', ['583839'], '583839', '72980', '102172', '613031'],
  ['CHF', [['12', '3.7160']], '10', '0.5', ['44.59'], '44.59', '4.46', '0.20', '40.33'],
  ['JPY', [['19.901', '497.922']], '0', '7', ['9909'], '9909', '0', '694', '10603'],
  ['CHF', [['35', '4.0'], ['23', '348'], ['19', '287.0']], '100', '19', ['140.00', '8004.00', '5453.00'], '13597.00', '13597.00', '0.00', '0.00'],
  ['USD', [['28.4', '3.77']], '5', '7', ['107.07'], '107.07', '5.35', '7.12', '108.84'],
  ['USD', [['26.029', '3.28'], ['21.998', '5'], ['2', '2.20']], '50', '0', ['85.38', '109.99', '4.40'], '199.77', '99.89', '0.00', '99.88'],
  ['USD', [['2.64', '0.8']], '33.333', '8.875', ['2.11'], '2.11', '0.70', '0.13', '1.54'],
  ['USD', [['35.0', '91523.21'], ['33', '178'], ['11.4', '73775.9']], '5', '0', ['3203312.35', '5874.00', '841045.26'], '4050231.61', '202511.58', '0.00', '3847720.03'],
  ['JPY', [['31.3', '449.684'], ['21.38', '23753.7473']], '5', '0', ['14075', '507855'], '521930', '26097', '0', '495833'],
  ['EUR', [['31.54', '1'], ['29.02', '0.2'], ['34.442', '417.06']], '0', '7', ['31.54', '5.80', '14364.38'], '14401.72', '0.00', '1008.12', '15409.84'],
];
test('LK-455 lines, discount, tax and total are whole cents that add up', () => {
  for (const [currency, items, discount, tax, lines, ...sums] of INVOICES) {
    const totals = documentTotals(items.map(([quantity, price]) => ({ quantity, price })), { currency, discount, tax });
    const plain = (units) => plainMoney(units, currency);
    assert.deepEqual([totals.lines.map(plain), ...[totals.subtotal, totals.discount, totals.tax, totals.total].map(plain)], [lines, ...sums]);
  }
  assert.deepEqual([moneyText(123450n, 'USD'), moneyText(-1n, 'EUR'), moneyText(1235n, 'JPY'), moneyText(1235n, 'KWD').replace(/\s/g, ' '), plainMoney(-5n, 'USD')], ['$1,234.50', '-€0.01', '¥1,235', 'KWD 1.235', '-0.05']);
  assert.deepEqual(['25', '0.005', '1899.10', '0', 1e-7].map((price) => priceText(price, 'USD')), ['$25.00', '$0.005', '$1,899.10', '$0.00', '$0.0000001']);
});

test('LK-455 the printed lines, discount and tax are the amounts of the total', () => {
  const printed = (items, more) => documentBlocks({ title: 'T', items: items.map(([quantity, price]) => ({ description: 'x', quantity, price })), currency: 'USD', discount: 0, tax: 0, ...more }).blocks
    .flatMap((block) => block.type === 'table' ? block.rows.map((row) => row.slice(1).join(' ')) : block.text.split('\n')).slice(2);
  assert.deepEqual(printed([[1.5, 33.33], ['1.50', '33.33']]), ['1.5 $33.33 $50.00', '1.5 $33.33 $50.00', 'Subtotal  $100.00', 'Discount  $0.00', 'Tax  $0.00', 'Total  $100.00']);
  assert.deepEqual(printed([[1, 10.05]], { discount: 50 }).slice(1), ['Subtotal  $10.05', 'Discount  $5.03', 'Tax  $0.00', 'Total  $5.02']);
  assert.deepEqual(printed([[1, 1.37]], { discount: 5, tax: 7.25 }).slice(1), ['Subtotal  $1.37', 'Discount  $0.07', 'Tax  $0.09', 'Total  $1.39']);
});

test('LK-454 an item with too many values is named, and quoted prices with a comma are read', async () => {
  await assert.rejects(run('invoice-generator', { items: 'Desk,1,200\nLaptop,3,1,899.00' }), /^Error: Line 2, "Laptop": 4 values instead of 3\. .*"1,899\.00"/);
  const read = async (text, priced) => (await readItemList(text, priced)).map((item) => [item.description, item.quantity, item.price]);
  assert.deepEqual(await read('Laptop,3,"1,899.00"\n\n"Desk, ""oak""", 2 , "$1,200.50"\r\n19" rack,1,5,'), [['Laptop', '3', '1899.00'], ['Desk, "oak"', '2', '1200.50'], ['19" rack', '1', '5']]);
  assert.deepEqual(await read('"Wein, rot","1,5","7,25"\nGlas,2,"1.200,50"'), [['Wein, rot', '1.5', '7.25'], ['Glas', '2', '1200.50']]);
  assert.deepEqual(await read('Bolts,"1,000"', false), [['Bolts', '1000', '0']]);
  for (const [items, message] of [['A,1,2\nB,x,4', /Line 2, "B": "x" is not a quantity/], ['A,1', /Line 1, "A": enter a unit price/], ['A,-1,2', /quantity is below 0/], [',1,2', /Line 1: enter a description/],
    ['A,1,2\n"B,1,2', /Line 2: a quoted cell is not closed/], [' \n', /Enter one or more item rows/]]) await assert.rejects(run('invoice-generator', { items }), message);
  await assert.rejects(run('packing-slip', { items: 'Bolts, large,4' }), /3 values instead of 2/);
});

test('LK-142 amounts are read with brackets, signs at the end, DR and CR, currencies and both decimal separators', () => {
  const read = (cells, options) => readAmounts(cells, options).map(({ value, problem }) => value ?? problem);
  const same = { '1,200.50': '1200.50', '1.200,50': '1200.50', '-1.234,56': '-1234.56', '-7,25': '-7.25', '(12.00)': '-12.00', '12.00-': '-12.00', '30.00 DR': '-30.00', '30.00CR': '30.00', 'Dr. 12': '-12', '\u221230.00': '-30.00',
    '-$5': '-5', '$-5': '-5', '($5.00)': '-5.00', '1\u00a0234,56': '1234.56', "1'234.50": '1234.50', '1,20,000.50': '120000.50', '12,50 €': '12.50', 'CHF 12.50': '12.50', '30 CAD': '30', 'C$5': '5', '1,250': '1250', '1.250': '1.250', '0,125': '0.125',
    '1.234.567': '1234567', '+5': '5', '.5': '0.5', '-0.00': '0', '1e-7': '1e-7' };
  for (const [cell, value] of Object.entries(same)) assert.deepEqual(read([cell]), [value], cell);
  for (const cell of ['2h', 'abc', '-', '()', '-30 CR', '12.34.56', '1,2,3', '30 CRD', '--5', '0x10', '1 234 5', '10%', '1e9999']) assert.deepEqual(read([cell]), ['unreadable'], cell);
  assert.deepEqual(read(['', null, '  ']), ['empty', 'empty', 'empty']);
  // The other cells tell what 1.250 and 1,250 mean.
  assert.deepEqual(read(['85,00', '1.250', '1,250']), ['85.00', '1250', '1.250']);
  assert.deepEqual(read(['85.00', '1.250', '1,250']), ['85.00', '1.250', '1250']);
  assert.deepEqual(read(['85.00', '7,25', '1,250']), ['85.00', '7.25', 'unclear']);
  assert.deepEqual([read(['1.250'], { usual: ',' }), read(['1.250'], { decimal: ',' }), read(['7,25'], { decimal: '.' })], [['1250'], ['1250'], ['unreadable']]);
  assert.deepEqual(read(['1,5', '-2', '$5', '(3)', '4 CR'], { plain: true }), ['1.5', '-2', 'unreadable', 'unreadable', 'unreadable']);
  const sum = sumDecimals(['0.1', '0.2', '-1000000000000000.005', 3]);
  assert.equal(toDecimal(sum.units, sum.places), '-999999999999996.705');
});

test('LK-142 the bank statement gets the right amounts and names rows it cannot read', async () => {
  const mixed = await run('bank-statement-normalizer', { balanceCol: 'Balance', input: 'Date,Description,Amount,Balance\n1,a,"-1,234.56","(10.00)"\n2,b,(30.00),5\n3,c,30.00-,\n4,d,30.00 DR,-1\n5,e,abc,1\n6,f,,1\n7,g,1,899.00,3\n8,h,2.00,x' });
  assert.deepEqual(mixed.table.rows.map((row) => row.slice(2)), [[-1234.56, '-10.00'], [-30, '5'], [-30, ''], [-30, '-1'], ['', '1'], ['', '1'], ['', ''], [2, '']]);
  assert.deepEqual(mixed.stats, { Rows: 8, Credits: 2, Debits: -1324.56 });
  assert.deepEqual(mixed.skipped.map(({ input, reason }) => [input.match(/^Line \d+/)[0], reason.slice(0, 25)]), [['Line 6', 'abc is not an amount.'], ['Line 7', 'It has no amount.'], ['Line 8', 'It has more cells than th'], ['Line 9', 'The balance x is not an a']]);
  const german = await run('bank-statement-normalizer', { input: 'Datum;Text;Betrag\n1;a;-850,00\n2;b;2.500,00\n3;c;1.250', dateCol: 'Datum', descCol: 'Text', amountCol: 'Betrag' });
  assert.deepEqual([german.table.rows.map((row) => row[2]), german.stats.Credits, german.skipped], [[-850, 2500, 1250], 3750, undefined]);
});

test('LK-141 separate debit and credit columns have a field each', async () => {
  const input = 'Date,Description,Debit,Credit,Balance\n1,Salary,,"3,100.00",5000\n2,Rent,"1,800.00",,3200';
  const values = { input, amountCol: 'Debit', debitCredit: true };
  const rows = async (more) => (await run('bank-statement-normalizer', { ...values, ...more })).table.rows.map((row) => row.slice(2));
  assert.deepEqual(await rows({}), [[3100, ''], [-1800, '']]);
  assert.deepEqual(await rows({ balanceCol: 'Balance' }), [[3100, '5000'], [-1800, '3200']]);
  assert.deepEqual(await rows({ input: input.replace('"1,800.00"', '-1800') }), [[3100, ''], [-1800, '']], 'debits with a minus sign');
  assert.deepEqual(await rows({ input: input + '\n3,Refund,-20,,3220' }), [[3100, ''], [-1800, ''], [20, '']], 'a refund among debits without one');
  await assert.rejects(run('bank-statement-normalizer', { ...values, creditCol: '' }), /Enter the name of the credit column/);
  await assert.rejects(run('bank-statement-normalizer', { ...values, creditCol: 'Haben' }), /no column "Haben" for the credit\. Found: Date, Description, Debit, Credit, Balance/);
  // Stored values of 1.1.0, where the balance field named the credit column.
  const { upgrade } = tools['bank-statement-normalizer'];
  assert.deepEqual(await rows(upgrade({ ...values, balanceCol: 'Credit' })), [[3100, ''], [-1800, '']]);
  assert.deepEqual(upgrade({ balanceCol: 'Balance', debitCredit: false }), { balanceCol: 'Balance', debitCredit: false });
});

test('LK-143 LK-496 the billable report writes plain amounts in quoted cells and refuses rows it cannot read', async () => {
  const report = await run('billable-report', { input: 'client,date,HOURS,Rate\n"Smith, Jones LLC",2026-01-05,30,$50\nLin,2026-01-05,"1,5",65\nLin,2026-01-06,0.1,0.05' });
  assert.deepEqual(await csv(report), ['Client,Entries,Hours,Amount', '"Smith, Jones LLC",1,30,1500.00', 'Lin,2,1.6,97.51']);
  assert.deepEqual([report.stats, report.table.rows[0]], [{ Clients: 2, 'Total billable': '$1,597.51' }, ['Smith, Jones LLC', 1, 30, '$1,500.00']]);
  const fails = (input, message) => assert.rejects(run('billable-report', { input }), message);
  await fails('Client,Date,Hours,Rate\nBob,2026,2h,50\nAmy,2026,2,\nCy,2026,2,1,500.00', /Line 2: "2h" is not a number for the hours\. Line 3 has no rate\. Line 4 has more cells/);
  await fails('Client,Date,Time,Rate\nBob,2026,2,50', /There is no Hours column.*Found: Client, Date, Time, Rate/);
});

test('LK-859 the break-even point is exact for decimal prices', async () => {
  const units = async (cost, variable, price) => { const { stats } = await run('break-even-calculator', { cost, variable, price }); return [stats.Units, stats.Revenue]; };
  assert.deepEqual([await units(100, 1.1, 1.2), await units(100, 0.2, 0.3), await units(1000, 16, 25), await units(0, 1, 2)], [[1000, 1200], [1000, 300], [112, 2800], [0, 0]]);
  for (let cents = 1; cents < 400; cents += 7) for (let margin = 1; margin < 200; margin += 13) {
    assert.equal((await units(1000, cents / 100, (cents + margin) / 100))[0], Math.ceil(100000 / margin), `${cents} ${margin}`);
  }
});

test('LK-860 late fee, total and text show the same cents', async () => {
  assert.deepEqual((await run('late-fee-calculator', { amount: 1005, days: 5, rate: 7.3 })).stats, { 'Days charged': 5, 'Late fee': 1.01, Total: 1006.01, 'Fee text': '$1.01 at 7.3% per year' });
  assert.equal((await run('late-fee-calculator', { mode: 'Daily compounding' })).stats['Late fee'], 11.89);
});

test('whole results of the calculators keep all their digits', async () => {
  assert.equal((await run('revenue-calculator', { price: 1234567, count: 1234567, refund: 0 })).stats.Revenue, 1524155677489);
});

test('LK-134 LK-381 LK-490 default dates are the local day at the time the form is drawn', () => {
  const zone = process.env.TZ;
  const value = (list, id, field) => list[id].fields.find((item) => item.id === field).value;
  try {
    for (const [name, instant, day] of [['America/Los_Angeles', '2027-01-01T05:30:00Z', '2026-12-31'], ['Pacific/Auckland', '2026-12-31T11:30:00Z', '2027-01-01'], ['America/Los_Angeles', '2027-01-01T08:30:00Z', '2027-01-01']]) {
      process.env.TZ = name;
      mock.timers.enable({ apis: ['Date'], now: new Date(instant) });
      for (const id of ['invoice-generator', 'receipt-generator', 'packing-slip', 'invoice-hours']) assert.equal(value(tools, id, 'date'), day, id);
      assert.equal(value(tools, 'recurring-invoice-pack', 'startMonth'), day.slice(0, 7));
      for (const [id, field] of [['date-difference', 'end'], ['working-days', 'end'], ['add-days', 'start'], ['week-number', 'start'], ['age-calculator', 'end'], ['meeting-window-finder', 'date']]) assert.equal(value(utilities, id, field), day, id);
      assert.equal(value(utilities, 'relative-time', 'date'), day + 'T12:00:00Z');
      mock.timers.reset();
    }
  } finally { mock.timers.reset(); if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});

test('LK-383 a document is checked before it is used, and documents of 1.1.0 open', () => {
  const old = { template: 'quote', docTitle: '', identifier: '', date: '', currency: 'CHF', paper: 'A4', landscape: true, sender: 'A', recipient: 'B', items: [{ description: 'x', qty: '2', price: '3.50' }], discount: '5', tax: '', notes: '', headerText: '', watermarkText: '', watermarkOpacity: '10', footerText: '', accent: '#112233' };
  const read = documentSpec(old);
  assert.deepEqual({ ...read, startMonth: 0, months: 0, prefix: 0 }, { ...old, startMonth: 0, months: 0, prefix: 0 });
  assert.deepEqual([read.months, read.prefix], ['6', 'INV']);
  const fails = (value, message) => assert.throws(() => documentSpec(value), message);
  fails({ name: 'localkit', version: '1.1.0' }, /no line items/);
  fails([1, 2, 3], /no line items/);
  fails(null, /no line items/);
  fails({ ...old, currency: 'SEK' }, /Its currency is "SEK", but must be one of USD/);
  fails({ ...old, template: 'toString' }, /Its template/);
  fails({ ...old, paper: 'A0' }, /Its paper/);
  fails({ ...old, items: [{ description: 'x', qty: { a: 1 } }] }, /Item 1 has a qty that is not/);
  fails({ ...old, sender: ['x'] }, /Its sender/);
  const repaired = documentSpec({ ...old, currency: '', items: 'x', sender: 5 }, { repair: true });
  assert.deepEqual([repaired.currency, repaired.items.length, repaired.sender, repaired.identifier], ['USD', 1, '5', '']);
});

test('typed items of Document Studio name what cannot be read', () => {
  const read = readItems([{ description: 'a', qty: '2', price: '1,899.00' }, { description: 'b', qty: '', price: 'x' }, { description: ' ', qty: '1', price: '1' }]);
  assert.deepEqual(read.map((item) => [item.quantity, item.price, item.problem]), [['2', '1899.00', ''], ['0', '0', 'enter a quantity'], ['1', '1', 'enter a description']]);
  assert.deepEqual(documentBlocks({ title: 'T', items: read, priced: false }).blocks.find((block) => block.type === 'table').headers, ['Item', 'Qty']);
});

test('CSV rows keep their line numbers behind line breaks in cells', async () => {
  const table = await csvTable('\nA,B,A\r\n"x\r\ny",1,2\r\n\r\nz,3,4,5\n');
  assert.deepEqual([table.headers, table.rows.map((row) => [row.line, row.extra])], [['A', 'B', 'A_1'], [[3, false], [6, true]]]);
  assert.deepEqual([table.column(' b '), table.column('A_1'), table.column(''), table.column('c')], [1, 2, -1, -1]);
});
