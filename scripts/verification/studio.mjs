// Works in a Studio like a person: menus, fields, exports, a reload. The flows are in checks/studio-*.mjs.
import assert from 'node:assert/strict';
import { exportedFile } from './browser.mjs';
import { leftover } from './compare.mjs';
import { damagedFile } from './damage.mjs';

// Errors that come a little later or while the tool closes count as well.
export async function leave({ page, log }) {
  await page.waitForTimeout(400);
  const shown = await page.locator('#tool-widget').innerText();
  assert.equal(shown.split('\n').find((line) => leftover.test(line)), undefined, 'A line of the page');
  await page.evaluate(() => (location.hash = '#/'));
  await page.waitForTimeout(200);
  assert.deepEqual(log.filter((line) => line.startsWith('pageerror')), []);
}

// Opens a Studio in a fresh browser profile. `open` comes from the check. The self-test of the verifier spoils
// what the flow reads, one kind after another.
export async function openStudio({ open, spoil, used = new Set() }, id) {
  const session = await open({ init: noteSaving, context: { permissions: ['clipboard-read', 'clipboard-write'] } });
  const { page } = session;
  const at = (selector) => page.locator('#tool-widget').locator(selector);
  const status = at('p[role=status]').first();
  let edited = 0;
  const act = (action) => async (selector, value) => {
    await action(at(selector), value);
    edited = await page.evaluate(() => Date.now());
  };
  const shown = (text) => {
    used.add('text');
    return spoil === 'text' ? 'BROKEN' : text.trim();
  };
  const reopen = async () => {
    await session.openTool(id);
    await at('.menu > [data-menu=File]').waitFor();
  };
  await reopen();
  const studio = {
    page,
    at,
    click: act((node) => node.click()),
    // Leaves the field afterwards, which is when the Studios take the value over
    fill: act(async (node, value) => {
      await node.fill(String(value));
      await node.blur();
    }),
    select: act(async (node, value) => {
      await node.focus();
      await node.selectOption(value);
    }),
    choose: act((node, files) => node.setInputFiles(files)),
    async menu(name, action) {
      const menu = `.menu:has(> [data-menu="${name}"])`;
      await at(`${menu} > button`).first().click();
      await studio.click(`${menu} [data-menu-action="${action}"]`);
    },
    // Where a part of the page lies in the window. On a phone the user scrolls to it first.
    async box(selector) {
      await at(selector).scrollIntoViewIfNeeded();
      return at(selector).boundingBox();
    },
    // From one place to another on a canvas, each as a share of its width and height
    async drag(selector, from, to) {
      const box = await studio.box(selector);
      const place = ([x, y]) => [box.x + x * box.width, box.y + y * box.height];
      await page.mouse.move(...place(from));
      await page.mouse.down();
      await page.mouse.move(...place(to), { steps: 6 });
      await page.mouse.up();
      edited = await page.evaluate(() => Date.now());
    },
    text: async (selector) => shown(await at(selector).textContent()),
    value: async (selector) => shown(await at(selector).inputValue()),
    async says(pattern) {
      await status.filter({ hasText: pattern }).waitFor();
      assert.match(shown(await status.textContent()), pattern);
    },
    // The file that `action` exports
    async exported(action) {
      used.add('files');
      const before = edited;
      const file = await exportedFile(page, action);
      edited = before;
      return spoil === 'files' ? { ...file, bytes: await damagedFile(file.name, file.bytes) } : file;
    },
    // Waits until the browser storage has everything up to the last edit. Studios save 1.2 seconds after an edit. When
    // edits go on for ten seconds, they save at once, maybe before `edited` was noted.
    async saved() {
      await page.waitForFunction((edited) => window.savedStudioAt > edited + 900 || (window.savedStudioAt && Date.now() > edited + 6000), edited);
    },
    async reload(restored) {
      await studio.saved();
      await reopen();
      if (restored) await studio.says(restored);
    },
    reopen,
    leave: () => leave(session),
  };
  return studio;
}
function noteSaving() {
  const { setItem } = Storage.prototype;
  Storage.prototype.setItem = function (key, value) {
    if (key.includes('autosave-')) window.savedStudioAt = Date.now();
    return setItem.call(this, key, value);
  };
}
