// Developer tools: look-alike characters, requests from an OpenAPI document, lookup tables, the Tailwind sorter and git commands.
// Also commits, typed dates, request headers, curl commands, password hashes, HAR files, data URLs, moved patches, expressions with flags and SSH addresses.
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addressHasLogin, textHasLogin } from '../../src/shared/logins.js';
import { looksLike } from '../../src/shared/look-alikes.js';
import { readTimestamp } from '../../src/shared/timestamps.js';
import { tools as developer } from '../../src/tools/developer.js';
import { tools as playgrounds } from '../../src/tools/playgrounds.js';
import { processorTime } from './processor-time.mjs';

const run = async (id, values = {}, tools = developer) => {
  const result = await tools[id].run({ ...Object.fromEntries(tools[id].fields.map((field) => [field.id, field.type === 'files' ? [] : field.value])), ...values }, {});
  return typeof result === 'string' ? { text: result } : result;
};
const has = (program) => spawnSync(program, ['--version'], { timeout: 20000 }).status === 0;

test('Unicode Spoof Checker leaves digits, accents and Japanese alone and names words of mixed scripts', async () => {
  for (const input of ['mp3 café web3 naïve 3com', '2024年 日本語テスト Webサイト カタカナー 한국어2', 'e\u0301te\u0301 10 µm x² 1º', 'Привет, мир 5', '你好：世界（一）', 'Ελλάδα', 'ถนน 12'])
    assert.equal((await run('confusables-checker', { input })).stats['Mixed-script words'], 0, input);
  const { text, stats } = await run('confusables-checker', { input: 'p\u0430ypal g\u03bfogle citro\u0451n web3' });
  assert.equal(stats['Mixed-script words'], 3);
  assert.match(text, /- p\u0430ypal \(Latin, Cyrillic\)\n- g\u03bfogle \(Latin, Greek\)\n- citro\u0451n \(Latin, Cyrillic\)\n/);
  assert.match(text, /\npaypal google citroën web3$/);
});
test('Unicode Spoof Checker finds full-width letters, the letters of a fake apple.com and hidden characters', async () => {
  const wide = await run('confusables-checker', { input: 'ｇｏｏｇｌｅ.com pay\u200bpal.com a\u202eb' });
  assert.deepEqual(wide.stats, { 'Confusable characters': 6, 'Invisible characters': 2, 'Mixed-script words': 0 });
  assert.deepEqual(wide.table.rows.slice(5), [[5, 'ｅ', 'U+FF45', 'Latin', 'Looks like "e"'], [14, '(invisible)', 'U+200B', '—', 'Invisible: Zero width space'], [24, '(invisible)', 'U+202E', '—', 'Invisible: RLO bidi control (Trojan Source)']]);
  assert.match(wide.text, /\ngoogle\.com paypal\.com ab$/);
  // Joined emoji, a flag spelled with tags and a Persian word need their invisible characters.
  assert.equal((await run('confusables-checker', { input: '👨‍👩‍👧 ❤️ \u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f} می\u200cخواهم' })).stats['Invisible characters'], 0);
  const apple = await run('confusables-checker', { input: '\u0430\u0440\u0440\u04cf\u0435.com' });
  assert.equal(apple.table.rows.length, 5);
  assert.match(apple.text, /\napple\.com$/);
  assert.match((await run('confusables-checker', { input: 'a.example\u2044b\u2024c' })).text, /\na\.example\/b\.c$/);
});
test('Unicode Spoof Checker lists what an address turns into plain letters: circled letters, ligatures and the Kelvin sign', async () => {
  const list = async (input) => { const { stats, table, text } = await run('confusables-checker', { input }); return [stats['Confusable characters'], (table?.rows ?? []).map(([at, , , , risk]) => at + /"(.+)"/.exec(risk)[1]).join(' '), text.split('\n').at(-1)]; };
  for (const [host, count, places] of [['ⓟⓐⓨpal.com', 3, '0p 1a 2y'], ['ﬁnance.com', 1, '0fi'], ['faceboo\u212a.com', 1, '7K'], ['ⓧ.com', 1, '0x'], ['pay.ⓧ', 1, '4x'], ['🄿ay🄿al.com', 2, '0P 3P'], ['oﬃce.com', 1, '1ffi'], ['ⅳ.com', 1, '0iv']]) {
    const [found, rows, plain] = await list(host);
    assert.deepEqual([found, rows], [count, places], host);
    assert.equal(plain.toLowerCase(), new URL('https://' + host).hostname, host);
  }
  for (const input of ['Take Ⓜ️ to town Ⓟ.', 'Ⓐ案とⒷ案', 'Ⓐ: one', 'x² ™ № ① 10 ㎏ ℡ ª 1ᵉʳ']) assert.equal((await list(input))[0], 0, input);
});
test('look-alikes are those of the confusables list of Unicode 17', () => {
  // Read with uspoof_getSkeletonUTF8() of ICU 78.
  const list = { '\u057d': 'u', '\u04cf': 'l', '\u0406': 'I', '\u0501': 'd', '\u051b': 'q', '\u051d': 'w', '\u0131': 'i', '\u0261': 'g', '\u13aa': 'A', '\u2c9f': 'o', '\ua4d0': 'B', '\u0585': 'o', '\u0581': 'g', '\u03f2': 'c', '\u0417': '3', '\u{1d429}': 'p', '\u{1d6a8}': 'A', '\uff30': 'P', '\u216c': 'L', '\u212a': 'K', '\ufb01': 'fi', '\ufb04': 'ffl', '\u0133': 'ij', '\u01c8': 'Lj' };
  for (const [char, like] of Object.entries(list)) assert.equal(looksLike(char), like, char);
  for (const char of 'aé中か한אไ²①ªºµ5-’') assert.equal(looksLike(char), char, char);
});

