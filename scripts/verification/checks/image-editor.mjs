// Image Editor: crops, selections and shapes with the keyboard, proportions of a transformed picture, and use on a phone.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { blue, editor, near, none, plain, red, white } from '../image-editor-page.mjs';
import { silentNumbers } from '../other-browsers.mjs';
import { withoutSmoothing } from './leftovers-pictures.mjs';

const phone = { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } };
const sides = ['x', 'y', 'w', 'h'];
// Works with the keys only: chooses a tool, types into its number fields and presses its buttons.
const keyboard = ({ page }) => {
  const key = page.keyboard, field = (side) => page.locator(`[data-context-slot] > :not([hidden]) [data-frame="${side}"]`);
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

// What the controls of the Layers panel are called, from the top of the list
const layerLabels = ({ page }) => page.locator('[data-row]').evaluateAll((rows) => rows.map((row) => [row.querySelector('input'), row.querySelector('button')].map((node) => node.getAttribute('aria-label'))));
const drop = ({ page }, ...files) => page.evaluate((files) => {
  const dataTransfer = new DataTransfer();
  for (const { name, mimeType, base64 } of files) dataTransfer.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name, { type: mimeType }));
  document.querySelector('[data-stage]').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
}, files.map(({ buffer, ...file }) => ({ ...file, base64: buffer.toString('base64') })));
const magick = (args, input) => execFileSync('magick', args, { input, timeout: 240000, maxBuffer: 1 << 28 });
const picture = (name, ...args) => ({ name, mimeType: 'image/' + name.split('.').pop(), buffer: magick([...args, name.split('.').pop() + ':-']) });

