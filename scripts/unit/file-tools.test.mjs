import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { dicomFile, isoFile, picture, rleFrame } from '../verification/file-samples.mjs';
import { tools } from '../../src/tools/files.js';

const shared = (name) => import(`../../src/shared/${name}.js`);
const sha = (value) => createHash('sha256').update(value).digest('hex');
const files = (...names) => names.map((name) => new File([name], name));
const run = (id, values) => tools[id].run(values, { progress() {} });
const inFolder = (path, value = '', lastModified = 0) => Object.defineProperty(new File([value], path.split('/').at(-1), { lastModified }), 'webkitRelativePath', { value: path });
const names = (result) => result.table.rows.map((row) => row[1]);

// Milliseconds of processor time, which other work on a busy computer hardly changes.
const cpuTime = () => process.cpuUsage().user / 1000;

test('LK-172 names are split into folder, stem and extension', async () => {
  const { splitName, uniqueNames } = await shared('file-names');
  const parts = (name) => { const { folder, stem, extension } = splitName(name); return [folder, stem, extension]; };
  assert.deepEqual(parts('a.b/c/photo.JPG'), ['a.b/c/', 'photo', '.JPG']);
  assert.deepEqual(parts('a.b/README'), ['a.b/', 'README', '']);
  assert.deepEqual(parts('x.tar.gz'), ['', 'x', '.tar.gz']);
  assert.deepEqual(parts('.gitignore'), ['', '.gitignore', '']);
  assert.deepEqual(parts('.config.json'), ['', '.config', '.json']);
  assert.deepEqual(parts('v1.2 notes'), ['', 'v1.2 notes', '']);
  assert.deepEqual(parts(''), ['', '', '']);
  assert.deepEqual(uniqueNames(['a.jpg', 'a-2.jpg', 'a.jpg', 'A.jpg', 'x/a.jpg', 'a.jpg', 'b', 'b']), ['a.jpg', 'a-2.jpg', 'a-3.jpg', 'A.jpg', 'x/a.jpg', 'a-4.jpg', 'b', 'b-2']);
  assert.deepEqual(uniqueNames(['a.jpg', 'A.jpg'], { ignoreCase: true }), ['a.jpg', 'A-2.jpg']);
});
test('LK-172 checksum lists in both styles, and files chosen without their folders', async () => {
  const { readManifest, checkManifest } = await shared('checksums');
  const hash = sha('x');
  assert.deepEqual(readManifest(`# list\r\n${hash}  a b.txt\r\n${hash} *b.bin\nSHA256 (c (1).txt) = ${hash.toUpperCase()}\nSHA2-256(d)= ${hash}\n\\${hash}  e\\\\f\\ng\nnot a line\n`),
    { entries: ['a b.txt', 'b.bin', 'c (1).txt', 'd', 'e\\f\ng'].map((name) => ({ name, hash })), skipped: 1 });
  const status = async (list, chosen) => (await checkManifest(list.map(([name, value]) => ({ name, hash: sha(value) })), chosen, async (file) => sha(await file.text()))).map((row) => row.status);
  const flat = (name, value) => new File([value], name);
  assert.deepEqual(await status([['a/x', '1'], ['b/x', '2']], [flat('x', '2')]), ['Missing', 'OK']);
  assert.deepEqual(await status([['a/x', '1'], ['b/x', '2']], [flat('x', '2'), flat('x', '1')]), ['OK', 'OK']);
  assert.deepEqual(await status([['a/x', '1'], ['b/x', '2']], [flat('x', '3')]), ['Mismatch', 'Mismatch']);
  // A good copy in another folder does not hide a damaged file.
  assert.deepEqual(await status([['x', '1']], [inFolder('set/x', 'damaged'), inFolder('set/old/x', '1')]), ['Mismatch']);
  assert.deepEqual(await status([['x', '1'], ['x', '2']], [flat('x', '2')]), ['Mismatch', 'OK']);
  assert.deepEqual(await status([['sub\\x', '1'], ['other/y', '1']], [inFolder('set/sub/x', '1'), inFolder('set/y', '1')]), ['OK', 'Missing']);
  // A folder with another name than in the list, also when the list names more folders in front
  const backup = [inFolder('photos-backup/a', '1'), inFolder('photos-backup/sub/b', '2'), inFolder('photos-backup/c', '9'), inFolder('photos-backup/d', '4')];
  for (const front of ['photos/', '/home/me/photos/', 'photos\\']) assert.deepEqual(await status([['a', '1'], ['sub/b', '2'], ['c', '3'], ['sub/d', '4']].map(([name, value]) => [front + name, value]), backup), ['OK', 'OK', 'Mismatch', 'Missing'], front);
  // The names in the list count first when they fit as well.
  assert.deepEqual(await status([['sub/x', '1'], ['sub/y', '2']], [inFolder('set/sub/x', '1'), inFolder('set/y', '2')]), ['OK', 'Missing']);
  assert.deepEqual(await status([['photos/a', '1']], [inFolder('one/a', '1'), inFolder('two/a', '1')]), ['Missing']);
  // Paths from the top of the disc beside a plain name
  assert.deepEqual(await status([['/x', '1'], ['y', '2']], [inFolder('set/y', '2')]), ['Missing', 'OK']);
  await assert.rejects(run('sums-verifier', { files: [flat('a.md5', 'd41d8cd98f00b204e9800998ecf8427e  a')], data: files('a') }), /No SHA-256 entries were found/);
});
test('LK-172 a missing file is reported although an equal file lies in another folder', async () => {
  const { checkManifest } = await shared('checksums');
  const status = async (list, chosen) => (await checkManifest(list.map(([name, value]) => ({ name, hash: sha(value) })), chosen, async (file) => sha(await file.text()))).map((row) => row.status);
  const flat = (name, value) => new File([value], name), licenses = [['LICENSE', 'MIT'], ['pkg/a/LICENSE', 'MIT'], ['pkg/a/a.js', 'js']];
  for (const front of ['', './', 'repo/', '/home/me/repo/', 'old/']) {
    const list = licenses.map(([name, value]) => [front + name, value]);
    assert.deepEqual(await status(list, [inFolder('repo/pkg/a/LICENSE', 'MIT'), inFolder('repo/pkg/a/a.js', 'js')]), ['Missing', 'OK', 'OK'], front);
    assert.deepEqual(await status(list, [inFolder('repo/LICENSE', 'MIT'), inFolder('repo/pkg/a/a.js', 'js')]), ['OK', 'Missing', 'OK'], front);
    // The copy that remains is damaged.
    assert.deepEqual(await status(list, [inFolder('repo/pkg/a/LICENSE', 'x'), inFolder('repo/pkg/a/a.js', 'js')]), ['Missing', 'Mismatch', 'OK'], front);
  }
  assert.deepEqual(await status([['__init__.py', ''], ['a/__init__.py', ''], ['b/__init__.py', '']], [inFolder('p/a/__init__.py', ''), inFolder('p/b/__init__.py', '')]), ['Missing', 'OK', 'OK']);
  // The equal file is not in the list itself, or it is part of an older copy of everything.
  assert.deepEqual(await status([['LICENSE', 'MIT'], ['a.js', 'js']], [inFolder('repo/a.js', 'js'), inFolder('repo/vendor/LICENSE', 'MIT')]), ['Missing', 'OK']);
  assert.deepEqual(await status([['x', '1'], ['y', '2'], ['z', '3']], ['y', 'z', 'old/x', 'old/y', 'old/z'].map((name) => inFolder('set/' + name, { x: '1', y: '2', z: '3' }[name.at(-1)]))), ['Missing', 'OK', 'OK']);
  // A folder that holds a folder of the same name
  assert.deepEqual(await status([['i.js', '1'], ['lib/i.js', '2']], [inFolder('lib/i.js', '1'), inFolder('lib/lib/i.js', '2')]), ['OK', 'OK']);
  assert.deepEqual(await status([['i.js', '1'], ['lib/i.js', '1']], [inFolder('lib/i.js', '1')]), ['OK', 'Missing']);
  // Several folders at once, and a list for a folder inside of the chosen one
  assert.deepEqual(await status([['LICENSE', 'MIT'], ['a/LICENSE', 'MIT'], ['b/LICENSE', 'MIT']], [inFolder('a/LICENSE', 'MIT'), inFolder('b/LICENSE', 'MIT')]), ['Missing', 'OK', 'OK']);
  assert.deepEqual(await status([['1', 'a'], ['2', 'b']], [inFolder('disc1/1', 'a'), inFolder('disc2/2', 'b')]), ['OK', 'OK']);
  assert.deepEqual(await status([['x', '1'], ['y', '2'], ['z', '3']], [inFolder('set/x', '9'), inFolder('set/sub/x', '1'), inFolder('set/sub/y', '2'), inFolder('set/sub/z', '3')]), ['OK', 'OK', 'OK']);
  // Files chosen one by one: each counts for one entry, and an entry can be in the list twice.
  assert.deepEqual(await status(licenses, [flat('LICENSE', 'MIT'), flat('a.js', 'js')]), ['OK', 'Missing', 'OK']);
  assert.deepEqual(await status([...licenses].reverse(), [flat('LICENSE', 'MIT'), flat('a.js', 'js')]), ['OK', 'Missing', 'OK']);
  assert.deepEqual(await status(licenses, [flat('LICENSE', 'MIT'), flat('LICENSE', 'MIT')]), ['OK', 'OK', 'Missing']);
  assert.deepEqual(await status([['x', '1'], ['./x', '1']], [flat('x', '1')]), ['OK', 'OK']);
  assert.deepEqual(await status([['x', '1'], ['a/x', '2']], [flat('x', '3')]), ['Mismatch', 'Missing']);
});
test('LK-172 long lists of files with the same name are checked quickly', async () => {
  const { checkManifest } = await shared('checksums');
  const count = 6000, chosen = Array.from({ length: count }, (_, i) => inFolder(`proj/node_modules/pkg${i}/index.js`));
  for (const front of ['proj/', '', 'other/']) {
    const start = cpuTime();
    const rows = await checkManifest(chosen.map((_, i) => ({ name: `${front}node_modules/pkg${i}/index.js`, hash: 'x' })), chosen, async () => 'x');
    assert.ok(rows.length === count && rows.every((row) => row.status === 'OK'), front);
    assert.ok(cpuTime() - start < 2500, `${front} ${cpuTime() - start} ms`);
  }
  // Chosen without their folders, with as many entries that no file fits
  const loose = Array.from({ length: 12000 }, () => ({ name: 'index.js' })), hashes = new Map(loose.map((file, i) => [file, 'x' + i])), start = cpuTime();
  const rows = await checkManifest([...loose, ...loose].map((_, i) => ({ name: `p${i}/index.js`, hash: 'x' + i })), loose, async (file) => hashes.get(file));
  assert.deepEqual([rows.filter((row) => row.status === 'OK').length, rows.at(-1).status], [loose.length, 'Missing']);
  assert.ok(cpuTime() - start < 2500, `${cpuTime() - start} ms`);
});
test('LK-172 LK-894 files keep their folder and extension when they are renamed', async () => {
  const chosen = files('trip/one.two.jpg', 'trip/b.jpg', 'c');
  assert.deepEqual(names(await run('batch-rename', { files: chosen, find: '', replace: '', prefix: 'x-', suffix: '', sequence: true, letterCase: 'Uppercase' })), ['trip/X-001-ONE.TWO.jpg', 'trip/X-002-B.jpg', 'X-003-C']);
  assert.deepEqual(names(await run('batch-rename', { files: files('a.jpg', 'a.png'), find: 'a', replace: '', prefix: '', suffix: '', letterCase: 'Keep' })), ['file.jpg', 'file.png']);
  assert.deepEqual(names(await run('filename-sanitizer', { files: chosen, mode: 'Slugify' })), ['trip/one-two.jpg', 'trip/b.jpg', 'c']);
});
test('LK-894 names that are too long or reserved', async () => {
  const [long, reserved, spaces, folder] = names(await run('filename-sanitizer', { files: files('写'.repeat(300) + '.jpeg', 'aux', ' my  file .txt', '../a:b/c?.txt'), mode: 'Windows-safe' }));
  assert.ok(new TextEncoder().encode(long).length <= 200 && /^写+\.jpeg$/.test(long));
  assert.deepEqual([reserved, spaces, folder], ['aux_', 'my  file.txt', 'a_b/c_.txt']);
});

