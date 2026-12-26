// When the browser has to start its graphics process again, for example after the computer slept, canvases on the graphics
// card are empty. The browser says so with 'contextrestored'. Canvases with `willReadFrequently` are in memory and stay.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { gifFile } from '../gif-samples.mjs';
import { inWebKit } from '../other-browsers.mjs';

const at = (page, selector) => page.locator('#tool-widget, #tool-form').locator(selector).first();
const press = (page, selector) => at(page, selector).evaluate((node) => node.click());
const says = (page, pattern) => page.waitForFunction((source) => [...document.querySelectorAll('#tool-widget [role=status]')].some((node) => new RegExp(source).test(node.textContent)), pattern.source, { timeout: 60000 });

// Empties every canvas on the page that is not kept in memory, tells the page, and names those that do not come back.
const survivors = (page) => page.evaluate(async () => {
  const all = () => [...document.querySelectorAll('#tool-widget canvas, #result canvas')].filter((canvas) => canvas.getClientRects().length);
  const look = (canvas) => {
    const { width, height } = canvas, copy = Object.assign(document.createElement('canvas'), { width: Math.max(1, width), height: Math.max(1, height) });
    const ctx = copy.getContext('2d', { willReadFrequently: true });
    if (width && height) ctx.drawImage(canvas, 0, 0);
    let sum = 0, inked = 0;
    for (const value of new Uint32Array(ctx.getImageData(0, 0, copy.width, copy.height).data.buffer)) { sum = (Math.imul(sum, 31) + value) | 0; if (value) inked++; }
    return { sum: `${width}x${height} ${sum}`, inked };
  };
  const nameOf = (canvas) => canvas.getAttributeNames().filter((name) => name.startsWith('data-') || name === 'class').map((name) => name + (name === 'class' ? '.' + canvas.className : '')).join(' ') || canvas.parentElement.className;
  const drawn = all().map((canvas, i) => ({ i, canvas, name: nameOf(canvas), ...look(canvas) })).filter(({ inked }) => inked), kept = [], again = [], lost = [];
  for (const { i, canvas, name, sum } of drawn) {
    if (canvas.getContext('2d').getContextAttributes().willReadFrequently) { kept.push(name); continue; }
    canvas.width = canvas.width;
    if (look(canvas).inked) throw new Error(`${name} was not emptied`);
    canvas.dispatchEvent(new Event('contextrestored'));
    const isBack = () => { const now = all()[i]; return now && look(now).sum === sum; };
    for (let turn = 0; turn < 200 && !isBack(); turn++) await new Promise((done) => setTimeout(done, 25));
    (isBack() ? again : lost).push(name);
  }
  return { kept: kept.length, again: again.length, lost };
});
const check = (tool, prepare, least = 1) => ({
  tool,
  name: 'what is drawn on the page comes back when the browser has started its graphics process again',
  timeout: 120000,
  async run({ open, fixtures }) {
    const session = await open({ viewport: { width: 1280, height: 1000 } }), page = session.page;
    await prepare({ session, page, open: () => session.openTool(tool), sample: async (name) => join(await fixtures(), name) });
    await page.waitForTimeout(500);
    const { kept, again, lost } = await survivors(page);
    assert.deepEqual(lost, []);
    assert.ok(kept + again >= least, `${kept} and ${again} canvases with a drawing, at least ${least} expected`);
    assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
  },
});
const stroke = async (page, selector, ...places) => {
  await at(page, selector).scrollIntoViewIfNeeded();
  const box = await at(page, selector).boundingBox(), [first, ...others] = places.map(([x, y]) => [box.x + x * box.width, box.y + y * box.height]);
  await page.mouse.move(...first);
  await page.mouse.down();
  for (const place of others) await page.mouse.move(...place, { steps: 5 });
  await page.mouse.up();
};

