import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';

const id = '9007199254740993';
const file = (name, contents, mimeType = 'application/octet-stream') => ({ name, mimeType, buffer: Buffer.from(contents) });
const long = (value) => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigInt64LE(value);
  return bytes;
};
async function database() {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run(`CREATE TABLE t (id INTEGER, n REAL); INSERT INTO t VALUES (${id}, 1.5), (7, 2.0);`);
  return file('ids.sqlite', db.export());
}
function avro() {
  const varint = (value) => {
    const bytes = [];
    for (let rest = BigInt.asUintN(64, (value << 1n) ^ (value >> 63n)); ; rest >>= 7n) {
      if (rest < 128n) return Buffer.from([...bytes, Number(rest)]);
      bytes.push(Number(rest & 127n) | 128);
    }
  };
  const text = (value) => Buffer.concat([varint(BigInt(value.length)), Buffer.from(value)]);
  const sync = Buffer.alloc(16, 7);
  const schema = '{"type":"record","name":"r","fields":[{"name":"id","type":"long"}]}';
  const block = Buffer.concat([varint(BigInt(id)), varint(-3n)]);
  return file('ids.avro', Buffer.concat([Buffer.from('Obj\x01'), varint(1n), text('avro.schema'), text(schema), varint(0n), sync, varint(2n), varint(BigInt(block.length)), block, sync]));
}
const bson = () => {
  const body = Buffer.concat([Buffer.from([0x12]), Buffer.from('id\0'), long(BigInt(id)), Buffer.from([0])]);
  const length = Buffer.alloc(4);
  length.writeInt32LE(body.length + 4);
  return file('ids.bson', Buffer.concat([length, body]));
};
// Share of the chart's height that is painted above the axis labels, for a slice of its width.
const paintedHeight = (page, from, to) =>
  page.locator('#result canvas.chart').evaluate((canvas, [from, to]) => {
    const left = Math.round(canvas.width * from), width = Math.round(canvas.width * (to - from)), top = 40, height = 230;
    const pixels = canvas.getContext('2d').getImageData(left, top, width, height).data;
    let rows = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (pixels[(y * width + x) * 4 + 3] > 200) { rows++; break; }
    return rows / height;
  }, [from, to]);

const checks = [];
const check = (tool, name, test, timeout) => checks.push({ tool, name, timeout, run: async ({ open }) => test(await open({ plainHttp: true })) });

