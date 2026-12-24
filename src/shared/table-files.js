// Reads CSV, TSV, JSON and JSONL files as tables whose column types follow the data. No page access.
import { bytesOf } from '../tools/schema.js';
import { decodeText, encodingNote } from './decode.js';
import { exactNumber, ExactNumber, isBlank, isNested, parseJSON, readNumber, stringifyJSON } from './numbers.js';

/** The records of a JSON file: a list, one value, or one value per line. */
export function jsonRecords(text, { byLine = false } = {}) {
  const whole = () => { const data = parseJSON(text); return Array.isArray(data) ? data : [data]; };
  const lines = () => text.split(/\r?\n/).filter(line => line.trim()).map((line, i) => {
    try { return parseJSON(line); } catch (error) { throw new Error(`Line ${i + 1}: ${error.message}`); }
  });
  const [first, second] = byLine ? [lines, whole] : [whole, lines];
  try { return first(); } catch (error) { try { return second(); } catch { throw error; } }
}
const isRecord = value => isNested(value) && !Array.isArray(value);
/** Records as { headers, rows }. A record without a key has null there. Lists give the columns col1, col2 and other values the column value. */
export function recordTable(records) {
  const headers = new Map(), column = key => { if (!headers.has(key)) headers.set(key, headers.size); return headers.get(key); };
  const rows = records.map(record => {
    const row = [];
    const entries = isRecord(record) ? Object.entries(record) : Array.isArray(record) ? record.map((value, i) => ['col' + (i + 1), value]) : [['value', record]];
    for (const [key, value] of entries) row[column(key)] = value;
    return row;
  });
  for (const row of rows) for (let i = 0; i < headers.size; i++) row[i] ??= null;
  return { headers: [...headers.keys()], rows };
}
/** Gives repeated and empty names a number: name, name_2. Databases do not tell upper from lower case. */
export function columnNames(names, fallback = i => 'col' + (i + 1)) {
  const wanted = names.map((name, i) => String(name ?? '').trim() || fallback(i));
  const taken = new Set(wanted.map(name => name.toLowerCase())), used = new Set();
  return wanted.map(name => {
    let unique = name;
    for (let i = 2; used.has(unique.toLowerCase()); i++) if (!taken.has(`${name}_${i}`.toLowerCase())) unique = `${name}_${i}`;
    used.add(unique.toLowerCase());
    taken.add(unique.toLowerCase());
    return unique;
  });
}
const fits64 = value => value >= -(2n ** 63n) && value < 2n ** 63n;
// The cells of a CSV column as numbers, or null when one of them is something else. Codes such as 00501 and numbers
// that would be rounded stay text. Whole numbers above 2^53 are kept as BigInt if a 64-bit column can hold them.
function numericCells(cells) {
  const values = [];
  let long = false, found = false, rounded = false;
  for (const cell of cells) {
    if (isBlank(cell)) { values.push(null); continue; }
    const text = cell.trim();
    let value = readNumber(text);
    if (value === null && /^-?[1-9]\d{15,18}$/.test(text)) { value = BigInt(text); long = true; if (!fits64(value)) return null; }
    if (value === null) return null;
    if (typeof value === 'number' && exactNumber(text) instanceof ExactNumber) rounded = true;
    values.push(value);
    found = true;
  }
  if (!found) return null;
  return long && values.some(value => typeof value === 'number' && !Number.isInteger(value)) ? null : { values, long, rounded };
}
/** The columns of a table read from text: [{ name, type: 'REAL' | 'INTEGER' | 'TEXT', values, rounded }]. Empty cells are null. */
export const textColumns = (headers, rows) => headers.map((name, i) => {
  const cells = rows.map(row => row[i]);
  const numbers = numericCells(cells);
  if (numbers) return { name, type: numbers.long ? 'INTEGER' : 'REAL', ...numbers };
  return { name, type: 'TEXT', values: cells.map(cell => cell === undefined || cell === '' ? null : cell) };
});
/** The same for values from JSON. Lists and objects become JSON text. A column of different kinds has the type ''. */
export const valueColumns = (headers, rows) => headers.map((name, i) => {
  const cells = rows.map(row => row[i]), present = cells.filter(value => value !== null);
  const long = present.some(value => typeof value === 'bigint');
  const all = (...kinds) => present.length > 0 && present.every(value => kinds.includes(typeof value));
  if (all('boolean')) return { name, type: 'REAL', values: cells.map(value => value === null ? null : Number(value)) };
  if (all('number', 'bigint')) {
    if (!long) return { name, type: 'REAL', values: cells };
    if (present.every(value => typeof value === 'bigint' ? fits64(value) : Number.isInteger(value))) return { name, type: 'INTEGER', values: cells };
    return { name, type: 'TEXT', values: cells.map(value => value === null ? null : String(value)) };
  }
  const written = value => value === null ? null : typeof value === 'object' ? stringifyJSON(value) : typeof value === 'boolean' || typeof value === 'bigint' ? String(value) : value;
  return { name, type: all('string', 'object') || !present.length ? 'TEXT' : '', values: cells.map(written) };
});
/** Reads a CSV, TSV, JSON or JSONL file. Returns { columns, count, notes }. */
export async function readTable(file) {
  const found = decodeText(await bytesOf(file)), notes = [encodingNote(found)].filter(Boolean).map(note => `${file.name}: ${note}`);
  if (/\.(?:jsonl?|ndjson)$/i.test(file.name)) {
    let records;
    try { records = jsonRecords(found.text, { byLine: !/\.json$/i.test(file.name) }); } catch (error) { throw new Error(`${file.name} is not valid JSON. ${error.message}`); }
    const { headers, rows } = recordTable(records);
    if (!headers.length) throw new Error(`"${file.name}" has no records.`);
    return { columns: valueColumns(columnNames(headers), rows), count: rows.length, notes };
  }
  const { default: Papa } = await import('papaparse');
  const { data, errors } = Papa.parse(found.text, { header: false, skipEmptyLines: 'greedy', ...(/\.tsv$/i.test(file.name) ? { delimiter: '\t' } : {}) });
  if (!data.length) throw new Error(`"${file.name}" has no header row or records.`);
  const [first, ...rows] = data, width = data.reduce((most, row) => Math.max(most, row.length), 0);
  const quote = errors.find(error => error.type === 'Quotes');
  if (quote) notes.push(`${file.name}: a quotation mark in row ${quote.row + 1} has no partner, so the rows from there on may be wrong.`);
  const columns = textColumns(columnNames(Array.from({ length: width }, (_, i) => first[i])), rows);
  const rounded = columns.filter(column => column.rounded).map(column => column.name);
  if (rounded.length) notes.push(`${file.name}: numbers with more than 17 digits were rounded in ${rounded.join(', ')}.`);
  return { columns, count: rows.length, notes };
}
/** The part of a file name that can be typed in a query without quotes, or `fallback`. */
export function tableName(name, fallback) {
  const cleaned = String(name || '').replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1');
  return cleaned && !/^_+$/.test(cleaned) ? cleaned : fallback;
}
