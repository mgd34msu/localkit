// Image tools: crops, mockups, stitching, Photo Editor, histogram, scan corrector, color tables, metadata viewer.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { avifSample, heicSample } from '../heif-samples.mjs';
import { imageDimensions } from '../images.mjs';
import { engine, inWebKit } from '../other-browsers.mjs';

const folder = mkdtempSync(join(tmpdir(), 'image-tools-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
const magick = (args, input) => execFileSync('magick', args, { input, maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'] });
const made = new Map();
function picture(name, ...args) {
  const recipe = args.join(' ');
  if (!made.has(name)) { magick([...args, '-depth', '8', join(folder, name)]); made.set(name, recipe); }
  assert.equal(made.get(name), recipe, `two different pictures are called ${name}`);
  return join(folder, name);
}
function file(name, contents) { writeFileSync(join(folder, name), contents); return join(folder, name); }
const sizeOf = bytes => imageDimensions(bytes)[0];
const rgba = bytes => magick(['-', '-alpha', 'on', '-colorspace', 'sRGB', '-depth', '8', 'rgba:-'], bytes);
// Decodes once and returns a function that gives the color at a position.
function colorsOf(bytes) { const data = rgba(bytes), [width] = sizeOf(bytes); return (x, y) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]; }
const near = (actual, expected, by = 3) => assert.ok(actual.length === expected.length && actual.every((value, i) => Math.abs(value - expected[i]) <= by), `expected ${expected} but saw ${actual}`);
const largest = (a, b) => { assert.equal(a.length, b.length); let most = 0; for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(a[i] - b[i])); return most; };
// The box around everything that differs from the background color: width, height, left, top.
const inkBox = bytes => magick(['-', '-fuzz', '12%', '-format', '%@', 'info:'], bytes).toString().match(/\d+/g).map(Number);
const only = result => { assert.equal(result.error, undefined); assert.ok(result.files.length, result.content); return result.files[0].bytes; };
// The same picture on every run. If only single pixels of it are compared, the HEIC copy looks like another picture (LK-589).
const photo = () => picture('photo.png', '-seed', '45', '-size', '300x200', 'plasma:tomato-steelblue');

// Presses Preview and returns the picture shown, as { width, height, data }.
async function previewOf(session) {
  await session.page.locator('[data-tool-preview]').click();
  await session.page.waitForFunction(() => !document.querySelector('#tool-form').hasAttribute('aria-busy') && document.querySelector('#result .canvas-output canvas'));
  return shownCanvas(session);
}
async function shownCanvas(session) {
  const shown = await session.page.evaluate(() => {
    const canvas = document.querySelector('#result .canvas-output canvas');
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    let binary = '';
    for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192));
    return { width: canvas.width, height: canvas.height, data: btoa(binary) };
  });
  return { ...shown, data: Buffer.from(shown.data, 'base64') };
}
const stored = (page, key, value) => page.evaluate(([key, value]) => {
  const found = Object.keys(localStorage).find(name => name.endsWith('preferences')) || 'localkit:preferences';
  localStorage.setItem(found.replace(/preferences$/, key), JSON.stringify(value));
}, [key, value]);

const formValues = page => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#tool-form [name]')].filter(node => node.type !== 'file').map(node => [node.name, node.type === 'checkbox' ? node.checked : node.value])));
// Stores data as version 1.1.0 wrote it and opens the page again.
async function withStored(session, entries) {
  await session.openTool('image-crop');
  for (const [key, value] of Object.entries(entries)) await stored(session.page, key, value);
  await session.page.reload();
}

