// Numbers as people type them into documents, and how a document of Document Studio is read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ENTRIES, documentSpec, documentTotals, entryValue, moneyText, readEntry, readItems, settleItems } from '../../src/shared/invoice.js';
import { fromStep } from '../../src/shared/fields.js';
import { onePress } from '../../src/shared/studio.js';
import { tools } from '../../src/tools/business.js';

const row = (price, qty = '1', more = {}) => ({ description: 'Item', qty, price, ...more });
const prices = (items) => readItems(items).map((item) => (item.priceProblem ? '?' : Number(item.price)));

test('a price that can be read in two ways stays as it was read when other rows change', () => {
  let items = settleItems([row('1.500')], { index: 0, key: 'price' });
  assert.deepEqual(prices(items), [1.5]);
  items = settleItems([...items, row('7,25')], { index: 1, key: 'price' });
  assert.deepEqual(prices(items), [1.5, 7.25]);
  assert.deepEqual(prices(settleItems(items.slice(0, 1))), [1.5]);
  // The other way round
  items = settleItems([row('1,500')], { index: 0, key: 'price' });
  items = settleItems([...items, row('2,75')], { index: 1, key: 'price' });
  assert.deepEqual(prices(items), [1500, 2.75]);
  // Next to 7,25 a new 1.500 is a thousand and more, and it stays that when the row that decided goes.
  items = settleItems([row('7,25'), row('1.500')], { index: 1, key: 'price' });
  assert.deepEqual(prices(items), [7.25, 1500]);
  assert.deepEqual(prices(settleItems(items.slice(1))), [1500]);
  // Typing it again decides again.
  assert.deepEqual(prices(settleItems(items.slice(1), { index: 0, key: 'price' })), [1.5]);
});

test('the quantity counts when a price is typed, and numbers of both kinds leave it open', () => {
  assert.deepEqual(prices(settleItems([row('1.500', '7,25')], { index: 0, key: 'price' })), [1500]);
  const mixed = settleItems([row('7,25'), row('3.50'), row('1.500')], { index: 2, key: 'price' });
  assert.deepEqual(prices(mixed), [7.25, 3.5, '?']);
  assert.match(readItems(mixed)[2].priceProblem, /can be read in two ways/);
});

test('the 0.00 of a row that is not filled in yet does not say how the other prices are written', () => {
  const items = settleItems([row('7,25'), row('1.500'), row('0.00')], { index: 1, key: 'price' });
  assert.deepEqual(prices(items), [7.25, 1500, 0]);
  assert.deepEqual(prices(settleItems([row('3.50'), row('1,500'), row('0,00')], { index: 1, key: 'price' })), [3.5, 1500, 0]);
});

test('documents that are stored without this decision open with the totals they had', () => {
  const total = (list) => {
    const { items } = documentSpec({ items: list });
    return [items, moneyText(documentTotals(readItems(items), { currency: 'EUR' }).total, 'EUR')];
  };
  assert.equal(total([row('1.500')])[1], '€1.50');
  assert.equal(total([row('1.500'), row('7,25')])[1], '€1,507.25');
  assert.equal(total([row('1.500', '7,25')])[1], '€10.88');
  const [items] = total([row('1.500'), row('7,25')]);
  assert.deepEqual(prices(documentSpec({ items: items.slice(0, 1) }).items), [1500], 'and keep it from then on');
  // A separator that does not belong to the text is left out.
  assert.deepEqual(documentSpec({ items: [row('7,25', '1', { priceDecimal: '.', qtyDecimal: 'x' })] }).items, [row('7,25')]);
});

