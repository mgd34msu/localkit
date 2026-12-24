// DuckDB in a worker, and files as its tables. The engine reads CSV by itself. Its readers for JSON and Parquet are
// extensions that it would load from the internet, so those files are read here and handed over as text with types.
// Only withDuckDB() needs the page. (Files whose names start with "duckdb" are left out of the slim build.)
import { bytesOf, dayExists } from '../tools/schema.js';
import { decodeText, encodingNote, isUtf8 } from './decode.js';
import { uniqueNames } from './file-names.js';
import { decimalText } from './binary-records.js';
import { needFiles } from './loading.js';
import { ExactNumber, isNested, stringifyJSON } from './numbers.js';
import { columnNames, jsonRecords, recordTable, tableName } from './table-files.js';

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
/** A value as the text that DuckDB turns back into it with a cast. */
export function valueText(value, type) {
  const inside = (item, inner) => item === null || item === undefined ? 'NULL' : inner.sql ? quoted(valueText(item, inner)) : valueText(item, inner);
  if (type.list) return `[${Array.from(value, item => inside(item, type.list)).join(', ')}]`;
  if (type.map) return `{${Array.from(value, ([key, item]) => `${inside(key, type.map[0])}=${inside(item, type.map[1])}`).join(', ')}}`;
  if (type.struct) return `{${type.struct.map(([name, inner]) => `${quoted(name)}: ${inside(value[name], inner)}`).join(', ')}}`;
  if (value instanceof Date) return type === TEXT ? value.toISOString() : dateText(value, type);
  if (value instanceof Uint8Array) return Array.from(value, byte => '\\x' + byte.toString(16).padStart(2, '0')).join('');
  return typeof value === 'object' && !(value instanceof ExactNumber) ? stringifyJSON(value instanceof Map ? Object.fromEntries(value) : value) : String(value);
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
export function tableText(columns, count, file, mark = nullMark(columns)) {
  const rows = [];
  let longest = 0;
  for (let i = 0; i < count; i++) {
    const row = columns.map(({ type, values }) => values[i] === null || values[i] === undefined ? mark : `"${valueText(values[i], type).replaceAll('"', '""')}"`).join(',');
    longest = Math.max(longest, row.length);
    rows.push(row + '\n');
  }
  const list = columns.map(({ name, type }, i) => type === TEXT ? `c${i} AS ${identifier(name)}` : `CAST(c${i} AS ${typeSql(type)}) AS ${identifier(name)}`).join(', ');
  const fields = columns.map((_, i) => `'c${i}': 'VARCHAR'`).join(', ');
  return {
    text: rows.join(''), mark,
    // A character has at most 3 bytes for each unit of a JavaScript string.
    select: `SELECT ${list} FROM read_csv(${literal(file)}, auto_detect=false, header=false, delim=',', quote='"', escape='"', new_line='\\n', nullstr='${mark}', max_line_size=${Math.max(2097152, longest * 3 + 16)}, columns={${fields}})`,
  };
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
  const found = decodeText(await bytesOf(file));
  const { headers, rows } = recordTable(jsonRecords(found.text, { byLine: !/\.json$/i.test(file.name) }));
  if (!headers.length) throw new Error('It has no records.');
  const columns = headers.map((name, i) => { const values = rows.map(row => row[i]); return { name, values, type: jsonType(values) }; });
  return { count: rows.length, columns, notes: [encodingNote(found)].filter(Boolean) };
}
// The SELECT for a CSV file with the settings that DuckDB finds. Among decimals, whole numbers with many digits would
// be rounded, so such a column becomes HUGEINT, or text when it also has other numbers.
async function csvSource(query, file) {
  const [[delimiter, quote, escape, lineEnd, comment, skipped, header, dates, times, names, types]] = (await query(`SELECT Delimiter, Quote, Escape, NewLineDelimiter, Comment, SkipRows, HasHeader, DateFormat, TimestampFormat,
    Columns.list_transform(c -> c.name), Columns.list_transform(c -> c.type) FROM sniff_csv(${literal(file)}, sample_size=-1)`)).rows;
  // The Prompt column of sniff_csv has all this as finished SQL, but with names that contain quotes it is not valid.
  const found = Object.entries({ delim: delimiter, quote, escape, new_line: lineEnd, comment }).map(([name, value]) => `${name}=${literal(value === '(empty)' ? '' : value)}`);
  for (const [name, value] of [['dateformat', dates], ['timestampformat', times]]) if (value) found.push(`${name}=${literal(value)}`);
  const using = kinds => `FROM read_csv(${literal(file)}, auto_detect=false, ${found.join(', ')}, skip=${skipped}, header=${header}, columns={${names.map((name, i) => `${literal(name)}: ${literal(kinds[i])}`).join(', ')}})`;
  const decimals = names.flatMap((name, i) => types[i] === 'DOUBLE' ? [i] : []);
  if (!decimals.length) return { from: using(types), skipped };
  const all = (i, pattern) => `regexp_full_match(trim(${identifier(names[i])}), '${pattern}')`;
  const [seen] = (await query(`SELECT ${decimals.map(i => `count(*) FILTER (${all(i, '[-+]?[0-9]{16,}')}) > 0, count(*) FILTER (NOT ${all(i, '-?[1-9][0-9]{0,37}|0')}) > 0`).join(', ')} ${using(names.map(() => 'VARCHAR'))}`)).rows;
  const kinds = types.map((type, i) => { const at = 2 * decimals.indexOf(i); return at < 0 || !seen[at] ? type : seen[at + 1] ? 'VARCHAR' : 'HUGEINT'; });
  return { from: using(kinds), skipped };
}

// For what the user types. `stored` are the names of the files that queries may still read.
async function readyForQueries(engine, stored) {
  // DuckDB keeps these two in the extension for time zones. The date is that of the browser's zone.
  for (const name of ['current_date', 'today']) await engine.query(`CREATE MACRO ${name}() AS CAST(CAST(now() AS TIMESTAMP) + INTERVAL '${-new Date().getTimezoneOffset()} minutes' AS DATE)`);
  await stayLocal(engine.query, stored);
}
/**
 * Makes the table `data` of columns [{ name, type, values }] with `count` values each, all of which fit their type.
 * With `again` it takes the place of the one that an earlier call has made in the same engine.
 */
export async function loadTable(engine, columns, count, { again = false } = {}) {
  const file = 'data.csv', { text, select } = tableText(columns, count, file);
  await engine.register(file, new TextEncoder().encode(text));
  await engine.query(`CREATE OR REPLACE TABLE data AS ${select}`);
  await engine.drop(file);
  if (!again) await readyForQueries(engine, [file]);
}

/**
 * Makes a table or view of every file. `engine` has query(sql) => { headers, rows } and register(name, bytes).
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
        const { text, select, mark } = tableText(typed, count, stored[i]);
        await engine.register(stored[i], new TextEncoder().encode(text));
        try { await engine.query(`CREATE TABLE ${identifier(names[i])} AS ${select}`); } catch (error) {
          // A value outside of what the type can hold, such as a time of day of 25 hours.
          if (!/Conversion|Out of Range/.test(error.message)) throw error;
          const checks = typed.map(({ type }, at) => `count(*) FILTER (c${at} IS NOT NULL AND TRY_CAST(c${at} AS ${typeSql(type)}) IS NULL) > 0`);
          const [failed] = (await engine.query(`SELECT ${checks.join(', ')} ${select.slice(select.lastIndexOf('FROM read_csv('))}`)).rows;
          if (!failed.includes(true)) throw error;
          await engine.query(`CREATE TABLE ${identifier(names[i])} AS ${tableText(typed.map((column, at) => failed[at] ? { ...column, type: TEXT } : column), 0, stored[i], mark).select}`);
          notes.push(`${file.name}: DuckDB cannot hold all values of ${typed.filter((_, at) => failed[at]).map(({ name }) => name).join(', ')} in the type of the file, so they are text.`);
        }
        await engine.drop(stored[i]);
        notes.push(...found.map(note => `${file.name}: ${note}`));
      } else {
        let bytes = await bytesOf(file);
        if (!isUtf8(bytes) || bytes[0] === 0xef && bytes[1] === 0xbb) {
          const found = decodeText(bytes), note = encodingNote(found);
          if (note) notes.push(`${file.name}: ${note}`);
          bytes = new TextEncoder().encode(found.text);
        }
        await engine.register(stored[i], bytes);
        const { from, skipped } = await csvSource(engine.query, stored[i]);
        await engine.query(`CREATE VIEW ${identifier(names[i])} AS ${from}`);
        if (skipped) notes.push(`${file.name}: DuckDB left out the first ${skipped === 1 ? 'line' : skipped + ' lines'}, because the columns differ from the lines below.`);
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
  const unit = 10n ** BigInt(digits), sign = count < 0n ? '-' : '', size = count < 0n ? -count : count, seconds = size / unit, rest = String(size % unit).padStart(digits, '0').replace(/0+$/, '');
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
    case 13: return Object.fromEntries(type.children.map(({ name }, at) => [name, arrowValue(children[at], i)]));
    case 17: {
      const entries = Array.from({ length: valueOffsets[i + 1] - valueOffsets[i] }, (_, at) => children[0].children.map(part => arrowValue(part, valueOffsets[i] + at)));
      return Object.fromEntries(entries.map(([key, value]) => [isNested(key) ? stringifyJSON(key) : String(key), value]));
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
const hasWords = type => type.typeId === -1 || (type.children || []).some(field => hasWords(field.type));

/**
 * Starts DuckDB and calls work({ query, read, register, drop }). It ends with the work, an error, the signal or the
 * time limit in seconds, and the worker with it.
 *   query(sql)        { headers, rows } with values
 *   read(sql, limit)  the same for at most `limit` rows, with `more` when there are others
 */
export async function withDuckDB(work, { signal, seconds, late } = {}) {
  const [{ AsyncDuckDB, VoidLogger, selectBundle, createWorker }, ...urls] = await Promise.all([
    import('@duckdb/duckdb-wasm'),
    ...[import('@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url'), import('@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url'),
      import('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url'), import('@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url')].map(async part => new URL((await part).default, location.href).href),
  ]);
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
    worker.addEventListener('error', event => reject(new Error(event.message || 'The DuckDB engine could not start.')));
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
    const read = async (sql, limit) => {
      // Results that arrive in parts come without the words of ENUM columns, so those queries are read in one piece.
      const whole = async () => { const { headers, rows } = await query(sql); return { headers, rows: rows.slice(0, limit), more: rows.length > limit }; };
      if (/\benum\b/i.test(sql)) return whole();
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
