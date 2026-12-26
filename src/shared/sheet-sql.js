// The sheet of Data Studio as a table for SQL, and results as texts for its cells. No page access.
import { showValue } from './formulas.js';
import { ExactNumber } from './numbers.js';
import { columnNames } from './table-files.js';

const WORDS = { BIGINT: 'whole numbers', DOUBLE: 'numbers', DATE: 'dates', TIMESTAMP: 'dates with time', TIME: 'times', INTERVAL: 'durations', BOOLEAN: 'true or false', VARCHAR: 'text' };
const WRITTEN = { DATE: "'2024-03-05'", TIMESTAMP: "'2024-03-05 09:30:00'", TIME: "'09:30:00'" };
// Words that DuckDB does not take as a column name everywhere, as duckdb_keywords() and trials show.
const RESERVED = new Set(`all analyse analyze and anti any array as asc asof asymmetric at authorization between binary both by case cast check
  collate collation column concurrently constraint create cross default deferrable desc describe distinct do else end
  escape except false fetch for foreign freeze from full glob group having ilike in initially inner intersect into is
  isnull join lambda lateral leading left like limit natural not notnull null offset on only or order outer overlaps
  pivot pivot_longer pivot_wider placing positional primary qualify references returning right select semi show similar
  some summarize symmetric table tablesample then to trailing true union unique unpack unpivot using variadic verbose
  when where window with`.split(/\s+/));
/** A column name as it has to be written in a query. */
export const nameInQuery = name => /^[a-z_][a-z0-9_]*$/i.test(name) && !RESERVED.has(name.toLowerCase()) ? name : '"' + name.replaceAll('"', '""') + '"';

// `kinds` are what the cells of a column hold besides blanks and errors.
function typeFor(kinds, values) {
  const only = (...names) => kinds.size > 0 && [...kinds].every(kind => names.includes(kind));
  if (only('number')) return values.every(value => typeof value !== 'number' || Number.isSafeInteger(value)) ? 'BIGINT' : 'DOUBLE';
  if (only('date')) return values.some(value => value?.iso?.includes(':')) ? 'TIMESTAMP' : 'DATE';
  if (only('time')) return values.every(value => value?.kind !== 'time' || value.number >= 0 && value.number < 1) ? 'TIME' : 'INTERVAL';
  return only('boolean') ? 'BOOLEAN' : 'VARCHAR';
}
/**
 * The columns for loadTable(), with a type that all cells of the column have. Codes such as 007 make a column text.
 * `valuesOf(column)` gives values as in formulas.js, `shown(row, column)` the text of a cell. Blank cells are null.
 * Each column also has `words` for its type, `errors` (cells such as #DIV/0!, null in columns that are not text) and
 * `odd`, the text of the first cell because of which a column with numbers is text. `filled` can name the columns that have
 * cells, as a set. The others need no reading.
 */
export function sheetColumns(headers, valuesOf, shown, filled) {
  let blank;
  return columnNames(headers).map((name, c) => {
    if (filled && !filled.has(c)) {
      blank ??= { values: valuesOf(c).map(() => null), texts: valuesOf(c).map(() => '') };
      return { name, type: { sql: 'VARCHAR' }, ...blank, words: WORDS.VARCHAR, errors: 0, odd: null };
    }
    const values = valuesOf(c), texts = values.map((_, r) => shown(r, c)), kinds = new Set();
    let errors = 0, odd = null;
    const read = values.map((value, r) => {
      if (!texts[r].trim()) return '';
      if (value.kind === 'error') { errors++; return 'error'; }
      const kind = typeof value === 'number' ? 'number' : value.kind || 'text';
      if (kind !== 'number') odd ??= texts[r];
      kinds.add(kind);
      return kind;
    });
    const type = typeFor(kinds, values), cells = read.map((kind, r) => {
      if (!kind || kind === 'error' && type !== 'VARCHAR') return null;
      if (type === 'VARCHAR') return texts[r];
      if (type === 'BIGINT') return values[r];
      // Rounded like the grid shows it, so that =0.1+0.2 is 0.3.
      if (type === 'DOUBLE') return Number(showValue(values[r]));
      return type === 'BOOLEAN' ? values[r].number === 1 : type === 'TIMESTAMP' && !values[r].iso.includes(':') ? values[r].iso + ' 00:00:00' : values[r].iso;
    });
    return { name, type: { sql: type }, values: cells, texts, words: WORDS[type], errors: type === 'VARCHAR' ? 0 : errors, odd: type === 'VARCHAR' && kinds.has('number') ? odd : null };
  });
}

/**
 * What to write instead when DuckDB refuses a query because it treats numbers, dates or truth values as text, or ''.
 * Its message points with ^ at the function or operator in a line of the query.
 */
