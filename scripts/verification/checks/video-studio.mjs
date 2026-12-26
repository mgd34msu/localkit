// Video Studio: the preview and the export show the same timeline. Exports are read with the system's ffprobe and ffmpeg.
import assert from 'node:assert/strict';
import { closeSync, mkdtempSync, openSync, rmSync, statSync, truncateSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolCommand } from '../fixtures.mjs';
import { onMac } from '../other-browsers.mjs';

const timeout = 150000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let folder;
const path = (name) => {
  if (!folder) {
    folder = mkdtempSync(join(tmpdir(), 'localkit-video-studio-'));
    process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  }
  return join(folder, name);
};

// ---- Sample clips
const source = (filter) => ['-f', 'lavfi', '-i', filter];
const h264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'];
const plain = (color, size, seconds) => source(`color=${color}:s=${size}:r=30:d=${seconds}`);
const tone = (seconds, channels = 2) => source(`aevalsrc=${Array(channels).fill('0.4*sin(2*PI*440*t)').join('|')}:s=48000:d=${seconds}`);
// Four colors: red and green above blue and yellow.
const quarters = (size, seconds) => {
  const [w, h] = size.split('x').map((side) => side / 2);
  return source(`color=red:s=${size}:r=30:d=${seconds},drawbox=${w}:0:${w}:${h}:lime:fill,drawbox=0:${h}:${w}:${h}:blue:fill,drawbox=${w}:${h}:${w}:${h}:yellow:fill`);
};
const recipes = {
  'quad.mp4': [...quarters('320x240', 3), ...tone(3), ...h264, '-c:a', 'aac'],
  'quad-silent.mp4': [...quarters('320x240', 2), ...h264],
  'red.mp4': [...plain('red', '320x240', 3), ...tone(3), ...h264, '-c:a', 'aac'],
  'blue.mp4': [...plain('blue', '320x240', 2), ...tone(2), ...h264, '-c:a', 'aac'],
  // One beep at the start of every second.
  'beep.mp4': [...source('testsrc2=s=640x360:r=30:d=4'), ...source("aevalsrc='0.5*sin(2*PI*1000*t)*lt(mod(t,1),0.1)':s=48000:d=4"), ...h264, '-c:a', 'aac'],
  'tall.mp4': [...source('testsrc2=s=360x640:r=25:d=2'), ...tone(2, 1), ...h264, '-c:a', 'aac'],
  'sixty.mp4': [...source('testsrc2=s=640x360:r=60:d=1'), ...h264],
  'black.mp4': [...plain('black', '640x360', 2), ...h264],
  'large-black.mp4': [...plain('black', '1280x720', 2), ...h264],
  'mono.mp4': [...plain('gray', '320x240', 2), ...tone(2, 1), ...h264, '-c:a', 'aac'],
  // Chromium has no decoder for this picture.
  'old.mp4': [...quarters('320x240', 2), ...tone(2), '-c:v', 'mpeg4', '-q:v', '3', '-c:a', 'aac'],
  'sound.mp4': [...tone(2), '-c:a', 'aac'],
};
const made = new Set();
const file = (name) => {
  if (!made.has(name)) toolCommand('ffmpeg', ['-v', 'error', '-y', ...recipes[name], path(name)]);
  made.add(name);
  return path(name);
};

