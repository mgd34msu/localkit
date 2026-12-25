import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tools } from '../../src/tools/devkit.js';
import { explainTeXError, jobName, mainFile, missingNote, wantedFiles } from '../../src/shared/tex.js';
import { processorTime } from './processor-time.mjs';

async function run(id, values = {}) {
  const tool = tools[id];
  const defaults = Object.fromEntries(tool.fields.map((field) => [field.id, field.type === 'files' ? [] : field.value]));
  return tool.run({ ...defaults, ...values }, {});
}
const xml = async (input, values) => {
  const result = await run('json-to-xml', { input, ...values });
  return { body: result.text.split('\n').slice(1).join('\n').trim(), note: result.note };
};

test('LK-168 lists get one root element and <item> elements', async () => {
  const users = await xml('{"users":[{"name":"Ada"},{"name":"Bob"}]}');
  assert.equal(users.body, '<root>\n  <users>\n    <name>Ada</name>\n  </users>\n  <users>\n    <name>Bob</name>\n  </users>\n</root>');
  assert.equal((await xml('[1,2]')).body, '<root>\n  <item>1</item>\n  <item>2</item>\n</root>');
  assert.equal((await xml('[[1,2],[3]]')).body, '<root>\n  <item>\n    <item>1</item>\n    <item>2</item>\n  </item>\n  <item>\n    <item>3</item>\n  </item>\n</root>');
  assert.equal((await xml('{"x":[[1],[]]}')).body, '<root>\n  <x>\n    <item>1</item>\n  </x>\n  <x></x>\n</root>');
  for (const input of ['[]', '{"list":[]}']) {
    const empty = await xml(input);
    assert.equal(empty.body, '<root></root>');
    assert.match(empty.note, /no empty list/);
  }
  assert.equal((await xml('{"person":{"@id":"1","name":"Ada"}}')).body, '<person id="1">\n  <name>Ada</name>\n</person>');
});

test('LK-168 keys that are not XML names are changed and listed', async () => {
  const { body, note } = await xml('{"first name":"Ada","1st":2,"a&b":3,"first_name":"y","@my attr":"v"}');
  assert.equal(body, '<root my_attr="v">\n  <first_name_2>Ada</first_name_2>\n  <_1st>2</_1st>\n  <a_b>3</a_b>\n  <first_name>y</first_name>\n</root>');
  for (const part of ['"first name" to first_name_2', '"1st" to _1st', '"a&b" to a_b', '"my attr" to my_attr']) assert.ok(note.includes(part), note);
  assert.equal((await xml('[1]', { root: 'my root' })).body, '<my_root>\n  <item>1</item>\n</my_root>');
  // A prefix stays where the document declares it.
  const soap = await xml('{"soap:Envelope":{"@xmlns:soap":"http://x","soap:Body":{"a:b":1}}}');
  assert.equal(soap.body, '<soap:Envelope xmlns:soap="http://x">\n  <soap:Body>\n    <a_b>1</a_b>\n  </soap:Body>\n</soap:Envelope>');
  assert.equal((await xml('{"名前":"値","ключ":1}')).note, undefined);
});

test('LK-168 a prefix counts only where every element of the name declares it', async () => {
  assert.equal((await xml('{"a":{"p:b":[{"@xmlns:p":"u"},{"x":1}]}}')).body, '<a>\n  <p_b xmlns:p="u"></p_b>\n  <p_b>\n    <x>1</x>\n  </p_b>\n</a>');
  assert.equal((await xml('{"a":{"p:b":[{"@xmlns:p":"u"},{"@xmlns:p":"v"}]}}')).body, '<a>\n  <p:b xmlns:p="u"></p:b>\n  <p:b xmlns:p="v"></p:b>\n</a>');
});

