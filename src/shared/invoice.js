// Money and business documents: totals in whole cents, the blocks of an invoice, item lists and tables with amounts as
// text, and the document that Document Studio stores. No page access.
import { decimalUnits, fromUnits, readAmounts, toDecimal } from './numbers.js';
import { CURRENCIES, localDate } from '../tools/schema.js';

export { CURRENCIES };
export const PAPERS = ['Letter', 'A4', 'Legal'];
export const TEMPLATES = {
  invoice: { label: 'Invoice', priced: true },
  bill: { label: 'Bill', priced: true },
  receipt: { label: 'Receipt', priced: true },
  quote: { label: 'Quote', priced: true },
  proforma: { label: 'Pro forma invoice', priced: true },
  'credit-note': { label: 'Credit note', priced: true },
  'purchase-order': { label: 'Purchase order', priced: true },
  'expense-report': { label: 'Expense report', priced: true },
  'packing-slip': { label: 'Packing slip', priced: false },
};

// ---- Amounts. Totals are BigInt in the smallest unit of the currency: cents, whole yen, or thousandths of a dinar.
const formats = new Map();
function formatOf(currency, digits) {
  const key = currency + digits;
  if (!formats.has(key)) formats.set(key, new Intl.NumberFormat('en-US', { style: 'currency', currency, ...(digits === undefined ? {} : { maximumFractionDigits: digits }) }));
  return formats.get(key);
}
export const currencyDigits = currency => formatOf(currency).resolvedOptions().maximumFractionDigits;
// 123450n and USD give $1,234.50.
export const moneyText = (units, currency) => formatOf(currency).format(`${units}e-${currencyDigits(currency)}`);
// 123450n and USD give 1234.50, for files that other programs read.
export const plainMoney = (units, currency) => toDecimal(units, currencyDigits(currency));
// A unit price with all its decimals: $0.005, so that quantity x price gives the printed amount.
export function priceText(price, currency) {
  const { units: [units], places } = decimalUnits(price), needed = units ? places - String(units).match(/(?<!0)0*$/)[0].length : 0;
  return formatOf(currency, Math.min(20, Math.max(currencyDigits(currency), needed))).format(`${units}e-${places}`);
}
// a / b as a whole number, halves away from zero.
export function divideRounded(a, b) {
  if (b < 0n) [a, b] = [-a, -b];
  return (a < 0n ? -1n : 1n) * (((a < 0n ? -a : a) * 2n + b) / (b * 2n));
}
// The product of decimal numbers or texts in the smallest unit of the currency. `divisor` is a BigInt.
export function moneyUnits(currency, factors, divisor = 1n) {
  let product = 1n, places = 0;
  for (const factor of factors) { const { units: [units], places: own } = decimalUnits(factor); product *= units; places += own; }
  return divideRounded(product * 10n ** BigInt(currencyDigits(currency)), 10n ** BigInt(places) * divisor);
}
const percentOf = (units, percent) => { const { units: [rate], places } = decimalUnits(percent); return divideRounded(units * rate, 10n ** BigInt(places + 2)); };
// Every line, the discount and the tax are rounded, and the total adds up the rounded amounts, as they are printed.
export function documentTotals(items, { currency, discount = 0, tax = 0 }) {
  const lines = items.map(({ quantity, price }) => moneyUnits(currency, [quantity, price]));
  const subtotal = lines.reduce((sum, line) => sum + line, 0n);
  const discounted = percentOf(subtotal, discount), taxed = percentOf(subtotal - discounted, tax);
  return { lines, subtotal, discount: discounted, tax: taxed, total: subtotal - discounted + taxed };
}