test('LK-179 disc images with Rock Ridge, Joliet and plain names', async () => {
  const { readIso } = await shared('iso');
  const list = async (name) => { const iso = await readIso(new Blob([isoFile(name)])); return { ...iso, paths: await Promise.all(iso.entries.map(async (entry) => [entry.type, entry.name, entry.read ? await entry.read().text() : entry.link])) }; };
  const rock = await list('rock.iso');
  assert.equal(rock.names, 'Rock Ridge');
  assert.deepEqual(rock.paths.map(([type, name, value]) => [type, name, value.length > 20 ? value.length : value]), [
    ['file', 'a very long file name that does not fit into one field because it goes on and on until it needs a second area – fin.txt', 'rock\n'],
    ['file', 'Big file.bin', 2058], ['folder', 'Docs', ''], ['file', 'Docs/café.txt', 'rock\n'], ['folder', 'Docs/very deep', ''], ['file', 'Docs/very deep/Bottom.txt', 'rock\n'], ['link', 'link to it', '../usr/abcd'], ['other', 'null', ''],
  ]);
  const joliet = await list('joliet.iso');
  assert.deepEqual([joliet.names, ...joliet.paths.map((row) => row[1])], ['Joliet', 'Büro brief lang.txt', 'Fotos 2024', 'Fotos 2024/tief.Datei.txt', '写真.txt']);
  // One folder of this image contains the main folder again.
  assert.deepEqual((await list('plain.iso')).paths.map((row) => row[1]), ['DOCS', 'DOCS/INNER', 'DOCS/INNER/NESTED.TXT', 'LOOP', 'README', 'TOP.TXT']);
  assert.deepEqual((await list('bsdtar.iso')).paths.filter((row) => row[0] !== 'folder'), [
    ['file', 'a/b/c/d/e/f/g/h/i/deep.txt', 'deep\n'], ['file', 'Büro brief lang.txt', 'brief\n'], ['file', 'Docs/Inner/nested.txt', 'nested\n'], ['link', 'link', 'top.txt'], ['other', 'pipe', ''], ['file', 'top.txt', 'top\n']]);
  const blocks = await list('blocks.iso');
  assert.deepEqual([blocks.udf, blocks.cut, ...blocks.paths], [true, 1, ['file', 'HALF.TXT', 'half\n'], ['file', 'LOST.TXT', '']]);
  // Bytes 26 and 27 of a directory record say that the file lies in pieces between other data.
  const bytes = isoFile('plain.iso'), record = bytes.indexOf('TOP.TXT;1') - 33;
  bytes[record + 26] = bytes[record + 27] = 1;
  const pieces = await run('iso-browser', { files: [new File([bytes], 'a.iso')], extract: true, filter: 'TOP' });
  assert.deepEqual([pieces.files.length, pieces.table.rows[0][0], pieces.note], [0, 'TOP.TXT', '1 file is stored in interleaved form, which cannot be read here, and was not extracted.']);
  await assert.rejects(list('udf.iso'), /only has a UDF file system/);
  await assert.rejects(readIso(new Blob(['no'])), /does not look like an ISO 9660 image/);
});

