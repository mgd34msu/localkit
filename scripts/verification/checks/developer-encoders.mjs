// Encoders, URL, HTTP and formatter tools in the page: they read what people paste, and formatting or minifying
// never changes what a document, stylesheet or query does.
import assert from 'node:assert/strict';

const check = (id, tool, name, run) => ({
  tool,
  name: id ? `LK-${id} ${name}` : name,
  async run({ open }) {
    const session = await open();
    await run((values, other = tool) => session.runTool(other, values), session);
    assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
  },
});

// What a test page looks like: the computed style and text of every element.
const lookOf = (page, pages) => page.evaluate(async (sources) => {
  const looks = [];
  for (const html of sources) {
    const frame = document.createElement('iframe');
    frame.style.width = '600px';
    document.body.append(frame);
    frame.contentDocument.open();
    frame.contentDocument.write(html);
    frame.contentDocument.close();
    const view = frame.contentWindow;
    looks.push([view.document.body.innerText, ...[...view.document.body.querySelectorAll('*')].map((node) => {
      const style = view.getComputedStyle(node), box = node.getBoundingClientRect();
      return [node.tagName, style.color, style.display, style.marginTop, style.content, box.x, box.y, box.width, box.height, view.getComputedStyle(node, '::selection').color].join(' ');
    })]);
    frame.remove();
  }
  return looks;
}, pages);

