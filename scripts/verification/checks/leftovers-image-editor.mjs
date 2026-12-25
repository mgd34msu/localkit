// Image Editor: blurred layers keep their look when they are applied, cut, copied, turned or scaled, strokes paint each
// pixel once, several files at once, and messages for what cannot be done.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { blocks, blue, editor, near, none, plain, png, red, white } from '../image-editor-page.mjs';
import { layer, makePsd } from '../psd-samples.mjs';

const seeded = ['-seed', '5'];
const photo = (size, name = 'photo.png') => png(name, ...seeded, '-size', size, 'plasma:tomato-steelblue', '-alpha', 'off', '-depth', '8');
const broken = (name) => ({ name, mimeType: 'image/png', buffer: Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('no picture')]) });
const add = async (it, file) => {
  const count = (await it.layers()).length;
  await it.page.locator('[data-add-image-file]').setInputFiles(file);
  await it.page.waitForFunction((before) => document.querySelectorAll('[data-layer-name]').length > before, count);
};
const drop = (it, ...files) =>
  it.page.evaluate((files) => {
    const transfer = new DataTransfer();
    for (const { name, mimeType, base64 } of files) transfer.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name, { type: mimeType }));
    document.querySelector('[data-stage]').dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
  }, files.map(({ buffer, ...file }) => ({ ...file, base64: buffer.toString('base64') })));
