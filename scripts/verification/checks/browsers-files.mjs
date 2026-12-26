// Chosen files that change on disk before they are used or while they are read. These checks run in Chromium, Firefox and WebKit.
import assert from 'node:assert/strict';
import { appendFileSync, closeSync, copyFileSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, truncateSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const gone = (name, again = 'Choose') => `${name} can no longer be read, because it was changed, moved or deleted. ${again} it again.`;
const old = (path) => utimesSync(path, 1.7e9, 1.7e9); // Chromium compares whole seconds.
// Other content of the same length
const altered = (path) => { const bytes = readFileSync(path); writeFileSync(path, bytes.map((byte) => byte ^ 1)); };
const ways = {
  'other content of the same length': altered,
  'less content': (path) => writeFileSync(path, readFileSync(path).subarray(0, 5)),
  'more content': (path) => appendFileSync(path, 'more\n'),
  'another file in its place': (path) => { writeFileSync(path + '.new', readFileSync(path).map((byte) => byte ^ 1)); renameSync(path + '.new', path); },
  'the file is deleted': (path) => rmSync(path),
};
async function inFolder(work) {
  const folder = mkdtempSync(join(tmpdir(), 'localkit-changed-'));
  try { await work(folder); } finally { rmSync(folder, { recursive: true, force: true }); }
}
// The page has a file field of its own, whose File the checks read as a tool does.
const field = (page) => page.evaluate(() => { document.body.append(Object.assign(document.createElement('input'), { type: 'file', id: 'chosen' })); });
async function choose(page, path, selector = '#chosen') {
  old(path);
  await page.locator(selector).setInputFiles([]);
  await page.locator(selector).setInputFiles(path);
  // One reading shows that the browser and the page have noted what the file is like.
  await page.locator(selector).evaluate(async (node) => { window.file = node.files[0]; await window.file.slice(0, 1).arrayBuffer(); });
}
const outcome = async (page) => {
  await page.locator('#tool-form #run').click();
  await page.waitForFunction(() => !document.querySelector('#tool-form').hasAttribute('aria-busy') && document.querySelector('#result .error, #result .result-tools, #result table, #result pre'));
  return (await page.locator('#result').innerText()).trim();
};

export const checks = [
  ...Object.entries({ 'file-hash': 'alpha.txt', 'csv-to-json': 'table.csv', 'duplicate-files': 'alpha.txt', 'batch-rename': 'alpha.txt', 'image-convert': 'chart.png', 'pdf-merge': 'sample.pdf', 'video-inspector': 'video.mp4' }).map(([tool, sample]) => ({
    tool,
    name: 'A file that has changed on disk since it was chosen is refused, and the message names it',
    async run({ open, fixtures }) {
      const from = await fixtures(), session = await open(), page = await session.openTool(tool);
      await inFolder(async (folder) => {
        for (const [way, change] of tool === 'file-hash' ? Object.entries(ways) : Object.entries(ways).slice(0, 1)) {
          const path = join(folder, sample);
          if (sample === 'table.csv') writeFileSync(path, 'name,number\nfirst,1\nsecond,2\n'); else copyFileSync(join(from, sample), path);
          const input = page.locator('#tool-form input[type=file]').first();
          await choose(page, path, '#tool-form input[type=file] >> nth=0');
          await input.waitFor({ state: 'attached' });
          change(path);
          assert.equal(await outcome(page), gone(sample), way);
        }
      });
    },
  })),
  {
    tool: 'file-hash',
    name: 'A file that did not change is read as before, also by parts, and gives the checksum that Node.js has',
    async run({ open }) {
      const session = await open({ plainHttp: true }), page = await session.openTool('file-hash');
      const { createHash } = await import('node:crypto');
      await inFolder(async (folder) => {
        await field(page);
        for (const size of [0, 1, 65535, 65537, 300001, 17 * 2 ** 20 + 3]) {
          const path = join(folder, 'whole.bin'), bytes = Buffer.alloc(size);
          for (let i = 0; i < size; i++) bytes[i] = (i * 2654435761) >>> 24;
          writeFileSync(path, bytes);
          await choose(page, path, '#tool-form input[type=file]');
          assert.ok((await outcome(page)).includes(createHash('sha256').update(bytes).digest('hex')), `${size} bytes`);
          await choose(page, path);
          // The same bytes from every way to read, compared with a copy in memory
          const wrong = await page.evaluate(async () => {
            const { file } = window, all = new Uint8Array(await file.arrayBuffer()), { size } = file, wrong = [];
            const same = (name, got, wanted) => { const list = new Uint8Array(got); if (list.length !== wanted.length || list.some((byte, i) => byte !== wanted[i])) wrong.push(name); };
            for (const [from, to] of [[0, 10], [5, size], [-7, undefined], [65530, 65550], [1, 200000], [size - 100, -3], [9, 4], [undefined, undefined]]) {
              same(`slice ${from} ${to}`, await file.slice(from, to).arrayBuffer(), all.slice(from, to));
              same(`slice of a slice ${from} ${to}`, await file.slice(3).slice(from, to).arrayBuffer(), all.slice(3).slice(from, to));
            }
            same('stream', await new Response(file.stream()).arrayBuffer(), all);
            const joined = new Blob(['ab', file, 'c', file.slice(2, 9)]), wanted = new Uint8Array([97, 98, ...size < 1e6 ? all : [], 99, ...all.slice(2, 9)]);
            if (size < 1e6) same('joined', await joined.arrayBuffer(), wanted);
            same('part of joined', await joined.slice(1, 40).arrayBuffer(), new Uint8Array([98, ...all.slice(0, 38), ...size < 38 ? [99, ...all.slice(2, 9)] : []]));
            const copy = new File([file], 'copy.txt', { type: 'text/plain', lastModified: 5 });
            same('copy', await copy.arrayBuffer(), all);
            if (!(copy instanceof File && copy instanceof Blob && copy.name === 'copy.txt' && copy.type === 'text/plain' && copy.lastModified === 5)) wrong.push('the copy itself');
            if (new Blob().size || new Blob(['x'], { type: 'a/b' }).type !== 'a/b' || await new Blob(new Set(['x', 'y'])).text() !== 'xy') wrong.push('new Blob');
            return wrong;
          });
          assert.deepEqual(wrong, [], `${size} bytes`);
        }
      });
      assert.deepEqual(session.log.filter((line) => !/Password fields present on an insecure/.test(line)), []);
    },
  },
  {
    tool: 'file-hash',
    name: 'A large file that is written while it is read ends with an error and never with half of the old and half of the new content',
    async run({ open }) {
      const session = await open(), page = await session.openTool('file-hash');
      await inFolder(async (folder) => {
        const path = join(folder, 'large.bin'), part = 4 * 2 ** 20, parts = 12;
        await field(page);
        for (const how of ['stream', 'slices', 'arrayBuffer', 'copy', 'joined']) {
          writeFileSync(path, Buffer.alloc(part * parts, 65));
          await choose(page, path);
          await page.evaluate((how) => {
            const { file } = window, changed = new Promise((resolve) => { window.goOn = resolve; });
            window.begun = false;
            window.reading = (async () => {
              const seen = new Set(), look = (bytes) => { for (let i = 0; i < bytes.length; i += 1024) seen.add(bytes[i]); };
              if (how === 'stream') {
                const reader = file.stream().getReader();
                for (let step = await reader.read(); !step.done; step = await reader.read()) { look(step.value); window.begun = true; await changed; }
              } else if (how === 'slices') {
                for (let at = 0; at < file.size; at += 2 ** 22) { look(new Uint8Array(await file.slice(at, at + 2 ** 22).arrayBuffer())); window.begun = true; await changed; }
              } else {
                const source = how === 'copy' ? new File([file], 'copy') : how === 'joined' ? new Blob(['x', file]) : file;
                window.begun = true;
                look(new Uint8Array(await source.arrayBuffer()));
              }
              return [...seen].join(' and ');
            })().catch((error) => error.name);
          }, how);
          await page.waitForFunction(() => window.begun);
          const target = openSync(path, 'r+');
          for (let i = 0; i < parts; i++) writeSync(target, Buffer.alloc(part, 66), 0, part, i * part);
          closeSync(target);
          await page.evaluate(() => window.goOn());
          const answer = await page.evaluate(() => window.reading);
          // The one reading of the last three ways can be over before the file changes. The letter x has the number 120.
          assert.ok(answer === 'NotReadableError' || !['stream', 'slices'].includes(how) && answer === (how === 'joined' ? '120 and 65' : '65'), `${how}: ${answer}`);
        }
      });
    },
  },
  {
    tool: 'video-trim-widget',
    name: 'The check of a file of 3 GB reads only small parts of it',
    async run({ open }) {
      const session = await open({ init: () => {
        const { slice, arrayBuffer } = Blob.prototype;
        window.bytesRead = 0;
        Blob.prototype.arrayBuffer = function () { window.bytesRead += this.size; return arrayBuffer.call(this); };
        Blob.prototype.slice = function (...values) { return slice.apply(this, values); };
      } });
      const page = await session.openTool('word-counter');
      await inFolder(async (folder) => {
        const path = join(folder, 'film.bin');
        writeFileSync(path, 'start');
        truncateSync(path, 3e9); // It takes no room on the disk.
        await field(page);
        await choose(page, path);
        const { size, read } = await page.evaluate(async () => { for (let i = 0; i < 20; i++) await window.file.slice(i * 1e8, i * 1e8 + 100).arrayBuffer(); return { size: window.file.size, read: window.bytesRead }; });
        assert.equal(size, 3e9);
        assert.ok(read < 4 * 2 ** 20, `${read} bytes`);
        const target = openSync(path, 'r+');
        writeSync(target, 'START', 0);
        closeSync(target);
        assert.equal(await page.evaluate(() => window.file.slice(2e9, 2e9 + 9).arrayBuffer().then(() => 'read', (error) => error.name)), 'NotReadableError');
      });
    },
  },
  {
    tool: 'metadata-scrubber',
    name: 'A result that holds a chosen file is not saved with other content',
    async run({ open }) {
      const session = await open(), page = await session.openTool('metadata-scrubber');
      await inFolder(async (folder) => {
        const path = join(folder, 'mine.txt');
        writeFileSync(path, 'my own words');
        await choose(page, path, '#tool-form input[type=file]');
        await outcome(page);
        const link = page.locator('#result a[download]').first(), saving = page.waitForEvent('download');
        await link.click();
        const saved = await saving;
        assert.equal(readFileSync(await saved.path(), 'utf8'), 'my own words');
        altered(path);
        let other = false;
        page.on('download', () => { other = true; });
        await link.click();
        await page.getByText('A chosen file was changed, moved or deleted after this result was made').first().waitFor();
        assert.equal(other, false);
      });
    },
  },
];