// ---- Printed documents
// The blocks for documentPDF(), and the totals. Items are { description, quantity, price } with numbers or decimal texts.
// Without `discount` there is no line for it. With priced: false there are no amounts.
export function documentBlocks({ title, number = '', headerText = '', sender = '', recipient = '', notes = '', items, priced = true, currency, discount, tax }) {
  const totals = priced ? documentTotals(items, { currency, discount, tax }) : null, money = units => moneyText(units, currency);
  const quantity = value => { const { units: [units], places } = decimalUnits(value); return fromUnits(units, places); };
  const part = (name, text) => text.trim() ? [{ type: 'heading', text: name, size: 13 }, { text }] : [];
  const blocks = [
    { text: title, type: 'heading', size: 30 }, { text: number, type: 'muted' },
    ...(headerText.trim() ? [{ text: headerText.trim(), type: 'muted' }] : []),
    ...part('From', sender), ...part('To', recipient),
    {
      type: 'table',
      headers: priced ? ['Item', 'Qty', 'Unit amount', 'Amount'] : ['Item', 'Qty'],
      rows: items.map((item, i) => [item.description, quantity(item.quantity), ...(priced ? [priceText(item.price, currency), money(totals.lines[i])] : [])]),
      widths: priced ? [.47, .1, .21, .22] : [.8, .2],
    },
    ...(priced ? [
      { text: [['Subtotal', totals.subtotal], ...(discount === undefined ? [] : [['Discount', totals.discount]]), ['Tax', totals.tax]].map(([name, units]) => `${name}  ${money(units)}`).join('\n') },
      { type: 'heading', text: `Total  ${money(totals.total)}`, size: 16 },
    ] : []),
    ...part('Notes', notes),
  ];
  return { blocks, totals };
}

