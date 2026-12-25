// Audio and Video Studio: answers and settings that are in view on a phone, the focus after Undo, clips in AV1, the
// pictures on the clip cards, and clips whose pictures stand for seconds or begin late.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { av1Problem } from '../../../src/shared/media.js';
import { toolCommand } from '../fixtures.mjs';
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
  assert.ok(green > 200 && red < 60 && blue < 60, `The card has the color ${[red, green, blue]}`);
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

// Fills the room that the browser has for files. What is made then looks like a file, but cannot be read.
const fill = (page) => page.evaluate(async () => {
  const unit = new Uint8Array(64 << 20), kept = window.kept = [];
  for (const megabytes of [64, 8, 1]) for (let i = 0; i < 500; i++) {
    const blob = new Blob([unit.subarray(0, megabytes << 20)]);
    try { await blob.slice(0, 1).arrayBuffer(); } catch { break; }
    kept.push(blob);
  }
});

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
      await page.context().newCDPSession(page).then((tools) => tools.send('HeapProfiler.collectGarbage'));
      await page.waitForFunction(() => new Blob([new Uint8Array(12 << 20)]).slice(0, 1).arrayBuffer().then(() => true, () => false));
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
      assert.ok(green > 200 && red < 60 && blue < 60, `The card has the color ${[red, green, blue]}`);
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
      const titled = inFolder(folder, 'titled.mkv', '-i', film, '-i', srt, '-map', '0', '-map', '1', '-c:v', 'copy', '-c:s', 'srt');
      await addClips(page, slides, inFolder(folder, 'slides.mkv', '-i', slides, '-c', 'copy'), slides);
      const { message, path } = await exported(page, folder);
      assert.match(message, /pictures per second\)\.$/);
      // Every picture for 5 seconds.
      const shown = numbersIn(path);
      assert.deepEqual(shown, shown.map((_, i) => Math.floor(i / shown.length * 15) % 5));
      await page.locator('[data-clear-clips]').evaluate((node) => node.click());
      await addClips(page, titled);
      assert.match((await exported(page, folder)).message, /\)\. The picture of "av-titled\.mkv" ends at 0:03\.0, so the rest of the clip is a still picture without sound\.$/);
      // It is said the same way while the clip plays.
      await page.locator('[data-play]').evaluate((node) => node.click());
      await says(page, /^The picture of "av-titled\.mkv" ends at 0:0[23]\.\d\.$/);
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
      for (const ending of ['mp4', 'mkv']) {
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
];