const PIXELS = 0x7fe00010;
const words16 = (...values) => { const out = Buffer.alloc(values.length * 2); values.forEach((value, i) => out.writeUInt16LE(value & 0xffff, i * 2)); return out; };
async function shown(form, elements, decode) {
  const { readDicom, dicomPicture } = await shared('dicom');
  const dicom = await readDicom(new Uint8Array(dicomFile(form, elements)));
  const result = await dicomPicture(dicom, decode);
  return { ...result, dicom, reds: result && [...result.data].filter((_, i) => i % 4 === 0) };
}
test('LK-173 LK-554 pixels in every form, with signs, windows and padding', async () => {
  const ramp = [0, 1000, 2047, 2048, 3000, 4095], full = ramp.map((value) => Math.round(value / 4095 * 255));
  const data = words16(...ramp);
  for (const [form, pixels] of [['', data], ['.1', data], ['.1.99', data], ['.2', Buffer.from(data).swap16()], ['.5', null]]) {
    const element = pixels ? [PIXELS, 'OW', pixels] : [PIXELS, 'OB', [rleFrame(data, 6, 1, 2)], true];
    assert.deepEqual((await shown(form, [...picture(6, 1, 16, { stored: 12 }), element])).reds, full, 'form ' + form);
  }
  // Part 3 of the standard, note to C.11.2.1.2: centre 2048 and width 4096 is ((x - 2047.5) / 4095 + 0.5) * 255
  assert.deepEqual((await shown('.1', [...picture(6, 1, 16, { window: [2048, 4096] }), [PIXELS, 'OW', data]])).reds, ramp.map((x) => Math.round(((x - 2047.5) / 4095 + 0.5) * 255)));
  assert.deepEqual((await shown('.1', [...picture(6, 1, 16, { colours: 'MONOCHROME1' }), [PIXELS, 'OW', data]])).reds, full.map((value) => 255 - value));
  // Padding does not darken the picture, and a window beside all values is not used.
  const ct = words16(-2000, -1000, 0, 1000);
  assert.deepEqual((await shown('.1', [...picture(4, 1, 16, { signed: 1, more: [[0x00280120, 'SS', [-2000]]] }), [PIXELS, 'OW', ct]])).reds, [0, 0, 128, 255]);
  const beside = await shown('', [...picture(4, 1, 16, { signed: 1, window: [30000, 10] }), [PIXELS, 'OW', ct]]);
  assert.deepEqual([beside.reds[0], beside.reds[3], beside.range], [0, 255, '-2000 to 1000']);
  // Unused high bits may hold an overlay.
  assert.deepEqual((await shown('.1', [...picture(2, 1, 16, { stored: 12 }), [PIXELS, 'OW', words16(0xf000, 0x1fff)]])).reds, [0, 255]);
  assert.deepEqual((await shown('.1', [...picture(9, 1, 1), [PIXELS, 'OW', Buffer.from([0b101, 1])]])).reds, [255, 0, 255, 0, 0, 0, 0, 0, 255]);
});
test('LK-173 colour pictures: planes, YBR and palettes', async () => {
  const rgb = [[255, 0, 10], [0, 128, 20]], colour = async (options, bytes, more = []) => [...(await shown('.1', [...picture(2, 1, 8, options), ...more, [PIXELS, 'OB', Buffer.from(bytes)]])).data];
  const rgba = rgb.flatMap((pixel) => [...pixel, 255]);
  assert.deepEqual(await colour({ samples: 3 }, rgb.flat()), rgba);
  assert.deepEqual(await colour({ samples: 3, planar: 1 }, [255, 0, 0, 128, 10, 20]), rgba);
  assert.deepEqual(await colour({ samples: 3, colours: 'YBR_FULL' }, [76, 85, 255, 149, 43, 21]), [254, 0, 0, 255, 0, 255, 0, 255].map((value, i) => i === 4 ? 0 : value));
  const table = (end, values) => [[0x00281100 + end, 'US', [2, 5, 16]], [0x00281200 + end, 'OW', words16(...values.map((value) => value * 257))]];
  assert.deepEqual(await colour({ colours: 'PALETTE COLOR' }, [5, 6], [1, 2, 3].flatMap((end) => table(end, [rgb[0][end - 1], rgb[1][end - 1]]))), rgba);
});
test('LK-553 LK-554 elements of sequences, unknown types and cut files', async () => {
  const { readDicom, dicomPicture } = await shared('dicom');
  const nested = [[0x00081140, 'SQ', [[[0x00081150, 'UI', '1.2.3'], [0x00081115, 'SQ', [[[0x0020000e, 'UI', '9.9']]], true]], []], true], [0x00400275, 'SQ', [[[0x00321060, 'LO', 'Brain']]]], [0x00091010, 'UN', [[[0x00080060, 'CS', 'MR']]], true]];
  const rest = [...picture(2, 1, 8), [PIXELS, 'OW', Buffer.from([0, 255])]];
  const lines = async (form) => { const { elements, cut } = await readDicom(new Uint8Array(dicomFile(form, [...nested, ...rest]))); assert.equal(cut, false); return elements.filter((entry) => !entry.tag.startsWith('0002')).map((entry) => [entry.depth, entry.tag, entry.name, entry.vr, entry.value].join('|')); };
  const explicit = await lines('.1');
  assert.deepEqual(explicit.slice(0, 8), ['0|0008,1140|ReferencedImageSequence|SQ|2 items', '1|0008,1150|ReferencedSOPClassUID|UI|1.2.3', '1|0008,1115|ReferencedSeriesSequence|SQ|1 item', '2|0020,000e|SeriesInstanceUID|UI|9.9', '0|0040,0275|RequestAttributesSequence|SQ|1 item', '1|0032,1060|RequestedProcedureDescription|LO|Brain', '0|0009,1010||SQ|1 item', '1|0008,0060|Modality|CS|MR']);
  for (const form of ['', '.1.99', '.2']) assert.deepEqual(await lines(form), explicit, 'form ' + form);
  const whole = dicomFile('.1', [...nested, ...rest]);
  const short = await readDicom(new Uint8Array(whole.subarray(0, whole.length - 1)));
  assert.equal(short.cut, true);
  assert.equal(short.elements.find((entry) => entry.name === 'PatientName').value, 'Doe^Jane');
  assert.equal((await dicomPicture(short)).gaps, true);
  // Zero bytes behind the last element are not a sign of damage. Other bytes are.
  for (const form of ['.1', '', '.2', '.1.99']) for (const size of [1, 4, 32]) {
    const plain = dicomFile(form, rest), { cut, elements } = await readDicom(new Uint8Array(Buffer.concat([plain, Buffer.alloc(size)])));
    assert.deepEqual([cut, elements.length], [false, (await readDicom(new Uint8Array(plain))).elements.length], `form ${form}, ${size} bytes`);
  }
  assert.equal((await readDicom(new Uint8Array(Buffer.concat([dicomFile('.1', rest), Buffer.alloc(31), Buffer.from([1])])))).cut, true);
  // Zero bytes in front of an element stand for a part that was not copied. They are searched once, are
  // not listed, and the elements behind them are read.
  for (const form of ['.1', '', '.2']) {
    const plain = dicomFile(form, rest), all = (await readDicom(new Uint8Array(plain))).elements.map((entry) => entry.tag);
    const before = dicomFile(form, rest.slice(0, 3)).length, start = cpuTime();
    for (const size of [6, 512, 1048576]) {
      const { cut, elements } = await readDicom(new Uint8Array(Buffer.concat([plain.subarray(0, before), Buffer.alloc(size), plain.subarray(before)])));
      assert.deepEqual([cut, elements.map((entry) => entry.tag)], [true, all], `form ${form}, ${size} bytes`);
    }
    assert.ok(cpuTime() - start < 2500, `${cpuTime() - start} ms`);
    // What follows them can also be the middle of an element.
    const rough = await readDicom(new Uint8Array(Buffer.concat([plain, Buffer.alloc(512), ...Array.from({ length: 300 }, () => Buffer.from([5, 0, 0, 0, 0, 0, 0, 0]))])));
    assert.deepEqual([rough.cut, rough.elements.length], [true, all.length], 'form ' + form);
  }
  const text = await readDicom(new Uint8Array(dicomFile('', [[0x00080005, 'CS', 'ISO_IR 100'], [0x00100010, 'PN', Buffer.from('Müller^Jörg ', 'latin1')], [0x00181310, 'US', [0, 256, 192, 0]], [0x00990010, 'LO', 'MAKER'], [0x00991001, 'UN', Buffer.from([1, 2])]])));
  assert.deepEqual(text.elements.slice(-4).map((entry) => entry.value), ['Müller^Jörg', '0\\256\\192\\0', 'MAKER', '0102']);
  assert.equal(await dicomPicture(text), null);
  await assert.rejects(readDicom(new Uint8Array(200)), /missing DICM preamble/);
});
test('LK-553 compressed pictures', async () => {
  const jpeg = Buffer.from('ffd8ffc0000b080001000101011100ffd9', 'hex'), piece = [PIXELS, 'OB', [jpeg], true];
  const seen = [];
  await shown('.4.50', [...picture(1, 1, 8), piece], async (bytes) => { seen.push(Buffer.from(bytes)); return new Uint8ClampedArray([7, 7, 7, 255]); }).then(({ reds }) => assert.deepEqual(reds, [7]));
  assert.deepEqual(seen, [Buffer.concat([jpeg, Buffer.alloc(1)])]);
  const kinds = { '.4.51': [Buffer.from('ffd8ffc1000b0c0001000101011100ffd9', 'hex'), '12-bit JPEG'], '.4.70': [jpeg, 'JPEG Lossless'], '.4.81': [jpeg, 'JPEG-LS'], '.4.91': [jpeg, 'JPEG 2000'], '.4.102': [jpeg, 'MPEG-4 video'] };
  for (const [form, [data, name]] of Object.entries(kinds)) await assert.rejects(shown(form, [...picture(1, 1, 8), [PIXELS, 'OB', [data], true]]), new RegExp(`stored as ${name}, which browsers cannot show`));
  await assert.rejects(shown('.4.50', [...picture(1, 1, 8), [PIXELS, 'OB', [Buffer.from('1234')], true]]), /JPEG data of the picture is damaged/);
  // The first of two pictures
  const two = [rleFrame(Buffer.from([9, 8]), 2, 1, 1), rleFrame(Buffer.from([1, 2]), 2, 1, 1)];
  const { reds, frames } = await shown('.5', [...picture(2, 1, 8, { frames: 2 }), [PIXELS, 'OB', two, true]]);
  assert.deepEqual([reds, frames], [[9, 8], 2]);
});

