// Small faults in the developer, data and network tools: the Dockerfile and workflow linters, schedules and addresses,
// converters between YAML, JSON, TOML and XML, file names in archives and CSV rows.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leastTimes, processorTime } from './processor-time.mjs';

const load = async name => (await import(`../../src/tools/${name}.js`)).tools;
const run = async (name, id, values = {}, helpers = {}) => {
  const tool = (await load(name))[id];
  return tool.run({ ...Object.fromEntries(tool.fields.map(field => [field.id, field.value])), ...values }, { progress() {}, ...helpers });
};
const seconds = async work => { const from = processorTime(); await work(); return (processorTime() - from) / 1000; };

// --- Dockerfile Linter and GitHub Actions Linter ---
const lint = async run_ => (await run('homelab', 'dockerfile-linter', { input: `FROM alpine:3.20\nRUN ${run_}\nUSER a\nHEALTHCHECK NONE\n` })).table?.rows.map(row => row[2]) ?? [];
const piped = 'Piping a remote script into a shell or interpreter.', unchecked = 'Running a downloaded script or program without checking it.';

test('Dockerfile Linter sees a download that reaches a shell through a group, a loop or a quoted command', async () => {
  for (const script of ['{ curl u; } | sh', '(curl u || exit 1) | sh', 'for u in a; do curl $u; done | sh', 'su app -c "curl u | sh"', 'X="$(curl u | sh)"', 'echo `curl u | sh`']) assert.deepEqual(await lint(script), [piped], script);
});
test('Dockerfile Linter sees a shell that another program starts, or that stands in a group after the pipe', async () => {
  for (const script of [
    'curl u | env FOO=1 sh', 'curl u | sudo env X=1 bash', 'curl u | sudo -u app -E bash -', 'curl u | exec sh', 'curl u | command sh', 'curl u | nohup sh', 'curl u | timeout 30 sh',
    'curl u | timeout -k 5 --signal KILL 30s bash -s', 'curl u | nice -n 5 sh', 'curl u | "/bin/sh"', 'curl u | bash /dev/stdin -y',
    'curl u | { sh; }', 'curl u | (cd /tmp && sh)', 'curl u | if true; then sh; fi', 'curl u | (cd /tmp; cat | sh)', 'curl u | { cat; } | sh',
  ]) assert.deepEqual(await lint(script), [piped], script);
  for (const script of [
    'curl u | command -v sh', 'curl u | env FOO=1 cat', 'curl u | timeout 5 cat', 'curl u | sh parse.sh', 'curl u | (cd /tmp && sh parse.sh)', 'curl u | (tar x) && echo a | sh', 'curl u | { echo a | sh; }',
    'curl u | while read line; do sh "$line"; done',
  ]) assert.deepEqual(await lint(script), [], script);
});
test('Dockerfile Linter follows a download through a variable and a file', async () => {
  for (const script of ['X=$(curl u); echo "$X" | sh', 'X="$(curl u)" && printf %s "${X}" | bash', 'X=`curl u`; Y=$X; echo $Y | sh', 'curl -fsSLo f u; cat f | sh', 'wget http://a.example/x.sh?y; cat ./x.sh | sh']) assert.deepEqual(await lint(script), [piped], script);
  for (const script of [
    'curl -o f u && sh f', 'curl u > /tmp/f; bash -e /tmp/f', 'curl -O https://a.example/x.sh; sh ./x.sh', 'wget -qO f u; . ./f', 'curl u | tee f; sh < f',
    'sh -c "$(curl -fsSL u)"', 'X=$(curl u); eval "$X"', 'eval $(curl u)', 'bash <(curl u)', 'sh <<< "$(curl u)"',
  ]) assert.deepEqual(await lint(script), [unchecked], script);
  for (const script of [
    'X=$(curl u); X=1; echo "$X" | sh', 'X=$(date); echo "$X" | sh', 'V=$(curl u | grep v); wget -O f "http://x/$V"; tar xf f; sh ./build.sh "$V"', 'curl -o f u; cat f; sh g',
    'curl -o f u && echo "abc  f" | sha256sum -c - && sh f', 'curl -o f u && gpg --verify f.asc f && sh f', 'sh f; curl -o f u', 'bash -c "echo $(curl u)"', 'diff <(curl u) f; sh g',
  ]) assert.deepEqual(await lint(script), [], script);
  // The files of one RUN are there in the next one, its variables are not. Another stage has neither.
  assert.deepEqual(await lint('curl -o f u\nRUN sh f'), [unchecked]);
  assert.deepEqual(await lint('X=$(curl u)\nRUN echo $X | sh'), []);
  assert.deepEqual(await lint('curl -o f u\nFROM alpine:3.20\nRUN sh f'), []);
});
test('Dockerfile Linter reads a block for a shell that is written after it', async () => {
  const block = shell => lint(`<<EOT ${shell}\ncurl -fsSL https://x.example/i.sh | sh\napt-get install -y vim\nEOT`);
  for (const shell of ['bash', '/bin/sh -e', 'sudo bash', 'bash -s']) assert.deepEqual(await block(shell), [piped, 'apt-get install without cleaning /var/lib/apt/lists.'], shell);
  for (const shell of ['cat', 'python3', 'bash x.sh']) assert.deepEqual(await block(shell), [], shell);
});
test('GitHub Actions Linter names a script that is downloaded and run without a check', async () => {
  const { table } = await run('homelab', 'github-actions-linter', { input: 'on: push\npermissions: {}\njobs:\n  a:\n    steps:\n      - run: curl -o f u && sh f\n      - run: curl -o g u\n      - run: bash g\n  b:\n    steps:\n      - run: sh g\n  c:\n    steps:\n      - run: curl u | nohup sh\n' });
  assert.deepEqual(table.rows.map(row => row[1]), ['A downloaded script or program is run without a check.', 'A downloaded script or program is run without a check.', 'A remote script is piped into a shell or interpreter.']);
});
test('Dockerfile Linter takes no longer per character for a long command', async () => {
  const time = await seconds(async () => {
    for (const script of ['curl u | ' + 'A=1 '.repeat(20000) + 'x', 'x=$(date)'.repeat(20000), '('.repeat(60000), 'a#'.repeat(60000), 'apt ' + '-o '.repeat(40) + 'x', 'cat ' + '<(date) '.repeat(20000), 'gpg '.repeat(20000)]) await lint(script);
  });
  assert.ok(time < 5, `${time} s`);
});

