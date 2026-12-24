import assert from 'node:assert/strict';
import { samples } from '../data-format-samples.mjs';

const checks = [];
const check = (tool, name, run, options) => checks.push({ tool, name, run: async ({ open }) => run(await open(options)) });
const file = (name, buffer = samples[name]) => ({ files: { name, mimeType: 'application/octet-stream', buffer } });
const flat = (value) => value.replace(/\s/g, '');

check('jsonc-formatter', 'LK-113 LK-501 JSONC keeps comments and commas inside text', async (session) => {
  const input = '{\n// web\n"port":80, // http\n"re":"[a-z,]+","j":"{1,}",\n}';
  const result = await session.runTool('jsonc-formatter', { input });
  assert.equal(result.text, '{\n  // web\n  "port": 80, // http\n  "re": "[a-z,]+",\n  "j": "{1,}"\n}\n');
  const small = await session.runTool('jsonc-formatter', { input, mode: 'Minify' });
  assert.equal(small.text, '{"port":80,"re":"[a-z,]+","j":"{1,}"}');
  assert.match(small.content, /2 comments were left out/);
});
check('yaml-studio', 'LK-113 YAML formatting keeps comments, and a path says that they are gone', async (session) => {
  const input = '# top note\nport: 80 # http port\n\n# hosts\nhosts: [a, b]\nver: 1.10\n';
  const result = await session.runTool('yaml-studio', { input });
  assert.equal(result.text, input);
  assert.equal(result.files[0].bytes.toString(), input);
  const part = await session.runTool('yaml-studio', { input, query: '$.hosts' });
  assert.equal(part.text, '- a\n- b\n');
  assert.match(part.content, /no comments/);
});
check('yaml-studio', 'LK-113 YAML that refers to itself is formatted with its comments', async (session) => {
  const input = '# list\n&a [1, *a]\n';
  const result = await session.runTool('yaml-studio', { input });
  assert.deepEqual([result.text, result.files[0].bytes.toString()], [input, input]);
  assert.match(result.content, /Array · 2/);
});
check('yaml-studio', 'LK-502 YAML files with several documents open and stay apart', async (session) => {
  const buffer = Buffer.from('kind: ConfigMap\n---\nkind: Service # two\n');
  const result = await session.runTool('yaml-studio', file('all.yaml', buffer));
  assert.equal(result.text, buffer.toString());
  assert.equal(result.stats.Documents, '2');
  assert.equal((await session.runTool('yaml-studio', { ...file('all.yaml', buffer), query: '$[1].kind' })).text, 'Service\n');
});
check('toml-converter', 'LK-113 LK-503 TOML keeps comments and 1.0, and names what is changed or left out', async (session) => {
  const toml = async (input, mode) => session.runTool('toml-converter', { input, mode });
  assert.equal((await toml('# note\na=1.0 # x\nb = -0.0', 'Format TOML')).text, '# note\na = 1.0 # x\nb = -0.0\n');
  const toJSON = await toml('# note\na = 1.0\nc = inf', 'TOML to JSON');
  assert.equal(flat(toJSON.text), '{"a":1.0,"c":"inf"}');
  assert.match(toJSON.content, /no inf and nan.*: c\. JSON has no comments, so 1 comment was left out/);
  const toTOML = await toml('{"a":null,"b":1,"id":9007199254740993}', 'JSON to TOML');
  assert.equal(toTOML.text, 'b = 1\nid = 9007199254740993\n');
  assert.match(toTOML.content, /no null.*left out: a\./);
});
check('toml-converter', 'LK-503 JSON to TOML keeps -0.0, and a day that does not exist is named', async (session) => {
  assert.equal((await session.runTool('toml-converter', { mode: 'JSON to TOML', input: '{"a":-0.0}' })).text, 'a = -0.0\n');
  assert.match((await session.runTool('toml-converter', { mode: 'TOML to JSON', input: 'd = 2003-02-30' })).error, /2003-02-30 on line 1 does not exist/);
});
check('ini-converter', 'LK-504 JSON to INI keeps lists and can be read back', async (session) => {
  const result = await session.runTool('ini-converter', { mode: 'JSON to INI', input: '{"a":[1,2],"b":"x\\ny","c":null}' });
  assert.equal(result.text, 'a = [1,2]\nb = "x\\ny"\nc = null\n');
  assert.match(result.content, /no null.*: c\..*line break: b\./);
  assert.equal(flat((await session.runTool('ini-converter', { mode: 'INI to JSON', input: result.text })).text), '{"a":"[1,2]","b":"x\\\\ny","c":"null"}');
});
check('ini-converter', 'LK-505 LK-506 INI to JSON keeps repeated sections and text such as 007', async (session) => {
  const convert = (input) => session.runTool('ini-converter', { input });
  assert.equal(flat((await convert('[a]\nk=1\n[a]\nj=2')).text), '{"a":{"k":1,"j":2}}');
  assert.match((await convert('k=1\n[k]\nj=2')).error, /both a key and a section/);
  assert.deepEqual(JSON.parse((await convert('zip = 02134\nq = "007"\ns = "true"\nz = say "hi"\nn = 7')).text), { zip: '02134', q: '007', s: 'true', z: 'say "hi"', n: 7 });
});

