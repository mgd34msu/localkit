// What only shows on a phone with a touch screen, above all with Chrome on Android.
import assert from 'node:assert/strict';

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
];
