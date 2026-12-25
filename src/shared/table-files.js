// Reads CSV, TSV, JSON and JSONL files as tables whose column types follow the data. No page access.
import { bytesOf } from '../tools/schema.js';
import { decodeText, encodingNote } from './decode.js';
import { evenLineEnds, namedSeparator } from './delimited.js';
import { decimalMarks, decimalNote, exactNumber, ExactNumber, isBlank, isNested, jsonRecords, readAmounts, readNumber, stringifyJSON, withoutGroups, withPoint } from './numbers.js';
import { repeatedNote } from './repeated-keys.js';
import { typedRows } from './sheets.js';

export { jsonRecords };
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
/** A JSON or JSONL file as rows of texts, the header first. Nested lists and objects become JSON text. In a list of lists the first one is the header. */
export function jsonCells(text, options) {
  const records = jsonRecords(text, { ...options, exact: true });
  if (!records.length) throw new Error('The file has no records.');
  const isGrid = records.every(Array.isArray), { headers, rows } = isGrid ? { headers: records[0], rows: records.slice(1) } : recordTable(records.map(record => record ?? {}));
  const written = value => value === null || value === undefined ? '' : isNested(value) ? stringifyJSON(value) : String(value);
  return [headers.length || isGrid ? headers : ['value'], ...rows].map(row => row.map(written));
}
const jsonValue = value => typeof value === 'bigint' || value instanceof ExactNumber ? String(value) : JSON.stringify(value ?? null);
/**
 * Rows of texts as a JSON list with one object per row. Repeated headers get a number, Score and Score_2, and the keys
 * stay in their order. An empty third header is col3, as in columnNames(). `marks` is what decimalMarks() gives.
 */
