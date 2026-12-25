import assert from 'node:assert/strict';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { samples } from '../verification/data-format-samples.mjs';
import { decimal128Text, plainData, readAvro, readBSON } from '../../src/shared/binary-records.js';
import { formatJSONC, formatTOML, formatYAML, jsonToTOMLData, readINI, writeINI } from '../../src/shared/config-text.js';
import { crc32, gunzipNow, inflateRaw } from '../../src/shared/gzip.js';
import { parseJSON, stringifyJSON } from '../../src/shared/numbers.js';
import { unlz4, unzstd } from '../../src/shared/unpack.js';
import { tools } from '../../src/tools/data.js';

async function run(id, values = {}) {
  const defaults = Object.fromEntries(tools[id].fields.map((field) => [field.id, field.type === 'files' ? undefined : field.value]));
  const result = await tools[id].run({ ...defaults, ...values }, {});
  return typeof result === 'string' ? { text: result } : result;
}
const open = (id, name, bytes = samples[name]) => run(id, { files: [new File([bytes], name)] });
const json = (value) => JSON.parse(stringifyJSON(value));
const people = '[{"name":"Grace","id":77},{"name":"Alan","id":9007199254740993}]';

test('LK-113 LK-501 JSONC keeps comments and commas inside text', () => {
  const source = '// top\n\n{ // open\n"re":"[a-z,]+", /* why */ "j": "{1,}" // tail\n,"n":1.0,\n // own\n "id": 9007199254740993,\n "l":[1,/* two */2,],"e":{},\n // last\n}\n// end\n';
  const { text } = formatJSONC(source);
  assert.equal(text, '// top\n\n{ // open\n  "re": "[a-z,]+",\n  /* why */ "j": "{1,}", // tail\n  "n": 1.0,\n  // own\n  "id": 9007199254740993,\n  "l": [\n    1,\n    /* two */ 2\n  ],\n  "e": {}\n  // last\n}\n// end\n');
  assert.equal(formatJSONC(text).text, text);
  assert.deepEqual(formatJSONC(source, { minify: true }), { text: '{"re":"[a-z,]+","j":"{1,}","n":1.0,"id":9007199254740993,"l":[1,2],"e":{}}', removed: 8 });
  assert.equal(formatJSONC('{"a":[],"b":{"c":[1,{}]}}').text, JSON.stringify({ a: [], b: { c: [1, {}] } }, null, 2) + '\n');
  assert.equal(formatJSONC('[1 // one\n, /* i\n * j */ 2]').text, '[\n  1, // one\n  /* i\n   * j */ 2\n]\n');
  for (const wrong of ['[,]', '[1,,]', '{"a":,}', '{,}', '[1/**/2]', '', '// x', '/* x', '{"a":1}}', '"a\nb"']) assert.throws(() => formatJSONC(wrong), wrong);
  assert.throws(() => formatJSONC('{\n// x\n"a" 1}'), /line 3/);
});

test('LK-113 LK-502 YAML keeps comments, documents and numbers as typed', async () => {
  const source = '# top\nport: 80 # http\nhosts: [a, b]\nver: 1.10\nhex: 0x1F\nid: 9007199254740993\nref: !Ref Foo\ntext: |\n  # no comment\n  x\n---\n# second\nb: 2\n';
  const { text, data, several, comments, lost } = await formatYAML(source);
  assert.equal(text, source);
  assert.deepEqual([several, comments, lost], [true, 3, 0]);
  assert.equal(stringifyJSON(data), '[{"port":80,"hosts":["a","b"],"ver":1.1,"hex":31,"id":9007199254740993,"ref":"Foo","text":"# no comment\\nx\\n"},{"b":2}]');
  assert.equal((await formatYAML('a: 1\n...\nb: 2')).text, 'a: 1\n...\n---\nb: 2\n');
  assert.equal((await formatYAML('# only a comment\n')).text, '# only a comment\n');
  assert.equal((await formatYAML('---\na: 1\n---\n# empty\n---\n')).text, '---\na: 1\n---\n# empty\n---\n');
  await assert.rejects(formatYAML('a: 1\n---\nb: [1'), /line 3/);
});

