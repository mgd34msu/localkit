// Video Studio: files of a restored timeline, presses right after typing, subtitles of each project, files that are still
// being read when another project starts. And GIF files that state a size nobody can show.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolCommand } from '../fixtures.mjs';
import { noMkv } from '../other-browsers.mjs';

const timeout = 170000;
let folder;
const made = new Map();
const file = (name, make) => {
  if (!folder) {
    folder = mkdtempSync(join(tmpdir(), 'localkit-leftovers-video-'));
    process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  }
  if (!made.has(name)) {
    made.set(name, join(folder, name));
    if (Array.isArray(make)) toolCommand('ffmpeg', ['-v', 'error', '-y', ...make, made.get(name)]);
    else writeFileSync(made.get(name), make);
  }
  return made.get(name);
};
const film = (color, sound = true) => file(color + '.mp4', ['-f', 'lavfi', '-i', `color=${color}:s=320x240:r=30:d=2`, ...(sound ? ['-f', 'lavfi', '-i', 'sine=440:d=2:r=48000', '-c:a', 'aac'] : []), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p']);
const cue = (number, from, to, text) => `${number}\n${from} --> ${to}\n${text}\n`;
const subtitles = () => file('hello.srt', cue(1, '00:00:00,000', '00:00:05,000', 'WWWWWWWW'));
const damaged = () => file('damaged.srt', [cue(1, '00:00:00,000', '00:00:01,000', 'WWWWWWWW'), cue(2, '00:00:0x,000', '00:00:03,000', 'lost')].join('\n'));

const H264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p'];
// Four seconds in which every picture carries its number as ten black or white bars, the lowest digit at the left.
const bars = Array.from({ length: 10 }, (_, i) => `drawbox=x=${i * 32}:y=0:w=32:h=180:color=white:t=fill:enable='mod(floor(n/${2 ** i}),2)'`).join();
const numbered = (name, rate, ...how) => file(name, ['-f', 'lavfi', '-i', `color=black:s=320x180:r=${rate}:d=4`, '-f', 'lavfi', '-i', 'sine=440:d=4:r=48000', '-vf', bars, ...how]);
const numbersIn = (path) => {
  const raw = toolCommand('ffmpeg', ['-v', 'error', '-i', path, '-vf', 'scale=320:180', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
  return Array.from({ length: raw.length / 57600 }, (_, f) => Array.from({ length: 10 }, (_, i) => (raw[f * 57600 + 90 * 320 + i * 32 + 16] > 128 ? 2 ** i : 0)).reduce((sum, value) => sum + value));
};

// ---- The page
const one = (page, selector) => page.locator('#tool-widget ' + selector).first();
const click = (page, selector) => one(page, selector).evaluate((node) => node.click());
const status = (page) => one(page, '[role=status]').textContent();
const says = (page, pattern) => page.waitForFunction((wanted) => new RegExp(wanted).test(document.querySelector('#tool-widget [role=status]')?.textContent), pattern.source);
const card = (page, name) => page.locator('.clip-card', { hasText: name });
const cards = (page) => page.evaluate(() => [...document.querySelectorAll('.clip-card')].map((node) => node.querySelector('strong').textContent + (node.querySelector('img') ? ' shown' : '')));
const add = async (page, ...files) => {
  const before = await page.locator('.clip-card').count();
  await one(page, '[data-add-clips]').setInputFiles(files);
  await page.waitForFunction((count) => document.querySelectorAll('.clip-card').length === count && /^Added/.test(document.querySelector('#tool-widget [role=status]').textContent), before + files.length);
};
const pictured = (page, count) => page.waitForFunction((wanted) => document.querySelectorAll('.clip-card').length === wanted && document.querySelectorAll('.clip-card img').length === wanted, count);
const saved = (page, clips, format) => page.waitForFunction(([count, name]) => {
  const state = JSON.parse(localStorage.getItem('localkit:autosave-video') || 'null');
  return state?.clips?.length === count && (!name || state.fields.format === name);
}, [clips, format]);
// Whether the selected clip can be played, or why not.
const plays = (page) => page.evaluate(() => new Promise((resolve) => {
  const video = document.querySelector('[data-preview]'), look = () => (video.error ? resolve(video.error.message) : video.readyState >= 2 ? resolve(true) : setTimeout(look, 50));
  look();
}));
// The number of the picture in the preview.
const numberShown = async (page) => {
  await page.waitForFunction(() => { const video = document.querySelector('[data-preview]'); return video.readyState >= 2 && !video.seeking; });
  await page.waitForTimeout(150);
  return page.evaluate(() => (window.numberShown = () => {
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
    [canvas.width, canvas.height] = [320, 180];
    context.drawImage(document.querySelector('[data-preview]'), 0, 0, 320, 180);
    return Array.from({ length: 10 }, (_, i) => (context.getImageData(i * 32 + 16, 90, 1, 1).data[0] > 128 ? 2 ** i : 0)).reduce((sum, value) => sum + value);
  })());
};
const seek = (page, at) => page.evaluate((time) => { document.querySelector('[data-preview]').currentTime = time; }, at);
const put = (page, name, value) => one(page, `[data-${name}]`).evaluate((node, text) => { node.value = text; node.dispatchEvent(new Event('change', { bubbles: true })); }, String(value));
const subtitleField = (page) => one(page, '[data-sub-file]').evaluate((node) => [...node.files].map((shown) => shown.name).join());
const create = async (page, name) => {
  await one(page, '[data-create-name]').evaluate((node, value) => { node.value = value; }, name);
  await click(page, '[data-create-go]');
};
const openEarlier = async (page, name) => {
  await page.locator('.earlier-projects .text-button', { hasText: name }).first().click();
  await says(page, /^Restored/);
};
// Exports or saves a frame and returns the message for it and how many bright pixels the letters have.
const make = async (page, button) => {
  await page.evaluate(() => { document.querySelector('[data-export-status]').textContent = ''; });
  await click(page, button);
  await page.waitForFunction(() => /^(Exported|Export failed|Frame saved|Frame grab failed)/.test(document.querySelector('[data-export-status]').textContent), null, { timeout: 120000 });
  const message = await one(page, '[data-export-status]').textContent();
  const link = one(page, '[data-export-link] a'), data = (await link.count()) && (await link.evaluate(async (node) => { const bytes = new Uint8Array(await (await fetch(node.href)).arrayBuffer()); return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')); }));
  if (!data) return { message };
  const path = file(`${made.size}.${button.includes('frame') ? 'png' : 'mp4'}`, Buffer.from(data, 'base64'));
  if (button.includes('audio')) return { message, path };
  const pixels = toolCommand('ffmpeg', ['-v', 'error', '-i', path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
  return { message, path, letters: pixels.filter((value) => value > 200).length };
};
const enter = async (open, options) => {
  const session = await open(options);
  await session.openTool('video-suite');
  session.page.setDefaultTimeout(60000);
  return session;
};

const list = [
  ...[false, true].map((plainHttp) => ({
    name: `all clips of a restored timeline have pictures, and play after Clear timeline and Undo, ${plainHttp ? 'over plain HTTP' : 'on localhost'}`,
    async run({ open }) {
      const { page } = await enter(open, { plainHttp });
      const names = ['1. red.mp4 shown', '2. green.mp4 shown', '3. blue.mp4 shown'];
      await add(page, film('red'), film('green', false), film('blue'));
      await saved(page, 3);
      await page.reload();
      await pictured(page, 3);
      assert.deepEqual(await cards(page), names);
      await click(page, '[data-menu-action=clear]');
      await saved(page, 0);
      // The next save begins when the one before has deleted the files that nothing needs.
      await one(page, '[data-format]').evaluate((node) => { node.value = 'mkv'; node.dispatchEvent(new Event('change', { bubbles: true })); });
      await saved(page, 0, 'mkv');
      // The format is one step, the cleared timeline the one before.
      await click(page, '[data-menu-action=undo]');
      await click(page, '[data-menu-action=undo]');
      await pictured(page, 3);
      for (const name of ['red', 'green', 'blue']) {
        await card(page, name).click();
        assert.equal(await plays(page), true, name);
      }
      await saved(page, 3);
      await page.reload();
      await pictured(page, 3);
      assert.deepEqual(await cards(page), names);
      // An earlier project shows all pictures as well.
      await create(page, 'Next');
      await page.waitForSelector('.earlier-projects .text-button');
      await openEarlier(page, 'red.mp4');
      await pictured(page, 3);
      assert.deepEqual(await cards(page), names);
    },
  })),
  {
    name: 'after typing in a field of a clip, the first click selects another card, and a card can be dragged',
    async run({ open }) {
      const { page } = await enter(open, { viewport: { width: 1400, height: 1500 } });
      await add(page, film('red'), film('blue'));
      const chosen = () => page.locator('.clip-card.is-active strong').textContent();
      for (const [tool, field, value, wanted] of [
        ['select', 'trim-start', '0.5', 0.5], ['select', 'trim-end', '1.5', 1.5], ['transform', 'speed', '2', 2], ['transform', 'volume', '50', 50],
        ['transform', 'fade-in', '0.2', 0.2], ['transform', 'fade-out', '0.3', 0.3], ['text', 'overlay-text', 'Hi', 'Hi'], ['text', 'overlay-size', '60', 60],
      ]) {
        await card(page, 'red').click();
        await click(page, `[data-video-tool=${tool}]`);
        const before = await one(page, `[data-${field}]`).inputValue();
        await one(page, `[data-${field}]`).click();
        await page.keyboard.press('Control+a');
        await page.keyboard.type(value);
        const box = await card(page, 'blue').boundingBox();
        await page.mouse.click(box.x + box.width / 2, box.y + 30);
        assert.equal(await chosen(), '2. blue.mp4', field);
        // The value belongs to the clip that was selected while it was typed.
        assert.notEqual(await one(page, `[data-${field}]`).inputValue(), value, field);
        await card(page, 'red').click();
        assert.equal(await one(page, `[data-${field}]`).inputValue(), String(wanted), `${field}, before ${before}`);
      }
      await click(page, '[data-video-tool=transform]');
      await one(page, '[data-volume]').click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('70');
      await card(page, 'red').dragTo(card(page, 'blue'));
      await says(page, /^Moved clip/);
      assert.deepEqual((await cards(page)).map((name) => name.replace(' shown', '')), ['1. blue.mp4', '2. red.mp4']);
      assert.equal(await one(page, '[data-volume]').inputValue(), '70');
    },
  },
  {
    name: 'dragging selected text of the empty timeline does nothing',
    async run({ open }) {
      const { page } = await enter(open), errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const line = one(page, '[data-timeline] p');
      await line.scrollIntoViewIfNeeded();
      await line.selectText();
      const box = await line.boundingBox();
      await page.evaluate(() => { window.drags = 0; document.addEventListener('dragstart', () => { window.drags++; }); });
      await page.mouse.move(box.x + 30, box.y + box.height / 2);
      await page.mouse.down();
      // Safari drags text only after the button was held for a moment.
      await page.waitForTimeout(700);
      await page.mouse.move(box.x + 60, box.y + 5, { steps: 5 });
      await page.mouse.move(box.x + 90, box.y - 60, { steps: 5 });
      await page.mouse.up();
      assert.deepEqual([await page.evaluate(() => window.drags), errors], [1, []]);
    },
  },
  {
    name: 'the subtitle field names the subtitles of the open project, and a new project starts without any',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, film('red', false));
      await saved(page, 1);
      await create(page, 'Second');
      await add(page, film('black', false));
      await one(page, '[data-sub-file]').setInputFiles(subtitles());
      await says(page, /^Subtitles loaded: hello\.srt\. Tick Burn subtitles/);
      await one(page, '[data-burn-subs]').evaluate((node) => node.click());
      await page.waitForFunction(() => Object.keys(localStorage).some((key) => /autosave-video/.test(key) && /"burnSubs":true/.test(localStorage[key])));
      await page.reload();
      await says(page, /^Restored/);
      assert.equal(await subtitleField(page), 'hello.srt');
      assert.ok((await make(page, '[data-export-frame]')).letters > 100);
      // The earlier project has none, and says so when they are wanted.
      await openEarlier(page, 'red.mp4');
      assert.deepEqual([await subtitleField(page), await one(page, '[data-burn-subs]').isChecked()], ['', false]);
      await one(page, '[data-burn-subs]').evaluate((node) => node.click());
      assert.equal(await status(page), 'Burn subtitles is on, but no subtitle file is loaded.');
      const bare = await make(page, '[data-export-frame]');
      assert.deepEqual({ message: bare.message, letters: bare.letters }, { message: 'Frame saved at 0:00.0. Burn subtitles is on, but no subtitle file is loaded.', letters: 0 });
      await openEarlier(page, 'Second');
      assert.deepEqual([await subtitleField(page), await one(page, '[data-burn-subs]').isChecked()], ['hello.srt', true]);
      await create(page, 'Third');
      assert.deepEqual([await subtitleField(page), await one(page, '[data-burn-subs]').isChecked()], ['', false]);
      await add(page, film('black', false));
      const last = await make(page, '[data-export-frame]');
      assert.deepEqual([last.message, last.letters], ['Frame saved at 0:00.0.', 0]);
    },
  },
  {
    name: 'subtitles that are left out are named when the file is loaded and after the export; ASS files can be chosen',
    async run({ open }) {
      const { page } = await enter(open);
      assert.equal(await one(page, '[data-sub-file]').getAttribute('accept'), '.srt,.vtt,.ass');
      assert.match(await one(page, 'label:has([data-sub-file])').textContent(), /\.srt, \.vtt, \.ass/);
      await add(page, film('black', false));
      const lost = 'Left out 1 cue whose times could not be read.';
      await one(page, '[data-sub-file]').setInputFiles(damaged());
      await says(page, /^Subtitles loaded: damaged\.srt\..* Left out 1 cue whose times could not be read\.$/);
      await click(page, '[data-menu-action=burn-subs]');
      assert.equal(await status(page), 'Subtitles will burn in on export.');
      const film1 = await make(page, '[data-export2]');
      assert.ok(film1.letters > 100 && film1.message.endsWith(' KB, 30 pictures per second). ' + lost), film1.message);
      assert.equal(await status(page), 'Export ready: video-studio.mp4. ' + lost);
      await one(page, '[data-sub-file]').setInputFiles(file('plain.srt', 'no cues in here'));
      await says(page, /^No subtitle cues were found in plain\.srt\. Choose an SRT, VTT or ASS file/);
      await one(page, '[data-sub-file]').setInputFiles(file('styled.ass', '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:05.00,Default,,0,0,0,,WWWWWWWW\n'));
      const film2 = await make(page, '[data-export-frame]');
      assert.ok(film2.letters > 100 && film2.message === 'Frame saved at 0:00.0.', JSON.stringify(film2));
    },
  },
  {
    name: 'files that are still being read when another project starts do not get into it',
    async run({ open }) {
      const { page } = await enter(open);
      // Reading a file waits until `gate` is open.
      await page.evaluate(() => {
        const { set, get } = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'onloadedmetadata');
        Object.defineProperty(HTMLMediaElement.prototype, 'onloadedmetadata', { get, set(react) { set.call(this, react && (async (event) => { await window.gate; react.call(this, event); })); } });
      });
      const hold = () => page.evaluate(() => { window.gate = new Promise((resolve) => { window.release = resolve; }); });
      await add(page, film('red'));
      await saved(page, 1);
      await hold();
      await one(page, '[data-add-clips]').setInputFiles([film('green', false), film('blue')]);
      await create(page, 'Fresh');
      await page.evaluate(() => window.release());
      assert.equal(await status(page), 'Created project "Fresh". Add clips to the timeline. Not added, because they were still being read: green.mp4, blue.mp4. Add them again.');
      // Reading goes on in the new project, in the order in which the files were chosen.
      await one(page, '[data-add-clips]').setInputFiles([film('black', false), film('green', false)]);
      await one(page, '[data-add-clips]').setInputFiles(film('blue'));
      await says(page, /^Added 1 clip — timeline 0:06\./);
      const names = async () => (await cards(page)).map((name) => name.replace(' shown', ''));
      assert.deepEqual(await names(), ['1. black.mp4', '2. green.mp4', '3. blue.mp4']);
      // Files that were chosen together are one step for Undo.
      await click(page, '[data-menu-action=undo]');
      assert.deepEqual(await names(), ['1. black.mp4', '2. green.mp4']);
      await click(page, '[data-menu-action=undo]');
      assert.deepEqual(await names(), []);
      await click(page, '[data-menu-action=redo]');
      await hold();
      await one(page, '[data-add-clips]').setInputFiles(film('blue'));
      await openEarlier(page, 'red.mp4');
      await page.evaluate(() => window.release());
      assert.match(await status(page), /Not added, because it was still being read: blue\.mp4\. Add it again\.$/);
      assert.deepEqual(await names(), ['1. red.mp4']);
    },
  },
  {
    name: 'a value being typed stays while more clips arrive',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, film('red'));
      await one(page, '[data-trim-end]').click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('1.5');
      await one(page, '[data-add-clips]').evaluate((input) => { window.input = input; });
      // Choosing files without leaving the field.
      await page.evaluate(async (bytes) => {
        const files = new DataTransfer();
        files.items.add(new File([Uint8Array.from(atob(bytes), (char) => char.charCodeAt(0))], 'more.mp4', { type: 'video/mp4' }));
        window.input.files = files.files;
        window.input.dispatchEvent(new Event('change', { bubbles: true }));
      }, readFileSync(film('blue')).toString('base64'));
      await page.waitForFunction(() => document.querySelectorAll('.clip-card').length === 2);
      assert.equal(await one(page, '[data-trim-end]').inputValue(), '1.5');
      await page.keyboard.press('Tab');
      await page.waitForFunction(() => /^0:01\.5/.test(document.querySelector('.clip-card small').textContent));
    },
  },
  ...[false, true].map((later) => ({
    name: `trims, saved frames and exports have the pictures of the preview, ${later ? 'in files whose times start at 10 seconds' : 'in MKV, WebM and MP4 files'}`,
    timeout: 280000,
    async run({ open }) {
      const { page } = await enter(open), mp4 = numbered('thirty.mp4', 30, ...H264, '-c:a', 'aac');
      for (const [path, length, from, to] of later ? [
        // Cut out of a recording: the pictures begin at the 10th second. Not every browser counts from there.
        ...noMkv ? [] : [[file('later.mkv', ['-copyts', '-i', mp4, '-c', 'copy', '-output_ts_offset', '10']), '0:04', 1, 2]],
        [file('later.mp4', ['-copyts', '-i', mp4, '-c', 'copy', '-output_ts_offset', '10']), '0:04', 1, 2],
      ] : [
        [numbered(noMkv ? 'sound.mp4' : 'sound.mkv', 25, ...H264, '-bf', '3', '-c:a', 'aac'), '0:04', 2.4, 3.4],
        [numbered('fast.webm', 50, '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-c:a', 'libopus'), '0:04', 1, 2],
        [mp4, '0:04', 1.51, 2.5],
      ]) {
        const name = path.split('/').at(-1);
        await create(page, name);
        await put(page, 'resolution', 'orig');
        await add(page, path);
        assert.ok((await one(page, '.clip-card small').textContent()).startsWith(length + ' '), name);
        const begin = Math.round(Number(await one(page, '[data-trim-start]').inputValue())), start = begin + from, end = begin + to;
        const whole = numbersIn((await make(page, '[data-export2]')).path);
        assert.deepEqual([whole.at(0), whole.at(-1)], [0, name.startsWith('sound.') ? 99 : name === 'fast.webm' ? 199 : 119], name);
        await put(page, 'trim-start', start);
        await put(page, 'trim-end', end);
        const first = await numberShown(page), made = numbersIn((await make(page, '[data-export2]')).path);
        assert.equal(made[0], first, name + ' export');
        assert.deepEqual(made, made.map((_, i) => first + i), name + ' export');
        for (const at of [1.334, 0.77]) {
          await seek(page, start - 1 + at);
          assert.equal(numbersIn((await make(page, '[data-export-frame]')).path)[0], await numberShown(page), `${name} at ${at}`);
        }
      }
    },
  })),
  {
    name: 'a clip that ends early is named with the place, after the export and while it plays, and the next clip follows',
    async run({ open }) {
      const { page } = await enter(open);
      const half = (name, ...how) => { const all = readFileSync(numbered('whole-' + name, 30, ...H264, '-g', '30', '-c:a', 'aac', ...how)); return file(name, all.subarray(0, all.length / 2)); };
      const cut = half('cut.mp4', '-movflags', '+faststart'), torn = noMkv ? half('torn.mp4', '-movflags', '+faststart') : half('torn.mkv');
      await add(page, cut, film('red'), torn, film('blue'));
      const { message } = await make(page, '[data-export2]');
      for (const name of ['cut.mp4', 'torn.mk?[v4p]+']) assert.match(message, new RegExp(`"${name}" ends at 0:0[12]\\.\\d, although it states 0:04, so the rest of the clip is a still picture without sound\\. The file may be damaged or incomplete\\.`));
      assert.doesNotMatch(message, /red|blue/);
      assert.match(await status(page), /^Export ready: video-studio\.mp4\. "cut\.mp4" ends at/);
      assert.match((await make(page, '[data-export-audio]')).message, /"cut\.mp4" ends at 0:0[12]\.\d, although it states 0:04, so the rest of the clip is silent\./);
      // The part that is there gives no message.
      await put(page, 'trim-end', 1);
      assert.doesNotMatch((await make(page, '[data-export2]')).message, /cut\.mp4/);
      await click(page, '[data-menu-action=undo]');
      await page.evaluate(() => { const line = document.querySelector('.video-studio > [role=status]'), seen = window.seen = []; new MutationObserver(() => seen.push(line.textContent)).observe(line, { childList: true }); });
      await card(page, 'cut').click();
      await click(page, '[data-play]');
      await page.waitForFunction(() => document.querySelector('.clip-card.is-active strong').textContent === '4. blue.mp4' && document.querySelector('[data-play]').textContent === 'Play');
      const seen = (await page.evaluate(() => window.seen)).join('\n');
      assert.match(seen, /"cut\.mp4" (?:stops|ends) at 0:0[12]\.\d/);
      assert.match(seen, /"torn\.mk?[v4p]+" (?:stops|ends) at 0:0[12]\.\d/);
      // The damaged clip can be used again.
      await card(page, 'cut').click();
      assert.equal(await plays(page), true);
    },
  },
  {
    name: 'an export has the frame rate of the clips, or the one that was chosen, and names it',
    async run({ open }) {
      const { page } = await enter(open), sixty = numbered('sixty.mp4', 60, ...H264, '-c:a', 'aac'), cinema = numbered('cinema.mp4', 24, ...H264, '-c:a', 'aac');
      await add(page, cinema);
      const slow = await make(page, '[data-export2]');
      assert.match(slow.message, /KB, 24 pictures per second\)\.$/);
      assert.deepEqual(numbersIn(slow.path), Array.from({ length: 96 }, (_, i) => i));
      await add(page, sixty);
      await click(page, '[data-clip-right]');
      await one(page, '[data-timeline] .is-active').press('Delete');
      await put(page, 'trim-start', 1);
      const fast = await make(page, '[data-export2]');
      assert.match(fast.message, /, 60 pictures per second\)/);
      assert.deepEqual(numbersIn(fast.path), Array.from({ length: 180 }, (_, i) => i + 60));
      await put(page, 'fps', '30');
      assert.deepEqual(numbersIn((await make(page, '[data-export2]')).path), Array.from({ length: 90 }, (_, i) => 60 + 2 * i));
      // A setting is a step for Undo.
      await click(page, '[data-menu-action=undo]');
      assert.equal(await one(page, '[data-fps]').inputValue(), 'auto');
      await put(page, 'format', 'gif');
      assert.match((await make(page, '[data-export2]')).message, /, 30 pictures per second\)/);
    },
  },
  {
    name: 'one press of Next frame or Previous frame is one picture, at every frame rate',
    async run({ open }) {
      const { page } = await enter(open), press = async (name) => {
        const before = await numberShown(page);
        await one(page, `[data-frame-${name}]`).press('Enter');
        await page.waitForFunction((old) => window.numberShown() !== old, before).catch(() => {});
        await page.waitForTimeout(100);
        return numberShown(page);
      };
      for (const [path, name] of [[numbered('sixty.mp4', 60, ...H264, '-c:a', 'aac'), 'sixty'], [numbered('cinema.mp4', 24, ...H264, '-c:a', 'aac'), 'cinema'], [numbered('fifteen.webm', 15, '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-an'), 'fifteen']]) {
        await create(page, name);
        await put(page, 'resolution', 'orig');
        await add(page, path);
        await page.waitForFunction(() => document.querySelector('[data-preview]').readyState >= 2);
        const numbers = [];
        for (let i = 0; i < 8; i++) numbers.push(await press('fwd'));
        for (let i = 0; i < 3; i++) numbers.push(await press('back'));
        assert.deepEqual(numbers, [1, 2, 3, 4, 5, 6, 7, 8, 7, 6, 5], name);
        // Trims at the playhead begin with this picture.
        await click(page, '[data-trim-set-start]');
        assert.equal(numbersIn((await make(page, '[data-export2]')).path)[0], 5, name);
      }
    },
  },
  ...['mp4', 'gif'].map((format) => ({
    name: `the progress of an export as ${format.toUpperCase()} never goes back`,
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, file('moving.mp4', ['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=20', '-f', 'lavfi', '-i', 'sine=440:d=20', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac']));
      await put(page, 'format', format);
      await page.evaluate(() => {
        const [line, bar] = ['[data-export-status]', '[data-export-progress]'].map((selector) => document.querySelector(selector));
        window.steps = [];
        new MutationObserver(() => window.steps.push([line.textContent, bar.value])).observe(line, { childList: true, characterData: true, subtree: true });
      });
      await make(page, '[data-export2]');
      const steps = await page.evaluate(() => window.steps), said = JSON.stringify(steps);
      const shares = steps.map(([text]) => Number(/^Processing media… (\d+)%/.exec(text)?.[1])).filter((share) => share >= 0);
      assert.ok(shares.length && shares.every((share, i) => !i || share >= shares[i - 1]), said);
      assert.ok(steps.every(([, value], i) => !i || value >= steps[i - 1][1]), said);
      // The engine is loaded by then, and it cannot tell how far it is with the colors.
      assert.ok(steps.some(([text]) => text === 'Processing media…'), said);
      if (format === 'gif') assert.match(steps[steps.findIndex(([text]) => text === 'Choosing the colors…') + 1][0], /^Processing media… (?:\d|[1-7]\d)%/, said);
    },
  })),
  {
    name: 'why an export or a saved frame failed is said in the line at the top, and a stopped export does not stay there',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, film('red'));
      await one(page, '[data-sub-file]').setInputFiles(file('garbage.srt', 'garbage'));
      await says(page, /^No subtitle cues/);
      await click(page, '[data-burn-subs]');
      const reason = 'The subtitle file could not be read. Choose an SRT, VTT or ASS file.';
      await click(page, '[data-menu-action=export]');
      await says(page, /failed/);
      assert.equal(await status(page), 'Export failed: ' + reason);
      assert.equal(await one(page, '[data-export-progress]').evaluate((node) => node.hidden), true);
      await click(page, '[data-menu-action=frame]');
      await says(page, /^Frame/);
      assert.equal(await status(page), 'Frame grab failed: ' + reason);
      await click(page, '[data-burn-subs]');
      await click(page, '[data-menu-action=frame]');
      await says(page, /^Frame saved/);
      assert.equal(await status(page), 'Frame saved at 0:00.0.');
      // Saving a frame ends an export that is running.
      await add(page, file('long.mp4', ['-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=40', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p']));
      await click(page, '[data-menu-action=export]');
      await says(page, /%|^Processing/);
      await click(page, '[data-menu-action=frame]');
      await says(page, /^Frame saved/);
      assert.equal(await status(page), 'Frame saved at 0:00.0. The export was stopped.');
      await page.waitForTimeout(2500);
      assert.equal(await status(page), 'Frame saved at 0:00.0. The export was stopped.');
      assert.equal(await one(page, '[data-export-stop]').isVisible(), false);
    },
  },
  {
    name: 'fades last as long as entered at every speed, and those of projects saved before stay as they were',
    async run({ open }) {
      const { page } = await enter(open), tone = file('tone.mp4', ['-f', 'lavfi', '-i', 'color=red:s=320x240:r=30:d=8', '-f', 'lavfi', '-i', 'sine=440:d=8:r=48000', ...H264, '-c:a', 'aac']);
      await add(page, tone);
      await put(page, 'speed', 4);
      await put(page, 'fade-in', 1);
      const { path } = await make(page, '[data-export-audio]');
      const pcm = toolCommand('ffmpeg', ['-v', 'error', '-i', path, '-ac', '1', '-ar', '8000', '-f', 's16le', '-']), sound = new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.length));
      const peak = (at) => Math.max(...sound.subarray(at * 8000, (at + 0.04) * 8000)), full = peak(1.4);
      for (const at of [0.25, 0.5, 0.75]) assert.ok(Math.abs(peak(at) / full - at) < 0.08, `${at}: ${peak(at) / full}`);
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:autosave-video') || '{}').clips?.[0].fadeIn === 1);
      await page.evaluate(() => { const state = JSON.parse(localStorage.getItem('localkit:autosave-video')); delete state.fadesAsHeard; delete state.fields.fps; sessionStorage.old = JSON.stringify(state); });
      // The page saves once more when it is left.
      await page.addInitScript(() => { if (sessionStorage.old) { localStorage.setItem('localkit:autosave-video', sessionStorage.old); delete sessionStorage.old; } });
      await page.reload();
      await says(page, /^Restored/);
      assert.deepEqual([await one(page, '[data-fade-in]').inputValue(), await one(page, '[data-fps]').inputValue()], ['0.25', 'auto']);
      // Saved again they are not converted a second time.
      await put(page, 'volume', 90);
      await page.waitForFunction(() => { const state = JSON.parse(localStorage.getItem('localkit:autosave-video') || '{}'); return state.fadesAsHeard && state.clips[0].volume === 0.9; });
      await page.reload();
      await says(page, /^Restored/);
      assert.equal(await one(page, '[data-fade-in]').inputValue(), '0.25');
    },
  },
  {
    name: 'files that cannot be added are described as what they are: empty, no video, or for Video Converter',
    async run({ open }) {
      const { page } = await enter(open);
      await one(page, '[data-add-clips]').setInputFiles([file('empty.mp4', ''), file('words.mp4', 'one line of text'), file('cover.png', ['-f', 'lavfi', '-i', 'color=red:s=64x64', '-frames:v', '1'])]);
      await says(page, /^Could not/);
      assert.equal(await status(page), 'Could not read empty.mp4. The file is empty. Could not read words.mp4. It is no video, or it is damaged. Could not read cover.png. This browser cannot play it. Convert it with Video Converter first.');
    },
  },
  {
    name: '1080p is 1080 × 1920 for a project that stands upright, and a new project starts with its own settings',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, film('red'));
      for (const [name, value] of [['format', 'webm'], ['crf', '40'], ['fps', '60']]) await put(page, name, value);
      await make(page, '[data-export2]');
      assert.equal(await one(page, '[data-export-result] a').count(), 1);
      await click(page, '[data-create-open]');
      await click(page, '[data-project-preset^="9x16"]');
      assert.equal(await one(page, '[data-create-summary]').textContent(), '9:16 at 1080p (1080 × 1920)');
      await create(page, 'Upright');
      assert.deepEqual(await page.evaluate(() => ['format', 'crf', 'fps'].map((name) => document.querySelector(`[data-${name}]`).value)), ['mp4', '23', 'auto']);
      assert.equal(await one(page, '[data-export-result] a').count(), 0);
      await add(page, film('blue'));
      const { path } = await make(page, '[data-export2]');
      assert.equal(toolCommand('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', path]).toString().trim(), '1080,1920');
    },
  },
  {
    name: 'crop and overlay text are placed with the keyboard alone, also on a phone',
    async run({ open }) {
      for (const viewport of [{ width: 1300, height: 1000 }, { width: 390, height: 844 }]) {
        const { page } = await enter(open, { viewport });
        await add(page, film('red'));
        const enterValue = async (name, value) => {
          await one(page, `[data-${name}]`).focus();
          await page.keyboard.press('Control+a');
          await page.keyboard.type(String(value));
          await page.keyboard.press('Tab');
        };
        const crop = () => page.evaluate(() => ['x', 'y', 'w', 'h'].map((side) => Number(document.querySelector(`[data-crop-${side}]`).value)));
        await one(page, '[data-video-tool=crop]').press('Enter');
        await one(page, '[data-crop-aspect]').selectOption('1:1');
        assert.equal(await one(page, '[data-crop-info]').textContent(), 'Crop 13%,0% → 88%,100%');
        assert.deepEqual(await crop(), [12.5, 0, 75, 100]);
        await enterValue('crop-w', 37.5);
        await enterValue('crop-x', 40);
        assert.deepEqual(await crop(), [40, 0, 37.5, 50]);
        await one(page, '[data-crop-aspect]').selectOption('');
        await enterValue('crop-h', 100);
        assert.match(await one(page, '[data-project-info]').textContent(), /Export size 120 × 240\./);
        await enterValue('crop-x', 90);
        assert.deepEqual(await crop(), [90, 0, 10, 100]);
        await click(page, '[data-menu-action=undo]');
        assert.deepEqual(await crop(), [40, 0, 37.5, 100]);
        await click(page, '[data-clear-crop]');
        assert.deepEqual(await crop(), [0, 0, 100, 100]);
        await one(page, '[data-video-tool=text]').press('Enter');
        assert.equal(await one(page, '[data-text-x]').isDisabled(), true);
        await enterValue('overlay-text', 'Hi');
        const place = () => page.evaluate(() => { const [box, stage] = ['[data-text-marker]', '[data-stage]'].map((name) => document.querySelector(name).getBoundingClientRect()); return [(box.x + box.width / 2 - stage.x) / stage.width, (box.y + box.height / 2 - stage.y) / stage.height].map((share) => Math.round(share * 100)); });
        assert.deepEqual(await place(), [50, 85]);
        await enterValue('text-x', 20);
        await enterValue('text-y', 30);
        assert.deepEqual(await place(), [20, 30]);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      }
    },
  },
  {
    tool: 'subtitle-burner',
    name: 'a long run of signs without spaces is broken into lines, with and without Intl.Segmenter',
    async run({ open }) {
      const long = file('notes.srt', cue(1, '00:00:00,000', '00:00:05,000', '\u266a'.repeat(80))), black = file('wide.mp4', ['-f', 'lavfi', '-i', 'color=black:s=640x360:r=10:d=1', ...H264]);
      for (const without of [false, true]) {
        const session = await open(without ? { init: () => { delete Intl.Segmenter; } } : {});
        const result = await session.runTool('subtitle-burner', { files: black, subs: long, format: 'MP4' }, { timeout: 120000 });
        assert.equal(result.error, undefined);
        const path = file(`notes-${without}.mp4`, result.files[0].bytes);
        const gray = toolCommand('ffmpeg', ['-v', 'error', '-i', path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
        const columns = [], rows = new Set();
        gray.forEach((value, i) => { if (value > 128) { columns.push(i % 640); rows.add(Math.floor(i / 640)); } });
        assert.ok(Math.min(...columns) > 5 && Math.max(...columns) < 635, `${without}: ${Math.min(...columns)} to ${Math.max(...columns)}`);
        const lines = [...rows].filter((row) => !rows.has(row - 1)).length;
        assert.ok(lines >= 2, `${without}: ${lines} lines`);
      }
    },
  },
  {
    tool: 'gif-editor',
    name: 'a GIF that states a size nobody can show is refused with that size, in Sticker Maker, GIF Frames and the GIF Editor',
    async run({ open }) {
      const gif = readFileSync(file('moving.gif', ['-f', 'lavfi', '-i', 'testsrc=s=64x64:r=4:d=1']));
      gif.writeUInt16LE(65535, 6);
      gif.writeUInt16LE(65535, 8);
      const huge = file('huge.gif', gif), wanted = 'This GIF file states a size of 65535 × 65535 pixels. Up to 16,384 pixels per side and 64 megapixels can be opened.';
      const session = await open();
      assert.equal((await session.runTool('sticker-maker', { files: huge }, { timeout: 120000 })).error, wanted);
      assert.equal((await session.runTool('gif-frames', { files: huge })).error, wanted);
      const page = await session.openTool('gif-editor');
      await one(page, '[data-gif-file]').setInputFiles(huge);
      await says(page, /^Could not extract/);
      assert.equal(await status(page), 'Could not extract frames from that GIF. ' + wanted);
      await one(page, '[data-gif-file]').setInputFiles(file('note.gif', 'just text'));
      await says(page, /^Could not extract.*damaged or not in a format/);
    },
  },
];
export const checks = list.map((check) => ({ tool: 'video-suite', timeout, ...check }));
