// The tools in src/tools/data.js and the shared modules that read their data.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { plainData } from '../../src/shared/binary-records.js';
import { formatYAML, readTOML } from '../../src/shared/config-text.js';
import { emptyObject, objectFrom, packOrder, unpackOrder } from '../../src/shared/key-order.js';
import { parseJSON, parseYAML, parseYAMLDocuments, readNumberList, stringifyJSON, withoutGroups } from '../../src/shared/numbers.js';
import { repeatedKeys } from '../../src/shared/repeated-keys.js';
import { resultNotes } from '../../src/shared/results.js';
import { oneStop, reasonOf } from '../../src/shared/studio.js';
import { readTable } from '../../src/shared/table-files.js';
import { gpxTime, placeWords, tools } from '../../src/tools/data.js';
import { processorTime } from './processor-time.mjs';
import { tools as developer } from '../../src/tools/developer.js';
import { tools as devkit } from '../../src/tools/devkit.js';
import { tools as homelab } from '../../src/tools/homelab.js';
import { tools as security } from '../../src/tools/security.js';

async function run(id, values = {}) {
  const tool = [tools, developer, devkit, homelab, security].map((set) => set[id]).find(Boolean);
  const defaults = Object.fromEntries(tool.fields.map((field) => [field.id, field.type === 'files' ? undefined : field.value]));
  const result = await tool.run({ ...defaults, ...values }, {});
  return typeof result === 'string' ? { text: result } : result;
}
const tight = (text) => text.replace(/\s+/g, '');

test('data 5: objects keep their keys in the order in which they were added', () => {
  const object = objectFrom([['b', 1], ['200', 2], ['100', 3], ['__proto__', 4]]);
  assert.equal(JSON.stringify(object), '{"b":1,"200":2,"100":3,"__proto__":4}');
  object.last = 5;
  delete object[200];
  object[200] = 6;
  object.b = 7;
  assert.deepEqual(Object.entries(object), [['b', 7], ['100', 3], ['__proto__', 4], ['last', 5], ['200', 6]]);
  assert.deepEqual(Object.keys({ ...emptyObject() }), []);
  // Plain objects do where they have the same order anyway.
  assert.doesNotThrow(() => structuredClone(objectFrom([['1', 1], ['20', 2], ['b', 3]])));
  const data = { list: [object], plain: { a: 1 } }, sent = structuredClone(packOrder(data));
  assert.equal(JSON.stringify(unpackOrder(sent)), JSON.stringify(data));
  const plain = { a: [1, { b: 2 }] };
  assert.equal(packOrder(plain).data, plain);
});

test('data 5: parseJSON keeps the order of keys that are whole numbers', () => {
  for (const text of [
    '{"default":0,"404":1,"200":2}', '{"a":{"2":[{"x":1,"1":2,"0":3}]},"9":{"8":1,"7":2}}', '{"x":"\\"404\\": 1","2024":"7: \\\\","2023":1}', '{"01":1,"1":2,"0":3}',
    '{"x":1,"5":12345678901234567890,"4":0.12345678901234567890}', '{"4294967295":1,"4294967294":2}', '{"200":1,"404":2,"default":3}', '{"b":1,"99999999999999999999":2,"1":3}',
  ]) assert.equal(stringifyJSON(parseJSON(text, { exact: true })), text);
  assert.equal(stringifyJSON(parseJSON('{"b":1,"2":1.50,"1":1e3}', { written: true })), '{"b":1,"2":1.50,"1":1e3}');
  assert.equal(stringifyJSON(parseJSON('{"b" : 1, "2"\n: 1, "1":1, "2":3}')), '{"b":1,"2":3,"1":1}');
  assert.equal(parseJSON('{"b":1,"2":1,"1":1}').hasOwnProperty('2'), true);
  assert.throws(() => parseJSON('{"b":1,"2":1,"1":}'), (error) => { try { JSON.parse('{"b":1,"2":1,"1":}'); } catch (own) { return error.message === own.message; } });
});

test('data 5: YAML keeps the order of such keys, also behind references', async () => {
  assert.equal(JSON.stringify(await parseYAML('b: 1\n2024: &y {z: 1, 5: 2, 4: 3}\n2023: *y\nl: [{q: 1, 1: 2}]')), '{"b":1,"2024":{"z":1,"5":2,"4":3},"2023":{"z":1,"5":2,"4":3},"l":[{"q":1,"1":2}]}');
  assert.equal(JSON.stringify(await parseYAML('base: &b {z: 1, 5: 2}\nuse:\n  n: 0\n  <<: *b\n  3: 4', { merge: true })), '{"base":{"z":1,"5":2},"use":{"n":0,"z":1,"5":2,"3":4}}');
  const { documents, data } = await parseYAMLDocuments('b: 1 # one\n2: 1\n1: 2\n');
  assert.equal(JSON.stringify(data), '[{"b":1,"2":1,"1":2}]');
  assert.equal(String(documents[0]), 'b: 1 # one\n2: 1\n1: 2\n');
});

test('data 5: tools keep the order of the columns and keys', async () => {
  const text = async (id, values) => (await run(id, values)).text;
  const answers = '{"responses":{"default":0,"404":1,"200":2}}';
  assert.equal(await text('json-to-csv', { input: '[{"Region":"North","2024":120,"2023":95}]' }), 'Region,2024,2023\nNorth,120,95');
  assert.equal(tight(await text('json-formatter', { input: answers })), answers);
  assert.equal(await text('json-minifier', { input: answers }), answers);
  assert.equal(tight(await text('json-studio', { input: answers })), answers);
  assert.equal(tight(await text('csv-to-json', { input: 'Region,2024,2023\nN,1,2' })), '[{"Region":"N","2024":"1","2023":"2"}]');
  const studio = await run('csv-studio', { input: 'Region,2024,2023\nN,1,2' });
  assert.equal(tight(await studio.files[1].blob.text()), '[{"Region":"N","2024":"1","2023":"2"}]');
  assert.equal(tight(await text('json-flatten', { input: '{"b":{"x":1},"2":[5],"1":0}' })), '{"b.x":1,"2.0":5,"1":0}');
  assert.equal(tight(await text('json-unflatten', { input: '{"b.x":1,"b.2":5,"b.1":0,"7":1,"6":1}' })), '{"b":{"x":1,"2":5,"1":0},"7":1,"6":1}');
  assert.match(await text('json-to-sql', { input: '[{"b":1,"2024":2,"2023":3}]' }), /\("b", "2024", "2023"\)/);
  assert.match(await text('mock-csv', { columns: 'name,2024,2023', count: 1, format: 'CSV' }), /^name,2024,2023/);
  assert.equal(await text('yaml-json', { mode: 'JSON to YAML', input: '{"b":1,"2024":{"z":1,"3":2,"1":3},"2023":2}' }), 'b: 1\n"2024":\n  z: 1\n  "3": 2\n  "1": 3\n"2023": 2\n');
  assert.equal(tight(await text('yaml-json', { mode: 'YAML to JSON', input: 'b: 1\n2024: {z: 1, 3: 2, 1: 3}\n2023: 2' })), '{"b":1,"2024":{"z":1,"3":2,"1":3},"2023":2}');
  assert.equal(tight(await text('ini-converter', { input: '[b]\nx=1\n3=2\n1=3\n[2024]\na=1\n[2023]\na=2' })), '{"b":{"x":1,"3":2,"1":3},"2024":{"a":1},"2023":{"a":2}}');
});

