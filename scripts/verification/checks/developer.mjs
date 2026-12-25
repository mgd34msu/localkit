// Developer tools through the page: look-alike characters, OpenAPI requests, answers in other encodings, lookup tables,
// the Tailwind sorter, git commands, commit messages, request headers, password hashes, HAR files, data URLs, moved patches,
// expressions with flags and SSH addresses. Also links with click IDs, bytes as hex and binary code, and mistakes in SQL.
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
  check('tailwind-sorter', 'puts unknown classes first and hover: last, and sees two display classes', async (run) => {
    const { text, table, stats } = await run({ input: 'flex hidden p-2 hover:p-1 custom mt-4' });
    assert.deepEqual([text, table, stats.Conflicts], ['custom mt-4 flex hidden p-2 hover:p-1', [['display', 'flex, hidden']], '1']);
  }),
  check('git-command-builder', 'explains a branch name with spaces and an empty commit message', async (run) => {
    assert.match((await run({ operation: 'Create branch', branch: 'my new feature' })).error ?? '', /Write my-new-feature instead/);
    assert.match((await run({ operation: 'Commit', message: '' })).error ?? '', /Enter a commit message/);
    assert.equal((await run({ operation: 'Create branch', branch: 'feat/x origin/main' })).text, 'git switch -c feat/x origin/main');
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
];