// Counts the workers that a page starts and stops.
const countWorkers = `(() => { const Real = Worker; window.workers = { started: 0, stopped: 0 };
  window.Worker = class extends Real { constructor(...args) { super(...args); window.workers.started++; } terminate() { window.workers.stopped++; super.terminate(); } }; })()`;
check('ndjson-filter', 'LK-499 one worker filters all records and stops when the user leaves', async (session) => {
  const input = Array.from({ length: 60 }, (_, i) => JSON.stringify({ i, score: i % 10 })).join('\n');
  const result = await session.runTool('ndjson-filter', { input });
  assert.deepEqual(result.stats, { Records: '60', Kept: '6' });
  assert.equal(await session.page.evaluate(() => window.workers.started), 1);
  const page = await session.openTool('ndjson-filter');
  await page.fill('[name="input"]', JSON.stringify({ s: 'a'.repeat(40) }));
  await page.fill('[name="path"]', "$[?match(@.s, '(a+)+b')]");
  await page.click('#run');
  await page.waitForFunction(() => window.workers.started === 1);
  await page.evaluate(() => { location.hash = '#/'; });
  await page.waitForFunction(() => window.workers.stopped === 1, null, { timeout: 2000 });
}, { init: countWorkers });
// Shortens the limit of 4 seconds to one, so that slow records show their effect sooner.
const shortLimit = countWorkers + `;(() => { const real = window.setTimeout; window.setTimeout = (run, delay, ...rest) => real(run, delay === 4000 ? 1000 : delay, ...rest); })()`;
check('ndjson-filter', 'LK-499 the time limit counts for each record and not for the whole file', async (session) => {
  const record = JSON.stringify({ items: Array.from({ length: 1500 }, (_, x) => ({ x, y: 'v' + x, z: { a: [1, 2, 3] } })) });
  const result = await session.runTool('ndjson-filter', { ...file('large.jsonl', Buffer.from(Array(60).fill(record).join('\n'))), path: '$..[?@.x == -1]' });
  assert.ok(!result.error, result.error);
  assert.deepEqual(result.stats, { Records: '60', Kept: '0' });
  assert.equal(await session.page.evaluate(() => window.workers.started), 1);
}, { init: shortLimit });
check('ndjson-filter', 'LK-500 a filter tests the record and not the objects inside it', async (session) => {
  const filter = (input, path) => session.runTool('ndjson-filter', { input, path });
  const nested = '{"name":"x","score":1,"prev":{"score":99}}', good = '{"score":50,"prev":{"score":1}}';
  assert.equal((await filter(`${nested}\n${good}`, '$[?@.score > 8]')).text, good + '\n');
  assert.equal((await filter(`${nested}\n${good}`, '$[?$.score < 8]')).text, nested + '\n');
  assert.equal((await filter(`${nested}\n${good}\n[{"score":9}]`, '$.prev[?@ > 8]')).text, nested + '\n');
  assert.equal((await filter(`5\n\n[{"score":9}]\n{"score":2}`, '$[?@.score > 8]')).text, '[{"score":9}]\n');
  assert.match((await filter('{"a":1}\n\n{', '$')).error, /Line 3 is not valid JSON/);
});

