// The data tools of src/tools/data.js and SQL Playground, as they run in the page.
import assert from 'node:assert/strict';

const checks = [];
const check = (tool, name, test, options = {}) => checks.push({ tool, name, run: async ({ open }) => test(await open({ plainHttp: true, ...options })) });
const file = (name, text) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(text) });
const tight = (text) => text?.replace(/\s+/g, '');

check('sql-playground', 'data 1 amounts with thousands separators add up', async (session) => {
  const files = file('amt.csv', 'Region,Amount\nNorth,"1,250.50"\nSouth,"2,000.00"\nNorth,99.90\n');
  const sums = await session.runTool('sql-playground', { files, query: 'select region, sum(amount) total from data group by 1' });
  assert.deepEqual(sums.table, [['North', '1350.4'], ['South', '2000']], sums.error);
  assert.match(sums.note, /commas were read as thousands separators in Amount/);
  const mixed = await session.runTool('sql-playground', { files: file('m.csv', 'v\n"1,250.50"\nn/a\n3\n'), query: 'select sum(v) from data' });
  assert.match(mixed.note, /v is text because of n\/a\. SUM\(\) and other calculations read 1,250\.50 as 1\./);
});

check('word-cloud-generator', 'data 2 every word is in the picture', async (session) => {
  for (let run = 0; run < 4; run++) {
    const { stats, error } = await session.runTool('word-cloud-generator');
    assert.deepEqual([stats.Placed, stats.Shown], ['18', '18'], error);
  }
  const words = Array.from({ length: 250 }, (_, i) => `${'abcdefghijklm'.slice(0, 3 + (i % 10))}${i},${1 + (i % 7)}`).join('\n');
  const { stats, note } = await session.runTool('word-cloud-generator', { mode: 'CSV counts', input: words, maxWords: 250 });
  assert.deepEqual([stats.Placed, stats.Shown, note], ['250', '250', undefined]);
  // Nothing is cut off: the outermost pixels have the colour of the background.
  const edge = await session.page.locator('#result canvas').evaluate((canvas) => {
    const { width, height } = canvas, { data } = canvas.getContext('2d').getImageData(0, 0, width, height), colours = new Set();
    for (let y = 0; y < height; y++) for (const x of y && y < height - 1 ? [0, width - 1] : Array(width).keys()) colours.add(data.slice((y * width + x) * 4, (y * width + x) * 4 + 3).join());
    return [...colours];
  });
  assert.deepEqual(edge, ['16,21,18']);
});

check('statistics-calculator', 'data 4 pasted amounts are one number per line', async (session) => {
  const { stats, note } = await session.runTool('statistics-calculator', { input: '1,234.50\n2,000.00\n875.25' });
  assert.deepEqual([stats.Count, stats.Sum, stats.Median], ['3', '4109.75', '1234.5']);
  assert.match(note, /1,234\.50 is 1234\.50/);
});

check('json-studio', 'data 5 keys such as 200 stay in their place, in the text, the tree and after a path', async (session) => {
  const input = '{"responses":{"default":{"x":1},"404":{"x":2},"200":{"x":3}}}';
  const whole = await session.runTool('json-studio', { input });
  assert.equal(tight(whole.text), input, whole.error);
  assert.match(whole.tree, /default[^]*404[^]*200/);
  assert.equal(tight((await session.runTool('json-studio', { input, query: '$.responses' })).text), '{"default":{"x":1},"404":{"x":2},"200":{"x":3}}');
  assert.equal(tight((await session.runTool('json-path', { input, path: '$..x' })).text), '[1,2,3]');
  assert.equal((await session.runTool('ndjson-filter', { input: '{"b":1,"2":9,"1":3}\n{"b":2}', path: '$[?@.b == 1]' })).text, '{"b":1,"2":9,"1":3}\n');
  assert.equal(tight((await session.runTool('yaml-studio', { input: 'b: 1\n2024: {z: 1, 5: 2, 4: 3}\n', query: '$["2024"]' })).text), 'z:1"5":2"4":3');
  assert.equal((await session.runTool('json-to-csv', { input: '[{"Region":"North","2024":120,"2023":95}]' })).text, 'Region,2024,2023\nNorth,120,95');
  assert.equal(tight((await session.runTool('yaml-json', { input: 'b: 1\n2024: 1\n2023: 2' })).text), '{"b":1,"2024":1,"2023":2}');
});