// Two colors of the design that Social Studio exports: one of the picture, and the upper left corner
const exported = async (page) => {
  await page.evaluate(() => document.querySelector('[data-export-link]').replaceChildren());
  await press(page, '[data-exp-current]');
  await page.waitForSelector('[data-export-link] a', { state: 'attached' });
  return page.locator('[data-export-link] a').evaluate(async (link) => {
    const bitmap = await createImageBitmap(await (await fetch(link.href)).blob()), canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height }), ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    return [[canvas.width / 2, canvas.height * .3], [5, 5]].map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data].join());
  });
};
// Safari has every ImageBitmap in its graphics process and says nothing when that has ended.
const everyBitmap = { init: () => {
  window.bitmaps = [];
  const make = window.createImageBitmap;
  window.createImageBitmap = async (...given) => { const bitmap = await make(...given); window.bitmaps.push(bitmap); return bitmap; };
} };
const loseBitmaps = async (page) => assert.ok(await page.evaluate(() => { for (const bitmap of window.bitmaps) bitmap.close(); return window.bitmaps.length; }));
const inSafari = [
  {
    tool: 'colorblind-simulator',
    name: 'the opened picture does not depend on the graphics process of Safari',
    async run({ open, fixtures }) {
      const page = await (await open(everyBitmap)).openTool('colorblind-simulator');
      await at(page, 'input[type=file]').setInputFiles(join(await fixtures(), 'photo.png'));
      await says(page, /^Simulating: /);
      const shown = () => page.locator('#tool-widget canvas').evaluateAll((all) => all.map((canvas) => canvas.toDataURL())), choose = (kind) => at(page, 'select').selectOption(kind);
      await choose('Protanopia');
      const before = await shown();
      assert.ok(before.length > 1 && before[0] !== before[1]);
      await choose('Normal');
      await loseBitmaps(page);
      await choose('Protanopia');
      assert.deepEqual(await shown(), before);
    },
  },
  {
    tool: 'social-suite',
    name: 'the picture of a design does not depend on the graphics process of Safari',
    async run({ open, fixtures }) {
      const session = await open(everyBitmap), page = await session.openTool('social-suite');
      await at(page, 'input[type=file]').setInputFiles(join(await fixtures(), 'photo.png'));
      await says(page, /^Subject loaded/);
      const before = await exported(page);
      await loseBitmaps(page);
      assert.deepEqual(await exported(page), before);
      assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
    },
  },
  {
    tool: 'vector-suite',
    name: 'a drawing comes back when Safari has ended its graphics process while the page was hidden',
    async run({ open }) {
      const session = await open({ init: () => {
        window.made = new Set();
        const { getContext } = HTMLCanvasElement.prototype;
        HTMLCanvasElement.prototype.getContext = function (...given) { window.made.add(this); return getContext.apply(this, given); };
        window.show = (isShown) => { Object.defineProperty(document, 'hidden', { configurable: true, value: !isShown }); document.dispatchEvent(new Event('visibilitychange')); };
      } }), page = await session.openTool('vector-suite');
      await press(page, '[data-vector-tool=rect]');
      await stroke(page, '[data-stage]', [.2, .2], [.7, .7]);
      const inked = () => at(page, '[data-stage]').evaluate((stage) => new Uint32Array(stage.getContext('2d').getImageData(0, 0, stage.width, stage.height).data.buffer).filter(Boolean).length), before = await inked();
      assert.ok(before > 1000);
      await page.evaluate(() => {
        window.show(false);
        for (const canvas of window.made) if (!canvas.getContext('2d')?.getContextAttributes().willReadFrequently) canvas.width = canvas.width;
      });
      assert.equal(await inked(), 0);
      await page.evaluate(() => window.show(true));
      await page.waitForFunction((count) => { const stage = document.querySelector('[data-stage]'); return new Uint32Array(stage.getContext('2d').getImageData(0, 0, stage.width, stage.height).data.buffer).filter(Boolean).length === count; }, before);
    },
  },
];

