// Security tools and custom tools: what kind of file it is, what a cleaned file still holds, tokens, ciphers and
// certificates, and custom tools from version 1.1.0.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { tools } from '../../src/tools/security.js';
import { jpegOf, samples, unzip, zip } from '../verification/metadata-samples.mjs';
import { pemBlock } from '../verification/scanner-samples.mjs';
import { processorTime } from './processor-time.mjs';

const run = (id, values) => tools[id].run({ files: [], ...values }, { progress() {} });
const scrub = async (files) => {
  const result = await run('metadata-scrubber', { files: Object.entries(files).map(([name, bytes]) => new File([bytes], name)) });
  return { ...result, rows: result.table.rows, bytes: await Promise.all(result.files.map(async ({ blob }) => Buffer.from(await blob.arrayBuffer()))) };
};
async function pdfOf(change = () => {}, author = 'Ada') {
  const document = await PDFDocument.create();
  if (author) document.setAuthor(author);
  const page = document.addPage([200, 200]);
  page.drawText('password: hunter22', { x: 20, y: 100 });
  await change(document, page);
  return Buffer.from(await document.save({ useObjectStreams: false }));
}
// The private data that Illustrator keeps in its files, made by hand
const withDrawing = (document, page) => page.node.set(PDFName.of('PieceInfo'), document.context.obj({ Illustrator: { LastModified: PDFString.of('D:20240101'), Private: { AIPrivateData1: PDFString.of('the editable drawing') } } }));

test('a ZIP archive that holds a PDF stays a ZIP archive, and a note about PDF stays a text', async () => {
  const pdf = await pdfOf(), archive = await zip({ 'invoice.pdf': pdf, 'notes.txt': 'other file' }, { level: 0 });
  assert.ok(archive.subarray(0, 1024).includes('%PDF-'));
  const note = Buffer.from('The header %PDF-1.7 starts every PDF file.');
  const { rows, bytes, note: message } = await scrub({ 'stored.zip': archive, 'stored.pdf': archive, 'notes.txt': note });
  assert.deepEqual(rows.map((row) => row[1]), Array(3).fill('Passed through (no stripper for this type)'));
  assert.deepEqual(bytes, [archive, archive, note]);
  assert.doesNotMatch(message, /could not be cleaned/);
});
test('PDF tools do not take a ZIP archive for the PDF in it, and still open a PDF with a message in front', async () => {
  const { openFile } = await import('../../src/shared/pdf-open.js');
  const pdf = await pdfOf(), archive = await zip({ 'invoice.pdf': pdf }, { level: 0 });
  await assert.rejects(openFile(new File([archive], 'a.pdf')), /a\.pdf could not be opened\. It is damaged or not a PDF\./);
  for (const head of ['', '\n', '\ufeff', '<br />\n<b>Warning</b>: something\n', '<html>\n', '\0'.repeat(128), '\x1b%-12345X@PJL\r\n']) {
    const file = new File([head, pdf], 'a.pdf');
    assert.equal((await openFile(file)).getPageCount(), 1, JSON.stringify(head));
    assert.match((await scrub({ 'a.pdf': Buffer.from(await file.arrayBuffer()) })).rows[0][1], /^Removed: document information/);
  }
});
test('a PDF with a few bytes in front of it is cleaned, and the result names them', async () => {
  const head = 'Content-Type: application/pdf\r\n\r\n', { rows: [[, result]], bytes: [clean] } = await scrub({ 'mail.pdf': Buffer.concat([Buffer.from(head), await pdfOf()]) });
  assert.match(result, new RegExp(`^Removed: .*${head.length} bytes in front of the PDF`));
  assert.equal(clean.subarray(0, 5).toString(), '%PDF-');
  assert.ok(!clean.includes('Ada'));
});
test('Metadata Scrubber names SVG and PDF pictures in documents that it did not clean', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" sodipodi:docname="/home/ada/private/logo.svg"/>';
  for (const [name, folder] of [['letter.docx', 'word/media'], ['note.odt', 'Pictures']]) {
    const parts = await unzip(await samples[name]()), before = (await scrub({ [name]: await zip(parts) })).rows[0][2];
    assert.doesNotMatch(before, /another format/);
    const { rows: [[, , left]], bytes: [clean] } = await scrub({ [name]: await zip({ ...parts, [`${folder}/image8.svg`]: svg, [`${folder}/image9.pdf`]: await pdfOf() }) });
    assert.match(left, /metadata of 2 pictures or media files in another format/);
    assert.match(left, /paths to folders on a computer/);
    assert.equal((await unzip(clean))[`${folder}/image8.svg`].toString(), svg);
  }
});
test('Metadata Scrubber names the editing data of other programs in a PDF, and keeps the drawing of an Illustrator file', async () => {
  const pdf = await pdfOf(withDrawing);
  const { rows, bytes: [plain, drawing] } = await scrub({ 'logo.pdf': pdf, 'logo.ai': pdf });
  assert.match(rows[0][1], /^Removed: .*data that Illustrator stored to edit the file again/);
  assert.equal(rows[0][2], '');
  assert.doesNotMatch(rows[1][1], /Illustrator/);
  assert.match(rows[1][2], /data that Illustrator stored to edit the file again/);
  const drawingIn = async (bytes) => (await PDFDocument.load(bytes)).getPage(0).node.lookup(PDFName.of('PieceInfo'))?.toString();
  assert.equal(await drawingIn(plain), undefined);
  assert.match(await drawingIn(drawing), /the editable drawing/);
  assert.equal((await PDFDocument.load(drawing, { updateMetadata: false })).getAuthor(), undefined);
  const only = await pdfOf(withDrawing, ''), { rows: [[, result]] } = await scrub({ 'only.pdf': only });
  assert.match(result, /Illustrator/);
});
test('Metadata Scrubber says when a picture had no metadata, was cut off or had something behind it', async () => {
  const [plain] = (await scrub({ a: jpegOf('Ada') })).bytes;
  const { rows, bytes } = await scrub({ plain, 'named.jpg': jpegOf('Ada'), 'cut.jpg': plain.subarray(0, -2), 'motion.jpg': Buffer.concat([plain, Buffer.from('film')]) });
  assert.deepEqual(rows.map((row) => row[1]), ['No metadata found', 'Image metadata stripped', 'No metadata found; Cut-off end repaired', 'Image metadata stripped; 4 bytes behind the picture removed, where phones store a video or a second picture']);
  for (const clean of bytes) assert.deepEqual(clean, plain);
});

