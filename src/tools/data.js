import { text, field, files, number, choice, toggle, tool, download, pretty, parseList, precision } from './schema.js';

export const tools = {};
const jsonInput = [text('input', 'JSON', '', '{"project":"LocalKit","local":true}'), files('.json,.jsonl', false, 'Open JSON file')];
const csvSample = 'Name,City,Quantity\nAda,Chicago,12\nLin,Oslo,8\nMo,Rome,21';
const csvInput = [text('input', 'Delimited data', '', csvSample), files('.csv,.tsv,.txt', false, 'Open data file')];
const getInput = ({ files, input }) => files?.length ? files[0].text() : input;
async function parseJSON(values) {
  const input = await getInput(values);
  return /\.jsonl$/i.test(values.files?.[0]?.name || '') ?
    input.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line)) : JSON.parse(input);
}
const json = (description, run, extra = [], options = {}) => tool(description, [...jsonInput, ...extra], async values => run(await parseJSON(values), values), options);
const jsonOutput = (data, spacing = 2) => {
  const content = JSON.stringify(data, null, spacing);
  return { text: content, files: [download('data.json', content, 'application/json')] };
};
tools['json-formatter'] = json('Pretty-print JSON with the indentation you prefer.', (data, { indent }) => jsonOutput(data, indent === 'Tab' ? '\t' : Number(indent)), [choice('indent', 'Indentation', ['2', '4', 'Tab'])]);
tools['json-minifier'] = json('Remove unnecessary whitespace from valid JSON.', data => jsonOutput(data, 0));
tools['json-validator'] = json('Check whether the input is valid JSON.', data => ({ stats: { Status: 'Valid JSON', Type: Array.isArray(data) ? 'Array' : data === null ? 'Null' : typeof data } }));
tools['json-viewer'] = json('Explore JSON as an expandable tree.', data => ({ tree: data, text: pretty(data) }));
tools['json-studio'] = json('Inspect, search, format and download JSON.', async (data, { query, indent }) => {
  const matches = query.trim() ? await jsonPath(data, query) : null;
  const result = matches ? (matches.length === 1 ? matches[0] : matches) : data;
  return { ...jsonOutput(result, Number(indent)), tree: result };
}, [field('query', 'Path (optional)', '', 'text', { placeholder: '$.items[*].name' }), choice('indent', 'Indentation', ['2', '4'])]);
function sortKeys(data) {
  if (Array.isArray(data)) return data.map(sortKeys);
  if (data && typeof data === 'object') return Object.fromEntries(Object.keys(data).sort().map(key => [key, sortKeys(data[key])]));
  return data;
}
tools['json-sort-keys'] = json('Sort object keys recursively.', data => jsonOutput(sortKeys(data)));
tools['json-diff'] = tool('Compare two JSON documents while ignoring whitespace and object key order.', [
  text('before', 'Original JSON'), text('after', 'Changed JSON'),
], async ({ before, after }) => {
  function normalized(source, label) {
    try { return pretty(sortKeys(JSON.parse(source))); }
    catch (error) { throw new Error(label + ': ' + error.message); }
  }
  const original = normalized(before, 'Original JSON');
  const changed = normalized(after, 'Changed JSON');
  const { diffLines } = await import('diff');
  const parts = diffLines(original, changed);
  return {
    diff: parts,
    stats: {
      Added: parts.reduce((count, part) => count + (part.added ? part.count : 0), 0),
      Removed: parts.reduce((count, part) => count + (part.removed ? part.count : 0), 0),
    },
  };
}, { live: true });
function flat(data, prefix = '', output = Object.create(null)) {
  if (data && typeof data === 'object' && Object.keys(data).length) {
    for (const [key, value] of Object.entries(data)) flat(value, prefix ? prefix + '.' + key : key, output);
  } else output[prefix] = data;
  return output;
}
tools['json-flatten'] = json('Convert nested values into dotted keys.', data => jsonOutput(flat(data)));
tools['json-unflatten'] = json('Rebuild nested objects and arrays from dotted keys.', data => {
  if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('Enter a JSON object with dotted keys.');
  const output = Object.create(null);
  for (const [key, value] of Object.entries(data)) {
    const parts = key.split('.');
    let container = output;
    for (const [i, part] of parts.entries()) {
      if (['__proto__', 'constructor', 'prototype'].includes(part)) throw new Error('Input contains an unsafe property name.');
      if (i === parts.length - 1) {
        if (Object.hasOwn(container, part)) throw new Error(`Conflicting path: ${key}`);
        container[part] = value;
      } else {
        if (!Object.hasOwn(container, part)) container[part] = /^\d+$/.test(parts[i + 1]) ? [] : Object.create(null);
        if (!container[part] || typeof container[part] !== 'object') throw new Error(`Conflicting path: ${key}`);
        container = container[part];
      }
    }
  }
  return jsonOutput(output);
});
tools['json-escape'] = tool('Encode a string as a quoted JSON string.', [text()], ({ input }) => JSON.stringify(input), { live: true });
tools['json-unescape'] = tool('Decode a quoted JSON string into plain text.', [text()], ({ input }) => {
  const output = JSON.parse(input);
  if (typeof output !== 'string') throw new Error('Enter a quoted JSON string.');
  return output;
});
function jsonPath(value, input) {
  const trimmed = input.trim();
  const path = trimmed.startsWith('$') ? trimmed : trimmed.startsWith('[') || trimmed.startsWith('.') ? '$' + trimmed : '$.' + trimmed;
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./jsonpath-worker.js', import.meta.url), { type: 'module' });
    const timeout = setTimeout(() => finish(new Error('This JSONPath query ran out of time.')), 4000);
    function finish(error, matches) {
      clearTimeout(timeout);
      worker.terminate();
      if (error) reject(error);
      else resolve(matches);
    }
    worker.onmessage = ({ data }) => finish(data.error && new Error(data.error), data.matches);
    worker.onerror = () => finish(new Error('The JSONPath worker could not start.'));
    worker.postMessage({ value, path });
  });
}
tools['json-path'] = json('Query JSON with indexes, wildcards, recursive selections and filters.', async (data, { path }) =>
  jsonOutput(await jsonPath(data, path)), [field('path', 'JSONPath', '$')]);
