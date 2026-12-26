// PDF tools. Poppler draws and reads the exported pages, qpdf reads their structure. Both are independent of LocalKit.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { areas, near } from '../compare.mjs';
import { imageDimensions, pixelData, pixelOf, readEntries, samePixels } from '../images.mjs';
import { onMac } from '../other-browsers.mjs';

const plain = 'document.pdf';
const other = 'second.pdf';
const only = (files) => files.find((file) => file.name.endsWith('.pdf')).bytes;

// Every page as { width, height, bytes } with RGB bytes
function drawPages(run, path, args = []) {
  const all = run('pdftoppm', ['-r', '48', ...args, path]);
  const pages = [];
  for (let at = 0; at < all.length; ) {
    const [head, width, height] = all.toString('latin1', at, at + 40).match(/^P6\s(\d+) (\d+)\s255\s/);
    const start = at + head.length;
    at = start + width * height * 3;
    pages.push({ width: +width, height: +height, bytes: all.subarray(start, at) });
  }
  return pages;
}
const readPages = (run, path, args = []) => run('pdftotext', ['-raw', ...args, path, '-']).toString().split('\f').slice(0, -1);

// The exported pages look like these pages of the samples, named as [file, page number from 1].
async function samePages(bytes, wanted, { run, save, samplePath }, args = []) {
  const shown = drawPages(run, await save('pages.pdf', bytes), args);
  assert.equal(shown.length, wanted.length, 'Pages');
  const sources = {};
  for (const [i, [file, number]] of wanted.entries()) {
    sources[file] ??= drawPages(run, samplePath(file));
    const source = sources[file][number - 1];
    assert.deepEqual([shown[i].width, shown[i].height], [source.width, source.height], `Size of page ${i + 1}`);
    samePixels(shown[i].bytes, source.bytes, 0.35, `Page ${i + 1} against page ${number} of ${file}`);
  }
}
const from = (file, ...numbers) => numbers.map((number) => [file, number]);
const all = from(plain, 1, 2, 3);
const pages = (wanted, more = {}) => ({
  stats: { Pages: String(wanted.length) },
  async check({ files }, tools) {
    await samePages(only(files), wanted, tools);
  },
  ...more,
});

// Pictures of pages with three dots for two points. A sheet is put together from pages of the samples: each stands
// `left` and `top` points from the corner at `scale` of its size.
const dots = 1.5;
const drawPage = (run, path, page, scale = 1, args = []) =>
  run('pdftoppm', ['-r', String(72 * dots * scale), ...args, '-f', String(page), '-l', String(page), '-singlefile', '-png', path]);
async function sheetOf([width, height], places, { run, save, samplePath }) {
  const parts = [];
  for (const [i, { file = plain, page, left = 0, top = 0, scale = 1 }] of places.entries())
    parts.push(await save(`part-${i}.png`, drawPage(run, samplePath(file), page, scale)), '-geometry', `+${Math.round(left * dots)}+${Math.round(top * dots)}`, '-compose', 'multiply', '-composite');
  return run('magick', ['-size', `${Math.round(width * dots)}x${Math.round(height * dots)}`, 'xc:white', ...parts, 'png:-']);
}
// Two pages agree when no square of eight dots differs much. A mean over the whole page would hide a missing line.
// macOS draws every letter bolder than its font says, with about a sixth more ink.
function sameSquares(run, shown, wanted, label, allowed = onMac ? 70 : 45) {
  const [size, other] = [shown, wanted].map((picture) => imageDimensions(picture)[0]);
  assert.deepEqual(size, other, `Size of ${label}`);
  const [columns, rows] = size.map((length) => Math.ceil(length / 8));
  const [a, b] = [shown, wanted].map((picture) => pixelData(run('magick', ['-', '-alpha', 'remove', '-scale', `${columns}x${rows}!`, 'png:-'], picture)));
  let whole;
  // Two programs may round the place of a letter to different dots, so the wanted square may lie one dot aside.
  const aside = (column, row, channel) =>
    [-1, 0, 1].flatMap((down) =>
      [-1, 0, 1].map((right) => {
        const [left, top] = [Math.round((column * size[0]) / columns), Math.round((row * size[1]) / rows)];
        let sum = 0;
        for (let i = 0; i < 64; i++) {
          const x = Math.min(size[0] - 1, Math.max(0, left + right + (i % 8)));
          const y = Math.min(size[1] - 1, Math.max(0, top + down + (i >> 3)));
          sum += whole[(y * size[0] + x) * 4 + channel];
        }
        return sum / 64;
      }),
    );
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) <= allowed) continue;
    const [column, row] = [(i >> 2) % columns, Math.floor((i >> 2) / columns)];
    whole ??= pixelData(run('magick', ['-', '-alpha', 'remove', 'png:-'], wanted));
    const [x, y] = [column, row].map((square) => Math.round((square * 8) / dots));
    assert.ok(aside(column, row, i % 4).some((value) => Math.abs(a[i] - value) <= allowed), `${label} differs at ${x}, ${y} points from the corner: ${a[i]} instead of ${b[i]}`);
  }
}
// Every page of the export against a sheet. `args` are for Poppler, `change` prepares the expected sheet.
const sheets = (size, places, { change = [], args = [], allowed, ...more } = {}) => ({
  stats: { Pages: String(places.length) },
  async check({ files }, tools) {
    const { run, save } = tools;
    const path = await save('sheets.pdf', only(files));
    assert.equal(readPages(run, path).length, places.length, 'Pages');
    for (const [i, place] of places.entries()) {
      const sheet = await sheetOf(size, place, tools);
      const wanted = change.length ? run('magick', ['-', ...change, 'png:-'], sheet) : sheet;
      sameSquares(run, drawPage(run, path, i + 1, 1, args), wanted, `Page ${i + 1}`, allowed);
    }
  },
  ...more,
});
const paper = [612, 792];
const own = [360, 270];
const each = (place) => [1, 2, 3].map((page) => [{ page, ...place }]);

