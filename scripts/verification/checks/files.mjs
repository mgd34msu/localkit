import assert from 'node:assert/strict';
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Uint8ArrayReader, ZipReader } from '@zip.js/zip.js';

const DAY = 86400000, first = Date.UTC(2021, 4, 6, 7, 8, 9), days = (count) => Array.from({ length: count }, (_, i) => first + i * DAY);
async function datesIn(download) {
  const parts = [];
  for await (const part of await download.createReadStream()) parts.push(part);
  const entries = await new ZipReader(new Uint8ArrayReader(new Uint8Array(Buffer.concat(parts))), { useWebWorkers: false }).getEntries();
  return entries.map((entry) => entry.lastModDate.getTime());
}
const saved = (page, selector) => Promise.all([page.waitForEvent('download'), page.locator(selector).first().click()]).then(([download]) => download);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==', 'base64');
const upload = (name, mimeType, content) => ({ name, mimeType, buffer: Buffer.from(content) });

export const checks = [
  {
    tool: '7z-browser',
    name: 'files keep their dates when they are put into a ZIP and when all files of an archive are saved together',
    async run({ open }) {
      const folder = await mkdtemp(join(tmpdir(), 'localkit-dates-')), wanted = days(3), paths = [];
      try {
        for (const [i, time] of wanted.entries()) { paths.push(join(folder, `${i}.txt`)); await writeFile(paths[i], String(i)); await utimes(paths[i], time / 1000, time / 1000); }
        const session = await open({ plainHttp: true }), { page } = session;
        await session.runTool('zip-create', { files: paths });
        const zip = await saved(page, '#result a[download]');
        assert.deepEqual(await datesIn(zip), wanted);
        const copy = join(folder, 'copy.zip');
        await zip.saveAs(copy);
        await session.runTool('7z-browser', { files: copy });
        assert.deepEqual(await datesIn(await saved(page, '[data-action="download-all"]')), wanted);
      } finally { await rm(folder, { recursive: true }); }
    },
  },
  {
    tool: 'perceptual-duplicate-finder',
    name: 'pictures are not called unreadable when the part that reads drawings could not be loaded',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      await session.page.route(/\/(?:assets|src\/shared)\/svg(?:-[\w-]+)?\.js/, (route) => route.abort());
      const { error, note } = await session.runTool('perceptual-duplicate-finder', { files: [upload('good.png', 'image/png', PNG), upload('drawing.svg', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><path d="M0 0h4v8z"/></svg>')] });
      assert.match(String(error), /^\s*This part of LocalKit could not be loaded\. Check that the LocalKit server is running/);
      assert.equal(note, undefined);
    },
  },
];