test('data 5: TOML keeps the order of such keys', async () => {
  const json = async (input) => tight((await run('toml-converter', { mode: 'TOML to JSON', input })).text);
  assert.equal(await json('b = 1\n2024 = 1 # 5 = 6\n"2023" = "2022 = 1"\n[y.2]\n9 = {z = 1, 8 = 1.5, 7 = [1.5]}\n[y.1]\nx.4 = 1979-05-27T07:32:00.123456Z\nx.3 = 0.12345678901234567890'),
    '{"b":1,"2024":1,"2023":"2022=1","y":{"2":{"9":{"z":1,"8":1.5,"7":[1.5]}},"1":{"x":{"4":"1979-05-27T07:32:00.123456Z","3":0.12345678901234567890}}}}');
  assert.equal((await run('toml-converter', { mode: 'JSON to TOML', input: '{"b":1,"2024":2,"2023":3,"t":{"z":1,"2":1,"1":1}}' })).text, 'b = 1\n2024 = 2\n2023 = 3\n\n[t]\nz = 1\n2 = 1\n1 = 1\n');
  await assert.rejects(run('toml-converter', { mode: 'TOML to JSON', input: '2024 = 1\n2024 = 2' }), /redefine/);
});

test('data 9: the comma behind an entry is no change in JSON Diff', async () => {
  const added = await run('json-diff', { before: '{"a":1,"b":2}', after: '{"a":1,"b":2,"c":3}' });
  assert.deepEqual(added.stats, { Added: 1, Removed: 0 });
  assert.equal(added.diff.map((part) => part.value).join(''), '{\n  "a": 1,\n  "b": 2,\n  "c": 3\n}');
  assert.deepEqual(added.diff.filter((part) => part.added).map((part) => part.value), ['  "c": 3\n']);
  const removed = await run('json-diff', { before: '{"list":[1,2,3],"z":"x,"}', after: '{"list":[1,2],"z":"x"}' });
  assert.deepEqual(removed.stats, { Added: 1, Removed: 2 });
  assert.deepEqual(removed.diff.filter((part) => part.removed).map((part) => part.value), ['    3\n', '  "z": "x,"\n']);
  assert.deepEqual((await run('json-diff', { before: '[1]', after: '[1,[2]]' })).stats, { Added: 3, Removed: 0 });
});

test('data 10: a transposed table starts with the first column, and twice gives the table again', async () => {
  const input = 'Name,City\nAda,Rome\nLin,Oslo';
  const once = await run('csv-transpose', { input });
  assert.equal(once.text, 'Name,Ada,Lin\nCity,Rome,Oslo');
  assert.equal(await once.files[0].blob.text(), once.text);
  assert.deepEqual(once.stats, { 'New rows': 1, 'New columns': 3 });
  assert.equal((await run('csv-transpose', { input: once.text })).text, input);
  assert.equal((await run('csv-transpose', { input: 'Name\nAda\nLin' })).text, 'Name,Ada,Lin');
  assert.equal((await run('csv-transpose', { input: 'Preis;x\n1,5;2' })).text, 'Preis;1,5\nx;2');
});

test('data 1: amounts with thousands separators are numbers for SQL', async () => {
  const read = async (text, name = 'amt.csv') => readTable(new File([text], name));
  const amounts = await read('Region,Amount\nNorth,"1,250.50"\nSouth,"2,000.00"\nNorth,99.90\nEast,');
  assert.equal(amounts.columns[1].type, 'REAL');
  assert.deepEqual(amounts.columns[1].values, [1250.5, 2000, 99.9, null]);
  assert.deepEqual(amounts.notes, ['amt.csv: commas were read as thousands separators in Amount, so 1,250.50 is 1250.50.']);
  const long = await read('id\n"9,007,199,254,740,993"\n5');
  assert.deepEqual([long.columns[0].type, long.columns[0].values], ['INTEGER', [9007199254740993n, 5]]);
  // Columns that stay text say which cells SUM() gets wrong. SQLite 3 gives these numbers for sum('1,250.50') and so on.
  for (const [cells, note] of [
    [['"1,250.50"', 'n/a', '3'], 'a.csv: v is text because of n/a. SUM() and other calculations read 1,250.50 as 1.'],
    [['$5', '$6'], 'a.csv: v is text because of $5. SUM() and other calculations read $5 as 0.'],
    [['"0,5"', '"1,250"'], 'a.csv: v is text because of 0,5. SUM() and other calculations read 0,5 as 0.'],
    [['"1.250,00"', '7'], 'a.csv: v is text because of 1.250,00. SUM() and other calculations read 1.250,00 as 1.25.'],
  ]) {
    const { columns, notes } = await read('v\n' + cells.join('\n'), 'a.csv');
    assert.equal(columns[0].type, 'TEXT');
    assert.deepEqual(notes, [note]);
  }
  for (const cells of [['00501', '10001'], ['12', 'n/a'], ['+15551234567', '+15551234568'], ['"1,2,3"', '"4,5"'], ['Ada', 'Lin', 'costs', '$5'], ['2024-01-05', '2024-01-06'], ['5%', '6%']]) {
    assert.deepEqual((await read('v\n' + cells.join('\n'))).notes, [], cells.join());
  }
  assert.equal((await read('Art;Preis\na;1,50\nb;0,35\nc;1.250,00')).columns[1].values.reduce((sum, value) => sum + value), 1251.85);
});

test('data 4: a pasted column of amounts is one number per line', async () => {
  const { stats, note } = await run('statistics-calculator', { input: '1,234.50\n2,000.00\n875.25' });
  assert.deepEqual([stats.Count, stats.Sum, stats.Mean, stats.Median, stats.Minimum], [3, 4109.75, 1369.91666667, 1234.5, 875.25]);
  assert.match(note, /^Commas were read as thousands separators: 1,234\.50 is 1234\.50\./);
  assert.equal((await run('percentile-calculator', { input: '1,000\t3,000\t2,000', percent: 50 })).stats.Value, 2000);
  for (const [input, expected] of [
    ['8, 12, 21, 24, 40', [8, 12, 21, 24, 40]], ['100,200,300', [100, 200, 300]], ['1,2,3\n4,5,6', [1, 2, 3, 4, 5, 6]], ['1,234, 5,678', [1, 234, 5, 678]], ['-1,234;+2,000', [-1234, 2000]],
    ['1,234\n5,67', [1, 234, 5, 67]], ['12,34,567 1', [1234567, 1]],
  ]) assert.deepEqual(readNumberList(input).numbers, expected, input);
  assert.equal(readNumberList('100,200,300').note, undefined);
  assert.equal(readNumberList('1,234.50').note, 'Commas were read as separators between numbers: 1,234.50 is 1 and 234.50. Leave them out if they stand between thousands.');
  assert.deepEqual(readNumberList('9,007,199,254,740,993\n1', { long: true }).numbers, [9007199254740993n, 1]);
  for (const input of ['', '1, x', '1,234\nx', '1,234 Infinity']) assert.throws(() => readNumberList(input), /Enter a list of numbers/, input);
  assert.equal(withoutGroups('1,23'), '1,23');
});