// Where a line stands on a page, from Poppler: [left, top, right, bottom] in points
function boxOf(run, path, page, line) {
  const shown = run('pdftotext', ['-f', String(page), '-l', String(page), '-bbox', path, '-']).toString();
  const words = [...shown.matchAll(/<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([^<]*)</g)];
  const parts = line.split(' ');
  const at = words.findIndex((_, from) => parts.every((part, n) => words[from + n]?.[5] === part));
  assert.ok(at >= 0, `${line} does not stand in one place on page ${page}`);
  return [0, 1, 2, 3].map((side) => Math[side < 2 ? 'min' : 'max'](...parts.map((_, n) => Number(words[at + n][side + 1]))));
}
function darkest(run, path, page, args) {
  const pixels = pixelData(drawPage(run, path, page, 2, args));
  let least = 255;
  for (let i = 0; i < pixels.length; i += 4) least = Math.min(least, pixels[i]);
  return least;
}
// The text of each page is that of the sample with these lines more. The second page of the sample is empty, so there
// only the new lines are seen: each in its box [left, top, right, bottom] in points, the darkest dot in `ink`.
const stamped = (lines, boxes, ink = 0x20, more = {}) => ({
  stats: { Pages: '3' },
  async check({ files }, { run, save, samplePath }) {
    const path = await save('stamped.pdf', only(files));
    // Poppler joins words on one height to one line.
    const sorted = (text) => text.split(/\s+/).filter(Boolean).sort();
    const source = readPages(run, samplePath(plain));
    assert.deepEqual(readPages(run, path).map(sorted), source.map((text, i) => sorted(text + '\n' + lines[i].join('\n'))));
    for (const [i, wanted] of lines.entries())
      for (const [k, line] of wanted.entries())
        boxOf(run, path, i + 1, line).forEach((value, side) =>
          near(value, boxes[k][side], 2.5, `${['Left', 'Upper', 'Right', 'Lower'][side]} edge of ${line} on page ${i + 1}`),
        );
    near(darkest(run, path, 2), ink, 3, 'Strength of the letters');
  },
  ...more,
});
// The same line on each page. Everything else stays as it was.
const placed = (line, box) => ({
  stats: { Pages: '3' },
  async check(shown, tools) {
    await stamped(three(line), [box]).check(shown, tools);
    await unchangedOutside(box).check(shown, tools);
  },
});
// The box of a line in Noto Sans, which reaches from 1.069 of its size above the line to 0.293 below
const notoAt = (left, line, width, size) => [left, line - 1.069 * size, left + width, line + 0.293 * size];
const three = (...lines) => [lines, lines, lines];
const drawing = (extension, tolerance, density = 90) => ({
  stats: { Pages: '3' },
  async check({ files }, { run, samplePath }) {
    assert.deepEqual(files.map((file) => file.name), [1, 2, 3].map((number) => `document-page-${number}.${extension}`));
    for (const [i, file] of files.entries()) await sameDrawing(file.bytes, i + 1, tolerance, run, samplePath(plain), density);
  },
});
function sameDrawing(bytes, page, tolerance, run, path, density = 90) {
  const wanted = run('pdftoppm', ['-r', String(density), '-f', String(page), '-l', String(page), '-singlefile', '-png', path]);
  const [[width, height]] = imageDimensions(bytes);
  assert.deepEqual([width, height], imageDimensions(wanted)[0], `Size of page ${page}`);
  // Letters have other edges in another program, so compare after a light blur.
  const soft = (picture) => run('magick', ['-', '-alpha', 'remove', '-blur', '0x2', 'png:-'], picture);
  samePixels(soft(bytes), soft(wanted), tolerance, `Page ${page}`);
  sameSquares(run, soft(bytes), soft(wanted), `Page ${page}`, 60);
}
// The file says the same as the page. Only empty lines differ.
const validation = ({ text, files }) => assert.deepEqual(...[files[0].bytes.toString(), text].map((message) => message.split('\n').filter(Boolean)));
const canvasPage = {
  stats: { Page: '1', Pages: '3' },
  check: ({ pictures }, { run, samplePath }) => sameDrawing(pictures[0].bytes, 1, 2.5, run, samplePath(plain)),
};
const encrypted = (file, owner) => ({
  async check({ files }, tools) {
    const bytes = only(files);
    assert.throws(() => drawPages(tools.run, tools.samplePath('protected.pdf')));
    await samePages(bytes, all, tools, owner ? ['-opw', 'owner-fixture-pass'] : ['-upw', 'new-fixture-pass']);
    const text = readPages(tools.run, await tools.save('open.pdf', bytes), owner ? [] : ['-upw', 'new-fixture-pass']);
    assert.match(text[0], /My test record/);
  },
});
const packing = new Set(['/ObjStm', '/XRef']);
const objectsOf = (run, path) => JSON.parse(run('qpdf', ['--json=2', path])).qpdf[1];
const streamsOf = (run, path) => Object.entries(objectsOf(run, path)).flatMap(([key, { stream }]) => (stream ? [{ key, dict: stream.dict }] : []));
const withBytes = { check: async ({ stats }, { sample }) => assert.equal(stats.Bytes, String((await sample(plain)).length)) };
const sizes = (list) => (table) => list.map(([width, height], i) => [String(i + 1), String(width), String(height), '0']);
const inspected = {
  stats: { Pages: '3', Version: '1.7' },
  table: sizes([[360, 270], [360, 270], [360, 270]])(),
  async check({ stats }, { sample }) {
    assert.equal(stats.Bytes, String((await sample(plain)).length));
  },
};
const titled = {
  ...inspected,
  stats: { ...inspected.stats, Title: 'LocalKit PDF fixture', Author: 'Test fixture' },
  async check({ stats }, { run, sample, samplePath }) {
    assert.equal(stats.Bytes, String((await sample(plain)).length));
    assert.equal(stats.Producer, run('pdfinfo', [samplePath(plain)]).toString().match(/^Producer: +(.*)$/m)[1]);
  },
};
const parts = (stat, names, wanted) => ({
  stats: { [stat]: String(wanted.length) },
  async check({ files }, tools) {
    const entries = [...(await readEntries(files[0].bytes)).entries()];
    if (names) assert.deepEqual(entries.map(([name]) => name), names);
    assert.equal(entries.length, wanted.length);
    for (const [i, [, bytes]] of entries.entries()) await samePages(bytes, wanted[i], tools);
  },
});
// Everything outside the marked area stays as it was.
const unchangedOutside = ([left, top, right, bottom], input = {}) => ({
  input,
  stats: { Pages: '3' },
  async check({ files }, { run, save, samplePath }) {
    const shown = drawPages(run, await save('marked.pdf', only(files)));
    const source = drawPages(run, samplePath(plain));
    for (const [i, page] of shown.entries()) {
      let inside = 0;
      for (let at = 0; at < page.bytes.length; at += 3) {
        const [x, y] = [((at / 3) % page.width) * 1.5, Math.floor(at / 3 / page.width) * 1.5];
        const change = Math.max(...[0, 1, 2].map((channel) => Math.abs(page.bytes[at + channel] - source[i].bytes[at + channel])));
        if (x >= left - 2 && x <= right + 2 && y >= top - 2 && y <= bottom + 2) inside = Math.max(inside, change);
        else assert.ok(change < 40, `Page ${i + 1} differs at ${x}, ${y}`);
      }
      assert.ok(inside > 60, `Nothing is drawn on page ${i + 1}`);
    }
  },
});

