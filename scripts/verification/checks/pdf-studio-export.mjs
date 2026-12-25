// PDF Studio: what the file holds compared with what the page showed, and the text, numbers and information in it.
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BlobReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';
import { toolCommand } from '../fixtures.mjs';
import { readPdf, readPicture, render, words } from '../pdf-read.mjs';
import { pdfFile, viewKinds, viewsPdf } from '../pdf-samples.mjs';
import { file, letter, manyPages, picture, statusOf, studio } from './pdf-studio.mjs';

const line = (bytes) => words(bytes).replace(/\s+/g, ' ').trim();
const info = (bytes) => Object.fromEntries(toolCommand('pdfinfo', ['-'], bytes).toString().split('\n').map((row) => row.split(/:\s*(.*)/s).slice(0, 2)));
const sizes = (bytes) => toolCommand('pdfinfo', ['-f', '1', '-l', '99', '-'], bytes).toString().match(/size: +[\d.]+ x [\d.]+/g).map((row) => row.match(/[\d.]+/g).map((value) => Math.round(Number(value))));
// A document with one page and this document information.
const described = (entries) => pdfFile({
  1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>', 3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> >>', 4: `<< ${entries} >>`,
}, '/Root 1 0 R /Info 4 0 R');
const blank = (...pages) => pdfFile({
  1: '<< /Type /Catalog /Pages 2 0 R >>', 2: `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${i + 3} 0 R`).join(' ')}] >>`,
  ...Object.fromEntries(pages.map((size, i) => [i + 3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size.join(' ')}] /Resources << >> >>`])),
});
// Types into fields like a person, so that the page notices.
const fill = (page, values) => page.evaluate((all) => {
  for (const [name, value] of Object.entries(all)) {
    const node = document.querySelector(`[data-${name}]`);
    if (node.type === 'checkbox') node.checked = value; else node.value = value;
    for (const type of ['input', 'change']) node.dispatchEvent(new Event(type, { bubbles: true }));
  }
}, values);
const link = (page) => page.locator('[data-export-result] a').count();
// The page as it is on the screen, without the frame of the crop, in the form of render().
export async function screen({ page }) {
  await page.evaluate(() => { document.querySelector('[data-crop-box]').style.visibility = 'hidden'; });
  const shot = join(tmpdir(), `localkit-export-${process.pid}-${Date.now()}.png`);
  try {
    // The browser draws the page at whole pixels, also when its place is between two.
    const box = await page.locator('[data-rotor]').evaluate((node) => { node.scrollIntoView({ block: 'nearest' }); const { x, y, width, height } = node.getBoundingClientRect(); return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }; });
    await page.screenshot({ path: shot, clip: box });
    return readPicture(picture(shot, 'png:-'));
  } finally { await rm(shot, { force: true }); }
}
// The box around everything in an area that is not white: [left, top, right, bottom].
export function extent({ width, height, pixels }, [left, top, right, bottom] = [0, 0, width, height], light = 190) {
  const box = [Infinity, Infinity, -1, -1];
  for (let y = Math.round(top); y < Math.min(height, bottom); y++) for (let x = Math.round(left); x < Math.min(width, right); x++) {
    const i = (y * width + x) * 3;
    if (Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) < light) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1); }
  }
  return box;
}
// Poppler shows a page with a user unit of 2 at half its size.
export const sheet = (bytes, page, kind) => render(bytes, page, kind === 'user unit 2' ? 144 : 72);
// The largest distance between the edges of one mark on the screen and in the file, in points.
function apart(shown, written, area, what, limit = 1.5) {
  const [a, b] = [shown, written].map((image) => extent(image, area.map((value, i) => value * (i % 2 ? image.height : image.width))));
  assert.ok(a[2] > a[0] && b[2] > b[0], `${what}: ${JSON.stringify(a)} on the page, ${JSON.stringify(b)} in the file`);
  const distance = Math.max(...a.map((value, i) => Math.abs(value - b[i])));
  assert.ok(distance <= limit, `${what}: ${JSON.stringify(a)} on the page, ${JSON.stringify(b)} in the file`);
  return distance;
}
// A part of a picture: [left, top, width, height].
const cut = ({ width, pixels }, [left, top, w, h]) => ({ width: w, height: h, pixels: Buffer.concat(Array.from({ length: h }, (_, y) => pixels.subarray(((top + y) * width + left) * 3, ((top + y) * width + left + w) * 3))) });
// Draws one mark of each kind. Where each of them is, in shares of the page.
const AREAS = { rectangle: [0.02, 0.02, 0.29, 0.44], ellipse: [0.3, 0.02, 0.6, 0.44], line: [0.62, 0.02, 0.97, 0.44], highlight: [0.02, 0.45, 0.29, 0.68], ink: [0.31, 0.45, 0.62, 0.72], stamp: [0.64, 0.45, 0.97, 0.72], note: [0.02, 0.73, 0.97, 0.97] };
export async function drawAll(app, note = 'Hgp Ag') {
  await fill(app.page, { 'shape-size': 9, 'pen-size': 9, 'anno-size': 40, 'anno-text': note, 'hl-opacity': 80, 'stamp-width': 25 });
  await app.tool('rect'); await app.drag(0.05, 0.1, 0.24, 0.36);
  await app.tool('ellipse'); await app.drag(0.35, 0.1, 0.55, 0.36);
  await app.tool('line'); await app.drag(0.68, 0.1, 0.92, 0.34);
  await app.tool('highlight'); await app.drag(0.05, 0.5, 0.24, 0.62);
  await app.tool('draw'); await app.drag(0.36, 0.5, 0.56, 0.66);
  await app.tool('image'); await app.tap(0.68, 0.5);
  await app.tool('text'); await app.tap(0.05, 0.78);
  await app.tool('select');
}
export const compareAll = (shown, written, what, limit) => Object.fromEntries(Object.entries(AREAS).map(([name, area]) => [name, apart(shown, written, area, `${name}, ${what}`, limit)]));
export async function withStamp(open, input) {
  const app = await studio(open, input);
  await app.click('[data-zoom-actual]');
  await app.page.locator('[data-stamp-file]').setInputFiles(file('red.png', picture('-size', '60x30', 'xc:#c01010', 'png:-'), 'image/png'));
  await app.until(/^Stamp image ready/);
  return app;
}

