// Image Editor: moving and scaling layers, undo and redo, selections, the layer list, and pictures that are pasted or
// dropped. The test picture is white, 400 × 300, with a red square at 50,50 and a blue one at 200,100, both 100 × 100.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { layer, makePsd } from '../psd-samples.mjs';

const [red, blue, white, none] = [[255, 0, 0, 255], [0, 0, 255, 255], [255, 255, 255, 255], [0, 0, 0, 0]];
const png = (name, ...drawing) => ({ name, mimeType: 'image/png', buffer: execFileSync('magick', [...drawing, 'png:-'], { timeout: 30000, maxBuffer: 1 << 26 }) });
const blocks = () => png('blocks.png', '-size', '400x300', 'xc:white', '-fill', '#ff0000', '-draw', 'rectangle 50,50 149,149', '-fill', '#0000ff', '-draw', 'rectangle 200,100 299,199');
const plain = (name, size, color) => png(name, '-size', size, 'xc:' + color);
const near = (actual, expected, room = 2, about = '') =>
  assert.ok(actual.length === expected.length && actual.every((value, i) => Math.abs(value - expected[i]) <= room), `${about} ${actual} instead of ${expected}`);

async function editor(open, file = blocks(), options = {}) {
  const session = await open({ viewport: { width: 1500, height: 1100 }, ...options });
  const page = await session.openTool('image-editor');
  await page.waitForSelector('[data-open]', { state: 'attached' });
  const status = () => page.evaluate(() => document.querySelector('.pixlr-editor > [role=status]')?.textContent);
  const it = {
    session, page, status,
    menu: (action) => page.evaluate((name) => document.querySelector(`[data-menu-action="${name}"]`).click(), action),
    click: (selector) => page.evaluate((name) => document.querySelector(name).click(), selector),
    tool: (name) => page.evaluate((id) => document.querySelector(`[data-tool="${id}"]`).click(), name),
    // The names of the steps, and the place of the current one
    history: () => page.evaluate(() => { const steps = [...document.querySelectorAll('[data-hist]')]; return { steps: steps.map((step) => step.textContent.trim()), at: steps.findIndex((step) => step.classList.contains('is-current')) }; }),
    layers: () => page.evaluate(() => [...document.querySelectorAll('[data-layer-name]')].map((input) => input.value)),
    size: () => page.evaluate(() => { const { width, height } = document.querySelector('[data-stage]'); return [width, height]; }),
    // The frame of the active layer, as the Navigate panel shows it
    frame: () => page.evaluate(() => ['x', 'y', 'w', 'h'].map((side) => Number(document.querySelector(`[data-nav-${side}]`).textContent))),
    value: (selector) => page.evaluate((name) => document.querySelector(name).value, selector),
    set: (selector, value, events = ['input', 'change']) =>
      page.evaluate(([name, text, types]) => {
        const input = document.querySelector(name);
        input.value = text;
        for (const type of types) input.dispatchEvent(new Event(type, { bubbles: true }));
      }, [selector, String(value), events]),
    zoom: (percent) => it.set('[data-zoom-slider]', percent, ['input']),
    // A place in the picture as a place in the window. The canvas had a border of one pixel in 1.1.0.
    places: (points) => page.evaluate((points) => {
      const stage = document.querySelector('[data-stage]'), box = stage.getBoundingClientRect(), edge = parseFloat(getComputedStyle(stage).borderLeftWidth) || 0;
      return points.map(([x, y]) => [box.left + edge + x * (box.width - 2 * edge) / stage.width, box.top + edge + y * (box.height - 2 * edge) / stage.height]);
    }, points),
    at: async (point) => (await it.places([point]))[0],
    async drag(...points) {
      const [first, ...others] = await it.places(points);
      await page.mouse.move(...first);
      await page.mouse.down();
      for (const place of others) await page.mouse.move(...place, { steps: 6 });
      await page.mouse.up();
    },
    async tap(point) { await page.mouse.click(...await it.at(point)); },
    // The colors on the canvas, with the frames and tints that are not part of the picture
    shown: (...points) => page.evaluate((points) => { const ctx = document.querySelector('[data-stage]').getContext('2d'); return points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]); }, points),
    // The exported picture
    async out() {
      const { width, height, data } = await page.evaluate(async () => {
        const holder = document.querySelector('[data-export-link]');
        holder.replaceChildren();
        document.querySelector('[data-format]').value = 'image/png';
        document.querySelector('[data-export]').click();
        for (let i = 0; i < 200 && !holder.querySelector('a'); i++) await new Promise((resolve) => setTimeout(resolve, 20));
        const bitmap = await createImageBitmap(await (await fetch(holder.querySelector('a').href)).blob());
        const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        const bytes = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        return { width: bitmap.width, height: bitmap.height, data: btoa(binary) };
      });
      const bytes = Buffer.from(data, 'base64');
      const at = (x, y) => [...bytes.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
      // The frame around all pixels that fit
      const box = (fits = (pixel) => pixel[3] > 0) => {
        let [left, top, right, bottom] = [width, height, -1, -1];
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (fits(at(x, y))) [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
        return right < 0 ? null : [left, top, right - left + 1, bottom - top + 1];
      };
      return { width, height, bytes, at, box };
    },
    async open(file) {
      await page.locator('[data-open]').setInputFiles(file);
      await page.waitForFunction(() => /^Loaded/.test(document.querySelector('.pixlr-editor > [role=status]')?.textContent));
    },
    says: (pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('.pixlr-editor > [role=status]')?.textContent || ''), pattern.source, { timeout: 8000 })
      .catch(async () => assert.fail(`The status line says "${await status()}" instead of ${pattern}`)),
    clean: () => assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []),
  };
  if (file) await it.open(file);
  return it;
}
// Pastes or drops files, the way the browser reports it.
const give = (page, type, selector, files) =>
  page.evaluate(([type, selector, files]) => {
    const transfer = new DataTransfer();
    for (const { name, mimeType, base64 } of files) transfer.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name, { type: mimeType }));
    const event = type === 'paste' ? new ClipboardEvent(type, { clipboardData: transfer, bubbles: true, cancelable: true }) : new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true });
    document.querySelector(selector).dispatchEvent(event);
  }, [type, selector, files.map(({ buffer, ...file }) => ({ ...file, base64: buffer.toString('base64') }))]);
// The same numbers for the same seed
const randomFrom = (seed) => () => {
  seed = seed + 0x6d2b79f5 | 0;
  let n = Math.imul(seed ^ seed >>> 15, 1 | seed);
  n = n + Math.imul(n ^ n >>> 7, 61 | n) ^ n;
  return ((n ^ n >>> 14) >>> 0) / 4294967296;
};
const route = (page) => page.evaluate(() => location.hash);
const isRed = ([r, g, b, a]) => r > 200 && g < 60 && b < 60 && a > 200;