test('Metadata Scrubber names article threads, untyped XMP data and the file identifier of a PDF', async () => {
  const named = async (change) => (await scrub({ 'a.pdf': await pdfOf((document, page) => { delete document.context.trailerInfo.Info; change?.(document, page); }, '') })).rows[0].slice(1);
  assert.deepEqual(await named(), ['No metadata found', '']);
  const threads = (value) => (document, page) => {
    const thread = document.context.register(document.context.obj({ Type: 'Thread', I: { Title: PDFString.of('Leading story'), Author: PDFString.of('Ada Lovelace') } }));
    document.catalog.set(PDFName.of('Threads'), document.context.obj([thread]));
    if (value) page.node.set(PDFName.of('Tag'), PDFString.of(value));
  };
  assert.deepEqual(await named(threads()), ['Removed: names of authors and reviewers; titles and authors of article threads', '']);
  assert.match((await named(threads('by Ada Lovelace')))[1], /“Ada Lovelace” in a bookmark, form field or other entry/);
  const [clean] = (await scrub({ 'a.pdf': await pdfOf(threads(), '') })).bytes;
  assert.doesNotMatch(String(clean), /Lovelace|Leading/);
  assert.deepEqual(await named((document, page) => page.node.set(PDFName.of('Metadata'), document.context.register(document.context.stream('<x:xmpmeta/>')))), ['Removed: XMP metadata', '']);
  assert.deepEqual(await named((document) => { document.context.trailerInfo.ID = document.context.obj([PDFString.of('0123'), PDFString.of('0123')]); }), ['Removed: identifier of the file', '']);
  const notes = (count) => (document, page) => page.node.set(PDFName.of('Annots'), document.context.obj(Array.from({ length: count }, () => ({ Type: 'Annot', Subtype: 'Text', Rect: [0, 0, 9, 9] }))));
  assert.equal((await named(notes(1)))[1], '1 comment or drawing');
  assert.equal((await named(notes(2)))[1], '2 comments or drawings');
});
test('Metadata Scrubber names every picture or media file in a document that it did not clean', async () => {
  const parts = await unzip(await samples['letter.docx']()), names = ['psd', 'ai', 'webm', 'mkv', 'ogg', 'wav', 'flac', 'jp2', 'bmp', 'ico', 'gif', 'xyz'];
  const left = async (more) => (await scrub({ 'a.docx': await zip({ ...parts, ...more }) })).rows[0][2];
  assert.doesNotMatch(await left({}), /another format/);
  assert.match(await left(Object.fromEntries(names.map((name) => [`word/media/a.${name}`, 'dc:creator Ada']))), /metadata of 12 pictures or media files in another format/);
  assert.match(await left({ 'word/embeddings/film.webm': 'x' }), /metadata of 1 picture or media file in another format/);
});
test('names in tags behind a comment that never ends are still found', async () => {
  const parts = await unzip(await samples['letter.docx']());
  for (const start of ['', '<!-- a --><!--', '<![CDATA[', '<!--<![CDATA[', '<![CDATA[ x ]]><![CDATA[<!-- a --><!--']) {
    const bytes = await zip({ ...parts, 'word/media/a.svg': `<svg>${start}<g title="/home/ada/x.svg"/></svg>` });
    assert.match((await scrub({ 'a.docx': bytes })).rows[0][2], /paths to folders/, start);
  }
  assert.doesNotMatch((await scrub({ 'a.docx': await zip({ ...parts, 'word/media/a.svg': '<svg><!--<g title="/home/ada/x.svg"/>--></svg>' }) })).rows[0][2], /paths to folders/);
});

