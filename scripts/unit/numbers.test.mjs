import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as numbers from '../../src/shared/numbers.js';
import { tools } from '../../src/tools/data.js';
import { tools as developer } from '../../src/tools/developer.js';
import { tools as devkit } from '../../src/tools/devkit.js';
import { tools as homelab } from '../../src/tools/homelab.js';
import { tools as security } from '../../src/tools/security.js';
import { tools as utilities } from '../../src/tools/utilities.js';

async function run(id, values = {}) {
  const tool = [tools, developer, devkit, homelab, security, utilities].map((set) => set[id]).find(Boolean);
  const defaults = Object.fromEntries(tool.fields.map((field) => [field.id, field.type === 'files' ? undefined : field.value]));
  const result = await tool.run({ ...defaults, ...values }, {});
  return typeof result === 'string' ? { text: result } : result;
}
const id = '1234567890123456789';

test('readNumber: blank stays blank, codes and long IDs stay text', () => {
  const { readNumber } = numbers;
  for (const value of ['', '  ', null, undefined, '00501', '-007', '+15551234567', id, '1,200', '$50', '0x10', 'Infinity', '1e400', 'abc', '.', '-.', '007.', id + '.', '1 2', '+1234567', '+1.4806242599', '+05', '+-5']) assert.equal(readNumber(value), null, String(value));
  for (const [value, expected] of [['0', 0], ['-2.50', -2.5], [' 12 ', 12], ['.5', 0.5], ['5.', 5], ['-5.', -5], ['+5.', 5], ['0.', 0], ['5.e3', 5000], ['1e3', 1000], ['+5', 5], ['+999999', 999999], ['+41.8781136', 41.8781136], ['+0.0123456789', 0.0123456789], ['9007199254740991', 9007199254740991]]) assert.equal(readNumber(value), expected);
  const formatted = [['1,200', 1200], ['$1,234.50', 1234.5], ['-$5', -5], ['$-5', -5], ['(50)', -50], ['50 €', 50], ['+5', 5], ['007', 7], ['12,34,567', 1234567], ['−3', -3]];
  for (const [value, expected] of formatted) assert.equal(readNumber(value, { formatted: true }), expected, value);
  for (const value of ['', '1,2', '1.200,50', '12,00', '0,125', '-0,500', '00,125', '0,12,345', '(-5)', '--5', '$', 'n/a']) assert.equal(readNumber(value, { formatted: true }), null, value);
  assert.equal(readNumber(id, { formatted: true, long: true }), 1234567890123456789n);
  assert.equal(readNumber('12', { formatted: true, long: true }), 12);
});

test('extent, sumNumbers and tidyNumber', () => {
  const long = Array.from({ length: 300000 }, (_, i) => i - 5);
  assert.deepEqual(numbers.extent(long), [-5, 299994]);
  assert.deepEqual(numbers.extent([3, 9007199254740993n, -1]), [-1, 9007199254740993n]);
  assert.equal(numbers.sumNumbers(Array(1000000).fill(0.1)), 100000);
  assert.equal(numbers.sumNumbers([9007199254740993n, 2]), 9007199254740995n);
  assert.equal(numbers.sumNumbers([9007199254740993n, -9007199254740990]), 3);
  assert.equal(numbers.sumNumbers([5e15, 5e15]), 10000000000000000n);
  assert.equal(numbers.sumNumbers([6.02e23, 12n, 5]), 6.02e23);
  assert.equal(numbers.sumNumbers([1e300, 1e300]), 2e300);
  assert.equal(numbers.tidyNumber(6.02e23 + 1e23), 7.02e23);
  assert.equal(numbers.tidyNumber(0.1 + 0.2), 0.3);
  assert.equal(numbers.tidyNumber(12345678901.23), 12345678901.23);
});

test('readColumn: 1,250 is left out where the comma may be a decimal comma', () => {
  const { readColumn } = numbers;
  assert.deepEqual(readColumn(['1,250', '2', '', undefined]), [1250, 2, null, null]);
  assert.deepEqual(readColumn(['1,250', '0,5', '2']), [null, null, 2]);
  assert.deepEqual(readColumn(['$1,250', '1.234,56 €']), [null, null]);
  assert.deepEqual(readColumn(['1,250', '-1,250', '2.5'], { marks: ',' }), [1.25, -1.25, 2.5]);
  assert.deepEqual(readColumn([id, '1,250'], { long: true }), [1234567890123456789n, 1250]);
});