test('LK-168 declarations and attributes that parsers refuse are written under other names', async () => {
  for (const [input, body] of [
    ['{"a":{"@xmlns:p":"","p:b":1}}', '<a xmlns_p="">\n  <p_b>1</p_b>\n</a>'],
    ['{"@xmlns:xmlns":"u"}', '<root xmlns_xmlns="u"></root>'],
    ['{"@xmlns:xml":"u"}', '<root xmlns_xml="u"></root>'],
    ['{"@xmlns:p":"http://www.w3.org/XML/1998/namespace"}', '<root xmlns_p="http://www.w3.org/XML/1998/namespace"></root>'],
    ['{"a":{"@xmlns":"http://www.w3.org/2000/xmlns/"}}', '<a _xmlns="http://www.w3.org/2000/xmlns/"></a>'],
    ['{"@xmlns:p":"u","@xmlns:q":"u","@p:a":1,"@q:a":2}', '<root xmlns:p="u" xmlns:q="u" p:a="1" q_a="2"></root>'],
  ]) {
    const result = await xml(input);
    assert.equal(result.body, body, input);
    assert.match(result.note, /so they were changed/, input);
  }
  // What parsers accept stays as typed.
  for (const input of ['{"@xmlns":""}', '{"@xmlns:xml":"http://www.w3.org/XML/1998/namespace","@xml:lang":"en"}', '{"@xmlns:p":"u","@xmlns:q":"v","@p:a":1,"@q:a":2}']) assert.equal((await xml(input)).note, undefined, input);
});

test('LK-168 thousands of keys that become one name are numbered without delay', async () => {
  const keys = Array.from({ length: 20000 }, (_, i) => [String.fromCodePoint(0x20000 + i), i]);
  const start = processorTime();
  const { body } = await xml(JSON.stringify({ r: Object.fromEntries(keys) }));
  assert.ok(processorTime() - start < 8000);
  assert.ok(body.includes('<_>0</_>') && body.includes('<__20000>19999</__20000>'), body.slice(0, 200));
});

test('LK-168 values keep line breaks and digits, and impossible ones are refused', async () => {
  const { body } = await xml('{"r":{"@a":"x\\ny\\t","t":"1\\r\\n2 <&>","n":[1.50,12345678901234567890,0.12345678901234567890,1e3]}}');
  assert.equal(body, '<r a="x&#10;y&#9;">\n  <t>1&#13;\n2 &lt;&amp;&gt;</t>\n  <n>1.50</n>\n  <n>12345678901234567890</n>\n  <n>0.12345678901234567890</n>\n  <n>1e3</n>\n</r>');
  await assert.rejects(xml('{"a":{"b":"\\u0001"}}'), /U\+0001, found in a\.b/);
  await assert.rejects(xml('{"a":"\\ud800"}'), /U\+D800/);
  await assert.rejects(xml('{"a":{"@b":{"c":1}}}'), /holds an object or a list/);
});

test('LK-541 schema.jsonld is JSON, and the snippet cannot be ended early', async () => {
  const description = 'Close a </script> tag <!-- safely';
  for (const schemaType of ['WebSite', 'FAQPage', 'BreadcrumbList']) {
    const result = await run('og-schemas', { schemaType, name: 'How </script> works', description });
    const [file] = result.files;
    assert.equal(file.blob.type, 'application/ld+json');
    const data = JSON.parse(await file.blob.text());
    assert.equal(data['@type'], schemaType);
    assert.equal(data.description, description);
    const inside = result.text.match(/^<script type="application\/ld\+json">\n([^]*)\n<\/script>$/)[1];
    assert.ok(!inside.includes('<'), inside);
    assert.deepEqual(JSON.parse(inside), data);
  }
});

const bing = (address) => 'https://www.bing.com/ck/a?!&&p=x&u=a1' + Buffer.from(address).toString('base64url') + '&ntb=1';
const unwrap = async (input) => (await run('safelink-decoder', { input })).text.split('\n→ ').slice(1);

test('LK-542 Bing links keep percent codes and accented characters', async () => {
  for (const address of [
    'https://shop.example/s?q=tom%26jerry&page=2', 'https://example.com/a?next=https%3A%2F%2Fa.example%2F%3Fx%3D1%26y%3D2',
    'https://example.com/é/日本?b=c%20d', 'https://example.com/100%', 'https://example.com/100%25', '/videos/search?q=a%20b',
  ]) assert.deepEqual(await unwrap(bing(address)), [address]);
  assert.deepEqual(await unwrap(bing('https%3A%2F%2Fexample.com%2F')), ['https://example.com/']);
  assert.deepEqual(await unwrap('https://www.bing.com/ck/a?u=a1!!!'), []);
});

test('LK-542 Google links of other countries are unwrapped, look-alike hosts are not', async () => {
  for (const host of ['www.google.com', 'google.de', 'www.google.co.uk', 'google.com.br']) assert.deepEqual(await unwrap(`https://${host}/url?q=https%3A%2F%2Fexample.com%2F`), ['https://example.com/'], host);
  assert.deepEqual(await unwrap('https://notgoogle.com/url?q=https%3A%2F%2Fexample.com%2F'), []);
});