const scan = async (parts) => run('secret-scanner', { mode: 'ZIP archive', files: [new File([await zip(parts)], 'a.zip')] });
test('Secret Scanner lists PDFs in a ZIP as not scanned and small packed files as partly scanned', async () => {
  const packed = createCipheriv('aes-128-ctr', Buffer.alloc(16, 1), Buffer.alloc(16)).update(Buffer.alloc(400)).map((byte) => byte || 1);
  const pdf = Buffer.from(String(await pdfOf()).replaceAll('\0', ' '));
  const { stats, table, text } = await scan({ 'one.pdf': pdf, 'two.bin': packed, 'log.txt': '\x1b[31mok\x1b[0m 8=FIX.4.2\x019=65\x0135=A\x01'.repeat(50) });
  assert.deepEqual(stats, { 'Files scanned': 1, Findings: 0, 'Partly scanned': 1, 'Not scanned': 1 });
  assert.deepEqual(table.rows.map((row) => row.slice(0, 2)), [['Not scanned', 'one.pdf'], ['Partly scanned', 'two.bin']]);
  assert.match(table.rows[0][2], /PDF to Text/);
  assert.match(text, /does not cover the whole archive/);
});
test('Secret Scanner finishes with private keys in Base64 of every length, also over several lines', async () => {
  const key = Buffer.from(pemBlock('PRIVATE KEY')).toString('base64');
  for (const cut of [...Array.from({ length: 30 }, (_, i) => 54 + i), key.length]) {
    const value = key.slice(0, cut), { text, stats } = await run('secret-scanner', { mode: 'Text', input: `DB_PASSWORD=geheim42\nclient-key-data: ${value}\nkind: Config\n` });
    assert.equal(text, 'DB_PASSWORD=[REDACTED Password assignment]\nclient-key-data: [REDACTED Private key]\nkind: Config\n', cut);
    assert.equal(stats.Findings, 2);
  }
  const lines = key.match(/.{1,76}/g).join('\n');
  assert.equal((await run('secret-scanner', { mode: 'Text', input: `key:\n${lines}\nnext` })).text, 'key:\n[REDACTED Private key]\nnext');
  for (const odd of [`${key.slice(0, 40)}=${key.slice(40, 120)}`, `${key.slice(0, 61)}==${key.slice(0, 57)}`]) assert.ok(await run('secret-scanner', { mode: 'Text', input: odd }));
  const redacted = async (input) => (await run('secret-scanner', { mode: 'Text', input })).text;
  for (const at of [40, 61, 70, 100, 200]) assert.equal(await redacted(`k: ${key.slice(0, at)}=${key.slice(at, 400)}`), 'k: [REDACTED Private key]', String(at));
  const files = await scan({ '.env': 'DB_PASSWORD=geheim42', 'log.txt': key.slice(0, 57) });
  assert.equal(files.stats['Files scanned'], 2);
  assert.equal(files.stats.Findings, 2);
});
test('Secret Scanner hides the last line of a private key in Base64, and not the word behind the key', async () => {
  const redacted = async (input) => (await run('secret-scanner', { mode: 'Text', input })).text;
  let short = 0;
  for (let more = 0; more < 60; more++) {
    // Keys of every length, so that the last line has every length and the END line is cut everywhere.
    const pem = `-----BEGIN PRIVATE KEY-----\n${'MIIEvQIBADANBgkq'.repeat(12)}${'A'.repeat(more)}\n-----END PRIVATE KEY-----\n`, lines = Buffer.from(pem).toString('base64').match(/.{1,64}/g);
    short += Number(lines.at(-1).length < 40 && !lines.at(-1).endsWith('='));
    assert.equal(await redacted(`tls.key: |\n${lines.map((line) => '    ' + line).join('\r\n')}\r\nname: a`), 'tls.key: |\n    [REDACTED Private key]\r\nname: a', String(more));
    assert.equal(await redacted(`${lines.join('\n')}\nnext\nword`), '[REDACTED Private key]\nnext\nword', String(more));
    assert.equal(await redacted(`KEY="${lines.join('\n')}"\nnext`), 'KEY="[REDACTED Private key]"\nnext', String(more));
  }
  assert.ok(short > 5);
  const cut = Buffer.from('-----BEGIN PRIVATE KEY-----\n' + 'MIIEvQIBADANBgkq'.repeat(12)).toString('base64').match(/.{1,64}/g).slice(0, 3);
  assert.equal(await redacted(`a:\n  ${cut.join('\n  ')}\nnext`), 'a:\n  [REDACTED Private key]\nnext');
});
test('Secret Scanner finds every login of a curl command', async () => {
  for (const [input, clean, preview] of [
    ['curl --proxy-user ada:geheim77 --user bob:second22 https://x', 'curl --proxy-user ada:# --user bob:# https://x', 'curl --proxy-user ada:… --user bob: …'],
    ['curl -U ada:geheim77 -u bob:second22 https://x', 'curl -U ada:# -u bob:# https://x', 'curl -U ada:… -u bob: …'],
    ['curl -u ada:geheim77 https://x | curl -s -u bob:second22 https://y', 'curl -u ada:# https://x | curl -s -u bob:# https://y', 'curl -s -u bob: …'],
  ]) {
    const { text, table: { rows } } = await run('secret-scanner', { mode: 'Text', input });
    assert.equal(text.replaceAll('[REDACTED Password assignment]', '#'), clean);
    assert.deepEqual(rows.map((row) => row[2]).at(-1), preview);
  }
  assert.equal((await run('secret-scanner', { mode: 'Text', input: 'sort -u ada:geheim77' })).stats.Findings, 0);
});
test('a value on the line below a comment belongs to the name in front of the comment', async () => {
  const redacted = async (input) => (await run('secret-scanner', { mode: 'Text', input })).text.replaceAll('[REDACTED Password assignment]', '#');
  assert.equal(await redacted('password: # see token: # there\n  "geheim42"\nname: a'), 'password: # see token: # there\n  "#"\nname: a');
  assert.equal(await redacted('password = "geheim42" // first part\n  "s3cret77"\n'), 'password = "#"\n');
});
test('no preview of Secret Scanner shows a value that was found', async () => {
  for (const [input, values, preview] of [
    ['mysql --user=ada --password=geheim77 -ps3cret db', ['geheim77', 's3cret'], 'mysql --user=ada --password=… -p …'],
    ['curl -H "X-Api-Key: 1234abcd5678" -u ada:s3cret https://x', ['1234abcd5678', 's3cret'], 'curl -H "X-Api-Key: …" -u ada: …'],
    ['sshpass -p geheim77 ssh ada@nas', ['geheim77'], 'sshpass -p …'],
  ]) {
    const { table: { rows }, text } = await run('secret-scanner', { mode: 'Text', input });
    for (const value of values) assert.ok(!text.includes(value) && !JSON.stringify(rows).includes(value), JSON.stringify(rows));
    assert.ok(rows.some((row) => row[2] === preview), JSON.stringify(rows));
  }
});
// Eight times as much text may take at most 24 times as long. Work that grows with the square of the length takes 64 times.
function assertEven(make, work, count, name) {
  const time = (input) => { const before = processorTime(); work(input); return processorTime() - before; };
  const few = make(count), many = make(count * 8);
  let short = 0, rounds = 0;
  while (short < 100) { short += time(few); rounds++; }
  const long = Math.min(time(many), time(many));
  assert.ok(long < 24 * short / rounds, `${name}: ${long} ms, and ${short / rounds} ms for an eighth`);
}
test('long texts of BEGIN lines, digits and spaces are read in even time', async () => {
  const { findSecrets } = await import('../../src/shared/secrets.js'), { pemBlocks } = await import('../../src/shared/certificates.js');
  const begin = '-----BEGIN PRIVATE KEY-----\n', letters = (input) => tools['a1z26-codec'].run({ input, mode: 'Numbers to Letters' });
  assertEven((count) => begin.repeat(count) + begin.replace('BEGIN', 'END'), findSecrets, 2000, 'findSecrets');
  for (const unit of ['token = # todo ', 'password: // ', 'token= #"', 'password: "a1b2c3d4" # ', 'key: “', 'key: “\n']) assertEven((count) => unit.repeat(count), findSecrets, 1500, unit);
  assertEven((count) => begin.repeat(count) + begin.replace('BEGIN PRIVATE', 'END OTHER'), pemBlocks, 2000, 'pemBlocks');
  assertEven((count) => `1 ${' '.repeat(count)}&`, letters, 20000, 'spaces');
  assertEven((count) => ','.repeat(count), letters, 20000, 'commas');
});

