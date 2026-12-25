// Result tables: the order of a column with numbers, sizes, times or dates, and tables as text and markup for other programs.
import { dayComesFirst, dayOrder, readMoment } from './dates.js';
import { readAmounts, readColumn, readNumber, withPoint } from './numbers.js';
import { esc } from './studio.js';
import { once } from './once.js';

const PREFIXES = ['', 'k', 'm', 'g', 't', 'p', 'e'];
const TIMES = Object.fromEntries([[0.001, 'ms'], [1, 's sec secs second seconds'], [60, 'm min mins minute minutes'], [3600, 'h hr hrs hour hours'], [86400, 'd day days']]
  .flatMap(([seconds, units]) => units.split(' ').map(unit => [unit, seconds])));
const SCALES = Object.fromEntries([[1e3, 'k tsd thousand'], [1e6, 'm mm mn mio million'], [1e9, 'b bn md mrd billion'], [1e12, 't tn trillion']]
  .flatMap(([scale, names]) => names.split(' ').map(name => [name, scale])));
// Such a word or letter after the digits. A currency code may follow it without a space.
const SCALE = new RegExp(`(\\d[.,]?)\\s*(${Object.keys(SCALES).join('|')})\\.?(?:(?!\\p{L})|(?=[A-Z]{3}$))`, 'iu');
// TOP-1, CAD - 101 and ALL.7 are numbers of tickets or parts. As a sign, the line stands in front of the digits only: USD -5.
// TOP 1.10 is an item of a German agenda, not an amount from Tonga. amounts() has taken a letter such as the m of TOP.2 m off.
const NUMBERED = /\p{L}(?:\p{Pd}|\s+\p{Pd}\s)\s*\d|[\p{L}\d](?:\p{Pd}|\s+\p{Pd}\s*)\p{L}|^[A-Z]{3}[.,]\d+\s*$|^TOP ?\d+(?:[.,]\d{1,2})?\s*$/u;
const number = cell => readNumber(cell, { formatted: true });
const naturalOrder = once(() => new Intl.Collator(undefined, { numeric: true }));
const missing = /^(?:n\/?a|null|none|nan|-|–|—)?$/i;

// 0,5 and 1.234,50 where the comma is the decimal separator.
const decimalComma = cell => /^[^\p{L}\d,.]*(?:\d{1,3}(?:[. \u00a0\u202f]\d{3})+|\d+)(?:,\d+)?[^\p{L}\d,.]*$/u.test(cell)
  ? number(cell.replace(/(\d)[. \u00a0\u202f](?=\d{3})/g, '$1').replace(',', '.')) : null;
