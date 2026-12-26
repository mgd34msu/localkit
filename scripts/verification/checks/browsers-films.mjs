// Films in every browser: colors that stay the same, files that end early or begin later, and sound. Runs in Chromium, Firefox and WebKit.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolCommand } from '../fixtures.mjs';
import { engine } from '../other-browsers.mjs';

let folder;
const made = new Set();
const file = (name, ...how) => {
  if (!folder) {
    folder = mkdtempSync(join(tmpdir(), 'localkit-browsers-films-'));
    process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  }
  const path = join(folder, name);
  if (made.has(name)) return path;
  made.add(name);
  if (how.length > 1) toolCommand('ffmpeg', ['-v', 'error', '-y', ...how, path]); else writeFileSync(path, how[0]);
  return path;
};
const H264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', '-g', '15', '-pix_fmt', 'yuv420p'];

// ---- Eight patches of color, in films that state how they were made or do not
const PATCHES = ['808080', '404040', 'c0c0c0', 'c04020', '20c0a0', '4060c0', 'a0a020', '804080'];
const patches = ([w, h]) => ['-f', 'lavfi', '-i', `color=black:s=${w}x${h}:r=15:d=2,format=rgb24,${PATCHES.map((color, i) => `drawbox=x=${i % 4}*iw/4:y=${i >> 2}*ih/2:w=iw/4:h=ih/2:c=0x${color}:t=fill`).join()}`];
const SMALL = [320, 160], LARGE = [1280, 720];
// `stated` is the name for the matrix, the primaries and the curve, or a list of the three.
const colored = (name, size, matrix, stated) => {
  const [space, primaries = space, curve = space] = [stated].flat();
  const raw = file(`${name}.yuv`, ...patches(size), '-vf', `scale=out_color_matrix=${matrix}:out_range=tv,format=yuv420p`, '-f', 'rawvideo');
  return file(`${name}.mp4`, '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', size.join('x'), '-r', '15', '-i', raw, ...(stated ? ['-vf', `setparams=colorspace=${space}:color_primaries=${primaries}:color_trc=${curve}:range=tv`] : []), ...H264);
};
const picture = () => file('patches.png', ...patches(LARGE), '-frames:v', '1');
// The colors of the patches as this browser shows a film or a picture.
const seen = async (page, name, half) => {
  await page.evaluate(() => { document.body.append(Object.assign(document.createElement('input'), { type: 'file', id: 'made-file' })); });
  await page.locator('#made-file').setInputFiles(name);
  // Safari shows an MP4 film lighter than the numbers that it puts on a canvas, unless it has the curve of pictures. browsers-safari.mjs looks at the screen.
  const isLighter = engine === 'safari' && /\.(?:mp4|mov)$/.test(name) && !/iec61966/.test(toolCommand('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=color_transfer', '-of', 'csv=p=0', name]));
  return page.evaluate(async ([half, isLighter, isSafari]) => {
    const [file] = document.querySelector('#made-file').files, isFilm = /\.(?:mp4|webm|mov)$/.test(file.name), node = document.createElement(isFilm ? 'video' : 'img');
    node.style.cssText = 'position: fixed; left: 0; top: 0; width: 320px; height: 180px; z-index: 99999';
    if (isFilm) Object.assign(node, { muted: true, playsInline: true, preload: 'auto' });
    // Safari 27 stops the tab when a WebM film has a place on the page, see src/shared/film-player.js.
    if (isSafari && /\.webm$/.test(file.name)) node.style.display = 'none';
    document.body.append(node);
    await new Promise((resolve, reject) => { node[isFilm ? 'onloadeddata' : 'onload'] = resolve; node.onerror = () => reject(new Error('The browser does not show ' + file.name)); node.src = URL.createObjectURL(file); });
    if (isFilm) await new Promise((resolve) => { node.requestVideoFrameCallback(() => setTimeout(resolve, 50)); node.currentTime = 0.51; setTimeout(resolve, 3000); });
    const w = node.videoWidth || node.naturalWidth, h = node.videoHeight || node.naturalHeight, context = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', { willReadFrequently: true });
    context.drawImage(node, 0, 0, w, h);
    const colors = Array.from({ length: 8 }, (_, i) => [...context.getImageData(half === 0 ? w / 2 : (i % 4 + 0.5) * w / 4, half === 0 ? h / 2 : ((i >> 2) + 0.5) * h / 2 / half, 1, 1).data.subarray(0, 3)]);
    node.remove();
    document.querySelector('#made-file').remove();
    return isLighter ? colors.map((color) => color.map((value) => { const light = (value / 255) ** 1.961; return Math.round(255 * (light <= 0.0031308 ? 12.92 * light : 1.055 * light ** (1 / 2.4) - 0.055)); })) : colors;
  }, [half === 'middle' ? 0 : half ? 2 : 1, isLighter, engine === 'safari']);
};
const alike = (actual, expected, most, label) => {
  const worst = Math.max(...actual.flatMap((color, i) => color.map((value, k) => Math.abs(value - expected[i][k]))));
  assert.ok(worst <= most, `${label}: ${worst} apart, ${actual.map((color) => color.join('.')).join(' ')} instead of ${expected.map((color) => color.join('.')).join(' ')}`);
};

