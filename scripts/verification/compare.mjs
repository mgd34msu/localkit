// Readers that turn a tool's text into data, so that a check compares contents and not spacing.
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { pixelData } from './images.mjs';

export const yaml = (wanted) => (text) => assert.deepEqual(parse(text.toString()), wanted);
export const json = (wanted) => (text) => assert.deepEqual(JSON.parse(text.toString()), wanted);

// { section: { key: value } }. A key that occurs several times gives a list, lines without "=" become keys with true.
export function readIni(text) {
  const sections = {};
  let section = (sections[''] = {});
  for (const line of text.toString().split(/\r?\n/).map((line) => line.trim())) {
    if (!line || /^[#;]/.test(line)) continue;
    const name = line.match(/^\[(.+)\]$/)?.[1];
    if (name) section = sections[name] = {};
    else {
      const [, key, value = true] = line.match(/^([^=]*?)\s*(?:=\s*(.*))?$/);
      section[key] = key in section ? [section[key], value].flat() : value;
    }
  }
  if (!Object.keys(sections['']).length) delete sections[''];
  return sections;
}
export const ini = (wanted) => (text) => assert.deepEqual(readIni(text), wanted);

// Nested blocks as nginx and Caddy write them: [['server', [['listen', '443', 'ssl'], …]], …].
export function readBlocks(text) {
  const root = [];
  const open = [root];
  for (const line of text.toString().split('\n').map((line) => line.trim().replace(/;$/, ''))) {
    if (!line || line.startsWith('#')) continue;
    if (line === '}') open.pop();
    else if (line.endsWith('{')) {
      const block = [line.slice(0, -1).trim(), []];
      open.at(-1).push(block);
      open.push(block[1]);
    } else open.at(-1).push(line.replace(/\s+/g, ' '));
  }
  assert.equal(open.length, 1, 'Every block is closed');
  return root;
}
export const blocks = (wanted) => (text) => assert.deepEqual(readBlocks(text), wanted);

export const csvRows = (wanted) => (text) => assert.deepEqual(text.toString().trimEnd().split(/\r?\n/), wanted);
export const near = (actual, wanted, tolerance, label = 'value') =>
  assert.ok(Math.abs(Number(actual) - wanted) <= tolerance, `${label}: expected ${wanted} ± ${tolerance}, got ${actual}`);

// How the page writes a value as a tree.
export function treeText(value, label = 'Root') {
  if (value === null || typeof value !== 'object') return `${label} ${JSON.stringify(value)}`;
  const kind = Array.isArray(value) ? 'Array' : 'Object';
  const branches = Object.entries(value).map(([key, child]) => treeText(child, key));
  return `${label} ${kind} · ${branches.length}${branches.join('')}`;
}
// The words in a picture, one line in one colour. The browser draws the same words in the same kind of letters, then
// both are cut to the letters, brought to one height and compared. `area` is the part of the picture to look at, as in
// "384x64+0+192". Returns the box of the words in the picture: [left, top, right, bottom].
export async function sameWords(bytes, words, { page, run }, { area, colour = '#ffffff', fuzz = 45, font = 'bold 96px system-ui', allowed = 0.28 } = {}) {
  const drawn = await page.evaluate(
    ([words, font]) => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.font = font;
      canvas.width = Math.ceil(ctx.measureText(words).width) + 200;
      canvas.height = 300;
      Object.assign(ctx, { font, textBaseline: 'middle', fillStyle: '#000000' });
      ctx.fillRect(0, 0, canvas.width, 300);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(words, 100, 150);
      return canvas.toDataURL().split(',')[1];
    },
    [words, font],
  );
  const cut = area ? ['-crop', area, '+repage'] : [];
  const letters = ['-alpha', 'remove', '-fuzz', `${fuzz}%`, '-fill', 'black', '+opaque', colour, '-fuzz', '0', '-fill', 'white', '+opaque', 'black'];
  const place = run('magick', ['-', ...cut, ...letters, '-format', '%@', 'info:-'], bytes).toString();
  const [width, height, left, top] = place.match(/\d+/g).map(Number);
  const [wide, high] = run('magick', ['-', '-alpha', 'off', '-format', '%@', 'info:-'], Buffer.from(drawn, 'base64')).toString().match(/\d+/g).map(Number);
  near(width / height, wide / high, (wide / high) * 0.12, `Length of "${words}" for its height`);
  const grid = ['-trim', '+repage', '-resize', `${Math.max(8, Math.round((wide / high) * 24))}x24!`, '-depth', '8', 'gray:-'];
  const shown = run('magick', ['-', ...cut, ...letters, ...grid], bytes);
  const wanted = run('magick', ['-', '-alpha', 'off', '-colorspace', 'gray', '-threshold', '50%', ...grid], Buffer.from(drawn, 'base64'));
  // A wrong letter stands out in the part around it, not in the whole line.
  const columns = wanted.length / 24;
  for (let from = 0; from + 16 <= columns; from += 4) {
    let [off, all] = [0, 0];
    for (let y = 0; y < 24; y++)
      for (let x = from; x < from + 16; x++) {
        off += Math.abs(wanted[y * columns + x] - shown[y * columns + x]);
        all += Math.max(wanted[y * columns + x], shown[y * columns + x]);
      }
    const share = off / Math.max(all, 24 * 255);
    assert.ok(share < allowed, `The words are not "${words}": ${Math.round(share * 100)} % of a part of them differ`);
  }
  return [left, top, left + width, top + height];
}
// The default export of a JavaScript file. A file that was read once is read again under a new address only.
let reads = 0;
export const defaultExport = async (path) => (await import(`${path}?${reads++}`)).default;
// assert.deepEqual lists every byte that differs. For a file of 16 KB that takes half a minute and 7 GB of memory.
export function sameBytes(actual, wanted, label = 'The file') {
  const [a, b] = [actual, wanted].map((bytes) => Buffer.from(bytes ?? []));
  if (a.equals(b)) return;
  const at = a.findIndex((byte, i) => byte !== b[i]);
  assert.fail(`${label} is not the expected one: ${a.length} bytes instead of ${b.length}, other bytes from ${at < 0 ? a.length : at}`);
}
// Every word of a PDF lies on its paper, at least ten points away from the edge.
export function insidePaper(run, path) {
  for (const [, width, height, body] of run('pdftotext', ['-bbox', path, '-']).toString().matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g))
    for (const [, left, top, right, bottom, word] of body.matchAll(/xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="([-\d.]+)" yMax="([-\d.]+)">([^<]*)</g))
      assert.ok(left > 10 && top > 10 && right < width - 10 && bottom < height - 10, `${word} stands at the edge of the page`);
}
// The whole text of a paper of one page, line by line. Where the lines stand is the tool's own choice (`varies: ['place']`).
export async function paperLines(bytes, lines, { save, run }, name = 'paper.pdf') {
  const path = await save(name, bytes);
  const shown = run('pdftotext', ['-layout', path, '-']).toString().replace(/[ \t]+/g, ' ').split('\n').map((line) => line.trim()).filter(Boolean);
  if (/^\d+$/.test(shown.at(-1))) assert.equal(shown.pop(), '1', 'Page number');
  assert.deepEqual(shown, lines);
  insidePaper(run, path);
}
export async function sqlRows(script, query) {
  const db = new (await (await import('sql.js')).default()).Database();
  db.run(script);
  return db.exec(query)[0].values;
}
// The connected areas of one colour in a picture, largest first, with their size in pixels and their box.
export function areas({ size, bytes }, colour, tolerance = 24, smallest = 12) {
  const [width, height] = size;
  const wanted = colour.match(/[0-9a-f]{2}/gi).map((part) => Number.parseInt(part, 16));
  const pixels = pixelData(bytes);
  const inside = new Uint8Array(width * height);
  for (let i = 0; i < inside.length; i++)
    inside[i] = wanted.every((value, channel) => Math.abs(pixels[i * 4 + channel] - value) <= tolerance);
  const found = [];
  for (let start = 0; start < inside.length; start++) {
    if (!inside[start]) continue;
    const area = { pixels: 0, left: width, right: 0, top: height, bottom: 0 };
    const open = [start];
    inside[start] = 0;
    while (open.length) {
      const at = open.pop();
      const [x, y] = [at % width, Math.floor(at / width)];
      area.pixels++;
      area.left = Math.min(area.left, x);
      area.right = Math.max(area.right, x);
      area.top = Math.min(area.top, y);
      area.bottom = Math.max(area.bottom, y);
      for (const next of [x > 0 && at - 1, x < width - 1 && at + 1, at - width, at + width])
        if (next !== false && inside[next]) {
          inside[next] = 0;
          open.push(next);
        }
    }
    if (area.pixels >= smallest) found.push(area);
  }
  return found.sort((a, b) => b.pixels - a.pixels);
}