// ---- Typed numbers, with a decimal point or a decimal comma
// 1.500 and 1,500 can be read in two ways. How such a quantity or price was read stays with the item, as the decimal
// separator in `qtyDecimal` or `priceDecimal`, so that a change in another row does not change this one.
const DECIMALS = { qty: 'qtyDecimal', price: 'priceDecimal' };
const isDecimal = mark => mark === '.' || mark === ',';
// The value of a typed number for each decimal separator, and the separator that its text shows: '.', ',', '' for neither, as
// in 15, or 'either'. The 0.00 of a new row says nothing about the person who types the other prices.
function waysOf(typed, plain) {
  const [point, comma] = ['.', ','].map(decimal => readAmounts([typed], { decimal, plain })[0]);
  return { '.': point, ',': comma, shows: point.value === comma.value || (point.value ?? comma.value) === '0' ? '' : point.value === undefined ? ',' : comma.value === undefined ? '.' : 'either' };
}
// Decides how the numbers that can be read in two ways are read, and returns the items with that. What was decided before
// stays. The other numbers of the same column decide, and next to numbers of both kinds nothing is decided. Without others a
// comma stands between thousands and a point before decimals. `typed` is { index, key } for the number that was just typed:
// it is decided anew, and then the numbers of the other column count too, where those of its own say nothing.
export function settleItems(items, typed) {
  const keys = Object.keys(DECIMALS), cells = items.map(item => keys.map(key => waysOf(item[key], key === 'qty').shows));
  const settled = items.map((item, index) => {
    const next = { ...item };
    keys.forEach((key, column) => {
      if (cells[index][column] !== 'either' || !isDecimal(item[DECIMALS[key]]) || typed?.index === index && typed.key === key) delete next[DECIMALS[key]];
    });
    return next;
  });
  const marks = keys.map((key, column) => [...new Set(settled.map((item, index) => item[DECIMALS[key]] || cells[index][column]).filter(isDecimal))]);
  settled.forEach((item, index) => keys.forEach((key, column) => {
    if (cells[index][column] !== 'either' || item[DECIMALS[key]]) return;
    const [mark = '.', other] = marks[column].length || !typed ? marks[column] : marks[1 - column];
    if (!other) item[DECIMALS[key]] = mark;
  }));
  return settled;
}
// Reads the quantities and unit prices of items that hold typed text: { description, qty, price }. Returns the items for
// documentTotals(). What cannot be read has a `problem`, such as '"2h" is not a quantity', and counts as 0. `twoWays` says
// that a number of the item could have been read in another way.
export function readItems(items, priced = true) {
  return settleItems(items).map(item => {
    const read = (key, name) => {
      const typed = item[key], ways = waysOf(typed, key === 'qty'), decimal = item[DECIMALS[key]], twoWays = ways.shows === 'either';
      const { value, problem } = twoWays ? ways[decimal] || { problem: 'unclear' } : ways['.'].value === undefined ? ways[','] : ways['.'];
      return {
        value, twoWays,
        problem: problem === 'empty' ? `enter a ${name}` : problem === 'unclear' ? `"${typed}" can be read in two ways. Write the ${name} without a separator between thousands`
          : problem ? `"${String(typed).trim()}" is not a ${name}` : value.startsWith('-') ? `the ${name} is below 0` : '',
      };
    };
    const quantity = read('qty', 'quantity'), price = priced ? read('price', 'unit price') : { problem: '', value: '0', twoWays: false };
    return {
      description: item.description,
      quantity: quantity.problem ? '0' : quantity.value, price: price.problem ? '0' : price.value,
      quantityProblem: quantity.problem, priceProblem: price.problem, twoWays: quantity.twoWays || price.twoWays,
      problem: (item.description || '').trim() ? quantity.problem || price.problem : 'enter a description',
    };
  });
}
// The numbers of a document that have a field of their own. `empty` is what an empty field means.
export const ENTRIES = {
  discount: { label: 'Discount', max: 100, empty: '0' },
  tax: { label: 'Tax', empty: '0' },
  watermarkOpacity: { label: 'Watermark opacity', max: 100, empty: '' },
  months: { label: 'Months', min: 1, max: 60, whole: true },
};
// Reads what was typed into such a field. Returns { value, problem }: a decimal text such as '8.1', and what is wrong, with the
// name of the field. A separator stands before decimals, so 8,125 is 8.125. An `amount` is read like a price in readItems(), and
// a `quantity` like a quantity there.
export function readEntry(typed, { label, min = 0, max = Infinity, whole = false, amount = false, quantity = false, empty }) {
  const text = String(typed ?? '').trim().replace(/(?:[.,]|(?<![\s.,]))\s*%$|(?<=\d)[.,]$/, ''), wanted = `a ${whole ? 'whole ' : ''}number ${max < Infinity ? `from ${min} to ${max}` : `of ${min} or more`}`;
  if (!text) return empty === undefined ? { value: '0', problem: `${label}: enter ${wanted}` } : { value: empty, problem: '' };
  const decimal = amount || quantity ? '' : text.lastIndexOf(',') > text.lastIndexOf('.') ? ',' : '.';
  const value = whole ? /^\d+$/.exec(text)?.[0] : readAmounts([text], { decimal, plain: !amount })[0].value, size = Number(value);
  return Number.isFinite(size) && size >= min && size <= max ? { value, problem: '' } : { value: empty || '0', problem: `${label}: "${shortened(text)}" is not ${wanted}` };
}
// The value, or an error that names the field.
export function entryValue(typed, entry) {
  const { value, problem } = readEntry(typed, entry);
  if (problem) throw new Error(problem + '.');
  return value;
}
const shortened = text => text.length > 60 ? text.slice(0, 60) + '…' : text;
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// ---- CSV
// The rows of a CSV text as { line, cells }, without blank ones. Papa Parse is loaded on demand. A quotation mark that
// is not doubled inside a quoted cell leaves it open whether the cells are the right ones: such a row has the reason in
// `stray`. If the cell ran on into the next line, only the first line is taken, with the reason in `fault`, and the
// lines after it are read as rows of their own.
export async function csvRows(text, delimiter = '') {
  const { default: Papa } = await import('papaparse');
  let source = text.replace(/\r\n?/g, '\n');
  // Papa Parse needs a quoted cell to begin right after the separator. People type a space there.
  if (delimiter === ',') source = source.replace(/(^|,)[ \t]*("(?:[^"]|"")*")[ \t]*(?=,|$)/gm, '$1$2');
  const rows = [], reason = code => `${code === 'MissingQuotes' ? 'a quoted cell is not closed' : 'text stands next to a quoted cell'}. Quote the whole cell and write a quotation mark inside it twice.`;
  const add = row => { if (row.cells.some(cell => cell.trim())) rows.push(row); };
  let line = 1, cuts = 0;
  for (let again = true; again;) {
    again = false;
    const { data, errors, meta } = Papa.parse(source, { delimiter, newline: '\n' }), faults = new Map();
    delimiter = meta.delimiter;
    for (const { type, row, code } of errors) if (type === 'Quotes' && faults.get(row) !== 'MissingQuotes') faults.set(row, code);
    const first = line;
    for (const [i, cells] of data.entries()) {
      const code = faults.get(i), breaks = cells.reduce((sum, cell) => sum + cell.split('\n').length - 1, 0);
      if (code === 'MissingQuotes' || code && breaks) {
        const lines = source.split('\n'), alone = Papa.parse(lines[line - first], { delimiter, newline: '\n' });
        const fault = reason(alone.errors.some(error => error.code === 'InvalidQuotes') ? 'InvalidQuotes' : 'MissingQuotes');
        // Each cut means reading the rest once more, so a file full of them is refused.
        if (++cuts > 100) throw new Error(`Line ${line}: ${fault}`);
        add({ line, cells: alone.data[0] || [], fault });
        source = lines.slice(++line - first).join('\n');
        again = source !== '';
        break;
      }
      add(code ? { line, cells, stray: reason(code) } : { line, cells });
      line += 1 + breaks;
    }
  }
  return { rows, delimiter };
}
// How many cells a row really has: blank ones at its end do not count.
const filled = cells => cells.findLastIndex(cell => cell.trim()) + 1;
// The item list of the invoice tools: description, quantity and unit price per line. Errors name the line.
export async function readItemList(text, priced = true) {
  const { rows } = await csvRows(text, ','), expected = priced ? 3 : 2;
  if (!rows.length) throw new Error('Enter one or more item rows.');
  const place = ({ line, cells }) => `Line ${line}${cells[0].trim() ? `, "${shortened(cells[0].trim())}"` : ''}`;
  for (const row of rows) {
    if (row.fault || row.stray && row.cells.length !== expected) throw new Error(`Line ${row.line}: ${row.fault || row.stray}`);
    if (filled(row.cells) > expected) throw new Error(`${place(row)}: ${plural(filled(row.cells), 'value')} instead of ${expected}. Put quotes around a value that contains a comma, such as ${priced ? '"1,899.00"' : '"Bolts, large"'}.`);
  }
  const items = readItems(rows.map(({ cells: [description, qty, price] }) => ({ description, qty, price })), priced);
  const wrong = items.findIndex(item => item.problem);
  if (wrong >= 0) throw new Error(`${place(rows[wrong])}: ${items[wrong].problem}.`);
  return items;
}
// A CSV table with a header row. `column(name)` finds a column by its name, whatever its letter case, and returns its
// index or -1. Rows with more filled cells than the header have `extra`: a comma in a cell without quotes moved them.
// Rows whose quotation marks leave it open which cells they have say so in `fault`.
export async function csvTable(text) {
  const { rows: [header, ...rows], delimiter } = await csvRows(text), seen = new Map();
  if (header?.fault || header?.stray) throw new Error(`Line ${header.line}: ${header.fault || header.stray}`);
  const headers = (header?.cells || []).map(cell => {
    const name = cell.trim(), count = seen.get(name) || 0;
    seen.set(name, count + 1);
    return count ? `${name}_${count}` : name;
  });
  const column = name => {
    const wanted = String(name ?? '').trim(), exact = headers.indexOf(wanted);
    return !wanted ? -1 : exact >= 0 ? exact : headers.findIndex(other => other.toLowerCase() === wanted.toLowerCase());
  };
  return { headers, column, delimiter, rows: rows.map(({ stray, fault = '', ...row }) => ({ ...row, fault: fault || stray && row.cells.length !== headers.length && stray || '', extra: filled(row.cells) > headers.length })) };
}

