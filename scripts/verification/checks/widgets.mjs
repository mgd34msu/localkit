// Tools with a panel of their own: easing curve, flexbox and grid, calendar, GIF Editor on a phone, trims, World Clock,
// Whiteboard, names for screen readers.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gifFile } from '../gif-samples.mjs';
import { hasRecorder, noMkv } from '../other-browsers.mjs';

const widget = '#tool-widget';
const says = (page, pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#tool-widget [role=status]')?.textContent), pattern.source)
  .catch(async () => assert.fail(`The status line says "${await page.locator(widget + ' [role=status]').first().textContent().catch(() => 'nothing')}", not ${pattern}`));
const code = (page) => page.locator(widget + ' [data-output]').textContent();
// What the page puts on the clipboard, over plain HTTP too
const noteCopies = () => { addEventListener('copy', (event) => { window.copied = event.clipboardData.getData('text/plain') || String(getSelection()) || document.activeElement?.value; }); };
const errors = (session) => session.log.filter((line) => line.startsWith('pageerror'));
const gif = (width, height, count) => ({ name: 'moving.gif', mimeType: 'image/gif', buffer: Buffer.from(gifFile({ width, height, loop: 0, frames: Array.from({ length: count }, (_, i) => ({ fill: () => i % 5 })) })) });
const media = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args, 'pipe:1'], { maxBuffer: 2 ** 26 });
// Opens a file in a Trim Studio, types the times and exports. Returns the status line and the bytes.
async function trim(open, tool, file, [start, end] = []) {
  const session = await open(), page = await session.openTool(tool);
  await page.locator('[data-file]').setInputFiles(file);
  await says(page, /^Loaded /);
  if (start !== undefined) await page.locator('[data-start-time]').fill(String(start));
  if (end !== undefined) await page.locator('[data-end-time]').fill(String(end));
  await page.locator('[data-export]').click();
  const link = page.locator(widget + ' [data-output] a[download]');
  await link.waitFor({ timeout: 120000 });
  const bytes = Buffer.from(await link.evaluate(async (node) => {
    const found = new Uint8Array(await (await fetch(node.href)).arrayBuffer());
    let text = '';
    for (let i = 0; i < found.length; i += 32768) text += String.fromCharCode(...found.subarray(i, i + 32768));
    return btoa(text);
  }), 'base64');
  return { said: await page.locator(widget + ' [role=status]').textContent(), bytes, page };
}
// The element with the focus: its attribute that begins with "data-", or "page"
const focusOn = (page) => page.evaluate(() => { const at = document.activeElement; return at === document.body ? 'page' : at.getAttributeNames().find((name) => name.startsWith('data-')) || at.className; });
const hasFocus = (page, wanted) => page.waitForFunction((selector) => document.activeElement.matches(selector), wanted)
  .catch(async () => assert.fail(`The focus is on ${await focusOn(page)}, not on ${wanted}`));
