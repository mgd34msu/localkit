// What the review of the later changes for 1.2.1 has found. The checks run in Chromium, Firefox and WebKit.
import assert from 'node:assert/strict';
import { toolCommand } from '../fixtures.mjs';
import { openStudio } from '../studio.mjs';

const errors = (session) => session.log.filter((line) => line.startsWith('pageerror'));

export const checks = [
  {
    tool: 'vector-suite',
    name: 'the place and the size of an element with a long name can be read on a phone',
    async run({ open }) {
      let session;
      const studio = await openStudio({ open: async (options) => session = await open({ ...options, viewport: { width: 390, height: 780 } }) }, 'vector-suite'), { page } = studio;
      await page.click('#tool-widget [data-vector-tool="rect"]');
      await studio.drag('[data-stage]', [.2, .2], [.6, .6]);
      const name = page.locator('[data-el-name]').first(), readout = page.locator('[data-selection-readout]');
      await name.fill('Background panel behind the summer headline and the logo');
      await name.press('Enter');
      await page.waitForFunction(() => /the logo · \d+,\d+ \d+×\d+$/.test(document.querySelector('[data-selection-readout]').textContent));
      const { box, parts, inside, lines } = await readout.evaluate((node) => {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), range = document.createRange(), all = node.textContent, from = all.lastIndexOf('·') + 1;
        let before = 0, rects = [];
        while (walker.nextNode()) {
          const { length } = walker.currentNode.data;
          if (before + length > from) { range.setStart(walker.currentNode, Math.max(0, from - before)); range.setEnd(walker.currentNode, length); rects.push(...range.getClientRects()); }
          before += length;
        }
        const box = node.getBoundingClientRect(), parts = rects.map(({ left, right }) => [left, right]);
        return { box: [box.left, box.right], parts, inside: rects.length > 0 && rects.every((rect) => rect.left >= box.left - 1 && rect.right <= box.right + 1), lines: box.height / parseFloat(getComputedStyle(node).fontSize) };
      });
      assert.ok(inside, `the numbers stand at ${JSON.stringify(parts)} and the line shows ${box}`);
      assert.ok(lines < 2, 'the line keeps its height, so that the drawing area stays in its place');
      assert.deepEqual(errors(session), []);
    },
  },
  // WebKit never answers when it is asked to decode an empty sound file.
  ...[['video-trim-widget', 'film.mp4', 'film.mp4 is empty.'], ['audio-trim-widget', 'song.mp3', 'song.mp3 is empty.'], ['bpm-key-finder', 'song.mp3', 'song.mp3 is empty.'],
    ['audio-suite', 'song.mp3', 'Could not read song.mp3. The file is empty.']].map(([tool, name, message]) => ({
    tool,
    name: 'an empty file is called empty, and no other tool is offered to convert it',
    async run({ open }) {
      const session = await open({ plainHttp: true }), page = await session.openTool(tool);
      await page.locator('#tool-widget input[type=file]').first().setInputFiles({ name, mimeType: '', buffer: Buffer.alloc(0) });
      await page.getByText(message, { exact: true }).waitFor({ timeout: 15000 });
      if (tool.endsWith('trim-widget')) assert.equal(await page.locator('#tool-widget [data-export]').isDisabled(), true);
      assert.deepEqual(errors(session), []);
    },
  })),
  {
    tool: 'video-trim-widget',
    name: 'a recording that does not state its length is played and exported up to its end, in Video Trimmer and in Video Studio',
    async run({ open }) {
      // Written to a pipe, as a browser writes a recording. WebKit on Linux takes 0.9 s for its length.
      const buffer = toolCommand('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x120:r=10:d=3', '-c:v', 'libvpx', '-f', 'webm', '-live', '1', '-']), live = { name: 'live.webm', mimeType: 'video/webm', buffer };
      const session = await open();
      let page = await session.openTool('video-trim-widget');
      await page.locator('#tool-widget [data-file]').setInputFiles(live);
      await page.getByText(/^Loaded live\.webm \((?:2\.9|3\.0)\d?s\)/).waitFor({ timeout: 15000 });
      const jump = (at) => page.locator('#tool-widget video').first().evaluate(async (video, at) => {
        // WebKit can forget a place that is set before it knows the film.
        for (let i = 0; i < 200 && (video.seeking || !(video.duration > at)); i++) await new Promise((done) => setTimeout(done, 50));
        return new Promise((done) => { video.addEventListener('seeked', () => done(Math.round(video.currentTime * 10) / 10), { once: true }); video.currentTime = at; });
      }, at);
      assert.equal(await jump(2.5), 2.5);
      // The last second, which WebKit did not reach
      await page.locator('#tool-widget [data-start-time]').fill('2');
      await page.locator('#tool-widget [data-export]').click();
      await page.getByText(/^Trim exported \((?:0\.9|1\.0)\d?s\)/).waitFor({ timeout: 60000 });
      page = await session.openTool('video-suite');
      await page.locator('#tool-widget input[type=file]').first().setInputFiles(live);
      await page.locator('[data-clip]').first().waitFor({ timeout: 30000 });
      assert.match(await page.locator('[data-clip]').first().innerText(), /0:0(?:2\.9|3)/);
      assert.equal(await jump(2.5), 2.5);
      assert.deepEqual(errors(session), []);
    },
  },
];