check('csv-chart', 'data 6 a drawn result can be saved as a picture', async (session) => {
  const compare = async (id, name, values, size) => {
    const result = await session.runTool(id, values), saved = result.files.find((item) => item.name === name);
    assert.ok(saved, `${id}: ${result.files.map((item) => item.name)} ${result.error ?? ''}`);
    const found = await session.page.locator('#result').evaluate(async (box, name) => {
      const picture = await createImageBitmap(await (await fetch([...box.querySelectorAll('a.download-link')].find((link) => link.download === name).href)).blob());
      const shown = box.querySelector('canvas'), copy = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height }), ctx = copy.getContext('2d');
      ctx.drawImage(picture, 0, 0);
      const saved = ctx.getImageData(0, 0, copy.width, copy.height).data;
      // A chart has no background of its own on the page.
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--panel').trim();
      ctx.fillRect(0, 0, copy.width, copy.height);
      ctx.drawImage(shown, 0, 0);
      const { data } = ctx.getImageData(0, 0, copy.width, copy.height);
      let other = 0, clear = 0;
      const colours = new Set();
      for (let i = 0; i < data.length; i += 4) {
        if (Math.max(...[0, 1, 2].map((c) => Math.abs(data[i + c] - saved[i + c]))) > 24) other++;
        if (saved[i + 3] < 255) clear++;
        colours.add(saved.slice(i, i + 3).join());
      }
      return { size: [picture.width, picture.height], other, clear, drawn: colours.size > 5 };
    }, name);
    assert.deepEqual(found, { size, other: 0, clear: 0, drawn: true }, id);
  };
  for (const mode of ['Bar', 'Line', 'Scatter', 'Histogram', 'Pie']) await compare('csv-chart', 'chart.png', { input: 'a,b\nx,1\ny,3\nz,2', mode }, [720, 340]);
  await compare('sankey-generator', 'sankey.png', {}, [760, 441]);
  await compare('geojson-studio', 'map.png', {}, [760, 440]);
  await compare('gpx-analyzer', 'elevation.png', {}, [760, 300]);
  await compare('json-graph-viewer', 'json-graph.png', {}, [760, 480]);
  await compare('geojson-studio', 'park.png', { files: file('park.geojson', '{"type":"LineString","coordinates":[[1,2],[2,3]]}') }, [760, 440]);
});

check('geojson-studio', 'data 7 a circle on the ground is a circle in the plot', async (session) => {
  // A radius of 1 km in degrees, as in the report: 1/111.32 of latitude, and that divided by cos(latitude) of longitude.
  const circle = (lat, lon, km) => ({ type: 'Polygon', coordinates: [Array.from({ length: 37 }, (_, i) => { const angle = (i % 36) * Math.PI / 18; return [lon + km * Math.cos(angle) / (111.32 * Math.cos(lat * Math.PI / 180)), lat + km * Math.sin(angle) / 111.32]; })] });
  const box = () => session.page.locator('#result canvas').evaluate((canvas) => {
    const { width, height } = canvas, { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
    let [left, right, top, bottom] = [width, 0, height, 0];
    // The outline #87d8d2. Grid and letters are grey.
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const at = (y * width + x) * 4; if (data[at + 1] > 150 && data[at + 1] - data[at] > 50) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); } }
    return { wide: right - left, high: bottom - top, middle: [(left + right) / 2, (top + bottom) / 2] };
  });
  for (const [lat, lon] of [[59.91, 10.75], [0, 0], [-41.3, 174.8]]) {
    const { error } = await session.runTool('geojson-studio', { input: JSON.stringify(circle(lat, lon, 1)) }), { wide, high, middle } = await box();
    assert.ok(Math.abs(wide - high) <= 3 && Math.abs(high - 380) <= 3 && Math.abs(middle[0] - 380) <= 2 && Math.abs(middle[1] - 220) <= 2, `${lat}: ${wide} × ${high} at ${middle} ${error ?? ''}`);
  }
  await session.runTool('geojson-studio', { input: '{"type":"LineString","coordinates":[[0,0],[10,0]]}' });
  assert.ok((await box()).wide >= 698);
  assert.equal((await session.runTool('geojson-studio', { input: '{"type":"Point","coordinates":[5,90]}' })).error, undefined);
});

