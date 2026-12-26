// What Firefox and WebKit do in another way than Chromium. GitHub runs these in all three browsers.
import assert from 'node:assert/strict';

export const checks = [
  {
    tool: 'gradient-generator',
    name: 'Tab reaches every color field of a page, forwards and backwards',
    async run({ open }) {
      const session = await open(), page = await session.openTool('gradient-generator');
      const focused = () => page.evaluate(() => [...document.querySelectorAll('#tool-form input[type=color]')].indexOf(document.activeElement));
      const colors = await page.locator('#tool-form input[type=color]').count(), passed = [];
      assert.ok(colors >= 2, `${colors} color fields`);
      const walk = async (key) => {
        const seen = [];
        for (let i = 0; i < 60 && seen.length < colors; i++) {
          await page.keyboard.press(key);
          const at = await focused();
          if (at >= 0) seen.push(at);
        }
        passed.push(seen);
      };
      await page.locator('#tool-form').evaluate((form) => { form.tabIndex = -1; form.focus(); });
      await walk('Tab');
      await page.keyboard.press('Tab');
      assert.equal(await focused(), -1, 'Tab goes on from the last color field');
      await walk('Shift+Tab');
      const all = Array.from({ length: colors }, (_, i) => i);
      assert.deepEqual(passed, [all, all.toReversed()]);
    },
  },
];