test('LK-113 YAML that refers to itself, or is nested deeply, is still formatted', async () => {
  const loop = await run('yaml-studio', { input: '# c\n&a [1, *a, {k: *a}]' });
  assert.equal(loop.text, '# c\n&a [1, *a, {k: *a}]\n');
  assert.equal(loop.tree[1], loop.tree);
  assert.equal(loop.tree[2].k, loop.tree);
  const input = '- '.repeat(510) + '1\n', deep = await run('yaml-studio', { input });
  assert.equal(deep.text, input);
  assert.equal(deep.files.length, 1);
  assert.match(deep.note, /tree is left out/);
});

test('LK-113 LK-503 TOML keeps comments, order and the way values are written', () => {
  const source = '# top\n  a=1.0 # x\nb   =   -0.0\n\n\nids = [1,2 , 3]\n"q k" . \'z\' = """multi\n  # no\n"""\narr = [ # why\n  "a", \'b\' , # two\n  { x=1 },\n]\nd = 1979-05-27 07:32:00Z\n# srv\n[ server . x ]\nk=[]\n[[t]] # t1\nz=0xFF\n';
  const { text, comments } = formatTOML(source);
  assert.equal(text, '# top\na = 1.0 # x\nb = -0.0\n\nids = [ 1, 2, 3 ]\n"q k".\'z\' = """multi\n  # no\n"""\narr = [ # why\n  "a", \'b\', # two\n  { x = 1 },\n]\nd = 1979-05-27 07:32:00Z\n\n# srv\n[server.x]\nk = []\n\n[[t]] # t1\nz = 0xFF\n');
  assert.equal(comments, 6);
  assert.equal(formatTOML(text).text, text);
});

test('LK-503 TOML and JSON: 1.0 stays 1.0, and what cannot be kept is named', async () => {
  const toJSON = await run('toml-converter', { input: 'a = 1.0 # c\nb = -0.0\nc = [inf, 1]\nd = nan\nid = 9007199254740993\nday = 2024-01-31' });
  assert.equal(toJSON.text.replace(/\s/g, ''), '{"a":1.0,"b":-0.0,"c":["inf",1],"d":"nan","id":9007199254740993,"day":"2024-01-31"}');
  assert.match(toJSON.note, /no inf and nan.*: c\[0\], d\. JSON has no comments, so 1 comment was left out/);
  const toTOML = await run('toml-converter', { mode: 'JSON to TOML', input: '{"a":null,"b":1,"c":1.0,"id":9007199254740993,"big":123456789012345678901,"s":"1.0","o":{"x":null}}' });
  assert.equal(toTOML.text, 'b = 1\nc = 1.0\nid = 9007199254740993\nbig = "123456789012345678901"\ns = "1.0"\n\n[o]\n');
  assert.match(toTOML.note, /left out: a, o\.x\..*as text: big\./);
  const zeros = await run('toml-converter', { mode: 'JSON to TOML', input: '{"a":-0.0,"b":[-0e5,{"c":-0.00}],"i":-0,"p":0.0,"s":"-0.0","t":{"u":-1e-999}}' });
  // Smaller than any Number: TOML readers would make 0 of it, so it is named instead.
  assert.equal(zeros.text, 'a = -0.0\nb = [ -0.0, { c = -0.0 } ]\ni = 0\np = 0.0\ns = "-0.0"\n\n[t]\nu = "-1e-999"\n');
  assert.match(zeros.note, /written as text: t\.u\./);
  for (const mode of ['TOML to JSON', 'Format TOML']) for (const value of ['2003-02-30T18:30:02Z', '2003-02-30', '2023-02-29 10:00:00', '[ 2024-02-29, 2003-04-31 ]']) await assert.rejects(run('toml-converter', { mode, input: 'a = 1\nd = ' + value }), /The day \S+ on line 2 does not exist/);
  assert.equal((await run('toml-converter', { mode: 'Format TOML', input: '2003-02-30 = "2003-02-30" # 2003-02-30\nd = 2024-02-29' })).text, '2003-02-30 = "2003-02-30" # 2003-02-30\nd = 2024-02-29\n');
  assert.throws(() => jsonToTOMLData('{"a":[1,null]}'), /TOML has no null/);
  assert.throws(() => jsonToTOMLData('[1]'), /Enter a JSON object/);
  assert.equal((await run('toml-converter', { mode: 'Format TOML', input: '# n\na = 1.0' })).text, '# n\na = 1.0\n');
});