// ---- Tools
const one = (page, selector) => page.locator('#tool-widget ' + selector).first();
const press = (page, selector) => one(page, selector).evaluate((node) => node.click());
const put = (page, name, value) => one(page, `[data-${name}]`).evaluate((node, text) => { node.value = text; node.dispatchEvent(new Event('input', { bubbles: true })); node.dispatchEvent(new Event('change', { bubbles: true })); }, String(value));
const status = (page) => one(page, '[role=status]').textContent();
const says = (page, pattern, timeout = 40000) => page.waitForFunction((wanted) => new RegExp(wanted).test(document.querySelector('#tool-widget [role=status]')?.textContent), pattern.source, { timeout });
const add = async (page, ...names) => {
  await one(page, '[data-add-clips]').setInputFiles(names);
  await says(page, /^(Added|Could not)/);
  assert.match(await status(page), /^Added/);
};
// Three seconds in red, green and blue, with sound.
const signal = (name, ...how) => file(name, '-f', 'lavfi', '-i', "color=red:s=320x180:r=10:d=3,drawbox=c=lime:t=fill:enable='between(t,0.95,1.95)',drawbox=c=blue:t=fill:enable='gte(t,1.95)'", '-f', 'lavfi', '-i', 'sine=d=3', '-c:a', 'aac', '-pix_fmt', 'yuv420p', ...how);
// Plays a clip to its end and returns what the Studio says then. From 0.9 seconds on the page is `busy` for so many milliseconds.
const playToEnd = async (page, busy = 0) => {
  await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = ''; });
  await press(page, '[data-play]');
  await page.evaluate(async (busy) => {
    const video = document.querySelector('[data-preview]'), next = () => new Promise((done) => setTimeout(done, 20));
    while (busy && video.currentTime < 0.9) await next();
    for (const from = performance.now(); performance.now() - from < busy;);
    while (document.querySelector('[data-play]').textContent !== 'Play') await next();
  }, busy);
  await page.waitForTimeout(1000);
  return status(page);
};
let results = 0;
const keep = async (link) => {
  const { name, data } = await link.evaluate(async (node) => { const bytes = new Uint8Array(await (await fetch(node.href)).arrayBuffer()); return { name: node.download, data: btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')) }; });
  return file(`${++results}-${name}`, Buffer.from(data, 'base64'));
};
const result = async (page, button) => {
  await page.evaluate(() => { document.querySelector('[data-export-status]').textContent = ''; });
  await press(page, button);
  await page.waitForFunction(() => /^(Exported|Export failed|Frame saved|Frame grab failed)/.test(document.querySelector('[data-export-status]').textContent), null, { timeout: 100000 });
  assert.match(await one(page, '[data-export-status]').textContent(), /^(Exported|Frame saved)/);
  return keep(one(page, '[data-export-link] a'));
};
const run = async (session, tool, values) => {
  const { files } = await session.runTool(tool, values);
  return file(`${++results}-${files[0].name.replace(/.*\//, '')}`, Buffer.from(files[0].bytes));
};
const shown = (page) => page.evaluate(async () => {
  const video = document.querySelector('[data-preview]'), context = Object.assign(document.createElement('canvas'), { width: 320, height: 180 }).getContext('2d');
  for (let waited = 0; (video.readyState < 2 || video.seeking) && waited < 5000; waited += 50) await new Promise((done) => setTimeout(done, 50));
  await new Promise((done) => setTimeout(done, 400));
  context.drawImage(video, 0, 0, 320, 180);
  return context.getImageData(160, 90, 1, 1).data[3] > 0;
});

const list = [
  {
    tool: 'video-suite',
    name: 'exports of the Video Studio have the colors of the clips, also together with clips of another kind',
    async run({ open }) {
      const session = await open(), page = await session.openTool('video-suite'), large = colored('large', LARGE, 'bt709'), stated = colored('stated', LARGE, 'bt709', 'bt709'), wanted = await seen(page, stated);
      await add(page, large, colored('small', SMALL, 'bt601'));
      for (const clip of [0, 1]) {
        await page.locator('.clip-card').nth(clip).click();
        alike(await seen(page, await result(page, '[data-export-frame]')), wanted, 6, `saved frame of clip ${clip + 1}`);
      }
      await put(page, 'resolution', '480');
      await put(page, 'crf', '4');
      for (const [format, most] of [['mp4', 6], ['webm', 6], ['gif', 8]]) {
        await put(page, 'format', format);
        alike(await seen(page, await result(page, '[data-export2]')), wanted, most, format);
      }
      // A text has the color that was chosen for it.
      await page.locator('.clip-card').nth(0).click();
      for (const [name, value] of [['overlay-text', '█'], ['overlay-size', 400], ['overlay-color', '#20c0a0'], ['text-x', 50], ['text-y', 50], ['format', 'mp4']]) await put(page, name, value);
      const [middle] = await seen(page, await result(page, '[data-export2]'), 'middle');
      alike([middle], [[32, 192, 160]], 12, 'text');
    },
  },
  {
    tool: 'video-resize',
    name: 'the tools for films keep the colors, in films and in pictures, also when the size changes',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('word-counter');
      const large = colored('large', LARGE, 'bt709'), wanted = await seen(page, colored('stated', LARGE, 'bt709', 'bt709'));
      const small = colored('small', SMALL, 'bt601');
      const check = async (tool, values, most = 6, half, like = wanted) => {
        const name = await run(session, tool, values);
        alike(await seen(await session.openTool('word-counter'), name, half), like, most, `${tool} ${JSON.stringify({ ...values, files: undefined, other: undefined })}`);
      };
      await check('video-resize', { files: [large], w: 320 });
      await check('video-compare', { files: [large], other: [small], layout: 'Stacked' }, 6, true);
      await check('video-joiner', { files: [large, small] });
      await check('video-to-gif', { files: [large], duration: 1, width: 320 }, 8);
      await check('filmstrip-sheet', { files: [large], frames: 1, columns: 1 }, 8);
      await check('timelapse', { files: [picture()], fps: 1 }, 8, false, await seen(await session.openTool('word-counter'), picture()));
    },
  },
  {
    tool: 'video-frames',
    name: 'pictures, joined films and letters have the colors that the browser shows in a film with wide colors',
    async run({ open }) {
      // Chromium brings the primaries and the curve that a film states into those of the screen, when it states both. Firefox does not.
      const film = (name, primaries, curve, size = LARGE) => colored(name, size, 'bt709', ['bt709', primaries, curve]);
      const wide = colored('wide', LARGE, 'bt2020', ['bt2020nc', 'bt2020', 'bt2020-10']), phone = film('phone', 'smpte432', 'iec61966-2-1'), pal = film('pal', 'bt470bg', 'bt709'), old = film('old', 'bt470bg', 'bt470bg'), half = film('half', 'smpte432', 'unknown');
      const plain = colored('stated', LARGE, 'bt709', 'bt709'), session = await open(), faults = [];
      const look = async (...what) => seen(await session.openTool('word-counter'), ...what);
      // One step near black becomes several when Chromium converts it, and it does so with 8 bits. Unconverted colors are more than 30 apart.
      const compare = async (label, like, ...what) => { try { alike(await look(...what), await look(like), 12, label); } catch (error) { faults.push(error.message); } };
      for (const [tool, name, values, isHalf] of [
        ['video-frames', wide, { count: 1 }], ['video-frames', old, { count: 1 }], ['video-frames', half, { count: 1 }], ['video-thumbnails', phone, { count: 1 }], ['video-to-gif', pal, { duration: 1, width: 320 }],
        ['video-to-webp', wide, { width: 320 }], ['sticker-maker', film('square', 'smpte432', 'bt709', [640, 640]), { format: 'WebP' }],
        ['video-joiner', wide, { files: [wide, plain] }], ['video-joiner', half, { files: [half, plain] }], ['video-compare', phone, { other: [plain], layout: 'Stacked' }, true],
      ]) await compare(`${tool} with ${name.split('/').at(-1)}`, name, await run(session, tool, { files: [name], ...values }), isHalf);
      // The clips keep their colors when they agree. Then the letters have to be brought into those.
      const page = await session.openTool('video-suite');
      await add(page, wide);
      const frame = await result(page, '[data-export-frame]');
      for (const [name, value] of [['overlay-text', '█'], ['overlay-size', 400], ['overlay-color', '#20c0a0'], ['text-x', 50], ['text-y', 50], ['crf', 4], ['format', 'mp4']]) await put(page, name, value);
      const titled = await result(page, '[data-export2]'), [middle] = await look(titled, 'middle');
      await compare('saved frame', wide, frame);
      try { alike([middle], [[32, 192, 160]], 12, 'text'); } catch (error) { faults.push(error.message); }
      assert.equal(faults.join('\n'), '');
    },
  },
  {
    tool: 'subtitle-burner',
    name: 'burned subtitles have the colors that the file gives them, in films with usual and with wide colors',
    async run({ open }) {
      const films = [colored('stated', LARGE, 'bt709', 'bt709'), colored('wide', LARGE, 'bt2020', ['bt2020nc', 'bt2020', 'bt2020-10']), colored('pal', LARGE, 'bt709', ['bt709', 'bt470bg', 'bt709'])], session = await open(), faults = [];
      // Safari puts the numbers of the last two on a canvas as they are, but not on the screen. WebKit on a Mac converts them on both.
      if (/^(?:safari|iphone)$/.test(engine)) films.length = 1;
      // The engine draws the first one, and the browser the second one, because the font of the engine lacks its sign.
      const cues = { engine: '{\\an5\\1c&HA0C020&\\p1}m 0 0 l 400 0 400 300 0 300', browser: '{\\an5\\fs500\\1c&HA0C020&}█', style: '{\\an5\\p1}m 0 0 l 400 0 400 300 0 300' };
      const styled = (cue) => `[Script Info]\nScriptType: v4.00+\nPlayResX: 1280\nPlayResY: 720\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,40,&H00A0C020,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,${cue}\n`;
      for (const film of films) for (const [kind, cue] of Object.entries(cues)) {
        const made = await run(session, 'subtitle-burner', { files: [film], subs: { name: kind + '.ass', mimeType: 'text/plain', buffer: Buffer.from(styled(cue)) }, format: 'MP4' });
        const [middle] = await seen(await session.openTool('word-counter'), made, 'middle');
        try { alike([middle], [[32, 192, 160]], 12, `${kind} in ${film.split('/').at(-1)}`); } catch (error) { faults.push(error.message); }
      }
      assert.equal(faults.join('\n'), '');
    },
  },
  {
    tool: 'video-suite',
    name: 'a film that was cut off, and one with longer subtitles, are named with the place at which the picture ends',
    async run({ open }) {
      const page = await (await open({ plainHttp: true })).openTool('video-suite');
      const whole = readFileSync(file('whole.mp4', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10:d=4', ...H264, '-movflags', '+faststart')), cut = file('cut.mp4', whole.subarray(0, whole.length / 2));
      const words = file('words.srt', Buffer.from('1\n00:00:00,000 --> 00:00:04,000\nlong\n'));
      const titled = file('titled.mp4', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10:d=1', '-i', words, '-map', '0', '-map', '1', ...H264, '-c:s', 'mov_text');
      await add(page, cut);
      await press(page, '[data-play]');
      await says(page, /"cut\.mp4" ends at 0:0[12]\.\d, although it states 0:04\..* The file may be damaged or incomplete\.$/);
      await press(page, '[data-clear-clips]');
      await add(page, titled);
      // Chromium does not count the subtitles.
      if ((await one(page, '.clip-card small').textContent()).startsWith('0:01 ')) return;
      await press(page, '[data-play]');
      await says(page, /^The picture of "titled\.mp4" ends at 0:01\.0\.$/);
    },
  },
  {
    tool: 'video-suite',
    name: 'a clip without a preview plays to its end without a message, and its pictures are saved',
    async run({ open }) {
      const page = await (await open()).openTool('video-suite');
      // Few browsers can show this kind of picture. Its sound plays.
      await add(page, signal('old.mp4', '-c:v', 'mpeg4', '-q:v', '2'));
      assert.equal(await playToEnd(page), '');
      await press(page, '[data-stop]');
      for (const button of ['step-fwd', 'step-fwd', 'frame-back']) { await press(page, `[data-${button}]`); await page.waitForTimeout(500); }
      const [color] = await seen(page, await result(page, '[data-export-frame]'));
      assert.ok(color[1] > 200 && color[0] < 60 && color[2] < 60, `the picture before 2 seconds is ${color}`);
    },
  },
  {
    tool: 'video-suite',
    name: 'a film is not called damaged when the page is busy at the end of its clip',
    async run({ open }) {
      const page = await (await open()).openTool('video-suite');
      await add(page, signal('new.mp4', ...H264));
      await put(page, 'trim-end', 2);
      assert.equal(await playToEnd(page, 1300), '');
    },
  },
  {
    tool: 'video-suite',
    name: 'a film whose pictures the browser cannot decode is added, also when it says so only after the size',
    async run({ open }) {
      // Safari on a Mac without AV1 does this. The lists of the file are read slowly here, so that the error comes first.
      const init = () => {
        const { slice, arrayBuffer } = Blob.prototype;
        Blob.prototype.slice = function (...area) { return Object.assign(slice.apply(this, area), { isPart: true }); };
        Blob.prototype.arrayBuffer = async function () { if (this.isPart) await new Promise((done) => setTimeout(done, 200)); return arrayBuffer.call(this); };
        const create = document.createElement;
        document.createElement = function (name, ...more) { const node = create.call(this, name, ...more); if (name === 'video') node.addEventListener('loadedmetadata', () => { if (!node.isConnected) setTimeout(() => node.dispatchEvent(new Event('error')), 20); }); return node; };
      };
      const page = await (await open({ init })).openTool('video-suite'), film = file('plain.mp4', '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=30:d=3', '-f', 'lavfi', '-i', 'sine=440:d=3:r=48000', ...H264, '-c:a', 'aac');
      await page.locator('[data-add-clips]').setInputFiles(film);
      await page.waitForFunction(() => /^(?:Added|Could)/.test(document.querySelector('#tool-widget [role=status]').textContent));
      assert.match(await page.locator('#tool-widget [role=status]').textContent(), /^Added 1 clip/);
    },
  },
  {
    tool: 'video-suite',
    name: 'a film whose times begin at 10 seconds is on the screen after it was added and after every jump',
    async run({ open }) {
      const page = await (await open()).openTool('video-suite'), film = file('plain.mp4', '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=30:d=3', '-f', 'lavfi', '-i', 'sine=440:d=3:r=48000', ...H264, '-c:a', 'aac');
      const later = file('later.mp4', '-copyts', '-i', film, '-c', 'copy', '-output_ts_offset', '10');
      // The sound begins half a second before the picture.
      const early = file('early.mp4', '-copyts', '-i', later, '-itsoffset', '9.5', '-i', film, '-map', '0:v', '-map', '1:a', '-c', 'copy');
      for (const [name, isThere] of [[later, true], [early, false]]) {
        await add(page, name);
        const begin = Math.ceil(Number(await one(page, '[data-trim-start]').inputValue()));
        if (isThere) assert.equal(await shown(page), true, 'after it was added');
        for (const at of [begin + 1, begin + 2, begin + 1.5]) {
          await put(page, 'trim-start', at);
          assert.equal(await shown(page), true, `${name.split('/').at(-1)} at ${at}`);
        }
        await press(page, '[data-clear-clips]');
      }
    },
  },
  {
    tool: 'video-suite',
    name: 'a file that the browser never opens does not hold up the next one',
    async run({ open }) {
      const init = () => {
        const { set, get } = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
        let isFirst = true;
        Object.defineProperty(HTMLMediaElement.prototype, 'src', { configurable: true, get, set(value) { if (isFirst) { isFirst = false; setTimeout(() => this.dispatchEvent(new Event('stalled'))); } else set.call(this, value); } });
      };
      const page = await (await open({ init })).openTool('video-suite'), film = file('plain.mp4', '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=30:d=3', '-f', 'lavfi', '-i', 'sine=440:d=3:r=48000', ...H264, '-c:a', 'aac');
      await one(page, '[data-add-clips]').setInputFiles([film, film]);
      await says(page, /^Added 1 clip .*Could not read plain\.mp4\. This browser cannot play it\./);
    },
  },
  {
    tool: 'audio-suite',
    name: 'the short fades of a trimmed track are the same in every browser',
    async run({ open }) {
      const page = await (await open()).openTool('audio-suite');
      const samples = Int16Array.from({ length: 88200 }, () => 16384), head = Buffer.alloc(44);
      head.write('RIFF'); head.writeUInt32LE(36 + samples.byteLength, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(44100, 24); head.writeUInt32LE(88200, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(samples.byteLength, 40);
      await one(page, '[data-add-tracks]').setInputFiles(file('flat.wav', Buffer.concat([head, Buffer.from(samples.buffer)])));
      await says(page, /^Added 1/);
      await put(page, 'trim-start', 0.5);
      await put(page, 'trim-end', 1.5);
      await one(page, '[data-menu-action="exp:wav"]').evaluate((node) => node.click());
      await says(page, /^Export ready/);
      const data = readFileSync(await keep(one(page, 'a[download]'))), at = (i) => data.readInt16LE(44 + i * 4) / 16384;
      assert.equal((data.length - 44) / 4, 44100);
      for (let i = 0; i < 200; i++) for (const place of [i, 44099 - i]) {
        const expected = Math.min(1, (place < 200 ? i : i + 1) / 132);
        assert.ok(Math.abs(at(place) - expected) < 0.0003, `sample ${place}: ${at(place)} instead of ${expected}`);
      }
    },
  },
  {
    tool: 'audio-suite',
    name: 'Play in the Audio Studio says that there is no sound output',
    async run({ open }) {
      // Firefox never answers then.
      const page = await (await open({ init: () => { AudioContext.prototype.resume = () => new Promise(() => {}); } })).openTool('audio-suite');
      await one(page, '[data-add-tracks]').setInputFiles(file('tone.wav', '-f', 'lavfi', '-i', 'sine=440:d=2'));
      await says(page, /^Added 1/);
      await press(page, '[data-play]');
      await says(page, /^This browser found no sound output\. Connect headphones or speakers, or export the mix\.$/);
      assert.deepEqual(await page.evaluate(() => ['play', 'stop'].map((name) => document.querySelector(`[data-${name}]`).disabled)), [false, true]);
    },
  },
];
export const checks = list.map((check) => ({ timeout: 120000, ...check }));