function percentages(cells) {
  const all = cells.every(cell => cell.endsWith('%'));
  return cells.map(cell => {
    const value = number(cell.replace(/%$/, ''));
    return value === null || all || !cell.endsWith('%') ? value : value / 100;
  });
}
// $1.2M, 900 k€, US$3bn, CHF 1'200.– and 1,5 Mio. EUR, when at least one cell names a currency or ends like 5.–.
// `marks` as in sortedIndexes().
function amounts(cells, marks) {
  if (cells.some(cell => cell.length > 60)) return null;
  if (marks === ',') cells = cells.map(cell => withPoint(cell, marks)); // 1.250 is 1.25 there
  const scales = [], texts = cells.map((cell, i) => {
    let text = cell.normalize('NFKC');
    const [found, digits, name] = SCALE.exec(text) || [];
    scales[i] = 1;
    if (found) {
      const at = text.indexOf(found), rest = text.slice(at + found.length);
      // T€ and TEUR are thousands of euros. In €2T the letter stands for trillions.
      scales[i] = /^t$/i.test(name) && /^[\p{L}\p{Sc}]/u.test(rest) ? 1000 : SCALES[name.toLowerCase()];
      text = `${text.slice(0, at)}${digits} ${rest}`;
    }
    return text.replace(/(\p{Sc}.*\d.*) ?[A-Z]{3}$/u, '$1'); // In $5 CAD the sign is enough.
  });
  if (!readAmounts(texts.slice(0, 1))[0].value || !texts.some(text => /\p{Sc}|\d[.,]\p{Pd}+$/u.test(text) || /(?!(?:dr|cr)\b)\p{L}{2}/iu.test(text) && !NUMBERED.test(text))) return null;
  return readAmounts(texts, { usual: marks === ',.' ? ',' : '' }).map(({ value }, i) => value === undefined ? null : /^-?\d+$/.test(value) ? BigInt(value) * BigInt(scales[i]) : value * scales[i]);
}
// 20 B, 900 KB, 1.5 MB, 10 Mbps, and any other unit that all cells share, such as 16px. A 0 needs no unit.
// In lists such as those of du and ls -lh, 900K and 1.5M stand next to 512 for 512 bytes, or next to 700B.
// In counts such as 1.2M, 900K and 15, a B stands for billions. So it does in 1.0B, because there are no parts of a byte.
// Data Studio does not count plain numbers next to 10 B: those can be house numbers.
function quantities(cells, { counting = true } = {}) {
  const split = cells.map(cell => /^(.*\d\.?)\s*([\p{L}°µ][\p{L}°µ/²³]*)$/u.exec(cell)?.slice(1) || [cell]), digits = split.map(([text]) => text);
  let values = readColumn(digits), point = '.';
  if (values.includes(null)) { values = digits.map(decimalComma); point = ','; }
  if (values.includes(null)) return null;
  const parts = split.map(([, unit], i) => ({ value: values[i], unit }));
  const units = new Set(parts.map(({ unit }) => unit)), short = [...units].every(unit => unit === undefined || /^[kKMGTP]i?$/.test(unit));
  const billions = units.has('B') && (parts.some(({ unit }, i) => unit === 'B' && digits[i].includes(point)) || counting && parts.some(({ value, unit }) => unit === undefined && value !== 0));
  if (billions && [...units].every(unit => unit === undefined || /^[kKMBT]$/.test(unit))) return parts.map(({ value, unit = '' }) => value * 1000 ** ['', 'K', 'M', 'B', 'T'].indexOf(unit.toUpperCase()));
  if (!short && parts.some(({ value, unit }) => unit === undefined && value !== 0)) return null;
  units.delete(undefined);
  if (short) return parts.map(({ value, unit = '' }) => value * 1024 ** PREFIXES.indexOf(unit.slice(0, 1).toLowerCase()));
  if (units.size === 1) return parts.map(({ value }) => value);
  // Next to KB or MB, a K or M alone means the same.
  let base;
  const scaled = parts.map(({ value, unit }) => {
    if (unit === undefined) return 0;
    const [, prefix, end] = /^([kmgtpe]?)i?(b|bytes?|bps|bits?|bit\/s|b\/s|hz|w|wh)$/i.exec(/^[kKMGTP]i?$/.test(unit) ? unit + 'B' : unit) || [];
    const kind = /^bytes?$|^b$/i.test(end) ? 'b' : end?.toLowerCase().replace(/^bits$/, 'bit');
    if (!kind || (base ??= kind) !== kind) return null;
    return value * (kind === 'b' ? 1024 : 1000) ** PREFIXES.indexOf(prefix.toLowerCase());
  });
  return scaled.includes(null) ? null : scaled;
}
// 120 ms, 45s, 1.5 h, 3 days, 1h30m and 2 hours, 5 minutes. An m stands for minutes only next to shorter units or hours,
// because it could also mean metres, or months next to days.
function durations(cells) {
  const units = new Set(), values = [];
  for (const cell of cells) {
    let rest = number(cell) === 0 ? '' : cell.replace(/^[-+\u2212]\s*/, ''), total = 0, last = Infinity;
    while (rest) {
      const [part, digits, unit] = /^([\d.,]+(?:e[+-]?\d+)?)\s*([a-z]+)(?:,?\s+|(?=\d)|$)/.exec(rest) || [], value = number(digits);
      if (value === null || !Object.hasOwn(TIMES, unit) || TIMES[unit] >= last) return null;
      total += value * (last = TIMES[unit]);
      units.add(unit);
      rest = rest.slice(part.length);
    }
    values.push(/^[-\u2212]/.test(cell) ? -total : total);
  }
  return units.has('m') && [...units].every(unit => /^(?:m|d|days?)$/.test(unit)) ? null : values;
}
// Dates, or times of day. 04:59 next to 1:02:03 is minutes and seconds, but hours and minutes next to 10:02:03 or AM.
function moments(cells, usual) {
  const dayFirst = dayOrder(cells, usual), read = [];
  for (const cell of cells) {
    const moment = readMoment(cell, dayFirst);
    if (!moment || read.length && moment.kind !== read[0].kind) return null;
    read.push(moment);
  }
  const inHours = read.some(({ half }) => half) || cells.every((cell, i) => read[i].parts === 3 ? /^\D*\d\d/.test(cell) : read[i].number < 1);
  const isShort = ({ parts }) => !inHours && parts === 2 && read.some(other => other.parts === 3);
  return read.map(moment => isShort(moment) ? moment.number / 60 : moment.number);
}

