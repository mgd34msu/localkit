// Compares what a tool shows and exports with its expected result.
//
// Exact results are in scripts/verification/exact/*.mjs. Each file exports `exact`, keyed by tool id:
//
//   'crc32-tool': {
//     input: { input: 'abc' },            form values, by field id; files are names in the sample folder
//     stats: { CRC32: '352441c2' },       values by label
//     table: [['a', '1']],                all rows
//     rows: [['a', '1']],                 rows that must be there, in this order
//     text: 'whole text',                 or a pattern, or a function that asserts
//     lines: ['a line of the text'],      in this order
//     json: { a: 1 },                     the text, read as JSON
//     tree: treeText(value),              the tree, see compare.mjs
//     note: 'whole note',
//     error: /pattern/,                   the tool must refuse the input with this message
//     files: { 'a.txt': 'contents' },     all files: text, Buffer, pattern or a function that gets the bytes
//     pictures: (picture, tools) => {},   canvases drawn on the page, as PNG files
//     check: (shown, tools) => {},        anything else
//     varies: ['Loss', 'text', /UID/],    for the self-test: labels, parts and lines that no check can name in advance,
//   }                                     such as random values. 'place' is the place of the words on a page.
//
// A list of such entries runs the tool once for each. Numbers may differ by one part in 10^10. Take expected values from
// a source outside the project: a published test value, another program or a calculation written for the check, never
// from LocalKit's own output.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Papa from 'papaparse';
import { PDFDocument } from 'pdf-lib';
import { parse as parseYAML } from 'yaml';
import { leftover, sameBytes, treeText } from './compare.mjs';
import { imageDimensions, readEntries, verifyImages } from './images.mjs';
import { verifyMedia } from './media.mjs';
import { verifyDownloads } from './downloads.mjs';
import { assertValue, rowsInOrder, sameRow, verifyScreen } from './on-screen.mjs';
import { fontsFor, toolCommand } from './fixtures.mjs';

const folder = fileURLToPath(new URL('./exact/', import.meta.url));
export const exact = {};
// The results in images.mjs replace the older checks of pictures.
const byPixel = new Set();
for (const file of (await readdir(folder)).filter((name) => name.endsWith('.mjs')).sort())
  for (const [id, wanted] of Object.entries((await import(join(folder, file))).exact)) {
    assert.ok(!Object.hasOwn(exact, id), `${id} has two exact results`);
    exact[id] = wanted;
    if (file === 'images.mjs') byPixel.add(id);
  }

const integrity = {
  '.png': (bytes) => bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
  '.jpg': (bytes) => bytes[0] === 255 && bytes[1] === 216 && bytes.at(-1) === 217,
  '.webp': (bytes) => bytes.subarray(0, 4).toString() === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
  '.gif': (bytes) => /^GIF8[79]a/.test(bytes.subarray(0, 6).toString()),
  '.wav': (bytes) =>
    bytes.subarray(0, 4).toString() === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WAVE' &&
    bytes.length > 44,
  '.mp4': (bytes) => bytes.toString('ascii', 4, 8) === 'ftyp',
  '.ico': (bytes) => bytes.readUInt16LE(2) === 1 && bytes.readUInt16LE(4) > 0,
  '.pdf': (bytes) => bytes.subarray(0, 5).toString() === '%PDF-',
  '.svg': (bytes) => /<svg\b/.test(bytes.toString().slice(0, 500)),
  '.json': (bytes) => {
    JSON.parse(bytes);
    return true;
  },
  '.zip': async (bytes) => (await readEntries(bytes)).size > 0,
};

const brief = (value) => JSON.stringify(value)?.slice(0, 480);

async function compareExact(id, wanted, shown, tools) {
  for (const [label, value] of Object.entries(wanted.stats ?? {}))
    assertValue(shown.stats[label], value, `${id} / ${label}`);
  if (wanted.table) {
    assert.equal(shown.table.length, wanted.table.length, `${id}: number of rows in ${brief(shown.table)}`);
    wanted.table.forEach((row, i) =>
      assert.ok(sameRow(shown.table[i], row), `${id}: expected row ${brief(row)}, got ${brief(shown.table[i])}`),
    );
  }
  if (wanted.rows) rowsInOrder(shown.table, wanted.rows, id);
  if (typeof wanted.text === 'function') await wanted.text(shown.text, tools);
  else if (wanted.text !== undefined) assertValue(shown.text, wanted.text, id);
  if (wanted.lines) {
    const all = (shown.text ?? '').split('\n').map((line) => line.trimEnd());
    let from = 0;
    for (const line of wanted.lines) {
      const at = all.indexOf(line, from);
      assert.ok(at >= 0, `${id}: missing line ${JSON.stringify(line)} in ${brief(shown.text)}`);
      from = at + 1;
    }
  }
  if (wanted.json !== undefined) assert.deepEqual(JSON.parse(shown.text), wanted.json);
  if (wanted.tree !== undefined) assert.equal(shown.tree, wanted.tree);
  if (wanted.note !== undefined) assertValue(shown.note, wanted.note, `${id} / note`);
  if (wanted.files) {
    assert.deepEqual(shown.files.map((file) => file.name).sort(), Object.keys(wanted.files).sort(), id + ' files');
    for (const { name, bytes } of shown.files) {
      const contents = wanted.files[name];
      if (typeof contents === 'function') await contents(bytes, tools);
      else if (Buffer.isBuffer(contents)) assert.ok(bytes.equals(contents), `${id}: ${name} has other bytes`);
      else assertValue(bytes.toString(), contents, `${id} / ${name}`);
    }
  }
  if (wanted.pictures) {
    assert.ok(shown.pictures.length, id + ' drew no picture');
    await wanted.pictures(shown.pictures[0], tools);
  }
  await wanted.check?.(shown, tools);
}

