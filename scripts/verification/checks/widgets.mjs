// Tools with a panel of their own: easing curve, flexbox and grid, calendar, GIF Editor on a phone, download of a trim.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { gifFile } from '../gif-samples.mjs';

const widget = '#tool-widget';
const says = (page, pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#tool-widget [role=status]')?.textContent), pattern.source)
  .catch(async () => assert.fail(`The status line says "${await page.locator(widget + ' [role=status]').first().textContent().catch(() => 'nothing')}", not ${pattern}`));
const code = (page) => page.locator(widget + ' [data-output]').textContent();
// What the page puts on the clipboard, over plain HTTP too
const noteCopies = () => { addEventListener('copy', (event) => { window.copied = event.clipboardData.getData('text/plain') || String(getSelection()) || document.activeElement?.value; }); };
const errors = (session) => session.log.filter((line) => line.startsWith('pageerror'));
const gif = (width, height, count) => ({ name: 'moving.gif', mimeType: 'image/gif', buffer: Buffer.from(gifFile({ width, height, loop: 0, frames: Array.from({ length: count }, (_, i) => ({ fill: () => i % 5 })) })) });
const media = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args, 'pipe:1'], { maxBuffer: 2 ** 26 });

export const checks = [
  {
    tool: 'easing-editor',
    name: 'the handles of the curve can be moved with the keyboard, and the fields follow them',
    async run({ open }) {
      const session = await open(), page = await session.openTool('easing-editor');
      await page.getByRole('img', { name: /curve/i }).waitFor();
      const fields = ['First handle x', 'First handle y', 'Second handle x', 'Second handle y'].map((name) => page.getByRole('spinbutton', { name, exact: true }));
      const shown = async () => (await Promise.all(fields.map((field) => field.inputValue()))).map(Number);
      const picture = () => page.locator(widget + ' canvas').evaluate((canvas) => canvas.toDataURL());
      assert.deepEqual(await shown(), [0.25, 0.1, 0.25, 1]);
      // From the first field to the last one with Tab
      const before = await picture();
      await fields[0].focus();
      await page.keyboard.press('ArrowUp');
      assert.equal(await code(page), 'cubic-bezier(0.26, 0.10, 0.25, 1.00)');
      assert.equal(await page.locator('[data-preset] option:checked').textContent(), 'Custom');
      assert.notEqual(await picture(), before, 'The handle did not move in the picture');
      for (const value of ['.6', '.7', '0']) { await page.keyboard.press('Tab'); await page.keyboard.press('Control+a'); await page.keyboard.type(value); }
      assert.equal(await code(page), 'cubic-bezier(0.26, 0.60, 0.70, 0.00)');
      // An empty field changes nothing and shows the number again. What is too large stops at the end and says so.
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Backspace');
      await page.keyboard.press('Shift+Tab');
      assert.deepEqual(await shown(), [0.26, 0.6, 0.7, 0]);
      await page.keyboard.press('Control+a');
      await page.keyboard.type('1.5');
      await page.keyboard.press('Tab');
      await says(page, /^The handles stay between 0 and 1\.$/);
      assert.deepEqual(await shown(), [0.26, 0.6, 1, 0]);
      assert.equal(await code(page), 'cubic-bezier(0.26, 0.60, 1.00, 0.00)');
      // Every number of two digits stays what it is.
      const wrong = await page.locator('[data-value="0"], [data-value="1"]').evaluateAll((pair) => {
        const found = [];
        for (let i = 0; i <= 100; i++) for (const [k, field] of pair.entries()) {
          field.value = (i / 100).toFixed(2);
          field.dispatchEvent(new Event('input'));
          const text = document.querySelector('#tool-widget [data-output]').textContent.match(/[\d.-]+/g).slice(-4)[k];
          if (text !== (i / 100).toFixed(2)) found.push([k, i, text]);
        }
        return found;
      });
      assert.deepEqual(wrong, []);
      // The fields follow the pointer and the presets.
      const { x, y, width, height } = await page.locator(widget + ' canvas').boundingBox();
      const to = (left, top) => page.mouse.move(x + (left / 560) * width, y + (top / 320) * height);
      await page.locator('[data-preset]').selectOption({ label: 'ease-in' });
      assert.deepEqual(await shown(), [0.42, 0, 1, 1]);
      await to(241.6, 280);
      await page.mouse.down();
      await to(160, 160);
      await page.mouse.up();
      assert.deepEqual(await shown(), [0.25, 0.5, 1, 1]);
      assert.deepEqual(errors(session), []);
    },
  },
  ...[['flexbox-playground', '[data-gap]', /^\.container \{\n {2}display: flex;[\s\S]*gap: 20px;\n\}$/], ['grid-playground', '[data-gap]', /^\.container \{\n {2}display: grid;[\s\S]*gap: 20px;[\s\S]*\}$/]].map(([tool, slider, wanted]) => ({
    tool,
    name: 'the CSS can be copied with a button, over plain HTTP too',
    async run({ open }) {
      const session = await open({ plainHttp: true, init: noteCopies }), page = await session.openTool(tool);
      const set = (value) => page.locator(`${widget} ${slider}`).evaluate((field, value) => { field.value = value; field.dispatchEvent(new Event('input', { bubbles: true })); }, value);
      await set('20');
      await page.locator(widget).getByRole('button', { name: 'Copy CSS' }).click();
      await says(page, /^Copied\.$/);
      const copied = await page.evaluate(() => window.copied);
      assert.match(copied, wanted);
      assert.equal(copied, await code(page));
      // The message belongs to the CSS that was copied.
      await set('4');
      await says(page, /^$/);
    },
  })),
  {
    tool: 'calendar-planner',
    name: 'the name of a day says that it has a note',
    async run({ open }) {
      const session = await open(), page = await session.openTool('calendar-planner');
      const day = (name) => page.locator('.calendar-grid').getByRole('button', { name, exact: true });
      await day('5').click();
      await page.locator('[data-note]').fill('Dentist 10:30');
      await day('10').click();
      await day('5, has a note').waitFor();
      assert.deepEqual(await page.locator('.calendar-grid [aria-label]').allTextContents(), ['5']);
      // Still so in another month and back, and after a reload
      await page.click('[data-next-month]');
      assert.equal(await page.locator('.calendar-grid [aria-label]').count(), 0);
      await page.click('[data-prev-month]');
      await day('5, has a note').waitFor();
      await page.reload();
      await day('5, has a note').click();
      await page.locator('[data-note]').fill('');
      await day('10').click();
      await day('5').waitFor();
      assert.equal(await page.locator('.calendar-grid [aria-label]').count(), 0);
    },
  },
  {
    tool: 'gif-editor',
    name: 'on a phone the animation is in view together with its Play button',
    async run({ open }) {
      const session = await open({ viewport: { width: 390, height: 844 } }), page = await session.openTool('gif-editor');
      const box = (selector) => page.locator(`${widget} ${selector}`).first().boundingBox();
      const inOrder = () => page.locator('.gif-studio-layout > *').evaluateAll((parts) => parts.map((part) => [part.className, Math.round(part.getBoundingClientRect().top), Math.round(part.getBoundingClientRect().left)]));
      // Before a file is chosen the button that opens one is in view.
      const upload = await box('[data-upload-gif]');
      assert.ok(upload.y > 0 && upload.y + upload.height < 844, `Open GIF is at ${upload.y}`);
      for (const [width, height] of [[320, 180], [180, 320]]) {
        await page.locator('[data-gif-file]').setInputFiles(gif(width, height, 20));
        await page.waitForFunction((wanted) => document.querySelectorAll('.frame-card').length === 20 && document.querySelector('[data-preview]').width === wanted, width);
        assert.equal(await page.evaluate(() => scrollY), 0);
        const play = await box('[data-playpause]'), preview = await box('[data-preview]');
        assert.ok(play.y > 0 && preview.y > play.y && preview.y + preview.height <= 844, `Play is at ${play.y}, the animation from ${preview.y} to ${preview.y + preview.height}`);
      }
      // Tab goes the same way as the page: Play, the frames, then the panels.
      const focused = () => page.evaluate(() => document.activeElement.matches('.gif-options *') ? 'panels' : document.activeElement.matches('.frame-card *') ? 'frames' : document.activeElement.textContent);
      await page.locator('[data-playpause]').focus();
      const passed = [];
      while (!['frames', 'panels'].includes(passed.at(-1)) && passed.length < 6) { await page.keyboard.press('Tab'); passed.push(await focused()); }
      assert.equal(passed.at(-1), 'frames', passed.join(', '));
      // On a wide page the panels stand on the left as before. The field in use keeps the focus when the page is turned.
      await page.locator('[data-delay="1"]').focus();
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForFunction(() => document.querySelector('.gif-studio-layout').firstElementChild.matches('.gif-options'));
      const [panels, animation] = await inOrder();
      assert.ok(panels[0] === 'gif-options' && animation[2] > panels[2] + 200 && animation[1] === panels[1], JSON.stringify([panels, animation]));
      assert.equal(await page.evaluate(() => document.activeElement.dataset.delay), '1');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForFunction(() => document.querySelector('.gif-studio-layout').firstElementChild.matches('.gif-main-col'));
      assert.equal(await page.evaluate(() => document.activeElement.dataset.delay), '1');
      // Without frames the panels are at the top again, and the focus is on Open GIF.
      await page.locator('[data-gif-file]').setInputFiles(gif(60, 40, 1));
      await says(page, /^1 frame/);
      await page.locator('[data-delete="0"]').click();
      await page.waitForFunction(() => document.activeElement.matches('[data-upload-gif]'));
      assert.equal((await inOrder())[0][0], 'gif-options');
      assert.deepEqual(errors(session), []);
    },
  },
  ...[['audio-trim-widget', 'wav', 'audio/wav', ['-f', 'lavfi', '-i', 'sine=duration=1:sample_rate=8000', '-f', 'wav']],
    ['video-trim-widget', 'mp4', 'video/mp4', ['-f', 'lavfi', '-i', 'testsrc=size=64x48:rate=10:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4']]].map(([tool, ending, mimeType, args]) => ({
    tool,
    name: 'a long file name stays inside of the download button on a phone',
    async run({ open }) {
      const session = await open({ viewport: { width: 390, height: 800 } }), page = await session.openTool(tool);
      await page.locator('[data-file]').setInputFiles({ name: `a_name_${'without_a_space_'.repeat(6)}.${ending}`, mimeType, buffer: media(...args) });
      await says(page, /^Loaded /);
      await page.locator('[data-export]').click();
      const link = page.locator(widget + ' [data-output] a[download]');
      await link.waitFor({ timeout: 90000 });
      const [text, button, beside] = await link.evaluate((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return [range.getBoundingClientRect().width, node.getBoundingClientRect().width, document.documentElement.scrollWidth - innerWidth];
      });
      assert.ok(text < button, `The name is ${text} px wide, the button ${button} px`);
      assert.ok(beside <= 0, `The page is ${beside} px too wide`);
    },
  })),
];