test('LK-504 JSON to INI writes lists, line breaks and nulls so that they can be read', async () => {
  const input = '{"a":[1,2],"b":"x\\ny","c":null,"sp":" x ","q":"\\"hi\\"","n":"007","s":{"list":[1],"m":"1\\r\\n2"}}';
  const result = await run('ini-converter', { mode: 'JSON to INI', input });
  assert.equal(result.text, 'a = [1,2]\nb = "x\\ny"\nc = null\nsp = " x "\nq = \'"hi"\'\nn = 007\n\n[s]\nlist = [1]\nm = "1\\r\\n2"\n');
  assert.match(result.note, /no null.*: c\..*\\n for a line break: b, s\.m\./);
  assert.deepEqual(json(readINI(result.text).data), { a: '[1,2]', b: 'x\\ny', c: 'null', sp: ' x ', q: '"hi"', n: '007', s: { list: '[1]', m: '1\\r\\n2' } });
  for (const data of [{ 'a=b': 1 }, { '[x': 1 }, { '': 1 }, { s: { '#k': 1 } }, { 'a\nb': {} }, { 'a\nb': 1 }]) assert.throws(() => writeINI(data), /INI cannot hold/);
});

test('LK-505 LK-506 INI to JSON keeps every key and quoted or padded text', async () => {
  assert.deepEqual(json(readINI('[a]\nk=1\n[b]\n[a]\nj=2').data), { a: { k: 1, j: 2 }, b: {} });
  assert.throws(() => readINI('k=1\n[k]\nj=2'), /both a key and a section/);
  assert.equal(stringifyJSON(readINI('x=1\n[__proto__]\nj=2').data), '{"x":1,"__proto__":{"j":2}}');
  const { data } = readINI('zip = 02134\nq = "007"\ns = "true"\nz = say "hi"\nt = true\nn = -5\nid = 12345678901234567890\nu = "open\ntwo = \'a\' and \'b\'\nzero = 0\nminus = -0\ne = ""\npath = "C:\\new"');
  assert.equal(stringifyJSON(data), stringifyJSON({ zip: '02134', q: '007', s: 'true', z: 'say "hi"', t: true, n: -5, id: 12345678901234567890n, u: '"open', two: "'a' and 'b'", zero: 0, minus: '-0', e: '', path: 'C:\\new' }));
  const noted = await run('ini-converter', { input: '; c\n[s] # d\nk=1\nk=2' });
  assert.match(noted.note, /more than once.*: s\.k\. JSON has no comments, so 2 comments were left out/);
});

test('LK-150 LK-507 Avro unions, named types and negative block counts', async () => {
  const { records } = await readAvro(samples['named.avro']);
  assert.deepEqual(json(records), [
    { nick: 'Al', home: { city: 'Oslo' }, work: { city: 'Rome' }, next: { nick: null, home: { city: 'a' }, work: { city: 'b' }, next: null, kind: 'A', kind2: 'B' }, kind: 'B', kind2: 'A' },
    { nick: null, home: { city: 'Lima' }, work: { city: 'Bern' }, next: null, kind: 'B', kind2: 'B' },
  ]);
  assert.deepEqual(json((await readAvro(samples['negative.avro'])).records), [{ tags: ['a', 'b'], m: { k: 5, j: 6 }, n: 7 }]);
  assert.deepEqual(json(plainData((await readAvro(samples['decimal.avro'])).records)), [{ price: '12.75', f: '-0.005', nan: 'NaN', ts: 1712345678901, raw: 'dead' }]);
});