// Looks at exports of tools whose settings show only in the finished file.
async function checkSettings(id, name, bytes, save, { values, fixture }) {
  if (id === 'pdf-restrict') {
    const encryption = toolCommand('qpdf', ['--show-encryption', await save()]).toString();
    assert.match(encryption, /Supplied password is user password/);
    for (const restriction of ['extract for any purpose', 'print high resolution', 'modify anything'])
      assert.ok(encryption.includes(restriction + ': not allowed'));
  }
  if (['audio-trimmer', 'video-trim', 'mute-video', 'video-crop', 'stereo-to-mono'].includes(id)) {
    const { streams, format } = JSON.parse(
      toolCommand('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', await save()]),
    );
    if (id === 'stereo-to-mono') assert.equal(streams[0].channels, 1);
    if (id === 'mute-video') assert.ok(streams.every((stream) => stream.codec_type !== 'audio'));
    if (id === 'video-trim' || id === 'audio-trimmer') assert.ok(Math.abs(Number(format.duration) - 0.75) < 0.16);
    if (id === 'video-crop') assert.equal(streams[0].width, values.w);
  }
  if (id === 'remove-metadata' || id === 'exif-remover') {
    const extension = extname(name);
    assert.ok((await readFile(join(fixture, 'metadata' + extension))).includes('Synthetic private note'));
    assert.ok(!bytes.includes('Synthetic private note'));
    if (extension === '.jpg' || extension === '.webp')
      sameBytes(bytes, await readFile(join(fixture, 'chart' + extension)));
  }
}

// Tools whose file is another form of the shown text. All others show what they export.
const otherText = new Set([
  'alertmanager-rules-validator',
  'base64-file-converter',
  'cert-chain-sorter',
  'duckdb-explorer',
  'eml-viewer',
  'ics-generator',
  'og-schemas',
  'lockfile-analyzer',
  'markdown-to-html',
  'sql-playground',
  'sqlite-viewer',
  'pdf-validate',
  'torrent-viewer',
]);
// Tables that describe the exported CSV instead of repeating it.
const otherRows = new Set(['billable-report', 'html-table-extractor', 'outlier-detector', 'race-splits-generator']);
const textFile = /\.(txt|md|csv|tsv|jsonl?|jsonld|ndjson|ya?ml|html|css|sql|sh|ini|xml|svg|ics|conf|diff|patch|asc|pem|toml|service|snippet|example|env|editorconfig|srt|vtt|ass)$|^[^.]+$|^\.\w+$/i;

// What the page says about an export must be true of the export.
async function checkExports(id, shown, { values, fixture }) {
  if (shown.tree !== undefined && shown.tree !== 'Root ' && shown.text !== undefined)
    assert.equal(shown.tree, treeText(parseYAML(shown.text)), 'The tree differs from the text');
  const [file] = shown.files;
  if (!file) return;
  if (shown.headers && /\.[ct]sv$/.test(file.name) && !otherRows.has(id)) {
    const rows = Papa.parse(file.bytes.toString(), { skipEmptyLines: true }).data;
    assert.deepEqual(rows, [shown.headers, ...shown.table], `${file.name} differs from the shown table`);
  }
  if (shown.text !== undefined && shown.files.length === 1 && textFile.test(file.name) && !otherText.has(id))
    assert.ok(file.bytes.toString().trim() === shown.text.trim(), `${file.name} differs from the shown text`);
  const { Original: input, Result: result } = shown.stats;
  if (input !== undefined && result !== undefined && file.name.endsWith('.pdf')) {
    const source = await readFile(join(fixture, [values.files].flat()[0]));
    assert.deepEqual([input, result], [source, file.bytes].map(({ length }) => `${length.toLocaleString('en-US')} bytes`));
  }
  const { Dimensions: size, Bytes: length, 'Original bytes': before, 'Size change': change } = shown.stats;
  // image-histogram describes the photo, its file is the chart.
  if (id === 'image-histogram' || !size || !/\.(png|jpe?g|webp|gif|avif)$/i.test(file.name)) return;
  assert.equal(size, imageDimensions(file.bytes)[0].join(' × '), 'Dimensions');
  // stego-tool counts the bytes of the hidden message.
  if (length !== undefined && id !== 'stego-tool') assertValue(length, String(file.bytes.length), 'Bytes');
  if (before === undefined) return;
  const source = await readFile(join(fixture, [values.files].flat()[0]));
  assertValue(before, String(source.length), 'Original bytes');
  const percent = (file.bytes.length / source.length - 1) * 100;
  assert.ok(Math.abs(Number.parseFloat(change) - percent) <= 0.51, `Size change: ${change} instead of ${percent.toFixed(1)}%`);
}