const spec = {
  openapi: '3.0.3',
  paths: {
    '/pets/{petId}': {
      parameters: [{ name: 'petId', in: 'path', required: true }],
      get: { parameters: [{ $ref: '#/components/parameters/Limit' }, { name: 'filter[a&b]', in: 'query', required: true }, { name: 'page', in: 'query' }, { name: 'X-K', in: 'header', required: true }, { name: 'X-Optional', in: 'header' }, { name: 'sid', in: 'cookie', required: true }] },
      put: { parameters: [{ name: 'Content-Type', in: 'header', required: true }], requestBody: { content: { 'application/json': { example: { a: "it's", big: 1 } } } } },
      post: { requestBody: { content: { 'application/json': { examples: { one: { $ref: '#/components/examples/One' } }, schema: { type: 'string' } } } } },
      patch: { requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Pet' } } } } },
    },
    '/files/{name}.xml': { put: { requestBody: { content: { 'application/xml': { example: '<a>1</a>' } } } } },
  },
  components: {
    parameters: { Limit: { name: 'limit', in: 'query', required: true, schema: { type: 'integer', default: 10 } } },
    examples: { One: { value: ['x', 2] } },
    schemas: {
      Base: { type: 'object', properties: { id: { type: 'integer', readOnly: true }, name: { type: 'string', example: 'Rex' } } },
      Pet: { allOf: [{ $ref: '#/components/schemas/Base' }, { type: 'object', properties: { tags: { type: 'array', items: { type: 'string' } }, kind: { enum: ['dog', 'cat'] }, parent: { $ref: '#/components/schemas/Pet' }, good: { type: ['boolean', 'null'] } } }] },
    },
  },
};
test('OpenAPI Explorer writes curl commands with the required parameters and the example of the document', { skip: !has('curl') }, async (t) => {
  const seen = [];
  const server = createServer((request, response) => { let body = ''; request.on('data', (part) => { body += part; }).on('end', () => { seen.push({ line: `${request.method} ${request.url}`, headers: request.headers, body }); response.end(); }); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const { text } = await run('openapi-explorer', { input: JSON.stringify({ ...spec, servers: [{ url: `http://127.0.0.1:${server.address().port}/v1` }] }), mode: 'cURL snippets' }, playgrounds);
  const problem = await new Promise((done) => execFile('sh', ['-c', text.replaceAll('curl ', 'curl -sS --max-time 20 ')], { timeout: 60000 }, (error, out, problems) => done(problems)));
  assert.equal(problem, '');
  const [get, post, put, patch, xml] = ['GET', 'POST', 'PUT', 'PATCH', 'PUT /v1/files'].map((start) => seen.find(({ line }) => line.startsWith(start)));
  assert.equal(get.line, 'GET /v1/pets/<petId>?limit=<limit>&filter%5Ba%26b%5D=<filter[a%26b]>');
  assert.deepEqual([get.headers['x-k'], get.headers['x-optional'], get.headers.cookie], ['<X-K>', undefined, 'sid=<sid>']);
  assert.deepEqual([put.headers['content-type'], JSON.parse(put.body)], ['application/json', { a: "it's", big: 1 }]);
  assert.deepEqual(JSON.parse(post.body), ['x', 2]);
  assert.deepEqual(JSON.parse(patch.body), { name: 'Rex', tags: ['<tags>'], kind: 'dog', good: true });
  assert.equal(xml.body, '<a>1</a>');
  // Swagger 2 has the body among the parameters.
  const swagger = { swagger: '2.0', host: 'h', paths: { '/x': { post: { parameters: [{ in: 'body', name: 'b', schema: { example: '{"a": 12345678901234567890}' } }, { in: 'header', name: 'Authorization', required: true }] } } } };
  assert.match((await run('openapi-explorer', { input: JSON.stringify(swagger), mode: 'cURL snippets' }, playgrounds)).text, /-H 'Authorization: <Authorization>'[^]*-d '\{"a":12345678901234567890\}'/);
});
test('OpenAPI Explorer writes path variables, parameters and examples into a Postman collection', async () => {
  const { item } = JSON.parse((await run('openapi-explorer', { input: JSON.stringify({ ...spec, servers: [{ url: 'http://h:81/v1' }] }), mode: 'Postman collection' }, playgrounds)).text);
  const [get, post, put, , xml] = item.map(({ request }) => request);
  assert.deepEqual(get, {
    method: 'GET', header: [{ key: 'X-K', value: '<X-K>' }, { key: 'X-Optional', value: '<X-Optional>', disabled: true }, { key: 'Cookie', value: 'sid=<sid>' }],
    url: {
      raw: 'http://h:81/v1/pets/:petId?limit=<limit>&filter%5Ba%26b%5D=<filter%5Ba%26b%5D>', protocol: 'http', host: ['h'], port: '81', path: ['v1', 'pets', ':petId'],
      query: [{ key: 'limit', value: '<limit>' }, { key: 'filter[a&b]', value: '<filter[a&b]>' }, { key: 'page', value: '<page>', disabled: true }], variable: [{ key: 'petId', value: '<petId>' }],
    },
  });
  assert.deepEqual([JSON.parse(post.body.raw), JSON.parse(put.body.raw), put.header], [['x', 2], { a: "it's", big: 1 }, [{ key: 'Content-Type', value: 'application/json' }]]);
  assert.deepEqual([xml.url.raw, xml.url.variable, xml.body.raw], ['http://h:81/v1/files/{{name}}.xml', undefined, '<a>1</a>']);
});

test('OpenAPI Explorer keeps the order of the keys and long numbers of a JSON document', async () => {
  const example = '{"default":1,"404":2,"200":12345678901234567890}', input = `{"openapi":"3.0.0","paths":{"/a":{"post":{"requestBody":{"content":{"application/json":{"example":${example}}}}}}}}`;
  assert.ok((await run('openapi-explorer', { input, mode: 'cURL snippets' }, playgrounds)).text.includes(`-d '${example}'`));
});

test('JSON to YAML names a key that an object has twice', async () => {
  const convert = (input) => run('yaml-json', { input, mode: 'JSON to YAML' });
  const { text, note } = await convert('{"a":1,"b":{"c":1,"c":3},"a":2}');
  assert.equal(text, 'a: 2\nb:\n  c: 3\n');
  assert.match(note, /more than once in the same object: b\.c, a\. Only the last value of each was kept\.$/);
  assert.deepEqual(await convert('{"a":1,"b":{"a":2}}'), { text: 'a: 1\nb:\n  a: 2\n' });
});

test('MIME Type Lookup compares an extension or a file name only with the extensions', async () => {
  const find = async (query) => { const { table, text, note } = await run('mime-lookup', { query }); return table ? [table.rows.map(([name]) => name).join(' '), note] : text; };
  for (const query of ['main.go', '.go', '*.go', '.x-tar']) assert.equal(await find(query), `Nothing in this list fits “${query}”. Try a shorter or another word.`);
  for (const [query, names] of Object.entries({ '*.png': 'png', 'a.tar.gz': 'gz', '.HTM': 'htm html', 'vnd.rar': 'rar', 'oasis.opendocument.text': 'odt', google: 'kml kmz' })) assert.deepEqual(await find(query), [names, undefined], query);
  assert.deepEqual(await find('main.rs'), ['rss', 'The extension .rs is not in this list. These begin with it.']);
  assert.deepEqual((await find('.c'))[0].split(' ').filter((name) => !name.startsWith('c')), []);
});

test('the lookup tables know common entries, take an extension with its dot and say when nothing fits', async () => {
  const first = async (id, query) => (await run(id, { query })).table?.rows[0];
  // Values of /etc/mime.types and Python's mimetypes, and of IANA.
  for (const [query, type] of Object.entries({
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', md: 'text/markdown', yaml: 'application/yaml', mjs: 'text/javascript',
    woff: 'font/woff', flac: 'audio/flac', epub: 'application/epub+zip', ico: 'image/vnd.microsoft.icon', '.html': 'text/html', '.JSON': 'application/json', '*.png': 'image/png', 'Report v1.2.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'vnd.ms-excel': 'application/vnd.ms-excel',
  })) assert.equal((await first('mime-lookup', query))?.[1], type, query);
  assert.equal((await first('http-headers-reference', 'content-security-policy'))[0], 'Content-Security-Policy');
  for (const word of ['git merge', 'git rebase', 'git clone', 'git checkout', 'git checkout -b']) assert.ok((await first('git-commands', word))[0].startsWith(word));
  for (const id of ['mime-lookup', 'http-headers-reference', 'git-commands', 'http-status']) {
    const { table, text } = await run(id, { query: 'no such thing' });
    assert.deepEqual([table, text], [undefined, 'Nothing in this list fits “no such thing”. Try a shorter or another word.'], id);
    const { rows } = (await run(id, { query: '' })).table;
    assert.equal(new Set(rows.map(([name]) => name)).size, rows.length, id);
    for (const row of rows) assert.ok(row.length === 2 && row.every((cell) => cell && cell === cell.trim() && !/[|\n]/.test(cell)), row.join());
  }
});
test('every command of the Git Command Reference is one of git', { skip: !has('git') }, async () => {
  const { rows } = (await run('git-commands', { query: '' })).table;
  for (const name of new Set(rows.map(([line]) => line.split(' ')[1]))) assert.doesNotMatch(spawnSync('git', [name, '-h'], { encoding: 'utf8', timeout: 20000 }).stderr, /not a git command/, name);
});

test('Tailwind Class Sorter gives the order of Tailwind’s own sorter', async () => {
  // Lists as that sorter leaves them: from Tailwind's announcement of its Prettier plugin and from shadcn/ui.
  for (const sorted of [
    'bg-sky-700 px-4 py-2 text-white hover:bg-sky-800 sm:px-8 sm:py-3', 'ml-4 flex h-24 border-2 border-gray-300 p-3 text-gray-700 shadow-md', 'scale-125 opacity-50 hover:scale-150 hover:opacity-75',
    'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4', 'select2-dropdown p-3 shadow-xl',
    // A class for every axis or edge stands before those for one of them, and markers stand first.
    'scale-50 scale-x-75', 'translate-1/2 translate-x-1/2', 'translate-1/2 translate-y-2', 'rotate-45 rotate-x-45', 'mask-x-from-50% mask-l-from-10%', 'group flex p-2', 'peer/item flex p-2', 'drop-shadow-xl drop-shadow-cyan-500/50',
    'flex p-2 backface-hidden perspective-near perspective-origin-top transform-3d', 'flex p-2 [--card-1:2px]',
    "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-all outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
    'h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:bg-input/30',
  ]) {
    const words = sorted.split(' ');
    for (const input of [[...words].reverse(), words.filter((_, i) => i % 2).concat(words.filter((_, i) => i % 2 === 0))]) assert.equal((await run('tailwind-sorter', { input: input.join(' ') })).text, sorted);
  }
  const { text, table, note } = await run('tailwind-sorter', { input: 'flex hidden p-2 hover:p-1 custom mt-4 btn' });
  assert.equal(text, 'custom btn mt-4 flex hidden p-2 hover:p-1');
  assert.deepEqual(table.rows, [['display', 'flex, hidden']]);
  assert.match(note, /come first: custom, btn\.$/);
  assert.match((await run('tailwind-sorter', { input: 'group peer group/item flex btn backface-hidden perspective-near perspective-origin-top transform-3d [--card-1:2px] [--Card_b:x]' })).note, /come first: btn\.$/);
});
test('Tailwind Class Sorter names classes that set the same property, and no others', async () => {
  const conflicts = async (input) => (await run('tailwind-sorter', { input })).table?.rows ?? [];
  for (const [input, family] of Object.entries({ 'static absolute': 'position', 'text-white text-lg text-black': 'color', 'border border-2': 'border-width', 'translate-x-2 -translate-x-4': 'translate-x', 'blur-sm blur-lg': 'blur', 'lining-nums oldstyle-nums': 'numeric-figure', 'md:flex md:grid': 'display',
    'scale-50 scale-none': 'scale', 'translate-1/2 translate-2': 'translate', 'mask-center mask-top': 'mask-position', 'mask-none mask-[url(/a.png)]': 'mask-image', 'mask-t-from-50% mask-t-from-20%': 'mask-top-from-position', 'mask-linear-45 -mask-linear-30': 'mask-linear-position',
    'drop-shadow-md drop-shadow-lg': 'drop-shadow', 'drop-shadow-red-500 drop-shadow-black/50': 'drop-shadow-color', 'text-shadow-sm text-shadow-lg/20': 'text-shadow', 'shadow-md/20 shadow-lg': 'box-shadow', 'contain-size contain-inline-size': 'contain-size', 'contain-none contain-strict': 'contain', '[--a-1:2px] [--a-1:3px]': '--a-1' }))
    assert.deepEqual((await conflicts(input)).map(([name]) => name), [family], input);
  for (const input of ['flex md:hidden', 'text-white text-lg text-center', 'border border-red-500 border-dashed border-t-2', 'translate-x-2 translate-y-2 rotate-45', 'blur-sm brightness-50', 'lining-nums tabular-nums', 'shadow ring-2 ring-blue-500', 'bg-red-500 bg-opacity-50 bg-cover bg-center', 'outline outline-2', 'p-2 !p-4', 'constructor toString',
    'mask-[url(/a.png)] mask-no-repeat mask-center mask-cover', 'mask-t-from-50% mask-b-from-50%', 'mask-t-from-50% mask-t-to-80% mask-t-from-black', 'mask-linear-45 mask-radial-from-20% mask-circle mask-radial-at-top mask-add mask-alpha', 'drop-shadow-md drop-shadow-red-500', 'text-shadow-sm text-shadow-red-500',
    'text-shadow-[0_1px_2px_#000] text-shadow-[#fff]', 'shadow-(--a) shadow-(color:--b)', 'contain-size contain-layout', 'scale-50 scale-x-75', 'perspective-near perspective-origin-top transform-3d transform-gpu'])
    assert.deepEqual(await conflicts(input), [], input);
});

test('Git Command Builder refuses names and messages that git refuses', async () => {
  for (const branch of ['my new feature', '"my new feature"']) await assert.rejects(run('git-command-builder', { operation: 'Create branch', branch }), /cannot have spaces\. Write my-new-feature instead/);
  for (const operation of ['Switch branch', 'Worktree add']) await assert.rejects(run('git-command-builder', { operation, branch: 'my feature' }), /Write my-feature instead\.$/);
  assert.match((await run('git-command-builder', { operation: 'Create branch', branch: 'new feature' })).note, /creates the branch new from feature\..* write new-feature\./);
  for (const [operation, branch, name] of [['Switch branch', 'my new feature --quiet', 'my-new-feature'], ['Worktree add', 'my new branch --force', 'my-new-branch'], ['Create branch', '"my feature" main', 'my-feature main'], ['Switch branch', '-c "my feature" main', 'my-feature main'], ['Switch branch', "'my feature'", 'my-feature'], ['Switch branch', '-c my new feature', 'my-new-feature']])
    await assert.rejects(run('git-command-builder', { operation, branch }), (error) => error.message.startsWith(`A branch name cannot have spaces. Write ${name} instead.`), branch);
  await assert.rejects(run('git-command-builder', { operation: 'Create branch', branch: 'a b c~1' }), /cannot have spaces\. Only a starting point/);
  for (const branch of ['hot2 HEAD~0', 'hot2 v1^', 'hot2 @{-1}']) assert.equal((await run('git-command-builder', { operation: 'Create branch', branch })).note, undefined, branch);
  for (const message of ['', ' \n']) await assert.rejects(run('git-command-builder', { operation: 'Commit', message }), /Enter a commit message/);
  assert.equal((await run('git-command-builder', { operation: 'Stash push', message: '' })).text, 'git stash push');
});
test('git runs the branch commands of the builder', { skip: !has('git') }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'lk-git-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const sh = (command) => { const { status, stderr } = spawnSync('sh', ['-c', command], { cwd: folder, encoding: 'utf8', timeout: 30000, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.test', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.test' } }); assert.equal(status, 0, command + '\n' + stderr); };
  sh('git init -q -b main . && git commit -q --allow-empty -m one && git branch dev/x');
  for (const [operation, branch] of [['Create branch', 'a dev/x'], ['Create branch', 'b --no-track main'], ['Switch branch', 'a'], ['Switch branch', '-'], ['Switch branch', '-c c main'], ['Switch branch', '--detach main'], ['Switch branch', '--conflict diff3 main'], ['Switch branch', '-qc e main'], ['Create branch', 'f --conflict merge main'], ['Worktree add', '-b d main'], ['Worktree add', '--lock --reason moving dev/x']]) sh((await run('git-command-builder', { operation, branch, path: './tree-' + branch.length })).text);
  // The note offers the joined words exactly when git takes them as a name.
  for (const word of ['HEAD', '@', 'x.lock', 'x.lock.y', '.x', 'x.', 'a..b', 'a@{b', '@{1}', 'a:b', 'a?', 'a*', '[a', 'a\\b', 'a~1', 'a^', 'ä', '{x}', '%', '#1']) {
    const valid = spawnSync('git', ['check-ref-format', '--branch', 'n-' + word], { cwd: folder, timeout: 20000 }).status === 0;
    assert.equal(Boolean((await run('git-command-builder', { operation: 'Create branch', branch: 'n ' + word })).note), valid, word);
  }
});

test('Conventional Commit Builder asks for a summary of one line and a scope without parentheses', async () => {
  for (const subject of ['', ' \t']) await assert.rejects(run('conventional-commit', { subject }), /Enter a summary/);
  await assert.rejects(run('conventional-commit', { subject: 'line1\nline2' }), /The summary is one line/);
  for (const scope of ['a b)', '(a', 'a\nb']) await assert.rejects(run('conventional-commit', { scope, subject: 'x' }), /without parentheses/);
  assert.equal((await run('conventional-commit', { scope: ' ', subject: ' add x\n' })).text, 'feat: add x');
  assert.equal((await run('conventional-commit', { type: 'fix', scope: ' api ', subject: 'stop it', body: 'why\nso\n', breaking: true })).text, 'fix(api)!: stop it\n\nwhy\nso');
});
test('request generators name a header line that has no colon or no name', async () => {
  for (const id of ['curl-generator', 'fetch-generator', 'axios-generator', 'httpie-generator']) {
    await assert.rejects(run(id, { url: 'https://x.com', headers: 'X-A: 1\n\nX-Bad header' }), /Enter headers as one Name: value pair per line\. Line 3 has no colon\./, id);
    await assert.rejects(run(id, { url: 'https://x.com', headers: ' : 1' }), /Line 1 has no name before the colon\./, id);
    assert.match((await run(id, { url: 'https://x.com', headers: '\n X-A : a:b \n\n' })).text, /X-A(?:": "|: ?)a:b/, id);
  }
  // Headers that curl takes from an option were never typed as lines.
  assert.match((await run('curl-converter', { input: "curl http://x/ -H 'X-A: 1' -H 'X-E;'", target: 'Fetch' })).text, /"X-A": "1",\s+"X-E": ""/);
});
test('cURL Converter makes a header of every line in a value, as curl does', { skip: !has('curl') }, async (t) => {
  // curl sends a line break without \r as it is, which Node's server takes only with this option.
  const seen = [], server = createServer({ insecureHTTPParser: true }, ({ headers }, response) => { seen.push(headers); response.end(); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}/`;
  for (const [option, value] of [['-H', 'X-A: b\nX-D: e'], ['-H', 'X-A: b\r\nX-D: e'], ['-H', 'X-A:\r\nX-D: e'], ['-A', 'q\r\nX-D: e'], ['-e', 'q\r\nX-D: e'], ['-b', 'a=1\r\nX-D: e']]) {
    const input = `curl ${url} ${option} $'${value.replaceAll('\r', '\\r').replaceAll('\n', '\\n')}'`, name = { '-H': 'x-a', '-A': 'user-agent', '-e': 'referer', '-b': 'cookie' }[option];
    await new Promise((done, fail) => execFile('curl', ['-s', url, option, value], { timeout: 20000 }, (error) => error ? fail(error) : done()));
    const { text } = await run('curl-converter', { input, target: 'Fetch' });
    await fetch(url, JSON.parse(/, (\{[^]*\})\);\n/.exec(text)[1]));
    const [real, made] = seen.splice(0).map((headers) => [headers[name], headers['x-d']]);
    assert.deepEqual(made, real, input);
    assert.equal((await run('curl-converter', { input, target: 'HTTPie' })).text.endsWith(" 'X-D:e'"), real[1] === 'e', input);
  }
  const { text, note } = await run('curl-converter', { input: "curl http://h/ -H $'X-A: b\\n more\\nloose'", target: 'HTTPie' });
  assert.equal(text, "http GET 'http://h/' 'X-A:b more'");
  assert.match(note, /Left out, because it is no header with a name and a value: loose\.$/);
});

test('Hash Identifier knows the password formats of Linux, web servers and MySQL', async () => {
  const rows = async (input) => (await run('hash-identifier', { input })).table.rows.map(([, name, , note]) => [name, note.split('.')[0]]);
  const hashes = [
    // openssl passwd -6, -5, -1 and -apr1
    ['$6$saltsalt$8RWsOfwR6M6PpnoeQiEiWzNTPo1f0HjVYjDnLZhGx16aBFRkeqiHAzfXP/LgrOWMBMXqiU2pLrXsSOHNUyUm91', 'SHA-512 crypt'], ['$5$saltsalt$hcyDOxdIg0p3xyqtpHh/v8Ph.am06tQaovp1KpEklb7', 'SHA-256 crypt'],
    ['$1$salt$9GHNWvCB1UrDZjPi7uags0', 'MD5 crypt'], ['$apr1$salt$X4t4GieilutI/LKL4ggXg1', 'Apache MD5 crypt (apr1)'],
    // crypt() of libxcrypt
    ['$6$rounds=5000$ab$jnZj29NS/hK2GaouP6AGMIBwD6owZFRejcn9QRdlwSjZaVr.fR9dH2TXrKL/PaacUXwtGfI.4O9zxvy2k6fbE1', 'SHA-512 crypt'], ['$y$j9T$F5Jx5fExrKuPp53xLKQ..1$6foLM1JhGupouWKMU70wxK61Kw9ZnecbACjJwRadqM2', 'yescrypt'],
    ['$gy$j9T$F5Jx5fExrKuPp53xLKQ..1$swDwqc9roxMj9t43.TdN6v6uEgFlLv6oDhMVx4g6bhA', 'GOST-yescrypt'], ['$7$CU..../....2Q9obwLhin8qvQl6sisAO/$.bP7HtD2HP.OKbRurZTdgkP/04.gFdcR2KR0sT1oqh9', 'scrypt'],
  ];
  for (const [hash, name] of hashes) {
    const [[found, note], [, short], [, long], [, bad]] = await rows([hash, hash.slice(0, -1), hash + 'x', hash.slice(0, -1) + '!'].join('\n'));
    assert.equal(found, name, hash);
    assert.match(note, /^Password hashing/, hash);
    assert.deepEqual([short, long, bad], ['Incomplete', 'Too long', 'Not valid'], hash);
  }
  // PASSWORD('password') of MySQL
  assert.deepEqual(await rows('*2470C0C06DEE42FD1618BB99005ADCA2EC9D1E19\n$1$abc$x\n$6$\n$z$a\n*2470'), [['MySQL password (mysql_native_password)', 'SHA-1 applied twice, without a salt'], ['MD5 crypt', 'Incomplete'], ['SHA-512 crypt', 'Incomplete'], ...Array(2).fill(['Unrecognized', 'Length and charset match no well-known format'])]);
});
test('HAR Viewer shows the query of an address and searches in it', async () => {
  const har = (...urls) => JSON.stringify({ log: { entries: urls.map((url) => ({ request: { method: 'GET', url }, response: { status: 200 } })) } });
  const list = async (values) => { const { table, secret } = await run('har-viewer', values); return [table.rows.map((row) => row[1]), Boolean(secret)]; };
  const pages = har('https://a.b/list?page=1', 'https://a.b/list?page=2#x');
  assert.deepEqual(await list({ input: pages }), [['https://a.b/list?page=1', 'https://a.b/list?page=2#x'], false]);
  assert.deepEqual(await list({ input: pages, filter: ' PAGE=2' }), [['https://a.b/list?page=2#x'], false]);
  const long = 'https://a.b/?q=' + 'x'.repeat(600) + '&end=1';
  assert.deepEqual(await list({ input: har(long), filter: 'end=1' }), [[long.slice(0, 500) + '… (121 more characters)'], false]);
  // A result with a key in an address is not kept, also when the key stands in the part that is cut off.
  assert.deepEqual(await list({ input: har(long + '&api_key=s3cr3tk3y1') }), [[long.slice(0, 500) + '… (140 more characters)'], true]);
  assert.deepEqual(await list({ input: har('https://ada:pw1@a.b/x?y=1', 'data:image/png;base64,AAAA', 'Köln', '') }), [['https://a.b/x?y=1', 'data:image/png;base64,AAAA', 'Köln', ''], false]);
});
test('HAR Viewer shows blob: and data: addresses as they are, and no address with its password', async () => {
  const urls = ['blob:https://a.b/5a-6', 'data:text/plain,a', 'https://a.b:8443/x?q=1#h', 'wss://a.b/s', 'https://ada:pw@a.b/x?q=1', 'ftp://ada:pw@a.b/x'];
  const { table } = await run('har-viewer', { input: JSON.stringify({ log: { entries: urls.map((url) => ({ request: { url } })) } }) });
  assert.deepEqual(table.rows.map((row) => row[1]), [...urls.slice(0, 4), 'https://a.b/x?q=1', 'ftp://a.b/x']);
});
test('Base64 Encoder writes a data URL without a made-up type for a file of an unknown kind', async () => {
  const url = async (values) => (await run('base64', { format: 'Data URL', ...values })).text;
  assert.equal(await url({ files: [new File([Uint8Array.of(0, 255, 254, 1)], 'x.dat7')] }), 'data:application/octet-stream;base64,AP/+AQ==');
  assert.equal(await url({ files: [new File(['a'], 'a.css', { type: 'text/css' })] }), 'data:text/css;base64,YQ==');
  assert.equal(await url({ input: 'a' }), 'data:text/plain;charset=utf-8;base64,YQ==');
});
test('the timestamp tools read the dates of programs and of other countries', async () => {
  const at = { '2026-01-05T08:00:00.000Z': ['2026-01-05 10:00:00 +0200', '2026-01-05 10:00:00+02', 'Mon Jan  5 10:00:00 2026 +0200', 'Mon, 05 Jan 2026 10:00:00 +0200', '2026-01-05T10:00:00+02:00[Europe/Kyiv]', '20260105T100000+0200', '5. Januar 2026 um 10:00 +02:00', 'Mon Jan 05 2026 09:00:00 GMT+0100 (Central European Standard Time)', 'Monday, January 5, 2026 at 3:00:00 AM EST'],
    '2026-01-05T10:00:00.000Z': ['2026-01-05 10:00:00 UTC', '05/Jan/2026:10:00:00 +0000', '[05/Jan/2026:10:00:00 +0000]', '20260105T100000Z', 'Mon Jan  5 10:00:00 UTC 2026', '+002026-01-05T10:00:00Z'],
    '2026-01-05T00:00:00.000Z': ['2026-01-05', '5 Jan 2026 UTC', '05.01.2026 00:00Z', '2026-01-04T24:00:00Z'], '2026-01-05T10:00:00.123Z': ['2026-01-05 10:00:00,123 +0000', '2026-01-05T10:00:00.123456Z'], '2026-01-01T00:00:00.000Z': ['2026-01'] };
  for (const [iso, values] of Object.entries(at)) for (const value of values) for (const id of ['timestamp-converter', 'unix-timestamp', 'iso-8601-formatter']) assert.deepEqual([(await run(id, { value })).stats['ISO 8601'], (await run(id, { value })).note], [iso, undefined], value);
  // Without a zone it is the time of this computer.
  for (const [value, ...local] of [['5.12.2026', 2026, 11, 5], ['5.12.26', 2026, 11, 5], ['12.31.2026', 2026, 11, 31], ['24.12.2026 18:00', 2026, 11, 24, 18], ['13/5/2026', 2026, 4, 13], ['Jan 5 2026 10:00PM', 2026, 0, 5, 22], ['2026-01-05 10:00:00,123', 2026, 0, 5, 10, 0, 0, 123], ['2026:01:05 10:00:00', 2026, 0, 5, 10]])
    assert.deepEqual([(await run('timestamp-converter', { value })).stats['Unix milliseconds'], (await run('timestamp-converter', { value })).note], [+new Date(...local), undefined], value);
  const { stats, note } = await run('timestamp-converter', { value: '1/5/2026' });
  assert.deepEqual([stats['Unix milliseconds'], note], [+new Date(2026, 0, 5), 'Read as 5 January 2026, with the month first. For 1 May 2026, write 2026-05-01.']);
  assert.match((await run('timestamp-converter', { value: 'Feb 28' })).note, /no year, so 2001 was taken/);
  assert.equal((await run('timestamp-converter', { value: '2026' })).stats['Unix seconds'], 2026);
  for (const value of ['tomorrow', '12:30', '2026-13-05', '2026-01-05 25:00', '2026-01-05 10:60', '2026-01-05T10:00:00[Europe/Berlin]', '1 2 3', '.', 'x'.repeat(1e5)]) await assert.rejects(run('timestamp-converter', { value }), /^Error: Enter a valid date or timestamp\.$/, value.slice(0, 40));
  await assert.rejects(run('timestamp-converter', { value: '2026-01-05 10:00 CET' }), /hours of the time zone CET are not known here/);
  for (const value of ['30.02.2026', '30/Feb/2026:10:00:00 +0000', '20260230T100000Z']) await assert.rejects(run('timestamp-converter', { value }), /There is no 30 February 2026\. That month has 28 days\./, value);
});
test('the timestamp tools read what the engine of Chromium reads as it does', () => {
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], two = (n) => String(n).padStart(2, '0'), short = (m) => months[m - 1].slice(0, 3);
  const days = [
    (y, m, d) => `${y}-${two(m)}-${two(d)}`, (y, m, d) => `${y}-${m}-${d}`, (y, m, d) => `${y}/${two(m)}/${d}`, (y, m, d) => `${m}/${d}/${y}`, (y, m, d) => `${two(m)}-${two(d)}-${y}`, (y, m, d) => `${m}/${d}/${two(y % 100)}`, (y, m, d) => `${d} ${months[m - 1]} ${y}`,
    (y, m, d) => `${two(d)}-${short(m)}-${two(y % 100)}`, (y, m, d) => `${short(m)} ${d}, ${y}`, (y, m, d) => `Tue, ${two(d)} ${short(m)} ${y}`, (y, m, d) => `Tuesday, ${months[m - 1]} ${d}, ${y}`, (y, m, d) => `${y} ${short(m)} ${d}`, (y, m, d) => `${short(m)}.${d}.${y}`, (y, m, d) => `${y}${short(m)}${two(d)}`,
    (y, m) => `${y}-${two(m)}`, (y, m) => `${months[m - 1]} ${y}`, (y, m, d) => `${short(m)} ${d}`, (y, m, d) => `${m}/${d}`, (y, m) => `${y}/${m}`,
  ];
  let compared = 0;
  for (const time of ['', 'T10:20', 'T10:20:30.1', ' 9:05', ' 23:59:59', ' 11:05 PM', ' 12:15 am', ', 10:20', ' 24:00']) for (const zone of ['', 'Z', ' UTC', '+02:00', ' +0200', '+0530', '-05:00', ' GMT+0100', ' UTC-3', ' EST', ' PDT']) for (const form of days) for (const [y, m, d] of [[1969, 7, 20], [2026, 2, 28], [2024, 9, 3], [2049, 12, 12]]) {
    const value = form(y, m, d) + time + zone, expected = new Date(value);
    // That engine takes the -05:00 of 7/20/2026-05:00 for the time 5:00.
    if (Number.isNaN(+expected) || !time && zone === '-05:00') continue;
    assert.equal(+readTimestamp(value).date, +expected, value);
    compared++;
  }
  assert.ok(compared > 3000, String(compared));
});
test('GitHub URL Parser reads the SSH address for cloning', async () => {
  for (const url of ['git@github.com:a/b.git', ' git@github.com:a/b\n', 'org-12@GitHub.com:/a/b.git', 'ssh://git@github.com/a/b.git']) {
    const { stats, text } = await run('github-url-parser', { url });
    assert.deepEqual([stats.Owner, stats.Repository, stats.Branch], ['a', 'b', 'HEAD'], url);
    assert.match(text, /^Clone: https:\/\/github\.com\/a\/b\.git\n/);
  }
  await assert.rejects(run('github-url-parser', { url: 'git@github.com:a' }), /Enter a repository URL/);
  await assert.rejects(run('github-url-parser', { url: 'git@example.test:a/b.git' }), /Enter a full address/);
});
test('Regex Explainer reads /…/ with flags as an expression in JavaScript code', async () => {
  const explain = async (input) => { const { table, note } = await run('regex-explainer', { input }); return { rows: table.rows.map(([token, meaning]) => `${token} ${meaning}`), note }; };
  const { rows, note } = await explain(' /a[/]\\/b+/gi\n');
  assert.deepEqual(rows, ['a Literal "a"', '[/] Character class /', '\\/ Literal "/"', 'b Literal "b"', '+ One or more of the previous token', 'Flag g Find every match, not only the first one', 'Flag i Upper and lower case count as the same']);
  assert.match(note, /The slashes around the expression and the flags after it are not part of the pattern\./);
  assert.deepEqual((await explain('/^.$/ms')).rows.slice(0, 3), ['^ Start of string or of any line', '. Any character, also a newline', '$ End of string or of any line']);
  // With the flag, an emoji and \p{L} work as they stand.
  assert.doesNotMatch((await explain('/😀+\\p{L}[😀]/u')).rows.join(), /needs the u or v flag/);
  assert.match((await explain('/\\p{L}/')).rows[0], /needs the u or v flag/);
  assert.match((await explain('/(/g')).note, /does not accept/);
  assert.doesNotMatch((await explain('/(?<a>x)\\k<a>/g')).note, /does not accept/);
  // Paths and other text with slashes stay text.
  const path = await explain('/home/user');
  assert.equal(path.rows.length, 10);
  assert.match(path.note, /The slashes are read as text, because e, r are no flags of JavaScript/);
  for (const input of ['/usr/local/bin', '\\/api\\/', '//g', '/a', 'a/b/g', '/* x */']) assert.doesNotMatch((await explain(input)).note, /slashes/, input);
  assert.deepEqual((await explain('\\/api\\/')).rows.slice(0, 2), ['\\/ Literal "/"', 'a Literal "a"']);
});
test('Regex Explainer says what needs the u or v flag, also inside of brackets', async () => {
  const hint = async (input) => JSON.stringify((await run('regex-explainer', { input })).table.rows).includes('needs the u or v flag');
  for (const part of ['\\u{1F600}', '\\u{61}', '\\p{L}', '[\\p{L}]', '[^a\\P{Lu}]', '[\\u{61}x]', '[\\\\\\p{L}]', '[😀]']) {
    assert.deepEqual([await hint(`/${part}/g`), await hint(part), await hint(`/${part}/gu`), await hint(`/${part}/v`)], [true, true, false, false], part);
  }
  for (const part of ['\\u0061', '\\x61', '[\\u0061]', '[\\\\p{L}]', '[\\\\u{61}]', 'u{61}']) assert.equal(await hint(`/${part}/g`), false, part);
  // What JavaScript makes of them.
  assert.deepEqual([/\u{61}/.test('a'), new RegExp('^\\u{3}$').test('uuu'), new RegExp('[\\p{L}]').test('é'), new RegExp('[\\p{L}]', 'u').test('é')], [false, true, false, true]);
});
test('patch tools find a hunk that has moved, and say where', async () => {
  const patch = '--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n', apply = (input, diff = patch) => run('patch-applier', { input, patch: diff });
  for (const id of ['patch-applier', 'patch-viewer']) {
    const { text, note } = await run(id, { input: 'x\na\nb\n', patch });
    assert.deepEqual([text, note], ['x\na\nc\n', 'Hunk 1 was applied at line 2, 1 line below the one that the patch names.']);
  }
  assert.equal('note' in await apply('a\nb\n'), false);
  assert.deepEqual([(await apply('x\na\nb\nz\n')).text, (await apply('y\n', '@@ -9 +9 @@\n-y\n+z\n')).note], ['x\na\nc\nz\n', 'Hunk 1 was applied at line 1, 8 lines above the one that the patch names.']);
  assert.match((await apply('x\na\nb\na\nb\nz\n')).note, /Its lines stand in 2 places, so check that this is the right one\.$/);
  await assert.rejects(apply('x\na\nd\n'), /^Error: Context mismatch at line 1: expected "a", found "x"\. The lines of hunk 1 stand nowhere else in the text either\.$/);
  await assert.rejects(apply('b\n', '@@ -7,0 +8 @@\n+z\n'), /starts a hunk at line 8, but the text has 1 line\.$/);
});
test('patch tools put a hunk that ends without a line break at the end of such a text', async () => {
  const block = 'if (x) {\n  run();\n}', changed = block.replace('run', 'stop');
  const patch = '--- a\n+++ b\n@@ -1,3 +1,3 @@\n if (x) {\n-  run();\n+  stop();\n }\n\\ No newline at end of file\n', apply = (input, diff = patch) => run('patch-applier', { input, patch: diff });
  for (const start of ['', '// new\n']) {
    const { text, note } = await apply(`${start}${block}\n\n\n\n${block}`);
    assert.equal(text, `${start}${block}\n\n\n\n${changed}`);
    assert.match(note, start ? /applied at line 8, 7 lines below/ : /applied at line 7, 6 lines below/);
  }
  assert.equal((await apply('a\n}\nb\nc\n}', '@@ -2 +2 @@\n-}\n\\ No newline at end of file\n+}\n')).text, 'a\n}\nb\nc\n}\n');
  // Without these lines at the end, and in a text that ends in a line break, the nearest place counts.
  assert.equal((await apply(`${block}\nz`)).text, `${changed}\nz`);
  assert.equal((await apply(`${block}\n`)).text.trimEnd(), changed);
});
test('patch tools put moved hunks where GNU patch puts them', { skip: !has('patch') || !has('diff') }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'lk-patch-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  let seed = 5;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const words = ['a', 'b', 'c', '', '}'], word = () => words[random(words.length)];
  const change = (list, from, to, times) => { const next = [...list]; for (; times; times--) next.splice(from + random(to - from + 1), random(3), ...Array.from({ length: random(3) }, word)); return next; };
  const joined = (list, open) => open ? list.join('\n') : list.map((line) => line + '\n').join(''), write = (name, list, open) => writeFileSync(join(folder, name), joined(list, open));
  let moved = 0;
  for (let n = 0; n < 250; n++) {
    // Every fifth text has no line break at its end, and its last line changes.
    const open = n % 5 === 4, before = Array.from({ length: 12 + random(20) }, word).concat(open ? '}' : []);
    write('a', before, open);
    write('b', open ? change(before, before.length - 3, before.length - 2, 1) : change(before, 4, 12, 1 + random(3)), open);
    // The text has changed at its beginning since the patch was made.
    const text = change(before, 0, 3, 1 + random(2));
    write('f', text, open);
    const patch = spawnSync('diff', ['-U' + (1 + random(3)), 'a', 'b'], { cwd: folder, encoding: 'utf8', timeout: 30000 }).stdout;
    if (!patch) continue;
    const { status, stdout } = spawnSync('patch', ['-F0', '-s', '--no-backup-if-mismatch', '-r', '-', '-o', '-', 'f'], { cwd: folder, input: patch, encoding: 'utf8', timeout: 30000 });
    if (status !== 0) continue;
    const result = await run('patch-applier', { input: joined(text, open), patch });
    assert.equal(result.text, stdout, JSON.stringify({ text, patch }));
    if (result.note) moved++;
  }
  assert.ok(moved > 50, String(moved));
});
test('URL Cleaner and UTM Cleaner remove the click IDs of the common ad services, and say when there was nothing to remove', async () => {
  for (const id of ['url-cleaner', 'utm-cleaner']) {
    assert.deepEqual(await run(id, { url: 'https://x.com/?id=1&gbraid=a&wbraid=b&ttclid=c&twclid=d&yclid=e&gad_source=1&li_fat_id=f&ScCid=g&igsh=h' }), { text: 'https://x.com/?id=1' });
    const same = await run(id, { url: 'https://x.com/?id=1&source=a&campaign=b&clid=c&xgclid=d&_gallery=e' });
    assert.equal(same.text, 'https://x.com/?id=1&source=a&campaign=b&clid=c&xgclid=d&_gallery=e');
    assert.match(same.note, /none of the known tracking parameters/);
  }
  assert.equal((await run('url-cleaner', { url: 'https://u:p@x.com/?gbraid=a' })).secret, true);
});
test('URL Cleaner and UTM Cleaner remove tags behind #, and nothing else there', async () => {
  for (const [url, clean] of [
    ['https://x.com/#utm_source=a&utm_medium=b', 'https://x.com/'], ['https://x.com/a?b=1#utm_source=a&c=%20d', 'https://x.com/a?b=1#c=%20d'], ['https://x.com/?gclid=1&b=2#utm_source=a', 'https://x.com/?b=2'],
    ['https://x.com/#/page?utm_source=a', 'https://x.com/#/page'], ['https://x.com/#!/page?id=1&fbclid=a#top', 'https://x.com/#!/page?id=1#top'], ['https://x.com/#top&utm_source=a', 'https://x.com/#top'],
    ['https://x.com/#a=1&utm_source=b&next=/c?d=2', 'https://x.com/#a=1&next=/c?d=2'], ['https://x.com/#?utm_source=a', 'https://x.com/'],
  ]) for (const id of ['url-cleaner', 'utm-cleaner']) {
    const { text, note } = await run(id, { url });
    assert.deepEqual([text, note], [clean, undefined], id + ' ' + url);
  }
  // A place in the page can be called like a tag, and a part of a text or of a value is no tag.
  for (const url of ['https://x.com/#gclid', 'https://x.com/#/docs?gclid', 'https://x.com/#:~:text=utm_source%3Da', 'https://x.com/#', 'https://x.com/#/a?b=utm_source', 'https://x.com/#next=/c?utm_source=a']) {
    const { text, note } = await run('url-cleaner', { url });
    assert.equal(text, url);
    assert.match(note, /none of the known tracking parameters/);
  }
});
test('EditorConfig Generator writes a whole number or off as the line length', async () => {
  const line = async (maxLine) => /^max_line_length = (.*)$/m.exec((await run('editorconfig-generator', { maxLine })).text)?.[1];
  assert.deepEqual([await line(' 100 '), await line('OFF'), await line(''), await line(undefined)], ['100', 'off', undefined, undefined]);
  for (const maxLine of ['abc', '0', '-5', '80.5', '1e2', '80\nindent_size = 3']) await assert.rejects(line(maxLine), /whole number such as 100, or the word off/, maxLine);
});
test('Snowflake Decoder says that an ID has at most 64 bits', async () => {
  for (const layout of ['Twitter/X', 'Discord', 'Custom epoch']) {
    for (const input of ['99999999999999999999999', '18446744073709551616']) await assert.rejects(run('snowflake-decoder', { input, layout }), /too long.*at most 64 bits/, layout);
    for (const input of ['', '-5', 'abc', '1.5']) await assert.rejects(run('snowflake-decoder', { input, layout }), /Enter a snowflake ID/, input);
    assert.equal(typeof (await run('snowflake-decoder', { input: '18446744073709551615', layout })).stats.Timestamp, 'string');
  }
  // The example in Discord's documentation.
  assert.deepEqual((await run('snowflake-decoder', { input: '175928847299117063', layout: 'Discord' })).stats, { Timestamp: '2016-04-30T11:18:25.796Z', 'Worker ID': 1, 'Process ID': 0, Increment: 7 });
  await assert.rejects(run('snowflake-decoder', { input: '1724551110456258602', layout: 'Custom epoch', epoch: 8.64e15 }), /epoch/);
});
test('Hex Decoder reads bytes as in program code and in lists', async () => {
  const decode = async (input) => (await run('hex-decoder', { input })).text;
  for (const input of ['\\xC3\\xA9', 'C3,A9', '0xc3, 0xa9', '{0xC3, 0xA9}', '"\\xc3" "\\xa9"', '0xC3 0xA9', '0xC30xA9', 'C3:A9', 'c3-a9', 'c3a9', '0xC3A9', 'C\n3 A9', 'C3, A9,\n']) assert.equal(await decode(input), 'é', input);
  // One digit after a prefix is a byte. Without one a lost digit would shift all that follows.
  assert.deepEqual([await decode('0xD, 0xA'), await decode('0xD 0xA'), await decode('\\x9\\x41'), await decode('')], ['\r\n', '\r\n', '\tA', '']);
  // In program code \\x takes two digits: b'\\x43af' is "Caf" in Python.
  for (const [input, named] of [['\\x43af', '\\x43af'], ['\\x43\\x61fe', '\\x61fe'], ['\\X414', '\\X414']]) await assert.rejects(decode(input), ({ message }) => message === `"${named}" has more than two digits after \\x. Write each byte as \\x and two digits.`, input);
  assert.equal(await decode('\\x43 \\x61\n66'), 'Caf');
  for (const input of ['C3,A', 'd,a', '80x4', '0x48, 0x656', 'C3 A', '\\xZZ', 'hello', 'é']) await assert.rejects(decode(input), /two digits each/, input);
});
test('Text ⇄ Binary, octal and ASCII codes name a group that is no byte', async () => {
  const decode = async (input, id = 'binary-converter') => (await run(id, { input, mode: 'Decode' })).text;
  await assert.rejects(decode('01000001 010000011'), /^Error: 010000011 has 9 digits.*eight zeros and ones, with a space between/);
  await assert.rejects(decode('0100000101000'), /13 digits/);
  await assert.rejects(decode('0100 2'), /^Error: 2 is not a byte/);
  assert.deepEqual([await decode('0100000101000010'), await decode('01000001 01000010'), await decode('1000001'), await decode('1100001110101001')], ['AB', 'AB', 'A', 'é']);
  await assert.rejects(decode('110151', 'octal-converter'), /^Error: 110151 is more than one byte holds.*0 to 377, with a space/);
  await assert.rejects(decode('72 300', 'ascii-converter'), /^Error: 300 is more than one byte holds.*0 to 255/);
  assert.deepEqual([await decode('0110 151', 'octal-converter'), await decode('072 105', 'ascii-converter')], ['Hi', 'Hi']);
});
test('URL Parser shows user name and password, and the result is not stored', async () => {
  const parts = async (url) => { const { stats, secret } = await run('url-parser', { url }); return [stats['User name'], stats.Password, secret]; };
  assert.deepEqual(await parts('https://u:p%40x@x.com/'), ['u', 'p%40x', true]);
  assert.deepEqual((await parts('https://u@x.com/')).slice(0, 2), ['u', undefined]);
  assert.deepEqual(await parts('https://x.com/'), [undefined, undefined, undefined]);
});
test('SQL Formatter names the place of a mistake in one line', async () => {
  const mistake = async (input, dialect = 'sql') => { try { await run('sql-formatter', { input, dialect }); } catch ({ message }) { return message; } };
  const own = ' If your database accepts this, choose its SQL dialect.';
  assert.equal(await mistake('select * from (x'), 'Unexpected end at line 1, column 17. The bracket ( at line 1, column 15 is not closed.' + own);
  assert.equal(await mistake('select a \r\nfrom (\r\n b, ")", \'(\' -- (', 'mysql'), 'Unexpected end at line 3, column 18. The bracket ( at line 2, column 6 is not closed.');
  assert.equal(await mistake('select )', 'sqlite'), 'Unexpected “)” at line 1, column 8. No bracket is open there.');
  assert.equal(await mistake('select a.', 'tsql'), 'Unexpected end at line 1, column 10. Something is missing there.');
  assert.equal(await mistake('select 1;\nselect case when a then b\nfrom t', 'postgresql'), 'Unexpected “from” at line 3, column 1. Something before it is missing or not finished.');
  assert.equal(await mistake('select (\n case when a then b) from t', 'bigquery'), 'Unexpected “)” at line 2, column 20. Something before it is missing or not finished, inside of the bracket ( at line 1, column 8.');
  assert.equal(await mistake("select 'x", 'mysql'), "Unexpected “'x” at line 1, column 8. Is a quote not closed?");
  assert.equal(await mistake('select @'), 'Unexpected “@” at line 1, column 8.' + own);
  // Without a chosen database, \\' does not end a quoted text, and x'...' knows no such escape.
  assert.equal(await mistake("select 'it\\'s (x', b from t limit"), 'Unexpected end at line 1, column 34. Something is missing there.' + own);
  assert.equal(await mistake("select 'it\\'s', (a from t"), 'Unexpected end at line 1, column 26. The bracket ( at line 1, column 17 is not closed.' + own);
  assert.equal(await mistake("insert into t values ('it\\'s', (1, 2"), 'Unexpected end at line 1, column 37. The bracket ( at line 1, column 32 is not closed.' + own);
  assert.equal(await mistake("select x'\\', (a"), 'Unexpected end at line 1, column 16. The bracket ( at line 1, column 14 is not closed.' + own);
  assert.equal(await mistake("select 'it\\', (a from t", 'sqlite'), 'Unexpected end at line 1, column 24. The bracket ( at line 1, column 15 is not closed.');
  const long = await mistake(`select a between 1 '${'\\"x'.repeat(5000)}'`);
  assert.ok(long.length < 250, long.slice(0, 300));
  assert.equal(await mistake('select a from b where c = (1)'), undefined);
});
test('a password or key is found in every address of a text, in a value that holds another name, and under a login name', async () => {
  for (const text of [
    'https://x.example/?api_key=k2', 'http://127.0.0.1/healthz?token=abc&a=1', 'https://x.example/#access_token=abc', '{"callback":"https://x.example/?token=abc"}', 'see https://x.example/?access_token=abc for more',
    '<a href="https://x.example/?token=abc">', 'http://a/?q=1\nhttp://b/?token=y', 'https://x.example/?2fa_token=abc', 'u=https%3A%2F%2Fx.example%2F%3Ftoken%3Dabc', 'note:password=abc', 'a=b=password=c',
    '{"credentials":{"password":{"value":"abc"}}}', '{"password":{"value":"abc"}}', '{"password":[{"value":"abc"}]}', '{"token":{"name":"main","value":"abc"}}', '{"name":"password","value":"abc"}', '{"x":[{"key":"api_key","value":{"raw":"abc"}}]}',
    '{"passwords":["abc"]}', '{"tokens":["abc"]}', '{"api_keys":["abc123def"]}', '{"clientSecrets":["a","b"]}', '{"tokens":[{"value":"abc"}]}', '{"tokens":[{"label":"main","value":"abc"}]}',
  ]) assert.equal(textHasLogin(text), true, text);
  for (const text of [
    'https://x.example/?q=1&page=2', 'https://x.example/?token=<token>', '{"callback":"https://x.example/?token={token}"}', 'see https://x.example/a:b?page=2', '12:30:01 GET https://x.example/ 200', 'https://x.example/#token',
    '{"color":{"value":"red"}}', '{"name":"color","value":"red"}', 'note:color=red', '', null,
    '{"passwords":[]}', '{"passwords":["<password>"]}', '{"keys":["photo1.jpg"]}', '{"pins":[12,13],"sessions":["morning"]}', '{"access":["read"]}', '{"colors":["red1234"]}', '{"max_tokens":500,"tokens":3}', '{"tokens":[{"count":3}]}',
  ]) assert.equal(textHasLogin(text), false, String(text));
  assert.deepEqual(['https://x.example/?token=abc', 'https://x.example/?next=https%3A%2F%2Fy.example%2F%3Ftoken%3Dabc', 'https://x.example/?q=1'].map(addressHasLogin), [true, true, false]);
  const secret = async (id, values) => Boolean((await run(id, values)).secret);
  assert.equal(await secret('curl-generator', { url: 'https://x.example/', method: 'POST', body: '{"callback":"https://x.example/hook?token=abc"}' }), true);
  assert.equal(await secret('curl-converter', { input: `curl https://x.example/ -d '{"webhook":"https://x.example/hook?api_key=k2"}'` }), true);
  assert.equal(await secret('curl-converter', { input: `curl https://x.example/ -d '{"webhook":"https://x.example/hook?page=2"}'` }), false);
});
test('looking for logins takes time in proportion to the length', () => {
  for (const part of ['a=', 'https://a.example/?b=c&d=e ', 'http://a?b=', '{"a":"https://a.example/?b=c"},']) {
    const time = (length) => { const text = part.repeat(length / part.length); const start = processorTime(); textHasLogin(text); return processorTime() - start; };
    time(1e5);
    const [short, long] = [time(1e5), time(8e5)];
    assert.ok(long < Math.max(short, 20) * 24, `${part}: ${short} and ${long} ms`);
  }
});
