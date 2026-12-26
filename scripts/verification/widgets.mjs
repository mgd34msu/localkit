// One real use of every tool without a form: act on it like a person, then compare what it shows, plays and saves.
// The Studios have theirs in checks/studio-*.mjs, marked with flow: true. Each runs in a fresh browser profile.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dragOn, exportedFile } from './browser.mjs';
import { areas, near } from './compare.mjs';
import { damagedFile } from './damage.mjs';
import { BarcodeFormat, decodeCode } from './downloads.mjs';
import { seenWithProtanopia } from './exact/images.mjs';
import { imageDimensions, pixelData, pixelOf } from './images.mjs';
import { pcm, pictures, sameFilm, verifyMedia } from './media.mjs';
import { engine } from './other-browsers.mjs';
import { leave } from './studio.mjs';

// Notes every tone with its frequency, and measures what reaches the loudspeaker.
function listen() {
  const heard = (window.heard = { tones: [], times: [], meters: [], players: [] });
  const { start } = OscillatorNode.prototype;
  OscillatorNode.prototype.start = function (...args) {
    heard.tones.push(this.frequency.value);
    heard.times.push(args[0]);
    return start.apply(this, args);
  };
  const { connect } = AudioNode.prototype;
  AudioNode.prototype.connect = function (target, ...rest) {
    if (target instanceof AudioDestinationNode && this.context instanceof AudioContext) {
      const meter = new AnalyserNode(this.context, { fftSize: 4096 });
      connect.call(this, meter);
      heard.meters.push(meter);
    }
    return connect.call(this, target, ...rest);
  };
  window.Audio = class extends Audio {
    constructor(...args) {
      super(...args);
      heard.players.push(this);
    }
  };
}

const noon = new Date('2026-03-10T12:00:00Z');
// The clock of the page stands still one minute after noon. t.wait(ms) lets time pass at once, and t.jump(ms) is for days.
const timed = (run, options = {}) => ({ time: noon, ...options, run });
// For tools that name the day. The browser has the time zone of this process.
const onTheTenth = { time: new Date(2026, 2, 10, 12) };

const countdown = timed(async (t) => {
  await t.fill('input', '5');
  await t.click('[data-start]');
  await t.wait(90000);
  assert.equal(await t.text('.clock-face'), '00:03:30');
  await t.click('[data-pause]');
  await t.wait(60000);
  assert.equal(await t.text('.clock-face'), '00:03:30', 'Paused');
  await t.click('[data-start]');
  await t.wait(211000);
  assert.equal(await t.text('[role=status]'), 'Time’s up.');
  assert.ok((await t.tones()).includes(880), 'A sound at the end');
  await t.click('[data-reset]');
  assert.deepEqual([await t.text('.clock-face'), await t.text('[role=status]')], ['00:05:00', '']);
});
// The made-up microphone of Chrome is silent in the emulator of Android, so a tone stands in for it there.
const tone = () => {
  const own = navigator.mediaDevices?.getUserMedia.bind(navigator.mediaDevices);
  if (!own) return;
  navigator.mediaDevices.getUserMedia = async (wanted) => {
    const microphone = await own(wanted), sound = new AudioContext(), source = sound.createOscillator(), end = sound.createMediaStreamDestination();
    microphone.getTracks().forEach((track) => track.stop());
    source.connect(end);
    source.start();
    await sound.resume();
    return end.stream;
  };
};
const recorder = {
  async run(t, { id, output, fixture }) {
    await t.click('[data-start]');
    // Browsers on phones give no page a picture of the screen.
    if (id === 'screen-recorder' && !(await t.page.evaluate(() => 'getDisplayMedia' in navigator.mediaDevices))) return t.until('[role=status]', /^This browser cannot record the screen\.$/);
    await t.page.waitForFunction(() => !document.querySelector('#tool-widget [data-stop]').disabled);
    if (id === 'webcam-photo') await t.page.waitForFunction(() => document.querySelector('#tool-widget video').videoWidth > 0);
    // The sample microphone beeps once in a second. On a busy computer the first beeps can be missing.
    else await t.page.waitForTimeout(id === 'voice-recorder' ? 3300 : 1300);
    await t.click('[data-stop]');
    await t.at('a[download]').waitFor();
    const file = await t.exported(() => t.click('a[download]'));
    await verifyMedia(id, [file], { output, fixture });
    const path = join(output, `widget-${id}-${file.name}`);
    await writeFile(path, file.bytes);
    if (id === 'voice-recorder') {
      const [samples] = pcm(path, 0, 3.3);
      return assert.ok(Math.max(...samples) > 0.02, 'The recording is silent');
    }
    const [frame] = pictures(path, 'null', 0);
    const [r, g, b] = [0, 1, 2].map((channel) => frame.filter((_, i) => i % 3 === channel).reduce((sum, value) => sum + value, 0) / (frame.length / 3));
    // The screen of the test shows one colour, the sample camera is green. The one of Safari shows a row of colours among others.
    if (id === 'screen-recorder') [r, g, b].forEach((value, i) => near(value, [0x14, 0x55, 0x77][i], 14, 'Colour of the screen'));
    else if (['safari', 'iphone'].includes(engine)) {
      const [part] = pictures(path, 'crop=160:90:22:300', 0), colours = [[255, 255, 255], [255, 255, 0], [0, 255, 255], [0, 128, 0], [255, 0, 255], [255, 0, 0], [0, 0, 255]];
      for (const [i, colour] of colours.entries()) {
        const at = 3 * (24 * 160 + Math.round(12 + 23.4 * i));
        colour.forEach((value, channel) => near(part[at + channel], value, id === 'webcam-photo' ? 4 : 32, `Colour ${i + 1} of the camera, channel ${channel + 1}`));
      }
    } else assert.ok(g > r + 40 && g > b + 40, `The camera picture is not green: ${r}, ${g}, ${b}`);
  },
};
const trimmer = (sample) => ({
  async run(t, { id, output, fixture }) {
    await t.at('[data-file]').setInputFiles(join(fixture, sample));
    await t.page.waitForFunction(
      () => !document.querySelector('#tool-widget [data-export]').disabled && document.querySelector('#tool-widget video')?.duration !== 0,
    );
    // From 0.2 to 1.2 seconds of two
    await t.slide('[data-start]', 0.1);
    await t.slide('[data-end]', 0.6);
    await t.click('[data-seek-start]');
    await t.click('[data-export]');
    await t.at('a[download]').waitFor({ timeout: 240000 });
    const file = await t.exported(() => t.click('a[download]'));
    await verifyMedia(id, [file], { output, fixture });
    const path = join(output, `widget-${id}-${file.name}`);
    await writeFile(path, file.bytes);
    if (sample.endsWith('.mp4')) await sameFilm(path, join(fixture, sample), 'trim=start=0.2:end=1.2,setpts=PTS-STARTPTS');
  },
});
// For what a page does a moment after a click, without a sign that says so
async function eventually(check) {
  for (const end = Date.now() + 30000; ; await new Promise((resolve) => setTimeout(resolve, 100)))
    try {
      return await check();
    } catch (error) {
      if (Date.now() > end) throw error;
    }
}
// Copying ends a moment after the click.
async function copied(t, wanted) {
  // Over plain HTTP a page of Safari cannot read the clipboard, but the Mac can.
  const isHidden = engine === 'safari' && !(await t.page.evaluate(() => Boolean(navigator.clipboard)));
  const read = async () => (isHidden ? execFileSync('pbpaste', { env: { ...process.env, LANG: 'en_US.UTF-8' } }).toString() : t.page.evaluate(() => navigator.clipboard.readText()));
  for (let i = 0; i < 600 && (await read()) !== wanted; i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(await read(), wanted);
}
const boxes = (t, selector) =>
  t.at(selector).evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()).map(({ left, top, width, height }) => ({ left, top, width, height })));

