// Image Editor: rotating, filters, clone and healing, crop, zoom, large photos and adding pictures. Results are compared
// with ImageMagick. Most checks use the picture of image-editor-page.mjs: white, 400 × 300, with a red and a blue square.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { blocks, blue, editor, near, plain, png, red, white } from '../image-editor-page.mjs';

const lime = [0, 255, 0, 255], yellow = [255, 255, 0, 255];
const seeded = ['-seed', '7'];
// Colors of every kind, without two equal rows or columns
const photo = (size) => png('photo.png', ...seeded, '-size', size, 'plasma:tomato-steelblue', '-attenuate', '0.3', '+noise', 'Gaussian', '-alpha', 'off', '-depth', '8');
const magick = (file, ...steps) => execFileSync('magick', ['png:-', ...steps, '-depth', '8', 'rgba:-'], { input: file.buffer, timeout: 30000, maxBuffer: 1 << 27 });
const ramp = () => png('ramp.png', '-size', '256x40', '-define', 'gradient:direction=East', 'gradient:black-white');
// The largest difference between two pictures in bytes, and how many bytes differ by more than `room`
const compare = (actual, expected, room = 0) => {
  assert.equal(actual.length, expected.length);
  let [most, count] = [0, 0];
  for (let i = 0; i < actual.length; i++) { const by = Math.abs(actual[i] - expected[i]); if (by > most) most = by; if (by > room) count++; }
  return { most, count };
};
const same = (out, expected, about, room = 0) => { const { most, count } = compare(out.bytes, expected, room); assert.equal(count, 0, `${about}: ${count} values differ, by up to ${most}`); };
const view = (it) => it.page.evaluate(() => {
  const wrap = document.querySelector('[data-stage-wrap]'), stage = document.querySelector('[data-stage]').getBoundingClientRect();
  return { scale: stage.width / document.querySelector('[data-stage]').width, wide: stage.width, high: stage.height, scrolls: wrap.scrollWidth > wrap.clientWidth || wrap.scrollHeight > wrap.clientHeight, text: document.querySelector('[data-zoom-pct]').textContent, slider: document.querySelector('[data-zoom-slider]').value };
});
const source = async (it, point) => {
  await it.page.keyboard.down('Alt');
  await it.tap(point);
  await it.page.keyboard.up('Alt');
};

