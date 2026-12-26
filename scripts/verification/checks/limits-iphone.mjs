// What an iPhone does otherwise: it zooms in on fields with small letters, shows only videos on the full screen, sends a text
// that is dropped on its bars to a search engine, and has its own words when there is no camera.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { engine, onMac } from '../other-browsers.mjs';

// What LocalKit goes by to recognize an iPhone or iPad
const asIphone = () => { window.GestureEvent ??= class {}; Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 }); };
const errors = (session) => session.log.filter((line) => line.startsWith('pageerror'));
const box = (locator) => locator.evaluate((node) => { const { left, top, width, height } = node.getBoundingClientRect(); return [left, top, width, height].map(Math.round); });
// What a drag of this element would give to another program
const carried = (locator) => locator.evaluate((node) => {
  const dataTransfer = new DataTransfer();
  node.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }));
  node.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer }));
  return [...dataTransfer.types].map((type) => [type, dataTransfer.getData(type)]);
});

// 45 seconds of noise in 16 bits, 8 MB
function longSound() {
  const samples = 48000 * 45 * 2, file = Buffer.alloc(44 + samples * 2);
  file.write('RIFF', 0); file.writeUInt32LE(36 + samples * 2, 4); file.write('WAVEfmt ', 8); file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20); file.writeUInt16LE(2, 22); file.writeUInt32LE(48000, 24); file.writeUInt32LE(192000, 28);
  file.writeUInt16LE(4, 32); file.writeUInt16LE(16, 34); file.write('data', 36); file.writeUInt32LE(samples * 2, 40);
  for (let i = 0, value = 1; i < samples; i++) { value = value * 16807 % 2147483647; file.writeInt16LE(value % 20000 - 10000, 44 + i * 2); }
  return file;
}