check('json-diff', 'data 9 an added last entry is one change', async (session) => {
  const { stats, text } = await session.runTool('json-diff', { before: '{"a":1,"b":2}', after: '{"a":1,"b":2,"c":3}' });
  assert.deepEqual([stats, tight(text)], [{ Added: '1', Removed: '0' }, '{"a":1,"b":2,"c":3}']);
  // Long texts are compared in a worker.
  const list = (count) => JSON.stringify(Array.from({ length: count }, (_, i) => i));
  assert.deepEqual((await session.runTool('json-diff', { before: list(1000), after: list(1001) })).stats, { Added: '1', Removed: '0' });
});

check('csv-transpose', 'data 10 the first column becomes the header', async (session) => {
  const { headers, table, text, files } = await session.runTool('csv-transpose', { input: 'Name,City\nAda,Rome\nLin,Oslo' });
  assert.deepEqual([headers, table, text, files[0].bytes.toString()], [['Name', 'Ada', 'Lin'], [['City', 'Rome', 'Oslo']], 'Name,Ada,Lin\nCity,Rome,Oslo', 'Name,Ada,Lin\nCity,Rome,Oslo']);
});

check('gpx-analyzer', 'u-data 17 the duration of a track is a length of time', async (session) => {
  const track = (times) => `<gpx><trk><trkseg>${times.map((time, i) => `<trkpt lat="${50 + i / 1000}" lon="8">${time && `<time>${time}</time>`}</trkpt>`).join('')}</trkseg></trk></gpx>`;
  const figures = async (times) => { const { stats, error } = await session.runTool('gpx-analyzer', { input: track(times) }); assert.equal(error, undefined); return [stats.Duration, stats.Start, stats.End]; };
  const minutes = Array.from({ length: 100 }, (_, i) => new Date(Date.UTC(2024, 4, 1, 23, i)).toISOString().replace('.000', ''));
  assert.deepEqual(await figures(minutes), ['1 h 39 min', '2024-05-01T23:00:00Z', '2024-05-02T00:39:00Z']);
  // Times without a zone are in UTC as well, and points without a time do not count.
  assert.deepEqual(await figures(['', '2024-03-31T00:30:00', '2024-03-31T03:30:05Z', '']), ['3 h 5 s', '2024-03-31T00:30:00', '2024-03-31T03:30:05Z']);
  assert.deepEqual(await figures(['2024-01-03T00:00:00Z', '2024-01-01T00:00:00+01:00']), ['2 d 1 h', '2024-01-01T00:00:00+01:00', '2024-01-03T00:00:00Z']);
  assert.deepEqual(await figures(['', '2024-01-03T00:00:00Z']), ['—', undefined, undefined]);
  // With a blank in place of the T, and with the name of a lap
  assert.deepEqual(await figures(['2024-10-27 00:30:00', 'Lap 3', '2024-10-27 03:30:00']), ['3 h', '2024-10-27 00:30:00', '2024-10-27 03:30:00']);
});

check('json-formatter', 'u-data 16 a repeated key is named in the page', async (session) => {
  const { text, note } = await session.runTool('json-formatter', { input: '{"b":1,"404":2,"200":3,"b":9}' });
  assert.equal(tight(text), '{"b":9,"404":2,"200":3}');
  assert.match(note ?? '', /more than once in the same object: b\. Only the last value was kept/);
  const { stats, note: checked } = await session.runTool('json-validator', { files: file('a.jsonl', '{"a":1}\n{"a":1,"a":2}\n') });
  assert.equal(stats.Status, 'Valid JSON');
  assert.match(checked ?? '', /same object: a\./);
  const map = await session.runTool('geojson-studio', { mode: 'Points to CSV', input: '{"type":"Point","coordinates":[1,2],"coordinates":[3,4]}' });
  assert.match(map.note ?? '', /same object: coordinates\./);
  assert.match((await session.runTool('json-graph-viewer', { input: '{"a":1,"a":2}' })).note, /same object: a\..*capped at 4/);
  assert.match((await session.runTool('ndjson-filter', { input: '{"a":1,"a":9}', path: '$[?@.a > 8]' })).note ?? '', /same object: a\./);
});