test('discount, tax, opacity and months take a comma or a point and are never changed to fit', () => {
  const read = (part, typed) => { const { value, problem } = readEntry(typed, ENTRIES[part]); return problem || value; };
  for (const [typed, value] of [['8,1', '8.1'], ['8.1', '8.1'], ['8,125', '8.125'], [' 7.7 % ', '7.7'], [8.1, '8.1'], ['', '0'], ['19', '19'], ['8,', '8']]) assert.equal(read('tax', typed), value, String(typed));
  assert.equal(read('tax', '8,1x'), 'Tax: "8,1x" is not a number of 0 or more');
  assert.equal(read('tax', '-1'), 'Tax: "-1" is not a number of 0 or more');
  assert.equal(read('discount', '150'), 'Discount: "150" is not a number from 0 to 100');
  assert.equal(read('discount', '100'), '100');
  assert.equal(read('watermarkOpacity', '101'), 'Watermark opacity: "101" is not a number from 0 to 100');
  assert.equal(read('watermarkOpacity', ''), '');
  for (const typed of ['99', '0', '6,5', '1,000', '-2', '1e1']) assert.equal(read('months', typed), `Months: "${typed}" is not a whole number from 1 to 60`);
  assert.equal(read('months', ''), 'Months: enter a whole number from 1 to 60');
  assert.throws(() => entryValue('x', ENTRIES.discount), /^Error: Discount: "x" is not a number from 0 to 100\.$/);
});

test('a day that is not in the calendar is refused like any other wrong date', () => {
  const dateOf = (date) => documentSpec({ items: [], date }).date;
  for (const date of ['2026-02-28', '2028-02-29', '2000-02-29', '', '12026-04-30']) assert.equal(dateOf(date), date);
  for (const date of ['2026-02-31', '2026-02-29', '2100-02-29', '2026-04-31', '2026-13-01', '2026-01-00', '0000-01-01', '31.12.2026']) assert.throws(() => dateOf(date), /Its date is .* but must be a date such as 2026-01-31/, date);
  assert.throws(() => documentSpec({ items: [], startMonth: '2026-13' }), /must be a month such as 2026-01/);
  assert.deepEqual([documentSpec({ items: [], tax: '8,1', discount: 5 }).tax, documentSpec({ items: [], discount: 5 }).discount], ['8,1', '5']);
});

test('the invoice tools name a number that they cannot read', async () => {
  const run = (id, values) => tools[id].run({ ...Object.fromEntries(tools[id].fields.map((field) => [field.id, field.type === 'files' ? [] : field.value])), ...values });
  await assert.rejects(run('invoice-generator', { tax: 'abc' }), /^Error: Tax: "abc" is not a number of 0 or more\.$/);
  await assert.rejects(run('quote-generator', { discount: '150' }), /^Error: Discount: "150" is not a number from 0 to 100\.$/);
  await assert.rejects(run('receipt-generator', { watermarkText: 'DRAFT', watermarkOpacity: '150' }), /^Error: Watermark opacity: "150"/);
  await assert.rejects(run('recurring-invoice-pack', { amount: '12x' }), /^Error: Monthly amount: "12x"/);
  await assert.rejects(run('recurring-invoice-pack', { count: '2,5' }), /^Error: Invoices to generate: "2,5" is not a whole number/);
  await assert.rejects(run('invoice-hours', { hours: '2h' }), /^Error: Hours: "2h"/);
  await assert.rejects(run('invoice-hours', { hours: '$5' }), /^Error: Hours: "\$5"/);
  // Hours are read like a quantity: with a separator between thousands, or before decimals.
  for (const [typed, value] of [['1,500', '1500'], ['7,5', '7.5'], ['7.25', '7.25'], ['1.500,5', '1500.5'], ['25', '25']]) assert.equal(entryValue(typed, { label: 'Hours', quantity: true }), value, typed);
});

test('a number that a recipe has stored as cleared stays cleared where the field takes text now', () => {
  assert.deepEqual(fromStep([{ id: 'tax', type: 'text', value: '0' }, { id: 'count', type: 'number', value: 3 }], { tax: null, count: null }), { tax: '', count: '' });
});

test('work that a button starts runs once at a time, and again when its input has changed', async () => {
  let calls = 0, state = 'a', finish;
  const press = onePress(() => { calls++; return new Promise((resolve) => { finish = resolve; }); }, () => ({ state }));
  const first = press({ detail: 1 });
  press({ detail: 1 });
  press();
  assert.equal(calls, 1);
  finish();
  await first;
  press({ detail: 2 });
  assert.equal(calls, 1, 'the second click of a double click');
  press({ detail: 1 });
  state = 'b';
  press({ detail: 1 });
  assert.equal(calls, 3);
});
