import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { group, layer, layerRecords, makePsd } from '../psd-samples.mjs';

const [red, green, blue, white] = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]];
const opaque = (color) => [...color, 255];
const magick = (args, input) => execFileSync('magick', args, { input, timeout: 240000, maxBuffer: 1 << 26 });
const pixels = (bytes, source = '-') => {
  const [width, height] = magick(['identify', '-format', '%w %h\n', source], bytes).toString().split(/\s+/).map(Number);
  const data = magick([source, '-alpha', 'set', '-colorspace', 'sRGB', '-depth', '8', 'rgba:-'], bytes);
  return { width, height, data, at: (x, y) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)] };
};
const near = (actual, expected, room = 1) =>
  assert.ok(actual.every((value, i) => Math.abs(value - expected[i]) <= room), `${actual} instead of ${expected}`);
const samePicture = (a, b, room = 2) => {
  assert.deepEqual([a.width, a.height], [b.width, b.height]);
  for (let i = 0; i < a.data.length; i += 4) {
    const far = Math.max(...[0, 1, 2].map((c) => Math.abs(a.data[i + c] * a.data[i + 3] - b.data[i + c] * b.data[i + 3]) / 255), Math.abs(a.data[i + 3] - b.data[i + 3]));
    assert.ok(far <= room, `pixel ${(i / 4) % a.width},${Math.floor(i / 4 / a.width)}: ${[...a.data.subarray(i, i + 4)]} instead of ${[...b.data.subarray(i, i + 4)]}`);
  }
};
const psdFile = (options, name = 'sample.psd') => ({ name, mimeType: 'image/vnd.adobe.photoshop', buffer: makePsd(options) });
const statusText = (page) => page.evaluate(() => document.querySelector('.pixlr-editor > [role=status]').textContent);