check('csv-analyzer', 'u-data 11 14 15 19 u-developer 20 amounts, names and lists in the page', async (session) => {
  const input = 'Item,Amount\na,"1,250.50"\nb,99.90\nc,-15.00';
  const profile = await session.runTool('csv-analyzer', { input });
  assert.deepEqual(profile.table[1], ['Amount', 'Number', '0', '3', '-15', '1250.5', '445.133333333']);
  assert.match(profile.note, /1,250\.50 is 1250\.50/);
  assert.match((await session.runTool('csv-to-ddl', { input })).text, /"Amount" DOUBLE PRECISION/);
  assert.match((await session.runTool('csv-unpivot', { input: 'id,value,Jan\n1,x,2', keep: 'id,value' })).text, /^id,value,variable,value_2\n/);
  assert.equal((await session.runTool('sql-in-clause', { input: 'Washington, D.C.\nLondon' })).text, "IN ('Washington, D.C.', 'London')");
  assert.equal((await session.runTool('sql-in-clause', { input: 'a, b\nc', separator: 'Commas and line breaks' })).text, "IN ('a', 'b', 'c')");
  for (const [id, values] of [['csv-to-ddl', { input: 'a\n1', tableName: '' }], ['csv-to-sql', { input: 'a\n1', table: '' }]]) assert.match((await session.runTool(id, values)).error ?? '', /Enter a table name/, id);
});

check('sql-playground', 'u-data 1 amounts with a currency say how SUM reads them', async (session) => {
  for (const [text, query, note] of [
    ['Art;Preis\na;1,50 €\nb;0,35 €\nc;1.250,00 €', 'select sum(preis) from data', 'p.csv: Preis is text because of 1,50 €. SUM() and other calculations read 1,50 € as 1.'],
    ['Art,Price\na,"1,200.00 USD"\nb,"1,300.00 USD"', 'select sum(price) from data', 'p.csv: Price is text because of 1,200.00 USD. SUM() and other calculations read 1,200.00 USD as 1.'],
    ['Art;Preis\na;1,50\nb;k. A.\nc;1.250,00', 'select sum(preis) from data', 'p.csv: Preis is text because of k. A. SUM() and other calculations read 1,50 as 1.'],
  ]) assert.equal((await session.runTool('sql-playground', { files: file('p.csv', text), query })).note, note);
});

check('statistics-calculator', 'u-data 4 amounts with commas behind them, and rows of three-digit numbers', async (session) => {
  const read = async (input) => { const { stats, note } = await session.runTool('statistics-calculator', { input }); return [stats.Count, stats.Sum, /as (\w+) sep/.exec(note)?.[1]]; };
  assert.deepEqual(await read('1,234.50, 2,000.00, 875.25'), ['3', '4109.75', 'thousands']);
  assert.deepEqual(await read('100,200,300\n400,500,600'), ['6', '2100', undefined]);
  assert.match((await session.runTool('average-calculator', { input: '120,130\n125,140\n118,122' })).note, /^Commas were read as separators between numbers: 120,130 is 120 and 130\./);
  assert.match((await session.runTool('average-calculator', { input: '1.234,50\n875,25' })).note, /Write 1234\.50 if the comma stands before the decimals\./);
});