export function textHint(message, columns) {
  const [, call, types] = /No function matches the given name and argument types '(?<!No function matches the given name and argument types '.*?types ')(.[^(\n]*)\((.*)\)'/.exec(message.slice(0, Math.max(0, message.lastIndexOf('VARCHAR')))) || [];
  const [, text, moment] = /Could not convert string '(?<!Could not convert string '.*?string ')(.*?)' to |(?:invalid \w+ field format|(?<!\w)\w+ field value out of range): "(?<!(?:invalid \w+ field format|(?<!\w)\w+ field value out of range): ".*?: ")(.*?)", expected/.exec(message) || [], compared = text ?? moment;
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
  const example = moment !== undefined && WRITTEN[nearest.column.type.sql];
  if (example) return `${has} In a query write them as ${example}. To compare the column with other text write CAST(${name} AS VARCHAR).`;
  return `${has} ${call ? 'For text functions' : 'To compare it with text'} write CAST(${name} AS VARCHAR).`;
}

const isNumber = ({ type }) => type.sql === 'BIGINT' || type.sql === 'DOUBLE';
// For every column of a result the texts of its values in the sheet's column of the same name, or null.
function sheetTexts(headers, rows, columns) {
  const sources = new Map(columns.map(column => [column.name.toLowerCase(), column]));
  return headers.map((header, c) => {
    const column = sources.get(header.toLowerCase());
    if (!column || column.type.sql === 'VARCHAR') return null;
    const known = new Map();
    // The same number can be there in two ways, such as 5 and 5.0. Then it is written the usual way.
    column.values.forEach((value, r) => { if (value !== null) known.set(value, known.has(value) && known.get(value) !== column.texts[r] ? '' : column.texts[r]); });
    const keys = rows.map(row => typeof row[c] === 'bigint' ? Number(row[c]) : row[c]);
    return keys.every(key => key === null || known.has(key) && !(key instanceof ExactNumber)) ? { column, texts: keys.map(key => known.get(key)) } : null;
  });
}
/**
 * The places of the result columns whose numbers do not come from the sheet's column of the same name, such as those of
 * COUNT(*) AS Price. `query(sql)` asks the engine in which the table data is the sheet. For that a temporary table takes
 * the place of data, in which every such column has a type that no other has, and the type of the result shows it. Queries
 * that DuckDB does not take with those types count as if nothing came from the sheet.
 */
export async function otherNumbers(sql, headers, rows, columns, query) {
  const found = sheetTexts(headers, rows, columns), other = new Set();
  const asked = found.flatMap((match, c) => match && isNumber(match.column) && match.texts.some((text, r) => text && text !== showValue(Number(rows[r][c]))) ? [c] : []);
  const ask = async places => {
    const wanted = [...new Set(places.map(c => found[c].column))];
    // Neither calculating with such a type nor putting two of them into one column gives a third one.
    const types = new Map(wanted.map((column, i) => [column, `DECIMAL(${wanted.length + 3},${i + 1})`]));
    let seen;
    try {
      await query(`CREATE TEMP TABLE data (${columns.map(column => `"${column.name.replaceAll('"', '""')}" ${types.get(column) ?? column.type.sql}`).join(', ')})`);
      try { ({ rows: seen } = await query(`DESCRIBE SELECT * FROM (${sql.replace(/;\s*$/, '')}\n)`)); } finally { await query('DROP TABLE temp.main.data'); }
    } catch { /* counts as nothing from the sheet, see above */ }
    if (seen?.length === headers.length) { for (const c of places) if (seen[c][1] !== types.get(found[c].column)) other.add(c); } else if (wanted.length === 1) places.forEach(c => other.add(c));
    else for (const column of wanted) await ask(places.filter(c => found[c].column === column));
  };
  for (let at = 0; at < asked.length; at += 30) await ask(asked.slice(at, at + 30));
  return other;
}
/**
 * The rows of a result as texts for cells. `write` turns numbers into text, and `other` the values that are no plain
 * numbers. A result column with the name and the values of a column of the sheet keeps how they are written there, such
 * as 2.50, $1,200 or 09:30, except for the places in `others`, see otherNumbers().
 */
export function resultTexts(headers, rows, columns, other, { others = new Set(), write = showValue } = {}) {
  const written = sheetTexts(headers, rows, columns).map((match, c) => others.has(c) ? null : match?.texts);
  const cellText = value => value === null || value === undefined ? '' : typeof value === 'number' ? write(value) : value instanceof ExactNumber ? write(other(value)) : other(value);
  return rows.map((row, r) => row.map((value, c) => written[c]?.[r] || cellText(value)));
}
/** Rows as lines for a preview, in which null is not the same as an empty text. */
export const previewText = (headers, rows, texts, count = 20) => [headers.join(' | '), ...texts.slice(0, count).map((line, r) => line.map((text, c) => rows[r][c] === null ? 'NULL' : text).join(' | '))].join('\n')
  + (rows.length > count ? `\n… and ${(rows.length - count).toLocaleString('en')} more row${rows.length === count + 1 ? '' : 's'}` : '');
