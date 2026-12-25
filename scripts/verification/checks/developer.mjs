// Developer tools through the page: look-alike characters, OpenAPI requests, answers in other encodings, lookup tables,
// the Tailwind sorter and git commands.
import assert from 'node:assert/strict';
import http from 'node:http';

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
];