for (const [tool, values] of [
  ['json-formatter', { input: `{"id":${id}}` }],
  ['json-minifier', { input: `{"id":${id}}` }],
  ['json-sort-keys', { input: `{"id":${id}}` }],
  ['json-viewer', { input: `{"id":${id}}` }],
  ['json-graph-viewer', { input: `{"id":${id}}` }],
  ['json-studio', { input: `[{"id":${id}},{"id":1}]`, query: '$[0].id' }],
  ['json-path', { input: `[{"id":${id}},{"id":1}]`, path: '$[*].id' }],
  ['json-to-csv', { input: `[{"id":${id}}]` }],
  ['json-to-sql', { input: `[{"id":${id}}]` }],
  ['yaml-studio', { input: `id: ${id}` }],
  ['yaml-json', { input: `id: ${id}` }],
  ['ini-converter', { input: `id = ${id}` }],
  ['sql-in-clause', { input: id, numeric: true }],
  ['msgpack-viewer', { input: 'cf0020000000000001' }],
  ['json-to-xml', { input: `{"id":${id}}` }],
  ['env-studio', { input: `{"id":${id}}`, action: 'From JSON' }],
]) {
  check(tool, `LK-110 ${tool} shows and saves a whole number above 2^53 unchanged`, async (session) => {
    const result = await session.runTool(tool, values);
    assert.equal(result.error, undefined);
    assert.ok(result.content.includes(id), result.content);
    assert.ok(!result.content.includes('9007199254740992'), result.content);
    // The drawing of json-graph-viewer is a picture.
    for (const saved of result.files) if (saved.type !== 'image/png') assert.ok(saved.bytes.toString().includes(id), saved.name);
    assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
  });
}
for (const [tool, make] of [['sqlite-viewer', database], ['avro-inspector', avro], ['bson-viewer', bson]]) {
  check(tool, `LK-110 ${tool} reads 64-bit whole numbers exactly`, async (session) => {
    const result = await session.runTool(tool, { files: await make() });
    assert.ok(result.content.includes(id), result.content);
    for (const saved of result.files) assert.ok(saved.bytes.toString().includes(id));
  });
}
check('json-diff', 'LK-110 JSON Diff tells two long IDs apart', async (session) => {
  const result = await session.runTool('json-diff', { before: `{"id":${id}}`, after: '{"id":9007199254740992}' });
  assert.deepEqual([result.stats.Added, result.stats.Removed], ['1', '1']);
});
check('json-path', 'LK-110 a JSONPath filter finds one long ID and keeps awkward keys', async (session) => {
  const input = `[{"id":${id},"a'b\\n\\\\":0.12345678901234567890},{"id":9007199254740992},{"id":3}]`;
  assert.equal((await session.runTool('json-path', { input, path: `$[?@.id == ${id}]` })).text.replace(/\s/g, ''), `[{"id":${id},"a'b\\n\\\\":0.12345678901234567890}]`);
  assert.equal((await session.runTool('json-path', { input, path: '$[0][*]' })).text.replace(/\s/g, ''), `[${id},0.12345678901234567890]`);
  assert.equal((await session.runTool('ndjson-filter', { input: `{"id":${id}}\n{"id":9007199254740992}`, path: `$[?@.id == ${id}]` })).text, `{"id":${id}}\n`);
});
check('csv-studio', 'LK-111 sorting puts -20 before -2 and 0.25 before 0.5', async (session) => {
  const result = await session.runTool('csv-studio', { input: 'n,k\n-2,a\n-20,b\n,e\n0.5,c\n0.25,d', sort: 'n' });
  assert.deepEqual(result.table.map(([cell]) => cell), ['-20', '-2', '0.25', '0.5', '']);
});
check('csv-pivot', 'LK-112 pivot averages leave out empty cells', async (session) => {
  assert.deepEqual((await session.runTool('csv-pivot', { input: 'Name,Score\nLin,10\nLin,\nLin,20', aggregate: 'Average' })).table, [['Lin', '15']]);
});
check('outlier-detector', 'LK-112 an empty cell is no outlier and stays in clean.csv', async (session) => {
  const result = await session.runTool('outlier-detector', { input: 'Name,Score\na,50\nb,51\nc,52\nd,\ne,53\nf,54\ng,55' });
  assert.equal(result.stats.Outliers, '0');
  assert.match(result.files.find(({ name }) => name === 'clean.csv').bytes.toString(), /\nd,\n/);
});
check('csv-pivot', 'LK-112 decimal commas are not read as thousands and a note says so', async (session) => {
  // In a file with semicolons they are decimals, and between tabs they could be either.
  const decimals = await session.runTool('csv-pivot', { input: 'Name;Score\na;0,125\na;0,500\na;1,250\na;2' });
  assert.deepEqual(decimals.table, [['a', '3,875']]);
  assert.match(decimals.content, /The comma in its numbers is the decimal sign: 1,250 is 1\.250\./);
  const result = await session.runTool('csv-pivot', { input: 'Name\tScore\na\t0,125\na\t0,500\na\t1,250\na\t2' });
  assert.deepEqual(result.table, [['a', '2']]);
  assert.match(result.content, /3 cells in "Score" could not be read as a number and were left out\. Write decimals with a point/);
});
check('csv-pivot', 'LK-110 sums keep every digit of long whole numbers and stay short for 6.02e23', async (session) => {
  assert.deepEqual((await session.runTool('csv-pivot', { input: 'Name,Score\na,9007199254740993\na,2\nb,6.02e23\nb,1e23' })).table, [['a', '9007199254740995'], ['b', '7.02e+23']]);
});
check('csv-analyzer', 'LK-149 profiles of very large values, signed values and phone numbers', async (session) => {
  const input = 'big,sign,phone\n6.02e23,+5,+15551234567\n1e23,-3,+4930123456\n5000000000000000,+2,+33123456789';
  const { table } = await session.runTool('csv-analyzer', { input });
  assert.deepEqual(table.map(([, type]) => type), ['Number', 'Number', 'Text']);
  assert.deepEqual(table[1].slice(4), ['-3', '5', '1.33333333333']);
  assert.deepEqual((await session.runTool('csv-missing', { input })).table[0], ['big', '0', '0%']);
  assert.match((await session.runTool('csv-to-ddl', { input })).text, /VALUES \(6\.02e23, 5, '\+15551234567'\);/);
});
check('json-validator', 'LK-110 long whole numbers are checked exactly but not accepted as keys', async (session) => {
  assert.equal((await session.runTool('json-validator', { input: `[${id}]` })).stats.Status, 'Valid JSON');
  for (const tool of ['json-validator', 'json-formatter']) assert.match((await session.runTool(tool, { input: `{${id}:1}` })).error, /expected (?:property name|'\}')/i);
  assert.ok((await session.runTool('json-formatter', { input: `[${id}]` })).text.includes(id));
});
check('yaml-json', 'LK-110 long keys stay apart, 1.0 and 1 are the same key', async (session) => {
  assert.deepEqual(JSON.parse((await session.runTool('yaml-json', { input: `${id}: a\n9007199254740992: b` })).text), { [id]: 'a', 9007199254740992: 'b' });
  assert.match((await session.runTool('yaml-json', { input: '1.0: a\n1: b' })).error, /Map keys must be unique/);
});
check('statistics-calculator', 'LK-110 sums of long whole numbers and of long lists of amounts are exact', async (session) => {
  const stats = async (input) => (await session.runTool('statistics-calculator', { input })).stats;
  assert.equal((await stats('9007199254740991, 9007199254740991, 1')).Sum, '18014398509481983');
  const amounts = await stats(Array(3000).fill('98765432.17').join(', '));
  assert.deepEqual([amounts.Sum, amounts.Mean], ['296296296510', '98765432.17']);
  const long = await stats(`${id}, 9007199254740995`);
  assert.deepEqual([long.Sum, long.Mean, long.Minimum, long.Maximum], ['18014398509481988', '9007199254740994', id, '9007199254740995']);
  assert.equal((await session.runTool('average-calculator', { input: Array(3000).fill('98765432.17').join(', ') })).stats.Mean, '98765432.17');
});
for (const tool of ['jwt-decoder', 'jwt-inspect']) {
  check(tool, `LK-110 ${tool} keeps a 64-bit expiry time and says that the token has not expired`, async (session) => {
    const token = ['{"alg":"HS256"}', '{"exp":9223372036854775807,"iat":1}'].map((part) => Buffer.from(part).toString('base64url')).join('.') + '.x';
    const result = await session.runTool(tool, { token });
    assert.equal(result.stats.Expired, 'No');
    assert.match(result.content, /9223372036854775807/);
  });
}
check('csv-to-ddl', 'LK-149 5. is a number, 007. is text', async (session) => {
  const input = 'n,code\n5.,007.\n6.5,12';
  assert.deepEqual((await session.runTool('csv-analyzer', { input })).table.map((row) => [row[1], ...row.slice(4)]), [['Number', '5', '6.5', '5.75'], ['Text', '', '', '']]);
  assert.match((await session.runTool('csv-to-ddl', { input })).text, /VALUES \(5, '007\.'\);\nINSERT INTO "data" VALUES \(6\.5, '12'\);/);
});
check('json-to-sql', 'LK-145 null becomes NULL', async (session) => {
  assert.match((await session.runTool('json-to-sql', { input: '[{"a":1,"b":null},{"a":2}]' })).text, /\(1, NULL\),\s+\(2, NULL\);$/);
});
for (const mode of ['Bar', 'Line', 'Scatter']) {
  check('csv-chart', `LK-146 a ${mode} chart of a year reaches the last day`, async (session) => {
    const input = 'day,n\n' + Array.from({ length: 365 }, (_, i) => `d${i + 1},${i < 150 ? 10 : 100}`).join('\n');
    await session.runTool('csv-chart', { input, mode, column: 'n', label: 'day' });
    // Days 1 to 150 have the value 10 and later ones 100, so only the later part reaches the top.
    const atTop = (from, to) => session.page.locator('#result canvas.chart').evaluate((canvas, [from, to]) => {
      const pixels = canvas.getContext('2d').getImageData(canvas.width * from, 44, canvas.width * (to - from), 12).data;
      return pixels.some((value, i) => i % 4 === 3 && value > 200);
    }, [from, to]);
    assert.equal(await atTop(0.12, 0.4), false, 'the values of 10 are drawn low');
    assert.equal(await atTop(0.55, 0.9), true, 'the values of 100 are drawn at the top');
  });
}
check('csv-chart', 'LK-146 a pie takes its shares from every row', async (session) => {
  const input = 'day,n\n' + Array.from({ length: 400 }, (_, i) => `d${i + 1},${i < 150 ? 1 : i === 399 ? 150 : 0}`).join('\n');
  await session.runTool('csv-chart', { input, mode: 'Pie', column: 'n' });
  // The last row is half of the total, so the left half of the pie has a single colour.
  const colours = await session.page.locator('#result canvas.chart').evaluate((canvas) => {
    const context = canvas.getContext('2d');
    return [120, 177, 234].map((y) => [...context.getImageData(150, y, 1, 1).data].join());
  });
  assert.equal(new Set(colours).size, 1, colours.join(' / '));
});
check('csv-chart', 'LK-146 a chart of 200,000 rows is drawn', async (session) => {
  const input = 'day,n\n' + Array.from({ length: 200000 }, (_, i) => `d${i},${i % 100}`).join('\n');
  const result = await session.runTool('csv-chart', { files: file('long.csv', input), mode: 'Line' });
  assert.equal(result.error, undefined);
  assert.ok((await paintedHeight(session.page, 0.7, 0.9)) > 0.8);
});
check('csv-join', 'LK-147 the sample join keeps the city of the second table', async (session) => {
  const result = await session.runTool('csv-join', { how: 'Full' });
  assert.deepEqual(result.table, [['Ada', 'Chicago', '12', 'Paris'], ['Lin', 'Oslo', '8', ''], ['Mo', 'Rome', '21', 'Rome'], ['Zed', '', '', 'Oslo']]);
});
check('csv-join', 'LK-148 a customer with two orders gives two rows', async (session) => {
  const result = await session.runTool('csv-join', { first: 'id,name\n1,Ada\n,None', second: 'id,order\n1,X\n1,Y\n,Lost', key: 'id', how: 'Inner' });
  assert.deepEqual(result.table, [['1', 'Ada', 'X'], ['1', 'Ada', 'Y']]);
});
check('csv-to-ddl', 'LK-149 LK-498 ZIP codes stay text and the statements run in SQLite', async (session) => {
  const result = await session.runTool('csv-to-ddl', { tableName: 'my"t', input: 'zip,a,A,q\n00501,007,1,2\n02134\n10001,x,3,' });
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run(result.text);
  assert.deepEqual(db.exec('SELECT * FROM "my""t"')[0].values, [['00501', '007', 1, 2], ['02134', '', null, null], ['10001', 'x', 3, null]]);
});
check('csv-to-json', 'LK-458 a value split by an unquoted comma is reported', async (session) => {
  const result = await session.runTool('csv-to-json', { input: 'name\nSmith, John' });
  assert.match(result.error, /Row 2 has more cells than the header/);
});
check('csv-cleaner', 'LK-459 trimming covers the column names', async (session) => {
  const result = await session.runTool('csv-cleaner', { input: 'name, city\nBo, Rome\nAl, Oslo', sort: 'city' });
  assert.equal(result.text, 'name,city\nAl,Oslo\nBo,Rome');
});
check('csv-pivot', 'LK-460 a pivot of 200,000 rows', async (session) => {
  const input = 'Name,Score\n' + Array.from({ length: 200000 }, (_, i) => 'x,' + i).join('\n');
  assert.deepEqual((await session.runTool('csv-pivot', { files: file('long.csv', input), aggregate: 'Max' })).table, [['x', '199999']]);
});
check('geojson-studio', 'LK-460 GeoJSON with 200,000 coordinates', async (session) => {
  const coordinates = Array.from({ length: 200000 }, (_, i) => [i / 10000 - 5, i / 20000]);
  const result = await session.runTool('geojson-studio', { files: file('long.geojson', JSON.stringify({ type: 'LineString', coordinates })) });
  assert.equal(result.stats.Bounds, '0.0000,-5.0000 to 10.0000,14.9999');
});
check('gpx-analyzer', 'LK-460 a GPX track with 200,000 points', async (session) => {
  const points = Array.from({ length: 200000 }, (_, i) => `<trkpt lat="${41 + i / 1e6}" lon="-87"><ele>${i % 500}</ele></trkpt>`).join('');
  const result = await session.runTool('gpx-analyzer', { files: file('long.gpx', `<gpx><trk><trkseg>${points}</trkseg></trk></gpx>`) }, { timeout: 60000 });
  assert.equal(result.stats?.Points, '200000', result.error);
}, 90000);
check('spreadsheet-studio', 'LK-460 a workbook with 150,000 rows', async (session) => {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Long');
  for (let i = 0; i < 150000; i++) sheet.addRow([i, i % 7]);
  const result = await session.runTool('spreadsheet-studio', { files: file('long.xlsx', await workbook.xlsx.writeBuffer()) }, { timeout: 80000 });
  assert.equal(result.stats?.Rows, '150000', result.error);
}, 120000);
check('json-flatten', 'LK-832 two values with the same path are reported, not dropped', async (session) => {
  assert.match((await session.runTool('json-flatten', { input: '{"a":{"b":1},"a.b":2}' })).error, /same key "a\.b"/);
  assert.deepEqual(JSON.parse((await session.runTool('json-unflatten', { input: '{"a.0":"x","a.name":"y"}' })).text), { a: { 0: 'x', name: 'y' } });
});
check('json-unflatten', 'LK-832 dotted keys are added to values that are nested already', async (session) => {
  assert.deepEqual(JSON.parse((await session.runTool('json-unflatten', { input: '{"editor.size":2,"editor":{"x":1},"a":[1],"a.1":2,"b":{},"b.c":3}' })).text), { editor: { size: 2, x: 1 }, a: [1, 2], b: { c: 3 } });
  assert.match((await session.runTool('json-unflatten', { input: '{"a":{"b":1},"a.b":2}' })).error, /Conflicting path/);
});
check('geojson-studio', 'LK-110 GeoJSON with a number that is too large says so', async (session) => {
  assert.match((await session.runTool('geojson-studio', { mode: 'Simplify', input: '{"type":"Point","coordinates":[1e400,2]}' })).error, /The number 1e400 is too large to be read/);
});
check('csv-formatter', 'LK-833 a record with an empty value is kept', async (session) => {
  assert.equal((await session.runTool('csv-formatter', { input: 'Note\none\n""\ntwo' })).text, 'Note\none\n""\ntwo');
  assert.equal((await session.runTool('json-to-csv', { input: '[{"n":"a"},{"n":""},{"n":"b"}]' })).text, 'n\na\n""\nb');
});
check('csv-validator', 'LK-834 the reported row counts blank lines', async (session) => {
  assert.deepEqual((await session.runTool('csv-validator', { input: 'x,y\n1,2\n\n\n5,6,7\n8,9' })).table, [['5', '2', '3']]);
});
check('json-to-csv', 'LK-835 a missing "constructor" is an empty cell', async (session) => {
  assert.equal((await session.runTool('json-to-csv', { input: '[{"constructor":"x"},{"b":1}]' })).text, 'constructor,b\nx,\n,1');
});
check('json-unflatten', 'LK-862 a key named constructor is accepted', async (session) => {
  assert.deepEqual(JSON.parse((await session.runTool('json-unflatten', { input: '{"race.constructor.name":"McLaren"}' })).text), { race: { constructor: { name: 'McLaren' } } });
});
check('outlier-detector', 'LK-864 a high outlier among four values is found', async (session) => {
  assert.equal((await session.runTool('outlier-detector', { input: 'Name,Score\na,10\nb,11\nc,12\nd,500' })).stats.Outliers, '1');
});
export { checks };