test('parseJSON gives the same error as JSON.parse for a long number used as a key', async () => {
  for (const text of [`{${id}:1}`, `{"a":{${id} \n\t:2}}`, `{-${id}:1}`, '{1e400:1}', `{"a":1,1:${id}}`, `{"a":${id}:1}`]) {
    let expected;
    try { JSON.parse(text); } catch (error) { expected = { name: 'SyntaxError', message: error.message }; }
    for (const exact of [true, false]) assert.throws(() => numbers.parseJSON(text, { exact }), expected, text);
  }
  for (const tool of ['json-validator', 'json-formatter', 'jsonc-formatter']) await assert.rejects(run(tool, { input: `{${id}:1}` }), /Expected property name/);
});

test('parseYAML refuses keys that lead to the same name', async () => {
  for (const text of ['1.0: a\n1: b', '1: a\n0x1: b', '1e20: a\n100000000000000000000: b', 'x:\n  1: a\n  1.0: b', '{2: a, 2.0: b}']) await assert.rejects(numbers.parseYAML(text), /Map keys must be unique/, text);
  assert.deepEqual({ ...await numbers.parseYAML(`${id}: a\n${id.slice(0, -1)}8: b\n1: c\n1.5: d`) }, { [id]: 'a', [id.slice(0, -1) + '8']: 'b', 1: 'c', 1.5: 'd' });
  for (const tool of ['yaml-json', 'yaml-formatter', 'yaml-studio', 'yaml-to-toml', 'yaml-outline']) await assert.rejects(run(tool, { input: '1.0: a\n1: b' }), /Map keys must be unique/, tool);
});

test('parseJSON and stringifyJSON: errors, text values and markers', () => {
  const { parseJSON, stringifyJSON } = numbers;
  for (const text of ['01234567890123456789', id + 'abc', '[1.5.' + id + ']', '--' + id, '"abc ' + id, '[' + id + ',]']) assert.throws(() => parseJSON(text), SyntaxError, text);
  assert.deepEqual(parseJSON(`{"a":"${id} \\"${id}","b":[${id},-${id},12]}`), { a: `${id} "${id}`, b: [BigInt(id), -BigInt(id), 12] });
  assert.throws(() => parseJSON('[1e400]'), /1e400 is too large/);
  const text = '{"__proto__":{"id":1234567890123456789},"a":1e400,"b":0.12345678901234567890,"c":"#0:1"}';
  assert.equal(stringifyJSON(parseJSON(text, { exact: true })), text);
});

test('comparableNumbers keeps equality and order for JSONPath filters', () => {
  const { data, path } = numbers.comparableNumbers([9007199254740993n, 9007199254740992n, 5, 1e300], '$.n9007199254740993[?@ == 9007199254740993]');
  assert.ok(data[1] < data[0] && data[0] < data[3] && data[2] === 5);
  assert.equal(path, `$.n9007199254740993[?@ == ${data[0]}]`);
});

test('LK-110 JSON tools keep whole numbers above 2^53 and other long numbers', async () => {
  const input = `{"id":${id},"far":1e400,"long":0.12345678901234567890123}`;
  assert.equal((await run('json-minifier', { input })).text, input);
  for (const tool of ['json-formatter', 'json-sort-keys', 'json-flatten', 'json-unflatten', 'json-viewer', 'json-studio', 'jsonc-formatter']) {
    const { text } = await run(tool, { input });
    for (const digits of [id, '1e400', '0.12345678901234567890123']) assert.ok(text.includes(digits), `${tool}: ${text}`);
  }
  assert.deepEqual((await run('json-diff', { before: `[${id}]`, after: `[${id.slice(0, -1)}8]` })).stats, { Added: 1, Removed: 1 });
  assert.equal((await run('json-to-csv', { input: `[{"id":${id}}]` })).text, 'id\n' + id);
  assert.match((await run('json-to-sql', { input: `[{"id":${id},"far":1e400}]` })).text, /\(1234567890123456789, 1e400\);$/);
  assert.match((await run('json-to-typescript', { input })).text, /id: number/);
  assert.match((await run('json-schema', { input: '5', schema: `{"maximum":${id}}` })).note, /1234567890123456789/);
  assert.match((await run('json-schema', { input, schema: '{"properties":{"id":{"type":"integer"}}}' })).note, /1234567890123456789/);
});