test('LK-151 Avro files are unpacked, and damaged or cut ones give an error', async () => {
  for (const codec of ['null', 'deflate', 'zstandard', 'snappy']) assert.equal(stringifyJSON((await readAvro(samples[codec + '.avro'])).records), people, codec);
  await assert.rejects(readAvro(samples['bzip2.avro']), /compressed with bzip2/);
  for (const codec of ['null', 'deflate', 'zstandard', 'snappy']) {
    const whole = samples[codec + '.avro'], header = whole.length - whole.subarray(whole.indexOf(Buffer.from(Array.from({ length: 16 }, (_, i) => i))) + 16).length;
    for (let end = 0; end < whole.length; end++) if (end !== header) await assert.rejects(readAvro(whole.subarray(0, end)), undefined, `${codec} cut at ${end}`);
  }
  const damaged = Buffer.from(samples['null.avro']);
  damaged[damaged.indexOf('Grace') - 1] = 14;
  await assert.rejects(readAvro(damaged), /damaged/);
});

test('LK-152 LK-865 BSON: every document, every type, and errors for cut files', async () => {
  const dump = await open('bson-viewer', 'dump.bson');
  assert.deepEqual(JSON.parse(dump.text), [{ city: 'Oslo' }, { city: 'Rome' }, { city: 'Lima' }]);
  assert.deepEqual(dump.stats, { Documents: 3 });
  const one = samples['dump.bson'].subarray(0, 20);
  assert.deepEqual([(await open('bson-viewer', 'one.bson', one)).text, (await open('bson-viewer', 'one.bson', one)).stats], ['{\n  "city": "Oslo"\n}', { Keys: 1 }]);
  for (let end = 1; end < 60; end++) if (end % 20) assert.throws(() => readBSON(samples['dump.bson'].subarray(0, end)), new RegExp(`Document ${Math.ceil(end / 20)} .*cut off or damaged`));
  assert.throws(() => readBSON(new Uint8Array(20)), /cut off or damaged/);
  const [types] = json(plainData(readBSON(samples['types.bson'])));
  assert.deepEqual([types.price, types.neg, types.big, types.e, types.nan, types.inf], ['12.75', '-5E-7', '12345678901234567890123456789012', '1.5E+30', 'NaN', '-Infinity']);
  assert.deepEqual([types.ts, types.at, types.d, types.list.join(), types.sub, types.bin, types.old, types.code, types.stamp], [1712345678901, '2024-04-05T19:34:38.901Z', 'Infinity', '0,1,4,9,16,25,36,49,64,81,100,121', { ok: true, nil: null }, 'deadbe', 'cafe', { $code: 'f()', $scope: { x: 1 } }, '1:2']);
  assert.equal(readBSON(samples['types.bson'])[0].id, 9007199254740993n);
  assert.match((await open('bson-viewer', 'none.bson', new Uint8Array())).note, /no documents/);
});

test('LK-865 Decimal128 values from the BSON specification', () => {
  const values = [
    ['00000000000000000000000000000000', '0E-6176'],
    ['01000000000000000000000000004030', '1'],
    ['010000000000000000000000000040B0', '-1'],
    ['D2040000000000000000000000003430', '0.001234'],
    ['00000000000000000000000000003A30', '0.000'],
    ['F2AF967ED05C82DE3297FF6FDE3C4030', '1234567890123456789012345678901234'],
    ['FFFFFFFF638E8D37C087ADBE09EDFF5F', '9.999999999999999999999999999999999E+6144'],
    ['01000000000000000000000000000000', '1E-6176'],
    ['0000000000000000000000000000FE5F', '0E+6111'],
    ['00000000000000000000000000000078', 'Infinity'],
    ['0000000000000000000000000000007C', 'NaN'],
  ];
  for (const [hex, expected] of values) assert.equal(decimal128Text(Buffer.from(hex, 'hex')), expected);
});