// ---- What is in a video file
const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected} ± ${tolerance}, got ${actual}`);
const read = (name) => JSON.parse(toolCommand('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', name]));
const streams = (name) => {
  const info = read(name), of = (type) => info.streams.find((stream) => stream.codec_type === type), video = of('video'), audio = of('audio');
  return { size: video && `${video.width}x${video.height}`, picture: Number(video?.duration ?? info.format.duration), sound: audio && Number(audio.duration ?? info.format.duration) };
};
const raw = (name, filter, ...args) => toolCommand('ffmpeg', ['-v', 'error', '-i', name, '-vf', filter, ...args, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
const frameOf = (name, number, w, h) => raw(name, `select=eq(n\\,${number}),scale=${w}:${h}`, '-frames:v', '1');
const letter = (r, g, b) => (r > 150 ? (g > 150 ? 'yellow' : 'red') : g > 130 ? 'green' : b > 130 ? 'blue' : r + g + b < 90 ? 'black' : `${r},${g},${b}`);
const at = (pixels, w, x, y) => letter(...pixels.subarray((y * w + x) * 3, (y * w + x) * 3 + 3));
const corners = (pixels, w, h) => [[1, 1], [3, 1], [1, 3], [3, 3]].map(([x, y]) => at(pixels, w, Math.floor((x * w) / 4), Math.floor((y * h) / 4))).join(' ');
const samples = (name, channel = 0) => {
  const data = toolCommand('ffmpeg', ['-v', 'error', '-i', name, '-map', '0:a', '-af', `pan=mono|c0=c${channel}`, '-ar', '8000', '-f', 's16le', '-']);
  return Array.from({ length: data.length / 2 }, (_, i) => data.readInt16LE(i * 2) / 32768);
};
const level = (values) => 10 * Math.log10(values.reduce((sum, value) => sum + value * value, 0) / values.length);
// The times in seconds at which a sound begins after silence.
const beeps = (values) => {
  const loud = [];
  for (let i = 0; i + 80 <= values.length; i += 80) loud.push(Math.max(...values.slice(i, i + 80)) > 0.1);
  return loud.flatMap((on, i) => (on && !loud[i - 1] && !loud[i - 2] ? [i / 100] : []));
};
// The first and last column and row with bright letters, as shares of the picture.
const letters = (pixels, w, h) => {
  let [left, top, right, bottom] = [w, h, 0, 0];
  for (let i = 0; i < w * h; i++) if (pixels[i * 3] > 130) { const x = i % w, y = Math.floor(i / w); left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  return [left / w, top / h, right / w, bottom / h];
};

// ---- The page
const one = (page, selector, i = 0) => page.locator('#tool-widget ' + selector).nth(i);
const click = (page, selector, i) => one(page, selector, i).evaluate((node) => node.click());
const text = (page, selector, i) => one(page, selector, i).textContent();
const set = (page, selector, value) => one(page, selector).evaluate((node, next) => {
  if (node.type === 'checkbox') node.checked = next; else node.value = next;
  for (const type of ['input', 'change']) node.dispatchEvent(new Event(type, { bubbles: true }));
}, value);
const says = (page, pattern) => page.waitForFunction((wanted) => new RegExp(wanted).test(document.querySelector('#tool-widget [role=status]')?.textContent), pattern.source);
const add = async (page, ...names) => {
  await one(page, '[data-add-clips]').setInputFiles(names.map((name) => (name.includes('/') ? name : file(name))));
  await says(page, /^(Added|Could not)/);
};
const enter = async (open, options) => {
  const session = await open(options);
  await session.openTool('video-suite');
  session.page.setDefaultTimeout(40000);
  return session;
};
// Runs in the page: until its first picture the preview goes to no place, also not to one that was set before, as in Firefox on a
// busy computer. With `wait` it learns the length only so many milliseconds later, and goes to no place until then.
const knowsLate = (wait) => {
  const known = window.known = new WeakSet(), of = (name) => Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, name), { get, set } = of('currentTime'), length = of('duration').get;
  const isLate = (video) => video.matches('[data-preview]') && !(video.readyState > 1 && known.has(video));
  addEventListener('loadstart', ({ target }) => { known.delete(target); }, true);
  addEventListener('loadeddata', ({ target }) => {
    const film = target.currentSrc, know = () => { if (target.currentSrc === film) known.add(target); };
    if (wait) setTimeout(() => { know(); target.dispatchEvent(new Event('durationchange')); }, wait); else know();
  }, true);
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { configurable: true, get, set(seconds) { if (!isLate(this)) set.call(this, seconds); } });
  Object.defineProperty(HTMLMediaElement.prototype, 'duration', { configurable: true, get() { return wait && isLate(this) ? 0 : length.call(this); } });
};
let results = 0;
const result = async (page) => {
  await page.waitForFunction(() => /^(Exported|Export failed|Frame saved|Frame grab failed)/.test(document.querySelector('[data-export-status]').textContent), null, { timeout: 120000 });
  const status = await text(page, '[data-export-status]');
  assert.match(status, /^(Exported|Frame saved)/);
  const { name, data } = await one(page, '[data-export-link] a').evaluate(async (link) => {
    const bytes = new Uint8Array(await (await fetch(link.href)).arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { name: link.download, data: btoa(binary) };
  });
  const to = path(`${++results}-${name}`);
  writeFileSync(to, Buffer.from(data, 'base64'));
  return to;
};
const exported = async (page, format) => {
  if (format) await set(page, '[data-format]', format);
  await click(page, '[data-export2]');
  return result(page);
};
const drag = async (page, from, to) => {
  const stage = one(page, '[data-stage]');
  await stage.scrollIntoViewIfNeeded();
  const box = await stage.boundingBox(), place = ([x, y]) => [box.x + box.width * x, box.y + box.height * y];
  await page.mouse.move(...place(from));
  await page.mouse.down();
  await page.mouse.move(...place([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]));
  await page.mouse.move(...place(to));
  await page.mouse.up();
};
// The pixels of the preview, on whole pixels of the screen, so that taking the picture does not blur it.
const preview = async (page) => {
  const clip = await one(page, '[data-stage]').evaluate((stage) => {
    stage.style.translate = '0 0';
    const box = stage.getBoundingClientRect(), x = Math.round(box.x + scrollX), y = Math.round(box.y + scrollY);
    stage.style.translate = `${x - box.x - scrollX}px ${y - box.y - scrollY}px`;
    return { x, y, width: Math.round(box.width), height: Math.round(box.height) };
  });
  const to = path(`${++results}-preview.png`);
  writeFileSync(to, await page.screenshot({ clip, fullPage: true }));
  return { pixels: raw(to, 'null'), w: clip.width, h: clip.height };
};
// A made film at these seconds, or a made picture, as this browser shows it. In Safari that is not the numbers in the file.
const shownFile = async (page, name, w, h, times = [0]) => {
  await page.evaluate(() => { document.body.append(Object.assign(document.createElement('input'), { type: 'file', id: 'made-file' })); });
  await page.locator('#made-file').setInputFiles(name);
  await page.evaluate(async ([w, h]) => {
    const [file] = document.querySelector('#made-file').files, isFilm = !/\.png$/.test(file.name), node = window.madeFile = document.createElement(isFilm ? 'video' : 'img');
    node.style.cssText = `position: fixed; left: 0; top: 0; width: ${w}px; height: ${h}px; max-width: none; z-index: 2147483647`;
    if (isFilm) Object.assign(node, { muted: true, playsInline: true, preload: 'auto' });
    document.body.append(node);
    await new Promise((resolve, reject) => { node[isFilm ? 'onloadeddata' : 'onload'] = resolve; node.onerror = () => reject(new Error('The browser does not show ' + file.name)); node.src = URL.createObjectURL(file); });
  }, [w, h]);
  const all = [], shot = async () => {
    const to = path(`${++results}-shown.png`);
    writeFileSync(to, await page.screenshot({ clip: { x: 0, y: 0, width: w, height: h } }));
    return raw(to, 'null');
  };
  for (const time of times) {
    const before = time ? await shot() : null;
    if (time) await page.evaluate((to) => new Promise((resolve) => {
      const video = window.madeFile, done = () => setTimeout(resolve, 60);
      // The first picture that is reported can still be the one before the jump. Safari tells other times.
      const look = () => video.requestVideoFrameCallback((_, { mediaTime }) => { if (Math.abs(mediaTime - to) < 0.05) done(); else look(); });
      look();
      video.addEventListener('seeked', () => setTimeout(resolve, 1000), { once: true });
      video.currentTime = to;
    }), time);
    // On a busy computer the screen can still have the picture of before the jump.
    let now = await shot();
    for (let tries = 0; tries < 10 && before?.equals(now); tries++) { await wait(200); now = await shot(); }
    all.push(now);
  }
  await page.evaluate(() => { window.madeFile.remove(); document.querySelector('#made-file').remove(); });
  return all;
};
const apart = (one, other) => { assert.equal(one.length, other.length); return one.reduce((sum, value, i) => sum + Math.abs(value - other[i]), 0) / one.length; };
// Moves the playhead of the selected clip, in seconds of its file, and waits until the picture is there.
const seek = (page, seconds) => page.evaluate((time) => new Promise((resolve) => {
  const video = document.querySelector('[data-preview]');
  video.requestVideoFrameCallback(() => setTimeout(resolve, 60));
  video.currentTime = time;
  setTimeout(resolve, 3000);
}), seconds);
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('localkit:autosave-video') || 'null'));
// Waits until the stored timeline passes the test.
const saved = async (page, test = () => true) => {
  for (let i = 0; i < 200; i++) {
    const state = await stored(page);
    if (state?.clips?.length && test(state)) return;
    await wait(200);
  }
  assert.fail('not stored: ' + test);
};
const reload = async (page) => {
  await page.reload();
  await says(page, /^Restored your autosaved timeline\.$/);
};

const list = [
  {
    name: 'LK-103 picture and sound end together at speed 4 and at 0.4, over plain HTTP',
    async run({ open }) {
      const { page } = await enter(open, { plainHttp: true });
      await add(page, 'beep.mp4');
      for (const [speed, length] of [['4', 1], ['0.4', 5]]) {
        if (speed < 1) await set(page, '[data-trim-end]', '2');
        await set(page, '[data-speed]', speed);
        const name = await exported(page), { picture, sound } = streams(name), heard = beeps(samples(name));
        near(picture, length, 0.04, `picture at speed ${speed}`);
        near(sound, length, 0.04, `sound at speed ${speed}`);
        assert.equal(heard.length, length * speed, heard.join());
        heard.forEach((time, i) => near(time, i / speed, 0.1, `beep ${i + 1} at speed ${speed}`));
      }
    },
  },
  {
    name: 'LK-104 values of a clip and export settings come back after a reload',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'quad.mp4');
      await saved(page);
      const values = { '[data-volume]': '35', '[data-fade-in]': '0.5', '[data-speed]': '2', '[data-mute]': true };
      for (const [field, value] of Object.entries(values)) await set(page, field, value);
      await click(page, '[data-flip=h]');
      await saved(page, (state) => state.clips[0].flipH && state.clips[0].volume === 0.35);
      // A change of the settings alone is stored too.
      const settings = { '[data-format]': 'webm', '[data-crf]': '30', '[data-export-name]': 'holiday' };
      for (const [field, value] of Object.entries(settings)) await set(page, field, value);
      await saved(page, (state) => state.fields.exportName === 'holiday');
      await reload(page);
      for (const [field, value] of Object.entries({ ...values, ...settings })) assert.equal(await one(page, field).evaluate((node) => (node.type === 'checkbox' ? node.checked : node.value)), value, field);
      assert.equal((await stored(page)).clips[0].flipH, true);
      const { pixels, w, h } = await preview(page);
      assert.equal(corners(pixels, w, h), 'green red yellow blue');
    },
  },
  {
    name: 'LK-105 GIF export, with and without sound in the clip',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'blue.mp4', 'quad-silent.mp4');
      await click(page, '.clip-card', 1);
      await set(page, '[data-overlay-text]', 'WWW');
      const name = await exported(page, 'gif'), { size, picture, sound } = streams(name);
      assert.deepEqual([size, sound], ['320x240', undefined]);
      near(picture, 4, 0.05, 'length');
      // The colors are chosen from all clips.
      for (const [number, wanted] of [[0, 'blue blue blue blue'], [115, 'red green blue yellow']]) assert.equal(corners(frameOf(name, number, 320, 240), 320, 240), wanted);
      const pixels = frameOf(name, 115, 320, 240);
      let white = 0;
      for (let i = 0; i < pixels.length; i += 3) if (Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 200) white++;
      assert.ok(white > 50, `${white} white pixels of the text`);
    },
  },
  {
    name: 'LK-438 a clip that Undo and Redo brought back is shown and plays',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'quad.mp4');
      await click(page, '[data-menu-action=undo]');
      assert.equal(await one(page, '.clip-card').count(), 0);
      await click(page, '[data-menu-action=redo]');
      await page.waitForFunction(() => document.querySelector('[data-preview]').readyState >= 2);
      const { pixels, w, h } = await preview(page);
      assert.equal(corners(pixels, w, h), 'red green blue yellow');
      await click(page, '[data-play]');
      await page.waitForFunction(() => document.querySelector('[data-preview]').currentTime > 0.2);
      // The same with a clip that was removed.
      await click(page, '[data-clip-del]');
      await click(page, '[data-menu-action=undo]');
      await page.waitForFunction(() => document.querySelector('[data-preview]').readyState >= 2);
    },
  },
  {
    name: 'LK-440 the shape of the project stays after a reload, and the restored timeline can be exported',
    async run({ open }) {
      const { page } = await enter(open);
      for (const [side, value] of [['aw', '9'], ['ah', '16'], ['res', '480'], ['name', 'Ferien Köln']]) await set(page, `[data-create-${side}]`, value);
      await click(page, '[data-create-go]');
      await add(page, 'quad.mp4');
      assert.equal(streams(await exported(page)).size, '480x854');
      await saved(page, (state) => state.project);
      await reload(page);
      assert.match(await text(page, '[data-project-info]'), /^Project "Ferien Köln" · aspect 9:16 at 480p\. Export size 480 × 854\./);
      // The files are stored again shortly after a restore.
      await wait(3000);
      assert.equal(streams(await exported(page)).size, '480x854');
    },
  },
  {
    name: 'LK-440 a timeline and project saved by 1.1.0 open and are exported',
    async run({ open }) {
      const { page, context } = await enter(open);
      await add(page, 'quad.mp4');
      await saved(page);
      // Version 1.1.0 stored a clip by its position, and of a project neither the shape nor anything about sound.
      await page.evaluate(async () => {
        const state = JSON.parse(localStorage.getItem('localkit:autosave-video')), id = state.clips[0].fileId;
        const directory = await navigator.storage.getDirectory();
        for await (const [name, handle] of directory) if (id && decodeURIComponent(name).endsWith(id)) {
          const writable = await (await directory.getFileHandle(encodeURIComponent('main:autosave:video-clip-0'), { create: true })).createWritable();
          await writable.write(await handle.getFile());
          await writable.close();
        }
        const { fileId, sound, ...clip } = state.clips[0];
        sessionStorage.old = JSON.stringify({ clips: [{ ...clip, trimEnd: 2, rot: 90, text: { str: 'Hi', size: 42, color: '#ffffff', x: 0.5, y: 0.85 } }], selected: 0, project: { name: 'Old', aspect: 1, res: '480' }, subName: null, fields: { resolution: '480', format: 'mp4', crf: '23', exportName: 'old', burnSubs: false } });
      });
      await context.addInitScript(() => { if (sessionStorage.old) localStorage.setItem('localkit:autosave-video', sessionStorage.old); delete sessionStorage.old; });
      await reload(page);
      assert.match(await text(page, '[data-project-info]'), /^Project "Old" · aspect 1:1 at 480p\./);
      assert.deepEqual([await text(page, '.clip-card strong'), await one(page, '[data-overlay-text]').inputValue()], ['1. quad.mp4', 'Hi']);
      const name = await exported(page), { size, picture } = streams(name);
      assert.equal(size, '480x480');
      near(picture, 2, 0.04, 'length');
      assert.equal(corners(frameOf(name, 30, 480, 480), 480, 480), 'blue red yellow green');
    },
  },
  {
    name: 'LK-441 a crop takes the area that was dragged on a flipped and on a rotated clip',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'quad.mp4');
      await click(page, '[data-flip=h]');
      await click(page, '[data-video-tool=crop]');
      await click(page, '[data-crop-mode]');
      // At the top right there is red now.
      await drag(page, [0.55, 0.05], [0.95, 0.45]);
      assert.match(await text(page, '[data-crop-info]'), /^Crop 5[456]%,[456]% → 9[456]%,4[456]%$/);
      const box = await page.evaluate(() => { const [crop, stage] = ['[data-crop-box]', '[data-stage]'].map((name) => document.querySelector(name).getBoundingClientRect()); return [(crop.left - stage.left) / stage.width, (crop.right - stage.left) / stage.width]; });
      near(box[0], 0.55, 0.02, 'left side of the box');
      near(box[1], 0.95, 0.02, 'right side of the box');
      let name = await exported(page), pixels = frameOf(name, 30, 128, 96);
      assert.equal(corners(pixels, 128, 96), 'red red red red');
      // With 16:9 the result is that shape also on a clip that lies on its side.
      await click(page, '[data-clear-crop]');
      await click(page, '[data-rot="90"]');
      await set(page, '[data-crop-aspect]', '16:9');
      await drag(page, [0.1, 0.1], [0.9, 0.9]);
      name = await exported(page);
      const [w, h] = streams(name).size.split('x').map(Number);
      near(w / h, 16 / 9, 0.05, 'shape');
      near(w, 240 * 0.8, 4, 'width');
    },
  },
  {
    name: 'LK-442 the preview plays every clip with its trims, speed, volume and mute, and stops at the end',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'beep.mp4', 'blue.mp4');
      for (const [field, value] of [['trim-start', '1'], ['trim-end', '3'], ['speed', '2'], ['volume', '10'], ['mute', true]]) await set(page, `[data-${field}]`, value);
      await click(page, '.clip-card', 1);
      await set(page, '[data-volume]', '50');
      await click(page, '.clip-card', 0);
      await page.evaluate(() => {
        const video = document.querySelector('[data-preview]'), seen = window.seen = [];
        let jumps = 0;
        video.addEventListener('seeked', () => { jumps++; });
        const look = () => {
          if (!video.paused && video.readyState > 2) seen.push({ clip: document.querySelector('[data-time-display]').textContent.match(/clip (\d)/)[1], at: video.currentTime, now: performance.now(), rate: video.playbackRate, volume: video.volume, muted: video.muted, jumps });
          requestAnimationFrame(look);
        };
        look();
        document.querySelector('[data-play]').click();
      });
      await page.waitForFunction(() => document.querySelector('[data-play]').textContent === 'Play' && window.seen.length);
      // A busy browser can play the beginning of the file for a moment, before it goes to the trim start.
      const seen = await page.evaluate(() => window.seen), of = (number) => seen.filter((entry) => entry.clip === number).filter((entry, i, all) => entry.jumps === all.at(-1).jumps);
      assert.ok(of('1').length && of('2').length, 'both clips are played');
      const [first, second] = [of('1'), of('2')];
      near(first[0].at, 1, 0.3, 'start of the first clip');
      assert.ok(first.every((entry) => entry.at < 3.4), `the first clip played until ${first.at(-1).at}`);
      assert.deepEqual([first.at(-1).rate, first.at(-1).muted], [2, true]);
      assert.deepEqual([second.at(-1).rate, second.at(-1).muted, Number(second.at(-1).volume.toFixed(4))], [1, false, 0.5]);
      assert.ok(second.at(-1).at > 1.5, `the second clip played until ${second.at(-1).at}`);
      assert.match(await text(page, '[data-time-display]'), /timeline 0:03(\.0)? \/ 0:03$/);
      // Play begins again with the first clip.
      await click(page, '[data-play]');
      await page.waitForFunction(() => /clip 1\/2/.test(document.querySelector('[data-time-display]').textContent));
      await click(page, '[data-stop]');
    },
  },
  ...[['has the first picture', 0], ['knows the length', 200]].map(([what, wait]) => ({
    name: `a clip begins at its trim start also when the browser goes to no place before it ${what}`,
    async run({ open }) {
      const { page } = await enter(open, { init: `(${knowsLate})(${wait})` });
      await add(page, 'blue.mp4', 'beep.mp4');
      await click(page, '.clip-card', 1);
      await set(page, '[data-trim-start]', '1');
      await click(page, '.clip-card', 0);
      await click(page, '.clip-card', 1);
      await page.waitForFunction(() => /^0:01/.test(document.querySelector('[data-time-display]').textContent)).catch(async () => assert.fail('chosen: ' + (await text(page, '[data-time-display]'))));
      // After the clip before it, and right after it was chosen
      for (const first of [0, 1]) {
        await click(page, '.clip-card', 0);
        await page.evaluate((first) => {
          const video = document.querySelector('[data-preview]'), places = window.places = [];
          const look = () => {
            if (/clip 2/.test(document.querySelector('[data-time-display]').textContent) && window.known.has(video) && video.readyState > 2 && !video.paused && !video.seeking) places.push(video.currentTime);
            if (places === window.places) requestAnimationFrame(look);
          };
          look();
          document.querySelectorAll('.clip-card')[first].click();
          document.querySelector('[data-play]').click();
        }, first);
        await page.waitForFunction(() => window.places.some((at) => at > 1.5));
        assert.deepEqual(await page.evaluate(() => window.places.filter((at) => at < 0.95)), [], `played before the trim start, from clip ${first + 1} on`);
        await click(page, '[data-stop]');
      }
    },
  })),
  ...[
    ['LK-443 text covers the same area in the preview and in the export of small and large clips', ['black.mp4', 'large-black.mp4'], async () => {}],
    ['LK-443 the same with a clip that is rotated, flipped and cropped', ['black.mp4'], async (page) => {
      await click(page, '[data-video-tool=crop]');
      await click(page, '[data-crop-mode]');
      await drag(page, [0.1, 0.2], [0.6, 0.9]);
      await click(page, '[data-video-tool=select]');
      await click(page, '[data-rot="90"]');
      await click(page, '[data-flip=v]');
    }],
  ].map(([name, files, prepare]) => ({
    name,
    async run({ open }) {
      for (const clip of files) {
        const { page } = await enter(open);
        await add(page, clip);
        await prepare(page);
        await set(page, '[data-overlay-text]', 'Привет こんにちは 😀');
        await wait(400);
        const shown = await preview(page), pixels = frameOf(await exported(page), 30, shown.w, shown.h);
        const [seen, made] = [letters(shown.pixels, shown.w, shown.h), letters(pixels, shown.w, shown.h)];
        assert.ok(seen[2] - seen[0] > 0.1, 'text in the preview');
        seen.forEach((side, i) => near(made[i], side, 0.006, `${clip}, ${['left', 'top', 'right', 'bottom'][i]} side of the text`));
      }
    },
  })),
  {
    name: 'LK-444 two clips from one file of 300 MB are exported', timeout: 200000,
    async run({ open }) {
      // An unused part at the end makes the file large, and takes no room on the disk.
      const large = path('300-mb.mp4');
      if (!made.has('300-mb.mp4')) {
        const extra = 300 * 1024 ** 2, head = Buffer.alloc(8), start = statSync(file('red.mp4')).size;
        toolCommand('cp', [file('red.mp4'), large]);
        head.writeUInt32BE(extra);
        head.write('free', 4);
        const handle = openSync(large, 'r+');
        writeSync(handle, head, 0, 8, start);
        closeSync(handle);
        truncateSync(large, start + extra);
        made.add('300-mb.mp4');
      }
      const { page } = await enter(open);
      await add(page, large);
      await set(page, '[data-trim-end]', '1');
      await click(page, '[data-clip-dup]');
      await set(page, '[data-trim-end]', '2.5');
      await set(page, '[data-trim-start]', '2');
      near(streams(await exported(page)).picture, 1.5, 0.04, 'length');
    },
  },
  {
    name: 'LK-445 changes of the timeline after Export do not reach the running export',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'red.mp4', 'blue.mp4');
      await set(page, '[data-trim-end]', '1');
      // The file no longer belongs to the timeline when it is ready, so it is saved at once and gets no link.
      const saved = page.waitForEvent('download', { timeout: 120000 });
      await page.evaluate(() => {
        const press = (name) => document.querySelector(name).click(), enter = (name, value) => { const field = document.querySelector(name); field.value = value; field.dispatchEvent(new Event('change', { bubbles: true })); };
        press('[data-export2]');
        press('[data-clip-right]');
        enter('[data-trim-end]', '0.5');
        enter('[data-resolution]', '480');
        press('[data-clip-del]');
      });
      const name = path('changed.mp4');
      await (await saved).saveAs(name);
      const { size, picture } = streams(name);
      assert.equal(size, '320x240');
      near(picture, 3, 0.04, 'length');
      assert.deepEqual([15, 45, 80].map((number) => at(frameOf(name, number, 32, 24), 32, 16, 12)), ['red', 'blue', 'blue']);
    },
  },
  {
    name: 'LK-446 a clip that is rotated and flipped is exported as the preview shows it',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'quad-silent.mp4');
      await set(page, '[data-trim-end]', '0.2');
      const expected = { '90 h': 'red blue green yellow', '90 v': 'yellow green blue red', '180 h': 'blue yellow red green' };
      let turned = 0;
      for (const [key, wanted] of Object.entries(expected)) {
        const [angle, side] = key.split(' ');
        for (; turned < angle; turned += 90) await click(page, '[data-rot="90"]');
        await click(page, `[data-flip=${side}]`);
        await wait(300);
        const shown = await preview(page), [w, h] = angle % 180 ? [240, 320] : [320, 240];
        const name = await exported(page), seen = corners(shown.pixels, shown.w, shown.h);
        assert.deepEqual([streams(name).size, corners(frameOf(name, 2, w, h), w, h)], [`${w}x${h}`, seen], `export and preview, ${key}`);
        assert.equal(seen, wanted, 'preview ' + key);
        await click(page, `[data-flip=${side}]`);
      }
    },
  },
  {
    name: 'LK-447 Save frame has the rotation, the crop, the text and the size of the export',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'beep.mp4');
      await click(page, '[data-video-tool=crop]');
      await click(page, '[data-crop-mode]');
      await drag(page, [0.1, 0.1], [0.7, 0.8]);
      await click(page, '[data-video-tool=select]');
      await click(page, '[data-rot="90"]');
      await set(page, '[data-overlay-text]', 'Привет');
      await seek(page, 1.504);
      await click(page, '[data-export-frame]');
      const frame = await result(page);
      await page.evaluate(() => { document.querySelector('[data-export-status]').textContent = ''; });
      const video = await exported(page), { size } = streams(video), [w, h] = size.split('x').map(Number);
      assert.deepEqual([streams(frame).size, w < h], [size, true]);
      const [[still], [moving]] = [await shownFile(page, frame, w, h), await shownFile(page, video, w, h, [1.504])];
      near(apart(still, moving), 0, 4, 'difference between the frame and the export on the screen');
      // The players of Apple show a film lighter than a picture with the same numbers.
      if (!onMac) near(apart(raw(frame, 'null'), frameOf(video, 45, w, h)), 0, 4, 'difference between the frame and the export');
    },
  },
  {
    name: 'LK-448 LK-829 new projects get the shape that the dialog names',
    async run({ open }) {
      const { page } = await enter(open);
      const height = async (value) => { await set(page, '[data-resolution]', value); };
      await click(page, '[data-create-open]');
      await click(page, '[data-project-preset^="21x9"]');
      assert.match(await text(page, '[data-create-summary]'), /^21:9 at 1080p/);
      await click(page, '[data-create-go]');
      assert.match(await text(page, '[data-project-info]'), /aspect 21:9 at 1080p/);
      await height('480');
      await add(page, 'red.mp4');
      assert.equal(streams(await exported(page)).size, '1120x480');
      await page.evaluate(() => { document.querySelector('[data-export-status]').textContent = ''; });
      await click(page, '[data-create-open]');
      for (const [side, value] of [['aw', '1'], ['ah', '1'], ['res', 'orig']]) await set(page, `[data-create-${side}]`, value);
      assert.match(await text(page, '[data-create-summary]'), /1:1/);
      await click(page, '[data-create-go]');
      await add(page, 'red.mp4');
      assert.equal(streams(await exported(page)).size, '240x240');
      // The preset takes the shape of the first clip as well.
      await click(page, '[data-create-open]');
      await click(page, '[data-project-preset$=":orig"]');
      await click(page, '[data-create-go]');
      await add(page, 'red.mp4');
      assert.match(await text(page, '[data-project-info]'), /matches first clip\. Export size 320 × 240\./);
    },
  },
  {
    name: 'LK-822 the lengths on the cards and of the timeline count the speed',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'quad.mp4', 'red.mp4');
      await set(page, '[data-speed]', '2');
      assert.match(await text(page, '[data-timeline-info]'), /0:04\.5 total/);
      assert.match(await text(page, '.clip-card small'), /^0:01\.5 ·/);
      await set(page, '[data-speed]', '0.5');
      assert.match(await text(page, '[data-timeline-info]'), /0:09 total/);
    },
  },
  {
    name: 'LK-824 files that cannot be added stay named, and clips without a visible picture too',
    async run({ open }) {
      const broken = path('broken.mp4');
      writeFileSync(broken, 'no video');
      const { page } = await enter(open);
      await add(page, broken, 'red.mp4', 'sound.mp4', 'old.mp4');
      await wait(800);
      const status = await text(page, '[role=status]');
      assert.match(status, /^Added 2 clips/);
      assert.match(status, /Could not read broken\.mp4\./);
      assert.match(status, /sound\.mp4 has no picture\./);
      // Safari on a Mac can show this old kind of video.
      const shown = await page.evaluate(() => document.createElement('video').canPlayType('video/mp4; codecs="mp4v.20.9"'));
      if (shown) assert.doesNotMatch(status, /old\.mp4/); else assert.match(status, /cannot show the picture of old\.mp4/);
      const name = await exported(page);
      assert.equal(corners(frameOf(name, 120, 320, 240), 320, 240), 'red green blue yellow');
    },
  },
  {
    name: 'LK-825 nothing of the last clip stays after it was removed',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'quad.mp4');
      await set(page, '[data-overlay-text]', 'Hello');
      await click(page, '[data-video-tool=crop]');
      await click(page, '[data-crop-mode]');
      await drag(page, [0.2, 0.2], [0.7, 0.7]);
      await click(page, '[data-clip-del]');
      assert.deepEqual(await page.evaluate(() => ['[data-text-marker]', '[data-crop-box]'].map((name) => document.querySelector(name).hidden)), [true, true]);
      assert.doesNotMatch(await text(page, '[data-time-display]'), /clip/);
      assert.equal(await text(page, '[data-crop-info]'), 'No crop set.');
      assert.equal(await one(page, '[data-overlay-text]').inputValue(), '');
      const { pixels, w, h } = await preview(page);
      assert.equal(corners(pixels, w, h), 'black black black black');
    },
  },
  {
    name: 'LK-826 quality 0 gives the best picture',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'beep.mp4');
      await set(page, '[data-trim-end]', '0.5');
      const sizes = [];
      for (const quality of ['0', '1', '']) {
        await set(page, '[data-crf]', quality);
        const name = await exported(page);
        sizes.push(statSync(name).size);
        // Phones and many players cannot show the lossless kind of H.264.
        assert.match(read(name).streams[0].profile, /^(High|Main|Constrained Baseline)$/);
      }
      assert.ok(sizes[0] > sizes[1] && sizes[1] > 2 * sizes[2], sizes.join());
    },
  },
  {
    name: 'LK-827 every picture of a slowed-down 60 fps clip is exported',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'sixty.mp4');
      await set(page, '[data-speed]', '0.5');
      const name = await exported(page);
      near(streams(name).picture, 2, 0.04, 'length');
      const pixels = raw(name, 'scale=96:54'), size = 96 * 54 * 3, count = pixels.length / size;
      let same = 0;
      for (let i = 1; i < count; i++) {
        let sum = 0;
        for (let k = 0; k < size; k++) sum += Math.abs(pixels[i * size + k] - pixels[(i - 1) * size + k]);
        if (sum / size < 0.3) same++;
      }
      assert.ok(same <= 2, `${same} pictures repeat the one before`);
      assert.equal(count, 60);
    },
  },
  {
    name: 'LK-828 the fades are named after the sound and cannot be set without it, also after a reload',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'quad-silent.mp4', 'quad.mp4');
      const fades = () => page.evaluate(() => ['[data-fade-in]', '[data-fade-out]'].map((name) => { const field = document.querySelector(name); return field.closest('label').textContent.trim() + ' ' + field.disabled; }));
      const check = async () => {
        await click(page, '.clip-card', 0);
        assert.deepEqual(await fades(), ['Audio fade in (s) true', 'Audio fade out (s) true']);
        assert.match(await text(page, '[data-clip-info]'), /no sound/);
        await click(page, '.clip-card', 1);
        assert.deepEqual(await fades(), ['Audio fade in (s) false', 'Audio fade out (s) false']);
      };
      await check();
      await saved(page, (state) => state.clips.length === 2);
      await reload(page);
      await check();
    },
  },
  {
    name: 'mono sound is exported at its own level',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'mono.mp4');
      const name = await exported(page), own = level(samples(file('mono.mp4')));
      for (const channel of [0, 1]) near(level(samples(name, channel)), own, 0.2, `level of channel ${channel + 1} in dB`);
    },
  },
  {
    name: 'volume and fades are as loud in the export as entered',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'red.mp4', 'blue.mp4');
      for (const [field, value] of [['volume', '50'], ['speed', '2'], ['fade-in', '1']]) await set(page, `[data-${field}]`, value);
      await click(page, '.clip-card', 1);
      await set(page, '[data-mute]', true);
      const heard = samples(await exported(page)), own = level(samples(file('red.mp4'))), part = (from, to) => level(heard.slice(from * 8000, to * 8000));
      // The fade takes one second, also at this speed.
      near(part(1.05, 1.4), own - 6.02, 0.3, 'level after the fade');
      near(part(0.45, 0.55), own - 12.04, 1, 'level in the middle of the fade');
      assert.ok(part(1.6, 3.4) < -70, 'a muted clip is silent');
    },
  },
  {
    name: 'LK-442 LK-443 LK-446 frames of a mixed timeline are the same in the preview and in the export', timeout: 200000,
    async run({ open }) {
      const { page } = await enter(open, { viewport: { width: 1500, height: 1300 } });
      await add(page, 'beep.mp4', 'tall.mp4', 'sixty.mp4', 'quad.mp4');
      await set(page, '[data-overlay-text]', 'Hello Привет');
      await set(page, '[data-trim-start]', '1.5');
      await click(page, '.clip-card', 1);
      await click(page, '[data-rot="90"]');
      await click(page, '[data-flip=h]');
      await set(page, '[data-speed]', '0.5');
      await click(page, '.clip-card', 2);
      await click(page, '[data-flip=v]');
      await set(page, '[data-speed]', '2');
      await click(page, '.clip-card', 3);
      await click(page, '[data-video-tool=crop]');
      await click(page, '[data-crop-mode]');
      await drag(page, [0.2, 0.1], [0.9, 0.7]);
      await click(page, '[data-video-tool=select]');
      await click(page, '[data-rot="-90"]');
      await set(page, '[data-crf]', '8');
      // The numbers below count 30 pictures per second.
      await set(page, '[data-fps]', '30');
      const name = await exported(page);
      const { size, picture, sound } = streams(name), [w, h] = size.split('x').map(Number);
      // 2.5 s, 4 s, 0.5 s and 3 s.
      near(picture, 10, 0.04, 'length of the picture');
      near(sound, 10, 0.04, 'length of the sound');
      const differences = [], previews = [], times = [];
      for (const [i, trim, speed, length, first] of [[0, 1.5, 1, 2.5, 0], [1, 0, 0.5, 4, 75], [2, 0, 2, 0.5, 195], [3, 0, 1, 3, 210]]) {
        await click(page, '.clip-card', i);
        await set(page, '[data-preview-zoom]', '100');
        for (const share of [0, 0.5, 0.9]) {
          const number = Math.floor(length * share * 30);
          await seek(page, trim + (number / 30) * speed + 0.004);
          const shown = await preview(page);
          assert.deepEqual([shown.w, shown.h], [w, h]);
          if (!onMac) differences.push(apart(frameOf(name, first + number, w, h), shown.pixels));
          previews.push(shown.pixels);
          times.push((first + number) / 30 + 0.004);
        }
      }
      const films = await shownFile(page, name, w, h, times);
      for (const [label, values] of [['numbers in the file', differences], ['on the screen', previews.map((pixels, i) => apart(pixels, films[i]))]]) {
        const all = `${label}, mean difference per color value of 255: ` + values.map((value) => value.toFixed(2)).join(' ');
        if (process.env.LOCALKIT_TEST_DETAILS) console.log(all);
        assert.ok(values.every((value) => value < 6), all);
      }
    },
  },
  {
    name: 'the timeline is used with the keyboard',
    async run({ open }) {
      const { page } = await enter(open);
      await add(page, 'quad.mp4', 'red.mp4', 'blue.mp4');
      const cards = () => page.evaluate(() => [...document.querySelectorAll('[data-clip]')].map((card) => card.querySelector('strong').textContent.replace(/^\d+\. |\.mp4$/g, '') + (card.getAttribute('aria-selected') === 'true' ? ' selected' : '') + (card === document.activeElement ? ' focused' : '')));
      await one(page, '[data-clip="0"]').focus();
      for (const [key, wanted] of [
        ['ArrowRight', ['quad', 'red selected focused', 'blue']],
        ['Shift+ArrowRight', ['quad', 'blue', 'red selected focused']],
        ['Home', ['quad selected focused', 'blue', 'red']],
        ['End', ['quad', 'blue', 'red selected focused']],
        ['Delete', ['quad', 'blue selected focused']],
        ['Control+z', ['quad', 'blue', 'red selected focused']],
      ]) {
        await page.keyboard.press(key);
        assert.deepEqual(await cards(), wanted, key);
      }
      await page.keyboard.press('Space');
      await page.waitForFunction(() => document.querySelector('[data-play]').textContent === 'Pause');
      // Only one card is a stop for the Tab key.
      assert.equal(await page.locator('[data-clip][tabindex="0"]').count(), 1);
    },
  },
  {
    name: 'on a phone the cards are in one row, and text and crop are set with a finger',
    async run({ open }) {
      const { page } = await enter(open, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } });
      await add(page, 'quad.mp4', 'red.mp4', 'blue.mp4', 'red.mp4');
      const rows = await page.evaluate(() => new Set([...document.querySelectorAll('[data-clip]')].map((card) => card.offsetTop)).size);
      assert.equal(rows, 1);
      await click(page, '[data-clip]', 3);
      const seen = await page.evaluate(() => { const card = document.querySelector('[data-clip="3"]').getBoundingClientRect(); return [card.left >= 0 && card.right <= innerWidth, document.documentElement.scrollWidth <= innerWidth]; });
      assert.deepEqual(seen, [true, true]);
      const touch = await page.context().newCDPSession(page);
      const swipe = async (from, to) => {
        await one(page, '[data-stage]').scrollIntoViewIfNeeded();
        const box = await one(page, '[data-stage]').boundingBox(), point = ([x, y]) => [{ x: box.x + box.width * x, y: box.y + box.height * y }];
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(from) });
        for (const share of [0.3, 0.7, 1]) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(from.map((value, i) => value + (to[i] - value) * share)) });
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      };
      await set(page, '[data-overlay-text]', 'Hello');
      await swipe([0.5, 0.85], [0.5, 0.35]);
      await click(page, '[data-video-tool=crop]');
      await click(page, '[data-crop-mode]');
      await swipe([0.1, 0.1], [0.8, 0.6]);
      await saved(page, (state) => state.clips[3]?.crop && state.clips[3].text);
      const { crop, text: moved } = (await stored(page)).clips[3];
      near(moved.y, 0.35, 0.02, 'place of the text');
      for (const [side, value] of [['x', 0.1], ['y', 0.1], ['w', 0.7], ['h', 0.5]]) near(crop[side], value, 0.02, 'crop ' + side);
    },
  },
];
export const checks = list.map((check) => ({ tool: 'video-suite', timeout, ...check }));