async function openInEditor(session, file) {
  const page = await session.openTool('image-editor');
  await page.waitForSelector('[data-open]', { state: 'attached' });
  await page.locator('[data-open]').setInputFiles(file);
  await page.waitForFunction(() => /^Loaded|could not|not a|cannot|no readable/i.test(document.querySelector('.pixlr-editor > [role=status]').textContent));
  assert.match(await statusText(page), /^Loaded/);
  return page;
}
async function exportFrom(page, format = 'image/png') {
  const base64 = await page.evaluate(async (format) => {
    const holder = document.querySelector('[data-export-link]');
    holder.replaceChildren();
    document.querySelector('[data-format]').value = format;
    document.querySelector('[data-export]').click();
    for (let i = 0; i < 1200 && !holder.querySelector('a'); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    const bytes = new Uint8Array(await (await fetch(holder.querySelector('a').href)).arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
  }, format);
  return Buffer.from(base64, 'base64');
}
// Layers as the panel lists them, from bottom to top.
const listed = (page) =>
  page.evaluate(() => [...document.querySelectorAll('[data-layer-list] [data-row]')].reverse().map((row) => row.querySelector('[data-layer-name]').value + (/Hidden/.test(row.textContent) ? ' (hidden)' : '')));
const press = (page, layerName, part) =>
  page.evaluate(([layerName, part]) => {
    const row = [...document.querySelectorAll('[data-layer-list] [data-row]')].find((node) => node.querySelector('[data-layer-name]').value === layerName);
    row.querySelector(part).click();
  }, [layerName, part]);
const setValue = (page, selector, value) =>
  page.evaluate(([selector, value]) => {
    const input = document.querySelector(selector);
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, [selector, value]);
const solid = (width, height, color) => ({ width, height, data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => opaque(color)[i % 4]) });
// Text, gradients and paths need long records, so these files come from ag-psd's writer.
async function writtenPsd(children, { real = true, picture = solid(100, 80, white) } = {}) {
  const { writePsdUint8Array } = await import('ag-psd'), versionInfo = { hasRealMergedData: real, writerName: 'a', readerName: 'a', fileVersion: 1 };
  return { name: 'sample.psd', mimeType: '', buffer: Buffer.from(writePsdUint8Array({ ...size, ...(picture ? { imageData: picture } : {}), imageResources: { versionInfo }, children }, { generateThumbnail: false })) };
}
const title = { name: 'Title', text: { text: 'Hello', transform: [1, 0, 0, 1, 10, 30], style: { font: { name: 'ArialMT' }, fontSize: 20 } } };
const size = { width: 100, height: 80 };
const stack = [layer('back', [0, 0, 100, 80], red), layer('middle', [20, 20, 60, 40], green), layer('top', [40, 30, 20, 20], blue)];
const stackPicture = (x, y) => (x >= 40 && x < 60 && y >= 30 && y < 50 ? blue : x >= 20 && x < 80 && y >= 20 && y < 60 ? green : red);
const checkStack = (picture) => {
  near(picture.at(5, 5), opaque(red));
  near(picture.at(25, 25), opaque(green));
  near(picture.at(50, 40), opaque(blue));
};

export const checks = [
  {
    tool: 'image-editor',
    name: 'LK-034 opens the layers of a PSD in the right order',
    async run({ open }) {
      const page = await openInEditor(await open({ plainHttp: true }), psdFile({ ...size, layers: stack, merged: stackPicture }));
      assert.deepEqual(await listed(page), ['back', 'middle', 'top']);
      checkStack(pixels(await exportFrom(page)));
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-034 LK-036 writes the layers and the merged picture as other programs expect them',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const page = await openInEditor(session, { name: 'photo.png', mimeType: 'image/png', buffer: magick(['-size', '100x80', 'gradient:#204080-#e0c090', 'png:-']) });
      await page.locator('[data-add-image-file]').setInputFiles({ name: 'badge.png', mimeType: 'image/png', buffer: magick(['-size', '100x80', 'xc:none', '-fill', 'blue', '-draw', 'rectangle 30,20 59,49', 'png:-']) });
      await page.waitForFunction(() => document.querySelectorAll('[data-layer-list] [data-row]').length === 2);
      await setValue(page, '[data-prop-opacity]', '60');
      await setValue(page, '[data-prop-blend]', 'multiply');
      await page.evaluate(() => document.querySelector('[data-add-blank]').click());
      await press(page, 'Layer 3', '[data-layer-vis]');
      const [psd, png] = [await exportFrom(page, 'psd'), pixels(await exportFrom(page))];
      assert.deepEqual(layerRecords(psd), [
        { name: 'photo', box: [0, 0, 100, 80], blend: 'norm', opacity: 255, hidden: false },
        { name: 'badge', box: [30, 20, 30, 30], blend: 'mul ', opacity: 153, hidden: false },
        { name: 'Layer 3', box: [0, 0, 0, 0], blend: 'norm', opacity: 255, hidden: true },
      ]);
      samePicture(pixels(psd, 'psd:-[0]'), png);
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-036 keeps transparency in the merged picture',
    async run({ open }) {
      const buffer = magick(['-size', '60x40', 'xc:none', '-fill', '#c81e3c80', '-draw', 'rectangle 10,10 39,29', 'png:-']);
      const page = await openInEditor(await open(), { name: 'glass.png', mimeType: 'image/png', buffer });
      samePicture(pixels(await exportFrom(page, 'psd'), 'psd:-[0]'), pixels(buffer), 3);
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-035 keeps the pixels of small layers when they are selected, painted on, cropped and restored',
    async run({ open }) {
      const session = await open();
      const file = psdFile({ ...size, layers: [stack[0], layer('logo', [50, 40, 30, 25], (x, y) => [x * 8, y * 10, 200]), layer('badge', [5, 5, 20, 10], green)], merged: red });
      const logoOnly = (picture, left = 50, top = 40) => {
        near(picture.at(left, top), [0, 0, 200, 255]);
        near(picture.at(left + 29, top + 24), [232, 240, 200, 255]);
        assert.equal(picture.at(left - 1, top)[3], 0);
      };
      let page = await openInEditor(session, file);
      await press(page, 'logo', '[data-thumb]');
      for (const name of ['back', 'badge']) await press(page, name, '[data-layer-vis]');
      logoOnly(pixels(await exportFrom(page)));
      // Fill used to freeze here, because it was told to start outside the small layer.
      await page.evaluate(() => {
        document.querySelector('[data-tool="bucket"]').click();
        const stage = document.querySelector('[data-stage]'), box = stage.getBoundingClientRect();
        const where = { bubbles: true, pointerId: 1, clientX: box.left + (3 * box.width) / 100, clientY: box.top + (70 * box.height) / 80 };
        stage.dispatchEvent(new PointerEvent('pointerdown', where));
        stage.dispatchEvent(new PointerEvent('pointerup', where));
      });
      const filled = pixels(await exportFrom(page));
      near(filled.at(3, 70), [255, 79, 163, 255]);
      near(filled.at(50, 40), [0, 0, 200, 255]);
      await setValue(page, '[data-doc-width]', '200');
      await setValue(page, '[data-doc-height]', '160');
      await page.evaluate(() => document.querySelector('[data-doc-resize]').click());
      near(pixels(await exportFrom(page)).at(104, 84), [16, 20, 200, 255], 12);
      assert.deepEqual(session.log.filter((line) => /pageerror/.test(line)), []);

      page = await openInEditor(session, file);
      await page.waitForTimeout(2200);
      await page.reload();
      await page.waitForFunction(() => document.querySelectorAll('[data-layer-list] [data-row]').length === 3);
      await press(page, 'logo', '[data-thumb]');
      for (const name of ['back', 'badge']) await press(page, name, '[data-layer-vis]');
      logoOnly(pixels(await exportFrom(page)));
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-290 shows Linear Dodge, Subtract, Divide and the other Photoshop blend modes',
    async run({ open }) {
      const session = await open();
      const expected = { lddg: ['linear-dodge', 240, 150, 80], fsub: ['subtract', 120, 30, 0], fdiv: ['divide', 255, 255, 85], lbrn: ['linear-burn', 0, 0, 0], lLit: ['linear-light', 45, 0, 0], vLit: ['vivid-light', 96, 0, 0], pLit: ['pin-light', 120, 90, 20], hMix: ['hard-mix', 0, 0, 0], dkCl: ['darker-color', 60, 60, 60], lgCl: ['lighter-color', 180, 90, 20], diss: ['dissolve', 60, 60, 60], 'mul ': ['multiply', 42, 21, 5] };
      for (const [blend, [name, ...color]] of Object.entries(expected)) {
        const page = await openInEditor(session, psdFile({ width: 16, height: 16, layers: [layer('base', [0, 0, 16, 16], [180, 90, 20]), layer('mixed', [4, 2, 8, 12], [60, 60, 60], { blend })], merged: white }));
        assert.equal(await page.locator('[data-prop-blend]').inputValue(), name);
        const picture = pixels(await exportFrom(page));
        for (const [x, y] of [[4, 2], [11, 13]]) near(picture.at(x, y), opaque(color));
        for (const [x, y] of [[3, 8], [12, 8], [8, 1], [8, 14]]) near(picture.at(x, y), [180, 90, 20, 255]);
        if (blend !== 'fsub') continue;
        const psd = await exportFrom(page, 'psd');
        assert.equal(layerRecords(psd)[1].blend, 'fsub');
        near(pixels(psd, 'psd:-[0]').at(4, 8), opaque(color));
      }
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-300 respects hidden groups, group opacity, masks, clipping and fill',
    async run({ open }) {
      const session = await open();
      const back = layer('back', [0, 0, 100, 80], blue), all = [0, 0, 100, 80];
      const leftHalf = { box: all, value: (x) => (x < 50 ? 255 : 0) };
      const cases = [
        [[back, group('draft', [layer('secret', all, red)], { hidden: true })], ['back', 'secret (hidden)'], blue, blue],
        [[back, group('faded', [layer('one', [0, 0, 50, 80], red)], { opacity: 128 })], ['back', 'one'], [128, 0, 127], blue],
        [[back, group('faded', [layer('one', all, red), layer('two', [50, 0, 50, 80], green)], { opacity: 128 })], ['back', 'faded'], [128, 0, 127], [0, 128, 127]],
        [[back, layer('masked', all, red, { mask: leftHalf })], ['back', 'masked'], red, blue],
        [[back, group('masked group', [layer('one', all, red)], { mask: leftHalf })], ['back', 'one'], red, blue],
        [[back, layer('shape', [0, 0, 50, 80], green), layer('texture', all, red, { clipped: true })], ['back', 'shape', 'texture'], red, blue],
        [[back, layer('shape', [0, 0, 50, 80], green, { hidden: true }), layer('texture', all, red, { clipped: true })], ['back', 'shape (hidden)', 'texture (hidden)'], blue, blue],
        [[back, layer('half filled', [0, 0, 50, 80], red, { fill: 128 })], ['back', 'half filled'], [128, 0, 127], blue],
      ];
      for (const [layers, names, left, right] of cases) {
        const page = await openInEditor(session, psdFile({ ...size, layers, merged: white }));
        assert.deepEqual(await listed(page), names);
        assert.equal(/Merged into single layers to keep the look: "faded"/.test(await statusText(page)), names.includes('faded'));
        const picture = pixels(await exportFrom(page));
        near(picture.at(25, 40), opaque(left));
        near(picture.at(75, 40), opaque(right));
      }
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-300 mixes a group with a soft mask and a Multiply layer correctly',
    async run({ open }) {
      const all = [0, 0, 100, 80], sky = [90, 140, 220], paint = [250, 200, 40], strength = (x) => Math.round((x * 255) / 99);
      const layers = [layer('sky', all, sky), group('grade', [layer('shade', all, [120, 60, 60], { blend: 'mul ' }), layer('paint', [0, 30, 100, 50], paint)], { mask: { box: all, value: strength } })];
      const page = await openInEditor(await open(), psdFile({ ...size, layers, merged: white }));
      assert.deepEqual(await listed(page), ['sky', 'shade', 'paint']);
      assert.doesNotMatch(await statusText(page), /can differ/);
      const picture = pixels(await exportFrom(page));
      for (const x of [10, 25, 50, 75, 90]) {
        const share = strength(x) / 255;
        near(picture.at(x, 60), opaque(sky.map((below, i) => below * (1 - share) + paint[i] * share)), 3);
        near(picture.at(x, 10), opaque(sky.map((below, i) => below * (1 - share) + (below * [120, 60, 60][i] / 255) * share)), 3);
      }
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-300 keeps the blend mode of a group when layers are clipped to it, also hidden ones and adjustments',
    async run({ open }) {
      const session = await open({ plainHttp: true }), gray = [100, 100, 100], [under, dark, darker] = [[200, 180, 100], [78, 71, 39], [39, 35, 20]];
      const layers = (extra) => [layer('back', [0, 0, 100, 80], under), group('shadows', [layer('a', [10, 10, 30, 40], gray), layer('b', [60, 10, 30, 40], gray)], { blend: 'mul ' }), layer('texture', [0, 0, 100, 30], [50, 50, 50], { clipped: true, ...extra })];
      // Both squares reach from row 10 to row 49, and the texture covers their upper half.
      const colors = async (page) => { const picture = pixels(await exportFrom(page)); return (expected) => expected.forEach((color, i) => near(picture.at(...[[20, 20], [70, 20], [20, 40], [70, 40], [50, 20]][i]), opaque(color))); };
      const shown = await openInEditor(session, psdFile({ ...size, layers: layers(), merged: white }));
      assert.deepEqual(await listed(shown), ['back', 'shadows']);
      (await colors(shown))([darker, darker, dark, dark, under]);
      near(pixels(await exportFrom(shown, 'psd'), 'psd:-[0]').at(70, 20), opaque(darker));
      const hidden = await openInEditor(session, psdFile({ ...size, layers: layers({ hidden: true }), merged: white }));
      assert.deepEqual([await listed(hidden), await statusText(hidden)], [['back', 'a', 'b', 'texture (hidden)'], 'Loaded PSD 100×80px with 4 layers.']);
      (await colors(hidden))([dark, dark, dark, dark, under]);
      await press(hidden, 'texture', '[data-layer-vis]');
      (await colors(hidden))([[50, 50, 50], [50, 50, 50], dark, dark, under]);
      const box = (name, left) => ({ name, left, top: 10, imageData: solid(30, 40, gray) }), back = { name: 'back', left: 0, top: 0, imageData: solid(100, 80, under) };
      const adjusted = await openInEditor(session, await writtenPsd([back, { name: 'shadows', blendMode: 'multiply', children: [box('a', 10), box('b', 60)] }, { name: 'invert', clipping: true, adjustment: { type: 'invert' } }]));
      assert.equal(await statusText(adjusted), 'Loaded PSD 100×80px with 3 layers. Left out adjustment and fill layers, which cannot be drawn here: "invert".');
      (await colors(adjusted))([dark, dark, dark, dark, under]);
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-300 places a mask that counts from its layer where ImageMagick places it',
    async run({ open }) {
      const layers = [layer('back', [0, 0, 100, 80], blue), layer('masked', [50, 40, 30, 25], red, { mask: { box: [0, 0, 12, 10], value: () => 255, relative: true } })];
      const file = psdFile({ ...size, layers, merged: white });
      const page = await openInEditor(await open(), file);
      samePicture(pixels(await exportFrom(page)), pixels(magick(['psd:-[1-2]', '-background', 'none', '-layers', 'flatten', 'png:-'], file.buffer)));
      near(pixels(await exportFrom(page)).at(55, 45), opaque(red));
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-300 draws artboards and names groups with effects and text without a picture',
    async run({ open }) {
      const session = await open();
      const square = { name: 'square', left: 20, top: 20, imageData: solid(40, 40, red) }, pass = { opened: true, blendMode: 'pass through' };
      const board = await openInEditor(session, await writtenPsd([{ ...pass, name: 'Phone', artboard: { rect: { left: 10, top: 10, right: 50, bottom: 70 }, color: { r: 0, g: 255, b: 0 }, backgroundType: 4 }, children: [square] }]));
      assert.deepEqual(await listed(board), ['Phone background', 'square']);
      const picture = pixels(await exportFrom(board));
      near(picture.at(12, 12), opaque(green));
      near(picture.at(30, 30), opaque(red));
      assert.deepEqual([picture.at(5, 5)[3], picture.at(55, 30)[3]], [0, 0]);
      const styled = { solidFill: [{ present: true, showInDialog: true, enabled: true, color: { r: 0, g: 255, b: 0 }, opacity: 1, blendMode: 'normal' }] };
      const back = { name: 'back', left: 0, top: 0, imageData: solid(100, 80, blue) };
      const page = await openInEditor(session, await writtenPsd([back, title, { ...pass, name: 'styled group', effects: styled, children: [square] }]));
      assert.equal(await statusText(page), 'Loaded PSD 100×80px with 2 layers. Left out text and other layers that the file stores without their picture: "Title". Shadows, outlines and other layer effects are not shown on "styled group".');
      const silent = await openInEditor(session, await writtenPsd([back, { ...pass, name: 'off', hidden: true, children: [title, { ...square, effects: styled }] }]));
      assert.equal(await statusText(silent), 'Loaded PSD 100×80px with 2 layers.');
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-300 shows layers clipped to a gradient, names those clipped to text, and names vector masks without a picture',
    async run({ open }) {
      const session = await open(), stops = [[255, 0, 0], [0, 0, 0]].map(([r, g, b], location) => ({ color: { r, g, b }, location, midpoint: 50 }));
      const back = { name: 'back', left: 0, top: 0, imageData: solid(100, 80, blue) }, photo = { name: 'photo', left: 20, top: 20, clipping: true, imageData: solid(40, 40, green) };
      const gradient = { name: 'grad', vectorFill: { type: 'solid', name: 'g', style: 'linear', angle: 0, scale: 100, colorStops: stops, opacityStops: [0, 1].map((location) => ({ opacity: 1, location, midpoint: 50 })) } };
      const over = await openInEditor(session, await writtenPsd([back, gradient, photo]));
      assert.deepEqual(await listed(over), ['back', 'photo']);
      assert.equal(await statusText(over), 'Loaded PSD 100×80px with 2 layers. Left out adjustment and fill layers, which cannot be drawn here: "grad".');
      near(pixels(await exportFrom(over)).at(30, 30), opaque(green));
      const text = await openInEditor(session, await writtenPsd([back, title, photo]));
      assert.deepEqual(await listed(text), ['back', 'photo (hidden)']);
      assert.match(await statusText(text), /Left out text [^"]*"Title"\. Not shown, because they are clipped to a layer that cannot be drawn here: "photo"\.$/);
      const knot = (x, y) => ({ linked: false, points: [x, y, x, y, x, y] }), vectorMask = { paths: [{ open: false, operation: 'combine', fillRule: 'even-odd', knots: [knot(0, 0), knot(30, 0), knot(30, 80), knot(0, 80)] }] };
      const cut = await openInEditor(session, await writtenPsd([back, { ...photo, clipping: false, vectorMask, mask: { left: 0, top: 0, right: 100, bottom: 80, defaultColor: 0, imageData: solid(100, 80, white) } }]));
      assert.equal(await statusText(cut), 'Loaded PSD 100×80px with 2 layers. Vector masks are not applied to "photo".');
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-300 says that a large PSD is being opened, and reads its masks',
    async run({ open }) {
      const page = await (await open({ plainHttp: true })).openTool('image-editor');
      const file = psdFile({ ...size, merged: white, layers: [stack[0], layer('masked', [0, 0, 100, 80], blue, { mask: { box: [0, 0, 100, 80], value: () => 128 } })] });
      await page.waitForSelector('[data-open]', { state: 'attached' });
      await page.evaluate(() => {
        const status = document.querySelector('.pixlr-editor > [role=status]');
        window.said = [];
        new MutationObserver(() => window.said.push(status.textContent)).observe(status, { childList: true, characterData: true, subtree: true });
      });
      await page.locator('[data-open]').setInputFiles({ ...file, buffer: Buffer.concat([file.buffer, Buffer.alloc(4.5e6)]) });
      await page.waitForFunction(() => /^Loaded/.test(window.said.at(-1)));
      assert.equal((await page.evaluate(() => window.said))[0], 'Opening sample.psd…');
      near(pixels(await exportFrom(page)).at(50, 40), [127, 0, 128, 255]);
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-300 applies Fill the way Photoshop does in Linear Dodge, Color Burn and Difference, and names Hard Mix',
    async run({ open }) {
      const session = await open(), under = layer('under', [0, 0, 16, 16], [180, 90, 200]);
      const expected = { lddg: [255, 140, 215], idiv: [171, 18, 156], diff: [80, 40, 185], 'mul ': [161, 63, 111] };
      for (const [blend, color] of Object.entries(expected)) {
        const page = await openInEditor(session, psdFile({ width: 16, height: 16, merged: white, layers: [under, layer('mixed', [4, 4, 8, 8], [200, 100, 30], { blend, fill: 128 })] }));
        assert.equal(await statusText(page), 'Loaded PSD 16×16px with 2 layers.');
        near(pixels(await exportFrom(page)).at(8, 8), opaque(color));
      }
      const page = await openInEditor(session, psdFile({ width: 16, height: 16, merged: white, layers: [under, layer('mixed', [4, 4, 8, 8], [200, 100, 30], { blend: 'hMix', fill: 128 })] }));
      assert.match(await statusText(page), /Fill is shown like Opacity on "mixed", so colors can differ there\.$/);
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-034 opens exports of version 1.1.0 as they were made, and can reverse the layers of any file',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const badge = layer('badge', [45, 30, 40, 30], blue), round = (x, y) => [255, 128, 0, Math.hypot(x - 30, y - 30) < 29 ? 255 : Math.hypot(x - 30, y - 30) < 30.5 ? 120 : 0];
      const cases = [[layer('logo', [20, 10, 61, 61], round), [255, 128, 0]], [layer('photo', [0, 0, 100, 80], green), green]];
      for (const [below, color] of cases) {
        const above = below.name === 'photo' ? layer('badge', [0, 0, 100, 80], blue) : badge;
        const page = await openInEditor(session, psdFile({ ...size, layers: [above, below], likeLocalKit110: true }, 'edited-image.psd'));
        assert.deepEqual(await listed(page), [below.name, 'badge']);
        assert.match(await statusText(page), /LocalKit 1\.1\.0, which exported layers upside down, so their order was reversed\. If the order is wrong, use Layer > Reverse layer order/);
        near(pixels(await exportFrom(page)).at(55, 40), opaque(blue));
        const menu = (label) => page.evaluate((label) => [...document.querySelectorAll('[data-menu-action]')].find((node) => node.textContent === label).click(), label);
        await menu('Reverse layer order');
        assert.deepEqual(await listed(page), ['badge', below.name]);
        near(pixels(await exportFrom(page)).at(55, 40), opaque(color));
        await menu('Undo');
        assert.deepEqual(await listed(page), [below.name, 'badge']);
      }
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-301 opens a flattened PSD as one Background layer',
    async run({ open }) {
      const page = await openInEditor(await open(), psdFile({ ...size, merged: stackPicture }));
      assert.deepEqual(await listed(page), ['Background']);
      checkStack(pixels(await exportFrom(page)));
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-466 opens a 16-bit PSD and says that it uses 8 bits',
    async run({ open }) {
      const page = await openInEditor(await open(), psdFile({ ...size, depth: 16, layers: stack, merged: stackPicture }));
      assert.match(await statusText(page), /3 layers\. Colors were reduced from 16 to 8 bits/);
      checkStack(pixels(await exportFrom(page)));
      const flat = await openInEditor(await open(), psdFile({ ...size, depth: 16, merged: stackPicture }));
      assert.match(await statusText(flat), /1 layer\. Colors were reduced from 16 to 8 bits/);
      checkStack(pixels(await exportFrom(flat)));
    },
  },
  {
    tool: 'psd-to-png',
    name: 'LK-466 converts a 16-bit PSD',
    async run({ open }) {
      const result = await (await open()).runTool('psd-to-png', { files: psdFile({ ...size, depth: 16, layers: stack, merged: stackPicture }) });
      assert.equal(result.error, undefined);
      assert.equal(result.stats['Stored composite'], 'Yes');
      checkStack(pixels(result.files[0].bytes));
    },
  },
  {
    tool: 'psd-to-png',
    name: 'LK-603 draws the visible layers when the file holds no merged picture',
    async run({ open }) {
      const session = await open();
      const layers = [...stack, layer('hidden note', [0, 0, 100, 80], white, { hidden: true })];
      for (const options of [{ layers }, { layers, realMerged: false, merged: white }, { depth: 16, layers }]) {
        const result = await session.runTool('psd-to-png', { files: psdFile({ ...size, ...options }) });
        assert.equal(result.stats['Stored composite'], 'No');
        assert.match(result.content, /no merged picture/);
        checkStack(pixels(result.files[0].bytes));
      }
      const info = await session.runTool('psd-info', { files: psdFile({ ...size, layers }) });
      assert.equal(info.stats['Stored composite'], 'No');
      assert.match(info.text, /Stored composite: no/);
    },
  },
  {
    tool: 'psd-to-png',
    name: 'LK-603 says when a file holds neither a merged picture nor layers that can be drawn',
    async run({ open }) {
      const session = await open({ plainHttp: true }), nothing = 'This PSD holds neither a merged picture nor visible layers that can be drawn here. Left out ';
      const cases = [[title, 'text and other layers that the file stores without their picture: "Title".'], [{ name: 'invert', adjustment: { type: 'invert' } }, 'adjustment and fill layers, which cannot be drawn here: "invert".']];
      for (const [only, what] of cases) {
        const file = await writtenPsd([only], { real: false, picture: null });
        const result = await session.runTool('psd-to-png', { files: file });
        assert.match(String(result.error), new RegExp(nothing));
        assert.ok(result.error.includes(what));
        assert.equal(result.files?.length || 0, 0);
        const info = await session.runTool('psd-info', { files: file });
        assert.deepEqual([info.error, info.stats['Stored composite']], [undefined, 'No']);
        assert.ok(info.content.includes(nothing + what));
        assert.match(info.text, /Stored composite: no[^]*no raster data/);
        const page = await session.openTool('image-editor');
        await page.waitForSelector('[data-open]', { state: 'attached' });
        await page.locator('[data-open]').setInputFiles(file);
        await page.waitForFunction(() => /neither/.test(document.querySelector('.pixlr-editor > [role=status]').textContent));
        assert.equal(await statusText(page), nothing + what);
        assert.deepEqual(await listed(page), []);
      }
      const kept = await session.runTool('psd-to-png', { files: await writtenPsd([title], { picture: solid(100, 80, green) }) });
      assert.equal(kept.stats['Stored composite'], 'Yes');
      near(pixels(kept.files[0].bytes).at(5, 5), opaque(green));
    },
  },
  {
    tool: 'psd-to-png',
    name: 'LK-603 LK-034 converts a PSD exported by the Image Editor, also one from version 1.1.0',
    async run({ open }) {
      const session = await open();
      const page = await openInEditor(session, psdFile({ ...size, layers: stack, merged: stackPicture }));
      const current = await session.runTool('psd-to-png', { files: { name: 'edited-image.psd', mimeType: '', buffer: await exportFrom(page, 'psd') } });
      assert.equal(current.stats['Stored composite'], 'Yes');
      checkStack(pixels(current.files[0].bytes));
      const old = psdFile({ ...size, layers: [...stack].reverse(), likeLocalKit110: true }, 'edited-image.psd');
      const converted = await session.runTool('psd-to-png', { files: old });
      checkStack(pixels(converted.files[0].bytes));
      assert.match(converted.content, /This looks like a file from LocalKit 1\.1\.0/);
      const again = await openInEditor(session, old);
      assert.deepEqual(await listed(again), ['back', 'middle', 'top']);
      checkStack(pixels(await exportFrom(again)));
    },
  },
  {
    tool: 'psd-to-png',
    name: 'LK-603 draws the layers when the file ends inside its merged picture',
    async run({ open }) {
      const session = await open();
      const whole = psdFile({ ...size, layers: stack, merged: stackPicture }), cut = { ...whole, buffer: whole.buffer.subarray(0, whole.buffer.length - 5000) };
      const result = await session.runTool('psd-to-png', { files: cut });
      assert.equal(result.stats['Stored composite'], 'Incomplete');
      assert.match(result.content, /merged picture in this file is cut off, so its visible layers were drawn/);
      const picture = pixels(result.files[0].bytes);
      checkStack(picture);
      near(picture.at(5, 78), opaque(red));
      const flat = psdFile({ ...size, merged: stackPicture });
      const part = await session.runTool('psd-to-png', { files: { ...flat, buffer: flat.buffer.subarray(0, flat.buffer.length - 5000) } });
      assert.match(part.content, /damaged or incomplete, so parts of the picture are missing/);
      assert.match((await session.runTool('psd-info', { files: cut })).text, /Stored composite: incomplete/);
    },
  },
  {
    tool: 'psd-info',
    name: 'LK-603 lists the layers of a file in indexed color, and the editor says why it shows one layer',
    async run({ open }) {
      const session = await open();
      const file = psdFile({ ...size, palette: [red, green, blue], merged: (x) => [x < 50 ? 1 : 2, 0, 0], layers: [layer('one', [0, 0, 100, 80], [1, 0, 0]), layer('two', [50, 0, 50, 80], [2, 0, 0])] });
      const { text, stats } = await session.runTool('psd-info', { files: file });
      assert.equal(stats.Layers, '2');
      assert.match(text, /one — 100×80 at 0,0[^]*two — 50×80 at 50,0/);
      const page = await openInEditor(session, file);
      assert.match(await statusText(page), /1 layer\. Layers in bitmap and indexed color cannot be drawn here, so the merged picture is used instead\.$/);
      const picture = pixels(await exportFrom(page));
      near(picture.at(20, 40), opaque(green));
      near(picture.at(80, 40), opaque(blue));
    },
  },
  {
    tool: 'psd-info',
    name: 'LK-300 LK-603 lists groups, masks, clipping and layers hidden by their group',
    async run({ open }) {
      const layers = [stack[0], group('draft', [layer('secret', [5, 5, 10, 10], blue, { opacity: 128 })], { hidden: true, opacity: 128 }), layer('texture', [0, 0, 100, 80], green, { clipped: true, blend: 'mul ', mask: { box: [0, 0, 5, 5], value: () => 255 } })];
      const { text, stats } = await (await open()).runTool('psd-info', { files: psdFile({ ...size, layers, merged: red }) });
      assert.deepEqual([stats.Layers, stats.Groups, stats['Stored composite']], ['3', '1', 'Yes']);
      assert.match(text, /draft \(group\) · opacity 50% · pass through · hidden/);
      assert.match(text, /secret — 10×10 at 5,5 · opacity 50% · normal · hidden/);
      assert.match(text, /texture — 100×80 at 0,0 · opacity 100% · multiply · clipped to the layer below · mask/);
    },
  },
];
