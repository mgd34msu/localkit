// For the checks of the Image Editor: opens it with a picture, works its controls and reads the result.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

export const [red, blue, white, none] = [[255, 0, 0, 255], [0, 0, 255, 255], [255, 255, 255, 255], [0, 0, 0, 0]];
export const png = (name, ...drawing) => ({ name, mimeType: 'image/png', buffer: execFileSync('magick', [...drawing, 'png:-'], { timeout: 240000, maxBuffer: 1 << 26 }) });
export const blocks = () => png('blocks.png', '-size', '400x300', 'xc:white', '-fill', '#ff0000', '-draw', 'rectangle 50,50 149,149', '-fill', '#0000ff', '-draw', 'rectangle 200,100 299,199');
export const plain = (name, size, color) => png(name, '-size', size, 'xc:' + color);
export const near = (actual, expected, room = 2, about = '') =>
  assert.ok(actual.length === expected.length && actual.every((value, i) => Math.abs(value - expected[i]) <= room), `${about} ${actual} instead of ${expected}`);

export async function editor(open, file = blocks(), options = {}) {
  const session = await open({ viewport: { width: 1500, height: 1100 }, ...options });
  session.page.setDefaultTimeout(40000); // for a busy computer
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
        for (let i = 0; i < 3000 && !holder.querySelector('a'); i++) await new Promise((resolve) => setTimeout(resolve, 20));
        const bitmap = await createImageBitmap(await (await fetch(holder.querySelector('a').href)).blob());
        const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true });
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
      await page.waitForFunction(() => /^Loaded/.test(document.querySelector('.pixlr-editor > [role=status]')?.textContent), null, { timeout: 60000 });
    },
    says: (pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('.pixlr-editor > [role=status]')?.textContent || ''), pattern.source)
      .catch(async () => assert.fail(`The status line says "${await status()}" instead of ${pattern}`)),
    clean: () => assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []),
  };
  if (file) await it.open(file);
  return it;
}