test('LK-543 YAML to TOML keeps long numbers, decimals and names each key it leaves out', async () => {
  const result = await run('yaml-to-toml', { input: '# c\nid: 1234567890123456789\nbig: 12345678901234567890\na: null\nb: 1.0\nc: -0.0\nn: 1 # d\no: {x: ~}\n' });
  assert.equal(result.text, 'id = 1234567890123456789\nbig = "12345678901234567890"\nb = 1.0\nc = -0.0\nn = 1\n\n[o]\n');
  assert.match(result.note, /left out: a, o\.x\..*as text: big\..*2 comments were left out/);
  assert.equal((await run('yaml-to-toml', { input: 'a: !!set {x: null, y: null}\n---\n' })).text, 'a = [ "x", "y" ]\n');
  for (const input of ['', '# only a note', '- 1', 'just text', 'null']) await assert.rejects(run('yaml-to-toml', { input }), /Enter YAML with names and values/, input);
  await assert.rejects(run('yaml-to-toml', { input: 'a: 1\n---\nb: 2' }), /2 documents/);
  await assert.rejects(run('yaml-to-toml', { input: 'a: [1, null]' }), /TOML has no null.*list a/);
  await assert.rejects(run('yaml-to-toml', { input: 'a: &x {b: *x}' }), /contains it/);
});

test('LK-543 TOML to YAML keeps decimals and every digit of a time, and refuses days that do not exist', async () => {
  const result = await run('toml-to-yaml', { input: 'a = 1.0 # c\nb = -0.0\nc = 1e21\ni = 1\ns = "1.0"\nd = 2003-02-28\nt = 2024-01-31t10:11:12.123456z\nu = 2024-01-31 10:11:12.000001+02:00\nv = 07:32:00.999999\nw = "07:32:00.999999"' });
  assert.equal(result.text, 'a: 1.0\nb: -0.0\nc: 1.0e+21\ni: 1\ns: "1.0"\nd: 2003-02-28\nt: 2024-01-31T10:11:12.123456Z\nu: 2024-01-31T10:11:12.000001+02:00\nv: "07:32:00.999999"\nw: "07:32:00.999999"\n');
  assert.equal(result.note, '1 comment was left out.');
  for (const day of ['2003-02-30', '2023-02-29T10:00:00.123456Z']) await assert.rejects(run('toml-to-yaml', { input: 'd = ' + day }), /does not exist/, day);
});

test('LK-543 TOML to YAML is read the same by YAML 1.1 readers', async () => {
  const out = (await run('toml-to-yaml', { input: 'yes = "yes"\non = "off"\nat = 07:32:00.000001\ne = 5e22\ns = 1e-7\nbig = 1e300' })).text;
  assert.equal(out, '"yes": "yes"\n"on": "off"\nat: "07:32:00.000001"\ne: 5.0e+22\ns: 1.0e-7\nbig: 1.0e+300\n');
  assert.equal((await run('toml-to-yaml', { input: 'd = 2024-01-31\nt = 2024-01-31T10:11:12Z\nat = [07:32:00]\ns = "2024-01-31"' })).text,
    'd: 2024-01-31\nt: 2024-01-31T10:11:12.000Z\nat:\n  - "07:32:00.000"\ns: "2024-01-31"\n');
});

test('LK-543 the outline reads files with several documents', async () => {
  assert.equal((await run('yaml-outline', { input: 'a: 1\n---\nb: |\n  x\n  y\n---\n' })).text, 'document 1\na: 1\ndocument 2\nb: "x\\ny\\n"');
  assert.equal((await run('yaml-outline', { input: 'a: &x {b: *x}' })).text, 'a\n  b: (refers to itself)');
  assert.equal((await run('yaml-outline', { input: '' })).text, 'document: null');
});

const dumped = async (input, values) => (await run('hexdump-viewer', { input, mode: 'Hex bytes', ...values })).text.split('\n').map((row) => row.slice(10, row.indexOf('|')).trim()).join(' ');

