import { text, field, files, number, choice, color, toggle, tool, download, pretty, precision, lines, asHex, fromHex, bytesOf, requireFile } from './schema.js';
import { commasInList, comparableNumbers, decimalMarks, decimalNote, exactNumber, ExactNumber, extent, groupsRead, isBlank, isNested, jsonRecords, mapNumbers, meanNumbers, parseJSON as readJSON, readColumn, readNumber, readNumberList, separatorNote, stringifyJSON, sumNumbers, tidyNumber, withMarks, withoutGroups, withPoint } from '../shared/numbers.js';
import { imageBlob } from '../shared/canvas.js';
import { linePoints, strokeLine } from '../shared/chart-line.js';
import { areaMarks, drawKey, fittingText, fromRight, lookAlikes, shortNames, wrapText, writeText } from '../shared/chart-names.js';
import { withFileText } from '../shared/decode.js';
import { evenLineEnds, namedSeparator } from '../shared/delimited.js';
import { nameCounter, uniqueNames } from '../shared/file-names.js';
import { fileName, isKeyword, words } from '../shared/words.js';
import { emptyObject, objectFrom, packOrder } from '../shared/key-order.js';
import { pieceReader } from '../shared/pieces.js';
import { needFiles, ofEngine, workerProblem } from '../shared/loading.js';
import { sortedIndexes } from '../shared/tables.js';

// These parts load with the first run that uses them, because every page loads this file.
let compareTexts;
const needCompare = async () => { ({ compareTexts } = await import('../shared/compare.js')); };
let commentNote, formatJSONC, formatTOML, formatYAML, joinNotes, jsonToTOMLData, listNames, readINI, readTOML, tomlToData, writeINI, writeYAML;
const needConfigText = async () => { ({ commentNote, formatJSONC, formatTOML, formatYAML, joinNotes, jsonToTOMLData, listNames, readINI, readTOML, tomlToData, writeINI, writeYAML } = await import('../shared/config-text.js')); };
let cborTags, messagePackTime, plainData, readAvro, readBSON;
const needBinaryRecords = async () => { ({ cborTags, messagePackTime, plainData, readAvro, readBSON } = await import('../shared/binary-records.js')); };
let readWorkbook;
const needSheets = async () => { ({ readWorkbook } = await import('../shared/sheets.js')); };

export const tools = {};
const jsonInput = [text('input', 'JSON', '', '{"project":"LocalKit","local":true}'), files('.json,.jsonl', false, 'Open JSON file')];
const csvSample = 'Name,City,Quantity\nAda,Chicago,12\nLin,Oslo,8\nMo,Rome,21';
const csvInput = [text('input', 'Delimited data', '', csvSample), files('.csv,.tsv,.txt', false, 'Open data file')];
// A .jsonl file has one value per line.
const parseJSON = ({ files, input }) => /\.jsonl$/i.test(files?.[0]?.name || '') ? jsonRecords(input, { byLine: true, exact: true }) : readJSON(input, { exact: true });
// Adds a note about keys that an object in the JSON text has more than once. `kept` says what happens to their values.
async function sayRepeated(result, text, kept) {
  return (await import('../shared/repeated-keys.js')).addRepeatedNote(result, text, { kept });
}
const json = (description, run, extra = [], { kept, ...options } = {}) => tool(description, [...jsonInput, ...extra], withFileText(async (values, { signal } = {}) => sayRepeated(await run(parseJSON(values), values, signal), values.input, kept)), options);
const jsonType = value => typeof value === 'bigint' || value instanceof ExactNumber ? 'number' : typeof value;
const jsonOutput = (data, spacing = 2) => {
  const content = stringifyJSON(data, spacing);
  return { text: content, files: [download('data.json', content, 'application/json')] };
};
tools['json-formatter'] = json('Pretty-print JSON with the indentation you prefer.', (data, { indent }) => jsonOutput(data, indent === 'Tab' ? '\t' : Number(indent)), [choice('indent', 'Indentation', ['2', '4', 'Tab'])]);
tools['json-minifier'] = json('Remove unnecessary whitespace from valid JSON.', data => jsonOutput(data, 0));
tools['json-validator'] = json('Check whether the input is valid JSON.', data => ({ stats: { Status: 'Valid JSON', Type: Array.isArray(data) ? 'Array' : data === null ? 'Null' : jsonType(data) } }), [], { kept: 'Most programs read only the last value of each.' });
tools['json-viewer'] = json('Explore JSON as an expandable tree.', data => ({ tree: data, text: pretty(data) }));
tools['json-studio'] = json('Inspect, search, format and download JSON.', async (data, { query, indent }, signal) => {
  const matches = query.trim() ? await jsonPath(data, query, signal) : null;
  const result = matches ? (matches.length === 1 ? matches[0] : matches) : data;
  return { ...jsonOutput(result, Number(indent)), tree: result };
}, [field('query', 'Path (optional)', '', 'text', { placeholder: '$.items[*].name' }), choice('indent', 'Indentation', ['2', '4'])]);
function sortKeys(data) {
  if (Array.isArray(data)) return data.map(sortKeys);
  if (isNested(data)) return Object.fromEntries(Object.keys(data).sort().map(key => [key, sortKeys(data[key])]));
  return data;
}
tools['json-sort-keys'] = json('Sort object keys recursively.', data => jsonOutput(sortKeys(data)));
tools['json-diff'] = tool('Compare two JSON documents while ignoring whitespace and object key order.', [
  text('before', 'Original JSON'), text('after', 'Changed JSON'),
], async ({ before: first, after: second }, { signal } = {}) => {
  function normalized(source, label) {
    try { return pretty(sortKeys(readJSON(source, { exact: true }))).split('\n'); }
    catch (error) { throw new Error(label + ': ' + error.message); }
  }
  const original = normalized(first, 'Original JSON');
  const changed = normalized(second, 'Changed JSON');
  await needCompare();
  // The comma after an entry is there only when another one follows, so it is no change.
  const plain = lines => lines.map(line => line.replace(/,$/, '')).join('\n');
  const { parts, stats, note } = await compareTexts(plain(original), plain(changed), { signal });
  let before = 0, after = 0;
  for (const part of parts) {
    const shown = part.removed ? original.slice(before, before + part.count) : changed.slice(after, after + part.count);
    part.value = shown.join('\n') + (part.value.endsWith('\n') ? '\n' : '');
    if (!part.added) before += part.count;
    if (!part.removed) after += part.count;
  }
  const result = await sayRepeated({ note: '' }, second), found = await sayRepeated({ note: '' }, first);
  const notes = [note, found.note && 'Original JSON: ' + found.note, result.note && 'Changed JSON: ' + result.note].filter(Boolean).join(' ');
  return { diff: parts, stats, ...notes && { note: notes } };
}, { live: true });
function flat(data, prefix = null, output = emptyObject()) {
  if (isNested(data) && Object.keys(data).length) {
    for (const [key, value] of Object.entries(data)) flat(value, prefix === null ? key : prefix + '.' + key, output);
  } else {
    const path = prefix ?? '';
    if (Object.hasOwn(output, path)) throw new Error(`Two values lead to the same key "${path}". Rename one of them, because a key that contains a dot looks like a nested one here.`);
    output[path] = data;
  }
  return output;
}
// Indexes become a list. Any other name next to them keeps them as keys of an object, so that no value is lost.
function withLists(node) {
  if (!(node instanceof Map)) return node;
  const list = !node.object && [...node.keys()].every(key => /^(0|[1-9]\d{0,5})$/.test(key));
  if (!list) return objectFrom([...node].map(([key, value]) => [key, withLists(value)]));
  const output = [];
  for (const [key, value] of node) output[key] = withLists(value);
  return output;
}
// The Map that holds the entries at `key`. A list or object from the input becomes one when more is added to it.
function openPath(container, key, path) {
  const item = container.get(key);
  if (item instanceof Map) return item;
  if (item !== undefined && !isNested(item)) throw new Error(`Conflicting path: ${path}`);
  const node = new Map(Object.entries(item || {}));
  node.object = isNested(item) && !Array.isArray(item);
  container.set(key, node);
  return node;
}
function addPath(container, key, value, path) {
  if (!container.has(key)) { container.set(key, value); return; }
  if (!isNested(value)) throw new Error(`Conflicting path: ${path}`);
  const node = openPath(container, key, path);
  if (!Array.isArray(value)) node.object = true;
  for (const [name, item] of Object.entries(value)) addPath(node, name, item, path);
}
tools['json-flatten'] = json('Flatten nested JSON into one level with dotted keys such as user.name.', data => jsonOutput(flat(data)));
tools['json-unflatten'] = json('Rebuild nested objects and arrays from dotted keys.', data => {
  if (!isNested(data) || Array.isArray(data)) throw new Error('Enter a JSON object with dotted keys.');
  const root = new Map();
  for (const [key, value] of Object.entries(data)) {
    const parts = key.split('.'), last = parts.pop();
    if (last === '__proto__' || parts.includes('__proto__')) throw new Error('Input contains an unsafe property name.');
    let container = root;
    for (const part of parts) container = openPath(container, part, key);
    addPath(container, last, value, key);
  }
  return jsonOutput(objectFrom([...root].map(([key, value]) => [key, withLists(value)])));
});
tools['json-escape'] = tool('Escape quotes, line breaks and backslashes to make text a JSON string.', [text()], ({ input }) => JSON.stringify(input), { live: true });
tools['json-unescape'] = tool('Remove the backslash escapes from a quoted JSON string and show plain text.', [text()], ({ input }) => {
  const output = JSON.parse(input);
  if (typeof output !== 'string') throw new Error('Enter a quoted JSON string.');
  return output;
});
function typedPath(input) {
  const trimmed = input.trim();
  return !trimmed || trimmed.startsWith('$') ? trimmed || '$' : trimmed.startsWith('[') || trimmed.startsWith('.') ? '$' + trimmed : '$.' + trimmed;
}
// Runs a query in a worker, which stops when the user leaves the tool or when it finishes no record for 4 seconds.
// Starting it and handing over a large file does not count.
function pathWorker(request, signal, onProgress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./jsonpath-worker.js', import.meta.url), { type: 'module' });
    let timeout;
    const stop = () => finish(new Error('Stopped.'));
    const wait = limit => { clearTimeout(timeout); timeout = setTimeout(() => finish(new Error('This JSONPath query ran out of time.')), limit); };
    function finish(error, data) {
      clearTimeout(timeout);
      worker.terminate();
      signal?.removeEventListener('abort', stop);
      if (error) reject(error);
      else resolve(data);
    }
    if (signal?.aborted) { stop(); return; }
    signal?.addEventListener('abort', stop);
    worker.onmessage = ({ data }) => {
      if (data.done === undefined) { finish(data.error && new Error(data.error), data); return; }
      wait(4000);
      if (data.done) onProgress?.(data.done);
    };
    worker.onerror = event => finish(workerProblem(event, 'The part that reads JSONPath'));
    worker.postMessage(request);
    wait(60000);
  });
}
async function jsonPath(source, input, signal) {
  const { data, path } = comparableNumbers(source, typedPath(input)), { data: value, orders } = packOrder(data);
  const { paths } = await pathWorker({ value, orders, path }, signal);
  return paths.map(keys => keys.reduce((item, key) => item[key], source));
}
const rootSigns = pieceReader(closed => String.raw`${closed("'(?:[^'\\\\]|\\\\[^])*", "'")}|${closed('"(?:[^"\\\\]|\\\\[^])*', '"')}|\$`);
// The indexes of the records in which the query finds something. $[?@.score > 8] tests the record itself, or each item
// of a record that is a list. All other queries start inside the record.
async function matchingRecords(records, input, signal, onProgress) {
  const { data, path } = comparableNumbers(records, typedPath(input)), packed = packOrder(data);
  const filter = /^\$\s*\[\s*\?/.test(path);
  // The worker puts each record into an object as `record`, so $ inside the filter has to point there.
  const filterPath = filter ? '$' + rootSigns.replace(path.slice(1), token => token === '$' ? '$.record' : token) : '';
  return (await pathWorker({ records: packed.data, orders: packed.orders, path, filterPath }, signal, onProgress)).kept;
}
tools['json-path'] = json('Query JSON with indexes, wildcards, recursive selections and filters.', async (data, { path }, signal) =>
  jsonOutput(await jsonPath(data, path, signal)), [field('path', 'JSONPath', '$')]);
function tsType(value, depth = 0) {
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    const types = [...new Set(value.map(item => tsType(item, depth)))].join(' | ') || 'unknown';
    return `Array<${types}>`;
  }
  if (!isNested(value)) return jsonType(value);
  const pad = '  '.repeat(depth);
  return '{\n' + Object.entries(value).map(([key, val]) => `${pad}  ${/^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key)}: ${tsType(val, depth + 1)};`).join('\n') + `\n${pad}}`;
}
tools['json-to-typescript'] = json('Infer a TypeScript type from an example JSON value.', data => `export type Result = ${tsType(data)};\n`);
tools['json-schema'] = json('Validate a JSON payload against a schema.', async (data, { schema }) => {
  const { Validator } = await import('@cfworker/json-schema');
  const rounded = new Set();
  const plain = value => mapNumbers(value, item => { if (typeof item !== 'number') rounded.add(String(item)); return Number(item); });
  const result = new Validator(plain(readJSON(schema, { exact: true })), '2020-12', false).validate(plain(data)), { note: repeated } = await sayRepeated({ note: '' }, schema);
  return {
    text: result.valid ? 'Valid against schema.' : pretty(result.errors),
    note: [repeated && 'JSON Schema: ' + repeated, rounded.size && `Checked with rounded values, because these numbers have too many digits to compare exactly: ${[...rounded].slice(0, 5).join(', ')}${rounded.size > 5 ? ` and ${rounded.size - 5} more` : ''}.`].filter(Boolean).join(' ') || undefined,
  };
}, [text('schema', 'JSON Schema', '{"type":"object"}')]);