const check = (name, run, timeout = 60000) => ({ tool: 'pdf-suite', name, timeout, run });
export const checks = [
  check('LK-082 LK-800 every kind of mark is in the file where the page shows it, on pages of every rotation and with a crop box', async ({ open }) => {
    const kinds = viewKinds.filter((kind) => kind !== 'shifted origin');
    const app = await withStamp(open, file('views.pdf', viewsPdf({ blank: true, kinds }))), shown = [];
    for (const [i] of kinds.entries()) {
      await app.goTo(i + 1);
      await drawAll(app);
      await app.settle();
      shown.push(await screen(app));
    }
    const bytes = await app.exported();
    for (const [i, kind] of kinds.entries()) compareAll(shown[i], sheet(bytes, i + 1, kind), kind);
  }, 120000),
  check('LK-082 LK-800 marks stay in place on pages that are turned here', async ({ open }) => {
    const app = await withStamp(open, file('views.pdf', viewsPdf({ blank: true, kinds: ['plain', 'rotated 90', 'rotated 180', 'crop box'] }))), shown = [];
    for (let i = 0; i < 4; i++) {
      await app.goTo(i + 1);
      await drawAll(app);
      for (let turn = 0; turn < i; turn++) await app.click('[data-page-op="rotr"]');
      await app.settle();
      shown.push(await screen(app));
    }
    const bytes = await app.exported();
    for (let i = 0; i < 4; i++) apart(shown[i], render(bytes, i + 1), [0.02, 0.02, 0.97, 0.97], `page ${i + 1} turned by ${i * 90}`);
  }, 90000),
  check('LK-083 a watermark stands in the middle of the page and fits on it, and the page shows it before the export', async ({ open }) => {
    const app = await studio(open, file('sizes.pdf', blank([612, 792], [560, 400], [300, 300]))), { page } = app;
    await app.click('[data-zoom-actual]');
    for (const [text, size] of [['CONFIDENTIAL', 14], ['DRAFT', 14], ['CONFIDENTIAL UNTIL FRIDAY', 40]]) {
      await fill(page, { 'stamp-watermark': text, 'stamp-wm-size': size, 'stamp-wm-color': '#000000', 'stamp-wm-opacity': 100 });
      const bytes = await app.exported();
      for (const [number, width, height] of [[1, 612, 792], [2, 560, 400], [3, 300, 300]]) {
        await app.goTo(number);
        const [left, top, right, bottom] = extent(render(bytes, number));
        const what = `${text} on page ${number}: ${[left, top, right, bottom]}`;
        assert.ok(left >= 2 && top >= 2 && right <= width - 2 && bottom <= height - 2, what);
        assert.ok(Math.abs((left + right) / 2 - width / 2) < 12 && Math.abs((top + bottom) / 2 - height / 2) < 12, what);
        apart(await screen(app), render(bytes, number), [0.01, 0.01, 0.99, 0.99], what, 2.5);
      }
    }
    await fill(page, { 'stamp-watermark': '' });
    assert.equal(await page.locator('[data-stamps]').isVisible(), false);
  }, 120000),
  check('LK-083 header, footer and number are shown where the file has them, also on cropped and turned pages, and long ones fit', async ({ open }) => {
    const app = await studio(open, file('views.pdf', viewsPdf({ blank: true, kinds: ['plain', 'rotated 90', 'crop box'] }))), { page } = app;
    await app.click('[data-zoom-actual]');
    await fill(page, { 'stamp-header': 'A header that is much longer than the page is wide, so that it has to be written in smaller letters', 'stamp-footer': 'Page foot', 'stamp-hf-size': 14, 'stamp-hf-align': 'center', 'stamp-numbers': true, 'number-format': 'of', 'stamp-num-start': 5 });
    await app.goTo(2);
    await app.tool('crop');
    await app.drag(0.1, 0.2, 0.8, 0.9);
    await app.click('[data-page-op="rotr"]');
    await app.goTo(3);
    await app.click('[data-page-op="rotl"]');
    const bytes = await app.exported();
    assert.deepEqual(['5 of 7', '6 of 7', '7 of 7'].map((label) => line(bytes).includes(label)), [true, true, true]);
    for (const number of [1, 2, 3]) {
      await app.goTo(number);
      await app.settle();
      const written = render(bytes, number);
      // Of a cropped page the preview shows everything. The visible part of page 2 is turned by a quarter as well.
      const shown = await screen(app), part = number === 2 ? cut(shown, [Math.round(0.1 * shown.width), Math.round(0.1 * shown.height), written.width, written.height]) : shown;
      for (const area of [[0.02, 0.02, 0.98, 0.2], [0.02, 0.8, 0.7, 0.97], [0.7, 0.8, 0.98, 0.97]]) apart(part, written, area, `page ${number}, ${area}`);
      assert.ok(extent(written)[2] <= written.width - 20, 'the header fits');
    }
  }, 90000),
  check('LK-396 text in any script and with any sign is exported as it is shown, and can be found', async ({ open }) => {
    const app = await studio(open, file('one.pdf', blank([612, 792]))), { page } = app;
    await app.click('[data-zoom-actual]');
    await app.tool('text');
    const notes = ['\u0141\xf3d\u017a', '\u041f\u043e\u0434\u043f\u0438\u0441\u044c', 'Approved \u2713', '\u65e5\u672c\u8a9e 7', '\u20b9500 \u0110\u1eb7ng', 'M\xfcller \u20ac  5'];
    for (const [i, note] of notes.entries()) { await fill(page, { 'anno-text': note, 'anno-size': 40, 'anno-color': '#000000' }); await app.tap(0.1, 0.12 + i * 0.1); }
    await fill(page, { 'stamp-header': 'Micha\u0142 \u2713', 'stamp-footer': 'Za\u017c\xf3\u0142\u0107', 'stamp-watermark': '\u041a\u043e\u043f\u0438\u044f', 'stamp-wm-opacity': 5 });
    const bytes = await app.exported(), text = toolCommand('pdftotext', ['-raw', '-', '-'], bytes).toString().normalize('NFC').replace(/\s+/g, '');
    assert.match(await statusOf(page), /^Exported 1 page\. Characters that the bundled fonts do not have are in the file as pictures\./);
    for (const word of [...notes, 'Micha\u0142 \u2713', 'Za\u017c\xf3\u0142\u0107', '\u041a\u043e\u043f\u0438\u044f']) assert.ok(text.includes(word.replace(/\s+/g, '').normalize('NFC')), `${word} in ${text}`);
    const [shown, written] = [await screen(app), render(bytes)];
    for (const [i, note] of notes.entries()) apart(shown, written, [0.03, 0.115 + i * 0.1, 0.9, 0.205 + i * 0.1], note, 2);
    // Also in the other two kinds of export
    await app.click('[data-extract]');
    await app.until(/^Exported 1 page as a new PDF/);
    await app.click('[data-split]');
    await app.until(/^Split into 1 PDF,/);
  }, 90000),
  check('LK-396 the reason is shown when selected pages or a split fail', async ({ open }) => {
    const app = await studio(open), { page } = app;
    await page.route('**/standard_fonts/**', (route) => route.abort());
    await app.load(file('one.pdf', letter(1)));
    await fill(page, { 'stamp-footer': 'Foot' });
    for (const [button, start] of [['export', 'Export failed: '], ['extract', 'Export failed: '], ['split', 'Split failed: ']]) {
      await app.click(`[data-${button}]`);
      await app.until(/failed/);
      assert.equal(await statusOf(page), start + 'A font for this PDF could not be loaded. Check that the LocalKit server is running and that this device reaches it, then try again.');
    }
    await page.unroute('**/standard_fonts/**');
    assert.match(line(await app.exported()), /Foot/);
    // Once the fonts are there, the server is not needed any more.
    await page.route('**/*', (route) => route.abort());
    await app.tool('text');
    await app.tap(0.3, 0.3);
    await fill(page, { 'stamp-watermark': 'Offline' });
    assert.match(line(await app.exported()), /Note/);
  }),
  check('LK-398 LK-802 title, author, subject and keywords are exported as the fields say, without pressing Apply', async ({ open }) => {
    const app = await studio(open, file('named.pdf', described('/Title (Old title) /Author (Real Name) /Subject (Old subject) /Keywords (red apple, green pear, plum)'))), { page } = app;
    assert.equal(info(await app.exported()).Keywords, 'red apple, green pear, plum');
    await fill(page, { 'meta-author': '', 'meta-title': 'New Title', 'meta-subject': '' });
    const first = info(await app.exported());
    assert.deepEqual([first.Title, first.Author, first.Subject, first.Keywords], ['New Title', undefined, undefined, 'red apple, green pear, plum']);
    await fill(page, { 'meta-keywords': 'annual report, finance' });
    await app.click('[data-apply-meta]');
    await app.until(/^Metadata applied/);
    const bytes = await app.exported(), second = info(bytes);
    assert.deepEqual([second.Author, second.Keywords], [undefined, 'annual report, finance']);
    assert.ok(!(await readPdf(bytes)).text.includes('Real Name'));
    // Cleared fields stay cleared after a reload.
    await app.stored();
    await page.reload();
    await app.until(/^Restored/);
    assert.equal(info(await app.exported()).Author, undefined);
  }),
  check('LK-399 the download goes away as soon as the file is no longer what an export gives', async ({ open }) => {
    const app = await studio(open, file('three.pdf', letter(3))), { page } = app;
    const menu = (action) => () => app.click(`[data-menu-action="${action}"]`);
    const steps = {
      'delete a page': () => app.click('[data-page-op="del"]'), undo: menu('undo'), redo: menu('redo'), rotate: () => app.click('[data-page-op="rotr"]'), 'add a page': () => app.click('[data-add-blank]'),
      note: async () => { await app.tool('text'); await app.tap(0.4, 0.4); }, move: async () => { await app.tool('select'); await app.drag(0.41, 0.41, 0.6, 0.6); },
      title: () => fill(page, { 'meta-title': 'New' }), 'Apply metadata': () => app.click('[data-apply-meta]'), watermark: () => fill(page, { 'stamp-watermark': 'DRAFT' }), 'page numbers': () => fill(page, { 'stamp-numbers': true }),
      'file name': () => fill(page, { 'export-name': 'other.pdf' }), merge: () => page.locator('[data-merge-file]').setInputFiles(file('more.pdf', letter(2))), open: () => page.locator('[data-open]').setInputFiles(file('new.pdf', letter(4))),
    };
    for (const [name, step] of Object.entries(steps)) {
      await app.exported();
      assert.equal(await link(page), 1, name);
      await step();
      await page.waitForFunction(() => !document.querySelector('[data-export-result] a, [data-export-link] a')).catch(() => assert.fail(`${name}: the download is still offered`));
      await app.settle();
    }
    // Looking at other pages changes nothing.
    await app.exported();
    await app.goTo(2);
    await app.zoom(60);
    assert.equal(await link(page), 1);
    // Several selected pages are a file of their own.
    await app.click('[data-menu-action="sel-all"]');
    await app.click('[data-extract]');
    await app.until(/^Exported 4 pages as/);
    assert.equal(await link(page), 1);
    await app.click('[data-menu-action="sel-none"]');
    assert.equal(await link(page), 0);
    // A change while the file is being made
    await page.evaluate(() => { document.querySelector('[data-split]').click(); document.querySelector('[data-page-op="del"]').click(); });
    await app.until(/^The document was changed while the file was being made/);
    assert.equal(await link(page), 0);
  }, 90000),
  check('LK-792 turning pages writes nothing to the browser storage', async ({ open }) => {
    const app = await studio(open, file('four.pdf', letter(4)), {
      init: () => {
        window.written = 0;
        const { write } = FileSystemWritableFileStream.prototype;
        FileSystemWritableFileStream.prototype.write = function (data) { window.written += data?.data?.size ?? data?.data?.byteLength ?? data?.size ?? data?.byteLength ?? 0; return write.call(this, data); };
        const { put } = IDBObjectStore.prototype;
        IDBObjectStore.prototype.put = function (value, ...rest) { const seen = (item, depth = 0) => (item instanceof Blob ? item.size : item?.byteLength ? item.byteLength : item && typeof item === 'object' && depth < 3 ? Object.values(item).reduce((sum, part) => sum + seen(part, depth + 1), 0) : 0); window.written += seen(value); return put.call(this, value, ...rest); };
      },
    }), { page } = app;
    await app.stored();
    const before = await page.evaluate(() => window.written);
    assert.ok(before > 500, `the document was stored: ${before}`);
    for (let i = 0; i < 2; i++) { await app.click('[data-page-next]'); await app.settle(1700); }
    assert.equal(await page.evaluate(() => window.written), before);
    // A new page is stored.
    await app.click('[data-add-blank]');
    await app.until(/^Blank page added/);
    await app.settle(1800);
    assert.ok(await page.evaluate(() => window.written) > before);
  }),
  check('LK-795 a blank page is as large as the page before it', async ({ open }) => {
    const app = await studio(open, file('a4.pdf', manyPages(2, { size: () => [595, 842] }))), { page } = app;
    await app.click('[data-add-blank]');
    await app.until(/^Blank page added/);
    await app.goTo(2);
    assert.match(await page.locator('[data-page-info]').textContent(), /595×842 pt/);
    await app.goTo(3);
    await app.click('[data-page-op="rotr"]');
    await app.click('[data-add-blank2]');
    await app.until(/position 4/);
    assert.deepEqual(sizes(await app.exported()), [[595, 842], [595, 842], [595, 842], [842, 595]]);
  }),
  check('LK-796 a merge that fails leaves the history as it is', async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1))), { page } = app;
    await app.tool('text');
    await app.tap(0.3, 0.3);
    await app.click('[data-menu-action="undo"]');
    await app.settle();
    await page.locator('[data-merge-file]').setInputFiles(file('broken.pdf', '%PDF-1.4 broken'));
    await app.until(/^Could not merge/);
    await app.click('[data-menu-action="redo"]');
    await app.until(/^Redo: Add text annotation/);
    assert.equal(await page.locator('.anno-text').count(), 1);
    await app.click('[data-menu-action="undo"]');
    await app.until(/^Undo: Add text annotation/);
  }),
  check('LK-797 a new document has the width and height that were typed, and the orientation follows them', async ({ open }) => {
    const app = await studio(open), { page } = app;
    const summary = () => page.locator('[data-create-summary]').textContent(), orientation = () => page.locator('[data-create-orient]').inputValue();
    await app.click('[data-create-open]');
    await page.locator('[data-create-w]').fill('960');
    await page.locator('[data-create-h]').fill('540');
    assert.equal(await orientation(), 'landscape');
    assert.match(await summary(), /\(960 × 540 pt\)/);
    await app.click('[data-create-go]');
    await app.until(/^Created "Untitled document" — 1 blank page at 13\.33×7\.5 in \(960×540 pt\)/);
    assert.deepEqual(sizes(await app.exported()), [[960, 540]]);
    await app.click('[data-create-open]');
    await page.locator('[data-create-orient]').selectOption('portrait');
    assert.deepEqual([await page.locator('[data-create-w]').inputValue(), await page.locator('[data-create-h]').inputValue()], ['540', '960']);
    assert.match(await summary(), /\(540 × 960 pt\)/);
    // The summary names the size that is made, also when a typed value is outside the limits.
    await page.locator('[data-create-w]').fill('20');
    assert.match(await summary(), /\(72 × 960 pt\)/);
    await app.click('[data-create-go]');
    await app.until(/\(72×960 pt\)/);
  }),
  check('LK-798 thin upright shapes are kept', async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1))), { page } = app;
    await app.click('[data-zoom-actual]');
    for (const [i, tool] of ['rect', 'ellipse', 'highlight'].entries()) {
      await app.tool(tool);
      await app.drag(0.2 + i * 0.2, 0.3, 0.2 + i * 0.2 + (i === 2 ? 0 : 0.005), 0.6);
      assert.equal(await page.locator('.shape-el').count(), i + 1, tool);
    }
    const [shown, written] = [await screen(app), render(await app.exported())];
    // The ends of an ellipse that is a hundred times as high as wide differ between programs.
    for (const x of [0.2, 0.4]) apart(shown, written, [x - 0.05, 0.25, x + 0.05, 0.65], `at ${x}`, x === 0.4 ? 4 : 1.5);
    await app.tool('rect');
    await app.drag(0.8, 0.5, 0.802, 0.501);
    assert.equal(await page.locator('.shape-el').count(), 3);
    assert.equal(await statusOf(page), 'Drag on the page to draw the shape.');
  }),
  check('LK-799 LK-801 page numbers start at 0, count to the last number, and go on through split files', async ({ open }) => {
    const app = await studio(open, file('three.pdf', manyPages(3, { size: () => [612, 792] }))), { page } = app;
    const labels = async () => words(await app.exported()).match(/\d+ of \d+/g);
    await fill(page, { 'stamp-numbers': true, 'number-format': 'of', 'stamp-num-start': 0 });
    assert.deepEqual(await labels(), ['0 of 2', '1 of 2', '2 of 2']);
    await fill(page, { 'stamp-num-start': '' });
    assert.deepEqual(await labels(), ['1 of 3', '2 of 3', '3 of 3']);
    await fill(page, { 'stamp-num-start': 11 });
    assert.deepEqual(await labels(), ['11 of 13', '12 of 13', '13 of 13']);
    await app.click('[data-split]');
    await app.until(/^Split into 3 PDFs/);
    const data = Buffer.from(await page.locator('[data-export-result] a').evaluate(async (node) => btoa(String.fromCharCode(...new Uint8Array(await (await fetch(node.href)).arrayBuffer())))), 'base64');
    const files = await new ZipReader(new BlobReader(new Blob([data]))).getEntries(), found = [];
    for (const entry of files) found.push([entry.filename, ...words(Buffer.from(await entry.getData(new Uint8ArrayWriter()))).match(/\d+ of \d+/g)]);
    assert.deepEqual(found, [['page-001.pdf', '11 of 13'], ['page-002.pdf', '12 of 13'], ['page-003.pdf', '13 of 13']]);
  }),
];