test('LK-544 Hex Dump reads 0x and \\x prefixes and refuses other text', async () => {
  for (const [input, bytes] of [
    ['0xDE 0xAD', 'de ad'], ['0x48, 0x65, 0x6c', '48 65 6c'], ['{ 0x1, 0xff };', '01 ff'], ['\\xde\\xAD\\x0', 'de ad 00'], ['de:ad-BE_ef', 'de ad be ef'],
    ['deadbeef', 'de ad be ef'], ['0xDEADBEEF', 'de ad be ef'], ['4865\n6c6c 6f', '48 65 6c 6c 6f'], ['[0x48,0x65]', '48 65'], ['0x410x42', null], ['41 42 zz', null],
    ['4 1', null], ['48 6 5', null], ['\\x41BC', null], ['0x', null], ['  ', null],
  ]) {
    if (bytes === null) await assert.rejects(dumped(input), /hex|odd|two digits/i, input);
    else assert.equal(await dumped(input), bytes, input);
  }
  assert.equal(await dumped('4142', { mode: 'Text bytes' }), '34 31 34 32');
  for (const perLine of [0, 2.5, 65]) await assert.rejects(dumped('41', { perLine }), /whole number from 1 to 64/);
});

test('Basic Auth Header starts with an empty password and says so', async () => {
  const header = async (values) => { const result = await run('basic-auth-header', values); return [result.text.split('\n')[0].split(' ').at(-1), result.note]; };
  assert.deepEqual(await header({ username: 'ada' }), [Buffer.from('ada:').toString('base64'), 'The password is empty.']);
  assert.deepEqual(await header({ username: 'ada', password: 'pässword' }), [Buffer.from('ada:pässword').toString('base64'), undefined]);
  assert.match((await header({ username: 'a:b', password: 'x' }))[1], /colon/);
});

test('Base64 to File takes data URLs in any case and explains broken text', async () => {
  const { tools: textkit } = await import('../../src/tools/textkit.js');
  const decode = (input) => textkit['base64-file-converter'].run({ mode: 'Base64 to File', input, files: [], fileName: 'a' }, {});
  for (const input of ['DATA:;BASE64,YWJj', 'data:text/plain;charset=utf-8;base64,YWJj']) assert.equal(await (await decode(input)).files[0].blob.text(), 'abc');
  for (const input of ['abc$$', 'a', 'DATA:;BASE64,@@']) await assert.rejects(decode(input), /not valid Base64/, input);
  await assert.rejects(decode('data:text/plain,abcd'), /not Base64/);
});

const texLog = (...lines) => ['$ pdflatex main.tex', 'STDOUT:', ...lines, 'l.3 \\begin', '!  ==> Fatal error occurred, no output PDF file produced!'].join('\n');

test('LK-908 the main file is compiled under a name that TeX can read', () => {
  for (const [name, safe] of [
    ['100% final', '100- final'], ['a~b', 'a-b'], ['say "hi"', 'say -hi-'], ['a^^41', 'a-41'], ['two  spaces', 'two spaces'], ['a.texture', 'a-texture'],
    ['a\\b', 'a-b'], ['-draft', 'draft'], ['&x', 'x'], ['.hidden', 'hidden'], ['%', 'main'],
    ['notes#2', 'notes#2'], ['A & B', 'A & B'], ['cost $5', 'cost $5'], ['a_b (1)', 'a_b (1)'], ['Übung 写真', 'Übung 写真'], ["it's", "it's"], ['v1.2', 'v1.2'],
  ]) assert.equal(jobName(name), safe, name);
});

test('LK-604 a missing class or package asks for a larger collection', () => {
  const missing = (file) => texLog(`! LaTeX Error: File \`${file}' not found.`);
  for (const file of ['beamer.cls', 'siunitx.sty', 't1phv.fd', 'tikzlibrarycalc.code.tex']) assert.deepEqual(wantedFiles(missing(file)), [[file]], file);
  // The user's own files, pictures, chapters and the encodings that no collection has need no larger one.
  for (const file of ['photo.png', 'chapter.tex', 't2aenc.def']) assert.deepEqual(wantedFiles(missing(file)), [], file);
  assert.deepEqual(wantedFiles(missing('my.sty'), ['my.sty']), []);
  // TeX wraps its log after 79 characters.
  const long = `! LaTeX Error: File \`${'a'.repeat(60)}.sty' not found.`;
  assert.deepEqual(wantedFiles(texLog(long.slice(0, 79), long.slice(79))), [['a'.repeat(60) + '.sty']]);
  assert.deepEqual(wantedFiles(texLog('! Font T1/phv/m/n/10=phvr8t at 10.0pt not loadable: Metric (TFM) file not found.')), [['phvr8t.tfm']]);
  assert.deepEqual(wantedFiles("I couldn't open style file plainnat.bst"), [['plainnat.bst']]);
});

