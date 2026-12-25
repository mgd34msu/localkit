// Developer tools: look-alike characters, requests from an OpenAPI document, lookup tables, the Tailwind sorter and git commands.
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { looksLike } from '../../src/shared/look-alikes.js';
import { tools as developer } from '../../src/tools/developer.js';
import { tools as playgrounds } from '../../src/tools/playgrounds.js';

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
test('look-alikes are those of the confusables list of Unicode 17', () => {
  // Read with uspoof_getSkeletonUTF8() of ICU 78.
  const list = { '\u057d': 'u', '\u04cf': 'l', '\u0406': 'I', '\u0501': 'd', '\u051b': 'q', '\u051d': 'w', '\u0131': 'i', '\u0261': 'g', '\u13aa': 'A', '\u2c9f': 'o', '\ua4d0': 'B', '\u0585': 'o', '\u0581': 'g', '\u03f2': 'c', '\u0417': '3', '\u{1d429}': 'p', '\u{1d6a8}': 'A', '\uff30': 'P', '\u216c': 'L' };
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

test('the lookup tables know common entries, take an extension with its dot and say when nothing fits', async () => {
  const first = async (id, query) => (await run(id, { query })).table?.rows[0];
  // Values of /etc/mime.types and Python's mimetypes, and of IANA.
  for (const [query, type] of Object.entries({
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', md: 'text/markdown', yaml: 'application/yaml', mjs: 'text/javascript',
    woff: 'font/woff', flac: 'audio/flac', epub: 'application/epub+zip', ico: 'image/vnd.microsoft.icon', '.html': 'text/html', '.JSON': 'application/json', '*.png': 'image/png', 'Report v1.2.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'vnd.ms-excel': 'application/vnd.ms-excel',
  })) assert.equal((await first('mime-lookup', query))?.[1], type, query);
  assert.equal((await first('http-headers-reference', 'content-security-policy'))[0], 'Content-Security-Policy');
  for (const word of ['git merge', 'git rebase', 'git clone']) assert.ok((await first('git-commands', word))[0].startsWith(word));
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
});
test('Tailwind Class Sorter names classes that set the same property, and no others', async () => {
  const conflicts = async (input) => (await run('tailwind-sorter', { input })).table?.rows ?? [];
  for (const [input, family] of Object.entries({ 'static absolute': 'position', 'text-white text-lg text-black': 'color', 'border border-2': 'border-width', 'translate-x-2 -translate-x-4': 'translate-x', 'blur-sm blur-lg': 'blur', 'lining-nums oldstyle-nums': 'numeric-figure', 'md:flex md:grid': 'display' }))
    assert.deepEqual((await conflicts(input)).map(([name]) => name), [family], input);
  for (const input of ['flex md:hidden', 'text-white text-lg text-center', 'border border-red-500 border-dashed border-t-2', 'translate-x-2 translate-y-2 rotate-45', 'blur-sm brightness-50', 'lining-nums tabular-nums', 'shadow ring-2 ring-blue-500', 'bg-red-500 bg-opacity-50 bg-cover bg-center', 'outline outline-2', 'p-2 !p-4', 'constructor toString'])
    assert.deepEqual(await conflicts(input), [], input);
});

test('Git Command Builder refuses names and messages that git refuses', async () => {
  for (const branch of ['my new feature', '"my new feature"']) await assert.rejects(run('git-command-builder', { operation: 'Create branch', branch }), /cannot have spaces\. Write my-new-feature instead/);
  for (const operation of ['Switch branch', 'Worktree add']) await assert.rejects(run('git-command-builder', { operation, branch: 'my feature' }), /Write my-feature instead\.$/);
  assert.match((await run('git-command-builder', { operation: 'Create branch', branch: 'new feature' })).note, /creates the branch new from feature\..* write new-feature\./);
  for (const message of ['', ' \n']) await assert.rejects(run('git-command-builder', { operation: 'Commit', message }), /Enter a commit message/);
  assert.equal((await run('git-command-builder', { operation: 'Stash push', message: '' })).text, 'git stash push');
});
test('git runs the branch commands of the builder', { skip: !has('git') }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'lk-git-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const sh = (command) => { const { status, stderr } = spawnSync('sh', ['-c', command], { cwd: folder, encoding: 'utf8', timeout: 30000, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.test', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.test' } }); assert.equal(status, 0, command + '\n' + stderr); };
  sh('git init -q -b main . && git commit -q --allow-empty -m one && git branch dev/x');
  for (const [operation, branch] of [['Create branch', 'a dev/x'], ['Create branch', 'b --no-track main'], ['Switch branch', 'a'], ['Switch branch', '-'], ['Switch branch', '-c c main'], ['Switch branch', '--detach main'], ['Worktree add', '-b d main']]) sh((await run('git-command-builder', { operation, branch, path: './tree' })).text);
});
