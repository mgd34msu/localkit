// Damaged archives, unusual names in ZIP files, large damaged gzip files, short text files and medical pictures.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { BlobReader, BlobWriter, TextReader, ZipReader, ZipWriter } from '@zip.js/zip.js';
import { decodeText, rewriteLines } from '../../src/shared/decode.js';
import { dicomPicture, readDicom } from '../../src/shared/dicom.js';
import { nameTypes, receivingField } from '../../src/shared/file-routing.js';
import { crc32, gunzip, gunzipParts, inflateStart } from '../../src/shared/gzip.js';
import { typeOfName } from '../../src/shared/results.js';
import { readTable } from '../../src/shared/table-files.js';
import { readTar, writeTar } from '../../src/shared/tar-files.js';
import { inTurns } from '../../src/shared/turns.js';
import { tools } from '../../src/tools/files.js';
import { tools as playgrounds } from '../../src/tools/playgrounds.js';
import { tools as security } from '../../src/tools/security.js';
import { dicomFile, picture, zipFile } from '../verification/file-samples.mjs';

const run = (id, values, from = tools) => from[id].run({ ...Object.fromEntries(from[id].fields.map((field) => [field.id, field.value])), ...Object.fromEntries(Object.entries(values).map(([id, value]) => [id, value instanceof File ? [value] : value])) }, { progress() {} });
const contents = async (result) => Promise.all(result.files.map(async ({ name, blob }) => [name, await blob.text()]));
const named = (name, bytes, options) => new File([bytes], name, options);
const six = Array.from({ length: 6 }, (_, i) => ({ name: `f${i}.txt`, data: new Uint8Array(2800).fill(65 + i), mtime: 1588766400 }));
const sixTar = Buffer.concat(writeTar(six)), STEP = 512 + 3072;
const complete = (count) => six.slice(0, count).map(({ name, data }) => [name, Buffer.from(data).toString()]);