export const checks = [
  check('158', 'code-point-converter', 'decodes escapes written without spaces', async (run) => {
    for (const [input, text] of [['\\u0041\\u0042', 'AB'], ['\\uD83D\\uDE00', '😀'], ['\\u{1F600}\\u{41}', '😀A'], ['U+0041U+00E9', 'Aé'], ['"\\u0041\\u0042"', 'AB'], ['\\U0001F600, 0x41 42', '😀AB']])
      assert.equal((await run({ mode: 'Decode', input })).text, text, input);
    for (const input of ['D800', '\\uDE00\\uD83D', '1234567', 'hello']) assert.ok((await run({ mode: 'Decode', input })).error, input);
  }),
  check('158', 'code-point-converter', 'reads text beside an escape as text', async (run) => {
    for (const [input, text] of [['caf\\u00e9', 'café'], ['\\u0062ad', 'bad'], ['\\u00e9e', 'ée'], ['D\\u00e9j\\u00e0 bad', 'Déjà bad']])
      assert.equal((await run({ mode: 'Decode', input })).text, text, input);
    const long = await run({ mode: 'Decode', input: '\\u1F600' });
    assert.equal(long.text, '😀');
    assert.match(long.content, /read as the one code point U\+1F600/);
  }),
  check('161', 'yaml-formatter', 'keeps comments, numbers and several documents', async (run) => {
    const source = '# keep me\nid: 12345678901234567890 # note\nversion: 1.10\nmode: 0x1F\nzip: 007\nbig: 1e400\n---\nkind: Service\nports:\n  - 80 # http\n';
    assert.equal((await run({ input: source })).text, source);
    assert.equal((await run({ input: 'a: [1, 2]\nb: {}\n' })).text, 'a:\n  - 1\n  - 2\nb: {}\n');
    const json = await run({ input: 'a: 12345678901234567890\n---\nb: 2\n---\n', mode: 'YAML to JSON' });
    assert.equal(json.text, '[\n  {\n    "a": 12345678901234567890\n  },\n  {\n    "b": 2\n  }\n]');
    assert.match(json.content, /2 documents/);
    assert.match((await run({ input: 'a: 1\n---\nb: [\n', mode: 'Format YAML' })).error, /line 4/);
  }),
  check('161', 'yaml-formatter', 'keeps empty block texts and the content under a tag that does not fit', async (run) => {
    const source = 'data:\n  before.sh: | # to be written\n  run.sh: |\n    echo hi\n';
    assert.equal((await run({ input: source })).text, 'data:\n  before.sh: "" # to be written\n  run.sh: |\n    echo hi\n');
    assert.equal((await run({ input: 'k0: !!str\n  k0: yes\nk1: !!bool maybe\n' })).text, 'k0: !!str\n  k0: yes\nk1: !!bool maybe\n');
  }),
  check('161', 'yaml-formatter', 'leaves a comment for the next section outside the block before it', async (run) => {
    const source = 'services:\n  db:\n    ports:\n      - 5432\n      # db port\n\n# volumes\nvolumes:\n  data: {}\n';
    assert.equal((await run({ input: source })).text, source);
  }),
  check('161', 'yaml-formatter', 'formats a list whose last item is empty, with a comment in front of it', async (run) => {
    const { text, error } = await run({ input: 'a:\n  - x\n# note\n  -\nb: 1\n' });
    assert.equal(error, undefined);
    assert.match(text, /^a:\n  - x\n  - *\n +# note\n\nb: 1\n$/);
  }),
  check('161', 'yaml-formatter', 'keeps %YAML and %TAG lines where they were typed', async (run) => {
    const source = '%YAML 1.1\n---\na: yes\n---\nb: no\n';
    assert.equal((await run({ input: source })).text, source);
    const unity = await run({ input: '%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n--- !u!1 &1\nm_Name: Cube\n--- !u!4 &4\nm_Name: Cube\n' });
    assert.equal(unity.text.match(/^%/gm).length, 2);
    assert.match(unity.text, /^--- !u!4 &4$/m);
    const again = await run({ input: unity.text, mode: 'YAML to JSON' });
    assert.equal(again.error, undefined);
    assert.equal(JSON.parse(again.text).length, 2);
  }),
  check('161', 'yaml-formatter', 'indents a block text that is a whole document', async (run) => {
    assert.equal((await run({ input: '--- |\n  text\n' })).text, '---\n|\n  text\n');
  }),
  check('519', 'morse-code', 'has codes for punctuation and names what it leaves out', async (run) => {
    const code = (await run({ input: 'HELLO. A-B' })).text;
    assert.equal(code, '.... . .-.. .-.. --- .-.-.- / .- -....- -...');
    assert.equal((await run({ input: code, mode: 'Decode' })).text, 'HELLO. A-B');
    const rest = await run({ input: 'a ~ b', mode: 'Encode' });
    assert.equal(rest.text, '.- / / -...');
    assert.match(rest.content, /no sign for ~/);
  }),
  check('520', 'query-string-parser', 'reads a value that holds a question mark', async (run) => {
    for (const [input, rows] of [
      ['a=1&b=https://x.com/?q=1', [['a', '1'], ['b', 'https://x.com/?q=1']]],
      ['redirect=/home&next=/a?b=1&c=2', [['redirect', '/home'], ['next', '/a?b=1'], ['c', '2']]],
      ['q=what?&lang=en', [['q', 'what?'], ['lang', 'en']]],
      ['https://x.test/a=b/p?x=1#top', [['x', '1']]],
      ['example.com/p;v=1?x=2', [['x', '2']]],
      ['?a=1&b=2', [['a', '1'], ['b', '2']]],
    ]) assert.deepEqual((await run({ input })).table, rows, input);
  }),
  check('521', 'curl-generator', 'writes HEAD and GET requests that run', async (run, { page }) => {
    const url = 'http://127.0.0.1:9/x';
    assert.equal((await run({ url, method: 'HEAD' })).text, `curl --head '${url}'`);
    const fetchCode = await run({ url, method: 'GET', body: 'a=1' }, 'fetch-generator');
    assert.match(fetchCode.content, /cannot send a body with GET/);
    // Request() refuses the same options that fetch() refuses.
    assert.equal(await page.evaluate((code) => {
      let seen;
      new Function('fetch', 'console', code.replace(/await |const response = /g, '').replace(/console\.log.*/, ''))((address, options) => (seen = new Request(address, options)), console);
      return seen.method;
    }, fetchCode.text), 'GET');
    assert.match((await run({ input: `curl -X GET ${url} -d a=1`, target: 'Fetch' }, 'curl-converter')).content, /cannot send a body with GET/);
  }),
  check('522', 'sql-minifier', 'keeps # comments, escaped quotes and bracketed names', async (run) => {
    for (const [input, output, dialect] of [
      ['SELECT id # key\n, name FROM t', 'SELECT id # key\n, name FROM t'],
      ["SELECT 'a\\'  b',   1", "SELECT 'a\\'  b', 1"],
      ['SELECT [my   col]   FROM t', 'SELECT [my   col] FROM t'],
      ["SELECT   'a\\'  b' # it's\n  FROM   t", "SELECT 'a\\'  b' # it's\nFROM t", 'mysql'],
      ['SELECT [a]]   b]   FROM   t', 'SELECT [a]]   b] FROM t', 'tsql'],
      ['SELECT 1\nGO\nSELECT   2', 'SELECT 1\nGO\nSELECT 2', 'tsql'],
    ]) assert.equal((await run(dialect ? { input, dialect } : { input })).text, output, input);
  }),
  check('523', 'xml-validator', 'rejects what an XML parser rejects', async (run) => {
    for (const input of ['<a/><b/>', '<a>&nbsp;</a>', '<p:a/>', '<a b="<"/>', '<a>]]></a>', '<a><!-- x -- y --></a>', '<a>&#0;</a>', '<a/>junk'])
      assert.match((await run({ input })).error || '', /\(line 1, column \d+\)/, input);
    for (const input of ['<!DOCTYPE a [<!ATTLIST a x CDATA ">">]><a/>', '<?xml version="1.0"?>\n<a xmlns:p="u" p:x="1">&amp;</a>', '<parsererror/>'])
      assert.equal((await run({ input })).text, 'Valid XML.', input);
  }),
  check('523', 'xml-validator', 'shows the message of the parser and nothing around it', async (run) => {
    for (const [input, message] of [
      // The second way is that of Safari on a Mac and the third that of Firefox, whose parsers have other words.
      ['<a/><b/>', /^(?:Unexpected token: <|Extra content at the end of the document|junk after document element) \(line 1, column 5\)$/],
      ['<a>&nbsp;</a>', /^(?:Unexpected entity: nbsp|Entity 'nbsp' not defined|undefined entity) \(line 1, column \d+\)$/],
      ['<p:a/>', /^(?:Element p:a prefix is unbound|Namespace prefix p on a is not defined|prefix not bound to a namespace) \(line 1, column \d+\)$/],
    ]) for (const tool of ['xml-validator', 'xml-formatter']) assert.match((await run({ input }, tool)).error, message, `${tool} ${input}`);
  }),
  check('524', 'xml-formatter', 'keeps the declaration, namespaces and preserved text', async (run) => {
    const input = '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE feed [<!ENTITY co "Acme">]><feed xmlns="urn:x" xmlns:m="urn:m"><entry><m:x k="a > b"/><title>&co;  <b>x</b> <i>y</i></title><pre xml:space="preserve">  <b/>  <i/>  </pre></entry></feed>';
    assert.equal((await run({ input })).text, [
      '<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE feed [<!ENTITY co "Acme">]>', '<feed xmlns="urn:x" xmlns:m="urn:m">', '  <entry>', '    <m:x k="a > b"/>',
      '    <title>&co;  <b>x</b> <i>y</i></title>', '    <pre xml:space="preserve">  <b/>  <i/>  </pre>', '  </entry>', '</feed>',
    ].join('\n'));
  }),
  check('522', 'sql-minifier', 'leaves the rows of COPY ... FROM stdin as they are', async (run) => {
    const input = "COPY t FROM stdin;\n1\ttwo  three\n2\tit's\t\\N\n\\.\nSELECT   1;";
    assert.equal((await run({ input, dialect: 'postgresql' })).text, "COPY t FROM stdin;\n1\ttwo  three\n2\tit's\t\\N\n\\.\nSELECT 1;");
  }),
  check('522', 'sql-minifier', 'leaves the rows of psql \\copy without a semicolon', async (run) => {
    const input = '\\copy t FROM stdin\n1\ttwo  three\n\\.\nSELECT   1;';
    assert.equal((await run({ input, dialect: 'postgresql' })).text, '\\copy t FROM stdin\n1\ttwo  three\n\\.\nSELECT 1;');
  }),
  check('522', 'sql-minifier', 'leaves the rows of a \\copy line that ends in a quoted delimiter', async (run) => {
    const input = "\\copy t FROM stdin DELIMITER ','\n1\ttwo  three\n\\.\nSELECT   1;";
    assert.equal((await run({ input, dialect: 'postgresql' })).text, "\\copy t FROM stdin DELIMITER ','\n1\ttwo  three\n\\.\nSELECT 1;");
  }),
  check('525', 'css-minifier', 'keeps the space in ".a :hover" and "div ::selection"', async (run, { page }) => {
    const css = '.a :not(b) { color : red } div ::selection { color: blue }\n.c/**/.d { margin-top: 8px }\n.\\31  .e:hover, .e :first-child { display : none /* x */ }\np::after { content: "  a : b  " }';
    const minified = (await run({ input: css })).text;
    assert.match(minified, /\.a :not\(b\)\{color:red\}div ::selection\{color:blue\}/);
    const body = '<div class="a"><b>1</b><i>2</i></div><div class="c d">3</div><div class="1"><p class="e"><span>4</span></p></div><p>5</p>';
    const [before, after] = await lookOf(page, [css, minified].map((style) => `<!DOCTYPE html><style>${style}</style>${body}`));
    assert.deepEqual(after, before);
  }),
  check('525', 'css-minifier', 'keeps the line break that ends an unclosed quote', async (run, { page }) => {
    for (const css of [
      "a{color:red}\n// it's red\nb{color:blue}\ni{font-family:'X'}\nu{color:tan}",
      "// don't do this\na{color:red}\nb{font-family:'X  Y'}\ni{color:green}",
      'a{color:red}\nb{content:"open\r\n}\ni{color:tan}',
    ]) {
      const minified = (await run({ input: css })).text;
      const [before, after] = await page.evaluate((sources) => sources.map((source) => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(source);
        return [...sheet.cssRules].map((rule) => `${rule.selectorText.replace(/\s+/g, ' ')} {${rule.style.cssText}}`);
      }), [css, minified]);
      assert.ok(before.length > 1, css);
      assert.deepEqual(after, before, css);
    }
  }),
  check('874', 'timestamp-converter', 'refuses a day that the month does not have', async (run) => {
    for (const value of ['2026-02-30', '2026-02-31T00:00:00Z', '2026-04-31 12:00', '02/30/2026', '30 Feb 2026', 'February 29, 2026']) assert.match((await run({ value })).error || '', /There is no/, value);
    for (const [value, iso] of [['2024-02-29', '2024-02-29T00:00:00.000Z'], ['2026-12-31T23:00:00Z', '2026-12-31T23:00:00.000Z'], ['1767225600', '2026-01-01T00:00:00.000Z']])
      assert.equal((await run({ value })).stats['ISO 8601'], iso, value);
  }),
  check('874', 'timestamp-converter', 'refuses such a day in every form of date', async (run) => {
    for (const value of ['02/30/26', '2/31/99', '2026 Feb 30', '2026-Feb-30', '30-Feb-26', 'Feb 30, 26', 'Feb 30 10:00 2026'])
      assert.match((await run({ value })).error || '', /There is no (30|31) February (2026|1999)/, value);
    assert.match((await run({ value: 'Feb 30' })).error || '', /There is no 30 February 2001/);
    assert.equal((await run({ value: '1/31/29' })).error, undefined);
  }),
  check('875', 'url-cleaner', 'keeps the other parameters as they were written', async (run) => {
    for (const [url, clean] of [
      ['https://e.com/?UTM_source=a&q=a%20b+c&fbclid=1&x=%2F&y', 'https://e.com/?q=a%20b+c&x=%2F&y'],
      ['https://e.com/?q=~a(b)!%20c&gclid=1#f', 'https://e.com/?q=~a(b)!%20c#f'],
      ['https://e.com/p?utm%5Fsource=a', 'https://e.com/p'],
      ['https://e.com/p?a=1&&b=', 'https://e.com/p?a=1&&b='],
    ]) assert.equal((await run({ url })).text, clean, url);
  }),
  check('876', 'github-url-parser', 'shows no branch for pull requests and issues', async (run) => {
    for (const [path, branch, archive] of [['/pull/5', '—', 'HEAD'], ['/issues/12', '—', 'HEAD'], ['/releases/tag/v1', 'v1', 'v1'], ['/tree/dev', 'dev', 'dev'], ['', 'HEAD', 'HEAD']]) {
      const result = await run({ url: 'https://github.com/o/r' + path });
      assert.deepEqual([result.stats.Branch, result.stats.Path], [branch, '—'], path);
      assert.match(result.text, new RegExp(`/archive/${archive}\\.zip`), path);
    }
  }),
  check('876', 'github-url-parser', 'reads the branch of pages that edit one and of full ref names', async (run) => {
    for (const [path, branch, file] of [['/edit/main/README.md', 'main', 'README.md'], ['/new/main/src', 'main', 'src'], ['/find/main', 'main', '—'], ['/raw/refs/heads/main/a.md', 'main', 'a.md'], ['/blob/refs/tags/v1/x', 'v1', 'x']]) {
      const result = await run({ url: 'https://github.com/o/r' + path });
      assert.deepEqual([result.stats.Branch, result.stats.Path], [branch, file], path);
      assert.match(result.text, new RegExp(`/archive/${branch}\\.zip`), path);
    }
  }),
  check('876', 'github-url-parser', 'reads the whole ref of archive links and releases', async (run) => {
    for (const [path, name] of [['/zipball/feature/x', 'feature/x'], ['/tarball/refs/heads/main', 'main'], ['/releases/tag/pkg/v1', 'pkg/v1'], ['/zipball/main', 'main'], ['/tarball/v1', 'v1'], ['/archive/main/r-main.zip', 'main']]) {
      const result = await run({ url: 'https://github.com/o/r' + path });
      assert.equal(result.stats?.Branch, name, path);
      assert.ok(result.text.includes(`/archive/${name}.zip`), path);
    }
  }),
  check('877', 'curl-generator', 'sends a header with an empty value', async (run) => {
    const headers = 'X-Empty:\nX-A: 1', url = 'http://127.0.0.1:9/a';
    assert.match((await run({ url, headers })).text, /-H 'X-Empty;' -H 'X-A: 1'/);
    assert.match((await run({ url, headers }, 'httpie-generator')).text, /'X-Empty;' 'X-A:1'/);
    assert.match((await run({ input: `curl ${url} -H 'X-Empty;'` }, 'curl-converter')).text, /"X-Empty": ""/);
  }),
  check('878', 'http-status', 'lists the registered status codes', async (run) => {
    for (const [query, meaning] of [['408', 'Request Timeout'], ['412', 'Precondition Failed'], ['416', 'Range Not Satisfiable'], ['431', 'Request Header Fields Too Large'], ['451', 'Unavailable For Legal Reasons'], ['511', 'Network Authentication Required']])
      assert.deepEqual((await run({ query })).table, [[query, meaning]]);
  }),
  check('879', 'git-branch-name', 'keeps letters of every script', async (run) => {
    for (const [title, branch] of [['Добавить вход', 'feature/добавить-вход'], ['Überprüfung straße', 'feature/uberprufung-strasse'], ['日本語', 'feature/日本語'], ['Fixture: Hello World!', 'feature/fixture-hello-world']])
      assert.equal((await run({ title })).text, branch);
    assert.match((await run({ title: '?!' })).error, /letters or digits/);
  }),
  check('880', 'semver-calculator', 'reports a range that cannot be used', async (run) => {
    for (const other of ['garbage!!', '', '  ']) assert.match((await run({ version: '1.2.3', action: 'Satisfies range', other })).error || '', /version range/, other);
    assert.equal((await run({ version: '1.2.3', action: 'Satisfies range', other: '^1.0.0' })).text, 'true');
    assert.equal((await run({ version: '1.2.3', action: 'Satisfies range', other: '*' })).text, 'true');
  }),
  check('881', 'ascii-table', 'keeps the borders straight for line breaks and wide characters', async (run) => {
    const { text } = await run({ input: 'a,b\n"x\ny",2\n日本語,3\n👍,é' });
    assert.equal(text, ['+--------+---+', '| a      | b |', '+--------+---+', '| x      | 2 |', '| y      |   |', '| 日本語 | 3 |', '| 👍     | é |', '+--------+---+'].join('\n'));
  }),
  check('882', 'chmod-calculator', 'reads four digits, special bits and ls output', async (run) => {
    for (const [mode, octal, symbolic] of [['0755', '0755', 'rwxr-xr-x'], ['4755', '4755', 'rwsr-xr-x'], ['-rwxr-xr-x', '755', 'rwxr-xr-x'], ['rwsr-xr-x', '4755', 'rwsr-xr-x'], ['drwxrwxrwt', '1777', 'rwxrwxrwt'], ['rwSr-Sr-T', '7644', 'rwSr-Sr-T']]) {
      const { stats } = await run({ mode });
      assert.deepEqual([stats.Octal, stats.Symbolic], [octal, symbolic], mode);
    }
  }),
  check('883', 'html-minifier', 'leaves pre, script and attributes alone', async (run, { page }) => {
    for (const [input, output] of [
      ['<pre><div>a</div>\n\n<div>b</div></pre><script>s="</p>   <"</script>', '<pre><div>a</div>\n\n<div>b</div></pre><script>s="</p>   <"</script>'],
      ['<a title="x <!-- y">keep</a><p>also</p><!-- c --><b>z</b>', '<a title="x <!-- y">keep</a><p>also</p><b>z</b>'],
    ]) assert.equal((await run({ input })).text, output);
    const html = '<!DOCTYPE html><body><!-- note --><div title="<!--">1</div>\n  <pre>\n a\n\n<p>b</p>\n\n</pre>\n<ul>\n <li>c</li>\n <li>d</li>\n</ul>\n<textarea><!-- typed --></textarea>\n<p>e</p> f <script>document.write("</p>   <!-- g -->")</script>';
    const minified = (await run({ input: html })).text;
    const [before, after] = await lookOf(page, [html, minified]);
    assert.deepEqual(after, before);
  }),
  check('', 'base64-decode', 'says in plain words that the text is not Base64', async (run) => {
    assert.match((await run({ input: '%%%' })).error, /not valid Base64/);
    assert.equal((await run({ input: 'data:text/plain,Hello%20World' })).text, 'Hello World');
    assert.equal((await run({ input: 'DATA:;BASE64,YWJj' })).text, 'abc');
    assert.match((await run({ input: '%zz' }, 'url-decoder')).error, /not valid percent encoding/);
    assert.match((await run({ url: 'example' }, 'url-parser')).error, /full address/);
  }),
  check('', 'query-string-builder', 'names the lines it leaves out', async (run) => {
    const result = await run({ input: 'a=1\nflag' });
    assert.equal(result.text, 'a=1');
    assert.match(result.content, /no "=": flag/);
  }),
  check('', 'git-command-builder', 'quotes each word of a field on its own', async (run) => {
    assert.equal((await run({ operation: 'Create branch', branch: 'feat/x origin/main' })).text, 'git switch -c feat/x origin/main');
    assert.equal((await run({ operation: 'Push', remote: '-u origin', branch: 'main --tags' })).text, 'git push -u origin main --tags');
  }),
];