check('avro-inspector', 'LK-150 Avro files with nullable fields and named types open', async (session) => {
  const result = await session.runTool('avro-inspector', file('named.avro'));
  const [first, second] = JSON.parse(result.text);
  assert.deepEqual([first.nick, first.work, first.next.home, second.nick, second.kind2], ['Al', { city: 'Rome' }, { city: 'a' }, null, 'B']);
});
check('avro-inspector', 'LK-151 packed Avro files show their real records, and cut ones give an error', async (session) => {
  for (const codec of ['deflate', 'zstandard', 'snappy']) assert.equal(flat((await session.runTool('avro-inspector', file(codec + '.avro'))).text), '[{"name":"Grace","id":77},{"name":"Alan","id":9007199254740993}]');
  assert.match((await session.runTool('avro-inspector', file('bzip2.avro'))).error, /compressed with bzip2/);
  assert.match((await session.runTool('avro-inspector', file('cut.avro', samples['deflate.avro'].subarray(0, -20)))).error, /cut off/);
});
check('avro-inspector', 'LK-507 Avro lists and maps with negative block counts', async (session) => {
  assert.deepEqual(JSON.parse((await session.runTool('avro-inspector', file('negative.avro'))).text), [{ tags: ['a', 'b'], m: { k: 5, j: 6 }, n: 7 }]);
});
check('bson-viewer', 'LK-152 all documents of a dump are shown, and cut files give an error', async (session) => {
  const result = await session.runTool('bson-viewer', file('dump.bson'));
  assert.deepEqual(JSON.parse(result.text), [{ city: 'Oslo' }, { city: 'Rome' }, { city: 'Lima' }]);
  assert.match((await session.runTool('bson-viewer', file('cut.bson', samples['dump.bson'].subarray(0, 17)))).error, /cut off or damaged/);
});
check('bson-viewer', 'LK-865 Decimal128 values are readable', async (session) => {
  const { price, e, code } = JSON.parse((await session.runTool('bson-viewer', file('types.bson'))).text);
  assert.deepEqual([price, e, code], ['12.75', '1.5E+30', { $code: 'f()', $scope: { x: 1 } }]);
});
check('cbor-viewer', 'LK-508 time stamps are numbers, and undefined is null', async (session) => {
  const cbor = async (input) => flat((await session.runTool('cbor-viewer', { input })).text);
  assert.equal(await cbor('a16274731b0000018bcfe56800'), '{"ts":1700000000000}');
  assert.equal(await cbor('a26161f7616201'), '{"a":null,"b":1}');
  assert.equal(await cbor('f7'), 'null');
  assert.equal(flat((await session.runTool('msgpack-viewer', { input: '81a27473cf0000018bcfe56800' })).text), '{"ts":1700000000000}');
});
check('cbor-viewer', 'LK-508 a date stored in 8 bytes is shown', async (session) => {
  assert.equal((await session.runTool('cbor-viewer', { input: 'c11b00000000514b67b0' })).text, '"2013-03-21T20:04:00.000Z"');
});
check('cbor-viewer', 'LK-508 dates keep all digits, and days that do not exist stay as written', async (session) => {
  const decode = async (tool, input) => JSON.parse((await session.runTool(tool, { input })).text);
  assert.equal(await decode('cbor-viewer', 'c1fb41d692bda947e6b4'), '2018-01-02T03:04:05.123456Z');
  assert.equal(await decode('cbor-viewer', 'c074323030332d30322d33305431383a33303a30325a'), '2003-02-30T18:30:02Z');
  assert.equal(await decode('msgpack-viewer', 'd7ff1d6f34545a4af6a5'), '2018-01-02T03:04:05.123456789Z');
});
check('msgpack-viewer', 'LK-508 the keys 1 and "1" are both shown', async (session) => {
  assert.equal(flat((await session.runTool('msgpack-viewer', { input: '8201a161a131a162' })).text), '{"1":"a","1(string)":"b"}');
});
check('sqlite-viewer', 'LK-866 databases with only views open, and binary values are hex', async (session) => {
  assert.deepEqual((await session.runTool('sqlite-viewer', { ...file('view.sqlite'), query: 'select word from greet' })).table, [['hello']]);
  const view = await session.runTool('sqlite-viewer', { ...file('view.sqlite'), query: '' });
  assert.deepEqual([view.table, view.stats.Views, view.stats.Tables], [[['hello', '5']], '1', '0']);
  const blob = await session.runTool('sqlite-viewer', file('blob.sqlite'));
  assert.deepEqual(blob.table, [['1', '0xdeadbeef', '9007199254740993'], ['2', '', '1.5'], ['3', '0x', '0']]);
  assert.match(blob.files[0].bytes.toString(), /1,0xdeadbeef,9007199254740993/);
  assert.match((await session.runTool('sqlite-viewer', { ...file('blob.sqlite'), query: 'select 1; select 2' })).content, /2 results\. Only the first/);
  assert.match((await session.runTool('sqlite-viewer', { query: '', ...file('no.sqlite', Buffer.from('not a database'.repeat(50))) })).error, /could not be read as a SQLite database/);
});
check('sqlite-viewer', 'LK-866 a table that cannot be read here does not hide the others', async (session) => {
  const search = await session.runTool('sqlite-viewer', { ...file('search.sqlite'), query: '' });
  assert.deepEqual([search.error, search.table], [undefined, [['1', 'milk']]]);
  assert.match(search.content, /Cannot be read here: docs \(no such module: fts5\)\. notes was opened instead\./);
  const typed = await session.runTool('sqlite-viewer', { ...file('search.sqlite'), query: 'select * from docs' });
  assert.match(typed.error, /no such module: fts5/);
  const gone = await session.runTool('sqlite-viewer', { ...file('gone.sqlite'), query: '' });
  assert.deepEqual([gone.error, gone.stats['View list']], [undefined, 'v, w']);
  assert.equal(await session.page.locator('#result pre').count(), 0);
  assert.match(gone.content, /Cannot be read here: v \(no such table: main\.t\), w \(no such table: main\.gone\)\./);
});
check('parquet-viewer', 'LK-511 Parquet files with GZIP, ZSTD and LZ4 open', async (session) => {
  for (const codec of ['gzip', 'zstd', 'lz4_raw']) {
    const result = await session.runTool('parquet-viewer', file(`small-${codec}.parquet`));
    assert.deepEqual([result.stats.Rows, result.table[3][1]], ['4', 'name 0']);
  }
  assert.match((await session.runTool('parquet-viewer', file('small-brotli.parquet'))).error, /BROTLI.*Save it again with Snappy/);
});
check('parquet-viewer', 'LK-512 64-bit numbers and bytes inside lists and structs are shown', async (session) => {
  const result = await session.runTool('parquet-viewer', file('small-snappy.parquet'));
  assert.deepEqual(result.table[0].slice(2, 7), ['[0,9007199254740993]', '{"x":0,"s":"t0","b":"0x7aff"}', '0xdead', '0.00', '12345678901234567890.123456789']);
  assert.ok(result.files[0].bytes.toString().includes('"[0,9007199254740993]"'));
});
check('parquet-viewer', 'LK-512 decimals and JSON inside lists and structs keep every digit, and intervals are shown', async (session) => {
  const result = await session.runTool('parquet-viewer', file('nested.parquet'));
  const [row] = result.table;
  assert.deepEqual([row[0], row[1], row[6], row[8]], ['[12345678901234567890.123456789,null,-0.500000000]', '{"p":0.10,"q":99999999999999999.99,"r":[{"d":-1.5,"i":"1 day"}]}', '{"id":9007199254740993,"v":1.0,"e":1e3,"t":"ä"}', '1 year 2 months 3 days 04:05:06.789']);
  assert.ok(result.files[0].bytes.toString().includes('""q"":99999999999999999.99'));
});
check('parquet-viewer', 'LK-512 times of day are readable, also inside lists, structs and maps', async (session) => {
  const result = await session.runTool('parquet-viewer', file('times.parquet'));
  assert.deepEqual(result.table[0], ['10:11:12', '["23:59:59.500",null]', '{"a":"00:00:01"}', '{"10:11:12.123456":"24:00:00"}', '10:11:12']);
  assert.match(result.files[0].bytes.toString(), /^10:11:12,/m);
});
check('json-schema', 'LK-863 every wrong property is listed', async (session) => {
  const { text } = await session.runTool('json-schema', { input: '{"age":"old","mail":7}', schema: '{"properties":{"age":{"type":"integer"},"mail":{"type":"string"}}}' });
  assert.deepEqual([/#\/age/.test(text), /#\/mail/.test(text)], [true, true]);
});

export { checks };
