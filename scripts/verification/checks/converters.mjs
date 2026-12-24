import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const slow = { timeout: 200000 };
const tex = (documentClass, body) => `\\documentclass{${documentClass}}\n\\begin{document}\n${body}\n\\end{document}\n`;
const pdfText = (result) => execFileSync('pdftotext', ['-', '-'], { input: result.files[0].bytes }).toString();

const check = (tool, name, run, options = {}) => ({
  tool,
  name,
  async run({ open }) {
    const session = await open(options.session);
    await run((values, more) => session.runTool(tool, values, more), session);
  },
  ...(options.timeout ? { timeout: options.timeout } : {}),
});
const json = async (run, input) => {
  const result = await run({ input });
  assert.equal(result.error, undefined);
  return { ...result, data: JSON.parse(result.files[0].bytes.toString()) };
};

export const checks = [
  check('xml-to-json', 'LK-167 digits that a number would change stay text', async (run) => {
    const { data } = await json(run, '<r><zip>02134</zip><ver>2.50</ver><id>98765432109876543210</id><p>-0</p><q>3.0</q><n>12</n><d>-1.5</d><c a="02134"/></r>');
    assert.deepEqual(data.r, { zip: '02134', ver: '2.50', id: '98765432109876543210', p: '-0', q: '3.0', n: 12, d: -1.5, c: { '@a': '02134' } });
  }),
  check('xml-to-json', 'LK-891 CDATA beside child elements and names such as constructor are kept', async (run) => {
    assert.equal((await json(run, '<a>pre<![CDATA[MID]]>post<b>1</b></a>')).data.a['#text'], 'preMIDpost');
    assert.deepEqual((await json(run, '<a>\n  <![CDATA[x<y]]>\n  <b/>\n</a>')).data.a, { b: null, '#text': 'x<y' });
    const named = await json(run, '<r><constructor>Smith</constructor><valueOf>5</valueOf><__proto__><x>1</x></__proto__></r>');
    assert.equal(named.text.replace(/\s/g, ''), '{"r":{"constructor":"Smith","valueOf":5,"__proto__":{"x":1}}}');
  }),
  check('xml-to-json', 'LK-891 says what JSON cannot hold, and keeps spaces that are text', async (run) => {
    const lost = await json(run, '<!--top--><r><p>Hi <b>x</b>!</p><a>1</a><b>2</b><a>3</a><s> </s></r>');
    assert.equal(lost.data.r.s, ' ');
    for (const words of [/between elements in <p>/, /order among other elements in <r>/, /1 comment was left out/]) assert.match(lost.content, words);
    const plain = await json(run, '<person id="1">\n  <name>Ada</name>\n  <tags><tag>x</tag><tag>y</tag></tags>\n</person>');
    assert.deepEqual(plain.data, { person: { '@id': '1', name: 'Ada', tags: { tag: ['x', 'y'] } } });
    assert.doesNotMatch(plain.content, /left out|not kept|between elements/);
  }),
  check('json-to-xml', 'LK-168 the browser reads what it writes', async (run, session) => {
    for (const input of ['{"users":[{"name":"Ada"},{"name":"Bob"}]}', '[{"id":1},{"id":2}]', '{"list":[]}', '[]', '{"first name":"Ada","1st":2,"a&b":3,"\\ud83d\\ude80":4,"@my attr":"v"}', '{"a:b":{"@x:y":1}}', '{"a":{"p:b":[{"@xmlns:p":"u"},{"x":1}]}}', '{"a":{"@xmlns:p":"","b":1}}', '{"@xmlns:xmlns":"u","@xmlns:xml":"v"}', '{"@xmlns:p":"u","@xmlns:q":"u","@p:a":1,"@q:a":2}']) {
      const result = await run({ input });
      assert.equal(result.error, undefined);
      const read = await session.page.evaluate((xml) => new DOMParser().parseFromString(xml, 'text/xml').querySelector('parsererror')?.textContent || '', result.files[0].bytes.toString());
      assert.equal(read, '', input);
    }
  }),
  check('og-schemas', 'LK-541 the download is JSON-LD and </script> stays in the script', async (run, session) => {
    const result = await run({ name: 'How </script> works', description: 'x' });
    assert.equal(result.files[0].type, 'application/ld+json');
    assert.equal(JSON.parse(result.files[0].bytes.toString()).name, 'How </script> works');
    const scripts = await session.page.evaluate((html) => [...new DOMParser().parseFromString(html, 'text/html').scripts].map((node) => JSON.parse(node.textContent).name), result.text);
    assert.deepEqual(scripts, ['How </script> works']);
  }),
  check('safelink-decoder', 'LK-542 a Bing link keeps %26 and é', async (run) => {
    const address = 'https://shop.example/s?q=tom%26jerry&e=é';
    const result = await run({ input: 'https://www.bing.com/ck/a?u=a1' + Buffer.from(address).toString('base64url') });
    assert.equal(result.text.split('\n→ ')[1], address);
  }),
  check('yaml-to-toml', 'LK-543 long numbers stay exact and keys without a value are named', async (run) => {
    const result = await run({ input: 'id: 1234567890123456789\nbig: 12345678901234567890\na: null\nb: 1.0' });
    assert.equal(result.files[0].bytes.toString(), 'id = 1234567890123456789\nbig = "12345678901234567890"\nb = 1.0\n');
    assert.match(result.content, /left out: a\..*written as text: big/);
    assert.match((await run({ input: '' })).error, /Enter YAML with names and values/);
  }),
  check('toml-to-yaml', 'LK-543 decimals stay decimals and a day that does not exist is refused', async (run) => {
    assert.equal((await run({ input: 'a = 1.0\nt = 2024-01-31T10:11:12.123456Z' })).files[0].bytes.toString(), 'a: 1.0\nt: 2024-01-31T10:11:12.123456Z\n');
    assert.match((await run({ input: 'd = 2003-02-30' })).error, /does not exist/);
  }),
  check('yaml-outline', 'LK-543 a file with several documents is outlined', async (run) => {
    assert.equal((await run({ input: 'a: 1\n---\nb: 2' })).text, 'document 1\na: 1\ndocument 2\nb: 2');
  }),
  check('yaml-to-toml', 'LK-543 binary data and long decimals are written as text and named', async (run) => {
    const result = await run({ input: 'b: !!binary aGVsbG8=\nc: 0.1234567890123456789' });
    assert.equal(result.files[0].bytes.toString(), 'b = "aGVsbG8="\nc = "0.1234567890123456789"\n');
    assert.match(result.content, /every digit of these values.*c\..*Base64 text: b\./);
  }),
  check('yaml-outline', 'LK-543 bytes and dates are single values', async (run) => {
    assert.equal((await run({ input: 'b: !!binary aGVsbG8=\nt: !!timestamp 2001-01-01' })).text, 'b: binary data, 5 bytes\nt: 2001-01-01');
  }),
  check('toml-to-yaml', 'LK-543 = and line separators are quoted, long decimals keep their digits', async (run) => {
    const result = await run({ input: 'a = "="\nz = "a\\u2028b"\nm = 0.1234567890123456789' });
    assert.equal(result.files[0].bytes.toString(), 'a: "="\nz: "a\\u2028b"\nm: 0.1234567890123456789\n');
  }),
  check('hexdump-viewer', 'LK-544 0x prefixes are not data, and other text is refused', async (run) => {
    const result = await run({ input: '0xDE 0xAD', mode: 'Hex bytes' });
    assert.match(result.text, /^00000000  de ad /);
    assert.equal(result.stats.Bytes, '2');
    assert.match((await run({ input: '41 42 zz', mode: 'Hex bytes' })).error, /"zz" is not hex/);
  }),
  check('basic-auth-header', 'the password field starts empty', async (run, session) => {
    const result = await run({ username: 'ada' });
    assert.match(result.text, /Basic YWRhOg==/);
    assert.equal(await session.page.inputValue('#tool-form [name="password"]'), '');
  }),
  check('base64-file-converter', 'broken Base64 is explained', async (run) => {
    assert.equal((await run({ mode: 'Base64 to File', input: 'DATA:;BASE64,YWJj' })).files[0].bytes.toString(), 'abc');
    assert.match((await run({ mode: 'Base64 to File', input: 'abc$$' })).error, /not valid Base64/);
  }),
  check('latex-editor', 'LK-604 Automatic finds the beamer class', async (run) => {
    const result = await run({ input: tex('beamer', '\\begin{frame}Hello beamer\\end{frame}'), rerun: false }, slow);
    assert.equal(result.error, undefined);
    assert.match(pdfText(result), /Hello beamer/);
  }, { timeout: 240000 }),
  check('latex-editor', 'LK-908 a file name with % and ~ compiles and keeps its name', async (run) => {
    const result = await run({ files: { name: '100% a~b.tex', mimeType: 'text/x-tex', buffer: Buffer.from(tex('article', 'Odd name')) }, rerun: false }, slow);
    assert.equal(result.error, undefined);
    assert.equal(result.files[0].name, '100% a~b.pdf');
    assert.match(pdfText(result), /Odd name/);
  }, { timeout: 120000 }),
  check('latex-editor', 'LK-604 says what is missing', async (run) => {
    const missing = await run({ input: tex('IEEEtran', 'x') }, slow);
    assert.match(missing.error, /^TeX could not find IEEEtran\.cls\. The TeX collections in LocalKit do not have it/);
    const cyrillic = await run({ input: tex('article', 'Привет') }, slow);
    assert.match(cyrillic.error, /^pdfLaTeX cannot set the character П \(U\+041F\)\. Choose XeLaTeX or LuaLaTeX/);
    const dropped = await run({ input: tex('article', 'Привет'), engine: 'XeLaTeX', rerun: false }, slow);
    assert.match(dropped.content, /The PDF leaves out 6 characters that its font does not have: П р и в е т\./);
  }, { timeout: 180000 }),
  check('latex-editor', 'LK-604 Automatic loads the fonts for a list and T1 text', async (run) => {
    const result = await run({ input: '\\documentclass{article}\n\\usepackage[T1]{fontenc}\n\\begin{document}\n\\begin{itemize}\\item Grüße 5 €\\end{itemize}\n\\end{document}\n', rerun: false }, slow);
    assert.equal(result.error, undefined);
    assert.match(pdfText(result), /• Grüße 5 €/);
  }, { timeout: 150000 }),
  check('latex-editor', 'LK-604 only one TeX collection is loaded, so no list of files replaces another', async (run, session) => {
    const loaded = new Set();
    session.page.context().on('request', (request) => { const name = request.url().match(/\/texlive-(\w+)\.js$/)?.[1]; if (name) loaded.add(name); });
    const result = await run({ input: '\\documentclass{standalone}\n\\usepackage{siunitx}\n\\begin{document}\nOne \\SI{5}{\\metre}\n\\end{document}\n', packages: 'Extra', rerun: false }, slow);
    assert.equal(result.error, undefined);
    assert.deepEqual([...loaded], ['extra']);
  }, { timeout: 240000 }),
  check('latex-editor', 'LK-604 says that EPS pictures cannot be used and that an empty document has no page', async (run) => {
    const file = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
    const eps = [file('t.tex', tex('article', '\\includegraphics{a.eps}').replace('\\begin', '\\usepackage{graphicx}\n\\begin')), file('a.eps', '%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 10 10\n')];
    for (const engine of ['pdfLaTeX', 'XeLaTeX']) {
      const result = await run({ files: eps, engine, rerun: false }, slow);
      assert.match(result.error, /^TeX cannot use EPS pictures here\. Convert a\.eps to PDF or PNG/, engine);
    }
    const empty = await run({ input: '\\documentclass{article}\\begin{document}\\end{document}' }, slow);
    assert.match(empty.error, /^The document has no content, so TeX made no page\./);
  }, { timeout: 180000 }),
  check('yaml-to-toml', 'LK-543 keys that become one name are refused, and !!float 3 is a decimal', async (run) => {
    assert.match((await run({ input: '1: a\n"1": b' })).error, /same name, “1”/);
    assert.equal((await run({ input: 'b: !!float 3' })).files[0].bytes.toString(), 'b = 3.0\n');
  }),
  check('latex-editor', 'LK-604 says that \\end{document} is missing', async (run) => {
    const result = await run({ input: '\\documentclass{article}\\begin{document}Hi', rerun: false }, slow);
    assert.match(result.error, /^The document ends without \\end\{document\}\./);
  }, { timeout: 120000 }),
  check('latex-editor', 'LK-604 a .ltx file beside a .tex file of the same name, and no old PDF as the result', async (run) => {
    const file = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
    const pair = await run({ files: [file('paper.ltx', tex('article', 'Main LTX \\input{paper.tex}')), file('paper.tex', 'Body from tex')], rerun: false }, slow);
    assert.equal(pair.error, undefined);
    assert.equal(pair.files[0].name, 'paper.pdf');
    assert.match(pdfText(pair), /Main LTX Body from tex/);
    const failed = await run({ files: [file('main.tex', tex('article', '\\nosuch')), file('main.pdf', '%PDF-1.4 an old file')], rerun: false }, slow);
    assert.match(failed.error || 'no error', /^TeX stopped at line 3: Undefined control sequence\./);
  }, { timeout: 180000 }),
  check('latex-editor', 'a chosen .ltx file is compiled, not the sample text', async (run) => {
    const result = await run({ files: { name: 'paper.ltx', mimeType: 'text/x-tex', buffer: Buffer.from(tex('article', 'Only an ltx file')) }, rerun: false }, slow);
    assert.equal(result.files[0].name, 'paper.pdf');
    assert.match(pdfText(result), /Only an ltx file/);
  }, { timeout: 120000 }),
];