test('LK-604 failures are told in plain words', () => {
  const explain = (line, settings) => explainTeXError(texLog(line), settings);
  assert.match(explain("! LaTeX Error: File `IEEEtran.cls' not found."), /could not find IEEEtran\.cls\. The TeX collections in LocalKit do not have it/);
  assert.match(explain("! LaTeX Error: File `beamer.cls' not found.", { packages: 'Basic' }), /in the Basic collection\. Set Package collection to Automatic/);
  assert.match(explain("! LaTeX Error: File `x.png' not found."), /could not find x\.png\. Open it together with the document/);
  assert.match(explain('! LaTeX Error: Unicode character ^^d0^^9f (U+041F)'), /П \(U\+041F\).*XeLaTeX or LuaLaTeX.*libertine/);
  assert.match(explain('! LaTeX Error: Unicode character ^^e5^^86^^99 (U+5199)'), /写.*open a font file/);
  assert.match(explain("! Package fontenc Error: Encoding file `t2aenc.def' not found."), /no Cyrillic or Greek fonts/);
  assert.match(explain("! Package babel Error: Unknown option 'ngerman'."), /\\usepackage\[german,provide=\*\]\{babel\}\.$/);
  assert.match(explain("! Package babel Error: Unknown option 'russian'."), /provide=\*.*libertine/);
  assert.equal(explain('! Undefined control sequence.'), 'TeX stopped at line 3: Undefined control sequence. The line reads: \\begin');
  assert.equal(explainTeXError('no error here'), '');
});

test('LK-604 a PDF with left out characters or files says so', () => {
  const log = ['Missing character: There is no П (U+041F) in font [lmroman10-regular]:!', 'Missing character: There is no П (U+041F) in font [lmroman10-regular]:!',
    'Missing character: There is no α (U+03B1) in font [lmroman10-regular]:!', 'Missing character: There is no \u200B (U+200B) in font x!'].join('\n');
  assert.equal(missingNote(log), 'The PDF leaves out 2 characters that its font does not have: П α. To get them, add \\usepackage{libertine} to the preamble.');
  assert.match(missingNote('Missing character: There is no 写 (U+5199) in font x!'), /a character .*open a font file/);
  assert.match(missingNote("I couldn't open database file refs.bib"), /could not find refs\.bib.*The PDF was made without it/);
  assert.equal(missingNote('all fine'), '');
});

test('LK-604 a font file that pdfTeX cannot open asks for a larger collection', () => {
  // pdfTeX writes these without a space after "!" and wraps them like every line.
  const log = (file, rest) => `[1{/texlive/pdftex.map}\n!pdfTeX error: /bin/busytex (file ${file}): ${rest}\n ==> Fatal error occurred, no output PDF file produced!\n`;
  const encoding = log('cm-super-ts1.enc', 'cannot open encoding file \nfor reading');
  assert.deepEqual(wantedFiles(encoding), [['cm-super-ts1.enc']]);
  assert.deepEqual(wantedFiles(log('sfrm1000.pfb', 'cannot open Type 1 font file f\nor reading')), [['sfrm1000.pfb']]);
  assert.equal(explainTeXError(encoding, { packages: 'Basic' }), 'TeX could not find cm-super-ts1.enc in the Basic collection. Set Package collection to Automatic.');
});

test('LK-604 failures without an error line are told in plain words', () => {
  assert.equal(explainTeXError('! Emergency stop.\n<*> main.tex\n\n*** (job aborted, no legal \\end found)\n'), 'The document ends without \\end{document}.');
  assert.equal(explainTeXError('!pdfTeX error: /bin/busytex (file ./bad.png): libpng: internal error\n'), 'TeX could not use the file bad.png: libpng: internal error.');
  assert.match(explainTeXError('Exception during compilation: RuntimeError: Aborted(native code called abort())\nStack:'), /^The TeX engine stopped working\./);
});

test('LK-604 the main file takes a name that no file beside it has', () => {
  assert.equal(jobName('paper', ['paper.tex']), 'paper-1');
  assert.equal(jobName('paper', ['paper.tex', 'paper-1.tex']), 'paper-1-1');
  assert.equal(jobName('100% x', ['100- x.tex']), '100- x-1');
  assert.equal(jobName('paper', ['paper.bib', 'other.tex']), 'paper');
});

