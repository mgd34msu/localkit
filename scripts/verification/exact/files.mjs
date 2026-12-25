// File and folder tools. Checksums from node:crypto, everything else from the sample files, which other programs or
// this project's fixtures.mjs wrote byte by byte.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import { json, near } from '../compare.mjs';
import { imageDimensions, pixelData, pixelOf, readEntries, samePixels } from '../images.mjs';

const sha = (bytes, kind = 'sha256') => createHash(kind).update(bytes).digest('hex');
const alpha = 'Alpha fixture\n';
const beta = 'Beta fixture.\n';
const alphaSum = '361047ceaff1adbef29551ac6f99b950615581fb4a83f36ae5cea10e82f2b220';
const entries = (wanted) => async (bytes, tools) => {
  const found = await readEntries(bytes);
  assert.deepEqual([...found.keys()], Object.keys(wanted));
  for (const [name, source] of Object.entries(wanted))
    assert.ok(found.get(name).equals(Buffer.isBuffer(source) ? source : await tools.sample(source)), `${name} differs from ${source}`);
};
// Sizes from the directory at the end of the ZIP file
function zipSizes(bytes) {
  const rows = [];
  for (let at = bytes.indexOf('PK\x01\x02', 0, 'latin1'); at >= 0; at = bytes.indexOf('PK\x01\x02', at + 1, 'latin1'))
    rows.push([
      bytes.toString('utf8', at + 46, at + 46 + bytes.readUInt16LE(at + 28)),
      String(bytes.readUInt32LE(at + 24)),
      String(bytes.readUInt32LE(at + 20)),
      'No',
    ]);
  return rows;
}
const zipList = {
  stats: { Entries: '2', 'Expanded bytes': /^\d+$/ },
  async check({ table, stats }, { sample }) {
    const rows = zipSizes(await sample('archive.zip'));
    assert.deepEqual(table, rows);
    assert.equal(stats['Expanded bytes'], String(22 + (await sample('chart.png')).length));
  },
};
const fileList = (names) => async ({ table, stats }, { sample }) => {
  const rows = await Promise.all(names.map(async ([name, type]) => [name, String((await sample(name)).length), type]));
  assert.deepEqual(table, rows);
  assert.equal(stats.Bytes, String(rows.reduce((sum, row) => sum + Number(row[1]), 0)));
};
const byDate = async ({ table, files }, { samplePath, sample }) => {
  const renamed = [];
  for (const name of ['chart.png', 'chart2.png']) {
    const time = (await stat(samplePath(name))).mtime;
    const two = (value) => String(value).padStart(2, '0');
    const day = `${time.getFullYear()}${two(time.getMonth() + 1)}${two(time.getDate())}`;
    renamed.push([name, `${day}_${two(time.getHours())}${two(time.getMinutes())}${two(time.getSeconds())}_${name}`]);
  }
  assert.deepEqual(table, renamed);
  const found = await readEntries(files[0].bytes);
  assert.deepEqual([...found.keys()], renamed.map((row) => row[1]));
  for (const [from, to] of renamed) assert.ok(found.get(to).equals(await sample(from)), to);
};

const foldersCompared = (options, same, counts) => ({
  input: { folderA: 'old/site', folderB: 'new/site', ...options },
  stats: { 'Only in A': '1', 'Only in B': '1', Changed: '1', ...counts },
  // In the order of the names
  table: [
    ['about.html', '14', '15', 'Changed'],
    ['index.html', '14', '14', same],
    ['new.html', '—', '14', 'Only in B'],
    ['old.html', '14', '—', 'Only in A'],
  ],
  text: `Changed: about.html\n${same}: index.html\nOnly in B: new.html\nOnly in A: old.html`,
  async check({ note }) {
    if (options.contents) assert.ok(!note);
    else assert.match(note, /means that the contents were not read/);
  },
});
const about = (name, stats) => ({
  stats: { Name: name, ...stats },
  async check({ stats }, { samplePath, page }) {
    const { size, mtimeMs } = await stat(samplePath(name));
    assert.equal(stats.Bytes, String(size));
    assert.equal(stats.Modified, await page.evaluate((time) => new Date(time).toLocaleString(), Math.floor(mtimeMs)));
  },
});