test('data 2: every word gets a place in the word cloud, and none covers another', () => {
  // The width of a letter is about .6 of its size.
  const list = (count, size, length) => Array.from({ length: count }, (_, i) => { const word = 'abcdefghij'.repeat(9).slice(0, length(i)); return { word: word + i, size: size(i), width: word.length * 0.6 }; });
  const start = processorTime();
  for (const [name, words] of Object.entries({
    sample: list(18, (i) => (i < 2 ? 64 : 49), (i) => 4 + (i * 5) % 6), equal: list(250, () => 64, (i) => 3 + i % 9), long: list(30, () => 64, () => 90), one: list(1, () => 64, () => 7),
  })) {
    for (const turn of [0, 1, 2]) {
      const { placed, left } = placeWords(words, 760, 440, turn);
      assert.deepEqual([placed.length, left], [words.length, []], name);
      for (const [i, a] of placed.entries()) {
        assert.ok(a.x >= 4 && a.y >= 4 && a.x + a.w <= 756.01 && a.y + a.h <= 436.01, `${name} ${a.word}`);
        assert.ok(placed.slice(i + 1).every((b) => a.x >= b.x + b.w || a.x + a.w <= b.x || a.y >= b.y + b.h || a.y + a.h <= b.y), `${name} ${a.word}`);
      }
      assert.ok(placed[0].size >= placed.at(-1).size);
    }
  }
  const { placed, left } = placeWords(list(250, () => 64, () => 90), 760, 440, 0);
  assert.equal(placed.length + left.length, 250);
  assert.ok(left.length > 0);
  // About 0.75 seconds on a quiet computer.
  assert.ok(processorTime() - start < 8000);
});

test('u-data 11: amounts with thousands separators are numbers in a profile and a table definition', async () => {
  const input = 'Item,Amount\na,"1,250.50"\nb,99.90\nc,-15.00';
  const { table, note } = await run('csv-analyzer', { input });
  assert.deepEqual(table.rows[1], ['Amount', 'Number', 0, 3, -15, 1250.5, 445.133333333]);
  assert.equal(note, 'Commas were read as thousands separators in Amount, so 1,250.50 is 1250.50.');
  const ddl = await run('csv-to-ddl', { input });
  assert.match(ddl.text, /"Amount" DOUBLE PRECISION[^]*\('a', 1250\.50\);/);
  assert.equal(ddl.note, note);
  // The notes say why a column of amounts is text.
  for (const [cells, expected] of [
    ['"1,50"\n"2,25"', '"v" counts as text because of 1,50. Write decimals with a point, and thousands without a comma.'],
    ['"0,5"\n"1,250"', '"v" counts as text because of 0,5. Write decimals with a point, and thousands without a comma.'],
    ['1\n2\nn/a', '"v" counts as text because of n/a.'], ['"1,250."\n3', 'Commas were read as thousands separators in v, so 1,250. is 1250.'], ['$5\n$6', '"v" counts as text because of $5.'],
    ['00501\n10001\n10002', undefined], ['+15551234567\n12', undefined], ['Ada\nLin\n5', undefined], ['1\n2', undefined],
  ]) for (const tool of ['csv-analyzer', 'csv-to-ddl']) assert.equal((await run(tool, { input: 'v\n' + cells })).note, expected, cells);
  const comma = await run('csv-analyzer', { input: 'Item;Price\na;1,50\nb;1,250' });
  assert.deepEqual(comma.table.rows[1], ['Price', 'Number', 0, 2, 1.25, 1.5, 1.375]);
  assert.equal(comma.note, 'The comma in the numbers of Price is the decimal sign: 1,250 is 1.250.');
});

test('u-data 14: unpivoted columns get names that the table does not have yet', async () => {
  const { text, note } = await run('csv-unpivot', { input: 'id,value,Jan,Feb\n1,x,2,3', keep: 'id,value' });
  assert.equal(text, 'id,value,variable,value_2\n1,x,Jan,2\n1,x,Feb,3');
  assert.match(note, /called variable and value_2\.$/);
  assert.equal((await run('csv-to-json', { input: text })).text.match(/value_2/g).length, 2);
  assert.equal((await run('csv-unpivot', { input: 'id,a\n1,2', keep: 'id,id' })).text, 'id,variable,value\n1,a,2');
  assert.equal((await run('csv-unpivot', { input: 'id,a\n1,2', keep: 'id' })).note, undefined);
});

test('u-data 15: values with commas stay together in an IN list', async () => {
  const list = async (input, values) => run('sql-in-clause', { input, ...values });
  const lines = await list('Washington, D.C.\nLondon');
  assert.equal(lines.text, "IN ('Washington, D.C.', 'London')");
  assert.match(lines.note, /^Each line is one value, so Washington, D\.C\. stays together\. Choose "Commas and line breaks"/);
  for (const [input, expected, values] of [
    ['Washington, D.C.\nLondon', "'Washington', 'D.C.', 'London'", { separator: 'Commas and line breaks' }],
    ['"Washington, D.C.", London', "'Washington, D.C.', 'London'"], ["'O''Reilly, Tim', 'b'", "'O''Reilly, Tim', 'b'"], ['"a ""b"", c",d', "'a \"b\", c', 'd'"],
    ['"a","b"\n"c","d"', "'a', 'b', 'c', 'd'"], ['"Washington, D.C.", London\n"Paris, TX", Rome', "'Washington, D.C.', 'London', 'Paris, TX', 'Rome'"], ['"a, b", c\nd, e', "'a, b', 'c', 'd', 'e'"],
    ['"Smith, John"\nDoe, Jane', "'Smith, John', 'Doe, Jane'"], ['a, b,\nc, d', "'a', 'b', 'c', 'd'"], ['a, b,,c', "'a', 'b', 'c'"], ["'tis, O'Reilly", "'''tis', 'O''Reilly'"],
    ['a,b', "'a,b'", { separator: 'Line breaks' }], ['a\r\nb,\n\nc', "'a', 'b', 'c'"], ['a,b', "'a', 'b'", { separator: undefined }],
    ['1,250.50\n2,000', '1250.5, 2000', { numeric: true }], ['1,2\n3,4', '1, 2, 3, 4', { numeric: true }], ['1,2,3', '1, 2, 3', { numeric: true }],
    ['100,200\n300,400', '100, 200, 300, 400', { numeric: true, separator: 'Commas and line breaks' }],
  ]) assert.equal((await list(input, values)).text, `IN (${expected})`, input);
  assert.match((await list('1,250\n2,000', { numeric: true })).note, /1,250 is 1250\. Choose/);
  assert.equal((await list('one\ntwo')).note, undefined);
  await assert.rejects(list(' ,\n,'), /Enter at least one value/);
});