// The indexes of a column's cells in sorted order. Numbers, sizes, times and dates are ordered by value when the whole
// column can be read as one of them. Cells without a digit, such as "n/a" or "total", then come after the values and
// empty ones last, in both directions. Everything else is text, in which "item 9" comes before "item 10".
//   marks     what decimalMarks() gives for a file separated by semicolons, in which 1,250 usually means 1.25
//   dayFirst  whether 3/5/2024 is in May, when the column does not show it
//   numbers   for Data Studio what sortNumbers() gives, so that it sorts by the numbers with which it calculates. Then a
//             column that holds both is ordered as in a spreadsheet: numbers and dates, text, errors, empty cells
export function sortedIndexes(cells, { descending = false, marks = '', dayFirst = dayComesFirst(), numbers = null } = {}) {
  const direction = descending ? -1 : 1;
  const texts = cells.map(cell => String(cell ?? '').trim()), order = texts.map((_, i) => i);
  const filled = order.filter(i => /\p{Nd}/u.test(texts[i])), labels = order.filter(i => !/\p{Nd}/u.test(texts[i]) && !missing.test(texts[i]));
  const values = filled.map(i => withPoint(texts[i], marks)), money = () => amounts(filled.map(i => texts[i]), marks);
  if (numbers) return spreadsheetOrder({ texts, order, numbers, direction, filled, values: values.length >= labels.length ? values : [], money });
  let keys = null;
  if (values.length && values.length >= labels.length) {
    for (const read of [money, () => readColumn(values, { long: true }), () => values.map(decimalComma), () => percentages(values), () => moments(values, dayFirst), () => durations(values), () => quantities(values)]) {
      const found = read();
      if (found && !found.includes(null)) { keys = found; break; }
    }
  }
  const byText = (a, b) => naturalOrder().compare(texts[a], texts[b]) * direction;
  if (!keys) return order.sort(byText);
  const key = new Map(filled.map((index, i) => [index, keys[i]]));
  return [...filled.sort(byKey(key, direction)), ...labels.sort(byText), ...order.filter(i => missing.test(texts[i]))];
}
const byKey = (key, direction) => (a, b) => { const left = key.get(a), right = key.get(b); return (left < right ? -1 : left > right ? 1 : 0) * direction; };
function spreadsheetOrder({ texts, order, numbers, direction, filled, values, money }) {
  // Amounts such as $1.2M, sizes and durations have no number in a formula, but an order when the whole column has them.
  const sizes = filled.some(i => typeof numbers[i] !== 'number') && values.length ? [money(), durations(values), quantities(values, { counting: false })].find(list => list && !list.includes(null)) : null;
  // Long codes differ in digits that a number does not have.
  const key = new Map(sizes ? filled.map((index, i) => [index, sizes[i]]) : order.filter(i => typeof numbers[i] === 'number').map(i => [i, /^-?\d{16,}$/.test(texts[i]) ? BigInt(texts[i]) : numbers[i]]));
  const rest = order.filter(i => !key.has(i)), words = rest.filter(i => texts[i] && numbers[i] !== undefined);
  return [...[...key.keys()].sort(byKey(key, direction)), ...words.sort((a, b) => naturalOrder().compare(texts[a], texts[b]) * direction),
    ...rest.filter(i => texts[i] && numbers[i] === undefined), ...rest.filter(i => !texts[i])];
}

// A table as text that spreadsheets and CSV readers split into the same rows and cells again: cells are separated by
// tabs, and those with a tab, a line break or a quote at the start stand in quotes.
const tabbedCell = cell => { if (cell === '') return cell; const text = String(cell ?? ''); return /[\t\r\n]|^"/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text; };
export const tableText = (headers, rows) => [headers, ...rows].map(row => row.length === 1 && String(row[0] ?? '') === '' ? '""' : row.map(tabbedCell).join('\t')).join('\n');

// The same table as markup for the clipboard. Excel starts a new row at a line break unless it is marked.
export function tableMarkup(headers, rows) {
  const cells = (row, tag) => '<tr>' + row.map(cell => `<${tag}>${esc(cell).replace(/\r\n?|\n/g, '<br style="mso-data-placement:same-cell">')}</${tag}>`).join('') + '</tr>';
  return `<table><thead>${cells(headers, 'th')}</thead><tbody>${rows.map(row => cells(row, 'td')).join('')}</tbody></table>`;
}