test('LK-508 CBOR and MessagePack values that JSON has no form for', async () => {
  const cbor = async (input) => (await run('cbor-viewer', { input })).text.replace(/\s/g, '');
  assert.equal(await cbor('a16274731b0000018bcfe56800'), '{"ts":1700000000000}');
  assert.equal(await cbor('823b000000ffffffffff1bffffffffffffffff'), '[-1099511627776,18446744073709551615]');
  assert.equal(await cbor('f7'), 'null');
  assert.equal(await cbor('a16161f7'), '{"a":null}');
  assert.equal(await cbor('82f97e00f97c00'), '["NaN","Infinity"]');
  assert.equal(await cbor('d9010283010203'), '[1,2,3]');
  assert.equal(await cbor('a201616161316162'), '{"1":"a","1(string)":"b"}');
  assert.equal(await cbor('a142010201'), '{"0102":1}');
  assert.equal(await cbor('d8454401000200'), '[1,2]');
  for (const input of ['', '6541', 'a2016161', '0102']) await assert.rejects(run('cbor-viewer', { input }), input);
  const msgpack = async (input) => (await run('msgpack-viewer', { input })).text.replace(/\s/g, '');
  assert.equal(await msgpack('82a27473cf0000018bcfe56800a2626ec403010203'), '{"ts":1700000000000,"bn":"010203"}');
  assert.equal(await msgpack('92cb7ff8000000000000cf0020000000000001'), '["NaN",9007199254740993]');
  assert.equal(await msgpack('8201a161a131a162'), '{"1":"a","1(string)":"b"}');
  assert.equal(await msgpack('92820181a16b02a1310381a173c0'), '[{"1":{"k":2},"1(string)":3},{"s":null}]');
  assert.equal(await msgpack('84c001c40101029201c203cf002000000000000104'), '{"null":1,"01":2,"[1,false]":3,"9007199254740993":4}');
  await assert.rejects(msgpack('8201a161a131'), /MessagePack decode failed/);
});

test('LK-508 CBOR dates and fractions with 8-byte numbers', async () => {
  const cbor = async (input) => (await run('cbor-viewer', { input })).text;
  // The examples 1(1363896240), 0("2013-03-21T20:04:00Z"), 4([-2, 27315]) and 5([-1, 3]) are in RFC 8949.
  for (const input of ['c11b00000000514b67b0', 'c11a514b67b0', 'c074323031332d30332d32315432303a30343a30305a']) assert.equal(await cbor(input), '"2013-03-21T20:04:00.000Z"');
  assert.equal(await cbor('c13b0000000000000001'), '"1969-12-31T23:59:58.000Z"');
  assert.equal(await cbor('c11b7fffffffffffffff'), '9223372036854775807');
  assert.equal(await cbor('c0' + (0x60 + 23).toString(16) + Buffer.from('2024-01-01T00:00:00.12Z').toString('hex')), '"2024-01-01T00:00:00.120Z"');
  assert.equal(await cbor('c0781e' + Buffer.from('2024-01-01T00:00:00.123456789Z').toString('hex')), '"2024-01-01T00:00:00.123456789Z"');
  // One digit below a millisecond and more. Python: struct.pack('>d', 1514862245.123456).
  assert.equal(await cbor('c1fb41d692bda947e6b4'), '"2018-01-02T03:04:05.123456Z"');
  assert.equal(await cbor('c1fbbff8000000000000'), '"1969-12-31T23:59:58.500Z"');
  assert.equal(await cbor('c1fbbf50624dd2f1a9fc'), '"1969-12-31T23:59:59.999Z"');
  assert.equal(await cbor('c1fbbf1a36e2eb1c432d'), '"1969-12-31T23:59:59.9999Z"');
  assert.equal(await cbor('c1fb7e37e43c8800759c'), '1e+300');
  assert.equal(await cbor('c1f97e00'), '"NaN"');
  // Days and hours that do not exist stay as written.
  const dated = (text) => cbor('c0' + (0x60 + text.length).toString(16) + Buffer.from(text).toString('hex'));
  for (const text of ['2003-02-30T18:30:02Z', '2023-02-29T00:00:00Z', '2003-04-31T01:00:00Z', '2003-13-01T00:00:00Z', '2003-02-28T24:00:00Z']) assert.equal(await dated(text), `"${text}"`);
  assert.equal(await dated('2024-02-29T18:30:02Z'), '"2024-02-29T18:30:02.000Z"');
  assert.equal(await cbor('c06161'), '"a"');
  assert.equal(await cbor('c48221196ab3'), '273.15');
  assert.equal(await cbor('c482211b0020000000000001'), '90071992547409.93');
  assert.equal(await cbor('c5822003'), '1.5');
  assert.equal(await cbor('c582201b0020000000000001'), '"9007199254740993 * 2^-1"');
});

