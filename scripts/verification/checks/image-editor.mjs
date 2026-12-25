// Image Editor: crops, selections and shapes with the keyboard, proportions of a transformed picture, and use on a phone.
import assert from 'node:assert/strict';
import { blocks, blue, editor, near, none, plain, red, white } from '../image-editor-page.mjs';

const phone = { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } };
const sides = ['x', 'y', 'w', 'h'];
// Works with the keys only: chooses a tool, types into its number fields and presses its buttons.
const keyboard = ({ page }) => {
  const key = page.keyboard, field = (side) => page.locator(`[data-context-slot] [data-frame="${side}"]`);
  const keys = {
    press: async (...names) => { for (const name of names) await key.press(name); },
    on: async (selector, ...names) => { await page.locator(selector).focus(); await keys.press(...names); },
    tool: (name) => keys.on(`[data-tool="${name}"]`, 'Enter'),
    type: async (numbers) => {
      for (const [side, number] of Object.entries(numbers)) {
        await field(side).focus();
        await keys.press('Control+a');
        await key.type(String(number));
      }
    },
    numbers: () => Promise.all(sides.map(async (side) => Number(await field(side).inputValue()))),
  };
  return keys;
};
const steps = async (it) => { const { steps, at } = await it.history(); return steps.slice(1, at + 1); };
const dragCorner = async (it, by, { shift = false, touch = false } = {}) => {
  const [x, y, w, h] = await it.frame(), [from, to] = await it.places([[x + w, y + h], [x + w + by[0], y + h + by[1]]]), { page } = it;
  if (shift) await page.keyboard.down('Shift');
  if (touch) {
    const input = await page.context().newCDPSession(page), send = (type, ...touchPoints) => input.send('Input.dispatchTouchEvent', { type, touchPoints });
    await send('touchStart', { x: from[0], y: from[1] });
    for (let i = 1; i <= 6; i++) await send('touchMove', { x: from[0] + (to[0] - from[0]) * i / 6, y: from[1] + (to[1] - from[1]) * i / 6 });
    await send('touchEnd');
  } else {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 6 });
    await page.mouse.up();
  }
  if (shift) await page.keyboard.up('Shift');
  await it.says(/^Transform applied/);
  return it.frame();
};
const smallLayer = async (it) => {
  await it.page.locator('[data-add-image-file]').setInputFiles(plain('logo.png', '60x40', 'red'));
  await it.page.waitForFunction(() => document.querySelectorAll('[data-layer-name]').length === 2);
  await it.tool('transform');
};

