import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { rowsInOrder } from '../verification/on-screen.mjs';
import { exact } from '../verification/check-result.mjs';
import { valueChanges } from '../verification/damage.mjs';
import { toolCommand } from '../verification/fixtures.mjs';
import { readEntries } from '../verification/images.mjs';

const run = (program, args, input) => execFileSync(program, args, { input, maxBuffer: 2 ** 26 });
async function zipOf(files) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  for (const [name, bytes] of files) await writer.add(name, new Uint8ArrayReader(bytes));
  return Buffer.from(await writer.close());
}

test('LK-272 the tiles of Split Image are compared by their names', async () => {
  const photo = run('magick', ['-size', '384x256', 'plasma:red-blue', '-seed', '3', '-depth', '8', 'png:-']);
  const tile = (row, column) => run('magick', ['-', '-crop', `128x128+${column * 128 - 128}+${row * 128 - 128}`, '+repage', 'png:-'], photo);
  const places = [1, 2].flatMap((row) => [1, 2, 3].map((column) => [row, column]));
  const check = async (files) => exact['image-split'].check({ files: [{ name: 'tiles.zip', bytes: await zipOf(files) }] }, { run, sample: async () => photo });
  const right = places.map(([row, column]) => [`tile-${row}-${column}.png`, tile(row, column)]);
  await check(right);
  await assert.rejects(check(places.map(([row, column]) => [`tile-${column}-${row}.png`, tile(row, column)])));
  await assert.rejects(check(right.map(([name], i) => [name, right[(i + 1) % 6][1]])), /tile-1-1\.png/);
});

test('LK-272 the self-test swaps files, turns rows and lines round and changes capital letters', async () => {
  const [a, b, note] = ['first', 'second', 'note'].map((text) => Buffer.from(text));
  const shown = {
    stats: {},
    table: [['b', '2'], ['a', '1']],
    text: 'One\nTwo',
    files: [{ name: 'all.zip', bytes: await zipOf([['1.txt', a], ['note.md', note], ['2.txt', b]]) }, { name: 'x.csv', bytes: a }, { name: 'y.csv', bytes: b }],
  };
  const changes = {};
  for await (const [part, name, change] of valueChanges(shown, 30)) changes[`${part}: ${name}`] = change[part];
  assert.deepEqual(changes['table: order of the rows'], [['a', '1'], ['b', '2']]);
  assert.equal(changes['text: order of the lines'], 'Two\nOne');
  assert.equal(changes['text: capital letters'], 'One\ntwo');
  const entries = await readEntries(changes['files: all.zip, two files inside swapped'][0].bytes);
  assert.deepEqual([...entries].map(([name, bytes]) => [name, bytes.toString()]), [['1.txt', 'second'], ['note.md', 'note'], ['2.txt', 'first']]);
  assert.deepEqual(changes['files: two files swapped'].map(({ name, bytes }) => [name, bytes.length]).slice(1), [['x.csv', 6], ['y.csv', 5]]);
  // Nothing to swap or to turn round
  for await (const [, name] of valueChanges({ stats: {}, table: [['a'], ['a']], text: '12', files: [{ name: 'x.csv', bytes: a }, { name: 'y.txt', bytes: a }] }, 30))
    assert.doesNotMatch(name, /order of the|swapped/);
});

test('LK-272 Poppler draws a page with the same letters whatever fonts the computer has', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'localkit-fonts-test-'));
  const before = process.env.FONTCONFIG_FILE;
  t.after(() => {
    if (before === undefined) delete process.env.FONTCONFIG_FILE;
    else process.env.FONTCONFIG_FILE = before;
    return rm(folder, { recursive: true, force: true });
  });
  const document = await PDFDocument.create();
  document.addPage([200, 60]).drawText('Wide words', { x: 10, y: 20, font: await document.embedFont(StandardFonts.Helvetica) });
  await writeFile(join(folder, 'page.pdf'), await document.save());
  const draw = () => toolCommand('pdftoppm', ['-r', '72', '-png', join(folder, 'page.pdf')]);
  const usual = draw();
  // A computer without a single font
  await writeFile(join(folder, 'none.conf'), `<fontconfig><cachedir>${folder}</cachedir></fontconfig>`);
  process.env.FONTCONFIG_FILE = join(folder, 'none.conf');
  assert.ok(draw().equals(usual));
  assert.ok(Number(run('magick', ['-', '-format', '%[fx:minima]', 'info:-'], usual)) < 0.3, 'The page is empty');
});

test('LK-272 listed rows count only in their order', () => {
  const table = [['200', 'OK'], ['301', 'Moved'], ['404', 'Not Found']];
  rowsInOrder(table, [['200', 'OK'], [/^404$/, 'Not Found']], 'http-status');
  assert.throws(() => rowsInOrder(table, [['404', 'Not Found'], ['200', 'OK']], 'http-status'), /another place for the row \["200","OK"\]/);
  assert.throws(() => rowsInOrder(table, [['500', 'Error']], 'http-status'), /missing row/);
});