test('AES Cipher says that the IV in the text is cut', async () => {
  const values = { mode: 'Decrypt GCM', key: '00112233445566778899aabbccddeeff', input: 'IV (hex): 123\n\nAAAA' };
  await assert.rejects(run('aes-cipher', { ...values, iv: '' }), /The IV in the text is not complete\./);
  await assert.rejects(run('aes-cipher', { ...values, iv: '123' }), /The IV is not complete hexadecimal text\./);
});
test('AES Cipher makes a new IV for each encryption and reads it from the text only to decrypt', async () => {
  const key = '00112233445566778899aabbccddeeff', ivs = new Set();
  const ivOf = ({ stats }) => stats['IV (hex)'];
  for (const from of ['GCM', 'CTR', 'CBC']) for (const to of ['GCM', 'CTR', 'CBC']) {
    const one = await run('aes-cipher', { mode: `Encrypt ${from}`, key, iv: '', input: 'PIN 4711' });
    const two = await run('aes-cipher', { mode: `Encrypt ${to}`, key, iv: '', input: one.text });
    ivs.add(ivOf(one)).add(ivOf(two));
    const back = await run('aes-cipher', { mode: `Decrypt ${to}`, key, iv: '', input: two.text });
    assert.equal(back.text, one.text);
    assert.equal((await run('aes-cipher', { mode: `Decrypt ${from}`, key, iv: '', input: back.text })).text, 'PIN 4711');
  }
  assert.equal(ivs.size, 18);
  const typed = await run('aes-cipher', { mode: 'Encrypt CBC', key, iv: '0x' + '0f'.repeat(16), input: 'PIN 4711' }), cipher = createCipheriv('aes-128-cbc', Buffer.from(key, 'hex'), Buffer.alloc(16, 15));
  assert.equal(typed.text.split('\n').at(-1), Buffer.concat([cipher.update('PIN 4711'), cipher.final()]).toString('base64'));
});
test('JWT tools explain what is wrong with a token and accept the word Bearer in front of it', async () => {
  const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.abc';
  for (const id of ['jwt-decoder', 'jwt-inspect']) {
    const plain = (await run(id, { token })).text;
    for (const other of [`Bearer ${token}`, `Authorization: Bearer ${token}\n`, token.replace('In0', 'In\n0')]) assert.equal((await run(id, { token: other })).text, plain);
    await assert.rejects(run(id, { token: 'bnVsbA.bnVsbA.x' }), /This is not a JWT: its first part does not name an algorithm\./);
    await assert.rejects(run(id, { token: 'a!.b.c' }), /This is not a JWT: its first part is not readable\./);
    await assert.rejects(run(id, { token: 'eyJhbGciOiJIUzI1NiJ9.b!.c' }), /This is not a JWT: its second part is not readable\./);
    assert.match((await run(id, { token: 'eyJhbGciOiJIUzI1NiJ9.bnVsbA.x' })).text, /"payload": null/);
  }
  const signed = await run('jwt-generator', { payload: '{"sub":"a"}', secret: 's'.repeat(32), algorithm: 'HS256', expires: 0 });
  assert.equal((await run('jwt-decoder', { token: `bearer ${signed.replace('.', '.\n')}`, secret: 's'.repeat(32) })).stats.Signature, 'Valid');
  await assert.rejects(run('jwt-generator', { payload: '{', secret: 's'.repeat(32), algorithm: 'HS256', expires: 0 }), /The claims are not valid JSON/);
});
test('OpenPGP Tool explains keys and messages that are not complete', async () => {
  for (const [mode, kind, field] of [['Inspect key', 'PUBLIC KEY BLOCK', 'key'], ['Decrypt', 'MESSAGE', 'input']]) for (const body of ['', '\n\ngarb!age\n-----END PGP -----', `\n\nAAAA\n=AAAA\n-----END PGP ${kind}-----`]) {
    await assert.rejects(run('openpgp-tool', { mode, input: '', key: '', passphrase: 'x', [field]: `-----BEGIN PGP ${kind}-----${body}` }), /This (?:key|message) cannot be read\. It may be incomplete/);
  }
});
test('Decrypt Text says that a text was not encrypted by LocalKit, whatever it is', async () => {
  for (const input of ['not base64!', 'abc', 'YWJj', 'ä']) await assert.rejects(run('decrypt-text', { input, secret: '12345678' }), /This input does not have the LocalKit encryption format\./);
});

