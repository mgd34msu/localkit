// PDF Studio: opening files, the page rail, zoom, and drawing and moving marks.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boxOnScreen, processorTime } from '../browser.mjs';
import { DISPLAY_P3, SRGB, colourProfile, withProfile, withPngChunk } from '../colour-profiles.mjs';
import { toolCommand } from '../fixtures.mjs';
import { engine, inWebKit } from '../other-browsers.mjs';
import { pdfFile } from '../pdf-samples.mjs';
import { difference, hasInk, qpdfCheck, readPdf, readPicture, render, words } from '../pdf-read.mjs';

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
export const file = (name, buffer, mimeType = 'application/pdf') => ({ name, mimeType, buffer: Buffer.from(buffer) });
// Every page has its own number and, unless told otherwise, its own size.
export const manyPages = (count, { size = (n) => [400 + (n % 3) * 60, 500 - (n % 4) * 50], rotate = () => 0 } = {}) => {
  const numbers = Array.from({ length: count }, (_, i) => i + 1);
  return pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: `<< /Type /Pages /Count ${count} /Kids [${numbers.map((n) => `${n * 2 + 2} 0 R`).join(' ')}] >>`,
    3: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...Object.fromEntries(numbers.flatMap((n) => {
      const [width, height] = size(n);
      return [
        [n * 2 + 2, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Rotate ${rotate(n)} /Resources << /Font << /F1 3 0 R >> >> /Contents ${n * 2 + 3} 0 R >>`],
        [n * 2 + 3, ['<< >>', `BT /F1 30 Tf 60 60 Td (Page ${n}) Tj ET`]],
      ];
    })),
  });
};
export const letter = (count, options) => manyPages(count, { size: () => [612, 792], ...options });
async function inFolder(work) {
  const folder = await mkdtemp(join(tmpdir(), 'localkit-studio-'));
  try { return await work(folder); } finally { await rm(folder, { recursive: true }); }
}
const protect = (bytes, user, owner, bits = '256') => inFolder(async (folder) => {
  await writeFile(join(folder, 'in.pdf'), bytes);
  execFileSync('qpdf', ['--encrypt', user, owner, bits, '--modify=none', ...(bits === '256' ? [] : ['--use-aes=y']), '--', join(folder, 'in.pdf'), join(folder, 'out.pdf')]);
  return readFile(join(folder, 'out.pdf'));
});
export const picture = (...options) => execFileSync('magick', options, { maxBuffer: 1e8 });

export const statusOf = (page) => page.evaluate(() => document.querySelector('#tool-widget [role=status]')?.textContent || '');
// PDF Studio with real mouse input. Positions are shares of the page as the preview shows it.
export async function studio(open, input, options) {
  const session = await open({ viewport: { width: 1400, height: 1200 }, ...options });
  const page = await session.openTool('pdf-suite');
  // A phone has a small window of its own size, and the page lies below it.
  const at = async (x, y) => { const sheet = page.locator('[data-rotor]'), box = await (engine === 'android' ? boxOnScreen(page, sheet) : sheet.boundingBox()); return [box.x + box.width * x, box.y + box.height * y]; };
  const app = {
    session, page, at,
    settle: (time = 350) => page.waitForTimeout(time),
    until: (pattern, timeout = 60000) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#tool-widget [role=status]')?.textContent), pattern.source, { timeout })
      .catch(async () => assert.fail(`The status line says "${await statusOf(page)}" instead of ${pattern}`)),
    async load(chosen) { await page.locator('[data-open]').setInputFiles(chosen); await app.until(/^Loaded/); await app.shows(1); await app.settle(); },
    click: (selector) => page.locator(selector).first().evaluate((node) => node.click()),
    tool: (name) => page.locator(`[data-pdf-tool="${name}"]`).click(),
    async tap(x, y) { await page.mouse.click(...await at(x, y)); await app.settle(200); },
    async drag(x, y, x2, y2) { await page.mouse.move(...await at(x, y)); await page.mouse.down(); await page.mouse.move(...await at(x2, y2), { steps: 5 }); await page.mouse.up(); await app.settle(200); },
    shows: (number, timeout = 60000) => page.waitForFunction((n) => document.querySelector('[data-page-info]').textContent.startsWith(`Page ${n} of `), number, { timeout }),
    async goTo(number) { await page.locator('[data-page-jump]').evaluate((node, n) => { node.value = n; node.dispatchEvent(new Event('change', { bubbles: true })); }, number); await app.shows(number); await app.settle(100); },
    async zoom(percent) { await page.locator('[data-zoom-slider]').evaluate((node, value) => { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); }, percent); await app.settle(600); },
    // The numbers of the pages in the rail, read from the cards.
    rail: () => page.locator('.page-card small').evaluateAll((nodes) => nodes.map((node) => parseInt(node.textContent.slice(5), 10))),
    // Where a mark is, in shares of the page.
    place: async (selector) => {
      await page.locator(selector).first().waitFor();
      // Both at once, because a drawing puts new elements in the place of the marks.
      const [mark, sheet] = await page.evaluate((name) => [name, '[data-inner]'].map((one) => { const { x, y, width, height } = document.querySelector(one).getBoundingClientRect(); return { x, y, width, height }; }), selector);
      return [(mark.x - sheet.x) / sheet.width, (mark.y - sheet.y) / sheet.height, mark.width / sheet.width, mark.height / sheet.height].map((value) => Math.round(value * 1000) / 1000);
    },
    ink: () => page.locator('[data-scribble]').evaluate((canvas) => { const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height); let count = 0; for (let i = 3; i < data.length; i += 4) if (data[i]) count++; return count; }),
    // Waits until the last change is stored.
    async stored() { await wait(1600); await page.waitForFunction(() => Object.keys(localStorage).some((key) => /autosave-pdf/.test(key))); await wait(400); },
    async exported() {
      await page.locator('[data-export-result]').evaluate((node) => { node.textContent = ''; });
      await app.click('[data-export]');
      const link = page.locator('[data-export-result] a');
      await link.waitFor().catch(async () => assert.fail(await statusOf(page)));
      const bytes = Buffer.from(await link.evaluate(async (node) => {
        const data = new Uint8Array(await (await fetch(node.href)).arrayBuffer());
        let text = '';
        for (let i = 0; i < data.length; i += 8192) text += String.fromCharCode(...data.subarray(i, i + 8192));
        return btoa(text);
      }), 'base64');
      qpdfCheck(bytes);
      return bytes;
    },
  };
  if (input) await app.load(input);
  return app;
}
// The page as it is on the screen, and a part of a picture, in shares of it.
const seen = async ({ page }) => readPicture(await page.locator('[data-rotor]').screenshot());
const part = ({ width, height, pixels }, [left, top, right, bottom]) => {
  const [x, y, x2, y2] = [left * width, top * height, right * width, bottom * height].map(Math.round);
  return { width: x2 - x, height: y2 - y, pixels: Buffer.concat(Array.from({ length: y2 - y }, (_, i) => pixels.subarray(((y + i) * width + x) * 3, ((y + i) * width + x2) * 3))) };
};
// Everything that the status line says from now on
const listen = (page) => page.evaluate(() => { window.said = []; const line = document.querySelector('#tool-widget [role=status]'); new MutationObserver(() => window.said.push(line.textContent)).observe(line, { childList: true, characterData: true, subtree: true }); });
const drop = (page, selector, files) => page.locator(selector).evaluate((node, list) => {
  const data = new DataTransfer();
  for (const [name, text, type] of list) data.items.add(new File([Uint8Array.from(atob(text), (char) => char.charCodeAt(0))], name, { type }));
  for (const type of ['dragover', 'drop']) node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
}, files.map(({ name, buffer, mimeType }) => [name, buffer.toString('base64'), mimeType]));
const near = (a, b, distance, what) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) <= distance, `${what}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`));

const check = (name, run, timeout = 60000) => ({ tool: 'pdf-suite', name, timeout, run });
export const checks = [
  check('LK-010 a document with notes stays within reach when another one is opened or created', async ({ open }) => {
    const app = await studio(open, file('three.pdf', letter(3))), { page } = app;
    await app.tool('text');
    await app.tap(0.3, 0.3);
    await app.load(file('ten.pdf', letter(10)));
    assert.equal((await app.rail()).length, 10);
    const earlier = (name) => page.locator('.earlier-projects .text-button', { hasText: name }).first();
    await earlier('three.pdf').click();
    await app.until(/^Restored/);
    assert.deepEqual([(await app.rail()).length, await page.locator('.anno-text').allTextContents()], [3, ['Note']]);
    await app.click('[data-create-open]');
    await app.click('[data-create-go]');
    await app.until(/^Created/);
    await earlier('three.pdf').click();
    await app.until(/^Restored/);
    assert.deepEqual(await page.locator('.anno-text').allTextContents(), ['Note']);
  }),
  check('LK-077 ink comes back after a reload and can be cleared as soon as it is drawn', async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1))), { page } = app;
    await app.tool('draw');
    await app.drag(0.2, 0.3, 0.6, 0.5);
    const drawn = await app.ink();
    assert.ok(drawn > 200);
    assert.equal(await page.locator('[data-clear-anno]').evaluate((node) => node.disabled), false);
    assert.match(await page.locator('[data-page-info]').textContent(), / · ink/);
    await app.stored();
    await page.reload();
    await app.until(/^Restored/);
    await app.settle();
    assert.ok(Math.abs(await app.ink() - drawn) < drawn * 0.05);
    // Leaving the Studio soon after a stroke stores it as well.
    await app.tool('draw');
    await app.drag(0.2, 0.7, 0.6, 0.7);
    const both = await app.ink();
    await page.evaluate(() => { location.hash = '#/browse'; });
    await page.waitForFunction(() => !document.querySelector('#tool-widget'));
    await page.evaluate(() => { location.hash = '#/tool/pdf-suite'; });
    await app.until(/^Restored/);
    await app.settle();
    assert.ok(Math.abs(await app.ink() - both) < both * 0.05);
  }),
  check('LK-386 the rail shows every page once and in order after quick page changes and undo', async ({ open }) => {
    const app = await studio(open, file('ten.pdf', letter(10))), { page } = app;
    const expected = Array.from({ length: 10 }, (_, i) => i + 1);
    const quickly = (selector, times) => page.locator(selector).first().evaluate((node, count) => { for (let i = 0; i < count; i++) node.click(); }, times);
    await quickly('[data-page-next]', 5);
    await app.settle(1500);
    assert.deepEqual(await app.rail(), expected);
    assert.match(await page.locator('[data-page-info]').textContent(), /^Page 6 of 10/);
    assert.equal(await page.locator('.page-card.is-active').getAttribute('data-page'), '5');
    await page.evaluate(() => { const cards = document.querySelectorAll('.page-card'); cards[2].click(); cards[8].click(); });
    await app.settle(1500);
    assert.deepEqual(await app.rail(), expected);
    for (let i = 0; i < 3; i++) await quickly('[data-page-op="rotr"]', 1);
    await quickly('[data-menu-action="undo"]', 3);
    await app.settle(1500);
    assert.deepEqual(await app.rail(), expected);
    assert.equal(await page.locator('.page-card small', { hasText: '°' }).count(), 0);
  }),
  check('LK-387 a PDF dropped on the rail is added at the end and moves no page, and thumbnails can still be dragged', async ({ open }) => {
    const app = await studio(open, file('three.pdf', manyPages(3))), { page } = app;
    const drop = (selector, name, bytes) => page.locator(selector).evaluate((node, [title, text]) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(text), (char) => char.charCodeAt(0))], title, { type: 'application/pdf' }));
      for (const type of ['dragover', 'drop']) node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
    }, [name, bytes.toString('base64')]);
    const order = async () => words(await app.exported()).match(/Page \d+/g);
    await drop('.page-card[data-page="2"]', 'extra.pdf', manyPages(2));
    await app.settle(500);
    assert.match(page.url(), /pdf-suite/);
    await app.until(/^Merged extra\.pdf/);
    await app.settle();
    assert.deepEqual(await order(), ['Page 1', 'Page 2', 'Page 3', 'Page 1', 'Page 2']);
    await page.locator('.page-card[data-page="2"]').evaluate((node) => {
      const data = new DataTransfer();
      data.setData('text/html', '<b>words</b>');
      for (const type of ['dragover', 'drop']) node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
    });
    await app.settle();
    assert.deepEqual((await order()).slice(0, 3), ['Page 1', 'Page 2', 'Page 3']);
    await page.locator('.page-card[data-page="2"]').dragTo(page.locator('.page-card[data-page="0"]'));
    await app.settle();
    assert.deepEqual((await order()).slice(0, 3), ['Page 3', 'Page 1', 'Page 2']);
    await drop('[data-preview-wrap]', 'other.pdf', manyPages(4));
    await app.until(/^Loaded other\.pdf/);
    assert.equal((await app.rail()).length, 4);
  }),
  check('LK-388 a large photo as a stamp moves smoothly and is exported at about its own size', async ({ open }) => {
    const app = await studio(open, file('three.pdf', letter(3))), { page } = app;
    const photo = picture('-size', '4000x3000', '-seed', '7', 'plasma:', '-attenuate', '0.4', '+noise', 'Gaussian', '-quality', '85', 'jpg:-');
    await page.locator('[data-stamp-file]').setInputFiles(file('photo.jpg', photo, 'image/jpeg'));
    await app.until(/^Stamp image ready/);
    for (const [number, x] of [[1, 0.2], [2, 0.3]]) { await app.goTo(number); await app.tool('image'); await app.tap(x, 0.2); }
    await app.tool('select');
    await page.waitForFunction(() => document.querySelector('.anno-img')?.complete);
    // The browser draws the moved picture. The page must not encode it again.
    await page.evaluate(() => {
      window.encoded = 0;
      for (const name of ['toDataURL', 'toBlob']) { const own = HTMLCanvasElement.prototype[name]; HTMLCanvasElement.prototype[name] = function (...values) { if (this.width > 1000) window.encoded++; return own.apply(this, values); }; }
      document.querySelector('.anno-img').dataset.same = 'yes';
    });
    await page.mouse.move(...await app.at(0.4, 0.3));
    await page.mouse.down();
    await page.mouse.move(...await app.at(0.6, 0.6), { steps: 10 });
    assert.deepEqual(await page.evaluate(() => [window.encoded, document.querySelector('.anno-img').dataset.same]), [0, 'yes']);
    await page.mouse.up();
    await app.settle();
    near((await app.place('.anno-img')).slice(0, 2), [0.5, 0.5], 0.01, 'place');
    const bytes = await app.exported();
    assert.ok(bytes.length < photo.length * 1.05 + 20000, `a photo of ${photo.length} bytes became ${bytes.length}`);
    // Once in the file, although it is on two pages.
    assert.equal((await readPdf(bytes)).pictures, 1);
    assert.ok(hasInk(render(bytes, 2), [320, 410, 480, 540]));
  }, 90000),
  check('LK-388 pictures of other formats become stamps, also turned photos and see-through ones, and come back after a reload', async ({ open, fixtures }) => {
    const app = await studio(open, file('one.pdf', letter(1))), { page } = app;
    const folder = await fixtures();
    // Red above blue in the file, turned by a quarter: the reader sees blue on the left and red on the right.
    const plain = picture('-size', '300x100', 'xc:red', '-size', '300x100', 'xc:blue', '-append', 'jpg:-');
    const orientation = Buffer.from('ffe100224578696600004d4d002a000000080001011200030000000100060000000000000000', 'hex').subarray(0, 36);
    const turned = Buffer.concat([plain.subarray(0, 2), orientation, plain.subarray(2)]);
    let count = 0;
    for (const chosen of [file('turned.jpg', turned, 'image/jpeg'), join(folder, 'chart.webp'), join(folder, 'cutout.png'), join(folder, 'vector.svg'), join(folder, 'sample.tiff')]) {
      await page.locator('[data-stamp-file]').setInputFiles(chosen);
      await app.until(/^Stamp image ready/);
      await page.evaluate(() => { document.querySelector('[data-stamp-width]').value = 20; });
      await app.tool('image');
      await app.tap(0.05 + (count % 4) * 0.23, 0.05 + Math.floor(count / 4) * 0.4);
      count++;
    }
    const first = render(await app.exported());
    const colour = (x, y) => [...first.pixels.subarray((y * first.width + x) * 3, (y * first.width + x) * 3 + 3)].map((value) => (value > 200 ? 1 : 0)).join('');
    assert.deepEqual([colour(50, 100), colour(130, 100)], ['001', '100']);
    await app.stored();
    await page.reload();
    await app.until(/^Restored/);
    await app.settle();
    assert.equal(await page.locator('.anno-img').count(), count);
    assert.ok(difference(first, render(await app.exported())) < 0.02);
  }, 90000),
  check('LK-388 stamps with a colour profile and CMYK photos are exported in the colours that the page shows', async ({ open }) => {
    // Four areas. As numbers of Display P3 they look like the four sRGB colours after them.
    const numbers = [[212, 61, 52], [89, 177, 77], [222, 172, 145], [236, 155, 63]], seen = [[231, 40, 40], [42, 180, 60], [231, 169, 140], [250, 150, 29]];
    const areas = numbers.map((rgb) => ['-size', '200x150', `xc:rgb(${rgb})`]);
    const four = (...options) => picture('(', ...areas[0], ...areas[1], '+append', ')', '(', ...areas[2], ...areas[3], '+append', ')', '-append', '-strip', ...options);
    const jpeg = four('-sampling-factor', '4:4:4', '-quality', '95', 'jpg:-'), png = four('png:-'), p3 = colourProfile(DISPLAY_P3);
    const samples = [
      ['p3.jpg', withProfile(jpeg, p3), seen], ['p3.png', withProfile(png, p3), seen], ['p3-cicp.png', withPngChunk(png, 'cICP', Buffer.from([12, 13, 0, 1])), seen],
      ['srgb.jpg', withProfile(jpeg, colourProfile(SRGB)), numbers], ['plain.png', png, numbers], ['cmyk.jpg', four('-colorspace', 'CMYK', '-quality', '95', 'jpg:-')],
    ];
    // WebKit does not read the short way in which a PNG names its colors.
    if (inWebKit) samples.splice(2, 1);
    const app = await studio(open, file('one.pdf', letter(1))), { page } = app;
    for (const [i, [name, data]] of samples.entries()) {
      await page.locator('[data-stamp-file]').setInputFiles(file(name, data, `image/${name.slice(-3) === 'png' ? 'png' : 'jpeg'}`));
      await app.until(/^Stamp image ready/);
      await page.evaluate(() => { document.querySelector('[data-stamp-width]').value = 40; });
      await app.tool('image');
      await app.tap(0.05 + (i % 2) * 0.5, 0.05 + Math.floor(i / 2) * 0.3);
    }
    await app.tool('select');
    await page.waitForFunction((count) => { const all = [...document.querySelectorAll('.anno-img')]; return all.length === count && all.every((node) => node.complete); }, samples.length);
    await app.settle();
    const shot = join(tmpdir(), `localkit-studio-${process.pid}-${Date.now()}.png`);
    await page.locator('[data-rotor]').screenshot({ path: shot });
    const [width, height] = picture(shot, '-format', '%w %h', 'info:').toString().split(' ').map(Number), screen = picture(shot, '-depth', '8', 'rgb:-');
    await rm(shot);
    const bytes = await app.exported(), sheet = render(bytes);
    const colour = (pixels, w, h, x, y) => { const at = (Math.floor(y * h) * w + Math.floor(x * w)) * 3; return [...pixels.subarray(at, at + 3)]; };
    for (const [i, [name, , wanted]] of samples.entries()) for (let part = 0; part < 4; part++) {
      const x = 0.05 + (i % 2) * 0.5 + (part % 2 ? 0.3 : 0.1), y = 0.05 + Math.floor(i / 2) * 0.3 + (part > 1 ? 0.17 : 0.06);
      const shown = colour(screen, width, height, x, y), written = colour(sheet.pixels, sheet.width, sheet.height, x, y);
      if (wanted) near(shown, wanted[part], 5, `${name}, area ${part + 1} on the page`);
      near(written, shown, 5, `${name}, area ${part + 1} in the file`);
    }
    // What has plain colours stays the file that was chosen.
    assert.ok(bytes.includes(jpeg.subarray(-400)));
  }, 90000),
  check('LK-389 a note released outside the page stays there when the mouse comes back', async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1))), { page } = app;
    await app.tool('text');
    await app.tap(0.4, 0.3);
    await app.tool('select');
    const start = await app.place('.anno-text');
    await page.mouse.move(...await app.at(start[0] + 0.01, start[1] + 0.01));
    await page.mouse.down();
    await page.mouse.move(...await app.at(start[0] + 0.21, start[1] + 0.11), { steps: 4 });
    await page.mouse.move(1390, 500, { steps: 3 });
    await page.mouse.up();
    await app.settle();
    const released = await app.place('.anno-text');
    for (const x of [0.6, 0.3, 0.1]) await page.mouse.move(...await app.at(x, 0.5), { steps: 3 });
    await app.settle();
    assert.deepEqual(await app.place('.anno-text'), released);
    // Ink and shapes end in the same way.
    await app.tool('draw');
    await page.mouse.move(...await app.at(0.5, 0.6));
    await page.mouse.down();
    await page.mouse.move(1390, 700, { steps: 4 });
    await page.mouse.up();
    const ink = await app.ink();
    await page.mouse.move(...await app.at(0.1, 0.8), { steps: 5 });
    await app.settle();
    assert.ok(Math.abs(await app.ink() - ink) < 20);
  }),
  check('LK-390 a click with the pen is a dot on the page, in the file and after a reload', async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1))), { page } = app;
    await page.evaluate(() => { document.querySelector('[data-pen-size]').value = 12; });
    await app.tool('draw');
    await page.mouse.move(...await app.at(0.5, 0.5));
    await page.mouse.down();
    // 12 points wide, as large as the preview shows them.
    const wanted = await page.locator('[data-preview]').evaluate((node) => Math.PI * (6 * node.width / 612) ** 2);
    const isDot = async (when) => { const count = await app.ink(); assert.ok(count > wanted * 0.8 && count < wanted * 1.5, `${when}: ${count} pixels instead of ${Math.round(wanted)}`); };
    await isDot('while the button is down');
    await page.mouse.up();
    await app.settle();
    await isDot('after the click');
    const sheet = render(await app.exported());
    assert.ok(hasInk(sheet, [303, 393, 309, 399]) && !hasInk(sheet, [290, 380, 298, 412]) && !hasInk(sheet, [314, 380, 322, 412]), 'the dot in the file');
    await app.stored();
    await page.reload();
    await app.until(/^Restored/);
    await app.settle();
    await isDot('after a reload');
    // A stroke that starts at the dot is a line, not a second dot.
    await app.click('[data-menu-action="undo"]');
    await app.tool('draw');
    await app.drag(0.2, 0.2, 0.6, 0.2);
    await app.click('[data-menu-action="undo"]');
    await app.settle();
    await isDot('after undoing a line');
  }),
  check('LK-390 ink is as sharp in the file after zooming out as before, and lies where it was drawn', async ({ open }) => {
    const app = await studio(open, file('turned.pdf', letter(2, { rotate: (n) => (n - 1) * 90 }))), { page } = app;
    for (const number of [1, 2]) {
      await app.goTo(number);
      await app.tool('draw');
      await app.drag(0.2, 0.3, 0.7, 0.45);
    }
    const before = await app.exported();
    const crisp = [render(before, 1, 100), render(before, 2, 100)];
    await app.zoom(10);
    await app.click('[data-zoom-fit]');
    await app.settle(500);
    const after = await app.exported();
    for (const [i, first] of crisp.entries()) {
      assert.ok(difference(first, render(after, i + 1, 100)) < 0.01, `page ${i + 1}`);
      const [x, y] = [first.width, first.height];
      for (const [left, top] of [[0.2, 0.3], [0.45, 0.375], [0.7, 0.45]]) assert.ok(hasInk(first, [x * left - 5, y * top - 5, x * left + 5, y * top + 5].map(Math.round)), `page ${i + 1} at ${left}`);
    }
    // The file holds a line, not a picture of one.
    assert.equal((await readPdf(after)).pictures, 0);
  }),
  check('LK-391 choosing a page keeps the rail where it is and draws no other thumbnail', async ({ open }) => {
    const app = await studio(open, file('long.pdf', manyPages(200))), { page } = app;
    await page.waitForFunction(() => document.querySelectorAll('.page-card').length === 200);
    await app.settle(1000);
    const card = page.locator('.page-card').nth(149);
    await page.evaluate(() => { const rail = document.querySelector('.pdf-pages-rail'); rail.scrollTop = document.querySelectorAll('.page-card')[149].offsetTop - 100; });
    await app.settle(1500);
    assert.ok(await card.locator('canvas').evaluate((canvas) => [...canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data].some((value, i) => i % 4 < 3 && value > 0 && value < 100)), 'the thumbnail is drawn');
    const place = await page.evaluate(() => { document.querySelectorAll('.page-card').forEach((node) => { node.dataset.same = 'yes'; }); return document.querySelector('.pdf-pages-rail').scrollTop; });
    assert.ok(place > 5000);
    const time = await processorTime(page, async () => {
      await card.evaluate((node) => node.click());
      await app.shows(150);
    });
    assert.equal(await page.evaluate(() => document.querySelector('.pdf-pages-rail').scrollTop), place);
    await app.click('[data-page-next]');
    await app.shows(151);
    assert.equal(await page.evaluate(() => document.querySelector('.pdf-pages-rail').scrollTop), place);
    assert.equal(await page.locator('.page-card[data-same]').count(), 200);
    assert.ok(time < 3000, `${time} ms`);
    assert.deepEqual((await app.rail()).slice(147, 152), [148, 149, 150, 151, 152]);
    // A page further away comes into view, and moving or turning one page keeps all other cards.
    await app.goTo(3);
    const visible = (n) => page.evaluate((i) => { const [view, own] = [document.querySelector('.pdf-pages-rail'), document.querySelectorAll('.page-card')[i]].map((node) => node.getBoundingClientRect()); return own.top >= view.top && own.bottom <= view.bottom + 1; }, n - 1);
    assert.ok(await visible(3));
    await app.click('[data-page-op="right"]');
    await app.click('[data-page-op="rotr"]');
    await app.settle();
    assert.equal(await page.locator('.page-card[data-same]').count(), 200);
    assert.equal(await page.locator('.page-card small').nth(3).textContent(), 'Page 4 · 90°');
    const size = await page.locator('.page-card canvas').nth(3).evaluate((canvas) => canvas.width / canvas.height);
    assert.ok(Math.abs(size - 350 / 400) < 0.02, `${size}`);
  }),
  check('LK-392 JPEG 2000 pictures and Asian text without embedded fonts are shown as in other viewers', async ({ open }) => {
    // ImageMagick from Homebrew writes no JPEG 2000.
    const jp2 = toolCommand('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'gradients=s=120x80:c0=red:c1=blue:x0=0:y0=0:x1=0:y1=79', '-frames:v', '1', '-c:v', 'jpeg2000', '-pix_fmt', 'rgb24', '-f', 'image2pipe', '-']).toString('latin1');
    const sample = pdfFile({
      1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
      3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << /Font << /F1 5 0 R >> /XObject << /Im 4 0 R >> >> /Contents 8 0 R >>',
      4: ['<< /Type /XObject /Subtype /Image /Width 120 /Height 80 /Filter /JPXDecode >>', jp2],
      5: '<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiKakuGo-W5 /Encoding /90ms-RKSJ-H /DescendantFonts [6 0 R] >>',
      6: '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiKakuGo-W5 /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> /DW 1000 /FontDescriptor 7 0 R >>',
      7: '<< /Type /FontDescriptor /FontName /HeiseiKakuGo-W5 /Flags 4 /FontBBox [-92 -250 1010 922] /ItalicAngle 0 /Ascent 752 /Descent -221 /CapHeight 737 /StemV 114 >>',
      8: ['<< >>', 'q 120 0 0 80 20 200 cm /Im Do Q BT /F1 40 Tf 200 100 Td <93FA967B8CEA> Tj ET'],
    });
    const app = await studio(open, file('scan.pdf', sample)), { page } = app;
    await app.click('[data-zoom-actual]');
    await app.settle(1000);
    const shown = await page.locator('[data-preview]').evaluate((canvas) => {
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      return { width: canvas.width, height: canvas.height, pixels: Array.from({ length: canvas.width * canvas.height * 3 }, (_, i) => data[Math.floor(i / 3) * 4 + (i % 3)]) };
    });
    const other = render(sample);
    for (const [name, area] of [['picture', [20, 20, 140, 100]], ['text', [200, 160, 320, 210]]]) {
      assert.ok(hasInk(other, area), `${name} in Poppler`);
      assert.ok(hasInk(shown, area), `${name} in the preview`);
    }
    const thumbnail = await page.locator('.page-card canvas').first().evaluate((canvas) => [...canvas.getContext('2d').getImageData(canvas.width * 0.2, canvas.height * 0.2, 1, 1).data]);
    assert.ok(Math.min(...thumbnail.slice(0, 3)) < 150, `thumbnail ${thumbnail}`);
  }),
  check('LK-393 one worker runs however many documents were opened, and none after leaving', async ({ open }) => {
    const app = await studio(open, file('first.pdf', letter(4))), { page } = app;
    // A worker ends a moment after its document is closed.
    const workers = async (count) => {
      for (let i = 0; i < 300 && page.workers().length !== count; i++) await wait(200);
      assert.equal(page.workers().length, count);
    };
    for (let i = 2; i <= 10; i++) await app.load(file(`file${i}.pdf`, letter(i)));
    await workers(1);
    await app.click('[data-add-blank]');
    await app.until(/^Blank page added/);
    await page.locator('[data-merge-file]').setInputFiles(file('more.pdf', letter(2)));
    await app.until(/^Merged/);
    await workers(1);
    // Undo and Redo need no other document.
    for (const [action, count, last] of [['undo', 11, 11], ['undo', 10, 10], ['redo', 11, 11], ['redo', 13, 13]]) {
      await app.click(`[data-menu-action="${action}"]`);
      await app.settle(500);
      assert.equal((await app.rail()).length, count, action);
      await app.goTo(last);
    }
    assert.ok(await page.locator('[data-preview]').evaluate((canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 < 3 && value < 100)), 'the last page is drawn');
    await page.evaluate(() => { location.hash = '#/browse'; });
    await workers(0);
  }),
  check('LK-394 a restricted PDF opens and merges at once, and one with a password asks for it', async ({ open }) => {
    const app = await studio(open), { page } = app;
    for (const bits of ['256', '128']) await app.load(file('limited.pdf', await protect(letter(2), '', 'owner', bits)));
    assert.match(await statusOf(page), /^Loaded limited\.pdf — 2 pages\. The password protection or restrictions/);
    const locked = file('locked.pdf', await protect(letter(3), 'geheim\xfc', 'owner'));
    const dialog = page.locator('[data-password-dialog]'), field = page.locator('[data-password]');
    const enter = async (password) => { await field.fill(password); await field.press('Enter'); };
    await page.locator('[data-open]').setInputFiles(locked);
    await dialog.waitFor();
    assert.equal(await field.evaluate((node) => node === document.activeElement), true);
    await page.keyboard.press('Escape');
    await app.until(/^locked\.pdf was not opened, because it needs a password/);
    assert.equal((await app.rail()).length, 2);
    await page.locator('[data-open]').setInputFiles(locked);
    await dialog.waitFor();
    await enter('wrong');
    await page.waitForFunction(() => /^That is not the password of locked\.pdf/.test(document.querySelector('[data-password-text]').textContent) && !document.querySelector('[data-password-dialog]').hidden);
    assert.equal(await field.inputValue(), '');
    await enter('geheim\xfc');
    await app.until(/^Loaded locked\.pdf — 3 pages/);
    assert.equal(await dialog.isVisible(), false);
    await page.locator('[data-merge-file]').setInputFiles(locked);
    await dialog.waitFor();
    await enter('geheim\xfc');
    await app.until(/^Merged locked\.pdf — now 6 pages/);
    await app.settle();
    assert.deepEqual(words(await app.exported()).match(/Page \d/g), ['Page 1', 'Page 2', 'Page 3', 'Page 1', 'Page 2', 'Page 3']);
    // The password is not stored.
    await app.stored();
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /geheim/);
    await page.locator('[data-merge-file]').setInputFiles(file('broken.pdf', 'nothing'));
    await app.until(/^broken\.pdf was not merged, because it is damaged or not a PDF file\.$/);
  }, 90000),
  check('LK-395 a line that is moved keeps its length and direction', async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1)));
    await app.click('[data-zoom-actual]');
    await app.settle();
    await app.tool('line');
    await app.drag(0.1, 0.6, 0.3, 0.6);
    await app.tool('select');
    await app.drag(0.2, 0.601, 0.5, 0.751);
    const [x, y, width, height] = await app.place('.shape-el');
    near([x, y, width], [0.4, 0.75, 0.2], 0.01, 'preview');
    assert.ok(height < 0.01);
    const image = render(await app.exported());
    const [left, right, top] = [0.4 * 612, 0.6 * 612, 0.75 * 792].map(Math.round);
    assert.ok(hasInk(image, [left - 3, top - 4, left + 6, top + 6]) && hasInk(image, [right - 6, top - 4, right + 3, top + 6]), 'both ends');
    assert.ok(!hasInk(image, [0, 80, 612, top - 6]) && !hasInk(image, [right + 5, 80, 612, 700]), 'nothing elsewhere');
    // At the edge it stops as a whole.
    await app.drag(0.5, 0.751, 0.01, 0.751);
    near((await app.place('.shape-el')).slice(0, 3), [0, 0.75, 0.2], 0.01, 'at the edge');
  }),
  check('LK-793 the zoom label says how large the page is shown', async ({ open }) => {
    const app = await studio(open, file('two.pdf', manyPages(2, { size: (n) => (n === 1 ? [612, 792] : [1224, 792]) }))), { page } = app;
    const state = () => page.evaluate(() => [parseInt(document.querySelector('[data-zoom-pct]').textContent, 10), document.querySelector('[data-preview]').offsetWidth]);
    for (const [number, width] of [[1, 612], [2, 1224]]) {
      await app.goTo(number);
      for (const zoom of [10, 30, 100, 400]) {
        await app.zoom(zoom);
        const [label, shown] = await state();
        assert.ok(Math.abs(label - shown / width * 100) <= 1, `page ${number}, slider ${zoom}: label ${label}%, shown at ${Math.round(shown / width * 100)}%`);
      }
    }
    // The chosen zoom comes back on a page that can be shown so large.
    await app.goTo(1);
    assert.deepEqual(await state(), [400, 2448]);
  }),
  check('LK-794 the crop fields belong to the page that is shown, and typed values wait for Apply', async ({ open }) => {
    const app = await studio(open, file('three.pdf', letter(3))), { page } = app;
    const fields = () => page.evaluate(() => ['top', 'bottom', 'left', 'right'].map((side) => Number(document.querySelector(`[data-crop-${side}]`).value)));
    const type = (values) => page.evaluate((entries) => { for (const [side, value] of entries) document.querySelector(`[data-crop-${side}]`).value = value; }, Object.entries(values));
    await type({ top: 20, bottom: 30, left: 20, right: 40 });
    await app.click('[data-apply-cropbox]');
    await app.settle();
    await app.goTo(2);
    assert.deepEqual(await fields(), [0, 0, 0, 0]);
    await type({ top: 5 });
    await app.click('[data-zoom-actual]');
    await app.settle();
    assert.deepEqual(await fields(), [5, 0, 0, 0]);
    await app.click('[data-apply-cropbox]');
    await app.settle();
    assert.match(await page.locator('[data-page-info]').textContent(), /cropped T5% B0% L0% R0%/);
    await app.goTo(1);
    assert.deepEqual(await fields(), [20, 30, 20, 40]);
    await app.click('[data-menu-action="undo"]');
    await app.click('[data-menu-action="undo"]');
    await app.settle();
    await app.goTo(1);
    assert.deepEqual(await fields(), [0, 0, 0, 0]);
    // A crop that is too small to count leaves no numbers behind.
    await app.tool('crop');
    await app.drag(0.5, 0.5, 0.505, 0.503);
    assert.deepEqual(await fields(), [0, 0, 0, 0]);
  }),
  check('work of version 1.1.0 opens with its ink and pictures, also on a page whose corners are stored in reverse', async ({ open }) => {
    const sample = pdfFile({
      1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
      3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 600] /Resources << >> >>', 4: '<< /Type /Page /Parent 2 0 R /MediaBox [400 600 0 0] /Resources << >> >>',
    });
    const ink = picture('-size', '300x450', 'xc:none', '-fill', 'red', '-draw', 'rectangle 30,45 90,90', 'png:-');
    const app = await studio(open), { page } = app;
    // Version 1.1.0 took the size of the second page for negative and stored every mark at that corner.
    const mark = (x, y, size) => ({ texts: [{ x, y, str: 'Note', size, color: '#d92d20' }], shapes: [], images: [], scribble: false });
    const state = {
      order: [0, 1].map((src) => ({ src, rot: 0, crop: null })), fields: {},
      annotations: [{ ...mark(200, 300, 18), images: [{ x: 100, y: 400, w: 60, h: 90, blob: 'pdf-stamp-0-0' }], scribble: 'pdf-scribble-0' }, mark(-400, -600, 18)],
    };
    await page.goto('about:blank');
    await page.goBack();
    await page.evaluate(() => { location.hash = '#/browse'; });
    await page.waitForFunction(() => !document.querySelector('#tool-widget'));
    await wait(500);
    await page.evaluate(async ([text, files]) => {
      const folder = await navigator.storage.getDirectory();
      for (const [name, data] of files) {
        const writer = await (await folder.getFileHandle(encodeURIComponent('main:autosave:' + name), { create: true })).createWritable();
        await writer.write(Uint8Array.from(atob(data), (char) => char.charCodeAt(0)));
        await writer.close();
      }
      localStorage.setItem('localkit:autosave-pdf', text);
    }, [JSON.stringify(state), [['pdf-src', sample], ['pdf-stamp-0-0', ink], ['pdf-scribble-0', ink]].map(([name, data]) => [name, data.toString('base64')])]);
    await page.evaluate(() => { location.hash = '#/tool/pdf-suite'; });
    await app.until(/^Restored your autosaved PDF\.$/);
    await app.settle();
    near((await app.place('.anno-text')).slice(0, 2), [0.5, 0.5], 0.01, 'note');
    // New ink joins the old, which is no worse after zooming out.
    await app.tool('draw');
    await app.drag(0.6, 0.8, 0.9, 0.8);
    await app.zoom(10);
    await app.click('[data-zoom-fit]');
    await app.settle(500);
    await app.goTo(2);
    const [x, y] = await app.place('.anno-text');
    assert.ok(x > 0.5 && x < 0.95 && y > 0.5 && y < 0.98, `the note lies at ${x}, ${y}`);
    const bytes = await app.exported(), [first, second] = [1, 2].map((n) => render(bytes, n));
    for (const [name, area] of Object.entries({ ink: [42, 62, 118, 118], 'new ink': [240, 476, 360, 484], stamp: [106, 410, 118, 418] })) assert.ok(hasInk(first, area), name);
    assert.ok(!hasInk(first, [0, 0, 400, 58]) && !hasInk(first, [0, 122, 400, 295]), 'nothing else');
    assert.ok(hasInk(second, [Math.floor(x * 400), Math.floor(y * 600), 400, 600]), 'the note of the second page');
  }),
  check('a file that is still loading when PDF Studio is left does not replace the stored document', async ({ open }) => {
    const blank = (count) => pdfFile({
      1: '<< /Type /Catalog /Pages 2 0 R >>', 2: `<< /Type /Pages /Count ${count} /Kids [${Array.from({ length: count }, (_, i) => `${i + 3} 0 R`).join(' ')}] >>`,
      ...Object.fromEntries(Array.from({ length: count }, (_, i) => [i + 3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> >>'])),
    });
    const upload = (name, count) => ({ name, mimeType: 'application/pdf', buffer: blank(count) });
    const app = await studio(open, upload('mine.pdf', 2), { init: () => {
      for (const kind of ['arrayBuffer', 'text']) {
        const read = Blob.prototype[kind];
        Blob.prototype[kind] = async function (...args) { if (this.name === 'slow.pdf') { await new Promise((done) => { setTimeout(done, 3000); }); window.slowRead = true; } return read.apply(this, args); };
      }
    } }), { page } = app;
    const visit = async (tool) => { await page.evaluate((hash) => { location.hash = hash; }, tool); await wait(400); };
    const cards = () => page.locator('[data-page-grid] .page-card').count();
    await app.stored();
    await page.locator('[data-open]').setInputFiles(upload('slow.pdf', 5));
    await wait(300);
    await visit('#/browse');
    await visit('#/tool/pdf-suite');
    await app.until(/^Restored/);
    await page.waitForFunction(() => window.slowRead);
    await wait(3000);
    assert.equal(await cards(), 2, 'pages after the file was read');
    await visit('#/browse');
    await visit('#/tool/pdf-suite');
    await app.until(/^Restored/);
    assert.equal(await cards(), 2, 'pages at the next visit');
  }),
  check('no part of a Studio slides over another while a narrow page scrolls', async ({ open }) => {
    for (const width of [390, 1000, 1280]) {
      const session = await open({ viewport: { width, height: 800 } });
      for (const [tool, part] of [
        ['pdf-suite', '.pdf-pages-rail'], ['image-editor', '.editor-side'], ['data-suite', '.data-side'], ['video-suite', '.video-side'], ['audio-suite', '.audio-side'],
        ['text-suite', '.text-side'], ['vector-suite', '.vector-side'], ['document-suite', '.document-side'], ['social-suite', '.social-inspector'], ['gif-editor', '.gif-options'],
      ]) {
        const page = await session.openTool(tool);
        await page.locator(part).first().waitFor({ state: 'attached' });
        const over = await page.locator(part).first().evaluate((node) => {
          const found = [];
          for (let y = 0; y < document.documentElement.scrollHeight; y += 200) {
            scrollTo({ top: y, behavior: 'instant' });
            const boxes = [...node.parentElement.children].filter((child) => child.offsetHeight && getComputedStyle(child).position !== 'absolute').map((child) => [child.className, child.getBoundingClientRect()]);
            boxes.forEach(([name, a], i) => boxes.slice(i + 1).forEach(([other, b]) => {
              if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) found.push(`${name} and ${other} at ${y}`);
            }));
          }
          return found;
        });
        assert.deepEqual(over, [], `${tool}, ${width} pixels wide`);
      }
      await session.close?.();
    }
  }),
  check('the tools and side panels of the Studios stay in view while a long page scrolls', async ({ open }) => {
    const session = await open({ viewport: { width: 1280, height: 800 } });
    for (const [tool, ...parts] of [
      ['pdf-suite', '.pdf-side', '.pdf-pages-rail', '.editor-toolbar'], ['image-editor', '.editor-side', '.editor-toolbar'], ['data-suite', '.data-side'], ['video-suite', '.video-side'],
      ['audio-suite', '.audio-side'], ['text-suite', '.text-side'], ['vector-suite', '.vector-side'], ['document-suite', '.document-side'], ['social-suite', '.social-inspector'], ['gif-editor', '.gif-options'],
    ]) {
      const page = await session.openTool(tool);
      for (const part of parts) {
        await page.locator(part).first().waitFor({ state: 'attached' });
        const [top, bottom] = await page.locator(part).first().evaluate((node) => {
          node.parentElement.style.minHeight = '3000px';
          scrollTo({ top: 900, behavior: 'instant' });
          const { top: start, bottom: end } = node.getBoundingClientRect();
          return [start, end];
        });
        assert.ok(top >= 0 && top < 40 && bottom > 60 && bottom <= 800, `${tool} ${part}: ${Math.round(top)} to ${Math.round(bottom)}`);
      }
    }
  }),
  check('text, highlights, shapes, lines and pictures are put on a page and moved with the keyboard only', async ({ open }) => {
    const app = await studio(open, file('three.pdf', letter(3))), { page } = app;
    // Goes through the page with Tab until a control is reached.
    const tabTo = async (selector, key = 'Shift+Tab') => {
      for (let i = 0; i < 80; i++) {
        if (await page.evaluate((name) => document.activeElement.matches(name), selector)) return;
        await page.keyboard.press(key);
      }
      assert.fail(`${key} does not lead to ${selector}`);
    };
    const enter = async (name, text) => { await tabTo(`[data-opt-pdf]:not([hidden]) ${name}`); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type(String(text)); };
    const choose = async (tool) => { await page.locator(`[data-pdf-tool="${tool}"]`).focus(); await page.keyboard.press('Enter'); };
    const added = async (pattern, kind) => {
      await app.until(pattern);
      await page.waitForFunction((name) => document.activeElement.parentElement?.matches('[data-annotations]') && document.activeElement.dataset.kind === name, kind);
    };
    await choose('text');
    await enter('[data-place-top]', 30);
    await enter('[data-place-left]', 20);
    await enter('[data-anno-text]', 'Approved');
    await page.keyboard.press('Enter');
    await added(/^Text "Approved" added to page 1, 20% from the left and 30% from the top\. The arrow keys move it/, 'text');
    near((await app.place('.anno-text')).slice(0, 2), [0.2, 0.3], 0.004, 'text');
    // 10 and 3 points, which are one step of the history
    await page.keyboard.press('Shift+ArrowRight');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
    await app.until(/^Text "Approved" moved: 21\.6% from the left and 30\.4% from the top\.$/);
    near((await app.place('.anno-text')).slice(0, 2), [0.2 + 10 / 612, 0.3 + 3 / 792], 0.004, 'moved text');
    assert.match(await page.locator('[data-page-info]').textContent(), /^Page 1 of 3 /, 'the arrow keys leave the page alone');
    await page.keyboard.press('ControlOrMeta+Z');
    await app.until(/^Undo: Move annotation/);
    near((await app.place('.anno-text')).slice(0, 2), [0.2, 0.3], 0.004, 'text after Undo');
    await page.keyboard.press('ArrowRight');
    await app.until(/^Text "Approved" moved: 20\.2%/);
    await page.keyboard.press('Escape');
    assert.ok(await page.evaluate(() => document.activeElement.matches('[data-opt-pdf=text] [data-add-mark]')));

    for (const [tool, pattern] of [['highlight', /^Highlight added/], ['rect', /^Rectangle added/], ['ellipse', /^Ellipse added/]]) {
      await choose(tool);
      for (const [name, value] of [['height', 10], ['width', 30], ['top', 50], ['left', 40]]) await enter(`[data-place-${name}]`, value);
      await tabTo('[data-opt-pdf]:not([hidden]) [data-add-mark]', 'Tab');
      await page.keyboard.press('Space');
      await added(pattern, 'shape');
    }
    await choose('line');
    for (const [name, value] of [['to-top', 60], ['to-left', 90], ['from-top', 80], ['from-left', 10]]) await enter(`[data-place-${name}]`, value);
    await page.keyboard.press('Enter');
    await added(/^Line added to page 1, 10% from the left and 60% from the top/, 'shape');
    await choose('image');
    await tabTo('[data-opt-pdf=image] [data-add-mark]');
    await page.keyboard.press('Enter');
    await app.until(/^Choose a stamp image first/);
    await page.locator('[data-stamp-file]').setInputFiles(file('green.png', picture('-size', '40x20', 'xc:#00c000', 'png:-'), 'image/png'));
    await app.until(/^Stamp image ready/);
    for (const [name, value] of [['top', 100], ['left', 0]]) await enter(`[data-place-${name}]`, value);
    await enter('[data-stamp-width]', 20);
    await page.keyboard.press('Enter');
    await added(/^Image stamp added/, 'image');
    assert.match(await page.locator('[data-page-info]').textContent(), / · 1 text, 1 image stamp, 4 shapes/);

    // Poppler shows them there. The picture was to be below the page and is at its lower edge.
    const { width, height, pixels } = render(await app.exported());
    const area = (matches) => {
      let [left, top, right, bottom] = [width, height, 0, 0];
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (matches(...pixels.subarray((y * width + x) * 3, (y * width + x) * 3 + 3))) { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1); }
      return [left / width, top / height, right / width, bottom / height];
    };
    near(area((r, g, b) => r < 90 && g > 150 && b < 90), [0, 1 - 0.1 * 612 / 792, 0.2, 1], 0.005, 'picture in the file');
    near(area((r, g, b) => r < 80 && g < 130 && b > 200), [0.1, 0.5, 0.9, 0.8], 0.006, 'line and rectangle in the file');
    near(area((r, g, b) => r > 230 && g > 220 && b < 215), [0.4, 0.5, 0.7, 0.6], 0.006, 'highlight in the file');
    near(area((r, g, b) => r > 190 && g < 90 && b < 90).slice(0, 2), [0.2, 0.3], 0.02, 'text in the file');
  }, 120000),
  check('the fields for the place of a mark mean the page as it is seen, also when it is turned', async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1))), { page } = app;
    await page.locator('[data-stamp-file]').setInputFiles(file('green.png', picture('-size', '40x20', 'xc:#00c000', 'png:-'), 'image/png'));
    await app.until(/^Stamp image ready/);
    for (const turn of [90, 180, 270]) {
      await app.click('[data-page-op="rotr"]');
      await page.waitForFunction((angle) => document.querySelector('[data-page-info]').textContent.includes(`rotated ${angle}°`), turn);
      for (const [tool, kind] of [['text', 'text'], ['image', 'image'], ['rect', 'shape']]) {
        await app.tool(tool);
        const panel = page.locator('[data-opt-pdf]:not([hidden])');
        await panel.locator('[data-place-left]').fill('15');
        await panel.locator('[data-place-top]').fill('35');
        await panel.locator('[data-add-mark]').click();
        await app.until(/ added to page 1, 15% from the left and 35% from the top/);
        const place = () => page.evaluate(() => { const [mark, sheet] = [document.activeElement, document.querySelector('[data-rotor]')].map((node) => node.getBoundingClientRect()); return [(mark.x - sheet.x) / sheet.width, (mark.y - sheet.y) / sheet.height]; });
        await page.waitForFunction((name) => document.activeElement.dataset.kind === name, kind);
        const before = await place();
        near(before, [0.15, 0.35], 0.012, `${tool}, turned by ${turn}`);
        await page.keyboard.press('Shift+ArrowRight');
        const after = await place(), across = turn === 180 ? 612 : 792;
        near(after, [before[0] + 10 / across, before[1]], 0.003, `${tool}, turned by ${turn}, moved to the right`);
        await app.click('[data-menu-action="undo"]');
        await app.until(/^Undo: Move/);
        await app.click('[data-menu-action="undo"]');
        await app.until(/^Undo: Add/);
      }
    }
  }),
  check('on a phone the finished file is offered under the message, and the pages are one row between the tools and the page', async ({ open }) => {
    const app = await studio(open, file('nine.pdf', letter(9)), { plainHttp: true, viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } }), { page } = app;
    const box = (selector) => page.locator(selector).first().evaluate((node) => { const { top, bottom, left, right } = node.getBoundingClientRect(); return { top, bottom, left, right }; });
    const [tools, sheet] = [await box('.pdf-toolbar'), await box('[data-inner]')];
    assert.ok(sheet.top - tools.bottom < 320, `the page begins ${Math.round(sheet.top - tools.bottom)} pixels below the tools`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await app.tool('text');
    await page.locator('[data-opt-pdf=text] [data-add-mark]').tap();
    await app.until(/^Text "Note" added/);
    // The card of the current page comes into view in its row.
    await app.goTo(8);
    const [card, row] = [await box('.page-card.is-active'), await box('[data-page-grid]')];
    assert.ok(card.left >= row.left - 1 && card.right <= row.right + 1, JSON.stringify([card, row]));
    await page.evaluate(() => scrollTo(0, 0));
    await page.locator('[data-export]').tap();
    await app.until(/^Exported 9 pages/);
    const link = page.locator('a', { hasText: 'Download edited-document.pdf' }).first();
    const [message, offer] = [await box('#tool-widget [role=status]'), await link.boundingBox()];
    assert.ok(offer.y >= message.bottom - 1 && offer.y - message.bottom < 60 && offer.y + offer.height < 844, JSON.stringify([message, offer]));
    // A changed document is another file. The page stays where it is while something is dragged.
    await app.goTo(1);
    await app.tool('select');
    await page.locator('.anno-text').scrollIntoViewIfNeeded();
    const mark = await page.locator('.anno-text').boundingBox(), before = await box('[data-inner]');
    await page.mouse.move(mark.x + 5, mark.y + 5);
    await page.mouse.down();
    await page.mouse.move(mark.x + 45, mark.y + 45, { steps: 4 });
    assert.deepEqual([(await box('[data-inner]')).top, await link.count()], [before.top, 1]);
    const moved = await page.locator('.anno-text').boundingBox();
    near([moved.x, moved.y], [mark.x + 40, mark.y + 40], 1.5, 'dragged text');
    await page.mouse.up();
    await page.waitForFunction(() => ![...document.querySelectorAll('#tool-widget a[download]')].length);
  }),
  check('a page number that is typed while the page is being drawn stays and is used', async ({ open }) => {
    const init = () => {
      const frame = window.requestAnimationFrame.bind(window), held = [];
      window.holdFrames = false;
      window.requestAnimationFrame = (work) => (window.holdFrames ? held.push(work) : frame(work));
      window.goOn = () => { window.holdFrames = false; held.splice(0).forEach(frame); };
    };
    const app = await studio(open, file('two.pdf', letter(2)), { init }), { page } = app, jump = page.locator('[data-page-jump]');
    const status = (text) => page.locator('#tool-widget [role=status]', { hasText: text }).first().waitFor();
    await app.goTo(2);
    await page.evaluate(() => { window.holdFrames = true; });
    await page.locator('[data-open]').setInputFiles(file('twenty.pdf', letter(20)));
    await status(/^Loaded twenty\.pdf — 20 pages\./);
    await jump.focus();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('17');
    await page.evaluate(() => window.goOn());
    await app.shows(1);
    assert.equal(await jump.inputValue(), '17');
    await page.keyboard.press('Enter');
    await app.shows(17);
    // A number that no page has becomes the nearest one, and the field shows it.
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('99');
    await page.keyboard.press('Enter');
    await app.shows(20);
    assert.equal(await jump.inputValue(), '20');
  }),
  check('one page is a page, not pages', async ({ open }) => {
    const { page } = await studio(open, file('one.pdf', letter(1)));
    assert.equal(await statusOf(page), 'Loaded one.pdf — 1 page.');
  }),
  check('a file whose end is missing opens with a note, also when it is merged', async ({ open }) => {
    const whole = Buffer.from(letter(3)), cut = file('cut.pdf', whole.subarray(0, whole.lastIndexOf('\nxref') + 1));
    const note = /The end of “cut\.pdf” is missing\. .* parts of them can be missing\.$/;
    const app = await studio(open, cut), { page } = app;
    assert.match(await statusOf(page), /^Loaded cut\.pdf — 3 pages\./);
    assert.match(await statusOf(page), note);
    await app.load(file('whole.pdf', whole));
    assert.equal(await statusOf(page), 'Loaded whole.pdf — 3 pages.');
    await page.locator('[data-merge-file]').setInputFiles(cut);
    await app.until(/^Merged cut\.pdf — now 6 pages\./);
    assert.match(await statusOf(page), note);
    // The tools stand above the page on a phone.
    assert.doesNotMatch(await page.locator('.pdf-studio').evaluate((node) => node.textContent), /tool on the left/);
  }),
  check('a press on the page while a page number is being typed turns the page and changes nothing', async ({ open }) => {
    const app = await studio(open, file('sizes.pdf', manyPages(2, { size: (n) => (n === 1 ? [612, 792] : [300, 300]) }))), { page } = app, jump = page.locator('[data-page-jump]');
    const type = async (number) => { await jump.focus(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type(String(number)); };
    await app.tool('text');
    await app.tap(0.5, 0.8);
    await app.tool('select');
    const before = await app.place('.anno-text');
    // Without and with a movement, to a page of another size and to a copy of the same page
    for (const copy of [false, true]) {
      if (copy) { await app.click('[data-page-op="dup"]'); await app.shows(2); await app.goTo(1); }
      for (const [x, y] of [[0.505, 0.805], [0.6, 0.7]]) {
        await app.shows(1);
        await type(2);
        await app.drag(0.505, 0.805, x, y);
        await app.shows(2);
        await app.settle(100);
        if (copy) near(await app.place('.anno-text'), before, 0.002, 'text of the copy');
        await app.goTo(1);
        near(await app.place('.anno-text'), before, 0.002, 'text');
      }
    }
    // Nothing is drawn on the page that goes away either.
    await app.tool('draw');
    await type(3);
    await app.drag(0.2, 0.2, 0.4, 0.4);
    await app.shows(3);
    await app.goTo(1);
    assert.equal(await app.ink(), 0);
    // The number of the page that is shown leaves the press as it is.
    await app.tool('select');
    await type(1);
    await app.drag(0.505, 0.805, 0.605, 0.705);
    near((await app.place('.anno-text')).slice(0, 2), [before[0] + 0.1, before[1] - 0.1], 0.004, 'dragged text');
    await app.click('[data-menu-action="undo"]');
    await app.until(/^Undo: Move annotation/);
    near(await app.place('.anno-text'), before, 0.002, 'text after Undo');
  }),
  check('a text that is longer than the page begins on it at every turn, and the arrow keys move it in their direction only', async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1))), { page } = app;
    // Where the focused mark is on the page as it is seen, in points of the page
    const place = () => page.evaluate(() => { const [mark, sheet] = [document.activeElement, document.querySelector('[data-rotor]')].map((node) => node.getBoundingClientRect()), scale = document.querySelector('[data-preview]').clientWidth / 612; return [mark.x - sheet.x, mark.y - sheet.y, mark.width, mark.height].map((value) => value / scale); });
    const add = async (tool, kind) => { await page.locator('[data-opt-pdf]:not([hidden]) [data-add-mark]').click(); await app.until(new RegExp(`^${tool}.* added to page 1`)); await page.waitForFunction((name) => document.activeElement.dataset.kind === name, kind); };
    const step = async (key, [x, y], what) => {
      const [left, top] = await place();
      await page.keyboard.press(key);
      near((await place()).slice(0, 2), [left + x, top + y], 0.6, `${what}, ${key}`);
    };
    await page.locator('[data-stamp-file]').setInputFiles(file('tall.png', picture('-size', '20x100', 'gradient:red-blue', 'png:-'), 'image/png'));
    await app.until(/^Stamp image ready/);
    await app.tool('image');
    await page.locator('[data-stamp-width]').fill('50');
    await app.tool('text');
    await page.locator('[data-anno-text]').fill('BEGIN page was checked and approved by the office on 24 December 2026, see the attached letter for all of the details, and answer the questions in it by the end of January END');
    for (const [name, value] of [['left', 10], ['top', 40]]) await page.locator(`[data-opt-pdf=text] [data-place-${name}]`).fill(String(value));
    for (const turn of [0, 90, 180, 270]) {
      if (turn) await app.click('[data-page-op="rotr"]');
      await page.waitForFunction((angle) => !angle || document.querySelector('[data-page-info]').textContent.includes(`rotated ${angle}°`), turn);
      await app.tool('text');
      await add('Text', 'text');
      assert.doesNotMatch(await statusOf(page), /-\d/, `text, turned by ${turn}`);
      const found = words(await app.exported());
      assert.match(found, /BEGIN/, `text, turned by ${turn}`);
      const [[key, by], [back, less]] = [['ArrowUp', [0, -1]], ['ArrowDown', [0, 1]]];
      await step(key, by, `text, turned by ${turn}`);
      await step(back, less, `text, turned by ${turn}`);
      await app.until(/^Text .* moved: /);
      assert.doesNotMatch(await statusOf(page), /-\d/, `text, turned by ${turn}`);
      // A picture that is higher than the page begins at its upper edge and moves sideways only.
      await app.tool('image');
      await add('Image stamp', 'image');
      assert.doesNotMatch(await statusOf(page), /-\d/, `picture, turned by ${turn}`);
      const picturePlace = await place();
      assert.ok(Math.abs(picturePlace[1]) < 1, `picture, turned by ${turn}: ${picturePlace.map(Math.round)}`);
      await step('ArrowLeft', [-1, 0], `picture, turned by ${turn}`);
      await app.click('[data-clear-anno]');
      await app.until(/^Page annotations cleared/);
      await app.settle(100);
    }
  }, 120000),
  check('a text or picture at the lower edge stays there, and an arrow key or a drag that moves nothing changes nothing', async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1))), { page } = app;
    await page.locator('[data-stamp-file]').setInputFiles(file('green.png', picture('-size', '40x20', 'xc:#00c000', 'png:-'), 'image/png'));
    await app.until(/^Stamp image ready/);
    for (const [tool, selector, said] of [['image', '.anno-img', /^Image stamp added/], ['text', '.anno-text', /^Text "Note" added/]]) {
      await app.tool(tool);
      await page.locator(`[data-opt-pdf=${tool}] [data-place-left]`).fill('40');
      await page.locator(`[data-opt-pdf=${tool}] [data-place-top]`).fill('100');
      await page.locator(`[data-opt-pdf=${tool}] [data-add-mark]`).click();
      await app.until(said);
      await app.exported();
      const before = await app.place(selector), link = page.locator('[data-export-result] a');
      await page.locator(selector).focus();
      for (const key of ['ArrowDown', 'Shift+ArrowDown']) await page.keyboard.press(key);
      await app.tool('select');
      await app.drag(before[0] + 0.01, before[1] + 0.01, before[0] + 0.01, 0.999);
      await app.settle(600);
      assert.match(await statusOf(page), /^Exported 1 page\./);
      assert.deepEqual([await app.place(selector), await link.count()], [before, 1], tool);
      // It goes up again at once.
      await page.locator(selector).focus();
      await page.keyboard.press('Shift+ArrowUp');
      await app.until(/ moved: /);
      near((await app.place(selector)).slice(0, 2), [before[0], before[1] - 10 / 792], 0.002, tool);
      assert.equal(await link.count(), 0);
      await app.click('[data-menu-action="undo"]');
      await app.until(/^Undo: Move annotation/);
      await app.click('[data-menu-action="undo"]');
      await app.until(new RegExp(`^Undo: Add ${tool}`));
    }
  }),
  ...[false, true].map((touch) => check(`lines, thin shapes and small texts can be grabbed from beside them with a ${touch ? 'finger' : 'mouse'}, and what lies there comes first`, async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1)), touch ? { viewport: { width: 800, height: 1200 }, context: { hasTouch: true } } : {}), { page } = app, beside = touch ? 20 : 11;
    const box = (selector) => page.locator(selector).first().evaluate((node) => { const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height }; });
    const put = async (tool, fields) => {
      await app.tool(tool);
      const panel = page.locator('[data-opt-pdf]:not([hidden])');
      for (const [name, value] of Object.entries(fields)) await panel.locator(`[data-${name}]`).fill(String(value));
      await panel.locator('[data-add-mark]').click();
      await app.until(/ added to page 1/);
      await app.settle(150);
    };
    const drag = async (x, y, by) => {
      if (touch) {
        const client = await page.context().newCDPSession(page), points = (dy) => [{ x, y: y + dy }];
        await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(0) });
        for (let i = 1; i <= 5; i++) await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(by * i / 5) });
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + by, { steps: 5 });
        await page.mouse.up();
      }
      await app.settle(200);
    };
    const scroll = () => page.evaluate(() => [scrollY, document.querySelector('[data-preview-wrap]').scrollTop]);
    for (const [tool, fields, selector] of [
      ['line', { 'place-from-left': 30, 'place-from-top': 30, 'place-to-left': 60, 'place-to-top': 30 }, '.shape-el'],
      ['highlight', { 'place-left': 30, 'place-top': 30, 'place-width': 30, 'place-height': 0 }, '.shape-el'],
      ['text', { 'anno-size': 6, 'place-left': 40, 'place-top': 30 }, '.anno-text'],
    ]) {
      await put(tool, fields);
      await app.tool('select');
      await page.locator(selector).scrollIntoViewIfNeeded();
      const start = await box(selector), rest = await scroll(), middle = start.x + start.width / 2, center = start.y + start.height / 2;
      // Too far away: nothing moves.
      if (!touch) { await drag(middle, center - beside * 2, 40); near([(await box(selector)).y], [start.y], 0.5, `${tool}, from far away`); }
      for (const side of [-1, 1]) {
        const from = await box(selector);
        await drag(middle, from.y + from.height / 2 + side * beside, 60);
        near([(await box(selector)).x, (await box(selector)).y], [from.x, from.y + 60], 1.5, `${tool}, ${touch ? 'finger' : 'mouse'}, side ${side}`);
        assert.ok(await page.locator(selector).evaluate((node) => node === document.activeElement), `${tool}: the arrow keys move it now`);
      }
      assert.deepEqual(await scroll(), rest, `${tool}: the page stays`);
      // Elsewhere a finger scrolls the page.
      if (touch) { await drag(middle, start.y + 200, -150); assert.notDeepEqual(await scroll(), rest, `${tool}: a finger beside no mark`); }
      await app.click('[data-clear-anno]');
      await app.until(/^Page annotations cleared/);
      await app.settle(100);
    }
    // A slanted line, from beside its middle
    await put('line', { 'place-from-left': 20, 'place-from-top': 20, 'place-to-left': 60, 'place-to-top': 50 });
    await app.tool('select');
    let line = await box('.shape-el');
    const across = Math.hypot(line.width, line.height), middle = [line.x + line.width / 2, line.y + line.height / 2];
    await drag(middle[0] + line.height / across * (beside - 1), middle[1] - line.width / across * (beside - 1), 50);
    near([(await box('.shape-el')).y], [line.y + 50], 1.5, 'slanted line');
    // A text right above a line is taken itself, although the line was added later.
    await put('text', { 'anno-size': 18, 'place-left': 40, 'place-top': 70 });
    let text = await box('.anno-text');
    const sheet = await box('[data-inner]'), at = (text.y + text.height + 3 - sheet.y) / sheet.height * 100;
    await put('line', { 'place-from-left': 30, 'place-from-top': at, 'place-to-left': 70, 'place-to-top': at });
    await app.tool('select');
    [text, line] = [await box('.anno-text'), await box('.shape-el >> nth=1')];
    await drag(text.x + text.width / 2, text.y + text.height - 3, 30);
    near([(await box('.anno-text')).y, (await box('.shape-el >> nth=1')).y], [text.y + 30, line.y], 1.5, 'text beside a line');
  }, 120000)),
  ...[false, true].map((touch) => check(`a line, a thin highlight or a small text on top of a larger mark can be grabbed from beside it with a ${touch ? 'finger' : 'mouse'}, and the larger one everywhere else`, async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1)), touch ? { viewport: { width: 800, height: 1200 }, context: { hasTouch: true } } : {}), { page } = app, far = touch ? 20 : 11;
    await page.locator('[data-stamp-file]').setInputFiles(file('red.png', picture('-size', '60x30', 'xc:#c01010', 'png:-'), 'image/png'));
    await app.until(/^Stamp image ready/);
    const put = async (tool, fields) => {
      await app.tool(tool);
      const panel = page.locator('[data-opt-pdf]:not([hidden])');
      for (const [name, value] of Object.entries(fields)) await panel.locator(`[data-${name}]`).fill(String(value));
      await panel.locator('[data-add-mark]').click();
      await app.until(/ added to page 1/);
      await app.settle(150);
    };
    // The kind of mark that a press takes, `down` pixels below the middle of a mark
    const taken = async (selector, down, side = 0) => {
      await page.evaluate(() => document.activeElement.blur());
      const [x, y] = await page.locator(selector).last().evaluate((node, share) => { const box = node.getBoundingClientRect(); return [box.x + box.width * (0.5 + share), box.y + box.height / 2]; }, side);
      if (touch) await page.touchscreen.tap(x, y + down); else await page.mouse.click(x, y + down);
      await app.settle(80);
      return page.evaluate(() => document.activeElement.getAttribute('aria-label')?.split(/[ ,]/)[0]);
    };
    const large = { 'place-left': 10, 'place-top': 20, 'place-width': 70, 'place-height': 25 };
    const line = ['line', { 'place-from-left': 20, 'place-from-top': 30, 'place-to-left': 60, 'place-to-top': 30 }, 'Line', '.shape-el'];
    for (const [below, name, fields] of [['rect', 'Rectangle', large], ['highlight', 'Highlight', large], ['ellipse', 'Ellipse', large], ['image', 'Image', { 'stamp-width': 60, 'place-left': 10, 'place-top': 18 }]]) {
      for (const [tool, place, thin, selector] of below === 'rect' ? [line, ['highlight', { 'place-left': 30, 'place-top': 30, 'place-width': 30, 'place-height': 0 }, 'Highlight', '.shape-el']] : [line]) {
        await put(below, fields);
        await put(tool, place);
        await app.tool('select');
        await page.locator(selector).last().scrollIntoViewIfNeeded();
        for (const down of [-far, -4, 0, 4, far]) assert.equal(await taken(selector, down), thin, `${tool} on ${below}, ${down} pixels beside it`);
        for (const down of [-far * 2.2, far * 2.2]) assert.equal(await taken(selector, down), name, `${below} below ${tool}, ${down} pixels beside it`);
        await app.click('[data-clear-anno]');
        await app.settle(150);
      }
    }
    // What was drawn later than the line comes first where it lies.
    await put(...line);
    await put('rect', large);
    await app.tool('select');
    assert.equal(await page.locator('.shape-el').first().evaluate((node, down) => { const box = node.getBoundingClientRect(); return document.elementFromPoint(box.x + box.width / 2, box.y + down) !== node; }, 4), true);
    for (const down of [4, far]) {
      await page.evaluate(() => document.activeElement.blur());
      const [x, y] = await page.locator('.shape-el').first().evaluate((node) => { const box = node.getBoundingClientRect(); return [box.x + box.width / 2, box.y]; });
      if (touch) await page.touchscreen.tap(x, y + down); else await page.mouse.click(x, y + down);
      await app.settle(80);
      assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), /^Rectangle/, `a rectangle on a line, ${down} pixels beside the line`);
    }
    // A text that a line goes through can still be grabbed above and below the line.
    await app.click('[data-clear-anno]');
    await put('text', { 'anno-text': 'Through and through', 'anno-size': 30, 'place-left': 20, 'place-top': 30 });
    const middle = await page.evaluate(() => { const [text, sheet] = ['.anno-text', '[data-inner]'].map((name) => document.querySelector(name).getBoundingClientRect()); return (text.y + text.height / 2 - sheet.y) / sheet.height * 100; });
    await put('line', { 'place-from-left': 20, 'place-from-top': middle, 'place-to-left': 60, 'place-to-top': middle });
    await app.tool('select');
    assert.deepEqual([await taken('.shape-el', 4), await taken('.shape-el', -14), await taken('.shape-el', 14)], ['Line', 'Text', 'Text']);
  }, 120000)),
  check('a double click on Add to page puts one mark there, and later clicks and other places are further ones', async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1))), { page } = app, marks = () => page.locator('[data-annotations] > *').count();
    let expected = 0;
    for (const tool of ['highlight', 'text', 'line']) {
      await app.tool(tool);
      const add = page.locator('[data-opt-pdf]:not([hidden]) [data-add-mark]');
      await add.dblclick();
      await app.settle();
      assert.equal(await marks(), ++expected, `${tool}, double click`);
      await app.settle(500);
      await add.click();
      await app.settle();
      assert.equal(await marks(), ++expected, `${tool}, another click`);
    }
    // Enter does the same, also for two places that follow each other at once.
    await app.tool('highlight');
    await page.evaluate(() => {
      const field = document.querySelector('[data-opt-pdf="highlight"] [data-place-top]'), enter = () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      field.value = 40; enter(); enter();
      field.value = 60; enter();
    });
    await app.settle();
    assert.equal(await marks(), expected + 2);
  }),
  check('the message about a moved mark does not replace a newer message', async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1))), { page } = app;
    await app.tool('text');
    await app.tap(0.3, 0.3);
    await app.tool('select');
    await page.locator('.anno-text').focus();
    await page.keyboard.press('ArrowDown');
    await app.until(/^Text "Note" moved: /);
    await page.evaluate(() => {
      document.querySelector('.anno-text').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      document.querySelector('[data-export]').click();
    });
    await page.locator('[data-export-result] a').waitFor();
    await app.settle(700);
    assert.match(await statusOf(page), /^Exported 1 page\./);
  }),
  check('a stamp is as wide and high on the page as in the file, however high it is', async ({ open }) => {
    const app = await studio(open, null, { viewport: { width: 1400, height: 1100 } }), { page } = app;
    for (const [size, width, share] of [['300x300', 90, 0.9 * 612 / 792], ['300x600', 60, 1.2 * 612 / 792], ['20x100', 50, 2.5 * 612 / 792]]) {
      await app.load(file('one.pdf', letter(1)));
      await page.locator('[data-stamp-file]').setInputFiles(file('red.png', picture('-size', size, 'gradient:#c01010-#1010c0', 'png:-'), 'image/png'));
      await app.until(/^Stamp image ready/);
      await app.tool('image');
      const panel = page.locator('[data-opt-pdf="image"]');
      for (const [name, value] of [['stamp-width', width], ['place-left', 0], ['place-top', 0]]) await panel.locator(`[data-${name}]`).fill(String(value));
      await panel.locator('[data-add-mark]').click();
      await app.until(/ added to page 1/);
      await app.settle();
      near(await app.place('.anno-img'), [0, 0, width / 100, share], 0.003, size);
      // The same part of the picture stands in the middle of the page as in the file.
      const [r, g, b] = await page.locator('.anno-img').evaluate(async (node) => {
        await node.decode();
        const canvas = document.createElement('canvas'), sheet = document.querySelector('[data-inner]').getBoundingClientRect(), own = node.getBoundingClientRect(), ctx = canvas.getContext('2d');
        [canvas.width, canvas.height] = [1, node.naturalHeight];
        ctx.drawImage(node, 0, 0, 1, canvas.height);
        return [...ctx.getImageData(0, Math.round((sheet.y + sheet.height / 2 - own.y) / own.height * node.naturalHeight), 1, 1).data];
      }), written = render(await app.exported()), at = (Math.round(written.height / 2) * written.width + Math.round(written.width * width / 200)) * 3;
      near([r, g, b], [...written.pixels.subarray(at, at + 3)], 8, `${size}: the color in the middle of the page`);
    }
  }, 90000),
  check('a page number with a fraction turns to a page, and the page can be duplicated', async ({ open }) => {
    const app = await studio(open, file('three.pdf', letter(3))), { page } = app, jump = page.locator('[data-page-jump]');
    for (const [typed, number] of [['2.5', 3], ['1.4', 1], ['2.2', 2], ['0.3', 1], ['3.6', 3], ['-1.5', 1]]) {
      await jump.fill(typed);
      await jump.press('Enter');
      await app.shows(number, 5000).catch(() => assert.fail(`${typed} did not turn to page ${number}`));
      assert.equal(await jump.inputValue(), String(number), typed);
      assert.equal(await page.locator('.page-card.is-active').count(), 1, typed);
    }
    await jump.fill('2.4');
    await jump.press('Enter');
    await app.shows(2);
    await app.click('[data-page-op="dup"]');
    await page.waitForFunction(() => document.querySelectorAll('.page-card').length === 4);
    assert.doesNotMatch(await statusOf(page), /could not be shown/);
  }),
  check('a text or stamp that is added to a turned page stands upright, on the page and in the file, also after moving, another turn and a reload', async ({ open }) => {
    // Square pages look the same at every turn, apart from "Page 1" at an edge.
    const app = await studio(open, file('square.pdf', manyPages(2, { size: () => [600, 600], rotate: (n) => (n - 1) * 90 }))), { page } = app;
    // Red above blue, with a green part on the left
    await page.locator('[data-stamp-file]').setInputFiles(file('three.png', picture('(', '-size', '30x40', 'xc:#00a000', '(', '-size', '60x20', 'xc:#d00000', 'xc:#0000d0', '-append', ')', '+append', ')', 'png:-'), 'image/png'));
    await app.until(/^Stamp image ready/);
    await page.evaluate(() => { document.querySelector('[data-stamp-width]').value = 25; });
    const area = [0.28, 0.28, 0.72, 0.72], looks = async (number) => { await page.evaluate(() => document.activeElement.blur()); return [part(await seen(app), area), part(render(await app.exported(), number, 144), area)]; };
    let wanted;
    for (const [number, turn] of [[1, 0], [1, 90], [1, 180], [1, 270], [2, 0], [2, 90]]) {
      const what = `page ${number}, turned by ${turn}`;
      await app.goTo(number);
      if (turn) await app.click('[data-page-op="rotr"]');
      await page.waitForFunction((angle) => (document.querySelector('[data-page-info]').textContent.match(/rotated (\d+)/)?.[1] || '0') === String(angle), turn);
      await app.tool('text');
      await page.locator('[data-anno-text]').fill('Approved');
      await app.tap(0.3, 0.3);
      await app.tool('image');
      await app.tap(0.3, 0.45);
      const [shown, written] = await looks(number);
      wanted ||= [shown, written];
      assert.ok(difference(wanted[0], shown) < 0.12, `${what}: on the page, ${difference(wanted[0], shown)}`);
      assert.ok(difference(wanted[1], written) < 0.05, `${what}: in the file, ${difference(wanted[1], written)}`);
      // Both can be grabbed where they are seen, and go where the pointer goes.
      await app.tool('select');
      for (const [selector, x, y] of [['.anno-text', 0.35, 0.32], ['.anno-img', 0.4, 0.55]]) {
        const before = await app.place(selector);
        await app.drag(x, y, x + 0.1, y + 0.05);
        near(await app.place(selector), [before[0] + 0.1, before[1] + 0.05, ...before.slice(2)], 0.004, `${what}: ${selector} moved`);
      }
      await app.click('[data-menu-action="undo"]');
      await app.click('[data-menu-action="undo"]');
      await app.settle();
      if (number === 1 || !turn) { await app.click('[data-clear-anno]'); await app.settle(); }
    }
    // A further turn takes them along, as everything on the page.
    await app.click('[data-page-op="rotr"]');
    await app.settle();
    near((await app.place('.anno-text')).slice(1, 2), [0.3], 0.004, 'text after a further turn');
    const last = await looks(2);
    await app.stored();
    await page.reload();
    await app.until(/^Restored/);
    await app.goTo(2);
    await app.settle();
    const again = await looks(2);
    assert.ok(difference(last[0], again[0]) < 0.12 && difference(last[1], again[1]) < 0.02, 'after a reload');
  }, 120000),
  ...[false, true].map((touch) => check(`one mark can be deleted with ${touch ? 'the button on a phone' : 'the keys Delete and Backspace, the button and the menu'}, and Undo brings it back`, async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1)), touch ? { plainHttp: true, viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } } : {}), { page } = app;
    const marks = () => page.locator('[data-annotations] > *').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label').split(',')[0]));
    const press = async (x, y) => { const point = await app.at(x, y); if (touch) await page.touchscreen.tap(...point); else await page.mouse.click(...point); await app.settle(150); };
    const button = page.locator('[data-delete-mark]');
    for (const [tool, top] of [['highlight', 20], ['highlight', 40], ['text', 60], ['rect', 70]]) {
      await app.tool(tool);
      const panel = page.locator('[data-opt-pdf]:not([hidden])');
      await panel.locator('[data-place-left]').fill('20');
      await panel.locator('[data-place-top]').fill(String(top));
      await panel.locator('[data-add-mark]').click();
      await app.until(/ added to page 1/);
      await app.settle(150);
    }
    const all = ['Text "Note"', 'Highlight', 'Highlight', 'Rectangle'];
    assert.deepEqual(await marks(), all);
    await app.tool('select');
    await page.locator('[data-rotor]').scrollIntoViewIfNeeded();
    await press(0.9, 0.05);
    assert.equal(await button.isDisabled(), true, 'nothing is chosen');
    if (touch) {
      await press(0.3, 0.42);
      await button.tap();
      await app.until(/^Highlight deleted from page 1\. Undo brings it back\./);
      assert.deepEqual([await marks(), await button.isDisabled()], [[all[0], all[1], all[3]], true]);
      near(await app.place('.shape-el'), [0.2, 0.2, 0.5, 0.04], 0.01, 'the other one stays');
      return;
    }
    await press(0.3, 0.42);
    await page.keyboard.press('Delete');
    await app.until(/^Highlight deleted from page 1/);
    assert.match(await page.locator('[data-page-info]').textContent(), / · 1 text, 0 image stamps, 2 shapes/);
    near((await app.place('.shape-el')).slice(0, 2), [0.2, 0.2], 0.01, 'the other one stays');
    // The same key once more has nothing to delete.
    await page.keyboard.press('Delete');
    await app.settle();
    assert.deepEqual(await marks(), [all[0], all[1], all[3]]);
    await press(0.22, 0.615);
    await page.keyboard.press('Backspace');
    await app.until(/^Text "Note" deleted/);
    await press(0.3, 0.22);
    await button.click();
    await app.until(/^Highlight deleted/);
    await press(0.3, 0.8);
    await page.locator('[data-menu="Edit"]').click();
    await page.locator('[data-menu-action="del-mark"]').click();
    await app.until(/^Rectangle deleted/);
    assert.deepEqual(await marks(), []);
    assert.doesNotMatch(words(await app.exported()), /Note/);
    await page.locator('[data-menu="Edit"]').click();
    await page.locator('[data-menu-action="del-mark"]').click();
    await app.until(/^Click a text, image stamp, shape or highlight/);
    for (let i = 0; i < 4; i++) { await app.click('[data-menu-action="undo"]'); await app.until(/^Undo: Delete annotation/); await app.settle(150); }
    assert.deepEqual(await marks(), all);
    // A key in a text field stays there.
    await app.tool('text');
    await page.locator('[data-anno-text]').press('Backspace');
    assert.equal((await marks()).length, 4);
  }, 90000)),
  check('the page, its ink and the thumbnails have as many pixels as the screen of a phone', async ({ open }) => {
    const app = await studio(open, file('three.pdf', letter(3)), { plainHttp: true, viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true, deviceScaleFactor: 3 } }), { page } = app;
    const sizes = (selector) => page.locator(selector).first().evaluate((node) => [node.width, node.height, node.getBoundingClientRect().width, node.getBoundingClientRect().height]);
    const [wide, high, width, height] = await sizes('[data-preview]');
    assert.ok(width > 250 && width < 390, `${width}`);
    near([wide, high], [width * 3, height * 3], 3, 'pixels of the page');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.waitForFunction(() => document.querySelector('.page-card canvas').width > 150);
    // Inside of its border
    const [thumb, shown, tall] = await page.locator('.page-card canvas').first().evaluate((node) => [node.width, node.clientWidth, node.offsetHeight]);
    assert.ok(thumb >= shown * 3 && tall === 96, JSON.stringify([thumb, shown, tall]));
    await page.evaluate(() => { document.querySelector('[data-stamp-footer]').value = 'Footer'; document.querySelector('[data-stamp-footer]').dispatchEvent(new Event('input', { bubbles: true })); });
    for (const selector of ['[data-scribble]', '[data-stamps]']) near(await sizes(selector), [wide, high, width, height], 1, selector);
    // Everything lies where the pointer put it, here and in the file.
    for (const [tool, ...way] of [['draw', 0.2, 0.5, 0.7, 0.5], ['rect', 0.2, 0.6, 0.7, 0.8]]) {
      await app.tool(tool);
      await page.locator('[data-rotor]').evaluate((node) => node.scrollIntoView({ block: 'center' }));
      await app.drag(...way);
    }
    near(await app.place('.shape-el'), [0.2, 0.6, 0.5, 0.2], 0.012, 'rectangle');
    const written = render(await app.exported());
    for (const image of [await seen(app), written]) {
      const at = (x, y) => { const { width: w, height: h } = image; return hasInk(image, [x * w - w / 80, y * h - h / 80, x * w + w / 80, y * h + h / 80].map(Math.round)); };
      assert.deepEqual([at(0.25, 0.5), at(0.68, 0.5), at(0.75, 0.5), at(0.2, 0.7), at(0.7, 0.7), at(0.45, 0.7)], [true, true, false, true, true, false]);
    }
  }),
  check('a new document begins with the usual file name, page number 1 and the usual sizes', async ({ open }) => {
    const app = await studio(open), { page } = app, names = ['export-name', 'stamp-watermark', 'stamp-header', 'stamp-numbers', 'stamp-num-start', 'stamp-hf-size', 'stamp-wm-size', 'stamp-wm-opacity', 'number-format', 'stamp-num-pos'];
    const read = () => page.evaluate((all) => [...all.map((name) => { const node = document.querySelector(`[data-${name}]`); return node.type === 'checkbox' ? node.checked : node.value; }), document.querySelector('[data-stamp-wm-opacity-value]').textContent], names);
    const write = (values) => page.evaluate((all) => { for (const [name, value] of Object.entries(all)) { const node = document.querySelector(`[data-${name}]`); if (node.type === 'checkbox') node.checked = value; else node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); } }, values);
    const usual = await read(), own = { 'export-name': 'invoice-A.pdf', 'stamp-watermark': 'PAID', 'stamp-header': 'Invoice', 'stamp-numbers': true, 'stamp-num-start': '7', 'stamp-hf-size': '20', 'stamp-wm-size': '40', 'stamp-wm-opacity': '60', 'number-format': 'page', 'stamp-num-pos': 'tr' };
    // What was typed before the first document belongs to it.
    await write(own);
    await app.load(file('first.pdf', letter(3)));
    assert.deepEqual(await read(), [...Object.values(own), '60%']);
    await app.load(file('second.pdf', letter(2)));
    assert.deepEqual(await read(), usual);
    await app.exported();
    assert.equal(await page.locator('[data-export-result] a').getAttribute('download'), 'edited-document.pdf');
    await write(own);
    await app.click('[data-create-open]');
    await app.click('[data-create-go]');
    await app.until(/^Created/);
    assert.deepEqual(await read(), usual);
    // An earlier project brings its own back.
    await page.locator('.earlier-projects .text-button', { hasText: 'first.pdf' }).first().click();
    await app.until(/^Restored/);
    assert.deepEqual(await read(), [...Object.values(own), '60%']);
  }),
  check('dark text stays dark under a highlight, on the page and in the file', async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1))), { page } = app;
    await page.evaluate(() => { document.querySelector('[data-hl-opacity]').value = 80; });
    await app.tool('highlight');
    // "Page 1" stands at 60, 60 from the lower left corner, 30 points large.
    await app.drag(0.05, 0.86, 0.6, 0.96);
    for (const [name, image] of [['on the page', await seen(app)], ['in the file', render(await app.exported(), 1, 144)]]) {
      const { pixels, width, height } = part(image, [0.09, 0.88, 0.25, 0.93]);
      let darkest = 765, paper = [0, 0, 0];
      for (let i = 0; i < width * height * 3; i += 3) { const sum = pixels[i] + pixels[i + 1] + pixels[i + 2]; darkest = Math.min(darkest, sum); if (sum > paper[0] + paper[1] + paper[2]) paper = [...pixels.subarray(i, i + 3)]; }
      assert.ok(darkest < 60, `${name}: the darkest place of the text adds up to ${darkest}`);
      near(paper, [255, 233, 126], 4, `${name}: the paper`);
    }
  }),
  check('a text or stamp near the right edge is moved left until it fits, and a text that is wider than the page is named', async ({ open }) => {
    const app = await studio(open, file('two.pdf', letter(2))), { page } = app;
    const right = async () => { const [x, , width] = await app.place('.anno-text, .anno-img'); return x + width; };
    await app.tool('text');
    await page.locator('[data-anno-text]').fill('Please pay within 30 days to account 4711');
    for (const turn of [0, 90]) {
      if (turn) { await app.click('[data-clear-anno]'); await app.click('[data-page-op="rotr"]'); await page.waitForFunction(() => document.querySelector('[data-page-info]').textContent.includes('rotated 90°')); }
      await app.tap(0.75, 0.4);
      near([await right()], [1], 0.004, 'text on the page');
      const written = part(render(await app.exported()), [0, 0.38, 1, 0.46]), box = [Infinity, -1];
      for (let i = 0; i < written.width * written.height; i++) if (written.pixels[i * 3 + 1] < 150) { box[0] = Math.min(box[0], i % written.width); box[1] = Math.max(box[1], i % written.width); }
      // 41 letters at 18 points are 335 points wide.
      assert.ok(box[1] < written.width && box[1] - box[0] > 325, `turned by ${turn}, in the file: ${box}`);
    }
    // It cannot be moved out of the page either.
    await app.tool('select');
    const [x, y] = await app.place('.anno-text');
    await app.drag(x + 0.1, y + 0.01, x + 0.3, y + 0.01);
    near([await right()], [1], 0.004, 'text after dragging');
    await app.click('[data-clear-anno]');
    await page.locator('[data-stamp-file]').setInputFiles(file('green.png', picture('-size', '40x20', 'xc:#00c000', 'png:-'), 'image/png'));
    await app.until(/^Stamp image ready/);
    await app.tool('image');
    await app.tap(0.9, 0.4);
    near([await right()], [1], 0.004, 'stamp');
    await app.click('[data-clear-anno]');
    await app.tool('text');
    await page.locator('[data-anno-text]').fill('Please pay within 30 days to account 4711. '.repeat(4));
    await app.tap(0.5, 0.4);
    await app.until(/^A text is wider than its page, so its end is cut off\. Make it smaller or split it\./);
    near((await app.place('.anno-text')).slice(0, 1), [0], 0.003, 'a text that is wider than the page');
    await app.exported();
    assert.match(await statusOf(page), /^Exported 2 pages\. A text is wider than its page/);
  }),
  check('single pages are selected with a finger on their boxes', async ({ open }) => {
    const app = await studio(open, file('five.pdf', letter(5)), { plainHttp: true, viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } }), { page } = app;
    const cards = page.locator('.page-card'), count = page.locator('[data-rail-count]');
    await cards.nth(0).tap();
    await cards.nth(2).locator('.page-box').tap();
    assert.equal(await count.textContent(), '5 pages · 2 selected');
    assert.deepEqual(await cards.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-selected'))), ['true', 'false', 'true', 'false', 'false']);
    await page.locator('[data-extract]').evaluate((node) => node.click());
    await app.until(/^Exported 2 pages as a new PDF/);
    await cards.nth(0).locator('.page-box').tap();
    assert.equal(await count.textContent(), '5 pages');
    await app.shows(3);
    // A tap beside the box still shows that page alone.
    await cards.nth(0).locator('.page-box').tap();
    await cards.nth(1).locator('small').tap();
    await app.shows(2);
    assert.equal(await count.textContent(), '5 pages');
  }),
  check('the page list works with the keyboard and says which pages are selected', async ({ open }) => {
    const app = await studio(open, file('five.pdf', letter(5))), { page } = app;
    const list = page.getByRole('listbox', { name: 'Pages' }), options = list.getByRole('option');
    assert.equal(await options.count(), 5);
    await page.locator('[data-page-op="del"]').first().focus();
    await page.keyboard.press('Tab');
    const at = () => page.evaluate(() => [document.activeElement.className.split(' ')[0], Number(document.activeElement.dataset.page) + 1]);
    const selected = () => options.evaluateAll((nodes) => nodes.flatMap((node, i) => (node.getAttribute('aria-selected') === 'true' ? [i + 1] : [])));
    assert.deepEqual([await at(), await selected()], [['page-card', 1], [1]]);
    await page.keyboard.press('ArrowDown');
    await app.shows(2);
    assert.deepEqual([await at(), await selected()], [['page-card', 2], [2]]);
    for (const key of ['ControlOrMeta+ArrowRight', 'ControlOrMeta+ArrowRight', 'Space']) await page.keyboard.press(key);
    await app.shows(4);
    assert.deepEqual([await at(), await selected(), await page.locator('[data-rail-count]').textContent()], [['page-card', 4], [2, 4], '5 pages · 2 selected']);
    // The focus stays on the page when the list changes.
    await page.evaluate(() => document.querySelector('[data-page-op="rotr"]').click());
    await app.settle();
    assert.deepEqual(await options.allTextContents(), ['Page 1', 'Page 2 · 90°', 'Page 3', 'Page 4 · 90°', 'Page 5']);
    await page.evaluate(() => document.querySelector('[data-page-op="left"]').click());
    await app.shows(3);
    assert.deepEqual([await at(), await selected()], [['page-card', 3], [2, 3]]);
    await page.keyboard.press('Space');
    assert.deepEqual(await selected(), [2]);
    await page.keyboard.press('Enter');
    await app.shows(3);
    assert.deepEqual(await selected(), [3]);
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+ArrowDown');
    assert.deepEqual([await at(), await selected()], [['page-card', 5], [3, 4, 5]]);
    await page.keyboard.press('ArrowDown');
    assert.deepEqual([await at(), await selected()], [['page-card', 5], [3, 4, 5]]);
    await page.keyboard.press('Home');
    await app.shows(1);
    await page.keyboard.press('Control+a');
    assert.deepEqual(await selected(), [1, 2, 3, 4, 5]);
    // Only one stop for the Tab key, however many pages there are
    assert.equal(await options.evaluateAll((nodes) => nodes.filter((node) => node.tabIndex === 0).length), 1);
    // A pressed page and the keys go together: the next page comes with the right arrow, as everywhere in PDF Studio.
    await options.nth(1).click();
    await page.keyboard.press('ArrowRight');
    await app.shows(3);
  }),
  check('the status line says that a merge has begun, and which files of several were not opened', async ({ open }) => {
    const app = await studio(open, file('five.pdf', letter(5))), { page } = app, said = () => page.evaluate(() => window.said.splice(0));
    await listen(page);
    await page.locator('[data-merge-file]').setInputFiles(file('big.pdf', letter(60)));
    await app.until(/^Merged big\.pdf/);
    assert.equal((await said())[0], 'Merging big.pdf…');
    const [one, two, three] = [1, 2, 3].map((n) => file(`part${n}.pdf`, letter(n)));
    await drop(page, '[data-preview-wrap]', [one, two]);
    await app.until(/^Loaded part1\.pdf — 1 page\. part2\.pdf was not opened, because one PDF is open at a time\. Drop it on the page list to add it to the document\.$/);
    await app.settle();
    await drop(page, '[data-preview-wrap]', [one, two, three, file('photo.png', picture('-size', '4x4', 'xc:red', 'png:-'), 'image/png')]);
    await app.until(/^Loaded part1\.pdf — 1 page\. The other 2 PDFs were not opened, because one is open at a time\. Drop them on the page list to add them to the document\. 1 file is not a PDF and is not used\.$/);
    await app.settle();
    await said();
    await drop(page, '.page-card', [two, three]);
    await app.until(/^Merged part3\.pdf — now 6 pages/);
    const all = await said();
    assert.deepEqual(['Merging part2.pdf…', 'Merged part2.pdf — now 3 pages.', 'Merging part3.pdf…'].map((text) => all.includes(text)), [true, true, true], JSON.stringify(all));
  }),
  check('several PDFs dropped on the empty page list are all in the document', async ({ open }) => {
    const app = await studio(open), { page } = app;
    await drop(page, '.pdf-pages-rail', [2, 3].map((n) => file(`part${n}.pdf`, letter(n))));
    await app.until(/^Merged part3\.pdf — now 5 pages/);
    assert.equal((await app.rail()).length, 5);
  }),
  check('files dropped on the page list that cannot be opened are named at the end, and the others are in the document', async ({ open }) => {
    const names = async (app) => words(await app.exported()).match(/Page \d/g);
    const [two, three] = [2, 3].map((n) => file(`part${n}.pdf`, letter(n))), [bad, empty] = [file('bad.pdf', 'not a pdf'), file('empty.pdf', '')], photo = file('photo.png', picture('-size', '4x4', 'xc:red', 'png:-'), 'image/png');
    const locked = file('locked.pdf', await protect(letter(1), 'geheim', 'owner')), damaged = (name, what) => `${name} was not ${what}, because it is damaged or not a PDF file.`;
    const said = async (app, files, last) => {
      await drop(app.page, '.pdf-pages-rail', files);
      await app.until(new RegExp(`^${last.replace(/[.()]/g, '\\$&')}$`));
      await app.settle();
    };
    // The first one, one in the middle, and the last one
    let app = await studio(open);
    await said(app, [bad, two, empty, three], `Merged part3.pdf — now 5 pages. ${damaged('bad.pdf', 'opened')} ${damaged('empty.pdf', 'merged')}`);
    assert.deepEqual(await names(app), ['Page 1', 'Page 2', 'Page 1', 'Page 2', 'Page 3']);
    await said(app, [three, bad, photo], `${damaged('bad.pdf', 'merged')} 1 file is not a PDF and is not used.`);
    assert.equal((await app.rail()).length, 8);
    // None can be opened
    app = await studio(open);
    await said(app, [bad, empty], `${damaged('bad.pdf', 'opened')} ${damaged('empty.pdf', 'opened')}`);
    assert.equal((await app.rail()).length, 0);
    // A file whose password nobody enters does not hold up the others either.
    await drop(app.page, '.pdf-pages-rail', [locked, two]);
    await app.page.locator('[data-password-dialog] .button[data-password-close]').click();
    await app.until(/^Loaded part2\.pdf — 2 pages\. locked\.pdf was not opened, because it needs a password\.$/);
    assert.equal((await app.rail()).length, 2);
  }, 90000),
  check('the move of a mark with the arrow keys is told although the page is drawn again right after it', async ({ open }) => {
    const app = await studio(open, file('one.pdf', letter(1))), { page } = app;
    await app.tool('rect');
    await app.drag(0.2, 0.2, 0.5, 0.4);
    await listen(page);
    await page.evaluate(() => {
      const old = document.querySelector('[data-annotations] > *');
      old.focus();
      old.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      window.old = old;
      document.querySelector('[data-zoom-fit]').click();
    });
    await page.waitForFunction(() => !window.old.isConnected);
    await app.until(/^Rectangle moved: /);
    // Not when the mark is gone by then
    await page.evaluate(() => { window.said = []; document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })); });
    await app.settle(700);
    assert.deepEqual(await page.evaluate(() => window.said.filter((text) => /moved/.test(text))), []);
  }),
  check('the buttons above the page list stand 8 pixels apart in one row, on a phone, a tablet and a wide screen', async ({ open }) => {
    for (const width of [360, 390, 768, 1280]) {
      const { page } = await studio(open, null, { viewport: { width, height: 844 } });
      const boxes = await page.locator('.pdf-pages-rail .widget-controls button').evaluateAll((nodes) => nodes.map((node) => { const { left, right, top } = node.getBoundingClientRect(); return { left, right, top }; }));
      assert.equal(boxes.length, 3);
      const inRow = boxes.slice(1).map((box, i) => [box, boxes[i]]).filter(([box, before]) => box.top === before.top);
      assert.ok(width > 1100 || inRow.length === 2, `${width}: ${JSON.stringify(boxes)}`);
      for (const [box, before] of inRow) assert.ok(Math.abs(box.left - before.right - 8) < 0.1, `${width}: ${box.left - before.right} pixels`);
    }
  }),
  check('Enter in a field of the New dialog creates the document, and its tabs name the chosen one', async ({ open }) => {
    const app = await studio(open), { page } = app, tabs = page.getByRole('dialog', { name: 'Create new PDF document' }).getByRole('tab');
    await page.locator('[data-create-open]').evaluate((node) => node.click());
    const state = () => tabs.evaluateAll((nodes) => nodes.map((node) => [node.textContent, node.getAttribute('aria-selected'), node.getAttribute('aria-pressed')]));
    assert.deepEqual(await state(), [['Page sizes', 'true', null], ['Custom', 'false', null]]);
    await tabs.nth(1).click();
    assert.deepEqual(await state(), [['Page sizes', 'false', null], ['Custom', 'true', null]]);
    await page.locator('[data-create-name]').fill('Letter to Anna');
    await page.locator('[data-create-name]').press('Enter');
    await app.until(/^Created "Letter to Anna" — 1 blank page/);
    assert.equal(await page.locator('[data-create-dialog]').isVisible(), false);
    await page.locator('[data-create-open]').evaluate((node) => node.click());
    await page.locator('[data-create-pages]').fill('3');
    await page.locator('[data-create-pages]').press('Enter');
    await app.until(/ — 3 blank pages at /);
    assert.equal((await app.rail()).length, 3);
  }),
  check('a barcode that the preview cannot show is named after a reload as well', async ({ open }) => {
    // A barcode field without a drawing: only a program that knows barcodes can show it.
    const bytes = pdfFile({
      1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R] /DA (/Helv 0 Tf 0 g) >> >>', 2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', 3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Annots [6 0 R] >>',
      6: '<< /Type /Annot /Subtype /Widget /FT /Tx /Ff 4097 /T (code) /V (SUM\tJane Doe) /Rect [20 60 200 120] /P 3 0 R /F 4 /DA (/Helv 0 Tf 0 g) /PMD << /Type /PaperMetaData /Symbology /QRCode /Version 1 /Resolution 300 /XSymWidth 10 /ECC 1 >> >>',
    });
    const app = await studio(open, file('code.pdf', bytes)), missing = /A barcode on page 1 of the preview is missing/;
    assert.match(await statusOf(app.page), missing);
    await app.stored();
    await app.page.reload();
    await app.until(/^Restored your autosaved PDF\./);
    assert.match(await statusOf(app.page), missing);
  }),
];
