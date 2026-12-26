// What Firefox and WebKit do in another way than Chromium. GitHub runs these in all three browsers.
import assert from 'node:assert/strict';
import { toolCommand } from '../fixtures.mjs';

// A camera whose picture comes only when the video element gets the stream a second time, as it happens in WebKit.
const lateCamera = () => {
  const { get, set } = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject'), given = new WeakMap();
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
    get() { return given.get(this)?.stream ?? get.call(this); },
    set(stream) {
      const times = given.get(this)?.times ?? 0;
      if (stream) given.set(this, { stream, times: times + 1 }); else if (times) given.set(this, { stream: null, times });
      set.call(this, stream && !times ? null : stream);
    },
  });
  // Safari forgets what is added to navigator.mediaDevices itself.
  MediaDevices.prototype.getUserMedia = async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 240 }), context = canvas.getContext('2d');
    setInterval(() => { context.fillStyle = `rgb(200, ${Math.random() * 50}, 0)`; context.fillRect(0, 0, 320, 240); }, 50);
    return canvas.captureStream(20);
  };
};

// A film that the browser refuses twice and then opens, as WebKit on Linux does while the computer is busy.
const refusedTwice = () => {
  globalThis.GestureEvent ??= class {};
  Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'Linux x86_64' });
  const { get, set } = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src'), { load } = HTMLMediaElement.prototype, waiting = new WeakMap();
  const next = (video) => {
    const film = waiting.get(video);
    if (!film) return false;
    if (film.refusals++ < 2) set.call(video, URL.createObjectURL(new Blob(['no film']))); else { waiting.delete(video); set.call(video, film.address); }
    return true;
  };
  window.films = 0;
  Object.defineProperty(HTMLMediaElement.prototype, 'src', { configurable: true, get, set(address) { if (!/^blob:/.test(address)) { set.call(this, address); return; } window.films++; waiting.set(this, { address, refusals: 0 }); next(this); } });
  HTMLMediaElement.prototype.load = function () { if (!next(this)) load.call(this); };
};

