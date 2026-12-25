import assert from 'node:assert/strict';
import test from 'node:test';
import { BlobReader, ZipReader } from '@zip.js/zip.js';
import { isoFile, zipFile } from '../verification/file-samples.mjs';
import { packageFiles, tools } from '../../src/tools/files.js';
import { tools as security } from '../../src/tools/security.js';
import { readIso } from '../../src/shared/iso.js';
import { writeTar } from '../../src/shared/tar-files.js';
import { openZip } from '../../src/shared/zip.js';

const run = (id, values) => tools[id].run(values, { progress() {} });
const dates = async (blob) => (await new ZipReader(new BlobReader(blob)).getEntries()).map((entry) => entry.lastModDate.getTime());
const DAY = 86400000, first = Date.UTC(2021, 4, 6, 7, 8, 9), days = (count) => Array.from({ length: count }, (_, i) => first + i * DAY);
const isNow = (time) => assert.ok(Math.abs(time - Date.now()) < 60000, new Date(time).toISOString());

test('a ZIP of results has the date that each file was given, then the date of the chosen file, then the present time', async () => {
  const [one, two] = days(2);
  const { blob } = await packageFiles([
    { name: 'a.txt', blob: new Blob(['a']), time: one }, { name: 'a.txt', blob: new File(['a'], 'a.txt', { lastModified: two }) }, { name: 'c.txt', blob: new File(['c'], 'c.txt', { lastModified: two }), time: one },
    { name: 'now.txt', blob: new Blob(['n']) }, { name: 'wrong.txt', blob: new Blob(['w']), time: NaN }, { name: 'late.txt', blob: new Blob(['l']), time: 1e20 },
  ]);
  const found = await dates(blob);
  assert.deepEqual(found.slice(0, 3), [one, two, one]);
  found.slice(3).forEach(isNow);
});
test('an old Office file under a new name is called that by every tool, also when a chart in it is a ZIP archive', async () => {
  const front = Buffer.from('d0cf11e0a1b11ae1', 'hex'), chart = zipFile([['mimetype', 'application/vnd.oasis.opendocument.chart'], ['content.xml', '<a>Series1</a>']]);
  const old = Buffer.concat([front, Buffer.alloc(504), chart]), locked = Buffer.concat([front, Buffer.alloc(504), Buffer.from('EncryptedPackage', 'utf16le'), Buffer.alloc(64)]);
  for (const kind of ['a PowerPoint file (.pptx)', 'an ODT file', 'an EPUB file']) await assert.rejects(openZip(new File([old], 'old.pptx'), { kind }), /^Error: "old\.pptx" has a password or is in an older Office format\./);
  const { table: { rows }, files } = await security['metadata-scrubber'].run({ files: [new File([old], 'old.docx'), new File([locked], 'locked.docx')] }, {});
  assert.deepEqual([rows.map((row) => row[1].split('. ')[0]), files.length], [['Failed: The file is in an older Office format', 'Failed: The file is protected with a password'], 0]);
});
test('dates outside of what a ZIP can hold do not stop the archive', async () => {
  for (const time of [0, -1, 8640000000000000, -8640000000000000]) assert.equal((await dates((await packageFiles([{ name: 'a', blob: new Blob(['a']), time }])).blob)).length, 1);
});
test('ZIP Create, Batch Rename and CBZ Creator keep the dates of the chosen files', async () => {
  const wanted = days(3), files = wanted.map((lastModified, i) => new File([String(i)], `${i}.png`, { type: 'image/png', lastModified }));
  for (const [id, values] of Object.entries({ 'zip-create': { folder: [], name: 'x', password: '' }, 'batch-rename': { find: '', replace: '', prefix: 'p-', suffix: '', letterCase: 'Keep' }, 'cbz-creator': { name: 'x' } })) {
    const { files: [{ blob }] } = await run(id, { files, ...values });
    assert.deepEqual(await dates(blob), wanted, id);
  }
});
test('files taken out of an archive keep their dates when they come in one ZIP', async () => {
  const wanted = days(6), data = new TextEncoder().encode('x');
  const tar = new File([new Blob(writeTar(wanted.map((time, i) => ({ name: `${i}.txt`, data, mtime: time / 1000 }))))], 'x.tar');
  const zip = (await packageFiles(wanted.map((time, i) => ({ name: `${i}.txt`, blob: new Blob([data]), time })))).blob;
  const results = {
    'tar-browser': await run('tar-browser', { files: [tar], filter: '', extract: true }),
    'tar-tool': await run('tar-tool', { mode: 'Browse', files: [], archiveFile: [tar] }),
    'zip-tool': await run('zip-tool', { files: [new File([zip], 'x.zip')], password: '', filter: '', extract: true }),
  };
  for (const [id, { files }] of Object.entries(results)) { assert.equal(files.length, 1); assert.deepEqual(await dates(files[0].blob), wanted, id); }
  // "Download all" packs the files that are offered one by one.
  const few = await run('tar-browser', { files: [tar], filter: '3', extract: true });
  assert.deepEqual(few.files.map((file) => file.time), [wanted[3]]);
  const old = await run('zip-tool', { files: [new File([zipFile([['a.txt', 'a']])], 'x.zip')], password: '', filter: '', extract: true });
  assert.deepEqual(await dates((await packageFiles(old.files)).blob), [new Date(2020, 4, 6, 12).getTime()]);
});
test('the reader of disc images gives the date of every entry', async () => {
  const image = Buffer.from(isoFile('joliet.iso')), list = async () => (await readIso(new Blob([image]))).entries;
  // bsdtar lists the same date for all of them.
  assert.deepEqual([...new Set((await list()).map((entry) => entry.mtime * 1000))], [Date.UTC(2026, 0, 1)]);
  // Bytes 18 to 24 of a record in ECMA-119: year since 1900, month, day, hour, minute, second, quarters of an hour east of Greenwich.
  const { extent } = (await list()).find((entry) => entry.type === 'file'), starts = [];
  for (let at = image.indexOf(new Uint8Array(new Uint32Array([extent]).buffer)); at >= 0; at = image.indexOf(new Uint8Array(new Uint32Array([extent]).buffer), at + 1)) if (image.readUInt32BE(at + 4) === extent) starts.push(at - 2);
  assert.ok(starts.length);
  for (const [bytes, wanted] of [[[121, 5, 6, 9, 8, 9, 8], first], [[121, 5, 6, 2, 8, 9, 0xec], first], [[0, 0, 0, 0, 0, 0, 0], NaN]]) {
    for (const start of starts) image.set(bytes, start + 18);
    assert.equal((await list()).find((entry) => entry.extent === extent).mtime * 1000, wanted);
  }
});
