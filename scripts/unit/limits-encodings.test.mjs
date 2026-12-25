// Text files that do not name their encoding, UTF-32 with control characters, and the short line behind a long value in .env files.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { closeSync, mkdtempSync, openSync, readFileSync, readSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { deflateSync, gzipSync } from 'node:zlib';
import { chooseEncoding, decodeText, encodingNote, readFileText, readingOf, rewriteLines, sampleIn } from '../../src/shared/decode.js';
import { contentTypes } from '../../src/shared/file-routing.js';
import { readTable } from '../../src/shared/table-files.js';
import { parseMail } from '../../src/shared/mail.js';
import { mainFile } from '../../src/shared/tex.js';

const homelab = (await import('../../src/tools/homelab.js')).tools, files = (await import('../../src/tools/files.js')).tools;
// The bytes of texts as Python writes them.
function encoded(rows) {
  const { stdout, stderr } = spawnSync('python3', ['-c', 'import sys,json\nprint(json.dumps([t.encode(e).hex() for t,e in json.load(sys.stdin)]))'], { input: JSON.stringify(rows), encoding: 'utf8' });
  assert.equal(stderr, '');
  return JSON.parse(stdout).map(hex => new Uint8Array(Buffer.from(hex, 'hex')));
}
const file = (bytes, name = 'a.txt') => new File([bytes], name);

