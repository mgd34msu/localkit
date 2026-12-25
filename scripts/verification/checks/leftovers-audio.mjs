// Audio Studio: selection, typing, trimming, recordings and changes while it plays. Audio and video tools: silence, chapters,
// further tracks, short recordings. Results are compared with ffmpeg and ffprobe.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolCommand } from '../fixtures.mjs';

const timeout = 480000;
const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected} ± ${tolerance}, got ${actual}`);
let folder, count = 0;
const path = (name) => {
  if (!folder) {
    folder = mkdtempSync(join(tmpdir(), 'localkit-leftovers-audio-'));
    process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  }
  return join(folder, name);
};
const made = new Map();
const once = (name, make) => { if (!made.has(name)) { make(path(name)); made.set(name, path(name)); } return made.get(name); };
const ffmpeg = (...args) => toolCommand('ffmpeg', ['-v', 'error', '-y', ...args]);
const lavfi = (filter) => ['-f', 'lavfi', '-i', filter];
const encoded = (name, ...args) => once(name, (to) => ffmpeg(...args, to));
const saved = ({ name, bytes }) => { const to = path(`${++count}-${name}`); writeFileSync(to, bytes); return to; };
const probe = (file) => JSON.parse(toolCommand('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-show_chapters', '-of', 'json', file]));
const seconds = (file) => Number(probe(file).format.duration);
const chaptersOf = (file) => probe(file).chapters.map(({ start_time: from, end_time: to, tags }) => [tags.title, Math.round(from * 10) / 10, Math.round(to * 10) / 10]);
const tracksOf = (file) => probe(file).streams.filter((stream) => stream.codec_type !== 'data').map((stream) => (stream.disposition.attached_pic ? 'cover' : stream.codec_type)).join(' ');
const cuesOf = (file) => [...ffmpeg('-i', file, '-map', '0:s:0', '-f', 'srt', '-').toString().matchAll(/(\d+):(\d+):(\d+),(\d+) --> (\d+):(\d+):(\d+),(\d+)\n(.*)/g)]
  .map(([, h, m, s, ms, h2, m2, s2, ms2, text]) => [Math.round((h * 3600 + m * 60 + Number(s) + ms / 1000) * 10) / 10, Math.round((h2 * 3600 + m2 * 60 + Number(s2) + ms2 / 1000) * 10) / 10, text.replace(/<[^>]*>/g, '')]);
const marks = (name, list) => once(name, (to) => writeFileSync(to, ';FFMETADATA1\n' + list.map(([title, from, end]) => `[CHAPTER]\nTIMEBASE=1/1\nSTART=${from}\nEND=${end}\ntitle=${title}\n`).join('')));
const cover = () => encoded('cover.jpg', ...lavfi('color=red:s=64x64'), '-frames:v', '1');
// Sound with two pauses, 1 to 2.5 s and 5 to 7 s
const book = () => encoded('book.m4a', ...lavfi("aevalsrc='if(between(t,1,2.5)+between(t,5,7),0,0.4*sin(2*PI*440*t))|if(between(t,1,2.5)+between(t,5,7),0,0.4*sin(2*PI*660*t))':s=44100:d=10"), '-i', marks('book.txt', [['One', 0, 4], ['Two', 4, 8], ['Three', 8, 10]]), '-map', '0', '-map_chapters', '1');
const srt = () => once('film.srt', (to) => writeFileSync(to, '1\n00:00:00,000 --> 00:00:01,500\nFirst\n\n2\n00:00:02,000 --> 00:00:03,000\nSecond\n\n3\n00:00:05,000 --> 00:00:06,000\nThird\n'));
const film = () => encoded('film.mkv', ...lavfi('testsrc2=s=160x120:r=10:d=6'), ...lavfi('sine=440:d=6'), ...lavfi('sine=880:d=6'), '-i', srt(), '-i', marks('film.txt', [['A', 0, 2], ['B', 2, 6]]), '-map', '0', '-map', '1', '-map', '2', '-map', '3', '-map_chapters', '4',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-c:s', 'srt', '-metadata:s:s:0', 'language=fra', '-attach', cover(), '-metadata:s:t', 'mimetype=image/jpeg');
const run = async (open, id, values, options) => {
  const result = await (await open(options)).runTool(id, values, { timeout: 240000 });
  assert.equal(result.error, undefined);
  return { ...result, path: result.files[0] && saved(result.files[0]) };
};

// A 16-bit WAV file. `sample(time, index)` returns the values of all channels.
function wav(name, length, sample, rate = 44100) {
  const frames = Math.round(length * rate), channels = [sample(0, 0)].flat().length, buffer = Buffer.alloc(44 + frames * channels * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + frames * channels * 2, 4);
  buffer.write('WAVEfmt ', 8);
  [[16, 16, 4], [1, 20, 2], [channels, 22, 2], [rate, 24, 4], [rate * channels * 2, 28, 4], [channels * 2, 32, 2], [16, 34, 2]].forEach(([value, at, size]) => buffer.writeUIntLE(value, at, size));
  buffer.write('data', 36);
  buffer.writeUInt32LE(frames * channels * 2, 40);
  for (let i = 0; i < frames; i++) [sample(i / rate, i)].flat().forEach((value, channel) => buffer.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(value * 32768))), 44 + (i * channels + channel) * 2));
  return { name, mimeType: 'audio/wav', buffer };
}
const flat = (level) => () => level;
const status = (page) => page.locator('#tool-widget [role=status]').first().textContent();
const says = (page, words) => page.waitForFunction(([source, flags]) => new RegExp(source, flags).test(document.querySelector('#tool-widget [role=status]')?.textContent), [words.source, words.flags], { timeout: 60000 })
  .catch(async () => assert.fail(`The Studio says "${await status(page)}" instead of ${words}`));
const choose = (page, action) => page.locator(`#tool-widget [data-menu-action="${action}"]`).first().evaluate((node) => node.click());
const add = async (page, ...files) => {
  const before = await page.locator('[data-track-row]').count();
  await page.locator('[data-add-tracks]').setInputFiles(files);
  await page.waitForFunction((wanted) => document.querySelectorAll('[data-track-row]').length === wanted, before + files.length);
};
const studio = async (open, options, ...files) => {
  const session = await open(options), page = await session.openTool('audio-suite');
  if (files.length) await add(page, ...files);
  return { session, page };
};
// The tracks as 'A* 6dB muted', with a star for the selected one.
const tracks = (page) => page.evaluate(() => [...document.querySelectorAll('[data-track-row]')].map((row) => {
  const [, , , gain, ...more] = row.querySelector('small').textContent.split(' · ');
  return [row.querySelector('[data-track-name]').value + (row.classList.contains('is-active') ? '*' : ''), gain, ...more].join(' ');
}));
const fieldOf = (page, name) => page.locator(`#tool-widget [data-${name}]`).inputValue();
const tool = (page, name) => page.locator(`[data-audio-tool=${name}]`).click();
const type = async (page, name, value) => { await page.locator(`#tool-widget [data-${name}]`).fill(String(value)); };
const enter = async (page, name, value) => { await type(page, name, value); await page.keyboard.press('Tab'); };
const wave = async (page, index) => { const canvas = page.locator(`canvas[data-wave="${index}"]`); await canvas.scrollIntoViewIfNeeded(); return canvas.boundingBox(); };
const press = async (page, index, share = 0.5) => { const { x, y, width } = await wave(page, index); await page.mouse.click(x + width * share, y + 30); };
const drag = async (page, index, from, to) => {
  const { x, y, width } = await wave(page, index);
  await page.mouse.move(x + from, y + 30);
  await page.mouse.down();
  await page.mouse.move(x + to * width, y + 30, { steps: 4 });
  await page.mouse.up();
};
// The Studio stores its state 1.2 seconds after an edit. An edit that changes nothing stores nothing.
const stored = async (page) => {
  const from = await page.evaluate(() => Date.now());
  await page.waitForFunction((time) => /"tracks":\[/.test(Object.entries(localStorage).find(([key]) => /autosave-audio/.test(key))?.[1] || '') && Date.now() > time + 4000, from);
};
const reload = async (page) => {
  await stored(page);
  await page.reload();
  await says(page, /^Restored/);
};
const exported = async (page) => {
  await page.evaluate(() => document.querySelectorAll('[data-export-link] a').forEach((link) => link.remove()));
  await choose(page, 'exp:wav');
  const link = page.locator('[data-export-link] a');
  await link.waitFor({ state: 'attached', timeout: 60000 });
  const text = await link.evaluate(async (anchor) => {
    const reader = new FileReader(), blob = await (await fetch(anchor.href)).blob();
    await new Promise((resolve) => { reader.onload = resolve; reader.readAsDataURL(blob); });
    return reader.result.slice(reader.result.indexOf(',') + 1);
  });
  return Buffer.from(text, 'base64');
};
// The highest value of each tenth of a second in a WAV file
const tenths = (bytes, channels = bytes.readUInt16LE(22), rate = bytes.readUInt32LE(24)) => {
  const list = [], step = Math.round(rate / 10) * channels;
  for (let i = 0; i < (bytes.length - 44) / 2; i++) list[Math.floor(i / step)] = Math.max(list[Math.floor(i / step)] || 0, Math.abs(bytes.readInt16LE(44 + i * 2)) / 32768);
  return list;
};
// What reaches the loudspeaker: `window.heard()` is the level of the last moment.
const listen = () => {
  const { connect } = AudioNode.prototype, taps = [];
  AudioNode.prototype.connect = function (to, ...more) {
    if (to instanceof AudioDestinationNode && this.context instanceof AudioContext) {
      const tap = this.context.createAnalyser();
      connect.call(this, tap);
      taps.push(tap);
    }
    return connect.call(this, to, ...more);
  };
  window.heard = () => Math.max(0, ...taps.map((tap) => { const data = new Float32Array(tap.fftSize); tap.getFloatTimeDomainData(data); return Math.max(...data.map(Math.abs)); }));
};
const hears = (page, low, high, when) => page.waitForFunction(([from, to]) => window.heard() >= from && window.heard() <= to, [low, high], { timeout: 20000 })
  .catch(async () => assert.fail(`${when}: the level is ${await page.evaluate(() => window.heard())} instead of ${low} to ${high}`));

export const checks = [
  {
    tool: 'remove-silence', name: 'sounds shorter than the shortest silence stay, and only a quiet recording has nothing left', timeout,
    async run({ open }) {
      const tone = "0.5*sin(2*PI*440*t)";
      const word = encoded('word.wav', ...lavfi(`aevalsrc='if(between(t,0.4,2),0,${tone})':s=44100:d=4`));
      const claps = encoded('claps.wav', ...lavfi(`aevalsrc='if(lt(mod(t,1.3),0.3),${tone},0)':s=44100:d=5.2`));
      near(seconds((await run(open, 'remove-silence', { files: word })).path), 2.4, 0.1, 'a short sound, a pause and a long one');
      near(seconds((await run(open, 'remove-silence', { files: claps })).path), 1.2, 0.2, 'four short sounds');
      const quiet = encoded('quiet.wav', ...lavfi("aevalsrc='0.001*sin(2*PI*440*t)':s=44100:d=2"));
      const { error } = await (await open()).runTool('remove-silence', { files: quiet }, { timeout: 240000 });
      assert.match(error, /quieter than the threshold/);
    },
  },
  {
    tool: 'audio-tempo', name: 'chapters follow another speed, silence that goes, and sound that runs backwards', timeout,
    async run({ open }) {
      assert.deepEqual(chaptersOf((await run(open, 'audio-tempo', { files: book(), speed: 2, format: 'M4A' })).path), [['One', 0, 2], ['Two', 2, 4], ['Three', 4, 5]]);
      assert.deepEqual(chaptersOf((await run(open, 'audio-speed', { files: book(), speed: 0.5, format: 'MP3' })).path), [['One', 0, 8], ['Two', 8, 16], ['Three', 16, 20]]);
      assert.deepEqual(chaptersOf((await run(open, 'remove-silence', { files: book(), format: 'M4A' })).path), [['One', 0, 2.5], ['Two', 2.5, 4.5], ['Three', 4.5, 6.5]]);
      assert.deepEqual(chaptersOf((await run(open, 'reverse-audio', { files: book(), format: 'M4A' })).path), [['Three', 0, 2], ['Two', 2, 6], ['One', 6, 10]]);
      const { path: plain, note } = await run(open, 'audio-tempo', { files: book(), speed: 2, format: 'WAV' });
      assert.deepEqual(chaptersOf(plain), []);
      assert.match(note, /WAV cannot hold them: the chapters/);
    },
  },
  {
    tool: 'audio-joiner', name: 'the chapters of a later file begin behind the files before it, in sound and in video', timeout,
    async run({ open }) {
      const one = encoded('one.wav', ...lavfi('sine=300:d=1'));
      const { path: joined } = await run(open, 'audio-joiner', { files: [one, book()], format: 'M4A' });
      assert.deepEqual(chaptersOf(joined), [['one', 0, 1], ['One', 1, 5], ['Two', 5, 9], ['Three', 9, 11]]);
      const { path: clips } = await run(open, 'video-joiner', { files: [film(), film()], format: 'MKV' });
      assert.deepEqual(chaptersOf(clips), [['A', 0, 2], ['B', 2, 6], ['A', 6, 8], ['B', 8, 12]]);
    },
  },
  {
    tool: 'audio-converter', name: 'the cover picture stays where the format holds it, and what is left out is named', timeout,
    async run({ open }) {
      const song = encoded('song.mp3', ...lavfi('sine=440:d=4'), '-i', cover(), '-map', '0', '-map', '1', '-disposition:v', 'attached_pic', '-c:v', 'copy');
      for (const format of ['MP3', 'M4A', 'FLAC']) {
        const { path: to, note } = await run(open, 'audio-trimmer', { files: song, start: 1, duration: 2, format });
        assert.equal(tracksOf(to), 'audio cover', format);
        near(seconds(to), 2, 0.1, format);
        assert.equal(note, undefined, format);
      }
      const { note } = await run(open, 'audio-converter', { files: song, format: 'OGG' });
      assert.match(note, /OGG cannot hold it: the cover picture/);
      assert.match((await run(open, 'extract-audio', { files: film(), format: 'MP3' })).note, /Only the first of 2 sound tracks/);
    },
  },
  {
    tool: 'video-converter', name: 'subtitles, all sound tracks, the cover picture and chapters stay when a video is converted or cut', timeout,
    async run({ open }) {
      const { path: mp4, note } = await run(open, 'video-converter', { files: film(), format: 'MP4' });
      assert.equal(tracksOf(mp4), 'video audio audio subtitle cover');
      assert.equal(note, undefined);
      assert.deepEqual(cuesOf(mp4), [[0, 1.5, 'First'], [2, 3, 'Second'], [5, 6, 'Third']]);
      const { path: webm, note: left } = await run(open, 'video-converter', { files: film(), format: 'WebM' });
      assert.equal(tracksOf(webm), 'video audio audio subtitle');
      assert.match(left, /WebM cannot hold it: the cover picture/);
      const { path: part } = await run(open, 'video-trim', { files: film(), start: 1, duration: 3, format: 'MKV' });
      assert.equal(tracksOf(part), 'video audio audio subtitle cover');
      assert.deepEqual(cuesOf(part), [[0, 0.5, 'First'], [1, 2, 'Second']]);
      assert.deepEqual(chaptersOf(part), [['A', 0, 1], ['B', 1, 3]]);
      near(seconds(part), 3, 0.15, 'length');
    },
  },
  {
    tool: 'video-speed', name: 'subtitles, chapters and all sound tracks follow the speed of a video', timeout,
    async run({ open }) {
      for (const format of ['MKV', 'MP4']) {
        const { path: fast } = await run(open, 'video-speed', { files: film(), speed: 2, format });
        assert.equal(tracksOf(fast), 'video audio audio subtitle cover');
        assert.deepEqual(chaptersOf(fast), [['A', 0, 1], ['B', 1, 3]]);
        const [first, second, third] = cuesOf(fast);
        near(second[0], 1, 0.11, 'second cue'); near(second[1], 1.5, 0.11, 'its end'); near(third[0], 2.5, 0.11, 'third cue');
        assert.equal(first[2], 'First');
        near(seconds(fast), 3, 0.15, 'length');
      }
    },
  },
  {
    tool: 'video-enhance', name: 'subtitles stay when a video is improved, and Subtitle Burner says that it leaves them out', timeout,
    async run({ open }) {
      assert.equal(tracksOf((await run(open, 'video-enhance', { files: film(), format: 'MP4' })).path), 'video audio audio subtitle cover');
      const { path: burned, note } = await run(open, 'subtitle-burner', { files: film(), subs: srt(), format: 'MP4' });
      assert.equal(tracksOf(burned), 'video audio audio cover');
      assert.match(note, /1 subtitle track that this video already had/);
    },
  },
  {
    tool: 'audio-converter', name: 'every speaker of an Ogg file keeps its place', timeout,
    async run({ open }) {
      const pitch = { FL: 300, FR: 500, FC: 700, LFE: 60, BC: 1100 };
      for (const [layout, ...speakers] of [['2.1', 'FL', 'FR', 'LFE'], ['3.1', 'FL', 'FR', 'FC', 'LFE'], ['4.0', 'FL', 'FR', 'FC', 'BC'], ['4.1', 'FL', 'FR', 'FC', 'LFE', 'BC']]) {
        const input = encoded(`speakers-${layout}.wav`, ...lavfi(`aevalsrc='${speakers.map((name) => `0.2*sin(2*PI*${pitch[name]}*t)`).join('|')}':c=${layout}:s=48000:d=1`));
        const { path: to } = await run(open, 'audio-converter', { files: input, format: 'OGG' });
        for (const name of speakers) {
          const raw = ffmpeg('-i', to, '-af', `pan=mono|c0=${name}`, '-f', 's16le', '-ar', '8000', '-');
          let turns = 0;
          for (let i = 1; i < raw.length / 2; i++) if (raw.readInt16LE(i * 2 - 2) < 0 && raw.readInt16LE(i * 2) >= 0) turns++;
          near(turns, pitch[name], pitch[name] * 0.05, `${layout}: pitch at ${name}`);
        }
      }
    },
  },
  {
    tool: 'audio-fade', name: 'a short recording rises to its full level and ends in silence', timeout,
    async run({ open }) {
      const { path: to, note } = await run(open, 'audio-fade', { files: encoded('second.wav', ...lavfi("aevalsrc='0.5*sin(2*PI*440*t)':s=44100:d=1")), format: 'WAV' });
      const peaks = tenths(ffmpeg('-i', to, '-bitexact', '-f', 'wav', '-'));
      near(Math.max(...peaks), 0.5, 0.02, 'highest level');
      assert.ok(peaks[9] < 0.12 && peaks[0] < 0.12, peaks.join());
      assert.match(note, /shortened to 0\.5 s and 0\.5 s/);
    },
  },
  {
    tool: 'loudness-analyzer', name: 'a recording that is too short for a loudness is named so', timeout,
    async run({ open }) {
      const short = encoded('short.wav', ...lavfi("aevalsrc='0.125*sin(2*PI*1000*t)':s=48000:d=0.3"));
      for (const id of ['loudness-analyzer', 'loudness-meter']) assert.match((await run(open, id, { files: short })).note, /at least 0\.4 seconds of sound, and this recording has only 0\.3/, id);
      assert.equal((await run(open, 'loudness-meter', { files: encoded('second.wav', ...lavfi("aevalsrc='0.5*sin(2*PI*440*t)':s=44100:d=1")) })).note, undefined);
    },
  },
  {
    tool: 'video-to-webp', name: 'a clip without a single picture gives an error and no file', timeout,
    async run({ open }) {
      const clip = encoded('tiny.mp4', ...lavfi('testsrc2=s=64x64:r=20:d=0.3'), '-pix_fmt', 'yuv420p');
      const result = await (await open()).runTool('video-to-webp', { files: clip, fps: 1 }, { timeout: 240000 });
      assert.match(result.error, /The result is empty/);
      assert.equal(result.files.length, 0);
      const { files: [good] } = await run(open, 'video-to-webp', { files: clip, fps: 12 });
      assert.equal(good.bytes.toString('latin1', 8, 12), 'WEBP');
    },
  },
  {
    tool: 'chapter-editor', name: 'chapters that start after the end of the file are left out and named', timeout,
    async run({ open }) {
      const three = encoded('three.mp3', ...lavfi('sine=440:d=3'));
      const { path: to, note } = await run(open, 'chapter-editor', { files: three, chapters: '00:00:00 Intro\n00:02:30 Main part\n00:05:00 Outro' });
      assert.deepEqual(chaptersOf(to), [['Intro', 0, 3]]);
      assert.match(note, /2 chapters that start at or after the end of this file, which is 3[.\d]* s long: Main part, Outro/);
      const { error } = await (await open()).runTool('chapter-editor', { files: three, chapters: '00:01:00 Late' }, { timeout: 240000 });
      assert.match(error, /Every chapter starts at or after the end/);
    },
  },
  {
    tool: 'silence-splitter', name: 'parts are exact copies, also at 96 kHz, and a cut-off file gets a plain message', timeout,
    async run({ open }) {
      const all = wav('all.wav', 65536 / 44100, (time, i) => (i - 32768) / 32768), file = once('all.wav', (to) => writeFileSync(to, all.buffer));
      const samples = ({ path: archive }) => { const part = toolCommand('bsdtar', ['-xOf', archive, 'segment-01.wav']); return { rate: part.readUInt32LE(24), data: part.subarray(44) }; };
      assert.ok(samples(await run(open, 'silence-splitter', { files: file, threshold: -120 })).data.equals(all.buffer.subarray(44)));
      const high = encoded('high.m4a', ...lavfi("aevalsrc='0.3*sin(2*PI*30000*t)':s=96000:d=1"), '-ar', '96000');
      assert.equal(samples(await run(open, 'silence-splitter', { files: high })).rate, 96000);
      assert.equal((await run(open, 'audio-waveform', { files: high })).stats['Sample rate'], '96000');
      const cut = once('cut.ogg', (to) => writeFileSync(to, readFileSync(encoded('whole.ogg', ...lavfi('sine=440:d=1'))).subarray(0, 40)));
      assert.match((await (await open()).runTool('audio-waveform', { files: cut }, { timeout: 240000 })).error, /damaged or not in a format/);
    },
  },
  {
    tool: 'audio-suite', name: 'Undo and Redo select the track that they change, also after a reload',
    async run({ open }) {
      const { page } = await studio(open, { plainHttp: true }, ...['A', 'B', 'C'].map((name) => wav(name + '.wav', 2, flat(0.1))));
      await tool(page, 'fx');
      await press(page, 1);
      await enter(page, 'gain', 6);
      await press(page, 2);
      await choose(page, 'undo');
      assert.deepEqual(await tracks(page), ['A 0dB', 'B* 0dB', 'C 0dB']);
      assert.equal(await fieldOf(page, 'gain'), '0');
      await press(page, 0);
      await choose(page, 'redo');
      assert.deepEqual(await tracks(page), ['A 0dB', 'B* 6dB', 'C 0dB']);
      await page.locator('[data-track-del="1"]').click();
      await press(page, 1);
      await choose(page, 'undo');
      assert.deepEqual(await tracks(page), ['A 0dB', 'B* 6dB', 'C 0dB']);
      await reload(page);
      await tool(page, 'fx');
      await press(page, 0);
      await enter(page, 'gain', 2);
      await choose(page, 'undo');
      assert.deepEqual(await tracks(page), ['A* 0dB', 'B 6dB', 'C 0dB']);
    },
  },
  {
    tool: 'audio-suite', name: 'a removed track comes back with Undo after a reload, and is stored again',
    async run({ open }) {
      for (const plainHttp of [false, true]) {
        const { page } = await studio(open, { plainHttp }, ...['A', 'B'].map((name) => wav(name + '.wav', 1, flat(0.1))));
        await reload(page);
        await choose(page, 'clear');
        await stored(page);
        await choose(page, 'undo');
        assert.equal((await tracks(page)).length, 2);
        await reload(page);
        assert.deepEqual((await tracks(page)).map((track) => track.replace('*', '')), ['A 0dB', 'B 0dB']);
        await page.context().close();
      }
    },
  },
  {
    tool: 'audio-suite', name: 'a typed value stays with its track, and the press after it does what it should',
    async run({ open }) {
      const { page } = await studio(open, {}, ...['A', 'B', 'C'].map((name) => wav(name + '.wav', 10, flat(0.1))));
      await tool(page, 'fx');
      await type(page, 'gain', 9);
      await press(page, 1);
      assert.deepEqual(await tracks(page), ['A 9dB', 'B* 0dB', 'C 0dB']);
      assert.equal(await fieldOf(page, 'gain'), '0');
      await type(page, 'gain', -5);
      await page.locator('[data-track-mute="2"]').click();
      assert.deepEqual(await tracks(page), ['A 9dB', 'B -5dB', 'C* 0dB muted']);
      await type(page, 'gain', 3);
      await page.locator('[data-track-dup="2"]').click();
      assert.deepEqual((await tracks(page)).slice(2), ['C 3dB muted', 'C copy* 3dB muted']);
      await type(page, 'gain', 4);
      const { width } = await wave(page, 3);
      await drag(page, 3, width * 0.5, 0.7);
      assert.match((await tracks(page))[3], /^C copy\* 4dB/);
      near(Number(await fieldOf(page, 'offset')), 2, 0.1, 'the clip was moved');
      // A track that is added meanwhile does not take the typed value away.
      await type(page, 'gain', 7);
      await page.locator('[data-add-tracks]').setInputFiles(wav('D.wav', 1, flat(0.1)));
      await page.waitForFunction(() => document.querySelectorAll('[data-track-row]').length === 5);
      assert.equal(await fieldOf(page, 'gain'), '7');
    },
  },
  {
    tool: 'audio-suite', name: 'the left edge of a clip follows the pointer, and the rest keeps its place',
    async run({ open }) {
      const { page } = await studio(open, {}, wav('A.wav', 10, (time) => (time < 5 ? 0.5 : 0.2)), wav('B.wav', 10, flat(0.1)));
      await drag(page, 0, 2, 0.3);
      const read = async () => [Number(await fieldOf(page, 'trim-start')), Number(await fieldOf(page, 'offset')), Number(await fieldOf(page, 'trim-end'))];
      const [start, offset, end] = await read();
      near(start, 3, 0.05, 'trim start'); near(offset, start, 0.002, 'offset'); assert.equal(end, 10);
      const edges = await page.evaluate(() => {
        const canvas = document.querySelector('canvas[data-wave="0"]'), { data } = canvas.getContext('2d').getImageData(0, 1, canvas.width, 1);
        return Array.from({ length: canvas.width }, (_, x) => x).filter((x) => data[x * 4] > 240 && data[x * 4 + 1] < 100);
      });
      near(edges[0], 270, 6, 'left mark'); near(edges.at(-1), 899, 3, 'right mark');
      // The step in the sound at 5 s is still there.
      await choose(page, 'undo');
      assert.deepEqual(await read(), [0, 0, 10]);
      await choose(page, 'redo');
      await page.locator('[data-track-mute="1"]').click();
      const levels = tenths(await exported(page));
      near(levels.length, 100, 1, 'length'); near(levels[20], 0, 0.001, 'before the clip'); near(levels[45], 0.5, 0.01, 'before the step'); near(levels[55], 0.2, 0.01, 'behind the step');
      // A clip that begins at 0 cannot be drawn out further to the left.
      await page.locator('[data-track-row="0"] small').click();
      await enter(page, 'offset', 0);
      await drag(page, 0, 40, 0.2);
      await enter(page, 'offset', 0);
      await drag(page, 0, 2, -0.1);
      assert.match(await status(page), /move it to the right first/);
    },
  },
  {
    tool: 'audio-suite', name: 'a recording that the browser cannot decode is kept in Your Files',
    async run({ open }) {
      const { page } = await studio(open, { init: () => {
        BaseAudioContext.prototype.decodeAudioData = () => Promise.reject(new Error('Unable to decode audio data'));
      } });
      await page.locator('[data-record]').click();
      await page.waitForFunction(() => document.querySelector('[data-record]').textContent === 'Stop recording');
      await page.waitForTimeout(700);
      await page.locator('[data-record]').click();
      await says(page, /kept in Your Files as audio-recording-[-\dT]+\.\w+\.$/);
      const name = (await status(page)).match(/audio-recording-\S+(?=\.$)/)[0];
      await page.evaluate(() => { location.hash = '#/gallery'; });
      await page.getByText(name).first().waitFor();
    },
  },
  {
    tool: 'audio-suite', name: 'changes are heard while the mix plays, and it ends when Undo takes the last track away',
    async run({ open }) {
      const { page } = await studio(open, { init: listen }, wav('A.wav', 60, flat(0.5)));
      await choose(page, 'play');
      await says(page, /^Playing/);
      await hears(page, 0.3, 0.6, 'at the start');
      await page.locator('[data-track-mute="0"]').click();
      await hears(page, 0, 0.02, 'muted');
      await says(page, /^Playing mix .* silent/);
      await page.locator('[data-track-mute="0"]').click();
      await hears(page, 0.4, 0.6, 'no longer muted');
      await tool(page, 'fx');
      await enter(page, 'gain', -6);
      await hears(page, 0.2, 0.3, '6 dB less');
      // It goes on where it was.
      const at = await page.locator('[data-playback-time]').textContent();
      assert.ok(Number(at.match(/:(\d+\.\d)/)[1]) > 0.3, at);
      for (let i = 0; i < 4; i++) await choose(page, 'undo');
      assert.equal(await page.locator('[data-track-row]').count(), 0);
      assert.deepEqual(await page.evaluate(() => ['play', 'stop'].map((name) => document.querySelector(`[data-${name}]`).disabled)), [false, true]);
      assert.equal(await page.locator('[data-playback-time]').textContent(), '0:00.0 / 0:00.0');
      assert.match(await status(page), /^Undo: Add tracks/);
    },
  },
  {
    tool: 'audio-suite', name: 'the line about the project counts its tracks, also after a reload, and a template that fails is named',
    async run({ open }) {
      const { page } = await studio(open);
      const info = () => page.locator('[data-project-info]').textContent();
      await choose(page, 'create');
      await page.locator('[data-create-name]').fill('My mix');
      await page.locator('[data-create-template]').selectOption('blank');
      await page.locator('[data-create-go]').click();
      await says(page, /^Created project "My mix"\.$/);
      await add(page, wav('A.wav', 3, flat(0.1)));
      assert.equal(await info(), 'Project "My mix" · 1 track · mix 0:03.0.');
      await reload(page);
      assert.equal(await info(), 'Project "My mix" · 1 track · mix 0:03.0.');
      await page.evaluate(() => { OfflineAudioContext.prototype.startRendering = () => Promise.reject(new Error('no memory')); });
      await choose(page, 'create');
      await page.locator('[data-create-template]').selectOption('groove');
      await page.locator('[data-create-go]').click();
      await says(page, /^Created project .* without its template/);
    },
  },
  {
    tool: 'audio-suite', name: 'files that are still being read do not get into a new project, and the message names them',
    async run({ open }) {
      const { page } = await studio(open, { init: () => {
        const decode = BaseAudioContext.prototype.decodeAudioData;
        BaseAudioContext.prototype.decodeAudioData = async function (...values) { await new Promise((resolve) => setTimeout(resolve, 1500)); return decode.apply(this, values); };
      } });
      await page.locator('[data-add-tracks]').setInputFiles(wav('late.wav', 1, flat(0.1)));
      await says(page, /^Opening/);
      await choose(page, 'create');
      await page.locator('[data-create-template]').selectOption('blank');
      await page.locator('[data-create-go]').click();
      await says(page, /^Created project .* Not added, because it was still being read: late\.wav\. Add it again\.$/);
      await page.waitForTimeout(2200);
      assert.equal(await page.locator('[data-track-row]').count(), 0);
    },
  },
  {
    tool: 'audio-suite', name: 'a fade lasts as long as its field says at any speed, and projects of earlier versions sound as before',
    async run({ open }) {
      const { page } = await studio(open, {}, wav('A.wav', 10, flat(0.5)));
      await enter(page, 'trim-end', 8);
      await tool(page, 'fx');
      await enter(page, 'speed', 2);
      await tool(page, 'fades');
      await page.locator('[data-fade-preset="2"]').click();
      const rises = async (label, fade) => {
        const levels = tenths(await exported(page));
        near(levels.length, 40, 1, label + ': length');
        for (const time of [0.5, 0.9, 1.5]) near(levels[time * 10 - 1], 0.5 * Math.min(1, time / fade), 0.02, `${label}: level at ${time} s`);
        near(levels.at(-5), 0.5 * Math.min(1, 0.5 / fade), 0.02, label + ': near the end');
      };
      await rises('2 s fades', 2);
      await reload(page);
      await rises('after a reload', 2);
      // As stored before: the fades count in the time of the file.
      await page.evaluate(() => {
        const key = Object.keys(localStorage).find((name) => /autosave-audio/.test(name)), { fadesAsHeard, ...state } = JSON.parse(localStorage.getItem(key));
        addEventListener('pagehide', () => localStorage.setItem(key, JSON.stringify(state)));
      });
      await page.reload();
      await says(page, /^Restored/);
      await rises('project of an earlier version', 1);
      assert.equal(await fieldOf(page, 'fade-in'), '1');
    },
  },
  {
    tool: 'm3u-player', name: 'the title of an entry has no part of its attributes',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('m3u-player');
      const box = page.locator('#tool-widget textarea').first();
      await box.fill('#EXTM3U\n#EXTINF:123 tvg-name="Hello, World" group-title="News",My Title\na.mp3\n');
      await page.keyboard.press('Tab');
      await page.waitForFunction(() => /My Title/.test(document.querySelector('#tool-widget').textContent));
      assert.doesNotMatch(await page.locator('#tool-widget').innerText(), /World"|group-title="News",My/);
    },
  },
];
