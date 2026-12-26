import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, open as openFile, rm, truncate, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { dicomFile, isoFile, picture, rleFrame } from '../file-samples.mjs';
import { onMac } from '../other-browsers.mjs';

const upload = (name, value = name, mimeType = 'application/octet-stream') => ({ name, mimeType, buffer: Buffer.from(value) });
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADAQMAAACDJEzCAAAAA1BMVEX/AAAZ4gk3AAAAC0lEQVQI12NgAAEAAAYAAWb0yWwAAAAASUVORK5CYII=', 'base64');
const sha = (value) => createHash('sha256').update(value).digest('hex');
async function zipOf(files, options = {}) {
  const { ZipWriter, BlobWriter, BlobReader } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter());
  for (const [name, value, own = {}] of files) await writer.add(name, new BlobReader(new Blob([value])), { useWebWorkers: false, ...options, ...own });
  return Buffer.from(await (await writer.close()).arrayBuffer());
}
async function unzip(bytes) {
  const { ZipReader, BlobReader, TextWriter } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new BlobReader(new Blob([bytes])));
  const entries = [];
  for (const entry of await reader.getEntries()) entries.push([entry.filename, await entry.getData(new TextWriter(), { useWebWorkers: false })]);
  await reader.close();
  return entries;
}
// A folder on disk that is removed afterwards. A path that ends with a slash is an empty folder.
async function withFolder(files, use) {
  const root = await mkdtemp(join(tmpdir(), 'localkit-file-tools-'));
  try {
    for (const [name, value] of Object.entries(files)) {
      if (name.endsWith('/')) { await mkdir(join(root, name), { recursive: true }); continue; }
      await mkdir(dirname(join(root, name)), { recursive: true });
      await writeFile(join(root, name), value);
    }
    await use(root);
  } finally { await rm(root, { recursive: true, force: true }); }
}
// Drops files or folders from the disk on a file field, as a user does with the mouse.
async function drop(page, field, paths, taken = true) {
  const box = await page.locator('.file-select', { has: page.locator(`[name="${field}"]`) }).boundingBox();
  const client = await page.context().newCDPSession(page);
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2, data: { items: [], files: paths, dragOperationsMask: 1 } };
  for (const type of ['dragEnter', 'dragOver', 'drop']) await client.send('Input.dispatchDragEvent', { type, ...at });
  if (taken) await page.locator(`[data-selected="${field}"] [data-remove-file]`).first().waitFor();
}
async function submit(page) {
  await page.locator('#tool-form #run').click();
  await page.waitForFunction(() => !document.querySelector('#tool-form').hasAttribute('aria-busy') && document.querySelector('#result').firstElementChild && !document.querySelector('#result .result-empty'));
  return page.locator('#result').evaluate((node) => ({
    content: node.textContent, error: node.querySelector('.error')?.textContent, text: node.querySelector('.text-output')?.textContent,
    stats: Object.fromEntries([...node.querySelectorAll('.stats div')].map((item) => [item.querySelector('dt').textContent, item.querySelector('dd').textContent])),
    table: [...node.querySelectorAll('tbody tr')].map((row) => [...row.cells].map((cell) => cell.textContent)),
  }));
}
// Grey levels of a PNG at the given pixels.
const greys = (png, points) => { const { width, data } = pixels(png); return points.map(([x, y]) => data[(y * width + x) * 4]); };
function pixels(png) {
  const [width, height] = execFileSync('magick', ['png:-', '-format', '%w %h', 'info:'], { input: png }).toString().split(' ').map(Number);
  return { width, height, data: execFileSync('magick', ['png:-', '-depth', '8', 'rgba:-'], { input: png, maxBuffer: 2 ** 28 }) };
}
const words = (...values) => { const out = Buffer.alloc(values.length * 2); values.forEach((value, i) => out.writeUInt16LE(value & 0xffff, i * 2)); return out; };
const PIXELS = 0x7fe00010;
const chooses = onMac ? 'Space' : 'Enter'; // the key that opens a file field
// Firefox and Safari have no such picker, and the page looks for it when it makes the form.
const withPicker = { init: () => { window.showDirectoryPicker ??= async () => { throw new DOMException('', 'AbortError'); }; } };
const check = (tool, name, run, options = {}) => ({ tool, name, run: async ({ open }) => { const session = await open(options); await run((values, id = tool) => session.runTool(id, values), session); } });

