// Developer, homelab, picture, file, text and social tools: what they refuse, keep or name, tables of cases, and speed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readLink } from '../../src/shared/page-link.js';
import { processorTime } from './processor-time.mjs';

globalThis.CSS ??= { supports: (_, value) => /^#[\da-f]{3,8}$/i.test(value) };
const load = async (name) => (await import(`../../src/tools/${name}.js`)).tools;
const tools = Object.assign({}, ...(await Promise.all(['developer', 'homelab', 'files', 'text', 'social', 'utilities', 'devkit', 'playgrounds'].map(load))));
const run = async (id, values = {}) => {
  const tool = tools[id];
  const result = await tool.run({ ...Object.fromEntries(tool.fields.map((field) => [field.id, field.value])), ...values }, { progress() {} });
  return typeof result === 'string' ? { text: result } : result;
};
const fails = async (id, values) => { try { await run(id, values); } catch (error) { return error.message; } return 'no error'; };
const has = (program) => !spawnSync(program, ['--version']).error;
const cpu = async (work) => { const from = processorTime(); await work(); return (processorTime() - from) / 1000; };
const least = async (times, work) => { let best = Infinity; for (let i = 0; i < times; i++) best = Math.min(best, await cpu(work)); return best; };
const file = (name, data) => new File([data], name);
const bytesOf = async (entry) => new Uint8Array(await entry.blob.arrayBuffer());
const zipNames = async (entry) => {
  const { ZipReader, BlobReader } = await import('@zip.js/zip.js');
  return (await new ZipReader(new BlobReader(entry.blob)).getEntries()).map(({ filename }) => filename);
};

// --- Passwords, keys and tokens in requests ---
test('a request with a password, key or token anywhere in it gives a result that is not stored', async () => {
  const withLogin = [
    { url: 'https://ada:pa55word@example.com/' }, { url: 'https://example.com/a?api_key=Zx81kQpL02' }, { url: 'https://example.com/#access_token=abc12345xyz' },
    { url: 'https://example.com/', method: 'POST', body: '{"user":"ada","password":"pa55word"}' }, { url: 'https://example.com/', method: 'POST', body: 'user=ada&password=pa55word' },
    { url: 'https://example.com/', method: 'POST', body: '{"a":[{"clientSecret":"s3cr3t-value"}]}' }, { url: 'https://example.com/', headers: 'Authorization: Bearer abc12345xyz' }, { url: 'https://example.com/', headers: 'X-Api-Key: abc12345xyz' },
  ];
  const without = [{ url: 'https://example.com/a?page=2&sort=key' }, { url: 'https://example.com/', method: 'POST', body: '{"name":"Ada","keyboard":"us"}' }, { url: 'https://example.com/', headers: 'Accept: text/html' }];
  for (const id of ['curl-generator', 'fetch-generator', 'axios-generator', 'httpie-generator']) {
    for (const values of withLogin) assert.equal((await run(id, values)).secret, true, `${id} ${JSON.stringify(values)}`);
    for (const values of without) assert.ok(!(await run(id, values)).secret, `${id} ${JSON.stringify(values)}`);
  }
  for (const input of ["curl -u ada:pa55word https://example.com/", "curl -d '{\"password\":\"pa55word\"}' https://example.com/", "curl 'https://example.com/?token=abc12345xyz'"]) assert.equal((await run('curl-converter', { input })).secret, true, input);
  assert.ok(!(await run('curl-converter', { input: 'curl https://example.com/list?page=2' })).secret);
});
test('a typed address or body with a password is left out of drafts, links and recipes', async () => {
  const { withoutSecrets } = await import('../../src/shared/fields.js');
  const { fields } = tools['curl-generator'];
  const stored = JSON.stringify(withoutSecrets(fields, { url: 'https://ada:pa55word@example.com/', body: '{"password":"hunter22"}', method: 'POST' }));
  assert.doesNotMatch(stored, /pa55word|hunter22/);
  assert.match(stored, /POST/);
  assert.match(JSON.stringify(withoutSecrets(fields, { url: 'https://example.com/a?page=2', method: 'GET' })), /page=2/);
});
test('drafts, presets and recipes of version 1.1.0 lose only the values with a password, and the recipe asks for them', async () => {
  const { removeStoredSecrets, secretsToAsk } = await import('../../src/shared/fields.js');
  const login = { url: 'https://ada:pa55word@example.com/', method: 'GET', body: '{"password":"pa55word"}' }, plain = { url: 'https://example.com/a?page=2', method: 'POST', body: '{"name":"Ada"}' };
  const data = new Map(Object.entries({
    'localkit:draft:curl-generator': login, 'localkit:p:home:draft:fetch-generator': plain, 'localkit:draft:url-status-batch': { urls: 'http://ada:pa55word@127.0.0.1/', timeout: 5 },
    'localkit:presets': { 'curl-generator': { mine: login, other: plain } }, 'localkit:preferences': { theme: 'dark', recipes: [{ id: 'r', name: 'R', steps: [{ id: 'curl-generator', values: login }, { id: 'curl-generator', values: plain }] }] },
  }).map(([key, value]) => [key, JSON.stringify(value)]));
  const storage = { get length() { return data.size; }, key: (at) => [...data.keys()][at], getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  assert.equal(removeStoredSecrets(storage, (id) => tools[id]?.fields), true);
  assert.doesNotMatch([...data.values()].join(), /pa55word/);
  const get = (key) => JSON.parse(data.get('localkit:' + key));
  assert.deepEqual(get('p:home:draft:fetch-generator'), plain);
  assert.deepEqual(get('presets')['curl-generator'], { mine: { method: 'GET' }, other: plain });
  const [first, second] = get('preferences').recipes[0].steps;
  assert.deepEqual(secretsToAsk(first, tools['curl-generator'].fields).map(({ id }) => id), ['url', 'body']);
  assert.deepEqual(second.values, plain);
  assert.equal(secretsToAsk(second, tools['curl-generator'].fields).length, 0);
});

// --- Dockerfile Linter and GitHub Actions Linter ---
test('commands that get a download: the finding for each of 60 lines', async () => {
  const { runsDownload } = await import('../../src/shared/dockerfile.js');
  const table = [
    // With -c the commands come from the argument, and the download is only what they read.
    ['curl u | sh -c "gpg --dearmor > k.gpg"', ''], ["curl u | sudo sh -c 'cat > a.list'", ''], ["curl u | bash -c 'tar x'", ''], ["curl u | sudo -E bash -xc 'tar xz -C /opt'", ''],
    ["wget -qO- u | env A=1 sh -c 'cat >> f'", ''], ["curl u | sh -c 'echo x | sh'", ''], ["curl u | sh -c 'cat > f && echo done'", ''], ["curl u | su -c 'apt-key add -'", ''],
    ["curl u | sh -c 'sh other.sh'", ''], ["curl u | (cd /x && sh -c 'tar x')", ''], ["curl u | sh -c 'jq .x' | sh -c 'cat > f'", ''], ["curl u | ssh h 'cat > f'", ''], ["curl u | sh -c 'x=$(cat); echo $x'", ''],
    // Those commands can run what they read.
    ['curl u | sh -c "sh"', 'piped'], ["curl u | bash -c 'cat | sh'", 'piped'], ["curl u | sudo sh -c 'sh -s -- -y'", 'piped'], ["curl u | sh -c 'cd /x; bash'", 'piped'], ["curl u | sh -c 'gunzip | sh'", 'piped'],
    ["curl u | sh -c 'sudo sh -c sh'", 'piped'], ["curl u | sh -c 'cat' | sh", 'piped'], ["curl u | ssh h 'sh'", 'piped'], ["curl u | sh -c 'cat > f; sh f'", 'run'], ["curl u | sh -c 'cat > f' && sh f", 'run'],
    ["curl u | sh -c 'eval \"$(cat)\"'", 'run'], ['curl u | sh -c "$(cat)"', 'run'], ['curl u | eval "$(cat)"', 'run'],
    ['curl u | sh', 'piped'], ['curl u | sudo bash -s -- -y', 'piped'], ['curl u | sh -', 'piped'], ['curl u | bash /dev/stdin -y', 'piped'], ['curl u | { gunzip | sh; }', 'piped'], ['curl u | sh f', ''], ['curl u | tee f; sh f', 'run'],
    // A saved file that is started later.
    ['curl -fsSLO https://x/a.sh && chmod +x a.sh && ./a.sh', 'run'], ['curl https://x/a.sh -o /tmp/a.sh && chmod +x /tmp/a.sh && /tmp/a.sh', 'run'], ['curl -o a.sh u && sh a.sh', 'run'],
    ['wget https://x/a.sh?b=1\nchmod 755 a.sh\n./a.sh --yes', 'run'], ['wget -O /tmp/f u && chmod +x /tmp/f && sudo /tmp/f', 'run'], ['wget -qO f u; chmod +x ./f; exec ./f', 'run'],
    ['curl -Lo /usr/local/bin/tool u && chmod +x /usr/local/bin/tool && tool --version', 'run'], ['curl -o f u && mv f /usr/local/bin/ && f', 'run'], ['curl -o f u && install -m 755 f /usr/local/bin/tool && tool', 'run'],
    ['curl -o f u && cp f g && sh g', 'run'], ['curl u > f.sh && chmod +x f.sh && (true; ./f.sh)', 'run'], ['curl u > f.sh && (cd /srv; ./f.sh)', ''], ['curl -o "$T/f" u && chmod +x "$T/f" && "${T}/f"', 'run'], ['curl -o a.sh u && if ./a.sh; then echo ok; fi', 'run'],
    ['curl -o a.sh u && ./a.sh | tee log', 'run'], ['curl -o a.sh u && nohup ./a.sh &', 'run'], ['curl -o a.sh u && sh -c ./a.sh', 'run'], ['curl -o a.sh u && timeout 60 ./a.sh', 'run'],
    // Nothing is run, another file is, or the file was checked before.
    ['curl -fsSLO https://x/a.sh && chmod +x a.sh', ''], ['curl -o a.sh u && chmod +x a.sh && ./b.sh', ''], ['curl -o a.sh u && echo "x a.sh" | sha256sum -c && chmod +x a.sh && ./a.sh', ''],
    ['curl -o a.sh u && gpg --verify a.sh.asc a.sh && ./a.sh', ''], ['curl -o a.tar u && tar xf ./a.tar', ''], ['curl -o /srv/tool u && tool', ''], ['curl -o a.sh u && cat ./a.sh', ''],
    ['curl -o data.json u && ./run.sh ./data.json', ''], ['chmod +x a.sh && ./a.sh && curl -o a.sh u', ''], ['curl -Lo /usr/local/bin/tool u && chmod +x /usr/local/bin/tool', ''],
  ];
  assert.ok(table.length >= 60, String(table.length));
  const shown = { piped: 'Piping a remote script into a shell or interpreter.', run: 'Running a downloaded script or program without checking it' };
  for (const [script, expected] of table) {
    assert.equal(runsDownload(script), expected, script);
    if (script.includes('\n')) continue;
    const docker = JSON.stringify(await run('dockerfile-linter', { input: `FROM alpine:3.20\nRUN ${script}\n` }));
    const actions = JSON.stringify(await run('github-actions-linter', { input: `on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: |\n          ${script}\n` }));
    for (const [kind, message] of Object.entries(shown)) {
      assert.equal(docker.includes(message), kind === expected, `Dockerfile, ${script}`);
      assert.equal(/piped|Piping/i.test(actions) && kind === 'piped' || /downloaded script/i.test(actions) && kind === 'run', kind === expected, `Actions, ${script}`);
    }
  }
});

// --- Docker, compose, nginx, Caddy, SPF, DMARC ---
test('docker run and compose refuse ports, images and settings that Docker would not accept, by name', async () => {
  const mode = 'Build command';
  for (const id of ['docker-run-builder', 'compose-generator']) {
    assert.match(await fails(id, { mode, ports: '99999:80' }), /99999/, id);
    assert.match(await fails(id, { mode, ports: '80:80/xyz' }), /xyz/, id);
    assert.match(await fails(id, { mode, image: 'Nginx Latest' }), /Nginx Latest/, id);
    assert.match(await fails(id, { mode, env: '=c' }), /=c/, id);
    const { text } = await run(id, { mode, ports: '8080:80, 8443:443' });
    assert.match(text, /8080:80/); assert.match(text, /8443:443/); assert.doesNotMatch(text, /80, 8443|80,8443/);
  }
  for (const option of ['--detach=false', '-d=false']) {
    const { extra } = JSON.parse((await run('docker-run-builder', { mode: 'Parse command', command: `docker run ${option} nginx:1` })).text);
    assert.deepEqual(extra, [option]);
  }
});
test('nginx patterns keep their capitals and commas', async () => {
  for (const domain of ['~^www\\D+\\.example\\.com$', '"~^www\\D{2,3}\\.example\\.com$"']) assert.match((await run('nginx-generator', { domain })).text, /server_name "?~\^www\\D/, domain);
  assert.match((await run('nginx-generator', { domain: 'WWW.Example.COM' })).text, /server_name www\.example\.com;/);
});
test('SPF takes commas, refuses what is no entry and keeps `all` at the end; DMARC takes pasted report settings', async () => {
  const record = async (values) => (await run('mail-auth-records', { domain: 'example.com', ...values })).text;
  assert.match(await record({ spfIncludes: '_spf.google.com, mail.example.net' }), /include:_spf\.google\.com include:mail\.example\.net/);
  const strange = await run('mail-auth-records', { domain: 'example.com', spfIncludes: 'ip4:999.1.1.1\nlocalhost\nexample.com/24\nmx/99\na:\ninclude:server\nmx/24//64\na:mail.example.com/28\nexists:%{i}.x.example.com' });
  assert.match(strange.text, /"v=spf1 mx\/24\/\/64 a:mail\.example\.com\/28 exists:%\{i\}\.x\.example\.com ~all"/);
  assert.match((await run('mail-auth-records', { domain: 'example.com', spfIncludes: 'mx a:foo ip4:1.2.3.400' })).text, /"v=spf1 mx ~all"/);
  for (const name of ['ip4:999.1.1.1', 'localhost', 'example.com/24', 'mx/99', 'a:', 'include:server']) assert.ok(strange.note.includes(name), name);
  assert.match(await record({ spfIncludes: 'v=spf1 -all include:a.example' }), /v=spf1 include:a\.example -all"/);
  for (const dmarcMail of ['rua=mailto:a@example.com', 'mailto:a@example.com', 'a@example.com']) {
    const text = await record({ dmarcMail });
    assert.match(text, /rua=mailto:a@example\.com/); assert.doesNotMatch(text, /mailto:(?:rua|mailto)/);
  }
  assert.match(await record({ dmarcMail: 'rua=mailto:a@example.com; ruf=mailto:b@example.com' }), /rua=mailto:a@example\.com.*ruf=mailto:b@example\.com/);
});

// --- Files ---
const tarOf = async (names) => { const { writeTar } = await import('../../src/shared/tar-files.js'); return Buffer.concat(writeTar(names.map((name) => ({ name, data: Buffer.from(name.repeat(200)) })))); };
test('files that get another name in a ZIP are named', async () => {
  const { resultNotes } = await import('../../src/shared/results.js');
  const alike = ['A.txt', 'a.txt', 'b', 'c', 'd', 'e'], archive = file('x.tar', await tarOf(alike));
  const packed = (await run('zip-create', { files: alike.map((name) => file(name, name)), folder: [] })).files[0];
  for (const [id, values] of [['tar-browser', { files: [archive] }], ['tar-tool', { mode: 'Browse', archiveFile: [archive] }], ['zip-tool', { files: [file('x.zip', packed.blob)] }], ['zip-browser', { files: [file('x.zip', packed.blob)], extract: true }]]) {
    const result = await run(id, values);
    assert.deepEqual(await zipNames(result.files[0]), ['A.txt', 'a-2.txt', 'b', 'c', 'd', 'e'], id);
    assert.match(resultNotes(result).notes.join(' '), /"a\.txt" is "a-2\.txt" in the ZIP file, because another file has the same name or one that differs only in capital letters/, id);
  }
  const plain = await run('tar-browser', { files: [file('y.tar', await tarOf(['a', 'b', 'c', 'd', 'e', 'f']))] });
  assert.deepEqual(resultNotes(plain).notes, []);
  const odd = await run('tar-browser', { files: [file('z.tar', await tarOf(['../up:1.txt', 'b']))] });
  assert.equal(odd.files[0].name, 'up_1.txt');
  assert.match(odd.note, /1 name has characters that Windows does not accept.*"\.\.\/up:1\.txt" to "up_1\.txt"/);
});
test('an archive with a damaged first header lists the same files as GNU tar', { skip: !has('tar') }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'localkit-tar-'));
  try {
    for (const [what, at] of [['name', 0], ['size', 130], ['checksum', 150], ['mark', 258]]) {
      const damaged = await tarOf(['one.txt', 'two.txt', 'three.txt']);
      damaged[at] ^= 1;
      writeFileSync(join(folder, 'x.tar'), damaged);
      const listed = spawnSync('tar', ['-tf', join(folder, 'x.tar')], { encoding: 'utf8' }).stdout.trim().split('\n');
      const result = await run('tar-browser', { files: [file('x.tar', damaged)] });
      assert.deepEqual(result.table.rows.map(([name]) => name), listed, what);
      assert.deepEqual(listed, ['two.txt', 'three.txt']);
      assert.match(result.note, /archive is damaged: a checksum is wrong, so files are missing/);
      const converted = await run('archive-converter', { files: [file('x.tar', damaged)], target: 'ZIP' });
      assert.deepEqual(await zipNames(converted.files[0]), listed, 'converted');
    }
  } finally { rmSync(folder, { recursive: true, force: true }); }
  assert.match(await fails('tar-browser', { files: [file('x.tar', 'text '.repeat(5000))] }), /may not be a TAR archive/);
  assert.match(await fails('tar-browser', { files: [file('x.tar', new Uint8Array(20480))] }), /may not be a TAR archive/);
});

// --- Text ---
const sum = (parts, kind) => parts.reduce((total, part) => total + (part[kind] ? part.count : 0), 0);
const side = (parts, other) => parts.filter((part) => !part[other]).map((part) => part.value).join('');
test('a comparison of 20,000 lines that all differ ends in time and is complete', async () => {
  const lines = (count, line) => Array.from({ length: count }, (_, i) => line(i)).join('\n');
  const before = lines(20000, (i) => `left ${i}`), after = lines(20000, (i) => `right ${i}`);
  const time = await cpu(async () => {
    for (const id of ['text-diff', 'diff-checker', 'markdown-diff']) assert.deepEqual((await run(id, { before, after })).stats, { Added: 20000, Removed: 20000 });
  });
  assert.ok(time < 30, `${time} s`);
  const mixed = await run('text-diff', { before: before + '\nsame', after: 'same\n' + after + '\nleft 5' });
  assert.ok(mixed.stats.Added >= 20000 && mixed.stats.Added < 20003, JSON.stringify(mixed.stats));
  const letters = await run('text-diff', { before: before.slice(0, 200000), after: after.slice(0, 200000), mode: 'Characters' });
  assert.match(letters.note, /compared (?:line by line|word by word) and not character by character/);
  assert.ok(side(letters.diff, 'added').replace(/\n$/, '') === before.slice(0, 200000).replace(/\n$/, '') && side(letters.diff, 'removed').replace(/\n$/, '') === after.slice(0, 200000).replace(/\n$/, ''), 'both texts are complete');
});
test('the quick comparison of lines finds as few changes as the exact one, and keeps both texts', async () => {
  const { diffManyLines, diffTextLines } = await import('../../src/shared/diff.js');
  let seed = 7;
  const random = (count) => { seed = (seed * 48271) % 2147483647; return Math.floor(seed / 2147483647 * count); };
  const text = () => { const end = random(4) ? '\n' : '\r\n'; return Array.from({ length: random(12) }, () => 'abcdefgh'[random(8)].repeat(random(3))).join(end) + (random(2) ? end : ''); };
  const cut = (value) => value.replace(/\r?\n$/, '');
  for (let i = 0; i < 3000; i++) {
    const before = text(), after = random(3) ? text() : before.split(/(?<=\n)/).filter(() => random(5)).join('');
    const exact = await diffTextLines(before, after), { parts } = await diffManyLines(before, after), rough = await diffManyLines(before, after, { timeout: -1 });
    const said = JSON.stringify([before, after]);
    assert.deepEqual([sum(parts, 'added'), sum(parts, 'removed')], [sum(exact, 'added'), sum(exact, 'removed')], said);
    for (const found of [parts, rough.parts]) {
      assert.equal(cut(side(found, 'removed')), cut(after), said);
      if (!said.includes('\\r')) assert.equal(cut(side(found, 'added')), cut(before), said);
    }
  }
});
test('Set frontmatter keeps every setting without a field, and names those that are not valid YAML', async () => {
  const set = async (block, values = { title: 'B' }) => { const result = await run('markdown-frontmatter', { input: `---\n${block}\n---\nbody`, mode: 'Set frontmatter', ...values }); return { ...result, text: result.text.replace(/date: \d{4}-\d\d-\d\d(?=\n---\nbody$)/, 'date: TODAY') }; };
  const text = async (...args) => (await set(...args)).text;
  assert.equal(await text('title: A\nlayout: post\ndraft: true'), '---\ntitle: B\nlayout: post\ndraft: true\ndate: TODAY\n---\nbody');
  assert.equal(await text('title: A\nlayout: post\ndraft: true', { title: '' }), '---\ntitle: A\nlayout: post\ndraft: true\ndate: TODAY\n---\nbody');
  assert.equal(await text('# mine\ntitle: A # short\ntags:\n  - x\n# n\nn: 0x1F\nv: 1.10\ndate: 2020-01-02', { title: 'B', tags: 'p, q', author: 'Me' }), '---\n# mine\ntitle: B # short\ntags:\n  - p\n  - q\n# n\nn: 0x1F\nv: 1.10\ndate: 2020-01-02\nauthor: Me\n---\nbody');
  assert.equal(await text('{ title: A, draft: true, date: 2020-01-02 }'), '---\n{ title: B, draft: true, date: 2020-01-02 }\n---\nbody');
  assert.equal(await text('title: >\n  folded\n  text\nx: 1'), '---\ntitle: B\nx: 1\ndate: TODAY\n---\nbody');
  assert.equal(await text('title: &t A\nslug: *t'), '---\ntitle: B\nslug: A\ndate: TODAY\n---\nbody');
  // The block may end with three dots instead of dashes, and a setting may stand in the long form with a question mark.
  const other = async (input) => (await run('markdown-frontmatter', { input, mode: 'Set frontmatter', title: 'B' })).text.replace(/date: \d{4}-\d\d-\d\d/, 'date: TODAY');
  assert.equal(await other('---\ntitle: A\ndraft: true\n...\nbody'), '---\ntitle: B\ndraft: true\ndate: TODAY\n---\nbody');
  assert.equal(await text('? title\n: A\ndraft: true'), '---\ntitle: B\ndraft: true\ndate: TODAY\n---\nbody');
  const broken = await set('title: My post: part 2\ndraft: true\nother: a: b\nlayout: x');
  assert.equal(broken.text, '---\ntitle: B\ndraft: true\nlayout: x\ndate: TODAY\n---\nbody');
  assert.equal(broken.note, 'These settings are not valid YAML and were left out: other.');
  assert.match((await run('markdown-frontmatter', { input: 'Hello', mode: 'Set frontmatter', title: 'B', author: 'Me' })).text, /^---\ntitle: B\nauthor: Me\ndate: [\d-]+\n---\nHello$/);
});

// --- Social and utilities ---
test('Link in Bio completes addresses, refuses those that run code, and names every line that is left out', async () => {
  const links = 'Run | javascript:alert(1)\nTab | java\tscript:alert(1)\nData | data:text/html,x\nShop | example.com\nPort | example.com:8080/x\nno separator here\nMail | me@example.com\nCall | +1 (555) 010-0100\nWeb | https://example.org/a?b=1\nNas | 192.168.1.5:8080\nTop | #top\n\nBad | exa mple.com';
  const { text, skipped, note } = await run('link-in-bio-generator', { links });
  assert.deepEqual([...text.matchAll(/<a href="([^"]*)">([^<]*)/g)].map(([, href, label]) => [label, href]), [['Shop', 'https://example.com'], ['Port', 'https://example.com:8080/x'], ['Mail', 'mailto:me@example.com'], ['Call', 'tel:+15550100100'],
    ['Web', 'https://example.org/a?b=1'], ['Nas', 'http://192.168.1.5:8080'], ['Top', '#top']]);
  assert.deepEqual(skipped.map(({ input }) => input.split(':')[0]), ['Line 1', 'Line 2', 'Line 3', 'Line 6', 'Line 13']);
  assert.match(note, /https:\/\/ for Shop.*mailto: for Mail/);
  assert.match(await fails('link-in-bio-generator', { links: 'a | javascript:x' }), /Line 1.*javascript:/);
  // A device in the home network is known by its port. Schemes with a number behind the colon stay.
  for (const [address, href] of [['nas:5000', 'http://nas:5000'], ['Media-Server:8096/web?x=1#/a', 'http://Media-Server:8096/web?x=1#/a'], ['homeassistant.local:8123', 'https://homeassistant.local:8123'], ['tel:112', 'tel:112'], ['sms:12345', 'sms:12345'], ['geo:37,-122', 'geo:37,-122'], ['nas:99999', 'nas:99999']])
    assert.equal(readLink(address).href, href, address);
});
test('Timezone Converter and Relative Time refuse days that do not exist and other text, and name the zone they assume', async () => {
  const utc = async (input) => run('timezone-converter', { input, zone: 'Asia/Tokyo' });
  for (const [input, iso] of [['2026-01-01T12:00:00-06:00', '2026-01-01T18:00:00.000Z'], ['2024-02-29T00:00Z', '2024-02-29T00:00:00.000Z'], ['2026-01-01T24:00Z', '2026-01-02T00:00:00.000Z'], ['Thu, 01 Jan 2026 12:00:00 GMT', '2026-01-01T12:00:00.000Z'],
    ['Jan 31, 2026 5:00 PM EST', '2026-01-31T22:00:00.000Z'], ['1 February 2026 12:00 +0200', '2026-02-01T10:00:00.000Z'], ['Thu Jan 01 2026 12:00:00 GMT-0600 (Central Standard Time)', '2026-01-01T18:00:00.000Z'], ['2026-01-01T12:00:00.123456+05:30', '2026-01-01T06:30:00.123Z']]) {
    const { stats, note } = await utc(input);
    assert.deepEqual([stats.UTC, note, new Date(input).toISOString()], [iso, undefined, iso], input);
  }
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  for (const input of ['2026-01-01 12:00', '2026-01-01T12:00:00', 'Jan 1, 2026 12:00', '2026/01/01 12:00', '2026-01-01']) {
    const { stats, note } = await utc(input);
    assert.equal(stats.UTC, new Date(input).toISOString(), input);
    assert.ok(note.includes(input.length > 10 ? `time zone of this device, ${zone}` : '00:00 UTC'), note);
  }
  for (const id of ['timezone-converter', 'relative-time']) {
    const field = id === 'relative-time' ? 'date' : 'input', message = (value) => fails(id, { [field]: value });
    assert.equal(await message('2026-02-30T10:00Z'), '2026-02-30 is not in the calendar: that month has 28 days.');
    assert.match(await message('31 Apr 2026 10:00Z'), /31 Apr 2026 is not in the calendar/);
    for (const value of ['5', 'hello 2026', '2026', '2026-13-01T00:00Z', '2026-01-01T25:00Z', '2026-01-01T12:00+25:00', '']) assert.match(await message(value), /is not|Enter a date/, value);
  }
});

// --- JSON to XML ---
test('JSON to XML takes no longer for 100,000 objects than the plain way of writing them', async () => {
  const input = JSON.stringify(Array.from({ length: 100000 }, (_, i) => ({ id: i, name: 'n' + i, tags: ['a', 'b'] })));
  // As version 1.1.0 did it, without checks of names, numbers and characters.
  const escaped = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const write = (key, value, depth) => {
    const pad = '  '.repeat(depth);
    if (Array.isArray(value)) return value.map((item) => write(key, item, depth)).join('\n');
    if (typeof value !== 'object') return `${pad}<${key}>${escaped(value)}</${key}>`;
    return `${pad}<${key}>\n${Object.entries(value).map(([name, item]) => write(name, item, depth + 1)).join('\n')}\n${pad}</${key}>`;
  };
  const plain = () => `<?xml version="1.0" encoding="UTF-8"?>\n<root>\n${write('item', JSON.parse(input), 1)}\n</root>\n`;
  let text = '';
  const now = await least(3, async () => { ({ text } = await run('json-to-xml', { input })); }), before = await least(3, plain);
  assert.equal(text, plain());
  assert.ok(now < before * 1.5, `${now.toFixed(2)} s instead of ${before.toFixed(2)} s`);
});
