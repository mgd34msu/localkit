// Files that look like UTF-16 by chance, texts in several scripts with control characters, line ends of files in old encodings, and
// more forms of long values in .env files.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeText, readFileText, readingOf } from '../../src/shared/decode.js';
import { contentTypes } from '../../src/shared/file-routing.js';

const files = (await import('../../src/tools/files.js')).tools, homelab = (await import('../../src/tools/homelab.js')).tools;
const file = (bytes, name = 'a.txt') => new File([bytes], name);

test('a program library and a compiled Python file are no text', async () => {
  // The head of a library made by ar with the table of its names: the places of its parts, big-endian, and nearly all alike.
  const head = Buffer.from('!<arch>\n/               0           0     0     0       96912     `\n', 'latin1'), table = Buffer.alloc(4000);
  for (let i = 0; i < table.length; i += 4) table.writeUInt32BE(i ? 0x1115c : 0x3f4, i);
  // The head of a .pyc file with a long table of names behind it.
  const python = Buffer.concat([Buffer.from('cb0d0d0a000000002739aa68eb0700010000000000000000000000000100000000000000f3', 'hex'), ...Array.from({ length: 300 }, (_, i) => Buffer.concat([Buffer.from([0xda, 6]), Buffer.from('name' + (10 + i % 90))]))]);
  for (const [name, bytes] of Object.entries({ library: Buffer.concat([head, table]), python })) {
    assert.ok(!contentTypes(new Uint8Array(bytes.subarray(0, 2048))).includes('txt'), name);
    await assert.rejects(readFileText(file(bytes)), /not a text file/, name);
  }
});
test('text in several scripts with control characters opens in UTF-16 and UTF-32', async () => {
  for (const text of ['αβγ και привет\x01 κόσμε мир\n'.repeat(5), 'File Привет 今天\x01天气 name;город\n'.repeat(6)]) for (const encoding of ['utf-16le', 'utf-16be', 'utf-32le', 'utf-32be']) {
    const found = await readFileText(file(encodeText(text, { encoding }).bytes));
    assert.deepEqual([found.encoding, found.text], [encoding, text]);
  }
});
test('the line ending tools ask only where the encoding changes what they write', async () => {
  const run = async (id, bytes) => { const source = file(new Uint8Array(bytes)), { fields, run } = files[id], result = await run({ ...Object.fromEntries(fields.map(field => [field.id, field.value])), files: [source] }, { progress() {} }); return [result.note || '', readingOf(source)?.encoding]; };
  for (const id of ['eol-fixer', 'line-ending-converter']) {
    // "Привет" in Windows-1251 has the same line ends in every encoding with one byte for a letter.
    assert.deepEqual(await run(id, [0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 13, 10]), ['', undefined], id);
    const [note, encoding] = await run(id, encodeText('१२३', { encoding: 'utf-16le' }).bytes);
    assert.match(note, /also make sense as UTF-16 LE/, id);
    assert.equal(encoding, 'utf-8', id);
  }
  // They work on the bytes. A long text whose start ends inside of a letter has no lost characters.
  const long = encodeText('\u{1f600}\n'.repeat(30000), { encoding: 'utf-16le', bom: true }).bytes;
  assert.deepEqual(await run('line-ending-converter', long), ['', undefined]);
  assert.deepEqual(await run('line-ending-converter', new TextEncoder().encode('é'.repeat(40000) + 'a\n')), ['', undefined]);
});

const example = async (input, shortLines) => { const { text, note = '' } = await homelab['env-example-generator'].run({ input, ...(shortLines ? { shortLines } : {}) }, {}); return { text, note }; };
const END = 'The end of the value', SETTING = 'A setting without a value', secret = 'aB3d'.repeat(40);
test('a value in lines of 65 characters is read', async () => {
  const input = `KEY=${secret.slice(0, 65)}\n${secret.slice(0, 20)}\naY=\nZ=1\n`, open = await example(input);
  assert.equal(open.text, 'KEY=\nZ=\n');
  assert.match(open.note, /can be the end of a secret: line 3/);
  assert.equal((await example(input, SETTING)).text, 'KEY=\naY=\nZ=\n');
  assert.equal((await example(`# KEY=${secret.slice(0, 65)}\n# aY3=\nZ=1\n`)).text, '# KEY=\n# aY3=\nZ=\n');
});
test('the end of a secret in a comment stays out of the copy at every width', async () => {
  for (const width of [48, 60, 64, 76]) {
    const input = `# KEY=${secret.slice(0, width)}\n# VreRN2I=\nZ=1\n`, open = await example(input);
    assert.equal(open.text, '# KEY=\nZ=\n', String(width));
    assert.match(open.note, /A short comment line behind a long value was left out/);
    assert.equal((await example(input, SETTING)).text, '# KEY=\n# VreRN2I=\nZ=\n');
  }
  assert.equal((await example(`# KEY=${secret.slice(0, 48)}\n# DATABASE_URL=\n# DEBUG=\n# KEYNAMES=\n`)).text, '# KEY=\n# DATABASE_URL=\n# DEBUG=\n# KEYNAMES=\n');
});
test('the chosen reading counts behind several full lines and behind other lengths too', async () => {
  const lines = `KEY=${secret.slice(0, 64)}\n${secret.slice(0, 64)}\n`, named = await example(lines + 'IRE=\n');
  assert.equal(named.text, 'KEY=\nIRE=\n');
  assert.match(named.note, /Line 3 could be the end of the value of KEY/);
  assert.equal((await example(lines + 'IRE=\n', END)).text, 'KEY=\n');
  assert.equal((await example(lines + 'x2Y=\n')).text, 'KEY=\n');
  assert.equal((await example(lines + 'x2Y=\n', SETTING)).text, 'KEY=\nx2Y=\n');
  const other = await example(`KEY=${secret.slice(0, 48)}\nx2Y=\n`);
  assert.equal(other.text, 'KEY=\n');
  assert.match(other.note, /can be the end of a secret: line 2/);
  assert.equal((await example(`KEY=${secret.slice(0, 48)}\nx2Y=\n`, SETTING)).text, 'KEY=\nx2Y=\n');
  assert.equal((await example(`KEY=${secret.slice(0, 48)}\nx2Y=\n`, END)).text, 'KEY=\n');
});
