// Numbers without silent changes: strict text to number, blank cells, JSON and YAML with whole numbers of any
// length, and smallest, largest and total of long lists. No page access.
import { emptyObject, objectFrom } from './key-order.js';
import { pieceReader } from './pieces.js';

// A JSON number that neither a Number nor a BigInt can hold, such as 1e400 or 0.12345678901234567890.
// Only parseJSON(text, { exact: true }) creates it. String() gives the original digits.
export class ExactNumber {
  constructor(text) { this.text = text; }
  toString() { return this.text; }
  valueOf() { return Number(this.text); }
  toJSON() { return Number(this.text); }
}
export const isBlank = value => value === null || value === undefined || String(value).trim() === '';
// True for lists and objects, false for null and for every kind of number.
export const isNested = value => value !== null && typeof value === 'object' && !(value instanceof ExactNumber);

// '-1.50e3' and '-1500' give the same key, whatever their length.
function decimalKey(text) {
  const [, sign, whole, fraction = '', exponent = '0'] = text.match(/^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i);
  const digits = (whole + fraction).replace(/^0+/, '');
  if (!digits) return '0';
  const kept = digits.replace(/(?<!0)0+$/, '');
  return (sign === '-' ? '-' : '') + kept + 'e' + (Number(exponent) - fraction.length + digits.length - kept.length);
}
// Turns the text of a decimal number into a Number when that is exact, into a BigInt when it is a longer whole
// number, and into an ExactNumber otherwise.
export function exactNumber(text) {
  const value = Number(text);
  if (/^[+-]?\d+$/.test(text)) return Number.isSafeInteger(value) ? value : BigInt(text);
  return Number.isFinite(value) && decimalKey(text) === decimalKey(String(value)) ? value : new ExactNumber(text);
}
export const shortInteger = value => typeof value === 'bigint' && value >= Number.MIN_SAFE_INTEGER && value <= Number.MAX_SAFE_INTEGER ? Number(value) : value;

