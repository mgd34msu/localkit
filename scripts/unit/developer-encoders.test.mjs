import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { parseAllDocuments } from 'yaml';
import { formatXML, minifyCSS, minifyHTML, minifySQL } from '../../src/shared/code-format.js';
import { displayWidth } from '../../src/shared/words.js';
import { tools } from '../../src/tools/developer.js';

const run = async (id, values = {}) => {
  const fields = Object.fromEntries(tools[id].fields.map((field) => [field.id, field.type === 'files' ? [] : field.value]));
  const result = await tools[id].run({ ...fields, ...values });
  return typeof result === 'string' ? { text: result } : result;
};
const text = async (id, values) => (await run(id, values)).text;
const has = (program) => spawnSync(program, ['--version'], { timeout: 20000 }).status === 0;

test('LK-158 every form of escape decodes, and encoding is the opposite of decoding', async () => {
  const sample = 'A é € 中 😀 \u0000 \n \u{10ffff}';
  const encoded = await text('code-point-converter', { mode: 'Encode', input: sample });
  const points = encoded.split(' ').map((code) => code.slice(2));
  for (const input of [encoded, points.map((hex) => `\\u{${hex}}`).join(''), points.map((hex) => '\\U' + hex.padStart(8, '0')).join(''), points.join(', '),
    Array.from({ length: sample.length }, (_, i) => '\\u' + sample.charCodeAt(i).toString(16).padStart(4, '0')).join('')])
    assert.equal(await text('code-point-converter', { mode: 'Decode', input }), sample, input);
  for (const input of ['\\uD800', 'D800 U+0041', '\\uDC00\\uD800', '110000', 'U+', '\\u{}', '41 zz']) await assert.rejects(run('code-point-converter', { mode: 'Decode', input }), input);
});

test('LK-158 text beside an escape stays text and is never read as a code point', async () => {
  const decode = (input) => run('code-point-converter', { mode: 'Decode', input });
  for (const [input, output] of [['caf\\u00e9', 'café'], ['\\u0062ad', 'bad'], ['\\u00e9e', 'ée'], ['cr\\u00e9\\u00e9', 'créé'], ['D\\u00e9j\\u00e0 bad', 'Déjà bad'], ['\\u{41}bad', 'Abad'], ['41\\u0042', '41B'],
    ['a \\\\u0041 \\u0042\\n', 'a \\\\u0041 B\\n'], ['"a" and "\\u0062"', '"a" and "b"'], ["'caf\\u00e9'", 'café'], ['\\u0041 42 0x43U+44', 'ABCD']])
    assert.equal((await decode(input)).text, output, input);
  assert.deepEqual(await decode('\\u1F600'), { text: '😀', note: '\\u1F600 was read as the one code point U+1F600. In source code \\u takes four digits, so there it means \\u1F60 followed by 0.' });
  const long = await decode('I\\u2019d say \\u1F600');
  assert.equal(long.text, 'I’d say \u1f600');
  assert.match(long.note, /the d after it is kept as text.* the 0 after it/);
  assert.match((await decode('\\u00e9 bad')).note, /bad was read as the code point U\+0BAD/);
  for (const input of ['4z', '41\\', 'U+0041bad', 'bad\\n', '\\uD83D x']) await assert.rejects(decode(input), input);
});

test('LK-161 YAML formatting keeps the values, comments and documents of a file', async () => {
  const input = [
    '# top', 'anchors: &a {x: 1.10, y: [0x1F, 0o17, +5, -0, .NaN, 1e400, 0.12345678901234567890]} # end', 'copy: *a', 'text: |+', '  kept', '', 'quoted: "007"', 'plain: 007', 'flag: True', 'none: ~', 'empty:',
    '---', '# second', '- !!set {a: null}', '- !Ref name', '---', '',
  ].join('\n');
  const output = await text('yaml-formatter', { input });
  const read = (source) => parseAllDocuments(source, { intAsBigInt: true }).map((document) => document.toJS());
  assert.deepEqual(read(output), read(input));
  for (const kept of ['# top', '# end', '# second', 'x: 1.10', '0x1F', '0o17', '+5', '-0', '1e400', '0.12345678901234567890', 'plain: 007', 'quoted: "007"', 'flag: True', 'none: ~', '&a', '*a', '!Ref name'])
    assert.ok(output.includes(kept), kept);
  assert.equal(await text('yaml-formatter', { input: output }), output);
  const dated = '%YAML 1.1\n---\nt: 2001-12-14t21:59:43.10-05:00\n';
  assert.equal(await text('yaml-formatter', { input: dated }), dated);
  assert.equal(await text('yaml-formatter', { input: '' }), '');
  assert.equal(await text('yaml-formatter', { input: '# only a note\n\n' }), '# only a note\n');
  assert.equal(await text('yaml-json', { input: '' }), 'null');
  assert.equal(await text('yaml-json', { input: 'a: 1\n---\n' }), '{\n  "a": 1\n}');
  await assert.rejects(run('yaml-formatter', { input: 'a: 1\n---\nb: 1\nb: 2\n' }), /Map keys must be unique at line 4/);
});