const delimiter = value => ({ Auto: '', Comma: ',', Tab: '\t', Semicolon: ';', Pipe: '|' })[value];
const delimiters = ['Auto', 'Comma', 'Tab', 'Semicolon', 'Pipe'];
const listRows = rows => (rows.length === 1 ? 'Row ' : 'Rows ') + rows.slice(0, 8).join(', ') + (rows.length > 8 ? ` and ${rows.length - 8} more` : '');
const longer = rows => `${listRows(rows)} ${rows.length === 1 ? 'has' : 'have'} more cells than the header.`;
// Lines without any character are skipped. `positions` holds each row's place in the file, counted with those lines,
// as a spreadsheet shows it. Short rows are filled up to the header width unless `pad` is false. `longRows` lists the
// positions of rows with values beyond the last header. `marks` says how numbers are written, see decimalMarks().
async function readTable(input, delimiter = '', pad = true) {
  const { default: Papa } = await import('papaparse');
  if (!input.trim()) throw new Error('Enter delimited data or choose a file.');
  const named = namedSeparator(input.replace(/^\ufeff/, ''));
  input = evenLineEnds(named.text);
  const records = [], errors = [], widths = [], positions = [], longRows = [];
  const format = delimiter || named.separator || Papa.parse(input, { preview: 1, skipEmptyLines: 'greedy' }).meta.delimiter;
  let from = 0, headers, position = 0;
  Papa.parse(input, { delimiter: format, step({ data, errors: problems, meta }) {
    errors.push(...problems);
    position++;
    // Papa reads an empty line and a quoted empty cell as the same row, so look at the text itself.
    const line = data.length > 1 || data[0].trim() ? null : input.slice(from, meta.cursor).replace(/(?<![\r\n])[\r\n]+$/, '');
    from = meta.cursor;
    if (line === '' || line?.trim() === '' && headers?.length !== 1) return;
    if (!headers) { if (data.some(cell => cell.trim())) headers = data; return; }
    widths.push(data.length);
    if (data.slice(headers.length).some(cell => cell.trim())) longRows.push(position);
    if (pad) while (data.length < headers.length) data.push('');
    records.push(data);
    positions.push(position);
  } });
  const serious = errors.filter(error => error.type !== 'Delimiter');
  if (serious.length) throw new Error([...new Set(serious.map(error => error.message))].join(' '));
  return { Papa, headers: headers || [], rows: records, format, marks: format === ';' ? decimalMarks(records) : '', widths, positions, longRows };
}
// `extra` says what happens to rows that are longer than the header: 'refuse' stops, because the tool would lose or
// misplace those cells, 'keep' writes them unchanged, 'ignore' leaves them out of the figures.
function csvTool(description, run, extra = [], { forced, extra: mode = 'keep', pad } = {}) {
  return tool(description, [...csvInput, ...(forced === undefined ? [choice('delimiter', 'Delimiter', delimiters)] : []), ...extra], withFileText(async values => {
    const table = await readTable(values.input, forced ?? delimiter(values.delimiter) ?? '', pad);
    const { longRows, headers } = table;
    if (mode === 'refuse') {
      if (longRows.length) throw new Error(longer(longRows) + ' Put quotes around values that contain the delimiter, or add the missing column name.');
      table.rows = table.rows.map(row => row.length > headers.length ? row.slice(0, headers.length) : row);
    }
    const result = await run(table, values);
    if (longRows.length && mode !== 'refuse' && mode !== 'report') {
      const note = longer(longRows) + (mode === 'keep' ? ' The extra cells were kept.' : ' The extra cells were left out.');
      result.note = result.note ? note + ' ' + result.note : note;
    }
    return result;
  }));
}
function csvResult(table, format = ',', more = {}) {
  // In a table with one column an empty cell needs quotes, or it reads as an empty line.
  const quotes = table.headers.length === 1 ? cell => cell === '' : false;
  const value = table.Papa.unparse([table.headers, ...table.rows], { delimiter: format, newline: '\n', quotes });
  const isTsv = format === '\t';
  return { table, text: value, files: [download(isTsv ? 'data.tsv' : 'data.csv', value, isTsv ? 'text/tab-separated-values' : 'text/csv')], ...more };
}
const uniqueHeaders = headers => new Set(headers).size === headers.length;
function rowObjects({ headers, rows }) {
  if (!uniqueHeaders(headers)) throw new Error('Column names must be unique.');
  return rows.map(row => objectFrom(headers.map((key, i) => [key, row[i] ?? ''])));
}
// A column by its name as typed, or as shown, without the spaces around it.
function columnFinder(headers) {
  const exact = new Map(), trimmed = new Map();
  headers.forEach((header, i) => { if (!exact.has(header)) exact.set(header, i); if (!trimmed.has(header.trim())) trimmed.set(header.trim(), i); });
  return name => exact.get(name) ?? trimmed.get(name.trim()) ?? -1;
}
const columnIndex = (headers, name) => columnFinder(headers)(name);
const filledCells = (rows, index) => rows.map(row => row[index]?.trim()).filter(Boolean);
// The text of a cell without commas between thousands and with a point before the decimals.
const plainCell = (cell, marks) => withoutGroups(withPoint(cell.trim(), marks));
// The numbers of a column that has nothing else, or null. Codes with leading zeros and long IDs count as text here.
function numericColumn(values, marks) {
  const numbers = values.map(value => readNumber(plainCell(value, marks)));
  return numbers.length && !numbers.includes(null) ? numbers : null;
}
// Says how the commas in such columns were read, and why a column that has mostly amounts is text.
function numberNotes({ headers, rows, marks }) {
  const grouped = [], decimal = [], texts = [], hints = [];
  let example;
  headers.forEach((name, index) => {
    const values = filledCells(rows, index), title = isBlank(name) ? `column ${index + 1}` : name;
    if (numericColumn(values, marks)) {
      const cell = values.find(value => withoutGroups(withPoint(value, marks)) !== withPoint(value, marks)), note = decimalNote(values, marks);
      if (cell) { grouped.push(title); example ??= cell; }
      if (note) decimal.push(note.replace('its numbers', `the numbers of ${title}`));
      return;
    }
    const isFormatted = value => readNumber(withPoint(value, marks), { formatted: true }) !== null;
    const isAmount = value => isFormatted(value) || /^[-+\u2212(]?\s?[$€£¥₹]?\s?[-+\u2212]?(?:\d+|\d{1,3}(?:([. \u00a0\u202f])\d{3})(?:\1\d{3})*),\d+\s?[$€£¥₹]?\)?$/.test(value);
    if (values.filter(isAmount).length * 2 <= values.length) return;
    const other = values.filter(value => readNumber(plainCell(value, marks)) === null);
    // Codes such as 00501, phone numbers and long IDs are text for good.
    if (/^\+?\d+$/.test(plainCell(other[0], marks))) return;
    texts.push(`${isBlank(name) ? 'Column ' + (index + 1) : `"${name}"`} counts as text because of ${other[0].length > 40 ? other[0].slice(0, 40) + '…' : other[0].replace(/\.$/, '')}.`);
    hints.push(commaHint(other.filter(value => !isFormatted(value))));
  });
  return [
    grouped.length && `Commas were read as thousands separators in ${grouped.slice(0, 8).join(', ')}${grouped.length > 8 ? ` and ${grouped.length - 8} more` : ''}, so ${example} is ${plainCell(example, marks).replace(/\.$/, '')}.`,
    decimal[0], ...texts.slice(0, 5), texts.length > 5 && `The same is true for ${texts.length - 5} more columns.`, hints.find(Boolean)?.trim(),
  ].filter(Boolean).join(' ') || undefined;
}
function profiles({ headers, rows, marks }) {
  return headers.map((key, index) => {
    const values = filledCells(rows, index), numbers = numericColumn(values, marks);
    const [min, max] = numbers ? extent(numbers) : ['', ''];
    return [key, numbers ? 'Number' : 'Text', rows.length - values.length, new Set(values).size, min, max, numbers ? tidyNumber(meanNumbers(numbers)) : ''];
  });
}
const columnNumbers = ({ rows, marks }, index, options) => readColumn(rows.map(row => row[index]), { ...options, marks });
const commaHint = cells => cells.some(cell => /^(?=[^\p{L}]*,\d)[^\p{L}]*$/u.test(cell)) ? ' Write decimals with a point, and thousands without a comma.' : '';
function filterData(table, { filter, sort, reverse, unique, trim }) {
  const headers = trim ? table.headers.map(header => header.trim()) : table.headers;
  const rows = trim ? table.rows.map(row => row.map(value => value.trim())) : [...table.rows];
  let filtered = filter ? rows.filter(row => row.some(value => value.toLowerCase().includes(filter.toLowerCase()))) : rows;
  if (unique) filtered = [...new Map(filtered.map(row => [JSON.stringify(row), row])).values()];
  if (sort) {
    const index = columnIndex(headers, sort);
    if (index < 0) throw new Error('The sort column does not exist.');
    filtered = sortedIndexes(filtered.map(row => row[index]), { descending: reverse, marks: table.marks }).map(i => filtered[i]);
  }
  return { ...table, headers, rows: filtered };
}
const filterFields = [field('filter', 'Search cells'), field('sort', 'Sort column name'), toggle('reverse', 'Sort descending'), toggle('trim', 'Trim cells'), toggle('unique', 'Remove identical rows')];
tools['csv-studio'] = csvTool('Open a CSV file as a table, search, sort and clean it, then export it as CSV or JSON.', (table, options) => {
  const next = filterData(table, options);
  const result = csvResult(next, table.format, { stats: { Rows: next.rows.length, Columns: table.headers.length } });
  const problem = !uniqueHeaders(next.headers) ? 'two columns have the same name' : table.longRows.length ? 'JSON has no name for cells beyond the header' : '';
  if (problem) result.note = `data.json was left out, because ${problem}.`;
  else result.files.push(download('data.json', pretty(rowObjects(next)), 'application/json'));
  return result;
}, filterFields);
tools['csv-cleaner'] = csvTool('Trim cells, remove duplicate rows and filter a table.', (table, options) => csvResult(filterData(table, options), table.format), filterFields.map(item => ({ ...item, value: ['trim', 'unique'].includes(item.id) ? true : item.value })));
tools['csv-sort-filter'] = { ...tools['csv-studio'], description: 'Sort a CSV table by a column, keep only the rows that contain a word, and export the result.' };
tools['csv-formatter'] = csvTool('Normalize quoting and line endings in delimited data.', table => csvResult(table, table.format));
tools['csv-validator'] = csvTool('Check row widths and duplicate column names.', ({ headers, rows, widths, positions }) => ({
  stats: { Rows: rows.length, Columns: headers.length, 'Duplicate headers': headers.length - new Set(headers).size },
  table: { headers: ['Row', 'Expected cells', 'Actual cells'], rows: rows.flatMap((row, i) => widths[i] === headers.length ? [] : [[positions[i], headers.length, widths[i]]]) },
}), [], { extra: 'report' });
tools['csv-analyzer'] = csvTool('Profile each column with types, missing values and numeric summaries.', table => ({ table: { headers: ['Column', 'Type', 'Missing', 'Unique', 'Minimum', 'Maximum', 'Mean'], rows: profiles(table) }, note: numberNotes(table) }), [], { extra: 'ignore' });
tools['csv-missing'] = csvTool('Count missing values per column.', table => ({ table: { headers: ['Column', 'Missing', 'Percentage'], rows: table.headers.map((key, index) => {
  const missing = table.rows.length - filledCells(table.rows, index).length;
  return [key, missing, `${precision(100 * missing / (table.rows.length || 1))}%`];
}) } }), [], { extra: 'ignore' });
tools['csv-duplicates'] = csvTool('Find repeated rows and download a deduplicated copy.', table => {
  const unique = filterData(table, { unique: true });
  return csvResult(unique, table.format, { stats: { 'Duplicate rows': table.rows.length - unique.rows.length, 'Unique rows': unique.rows.length } });
});
tools['csv-split-column'] = csvTool('Split one CSV column into several at a separator, such as full names into first and last names.', (table, { column, separator }) => {
  const index = columnIndex(table.headers, column);
  if (index < 0 || !separator) throw new Error('Enter an existing column and a separator.');
  const parts = table.rows.map(row => (row[index] || '').split(separator)), used = new Set(table.headers.filter((_, i) => i !== index)), added = [], freeName = nameCounter();
  const count = parts.reduce((max, value) => Math.max(max, value.length), 1);
  for (let i = 1; i <= count; i++) { added.push(freeName(`${column}_${i}`, name => used.has(name))); used.add(added.at(-1)); }
  const headers = [...table.headers.slice(0, index), ...added, ...table.headers.slice(index + 1)];
  const rows = table.rows.map((row, i) => [...row.slice(0, index), ...Array.from({ length: count }, (_, j) => parts[i][j] || ''), ...row.slice(index + 1)]);
  const renamed = added.filter((name, i) => name !== `${column}_${i + 1}`);
  return csvResult({ ...table, headers, rows }, table.format, { note: renamed.length ? `The table has columns with these names already, so the new ones are called ${renamed.join(', ')}.` : undefined });
}, [field('column', 'Column name'), field('separator', 'Split on', ' ')], { extra: 'refuse' });
tools['csv-merge-columns'] = csvTool('Join selected columns into a new column.', (table, { columns, separator, title }) => {
  const find = columnFinder(table.headers), indexes = columns.split(',').map(name => find(name.trim()));
  if (!title || indexes.some(index => index < 0)) throw new Error('Enter existing column names and a name for the result.');
  const name = nameCounter()(title, name => table.headers.includes(name));
  return csvResult({ ...table, headers: [...table.headers, name], rows: table.rows.map(row => [...row, indexes.map(index => row[index] ?? '').join(separator)]) }, table.format, { note: name === title ? undefined : `The table has a column "${title}" already, so the new one is called ${name}.` });
}, [field('columns', 'Column names, separated by commas'), field('separator', 'Join with', ' '), field('title', 'New column name', 'Combined')], { extra: 'refuse' });
tools['csv-to-json'] = csvTool('Convert CSV records to a JSON array.', table => jsonOutput(rowObjects(table)), [], { extra: 'refuse' });
tools['json-to-csv'] = json('Convert an array of JSON objects into a CSV table.', async values => {
  const { default: Papa } = await import('papaparse');
  const table = objectTable(values);
  return csvResult({ ...textTable(table), Papa });
});
function objectTable(values) {
  if (!Array.isArray(values) || values.some(value => !value || typeof value !== 'object' || Array.isArray(value))) throw new Error('Enter a JSON array of objects.');
  const headers = [...new Set(values.flatMap(Object.keys))];
  const rows = values.map(object => headers.map(key => !Object.hasOwn(object, key) ? null : isNested(object[key]) ? stringifyJSON(object[key]) : object[key]));
  return { headers, rows };
}
// CSV has no null, so it becomes an empty cell.
const textTable = ({ headers, rows }) => ({ headers, rows: rows.map(row => row.map(cell => cell ?? '')) });
tools['tsv-to-csv'] = csvTool('Convert tab-separated text to CSV.', table => csvResult(table), [], { forced: '\t' });
tools['csv-to-tsv'] = csvTool('Convert CSV to tab-separated text.', table => csvResult(table, '\t'), [], { forced: ',' });
tools['csv-delimiter-converter'] = csvTool('Change the delimiter without altering cell values.', (table, values) => csvResult(table, delimiter(values.target)), [choice('target', 'Output delimiter', delimiters.slice(1))]);
const pictureFile = async (canvas, name) => download(name, await imageBlob(canvas), 'image/png');
async function chartResult(chart, notes) {
  // Outside a page, as in the unit tests, there is nothing to draw on.
  const picture = typeof document === 'undefined' ? null : await (await import('../shared/result-chart.js')).chartPicture(chart);
  return { chart, files: picture ? [download('chart.png', picture, 'image/png')] : [], note: notes.join(' ') || undefined };
}
tools['csv-chart'] = csvTool('Draw a CSV column as a bar, line, scatter or pie chart, or as a histogram.', async (table, { column, label, mode }) => {
  const index = column ? columnIndex(table.headers, column) : table.headers.findIndex((_, i) => columnNumbers(table, i).some(value => value !== null));
  if (index < 0) throw new Error(column ? `Column "${column}" is not in the headers (${table.headers.join(', ')}).` : 'The table has no numeric column.');
  const labelIndex = label ? columnIndex(table.headers, label) : 0;
  if (labelIndex < 0) throw new Error(`Label column "${label}" is not in the headers (${table.headers.join(', ')}).`);
  const points = [], numbers = columnNumbers(table, index);
  table.rows.forEach((row, i) => { if (numbers[i] !== null) points.push([row[labelIndex] || String(i + 1), numbers[i]]); });
  const hint = commaHint(table.rows.map(row => row[index]).filter((_, i) => numbers[i] === null));
  if (!points.length) throw new Error('The selected column has no numbers.' + hint);
  const notes = [decimalNote(table.rows.map(row => row[index]), table.marks)].filter(Boolean);
  const skipped = table.rows.length - points.length;
  if (skipped) notes.push(`${skipped} of ${table.rows.length} rows have no number in this column and were left out.${hint}`);
  if (mode === 'Histogram') {
    const range = extent(points.map(([, value]) => value));
    const width = (range[1] - range[0]) / 10 || 1;
    const bins = Array.from({ length: 10 }, (_, i) => [String(precision(range[0] + i * width)), 0]);
    for (const [, value] of points) bins[Math.min(9, Math.floor((value - range[0]) / width))][1]++;
    return chartResult({ mode: 'Bar', points: bins, label: table.headers[index] }, notes);
  }
  if (mode === 'Pie') {
    const hidden = points.filter(([, value]) => value <= 0).length;
    if (hidden) notes.push(`${hidden} ${hidden === 1 ? 'value' : 'values'} of zero or less cannot be shown in a pie.`);
    if (points.length > 12) notes.push(`The pie shows all ${points.length} rows, the legend only the first 12.${points.length <= 100 ? ' The others are listed under it.' : ''}`);
  }
  return chartResult({ mode, points, label: table.headers[index] }, notes);
}, [field('column', 'Numeric column (optional)'), field('label', 'Label column (optional)'), choice('mode', 'Chart type', ['Bar', 'Line', 'Scatter', 'Histogram', 'Pie'])], { extra: 'ignore' });