function tsType(value, depth = 0) {
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    const types = [...new Set(value.map(item => tsType(item, depth)))].join(' | ') || 'unknown';
    return `Array<${types}>`;
  }
  if (typeof value !== 'object') return typeof value;
  const pad = '  '.repeat(depth);
  return '{\n' + Object.entries(value).map(([key, val]) => `${pad}  ${/^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key)}: ${tsType(val, depth + 1)};`).join('\n') + `\n${pad}}`;
}
tools['json-to-typescript'] = json('Infer a TypeScript type from an example JSON value.', data => `export type Result = ${tsType(data)};\n`);
tools['json-schema'] = json('Validate a JSON payload against a schema.', async (data, { schema }) => {
  const rule = JSON.parse(schema);
  const { Validator } = await import('@cfworker/json-schema');
  const result = new Validator(rule, '2020-12').validate(data);
  return result.valid ? 'Valid against schema.' : pretty(result.errors);
}, [text('schema', 'JSON Schema', '{"type":"object"}')]);

const delimiter = value => ({ Auto: '', Comma: ',', Tab: '\t', Semicolon: ';', Pipe: '|' })[value];
const delimiters = ['Auto', 'Comma', 'Tab', 'Semicolon', 'Pipe'];
async function parseCSV(values, forced) {
  const { default: Papa } = await import('papaparse');
  const input = await getInput(values);
  if (!input.trim()) throw new Error('Enter delimited data or choose a file.');
  const parsed = Papa.parse(input, { delimiter: forced ?? delimiter(values.delimiter) ?? '', skipEmptyLines: 'greedy' });
  const serious = parsed.errors.filter(error => error.type !== 'Delimiter');
  if (serious.length) throw new Error(serious.map(error => error.message).join(' '));
  return { Papa, headers: parsed.data[0] || [], rows: parsed.data.slice(1), format: parsed.meta.delimiter };
}
function csvTool(description, run, extra = [], forced) {
  return tool(description, [...csvInput, ...(forced === undefined ? [choice('delimiter', 'Delimiter', delimiters)] : []), ...extra], async values => run(await parseCSV(values, forced), values));
}
function csvResult(table, format = ',', more = {}) {
  const value = table.Papa.unparse([table.headers, ...table.rows], { delimiter: format, newline: '\n' });
  const isTsv = format === '\t';
  return { table, text: value, files: [download(isTsv ? 'data.tsv' : 'data.csv', value, isTsv ? 'text/tab-separated-values' : 'text/csv')], ...more };
}
function rowObjects({ headers, rows }) {
  if (new Set(headers).size !== headers.length) throw new Error('Column names must be unique.');
  return rows.map(row => Object.fromEntries(headers.map((key, i) => [key, row[i] ?? ''])));
}
function profiles({ headers, rows }) {
  return headers.map((key, index) => {
    const values = rows.map(row => row[index]?.trim()).filter(Boolean);
    const numeric = values.length > 0 && values.every(value => Number.isFinite(Number(value)));
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    if (numeric) for (const value of values) { min = Math.min(min, Number(value)); max = Math.max(max, Number(value)); sum += Number(value); }
    return [key, numeric ? 'Number' : 'Text', rows.length - values.length, new Set(values).size, numeric ? min : '', numeric ? max : '', numeric ? precision(sum / values.length) : ''];
  });
}
function filterData(table, { filter, sort, reverse, unique, trim }) {
  const rows = trim ? table.rows.map(row => row.map(value => value.trim())) : [...table.rows];
  let filtered = filter ? rows.filter(row => row.some(value => value.toLowerCase().includes(filter.toLowerCase()))) : rows;
  if (unique) filtered = [...new Map(filtered.map(row => [JSON.stringify(row), row])).values()];
  if (sort) {
    const index = table.headers.indexOf(sort);
    if (index < 0) throw new Error('The sort column does not exist.');
    filtered.sort((a, b) => (a[index] || '').localeCompare(b[index] || '', undefined, { numeric: true }) * (reverse ? -1 : 1));
  }
  return { ...table, rows: filtered };
}
const filterFields = [field('filter', 'Search cells'), field('sort', 'Sort column name'), toggle('reverse', 'Sort descending'), toggle('trim', 'Trim cells'), toggle('unique', 'Remove identical rows')];
tools['csv-studio'] = csvTool('Explore and filter a table, then export the edited data.', (table, options) => {
  const next = filterData(table, options);
  const result = csvResult(next, table.format, { stats: { Rows: next.rows.length, Columns: table.headers.length } });
  result.files.push(download('data.json', pretty(rowObjects(next)), 'application/json'));
  return result;
}, filterFields);
tools['csv-cleaner'] = csvTool('Trim cells, remove duplicate rows and filter a table.', (table, options) => csvResult(filterData(table, options), table.format), filterFields.map(item => ({ ...item, value: ['trim', 'unique'].includes(item.id) ? true : item.value })));
tools['csv-sort-filter'] = tools['csv-studio'];
tools['csv-formatter'] = csvTool('Normalize quoting and line endings in delimited data.', table => csvResult(table, table.format));
tools['csv-validator'] = csvTool('Check row widths and duplicate column names.', ({ headers, rows }) => ({
  stats: { Rows: rows.length, Columns: headers.length, 'Duplicate headers': headers.length - new Set(headers).size },
  table: { headers: ['Row', 'Expected cells', 'Actual cells'], rows: rows.flatMap((row, i) => row.length === headers.length ? [] : [[i + 2, headers.length, row.length]]) },
}));
tools['csv-analyzer'] = csvTool('Profile each column with types, missing values and numeric summaries.', table => ({ table: { headers: ['Column', 'Type', 'Missing', 'Unique', 'Minimum', 'Maximum', 'Mean'], rows: profiles(table) } }));
tools['csv-missing'] = csvTool('Count missing values per column.', table => ({ table: { headers: ['Column', 'Missing', 'Percentage'], rows: profiles(table).map(([key, , missing]) => [key, missing, `${precision(100 * missing / (table.rows.length || 1))}%`]) } }));
tools['csv-duplicates'] = csvTool('Find repeated rows and download a deduplicated copy.', table => {
  const unique = filterData(table, { unique: true });
  return csvResult(unique, table.format, { stats: { 'Duplicate rows': table.rows.length - unique.rows.length, 'Unique rows': unique.rows.length } });
});
tools['csv-split-column'] = csvTool('Split one column into several columns on a literal separator.', (table, { column, separator }) => {
  const index = table.headers.indexOf(column);
  if (index < 0 || !separator) throw new Error('Enter an existing column and a separator.');
  const parts = table.rows.map(row => (row[index] || '').split(separator));
  const count = parts.reduce((max, value) => Math.max(max, value.length), 1);
  const headers = [...table.headers.slice(0, index), ...Array.from({ length: count }, (_, i) => `${column}_${i + 1}`), ...table.headers.slice(index + 1)];
  const rows = table.rows.map((row, i) => [...row.slice(0, index), ...Array.from({ length: count }, (_, j) => parts[i][j] || ''), ...row.slice(index + 1)]);
  return csvResult({ ...table, headers, rows }, table.format);
}, [field('column', 'Column name'), field('separator', 'Split on', ' ')]);
tools['csv-merge-columns'] = csvTool('Join selected columns into a new column.', (table, { columns, separator, title }) => {
  const indexes = columns.split(',').map(name => table.headers.indexOf(name.trim()));
  if (!title || indexes.some(index => index < 0)) throw new Error('Enter existing column names and a name for the result.');
  return csvResult({ ...table, headers: [...table.headers, title], rows: table.rows.map(row => [...row, indexes.map(index => row[index] ?? '').join(separator)]) }, table.format);
}, [field('columns', 'Column names, separated by commas'), field('separator', 'Join with', ' '), field('title', 'New column name', 'Combined')]);
tools['csv-to-json'] = csvTool('Convert CSV records to a JSON array.', table => jsonOutput(rowObjects(table)));
tools['json-to-csv'] = json('Convert an array of JSON objects into a CSV table.', async values => {
  const { default: Papa } = await import('papaparse');
  const table = objectTable(values);
  return csvResult({ ...table, Papa });
});
function objectTable(values) {
  if (!Array.isArray(values) || values.some(value => !value || typeof value !== 'object' || Array.isArray(value))) throw new Error('Enter a JSON array of objects.');
  const headers = [...new Set(values.flatMap(Object.keys))];
  const rows = values.map(object => headers.map(key => typeof object[key] === 'object' && object[key] !== null ? JSON.stringify(object[key]) : object[key] ?? ''));
  return { headers, rows };
}
tools['tsv-to-csv'] = csvTool('Convert tab-separated text to CSV.', table => csvResult(table), [], '\t');
tools['csv-to-tsv'] = csvTool('Convert CSV to tab-separated text.', table => csvResult(table, '\t'), [], ',');
tools['csv-delimiter-converter'] = csvTool('Change the delimiter without altering cell values.', (table, values) => csvResult(table, delimiter(values.target)), [choice('target', 'Output delimiter', delimiters.slice(1))]);
tools['csv-chart'] = csvTool('Graph a numeric column using a bar, line, scatter or histogram view.', (table, { column, label, mode }) => {
  const index = column ? table.headers.indexOf(column) : table.headers.findIndex((_, i) => table.rows.some(row => row[i]?.trim() && Number.isFinite(Number(row[i]))));
  if (index < 0) throw new Error('Choose a numeric column.');
  const labelIndex = label ? table.headers.indexOf(label) : 0;
  const points = table.rows.flatMap((row, i) => row[index]?.trim() && Number.isFinite(Number(row[index])) ? [[row[labelIndex] || String(i + 1), Number(row[index])]] : []);
  if (!points.length) throw new Error('The selected column has no numbers.');
  if (mode === 'Histogram') {
    const range = points.reduce(([min, max], [, value]) => [Math.min(min, value), Math.max(max, value)], [Infinity, -Infinity]);
    const width = (range[1] - range[0]) / 10 || 1;
    const bins = Array.from({ length: 10 }, (_, i) => [String(precision(range[0] + i * width)), 0]);
    for (const [, value] of points) bins[Math.min(9, Math.floor((value - range[0]) / width))][1]++;
    return { chart: { mode: 'Bar', points: bins, label: table.headers[index] } };
  }
  return { chart: { mode, points: points.slice(0, 150), label: table.headers[index] } };
}, [field('column', 'Numeric column (optional)'), field('label', 'Label column (optional)'), choice('mode', 'Chart type', ['Bar', 'Line', 'Scatter', 'Histogram', 'Pie'])]);