test('LK-508 MessagePack times keep all digits', async () => {
  // The three forms in the MessagePack specification: 4 bytes, 8 bytes (30 bits of nanoseconds, 34 of seconds) and 12 bytes.
  const msgpack = async (input) => (await run('msgpack-viewer', { input })).text.replace(/\s/g, '');
  assert.equal(await msgpack('d6ff5a4af6a5'), '"2018-01-02T03:04:05.000Z"');
  assert.equal(await msgpack('d7ff1d6f34545a4af6a5'), '"2018-01-02T03:04:05.123456789Z"');
  assert.equal(await msgpack('d7ff1d5353005a4af6a5'), '"2018-01-02T03:04:05.123Z"');
  assert.equal(await msgpack('d7ff0000000300000000'), '"2378-04-22T19:24:48.000Z"');
  assert.equal(await msgpack('c70cff3b9ac9ffffffffffffffffff'), '"1969-12-31T23:59:59.999999999Z"');
  assert.equal(await msgpack('92c70cff000000007fffffffffffffffc70cff000000010000ffffffffffff'), '[9223372036854775807,281474976710655.000000001]');
  // As a key, and next to a text that looks the same.
  assert.equal(await msgpack('82d7ff1d6f34545a4af6a501be' + Buffer.from('2018-01-02T03:04:05.123456789Z').toString('hex') + '02'), '{"2018-01-02T03:04:05.123456789Z":1,"2018-01-02T03:04:05.123456789Z(string)":2}');
  await assert.rejects(msgpack('d5ff0000'), /2 bytes instead of 4, 8 or 12/);
});