test('LK-110 YAML, TOML, INI, SQL, MessagePack, XML, .env and JWT tools keep long whole numbers', async () => {
  const json = `{"id":${id}}`;
  for (const [tool, values, expected] of [
    ['yaml-studio', { input: `id: ${id}` }, `id: ${id}\n`],
    ['yaml-formatter', { input: `id: ${id}` }, `id: ${id}\n`],
    ['yaml-json', { input: `id: ${id}` }, `{\n  "id": ${id}\n}`],
    ['yaml-json', { input: json, mode: 'JSON to YAML' }, `id: ${id}\n`],
    ['yaml-to-toml', { input: `id: ${id}` }, `id = ${id}\n`],
    ['yaml-outline', { input: `id: ${id}` }, `id: ${id}`],
    ['toml-to-yaml', { input: `id = ${id}` }, `id: ${id}\n`],
    ['toml-converter', { input: `id = ${id}` }, `{\n  "id": ${id}\n}`],
    ['toml-converter', { input: json, mode: 'JSON to TOML' }, `id = ${id}\n`],
    ['ini-converter', { input: `id = ${id}` }, `{\n  "id": ${id}\n}`],
    ['ini-converter', { input: json, mode: 'JSON to INI' }, `id = ${id}\n`],
    ['sql-in-clause', { input: id + '\n0x10\n007', numeric: true }, `IN (${id}, 16, 7)`],
    ['msgpack-viewer', { input: '81a26964cf0020000000000001' }, '{\n  "id": 9007199254740993\n}'],
    ['msgpack-viewer', { input: 'd3ffdffffffffffffd' }, '-9007199254740995'],
    ['json-to-xml', { input: json }, `<?xml version="1.0" encoding="UTF-8"?>\n<id>${id}</id>\n`],
    ['package-json-editor', { input: json, mode: 'Format' }, `{\n  "id": ${id}\n}\n`],
    ['geojson-studio', { mode: 'Simplify', input: `{"type":"Feature","properties":${json},"geometry":null}` }, `{\n  "type": "Feature",\n  "properties": {\n    "id": ${id}\n  },\n  "geometry": null\n}`],
  ]) assert.equal((await run(tool, values)).text, expected, tool);
  const token = (await run('jwt-generator', { payload: json, secret: 'x'.repeat(32), expires: 0 })).text;
  assert.equal(Buffer.from(token.split('.')[1], 'base64url').toString(), json);
  assert.ok((await run('jwt-decoder', { token, secret: '' })).text.includes(id));
});

test('LK-111 numeric columns sort by value, with empty cells last', async () => {
  for (const tool of ['csv-studio', 'csv-sort-filter', 'csv-cleaner']) {
    const sorted = async (values) => (await run(tool, { input: 'n,k\n' + ['-2', '-20', '0.5', '', '0.25'].map((cell) => cell + ',x').join('\n'), sort: 'n', ...values })).table.rows.map(([cell]) => cell);
    assert.deepEqual(await sorted(), ['-20', '-2', '0.25', '0.5', '']);
    assert.deepEqual(await sorted({ reverse: true }), ['0.5', '0.25', '-2', '-20', '']);
  }
  const natural = await run('csv-studio', { input: 'v\nitem10\nitem9', sort: 'v' });
  assert.equal(natural.text, 'v\nitem9\nitem10');
});

test('LK-112 empty cells do not count as 0', async () => {
  const input = 'Name,Score\nLin,10\nLin,\nLin,20';
  for (const [aggregate, expected] of [['Average', 15], ['Min', 10], ['Max', 20], ['Sum', 30], ['Count', 3]]) assert.deepEqual((await run('csv-pivot', { input, aggregate })).table.rows, [['Lin', expected]]);
  const outliers = await run('outlier-detector', { input: 'Name,Score\na,50\nb,51\nc,52\nd,\ne,53\nf,54\ng,55' });
  assert.equal(outliers.stats.Outliers, 0);
  assert.match(await outliers.files[0].blob.text(), /\nd,\n/);
});

test('pivot reads formatted amounts and names cells it cannot read', async () => {
  const pivot = await run('csv-pivot', { input: 'Name,Score\nx,"$1,200"\nx,(200)\nx,abc' });
  assert.deepEqual(pivot.table.rows, [['x', 1000]]);
  assert.match(pivot.note, /^1 cell in "Score" could not be read/);
  assert.deepEqual((await run('csv-pivot', { input: 'Name,Score\nx,1700000000123\nx,0' })).table.rows, [['x', 1700000000123]]);
});