test('the tools for line ends leave a file alone that is not text, because it would be damaged', async () => {
  const png = named('photo.png', Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex')), text = named('a.txt', 'a \r\nb'), wide = named('w.txt', Buffer.from('\ufeffa\r\nb', 'utf16le')), empty = named('empty.txt', '');
  await assert.rejects(run('eol-fixer', { files: png }), /^Error: photo\.png is not a text file\.$/);
  assert.deepEqual(await contents(await run('eol-fixer', { files: text })), [['a.txt', 'a\nb\n']]);
  assert.equal((await run('eol-fixer', { files: empty })).files[0].name, 'empty.txt');
  await assert.rejects(run('line-ending-converter', { files: png }), /^Error: photo\.png is not a text file\.$/);
  await assert.rejects(run('line-ending-converter', { files: [png, png] }), /are not text files\.$/);
  const { stats, table, files, note } = await run('line-ending-converter', { files: [png, text, wide, empty] });
  assert.deepEqual([stats.Files, table.rows.map(([name]) => name), files.map(({ name }) => name), note], [3, ['a.txt', 'w.txt', 'empty.txt'], ['a.txt', 'w.txt', 'empty.txt'], 'photo.png is not a text file and was left out.']);
  assert.equal(Buffer.from(await files[1].blob.arrayBuffer()).toString('utf16le'), '\ufeffa\nb');
});

test('a picture under the name of a text file is not read as text', async () => {
  const picture = (name) => named(name, Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex')), refused = (name) => ({ message: `${name} is not a text file.` });
  for (const id of ['encoding-converter', 'encoding-detector']) {
    await assert.rejects(run(id, { files: picture('a.txt') }), refused('a.txt'), id);
    for (const [text, encoding] of [['Gr\u00fc\u00dfe\n', 'latin1'], ['\ufeffa\r\nb', 'utf16le'], ['', 'utf8']]) assert.equal((await run(id, { files: named('b.txt', Buffer.from(text, encoding)) })).text, text.replace('\ufeff', ''), `${id} ${encoding}`);
  }
  await assert.rejects(run('sums-verifier', { files: picture('a.sha256'), data: named('b.txt', 'b') }), refused('a.sha256'));
  await assert.rejects(run('openapi-explorer', { files: picture('a.json') }, playgrounds), refused('a.json'));
  for (const name of ['a.csv', 'a.tsv', 'a.json', 'a.jsonl']) await assert.rejects(readTable(picture(name)), refused(name));
});

test('a TAR that is cut off offers the complete files and names the first incomplete one', async () => {
  const note = /cut off: "f2\.txt" should have 2800 bytes, but only 1320 are there\. Only the files before that place are listed/;
  for (const [id, values] of [['tar-browser', (files) => ({ files })], ['tar-tool', (archiveFile) => ({ mode: 'Browse', archiveFile })], ['7z-browser', (files) => ({ files })]]) {
    const plain = await run(id, values(named('cut.tar', sixTar.subarray(0, 9000))));
    assert.deepEqual(await contents(plain), complete(2), id);
    assert.match(plain.note, note, id);
    // The same inside gzip, whether the TAR or the gzip file was cut
    const packed = await run(id, values(named('cut.tgz', gzipSync(sixTar.subarray(0, 9000)))));
    assert.deepEqual([await contents(packed), note.test(packed.note)], [complete(2), true], id);
    for (const level of [0, 9]) {
      const whole = gzipSync(Buffer.concat(writeTar(six.slice(0, 5))), { level });
      const cut = await run(id, values(named('cut.tgz', whole.subarray(0, level ? whole.length - 12 : 9000))));
      assert.match(cut.note, /^This gzip file is cut off/, id);
      const found = await contents(cut);
      assert.ok(found.length >= 2);
      assert.deepEqual(found, complete(found.length));
    }
  }
  const converted = await run('archive-converter', { files: named('cut.tar', sixTar.subarray(0, 9000)), target: 'TAR' });
  assert.match(converted.note, note);
  assert.deepEqual(readTar(new Uint8Array(await converted.files[0].blob.arrayBuffer())).entries.map((entry) => entry.name), ['f0.txt', 'f1.txt']);
  await assert.rejects(run('tar-browser', { files: named('cut.tar', sixTar.subarray(0, 700)) }), /cut off: "f0\.txt"/);
});
test('the files around a damaged TAR header are listed, as by GNU tar', async () => {
  const damaged = Buffer.from(sixTar);
  damaged[3 * STEP + 5] ^= 1;
  const { entries, problem } = readTar(new Uint8Array(damaged));
  assert.match(problem, /damaged after "f2\.txt"/);
  const folder = await mkdtemp(join(tmpdir(), 'localkit-tar-'));
  try {
    await writeFile(join(folder, 'x.tar'), damaged);
    let listed = '';
    try { listed = execFileSync('tar', ['-tf', join(folder, 'x.tar')], { stdio: 'pipe' }).toString(); } catch (error) { listed = error.stdout.toString(); }
    assert.deepEqual(entries.map((entry) => entry.name), listed.trim().split('\n'));
  } finally { await rm(folder, { recursive: true, force: true }); }
  for (const { name, read } of entries) assert.ok(Buffer.from(read()).equals(six.find((item) => item.name === name).data), name);
  // Empty blocks in the content of the damaged entry are not the end of the archive.
  const zeros = Buffer.concat(writeTar([six[0], { name: 'zeros', data: new Uint8Array(4096) }, six[5]]));
  zeros[STEP + 1] ^= 1;
  assert.deepEqual(readTar(new Uint8Array(zeros)).entries.map((entry) => entry.name), ['f0.txt', 'f5.txt']);
});
test('7z Browser and Archive Converter say that the end of a TAR is missing', async () => {
  const edge = sixTar.subarray(0, 2 * STEP), expected = 'The archive has no end mark. If it was cut off, files are missing from this list.';
  for (const [name, bytes, note] of [['edge.tar', edge, expected], ['edge.tgz', Buffer.concat([gzipSync(edge), Buffer.from('1234567')]), expected + ' 7 bytes after the gzip data were ignored.'], ['whole.tar', sixTar, '']]) {
    for (const [id, target] of [['7z-browser'], ['archive-converter', 'ZIP'], ['archive-converter', 'TAR']]) assert.equal((await run(id, { files: named(name, bytes), target })).note, note, `${id} ${name}`);
  }
});

test('one unusual name does not make a ZIP unreadable', async () => {
  for (const [path, clean] of [['/abs.txt', 'abs.txt'], ['../up.txt', 'up.txt'], ['C:/x.txt', 'C_/x.txt'], ['\\back.txt', 'back.txt']]) {
    const files = named('odd.zip', zipFile([[path, 'one'], ['b.txt', 'two']]));
    const result = await run('zip-tool', { files });
    assert.deepEqual(await contents(result), [[clean, 'one'], ['b.txt', 'two']]);
    assert.deepEqual(result.table.rows.map((row) => row[0]), [path, 'b.txt']);
    assert.equal((await run('zip-doctor', { files })).stats.OK, 2, path);
    assert.deepEqual((await run('cbz-reader', { files })).stats.Pages, 0);
    assert.equal((await run('secret-scanner', { mode: 'ZIP archive', files }, security)).stats['Files scanned'], 2);
  }
  // Two names that become the same one
  assert.deepEqual(await contents(await run('zip-tool', { files: named('two.zip', zipFile([['/a.txt', 'one'], ['a.txt', 'two']])) })), [['a (1).txt', 'one'], ['a.txt', 'two']]);
});
test('Archive Converter writes names that stay inside the folder', async () => {
  const names = ['../up.txt', 'a/../../b.txt', 'C:/x.txt', '/abs.txt', '..a/b..txt', 'x:y.txt', '/C:/y.txt', '..//D:/z.txt'];
  const tar = named('odd.tar', Buffer.concat(writeTar(names.map((name) => ({ name, data: Buffer.from(name) })))));
  const wanted = ['up.txt', 'a/b.txt', 'C_/x.txt', 'abs.txt', '..a/b..txt', 'x:y.txt', 'C_/y.txt', 'D_/z.txt'];
  const zip = await run('archive-converter', { files: tar, target: 'ZIP' }), entries = await new ZipReader(new BlobReader(zip.files[0].blob), { useWebWorkers: false, filenameValidation: 'tolerant' }).getEntries();
  assert.deepEqual(entries.map((entry) => entry.filename), wanted);
  assert.match(zip.note, /^5 names lead out of the folder that an archive is unpacked into and were changed, for example "\.\.\/up\.txt"\.$/);
  const back = await run('archive-converter', { files: tar, target: 'TAR' });
  assert.deepEqual(readTar(new Uint8Array(await back.files[0].blob.arrayBuffer())).entries.map((entry) => [entry.name, Buffer.from(entry.read()).toString()]), wanted.map((name, i) => [name, names[i]]));
});
test('ZIP Tool keeps the plain name for the last copy and explains names without an encoding', async () => {
  const few = [['a.txt', 'OLD'], ['b.txt', 'b'], ['a.txt', 'NEW!']], note = '"a.txt" is in this archive 2 times. All copies are offered. The last one keeps the plain name.';
  const three = await run('zip-tool', { files: named('rep.zip', zipFile(few)) });
  assert.deepEqual([await contents(three), three.note], [[['a (1).txt', 'OLD'], ['b.txt', 'b'], ['a.txt', 'NEW!']], note]);
  const many = await run('zip-tool', { files: named('rep.zip', zipFile([few[0], few[1], ['c', 'c'], ['d', 'd'], ['e', 'e'], few[2]])) });
  const packed = await run('zip-tool', { files: named('extracted.zip', many.files[0].blob), filter: '.txt' });
  assert.deepEqual([many.note, await contents(packed)], [note, [['a (1).txt', 'OLD'], ['b.txt', 'b'], ['a.txt', 'NEW!']]]);
  for (const id of ['zip-tool', 'zip-browser']) assert.match((await run(id, { files: named('old.zip', zipFile([[Buffer.from([0x93, 0xfa, 0x2e, 0x74]), 'x']])) })).note, /read as CP437/);
  assert.equal((await run('zip-tool', { files: named('new.zip', zipFile([['日本.txt', 'x']])) })).note, '');
});
test('messages about ZIP files name the file and say what is wrong', async () => {
  const two = [['a.txt', 'hello'], ['b.txt', 'two']], whole = zipFile(two);
  for (const id of ['zip-tool', 'zip-browser', 'zip-doctor', 'cbz-reader', 'secret-scanner']) {
    const refused = (name, bytes, message) => assert.rejects(run(id, { mode: 'ZIP archive', files: named(name, bytes) }, id === 'secret-scanner' ? security : tools), { message }, `${id} ${name}`);
    await refused('contract.pdf', '%PDF-1.4\n' + 'x'.repeat(300), '"contract.pdf" is not a ZIP archive.');
    await refused('empty.zip', '', '"empty.zip" is not a ZIP archive.');
    await refused('cut.zip', whole.subarray(0, -30), '"cut.zip" is a ZIP archive that is cut off: the list of files at its end is missing.');
    await refused('start.zip', whole.subarray(0, 10), '"start.zip" is a ZIP archive that is cut off: the list of files at its end is missing.');
    const list = Buffer.from(whole);
    list[whole.indexOf('PK\x01\x02') + 2] = 9;
    await refused('list.zip', list, 'The list of files in "list.zip" is damaged and cannot be read.');
  }
  const locked = {};
  for (const zipCrypto of [true, false]) {
    const writer = new ZipWriter(new BlobWriter(), { password: 'right', zipCrypto, useWebWorkers: false });
    await writer.add('e.txt', new TextReader('secret'));
    locked[zipCrypto] = named('locked.zip', await writer.close());
    await assert.rejects(run('zip-tool', { files: locked[zipCrypto] }), { message: '"e.txt" is protected by a password. Enter the password of the archive.' });
    assert.deepEqual(await contents(await run('zip-tool', { files: locked[zipCrypto], password: 'right' })), [['e.txt', 'secret']]);
  }
  await assert.rejects(run('zip-tool', { files: locked.false, password: 'no' }), { message: 'The password for "e.txt" is wrong.' });
  await assert.rejects(run('zip-tool', { files: named('b.zip', zipFile(two, { method: 12 })) }), { message: '"a.txt" could not be read: this kind of compression cannot be read here. 7z Browser reads more kinds.' });
  const wrong = named('b.zip', zipFile(two, { wrong: 0 }));
  await assert.rejects(run('zip-tool', { files: wrong }), { message: '"a.txt" could not be read: the checksum does not match. Other files can be extracted with the filter.' });
  assert.deepEqual(await contents(await run('zip-tool', { files: wrong, filter: 'b.' })), [['b.txt', 'two']]);
  assert.deepEqual((await run('zip-doctor', { files: wrong })).table.rows, [['a.txt', 'Corrupt: the checksum does not match'], ['b.txt', 'OK']]);
});

test('a large damaged gzip file lets the page respond and can be stopped', async () => {
  const text = Buffer.from(Array.from({ length: 700000 }, (_, i) => (Math.imul(i, 2654435761) >>> 0).toString(36) + ' line\n').join(''));
  const packed = new Uint8Array(gzipSync(text)), cut = packed.subarray(0, packed.length - 1000);
  // Timers run while one long part is read.
  let turns = 0;
  const timer = setInterval(() => turns++);
  const slow = await gunzipParts(packed);
  clearInterval(timer);
  assert.ok(turns > 1, String(turns));
  assert.ok(gunzipSync(packed).equals(slow.bytes));
  await assert.rejects(gunzip(cut), (error) => { assert.match(error.message, /cut off/); return text.subarray(0, error.data.length).equals(error.data) && error.data.length > text.length * 0.9; });
  const stopped = new AbortController(), work = gunzip(cut, { signal: stopped.signal });
  stopped.abort();
  await assert.rejects(work, { name: 'AbortError' });
  assert.equal(crc32(text.subarray(1000), crc32(text.subarray(0, 1000))), crc32(text));
  assert.equal(Buffer.from(await inflateStart(new Uint8Array([...gzipSync('hello').subarray(10, -8), 1, 2, 3]))).toString(), 'hello');
});

test('long work gives the page a turn, ends when it is stopped, and returns its result', async () => {
  const busy = (time) => { for (const end = performance.now() + time; performance.now() < end;); };
  const steps = function* (count) { for (let i = 0; i < count; i++) { busy(15); yield; } return 'done'; };
  let turns = 0;
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { turns++; port2.postMessage(0); };
  port2.postMessage(0);
  assert.equal(await inTurns(steps(12), { length: 30 }), 'done');
  port1.close();
  assert.ok(turns >= 3, `${turns} turns`);
  const stop = new AbortController(), run = inTurns(steps(1000), { length: 30, signal: stop.signal });
  setTimeout(() => stop.abort(new Error('stopped')), 50);
  await assert.rejects(run, /stopped/);
});
test('a short text with a zero byte is not UTF-16', () => {
  const bytes = (text) => Uint8Array.from(Buffer.from(text, 'latin1'));
  for (const text of ['a\0b\n', 'ab\0\n', '\0abc', 'abc\0', 'a,\0b', '1\nx\na\0', 'a\0b\0c\n', '10:\x0020:30', 'b\n\0\n', 'a\0b\0aa', 'b\x0010:\0', 'id\n0\n\0', 'A0B0\n\0', 'F0F0\n\0', 'backup\n\0', 'IMPORT\0\n', '1\n2\n\n\0', 'agus\0Svezia\0', 'do\x01const', '\x02opt-in\0', 'do=const\n\0', '\x03tSile', 'dTurcach\x01\0']) {
    const found = decodeText(bytes(text));
    assert.deepEqual([found.text, found.encoding, found.certain], [text, 'utf-8', true], JSON.stringify(text));
    assert.equal(Buffer.from(rewriteLines(bytes(text), { ending: '\r\n' }).bytes).toString(), text.replaceAll('\n', '\r\n'));
  }
  // Words in Windows-1252, and UTF-8 behind a zero byte
  for (const text of ['\0suédois', 'La Réunion\n\0', 'a\0=\0Afganistán', 'an Rúis\0', 'alemán\n\0', 'chinês\n\0', '\0\nSíerra']) assert.deepEqual([decodeText(bytes(text)).text, decodeText(bytes(text)).encoding], [text, 'windows-1252']);
  for (const text of ['\0\nКипр', '\0\nסין', '\0a\0=Ελλάδα']) assert.equal(decodeText(new Uint8Array(Buffer.from(text))).text, text);
  // Short UTF-16 files without a mark, as Windows programs write them
  for (const text of ['a', 'hi', '1\r\n', 'a\r\nb', '中\r\n', '你好\r\n', '最後\r\n', '一二三', 'key=値\r\n', 'été\r\n', 'да\r\n', 'नमस्ते\r\n', 'aनमस्ते', 'ਨਾਮ ਸਿੰਘ',
    'はい\n', 'ねこ\r\n', 'はい いいえ', 'さくら\n', 'मलयालम\nवियतनामी\n', 'फ्रान्स\nयुक्रेनियन\n', 'चीनी\n', '힌디어\n', 'ਚੀਨ\n', '乌克兰\n', '南韓\n', 'ab物', 'OK中',
    // Their bytes hold 1A, which no text has, or such that are not valid UTF-8, or valid only by chance.
    '多米尼克\n', 'a=오스트리아', '塔吉克斯坦\n', '乌兹别克斯坦\r\n', '坦桑尼亚 未知地区', '多米尼克 伊拉克', '7黑山', '不明な地域;', '가나;', 'a=ጂቡቲ', '布韦岛', 'चीन',
    // Everyday Chinese characters, whose bytes are letters and signs or a line break.
    '上海\n', '上午\n', '上来\n', '上次\n', '三天\n', '不是\n', '不用\n', '你好\n', '你好!', '你好\t', '你好。', '你好，再见。', '谢谢！', '再见\n', '中国\n', '東京\n', '結束：高雄\r\n', '你好😀']) {
    const little = Buffer.from(text, 'utf16le');
    for (const [stored, encoding] of [[little, 'utf-16le'], [Buffer.from(little).swap16(), 'utf-16be']]) assert.deepEqual([decodeText(new Uint8Array(stored)).text, decodeText(new Uint8Array(stored)).encoding], [text, encoding]);
  }
});

const PIXELS = 0x7fe00010;
const words = (...values) => { const out = Buffer.alloc(values.length * 2); values.forEach((value, i) => out.writeUInt16LE(value & 0xffff, i * 2)); return out; };
const shown = async (elements) => { const { data, range } = await dicomPicture(await readDicom(new Uint8Array(dicomFile('.1', elements)))); return { range, reds: [...data].filter((_, i) => i % 4 === 0) }; };
test('DICOM pictures whose lowest value is white name the ends the right way round', async () => {
  const eight = await shown([...picture(4, 1, 8, { colours: 'MONOCHROME1' }), [PIXELS, 'OB', Buffer.from([0, 1, 19, 255])]]);
  assert.deepEqual(eight, { range: '255 to 0', reds: [255, 254, 236, 0] });
  assert.deepEqual(await shown([...picture(3, 1, 16, { colours: 'MONOCHROME1' }), [PIXELS, 'OW', words(0, 400, 837)]]), { range: '837 to 0', reds: [255, 133, 0] });
  assert.equal((await shown([...picture(3, 1, 16), [PIXELS, 'OW', words(0, 400, 837)]])).range, '0 to 837');
});
test('DICOM filler of signed pixels may be stored as an unsigned number', async () => {
  const pixels = [PIXELS, 'OW', words(-2000, 20, 150, 279)], expected = { range: '20 to 279', reds: [0, 0, 128, 255] };
  for (const more of [[[0x00280120, 'US', [63536]]], [[0x00280120, 'SS', [-2000]]], [[0x00280120, 'US', [63536]], [0x00280121, 'US', [63600]]]]) assert.deepEqual(await shown([...picture(4, 1, 16, { signed: 1, more }), pixels]), expected);
  // Unsigned pixels keep high values.
  assert.equal((await shown([...picture(3, 1, 16, { more: [[0x00280120, 'US', [63536]]] }), [PIXELS, 'OW', words(63536, 5, 900)]])).range, '5 to 900');
});

test('files without a type get one from their name', async () => {
  const files = [['a.txt', 'text/plain'], ['b.json', 'application/json'], ['c.MD', 'text/markdown'], ['d.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'], ['.txt', 'Unknown'], ['Makefile', 'Unknown'], ['e.constructor', 'Unknown'], ['f.zzz', 'Unknown']];
  for (const id of ['folder-inspector', 'file-size-analyzer']) assert.deepEqual((await run(id, { files: files.map(([name]) => named(name, 'x')) })).table.rows, files.map(([name, type]) => [name, 1, type]));
  assert.deepEqual((await run('folder-inspector', { files: [named('a.txt', 'x', { type: 'text/csv' })] })).table.rows, [['a.txt', 1, 'text/csv']]);
  assert.equal(typeOfName('v1.2/readme'), '');
});
test('a missing file is asked for in proper words', async () => {
  for (const [id, words] of [['7z-browser', 'an archive'], ['tar-browser', 'a TAR archive'], ['eml-viewer', 'an email file']]) await assert.rejects(run(id, { files: [] }), { message: `Choose ${words} to continue.` });
});
test('Checksum File Verifier takes the file that Checksum Manifest writes', async () => {
  const data = named('a.txt', 'hello'), [{ name, blob }] = (await run('checksum-manifest', { files: [data] })).files, { fields } = tools['sums-verifier'];
  assert.deepEqual(nameTypes(name), ['sha256sums']);
  assert.equal(receivingField(fields, [named(name, blob)]).id, 'files');
  assert.ok(fields[0].accept.split(',').includes('.sha256sums'));
  assert.equal((await run('sums-verifier', { files: named(name, blob), data: [data] })).stats.Verified, 1);
});