test('u-data 16: repeated keys in JSON are named', async () => {
  for (const [text, keys] of [
    ['{"a":1,"a":2}', ['a']], ['{"b":1,"\\u0062":2}', ['b']], ['{"x":{"a":1},"y":{"a":2},"a":"a"}', []], ['["a","a",{"b":["b","b"]}]', []],
    ['{"items":[{"id":1,"id":2},{"id":3,"id":1}],"o":{"p":{"q":"{\\"q\\":","q" : 1}}}', ['items[].id', 'o.p.q']], ['{"a\\\\":1,"a\\\\":2}', ['a\\']],
    ['{"__proto__":1,"__proto__":2}', ['__proto__']], ['{"a":1}\n{"a":2}\n{"b":2,"b":3}', ['b']], ['"a"', []],
    [`{${Array.from({ length: 40 }, (_, i) => `"k${i}":{"k${i}":1}`)},"k3":1,"k39":1}`, ['k3', 'k39']],
  ]) assert.deepEqual(repeatedKeys(text), keys, text);
  const input = '{"b":1,"404":2,"200":3,"b":9}', kept = 'This key appears more than once in the same object: b. Only the last value was kept.';
  for (const tool of ['json-formatter', 'json-minifier', 'json-viewer', 'json-sort-keys', 'json-flatten', 'json-to-typescript', 'json-schema']) assert.equal((await run(tool, { input })).note, kept, tool);
  assert.equal(tight((await run('json-formatter', { input })).text), '{"b":9,"404":2,"200":3}');
  const checked = await run('json-validator', { input: '{"a":1,"a":2,"c":0,"c":1}' });
  assert.equal(checked.stats.Status, 'Valid JSON');
  assert.equal(checked.note, 'These keys appear more than once in the same object: a, c. Most programs read only the last value of each.');
  assert.equal((await run('toml-converter', { input, mode: 'JSON to TOML' })).note, kept);
  assert.equal((await run('ini-converter', { input, mode: 'JSON to INI' })).note, kept);
  assert.equal((await run('json-diff', { before: input, after: '{"b":1}' })).note, 'Original JSON: ' + kept);
  const double = '{"type":"object","type":"string"}', named = 'JSON Schema: This key appears more than once in the same object: type. Only the last value was kept.';
  assert.deepEqual([(await run('json-schema', { input: '"x"', schema: double })).note, (await run('json-schema', { input, schema: '{"type":"object","type":"object"}' })).note], [named, `${kept} ${named}`]);
  assert.equal((await run('json-validator', { input: '{"a":{"b":1},"b":1}' })).note, undefined);
  const table = await readTable(new File(['[{"a":1,"a":2},{"a":3}]'], 'x.json'));
  assert.deepEqual([table.columns[0].values, table.notes], [[2, 3], ['x.json: This key appears more than once in the same object: [].a. Only the last value was kept.']]);
  // About 30 ms for 2 MB on a quiet computer.
  const long = JSON.stringify(Array.from({ length: 30000 }, (_, i) => ({ id: i, name: 'Name ' + i, tags: ['a', 'b'], more: { id: i } })));
  const start = processorTime();
  assert.deepEqual(repeatedKeys(long), []);
  assert.ok(processorTime() - start < 1000);
});

test('u-data 19, u-developer 20: SQL needs a table name', async () => {
  for (const tableName of ['', '  ']) await assert.rejects(run('csv-to-ddl', { input: 'a\n1', tableName }), /^Error: Enter a table name\.$/);
  for (const [tool, input] of [['csv-to-sql', 'a\n1'], ['sql-insert-generator', 'a\n1'], ['json-to-sql', '[{"a":1}]']]) await assert.rejects(run(tool, { input, table: '' }), /^Error: Enter a table name\.$/, tool);
  await assert.rejects(run('csv-to-sql', { input: 'a,\n1,2' }), /Column 2 has no name/);
  assert.match((await run('csv-to-sql', { input: 'a\n1', table: 'my t' })).text, /^INSERT INTO "my t" \("a"\)/);
});

test('u-data 1: a column of amounts with a currency, a unit or groups after spaces says how SUM() reads it', async () => {
  const notes = async (text) => (await readTable(new File([text], 'p.csv'))).notes;
  // sqlite3 reads the text of these cells in the same way: sum() of the first three is 2.25, of the next two 2.0.
  for (const [text, name, cell, read, amount = cell] of [
    ['Art;Preis\na;1,50 €\nb;0,35 €\nc;1.250,00 €', 'Preis', '1,50 €', '1'], ['Art,Price\na,"1,200.00 USD"\nb,"1,300.00 USD"', 'Price', '1,200.00 USD', '1'],
    ['v\n1 250.50\n2 000', 'v', '1 250.50', '1'], ["v\n1'250.50\n2'000", 'v', "1'250.50", '1'], ['a;v\nx;1,5 kg\ny;2,25 kg', 'v', '1,5 kg', '1'], ['v\nEUR 5\nEUR 7', 'v', 'EUR 5', '0'],
    ['Art;Preis\na;1,50\nb;k. A.\nc;1.250,00', 'Preis', 'k. A', '1', '1,50'],
  ]) assert.deepEqual(await notes(text), [`p.csv: ${name} is text because of ${cell}. SUM() and other calculations read ${amount} as ${read}.`]);
  for (const cells of [['612 345 678', '611 222 333'], ['030 123 456', '030 222 456'], ['192.168.100.200', '192.168.100.201'], ['12C', '14D'], ['5 kg', '7.5 kg'], ['12 EUR', '14 EUR'], ['01.02.2024', '05.06.2024'], ['1.2.3', '1.10.0'], ['5th Ave', '6th Ave'], ['12:30', '14:05'], ['1/2', '3/4']]) {
    assert.deepEqual(await notes('v\n' + cells.join('\n')), [], cells.join());
  }
});