test('LK-112 decimal commas are decimals in files with semicolons, and otherwise left out with a note, not read as thousands', async () => {
  for (const [input, aggregate, expected, note] of [
    ['Name;Score\na;0,125\na;0,500', 'Sum', '0,625'], ['Name;Score\na;0,125\na;2', 'Max', '2'], ['Name;Score\na;1,250\na;2', 'Sum', '3,25', 'The comma in its numbers is the decimal sign: 1,250 is 1.250.'],
  ]) {
    const result = await run('csv-pivot', { input, aggregate });
    assert.deepEqual([result.table.rows, result.note], [[['a', expected]], note]);
  }
  for (const [input, aggregate, expected, count] of [
    ['Name\tScore\na\t0,125\na\t0,500', 'Sum', 0, 2], ['Name\tScore\na\t0,125\na\t2', 'Max', 2, 1], ['Name\tScore\na\t1,250\na\t0,5\na\t2', 'Sum', 2, 2],
  ]) {
    const { table, note } = await run('csv-pivot', { input, aggregate });
    assert.deepEqual(table.rows, [['a', expected]]);
    assert.match(note, new RegExp(`^${count} cells? in "Score" could not .* Write decimals with a point`));
  }
  assert.ok(!(await run('csv-pivot', { input: 'Name,Score\na,"Smith, John"' })).note.includes('decimals'));
  const { chart, note } = await run('csv-chart', { input: 'd\tn\na\t0,125\nb\t0,5\nc\t3' });
  assert.deepEqual(chart.points, [['c', 3]]);
  assert.match(note, /^2 of 3 rows .* Write decimals with a point/);
  const outliers = await run('outlier-detector', { input: 'Name\tScore\na\t0,125\nb\t1\nc\t2\nd\t3\ne\t2' });
  assert.equal(outliers.stats.Outliers, 0);
  assert.match(outliers.note, /^1 row has no number .* Write decimals with a point/);
  assert.equal((await run('csv-studio', { input: 'n;k\n3;a\n1,250;b', sort: 'n' })).text, 'n;k\n1,250;b\n3;a');
});

test('LK-110 LK-112 sums and means of very large numbers', async () => {
  const pivot = async (cells, aggregate = 'Sum') => (await run('csv-pivot', { input: 'Name,Score\n' + cells.map((cell) => 'a,' + cell).join('\n'), aggregate })).text.split('a,')[1];
  assert.equal(await pivot(['6.02e23', '1e23']), '7.02e+23');
  assert.equal(await pivot(['1e300', '1e300']), '2e+300');
  assert.equal(await pivot(['9007199254740993', '2']), '9007199254740995');
  assert.equal(await pivot(['6.02e23', '1e23'], 'Average'), '3.51e+23');
  const profile = async (cells) => (await run('csv-analyzer', { input: 'x,n\n' + cells.map((cell) => 'a,' + cell).join('\n') })).table.rows[1];
  assert.deepEqual(await profile(['6.02e23', '1e23']), ['n', 'Number', 0, 2, 1e23, 6.02e23, 3.51e23]);
  assert.deepEqual(await profile(['5000000000000000', '5000000000000000']), ['n', 'Number', 0, 1, 5e15, 5e15, 5e15]);
  assert.deepEqual((await run('csv-missing', { input: 'name,mol\na,6.02e23\nb,1e23\nc,' })).table.rows, [['name', 0, '0%'], ['mol', 1, '33.3333333333%']]);
  assert.match((await run('csv-to-ddl', { input: 'name,bytes\na,9000000000000000\nb,9000000000000000' })).text, /"bytes" DOUBLE PRECISION[^]*\('a', 9000000000000000\);/);
});

test('statistics keep all digits of long whole numbers', async () => {
  const { stats } = await run('statistics-calculator', { input: '1700000000123, 1700000000125' });
  assert.deepEqual([stats.Sum, stats.Mean, stats.Minimum, stats.Maximum], [3400000000248, 1700000000124, 1700000000123, 1700000000125]);
});

test('meanNumbers is exact, also above 2^53', () => {
  const { meanNumbers } = numbers;
  assert.equal(meanNumbers(Array(3000).fill(98765432.17)), 98765432.17);
  assert.equal(meanNumbers([9007199254740991, 9007199254740991, 1]), 6004799503160661);
  assert.equal(meanNumbers([1234567890123456789n, 1234567890123456791n]), 1234567890123456790n);
  assert.equal(meanNumbers([-1234567890123456789n, -1234567890123456791n, -1234567890123456792n]), -1234567890123456791n);
  assert.equal(meanNumbers([9007199254740993n, -9007199254740990]), 1.5);
  assert.equal(meanNumbers([6.02e23, 1e23]), 3.51e23);
});