const sqlFields = [field('table', 'Table name', 'records')];
function sqlIdentifier(key) { return '"' + String(key).replaceAll('"', '""') + '"'; }
function sqlLiteral(value) {
  if (value == null) return 'NULL';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return "'" + String(value).replaceAll("'", "''") + "'";
}
function toSQL({ headers, rows }, { table }) {
  if (!headers.length || !rows.length) throw new Error('Add at least one record.');
  const output = `INSERT INTO ${sqlIdentifier(table)} (${headers.map(sqlIdentifier).join(', ')}) VALUES\n${rows.map(row => '  (' + headers.map((_, i) => sqlLiteral(row[i])).join(', ') + ')').join(',\n')};`;
  return { text: output, files: [download('insert.sql', output, 'text/plain')] };
}
tools['csv-to-sql'] = csvTool('Generate SQL INSERT statements from CSV records.', toSQL, sqlFields);
tools['json-to-sql'] = json('Generate SQL INSERT statements from JSON objects.', (data, values) => toSQL(objectTable(data), values), sqlFields);
tools['sql-insert-generator'] = tools['csv-to-sql'];
tools['sql-in-clause'] = tool('Quote a list of values for a SQL IN expression.', [text(), toggle('numeric', 'Treat values as numbers')], ({ input, numeric }) => {
  const values = input.split(/[\n,]/).map(value => value.trim()).filter(Boolean);
  if (!values.length) throw new Error('Enter at least one value.');
  if (numeric && values.some(value => !Number.isFinite(Number(value)))) throw new Error('Enter only numeric values in numeric mode.');
  return 'IN (' + values.map(value => sqlLiteral(numeric ? Number(value) : value)).join(', ') + ')';
});
export const mockNames = ['Ada Brooks', 'Lin Chen', 'Mo Patel', 'Avery Reed', 'Maya Khan', 'Jules Rivera', 'Noah Ellis', 'Sana Park', 'Remy Singh', 'Rafa Silva'];
function mockRecords(count, fields) {
  const columns = fields.split(',').map(key => key.trim()).filter(Boolean);
  if (!columns.length) throw new Error('Enter column names.');
  return Array.from({ length: count }, (_, i) => {
    const name = mockNames[i % mockNames.length];
    const generators = { id: i + 1, name, email: name.toLowerCase().replaceAll(' ', '.') + (i + 1) + '@example.test', active: i % 3 !== 0, number: i * 7 % 101, date: new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10) };
    return Object.fromEntries(columns.map(key => [key, Object.hasOwn(generators, key.toLowerCase()) ? generators[key.toLowerCase()] : `${key} ${i + 1}`]));
  });
}
for (const id of ['mock-data-generator', 'mock-json', 'mock-csv']) {
  tools[id] = tool('Generate local sample records for tests or demos.', [field('columns', 'Columns', 'id,name,email,active'), number('count', 'Records', 10, { min: 1, max: 10000 }), choice('format', 'Output format', ['JSON', 'CSV'], id === 'mock-csv' ? 'CSV' : 'JSON')], async ({ count, columns, format }) => {
    const values = mockRecords(count, columns);
    if (format === 'JSON') return jsonOutput(values);
    const { default: Papa } = await import('papaparse');
    return csvResult({ ...objectTable(values), Papa });
  });
}

