// GIF Editor: what is read from a GIF and written to one, playback, resizing, added pictures and autosave.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { gifFile } from '../gif-samples.mjs';

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const magick = (args, input) => execFileSync('magick', args, { input, maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'] });
const upload = (name, buffer, mimeType = 'image/gif') => ({ name, mimeType, buffer: Buffer.from(buffer) });
const picture = (name, ...args) => upload(name, magick([...args, 'png:-']), 'image/png');
const full = (color, rest) => ({ fill: () => color, ...rest });
const plain = (width, height, options, ...colors) => gifFile({ width, height, loop: 0, ...options, frames: colors.map((color) => full(color)) });

const statusOf = (page) => page.evaluate(() => document.querySelector('#tool-widget [role=status]').textContent);
const says = (page, pattern, timeout = 30000) =>
  page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#tool-widget [role=status]')?.textContent || ''), pattern.source, { timeout })
    .catch(async () => assert.fail(`The status line says "${await statusOf(page)}" instead of ${pattern}`));
const press = (page, selector) => page.locator(`#tool-widget ${selector}`).first().evaluate((node) => node.click());
const type = async (page, selector, value) => {
  const field = page.locator(`#tool-widget ${selector}`);
  await field.fill(value);
  await field.evaluate((node) => node.blur());
};
const start = async (session, bytes) => {
  const page = await session.openTool('gif-editor');
  if (bytes) { await page.locator('[data-gif-file]').setInputFiles(upload('test.gif', bytes)); await says(page, /^\d+ frame/); }
  return page;
};
const delays = (page) => page.locator('.frame-card [data-delay]').evaluateAll((nodes) => nodes.map((node) => node.value).join());
const loopFields = (page) => page.evaluate(() => [document.querySelector('[data-loop]').checked, document.querySelector('[data-loop-count]').value]);
const playLabel = (page) => page.locator('[data-playpause]').textContent();
// The exported file with ImageMagick's view of it: delay and disposal of every frame, colors of some points, loop count.
const exported = async (page, points = []) => {
  await press(page, '[data-export]');
  await says(page, /^Exported|failed/);
  const bytes = Buffer.from(await page.evaluate(async () => [...new Uint8Array(await (await fetch(document.querySelector('[data-export-link] a').href)).arrayBuffer())]));
  const list = (text) => text.toString().trim().split('\n');
  const at = bytes.indexOf('NETSCAPE2.0');
  return {
    bytes, loop: at < 0 ? 'once' : bytes.readUInt16LE(at + 13),
    frames: list(magick(['identify', '-format', '%T %D %wx%h\n', 'gif:-'], bytes)),
    colors: points.length ? list(magick(['gif:-', '-coalesce', '-alpha', 'on', '-depth', '8', '-format', points.map((point) => `%[hex:p{${point}}]`).join(' ') + '\n', 'info:'], bytes)) : [],
  };
};
// What the preview shows over a time, as red,green,blue.
const played = (page, milliseconds) =>
  page.evaluate(async (time) => {
    const seen = new Set(), context = document.querySelector('[data-preview]').getContext('2d');
    for (const end = performance.now() + time; performance.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) seen.add([...context.getImageData(1, 1, 1, 1).data.slice(0, 3)].join());
    return [...seen];
  }, milliseconds);

const [NONE, RED, GREEN, BLUE, YELLOW, NAVY] = ['00000000', 'FF0000FF', '00FF00FF', '0000FFFF', 'FFFF00FF', '112233FF'];
const patch = (left, top, color, rest) => ({ left, top, width: 30, height: 20, fill: () => color, ...rest });

export const checks = [
  {
    tool: 'gif-editor',
    name: 'LK-139 delays, loop, repetitions, speed and size are saved without another action',
    timeout: 90000,
    async run({ open }) {
      const session = await open(), page = await start(session, plain(60, 40, {}, 0, 1, 2));
      await wait(3500); // Opening the file has been saved by now.
      const change = async (act) => { await act(); await wait(2500); };
      await change(() => type(page, '[data-delay="0"]', '777'));
      await change(() => press(page, '[data-loop]'));
      await change(() => type(page, '[data-loop-count]', '4'));
      await change(() => page.locator('[data-fps]').selectOption('25'));
      await change(() => type(page, '[data-width]', '80'));
      await page.reload();
      await says(page, /^Restored/);
      assert.equal(await delays(page), '777,100,100');
      assert.deepEqual(await loopFields(page), [false, '4']);
      assert.deepEqual(await page.evaluate(() => ['fps', 'all-delay', 'width'].map((name) => document.querySelector(`[data-${name}]`).value)), ['25', '40', '80']);
    },
  },
  {
    tool: 'gif-editor',
    name: 'LK-140 a transparent GIF stays transparent, and no frame shows through the next one',
    timeout: 90000,
    async run({ open }) {
      const fill = (from, to, color) => (x) => (x >= from && x < to ? color : 5);
      const session = await open(), page = await start(session, gifFile({ width: 100, height: 70, loop: 0, frames: [[0, 20, 1], [40, 60, 2], [80, 100, 0]].map(([from, to, color]) => ({ fill: fill(from, to, color), clear: 5, dispose: 2, delay: 20 })) }));
      const { frames, colors } = await exported(page, ['5,5', '30,5', '50,5', '90,5']);
      assert.deepEqual(frames, Array(3).fill('20 Background 100x70'));
      assert.deepEqual(colors, [[GREEN, NONE, NONE, NONE], [NONE, NONE, BLUE, NONE], [NONE, NONE, NONE, RED]].map((row) => row.join(' ')));
      await type(page, '[data-width]', '50');
      await press(page, '[data-apply-width]');
      const half = await exported(page, ['2,2', '15,2', '25,2']);
      assert.deepEqual([half.frames[0], half.colors[0]], ['20 Background 50x35', [GREEN, NONE, NONE].join(' ')]);
    },
  },
  {
    tool: 'gif-editor',
    name: 'LK-140 areas that a GIF leaves free or clears do not get a solid background color',
    timeout: 90000,
    async run({ open }) {
      const session = await open(), points = ['0,0', '12,12', '52,42'];
      let page = await start(session, gifFile({ width: 100, height: 70, loop: 0, background: 3, frames: [full(4, { dispose: 1 }), patch(10, 10, 1, { dispose: 2 }), patch(50, 40, 2)] }));
      assert.deepEqual((await exported(page, points)).colors, [[NAVY, NAVY, NAVY], [NAVY, GREEN, NAVY], [NAVY, NONE, BLUE]].map((row) => row.join(' ')));
      page = await start(session, gifFile({ width: 100, height: 70, loop: 0, frames: [patch(10, 10, 1), patch(50, 40, 2)] }));
      assert.deepEqual((await exported(page, points)).colors, [[NONE, GREEN, NONE], [NONE, GREEN, BLUE]].map((row) => row.join(' ')));
    },
  },
  {
    tool: 'gif-editor',
    name: 'LK-140 an unchanged GIF with 255 colors and a transparent background is written with the same pixels',
    timeout: 90000,
    async run({ open }) {
      const colors = Array.from({ length: 256 }, (_, i) => [i, (i * 3) % 256, 255 - (i >> 1)]);
      const source = gifFile({ width: 64, height: 48, loop: 0, frames: [0, 40].map((turn) => ({ fill: (x, y) => (x * 5 + y * 3 + turn) % 256, clear: 7, dispose: 2, colors })) });
      const session = await open(), page = await start(session, source), rgba = (bytes) => magick(['gif:-', '-coalesce', '-alpha', 'on', '-background', 'none', '-alpha', 'background', '-depth', '8', 'rgba:-'], bytes);
      const before = rgba(Buffer.from(source)), after = rgba((await exported(page)).bytes);
      assert.equal(before.length, 64 * 48 * 4 * 2);
      assert.ok(before.equals(after), 'The pixels differ.');
    },
  },
  {
    tool: 'gif-editor',
    name: 'LK-846 frames without a delay play for 100 ms as in browsers, also in a project saved by version 1.1.0',
    timeout: 90000,
    async run({ open }) {
      const session = await open();
      let page = await start(session, gifFile({ width: 60, height: 40, loop: 0, frames: [0, 1, 2, 25].map((delay, i) => full(i, { delay })) }));
      assert.equal(await delays(page), '100,100,20,250');
      assert.match(await statusOf(page), /0\.5s/);
      assert.deepEqual((await exported(page)).frames.map((frame) => frame.split(' ')[0]), ['10', '10', '2', '25']);
      await type(page, '[data-delay="3"]', '5');
      assert.equal(await delays(page), '100,100,20,20');
      assert.match(await statusOf(page), /20 ms is the shortest/);
      await type(page, '[data-delay="3"]', '900000');
      assert.equal((await exported(page)).frames[3].split(' ')[0], '65535');
      await wait(3000);
      page = await start(session); // Leaves the Studio, so that the stored text can be changed.
      await session.openTool('word-counter');
      await wait(1000);
      await page.evaluate(() => { const key = 'localkit:autosave-gif', state = JSON.parse(localStorage.getItem(key)); localStorage.setItem(key, JSON.stringify({ ...state, delays: [10, 10, 20, 30] })); });
      page = await session.openTool('gif-editor');
      await says(page, /^Restored/);
      assert.equal(await delays(page), '100,100,20,30');
    },
  },
  {
    tool: 'gif-editor',
    name: 'LK-847 the button says Play while nothing plays, and a menu closes on a click elsewhere and with Escape',
    timeout: 90000,
    async run({ open }) {
      const session = await open();
      let page = await start(session);
      assert.equal(await playLabel(page), 'Play');
      const menu = page.locator('.menu-list').first();
      for (const leave of [() => page.locator('.gif-stage').click(), () => page.locator('.gif-frames-title').click(), () => page.keyboard.press('Escape')]) {
        await page.locator('[data-menu="File"]').click();
        assert.equal(await menu.isVisible(), true);
        await leave();
        assert.equal(await menu.isVisible(), false);
      }
      page = await start(session, plain(60, 40, {}, 0, 1, 2));
      assert.equal(await playLabel(page), 'Pause');
      await wait(3500);
      await page.reload();
      await says(page, /^Restored/);
      assert.equal(await playLabel(page), 'Play');
      assert.equal((await played(page, 600)).length, 1);
      await press(page, '[data-playpause]');
      assert.equal(await playLabel(page), 'Pause');
      assert.equal((await played(page, 1500)).length, 3);
    },
  },
  {
    tool: 'gif-editor',
    name: 'LK-848 the switch of the Loop panel has its full height beside the words',
    timeout: 90000,
    async run({ open }) {
      for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
        const page = await start(await open({ viewport }));
        const { track, label, words } = await page.evaluate(() => {
          const node = document.querySelector('[data-loop]').closest('label'), box = (item) => item.getBoundingClientRect().toJSON(), range = document.createRange();
          range.selectNodeContents(node.lastChild);
          return { track: box(node.querySelector('span')), label: box(node), words: box(range) };
        });
        assert.ok(track.height >= 18 && track.width >= 30 && track.right <= words.left + 1 && words.height < 30, JSON.stringify({ track, label, words }));
      }
    },
  },
  {
    tool: 'gif-editor',
    name: 'LK-849 playback goes on when a frame is deleted while the second to last one shows, and starts again after its end',
    timeout: 90000,
    async run({ open }) {
      const session = await open();
      let page = await start(session, gifFile({ width: 60, height: 40, loop: 0, frames: [full(0), full(1, { delay: 150 }), full(2)] }));
      await page.evaluate(async () => {
        const context = document.querySelector('[data-preview]').getContext('2d');
        while (context.getImageData(1, 1, 1, 1).data[1] !== 255) await new Promise((resolve) => setTimeout(resolve, 5));
        document.querySelector('.frame-card [data-delete]').click();
      });
      await wait(1700);
      assert.equal((await played(page, 3500)).length, 2);
      assert.equal(await playLabel(page), 'Pause');
      page = await start(session, plain(60, 40, {}, 0, 1, 2));
      if (await page.locator('[data-loop]').isChecked()) await press(page, '[data-loop]');
      await page.waitForFunction(() => document.querySelector('[data-playpause]').textContent === 'Play');
      await press(page, '[data-playpause]');
      assert.equal(await playLabel(page), 'Pause');
      await page.waitForFunction(() => document.querySelector('[data-playpause]').textContent === 'Play');
      assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
    },
  },
  {
    tool: 'gif-editor',
    name: 'LK-850 readable pictures are added and shown, and the others are named',
    timeout: 90000,
    async run({ open }) {
      const session = await open(), page = await start(session, plain(60, 40, {}, 0, 1, 2));
      const broken = (name) => upload(name, 'no picture', 'image/png');
      const add = (...files) => page.locator('[data-add-frames]').setInputFiles(files);
      const cards = page.locator('.frame-card');
      await add(picture('still.png', '-size', '60x40', 'xc:yellow'), broken('broken.png'), picture('late.png', '-size', '60x40', 'xc:cyan'));
      await says(page, /^5 frames.*Could not add broken\.png\. .*(damaged|cannot)/);
      assert.equal(await cards.count(), 5);
      assert.deepEqual((await exported(page, ['5,5'])).colors, [RED, GREEN, BLUE, YELLOW, '00FFFFFF']);
      await add(broken('a.png'), broken('b.png'));
      await says(page, /^5 frames.*Could not add a\.png, b\.png\./);
      await add(...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => broken(name + '.png')));
      await says(page, /^5 frames.*, e\.png and 2 more\./);
      assert.equal(await cards.count(), 5);
    },
  },
  {
    tool: 'gif-editor',
    name: 'LK-598 a fine pattern in a large picture becomes an even grey when it is added or resized',
    timeout: 90000,
    async run({ open }) {
      // One dark pixel in five: 80 % grey from a distance.
      const fine = picture('fine.png', '-size', '5x5', 'xc:white', '-fill', 'black', '-draw', 'point 0,0 point 3,1 point 1,2 point 4,3 point 2,4', '-write', 'mpr:tile', '+delete', '-size', '1500x1100', 'tile:mpr:tile');
      const greys = (bytes) => magick(['gif:-', '-delete', '0--2', '-gravity', 'center', '-crop', '100x70+0+0', '-colorspace', 'Gray', '-format', '%[fx:round(minima*255)] %[fx:round(maxima*255)]', 'info:'], bytes).toString().split(' ').map(Number);
      const session = await open();
      const even = async (page) => { const [darkest, lightest] = greys((await exported(page)).bytes); assert.ok(darkest > 190 && lightest < 218, `${darkest} to ${lightest}`); };
      let page = await start(session, plain(160, 120, {}, 0));
      await page.locator('[data-add-frames]').setInputFiles(fine);
      await says(page, /^2 frames/);
      await even(page);
      page = await start(await open());
      await page.locator('[data-add-frames]').setInputFiles(fine);
      await says(page, /^1 frame/);
      await type(page, '[data-width]', '160');
      await press(page, '[data-apply-width]');
      await even(page);
    },
  },
  {
    tool: 'gif-editor',
    name: 'LK-851 one given side keeps the proportions, and the empty box says so',
    timeout: 90000,
    async run({ open }) {
      const session = await open();
      for (const [width, height, size] of [['', '60', '80x60'], ['80', '', '80x60'], ['50', '90', '50x90']]) {
        const page = await start(session, plain(160, 120, {}, 0, 1));
        assert.deepEqual(await page.evaluate(() => ['width', 'height'].map((name) => document.querySelector(`[data-${name}]`).placeholder)), ['Auto', 'Auto']);
        await type(page, '[data-width]', width);
        await type(page, '[data-height]', height);
        await press(page, '[data-apply-width]');
        assert.deepEqual((await exported(page)).frames.map((frame) => frame.split(' ')[2]), [size, size]);
      }
    },
  },
  {
    tool: 'gif-editor',
    name: 'LK-852 a size that cannot be used is explained and changes nothing',
    timeout: 90000,
    async run({ open }) {
      const session = await open(), page = await start(session, plain(160, 120, {}, 0, 1));
      for (const [width, height, message] of [['20000', '', /16,384/], ['', '20000', /16,384/], ['10', '', /at least 16 pixels/], ['100', '5', /at least 16 pixels/], ['', '', /^Enter a width or a height/]]) {
        await type(page, '[data-width]', width);
        await type(page, '[data-height]', height);
        await press(page, '[data-apply-width]');
        await says(page, message, 3000);
      }
      assert.deepEqual((await exported(page)).frames.map((frame) => frame.split(' ')[2]), ['160x120', '160x120']);
      const empty = await start(await open());
      await press(empty, '[data-apply-width]');
      assert.equal(await statusOf(empty), 'Add frames first.');
      assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
    },
  },
  {
    tool: 'gif-editor',
    name: 'LK-852 a size that needs too much memory for all frames is refused',
    timeout: 90000,
    async run({ open }) {
      const session = await open(), page = await start(session, plain(60, 40, {}, ...Array(30).fill(1)));
      await type(page, '[data-width]', '6000');
      // Without a limit this would fill the memory, so the drawing is left out.
      await page.evaluate(() => { CanvasRenderingContext2D.prototype.drawImage = () => {}; });
      await press(page, '[data-apply-width]');
      await says(page, /^6000 × 4000 pixels are too much for 30 frames/, 5000);
    },
  },
  {
    tool: 'gif-editor',
    name: 'LK-853 the loop count of a GIF is shown and kept: once, several times, forever',
    timeout: 90000,
    async run({ open }) {
      const session = await open();
      for (const [loop, fields, written] of [[undefined, [false, '0'], 'once'], [3, [true, '3'], 3], [0, [true, '0'], 0]]) {
        const page = await start(session, plain(60, 40, { loop }, 0, 1, 2));
        assert.deepEqual(await loopFields(page), fields);
        assert.equal((await exported(page)).loop, written);
      }
      const page = await start(session, plain(60, 40, { loop: 3 }, 0));
      await press(page, '[data-loop]');
      assert.equal((await exported(page)).loop, 'once');
    },
  },
  {
    tool: 'gif-editor',
    name: 'GIFs with 300 frames, with one frame and with a missing end, and a file that is no GIF',
    timeout: 90000,
    async run({ open }) {
      const times = Array.from({ length: 300 }, (_, i) => 3 + (i % 5));
      let page = await start(await open(), gifFile({ width: 40, height: 30, loop: 0, frames: times.map((delay, i) => full(i % 5, { delay })) }));
      assert.match(await statusOf(page), /^300 frames · 40×30 · 15\.0s/);
      assert.deepEqual((await exported(page)).frames, times.map((delay) => `${delay} Undefined 40x30`));
      page = await start(await open(), plain(40, 30, {}, 2));
      assert.match(await statusOf(page), /^1 frame · 40×30/);
      assert.deepEqual((await exported(page, ['5,5'])).colors, [BLUE]);
      const file = plain(40, 30, {}, 0, 1, 2);
      page = await start(await open(), file.subarray(0, -200));
      assert.match(await statusOf(page), /^2 frames.*ends too early/);
      await page.locator('[data-gif-file]').setInputFiles(upload('text.gif', 'just text'));
      await says(page, /^Could not extract frames/);
      assert.equal(await page.locator('.frame-card').count(), 2);
    },
  },
  {
    tool: 'gif-editor',
    name: 'the focus stays on the buttons of a frame that is moved, doubled or deleted',
    timeout: 90000,
    async run({ open }) {
      const session = await open(), page = await start(session, plain(60, 40, {}, 0, 1, 2));
      const focused = () => page.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.textContent);
      const use = async (label) => { await page.locator(`[aria-label="${label}"]`).focus(); await page.keyboard.press('Enter'); return focused(); };
      assert.equal(await use('Move frame 1 later'), 'Move frame 2 later');
      assert.equal(await use('Duplicate frame 2'), 'Duplicate frame 2');
      assert.equal(await use('Delete frame 4'), 'Delete frame 3');
      for (let i = 0; i < 3; i++) await use('Delete frame 1');
      assert.equal(await focused(), 'Open GIF');
    },
  },
  {
    tool: 'gif-editor',
    name: 'a picture passed on while the saved GIF comes back slowly is kept',
    timeout: 90000,
    async run({ open }) {
      const init = `globalThis.FileSystemDirectoryHandle && (() => { const read = FileSystemDirectoryHandle.prototype.getFileHandle; FileSystemDirectoryHandle.prototype.getFileHandle = async function (name, options) {
        if (sessionStorage.slow && name.includes('autosave') && !options?.create) await new Promise(resolve => setTimeout(resolve, 2000)); return read.call(this, name, options); }; })()`;
      const session = await open({ init }), page = await start(session, plain(60, 40, {}, 0, 1));
      await wait(3500);
      await page.evaluate(() => sessionStorage.setItem('slow', '1'));
      await page.goto('about:blank');
      await page.goto(session.origin + '/#/tool/image-convert?chain=gif-editor');
      await page.locator('#tool-form input[type=file]').first().setInputFiles(picture('new.png', '-size', '60x40', 'xc:yellow'));
      await page.locator('#tool-form #run').click();
      await page.waitForFunction(() => document.querySelectorAll('.frame-card').length === 3, null, { timeout: 25000 });
      await wait(1000);
      assert.deepEqual((await exported(page, ['5,5'])).colors, [RED, GREEN, YELLOW]);
    },
  },
];