export const checks = [
  {
    tool: 'word-counter',
    name: 'an iPhone does not zoom in on a field, and other browsers keep their zoom with two fingers',
    async run({ open }) {
      for (const isPhone of [true, false]) {
        const session = await open(isPhone && { init: asIphone });
        if (!isPhone && await session.page.evaluate(() => 'GestureEvent' in window && navigator.maxTouchPoints > 1)) continue;
        await session.openTool('word-counter');
        assert.equal(await session.page.locator('meta[name=viewport]').getAttribute('content'), 'width=device-width, initial-scale=1' + (isPhone ? ', maximum-scale=1' : ''));
        await session.close();
      }
    },
  },
  {
    tool: 'pdf-presentation',
    name: 'without a full screen for pages, the slide fills the window, and the button and Escape end that',
    async run({ open, fixtures }) {
      const session = await open({ init: () => { delete Element.prototype.requestFullscreen; }, viewport: { width: 390, height: 760 } }), page = await session.openTool('pdf-presentation');
      await page.locator('#tool-form [name=files]').setInputFiles(join(await fixtures(), 'document.pdf'));
      await page.locator('#tool-form #run').click();
      const controls = page.getByRole('group', { name: 'PDF presentation controls' }), panel = page.locator('.output-panel'), before = await box(panel);
      await controls.getByRole('button', { name: 'Full screen', exact: true }).click();
      const leave = controls.getByRole('button', { name: 'Exit full screen' });
      await leave.waitFor();
      const size = await page.evaluate(() => [innerWidth, innerHeight]);
      assert.deepEqual(await box(panel), [0, 0, ...size]);
      // The whole slide is there, and nothing of the page lies above it.
      const [left, top, width, height] = await box(panel.locator('canvas')), natural = await panel.locator('canvas').evaluate((node) => node.width);
      assert.ok(left >= 0 && top >= 0 && left + width <= size[0] && top + height <= size[1] && width >= Math.min(size[0] * 0.8, natural), `The slide is at ${[left, top, width, height]}`);
      assert.ok(await page.evaluate(([width, height]) => [[8, 8], [width - 8, 8], [8, height - 8], [width - 8, height - 8]].every(([x, y]) => document.elementFromPoint(x, y).closest('.output-panel')), size));
      await page.keyboard.press('ArrowRight');
      await controls.getByText('Page 2 of 3').waitFor();
      await leave.click();
      assert.deepEqual(await box(panel.locator('.panel-heading')).then(([, , width]) => width <= before[2]), true);
      await controls.getByRole('button', { name: 'Full screen', exact: true }).click();
      await leave.waitFor();
      await page.keyboard.press('Escape');
      await controls.getByRole('button', { name: 'Full screen', exact: true }).waitFor();
      assert.equal(await panel.evaluate((node) => getComputedStyle(node).position === 'fixed'), false);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'kanban-board',
    name: 'a card that is dropped outside of the page gives its text to nobody, and moves inside of it',
    async run({ open }) {
      const session = await open(), page = await session.openTool('kanban-board');
      const types = await carried(page.locator('.kanban-card').first());
      assert.deepEqual(types.map(([type]) => type), ['application/x-localkit-card']);
      await page.locator('[data-column-id=todo] .kanban-card').dragTo(page.locator('[data-column-id=done]'));
      await page.locator('[data-column-id=done] .kanban-card').waitFor();
      assert.match(await page.locator('#tool-widget [role=status]').textContent(), /^Card moved: Done, 1 of 1\.$/);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'video-suite',
    name: 'a clip that is dropped outside of the page gives its name to nobody',
    async run({ open, fixtures }) {
      const session = await open(), page = await session.openTool('video-suite');
      await page.locator('[data-add-clips]').setInputFiles(join(await fixtures(), 'video.mp4'));
      const card = page.locator('.clip-card').first();
      await card.waitFor();
      assert.deepEqual(await carried(card), [['application/x-localkit-clip', '0']]);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'video-suite',
    name: 'a film shows its picture before it is played, in the preview and on its card, and one that is cut shows its beginning',
    async run({ open, fixtures }) {
      // On a busy computer WebKit on Linux forgets a place that stands in the address of a film. Only iPhones get such an address.
      const isPhone = engine !== 'webkit' || onMac;
      const session = await open(isPhone && { init: asIphone }), page = await session.openTool('video-suite'), preview = page.locator('[data-preview]');
      const film = join(await fixtures(), 'video.mp4');
      await page.locator('[data-add-clips]').setInputFiles(film);
      await page.locator('.clip-card img').waitFor();
      const isThere = (at) => page.waitForFunction((at) => { const video = document.querySelector('[data-preview]'); return video.readyState > 1 && !video.seeking && Math.abs(video.currentTime - at) < 0.01; }, at);
      await isThere(0);
      assert.match(await preview.getAttribute('src'), isPhone ? /^blob:.*#t=0\.001$/ : /^blob:[^#]+$/);
      await page.locator('[data-trim-start]').fill('1');
      await page.locator('[data-trim-start]').blur();
      await isThere(1);
      await page.locator('[data-add-clips]').setInputFiles({ name: 'other.mp4', mimeType: 'video/mp4', buffer: await readFile(film) });
      await page.locator('.clip-card').nth(1).waitFor();
      await page.locator('.clip-card').nth(1).click();
      await isThere(0);
      await page.locator('.clip-card').first().click();
      await isThere(1);
      assert.match(await preview.getAttribute('src'), isPhone ? /#t=1$/ : /^blob:[^#]+$/);
      assert.deepEqual(errors(session), []);
    },
  },
  ...[
    ['social-suite', 'a headline', async () => {}, [0.5, 0.82], [0.5, 0.2], (page) => page.locator('[data-text-y="0"]').inputValue()],
    ['vector-suite', 'a shape', async (page) => {
      await page.locator('[data-open]').setInputFiles({ name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300"><rect x="100" y="200" width="100" height="80"/></svg>') });
      await page.locator('#tool-widget [role=status]').filter({ hasText: 'Imported a.svg' }).first().waitFor();
    }, [0.5, 0.8], [0.5, 0.2], (page) => page.locator('[data-stage]').evaluate((node) => node.getContext('2d').getImageData(node.width * 0.5, node.height * 0.9, 1, 1).data.join())],
  ].map(([tool, what, prepare, on, beside, where]) => ({
    tool,
    name: `on a phone a finger moves ${what} that it touches, and scrolls the page beside it`,
    async run({ open }) {
      const session = await open({ viewport: { width: 390, height: 740 }, context: { hasTouch: true, isMobile: true } }), page = await session.openTool(tool), client = await page.context().newCDPSession(page);
      await prepare(page);
      const swipe = async (from, by) => {
        const box = await page.locator('[data-stage]').evaluate((node) => { node.scrollIntoView({ block: 'center', behavior: 'instant' }); const { left, top, width, height } = node.getBoundingClientRect(); return { left, top, width, height }; });
        await page.waitForTimeout(200);
        const points = (far) => [{ x: box.left + box.width * from[0], y: box.top + box.height * from[1] + far }], before = [await page.evaluate(() => scrollY), await where(page)];
        await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(0) });
        for (let i = 1; i <= 8; i++) { await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(by * i / 8) }); await page.waitForTimeout(16); }
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitForTimeout(400);
        return [await page.evaluate(() => scrollY) !== before[0], await where(page) !== before[1]];
      };
      assert.deepEqual(await swipe(beside, -60), [true, false], 'Beside it');
      assert.deepEqual(await swipe(on, -60), [false, true], 'On it');
      assert.deepEqual(errors(session), []);
    },
  })),
  {
    tool: 'document-suite',
    name: 'menus without a style of their own have the text color of the page, not the blue of iOS 18, which is hard to read',
    async run({ open }) {
      const session = await open();
      for (const id of ['document-suite', 'kanban-board', 'video-suite']) {
        const page = await session.openTool(id), menu = page.locator('#tool-widget select').first();
        await menu.waitFor();
        const [color, ink] = await menu.evaluate((node) => {
          const sample = document.body.appendChild(document.createElement('i'));
          sample.style.color = 'var(--ink)';
          return [node, sample].map((part) => getComputedStyle(part).color);
        });
        assert.equal(color, ink, id);
      }
      assert.deepEqual(errors(session), []);
    },
  },
  {
    name: 'the actions in the search list look like the tools above them, and no button has the color that the browser gives it',
    async run({ open }) {
      const session = await open(), page = await session.openTool('snake-game');
      const own = (selector) => page.locator(selector).first().evaluate((node) => {
        const sample = document.body.appendChild(document.createElement('i'));
        sample.style.color = 'var(--ink)';
        return [getComputedStyle(node).color, getComputedStyle(sample).color];
      });
      let [color, ink] = await own('[data-dir=up]');
      assert.equal(color, ink, 'Snake Game');
      await page.locator('.topbar [data-action=search]').click();
      const actions = page.locator('#search-results button'), tools = page.locator('#search-results a');
      await actions.first().waitFor();
      const [action, tool] = [await box(actions.first()), await box(tools.first())];
      assert.deepEqual([action[0], action[2]], [tool[0], tool[2]], 'Left side and width');
      assert.deepEqual(await actions.last().evaluate((node) => { const { backgroundColor, borderTopWidth, textAlign } = getComputedStyle(node); return [backgroundColor, borderTopWidth, textAlign]; }), ['rgba(0, 0, 0, 0)', '0px', 'start']);
      [color, ink] = await own('#search-results button');
      assert.equal(color, ink, 'Search list');
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'bubble-level',
    name: 'on an iPad, which counts the angle of its screen from the long side, sideways is not taken for forward',
    async run({ open }) {
      const session = await open({ init: () => {
        Object.defineProperty(window, 'orientation', { configurable: true, get: () => window.turned ?? 0 });
        Object.defineProperty(ScreenOrientation.prototype, 'angle', { get: () => ((window.turned ?? 0) + 90) % 360 });
        addEventListener('deviceorientation', (event) => { if (event.isTrusted) event.stopImmediatePropagation(); }, true);
      } }), page = await session.openTool('bubble-level'), status = page.locator('#tool-widget [role=status]');
      const tilt = (turned, gamma, beta) => page.evaluate(([turned, gamma, beta]) => {
        window.turned = turned;
        let event;
        try { event = new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta, gamma }); } catch {
          event = document.createEvent('DeviceOrientationEvent');
          event.initDeviceOrientationEvent('deviceorientation', false, false, 0, beta, gamma, 0, 0);
        }
        dispatchEvent(event);
      }, [turned, gamma, beta]);
      await tilt(0, -20, 0);
      assert.equal(await status.textContent(), 'Tilt 20° sideways, 0° forward. ');
      await tilt(90, -20, 0);
      assert.equal(await status.textContent(), 'Tilt 0° sideways, 20° forward. ');
      await tilt(-90, 0, 20);
      assert.equal(await status.textContent(), 'Tilt 20° sideways, 0° forward. ');
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'webcam-photo',
    name: 'a recorder that does not start says why in plain words, whatever the browser calls it',
    async run({ open }) {
      const session = await open({ init: () => { if (window.MediaDevices) MediaDevices.prototype.getUserMedia = () => Promise.reject(Object.assign(new Error('Invalid constraint'), { name: window.why })); } });
      const says = async (tool, why, words) => {
        const page = await session.openTool(tool);
        await page.evaluate((why) => { window.why = why; }, why);
        await page.locator('#tool-widget [data-start]').click();
        await page.locator('#tool-widget [role=status]').filter({ hasText: words }).waitFor({ timeout: 10000 });
        assert.equal(await page.locator('#tool-widget [data-start]').isEnabled(), true);
      };
      await says('webcam-photo', 'OverconstrainedError', /^No camera was found on this device\.$/);
      await says('webcam-recorder', 'NotFoundError', /^No camera or microphone was found on this device\.$/);
      await says('voice-recorder', 'NotAllowedError', /^The browser did not allow access to the microphone\. Allow it in the settings of the browser for this page, then try again\.$/);
      await says('voice-recorder', 'NotReadableError', /^The microphone does not answer\. Another program may be using it\.$/);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'voice-recorder',
    name: 'an iPhone never asks before a page closes, so the page says that it has to stay open until a recording is downloaded',
    async run({ open }) {
      const session = await open({ init: asIphone }), page = await session.openTool('voice-recorder'), notice = page.locator('#keep-open-notice');
      // Your Files has no room, so the recording is only on this page.
      await page.evaluate(() => { StorageManager.prototype.getDirectory = () => Promise.reject(new DOMException('', 'QuotaExceededError')); IDBObjectStore.prototype.put = () => { throw new DOMException('', 'QuotaExceededError'); }; });
      await page.locator('#tool-widget [data-start]').click();
      await page.locator('#tool-widget [role=status]').filter({ hasText: 'Recording…' }).waitFor();
      await page.waitForTimeout(2500); // It is plain that a recording runs.
      assert.equal(await notice.count(), 0);
      await page.locator('#tool-widget [data-stop]').click();
      await notice.waitFor();
      assert.match(await notice.textContent(), /^Something on this page is not saved yet\. Keep the page open, or it is lost\./);
      await Promise.all([page.waitForEvent('download'), page.locator('#tool-widget [data-output] a').click()]);
      await notice.waitFor({ state: 'detached' });
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'audio-suite',
    name: 'an iPhone says that the page has to stay open while a Studio stores a large file, and not after it',
    async run({ open }) {
      const session = await open({ init: () => {
        window.GestureEvent ??= class {};
        Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
        // A device that needs its time to store a large file in the database
        if (window.StorageManager) StorageManager.prototype.getDirectory = () => Promise.reject(new DOMException('', 'SecurityError'));
        const isLarge = (part) => part?.size > 6e6 || part?.byteLength > 6e6 || Boolean(part?.data) && isLarge(part.data);
        const held = new Set(), { commit } = IDBTransaction.prototype;
        IDBTransaction.prototype.commit = function () { if (!held.has(this)) commit.call(this); };
        for (const name of ['put', 'add']) {
          const store = IDBObjectStore.prototype[name];
          IDBObjectStore.prototype[name] = function (...given) {
            const request = store.apply(this, given);
            if (window.isSlow && given.some(isLarge)) { held.add(this.transaction); const again = () => { if (window.isSlow) this.count().onsuccess = again; }; again(); }
            return request;
          };
        }
      } }), page = await session.openTool('audio-suite'), notice = page.locator('#keep-open-notice');
      await page.evaluate(() => { window.isSlow = true; });
      await page.locator('[data-add-tracks]').setInputFiles({ name: 'long.wav', mimeType: 'audio/wav', buffer: longSound() });
      await notice.waitFor();
      await page.evaluate(() => { window.isSlow = false; });
      await notice.waitFor({ state: 'detached' });
      assert.deepEqual(errors(session), []);
    },
  },
];