export const checks = [
  {
    tool: 'image-editor',
    name: 'LK-003 a layer follows the pointer at every zoom, and what leaves the canvas comes back',
    async run({ open }) {
      const it = await editor(open);
      const before = await it.out();
      for (const zoom of [100, 33, 250]) {
        await it.zoom(zoom);
        await it.drag([60, 60], [110, 90]);
        near(await it.frame(), [50, 30, 400, 300], zoom < 100 ? 3 : 1, `zoom ${zoom}:`);
        const { steps } = await it.history();
        assert.deepEqual(steps, ['Open image', 'Move layer'], 'one drag is one step');
        await it.menu('undo');
        assert.deepEqual(await it.frame(), [0, 0, 400, 300]);
      }
      await it.zoom(100);
      await it.drag([60, 60], [110, 90]);
      const moved = await it.out();
      assert.deepEqual(moved.box(), [50, 30, 350, 270]);
      assert.deepEqual([moved.at(99, 100), moved.at(100, 80), moved.at(40, 100)], [white, red, none]);
      // Out of the canvas and back, in several drags and with the fields
      await it.drag([350, 250], [20, 20]);
      await it.drag([10, 10], [340, 240]);
      await it.set('[data-prop-x]', -390);
      await it.set('[data-prop-x]', 12);
      assert.deepEqual(await it.frame(), [12, 30, 400, 300]);
      await it.set('[data-prop-x]', 0);
      await it.set('[data-prop-y]', 0);
      assert.ok((await it.out()).bytes.equals(before.bytes), 'every pixel is back');
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-003 painting, filters, turning and scaling keep the part of a layer that lies outside',
    async run({ open }) {
      const it = await editor(open);
      await it.zoom(100);
      await it.set('[data-prop-x]', -120);
      await it.tool('brush');
      await it.drag([350, 250], [390, 250]);
      assert.deepEqual(await it.frame(), [-120, 0, 520, 300], 'the layer grows to cover the document');
      near((await it.out()).at(370, 250), [211, 245, 120, 255]);
      for (let i = 0; i < 2; i++) {
        await it.click('[data-effect="Invert"]');
        await it.click('[data-apply-adjust]');
      }
      await it.set('[data-prop-x]', 0);
      const back = await it.out();
      assert.ok(isRed(back.at(60, 60)) && isRed(back.at(149, 149)), 'the red square was outside');
      // A quarter turn swaps the sides. Four of them lead back.
      const start = await it.frame();
      await it.click('[data-layer-rot="90"]');
      assert.deepEqual((await it.frame()).slice(2), [300, 520]);
      for (let i = 0; i < 3; i++) await it.click('[data-layer-rot="90"]');
      assert.deepEqual(await it.frame(), start);
      assert.ok((await it.out()).bytes.equals(back.bytes), 'four quarter turns change nothing');
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-003 a layer that was turned over, turned or copied is painted on where the pointer is',
    async run({ open }) {
      const it = await editor(open);
      await it.zoom(100);
      for (const change of ['[data-layer-flip="h"]', '[data-layer-flip="v"]', '[data-layer-rot="90"]', '[data-sel-copy]']) {
        await it.menu('sel-all');
        await it.click(change);
        await it.menu('sel-none');
        await it.tool('brush');
        await it.drag([5, 20], [30, 20]);
        near((await it.out()).at(18, 20), [211, 245, 120, 255], 2, change);
        await it.menu('reset');
      }
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-004 a picture that is pasted or dropped becomes a layer of the open project',
    async run({ open }) {
      const it = await editor(open, blocks(), { context: { permissions: ['clipboard-read', 'clipboard-write'] } });
      const { page } = it, green = plain('green.png', '100x60', '#00ff00');
      const stays = async (names, about) => {
        await page.waitForFunction((count) => document.querySelectorAll('[data-layer-name]').length === count, names.length, { timeout: 8000 }).catch(() => {});
        await page.waitForTimeout(400);
        assert.equal(await route(page), '#/tool/image-editor', about);
        assert.deepEqual(await it.layers(), names, about);
      };
      // With the keyboard and the real clipboard
      await page.evaluate(async () => {
        const canvas = new OffscreenCanvas(100, 60), ctx = canvas.getContext('2d');
        ctx.fillStyle = '#00ff00';
        ctx.fillRect(0, 0, 100, 60);
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': await canvas.convertToBlob() })]);
      });
      await it.tap([380, 280]);
      await page.keyboard.press('Control+v');
      await stays(['image', 'blocks'], 'Ctrl+V');
      const pasted = await it.out();
      assert.deepEqual(pasted.box((pixel) => pixel[1] === 255 && !pixel[0]), [150, 120, 100, 60], 'in the middle, at its own size');
      assert.ok(isRed(pasted.at(60, 60)), 'the picture below is still there');
      await it.menu('undo');
      await stays(['blocks'], 'Undo');
      await give(page, 'drop', '[data-stage]', [green, plain('wide.png', '1600x300', '#ffff00')]);
      await stays(['wide', 'green', 'blocks'], 'dropped on the canvas');
      assert.deepEqual(await it.frame(), [0, 113, 400, 75], 'a larger picture is shown as a whole');
      assert.equal((await it.history()).steps.at(-1), 'Add image layers');
      await give(page, 'drop', '[data-layers-panel]', [green]);
      await stays(['green', 'wide', 'green', 'blocks'], 'dropped beside the canvas');
      // A PSD brings its layers.
      const psd = { name: 'two.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: makePsd({ width: 100, height: 80, layers: [layer('low', [0, 0, 100, 80], [9, 9, 9]), layer('high', [10, 10, 20, 20], [99, 9, 9])] }) };
      await give(page, 'paste', '[data-stage]', [psd]);
      await stays(['high', 'low', 'green', 'wide', 'green', 'blocks'], 'a pasted PSD');
      // A file that is no picture stays here as well.
      await give(page, 'drop', '[data-stage]', [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }]);
      await it.says(/cannot be opened|could not/);
      await stays(['high', 'low', 'green', 'wide', 'green', 'blocks'], 'a text file');
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-004 an empty editor opens what is pasted or dropped',
    async run({ open }) {
      // The button for a further picture takes the first one as well (LK-723).
      const empty = await editor(open, null);
      await empty.page.locator('[data-add-image-file]').setInputFiles(blocks());
      await empty.says(/^Loaded 400×300px/);
      await empty.session.close();
      for (const [type, selector] of [['paste', 'body'], ['drop', '[data-start-panel]']]) {
        const it = await editor(open, null);
        await give(it.page, type, selector, [blocks()]);
        await it.says(/^Loaded 400×300px/);
        await it.page.waitForTimeout(300);
        assert.equal(await route(it.page), '#/tool/image-editor');
        assert.deepEqual(await it.layers(), ['blocks']);
        await it.session.close();
      }
      const psd = await editor(open, null);
      await give(psd.page, 'paste', '[data-stage]', [{ name: 'one.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: makePsd({ width: 30, height: 20, layers: [layer('only', [0, 0, 30, 20], [9, 9, 9])] }) }]);
      await psd.says(/^Loaded PSD 30×20px with 1 layer/);
      assert.equal(await route(psd.page), '#/tool/image-editor');
      // A PSD that says it is larger than a canvas can be leaves the open picture alone.
      const huge = makePsd({ width: 30, height: 20, layers: [layer('only', [0, 0, 30, 20], [9, 9, 9])] });
      huge.writeUInt32BE(30000, 14);
      huge.writeUInt32BE(30000, 18);
      await psd.page.locator('[data-open]').setInputFiles({ name: 'huge.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: huge });
      await psd.says(/^This PSD is too large to edit in this browser/);
      assert.deepEqual([await psd.layers(), await psd.size()], [['only'], [30, 20]]);
      assert.deepEqual((await psd.out()).at(5, 5), [9, 9, 9, 255]);
    },
  },
  {
    tool: 'social-suite',
    name: 'LK-004 Social Studio keeps a picture that is dropped on it',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('social-suite');
      const stage = page.locator('#tool-widget canvas').first();
      await stage.waitFor();
      await stage.evaluate((node) => node.setAttribute('data-drop-here', ''));
      await give(page, 'drop', '[data-drop-here]', [blocks()]);
      await page.waitForFunction(() => /Subject loaded: blocks\.png/.test(document.querySelector('#tool-widget').textContent), null, { timeout: 8000 });
      await page.waitForTimeout(400);
      assert.equal(await route(page), '#/tool/social-suite');
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-026 Undo takes back one step, and Redo brings back every step, also in a new document',
    async run({ open }) {
      const it = await editor(open);
      await it.zoom(100);
      await it.tool('brush');
      await it.drag([20, 250], [60, 250]);
      await it.drag([20, 280], [60, 280]);
      const strokes = async () => { const out = await it.out(); return [[40, 250], [40, 280]].map(([x, y]) => out.at(x, y)[2] < 200); };
      assert.deepEqual(await strokes(), [true, true]);
      await it.menu('undo');
      assert.deepEqual(await strokes(), [true, false]);
      await it.menu('undo');
      assert.deepEqual(await strokes(), [false, false]);
      await it.menu('redo');
      await it.menu('redo');
      assert.deepEqual(await strokes(), [true, true]);
      assert.deepEqual(await it.history(), { steps: ['Open image', 'Brush stroke', 'Brush stroke'], at: 2 });
      // An entry of the list shows the document after that step.
      await it.click('[data-hist="1"]');
      assert.deepEqual(await strokes(), [true, false]);
      await it.menu('create');
      await it.set('[data-create-w]', 400);
      await it.set('[data-create-h]', 300);
      await it.click('[data-create-go]');
      await it.tool('brush');
      await it.drag([20, 250], [60, 250]);
      await it.menu('undo');
      await it.menu('undo');
      assert.deepEqual([await it.size(), await it.layers()], [[400, 300], ['Untitled design']], 'the new document is still there');
      assert.deepEqual(await strokes(), [false, false]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-030 moves, properties, text, visibility, effects, sliders, names and selections are one step each',
    async run({ open }) {
      const it = await editor(open);
      const { page } = it;
      await it.zoom(100);
      const slide = async (selector) => {
        const box = await page.locator(selector).boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2, { steps: 8 });
        await page.mouse.up();
      };
      const actions = {
        Brightness: () => it.set('[data-adj="brightness"]', 60),
        'Effect: Sepia': () => it.click('[data-effect="Sepia"]'),
        'Clear adjustments': () => it.menu('clear-adjust'),
        'Hide layer': () => it.click('[data-layer-vis]'),
        'Show layer': () => it.click('[data-layer-vis]'),
        'Add text layer': () => it.click('[data-add-text]'),
        'Move layer': () => it.drag([200, 150], [230, 170]),
        'Edit text': async () => { await page.locator('[data-prop-text]').fill(''); await page.locator('[data-prop-text]').pressSequentially('Hello', { delay: 5 }); await page.keyboard.press('Tab'); },
        'Text size': () => it.set('[data-prop-text-size]', 30),
        'Text color': () => it.set('[data-prop-text-color]', '#ff0000'),
        Opacity: () => slide('[data-prop-opacity]'),
        'Blend mode': () => it.set('[data-prop-blend]', 'multiply'),
        'Rename layer': () => it.set('[data-layer-name]', 'Title'),
        'Lock layer': () => it.click('[data-lock-btn]'),
        'Unlock layer': () => it.click('[data-lock-btn]'),
        'Select all': () => it.menu('sel-all'),
        Deselect: () => it.menu('sel-none'),
        'Send backward': () => it.menu('backward'),
        'Transform layer': async () => { await it.tool('transform'); const [x, y, w, h] = await it.frame(); await it.drag([x + w, y + h], [x + w + 20, y + h + 15]); },
      };
      // What there is to see, besides the history
      const look = async () => page.evaluate(() => {
        const stage = document.querySelector('[data-stage]'), { data } = stage.getContext('2d').getImageData(0, 0, stage.width, stage.height);
        let hash = 7;
        for (const value of data) hash = Math.imul(hash, 31) + value | 0;
        const values = [...document.querySelectorAll('[data-layer-props] input, [data-layer-props] select, [data-adj]')].map((input) => input.value);
        return JSON.stringify([hash, values, [...document.querySelectorAll('[data-row]')].map((row) => row.querySelector('input').value + row.textContent)]);
      });
      const looks = [await look()], labels = ['Open image'];
      for (const [name, act] of Object.entries(actions)) {
        await act();
        labels.push(name === 'Send backward' ? 'Reorder layers' : name);
        assert.deepEqual(await it.history(), { steps: labels, at: labels.length - 1 }, name);
        if (name === 'Send backward') await it.tool('move');
        looks.push(await look());
      }
      await it.tool('move');
      for (let i = labels.length - 1; i > 0; i--) {
        await it.menu('undo');
        assert.equal(await it.status(), 'Undo: ' + labels[i]);
        if (i > 1) assert.equal(JSON.parse(await look())[0], JSON.parse(looks[i - 1])[0], `the picture before ${labels[i]}`);
      }
      assert.equal(await look(), looks[0]);
      for (let i = 1; i < labels.length; i++) await it.menu('redo');
      assert.equal(await it.status(), 'Redo: Transform layer');
      it.clean();
    },
  },
  ...[1, 2, 3, 4].map((seed) => ({
    tool: 'image-editor',
    name: `LK-026 LK-030 thirty random actions can be undone and redone one by one, seed ${seed}`,
    async run({ open }) {
      const it = await editor(open);
      const { page } = it, next = randomFrom(seed), pick = (list) => list[Math.floor(next() * list.length)], whole = (from, to) => Math.round(from + next() * (to - from));
      await it.zoom(100);
      await it.set('[data-brush-size]', 14, ['input']);
      // The pointer events of a drag in one call. The other checks use the mouse.
      it.drag = (...points) => page.evaluate((points) => {
        const stage = document.querySelector('[data-stage]'), box = stage.getBoundingClientRect();
        const places = points.map(([x, y]) => [box.left + x * box.width / stage.width, box.top + y * box.height / stage.height]);
        const send = (type, [clientX, clientY]) => stage.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: type === 'pointerdown' ? 0 : -1, clientX, clientY }));
        send('pointerdown', places[0]);
        places.forEach((place, i) => { if (i) { send('pointermove', place.map((value, side) => (value + places[i - 1][side]) / 2)); send('pointermove', place); } });
        send('pointerup', places.at(-1));
      }, points);
      it.tap = (point) => it.drag(point);
      const color = () => '#' + [0, 0, 0].map(() => whole(0, 255).toString(16).padStart(2, '0')).join('');
      const place = () => { const [w, h] = JSON.parse(looks.at(-1)); return [whole(5, Math.min(w, 800) - 5), whole(5, Math.min(h, 600) - 5)]; };
      const dragWith = (tool, points = 2) => async () => { await it.tool(tool); await it.drag(...Array.from({ length: points }, place)); };
      const field = (selector, value) => async () => { if (await page.locator(selector).count() && await page.locator(selector).first().isEnabled()) await it.set(selector, value()); };
      const actions = {
        move: dragWith('move', 3), transform: async () => { await it.tool('transform'); const [x, y, w, h] = await it.frame(); await it.drag([x + w, y + h].map((value, i) => Math.min(value, i ? 600 : 800)), place()); },
        brush: dragWith('brush', 3), eraser: dragWith('eraser'), gradient: dragWith('gradient'), fill: async () => { await it.set('[data-fill-color]', color(), ['input']); await it.tool('bucket'); await it.tap(place()); },
        rect: dragWith('rect'), ellipse: dragWith('ellipse'), line: dragWith('line'), text: () => it.click('[data-add-text]'),
        select: dragWith('sel-rect'), round: dragWith('sel-ellipse'), lasso: dragWith('lasso', 4), wand: async () => { await it.tool('wand'); await it.tap(place()); },
        feather: () => it.menu('sel-feather'), invert: () => it.menu('sel-invert'), deselect: () => it.menu('sel-none'), fillSelection: () => it.click('[data-sel-fill]'), clear: () => it.click('[data-sel-delete]'), copy: () => it.click('[data-sel-copy]'),
        adjust: () => it.set(`[data-adj="${pick(['brightness', 'contrast', 'saturation', 'hue', 'sepia'])}"]`, whole(20, 160)), effect: () => it.click(`[data-effect="${pick(['Sepia', 'Invert', 'Vivid', 'Soft glow', 'Original'])}"]`), bake: () => it.click('[data-apply-adjust]'),
        filter: () => it.click(`[data-pixel-op="${pick(['threshold', 'solarize', 'posterize', 'sharpen'])}"]`),
        opacity: field('[data-prop-opacity]', () => whole(10, 100)), blend: field('[data-prop-blend]', () => pick(['multiply', 'screen', 'difference', 'linear-light', 'dissolve'])), x: field('[data-prop-x]', () => whole(-150, 150)), width: field('[data-prop-shape-w]', () => whole(5, 200)), stroke: field('[data-prop-shape-width]', () => whole(0, 20)), words: field('[data-prop-text]', () => 'Text ' + whole(1, 99)),
        hide: () => it.click('[data-layer-vis]'), lock: () => it.click('[data-lock-btn]'), rename: () => it.set('[data-layer-name]', 'Layer ' + whole(1, 99)), activate: () => page.evaluate((n) => { const rows = document.querySelectorAll('[data-row] .layer-kind'); rows[n % rows.length].click(); }, whole(0, 9)),
        blank: () => it.click('[data-add-blank]'), color: () => it.click('[data-add-fill]'), duplicate: () => it.menu('dup'), remove: () => it.menu('del'), forward: () => it.menu('forward'), backward: () => it.menu('backward'), reverse: () => it.menu('reverse-layers'),
        turn: () => it.click(pick(['[data-layer-rot="90"]', '[data-layer-flip="h"]', '[data-layer-flip="v"]'])), wipe: () => it.click('[data-layer-clear]'), flatten: () => it.menu('flatten'),
        size: async () => { await it.set('[data-doc-width]', whole(200, 600)); await it.set('[data-doc-height]', whole(150, 450)); await it.click('[data-doc-resize]'); },
        crop: async () => { await it.tool('crop'); await it.drag([whole(1, 40), whole(1, 40)], [whole(150, 500), whole(120, 400)]); await it.click('[data-apply-crop]'); }, reset: () => it.menu('reset'),
      };
      // Everything that belongs to the document: size, pixels, and per layer the name, kind, visibility and lock
      // after each of `times` clicks on a button
      const looksAfter = (button, times = 1) => page.evaluate(([name, count]) => {
        const look = () => {
          const stage = document.querySelector('[data-stage]'), { data } = stage.getContext('2d').getImageData(0, 0, stage.width, stage.height), words = new Int32Array(data.buffer);
          let hash = 7;
          for (const word of words) hash = Math.imul(hash, 31) + word | 0;
          return JSON.stringify([stage.width, stage.height, hash, [...document.querySelectorAll('[data-row]')].map((row) => [row.dataset.row, row.querySelector('input').value, row.querySelector('.layer-kind').textContent].join())]);
        };
        return Array.from({ length: count }, () => { document.querySelector(name).click(); return look(); });
      }, [button, times]);
      const done = [], looks = await looksAfter('[data-tool="move"]');
      // One action after the other, and the ones that change nothing do not count.
      while (looks.length <= 30 && done.length < 150) {
        const name = pick(Object.keys(actions));
        await actions[name]();
        done.push(name);
        const [now] = await looksAfter('[data-tool="move"]'), { at, steps } = await it.history(), was = looks.length - 1;
        if (at === was) { assert.equal(now, looks.at(-1), `${name} changed the document without a step after ${done}`); continue; }
        assert.equal(at, was + 1, `${name} made ${at - was} steps`);
        assert.equal(steps.length, at + 1);
        looks.push(now);
      }
      assert.equal(looks.length, 31, 'thirty steps');
      const back = await looksAfter('[data-menu-action="undo"]', 30);
      back.forEach((now, i) => assert.equal(now, looks[29 - i], `undo to step ${29 - i} after ${done}`));
      assert.deepEqual((await it.out()).at(60, 60), red);
      const forth = await looksAfter('[data-menu-action="redo"]', 30);
      forth.forEach((now, i) => assert.equal(now, looks[i + 1], `redo of step ${i + 1} after ${done}`));
      it.clean();
    },
  })),
  ...['tools', 'filters and adjustments'].map((kind) => ({
    tool: 'image-editor',
    name: `LK-031 ${kind} change only what is selected`,
    async run({ open }) {
      const it = await editor(open);
      await it.zoom(100);
      const start = await it.out();
      // From 100,100 to 220,180: a part of both squares and of the white between them
      await it.tool('sel-rect');
      await it.drag([100, 100], [220, 180]);
      const inside = (x, y) => x >= 100 && x < 220 && y >= 100 && y < 180;
      const cross = async () => { await it.drag([30, 140], [380, 140]); };
      const actions = kind === 'tools' ? {
        Brush: async () => { await it.tool('brush'); await cross(); }, Eraser: async () => { await it.tool('eraser'); await cross(); },
        Fill: async () => { await it.tool('bucket'); await it.tap([170, 150]); }, Gradient: async () => { await it.tool('gradient'); await cross(); },
        'Fill selection': () => it.click('[data-sel-fill]'), 'Clear inside': () => it.click('[data-sel-delete]'),
      } : {
        Threshold: () => it.click('[data-pixel-op="threshold"]'), Posterize: () => it.click('[data-pixel-op="posterize"]'), Solarize: () => it.click('[data-pixel-op="solarize"]'),
        Emboss: () => it.click('[data-pixel-op="emboss"]'), Brightness: () => it.set('[data-adj="brightness"]', 40), Blur: () => it.set('[data-adj="blur"]', 6),
        Invert: () => it.click('[data-effect="Invert"]'),
      };
      for (const [name, act] of Object.entries(actions)) {
        const { at } = await it.history();
        await act();
        assert.equal((await it.history()).at, at + 1, `${name} is one step`);
        const now = await it.out();
        let changed = 0;
        for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
          const i = (y * 400 + x) * 4;
          if (now.bytes.readUInt32LE(i) === start.bytes.readUInt32LE(i)) continue;
          changed++;
          if (!inside(x, y)) assert.fail(`${name} changed ${x},${y}, which is not selected`);
        }
        assert.ok(changed > 100, `${name} changed ${changed} pixels`);
        await it.menu('undo');
      }
      if (kind === 'tools') {
        await it.tool('bucket');
        await it.tap([350, 20]);
        assert.equal(await it.status(), 'Click inside the selection to fill there.');
        return it.clean();
      }
      // An adjustment stays with its area. The next one is for the new selection and starts from the middle.
      await it.click('[data-effect="Invert"]');
      await it.tool('sel-rect');
      await it.drag([0, 200], [60, 299]);
      assert.equal(await it.value('[data-adj="brightness"]'), '100');
      await it.set('[data-adj="brightness"]', 50);
      const both = await it.out();
      near(both.at(170, 150), [0, 0, 0, 255], 1, 'inverted white');
      near(both.at(20, 250), [128, 128, 128, 255], 2, 'half as bright');
      assert.deepEqual([both.at(60, 60), both.at(350, 20)], [red, white]);
      await it.menu('sel-none');
      assert.ok((await it.out()).bytes.equals(both.bytes), 'without a selection the areas stay as they are');
      await it.click('[data-apply-adjust]');
      assert.ok((await it.out()).bytes.equals(both.bytes), 'applied adjustments look the same');
      it.clean();
    },
  })),
  {
    tool: 'image-editor',
    name: 'LK-031 a feathered selection mixes old and new pixels, however often a stroke crosses its edge',
    async run({ open }) {
      const it = await editor(open);
      await it.zoom(100);
      await it.tool('sel-ellipse');
      await it.drag([120, 60], [280, 240]);
      await it.menu('sel-feather');
      await it.set('[data-fill-color]', '#000000', ['input']);
      const start = await it.out();
      const spots = [];
      for (let x = 60; x < 340; x += 2) spots.push([x, 150]);
      const mixed = async (name, act, changed) => {
        await act();
        const now = await it.out(), shares = [];
        for (const [x, y] of spots) {
          const [from, to, is] = [start.at(x, y), changed(start.at(x, y)), now.at(x, y)];
          const c = [0, 1, 2, 3].reduce((best, i) => Math.abs(to[i] - from[i]) > Math.abs(to[best] - from[best]) ? i : best, 0);
          if (Math.abs(to[c] - from[c]) > 100) shares.push([x, (is[c] - from[c]) / (to[c] - from[c])]);
        }
        await it.menu('undo');
        return new Map(shares);
      };
      const once = await mixed('Invert', () => it.click('[data-effect="Invert"]'), ([r, g, b, a]) => [255 - r, 255 - g, 255 - b, a]);
      const soft = [...once.values()].filter((value) => value > 0.1 && value < 0.9).length;
      assert.ok(soft >= 6, `${soft} spots are half changed`);
      assert.ok(once.get(60) === 0 && once.get(200) === 1 && once.get(338) === 0);
      await it.tool('eraser');
      await it.set('[data-brush-size]', 40, ['input']);
      const rubbed = await mixed('Eraser', () => it.drag([60, 150], [340, 150], [60, 150], [340, 150], [60, 150]), ([r, g, b]) => [r, g, b, 0]);
      await it.set('[data-brush-color]', '#000000', ['input']);
      await it.tool('brush');
      const painted = await mixed('Brush', () => it.drag([60, 150], [340, 150], [60, 150], [340, 150]), () => [0, 0, 0, 255]);
      const filled = await mixed('Fill', () => it.click('[data-sel-fill]'), () => [0, 0, 0, 255]);
      for (const [name, shares] of Object.entries({ rubbed, painted, filled })) {
        for (const [x, value] of shares) if (once.has(x)) assert.ok(Math.abs(value - once.get(x)) < 0.02, `${name} at ${x}: ${value} instead of ${once.get(x)}`);
      }
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-291 a layer can be renamed in the list, and the letters choose no tool',
    async run({ open }) {
      const it = await editor(open);
      const { page } = it;
      await it.click('[data-add-text]');
      await it.tool('brush');
      const name = page.locator('[data-layer-name]').nth(1);
      await name.click();
      assert.deepEqual(await page.evaluate(() => [document.activeElement.dataset.layerName, document.querySelector('.layer-row.is-active input').value]), ['1', 'blocks'], 'the field keeps the focus, and its layer is the active one');
      await page.keyboard.press('Control+a');
      await page.keyboard.type('My layer');
      await page.keyboard.press('Tab');
      assert.deepEqual(await it.layers(), ['Text: Caption', 'My layer']);
      assert.equal(await page.locator('[data-tool][aria-pressed="true"]').getAttribute('data-tool'), 'brush');
      assert.equal(await route(page), '#/tool/image-editor');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.layerVis), '1', 'Tab goes on to the next control');
      await it.menu('undo');
      assert.deepEqual(await it.layers(), ['Text: Caption', 'blocks']);
      // A name of its own stays when the text changes.
      await it.click('[data-row="2"] .layer-kind');
      await it.set('[data-prop-text]', 'Hello');
      assert.deepEqual(await it.layers(), ['Text: Hello', 'blocks']);
      await it.set('[data-layer-name]', 'Title');
      await it.set('[data-prop-text]', 'Bye');
      assert.deepEqual(await it.layers(), ['Title', 'blocks']);
      // In a field Ctrl+Z takes back what was typed there, and after Enter the last step.
      const words = page.locator('[data-prop-text]');
      await words.fill('Once');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Control+z');
      assert.deepEqual([await words.inputValue(), await it.status()], ['Bye', 'Undo: Edit text']);
      await page.keyboard.press('Control+Shift+z');
      assert.deepEqual([await words.inputValue(), await it.layers()], ['Once', ['Title', 'blocks']]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-294 a corner that is dragged with Transform follows the pointer, and the opposite corner stays',
    async run({ open }) {
      const it = await editor(open);
      await it.zoom(100);
      await it.tool('transform');
      await it.drag([398, 298], [298, 223]);
      near(await it.frame(), [0, 0, 300, 225], 1);
      const [kept, corner] = await it.shown([397, 297], [299, 224]);
      assert.ok(corner[1] > 200 && corner[0] < 200, `the handle is at the new corner: ${corner}`);
      assert.ok(kept[1] < 60, `and no longer at the old one: ${kept}`);
      const small = await it.out();
      near(small.box(), [0, 0, 300, 225], 1);
      near(small.box(isRed), [37, 37, 76, 76], 2, 'the red square');
      await it.drag([2, 2], [62, 52]);
      near(await it.frame(), [60, 50, 240, 175], 1);
      await it.drag([298, 52], [338, 32]);
      near(await it.frame(), [60, 30, 280, 195], 1);
      await it.menu('undo');
      await it.menu('undo');
      await it.menu('undo');
      assert.deepEqual(await it.frame(), [0, 0, 400, 300]);
      assert.deepEqual((await it.history()).steps, ['Open image', 'Transform layer', 'Transform layer', 'Transform layer']);
      // Shift keeps the proportions.
      await it.page.keyboard.down('Shift');
      await it.drag([398, 298], [298, 290]);
      await it.page.keyboard.up('Shift');
      const [x, y, w, h] = await it.frame();
      assert.ok(x === 0 && y === 0 && w > 300 && w < 380 && Math.abs(w / h - 4 / 3) < 0.02, `${[x, y, w, h]}`);
      // The corners of a layer that is larger than the document can be reached at its border.
      await it.menu('reset');
      await it.set('[data-prop-x]', -50);
      await it.drag([2, 2], [52, 2]);
      near(await it.frame(), [0, 0, 350, 300], 1);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-295 shapes and text keep the size that Transform gives them, and an outline of 0 stays 0',
    async run({ open }) {
      const it = await editor(open, plain('grey.png', '500x400', '#808080'));
      await it.zoom(100);
      const fields = () => Promise.all(['x', 'y', 'w', 'h', 'width'].map((name) => it.value(`[data-prop-shape-${name}]`).then(Number)));
      for (const kind of ['rect', 'ellipse', 'line']) {
        await it.set('[data-shape-width]', 0);
        await it.tool(kind);
        await it.drag([100, 100], [200, 150]);
        await it.tool('transform');
        await it.drag([200, 150], [300, 200]);
        near(await fields(), [100, 100, 200, 100, 0], 0.5, kind);
        if (kind === 'line') continue;
        near((await it.out()).box((pixel) => pixel[2] > 200), [100, 100, 200, 100], 2, kind);
        await it.menu('undo');
        near(await fields(), [100, 100, 100, 50, 0], 0.5, kind);
      }
      // A line keeps its direction.
      await it.set('[data-shape-width]', 6);
      await it.tool('line');
      await it.drag([400, 300], [300, 380]);
      await it.tool('transform');
      await it.drag([400, 380], [450, 390]);
      near((await fields()).slice(0, 4), [300, 300, 150, 90], 0.5);
      assert.ok((await it.out()).at(445, 303)[2] > 200, 'from the top right');
      // Text has one size, so it grows evenly, and what is seen while dragging is what stays.
      await it.click('[data-add-text]');
      const [x, y, w, h] = await it.frame();
      const [from, to] = [await it.at([x + w, y + h]), await it.at([x + w + 90, y + h + 5])];
      await it.page.mouse.move(...from);
      await it.page.mouse.down();
      await it.page.mouse.move(...to, { steps: 5 });
      const during = await it.frame();
      await it.page.mouse.up();
      const after = await it.frame();
      near(after, during, 1);
      near([after[0], after[1], after[2] / after[3]], [x, y, w / h], 1);
      assert.ok(after[2] > w + 20);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-297 Reset to opened image leads back to the new document, and Undo takes it back',
    async run({ open }) {
      const it = await editor(open);
      await it.menu('create');
      await it.set('[data-create-name]', 'Poster');
      await it.set('[data-create-w]', 300);
      await it.set('[data-create-h]', 200);
      await it.click('[data-create-go]');
      await it.click('[data-add-text]');
      await it.menu('reset');
      assert.deepEqual([await it.size(), await it.layers()], [[300, 200], ['Poster']]);
      await it.menu('undo');
      assert.deepEqual(await it.layers(), ['Text: Caption', 'Poster']);
      await it.session.close();
      const fresh = await editor(open, null);
      await fresh.menu('create');
      await fresh.click('[data-create-go]');
      await fresh.click('[data-add-blank]');
      await fresh.menu('reset');
      assert.deepEqual(await fresh.layers(), ['Untitled design'], 'also when nothing was opened before');
      fresh.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-298 LK-722 Resize document stops at 4000 pixels and says so, and it scales outlines',
    async run({ open }) {
      const it = await editor(open);
      await it.zoom(100);
      await it.set('[data-shape-width]', 20);
      await it.tool('rect');
      await it.drag([100, 100], [200, 200]);
      const resize = async (width, height) => {
        await it.set('[data-doc-width]', width);
        await it.set('[data-doc-height]', height);
        await it.click('[data-doc-resize]');
      };
      await resize(1600, 1200);
      assert.equal(await it.status(), 'Document resized to 1600×1200.');
      assert.deepEqual(await Promise.all(['w', 'h', 'width'].map((name) => it.value(`[data-prop-shape-${name}]`))), ['400', '400', '80']);
      await it.menu('undo');
      assert.deepEqual(await Promise.all(['w', 'h', 'width'].map((name) => it.value(`[data-prop-shape-${name}]`))), ['100', '100', '20']);
      await resize(100000, 300);
      assert.equal(await it.status(), 'Document resized to 4000×300. 100000×300 was asked for, but a side can have at most 4000 pixels here.');
      assert.deepEqual([await it.size(), await it.value('[data-doc-width]')], [[4000, 300], '4000']);
      const out = await it.out();
      assert.deepEqual([out.width, out.height], [4000, 300]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-712 LK-713 a copy lies 8 pixels away from its original, and a locked layer stays where it is',
    async run({ open }) {
      const it = await editor(open);
      await it.zoom(100);
      await it.click('[data-add-text]');
      await it.menu('dup');
      assert.deepEqual([await it.value('[data-prop-x]'), await it.value('[data-prop-y]')], ['208', '158']);
      await it.tool('line');
      await it.drag([100, 250], [200, 280]);
      await it.menu('dup');
      assert.deepEqual(await Promise.all(['x', 'y', 'w', 'h'].map((name) => it.value(`[data-prop-shape-${name}]`))), ['108', '258', '100', '30']);
      await it.click('[data-lock-btn]');
      const start = await it.frame();
      for (const name of ['x', 'y', 'w', 'h']) {
        assert.ok(await it.page.locator(`[data-prop-shape-${name}]`).isDisabled(), name);
        await it.set(`[data-prop-shape-${name}]`, 90);
      }
      assert.deepEqual(await it.frame(), start);
      assert.equal(await it.value('[data-prop-shape-x]'), '108');
      await it.set('[data-prop-opacity]', 40);
      assert.equal((await it.history()).steps.at(-1), 'Opacity', 'other properties can be changed');
      await it.click('[data-lock-btn]');
      await it.set('[data-prop-shape-x]', 90);
      assert.equal((await it.frame())[0], 90);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-714 X and Y move a whole line, and Width and Height change its size',
    async run({ open }) {
      const it = await editor(open);
      await it.zoom(100);
      // From the right end to the left one, upwards
      await it.tool('line');
      await it.drag([200, 280], [100, 240]);
      const fields = () => Promise.all(['x', 'y', 'w', 'h'].map((name) => it.value(`[data-prop-shape-${name}]`).then(Number)));
      assert.deepEqual(await fields(), [100, 240, 100, 40]);
      const values = { x: 50, y: 230, w: 300, h: 60 };
      const expected = [100, 240, 100, 40];
      for (const [i, [name, value]] of Object.entries(values).entries()) {
        await it.set(`[data-prop-shape-${name}]`, value);
        expected[i] = value;
        assert.deepEqual([await fields(), await it.frame()], [expected, expected], name);
      }
      const blueEnds = await it.out();
      assert.ok(blueEnds.at(52, 231)[0] < 120 && blueEnds.at(347, 289)[0] < 120, 'from the top left to the bottom right');
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-715 Invert and Feather work on the selection while a text layer is active',
    async run({ open }) {
      const it = await editor(open);
      await it.zoom(100);
      await it.tool('sel-rect');
      await it.drag([100, 100], [220, 180]);
      await it.click('[data-add-text]');
      await it.menu('sel-invert');
      assert.equal(await it.status(), 'Selection inverted.');
      await it.menu('sel-feather');
      assert.equal(await it.status(), 'Selection feathered.');
      await it.click('[data-sel-fill]');
      assert.match(await it.status(), /needs a raster layer/);
      await it.click('[data-row="1"] .layer-kind');
      await it.set('[data-fill-color]', '#000000', ['input']);
      await it.click('[data-row="2"] [data-layer-vis]');
      await it.click('[data-sel-fill]');
      const out = await it.out();
      assert.deepEqual([out.at(20, 20), out.at(170, 140)], [[0, 0, 0, 255], white]);
      const edge = out.at(170, 100)[0];
      assert.ok(edge > 60 && edge < 200, `soft edge: ${edge}`);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-716 selections, crops and shapes reach the last column and row',
    async run({ open }) {
      const it = await editor(open);
      await it.zoom(100);
      await it.set('[data-fill-color]', '#000000', ['input']);
      for (const tool of ['sel-rect', 'lasso']) {
        await it.tool(tool);
        if (tool === 'lasso') await it.drag([2, 2], [430, 2], [430, 330], [2, 330]);
        else await it.drag([2, 2], [430, 330]);
        await it.click('[data-sel-fill]');
        const { at, box } = await it.out();
        assert.deepEqual([at(399, 299), at(398, 20), at(20, 298), at(1, 1)], [[0, 0, 0, 255], [0, 0, 0, 255], [0, 0, 0, 255], white], tool);
        near(box((pixel) => pixel[0] === 0 && !pixel[2]), [2, 2, 398, 298], 1, tool);
        await it.menu('undo');
        await it.menu('undo');
      }
      await it.tool('rect');
      await it.drag([2, 2], [430, 330]);
      assert.deepEqual(await it.frame(), [2, 2, 398, 298]);
      await it.menu('undo');
      await it.tool('crop');
      await it.drag([1, 1], [430, 330]);
      await it.click('[data-apply-crop]');
      assert.deepEqual(await it.size(), [399, 299]);
      const out = await it.out();
      assert.deepEqual([out.box(isRed), out.at(398, 298)], [[49, 49, 100, 100], white]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-717 another tool, Escape and Cancel crop take the crop rectangle away',
    async run({ open }) {
      const it = await editor(open);
      const { page } = it;
      await it.zoom(100);
      const ways = { Move: () => it.tool('move'), Escape: () => page.keyboard.press('Escape'), 'Cancel crop': () => it.click('[data-cancel-crop]') };
      for (const [name, leave] of Object.entries(ways)) {
        await it.tool('crop');
        await it.drag([50, 50], [200, 200]);
        const dark = (await it.shown([350, 20]))[0];
        assert.ok(dark[0] < 200);
        await page.mouse.move(...await it.at([300, 290]));
        assert.deepEqual((await it.shown([350, 20], [260, 260])), [dark, dark], 'it stays as it is when the button is up');
        await leave();
        assert.deepEqual((await it.shown([350, 20], [51, 20])), [white, white], name);
        assert.ok(await page.locator('[data-apply-crop]').isDisabled(), name);
        await it.click('[data-apply-crop]');
        assert.deepEqual(await it.size(), [400, 300]);
      }
      // Escape during a drag puts everything back.
      const [from, to] = [await it.at([60, 60]), await it.at([200, 200])];
      for (const tool of ['move', 'brush', 'transform', 'rect', 'sel-rect', 'crop']) {
        await it.tool(tool);
        await page.mouse.move(...from);
        await page.mouse.down();
        await page.mouse.move(...to, { steps: 4 });
        await page.keyboard.press('Escape');
        await page.mouse.move(...from, { steps: 2 });
        await page.mouse.up();
        await it.tool('move');
        assert.deepEqual([await it.history(), await it.frame(), await it.layers(), ...await it.shown([60, 60], [350, 20], [130, 200])], [{ steps: ['Open image'], at: 0 }, [0, 0, 400, 300], ['blocks'], red, white, white], tool);
      }
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-720 LK-721 a click with a shape tool adds no layer, and G, I and W choose their tools',
    async run({ open }) {
      const it = await editor(open);
      for (const tool of ['rect', 'ellipse', 'line']) {
        await it.tool(tool);
        await it.tap([200, 200]);
        await it.tap([220, 200]);
        assert.deepEqual([await it.layers(), await it.history(), await it.frame()], [['blocks'], { steps: ['Open image'], at: 0 }, [0, 0, 400, 300]], tool);
      }
      for (const [key, tool] of Object.entries({ v: 'move', h: 'hand', b: 'brush', e: 'eraser', m: 'crop', t: 'text', g: 'rect', i: 'eyedropper', w: 'wand', l: 'lasso' })) {
        await it.page.keyboard.press(key);
        assert.deepEqual(await it.page.evaluate(() => [...document.querySelectorAll('[data-tool][aria-pressed="true"]')].map((button) => button.dataset.tool)), [tool], key);
      }
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-003 LK-294 one finger moves, scales and paints, a second one changes nothing',
    async run({ open }) {
      const it = await editor(open, blocks(), { viewport: { width: 390, height: 844 }, plainHttp: true, context: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } });
      const { page } = it, client = await page.context().newCDPSession(page);
      await page.evaluate(() => document.querySelector('[data-stage]').scrollIntoView({ block: 'center' }));
      const scale = await page.evaluate(() => { const stage = document.querySelector('[data-stage]'); return stage.width / stage.getBoundingClientRect().width; });
      const touch = async (type, ...points) => client.send('Input.dispatchTouchEvent', { type, touchPoints: await Promise.all(points.map(async (point, id) => { const [x, y] = await it.at(point); return { x, y, id }; })) });
      const swipe = async (from, to) => {
        await touch('touchStart', from);
        for (let i = 1; i <= 5; i++) await touch('touchMove', from.map((value, side) => value + (to[side] - value) * i / 5));
        await touch('touchEnd');
      };
      await swipe([100, 100], [180, 160]);
      near(await it.frame(), [80, 60, 400, 300], Math.ceil(scale));
      await touch('touchStart', [100, 100]);
      await touch('touchMove', [120, 100]);
      await touch('touchStart', [120, 100], [300, 200]);
      await touch('touchMove', [140, 100], [300, 280]);
      await touch('touchEnd');
      near(await it.frame(), [120, 60, 400, 300], Math.ceil(scale) + 1);
      assert.deepEqual((await it.history()).steps, ['Open image', 'Move layer', 'Move layer']);
      await it.menu('reset');
      await it.tool('transform');
      // A finger needs not hit the corner exactly.
      await swipe([385, 288], [285, 213]);
      near(await it.frame(), [0, 0, 300, 225], Math.ceil(scale) + 1);
      await it.tool('brush');
      await swipe([20, 270], [200, 270]);
      const { at } = await it.out();
      near(at(110, 270), [211, 245, 120, 255]);
      assert.equal((await it.history()).steps.length, 6);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing is wider than the page');
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-003 LK-031 places of layers and adjustments of a selected area come back after a reload',
    async run({ open }) {
      const it = await editor(open);
      const { page } = it;
      await it.zoom(100);
      await it.set('[data-prop-x]', -120);
      await it.tool('sel-rect');
      await it.drag([10, 210], [90, 280]);
      await it.click('[data-effect="Invert"]');
      const before = await it.out();
      near(before.at(50, 250), [0, 0, 0, 255], 1);
      await page.waitForFunction(() => /filterMask/.test(localStorage.getItem('localkit:autosave-image') || ''), null, { timeout: 10000 });
      await page.waitForTimeout(300);
      await page.reload();
      await it.says(/Restored your autosaved image/);
      assert.ok((await it.out()).bytes.equals(before.bytes));
      assert.deepEqual((await it.frame()).slice(0, 2), [-120, 0]);
      await it.set('[data-prop-x]', 0);
      const { at } = await it.out();
      assert.deepEqual([at(60, 60), at(20, 20)], [red, white], 'also the part that was outside');
      near(at(170, 250), [0, 0, 0, 255], 1, 'the adjusted area moves with the layer');
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-028 LK-029 LK-299 LK-709 LK-718 LK-719 filters, clone, tolerance 0, added pictures and half transparent shapes',
    async run({ open }) {
      const it = await editor(open);
      const { page } = it;
      await it.zoom(100);
      await it.click('[data-pixel-op="sharpen"]');
      let out = await it.out();
      assert.deepEqual([out.at(20, 20), out.at(100, 100)], [white, red], 'Sharpen leaves plain areas');
      await it.menu('undo');
      // Clone the middle of the red square to the empty corner.
      await it.tool('clone');
      await it.set('[data-brush-size]', 30, ['input']);
      await page.keyboard.down('Alt');
      await it.tap([100, 100]);
      await page.keyboard.up('Alt');
      await it.drag([350, 250], [360, 250]);
      out = await it.out();
      assert.deepEqual([out.at(350, 250), out.at(360, 250), out.at(100, 100), out.at(320, 250)], [red, red, red, white]);
      // Tolerance 0 fills one shade only, and the click counts for the pixel that it is on.
      await it.open(png('two.png', '-size', '20x20', 'xc:#808080', '-fill', '#828282', '-draw', 'rectangle 10,0 19,19'));
      await it.zoom(400);
      await it.set('[data-tolerance]', 0, ['input']);
      await it.tool('bucket');
      await it.tap([9.8, 9.8]);
      out = await it.out();
      assert.deepEqual([out.at(9, 9), out.at(10, 9)], [[255, 79, 163, 255], [130, 130, 130, 255]]);
      // A picture of another shape is added as a whole.
      await it.open(blocks());
      await page.locator('[data-add-image-file]').setInputFiles(png('tall.png', '-size', '200x1200', 'xc:#00ff00', '-fill', '#ff00ff', '-draw', 'rectangle 0,0 199,99', '-draw', 'rectangle 0,1100 199,1199'));
      await it.says(/^Added tall\.png as a layer\./);
      assert.deepEqual(await it.frame(), [175, 0, 50, 300]);
      out = await it.out();
      near(out.at(200, 5), [255, 0, 255, 255]);
      near(out.at(200, 294), [255, 0, 255, 255]);
      await it.menu('undo');
      // The fill of a half transparent shape does not shine through its outline.
      await it.zoom(100);
      await it.set('[data-shape-width]', 20);
      await it.tool('rect');
      await it.drag([50, 220], [150, 280]);
      await it.set('[data-prop-opacity]', 50);
      out = await it.out();
      near(out.at(44, 250), out.at(56, 250), 1, 'both halves of the outline look the same');
      it.clean();
    },
  },
];