const sqlFields = [field('table', 'Table name', 'records')];
function sqlIdentifier(key) { return '"' + String(key).replaceAll('"', '""') + '"'; }
function tableIdentifier(name) {
  if (isBlank(name)) throw new Error('Enter a table name.');
  return sqlIdentifier(name);
}
function sqlLiteral(value) {
  if (value == null) return 'NULL';
  if (typeof value === 'number' || typeof value === 'bigint' || value instanceof ExactNumber) return String(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return "'" + String(value).replaceAll("'", "''") + "'";
}
function toSQL({ headers, rows }, { table }) {
  if (!headers.length || !rows.length) throw new Error('Add at least one record.');
  if (!uniqueHeaders(headers)) throw new Error('Column names must be unique.');
  const unnamed = headers.findIndex(isBlank);
  if (unnamed >= 0) throw new Error(`Column ${unnamed + 1} has no name. A database needs one for each column.`);
  const output = `INSERT INTO ${tableIdentifier(table)} (${headers.map(sqlIdentifier).join(', ')}) VALUES\n${rows.map(row => '  (' + headers.map((_, i) => sqlLiteral(row[i])).join(', ') + ')').join(',\n')};`;
  return { text: output, files: [download('insert.sql', output, 'text/plain')] };
}
// Numbers are written as csv-to-ddl reads them, 1250.50 and not 1,250.50, and an empty cell among them is NULL. They keep
// their quotation marks, which fit columns of every type: 1 without them is no value for a BOOLEAN column of PostgreSQL.
tools['csv-to-sql'] = csvTool('Turn CSV records into SQL INSERT statements to import them into a database table.', (table, values) => {
  const { headers, rows, marks } = table, numeric = headers.map((_, index) => numericColumn(filledCells(rows, index), marks) !== null);
  const written = rows.map(row => row.map((cell, i) => !numeric[i] ? cell : isBlank(cell) ? null : plainCell(cell, marks)));
  return { ...toSQL({ headers, rows: written }, values), note: numberNotes(table) };
}, sqlFields, { extra: 'refuse', pad: false });
tools['json-to-sql'] = json('Turn a list of JSON objects into SQL INSERT statements for a database table.', (data, values) => toSQL(objectTable(data), values), sqlFields);
tools['sql-insert-generator'] = { ...tools['csv-to-sql'], description: 'Write INSERT INTO statements for a table you name, one row for each CSV record.' };
// The values of a line, separated by commas, as [{ value, quoted }]. One in quotation marks, "Washington, D.C." or
// 'O''Reilly, Tim', may have commas in it. `open` says that the text goes on right behind the comma, as in 1,250.
function commaValues(line) {
  const values = [], part = /[ \t]*(?:"([^"]*(?:""[^"]*)*)"|'([^']*(?:''[^']*)*)')[ \t]*(?:,|$)|([^,]*)(?:,|$)/y;
  for (let from = 0; from <= line.length; from = part.lastIndex) {
    part.lastIndex = from;
    const [all, double, single, plain] = part.exec(line);
    if (plain === undefined) values.push({ value: double?.replaceAll('""', '"') ?? single.replaceAll("''", "'"), quoted: true });
    else if (plain.trim()) values.push({ value: plain.trim(), quoted: false, open: /\S,$/.test(all) && /[^\s,]/.test(line[part.lastIndex] ?? '') });
    if (!all.endsWith(',')) break;
  }
  return values;
}
const BY_LINES = 'Line breaks', BY_COMMAS = 'Commas and line breaks';
const isDecimal = text => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text), isNumeric = text => isDecimal(text) || /^0(?:x[\da-f]+|o[0-7]+|b[01]+)$/i.test(text);
// The same list with numbers in it. With 'Auto', commasInList() tells whether commas without a space behind them stand
// between thousands.
function numericInClause(rows, separator) {
  const read = rows.map(commaValues), split = read.flat(), auto = separator === 'Auto';
  const byLine = rows.map((row, i) => read[i].length === 1 ? read[i][0] : { value: row.replace(/,$/, '').trimEnd() }).filter(({ value }) => value);
  const entries = read.flatMap((found, i) => {
    const list = [];
    for (const { value, quoted, open } of found) {
      const last = list.at(-1);
      if (last?.open && !quoted) Object.assign(last, { value: `${last.value},${value}`, open }); else list.push({ value, quoted, open });
    }
    return list.map((entry, at) => ({ ...entry, comma: at < list.length - 1 || rows[i].endsWith(',') ? ',' : '' }));
  });
  const { grouped, example } = auto ? commasInList(entries.filter(({ quoted }) => !quoted).map(({ value, comma }) => value + comma)) : {};
  const usable = list => list.every(({ value }) => isNumeric(withoutGroups(value)));
  const values = separator === BY_LINES ? byLine : grouped && usable(entries) ? entries : split;
  if (!values.length) throw new Error('Enter at least one value.');
  if (!usable(values)) throw new Error('Enter only numeric values in numeric mode.');
  const joined = values.filter(({ value }) => withoutGroups(value) !== value), shown = joined.find(({ quoted }) => !quoted) ?? joined[0];
  return {
    text: 'IN (' + values.map(({ value }) => withoutGroups(value)).map(value => sqlLiteral(isDecimal(value) ? exactNumber(value) : BigInt(value))).join(', ') + ')',
    note: values === split && example ? separatorNote(example, usable(byLine) ? `Choose "${BY_LINES}" or leave them out if they stand between thousands.` : undefined)
      : shown && `Commas were read as thousands separators: ${groupsRead(shown.value)}${auto && !shown.quoted ? ` Choose "${BY_COMMAS}" if they separate values.` : ''}`,
  };
}
tools['sql-in-clause'] = tool('Quote a list of values for a SQL IN expression. A value in quotation marks may have commas in it.', [text(), choice('separator', 'Values are separated by', ['Auto', BY_LINES, BY_COMMAS]), toggle('numeric', 'Treat values as numbers')], ({ input, separator = 'Auto', numeric }) => {
  const rows = lines(input).map(row => row.trim()).filter(Boolean), auto = separator === 'Auto';
  if (numeric) return numericInClause(rows, separator);
  const read = rows.map(commaValues), isMixed = found => found.length > 1 && found.some(({ quoted }) => quoted);
  // With commas at the ends of the lines it is one list of values that goes over several lines. Quotation marks around a part of a line say
  // as well that the commas separate values.
  const oneList = separator === BY_COMMAS || auto && (rows.length < 2 || rows.slice(0, -1).every(row => row.endsWith(',')) || read.some(isMixed));
  let split = false, joined;
  const values = rows.flatMap((row, i) => {
    const found = read[i];
    if (oneList || auto && found.every(({ quoted }) => quoted)) {
      split ||= rows.length > 1 && found.length > 1 && !found.every(({ quoted }) => quoted);
      return found.map(({ value }) => value);
    }
    if (found.length === 1) return found[0].value;
    const value = row.replace(/,$/, '').trimEnd();
    joined ??= value;
    return value || [];
  });
  if (!values.length) throw new Error('Enter at least one value.');
  return {
    text: 'IN (' + values.map(sqlLiteral).join(', ') + ')',
    note: joined ? `Each line is one value, so ${joined.length > 60 ? joined.slice(0, 60) + '…' : joined} stays together.${auto ? ` Choose "${BY_COMMAS}" if the commas separate values.` : ''}`
      : split && auto ? 'The values were separated at commas and line breaks. Put quotation marks around a value that has a comma in it.' : undefined,
  };
});
export const mockNames = ['Ada Brooks', 'Lin Chen', 'Mo Patel', 'Avery Reed', 'Maya Khan', 'Jules Rivera', 'Noah Ellis', 'Sana Park', 'Remy Singh', 'Rafa Silva'];
function mockRecords(count, fields) {
  const columns = fields.split(',').map(key => key.trim()).filter(Boolean);
  if (!columns.length) throw new Error('Enter column names.');
  return Array.from({ length: count }, (_, i) => {
    const name = mockNames[i % mockNames.length];
    const generators = { id: i + 1, name, email: name.toLowerCase().replaceAll(' ', '.') + (i + 1) + '@example.test', active: i % 3 !== 0, number: i * 7 % 101, date: new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10) };
    return objectFrom(columns.map(key => [key, Object.hasOwn(generators, key.toLowerCase()) ? generators[key.toLowerCase()] : `${key} ${i + 1}`]));
  });
}
for (const [id, about] of Object.entries({
  'mock-data-generator': 'Generate fake sample records with names, emails and dates, as JSON or CSV.',
  'mock-json': 'Generate a JSON list of fake sample objects with the columns you name.',
  'mock-csv': 'Generate a CSV file of fake sample rows with the columns you name.',
})) {
  tools[id] = tool(about, [field('columns', 'Columns', 'id,name,email,active'), number('count', 'Records', 10, { min: 1, max: 10000 }), choice('format', 'Output format', ['JSON', 'CSV'], id === 'mock-csv' ? 'CSV' : 'JSON')], async ({ count, columns, format }) => {
    const values = mockRecords(count, columns);
    if (format === 'JSON') return jsonOutput(values);
    const { default: Papa } = await import('papaparse');
    return csvResult({ ...textTable(objectTable(values)), Papa });
  });
}

// Values may be Numbers and, for whole numbers above 2^53, BigInts.
export function statistics(values) {
  const sorted = [...values].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const sum = sumNumbers(sorted), mean = meanNumbers(sorted), count = sorted.length;
  const long = sorted.some(value => typeof value === 'bigint') && sorted.every(value => typeof value === 'bigint' || Number.isSafeInteger(value));
  const apart = long ? (a, b) => Number(BigInt(a) - BigInt(b)) : (a, b) => Number(a) - Number(b);
  // The mean is rounded, which shows in the squares of large values that lie close together. The last term corrects that.
  const centre = long && typeof mean === 'number' ? Math.round(mean) : mean;
  const distances = sorted.map(value => apart(value, centre));
  const squares = Number(sumNumbers(distances.map(distance => distance ** 2)));
  const squared = Number.isFinite(squares) ? Math.max(0, squares - Number(sumNumbers(distances)) ** 2 / count) : squares;
  const percentile = percent => {
    const index = (count - 1) * percent / 100, lower = Math.floor(index), low = sorted[lower];
    if (index === lower) return low;
    const next = sorted[lower + 1], part = index - lower, value = Number(low) + part * apart(next, low);
    if (!long || Math.abs(value) <= Number.MAX_SAFE_INTEGER) return value;
    return BigInt(low) + ((BigInt(next) - BigInt(low)) * BigInt(Math.round(part * 1e9)) + 500000000n) / 1000000000n;
  };
  return { sum, mean, squared, sorted, percentile };
}
for (const [id, about] of Object.entries({
  'statistics-calculator': 'Compute count, sum, mean, median, minimum, maximum and standard deviation of a list of numbers.',
  'standard-deviation': 'Compute the population and the sample standard deviation of a list of numbers.',
  'percentile-calculator': 'Find the value at a chosen percentile, such as the 90th, in a list of numbers.',
})) {
  tools[id] = tool(about, [text('input', 'Numbers', '', '8, 12, 21, 24, 40'), ...(id === 'percentile-calculator' ? [number('percent', 'Percentile', 90, { min: 0, max: 100, step: 'any' })] : [])], ({ input, percent }) => {
    const { numbers: list, note } = readNumberList(input, { long: true });
    const { sum, mean, squared, sorted, percentile } = statistics(list);
    const stats = id === 'percentile-calculator' ? { Percentile: percent, Value: percentile(percent) } : {
      Count: list.length, Sum: sum, Mean: mean, Median: percentile(50), Minimum: sorted[0], Maximum: sorted.at(-1),
      'Population SD': Math.sqrt(squared / list.length), 'Sample SD': list.length > 1 ? Math.sqrt(squared / (list.length - 1)) : '—',
    };
    return { stats: Object.fromEntries(Object.entries(stats).map(([key, value]) => [key, tidyNumber(value)])), note };
  });
}

tools['csv-pivot'] = csvTool('Pivot a table: group rows by one column and aggregate another.', async (table, { group, pivot, value, aggregate }) => {
  await needConfigText();
  const groupIndex = columnIndex(table.headers, group), valueIndex = columnIndex(table.headers, value);
  if (groupIndex < 0) throw new Error(`Group column "${group}" is not in the headers (${table.headers.join(', ')}).`);
  if (valueIndex < 0) throw new Error(`Value column "${value}" is not in the headers (${table.headers.join(', ')}).`);
  const pivotIndex = pivot.trim() ? columnIndex(table.headers, pivot) : -1;
  if (pivot.trim() && pivotIndex < 0) throw new Error(`Pivot column "${pivot}" is not in the headers.`);
  const cellNumbers = aggregate === 'Count' ? [] : columnNumbers(table, valueIndex, { long: true });
  const combine = cells => {
    if (aggregate === 'Count') return cells.length;
    const numbers = cells.filter(number => number !== null);
    if (aggregate === 'Sum') return tidyNumber(sumNumbers(numbers));
    if (!numbers.length) return '';
    if (aggregate === 'Average') return tidyNumber(meanNumbers(numbers));
    return extent(numbers)[aggregate === 'Min' ? 0 : 1];
  };
  const groups = new Map();
  const pivotKeys = new Set();
  for (const [i, row] of table.rows.entries()) {
    const key = row[groupIndex] ?? '';
    if (!groups.has(key)) groups.set(key, new Map());
    const bucket = groups.get(key);
    if (pivotIndex >= 0) {
      const pKey = row[pivotIndex] ?? '';
      pivotKeys.add(pKey);
      if (!bucket.has(pKey)) bucket.set(pKey, []);
      bucket.get(pKey).push(cellNumbers[i]);
    } else {
      if (!bucket.has('')) bucket.set('', []);
      bucket.get('').push(cellNumbers[i]);
    }
  }
  const pivotValues = [...pivotKeys];
  const marked = found => table.marks ? withMarks(String(found), table.marks) : found; // as the file writes its numbers
  const headers = [table.headers[groupIndex], ...(pivotIndex >= 0 ? pivotValues : [aggregate + ' of ' + value])];
  const rows = [...groups.entries()].map(([key, bucket]) => [key, ...headers.slice(1).map((_, i) => {
    const cells = bucket.get(pivotIndex >= 0 ? pivotValues[i] : '') || [];
    const found = cells.length ? combine(cells) : '';
    return typeof found === 'number' ? marked(found) : found;
  })]);
  const unreadCells = table.rows.map(row => row[valueIndex]).filter((cell, i) => cellNumbers[i] === null && !isBlank(cell)), unread = unreadCells.length;
  return csvResult({ Papa: table.Papa, headers, rows, marks: table.marks }, table.format, { stats: { Groups: rows.length, 'Pivot values': pivotValues.length || 1 }, note: joinNotes(aggregate !== 'Count' && decimalNote(table.rows.map(row => row[valueIndex] ?? ''), table.marks), unread && `${unread} ${unread === 1 ? 'cell' : 'cells'} in "${value}" could not be read as a number and ${unread === 1 ? 'was' : 'were'} left out.${commaHint(unreadCells)}`) });
}, [field('group', 'Group column', 'Name'), field('pivot', 'Pivot column (optional)'), field('value', 'Value column', 'Score'), choice('aggregate', 'Aggregate', ['Sum', 'Count', 'Average', 'Min', 'Max'])], { extra: 'ignore' });

tools['csv-transpose'] = csvTool('Swap the rows and the columns of a CSV table.', table => {
  const [headers = [], ...rows] = table.headers.map((header, column) => [header, ...table.rows.map(row => row[column] ?? '')]);
  return csvResult({ Papa: table.Papa, headers, rows, marks: table.marks }, table.format, { stats: { 'New rows': rows.length, 'New columns': table.rows.length + 1 } });
}, [], { extra: 'refuse' });
tools['csv-unpivot'] = csvTool('Unpivot value columns into variable and value pairs (melt).', (table, { keep }) => {
  const keepNames = keep.split(',').map(value => value.trim()).filter(Boolean);
  const find = columnFinder(table.headers), kept = new Map(keepNames.map(name => {
    const index = find(name);
    if (index < 0) throw new Error(`Keep column "${name}" is not in the headers.`);
    return [index, name];
  }));
  const keepIndexes = [...kept.keys()], ids = [...kept.values()], added = ['variable', 'value'].map(name => nameCounter()(name, name => ids.includes(name)));
  const valueIndexes = table.headers.map((_, index) => index).filter(index => !kept.has(index));
  if (!valueIndexes.length) throw new Error('Add at least one value column to unpivot.');
  const rows = table.rows.flatMap(row => valueIndexes.map(index => [...keepIndexes.map(keepIndex => row[keepIndex] ?? ''), table.headers[index], row[index] ?? '']));
  return csvResult({ Papa: table.Papa, headers: [...ids, ...added], rows, marks: table.marks }, table.format, {
    stats: { 'Output rows': rows.length },
    note: added.join() === 'variable,value' ? undefined : `The kept columns use these names already, so the new ones are called ${added.join(' and ')}.`,
  });
}, [field('keep', 'Keep ID columns (comma-separated)', 'Name')], { extra: 'refuse' });

tools['csv-join'] = tool('Join two CSV tables on a shared key column.', [
  text('first', 'First table (CSV)', csvSample), text('second', 'Second table (CSV)', 'Name,City\nAda,Paris\nMo,Rome\nZed,Oslo'), field('key', 'Join key column', 'Name'), choice('how', 'Join type', ['Left', 'Inner', 'Right', 'Full']),
], async ({ first, second, key, how }) => {
  if (!first.trim() || !second.trim()) throw new Error('Both tables need a header row and at least one data row.');
  const [left, right] = await Promise.all([readTable(first), readTable(second)]);
  if (!left.rows.length || !right.rows.length) throw new Error('Both tables need a header row and at least one data row.');
  for (const [table, name] of [[left, 'First table'], [right, 'Second table']]) {
    const [row] = table.widths.flatMap((width, i) => width === table.headers.length ? [] : [i]);
    if (row !== undefined) throw new Error(`${name}: row ${table.positions[row]} has ${table.widths[row]} cells, but the header has ${table.headers.length}.`);
  }
  const leftKey = columnIndex(left.headers, key), rightKey = columnIndex(right.headers, key);
  if (leftKey < 0 || rightKey < 0) throw new Error(`Key column "${key}" must exist in both tables.`);
  // A number leads to no name that the second table has further on.
  const headers = [...left.headers], taken = new Set(headers), others = new Set(right.headers), freeName = nameCounter();
  for (const [i, name] of right.headers.entries()) if (i !== rightKey) {
    headers.push(freeName(name, free => taken.has(free) || free !== name && others.has(free)));
    taken.add(headers.at(-1));
  }
  const otherCells = row => row.filter((_, i) => i !== rightKey);
  const matches = new Map();
  for (const row of right.rows) {
    if (!row[rightKey]) continue;
    if (!matches.has(row[rightKey])) matches.set(row[rightKey], []);
    matches.get(row[rightKey]).push(row);
  }
  const used = new Set(), rows = [];
  for (const row of left.rows) {
    const found = matches.get(row[leftKey]) || [];
    for (const match of found) { used.add(match); rows.push([...row, ...otherCells(match)]); }
    if (!found.length && (how === 'Left' || how === 'Full')) rows.push([...row, ...right.headers.slice(1).map(() => '')]);
  }
  if (how === 'Right' || how === 'Full') {
    for (const row of right.rows) if (!used.has(row)) rows.push([...left.headers.map((_, i) => i === leftKey ? row[rightKey] : ''), ...otherCells(row)]);
  }
  const { text: csv, table } = csvResult({ Papa: left.Papa, headers, rows });
  return { stats: { 'Output rows': rows.length, How: how }, table: { headers, rows: table.rows }, text: csv, files: [download('joined.csv', csv, 'text/csv')] };
});
tools['csv-to-ddl'] = csvTool('Generate a CREATE TABLE statement with inferred column types.', (table, { tableName, sampleRows }) => {
  if (!table.headers.length) throw new Error('The table has no header row.');
  const target = tableIdentifier(tableName);
  const numeric = table.headers.map((_, index) => numericColumn(filledCells(table.rows, index), table.marks) !== null);
  // Databases compare column names without regard to case.
  const wanted = table.headers.map((header, i) => isBlank(header) ? `column_${i + 1}` : header);
  const lower = wanted.map(name => name.toLowerCase()), used = new Set(), others = new Set(lower), freeName = nameCounter();
  const names = wanted.map((name, i) => {
    const free = freeName(lower[i], other => used.has(other) || other !== lower[i] && others.has(other));
    used.add(free);
    return name + free.slice(lower[i].length);
  });
  const renamed = names.filter((name, i) => name !== table.headers[i]);
  const columns = names.map((name, i) => `  ${sqlIdentifier(name)} ${numeric[i] ? 'DOUBLE PRECISION' : 'TEXT'}`).join(',\n');
  const literal = (cell, i) => !numeric[i] ? sqlLiteral(cell) : isBlank(cell) ? 'NULL' : plainCell(cell, table.marks).replace(/^\+/, '').replace(/\.(?=e|$)/i, '');
  const samples = table.rows.slice(0, Math.max(0, Number(sampleRows))).map(row => `INSERT INTO ${target} VALUES (${row.map(literal).join(', ')});`).join('\n');
  const ddl = `CREATE TABLE ${target} (\n${columns}\n);\n${samples ? '\n' + samples + '\n' : ''}`;
  return { text: ddl, files: [download('schema.sql', ddl, 'text/plain')], stats: { Columns: table.headers.length }, note: [renamed.length && `Empty or repeated column names were changed to ${renamed.join(', ')}.`, numberNotes(table)].filter(Boolean).join(' ') || undefined };
}, [field('tableName', 'Table name', 'data'), number('sampleRows', 'Sample INSERT rows', 3, { min: 0, max: 100 })], { extra: 'refuse' });
tools['outlier-detector'] = csvTool('Flag outlier rows in a numeric column by IQR or z-score.', async (table, { column, method }) => {
  await needConfigText();
  const index = columnIndex(table.headers, column);
  if (index < 0) throw new Error(`Column "${column}" is not in the headers (${table.headers.join(', ')}).`);
  const cells = columnNumbers(table, index);
  const values = cells.filter(value => value !== null);
  const hint = commaHint(table.rows.map(row => row[index]).filter((_, i) => cells[i] === null));
  if (values.length < 4) throw new Error('The column needs at least four numeric values.' + hint);
  const { mean, squared, percentile } = statistics(values);
  const sd = Math.sqrt(squared / values.length);
  const q1 = percentile(25), q3 = percentile(75), iqr = q3 - q1;
  const flagged = [];
  cells.forEach((value, rowIndex) => {
    if (value === null) return;
    const isOutlier = method === 'IQR' ? value < q1 - 1.5 * iqr || value > q3 + 1.5 * iqr : sd > 0 && Math.abs(value - mean) / sd > 3;
    if (isOutlier) flagged.push({ rowIndex, value, score: method === 'IQR' ? iqr ? precision(Math.abs(value - (q1 + q3) / 2) / iqr) : '—' : precision(Math.abs(value - mean) / sd) });
  });
  const flaggedIndexes = new Set(flagged.map(item => item.rowIndex));
  const csv = rows => csvResult({ ...table, rows }, table.format).text;
  const skipped = cells.length - values.length;
  const notes = method === 'IQR' && !iqr && flagged.length ? ['The middle half of the values is all the same, so the interquartile range (IQR) is 0. Every other value counts as an outlier, and its distance cannot be given in IQRs.'] : [];
  return {
    notes, stats: { Rows: table.rows.length, Outliers: flagged.length, Method: method },
    table: { headers: ['Row', 'Value', method === 'IQR' ? 'IQR distance' : 'Z-score'], rows: flagged.map(item => [table.positions[item.rowIndex], item.value, item.score]) },
    note: joinNotes(decimalNote(table.rows.map(row => row[index] ?? ''), table.marks), skipped && `${skipped} ${skipped === 1 ? 'row has' : 'rows have'} no number in this column. ${skipped === 1 ? 'It was' : 'They were'} not checked and ${skipped === 1 ? 'stays' : 'stay'} in clean.csv.${hint}`),
    files: [download('clean.csv', csv(table.rows.filter((_, i) => !flaggedIndexes.has(i))), 'text/csv'), download('outliers.csv', csv(flagged.map(item => table.rows[item.rowIndex])), 'text/csv')],
  };
}, [field('column', 'Numeric column', 'Score'), choice('method', 'Method', ['IQR', 'Z-score (3σ)'])], { extra: 'keep' });

tools['ndjson-filter'] = tool('Filter JSON Lines records with a JSONPath expression.', [text('input', 'JSON Lines', '{"name":"Ada","score":8}\n{"name":"Lin","score":12}\n{"name":"Mo","score":4}'), files('.jsonl,.ndjson', false, 'Open JSON Lines file'), field('path', 'JSONPath (keep records with any match)', '$[?@.score > 8]')], withFileText(async (values, { signal, progress } = {}) => {
  const records = [];
  values.input.replace(/^\ufeff/, '').split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    try { records.push(readJSON(line, { exact: true })); } catch { throw new Error('Line ' + (index + 1) + ' is not valid JSON.'); }
  });
  const count = value => value.toLocaleString('en');
  const kept = (await matchingRecords(records, values.path, signal, done => progress?.(`${count(done)} of ${count(records.length)} records checked…`))).map(index => records[index]);
  const output = kept.map(record => stringifyJSON(record)).join('\n') + (kept.length ? '\n' : '');
  return sayRepeated({ stats: { Records: records.length, Kept: kept.length }, text: output, files: [download('filtered.jsonl', output, 'text/plain')], ...(records.length === 1 && kept.length ? { tree: kept[0] } : {}) }, values.input);
}));
tools['jsonc-formatter'] = tool('Format or minify JSON with comments (JSONC). Comments stay, trailing commas are removed.', [text('input', 'JSONC', '{\n  // application settings\n  "name": "LocalKit",\n  "features": [\n    "fast",\n    "offline",\n  ],\n}'), choice('mode', 'Mode', ['Format', 'Minify'])], async ({ input, mode }) => {
  await needConfigText();
  const { text, removed } = formatJSONC(input, { minify: mode === 'Minify' });
  return { text, note: removed ? `Minified JSON is one line, so ${removed} ${removed === 1 ? 'comment was' : 'comments were'} left out.` : undefined };
});
tools['yaml-studio'] = tool('Inspect YAML as a tree, query it with JSONPath, and re-emit it formatted. Comments stay when no path is given.', [text('input', 'YAML', 'project: LocalKit\nfeatures:\n  - offline\n  - fast\nowner:\n  name: Ada\n  team: core\n'), files('.yaml,.yml', false, 'Open YAML file'), field('query', 'Path (optional)', '', 'text', { placeholder: '$.owner.name' }), choice('indent', 'Indent', ['2', '4'])], withFileText(async (values, { signal } = {}) => {
  await Promise.all([needConfigText(), needBinaryRecords()]);
  const { query, indent } = values;
  const { data, several, count, text: formatted, comments, lost } = await formatYAML(values.input, { indent: Number(indent) });
  let result = data, output = formatted, tree, note = lost ? `${lost} ${lost === 1 ? 'comment' : 'comments'} could not be kept.` : '';
  if (query?.trim()) {
    const matches = await jsonPath(data, query, signal);
    result = matches.length === 1 ? matches[0] : matches;
    output = await writeYAML(result, { indent: Number(indent) });
    note = comments ? 'The result of a path has no comments. Leave the path empty to format the whole file with its comments.' : '';
  }
  try { tree = { tree: plainData(result, { loops: true }) }; } catch { note = joinNotes(note, 'The tree is left out, because this data is nested too deeply.'); }
  return {
    ...(several ? { stats: { Documents: count } } : {}), ...tree, text: output, files: [download('data.yaml', output, 'text/yaml')],
    note: joinNotes(several && query?.trim() && `This file has ${count} documents. $[0] is the first one.`, note),
  };
}));
tools['toml-converter'] = tool('Convert between TOML and JSON, or format TOML and keep its comments.', [text('input', 'TOML', '[owner]\nname = "Ada"\nteam = "core"\n\n[server]\nhost = "127.0.0.1"\nport = 8080\ntls = true\n'), choice('mode', 'Mode', ['TOML to JSON', 'JSON to TOML', 'Format TOML']), files('.toml', false, 'Open TOML file')], withFileText(async values => {
  await needConfigText();
  const { stringify } = await import('smol-toml');
  const source = values.input;
  const result = (name, output, type, more) => ({ text: output, files: [download(name, output, type)], ...more });
  if (values.mode === 'JSON to TOML') {
    const { data, missing, texts, inexact, finish } = jsonToTOMLData(source);
    return sayRepeated(result('data.toml', finish(stringify(data, { numbersAsFloat: true })), 'text/plain', { note: joinNotes(
      missing.length && `TOML has no null, so these keys were left out: ${listNames(missing)}.`,
      texts.length && `Whole numbers of more than 64 bits do not fit into TOML and were written as text: ${listNames(texts)}.`,
      inexact.length && `TOML cannot hold every digit of these values, so they were written as text: ${listNames(inexact)}.`,
    ) }), source);
  }
  const parsed = await readTOML(source), formatted = formatTOML(source);
  if (values.mode === 'Format TOML') return result('data.toml', formatted.text, 'text/plain');
  const texts = [], tree = tomlToData(parsed, texts);
  return result('data.json', pretty(tree), 'application/json', { tree, note: joinNotes(
    texts.length && `JSON has no inf and nan, so they were written as text: ${listNames(texts)}.`,
    commentNote(formatted.comments, 'JSON'),
  ) });
}));
tools['ini-converter'] = tool('Convert INI files to and from JSON.', [text('input', 'INI', '[server]\nhost = 127.0.0.1\nport = 8080\n\n[ui]\ntheme = dark\n'), choice('mode', 'Mode', ['INI to JSON', 'JSON to INI'])], async ({ input, mode }) => {
  await needConfigText();
  if (mode === 'JSON to INI') {
    const { text: output, quoted, nulls } = writeINI(readJSON(input, { exact: true }));
    return sayRepeated({ text: output, files: [download('config.ini', output, 'text/plain')], note: joinNotes(
      nulls.length && `INI has no null, so it was written as the word null: ${listNames(nulls)}.`,
      quoted.length && `INI values are a single line, so these were written as JSON text, with \\n for a line break: ${listNames(quoted)}.`,
    ) }, input);
  }
  const { data, comments, repeated } = readINI(input);
  return { tree: data, text: pretty(data), files: [download('config.json', pretty(data), 'application/json')], note: joinNotes(
    repeated.length && `These keys appear more than once, and only the last value was kept: ${listNames(repeated)}.`,
    commentNote(comments, 'JSON'),
  ) };
});

