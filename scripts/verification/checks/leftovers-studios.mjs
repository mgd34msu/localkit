// Studios and widgets: menu bars on a phone, colours of pictures in PDFs, playback of the GIF Editor, messages for
// pictures that cannot be saved, and small things on the page.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportedFile } from '../browser.mjs';
import { DISPLAY_P3, SRGB, colourProfile, withProfile } from '../colour-profiles.mjs';
import { gifFile } from '../gif-samples.mjs';
import { render } from '../pdf-read.mjs';

const magick = (...args) => execFileSync('magick', args, { maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'] });
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const upload = (name, buffer, mimeType) => ({ name, mimeType, buffer: Buffer.from(buffer) });
const press = (page, selector) => page.locator(`#tool-widget ${selector}`).first().evaluate((node) => node.click());
const statusOf = (page) => page.locator('#tool-widget [role=status]').first().textContent();
const says = (page, pattern, timeout = 60000) =>
  page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#tool-widget [role=status]')?.textContent || ''), pattern.source, { timeout })
    .catch(async () => assert.fail(`The status line says "${await statusOf(page)}" instead of ${pattern}`));
const errors = (session) => session.log.filter((line) => line.startsWith('pageerror'));

const gif = (count, loop = 0) => upload('test.gif', gifFile({ width: 40, height: 30, loop, frames: Array.from({ length: count }, (_, i) => ({ delay: 5, fill: () => i % 3 })) }), 'image/gif');
const openGif = async (page, file) => { await page.locator('[data-gif-file]').setInputFiles(file); await says(page, /^\d+ frame/); };

// Four areas. As numbers of Display P3 they look like the four sRGB colours after them.
const NUMBERS = [[212, 61, 52], [89, 177, 77], [222, 172, 145], [236, 155, 63]], SEEN = [[231, 40, 40], [42, 180, 60], [231, 169, 140], [250, 150, 29]];
const four = (...options) => {
  const [a, b, c, d] = NUMBERS.map((rgb) => ['-size', '200x150', `xc:rgb(${rgb})`]);
  return magick('(', ...a, ...b, '+append', ')', '(', ...c, ...d, '+append', ')', '-append', '-strip', ...options);
};
// The colours of the four areas of a picture on the first page, found by the box around everything that is not white.
function areasOf(pdf) {
  const { width, height, pixels } = render(pdf, 1, 72);
  let [left, top, right, bottom] = [width, height, 0, 0];
  const at = (x, y) => [...pixels.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const colour = at(x, y); // Text is grey, the picture is not.
    if (Math.max(...colour) - Math.min(...colour) > 25) { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y); }
  }
  return [[.25, .25], [.75, .25], [.25, .75], [.75, .75]].map(([x, y]) => at(Math.round(left + (right - left) * x), Math.round(top + (bottom - top) * y)));
}
const near = (seen, wanted, distance, message) => assert.ok(seen.every((value, i) => Math.abs(value - wanted[i]) <= distance), `${message}: ${seen} instead of ${wanted}`);

const STUDIOS = ['image-editor', 'gif-editor', 'audio-suite', 'data-suite', 'document-suite', 'pdf-suite', 'social-suite', 'text-suite', 'vault-suite', 'vector-suite', 'video-suite'];

export const checks = [
  {
    tool: 'gif-editor',
    name: 'Menu bars of all Studios scroll below the page header, also with an open menu',
    timeout: 120000,
    async run({ open }) {
      const session = await open({ viewport: { width: 390, height: 844 } }), wrong = [];
      for (const id of STUDIOS) {
        const page = await session.openTool(id);
        await page.locator('.editor-menubar .menu > button').first().waitFor();
        await page.waitForTimeout(150);
        const seen = await page.evaluate(async () => {
          const bar = document.querySelector('.editor-menubar'), button = bar.querySelector('.menu > button'), header = document.querySelector('.topbar');
          const settle = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          document.querySelector('.workspace').style.paddingBottom = '1500px';
          const topmost = (node) => { const box = node.getBoundingClientRect(); return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2); };
          const under = (node) => (header.contains(topmost(node)) ? 'header' : node.contains(topmost(node)) ? 'itself' : topmost(node)?.outerHTML.slice(0, 60));
          const top = async (node, y) => { scrollBy(0, node.getBoundingClientRect().top - y); await settle(); };
          await top(button, 200);
          button.click();
          await settle();
          const items = [...bar.querySelector('.menu-list').querySelectorAll('button')], open = items.filter((item) => item.getBoundingClientRect().bottom < innerHeight).map(under).find((name) => name !== 'itself') || 'itself';
          await top(items[0], 15);
          const scrolledItem = under(items[0]);
          await top(button, 15);
          return { open, scrolledItem, button: under(button) };
        });
        if (seen.open !== 'itself' || seen.scrolledItem !== 'header' || seen.button !== 'header') wrong.push(`${id}: ${JSON.stringify(seen)}`);
      }
      assert.deepEqual(wrong, []);
    },
  },
  {
    tool: 'gif-editor',
    name: 'Everything in the GIF Editor ends at the same place on a phone',
    async run({ open }) {
      const session = await open({ viewport: { width: 390, height: 844 } }), page = await session.openTool('gif-editor');
      await openGif(page, gif(3));
      const right = await page.evaluate(() => ['.editor-menubar', '.gif-card', '.gif-stage', '.filmstrip'].map((name) => Math.round(document.querySelector(name).getBoundingClientRect().right)));
      assert.equal(new Set(right).size, 1, `right edges: ${right}`);
    },
  },
  {
    tool: 'gif-editor',
    name: 'Frames can be deleted while the animation plays',
    async run({ open }) {
      const session = await open(), page = await session.openTool('gif-editor');
      await openGif(page, gif(10));
      while (await page.locator('.frame-card').count()) {
        await press(page, '.frame-card [data-delete]');
        await wait(60);
      }
      await wait(300);
      assert.deepEqual(errors(session), []);
      assert.equal(await page.locator('[data-playpause]').textContent(), 'Play');
      assert.match(await statusOf(page), /^No frames yet/);
    },
  },
  {
    tool: 'gif-editor',
    name: 'The preview repeats as often as Repetitions says',
    async run({ open }) {
      const session = await open({
        init: () => {
          window.shown = 0;
          const { clearRect } = CanvasRenderingContext2D.prototype;
          CanvasRenderingContext2D.prototype.clearRect = function (...area) { if (this.canvas.matches('[data-preview]')) window.shown++; return clearRect.apply(this, area); };
        },
      });
      const page = await session.openTool('gif-editor');
      const playedFrames = async () => {
        await page.evaluate(() => { window.shown = 0; });
        await press(page, '[data-playpause]');
        await page.waitForFunction(() => document.querySelector('[data-playpause]').textContent === 'Play').catch(() => assert.fail('The preview does not stop'));
        return page.evaluate(() => window.shown);
      };
      const set = (count, loop = true) => page.evaluate(([number, on]) => { document.querySelector('[data-loop-count]').value = number; document.querySelector('[data-loop]').checked = on; }, [count, loop]);
      await openGif(page, gif(3, 1)); // plays by itself, twice
      await page.waitForFunction(() => document.querySelector('[data-playpause]').textContent === 'Play').catch(() => assert.fail('The opened GIF does not stop'));
      assert.equal(await playedFrames(), 6, 'one repetition');
      await set(2);
      assert.equal(await playedFrames(), 9, 'two repetitions');
      await set(2, false);
      assert.equal(await playedFrames(), 3, 'without a loop');
      await set(0);
      await press(page, '[data-playpause]');
      await page.waitForFunction(() => window.shown > 20);
      assert.equal(await page.locator('[data-playpause]').textContent(), 'Pause');
    },
  },
  {
    tool: 'gif-editor',
    name: 'Notes of an empty GIF Editor have one full stop, and a failed export says why',
    async run({ open }) {
      const session = await open(), page = await session.openTool('gif-editor');
      await page.locator('[data-add-frames]').setInputFiles(upload('broken.png', magick('-size', '30x30', 'xc:red', 'png:-').subarray(0, 60), 'image/png'));
      await says(page, /broken\.png\. /);
      assert.match(await statusOf(page), /^No frames yet\. Could not add broken\.png\. [^.]+\./);
      await page.locator('[data-all-delay]').fill('5');
      await press(page, '[data-apply-delay]');
      assert.match(await statusOf(page), /^No frames yet\. Browsers slow/);
      await openGif(page, gif(2));
      await page.evaluate(() => { CanvasRenderingContext2D.prototype.getImageData = () => { throw new Error('Out of memory for this picture.'); }; });
      await press(page, '[data-export]');
      await says(page, /failed/);
      assert.equal(await statusOf(page), 'GIF export failed. Out of memory for this picture.');
    },
  },
  ...[
    ['invoice-generator', 'logo', (session, file) => session.runTool('invoice-generator', { logoImage: file, accent: '#222222' })],
    ['text-to-pdf', 'watermark', (session, file) => session.runTool('text-to-pdf', { input: 'Text', watermarkImage: file, watermarkOpacity: '100', accent: '#222222' })],
    ['html-to-pdf', 'picture in the text', (session, file, link) => session.runTool('html-to-pdf', { input: `<p>Text</p><img src="${link}">`, accent: '#222222' })],
  ].map(([tool, place, run]) => ({
    tool,
    name: `A ${place} with a colour profile or in CMYK has its colours in the PDF, any other keeps its file`,
    timeout: 90000,
    async run({ open }) {
      const jpeg = four('-sampling-factor', '4:4:4', '-quality', '95', 'jpg:-'), png = four('png:-'), p3 = colourProfile(DISPLAY_P3);
      const cmyk = four('-colorspace', 'CMYK', '-sampling-factor', '4:4:4', '-quality', '95', 'jpg:-');
      const samples = { 'p3.jpg': [withProfile(jpeg, p3), SEEN], 'p3.png': [withProfile(png, p3), SEEN], 'cmyk.jpg': [cmyk], 'srgb.jpg': [withProfile(jpeg, colourProfile(SRGB)), NUMBERS] };
      const folder = await mkdtemp(join(tmpdir(), 'localkit-colours-'));
      try {
        const session = await open(), page = await session.openTool(tool);
        for (const [name, [data, known]] of Object.entries(samples)) {
          const link = `data:image/${name.endsWith('png') ? 'png' : 'jpeg'};base64,${data.toString('base64')}`, file = join(folder, name);
          await writeFile(file, data);
          // What the browser itself shows
          const shown = await page.evaluate(async (source) => {
            const image = new Image();
            image.src = source;
            await image.decode();
            const context = Object.assign(document.createElement('canvas'), { width: 400, height: 300 }).getContext('2d');
            context.drawImage(image, 0, 0);
            return [[100, 75], [300, 75], [100, 225], [300, 225]].map(([x, y]) => [...context.getImageData(x, y, 1, 1).data.slice(0, 3)]);
          }, link);
          known?.forEach((colour, i) => near(shown[i], colour, 5, `${name} in the browser`));
          const { bytes } = (await run(session, file, link)).files[0];
          areasOf(bytes).forEach((colour, i) => near(colour, shown[i], 6, `${name}, area ${i + 1}`));
          if (name !== 'srgb.jpg') continue;
          // A logo of 400 x 300 pixels has more than 300 dots per inch in its place, so it is reduced. This one has 300.
          const small = place === 'logo' && four('-resize', '300x225', '-sampling-factor', '4:4:4', '-quality', '95', 'jpg:-');
          if (small) await writeFile(file, small);
          assert.ok((small ? (await run(session, file, link)).files[0].bytes : bytes).includes((small || data).subarray(-400)), 'the JPEG was written anew');
        }
      } finally { await rm(folder, { recursive: true, force: true }); }
    },
  })),
  {
    tool: 'font-specimen',
    name: 'A font sample that is too long for a picture says so',
    async run({ open }) {
      const session = await open(), page = await session.openTool('font-specimen');
      await page.evaluate(() => {
        document.querySelector('#tool-widget [data-size]').value = 120;
        const text = document.querySelector('#tool-widget [data-text]');
        text.value = 'Wide words of text '.repeat(4000); // Safari on a Mac makes pictures of up to 268 megapixels.
        text.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await press(page, '[data-download]');
      await says(page, /too long for one picture\. Shorten it or choose a smaller size/);
      assert.deepEqual(errors(session), []);
      await page.locator('#tool-widget [data-text]').fill('Short text');
      const { name, bytes } = await exportedFile(page, () => press(page, '[data-download]'));
      assert.equal(name, 'font-specimen.png');
      assert.equal(bytes.readUInt32BE(16), 1200);
    },
  },
  {
    tool: 'data-suite',
    name: 'Studios tell when the browser could not save a picture',
    async run({ open }) {
      const session = await open({ init: () => { HTMLCanvasElement.prototype.toBlob = (done) => setTimeout(done, 0, null); } });
      const page = await session.openTool('data-suite');
      await press(page, '[data-menu-action="chart-png"]');
      assert.equal(await statusOf(page), 'Draw a chart first.');
      await page.locator('[data-open]').setInputFiles(upload('fruit.csv', 'name,count\napple,3\npear,5\n', 'text/csv'));
      await says(page, /fruit/);
      await page.evaluate(() => { document.querySelector('[data-chart-val]').value = 1; });
      await press(page, '[data-chart-draw]');
      await says(page, /^Chart drawn/);
      await press(page, '[data-menu-action="chart-png"]');
      await says(page, /could not make an image of the chart/);
      const folder = await mkdtemp(join(tmpdir(), 'localkit-docs-'));
      try {
        const file = join(folder, 'logo.webp');
        magick('-size', '60x40', 'xc:red', file);
        await session.openTool('document-suite');
        await page.locator('[data-logo-image]').setInputFiles(file);
        await says(page, /^logo\.webp cannot be the logo\. The browser could not save a PNG picture of 60 × 40 pixels/);
      } finally { await rm(folder, { recursive: true, force: true }); }
    },
  },
  {
    tool: 'image-editor',
    name: 'The text for screen readers in Navigate has the new name of a layer at once',
    async run({ open }) {
      const session = await open(), page = await session.openTool('image-editor');
      await page.locator('[data-open]').first().setInputFiles(upload('blocks.png', magick('-size', '400x300', 'xc:teal', 'png:-'), 'image/png'));
      const name = page.locator('[data-layer-name]').first(), readout = page.locator('[data-nav-readout]');
      await name.waitFor();
      await page.waitForFunction(() => /blocks/.test(document.querySelector('[data-nav-readout]')?.textContent));
      await name.fill('New name');
      await name.press('Enter');
      assert.match(await readout.textContent(), /^400×300 · New name · X 0 Y 0 W 400 H 300/);
    },
  },
  {
    tool: 'social-suite',
    name: 'One letter is one character in the caption count',
    async run({ open }) {
      const session = await open(), page = await session.openTool('social-suite'), counts = page.locator('[data-caption-counts]');
      await page.locator('[data-hashtags]').fill('');
      await page.locator('[data-caption]').fill('x');
      assert.match(await counts.textContent(), /^Caption: 1 character · 0 hashtags · 1 character together\. /);
      await page.locator('[data-caption]').fill('xy');
      assert.match(await counts.textContent(), /^Caption: 2 characters · 0 hashtags · 2 characters together\. /);
    },
  },
  {
    tool: 'text-suite',
    name: 'Commands in a long text leave the focus where it is and stay one step',
    async run({ open }) {
      const session = await open(), page = await session.openTool('text-suite'), editor = page.locator('[data-editor]');
      const text = 'word and more words\n'.repeat(3500);
      await editor.evaluate((node, value) => { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); }, text);
      // Commands from the menu run while the focus is on the button of the transform.
      const focus = () => page.evaluate(() => { const node = document.activeElement; return node.dataset.transform || Object.keys(node.dataset)[0] || node.tagName; });
      const run = async (selector) => { await press(page, selector); return focus(); };
      await editor.evaluate((node) => { node.focus(); node.setSelectionRange(20, 24); });
      const name = await page.locator('[data-transforms] [data-transform]').evaluateAll((nodes) => nodes.map((node) => node.dataset.transform).find((value) => /^upper/i.test(value)));
      const button = `[data-transforms] [data-transform="${name}"]`;
      await page.locator(button).first().evaluate((node) => node.focus({ preventScroll: true }));
      assert.equal(await run(button), name);
      assert.equal((await editor.inputValue()).slice(15, 30), 'ords\nWORD and m');
      assert.equal(await run('[data-menu-action="undo"]'), name);
      assert.ok(await editor.inputValue() === text, 'Undo brings back the text in one step');
      assert.equal(await run('[data-menu-action="redo"]'), name);
      assert.equal((await editor.inputValue()).slice(20, 24), 'WORD');
      assert.deepEqual(await editor.evaluate((node) => [node.selectionStart, node.selectionEnd]), [20, 24]);
      // Typing still goes on in the text box.
      await editor.focus();
      await page.keyboard.type('new');
      assert.equal((await editor.inputValue()).slice(20, 24), 'new ');
    },
  },
  {
    tool: 'barcode-scanner',
    name: 'The scanner says that it looks for codes in a photo',
    timeout: 90000,
    async run({ open }) {
      const session = await open({
        init: () => {
          window.lines = [];
          new MutationObserver(() => {
            const line = document.querySelector('#tool-widget [role=status]')?.textContent;
            if (line && line !== window.lines.at(-1)) window.lines.push(line);
          }).observe(document, { subtree: true, childList: true, characterData: true });
        },
      });
      const page = await session.openTool('barcode-scanner');
      await page.locator('[data-file]').setInputFiles(upload('nocode.jpg', magick('-size', '500x400', 'gradient:red-blue', 'jpg:-'), 'image/jpeg'));
      await says(page, /^No code found in that image\.$/, 60000);
      assert.deepEqual((await page.evaluate(() => window.lines)).slice(-3), ['Opening nocode.jpg…', 'Looking for codes in nocode.jpg. This can take some seconds…', 'No code found in that image.']);
    },
  },
  {
    tool: 'epub-builder',
    name: 'The cover of a book keeps its file with its colour profile',
    async run({ open }) {
      const cover = withProfile(four('jpg:-'), colourProfile(DISPLAY_P3)), folder = await mkdtemp(join(tmpdir(), 'localkit-cover-'));
      try {
        await writeFile(join(folder, 'cover.jpg'), cover);
        const session = await open(), { files } = await session.runTool('epub-builder', { cover: join(folder, 'cover.jpg') });
        await writeFile(join(folder, 'book.epub'), files[0].bytes);
        assert.ok(execFileSync('bsdtar', ['-xOf', join(folder, 'book.epub'), 'OEBPS/cover.jpg']).equals(cover));
      } finally { await rm(folder, { recursive: true, force: true }); }
    },
  },
  {
    tool: 'audio-suite',
    name: 'A clip that was trimmed in the middle of a sound does not click, and one that begins with its file keeps its attack',
    async run({ open }) {
      const session = await open(), page = await session.openTool('audio-suite');
      // A constant level shows every change of the loudness.
      const frames = 44100, sound = Buffer.alloc(44 + frames * 2);
      sound.write('RIFF', 0); sound.writeUInt32LE(36 + frames * 2, 4); sound.write('WAVEfmt ', 8); sound.writeUInt32LE(16, 16); sound.writeUInt16LE(1, 20); sound.writeUInt16LE(1, 22);
      sound.writeUInt32LE(44100, 24); sound.writeUInt32LE(88200, 28); sound.writeUInt16LE(2, 32); sound.writeUInt16LE(16, 34); sound.write('data', 36); sound.writeUInt32LE(frames * 2, 40);
      for (let i = 0; i < frames; i++) sound.writeInt16LE(16384, 44 + i * 2);
      await page.locator('[data-add-tracks]').setInputFiles(upload('level.wav', sound, 'audio/wav'));
      await page.waitForFunction(() => document.querySelectorAll('[data-track-row]').length === 1);
      const set = (selector, value) => page.locator(`#tool-widget ${selector}`).first().evaluate((field, next) => {
        if (field.type === 'checkbox') field.checked = next; else field.value = next;
        for (const name of ['input', 'change']) field.dispatchEvent(new Event(name, { bubbles: true }));
      }, value);
      // The level at the first and last sample, 1.5 ms and 4 ms from each end, as a share of the whole level.
      const ends = async () => {
        await page.evaluate(() => document.querySelectorAll('[data-export-link] a').forEach((link) => link.remove()));
        await press(page, '[data-menu-action="exp:wav"]');
        const link = page.locator('[data-export-link] a');
        await link.waitFor({ state: 'attached' });
        const bytes = Buffer.from(await link.evaluate(async (node) => [...new Uint8Array(await (await fetch(node.href)).arrayBuffer())])), last = (bytes.length - 44) / 4 - 1;
        return [0, 66, 180, last - 180, last - 66, last].map((i) => Math.round(bytes.readInt16LE(44 + i * 4) / 1638.4) / 10);
      };
      assert.deepEqual(await ends(), [1, 1, 1, 1, 1, 1], 'the whole file');
      await set('[data-trim-end]', '0.6');
      assert.deepEqual(await ends(), [1, 1, 1, 1, 0.5, 0], 'cut at the end');
      await set('[data-reverse]', true);
      assert.deepEqual(await ends(), [0, 0.5, 1, 1, 1, 1], 'the same backwards');
      await set('[data-reverse]', false);
      await set('[data-trim-start]', '0.2');
      assert.deepEqual(await ends(), [0, 0.5, 1, 1, 0.5, 0], 'cut at both ends');
      await set('[data-fade-in]', '0.1');
      const [first, near, , , , end] = await ends();
      assert.ok(first === 0 && near === 0 && end === 0, 'a longer fade stays as it is');
    },
  },
];
