// Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z in number, date and time fields. Chromium and WebKit keep no undo for what the arrow
// keys change, and no browser keeps one for a date, so LocalKit does.
import assert from 'node:assert/strict';

const errors = (session) => session.log.filter((line) => line.startsWith('pageerror'));
// Presses keys one after the other and returns what `read` shows after each.
const after = async (page, read, keys) => {
  const seen = [];
  for (const key of keys) {
    await page.keyboard.press(key);
    seen.push(await read());
  }
  return seen;
};
const valueOf = (field) => () => field.inputValue();

export const checks = [
  {
    tool: 'responsive-font-calculator',
    name: 'Ctrl+Z takes back one press of an arrow key after the other in a number field, and the result follows',
    async run({ open }) {
      const session = await open({ plainHttp: true }), page = await session.openTool('responsive-font-calculator');
      const field = page.locator('#tool-form [name="min"]'), result = page.locator('#result .text-output');
      const shown = async () => {
        const value = await field.inputValue();
        await page.waitForFunction((size) => document.querySelector('#result .text-output')?.textContent.includes(`clamp(${size}px`), value);
        return value;
      };
      await field.focus();
      assert.deepEqual(await after(page, shown, ['ArrowUp', 'ArrowUp']), ['17', '18']);
      assert.deepEqual(await after(page, shown, ['Control+z', 'Control+z', 'Control+z', 'Control+y', 'Control+Shift+z', 'Control+y']), ['17', '16', '16', '17', '18', '18']);
      assert.match(await result.textContent(), /^font-size: clamp\(18px/);
      // A run of typing is one step, also between presses of arrow keys.
      await page.keyboard.press('Control+a');
      await page.keyboard.type('20');
      assert.deepEqual(await after(page, shown, ['ArrowDown', 'Control+z', 'Control+z', 'Control+z', 'Control+z']), ['19', '20', '18', '17', '16']);
      assert.deepEqual(await after(page, shown, ['Control+y', 'Control+y', 'Control+y', 'Control+y']), ['17', '18', '20', '19']);
      // What the user does after going back takes the place of what could be done again.
      assert.deepEqual(await after(page, shown, ['Control+z', 'ArrowUp', 'Control+y', 'Control+z']), ['20', '21', '21', '20']);
      assert.ok(await field.evaluate((node) => node === document.activeElement), 'the field keeps the focus');
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'days-until',
    name: 'Ctrl+Z gives a date and time back, and the countdown and what is stored follow',
    async run({ open }) {
      const session = await open();
      let page = await session.openTool('days-until');
      await page.evaluate(() => localStorage.setItem('localkit:widget:days-until', JSON.stringify({ target: '2031-05-10T10:30', label: 'Trip' })));
      page = await session.openTool('days-until');
      const field = page.locator('#tool-widget [data-target]');
      const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('localkit:widget:days-until')).target);
      await field.focus();
      const [once, twice] = await after(page, valueOf(field), ['ArrowUp', 'ArrowUp']);
      assert.equal(new Set(['2031-05-10T10:30', once, twice]).size, 3, `${once}, ${twice}`);
      assert.deepEqual(await after(page, valueOf(field), ['Control+z', 'Control+z', 'Control+y', 'Control+Shift+z', 'Control+z', 'Control+z']), [once, '2031-05-10T10:30', once, twice, once, '2031-05-10T10:30']);
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:widget:days-until')).target === '2031-05-10T10:30');
      await page.keyboard.press('Control+y');
      await page.waitForFunction((value) => JSON.parse(localStorage.getItem('localkit:widget:days-until')).target === value, once);
      assert.equal(await stored(), once);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'easing-editor',
    name: 'a value that the page has written has no steps before it, and each field has its own',
    async run({ open }) {
      const session = await open(), page = await session.openTool('easing-editor');
      const x = page.locator('#tool-widget [data-value="0"]'), y = page.locator('#tool-widget [data-value="1"]'), code = () => page.locator('#tool-widget [data-output]').textContent();
      await x.focus();
      await page.keyboard.press('ArrowUp');
      await y.focus();
      await page.keyboard.press('ArrowUp');
      assert.equal(await code(), 'cubic-bezier(0.26, 0.11, 0.25, 1.00)');
      await page.keyboard.press('Control+z');
      assert.equal(await code(), 'cubic-bezier(0.26, 0.10, 0.25, 1.00)');
      await x.focus();
      await page.keyboard.press('Control+z');
      assert.equal(await code(), 'cubic-bezier(0.25, 0.10, 0.25, 1.00)');
      await page.keyboard.press('ArrowUp');
      await page.locator('#tool-widget [data-preset]').selectOption({ label: 'ease-out-back' });
      await x.focus();
      assert.deepEqual(await after(page, code, ['Control+z', 'Control+y']), Array(2).fill('cubic-bezier(0.34, 1.56, 0.64, 1.00)'));
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'interval-timer',
    name: 'Ctrl+Z works in the number fields of a timer, of a Studio dialog and of the settings',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('interval-timer');
      const there = async (selector, name) => {
        const field = page.locator(selector);
        await field.focus();
        const start = await field.inputValue();
        const [next] = await after(page, valueOf(field), ['ArrowUp']);
        assert.notEqual(next, start, name);
        assert.deepEqual(await after(page, valueOf(field), ['Control+z', 'Control+y', 'Control+z']), [start, next, start], name);
      };
      for (const name of ['work', 'rest', 'rounds']) await there(`#tool-widget [data-${name}]`, name);
      await session.openTool('vector-suite');
      // The size of the artboard counts when it is applied.
      await there('#tool-widget [data-board-w]', 'artboard width');
      await there('#tool-widget [data-board-h]', 'artboard height');
      await page.goto(session.origin + '/#/settings');
      await page.waitForFunction(() => /\d/.test(document.querySelector('[data-bind-current]')?.textContent)); // The server has told its port.
      await there('[data-http-port]', 'HTTP port');
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'image-editor',
    name: 'Ctrl+Z takes back a setting of a tool before the last change of the picture, and Ctrl+Y does both again in turn',
    async run({ open }) {
      const session = await open(), page = await session.openTool('image-editor');
      const click = (selector) => page.locator(selector).first().evaluate((node) => node.click());
      const layers = () => page.locator('#tool-widget .layer-row').count();
      const status = () => page.locator('#tool-widget [role=status]').first().textContent();
      await click('[data-menu-action="create"]');
      await click('[data-create-go]');
      await page.waitForFunction(() => document.querySelector('#tool-widget .layer-row'));
      const count = await layers();
      // A setting of the tool that was changed before the picture was: it comes after it.
      await click('[data-tool="rect"]');
      const stroke = page.locator('#tool-widget [data-shape-width]');
      await stroke.focus();
      await page.keyboard.press('ArrowUp');
      assert.equal(await stroke.inputValue(), '4');
      await click('[data-add-shape]');
      assert.equal(await layers(), count + 1);
      await click('[data-tool="bucket"]');
      const tolerance = page.locator('#tool-widget [data-tolerance]');
      await tolerance.focus();
      const state = async () => `${await tolerance.inputValue()} ${await layers() - count} ${await stroke.inputValue()}`;
      assert.deepEqual(await after(page, state, ['ArrowUp', 'ArrowUp']), ['41 1 4', '42 1 4']);
      assert.deepEqual(await after(page, state, ['Control+z', 'Control+z']), ['41 1 4', '40 1 4']);
      assert.deepEqual(await after(page, state, ['Control+z']), ['40 0 4']);
      assert.match(await status(), /^Undo: Add/);
      assert.deepEqual(await after(page, state, ['Control+y', 'Control+y', 'Control+y']), ['40 1 4', '41 1 4', '42 1 4']);
      // A new size that is not applied yet is no step of the picture.
      await click('[data-menu-action="canvas-size"]');
      const width = page.locator('#tool-widget [data-doc-width]'), before = await width.inputValue();
      await width.focus();
      assert.deepEqual(await after(page, async () => `${await width.inputValue()} ${await layers() - count}`, ['ArrowDown', 'Control+z', 'Control+y', 'Control+z']), [`${before - 1} 1`, `${before} 1`, `${before - 1} 1`, `${before} 1`]);
      assert.deepEqual(errors(session), []);
    },
  },
];