test('LK-543 YAML binary data becomes Base64 text, and the outline shows bytes and dates', async () => {
  const input = 'b: !!binary aGVsbG8=\nt: !!timestamp 2001-01-01';
  const result = await run('yaml-to-toml', { input });
  assert.equal(result.text, 'b = "aGVsbG8="\nt = 2001-01-01\n');
  assert.match(result.note, /as Base64 text: b\./);
  assert.equal((await run('yaml-outline', { input })).text, 'b: binary data, 5 bytes\nt: 2001-01-01');
});

test('LK-543 YAML to TOML keeps every digit of a decimal and a time, or says so', async () => {
  const result = await run('yaml-to-toml', { input: 'b: 0.1234567890123456789\nc: 1e400\nd: &x 1.50\ne: *x\nf: [0.10000000000000000001]\nt: !!timestamp 2001-12-14T21:59:43.123456-05:00' });
  assert.equal(result.text, 'b = "0.1234567890123456789"\nc = "1e400"\nd = 1.5\ne = 1.5\nf = [ "0.10000000000000000001" ]\nt = "2001-12-14T21:59:43.123456-05:00"\n');
  assert.match(result.note, /written as text: b, c, f\[0\], t\./);
  assert.equal((await run('yaml-outline', { input: 'b: 0.1234567890123456789' })).text, 'b: 0.1234567890123456789');
  await assert.rejects(run('yaml-to-toml', { input: 't: !!timestamp 2003-02-30' }), /2003-02-30 does not exist/);
});

test('LK-543 TOML to YAML keeps every digit of a decimal', async () => {
  const result = await run('toml-to-yaml', { input: 'b = 0.1234567890123456789\nc = 1e400\nd = [ 1.00000000000000000001,\n +1_0.000000000000000000015e2 ]\ns = "= 1.00000000000000000001" # = 1.00000000000000000001\n1.5 = 2.5' });
  assert.equal(result.text, 'b: 0.1234567890123456789\nc: 1.0e+400\nd:\n  - 1.00000000000000000001\n  - 10.000000000000000000015e+2\ns: = 1.00000000000000000001\n"1":\n  "5": 2.5\n');
});

test('LK-543 TOML to YAML quotes what readers of YAML 1.1 would refuse', async () => {
  const result = await run('toml-to-yaml', { input: 'a = "="\n"=" = "<<"\nz = "a\\u0085b\\u2028c\\u007f"\n"k\\u2029" = "x\\ty"\nm = "1\\n\\t2"' });
  assert.equal(result.text, 'a: "="\n"=": "<<"\nz: "a\\u0085b\\u2028c\\u007f"\n"k\\u2029": "x\\ty"\nm: |-\n  1\n  \t2\n');
});

test('LK-543 keys that become one name are refused, not merged', async () => {
  for (const [input, name] of [['1: a\n"1": b', '1'], ['true: a\n"true": b', 'true'], ['~: a\n"": b', ''], ['0x10: a\n"16": b', '16'], ['&k 1: a\n? *k\n: b', '1'], ['? [1]\n: a\n? [1]\n: b', '[1]'],
    ['%YAML 1.1\n---\n2001-01-01: a\n"2001-01-01": b', '2001-01-01'], ['x: !!omap [1: a, "1": b]', '1']]) {
    for (const tool of ['yaml-to-toml', 'yaml-outline']) await assert.rejects(run(tool, { input }), error => error.message.includes(`same name, “${name}”`), `${tool} ${input}`);
  }
  assert.equal((await run('yaml-to-toml', { input: '%YAML 1.1\n---\na: &a {p: 1}\nb: &b {q: 2}\nc:\n  <<: *a\n  <<: *b' })).text, '[a]\np = 1\n\n[b]\nq = 2\n\n[c]\np = 1\nq = 2\n');
  assert.equal((await run('yaml-to-toml', { input: 'x: !!set {1: null, "1": null}' })).text, 'x = [ 1, "1" ]\n');
});

test('LK-543 a date used as a key stays as typed', async () => {
  for (const input of ['%YAML 1.1\n---\n2001-01-01: a', '!!timestamp 2001-01-01: a']) {
    assert.equal((await run('yaml-to-toml', { input })).text, '2001-01-01 = "a"\n', input);
    assert.equal((await run('yaml-outline', { input })).text, '2001-01-01: a', input);
  }
});