export const checks = [
  check('cbz-creator', 'LK-172 pages keep their extension, and equal names get a number', async (run) => {
    const result = await run({ files: [upload('page.jpg', 'one'), upload('page.png', 'two'), upload('page.jpg', 'three'), upload('v1.5.png', 'four')] });
    assert.equal(result.error, undefined);
    assert.deepEqual(await unzip(result.files[0].bytes), [['page.jpg', 'one'], ['page.png', 'two'], ['page-2.jpg', 'three'], ['v1.5.png', 'four']]);
    assert.match(result.content, /1 file has a number added/);
  }),
  check('sums-verifier', 'LK-172 files are found by their full name, over plain HTTP too', async (run) => {
    const manifest = [['photo.jpg', 'jpg'], ['photo.png', 'png'], ['report.pdf', 'pdf'], ['./sub/deep.txt', 'deep'], ['bad.bin', 'expected']].map(([name, value]) => `${sha(value)}  ${name}`).join('\n');
    const { table, stats } = await run({ files: upload('SHA256SUMS.txt', manifest), data: [upload('photo.jpg', 'jpg'), upload('photo.png', 'png'), upload('report.docx', 'docx'), upload('deep.txt', 'deep'), upload('bad.bin', 'other')] });
    assert.deepEqual(table.map((row) => [row[0], row[3]]), [['photo.jpg', 'OK'], ['photo.png', 'OK'], ['report.pdf', 'Missing'], ['./sub/deep.txt', 'OK'], ['bad.bin', 'Mismatch']]);
    assert.deepEqual(stats, { Verified: '3', Failed: '1', Missing: '1' });
  }, { plainHttp: true }),
  check('checksum-manifest', 'LK-172 two files with the same name in different folders', async (run) => {
    const manifest = `${sha('one')}  a/x.txt\n${sha('two')} *b/x.txt\n`;
    const { table } = await run({ mode: 'Verify manifest', manifest, files: [upload('x.txt', 'two')] });
    assert.deepEqual(table.map((row) => [row[0], row[2]]), [['a/x.txt', 'Missing'], ['b/x.txt', 'OK']]);
  }),
  check('sums-verifier', 'LK-172 a file missing from a dropped folder is reported although an equal file lies deeper', async (_, session) => {
    const manifest = [['LICENSE', 'MIT'], ['packages/a/LICENSE', 'MIT'], ['packages/a/a.js', 'js']].map(([name, value]) => `${sha(value)}  ./${name}`).join('\n');
    await withFolder({ 'repo/packages/a/LICENSE': 'MIT', 'repo/packages/a/a.js': 'js' }, async (root) => {
      const statuses = (page) => page.locator('#result tbody tr td:last-child').allTextContents();
      let page = await session.openTool('sums-verifier');
      await page.locator('[name="files"]').setInputFiles(upload('SHA256SUMS.txt', manifest));
      await drop(page, 'data', [join(root, 'repo')]);
      assert.deepEqual((await submit(page)).stats, { Verified: '2', Failed: '0', Missing: '1' });
      assert.deepEqual(await statuses(page), ['Missing', 'OK', 'OK']);
      page = await session.openTool('checksum-manifest');
      await drop(page, 'files', [join(root, 'repo')]);
      await page.locator('[name="mode"]').selectOption('Verify manifest');
      await page.locator('[name="manifest"]').fill(manifest);
      assert.deepEqual((await submit(page)).stats, { Entries: '3', OK: '2', Problems: '1' });
      assert.deepEqual(await statuses(page), ['Missing', 'OK', 'OK']);
      assert.equal(await page.locator('#result', { hasText: 'Every file matches' }).count(), 0);
    });
  }),
  check('batch-rename', 'LK-172 archives, dot files and repeated names keep their extension, and the table matches the ZIP', async (run) => {
    const result = await run({ files: ['backup.tar.gz', '.gitignore', 'a1.txt', 'a2.txt'].map((name) => upload(name)), find: '1', replace: '2', suffix: '-old' });
    assert.deepEqual(result.table, [['backup.tar.gz', 'backup-old.tar.gz'], ['.gitignore', '.gitignore-old'], ['a1.txt', 'a2-old.txt'], ['a2.txt', 'a2-old-2.txt']]);
    assert.deepEqual((await unzip(result.files[0].bytes)).map(([name]) => name), result.table.map((row) => row[1]));
  }),
  check('cbz-reader', 'LK-892 LK-172 pages are in reading order with full names, and other files do not count', async (run) => {
    const pages = [['c1/p10.png', PNG], ['c1/p2.png', PNG], ['c1/p1.PNG', PNG], ['ComicInfo.xml', '<ComicInfo/>'], ['__MACOSX/c1/._p1.png', 'x'], ['c1/p3', PNG], ['README', 'text']];
    const result = await run({ files: upload('comic.cbz', await zipOf(pages)) });
    assert.deepEqual(result.table, ['c1/p1.PNG', 'c1/p2.png', 'c1/p3', 'c1/p10.png'].map((name, i) => [String(i + 1), name, String(PNG.length), '2x3']));
    assert.equal(result.stats.Pages, '4');
    assert.match(result.content, /Not counted as pages: .*ComicInfo\.xml.*README/);
  }),
  check('dicom-viewer', 'LK-173 LK-554 12-bit pictures use the full range or the window of the file, in both forms', async (run) => {
    const [width, height] = [64, 64], ramp = words(...Array.from({ length: 4096 }, (_, i) => i));
    for (const form of ['.1', '', '.2', '.1.99']) {
      const data = form === '.2' ? Buffer.from(ramp).swap16() : ramp;
      const plain = await run({ files: upload('ramp.dcm', dicomFile(form, [...picture(width, height, 16, { stored: 12 }), [PIXELS, 'OW', data]])) });
      assert.equal(plain.error, undefined, 'form ' + form);
      assert.deepEqual([plain.stats.Modality, plain.stats.PatientName, plain.stats.Rows, plain.stats.Columns, plain.stats.BitsAllocated], ['CT', 'Doe^Jane', '64', '64', '16']);
      // Eight screen pixels per value
      assert.deepEqual(greys(plain.files[0].bytes, [[0, 0], [511, 511], [0, 256]]), [0, 255, Math.round(2048 / 4095 * 255)], 'form ' + form);
    }
    // Part 3 of the standard, C.11.2.1.2: ((x - (c - 0.5)) / (w - 1) + 0.5) * 255
    const signed = words(-1024, -160, 0, 40, 239, 3000);
    const { files, stats } = await run({ files: upload('ct.dcm', dicomFile('.1', [...picture(6, 1, 16, { signed: 1, window: [40, 400], rescale: [0, 1] }), [PIXELS, 'OW', signed]])) });
    assert.deepEqual(greys(files[0].bytes, [0, 1, 2, 3, 4, 5].map((x) => [x * 64 + 9, 9])), [0, 0, 102, 128, 255, 255]);
    assert.equal(stats['Black to white'], 'centre 40, width 400');
  }),
  check('dicom-viewer', 'LK-553 open sequences, JPEG and RLE pictures, and a clear message for other compression', async (run) => {
    const open = [[0x00081140, 'SQ', [[[0x00081150, 'UI', '1.2.3']], [[0x00280010, 'US', [9]]]], true], [0x00091001, 'UN', [[[0x00080060, 'CS', 'MR']]], true]];
    const grey = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    const sequence = await run({ files: upload('seq.dcm', dicomFile('.1', [...open, ...picture(16, 16, 8), [PIXELS, 'OW', grey]])) });
    assert.equal(sequence.stats.Rows, '16');
    assert.equal(sequence.stats.Modality, 'CT');
    assert.ok(sequence.table.some((row) => row.join('|') === '>0008,1150|ReferencedSOPClassUID|UI|1.2.3'));
    const jpeg = execFileSync('magick', ['-size', '16x16', '-depth', '8', 'gray:-', '-quality', '100', 'jpg:-'], { input: grey });
    for (const [form, frame] of [['.5', rleFrame(grey, 16, 16, 1)], ['.4.50', jpeg]]) {
      const { files, stats } = await run({ files: upload('c.dcm', dicomFile(form, [...picture(16, 16, 8), [PIXELS, 'OB', [frame], true]])) });
      const [black, middle, white] = greys(files[0].bytes, [[0, 0], [8 * 32, 8 * 32], [511, 511]]);
      assert.ok(black <= 2 && Math.abs(middle - 136) <= 2 && white >= 253, `${stats.Compression}: ${[black, middle, white]}`);
    }
    const colour = Buffer.from(Array.from({ length: 256 }, () => [250, 20, 90]).flat());
    const rgb = execFileSync('magick', ['-size', '16x16', '-depth', '8', 'rgb:-', '-quality', '100', 'jpg:-'], { input: colour });
    const shown = await run({ files: upload('rgb.dcm', dicomFile('.4.50', [...picture(16, 16, 8, { samples: 3, colours: 'YBR_FULL_422' }), [PIXELS, 'OB', [rgb], true]])) });
    assert.ok([250, 20, 90].every((value, i) => Math.abs(pixels(shown.files[0].bytes).data[i] - value) <= 2));
    const other = await run({ files: upload('j2k.dcm', dicomFile('.4.90', [...picture(16, 16, 16), [PIXELS, 'OB', [Buffer.from('ff4fff51', 'hex')], true]])) });
    assert.equal(other.stats.PatientName, 'Doe^Jane');
    assert.equal(other.files.length, 0);
    assert.match(other.content, /No preview: the picture is stored as JPEG 2000, which browsers cannot show/);
  }),
  check('folder-compare', 'LK-177 folders with different names, and copies with another date', async (run) => {
    await withFolder({ 'photos/a.txt': 'same', 'photos/sub/b.txt': 'old', 'photos/only.txt': '1', 'photos/new-date.txt': 'copy', 'photos-backup/a.txt': 'same', 'photos-backup/sub/b.txt': 'new', 'photos-backup/new-date.txt': 'copy' }, async (root) => {
      const old = new Date('2020-05-05T10:00:00Z');
      for (const name of ['photos/a.txt', 'photos-backup/a.txt', 'photos/new-date.txt', 'photos/sub/b.txt']) await utimes(join(root, name), old, old);
      const { stats, table, content } = await run({ folderA: join(root, 'photos'), folderB: join(root, 'photos-backup') });
      assert.deepEqual(stats, { 'Only in A': '1', 'Only in B': '0', Changed: '1', 'Same contents': '1', 'Same size and date': '1' });
      assert.deepEqual(table.map((row) => [row[0], row[3]]), [['a.txt', 'Same size and date'], ['new-date.txt', 'Same contents'], ['only.txt', 'Only in A'], ['sub/b.txt', 'Changed']]);
      assert.match(content, /1 file counts as the same with another modification time/);
    });
  }),
  check('iso-browser', 'LK-179 subfolders and long names are listed and extracted', async (run) => {
    const expected = {
      'bsdtar.iso': ['Büro brief lang.txt', 'Docs/Inner/nested.txt', 'a/b/c/d/e/f/g/h/i/deep.txt'], 'joliet.iso': ['Büro brief lang.txt', 'Fotos 2024/tief.Datei.txt', '写真.txt'],
      'plain.iso': ['DOCS/INNER/NESTED.TXT', 'README'], 'rock.iso': ['Docs/café.txt', 'Docs/very deep/Bottom.txt', 'Big file.bin'],
    };
    for (const [name, paths] of Object.entries(expected)) {
      const { table, files } = await run({ files: upload(name, isoFile(name)), extract: false });
      for (const path of paths) assert.ok(table.some((row) => row[0] === path), `${name}: ${path}`);
      assert.equal(files.length, 0);
    }
    const { files } = await run({ files: upload('bsdtar.iso', isoFile('bsdtar.iso')), filter: 'nested', extract: true });
    assert.deepEqual(files.map((file) => [file.name, file.bytes.toString()]), [['Docs/Inner/nested.txt', 'nested\n']]);
  }, { plainHttp: true }),
  check('zip-doctor', 'LK-558 entries without the right password are not called corrupt', async (run) => {
    for (const options of [{ encryptionStrength: 3 }, { zipCrypto: true }]) {
      const zip = await zipOf([['plain.txt', 'plain'], ['secret.txt', 'secret', { password: 'right', ...options }]]);
      const none = await run({ files: upload('a.zip', zip) });
      assert.deepEqual(none.table, [['plain.txt', 'OK'], ['secret.txt', 'Not checked: password needed']]);
      assert.deepEqual(none.stats, { Entries: '2', OK: '1', Corrupt: '0', 'Not checked': '1' });
      const wrong = await run({ files: upload('a.zip', zip), password: 'wrong' });
      assert.match(wrong.table[1][1], /^Not checked: (wrong password|the password is wrong or the data is damaged)$/);
      assert.equal(wrong.stats.Corrupt, '0');
      assert.deepEqual((await run({ files: upload('a.zip', zip), password: 'right' })).stats, { Entries: '2', OK: '2', Corrupt: '0' });
    }
    const damaged = await zipOf([['a.txt', 'A'.repeat(50), { level: 0 }]]);
    damaged[60] ^= 1;
    assert.equal((await run({ files: upload('a.zip', damaged) })).stats.Corrupt, '1');
  }),
  check('empty-folders', 'LK-559 a dropped folder shows its empty folders, over plain HTTP too', async (run, session) => {
    await withFolder({ 'tree/sub/leaf/f.txt': 'x', 'tree/void/': '', 'tree/onlydirs/inner/': '' }, async (root) => {
      const page = await session.openTool('empty-folders');
      await drop(page, 'files', [join(root, 'tree')]);
      assert.match(await page.locator('[data-selected="files"]').textContent(), /tree\s*6 folders · 1 file/);
      const { table, stats } = await submit(page);
      assert.deepEqual(table, [['tree', 'Only subfolders', '1'], ['tree/onlydirs', 'Only empty subfolders', '0'], ['tree/onlydirs/inner', 'Empty', '0'], ['tree/sub', 'Only subfolders', '1'], ['tree/void', 'Empty', '0']]);
      assert.deepEqual(stats, { Folders: '6', Empty: '2', 'No direct files': '5' });
      // The simple picker cannot see them, and the result says so.
      const picked = await run({ files: join(root, 'tree') });
      assert.deepEqual(picked.table.map((row) => row[0]), ['tree', 'tree/sub']);
      assert.match(picked.content, /folders without any file in them are missing here/);
    });
  }, { plainHttp: true }),
  check('empty-folders', 'LK-559 the folder picker that reports empty folders is used where there is one', async (_, session) => {
    const page = await session.openTool('empty-folders');
    await page.evaluate(async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('mine', { create: true });
      await root.getDirectoryHandle('void', { create: true });
      const full = await root.getDirectoryHandle('full', { create: true });
      await (await (await full.getFileHandle('a.txt', { create: true })).createWritable()).close();
      window.showDirectoryPicker = async () => root;
    });
    await page.locator('#tool-form [name="files"]').focus();
    await page.keyboard.press(chooses);
    await page.locator('[data-selected="files"] small').waitFor();
    assert.deepEqual((await submit(page)).table, [['mine', 'Only subfolders', '1'], ['mine/void', 'Empty', '0']]);
  }, withPicker),
  check('folder-size-report', 'LK-559 other tools take dropped folders with their paths', async (_, session) => {
    await withFolder({ 'tree/sub/a.txt': 'aaa', 'tree/b.txt': 'b' }, async (root) => {
      const page = await session.openTool('folder-size-report');
      await drop(page, 'files', [join(root, 'tree')]);
      assert.deepEqual((await submit(page)).table.map((row) => row.slice(0, 2)), [['tree/sub/a.txt', '3'], ['tree/b.txt', '1']]);
      await session.openTool('batch-rename');
      await page.locator('[name="prefix"]').fill('new-');
      await drop(page, 'files', [join(root, 'tree')]);
      assert.deepEqual((await submit(page)).table, [['tree/b.txt', 'tree/new-b.txt'], ['tree/sub/a.txt', 'tree/sub/new-a.txt']]);
    });
  }),
  check('folder-size-report', 'LK-559 the line of a dropped folder counts the files in the list', async (_, session) => {
    await withFolder({ 'tree/sub/a.txt': 'aaa', 'tree/b.txt': 'b', 'more/c.txt': 'c' }, async (root) => {
      const page = await session.openTool('folder-size-report'), line = page.locator('[data-selected="files"]:has([data-remove-file="all"]) > div').first();
      await drop(page, 'files', [join(root, 'tree'), join(root, 'more')]);
      const shown = async () => (await line.innerText()).replace(/\s+/g, ' ').trim();
      assert.equal(await shown(), 'tree, more 3 files');
      await page.locator('[data-remove-file="0"]').click();
      assert.equal(await shown(), 'tree, more 2 files');
      await page.locator('[data-remove-file="1"]').click();
      assert.equal(await shown(), 'tree 1 file');
      assert.deepEqual((await submit(page)).table.map((row) => row[0]), ['tree/sub/a.txt']);
      await page.locator('[data-remove-file="0"]').click();
      assert.equal(await page.locator('[data-selected="files"] > div').count(), 0);
    });
  }),
  check('empty-folders', 'LK-559 the last choice counts while an earlier folder is still being read', async (_, session) => {
    const page = await session.openTool('empty-folders');
    await page.evaluate(() => {
      const folder = (name, wait) => ({ name, kind: 'directory', async *values() { await wait; } });
      window.finished = {};
      const slow = (name) => folder(name, new Promise((resolve) => { window.finished[name] = resolve; }));
      const list = [slow('first'), folder('second'), slow('third')];
      window.showDirectoryPicker = async () => list.shift();
    });
    const field = page.locator('#tool-form [name="files"]'), shown = page.locator('[data-selected="files"]');
    await field.press(chooses);
    await page.waitForFunction(() => window.finished.first);
    assert.match(await shown.innerText(), /Reading the folder/);
    await field.press(chooses);
    await page.locator('[data-selected="files"]', { hasText: 'second' }).waitFor();
    await page.evaluate(() => window.finished.first());
    await page.waitForTimeout(200);
    assert.match(await shown.innerText(), /^\s*second/);
    // A run waits for the folder that is being read.
    await field.press(chooses);
    await page.waitForFunction(() => window.finished.third);
    await page.locator('#tool-form #run').click();
    await page.evaluate(() => window.finished.third());
    await page.locator('#result tbody tr').first().waitFor();
    assert.equal(await page.locator('#result tbody tr td').first().textContent(), 'third');
  }, withPicker),
  check('cbz-creator', 'LK-172 LK-559 a dropped folder gives the files that fit, and other fields say that they take none', async (run, session) => {
    await withFolder({ 'pages/p1.png': PNG, 'pages/extra/p2.png': PNG, 'pages/notes.txt': 'text', 'texts/a.txt': 'a' }, async (root) => {
      const page = await session.openTool('cbz-creator'), notice = page.locator('#notice');
      await drop(page, 'files', [join(root, 'pages')]);
      assert.match(await notice.textContent(), /1 file of the folder does not fit here/);
      await drop(page, 'files', [join(root, 'texts')]);
      await notice.filter({ hasText: 'No file in that folder fits here' }).waitFor();
      assert.equal((await submit(page)).stats.Pages, '2');
      const cbz = await page.evaluate(async () => [...new Uint8Array(await (await fetch(document.querySelector('#result a.download-link').href)).arrayBuffer())]);
      assert.deepEqual((await unzip(Buffer.from(cbz))).map(([name]) => name).sort(), ['pages/extra/p2.png', 'pages/p1.png']);
      for (const [id, text] of [['images-to-pdf', 'Drop the files in it instead'], ['file-inspector', 'Drop a file instead']]) {
        await session.openTool(id);
        await drop(page, 'files', [join(root, 'pages')], false);
        await notice.filter({ hasText: `A folder cannot be used here. ${text}.` }).waitFor();
        assert.equal(await page.locator('[data-selected="files"] > div').count(), 0);
      }
    });
  }),
  check('folder-size-report', 'LK-561 the tree keeps names that repeat in other folders', async (run) => {
    await withFolder({ 'proj/a/__init__.py': '', 'proj/b/__init__.py': '', 'proj/a/img/a.png': 'a', 'proj/b/img/b.png': 'bb' }, async (root) => {
      const { text } = await run({ files: join(root, 'proj'), mode: 'Tree' });
      assert.equal(text.trimEnd(), ['proj/', '  a/', '    __init__.py  (0 B)', '    img/', '      a.png  (1 B)', '  b/', '    __init__.py  (0 B)', '    img/', '      b.png  (2 B)'].join('\n'));
    });
  }),
  check('hex-patcher', 'LK-562 a file of 300 MB is patched', async (_, session) => {
    await withFolder({ 'big.bin': 'head' }, async (root) => {
      const file = join(root, 'big.bin'), size = 300 * 1024 ** 2;
      await truncate(file, size);
      const page = await session.openTool('hex-patcher');
      for (const [mode, offset, now] of [['Replace', size - 2, size], ['Insert', 2, size + 1]]) {
        await page.locator('[name="files"]').setInputFiles(file);
        await page.locator('[name="offset"]').fill(String(offset));
        await page.locator('[name="patch"]').fill('ff');
        await page.locator('[name="mode"]').selectOption(mode);
        const { error, stats } = await submit(page);
        assert.equal(error, undefined);
        assert.equal(stats['New size'], String(now));
        const around = await page.evaluate(async (at) => { const blob = await (await fetch(document.querySelector('#result a.download-link').href)).blob(); return [blob.size, [...new Uint8Array(await blob.slice(at - 2, at + 3).arrayBuffer())].join(' ')]; }, offset);
        assert.deepEqual(around, [now, mode === 'Replace' ? '0 0 255 0' : '104 101 255 97 100']);
      }
    });
  }),
  check('binary-diff', 'LK-563 exact number of differing bytes, and all ranges in the file', async (run) => {
    const small = await run({ files: upload('a', 'AAAAAAAAAA'), other: upload('b', 'BAAAABAAAA') });
    assert.equal(small.stats['Differing bytes'], '2');
    assert.equal(small.stats.Similarity, '80%');
    assert.deepEqual(small.table, [['0', '6', '414141414141', '424141414142']]);
    assert.match(small.content, /up to 4 equal bytes between them/);
    const left = Buffer.alloc(20000, 65), right = Buffer.from(left);
    for (let i = 0; i < 1000; i++) right[i * 20] = 66;
    const many = await run({ files: upload('a', left), other: upload('b', right) });
    assert.equal(many.stats['Differing bytes'], '1000');
    assert.equal(many.table.length, 200);
    assert.match(many.content, /The table shows the first 200 of 1000 ranges/);
    assert.equal(many.files[0].bytes.toString().trimEnd().split('\n').length, 1000);
  }),
  check('binary-diff', 'LK-563 files of 0 bytes, 1 byte and 300 MB', async (run, session) => {
    assert.match((await run({ files: upload('a', ''), other: upload('b', '') })).content, /byte-identical/);
    const one = await run({ files: upload('a', ''), other: upload('b', 'x') });
    assert.deepEqual([one.table, one.stats.Similarity], [[['0', '1', '(missing)', '78']], '0%']);
    await withFolder({ 'a.bin': '', 'b.bin': '' }, async (root) => {
      const size = 300 * 1024 ** 2;
      for (const name of ['a.bin', 'b.bin']) await truncate(join(root, name), size);
      const handle = await openFile(join(root, 'b.bin'), 'r+');
      await handle.write(Buffer.from([1, 2, 3]), 0, 3, 4 * 1024 ** 2 - 2);
      await handle.close();
      const page = await session.openTool('binary-diff');
      await page.locator('[name="files"]').setInputFiles(join(root, 'a.bin'));
      await page.locator('[name="other"]').setInputFiles(join(root, 'b.bin'));
      const { table, stats } = await submit(page);
      assert.deepEqual(table, [[String(4 * 1024 ** 2 - 2), '3', '000000', '010203']]);
      assert.deepEqual([stats['Differing bytes'], stats.Similarity], ['3', 'over 99.9%']);
    });
  }),
  check('exif-date-renamer', 'LK-564 names with dots keep their extension', async (run) => {
    const names = ['Screenshot 2024-01-01 at 10.30.00.png', 'noext', 'plain.jpg'], files = names.map((name) => upload(name));
    const result = await run({ files });
    assert.deepEqual(result.table.map(([from, to]) => [from, to.replace(/^\d{8}_\d{6}_/, '')]), [[names[0], names[0]], ['noext', 'noext'], ['plain.jpg', 'plain.jpg']]);
    assert.deepEqual((await unzip(result.files[0].bytes)).map(([name]) => name), result.table.map((row) => row[1]));
    const own = await run({ files, template: '{name}.v2.{ext}' });
    assert.deepEqual(own.table.map((row) => row[1]), ['Screenshot 2024-01-01 at 10.30.00.v2.png', 'noext.v2', 'plain.v2.jpg']);
    // {ext} in another place does not stand for the ending.
    const placed = async (template) => (await run({ files, template, fallback: 'Use file date' })).table.map((row) => row[1].replace(/\d{8}_\d{6}/, 'DATE'));
    assert.deepEqual(await placed('{ext}/{date}'), ['png/DATE.png', 'DATE', 'jpg/DATE.jpg']);
    assert.deepEqual(await placed('{ext}_{name}'), [`png_${names[0]}`, '_noext', 'jpg_plain.jpg']);
    const same = await run({ files: ['a.png', 'b.jpg', '$&.x.png'].map((name) => upload(name)), template: 'all.png' });
    assert.deepEqual(same.table.map((row) => row[1]), ['all.png', 'all.png.jpg', 'all-2.png']);
    assert.deepEqual((await run({ files: upload('$&.b.png'), template: 'new_{name}' })).table[0][1], 'new_$&.b.png');
    assert.deepEqual((await run({ files: upload('a.png'), template: '' })).table[0][1], 'a.png');
    assert.deepEqual((await run({ files, template: '{date}_{name}', fallback: 'Keep original name' })).table.map((row) => row[1]), names);
  }),
  check('filename-sanitizer', 'LK-894 names in other scripts stay, and the table matches the ZIP', async (run) => {
    const result = await run({ files: ['写真.jpg', '資料.jpg', 'Привет, мир.txt', 'Été à Paris.PNG', 'été-a paris.PNG', '???.txt'].map((name) => upload(name)), mode: 'Slugify' });
    assert.deepEqual(result.table.map((row) => row[1]), ['写真.jpg', '資料.jpg', 'привет-мир.txt', 'ete-a-paris.PNG', 'ete-a-paris-2.PNG', 'file.txt']);
    assert.deepEqual((await unzip(result.files[0].bytes)).map(([name]) => name), result.table.map((row) => row[1]));
    const safe = await run({ files: ['CON.tar.gz', 'a?.b|c', 'x. .txt', 'Name.TXT', 'name.txt'].map((name) => upload(name)), mode: 'Windows-safe' });
    assert.deepEqual(safe.table.map((row) => row[1]), ['CON_.tar.gz', 'a_.b_c', 'x.txt', 'Name.TXT', 'name-2.txt']);
  }),
  check('latex-editor', 'LK-559 a dropped project keeps its folders', async (_, session) => {
    const main = (body) => `\\documentclass{article}\\begin{document}${body}\\end{document}`;
    await withFolder({ 'book/report.tex': main('\\input{one} \\input{chapters/two}'), 'book/a.tex': '% \\documentclass is in report.tex', 'book/one.tex': 'Current text', 'book/chapters/two.tex': 'Second text', 'book/old/one.tex': 'Outdated text' }, async (root) => {
      const page = await session.openTool('latex-editor');
      await drop(page, 'files', [join(root, 'book')]);
      await page.locator('[name="rerun"]').uncheck();
      assert.equal((await submit(page)).error, undefined);
      const [name, pdf] = await page.evaluate(async () => { const link = document.querySelector('#result a.download-link'); return [link.download, [...new Uint8Array(await (await fetch(link.href)).arrayBuffer())]]; });
      assert.equal(name, 'report.pdf');
      assert.match(execFileSync('pdftotext', ['-', '-'], { input: Buffer.from(pdf) }).toString(), /^Current text Second text\s/);
    });
  }),
  check('metadata-scrubber', 'LK-559 files of a dropped folder keep their paths', async (_, session) => {
    await withFolder({ 'set/a.txt': 'one', 'set/sub/a.txt': 'two' }, async (root) => {
      const page = await session.openTool('metadata-scrubber');
      await drop(page, 'files', [join(root, 'set')]);
      assert.deepEqual((await submit(page)).table.map((row) => row[0]), ['set/a.txt', 'set/sub/a.txt']);
    });
  }),
  check('batch-rename', 'LK-559 dropped text keeps the chosen files', async (_, session) => {
    const page = await session.openTool('batch-rename'), shown = page.locator('[data-selected="files"]');
    await page.locator('[name="files"]').setInputFiles(upload('a.jpg'));
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData('text/plain', 'https://example.com/');
      document.querySelector('.file-select').dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    });
    assert.match(await shown.innerText(), /a\.jpg/);
  }),
  check('encoding-converter', 'LK-560 Gujarati in UTF-16 without a mark, mixed with Latin letters', async (run) => {
    const text = 'નામ,શહેર,Email\r\nમીના પટેલ,અમદાવાદ,meena.patel@example.com\r\nરવિ શાહ,સુરત,ravi.shah@example.com\r\n';
    const { files: [out] } = await run({ files: upload('names.csv', Buffer.from(text, 'utf16le')) });
    assert.equal(out.bytes.toString(), text);
  }),
  check('dicom-viewer', 'LK-553 a block of zero bytes is skipped at once and reported', async (run) => {
    const elements = [...picture(16, 16, 8), [PIXELS, 'OW', Buffer.alloc(256, 9)]], file = dicomFile('', elements), at = dicomFile('', elements.slice(0, 3)).length;
    const whole = await run({ files: upload('a.dcm', file) }), gap = await run({ files: upload('gap.dcm', Buffer.concat([file.subarray(0, at), Buffer.alloc(65536), file.subarray(at)])) });
    assert.deepEqual(gap.table, whole.table);
    assert.equal(gap.files.length, 1);
    assert.match(gap.content, /The file is cut off or damaged, so elements are missing/);
  }),
  check('torrent-viewer', 'LK-057 the info hash is shown over plain HTTP', async (run) => {
    const info = `d6:lengthi14e4:name8:test.txt12:piece lengthi16384e6:pieces20:${'p'.repeat(20)}e`;
    const { stats } = await run({ files: upload('a.torrent', `d8:announce9:http://t/4:info${info}e`) });
    assert.equal(stats['Info hash (SHA-1)'], createHash('sha1').update(info).digest('hex'));
  }, { plainHttp: true }),
];