test('LK-559 LK-561 folders', async () => {
  const folders = Object.assign([], { folders: [{ path: 't', files: 0, folders: 3, unread: false }, { path: 't/void', files: 0, folders: 0, unread: false }, { path: 't/x', files: 2, folders: 0, unread: false }, { path: 't/locked', files: 0, folders: 0, unread: true }] });
  const known = await run('empty-folders', { files: folders });
  assert.deepEqual(known.table.rows, [['t', 'Only subfolders', 2], ['t/void', 'Empty', 0]]);
  assert.match(known.note, /1 folder could not be read completely, for example "t\/locked"/);
  const many = Array.from({ length: 16000 }, (_, i) => inFolder(`p/d${i % 400}/__init__${i}.py`));
  const start = cpuTime();
  const { text } = await run('folder-size-report', { files: many, mode: 'Tree' });
  assert.equal(text.trimEnd().split('\n').length, 1 + 400 + 16000);
  assert.ok(cpuTime() - start < 2500);
  assert.equal((await run('folder-size-report', { files: files('same.txt', 'same.txt'), mode: 'Tree' })).text, 'same.txt  (8 B)\nsame.txt  (8 B)\n');
});
test('LK-177 folder compare looks into files that have another date', async () => {
  const result = await run('folder-compare', { folderA: [inFolder('a/x', 'one', 1000), inFolder('a/y', 'one', 1000)], folderB: [inFolder('b/x', 'one', 9000), inFolder('b/y', 'two', 9000)], labelA: 'A', labelB: 'B' });
  assert.deepEqual(result.table.rows.map((row) => [row[0], row[3]]), [['x', 'Same contents'], ['y', 'Changed']]);
  // Files of two folders that were chosen together keep the names of the folders.
  const two = await run('folder-compare', { folderA: [inFolder('a/x'), inFolder('b/x')], folderB: [inFolder('a/x')], labelA: 'A', labelB: 'B' });
  assert.deepEqual(two.table.rows.map((row) => row[0]).sort(), ['a/x', 'b/x', 'x']);
});
test('LK-562 LK-563 patches at the edges and ranges across pieces', async () => {
  const patch = async (mode, offset, value = 'ABCD') => { const { files: [out], note } = await run('hex-patcher', { files: [new File([value], 'a')], offset, patch: '30 31', mode }); return [await out.blob.text(), Boolean(note)]; };
  assert.deepEqual(await patch('Replace', 1), ['A01D', false]);
  assert.deepEqual(await patch('Replace', 3), ['ABC01', false]);
  assert.deepEqual(await patch('Replace', 9), ['ABCD01', true]);
  assert.deepEqual(await patch('Insert', 0), ['01ABCD', false]);
  assert.deepEqual(await patch('Insert', 0, ''), ['01', false]);
  const { differingRanges } = await shared('byte-ranges');
  const size = 4 * 1024 * 1024, left = new Uint8Array(size + 40), right = left.slice(0, size + 30);
  for (const at of [size - 17, size - 1, size, size + 1]) right[at] = 9;
  assert.deepEqual(await differingRanges(new Blob([left]), new Blob([right])), { differing: 14, count: 3, ranges: [[size - 17, 1, '00', '09'], [size - 1, 3, '000000', '090909'], [size + 30, 10, '00'.repeat(10), '(missing)']] });
  assert.deepEqual((await differingRanges(new Blob([left]), new Blob([right]), { limit: 1 })).ranges.length, 1);
});