test('LK-543 !!float on a whole number gives a decimal, and tags that are left out are named', async () => {
  const result = await run('yaml-to-toml', { input: 'b: !!float 3\nc: !!float -0\nd: !!float "12"\ne: !!float 12345678901234567890' });
  assert.equal(result.text, 'b = 3.0\nc = -0.0\nd = 12.0\ne = "12345678901234567890"\n');
  assert.match(result.note, /every digit of these values.*: e\./);
  assert.doesNotMatch(result.note, /tags/);
  const tagged = await run('yaml-to-toml', { input: 'a: !Ref x\nb: !Sub [1, 2]\nc: !!int 3.5\nd: !!str 3\ne: ! 4' });
  assert.equal(tagged.text, 'a = "x"\nb = [ 1, 2 ]\nc = "3.5"\nd = "3"\ne = "4"\n');
  assert.equal(tagged.note, 'These YAML tags were left out, and their values kept as they stand: !Ref, !Sub, !!int.');
});

test('LK-604 an EPS picture, a picture that cannot be read and an empty document are told in plain words', () => {
  const eps = /^TeX cannot use EPS pictures here\. Convert (.+) to PDF or PNG/;
  const converted = "! Package pdftex.def Error: File `figs/a-eps-converted-to.pdf' not found: using draf\nt setting.\n";
  assert.equal(explainTeXError(converted).match(eps)?.[1], 'figs/a.eps');
  assert.equal(explainTeXError("! LaTeX Error: File `a.eps' not found.\n").match(eps)?.[1], 'a.eps');
  assert.equal(explainTeXError('! LaTeX Error: Unknown graphics extension: .EPS.\n').match(eps)?.[1], 'the picture');
  assert.equal(explainTeXError('xdvipdfmx:warning: Image format conversion for "./a.eps" failed...\nxdvipdfmx:fatal: Image inclusion failed for "a.eps" (page=1).\n').match(eps)?.[1], 'a.eps');
  assert.match(explainTeXError('xdvipdfmx:fatal: Image inclusion failed for "b.pdf" (page=1).\n'), /^TeX could not use the picture b\.pdf\./);
  assert.match(explainTeXError("! Unable to load picture or PDF file 'bad.png'.\n"), /^TeX could not read the picture bad\.png\./);
  for (const log of ['No pages of output.\n', 'No pages of output.\nxdvipdfmx:fatal: Could not open specified DVI (or XDV) file: main.xdv\n', 'warning  (pdf backend): no pages of output.\n'])
    assert.equal(explainTeXError(log), 'The document has no content, so TeX made no page.', log);
  assert.match(explainTeXError('! Undefined control sequence.\nl.1 \\x\nNo pages of output.\n'), /^TeX stopped at line 1/);
});

test('LK-604 a .ltx file is the main file only when no .tex file holds the document', async () => {
  const doc = body => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`;
  const main = async (...files) => (await mainFile(files.map(([name, content, path]) => ({ name, webkitRelativePath: path, arrayBuffer: async () => new TextEncoder().encode(content).buffer })))).name;
  assert.equal(await main(['main.ltx', 'Body from ltx'], ['main.tex', doc('\\input{main.ltx}')]), 'main.tex');
  assert.equal(await main(['preamble.ltx', '\\documentclass{article}'], ['thesis.tex', '\\input{preamble.ltx}\n\\begin{document}\nx\n\\end{document}']), 'thesis.tex');
  assert.equal(await main(['paper.tex', 'Body from tex'], ['paper.ltx', doc('\\input{paper.tex}')]), 'paper.ltx');
  assert.equal(await main(['main.ltx', doc('\\input{a}')], ['a.tex', 'A chapter']), 'main.ltx');
  assert.equal(await main(['body.ltx', 'x'], ['main.ltx', '\\documentclass{article}\\input{body.ltx}'], ['ch.tex', 'x']), 'main.ltx');
  assert.equal(await main(['intro.tex', 'x'], ['report.tex', doc('x')]), 'report.tex');
  assert.equal(await main(['a.tex', '% \\documentclass{article}'], ['b.tex', doc('x')]), 'b.tex');
  assert.equal(await main(['one.ltx', 'x']), 'one.ltx');
  assert.equal(await main(['a.tex', 'x'], ['b.tex', 'x'], ['c.ltx', 'x']), 'a.tex');
  assert.equal(await main(['main.tex', doc('x'), 'p/sub/main.tex'], ['main.tex', doc('x'), 'p/main.tex']), 'main.tex');
});
