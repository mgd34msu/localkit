// DuckDB in a worker, and files as its tables. The engine reads CSV by itself. Its readers for JSON and Parquet are
// extensions that it would load from the internet, so those files are read here and handed over as text with types.
// Only withDuckDB() needs the page. (Files whose names start with "duckdb" are left out of the slim build.)
import { bytesOf, dayExists } from '../tools/schema.js';
import { decodeText, encodingNote, isUtf8, textBytes } from './decode.js';
import { uniqueNames } from './file-names.js';
import { decimalText } from './binary-records.js';
import { objectFrom } from './key-order.js';
import { needFiles, ofEngine, workerProblem } from './loading.js';
import { ExactNumber, isNested, stringifyJSON } from './numbers.js';
import { namedSeparator, readSeparated, writeDelimited } from './delimited.js';
import { repeatedNote } from './repeated-keys.js';
import { columnNames, jsonRecords, pointedRows, recordTable, tableName } from './table-files.js';

const identifier = name => '"' + name.replaceAll('"', '""') + '"';
const literal = text => "'" + text.replaceAll("'", "''") + "'";

// --- Types: { sql: 'BIGINT' }, { list: type }, { map: [type, type] } or { struct: [[name, type], ...] } ---
const TEXT = { sql: 'VARCHAR' };
export const typeSql = type => type.list ? typeSql(type.list) + '[]' : type.map ? `MAP(${type.map.map(typeSql).join(', ')})`
  : type.struct ? `STRUCT(${type.struct.map(([name, inner]) => `${identifier(name)} ${typeSql(inner)}`).join(', ')})` : type.sql;

