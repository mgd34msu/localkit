// Data tools. Tables worked out by hand, SQL run in SQLite, distances from the haversine formula in Python.
import assert from 'node:assert/strict';
import { areas, json, near, sqlRows, treeText, yaml } from '../compare.mjs';
import { samePixels } from '../images.mjs';

const people = [
  ['Ada Lovelace', 'London', '8'],
  ['Lin Chen', 'Oslo', '12'],
  ['Lin Chen', 'Oslo', '12'],
  ['Mo Bell', '', '4'],
];
const unique = [people[0], people[1], people[3]];
const guests = [
  ['Ada', 'London', '9'],
  ['Bo', 'Oslo', '7'],
];
const server = { server: { host: '127.0.0.1', port: 8080 }, ui: { theme: 'dark' } };
const graph = {
  project: 'LocalKit',
  owner: { name: 'Ada', team: 'core' },
  features: ['offline', 'fast', 'private'],
  limits: { fileMB: 25, tools: 549 },
};

export const exact = {
  'csv-studio': { stats: { Rows: '4', Columns: '3' }, table: people, text: 'Name,City,Score\nAda Lovelace,London,8\nLin Chen,Oslo,12\nLin Chen,Oslo,12\nMo Bell,,4' },
  'csv-cleaner': { table: unique },
  'csv-duplicates': { stats: { 'Duplicate rows': '1', 'Unique rows': '3' }, table: unique },
  'csv-split-column': {
    table: [['Ada', 'Lovelace', 'London', '8'], ['Lin', 'Chen', 'Oslo', '12'], ['Lin', 'Chen', 'Oslo', '12'], ['Mo', 'Bell', '', '4']],
  },
  'csv-merge-columns': { table: people.map((row) => [...row, `${row[0]} ${row[1]}`]) },
  'csv-to-json': { text: json(people.map(([Name, City, Score]) => ({ Name, City, Score }))) },
  'json-to-csv': { table: [['Ada', '8'], ['Lin', '12']] },
  'tsv-to-csv': { table: [['Ada', '8'], ['Lin', '12']] },
  'csv-to-tsv': { table: people },
  'csv-delimiter-converter': { table: people },
  'csv-formatter': { table: people },
  'csv-pivot': {
    stats: { Groups: '3', 'Pivot values': '1' },
    table: [['Ada Lovelace', '8'], ['Lin Chen', '24'], ['Mo Bell', '4']],
  },
  'csv-transpose': {
    stats: { 'New rows': '2', 'New columns': '5' },
    table: ['City', 'Score'].map((name, i) => [name, ...people.map((row) => row[i + 1])]),
    text: ['Name', 'City', 'Score'].map((name, i) => [name, ...people.map((row) => row[i])].join()).join('\n'),
  },
  'csv-unpivot': {
    stats: { 'Output rows': '8' },
    table: people.flatMap(([name, city, score]) => [[name, 'City', city], [name, 'Score', score]]),
  },
  'csv-to-ddl': {
    stats: { Columns: '3' },
    async text(text) {
      assert.deepEqual((await sqlRows(text, 'SELECT * FROM data')).map((row) => row.map(String)), people.slice(0, 3));
      assert.deepEqual(await sqlRows(text, "SELECT name, type FROM pragma_table_info('data')"), [['Name', 'TEXT'], ['City', 'TEXT'], ['Score', 'DOUBLE PRECISION']]);
    },
  },
  'sql-insert-generator': {
    text: async (text) => assert.deepEqual(await sqlRows('CREATE TABLE records (Name, City, Score);' + text, 'SELECT * FROM records'), people),
  },
  'outlier-detector': {
    input: { input: 'Name,Score\na,10\nb,12\nc,11\nd,13\ne,12\nf,95\ng,11\nh,10', column: 'Score' },
    stats: { Rows: '8', Outliers: '1', Method: 'IQR' },
    // Quartiles 10.75 and 12.25. The value lies 83.5 above the median of 11.5.
    table: [['7', '95', 83.5 / 1.5]],
    files: {
      'clean.csv': (bytes) => assert.equal(bytes.toString().trim().replaceAll('\r', ''), 'Name,Score\na,10\nb,12\nc,11\nd,13\ne,12\ng,11\nh,10'),
      'outliers.csv': (bytes) => assert.match(bytes.toString(), /^Name,Score.*\r?\nf,95.*\s*$/),
    },
  },
  'csv-sort-filter': {
    stats: { Rows: '2', Columns: '3' },
    table: [people[1], people[2]],
    text: 'Name,City,Score\nLin Chen,Oslo,12\nLin Chen,Oslo,12',
    files: {
      'data.csv': /^Name,City,Score\r?\nLin Chen,Oslo,12\r?\nLin Chen,Oslo,12\s*$/,
      'data.json': json(Array(2).fill({ Name: 'Lin Chen', City: 'Oslo', Score: '12' })),
    },
  },
  'csv-join': {
    stats: { 'Output rows': '3', How: 'Left' },
    table: [['Ada', 'Chicago', '12', 'Paris'], ['Lin', 'Oslo', '8', ''], ['Mo', 'Rome', '21', 'Rome']],
  },
  'json-studio': { text: '"Ada"' },
  'json-viewer': { text: json([{ name: 'Ada', score: 8 }, { name: 'Lin', score: 12 }]) },
  'json-formatter': { text: '[\n  {\n    "name": "Ada",\n    "score": 8\n  },\n  {\n    "name": "Lin",\n    "score": 12\n  }\n]' },
  'json-diff': [
    { stats: { Added: '0', Removed: '0' }, text: json({ name: 'Ada', score: 5 }) },
    {
      input: { before: '{"name":"Ada","score":5}', after: '{"score":6,"name":"Ada"}' },
      stats: { Added: '1', Removed: '1' },
      text: /^\{\s*"name": "Ada",\s*"score": 5\s*"score": 6\s*\}$/,
    },
  ],
  'ndjson-filter': { stats: { Records: '3', Kept: '1' }, text: '{"name":"Lin","score":12}\n' },
  'jsonc-formatter': {
    lines: ['  // application settings'],
    text: (text) => assert.deepEqual(JSON.parse(text.replace(/^\s*\/\/.*$/gm, '')), { name: 'LocalKit', features: ['fast', 'offline'] }),
  },
  'yaml-studio': { text: yaml({ name: 'fixture', items: ['one', 'two'], count: 2 }) },
  'toml-converter': { text: json({ title: 'fixture', count: 3, owner: { name: 'Ada' } }) },
  'ini-converter': { text: json(server) },
  // Bytes written by hand from the MessagePack and CBOR specifications
  'msgpack-viewer': { stats: { Bytes: '17' }, text: json({ name: 'Ada', score: 9 }) },
  'cbor-viewer': { stats: { Bytes: '17' }, text: json({ name: 'Ada', score: 9 }) },
  // Three rows with the headings
  'spreadsheet-studio': { stats: { Sheets: '1', 'Selected sheet': 'Data', Rows: '3', Columns: '3' }, table: guests },
  'sqlite-viewer': { stats: { Tables: '1', 'Table list': 'people', Rows: '2' }, table: guests },
  'parquet-viewer': { stats: { Rows: '2', Columns: '3' }, table: guests },
  'avro-inspector': {
    stats: { Records: '2', 'Schema type': 'record' },
    text: json([{ name: 'Ada', age: 37, active: true }, { name: 'Bo', age: 5, active: false }]),
  },
  'bson-viewer': { stats: { Keys: '4' }, text: json({ name: 'Ada', age: 37, score: 9.5, admin: true }) },
  'geojson-studio': {
    input: {
      input: JSON.stringify({
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[10, 50], [14, 50], [14, 53], [10, 53], [10, 50]]] } },
          { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [11, 51] } },
        ],
      }),
    },
    stats: { Features: '2', Coordinates: '6', Bounds: '50.0000,10.0000 to 53.0000,14.0000' },
    pictures(picture) {
      const [outline] = areas(picture, '#87d8d2', 60);
      const [point] = areas(picture, '#d3f578', 40);
      near((point.left + point.right) / 2, outline.left + (outline.right - outline.left) / 4, 3, 'east');
      near((point.top + point.bottom) / 2, outline.top + ((outline.bottom - outline.top) * 2) / 3, 3, 'south');
    },
  },
  'gpx-analyzer': {
    // (51.5, -0.12) to (51.501, -0.119) on a globe of 6371 km
    stats: { Points: '2', 'Distance (km)': /^0\.13097969/, 'Elevation gain (m)': '3', 'Elevation loss (m)': '0', Duration: '1 min', Start: '2026-01-01T09:00:00Z', End: '2026-01-01T09:01:00Z' },
    pictures(picture) {
      // The line is thin, so how the browser smooths it decides whether its pixels touch each other.
      const parts = areas(picture, '#d3f578', 40, 1), most = (side) => Math.max(...parts.map((part) => part[side])), least = (side) => Math.min(...parts.map((part) => part[side]));
      assert.ok(most('right') - least('left') > picture.size[0] * 0.8 && most('bottom') - least('top') > picture.size[1] * 0.6);
      assert.ok(parts.reduce((sum, part) => sum + part.pixels, 0) > picture.size[0] * 0.8, 'Gaps in the line');
    },
  },
  'word-cloud-generator': {
    input: { input: 'apple apple apple banana banana cherry' },
    stats: { 'Unique words': '3', Placed: '3', Shown: '3' },
    table: [['apple', '3'], ['banana', '2'], ['cherry', '1']],
    pictures(picture, { shown }) {
      const heights = ['#87d8d2', '#f2ada6', '#a5bcff'].map((colour) => {
        const letters = areas(picture, colour, 40);
        return Math.max(...letters.map((letter) => letter.bottom - letter.top));
      });
      assert.ok(heights[0] > heights[1] && heights[1] > heights[2], `Word heights ${heights}`);
      samePixels(shown.files[0].bytes, picture.bytes);
    },
  },
  'sankey-generator': {
    stats: { Sources: '4', Targets: '3', Links: '4', 'Total flow': '73' },
    table: [['CSV uploads', '42'], ['PDF imports', '17'], ['image scans', '9'], ['web forms', '5']],
    pictures(picture) {
      const flows = { '#d3f578': [42, 47], '#87d8d2': [17, 17], '#f2ada6': [9, 9], '#a5bcff': [5] };
      const bars = Object.entries(flows).flatMap(([colour, sums]) => {
        const found = areas(picture, colour, 12, 200).sort((a, b) => a.left - b.left);
        assert.equal(found.length, sums.length, 'Bars in ' + colour);
        return found.map((bar, i) => (bar.bottom - bar.top + 1) / sums[i]);
      });
      for (const scale of bars) near(scale / bars[0], 1, 0.06, 'Height of a bar against its flow');
    },
  },
  'json-graph-viewer': {
    stats: { Nodes: '12', Depth: '2' },
    tree: treeText(graph),
    pictures(picture) {
      const nodes = ['#f2d982', '#87d8d2', '#d3f578'].map((colour) => areas(picture, colour, 24, 40).length);
      assert.deepEqual(nodes, [8, 3, 1]);
    },
  },
  'sql-playground': { stats: { Tables: 'data', 'Result rows': '2' }, text: 'name\tcity\tscore\nAda\tLondon\t9\nBo\tOslo\t7' },
  'csv-analyzer': { table: [['Name', 'Text', '0', '3', '', '', ''], ['City', 'Text', '1', '2', '', '', ''], ['Score', 'Number', '0', '3', '4', '12', '9']] },
  'csv-missing': { table: [['Name', '0', '0%'], ['City', '1', '25%'], ['Score', '0', '0%']] },
  'duckdb-explorer': [
    {
      stats: { Engine: 'DuckDB (WASM)', Tables: 'data', 'Result rows': '2', Columns: '3' },
      table: guests,
      files: { 'duckdb-result.csv': /^name,city,score\r?\nAda,London,9\r?\nBo,Oslo,7\s*$/ },
    },
    {
      input: {
        files: ['data.csv', 'rows.json', 'rows.jsonl', 'sample.parquet'],
        query: 'SELECT name, city, zip, id, (SELECT count(*) FROM sample) AS n FROM data JOIN rows USING (name) JOIN rows_2 USING (name) ORDER BY name',
      },
      stats: { Engine: 'DuckDB (WASM)', Tables: 'data, rows, rows_2, sample', 'Result rows': '2', Columns: '5' },
      table: [['Ada', 'London', '00501', '9007199254740993', '2'], ['Bo', 'Oslo', '', '2', '2']],
      files: { 'duckdb-result.csv': 'name,city,zip,id,n\nAda,London,00501,9007199254740993,2\nBo,Oslo,,2,2\n' },
    },
  ],
};