// A tool must not show the words NaN and undefined, wherever they stand.
function checkLeftovers({ stats, headers, table, html, ...shown }) {
  const lines = (part) => String(shown[part] ?? '').split('\n').map((line) => [part, line]);
  const places = [
    ...Object.entries(stats ?? {}).flatMap(([label, value]) => [['a statistic', String(label)], [label, String(value)]]),
    ...[headers ?? [], ...(table ?? [])].flat().map((cell) => ['the table', cell]),
    ...['error', 'note', 'text', 'tree', 'content'].flatMap(lines),
    ['the page', html?.replace(/<[^>]*>/g, ' ') ?? ''],
  ];
  const [place, found] = places.find(([, value]) => leftover.test(value)) ?? [];
  assert.equal(place, undefined, `Shows "${leftover.exec(found)?.[0]}" in ${place}: ${found?.trim().slice(0, 200)}`);
}

// Throws when something differs. Returns true when the result was compared with an exact one.
export async function checkResult(id, shown, context) {
  const { wanted, expected = {}, output, fixture } = context;
  checkLeftovers(shown);
  if (wanted?.error) {
    assert.match(shown.error ?? '', wanted.error);
    return true;
  }
  if (shown.error) throw new Error(shown.error);
  assert.ok(shown.content.trim() || shown.canvas, 'Missing visible output');
  assert.notEqual(shown.content, 'No output.');
  assert.doesNotMatch(shown.content, /^(Working…|Loading.*…)$/);
  if (expected.contains)
    assert.ok(
      shown.content.includes(expected.contains),
      `Expected to see ${expected.contains} but got ${shown.content.slice(0, 240)}`,
    );
  if (expected.text !== undefined) assertValue(shown.text, expected.text, id);
  for (const [label, value] of Object.entries(expected.stats ?? {})) assert.equal(shown.stats[label], value);
  if (expected.file)
    assert.ok(
      shown.files.some((file) => expected.file.test(file.name)),
      'Expected export ' + expected.file,
    );
  for (const [i, { name, bytes }] of shown.files.entries()) {
    const extension = extname(name).toLowerCase();
    const save = async () => {
      const path = join(output, `${id}-${i}${extension || '.bin'}`);
      await writeFile(path, bytes);
      return path;
    };
    assert.ok(bytes.length > 0, name + ' is empty');
    if (integrity[extension]) assert.ok(await integrity[extension](bytes), 'Invalid ' + name);
    if (expected.pages && extension === '.pdf')
      assert.equal((await PDFDocument.load(bytes)).getPageCount(), expected.pages);
    if (expected.bytes && !i) sameBytes(bytes, expected.bytes);
    if (expected.pdfText)
      assert.match(toolCommand('pdftotext', [await save(), '-']).toString(), expected.pdfText);
    await checkSettings(id, name, bytes, save, context);
  }
  if (wanted) {
    const tools = {
      ...context,
      id,
      shown,
      sample: (name) => readFile(join(fixture, name)),
      samplePath: (name) => join(fixture, name),
      save: async (name, bytes) => {
        const path = join(output, `${id}-${name}`);
        await writeFile(path, bytes);
        return path;
      },
      run: (program, args, input) =>
        execFileSync(program, args, { ...fontsFor(program), input, timeout: 240000, maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] }),
    };
    await compareExact(id, wanted, shown, tools);
  }
  const summary = { ...shown, canvasSize: shown.pictures[0]?.size };
  const onScreen = await verifyScreen(id, summary, context);
  const exported =
    shown.files.length > 0 &&
    ((await verifyDownloads(id, shown.files, context)) ||
      (!byPixel.has(id) && (await verifyImages(id, shown.files, context.values, fixture))) ||
      (await verifyMedia(id, shown.files, context)));
  await checkExports(id, shown, context);
  return Boolean(
    wanted || onScreen || exported || expected.text || expected.stats || expected.bytes || expected.pdfText || expected.pages,
  );
}