const flows = {
  timer: countdown,
  'countdown-timer': countdown,
  'pomodoro-timer': timed(async (t) => {
    await t.click('[data-start]');
    await t.wait(60000);
    assert.equal(await t.text('.clock-face'), '00:24:00');
    await t.wait(24 * 60000 + 200);
    assert.equal(await t.text('[role=status]'), 'Time’s up.');
    await t.click('[data-break]');
    assert.deepEqual([await t.text('.clock-face'), await t.text('[role=status]')], ['00:05:00', 'Break ready.']);
  }),
  stopwatch: timed(async (t) => {
    await t.click('[data-start]');
    await t.wait(83500);
    assert.equal(await t.text('.clock-face'), '00:01:23');
    await t.click('[data-lap]');
    await t.wait(10000);
    await t.click('[data-lap]');
    assert.deepEqual([await t.text('li >> nth=0'), await t.text('li >> nth=1')], ['00:01:23', '00:01:33']);
    await t.click('[data-reset]');
    assert.equal(await t.text('.clock-face'), '00:00:00');
    assert.equal(await t.at('li').count(), 0);
  }),
  metronome: {
    async run(t) {
      await t.fill('input', '240');
      assert.equal(await t.text('.clock-face'), '240 BPM');
      await t.click('[data-start]');
      // The beats are handed to the sound output in advance, four for every second.
      const times = await t.page.evaluate(() => window.heard.times);
      assert.ok(times.length > 8, `${times.length} beats`);
      times.slice(1).forEach((time, i) => near(time - times[i], 0.25, 1e-6, 'Seconds between two beats'));
      await t.click('[data-pause]');
      const planned = (await t.tones()).length;
      await t.page.waitForTimeout(1000);
      assert.equal((await t.tones()).length, planned, 'Silent after Pause');
    },
  },
  'tap-tempo': timed(async (t) => {
    for (let i = 0; i < 5; i++) {
      await t.click('[data-start]');
      await t.wait(480);
    }
    assert.deepEqual([await t.text('.clock-face'), await t.text('[role=status]')], ['125 BPM', '5 taps']);
    await t.click('[data-reset]');
    assert.equal(await t.text('.clock-face'), '— BPM');
  }),
  'interval-timer': timed(async (t) => {
    await t.fill('[data-work]', '20');
    await t.fill('[data-rest]', '10');
    await t.fill('[data-rounds]', '2');
    const shown = async () => [await t.text('.clock-face'), await t.text('[role=status]')];
    await t.click('[data-start]');
    assert.deepEqual(await shown(), ['Work 20s', 'Round 1 of 2']);
    await t.wait(20100);
    assert.deepEqual(await shown(), ['Rest 10s', 'Round 1 of 2']);
    await t.wait(10000);
    assert.deepEqual(await shown(), ['Work 20s', 'Round 2 of 2']);
    await t.wait(20000);
    assert.deepEqual(await shown(), ['Done', 'All rounds complete.']);
  }),
  'world-clock': timed(async (t) => {
    for (const [zone, time] of [['UTC', '12:01:00'], ['America/New_York', '08:01:00'], ['Asia/Tokyo', '21:01:00'], ['Pacific/Auckland', '01:01:00']]) {
      await t.at('select').selectOption(zone);
      assert.equal(await t.text('.clock-face'), time, zone);
    }
    assert.match(await t.text('p'), /11/, 'Already the next day in Auckland');
  }),
  'countdown-board': timed(async (t) => {
    await t.fill('[data-name]', 'Launch');
    await t.fill('[data-when]', await t.localTime(((2 * 24 + 3) * 60 + 30) * 60000));
    await t.click('[data-start]');
    assert.equal(await t.text('[data-list] span'), 'Launch — 2d 3h left');
    await t.wait(4 * 3600000);
    assert.equal(await t.text('[data-list] span'), 'Launch — 1d 23h left');
    await t.reopen();
    assert.equal(await t.text('[data-list] span'), 'Launch — 1d 23h left', 'After a reload');
    await t.click('[data-list] button');
    assert.equal(await t.at('[data-list] span').count(), 0);
  }),
  'days-until': timed(async (t) => {
    await t.fill('[data-label]', 'Holiday');
    await t.fill('[data-target]', await t.localTime(((3 * 24 + 4) * 60 + 5) * 60000));
    await t.at('[data-target]').dispatchEvent('change');
    assert.equal(await t.text('[data-face]'), '3d 4h 5m 0s');
    await t.wait(61000);
    assert.equal(await t.text('[data-face]'), '3d 4h 3m 59s');
    assert.equal(await t.text('[role=status]'), 'Holiday is in 3 days, 4 hours.');
    await t.jump(4 * 86400000);
    await t.wait(1000);
    assert.equal(await t.text('[data-face]'), 'Now');
  }),
  'keyboard-tester': {
    async run(t) {
      await t.page.keyboard.press('Shift+A');
      const { key, code, shift, alt } = await t.json('pre');
      assert.deepEqual([key, code, shift, alt], ['A', 'KeyA', true, false]);
      await t.page.keyboard.press('Space');
      assert.equal(await t.text('.clock-face'), 'Space');
    },
  },
  'webcam-recorder': recorder,
  'voice-recorder': engine === 'android' ? { ...recorder, init: tone } : recorder,
  'screen-recorder': recorder,
  'webcam-photo': recorder,
  'audio-trim-widget': trimmer('sound.wav'),
  'video-trim-widget': trimmer('film.mp4'),
  'emoji-picker': {
    async run(t) {
      const all = await t.at('.emoji-grid button').count();
      await t.fill('[data-query]', 'fire');
      const titles = await t.at('.emoji-grid button').evaluateAll((nodes) => nodes.map((node) => node.title));
      assert.ok(titles.length > 0 && titles.length < all && titles.every((title) => title.includes('fire')), titles.join());
      await t.click('.emoji-grid button >> text=🔥');
      await t.until('[role=status]', /^Copied 🔥$/);
      await copied(t, '🔥');
    },
  },
  'kanban-board': {
    async run(t) {
      await t.fill('[data-card]', 'Verify card');
      await t.at('[data-column]').selectOption('doing');
      await t.click('[data-start]');
      await t.at('[data-column-id=doing] .kanban-card').dragTo(t.at('[data-column-id=done]'));
      const board = async () => JSON.parse((await t.exported(() => t.click('[data-export]'))).bytes);
      assert.deepEqual(await board(), { todo: ['Try a card'], doing: [], done: ['Verify card'] });
      await t.reopen();
      await t.click('[data-column-id=todo] .kanban-card [data-delete]');
      assert.deepEqual(await board(), { todo: [], doing: [], done: ['Verify card'] });
    },
  },
  'piano-keyboard': {
    async run(t) {
      await t.click('[data-record]');
      for (const name of ['A4', 'C4', 'F#4']) await t.click(`[data-keys] button:text-is("${name}")`);
      assert.equal(await t.text('[data-seq]'), 'A4 C4 F#4');
      assert.equal(await t.text('[data-face]'), 'F#4 · 370 Hz');
      assert.deepEqual((await t.tones()).map((tone) => tone.toFixed(1)), ['440.0', '261.6', '370.0']);
    },
  },
  scratchpad: {
    async run(t) {
      await t.fill('textarea', 'Two words 🔥');
      assert.equal(await t.text('[role=status]'), '2 words · 11 chars');
      const file = await t.exported(() => t.click('[data-download]'));
      assert.deepEqual([file.name, file.bytes.toString()], ['notes.md', 'Two words 🔥']);
      await t.page.waitForFunction(() => localStorage.getItem('localkit:scratchpad')?.includes('Two words'));
      await t.reopen();
      assert.equal(await t.value('textarea'), 'Two words 🔥');
    },
  },
  whiteboard: {
    async run(t) {
      await t.at('[data-color]').fill('#ff0000');
      await t.slide('[data-width]', 10);
      const canvas = await t.at('canvas').evaluate((node) => ({ width: node.width, height: node.height }));
      const red = async (bytes) => areas({ size: [canvas.width, canvas.height], bytes }, '#ff0000', 40, 50);
      await t.drag('canvas', [0.2, 0.3], [0.6, 0.3]);
      const [line, ...rest] = await red((await t.exported(() => t.click('[data-download]'))).bytes);
      assert.equal(rest.length, 0);
      near(line.right - line.left, canvas.width * 0.4 + 9, 6, 'Length of the line');
      near(line.bottom - line.top, 9, 2.5, 'Width of the line');
      near((line.top + line.bottom) / 2, canvas.height * 0.3, 3, 'Height of the line');
      await t.drag('canvas', [0.2, 0.7], [0.6, 0.7]);
      assert.equal((await red(await t.picture('canvas'))).length, 2);
      await t.click('[data-undo]');
      await eventually(async () => assert.equal((await red(await t.picture('canvas'))).length, 1, 'After Undo'));
    },
  },
  'barcode-scanner': {
    // Chromium on Linux has no barcode reader of its own, so ZXing stands in for it.
    init: () => {
      window.BarcodeDetector = class {
        async detect(source) {
          const canvas = document.createElement('canvas');
          canvas.width = source.width || source.videoWidth;
          canvas.height = source.height || source.videoHeight;
          canvas.getContext('2d').drawImage(source, 0, 0);
          const rawValue = await window.readCode(canvas.toDataURL('image/png'));
          return rawValue ? [{ rawValue, format: 'qr_code' }] : [];
        }
      };
    },
    async run(t, { fixture }) {
      await t.page.exposeFunction('readCode', (url) => {
        try {
          return decodeCode(Buffer.from(url.split(',')[1], 'base64'), BarcodeFormat.QR_CODE);
        } catch {
          return '';
        }
      });
      await t.at('[data-file]').setInputFiles(join(fixture, 'chart.png'));
      await t.until('[role=status]', /No code found/);
      await t.at('[data-file]').setInputFiles(join(fixture, 'qrcode.png'));
      await t.until('[role=status]', /(?:Detected|Found) 1 code\.?$/);
      assert.equal(await t.text('[data-results] code'), 'https://example.test');
      await t.click('[data-results] button');
      await copied(t, 'https://example.test');
    },
  },
  'secure-notes': {
    async run(t) {
      await t.fill('[data-pass]', 'correct horse');
      await t.click('[data-create]');
      await t.fill('[data-title]', 'Door');
      await t.fill('[data-body]', 'code 4711');
      await t.click('[data-add]');
      await t.at('[data-list] >> text=Door').waitFor();
      const kept = await t.page.evaluate(() => JSON.stringify({ ...localStorage }));
      assert.ok(!kept.includes('4711') && !kept.includes('correct horse'), 'The browser storage holds readable notes');
      await t.reopen();
      await t.fill('[data-pass]', 'wrong horse');
      await t.click('[data-unlock]');
      await t.until('[role=status]', /Wrong passphrase\./);
      await t.fill('[data-pass]', 'correct horse');
      await t.click('[data-unlock]');
      await t.at('[data-list] >> text=Door').waitFor();
      assert.match(await t.text('[data-list]'), /Door[\s\S]*code 4711/);
    },
  },
  'font-specimen': {
    async run(t, { fixture }) {
      await t.at('[data-file]').setInputFiles(join(fixture, 'font.ttf'));
      await t.until('[role=status]', /^Loaded font\.ttf$/);
      await t.fill('[data-text]', 'I I I I');
      await t.slide('[data-size]', 100);
      assert.equal(await t.text('[data-preview]'), 'I I I I');
      const { bytes } = await t.exported(() => t.click('[data-download]'));
      const letters = areas({ size: imageDimensions(bytes)[0], bytes }, '#111111', 60, 100);
      assert.equal(letters.length, 4);
      // A capital I of Liberation Sans at 100 pixels is 69 pixels high.
      for (const letter of letters) near(letter.bottom - letter.top + 1, 69, 2, 'Height of the letters');
    },
  },
  'clipboard-manager': {
    async run(t) {
      // Safari lets a page write only while the user does something in it.
      const put = engine !== 'safari' ? (text) => t.page.evaluate((text) => navigator.clipboard.writeText(text), text) : async (text) => {
        await t.page.evaluate((text) => {
          const button = Object.assign(document.createElement('button'), { id: 'put', textContent: 'Copy' });
          button.style.cssText = 'position: fixed; left: 0; top: 0; z-index: 99999';
          button.onclick = () => navigator.clipboard.writeText(text).then(() => button.remove());
          document.body.append(button);
        }, text);
        await t.page.locator('#put').click();
        await t.page.waitForFunction(() => !document.querySelector('#put'));
      };
      await put('First copy');
      await t.click('[data-capture]');
      await t.at('[data-list] >> text=First copy').waitFor();
      await put('Second copy');
      await t.click('[data-capture]');
      await t.at('[data-list] >> text=Second copy').waitFor();
      assert.match(await t.text('[data-list]'), /Second copy[\s\S]*First copy/);
      await t.click('[data-copy="1"]');
      await t.until('[role=status]', /^Copied\.$/);
      await copied(t, 'First copy');
      await t.reopen();
      await t.click('[data-del="0"]');
      assert.doesNotMatch(await t.text('[data-list]'), /Second copy/);
    },
  },
  snippets: {
    async run(t) {
      for (const [name, body] of [['Greeting', 'Hello <b>there</b>'], ['Address', 'Main Street 1']]) {
        await t.fill('[data-name]', name);
        await t.fill('[data-body]', body);
        await t.click('[data-add]');
      }
      await t.reopen();
      assert.match(await t.text('.snippet-row >> nth=0'), /Greeting\s*Hello <b>there<\/b>/);
      await t.click('[data-copy="0"]');
      await copied(t, 'Hello <b>there</b>');
      await t.click('[data-del="0"]');
      assert.equal(await t.at('.snippet-row').count(), 1);
      assert.match(await t.text('.snippet-row'), /Address/);
    },
  },
  'habit-tracker': timed(async (t) => {
    await t.fill('[data-name]', 'Read');
    await t.click('[data-add]');
    assert.equal(await t.at('[data-day]').count(), 14);
    for (const day of ['2026-03-10', '2026-03-09', '2026-03-07']) await t.click(`[data-day="${day}"]`);
    assert.equal(await t.text('.snippet-row small'), 'streak 2');
    await t.click('[data-day="2026-03-08"]');
    await t.reopen();
    assert.equal(await t.text('.snippet-row small'), 'streak 4');
    await t.click('[data-day="2026-03-09"]');
    assert.equal(await t.text('.snippet-row small'), 'streak 1');
  }, onTheTenth),
  'budget-tracker': {
    async run(t) {
      for (const [label, amount, kind] of [['Salary', '100.10', 'in'], ['Rent', '20.05', 'out'], ['Food', '20.05', 'out']]) {
        await t.fill('[data-label]', label);
        await t.fill('[data-amount]', amount);
        await t.at('[data-kind]').selectOption(kind);
        await t.click('[data-add]');
      }
      const totals = '.widget-panel > p:first-of-type';
      assert.equal(await t.text(totals), 'Income 100.10 · Expenses 40.10 · Balance 60.00');
      await t.reopen();
      await t.click('.snippet-row:has-text("Food") [data-del]');
      assert.equal(await t.text(totals), 'Income 100.10 · Expenses 20.05 · Balance 80.05');
    },
  },
  'noise-mixer': {
    async run(t) {
      await t.slide('[data-channel=pink]', 0);
      await t.click('[data-toggle]');
      await t.page.waitForTimeout(150);
      assert.equal(await t.loudness(), 0, 'Every slider is at zero');
      assert.equal(await t.text('[role=status]'), 'All four are at 0. Raise a slider to hear something.');
      await t.slide('[data-channel=white]', 50);
      // White noise between -1 and 1 has an RMS of 0.577. Half of the slider is a gain of 0.2.
      await eventually(async () => near(await t.loudness(), 0.115, 0.02, 'Loudness'));
      await t.click('[data-toggle]');
      assert.equal(await t.text('[data-toggle]'), 'Start');
    },
  },
  'm3u-player': {
    async run(t, { fixture }) {
      await t.fill('textarea', '#EXTM3U\n#EXTINF:2,First song\nmusic/sound.wav\n#EXTINF:3,Second song\nstereo.wav\n#EXTINF:3,Third song\nlost.mp3');
      await t.at('textarea').dispatchEvent('change');
      await t.at('input[type=file][multiple]').setInputFiles(['sound.wav', 'stereo.wav'].map((name) => join(fixture, name)));
      assert.deepEqual(await t.texts('.playlist button'), ['1. First song', '2. Second song', '3. Third song (missing audio)']);
      await t.click('[data-playpause]');
      assert.equal(await t.text('[role=status]'), 'Playing: First song');
      const playing = () => t.page.waitForFunction(() => window.heard.players.some((player) => !player.paused && player.currentTime > 0.05));
      await playing();
      await t.click('[data-next]');
      assert.equal(await t.text('[role=status]'), 'Playing: Second song');
      await playing();
      await t.click('[data-playpause]');
      assert.ok(await t.page.evaluate(() => window.heard.players.every((player) => player.paused)), 'Pause does not stop the sound');
      await t.click('[data-next]');
      assert.equal(await t.text('[role=status]'), 'Missing audio file: lost.mp3');
    },
  },
  'eyedropper-picker': {
    init: () => {
      window.picked = ['#12ab34', '#ff8800'];
      window.EyeDropper = class {
        open = async () => ({ sRGBHex: window.picked.shift() });
      };
    },
    async run(t) {
      await t.click('[data-pick]');
      await t.until('[role=status]', /^Picked #12ab34$/);
      await t.click('[data-pick]');
      await t.until('[role=status]', /^Picked #ff8800$/);
      await t.reopen();
      assert.deepEqual(await t.texts('.swatch'), ['#ff8800', '#12ab34']);
      await t.click('.swatch >> nth=1');
      await t.until('[role=status]', /^Copied #12ab34$/);
      await copied(t, '#12ab34');
    },
  },
  'serial-console': {
    // A device that answers every line in capitals
    init: () => {
      const port = {
        async open({ baudRate }) {
          window.baudRate = baudRate;
          const answers = new TransformStream({
            transform: (bytes, controller) => controller.enqueue(new TextEncoder().encode(new TextDecoder().decode(bytes).toUpperCase())),
          });
          Object.assign(port, { readable: answers.readable, writable: answers.writable });
        },
        async close() {},
      };
      Object.defineProperty(navigator, 'serial', { value: { requestPort: async () => port }, configurable: true });
    },
    async run(t) {
      await t.fill('input[type=number]', '115200');
      await t.click('[data-connect]');
      await t.until('.serial-log', /\[connected\]/);
      assert.equal(await t.page.evaluate(() => window.baudRate), 115200);
      await t.fill('[data-send]', 'status please');
      await t.at('[data-send]').press('Enter');
      await t.until('.serial-log', /STATUS PLEASE/);
      assert.match(await t.text('.serial-log'), /> status please/);
      await t.click('[data-connect]');
      await t.until('.serial-log', /\[disconnected\]/);
    },
  },
  'bubble-level': {
    init: () => {
      // A phone has a sensor, whose values would come between those of the check.
      addEventListener('deviceorientation', (event) => { if (event.isTrusted) event.stopImmediatePropagation(); }, true);
      // Playwright takes this away from Safari. It is 0 on an upright iPad.
      if ('GestureEvent' in window && navigator.maxTouchPoints > 1) window.orientation ??= 0;
    },
    async run(t) {
      const bubble = async () => areas({ size: [280, 280], bytes: await t.picture('canvas') }, '#d3f578', 30, 400)[0];
      const tilt = (gamma, beta) => t.page.evaluate(([gamma, beta]) => {
        // Safari lets a script make such an event only in the old way.
        let event;
        try { event = new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta, gamma }); } catch {
          event = document.createEvent('DeviceOrientationEvent');
          event.initDeviceOrientationEvent('deviceorientation', false, false, 0, beta, gamma, 0, 0);
        }
        window.dispatchEvent(event);
      }, [gamma, beta]);
      // Flat on a table
      await tilt(0, 0);
      assert.match(await t.text('[role=status]'), /Level\.$/, 'Flat');
      // Flat, the right side raised by 22.5 degrees: half of the way to the rim
      await tilt(-22.5, 0);
      assert.equal(await t.text('[role=status]'), 'Tilt 22.5° sideways, 0° forward.');
      const right = await bubble();
      near((right.left + right.right) / 2, 140 + 280 * 0.17, 2, 'Bubble from left to right');
      near((right.top + right.bottom) / 2, 140, 2, 'Bubble from top to bottom');
      await tilt(0.5, 90.5);
      assert.match(await t.text('[role=status]'), /Level\.$/);
    },
  },
  'camera-filters': {
    async run(t) {
      await t.page.waitForFunction(() => document.querySelector('#tool-widget video').videoWidth > 0);
      const colourful = async (filter) => {
        await t.at('select').selectOption(filter);
        await t.click('[data-capture]');
        await t.until('[role=status]', new RegExp(`Captured with filter: ${filter}`));
        const { bytes } = await t.exported(() => t.at('a[download]').last().click());
        const pixels = pixelData(bytes);
        let sum = 0;
        for (let i = 0; i < pixels.length; i += 4) sum += Math.max(...pixels.subarray(i, i + 3)) - Math.min(...pixels.subarray(i, i + 3));
        return sum / (pixels.length / 4);
      };
      // The sample camera shows a green picture, and the one of Safari a black one with a few colours.
      const plain = await colourful('None');
      assert.ok(plain > (['safari', 'iphone'].includes(engine) ? 1.5 : 60), `The photo has no colours (${plain.toFixed(1)})`);
      near(await colourful('Grayscale'), 0, 1, 'Colours in the grey photo');
    },
  },
  flashcards: {
    async run(t) {
      await t.fill('textarea', 'Sun = Sonne\nMoon = Mond\nTree = Baum');
      await t.at('textarea').dispatchEvent('change');
      assert.equal(await t.text('.flashcard'), 'Sun');
      await t.click('.flashcard');
      assert.equal(await t.text('.flashcard'), 'Sonne');
      await t.click('[data-known]');
      assert.equal(await t.text('.flashcard'), 'Moon');
      assert.match(await t.text('[role=status]'), /^2 \/ 3 · 1 known/);
      await t.click('[data-unknown]');
      assert.match(await t.text('[role=status]'), /^3 \/ 3 · 1 known/);
      await t.reopen();
      assert.match(await t.text('[role=status]'), /^1 \/ 3 · 1 known/, 'After a reload');
      await t.click('[data-shuffle]');
      assert.ok(['Sun', 'Moon', 'Tree'].includes(await t.text('.flashcard')));
    },
  },
  'typing-test': timed(async (t) => {
    await t.fill('textarea', 'abcde fghij');
    await t.at('[data-type]').focus();
    for (const letter of 'abcde ') await t.page.keyboard.insertText(letter);
    await t.wait(6000);
    for (const letter of 'fghix') await t.page.keyboard.insertText(letter);
    // Ten right letters are two words, in six seconds.
    assert.match(await t.text('[role=status]'), /^20 WPM · 91% of typed characters correct · 11\/11/);
    assert.deepEqual([await t.at('.typing-passage .correct').count(), await t.at('.typing-passage .incorrect').count()], [10, 1]);
    await t.click('[data-reset]');
    assert.equal(await t.value('[data-type]'), '');
  }),
  'ear-trainer': {
    async run(t) {
      const names = { 1: 'Minor 2nd', 2: 'Major 2nd', 3: 'Minor 3rd', 4: 'Major 3rd', 5: 'Perfect 4th', 7: 'Perfect 5th', 8: 'Minor 6th', 9: 'Major 6th', 12: 'Octave' };
      const played = async () => {
        const from = (await t.tones()).length;
        await t.click('[data-play]');
        const [low, high] = (await t.tones()).slice(from);
        return names[Math.round(12 * Math.log2(high / low))];
      };
      const first = await played();
      await t.click(`[data-answer="${first}"]`);
      assert.equal(await t.text('[role=status]'), `Correct: ${first}. Score 1 · Streak 1.`);
      const second = await played();
      const wrong = second === 'Octave' ? 'Minor 2nd' : 'Octave';
      await t.click(`[data-answer="${wrong}"]`);
      assert.equal(await t.text('[role=status]'), `That was ${second === 'Octave' ? 'an' : 'a'} ${second}. You picked ${wrong}. Score 1 · Streak 0.`);
    },
  },
  'chord-library': {
    async run(t) {
      const open = [4, 9, 2, 7, 11, 4];
      const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
      for (const [root, quality, notes] of [['C', 'Major', 'C E G'], ['A', 'Minor', 'A C E'], ['E', 'Major', 'E G# B'], ['D', '7', 'D F# A C']]) {
        await t.at('[data-root]').selectOption(root);
        await t.at('[data-quality]').selectOption(quality);
        const status = await t.text('[role=status]');
        const [, shown, frets] = status.match(/notes ([^.]+)\..*: ([x\d ]+)\./) ?? assert.fail(`No frets for ${root} ${quality}: ${status}`);
        assert.equal(shown, notes);
        // The notes that these frets give on a guitar in E A D G B E
        const sounding = frets.split(' ').map((fret, i) => fret !== 'x' && names[(open[i] + Number(fret)) % 12]).filter(Boolean);
        assert.deepEqual([...new Set(sounding)].sort(), notes.split(' ').sort(), `${root} ${quality} on the frets ${frets}`);
        assert.equal(sounding[0], root, 'Lowest note');
        assert.equal(await t.at('.piano-key.active').count(), notes.split(' ').length * 2, 'Marked keys in two octaves');
      }
    },
  },
  'logic-gates': {
    async run(t) {
      const tables = { AND: '0001', OR: '0111', XOR: '0110', NAND: '1110', NOR: '1000', XNOR: '1001' };
      for (const [gate, outputs] of Object.entries(tables)) {
        await t.at('[data-gate]').selectOption(gate);
        assert.equal((await t.texts('.gate-table td:last-child')).join(''), outputs, gate);
      }
      await t.click('[data-a]');
      assert.equal(await t.text('[role=status]'), 'XNOR(1, 0) = 0');
    },
  },
  'fake-terminal': {
    async run(t) {
      for (const line of ['cd music', 'pwd', 'echo two  words', 'nonsense']) {
        await t.fill('[data-cmd]', line);
        await t.at('[data-cmd]').press('Enter');
      }
      const lines = (await t.text('.terminal-out')).split('\n').filter(Boolean);
      assert.deepEqual(lines.slice(1, 6), ['$ cd music', '$ pwd', '/home/ada/music', '$ echo two  words', 'two words']);
      assert.match(lines.at(-1), /nonsense/);
      await t.at('[data-cmd]').press('ArrowUp');
      assert.equal(await t.value('[data-cmd]'), 'nonsense');
    },
  },
  'snake-game': timed(async (t) => {
    // Food first lies at column 10, row 12, then at column 7, row 13, then in the upper left corner.
    await t.page.evaluate(() => {
      const places = [10, 12, 7, 13, 0, 0];
      const { random } = Math;
      Math.random = () => (places.length ? (places.shift() + 0.5) / 20 : random());
    });
    const parts = async (colour) => areas({ size: [400, 400], bytes: await t.picture('canvas') }, colour, 10, 100);
    // Its place, its length and the message. The cells are 20 pixels wide.
    const snake = async () => {
      const [[head], tail] = [await parts('#d3f578'), await parts('#87d8d2')];
      return [(head.left - 1) / 20, (head.top - 1) / 20, 1 + tail.length, await t.text('[role=status]')];
    };
    await t.click('[data-restart]');
    // It starts in column 10, row 10.
    await t.click('[data-dir=down]');
    await t.wait(130 + 10);
    assert.deepEqual(await snake(), [10, 11, 3, 'Score 0']);
    await t.wait(2 * 130);
    assert.deepEqual(await snake(), [10, 13, 4, 'Score 10'], 'It eats and grows');
    await t.click('[data-pause]');
    await t.wait(1000);
    assert.deepEqual(await snake(), [10, 13, 4, 'Paused. Score 10.']);
    await t.click('[data-pause]');
    await t.page.keyboard.press('ArrowLeft');
    await t.wait(3 * 130);
    assert.deepEqual(await snake(), [7, 13, 5, 'Score 20']);
    await t.wait(20 * 130);
    assert.match(await t.text('[role=status]'), /^Game over\. Score 20\./);
  }),
  minesweeper: {
    async run(t) {
      await t.at('[data-index="80"]').click({ button: 'right' });
      assert.equal(await t.text('[role=status]'), '9 mines left.');
      await t.at('[data-index="80"]').click({ button: 'right' });
      await t.click('[data-index="40"]');
      const cells = (await t.texts('.mine-cell')).map((text, i) => ({ text, x: i % 9, y: Math.floor(i / 9) }));
      const open = await t.at('.mine-cell').evaluateAll((nodes) => nodes.map((node) => node.classList.contains('open')));
      const around = ({ x, y }) => cells.map((_, i) => i).filter((i) => i !== y * 9 + x && Math.abs(cells[i].x - x) < 2 && Math.abs(cells[i].y - y) < 2);
      const left = 71 - open.filter(Boolean).length;
      assert.equal(await t.text('[role=status]'), left ? `${left} safe cells left.` : 'Cleared in 0s. You win.');
      assert.ok(open[40] && cells[40].text === '', 'The first cell is empty');
      for (const [i, cell] of cells.entries()) {
        if (!open[i]) continue;
        if (cell.text === '') assert.ok(around(cell).every((next) => open[next]), 'All cells around an empty one are open');
        else assert.ok(Number(cell.text) <= around(cell).filter((next) => !open[next]).length, `${cell.text} mines do not fit around cell ${i}`);
      }
    },
  },
  'game-2048': {
    // New tiles are always a 2 in the first free place.
    init: () => {
      Math.random = () => 0;
    },
    async run(t) {
      const board = () => t.texts('.tile2048');
      const rows = (...lines) => [...lines, ...Array(4)].slice(0, 4).flatMap((line) => [...(line ?? []), '', '', '', ''].slice(0, 4));
      await t.click('[data-new]');
      assert.deepEqual(await board(), rows(['2', '2']));
      await t.click('[data-dir=left]');
      assert.deepEqual(await board(), rows(['4', '2']));
      assert.equal(await t.text('[data-score]'), 'Score 4');
      await t.page.keyboard.press('ArrowDown');
      assert.deepEqual(await board(), rows(['2'], [], [], ['4', '2']));
      await t.page.keyboard.press('ArrowRight');
      assert.deepEqual(await board(), rows(['2', '', '', '2'], [], [], ['', '', '4', '2']));
      await t.page.keyboard.press('ArrowRight');
      assert.deepEqual(await board(), rows(['2', '', '', '4'], [], [], ['', '', '4', '2']));
      assert.equal(await t.text('[data-score]'), 'Score 8');
    },
  },
  'subscriptions-tracker': {
    async run(t) {
      for (const [name, cost, period] of [['Music', '10', 'month'], ['Domain', '120', 'year'], ['News', '3', 'week']]) {
        await t.fill('[data-name]', name);
        await t.fill('[data-cost]', cost);
        await t.at('[data-period]').selectOption({ label: period });
        await t.click('[data-add]');
      }
      assert.deepEqual((await t.texts('.subs-list li')).map((line) => line.replace(' Remove', '')), ['Music — 10.00 every month', 'Domain — 120.00 every year', 'News — 3.00 every week']);
      await t.reopen();
      // 10 + 120 / 12 + 3 × 52 / 12
      assert.match(await t.text('[role=status]'), /^3 subscriptions · about 33\.00 per month \(396\.00 per year\)\.$/, 'Sum');
    },
  },
  'calendar-planner': timed(async (t) => {
    assert.match(await t.text('[data-title]'), /March 2026|2026/);
    const month = async () => (await t.texts('.calendar-grid > :not(.cal-head)')).join(' ').trimStart();
    const days = (count) => Array.from({ length: count }, (_, i) => i + 1).join(' ');
    assert.equal(await month(), days(31));
    // The first of March 2026 is a Sunday, the last column of a week that begins on Monday.
    assert.equal(await t.at('.calendar-grid > span:not(.cal-head)').count(), 6);
    assert.equal(await t.text('.today'), '10');
    await t.click('[data-next-month]');
    assert.equal(await month(), days(30));
    assert.equal(await t.at('.calendar-grid > span:not(.cal-head)').count(), 2);
    await t.click('[data-day="2026-04-05"]');
    await t.fill('[data-note]', 'Easter');
    await t.at('[data-note]').dispatchEvent('change');
    await t.reopen();
    await t.click('[data-next-month]');
    assert.equal(await t.text('.has-note'), '5');
    await t.click('[data-day="2026-04-05"]');
    assert.equal(await t.value('[data-note]'), 'Easter');
  }, onTheTenth),
  'bpm-key-finder': timed(async (t) => {
    for (let i = 0; i < 5; i++) {
      await t.click('[data-tap]');
      await t.wait(400);
    }
    assert.deepEqual([await t.text('[data-face]'), await t.text('[role=status]')], ['150 BPM', '5 taps']);
    await t.click('[data-reset]');
    assert.equal(await t.text('[data-face]'), '— BPM');
  }),
  'colorblind-simulator': {
    async run(t, { fixture }) {
      const source = await readFile(join(fixture, 'photo.png'));
      await t.at('input[type=file]').setInputFiles(join(fixture, 'photo.png'));
      await t.at('[data-vision]').selectOption('Protanopia');
      await t.until('[role=status]', /^Simulating: Protanopia$/);
      const [before, left, right] = [source, await t.picture('[data-original]'), await t.picture('[data-simulated]')].map(pixelData);
      for (const [x, y] of [[80, 50], [300, 170], [100, 185], [200, 20], [380, 250]]) {
        const [r, g, b] = pixelOf(before, 384, x, y);
        const wanted = seenWithProtanopia([r, g, b]).map((value) => Math.max(0, Math.min(255, value)));
        assert.deepEqual(pixelOf(left, 384, x, y).slice(0, 3), [r, g, b]);
        pixelOf(right, 384, x, y).slice(0, 3).forEach((value, i) => near(value, wanted[i], 1.01, `Pixel ${x}, ${y}`));
      }
    },
  },
  'box-model-visualizer': {
    async run(t) {
      for (const [name, value] of Object.entries({ margin: 10, border: 5, padding: 20, width: 200, height: 100 })) await t.slide(`[data-${name}]`, value);
      assert.match(await t.text('[data-output]'), /width: 200px;\s*height: 100px;\s*padding: 20px;\s*border: 5px solid;\s*margin: 10px;/);
      const size = async (selector) => (await boxes(t, selector)).map(({ width, height }) => [width, height].map((value) => Math.round(value * 100) / 100))[0];
      // A browser makes a border as wide as a whole number of dots of the screen. A phone may have 2.625 dots in a pixel.
      const dots = await t.at('[data-content-box]').evaluate(() => devicePixelRatio), drawn = (border) => Math.max(1, Math.floor(border * dots)) / dots;
      const around = (more) => [200 + more, 100 + more].map((value) => Math.round(value * 100) / 100);
      assert.deepEqual(await size('[data-content-box]'), [200, 100]);
      assert.deepEqual(await size('[data-padding-box]'), [240, 140]);
      assert.deepEqual(await size('[data-border-box]'), around(40 + 2 * drawn(5)));
      // With the dashed line of one pixel around it
      assert.deepEqual(await size('[data-margin-box]'), around(60 + 2 * drawn(5) + 2 * drawn(1)));
    },
  },
  'flexbox-playground': {
    async run(t) {
      await t.at('[data-direction]').selectOption('row-reverse');
      await t.at('[data-justify]').selectOption('flex-end');
      await t.at('[data-align]').selectOption('center');
      await t.slide('[data-gap]', 20);
      assert.match(await t.text('[data-output]'), /flex-direction: row-reverse;[\s\S]*justify-content: flex-end;[\s\S]*align-items: center;\s*gap: 20px;/);
      const [stage] = await boxes(t, '[data-stage]');
      const items = await boxes(t, '[data-stage] > div');
      // From right to left, pushed to the left edge, 30% of the space inside the padding each and 20 pixels between them. On a
      // phone two of them fit into a row, elsewhere three.
      const space = stage.width - 20, wide = space * 0.3, fit = 3 * wide + 40 <= space ? 3 : 2, row = (i) => Math.floor(i / fit);
      items.forEach((item, i) => near(item.left - stage.left, 10 + (Math.min(fit, items.length - row(i) * fit) - 1 - (i % fit)) * (wide + 20), 1, `Box ${i + 1} from the left`));
      // Rows of boxes with different heights, in the middle of their row
      const middles = items.map((item) => item.top + item.height / 2);
      middles.forEach((middle, i) => near(middle, middles[row(i) * fit], 1, 'Middle of a row'));
      assert.ok(items.length === 5 && middles[fit] - middles[0] > 64 && items[1].height > items[0].height, 'A second row and different heights');
    },
  },
  'grid-playground': {
    async run(t) {
      await t.slide('[data-columns]', 2);
      await t.slide('[data-gap]', 10);
      await t.slide('[data-row]', 80);
      assert.match(await t.text('[data-output]'), /grid-template-columns: repeat\(2, 1fr\);\s*gap: 10px;\s*grid-auto-rows: 80px;/);
      const items = await boxes(t, '[data-stage] > div');
      const [first] = items;
      assert.deepEqual(items.map((item) => Math.round(item.top - first.top)), [0, 0, 90, 90, 180, 180]);
      assert.deepEqual(items.map((item) => Math.round(item.left - first.left)), [0, 1, 0, 1, 0, 1].map((column) => column * Math.round(first.width + 10)));
    },
  },
  'easing-editor': {
    async run(t) {
      await t.at('[data-preset]').selectOption({ label: 'ease-in' });
      assert.equal(await t.text('[data-output]'), 'cubic-bezier(0.42, 0.00, 1.00, 1.00)');
      // The first handle stands at 241.6, 280 of 560 × 320. Up by half of the 240 pixels of the axis.
      await t.drag('canvas', [241.6 / 560, 280 / 320], [160 / 560, 160 / 320]);
      const css = await t.text('[data-output]'), [x, y, ...rest] = css.match(/[\d.]+/g).map(Number);
      // One pixel of a phone is two of the drawing.
      near(x, 0.25, 0.011, 'First handle x');
      near(y, 0.5, 0.011, 'First handle y');
      assert.deepEqual([css, ...rest], [`cubic-bezier(${x.toFixed(2)}, ${y.toFixed(2)}, 1.00, 1.00)`, 1, 1]);
      const curve = areas({ size: [560, 320], bytes: await t.picture('canvas') }, '#d3f578', 60, 200)[0];
      // The handles cover up to ten pixels of its ends.
      near(curve.left, 40, 12, 'Start of the curve');
      near(curve.right, 520, 12, 'End of the curve');
      await t.click('[data-copy]');
      await t.until('[role=status]', /^Copied\.$/);
      await copied(t, css);
    },
  },
  'read-aloud': {
    // A test computer has no voices, so this one only notes what it should say.
    init: () => {
      window.spoken = [];
      // Safari forgets what is set on `speechSynthesis` itself.
      Object.getPrototypeOf(speechSynthesis).speak = (utterance) => {
        window.spoken.push([utterance.text, utterance.rate, utterance.pitch]);
        window.endSpeech = () => utterance.onend?.();
      };
    },
    async run(t) {
      await t.fill('textarea', 'Read this to me.');
      await t.slide('[data-rate]', 1.5);
      await t.click('[data-start]');
      assert.equal(await t.text('[role=status]'), 'Speaking…');
      await t.page.evaluate(() => window.endSpeech());
      await t.until('[role=status]', /^Finished\.$/);
      assert.deepEqual(await t.page.evaluate(() => window.spoken), [['Read this to me.', 1.5, 1]]);
    },
  },
};

// `spoil` names what the flow gets with wrong values: text is BROKEN, pictures are flat, files have wrong contents,
// there is no sound. `used` collects what it reads.
async function useWidget(id, context, spoil, used) {
  const { time, init, run } = flows[id];
  const session = await context.open({ context: { permissions: ['camera', 'microphone', 'clipboard-read', 'clipboard-write'], locale: 'en-US' } });
  const { page } = session;
  await page.addInitScript(listen);
  if (init) await page.addInitScript(init);
  if (time) await page.clock.install({ time });
  const panel = page.locator('#tool-widget .widget-panel');
  const reopen = async () => {
    await session.openTool(id);
    await panel.waitFor();
  };
  await reopen();
  if (time) await page.clock.pauseAt(new Date(time.getTime() + 60000));
  const at = (selector) => page.locator('#tool-widget').locator(selector);
  const spoilt = (kind) => {
    used.add(kind);
    return spoil === kind;
  };
  const shown = (value) => (spoilt('text') ? 'BROKEN' : value);
  const t = {
    page,
    at,
    reopen,
    click: (selector) => at(selector).click(),
    fill: (selector, value) => at(selector).fill(value),
    slide: (selector, value) => at(selector).fill(String(value)),
    wait: (milliseconds) => page.clock.runFor(milliseconds),
    // As on a computer that slept: timers run once at most.
    jump: (milliseconds) => page.clock.fastForward(milliseconds),
    text: async (selector) => shown((await at(selector).textContent()).trim()),
    texts: async (selector) => (await at(selector).allTextContents()).map((text) => shown(text.trim())),
    value: async (selector) => shown(await at(selector).inputValue()),
    json: async (selector) => (spoilt('text') ? {} : JSON.parse(await at(selector).textContent())),
    until: async (selector, pattern) => {
      await at(selector).filter({ hasText: pattern }).waitFor();
      assert.match(shown((await at(selector).textContent()).trim()), pattern);
    },
    picture: async (selector) => {
      const url = await at(selector).evaluate((canvas) => canvas.toDataURL('image/png'));
      const bytes = Buffer.from(url.split(',')[1], 'base64');
      return spoilt('pictures') ? damagedFile('picture.png', bytes) : bytes;
    },
    exported: async (act) => {
      const file = await exportedFile(page, act);
      return spoilt('files') ? { ...file, bytes: await damagedFile(file.name, file.bytes) } : file;
    },
    drag: (selector, from, to) => dragOn(page, at(selector), from, to),
    tones: async () => (spoilt('sound') ? [] : page.evaluate(() => window.heard.tones)),
    loudness: async () => {
      const measured = await page.evaluate(() => {
        const samples = new Float32Array(4096);
        let sum = 0;
        for (const meter of window.heard.meters) {
          meter.getFloatTimeDomainData(samples);
          sum += samples.reduce((all, value) => all + value * value, 0) / samples.length;
        }
        return Math.sqrt(sum);
      });
      return spoilt('sound') ? 0 : measured;
    },
    // A value for a date field: `later` milliseconds from now in the time zone of the browser
    localTime: (later) =>
      page.evaluate((later) => {
        const date = new Date(Date.now() + later);
        return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      }, later),
  };
  await run(t, { id, ...context });
  if (time) await page.clock.resume();
  await leave(session);
}

const folder = fileURLToPath(new URL('./checks/', import.meta.url));
const studioFlows = [];
for (const file of (await readdir(folder)).filter((name) => /^studio-.*\.mjs$/.test(name)).sort())
  studioFlows.push(...(await import(join(folder, file))).checks);

export async function runWidget(id, context) {
  const studio = studioFlows.filter((check) => check.tool === id && check.flow);
  if (!studio.length && !flows[id]) throw new Error('No use of this tool is written down in scripts/verification/widgets.mjs');
  const used = new Set();
  const use = async (spoil) => {
    if (flows[id]) return useWidget(id, context, spoil, used);
    for (const check of studio) await check.run({ ...context, fixtures: async () => context.fixture, spoil, used });
  };
  await use();
  if (!used.size) throw new Error('This use of the tool looks at nothing that it shows.');
  if (context.selfTest)
    for (const kind of [...used])
      if (await use(kind).then(() => true, () => false)) throw new Error(`The check passes although its ${kind} is wrong.`);
  return { status: 'pass' };
}