test('A1Z26 gives back texts whose words have only one letter', async () => {
  const there = async (input) => (await run('a1z26-codec', { input, mode: 'Letters to Numbers' })).text;
  const back = async (input) => (await run('a1z26-codec', { input, mode: 'Numbers to Letters' })).text;
  const upper = (text) => text.replace(/[a-z]/g, (letter) => letter.toUpperCase());
  for (const text of ['Q&A', "I'm", 'A.B.C.', 'U.S.', 'e.g. x', 'a, b', 'a,b,c', 'a\nb c', 'a\tb', 'a/b', 'and/or', 'http://x.y', 'R&D team', "don't", 'plan b', 'a, b,\n\nc,']) assert.equal(await back(await there(text)), upper(text));
  let seed = 7;
  const next = (count) => (seed = (seed * 48271) % 2147483647) % count;
  for (let i = 0; i < 4000; i++) {
    const text = Array.from({ length: 1 + next(9) }, () => 'aBz  ,,//--&.\n\té'[next(16)]).join('');
    assert.equal(await back(await there(text)), upper(text), JSON.stringify([text, await there(text)]));
  }
  for (const list of ['8 5 12 12 15', '8,5,12, 12,15,', '8\n5\n12\n12\n15', '8-5-12-12-15']) assert.equal((await back(list)).trim(), 'HELLO');
  assert.equal(await back('8 9 / 13 15 13'), 'HI MOM');
  // Made by version 1.1.0
  assert.equal(await back('1, / 2'), 'A, B');
});