test('u-data 4: commas behind amounts, rows of three-digit numbers and decimal commas in a list', async () => {
  for (const [input, expected, note] of [
    ['1,234.50, 2,000.00, 875.25', [1234.5, 2000, 875.25], /thousands separators: 1,234\.50 is 1234\.50/], ['1,234.50,\n2,000.00,\n875.25', [1234.5, 2000, 875.25], /thousands/], ['1,234.50 , 2,000', [1234.5, 2000], /thousands/],
    ['100,200,300\n400,500,600', [100, 200, 300, 400, 500, 600], /^Commas were read as separators between numbers: 100,200,300 is 100 and 200 and 300\. Leave them out if they stand between thousands\.$/],
    ['120,130\n125,140\n118,122', [120, 130, 125, 140, 118, 122], /separators between/], ['125,000\n150,000', [125000, 150000], /thousands/], ['250,400\n875.25', [250400, 875.25], /thousands/],
    ['12,150,\n300,400', [12, 150, 300, 400], /12,150 is 12 and 150/], ['1,234, 5,678', [1, 234, 5, 678], /1,234 is 1 and 234/],
    ['1.234,50\n2.000,00\n875,25', [1.234, 50, 2, 0, 875, 25], /1\.234,50 is 1\.234 and 50\. Write 1234\.50 if the comma stands before the decimals\.$/],
    ['12,50\n3,99', [12, 50, 3, 99], /Write 12\.50 if/], ['100, 200, 300', [100, 200, 300]], ['1,2,3\n4,5,6', [1, 2, 3, 4, 5, 6]], ['8, 12, 21,\n24, 40', [8, 12, 21, 24, 40]],
  ]) {
    const read = readNumberList(input);
    assert.deepEqual(read.numbers, expected, input);
    if (note) assert.match(read.note, note); else assert.equal(read.note, undefined, input);
  }
  const { stats } = await run('statistics-calculator', { input: '100,200,300\n400,500,600' });
  assert.deepEqual([stats.Count, stats.Sum, stats.Mean], [6, 2100, 350]);
  for (const [input, expected, note] of [
    ['100,200,300\n400,500,600', '100, 200, 300, 400, 500, 600', /separators.*Choose "Line breaks"/], ['1,234.50,\n2,000.00,\n875.25', '1234.5, 2000, 875.25', /1,234\.50 is 1234\.50\. Choose/], ['1,250,\n2,000', '1, 250, 2, 0', /1,250 is 1 and 250/],
  ]) {
    const made = await run('sql-in-clause', { input, numeric: true });
    assert.equal(made.text, `IN (${expected})`);
    assert.match(made.note, note);
  }
});

test('u-data 5: binary records, their tree and TOML keep the order of number keys', async () => {
  const map = new Map([['b', 1], ['200', new Map([['z', 1], ['5', 2], ['4', 3]])], [200n, 2], ['__proto__', 4], ['100', 3]]);
  assert.equal(JSON.stringify(plainData(map)), '{"b":1,"200":{"z":1,"5":2,"4":3},"200 (bigint)":2,"__proto__":4,"100":3}');
  const loop = objectFrom([['b', 1], ['200', 2], ['100', 3]]);
  loop.own = loop;
  const copy = plainData(loop, { loops: true });
  assert.deepEqual([Object.keys(copy), copy.own === copy], [['b', '200', '100', 'own'], true]);
  for (const [id, input] of [['msgpack-viewer', '83a16201a332303002a331303003'], ['cbor-viewer', 'a361620163323030026331303003']]) {
    const { text, tree } = await run(id, { input });
    assert.equal(tight(text), '{"b":1,"200":2,"100":3}');
    assert.deepEqual(Object.keys(tree), ['b', '200', '100']);
  }
  const { tree } = await run('yaml-studio', { input: 'responses:\n  default: 1\n  404: 2\n  200: 3\n' });
  assert.deepEqual(Object.keys(tree.responses), ['default', '404', '200']);
  // The order that Python's tomllib gives.
  assert.equal(stringifyJSON(await readTOML('b = 1\n"\\u0032" = 2\n"1" = 3\nc = "\\u0032"')), '{"b":1,"2":2,"1":3,"c":"2"}');
});

test('u-data 8, u-developer 1: the YAML key << takes over the names of other mappings', async () => {
  const input = 'a: &b\n  x: 1\nc:\n  <<: *b\n  y: 2\n';
  assert.equal((await run('yaml-to-toml', { input })).text, '[a]\nx = 1\n\n[c]\nx = 1\ny = 2\n');
  assert.equal((await run('yaml-outline', { input })).text, 'a\n  x: 1\nc\n  x: 1\n  y: 2');
  // What yaml.safe_load() of Python gives.
  for (const [text, expected] of [
    ['x: &d\n  restart: always\nweb:\n  <<: *d\n  image: nginx', '{"x":{"restart":"always"},"web":{"restart":"always","image":"nginx"}}'],
    ['a: &a {p: 1, q: 2}\nb: &b {q: 3, r: 4}\nc: {<<: [*a, *b], r: 5}\nd: {"<<": 1}', '{"a":{"p":1,"q":2},"b":{"q":3,"r":4},"c":{"p":1,"q":2,"r":5},"d":{"<<":1}}'],
    ['a: &a {x: 1}\nb: {<<: *a, x: 2}\n---\nc: &a {x: 3}\nd: {<<: *a}', '[{"a":{"x":1},"b":{"x":2}},{"c":{"x":3},"d":{"x":3}}]'],
  ]) for (const id of ['yaml-json', 'yaml-formatter']) assert.deepEqual(JSON.parse((await run(id, { input: text, mode: 'YAML to JSON' })).text), JSON.parse(expected));
  await assert.rejects(run('yaml-json', { input: 'a: {<<: 5}' }), /The key << takes over the names of another mapping, but its value here is none/);
  // The formatted text stays as it is, and the tree shows the values.
  const studio = await run('yaml-studio', { input });
  assert.deepEqual([studio.text, JSON.stringify(studio.tree)], [input, '{"a":{"x":1},"c":{"x":1,"y":2}}']);
  for (const text of ['a: {"<<": 1}\n', 'a: {<<: 5, b: 1}\n']) assert.equal((await formatYAML(text)).text, text);
});