check('msgpack-viewer', 'u-data 5 keys such as 200 stay in their place in binary data and in the tree', async (session) => {
  for (const [id, input] of [['msgpack-viewer', '83a16201a332303002a331303003'], ['cbor-viewer', 'a361620163323030026331303003']]) {
    const { text, tree } = await session.runTool(id, { input });
    assert.equal(tight(text), '{"b":1,"200":2,"100":3}');
    assert.match(tree, /b[^]*200[^]*100/);
  }
  assert.match((await session.runTool('yaml-studio', { input: 'responses:\n  default: 1\n  404: 2\n  200: 3\n' })).tree, /default[^]*404[^]*200/);
  // { b: 1, 200: 2, 100: 3 } as int32 values.
  const bson = Buffer.from('1f00000010620001000000103230300002000000103130300003000000' + '00', 'hex');
  bson.writeInt32LE(bson.length);
  assert.equal(tight((await session.runTool('bson-viewer', { files: { name: 'a.bson', mimeType: 'application/octet-stream', buffer: bson } })).text), '{"b":1,"200":2,"100":3}');
});

check('yaml-json', 'u-data 8 the YAML key << takes over the names of other mappings', async (session) => {
  const input = 'a: &b\n  x: 1\nc:\n  <<: *b\n  y: 2\n';
  assert.equal(tight((await session.runTool('yaml-json', { input })).text), '{"a":{"x":1},"c":{"x":1,"y":2}}');
  assert.equal(tight((await session.runTool('yaml-to-toml', { input })).text), '[a]x=1[c]x=1y=2');
  const studio = await session.runTool('yaml-studio', { input });
  assert.match(studio.text, /<<: \*b/);
  assert.doesNotMatch(studio.tree, /<</);
  assert.equal((await session.runTool('yaml-studio', { input, query: '$.c' })).text.trim(), 'x: 1\n"y": 2');
});

check('geojson-studio', 'u-data 7 coordinates in metres keep their proportions', async (session) => {
  const box = async (ring) => {
    const { error } = await session.runTool('geojson-studio', { input: JSON.stringify({ type: 'Polygon', coordinates: [ring] }) });
    assert.equal(error, undefined);
    return session.page.locator('#result canvas').evaluate((canvas) => {
      const { width, height } = canvas, { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
      let [left, right, top, bottom] = [width, 0, height, 0];
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const at = (y * width + x) * 4; if (data[at + 1] > 150 && data[at + 1] - data[at] > 50) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); } }
      return (right - left) / (bottom - top);
    });
  };
  const ring = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
  // Twice as wide as high in UTM, a square plan of 200 units, and 20 by 10 degrees across the date line at 40° south.
  for (const [shape, ratio] of [[ring(560000, 6640000, 2000, 1000), 2], [ring(0, 0, 200, 200), 1], [ring(170, -45, 20, 10), 2 * Math.cos(40 * Math.PI / 180)]]) {
    const found = await box(shape);
    assert.ok(Math.abs(found - ratio) < 0.03, `${found} instead of ${ratio}`);
  }
});

check('yaml-json', 'look-data-3 a Compose file in which 18 services share settings is read', async (session) => {
  const services = (name) => Array.from({ length: 9 }, (_, i) => `  ${name}${i}:\n    <<: *${name}\n    image: ${name}${i}\n`).join('');
  const input = `x-log: &log\n  driver: json-file\nx-web: &web\n  restart: always\n  logging: *log\nx-job: &job\n  restart: "no"\n  logging: *log\nservices:\n${services('web')}${services('job')}`;
  for (const id of ['yaml-json', 'yaml-formatter']) {
    const { text, error } = await session.runTool(id, { input, mode: 'YAML to JSON' });
    assert.equal(error, undefined, id);
    assert.deepEqual(JSON.parse(text).services.job8, { restart: 'no', logging: { driver: 'json-file' }, image: 'job8' });
  }
  const studio = await session.runTool('yaml-studio', { input });
  assert.deepEqual([studio.error, studio.text], [undefined, input]);
  assert.equal((await session.runTool('compose-analyzer', { input })).error, undefined);
  // 30 lists that each hold the one before it twice.
  const growing = 'b0: &b0 [1]\n' + Array.from({ length: 30 }, (_, i) => `b${i + 1}: &b${i + 1} [*b${i}, *b${i}]\n`).join('');
  assert.match((await session.runTool('yaml-json', { input: growing })).error, /The aliases in this YAML repeat other parts so often/);
});

