// Tools in browsers of early 2024. The test browser is newer, so the functions that came later are taken away from it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPicture } from '../pdf-read.mjs';

const takeAway = () => {
  const steps = globalThis.Iterator?.prototype || {};
  for (const name of ['drop', 'every', 'filter', 'find', 'flatMap', 'forEach', 'map', 'reduce', 'some', 'take', 'toArray']) delete steps[name];
  delete globalThis.Iterator;
  delete Math.sumPrecise;
  delete Promise.try;
  delete RegExp.escape;
  delete URL.parse;
  for (const type of [Map, WeakMap]) for (const name of ['getOrInsert', 'getOrInsertComputed']) delete type.prototype[name];
  for (const name of ['toHex', 'toBase64', 'setFromHex', 'setFromBase64']) delete Uint8Array.prototype[name];
  for (const name of ['fromHex', 'fromBase64']) delete Uint8Array[name];
  for (const name of ['transfer', 'transferToFixedLength']) delete ArrayBuffer.prototype[name];
};
const frame = (path) => readPicture(execFileSync('ffmpeg', ['-v', 'error', '-ss', '1', '-i', path, '-frames:v', '1', '-c:v', 'ppm', '-f', 'image2pipe', '-']));
// The same for the page and for the worker that reads PDF files.
async function openOlder(open) {
  const session = await open({ init: takeAway });
  let workers = 0;
  await session.page.route('**/assets/pdf-worker-*.js', async (route) => {
    const response = await route.fetch(), text = await response.text();
    // A file of the same name only holds the address of the worker and runs in the page. There the library has already
    // added what is missing.
    const worker = text.length > 1000;
    workers += worker;
    await route.fulfill({ response, body: worker ? `(${takeAway})();\n${text}` : text });
  });
  return { ...session, workers: () => workers };
}

export const checks = [
  {
    tool: 'pdf-to-images',
    name: 'PDF pages are drawn in a browser of early 2024',
    async run({ open, fixtures }) {
      const { runTool, workers } = await openOlder(open);
      const file = join(await fixtures(), 'document.pdf');
      const { error, files } = await runTool('pdf-to-images', { files: file });
      assert.equal(error, undefined);
      assert.ok(workers() > 0, 'the worker of the page was not changed');
      assert.equal(files.length, 3);
      // The second page of the sample is empty.
      for (const [index, { name, bytes }] of files.entries()) {
        const { width, height, pixels } = readPicture(bytes);
        assert.ok(width > 300 && height > 300, `${name}: ${width}×${height}`);
        assert.equal(pixels.some((value) => value < 100), index !== 1, name);
      }
    },
  },
  {
    tool: 'pdf-images',
    name: 'pictures are taken out of a PDF in a browser of early 2024',
    async run({ open, fixtures }) {
      const { runTool, workers } = await openOlder(open);
      const { error, files } = await runTool('pdf-images', { files: join(await fixtures(), 'document.pdf') });
      assert.equal(error, undefined);
      assert.ok(workers() > 0, 'the worker of the page was not changed');
      assert.equal(files.length, 1);
    },
  },
  ...[['Chinese subtitles', '这是一个很长的字幕'.repeat(5)], ['emoji', '😀🎉👩‍👩‍👧‍👦🇩🇪👍🏽'.repeat(10)]].map(([what, text]) => ({
    tool: 'subtitle-burner',
    name: `${what} are broken into lines without Intl.Segmenter`,
    timeout: 120000,
    async run({ open, fixtures }) {
      const folder = await fixtures(), film = join(folder, 'video.mp4');
      const session = await open({ init: () => addEventListener('DOMContentLoaded', () => { delete Intl.Segmenter; }) });
      const subs = { name: 'long.srt', mimeType: 'text/plain', buffer: Buffer.from(`1\n00:00:00,000 --> 00:00:02,000\n${text}\n`) };
      const { error, files } = await session.runTool('subtitle-burner', { files: film, subs }, { timeout: 90000 });
      assert.equal(error, undefined);
      const own = await mkdtemp(join(tmpdir(), 'localkit-older-'));
      try {
        await writeFile(join(own, 'out.mp4'), files[0].bytes);
        const [before, after] = [film, join(own, 'out.mp4')].map(frame), { width, height } = after;
        const rows = new Set(), columns = new Set();
        after.pixels.forEach((value, i) => {
          if (Math.abs(value - before.pixels[i]) < 90) return;
          rows.add(Math.floor(i / 3 / width));
          columns.add(Math.floor(i / 3) % width);
        });
        assert.ok(Math.min(...columns) > 0 && Math.max(...columns) < width - 1, 'the text is cut off at the side');
        // One line of these emoji is 18 to 22 of 360 rows high, two lines are 40 to 48, one row more or less with the font.
        assert.ok(rows.size > height / 12, `the text has only one line, ${rows.size} of ${height} rows`);
      } finally {
        await rm(own, { recursive: true });
      }
    },
  })),
];