export const checks = [
  ...inWebKit ? inSafari : [],
  {
    tool: 'whiteboard',
    name: 'a drawing, and every step back, is kept in memory and not on the graphics card',
    async run({ open }) {
      const session = await open({ init: () => {
        window.made = [];
        const { getContext } = HTMLCanvasElement.prototype;
        HTMLCanvasElement.prototype.getContext = function (...given) { const ctx = getContext.apply(this, given); window.made.push(ctx); return ctx; };
      } }), page = await session.openTool('whiteboard');
      await stroke(page, 'canvas', [.2, .2], [.6, .6]);
      await stroke(page, 'canvas', [.6, .2], [.2, .6]);
      await press(page, '[data-undo]');
      const kinds = await page.evaluate(() => window.made.filter((ctx) => ctx.canvas.width > 100).map((ctx) => ctx.getContextAttributes().willReadFrequently));
      assert.ok(kinds.length >= 3 && kinds.every(Boolean), String(kinds));
    },
  },
  check('csv-chart', ({ session }) => session.runTool('csv-chart', { input: 'name,value\na,1\nb,3\nc,2', mode: 'Bar' })),
  check('image-resize', async ({ session, page, open, sample }) => {
    await open();
    await page.locator('#tool-form input[type=file]').first().setInputFiles(await sample('photo.png'));
    await page.locator('#tool-form [data-tool-preview]').click();
    await page.locator('#result canvas').first().waitFor({ timeout: 60000 });
  }),
  check('easing-editor', ({ open }) => open()),
  check('bubble-level', ({ open }) => open()),
  check('snake-game', async ({ page, open }) => { await open(); await press(page, '[data-pause]'); }),
  check('audio-trim-widget', async ({ page, open, sample }) => {
    await open();
    await at(page, 'input[type=file]').setInputFiles(await sample('sound.wav'));
    await page.waitForFunction(() => { const button = document.querySelector('#tool-widget [data-export]'); return button && !button.disabled; }, null, { timeout: 60000 });
  }),
  check('colorblind-simulator', async ({ page, open, sample }) => {
    await open();
    await at(page, 'input[type=file]').setInputFiles(await sample('photo.png'));
    await says(page, /^Simulating/);
  }, 2),
  check('gif-editor', async ({ page, open }) => {
    await open();
    const frames = [[255, 0, 0], [0, 128, 255], [40, 200, 90]].map((color) => ({ fill: () => color }));
    await at(page, '[data-gif-file]').setInputFiles({ name: 'three.gif', mimeType: 'image/gif', buffer: Buffer.from(gifFile({ width: 60, height: 40, loop: 0, frames })) });
    await says(page, /^3 frames/);
  }, 4),
  check('image-editor', async ({ page, open, sample }) => {
    await open();
    await at(page, '[data-open]').setInputFiles(await sample('photo.png'));
    await says(page, /^Loaded/);
  }, 3),
  check('vector-suite', async ({ page, open }) => {
    await open();
    await press(page, '[data-vector-tool=rect]');
    await stroke(page, '[data-stage]', [.2, .2], [.7, .7]);
  }),
  check('social-suite', async ({ page, open, sample }) => {
    await open();
    await at(page, 'input[type=file]').setInputFiles(await sample('photo.png'));
    await says(page, /^Subject loaded/);
  }),
  check('pdf-suite', async ({ page, open, sample }) => {
    await open();
    await at(page, '[data-open]').setInputFiles(await sample('second.pdf'));
    await says(page, /^Loaded/);
    await at(page, '[data-stamp-numbers]').evaluate((node) => node.click());
    await press(page, '[data-pdf-tool=draw]');
    await stroke(page, '[data-preview]', [.3, .3], [.6, .5], [.3, .6]);
    await page.waitForFunction(() => !document.querySelector('[data-stamps]').hidden);
  }, 3),
  check('document-suite', async ({ page, open }) => {
    await open();
    await press(page, '[data-preview]');
    await says(page, /^Preview rendered/);
  }),
  check('data-suite', async ({ page, open }) => {
    await open();
    await at(page, 'input[type=file]').setInputFiles({ name: 'sales.csv', mimeType: 'text/csv', buffer: Buffer.from('city,sales\nOslo,3\nRome,5\nLima,2\n') });
    await says(page, /^(?!Opening).*(?:sales\.csv|rows)/);
    await page.locator('.menu > [data-menu]', { hasText: 'Analyze' }).first().evaluate((node) => node.click());
    await press(page, '[data-menu-action="tool:chart"]');
    await press(page, '[data-chart-draw]');
    await says(page, /^Chart drawn/);
  }),
  check('audio-suite', async ({ page, open, sample }) => {
    await open();
    await at(page, '[data-add-tracks]').setInputFiles(await sample('sound.wav'));
    await at(page, '[data-track-row="0"]').waitFor();
  }, 3),
  check('video-suite', async ({ page, open, sample }) => {
    await open();
    await at(page, '[data-add-clips]').setInputFiles(await sample('film.mp4'));
    await at(page, '[data-clip="0"]').waitFor();
    await at(page, '[data-overlay-text]').evaluate((node) => { node.value = 'Hello'; for (const type of ['input', 'change']) node.dispatchEvent(new Event(type, { bubbles: true })); });
    await at(page, '[data-text-marker] canvas').waitFor();
  }),
];