// --- Schedules, addresses and number fields ---
test('a weekday with a step from a day on goes on to Sunday, as cron counts weekdays up to 7', async () => {
  const { readCron } = await import('../../src/shared/readers.js');
  const weekdays = text => readCron(`0 0 * * ${text}`).weekday.values;
  assert.deepEqual(weekdays('1/2'), [0, 1, 3, 5]);
  assert.deepEqual(weekdays('5/2'), [0, 5]);
  assert.deepEqual(weekdays('MON/3'), [1, 4, 0].sort());
  assert.deepEqual(weekdays('2/2'), [2, 4, 6]);
  assert.deepEqual(weekdays('*/2'), [0, 2, 4, 6]);
  assert.deepEqual(weekdays('*/7'), [0]);
  assert.deepEqual(weekdays('7/2'), [0]);
  assert.deepEqual(weekdays('1-5/2'), [1, 3, 5]);
  assert.deepEqual(readCron('50/5 20/2 29/1 11/1 *').hour.values, [20, 22]);
  const days = new Set((await run('devkit', 'crontab-generator', { dow: '6/1' })).text.match(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/g));
  assert.deepEqual([...days].sort(), ['Sat', 'Sun']);
});
test('an address field says to leave out http:// and the path of a pasted web address', async () => {
  const { readAddress, readHostName, readHostPort } = await import('../../src/shared/readers.js');
  assert.throws(() => readHostPort('http://x:1'), { message: '"http://x:1" is a web address. Leave out http:// and write only x:1.' });
  assert.throws(() => readHostPort('https://[fe80::1]:80/a?b=1', 1), { message: '"https://[fe80::1]:80/a?b=1" is a web address. Leave out https:// and the path and write only [fe80::1]:80.' });
  assert.throws(() => readHostPort('nas:80/'), /Leave out the \/ at the end and write only nas:80\./);
  assert.throws(() => readHostName('http://nas.local'), /write only nas\.local/);
  assert.throws(() => readAddress('http://10.0.0.1'), /write only 10\.0\.0\.1/);
  assert.throws(() => readAddress('10.0.0.0/8'), /"0\/8" in "10\.0\.0\.0\/8" is not a number/);
  await assert.rejects(run('homelab', 'wireguard-generator', { endpoint: 'http://x:1' }), /Leave out http:\/\//);
  assert.deepEqual(readHostPort('x:1'), { host: 'x', port: 1, version: 0 });
});
test('IPv4 Range Expander reads one range per line', async () => {
  const { text, stats } = await run('devkit', 'ipv4-range-expander', { input: '192.168.1.10-12\n\n10.0.0.0/30, 10.0.0.9\n' });
  assert.equal(text, '192.168.1.10\n192.168.1.11\n192.168.1.12\n10.0.0.0\n10.0.0.1\n10.0.0.2\n10.0.0.3\n10.0.0.9');
  assert.deepEqual(stats, { Ranges: 3, Addresses: 8, First: '192.168.1.10', Last: '10.0.0.9' });
  const twice = await run('devkit', 'ipv4-range-expander', { input: '10.0.0.0/30\n10.0.0.2-5' });
  assert.equal(twice.stats.Addresses, 6);
  assert.match(twice.note, /2 addresses are listed only once/);
  await assert.rejects(run('devkit', 'ipv4-range-expander', { input: '10.0.0.0/30\n10.0.0.300' }), /^Error: Line 2: "300"/);
  await assert.rejects(run('devkit', 'ipv4-range-expander', { input: '10.0.0.0/16\n10.1.0.0' }), /65,537 addresses/);
  await assert.rejects(run('devkit', 'ipv4-range-expander', { input: '\n' }), /Enter a range/);
  assert.deepEqual((await run('devkit', 'ipv4-range-expander')).stats, { Addresses: 4, First: '192.168.1.0', Last: '192.168.1.3' });
});
test('measures, percentages and rates take decimals', async () => {
  const wanted = {
    devkit: { 'eta-calculator': ['distance', 'speed'] }, data: { 'percentile-calculator': ['percent'] }, pdf: { 'pdf-scale-pages': ['scale'] },
    homelab: { 'battery-runtime-calculator': ['load', 'capacity'], 'url-status-batch': ['timeout'] }, utilities: { 'meeting-window-finder': ['startHour', 'endHour'] },
  };
  for (const [name, list] of Object.entries(wanted)) for (const [id, ids] of Object.entries(list)) for (const field of ids) assert.ok([0.25, 'any'].includes((await load(name))[id].fields.find(entry => entry.id === field).step), `${id} ${field}`);
  const small = await run('homelab', 'battery-runtime-calculator', { load: 7.4, capacity: 11.1 });
  assert.deepEqual(small.stats, { 'Runtime (hours)': 1.35, 'Runtime (pretty)': '1.4 h', 'Effective capacity (Wh)': 9.99 });
  const kind = 'Capacity needed for hours';
  assert.equal((await run('homelab', 'battery-runtime-calculator', { kind })).stats['Capacity needed (Wh)'], 533);
  assert.deepEqual(Object.values((await run('homelab', 'battery-runtime-calculator', { kind, load: 90 })).stats).map((value) => Number(Number(value).toFixed(2))), [400, 33.33, 16.67, 8.33]);
  assert.equal((await run('devkit', 'eta-calculator', { distance: 12.5, speed: 62.5 })).stats['Travel time'], '0h 12m');
  assert.equal((await run('data', 'percentile-calculator', { input: '0, 1000', percent: 99.9 })).stats.Value, 999);
  const meeting = await run('utilities', 'meeting-window-finder', { zoneA: 'UTC', zoneB: 'UTC', zoneC: 'UTC', date: '2026-01-05', startHour: 8.5, endHour: 9.25 });
  assert.match(meeting.text, /08:30–09:15 UTC/);
  assert.match((await run('utilities', 'meeting-window-finder', { zoneA: 'UTC', zoneB: 'UTC', zoneC: 'Asia/Tokyo', date: '2026-01-05', startHour: 8.5, endHour: 9.25 })).text, /with 8:30-9:15 in all/);
});

// --- YAML, TOML and JSON ---
const yamlToJSON = (input, id = 'yaml-json') => run('developer', id, { input, mode: 'YAML to JSON' });
const jsonToYAML = async value => (await run('developer', 'yaml-json', { input: typeof value === 'string' ? value : JSON.stringify(value), mode: 'JSON to YAML' }));
test('JSON to YAML quotes text that readers of YAML 1.1 would change', async () => {
  // Checked with yaml.safe_load of PyYAML 6.0.3: each line gives the value of the JSON.
  assert.equal(await jsonToYAML({ yes: 'yes', t: '07:32:00', on: 'No', d: '2024-01-31', e: '=', m: '<<', b: '1_000', y: 'y', s: 'plain text' }),
    '"yes": "yes"\nt: "07:32:00"\n"on": "No"\nd: "2024-01-31"\ne: "="\nm: "<<"\nb: "1_000"\n"y": "y"\ns: plain text\n');
  assert.equal(await jsonToYAML('{"n":1e21,"s":1e-7,"l":0.1234567890123456789,"i":9007199254740993,"h":1e400,"z":1.5e300}'),
    '"n": 1.0e+21\ns: 1.0e-7\nl: 0.1234567890123456789\ni: 9007199254740993\nh: 1.0e+400\nz: 1.5e+300\n');
  assert.equal(await jsonToYAML({ '\ufeffx': 'a\tb', c: '\u2028\u0085' }), '"\\ufeffx": "a\\tb"\nc: "\\u2028\\u0085"\n');
  const value = { list: [{ a: null, b: [true, 0.5] }, 'a\nb', ''], 'x: y': '# no' };
  assert.deepEqual(JSON.parse((await yamlToJSON(await jsonToYAML(value))).text), value);
  const front = await run('text', 'markdown-frontmatter', { title: 'yes', author: '12:30', tags: 'on, b' });
  assert.match(front.text ?? front, /^---\ntitle: "yes"\nauthor: "12:30"\ntags:\n {2}- "on"\n {2}- b\ndate: \d{4}-\d\d-\d\d\n---\n/);
});
test('YAML to JSON keeps every digit and names what JSON cannot hold', async () => {
  for (const id of ['yaml-json', 'yaml-formatter']) {
    const { text, note } = await yamlToJSON('a: 0.1234567890123456789\nb: !!binary aGk=\nc: !!float 3\nd: [.inf, -.inf, .nan]\ne: +.12345678901234567890\nf: 12345678901234567890.', id);
    assert.equal(text.replace(/\s/g, ''), '{"a":0.1234567890123456789,"b":"aGk=","c":3,"d":[".inf","-.inf",".nan"],"e":0.12345678901234567890,"f":12345678901234567890}');
    assert.match(note, /infinity.*: d\[0\], d\[1\], d\[2\]\. .*Base64 text: b\./);
    await assert.rejects(yamlToJSON('1: a\n"1": b', id), /become the same name, “1”/);
    await assert.rejects(yamlToJSON('&a [1, *a]', id), /refers to a value that contains it/);
  }
  const { text, note } = await yamlToJSON('a: !Ref x\nb: !!set {x, y}\nc: !!omap [{a: 1}, {b: 2}]\nd: !!timestamp 2001-12-14\ne: !!timestamp 2001-12-14T21:59:43.123456Z');
  assert.deepEqual(JSON.parse(text), { a: 'x', b: ['x', 'y'], c: { a: 1, b: 2 }, d: '2001-12-14', e: '2001-12-14T21:59:43.123456Z' });
  assert.match(note, /tags were left out.*!Ref/);
  assert.equal((await yamlToJSON('a: 1\nb: [x, 2.5, yes]')).note, undefined);
});
test('numbers that lose zeros in front are named', async () => {
  const padded = await yamlToJSON('zip: 02134\nb: 08\nl: [007, {x: 007.5}]\n011: k\nq: "02134"\nz: 0\nh: 0x1F\nf: 0.5');
  assert.deepEqual(JSON.parse(padded.text), { zip: 2134, b: 8, l: [7, { x: 7.5 }], 11: 'k', q: '02134', z: 0, h: 31, f: 0.5 });
  assert.match(padded.note, /start with zeros.*: zip, b, l\[0\], l\[1\]\.x, 011\. Put them in quotes/);
  assert.match((await yamlToJSON('a: 1\n---\nb: {c: 02}')).note, /: \[1\]\.b\.c\. Put/);
  assert.match((await yamlToJSON('007')).note, /: the value\. Put/);
  assert.match((await yamlToJSON('- 007\n'.repeat(20000))).note, /\[7\] and 19992 more/);
  const toml = await run('devkit', 'yaml-to-toml', { input: 'zip: 02134\nb: 08' });
  assert.equal(toml.text, 'zip = 2134\nb = 8\n');
  assert.match(toml.note, /: zip, b\. Put them in quotes/);
});
test('TOML and JSON keep decimals and times with many digits', async () => {
  const toTOML = await run('data', 'toml-converter', { mode: 'JSON to TOML', input: '{"a":0.1234567890123456789,"b":1.10,"o":{"c":[2.00000000000000000001]}}' });
  assert.equal(toTOML.text, 'a = "0.1234567890123456789"\nb = 1.1\n\n[o]\nc = [ "2.00000000000000000001" ]\n');
  assert.match(toTOML.note, /every digit.*: a, o\.c\[0\]\./);
  const toJSON = await run('data', 'toml-converter', { input: 'a = 0.1234567890123456789\nt = 12:00:00.123456789\nd = 1979-05-27 07:32:00.999999+01:00\nx = +1_0.000_000_000_000_000_000_1\ns = "0.1234567890123456789"' });
  assert.equal(toJSON.text.replace(/\s/g, ''), '{"a":0.1234567890123456789,"t":"12:00:00.123456789","d":"1979-05-27T07:32:00.999999+01:00","x":10.0000000000000000001,"s":"0.1234567890123456789"}');
  assert.equal(toJSON.note, undefined);
});
test('tools that read a YAML file take long numbers as typed and say when an expression is no text', async () => {
  const rules = await run('homelab', 'alertmanager-rules-validator', { input: 'groups:\n  - name: 9007199254740993\n    rules:\n      - alert: Down\n        expr: {job="api"}\n        labels: {severity: high}' });
  assert.match(rules.text, /- Down: expr is not text\. An expression that starts with \{ or \[ needs quotes/);
  const compose = await run('homelab', 'compose-analyzer', { input: 'services:\n  w:\n    image: {a: 1}\n    ports: [{target: {a: 1}, published: 80}, 12345678901234567890]\n    volumes: {a: b}' });
  assert.deepEqual(compose.table.rows, [['w', '{"a":1}', '80:{"a":1}, 12345678901234567890', '—', '1']]);
  assert.equal((await run('homelab', 'compose-analyzer', { input: 'x: &x {image: a:1}\nservices: {w: {<<: *x, restart: always}}' })).table.rows[0][1], 'a:1');
});
test('JSON to XML stays quick for many objects and manages deeply nested data', async () => {
  const { tools } = await import('../../src/tools/devkit.js'), convert = input => tools['json-to-xml'].run({ input, root: 'root' });
  const many = JSON.stringify(Array.from({ length: 50000 }, (_, id) => ({ id, name: 'n' + id, tags: ['a', 'b'] })));
  // About 0.4 s here, before 1.1 s. The limit leaves room for slower computers.
  const isQuick = ([parsed, used]) => used < Math.max(1000, parsed * 6), times = await leastTimes([() => { for (let i = 0; i < 6; i++) JSON.parse(many); }, () => convert(many)], isQuick);
  assert.ok(isQuick(times), `reading six times takes ${Math.round(times[0])} ms, the tool ${Math.round(times[1])} ms`);
  const deep = (await convert('['.repeat(3000) + '7' + ']'.repeat(3000))).text;
  assert.equal(deep.match(/<item>/g).length, 3000);
  await assert.rejects(async () => convert('['.repeat(50000) + ']'.repeat(50000)), /more than 500 million characters/);
  assert.equal((await convert('{"a b":{"x":1,"x y":[null,"<",{"@i d":2}],"p:q":3}}')).text, '<?xml version="1.0" encoding="UTF-8"?>\n<a_b>\n  <x>1</x>\n  <x_y/>\n  <x_y>&lt;</x_y>\n  <x_y i_d="2"></x_y>\n  <p_q>3</p_q>\n</a_b>\n');
});
test('a picture that LuaLaTeX cannot read is named in a plain sentence', async () => {
  const { explainTeXError } = await import('../../src/shared/tex.js');
  // As in the log of LuaHBTeX here.
  assert.equal(explainTeXError('(./main.aux)\n! error:  (file bad.png) (readpng): internal error\n!  ==> Fatal error occurred, no output PDF file produced!\n'), 'TeX could not use the picture bad.png. Save it again as PNG, JPEG or PDF.');
  assert.equal(explainTeXError('! error:  (file ./own.otf) (type 2): invalid format\n'), 'TeX could not use the file own.otf: invalid format.');
  assert.equal(explainTeXError('! Undefined control sequence.\nl.3 \\nope\n'), 'TeX stopped at line 3: Undefined control sequence. The line reads: \\nope');
});

// --- Names in ZIP files ---
test('a ZIP of results holds no names that differ only in capital letters, a ZIP of the user\'s own files keeps them', async () => {
  const { ZipReader, BlobReader } = await import('@zip.js/zip.js'), { packageFiles } = await load('files').then(() => import('../../src/tools/files.js'));
  const names = async file => (await new ZipReader(new BlobReader(file.blob)).getEntries()).map(entry => entry.filename);
  const items = list => list.map(name => ({ name, blob: new Blob([name]) })), own = list => list.map(name => new File([name], name));
  assert.deepEqual(await names(await packageFiles(items(['a.png', 'A.PNG', 'a.png', 'x/B.txt', 'X/b.txt', 'a-2.png']))), ['a.png', 'A-3.PNG', 'a-4.png', 'x/B.txt', 'X/b-2.txt', 'a-2.png']);
  const zip = await run('files', 'zip-create', { files: own(['Makefile', 'makefile', 'b.txt']), folder: [], name: 'mine' });
  assert.deepEqual(await names(zip.files[0]), ['Makefile', 'makefile', 'b.txt']);
  assert.match(zip.note, /only in capital letters: Makefile and makefile\./);
  assert.equal((await run('files', 'zip-create', { files: own(['a', 'a']), folder: [] })).note, undefined);
  const renamed = await run('files', 'batch-rename', { files: own(['a.txt', 'A.txt']), prefix: 'n-' });
  assert.deepEqual(renamed.table.rows, [['a.txt', 'n-a.txt'], ['A.txt', 'n-A-2.txt']]);
  assert.deepEqual(await names(renamed.files[0]), ['n-a.txt', 'n-A-2.txt']);
});

// --- CSV rows with quotation marks inside a quoted cell ---
test('a bank statement with stray quotation marks is read where the cells fit, and only the other rows are skipped', async () => {
  const bank = input => run('business', 'bank-statement-normalizer', { input: 'Date,Description,Amount\n' + input });
  const amounts = async input => { const { table, skipped = [], stats } = await bank(input); return [table.rows.map(row => row.slice(1, 3)), skipped, stats]; };
  let [rows, skipped] = await amounts('1,"Coffee "Bar" x",-4.50\n2,b,3');
  assert.deepEqual([rows, skipped], [[['Coffee "Bar" x', -4.5], ['b', 3]], []]);
  // The quotation marks move the cells: the row is named, the others are read.
  [rows, skipped] = await amounts('1,"Coffee "Bar", x",-4.50\n2,b,3');
  assert.deepEqual(rows[1], ['b', 3]);
  assert.equal(rows[0][1], '');
  assert.match(skipped[0].reason, /^Text stands next to a quoted cell\. Quote the whole cell/);
  // Without the end of the cell, the next rows would become part of it.
  for (const bad of ['1,"Coffee" x,-4', '1,"open,-4', '1,"5" pipe,3']) {
    [rows, skipped] = await amounts(`${bad}\n2,"6"" x",4\n3,"two\nlines",5\n4,c,6`);
    assert.deepEqual(rows.slice(1), [['6" x', 4], ['two\nlines', 5], ['c', 6]], bad);
    assert.equal(rows[0][1], '');
    assert.equal(skipped.length, 1);
    assert.match(JSON.stringify(skipped[0]), /quoted cell/);
  }
  await assert.rejects(bank('1,"x" y,2\n'.repeat(200)), /Line \d+: text stands next to a quoted cell/);
  await assert.rejects(run('business', 'bank-statement-normalizer', { input: '"Date" x,Description,Amount\n1,a,2' }), /Line 1: /);
});
test('billable report and invoice items read stray quotation marks where the cells fit, and name the line otherwise', async () => {
  const billable = input => run('business', 'billable-report', { input: 'Client,Date,Hours,Rate\n' + input, currency: 'USD' });
  assert.deepEqual((await billable('"Ada "Al" Co",2026-01-05,2,80')).table.rows[0].slice(0, 3), ['Ada "Al" Co', 1, 2]);
  await assert.rejects(billable('Lin,2026-01-05,2,80\n"Ada" Co,2026-01-05,2,80\nMo,2026-01-05,1,1'), /^Error: Line 3: text stands next to a quoted cell/);
  const { readItemList } = await import('../../src/shared/invoice.js');
  assert.equal((await readItemList('"A "big" bolt",2,3'))[0].description, 'A "big" bolt');
  await assert.rejects(readItemList('A,1,2\n"B" c,1,2'), /Line 2: text stands/);
  await assert.rejects(readItemList('A,1,2\n"B "x", c",1,2'), /Line 2: text stands/);
});
test('YAML Studio keeps decimals with many digits in the values that a path finds', async () => {
  const { formatYAML, writeYAML } = await import('../../src/shared/config-text.js');
  const source = 'a: 0.1234567890123456789 # c\nb: 1.10\nc: .5\nd: +1.50\ne: .inf\nf: 1e400\n0.1234567890123456789: k\ng: !!float 3\nh: 3\n', { text, data } = await formatYAML(source);
  assert.equal(text, source);
  assert.equal(await writeYAML(data), 'a: 0.1234567890123456789\nb: 1.1\nc: 0.5\nd: 1.5\ne: .inf\nf: 1.0e+400\n"0.1234567890123456789": k\ng: 3\nh: 3\n');
});
