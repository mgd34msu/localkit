// What only shows on a phone with a touch screen, above all with Chrome on Android.
import assert from 'node:assert/strict';
import { launchBrowser, openSession } from '../browser.mjs';
import { areas } from '../compare.mjs';
import { imageDimensions } from '../images.mjs';
import { letter } from './pdf-studio.mjs';

const phone = { viewport: { width: 412, height: 783 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true };
const errors = (session) => session.log.filter((line) => line.startsWith('pageerror'));
// A CloseWatcher hears the Back button of Android. This stands for the button: it does what the browser does with it, and says
// whether anything on the page has used it.
const backButton = () => {
  const open = new Set();
  window.CloseWatcher = class extends EventTarget {
    constructor() { super(); open.add(this); }
    destroy() { open.delete(this); }
  };
  window.pressBack = () => {
    const last = [...open].at(-1);
    open.delete(last);
    last?.dispatchEvent(new Event('close'));
    return Boolean(last);
  };
};
const studios = ['image-editor', 'vector-suite', 'social-suite', 'video-suite', 'audio-suite', 'text-suite', 'data-suite', 'pdf-suite', 'document-suite'];
const newDialog = (page) => page.locator('#tool-widget [role=dialog]:has([data-create-go])');
const openNew = async (page) => {
  await page.locator('#tool-widget [data-menu=File]').click();
  await page.locator('#tool-widget [data-menu-action=create]').click();
  await newDialog(page).waitFor();
};

export const checks = [
  {
    tool: 'image-editor',
    name: 'the Back button of Android closes a menu, a dialog and the navigation, and nothing else keeps it',
    async run({ open }) {
      const session = await open({ context: phone, init: backButton });
      for (const id of ['image-editor', 'vault-suite', 'social-suite']) {
        const page = await session.openTool(id), back = () => page.evaluate(() => window.pressBack());
        const menu = page.locator('#tool-widget .menu-list:visible');
        assert.equal(await back(), false, `${id}: nothing is open`);
        await page.locator('#tool-widget [data-menu=File]').click();
        await menu.waitFor();
        assert.equal(await back(), true, `${id}: the menu hears the button`);
        await menu.waitFor({ state: 'hidden' });
        // A menu that was closed in another way does not keep the button.
        await page.locator('#tool-widget [data-menu=File]').click();
        await page.locator('#tool-widget [data-menu=File]').click();
        await menu.waitFor({ state: 'hidden' });
        assert.equal(await back(), false, `${id}: the menu is closed`);
      }
      const page = await session.openTool('image-editor');
      await openNew(page);
      assert.equal(await page.evaluate(() => window.pressBack()), true, 'the dialog hears the button');
      await newDialog(page).waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => window.pressBack()), false, 'the dialog is closed');
      await page.locator('.menu-toggle').click();
      await page.locator('.shell.nav-open').waitFor();
      assert.equal(await page.evaluate(() => window.pressBack()), true, 'the navigation hears the button');
      await page.locator('.shell:not(.nav-open)').waitFor();
      assert.equal(await page.evaluate(() => window.pressBack()), false, 'the navigation is closed');
      assert.match(page.url(), /#\/tool\/image-editor$/);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'image-editor',
    name: 'on a touch screen the dialogs of the Studios open without the keyboard',
    async run({ open }) {
      const session = await open({ context: phone });
      for (const id of studios) {
        const page = await session.openTool(id);
        await openNew(page);
        assert.equal(await newDialog(page).evaluate((panel) => panel === document.activeElement), true, id + ': the dialog has the focus');
      }
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'vault-suite',
    name: 'on a touch screen a password that must be typed has the focus at once',
    async run({ open }) {
      const session = await open({ context: phone });
      const vault = await session.openTool('vault-suite');
      await vault.locator('#tool-widget [data-create-open]').click();
      await vault.locator('[data-new-master]').fill('a long password');
      await vault.locator('[data-confirm-master]').fill('a long password');
      await vault.locator('#tool-widget [data-create]').click();
      await vault.locator('#tool-widget [data-menu=Vault]').click();
      await vault.locator('#tool-widget [data-menu-action=change-pw]').click();
      const next = vault.locator('[data-change-new]');
      await next.waitFor();
      assert.equal(await next.evaluate((field) => field === document.activeElement), true, 'a password has the focus');
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'image-editor',
    name: 'with a mouse the name of a new picture has the focus, so that typing replaces it',
    async run({ open }) {
      const session = await open(), page = await session.openTool('image-editor');
      await openNew(page);
      assert.equal(await page.locator('[data-create-name]').evaluate((field) => field === document.activeElement), true);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    name: 'the marker on the start page lies behind the word that it marks',
    async run({ open }) {
      const session = await open({ context: phone }), { page } = session;
      await page.goto(session.origin + '/#/');
      await page.locator('.hero h1 em').waitFor();
      await page.evaluate(() => document.fonts.ready);
      const { word, marker } = await page.locator('.hero h1 em').evaluate((em) => {
        const text = document.createRange();
        text.selectNodeContents(em);
        const { width, height } = getComputedStyle(em, '::before');
        return { word: text.getBoundingClientRect().width, marker: [width, height].map(parseFloat) };
      });
      assert.ok(marker[0] >= word && marker[0] < word * 1.2 && marker[1] < 60, `the word is ${word} wide, the marker ${marker}`);
    },
  },
  {
    name: 'every canvas is kept in the memory of the page, unless it asks for something else',
    async run({ open }) {
      const session = await open(), { page } = session;
      await page.goto(session.origin + '/');
      await page.locator('.hero').waitFor();
      const kept = await page.evaluate(() => [undefined, { alpha: false }, { willReadFrequently: false }].map((options) => document.createElement('canvas').getContext('2d', options).getContextAttributes().willReadFrequently));
      assert.deepEqual(kept, [true, true, false]);
    },
  },
  {
    tool: 'whiteboard',
    name: 'what is on a canvas stays when the process of the browser for graphics starts again',
    async run({ origin }) {
      // A graphics card that is made up in software. Without one, Chromium keeps canvases elsewhere.
      const browser = await launchBrowser({ origin, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });
      try {
        const session = await openSession(browser, origin), page = await session.openTool('whiteboard'), board = page.locator('#tool-widget canvas');
        await page.locator('[data-color]').fill('#ff0000');
        const line = async (height) => {
          const box = await board.boundingBox(), y = box.y + box.height * height;
          await page.mouse.move(box.x + box.width * 0.2, y);
          await page.mouse.down();
          await page.mouse.move(box.x + box.width * 0.6, y, { steps: 5 });
          await page.mouse.up();
        };
        const lines = async () => {
          const bytes = Buffer.from((await board.evaluate((canvas) => canvas.toDataURL('image/png'))).split(',')[1], 'base64');
          return areas({ size: imageDimensions(bytes)[0], bytes }, '#ff0000', 40, 50).length;
        };
        await line(0.3);
        assert.equal(await lines(), 1);
        // A canvas that asks for the graphics card tells when that is gone.
        await page.evaluate(() => {
          window.probe = document.body.appendChild(document.createElement('canvas'));
          const lost = new Promise((done) => window.probe.addEventListener('contextrestored', done));
          window.probe.getContext('2d', { willReadFrequently: false }).fillRect(0, 0, 9, 9);
          window.graphicsAreBack = () => lost.then(() => true);
        });
        await (await browser.newBrowserCDPSession()).send('Browser.crashGpuProcess').catch(() => {});
        await page.evaluate(() => window.graphicsAreBack());
        assert.equal(await lines(), 1, 'after the graphics have started again');
        await line(0.7);
        assert.equal(await lines(), 2, 'after another line');
        assert.deepEqual(errors(session), []);
      } finally {
        await browser.close();
      }
    },
  },
  {
    tool: 'pdf-suite',
    name: 'the second tap of a double tap does not press what has moved under the finger',
    async run({ open }) {
      const session = await open({ viewport: { width: 412, height: 783 }, context: { hasTouch: true, isMobile: true } });
      const twice = async (page, button) => {
        await button.scrollIntoViewIfNeeded();
        await page.evaluate(() => { window.taps = []; addEventListener('pointerup', (event) => window.taps.push(Math.round(event.timeStamp)), true); });
        const { x, y, width, height } = await button.boundingBox(), place = [x + width / 2, y + height / 2];
        const under = () => page.evaluate(([left, top]) => document.elementFromPoint(left, top)?.closest('button')?.outerHTML, place), first = await under();
        await page.touchscreen.tap(...place);
        for (let i = 0; i < 10 && await under() === first; i++) await page.waitForTimeout(10);
        const second = await under();
        await page.touchscreen.tap(...place);
        await page.waitForTimeout(400);
        const [one, other] = await page.evaluate(() => window.taps);
        assert.ok(other - one < 290, `the second tap came ${other - one} ms after the first, which is no double tap`);
        return [first, second];
      };
      const pressed = (page) => page.locator('[data-pdf-tool][aria-pressed=true]').getAttribute('data-pdf-tool');
      let page = await session.openTool('pdf-suite');
      await page.locator('[data-open]').setInputFiles({ name: 'one.pdf', mimeType: 'application/pdf', buffer: Buffer.from(letter(1)) });
      await page.waitForFunction(() => /^Loaded/.test(document.querySelector('#tool-widget [role=status]').textContent));
      await page.locator('[data-pdf-tool=highlight]').click();
      const [add, other] = await twice(page, page.locator('[data-opt-pdf]:not([hidden]) [data-add-mark]'));
      assert.notEqual(other, add, 'the page has moved to the new mark');
      assert.equal(await page.locator('[data-annotations] > *').count(), 1);
      assert.equal(await pressed(page), 'highlight', 'the tool after the second tap');
      // A press after a pause counts, and so does a quick one on a button that has not moved.
      await page.waitForTimeout(300);
      await page.locator('[data-pdf-tool=hand]').tap();
      assert.equal(await pressed(page), 'hand');
      await page.locator('[data-pdf-tool=select]').tap();
      assert.equal(await pressed(page), 'select');
      // A button that takes the place of another one can be pressed at once.
      await page.evaluate(() => {
        window.presses = [];
        const [start, stop] = ['Start', 'Stop'].map((name) => {
          const button = document.body.appendChild(Object.assign(document.createElement('button'), { textContent: name }));
          button.style.cssText = 'position: fixed; left: 40px; top: 200px; width: 120px; height: 60px; z-index: 9999';
          return button;
        });
        stop.style.display = 'none';
        start.onclick = () => { window.presses.push('Start'); start.style.display = 'none'; stop.style.display = ''; };
        stop.onclick = () => window.presses.push('Stop');
      });
      await page.touchscreen.tap(100, 230);
      await page.touchscreen.tap(100, 230);
      assert.deepEqual(await page.evaluate(() => window.presses), ['Start', 'Stop']);
      assert.deepEqual(errors(session), []);
    },
  },
];
