// What the real Safari on a Mac showed for version 1.2.1. The checks run in every browser.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolCommand } from '../fixtures.mjs';
import { engine, onMac } from '../other-browsers.mjs';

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
];