test('LK-110 statistics of long lists of amounts have no false digits', async () => {
  const repeated = Array(3000).fill('98765432.17').join(', ');
  for (const tool of ['statistics-calculator', 'standard-deviation']) {
    const { stats } = await run(tool, { input: repeated });
    assert.deepEqual([stats.Sum, stats.Mean, stats['Population SD'], stats['Sample SD']], [296296296510, 98765432.17, 0, 0]);
  }
  assert.equal((await run('average-calculator', { input: repeated })).stats.Mean, 98765432.17);
  // Cents are added as whole numbers for the exact total, which csv-pivot has to give as well.
  let seed = 1;
  const next = () => seed = seed * 48271 % 2147483647;
  for (let list = 0; list < 40; list++) {
    const cents = Array.from({ length: 1000 }, () => next() % 100000000), total = cents.reduce((sum, value) => sum + value) / 100;
    const cells = cents.map((value) => (value / 100).toFixed(2));
    const { stats } = await run('statistics-calculator', { input: cells.join(', ') });
    assert.equal(stats.Sum, total);
    assert.equal(stats.Mean, Number((total / 1000).toFixed(5)));
    assert.equal((await run('average-calculator', { input: cells.join(', ') })).stats.Mean, Number((total / 1000).toPrecision(12)));
    assert.deepEqual((await run('csv-pivot', { input: 'Name,Score\n' + cells.map((cell) => 'a,' + cell).join('\n') })).table.rows, [['a', total]]);
  }
});

test('LK-110 statistics of whole numbers with 13 to 19 digits', async () => {
  const stats = async (input) => (await run('statistics-calculator', { input })).stats;
  assert.equal((await stats('9007199254740991, 9007199254740991, 1')).Sum, 18014398509481983n);
  const base = 1700000000123456000n, long = await stats([789n, 791n, 796n, 792n].map((value) => base + value).join(' '));
  assert.deepEqual([long.Sum, long.Mean, long.Median, long.Minimum, long.Maximum, long['Population SD']], [base * 4n + 3168n, base + 792n, base + 792n, base + 789n, base + 796n, 2.54950975680]);
  // Python: statistics.pstdev([1700000000123, 1700000000124, 1700000000124]) is 0.4714045207910317
  assert.equal((await stats('1700000000123, 1700000000124, 1700000000124'))['Population SD'], 0.471404520791);
  assert.equal((await run('percentile-calculator', { input: `${base + 789n}, ${base + 791n}, 5`, percent: 100 })).stats.Value, base + 791n);
  assert.equal((await run('percentile-calculator', { input: `1, 2, ${base}`, percent: 25 })).stats.Value, 1.5);
  assert.equal((await run('percentile-calculator', { input: '-900000000000000001 900000000000000001', percent: 29 })).stats.Value, -378000000000000000n);
  assert.equal((await run('percentile-calculator', { input: [...Array(291).fill(0.5), ...Array(710).fill(100000000.5)].join(' '), percent: 29 })).stats.Value, 0.5);
  assert.equal((await stats(`1e308 1e308 ${base}`)).Sum, Infinity);
  await assert.rejects(run('statistics-calculator', { input: '1, x' }), /Enter a list of numbers/);
  await assert.rejects(run('statistics-calculator', { input: '9'.repeat(400) }), /Enter a list of numbers/);
  assert.equal((await run('csv-pivot', { input: `Name,Score\na,${base + 789n}\na,${base + 791n}`, aggregate: 'Average' })).table.rows[0][1], base + 790n);
});

test('LK-110 JWT Decoder and Inspect show the expiry of a token with a 64-bit exp', async () => {
  const token = (exp) => ['{"alg":"HS256"}', `{"exp":${exp},"iat":1}`].map((part) => Buffer.from(part).toString('base64url')).join('.') + '.x';
  for (const tool of ['jwt-decoder', 'jwt-inspect']) {
    const stats = async (exp) => (await run(tool, { token: token(exp), secret: '' })).stats;
    assert.deepEqual(await stats('9223372036854775807'), { Algorithm: 'HS256', Signature: 'Unverified', Expired: 'No' });
    assert.equal((await stats('-9223372036854775808')).Expired, 'Yes');
    assert.deepEqual(await stats('4102444800'), { Algorithm: 'HS256', Signature: 'Unverified', Expired: 'No', Expires: '2100-01-01T00:00:00.000Z' });
    assert.equal((await stats('1')).Expired, 'Yes');
    assert.ok(!('Expired' in await stats('"4102444800"')));
  }
});

test('LK-145 JSON to SQL writes NULL for null and missing values', async () => {
  assert.match((await run('json-to-sql', { input: '[{"a":1,"b":null},{"a":2},{"b":""}]' })).text, /VALUES\n {2}\(1, NULL\),\n {2}\(2, NULL\),\n {2}\(NULL, ''\);$/);
});

