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

// How many milliseconds the clock of the phone is ahead of the one here. Each run on a device measures it.
export const deviceClock = { ahead: 0 };

// For results that depend on the clock. The page showed them some time ago: `since` is the start of this run in milliseconds,
// and midnight or a full hour may have passed. `check(time)` has to hold for the start or for now. A result that changes more
// often gives its `step` in milliseconds, and may then belong to any step in between.
export async function atRunTime({ since }, check, step = Infinity) {
  const now = Date.now();
  for (let time = since; time < now; time += step)
    try {
      return await check(new Date(time + deviceClock.ahead));
    } catch {
      // Perhaps later
    }
  return check(new Date(now + deviceClock.ahead));
}
// A time that a tool wrote down while it ran. `step` is what it counts in, in milliseconds.
export const madeInRun = (at, { since }, step = 1000, time = at - deviceClock.ahead) =>
  assert.ok(time > since - step && time <= Date.now(), `Made at ${new Date(time).toISOString()}, but the tool ran after ${new Date(since).toISOString()}`);
// What a calculation leaves when it had nothing to work with. A page must never show it, also not as an amount ($NaN, or
// CHFNaN for a currency without a sign) or with a unit (NaNh, NaNpx, NaNMbps). Number.isNaN, isNaN and Banana are words of
// their own.
export const leftover = /(?<![\w.])(?:[A-Z]{3,4})?(?:NaN|undefined)(?=[A-Za-z]{0,4}(?![\w$]))|\[object \w+\]/;
export const near = (actual, wanted, tolerance, label = 'value') =>
  assert.ok(Math.abs(Number(actual) - wanted) <= tolerance, `${label}: expected ${wanted} ± ${tolerance}, got ${actual}`);