export function recordsText(headers, rows, marks) {
  const names = headers.map((name, i) => name.trim() ? name : 'col' + (i + 1)), taken = new Set(names), used = new Set();
  const keys = names.map(name => {
    let key = name;
    for (let i = 2; used.has(key); i++) if (!taken.has(`${name}_${i}`)) { key = `${name}_${i}`; taken.add(key); }
    used.add(key);
    return JSON.stringify(key);
  });
  return '[' + typedRows(rows, marks).map(row => '\n  {' + keys.map((key, i) => `\n    ${key}: ${jsonValue(row[i])}`).join() + '\n  }').join() + (rows.length ? '\n]' : ']');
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
// that would be rounded stay text. Commas between thousands go, and `grouped` is the first cell that had some. Whole numbers above 2^53 are kept as BigInt if a 64-bit column can hold them.
function numericCells(cells) {
  const values = [];
  let long = false, found = false, rounded = false, grouped;
  for (const cell of cells) {
    if (isBlank(cell)) { values.push(null); continue; }
    const typed = cell.trim(), text = withoutGroups(typed);
    if (text !== typed) grouped ??= typed;
    let value = readNumber(text);
    if (value === null && /^-?[1-9]\d{15,18}$/.test(text)) { value = BigInt(text); long = true; if (!fits64(value)) return null; }
    if (value === null) return null;
    if (typeof value === 'number' && exactNumber(text) instanceof ExactNumber) rounded = true;
    values.push(value);
    found = true;
  }
  if (!found) return null;
  return long && values.some(value => typeof value === 'number' && !Number.isInteger(value)) ? null : { values, long, rounded, grouped };
}
// Cells with one number, and at most a few characters in front of it and behind it. Phone numbers such as 612 345 678 and
// addresses such as 192.168.100.200 only look like amounts. So does +34 612 345 678, but 1 250 000 000 is one.
const AMOUNT = /^[^\d.,\p{L}]{0,3}\p{L}{0,3}\.?[^\d.,\p{L}]{0,3}[.,]?\d(?:[\d.,]|[ \u00a0\u202f'’](?=\d{3}(?!\d)))*[^\d]{0,8}$/u;
const NO_AMOUNT = /^\+?(?:0\d{0,2}(?: \d{3})+|[1-9]\d\d \d{3} \d{3}|[1-9]\d{0,2}(?: \d{3}){2} (?!000)\d{3}|\d{1,3}(?:\.\d{1,3}){3})$/;
// What a price or a speed is for, such as the end of 1,50 €/kg, $1,200/mo and 1,99 €/100 g.
const PER = /(?<=[\d\p{Sc}\p{L}])\s?(?:\/|per |pro )\s?(?:10{0,3} ?)?\p{L}[\p{L}²³]{0,11}\.?$/iu;
// A unit such as % or kg behind the number, but not DR or CR of a bank.
const UNIT = /(?<=\d)[ \u00a0\u202f]*(?!(?:dr|cr)\b)[%‰°\p{L}µ][\p{L}²³/]{0,5}\.?$/iu;
// A column of amounts that stays text, because of cells such as n/a, $5 or 1,50 €: SUM() reads each cell only up to the
// first character that is no part of a number. Returns { cell, amount }, one that is no number here and one that SUM()
// gets wrong. `marks` is what decimalMarks() gives for the file.
function unreadAmounts(cells, marks) {
  const filled = cells.filter(cell => !isBlank(cell)).map(cell => cell.trim()), amount = cell => cell.replace(PER, '');
  const likely = filled.filter(cell => AMOUNT.test(amount(cell)) && !NO_AMOUNT.test(amount(cell)));
  if (likely.length * 2 <= filled.length) return undefined;
  const read = readAmounts(likely.map(cell => amount(cell).replace(UNIT, '')), { usual: marks && ',' });
  const wrong = likely.find((cell, i) => read[i].value !== undefined && Number(read[i].value) !== (Number.parseFloat(cell) || 0));
  if (wrong === undefined || read.filter(({ problem }) => problem !== 'unreadable').length * 2 <= filled.length) return undefined;
  return { cell: filled.find(cell => readNumber(withoutGroups(withPoint(cell, marks))) === null) ?? wrong, amount: wrong };
}
/** The columns of a table read from text: [{ name, type: 'REAL' | 'INTEGER' | 'TEXT', values, rounded, grouped, unread }]. Empty cells are null. `marks` is what decimalMarks() gives for the file. */
export const textColumns = (headers, rows, marks = '') => headers.map((name, i) => {
  const cells = rows.map(row => row[i]);
  const numbers = numericCells(cells);
  if (numbers) return { name, type: numbers.long ? 'INTEGER' : 'REAL', ...numbers };
  return { name, type: 'TEXT', values: cells.map(cell => cell === undefined || cell === '' ? null : cell), unread: unreadAmounts(cells, marks) };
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
/**
 * The rows of a file separated by semicolons, the header first, with a point in the numbers such as 1,25: the comma is
 * the decimal separator in most such files, see decimalMarks(). Only columns without anything else change. `note` says
 * so when the numbers could also be thousands, and `marks` is what decimalMarks() found. Without any such column, `rows`
 * are the same. `header` is false when the first row holds values.
 */
export function pointedRows(rows, { header = true } = {}) {
  const first = header ? rows.slice(0, 1) : [], body = rows.slice(first.length), marks = decimalMarks(body);
  if (!marks) return { rows };
  const width = body.reduce((most, row) => Math.max(most, row.length), 0), changed = new Set();
  for (let c = 0; c < width; c++) {
    const cells = body.map(row => row[c] ?? '').filter(cell => !isBlank(cell));
    if (cells.some(cell => withPoint(cell, marks) !== cell) && cells.every(cell => readNumber(withPoint(cell.trim(), marks)) !== null)) changed.add(c);
  }
  if (!changed.size) return { rows, marks };
  return {
    rows: [...first, ...body.map(row => row.map((cell, c) => changed.has(c) ? withPoint(cell.trim(), marks) : cell))],
    note: decimalNote(body.flatMap(row => row.filter((_, c) => changed.has(c))), marks),
    marks,
  };
}
/** Reads a CSV, TSV, JSON or JSONL file. Returns { columns, count, notes }. */
export async function readTable(file) {
  const found = decodeText(await bytesOf(file)), notes = [encodingNote(found)].filter(Boolean).map(note => `${file.name}: ${note}`);
  if (/\.(?:jsonl?|ndjson)$/i.test(file.name)) {
    let records;
    try { records = jsonRecords(found.text, { byLine: !/\.json$/i.test(file.name) }); } catch (error) { throw new Error(`${file.name} is not valid JSON. ${error.message}`); }
    const { headers, rows } = recordTable(records);
    if (!headers.length) throw new Error(`"${file.name}" has no records.`);
    const repeated = repeatedNote(found.text);
    if (repeated) notes.push(`${file.name}: ${repeated}`);
    return { columns: valueColumns(columnNames(headers), rows), count: rows.length, notes };
  }
  const { default: Papa } = await import('papaparse');
  const { separator, text } = namedSeparator(found.text);
  const { data, errors, meta } = Papa.parse(evenLineEnds(text), { header: false, skipEmptyLines: 'greedy', delimiter: separator || (/\.tsv$/i.test(file.name) ? '\t' : '') });
  if (!data.length) throw new Error(`"${file.name}" has no header row or records.`);
  const pointed = meta.delimiter === ';' ? pointedRows(data) : { rows: data }, [first, ...rows] = pointed.rows, width = data.reduce((most, row) => Math.max(most, row.length), 0);
  if (pointed.note) notes.push(`${file.name}: ${pointed.note}`);
  const quote = errors.find(error => error.type === 'Quotes');
  if (quote) notes.push(`${file.name}: a quotation mark in row ${quote.row + 1} has no partner, so the rows from there on may be wrong.`);
  const columns = textColumns(columnNames(Array.from({ length: width }, (_, i) => first[i])), rows, pointed.marks);
  const rounded = columns.filter(column => column.rounded).map(column => column.name);
  if (rounded.length) notes.push(`${file.name}: numbers with more than 17 digits were rounded in ${rounded.join(', ')}.`);
  const grouped = columns.filter(column => column.grouped);
  if (grouped.length) notes.push(`${file.name}: commas were read as thousands separators in ${grouped.map(column => column.name).join(', ')}, so ${grouped[0].grouped} is ${withoutGroups(grouped[0].grouped)}.`);
  for (const { name, unread } of columns) if (unread) notes.push(`${file.name}: ${name} is text because of ${unread.cell.replace(/\.$/, '')}. SUM() and other calculations read ${unread.amount} as ${Number.parseFloat(unread.amount) || 0}.`);
  return { columns, count: rows.length, notes };
}
/** The part of a file name that can be typed in a query without quotes, or `fallback`. */
export function tableName(name, fallback) {
  const cleaned = String(name || '').replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1');
  return cleaned && !/^_+$/.test(cleaned) ? cleaned : fallback;
}