export const checks = [
  {
    tool: 'image-editor',
    name: 'LK-027 Rotate turns a picture with one layer as a whole, like ImageMagick',
    async run({ open }) {
      const file = photo('241x150'), it = await editor(open, file);
      await it.click('[data-layer-rot="90"]');
      let out = await it.out();
      assert.deepEqual([out.width, out.height], [150, 241]);
      same(out, magick(file, '-rotate', '90'), 'to the right');
      assert.deepEqual([await it.value('[data-doc-width]'), await it.value('[data-doc-height]')], ['150', '241']);
      assert.deepEqual((await it.history()).steps, ['Open image', 'Rotate picture']);
      await it.click('[data-layer-rot="-90"]');
      out = await it.out();
      same(out, magick(file), 'and back');
      await it.click('[data-layer-rot="-90"]');
      same(await it.out(), magick(file, '-rotate', '270'), 'to the left');
      await it.menu('undo');
      assert.deepEqual(await it.size(), [241, 150]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-027 with several layers a layer turns by itself, and the Image menu turns the whole picture',
    async run({ open }) {
      const it = await editor(open);
      const turned = async (steps, about, room = 1) => {
        const before = await it.out();
        const wanted = execFileSync('magick', ['-size', `${before.width}x${before.height}`, '-depth', '8', 'rgba:-', '-rotate', String(steps * 90), 'rgba:-'], { input: before.bytes, maxBuffer: 1 << 27 });
        await it.menu(steps === 1 ? 'rotate-right' : 'rotate-left');
        same(await it.out(), wanted, about, room);
      };
      await it.zoom(100);
      // A layer that lies partly outside, with a selection
      await it.page.locator('[data-add-image-file]').setInputFiles(plain('bar.png', '120x40', 'lime'));
      await it.says(/^Added bar\.png/);
      await it.set('[data-prop-x]', 340);
      await it.set('[data-prop-y]', 20);
      await turned(1, 'pictures');
      await it.menu('undo');
      await it.click('[data-layer-rot="90"]');
      assert.deepEqual([await it.size(), await it.frame()], [[400, 300], [380, -20, 40, 120]]);
      await it.click('[data-layer-rot="-90"]');
      assert.deepEqual(await it.frame(), [340, 20, 120, 40]);
      await it.click('[data-lock-btn]');
      await it.click('[data-layer-rot="90"]');
      assert.deepEqual([await it.frame(), await it.status()], [[340, 20, 120, 40], 'Layer is locked in position. Unlock it to rotate.']);
      // Shapes and lines in both directions
      await it.tool('rect');
      await it.drag([20, 200], [140, 260]);
      await it.tool('line');
      await it.drag([300, 280], [380, 210]);
      // They are drawn anew, so their smooth edges can come out a little different.
      await turned(1, 'rectangle and line', 40);
      await turned(3, 'back', 40);
      // The selection turns with the picture.
      await it.tool('sel-rect');
      await it.drag([10, 20], [60, 100]);
      await it.menu('rotate-right');
      await it.menu('add-blank');
      await it.set('[data-fill-color]', '#00ffff', ['input']);
      await it.click('[data-sel-fill]');
      assert.deepEqual((await it.out()).box(([r, g, b]) => r === 0 && g === 255 && b === 255), [200, 10, 80, 50]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-027 text turns with the picture and can still be edited, scaled and reloaded',
    async run({ open }) {
      const it = await editor(open, plain('gray.png', '300x200', '#808080'));
      await it.zoom(100);
      await it.click('[data-add-text]');
      await it.set('[data-prop-text]', 'Long word');
      await it.set('[data-prop-text-color]', '#ffffff');
      await it.set('[data-prop-text-size]', 30);
      await it.set('[data-prop-x]', 120);
      await it.set('[data-prop-y]', 50);
      const [x, y, w, h] = await it.frame(), inked = ([r]) => r > 200;
      const [left, top, wide, high] = (await it.out()).box(inked);
      await it.menu('rotate-right');
      assert.deepEqual(await it.size(), [200, 300]);
      near(await it.frame(), [200 - y - h, x, h, w], 1);
      near((await it.out()).box(inked), [200 - top - high, left, high, wide], 1, 'the letters');
      await it.set('[data-prop-text]', 'Long word, longer');
      const longer = (await it.out()).box(inked);
      assert.ok(longer[3] > high + 60 && longer[2] < 45, `new letters go on downwards: ${longer}`);
      await it.menu('rotate-right');
      const over = await it.out();
      await it.menu('rotate-right');
      await it.menu('rotate-right');
      assert.deepEqual(await it.size(), [300, 200]);
      const upright = (await it.out()).box(inked);
      near(over.box(inked), [300 - upright[0] - upright[2], 200 - upright[1] - upright[3], upright[2], upright[3]], 1, 'upside down');
      await it.menu('undo');
      // The autosave keeps the direction.
      const before = await it.out();
      await it.page.waitForTimeout(2500);
      await it.page.reload();
      await it.says(/^Restored/);
      same(await it.out(), before.bytes, 'after a reload');
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-028 LK-293 Sharpen, Emboss and Posterize give what ImageMagick gives',
    async run({ open }) {
      const file = photo('211x160'), it = await editor(open, file);
      const kernel = (numbers) => ['-virtual-pixel', 'edge', '-define', 'convolve:scale=1', '-morphology', 'Correlate', `3x3:${numbers}`];
      const tests = {
        sharpen: kernel('0,-1,0,-1,5,-1,0,-1,0'), emboss: kernel('-2,-1,0,-1,1,1,0,1,2'), posterize: ['+dither', '-posterize', '5'],
      };
      for (const [name, steps] of Object.entries(tests)) {
        await it.click(`[data-pixel-op="${name}"]`);
        same(await it.out(), magick(file, ...steps), name, 1);
        await it.menu('undo');
      }
      await it.open(ramp());
      await it.click('[data-pixel-op="posterize"]');
      const out = await it.out();
      assert.deepEqual([...new Set(Array.from({ length: 256 }, (_, x) => out.at(x, 20)[0]))], [0, 64, 128, 191, 255]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-029 Clone paints without gaps from the chosen place, at every zoom',
    async run({ open }) {
      const file = photo('400x300'), it = await editor(open, file), original = magick(file);
      const pixel = (x, y) => [...original.subarray((y * 400 + x) * 4, (y * 400 + x) * 4 + 4)];
      await it.tool('clone');
      await it.set('[data-brush-size]', 24, ['input']);
      for (const zoom of [100, 33, 250]) {
        await it.zoom(zoom);
        await it.page.evaluate(() => document.querySelector('[data-stage-wrap]').scrollTo(0, 0));
        await source(it, [40.5, 40.5]);
        // A single quick movement: the browser reports only its two ends.
        const [from, to] = await it.places([[60.5, 90.5], [200.5, 110.5]]);
        await it.page.mouse.move(...from);
        await it.page.mouse.down();
        await it.page.mouse.move(...to);
        await it.page.mouse.up();
        const out = await it.out(), room = zoom < 100 ? 2 : 0;
        // At 33 percent one pixel of the screen is three of the picture, so the copy may lie next to the exact place.
        const [dx, dy] = [-room, -1, 0, 1, room].flatMap((x) => [-room, -1, 0, 1, room].map((y) => [x, y])).find(([x, y]) => out.at(130, 100).join() === pixel(130 - 20 + x, 100 - 50 + y).join()) || [];
        assert.ok(Math.abs(dx) <= room && Math.abs(dy) <= room, `zoom ${zoom}: the copy is ${dx}, ${dy} away from its place`);
        for (let x = 60; x <= 200; x += 5) {
          const y = Math.round(90 + (x - 60) / 7);
          for (const down of [-8, 0, 8]) assert.deepEqual(out.at(x, y + down), pixel(x - 20 + dx, y + down - 50 + dy), `zoom ${zoom} at ${x},${y + down}`);
        }
        assert.deepEqual([out.at(130, 130), out.at(40, 40)], [pixel(130, 130), pixel(40, 40)], 'the rest stays');
        await it.menu('undo');
        same(await it.out(), original, 'undo');
      }
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-029 Heal takes the texture of the source and the color and light around the spot',
    async run({ open }) {
      // A soft gradient with a black blot at the left, and stripes on dark ground at the right
      const it = await editor(open, png('skin.png', '-size', '400x300', 'xc:#d09070', '-fill', '#101010', '-draw', 'circle 100,150 112,150', '-fill', '#304050', '-draw', 'rectangle 250,0 399,299', '-fill', '#405060', ...Array.from({ length: 30 }, (_, i) => ['-draw', `rectangle 250,${i * 10} 399,${i * 10 + 4}`]).flat()));
      await it.zoom(100);
      await it.tool('heal');
      await it.set('[data-brush-size]', 40, ['input']);
      await source(it, [320, 150]);
      await it.drag([100, 150], [104, 150]);
      const out = await it.out(), ground = [208, 144, 112];
      assert.deepEqual((await it.history()).steps, ['Open image', 'Healing brush']);
      const rows = Array.from({ length: 20 }, (_, i) => out.at(100, 140 + i)[0]);
      assert.ok(Math.max(...rows) - Math.min(...rows) >= 13, `the stripes of the source are there: ${rows}`);
      for (let y = 138; y < 162; y++) for (let x = 88; x < 116; x++) near(out.at(x, y).slice(0, 3), ground, 24, `the blot is gone at ${x},${y}:`);
      near(out.at(100, 180), [...ground, 255], 0);
      await it.menu('undo');
      near((await it.out()).at(100, 150), [16, 16, 16, 255], 0);
      // From even ground the blot disappears without a trace, also on a shaded wall.
      await it.open(png('wall.png', '-size', '400x300', '-define', 'gradient:direction=East', 'gradient:#404850-#e0d8d0', '-fill', '#ff0000', '-draw', 'circle 200,150 210,150'));
      await it.tool('heal');
      await source(it, [320, 60]);
      await it.drag([196, 150], [204, 150]);
      const healed = await it.out();
      for (let x = 180; x < 221; x += 4) near(healed.at(x, 150), healed.at(x, 250), 3, `at ${x}`);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-029 a click with Brush, Eraser or Clone paints a dot',
    async run({ open }) {
      const it = await editor(open);
      await it.zoom(100);
      await it.set('[data-brush-size]', 40, ['input']);
      for (const [tool, color] of [['brush', [211, 245, 120, 255]], ['eraser', [0, 0, 0, 0]], ['clone', red]]) {
        await it.tool(tool);
        if (tool === 'clone') await source(it, [100, 100]);
        await it.tap([350, 250]);
        const out = await it.out();
        assert.deepEqual([out.at(350, 250), out.at(364, 260), out.at(368, 266)], [color, color, white], tool);
        assert.equal((await it.history()).steps.length, 2);
        await it.menu('undo');
      }
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-029 Clone and Heal work without an Alt key and only inside the selection',
    async run({ open }) {
      const it = await editor(open);
      const { page } = it;
      await it.zoom(100);
      const pressed = () => page.locator('[data-clone-pick]').getAttribute('aria-pressed');
      assert.equal(await page.locator('[data-clone-pick]').isVisible(), false);
      await it.tool('clone');
      assert.equal(await page.locator('[data-clone-pick]').isVisible(), true);
      assert.equal(await pressed(), 'true');
      await it.set('[data-brush-size]', 40, ['input']);
      await it.tap([100, 100]);
      assert.deepEqual([await pressed(), (await it.history()).steps.length], ['false', 1]);
      await it.tap([350, 250]);
      await page.locator('[data-clone-pick]').click();
      assert.equal(await pressed(), 'true');
      await it.tap([250, 150]);
      await it.tap([50, 250]);
      let out = await it.out();
      assert.deepEqual([out.at(350, 250), out.at(50, 250), out.at(362, 250), out.at(380, 250)], [red, blue, red, white]);
      // Only the selected half of a dab
      await it.tool('sel-rect');
      await it.drag([0, 0], [350, 60]);
      for (const tool of ['clone', 'heal']) {
        await it.tool(tool);
        await source(it, [250, 150]);
        await it.tap([350, 30]);
        out = await it.out();
        assert.deepEqual(out.at(352, 30), white, tool);
        if (tool === 'clone') assert.deepEqual(out.at(345, 30), blue);
        await it.menu('undo');
      }
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-032 the crop frame stays after the button is released, and the size is a whole number at every zoom',
    async run({ open }) {
      const it = await editor(open);
      const { page } = it;
      for (const zoom of [100, 33, 250]) {
        await it.zoom(zoom);
        await page.evaluate(() => document.querySelector('[data-stage-wrap]').scrollTo(0, 0));
        await it.tool('crop');
        await it.drag([90, 60], [200, 160]);
        const button = await page.locator('[data-apply-crop]').boundingBox();
        await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2, { steps: 8 });
        await page.mouse.down();
        await page.mouse.up();
        const [w, h] = await it.size(), room = zoom < 100 ? 3 : zoom > 100 ? 1 : 0;
        near([w, h], [110, 100], room, `zoom ${zoom}:`);
        assert.equal(await it.status(), `Document cropped to ${w}×${h}.`);
        assert.deepEqual([await it.value('[data-doc-width]'), await it.value('[data-doc-height]')], [String(w), String(h)]);
        await it.menu('undo');
        assert.deepEqual(await it.size(), [400, 300]);
      }
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-033 a photo of 12 megapixels stays as large as it is',
    timeout: 120000,
    async run({ open }) {
      const it = await editor(open, png('photo.png', '-size', '4000x3000', 'xc:white', '-fill', 'red', '-draw', 'point 3999,2999', '-draw', 'point 1001,777', '-draw', 'point 0,0'));
      assert.deepEqual(await it.size(), [4000, 3000]);
      assert.match(await it.status(), /^Loaded 4000×3000px\. /);
      // The brush can be as large as it was in the reduced photo.
      assert.equal(await it.page.locator('[data-brush-size]').getAttribute('max'), '160');
      const sizes = await it.page.evaluate(async () => {
        document.querySelector('[data-export]').click();
        const holder = document.querySelector('[data-export-link]');
        while (!holder.querySelector('a')) await new Promise((resolve) => setTimeout(resolve, 50));
        const bitmap = await createImageBitmap(await (await fetch(holder.querySelector('a').href)).blob());
        const ctx = new OffscreenCanvas(4000, 3000).getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        return [bitmap.width, bitmap.height, ...[[0, 0], [1001, 777], [3999, 2999], [1002, 777]].map((at) => ctx.getImageData(...at, 1, 1).data.join())];
      });
      assert.deepEqual(sizes, [4000, 3000, red.join(), red.join(), red.join(), white.join()]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-033 a large photo is stored without holding up the page, and comes back in full size',
    timeout: 120000,
    async run({ open }) {
      const it = await editor(open, null, { init: () => {
        const { toBlob } = HTMLCanvasElement.prototype;
        window.onPage = 0;
        HTMLCanvasElement.prototype.toBlob = function (...values) { window.onPage = Math.max(window.onPage, this.width * this.height); return toBlob.apply(this, values); };
      } });
      await it.open(png('large.png', ...seeded, '-size', '480x360', 'plasma:tomato-steelblue', '-scale', '500%', '-alpha', 'off', '-depth', '8'));
      await it.tool('brush');
      await it.drag([300, 300], [2000, 1500]);
      const looks = () => it.page.evaluate(() => {
        const stage = document.querySelector('[data-stage]'), words = new Int32Array(stage.getContext('2d').getImageData(0, 0, stage.width, stage.height).data.buffer);
        return [stage.width, stage.height, words.reduce((hash, word) => Math.imul(hash, 31) + word | 0, 7)].join();
      });
      const before = await looks();
      await it.page.waitForTimeout(7000);
      assert.equal(await it.page.evaluate(() => window.onPage), 0, 'pixels that are encoded on the thread of the page');
      await it.page.reload();
      await it.says(/^Restored/);
      assert.equal(await looks(), before);
      assert.match(before, /^2400,1800,/);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-033 a picture that is too large is reduced, and both sizes are shown',
    timeout: 120000,
    async run({ open }) {
      // A phone, which opens up to 16 megapixels
      const it = await editor(open, null, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true }, init: () => Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => 2 }) });
      await it.page.locator('[data-open]').setInputFiles(plain('large.png', '6000x4000', 'red'));
      await it.page.waitForFunction(() => /^Loaded/.test(document.querySelector('.pixlr-editor > [role=status]').textContent), null, { timeout: 60000 });
      assert.match(await it.status(), /^Loaded 5017×3344px, reduced from 6000×4000px, because /);
      assert.deepEqual(await it.size(), [5017, 3344]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-293 filters keep the colors at the edge of a cut-out picture and work on large areas in strips',
    async run({ open }) {
      const disc = png('disc.png', '-size', '60x1300', 'xc:none', '-fill', '#c86432', '-draw', 'rectangle 10,10 49,1289');
      const it = await editor(open, disc);
      for (const name of ['sharpen', 'emboss']) {
        await it.click(`[data-pixel-op="${name}"]`);
        const out = await it.out();
        for (const [x, y] of [[10, 10], [49, 700], [30, 511], [30, 512], [30, 1289]]) assert.deepEqual(out.at(x, y), [200, 100, 50, 255], `${name} at ${x},${y}`);
        assert.equal(out.at(5, 5)[3], 0);
      }
      const file = photo('90x1300');
      await it.open(file);
      await it.click('[data-pixel-op="emboss"]');
      same(await it.out(), magick(file, '-virtual-pixel', 'edge', '-define', 'convolve:scale=1', '-morphology', 'Correlate', '3x3:-2,-1,0,-1,1,1,0,1,2'), 'emboss over several strips', 1);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-299 LK-723 a picture that is added is whole, and in an empty editor it is opened',
    async run({ open }) {
      const it = await editor(open, plain('ground.png', '1000x500', 'red'));
      const square = png('square.png', '-size', '1000x1000', 'xc:yellow', '-fill', 'blue', '-draw', 'rectangle 0,0 999,99', '-fill', 'lime', '-draw', 'rectangle 0,900 999,999');
      await it.page.locator('[data-add-image-file]').setInputFiles(square);
      await it.says(/^Added square\.png as a layer\. square\.png was reduced from 1000×1000 to 500×500 to fit into the picture\./);
      const out = await it.out();
      for (const [y, color] of [[2, blue], [250, yellow], [497, lime]]) near(out.at(500, y), color, 2, `row ${y}`);
      assert.deepEqual([out.at(240, 250), out.at(760, 250)], [red, red]);
      // A smaller one keeps its size.
      await it.page.locator('[data-add-image-file]').setInputFiles(plain('small.png', '100x60', 'lime'));
      await it.says(/^Added small\.png as a layer\.$/);
      assert.deepEqual(await it.frame(), [450, 220, 100, 60]);
      const empty = await editor(open, null);
      await empty.page.locator('[data-add-image-file]').setInputFiles(blocks());
      await empty.says(/^Loaded 400×300px/);
      assert.deepEqual(await empty.layers(), ['blocks']);
      it.clean();
      empty.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-709 a half transparent shape has one color in its outline',
    async run({ open }) {
      const it = await editor(open, plain('gray.png', '400x300', '#808080'));
      await it.zoom(100);
      await it.set('[data-shape-width]', 40);
      for (const tool of ['rect', 'ellipse']) {
        await it.tool(tool);
        await it.drag([100, 100], [300, 200]);
        await it.set('[data-prop-opacity]', 50);
        const out = await it.out();
        near(out.at(90, 150), [192, 192, 192, 255], 1, tool);
        near(out.at(110, 150), [192, 192, 192, 255], 1, tool);
        near(out.at(200, 150), [94, 129, 187, 255], 2, tool);
        assert.deepEqual(await it.shown([110, 150]), [out.at(110, 150)], 'the canvas shows the same');
        await it.menu('del');
      }
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-710 painting with a selection does not read the whole picture for every movement',
    async run({ open }) {
      const it = await editor(open, plain('white.png', '2000x1500', 'white'));
      await it.menu('sel-all');
      await it.tool('brush');
      const counted = await it.page.evaluate(async ([from, to]) => {
        const stage = document.querySelector('[data-stage]'), { getImageData } = CanvasRenderingContext2D.prototype;
        let read = 0;
        CanvasRenderingContext2D.prototype.getImageData = function (x, y, w, h) { read += w * h; return getImageData.apply(this, arguments); };
        const send = (type, i) => stage.dispatchEvent(new PointerEvent(type, { pointerId: 1, isPrimary: true, bubbles: true, button: type === 'pointerdown' ? 0 : -1, buttons: 1, clientX: from[0] + (to[0] - from[0]) * i / 20, clientY: from[1] + (to[1] - from[1]) * i / 20 }));
        send('pointerdown', 0);
        read = 0;
        for (let i = 1; i <= 20; i++) { send('pointermove', i); await new Promise(requestAnimationFrame); }
        const during = read / 20;
        send('pointerup', 20);
        CanvasRenderingContext2D.prototype.getImageData = getImageData;
        return during;
      }, await it.places([[300, 300], [900, 700]]));
      assert.ok(counted < 100000, `${counted} pixels are read for each movement`);
      near((await it.out()).at(600, 500), [211, 245, 120, 255]);
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-711 Zoom to fit shows the whole picture, and the zoom goes on from there',
    async run({ open }) {
      const it = await editor(open, plain('tall.png', '600x1800', 'red'), { viewport: { width: 1500, height: 900 } });
      const fits = async (about) => {
        await it.menu('zoom-fit');
        const now = await view(it);
        assert.equal(now.scrolls, false, `${about} needs no scrolling`);
        const [w, h] = await it.page.evaluate(() => { const { clientWidth } = document.querySelector('[data-stage-wrap]'); return [clientWidth - 20, innerHeight * 0.74 - 22]; });
        assert.ok(Math.abs(now.wide - w) < 2 || Math.abs(now.high - h) < 2, `${about} is as large as possible: ${now.wide} × ${now.high} in ${w} × ${h}`);
        assert.equal(now.text, `Fit, ${Math.round(now.scale * 100)}%`);
        return now;
      };
      let now = await fits('a tall picture');
      const { scale } = now;
      await it.click('[data-nav-step="1"]');
      now = await view(it);
      assert.ok(now.scale > scale && now.scale <= scale + 0.25, `${now.scale} after ${scale}`);
      assert.equal(now.text, Math.round(now.scale * 100) + '%');
      assert.equal(now.slider, String(Math.round(now.scale * 100)));
      await it.click('[data-nav-step="-1"]');
      assert.ok((await view(it)).scale < now.scale);
      for (const size of ['2000x1500', '20x10', '1600x40', '40x1600']) { await it.open(plain('p.png', size, 'blue')); await fits(size); }
      // Rotating fits the picture again.
      await it.menu('rotate-right');
      assert.equal((await view(it)).scrolls, false);
      // What is in the middle of the panel stays there.
      await it.open(blocks());
      await it.zoom(400);
      await it.page.evaluate(() => { const wrap = document.querySelector('[data-stage-wrap]'); wrap.scrollLeft = 350; wrap.scrollTop = 300; });
      const middle = () => it.page.evaluate(() => { const wrap = document.querySelector('[data-stage-wrap]').getBoundingClientRect(), stage = document.querySelector('[data-stage]'), box = stage.getBoundingClientRect(); return [(wrap.x + wrap.width / 2 - box.x) * stage.width / box.width, (wrap.y + wrap.height / 2 - box.y) * stage.height / box.height]; });
      const before = await middle();
      await it.zoom(300);
      near(await middle(), before, 1.5, 'the middle');
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-718 LK-719 Picker, Fill and Wand use the pixel under the pointer, and tolerance 0 means one color',
    async run({ open }) {
      const it = await editor(open, png('two.png', '-size', '20x10', 'xc:blue', '-fill', 'red', '-draw', 'rectangle 0,0 9,9'));
      for (const zoom of [400, 'fit']) {
        if (zoom === 'fit') await it.menu('zoom-fit'); else await it.zoom(zoom);
        await it.tool('eyedropper');
        for (const [x, color] of [[9.1, '#ff0000'], [9.6, '#ff0000'], [9.9, '#ff0000'], [10.1, '#0000ff'], [19.9, '#0000ff'], [0.1, '#ff0000']]) {
          await it.tap([x, 5.8]);
          assert.equal(await it.value('[data-fill-color]'), color, `at ${x}, zoom ${zoom}`);
        }
      }
      await it.set('[data-fill-color]', '#00ff00', ['input']);
      await it.tool('bucket');
      await it.tap([9.7, 9.9]);
      let out = await it.out();
      assert.deepEqual([out.at(3, 5), out.at(9, 5), out.at(10, 5)], [lime, lime, blue]);
      await it.open(ramp());
      await it.zoom(200);
      const columns = async () => { const now = await it.out(); return Array.from({ length: 256 }, (_, x) => x).filter((x) => now.at(x, 20).join() === lime.join()); };
      for (const [tolerance, wanted] of [[0, 1], [1, 3], ['', 81]]) {
        await it.set('[data-tolerance]', tolerance, ['input']);
        await it.tool('bucket');
        await it.tap([100.7, 20.7]);
        const filled = await columns();
        assert.equal(filled.length, wanted, `Fill with tolerance "${tolerance}"`);
        await it.menu('undo');
        await it.tool('wand');
        await it.tap([100.7, 20.7]);
        await it.click('[data-sel-fill]');
        assert.deepEqual(await columns(), filled, `Wand with tolerance "${tolerance}"`);
        await it.menu('undo');
        await it.menu('sel-none');
      }
      it.clean();
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-711 on a phone the dialogs cover the window and the picture fits',
    async run({ open }) {
      const it = await editor(open, blocks(), { viewport: { width: 390, height: 844 } });
      assert.equal((await view(it)).scrolls, false);
      for (const [action, button] of [['export', '[data-export]'], ['canvas-size', '[data-doc-resize]'], ['adjustments', '[data-adj="brightness"]'], ['create', '[data-create-close]']]) {
        await it.menu(action);
        const box = await it.page.locator(button).boundingBox();
        assert.ok(box && box.y >= 0 && box.y + box.height <= 844, `${action}: ${JSON.stringify(box)}`);
        await it.page.keyboard.press('Escape');
      }
      it.clean();
    },
  },
];