// ---- The document of Document Studio, as it is saved, downloaded and restored
const isText = value => typeof value === 'string' || Number.isFinite(value);
// Whether a day such as 2026-02-31 is in the calendar. After 400 years the calendar begins again.
const dayExists = text => {
  const [, year, month, day] = /^(\d{4,6})-(\d\d)-(\d\d)$/.exec(text) || [];
  return Number(year) > 0 && Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= new Date(Date.UTC(2000 + year % 400, month, 0)).getUTCDate();
};
const oneOf = (options, normal) => ({ normal, fits: value => options.includes(value), what: 'one of ' + options.join(', ') });
const words = (normal = '') => ({ normal, fits: isText, what: 'text' });
const matching = (normal, fits, what) => ({ normal, fits: value => value === '' || isText(value) && fits(String(value)), what });
// Numbers are kept as they were typed. The Studio marks what cannot be read, as it does for items.
const SPEC = {
  template: oneOf(Object.keys(TEMPLATES), 'invoice'), docTitle: words(), identifier: words('001'), date: matching(localDate, dayExists, 'a date such as 2026-01-31'),
  currency: oneOf(CURRENCIES, 'USD'), paper: oneOf(PAPERS, 'Letter'), landscape: { normal: false, fits: value => typeof value === 'boolean', what: 'true or false' },
  sender: words(), recipient: words(), items: {}, discount: words('0'), tax: words('0'), notes: words(),
  headerText: words(), watermarkText: words(), watermarkOpacity: words('10'), footerText: words(), accent: { normal: '#2f5d3a', fits: value => /^#[0-9a-f]{6}$/i.test(value), what: 'a color such as #2f5d3a' },
  startMonth: matching(() => localDate().slice(0, 7), value => dayExists(value + '-01'), 'a month such as 2026-01'), months: words('6'), prefix: words('INV'),
};
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// Turns a stored or opened document into a whole one: missing parts get their usual value, empty ones stay empty.
// Throws when a part does not fit. With { repair: true }, for documents that LocalKit itself has stored, such a part
// gets its usual value instead.
export function documentSpec(value, { repair = false } = {}) {
  if (!repair && (!isObject(value) || !Array.isArray(value.items))) throw new Error('This is not a Document Studio document: it has no line items.');
  const given = isObject(value) ? value : {}, spec = {};
  for (const [name, { normal, fits, what }] of Object.entries(SPEC)) {
    if (name === 'items') {
      spec.items = (Array.isArray(given.items) ? given.items : []).flatMap((item, i) => {
        const wrong = isObject(item) ? ['description', 'qty', 'price'].find(key => item[key] != null && !isText(item[key])) : 'value';
        if (wrong && !repair) throw new Error(`Item ${i + 1} has a ${wrong} that is not text or a number.`);
        if (!isObject(item)) return [];
        const read = (key, missing) => isText(item[key]) ? String(item[key]) : missing;
        const decimals = Object.values(DECIMALS).filter(key => isDecimal(item[key])).map(key => [key, item[key]]);
        return [{ description: read('description', ''), qty: read('qty', '1'), price: read('price', '0.00'), ...Object.fromEntries(decimals) }];
      });
      spec.items = settleItems(spec.items);
      if (!spec.items.length) spec.items = [{ description: '', qty: '1', price: '0.00' }];
      continue;
    }
    let own = Object.hasOwn(given, name) ? given[name] : undefined;
    if (own != null && !fits(own)) {
      if (!repair) throw new Error(`Its ${name} is ${shortened(JSON.stringify(own))}, but must be ${what}.`);
      own = undefined;
    }
    spec[name] = own ?? (typeof normal === 'function' ? normal() : normal);
    if (typeof spec[name] === 'number') spec[name] = String(spec[name]);
  }
  return spec;
}