// A white picture of 400 × 300 with a red layer in its middle
const withLayer = async (open, size) => {
  const it = await editor(open, plain('base.png', '400x300', 'white'));
  await it.page.locator('[data-add-image-file]').setInputFiles(plain('layer.png', size, 'red'));
  await it.says(/^Added layer\.png/);
  return it;
};
const frameFields = async (it, panel, frame) => { for (const [i, side] of sides.entries()) await it.set(`[data-opt="${panel}"] [data-frame="${side}"]`, frame[i]); };
// Compares every pixel of two exported pictures; `place` says where in `before` a pixel of `after` was.
const samePicture = (after, before, about, place = (point) => point, room = 2) => {
  for (let y = 0; y < after.height; y++) for (let x = 0; x < after.width; x++) near(after.at(x, y), before.at(...place([x, y])), room, `${about}, at ${x},${y}:`);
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
    name: 'A number typed again after Undo is a step of its own, also in a browser that sends no change for the value of its last one',
    async run({ open }) {
      const it = await withLayer((options) => open({ ...options, init: silentNumbers }), '60x40'), { page } = it, field = page.locator('[data-prop-x]'), start = Number(await field.inputValue()), values = [];
      const type = async (number) => { await field.focus(); for (const key of ['Control+a', ...String(number), 'Enter']) await page.keyboard.press(key); };
      const undo = async () => { await page.keyboard.press('Control+z'); values.push(Number(await field.inputValue()) - start); };
      await type(start + 5);
      await undo();
      await type(start + 5);
      await type(start + 7);
      await undo();
      await undo();
      assert.deepEqual(values, [0, 5, 0]);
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
  {
    tool: 'image-editor',
    name: 'The first picture of an animation and a photo that is cut off are named when they are opened or added',
    async run({ open }) {
      const frames = ['red', 'lime', 'blue'].flatMap((color) => ['-size', '120x80', 'xc:' + color]), moving = picture('moving.gif', '-delay', '20', ...frames);
      const whole = picture('photo.jpg', '-seed', '7', '-size', '1200x900', 'plasma:red-blue', '-interlace', 'JPEG', '-quality', '90'), cut = { ...whole, name: 'cut.jpg', buffer: whole.buffer.subarray(0, whole.buffer.length >> 1) };
      const animation = /Only the first picture of the animation was used\./, blurred = /The file is cut off, so a part of the picture can be missing or blurred\./;
      const it = await editor(open, moving);
      assert.match(await it.status(), animation);
      await it.open(cut);
      assert.match(await it.status(), blurred);
      await it.open(whole);
      assert.doesNotMatch(await it.status(), /first picture|cut off/);
      await drop(it, moving);
      await it.says(/^Added moving\.gif as a layer\. Only the first picture of the animation was used\./);
      // Of several files the message says which one it is about.
      const both = /moving\.gif: Only the first picture of the animation was used\..* cut\.jpg: The file is cut off, so a part/;
      await drop(it, moving, cut);
      await it.says(new RegExp('^Added moving\\.gif, cut\\.jpg as 2 layers\\. .*' + both.source));
      const empty = await editor(open, null);
      await drop(empty, moving, cut);
      await empty.says(new RegExp('^Added cut\\.jpg as a layer\\. .*' + both.source));
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'The name field and the eye of each layer say which layer they belong to, also after renaming it (rest-51 006)',
    async run({ open }) {
      const it = await editor(open, plain('chart.png', '400x300', 'white')), { page } = it, labels = (name) => ['Name of ' + name, 'Toggle visibility of ' + name];
      await it.menu('dup');
      assert.deepEqual(await layerLabels(it), [labels('chart copy'), labels('chart')]);
      for (const name of ['Say "$& <b>" ü', 'Title']) {
        await page.locator('[data-layer-name]').first().fill(name);
        await page.keyboard.press('Tab');
        assert.deepEqual(await layerLabels(it), [labels(name), labels('chart')]);
      }
      await it.menu('undo');
      assert.deepEqual((await layerLabels(it))[0], labels('Say "$& <b>" ü'));
      // Layers with the same name are counted.
      await page.locator('[data-layer-name]').first().fill('chart');
      await page.keyboard.press('Tab');
      assert.deepEqual(await layerLabels(it), [labels('chart (1 of 2)'), labels('chart (2 of 2)')]);
      const eye = page.getByRole('button', { name: 'Toggle visibility of chart (1 of 2)', exact: true });
      await eye.click();
      assert.deepEqual([await eye.getAttribute('aria-pressed'), await eye.getAttribute('title')], ['false', 'Toggle visibility of chart (1 of 2)']);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'A number that leaves no frame in the picture changes nothing, and none of its digits count',
    async run({ open }) {
      const it = await editor(open), keys = keyboard(it), outside = (label, number, old) => new RegExp(`^With ${label} ${number} the frame lies outside of the picture, which is 400×300 px, so ${label} stays ${old}\\.`);
      await keys.tool('crop');
      // Without a crop before
      for (const [side, label] of [['x', 'X'], ['y', 'Y']]) {
        await keys.type({ [side]: 750 });
        assert.ok(await it.page.locator('[data-apply-crop]').isDisabled(), 'no crop is left of the digits');
        await keys.press('Enter');
        await it.says(outside(label, 750, 0));
        assert.deepEqual([await it.size(), await keys.numbers()], [[400, 300], [0, 0, 400, 300]]);
      }
      // With one, which comes back. The number in the field is 9 and 95 on the way.
      await keys.type({ x: 101 });
      await keys.type({ w: 100 });
      await keys.type({ x: 950 });
      await keys.press('Enter');
      await it.says(outside('X', 950, 101));
      assert.deepEqual([await it.size(), await keys.numbers()], [[400, 300], [101, 0, 100, 300]]);
      for (const [side, label, old] of [['w', 'Width', 100], ['h', 'Height', 300]]) {
        await keys.type({ [side]: 0 });
        await keys.press('Tab');
        await it.says(new RegExp(`^${label} has to be at least 1, so ${label} stays ${old}\\.`));
        assert.deepEqual(await keys.numbers(), [101, 0, 100, 300]);
      }
      await keys.type({ x: 95 });
      await keys.press('Backspace', 'Backspace', 'Enter');
      await it.says(/^No number was typed, so X stays 101\./);
      assert.deepEqual([await it.size(), await keys.numbers()], [[400, 300], [101, 0, 100, 300]]);
      await keys.press('Enter');
      await it.says(/^Document cropped to 100×300/);
      await keys.press('Control+z');

      await keys.tool('sel-rect');
      await keys.type({ x: 950 });
      await keys.press('Enter');
      await it.says(outside('X', 950, 0));
      assert.deepEqual([await steps(it), await keys.numbers()], [[], [0, 0, 400, 300]]);
      await keys.type({ x: 100 });
      await keys.press('Tab');
      await keys.type({ y: 300 });
      await keys.press('Tab');
      await it.says(outside('Y', 300, 0));
      assert.deepEqual([await steps(it), await keys.numbers()], [['Select'], [100, 0, 300, 300]]);
      // A shape may lie outside, but a field that was left empty changes nothing.
      await keys.tool('rect');
      await keys.type({ x: 20, y: 30, w: 100, h: 50 });
      await keys.press('Enter');
      await keys.type({ w: 77 });
      await keys.press('Backspace', 'Backspace', 'Tab');
      await it.says(/^No number was typed, so Width stays 100\./);
      assert.deepEqual([await it.frame(), (await steps(it)).at(-1)], [[20, 30, 100, 50], 'Add shape']);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'The frame of a selection goes with the selection, also when its number was typed again',
    async run({ open }) {
      const it = await editor(open, plain('ground.png', '400x300', 'white')), keys = keyboard(it), shades = () => it.shown([20, 150], [250, 150]);
      await keys.tool('sel-rect');
      await keys.type({ x: 100 });
      await keys.press('Tab');
      await keys.type({ x: 100 }); // The browser sends no change event for the same number.
      await keys.press('Tab');
      await keys.type({ w: 100 });
      await keys.type({ w: 300 });
      await keys.press('Tab');
      assert.deepEqual(await keys.numbers(), [100, 0, 300, 300]);
      const selected = await shades();
      await keys.on('[data-sel-none]', 'Enter');
      await it.says(/^Selection cleared/);
      assert.deepEqual([await shades(), await keys.numbers()], [[white, white], [0, 0, 400, 300]]);
      assert.notDeepEqual(selected[1], white, 'the tint of the selection');
      // A number in the field that has not been finished when something else changes the picture
      await keys.type({ x: 200 });
      await it.menu('rotate-right');
      assert.deepEqual([await it.size(), await keys.numbers()], [[300, 400], [0, 200, 300, 200]]);
      await keys.on('[data-sel-none]', 'Enter');
      assert.deepEqual([await keys.numbers(), await shades()], [[0, 0, 300, 400], [white, white]]);
      // An ellipse stays one when a number of its frame is typed again.
      await keys.tool('sel-ellipse');
      await keys.type({ x: 100, y: 100, w: 80, h: 40 });
      await keys.press('Tab');
      const before = await steps(it);
      await keys.tool('sel-rect');
      await keys.type({ x: 100 });
      await keys.press('Tab');
      assert.deepEqual(await steps(it), before);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'The place that is suggested for a new shape is in the part that is seen, and never on an equal shape',
    async run({ open }) {
      const it = await editor(open, plain('ground.png', '3000x2000', 'white')), keys = keyboard(it), { page } = it, add = '[data-add-shape]';
      const seen = () => page.evaluate(() => {
        const stage = document.querySelector('[data-stage]'), a = document.querySelector('[data-stage-wrap]').getBoundingClientRect(), b = stage.getBoundingClientRect(), scale = stage.width / b.width;
        return [Math.max(0, (a.left - b.left) * scale), Math.max(0, (a.top - b.top) * scale), (a.right - b.left) * scale, (a.bottom - b.top) * scale];
      });
      const inView = ([x, y, w, h], [left, top, right, bottom]) => assert.ok(x >= left && y >= top && x + w <= right && y + h <= bottom, `${[x, y, w, h]} is not in ${[left, top, right, bottom]}`);
      await keys.tool('rect');
      const whole = await keys.numbers();
      await it.zoom(400);
      await page.evaluate(() => Object.assign(document.querySelector('[data-stage-wrap]'), { scrollLeft: 0, scrollTop: 0 }));
      await page.waitForFunction((x) => Number(document.querySelector('[data-context-slot] [data-frame="x"]').value) < x / 4, whole[0]);
      const suggested = await keys.numbers();
      await keys.on(add, 'Enter');
      assert.deepEqual([await it.frame(), suggested], [suggested, suggested]);
      inView(suggested, await seen());
      // What was typed stays, wherever the view goes.
      await keys.press('Control+z');
      await keys.type({ x: 2000 });
      await it.zoom(100);
      await keys.on(add, 'Enter');
      assert.deepEqual(await it.frame(), [2000, ...suggested.slice(1)]);

      // Equal shapes, while another layer is active or the first one is locked
      const other = await editor(open, plain('w.png', '400x300', 'white')), hands = keyboard(other), background = '[data-row]:last-child .layer-kind';
      await other.menu('add-rect');
      const places = [await other.frame()];
      for (const step of [() => other.menu('add-rect'), () => hands.on(add, 'Enter')]) {
        await other.click(background);
        await step();
        places.push(await other.frame());
      }
      await other.click('[data-lock-btn]');
      await hands.on(add, 'Enter');
      places.push(await other.frame());
      assert.deepEqual([places[0], new Set(places.map(String)).size], [[100, 75, 200, 150], 4], places.join(' | '));
      // A place that was typed is used as it is.
      await other.click(background);
      await hands.type({ x: 100, y: 75, w: 200, h: 150 });
      await hands.on(add, 'Enter');
      assert.deepEqual(await other.frame(), places[0]);
      it.clean();
      other.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'Enter in a field of the dialog Canvas size resizes the document once',
    async run({ open }) {
      const it = await editor(open, plain('base.png', '400x300', 'white'));
      await it.menu('canvas-size');
      await it.page.locator('[data-doc-width]').fill('200');
      await it.page.locator('[data-doc-height]').fill('150');
      await it.page.locator('[data-doc-height]').press('Enter');
      await it.says(/^Document resized to 200×150/);
      const { steps, at } = await it.history();
      assert.equal(at, 1, JSON.stringify(steps));
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'A picture keeps fine detail when it is made half as large or a little less, in browsers that skip pixels',
    async run({ open }) {
      const side = 1200, rings = magick(['-', '-depth', '8', 'png:-'], Buffer.concat([Buffer.from(`P5 ${side} ${side} 255\n`), Buffer.from(Uint8Array.from({ length: side * side }, (_, i) => 127.5 + 127.5 * Math.sin(((i % side - side / 2) ** 2 + (Math.floor(i / side) - side / 2) ** 2) / 450)))]));
      const it = await editor(open, { name: 'rings.png', mimeType: 'image/png', buffer: rings }, { init: withoutSmoothing });
      const levels = {};
      for (const size of [640, 800, 320]) {
        await it.set('[data-doc-width]', size);
        await it.set('[data-doc-height]', size);
        await it.click('[data-doc-resize]');
        await it.says(new RegExp(`^Document resized to ${size}×${size}`));
        const { bytes } = await it.out(), wanted = magick(['-', '-filter', 'Lanczos', '-resize', `${size}x${size}!`, '-depth', '8', 'gray:-'], rings);
        levels[size] = Math.sqrt(wanted.reduce((sum, value, i) => sum + (value - bytes[i * 4]) ** 2, 0) / wanted.length);
        await it.menu('undo');
      }
      assert.ok(Object.values(levels).every((value) => value < 22), JSON.stringify(levels));
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'A blurred layer with more contrast has no soft border at the edge of the document, in browsers that cut each step there, as Firefox',
    async run({ open }) {
      // Draws the steps in front of a blur on a canvas of the same size, and then the blur, as Firefox does.
      const cutting = () => {
        const { drawImage } = CanvasRenderingContext2D.prototype;
        CanvasRenderingContext2D.prototype.drawImage = function (...args) {
          const at = (this.filter ?? '').indexOf('blur(');
          if (at <= 0) return drawImage.apply(this, args);
          const step = Object.assign(document.createElement('canvas'), { width: this.canvas.width, height: this.canvas.height }), ctx = step.getContext('2d');
          ctx.setTransform(this.getTransform());
          ctx.filter = this.filter.slice(0, at);
          drawImage.apply(ctx, args);
          this.save();
          this.resetTransform();
          this.filter = this.filter.slice(at);
          drawImage.call(this, step, 0, 0);
          this.restore();
        };
      };
      const ground = picture('ground.png', '-size', '400x300', 'gradient:red-blue'), pictures = [];
      for (const init of [undefined, cutting]) {
        const it = await editor(open, ground, { init }), keys = keyboard(it), shown = [];
        const blur = async () => { await it.set('[data-adj="blur"]', 10); await it.set('[data-adj="contrast"]', 140); shown.push(await it.out()); };
        await blur(); // fills the document
        await it.menu('dup');
        await it.set('[data-prop-x]', -80);
        await it.set('[data-prop-y]', 50);
        shown.push(await it.out());
        await it.set('[data-prop-blend]', 'linear-burn'); // calculated pixel by pixel
        shown.push(await it.out());
        await keys.tool('crop');
        await keys.type({ x: 150, y: 100, w: 200, h: 150 });
        await keys.press('Enter');
        await it.says(/^Document cropped/);
        shown.push(await it.out());
        pictures.push(shown);
        it.clean();
      }
      for (const [i, { width, height, bytes }] of pictures[1].entries()) {
        const wanted = pictures[0][i];
        assert.deepEqual([width, height], [wanted.width, wanted.height]);
        const off = bytes.reduce((most, value, at) => Math.max(most, Math.abs(value - wanted.bytes[at])), 0);
        assert.ok(off <= 3, `picture ${i + 1}: ${off} levels off`);
      }
    },
  },
  {
    tool: 'vector-suite',
    name: 'A picture that is too large for the browser gets a message where every call on its canvas is an error, as in Firefox',
    async run({ open }) {
      const session = await open({ init: () => {
        const kind = CanvasRenderingContext2D.prototype, refuse = (own) => function (...args) {
          if (this.canvas.width * this.canvas.height > 472e6) throw new DOMException('Canvas is already in error state.', 'InvalidStateError');
          return own.apply(this, args);
        };
        for (const name of ['save', 'restore', 'resetTransform', 'fillRect', 'clearRect', 'getImageData', 'drawImage', 'scale']) kind[name] = refuse(kind[name]);
      } });
      const page = await session.openTool('vector-suite');
      await page.evaluate(() => {
        const set = (selector, value, type = 'input') => { const node = document.querySelector(selector); node.value = value; node.dispatchEvent(new Event(type, { bubbles: true })); };
        set('[data-board-w]', 8000); set('[data-board-h]', 8000);
        document.querySelector('[data-apply-board]').click();
        set('[data-png-scale]', 4, 'change');
        document.querySelector('[data-export-png]').click();
      });
      await page.waitForFunction(() => /cannot create a PNG of 32000×32000 pixels/.test([...document.querySelectorAll('#tool-widget [role=status]')].map((node) => node.textContent).join()));
      assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
    },
  },
  {
    tool: 'image-editor',
    name: 'A crop to the frame of a layer keeps the look of a blur that was made for a selection (rest-30 003)',
    async run({ open }) {
      for (const [about, area] of [['the whole layer', [100, 75, 200, 150]], ['a part of the layer', [120, 90, 100, 100]]]) {
        const it = await withLayer(open, '200x150');
        await it.tool('sel-rect');
        await frameFields(it, 'select', area);
        await it.set('[data-adj="blur"]', 10);
        const before = await it.out();
        await it.tool('crop');
        await frameFields(it, 'crop', [100, 75, 200, 150]);
        await it.click('[data-apply-crop]');
        assert.deepEqual(await it.size(), [200, 150]);
        samePicture(await it.out(), before, `blur of ${about}, after the crop`, ([x, y]) => [x + 100, y + 75]);
        await it.menu('undo');
        samePicture(await it.out(), before, `blur of ${about}, after Undo`);
        await it.menu('redo');
        samePicture(await it.out(), before, `blur of ${about}, after Redo`, ([x, y]) => [x + 100, y + 75]);
        it.clean();
        await it.session.close();
      }
    },
  },
  {
    tool: 'image-editor',
    name: 'Blur looks the same with everything selected on a layer that reaches from border to border, also after a reload',
    async run({ open }) {
      const it = await withLayer(open, '400x200'), blur = (value) => it.set('[data-adj="blur"]', value);
      await blur(10);
      const before = await it.out();
      near(before.at(0, 150), [255, 122, 122, 255], 3, 'the soft border without a selection');
      await blur(0);
      await it.menu('sel-all');
      await blur(4);
      await blur(10);
      samePicture(await it.out(), before, 'with everything selected');
      const { page } = it;
      await page.waitForFunction(() => /filterMask/.test(Object.entries(localStorage).filter(([key]) => key.includes('autosave-image')).join()), null, { timeout: 30000 });
      await page.reload();
      await it.says(/^Restored your autosaved image/);
      samePicture(await it.out(), before, 'after a reload');
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'Original and Clear adjustments give a layer back the frame that it had before a blur of a selection',
    async run({ open }) {
      const it = await withLayer(open, '60x60'), blur = (value) => it.set('[data-adj="blur"]', value), start = [170, 120, 60, 60];
      const plainPicture = await it.out();
      const ways = { 'the slider at 0': () => blur(0), Original: () => it.click('[data-effect="Original"]'), 'Clear adjustments': () => it.menu('clear-adjust') };
      for (const [about, back] of Object.entries(ways)) for (const between of about === 'the slider at 0' ? ['', 'undo'] : ['', 'undo', 'moved']) {
        assert.deepEqual(await it.frame(), start);
        await it.menu('sel-all');
        await blur(10);
        assert.deepEqual(await it.frame(), [109, 59, 182, 182], 'the room for the soft border');
        // The way back is known after Undo and Redo too, and for a layer that was moved in the meantime.
        if (between === 'undo') { await it.menu('undo'); await it.menu('redo'); }
        const by = between === 'moved' ? 10 : 0;
        if (by) { await it.menu('sel-none'); await it.set('[data-prop-x]', 119); }
        await back();
        assert.deepEqual([await it.frame(), Number(await it.value('[data-prop-x]'))], [[170 + by, 120, 60, 60], 170 + by], `${about} ${between}`);
        if (by) await it.set('[data-prop-x]', 170);
        samePicture(await it.out(), plainPicture, `${about} ${between}`, undefined, 0);
      }
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'A crop that changes nothing keeps the source of Clone, and Reset to opened image says when it is forgotten',
    async run({ open }) {
      const it = await editor(open), pressed = () => it.page.getAttribute('[data-clone-pick]', 'aria-pressed');
      const wholeCrop = async () => {
        await it.tool('crop');
        await frameFields(it, 'crop', [0, 0, 300, 300]);
        await frameFields(it, 'crop', [0, 0, 400, 300]);
        await it.click('[data-apply-crop]');
        assert.equal(await it.status(), 'Document cropped to 400×300.');
      };
      await wholeCrop();
      assert.deepEqual(await steps(it), []);
      // Four turns and Reset lead back to the start without a step of their own at the end.
      for (let i = 0; i < 4; i++) await it.menu('rotate-right');
      await it.menu('reset');
      assert.equal(await it.status(), 'Nothing has changed since the image was opened.');
      await it.tool('clone');
      await it.tap([100, 100]);
      await wholeCrop();
      await it.tool('clone');
      assert.equal(await pressed(), 'false', 'the source after the crop');
      await it.drag([300, 250], [340, 250]);
      assert.deepEqual((await steps(it)).slice(4), ['Clone stamp']);
      await it.menu('undo');
      assert.deepEqual([await it.status(), await pressed()], ['Undo: Clone stamp', 'false']);
      // A crop that changes the size still asks again.
      await it.menu('rotate-right');
      assert.deepEqual([await it.status(), await pressed()], ['Picture rotated. It is 300×400px now. Click where to copy from.', 'true']);
      await it.tap([100, 100]);
      await it.menu('reset');
      assert.deepEqual([await it.status(), await pressed(), await it.size()], ['Reset to the opened image. Undo brings your work back. Click where to copy from.', 'true', [400, 300]]);
      it.clean();
      await it.session.close();
      // A turned picture that looks the same makes no step either.
      const even = await editor(open, plain('even.png', '200x200', 'red'));
      await even.menu('add-blank');
      await even.set('[data-brush-color]', '#0000ff');
      await even.drag([20, 100], [180, 100]);
      await even.menu('undo');
      await even.tool('clone');
      await even.tap([50, 50]);
      await even.menu('rotate-right');
      assert.equal(await even.page.getAttribute('[data-clone-pick]', 'aria-pressed'), 'false');
      even.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'Dropped files are opened after all when the picture that was chosen after them cannot be opened',
    async run({ open }) {
      const init = () => {
        const { arrayBuffer } = Blob.prototype, held = new Promise((resolve) => { window.letGo = resolve; }), slow = (file) => file.name === 'slow.png' ? held : null;
        Blob.prototype.arrayBuffer = async function () { await slow(this); return arrayBuffer.call(this); };
        const { createImageBitmap: make } = window;
        window.createImageBitmap = async (source, ...more) => { await slow(source); return make(source, ...more); };
      };
      const broken = (name) => ({ name, mimeType: 'image/png', buffer: Buffer.from('no picture') });
      const damaged = 'This PNG file could not be read\\. It may be damaged\\.', files = [plain('slow.png', '90x55', 'red'), plain('second.png', '20x20', 'blue')];
      for (const [dropped, end, layers] of [
        [files, `^Added second\\.png as a layer\\. chosen\\.png: ${damaged}$`, ['second', 'slow']],
        [files.slice(0, 1), `^Loaded 90×55px\\..* chosen\\.png: ${damaged}$`, ['slow']],
      ]) {
        const it = await editor(open, null, { init });
        await drop(it, ...dropped);
        await it.says(/^Opening slow/);
        await it.page.locator('[data-open]').setInputFiles(broken('chosen.png'));
        await it.says(new RegExp(damaged));
        await it.page.evaluate(() => window.letGo());
        await it.says(new RegExp(end));
        assert.deepEqual([await it.layers(), await it.size()], [layers, [90, 55]]);
        it.clean();
        await it.session.close();
      }
    },
  },
  {
    tool: 'image-editor',
    name: 'The tabs of the New dialog say which one is chosen, and show it',
    async run({ open }) {
      const it = await editor(open), { page } = it;
      await it.menu('create');
      const tabs = page.getByRole('dialog', { name: 'Create new image' }).getByRole('tab');
      const lines = () => tabs.evaluateAll((list) => list.map((tab) => getComputedStyle(tab).borderBottomColor !== 'rgba(0, 0, 0, 0)' && Number(getComputedStyle(tab).fontWeight) >= 700));
      for (const name of ['Recommended', 'Web', 'Print']) {
        if (name !== 'Recommended') await tabs.filter({ hasText: name }).click();
        assert.deepEqual(await page.getByRole('tab', { selected: true }).allTextContents(), [name]);
        assert.deepEqual(await lines(), (await tabs.allTextContents()).map((text) => text === name), 'the line below the tab');
        assert.equal(await tabs.and(page.locator('[aria-pressed]')).count(), 0, 'a tab cannot be pressed');
      }
      it.clean();
    },
  },
];