test('LK-511 LK-512 Parquet: GZIP, ZSTD, Brotli, Snappy and LZ4, with 64-bit numbers in lists and structs', async () => {
  const row = ['0', 'name 0', '[0,9007199254740993]', '{"x":0,"s":"t0","b":"0x7aff"}', '0xdead', '0.00', '12345678901234567890.123456789', '2024-04-05T19:34:38.901Z'];
  for (const codec of ['gzip', 'zstd', 'brotli', 'snappy', 'lz4_raw']) {
    const { table, stats } = await open('parquet-viewer', `small-${codec}.parquet`);
    assert.deepEqual([table.rows[0], stats], [row, { Rows: 4, Columns: 8 }], codec);
    assert.deepEqual(table.rows[1].slice(4), ['0xdead', '1.25', '12345678901234567890.123456789', '']);
  }
  assert.deepEqual((await open('parquet-viewer', 'types.parquet')).table.rows, [['2024-04-05T19:34:38.901234Z', '1965-01-01T00:00:00.000001Z', '2024-01-01T00:00:00.123456789Z', '2024-01-01T00:00:00.000Z', '', '["2024-04-05T19:34:38.901234Z"]', '1.5', '2024-01-31T00:00:00.000Z', 'true', 'NaN', '18446744073709551615', '-12.34', '-0.05', '00112233-4455-6677-8899-aabbccddeeff', '{"a":1}', '[[1.25]]', '10:11:12.500']]);
  // Damaged Brotli data gives a message and no wrong rows.
  const cut = Buffer.from(samples['small-brotli.parquet']);
  cut.fill(0, 30, 60);
  await assert.rejects(open('parquet-viewer', 'damaged-brotli.parquet', cut), /Parquet read failed/);
  assert.deepEqual((await open('parquet-viewer', 'empty-zstd.parquet')).table, { headers: ['id', 'name', 'ids', 'st', 'raw', 'price', 'big', 'at'], rows: [] });
  await assert.rejects(open('parquet-viewer', 'cut.parquet', samples['small-gzip.parquet'].subarray(0, 900)), /Parquet read failed/);
  // With this bit changed a column claims to hold -2 columns, which kept the tab busy forever.
  const damaged = Buffer.from(samples['small-snappy.parquet']);
  damaged[520] ^= 1;
  await assert.rejects(open('parquet-viewer', 'damaged.parquet', damaged), /list of columns is damaged/);
});

test('LK-512 Parquet: decimals, JSON, intervals and maps keep every digit, also inside lists and structs', async () => {
  // The same values as DuckDB prints them.
  const { table } = await open('parquet-viewer', 'nested.parquet');
  assert.deepEqual(table.rows, [[
    '[12345678901234567890.123456789,null,-0.500000000]', '{"p":0.10,"q":99999999999999999.99,"r":[{"d":-1.5,"i":"1 day"}]}', '{"0.10":1.50,"0.20":null}', '{"2024-01-31T00:00:00.000Z":[1.10]}',
    '[{"a":0.1}]', '{"k":{"1":2.0}}', '{"id":9007199254740993,"v":1.0,"e":1e3,"t":"ä"}', '[1.0,[1.50]]', '1 year 2 months 3 days 04:05:06.789', '00:00:00', '{"1 month":1}',
  ], ['', '{"p":null,"q":null,"r":null}', '', '{}', '[null]', '', '', '[null]', '', '100:00:00', '']]);
  assert.deepEqual((await open('parquet-viewer', 'old-forms.parquet')).table.rows, [
    ['{"id":9007199254740993,"s":"hi"}', '-0.05', '[1.500,-0.001]', '{"a,b":"1 month","c":"2 days"}'],
    ['0xfffe', '123456789012345678901.23', '', '{"d":"00:00:01.500"}'],
  ]);
  // The same times as DuckDB prints them.
  assert.deepEqual((await open('parquet-viewer', 'times.parquet')).table.rows, [['10:11:12', '["23:59:59.500",null]', '{"a":"00:00:01"}', '{"10:11:12.123456":"24:00:00"}', '10:11:12'], ['', '[]', '', '', '']]);
  assert.deepEqual((await open('parquet-viewer', 'units.parquet')).table.rows, [['10:11:12.123', '10:11:12.123456', '10:11:12.123456789', '00:00:00'], ['-5', '86400000001', '24:00:00', '00:00:00.500']]);
  const variant = await open('parquet-viewer', 'variant.parquet');
  assert.deepEqual([JSON.parse(variant.table.rows[0][0]), variant.table.rows[0][1]], [{ a: 1.5, b: [1, 2] }, '1.25']);
  assert.match(variant.note, /15 digits are rounded.*microseconds since midnight: v\./);
  assert.equal(stringifyJSON(parseJSON('[1.0, -0, 1E2, 0.5, 7, "1.0", 1e400]', { written: true })), '[1.0,-0,1E2,0.5,7,"1.0",1e400]');
});

