// Easing curves that overshoot, and Ctrl+Z after the mouse wheel and the small buttons of a number field.
import assert from 'node:assert/strict';
import { engine } from '../other-browsers.mjs';

const errors = (session) => session.log.filter((line) => line.startsWith('pageerror'));
const widget = '#tool-widget';
const code = (page) => page.locator(widget + ' [data-output]').textContent();
const field = (page, i) => page.locator(`${widget} [data-value="${i}"]`);
const status = (page) => page.locator(widget + ' [role=status]').textContent();
// Where the browser's own animation with this timing function is, at these parts of its time.
const animated = (page, easing, times) => page.evaluate(([easing, times]) => {
  const box = document.body.appendChild(document.createElement('div'));
  box.style.position = 'relative';
  const animation = box.animate([{ left: '0px' }, { left: '1000px' }], { duration: 1000, easing, fill: 'both' });
  animation.pause();
  const found = times.map((time) => { animation.currentTime = time * 1000; return parseFloat(getComputedStyle(box).left) / 1000; });
  box.remove();
  return found;
}, [easing, times]);
// Whether the canvas has the color of the curve within three pixels of a place.
const curveAt = (page, x, y) => page.locator(widget + ' canvas').evaluate((canvas, [x, y]) => {
  const { data } = canvas.getContext('2d').getImageData(Math.round(x) - 3, Math.round(y) - 3, 7, 7);
  for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - 211) < 40 && Math.abs(data[i + 1] - 245) < 40 && Math.abs(data[i + 2] - 120) < 40) return true;
  return false;
}, [x, y]);
// Moves along the curve the browser computes and looks for it in the drawing, which shows the heights from `low` to `high`.
const drawn = async (page) => {
  const easing = await code(page);
  const [x1, y1, x2, y2] = easing.match(/-?[\d.]+(e[+-]?\d+)?/gi).map(Number);
  const low = Math.min(0, y1, y2), high = Math.max(1, y1, y2);
  const parts = [0.15, 0.3, 0.45, 0.6, 0.75, 0.9];
  // The time of the curve at parameter t, so that the places lie on it where it is steep, too.
  const times = parts.map((t) => 3 * (1 - t) ** 2 * t * x1 + 3 * (1 - t) * t ** 2 * x2 + t ** 3);
  const heights = await animated(page, easing, times);
  for (const [i, time] of times.entries()) assert.ok(await curveAt(page, 40 + time * 480, 280 - (heights[i] - low) / (high - low) * 240), `${easing} at ${time}: ${heights[i]} is not where the curve is drawn`);
  return heights;
};