tools['avro-inspector'] = tool('Decode an Avro object container file (.avro) to JSON. Supports primitive, record, enum, array, map, and union schemas, and files packed with deflate, snappy or zstandard.', [files('.avro', false, 'Choose an Avro file')], async ({ files: chosen }) => {
  await needBinaryRecords();
  const { schema, codec, records } = await readAvro(await bytesOf(requireFile(chosen, 'Avro file')));
  const type = Array.isArray(schema) ? 'union' : typeof schema === 'string' ? schema : typeof schema.type === 'string' ? schema.type : schema.type?.type;
  return { stats: { Records: records.length, 'Schema type': type, ...(codec === 'null' ? {} : { Compression: codec }) }, text: pretty(plainData(records)) };
});
tools['bson-viewer'] = tool('Decode a BSON file to JSON: one document, or several as mongodump writes them.', [files('.bson', false, 'Choose a BSON file')], async ({ files: chosen }) => {
  await needBinaryRecords();
  const documents = readBSON(await bytesOf(requireFile(chosen, 'BSON file')));
  if (!documents.length) return { stats: { Documents: 0 }, note: 'This file is empty. It holds no documents.', text: '[]' };
  const single = documents.length === 1;
  return { stats: single ? { Keys: Object.keys(documents[0]).length } : { Documents: documents.length }, text: pretty(plainData(single ? documents[0] : documents)) };
});
const decodedResult = (data, bytes) => {
  const tree = plainData(data), content = pretty(tree);
  return { tree, text: content, files: [download('data.json', content, 'application/json')], stats: { Bytes: bytes.length } };
};
async function hexOrFile({ input, files: chosen }) {
  const bytes = chosen?.[0] ? await bytesOf(chosen[0]) : fromHex(input);
  if (!bytes.length) throw new Error(chosen?.[0] ? 'This file is empty.' : 'Enter hexadecimal bytes or choose a file.');
  return bytes;
}
tools['msgpack-viewer'] = tool('Decode a MessagePack file or hex string to JSON.', [text('input', 'Hex (used when no file is chosen)', '82a46e616d65a3416461a573636f726508'), files('.msgpack,.mp,.bin', false, 'Open MessagePack file')], async values => {
  await needBinaryRecords();
  const { decode, ExtensionCodec, EXT_TIMESTAMP } = await import('@msgpack/msgpack');
  // The package cuts times to milliseconds.
  const extensionCodec = new ExtensionCodec();
  extensionCodec.register({ type: EXT_TIMESTAMP, encode: () => null, decode: messagePackTime });
  const bytes = await hexOrFile(values);
  // The package puts maps into objects, where 1 and "1" are the same key. So each key gets its own name there: s and
  // the text, or k and its place in `keys`. restore() makes a Map of each of these objects.
  const keys = [], mapKeyConverter = key => typeof key === 'string' ? 's' + key : 'k' + (keys.push(key) - 1);
  const restore = (value, depth = 0) => {
    if (depth > 500) return value;
    if (Array.isArray(value)) return value.map(item => restore(item, depth + 1));
    if (!value || Object.getPrototypeOf(value) !== Object.prototype) return value;
    return new Map(Object.entries(value).map(([name, item]) => [name[0] === 's' ? name.slice(1) : restore(keys[name.slice(1)], depth + 1), restore(item, depth + 1)]));
  };
  let data;
  try { data = restore(decode(bytes, { useBigInt64: true, mapKeyConverter, extensionCodec })); } catch (error) { throw new Error('MessagePack decode failed: ' + error.message); }
  return decodedResult(data, bytes);
});
tools['cbor-viewer'] = tool('Decode a CBOR file or hex string to JSON.', [text('input', 'Hex (used when no file is chosen)', 'a2646e616d65634164616573636f726508'), files('.cbor,.bin', false, 'Open CBOR file')], async values => {
  await needBinaryRecords();
  const { Decoder, addExtension } = await import('cbor-x');
  cborTags.forEach(addExtension);
  const bytes = await hexOrFile(values);
  let data;
  try { data = new Decoder({ useRecords: false, mapsAsObjects: false }).decode(bytes); } catch (error) { throw new Error('CBOR decode failed: ' + error.message); }
  return decodedResult(data, bytes);
});
const csvEscape = cell => cell !== '' && /[",\r\n]/.test(cell) ? '"' + String(cell).replaceAll('"', '""') + '"' : cell;
const rowsToCsv = rows => rows.map(row => row.map(csvEscape).join(',')).join('\n') + '\n';
tools['spreadsheet-studio'] = tool('Preview an Excel workbook as a table and export sheets as CSV.', [files('.xlsx', false, 'Choose an Excel (.xlsx) file'), field('sheet', 'Sheet name (blank for first sheet)'), choice('mode', 'Export', ['Preview only', 'CSV for every sheet'])], async ({ files: chosen, sheet, mode }) => {
  await needSheets();
  const file = requireFile(chosen, 'Excel file');
  const { sheets, uncomputed } = await readWorkbook(await file.arrayBuffer());
  for (const item of sheets) item.rows = item.rows.map(row => row.map(String));
  const wanted = (sheet || '').trim();
  const selected = !wanted ? sheets[0] : sheets.find(item => item.name.trim() === wanted) || sheets.find(item => item.name.trim().toLowerCase() === wanted.toLowerCase());
  if (!selected) throw new Error(`This workbook has no sheet named "${wanted}". Its sheets: ${sheets.map(item => item.name).join(', ')}.`);
  // The preview starts at the first row that is not empty. The CSV files keep empty rows, so that row numbers stay the same.
  const first = Math.max(0, selected.rows.findIndex(row => row.some(cell => cell !== '')));
  const widest = item => extent([0, ...item.rows.map(row => row.length)])[1];
  const headers = selected.rows[first] || [], exported = mode === 'CSV for every sheet' ? sheets : [selected];
  const names = uniqueNames(exported.map(item => fileName(item.name + '.csv')), { ignoreCase: true });
  return {
    stats: { Sheets: sheets.length, 'Selected sheet': selected.name, Rows: selected.rows.length, Columns: widest(selected) },
    table: { headers: headers.length ? headers : ['(empty sheet)'], rows: selected.rows.slice(first + 1) },
    files: exported.map((item, index) => download(names[index], rowsToCsv(item.rows), 'text/csv')),
    notes: exported.filter(item => item.uneven).map(item => `The sheet ${item.name} is ${widest(item).toLocaleString('en')} columns wide, so its rows end at their last value and are not filled up with empty cells. Look for a stray value in the last column.`),
    ...uncomputed && { note: `${uncomputed === 1 ? '1 cell is' : uncomputed + ' cells are'} empty because the workbook was saved without the result of ${uncomputed === 1 ? 'its formula' : 'their formulas'}. Open it in Excel or LibreOffice and save it again to get ${uncomputed === 1 ? 'it' : 'them'}.` },
  };
});
tools['sqlite-viewer'] = tool('Open a SQLite database read-only, browse tables, and run a query.', [files('.sqlite,.db,.sqlite3', false, 'Choose a SQLite database'), text('query', 'SQL query (blank reads the first table)', '')], async ({ files: chosen, query }) => {
  await needConfigText();
  const file = requireFile(chosen, 'SQLite database');
  const [{ default: initSqlJs }, { default: wasmUrl }] = await ofEngine('SQLite', Promise.all([import('sql.js'), import('sql.js/dist/sql-wasm.wasm?url')]));
  await needFiles('SQLite', [wasmUrl]);
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const db = new SQL.Database(await bytesOf(file));
  try {
    let names;
    try { names = db.exec("SELECT type, name FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name")[0]?.values || []; }
    catch (error) { throw new Error('This file could not be read as a SQLite database: ' + error.message); }
    const [tables, views] = ['table', 'view'].map(type => names.filter(row => row[0] === type).map(row => String(row[1])));
    const typed = query.trim(), waiting = [...tables, ...views], unread = [];
    if (!typed && !waiting.length) throw new Error('The database contains no tables or views.');
    const execute = sql => { try { return db.exec(sql, undefined, { useBigInt: true }); } catch (error) { throw new Error('SQL error: ' + error.message); } };
    let results = typed ? execute(typed) : null, opened;
    while (!results && waiting.length) {
      opened = waiting.shift();
      try { results = execute(`SELECT * FROM "${opened.replaceAll('"', '""')}" LIMIT 501`); }
      catch (error) {
        // A virtual table can need a module or tokenizer that this SQLite lacks, such as fts5 or icu, and a view a table that
        // is gone. The other tables open all the same, unless the file is damaged.
        if (/disk image is malformed|not a database|I\/O error|out of memory/.test(error.message)) throw error;
        // Virtual tables keep internal data in tables such as name_config, so those come last.
        const internal = name => name.startsWith(opened + '_');
        unread.push(`${opened} (${error.message.replace(/^SQL error: /, '')})`);
        waiting.sort((a, b) => internal(a) - internal(b));
      }
    }
    const first = results?.[0], limited = !typed && first?.values.length > 500;
    if (limited) first.values.pop();
    const rows = (first?.values || []).map(row => row.map(cell => cell === null ? '' : cell instanceof Uint8Array ? '0x' + asHex(cell) : String(cell)));
    const stats = { Tables: tables.length, 'Table list': tables.join(', '), ...(views.length ? { Views: views.length, 'View list': views.join(', ') } : {}), Rows: rows.length };
    const unreadNote = unread.length && `Cannot be read here: ${listNames(unread)}.${results ? ` ${opened} was opened instead.` : ''}`;
    if (!first) return { stats, ...(results ? { text: 'Query executed with no result rows.' } : {}), files: [], note: unreadNote || undefined };
    const { default: Papa } = await import('papaparse');
    const note = joinNotes(
      unreadNote,
      limited && `Only the first 500 rows of ${opened} were read. Type a query to read others.`,
      results.length > 1 && `The query gave ${results.length} results. Only the first one is shown.`,
    );
    return { stats, table: { headers: first.columns, rows }, files: [download('query-result.csv', Papa.unparse([first.columns, ...rows]), 'text/csv')], note };
  } finally { db.close(); }
});
tools['parquet-viewer'] = tool('Preview a Parquet file as a table and export CSV. Reads files without compression and with Snappy, GZIP, ZSTD, Brotli or LZ4.', [files('.parquet,.pq', false, 'Choose a Parquet file')], async ({ files: chosen }) => {
  await Promise.all([needConfigText(), needBinaryRecords()]);
  const file = requireFile(chosen, 'Parquet file');
  const { columns, count } = await (await import('../shared/parquet.js')).readParquet(file);
  const show = value => {
    if (value instanceof Uint8Array) return '0x' + asHex(value);
    if (!value || typeof value !== 'object' || value instanceof Date || value instanceof ExactNumber) return value;
    if (value instanceof Map) return new Map([...value].map(entry => entry.map(show)));
    return Array.isArray(value) ? value.map(show) : objectFrom(Object.entries(value).map(([key, item]) => [key, show(item)]));
  };
  const cells = columns.map(({ values }) => values.map(value => {
    const shown = show(value);
    if (shown === null || shown === undefined) return '';
    if (shown instanceof Date) return plainData(shown);
    return typeof shown === 'object' ? stringifyJSON(plainData(shown)) : String(shown);
  }));
  const names = columns.map(({ name }) => name), rows = Array.from({ length: count }, (_, i) => cells.map(column => column[i]));
  const variants = columns.filter(({ variant }) => variant).map(({ name }) => name);
  const { default: Papa } = await import('papaparse');
  const csv = Papa.unparse([names, ...rows]);
  return {
    stats: { Rows: count, Columns: names.length }, table: { headers: names, rows }, files: [download(file.name.replace(/\.[^.]+$/, '') + '.csv', csv, 'text/csv')],
    note: variants.length ? `In columns of the type VARIANT, decimals with more than 15 digits are rounded, and a time of day is shown as microseconds since midnight: ${listNames(variants)}.` : undefined,
  };
});

function collectCoordinates(geometry, output) {
  if (!geometry) return;
  if (geometry.type === 'FeatureCollection') { (geometry.features || []).forEach(feature => collectCoordinates(feature.type === 'Feature' ? feature.geometry : feature, output)); return; }
  if (geometry.type === 'Feature') { collectCoordinates(geometry.geometry, output); return; }
  if (geometry.type === 'GeometryCollection') { (geometry.geometries || []).forEach(item => collectCoordinates(item, output)); return; }
  const walk = value => {
    if (!Array.isArray(value)) return;
    if (typeof value[0] === 'number' && typeof value[1] === 'number') output.push(value);
    else value.forEach(walk);
  };
  walk(geometry.coordinates);
}
function decimateLine(line, tolerance) {
  if (line.length <= 2) return line;
  const kept = [line[0]];
  let last = line[0];
  for (const point of line.slice(1, -1)) {
    const distance = Math.hypot(point[0] - last[0], point[1] - last[1]);
    if (distance >= tolerance) { kept.push(point); last = point; }
  }
  kept.push(line[line.length - 1]);
  return kept;
}
const samePoint = (a, b) => a.length === b.length && a.every((value, index) => value === b[index]);
// A line that starts and ends at the same place must not shrink to that place alone.
function simplifyLine(line, tolerance) {
  const cut = decimateLine(line, tolerance);
  return cut.length === 2 && line.length > 2 && samePoint(cut[0], cut[1]) ? line : cut;
}
const ringArea = ring => ring.reduce((sum, [x, y], index) => sum + (x - ring[0][0]) * (ring[(index + 1) % ring.length][1] - y) - (y - ring[0][1]) * (ring[(index + 1) % ring.length][0] - x), 0);
// A ring needs four positions, the last equal to the first, and an area. One that would lose them stays as it is.
function simplifyRing(ring, tolerance) {
  if (!ring.length) return ring;
  const closed = samePoint(ring[0], ring.at(-1)) ? ring : [...ring, ring[0]];
  const cut = decimateLine(closed, tolerance);
  return cut.length < 4 || !ringArea(cut) ? closed : cut;
}
function simplifyGeometry(geometry, tolerance) {
  if (!geometry) return geometry;
  const change = (depth, list, simplify) => depth ? (list || []).map(item => change(depth - 1, item, simplify)) : simplify(list || [], tolerance);
  if (geometry.type === 'LineString') return { ...geometry, coordinates: change(0, geometry.coordinates, simplifyLine) };
  if (geometry.type === 'MultiLineString') return { ...geometry, coordinates: change(1, geometry.coordinates, simplifyLine) };
  if (geometry.type === 'Polygon') return { ...geometry, coordinates: change(1, geometry.coordinates, simplifyRing) };
  if (geometry.type === 'MultiPolygon') return { ...geometry, coordinates: change(2, geometry.coordinates, simplifyRing) };
  if (geometry.type === 'GeometryCollection') return { ...geometry, geometries: (geometry.geometries || []).map(item => simplifyGeometry(item, tolerance)) };
  if (geometry.type === 'Feature') return { ...geometry, geometry: simplifyGeometry(geometry.geometry, tolerance) };
  if (geometry.type === 'FeatureCollection') return { ...geometry, features: (geometry.features || []).map(feature => simplifyGeometry(feature, tolerance)) };
  return geometry;
}
const sampleGeoJson = JSON.stringify({ type: 'FeatureCollection', features: [
  { type: 'Feature', properties: { name: 'Ada HQ' }, geometry: { type: 'Point', coordinates: [-87.6298, 41.8781] } },
  { type: 'Feature', properties: { name: 'Route' }, geometry: { type: 'LineString', coordinates: [[-87.6298, 41.8781], [-87.6244, 41.8679], [-87.6169, 41.8810]] } },
  { type: 'Feature', properties: { name: 'Campus' }, geometry: { type: 'Polygon', coordinates: [[[-87.64, 41.87], [-87.60, 41.87], [-87.60, 41.90], [-87.64, 41.90], [-87.64, 41.87]]] } },
] }, null, 2);
tools['geojson-studio'] = tool('Plot GeoJSON offline, simplify geometries, or flatten points to CSV.', [choice('mode', 'Mode', ['Plot', 'Simplify', 'Points to CSV']), text('input', 'GeoJSON', sampleGeoJson), files('.geojson,.json', false, 'Open GeoJSON file'), number('tolerance', 'Simplify tolerance (degrees)', 0.001, { min: 0, max: 5, step: 'any' })], withFileText(async values => sayRepeated(await drawGeoJson(values), values.input)));
async function drawGeoJson({ mode, input, files: chosen, tolerance }) {
  const stem = chosen?.[0] ? chosen[0].name.replace(/\.[^.]+$/, '') : '';
  let data;
  try { data = readJSON(input); } catch (error) { throw error instanceof SyntaxError ? new Error('The input is not valid GeoJSON (JSON parse failed).') : error; }
  if (!['FeatureCollection', 'Feature', 'Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection'].includes(data?.type)) throw new Error('The input does not look like GeoJSON (missing a geometry type).');
  if (mode === 'Simplify') {
    const simplified = simplifyGeometry(data, Number(tolerance) || 0);
    const out = stringifyJSON(simplified);
    return { text: pretty(simplified), files: [download(stem ? stem + '-simplified.geojson' : 'simplified.geojson', out, 'application/json')], stats: { Mode: mode } };
  }
  const coordinates = [];
  collectCoordinates(data, coordinates);
  if (!coordinates.length) throw new Error('No coordinates were found in this GeoJSON.');
  const [minLon, maxLon] = extent(coordinates.map(point => point[0])), [minLat, maxLat] = extent(coordinates.map(point => point[1]));
  const features = data.type === 'FeatureCollection' ? data.features : [data];
  if (mode === 'Points to CSV') {
    const rows = [];
    const visit = (geometry, name) => {
      if (!geometry) return;
      if (geometry.type === 'Point') rows.push([name, geometry.coordinates[1], geometry.coordinates[0], '']);
      else if (geometry.type === 'MultiPoint') geometry.coordinates.forEach(point => rows.push([name, point[1], point[0], '']));
      else if (geometry.type === 'GeometryCollection') (geometry.geometries || []).forEach(item => visit(item, name));
      else {
        const points = [];
        collectCoordinates(geometry, points);
        rows.push([name, points[0]?.[1] ?? '', points[0]?.[0] ?? '', points.length + ' coordinates']);
      }
    };
    for (const feature of features) visit(feature.type === 'Feature' ? feature.geometry : feature, feature.properties?.name || feature.properties?.Name || '(unnamed)');
    const csv = 'name,latitude,longitude,note\n' + rows.map(row => row.map(csvEscape).join(',')).join('\n') + '\n';
    return { stats: { Features: features.length, Rows: rows.length }, table: { headers: ['Name', 'Latitude', 'Longitude', 'Note'], rows }, files: [download(stem ? stem + '-points.csv' : 'points.csv', csv, 'text/csv')] };
  }
  const canvas = document.createElement('canvas');
  canvas.width = 760; canvas.height = 440;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#101512'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = 'rgba(255,255,255,.12)';
  for (let x = 0; x <= canvas.width; x += 76) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke(); }
  for (let y = 0; y <= canvas.height; y += 55) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke(); }
  // One scale for both directions. Towards the poles, a degree of longitude is shorter than one of latitude. Coordinates
  // in metres are no degrees. Longitudes above 180 are, where a shape crosses the date line.
  const midLon = (minLon + maxLon) / 2, midLat = (minLat + maxLat) / 2, within = most => minLon >= -most && maxLon <= most;
  const degrees = minLat >= -90 && maxLat <= 90 && (within(180) || within(360) && (minLon > 90 || maxLon < -90));
  const narrower = degrees ? Math.max(0.01, Math.cos(midLat * Math.PI / 180)) : 1;
  const scale = Math.min((canvas.width - 60) / ((maxLon - minLon) * narrower || 1e-9), (canvas.height - 60) / (maxLat - minLat || 1e-9));
  const project = ([lon, lat]) => [canvas.width / 2 + (lon - midLon) * narrower * scale, canvas.height / 2 - (lat - midLat) * scale];
  const trace = line => line.forEach((point, index) => { const [x, y] = project(point); index ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  const drawLine = line => { ctx.beginPath(); trace(line); ctx.stroke(); };
  // The rings after the first are holes and stay empty.
  const drawPolygon = rings => { ctx.beginPath(); rings.forEach(trace); ctx.stroke(); ctx.fill('evenodd'); };
  const drawGeometry = geometry => {
    if (!geometry) return;
    ctx.strokeStyle = '#87d8d2'; ctx.fillStyle = 'rgba(135,216,210,.18)'; ctx.lineWidth = 1.6;
    if (geometry.type === 'Point') { const [x, y] = project(geometry.coordinates); ctx.fillStyle = '#d3f578'; ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill(); }
    else if (geometry.type === 'MultiPoint') geometry.coordinates.forEach(point => drawGeometry({ type: 'Point', coordinates: point }));
    else if (geometry.type === 'LineString') drawLine(geometry.coordinates);
    else if (geometry.type === 'MultiLineString') geometry.coordinates.forEach(drawLine);
    else if (geometry.type === 'Polygon') drawPolygon(geometry.coordinates);
    else if (geometry.type === 'MultiPolygon') geometry.coordinates.forEach(drawPolygon);
    else if (geometry.type === 'GeometryCollection') (geometry.geometries || []).forEach(drawGeometry);
  };
  for (const feature of features) drawGeometry(feature.type === 'Feature' ? feature.geometry : feature);
  ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.font = '12px sans-serif';
  // At the lower left and the upper right corner of the drawn area.
  const [left, bottom] = project([minLon, minLat]), [right, top] = project([maxLon, maxLat]);
  ctx.fillText(`${minLat.toFixed(4)}, ${minLon.toFixed(4)}`, left, bottom + 20);
  ctx.textAlign = 'right';
  ctx.fillText(`${maxLat.toFixed(4)}, ${maxLon.toFixed(4)}`, right, top - 10);
  return { canvas, files: [await pictureFile(canvas, (stem || 'map') + '.png')], stats: { Features: features.length, Coordinates: coordinates.length, 'Bounds': `${minLat.toFixed(4)},${minLon.toFixed(4)} to ${maxLat.toFixed(4)},${maxLon.toFixed(4)}` } };
}
// 1 h 39 min, 45 s, or 2 d 4 h 5 s
function timeSpan(milliseconds) {
  const seconds = Math.round(milliseconds / 1000);
  return [[Math.floor(seconds / 86400), 'd'], [Math.floor(seconds / 3600) % 24, 'h'], [Math.floor(seconds / 60) % 60, 'min'], [seconds % 60, 's']].filter(([count]) => count).map(part => part.join(' ')).join(' ') || '0 s';
}
const sampleGpx = `<?xml version="1.0"?>\n<gpx version="1.1" creator="LocalKit"><trk><name>Morning loop</name><trkseg>\n<trkpt lat="41.8781" lon="-87.6298"><ele>180</ele></trkpt>\n<trkpt lat="41.8810" lon="-87.6244"><ele>186</ele></trkpt>\n<trkpt lat="41.8950" lon="-87.6180"><ele>172</ele></trkpt>\n<trkpt lat="41.9000" lon="-87.6100"><ele>190</ele></trkpt>\n</trkseg></trk></gpx>\n`;
// The milliseconds of a time in a GPX file, or NaN for another text, such as the name of a lap. The times are in UTC, also where the Z is missing or
// a space stands in place of the T. The browser reads 27 Oct 2024 03:30 and 10/27/2024 3:30 PM, but gets the zone with it.
export function gpxTime(text) {
  const [, year, month, day, hours = 0, minutes = 0, seconds = '0', sign = '', zoneHours = 0, zoneMinutes = 0] = /^(\d{4})[-/.](\d\d?)[-/.](\d\d?)(?:[T\s]+(\d\d?):(\d\d)(?::(\d\d(?:[.,]\d+)?))?\s*(?:Z|UTC|GMT|([+-])(\d\d):?(\d\d)?)?)?$/i.exec(text) || [];
  if (!year) {
    const [, moment, zone = 'GMT'] = /^(?:[a-z]{3,9},? )?((?:\d\d? (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* |\d\d?\/\d\d?\/)\d{4},? \d\d?:\d\d(?::\d\d)?(?: ?[ap]m)?)(?: (Z|UTC|GMT|[+-]\d{4}))?$/i.exec(text) || [];
    return moment ? Date.parse(`${moment} ${zone.toUpperCase().replace('Z', 'GMT')}`) : NaN;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) return NaN;
  return Date.UTC(year, month - 1, day, hours, minutes) + Number(seconds.replace(',', '.')) * 1000 - Number(sign + 1) * (zoneHours * 60 + Number(zoneMinutes)) * 60000;
}
tools['gpx-analyzer'] = tool('Analyze a GPX track: distance, elevation, splits and an elevation profile.', [text('input', 'GPX', sampleGpx), files('.gpx', false, 'Open GPX file')], withFileText(async ({ input, files: chosen }) => {
  const doc = new DOMParser().parseFromString(input, 'text/xml');
  if (doc.querySelector('parsererror')) throw new Error('The input is not valid XML/GPX.');
  const rawPoints = [...doc.getElementsByTagNameNS('*', 'trkpt')];
  if (!rawPoints.length) throw new Error('No track points (trkpt) were found in this GPX file.');
  const valueOf = text => isBlank(text) ? NaN : Number(text);
  const textOf = (node, name) => node.getElementsByTagNameNS('*', name)[0]?.textContent.trim() || '';
  const points = rawPoints.map(node => ({
    lat: valueOf(node.getAttribute('lat')), lon: valueOf(node.getAttribute('lon')),
    ele: valueOf(textOf(node, 'ele')), time: textOf(node, 'time'), segment: node.parentNode,
  })).filter(point => Number.isFinite(point.lat) && Number.isFinite(point.lon));
  if (!points.length) throw new Error('No track point in this GPX file has both a latitude and a longitude.');
  // Between two segments the recording was off, so that gap is neither distance nor climb.
  points.forEach((point, index) => { point.starts = !index || point.segment !== points[index - 1].segment; });
  const haversine = (a, b) => {
    const radians = Math.PI / 180;
    const dLat = (b.lat - a.lat) * radians, dLon = (b.lon - a.lon) * radians;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(dLon / 2) ** 2;
    return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
  };
  let total = 0, gain = 0, loss = 0, height = NaN;
  const cumulative = [];
  points.forEach((point, index) => {
    if (point.starts) height = NaN;
    else total += haversine(points[index - 1], point);
    cumulative.push(total);
    if (!Number.isFinite(point.ele)) return;
    if (point.ele > height) gain += point.ele - height; else if (point.ele < height) loss += height - point.ele;
    height = point.ele;
  });
  const splits = [];
  let next = 1;
  points.forEach((point, index) => {
    const reached = Math.floor(cumulative[index] / 1000);
    if (reached < next) return;
    // Points far apart can pass several kilometres at once. What happened in between is not known.
    splits.push([`Split ${reached > next ? next + ' to ' : ''}${reached} km`, point.time || '-', precision(cumulative[index] / 1000) + ' km']);
    next = reached + 1;
  });
  const canvas = document.createElement('canvas');
  canvas.width = 760; canvas.height = 300;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#101512'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const elevations = points.map(point => point.ele).filter(Number.isFinite);
  if (elevations.length > 1 && total > 0) {
    const [minEle, maxEle] = extent(elevations), span = (maxEle - minEle) || 1;
    ctx.strokeStyle = '#d3f578'; ctx.fillStyle = 'rgba(211,245,120,.15)'; ctx.lineWidth = 2;
    let piece = [];
    const drawPiece = () => {
      if (piece.length > 1) {
        strokeLine(ctx, piece.length, i => piece[i]);
        ctx.beginPath();
        for (const [x, y] of linePoints(piece.length, i => piece[i])) ctx.lineTo(x, y);
        ctx.lineTo(piece.at(-1)[0], canvas.height - 30); ctx.lineTo(piece[0][0], canvas.height - 30); ctx.closePath(); ctx.fill();
      }
      piece = [];
    };
    points.forEach((point, index) => {
      if (point.starts) drawPiece();
      if (Number.isFinite(point.ele)) piece.push([30 + cumulative[index] / total * (canvas.width - 60), canvas.height - 30 - (point.ele - minEle) / span * (canvas.height - 70)]);
    });
    drawPiece();
    ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.font = '12px sans-serif';
    ctx.fillText(`${minEle} m`, 34, canvas.height - 36);
    ctx.fillText(`${maxEle} m`, 34, 24);
    ctx.textAlign = 'right';
    ctx.fillText(`${(total / 1000).toFixed(2)} km`, canvas.width - 30, canvas.height - 10);
  } else {
    ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.font = '14px sans-serif';
    ctx.fillText('No elevation data in this track.', 30, 40);
  }
  const segments = points.filter(point => point.starts).length;
  // The parts of a joined file may stand in any order.
  const stamps = points.map(({ time }) => ({ time, at: gpxTime(time) })).filter(({ at }) => Number.isFinite(at));
  const [first, last] = extent(stamps.map(({ at }) => at)), timed = stamps.length > 1;
  const times = timed ? { Duration: timeSpan(last - first), Start: stamps.find(({ at }) => at === first).time, End: stamps.find(({ at }) => at === last).time } : { Duration: '—' };
  const name = chosen?.[0] ? chosen[0].name.replace(/\.[^.]+$/, '') + '-elevation.png' : 'elevation.png';
  return { canvas, files: [await pictureFile(canvas, name)], stats: { Points: points.length, ...segments > 1 && { Segments: segments }, 'Distance (km)': precision(total / 1000), 'Elevation gain (m)': precision(gain), 'Elevation loss (m)': precision(loss), ...times }, table: splits.length ? { headers: ['Split', 'Time at point', 'Cumulative'], rows: splits } : undefined };
}));
const wordStopwords = new Set('the be to of and a in that it was for on are as with his they i at be this have from or one had by word but not what all were we when your can said there use an each which she do how their if will up other about out many then them these so some her would make like him into time has look two more write go see number no way could people my than first water been call who oil its now find long down day did get come made may part'.split(' '));
// Finds a place for each word, the most frequent ones near the centre, and makes all letters smaller until every word
// fits. `width` is the width of a word in letters of size 1. Returns { placed: [{ word, size, x, y, w, h }], left: [word] },
// where each place has a tenth of the size free on both sides of the word.
export function placeWords(words, width, height, turn = Math.random() * Math.PI * 2) {
  const EDGE = 4, SPOTS = 12000, SMALLEST = 5, spots = [], needed = words.map(word => word.width + 0.2);
  // Points at even distances on a spiral that reaches the corners.
  for (let i = 0; i < SPOTS; i++) {
    const reach = Math.sqrt(i / SPOTS / 2), angle = turn + i * Math.PI * (3 - Math.sqrt(5)), x = width / 2 + Math.cos(angle) * reach * width, y = height / 2 + Math.sin(angle) * reach * height;
    if (x > EDGE && x < width - EDGE && y > EDGE && y < height - EDGE) spots.push([x, y]);
  }
  for (let scale = 1; ; scale *= 0.92) {
    const placed = [], left = [], last = scale * 64 <= SMALLEST;
    const sizes = words.map(({ size }, i) => Math.min(Math.max(SMALLEST, size * scale), (width - 2 * EDGE) / needed[i]));
    if (!last && sizes.reduce((sum, size, i) => sum + needed[i] * size ** 2 * 1.15, 0) > 0.8 * width * height) continue;
    for (const [i, { word }] of words.entries()) {
      const size = sizes[i], w = needed[i] * size, h = size * 1.15;
      let hit;
      const spot = spots.find(([middleX, middleY]) => {
        const x = middleX - w / 2, y = middleY - h / 2;
        if (x < EDGE || y < EDGE || x + w > width - EDGE || y + h > height - EDGE) return false;
        const covers = box => x < box.x + box.w && x + w > box.x && y < box.y + box.h && y + h > box.y;
        if (hit && covers(hit)) return false;
        return !(hit = placed.find(covers));
      });
      if (spot) placed.push({ word, size, x: spot[0] - w / 2, y: spot[1] - h / 2, w, h });
      else left.push(word);
      if (left.length && !last) break;
    }
    if (!left.length || last) return { placed, left };
  }
}
const skippedLines = (numbers, form) => `Skipped ${numbers.length === 1 ? 'line' : numbers.length + ' lines:'} ${numbers.slice(0, 12).join(', ')}${numbers.length > 12 ? ' and more' : ''}. A line needs ${form}.`;
tools['word-cloud-generator'] = tool('Make a word cloud picture from a text, or from lines with a word and its count.', [choice('mode', 'Mode', ['Text', 'CSV counts']), text('input', 'Text or CSV counts', 'LocalKit runs offline on your network. Your files stay on your device while LocalKit formats, converts and inspects them in the browser. Offline tools for images, PDFs, data and code, all local.'), number('maxWords', 'Max words', 60, { min: 5, max: 250 }), color('background', 'Background color', '#101512'), toggle('transparent', 'Transparent background', false)], async ({ mode, input, maxWords, background, transparent }) => {
  await needConfigText();
  const frequencies = new Map(), skipped = [];
  let joined = '';
  if (mode === 'CSV counts') {
    const records = lines(input).map(raw => {
      const [first, ...rest] = [...(',' + raw).matchAll(/,(?:\s*"((?:[^"]|"")*)"\s*(?=,|$)|([^,]*))/g)];
      const textOf = ([, quoted, plain]) => quoted?.replaceAll('""', '"') ?? plain;
      return { raw, word: textOf(first).trim().toLowerCase(), cells: rest.map(textOf), whole: rest.length > 1 && rest.every(cell => cell[1] === undefined) ? rest.map(cell => cell[2]).join(',').trim() : '' };
    });
    // apple,1,200 is a count of 1200, unless a line such as word,count,rank or pear,7,99 shows that a third column follows.
    const columns = records.some(({ cells, whole }) => cells.length > 1 && readNumber(whole, { formatted: true }) === null);
    records.forEach(({ raw, word, cells, whole }, index) => {
      const value = readNumber(!columns && whole || cells[0], { formatted: true });
      if (!columns && whole && word) joined ||= `Commas in counts are read as thousands separators: ${whole} is ${value}. For a file with further columns, add a line with the column names.`;
      if (word && value > 0) frequencies.set(word, (frequencies.get(word) || 0) + value);
      // The first line may hold the column names.
      else if (raw.trim() && (index || value !== null)) skipped.push(index + 1);
    });
  } else {
    for (const found of words(input.toLowerCase())) {
      // "cat's" counts as cat, and "it's" and "we'll" are as common as "it" and "we".
      const word = found.replace(/['’]s$/, '');
      if (!wordStopwords.has(word.replace(/['’](?:t|d|m|ll|re|ve)$/, '')) && isKeyword(word)) frequencies.set(word, (frequencies.get(word) || 0) + 1);
    }
  }
  const entries = [...frequencies.entries()].sort((a, b) => b[1] - a[1]).slice(0, Number(maxWords));
  if (!entries.length) throw new Error('No usable words were found. Try longer text or word,count lines.');
  const canvas = document.createElement('canvas');
  canvas.width = 760; canvas.height = 440;
  const ctx = canvas.getContext('2d');
  if (!transparent) { ctx.fillStyle = /^#[0-9a-f]{6}$/i.test(background || '') ? background : '#101512'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  const palette = ['#d3f578', '#87d8d2', '#f2ada6', '#a5bcff', '#f2d982', '#e7add7', '#c9e981'];
  const max = entries[0][1];
  ctx.font = '700 100px sans-serif';
  const boxes = entries.map(([word, count]) => ({ word, size: 12 + Math.sqrt(count / max) * 52, width: ctx.measureText(word).width / 100 }));
  const { placed, left } = placeWords(boxes, canvas.width, canvas.height);
  placed.forEach(({ word, size, x, y }, index) => {
    ctx.font = `700 ${size}px sans-serif`;
    ctx.fillStyle = palette[(index + 1) % palette.length];
    ctx.fillText(word, x + size / 10, y + size);
  });
  const blob = await imageBlob(canvas);
  const rows = entries.map(([word, count]) => [word, count]);
  return { canvas, stats: { 'Unique words': frequencies.size, Placed: placed.length, Shown: entries.length }, table: { headers: ['Word', 'Count'], rows }, files: [download('word-cloud.png', blob, 'image/png')], note: joinNotes(joined, left.length && `There was no room for ${listNames(left)}. Choose fewer words.`, skipped.length && skippedLines(skipped, 'a word, a comma and a count above 0')) };
});
// The lines beside each node of a Sankey diagram: its name, whole where `most` lines can hold it, and its total. Returns
// { of: a Map from name to [{ text, of }] for each side, key: what is not written whole }.
function nodeNames(ctx, sides, amount, most) {
  const all = [...new Set(sides.flatMap(({ side }) => [...side.keys()]))], alike = lookAlikes(all), number = new Map(all.map((name, i) => [name, i]));
  const key = new Map();
  const of = sides.map(({ side, space }) => {
    const total = name => ` (${amount(side.get(name))})`, fits = text => ctx.measureText(text).width <= space;
    const shown = name => alike(number.get(name)) ? `#${number.get(name) + 1} ${name}` : name;
    const names = [...side.keys()], lines = new Map(names.map(name => [name, fits(shown(name) + total(name)) ? [shown(name)] : wrapText(ctx, shown(name), space, { most, split: most > 1 })]));
    for (const name of names) if (alike(number.get(name))) key.set(name, `#${number.get(name) + 1}`);
    // Names that need more lines are cut where they are like others.
    const long = names.filter(name => !lines.get(name));
    const rooms = long.map(name => most > 1 ? space * (most - .75) : space - ctx.measureText(total(name)).width);
    shortNames(ctx, long, rooms).forEach((cut, i) => {
      const name = long[i], wrapped = cut === null ? null : wrapText(ctx, cut, space, { most, split: most > 1 });
      const mark = `#${number.get(name) + 1}`;
      lines.set(name, wrapped ?? [fittingText(ctx, `${mark} ${name}`, rooms[i])]);
      key.set(name, wrapped ? key.get(name) ?? '' : mark);
    });
    return new Map(names.map(name => {
      // The total stands behind the last line, or on a line of its own. A name from the right is set apart from it.
      const parts = lines.get(name).map(text => ({ text, of: name })), last = parts.at(-1), apart = text => fromRight(name) ? `\u2068${text}\u2069` : text;
      if (fits(last.text + total(name)) || most === 1) parts[parts.length - 1] = { text: apart(last.text) + total(name), of: '' };
      else parts.push({ text: total(name).trim(), of: '' });
      return [name, parts];
    }));
  });
  return { of, key: [...key].map(([name, mark]) => [mark, name]) };
}
tools['sankey-generator'] = tool('Draw a two-stage Sankey flow diagram from "source > target > value" lines.', [text('input', 'Flows', 'CSV uploads > cleaned data > 42\nPDF imports > extracted text > 17\nimage scans > resized > 9\nweb forms > cleaned data > 5'), ], async ({ input }) => {
  const links = [], sources = new Map(), targets = new Map(), skipped = [];
  const flows = lines(input).map((raw, index) => ({ number: index + 1, blank: !raw.trim(), parts: raw.split(/(?<![-=])[-=]*>|→/).map(part => part.trim()) }));
  // 1,250 is 1250, but unclear next to values such as 0,5.
  const values = readColumn(flows.map(({ parts }) => parts.length === 3 ? parts[2] : ''));
  flows.forEach(({ number, blank, parts: [source, target] }, index) => {
    const value = values[index];
    if (!source || !target || !(value > 0)) { if (!blank) skipped.push(number); return; }
    links.push({ source, target, value });
    sources.set(source, (sources.get(source) || 0) + value);
    targets.set(target, (targets.get(target) || 0) + value);
  });
  if (!links.length) throw new Error('Enter lines in the form "source > target > value".');
  const most = Math.max(sources.size, targets.size);
  const total = [...sources.values()].reduce((sum, value) => sum + value, 0);
  // One scale for bars and links. Nodes are 8 pixels apart and at least a line of text high, and the picture grows to hold them.
  // Browsers draw pictures of up to about 16,000 pixels, so with more than 400 names the nodes move closer together.
  const room = Math.min(1, 15600 / (most * 38)), GAP = 8 * room, LINE = 14 * room, FONT = '13px sans-serif';
  const scale = (Math.max(370, most * 24 * room) - GAP * (most - 1)) / total;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  ctx.font = FONT;
  const amount = value => tidyNumber(value).toLocaleString('en', { maximumFractionDigits: 6, useGrouping: false });
  // The columns of names get wider for long names, up to a limit, and the picture with them.
  const columnFor = (side, least) => Math.ceil(Math.min(300, [...side].reduce((wide, [name, value]) => Math.max(wide, ctx.measureText(`${name} (${amount(value)})`).width), least)));
  const space = [columnFor(sources, 120), columnFor(targets, 180)];
  canvas.width = 760 + space[0] - 120 + space[1] - 180;
  ctx.font = FONT; // a new width forgets it
  const named = nodeNames(ctx, [sources, targets].map((side, i) => ({ side, space: space[i] })), amount, room < 1 ? 1 : 4);
  const boxHeight = (value, lines) => Math.max(LINE * lines, value * scale);
  const heightOf = (side, i) => [...side].reduce((sum, [name, value]) => sum + boxHeight(value, named.of[i].get(name).length) + GAP, -GAP);
  const diagram = Math.max(440, Math.ceil(70 + Math.max(heightOf(sources, 0), heightOf(targets, 1))));
  const listed = drawKey(ctx, named.key, { top: diagram, size: 13, draw: false, most: Math.max(200, 16000 - diagram) });
  canvas.height = diagram + listed;
  ctx.fillStyle = '#101512'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = FONT;
  drawKey(ctx, named.key, { top: diagram, size: 13, ink: 'rgba(255,255,255,.9)', most: Math.max(200, 16000 - diagram) });
  const palette = ['#d3f578', '#87d8d2', '#f2ada6', '#a5bcff', '#f2d982', '#e7add7', '#c9e981', '#f2a65a'];
  const layout = (side, x, i) => {
    let cursor = 35;
    return new Map([...side].sort((a, b) => b[1] - a[1]).map(([name, value], index) => {
      const height = value * scale, box = { x, y: cursor, height, cursor, value, color: palette[index % palette.length], lines: named.of[i].get(name) };
      cursor += boxHeight(value, box.lines.length) + GAP;
      return [name, box];
    }));
  };
  const barRight = canvas.width - 30 - space[1];
  const left = layout(sources, space[0] + 50, 0), right = layout(targets, barRight, 1);
  const areas = [];
  const drawNodes = (side, barX, textX, width) => {
    let last = 0;
    for (const [name, box] of side) {
      ctx.fillStyle = box.color;
      ctx.fillRect(barX, box.y, 14, Math.max(3 * room, box.height));
      const baseline = box.y + Math.min(Math.max(12, box.height), 16), x = Math.min(barX, textX);
      areas.push({ name, value: amount(box.value), area: [x, box.y, Math.max(barX + 14, textX + width) - x, boxHeight(box.value, box.lines.length)] });
      if (baseline - last < 12) continue;
      last = baseline + (box.lines.length - 1) * LINE;
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      box.lines.forEach(({ text, of }, k) => writeText(ctx, text, textX, baseline + k * LINE, of));
    }
  };
  ctx.textAlign = 'left';
  drawNodes(left, space[0] + 36, 30, space[0]);
  drawNodes(right, barRight, barRight + 20, space[1]);
  canvas.chartMarks = areaMarks(areas);
  for (const link of links) {
    const from = left.get(link.source), to = right.get(link.target);
    const height = link.value * scale, y1 = from.cursor, y2 = to.cursor;
    from.cursor += height; to.cursor += height;
    ctx.fillStyle = from.color + '55';
    ctx.beginPath();
    ctx.moveTo(from.x, y1);
    ctx.bezierCurveTo(from.x + 120, y1, to.x - 120, y2, to.x, y2);
    ctx.lineTo(to.x, y2 + height);
    ctx.bezierCurveTo(to.x - 120, y2 + height, from.x + 120, y1 + height, from.x, y1 + height);
    ctx.closePath();
    ctx.fill();
  }
  const rows = [...sources.entries()].sort((a, b) => b[1] - a[1]).map(([name, value]) => [name, amount(value)]);
  return { canvas, files: [await pictureFile(canvas, 'sankey.png')], stats: { Sources: sources.size, Targets: targets.size, Links: links.length, 'Total flow': amount(total) }, table: { headers: ['Source', 'Total'], rows }, ...skipped.length && { note: skippedLines(skipped, 'the form "source > target > value", with a value above 0') } };
});
tools['json-graph-viewer'] = tool('Draw a radial graph of nested JSON structure.', [text('input', 'JSON', '{"project":"LocalKit","owner":{"name":"Ada","team":"core"},"features":["offline","fast","private"],"limits":{"fileMB":25,"tools":549}}'), files('.json', false, 'Open JSON file')], withFileText(async ({ input, files: chosen }) => {
  const data = readJSON(input);
  // Level by level, so that a limit cuts off the outermost nodes and not whole branches.
  const LIMIT = 5000;
  const nodes = [{ label: 'Root', value: data, depth: 0, children: [] }];
  let complete = true;
  for (const node of nodes) {
    if (node.depth === 4 || !node.value || typeof node.value !== 'object') continue;
    const list = Array.isArray(node.value);
    for (const key of list ? node.value.slice(0, 24).keys() : Object.keys(node.value).slice(0, 24)) {
      if (nodes.length === LIMIT) { complete = false; break; }
      const child = { label: list ? `[${key}]` : key, value: node.value[key], depth: node.depth + 1, parent: node, children: [] };
      node.children.push(child);
      nodes.push(child);
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = 760; canvas.height = 480;
  const ctx = canvas.getContext('2d'), FONT = '11px sans-serif';
  // Keys of up to about 18 letters are written whole. Longer ones are cut where they are like others, and listed.
  ctx.font = FONT;
  const keys = nodes.map(node => node.label), shown = shortNames(ctx, keys, keys.map(() => 120)), listed = new Map();
  shown.forEach((text, i) => {
    const full = keys[i].replace(/\s+/g, ' ').trim();
    if (text !== null && text === full) return;
    if (!listed.has(keys[i])) listed.set(keys[i], text === null ? `#${i + 1}` : '');
    shown[i] = text ?? listed.get(keys[i]);
  });
  const list = [...listed].map(([name, mark]) => [mark, name]);
  canvas.height = 480 + drawKey(ctx, list, { top: 480, size: 11, draw: false });
  ctx.font = FONT;
  ctx.fillStyle = '#101512'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  drawKey(ctx, list, { top: 480, size: 11, ink: 'rgba(255,255,255,.88)' });
  ctx.textAlign = 'left';
  const centerX = canvas.width / 2, centerY = 240;
  const positions = new Map([[nodes[0], [centerX, centerY]]]);
  const place = (node, angleStart, angleEnd, depth) => {
    const { children } = node;
    const radius = 58 + depth * 52;
    children.forEach((child, index) => {
      const angle = angleStart + (angleEnd - angleStart) * ((index + 0.5) / Math.max(1, children.length));
      const x = centerX + Math.cos(angle) * radius * 1.35;
      const y = centerY + Math.sin(angle) * radius;
      positions.set(child, [x, y]);
      const span = (angleEnd - angleStart) / Math.max(1, children.length);
      place(child, angle - span / 2, angle + span / 2, depth + 1);
    });
  };
  place(nodes[0], -Math.PI, Math.PI, 1);
  ctx.strokeStyle = 'rgba(135,216,210,.45)'; ctx.lineWidth = 1.2;
  for (const node of nodes) {
    if (!node.parent) continue;
    const [x1, y1] = positions.get(node.parent), [x2, y2] = positions.get(node);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  ctx.font = FONT;
  const areas = [], paths = new Map();
  nodes.forEach((node, i) => {
    const [x, y] = positions.get(node);
    const path = node.parent ? [paths.get(node.parent), node.label].filter(Boolean).join(' › ') : '';
    paths.set(node, path);
    ctx.fillStyle = node.depth === 0 ? '#d3f578' : node.children.length ? '#87d8d2' : '#f2d982';
    ctx.beginPath(); ctx.arc(x, y, node.depth === 0 ? 7 : 4.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.88)';
    writeText(ctx, shown[i], x + 7, y + 3, node.label);
    const inside = node.value && typeof node.value === 'object' ? '' : String(node.value);
    areas.push({ name: path || node.label, value: inside, area: [x - 7, y - 8, 14 + ctx.measureText(shown[i]).width, 16] });
  });
  canvas.chartMarks = areaMarks(areas);
  const name = chosen?.[0] ? chosen[0].name.replace(/\.[^.]+$/, '') + '-graph.png' : 'json-graph.png';
  return sayRepeated({ canvas, files: [await pictureFile(canvas, name)], tree: data, stats: { Nodes: nodes.length, Depth: extent(nodes.map(node => node.depth))[1] }, note: 'Depth is capped at 4 and 24 children per node for legibility.' + (complete ? '' : ` Only the first ${LIMIT.toLocaleString('en')} nodes are drawn.`) }, input);
}));