test('LK-511 unzstd reads what zlib writes and refuses cut data', { skip: !zlib.zstdCompressSync }, () => {
  const { ZSTD_c_compressionLevel: level, ZSTD_c_checksumFlag: checksum } = zlib.constants;
  let seed = 1;
  const random = (count) => { seed = (seed * 48271) % 2147483647; return seed % count; };
  const inputs = [Buffer.alloc(0), Buffer.from('a'), Buffer.alloc(300000, 'a'), Buffer.from(JSON.stringify(Array.from({ length: 12000 }, (_, i) => ({ id: i, name: 'n' + random(50) })))), Buffer.from(Array.from({ length: 50000 }, () => random(256))), Buffer.from(Array.from({ length: 200000 }, () => 97 + Math.min(random(26), random(26), random(26))))];
  for (const input of inputs) for (const [strength, flag] of [[1, 0], [3, 1], [19, 1], [-5, 0]]) {
    const packed = zlib.zstdCompressSync(input, { params: { [level]: strength, [checksum]: flag } });
    assert.ok(input.equals(unzstd(packed)));
    assert.ok(Buffer.concat([input, input]).equals(unzstd(Buffer.concat([packed, packed]))));
    for (const part of [0.1, 0.5, 0.95]) assert.throws(() => unzstd(packed.subarray(0, packed.length * part)));
    if (flag && input.length) assert.throws(() => { const wrong = Buffer.from(packed); wrong[wrong.length - 1] ^= 1; unzstd(wrong); }, /damaged/);
  }
});

test('gzip and deflate without waiting, LZ4 with sizes in front', () => {
  const input = Buffer.from('LocalKit '.repeat(500));
  assert.ok(input.equals(gunzipNow(zlib.gzipSync(input))));
  assert.ok(input.equals(inflateRaw(zlib.deflateRawSync(input))));
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  assert.throws(() => inflateRaw(zlib.deflateRawSync(input).subarray(0, -3)), /cut off/);
  assert.throws(() => inflateRaw(Buffer.concat([zlib.deflateRawSync(input), Buffer.from('x')])), /damaged/);
  const block = Buffer.from('44616263640400506461626364', 'hex'); // abcd, 8 repeated bytes, then 5 literals
  assert.equal(Buffer.from(unlz4(block, 17)).toString(), 'abcdabcdabcddabcd');
  assert.equal(Buffer.from(unlz4(Buffer.concat([Buffer.from([0, 0, 0, 17, 0, 0, 0, block.length]), block]), 17)).toString(), 'abcdabcdabcddabcd');
  assert.throws(() => unlz4(block, 18));
});

test('LK-863 JSON Schema lists every wrong property', async () => {
  const { text } = await run('json-schema', { input: '{"age":"old","mail":7}', schema: '{"type":"object","properties":{"age":{"type":"integer"},"mail":{"type":"string"}}}' });
  assert.deepEqual([/#\/age/.test(text), /#\/mail/.test(text)], [true, true]);
});

test('LK-499 the worker of NDJSON Filter reports finished records in time', async () => {
  const messages = [], { now } = Date;
  let clock = 0;
  globalThis.self = { postMessage: (message) => messages.push(message) };
  try {
    await import('../../src/tools/jsonpath-worker.js');
    // Every look at the clock takes 60 ms here, so a report is due after every second record.
    Date.now = () => (clock += 60);
    self.onmessage({ data: { records: [{ x: 1 }, { x: 2 }, { x: 3 }, { x: 4 }, { x: 5 }], path: '$[?@ > 1]' } });
  } finally { Date.now = now; delete globalThis.self; }
  assert.deepEqual(messages, [{ done: 0 }, { done: 2 }, { done: 4 }, { kept: [1, 2, 3, 4] }]);
});
