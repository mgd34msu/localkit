// What the real Safari on a Mac showed for version 1.2.1. The checks run in every browser.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolCommand } from '../fixtures.mjs';
import { engine, onMac } from '../other-browsers.mjs';
import { EDITS, says, settled } from './autosave.mjs';

const folder = mkdtempSync(join(tmpdir(), 'localkit-real-safari-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
let made;
const film = () => {
  if (!made) toolCommand('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10:d=2', '-f', 'lavfi', '-i', 'sine=d=2', '-c:v', 'libvpx', '-c:a', 'libopus', '-shortest', made = join(folder, 'film.webm')]);
  return made;
};
// Makes the page take the browser for Safari 27, which stops a tab for good as soon as a WebM film has a place on the page.
const asSafari = () => {
  Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' });
  Object.defineProperty(Navigator.prototype, 'vendor', { get: () => 'Apple Computer, Inc.' });
  Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15' });
  window.placed = 0;
  const look = () => { for (const video of document.querySelectorAll('video')) if (/^blob:/.test(video.src) && video.checkVisibility()) window.placed++; requestAnimationFrame(look); };
  look();
};
// A recorder as in Safari: the first part comes after a second, and when it is stopped before that, there is nothing, not even an
// end. The last part is missing when it is stopped without a break before, or when the camera goes off at once.
const slowRecorder = () => {
  window.GestureEvent ??= class {};
  window.tracks = [];
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => {
    const canvas = document.createElement('canvas');
    canvas.getContext('2d').fillRect(0, 0, 9, 9);
    const stream = canvas.captureStream(5);
    window.tracks.push(...stream.getTracks());
    return stream;
  };
  const sound = () => {
    const bytes = new Uint8Array(44 + 16000), view = new DataView(bytes.buffer);
    bytes.set(new TextEncoder().encode('RIFF    WAVEfmt                     data'));
    for (const [place, value] of [[4, 16036], [16, 16], [24, 8000], [28, 16000], [40, 16000]]) view.setUint32(place, value, true);
    for (const [place, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) view.setUint16(place, value, true);
    return new Blob([bytes], { type: 'audio/wav' });
  };
  window.MediaRecorder = class extends EventTarget {
    state = 'inactive';
    mimeType = 'audio/wav';
    constructor() { super(); for (const name of ['start', 'stop', 'dataavailable']) this.addEventListener(name, (event) => this['on' + name]?.(event)); }
    start() { this.state = 'recording'; setTimeout(() => this.dispatchEvent(new Event('start'))); setTimeout(() => { if (this.state === 'recording' && !window.isSilent) { this.hasPart = true; this.dispatchEvent(Object.assign(new Event('dataavailable'), { data: sound() })); } }, 1000); }
    pause() { this.state = 'paused'; this.pausedAt = performance.now(); }
    stop() {
      const isWhole = this.state === 'paused' && performance.now() - this.pausedAt > 200;
      this.state = 'inactive';
      if (this.hasPart) setTimeout(() => { window.isWhole = isWhole && window.tracks.some((track) => track.readyState === 'live'); this.dispatchEvent(new Event('stop')); }, 20);
    }
  };
};
const neverPlaced = async (page) => assert.equal(await page.evaluate(() => window.placed), 0, 'A WebM film had a place on the page');
// What the canvas shows, as the number of its colors and a sum over its pixels
const picture = (canvas) => canvas.evaluate((node) => {
  const { data } = node.getContext('2d').getImageData(0, 0, node.width, node.height), pixels = new Uint32Array(data.buffer);
  return { colors: new Set(pixels).size, sum: pixels.reduce((sum, pixel) => (sum * 31 + pixel) | 0, 0) };
});
const until = async (test) => { for (const end = Date.now() + 30000; !(await test()); await new Promise((done) => setTimeout(done, 50))) if (Date.now() > end) throw new Error('Never: ' + test); };

export const checks = [
  {
    tool: 'video-converter',
    name: 'in Safari 27 a WebM film is shown on a canvas that plays, stops and goes to a place',
    async run({ open }) {
      const session = await open({ init: asSafari }), { page } = session;
      await session.runTool('video-converter', { files: film(), format: 'WebM' });
      const canvas = page.locator('#result .film-picture'), play = page.locator('#result [data-film-play]'), place = page.locator('#result .film-bar input');
      await canvas.waitFor();
      await until(async () => (await picture(canvas)).colors > 50);
      assert.deepEqual(await canvas.evaluate((node) => [node.width, node.height]), [320, 180]);
      const first = await picture(canvas);
      await place.evaluate((node) => { node.value = 1; node.dispatchEvent(new Event('input', { bubbles: true })); });
      await until(async () => { const now = await picture(canvas); return now.sum !== first.sum && now.colors > 50; });
      assert.match(await page.locator('#result .film-bar').innerText(), /0:01 \/ 0:0[12]/);
      const before = await picture(canvas);
      await page.locator('#result [data-film-sound]').click();
      assert.equal(await page.locator('#result video').evaluate((node) => node.muted), true);
      await play.click();
      await until(async () => (await picture(canvas)).sum !== before.sum);
      await until(async () => (await play.textContent()) === 'Play');
      await neverPlaced(page);
      // A film that the browser cannot play says so instead of an empty canvas.
      await page.locator('#result video').evaluate((node) => { node.src = URL.createObjectURL(new Blob(['no film'], { type: 'video/webm' })); });
      await until(async () => (await page.locator('#result .film-bar').innerText()) === 'This browser cannot play this film. Download it to watch it.');
      assert.equal(await canvas.isVisible(), false);
      // A film of another kind keeps the player of the browser.
      await session.runTool('video-converter', { files: film(), format: 'MP4' });
      await page.locator('#result video').waitFor();
      assert.equal(await canvas.count(), 0);
    },
  },
  {
    tool: 'video-suite',
    name: 'in Safari 27 Video Trim and Video Studio show the pictures of a WebM film on a canvas',
    async run({ open }) {
      const session = await open({ init: asSafari });
      let page = await session.openTool('video-trim-widget');
      await page.locator('#tool-widget [data-file]').setInputFiles(film());
      await page.getByText('Loaded film.webm').waitFor();
      await until(async () => (await picture(page.locator('#tool-widget .film-picture'))).colors > 50);
      await neverPlaced(page);
      page = await session.openTool('video-suite');
      await page.locator('#tool-widget input[type=file]').first().setInputFiles(film());
      const canvas = page.locator('#tool-widget [data-picture] .film-picture');
      await canvas.waitFor();
      await until(async () => (await picture(canvas)).colors > 50);
      const shown = await canvas.boundingBox(), stage = await page.locator('#tool-widget [data-stage]').boundingBox();
      for (const side of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(shown[side] - stage[side]) < 2, `The picture does not fill the stage: ${side} ${shown[side]} and ${stage[side]}`);
      // After a jump, WebKit on Linux draws nothing of a video without a place. Safari does.
      if (engine !== 'webkit' || onMac) await page.locator('#tool-widget [data-clip] img').first().waitFor();
      await neverPlaced(page);
    },
  },
  {
    tool: 'video-to-gif',
    name: 'grey areas of a film are as bright on the screen in a WebM and a GIF file as in an MP4 file',
    async run({ open }) {
      const greys = join(folder, 'greys.mp4'), session = await open(), { page } = session, seen = {};
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=0x404040:s=480x160:r=10:d=1,drawbox=x=160:w=160:h=160:c=0x808080:t=fill,drawbox=x=320:w=160:h=160:c=0xc0c0c0:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', greys]);
      for (const [tool, values, selector] of [['video-converter', { format: 'MP4' }, 'video'], ['video-converter', { format: 'WebM' }, 'video:not([data-drawn]), #result .film-picture'], ['video-to-gif', { duration: 1, width: 480 }, 'img']]) {
        await session.runTool(tool, { files: greys, ...values });
        const shown = page.locator(`#result ${selector}`).first();
        await shown.waitFor();
        await shown.evaluate((node) => node.scrollIntoView({ block: 'center' }));
        const name = values.format ?? 'GIF';
        // The first picture of a film can take a moment. The buttons of the player darken the lower part.
        await until(async () => {
          const box = await shown.boundingBox(), photo = await page.screenshot({ clip: { x: Math.round(box.x), y: Math.round(box.y + box.height * 0.1), width: Math.round(box.width), height: 8 } });
          const pixels = toolCommand('magick', ['png:-', '-resize', '6x1!', '-depth', '8', 'gray:-'], photo);
          seen[name] = [0, 2, 4].map((i) => Math.round((pixels[i] + pixels[i + 1]) / 2));
          return seen[name][2] - seen[name][0] > 100;
        });
      }
      for (const name of ['WebM', 'GIF']) assert.ok(seen[name].every((grey, i) => Math.abs(grey - seen.MP4[i]) <= 5), JSON.stringify(seen));
    },
  },
  ...['webcam-recorder', 'voice-recorder', 'audio-suite'].map((tool) => ({
    tool,
    name: `a recording that is stopped at once in Safari is not lost in ${tool}`,
    async run({ open }) {
      const session = await open({ init: slowRecorder }), page = await session.openTool(tool), at = (selector) => page.locator('#tool-widget ' + selector).first(), status = () => at('[role=status]').textContent();
      const press = async (selector) => { await until(() => at(selector).isEnabled()); await at(selector).evaluate((node) => node.click()); }, [start, stop] = tool === 'audio-suite' ? ['[data-record]', '[data-record]'] : ['[data-start]', '[data-stop]'];
      await press(start);
      await until(async () => /^Recording/.test(await status()));
      await press(stop);
      await until(async () => /^(Ready to download|Added Recording 1)/.test(await status()));
      assert.equal(await page.evaluate(() => window.isWhole), true, 'the last part');
      await until(() => page.evaluate(() => window.tracks.every((track) => track.readyState === 'ended')));
      // A device that never gives anything is let go, and the page says so.
      await page.evaluate(() => { window.isSilent = true; });
      await press(start);
      // In Firefox the page says that it records when the first piece is there, which never comes here.
      await until(async () => (engine === 'firefox' ? /^Starting the recording/ : /^Recording/).test(await status()));
      await press(stop);
      await until(async () => (await status()) === 'Nothing was recorded.');
      assert.ok(await page.evaluate(() => window.tracks.every((track) => track.readyState === 'ended')));
      assert.deepEqual(session.log.filter((line) => /pageerror/.test(line)), []);
    },
  })),
  {
    tool: 'audio-suite',
    name: 'no transaction of the database stays open in a page that Safari keeps in memory',
    async run({ open }) {
      // Such a page locks the database for all later ones, and Audio Studio stayed at "Loading…". So a transaction gets a commit() at
      // once, or it is given up with the page. This keeps those without a commit() open, as if the page was left just then.
      const session = await open({ init: [slowRecorder, () => {
        delete globalThis.FileSystemFileHandle?.prototype.createWritable; // Then recordings go into the database, as in Safari.
        const { transaction } = IDBDatabase.prototype, { commit } = IDBTransaction.prototype;
        window.transactions = [];
        IDBTransaction.prototype.commit = function () { this.known.end = 'commit'; return commit.call(this); };
        IDBDatabase.prototype.transaction = function (names, mode, options) {
          const made = transaction.call(this, names, mode, options), known = made.known = { mode: made.mode, end: '' };
          window.transactions.push(known);
          made.addEventListener('abort', () => { known.end ||= 'abort'; });
          queueMicrotask(() => {
            const store = made.objectStore([names].flat()[0]), more = () => { if (!known.end) store.count().onsuccess = more; };
            more();
          });
          return made;
        };
      }].map((script) => `(${script})();`).join('\n') });
      const page = await session.openTool('voice-recorder'), known = () => page.evaluate(() => window.transactions);
      await page.click('#tool-widget [data-start]');
      await until(async () => /^Recording/.test(await page.locator('#tool-widget [role=status]').first().textContent()));
      await page.click('#tool-widget [data-stop]');
      await until(async () => (await known()).some(({ mode, end }) => mode === 'readwrite' && end === 'commit'));
      await session.openTool('audio-suite');
      await until(async () => (await known()).length > 1);
      await page.waitForTimeout(500);
      await page.evaluate(() => { dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); });
      await until(async () => (await known()).every(({ end }) => end));
    },
  },
  {
    tool: 'image-editor',
    name: 'before Safari quits, a page answers at once: it keeps a small picture and asks for a large one',
    async run({ open }) {
      // After Cmd+Q, Safari waits less than 0.1 seconds for the answer, and packing a picture of two megapixels takes longer.
      const session = await open({ init: () => {
        window.GestureEvent ??= class {};
        window.packed = [];
        const { toDataURL } = HTMLCanvasElement.prototype;
        HTMLCanvasElement.prototype.toDataURL = function (...values) { if (values[0] === 'image/png') window.packed.push(this.width * this.height); return toDataURL.apply(this, values); };
      } });
      for (const [width, height, isLarge] of [[1600, 1200, true], [400, 300, false]]) {
        const page = await session.openTool('image-editor');
        await page.locator('#tool-widget [data-open]').first().setInputFiles(await page.evaluate(([w, h]) => {
          const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h }), context = canvas.getContext('2d');
          context.fillStyle = '#c00000';
          context.fillRect(0, 0, w / 2, h);
          return canvas.toDataURL().split(',')[1];
        }, [width, height]).then((data) => ({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') })));
        await page.waitForFunction(() => /^Loaded/.test(document.querySelector('#tool-widget [role=status]').textContent));
        const last = await page.evaluate(() => {
          window.packed = [];
          document.querySelector('[data-menu-action="rotate-right"]').click();
          const event = new Event('beforeunload', { cancelable: true });
          dispatchEvent(event);
          return { asks: event.defaultPrevented, packed: window.packed.filter((pixels) => pixels > 600000).length, left: Object.keys(localStorage).some((key) => key.startsWith('localkit-leaving:')) };
        });
        assert.deepEqual(last, { asks: isLarge, packed: 0, left: !isLarge }, `${width} × ${height}`);
        // What was asked for is stored a moment later.
        if (isLarge) await until(() => page.evaluate(() => { const event = new Event('beforeunload', { cancelable: true }); dispatchEvent(event); return !event.defaultPrevented; }));
      }
    },
  },
  {
    tool: 'vault-suite',
    name: 'what was typed right before Safari quits is stored, although the page hears only that it may be closed',
    async run({ open }) {
      const session = await open();
      // Types twice, because the first change is stored without a wait, and returns what is stored after the last word.
      const typed = (page, selector, word) => page.evaluate(([selector, word]) => {
        const field = document.querySelector(selector), all = () => JSON.stringify({ ...localStorage });
        const type = (text) => { field.value = text; field.dispatchEvent(new Event('input', { bubbles: true })); return all(); };
        type('first');
        const before = type(word);
        dispatchEvent(new Event('beforeunload', { cancelable: true }));
        return { before, after: all() };
      }, [selector, word]);
      for (const [tool, selector] of [['case-converter', '#tool-form textarea'], ['scratchpad', '#tool-widget textarea']]) {
        const { before, after } = await typed(await session.openTool(tool), selector, `last word of ${tool}`);
        assert.ok(!before.includes('last word of ' + tool) && after.includes('last word of ' + tool), tool);
      }
      const page = await session.openTool('vault-suite'), at = (selector) => page.locator('#tool-widget ' + selector);
      await at('[data-create-open]').click();
      for (const [name, text] of [['label', 'Home'], ['master', 'correct horse battery']]) await at(`[data-new-${name}]`).fill(text);
      await at('[data-confirm-master]').fill('correct horse battery');
      await at('[data-create]').click();
      await until(async () => /^Vault unlocked/.test(await at('[role=status]').first().textContent()));
      await at('[data-add-entry]').click();
      const { before, after } = await typed(page, '#tool-widget [data-entry] [data-f=title]', 'last word');
      assert.notEqual(after, before, 'vault-suite');
    },
  },
  {
    tool: 'image-editor',
    name: 'the last changes of a closed tab stay stored when the next page is left, or the browser refuses, while they are brought back',
    timeout: 90000,
    async run({ open }) {
      // A window that safaridriver opens does so, because Safari loads it once more. The older project then took the place of the last changes.
      const session = await open({ init: () => {
        // The tab that is closed, and the page after it, which gets no files, are left while they still pack a picture.
        const { toBlob } = HTMLCanvasElement.prototype;
        HTMLCanvasElement.prototype.toBlob = function (done, ...values) {
          const refused = localStorage.getItem('refuses');
          if (refused === 'pictures') setTimeout(done, 0, null); else if (refused !== 'files' && !window.isClosing) toBlob.call(this, done, ...values);
        };
        // As Safari does it while a page is left
        const { arrayBuffer } = Blob.prototype;
        Blob.prototype.arrayBuffer = function () {
          if (localStorage.getItem('refuses') !== 'files') return arrayBuffer.call(this);
          window.refused = true;
          return Promise.reject(new DOMException('The I/O read operation failed.', 'NotReadableError'));
        };
      } });
      const { begin, edit, shown, before, after } = EDITS['image-editor'];
      let page = await session.openTool('image-editor');
      await begin(page);
      await settled(page, 'image');
      assert.match(await shown(page), before);
      await page.evaluate(() => { window.isClosing = true; });
      await edit(page);
      const next = await session.context.newPage(), closed = page.waitForEvent('close');
      await page.close({ runBeforeUnload: true });
      await closed;
      page = next;
      await page.goto(session.origin + '/healthz');
      await page.evaluate(() => localStorage.setItem('refuses', 'files'));
      await page.goto(session.origin + '/#/tool/image-editor');
      await page.waitForFunction(() => window.refused || /^Restored/.test(document.querySelector('#tool-widget [role=status]')?.textContent));
      await page.waitForTimeout(300);
      await page.goto(session.origin + '/healthz');
      await page.evaluate(() => localStorage.setItem('refuses', 'pictures'));
      await page.goto(session.origin + '/#/tool/image-editor');
      // Raw pixels have to be packed, which is refused here. A picture that was packed already comes back at once: always in Firefox, and
      // in Safari when the tab closed before the database had the pixels, as on a busy computer.
      const words = () => page.locator('#tool-widget [role=status]').first().textContent();
      await until(async () => (engine !== 'firefox' && /could not be brought back now\. Reload the page/.test(await words())) || (/^Restored/.test(await words()) && after.test(await shown(page))));
      await page.goto(session.origin + '/healthz');
      await page.evaluate(() => localStorage.removeItem('refuses'));
      await page.goto(session.origin + '/#/tool/image-editor');
      await says(page, /^Restored/);
      await until(async () => after.test(await shown(page)));
    },
  },
  {
    name: 'brackets in a line with Hebrew and English words stand on a canvas where they belong',
    async run({ open }) {
      const session = await open(), { page } = session;
      await page.goto(session.origin + '/');
      await page.locator('.hero').waitFor();
      const same = () => page.evaluate(() => {
        const drawn = (text, direction) => {
          const ctx = Object.assign(document.createElement('canvas'), { width: 500, height: 60 }).getContext('2d');
          Object.assign(ctx, { font: '40px Arial, sans-serif', direction, textAlign: 'left', fontKerning: 'none' }).fillText(text, 10, 45);
          return ctx.canvas.toDataURL();
        };
        // The other lines are written from left to right as they should look.
        return [['\u05d0\u05d1 (cd) 12', 'rtl', '12 (cd) \u05d1\u05d0'], ['ab {\u05d0\u05d1}', 'ltr', 'ab {\u05d1\u05d0}'], ['\u05d0\u05d1 {\u05d2}', 'ltr', '{\u05d2} \u05d1\u05d0']].map(([line, direction, look]) => drawn(line, direction) === drawn('\u202d' + look, 'ltr')).join();
      });
      assert.equal(await same(), 'true,true,true');
    },
  },
];