const plain = (data) => JSON.parse(JSON.stringify(data));
const levels = (count, line) => 'b0: &b0 {k: 1}\n' + Array.from({ length: count }, (_, i) => line(`b${i + 1}`, `b${i}`)).join('');
test('look-data-3: a file with many merged mappings and aliases is read, and one that grows without end is refused', async () => {
  // Common settings that hold an alias themselves, as in many Compose files.
  const services = (name, count) => Array.from({ length: count }, (_, i) => [`${name}${i}`, i]);
  const compose = (web, job) => 'x-log: &log\n  driver: json-file\nx-web: &web\n  restart: always\n  logging: *log\nx-job: &job\n  restart: "no"\n  logging: *log\nservices:\n'
    + [['web', web], ['job', job]].flatMap(([name, count]) => services(name, count)).map(([name, i]) => `  ${name}:\n    <<: *${name.slice(0, 3)}\n    image: i${i}\n`).join('');
  const logging = { driver: 'json-file' };
  for (const [web, job] of [[9, 9], [20, 5], [150, 150]]) {
    const input = compose(web, job), shared = { 'x-log': logging, 'x-web': { restart: 'always', logging }, 'x-job': { restart: 'no', logging } };
    const expected = { ...shared, services: Object.fromEntries([['web', web], ['job', job]].flatMap(([name, count]) => services(name, count)).map(([name, i]) => [name, { ...shared[`x-${name.slice(0, 3)}`], image: `i${i}` }])) };
    for (const id of ['yaml-json', 'yaml-formatter']) assert.deepEqual(JSON.parse((await run(id, { input, mode: 'YAML to JSON' })).text), expected, id);
    const studio = await run('yaml-studio', { input });
    assert.deepEqual([studio.text, plain(studio.tree), plain(await parseYAML(input, { merge: true }))], [input, expected, expected]);
    assert.equal((await run('yaml-to-toml', { input })).text.match(/^image = /gm).length, web + job);
    assert.equal((await run('yaml-outline', { input })).text.match(/driver: json-file/g).length, web + job + 3);
  }
  // Each level is allowed to build on the one before it.
  assert.equal(Object.keys((await parseYAML(levels(30, (name, before) => `${name}: &${name} {<<: *${before}, ${name}: 1}\n`), { merge: true })).b30).length, 31);
  assert.deepEqual(plain(await parseYAML('b: &b {z: 1}\nc: {<<: [&x {a: 1}, *b]}\nd: *x\nb2: &b {y: 1}\ne: {<<: [*x, *b]}', { merge: true })), { b: { z: 1 }, c: { a: 1, z: 1 }, d: { a: 1 }, b2: { y: 1 }, e: { a: 1, y: 1 } });
  const tooLong = /^Error: The aliases in this YAML repeat other parts so often that the result would have more than 20 million characters\.$/;
  for (const line of [(name, before) => `${name}: &${name} {<<: [*${before}, *${before}]}\n`, (name, before) => `${name}: &${name} [*${before}, *${before}]\n`, (name, before) => `${name}: &${name} {<<: *${before}, ${name}: [*${before}, *${before}]}\n`]) {
    const input = levels(30, line), start = processorTime();
    for (const id of ['yaml-json', 'yaml-formatter', 'yaml-studio', 'yaml-to-toml', 'yaml-outline']) await assert.rejects(run(id, { input, mode: 'YAML to JSON' }), tooLong, id);
    await assert.rejects(parseYAML(input, { merge: true }), tooLong);
    assert.ok(processorTime() - start < 2000);
  }
  await assert.rejects(parseYAML('a: {<<: &s [*s]}', { merge: true }), /^Error: Merge sources must be maps/);
  await assert.rejects(parseYAML(`t: &t ${'x'.repeat(1e5)}\nl: [${Array(300).fill('*t')}]`), tooLong);
});

test('look-data-3: a mapping that is merged into itself is formatted, but has no values', async () => {
  for (const input of ['a: &a {x: 1, <<: *a}\n', 'a: &a\n  p: &b\n    q:\n      <<: *a\n  y: *b\n']) {
    const { data, text } = await formatYAML(input);
    assert.equal(data.a['<<'] ?? data.a.p.q['<<'], data.a);
    assert.equal(text, input);
    assert.equal((await run('yaml-studio', { input })).text, input);
    await assert.rejects(run('yaml-json', { input }), /The key << takes over the names of a mapping that contains it\./);
  }
});

test('look-data-4: phone numbers with a country code get no note, prices per kilogram or month do', async () => {
  const notes = async (cells) => (await readTable(new File(['Art;v\n' + cells.map((cell) => 'a;' + cell).join('\n')], 'p.csv'))).notes;
  for (const cells of [['+34 612 345 678', '1 800 555 123'], ['34 612 345 678', '34 611 222 333'], ['+49 170 123 456', '+49 171 123 456'], ['+376 312 345', '+376 312 999'], ['+1.800.555.123', '+1.800.555.124'], ['5 km/h', '6 km/h'], ['12/a', '13/b'], ['1/2 l', '3/4 l'], ['05/Jan', '06/Jan'], ['5 €', '6 €']]) {
    assert.deepEqual(await notes(cells), [], cells.join());
  }
  // sqlite3: select sum(v) reads 1,50 €/kg as 1, $1,200/mo as 0 and 1 250 000 000 as 1.
  for (const [cells, read] of [
    [['1,50 €/kg', '2,75 €/kg'], 1], [['$1,200/mo', '$1,300/mo'], 0], [['1,99 €/100 g', '2,50 €/100 g'], 1], [['1,50 EUR/kg', '2,75 EUR/kg'], 1], [['12,50 EUR/Monat', '9,99 EUR/Monat'], 12], [['$1,200 per month', '$900 per month'], 0],
    [['1 250 000 000', '2 000 000 000'], 1], [['1 250 000 123,50 €', '7,25 €'], 1], [['+1 250', '+2 000'], 1], [['120,5 km/h', '99,5 km/h'], 120],
  ]) assert.deepEqual(await notes(cells), [`p.csv: v is text because of ${cells[0]}. SUM() and other calculations read ${cells[0]} as ${read}.`]);
});

test('look-data-4: numbers in an IN list, in quotation marks and on one line', async () => {
  const both = 'Choose "Commas and line breaks" if they separate values.';
  for (const [input, expected, note, separator] of [
    ['"1,250"\n"2,000"', '1250, 2000', 'Commas were read as thousands separators: 1,250 is 1250.'], ['"1,250","2,000"', '1250, 2000', 'Commas were read as thousands separators: 1,250 is 1250.'],
    ['"1,250",300,400', '1250, 300, 400', 'Commas were read as thousands separators: 1,250 is 1250.'], ['"1","2"', '1, 2', undefined],
    ['1,234.50, 875.25', '1234.5, 875.25', `Commas were read as thousands separators: 1,234.50 is 1234.50. ${both}`], ['1,234.50, 2,000.00, 875.25', '1234.5, 2000, 875.25', `Commas were read as thousands separators: 1,234.50 is 1234.50. ${both}`],
    ['1,250.5 ,\n3', '1250.5, 3', `Commas were read as thousands separators: 1,250.5 is 1250.5. ${both}`], ['"7", 1,234.50, 8', '7, 1234.5, 8', `Commas were read as thousands separators: 1,234.50 is 1234.50. ${both}`],
    ['1,234.50, 875.25', '1, 234.5, 875.25', undefined, 'Commas and line breaks'],
    // The advice has to lead to a result: "Line breaks" would refuse a line with two amounts.
    ['1,234, 5,678', '1, 234, 5, 678', 'Commas were read as separators between numbers: 1,234 is 1 and 234. Leave them out if they stand between thousands.'],
    ['1,250.50', '1, 250.5', 'Commas were read as separators between numbers: 1,250.50 is 1 and 250.50. Choose "Line breaks" or leave them out if they stand between thousands.'],
    ['1,250.50', '1250.5', 'Commas were read as thousands separators: 1,250.50 is 1250.50.', 'Line breaks'],
    ['1,,250', '1, 250', undefined], ['1, 2,\n0x10, 1e3', '1, 2, 16, 1000', undefined], ['1,2,3', '1, 2, 3', undefined], ['8, 12, 21', '8, 12, 21', undefined],
  ]) {
    const made = await run('sql-in-clause', { input, numeric: true, separator });
    assert.deepEqual([made.text, made.note], [`IN (${expected})`, note], input);
  }
  for (const input of ['1 234, 5', '"1"2', '1,234.50, x', '"1,50"', "1, '"]) await assert.rejects(run('sql-in-clause', { input, numeric: true }), /Enter only numeric values/, input);
  await assert.rejects(run('sql-in-clause', { input: ',\n,', numeric: true }), /Enter at least one value/);
});