// openssl req -x509 -newkey ed25519 -nodes -subj /CN=old -not_before 00010101000000Z -not_after 00500101000000Z
const yearOne = 'MIIBNDCB56ADAgECAhQajR0tWlDznsXxHK3zv+4//Y1DgDAFBgMrZXAwDjEMMAoGA1UEAwwDb2xkMCIYDzAwMDEwMTAxMDAwMDAwWhgPMDA1MDAxMDEwMDAwMDBaMA4xDDAKBgNVBAMMA29sZDAqMAUGAytlcAMhAHv23Mli9PA8gEbzFO6i8nHHPGz2ybzFMfHanylWgTW0o1MwUTAdBgNVHQ4EFgQUlbMR+XP+eFVY2IGUeIo/U/hOFjIwHwYDVR0jBBgwFoAUlbMR+XP+eFVY2IGUeIo/U/hOFjIwDwYDVR0TAQH/BAUwAwEB/zAFBgMrZXADQQBCV3yAvOhugeqyNqWGoqx7QDXP22X0SaurzBKahAazs/j/AUfJtYp+q1Lvl03S1wpDyz8cdO9X6Y0TGx5rdw8A';
test('certificates from the first century keep their year', async () => {
  const { stats } = await run('cert-inspector', { input: `-----BEGIN CERTIFICATE-----\n${yearOne}\n-----END CERTIFICATE-----\n` });
  assert.deepEqual([stats['Not before'], stats['Not after']], ['0001-01-01', '0050-01-01']);
});
test('Certificate Chain Sorter keeps one copy of a certificate that is there twice', async () => {
  const sample = tools['cert-chain-sorter'].fields[0].value, other = `-----BEGIN CERTIFICATE-----\n${yearOne}\n-----END CERTIFICATE-----\n`;
  const twice = await run('cert-chain-sorter', { input: sample + sample });
  assert.equal(twice.stats.Certificates, 1);
  assert.equal(twice.note, '1 repeated certificate was left out.');
  assert.equal(twice.text, (await run('cert-chain-sorter', { input: sample })).text);
  assert.match((await run('cert-chain-sorter', { input: sample + other + sample + other })).note, /2 repeated certificates were left out\. The last certificate does not belong/);
});
test('text boxes that can hold a private key are never stored', () => {
  for (const id of ['cert-inspector', 'cert-chain-sorter', 'cert-expiry-report', 'pem-bundle-splitter', 'pem-der-converter']) assert.equal(tools[id].fields.find((field) => field.id === 'input').secret, true, id);
});

