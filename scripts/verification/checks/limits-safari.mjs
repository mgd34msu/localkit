// What Safari on a Mac does in another way than other browsers. Here Chromium is made to do the same, so that every run checks it.
// The faults were found in Safari itself for version 1.2.1.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolCommand } from '../fixtures.mjs';

const folder = mkdtempSync(join(tmpdir(), 'localkit-safari-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));

// Tab goes only to text fields and lists, unless Option is held or the user has changed that in the settings of Safari.
const asSafari = () => {
  for (const [name, value] of Object.entries({ platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15' })) {
    Object.defineProperty(Navigator.prototype, name, { get: () => value });
  }
  addEventListener('keydown', tabToFields);
};
const tabToFields = (event) => {
  if (event.key !== 'Tab' || event.defaultPrevented) return;
  event.preventDefault();
  const fields = [...document.querySelectorAll('select, textarea, [contenteditable], input:not([type=button], [type=submit], [type=reset], [type=checkbox], [type=radio], [type=range], [type=color], [type=file], [type=image], [type=hidden])')]
    .filter((node) => node.tabIndex >= 0 && !node.disabled && node.checkVisibility({ visibilityProperty: true }) && !node.closest('[inert]'));
  const wanted = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  const next = fields[event.shiftKey ? 'findLast' : 'find']((node) => document.activeElement.compareDocumentPosition(node) & wanted);
  (next || fields.at(event.shiftKey ? -1 : 0))?.focus();
};
const DIALOGS = {
  'image-editor': ['create', 'export', 'canvas-size'], 'pdf-suite': ['create', 'doc-settings'], 'data-suite': ['create', 'doc-panel'], 'document-suite': ['create', 'doc-settings'],
  'video-suite': ['create', 'exp-settings'], 'audio-suite': ['create', 'mix-settings'], 'vector-suite': ['create', 'exp-settings'], 'text-suite': ['create', 'doc-panel'],
  'social-suite': ['create'], 'vault-suite': ['create'],
};
// Presses Tab until the first control has the focus again, and returns the places of the controls among all that the dialog holds.
async function round(page, dialog, key) {
  const place = () => dialog.evaluate((node) => node === document.activeElement ? -1 : [...node.querySelectorAll('*')].indexOf(document.activeElement));
  const seen = [];
  for (let i = 0; i < 90; i++) {
    await page.keyboard.press(key);
    const at = await place();
    assert.notEqual(at, -1, `${key} ${i + 1} left the dialog`);
    if (at === seen[0] && seen.length > 1) return seen;
    if (at !== seen.at(-1)) seen.push(at); // A date has several steps.
  }
  throw new Error(`${key} does not come around`);
}

export const checks = [
  ...Object.entries(DIALOGS).map(([tool, actions]) => ({
    tool,
    name: `Tab reaches every control in the dialogs of ${tool} and stays there, also where the browser goes with it only to fields`,
    async run({ open }) {
      const ways = [];
      for (const init of [undefined, `const tabToFields = ${tabToFields}; (${asSafari})()`]) {
        const session = await open({ init });
        const way = [];
        for (const action of actions) {
          const page = await session.openTool(tool);
          await page.locator(`#tool-widget [data-menu-action="${action}"]`).first().evaluate((node) => node.closest('.menu').querySelector('[data-menu]').click());
          await page.locator(`#tool-widget [data-menu-action="${action}"]`).first().click();
          const dialog = page.locator('#tool-widget [role=dialog]:visible');
          await dialog.waitFor();
          way.push([action, await round(page, dialog, 'Tab'), await round(page, dialog, 'Shift+Tab')]);
        }
        ways.push(way);
      }
      assert.deepEqual(ways[1], ways[0]);
      for (const [action, there, back] of ways[0]) assert.deepEqual(new Set(back), new Set(there), `${action}: the same controls in both directions`);
    },
  })),
  {
    tool: 'countdown-timer',
    name: 'the last second of a countdown ends with the message, and 00:00:00 is not shown before',
    async run({ open }) {
      const session = await open();
      await session.page.clock.install({ time: new Date('2026-03-01T10:00:00Z') });
      const page = await session.openTool('countdown-timer');
      await page.clock.pauseAt(new Date('2026-03-01T10:30:00Z'));
      // Safari's clock has steps of 1 ms. This length makes a tick see less than one millisecond.
      await page.locator('#tool-widget input').first().fill('0.05001666');
      await page.locator('#tool-widget [data-start]').click();
      const both = () => page.evaluate(() => ['.clock-face', '[role=status]'].map((name) => document.querySelector('#tool-widget ' + name).textContent));
      const seen = new Set([(await both()).join(' ')]);
      for (let i = 0; i < 32; i++) {
        await page.clock.runFor(100);
        seen.add((await both()).join(' '));
      }
      assert.deepEqual([...seen], ['00:00:03 ', '00:00:02 ', '00:00:01 ', '00:00:00 Time’s up.']);
    },
  },
  ...[0, NaN].map((none) => ({
    tool: 'video-trim-widget',
    name: `a recording whose length the browser gives as ${none} is measured, in Video Trim and in Video Studio`,
    async run({ open }) {
      const live = join(folder, 'live.webm');
      // Written to a pipe, so the length is not stored, as in a recording from the browser.
      writeFileSync(live, toolCommand('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x120:r=10:d=3', '-c:v', 'libvpx', '-f', 'webm', '-live', '1', '-']));
      const session = await open({ init: `(${(value) => {
        const { get } = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'duration');
        Object.defineProperty(HTMLMediaElement.prototype, 'duration', { configurable: true, get() { const own = get.call(this); return own === Infinity || Number.isNaN(own) ? value : own; } });
      }})(${none})` });
      let page = await session.openTool('video-trim-widget');
      await page.locator('#tool-widget input[type=file]').first().setInputFiles(live);
      const line = page.locator('#tool-widget [role=status]').first();
      await page.waitForFunction(() => /^Loaded|cannot|could not/.test(document.querySelector('#tool-widget [role=status]').textContent), null, { timeout: 60000 });
      assert.match(await line.textContent(), /^Loaded live\.webm \((?:2\.9|3(?:\.0)?)s\)/);
      page = await session.openTool('video-suite');
      await page.locator('#tool-widget input[type=file]').first().setInputFiles(live);
      await page.locator('[data-clip]').first().waitFor({ timeout: 60000 });
      assert.match(await page.locator('[data-clip]').first().innerText(), /0:0(?:2\.9|3)/);
    },
  })),
  {
    tool: 'video-trim-widget',
    name: 'a film that the browser cannot play is named, together with the tool that converts it',
    async run({ open }) {
      const film = join(folder, 'old film.mkv');
      toolCommand('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x120:r=25:d=2', '-c:v', 'mpeg2video', film]);
      const session = await open(), page = await session.openTool('video-trim-widget');
      await page.locator('#tool-widget input[type=file]').first().setInputFiles(film);
      await page.getByText('This browser cannot play old film.mkv. Video Converter can turn many other formats into MP4.').waitFor();
      assert.equal(await page.locator('#tool-widget [data-export]').isDisabled(), true);
      const result = await session.runTool('video-converter', { files: film, format: 'MP4' });
      const converted = join(folder, 'converted.mp4');
      writeFileSync(converted, result.files[0].bytes);
      await session.openTool('video-trim-widget');
      await page.locator('#tool-widget input[type=file]').first().setInputFiles(converted);
      await page.getByText(/^Loaded converted\.mp4 \(2\.0s\)/).waitFor();
    },
  },
  {
    tool: 'image-editor',
    name: 'a TIFF file without any picture data is named as damaged where the browser would open an empty picture',
    async run({ open }) {
      const path = join(folder, 'strips.tif'), empty = join(folder, 'empty.tif');
      toolCommand('magick', ['-size', '70x50', 'gradient:red-blue', '-define', 'tiff:endian=lsb', '-define', 'tiff:rows-per-strip=13', '-compress', 'lzw', path]);
      const bytes = readFileSync(path), list = bytes.readUInt32LE(4);
      for (let at = list + 2; at < list + 2 + bytes.readUInt16LE(list) * 12; at += 12) if ([273, 279].includes(bytes.readUInt16LE(at))) {
        const width = bytes.readUInt16LE(at + 2) === 3 ? 2 : 4, count = bytes.readUInt32LE(at + 4), from = bytes.readUInt32LE(at + 8);
        bytes.fill(0, from, from + count * width);
      }
      writeFileSync(empty, bytes);
      const session = await open({ init: () => {
        const real = window.createImageBitmap;
        window.createImageBitmap = async (source, ...more) => {
          const begin = source instanceof Blob && new Uint8Array(await source.slice(0, 4).arrayBuffer());
          return begin && begin[0] === 0x49 && begin[1] === 0x49 ? real(new ImageData(70, 50)) : real(source, ...more);
        };
      } });
      const page = await session.openTool('image-editor');
      await page.locator('input[type=file]').first().setInputFiles(empty);
      await page.getByText('This TIFF file could not be read. It may be damaged.').first().waitFor();
      const converted = await session.runTool('image-resize', { files: empty });
      assert.match(converted.error || '', /This TIFF file could not be read\. It may be damaged\./);
    },
  },
];
