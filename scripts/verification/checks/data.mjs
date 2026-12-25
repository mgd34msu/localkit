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

export { checks };
