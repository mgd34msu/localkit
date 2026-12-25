// Developer tools through the page: look-alike characters, OpenAPI requests, answers in other encodings, lookup tables,
// the Tailwind sorter, git commands, commit messages, request headers, password hashes, HAR files, data URLs, moved patches,
// expressions with flags and SSH addresses. Also links with click IDs, bytes as hex and binary code, mistakes in SQL, and typed dates.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const check = (tool, name, run, options) => ({ tool, name, async run({ open }) {
  const session = await open(options);
  await run((values, other = tool, more) => session.runTool(other, values, more), session);
  assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
} });

export const checks = [
  check('confusables-checker', 'finds full-width, Cyrillic and hidden characters, and no fault in ordinary words', async (run) => {
    const plain = await run({ input: 'mp3 café web3 日本語テスト 2024年' });
    assert.deepEqual([plain.stats['Mixed-script words'], plain.stats['Confusable characters']], ['0', '0']);
    const { stats, table, text } = await run({ input: 'ｇｏｏｇｌｅ.com pay\u200bpal.com \u0430\u0440\u0440\u04cf\u0435.com' });
    assert.deepEqual(stats, { 'Confusable characters': '11', 'Invisible characters': '1', 'Mixed-script words': '0' });
    assert.deepEqual(table[6], ['14', '(invisible)', 'U+200B', '—', 'Invisible: Zero width space']);
    assert.match(text, /\ngoogle\.com paypal\.com apple\.com$/);
  }),
  check('openapi-explorer', 'requests have the required parameters and the example of the document', async (run) => {
    const input = 'openapi: 3.0.0\npaths:\n  /pets/{petId}:\n    get: {parameters: [{name: limit, in: query, required: true}, {name: X-K, in: header, required: true}]}\n    put: {requestBody: {content: {application/json: {example: {a: "it\'s"}}}}}\n';
    const curl = (await run({ input, mode: 'cURL snippets' })).text;
    assert.match(curl, /'http:\/\/127\.0\.0\.1:8080\/pets\/<petId>\?limit=<limit>' \\\n {2}-H 'X-K: <X-K>'\n/);
    assert.ok(curl.includes(`-d '{"a":"it'\\''s"}'`), curl);
    const { item: [{ request }] } = JSON.parse((await run({ input, mode: 'Postman collection' })).text);
    assert.deepEqual([request.url.path, request.url.query, request.header], [['pets', ':petId'], [{ key: 'limit', value: '<limit>' }], [{ key: 'X-K', value: '<X-K>' }]]);
  }),
  check('openapi-explorer', 'keeps the order of the keys in a JSON document', async (run) => {
    const example = '{"default":1,"404":2,"200":3}', input = `{"openapi":"3.0.0","paths":{"/a":{"post":{"requestBody":{"content":{"application/json":{"example":${example}}}}}}}}`;
    const { text } = await run({ input, mode: 'cURL snippets' });
    assert.ok(text.includes(`-d '${example}'`), text);
  }),
  check('yaml-json', 'JSON to YAML names a key that an object has twice', async (run) => {
    const { text, content } = await run({ input: '{"a":1,"a":2}', mode: 'JSON to YAML' });
    assert.equal(text.trim(), 'a: 2');
    assert.match(content, /This key appears more than once in the same object: a\. Only the last value was kept\./);
  }),
  check('http-client', 'a byte order mark tells the encoding, whatever the server names', async (run) => {
    const text = '\ufeffcafé Köln', swapped = Buffer.from(text, 'utf16le').swap16();
    const answers = {
      '/utf8': ['text/plain; charset=iso-8859-1', Buffer.from(text)], '/utf16le': ['text/plain; charset=iso-8859-1', Buffer.from(text, 'utf16le')], '/utf16be': ['text/plain', swapped], '/both': ['text/plain; charset=utf-16', swapped],
      '/pieces': ['text/plain; charset=iso-8859-1', Buffer.from(text)], '/empty': ['text/plain', Buffer.alloc(0)], '/one': ['text/plain; charset=iso-8859-1', Buffer.of(0xef)],
    };
    const server = http.createServer(async ({ url }, response) => {
      const [type, body] = answers[url];
      response.writeHead(200, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*' });
      if (url === '/pieces') for (const byte of body.subarray(0, 3)) { response.write(Buffer.of(byte)); await new Promise((done) => setTimeout(done, 60)); }
      response.end(url === '/pieces' ? body.subarray(3) : body);
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    try {
      const get = async (path) => (await run({ url: `http://127.0.0.1:${server.address().port}${path}` })).text;
      for (const path of ['/utf8', '/utf16le', '/utf16be', '/both', '/pieces']) assert.equal(await get(path), 'café Köln', path);
      assert.equal(await get('/one'), 'ï');
      assert.ok(!await get('/empty'));
    } finally { server.closeAllConnections(); server.close(); }
  }),
  check('http-client', 'reads the answer in the encoding that the server names', async (run) => {
    const answers = {
      '/latin1': ['text/plain; charset=iso-8859-1', Buffer.from('café Köln', 'latin1')], '/quoted': ['text/html;Charset="ISO-8859-1"', Buffer.from('café Köln', 'latin1')], '/utf16': ['text/plain; charset=utf-16le', Buffer.from('café Köln', 'utf16le')],
      '/none': ['text/plain', Buffer.from('café Köln')], '/unknown': ['text/plain; charset=nosuch', Buffer.from('café Köln')], '/long': ['text/plain; charset=utf-8', Buffer.from('a' + 'é'.repeat(600000))],
    };
    const server = http.createServer(({ url }, response) => { const [type, body] = answers[url]; response.writeHead(200, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*' }); response.end(body); });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    try {
      const get = (path) => run({ url: `http://127.0.0.1:${server.address().port}${path}` });
      for (const path of ['/latin1', '/quoted', '/utf16', '/none', '/unknown']) assert.equal((await get(path)).text, 'café Köln', path);
      const { content } = await get('/long');
      assert.match(content, /limited to the first 1 MB/);
      assert.doesNotMatch(content, /\ufffd/);
    } finally { server.closeAllConnections(); server.close(); }
  }),
  check('mime-lookup', 'finds common types, also with the dot, and the lists say when nothing fits', async (run) => {
    assert.deepEqual((await run({ query: 'docx' })).table, [['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']]);
    assert.deepEqual((await run({ query: '.html' })).table[0], ['html', 'text/html']);
    assert.equal((await run({ query: 'Content-Security-Policy' }, 'http-headers-reference')).table[0][0], 'Content-Security-Policy');
    assert.ok((await run({ query: 'merge' }, 'git-commands')).table.some(([command]) => command === 'git merge <branch>'));
    const nothing = await run({ query: 'nosuch' });
    assert.match(nothing.content, /Nothing in this list fits “nosuch”/);
    assert.doesNotMatch(nothing.content, /0 of 0/);
  }),
  check('mime-lookup', 'compares a file name only with the extensions', async (run) => {
    assert.match((await run({ query: 'main.go' })).content, /Nothing in this list fits “main\.go”/);
    assert.deepEqual((await run({ query: 'a.tar.gz' })).table, [['gz', 'application/gzip']]);
    const { table, content } = await run({ query: 'main.rs' });
    assert.deepEqual(table, [['rss', 'application/rss+xml']]);
    assert.match(content, /The extension \.rs is not in this list\. These begin with it\./);
    assert.deepEqual((await run({ query: 'git checkout -b' }, 'git-commands')).table.map(([command]) => command), ['git checkout -b <branch>']);
  }),
  check('curl-converter', 'makes a header of every line in a value', async (run) => {
    for (const [option, first] of [["-H $'X-A: b\\r\\nX-D: e'", '"X-A": "b"'], ["-A $'q\\nX-D: e'", '"User-Agent": "q"']]) {
      const { text } = await run({ input: 'curl http://127.0.0.1/ ' + option, target: 'Fetch' });
      assert.ok(text.includes(first) && text.includes('"X-D": "e"'), text);
    }
  }),
  check('timestamp-converter', 'reads the dates of programs and of other countries alike in every browser', async (run, { page }) => {
    for (const [value, iso] of [['2026-01-05 10:00:00 +0200', '2026-01-05T08:00:00.000Z'], ['2026-01-05 10:00:00 UTC', '2026-01-05T10:00:00.000Z'], ['05/Jan/2026:10:00:00 +0000', '2026-01-05T10:00:00.000Z'], ['20260105T100000Z', '2026-01-05T10:00:00.000Z'], ['2026-01-05 10:00:00,123 +0000', '2026-01-05T10:00:00.123Z'], ['5.12.2026 10:00 UTC', '2026-12-05T10:00:00.000Z']])
      for (const id of ['timestamp-converter', 'unix-timestamp', 'iso-8601-formatter']) assert.equal((await run({ value }, id)).stats?.['ISO 8601'], iso, value);
    assert.equal((await run({ value: '5.12.2026' })).stats['Unix milliseconds'], String(await page.evaluate(() => +new Date(2026, 11, 5))));
    const { content } = await run({ value: '1/5/2026' });
    assert.match(content, /Read as 5 January 2026, with the month first\. For 1 May 2026, write 2026-05-01\./);
    assert.match((await run({ value: '2026-02-30' })).error ?? '', /There is no 30 February 2026\. That month has 28 days\./);
  }),
  check('tailwind-sorter', 'puts unknown classes first and hover: last, and sees two display classes', async (run) => {
    const { text, table, stats } = await run({ input: 'flex hidden p-2 hover:p-1 custom mt-4' });
    assert.deepEqual([text, table, stats.Conflicts], ['custom mt-4 flex hidden p-2 hover:p-1', [['display', 'flex, hidden']], '1']);
  }),
  check('git-command-builder', 'explains a branch name with spaces and an empty commit message', async (run) => {
    assert.match((await run({ operation: 'Create branch', branch: 'my new feature' })).error ?? '', /Write my-new-feature instead/);
    assert.match((await run({ operation: 'Commit', message: '' })).error ?? '', /Enter a commit message/);
    assert.equal((await run({ operation: 'Create branch', branch: 'feat/x origin/main' })).text, 'git switch -c feat/x origin/main');
    assert.match((await run({ operation: 'Switch branch', branch: 'my new feature --quiet' })).error ?? '', /Write my-new-feature instead/);
    assert.match((await run({ operation: 'Create branch', branch: '"my feature" main' })).error ?? '', /Write my-feature main instead/);
    assert.doesNotMatch((await run({ operation: 'Create branch', branch: 'hot2 HEAD~0' })).content, /hot2-HEAD/);
  }),
  check('conventional-commit', 'asks for a summary', async (run) => {
    assert.match((await run({})).error ?? '', /Enter a summary/);
    assert.match((await run({ scope: 'a b)', subject: 'x' })).error ?? '', /without parentheses/);
    assert.equal((await run({ scope: 'api', subject: 'add x' })).text, 'feat(api): add x');
  }),
  check('curl-generator', 'names a header line without a colon', async (run) => {
    for (const id of ['curl-generator', 'fetch-generator', 'axios-generator', 'httpie-generator']) assert.match((await run({ url: 'https://x.com', headers: 'X-A: 1\nX-Bad header' }, id)).error ?? '', /one Name: value pair per line\. Line 2 has no colon/, id);
  }),
  check('hash-identifier', 'knows the password formats of Linux, web servers and MySQL', async (run) => {
    const { table } = await run({ input: `$6$salt$${'a'.repeat(86)}\n$y$j9T$a$b\n$apr1$salt$X4t4GieilutI/LKL4ggXg1\n*2470C0C06DEE42FD1618BB99005ADCA2EC9D1E19` });
    assert.deepEqual(table.map((row) => row[1]), ['SHA-512 crypt', 'yescrypt', 'Apache MD5 crypt (apr1)', 'MySQL password (mysql_native_password)']);
    assert.match(table[1][3], /^Incomplete/);
  }),
  check('har-viewer', 'shows the query of an address and searches in it', async (run) => {
    const input = JSON.stringify({ log: { entries: [1, 2].map((page) => ({ request: { method: 'GET', url: 'https://a.b/list?page=' + page }, response: { status: 200 } })) } });
    assert.deepEqual((await run({ input })).table.map((row) => row[1]), ['https://a.b/list?page=1', 'https://a.b/list?page=2']);
    assert.deepEqual((await run({ input, filter: 'page=2' })).table.map((row) => row[1]), ['https://a.b/list?page=2']);
  }),
  check('base64', 'a file of an unknown kind gets a data URL of plain bytes', async (run) => {
    // Only a file from the disk comes without a type.
    const folder = await mkdtemp(join(tmpdir(), 'lk-base64-')), file = join(folder, 'x.dat7');
    try {
      await writeFile(file, Uint8Array.of(0, 255, 254, 1));
      assert.equal((await run({ files: [file], format: 'Data URL' })).text, 'data:application/octet-stream;base64,AP/+AQ==');
    } finally { await rm(folder, { recursive: true, force: true }); }
  }),
  check('patch-applier', 'finds a hunk that has moved and says where', async (run) => {
    const values = { input: 'x\na\nb\n', patch: '--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n' };
    for (const id of ['patch-applier', 'patch-viewer']) {
      const { text, content } = await run({ ...values, mode: 'Apply' }, id);
      assert.equal(text, 'x\na\nc\n', id);
      assert.match(content, /Hunk 1 was applied at line 2, 1 line below/, id);
    }
  }),
  check('patch-applier', 'puts a hunk that ends without a line break at the end of such a text', async (run) => {
    const patch = '--- a\n+++ b\n@@ -1,3 +1,3 @@\n if (x) {\n-  run();\n+  stop();\n }\n\\ No newline at end of file\n', block = 'if (x) {\n  run();\n}';
    const { text, content } = await run({ input: `${block}\n\n\n\n${block}`, patch });
    assert.equal(text, `${block}\n\n\n\n${block.replace('run', 'stop')}`);
    assert.match(content, /Hunk 1 was applied at line 7, 6 lines below/);
  }),
  check('regex-explainer', 'reads /…/ with flags as an expression in JavaScript code', async (run) => {
    const { table, content } = await run({ input: '/ab+/gi' });
    assert.deepEqual(table.map((row) => row[0]), ['a', 'b', '+', 'Flag g', 'Flag i']);
    assert.match(content, /The slashes around the expression and the flags after it are not part of the pattern/);
  }),
  check('github-url-parser', 'reads the SSH address for cloning', async (run) => {
    const { stats, text } = await run({ url: 'git@github.com:a/b.git' });
    assert.deepEqual([stats.Owner, stats.Repository], ['a', 'b']);
    assert.match(text, /^Clone: https:\/\/github\.com\/a\/b\.git/);
  }),
  check('har-viewer', 'shows a blob: address as it is', async (run) => {
    const { table } = await run({ input: JSON.stringify({ log: { entries: [{ request: { url: 'blob:https://a.b/5a-6' } }] } }) });
    assert.equal(table[0][1], 'blob:https://a.b/5a-6');
  }),
  check('regex-explainer', 'says that \\u{…} and \\p{…} in brackets need the u or v flag', async (run) => {
    for (const [input, needed] of [['/\\u{1F600}/g', true], ['/[\\p{L}]/g', true], ['/\\u{1F600}/gu', false], ['/[\\p{L}]/v', false]]) assert.equal(/needs the u or v flag/.test(JSON.stringify((await run({ input })).table)), needed, input);
  }),
  check('url-cleaner', 'removes tags behind #', async (run) => {
    for (const id of ['url-cleaner', 'utm-cleaner']) {
      assert.equal((await run({ url: 'https://x.com/#utm_source=a&utm_medium=b' }, id)).text, 'https://x.com/', id);
      assert.equal((await run({ url: 'https://x.com/#/page?id=1&utm_source=a' }, id)).text, 'https://x.com/#/page?id=1', id);
    }
  }),
  check('url-cleaner', 'removes gbraid, ttclid and other click IDs, and says when there is nothing to remove', async (run) => {
    for (const id of ['url-cleaner', 'utm-cleaner']) {
      assert.equal((await run({ url: 'https://x.com/?id=1&gbraid=a&wbraid=b&ttclid=c&twclid=d&yclid=e' }, id)).text, 'https://x.com/?id=1', id);
      const same = await run({ url: 'https://x.com/?id=1' }, id);
      assert.equal(same.text, 'https://x.com/?id=1');
      assert.match(same.content, /none of the known tracking parameters/);
    }
  }),
  check('editorconfig-generator', 'accepts only a number or off as the line length', async (run) => {
    assert.match((await run({ maxLine: 'abc' })).error ?? '', /whole number such as 100, or the word off/);
    assert.match((await run({ maxLine: 'off' })).text, /^max_line_length = off$/m);
  }),
  check('snowflake-decoder', 'says that a number is too long', async (run) => {
    assert.match((await run({ input: '99999999999999999999999' })).error ?? '', /at most 64 bits/);
  }),
  check('hex-decoder', 'reads \\xC3\\xA9 and lists with commas', async (run) => {
    for (const input of ['\\xC3\\xA9', 'C3,A9', '0xc3, 0xa9']) assert.equal((await run({ input })).text, 'é', input);
  }),
  check('hex-decoder', 'refuses text right behind a byte such as \\x43', async (run) => {
    assert.match((await run({ input: '\\x43af' })).error ?? '', /^"\\x43af" has more than two digits after \\x\./);
    assert.equal((await run({ input: '\\x43 \\x61' })).text, 'Ca');
  }),
  check('binary-converter', 'names a group of nine bits and reads bytes without spaces', async (run) => {
    assert.match((await run({ mode: 'Decode', input: '010000011' })).error ?? '', /has 9 digits.*with a space between the bytes/);
    assert.equal((await run({ mode: 'Decode', input: '0100000101000010' })).text, 'AB');
  }),
  check('url-parser', 'shows the user name and password of an address', async (run) => {
    const { stats } = await run({ url: 'https://u:p@x.com/' });
    assert.deepEqual([stats['User name'], stats.Password, stats.Host], ['u', 'p', 'x.com']);
  }),
  check('sql-formatter', 'a bracket that is not closed gives one line, not the grammar', async (run, session) => {
    const { error } = await run({ input: 'select * from (x' });
    assert.match(error ?? '', /^Unexpected end at line 1, column 17\. The bracket \( at line 1, column 15 is not closed\./);
    const height = await session.page.evaluate(() => document.documentElement.scrollHeight);
    assert.ok(height < 5000, String(height));
  }),
  check('sql-formatter', 'a bracket in a quoted text with \\\' is not called open', async (run) => {
    assert.match((await run({ input: "select 'it\\'s (x', b from t limit" })).error ?? '', /column 34\. Something is missing there\./);
    assert.match((await run({ input: "select 'it\\'s', (a from t" })).error ?? '', /The bracket \( at line 1, column 17 is not closed\./);
  }),
  // The draft of a field and Your Files, over plain HTTP as on another device.
  check('url-status-batch', 'addresses with a token and bodies with a password stay out of the storage', async (run, { page }) => {
    const stored = () => page.evaluate(async () => {
      const all = [JSON.stringify({ ...localStorage })], read = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      for (const { name, version } of await indexedDB.databases()) {
        const base = await read(indexedDB.open(name, version));
        for (const store of base.objectStoreNames) for (const row of await read(base.transaction(store).objectStore(store).getAll())) {
          all.push(JSON.stringify(row));
          for (const blob of [row, ...Object.values(row ?? {})].filter((item) => item instanceof Blob)) all.push(await blob.text());
        }
        base.close();
      }
      return all.join('\n');
    });
    const appears = async (word) => { for (const end = Date.now() + 30000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 200))) if ((await stored()).includes(word)) return true; return false; };
    // The one without a login comes last and is stored, so the ones before it had the same time.
    await run({ url: 'http://x.example/', method: 'POST', body: '{"credentials":{"password":{"value":"oktaAAA7"}}}' }, 'curl-generator');
    await run({ urls: new URL('/healthz?token=tokAAAe', page.url()).href, timeout: 5 });
    await run({ url: 'http://x.example/', method: 'POST', body: '{"callback":"https://x.example/hook?token=geheim9"}' }, 'fetch-generator');
    await run({ url: 'http://x.example/', method: 'POST', body: '{"callback":"https://x.example/hook?page=plainAAA"}' }, 'axios-generator');
    assert.ok(await appears('plainAAA'), 'A body without login data is not stored');
    const all = await stored();
    for (const word of ['tokAAAe', 'oktaAAA7', 'geheim9']) assert.ok(!all.includes(word), word + ' is stored');
  }, { plainHttp: true }),
];