export function statistics(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, value) => acc + value, 0);
  const mean = sum / sorted.length;
  const squared = sorted.reduce((acc, value) => acc + (value - mean) ** 2, 0);
  const percentile = percent => {
    const index = (sorted.length - 1) * (percent / 100);
    const lower = Math.floor(index);
    return sorted[lower] + (index - lower) * (sorted[Math.ceil(index)] - sorted[lower]);
  };
  return { sum, mean, squared, sorted, percentile };
}
for (const id of ['statistics-calculator', 'standard-deviation', 'percentile-calculator']) {
  tools[id] = tool('Compute descriptive statistics for a list of numbers.', [text('input', 'Numbers', '', '8, 12, 21, 24, 40'), ...(id === 'percentile-calculator' ? [number('percent', 'Percentile', 90, { min: 0, max: 100 })] : [])], ({ input, percent }) => {
    const list = parseList(input);
    const { sum, mean, squared, sorted, percentile } = statistics(list);
    const stats = id === 'percentile-calculator' ? { Percentile: percent, Value: percentile(percent) } : {
      Count: list.length, Sum: sum, Mean: mean, Median: percentile(50), Minimum: sorted[0], Maximum: sorted.at(-1),
      'Population SD': Math.sqrt(squared / list.length), 'Sample SD': list.length > 1 ? Math.sqrt(squared / (list.length - 1)) : '—',
    };
    return { stats: Object.fromEntries(Object.entries(stats).map(([key, value]) => [key, typeof value === 'number' ? precision(value) : value])) };
  });
}
