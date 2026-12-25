// Audio and Video Studio: answers that stay in view on a phone, and the pictures on the clip cards.
import assert from 'node:assert/strict';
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
  { tool: 'video-suite', name: 'The card of a clip shows its picture when the browser has that later than it says', run: greenCard(false) },
  { tool: 'video-suite', name: 'The card of a clip shows its picture in a browser that reports no pictures', run: greenCard(true) },
];
