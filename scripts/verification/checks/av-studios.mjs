// Audio and Video Studio: answers and settings that are in view on a phone, the focus after Undo, clips in AV1, the
// pictures on the clip cards, clips whose pictures stand for seconds or begin late, and what belongs to one project, clip
// or recording.
import assert from 'node:assert/strict';
import { readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { av1Problem } from '../../../src/shared/media.js';
import { until } from '../browser.mjs';
import { toolCommand } from '../fixtures.mjs';
import { engine, inWebKit, noMkv, silentNumbers } from '../other-browsers.mjs';
import { manualPdf } from '../pdf-samples.mjs';

const video = (...args) => ({ name: 'clip.mp4', mimeType: 'video/mp4', buffer: toolCommand('ffmpeg', ['-v', 'error', ...args, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', '-']) });
const sound = (name, seconds = 1) => ({ name, mimeType: 'audio/wav', buffer: toolCommand('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `sine=d=${seconds}`, '-f', 'wav', '-']) });
const says = (page, { source, flags }) => page.waitForFunction(([source, flags]) => new RegExp(source, flags).test(document.querySelector('#tool-widget [role=status]')?.textContent), [source, flags]);

// Red for a second, then green. The card shows the picture at a quarter of the length, which is green.
const redThenGreen = () => video('-f', 'lavfi', '-i', 'color=red:s=320x180:r=10:d=1', '-f', 'lavfi', '-i', 'color=lime:s=320x180:r=10:d=5', '-filter_complex', '[0][1]concat=n=2');
// A busy computer: every picture of a video is there 700 ms after its time, and until then the canvas gets the one before
// it, or black. With `silent` the browser also reports none.
function latePictures(silent) {
  const { requestVideoFrameCallback } = HTMLVideoElement.prototype, { drawImage } = CanvasRenderingContext2D.prototype, { createElement } = Document.prototype;
  const there = new WeakMap(), waiting = new WeakMap();
  const follow = (video) => requestVideoFrameCallback.call(video, (now, picture) => {
    const copy = Object.assign(createElement.call(document, 'canvas'), { width: video.videoWidth, height: video.videoHeight });
    drawImage.call(copy.getContext('2d'), video, 0, 0);
    setTimeout(() => {
      there.set(video, copy);
      if (!silent) for (const call of waiting.get(video).splice(0)) call(now, picture);
    }, 700);
    follow(video);
  });
  Document.prototype.createElement = function (name, ...more) {
    const element = createElement.call(this, name, ...more);
    if (name === 'video') { waiting.set(element, []); follow(element); }
    return element;
  };
  HTMLVideoElement.prototype.requestVideoFrameCallback = function (call) { waiting.get(this)?.push(call); return 1; };
  CanvasRenderingContext2D.prototype.drawImage = function (image, ...area) {
    if (!(image instanceof HTMLVideoElement)) return drawImage.call(this, image, ...area);
    const [x, y, width, height] = area.length === 8 ? area.slice(4) : area;
    if (there.has(image)) return drawImage.call(this, there.get(image), ...area);
    this.fillRect(x, y, width ?? image.videoWidth, height ?? image.videoHeight);
  };
}
const cardColor = async (page) => {
  await page.waitForSelector('[data-clip="0"] img', { state: 'attached' });
  return page.locator('[data-clip="0"] img').evaluate(async (image) => {
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }), ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data];
  });
};
const greenCard = (silent) => async ({ open }) => {
  const session = await open({ init: { content: `(${latePictures})(${silent})` } }), page = await session.openTool('video-suite');
  await page.locator('[data-add-clips]').setInputFiles(redThenGreen());
  const [red, green, blue] = await cardColor(page);
  assert.ok(green > 200 && red < 80 && blue < 80, `The card has the color ${[red, green, blue]}`);
  assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
};

// Notes in window.engines how often the media engine was started.
const countEngines = () => { window.engines = 0; window.Worker = class extends Worker { constructor(...how) { super(...how); window.engines++; } }; };
// Two pictures of 64 × 64 in AV1, from FFmpeg with libsvtav1. Not every computer has an encoder for it.
const AV1 =
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAHuEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggE2TbuMU6uEHFO7a1OsggHY7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiEB5AAAAAAAAFlSua+uuAQAAAAAAAGLXgQFzxYgAAAAA' +
  'AAAAAZyBACK1nIN1bmSIgQCGhVZfQVYxg4EBI+ODhAvrwgDgkLCBQLqBQJqBAlWwhFW5gQFV7oEA7AEAAAAAAAACAABjopGBAAwACgsCAAAFFX/8AvgAQBJUw2fTc3PQY8CLY8WIAAAAAAAAAAFnyJtFo4dFTkNPREVSRIeOTGF2YyBsaWJz' +
  'dnRhdjFnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAwLjQwMDAwMDAwMAAfQ7Z1xeeBAKOogQAAgAoLAgAABRV//Er5AEAyFRAAsIIFFCCBAAADJQKrWn8MnmQo3KOWgQDIADIQMAIAAAAAKxgAAAIAAACcUBxTu2uRu4+zgQC3iveBAfGCAY7w' +
  'gQM=';
// The same pictures as an MP4 with its list of tracks at the end, or as MKV.
const av1Clip = (folder, name) => {
  const buffer = Buffer.from(AV1, 'base64'), path = join(folder, 'av1-' + name);
  if (name.endsWith('webm')) return { name, mimeType: 'video/webm', buffer };
  toolCommand('ffmpeg', ['-v', 'error', '-y', '-i', '-', '-c', 'copy', path], buffer);
  return { name, mimeType: name.endsWith('mp4') ? 'video/mp4' : 'video/x-matroska', buffer: readFileSync(path) };
};
const addClips = async (page, ...files) => {
  await page.locator('[data-add-clips]').setInputFiles(files);
  await says(page, /^(Added|Could not)/);
  return page.locator('#tool-widget [role=status]').first().textContent();
};

// ---- Clips whose pictures carry their number, as four black or white bars with the lowest digit at the left
const BARS = [0, 1, 2, 3].map((i) => `drawbox=x=${i * 40}:y=0:w=40:h=90:color=white:t=fill:enable='mod(floor(n/${2 ** i}),2)'`).join();
const H264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p'];
const inFolder = (folder, name, ...args) => { const path = join(folder, 'av-' + name); toolCommand('ffmpeg', ['-v', 'error', '-y', ...args, path]); return path; };
const numbered = (folder, name, rate, count, ...how) => inFolder(folder, name, '-f', 'lavfi', '-i', `color=black:s=160x90:r=${rate}`, '-vf', BARS, '-frames:v', String(count), ...H264, ...how);
const numbersIn = (path) => {
  const raw = toolCommand('ffmpeg', ['-v', 'error', '-i', path, '-vf', 'scale=160:90', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
  return Array.from({ length: raw.length / 14400 }, (_, picture) => [0, 1, 2, 3].reduce((sum, i) => sum + (raw[picture * 14400 + 45 * 160 + i * 40 + 20] > 128 ? 2 ** i : 0), 0));
};
const numberShown = () => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 90 }), context = canvas.getContext('2d');
  context.drawImage(document.querySelector('[data-preview]'), 0, 0, 160, 90);
  return [0, 1, 2, 3].reduce((sum, i) => sum + (context.getImageData(i * 40 + 20, 45, 1, 1).data[0] > 128 ? 2 ** i : 0), 0);
};
// Presses Next frame or Previous frame and waits for the picture with this number.
const step = async (page, name, wanted, timeout = 6000) => {
  await page.evaluate(`window.numberShown = ${numberShown}`);
  await page.locator(`[data-frame-${name}]`).press('Enter');
  await page.waitForFunction((number) => !document.querySelector('[data-preview]').seeking && window.numberShown() === number, wanted, { timeout }).catch(() => assert.fail(`${name} should show picture ${wanted}`));
  // It stays there.
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(numberShown), wanted, `${name} to ${wanted}`);
};
// Exports the timeline or its sound. Returns the message and the path of the file.
const exported = async (page, folder, button = 'export2') => {
  await page.evaluate(() => { document.querySelector('[data-export-status]').textContent = ''; });
  await page.locator(`[data-${button}]`).evaluate((node) => node.click());
  await page.waitForFunction(() => /^Export(?:ed| failed)/.test(document.querySelector('[data-export-status]').textContent), null, { timeout: 100000 });
  const message = await page.locator('[data-export-status]').textContent(), link = page.locator('[data-export-link] a').first();
  assert.match(message, /^Exported/);
  const data = await link.evaluate(async (node) => { let text = ''; for (const byte of new Uint8Array(await (await fetch(node.href)).arrayBuffer())) text += String.fromCharCode(byte); return btoa(text); });
  const path = join(folder, 'av-made-' + (await link.getAttribute('download')));
  writeFileSync(path, Buffer.from(data, 'base64'));
  return { message, path };
};
const setField = (page, name, value) => page.locator(`[data-${name}]`).evaluate((node, text) => { node.value = text; node.dispatchEvent(new Event('change', { bubbles: true })); }, String(value));

async function drag(page, selector) {
  const { x, y, width, height } = await page.locator(selector).boundingBox();
  await page.mouse.move(x + width * 0.2, y + height * 0.4);
  await page.mouse.down();
  await page.mouse.move(x + width * 0.7, y + height * 0.6, { steps: 5 });
  await page.mouse.up();
}
// What is done first, the button or area, the answer to it, and what is done there if not a tap.
const ANSWERS = {
  'audio-suite': [async (page) => { await page.locator('[data-add-tracks]').setInputFiles([sound('a.wav'), sound('b.wav')]); await says(page, /^Added 2/); }, '[data-record]', /localhost or HTTPS|denied or unavailable/],
  'video-suite': [async (page) => { await page.locator('[data-add-clips]').setInputFiles(redThenGreen()); await says(page, /^Added 1/); }, '[data-clear-clips]', /^Timeline cleared/],
  'social-suite': [async () => {}, '[data-copy-caption]', /^Write a caption first/],
  'text-suite': [async (page) => { await page.locator('[data-editor]').fill('one line\n'.repeat(60)); await page.locator('[data-text-tool="transform"]').click(); }, '[data-quick-transforms] [data-transform="Uppercase"]', /^Applied: Uppercase/],
  'pdf-suite': [async (page) => { await page.locator('[data-open]').setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from(manualPdf(3)) }); await says(page, /^Loaded/); await page.locator('[data-pdf-tool="crop"]').click(); }, 'div:has(> [data-crop-box])', /^Crop set for page 1 by dragging/, drag],
};

// Fills the room that the browser has for files. What is made then looks like a file, but cannot be read. Other browsers than
// Chromium have no such limit, so there a file that is made meanwhile only acts like that.
const fill = (page) => page.evaluate(async (isChromium) => {
  if (!isChromium) {
    const { arrayBuffer } = Blob.prototype;
    window.kept = [0];
    Blob.prototype.arrayBuffer = function () { return window.kept.length ? Promise.reject(new DOMException('The requested file could not be read.', 'NotReadableError')) : arrayBuffer.call(this); };
    return;
  }
  const unit = new Uint8Array(64 << 20), kept = window.kept = [];
  for (const megabytes of [64, 8, 1]) for (let i = 0; i < 500; i++) {
    const blob = new Blob([unit.subarray(0, megabytes << 20)]);
    try { await blob.slice(0, 1).arrayBuffer(); } catch { break; }
    kept.push(blob);
  }
}, !engine);

// ---- Audio Studio: menus, fields that are typed into, and new projects
const statusOf = (page) => page.locator('#tool-widget [role=status]').first().textContent();
const choose = (page, action) => page.locator(`[data-menu-action="${action}"]`).evaluate((node) => node.click());
const valueOf = (page, name) => page.locator(`[data-${name}]`).evaluate((node) => node.type === 'checkbox' ? node.checked : node.value);
const names = (page) => page.locator('[data-track-name]').evaluateAll((fields) => fields.map((field) => field.value));
const addSounds = async (page, ...files) => {
  const before = await page.locator('[data-track-row]').count();
  await page.locator('[data-add-tracks]').setInputFiles(files);
  await page.waitForFunction((count) => document.querySelectorAll('[data-track-row]').length === count, before + files.length);
};
const newMix = async (page, name, template = 'blank') => {
  await choose(page, 'create');
  await page.locator('[data-create-name]').fill(name);
  await page.locator('[data-create-template]').selectOption(template);
  await page.locator('[data-create-go]').click();
  await page.waitForFunction((name) => document.querySelector('#tool-widget [role=status]').textContent.startsWith(`Created project "${name}"`), name);
};
const typeInto = async (page, name, value) => {
  await page.locator(`[data-${name}]`).fill(String(value));
  await page.keyboard.press('Tab');
  return valueOf(page, name);
};
// Records from the test microphone of the browser. Without `stop` the recording goes on.
const record = async (page, stop = true) => {
  await page.locator('[data-record]').click();
  await says(page, /Recording… click again to stop\.$/);
  await page.waitForTimeout(600);
  if (!stop) return;
  await page.locator('[data-record]').click();
  await says(page, /^Added Recording/);
};
const KEPT = /The recording for the project before has ended\. It is kept in Your Files as (audio-recording-[-\dT]+\.\w+)\.$/;
// How many colors a waveform has.
const colorsOf = (page, i) => page.locator(`canvas[data-wave="${i}"]`).evaluate((canvas) => new Set(new Uint32Array(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.buffer)).size);
// How long a GIF shows its pictures, in hundredths of a second.
const delaysOf = (path) => { const data = readFileSync(path), found = []; for (let i = 0; i < data.length - 7; i++) if (data[i] === 0x21 && data[i + 1] === 0xf9 && data[i + 2] === 4 && data[i + 7] === 0) found.push(data.readUInt16LE(i + 4)); return found; };
const selectedTabs = async (page) => {
  const tools = await page.context().newCDPSession(page), { nodes } = await tools.send('Accessibility.getFullAXTree');
  return nodes.filter((node) => node.role?.value === 'tab').map((node) => [node.name.value, node.properties.find(({ name }) => name === 'selected')?.value.value]);
};

export const checks = [
  {
    tool: 'audio-suite',
    name: 'Exports for which the browser has no room say so, and work again when there is room',
    async run({ open }) {
      const session = await open(), page = await session.openTool('audio-suite');
      const start = (format) => page.locator(`[data-menu-action="exp:${format}"]`).evaluate((node) => node.click());
      await page.locator('[data-add-tracks]').setInputFiles(sound('a.wav', 60));
      await says(page, /^Added 1/);
      await fill(page);
      for (const format of ['wav', 'mp3']) {
        await start(format);
        await says(page, new RegExp(`^(${format} export failed|Export ready)`, 'i'));
        assert.equal(await page.locator('#tool-widget [role=status]').first().textContent(), `${format.toUpperCase()} export failed. The browser has no room for a mix of this length. Close other tabs and try again, or make the mix in shorter parts.`);
        assert.equal(await page.locator('#tool-widget a[download]').count(), 0);
      }
      await page.evaluate(() => { window.kept.length = 0; });
      // The browser gives the room back some time after nothing uses the files any more.
      if (!engine) await page.context().newCDPSession(page).then((tools) => tools.send('HeapProfiler.collectGarbage'));
      await until(() => page.evaluate(() => new Blob([new Uint8Array(12 << 20)]).slice(0, 1).arrayBuffer().then(() => true, () => false)), Boolean, 'room for a file');
      await start('wav');
      await says(page, /^Export ready: mixdown.wav/);
      const bytes = await page.locator('#tool-widget a[download]').first().evaluate(async (link) => (await (await fetch(link.href)).arrayBuffer()).byteLength);
      assert.equal(bytes, 44 + 60 * 44100 * 4);
    },
  },
  ...Object.entries(ANSWERS).map(([tool, [prepare, place, answer, act = (page, selector) => page.locator(selector).tap()]]) => ({
    tool,
    name: 'On a phone the answer to what is done far down the page is in view',
    async run({ open }) {
      const session = await open({ plainHttp: true, viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } }), page = await session.openTool(tool);
      await prepare(page);
      await page.locator(`#tool-widget ${place}`).evaluate((node) => { document.querySelector('.workspace').style.paddingBottom = '900px'; scrollBy(0, node.getBoundingClientRect().top - 200); });
      await act(page, `#tool-widget ${place}`);
      await says(page, answer);
      const seen = await page.evaluate(() => {
        const line = document.querySelector('#tool-widget [role=status]'), box = line.getBoundingClientRect(), header = document.querySelector('.topbar').getBoundingClientRect();
        return { scrolled: scrollY, top: box.top, bottom: box.bottom, header: header.bottom, isOnTop: line.contains(document.elementFromPoint(box.x + 20, box.y + box.height / 2)) };
      });
      assert.ok(seen.scrolled > 300 && seen.top >= seen.header - 1 && seen.bottom <= 844 && seen.isOnTop, JSON.stringify(seen));
    },
  })),
  ...[['video-suite', 'video', ['select', 'crop', 'text', 'transform'], 'hand'], ['audio-suite', 'audio', ['fx', 'eq', 'fades'], 'select']].map(([tool, kind, withSettings, without]) => ({
    tool,
    name: 'The settings of a tool come into view on a phone, and the next Tab goes to them',
    async run({ open }) {
      for (const [viewport, moves] of [[{ width: 390, height: 844 }, true], [{ width: 844, height: 390 }, true], [{ width: 1280, height: 800 }, false]]) {
        const session = await open({ plainHttp: true, viewport, context: { hasTouch: true } }), page = await session.openTool(tool);
        await ANSWERS[tool][0](page);
        for (const name of [...withSettings, without]) {
          const button = page.locator(`[data-${kind}-tool="${name}"]`);
          await page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); });
          await button.scrollIntoViewIfNeeded();
          const before = await page.evaluate(() => scrollY);
          if (moves) await button.tap(); else await button.click();
          const seen = await page.locator(`[data-opt-${kind}="${name}"]`).evaluate((options) => {
            const field = options.querySelector('input, button, select'), box = (field || options).getBoundingClientRect();
            return { scrollY, field: Boolean(field), top: box.top, bottom: box.bottom, isOnTop: Boolean(field?.parentElement.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))) };
          }), text = `${viewport.width} ${name} ${before} ${JSON.stringify(seen)}`;
          if (name === without || !moves) assert.equal(seen.scrollY, before, text);
          else {
            assert.ok(seen.scrollY > before && seen.top > 0 && seen.bottom <= viewport.height && seen.isOnTop, text);
            await page.keyboard.press('Tab');
            assert.equal(await page.evaluate((selector) => document.querySelector(selector).contains(document.activeElement), `[data-opt-${kind}="${name}"]`), true, text);
          }
        }
      }
    },
  })),
  {
    tool: 'audio-suite',
    name: 'rest-51 004 Undo and Redo keep the focus when nothing is left',
    async run({ open }) {
      const session = await open({ plainHttp: true }), page = await session.openTool('audio-suite');
      await page.locator('[data-add-tracks]').setInputFiles(sound('a.wav'));
      await says(page, /^Added 1/);
      const state = () => page.evaluate(() => [document.activeElement.textContent, ...['undo', 'redo'].map((name) => { const button = document.querySelector(`[data-${name}-btn]`); return button.disabled ? 'off' : button.getAttribute('aria-disabled') ? 'nothing left' : 'on'; })]);
      const frames = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      for (const [name, key, after] of [['undo', 'Enter', ['Undo', 'nothing left', 'on']], ['redo', 'Space', ['Redo', 'on', 'nothing left']]]) {
        const button = page.locator(`[data-${name}-btn]`);
        await button.focus();
        await page.keyboard.press(key);
        await frames();
        assert.deepEqual(await state(), after);
        assert.deepEqual(await button.evaluate((node) => { const { opacity, cursor } = getComputedStyle(node); return [opacity, cursor]; }), ['0.55', 'default']);
        await page.keyboard.press(key);
        await says(page, new RegExp(`^Nothing to ${name}`));
      }
      await page.locator('[data-undo-btn]').focus();
      assert.deepEqual(await state(), ['Undo', 'on', 'off']);
    },
  },
  {
    tool: 'video-suite',
    name: 'rest-47 001 A clip in AV1 is named when it is added, and other clips do not start the engine for that',
    async run({ open, fixtures }) {
      const session = await open({ plainHttp: true, init: countEngines }), page = await session.openTool('video-suite');
      assert.equal(await addClips(page, redThenGreen()), 'Added 1 clip — timeline 0:06.');
      const vp9 = toolCommand('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=160x90:r=10:d=2', '-c:v', 'libvpx-vp9', '-cpu-used', '8', '-f', 'webm', '-']);
      assert.match(await addClips(page, { name: 'vp9.webm', mimeType: 'video/webm', buffer: vp9 }), /^Added 1 clip — timeline 0:[\d.]+\.$/);
      assert.equal(await page.evaluate(() => window.engines), 0);
      const folder = await fixtures(), end = av1Clip(folder, 'end.mp4'), kept = (text) => text.replace(/timeline [\d:.]+\./, 'timeline.');
      assert.ok(end.buffer.indexOf('moov') > end.buffer.indexOf('mdat'));
      assert.equal(kept(await addClips(page, end)), `Added 1 clip — timeline. ${av1Problem('end.mp4')}`);
      // The same sentences as for one clip.
      const several = av1Problem('a.webm').replace('"a.webm" holds', 'a.webm, b.mkv hold').replace('the file is', 'the files are').replace('Convert it', 'Convert them').replace('get it', 'get them');
      assert.equal(kept(await addClips(page, av1Clip(folder, 'a.webm'), av1Clip(folder, 'b.mkv'))), `Added 2 clips — timeline. ${several}`);
    },
  },
  {
    tool: 'video-suite',
    name: 'rest-47 001 A browser that cannot show or open AV1 does not promise an export or a converter',
    async run({ open }) {
      const clip = av1Clip('', 'a.webm');
      const blind = await (await open({ plainHttp: true, init: () => { for (const side of ['videoWidth', 'videoHeight']) Object.defineProperty(HTMLVideoElement.prototype, side, { get: () => 0 }); } })).openTool('video-suite');
      assert.equal((await addClips(blind, clip)).replace(/timeline [\d:.]+\./, 'timeline.'), `Added 1 clip — timeline. ${av1Problem('a.webm')}`);
      const without = await (await open({ plainHttp: true, init: () => { Object.defineProperty(HTMLVideoElement.prototype, 'onloadedmetadata', { set() { queueMicrotask(() => this.onerror?.(new Event('error'))); } }); } })).openTool('video-suite');
      assert.equal(await addClips(without, clip), `Could not read a.webm. ${av1Problem('a.webm')}`);
    },
  },
  {
    tool: 'video-suite',
    name: 'The card of a clip reads a video that stands in the page, says Video when nothing was drawn, and takes the video out again',
    async run({ open }) {
      // Safari draws nothing of a video that is not in the page or cannot be seen. `never` is a browser that draws none at all.
      const init = (never) => {
        const { drawImage } = CanvasRenderingContext2D.prototype;
        CanvasRenderingContext2D.prototype.drawImage = function (image, ...area) {
          if (image instanceof HTMLVideoElement) {
            window.tried = true;
            const { left, top, width, height } = image.getBoundingClientRect(), style = getComputedStyle(image);
            if (never || !image.isConnected || style.display === 'none' || style.visibility === 'hidden' || left + width <= 0 || top + height <= 0 || left >= innerWidth || top >= innerHeight) return;
          }
          drawImage.call(this, image, ...area);
        };
      };
      const gone = (page) => page.waitForFunction(() => window.tried && document.querySelectorAll('video').length === 1);
      const page = await (await open({ init: { content: `(${init})(false)` } })).openTool('video-suite');
      await addClips(page, redThenGreen());
      const [red, green, blue] = await cardColor(page);
      assert.ok(green > 200 && red < 80 && blue < 80, `The card has the color ${[red, green, blue]}`);
      await gone(page);
      const blank = await (await open({ init: { content: `(${init})(true)` } })).openTool('video-suite');
      await addClips(blank, redThenGreen());
      await gone(blank);
      assert.equal(await blank.locator('[data-clip="0"] img').count(), 0);
      assert.equal(await blank.locator('[data-clip="0"] .clip-thumb-ph').textContent(), 'Video');
    },
  },
  { tool: 'video-suite', name: 'The card of a clip shows its picture when the browser has that later than it says', run: greenCard(false) },
  { tool: 'video-suite', name: 'The card of a clip shows its picture in a browser that reports no pictures', run: greenCard(true) },
  {
    tool: 'video-suite',
    name: 'The cards of clips that show one picture for a long time have it at once',
    async run({ open, fixtures }) {
      const page = await (await open()).openTool('video-suite'), path = inFolder(await fixtures(), 'still.mp4', '-f', 'lavfi', '-i', 'color=yellow:s=320x180:r=1/10', '-frames:v', '1', ...H264);
      await page.locator('[data-add-clips]').setInputFiles([1, 2, 3, 4, 5].map((i) => ({ name: `${i}.mp4`, mimeType: 'video/mp4', buffer: readFileSync(path) })));
      await page.waitForSelector('[data-clip="4"]', { state: 'attached' });
      // About 0.1 seconds. With a wait of 2 seconds for each clip it was more than 8.
      await page.waitForFunction(() => document.querySelectorAll('[data-clip] img').length === 5, null, { timeout: 4000 });
    },
  },
  ...[false, true].map((unread) => ({
    tool: 'video-suite',
    name: `rest-40 021 One press is one picture where pictures stand for seconds${unread ? ', also in a file that does not say when they begin' : ''}`,
    async run({ open, fixtures }) {
      // Without its lists a file is like one of a kind that Video Studio does not know. Then only Chromium tells enough.
      const hide = () => { const { slice } = Blob.prototype; Blob.prototype.slice = function (...range) { return this.type.startsWith('video/') ? new Blob() : slice.apply(this, range); }; };
      const page = await (await open(unread ? { init: hide } : {})).openTool('video-suite'), folder = await fixtures();
      // One picture every 5 seconds, and ten in a second with a pause of 6 seconds after the fifth.
      await addClips(page, numbered(folder, 'slow.mp4', '1/5', 6), numbered(folder, 'pause.mp4', 10, 12, '-bf', '0', '-bsf:v', "setts=pts='if(lt(N,5),PTS,PTS+6/TB)':dts='if(lt(N,5),DTS,DTS+6/TB)'"));
      for (const [name, wanted] of [['fwd', 1], ['fwd', 2], ['back', 1], ['fwd', 2], ['fwd', 3]]) await step(page, name, wanted);
      await page.locator('[data-trim-set-start]').evaluate((node) => node.click());
      assert.equal(await page.locator('[data-trim-start]').inputValue(), '15');
      await page.locator('[data-clip="1"]').click();
      await page.waitForFunction(() => document.querySelector('[data-preview]').readyState >= 2);
      for (const [name, wanted] of [...[1, 2, 3, 4, 5, 6].map((number) => ['fwd', number]), ['back', 5], ['back', 4], ['back', 3]]) await step(page, name, wanted);
    },
  })),
  {
    tool: 'video-suite',
    name: 'Whole files are not called damaged when pictures stand for seconds or subtitles are longer, and one sentence is enough for a file that was added twice',
    async run({ open, fixtures }) {
      const page = await (await open({ plainHttp: true })).openTool('video-suite'), folder = await fixtures();
      const slides = numbered(folder, 'slides.mp4', '1/5', 5), film = numbered(folder, 'film.mp4', 10, 30), srt = join(folder, 'av-long.srt');
      writeFileSync(srt, '1\n00:00:00,000 --> 00:00:08,000\nlong\n');
      // WebKit on Linux never opens this MKV file.
      const titled = inFolder(folder, inWebKit ? 'titled.mp4' : 'titled.mkv', '-i', film, '-i', srt, '-map', '0', '-map', '1', '-c:v', 'copy', '-c:s', inWebKit ? 'mov_text' : 'srt');
      await addClips(page, slides, noMkv ? slides : inFolder(folder, 'slides.mkv', '-i', slides, '-c', 'copy'), slides);
      const { message, path } = await exported(page, folder);
      assert.match(message, /pictures per second\)\.$/);
      // Every picture for 5 seconds.
      const shown = numbersIn(path);
      assert.deepEqual(shown, shown.map((_, i) => Math.floor(i / shown.length * 15) % 5));
      await page.locator('[data-clear-clips]').evaluate((node) => node.click());
      await addClips(page, titled);
      assert.match((await exported(page, folder)).message, /\)\. The picture of "av-titled\.mk?[v4p]+" ends at 0:03\.0, so the rest of the clip is a still picture without sound\.$/);
      // It is said the same way while the clip plays.
      await page.locator('[data-play]').evaluate((node) => node.click());
      await says(page, /^The picture of "av-titled\.mk?[v4p]+" ends at 0:0[23]\.\d\.$/);
      await page.locator('[data-clear-clips]').evaluate((node) => node.click());
      const all = readFileSync(inFolder(folder, 'noise.mp4', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10:d=8', ...H264, '-g', '10', '-movflags', '+faststart')), half = { name: 'half.mp4', mimeType: 'video/mp4', buffer: all.subarray(0, all.length / 2) };
      await addClips(page, half, half);
      const { message: cut } = await exported(page, folder);
      assert.equal(cut.match(/"half\.mp4" ends at 0:0[345]\.\d, although it states 0:08, so the rest of the clip is a still picture without sound\. The file may be damaged or incomplete\./g).length, 1, cut);
    },
  },
  ...[['has no function for the times of pictures', () => { delete HTMLVideoElement.prototype.requestVideoFrameCallback; }], ['tells no times of pictures', () => { HTMLVideoElement.prototype.requestVideoFrameCallback = () => 1; }]].map(([what, init]) => ({
    tool: 'video-suite',
    name: 'rest-40 015 A clip whose times begin at 10 seconds is exported whole when the browser ' + what,
    async run({ open, fixtures }) {
      const page = await (await open({ init })).openTool('video-suite'), folder = await fixtures(), film = numbered(folder, 'plain.mp4', 5, 15, '-bf', '0');
      for (const ending of noMkv ? ['mp4'] : ['mp4', 'mkv']) {
        await addClips(page, inFolder(folder, `later.${ending}`, '-copyts', '-i', film, '-c', 'copy', '-output_ts_offset', '10'));
        // Firefox counts from the beginning of the content.
        const begin = Number(await page.locator('[data-trim-start]').inputValue());
        assert.ok(begin === 10 || begin === 0, `${ending} begins at ${begin}`);
        assert.match(await page.locator('[data-clip="0"] small').textContent(), /^0:03 · /, ending);
        await setField(page, 'fps', '30');
        const every = (from, to) => Array.from({ length: (to - from) * 6 }, (_, i) => from + Math.floor(i / 6));
        assert.deepEqual(numbersIn((await exported(page, folder)).path), every(0, 15), ending);
        await setField(page, 'trim-start', begin + 1);
        await setField(page, 'trim-end', begin + 2);
        assert.deepEqual(numbersIn((await exported(page, folder)).path), every(5, 10), ending);
        await page.locator('[data-clear-clips]').evaluate((node) => node.click());
      }
    },
  })),
  {
    tool: 'video-suite',
    name: 'A clip that this browser cannot show has the shape in which players show it, also when it was turned',
    async run({ open, fixtures }) {
      const page = await (await open({ plainHttp: true })).openTool('video-suite'), folder = await fixtures();
      // MPEG-4 Visual, which browsers do not play: stored as a square, with wide pixels, and turned by 90 degrees.
      const wide = inFolder(folder, 'wide.mp4', '-f', 'lavfi', '-i', 'testsrc2=s=240x240:r=10:d=1,setsar=4/3', '-f', 'lavfi', '-i', 'sine=d=1', '-c:v', 'mpeg4', '-c:a', 'aac');
      await addClips(page, inFolder(folder, 'turned.mp4', '-display_rotation', '90', '-i', wide, '-c', 'copy'));
      assert.match(await page.locator('[data-clip="0"] small').textContent(), / · 240×320$/);
      const { path } = await exported(page, folder);
      assert.equal(toolCommand('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', path]).toString().trim(), '240,320');
    },
  },
  {
    tool: 'audio-suite',
    name: 'rest-34 023 rest-34 026 A new project starts with its own Master and timeline window, and Undo takes back a change of Master',
    async run({ open }) {
      const page = await (await open({ plainHttp: true })).openTool('audio-suite');
      const master = async () => [await valueOf(page, 'master-volume'), await page.locator('[data-master-volume-value]').textContent(), await valueOf(page, 'master-mute')];
      await addSounds(page, sound('a.wav'));
      await choose(page, 'mute');
      // Every press of a key is one step, also after Undo.
      await page.locator('[data-master-volume]').focus();
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
      assert.deepEqual(await master(), ['97', '97%', false]);
      await page.keyboard.press('Control+z');
      assert.equal(await statusOf(page), 'Undo: Master volume');
      assert.deepEqual(await master(), ['98', '98%', false]);
      for (let i = 0; i < 2; i++) await page.keyboard.press('Control+z');
      assert.deepEqual([...await master(), await valueOf(page, 'mute')], ['100', '100%', false, true]);
      await page.keyboard.press('Control+z');
      assert.equal(await statusOf(page), 'Undo: Mute track');
      // A drag is one step.
      const { x, y, width, height } = await page.locator('[data-master-volume]').boundingBox();
      await page.mouse.move(x + width / 2, y + height / 2);
      await page.mouse.down();
      await page.mouse.move(x + width / 5, y + height / 2, { steps: 6 });
      await page.mouse.up();
      const dragged = await master();
      assert.ok(Number(dragged[0]) < 60, dragged[0]);
      await page.locator('[data-master-mute]').evaluate((node) => node.click());
      await choose(page, 'undo');
      assert.equal(await statusOf(page), 'Undo: Mute Master');
      assert.deepEqual(await master(), dragged);
      await choose(page, 'undo');
      assert.deepEqual(await master(), ['100', '100%', false]);
      for (let i = 0; i < 2; i++) await choose(page, 'redo');
      assert.deepEqual(await master(), [dragged[0], dragged[1], true]);
      await page.locator('[data-view-window]').selectOption('300');
      // What was set comes back with its project, as its first step.
      await page.reload();
      await says(page, /^Restored/);
      assert.deepEqual([...await master(), await valueOf(page, 'view-window')], [dragged[0], dragged[1], true, '300']);
      await choose(page, 'undo');
      assert.equal(await statusOf(page), 'Nothing to undo.');
      await newMix(page, 'Second', 'tones');
      assert.deepEqual([...await master(), await valueOf(page, 'view-window')], ['100', '100%', false, 'auto']);
      assert.match(await page.locator('[data-timeline-info]').textContent(), /window auto-fit$/);
      await choose(page, 'undo');
      assert.equal(await statusOf(page), 'Nothing to undo.');
      await choose(page, 'exp:wav');
      await says(page, /^Export ready: second\.wav\.$/);
      const peak = await page.locator('#tool-widget a[download]').first().evaluate(async (link) => new Int16Array((await (await fetch(link.href)).arrayBuffer()).slice(44)).reduce((most, value) => Math.max(most, Math.abs(value)), 0));
      assert.ok(peak > 8000, `The loudest sample is ${peak}`);
    },
  },
  {
    tool: 'audio-suite',
    name: 'rest-34 024 A recording ends with its project and is kept in Your Files, also when an earlier project is opened',
    async run({ open }) {
      const page = await (await open()).openTool('audio-suite');
      await newMix(page, 'First', 'tones');
      for (const [change, begins, tracks] of [
        [() => newMix(page, 'N2'), /^Created project "N2"\./, []],
        [() => newMix(page, 'N3', 'groove'), /^Created project "N3"\./, ['Demo groove']],
        [() => page.locator('.earlier-projects button', { hasText: 'First' }).first().click(), /^Restored your autosaved session\./, ['Test tones']],
      ]) {
        await record(page, false);
        await change();
        await says(page, KEPT);
        const text = await statusOf(page);
        assert.match(text, begins);
        assert.equal(await page.locator('[data-record]').textContent(), 'Record mic');
        assert.deepEqual(await names(page), tracks);
      }
      const [, name] = KEPT.exec(await statusOf(page));
      // The next one belongs to the project that is open now.
      await record(page);
      assert.deepEqual(await names(page), ['Test tones', 'Recording 1']);
      await page.evaluate(() => { location.hash = '#/gallery'; });
      await page.getByText(name).first().waitFor();
    },
  },
  {
    tool: 'audio-suite',
    name: 'rest-34 024 A recording that is being opened when another project is created does not get into it',
    async run({ open }) {
      const init = () => {
        const { decodeAudioData } = BaseAudioContext.prototype;
        BaseAudioContext.prototype.decodeAudioData = async function (...values) { await new Promise((resolve) => setTimeout(resolve, 1200)); return decodeAudioData.apply(this, values); };
      };
      const page = await (await open({ init })).openTool('audio-suite');
      await record(page, false);
      await page.locator('[data-record]').click();
      await says(page, /^Opening the recording/);
      await newMix(page, 'N2');
      await says(page, KEPT);
      assert.match(await statusOf(page), /^Created project "N2"\./);
      assert.deepEqual(await names(page), []);
    },
  },
  {
    tool: 'audio-suite',
    name: 'rest-34 027 A timeline window can be moved to every clip, and a clip outside of it is named',
    async run({ open }) {
      for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
        const page = await (await open({ plainHttp: true, viewport })).openTool('audio-suite');
        await addSounds(page, sound('long.wav', 20), sound('late.wav', 3));
        await page.locator('[data-track-row="1"]').click();
        await setField(page, 'offset', 60);
        const place = page.locator('[data-view-from]'), info = () => page.locator('[data-timeline-info]').textContent();
        assert.equal(await place.isVisible(), false);
        await choose(page, 'view:30');
        assert.equal(await place.isVisible(), true);
        assert.match(await info(), / · window 0:30\.0 · 1 clip outside of it$/);
        assert.equal(await page.locator('canvas[data-wave="1"]').getAttribute('aria-label'), 'Waveform for late. It lies outside of the timeline window, from 1:00.0 to 1:03.0.');
        assert.match(await page.locator('[data-track-row="1"] small').textContent(), / · outside of the window$/);
        assert.ok(await colorsOf(page, 1) > 3, 'The row of the clip says where it is');
        // With the keyboard to the end, where the other clip is outside.
        await place.focus();
        await page.keyboard.press('End');
        assert.equal(await place.getAttribute('aria-valuetext'), '0:33 to 1:03');
        assert.match(await info(), / · window 0:33\.0 to 1:03\.0 · 1 clip outside of it$/);
        assert.match(await page.locator('canvas[data-wave="0"]').getAttribute('aria-label'), /outside of the timeline window, from 0:00\.0 to 0:20\.0\.$/);
        assert.equal(await page.locator('canvas[data-wave="1"]').getAttribute('aria-label'), 'Waveform for late. Drag edges to trim, drag body to move.');
        // The clip fills the last tenth and is moved by a tenth of 30 seconds to the left.
        const drawn = await page.locator('canvas[data-wave="1"]').evaluate((canvas) => { const { data } = canvas.getContext('2d').getImageData(0, canvas.height / 2, canvas.width, 1); let first = 0; while (data[first * 4] < 60) first++; return first / canvas.width; });
        assert.ok(Math.abs(drawn - 0.9) < 0.005, `It is drawn from ${drawn}`);
        const canvas = page.locator('canvas[data-wave="1"]');
        await canvas.scrollIntoViewIfNeeded();
        const box = await canvas.boundingBox();
        await page.mouse.move(box.x + box.width * 0.95, box.y + 30);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.85, box.y + 30, { steps: 4 });
        await page.mouse.up();
        const offset = Number(await valueOf(page, 'offset'));
        assert.ok(Math.abs(offset - 57) < 0.3, String(offset));
        // The window ends with the clip of three seconds, in whole seconds.
        assert.equal(await valueOf(page, 'view-from'), String(Math.ceil(offset + 3 - 30 - 0.001)));
        // A click into the middle does not take an edge that is far away.
        assert.equal(await valueOf(page, 'trim-end'), '3');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await choose(page, 'view:auto');
        assert.equal(await place.isVisible(), false);
        assert.match(await info(), / · window auto-fit$/);
        await page.context().close();
      }
    },
  },
  {
    tool: 'audio-suite',
    name: 'rest-34 029 rest-34 030 rest-34 031 Without a track its fields are empty and off, and every command says what is missing',
    async run({ open }) {
      const page = await (await open({ plainHttp: true })).openTool('audio-suite');
      const fields = () => page.locator('[data-opt-audio] input').evaluateAll((list) => list.map((field) => [field.type === 'checkbox' ? field.checked : field.value, field.disabled]));
      const blank = await fields();
      assert.deepEqual(blank, [...['0', '0', '0', '0', '0', '1'], false, false, false, ...Array(5).fill('0')].map((value) => [value, true]));
      const commands = { ...Object.fromEntries(['mute', 'solo', 'reverse', 'eq-reset', 'dup', 'del'].map((name) => [name, `[data-menu-action="${name}"]`])), ...Object.fromEntries(['[data-fade-preset="2"]', '[data-eq-reset]', '[data-dup-track]', '.audio-side [data-track-del]'].map((name) => [name, name])) };
      for (const [name, selector] of Object.entries(commands)) {
        await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = '-'; });
        await page.locator(selector).evaluate((node) => node.click());
        assert.equal(await statusOf(page), 'Add tracks first.', name);
      }
      assert.equal(await page.locator('[data-undo-btn]').isDisabled(), true);
      await addSounds(page, sound('a.wav', 3));
      await page.locator('[data-audio-tool="fx"]').click();
      const speeds = {};
      for (const value of ['0.5', '0', '-1', '0.1', '10', '1.5', '']) speeds[value] = await typeInto(page, 'speed', value);
      assert.deepEqual(speeds, { '0.5': '0.5', 0: '0.25', '-1': '0.25', '0.1': '0.25', 10: '3', 1.5: '1.5', '': '1.5' });
      await typeInto(page, 'gain', 6);
      await choose(page, 'clear');
      assert.deepEqual(await fields(), blank);
      await choose(page, 'undo');
      assert.deepEqual([await valueOf(page, 'speed'), await valueOf(page, 'gain'), await valueOf(page, 'trim-end'), await page.locator('[data-speed]').isDisabled()], ['1.5', '6', '3', false]);
      // The focus of a field that is turned off goes to the tool it belongs to, and Redo works from there.
      await page.locator('[data-pan]').focus();
      while (!await page.locator('[data-pan]').isDisabled()) await page.keyboard.press('Control+z');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.audioTool), 'fx');
      await page.keyboard.press('Control+y');
      assert.deepEqual([await names(page), await statusOf(page)], [['a'], 'Redo: Add tracks']);
    },
  },
  {
    tool: 'audio-suite',
    name: 'rest-34 032 No two recordings of a project have the same name, also after one was removed and brought back',
    async run({ open }) {
      const page = await (await open()).openTool('audio-suite');
      await addSounds(page, sound('a.wav'));
      for (let i = 0; i < 2; i++) await record(page);
      await page.locator('[data-track-del="1"]').click();
      await record(page);
      assert.deepEqual(await names(page), ['a', 'Recording 2', 'Recording 3']);
      // The last one is removed too. It can come back with Undo, so its name stays taken.
      await page.locator('[data-track-del="2"]').click();
      await record(page);
      assert.deepEqual(await names(page), ['a', 'Recording 2', 'Recording 4']);
    },
  },
  {
    tool: 'audio-suite',
    name: 'rest-34 032 Names of files do not count as recordings, and a recording keeps its number under another name and after a reload',
    async run({ open }) {
      const page = await (await open()).openTool('audio-suite');
      for (const name of ['Recording 20261224_101500', 'Recording 24 12 2026', 'Recording 101']) {
        await newMix(page, name);
        await addSounds(page, sound(name + '.wav'));
        await record(page);
        assert.deepEqual(await names(page), [name, 'Recording 1']);
      }
      // A file has the name that would come next.
      await addSounds(page, sound('Recording 2.wav'));
      await record(page);
      assert.deepEqual((await names(page)).slice(1), ['Recording 1', 'Recording 2', 'Recording 3']);
      await page.locator('[data-track-name="3"]').fill('Vocals');
      await page.keyboard.press('Tab');
      await page.waitForFunction(() => Object.entries(localStorage).some(([key, text]) => /autosave-audio/.test(key) && text.includes('"Vocals"')));
      await page.reload();
      await says(page, /^Restored your autosaved session\.$/);
      await record(page);
      assert.deepEqual((await names(page)).slice(2), ['Recording 2', 'Vocals', 'Recording 4']);
    },
  },
  {
    tool: 'audio-suite',
    name: 'rest-34 032 Recordings go on from those of a project that an earlier version has stored, also while it is being opened',
    async run({ open }) {
      const init = () => {
        const { decodeAudioData } = BaseAudioContext.prototype;
        BaseAudioContext.prototype.decodeAudioData = async function (data) { while (window.waits && data.byteLength > 150000) await new Promise((resolve) => setTimeout(resolve, 20)); return decodeAudioData.call(this, data); };
        // Earlier versions stored the name alone.
        const { parse } = JSON;
        JSON.parse = (text, ...more) => { const value = parse(text, ...more); if (value?.tracks) for (const track of value.tracks) delete track.recording; return value; };
      };
      const page = await (await open({ init })).openTool('audio-suite');
      await newMix(page, 'Old');
      await addSounds(page, ...['Recording 4', 'Recording 5 copy', 'Recording 20261224'].map((name) => sound(name + '.wav', 2)));
      await newMix(page, 'New');
      await page.evaluate(() => { window.waits = true; });
      await page.locator('.earlier-projects button', { hasText: 'Old' }).first().click();
      await says(page, /^Opening the project…$/);
      await record(page);
      assert.deepEqual(await names(page), ['Recording 6']);
      // One that still runs when the project is there goes on, and the line says so.
      await record(page, false);
      await page.evaluate(() => { window.waits = false; });
      await says(page, /^Restored your autosaved session\./);
      assert.deepEqual([await statusOf(page), await page.locator('[data-record]').textContent()], ['Restored your autosaved session. Recording… click again to stop.', 'Stop recording']);
      await page.locator('[data-record]').click();
      await says(page, /^Added Recording/);
      assert.deepEqual(await names(page), ['Recording 4', 'Recording 5 copy', 'Recording 20261224', 'Recording 6', 'Recording 7']);
    },
  },
  {
    tool: 'audio-suite',
    name: 'rest-34 024 The line says at once that another project is being opened or created, not that a recording is running',
    async run({ open }) {
      const init = () => {
        const { decodeAudioData } = BaseAudioContext.prototype, { startRendering } = OfflineAudioContext.prototype;
        const until = async () => { while (window.waits) await new Promise((resolve) => setTimeout(resolve, 20)); };
        BaseAudioContext.prototype.decodeAudioData = async function (...values) { await until(); return decodeAudioData.apply(this, values); };
        OfflineAudioContext.prototype.startRendering = async function () { await until(); return startRendering.call(this); };
      };
      const page = await (await open({ init })).openTool('audio-suite');
      const hold = (wait) => page.evaluate((wait) => { window.waits = wait; }, wait), button = () => page.locator('[data-record]').textContent();
      await newMix(page, 'First', 'tones');
      await newMix(page, 'Second', 'tones');
      for (const [begins, answer, ended] of [
        [() => page.locator('.earlier-projects button', { hasText: 'First' }).first().click(), 'Opening the project…', /^Restored your autosaved session\. The recording/],
        [async () => { await choose(page, 'create'); await page.locator('[data-create-name]').fill('Third'); await page.locator('[data-create-template]').selectOption('groove'); await page.locator('[data-create-go]').click(); }, 'Creating the project…', /^Created project "Third"\. The recording/],
      ]) {
        await record(page, false);
        await hold(true);
        await begins();
        await page.waitForFunction(() => document.querySelector('[data-record]').textContent === 'Record mic');
        assert.deepEqual([await statusOf(page), await button()], [answer, 'Record mic']);
        await hold(false);
        await says(page, ended);
        await says(page, KEPT);
      }
    },
  },
  {
    tool: 'video-suite',
    name: 'The line says that another project is being opened, not that a clip for the one before is being read',
    async run({ open }) {
      const init = () => {
        // The file of a stored project comes late.
        const { getFile } = FileSystemFileHandle.prototype;
        FileSystemFileHandle.prototype.getFile = async function () { while (window.waits) await new Promise((resolve) => setTimeout(resolve, 20)); return getFile.call(this); };
      };
      const page = await (await open({ init })).openTool('video-suite');
      await addClips(page, { ...redThenGreen(), name: 'first.mp4' });
      await choose(page, 'create');
      await page.locator('[data-create-name]').fill('Second');
      await page.locator('[data-create-go]').click();
      await says(page, /^Created project "Second"/);
      const earlier = page.locator('.earlier-projects button', { hasText: 'first' }).first();
      await earlier.waitFor();
      await page.evaluate(() => { window.waits = true; document.querySelector('#tool-widget [role=status]').textContent = 'Reading second.mp4…'; });
      await earlier.click();
      await says(page, /^Opening the project…$/);
      await page.evaluate(() => { window.waits = false; });
      await says(page, /^Restored your autosaved timeline\.$/);
    },
  },
  {
    tool: 'audio-suite',
    name: 'rest-34 033 The tab of a new project goes together with the template that is chosen beside it',
    async run({ open }) {
      const page = await (await open({ plainHttp: true })).openTool('audio-suite');
      const shown = () => page.evaluate(() => [document.querySelector('[data-create-tab][aria-selected=true]')?.textContent, document.querySelector('[data-create-template]').value, document.querySelector('[data-create-presets]').offsetHeight > 0, document.querySelector('.create-preset.is-active strong').textContent, document.querySelector('[data-create-summary]').textContent]);
      const template = page.locator('[data-create-template]'), tab = (name) => page.locator(`[data-create-tab="${name}"]`).click();
      const groove = ['Templates', 'groove', true, 'Demo groove', 'One generated groove track, 4 seconds, stereo'], empty = 'Empty timeline, ready for your tracks';
      await choose(page, 'create');
      await tab('blank');
      assert.deepEqual(await shown(), ['Blank', 'blank', false, 'Blank project', empty]);
      await template.selectOption('groove');
      assert.deepEqual(await shown(), groove);
      await template.selectOption('blank');
      assert.deepEqual(await shown(), ['Templates', 'blank', true, 'Blank project', empty]);
      await template.selectOption('groove');
      await tab('blank');
      assert.deepEqual(await shown(), ['Blank', 'blank', false, 'Blank project', empty]);
    },
  },
  ...[['audio-suite', ['Templates', 'Blank']], ['video-suite', ['Aspect', 'Custom']]].map(([tool, [first, second]]) => ({
    tool,
    name: 'rest-34 034 The active tab of the dialog for a new project is announced as selected',
    async run({ open }) {
      const page = await (await open({ plainHttp: true })).openTool(tool);
      await choose(page, 'create');
      assert.deepEqual(await selectedTabs(page), [[first, true], [second, false]]);
      const weight = () => page.locator('[data-create-tab]').evaluateAll((tabs) => tabs.map((tab) => getComputedStyle(tab).fontWeight));
      assert.deepEqual([(await weight())[0], (await weight())[1] === '700'], ['700', false]);
      await page.locator('[data-create-tab]').nth(1).click();
      assert.deepEqual(await selectedTabs(page), [[first, false], [second, true]]);
      assert.equal(await page.locator('[role=tab][aria-pressed]').count(), 0);
    },
  })),
  {
    tool: 'video-suite',
    name: 'A GIF has at most 50 pictures per second and runs as fast as the clips',
    async run({ open, fixtures }) {
      const page = await (await open({ plainHttp: true })).openTool('video-suite'), folder = await fixtures();
      await addClips(page, numbered(folder, 'sixty.mp4', 60, 60));
      await setField(page, 'format', 'gif');
      const note = / Browsers show a GIF with more than 50 pictures per second too slowly, so this one has 50\.$/;
      for (const [fps, rate, isNamed] of [['60', 50, true], ['50', 50, false], ['30', 30, false]]) {
        await setField(page, 'fps', fps);
        const { message, path } = await exported(page, folder), delays = delaysOf(path);
        assert.ok(message.includes(`${rate} pictures per second).`), message);
        assert.equal(note.test(message), isNamed, message);
        assert.equal(note.test(await statusOf(page)), isNamed);
        // Browsers take 0.01 seconds for 0.1.
        assert.ok(Math.min(...delays) >= 2, `${fps}: ${delays}`);
        assert.ok(Math.abs(delays.reduce((sum, delay) => sum + delay, 0) - 100) <= 3, `${fps}: ${delays}`);
      }
      // Other formats have the rate that was chosen.
      await setField(page, 'format', 'mp4');
      await setField(page, 'fps', '60');
      assert.match((await exported(page, folder)).message, /60 pictures per second\)\.$/);
    },
  },
  {
    tool: 'video-suite',
    name: 'The aspect of a crop belongs to its clip: another clip, Clear crop and a new project begin with Free drag',
    async run({ open, fixtures }) {
      const page = await (await open({ plainHttp: true })).openTool('video-suite'), folder = await fixtures();
      const crop = async () => [await valueOf(page, 'crop-aspect'), await page.locator('[data-crop-info]').textContent()], none = ['', 'No crop set.'];
      // With real keys, because a browser reports nothing when the entry stays the same.
      const type = async (letters) => { await page.locator('[data-crop-aspect]').focus(); await page.keyboard.type(letters); await page.keyboard.press('Tab'); };
      const square = ['1:1', 'Crop 22%,0% → 78%,100%'], card = (i) => page.locator(`[data-clip="${i}"]`).click();
      await addClips(page, numbered(folder, 'one.mp4', 10, 10), numbered(folder, 'two.mp4', 10, 10));
      await page.locator('[data-video-tool="crop"]').click();
      await card(0);
      await type('Sq');
      assert.deepEqual(await crop(), square);
      await card(1);
      assert.deepEqual(await crop(), none);
      await type('Sq');
      assert.deepEqual(await crop(), square);
      await card(0);
      assert.deepEqual(await crop(), square);
      await page.locator('[data-clear-crop]').click();
      assert.deepEqual(await crop(), none);
      await type('Sq');
      assert.deepEqual(await crop(), square);
      await choose(page, 'undo');
      assert.deepEqual(await crop(), none);
      await choose(page, 'redo');
      assert.deepEqual(await crop(), square);
      // It turns with the clip, and the width still brings the height with it.
      await page.locator('[data-crop-aspect]').selectOption('16:9');
      await choose(page, 'rotr');
      assert.equal((await crop())[0], '9:16');
      await choose(page, 'rotl');
      assert.deepEqual(await crop(), ['16:9', 'No crop set.']);
      await setField(page, 'crop-w', 50);
      assert.deepEqual(await crop(), ['16:9', 'Crop 0%,0% → 50%,50%']);
      // It is stored with the clip.
      await page.reload();
      await says(page, /^Restored/);
      assert.deepEqual(await crop(), ['16:9', 'Crop 0%,0% → 50%,50%']);
      await choose(page, 'create');
      await page.locator('[data-create-go]').click();
      await says(page, /^Created project/);
      await addClips(page, numbered(folder, 'one.mp4', 10, 10));
      assert.deepEqual(await crop(), none);
      await setField(page, 'crop-w', 50);
      assert.deepEqual(await crop(), ['', 'Crop 0%,0% → 50%,100%']);
    },
  },
  {
    tool: 'audio-suite',
    name: 'Undo of Clear tracks selects the track that was selected before, not the first one',
    async run({ open }) {
      const page = await (await open({ plainHttp: true })).openTool('audio-suite');
      const active = () => page.locator('[data-track-row].is-active [data-track-name]').evaluateAll((list) => list.map((field) => field.value));
      const go = async (...actions) => { for (const action of actions) await choose(page, action); return active(); };
      await addSounds(page, ...['a.wav', 'b.wav', 'c.wav'].map((name) => sound(name)));
      await page.locator('[data-track-row="2"]').click();
      assert.deepEqual(await active(), ['c']);
      assert.deepEqual(await go('clear', 'undo'), ['c']);
      // The next change goes to that track.
      await page.locator('[data-audio-tool="fx"]').click();
      await setField(page, 'gain', 6);
      assert.deepEqual(await page.locator('[data-track-row] small').evaluateAll((list) => list.map((node) => /6 ?dB/.test(node.textContent))), [false, false, true]);
      await page.locator('[data-track-row="1"]').click();
      assert.deepEqual(await go('clear', 'undo'), ['b']);
      // Also when another track was there in the meantime.
      await go('clear');
      await addSounds(page, sound('d.wav'));
      assert.deepEqual(await active(), ['d']);
      assert.deepEqual(await go('undo', 'undo'), ['b']);
      // A single track that changes or comes back is selected, as before.
      assert.deepEqual(await go('undo'), ['c']);
      assert.deepEqual(await go('undo'), []);
      assert.deepEqual(await go('redo'), ['c']);
      await page.locator('[data-track-row="0"]').click();
      await choose(page, 'del');
      await page.locator('[data-track-row="1"]').click();
      assert.deepEqual(await go('undo'), ['a']);
    },
  },
  {
    tool: 'audio-suite',
    name: 'rest-34 029 A project whose files are gone, or are still being read, does not show the settings of the project before it',
    async run({ open }) {
      const init = () => {
        const { decodeAudioData } = BaseAudioContext.prototype;
        window.decoding = 'as usual';
        BaseAudioContext.prototype.decodeAudioData = async function (...values) {
          while (window.decoding === 'waits') await new Promise((resolve) => setTimeout(resolve, 20));
          if (window.decoding === 'fails') throw new DOMException('No sound', 'EncodingError');
          return decodeAudioData.apply(this, values);
        };
      };
      const page = await (await open({ init, plainHttp: true })).openTool('audio-suite');
      const fields = () => page.locator('[data-opt-audio] input').evaluateAll((list) => list.map((field) => [field.type === 'checkbox' ? field.checked : field.value, field.disabled]));
      const blank = await fields(), info = () => page.locator('[data-track-info]').textContent(), opens = (name) => page.locator('.earlier-projects button', { hasText: name }).first().click();
      for (const name of ['First', 'Second']) { await newMix(page, name); await addSounds(page, sound(name + '.wav')); }
      await page.locator('[data-audio-tool="fx"]').click();
      await setField(page, 'speed', 2);
      await setField(page, 'gain', 5);
      await page.evaluate(() => { window.decoding = 'waits'; });
      await opens('First');
      await page.waitForFunction(() => !document.querySelector('[data-track-row]'));
      assert.deepEqual([await fields(), await info()], [blank, 'No track selected.']);
      await page.evaluate(() => { window.decoding = 'fails'; });
      await says(page, /^The tracks of your autosaved session are no longer stored\. Add them again\.$/);
      assert.deepEqual([await fields(), await info()], [blank, 'No track selected.']);
      await page.evaluate(() => { window.decoding = 'as usual'; });
      await opens('Second');
      await says(page, /^Restored your autosaved session\.$/);
      assert.deepEqual([await valueOf(page, 'speed'), await valueOf(page, 'gain'), await page.locator('[data-speed]').isDisabled()], ['2', '5', false]);
    },
  },
  {
    tool: 'video-suite',
    name: 'Undo of Clear timeline shows the clip that was shown before, not the first one',
    async run({ open, fixtures }) {
      const page = await (await open({ plainHttp: true })).openTool('video-suite'), { buffer } = redThenGreen();
      const active = () => page.locator('.clip-card.is-active strong').allTextContents();
      const go = async (...actions) => { for (const action of actions) await choose(page, action); return active(); };
      await addClips(page, ...['a.mp4', 'b.mp4', 'c.mp4'].map((name) => ({ name, mimeType: 'video/mp4', buffer })));
      const [, second, third] = await page.locator('.clip-card strong').allTextContents();
      await page.locator('[data-clip="2"]').click();
      assert.deepEqual(await go('clear', 'undo'), [third]);
      await page.locator('[data-clip="1"]').click();
      assert.deepEqual(await go('clear', 'undo'), [second]);
      assert.deepEqual(await go('undo'), []);
      assert.deepEqual(await go('redo'), [second]);
    },
  },
  {
    tool: 'video-suite',
    name: 'Set start at playhead begins the clip with the picture on the screen, also right behind its beginning and right before its end',
    async run({ open, fixtures }) {
      const page = await (await open({ plainHttp: true })).openTool('video-suite'), folder = await fixtures();
      await addClips(page, numbered(folder, 'thirty.mp4', 30, 15));
      const seek = (seconds) => page.evaluate((at) => new Promise((resolve) => {
        const video = document.querySelector('[data-preview]');
        video.addEventListener('seeked', () => setTimeout(resolve, 400), { once: true });
        video.currentTime = at;
      }), seconds);
      const setStart = async () => {
        await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = ''; document.querySelector('[data-trim-set-start]').click(); });
        await says(page, /^Trim start set/);
        await page.waitForTimeout(400); // until the picture is on the screen
      };
      // Picture 10 begins at 0.33333 and ends at 0.36667. Rounded to milliseconds, the first place lies before it and the
      // last one behind it.
      for (const [at, wanted] of [[0.3334, '0.334'], [0.35, '0.35'], [0.3666, '0.366']]) {
        await setField(page, 'trim-start', 0);
        // The preview goes to the beginning of the clip then.
        await page.waitForFunction(() => { const video = document.querySelector('[data-preview]'); return !video.seeking && video.currentTime < 0.01; });
        await seek(at);
        for (let tries = 0; tries < 20 && await page.evaluate(numberShown) !== 10; tries++) await page.waitForTimeout(250); // a slow computer draws it later
        assert.equal(await page.evaluate(numberShown), 10, String(at));
        await setStart();
        assert.deepEqual([await valueOf(page, 'trim-start'), await page.evaluate(numberShown)], [wanted, 10], String(at));
        assert.equal(numbersIn((await exported(page, folder)).path)[0], 10, String(at));
      }
      // A clip keeps a tenth of a second. The preview goes to where it begins then.
      await setField(page, 'trim-start', 0);
      await seek(0.48);
      await setStart();
      assert.deepEqual([await valueOf(page, 'trim-start'), await page.evaluate(numberShown)], ['0.4', 12]);
    },
  },
  {
    tool: 'video-suite',
    name: 'An export or a frame names the clip or the subtitles that were changed or deleted on the disk',
    timeout: 60000,
    async run({ open, fixtures }) {
      const page = await (await open()).openTool('video-suite'), folder = await fixtures(), clip = redThenGreen().buffer;
      const film = join(folder, 'av-gone.mp4'), lines = join(folder, 'av-gone.srt'), cue = '1\n00:00:00,000 --> 00:00:03,000\nHello\n';
      // The page gets the file on the disk, as when somebody chooses it, and has read it once before it changes.
      const choosing = async (field, path, said) => {
        utimesSync(path, 1.7e9, 1.7e9); // Chromium compares whole seconds.
        await page.locator(field).setInputFiles(path);
        await says(page, said);
        await page.locator(field).evaluate((node) => node.files[0]?.arrayBuffer());
      };
      const fails = async (action) => {
        await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = ''; });
        await choose(page, action);
        await says(page, /^(Export (ready|failed)|Frame (saved|grab failed))/);
        return statusOf(page);
      };
      const gone = (name, again) => `${name} can no longer be read, because it was changed, moved or deleted. ${again} it again.`;
      for (const end of [(path) => rmSync(path), (path) => writeFileSync(path, 'something else')]) {
        writeFileSync(film, clip);
        await choosing('[data-add-clips]', film, /^Added 1/);
        end(film);
        assert.equal(await fails('export'), 'Export failed: ' + gone('av-gone.mp4', 'Add'));
        assert.equal(await fails('frame'), 'Frame grab failed: ' + gone('av-gone.mp4', 'Add'));
        await choose(page, 'clear');
        await addClips(page, { name: 'whole.mp4', mimeType: 'video/mp4', buffer: clip });
        writeFileSync(lines, cue);
        await choosing('[data-sub-file]', lines, /^Subtitles loaded/);
        end(lines);
        await choose(page, 'burn-subs');
        assert.equal(await fails('export'), 'Export failed: ' + gone('av-gone.srt', 'Choose'));
        assert.equal(await fails('frame'), 'Frame grab failed: ' + gone('av-gone.srt', 'Choose'));
        await choose(page, 'burn-subs');
        await choose(page, 'clear');
      }
    },
  },
  {
    tool: 'video-suite',
    name: 'A frame that was saved while the project was changed says that it is from before the changes',
    async run({ open }) {
      const page = await (await open({ plainHttp: true })).openTool('video-suite');
      await addClips(page, redThenGreen());
      const saved = page.waitForEvent('download');
      await page.evaluate(() => {
        const status = document.querySelector('#tool-widget [role=status]'), press = (action) => document.querySelector(`[data-menu-action="${action}"]`).click();
        const flip = new MutationObserver(() => { if (status.textContent.startsWith('Grabbing')) { flip.disconnect(); press('flipv'); } });
        flip.observe(status, { childList: true, characterData: true, subtree: true });
        press('frame');
      });
      assert.equal((await saved).suggestedFilename(), 'frame.png');
      await says(page, /^(Downloaded|Frame saved)/);
      assert.equal(await statusOf(page), 'Downloaded frame.png. It is the picture at 0:00.0 from before your last changes.');
      assert.equal(await page.locator('#tool-widget a[download]').count(), 0);
      await choose(page, 'frame');
      await says(page, /^Frame saved/);
      assert.equal(await statusOf(page), 'Frame saved at 0:00.0.');
      assert.equal(await page.locator('#tool-widget a[download]').count() > 0, true);
    },
  },
  ...[['audio-suite', '[data-audio-tool="fx"]', 'gain', 0], ['video-suite', '[data-video-tool="transform"]', 'volume', 100]].flatMap(([tool, panel, name, start]) => [false, true].map((silent) => ({
    tool,
    name: `Undo works in a number field, one press is one step${silent ? ', also in a browser that sends no change for the value of its last one' : ''}`,
    async run({ open }) {
      const page = await (await open({ plainHttp: true, ...(silent && { init: silentNumbers }) })).openTool(tool), isSound = tool === 'audio-suite';
      if (isSound) await addSounds(page, sound('a.wav')); else await addClips(page, video('-f', 'lavfi', '-i', 'color=red:s=64x64:r=10:d=1', '-f', 'lavfi', '-i', 'sine=d=1'));
      await page.locator(panel).click();
      const field = page.locator(`[data-${name}]`), values = [], presses = async (key, times) => { for (let i = 0; i < times; i++) { await page.keyboard.press(key); values.push(Number(await field.inputValue()) - start); } };
      const isThere = () => field.evaluate((node) => node === document.activeElement);
      // What the Studio holds, not only the field.
      const held = async () => isSound ? Number(/(-?\d+)dB/.exec(await page.locator('[data-track-row="0"]').textContent())?.[1] ?? 0) : Math.round(Number(await valueOf(page, name)) - start);
      await field.focus();
      await presses('ArrowUp', 3);
      await presses('Control+z', 1);
      await presses('ArrowUp', 3);
      await presses('Control+z', 5);
      await presses('Control+y', 2);
      assert.deepEqual(values, [1, 2, 3, 2, 3, 4, 5, 4, 3, 2, 1, 0, 1, 2]);
      assert.equal(await isThere(), true);
      if (isSound) assert.equal(await held(), 2);
      // The same value typed again after Undo counts too, and what is being typed belongs to the browser.
      for (const end of ['Enter', 'Tab']) {
        await field.fill('9');
        await page.keyboard.press('Enter');
        await page.keyboard.press('Control+z');
        assert.deepEqual([await field.inputValue(), await isThere()], [String(start + 2), true]);
        await page.keyboard.press('Control+a');
        await page.keyboard.type('9');
        await page.keyboard.press(end);
        assert.equal(await field.inputValue(), '9');
        if (isSound) assert.equal(await held(), 9);
        await choose(page, 'undo');
        assert.equal(await field.inputValue(), String(start + 2), end);
        await field.focus();
      }
      await page.keyboard.press('Control+a');
      await page.keyboard.type('7');
      await page.keyboard.press('Control+z');
      assert.notEqual(await field.inputValue(), '7');
      assert.equal(await isThere(), true);
      // Nothing of the project changes from the fields of a new one.
      await field.blur();
      const before = await valueOf(page, name);
      await choose(page, 'create');
      await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = '-'; });
      await page.locator('[data-create-name]').focus();
      await page.keyboard.press('Control+z');
      assert.deepEqual([await valueOf(page, name), await statusOf(page)], [before, '-']);
    },
  }))),
];
