// What the real Safari on a Mac showed for version 1.2.1. The checks run in every browser.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolCommand } from '../fixtures.mjs';

const folder = mkdtempSync(join(tmpdir(), 'localkit-real-safari-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
let made;
const film = () => {
  if (!made) toolCommand('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10:d=2', '-f', 'lavfi', '-i', 'sine=d=2', '-c:v', 'libvpx', '-c:a', 'libopus', '-shortest', made = join(folder, 'film.webm')]);
  return made;
};
// Notes for every video of the page whether it had a place there while the browser read its beginning.
const watchStarts = () => {
  window.starts = [];
  document.addEventListener('loadedmetadata', ({ target }) => { if (target.localName === 'video') window.starts.push(target.checkVisibility()); }, true);
};
const placedLater = async (page) => {
  const starts = await page.evaluate(() => window.starts.splice(0));
  assert.ok(starts.length > 0, 'No video of the page was read');
  assert.ok(starts.every((shown) => !shown), 'A video stood on the page before its beginning was read');
};

export const checks = [
  {
    tool: 'video-converter',
    name: 'a WebM film gets its place on the page when it is read, because Safari can stop for good before',
    async run({ open }) {
      const session = await open({ init: watchStarts }), { page } = session;
      await session.runTool('video-converter', { files: film(), format: 'WebM' });
      const shown = page.locator('#result video');
      await shown.waitFor();
      await placedLater(page);
      assert.ok((await shown.boundingBox()).width > 100);
      await session.openTool('video-trim-widget');
      await page.locator('#tool-widget [data-file]').setInputFiles(film());
      await page.getByText('Loaded film.webm').waitFor();
      await page.locator('#tool-widget video').waitFor();
      await placedLater(page);
    },
  },
  {
    tool: 'video-suite',
    name: 'a WebM clip gets its place in Video Studio when it is read, and the player shows it',
    async run({ open }) {
      const session = await open({ init: watchStarts }), page = await session.openTool('video-suite');
      await page.locator('#tool-widget input[type=file]').first().setInputFiles(film());
      await page.locator('#tool-widget [data-clip]').first().waitFor();
      await page.waitForFunction(() => { const video = document.querySelector('#tool-widget [data-preview]'); return video.videoWidth === 320 && video.checkVisibility(); });
      await placedLater(page);
    },
  },
];
