// Spoils a tool's result for the self-test: right names, sizes and formats, wrong contents. First everything at once,
// then one kind of output after another, then each value on its own, and last the contents of files in another place.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader, ZipWriter } from '@zip.js/zip.js';

const text = Buffer.from('BROKEN');
const isPicture = (name) => /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(name);
const run = (program, args, input) =>
  execFileSync(program, args, { input, timeout: 240000, maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
// Some files cannot be changed. A program that is missing or takes too long is another matter: it has to end the self-test.
const onlyRefused = (error) => {
  if (error.syscall) throw error;
};

function flatPicture(bytes, extension) {
  const sizes = run('magick', ['identify', '-quiet', '-format', '%w %h\n', '-'], bytes).toString().trim().split('\n');
  const frames = sizes.flatMap((line) => ['(', '-size', line.replace(' ', 'x'), 'xc:#ff69b4', ')']);
  return run('magick', [...(extension === 'gif' ? ['-delay', '10'] : []), ...frames, `${extension}:-`]);
}
async function blankPages(bytes) {
  const source = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const target = await PDFDocument.create();
  for (const page of source.getPages()) {
    const { width, height } = page.getSize();
    target.addPage([width, height]);
  }
  return Buffer.from(await target.save());
}
async function changedArchive(bytes, change) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  for (const entry of await reader.getEntries())
    if (!entry.directory) {
      const contents = Buffer.from(await entry.getData(new Uint8ArrayWriter()));
      await writer.add(entry.filename, new Uint8ArrayReader((await change(entry.filename, contents)) ?? contents));
    }
  await reader.close();
  return Buffer.from(await writer.close());
}
function silentWave(bytes) {
  const copy = Buffer.from(bytes);
  copy.fill(0, copy.indexOf('data') + 8);
  return copy;
}
// Without a pause in between, so that a run that is stopped leaves no folder.
function recording(bytes, extension, filters) {
  const folder = mkdtempSync(join(tmpdir(), 'localkit-damage-'));
  try {
    const [from, to] = ['from.', 'to.'].map((name) => join(folder, name + extension));
    writeFileSync(from, bytes);
    run('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-i', from, ...filters, ...(extension === 'webm' ? ['-c:v', 'libvpx', '-deadline', 'realtime'] : []), to]);
    return readFileSync(to);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export async function damagedFile(name, bytes) {
  const extension = extname(name).slice(1).toLowerCase();
  try {
    if (isPicture(name)) return flatPicture(bytes, extension);
    if (extension === 'pdf') return await blankPages(bytes);
    if (['zip', 'epub', 'docx', 'cbz', 'xlsx', 'odt'].includes(extension)) return await changedArchive(bytes, damagedFile);
    if (extension === 'wav') return silentWave(bytes);
    if (['mp4', 'webm', 'mp3', 'flac', 'm4a', 'ogg'].includes(extension)) return recording(bytes, extension, ['-vf', 'drawbox=color=0xff69b4:t=fill', '-af', 'volume=0']);
  } catch (error) {
    onlyRefused(error);
    // Whatever cannot be rebuilt gets plain text.
  }
  return text;
}

// Pictures upside down, pages moved by 20 points and with other attachments, sound at half its strength, one sign of a
// text in an archive changed. Nothing when the result looks the same.
async function movedPages(bytes) {
  const document = await PDFDocument.load(bytes, { updateMetadata: false });
  for (const page of document.getPages()) {
    page.translateContent(20, -20);
    // Form fields and notes have their own place.
    for (const entry of page.node.Annots()?.asArray() ?? []) {
      const note = document.context.lookup(entry);
      const box = note.lookup(PDFName.of('Rect'))?.asRectangle();
      if (box) note.set(PDFName.of('Rect'), document.context.obj([box.x + 20, box.y - 20, box.x + box.width + 20, box.y + box.height - 20]));
    }
  }
  for (const [ref, object] of document.context.enumerateIndirectObjects())
    if (object instanceof PDFRawStream && object.dict.get(PDFName.of('Type')) === PDFName.of('EmbeddedFile'))
      document.context.assign(ref, document.context.stream(new Uint8Array(object.contents.length), { Type: 'EmbeddedFile' }));
  return Buffer.from(await document.save());
}
export async function movedFile(name, bytes) {
  const moved = await inAnotherPlace(name, bytes);
  if (!moved || moved.equals(bytes)) return;
  // A blank picture looks the same upside down.
  const dots = (picture) => run('magick', ['-', '-depth', '8', 'rgba:-'], picture);
  return isPicture(name) && dots(moved).equals(dots(bytes)) ? undefined : moved;
}
async function inAnotherPlace(name, bytes) {
  const extension = extname(name).slice(1).toLowerCase();
  try {
    if (isPicture(name)) return run('magick', ['-', '-rotate', '180', `${extension}:-`], bytes);
    if (extension === 'pdf') return await movedPages(bytes);
    if (['zip', 'cbz'].includes(extension)) return await changedArchive(bytes, inAnotherPlace);
    if (extension === 'wav') return recording(bytes, extension, ['-af', 'volume=0.5']);
    if (['mp4', 'webm'].includes(extension)) return recording(bytes, extension, ['-vf', 'hflip', '-af', 'volume=0.5']);
    if (['mp3', 'flac', 'm4a', 'ogg'].includes(extension)) return recording(bytes, extension, ['-af', 'volume=0.5']);
    if (!bytes.includes(0)) return Buffer.from(changed(bytes.toString()) ?? bytes);
  } catch (error) {
    onlyRefused(error);
    // Encrypted pages, for example, cannot be changed.
  }
}

// The first two files of the same type with different contents, each with the contents of the other
function twoOfAKind(files) {
  for (const [i, [name, bytes]] of files.entries()) {
    const other = files.slice(i + 1).find(([second, contents]) => extname(second) === extname(name) && !contents.equals(bytes));
    if (other) return new Map([[name, other[1]], [other[0], bytes]]);
  }
}
async function swappedEntries(name, bytes) {
  if (!/\.(zip|cbz)$/i.test(name)) return;
  try {
    const files = [];
    await changedArchive(bytes, (name, contents) => void files.push([name, contents]));
    const pair = twoOfAKind(files);
    return pair && (await changedArchive(bytes, (name) => pair.get(name)));
  } catch (error) {
    onlyRefused(error);
    // An archive with a password, for example
  }
}

const values = (value) => (Array.isArray(value) ? value.map(values) : value === undefined ? undefined : 'BROKEN');
const parts = {
  stats: (shown) => ({ stats: Object.fromEntries(Object.keys(shown.stats).map((label) => [label, 'BROKEN'])) }),
  table: (shown) => ({ table: values(shown.table) }),
  text: () => ({ text: 'BROKEN' }),
  note: () => ({ note: 'BROKEN' }),
  error: () => ({ error: 'BROKEN' }),
  tree: () => ({ tree: 'BROKEN' }),
  html: () => ({ html: 'BROKEN' }),
  preview: () => ({ preview: 'BROKEN' }),
  swatches: (shown) => ({ swatches: values(shown.swatches) }),
  pictures: async (shown) => ({
    pictures: shown.pictures.map((picture) => ({ ...picture, bytes: flatPicture(picture.bytes, 'png') })),
  }),
  files: async (shown) => ({
    files: await Promise.all(shown.files.map(async (file) => ({ ...file, bytes: await damagedFile(file.name, file.bytes) }))),
  }),
};
// A note is mostly fixed advice, so it is spoilt together with the rest but not looked at alone.
export const shownParts = (shown) =>
  Object.keys(parts).filter((part) => {
    const value = shown[part];
    return value !== undefined && Object.keys(value).length > 0;
  });
export async function damage(shown, names) {
  const copy = { ...shown };
  for (const name of names) Object.assign(copy, await parts[name](shown));
  return copy;
}

// One digit or letter in the middle of a value becomes another one. Punctuation alone stays as it is.
const other = (sign) => (/\d/.test(sign) ? String((Number(sign) + 1) % 10) : /z/i.test(sign) ? 'a' : String.fromCharCode(sign.charCodeAt(0) + 1));
const changedAt = (text, at) => text.slice(0, at) + other(text[at]) + text.slice(at + 1);
function changed(value) {
  const text = String(value ?? '');
  const signs = [...text.matchAll(/\d/g), ...[...text.matchAll(/[a-z]/gi)].slice(0, /\d/.test(text) ? 0 : undefined)];
  return signs.length ? changedAt(text, signs[signs.length >> 1].index) : undefined;
}
// Up to `limit` items, spread evenly.
const some = (list, limit) => list.filter((_, i) => i % Math.max(1, Math.ceil(list.length / limit)) === 0);
// One letter in the middle as a capital instead of a small one, or the other way round.
function otherCase(text) {
  const letters = [...text.matchAll(/[a-z]/gi)];
  if (!letters.length) return;
  const { index, 0: letter } = letters[letters.length >> 1];
  return text.slice(0, index) + (letter === letter.toLowerCase() ? letter.toUpperCase() : letter.toLowerCase()) + text.slice(index + 1);
}
// The same items the other way round. Nothing when that makes no difference.
function turned(list) {
  const other = list.toReversed();
  return JSON.stringify(other) === JSON.stringify(list) ? undefined : other;
}
function linesChanged(text, limit) {
  const lines = text.split('\n');
  const inside = lines.map((line, i) => [i, changed(line)]).filter(([, line]) => line !== undefined);
  const cased = otherCase(text);
  const order = turned(text.trimEnd().split('\n'));
  return [
    ...some(inside, limit).map(([i, line]) => [`line ${i + 1}: ${lines[i].trim().slice(0, 60)}`, lines.with(i, line).join('\n')]),
    ...(text.trimEnd().includes('\n') ? [['last line', text.trimEnd().split('\n').slice(0, -1).join('\n')]] : []),
    ...(cased ? [['capital letters', cased]] : []),
    ...(order ? [['order of the lines', order.join('\n')]] : []),
  ];
}
export const anotherPlace = ', in another place';
const written = /\.(txt|md|csv|tsv|jsonl?|ndjson|ya?ml|html?|css|m?js|sql|sh|ini|xml|svg|ics|conf|diff|patch|asc|toml|service|srt|vtt|ass|rtf|vcf|m3u8|cube)$|^[^.]+$/i;

// Yields [kind, name, changed result] for each value that a check should notice when it is wrong.
export async function* valueChanges(shown, limit) {
  for (const [label, value] of Object.entries(shown.stats)) {
    const next = changed(value);
    if (next !== undefined) yield ['stats', label, { stats: { ...shown.stats, [label]: next } }];
  }
  const cells = shown.table.flatMap((row, r) => row.map((cell, c) => [r, c, changed(cell)])).filter(([, , cell]) => cell !== undefined);
  for (const [r, c, cell] of some(cells, limit))
    yield ['table', `row ${r + 1}, ${shown.headers?.[c] || 'column ' + (c + 1)}: ${shown.table[r][c].slice(0, 40)}`, { table: shown.table.with(r, shown.table[r].with(c, cell)) }];
  if (shown.table.length > 1) yield ['table', 'last row', { table: shown.table.slice(0, -1) }];
  const rows = turned(shown.table);
  if (rows) yield ['table', 'order of the rows', { table: rows }];
  for (const [name, text] of linesChanged(shown.text ?? '', limit)) yield ['text', name, { text }];
  for (const [i, { name, bytes }] of shown.files.entries()) {
    const files = (bytes) => ({ files: shown.files.with(i, { ...shown.files[i], bytes }) });
    if (written.test(name)) for (const [line, text] of linesChanged(bytes.toString(), 6)) yield ['files', `${name}, ${line}`, files(Buffer.from(text))];
    else if (i < limit) {
      const moved = await movedFile(name, bytes);
      if (moved) yield ['files', name + anotherPlace, files(moved)];
      const swapped = await swappedEntries(name, bytes);
      if (swapped) yield ['files', name + ', two files inside swapped', files(swapped)];
    }
  }
  if (shown.files.length < 2) return;
  yield ['files', 'last file', { files: shown.files.slice(0, -1) }];
  const pair = twoOfAKind(shown.files.map(({ name, bytes }) => [name, bytes]));
  if (pair) yield ['files', 'two files swapped', { files: shown.files.map((file) => ({ ...file, bytes: pair.get(file.name) ?? file.bytes })) }];
}