test('look-data-4: amounts with a space between thousands and a decimal comma get a note', () => {
  for (const [input, numbers, part] of [
    ['1 234,50\n875,25', [1, 234, 50, 875, 25], '1 234,50 is 1 and 234 and 50. Write 1234.50'], ['1 234,50, 875,25', [1, 234, 50, 875, 25], '1 234,50 is 1 and 234 and 50. Write 1234.50'],
    ['12 345 678,90\n5', [12, 345, 678, 90, 5], 'Write 12345678.90'], ['1\u202f234,50\n900', [1, 234, 50, 900], 'Write 1234.50'], ['-1 234,50; 1,250', [-1, 234, 50, 1, 250], 'Write -1234.50'],
  ]) {
    const read = readNumberList(input);
    assert.deepEqual(read.numbers, numbers, input);
    assert.ok(read.note.startsWith('Spaces and commas were read as separators between numbers: ') && read.note.includes(part), read.note);
  }
  for (const input of ['100 200 300', '1 2 3,4', '1 234.50\n875.25', '1 234,50\n2,3,4', '100 200, 300, 400']) assert.equal(readNumberList(input).note, undefined, input);
});

test('look-data-4: SQL inserts write numbers as the table definition reads them', async () => {
  for (const tool of ['csv-to-sql', 'sql-insert-generator']) for (const [input, values, note] of [
    ['Item,Amount\na,"1,250.50"\nb,99.90', "('a', '1250.50'),('b', '99.90')", 'Commas were read as thousands separators in Amount, so 1,250.50 is 1250.50.'],
    ['Item;Amount\na;1,50\nb;2,25', "('a', '1.50'),('b', '2.25')", undefined], ['Item;Amount\na;1,250\nb;0,5', "('a', '1.250'),('b', '0.5')", 'The comma in the numbers of Amount is the decimal sign: 1,250 is 1.250.'],
    ['Item,Amount\na,5\nb,', "('a', '5'),('b', NULL)", undefined], ['Item,Code\na,00501\n,10001\nc,', "('a', '00501'),('', '10001'),('c', '')", undefined],
    ['Item,Amount\na,$5\nb,"$1,250"', "('a', '$5'),('b', '$1,250')", '"Amount" counts as text because of $5.'],
  ]) {
    const made = await run(tool, { input, table: 't' });
    assert.equal(made.text.split('VALUES\n')[1].replace(/\n? {2}/g, ''), values + ';', input);
    assert.equal(made.note, note);
    assert.equal((await run('csv-to-ddl', { input, tableName: 't' })).note, note);
  }
  assert.match((await run('json-to-sql', { input: '[{"a":"1,250.50"},{"a":""}]' })).text, /\('1,250\.50'\),\s+\(''\);$/);
});

test('look-data-3: a sentence about a value that ends with a point has one point at its end', async () => {
  for (const [input, separator, note] of [
    ['1,250.\n3', 'Auto', 'Commas were read as thousands separators: 1,250. is 1250. Choose "Commas and line breaks" if they separate values.'], ['"1,250."\n3', 'Auto', 'Commas were read as thousands separators: 1,250. is 1250.'],
    ['1,250.', 'Line breaks', 'Commas were read as thousands separators: 1,250. is 1250.'], ['1,250.', 'Auto', 'Commas were read as separators between numbers: 1,250. is 1 and 250. Choose "Line breaks" or leave them out if they stand between thousands.'],
  ]) assert.equal((await run('sql-in-clause', { input, separator, numeric: true })).note, note);
  assert.equal(readNumberList('1,250.\n3').note, 'Commas were read as thousands separators: 1,250. is 1250. Put a space after each comma if they separate the numbers.');
  assert.equal(readNumberList('1,250.').note, 'Commas were read as separators between numbers: 1,250. is 1 and 250. Leave them out if they stand between thousands.');
  assert.deepEqual((await readTable(new File(['v\n"1,250."\n3'], 'a.csv'))).notes, ['a.csv: commas were read as thousands separators in v, so 1,250. is 1250.']);
  for (const tool of ['csv-analyzer', 'csv-to-ddl', 'csv-to-sql']) assert.equal((await run(tool, { input: 'v\n1\n2\nn.a.' })).note, '"v" counts as text because of n.a.', tool);
});

test('a text or a list that is too long for the browser has a reason in plain words', () => {
  const much = 'This is too much for the browser to work on at once. Try a smaller part of it.';
  // As Chromium, Firefox and Safari say it
  for (const text of ['Maximum call stack size exceeded', 'Maximum call stack size exceeded.', 'too much recursion', 'too many function arguments', 'Invalid string length', 'allocation size overflow', 'Out of memory',
    'repeat count must be less than infinity and not overflow maximum string size', 'Invalid typed array length: 10000000000000', 'invalid array length', 'Invalid array buffer length', 'Array buffer allocation failed',
    'Cannot allocate a buffer of this size', 'Array length must be a positive integer of safe magnitude.', "Failed to construct 'ImageData': Out of memory at ImageData creation."]) {
    assert.equal(reasonOf(new RangeError(text)), much, text);
    assert.equal(reasonOf(new Error(`a.svg cannot be opened: ${text}`)), `a.svg cannot be opened: ${much}`);
  }
  assert.equal(reasonOf('out of memory'), much);
  assert.equal(reasonOf(new RangeError('Maximum call stack size exceeded\nPlease report this to https://github.com/markedjs/marked.')), much);
  for (const text of ['Invalid time value', 'GIF export failed. Out of memory for this picture.', 'The value on line 3 is not a number.']) assert.equal(reasonOf(new Error(text)), text);
});