test('LK-146 charts use every row', async () => {
  const input = 'day,n\n' + Array.from({ length: 365 }, (_, i) => `d${i + 1},${i + 1}`).join('\n');
  for (const mode of ['Bar', 'Line', 'Scatter', 'Pie']) assert.deepEqual((await run('csv-chart', { input, mode })).chart.points.at(-1), ['d365', 365]);
  await assert.rejects(run('csv-chart', { input, label: 'month' }), /Label column "month"/);
  assert.match((await run('csv-chart', { input: 'd,n\na,\nb,2' })).note, /^1 of 2 rows/);
});

test('LK-147 CSV Join keeps a right column whose name exists on the left', async () => {
  const joined = await run('csv-join', { how: 'Full' });
  assert.equal(joined.text, 'Name,City,Quantity,City_2\nAda,Chicago,12,Paris\nLin,Oslo,8,\nMo,Rome,21,Rome\nZed,,,Oslo');
});

test('LK-148 CSV Join writes one row per match and never matches empty keys', async () => {
  const tables = { key: 'id', first: 'id,name\n1,Ada\n2,Lin\n,None', second: 'id,order\n1,X\n1,Y\n3,Z\n,Lost' };
  const rows = async (how) => (await run('csv-join', { ...tables, how })).table.rows.map((row) => row.join('|'));
  assert.deepEqual(await rows('Inner'), ['1|Ada|X', '1|Ada|Y']);
  assert.deepEqual(await rows('Left'), ['1|Ada|X', '1|Ada|Y', '2|Lin|', '|None|']);
  assert.deepEqual(await rows('Right'), ['1|Ada|X', '1|Ada|Y', '3||Z', '||Lost']);
  assert.deepEqual(await rows('Full'), ['1|Ada|X', '1|Ada|Y', '2|Lin|', '|None|', '3||Z', '||Lost']);
});

test('LK-149 codes with leading zeros and long IDs are text', async () => {
  const input = `zip,mix,id,n\n00501,abc,${id},1.50\n02134,007,${id},2`;
  const { text } = await run('csv-to-ddl', { input });
  assert.match(text, /"zip" TEXT,\n {2}"mix" TEXT,\n {2}"id" TEXT,\n {2}"n" DOUBLE PRECISION/);
  assert.ok(text.includes(`VALUES ('00501', 'abc', '${id}', 1.50);`) && text.includes(`VALUES ('02134', '007', '${id}', 2);`), text);
  assert.deepEqual((await run('csv-analyzer', { input })).table.rows.map(([, type]) => type), ['Text', 'Text', 'Text', 'Number']);
});

test('LK-149 short values with a plus sign are numbers, phone numbers are text', async () => {
  assert.deepEqual((await run('csv-analyzer', { input: 't\n+5\n-3\n+2' })).table.rows, [['t', 'Number', 0, 3, -3, 5, 1.33333333333]]);
  const { text } = await run('csv-to-ddl', { input: 'n,m,phone\n+5,1,+15551234567\n-3,2,+4930123456' });
  assert.match(text, /"n" DOUBLE PRECISION,\n {2}"m" DOUBLE PRECISION,\n {2}"phone" TEXT/);
  assert.ok(text.includes("VALUES (5, 1, '+15551234567');") && text.includes("VALUES (-3, 2, '+4930123456');"), text);
});

test('LK-149 a number that ends with a point is a number', async () => {
  assert.deepEqual((await run('csv-analyzer', { input: 'n\n5.\n6.5' })).table.rows, [['n', 'Number', 0, 2, 5, 6.5, 5.75]]);
  const { text } = await run('csv-to-ddl', { input: `n,code,id\n5.,007.,${id}.\n5.e3,5.,2\n+6.5,x,3` });
  assert.match(text, /"n" DOUBLE PRECISION,\n {2}"code" TEXT,\n {2}"id" TEXT/);
  assert.deepEqual(text.match(/VALUES.*/g), [`VALUES (5, '007.', '${id}.');`, "VALUES (5e3, '5.', '2');", "VALUES (6.5, 'x', '3');"]);
});

