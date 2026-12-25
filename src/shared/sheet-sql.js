// The sheet of Data Studio as a table for SQL, and results as texts for its cells. No page access.
import { calendarNumber, showValue } from './formulas.js';
import { ExactNumber } from './numbers.js';
import { columnNames } from './table-files.js';

const WORDS = { BIGINT: 'whole numbers', DOUBLE: 'numbers', DATE: 'dates', TIMESTAMP: 'dates with time', TIME: 'times', INTERVAL: 'durations', BOOLEAN: 'true or false', VARCHAR: 'text' };
/** A column name as it has to be written in a query. */
export const nameInQuery = name => /^[a-z_][a-z0-9_]*$/i.test(name) ? name : '"' + name.replaceAll('"', '""') + '"';

// A date, a time or both in the form in which results show them: 2024-03-05 09:30 is 2024-03-05 09:30:00.
const fullTime = text => text.split(':').length < 3 ? text + ':00' : text;
const fullMoment = text => {
  const [, day, time, fraction = ''] = /^([^ T]+)[ T]?([\d:]*)(\.\d+)?Z?$/.exec(text);
  return `${day} ${fullTime(time || '00:00')}${fraction.replace(/\.?0+$/, '')}`;
};
// `kinds` are what the cells of a column hold besides blanks and errors.
function typeFor(kinds, values, texts) {
  const only = (...names) => kinds.size > 0 && [...kinds].every(kind => names.includes(kind));
  if (only('number')) return values.every(value => typeof value !== 'number' || Number.isSafeInteger(value)) ? 'BIGINT' : 'DOUBLE';
  if (only('date')) return texts.some(text => text.includes(':')) ? 'TIMESTAMP' : 'DATE';
  if (only('time')) return values.every(value => value?.kind !== 'time' || value.number >= 0 && value.number < 1) ? 'TIME' : 'INTERVAL';
  return only('boolean') ? 'BOOLEAN' : 'VARCHAR';
}
/**
 * The columns for loadTable(), with a type that all cells of the column have. Codes such as 007 make a column text.
 * `valuesOf(column)` gives values as in formulas.js, `shown(row, column)` the text of a cell. Blank cells are null.
 * Each column also has `words` for its type, `errors` (cells such as #DIV/0!, null in columns that are not text) and
 * `odd`, the text of the first cell because of which a column with numbers is text.
 */
export function sheetColumns(headers, valuesOf, shown) {
  return columnNames(headers).map((name, c) => {
    const values = valuesOf(c), texts = values.map((_, r) => shown(r, c)), kinds = new Set();
    let errors = 0, odd = null;
    const read = values.map((value, r) => {
      if (!texts[r].trim()) return '';
      if (value.kind === 'error') { errors++; return 'error'; }
      const kind = typeof value === 'number' ? 'number' : value.kind || (calendarNumber(value) === null ? 'text' : 'date');
      if (kind !== 'number') odd ??= texts[r];
      kinds.add(kind);
      return kind;
    });
    const type = typeFor(kinds, values, texts), cells = read.map((kind, r) => {
      if (!kind || kind === 'error' && type !== 'VARCHAR') return null;
      if (type === 'VARCHAR' || type === 'DATE') return texts[r];
      if (type === 'BIGINT') return values[r];
      // Rounded like the grid shows it, so that =0.1+0.2 is 0.3.
      if (type === 'DOUBLE') return Number(showValue(values[r]));
      return type === 'BOOLEAN' ? texts[r].toLowerCase() === 'true' : type === 'TIMESTAMP' ? fullMoment(texts[r]) : fullTime(texts[r]);
    });
    return { name, type: { sql: type }, values: cells, texts, words: WORDS[type], errors: type === 'VARCHAR' ? 0 : errors, odd: type === 'VARCHAR' && kinds.has('number') ? odd : null };
  });
}

/**
 * What to write instead when DuckDB refuses a query because it treats numbers, dates or truth values as text, or ''.
 * Its message points with ^ at the function or operator in a line of the query.
 */
export function textHint(message, columns) {
  const [, call, types] = /No function matches the given name and argument types '(.+?)\((.*)\)'[^]*VARCHAR/.exec(message) || [], [, compared] = /Could not convert string '(.*?)' to /.exec(message) || [];
  const [, lead, line, spaces] = /^(LINE \d+: )(.*)\n( *)\^/m.exec(message) || [];
  if (call === undefined && compared === undefined || line === undefined) return '';
  const at = spaces.length - lead.length, found = [];
  for (const column of columns) if (column.type.sql !== 'VARCHAR' && (!types || types.split(', ').includes(column.type.sql))) {
    const name = column.name.replace(/\W/g, '\\$&');
    for (const { index } of line.matchAll(new RegExp(`(?<![\\w"'])${name}(?![\\w"'])|"${name.replaceAll('\\"', '""')}"`, 'gi'))) found.push({ column, index });
  }
  // A function stands in front of its column, and an operator mostly behind it.
  const isBehind = /^\w/.test(call ?? ''), away = ({ index }) => (index > at) === isBehind ? Math.abs(index - at) : 1e6 + Math.abs(index - at);
  const [nearest] = found.sort((a, b) => away(a) - away(b));
  if (!nearest) return '';
  const name = nameInQuery(nearest.column.name), has = `${name} has ${nearest.column.words}.`;
  if (compared === '') return `${has} To find empty cells write ${name} IS NULL.`;
  return `${has} ${call ? 'For text functions' : 'To compare it with text'} write CAST(${name} AS VARCHAR).`;
}

// A value that a query returned, as a text for a cell. Numbers have 15 digits, decimals and whole numbers all of theirs.
const cellText = (value, other) => value === null || value === undefined ? '' : typeof value === 'number' ? showValue(value) : other(value);
/**
 * The rows of a result as texts for cells. `other` turns values that are no plain numbers into text. A result column
 * with the name and the values of a column of the sheet keeps how they are written there, such as 2.50, $1,200 or 09:30.
 */
export function resultTexts(headers, rows, columns, other) {
  const sources = new Map(columns.map(column => [column.name.toLowerCase(), column]));
  const written = headers.map((header, c) => {
    const { type, values, texts } = sources.get(header.toLowerCase()) || {};
    if (!type || type.sql === 'VARCHAR') return null;
    const known = new Map();
    // The same number can be there in two ways, such as 5 and 5.0. Then it is written the usual way.
    values.forEach((value, r) => { if (value !== null) known.set(value, known.has(value) && known.get(value) !== texts[r] ? '' : texts[r]); });
    const keys = rows.map(row => typeof row[c] === 'bigint' ? Number(row[c]) : row[c]);
    return keys.every(key => key === null || known.has(key) && !(key instanceof ExactNumber)) ? keys.map(key => known.get(key)) : null;
  });
  return rows.map((row, r) => row.map((value, c) => written[c]?.[r] || cellText(value, other)));
}
/** Rows as lines for a preview, in which null is not the same as an empty text. */
export const previewText = (headers, rows, texts, count = 20) => [headers.join(' | '), ...texts.slice(0, count).map((line, r) => line.map((text, c) => rows[r][c] === null ? 'NULL' : text).join(' | '))].join('\n')
  + (rows.length > count ? `\n… and ${(rows.length - count).toLocaleString('en')} more row${rows.length === count + 1 ? '' : 's'}` : '');