const pressOn = async (page, selector) => { await page.locator(`${widget} ${selector}`).focus(); await page.keyboard.press('Enter'); };
const inFolder = async (use) => {
  const folder = await mkdtemp(join(tmpdir(), 'localkit-widgets-'));
  try { return await use(folder); } finally { await rm(folder, { recursive: true }); }
};
const probe = (path, ...args) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', ...args, '-of', 'json', path]));
// Buttons of the page that have the same name as another one, such as three times "Delete"
const sameNames = (page) => page.evaluate(() => {
  const names = [...document.querySelectorAll('#tool-widget button')].filter((button) => button.checkVisibility({ visibilityProperty: true })).map((button) => button.getAttribute('aria-label') || button.textContent.trim());
  return names.filter((name, i) => names.indexOf(name) !== i);
});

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
      // An empty field changes nothing and shows the number again. An x that is too large stops at the end and says so.
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Backspace');
      await page.keyboard.press('Shift+Tab');
      assert.deepEqual(await shown(), [0.26, 0.6, 0.7, 0]);
      await page.keyboard.press('Control+a');
      await page.keyboard.type('1.5');
      await page.keyboard.press('Tab');
      await says(page, /^x stays between 0 and 1, because CSS allows no other value there\.$/);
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
  {
    tool: 'world-clock',
    name: 'zones have their present names, also those of the device and those that version 1.1.0 stored',
    async run({ open }) {
      // Chromium still calls this zone Asia/Calcutta. Playwright's Firefox does not take that name.
      const session = await open({ context: { timezoneId: 'Asia/Kolkata' } }), page = await session.openTool('world-clock');
      const select = page.locator(widget + ' select');
      const zones = await select.locator('option').evaluateAll((options) => options.map((option) => option.value));
      for (const name of ['Asia/Kolkata', 'Europe/Kyiv', 'America/Nuuk', 'Africa/Asmara']) assert.ok(zones.includes(name), name + ' is missing');
      for (const name of ['Asia/Calcutta', 'Europe/Kiev', 'America/Godthab', 'Africa/Asmera']) assert.ok(!zones.includes(name), name + ' is still there');
      assert.equal(zones[0], 'UTC');
      assert.equal(new Set(zones).size, zones.length);
      assert.equal(await select.inputValue(), 'Asia/Kolkata');
      for (const [stored, shown] of [['Europe/Kiev', 'Europe/Kyiv'], ['Asia/Katmandu', 'Asia/Kathmandu'], ['Asia/Tokyo', 'Asia/Tokyo'], ['US/Pacific', 'America/Los_Angeles']]) {
        await page.evaluate((zone) => localStorage.setItem('localkit:widget:world-clock', JSON.stringify(zone)), stored);
        await page.reload();
        await page.waitForFunction(() => /^\d\d:/.test(document.querySelector('.clock-face')?.textContent));
        assert.equal(await select.inputValue(), shown);
        assert.equal(await select.locator('option').count(), zones.length);
        const [clock, right] = await page.evaluate((timeZone) => [document.querySelector('.clock-face').textContent.slice(0, 5), new Date().toLocaleTimeString('en-GB', { timeZone }).slice(0, 5)], stored);
        assert.equal(clock, right);
      }
    },
  },
  {
    tool: 'whiteboard',
    name: 'Undo keeps the focus when nothing is left to undo',
    async run({ open }) {
      const session = await open(), page = await session.openTool('whiteboard');
      const undo = page.locator('[data-undo]'), board = page.getByRole('img', { name: 'Drawing board' });
      const state = () => undo.evaluate((button) => [button === document.activeElement, button.getAttribute('aria-disabled'), button.disabled]);
      const line = async (top) => {
        const { x, y } = await board.boundingBox();
        await page.mouse.move(x + 20, y + top); await page.mouse.down(); await page.mouse.move(x + 200, y + top, { steps: 3 }); await page.mouse.up();
      };
      const picture = () => board.evaluate((canvas) => canvas.toDataURL());
      const empty = await picture();
      await line(30);
      await page.waitForFunction(() => !document.querySelector('[data-undo]').disabled);
      await undo.focus();
      assert.equal(await undo.evaluate((button) => getComputedStyle(button).opacity), '1');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('[data-undo]').getAttribute('aria-disabled') === 'true');
      assert.deepEqual(await state(), [true, 'true', false]);
      assert.equal(await undo.evaluate((button) => getComputedStyle(button).opacity), '0.55');
      assert.equal(await picture(), empty);
      // Pressed again it does nothing, here and in other tabs.
      await page.evaluate(() => { window.told = 0; new BroadcastChannel('localkit-whiteboard').onmessage = () => { window.told++; }; });
      await page.keyboard.press('Enter');
      await line(60);
      await page.waitForFunction(() => window.told > 0);
      assert.equal(await page.evaluate(() => window.told), 1);
      assert.equal(await undo.evaluate((button) => button.disabled || button.hasAttribute('aria-disabled')), false);
      await undo.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('[data-undo]').getAttribute('aria-disabled') === 'true');
      assert.equal(await picture(), empty);
      // Tab goes on to the next button, and Undo is off then.
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Clear');
      assert.deepEqual(await state(), [false, null, true]);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'habit-tracker',
    name: 'the buttons of a row name their entry, in every tool with such a list',
    async run({ open }) {
      const session = await open(), long = 'A long text\nof many lines '.repeat(5000), at = '2031-01-01T10:00:00.000Z';
      let page = await session.openTool('habit-tracker');
      for (const [tool, stored, wanted] of [
        ['habit-tracker', { habits: { list: [{ id: 'h1', name: 'Read "more"' }, { id: 'h2', name: 'Run' }], checks: {} } }, ['Delete Read "more"', 'Delete Run']],
        ['snippets', { snippets: [{ name: 'Greeting', body: 'Hello' }, { name: '<b>Bye</b>', body: 'x' }] }, ['Copy Greeting', 'Delete Greeting', 'Copy <b>Bye</b>', 'Delete <b>Bye</b>']],
        ['clipboard-manager', { 'clipboard-history': [{ text: 'one' }, { text: long }, { image: 'data:image/png;base64,AA==' }] }, ['Copy one', 'Delete one', 'Delete A long text of many lines A long text of many lines A long t…', 'Copy image 3', 'Delete image 3']],
        ['budget-tracker', { budget: [['Food', '2026-01-01'], ['Food', '2026-01-02']].map(([label, date], id) => ({ id, label, amount: 3, kind: 'out', date })) }, ['Delete Food, 2026-01-01', 'Delete Food, 2026-01-02']],
        ['subscriptions-tracker', { 'widget:subscriptions': ['Music', 'News'].map((name) => ({ name, cost: 1, periodsPerYear: 12, label: 'month' })) }, ['Remove Music', 'Remove News']],
        ['countdown-board', { countdowns: ['Trip', 'Party'].map((name) => ({ name, at })) }, ['Remove Trip', 'Remove Party']],
      ]) {
        await page.evaluate((entries) => { for (const [key, value] of Object.entries(entries)) localStorage.setItem('localkit:' + key, JSON.stringify(value)); }, stored);
        page = await session.openTool(tool);
        for (const name of wanted) assert.equal(await page.getByRole('button', { name, exact: true }).count(), 1, `${tool}: no button "${name}"`);
        assert.deepEqual(await sameNames(page), [], tool);
      }
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'audio-trim-widget',
    name: 'the waveform is a picture with a name, and the trim keeps the bits of the recording',
    timeout: 240000,
    async run({ open }) {
      await inFolder(async (folder) => {
        for (const [codec, raw] of [['pcm_s24le', 's24le'], ['pcm_f32le', 'f32le'], ['pcm_s16le', 's16le']]) {
          const path = join(folder, codec + '.wav'), out = join(folder, codec + '-trim.wav');
          execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=3:sample_rate=48000', '-af', 'volume=.0123', '-c:a', codec, path]);
          const { said, bytes, page } = await trim(open, 'audio-trim-widget', path, [1, 2]);
          assert.equal(await page.getByRole('img', { name: 'Waveform of the sound with the chosen part' }).count(), 1);
          assert.equal(said, 'Trim exported (1.0s).');
          await writeFile(out, bytes);
          assert.equal(probe(out, '-show_streams').streams[0].codec_name, codec);
          // The samples are those of the recording, bit for bit.
          const samples = (file, ...part) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, ...part, '-f', raw, 'pipe:1'], { maxBuffer: 2 ** 26 });
          assert.ok(samples(out).equals(samples(path, '-ss', '1', '-t', '1')), codec + ': other samples');
        }
      });
    },
  },
  {
    tool: 'video-trim-widget',
    name: 'a first chapter that starts later keeps its place in the trim',
    timeout: 240000,
    async run({ open }) {
      await inFolder(async (folder) => {
        const chapters = [[1000, 3000, 'One = 1'], [3000, 6000, 'Two']].map(([from, to, title]) => `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${from}\nEND=${to}\ntitle=${title.replace('=', '\\=')}\n`).join('');
        await writeFile(join(folder, 'chapters.txt'), ';FFMETADATA1\n' + chapters);
        execFileSync('magick', ['-size', '60x60', 'xc:red', join(folder, 'cover.png')]);
        const picture = ['-f', 'lavfi', '-i', 'testsrc=size=64x48:rate=10:duration=6', '-f', 'lavfi', '-i', 'sine=d=6', '-i', join(folder, 'chapters.txt')], codecs = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '10', '-c:a', 'aac'];
        const plain = join(folder, 'plain.mkv'), covered = join(folder, 'covered.mkv');
        execFileSync('ffmpeg', ['-v', 'error', ...picture, '-map_metadata', '2', ...codecs, plain]);
        execFileSync('ffmpeg', ['-v', 'error', '-i', plain, '-map', '0', '-c', 'copy', '-attach', join(folder, 'cover.png'), '-metadata:s:t', 'mimetype=image/png', covered]);
        const added = ' MP4 files show their first chapter from the beginning, so a chapter "Start" was added in front of the others.';
        for (const [file, times, note, wanted] of [
          [plain, [.5, 4], added, [['Start', 0, .5], ['One = 1', .5, 2.5], ['Two', 2.5, 3.5]]],
          [covered, [.5, 4], added, [['Start', 0, .5], ['One = 1', .5, 2.5], ['Two', 2.5, 3.5]]],
          [plain, [1.5, 4], '', [['One = 1', 0, 1.5], ['Two', 1.5, 2.5]]],
        ]) {
          const { said, bytes } = await trim(open, 'video-trim-widget', file, times), out = join(folder, 'trim.mp4');
          assert.equal(said, `Trim exported (${(times[1] - times[0]).toFixed(1)}s).${note}`);
          await writeFile(out, bytes);
          const { chapters: found, streams } = probe(out, '-show_chapters', '-show_streams');
          assert.deepEqual(found.map(({ tags }) => tags.title), wanted.map(([title]) => title), file);
          // The sound of these files begins two hundredths of a second before the picture.
          found.forEach(({ start_time, end_time }, i) => [start_time, end_time].forEach((time, k) => assert.ok(Math.abs(time - wanted[i][k + 1]) < .03, `${file}, ${wanted[i]}: ${start_time} to ${end_time}`)));
          assert.equal(streams.filter((stream) => stream.disposition.attached_pic).length, Number(file === covered));
        }
      });
    },
  },
  ...[['video-trim-widget', noMkv ? 'mp4' : 'mkv', ['-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=10', '-f', 'lavfi', '-i', 'sine=d=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '10', '-c:a', 'aac', ...noMkv ? ['-movflags', '+faststart'] : []], 'picture and sound end'],
    ['audio-trim-widget', 'wav', ['-f', 'lavfi', '-i', 'sine=d=10', '-c:a', 'pcm_s16le'], 'sound ends']].map(([tool, ending, args, what]) => ({
    tool,
    name: 'a file that breaks off early is named, unless the selection lies in front of that',
    timeout: 240000,
    async run({ open }) {
      await inFolder(async (folder) => {
        const whole = join(folder, 'whole.' + ending), broken = join(folder, 'broken.' + ending);
        execFileSync('ffmpeg', ['-v', 'error', ...args, whole]);
        const bytes = await readFile(whole);
        await writeFile(broken, bytes.subarray(0, Math.round(bytes.length * .4)));
        const late = await trim(open, tool, broken, [1]);
        const [, length, end] = late.said.match(new RegExp(`^Trim exported \\(([\\d.]+)s\\)\\. This file breaks off early: it states a length of 10(?:\\.\\d+)? s, but its ${what} after ([\\d.]+) s\\. The rest is missing\\.$`)) || assert.fail(late.said);
        assert.ok(end > 2 && end < 6 && Math.abs(end - 1 - length) < .3, late.said);
        await writeFile(join(folder, 'out'), late.bytes);
        assert.ok(Math.abs(probe(join(folder, 'out'), '-show_format').format.duration - length) < .1, late.said);
        assert.equal((await trim(open, tool, broken, [.5, 1.5])).said, 'Trim exported (1.0s).');
        assert.match((await trim(open, tool, whole, [6])).said, /^Trim exported \(4\.0\d?s\)\.$/);
      });
    },
  })),
  {
    tool: 'gif-editor',
    name: 'opening a GIF on a scrolled page brings the animation into view with its Play button',
    async run({ open }) {
      for (const [width, height, down] of [[390, 844, 100], [390, 844, 300], [390, 844, 5000], [844, 390, 0], [844, 390, 200]]) {
        const session = await open({ viewport: { width, height } }), page = await session.openTool('gif-editor');
        const look = async (count, room = 0) => {
          await page.waitForFunction((wanted) => document.querySelectorAll('.frame-card').length === wanted, count);
          // The browser moves a scrolled page while it draws the next pictures.
          await page.evaluate(async () => { for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame); });
          const [play, stage, bar] = await page.evaluate(() => ['[data-playpause]', '[data-preview]', '.topbar'].map((selector) => { const { top, bottom } = document.querySelector(selector).getBoundingClientRect(); return { top, bottom }; }));
          const where = `${width} × ${height}, scrolled by ${down}: Play from ${play.top} to ${play.bottom}, the animation from ${stage.top} to ${stage.bottom}`;
          assert.ok(play.top >= bar.bottom && stage.top > play.top && stage.bottom <= height + room, where);
          assert.equal(await page.evaluate(() => document.querySelector('.gif-studio-layout').style.overflowAnchor), '');
        };
        await page.evaluate((y) => scrollTo(0, y), down);
        await page.locator('[data-gif-file]').setInputFiles(gif(320, 180, 20));
        await look(20);
        // Another one, chosen from the panels, which are below the animation now
        await page.locator('[data-upload-gif]').scrollIntoViewIfNeeded();
        await page.locator('[data-gif-file]').setInputFiles(gif(320, 180, 7));
        // The line that offers the first one takes room above it. On a phone held sideways the last lines of the animation are cut off then.
        await page.locator('.earlier-projects').waitFor();
        await look(7, height < 400 ? 40 : 0);
        assert.deepEqual(errors(session), []);
      }
    },
  },
  {
    tool: 'gif-editor',
    name: 'a number that is being typed counts when the page is turned, and its field stays in the page',
    async run({ open }) {
      for (const [from, to, selector, typed, wanted] of [[1024, 768, '[data-delay="0"]', '500', /^8 frames · 60×40 · 1\.2s loop$/], [768, 1024, '[data-delay="0"]', '500', /^8 frames · 60×40 · 1\.2s loop$/], [768, 1024, '[data-loop-count]', '1', null], [1024, 768, '[data-loop-count]', '1', null]]) {
        const session = await open({ viewport: { width: from, height: 900 } }), page = await session.openTool('gif-editor'), field = page.locator(selector);
        await page.locator('[data-gif-file]').setInputFiles(gif(60, 40, 8));
        await says(page, /^8 frames/);
        await field.click();
        // Firefox and Safari forget what was typed in a field that leaves the page. In Chromium it can only be seen that it left.
        await field.evaluate((node) => { window.moved = 0; for (const type of ['focusin', 'focusout']) node.addEventListener(type, () => { window.moved++; }); });
        await page.keyboard.press('Control+a');
        await page.keyboard.type(typed);
        const before = await page.evaluate(() => document.querySelector('.gif-studio-layout').firstElementChild.className);
        await page.setViewportSize({ width: to, height: 900 });
        await page.waitForFunction((first) => document.querySelector('.gif-studio-layout').firstElementChild.className !== first, before);
        assert.equal(await page.evaluate(() => window.moved), 0, `${selector} left the page at ${from} to ${to}`);
        assert.equal(await field.evaluate((node) => node === document.activeElement), true);
        await page.keyboard.press('Tab');
        if (wanted) await says(page, wanted);
        else await page.waitForFunction(() => document.querySelector('[data-playpause]').textContent === 'Play');
        assert.equal(await field.inputValue(), typed);
      }
    },
  },
  {
    tool: 'gif-editor',
    name: 'the frames stay where they are when the page is turned',
    async run({ open }) {
      // The part of the page with the focus is not moved, the other one is.
      for (const [from, to, focus] of [[1024, 768, '[data-delay="15"]'], [768, 1024, '[data-delay="15"]'], [1024, 768, '[data-all-delay]'], [768, 1024, '[data-all-delay]']]) {
        const session = await open({ viewport: { width: from, height: 900 } }), page = await session.openTool('gif-editor');
        await page.locator('[data-gif-file]').setInputFiles(gif(100, 60, 20));
        await says(page, /^20 frames/);
        await page.locator('[data-delay="15"]').click();
        await page.locator(focus).focus();
        const look = () => page.evaluate(() => {
          const strip = document.querySelector('.filmstrip').getBoundingClientRect(), field = document.querySelector('[data-delay="15"]').getBoundingClientRect();
          return { scrolled: document.querySelector('.filmstrip').scrollLeft, inside: field.left >= strip.left && field.right <= strip.right };
        });
        const before = await look(), first = await page.evaluate(() => document.querySelector('.gif-studio-layout').firstElementChild.className);
        assert.ok(before.scrolled > 500 && before.inside, JSON.stringify(before));
        await page.setViewportSize({ width: to, height: 900 });
        await page.waitForFunction((name) => document.querySelector('.gif-studio-layout').firstElementChild.className !== name, first);
        assert.deepEqual(await look(), before, `${from} to ${to}, focus on ${focus}`);
        assert.equal(await page.evaluate((wanted) => document.activeElement.matches(wanted), focus), true);
      }
    },
  },
  {
    tool: 'easing-editor',
    name: 'a message about a curve goes away when another one is shown',
    async run({ open }) {
      const session = await open({ plainHttp: true }), page = await session.openTool('easing-editor');
      const status = page.locator(widget + ' [role=status]'), hint = await status.textContent();
      const preset = (label) => page.locator('[data-preset]').selectOption({ label });
      const drag = async (left, top) => {
        const [x, y] = await page.locator('[data-value]').evaluateAll((fields) => fields.map((field) => Number(field.value)));
        const box = await page.locator(widget + ' canvas').boundingBox(), to = (x, y) => page.mouse.move(box.x + (x / 560) * box.width, box.y + (y / 320) * box.height);
        await to(40 + x * 480, 280 - y * 240);
        await page.mouse.down();
        await to(left, top);
        await page.mouse.up();
      };
      const changes = [['the preset ease-in', () => preset('ease-in')], ['a drag', () => drag(200, 100)], ['the preset linear', () => preset('linear')], ['another drag', () => drag(260, 200)], ['a typed number', () => page.locator('[data-value="0"]').fill('.9')]];
      for (const [name, change] of changes) for (const [message, make] of [
        [/^x stays between 0 and 1, /, async () => { await page.locator('[data-value="2"]').fill('2'); await page.keyboard.press('Tab'); }],
        [/^Copied\.$/, () => page.locator('[data-copy]').click()],
      ]) {
        await make();
        await says(page, message);
        const before = await code(page);
        await change();
        assert.notEqual(await code(page), before, name);
        assert.equal(await status.textContent(), hint, `${name} after ${message}`);
        await preset('ease');
      }
    },
  },
  {
    tool: 'piano-keyboard',
    name: '"Copied." goes away when the recorded notes go on',
    async run({ open }) {
      const session = await open({ plainHttp: true }), page = await session.openTool('piano-keyboard');
      const key = (name) => page.locator('[data-keys]').getByRole('button', { name, exact: true }).click();
      await page.locator('[data-record]').click();
      await key('C4');
      await page.locator('[data-copy]').click();
      await says(page, /^Copied\.$/);
      await key('E4');
      assert.equal(await page.locator('[data-seq]').textContent(), 'C4 E4');
      assert.equal(await page.locator(widget + ' [role=status]').textContent(), 'Recording… play keys.');
    },
  },
  ...[false, true].map((plainHttp) => ({
    tool: 'secure-notes',
    name: `the keyboard keeps its place while the vault is opened, changed and locked${plainHttp ? ', plain HTTP' : ''}`,
    async run({ open }) {
      const session = await open({ plainHttp }), page = await session.openTool('secure-notes');
      const rows = (count) => page.waitForFunction((wanted) => document.querySelectorAll('.snippet-row').length === wanted, count);
      await page.fill('[data-pass]', 'correct horse');
      await pressOn(page, '[data-create]');
      await hasFocus(page, '[data-title]');
      for (const text of ['one', 'two']) { await page.fill('[data-body]', text); await pressOn(page, '[data-add]'); await rows(text === 'one' ? 1 : 2); await hasFocus(page, '[data-add]:not([aria-disabled])'); }
      await pressOn(page, '[data-del="0"]');
      await rows(1);
      await hasFocus(page, '[data-del="0"]');
      await page.keyboard.press('Enter');
      await rows(0);
      await hasFocus(page, '[data-list]');
      // Locked with an empty form and with a half-typed note, which is stored first
      for (const text of ['', 'half typed']) {
        await page.fill('[data-body]', text);
        await pressOn(page, '[data-lock]');
        await page.waitForSelector('[data-unlock]');
        await hasFocus(page, '[data-pass]');
        await page.fill('[data-pass]', 'wrong horse');
        await pressOn(page, '[data-unlock]');
        await says(page, /^Wrong passphrase\.$/);
        await hasFocus(page, '[data-pass]');
        await page.fill('[data-pass]', 'correct horse');
        await pressOn(page, '[data-unlock]');
        await hasFocus(page, '[data-title]');
        assert.equal(await page.inputValue('[data-body]'), text);
      }
      // Who has gone on to another part of the page stays there.
      await page.fill('[data-body]', 'more');
      assert.equal(await page.evaluate(() => {
        document.querySelector('[data-lock]').click();
        const other = [...document.querySelectorAll('.topbar :is(a, button, input)')].find((node) => node.checkVisibility());
        other.focus();
        window.other = other;
        return document.querySelector('#tool-widget').textContent;
      }), 'Locking the vault…');
      await page.waitForSelector('[data-unlock]');
      assert.equal(await page.evaluate(() => document.activeElement === window.other), true);
      assert.deepEqual(errors(session), []);
    },
  })),
  {
    tool: 'voice-recorder',
    name: 'the focus goes from Start to Stop and back, in every tool with such a pair',
    timeout: 120000,
    async run({ open }) {
      for (const [tool, start, stop] of [['webcam-photo', '[data-start]', '[data-stop]'], ['barcode-scanner', '[data-start]', '[data-stop]'], ...hasRecorder ? [['voice-recorder', '[data-start]', '[data-stop]']] : []]) {
        const session = await open(), page = await session.openTool(tool);
        await page.locator(start).focus();
        // Enter held down starts, and does not stop at once.
        await page.keyboard.down('Enter');
        await page.locator(stop + ':enabled').waitFor();
        await hasFocus(page, stop);
        for (let i = 0; i < 3; i++) await page.keyboard.down('Enter');
        await page.keyboard.up('Enter');
        assert.equal(await page.locator(stop).isEnabled(), true, tool);
        assert.equal(await page.locator(start).isEnabled(), false, tool);
        if (tool === 'webcam-photo') await page.waitForFunction(() => document.querySelector('#tool-widget video').videoWidth);
        await page.keyboard.press('Enter');
        await page.locator(start + ':enabled').waitFor();
        await hasFocus(page, start);
        assert.equal(await page.locator(stop).isEnabled(), false, tool);
        assert.deepEqual(errors(session), []);
      }
    },
  },
  {
    tool: 'serial-console',
    name: 'the focus stays on the button that connects and disconnects',
    async run({ open }) {
      const init = () => {
        const port = { async open() { port.readable = new ReadableStream(); port.writable = new WritableStream(); }, async close() {} };
        // The answer takes a moment, as from a person who is asked.
        Object.defineProperty(navigator, 'serial', { value: { requestPort: () => new Promise((done) => setTimeout(done, 150, port)) }, configurable: true });
      };
      const session = await open({ init }), page = await session.openTool('serial-console');
      for (const text of ['Disconnect', 'Connect']) {
        await pressOn(page, '[data-connect]');
        await page.waitForFunction((wanted) => document.querySelector('[data-connect]').textContent === wanted && !document.querySelector('[data-connect]').hasAttribute('aria-disabled'), text);
        await hasFocus(page, '[data-connect]');
      }
    },
  },
  {
    tool: 'webcam-photo',
    name: 'a double click on Take photo takes one photo, on the page and in Your Files, and the next one can be taken',
    async run({ open }) {
      // The picture takes a moment, as on a slow computer.
      const init = () => {
        if (window.origin !== 'null') localStorage.setItem('localkit:preferences', JSON.stringify({ keepResults: true }));
        const real = HTMLCanvasElement.prototype.toBlob;
        HTMLCanvasElement.prototype.toBlob = function (done, ...rest) { real.call(this, (blob) => setTimeout(done, 400, blob), ...rest); };
      };
      const session = await open({ init }), page = await session.openTool('webcam-photo');
      const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('localkit:your-files') || '[]').filter(({ name }) => /^camera-photo/.test(name)).length);
      for (const count of [1, 2]) {
        await page.locator('[data-start]').click();
        await page.waitForFunction(() => document.querySelector('#tool-widget video').videoWidth);
        await page.locator('[data-stop]').dblclick();
        await page.locator('[data-start]:enabled').waitFor();
        await says(page, /^Ready to download\./);
        // A second photo would be there by now.
        await page.waitForTimeout(700);
        assert.equal(await page.locator(widget + ' a[download]').count(), 1);
        assert.equal(await kept(), count);
        assert.equal(await page.locator('[data-stop]').getAttribute('aria-disabled'), null);
      }
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'serial-console',
    name: 'Enter held down on Disconnect does not connect again',
    async run({ open }) {
      const init = () => {
        window.asked = 0;
        const port = { async open() { port.readable = new ReadableStream(); port.writable = new WritableStream(); }, async close() {} };
        Object.defineProperty(navigator, 'serial', { value: { requestPort: async () => { window.asked++; return port; } }, configurable: true });
      };
      const session = await open({ init }), page = await session.openTool('serial-console');
      const saysButton = (text) => page.waitForFunction((wanted) => document.querySelector('[data-connect]').textContent === wanted, text);
      await pressOn(page, '[data-connect]');
      await saysButton('Disconnect');
      for (let i = 0; i < 12; i++) { await page.keyboard.down('Enter'); await page.waitForTimeout(40); }
      await page.keyboard.up('Enter');
      await saysButton('Connect');
      assert.equal(await page.evaluate(() => window.asked), 1);
    },
  },
  {
    tool: 'audio-trim-widget',
    name: 'the focus is on Stop during an export and on Export trim afterwards',
    timeout: 120000,
    async run({ open }) {
      const session = await open(), page = await session.openTool('audio-trim-widget');
      await page.locator('[data-file]').setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: media('-f', 'lavfi', '-i', 'sine=duration=2:sample_rate=8000', '-f', 'wav') });
      await says(page, /^Loaded /);
      await page.evaluate(() => { window.passed = []; document.addEventListener('focusin', ({ target }) => window.passed.push(target.matches('[data-stop]') ? 'Stop' : target.matches('[data-export]') ? 'Export' : target.tagName)); });
      await pressOn(page, '[data-export]');
      await page.locator(widget + ' [data-output] a[download]').waitFor({ timeout: 90000 });
      await hasFocus(page, '[data-export]:enabled');
      assert.deepEqual(await page.evaluate(() => window.passed), ['Export', 'Stop', 'Export']);
    },
  },
  // What ends late speaks for its beginning, although something new has begun since.
  {
    tool: 'audio-suite',
    name: 'Audio Studio goes on saying that it records when the last recording or a file is ready',
    async run({ open }) {
      const session = await open({ init: () => {
        const { arrayBuffer } = Blob.prototype;
        window.released = [];
        Blob.prototype.arrayBuffer = async function () { if (window.slow) await new Promise((done) => window.released.push(done)); return arrayBuffer.call(this); };
      } });
      const page = await session.openTool('audio-suite');
      const hold = () => page.evaluate(() => { window.slow = true; });
      const release = async () => { await page.waitForFunction(() => window.released.length); await page.evaluate(() => { window.slow = false; window.released.splice(0).forEach((go) => go()); }); };
      const press = async (then) => { await page.locator('[data-record]').click(); await page.waitForFunction((text) => document.querySelector('[data-record]').textContent === text, then); };
      const recorded = () => new Promise((done) => setTimeout(done, 600));
      await press('Stop recording');
      await says(page, /^Recording… click again to stop\.$/);
      await recorded();
      await hold();
      await press('Record mic');
      await press('Stop recording');
      await release();
      await says(page, /^Added Recording 1 \(.*\)\. Recording… click again to stop\.$/);
      await hold();
      await page.locator('[data-add-tracks]').setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: media('-f', 'lavfi', '-i', 'sine=d=1', '-f', 'wav') });
      await release();
      await says(page, /^Added 1 track\. Recording… click again to stop\.$/);
      await recorded();
      await press('Record mic');
      await says(page, /^Added Recording 2 \([^)]*\)\.$/);
    },
  },
  {
    tool: 'video-suite',
    name: 'Video Studio waits for the picture of the last jump before it saves a frame, also when one jump follows another',
    async run({ open }) {
      const session = await open(), page = await session.openTool('video-suite');
      const film = media('-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=2', '-pix_fmt', 'yuv420p', '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov');
      await page.locator('[data-add-clips]').setInputFiles({ name: 'film.mp4', mimeType: 'video/mp4', buffer: film });
      await says(page, /^Added 1/);
      const button = page.locator('[data-export-frame]');
      await button.evaluate((node) => node.click());
      await page.waitForFunction(() => /^Frame saved/.test(document.querySelector('#tool-widget [role=status]').textContent), null, { timeout: 120000 });
      // Two jumps, of which the browser reports no picture. 300 ms after the last one it counts as unchanged.
      const waited = await page.evaluate(async () => {
        const video = document.querySelector('#tool-widget video'), line = document.querySelector('#tool-widget [role=status]');
        const jump = () => { video.dispatchEvent(new Event('seeking')); video.dispatchEvent(new Event('seeked')); };
        jump();
        await new Promise((done) => setTimeout(done, 200));
        jump();
        const from = performance.now();
        const begun = new Promise((done) => new MutationObserver(() => { if (line.textContent.startsWith('Grabbing')) done(performance.now() - from); }).observe(line, { childList: true, characterData: true, subtree: true }));
        document.querySelector('[data-export-frame]').click();
        return begun;
      });
      assert.ok(waited > 290, `The frame was taken ${Math.round(waited)} ms after the second jump`);
    },
  },
];