export const checks = [
  {
    tool: 'laptop-mockup',
    name: 'LK-117 each mockup draws its own device around the whole picture',
    async run({ open }) {
      const session = await open();
      const source = picture('orange.png', '-size', '390x844', 'xc:#ff8800');
      const wide = picture('orange-wide.png', '-size', '640x400', 'xc:#ff8800');
      const results = {};
      for (const id of ['laptop-mockup', 'phone-mockup', 'browser-mockup', 'macos-window-frame', 'windows-window-frame']) {
        results[id] = only(await session.runTool(id, { files: id === 'laptop-mockup' ? wide : source, background: '#0000ff' }));
        const data = rgba(results[id]);
        let kept = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] === 255 && data[i + 1] === 136 && data[i + 2] === 0) kept++;
        const all = id === 'laptop-mockup' ? 640 * 400 : 390 * 844;
        assert.ok(kept > all * .985 && kept <= all, `${id}: ${kept} of ${all} picture pixels`);
      }
      assert.equal(new Set(Object.values(results).map(bytes => bytes.toString('base64'))).size, 5);
      const blue = [0, 0, 255, 255];
      // Laptop: next to the screen there is backdrop, below it a lower half that is wider than the lid.
      const laptop = colorsOf(results['laptop-mockup']), [width, height] = sizeOf(results['laptop-mockup']);
      near(laptop(45, height >> 1), blue);
      assert.ok(laptop(45, height - 45)[0] > 100);
      // Phone: a dark body on all four sides of the screen, rounded at the corners.
      const phone = colorsOf(results['phone-mockup']), [across, down] = sizeOf(results['phone-mockup']);
      for (const [x, y] of [[32 + 9, down >> 1], [across - 32 - 9, down >> 1], [across / 2 - 90, 32 + 9], [across / 2 - 90, down - 32 - 9]]) assert.ok(Math.max(...phone(x | 0, y).slice(0, 3)) < 60, `body at ${x}, ${y}: ${phone(x | 0, y)}`);
      near(phone(36, 36), blue);
      // Browser: a tab strip and an address bar, twice as high as a title bar.
      assert.equal(sizeOf(results['browser-mockup'])[1] - sizeOf(results['macos-window-frame'])[1], 41);
      const sideways = sizeOf(only(await session.runTool('phone-mockup', { files: wide })));
      assert.ok(sideways[0] > sideways[1]);
      assert.deepEqual([width > height, across < down], [true, true]);
      for (const [id, name] of [['phone-mockup', '1x1'], ['phone-mockup', '2x1'], ['laptop-mockup', '1x1']]) only(await session.runTool(id, { files: picture(`dot-${name}.png`, '-size', name, 'xc:#ff8800') }));
    },
  },
  {
    tool: 'laptop-mockup',
    name: 'LK-117 a mockup of a 48-megapixel photo is reduced to fit and says so',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('laptop-mockup', { files: picture('big.jpg', '-size', '8064x6048', 'gradient:orange-navy') });
      const [width, height] = result.stats.Dimensions.split(' × ').map(Number);
      assert.ok(width * height <= 64000000 && width * height > 60000000, result.stats.Dimensions);
      assert.match(result.content, /reduced from 8064 × 6048 to \d+ × \d+ pixels/);
    },
  },
  {
    tool: 'circle-crop',
    name: 'LK-117 LK-195 an SVG without width and height gives the same results as one with them',
    async run({ open }) {
      const session = await open();
      const svg = (name, size) => file(name, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 120"${size}><rect width="300" height="120" fill="#0a0"/><circle cx="150" cy="60" r="50" fill="#fff"/></svg>`);
      const sized = svg('sized.svg', ' width="300" height="120"');
      const others = [svg('viewbox.svg', ''), svg('percent.svg', ' width="100%" height="100%"')];
      for (const [id, values, other] of [['image-crop', { x: 100, y: 10, width: 100, height: 100 }, others[1]], ['circle-crop', {}, others[0]], ['phone-mockup', {}, others[0]]]) {
        const [expected, result] = [await session.runTool(id, { files: sized, ...values }), await session.runTool(id, { files: other, ...values })];
        assert.equal(largest(rgba(only(result)), rgba(only(expected))), 0, id);
      }
      const at = colorsOf(only(await session.runTool('image-crop', { files: others[0], x: 100, y: 10, width: 100, height: 100 })));
      near(at(50, 50), [255, 255, 255, 255]); near(at(1, 1), [0, 170, 0, 255]);
      // An SVG is still drawn sharp when it is enlarged, and reaches all edges when its height is not a whole number.
      const large = only(await session.runTool('image-resize', { files: others[0], width: 3000, height: 0, keep: true }));
      const edge = magick(['-', '-crop', '40x1+980+600', '+repage', '-alpha', 'on', '-depth', '8', 'rgba:-'], large);
      let between = 0;
      for (let i = 0; i < edge.length; i += 4) if (edge[i] > 5 && edge[i] < 250) between++;
      assert.ok(between <= 3, `${between} blurred pixels at the edge of the circle`);
      const uneven = only(await session.runTool('image-crop', { files: file('uneven.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 700 300.7"><rect width="700" height="300.7" fill="#0a0"/></svg>'), x: 0, y: 0, width: 0, height: 0 }));
      assert.deepEqual([sizeOf(uneven), colorsOf(uneven)(350, 0), colorsOf(uneven)(699, 300)], [[700, 301], [0, 170, 0, 255], [0, 170, 0, 255]]);
    },
  },
  {
    tool: 'screenshot-stitch-vertical',
    name: 'LK-117 LK-118 LK-901 presets and drafts of version 1.1.0 always set the same values',
    async run({ open }) {
      const session = await open(), { page } = session;
      const old = { layout: 'Vertical', columns: 3, cell: 360, gap: 10, background: '#ffffff' };
      await withStored(session, {
        presets: {
          'screenshot-stitch-vertical': { Usual: old, Grid: { ...old, layout: 'Grid', columns: 2, cell: 300 } },
          'gamma-correction': { Neutral: { amount: 50 } },
          'phone-mockup': { Usual: { padding: 40, radius: 16, background: '#333e4b', title: 'Preview' } },
        },
        'draft:sprite-sheet-generator': { ...old, layout: 'Grid', background: '#ff0000' },
      });
      await session.openTool('sprite-sheet-generator');
      assert.deepEqual(await formValues(page), { layout: 'Grid', columns: '3', cell: '0', gap: '0', fill: true, background: '#ff0000' });
      const choose = async (id, preset, typed) => {
        await session.openTool(id);
        for (const [name, value] of Object.entries(typed)) await page.locator(`#tool-form [name=${name}]`).fill(value);
        await page.locator('#preset-select').selectOption(preset);
        return formValues(page);
      };
      assert.deepEqual(await choose('screenshot-stitch-vertical', 'Usual', { gap: '77', size: '500' }), { layout: 'Vertical', size: '0', gap: '0', background: '#ffffff', columns: '3', cell: '360' });
      assert.deepEqual(await choose('screenshot-stitch-vertical', 'Grid', { gap: '77' }), { layout: 'Grid', size: '0', gap: '10', background: '#ffffff', columns: '2', cell: '300' });
      assert.deepEqual(await choose('gamma-correction', 'Neutral', { gamma: '4' }), { gamma: '1' });
      assert.deepEqual(await choose('phone-mockup', 'Usual', { radius: '99', title: 'x' }), { padding: '40', radius: '0', background: '#333e4b', title: '' });
      // The same values entered today are a choice and stay, in drafts, presets and links.
      await page.locator('#tool-form [name=radius]').fill('16');
      await page.locator('#tool-form [name=title]').fill('Preview');
      await page.evaluate(() => { window.prompt = () => 'Mine'; });
      await page.locator('[data-action="save-preset"]').click();
      await page.reload();
      await session.openTool('phone-mockup');
      const kept = { padding: '40', radius: '16', background: '#333e4b', title: 'Preview' };
      assert.deepEqual(await formValues(page), kept);
      assert.deepEqual(await choose('phone-mockup', 'Mine', { radius: '5', title: 'y' }), kept);
    },
  },
  {
    tool: 'gamma-correction',
    name: 'LK-118 LK-901 an unfinished recipe of version 1.1.0 shows the values it runs with',
    async run({ open }) {
      const session = await open(), { page } = session;
      const step = (id, values) => ({ id, values, kind: 'auto' });
      await withStored(session, { 'recipe-draft': { name: 'Old', steps: [
        step('gamma-correction', { amount: 100 }), step('sprite-sheet-generator', { layout: 'Grid', columns: 3, cell: 360, gap: 10, background: '#ff0000' }), step('', {}),
      ] } });
      const shown = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-step-field]')].map(node => [node.dataset.stepField, node.type === 'checkbox' ? node.checked : node.value])));
      const recipes = async () => { await page.evaluate(() => { location.hash = '#/recipes'; }); await page.waitForSelector('[data-recipes-page]'); };
      await recipes();
      const expected = { '0:gamma': '2', '1:layout': 'Grid', '1:columns': '3', '1:cell': '0', '1:gap': '0', '1:fill': true, '1:background': '#ff0000' };
      assert.deepEqual(await shown(), expected);
      // Values typed now are not converted again, neither after a reload nor in the run.
      await page.locator('[data-step-tool="1"]').selectOption('phone-mockup');
      await page.locator('.recipe-step-values').nth(1).evaluate(node => { node.open = true; });
      await page.locator('[data-step-field="1:padding"]').fill('0');
      await page.locator('[data-step-field="1:padding"]').blur();
      await page.locator('[data-step-field="1:radius"]').fill('16');
      await page.locator('[data-step-field="1:radius"]').blur();
      await page.reload();
      await recipes();
      const { '1:radius': radius, '0:gamma': gamma } = await shown();
      assert.deepEqual([radius, gamma], ['16', '2']);
      // The step without a tool stops the run.
      await page.locator('[data-step-remove="2"]').click();
      await page.locator('#recipe-files').setInputFiles(photo());
      await page.locator('[data-recipe-run-draft]').click();
      await page.waitForSelector('#recipe-result a[download], #recipe-result img', { state: 'attached' });
      assert.doesNotMatch(await page.locator('#recipe-log').textContent(), /Failed/);
    },
  },
  {
    tool: 'screenshot-stitch-vertical',
    name: 'LK-118 joins screenshots at full size, without borders',
    async run({ open }) {
      const session = await open();
      const files = [picture('one.png', '-size', '1080x2400', 'gradient:#ff0000-#00ff00'), picture('two.png', '-size', '540x600', 'gradient:#0000ff-#ffffff')];
      const down = only(await session.runTool('screenshot-stitch-vertical', { files }));
      assert.deepEqual(sizeOf(down), [1080, 2400 + 1200]);
      const top = magick(['-', '-crop', '1080x2400+0+0', '+repage', '-alpha', 'on', '-depth', '8', 'rgba:-'], down);
      assert.equal(largest(top, rgba(readFileSync(files[0]))), 0);
      const at = colorsOf(down);
      for (const x of [0, 1079]) { near(at(x, 2402), [0, 0, 255, 255], 6); near(at(x, 3598), [255, 255, 255, 255], 6); }
      assert.deepEqual(sizeOf(only(await session.runTool('screenshot-stitch-horizontal', { files }))), [1080 + 2160, 2400]);
      const smaller = await session.runTool('screenshot-stitch-vertical', { files, size: 540, gap: 7 });
      assert.deepEqual(sizeOf(only(smaller)), [540, 1200 + 600 + 7]);
      const many = await session.runTool('screenshot-stitch-vertical', { files: Array(8).fill(picture('narrow.png', '-size', '270x2400', 'gradient:#ff0000-#00ff00')), size: 0, gap: 0 });
      assert.match(many.content, /common width of \d+ instead of 270 pixels/);
      const [width, height] = sizeOf(only(many));
      assert.ok(height <= 16384 && height > 16000 && Math.abs(width - 270 * height / 8 / 2400) < 1, `${width} × ${height}`);
    },
  },
  {
    tool: 'sprite-sheet-generator',
    name: 'LK-118 LK-906 packs sprites at their own size on a transparent sheet and lists every frame',
    async run({ open }) {
      const session = await open();
      const sprite = name => picture(name, '-size', '16x16', 'xc:none', '-fill', '#ff0000', '-draw', 'rectangle 4,4 11,11');
      const files = [sprite('walk.png'), picture('walk.gif', '-size', '8x8', 'xc:#00ff00'), sprite('jump.png')];
      const result = await session.runTool('sprite-sheet-generator', { files, columns: 2 });
      assert.deepEqual(sizeOf(only(result)), [32, 32]);
      const at = colorsOf(result.files[0].bytes);
      assert.deepEqual([at(3, 3)[3], at(4, 4), at(16, 0), at(24, 0)[3], at(11, 27)], [0, [255, 0, 0, 255], [0, 255, 0, 255], 0, [255, 0, 0, 255]]);
      assert.deepEqual(JSON.parse(result.text), { 'walk.png': { x: 0, y: 0, w: 16, h: 16 }, 'walk.gif': { x: 16, y: 0, w: 8, h: 8 }, jump: { x: 0, y: 16, w: 16, h: 16 } });
      const filled = await session.runTool('sprite-sheet-generator', { files, columns: 3, cell: 20, gap: 2, fill: true, background: '#0000ff' });
      assert.deepEqual(sizeOf(only(filled)), [68, 24]);
      near(colorsOf(filled.files[0].bytes)(0, 0), [0, 0, 255, 255]);
    },
  },
  {
    tool: 'circle-crop',
    name: 'LK-195 the circle is centred in the chosen area, and the preview shows it',
    async run({ open }) {
      const session = await open();
      const source = picture('disc.png', '-size', '600x300', 'gradient:#ffffff-#dddddd', '-fill', '#ff0000', '-draw', 'circle 300,150 300,60');
      const bytes = only(await session.runTool('circle-crop', { files: source }));
      const at = colorsOf(bytes);
      assert.deepEqual(sizeOf(bytes), [300, 300]);
      near(at(150, 150), [255, 0, 0, 255]); near(at(65, 150), [255, 0, 0, 255]); near(at(234, 150), [255, 0, 0, 255]);
      const shown = await previewOf(session), original = colorsOf(readFileSync(source));
      // Inside the circle the preview shows the picture as it is, outside it is darker.
      for (let y = 5; y < 300; y += 10) for (let x = 5; x < 600; x += 10) {
        const distance = Math.hypot(x - 300, y - 150), pixel = [...shown.data.subarray((y * 600 + x) * 4, (y * 600 + x) * 4 + 4)];
        if (distance < 140) { near(pixel, original(x, y)); near(at(x - 150, y), pixel); }
        else if (distance > 155 && y > 15 && y < 285 && x > 60 && x < 540) assert.ok(pixel[1] < 160, `${x}, ${y} is not darkened: ${pixel}`);
      }
      const tall = only(await session.runTool('circle-crop', { files: source, x: 10, y: 20, width: 60, height: 200 }));
      assert.deepEqual(sizeOf(tall), [60, 60]);
      near(colorsOf(tall)(30, 30), original(40, 120), 1);
      // Dragging the area moves the circle in the picture, too.
      await session.runTool('circle-crop', { files: source, x: 0, y: 0, width: 200, height: 200 });
      await previewOf(session);
      const box = await session.page.locator('.canvas-output canvas').boundingBox(), scale = box.width / 600;
      await session.page.mouse.move(box.x + 100 * scale, box.y + 100 * scale);
      await session.page.mouse.down();
      await session.page.mouse.move(box.x + 300 * scale, box.y + 100 * scale, { steps: 3 });
      const dragged = await shownCanvas(session), pixel = (x, y) => [...dragged.data.subarray((y * 600 + x) * 4, (y * 600 + x) * 4 + 4)];
      await session.page.mouse.up();
      near(pixel(300, 100), original(300, 100)); near(pixel(215, 185), original(215, 185).map((value, c) => c === 3 ? 255 : value * .45 + [8, 10, 8][c] * .55), 4);
      near(pixel(60, 60), original(60, 60).map((value, c) => c === 3 ? 255 : value * .45 + [8, 10, 8][c] * .55), 4);
    },
  },
  {
    tool: 'text-favicon',
    name: 'LK-197 letters and emoji fill the icon, and an empty label is refused',
    async run({ open }) {
      const session = await open();
      for (const [label, wide, high] of [['ABC', 205, 50], ['g', 100, 205], ['🚀', 170, 170]]) {
        const { files } = await session.runTool('text-favicon', { label, background: '#ffffff', foreground: '#000000' });
        const [width, height, left, top] = inkBox(files.find(({ name }) => name === 'icon-256.png').bytes);
        assert.ok(width >= wide && height >= high && Math.max(width, height) <= 224, `${label}: ${width} × ${height}`);
        assert.ok(Math.abs(left * 2 + width - 256) <= 6 && Math.abs(top * 2 + height - 256) <= 6, `${label} is not in the middle: ${left}, ${top}`);
        const small = inkBox(files.find(({ name }) => name === 'icon-16.png').bytes);
        assert.ok(Math.max(small[0], small[1]) >= 11, `${label} at 16 px: ${small}`);
      }
      const empty = await session.runTool('text-favicon', { label: '  ' });
      assert.match(empty.error, /Enter one or more letters/);
    },
  },
  {
    tool: 'image-histogram',
    name: 'LK-198 LK-593 means and size belong to the photo, and transparency has its own curve',
    async run({ open }) {
      const session = await open();
      const source = picture('histogram.png', '-seed', '1', '-size', '1200x900', 'plasma:tomato-steelblue');
      const mean = (...args) => Number(magick([source, ...args, '-format', '%[fx:255*mean]', 'info:']));
      const { stats } = await session.runTool('image-histogram', { files: source });
      assert.deepEqual([stats.Dimensions, stats.Bytes, stats.Pixels], ['1200 × 900', String(readFileSync(source).length), '1080000']);
      for (const [name, value] of [['red', mean('-channel', 'R', '-separate')], ['green', mean('-channel', 'G', '-separate')], ['blue', mean('-channel', 'B', '-separate')],
        ['luma', mean('-color-matrix', '.299 .587 .114 .299 .587 .114 .299 .587 .114')]]) assert.ok(Math.abs(Number(stats['Mean ' + name]) - value) <= .6, `Mean ${name} ${stats['Mean ' + name]}, ImageMagick ${value}`);
      const dark = await session.runTool('image-histogram', { files: picture('dark.png', '-size', '90x60', 'gradient:#000000-#404040') });
      const at = colorsOf(dark.files[0].bytes);
      for (let y = 50; y < 300; y += 10) near(at(698, y), [16, 21, 18, 255]);
      const wide = await session.runTool('image-histogram', { files: picture('wide-photo.png', '-size', '20000x40', 'gradient:#000000-#ffffff', '-fill', '#ff0000', '-draw', 'rectangle 0,0 9999,39') });
      assert.deepEqual([wide.stats.Dimensions, wide.stats['Mean red'], wide.stats['Mean blue']], ['20000 × 40', '191', '64']);
      const half = await session.runTool('image-histogram', { files: picture('half.png', '-size', '100x50', 'xc:#ff000080') });
      assert.deepEqual([half.stats['Mean red'], half.stats['Mean luma'], half.stats['Mean alpha']], ['255', '76', '128']);
    },
  },
  {
    tool: 'scan-corrector',
    name: 'LK-199 LK-904 keeps the proportions and all edges, and agrees with ImageMagick',
    async run({ open }) {
      const session = await open();
      const page = picture('page.jpg', '-size', '4032x3024', 'gradient:white-gray', '-fill', 'black', '-draw', 'rectangle 1008,756 3024,2268');
      const bytes = only(await session.runTool('scan-corrector', { files: page }));
      assert.deepEqual(sizeOf(bytes), [2400, 1800]);
      const all = { x1: 0, y1: 0, x2: 100, y2: 0, x3: 100, y3: 100, x4: 0, y4: 100, background: '#ff00ff' };
      assert.equal(largest(rgba(only(await session.runTool('scan-corrector', { files: photo(), ...all }))), rgba(readFileSync(photo()))), 0);
      const tilted = only(await session.runTool('scan-corrector', { files: photo(), x1: 10, y1: 5, x2: 90, y2: 10, x3: 95, y3: 90, x4: 5, y4: 80 }));
      const [width, height] = sizeOf(tilted);
      const reference = magick([photo(), '-interpolate', 'bilinear', '-filter', 'point', '-define', `distort:viewport=${width}x${height}+0+0`, '-distort', 'Perspective', `30,10 0,0 270,20 ${width},0 285,180 ${width},${height} 15,160 0,${height}`, '-alpha', 'on', '-depth', '8', 'rgba:-']);
      assert.ok(largest(rgba(tilted), reference) <= 2);
      const crossed = await session.runTool('scan-corrector', { files: photo(), ...all, x1: 100, x2: 0 });
      assert.match(crossed.error, /top left, top right, bottom right, bottom left/);
    },
  },
  {
    tool: 'barcode-preparer',
    name: 'LK-199 enlarges wide pictures by the same factor in both directions',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('barcode-preparer', { files: picture('wide.png', '-size', '6000x600', 'pattern:checkerboard'), scale: '4x' });
      assert.deepEqual(sizeOf(only(result)), [16384, 1638]);
      assert.match(result.content, /2\.73 times instead of 4 times/);
    },
  },
  {
    tool: 'exif-viewer',
    name: 'LK-464 lists camera and location of JPEG, WebP, HEIC and AVIF files and says when there is nothing',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const entry = (tag, type, count, value) => { const out = Buffer.alloc(12); out.writeUInt16BE(tag); out.writeUInt16BE(type, 2); out.writeUInt32BE(count, 4); Buffer.isBuffer(value) ? value.copy(out, 8) : out.writeUInt32BE(value, 8); return out; };
      const triple = (...values) => { const out = Buffer.alloc(24); values.forEach((value, i) => { out.writeUInt32BE(value, i * 8); out.writeUInt32BE(1, i * 8 + 4); }); return out; };
      // IFD0 at 8 with the model at 38 and the GPS block at 46, whose two positions follow at 100 and 124.
      const tiff = Buffer.concat([Buffer.from([77, 77, 0, 42, 0, 0, 0, 8, 0, 2]), entry(0x110, 2, 8, 38), entry(0x8825, 4, 1, 46), Buffer.alloc(4), Buffer.from('TestCam\0'),
        Buffer.from([0, 4]), entry(1, 2, 2, Buffer.from('N\0')), entry(2, 5, 3, 100), entry(3, 2, 2, Buffer.from('W\0')), entry(4, 5, 3, 124), Buffer.alloc(4), triple(51, 30, 0), triple(0, 6, 0)]);
      const plain = readFileSync(picture('plain.webp', photo(), '-strip', '-define', 'webp:lossless=true'));
      const block = (type, data) => { const head = Buffer.alloc(8); head.write(type); head.writeUInt32LE(data.length, 4); return Buffer.concat([head, data, Buffer.alloc(data.length & 1)]); };
      const body = Buffer.concat([Buffer.from('WEBP'), block('VP8X', Buffer.from([8, 0, 0, 0, 43, 1, 0, 199, 0, 0])), plain.subarray(12), block('EXIF', tiff)]);
      const size = Buffer.alloc(4); size.writeUInt32LE(body.length);
      const plainJPEG = readFileSync(picture('plain.jpg', photo(), '-strip')), head = Buffer.from([255, 0xe1, 0, tiff.length + 8]);
      const jpeg = file('gps.jpg', Buffer.concat([plainJPEG.subarray(0, 2), head, Buffer.from('Exif\0\0'), tiff, plainJPEG.subarray(2)]));
      const files = [jpeg, file('gps.webp', Buffer.concat([Buffer.from('RIFF'), size, body])), picture('gps.avif', jpeg), picture('gps.heic', jpeg), file('avifenc.avif', avifSample), file('heif-enc.heic', heicSample)];
      for (const [i, path] of files.entries()) for (const id of i < 4 ? ['exif-viewer', 'image-metadata'] : ['exif-viewer']) {
        const { content } = await session.runTool(id, { files: path });
        assert.match(content, /TestCam/, path);
        assert.match(content, /latitude 51\.5/, path);
        assert.match(content, /longitude -0\.1/, path);
      }
      assert.match((await session.runTool('exif-viewer', { files: join(folder, 'plain.webp') })).content, /No EXIF, GPS, XMP or IPTC data was found/);
      assert.match((await session.runTool('exif-viewer', { files: picture('plain.gif', photo()) })).content, /cannot be read here/);
    },
  },
  {
    tool: 'photo-editor',
    name: 'LK-588 overlays and annotations stay in place and keep their colors',
    async run({ open }) {
      const white = picture('white.png', '-size', '300x200', 'xc:white');
      const layers = picture('overlay.png', '-size', '40x20', 'xc:#ff0000', '-fill', '#0000ff', '-draw', 'rectangle 20,0 39,19');
      const session = await open();
      const plain = { files: white, layers, layerX: 10, layerY: 10, shape: 'Rectangle', shapeX: 100, shapeY: 60, shapeWidth: 80, horizontal: false, vertical: false, angle: 0, brightness: 100, filter: 'None', layerWidth: 0 };
      for (const change of [{}, { horizontal: true }, { vertical: true }, { angle: 90 }, { brightness: 50 }, { filter: 'Hue shift' }, { filter: 'Blur' }, { filter: 'Pixelate' }]) {
        const at = colorsOf(only(await session.runTool('photo-editor', { ...plain, ...change })));
        const name = JSON.stringify(change);
        assert.deepEqual([at(11, 11), at(48, 28), at(100, 90)], [[255, 0, 0, 255], [0, 0, 255, 255], [239, 111, 98, 255]], name);
      }
    },
  },
  {
    tool: 'photo-editor',
    name: 'LK-588 the preview shows exactly the pixels of the file, also with grain and as JPEG',
    async run({ open }) {
      const session = await open();
      const overlay = picture('overlay2.png', '-size', '64x40', 'gradient:#ff0000-#0000ff80');
      for (const values of [{ filter: 'Grain', amount: 80, angle: 30, format: 'PNG' }, { filter: 'None', angle: 45, format: 'JPEG', quality: 100, caption: 'Hello' }]) {
        const bytes = only(await session.runTool('photo-editor', { files: photo(), layers: overlay, layerWidth: 30, ...values }));
        const shown = await previewOf(session);
        assert.deepEqual([shown.width, shown.height], sizeOf(bytes));
        const saved = rgba(bytes);
        // Firefox and WebKit write the color of a pixel that is partly clear one step higher or lower into a PNG.
        const rounded = inWebKit || engine === 'firefox', seen = (data) => data.map((value, i) => i % 4 === 3 || !rounded ? value : Math.round(value * data[i - i % 4 + 3] / 255));
        if (values.format === 'PNG') assert.ok(largest(seen(saved), seen(shown.data)) <= (rounded ? 2 : 0));
        else { near([...saved.subarray(0, 4)], [255, 255, 255, 255]); near([...shown.data.subarray(0, 4)], [255, 255, 255, 255]); }
      }
    },
  },
  {
    tool: 'phash-duplicates',
    name: 'LK-589 LK-903 compares HEIC and SVG files, shows full names and names unreadable files',
    async run({ open }) {
      const session = await open();
      const heic = picture('phone.heic', photo()), svg = file('drawing.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="60" height="60" fill="red"/><circle cx="80" cy="30" r="20" fill="blue"/></svg>');
      const result = await session.runTool('phash-duplicates', { files: [heic, photo(), svg, file('copy.svg', readFileSync(svg)), file('broken.jpg', 'no picture')] });
      assert.deepEqual([result.stats.Images, result.stats['Not read'], result.stats.Groups], ['4', '1', '2']);
      assert.deepEqual(result.table.map(row => row[1]), ['phone.heic', 'photo.png', 'drawing.svg', 'copy.svg']);
      assert.match(result.content, /Not compared, because this file could not be read: broken\.jpg/);
      // Smaller and compressed copies belong together, and another picture does not.
      const copies = [photo(), picture('photo-small.png', photo(), '-resize', '37%'), picture('photo-low.jpg', photo(), '-quality', '40'), picture('other.png', '-seed', '20', '-size', '300x200', 'plasma:tomato-steelblue')];
      assert.deepEqual((await session.runTool('phash-duplicates', { files: copies })).table.map(row => row[1]), ['photo.png', 'photo-small.png', 'photo-low.jpg']);
      assert.match((await session.runTool('phash-duplicates', { files: [file('broken.jpg', 'no picture')] })).error, /broken\.jpg/);
    },
  },
  {
    tool: 'code-to-image',
    name: 'LK-591 LK-592 wide characters fit in the picture, and tabs indent by four columns',
    async run({ open }) {
      const session = await open();
      const line = '今天天气很好我们一起去公园散步看花喝茶聊天真开心啊';
      const wide = only(await session.runTool('code-to-image', { source: line }));
      const [ink, , left] = inkBox(wide), [width] = sizeOf(wide);
      const short = inkBox(only(await session.runTool('code-to-image', { source: line.slice(0, 12) })));
      assert.ok(Math.abs(ink / short[0] - line.length / 12) < .05, `${ink} px for ${line.length} characters, ${short[0]} px for 12`);
      assert.ok(width - left - ink >= 20, `${width - left - ink} px beside the text`);
      const code = await session.runTool('code-to-image', { source: '|\n\t|\n\t\t|\nab\t|\n        |' });
      const bytes = only(code), [across] = sizeOf(bytes);
      const lefts = [0, 1, 2, 3, 4].map(row => { const data = rgba(magick(['-', '-crop', `${across}x24+0+${40 + row * 30}`, '+repage', 'png:-'], bytes)); let last = -1; for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - 0x1f) > 60) last = Math.max(last, i / 4 % across); return last; });
      const step = lefts[1] - lefts[0];
      assert.ok(step > 38 && step < 56, `one tab is ${step} px`);
      assert.deepEqual([lefts[2], lefts[3]], [lefts[4], lefts[1]]);
      // Large letters are not cut off at the top.
      for (const source of ['漢字', 'Å(f){']) {
        const [, , , top] = inkBox(only(await session.runTool('code-to-image', { source, fontSize: 72 })));
        assert.ok(top >= 20 && top < 60, `${source} starts ${top} px from the top`);
      }
      const long = await session.runTool('code-to-image', { source: 'x'.repeat(3000), fontSize: 20 });
      assert.match(long.content, /One line is too long for one picture and cut off/);
      assert.match((await session.runTool('code-to-image', { source: '\n'.repeat(900) })).error, /room for 543 lines/);
    },
  },
  {
    tool: 'lut-applier',
    name: 'LK-594 follows the input range that a color table declares',
    async run({ open }) {
      const session = await open();
      const cube = (head, max) => { const rows = []; for (let b = 0; b < 5; b++) for (let g = 0; g < 5; g++) for (let r = 0; r < 5; r++) rows.push([r, g, b].map(value => value / 4 * max).join(' ')); return `LUT_3D_SIZE 5\n${head}\n${rows.join('\n')}\n`; };
      for (const [name, head, max] of [['domain', 'DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2', 2], ['range', 'LUT_3D_INPUT_RANGE 0.0 2.0', 2], ['usual', '', 1]]) {
        const bytes = only(await session.runTool('lut-applier', { files: photo(), lut: file(name + '.cube', cube(head, max)) }));
        assert.ok(largest(rgba(bytes), rgba(readFileSync(photo()))) <= 1, name);
      }
    },
  },
  {
    tool: 'gamma-correction',
    name: 'LK-901 has a gamma field, changes the photo by default and still reads stored strengths',
    async run({ open }) {
      const session = await open();
      const expected = gamma => rgba(magick([photo(), '-channel', 'RGB', '-gamma', String(gamma), 'png:-']));
      assert.ok(largest(rgba(only(await session.runTool('gamma-correction', { files: photo() }))), expected(1.5)) <= 1);
      assert.ok(largest(rgba(only(await session.runTool('gamma-correction', { files: photo(), gamma: .5 }))), expected(.5)) <= 1);
      assert.match(await session.page.locator('#tool-form').textContent(), /1 changes nothing, more brightens, less darkens/);
      // A preset and a draft from version 1.1.0, where 100 meant an exponent of 1/2.
      await stored(session.page, 'presets', { 'gamma-correction': { Bright: { amount: 100 } } });
      await stored(session.page, 'draft:gamma-correction', { amount: 0 });
      await session.page.reload();
      await session.openTool('gamma-correction');
      assert.equal(await session.page.locator('[name=gamma]').inputValue(), '0.5');
      await session.page.locator('#preset-select').selectOption('Bright');
      assert.equal(await session.page.locator('[name=gamma]').inputValue(), '2');
    },
  },
  {
    tool: 'colorize-image',
    name: 'LK-902 only shows the color that has an effect, and Duotone keeps both',
    async run({ open }) {
      const session = await open();
      const fields = () => session.page.locator('#tool-form [name]').evaluateAll(nodes => nodes.map(node => node.name));
      await session.openTool('colorize-image');
      assert.deepEqual(await fields(), ['files', 'ink']);
      const at = colorsOf(only(await session.runTool('colorize-image', { files: picture('blackwhite.png', '-size', '10x10', 'gradient:black-white'), ink: '#204080' })));
      near(at(5, 0), [32, 64, 128, 255]); near(at(5, 9), [255, 255, 255, 255]);
      const duotone = colorsOf(only(await session.runTool('duotone-generator', { files: join(folder, 'blackwhite.png'), ink: '#204080', light: '#ffee00' })));
      near(duotone(5, 9), [255, 238, 0, 255]);
    },
  },
  {
    tool: 'image-crop',
    name: 'the preview of a tiny picture is enlarged so that its area can be chosen',
    async run({ open }) {
      const session = await open();
      await session.runTool('image-crop', { files: picture('tiny.png', '-size', '16x8', 'xc:#ff0000'), x: 4, y: 2, width: 8, height: 4 });
      const shown = await previewOf(session);
      assert.deepEqual([shown.width, shown.height], [480, 240]);
      near([...shown.data.subarray((120 * 480 + 240) * 4, (120 * 480 + 240) * 4 + 4)], [255, 0, 0, 255]);
      assert.ok(shown.data[(120 * 480 + 40) * 4] < 160);
      // Areas smaller than 8 pixels can be drawn, and never reach out of the picture. The mouse stays in the window: outside of it,
      // Playwright's Firefox gives wrong places and says that no button is held.
      const drag = async (values, from, to) => {
        await session.runTool('image-crop', { files: join(folder, 'tiny.png'), ...values });
        await previewOf(session);
        const canvas = session.page.locator('.canvas-output canvas');
        await canvas.scrollIntoViewIfNeeded();
        const box = await canvas.boundingBox(), at = ([x, y]) => [box.x + x / 16 * box.width, box.y + y / 8 * box.height];
        await session.page.mouse.move(...at(from));
        await session.page.mouse.down();
        await session.page.mouse.move(...at(to), { steps: 4 });
        await session.page.mouse.up();
        return formValues(session.page);
      };
      const area = (x, y, width, height) => ({ x: String(x), y: String(y), width: String(width), height: String(height) });
      assert.deepEqual(await drag({ x: 12, y: 0, width: 2, height: 2 }, [4, 2], [8, 6]), area(4, 2, 4, 4));
      assert.deepEqual(await drag({ x: 0, y: 0, width: 2, height: 2 }, [10, 5], [17, 14]), area(10, 5, 6, 3));
      assert.deepEqual(await drag({ x: 4, y: 2, width: 4, height: 4 }, [6, 4], [17, 0]), area(12, 0, 4, 4));
    },
  },
  {
    tool: 'image-crop',
    name: 'LK-195 areas and sizes above 10,000 pixels can be drawn, typed and exported',
    async run({ open }) {
      const session = await open(), { page } = session;
      // Red, 1,000 green pixels in the middle and blue at the end, so that a wrong position shows.
      const wide = picture('panorama.png', '-size', '12000x300', 'xc:#ff0000', '-fill', '#00ff00', '-draw', 'rectangle 5500,0 6499,299', '-fill', '#0000ff', '-draw', 'rectangle 11500,0 11999,299');
      const drawArea = async id => {
        await session.runTool(id, { files: wide, x: 0, y: 0, width: 400, height: 40 });
        await previewOf(session);
        const canvas = page.locator('.canvas-output canvas');
        await canvas.scrollIntoViewIfNeeded();
        const box = await canvas.boundingBox(), at = (x, y) => [box.x + x / 12000 * box.width, box.y + y / 300 * box.height];
        await page.mouse.move(...at(700, 240));
        await page.mouse.down();
        await page.mouse.move(...at(11700, 60), { steps: 4 });
        await page.mouse.up();
        const { x, width } = await formValues(page);
        assert.ok(Math.abs(x - 700) < 30 && Math.abs(width - 11000) < 60, `${id}: ${x}, ${width}`);
        assert.equal(await page.evaluate(() => document.querySelector('#tool-form').checkValidity()), true, id);
      };
      for (const id of ['image-crop', 'circle-crop', 'image-redact', 'image-pixelate']) await drawArea(id);
      const area = { files: wide, x: 700, y: 10, width: 11000, height: 40 };
      const cropped = only(await session.runTool('image-crop', area)), at = colorsOf(cropped);
      assert.deepEqual(sizeOf(cropped), [11000, 40]);
      for (const [x, color] of [[4799, [255, 0, 0, 255]], [4800, [0, 255, 0, 255]], [5800, [255, 0, 0, 255]], [10800, [0, 0, 255, 255]], [10999, [0, 0, 255, 255]]]) assert.deepEqual(at(x, 20), color);
      const circle = only(await session.runTool('circle-crop', area));
      assert.deepEqual(sizeOf(circle), [40, 40]);
      assert.deepEqual(colorsOf(circle)(20, 20), [0, 255, 0, 255]);
      const covered = colorsOf(only(await session.runTool('image-redact', area)));
      for (const [x, color] of [[699, [255, 0, 0, 255]], [700, [0, 0, 0, 255]], [11699, [0, 0, 0, 255]], [11700, [0, 0, 255, 255]]]) assert.deepEqual(covered(x, 20), color);
      const batch = await session.runTool('batch-crop', area);
      assert.equal(batch.error, undefined);
      assert.equal(batch.stats.Images, '1');
      // The size fields allow what a picture can have, and no more.
      const sized = values => session.runTool('image-resize', { files: wide, height: 0, ...values });
      assert.deepEqual(sizeOf(only(await sized({ width: 16384 }))), [16384, 410]);
      assert.deepEqual(sizeOf(only(await session.runTool('photo-editor', { files: wide, x: 500, cropWidth: 11000, width: 10500 }))), [10500, 286]);
      await page.locator('[name=width]').fill('16385');
      assert.equal(await page.evaluate(() => document.querySelector('#tool-form').checkValidity()), false);
    },
  },
  {
    tool: 'thumbnail-ab-sheet',
    name: 'LK-907 shows the whole last row when there are more than three rows',
    async run({ open }) {
      const session = await open();
      const bytes = only(await session.runTool('thumbnail-ab-sheet', { files: Array(10).fill(picture('red.png', '-size', '64x36', 'xc:#ff0000')) }));
      assert.deepEqual(sizeOf(bytes), [1304, 1848]);
      near(colorsOf(bytes)(100, 1839), [255, 0, 0, 255]);
    },
  },
];