test('LK-458 rows that are longer or shorter than the header', async () => {
  const input = 'a,b,c\n1,2,3,4\n9';
  for (const tool of ['csv-to-json', 'csv-to-sql', 'csv-transpose', 'csv-to-ddl']) await assert.rejects(run(tool, { input }), /^Error: Row 2 has more cells than the header/);
  await assert.rejects(run('csv-unpivot', { input, keep: 'a' }), /Row 2 has more/);
  await assert.rejects(run('csv-merge-columns', { input, columns: 'a,b' }), /Row 2 has more/);
  await assert.rejects(run('csv-split-column', { input, column: 'b' }), /Row 2 has more/);
  await assert.rejects(run('csv-to-json', { input: 'name\nSmith, John' }), /Row 2 has more/);
  assert.equal((await run('csv-merge-columns', { input: 'a,b,c\n9', columns: 'a,b', separator: '-' })).text, 'a,b,c,Combined\n9,,,9-');
  assert.equal((await run('csv-split-column', { input: 'a,b,c\n9', column: 'b' })).text, 'a,b_1,c\n9,,');
  assert.match((await run('csv-to-sql', { input: 'a,b\n9' })).text, /\('9', NULL\);$/);
  assert.deepEqual(JSON.parse((await run('csv-to-json', { input: 'a,b\n1,2,\n' })).text), [{ a: '1', b: '2' }]);
  const kept = await run('csv-formatter', { input });
  assert.equal(kept.text, 'a,b,c\n1,2,3,4\n9,,');
  assert.match(kept.note, /^Row 2 has more cells than the header\. The extra cells were kept/);
  assert.match((await run('csv-analyzer', { input })).note, /left out/);
  assert.deepEqual((await run('csv-validator', { input })).table.rows, [[2, 3, 4], [3, 3, 1]]);
});

test('LK-459 trimming includes the column names', async () => {
  const input = 'name, city\nBo, Rome\nAl, Oslo';
  assert.equal((await run('csv-cleaner', { input, sort: 'city' })).text, 'name,city\nAl,Oslo\nBo,Rome');
  assert.equal((await run('csv-studio', { input, sort: 'city' })).table.rows[0][0], 'Al');
  assert.match((await run('csv-merge-columns', { input, columns: 'name, city' })).text, /Bo {2}Rome/);
});

test('LK-460 a pivot of 200,000 rows', async () => {
  const input = 'Name,Score\n' + Array.from({ length: 200000 }, (_, i) => 'x,' + i).join('\n');
  assert.deepEqual((await run('csv-pivot', { input, aggregate: 'Max' })).table.rows, [['x', 199999]]);
  assert.deepEqual((await run('csv-pivot', { input, aggregate: 'Min' })).table.rows, [['x', 0]]);
});

test('LK-498 CSV to DDL: blank numbers, short rows, quotes and repeated names', async () => {
  const { text, note } = await run('csv-to-ddl', { tableName: 'my"t', input: 'a,A,q\n1,2,3\n4\n5,x,' });
  assert.match(text, /^CREATE TABLE "my""t" \(\n {2}"a" DOUBLE PRECISION,\n {2}"A_2" TEXT,\n {2}"q" DOUBLE PRECISION\n\);/);
  assert.deepEqual(text.match(/INSERT.*/g), ['INSERT INTO "my""t" VALUES (1, \'2\', 3);', 'INSERT INTO "my""t" VALUES (4, \'\', NULL);', 'INSERT INTO "my""t" VALUES (5, \'x\', NULL);']);
  assert.match(note, /A_2/);
});

test('LK-832 flatten and unflatten never lose a value', async () => {
  await assert.rejects(run('json-flatten', { input: '{"a":{"b":1},"a.b":2}' }), /same key "a\.b"/);
  const flat = (await run('json-flatten', { input: '{"":{"x":1},"y":{"":2}}' })).text;
  assert.deepEqual(JSON.parse(flat), { '.x': 1, 'y.': 2 });
  assert.deepEqual(JSON.parse((await run('json-unflatten', { input: flat })).text), { '': { x: 1 }, y: { '': 2 } });
  for (const input of ['{"a.0":"x","a.name":"y"}', '{"a.name":"y","a.0":"x"}']) assert.deepEqual(JSON.parse((await run('json-unflatten', { input })).text), { a: { 0: 'x', name: 'y' } });
  assert.deepEqual(JSON.parse((await run('json-unflatten', { input: '{"a.0.b":"x","a.1":"y"}' })).text), { a: [{ b: 'x' }, 'y'] });
});