export const exact = {
  'pdf-merge': pages([...all, ...from(other, 1, 2, 3)]),
  'pdf-interleave': pages([1, 2, 3].flatMap((number) => [[plain, number], [other, number]])),
  'pdf-insert-pages': pages([...from(plain, 1), ...from(other, 1, 2, 3), ...from(plain, 2, 3)], { input: { position: 2 } }),
  'pdf-extract': pages(from(plain, 3, 1)),
  'pdf-delete-pages': pages(from(plain, 1, 3)),
  'pdf-reorder': pages(from(plain, 3, 1, 2)),
  'pdf-organizer': pages(from(plain, 3, 1)),
  'pdf-reverse': pages(from(plain, 3, 2, 1)),
  'pdf-duplicate': pages(from(plain, 1, 1, 2, 2, 3, 3)),
  'pdf-extract-odd-even': [pages(from(plain, 1, 3)), pages(from(plain, 2), { input: { parity: 'Even' } })],
  // The second page is empty.
  'pdf-delete-blank': pages(from(plain, 1, 3), { stats: { Pages: '2', 'Removed pages': '1' } }),
  'pdf-split': parts('Parts', undefined, all.map((page) => [page])),
  'pdf-remove-metadata': {
    ...pages(all),
    async check({ files }, tools) {
      await samePages(only(files), all, tools);
      const info = tools.run('pdfinfo', [await tools.save('info.pdf', only(files))]).toString();
      assert.doesNotMatch(info, /LocalKit PDF fixture|Test fixture/);
    },
  },
  'pdf-metadata-editor': {
    input: { title: 'New title', author: 'New author', subject: 'New subject', keywords: 'one, two' },
    stats: { Pages: '3', Title: 'New title', Author: 'New author', Subject: 'New subject', Keywords: 'one, two', Mode: 'Set provided values' },
    async check({ files }, tools) {
      await samePages(only(files), all, tools);
      const doc = await PDFDocument.load(only(files), { updateMetadata: false });
      assert.deepEqual([doc.getTitle(), doc.getAuthor(), doc.getSubject(), doc.getKeywords()], ['New title', 'New author', 'New subject', 'one, two']);
    },
  },
  'pdf-outline-editor': {
    ...pages(all),
    stats: { Pages: '3', Bookmarks: '3' },
    async check({ files }, tools) {
      await samePages(only(files), all, tools);
      const outline = JSON.parse(tools.run('qpdf', ['--json=2', '--json-key=outlines', await tools.save('outline.pdf', only(files))]));
      assert.deepEqual(outline.outlines.map((entry) => [entry.title, entry.destpageposfrom1]), [['Introduction', 1], ['Getting started', 2], ['Appendix', 3]]);
    },
  },
  'pdf-compress': {
    async check({ stats, files }, tools) {
      await samePages(only(files), all, tools);
      const [before, after] = [stats.Original, stats.Result].map((text) => Number(text.replaceAll(/\D/g, '')));
      assert.deepEqual([before, after], [(await tools.sample(plain)).length, only(files).length]);
    },
  },
  'pdf-linearize': {
    async check({ stats, files }, tools) {
      await samePages(only(files), all, tools);
      assert.deepEqual([stats['Input bytes'], stats['Output bytes']], [(await tools.sample(plain)).length, only(files).length].map(String));
      // The first object must name the length of the file and the number of pages.
      const head = only(files).toString('latin1', 0, 1024);
      assert.match(head, /\/Linearized 1/);
      assert.equal(Number(head.match(/\/L (\d+)/)[1]), only(files).length);
      assert.equal(Number(head.match(/\/N (\d+)/)[1]), 3);
    },
  },
  'pdf-unlock': {
    check: ({ files }, tools) => samePages(only(files), all, tools),
  },
  'pdf-protect': encrypted(plain),
  'pdf-change-password': encrypted('protected.pdf'),
  'pdf-restrict': encrypted(plain, true),
  // The pages are 360 × 270. Numbers end 36 from the right edge, 21 above the lower one.
  'pdf-page-numbers': stamped([['101'], ['102'], ['103']], [notoAt(324 - 18.9, 249, 18.9, 11)]),
  'pdf-bates': stamped([['DOC-000001'], ['DOC-000002'], ['DOC-000003']], [notoAt(324 - 64.9, 249, 64.9, 11)]),
  // 36 from the left edge, 36 below the upper and 24 above the lower one
  'pdf-header-footer': stamped(three('Header fixture', 'Footer fixture'), [notoAt(36, 36, 74.9, 11), notoAt(36, 246, 70.6, 11)]),
  // 16 points, 36 from both edges
  'pdf-add-date': stamped(three('2024-06-23'), [notoAt(36, 52, 83.5, 16)]),
  // 16 point letters at 36, 36 from the upper left corner. The signature is in Times Italic, whose letters are 5.805 times
  // the size long in Adobe's table of widths, and reach from 0.683 above the line to 0.217 below.
  'pdf-sign': placed('Fixture Signer', [36, 52 - 0.683 * 16, 36 + 92.9, 52 + 0.217 * 16]),
  'pdf-annotate': placed('Visible annotation', notoAt(36, 52, 135.3, 16)),
  'pdf-editor': placed('Edited label', notoAt(36, 52, 87.8, 16)),
  'pdf-watermark': {
    input: { files: 'letter.pdf' },
    stats: { Pages: '1' },
    async check({ files }, { run, save }) {
      const path = await save('watermark.pdf', only(files));
      // Poppler gives each letter of a word that rises on its own.
      const places = [...'DRAFT'].map((letter) => boxOf(run, path, 1, letter));
      const [first, last] = [places[0], places.at(-1)];
      near((first[0] + last[2]) / 2, 306, 12, 'Middle of the watermark from the left edge');
      near((last[1] + first[3]) / 2, 396, 12, 'Middle of the watermark from the upper edge');
      // D, R, A and F in Noto Sans are 0.73, 0.622, 0.639 and 0.519 of the size wide. The word rises by 32 degrees.
      let along = 0;
      places.forEach(([left, top], i) => {
        const angle = (32 / 180) * Math.PI;
        near(left - first[0], along * Math.cos(angle), 0.5, `Letter ${i + 1} of the watermark, to the right`);
        near(first[1] - top, along * Math.sin(angle), 0.5, `Letter ${i + 1} of the watermark, upwards`);
        along += 48 * [0.73, 0.622, 0.639, 0.519, 0][i];
      });
      // A quarter of #202328 on white
      near(darkest(run, path, 1, ['-y', '700', '-H', '1000', '-x', '0', '-W', '1700']), 255 - (255 - 0x20) / 4, 3, 'Strength of the watermark');
      assert.match(readPages(run, path)[0], /Letter page/);
    },
  },
  'pdf-flatten': {
    ...pages(all),
    async check({ files }, tools) {
      await samePages(only(files), all, tools);
      assert.equal((await PDFDocument.load(only(files))).getForm().getFields().length, 0);
    },
  },
  'pdf-security-sanitizer': pages(all),
  'pdf-studio': pages(from(plain, 1, 2, 3)),
  'pdf-rotate': {
    stats: { Pages: '3' },
    async check({ files }, { run, save, samplePath }) {
      const shown = drawPages(run, await save('turned.pdf', only(files)));
      drawPages(run, samplePath(plain)).forEach(({ width, height, bytes }, i) => {
        assert.deepEqual([shown[i].width, shown[i].height], [height, width]);
        // Clockwise: the lower left corner comes to the upper left one.
        const turned = Buffer.alloc(bytes.length);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) bytes.copy(turned, (x * height + height - 1 - y) * 3, (y * width + x) * 3, (y * width + x) * 3 + 3);
        samePixels(shown[i].bytes, turned, 4, `Page ${i + 1}`);
      });
    },
  },
  'pdf-to-png': drawing('png', 2.5),
  'pdf-to-jpg': drawing('jpg', 2.5),
  'pdf-to-webp': drawing('webp', 2.5),
  'pdf-to-images': drawing('png', 2.5),
  'pdf-screenshot': {
    input: { page: 3 },
    stats: { Pages: '1' },
    check: ({ files }, { run, samplePath }) => sameDrawing(files[0].bytes, 3, 2.5, run, samplePath(plain)),
  },
  'pdf-viewer': canvasPage,
  'pdf-presentation': canvasPage,
  'pdf-images': {
    stats: { Images: '1' },
    async check({ files }, { sample }) {
      assert.deepEqual(files.map((file) => file.name), ['page-1-image-1.png']);
      samePixels(files[0].bytes, await sample('chart.png'), 1);
    },
  },
  'pdf-inspector': titled,
  // qpdf counts the objects, and the two streams that only pack others are no objects of their own.
  'pdf-structure': {
    ...titled,
    async check(shown, tools) {
      await titled.check(shown, tools);
      const [{ stats }, { run, samplePath }] = [shown, tools];
      const packed = streamsOf(run, samplePath(plain)).filter(({ dict }) => packing.has(dict['/Type'])).length;
      assert.equal(stats.Objects, String(Object.keys(objectsOf(run, samplePath(plain))).filter((key) => key.startsWith('obj:')).length - packed));
    },
  },
  'pdf-size-analyzer': {
    stats: { Pages: '3' },
    async check({ stats }, { run, samplePath, sample }) {
      const objects = objectsOf(run, samplePath(plain));
      const pages = Object.values(objects).filter(({ value }) => value?.['/Type'] === '/Page');
      const contents = new Set(pages.flatMap(({ value }) => value['/Contents'] ?? []).map((ref) => 'obj:' + ref));
      const sum = (list) => String(list.reduce((all, { dict }) => all + dict['/Length'], 0));
      const streams = streamsOf(run, samplePath(plain)).filter(({ dict }) => !packing.has(dict['/Type']));
      const picture = ({ dict }) => dict['/Subtype'] === '/Image';
      assert.deepEqual(stats, {
        Pages: '3',
        Bytes: String((await sample(plain)).length),
        'Image bytes': sum(streams.filter(picture)),
        // Helvetica is one of the fonts that every reader has, so none is stored.
        'Font bytes': '0',
        'Page content bytes': sum(streams.filter(({ key }) => contents.has(key))),
        'Other stream bytes': sum(streams.filter((stream) => !picture(stream) && !contents.has(stream.key))),
      });
    },
  },
  'pdf-page-dimensions': withBytes,
  'pdf-fonts': withBytes,
  'pdf-color-space': { ...withBytes, stats: { Pages: '3', Resources: '2' }, table: [['/DeviceRGB', '1'], ['Annotation /Widget', '1']] },
  'pdf-compare': {
    // The second document has a rectangle of 45 × 31 points more on the page of 360 × 270 points.
    table: [['1', `${((45 * 31 * 100) / (360 * 270)).toFixed(2)}%`], ['2', 'No difference'], ['3', 'No difference']],
    check({ pictures: [picture] }) {
      assert.deepEqual(picture.size, [360, 270]);
      const [mark, ...more] = areas(picture, '#a62a54', 4, 1);
      assert.deepEqual([mark, more], [{ pixels: 45 * 31, left: 245, right: 289, top: 227, bottom: 257 }, []]);
    },
  },
  'pdf-version': { ...inspected, stats: { ...inspected.stats, Encrypted: 'No' } },
  'pdf-page-counter': {
    input: { files: [plain, 'words.pdf'] },
    stats: { 'Total pages': '4' },
    table: [[plain, '3'], ['words.pdf', '1']],
  },
  'pdf-attachments': { stats: { Attachments: '1' }, files: { 'note.txt': 'attachment fixture' } },
  'pdf-to-text': {
    input: { files: other },
    stats: { Pages: '3', Words: '12' },
    text: (text) => assert.deepEqual(text.split(/\n+/).filter(Boolean), ['Second file, sheet one', 'Second file, sheet two', 'Second file, sheet three']),
    files: { 'second.txt': /^Second file, sheet one\s+Second file, sheet two\s+Second file, sheet three\s*$/ },
  },
  'pdf-to-html': {
    stats: { Pages: '3', Words: '6' },
    text: /<h2>Page 1<\/h2>\s*(<p>|<pre>)?\s*My test record[\s\S]*<h2>Page 2<\/h2>[\s\S]*<h2>Page 3<\/h2>\s*(<p>|<pre>)?\s*Last visible page/,
  },
  'pdf-text-diff': {
    stats: { 'First words': '6', 'Second words': '12' },
    // The words that are gone, then the new ones
    text: /^My test record\s+Last visible page\s*Second file, sheet one\s+Second file, sheet two\s+Second file, sheet three\s*$/,
    files: { 'first.txt': /^My test record\s+Last visible page\s*$/, 'second.txt': /^Second file, sheet one\s+Second file, sheet two\s+Second file, sheet three\s*$/ },
  },
  'pdf-form-filler': {
    input: { files: 'sample-form.pdf', valuesToFill: 'Name=Grace\nCity=Denver\nSubscribe=true' },
    stats: { Pages: '1' },
    table: [['Name', 'Text', 'Filled'], ['Subscribe', 'Checkbox', 'Checked'], ['City', 'Dropdown', 'Selected']],
    async check({ files }, { run, save, samplePath }) {
      const path = await save('filled.pdf', only(files));
      // The boxes of the fields on letter paper, from the upper left corner: 150 or 200 wide, 20 high
      for (const [word, left, top, right, bottom] of [['Grace', 50, 72, 250, 92], ['Denver', 50, 152, 200, 172]]) {
        const box = boxOf(run, path, 1, word);
        assert.ok(box[0] >= left && box[1] >= top - 2 && box[2] <= right && box[3] <= bottom + 2, `${word} stands in its field: ${box}`);
      }
      // The tick is dark inside the box of 20 points at 50, 112, which is empty in the sample.
      const [ticked, empty] = [path, samplePath('sample-form.pdf')].map((file) => {
        const inside = run('magick', ['-', '-crop', '12x12+54+116', '+repage', '-colorspace', 'gray', '-depth', '8', 'gray:-'], run('pdftoppm', ['-r', '72', '-singlefile', '-png', file]));
        return inside.filter((value) => value < 128).length;
      });
      assert.ok(ticked > 15 && empty === 0, `The tick: ${ticked} dark dots, ${empty} before`);
      const form = (await PDFDocument.load(only(files))).getForm();
      assert.equal(form.getTextField('Name').getText(), 'Grace');
      assert.deepEqual(form.getDropdown('City').getSelected(), ['Denver']);
      assert.ok(form.getCheckBox('Subscribe').isChecked(), 'The checkbox is not ticked');
    },
  },
  'pdf-form-inspector': {
    stats: { Fields: '3' },
    table: [['Name', 'Text', 'Ada', ''], ['Subscribe', 'Checkbox', 'Unchecked', ''], ['City', 'Dropdown', 'Chicago', 'Chicago, Denver']],
    check({ text }) {
      const fields = JSON.parse(text);
      assert.deepEqual(fields.map((field) => [field.name, field.type]), [['Name', 'Text'], ['Subscribe', 'Checkbox'], ['City', 'Dropdown']]);
    },
  },
  'pdf-stamp-overlay': {
    ...sheets(own, [1, 2, 3].map((page) => [{ page }, { file: other, page: 1 }])),
    input: { stamp: other },
  },
  // Letter paper with a margin of 36 points. The 360 × 270 pages become 540 × 405 and stand in the middle.
  'pdf-resize': sheets(paper, each({ left: 36, top: 193.5, scale: 1.5 })),
  'pdf-margins': sheets(paper, each({ left: 36, top: 193.5, scale: 1.5 })),
  // Half of 540 × 720 in both directions leaves 270 × 360 for a page of 270 × 202.5.
  'pdf-n-up': {
    ...sheets(paper, [[[1, 36, 114.75], [2, 306, 114.75], [3, 36, 474.75]].map(([page, left, top]) => ({ file: other, page, left, top, scale: 0.75 }))]),
    input: { files: other },
  },
  // Three pages make one folded sheet: outside an empty page and page 1, inside pages 2 and 3.
  'pdf-booklet': {
    ...sheets([792, 612], [[[1, 396]], [[2, 36], [3, 396]]].map((sheet) => sheet.map(([page, left]) => ({ file: other, page, left, top: 171 })))),
    input: { files: other },
  },
  'pdf-scale-pages': {
    ...sheets(own, each({ left: 90, top: 67.5, scale: 0.5 })),
    stats: { Pages: '3', Scaled: '3', 'Scale (%)': '50' },
  },
  // The picture on the first page covers this area in part.
  'pdf-crop': {
    ...sheets(own, each({}), { change: ['-crop', '180x120+210+120', '+repage'], args: ['-cropbox'] }),
    input: { x: 140, y: 80, width: 120, height: 80 },
  },
  'pdf-redact': {
    ...sheets(own, each({})),
    async check({ files }, tools) {
      const path = await tools.save('redacted.pdf', only(files));
      for (const page of [1, 2, 3]) {
        const source = drawPage(tools.run, tools.samplePath(plain), page);
        // 170 × 40 points at 35, 24
        const wanted = page === 1 ? tools.run('magick', ['-', '-fill', 'black', '-draw', 'rectangle 52.5,36 307,95.5', 'png:-'], source) : source;
        sameSquares(tools.run, drawPage(tools.run, path, page), wanted, `Page ${page}`);
      }
    },
  },
  // The sheet is 11 mm wider on each side. Marks of 8 mm lead to the corners of the page and end 3 mm before them.
  'crop-marks': {
    stats: { Pages: '3' },
    async check({ files }, tools) {
      const { run, save, samplePath } = tools;
      const path = await save('marks.pdf', only(files));
      const mm = 72 / 25.4;
      for (const page of [1, 2, 3]) {
        const boxes = run('pdfinfo', ['-box', '-f', String(page), '-l', String(page), path]).toString();
        const [media, trim] = ['MediaBox', 'TrimBox'].map((name) => boxes.match(new RegExp(`${name}:\\s+(.*)`))[1].split(/\s+/).map(Number));
        const wanted = [trim[0] - 11 * mm, trim[1] - 11 * mm, trim[0] + own[0] + 11 * mm, trim[1] + own[1] + 11 * mm];
        media.forEach((value, i) => near(value, wanted[i], 0.02, `Size of sheet ${page}`));
        assert.deepEqual([trim[2] - trim[0], trim[3] - trim[1]], own, `Trim box of page ${page}`);
        // At 288 dots for an inch
        const scale = 4 * mm;
        const picture = drawPage(run, path, page, 8 / 3);
        const [[width, height]] = imageDimensions(picture);
        const pixels = pixelData(picture);
        const dark = (x, y) => pixelOf(pixels, width, x, y)[0] < 128;
        const [low, right, bottom] = [11 * scale, 11 * scale + 4 * own[0], 11 * scale + 4 * own[1]];
        // A mark is a line of 8 mm that starts at the edge of the sheet and stands at the edge of the page.
        const count = (from, to, test) => Array.from({ length: Math.round(to) - Math.round(from) }, (_, i) => test(Math.round(from) + i)).filter(Boolean).length;
        for (const [length, far, across] of [[width, right, [low, bottom]], [height, bottom, [low, right]]])
          for (const at of across) {
            const seen = (i) => [-1, 0, 1].some((step) => (length === width ? dark(i, Math.round(at) + step) : dark(Math.round(at) + step, i)));
            for (const [from, to, gap] of [[0, 8 * scale, [8 * scale, low]], [far + 3 * scale, length, [far, far + 3 * scale]]]) {
              near(count(from, to, seen), 8 * scale, 4, `Mark on sheet ${page}`);
              near(count(gap[0] + 3, gap[1] - 3, seen), 0, 0, `Gap before the page on sheet ${page}`);
            }
          }
        let outside = 0;
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if ((x < low - 3 || x > right + 3 || y < low - 3 || y > bottom + 3) && dark(x, y)) outside++;
        assert.ok(outside < 8 * 8 * scale * 4, `Only the eight marks stand around page ${page}: ${outside} dark dots`);
        // The page itself, drawn alone
        const inner = run('pdftoppm', ['-r', '108', '-f', String(page), '-l', String(page), '-singlefile', '-png', '-x', '47', '-y', '47', '-W', '540', '-H', '405', path]);
        sameSquares(run, inner, drawPage(run, samplePath(plain), page), `Page ${page}`);
      }
    },
  },
  'pdf-attach-files': {
    input: { attachments: ['alpha.txt', 'chart.png'] },
    async check({ files, stats }, tools) {
      await samePages(only(files), all, tools);
      const path = await tools.save('attached.pdf', only(files));
      const names = [...tools.run('pdfdetach', ['-list', path]).toString().matchAll(/^\d+: (.*)$/gm)].map((line) => line[1]);
      const attached = [];
      for (const i of names.keys()) {
        tools.run('pdfdetach', ['-save', String(i + 1), '-o', path + i, path]);
        attached.push(await readFile(path + i));
      }
      for (const [name, wanted] of [['alpha.txt', await tools.sample('alpha.txt')], ['chart.png', await tools.sample('chart.png')], ['note.txt', Buffer.from('attachment fixture')]])
        assert.ok(attached.some((bytes) => bytes.equals(wanted)), `${name} is not attached as it is`);
      assert.deepEqual(names.sort(), ['alpha.txt', 'chart.png', 'note.txt'], 'Names of the attachments');
      assert.deepEqual(stats, { Pages: '3', Attached: '2', Files: 'alpha.txt, chart.png' });
    },
  },
  'pdf-color-adjust': [
    { ...sheets(own, each({}), { change: ['-grayscale', 'Rec709Luma', '-type', 'TrueColor'] }), stats: { Pages: '3', Adjusted: '3', Mode: 'Grayscale' } },
    { ...sheets(own, each({}), { change: ['-negate'] }), input: { mode: 'Invert' }, stats: { Pages: '3', Adjusted: '3', Mode: 'Invert' } },
    // The picture is brighter than 90 everywhere and turns white, the letters stay.
    {
      ...sheets(own, each({}), { change: ['-grayscale', 'Rec709Luma', '-threshold', '35.3%', '-type', 'TrueColor'], allowed: 80 }),
      input: { mode: 'Black and white', threshold: 90 },
      stats: { Pages: '3', Adjusted: '3', Mode: 'Black and white' },
    },
  ],
  'images-to-pdf': {
    stats: { Pages: '2' },
    async check({ files }, { run, save, sample }) {
      const path = await save('images.pdf', only(files));
      for (const [i, name] of ['chart.png', 'chart2.png'].entries()) {
        const page = run('pdftoppm', ['-r', '72', '-f', String(i + 1), '-l', String(i + 1), '-singlefile', '-png', path]);
        assert.deepEqual(imageDimensions(page)[0], [612, 792]);
        // 384 × 256 in the 540 points between the margins
        const place = run('magick', ['-', '-crop', '530x350+41+221', '+repage', '-scale', '53x35!', 'png:-'], page);
        const wanted = run('magick', ['-', '-resize', '540x360!', '-crop', '530x350+5+5', '+repage', '-scale', '53x35!', 'png:-'], await sample(name));
        samePixels(place, wanted, 2, name);
      }
    },
  },
  'pdf-contact-sheet': {
    stats: { Pages: '3', Dimensions: '708 × 168' },
    async check({ files }, { run, samplePath }) {
      const sheet = files[0].bytes;
      const dark = pixelData(run('magick', ['-', '-crop', '162x121+10+10', '+repage', '-scale', '27x20!', 'png:-'], sheet));
      const page = run('pdftoppm', ['-r', '32.4', '-f', '1', '-l', '1', '-singlefile', '-png', samplePath(plain)]);
      samePixels(dark, pixelData(run('magick', ['-', '-scale', '27x20!', 'png:-'], page)), 9, 'First page');
    },
  },
  'pdf-validate': [
    {
      stats: { Valid: 'Yes', Pages: '3', 'PDF version': '1.7' },
      text: 'Valid PDF\nHeader: %PDF-1.7\nPages: 3\nTitle: LocalKit PDF fixture\nAuthor: Test fixture\nCreator: pdf-lib (https://github.com/Hopding/pdf-lib)\nEncrypted: no',
      check: validation,
    },
    {
      input: { files: 'alpha.txt' },
      stats: { Valid: 'No', Header: 'Alpha fi' },
      // The words of qpdf --check
      text: "Invalid PDF\n\nThe file does not start like a PDF.\nQPDF: can't find PDF header\nQPDF: can't find startxref",
      check: validation,
    },
  ],
  'pdf-split-bookmarks': (({ stats, check }) => ({
    stats: { ...stats, Bookmarks: '3', Pages: '3' }, check,
    table: [['document-01-Fixture-chapter.pdf', '1'], ['document-02-Details.pdf', '2'], ['document-03-Appendix.pdf', '3']],
  }))(parts('Parts', null, all.map((page) => [page]))),
};