test('UTF-32 without a mark opens with control characters in it, in both byte orders', async () => {
  const texts = ['one\x01two\x1b[0m\n', 'a\x1fb\x1fc\x1f', '\x02Привет\x03', 'a\0b\0c\0', '日本語\x0cテキスト', 'log \x1b[31merror\x1b[0m\r\n'.repeat(20), '😀\x01😀 ok', '😀🎉'];
  const rows = texts.flatMap(text => ['utf-32-le', 'utf-32-be'].map(name => [text, name]));
  for (const [i, bytes] of encoded(rows).entries()) {
    const [text, name] = rows[i], found = await readFileText(file(bytes));
    assert.deepEqual([found.text, found.encoding], [text, name.replace(/-(?=[lb]e$)/, '')], JSON.stringify(text));
    assert.ok(contentTypes(bytes).includes('txt'), JSON.stringify(text));
  }
});
test('programs, pictures, archives, fonts, databases and numbers are still no text', async () => {
  const program = new Uint8Array(65536), handle = openSync(process.execPath);
  readSync(handle, program, 0, program.length, 0);
  closeSync(handle);
  const folder = mkdtempSync(join(tmpdir(), 'localkit-'));
  let database;
  try {
    const store = new DatabaseSync(join(folder, 'a.db'));
    store.exec('CREATE TABLE t (a, b); INSERT INTO t VALUES (1, 2), (3, 4)');
    store.close();
    database = new Uint8Array(readFileSync(join(folder, 'a.db')));
  } finally { rmSync(folder, { recursive: true }); }
  const chunk = (name, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(name, 4, 'latin1'); return Buffer.concat([head, data, Buffer.alloc(4)]); };
  const picture = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', Buffer.from('00000040000000400806000000', 'hex')), chunk('IDAT', deflateSync(Buffer.alloc(64 * 257, 7)))]);
  const font = Buffer.concat([Buffer.from('000100000009008000030010', 'hex'), ...['cmap', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp', 'name', 'post'].map((name, i) => { const row = Buffer.alloc(16); row.write(name); row.writeUInt32BE(0x1234567 * i >>> 0, 4); row.writeUInt32BE(156 + i * 40, 8); row.writeUInt32BE(36, 12); return row; }), Buffer.alloc(360)]);
  const numbers = list => new Uint8Array(new Uint32Array(list).buffer);
  const cases = { program, picture, font, database, gzip: gzipSync('text '.repeat(500)), pixels: numbers(Array.from({ length: 256 }, (_, i) => i * 0x10101)), counts: numbers(Array.from({ length: 64 }, (_, i) => i)), offsets: numbers(Array.from({ length: 200 }, (_, i) => i * 28)), points: new Uint8Array(new Float32Array(Array.from({ length: 200 }, (_, i) => Math.sin(i))).buffer) };
  for (const [name, bytes] of Object.entries(cases)) await assert.rejects(readFileText(file(new Uint8Array(bytes))), /not a text file/, name);
});
test('short text of Indian digits and letters names both readings', async () => {
  const digits = ['१२३', '৪৫', '௧௨௩', '൧൨'], words = ['नमस्ते', 'বাংলা', 'தமிழ்', 'తెలుగు', 'ಕನ್ನಡ', 'ગુજરાતી'];
  const rows = [...digits, ...words].flatMap(text => ['utf-16-le', 'utf-16-be'].map(name => [text, name]));
  for (const [i, bytes] of encoded(rows).entries()) {
    const [text, name] = rows[i], encoding = name.replace(/-(?=[lb]e$)/, ''), source = file(bytes), found = await readFileText(source), label = `${text} ${name}`;
    // Some words have a control byte that no plain text has, and are read as what they are.
    if (found.certain) { assert.equal(found.text, text, label); assert.ok(!digits.includes(text), label); continue; }
    assert.ok([found.encoding, ...found.others].includes(encoding), label);
    assert.match(encodingNote(found), /its bytes also make sense as/i, label);
    // The other reading is one step away and shows what it looks like.
    const reading = readingOf(source);
    if (reading.encoding !== encoding) assert.equal(sampleIn(reading, encoding), text, label);
    chooseEncoding(source, encoding);
    assert.equal((await readFileText(source)).text, text, label);
    assert.equal(readingOf(source).chosen, true);
  }
  // Other text is not asked about.
  for (const text of ['plain text', 'Grüße aus Köln', '123', '1\n2\n3\n', 'a,b\n1,2\n', '{"a":1}', 'नमस्ते दुनिया', 'Привет, мир']) {
    const source = file(new TextEncoder().encode(text)), found = await readFileText(source);
    assert.deepEqual([found.encoding, found.certain, readingOf(source)], ['utf-8', true, undefined], text);
  }
});
test('every reader follows the encoding that the user chose for a file', async () => {
  const [table, lines, mail] = encoded([['name;city\nПривет;Мир\n', 'cp1251'], ['Привет\r\nМир\r\n', 'cp1251'], ['From: a@example.com\nSubject: x\n\nПривет\n', 'cp1251']]);
  const sheet = file(table, 'a.csv');
  assert.doesNotMatch(JSON.stringify(await readTable(sheet)), /Привет/);
  chooseEncoding(sheet, 'windows-1251');
  assert.match(JSON.stringify(await readTable(sheet)), /Привет/);
  const text = file(lines), run = async () => files['encoding-converter'].run({ files: [text], ...Object.fromEntries(files['encoding-converter'].fields.filter(field => field.type !== 'files').map(field => [field.id, field.value])) }, { progress() {} });
  assert.equal(readingOf(text), undefined);
  assert.match((await run()).stats.Detected, /Windows-1252/);
  assert.equal(readingOf(text).encoding, 'windows-1252');
  chooseEncoding(text, 'windows-1251');
  assert.match((await run()).stats.Detected, /your choice/);
  assert.match(parseMail(mail, 'windows-1251').bodyText, /Привет/);
  // UTF-16 that is plain text as well: the line ends are those of the chosen reading.
  const [wide] = encoded([['१\n२', 'utf-16-le']]);
  assert.deepEqual([...rewriteLines(wide, { ending: '\r\n', encoding: 'utf-16le' }).bytes], [...encoded([['१\r\n२', 'utf-16-le']])[0]]);
});
test('the main LaTeX file is found in UTF-16 too', async () => {
  const [part, main] = encoded([['\\section{One}\n', 'utf-8'], ['\\documentclass{article}\n\\begin{document}\nA\n\\end{document}\n', 'utf-16']]);
  assert.equal((await mainFile([file(part, 'a.tex'), file(main, 'b.tex')])).name, 'b.tex');
});
test('a file with a byte order mark is never asked about', async () => {
  const source = file(new Uint8Array([0xff, 0xfe, ...encoded([['१२३', 'utf-16-le']])[0]]));
  chooseEncoding(source, 'utf-8');
  assert.deepEqual([(await readFileText(source)).text, readingOf(source)], ['१२३', undefined]);
});

// ---- .env files
const json = async (input, extra = {}) => { const result = await homelab['env-studio'].run({ input, action: 'To JSON', ...extra }, {}); return { ...result, data: JSON.parse(result.text) }; };
const example = (input, extra = {}) => homelab['env-example-generator'].run({ input, ...extra }, {});
test('a short line behind a value of 64 or 76 characters stays, and the user decides where nothing else does', async () => {
  for (const bytes of [48, 57]) for (let i = 0; i < 20; i++) {
    const key = randomBytes(bytes);
    key[0] = 0x31; // no length inside
    const value = key.toString('base64').replace(/[+/]/g, 'a'), input = `KEY=${value}\nx2Y=\nPORT=1\n`;
    const open = await json(input);
    assert.deepEqual(open.data, { KEY: value, x2Y: '', PORT: '1' });
    assert.match(open.note, /Line 2 could be the end of the value of KEY.*\n.*Choose the other reading/);
    // Nothing that can belong to a secret is in the copy without values or in its note.
    const copy = await example(input);
    assert.equal(copy.text, 'KEY=\nPORT=\n');
    assert.doesNotMatch(copy.note.replaceAll('such as x2Y=', ''), /x2Y/);
    assert.match(copy.note, /can be the end of a secret: line 2/);
    assert.equal((await example(input, { shortLines: 'A setting without a value' })).text, 'KEY=\nx2Y=\nPORT=\n');
    assert.deepEqual((await json(input, { shortLines: 'The end of the value' })).data, { KEY: value, PORT: '1' });
  }
});
test('what a value decodes to decides about the short line behind it', async () => {
  // A key says how long it is, and this one is complete with 64 characters.
  const key = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  assert.equal(key.length, 64);
  const whole = await json(`KEY=${key}\nx2Y=\n`);
  assert.deepEqual(whole.data, { KEY: key, x2Y: '' });
  assert.doesNotMatch(whole.note, /could be the end/);
  // The same length field says that this one goes on in the next line.
  const long = Buffer.concat([Buffer.from([0x30, 48]), Buffer.from('a7f3c1e98b5d2046'.repeat(6).slice(0, 92), 'hex'), Buffer.from([0xc7, 0x66])]).toString('base64');
  assert.equal(long.slice(64), 'x2Y=');
  assert.deepEqual((await json(`KEY=${long.slice(0, 64)}\nx2Y=\n`)).data, { KEY: long.slice(0, 64) });
  assert.equal((await example(`KEY=${long.slice(0, 64)}\nx2Y=\n`)).text, 'KEY=\n');
  // A readable text that would end in two bytes that nobody can read ends before them.
  const address = Buffer.from('postgres://ada:secret@db.example.org:5432/app123').toString('base64');
  assert.deepEqual([(await json(`KEY=${address}\nx2Y=\n`)).data, (await example(`KEY=${address}\nx2Y=\n`)).text], [{ KEY: address, x2Y: '' }, 'KEY=\nx2Y=\n']);
  // A value with line breaks of its own was pasted into the file.
  const value = 'aB3d'.repeat(16);
  assert.deepEqual((await json(`A=1\r\nKEY=${value}\nx2Y=\r\nB=2\r\n`)).data, { A: '1', KEY: value, B: '2' });
  // Behind two full lines it is the end, and behind a shorter last line it is open again.
  assert.deepEqual((await json(`KEY=${value}\n${value}\nx2Y=\n`)).data, { KEY: value });
  assert.deepEqual((await json(`KEY=${value}\n${value}\n${value.slice(0, 20)}\nx2Y=\n`)).data, { KEY: value, x2Y: '' });
});
test('empty settings in comments stay behind a commented value', async () => {
  const value = 'aB3d'.repeat(16);
  assert.equal((await example(`# KEY=${value}\n# DEBUG=\nZ=1\n`)).text, '# KEY=\n# DEBUG=\nZ=\n');
  const open = await example(`# KEY=${value}\n# x2Y=\nZ=1\n`);
  assert.equal(open.text, '# KEY=\nZ=\n');
  assert.match(open.note, /A short comment line behind a long value was left out/);
  assert.equal((await example(`# KEY=${value}\n# x2Y=\nZ=1\n`, { shortLines: 'A setting without a value' })).text, '# KEY=\n# x2Y=\nZ=\n');
});
