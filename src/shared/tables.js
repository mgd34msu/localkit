// Result tables: the order of a column with numbers, sizes, times or dates, and tables as text and markup for other programs.
import { readAmounts, readColumn, readNumber } from './numbers.js';
import { esc } from './studio.js';
import { once } from './once.js';

const PREFIXES = ['', 'k', 'm', 'g', 't', 'p', 'e'];
const TIMES = Object.fromEntries([[0.001, 'ms'], [1, 's sec secs second seconds'], [60, 'm min mins minute minutes'], [3600, 'h hr hrs hour hours'], [86400, 'd day days']]
  .flatMap(([seconds, units]) => units.split(' ').map(unit => [unit, seconds])));
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const SCALES = Object.fromEntries([[1e3, 'k tsd thousand'], [1e6, 'm mm mn mio million'], [1e9, 'b bn md mrd billion'], [1e12, 't tn trillion']]
  .flatMap(([scale, names]) => names.split(' ').map(name => [name, scale])));
// Such a word or letter after the digits. A currency code may follow it without a space.
const SCALE = new RegExp(`(\\d[.,]?)\\s*(${Object.keys(SCALES).join('|')})\\.?(?:(?!\\p{L})|(?=[A-Z]{3}$))`, 'iu');
// TOP-1 and CAD - 101 are numbers of tickets or parts. As a sign, the line stands in front of the digits only: USD -5.
const HYPHENATED = /\p{L}(?:\p{Pd}|\s+\p{Pd}\s)\s*\d|[\p{L}\d](?:\p{Pd}|\s+\p{Pd}\s*)\p{L}/u;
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
function amounts(cells, comma) {
  if (cells.some(cell => cell.length > 60)) return null;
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
  if (!readAmounts(texts.slice(0, 1))[0].value || !texts.some(text => /\p{Sc}|\d[.,]\p{Pd}+$/u.test(text) || /(?!(?:dr|cr)\b)\p{L}{2}/iu.test(text) && !HYPHENATED.test(text))) return null;
  return readAmounts(texts, { usual: comma ? ',' : '' }).map(({ value }, i) => value === undefined ? null : /^-?\d+$/.test(value) ? BigInt(value) * BigInt(scales[i]) : value * scales[i]);
}
// 20 B, 900 KB, 1.5 MB, 10 Mbps, and any other unit that all cells share, such as 16px. A 0 needs no unit.
// In lists such as those of du and ls -lh, 900K and 1.5M stand next to 512 for 512 bytes, or next to 700B.
// In counts such as 1.2M, 900K and 15, a B stands for billions. So it does in 1.0B, because there are no parts of a byte.
function quantities(cells, comma) {
  const split = cells.map(cell => /^(.*\d\.?)\s*([\p{L}°µ][\p{L}°µ/²³]*)$/u.exec(cell)?.slice(1) || [cell]), digits = split.map(([text]) => text);
  let values = readColumn(digits, { decimalComma: comma }), point = '.';
  if (values.includes(null)) { values = digits.map(decimalComma); point = ','; }
  if (values.includes(null)) return null;
  const parts = split.map(([, unit], i) => ({ value: values[i], unit }));
  const units = new Set(parts.map(({ unit }) => unit)), short = [...units].every(unit => unit === undefined || /^[kKMGTP]i?$/.test(unit));
  const billions = units.has('B') && (parts.some(({ unit }, i) => unit === 'B' && digits[i].includes(point)) || parts.some(({ value, unit }) => unit === undefined && value !== 0));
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
// 04:59 and 1:02:03, 9:30 AM and 1 PM. Two parts are minutes and seconds next to three, and hours and minutes next to
// AM or PM. On their own it makes no difference.
function clockTimes(cells) {
  const parts = cells.map(cell => /^(\d+):([0-5]\d)(?::([0-5]\d(?:\.\d+)?))?$/.exec(cell) || /^(1?\d|2[0-3])(?::([0-5]\d)(?::([0-5]\d(?:\.\d+)?))?)?\s*([ap])\.?m\.?$/i.exec(cell));
  if (parts.includes(null)) return null;
  const halves = parts.some(([, , , , half]) => half);
  return parts.map(([, first, second = 0, third, half]) => {
    if (!halves && third === undefined) return first * 60 + Number(second);
    const hours = half ? first % 12 + (/p/i.test(half) ? 12 : 0) : Number(first);
    return hours * 3600 + second * 60 + Number(third ?? 0);
  });
}
function date(year, month, day, time = '') {
  if (year.length === 2) year = (Number(year) < 70 ? '20' : '19') + year;
  const clock = /^(?:(\d{1,2}):(\d\d)(?::(\d\d)(?:[.,](\d+))?)?\s*([ap]\.?m\.?)?\s*(z|gmt|utc|[+-]\d\d:?\d\d)?)?$/i.exec(time.trim());
  if (!clock) return null;
  const [, hour = 0, minute = 0, second = 0, fraction = 0, half, zone = ''] = clock;
  const offset = /^([+-])(\d\d):?(\d\d)$/.exec(zone);
  const value = new Date(0);
  value.setUTCFullYear(year, month - 1, day);
  if (month < 1 || month > 12 || value.getUTCDate() !== Number(day) || hour > 23 || minute > 59 || second > 60) return null;
  const hours = half ? hour % 12 + (/^p/i.test(half) ? 12 : 0) : Number(hour);
  return value.getTime() + ((hours * 60 + Number(minute) - (offset ? Number(offset[1] + 1) * (offset[2] * 60 + Number(offset[3])) : 0)) * 60 + Number(second) + Number('0.' + fraction)) * 1000;
}
// 2026-01-05, 01/15/2026, 15.1.2026, 5 Jan 2026 and January 5, 2026, with or without a time. Where the day and the month
// could be either way round in all cells, `dayFirst` decides.
function dates(cells, dayFirst) {
  const time = '(?:[T, ]+(\\d{1,2}:\\d\\d.*))?$', weekday = '^(?:[a-z]{3,9},? )?', month = '([a-z]{3,9})\\.?';
  const iso = new RegExp('^(\\d{4})([-/])(\\d{1,2})\\2(\\d{1,2})' + time), numeric = new RegExp('^(\\d{1,2})([-/.])(\\d{1,2})\\2(\\d{4}|\\d\\d)' + time);
  const named = new RegExp(weekday + '(\\d{1,2})[ -]' + month + '[ -](\\d{4})' + time, 'i'), american = new RegExp(weekday + month + ' (\\d{1,2}),? (\\d{4})' + time, 'i');
  const monthNumber = name => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  const open = [];
  const values = [];
  for (const [i, cell] of cells.entries()) {
    let match, value = null;
    if ((match = iso.exec(cell))) value = date(match[1], match[3], match[4], match[5]);
    else if ((match = numeric.exec(cell))) { if (match[4].length === 2 && match[2] !== '/') return null; open.push({ i, match }); value = 0; }
    else if ((match = named.exec(cell))) value = date(match[3], monthNumber(match[2]), match[1], match[4]);
    else if ((match = american.exec(cell))) value = date(match[3], monthNumber(match[1]), match[2], match[4]);
    if (value === null) return null;
    values.push(value);
  }
  const read = first => open.map(({ match }) => date(match[4], match[first ? 3 : 1], match[first ? 1 : 3], match[5]));
  const dotted = open.some(({ match }) => match[2] === '.');
  const found = [dotted || dayFirst, !(dotted || dayFirst)].map(read).find(list => !list.includes(null));
  if (!found) return null;
  open.forEach(({ i }, position) => { values[i] = found[position]; });
  return values;
}
// Whether people write the day before the month here. A year in front, as in Japan, says nothing about it.
const dayComesFirst = () => new Intl.DateTimeFormat().formatToParts(new Date(0)).find(part => part.type !== 'literal').type === 'day';

// The indexes of a column's cells in sorted order. Numbers, sizes, times and dates are ordered by value when the whole
// column can be read as one of them. Cells without a digit, such as "n/a" or "total", then come after the values and
// empty ones last, in both directions. Everything else is text, in which "item 9" comes before "item 10".
// `comma` is true for files separated by semicolons, in which 1,250 usually means 1.25.
export function sortedIndexes(cells, { descending = false, comma = false, dayFirst = dayComesFirst() } = {}) {
  const direction = descending ? -1 : 1;
  const texts = cells.map(cell => String(cell ?? '').trim()), order = texts.map((_, i) => i);
  const filled = order.filter(i => /\p{Nd}/u.test(texts[i])), labels = order.filter(i => !/\p{Nd}/u.test(texts[i]) && !missing.test(texts[i]));
  const values = filled.map(i => texts[i]);
  let keys = null;
  if (values.length && values.length >= labels.length) {
    for (const read of [() => amounts(values, comma), () => readColumn(values, { long: true, decimalComma: comma }), () => values.map(decimalComma), () => percentages(values), () => clockTimes(values), () => durations(values), () => quantities(values, comma), () => dates(values, dayFirst)]) {
      const found = read();
      if (found && !found.includes(null)) { keys = found; break; }
    }
  }
  const byText = (a, b) => naturalOrder().compare(texts[a], texts[b]) * direction;
  if (!keys) return order.sort(byText);
  const key = new Map(filled.map((index, i) => [index, keys[i]]));
  filled.sort((a, b) => { const left = key.get(a), right = key.get(b); return (left < right ? -1 : left > right ? 1 : 0) * direction; });
  return [...filled, ...labels.sort(byText), ...order.filter(i => missing.test(texts[i]))];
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