// Compares two exported pictures; `place` says where in `before` a pixel of `after` was.
const looksLike = (after, before, about, room = 2, place = (x, y) => [x, y]) => {
  let most = 0, where = null;
  for (let y = 0; y < after.height; y++) for (let x = 0; x < after.width; x++) {
    const now = after.at(x, y), old = before.at(...place(x, y));
    for (let i = 0; i < 4; i++) if (Math.abs(now[i] - old[i]) > most) { most = Math.abs(now[i] - old[i]); where = `${x},${y}: ${now} instead of ${old}`; }
  }
  assert.ok(most <= room, `${about}: differs by ${most} at ${where}`);
};
const resize = async (it, width, height) => {
  await it.set('[data-doc-width]', width, ['input']);
  await it.set('[data-doc-height]', height, ['input']);
  await it.click('[data-doc-resize]');
};
const crop = async (it, from, to) => { await it.tool('crop'); await it.drag(from, to); await it.click('[data-apply-crop]'); };
const steps = async (it) => (await it.history()).steps;
const exported = async (it, format) => {
  const [name, data] = await it.page.evaluate(async (type) => {
    const holder = document.querySelector('[data-export-link]'), list = document.querySelector('[data-format]');
    holder.replaceChildren();
    list.value = type;
    document.querySelector('[data-export]').click();
    for (let i = 0; i < 3000 && !holder.querySelector('a'); i++) await new Promise((resolve) => setTimeout(resolve, 20));
    const bytes = new Uint8Array(await (await fetch(holder.querySelector('a').href)).arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return [holder.querySelector('a').download, btoa(binary)];
  }, format);
  return { name, mimeType: format === 'psd' ? 'image/vnd.adobe.photoshop' : format, buffer: Buffer.from(data, 'base64') };
};
const magickSays = (file, format, type) => execFileSync('magick', ['identify', '-format', format, `${type}:-`], { input: file.buffer, timeout: 60000 }).toString().trim().split('\n');
// White, 300 × 200, with a blurred red square of 60 × 60 at 120,70
const blurred = async (open) => {
  const it = await editor(open, plain('ground.png', '300x200', 'white'));
  await add(it, plain('dot.png', '60x60', 'red'));
  await it.set('[data-adj="blur"]', 10);
  return it;
};

export const checks = [
  {
    tool: 'image-editor',
    name: 'a blur that reaches beyond its layer looks the same after it was applied or used by another button',
    async run({ open }) {
      const it = await blurred(open), before = await it.out();
      near(before.at(116, 100), [255, 162, 162, 255], 3, 'the soft border');
      await it.click('[data-apply-adjust]');
      looksLike(await it.out(), before, 'Apply adjustments');
      const [x, y, w, h] = await it.frame();
      assert.ok(x <= 90 && y <= 40 && w >= 120 && h >= 120, 'the layer has grown');
      await it.menu('undo');
      assert.deepEqual([await it.frame(), await steps(it)], [[120, 70, 60, 60], ['Open image', 'Add image layer', 'Apply adjustments']]);
      await it.menu('redo');
      await it.click('[data-history-list] [data-hist="1"]');
      await it.set('[data-adj="blur"]', 10);
      for (const name of ['sharpen', 'posterize']) {
        await it.click(`[data-pixel-op="${name}"]`);
        const now = (await it.out()).at(116, 100);
        assert.ok(now[1] > 60 && now[1] < 230, `${name} keeps the soft border: ${now}`);
        await it.menu('undo');
      }
      // The next adjustment for a selected part, and the text of a layer that is painted on
      await it.menu('sel-all');
      await it.set('[data-adj="brightness"]', 99);
      looksLike(await it.out(), before, 'another adjustment for a selection', 4);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'Copy to new layer, Flatten and a turn of the picture keep the soft border of a blurred layer',
    async run({ open }) {
      const it = await blurred(open), before = await it.out();
      await it.menu('sel-all');
      await it.click('[data-sel-copy]');
      const [x, y, w, h] = await it.frame();
      assert.ok(x <= 92 && y <= 42 && w >= 116 && h >= 116, `the copy has the border: ${[x, y, w, h]}`);
      await it.click('[data-layer-vis="2"]');
      looksLike(await it.out(), before, 'the copy');
      await it.menu('undo');
      await it.menu('undo');
      await it.menu('sel-none');
      await it.menu('rotate-right');
      looksLike(await it.out(), before, 'turned', 2, (x, y) => [y, 199 - x]);
      await it.menu('rotate-left');
      await it.menu('flatten');
      looksLike(await it.out(), before, 'flattened');
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'Crop shows what was inside of the frame, also through a blurred layer',
    async run({ open }) {
      const it = await editor(open, plain('ground.png', '400x300', 'white'));
      await it.zoom(100);
      await add(it, photo('200x200', 'square.png'));
      await it.set('[data-adj="blur"]', 10);
      await it.set('[data-adj="contrast"]', 140);
      const cuts = async (about) => {
        const before = await it.out();
        // Through the layer from both sides, inside of it, just beside it, and around it
        for (const [from, to] of [[[0, 0], [200, 300]], [[150, 20], [400, 180]], [[120, 70], [260, 230]], [[0, 10], [95, 290]], [[60, 10], [340, 290]]]) {
          await crop(it, from, to);
          const after = await it.out();
          assert.deepEqual([after.width, after.height], [to[0] - from[0], to[1] - from[1]]);
          looksLike(after, before, `${about}, ${from} to ${to}`, 2, (x, y) => [x + from[0], y + from[1]]);
          await it.menu('undo');
        }
      };
      await cuts('a small layer');
      // A layer that fills the document has no soft borders there.
      await it.open(photo('400x300'));
      await it.set('[data-adj="blur"]', 10);
      await cuts('a photo');
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'Resize document scales a blur with the picture',
    async run({ open }) {
      const it = await editor(open, png('halves.png', '-size', '1000x600', 'xc:white', '-fill', 'black', '-draw', 'rectangle 0,0 499,599'));
      await it.set('[data-adj="blur"]', 8);
      const share = (out) => Array.from({ length: out.width }, (_, x) => out.at(x, out.height >> 1)[0]).filter((value) => value > 25 && value < 230).length / out.width;
      const before = share(await it.out());
      assert.ok(before > 0.015 && before < 0.03, `${before}`);
      for (const size of [[100, 60], [2000, 1200]]) {
        await resize(it, ...size);
        const now = share(await it.out());
        assert.ok(Math.abs(now - before) <= 0.012, `the soft edge covers ${now} of the width of ${size} instead of ${before}`);
        await it.menu('undo');
      }
      await it.session.close();
      const small = await blurred(open), old = await small.out();
      await resize(small, 600, 400);
      const twice = await small.out();
      for (const [x, y] of [[105, 100], [116, 100], [150, 66], [150, 100], [195, 140]]) near(twice.at(x * 2, y * 2), old.at(x, y), 8, `at ${x},${y}`);
      small.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'a blurred photo that is turned within the picture keeps its straight borders',
    async run({ open }) {
      const it = await editor(open, plain('ground.png', '200x200', 'white'));
      await add(it, plain('cover.png', '300x300', 'blue'));
      await it.set('[data-prop-x]', -50);
      await it.set('[data-adj="blur"]', 12);
      await it.click('[data-layer-rot="90"]');
      near((await it.out()).at(100, 100), blue, 1);
      // 300 × 200 fills the picture, and 200 × 300 in its place leaves a strip free.
      await it.open(photo('300x200'));
      await it.click('[data-add-blank]');
      await it.click('[data-row]:last-child .layer-kind');
      await it.set('[data-adj="blur"]', 12);
      const before = await it.out();
      await it.click('[data-layer-rot="90"]');
      const after = await it.out();
      assert.deepEqual(after.box(), [50, 0, 200, 200]);
      looksLike({ width: 200, height: 200, at: (x, y) => after.at(x + 50, y) }, before, 'the turned photo', 3, (x, y) => [y + 50, 199 - x]);
      // The other way round: a layer that fills the picture only after the turn keeps its soft borders.
      await it.open(photo('300x200'));
      await it.click('[data-add-blank]');
      await it.click('[data-row]:last-child .layer-kind');
      await it.click('[data-layer-rot="90"]');
      await it.set('[data-adj="blur"]', 12);
      const soft = await it.out();
      await it.click('[data-layer-rot="90"]');
      const back = await it.out();
      looksLike({ width: 200, height: 200, at: (x, y) => back.at(x + 50, y) }, soft, 'the photo that fills the picture after the turn', 3, (x, y) => [y + 50, 199 - x]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'Blur of a selected part has the same soft border as Blur of the whole layer, and going back to 0 leaves no step',
    async run({ open }) {
      const it = await blurred(open), before = await it.out();
      await it.menu('undo');
      await it.menu('sel-all');
      const start = [await steps(it), await it.frame()];
      await it.set('[data-adj="blur"]', 4, ['input']);
      await it.set('[data-adj="blur"]', 10, ['input']);
      looksLike(await it.out(), before, 'with everything selected');
      await it.set('[data-adj="blur"]', 0);
      assert.deepEqual([await steps(it), await it.frame()], start);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'the small picture in the layer list shows the adjustments',
    async run({ open }) {
      const it = await editor(open);
      const middle = () => it.page.evaluate(() => [...document.querySelector('[data-row]:first-child canvas').getContext('2d').getImageData(28, 6, 1, 1).data]);
      near(await middle(), white, 2);
      await it.click('[data-effect="Invert"]');
      near(await middle(), [0, 0, 0, 255], 2, 'inverted');
      await it.menu('clear-adjust');
      await it.tool('sel-rect');
      await it.menu('sel-all');
      await it.click('[data-effect="Invert"]');
      near(await middle(), [0, 0, 0, 255], 2, 'inverted for a selection');
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'a PSD keeps what lies outside of the picture, as ImageMagick and a second opening show',
    async run({ open }) {
      const it = await editor(open, photo('400x300'));
      await it.zoom(100);
      const start = await it.out();
      await it.set('[data-prop-x]', -120);
      await it.set('[data-shape-width]', 0);
      await it.tool('rect');
      await it.drag([350, 250], [390, 290]);
      await it.set('[data-prop-shape-x]', 380);
      const before = await it.out(), file = await exported(it, 'psd');
      assert.equal(await it.status(), 'Exported 400×300 PSD.');
      const [, base, shape] = magickSays(file, '%w %h %X %Y\n', 'psd');
      assert.deepEqual([base, shape], ['400 300 -120 +0', '40 40 +380 +250']);
      await it.open({ ...file, name: 'again.psd' });
      looksLike(await it.out(), before, 'opened again', 0);
      await it.click('[data-row]:last-child .layer-kind');
      assert.deepEqual(await it.frame(), [-120, 0, 400, 300]);
      await it.set('[data-prop-x]', 0);
      await it.click('[data-row]:first-child [data-layer-vis]');
      looksLike(await it.out(), start, 'the part that was outside', 0);
      // Layers of a file that lie partly or wholly outside come through unchanged.
      const layers = [layer('big', [-50, -20, 300, 140], (x) => [x % 250, 90, 30]), layer('outside', [220, 10, 40, 40], [9, 200, 99])];
      await it.open({ name: 'two.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: makePsd({ width: 200, height: 100, layers }) });
      assert.deepEqual(magickSays(await exported(it, 'psd'), '%w %h %X %Y\n', 'psd').slice(1), ['300 140 -50 -20', '40 40 +220 +10']);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'one stroke of Clone copies a half transparent source as it is, however often it crosses itself',
    async run({ open }) {
      const it = await editor(open, png('band.png', '-size', '400x200', 'xc:none', '-fill', 'rgba(255,0,0,0.5)', '-draw', 'rectangle 0,20 399,79'));
      await it.zoom(100);
      await it.set('[data-brush-size]', 30, ['input']);
      for (const tool of ['clone', 'heal']) {
        await it.tool(tool);
        await it.page.keyboard.down('Alt');
        await it.tap([40, 50]);
        await it.page.keyboard.up('Alt');
        await it.drag([40, 150], [240, 150], [40, 152], [240, 150]);
        const out = await it.out();
        for (let x = 40; x <= 240; x += 5) near(out.at(x, 150), [255, 0, 0, 128], 1, `${tool} at ${x}`);
        assert.deepEqual([out.at(340, 150), out.at(140, 190), out.at(100, 50)], [none, none, [255, 0, 0, 128]]);
        await it.menu('undo');
      }
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'Brush and Eraser have the same edge along a stroke that goes there once or several times',
    async run({ open }) {
      const it = await editor(open);
      await it.zoom(100);
      await it.set('[data-brush-size]', 21, ['input']);
      for (const tool of ['brush', 'eraser']) {
        await it.tool(tool);
        await it.drag([40, 20.3], [360, 40.3]);
        const once = await it.out();
        await it.menu('undo');
        await it.drag([40, 20.3], [360, 40.3], [40, 20.3], [360, 40.3]);
        looksLike(await it.out(), once, tool, 12);
        await it.menu('undo');
      }
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'Undo and Redo of a new size or a turn ask again where Clone copies from',
    async run({ open }) {
      const it = await editor(open, blocks());
      const pressed = () => it.page.locator('[data-clone-pick]').getAttribute('aria-pressed');
      await it.tool('clone');
      // The square picture keeps its size when it is turned, but not its places.
      for (const change of [() => it.menu('rotate-right'), () => resize(it, 200, 200)]) {
        await change();
        await it.tap([100, 100]);
        assert.equal(await pressed(), 'false');
        for (const back of ['undo', 'redo']) {
          await it.menu(back);
          assert.equal(await pressed(), 'true', back);
          assert.match(await it.status(), /^(?:Undo|Redo): .*\. Click where to copy from\.$/);
          await it.tap([60, 60]);
          assert.equal(await it.status(), 'Source set. Now paint where the copy belongs.');
        }
      }
      // Other steps keep it.
      await it.drag([130, 50], [140, 50]);
      await it.menu('undo');
      assert.deepEqual([await pressed(), await it.status()], ['false', 'Undo: Clone stamp']);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'a selection that became too small to be seen is dropped, and Feather leaves such a one alone',
    async run({ open }) {
      const it = await editor(open, plain('large.png', '3000x3000', 'white'));
      await it.tool('sel-rect');
      await it.zoom(100);
      await it.page.evaluate(() => document.querySelector('[data-stage-wrap]').scrollTo(0, 0));
      await it.drag([20, 20], [23, 23]);
      assert.equal(await it.page.locator('[data-adjust-area]').getAttribute('hidden'), null);
      await resize(it, 60, 60);
      assert.equal(await it.status(), 'Document resized to 60×60. The selection became too small to be seen, so nothing is selected now.');
      assert.equal(await it.page.locator('[data-adjust-area]').getAttribute('hidden'), '');
      await it.tool('brush');
      await it.drag([10, 30], [50, 30]);
      near((await it.out()).at(30, 30), [211, 245, 120, 255]);
      await it.open(blocks());
      await it.zoom(100);
      await it.tool('sel-rect');
      await it.drag([20, 20], [22, 22]);
      await it.menu('sel-feather');
      assert.deepEqual([await it.status(), await steps(it)], ['This selection is too small to feather. It stays as it is.', ['Open image', 'Select']]);
      await it.set('[data-fill-color]', '#000000', ['input']);
      await it.click('[data-sel-fill]');
      assert.deepEqual((await it.out()).box(([r, g, b]) => !r && !g && !b), [20, 20, 2, 2]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'of several files each one that cannot be opened is named with its reason, also in an empty editor',
    async run({ open }) {
      const it = await editor(open, null), good = plain('good.png', '50x40', 'red'), second = plain('second.png', '20x20', 'blue');
      const unread = 'This PNG file could not be read. It may be damaged.';
      await drop(it, broken('one.png'), broken('two.png'));
      await it.says(/^one\.png: .* two\.png: /); // not yet "Opening two.png…"
      assert.equal(await it.status(), `one.png: ${unread} two.png: ${unread}`);
      await drop(it, broken('broken.png'), good);
      await it.says(/^Loaded 50×40px.*broken/);
      assert.ok((await it.status()).endsWith(` broken.png: ${unread}`), await it.status());
      await it.menu('create');
      await it.click('[data-create-go]');
      await drop(it, broken('holiday.png'), good, { name: 'notes.xyz', mimeType: '', buffer: Buffer.from('hello') }, second);
      await it.says(/^Added/);
      const status = await it.status();
      assert.ok(status.startsWith(`Added good.png, second.png as 2 layers. holiday.png: ${unread} notes.xyz: XYZ files cannot be opened here.`), status);
      await it.session.close();
      const empty = await editor(open, null);
      await drop(empty, broken('broken.png'), good, second);
      await empty.says(/^Added/);
      assert.equal(await empty.status(), `Added second.png as a layer. broken.png: ${unread}`);
      assert.deepEqual(await empty.layers(), ['second', 'good']);
      empty.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'files that were dropped before another picture was opened or created are not added to it',
    async run({ open }) {
      // The first file is held back until the other picture is there.
      const init = () => {
        const { arrayBuffer } = Blob.prototype, held = new Promise((resolve) => { window.letGo = resolve; });
        const slow = (file) => file.name === 'slow.png' ? held : null;
        Blob.prototype.arrayBuffer = async function () { await slow(this); return arrayBuffer.call(this); };
        const { createImageBitmap: make } = window;
        window.createImageBitmap = async (source, ...more) => { await slow(source); return make(source, ...more); };
        const { decode } = HTMLImageElement.prototype;
        HTMLImageElement.prototype.decode = async function () { await (window.holding && held); return decode.call(this); };
      };
      const files = [plain('slow.png', '90x55', 'red'), plain('second.png', '20x20', 'blue')];
      const it = await editor(open, null, { init });
      await drop(it, ...files);
      await it.says(/^Opening slow/);
      await it.open(plain('chosen.png', '200x100', 'lime'));
      await it.page.evaluate(() => window.letGo());
      await it.says(/^Loaded 200×100px\..* slow\.png, second\.png were not opened, because another picture was opened in the meantime\.$/);
      assert.deepEqual([await it.layers(), await it.size()], [['chosen'], [200, 100]]);
      it.clean();
      await it.session.close();
      const other = await editor(open, null, { init });
      await drop(other, ...files);
      await other.says(/^Opening slow/);
      await other.menu('create');
      await other.click('[data-create-go]');
      await other.page.evaluate(() => window.letGo());
      await other.says(/^Created .* slow\.png, second\.png were not opened, because another picture was opened in the meantime\.$/);
      assert.deepEqual(await other.layers(), ['Untitled design']);
      other.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'a new size names the limit of the side that was too long, and 0 is not taken for a size',
    async run({ open }) {
      const it = await editor(open, plain('wide.png', '6000x300', 'red'));
      await resize(it, 6000, 5000);
      assert.equal(await it.status(), 'Document resized to 6000×4000. 6000×5000 was asked for, but the height can be at most 4000 pixels here.');
      await it.menu('undo');
      await resize(it, 9000, 300);
      assert.equal(await it.status(), 'The document stays at 6000×300. 9000×300 was asked for, but the width can be at most 6000 pixels here.');
      await resize(it, 0, 300);
      assert.deepEqual([await it.status(), await it.size()], ['The document stays at 6000×300. Width and height need at least 1 pixel.', [6000, 300]]);
      for (const width of ['0', '-5', '', '0.2']) {
        await it.menu('create');
        await it.set('[data-create-w]', width);
        await it.set('[data-create-h]', 300);
        await it.click('[data-create-go]');
        assert.deepEqual([await it.size(), await it.page.locator('[data-create-summary]').textContent(), await it.page.evaluate(() => 'createW' in document.activeElement.dataset)], [[6000, 300], 'Type a width and a height from 1 to 4000 pixels.', true], `"${width}"`);
      }
      await it.set('[data-create-w]', 1);
      assert.equal(await it.page.locator('[data-create-summary]').textContent(), '1 × 300 px');
      await it.click('[data-create-go]');
      assert.deepEqual(await it.size(), [1, 300]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'Brush, Gradient, Fill and Fill with fill color show the chosen color on a layer with an open effect',
    async run({ open }) {
      const it = await editor(open, plain('white.png', '300x200', 'white'));
      await it.zoom(100);
      for (const input of ['[data-fill-color]', '[data-brush-color]', '[data-grad-a]', '[data-grad-b]']) await it.set(input, '#ff0000', ['input']);
      const ways = {
        Brush: async () => { await it.tool('brush'); await it.drag([50, 50], [90, 50]); },
        Fill: async () => { await it.tool('bucket'); await it.tap([70, 50]); },
        Gradient: async () => { await it.tool('gradient'); await it.drag([50, 50], [90, 50]); },
        'Fill with fill color': async () => { await it.tool('sel-rect'); await it.drag([40, 40], [120, 120]); await it.click('[data-sel-fill]'); },
      };
      for (const [name, paint] of Object.entries(ways)) {
        await it.click('[data-effect="Invert"]');
        await paint();
        const out = await it.out();
        assert.deepEqual(out.at(70, 50), red, name);
        if (/^(?:Brush|Fill with)/.test(name)) assert.deepEqual(out.at(280, 180), [0, 0, 0, 255], `${name} leaves the effect elsewhere`);
        await it.menu('reset');
      }
      // Erasing changes no color, so the effect stays open.
      await it.click('[data-effect="Invert"]');
      await it.set('[data-adj="brightness"]', 50);
      await it.tool('eraser');
      await it.drag([50, 50], [90, 50]);
      assert.equal(await it.value('[data-adj="brightness"]'), '50');
      assert.deepEqual((await it.out()).at(70, 50), none);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'the effect Original changes only what is selected',
    async run({ open }) {
      const it = await editor(open, photo('400x300')), start = await it.out();
      await it.zoom(100);
      for (const how of ['[data-effect="Original"]', '[data-menu-action="clear-adjust"]']) {
        await it.click('[data-effect="Invert"]');
        const inverted = await it.out();
        await it.tool('sel-rect');
        await it.drag([0, 0], [100, 300]);
        await it.click(how);
        const { at } = await it.out();
        for (const x of [5, 99]) assert.deepEqual(at(x, 150), start.at(x, 150), `${how}: inside at ${x}`);
        for (const x of [100, 350]) assert.deepEqual(at(x, 150), inverted.at(x, 150), `${how}: outside at ${x}`);
        await it.menu('undo');
        looksLike(await it.out(), inverted, 'Undo', 0);
        await it.menu('reset');
      }
      // Without a selection, and with the one that the adjustment was made for, it is gone as a whole.
      await it.click('[data-effect="Sepia"]');
      await it.click('[data-effect="Original"]');
      looksLike(await it.out(), start, 'without a selection', 0);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'Transform makes turned text no smaller than 8, like other text',
    async run({ open }) {
      const it = await editor(open, plain('grey.png', '800x600', '#808080'));
      await it.zoom(100);
      await it.set('[data-text-value]', 'A long caption');
      for (const turns of [0, 1]) {
        await it.click('[data-add-text]');
        if (turns) await it.click('[data-layer-rot="90"]');
        await it.tool('transform');
        const [x, y, w, h] = await it.frame();
        await it.drag([x + w, y + h], [x + 1, y + 1]);
        assert.equal(await it.value('[data-prop-text-size]'), '8', `${turns} turns`);
        assert.equal((await steps(it)).at(-1), 'Transform layer');
      }
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'what works only on image layers says so everywhere, and the ends of the layer list are named',
    async run({ open }) {
      const it = await editor(open), text = 'This works on image layers. Select an image layer or add a blank layer.';
      await it.menu('sel-all');
      await it.click('[data-add-text]');
      for (const act of [() => it.menu('apply-adjust'), () => it.menu('clear-adjust'), () => it.click('[data-sel-copy]'), () => it.click('[data-sel-fill]'), () => it.click('[data-layer-flip="h"]'), () => it.click('[data-layer-clear]')]) {
        await it.menu('undo');
        await it.menu('redo');
        await act();
        assert.equal(await it.status(), text, String(act));
      }
      await it.menu('adjustments');
      const why = it.page.locator('[data-adjust-why]');
      assert.deepEqual([await why.isVisible(), await why.textContent()], [true, text]);
      await it.page.keyboard.press('Escape');
      await it.menu('forward');
      assert.equal(await it.status(), 'This layer is at the top already.');
      await it.click('[data-row]:last-child .layer-kind');
      assert.equal(await why.getAttribute('hidden'), '');
      await it.menu('backward');
      assert.equal(await it.status(), 'This layer is at the bottom already.');
      await it.session.close();
      const empty = await editor(open, null);
      for (const act of ['dup', 'del', 'forward', 'backward', 'apply-adjust', 'clear-adjust']) {
        await empty.menu('sel-none');
        await empty.menu(act);
        assert.equal(await empty.status(), 'Open an image first.', act);
      }
      empty.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'a stored project puts nothing into the page but its layers, and damaged layers are left out',
    async run({ open }) {
      const words = { str: 'Hi', x: 50, y: 40, size: 30, color: '#ff0000', font: 'serif', weight: '700' };
      const id = '1"><h1 class="from-file">Hello</h1><a href="http://example.test/">Open</a><i a="';
      const session = await open(), page = await session.openTool('word-counter');
      await page.evaluate(([words, id]) => {
        const layer = { x: 0, y: 0, opacity: 1, blend: 'source-over', visible: true, shape: null };
        localStorage.setItem('localkit:autosave-image', JSON.stringify({ doc: { w: 100, h: 80 }, activeId: id, layers: [
          { ...layer, id, name: 'Text: Hi', kind: 'text', text: words }, { ...layer, id, name: 'No picture', kind: 'raster', text: null }, { ...layer, id: 7, name: 'Second', kind: 'text', text: { ...words, y: 60, size: null, color: null } },
        ] }));
      }, [words, id]);
      await session.openTool('image-editor');
      await page.waitForFunction(() => /^Restored/.test(document.querySelector('.pixlr-editor > [role=status]')?.textContent));
      const seen = await page.evaluate(() => ({
        foreign: document.querySelectorAll('.from-file, [data-layer-list] a').length, names: [...document.querySelectorAll('[data-layer-name]')].map((input) => input.value),
        active: document.querySelector('.layer-row.is-active input').value, status: document.querySelector('.pixlr-editor > [role=status]').textContent, ids: [...document.querySelectorAll('[data-row]')].map((row) => /^\d+$/.test(row.dataset.row)),
      }));
      assert.deepEqual(seen, { foreign: 0, names: ['Second', 'Text: Hi'], active: 'Text: Hi', status: 'Restored your autosaved image. 1 layer is no longer stored.', ids: [true, true] });
    },
  },
  {
    tool: 'image-editor',
    name: 'the name of a text layer ends with a whole emoji',
    async run({ open }) {
      const it = await editor(open);
      await it.set('[data-text-value]', 'Summer holiday 26\u{1f3d6}\u{fe0f} beach');
      await it.click('[data-add-text]');
      assert.equal((await it.layers())[0], 'Text: Summer holiday 26\u{1f3d6}\u{fe0f}');
      await it.set('[data-prop-text]', 'Summer holiday 2\u{1f468}\u{200d}\u{1f469}\u{200d}\u{1f467}, together');
      assert.equal((await it.layers())[0], 'Text: Summer holiday 2\u{1f468}\u{200d}\u{1f469}\u{200d}\u{1f467},');
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'a collapsed Layer panel says so also after another layer was chosen',
    async run({ open }) {
      const it = await editor(open), toggle = it.page.locator('[data-layer-props] [data-dock-toggle]');
      await it.click('[data-add-text]');
      await toggle.click();
      await it.click('[data-row]:last-child .layer-kind');
      assert.deepEqual([await toggle.getAttribute('aria-expanded'), await it.page.locator('[data-prop-opacity]').isVisible()], ['false', false]);
      await toggle.click();
      assert.deepEqual([await toggle.getAttribute('aria-expanded'), await it.page.locator('[data-prop-opacity]').isVisible()], ['true', true]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'the message after an export gives the size that the file has',
    async run({ open }) {
      const it = await editor(open, plain('long.png', '16384x40', 'red'));
      const file = await exported(it, 'image/webp');
      assert.equal(magickSays(file, '%wx%h', 'webp')[0], '16383x40');
      assert.match(await it.status(), /^Exported 16383×40 WEBP\. The picture was reduced from 16384×40, because /);
      await exported(it, 'image/png');
      assert.equal(await it.status(), 'Exported 16384×40 PNG.');
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'the Picker leaves the colors alone where the picture is transparent',
    async run({ open }) {
      const it = await editor(open, png('half.png', '-size', '100x100', 'xc:none', '-fill', 'rgba(0,0,255,0.5)', '-draw', 'rectangle 0,0 49,99'));
      await it.set('[data-brush-color]', '#12ab34', ['input']);
      await it.tool('eyedropper');
      await it.tap([80, 50]);
      assert.deepEqual([await it.status(), await it.value('[data-brush-color]')], ['This spot is transparent, so there is no color to pick.', '#12ab34']);
      await it.tap([20, 50]);
      assert.deepEqual([await it.status(), await it.value('[data-brush-color]')], ['Picked #0000ff.', '#0000ff']);
      it.clean();
    },
  },
];