export const exact = {
  'batch-images': {
    stats: { Images: '2' },
    async check({ files }, { sample, run }) {
      const found = await readEntries(files[0].bytes);
      for (const name of ['chart.png', 'chart2.png'])
        samePixels(found.get(name), run('magick', ['-', '-resize', '800x533!', 'png:-'], await sample(name)), 2, name);
    },
  },
  'zip-tool': zipList,
  'zip-browser': zipList,
  'zip-create': { stats: { Files: '2' } },
  // The largest file comes first.
  'file-size-analyzer': { stats: { Files: '2' }, check: fileList([['chart.png', 'image/png'], ['alpha.txt', 'text/plain']]) },
  'folder-inspector': { input: { files: 'sizes' }, stats: { Files: '3' }, check: fileList(['large', 'sub/middle', 'small'].map((name) => [`sizes/${name}.txt`, 'text/plain'])) },
  'folder-size-report': {
    input: { files: 'sizes' },
    stats: { Files: '3', 'Total bytes': '45' },
    table: [['sizes/large.txt', '30', /^(67|66\.7)%$/], ['sizes/sub/middle.txt', '12', /^(27|26\.7)%$/], ['sizes/small.txt', '3', /^(7|6\.7)%$/]],
  },
  'batch-rename': { table: [['alpha.txt', 'result.txt'], ['chart.png', 'chart.png']] },
  'duplicate-files': { stats: { 'Duplicate groups': '1' }, table: [['alpha.txt, matching.txt', '2', alphaSum]] },
  'file-compare': {
    async check({ stats, table }, { sample }) {
      const chart = await sample('chart.png');
      assert.deepEqual(stats, { Identical: 'No', 'First difference': '0', 'First bytes': '14', 'Second bytes': String(chart.length) });
      assert.deepEqual(table, [['alpha.txt', alphaSum], ['chart.png', sha(chart)]]);
    },
  },
  'checksum-manifest': {
    stats: { Files: '2' },
    text: async (text, { sample }) => assert.equal(text, `${alphaSum}  alpha.txt\n${sha(await sample('chart.png'))}  chart.png\n`),
  },
  'sums-verifier': { stats: { Verified: '1', Failed: '0', Missing: '0' }, table: [['alpha.txt', alphaSum, alphaSum, 'OK']] },
  'tar-tool': {
    stats: { Files: '2' },
    async check({ stats, files }, { sample, save, run }) {
      const chart = await sample('chart.png');
      assert.equal(stats['Uncompressed bytes'], String(14 + chart.length));
      const path = await save('archive.tar', gunzipSync(files[0].bytes));
      assert.equal(run('tar', ['-tf', path]).toString(), 'alpha.txt\nchart.png\n');
      assert.equal(run('tar', ['-xOf', path, 'alpha.txt']).toString(), alpha);
      assert.ok(run('tar', ['-xOf', path, 'chart.png']).equals(chart));
    },
  },
  'tar-browser': {
    stats: { Entries: '1', Compressed: 'none' },
    table: [['alpha.txt', '14', 'File']],
    files: { 'alpha.txt': alpha },
  },
  'decompress-tool': [
    { stats: { Input: String(gzipSync(alpha).length), Output: '14', Format: 'gzip' }, files: { 'sample.txt': alpha } },
    {
      input: { mode: 'Compress', files: 'alpha.txt' },
      stats: { Input: '14' },
      files: { 'alpha.txt.gz': (bytes) => assert.equal(gunzipSync(bytes).toString(), alpha) },
    },
  ],
  'zip-doctor': {
    stats: { Entries: '2', OK: '2', Corrupt: '0' },
    table: [['fixture.txt', 'OK'], ['folder/picture.png', 'OK']],
    text: 'Every entry passed verification.',
  },
  'perceptual-duplicate-finder': {
    input: { files: ['chart.png', 'cutout.png', 'chart.jpg'] },
    stats: { Images: '3', 'Similar pairs': '1' },
    table: [[/^chart/, /^chart/, '0']],
  },
  'hex-patcher': {
    input: { offset: 2 },
    stats: { Offset: '2', 'Patched bytes': '4', 'New size': '14' },
    files: { 'alpha.txt': Buffer.concat([Buffer.from('Al'), Buffer.from('deadbeef', 'hex'), Buffer.from('fixture\n')]) },
  },
  'binary-diff': [
    { stats: { 'First bytes': '14', 'Second bytes': '14', 'Differing bytes': '0', Similarity: '100%' }, text: 'The two files are byte-identical.' },
    {
      input: { files: 'folder/alpha.txt', other: 'changed/alpha.txt' },
      stats: { 'First bytes': '14', 'Second bytes': '14', 'Differing bytes': '8', Ranges: '1', Similarity: '42.9%' },
      table: [['6', '8', /66 ?69 ?78 ?74 ?75 ?72 ?65 ?0a/i, /63 ?68 ?61 ?6e ?67 ?65 ?64 ?21/i]],
    },
  ],
  'encoding-converter': {
    input: { files: 'latin1.txt' },
    stats: { Detected: 'Windows-1252 (fallback)', 'Input bytes': '16', Characters: '16' },
    text: 'Café – déjà vu\r\n',
    files: { 'latin1.utf8.txt': 'Café – déjà vu\r\n' },
  },
  'encoding-detector': { stats: { Encoding: 'UTF-8', 'Byte order mark': 'None', 'Valid UTF-8': 'Yes', Bytes: '14' }, text: alpha },
  'line-ending-converter': {
    input: { files: 'windows.txt' },
    stats: { Files: '1', Target: 'LF' },
    table: [['windows.txt', '1', '2', '0']],
    files: { 'windows.txt': 'one\ntwo\nthree\n' },
  },
  'eol-fixer': [
    { input: { files: 'windows.txt' }, files: { 'windows.txt': 'one\ntwo\nthree\n' } },
    { input: { files: 'alpha.txt', eol: 'CRLF' }, files: { 'alpha.txt': 'Alpha fixture\r\n' } },
  ],
  // 'café — déjà vu' written as UTF-8 and read as Windows-1252
  'mojibake-fixer': { input: { input: 'cafÃ© â€” dÃ©jÃ\u00a0 vu' }, stats: { Changed: 'Yes' }, text: 'café — déjà vu' },
  'filename-sanitizer': {
    input: { files: ['alpha.txt', 'a name: with "marks"?.txt'] },
    stats: { Files: '2', Changed: '1' },
    async check({ table, files }) {
      const [plain, [from, to]] = table;
      assert.deepEqual([...plain, from], ['alpha.txt', 'alpha.txt', 'a name: with "marks"?.txt']);
      assert.match(to, /^a name[^<>:"/\\|?*]*with[^<>:"/\\|?*]*marks[^<>:"/\\|?*]*\.txt$/);
      const found = await readEntries(files[0].bytes);
      assert.deepEqual([...found.keys()], ['alpha.txt', to]);
      assert.deepEqual([...found.values()].map(String), [alpha, beta]);
    },
  },
  'exif-date-renamer': { stats: { Files: '2' }, check: byDate },
  'iso-browser': {
    stats: { Entries: '1', Files: '1', Folders: '0', Names: 'ISO 9660', 'Root extent': '17' },
    // The file starts in block 18 of 2048 bytes.
    check: async ({ table }, { sample }) =>
      assert.deepEqual(table, [['HELLO.TXT', '14', 'File', String((await sample('sample.iso')).indexOf(alpha) / 2048)]]),
    files: { 'HELLO.TXT': alpha },
  },
  'torrent-viewer': {
    stats: { Name: 'test.txt', 'Total size (bytes)': '14', Files: '1', Pieces: '2', 'Piece length (bytes)': '16384' },
    table: [['test.txt', '14']],
    async check({ stats, text, files }, { sample }) {
      const source = await sample('sample.torrent');
      const hash = sha(source.subarray(source.indexOf('4:info') + 6, -1), 'sha1');
      assert.equal(stats['Info hash (SHA-1)'], hash);
      const [link, ...details] = text.split('\n\n');
      const magnet = new URL(link);
      assert.equal(magnet.protocol, 'magnet:');
      assert.deepEqual(
        ['xt', 'dn', 'tr'].map((key) => magnet.searchParams.get(key)),
        ['urn:btih:' + hash, 'test.txt', 'http://tracker.example/announce'],
      );
      const wanted = {
        name: 'test.txt',
        announce: 'http://tracker.example/announce',
        trackers: ['http://tracker.example/announce'],
        infoHash: hash,
        pieceLength: 16384,
        pieceCount: 2,
        totalSize: 14,
        private: false,
        files: [{ path: 'test.txt', length: 14 }],
      };
      json(wanted)(details.join('\n\n'));
      json(wanted)(files[0].bytes);
    },
  },
  'eml-viewer': {
    stats: { From: 'Ada Lovelace <ada@example.test>', Subject: 'Fixture mail', Attachments: '1' },
    lines: [
      'From: Ada Lovelace <ada@example.test>',
      'To: Bo <bo@example.test>',
      'Subject: Fixture mail',
      'Hello from the fixture mailbox.',
      'Second line here.',
    ],
    files: { 'note.txt': 'hello attachment\n' },
  },
  'mbox-viewer': {
    stats: { Messages: '2' },
    check: ({ table }) =>
      assert.deepEqual(table.map((row) => row.slice(0, 2)), [['Ada Lovelace <ada@example.test>', 'First fixture'], ['Bo <bo@example.test>', 'Second fixture']]),
    lines: [
      'From: Ada Lovelace <ada@example.test>',
      'Subject: First fixture',
      'First body text.',
      'From: Bo <bo@example.test>',
      'Subject: Second fixture',
      'Second body text.',
    ],
  },
  // The archive was made by 7-Zip.
  '7z-browser': {
    stats: { Files: '1' },
    table: [['inside.txt', '28', 'File']],
    files: { 'inside.txt': 'Alpha inside the 7z fixture\n' },
  },
  // index.html has the same size, date and contents in both folders. Whether its contents were read stands in the table.
  'folder-compare': [
    foldersCompared({}, 'Same size and date', { 'Same contents': '0', 'Same size and date': '1' }),
    foldersCompared({ contents: true }, 'Same contents', { 'Same contents': '1' }),
  ],
  'empty-folders': {
    input: { files: 'old' },
    stats: { Folders: '2', 'No direct files': '1' },
    table: [['old', 'Only subfolders', '3']],
  },
  'cbz-reader': {
    stats: { Pages: '2' },
    async check({ stats, table, text }, { sample }) {
      const sizes = [(await sample('chart.png')).length, (await sample('chart2.png')).length].map(String);
      assert.equal(stats['Total bytes'], String(Number(sizes[0]) + Number(sizes[1])));
      assert.deepEqual(table, [['1', 'page1.png', sizes[0], '384x256'], ['2', 'page2.png', sizes[1], '384x256']]);
      assert.equal(text, 'page1.png\npage2.png');
    },
  },
  'cbz-creator': {
    stats: { Pages: '2' },
    async check({ files }, { sample }) {
      const pages = [...(await readEntries(files[0].bytes)).values()];
      assert.ok(pages[0].equals(await sample('chart.png')) && pages[1].equals(await sample('chart2.png')));
    },
  },
  'dicom-viewer': {
    stats: { Modality: 'CT', PatientName: 'Ada^Lovelace', Rows: '2', Columns: '2', BitsAllocated: '16', 'Black to white': '0 to 65535', Elements: '10' },
    // Names and kinds of the tags from PS3.6 of the DICOM standard, lengths and values from the sample
    table: [
      ['0002,0000', 'FileMetaInformationGroupLength', 'UL', '56'],
      ['0002,0002', 'MediaStorageSOPClassUID', 'UI', '1.2.840.10008.1.2.1'],
      ['0002,0010', 'TransferSyntaxUID', 'UI', '1.2.840.10008.1.2.1'],
      ['0008,0060', 'Modality', 'CS', 'CT'],
      ['0010,0010', 'PatientName', 'PN', 'Ada^Lovelace'],
      ['0028,0010', 'Rows', 'US', '2'],
      ['0028,0011', 'Columns', 'US', '2'],
      ['0028,0100', 'BitsAllocated', 'US', '16'],
      ['0028,0103', 'PixelRepresentation', 'US', '0'],
      ['7fe0,0010', 'PixelData', 'OW', '<8 bytes>'],
    ],
    check({ files }) {
      // The sample holds the four values 0, 1/3, 2/3 and 1 of the full range.
      const [[width, height]] = imageDimensions(files[0].bytes);
      const pixels = pixelData(files[0].bytes);
      [0, 85, 170, 255].forEach((grey, i) => {
        const [r] = pixelOf(pixels, width, Math.floor((width * (1 + 2 * (i % 2))) / 4), Math.floor((height * (i < 2 ? 1 : 3)) / 4));
        near(r, grey, 1, `Grey of value ${i}`);
      });
    },
  },
  'epub-reader': {
    stats: { Chapters: '1' },
    check: ({ html }) => assert.match(html, /<h1>Chapter One<\/h1><p>Alpha fixture chapter text\.<\/p>/),
  },
  'epub-builder': {
    stats: { Chapters: '2', Title: 'My Book' },
    async check({ files }) {
      const book = await readEntries(files[0].bytes);
      const [chapters, contents] = [/<h1[^>]*>Chapter (One|Two)<\/h1>/, /<nav /].map((pattern) =>
        [...book.values()].map(String).filter((page) => pattern.test(page) && page.includes('<html')),
      );
      assert.deepEqual(
        chapters.map((page) => page.match(/<body>([\s\S]*)<\/body>/)[1].replace(/<h1 id="[\w-]+">/, '<h1>').replace(/\s+/g, ' ').trim()),
        ['<h1>Chapter One</h1> <p>Hello from LocalKit.</p>', '<h1>Chapter Two</h1> <p>A second chapter.</p>'],
      );
      assert.deepEqual([...contents[0].matchAll(/<a href="[^"]+">([^<]*)</g)].map((link) => link[1]), ['Chapter One', 'Chapter Two']);
    },
  },
  'odt-studio': {
    stats: { Paragraphs: '2', Words: '5' },
    text: 'Fixture Heading\n\nAlpha fixture paragraph.\n',
    check: ({ html }) => assert.match(html, /^<(p|h\d)>Fixture Heading<\/\1>\s*<p( style="white-space:pre-wrap")?>Alpha fixture paragraph\.<\/p>\s*$/),
  },
  'rtf-converter': { stats: { Words: '2' }, text: 'Alpha fixture.\n' },
  // The pictures without their metadata are compared in images.mjs.
  'psd-info': {
    stats: { Width: '40', Height: '40', Layers: '2', Groups: '0', 'Stored composite': 'No' },
    text(text) {
      const lines = text.replace(/40\s?px/, '40 px').split('\n').map((line) => line.trim()).filter(Boolean);
      assert.deepEqual(lines, [
        'Document: 40 × 40 px, 8 bits per channel',
        'Layers: 2',
        'Stored composite: no',
        'BottomRed — 40×40 at 0,0 · opacity 100% · normal',
        'TopBlue — 20×20 at 10,10 · opacity 50% · normal',
      ]);
    },
  },
  ...Object.fromEntries(['file-inspector', 'hex-viewer'].map((id) => [id, {
    ...about('alpha.txt', { 'Reported MIME': 'text/plain', 'Detected MIME': 'Unknown', 'Detected extension': '—' }),
    // As hexdump -C writes it, with one space instead of several
    text: (text) => assert.equal(text.trim().replaceAll(/ +/g, ' '), '00000000 41 6c 70 68 61 20 66 69 78 74 75 72 65 0a |Alpha fixture.|'),
  }])),
  'file-type-detector': about('chart.png', { 'Reported MIME': 'image/png', 'Detected MIME': 'image/png', 'Detected extension': 'png' }),
};