export const checks = [
  ...['video-trim-widget', 'video-suite'].map((tool) => ({
    tool,
    name: `a film that the browser refuses at the first tries is opened in ${tool}`,
    async run({ open }) {
      const page = await (await open({ init: refusedTwice })).openTool(tool);
      const film = toolCommand('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x120:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-f', 'mp4', '-movflags', 'frag_keyframe', '-']);
      await page.locator('#tool-widget input[type=file]').first().setInputFiles({ name: 'film.mp4', mimeType: 'video/mp4', buffer: film });
      await page.waitForFunction(() => /^(Loaded|Added)|cannot|could not/i.test(document.querySelector('#tool-widget [role=status]').textContent), null, { timeout: 20000 });
      assert.match(await page.locator('#tool-widget [role=status]').first().textContent(), /^(Loaded|Added)/);
      assert.ok(await page.evaluate(() => window.films));
    },
  })),
  ...['video-trim-widget', 'video-suite'].map((tool) => ({
    tool,
    name: `a picture with the name of a film is refused in ${tool}`,
    async run({ open }) {
      const page = await (await open()).openTool(tool);
      await page.locator('#tool-widget input[type=file]').first().setInputFiles({ name: 'picture.mp4', mimeType: 'video/mp4', buffer: toolCommand('magick', ['-size', '64x48', 'xc:red', 'png:-']) });
      await page.waitForFunction(() => /picture\.mp4/.test(document.querySelector('#tool-widget [role=status]').textContent) && !/^(Reading|Opening|Loading|Adding)/.test(document.querySelector('#tool-widget [role=status]').textContent), null, { timeout: 20000 });
      assert.match(await page.locator('#tool-widget [role=status]').first().textContent(), /cannot|could not/);
      assert.equal(await page.locator('[data-clip]').count(), 0);
    },
  })),
  ...['webcam-photo', 'barcode-scanner', 'camera-filters'].map((tool) => ({
    tool,
    name: `the picture of a camera that does not begin at once in ${tool} comes with the next try`,
    async run({ open }) {
      const page = await (await open({ init: lateCamera })).openTool(tool);
      if (tool !== 'camera-filters') await page.click('#tool-widget [data-start]');
      await page.waitForFunction(() => document.querySelector('#tool-widget video').videoWidth === 320, null, { timeout: 20000 });
    },
  })),
  {
    tool: 'data-suite',
    name: 'the whole cell that Tab reaches is in view, forwards and backwards',
    async run({ open }) {
      const page = await (await open()).openTool('data-suite');
      await page.locator('[data-open]').setInputFiles({ name: 'wide.csv', mimeType: 'text/csv', buffer: Buffer.from(`${Array.from({ length: 24 }, (_, i) => i).join()}\n`.repeat(3)) });
      await page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent.startsWith('Loaded wide'));
      await page.locator('[data-cell-r="1"][data-cell-c="0"]').click();
      for (const [key, step] of [['Tab', 1], ['Shift+Tab', -1]]) for (let c = step > 0 ? 1 : 18; step > 0 ? c < 20 : c > 3; c += step) {
        await page.keyboard.press(key);
        // Browsers scroll a moment later, so the place counts that it still has after some pictures of the page.
        const seen = await page.evaluate(async () => {
          for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
          const cell = document.activeElement, own = cell.getBoundingClientRect(), box = cell.closest('[data-grid-scroll]').getBoundingClientRect();
          return [Number(cell.dataset.cellC), Math.round(Math.min(own.right, box.right) - Math.max(own.left, box.left) - own.width)];
        });
        assert.deepEqual(seen, [c, 0], key);
      }
    },
  },
  {
    tool: 'data-suite',
    name: 'the cell that a key reaches is in view when the browser takes the scrolling back',
    async run({ open }) {
      // Firefox does that on a busy computer.
      const init = () => addEventListener('keydown', ({ key }) => {
        if (key !== 'PageDown') return;
        const box = document.querySelector('[data-grid-scroll]'), top = box?.scrollTop;
        if (box) requestAnimationFrame(() => { window.taken ||= box.scrollTop !== top; box.scrollTop = top; });
      }, true);
      const page = await (await open({ init })).openTool('data-suite');
      await page.locator('[data-open]').setInputFiles({ name: 'long.csv', mimeType: 'text/csv', buffer: Buffer.from('n\n' + Array.from({ length: 2000 }, (_, i) => i).join('\n')) });
      await page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent.startsWith('Loaded long'));
      await page.locator('[data-cell-r="1"][data-cell-c="0"]').click();
      for (let i = 0; i < 3; i++) await page.keyboard.press('PageDown');
      await page.waitForFunction(() => {
        const cell = document.activeElement.getBoundingClientRect(), box = document.querySelector('[data-grid-scroll]').getBoundingClientRect();
        return cell.top >= document.querySelector('[data-grid-head]').getBoundingClientRect().bottom - 1 && cell.bottom <= box.bottom + 1;
      }, null, { timeout: 10000 });
      assert.ok(await page.evaluate(() => window.taken && Number(document.activeElement.dataset.cellR) > 10));
    },
  },
  {
    tool: 'word-counter',
    name: 'a message is on the screen for its time when the page is busy as it comes',
    async run({ open }) {
      const page = await (await open()).openTool('word-counter');
      await page.locator('#tool-form textarea').fill('a'.repeat(20000));
      await page.evaluate(() => {
        const watch = new MutationObserver(() => {
          const notice = document.getElementById('notice');
          if (!/too large/.test(notice?.textContent)) return;
          if (!window.free) { const begin = performance.now(); while (performance.now() - begin < 5000); window.free = performance.now(); }
          if (notice.hidden) window.gone = performance.now() - window.free;
        });
        watch.observe(document.body, { childList: true, subtree: true, attributeFilter: ['hidden'] });
      });
      await page.locator('[data-action="copy-link"]').click();
      await page.waitForFunction(() => window.gone, null, { timeout: 20000 });
      assert.ok(await page.evaluate(() => window.gone) > 3000, `${await page.evaluate(() => window.gone)} ms`);
    },
  },
  {
    tool: 'gradient-generator',
    name: 'Tab reaches every color field of a page, forwards and backwards',
    async run({ open }) {
      const session = await open(), page = await session.openTool('gradient-generator');
      const focused = () => page.evaluate(() => [...document.querySelectorAll('#tool-form input[type=color]')].indexOf(document.activeElement));
      const colors = await page.locator('#tool-form input[type=color]').count(), passed = [];
      assert.ok(colors >= 2, `${colors} color fields`);
      const walk = async (key) => {
        const seen = [];
        for (let i = 0; i < 60 && seen.length < colors; i++) {
          await page.keyboard.press(key);
          const at = await focused();
          if (at >= 0) seen.push(at);
        }
        passed.push(seen);
      };
      await page.locator('#tool-form').evaluate((form) => { form.tabIndex = -1; form.focus(); });
      await walk('Tab');
      await page.keyboard.press('Tab');
      assert.equal(await focused(), -1, 'Tab goes on from the last color field');
      await walk('Shift+Tab');
      const all = Array.from({ length: colors }, (_, i) => i);
      assert.deepEqual(passed, [all, all.toReversed()]);
    },
  },
];