check('average-calculator', 'look-data-3 amounts with a comma behind each one', async (session) => {
  for (const input of ['1,234.50, 2,000.00, 875.25', '1,234.50,\n2,000.00,\n875.25']) {
    const { stats, note } = await session.runTool('average-calculator', { input });
    assert.deepEqual([stats.Count, stats.Minimum, stats.Maximum], ['3', '875.25', '2000']);
    assert.match(note, /thousands separators: 1,234\.50 is 1234\.50/);
  }
  const weighted = await session.runTool('weighted-average', { input: '1,234.50, 2,000.00', weights: '1, 3' });
  assert.deepEqual([weighted.error, weighted.stats['Weighted average']], [undefined, '1808.625']);
});

check('duckdb-explorer', 'look-data-4 the table of CSV to DDL takes the rows of CSV to SQL', async (session) => {
  for (const [input, rows] of [
    ['Item,Amount\na,"1,250.50"\nb,99.90', [['a', '1250.5'], ['b', '99.9']]], ['Item;Amount\na;1,50\nb;2,25', [['a', '1.5'], ['b', '2.25']]],
    ['Item,Amount\na,5\nb,', [['a', '5'], ['b', null]]], ['Item,Amount\na,+5\nb,7.', [['a', '5'], ['b', '7']]],
  ]) for (const tool of ['csv-to-sql', 'sql-insert-generator']) {
    const ddl = await session.runTool('csv-to-ddl', { input, tableName: 't', sampleRows: 0 }), inserts = await session.runTool(tool, { input, table: 't' });
    const { table, error } = await session.runTool('duckdb-explorer', { files: file('x.csv', 'x\n1\n'), query: `${ddl.text}\n${inserts.text}\nSELECT coalesce("Item", '') AS i, coalesce(CAST("Amount" AS VARCHAR), 'none') AS a FROM t` });
    assert.equal(error, undefined);
    assert.deepEqual(table.map(([item, amount]) => [item, amount === 'none' ? null : String(Number(amount))]), rows, input);
  }
});

check('sql-in-clause', 'look-data-4 amounts in quotation marks and on one line, and notes about prices', async (session) => {
  const quoted = await session.runTool('sql-in-clause', { input: '"1,250"\n"2,000"', numeric: true });
  assert.deepEqual([quoted.text, quoted.note], ['IN (1250, 2000)', 'Commas were read as thousands separators: 1,250 is 1250.'], quoted.error);
  const line = await session.runTool('sql-in-clause', { input: '1,234.50, 2,000.00, 875.25', numeric: true });
  assert.equal(line.text, 'IN (1234.5, 2000, 875.25)');
  assert.match(line.note, /thousands separators: 1,234\.50 is 1234\.50\. Choose "Commas and line breaks"/);
  assert.match((await session.runTool('statistics-calculator', { input: '1 234,50\n875,25' })).note ?? '', /1 234,50 is 1 and 234 and 50\. Write 1234\.50 if/);
  assert.equal((await session.runTool('csv-analyzer', { input: 'Item;Amount\na;1,50 €\na;2,25 €' })).note, '"Amount" counts as text because of 1,50 €.');
  const playground = async (text) => (await session.runTool('sql-playground', { files: file('p.csv', text), query: 'select * from data' })).note;
  assert.equal(await playground('Name,Phone\nAna,+34 612 345 678\nLuis,1 800 555 123'), undefined);
  assert.equal(await playground('Art;Preis\na;1,50 €/kg\nb;2,75 €/kg'), 'p.csv: Preis is text because of 1,50 €/kg. SUM() and other calculations read 1,50 €/kg as 1.');
});