test('LK-832 unflatten adds dotted keys to values that are nested already', async () => {
  for (const [input, expected] of [
    ['{"editor":{"x":1},"editor.fontSize":2}', { editor: { x: 1, fontSize: 2 } }],
    ['{"editor.fontSize":2,"editor":{"x":1}}', { editor: { fontSize: 2, x: 1 } }],
    ['{"a":[1],"a.1":2}', { a: [1, 2] }],
    ['{"a.1":2,"a":[1]}', { a: [1, 2] }],
    ['{"a":{},"a.b":2}', { a: { b: 2 } }],
    ['{"a":{},"a.0":2}', { a: { 0: 2 } }],
    ['{"a":[],"a.0":2}', { a: [2] }],
    ['{"a":[1],"a.b":2}', { a: { 0: 1, b: 2 } }],
    ['{"a":{"b.c":1},"a.b.c":2}', { a: { 'b.c': 1, b: { c: 2 } } }],
    ['{"a.b":{"x":[1]},"a":{"b":{"x":{"1":2}}}}', { a: { b: { x: { 0: 1, 1: 2 } } } }],
    ['{"a":[],"b":{}}', { a: [], b: {} }],
  ]) assert.deepEqual(JSON.parse((await run('json-unflatten', { input })).text), expected, input);
  for (const input of ['{"a":{"b":1},"a.b":2}', '{"a.b":2,"a":{"b":1}}', '{"a":1,"a.b":2}', '{"a.b":2,"a":1}', '{"a":null,"a.b":2}', '{"a":[1],"a.0":2}', '{"a.b":{"c":1},"a.b.c":2}', `{"a":${id},"a.b":2}`]) await assert.rejects(run('json-unflatten', { input }), /Conflicting path/, input);
});

test('GeoJSON Studio and package.json Editor name a number that is too large', async () => {
  await assert.rejects(run('geojson-studio', { mode: 'Simplify', input: '{"type":"Point","coordinates":[1e400,2]}' }), /^Error: The number 1e400 is too large to be read\.$/);
  await assert.rejects(run('geojson-studio', { mode: 'Simplify', input: '{"type":' }), /not valid GeoJSON/);
  await assert.rejects(run('geojson-studio', { mode: 'Simplify', input: 'null' }), /does not look like GeoJSON/);
  await assert.rejects(run('package-json-editor', { input: '{"a":1e400}' }), /^Error: The number 1e400/);
  await assert.rejects(run('package-json-editor', { input: '{"a":' }), /not valid JSON: /);
});

test('LK-833 records with only empty cells are kept', async () => {
  assert.equal((await run('csv-formatter', { input: 'Note\none\n""\ntwo\n\n' })).text, 'Note\none\n""\ntwo');
  assert.equal((await run('csv-formatter', { input: 'a,b\n1,2\n,\n\n3,4' })).text, 'a,b\n1,2\n,\n3,4');
  const csv = (await run('json-to-csv', { input: '[{"n":"a"},{"n":""},{"n":"b"}]' })).text;
  assert.deepEqual(JSON.parse((await run('csv-to-json', { input: csv })).text), [{ n: 'a' }, { n: '' }, { n: 'b' }]);
  assert.deepEqual((await run('csv-formatter', { input: '\n,,\na,b,c\n1,2,3' })).table.headers, ['a', 'b', 'c']);
});

test('LK-834 row numbers count blank lines', async () => {
  assert.deepEqual((await run('csv-validator', { input: 'x,y\n1,2\n\n\n5,6,7\n8,9' })).table.rows, [[5, 2, 3]]);
  const outliers = await run('outlier-detector', { input: 'Name,Score\na,1\n\n\nb,2\nc,3\nd,2\ne,2\nf,999' });
  assert.deepEqual(outliers.table.rows.map(([row]) => row), [9]);
});

test('LK-835 missing keys named like built-in members stay empty', async () => {
  assert.equal((await run('json-to-csv', { input: '[{"constructor":"x"},{"b":1}]' })).text, 'constructor,b\nx,\n,1');
  assert.match((await run('json-to-sql', { input: '[{"toString":"x"},{"b":1}]' })).text, /\(NULL, 1\);$/);
});

test('LK-862 JSON Unflatten accepts constructor and prototype', async () => {
  assert.deepEqual(JSON.parse((await run('json-unflatten', { input: '{"race.constructor.name":"McLaren","prototype":"v1"}' })).text), { race: { constructor: { name: 'McLaren' } }, prototype: 'v1' });
  await assert.rejects(run('json-unflatten', { input: '{"a.__proto__.b":1}' }), /unsafe property name/);
});

test('LK-864 IQR finds a high outlier among four values', async () => {
  const flagged = async (values) => (await run('outlier-detector', { input: 'Name,Score\n' + values.map((value) => 'x,' + value).join('\n') })).table.rows.map(([, value]) => value);
  assert.deepEqual(await flagged([10, 11, 12, 500]), [500]);
  assert.deepEqual(await flagged([-500, 10, 11, 12]), [-500]);
  assert.deepEqual(await flagged([10, 11, 12, 13]), []);
});