const quoted = text => "'" + text.replace(/[\\']/g, '\\$&') + "'";
const dateText = (date, type) => {
  const text = date.toISOString().replace('T', ' ');
  return type.sql === 'DATE' ? text.slice(0, text.indexOf(' ')) : text.replace('Z', '');
};
/** A value as the text that DuckDB turns back into it with a cast. `spell` changes the texts inside of lists and objects. */
export function valueText(value, type, spell = text => text) {
  const inside = (item, inner) => item === null || item === undefined ? 'NULL' : inner.sql ? quoted(inner === TEXT ? spell(valueText(item, inner)) : valueText(item, inner)) : valueText(item, inner, spell);
  if (type.list) return `[${Array.from(value, item => inside(item, type.list)).join(', ')}]`;
  if (type.map) return `{${Array.from(value, ([key, item]) => `${inside(key, type.map[0])}=${inside(item, type.map[1])}`).join(', ')}}`;
  if (type.struct) return `{${type.struct.map(([name, inner]) => `${quoted(spell(name))}: ${inside(value[name], inner)}`).join(', ')}}`;
  if (value instanceof Date) return type === TEXT ? value.toISOString() : dateText(value, type);
  if (value instanceof Uint8Array) return Array.from(value, byte => '\\x' + byte.toString(16).padStart(2, '0')).join('');
  return typeof value === 'object' && !(value instanceof ExactNumber) ? stringifyJSON(value instanceof Map ? objectFrom([...value]) : value) : String(value);
}

// The cast loses its place at brackets and quotes in the texts of nested values. So they travel as characters for private
// use that the column does not have, and `restored` is the SQL that puts them back after the cast.
const SIGNS = '{}[]()\'"\\', anySign = /[{}[\]()'"\\]/, everySign = /[{}[\]()'"\\]/g, isPrivate = /[\ue000-\uf8ff]/g;
const renamedFields = (type, spell) => type.list ? { list: renamedFields(type.list, spell) } : type.map ? { map: type.map.map(part => renamedFields(part, spell)) }
  : type.struct ? { struct: type.struct.map(([name, inner]) => [spell(name), renamedFields(inner, spell)]) } : type;
function restored(value, type, spell, marks, depth = 0) {
  const inner = (item, part) => restored(item, part, spell, marks, depth + 1), whole = sql => `CASE WHEN ${value} IS NULL THEN NULL ELSE ${sql} END`;
  if (type.list) return `list_transform(${value}, lambda x${depth}: ${inner('x' + depth, type.list)})`;
  if (type.map) return whole(`map_from_entries(list_transform(map_entries(${value}), lambda x${depth}: struct_pack(key := ${inner(`x${depth}.key`, type.map[0])}, value := ${inner(`x${depth}.value`, type.map[1])})))`);
  if (type.struct) return whole(`struct_pack(${type.struct.map(([name, part]) => `${identifier(name)} := ${inner(`struct_extract(${value}, ${literal(spell(name))})`, part)}`).join(', ')})`);
  return type === TEXT ? `translate(${value}, '${marks}', ${literal(SIGNS)})` : value;
}
// How the values of a column are written, and the SQL for the column `from`.
function cellWriter({ type, values }) {
  const plain = { write: value => valueText(value, type), cast: `CAST(from AS ${typeSql(type)})` };
  if (type === TEXT) return { ...plain, cast: 'from' };
  if (type.sql) return plain;
  const taken = new Set();
  let needed = false;
  const look = text => { needed ||= anySign.test(text); for (const char of text.match(isPrivate) || []) taken.add(char); return text; };
  for (const value of values) if (value !== null && value !== undefined) valueText(value, type, look);
  if (!needed) return plain;
  const free = [];
  for (let code = 0xe000; free.length < SIGNS.length && code < 0xf900; code++) if (!taken.has(String.fromCharCode(code))) free.push(String.fromCharCode(code));
  const spell = text => text.replace(everySign, char => free[SIGNS.indexOf(char)]);
  return { write: value => valueText(value, type, spell), cast: `CAST(from AS ${typeSql(renamedFields(type, spell))})`, restore: value => restored(value, type, spell, free.join('')) };
}

// The kind of one JSON value. null stands for a type that is not known yet.
const isDate = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/, isTime = /^(\d{4}-\d\d-\d\d)[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?Z?$/;
function typeOf(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof ExactNumber) return { sql: 'DOUBLE' };
  if (Array.isArray(value)) return { list: value.reduce((type, item) => common(type, typeOf(item)), null) };
  if (isNested(value)) return { struct: Object.entries(value).map(([name, item]) => [name, typeOf(item)]) };
  if (typeof value === 'boolean') return { sql: 'BOOLEAN' };
  if (typeof value === 'bigint') return { sql: BigInt.asIntN(64, value) === value ? 'BIGINT' : String(value).length < 38 ? 'HUGEINT' : 'VARCHAR' };
  if (typeof value === 'number') return { sql: Number.isSafeInteger(value) ? 'BIGINT' : 'DOUBLE' };
  if (isDate.test(value) && dayExists(value)) return { sql: 'DATE' };
  const day = isTime.exec(value)?.[1];
  return day && isDate.test(day) && dayExists(day) ? { sql: 'TIMESTAMP' } : TEXT;
}
// The type that holds values of both types. Values of different kinds become text, lists and objects as JSON.
function common(a, b) {
  if (!a || !b) return a || b;
  if ('list' in a && 'list' in b) return { list: common(a.list, b.list) };
  if (a.struct && b.struct) {
    const fields = new Map(a.struct);
    for (const [name, type] of b.struct) fields.set(name, common(fields.get(name) ?? null, type));
    return { struct: [...fields] };
  }
  if (a.sql && a.sql === b.sql) return a;
  const numbers = ['BIGINT', 'HUGEINT', 'DOUBLE'], [low, high] = [numbers.indexOf(a.sql), numbers.indexOf(b.sql)].sort((x, y) => x - y);
  // A whole number that needs more than 53 bits would be rounded next to decimals.
  if (low >= 0) return low === 1 && high === 2 ? TEXT : { sql: numbers[high] };
  return TEXT;
}
// Fills what stayed unknown. An object without fields, with very many or with names that differ only in case is kept as JSON text.
function settled(type) {
  if (!type) return TEXT;
  if ('list' in type) return { list: settled(type.list) };
  if (!type.struct) return type;
  const names = type.struct.map(([name]) => name.toLowerCase());
  if (!names.length || names.length > 200 || new Set(names).size < names.length || names.includes('')) return TEXT;
  return { struct: type.struct.map(([name, inner]) => [name, settled(inner)]) };
}
export const jsonType = values => settled(values.reduce((type, value) => common(type, typeOf(value)), null));

const parquetTypes = {
  BOOLEAN: 'BOOLEAN', INT32: 'INTEGER', INT64: 'BIGINT', INT96: 'TIMESTAMP', FLOAT: 'FLOAT', DOUBLE: 'DOUBLE', BYTE_ARRAY: 'BLOB', FIXED_LEN_BYTE_ARRAY: 'BLOB',
  UTF8: 'VARCHAR', STRING: 'VARCHAR', ENUM: 'VARCHAR', JSON: 'VARCHAR', BSON: 'VARCHAR', DATE: 'DATE', TIME: 'TIME', TIME_MILLIS: 'TIME', TIME_MICROS: 'TIME',
  TIMESTAMP_MILLIS: 'TIMESTAMP', TIMESTAMP_MICROS: 'TIMESTAMP', INT_8: 'TINYINT', INT_16: 'SMALLINT', INT_32: 'INTEGER', INT_64: 'BIGINT',
  UINT_8: 'UTINYINT', UINT_16: 'USMALLINT', UINT_32: 'UINTEGER', UINT_64: 'UBIGINT', INTERVAL: 'INTERVAL', UUID: 'UUID', FLOAT16: 'FLOAT',
};
/** The DuckDB type of a column from parquetSchema() of hyparquet. Functions for times with a zone would need an extension. */
export function parquetType({ element, children }, item = false) {
  const { converted_type: converted, logical_type: logical } = element, [child] = children;
  let type;
  if (logical?.type === 'VARIANT') type = TEXT;
  else if (child) {
    const repeated = children.length === 1 && child.element.repetition_type === 'REPEATED';
    if (item && children.length === 1) return parquetType(child);
    if (converted === 'LIST' && repeated && child.children.length < 2) type = { list: parquetType({ ...child, element: { ...child.element, repetition_type: 'REQUIRED' } }, true) };
    else if (converted === 'MAP' && repeated && child.children.length === 2) type = { map: child.children.map(part => parquetType(part)) };
    else type = settled({ struct: children.map(part => [part.element.name, parquetType(part)]) });
  } else if (converted === 'DECIMAL' || logical?.type === 'DECIMAL') {
    const [precision, scale] = [element.precision ?? logical?.precision, element.scale ?? logical?.scale ?? 0];
    type = precision <= 38 ? { sql: `DECIMAL(${precision},${scale})` } : TEXT;
  } else if (logical?.type === 'TIMESTAMP') type = { sql: logical.unit === 'NANOS' ? 'TIMESTAMP_NS' : 'TIMESTAMP', zone: logical.isAdjustedToUTC };
  else if (logical?.type === 'INTEGER') type = { sql: `${logical.isSigned ? '' : 'U'}${{ 8: 'TINYINT', 16: 'SMALLINT', 32: 'INTEGER', 64: 'BIGINT' }[logical.bitWidth]}` };
  else type = { sql: parquetTypes[converted] || parquetTypes[logical?.type] || parquetTypes[element.type] || 'VARCHAR' };
  if (type.sql === 'VARCHAR') type = TEXT;
  return element.repetition_type === 'REPEATED' ? { list: type } : type;
}
const bytesAsText = type => type.list ? { list: bytesAsText(type.list) } : type.map ? { map: type.map.map(bytesAsText) }
  : type.struct ? { struct: type.struct.map(([name, inner]) => [name, bytesAsText(inner)]) } : type.sql === 'BLOB' ? TEXT : type;

// --- Files as tables ---
// The word that stands for NULL: one that no cell has.
function nullMark(columns) {
  let mark = 'null';
  while (columns.some(({ values }) => values.includes(mark))) mark += 'x';
  return mark;
}
/** Columns [{ name, type, values }] as CSV text and the SELECT that reads it. `file` is the name it gets in DuckDB. */
export function tableText(columns, count, file) {
  const rows = [], mark = nullMark(columns), writers = columns.map(cellWriter), casts = writers.map(({ cast }, i) => cast.replace('from', 'c' + i));
  let longest = 0;
  for (let i = 0; i < count; i++) {
    const row = columns.map(({ values }, at) => values[i] === null || values[i] === undefined ? mark : `"${writers[at].write(values[i]).replaceAll('"', '""')}"`).join(',');
    longest = Math.max(longest, row.length);
    rows.push(row + '\n');
  }
  // Each cast is written once, although restore() names its value many times.
  const inner = casts.map((cast, i) => `${cast} AS c${i}`).join(', '), list = columns.map(({ name }, i) => `${writers[i].restore?.('c' + i) ?? 'c' + i} AS ${identifier(name)}`).join(', ');
  const fields = columns.map((_, i) => `'c${i}': 'VARCHAR'`).join(', ');
  // A character has at most 3 bytes for each unit of a JavaScript string.
  const from = `FROM read_csv(${literal(file)}, auto_detect=false, header=false, delim=',', quote='"', escape='"', new_line='\\n', nullstr='${mark}', max_line_size=${Math.max(2097152, longest * 3 + 16)}, columns={${fields}})`;
  return { text: rows.join(''), from, casts, select: `SELECT ${list} FROM (SELECT ${inner} ${from})` };
}
const hasZone = type => Boolean(type.zone || [type.list, ...type.map || [], ...(type.struct || []).map(([, inner]) => inner)].some(inner => inner && hasZone(inner)));
function inUTC(columns) {
  const names = columns.filter(({ described }) => hasZone(described)).map(({ name }) => name);
  return names.length ? [`the times in ${names.join(', ')} are in UTC.`] : [];
}
async function readFile(file) {
  if (/\.(?:parquet|pq)$/i.test(file.name)) {
    const { readParquet } = await import('./parquet.js');
    const { columns, count } = await readParquet(file, { describe: column => parquetType(column) });
    return { count, columns: columns.map(({ name, values, described, asText }) => ({ name, values, type: asText ? bytesAsText(described) : described })), notes: inUTC(columns) };
  }
  const found = decodeText(await textBytes(file));
  const { headers, rows } = recordTable(jsonRecords(found.text, { byLine: !/\.json$/i.test(file.name) }));
  if (!headers.length) throw new Error('It has no records.');
  const columns = headers.map((name, i) => { const values = rows.map(row => row[i]); return { name, values, type: jsonType(values) }; });
  return { count: rows.length, columns, notes: [encodingNote(found), repeatedNote(found.text)].filter(Boolean) };
}
// The SELECT for a CSV file with the settings that DuckDB finds. Among decimals, whole numbers with many digits would
// be rounded, so such a column becomes HUGEINT, or text when it also has other numbers. `known` are settings as SQL.
async function csvSource(query, file, known = '') {
  const [[delimiter, quote, escape, lineEnd, comment, skipped, header, dates, times, names, types]] = (await query(`SELECT Delimiter, Quote, Escape, NewLineDelimiter, Comment, SkipRows, HasHeader, DateFormat, TimestampFormat,
    Columns.list_transform(c -> c.name), Columns.list_transform(c -> c.type) FROM sniff_csv(${literal(file)}, sample_size=-1${known})`)).rows;
  // The Prompt column of sniff_csv has all this as finished SQL, but with names that contain quotes it is not valid.
  const settings = Object.entries({ delim: delimiter, quote, escape, new_line: lineEnd, comment }).map(([name, value]) => `${name}=${literal(value === '(empty)' ? '' : value)}`);
  for (const [name, value] of [['dateformat', dates], ['timestampformat', times]]) if (value) settings.push(`${name}=${literal(value)}`);
  const using = kinds => `FROM read_csv(${literal(file)}, auto_detect=false, ${settings.join(', ')}, skip=${skipped}, header=${header}, columns={${names.map((name, i) => `${literal(name)}: ${literal(kinds[i])}`).join(', ')}})`;
  const decimals = names.flatMap((name, i) => types[i] === 'DOUBLE' ? [i] : []);
  const found = { names, types, dates, times, skipped, header, delimiter, quote, comment: comment === '(empty)' ? '' : comment };
  if (!decimals.length) return { ...found, from: using(types) };
  const all = (i, pattern) => `regexp_full_match(trim(${identifier(names[i])}), '${pattern}')`;
  const [seen] = (await query(`SELECT ${decimals.map(i => `count(*) FILTER (${all(i, '[-+]?[0-9]{16,}')}) > 0, count(*) FILTER (NOT ${all(i, '-?[1-9][0-9]{0,37}|0')}) > 0`).join(', ')} ${using(names.map(() => 'VARCHAR'))}`)).rows;
  const kinds = types.map((type, i) => { const at = 2 * decimals.indexOf(i); return at < 0 || !seen[at] ? type : seen[at + 1] ? 'VARCHAR' : 'HUGEINT'; });
  return { ...found, types: kinds, from: using(kinds) };
}
// DuckDB finds no columns in a file whose rows differ in length or in their line ends, and it can take data for comments.
// From the text of such a file this makes { notes, rows, separator } with the rows of its table. Without `rows`, what
// DuckDB has found stays as it is. `source` is that, or undefined after an error.
const SEPARATORS = { ',': 'commas', ';': 'semicolons', '\t': 'tabs', '|': 'vertical bars' };
const lineCount = count => count === 1 ? '1 line' : count + ' lines';
const leftOut = count => `DuckDB left out the first ${count === 1 ? 'line' : count + ' lines'}, because the columns differ from the lines below.`;
const filled = rows => rows.filter(row => row.length);
function ownRows(text, name, source, named) {
  if (source?.comment) return commentRows(readSeparated(text, source.delimiter).rows, source, text.includes('"') && !/["']/.test(source.quote));
  const separator = named || (/\.tsv$/i.test(name) ? '\t' : ''), sampleAt = from => filled(readSeparated(text.slice(from, from + 65536), separator).rows);
  const most = (rows, test) => rows.filter(test).length * 2 >= rows.length;
  // The table begins with the first line that has several cells, if most lines below have several too. Above it can be a
  // title. A sentence with a comma is no such line, unless a blank line stands in front of it.
  // Where DuckDB has columns, but only below some lines that it skips, those lines are taken back if most rows are as long
  // as the first one, if what comes behind them is no header, or if hardly any row is left below.
  const skipping = source?.names.length > 1;
  let start = 0;
  for (let line = 0; skipping && line < source.skipped; line++) start = text.indexOf('\n', start) + 1;
  const below = sampleAt(start).length, trusted = skipping && source.header && below > 1 && below * 2 >= source.skipped;
  for (let from = 0, tries = 0; tries < 20; tries++) {
    const blank = /^(?:[ \t]*\r?\n)+/.exec(text.slice(from, from + 1000))?.[0] || '', above = text.slice(0, from + blank.length).split('\n').length - 1;
    if (skipping && above >= source.skipped) break;
    const [head, ...rest] = sampleAt(from);
    if (head?.length > 1 && rest.length && most(rest, row => trusted ? row.length === head.length : row.length > 1) && (!from || blank || !head.some((cell, i) => i && /^\s/.test(cell)))) {
      const even = evenRows(readSeparated(text.slice(from), separator));
      return from ? { ...even, notes: [leftOut(above), ...even.notes] } : even;
    }
    from = text.indexOf('\n', from) + 1;
    if (!from) break;
  }
  if (skipping && below > 1) return { notes: [] };
  const { rows, separator: used } = readSeparated(text, separator), all = filled(rows);
  if (skipping || !source && all.every(row => row.length < 2)) return { notes: [], rows: filled(readSeparated(text, '\0').rows), separator: ',' };
  if (!source) return { notes: [] };
  const apart = row => row.length > 1 && row.some((cell, i) => i && /^\S/.test(cell)), [head = [], ...rest] = all, count = rest.filter(apart).length;
  if (!apart(head) && (!count || count * 2 < rest.length)) return { notes: [] };
  return { notes: [`DuckDB found only one column, although ${apart(head) ? 'the first line holds' : count === 1 ? '1 line holds' : count + ' lines hold'} ${SEPARATORS[used]}. To get columns, give every line as many ${SEPARATORS[used]} as the first one.`] };
}
// Fills short rows. Cells beyond the first row get columns of their own, if a table with them is not far too large.
function evenRows({ rows: read, separator }) {
  const rows = filled(read), [head] = rows, width = rows.reduce((most, row) => Math.max(most, row.length), 0);
  if (width - head.length > 1000 || rows.reduce((sum, row) => sum + width - row.length, 0) > 2e7) throw new Error(`One row has ${width.toLocaleString('en')} cells, and the first one ${head.length.toLocaleString('en')}. Shorten the long row, so that every row has as many cells as the first one.`);
  const count = test => rows.filter(test).length, short = count(row => row.length < head.length), long = count(row => row.length > head.length);
  const notes = [[short, 'fewer', 'The missing cells are empty.'], [long, 'more', 'The extra cells are in columns of their own.']].filter(([number]) => number)
    .map(([number, amount, result]) => `${number === 1 ? '1 row has' : number + ' rows have'} ${amount} cells than the first one. ${result}`);
  return { notes, rows: rows.map(row => [...row, ...Array(width - row.length).fill('')]), separator, extra: width - head.length };
}
// DuckDB takes # for the start of a comment when that gives columns. If a row that starts with it has all the cells of the
// table, or the sign stands inside of a cell, it is data. Then only the lines above the table and lines such as "# note"
// with another number of cells are comments. A quotation mark in the file (`isQuoted`) can be one that DuckDB takes for a
// character of the cells, as it does below a comment, so the rows are handed over then.
function commentRows(rows, { comment, names, delimiter }, isQuoted) {
  const starts = row => row[0]?.startsWith(comment), first = rows.findIndex(row => row.length && !starts(row));
  let from = Math.max(first, 0);
  while (from && rows[from - 1].length === rows[first].length && !/^.\s/.test(rows[from - 1][0])) from--;
  const table = rows.slice(from), isData = table.some(row => starts(row) ? row.length === names.length : row.some(cell => cell.includes(comment)));
  const isNote = (row, i) => starts(row) && (!isData || i < from || row.length !== names.length && /^.(?:\s|$)/.test(row[0]));
  const count = rows.filter(isNote).length, even = isData || isQuoted ? evenRows({ rows: rows.filter((row, i) => !isNote(row, i)) }) : { notes: [] };
  return { ...even, separator: delimiter, notes: [...count ? [`${lineCount(count)} starting with ${comment} ${count === 1 ? 'was' : 'were'} left out as ${count === 1 ? 'a comment' : 'comments'}.`] : [], ...even.notes] };
}
// Hands the UTF-8 bytes of a CSV file over to the engine under the name `stored`. Returns { source, notes }, see csvSource().
// DuckDB knows neither Excel's first line sep=; nor that 1,250 in a file separated by semicolons is 1.25.
async function csvTable(engine, stored, file, bytes) {
  const start = new TextDecoder().decode(bytes.subarray(0, 16)), { separator: named, text: rest } = namedSeparator(start), notes = [];
  if (named) bytes = bytes.slice(new TextEncoder().encode(start.slice(0, start.length - rest.length)).length);
  // Registering hands the bytes themselves over to the worker of the engine.
  const textOf = async () => namedSeparator(decodeText(await bytesOf(file)).text).text;
  const read = async (list, separator, known = '') => {
    await engine.drop(stored);
    await engine.register(stored, new TextEncoder().encode(writeDelimited(list, separator)));
    return csvSource(engine.query, stored, `, delim=${literal(separator)}, quote='"', escape='"', comment=''${known}`);
  };
  await engine.register(stored, bytes);
  let source, problem, table;
  try { source = await csvSource(engine.query, stored, named && `, delim=${literal(named)}`); } catch (error) { problem = error; }
  if (!source || source.skipped || source.comment || source.names.length === 1) {
    const { notes: found, rows, separator, extra } = ownRows(await textOf(), file.name, source, named);
    if (extra) {
      // The first row has no names for the extra columns. Whether it has names at all shows without them.
      const [head] = rows, own = head.length - extra, { header } = await read(rows.map(row => row.slice(0, own)), separator);
      if (header) rows[0] = [...head.slice(0, own), ...columnNames(head).slice(own)];
      source = await read(rows, separator, `, header=${header}`);
    } else if (rows) source = await read(rows, separator);
    table = rows;
    notes.push(...found);
  }
  if (!source) throw /sniffing/.test(problem.message) ? new Error('Its rows do not form a table. Check that all lines use the same separator and that every quotation mark has a partner.') : problem;
  const { delimiter, quote, comment, names, header, skipped } = source, text = delimiter === ';' && quote !== "'" ? await textOf() : '';
  if (/\d,\d/.test(text)) {
    const all = table ?? readSeparated(text, ';').rows.filter(row => !comment || !row[0]?.startsWith(comment)), rows = all.slice(Math.max(all.findIndex(row => row.length === names.length), 0));
    const { rows: pointed, note } = pointedRows(rows, { header });
    if (pointed !== rows) source = { ...await read(pointed, ';', `, header=${header}`), skipped };
    if (note) notes.push(note);
  }
  return { source, notes };
}
// Says how dates such as 02/01/2024 were read when all of them also fit another order.
async function orderNotes(query, { names, types, dates, times, from }) {
  const notes = [], words = { d: 'day', m: 'month', y: 'year' };
  for (const [format, kind] of [[dates, 'DATE'], [times, 'TIMESTAMP']]) {
    // With points the day comes first everywhere. Four digits in front are a year.
    const [, first, sign, second, third] = /^%([dmy])([/-])%([dm])\2%([dmyY])/.exec(format || '') || [], own = names.filter((_, i) => types[i].startsWith(kind)).map(identifier);
    if (!first || !own.length) continue;
    // Another reading is possible as long as the first two numbers of a date are no larger than 12, or 31 for a year.
    const other = name => first === 'y' ? `year(${name}) % 100 NOT BETWEEN 1 AND 31` : `day(${name}) > 12`, differs = name => first === 'y' ? `${name} IS NOT NULL` : `day(${name}) <> month(${name})`;
    const found = (await query(own.map(name => `SELECT count(*) FILTER (${other(name)}) > 0, min(${name}) FILTER (${differs(name)}), strftime(min(${name}) FILTER (${differs(name)}), ${literal(format)}) ${from}`).join(' UNION ALL '))).rows;
    const at = found.findIndex(([, value]) => value !== null);
    if (at < 0 || found.some(([clear]) => clear)) continue;
    const order = [first, second, third.toLowerCase()].map(part => words[part]).join(sign);
    notes.push(`dates such as ${found[at][2]} can be read in more than one order. They were read as ${order}, here as ${found[at][1]}.${first !== 'y' && kind === 'DATE' ? ` If day and month are the wrong way round, write make_date(year(${own[at]}), day(${own[at]}), month(${own[at]})) in the query.` : ''}`);
  }
  return notes;
}

// For what the user types. `stored` are the names of the files that queries may still read.
async function readyForQueries(engine, stored) {
  // DuckDB keeps these two in the extension for time zones. The date is that of the browser's zone.
  for (const name of ['current_date', 'today']) await engine.query(`CREATE MACRO ${name}() AS CAST(CAST(now() AS TIMESTAMP) + INTERVAL '${-new Date().getTimezoneOffset()} minutes' AS DATE)`);
  await stayLocal(engine.query, stored);
}
// Takes away everything that queries before this one have called data, also temporary tables, which would hide a new one,
// and views. Other tables stay. A query can also have left a transaction open or chosen another database.
async function clearData(query) {
  try { await query('COMMIT'); } catch { /* No transaction is open. */ }
  await query('USE memory.main');
  const { rows } = await query(`SELECT 'VIEW', database_name, schema_name, view_name FROM duckdb_views() WHERE NOT internal AND lower(view_name) = 'data'
    UNION ALL SELECT 'TABLE', database_name, schema_name, table_name FROM duckdb_tables() WHERE lower(table_name) = 'data'`);
  for (const [kind, ...path] of rows) if (['memory', 'temp'].includes(path[0]) && path[1] === 'main') await query(`DROP ${kind} ${path.map(identifier).join('.')}`);
}
/**
 * Makes the table `data` of columns [{ name, type, values }] with `count` values each, all of which fit their type.
 * With `again` it takes the place of whatever has that name in the same engine since an earlier call.
 */
export async function loadTable(engine, columns, count, { again = false } = {}) {
  if (again) await clearData(engine.query);
  const file = 'data.csv', { text, select } = tableText(columns, count, file);
  await engine.register(file, new TextEncoder().encode(text));
  await engine.query(`CREATE TABLE data AS ${select}`);
  await engine.drop(file);
  if (!again) await readyForQueries(engine, [file]);
}

/**
 * Makes a table or view of every file. `engine` has query(sql) => { headers, rows }, register(name, bytes)
 * and drop(name).
 * Returns { names, notes }. The first file is also called data.
 */
export async function loadFiles(engine, files) {
  const names = columnNames(files.map(file => tableName(file.name, 'data'))), stored = uniqueNames(files.map(file => file.name), { ignoreCase: true }), notes = [];
  for (const [i, file] of files.entries()) {
    try {
      if (/\.(?:jsonl?|ndjson|parquet|pq)$/i.test(file.name)) {
        const { columns, count, notes: found } = await readFile(file);
        const unique = columnNames(columns.map(({ name }) => name));
        const typed = columns.map((column, at) => ({ ...column, name: unique[at] }));
        const { text, select, from, casts } = tableText(typed, count, stored[i]);
        await engine.register(stored[i], new TextEncoder().encode(text));
        try { await engine.query(`CREATE TABLE ${identifier(names[i])} AS ${select}`); } catch (error) {
          // A value outside of what the type can hold, such as a time of day of 25 hours.
          if (!/Conversion|Out of Range/.test(error.message)) throw error;
          const checks = casts.map((cast, at) => `count(*) FILTER (c${at} IS NOT NULL AND ${cast.replace(/^CAST/, 'TRY_CAST')} IS NULL) > 0`);
          const [failed] = (await engine.query(`SELECT ${checks.join(', ')} ${from}`)).rows;
          if (!failed.includes(true)) throw error;
          const second = tableText(typed.map((column, at) => failed[at] ? { ...column, type: TEXT, values: column.type.sql ? column.values.map(value => value === null || value === undefined ? null : valueText(value, column.type)) : column.values } : column), count, stored[i]);
          await engine.drop(stored[i]);
          await engine.register(stored[i], new TextEncoder().encode(second.text));
          await engine.query(`CREATE TABLE ${identifier(names[i])} AS ${second.select}`);
          notes.push(`${file.name}: DuckDB cannot hold all values of ${typed.filter((_, at) => failed[at]).map(({ name }) => name).join(', ')} in the type of the file, so they are text.`);
        }
        await engine.drop(stored[i]);
        notes.push(...found.map(note => `${file.name}: ${note}`));
      } else {
        let bytes = await textBytes(file);
        if (!isUtf8(bytes) || bytes[0] === 0xef && bytes[1] === 0xbb) {
          const found = decodeText(bytes), note = encodingNote(found);
          if (note) notes.push(`${file.name}: ${note}`);
          bytes = new TextEncoder().encode(found.text);
        }
        const { source, notes: found } = await csvTable(engine, stored[i], file, bytes), { from, skipped } = source;
        notes.push(...found.map(note => `${file.name}: ${note}`));
        await engine.query(`CREATE VIEW ${identifier(names[i])} AS ${from}`);
        notes.push(...(await orderNotes(engine.query, source)).map(note => `${file.name}: ${note}`));
        if (skipped) notes.push(`${file.name}: ${leftOut(skipped)}`);
      }
    } catch (error) { throw new Error(`DuckDB could not read ${file.name}: ${error.message}`); }
  }
  await readyForQueries(engine, stored);
  if (!names.some(name => name.toLowerCase() === 'data')) await engine.query(`CREATE VIEW data AS SELECT * FROM ${identifier(names[0])}`);
  return { names, notes };
}

// --- Results ---
const two = value => String(value).padStart(2, '0');
// `count` units of 10^-digits seconds as 10:11:12.5.
function clock(count, digits) {
  const unit = 10n ** BigInt(digits), sign = count < 0n ? '-' : '', size = count < 0n ? -count : count, seconds = size / unit, rest = String(size % unit).padStart(digits, '0').replace(/(?<!0)0+$/, '');
  return `${sign}${two(seconds / 3600n)}:${two(seconds / 60n % 60n)}:${two(seconds % 60n)}${digits && rest ? '.' + rest : ''}`;
}
function day(days) {
  // The first and last numbers stand for infinity.
  if (days === 2147483647n || days === -2147483647n) return days > 0n ? 'infinity' : '-infinity';
  const date = new Date(Number(days) * 86400000);
  if (Number.isNaN(date.getTime())) return `${days} days after 1970-01-01`;
  const year = date.getUTCFullYear();
  return `${String(year > 0 ? year : 1 - year).padStart(4, '0')}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}${year > 0 ? '' : ' (BC)'}`;
}
function moment(count, digits, zone) {
  if (count === 2n ** 63n - 1n || count === 1n - 2n ** 63n) return count > 0n ? 'infinity' : '-infinity';
  const length = 86400n * 10n ** BigInt(digits), rest = (count % length + length) % length;
  return `${day((count - rest) / length)} ${clock(rest, digits)}${zone ? '+00' : ''}`;
}
function interval(months, days, nanos) {
  const parts = [[Math.trunc(months / 12), 'year'], [months % 12, 'month'], [days, 'day']].filter(([count]) => count).map(([count, unit]) => `${count} ${unit}${Math.abs(count) === 1 ? '' : 's'}`);
  if (nanos || !parts.length) parts.push(clock(nanos, 9));
  return parts.join(' ');
}
const wide = (words, at, count) => { let value = 0n; for (let i = count - 1; i >= 0; i--) value = value << 32n | BigInt(words[at + i] >>> 0); return BigInt.asIntN(count * 32, value); };
const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });
// A FLOAT has 32 bits. As a JavaScript number 0.1 would be 0.10000000149011612.
function shortFloat(value) {
  for (let digits = 6; digits < 9; digits++) if (Math.fround(Number(value.toPrecision(digits))) === value) return Number(value.toPrecision(digits));
  return value;
}
const digitsOf = [0, 3, 6, 9]; // The units of Arrow: seconds, milliseconds, microseconds, nanoseconds.
/** One value of an Arrow column as DuckDB sends it. The methods of Arrow round times and lose the point of decimals. */
export function arrowValue(data, i) {
  if (!data.getValid(i)) return null;
  const { type, values, children, valueOffsets } = data;
  switch (type.typeId) {
    case -1: return arrowRow(data.dictionary, Number(values[i]));
    case 1: return null;
    case 2: return values[i];
    case 3: return type.precision === 1 ? shortFloat(values[i]) : values[i];
    case 5: case 20: return utf8.decode(values.subarray(Number(valueOffsets[i]), Number(valueOffsets[i + 1])));
    case 6: return (values[data.offset + i >> 3] >> (data.offset + i) % 8 & 1) === 1;
    case 4: case 19: return '0x' + Array.from(values.subarray(Number(valueOffsets[i]), Number(valueOffsets[i + 1])), byte => byte.toString(16).padStart(2, '0')).join('');
    case 7: { const count = type.bitWidth / 32; return new ExactNumber(decimalText(wide(values, i * count, count), type.scale)); }
    case 8: return day(values.length && values.BYTES_PER_ELEMENT === 8 ? values[i] / 86400000n : BigInt(values[type.unit === 0 ? i : 2 * i]));
    case 9: return clock(BigInt(values[i]), digitsOf[type.unit]);
    case 10: return moment(BigInt(values[i]), digitsOf[type.unit], type.timezone);
    case 11: return interval(values[4 * i], values[4 * i + 1], wide(values, 4 * i + 2, 2));
    case 18: return clock(BigInt(values[i]), digitsOf[type.unit]);
    case 12: return Array.from({ length: valueOffsets[i + 1] - valueOffsets[i] }, (_, at) => arrowValue(children[0], valueOffsets[i] + at));
    case 16: return Array.from({ length: type.listSize }, (_, at) => arrowValue(children[0], i * type.listSize + at));
    case 13: return objectFrom(type.children.map(({ name }, at) => [name, arrowValue(children[at], i)]));
    case 17: {
      const entries = Array.from({ length: valueOffsets[i + 1] - valueOffsets[i] }, (_, at) => children[0].children.map(part => arrowValue(part, valueOffsets[i] + at)));
      return objectFrom(entries.map(([key, value]) => [isNested(key) ? stringifyJSON(key) : String(key), value]));
    }
    // The members of a union each have a column of their own.
    case 14: return arrowValue(children[type.typeIdToChildIndex[data.typeIds[i]]], type.mode === 1 ? valueOffsets[i] : i);
    default: throw new Error(`The type ${type} is not supported in results. Convert it to VARCHAR in the query.`);
  }
}
function arrowRow(vector, i) {
  let at = i;
  for (const data of vector.data) {
    if (at < data.length) return arrowValue(data, at);
    at -= data.length;
  }
  return null;
}
export function cellText(value) {
  if (value === null || value === undefined) return '';
  return typeof value === 'object' && !(value instanceof ExactNumber) ? stringifyJSON(value) : String(value);
}
/** The columns of an Arrow table or batch as lists of values. */
export const arrowColumns = table => table.schema.fields.map((_, i) => {
  const values = [];
  for (const data of table.getChildAt(i).data) for (let at = 0; at < data.length; at++) values.push(arrowValue(data, at));
  return values;
});

/**
 * Extensions would come from the internet, and without them the engine fails with messages such as "table index is
 * out of bounds". These settings give clear ones. The second call, with the names of the files that queries may read,
 * also covers the extensions that DuckDB loads in spite of the settings. After it no other file can be opened.
 */
export async function stayLocal(query, files) {
  await query('SET autoinstall_known_extensions = false');
  await query('SET autoload_known_extensions = false');
  if (!files) return;
  await query(`SET allowed_paths = [${files.map(literal).join(', ')}]`);
  await query('SET enable_external_access = false');
}
// The texts, quoted names and comments of a query, and the semicolons outside of them.
// A text, comment or name that is not closed reaches to the end, and DuckDB names the error.
const SPAN = /\be'(?:[^'\\]|\\[^]|'')*(?:'|$)|'[^']*(?:'|$)|"[^"]*(?:"|$)|\$(\w*)\$[^]*?(?:\$\1\$|$)|--[^\n]*|\/\*|;/gi;
function* spansOf(sql) {
  const span = new RegExp(SPAN), edge = /\/\*|\*\//g;
  for (let match; (match = span.exec(sql));) {
    if (match[0] === '/*') {
      // A comment can hold others.
      edge.lastIndex = span.lastIndex;
      for (let depth = 1, found; depth;) { found = edge.exec(sql); depth += !found ? -depth : found[0] === '/*' ? 1 : -1; }
      span.lastIndex = edge.lastIndex || sql.length;
    }
    yield { from: match.index, to: span.lastIndex, sign: match[0][0] };
  }
}
// The query without its comments, and with "" for its texts and quoted names.
function codeOf(sql) {
  let code = '', at = 0;
  for (const { from, to, sign } of spansOf(sql)) { code += sql.slice(at, from) + (/[-/]/.test(sign) ? ' ' : ' "" '); at = to; }
  return code + sql.slice(at);
}
/**
 * The statements of a query without the semicolons between them: { sql, lines }. `lines` are the line breaks in front of a
 * statement. DuckDB gets them with it, so that its messages name the line in the whole query.
 */
export function statementsOf(sql) {
  const list = [];
  let at = 0, lines = '';
  const add = to => { const text = sql.slice(at, to); list.push({ sql: text, lines }); lines += text.replace(/[^\n]+/g, ''); };
  for (const { from, to, sign } of spansOf(sql)) if (sign === ';') { add(from); at = to; }
  add();
  return list.filter(statement => codeOf(statement.sql).trim());
}
const READS = /^(?:select|from|values|table|describe|desc|show|summarize|pivot|unpivot|pivot_wider|pivot_longer)$/i;
/**
 * What a statement gives: 'read' is a table, and the statement changes nothing. 'table' is one too, but the statement must
 * not run twice. 'open' can be a table or an answer such as Count or Success, and '' is always such an answer.
 * Words in texts, comments and quoted names do not count, and neither do columns that are called update or delete.
 */
export function statementKind(sql) {
  const code = codeOf(sql);
  let [, word = ''] = /^[\s(]*(\w+)/.exec(code) || [];
  if (/^with$/i.test(word)) {
    // Without what stands in brackets this is: with a as (), b() as () select ...
    let depth = 0;
    const outer = code.replace(/[()]|[^()]+/g, part => part === '(' ? depth++ ? '' : part : part === ')' ? --depth ? '' : part : depth ? '' : part);
    word = /\(\)\s*(?!as\b|using\b)(\w+)/i.exec(outer)?.[1] || 'select';
  }
  return READS.test(word) ? 'read' : /^(?:insert|update|delete|merge)$/i.test(word) && /\breturning\b/i.test(code) ? 'table' : /^(?:explain|execute|call|pragma)$/i.test(word) ? 'open' : '';
}
const isAnswer = ({ headers }) => !headers.length || headers.length === 1 && /^(?:Count|Success)$/.test(headers[0]);
const hasWords = type => type.typeId === -1 || (type.children || []).some(field => hasWords(field.type));

/**
 * Starts DuckDB and calls work({ query, read, register, drop }). It ends with the work, an error, the signal or the
 * time limit in seconds, and the worker with it.
 *   query(sql)        { headers, rows } with values
 *   read(sql, limit)  the same for at most `limit` rows, with `more` when there are others. With several statements it is
 *                     the last table, `sql` its statement, and `results` has the tables of all statements that ask for one.
 */
export async function withDuckDB(work, { signal, seconds, late } = {}) {
  const [{ AsyncDuckDB, VoidLogger, selectBundle, createWorker }, ...urls] = await ofEngine('DuckDB', Promise.all([
    import('@duckdb/duckdb-wasm'),
    ...[import('@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url'), import('@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url'),
      import('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url'), import('@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url')].map(async part => new URL((await part).default, location.href).href),
  ]));
  if (signal?.aborted) throw new Error('Stopped.');
  const bundle = await selectBundle({ mvp: { mainModule: urls[0], mainWorker: urls[1] }, eh: { mainModule: urls[2], mainWorker: urls[3] } });
  await needFiles('DuckDB', [bundle.mainModule, bundle.mainWorker]);
  const worker = await createWorker(bundle.mainWorker);
  let timer, abort;
  const ended = new Promise((_, reject) => {
    abort = () => reject(new Error('Stopped.'));
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (seconds) timer = setTimeout(() => reject(new Error(late)), seconds * 1000);
    // Without this, a missing engine file would leave the work waiting forever.
    worker.addEventListener('error', event => reject(workerProblem(event, 'DuckDB')));
  });
  const run = async () => {
    const db = new AsyncDuckDB(new VoidLogger(), worker);
    await db.instantiate(bundle.mainModule);
    await db.open({});
    const connection = await db.connect();
    const query = async sql => {
      const table = await connection.query(sql), columns = arrowColumns(table);
      return { headers: table.schema.fields.map(({ name }) => name), rows: Array.from({ length: table.numRows }, (_, i) => columns.map(column => column[i])) };
    };
    const readOne = async (sql, limit, kind) => {
      // Results that arrive in parts come without the words of ENUM columns, so those queries are read in one piece.
      const whole = async () => { const { headers, rows } = await query(sql); return { headers, rows: rows.slice(0, limit), more: rows.length > limit }; };
      if (/\benum\b/i.test(sql) || kind !== 'read') return whole();
      const batches = await (await connection.send(sql, true)).open(), rows = [];
      // The reader forgets this when it reaches the end.
      const headers = batches.schema.fields.map(({ name }) => name);
      if (batches.schema.fields.some(({ type }) => hasWords(type))) { await batches.cancel(); return whole(); }
      let more = false;
      for await (const batch of batches) {
        const columns = arrowColumns(batch);
        for (let i = 0; i < batch.numRows && !more; i++) if (rows.length < limit) rows.push(columns.map(column => column[i])); else more = true;
        if (more) break;
      }
      return { headers, rows, more };
    };
    const read = async (sql, limit) => {
      const all = [];
      for (const { sql: statement, lines } of statementsOf(sql)) {
        const kind = statementKind(statement), result = await readOne(lines + statement, limit, kind);
        all.push({ ...result, sql: statement, asked: kind === 'open' ? !isAnswer(result) : kind && result.headers.length });
      }
      if (!all.length) return { headers: [], rows: [], more: false, results: [] };
      const asked = all.filter(({ asked }) => asked), results = asked.length ? asked : all.slice(-1);
      return { ...results.at(-1), results };
    };
    await stayLocal(query);
    return work({ query, read, register: (name, bytes) => db.registerFileBuffer(name, bytes), drop: name => db.dropFile(name) });
  };
  try { return await Promise.race([run(), ended]); }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); worker.terminate(); }
}
// After other errors than these, such as "memory access out of bounds", the engine cannot be trusted any more.
const QUERY_ERROR = /^(?:\{"exception_type":"(?!INTERNAL|FATAL)|(?!INTERNAL|FATAL)[\w ]+ Error: )/;
/**
 * One engine for several calls, because its start takes a while. run(work, { signal, seconds, late }) calls
 * work(engine, isNew) and starts the engine if necessary. The signal, the time limit, close() and an error that is not
 * about the query end the engine, and the next run() starts another.
 */
export function keepDuckDB() {
  let open = null;
  const start = () => {
    const own = { control: new AbortController(), used: false };
    own.engine = new Promise((resolve, reject) => {
      own.ended = withDuckDB(engine => { resolve(engine); return new Promise(() => {}); }, { signal: own.control.signal });
      own.ended.catch(reject);
    });
    return own;
  };
  const close = () => { open?.control.abort(); open = null; };
  const run = async (work, { signal, seconds, late } = {}) => {
    if (signal?.aborted) throw new Error('Stopped.');
    const own = open ??= start(), isNew = !own.used;
    own.used = true;
    let isLate = false;
    const timer = seconds && setTimeout(() => { isLate = true; close(); }, seconds * 1000);
    signal?.addEventListener('abort', close, { once: true });
    try { return await Promise.race([own.engine.then(engine => work(engine, isNew)), own.ended]); } catch (error) {
      if (!QUERY_ERROR.test(error.message) && open === own) close();
      throw isLate ? new Error(late) : error;
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', close); }
  };
  return { run, close };
}
/** Says in plain words what an error of DuckDB means here. */
export function duckProblem(message) {
  try {
    const { exception_type: type, exception_message: text } = JSON.parse(message);
    if (text) message = `${type ? type + ' Error: ' : ''}${text}`;
  } catch { /* It is a sentence already. */ }
  const [, name, extension] = /with name "?(\S+?)"? is not in the catalog, but it exists in the (\w+) extension/.exec(message) || [];
  if (extension) {
    const reader = /^read_(?:json|ndjson|parquet)|^parquet_/.test(name) ? ' The chosen JSON and Parquet files are already loaded as tables.' : '';
    return `${name} needs the DuckDB extension "${extension}", which is not part of LocalKit.${reader}`;
  }
  const [, needed] = /required extension '(\w+)'/.exec(message) || [];
  if (!needed) return message;
  return `The query needs the DuckDB extension "${needed}", which is not part of LocalKit.${needed === 'icu' ? ' It is for times with a time zone. Convert them first, such as now()::TIMESTAMP.' : ''}`;
}