test('LK-161 a comment written further left than a block stays outside it', async () => {
  for (const input of [
    'services:\n  db:\n    ports:\n      - 5432\n      # db port\n\n# volumes\nvolumes:\n  data: {}\n',
    'a:\n  b:\n    c: 1\n    # c end\n  # about d\n  d: 2\n# about e\ne: 3\n',
    '- a:\n    b: 1\n    # end a\n# second\n- c: 2\n',
    'a:\n  # first\n  b: 1\n  # end\n# last of the file\n',
    'a:\n  b: |\n    text\n    # not a comment\n# top\nc: 2\n',
  ]) assert.equal(await text('yaml-formatter', { input }), input);
  // A list in the same column as its name: a comment in that column is about the next name.
  assert.equal(await text('yaml-formatter', { input: 'a:\n- 1\n# about b\nb: 2\n' }), 'a:\n  - 1\n# about b\nb: 2\n');
  const many = 'a:\n  b: 1\n' + '# x\n'.repeat(150000) + 'c: 1\n';
  assert.equal(await text('yaml-formatter', { input: many }), many);
});

const read = (source) => {
  const documents = parseAllDocuments(source);
  for (const document of documents) assert.deepEqual(document.errors, [], source);
  return documents.map((document) => document.toJS());
};
const comments = (source) => (source.match(/# \w+/g) || []).sort();

test('LK-161 a comment in front of an empty last item leaves the item in its list', async () => {
  for (const input of [
    'a:\n  - x\n# note\n  -\nb: 1\n', 'a:\n  - x\n# note\n  -\n', 'a:\n- x\n# note\n-\n', '- - x\n# note\n  -\n- 2\n', 'a:\n- x\n# note\n- \n# more\nb: 1\n',
    'a:\n  x: 1\n# note\n  ? \nb: 1\n', '- a:\n    x: 1\n# note\n  ? \n- 2\n', 'a:\n  - x\n  -\n# note\nb: 1\n', 'a:\n  - x\n  - # same\n# note\nb: 1\n',
    'a:\n  - x\n  - &q\n# note\nb: 1\n', 'a:\n  - x\n  - !!str\n# note\nb: 1\n', 'a:\n  x: 1\n  ? \n# note\nb: 1\n', 'a:\n  - x\n  - \n\n# note\nb: 1\n',
  ]) {
    const output = await text('yaml-formatter', { input });
    assert.deepEqual(read(output), read(input), input);
    assert.deepEqual(comments(output), comments(input), input);
  }
  // A comment behind the empty item is still moved out of the list.
  assert.match(await text('yaml-formatter', { input: 'a:\n  - x\n  -\n# note\nb: 1\n' }), /\n# note\nb: 1\n$/);
  // An empty key stays a null key, in a form that other readers accept too.
  assert.equal(await text('yaml-formatter', { input: ': 1\nb: 2\n' }), '~: 1\nb: 2\n');
});

test('LK-161 %YAML and %TAG lines stay where they were typed', async () => {
  const unity = '%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n--- !u!1 &100000\nGameObject:\n  m_Name: Cube\n--- !u!4 &400000\nTransform:\n  m_Father: {fileID: 0}\n';
  const formatted = await text('yaml-formatter', { input: unity });
  assert.equal(formatted, '%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n--- !u!1 &100000\nGameObject:\n  m_Name: Cube\n--- !u!4 &400000\nTransform:\n  m_Father:\n    fileID: 0\n');
  assert.equal(await text('yaml-formatter', { input: formatted }), formatted);
  for (const input of [
    '--- !ruby/object:Point\nx: 1\n', '--- &all\na: 1\n--- !set\n? a\n',
    '%YAML 1.1\n---\na: yes\n---\nb: no\n', '%YAML 1.1\n---\na: yes\n...\n%YAML 1.1\n---\nb: no\n', '%YAML 1.1\n---\na: yes\n...\n---\nb: no\n',
    '%YAML 1.2\n---\na: 1\n---\nb: 2\n', 'a: 1\n...\n%YAML 1.1\n---\nb: 2\n', '%YAML 1.1\n---\na: 1\n---\n# two\nb: 2\n',
    // A %TAG line that only a later document uses.
    '%YAML 1.1\n%TAG !u! tag:x$&y:\n---\na: 1\n---\n!u!5 x\n',
  ]) assert.equal(await text('yaml-formatter', { input }), input);
});

test('LK-161 a block text that is a whole document is written indented', async () => {
  // Without the indentation other readers, libyaml and PyYAML among them, do not get the text back.
  for (const input of ['|\n  text\n', '|-\n  a\n  b\n', '|+\n  a\n\n\n', '>2\n    lead\n  b\n'])
    assert.equal(await text('yaml-formatter', { input }), input);
  assert.equal(await text('yaml-formatter', { input: '--- |\n  one\n---\n>\n  two\n' }), '---\n|\n  one\n---\n>\n  two\n');
});

test('LK-161 a comment behind the "|" or ">" of an empty block text does not become the text', async () => {
  for (const input of [
    'data:\n  before.sh: | # to be written\n  run.sh: |\n    echo hi\n', 'a:\n  x: | # later\n  y: 1\n', 'a: |- # t\nb: 1\n', 'a: > # t\n\nb: 1\n', 'a: >+ # t\nb: 1\n',
    '- | # c\n- 1\n', '--- |- # t\n--- no\n', 'k: &a !!str | # t\nl: *a\n', 'k: !!binary | # t\nl: 1\n', '? | # t\n: v\n',
  ]) {
    const output = await text('yaml-formatter', { input });
    assert.deepEqual(read(output), read(input), input);
    assert.deepEqual(comments(output), comments(input), input);
  }
  assert.equal(await text('yaml-formatter', { input: 'a: | # note\nb: 1\n' }), 'a: "" # note\nb: 1\n');
  // A root text of blank lines only, with a comment at the margin behind it.
  const input = '--- >2\n\n# hash\n--- x\n';
  assert.deepEqual(read(await text('yaml-formatter', { input })), read(input));
});

test('LK-161 a tag that does not fit its content leaves the content as it was', async () => {
  for (const [input, output] of [
    ['!!str {a: 1}\n', '!!str\na: 1\n'], ['k0: !!str\n k0: yes\n', 'k0: !!str\n  k0: yes\n'], ['- !!str\n  - x\n', '- !!str\n  - x\n'], ['!!str []\n', '!!str []\n'],
    ['a: !!int {b: 1}\n', 'a: !!int\n  b: 1\n'], ['a: !!bool [true]\n', 'a: !!bool\n  - true\n'], ['a: !!null {b: 1}\n', 'a: !!null\n  b: 1\n'], ['a: !!float {b: 1}\n', 'a: !!float\n  b: 1\n'],
    ['a: !!bool maybe\n', 'a: !!bool maybe\n'], ['a: !!null x\n', 'a: !!null x\n'], ['a: !!int "x: y"\n', 'a: !!int "x: y"\n'], ['a: !!merge x\n', 'a: !!merge x\n'],
    ['a: !!binary "%%%"\n', 'a: !!binary "%%%"\n'], ['a: !!binary aGVsbG8=\n', 'a: !!binary aGVsbG8=\n'], ['a: !!timestamp 2001-12-14 21:59:43.10 -5\n', 'a: !!timestamp 2001-12-14 21:59:43.10 -5\n'],
  ]) assert.equal(await text('yaml-formatter', { input }), output, input);
});

test('LK-519 every Morse sign decodes to the character it was made from', async () => {
  const signs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,?\'!/()&:;=+-_"$@É';
  const code = await text('morse-code', { mode: 'Encode', input: signs });
  assert.equal(new Set(code.split(' ')).size, signs.length);
  assert.equal(await text('morse-code', { mode: 'Decode', input: code }), signs);
  assert.equal(await text('morse-code', { mode: 'Encode', input: '“Hi” – ok…' }), await text('morse-code', { mode: 'Encode', input: '"Hi" - ok...' }));
  assert.match((await run('morse-code', { mode: 'Encode', input: 'añ% b' })).note, /no sign for ñ %\. They are left out/);
});

test('LK-520 the query starts at the first "?" only behind an address', async () => {
  const rows = async (input) => (await run('query-string-parser', { input })).table.rows;
  assert.deepEqual(await rows('a=1&b=https://x.com/?q=1'), [['a', '1'], ['b', 'https://x.com/?q=1']]);
  assert.deepEqual(await rows('https://x.test/p?a=1#h\n'), [['a', '1']]);
  assert.deepEqual(await rows('/search?q=a?b'), [['q', 'a?b']]);
  assert.deepEqual(await rows('localhost:3000/a=b?x=1'), [['x', '1']]);
  assert.deepEqual(await rows('https://x.test/p'), []);
  const built = await run('query-string-builder', { input: 'a=1 & 2\n\nflag\nb=' });
  assert.equal(built.text, 'a=1+%26+2&b=');
  assert.match(built.note, /no "=": flag\./);
  assert.deepEqual(await rows(built.text), [['a', '1 & 2'], ['b', '']]);
});

test('LK-521 LK-877 request code for HEAD, a GET body and an empty header', async () => {
  const request = { url: 'http://h/', headers: 'X-Empty:', body: 'a=1' };
  assert.equal(await text('curl-generator', { ...request, method: 'HEAD' }), "curl --head 'http://h/' -H 'X-Empty;'");
  assert.equal(await text('httpie-generator', { ...request, method: 'HEAD', body: '' }), "http HEAD 'http://h/' 'X-Empty;'");
  for (const method of ['GET', 'HEAD']) {
    const result = await run('fetch-generator', { ...request, method });
    assert.doesNotMatch(result.text, /"body"/);
    assert.match(result.note, /left out/);
  }
  assert.match(await text('fetch-generator', { ...request, method: 'POST' }), /"body": "a=1"/);
});

test('LK-522 minified SQL returns the same rows from SQLite', { skip: !has('sqlite3') }, () => {
  const sql = [
    "CREATE TABLE [my   table] (`a  b` TEXT, \"c  d\" TEXT);", "INSERT INTO [my   table] VALUES ('x  y', 'it''s\n   here'), ('a\\', '--  no /* comment */');",
    "SELECT 'one'", "  'two', `a  b`,   \"c  d\" -- note '", 'FROM [my   table] /* a   /* b */', 'WHERE 1 --1', '   = 1;', "SELECT   'a # b',  x'41' , 1 -", '- 1', ';',
  ].join('\n');
  const rows = (source) => spawnSync('sqlite3', [':memory:'], { input: source, encoding: 'utf8', timeout: 20000 });
  const before = rows(sql);
  assert.equal(before.stderr, '');
  for (const dialect of ['sql', 'sqlite']) {
    const after = rows(minifySQL(sql, dialect));
    assert.deepEqual([after.stderr, after.stdout], ['', before.stdout], dialect);
  }
});

test('LK-522 comments, quotes and client commands of each dialect', () => {
  for (const [input, output, dialect] of [
    ['a #  it\'s\n  , b', "a #  it's\n, b", 'sql'], ['a   # c\n  b', 'a # c\nb', 'bigquery'], ['SELECT  #tmp  FROM  t', 'SELECT #tmp FROM t', 'tsql'],
    ["E'a\\'  b'   ,  1", "E'a\\'  b' , 1", 'postgresql'], ['/*  /* */  it\'s */   SELECT  \'a  b\'', "/*  /* */  it's */ SELECT 'a  b'", 'postgresql'],
    ['$x$  it\'s  $x$   ,  1', "$x$  it's  $x$ , 1", 'sql'], ['"a\\"  b"   , 1', '"a\\"  b" , 1', 'mysql'], ["'''a  '  b'''   , 1", "'''a  '  b''' , 1", 'bigquery'],
    ["SELECT 'a'\n  'b'", "SELECT 'a'\n'b'", 'postgresql'], ["SELECT  'open  quote", "SELECT 'open  quote", 'sql'], ['a\u00a0b   c', 'a\u00a0b c', 'sql'],
    ['DELIMITER $$\nSELECT   1$$\nDELIMITER ;', 'DELIMITER $$\nSELECT 1$$\nDELIMITER ;', 'mysql'], ['.mode   csv\nSELECT   1;', '.mode csv\nSELECT 1;', 'sqlite'],
  ]) assert.equal(minifySQL(input, dialect), output, input);
});

test('LK-522 the rows of COPY ... FROM stdin stay as they are', () => {
  const rows = '1\ttwo  three\t \n2\tit\'s  "a"\t\\N\n3\t-- no   comment /* x\n\n\\.\n';
  for (const dialect of ['sql', 'postgresql']) {
    assert.equal(minifySQL(`--  dump\nCOPY public.t (a,   "copy")   FROM stdin;\n${rows}\n\nSELECT   1;\ncopy u from STDIN with (delimiter ';');\n5;a  b\n\\.\nSELECT   2;\n`, dialect),
      `--  dump\nCOPY public.t (a, "copy") FROM stdin;\n${rows}SELECT 1; copy u from STDIN with (delimiter ';');\n5;a  b\n\\.\nSELECT 2;`);
    // Without the line "\." everything after COPY counts as rows.
    assert.equal(minifySQL('COPY t FROM stdin;\n1\ta  b', dialect), 'COPY t FROM stdin;\n1\ta  b');
    // In a quoted text or a comment the words start nothing.
    assert.equal(minifySQL("SELECT   'COPY t FROM stdin;\n  x\n\\.\n'  ,  1;", dialect), "SELECT 'COPY t FROM stdin;\n  x\n\\.\n' , 1;");
    assert.equal(minifySQL('/*\nCOPY t FROM stdin;\n*/\nSELECT   1;', dialect), '/*\nCOPY t FROM stdin;\n*/ SELECT 1;');
    // psql's \copy needs no semicolon.
    for (const start of ['\\copy t FROM stdin', '\\copy public."my t" (a, b) from STDIN with (format csv)', '\\copy t from stdin;'])
      assert.equal(minifySQL(`SELECT   1;\n${start}\n${rows}SELECT   2;`, dialect), `SELECT 1;\n${start}\n${rows}SELECT 2;`);
    // The line may end in a quoted text or in a comment: only the place of the words counts.
    for (const start of ["\\copy t FROM stdin DELIMITER ','", "\\copy t from stdin with csv quote '\"'", '\\copy t FROM stdin -- load'])
      assert.equal(minifySQL(`${start}\n${rows}SELECT   2;`, dialect), `${start}\n${rows}SELECT 2;`, start);
    assert.equal(minifySQL("\\copy (select 'from stdin') to 'x.csv'\nSELECT   1;", dialect), "\\copy (select 'from stdin') to 'x.csv'\nSELECT 1;");
    // With pstdin the rows do not come from the script, and a quoted text starts nothing.
    assert.equal(minifySQL('\\copy t FROM pstdin\nSELECT   1;', dialect), '\\copy t FROM pstdin\nSELECT 1;');
    assert.equal(minifySQL("SELECT '\n\\copy t from stdin\n  x   y'  ,  1;", dialect), "SELECT '\n\\copy t from stdin\n  x   y' , 1;");
  }
});

test('LK-524 formatting XML changes only the space between elements', () => {
  const input = '\ufeff<?xml version=\'1.0\'?>\r\n<a  xmlns:p = "u" ><!-- c --><p:b   k="1  >  2" />\r\n<c> </c><d>\u00a0<e/></d><f><![CDATA[ ]]><g/></f><h xml:space="preserve"><i> <j/> </i></h></a>';
  const output = formatXML(input);
  assert.equal(output, ["<?xml version='1.0'?>", '<a xmlns:p="u">', '  <!-- c -->', '  <p:b k="1  >  2"/>', '  <c> </c>', '  <d>\u00a0<e/></d>', '  <f><![CDATA[ ]]><g/></f>', '  <h xml:space="preserve"><i> <j/> </i></h>', '</a>'].join('\n'));
  assert.equal(formatXML(output), output);
});

test('LK-525 the CSS minifier removes only space that has no meaning', () => {
  for (const [input, output] of [
    ['.a :hover { x : y }', '.a :hover{x:y}'], ['div ::selection , .x :not( .y ) { }', 'div ::selection,.x :not( .y ){}'], ['a { b : c ; d: e }', 'a{b:c;d:e}'],
    ['.a/**/.b { }', '.a/**/.b{}'], ['a /* c */ b /* d */ { }', 'a b{}'], ['.\\31  .b { }', '.\\31  .b{}'], ['.a\\ { x: y }', '.a\\ {x:y}'],
    ['a::after { content: "  } : ;  " }', 'a::after{content:"  } : ;  "}'], ['a { b: url( x ) ; c: url(/*/  ) }', 'a{b:url( x );c:url(/*/  )}'],
    ['/* head */\n@media screen and (min-width: 1px) { .a :focus { } }', '@media screen and (min-width:1px){.a :focus{}}'],
  ]) assert.equal(minifyCSS(input), output, input);
});

test('LK-525 the line break after an unclosed CSS quote stays, and texts of any length are read', () => {
  for (const [input, output] of [
    ["a{color:red}\n// it's red\nb { color : blue }", "a{color:red}// it's red\nb{color:blue}"],
    ['a { x: "open\r\n  ; y : 1 }', 'a{x:"open\r\n;y:1}'],
    ["a{x:'open\n\n  ", "a{x:'open\n"],
    ['a{x:"one\\\r\ntwo" ; y:z}', 'a{x:"one\\\r\ntwo";y:z}'],
  ]) assert.equal(minifyCSS(input), output, JSON.stringify(input));
  const long = 'A'.repeat(1e7);
  for (const css of [`a{b:url(data:x,${long})}`, `a{b:"${long}"}`, `a{b:"${' '.repeat(1e5)}x"}`]) assert.equal(minifyCSS(css), css);
});

test('LK-883 the HTML minifier reads comments, tags and preserved blocks once', () => {
  for (const [input, output] of [
    ['<div a="<!--" b=\'</p> <\'>x</div> \n <p>y</p> z<!-- gone -->', '<div a="<!--" b=\'</p> <\'>x</div><p>y</p> z'],
    ['<pre><pre></pre> </p> <b></pre></p> <b>', '<pre><pre></pre> </p> <b></pre></p><b>'],
    ['<script><!--\nw("<script></p> <\\/script>")\n--></script><p></p> <i>', '<script><!--\nw("<script></p> <\\/script>")\n--></script><p></p><i>'],
    ['<script><!--w("<script></script>") </p> <b>--></script></p> <b>', '<script><!--w("<script></script>") </p> <b>--></script></p><b>'],
    ['<title><!-- text --></title><style>a::after{content:"<!--"}</style><!---->', '<title><!-- text --></title><style>a::after{content:"<!--"}</style>'],
    ['a < b </p> <!-- no end', 'a < b </p><!-- no end'],
  ]) assert.equal(minifyHTML(input), output, input);
});

test('LK-883 LK-524 long runs of space inside a text or a tag take no longer than other text', () => {
  const space = ' '.repeat(1e6);
  assert.equal(minifyHTML(`<p>${space}a `), `<p>${space}a`);
  assert.equal(formatXML(`<a${space}b="1"/>`), '<a b="1"/>');
  assert.equal(formatXML(`<a${' '.repeat(1e7)}/>`), '<a/>');
});

test('LK-874 days that exist are accepted and others are named', async () => {
  for (const value of ['2000-02-29', '2024/2/29', '12/31/2026', 'Sun, 01 Mar 2026 10:00:00 GMT', '']) await run('timestamp-converter', { value });
  for (const value of ['1900-02-29', '2026-06-31', 'Sept 31, 2026', '31-11-2026']) await assert.rejects(run('timestamp-converter', { value }), value);
});

test('LK-874 every form of date that the browser reads has its day checked', async () => {
  const forms = [
    (d, m, y) => `${y}-02-${d}`, (d, m, y) => `${y}-02-${d}T12:00:00+14:00`, (d, m, y) => `${y}-2-${d}`, (d, m, y) => `${y}-02-${d}T23:30:31Z`, (d, m, y) => `02/${d}/${y % 100}`, (d, m, y) => `2/${d}/${y}`, (d, m, y) => `02-${d}-${y}`,
    (d, m, y) => `${y} Feb ${d}`, (d, m, y) => `${y}-Feb-${d}`, (d, m, y) => `${y}Feb${d}`, (d, m, y) => `${d}-Feb-${y % 100}`, (d, m, y) => `Feb ${d}, ${y % 100}`, (d, m, y) => `Feb ${d} 10:00 ${y}`,
    (d, m, y) => `${d} February ${y} 10:30:29 GMT+0530`, (d, m, y) => `Mon, ${d} Feb ${y} 23:00:00 -1100`, (d, m, y) => `Feb.${d}.${y}`,
  ];
  for (const form of forms) {
    for (const [day, year] of [[28, 2026], [29, 2028]]) await run('timestamp-converter', { value: form(day, 2, year) });
    for (const [day, year] of [[29, 2026], [30, 2028], [31, 2030]]) await assert.rejects(run('timestamp-converter', { value: form(day, 2, year) }), new RegExp(`There is no ${day} February ${year}`), form(day, 2, year));
  }
  // Without a year the browser takes 2001, and a day of the month is still checked.
  for (const value of ['Feb 30', '2/30', '30 Feb 10:00', 'Apr 31']) await assert.rejects(run('timestamp-converter', { value }), /There is no .* 2001/, value);
  for (const value of ['Apr 30', '1/31/29', '2/28/31', '31 Dec 30', '2026-03-01T00:00:29', '2030-01-31', 'Mar 1 2031 10:31:30 GMT+0130']) await run('timestamp-converter', { value });
});

test('LK-875 removing every parameter removes the question mark', async () => {
  assert.equal(await text('url-cleaner', { url: 'https://e.com/p?utm_a=1&gclid=2#x' }), 'https://e.com/p#x');
  assert.equal(await text('url-cleaner', { url: 'HTTPS://E.com?' }), 'https://e.com/?');
});

test('LK-876 the branch of each kind of GitHub page', async () => {
  const branch = async (path) => (await run('github-url-parser', { url: 'https://github.com/o/r' + path })).stats;
  assert.deepEqual(await branch('/blob/dev/a/b.md'), { Owner: 'o', Repository: 'r', Branch: 'dev', Path: 'a/b.md' });
  for (const kind of ['tree', 'raw', 'blame', 'commits', 'commit']) assert.equal((await branch(`/${kind}/abc`)).Branch, 'abc');
  for (const path of ['/pull/5/files', '/issues', '/releases', '/releases/latest', '/actions/runs/1']) assert.equal((await branch(path)).Branch, '—', path);
  // Archive links and releases name a ref, which may hold slashes.
  for (const [path, name] of [['/zipball/main', 'main'], ['/tarball/v1', 'v1'], ['/zipball/feature/x', 'feature/x'], ['/tarball/refs/heads/a/b', 'a/b'], ['/releases/tag/pkg/v1', 'pkg/v1'],
    ['/releases/download/v2/app.zip', 'v2'], ['/archive/v1.0.zip', 'v1.0'], ['/archive/refs/heads/main.zip', 'main'], ['/archive/refs/tags/v1.tar.gz', 'v1']]) {
    const result = await run('github-url-parser', { url: 'https://github.com/o/r' + path });
    assert.equal(result.stats.Branch, name, path);
    assert.ok(result.text.endsWith(`/archive/${name}.zip`), path);
  }
});

test('LK-876 pages that edit or search a branch, and full ref names', async () => {
  const page = async (path) => run('github-url-parser', { url: 'https://github.com/o/r' + path });
  for (const kind of ['edit', 'new', 'find', 'delete', 'upload']) assert.equal((await page(`/${kind}/main/src`)).stats.Branch, 'main', kind);
  for (const [path, branch, file] of [['/raw/refs/heads/main/a.md', 'main', 'a.md'], ['/tree/refs/heads/main', 'main', '—'], ['/blob/refs/tags/v1/x', 'v1', 'x'], ['/tree/refs', 'refs', '—']]) {
    const result = await page(path);
    assert.deepEqual([result.stats.Branch, result.stats.Path], [branch, file], path);
    assert.match(result.text, new RegExp(`/archive/${branch}\\.zip`), path);
  }
});

test('LK-876 an archive link that ends in a file name keeps the ref in front of it', async () => {
  const branch = async (path) => (await run('github-url-parser', { url: 'https://github.com/o/r' + path })).stats.Branch;
  for (const [path, name] of [
    ['/archive/main/r-main.zip', 'main'], ['/archive/v1.0/r-1.0.tar.gz', 'v1.0'], ['/archive/refs/tags/v2.3/R-2.3.tar.gz', 'v2.3'], ['/archive/0a1b2c3d4e/r-0a1b2c3.tar.gz', '0a1b2c3d4e'],
    ['/archive/feature/x/r-feature-x.zip', 'feature/x'],
    // A branch whose last part starts like the repository.
    ['/archive/refs/heads/fix/r-server.zip', 'fix/r-server'], ['/archive/fix/r-server.tar.gz', 'fix/r-server'], ['/archive/r-2.0.zip', 'r-2.0'],
  ]) {
    const result = await run('github-url-parser', { url: 'https://github.com/o/r' + path });
    assert.equal(await branch(path), name, path);
    assert.ok(result.text.endsWith(`/archive/${name}.zip`), path);
  }
});

test('LK-878 every registered status code has its name', async () => {
  const rows = (await run('http-status', { query: '' })).table.rows;
  assert.deepEqual(rows.map((row) => Number(row[0])), [100, 101, 102, 103, 200, 201, 202, 203, 204, 205, 206, 207, 208, 226, 300, 301, 302, 303, 304, 305, 307, 308, 400, 401, 402, 403, 404, 405, 406, 407, 408, 409, 410, 411, 412, 413, 414, 415, 416, 417, 418, 421, 422, 423, 424, 425, 426, 428, 429, 431, 451, 500, 501, 502, 503, 504, 505, 506, 507, 508, 510, 511]);
});

test('LK-879 git accepts every suggested branch name', { skip: !has('git') }, async () => {
  for (const title of ['Добавить вход', '日本語の修正', "Don't crash: a..b @{1} ~^:?*[\\ .lock", 'हिन्दी ชื่อ עברית', 'x'.repeat(400), 'б'.repeat(200) + ' в', '👍 ship it.lock']) {
    const name = await text('git-branch-name', { title });
    assert.equal(spawnSync('git', ['check-ref-format', '--branch', name], { timeout: 20000 }).status, 0, name);
    assert.ok(Buffer.byteLength(name.split('/')[1]) <= 240, name);
  }
});

test('LK-880 comparing with something that is no version says so', async () => {
  await assert.rejects(run('semver-calculator', { action: 'Compare', other: 'x' }), /second version/);
  assert.equal(await text('semver-calculator', { action: 'Satisfies range', other: '~1.2' }), 'true');
});

test('LK-881 widths of marks, joined emoji and wide characters', () => {
  assert.deepEqual(['abc', '中文', 'e\u0301', '👨‍👩‍👧', '🇺🇸', 'ｱ', 'Ａ', '한', 'हि', ''].map(displayWidth), [3, 4, 1, 2, 2, 1, 2, 2, 2, 0]);
});

test('LK-881 a cell with very many lines', async () => {
  const table = await text('ascii-table', { input: 'a,"' + 'l\n'.repeat(150000) });
  assert.equal(table.split('\n').length, 150004);
});

test('LK-882 every mode converts there and back', async () => {
  for (let mode = 0; mode < 0o10000; mode++) {
    const octal = mode.toString(8).padStart(4, '0');
    const { Symbolic } = (await run('chmod-calculator', { mode: octal })).stats;
    assert.equal((await run('chmod-calculator', { mode: Symbolic })).stats.Octal.padStart(4, '0'), octal);
  }
});

test('broken input to a decoder is described in plain words', async () => {
  for (const input of ['%%%', 'a', 'ab=cd']) await assert.rejects(run('base64-decode', { input }), /not valid Base64/);
  await assert.rejects(run('url-decoder', { input: '100%' }), /not valid percent encoding/);
  assert.equal(await text('base64-decode', { input: 'data:text/plain;charset=utf-8;base64,w6k=' }), 'é');
  assert.equal(await text('base64-decode', { input: 'data:,100%25+é%' }), '100%+é%');
  assert.equal(await text('base64-decode', { input: 'DATA:;BASE64,YWJj' }), 'abc');
});

test('a Git field with more than one word gives more than one argument', async () => {
  assert.equal(await text('git-command-builder', { operation: 'Switch branch', branch: ' - ' }), 'git switch -');
  assert.equal(await text('git-command-builder', { operation: 'Push', remote: '"-u" origin', branch: 'a;b' }), "git push -u origin 'a;b'");
  assert.equal(await text('git-command-builder', { operation: 'Pull', remote: '"my remote"', branch: '' }), "git pull 'my remote'");
});