test('look-data-3: every place that shows a sentence gives it one full stop', async () => {
  for (const [text, shown] of [
    ['The card is saved with the last name Smith Jr..', 'The card is saved with the last name Smith Jr.'], ['Sorted by Nr.. Next', 'Sorted by Nr. Next'], ['1,250. is 1250..\nA line', '1,250. is 1250.\nA line'],
    ['Loading...', 'Loading...'], ['Wait... done', 'Wait... done'], ['Go to /data/..', 'Go to /data/..'], ['cd .. first', 'cd .. first'], ['1..5 and ../x', '1..5 and ../x'], ['n/a... stays', 'n/a... stays'], ['', ''], [undefined, undefined],
  ]) assert.equal(oneStop(text), shown);
  assert.deepEqual(resultNotes({ note: 'Called Nr..', notes: ['a.. b', 5], files: [{ note: 'Named x..' }] }).notes, ['Called Nr.', 'a. b', '5', 'Named x.']);
  const folder = new URL('../../src/', import.meta.url), wrong = [];
  for (const file of readdirSync(folder).filter((name) => name.endsWith('.js'))) {
    // const say = text => { … status.textContent = text; }. print() shows the text of a query, and block() is a line of a document.
    for (const [line, name] of readFileSync(new URL(file, folder), 'utf8').matchAll(/^ *const (?!print\b|block\b)\w+ = \(?(\w+)\)? => \{.*\btextContent = .*$/gm)) if (new RegExp(`textContent = ${name}\\b`).test(line)) wrong.push(`${file}: ${line.trim()}`);
  }
  assert.deepEqual(wrong, [], 'These status lines need oneStop() from src/shared/studio.js.');
});

test('look-data-5: every tool that reads typed JSON names the keys that an object has more than once', async () => {
  // JSONC Formatter keeps both. HAR files come from browsers, which cannot write a key twice. JSON Lines, paths and pictures need a page: see the checks.
  const others = new Set(['jsonc-formatter', 'har-viewer', 'json-path', 'ndjson-filter', 'geojson-studio', 'json-graph-viewer']), folder = new URL('../../src/tools/', import.meta.url), silent = [];
  const isData = (text) => { try { return typeof JSON.parse(text) === 'object'; } catch { return false; } };
  let tried = 0;
  for (const file of readdirSync(folder).filter((name) => name.endsWith('.js') && !/worker|schema/.test(name))) {
    for (const [id, tool] of Object.entries((await import(new URL(file, folder))).tools ?? {})) {
      if (others.has(id)) continue;
      for (const field of tool.fields.filter(({ type }) => type === 'textarea')) {
        const sample = String(field.value || field.placeholder || '').trim(), isObject = sample.startsWith('{') && isData(sample);
        if (!isObject && !(/\bJSON\b/.test(field.label) && !/YAML/.test(field.label))) continue;
        const values = Object.fromEntries(tool.fields.map((entry) => [entry.id, entry.type === 'files' ? undefined : entry.type === 'textarea' ? entry.value || entry.placeholder || '{}' : entry.id === 'secret' ? 'x'.repeat(32) : entry.value]));
        const list = '[{"zz":1,"zz":2}]', double = isObject ? sample.replace('{', '{"zz":1,"zz":2,').replace(/,\s*\}$/, '}') : list, run = (input) => tool.run({ ...values, [field.id]: input }, {});
        const result = await (async () => run(double))().catch((error) => { if (/array/.test(error.message)) return run(list); throw error; });
        tried++;
        if (![result?.note, result?.notes].flat().some((note) => /appears? more than once in the same object: .*zz/.test(note))) silent.push(`${id}, ${field.label}`);
      }
    }
  }
  assert.deepEqual(silent, [], 'These tools need withRepeatedNote() from src/tools/schema.js.');
  assert.ok(tried > 15, String(tried));
  const env = await run('env-studio', { action: 'From JSON', input: '{"A":"1","A":"2"}' }), part = (text) => Buffer.from(text).toString('base64url');
  assert.match(env.note, /same object: A\. Only the last value was kept\./);
  const token = await run('jwt-decoder', { token: [part('{"alg":"HS256","alg":"none"}'), part('{"sub":"a","sub":"b"}'), 'x'].join('.'), secret: '' });
  assert.match(token.note, /^Header: This key .*: alg\. .*Claims: This key .*: sub\. /);
  assert.equal((await run('env-studio', { input: 'A=1' })).note, undefined);
  assert.equal(typeof (await security['jwt-generator'].run({ payload: '{"sub":"a"}', secret: 'x'.repeat(32), algorithm: 'HS256', expires: 0 }, {})), 'string');
});

test('look-data-5: times of a GPX file are in UTC, also with a blank in place of the T, and other texts are no times', () => {
  for (const [text, iso] of [
    ['2024-10-27T03:30:00Z', '2024-10-27T03:30:00.000Z'], ['2024-10-27T03:30:00', '2024-10-27T03:30:00.000Z'], ['2024-10-27 03:30:00', '2024-10-27T03:30:00.000Z'], ['2024/10/27 3:30', '2024-10-27T03:30:00.000Z'],
    ['2024-10-27T03:30:00.250+02:00', '2024-10-27T01:30:00.250Z'], ['2024-10-27 03:30:00 -0130', '2024-10-27T05:00:00.000Z'], ['2024-10-27', '2024-10-27T00:00:00.000Z'], ['Sun, 27 Oct 2024 03:30:00 GMT', '2024-10-27T03:30:00.000Z'],
  ]) assert.equal(new Date(gpxTime(text)).toISOString(), iso, text);
  for (const text of ['', 'Lap 3', 'Start', '2024-13-01T00:00:00Z', '2024-10-32', '12', '1:30', 'Lap 2024 1:30', 'Tour 3 2024 10:15']) assert.equal(gpxTime(text), NaN, text);
  // Other forms are in UTC too, whatever the zone of this computer is. In Berlin the clocks changed on that day.
  const zone = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  try {
    for (const [text, iso] of [['27 Oct 2024 03:30:00', '2024-10-27T03:30:00.000Z'], ['Sunday, 27 October 2024 03:30', '2024-10-27T03:30:00.000Z'], ['10/27/2024 3:30 PM', '2024-10-27T15:30:00.000Z'], ['27 Oct 2024 03:30:00 +0200', '2024-10-27T01:30:00.000Z']]) {
      assert.equal(new Date(gpxTime(text)).toISOString(), iso, text);
    }
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});

test('look-data-4: a column of amounts with a currency sign and a decimal comma says why it is text', async () => {
  const hint = ' Write decimals with a point, and thousands without a comma.';
  for (const [cells, separator, note] of [
    [['1,50 €', '2,25 €'], ';', '"v" counts as text because of 1,50 €.'], [['€ 1.250,50', '€ 2,25'], ';', '"v" counts as text because of € 1.250,50.'], [['1 250,50 €', '-2,25 €'], ';', '"v" counts as text because of 1 250,50 €.'],
    [['"1,50 €"', '"2,25 €"'], ',', '"v" counts as text because of 1,50 €.' + hint], [['"1,50 $"', '2 $'], ',', '"v" counts as text because of 1,50 $.' + hint], [['$5', '"€1,250.50"'], ',', '"v" counts as text because of $5.'],
    [['1,50', 'k. A.', '2,5'], ';', '"v" counts as text because of k. A.'], [['+34 612 345 678', '+34 612 345 679'], ',', undefined],
  ]) for (const tool of ['csv-analyzer', 'csv-to-ddl']) {
    assert.equal((await run(tool, { input: ['a' + separator + 'v', ...cells.map((cell) => 'x' + separator + cell)].join('\n') })).note, note, cells.join());
  }
});