export const checks = [
  {
    tool: 'easing-editor',
    name: 'the presets with overshoot are the ones of CSS, and the drawing shows the whole curve that the browser animates',
    async run({ open }) {
      const session = await open({ plainHttp: true }), page = await session.openTool('easing-editor');
      for (const [name, values] of [['ease-in-back', [0.36, 0, 0.66, -0.56]], ['ease-out-back', [0.34, 1.56, 0.64, 1]], ['ease-in-out-back', [0.68, -0.6, 0.32, 1.6]]]) {
        await page.locator('[data-preset]').selectOption({ label: name });
        assert.equal(await code(page), `cubic-bezier(${values.map((value) => value.toFixed(2)).join(', ')})`);
        for (let i = 0; i < 4; i++) assert.equal(Number(await field(page, i).inputValue()), values[i], name);
        assert.ok(await page.evaluate((easing) => CSS.supports('transition-timing-function', easing), await code(page)));
        const heights = await drawn(page);
        assert.ok(heights.some((height) => height < 0 || height > 1), name + ' does not overshoot');
      }
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'easing-editor',
    name: 'y takes any value by typing and by the arrow keys of its field, and x stays between 0 and 1',
    async run({ open }) {
      const session = await open(), page = await session.openTool('easing-editor');
      await field(page, 1).fill('-0.75');
      await field(page, 3).fill('2.5');
      assert.equal(await code(page), 'cubic-bezier(0.25, -0.75, 0.25, 2.50)');
      await drawn(page);
      await field(page, 3).press('ArrowUp');
      await field(page, 1).press('ArrowDown');
      assert.equal(await code(page), 'cubic-bezier(0.25, -0.76, 0.25, 2.51)');
      // What CSS refuses is refused, and it says why.
      assert.equal(await page.evaluate(() => CSS.supports('transition-timing-function', 'cubic-bezier(1.5, 0, 0, 0)')), false);
      for (const [typed, kept] of [['1.5', '1.00'], ['-1', '0.00']]) {
        await field(page, 2).fill(typed);
        await field(page, 2).press('Tab');
        assert.equal(await status(page), 'x stays between 0 and 1, because CSS allows no other value there.');
        assert.equal(await field(page, 2).inputValue(), kept);
      }
      for (const [i, typed] of [[1, '40'], [3, '-1000']]) await field(page, i).fill(typed);
      assert.equal(await code(page), 'cubic-bezier(0.25, 40.00, 0.00, -1000.00)');
      await drawn(page);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'easing-editor',
    name: 'a handle is dragged beyond 0 and 1, the drawing grows with it and nothing jumps',
    async run({ open }) {
      const session = await open(), page = await session.openTool('easing-editor');
      const canvas = page.locator(widget + ' canvas');
      await canvas.scrollIntoViewIfNeeded();
      const box = await canvas.boundingBox();
      const to = (x, y) => page.mouse.move(box.x + (x / 560) * box.width, box.y + (y / 320) * box.height);
      const y = async () => Number(await field(page, 3).inputValue());
      // The second handle of "ease" stands at x .25 and y 1.
      await to(160, 40);
      await page.mouse.down();
      // While it is inside the drawing, a pixel is worth the same all the way.
      const seen = [];
      for (const row of [30, 20, 12, 0, -30, -60]) { await to(160, row); seen.push(await y()); }
      assert.deepEqual(seen.slice(0, 3), [1.04, 1.08, 1.12]);
      assert.ok(seen.every((value, i) => !i || value > seen[i - 1]), String(seen));
      // Back where it was, it has the value it had there: the drawing has not moved under the pointer.
      await to(160, 20);
      assert.equal(await y(), 1.08);
      await to(160, -60);
      await page.mouse.up();
      assert.equal(await y(), seen.at(-1));
      assert.equal(await page.locator('[data-preset] option:checked').textContent(), 'Custom');
      await drawn(page);
      // The button on the handle lies inside the drawing again, on the handle.
      const inside = await canvas.boundingBox(), handle = await page.locator(widget + ' [data-handle="1"]').boundingBox();
      assert.ok(handle.y >= inside.y && handle.y + handle.height <= inside.y + inside.height);
      // Downwards in the same way, far below the drawing.
      const at = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x, inside.y + inside.height + 80);
      await page.mouse.up();
      assert.ok(await y() < -0.3, String(await y()));
      await drawn(page);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'easing-editor',
    name: 'both handles can be reached with Tab and moved with the arrow keys, on a phone too',
    async run({ open }) {
      const session = await open({ viewport: { width: 390, height: 800 } }), page = await session.openTool('easing-editor');
      const first = page.getByRole('button', { name: /^First handle: x 0\.25, y 0\.10\. The arrow keys/ });
      await first.focus();
      for (const key of ['ArrowDown', 'Shift+ArrowDown', 'Shift+ArrowDown', 'ArrowLeft', 'Shift+ArrowLeft', 'Shift+ArrowLeft', 'Shift+ArrowLeft']) await page.keyboard.press(key);
      assert.equal(await code(page), 'cubic-bezier(0.00, -0.11, 0.25, 1.00)');
      assert.equal(await status(page), 'First handle: x 0.00, y -0.11.');
      await page.keyboard.press('Tab');
      assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), /^Second handle: x 0\.25, y 1\.00\./);
      assert.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none');
      for (const key of ['Shift+ArrowUp', 'ArrowUp', 'Shift+ArrowRight', 'ArrowRight']) await page.keyboard.press(key);
      assert.equal(await code(page), 'cubic-bezier(0.00, -0.11, 0.36, 1.11)');
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#tool-widget [data-value]')].map((node) => node.value)), ['0.00', '-0.11', '0.36', '1.11']);
      await drawn(page);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'interval-timer',
    name: 'Ctrl+Z takes back what the mouse wheel and the small buttons of a number field did',
    async run({ open }) {
      const session = await open(), page = await session.openTool('interval-timer');
      const rounds = page.locator(widget + ' [data-rounds]');
      const start = Number(await rounds.inputValue());
      await rounds.focus();
      const box = await rounds.boundingBox();
      // In Firefox and WebKit the wheel does not change a number field.
      if (!engine || engine === 'android') {
        await page.mouse.move(box.x + 10, box.y + box.height / 2);
        await page.mouse.wheel(0, -100);
        await page.waitForFunction((value) => Number(document.querySelector('[data-rounds]').value) === value, start + 1);
        await page.keyboard.press('Control+z');
        assert.equal(Number(await rounds.inputValue()), start);
        await page.keyboard.press('Control+y');
        assert.equal(Number(await rounds.inputValue()), start + 1);
        await page.keyboard.press('Control+z');
      }
      // The upper one of the small buttons at the end of the field, which shows while the pointer is over it.
      let pressed = false;
      for (let left = 6; left < 40 && !pressed; left += 3) {
        await page.mouse.click(box.x + box.width - left, box.y + box.height / 2 - 4);
        pressed = Number(await rounds.inputValue()) !== start;
      }
      assert.ok(pressed, 'no small button found');
      await page.mouse.click(box.x + 10, box.y + box.height / 2);
      await page.keyboard.press('Control+z');
      assert.equal(Number(await rounds.inputValue()), start);
      await page.keyboard.press('Control+Shift+Z');
      assert.equal(Number(await rounds.inputValue()), start + 1);
      assert.deepEqual(errors(session), []);
    },
  },
];