// How the page writes a value as a tree.
export function treeText(value, label = 'Root') {
  if (value === null || typeof value !== 'object') return `${label} ${JSON.stringify(value)}`;
  const kind = Array.isArray(value) ? 'Array' : 'Object';
  const branches = Object.entries(value).map(([key, child]) => treeText(child, key));
  return `${label} ${kind} · ${branches.length}${branches.join('')}`;
}
// The words in a picture, one line in one colour. The browser draws the same words in the same font and size, once as
// they should be and, for each sign, with every other letter and digit in its place. The picture must resemble the right
// sign most. So neither the font nor the smoothing of letters on this computer matters, but one wrong letter does.
// `area` is the part of the picture to look at, as in "384x64+0+192". A line that would be wider than `room` is squeezed.
// Returns the box of the words in the picture: [left, top, right, bottom].
export async function sameWords(bytes, words, { page, run }, { area, colour = '#ffffff', fuzz = 45, font = 'bold 96px system-ui', room } = {}) {
  const cut = area ? ['-crop', area, '+repage'] : [];
  const letters = ['-alpha', 'remove', '-fuzz', `${fuzz}%`, '-fill', 'black', '+opaque', colour, '-fuzz', '0', '-fill', 'white', '+opaque', 'black'];
  const place = run('magick', ['-', ...cut, ...letters, '-format', '%@', 'info:-'], bytes).toString();
  const [width, height, left, top] = place.match(/\d+/g)?.map(Number) ?? [];
  assert.ok(width > 0 && height > 0, `The words "${words}" are missing`);
  // Letters of 48 dots are large enough to tell them apart.
  const scale = Math.min(1, 48 / height);
  const size = [width, height].map((length) => Math.round(length * scale));
  const shown = run('magick', ['-', ...cut, ...letters, '-crop', `${width}x${height}+${left}+${top}`, '+repage', '-resize', size.join('x') + '!', '-depth', '8', 'gray:-'], bytes);
  const problem = await page.evaluate(compareSigns, { words, font, room: room && room * scale, width: size[0], height: size[1], shown: shown.toString('base64') });
  assert.equal(problem, undefined, `The words are not "${words}": ${problem}`);
  return [left, top, left + width, top + height];
}
// Runs in the page. Says what is wrong, or nothing.
function compareSigns({ words, font, room, width, height, shown }) {
  const signs = [...words];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const margin = 12;
  let [wide, high] = [0, 0];
  // The words in white on black, from `left` and the line at `line`, or only some signs, each where it stands in them
  const draw = ({ size, squeeze, left, line }, some) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, wide, high);
    ctx.font = font.replace(/[\d.]+px/, size + 'px');
    ctx.fillStyle = '#ffffff';
    ctx.setTransform(squeeze, 0, 0, 1, left, line);
    if (!some) return ctx.fillText(words, 0, 0);
    for (const [sign, start] of some) ctx.fillText(sign, start, 0);
  };
  const startOf = (i) => ctx.measureText(signs.slice(0, i + 1).join('')).width - ctx.measureText(signs[i]).width;
  const read = (from, to) => {
    const { data } = ctx.getImageData(from, 0, to - from, high);
    return Float32Array.from({ length: data.length / 4 }, (_, i) => data[i * 4]);
  };
  const inkBox = () => {
    const ink = read(0, wide);
    let [left, top, right, bottom] = [wide, high, -1, -1];
    ink.forEach((value, i) => {
      if (value < 128) return;
      const [x, y] = [i % wide, Math.floor(i / wide)];
      [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
    });
    return { left, top, width: right - left + 1, height: bottom - top + 1 };
  };
  const smooth = (dots, columns) => {
    const once = (from, step, inside) => from.map((value, i) => (2 * value + (inside(i, -1) ? from[i - step] : 0) + (inside(i, 1) ? from[i + step] : 0)) / 4);
    const across = once(dots, 1, (i, by) => (i % columns) + by >= 0 && (i % columns) + by < columns);
    return once(across, columns, (i, by) => i + by * columns >= 0 && i + by * columns < dots.length);
  };
  // 1 for the same shape, 0 for shapes that have nothing in common
  const likeness = (a, b) => {
    const [meanA, meanB] = [a, b].map((dots) => dots.reduce((sum, value) => sum + value, 0) / dots.length);
    let [ab, aa, bb] = [0, 0, 0];
    for (let i = 0; i < a.length; i++) {
      const [x, y] = [a[i] - meanA, b[i] - meanB];
      ab += x * y;
      aa += x * x;
      bb += y * y;
    }
    return aa && bb ? ab / Math.sqrt(aa * bb) : Number(aa === bb);
  };

  ctx.font = font.replace(/[\d.]+px/, '200px');
  [wide, high] = [canvas.width, canvas.height] = [Math.ceil(ctx.measureText(words).width) + 200, 600];
  draw({ size: 200, squeeze: 1, left: 100, line: 300 });
  const large = inkBox();
  const size = (200 * height) / large.height;
  const squeeze = width / ((large.width * height) / large.height);
  const fits = room ? Math.min(1, (room * 200) / size / ctx.measureText(words).width) : 1;
  if (Math.abs(squeeze / fits - 1) > 0.12) return `${width} × ${height} is not the shape of this line`;

  [wide, high] = [canvas.width, canvas.height] = [width + 2 * margin, height + 2 * margin];
  const raw = Uint8Array.from(atob(shown), (sign) => sign.charCodeAt(0));
  const picture = smooth(Float32Array.from({ length: wide * high }, (_, i) => {
    const [x, y] = [(i % wide) - margin, Math.floor(i / wide) - margin];
    return x >= 0 && x < width && y >= 0 && y < height ? raw[y * width + x] : 0;
  }), wide);
  // The exact size and place, which the edges of the letters give to a dot only
  let best = { score: -1 };
  for (const factor of [0.97, 1, 1.03]) {
    const set = { size: size * factor, squeeze: squeeze / factor, left: margin, line: margin + height };
    draw(set);
    const box = inkBox();
    set.squeeze *= width / box.width;
    for (const dx of [-1, -0.5, 0, 0.5, 1])
      for (const dy of [-1, -0.5, 0, 0.5, 1]) {
        const at = { ...set, left: set.left + margin - box.left + dx, line: set.line + margin - box.top + dy };
        draw(at);
        const score = likeness(smooth(read(0, wide), wide), picture);
        if (score > best.score) best = { ...at, score };
      }
  }
  const others = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,-+'];
  draw(best);
  const places = signs.map((sign, i) => [sign, startOf(i), startOf(i) + ctx.measureText(sign).width]);
  const reach = best.size * 0.08;
  for (const [i, [sign, start, end]] of places.entries()) {
    const [from, to] = [start - reach, end + reach]
      .map((x) => Math.max(0, Math.min(wide, Math.round(best.left + x * best.squeeze))));
    const columns = to - from;
    // A letter may stand one dot further left or right.
    const seen = [-1, 0, 1].map((shift) =>
      Float32Array.from({ length: columns * high }, (_, k) => picture[Math.floor(k / columns) * wide + from + shift + (k % columns)] ?? 0));
    const score = (other) => {
      draw(best, [places[i - 1], [other, start], places[i + 1]].filter(Boolean));
      const dots = smooth(read(from, to), columns);
      return Math.max(...seen.map((part) => likeness(dots, part)));
    };
    const own = score(sign);
    const [likest, most] = others.map((other) => [other, score(other)]).reduce((a, b) => (b[1] > a[1] ? b : a));
    // Some fonts draw I and l alike, and those of Apple and Android as two bars whose heights differ by a dot or two.
    if (most > own + ('Il'.includes(sign) && 'Il'.includes(likest) ? 0.05 : 0.01)) return `sign ${i + 1} looks like "${likest}" and not like "${sign}" (${most.toFixed(3)} and ${own.toFixed(3)})`;
    if (own < (sign === ' ' ? 0.6 : 0.93)) return `sign ${i + 1} does not look like "${sign}" (${own.toFixed(3)})`;
  }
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