check('sql-in-clause', 'look-data-3 sentences about a value with a point at its end, quoted values on lines with others, repeated keys of a schema', async (session) => {
  const note = async (tool, values) => { const result = await session.runTool(tool, values); assert.equal(result.error, undefined); return result.note; };
  assert.equal(await note('sql-in-clause', { input: '1,250.\n3', numeric: true, separator: 'Line breaks' }), 'Commas were read as thousands separators: 1,250. is 1250.');
  assert.equal(await note('average-calculator', { input: '1,250.\n3' }), 'Commas were read as thousands separators: 1,250. is 1250. Put a space after each comma if they separate the numbers.');
  assert.equal(await note('sql-playground', { files: file('a.csv', 'v\n"1,250."\n3'), query: 'select * from data' }), 'a.csv: commas were read as thousands separators in v, so 1,250. is 1250.');
  assert.equal(await note('csv-analyzer', { input: 'v\n1\n2\nn.a.' }), '"v" counts as text because of n.a.');
  assert.equal((await session.runTool('sql-in-clause', { input: '"Washington, D.C.", London\n"Paris, TX", Rome', numeric: false, separator: 'Auto' })).text, "IN ('Washington, D.C.', 'London', 'Paris, TX', 'Rome')");
  assert.match(await note('json-schema', { input: '"x"', schema: '{"type":"object","type":"string"}' }) ?? '', /^JSON Schema: This key appears more than once in the same object: type\./);
});

check('sqlite-viewer', 'look-data SQLite is named when only its .wasm file is missing', async (session) => {
  await session.context.route(/sql-wasm[^/]*\.wasm/, (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'gone' }));
  const database = Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(4080)]);
  for (const [tool, files] of [['sqlite-viewer', { name: 'x.db', mimeType: 'application/octet-stream', buffer: database }], ['sql-playground', file('x.csv', 'a\n1')]]) {
    assert.match((await session.runTool(tool, { files })).error ?? '', /^SQLite could not be loaded\. Check that the LocalKit server is running/, tool);
  }
});

check('vcard-qr', 'look-data-3 notes, errors and the status of a Studio have one full stop behind a name that ends with a point', async (session) => {
  const card = await session.runTool('vcard-qr', { name: 'Ada Smith Jr.', last: '' });
  assert.match(card.note ?? '', /\bJr\.$/);
  assert.doesNotMatch(card.note, /[^.]\.\.(\s|$)/);
  // The names of the sheets stand at the end of the error.
  const page = await session.openTool('data-suite');
  await page.setInputFiles('.data-studio input[type=file] >> nth=0', { name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from('Nr.,Name\n2,b\n1,a\n') });
  await page.waitForFunction(() => /Loaded list\.csv/.test(document.querySelector('.data-studio [role=status]').textContent));
  const sorted = await page.evaluate(() => { const button = [...document.querySelectorAll('.data-studio button')].find((node) => /A.?(→|to).?Z/i.test(node.textContent + node.title + (node.ariaLabel ?? ''))); button.click(); return document.querySelector('.data-studio [role=status]').textContent; });
  assert.match(sorted, /^Sorted A to Z by Nr\.$/);
});

check('json-to-xml', 'look-data-5 a repeated key of typed JSON is named in the page by the tools of other groups too', async (session) => {
  for (const [tool, values, key] of [
    ['json-to-xml', { input: '{"a":1,"a":2}' }, 'a'], ['package-json-editor', { input: '{"scripts":{"dev":"a","dev":"b"}}' }, 'scripts.dev'], ['env-studio', { action: 'From JSON', input: '{"A":"1","A":"2"}' }, 'A'],
    ['jwt-generator', { payload: '{"sub":"a","sub":"b"}', secret: 'x'.repeat(32) }, 'sub'], ['openapi-explorer', { input: '{"openapi":"3.0.0","paths":{"/a":{"get":{}},"/a":{"post":{}}}}' }, 'paths./a'],
    ['json-graph-viewer', { input: '{"a":1,"a":2}' }, 'a'], ['geojson-studio', { input: '{"type":"Point","coordinates":[1,2],"coordinates":[3,4]}' }, 'coordinates'],
  ]) {
    const { note, content, error } = await session.runTool(tool, values);
    assert.ok(`${note} ${content}`.includes(`more than once in the same object: ${key}. Only the last value was kept.`), `${tool}: ${error ?? note}`);
  }
});

export { checks };