test('LK-560 text in old encodings that looks like UTF-16, and the other way round', async () => {
  const { decodeText, rewriteLines } = await shared('decode');
  const latin = (text) => Uint8Array.from(Buffer.from(text.replaceAll('€', '\x80'), 'latin1'));
  // One line without a line break that is mostly 0 and 1
  for (const text of ['£|Qualité|Müller|1|0|0|1|0|0|0|0|0|0|1|0|1|1|0|0|0|0|0|0|0|0|0|0|1', '¼Û¸ñ\t0\t0\t0\t0\t0\t0\t1\t0\t0\t0\t0\t0\t0\t0\t1\t0\t0\t0\t1']) {
    assert.deepEqual([decodeText(latin(text)).encoding, decodeText(latin(text)).text], ['windows-1252', text]);
    assert.equal(rewriteLines(latin(text), { ending: '\r\n', finalNewline: true }).bytes.length, text.length + 2);
  }
  // Short cells with zero bytes between them
  const cells = '£\0Größe\0°C\r0\x001\x000\r1\x000\x000\r0\x000\x001\r0\x001\x001\r';
  assert.deepEqual([decodeText(latin(cells)).encoding, rewriteLines(latin(cells), { ending: '\n' }).cr], ['windows-1252', 5]);
  // Scripts whose letters have the bytes of line breaks, mixed with Latin letters and by themselves
  const mixed = ['નામ,શહેર,Email\r\nમીના પટેલ,અમદાવાદ,meena.patel@example.com\r\nરવિ શાહ,સુરત,ravi.shah@example.com\r\n', 'പേര്,Email\r\nമീന,meena@example.com\r\nരവി,ravi@example.com\r\n', 'ਨਾਮ;Email;ID\nਸਿੰਘ;singh@example.com;25\nਕੌਰ;kaur@example.com;0\n', 'නම\tEmail\nමීනා\tmeena@example.com\n', 'A h:mm:ss વાગ્યે', 'ક,K\r\nખ,Kh\r\n', 'ਜੀ,ਨਾਮ,ਨਾਮ\r\n', 'കേരളം Kerala ഇന്ത്യയിലെ ഒരു സംസ്ഥാനമാണ്. തലസ്ഥാനം തിരുവനന്തപുരം (Trivandrum) ആണ്.'];
  for (const text of mixed) {
    const little = Buffer.from(text, 'utf16le'), big = Buffer.from(little).swap16();
    for (const [bytes, encoding] of [[little, 'utf-16le'], [big, 'utf-16be']]) {
      const read = decodeText(new Uint8Array(bytes));
      assert.deepEqual([read.encoding, read.text], [encoding, text]);
      const { lf, crlf, cr } = rewriteLines(new Uint8Array(bytes), { ending: '\n' });
      assert.deepEqual([lf + crlf, cr], [text.split('\n').length - 1, 0], text);
    }
  }
  // Japanese with neither a space nor a line break
  const text = '東京都の天気は晴れです', bytes = Buffer.from(text, 'utf16le');
  assert.equal(decodeText(new Uint8Array(bytes)).text, text);
  assert.equal(decodeText(new Uint8Array(Buffer.from(bytes).swap16())).text, text);
});