export const checks = [
  {
    tool: 'image-editor',
    name: 'A picture is cropped with the keyboard, by numbers that also show and change what was dragged',
    async run({ open }) {
      const it = await editor(open), keys = keyboard(it);
      await keys.tool('crop');
      assert.deepEqual(await keys.numbers(), [0, 0, 400, 300], 'the whole picture at first');
      await keys.type({ x: 200, y: 100, w: 1000 });
      await keys.press('Tab');
      assert.deepEqual(await keys.numbers(), [200, 100, 200, 200], 'a crop ends at the border of the picture');
      await it.says(/^Crop rectangle: 200×200 px at X 200, Y 100/);
      await keys.type({ w: 100, h: 60 });
      await keys.press('Tab', 'Enter'); // the button behind the last field
      await it.says(/^Document cropped to 100×60/);
      assert.deepEqual(await it.size(), [100, 60]);
      const picture = await it.out();
      for (const [x, y] of [[0, 0], [99, 0], [0, 59], [99, 59]]) near(picture.at(x, y), blue, 0, `at ${x},${y}`);
      assert.deepEqual(await steps(it), ['Crop document']);
      await keys.press('Control+z');
      assert.deepEqual([await it.size(), await keys.numbers()], [[400, 300], [0, 0, 400, 300]]);
      // Dragged, corrected by one number, applied with Enter in the field
      await it.drag([60, 50], [150, 150]);
      assert.deepEqual(await keys.numbers(), [60, 50, 90, 100]);
      await keys.type({ x: 50 });
      await keys.type({ w: 100 });
      await keys.press('Enter');
      const second = await it.out();
      assert.deepEqual([second.width, second.height, second.box((pixel) => pixel.join() === red.join())], [100, 100, [0, 0, 100, 100]]);
      await keys.press('Control+z');
      assert.deepEqual(await it.size(), [400, 300], 'one step back');
      // Numbers without a rectangle change nothing, and Escape takes the crop away.
      await keys.type({ w: 0 });
      assert.ok(await it.page.locator('[data-apply-crop]').isDisabled());
      await keys.type({ w: 30 });
      await keys.press('Escape');
      await it.says(/^Crop cancelled/);
      assert.deepEqual([await keys.numbers(), await it.page.locator('[data-apply-crop]').isDisabled()], [[0, 0, 400, 300], true]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'Rectangles, ellipses and lines are added and changed with the keyboard, each as one step',
    async run({ open }) {
      const it = await editor(open, plain('ground.png', '400x300', 'white')), keys = keyboard(it), add = '[data-add-shape]';
      const painted = async () => (await it.out()).box((pixel) => pixel.join() !== white.join());
      for (const [selector, value] of [['[data-shape-fill]', '#ff0000'], ['[data-shape-width]', '0']]) await it.set(selector, value);
      await keys.tool('rect');
      assert.deepEqual(await keys.numbers(), [100, 75, 200, 150], 'in the middle of the visible part');
      await keys.type({ x: 20, y: 30, w: 100, h: 50 });
      assert.equal((await it.layers()).length, 1, 'typing alone adds nothing');
      await keys.on(add, 'Enter');
      await it.says(/^Added a rectangle: 100×50 px at X 20, Y 30/);
      assert.deepEqual([await painted(), await steps(it)], [[20, 30, 100, 50], ['Add shape']]);
      // Now the numbers belong to that rectangle.
      await keys.type({ w: 140 });
      await keys.press('Tab');
      assert.deepEqual([await painted(), await steps(it)], [[20, 30, 140, 50], ['Add shape', 'Resize shape']]);
      await keys.on(add, 'Space', 'Space');
      const [one, two] = [await keys.numbers(), (await it.layers()).length];
      assert.deepEqual([one[2], one[3], two], [200, 150, 4], 'two more');
      assert.ok(one[0] !== 100 && one[1] !== 75, 'the second stands beside the first');
      await keys.press('Control+z', 'Control+z', 'Control+z', 'Control+z');
      assert.deepEqual(await it.layers(), ['ground']);

      await keys.tool('ellipse');
      await keys.type({ x: 100, y: 100, w: 80, h: 40 });
      await keys.press('Enter');
      await it.says(/^Added an ellipse: 80×40 px at X 100, Y 100/);
      assert.deepEqual(await painted(), [100, 100, 80, 40]);
      near((await it.out()).at(101, 101), white, 0, 'outside of the curve');
      await keys.press('Control+z');

      await it.set('[data-shape-width]', 2);
      await keys.tool('line');
      await keys.type({ x: 200, y: 50, w: 100, h: 50 }); // from the right to the left
      await keys.press('Enter');
      await it.says(/^Added a line from 200, 50 to 100, 50/);
      const [x, y, w, h] = await painted();
      assert.ok(y === 49 && h === 2 && Math.abs(x - 99) <= 1 && Math.abs(w - 102) <= 2, `${[x, y, w, h]}`);
      await keys.type({ w: 300 });
      assert.deepEqual(await it.frame(), [200, 50, 100, 0], 'the other end stays');
      await keys.press('Tab', 'Control+z', 'Control+z');

      // What is dragged is shown in numbers and can be corrected there.
      await keys.tool('rect');
      await it.drag([40, 40], [90, 120]);
      assert.deepEqual(await keys.numbers(), [40, 40, 50, 80]);
      await keys.type({ h: 60 });
      assert.deepEqual(await it.frame(), [40, 40, 50, 60]);
      await it.menu('add-ellipse');
      await it.says(/^Added an ellipse: 200×150 px at X 100, Y 75/);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'A part of the picture is selected with the keyboard, as a rectangle or an ellipse',
    async run({ open }) {
      const it = await editor(open, plain('ground.png', '400x300', 'white')), keys = keyboard(it);
      const holes = async () => (await it.out()).box((pixel) => pixel[3] === 0);
      await keys.tool('sel-rect');
      assert.deepEqual(await keys.numbers(), [0, 0, 400, 300]);
      await keys.type({ x: 300, y: 20, w: 200, h: 30 });
      await keys.press('Tab');
      await it.says(/^Selected a rectangle: 100×30 px at X 300, Y 20/);
      await keys.on('[data-sel-delete]', 'Enter');
      assert.deepEqual(await holes(), [300, 20, 100, 30]);
      await keys.press('Control+z');

      await keys.tool('sel-ellipse');
      await keys.on('[data-context-slot] [data-frame="x"]', 'Enter'); // the same frame in the other shape
      await it.says(/^Selected an ellipse: 100×30 px at X 300, Y 20/);
      await keys.on('[data-sel-delete]', 'Enter');
      const picture = await it.out();
      assert.deepEqual(picture.at(350, 35), none);
      assert.deepEqual(picture.at(301, 21), white, 'the corner of the frame is not selected');
      await keys.press('Control+z');

      // Arrow keys change a number, and that is one step however often they are pressed.
      const before = (await steps(it)).length;
      await keys.on('[data-context-slot] [data-frame="y"]', 'ArrowUp', 'ArrowUp', 'ArrowUp');
      assert.deepEqual([await keys.numbers(), (await steps(it)).length], [[300, 23, 100, 30], before + 1]);
      await it.drag([50, 60], [150, 100]);
      assert.deepEqual(await keys.numbers(), [50, 60, 100, 40]);
      await keys.press('Control+d');
      assert.deepEqual(await keys.numbers(), [0, 0, 400, 300]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'A picture layer keeps its proportions when a finger drags its corner, and a switch turns that off',
    async run({ open }) {
      const it = await editor(open, plain('ground.png', '400x300', 'white'), phone), keep = it.page.locator('[data-keep-ratio]');
      await smallLayer(it);
      const [, , w, h] = await dragCorner(it, [90, 10], { touch: true });
      assert.ok(w > 90 && Math.abs(w / h - 1.5) < 0.03, `${w}×${h} instead of 3:2`);
      assert.ok(await keep.isChecked());
      await it.menu('undo');
      await keep.setChecked(false);
      const [, , wide, high] = await dragCorner(it, [90, 10], { touch: true });
      assert.ok(Math.abs(wide - 150) <= 2 && Math.abs(high - 50) <= 2, `${wide}×${high} instead of 150×50`);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'Shift turns Keep proportions round, and the switch says what counts for the active layer',
    async run({ open }) {
      const it = await editor(open, plain('ground.png', '400x300', 'white')), keep = it.page.locator('[data-keep-ratio]');
      const state = async () => [await keep.isChecked(), await keep.isDisabled()];
      await smallLayer(it);
      const [, , w, h] = await dragCorner(it, [90, 10], { shift: true });
      assert.ok(Math.abs(w - 150) <= 2 && Math.abs(h - 50) <= 2, `${w}×${h} instead of 150×50`);
      await it.menu('add-text');
      assert.deepEqual(await state(), [true, true], 'text always keeps them');
      await it.menu('add-rect');
      await it.tool('transform');
      assert.deepEqual(await state(), [false, false], 'a shape is drawn in any proportion');
      const free = await dragCorner(it, [50, 0]);
      assert.ok(Math.abs(free[2] - 250) <= 2 && Math.abs(free[3] - 150) <= 2, `${free}`);
      const even = await dragCorner(it, [40, 40], { shift: true });
      assert.ok(Math.abs(even[2] / even[3] - free[2] / free[3]) < 0.03, `${even}`);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'On a phone the messages are in view, the tools have a name and icons of their own, and the numbers fit in one row',
    async run({ open }) {
      const it = await editor(open, plain('photo.png', '600x400', 'white'), phone), { page } = it;
      const loaded = await it.status();
      assert.match(loaded, /^Loaded 600×400px\./);
      assert.doesNotMatch(loaded, /\b(?:left|right|above|below)\b/, 'names a side that is another one on a phone');
      for (const [action, text] of [['shortcuts', /^Shortcuts:/], ['about', /^Image Editor:/]]) {
        await it.menu(action);
        await it.says(text);
        const seen = await page.evaluate(() => {
          const line = document.querySelector('.pixlr-editor > [role=status]'), { left, top, bottom, height } = line.getBoundingClientRect();
          return top >= 0 && bottom <= innerHeight + 1 && document.elementFromPoint(left + 5, top + height / 2) === line;
        });
        assert.ok(seen, `${action}: the message is outside of the visible part`);
      }
      const bar = page.getByRole('toolbar', { name: 'Tools' });
      assert.equal(await bar.count(), 1);
      const icons = await bar.locator('button svg').evaluateAll((all) => all.map((svg) => svg.innerHTML));
      assert.deepEqual([icons.length, new Set(icons).size], [19, 19]);
      await it.tool('crop');
      const { tops, over } = await page.evaluate(() => ({
        tops: new Set([...document.querySelectorAll('[data-context-slot] [data-frame]')].map((input) => Math.round(input.getBoundingClientRect().top))).size,
        over: document.documentElement.scrollWidth - innerWidth,
      }));
      assert.ok(tops === 1 && over <= 0, `${tops} rows, ${over} pixels too wide`);
      it.clean();
    },
  },
];