// Reads one cell or typed value and returns null when it is blank or not a number.
//   readNumber('12.5'), ('12.')                   12.5 and 12
//   readNumber('00501'), ('+15551234567'), ('1234567890123456789')   null: codes, phone numbers and IDs stay text
//   readNumber('+5')                              5, with a plus sign up to 6 digits before the point and 8 after it
//   readNumber('$1,200', { formatted: true })     1200, also 1,200  (50)  -$5  50€  +5  007, not 0,125
//   readNumber(id, { formatted: true, long: true })   a BigInt for whole numbers above 2^53
export function readNumber(input, { formatted = false, long = false } = {}) {
  if (typeof input === 'number') return Number.isFinite(input) ? input : null;
  if (isBlank(input)) return null;
  let value = String(input).trim();
  if (!formatted) {
    if (!/^(?:-|\+(?!\d{7}|[1-9]\d*\.\d{9}))?(?:(?:0|[1-9]\d*)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return null;
    const result = Number(value);
    return Number.isFinite(result) && (Number.isSafeInteger(result) || !/^-?\d+\.?$/.test(value)) ? result : null;
  }
  value = value.replaceAll('\u2212', '-');
  const bracketed = /^\((.*)\)$/.exec(value);
  if (bracketed) value = bracketed[1].trim();
  const parts = /^([+-]?)\s*(?!\s)[$€£¥₹]?\s*([+-]?)((?:[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d?(?:,\d{2})+,\d{3}|\d+)(?:\.\d*)?|\.\d+)(e[+-]?\d+)?\s*[$€£¥₹]?$/i.exec(value);
  if (!parts || parts[1] && parts[2] || bracketed && (parts[1] || parts[2])) return null;
  const negative = Boolean(bracketed) || parts[1] === '-' || parts[2] === '-';
  const text = (negative ? '-' : '') + parts[3].replaceAll(',', '') + (parts[4] || '');
  if (long && /^-?\d+$/.test(text)) return exactNumber(text);
  return Number.isFinite(Number(text)) ? Number(text) : null;
}
// 1,234.50 and 12,34,567 without their commas, and every other text as it is. A comma counts as a thousands separator
// only where all groups have the right length.
const GROUPED = /^[-+]?(?:[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d?(?:,\d{2})+,\d{3})(?:\.\d*)?$/;
export const withoutGroups = text => GROUPED.test(text) ? text.replaceAll(',', '') : text;
// Groups of three digits, none with a zero in front, as in 100,200,300. They can as well be numbers of their own.
const THREES = /^[-+]?[1-9]\d\d(?:,[1-9]\d\d)*$/;
// 1.234,50 with a decimal comma, and any number with a single comma.
const POINT_GROUPS = /^[-+]?[1-9]\d{0,2}(?:\.\d{3})+,\d+$/, ONE_COMMA = /^[-+]?\d+(?:\.\d{3})*,\d+$/;
// Tells what the commas in the entries of a list stand for, one entry per line or cell. `grouped` is true when they stand
// between thousands: in entries such as 1,234.50 and 875.25, but not in 100,200 and 300,400. Where commas also stand
// behind the entries, only decimals show it. `example` is an entry with such commas, or one that commas were taken to
// separate though they may have been meant in another way, see separatorNote().
export function commasInList(cells) {
  const entries = cells.map(cell => cell.replace(/,$/, '')).filter(Boolean), inGroups = entries.filter(entry => withoutGroups(entry) !== entry);
  const several = entries.length > 1, separated = cells.some(cell => cell.endsWith(','));
  const grouped = several && inGroups.length > 0 && (separated ? inGroups.some(entry => entry.includes('.')) : !entries.every(entry => THREES.test(entry)));
  const example = inGroups.find(entry => several || !THREES.test(entry))
    ?? entries.find(entry => POINT_GROUPS.test(entry) || /,0\d\d(?!\d)/.test(entry))
    ?? (several && entries.every(entry => ONE_COMMA.test(entry)) ? entries[0] : undefined);
  return { entries, grouped, example };
}
// 1,250.50 is 1250.50. The sentence has one point at its end for 1,250. as well.
export const groupsRead = cell => `${cell} is ${withoutGroups(cell).replace(/\.$/, '')}.`;
export function separatorNote(example, hint = 'Leave them out if they stand between thousands.') {
  const joined = example.replace(/\s/g, ''), parts = example.split(/[\s,]+/), first = parts.slice(0, 4), more = parts.length > 4;
  const decimal = ONE_COMMA.test(joined) && withoutGroups(joined) === joined;
  return `${joined === example ? 'Commas' : 'Spaces and commas'} were read as separators between numbers: ${more ? first.join() + ',…' : example} is ${first.join(' and ').replace(/\.$/, '')}${more ? ' and so on' : ''}. ${decimal ? `Write ${joined.replaceAll('.', '').replace(',', '.')} if the comma stands before the decimals.` : hint}`;
}
// 1 234,50 with a space between thousands and a decimal comma. The first such amount in a list where no other number has
// more than one comma.
const SPACED = /(?<![^\s;])[-+]?[1-9]\d{0,2}([ \u00a0\u202f])\d{3}(?:\1\d{3}){0,3},(?:\d\d?|\d{4,})(?=,?(?:[\s;]|$))/g;
function spacedAmount(text) {
  // The first test is quick, also for long lists without such amounts.
  const [found] = / \d{3},\d|[\u00a0\u202f]\d{3},\d/.test(text) && text.match(SPACED) || [];
  return found && text.replace(SPACED, '').split(/[\s;]+/).every(entry => !/,./.test(entry) || ONE_COMMA.test(entry.replace(/,$/, ''))) ? found : undefined;
}
// The numbers of a typed or pasted list as { numbers, note }. Commas, semicolons, spaces and line breaks separate them,
// but see commasInList(). `note` says how commas were read that can stand for something else. With `long`, whole numbers
// above 2^53 are BigInt.
export function readNumberList(text, { long = false } = {}) {
  const { entries, grouped, example } = commasInList(text.trim().split(/[\s;]+/));
  const number = entry => long && /^[+-]?\d+$/.test(entry) ? exactNumber(entry) : Number(entry), usable = value => Number.isFinite(Number(value));
  if (grouped) {
    const numbers = entries.map(entry => number(withoutGroups(entry)));
    if (numbers.every(usable)) return { numbers, note: `Commas were read as thousands separators: ${groupsRead(example)} Put a space after each comma if they separate the numbers.` };
  }
  const numbers = text.trim().split(/[\s,;]+/).filter(Boolean).map(number);
  if (!numbers.length || !numbers.every(usable)) throw new Error('Enter a list of numbers separated by spaces or commas.');
  const unclear = spacedAmount(text) ?? example;
  return { numbers, note: unclear && separatorNote(unclear) };
}
// What the comma in a cell stands for: 'decimal' (0,5), 'thousands' (1,234.50), 'unclear' (1,250) or '' for neither.
function commaUse(cell) {
  if (!String(cell ?? '').includes(',')) return '';
  const [, whole, fraction] = /^[-+\u2212($€£¥₹\s]*([\d.]*),(\d+)[)$€£¥₹\s]*$/.exec(cell) || [];
  if (fraction) return fraction.length === 3 && /^[1-9]\d{0,2}$/.test(whole) ? 'unclear' : 'decimal';
  return readNumber(cell, { formatted: true }) === null ? '' : 'thousands';
}
// Reads the cells of one column like readNumber(cell, { formatted: true }). A cell such as 1,250 is 1250, but null
// where it may as well be 1.25: next to cells such as 0,5. `marks` is what decimalMarks() gives for a file.
export function readColumn(cells, { long = false, marks = '' } = {}) {
  const texts = marks ? cells.map(cell => withPoint(String(cell ?? ''), marks)) : cells, uses = texts.map(commaUse);
  const unclear = uses.includes('decimal');
  return texts.map((cell, i) => unclear && uses[i] === 'unclear' ? null : readNumber(cell, { formatted: true, long }));
}
// How the numbers of a file separated by semicolons are written, decided once for all of its rows. Such files usually come
// from places where the comma is the decimal separator, so there 1,250 is 1.25 unless cells such as 1,234.50 show commas
// between thousands, and more often than others show decimals after them. Returns
//   ',.'   the comma is the decimal separator, and 1.250 is 1250, because a file has only one such separator
//   ','    the same, but other cells such as 2.5 have a decimal point as well, so 1.250 is 1.25
//   ''     no cell has a comma in a number, or the commas stand between thousands
export function decimalMarks(rows) {
  let commas = 0, unclear = 0, thousands = 0, points = false;
  for (const row of rows) for (const cell of row) {
    if (typeof cell !== 'string') continue;
    if (cell.includes(',')) {
      const use = commaUse(cell.replace(/%\s*$/, ''));
      if (use === 'decimal') commas++; else if (use === 'thousands') thousands++; else if (use) unclear++;
    } else points ||= cell.includes('.') && /^[-+\u2212($€£¥₹\s]*(?:\d{4,}|0|)\.\d+[)$€£¥₹%\s]*$|^[-+\u2212($€£¥₹\s]*\d+\.(?:\d{1,2}|\d{4,})[)$€£¥₹%\s]*$/.test(cell);
  }
  return thousands > commas || !commas && !unclear ? '' : points ? ',' : ',.';
}
// The text of a cell of such a file with its number written the usual way: 1.250,75 € is 1250.75 €. Other texts stay.
export function withPoint(text, marks) {
  if (!marks || text.length > 60 || !/\d/.test(text)) return text;
  const [, before, digits, after] = /^([^\d.,]*)([\d.,]+(?:[ \u00a0\u202f]\d{3})*(?:,\d+)?)((?:e[-+]?\d+)?[^\d.,]*)$/i.exec(text) || [];
  if (digits === undefined) return text;
  // Groups after plain spaces without decimals are more often part of a phone number or a code.
  const grouped = /^[1-9]\d{0,2}(?:([.\u00a0\u202f])\d{3}(?:\1\d{3})*(?:,\d+)?|( )\d{3}(?: \d{3})*,\d+)$/.exec(digits);
  if (grouped ? grouped[1] === '.' && marks === ',' && /^\d+\.\d+$/.test(digits) : !/^\d*,\d+$/.test(digits)) return text;
  return before + digits.replace(/[. \u00a0\u202f]/g, '').replace(',', '.') + after;
}
// Says so when the cells have a number such as 1,250, which could also be a thousand.
export function decimalNote(cells, marks) {
  const example = marks && cells.find(cell => /^\s*-?[1-9]\d{0,2},\d{3}\s*$/.test(cell))?.trim();
  return example ? `The comma in its numbers is the decimal sign: ${example} is ${withPoint(example, marks)}.` : undefined;
}
// A number such as 3.125 as a cell of such a file.
export const withMarks = (text, marks) => marks ? text.replace('.', ',') : text;

// Amounts of money as banks, invoices and people write them: -1,200.50  1.200,50  1 200,50  1'200.50  (12.00)  12.00-
// $12  12 EUR  USD $12  US $12  12.– for whole francs  12.00 DR (money out)  12.00 CR (money in). `plain` cells are
// quantities: digits and a minus sign only.
let codes;
const CURRENCY = String.raw`(?:US|CA|AU|NZ|HK|NT|SG) *\p{Sc}|[A-Z]{0,3}\p{Sc}|kr\.?|zł|Kč|Fr\.|Ft|Rs\.?|lei`;
const AMOUNT_PARTS = [
  ['currency', new RegExp(`^(?:${CURRENCY})`, 'u')], ['currency', new RegExp(`(?:${CURRENCY})$`, 'u')],
  ['code', /^[A-Z]{3}(?![A-Za-z])/], ['code', /(?<![A-Za-z])[A-Z]{3}$/],
  ['mark', /^(?:dr|cr)\b\.?/i], ['mark', /(?<![a-z])(?:dr|cr|d|c)\.?$/i],
  ['sign', /^[+-]/], ['sign', /[+-]$/],
];
function amountParts(input, plain) {
  let text = String(input).normalize('NFKC').replace(/[\u2010-\u2015\u2212]/g, '-').trim();
  // 120.- and 120,-- are whole amounts: the dashes stand for the cents. In 1.200.- the first point stands between thousands.
  if (/\d[.,]\s?-/.test(text)) text = text.replace(/(?=\d)(?<=(?<![\d.,])[.,]*)(\d[\d.,]*)[.,]\s?--?(?![\d-])/, (_, whole) => /[.,]/.test(whole) ? `${whole}${whole.includes('.') ? ',' : '.'}00` : whole);
  const found = {};
  for (let before; before !== text && !/^[\d.,]*$/.test(text);) {
    before = text;
    const inner = /^\(([^()]*)\)$/.exec(text)?.[1];
    if (inner !== undefined && !found.brackets) { found.brackets = '('; text = inner.trim(); continue; }
    for (const [kind, pattern] of AMOUNT_PARTS) {
      const part = pattern.exec(text)?.[0];
      if (!part || found[kind] || kind === 'code' && !(codes ??= new Set(Intl.supportedValuesOf('currency'))).has(part)) continue;
      found[kind] = part;
      text = (text.startsWith(part) ? text.slice(part.length) : text.slice(0, -part.length)).trim();
      break;
    }
  }
  if (plain && (found.currency || found.code || found.mark || found.brackets)) return null;
  const mark = /^d/i.test(found.mark) ? 'DR' : found.mark ? 'CR' : '';
  const negative = found.sign === '-' || Boolean(found.brackets) || mark === 'DR';
  if (negative && (mark === 'CR' || found.sign === '+')) return null;
  // Groups of three digits after a space or an apostrophe. What follows them is the decimal separator.
  const grouped = /^\d{1,3}(?:([ '’])\d{3})(?:\1\d{3})*(?=[.,]\d*$|$)/.exec(text);
  if (grouped) text = text.replace(/[ '’]/g, '');
  const sign = negative ? '-' : '';
  if (/^(?:\d+(?:\.\d*)?|\.\d+)e[+-]?\d{1,3}$/i.test(text)) return { sign, mark, whole: text.toLowerCase().replace(/^\./, '0.'), fraction: '' };
  if (!/^[\d.,]*\d[.,]?$/.test(text)) return null;
  const at = Math.max(text.lastIndexOf('.'), text.lastIndexOf(',')), last = text[at], whole = text.slice(0, Math.max(at, 0)), fraction = text.slice(at + 1);
  const other = last === ',' ? '.' : ',', inGroups = (value, between) => new RegExp(`^(?:\\d{1,3}(?:\\${between}\\d{3})+|\\d{1,2}(?:\\${between}\\d{2})+\\${between}\\d{3})$`).test(value);
  if (at < 0) return { sign, mark, whole: text, fraction: '' };
  if (whole.includes(last)) return inGroups(text, last) ? { sign, mark, whole: text.replaceAll(last, ''), fraction: '', decimal: other } : null;
  if (whole.includes(other)) return inGroups(whole, other) ? { sign, mark, whole: whole.replaceAll(other, ''), fraction, decimal: last } : null;
  if (!fraction && last === ',') return null;
  if (!grouped && fraction.length === 3 && /^[1-9]\d{0,2}$/.test(whole)) return { sign, mark, whole, fraction, unclear: last };
  return { sign, mark, whole: whole || '0', fraction, decimal: last };
}
// Reads such cells together and returns { value, mark } for each: `value` is a decimal text with a point, such as
// '-1200.5', and `mark` 'DR', 'CR' or ''. Without `value`, `problem` is 'empty', 'unreadable' or 'unclear'.
// 1,250 and 1.250 can both be 1250 and 1.25. The other cells decide, then `usual`, the decimal separator that the
// file probably has. Without both, a comma stands between thousands and a point before decimals. Next to cells of
// both kinds they are 'unclear'. `decimal` is for when the user has said which it is.
export function readAmounts(cells, { decimal = '', usual = '', plain = false } = {}) {
  const parts = cells.map(cell => isBlank(cell) ? undefined : amountParts(cell, plain));
  const seen = new Set(parts.map(part => part?.decimal).filter(Boolean));
  const style = decimal || (seen.size > 1 ? 'both' : [...seen][0] || usual || '.');
  return parts.map(part => {
    if (!part) return { problem: part === undefined ? 'empty' : 'unreadable' };
    const { sign, mark, whole, unclear } = part;
    if (decimal && part.decimal && part.decimal !== decimal) return { problem: 'unreadable' };
    if (unclear && style === 'both') return { problem: 'unclear' };
    const text = unclear && unclear !== style ? whole + part.fraction : whole + (part.fraction && '.' + part.fraction);
    const value = text.replace(/^0+(?=\d)/, '');
    return { value: /^[0.]*$/.test(value) ? '0' : sign + value, mark };
  });
}

// Smallest and largest value as [min, max]. Works for lists of any length, unlike Math.min(...values).
export function extent(values) {
  let min = Infinity, max = -Infinity;
  for (const value of values) { if (value < min) min = value; if (value > max) max = value; }
  return [min, max];
}
// Adds a list without collecting rounding errors. When every value is an exact whole number (a BigInt, or a Number up
// to 2^53) so is the total, as a BigInt if it is longer. With other values, such as 0.5 or 6.02e23, it is a Number.
export function sumNumbers(values) {
  let sum = 0, lost = 0, whole = true, long = false;
  for (const value of values) {
    whole &&= typeof value === 'bigint' || Number.isSafeInteger(value);
    const next = Number(value), total = sum + next;
    lost += Math.abs(sum) >= Math.abs(next) ? sum - total + next : next - total + sum;
    sum = total;
    long ||= typeof value === 'bigint' || !Number.isSafeInteger(total);
  }
  if (!whole || !long) return Number.isFinite(sum) ? sum + lost : sum;
  let exact = 0n;
  for (const value of values) exact += BigInt(value);
  return shortInteger(exact);
}
// The mean of a list, from the exact total. Where it is above 2^53 it is the nearest whole number, as a BigInt.
export function meanNumbers(values) {
  const sum = sumNumbers(values);
  if (typeof sum !== 'bigint') return sum / values.length;
  const count = BigInt(values.length), whole = sum / count, rest = Number(sum % count) / values.length;
  return typeof shortInteger(whole) === 'number' ? Number(whole) + rest : whole + BigInt(Math.round(rest));
}
// Hides digits that come from binary rounding (0.1 + 0.2) and leaves whole numbers as they are, except those that
// are shown as 7.02e+23 anyway.
export function tidyNumber(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Number.isInteger(value) && Math.abs(value) < 1e21) return value;
  const whole = Math.floor(Math.log10(Math.abs(value))) + 1;
  return Number(value.toPrecision(Math.min(15, Math.max(12, whole + 6))));
}

// Decimal numbers as whole numbers in units of 10^-places, for sums and products without rounding: 0.1 and 0.25 give
// { units: [10n, 25n], places: 2 }. fromUnits(10n, 2) is 0.1 again, and toDecimal(10n, 2) the text '0.10'.
export function decimalUnits(...values) {
  const parts = values.map(value => {
    const [digits, exponent = 0] = String(value).split('e'), [whole, fraction = ''] = digits.split('.');
    return [BigInt(whole + fraction), fraction.length - exponent];
  });
  const places = Math.max(0, ...parts.map(([, length]) => length));
  return { units: parts.map(([digits, length]) => digits * 10n ** BigInt(places - length)), places };
}
// The exact sum of such numbers, as { units, places }.
export function sumDecimals(values) {
  let sum = 0n, most = 0;
  for (const value of values) {
    const { units: [units], places } = decimalUnits(value);
    if (places > most) { sum *= 10n ** BigInt(places - most); most = places; }
    sum += units * 10n ** BigInt(most - places);
  }
  return { units: sum, places: most };
}
export const fromUnits = (units, places) => Number(`${units}e${-places}`);
export function toDecimal(units, places) {
  const text = String(units < 0n ? -units : units).padStart(places + 1, '0');
  return (units < 0n ? '-' : '') + (places ? text.slice(0, -places) + '.' + text.slice(-places) : text);
}

// Copies lists and plain objects and passes every number, BigInt and ExactNumber in them through change().
export function mapNumbers(value, change, seen = new Map()) {
  if (typeof value === 'number' || typeof value === 'bigint' || value instanceof ExactNumber) return change(value);
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value);
  const list = Array.isArray(value), prototype = Object.getPrototypeOf(value);
  if (!list && prototype !== null && prototype !== Object.prototype) return value;
  const entries = Object.entries(value), copy = list ? [] : emptyObject(entries.map(([key]) => key));
  seen.set(value, copy);
  for (const [key, item] of entries) copy[key] = mapNumbers(item, change, seen);
  if (list) copy.length = value.length;
  return copy;
}
// For data read with every whole number as a BigInt: keeps only those that need to be one.
export const shortIntegers = value => mapNumbers(value, shortInteger);

const longNumber = /[\d.]{16}|\d[eE][+-]?\d{3}/;
// Only such numbers can come out of JavaScript in another way than they were typed.
const rewritten = /\d[.eE]|-0|\d{16}/;
const numberKey = /"\d+"\s*:/;
// JSON.parse that keeps whole numbers above 2^53 as BigInt. Numbers out of range, such as 1e400, are refused.
// With { exact: true } those, and decimals with too many digits, come back as ExactNumber instead. With
// { written: true } so does every number that JavaScript would write in another way, such as 1.0 or 1e3.
// Keys stay in their order, also those such as "200", see key-order.js.
export function parseJSON(text, { exact = false, written = false } = {}) {
  const keyed = numberKey.test(text), numeric = (written ? rewritten : longNumber).test(text);
  if (!keyed && !numeric) return JSON.parse(text);
  let mark;
  do mark = '#' + Math.random().toString(36).slice(2) + ':'; while (text.includes(mark));
  const found = [], pieces = [], start = numeric ? /["\d]/g : /"/g, number = /(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y, colon = /\s*:/y;
  let copied = 0, renamed = false;
  for (let match = start.exec(text); match; match = start.exec(text)) {
    if (match[0] === '"') {
      let end = match.index;
      for (let slashes = 1; slashes % 2;) {
        end = text.indexOf('"', end + 1);
        if (end < 0) return JSON.parse(text);
        slashes = 0;
        while (text[end - 1 - slashes] === '\\') slashes++;
      }
      start.lastIndex = colon.lastIndex = end + 1;
      // Such a key gets a name that stays in its place.
      if (keyed && end < match.index + 12 && text.charCodeAt(match.index + 1) < 58 && /^\d+$/.test(text.slice(match.index + 1, end)) && colon.test(text)) {
        pieces.push(text.slice(copied, match.index + 1), mark);
        copied = match.index + 1;
        renamed = true;
      }
      continue;
    }
    number.lastIndex = match.index;
    const digits = number.exec(text)[0];
    start.lastIndex = match.index + digits.length;
    if (!written && !longNumber.test(digits)) continue;
    // A number before a colon would be a key. JSON has no such keys, so let JSON.parse say what is wrong.
    colon.lastIndex = start.lastIndex;
    if (colon.test(text)) return JSON.parse(text);
    const from = text[match.index - 1] === '-' ? match.index - 1 : match.index;
    const source = text.slice(from, start.lastIndex);
    if (written && source.length < 16 && String(Number(source)) === source) continue;
    let value = exactNumber(source);
    if (written && typeof value === 'number' && String(value) !== source) value = new ExactNumber(source);
    if (value instanceof ExactNumber && !exact && !written) {
      if (!Number.isFinite(Number(value))) value = new Error(`The number ${source.length > 40 ? source.slice(0, 40) + '…' : source} is too large to be read.`);
      else value = Number(value);
    }
    if (typeof value === 'number') continue;
    pieces.push(text.slice(copied, from), `"${mark}${found.length}"`);
    found.push(value);
    copied = start.lastIndex;
  }
  if (!found.length && !renamed) return JSON.parse(text);
  // Puts the numbers and keys back. JSON.parse with a function for each value takes five times as long.
  const restored = value => {
    if (typeof value === 'string') return value.startsWith(mark) ? found[value.slice(mark.length)] : value;
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) { for (let i = 0; i < value.length; i++) value[i] = restored(value[i]); return value; }
    const keys = Object.keys(value);
    let changed = false;
    for (const key of keys) { value[key] = restored(value[key]); changed ||= key.startsWith(mark); }
    return changed ? objectFrom(keys.map(key => [key.startsWith(mark) ? key.slice(mark.length) : key, value[key]]), Object.prototype) : value;
  };
  let data;
  try {
    data = restored(JSON.parse(pieces.join('') + text.slice(copied)));
  } catch { return JSON.parse(text); }
  const refused = found.find(value => value instanceof Error);
  if (refused) throw refused;
  return data;
}
// What is wrong in one line of a file. Browsers add a place that counts from the start of that line, as in "in JSON at
// position 1 (line 1 column 2)" or "at line 1 column 2 of the JSON data".
function lineProblem(line, message) {
  const at = /position (\d+)/.exec(message), character = at ? Number(at[1]) + 1 : /line 1 column (\d+)/.exec(message)?.[1];
  const problem = message.replace(/^JSON(?:\.parse| Parse error): /, '').replace(/(?: in JSON)?(?: at position \d+)?(?: \(line \d+ column \d+\))?$| at line \d+ column \d+ of the JSON data$/, '');
  return `Line ${line}: ${problem}${character ? ` (character ${character})` : ''}`;
}
// The records of a JSON file: a list, one value, or one value per line. exact: true keeps every digit, see parseJSON().
export function jsonRecords(text, { byLine = false, exact = false } = {}) {
  const whole = () => { const data = parseJSON(text, { exact }); return Array.isArray(data) ? data : [data]; };
  const lines = () => text.split(/\r?\n/).flatMap((line, i) => {
    if (!line.trim()) return [];
    try { return [parseJSON(line, { exact })]; } catch (error) { throw new Error(lineProblem(i + 1, error.message)); }
  });
  const [first, second] = byLine ? [lines, whole] : [whole, lines];
  try { return first(); } catch (error) { try { return second(); } catch { throw error; } }
}
// JSON.stringify that writes BigInt and ExactNumber as plain digits.
export function stringifyJSON(value, indent) {
  const mark = '#' + Math.random().toString(36).slice(2) + ':', found = [];
  const output = JSON.stringify(value, function (key, item) {
    const original = this[key];
    if (typeof original !== 'bigint' && !(original instanceof ExactNumber)) return item;
    found.push(String(original));
    return mark + (found.length - 1);
  }, indent);
  if (!found.length) return output;
  return output.split('"' + mark).map((piece, i) => i ? found[i - 1] + piece.slice(piece.indexOf('"') + 1) : piece).join('');
}
// A value from JSON or YAML in a message or table cell. Lists and mappings, which have no text of their own, are JSON.
export const valueText = value => isNested(value) ? stringifyJSON(value) : String(value);
// yaml.parse that keeps whole numbers above 2^53 as BigInt. yaml.stringify writes them back unchanged.
export async function parseYAML(text, options = {}) {
  const document = await readYAML('parseDocument', text, options);
  const [error] = document.errors;
  if (error?.code === 'MULTIPLE_DOCS') throw new Error(`The text holds several documents. The next one starts on line ${error.linePos[0].line}. Paste one of them at a time.`);
  if (error) throw error;
  return shortIntegers(document.toJS(options));
}
// `read` is the name of the function of the yaml package.
async function readYAML(read, text, { uniqueKeys = true, ...options }) {
  const [yaml, { addRepeatedKeys, keepKeyOrder, pointOut, readAliases }] = await Promise.all([import('yaml'), import('./yaml-keys.js')]);
  const lineCounter = new yaml.LineCounter();
  const found = yaml[read](text, { lineCounter, ...options, uniqueKeys: false, intAsBigInt: true, prettyErrors: false });
  if (uniqueKeys) addRepeatedKeys(yaml, [found].flat());
  // The callers report the first error and use nothing of a file that has one.
  const mistakes = [found].flat().flatMap(({ errors }) => errors.slice(0, 20)).slice(0, 20);
  if (mistakes.length) { mistakes.forEach(error => pointOut(error, text, options.lineCounter ?? lineCounter)); return found; }
  for (const document of [found].flat()) { keepKeyOrder(yaml, document); if (text.includes('*')) readAliases(yaml, document); }
  return found;
}
// Reads a YAML file with any number of documents, separated by ---. Each document keeps its comments: String(document)
// writes it back with every number as it was typed. `data` holds the values, one per document, with decimals of many digits
// as ExactNumber.
export async function parseYAMLDocuments(text, options = {}) {
  // A decimal with more digits than a Number holds is an ExactNumber.
  const read = tag => (text, ...rest) => {
    const digits = text.replaceAll('_', ''), exact = /^[+-]?(\.\d+|\d+(\.\d*)?)([eE][+-]?\d+)?$/.test(digits) && exactNumber(digits);
    return exact instanceof ExactNumber ? exact : tag.resolve(text, ...rest);
  };
  const typedNumber = tag => /:(int|float)$/.test(tag.tag) ? { ...tag, ...(tag.tag.endsWith(':float') && { resolve: read(tag), identify: value => value instanceof ExactNumber || Boolean(tag.identify?.(value)) }), stringify: (item, ...rest) => item.source ?? tag.stringify?.(item, ...rest) ?? String(item.value) } : tag;
  // The package takes !!float 3 for text, because it has no point.
  const whole = { default: true, tag: 'tag:yaml.org,2002:float', test: /^[+-]?\d+$/, resolve: text => exactNumber(text), stringify: item => item.source };
  const documents = await readYAML('parseAllDocuments', text, { customTags: tags => [...tags.map(tag => typeof tag === 'object' ? typedNumber(tag) : tag), whole], ...options });
  for (const { errors } of documents) if (errors.length) throw errors[0];
  return { documents, data: documents.map(document => shortIntegers(document.toJS())) };
}
// Every document of a YAML stream, read like parseYAML reads one, with comments. Unlike parseYAMLDocuments() it leaves
// mistakes in each document's errors. Whole numbers in toJS() are BigInt: pass the result through shortIntegers().
export async function readYAMLStream(text, options = {}) {
  return readYAML('parseAllDocuments', text, options);
}

// JSONPath filters compare Numbers only. This replaces every number from 2^53 up, in the data and in the path, by
// a Number that keeps equality and order, so that $[?@.id == 9007199254740993] finds that record and no other.
export function comparableNumbers(data, path) {
  let long = false;
  const large = new Map();
  const key = value => {
    const near = Number(value);
    if (Math.abs(near) < 2 ** 53) return null;
    const whole = typeof value === 'bigint' || !Number.isFinite(near) ? value : BigInt(near);
    const compared = whole instanceof ExactNumber ? near : whole;
    large.set(String(compared), compared);
    return String(compared);
  };
  mapNumbers(data, value => { if (typeof value !== 'number') long = true; key(value); return value; });
  if (!long) return { data, path };
  const tokens = pieceReader(closed => String.raw`${closed("'(?:[^'\\\\]|\\\\[^])*", "'")}|${closed('"(?:[^"\\\\]|\\\\[^])*', '"')}|[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?`);
  const eachNumber = change => tokens.replace(path, token => /^-?\d/.test(token) ? change(token) : token);
  eachNumber(token => { key(exactNumber(token)); return token; });
  const sorted = [...large].sort(([, a], [, b]) => a < b ? -1 : a > b ? 1 : 0);
  const ranks = new Map([
    ...sorted.filter(([, value]) => value > 0).map(([name], i) => [name, 2 ** 53 + 2 * i]),
    ...sorted.filter(([, value]) => value < 0).reverse().map(([name], i) => [name, -(2 ** 53) - 2 * i]),
  ]);
  const replace = value => ranks.get(key(value)) ?? Number(value);
  return { data: mapNumbers(data, replace), path: eachNumber(token => { const name = key(exactNumber(token)); return name ? String(ranks.get(name)) : token; }) };
}