test('custom tools keep hidden fields and the ids of their fields, and no control of one stands in place of a part of the form', async () => {
  const { readCustomTool } = await import('../../src/shared/custom-tools.js'), { collectValues, controlName, fieldOf, FORM_MEMBERS } = await import('../../src/shared/fields.js');
  const ids = ['version', 'elements', ':elements', 'run', '__proto__', 'pin'], types = ['hidden', 'textarea', 'text', 'text', 'text', 'Password'];
  const entry = { id: 'mine', run: 'values => ({ text: JSON.stringify(values) })', fields: ids.map((id, i) => ({ id, type: types[i], value: id === 'version' ? '3' : undefined })) };
  const imported = readCustomTool(entry), loaded = readCustomTool(JSON.parse(JSON.stringify(imported)), undefined, { stored: true });
  assert.deepEqual(imported.fields.map(({ type }) => type), ['hidden', 'textarea', 'text', 'text', 'text', 'password']);
  assert.deepEqual(loaded.fields.map(({ id }) => id), ids);
  const names = ids.map(controlName);
  assert.deepEqual(names, ['version', ':elements', '::elements', 'run', '__proto__', 'pin']);
  assert.deepEqual(names.map((name) => fieldOf({ name })), ids);
  // A hidden field keeps the value of the tool, also when a draft or recipe holds an older one.
  const { values } = collectValues(loaded.fields, Object.fromEntries(ids.map((id) => [id, 'v ' + id])));
  assert.deepEqual(Object.entries(JSON.parse((await loaded.start(values)).text)), ids.map((id) => [id, id === 'version' ? '3' : 'v ' + id]));
  const page = ['main.js', 'page-parts.js', 'recipes-page.js', 'result-view.js', 'your-files.js'].map((name) => readFileSync(new URL('../../src/' + name, import.meta.url), 'utf8')).join('\n');
  const used = [...page.matchAll(/(?<![\w"'#-])form\??\.([a-zA-Z]+)/g)].map((match) => match[1]);
  assert.ok(used.length > 10);
  assert.deepEqual(used.filter((name) => !FORM_MEMBERS.has(name)), []);
});
test('a recipe passes text on to a field with any id', async () => {
  const { fillStep } = await import('../../src/shared/recipes.js');
  const { values } = await fillStep({ name: 'Mine', fields: [{ id: '__proto__', type: 'textarea', value: '' }] }, { values: {} }, 0, { text: 'hello' }, () => true);
  assert.deepEqual(Object.entries(values), [['__proto__', 'hello']]);
});
