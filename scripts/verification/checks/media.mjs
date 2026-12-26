// Media engine: encoder settings, probing, time limit and Stop. Results are read with the system's ffprobe and ffmpeg.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolCommand } from '../fixtures.mjs';
import { noMkv } from '../other-browsers.mjs';

let folder;
const made = new Map();
const path = (name) => {
  if (!folder) {
    folder = mkdtempSync(join(tmpdir(), 'localkit-media-'));
    process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  }
  return join(folder, name);
};
const source = (filter) => ['-f', 'lavfi', '-i', filter];
const tone = (hz, seconds, rate = 48000) => source(`aevalsrc='0.4*sin(2*PI*${hz}*t)|0.3*sin(2*PI*${hz * 1.5}*t)+0.05*random(0)':s=${rate}:d=${seconds}`);
const moving = (size, seconds, rate = 30) => source(`testsrc2=s=${size}:r=${rate}:d=${seconds}`);
const h264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'];
const odd = 'format=yuv444p,crop=641:361:0:0:exact=1,format=yuv420p';
const recipes = {
  'clip.mp4': [...moving('640x360', 3), ...tone(440, 3), ...h264, '-c:a', 'aac'],
  'large.mp4': [...moving('1280x720', 2, 25), ...source('sine=f=880:r=44100:d=2'), '-ac', '1', ...h264, '-c:a', 'aac'],
  'vp9.webm': [...moving('640x360', 2), ...source('sine=f=880:r=48000:d=2'), '-ac', '2', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M', '-c:a', 'libopus'],
  'silent.mp4': [...moving('320x240', 2, 24), ...h264],
  'black.mp4': [...source('color=black:s=640x360:r=25:d=3'), ...h264],
  'long.mp4': [...moving('1280x720', 60), ...tone(440, 60), ...h264, '-c:a', 'aac'],
  'odd.webm': [...moving('642x362', 2), ...tone(440, 2), '-vf', odd, '-c:v', 'libvpx', '-b:v', '1M', '-c:a', 'libopus'],
  'odd.png': [...source('testsrc2=s=1366x768'), '-vf', 'format=rgb24,crop=1365:767:0:0:exact=1', '-frames:v', '1'],
  'full-colour.mp4': [...moving('640x360', 2), '-c:v', 'libx264', '-pix_fmt', 'yuv444p'],
  'camera.mov': [...moving('640x360', 2), ...tone(440, 2), ...h264, '-c:a', 'pcm_s16le'],
  'surround.mkv': [...moving('640x360', 2), ...source("aevalsrc='0.3*sin(880*t)|0.3*sin(990*t)|0.2*sin(1100*t)|0.1*sin(300*t)|0.1*random(0)|0.1*random(1)':c=5.1:s=48000:d=2"), ...h264, '-c:a', 'ac3'],
  'quad.wav': source('aevalsrc=0.3*sin(880*t)|0.3*sin(990*t)|0.1*random(0)|0.1*random(1):c=quad:s=48000:d=2'),
  'bass.wav': source('aevalsrc=0.3*sin(880*t)|0.3*sin(990*t)|0.2*sin(400*t):c=2.1:s=48000:d=2'),
  'cover.jpg': [...source('color=red:s=300x300'), '-frames:v', '1'],
  'two.mp4': [...moving('640x360', 2), ...moving('320x240', 2, 25), ...tone(440, 2), '-map', '0', '-map', '1', '-map', '2', ...h264, '-c:a', 'aac'],
  'old.mpg': [...moving('640x360', 2), ...tone(440, 2), '-c:v', 'mpeg2video', '-c:a', 'mp2'],
  'order.avi': [...moving('640x360', 2), ...tone(440, 2), '-c:v', 'libx264', '-bf', '3', '-pix_fmt', 'yuv420p', '-c:a', 'libmp3lame'],
  'stereo.wav': tone(440, 4, 44100),
  'mono.wav': source('aevalsrc=0.5*sin(2*PI*440*t):s=44100:d=4'),
  'stereo.flac': tone(440, 4),
  'stereo.ogg': tone(440, 4),
  'stereo.mp3': tone(440, 4),
  // Written as a stream, so the header has no length, as in browser recordings.
  'voice.webm': [...tone(440, 12), '-c:a', 'libopus', '-live', '1'],
  'screen.webm': [...moving('640x360', 3), ...tone(440, 3), '-c:v', 'libvpx', '-b:v', '1M', '-c:a', 'libopus', '-live', '1'],
};
// Checks run side by side, and a page cannot read a chosen file any more once it is written again. So every file is
// written only once. `args` returns the arguments that make it.
const once = (name, args) => {
  if (!made.has(name)) {
    const list = args();
    if (list.includes('-live')) writeFileSync(path(name), toolCommand('ffmpeg', ['-v', 'error', ...list, '-f', 'webm', '-']));
    else toolCommand('ffmpeg', ['-v', 'error', '-y', ...list, path(name)]);
    made.set(name, path(name));
  }
  return made.get(name);
};
const file = (name) => once(name, () => recipes[name]);
const text = (name, contents) => {
  if (made.get(name) !== contents) writeFileSync(path(name), contents);
  made.set(name, contents);
  return path(name);
};
const srt = (name, line) => text(name, `1\n00:00:00,500 --> 00:00:02,000\n${line}\n`);

const cueList = (cues) => cues.map(([from, to, line], i) => `${i + 1}\n00:00:${String(from).padStart(2, '0')},000 --> 00:00:${String(to).padStart(2, '0')},000\n${line}\n`).join('\n');
// clip.mp4 with two subtitle tracks.
const withSubtitles = (name = 'subtitles.mkv', codec = 'srt') => once(name, () => {
  const french = text('french.srt', cueList([[0, 1, 'Un'], [2, 3, 'Deux']])), german = text('german.srt', cueList([[1, 2, 'Eins']]));
  return ['-i', file('clip.mp4'), '-i', french, '-i', german, '-map', '0', '-map', '1', '-map', '2', '-c', 'copy', '-c:s', codec, '-metadata:s:s:0', 'language=fra', '-metadata:s:s:1', 'language=deu'];
});
// A video with one subtitle track. The only cue of 'silent' is cut off, so its track holds nothing.
const cueSets = { spoken: [[0, 1, 'Un'], [2, 3, 'Deux']], silent: [[40, 41, 'Never']], late: [[1, 2, 'Un'], [40, 41, 'Never']] };
const withTrack = (cues, type, codec, video = 'clip.mp4') => once(`track-${cues}-${codec}.${type}`, () => [
  '-i', file(video), '-i', text(cues + '.srt', cueList(cueSets[cues])), '-map', '0', '-map', '1', '-c', 'copy', '-c:s', codec, '-metadata:s:s:0', 'language=fra', ...(cues === 'silent' ? ['-t', '3'] : []),
]);
// Cues of one subtitle track as [start in whole seconds, text].
// FFmpeg 7 ends some lines with a return character too, FFmpeg 9 does not.
const srtOf = (from, track = 0) => toolCommand('ffmpeg', ['-v', 'error', '-i', from, '-map', '0:s:' + track, '-f', 'srt', '-']).toString().replaceAll('\r', '');
const cuesOf = (from, track) => [...srtOf(from, track).matchAll(/(\d+):(\d+):(\d+),(\d+) -->.*\n(.*)/g)]
  .map(([, h, m, s, ms, line]) => [Math.round(h * 3600 + m * 60 + Number(s) + ms / 1000), line.replace(/<[^>]*>/g, '')]);
const withCover = () => once('cover.mp4', () => ['-i', file('clip.mp4'), '-i', file('cover.jpg'), '-map', '0', '-map', '1', '-c', 'copy', '-disposition:v:1', 'attached_pic']);

let count = 0;
// Saves a result, decodes it completely and returns what ffprobe says.
function read({ name, bytes }) {
  const saved = path(`${++count}-${name}`);
  writeFileSync(saved, bytes);
  const info = JSON.parse(toolCommand('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-show_chapters', '-of', 'json', saved]));
  const of = (type) => info.streams.filter((stream) => stream.codec_type === type);
  assert.equal(toolCommand('ffmpeg', ['-v', 'error', '-i', saved, '-f', 'null', '-']).toString(), '');
  return { path: saved, seconds: Number(info.format.duration), chapters: info.chapters, video: of('video'), audio: of('audio'), subtitle: of('subtitle') };
}
const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected} ± ${tolerance}, got ${actual}`);
function samples(from, start, seconds, rate = 16000) {
  const raw = toolCommand('ffmpeg', ['-v', 'error', '-ss', String(start), '-i', from, '-t', String(seconds), '-map', '0:a:0', '-f', 's16le', '-ac', '1', '-ar', String(rate), '-']);
  return Array.from({ length: raw.length / 2 }, (_, i) => raw.readInt16LE(i * 2) / 32768);
}
const rms = (values) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
const pitch = (values, rate = 16000) => (values.filter((value, i) => i && values[i - 1] <= 0 && value > 0).length * rate) / values.length;
function brightest(from, second) {
  const raw = toolCommand('ffmpeg', ['-v', 'error', '-ss', String(second), '-i', from, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
  return raw.reduce((max, value) => Math.max(max, value), 0);
}
// Box around the text on a black picture and the average of its red, green and blue.
function lettering(from, second, width = 640) {
  const raw = toolCommand('ffmpeg', ['-v', 'error', '-ss', String(second), '-i', from, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  let left = width, right = 0, colour = [0, 0, 0], dots = 0;
  for (let i = 0; i < raw.length; i += 3) {
    if (Math.max(raw[i], raw[i + 1], raw[i + 2]) < 100) continue;
    const x = (i / 3) % width;
    left = Math.min(left, x); right = Math.max(right, x); dots++;
    colour = colour.map((sum, channel) => sum + raw[i + channel]);
  }
  return { wide: right - left + 1, colour: colour.map((sum) => sum / dots) };
}
const frameTimes = (from) => toolCommand('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', from]).toString().trim().split('\n').map((line) => Number(line.split(',')[0]));
// Encoding takes many times longer while other programs need the processor.
const timeout = 480000;
async function run(open, id, values, options) {
  const result = await (await open(options)).runTool(id, values, { timeout: 240000 });
  return { ...result, read: () => { assert.equal(result.error, undefined); return read(result.files[0]); } };
}
const failsWith = async (open, id, values, pattern) => {
  const result = await run(open, id, values);
  assert.match(result.error || 'no error', pattern);
  assert.equal(result.files.length, 0);
};
// Notes the time limit of every engine command.
const watchLimits = () => {
  globalThis.engineLimits = [];
  const send = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (message, ...rest) {
    if (['EXEC', 'FFPROBE'].includes(message?.type)) globalThis.engineLimits.push(message.data.timeout);
    return send.call(this, message, ...rest);
  };
};
async function studioExport(open, { clip, subtitles, format = 'mp4', options }) {
  const { page, openTool } = await open(options);
  await openTool('video-suite');
  const studio = page.locator('#tool-widget');
  await studio.locator('[data-add-clips]').setInputFiles(clip);
  await page.waitForFunction(() => /Timeline: 1/.test(document.querySelector('[data-timeline-info]').textContent));
  if (subtitles) {
    await studio.locator('[data-sub-file]').setInputFiles(subtitles);
    await studio.locator('[data-burn-subs]').evaluate((box) => { box.checked = true; });
  }
  await studio.locator('[data-format]').evaluate((select, value) => { select.value = value; }, format);
  await studio.locator('[data-export2]').evaluate((button) => button.click());
  await page.waitForFunction(() => /^Exported|failed/.test(document.querySelector('[data-export-status]').textContent), null, { timeout: 240000 });
  assert.match(await studio.locator('[data-export-status]').textContent(), /^Exported/);
  const bytes = await studio.locator('[data-export-link] a').evaluate(async (link) => Array.from(new Uint8Array(await (await fetch(link.href)).arrayBuffer())));
  return { page, bytes: Buffer.from(bytes) };
}
// `from` and `to` are positions of the sliders between 0 and 1.
async function trimWidget(open, video, { from = 0, to = 1, note } = {}) {
  const { page, openTool } = await open();
  await openTool('video-trim-widget');
  const widget = page.locator('#tool-widget'), status = widget.locator('[role=status]');
  await widget.locator('[data-file]').setInputFiles(video);
  await page.waitForFunction(() => /Loaded|could not/i.test(document.querySelector('#tool-widget [role=status]').textContent));
  assert.match(await status.textContent(), /^Loaded/);
  for (const [name, value] of [['start', from], ['end', to]]) await widget.locator(`[data-${name}]`).evaluate((slider, at) => { slider.value = at; slider.dispatchEvent(new Event('input', { bubbles: true })); }, value);
  await widget.locator('[data-export]').click();
  await page.waitForFunction(() => !document.querySelector('#tool-widget [data-export]').disabled, null, { timeout: 240000 });
  assert.match(await status.textContent(), note || /^Trim exported \([^)]*\)\.$/);
  const bytes = await widget.locator('[data-output] a').evaluate(async (link) => Array.from(new Uint8Array(await (await fetch(link.href)).arrayBuffer())));
  return read({ name: 'trim.mp4', bytes: Buffer.from(bytes) });
}

// Two pictures of 64 × 64 in AV1, from FFmpeg with libsvtav1. Not every computer has an encoder for it.
const AV1 =
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAHuEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggE2TbuMU6uEHFO7a1OsggHY7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiEB5AAAAAAAAFlSua+uuAQAAAAAAAGLXgQFzxYgAAAAA' +
  'AAAAAZyBACK1nIN1bmSIgQCGhVZfQVYxg4EBI+ODhAvrwgDgkLCBQLqBQJqBAlWwhFW5gQFV7oEA7AEAAAAAAAACAABjopGBAAwACgsCAAAFFX/8AvgAQBJUw2fTc3PQY8CLY8WIAAAAAAAAAAFnyJtFo4dFTkNPREVSRIeOTGF2YyBsaWJz' +
  'dnRhdjFnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAwLjQwMDAwMDAwMAAfQ7Z1xeeBAKOogQAAgAoLAgAABRV//Er5AEAyFRAAsIIFFCCBAAADJQKrWn8MnmQo3KOWgQDIADIQMAIAAAAAKxgAAAIAAACcUBxTu2uRu4+zgQC3iveBAfGCAY7w' +
  'gQM=';

const list = [
  {
    tool: 'video-joiner', name: 'LK-206 the subtitles of all clips are joined', timeout,
    async run({ open }) {
      const twice = [[[0, 'Un'], [2, 'Deux'], [3, 'Un'], [5, 'Deux']], [[1, 'Eins'], [4, 'Eins']]];
      const cases = [
        // Without encoding, into MKV and MP4.
        [[withSubtitles(), withSubtitles()], 'MKV', /^Copied/, 'subrip', twice],
        [[withSubtitles(), withSubtitles()], 'MP4', /^Copied/, 'mov_text', twice],
        // The clips differ and only one of them has subtitles.
        [[withSubtitles(), file('large.mp4')], 'MKV', /^Re-encoded/, 'subrip', [[[0, 'Un'], [2, 'Deux']], [[1, 'Eins']]]],
        [[file('large.mp4'), withSubtitles()], 'WebM', /^Re-encoded/, 'webvtt', [[[2, 'Un'], [4, 'Deux']], [[3, 'Eins']]]],
        [[withSubtitles('styled.mkv', 'ass'), withSubtitles('styled.mkv', 'ass')], 'MKV', /^Copied/, 'ass', twice],
      ];
      for (const [files, format, method, codec, cues] of cases) {
        const result = await run(open, 'video-joiner', { files, format }), joined = result.read(), label = `${codec} in ${format}`;
        assert.match(result.stats.Method, method, label);
        assert.deepEqual(joined.subtitle.map((stream) => [stream.codec_name, stream.tags.language]), [[codec, 'fra'], [codec, 'deu']], label);
        assert.deepEqual([0, 1].map((track) => cuesOf(joined.path, track)), cues, label);
        if (codec !== 'ass') continue;
        // Players skip a styled cue whose number they have seen.
        const numbers = toolCommand('ffmpeg', ['-v', 'error', '-i', joined.path, '-map', '0:s:0', '-c', 'copy', '-f', 'data', '-']).toString().match(/\d+(?=,\d+,Default,)/g);
        assert.equal(new Set(numbers).size, 4, 'numbers of the cues: ' + numbers);
      }
    },
  },
  ...[
    ['SRT in MKV', 'MKV', 'mkv', 'srt', 'subrip'], ['ASS in MKV', 'MKV', 'mkv', 'ass', 'ass'], ['MP4', 'MP4', 'mp4', 'mov_text', 'mov_text'], ['WebVTT in WebM', 'WebM', 'webm', 'webvtt', 'webvtt', 'screen.webm'],
  ].map(([label, format, type, codec, stored, video]) => ({
    tool: 'video-joiner', name: 'LK-206 a clip whose subtitle track has no cues does not remove those of the others: ' + label, timeout,
    async run({ open }) {
      const [spoken, silent] = ['spoken', 'silent'].map((cues) => withTrack(cues, type, codec, video));
      assert.deepEqual(cuesOf(silent, 0), []);
      const cues = (clip) => [[clip * 3, 'Un'], [clip * 3 + 2, 'Deux']];
      for (const [files, expected] of [[[spoken, silent, spoken], [...cues(0), ...cues(2)]], [[silent, spoken], cues(1)]]) {
        const result = await run(open, 'video-joiner', { files, format }), joined = result.read();
        assert.match(result.stats.Method, /^Copied/);
        assert.equal(result.stats['Subtitle tracks'], '1');
        assert.deepEqual(joined.subtitle.map((stream) => [stream.codec_name, stream.tags.language]), [[stored, 'fra']]);
        assert.deepEqual(cuesOf(joined.path, 0), expected);
      }
      const none = await run(open, 'video-joiner', { files: [silent, silent], format });
      assert.equal(none.read().subtitle.length, 0);
      assert.match(none.stats.Method, /^Copied/);
      assert.doesNotMatch(none.content, /Left out/);
    },
  })),
  {
    tool: 'video-joiner', name: 'LK-206 a cue that starts after the end of its clip does not move the cues of the next clip', timeout,
    async run({ open }) {
      const result = await run(open, 'video-joiner', { files: [withTrack('late', 'mkv', 'srt'), withTrack('spoken', 'mkv', 'srt')], format: 'MKV' });
      assert.deepEqual(cuesOf(result.read().path, 0), [[1, 'Un'], [3, 'Un'], [5, 'Deux']]);
    },
  },
  {
    tool: 'video-joiner', name: 'LK-206 subtitles stored as pictures keep the entry that clears the screen', timeout,
    async run({ open }) {
      // A Blu-ray track of entries without a picture, at 0, 2 and, after the end of the clip, 3.5 s.
      const drawn = once('drawn.mkv', () => {
        const segment = (at, type, data) => {
          const head = Buffer.from('PG\0\0\0\0\0\0\0\0\0\0\0', 'latin1');
          head.writeUInt32BE(at * 90000, 2); head[10] = type; head.writeUInt16BE(data.length, 11);
          return Buffer.concat([head, Buffer.from(data)]);
        };
        writeFileSync(path('drawn.sup'), Buffer.concat([0, 2, 3.5].flatMap((at, i) => [segment(at, 0x16, [2, 128, 1, 104, 16, 0, i, 128, 0, 0, 0]), segment(at, 0x80, [])])));
        return ['-i', file('clip.mp4'), '-i', path('drawn.sup'), '-map', '0', '-map', '1', '-c', 'copy'];
      });
      const timesOf = (from) => toolCommand('ffprobe', ['-v', 'error', '-select_streams', 's', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', from]).toString().trim().split('\n').map((time) => Math.round(Number(time) * 10) / 10);
      assert.deepEqual(timesOf(drawn), [0, 2, 3.5]);
      const result = await run(open, 'video-joiner', { files: [drawn, file('clip.mp4'), drawn], format: 'MKV' });
      // The second file starts where the sound of the first one ends, and that depends a little on the browser's encoder.
      const times = timesOf(result.read().path), wanted = [0, 2, 3.5, 6, 8, 9.5];
      assert.ok(times.length === wanted.length && times.every((time, i) => Math.abs(time - wanted[i]) < .15), times.join());
      const mp4 = await run(open, 'video-joiner', { files: [drawn, drawn], format: 'MP4' });
      assert.equal(mp4.read().subtitle.length, 0);
      assert.match(mp4.content, /Left out: 1 subtitle track that MP4 cannot hold/);
    },
  },
  {
    tool: 'video-joiner', name: 'LK-206 clips whose picture starts later than the sound keep all cues in time', timeout,
    async run({ open }) {
      // Picture from 1 to 4 s, the last cue after the end of the sound.
      const delayed = once('delayed.mp4', () => ['-i', file('clip.mp4'), '-itsoffset', '1', '-i', file('clip.mp4'), '-i', text('delayed.srt', '1\n00:00:01,000 --> 00:00:02,000\nUn\n\n2\n00:00:03,400 --> 00:00:03,900\nDeux\n'), '-map', '1:v', '-map', '0:a', '-map', '2', '-c', 'copy', '-c:s', 'mov_text']);
      for (const [last, method] of [[delayed, /^Copied/], [file('large.mp4'), /^Re-encoded/]]) {
        const files = last === delayed ? [delayed, delayed] : [delayed, delayed, last];
        const result = await run(open, 'video-joiner', { files, format: 'MKV' }), joined = result.read();
        assert.match(result.stats.Method, method);
        assert.deepEqual(cuesOf(joined.path, 0), [[1, 'Un'], [3, 'Deux'], [5, 'Un'], [7, 'Deux']]);
        near(joined.seconds, last === delayed ? 8 : 10, 0.15, 'length');
      }
    },
  },
  {
    tool: 'video-joiner', name: 'LK-206 a subtitle that lasts longer than its clip leaves no gap', timeout,
    async run({ open }) {
      const long = path('long-cue.mkv');
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-i', file('clip.mp4'), '-i', text('long-cue.srt', '1\n00:00:01,000 --> 00:00:20,000\nLong\n'), '-map', '0', '-map', '1', '-c', 'copy', '-c:s', 'srt', long]);
      const result = await run(open, 'video-joiner', { files: [long, long], format: 'MKV' });
      assert.match(result.stats.Method, /^Copied/);
      const times = frameTimes(result.read().path);
      assert.equal(times.length, 180);
      near(times.at(-1), 6, 0.1, 'last picture');
    },
  },
  {
    tool: 'video-joiner', name: 'LK-206 clips that store sound and picture in another order', timeout,
    async run({ open }) {
      const turned = path('sound-first.mp4');
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-i', file('clip.mp4'), '-map', '0:a', '-map', '0:v', '-c', 'copy', turned]);
      const result = (await run(open, 'video-joiner', { files: [file('clip.mp4'), turned], format: 'MP4' })).read();
      near(result.seconds, 6, 0.1, 'length');
      near(frameTimes(result.path).length, 180, 2, 'pictures');
      near(pitch(samples(result.path, 4, 1)), pitch(samples(result.path, 1, 1)), 40, 'pitch of the second clip');
    },
  },
  {
    tool: 'hls-ladder', name: 'LK-119 the ZIP holds the subtitles of the video', timeout,
    async run({ open }) {
      const { files, error } = await run(open, 'hls-ladder', { files: withSubtitles(), ladder: '480p + 360p' });
      assert.equal(error, undefined);
      const saved = path('ladder.zip');
      writeFileSync(saved, files[0].bytes);
      const names = toolCommand('bsdtar', ['-tf', saved]).toString();
      for (const height of [360]) {
        assert.match(names, new RegExp(`${height}/index_vtt\\.m3u8`));
        const subtitle = toolCommand('bsdtar', ['-xOf', saved, height + '/index0.vtt']).toString();
        assert.match(subtitle, /^WEBVTT[\s\S]*Un[\s\S]*Deux/);
      }
    },
  },
  {
    tool: 'video-trim-widget', name: 'LK-688 LK-689 further video tracks and the cover picture are kept', timeout,
    async run({ open }) {
      const { video, audio } = await trimWidget(open, file('two.mp4'), { to: 0.5 });
      assert.deepEqual([video.map((stream) => stream.width), audio.length], [[640, 320], 1]);
      for (const from of [0, 0.35]) {
        const cover = await trimWidget(open, withCover(), { from, to: 0.8 });
        assert.deepEqual(cover.video.map((stream) => [stream.codec_name, stream.disposition.attached_pic]), [['h264', 0], ['mjpeg', 1]], 'from ' + from);
        near(cover.seconds, 3 * (0.8 - from), 0.1, 'length');
      }
      if (noMkv) return;
      const gif = path('gif-cover.mkv'), picture = path('cover.gif');
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-i', file('cover.jpg'), picture]);
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-i', file('clip.mp4'), '-attach', picture, '-metadata:s:t', 'mimetype=image/gif', '-c', 'copy', gif]);
      assert.equal((await trimWidget(open, gif, { note: /cover picture was left out, because MP4 cannot hold it/ })).video.length, 1);
    },
  },
  {
    tool: 'subtitle-burner', name: 'LK-122 cues drawn by the browser have outlines as wide as those of the engine', timeout,
    async run({ open }) {
      // Two cues with the same letters in green and a red outline. The sign makes the browser draw the upper one.
      const styled = ({ header = '', events = 'Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text', name = '' }) => {
        const cue = (line) => `Dialogue: 0,0:00:00.00,0:00:03.00,Default,${events.includes('Effect') ? ',0,0,0,,' : ''}${line}\n`;
        return text(name + '.ass', `[Script Info]\nScriptType: v4.00+\nPlayResX: 1280\nPlayResY: 720\n${header}\n
[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,80,&H0000FF00,&H00FFFFFF,&H000000FF,&H00000000,0,0,0,0,100,100,0,0,1,8,0,2,10,10,20,1\n
[Events]\nFormat: ${events}\n${cue('HHHH')}${cue('{\\an8}HHHH{\\1c&HFF&\\fs1}\u266a')}`);
      };
      const ssa = text('old.ass', `[Script Info]\nScriptType: v4.00\nPlayResX: 1280\nPlayResY: 720\n
[V4 Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, TertiaryColour, BackColour, Bold, Italic, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, AlphaLevel, Encoding
Style: Default,Arial,80,65280,0,16711680,255,0,0,1,8,0,2,10,10,20,0,1\n
[Events]\nFormat: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${['HHHH', '{\\an8}HHHH{\\1c&HFF&\\fs1}\u266a'].map((line) => `Dialogue: Marked=0,0:00:00.00,0:00:03.00,Default,,0,0,0,,${line}\n`).join('')}`);
      const red = {};
      for (const [name, subs] of [
        ['pixels', styled({ name: 'pixels' })], ['units', styled({ name: 'units', header: 'ScaledBorderAndShadow: yes' })],
        ['short', styled({ name: 'short', events: 'Layer, Start, End, Style, Text' })], ['ssa', ssa],
      ]) {
        const { path: result } = (await run(open, 'subtitle-burner', { files: file('black.mp4'), subs, format: 'MP4' })).read();
        const raw = toolCommand('ffmpeg', ['-v', 'error', '-ss', '1', '-i', result, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
        red[name] = [0, 0];
        for (let i = 0; i < raw.length; i += 3) if (raw[i] > 110 && raw[i + 1] < 110) red[name][i < raw.length / 2 ? 0 : 1]++;
        near(red[name][0] / red[name][1], 1, 0.1, `${name}: outline of the browser and of the engine, ${red[name]} dots`);
      }
      // Eight pixels of the video, or eight units of a script that is twice as high as the video.
      near(red.pixels[0] / red.units[0], 1.7, 0.2, 'outline without the header line');
      near(red.short[0] / red.units[0], 1, 0.05, 'outline with shortened columns');
    },
  },
  {
    tool: 'video-suite', name: 'LK-119 Save frame during a Studio export leaves no Stop button behind', timeout,
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('video-suite');
      await page.locator('[data-add-clips]').setInputFiles(file('long.mp4'));
      await page.waitForFunction(() => /Timeline: 1/.test(document.querySelector('[data-timeline-info]').textContent));
      const status = page.locator('[data-export-status]');
      await page.locator('[data-export2]').evaluate((button) => button.click());
      await page.waitForFunction(() => /\d%/.test(document.querySelector('[data-export-status]').textContent));
      await page.locator('[data-export-frame]').evaluate((button) => button.click());
      await page.waitForFunction(() => /^Frame saved/.test(document.querySelector('[data-export-status]').textContent));
      assert.match(await status.textContent(), /The export was stopped/);
      assert.ok(await page.locator('[data-export-stop]').evaluate((button) => button.hidden));
      assert.ok(await page.locator('[data-export-progress]').evaluate((bar) => bar.hidden));
      // The other way round: an export takes the place of a frame that is being saved.
      await page.locator('[data-export-frame]').evaluate((button) => button.click());
      await page.locator('[data-export2]').evaluate((button) => button.click());
      await page.waitForFunction(() => /\d%/.test(document.querySelector('[data-export-status]').textContent));
      await page.locator('[data-export-stop]').click();
      await page.waitForFunction(() => document.querySelector('[data-export-status]').textContent === 'Export stopped.');
      assert.ok(await page.locator('[data-export-stop]').evaluate((button) => button.hidden));
    },
  },
  {
    tool: 'video-suite', name: 'a recording in a timeline saved by 1.1.0 gets its length back', timeout,
    async run({ open }) {
      const { page, context, openTool } = await open();
      await openTool('video-suite');
      await page.locator('[data-add-clips]').setInputFiles([file('screen.webm'), file('clip.mp4')]);
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:autosave-video') || '{}').clips?.length === 2);
      await context.addInitScript(() => {
        const saved = JSON.parse(localStorage.getItem('localkit:autosave-video'));
        saved.clips[0].duration = saved.clips[0].trimEnd = null;
        localStorage.setItem('localkit:autosave-video', JSON.stringify(saved));
      });
      await openTool('video-suite');
      await page.waitForFunction(() => /Timeline: 2/.test(document.querySelector('[data-timeline-info]').textContent));
      assert.match(await page.locator('[data-timeline-info]').textContent(), /0:06 total/);
      assert.match(await page.locator('[data-clip="0"]').textContent(), /0:03/);
    },
  },
  {
    tool: 'video-converter', name: 'LK-119 with two tools on a page, Stop ends only the run of its own form', timeout,
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('video-converter?chain=video-compress');
      const [first, second] = [page.locator('#tool-form').first(), page.locator('[data-pane="1"] #tool-form')];
      const results = page.locator('[data-pane="1"] #result');
      for (const form of [first, second]) await form.locator('[name=files]').setInputFiles(file('long.mp4'));
      await first.locator('#run').click();
      await page.waitForFunction(() => /\d%/.test(document.querySelector('#result').textContent));
      await second.locator('#run').click();
      await page.waitForFunction(() => /\d%/.test(document.querySelector('[data-pane="1"] #result').textContent));
      // The first tool goes on until its own Stop button is pressed.
      assert.ok(await first.locator('#run').isDisabled());
      await first.locator('#stop-run').click();
      assert.ok(await first.locator('#stop-run').isHidden());
      assert.ok(await first.locator('#run').isEnabled());
      assert.equal(await page.locator('#result').first().textContent(), 'Stopped.');
      assert.ok(await second.locator('#run').isDisabled());
      await second.locator('#stop-run').click();
      assert.equal(await results.textContent(), 'Stopped.');
      assert.ok(await second.locator('#run').isEnabled());
    },
  },
  {
    tool: 'subtitle-muxer', name: 'LK-611 the cover picture and further video tracks are kept, or a note says they are left out', timeout,
    async run({ open }) {
      for (const format of ['MP4', 'MKV']) {
        const { video } = (await run(open, 'subtitle-muxer', { files: withCover(), subs: srt('cover.srt', 'Hello'), format })).read();
        assert.deepEqual(video.map((stream) => [stream.codec_name, stream.disposition.attached_pic]), [['h264', 0], ['mjpeg', 1]], format);
        assert.equal(video[1].width, 300);
      }
      const webm = await run(open, 'subtitle-muxer', { files: withCover(), subs: srt('cover.srt', 'Hello'), format: 'WebM' });
      assert.equal(webm.read().video.length, 1);
      assert.match(webm.content, /WebM cannot hold it: the cover picture\. Choose MKV/);
      for (const [format, codec] of [['MP4', 'h264'], ['MKV', 'h264'], ['WebM', 'vp8']]) {
        const { video } = (await run(open, 'subtitle-muxer', { files: file('two.mp4'), subs: srt('two.srt', 'Hello'), format })).read();
        assert.deepEqual(video.map((stream) => [stream.codec_name, stream.width]), [[codec, 640], [codec, 320]], format);
      }
    },
  },
  ...['subtitle-burner', 'video-enhance', 'deinterlace-tool', 'deshake'].map((tool) => ({
    tool, name: 'LK-122 LK-470 the cover picture and further video tracks are kept: ' + tool, timeout,
    async run({ open }) {
      const values = { ...(tool === 'deshake' ? {} : { format: 'MP4' }), ...(tool === 'subtitle-burner' ? { subs: srt('keep.srt', '\u266a Hello') } : {}) };
      const cover = (await run(open, tool, { ...values, files: withCover() })).read();
      assert.deepEqual(cover.video.map((stream) => [stream.codec_name, stream.disposition.attached_pic]), [['h264', 0], ['mjpeg', 1]]);
      const two = (await run(open, tool, { ...values, files: file('two.mp4') })).read();
      assert.deepEqual(two.video.map((stream) => stream.width), [640, 320]);
    },
  })),
  {
    tool: 'subtitle-muxer', name: 'LK-611 videos that do not state the time of every picture', timeout,
    async run({ open }) {
      for (const [name, format, codec] of [['old.mpg', 'MKV', 'mpeg2video'], ['order.avi', 'MKV', 'h264'], ['order.avi', 'MP4', 'h264']]) {
        const result = (await run(open, 'subtitle-muxer', { files: file(name), subs: srt('time.srt', 'Hello'), format })).read();
        assert.equal(result.video[0].codec_name, codec);
        const times = frameTimes(result.path);
        near(times.length, 60, 1, 'pictures');
        assert.ok(times.every((time, i) => !i || time > times[i - 1]), `${name} to ${format}: pictures out of order`);
      }
    },
  },
  {
    tool: 'audio-converter', name: 'LK-467 Opus output of four channels and of 2.1 sound', timeout,
    async run({ open }) {
      for (const [name, layout] of [['quad.wav', 'quad'], ['bass.wav', '5.1']]) {
        const { audio } = (await run(open, 'audio-converter', { files: file(name), format: 'OPUS' })).read();
        assert.deepEqual([audio[0].codec_name, audio[0].channel_layout], ['opus', layout]);
      }
    },
  },
  {
    tool: 'subtitle-burner', name: 'LK-122 a sign from another font changes neither colour, slant nor size of the text', timeout,
    async run({ open }) {
      const cues = '1\n00:00:00,200 --> 00:00:01,000\n<font color="#ffff00">Yellow line</font>\n\n2\n00:00:01,200 --> 00:00:02,000\nplain <i>slanted</i> end\n';
      const results = [];
      for (const [name, contents] of [['plain.srt', cues], ['note.srt', cues + '\n3\n00:00:02,200 --> 00:00:02,800\n\u266a la la\n']]) {
        results.push((await run(open, 'subtitle-burner', { files: file('black.mp4'), subs: text(name, contents), format: 'MP4' })).read().path);
      }
      for (const result of results) {
        const { wide, colour } = lettering(result, 0.6);
        // Native ffmpeg with Arial or its replacement: 84 pixels.
        near(wide, 86, 4, 'width');
        assert.ok(colour[0] > 120 && colour[1] > 120 && colour[2] < 70, 'yellow: ' + colour);
      }
      const [engine, browser] = results.map((result) => lettering(result, 1.6).wide);
      near(browser, engine, 3, 'width of the second cue');
      assert.ok(brightest(results[1], 2.5) > 200, 'the cue with the sign');
    },
  },
  {
    tool: 'video-suite', name: 'Video Studio exports a browser recording without a stored length', timeout,
    async run({ open }) {
      const { bytes } = await studioExport(open, { clip: file('screen.webm') });
      near(read({ name: 'studio.mp4', bytes }).seconds, 3, 0.15, 'length');
    },
  },
  {
    tool: 'chapter-editor', name: 'Chapter Editor replaces the chapters that a file already has', timeout,
    async run({ open }) {
      const first = path('chapters.mp3');
      const old = text('chapters.txt', ';FFMETADATA1\n' + [0, 1, 2].map((at) => `[CHAPTER]\nTIMEBASE=1/1\nSTART=${at}\nEND=${at + 1}\ntitle=Old ${at}\n`).join(''));
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-i', file('stereo.mp3'), '-i', old, '-map_chapters', '1', '-c', 'copy', first]);
      const result = (await run(open, 'chapter-editor', { files: first, chapters: '00:00:00 One\n00:00:02 Two' })).read();
      assert.deepEqual(result.chapters.map((chapter) => chapter.tags.title), ['One', 'Two']);
    },
  },
  {
    tool: 'video-speed', name: 'Video Speed states the new frame rate in MKV and WebM', timeout,
    async run({ open }) {
      for (const [format, speed] of [['MKV', 2], ['WebM', 2], ['WebM', 0.5]]) {
        const { video, seconds } = (await run(open, 'video-speed', { files: file('clip.mp4'), speed, format })).read();
        const [frames, per] = video[0].avg_frame_rate.split('/').map(Number);
        near(frames / per, 30 * speed, 0.5, `${format} at ${speed}`);
        near(seconds, 3 / speed, 0.15, 'length');
      }
    },
  },
  {
    tool: 'video-converter', name: 'LK-119 a conversion has no time limit', timeout,
    async run({ open }) {
      const session = await open({ init: watchLimits });
      const result = await session.runTool('video-converter', { files: file('silent.mp4'), format: 'MP4' }, { timeout: 240000 });
      assert.equal(result.error, undefined);
      const limits = await session.page.evaluate(() => globalThis.engineLimits);
      assert.ok(limits.length && limits.every((limit) => limit === -1), 'limits: ' + limits);
    },
  },
  {
    tool: 'video-suite', name: 'LK-119 a Video Studio export has no time limit', timeout,
    async run({ open }) {
      const { page } = await studioExport(open, { clip: file('silent.mp4'), options: { init: watchLimits } });
      const limits = await page.evaluate(() => globalThis.engineLimits);
      assert.ok(limits.length && limits.every((limit) => limit === -1), 'limits: ' + limits);
    },
  },
  {
    tool: 'video-converter', name: 'LK-119 progress is shown and Stop ends the work', timeout,
    async run({ open }) {
      const { page, openTool } = await open({ plainHttp: true });
      await openTool('video-converter');
      await page.locator('#tool-form [name=files]').setInputFiles(file('long.mp4'));
      await page.locator('#run').click();
      await page.waitForFunction(() => /Processing media… \d+%/.test(document.querySelector('#result').textContent));
      await page.locator('#stop-run').click();
      assert.equal(await page.locator('#result').textContent(), 'Stopped.');
      assert.ok(await page.locator('#run').isEnabled());
      assert.ok(await page.locator('#stop-run').isHidden());
      for (let i = 0; page.workers().length && i < 300; i++) await page.waitForTimeout(200);
      assert.equal(page.workers().length, 0);
      await page.locator('#tool-form [name=files]').setInputFiles(file('silent.mp4'));
      await page.locator('#run').click();
      await page.waitForSelector('#result a.download-link');
    },
  },
  {
    tool: 'video-suite', name: 'LK-119 Stop export ends a Studio export', timeout,
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('video-suite');
      await page.locator('[data-add-clips]').setInputFiles(file('long.mp4'));
      await page.waitForFunction(() => /Timeline: 1/.test(document.querySelector('[data-timeline-info]').textContent));
      await page.locator('[data-export2]').evaluate((button) => button.click());
      await page.waitForFunction(() => /\d%/.test(document.querySelector('[data-export-status]').textContent));
      assert.match(await page.locator('#tool-widget [role=status]').first().textContent(), /\d%/);
      await page.locator('[data-export-stop]').click();
      await page.waitForFunction(() => document.querySelector('[data-export-status]').textContent === 'Export stopped.');
      assert.ok(await page.locator('[data-export-stop]').isHidden());
    },
  },
  {
    tool: 'video-compare', name: 'LK-119 Video Compare uses the smaller size, also with different frame rates', timeout,
    async run({ open }) {
      const side = (await run(open, 'video-compare', { files: file('clip.mp4'), other: file('large.mp4'), layout: 'Side by side', format: 'MP4' })).read();
      assert.deepEqual([side.video[0].width, side.video[0].height], [1280, 360]);
      const stacked = (await run(open, 'video-compare', { files: file('silent.mp4'), other: file('clip.mp4'), layout: 'Stacked', format: 'MP4' })).read();
      assert.deepEqual([stacked.video[0].width, stacked.video[0].height], [320, 420]);
    },
  },
  {
    tool: 'video-compare', name: 'an upright video that is stored square with wide pixels keeps its shape, also in Video Joiner', timeout,
    async run({ open }) {
      // Players show it with 240 × 320.
      const upright = path('square-turned.mp4');
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-display_rotation', '90', '-i', once('square.mp4', () => [...moving('240x240', 1), '-vf', 'setsar=4/3', ...h264]), '-c', 'copy', upright]);
      for (const [id, values, expected] of [
        ['video-compare', { files: upright, other: file('clip.mp4'), layout: 'Stacked' }, [240, 456]], ['video-compare', { files: upright, other: file('clip.mp4'), layout: 'Side by side' }, [808, 320]],
        ['video-joiner', { files: [upright, file('clip.mp4')] }, [240, 320]],
      ]) {
        const { video: [made] } = (await run(open, id, { ...values, format: 'MP4' })).read();
        assert.deepEqual([made.width, made.height], expected, id + ' ' + values.layout);
      }
    },
  },
  {
    tool: 'video-joiner', name: 'title and artist of the first video are kept from every format, also by Video Compare', timeout,
    async run({ open }) {
      const named = ['-metadata', 'title=My film', '-metadata', 'artist=Someone'], film = once('film.ogv', () => [...moving('320x180', 1), ...tone(440, 1), '-c:v', 'libtheora', '-c:a', 'libvorbis', ...named]);
      const copy = once('named.mp4', () => ['-i', file('clip.mp4'), '-c', 'copy', ...named]);
      // The last two are copied without encoding.
      for (const [id, values] of [['video-joiner', { files: [film, file('clip.mp4')] }], ['video-compare', { files: film, other: file('clip.mp4') }], ['video-joiner', { files: [copy, copy] }], ['video-joiner', { files: [film, film], format: 'MKV' }]]) {
        const made = (await run(open, id, { format: 'MP4', ...values })).read();
        const { format: { tags = {} } } = JSON.parse(toolCommand('ffprobe', ['-v', 'error', '-show_format', '-of', 'json', made.path]));
        const [title, artist] = ['title', 'artist'].map((key) => tags[key] ?? tags[key.toUpperCase()]);
        assert.deepEqual([title, artist], ['My film', 'Someone'], `${id} ${values.files}`);
      }
    },
  },
  {
    tool: 'gif-maker', name: 'a picture that cannot be read is named once', timeout,
    async run({ open }) {
      const broken = text('cut.heic', 'no picture');
      for (const id of ['gif-maker', 'gif-maker-media']) {
        const { error } = await run(open, id, { files: broken });
        assert.match(error, /^cut\.heic/);
        assert.equal(error.split('cut.heic').length, 2, error);
      }
    },
  },
  ...[
    ['video-converter', {}], ['video-trim', { start: 1 }], ['mute-video', {}], ['video-enhance', {}], ['deinterlace-tool', {}],
    ['video-compare', { other: 'vp9.webm' }], ['video-joiner', { files: ['clip.mp4', 'large.mp4'] }], ['subtitle-burner', { subs: true }],
  ].map(([tool, values]) => ({
    tool, name: 'LK-120 WebM output of a moving clip with stereo sound: ' + tool, timeout,
    async run({ open }) {
      const result = (await run(open, tool, {
        ...values, format: 'WebM', files: [].concat(values.files || 'clip.mp4').map(file),
        ...(values.other ? { other: file(values.other) } : {}), ...(values.subs ? { subs: srt('webm.srt', 'Hello') } : {}),
      })).read();
      assert.equal(result.video[0].codec_name, 'vp8');
      assert.equal(result.audio[0]?.codec_name, tool === 'mute-video' ? undefined : 'opus');
      near(result.seconds, tool === 'video-trim' ? 2 : tool === 'video-joiner' ? 5 : 3, 0.15, 'length');
    },
  })),
  {
    tool: 'video-suite', name: 'LK-120 Video Studio exports WebM', timeout,
    async run({ open }) {
      const { bytes } = await studioExport(open, { clip: file('clip.mp4'), format: 'webm' });
      const result = read({ name: 'studio.webm', bytes });
      assert.deepEqual([result.video[0].codec_name, result.audio[0].codec_name], ['vp8', 'opus']);
      near(result.seconds, 3, 0.15, 'length');
    },
  },
  {
    tool: 'subtitle-burner', name: 'LK-122 burned subtitles are visible, and only while a cue is on', timeout,
    async run({ open }) {
      const vtt = text('cue.vtt', 'WEBVTT\n\n00:00.500 --> 00:02.000\nŻółć Привет\n');
      for (const subs of [srt('cue.srt', 'Hello subtitle'), vtt]) {
        const result = (await run(open, 'subtitle-burner', { files: file('black.mp4'), subs, format: 'MP4' })).read();
        assert.ok(brightest(result.path, 1.2) > 200, 'no text at 1.2 s');
        assert.ok(brightest(result.path, 0.2) < 40 && brightest(result.path, 2.5) < 40, 'text outside the cue');
      }
    },
  },
  {
    tool: 'subtitle-burner', name: 'LK-122 cues that the bundled font cannot show are drawn by the browser', timeout,
    async run({ open }) {
      const result = (await run(open, 'subtitle-burner', { files: file('black.mp4'), subs: srt('other.srt', '字幕 ♪ مرحبا'), format: 'MP4' }, { plainHttp: true })).read();
      assert.ok(brightest(result.path, 1.2) > 200, 'no text at 1.2 s');
      assert.ok(brightest(result.path, 0.2) < 40 && brightest(result.path, 2.5) < 40, 'text outside the cue');
    },
  },
  {
    tool: 'video-suite', name: 'LK-122 Video Studio burns visible subtitles', timeout,
    async run({ open }) {
      const { bytes } = await studioExport(open, { clip: file('black.mp4'), subtitles: srt('studio.srt', 'Hello subtitle') });
      const result = read({ name: 'studio.mp4', bytes });
      assert.ok(brightest(result.path, 1.2) > 200, 'no text at 1.2 s');
      assert.ok(brightest(result.path, 2.5) < 40, 'text outside the cue');
    },
  },
  {
    tool: 'video-joiner', name: 'LK-206 clips with other codecs, sizes, rates and channels play in full', timeout,
    async run({ open }) {
      for (const [second, seconds, hz] of [['vp9.webm', 5, 880], ['large.mp4', 5, 880]]) {
        const result = (await run(open, 'video-joiner', { files: [file('clip.mp4'), file(second)], format: 'MP4' })).read();
        near(Number(result.video[0].duration), seconds, 0.1, second + ' picture');
        near(Number(result.audio[0].duration), seconds, 0.1, second + ' sound');
        assert.deepEqual([result.video[0].width, result.video[0].height], [640, 360]);
        near(pitch(samples(result.path, 3.5, 1)), hz, 15, second + ' pitch');
      }
    },
  },
  {
    tool: 'video-joiner', name: 'LK-206 a silent clip first does not remove the sound of the next one', timeout,
    async run({ open }) {
      const result = (await run(open, 'video-joiner', { files: [file('silent.mp4'), file('clip.mp4')], format: 'MP4' })).read();
      near(result.seconds, 5, 0.15, 'length');
      assert.ok(rms(samples(result.path, 0.5, 1)) < 0.001, 'silence first');
      assert.ok(rms(samples(result.path, 3, 1)) > 0.1, 'then sound');
    },
  },
  {
    tool: 'video-joiner', name: 'LK-206 equal clips are still copied without encoding', timeout,
    async run({ open }) {
      const result = await run(open, 'video-joiner', { files: [file('clip.mp4'), file('clip.mp4')], format: 'MP4' });
      near(result.read().seconds, 6, 0.1, 'length');
      assert.match(result.stats.Method, /^Copied/);
    },
  },
  ...[
    ['audio-converter', 'stereo.wav', 2], ['extract-audio', 'clip.mp4', 2], ['extract-audio', 'surround.mkv', 6], ['audio-joiner', 'stereo.wav', 2], ['normalize-audio', 'stereo.wav', 2],
    ['vocal-remover', 'stereo.wav', 2],
  ].map(([tool, input, channels]) => ({
    tool, name: `LK-467 Opus output of ordinary sound: ${tool} ${input}`, timeout,
    async run({ open }) {
      const { audio } = (await run(open, tool, { files: tool === 'audio-joiner' ? [file(input), file('mono.wav')] : file(input), format: 'OPUS' })).read();
      assert.deepEqual([audio[0].codec_name, audio[0].channels], ['opus', channels]);
    },
  })),
  ...['subtitle-burner', 'deinterlace-tool', 'video-enhance', 'deshake', 'video-joiner', 'timelapse'].map((tool) => ({
    tool, name: 'LK-470 odd picture sizes: ' + tool, timeout,
    async run({ open }) {
      const files = tool === 'timelapse' ? [file('odd.png')] : tool === 'video-joiner' ? [file('odd.webm'), file('odd.webm')] : file('odd.webm');
      const { video } = (await run(open, tool, {
        files, ...(['timelapse', 'deshake'].includes(tool) ? {} : { format: 'MP4' }), ...(tool === 'subtitle-burner' ? { subs: srt('odd.srt', 'Hello') } : {}),
      })).read();
      assert.deepEqual([video[0].width, video[0].height, video[0].pix_fmt], [...(tool === 'timelapse' ? [1366, 768] : [642, 362]), 'yuv420p']);
    },
  })),
  {
    tool: 'video-enhance', name: 'LK-470 the common colour format is used', timeout,
    async run({ open }) {
      const { video } = (await run(open, 'video-enhance', { files: file('full-colour.mp4'), format: 'MP4' })).read();
      assert.equal(video[0].pix_fmt, 'yuv420p');
    },
  },
  {
    tool: 'audio-fade', name: 'LK-605 a recording without a stored length', timeout,
    async run({ open }) {
      const faded = (await run(open, 'audio-fade', { files: file('voice.webm'), from: 0, to: 2, format: 'WAV' })).read();
      near(faded.seconds, 12, 0.1, 'faded length');
      assert.ok(rms(samples(faded.path, 11.8, 0.15)) < rms(samples(faded.path, 9, 0.5)) / 4, 'fade at the end');
      const ringtone = (await run(open, 'ringtone-maker', { files: file('voice.webm'), duration: 10, format: 'MP3' })).read();
      near(ringtone.seconds, 10, 0.1, 'ringtone length');
    },
  },
  {
    tool: 'ringtone-maker', name: 'LK-606 a fade of 0 keeps a sharp start', timeout,
    async run({ open }) {
      for (const [tool, values] of [['audio-fade', { from: 0, to: 0, format: 'WAV' }], ['ringtone-maker', { duration: 3, fade: 0, format: 'MP3' }]]) {
        const result = (await run(open, tool, { files: file('mono.wav'), ...values })).read();
        near(rms(samples(result.path, 0.05, 0.1)) / rms(samples(result.path, 2, 0.5)), 1, 0.1, tool + ' start level');
      }
    },
  },
  {
    tool: 'normalize-audio', name: 'LK-607 the sample rate stays', timeout,
    async run({ open }) {
      for (const [input, rate] of [['mono.wav', 44100], ['stereo.flac', 48000]]) {
        for (const format of ['WAV', 'FLAC', 'OGG', 'M4A']) {
          const { audio } = (await run(open, 'normalize-audio', { files: file(input), format })).read();
          assert.equal(Number(audio[0].sample_rate), rate, input + ' to ' + format);
        }
      }
    },
  },
  {
    tool: 'subtitle-muxer', name: 'LK-611 WebM output from an H.264 video', timeout,
    async run({ open }) {
      const result = (await run(open, 'subtitle-muxer', { files: file('clip.mp4'), subs: srt('mux.srt', 'Hello'), format: 'WebM' })).read();
      assert.deepEqual([result.video, result.audio, result.subtitle].map(([stream]) => stream.codec_name), ['vp8', 'opus', 'webvtt']);
      near(result.seconds, 3, 0.15, 'length');
    },
  },
  {
    tool: 'subtitle-muxer', name: 'LK-612 subtitles that are already in the video stay', timeout,
    async run({ open }) {
      const first = path('first.mkv');
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-i', file('clip.mp4'), '-i', srt('first.srt', 'Original track'), '-map', '0', '-map', '1', '-c', 'copy', '-c:s', 'srt', '-metadata:s:s:0', 'language=fre', first]);
      for (const format of ['MKV', 'MP4', 'WebM']) {
        const result = (await run(open, 'subtitle-muxer', { files: first, subs: srt('second.srt', 'Second track'), format })).read();
        assert.equal(result.subtitle.length, 2, format);
        assert.equal(result.subtitle[0].tags.language, 'fre', format);
        const texts = [0, 1].map((track) => srtOf(result.path, track));
        assert.match(texts[0], /Original track/);
        assert.match(texts[1], /Second track/);
      }
    },
  },
  {
    tool: 'chapter-editor', name: 'LK-613 chapters are counted in the file that was written', timeout,
    async run({ open }) {
      const chapters = '00:00:00 One\n00:00:02 Two';
      for (const name of ['stereo.wav', 'stereo.flac', 'stereo.ogg']) await failsWith(open, 'chapter-editor', { files: file(name), chapters }, /cannot hold chapters.*M4A/);
      const kept = await run(open, 'chapter-editor', { files: file('stereo.mp3'), chapters });
      assert.equal(kept.stats.Chapters, '2');
      assert.deepEqual(kept.read().chapters.map((chapter) => chapter.tags.title), ['One', 'Two']);
    },
  },
  {
    tool: 'ringtone-maker', name: 'LK-615 songs with cover art', timeout,
    async run({ open }) {
      const song = path('song.mp3');
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-i', file('stereo.wav'), ...source('color=red:s=300x300'), '-map', '0', '-map', '1', '-frames:v', '1', '-c:a', 'libmp3lame', '-c:v', 'mjpeg', '-disposition:v', 'attached_pic', song]);
      for (const format of ['M4A', 'OGG', 'MP3']) {
        const result = (await run(open, 'ringtone-maker', { files: song, duration: 3, format })).read();
        assert.deepEqual([result.video.length, result.audio.length], [format === 'OGG' ? 0 : 1, 1], format);
      }
    },
  },
  {
    tool: 'deshake', name: 'LK-617 a camera file with PCM sound', timeout,
    async run({ open }) {
      const { video, audio } = (await run(open, 'deshake', { files: file('camera.mov') })).read();
      assert.deepEqual([video[0].codec_name, audio[0].codec_name], ['h264', 'aac']);
    },
  },
  {
    tool: 'video-trim-widget', name: 'LK-688 a browser recording without a stored length', timeout,
    async run({ open }) {
      near((await trimWidget(open, file('screen.webm'))).seconds, 3, 0.15, 'length');
    },
  },
  {
    tool: 'video-trim-widget', name: 'LK-689 odd picture sizes', timeout,
    async run({ open }) {
      const { video } = await trimWidget(open, file('odd.webm'));
      assert.deepEqual([video[0].width, video[0].height, video[0].pix_fmt], [642, 362, 'yuv420p']);
    },
  },
  {
    tool: 'video-trim', name: 'LK-838 a start past the end is refused', timeout,
    async run({ open }) {
      for (const [tool, input, format] of [['video-trim', 'clip.mp4', 'MP4'], ['audio-trimmer', 'mono.wav', 'WAV'], ['extract-audio', 'clip.mp4', 'MP3'], ['ringtone-maker', 'mono.wav', 'MP3'], ['video-to-gif', 'clip.mp4']]) {
        await failsWith(open, tool, { files: file(input), start: 20, ...(format ? { format } : {}) }, /start \(20 s\) is at or past the end/);
      }
    },
  },
  {
    tool: 'video-crop', name: 'LK-909 an area past the edge is refused with the real size', timeout,
    async run({ open }) {
      await failsWith(open, 'video-crop', { files: file('clip.mp4'), w: 640, h: 360, x: 100, y: 0 }, /640 × 360/);
      const turned = path('turned.mp4');
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-display_rotation', '90', '-i', file('clip.mp4'), '-c', 'copy', turned]);
      await failsWith(open, 'video-crop', { files: turned, w: 640, h: 360, x: 0, y: 0 }, /360 × 640/);
      const { video } = (await run(open, 'video-crop', { files: turned, w: 360, h: 600, x: 0, y: 40, format: 'MP4' })).read();
      assert.deepEqual([video[0].width, video[0].height], [360, 600]);
    },
  },
  {
    tool: 'video-converter', name: 'a video in AV1 is not called damaged', timeout,
    async run({ open }) {
      const clip = path('phone.webm'), words = srt('words.srt', 'Hello');
      writeFileSync(clip, Buffer.from(AV1, 'base64'));
      for (const [id, values] of [['video-converter', { files: clip }], ['video-frames', { files: clip }], ['subtitle-burner', { files: clip, subs: words }], ['video-compare', { files: file('silent.mp4'), other: clip }]]) {
        await failsWith(open, id, values, /^"phone\.webm" holds AV1 video, which cannot be decoded here\. This does not mean that the file is damaged\./);
      }
      // Tools that copy the picture work.
      assert.equal((await run(open, 'subtitle-muxer', { files: clip, subs: words, format: 'MKV' })).read().video[0].codec_name, 'av1');
      const broken = path('broken.mp4');
      writeFileSync(broken, Buffer.alloc(5000, 7));
      await failsWith(open, 'video-converter', { files: broken }, /The file is damaged/);
    },
  },
  {
    tool: 'video-compare', name: 'the comparison is as long as the longer picture, whatever the length of the sound', timeout,
    async run({ open }) {
      const brief = once('brief-sound.mp4', () => ['-i', file('clip.mp4'), '-af', 'atrim=0:1', '-c:v', 'copy']);
      const loud = once('long-sound.mp4', () => ['-t', '1', '-i', file('silent.mp4'), '-i', file('stereo.wav'), '-c:v', 'libx264', '-c:a', 'aac']);
      const late = once('late-picture.mp4', () => ['-itsoffset', '1', '-i', file('silent.mp4'), '-i', file('mono.wav'), '-c:v', 'copy', '-c:a', 'aac']);
      const silent = file('silent.mp4');
      for (const [first, second, format, seconds] of [[brief, silent, 'MP4', 3], [brief, file('black.mp4'), 'WebM', 3], [silent, brief, 'MKV', 3], [loud, silent, 'MP4', 2], [late, silent, 'MP4', 3]]) {
        const made = (await run(open, 'video-compare', { files: first, other: second, format })).read(), label = `${first} and ${second} in ${format}`;
        near(made.seconds, seconds, 0.1, label);
        near(frameTimes(made.path).at(-1), seconds, 0.1, 'last picture of ' + label);
      }
    },
  },
  {
    tool: 'subtitle-muxer', name: 'an MP4 file keeps subtitles that overlap', timeout,
    async run({ open }) {
      const cues = cueList([[0, 2, 'Anna'], [1, 3, 'Ben']]), subs = text('overlap.srt', cues);
      const expected = [[0, 'Anna'], [1, 'Anna'], [2, 'Ben']];
      const read = (made) => [cuesOf(made.path, 0), JSON.parse(toolCommand('ffprobe', ['-v', 'error', '-select_streams', 's:0', '-show_entries', 'packet=pts_time,size', '-of', 'json', made.path])).packets.filter(({ size }) => size > 2).map(({ pts_time: at }) => Math.round(at))];
      const muxed = (await run(open, 'subtitle-muxer', { files: file('clip.mp4'), subs, format: 'MP4' })).read();
      assert.deepEqual(read(muxed), [expected, [0, 1, 2]]);
      assert.match(srtOf(muxed.path), /Anna\nBen/);
      // Also from tracks that are in the video already, with and without styles.
      for (const codec of ['srt', 'ass']) {
        const film = once(`overlap-${codec}.mkv`, () => ['-i', file('clip.mp4'), '-i', subs, '-map', '0', '-map', '1', '-c', 'copy', '-c:s', codec]);
        assert.deepEqual(read((await run(open, 'video-converter', { files: film, format: 'MP4' })).read()), [expected, [0, 1, 2]], codec);
      }
      // A cue that is there twice is shown once.
      const twice = (await run(open, 'subtitle-muxer', { files: file('clip.mp4'), subs: text('twice.srt', cueList([[0, 2, 'Anna'], [0, 2, 'Anna'], [1, 3, 'Ben']])), format: 'MP4' })).read();
      assert.deepEqual(srtOf(twice.path).split('\n').filter((line) => /[A-Z]/.test(line)), ['Anna', 'Anna', 'Ben', 'Ben']);
    },
  },
  {
    tool: 'video-trim', name: 'a subtitle track of drawings alone is left out where only MKV can hold it', timeout,
    async run({ open }) {
      const words = 'Dialogue: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,Words\n', head = '[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n';
      const sign = head + 'Dialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100{\\p0}\n';
      const film = (name, source) => once(name + '.mkv', () => ['-i', file('clip.mp4'), '-i', text(name + '.ass', source), '-map', '0', '-map', '1', '-c', 'copy']);
      const both = film('sign-words', sign + words);
      for (const [format, tracks] of [['MP4', 0], ['WebM', 0], ['MKV', 1]]) {
        const result = await run(open, 'video-trim', { files: both, start: 1.8, duration: 1, format });
        assert.equal(result.read().subtitle.length, tracks, format);
        if (tracks) assert.equal(result.note, undefined);
        else assert.match(result.note, new RegExp(`^Left out, because ${format} cannot hold it: 1 subtitle track with drawings and no text\\. Choose MKV`));
      }
      for (const format of ['MP4', 'WebM']) await failsWith(open, 'subtitle-muxer', { files: file('clip.mp4'), subs: text('sign.ass', sign), format }, new RegExp(`only drawings and no text, which ${format} cannot hold`));
      // Subtitle Extractor leaves the points of the drawing out too.
      const { files: [taken] } = await run(open, 'subtitle-extractor', { files: both, target: 'SRT' });
      assert.deepEqual([/Words/.test(taken.bytes), /m 0 0|\n2\n/.test(taken.bytes)], [true, false]);
      const playlist = await run(open, 'hls-ladder', { files: film('sign', sign), ladder: '480p + 360p' });
      assert.deepEqual([playlist.error, /SUBTITLES/.test(playlist.text)], [undefined, false]);
      assert.match(playlist.note, /Left out: 1 subtitle track\./);
    },
  },
  {
    tool: 'video-resize', name: 'a video with a new size has square pixels and plays at that size', timeout,
    async run({ open }) {
      // Shown as 1024 × 576, as on a DVD.
      const wide = once('wide.mp4', () => [...moving('720x576', 1), '-vf', 'setsar=64/45', ...h264]);
      const turned = path('wide-turned.mp4');
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-display_rotation', '90', '-i', wide, '-c', 'copy', turned]);
      const cases = [
        ['video-resize', 'clip.mp4', { w: 500, h: 500 }, '500x500 1:1'], ['video-resize', 'clip.mp4', { w: 500, h: 0 }, '500x282 1:1'], ['video-resize', wide, { w: 640, h: 0 }, '640x360 1:1'], ['video-resize', turned, { w: 360, h: 0 }, '360x640 1:1'],
        // Compressing keeps the shape of the pixels.
        ['video-compress', 'clip.mp4', { w: 500 }, '500x282 1:1'], ['video-compress', wide, { w: 360 }, '360x288 64:45'], ['video-compress', turned, { w: 288 }, '288x360 45:64'],
      ];
      for (const [id, from, values, expected] of cases) {
        const { video: [made] } = (await run(open, id, { files: from === 'clip.mp4' ? file(from) : from, ...values, format: 'MP4' })).read();
        assert.equal(`${made.width}x${made.height} ${made.sample_aspect_ratio}`, expected, `${id} ${JSON.stringify(values)}`);
      }
      // Odd numbers give the next even size, or for a largest width the one below it, without a black edge.
      for (const [id, values, expected, note] of [
        ['video-resize', { w: 501, h: 301, format: 'MP4' }, [502, 302], /^The video is 502 pixels wide instead of 501 and 302 pixels high instead of 301, because its width and height have to be even\.$/],
        ['video-resize', { w: 501, h: 0, format: 'WebM' }, [502, 282], /^The video is 502 pixels wide instead of 501,/], ['video-compress', { w: 501, format: 'MP4' }, [500, 282]],
      ]) {
        const result = await run(open, id, { files: file('clip.mp4'), ...values }), { path: saved, video: [made] } = result.read();
        assert.deepEqual([made.width, made.height], expected, id);
        if (note) assert.match(result.note, note); else assert.equal(result.note, undefined);
        const edge = toolCommand('ffmpeg', ['-v', 'error', '-i', saved, '-frames:v', '1', '-vf', `crop=2:200:${expected[0] - 2}:60,format=rgb24`, '-f', 'rawvideo', '-']);
        assert.ok(edge.reduce((sum, value) => sum + value, 0) / edge.length > 60, id + ' has a black edge');
      }
      // Pictures cannot say that their pixels are wide.
      for (const [id, values, expected] of [['video-frames', { count: 1, width: 4096 }, [1024, 576]], ['video-to-gif', { duration: 0.2, width: 512 }, [512, 288]]]) {
        const { files: [picture] } = await run(open, id, { files: wide, ...values }), saved = path('shape-' + picture.name);
        writeFileSync(saved, picture.bytes);
        const [{ width, height }] = JSON.parse(toolCommand('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', saved])).streams;
        assert.deepEqual([width, height], expected, id);
      }
    },
  },
  {
    tool: 'subtitle-burner', name: 'cues of a WebVTT file are drawn at their place, also by Video Studio', timeout,
    async run({ open }) {
      const cues = [['line:0', 'Top'], ['line:50% position:60% align:start', 'Middle'], ['align:end', 'Low']];
      const boxes = async (name, chosen, studio) => {
        const subs = text(name, 'WEBVTT\n\n' + chosen.map(([settings, words]) => `00:00.000 --> 00:03.000 ${settings}\n${words}\n`).join('\n'));
        const { path: made } = studio ? read({ name: 'studio.mp4', bytes: (await studioExport(open, { clip: file('black.mp4'), subtitles: subs })).bytes }) : (await run(open, 'subtitle-burner', { files: file('black.mp4'), subs, format: 'MP4' })).read();
        const gray = toolCommand('ffmpeg', ['-v', 'error', '-ss', '1', '-i', made, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
        // The text in each third of the picture as [left, right, top, bottom].
        return [0, 1, 2].map((third) => {
          let box = [640, 0, 360, 0];
          for (let y = third * 120; y < third * 120 + 120; y++) for (let x = 0; x < 640; x++) if (gray[y * 640 + x] > 120) box = [Math.min(box[0], x), Math.max(box[1], x), Math.min(box[2], y), Math.max(box[3], y)];
          return box;
        });
      };
      // With a sign that the engine's font does not have, the browser draws all of them.
      for (const [name, chosen, studio] of [['places.vtt', cues], ['places-drawn.vtt', [['line:0', 'Top \u65e5'], ...cues.slice(1)]], ['places-studio.vtt', cues, true]]) {
        const [top, middle, low] = await boxes(name, chosen, studio);
        near((top[0] + top[1]) / 2, 320, 5, name + ': middle of the text at the top');
        assert.ok(top[2] < 40 && top[3] < 60, `${name}: the first text is at ${top}`);
        near(middle[0], 384, 6, name + ': left side of the second text');
        assert.ok(middle[2] >= 180 && middle[3] < 212, `${name}: the second text is at ${middle}`);
        near(low[1], 623, 5, name + ': right side of the third text');
        assert.ok(low[2] > 310, `${name}: the third text is at ${low}`);
      }
    },
  },
  {
    tool: 'subtitle-burner', name: 'cues of a WebVTT file on neighbouring lines keep their order, and Hebrew text starts on the right', timeout,
    async run({ open }) {
      const long = 'This text is so long that it has to be broken into two lines, because it is far wider than the whole picture is';
      // The rows of text in the picture as [left, right, top, bottom], from top to bottom.
      const rows = async (name, chosen) => {
        const subs = text(name, 'WEBVTT\n\n' + chosen.map(([settings, words, from = 0]) => `00:0${from}.000 --> 00:03.000 ${settings}\n${words}\n`).join('\n'));
        const { path: made } = (await run(open, 'subtitle-burner', { files: file('black.mp4'), subs, format: 'MP4' })).read();
        const gray = toolCommand('ffmpeg', ['-v', 'error', '-ss', '2', '-i', made, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']), found = [];
        for (let y = 0; y < 360; y++) {
          const lit = [...gray.subarray(y * 640, y * 640 + 640).keys()].filter((x) => gray[y * 640 + x] > 120);
          if (!lit.length) continue;
          if (found.at(-1)?.[3] !== y - 1) found.push([640, 0, y, y]);
          const box = found.at(-1);
          [box[0], box[1], box[3]] = [Math.min(box[0], lit[0]), Math.max(box[1], lit.at(-1)), y];
        }
        return found;
      };
      const [short, wide] = ['UP', 'WIDER TEXT BELOW'];
      for (const [name, chosen, lines = 2] of [
        ['percent.vtt', [['line:84.66%', short], ['line:90%', wide]]], ['last.vtt', [['line:-2', short], ['line:-1', wide]]], ['first.vtt', [['line:1', wide], ['line:0', short]]],
        ['drawn.vtt', [['line:84.66%', short + '\u65e5'], ['line:90%', wide]]], ['later.vtt', [['line:84.66%', short], ['line:90%', wide, 1]]], ['broken.vtt', [['line:84%', short], ['line:90%', long]], 3],
      ]) {
        const found = await rows(name, chosen), widths = found.map(([left, right]) => right - left);
        assert.equal(found.length, lines, `${name}: ${JSON.stringify(found)}`);
        assert.equal(widths.indexOf(Math.min(...widths)), 0, `${name}: the short text is not on top: ${JSON.stringify(found)}`);
      }
      const [tagged] = await rows('hebrew.vtt', [['line:0 align:start', '<i>\u05e9\u05dc\u05d5\u05dd</i>']]);
      near(tagged[1], 623, 5, 'right side of the Hebrew text');
    },
  },
  {
    tool: 'subtitle-muxer', name: 'H.265 that is copied into MP4 is marked for the players of Apple', timeout,
    async run({ open }) {
      const film = once('hevc.mkv', () => [...moving('320x180', 2, 25), '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-pix_fmt', 'yuv420p']);
      const old = path('hev1.mp4');
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-i', film, '-c', 'copy', '-tag:v', 'hev1', old]);
      for (const [id, values] of [['subtitle-muxer', { files: film, subs: srt('h265.srt', 'Hello'), format: 'MP4' }], ['video-joiner', { files: [film, film], format: 'MP4' }], ['chapter-editor', { files: old, chapters: '00:00:00 One' }]]) {
        const { video: [made] } = (await run(open, id, values)).read();
        assert.deepEqual([made.codec_name, made.codec_tag_string], ['hevc', 'hvc1'], id);
      }
    },
  },
  {
    tool: 'filmstrip-sheet', name: 'an upright video is shown whole', timeout,
    async run({ open }) {
      // Red above, blue below, shown upright.
      const upright = path('upright.mp4'), flat = once('flat.mp4', () => ['-f', 'lavfi', '-i', 'color=red:s=180x320:r=10:d=1', '-vf', 'drawbox=y=160:h=160:color=blue:t=fill,transpose=1', ...h264]);
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-display_rotation', '90', '-i', flat, '-c', 'copy', upright]);
      const { files: [sheet] } = await run(open, 'filmstrip-sheet', { files: upright, frames: 2, columns: 2 }), saved = path('upright.png');
      writeFileSync(saved, sheet.bytes);
      const raw = toolCommand('ffmpeg', ['-v', 'error', '-i', saved, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']), width = 2 * 182 + 16;
      assert.equal(raw.length, width * 336 * 3);
      const colour = (x, y) => { const at = (y * width + x) * 3; return raw[at] > 200 ? 'red' : raw[at + 2] > 200 ? 'blue' : 'dark'; };
      for (const left of [8, 190]) assert.deepEqual([[2, 10], [175, 10], [90, 160], [90, 172], [2, 321], [175, 321]].map(([x, y]) => colour(left + x, y)), ['red', 'red', 'red', 'blue', 'blue', 'blue']);
    },
  },
  {
    tool: 'video-inspector', name: 'the shown size, the rotation, the frame rate and the tags of Ogg files are listed', timeout,
    async run({ open }) {
      const table = async (id, files) => {
        const session = await open(), result = await session.runTool(id, { files }, { timeout: 240000 });
        assert.equal(result.error, undefined);
        const rows = await session.page.locator('#result table tr').evaluateAll((all) => all.map((row) => [...row.cells].map((cell) => cell.textContent.trim())));
        return { ...result, rows: rows.filter((row) => /^\d+$/.test(row[0])), text: await session.page.locator('#result').textContent() };
      };
      const phone = path('phone.mp4');
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-display_rotation', '-90', '-i', file('clip.mp4'), '-c', 'copy', phone]);
      const shown = await table('video-inspector', phone);
      assert.deepEqual(shown.rows.map((row) => [row[3], row[6]]), [['360 × 640', '30'], ['—', '—']]);
      assert.equal(shown.stats.Rotation, 'Stored as 640 × 360, shown turned 90° clockwise');
      const covered = once('covered.mp3', () => ['-i', file('stereo.mp3'), '-i', file('cover.jpg'), '-map', '0', '-map', '1', '-c', 'copy', '-disposition:v', 'attached_pic']);
      assert.deepEqual((await table('audio-inspector', covered)).rows.map((row) => row[6]), ['—', '—']);
      const song = once('tagged.ogg', () => [...tone(440, 1), '-metadata', 'title=Žluťoučký kůň', '-metadata', 'artist=Band']);
      const { text: words } = await table('audio-inspector', song);
      for (const word of ['Žluťoučký kůň', 'Band']) assert.ok(words.includes(word), word);
    },
  },
  {
    tool: 'video-crop', name: 'odd numbers cut at the very pixels, and a note says when a line is added', timeout,
    async run({ open }) {
      const picture = (from, filter) => toolCommand('ffmpeg', ['-v', 'error', '-i', from, '-vf', filter, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
      const apart = (one, other) => one.reduce((sum, value, i) => sum + Math.abs(value - other[i]), 0) / one.length;
      for (const [size, format, sizes, note] of [[101, 'MP4', [102, 102], /102 × 102.*on the right and at the bottom/], [100, 'MP4', [100, 100], undefined], [101, 'WebM', [102, 102], /102 × 102/]]) {
        const result = await run(open, 'video-crop', { files: file('clip.mp4'), w: size, h: size, x: 11, y: 11, format, quality: 10 }), made = result.read();
        assert.deepEqual([made.video[0].width, made.video[0].height], sizes);
        if (note) assert.match(result.note, note); else assert.ok(!result.note, result.note);
        const cut = picture(made.path, `format=gray,crop=${size}:${size}:0:0`), at = (place) => apart(cut, picture(file('clip.mp4'), `format=gray,crop=${size}:${size}:${place}`));
        const right = at('11:11');
        for (const place of ['10:10', '11:10', '10:11', '12:12']) assert.ok(right * 2 < at(place), `${size} ${format}: ${right} at 11:11, ${at(place)} at ${place}`);
      }
    },
  },
  {
    tool: 'video-crop', name: 'odd sizes keep their last column and row, also when a video is only converted', timeout,
    async run({ open }) {
      // Gray everywhere, so that a missing column or row is black.
      const gray = once('gray.webm', () => [...source('color=0xAEAEAE:s=642x362:r=25:d=1'), '-vf', odd, '-c:v', 'libvpx', '-b:v', '1M']);
      const edges = (made, width, height) => {
        const raw = toolCommand('ffmpeg', ['-v', 'error', '-i', made, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
        assert.equal(raw.length, width * height);
        return [raw[20 * width + width - 2], raw[20 * width + width - 1], raw[(height - 2) * width + 20], raw[(height - 1) * width + 20]].map((value) => value > 140 ? 'gray' : value < 40 ? 'black' : value);
      };
      const both = ['gray', 'black', 'gray', 'black'];
      for (const [w, h, x, y, expected] of [[101, 101, 0, 0, both], [101, 100, 10, 10, ['gray', 'black', 'gray', 'gray']], [100, 101, 0, 0, ['gray', 'gray', 'gray', 'black']], [100, 100, 0, 0, ['gray', 'gray', 'gray', 'gray']]]) {
        const { path: made } = (await run(open, 'video-crop', { files: gray, w, h, x, y })).read();
        assert.deepEqual(edges(made, w + w % 2, h + h % 2), expected, `${w} x ${h} at ${x}, ${y}`);
      }
      for (const [id, values] of [['video-converter', {}], ['video-converter', { format: 'WebM' }], ['video-rotate', { angle: '180°' }], ['subtitle-muxer', { subs: srt('gray.srt', 'Hello') }]]) assert.deepEqual(edges((await run(open, id, { files: gray, ...values })).read().path, 642, 362), both, id);
    },
  },
  {
    tool: 'subtitle-extractor', name: 'sound that really begins before the picture does not move the subtitles', timeout,
    async run({ open }) {
      const film = (codec, sound, picture) => once(`before-${codec}.mkv`, () => ['-itsoffset', String(sound), ...tone(440, 4), '-itsoffset', String(picture), ...moving('160x90', 4), '-itsoffset', String(picture), '-i', cueFile, '-copyts', '-map', '1', '-map', '0', '-map', '2', ...h264, '-c:a', codec, '-c:s', 'srt']);
      const cueFile = text('before.srt', cueList([[1, 2, 'One'], [3, 4, 'Two']]));
      const first = (result) => result.files[0].bytes.toString().match(/[\d:,]+ -->/)[0];
      assert.equal(first(await run(open, 'subtitle-extractor', { files: film('flac', 1, 1.04), index: 0 })), '00:00:01,040 -->');
      // The silence in front of coded sound is no such beginning, whatever the codec.
      for (const codec of ['aac', 'libmp3lame', 'ac3', 'mp2', 'libvorbis']) {
        const plain = once(`lead-${codec}.mkv`, () => [...tone(440, 4), ...moving('160x90', 4), '-i', cueFile, '-map', '1', '-map', '0', '-map', '2', ...h264, '-c:a', codec, '-c:s', 'srt']);
        const late = once(`lead-late-${codec}.mkv`, () => ['-copyts', '-i', plain, '-map', '0', '-c', 'copy', '-output_ts_offset', '1']);
        assert.equal(first(await run(open, 'subtitle-extractor', { files: late, index: 0 })), '00:00:01,000 -->', codec);
      }
    },
  },
  {
    tool: 'subtitle-muxer', name: 'drawings that are left out of an ASS file are named, and no time is called unreadable', timeout,
    async run({ open }) {
      const events = [['1', '2', 'Words here'], ['3', '4', '{\\p1}m 0 0 l 100 0 100 100{\\p0}And words'], ['5', '6', '{\\p1}m 0 0 l 100 0 100 100{\\p0}']];
      const ass = text('mixed.ass', `[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${events.map(([from, to, words]) => `Dialogue: 0,0:00:0${from}.00,0:00:0${to}.00,Default,,0,0,0,,${words}\n`).join('')}`);
      for (const [format, note] of [['WebM', 'Left out, because WebM cannot hold them: the drawings in the subtitle file. Choose MKV to keep everything.'], ['MP4', 'Left out, because MP4 cannot hold them: the drawings in the subtitle file. Choose MKV to keep everything.'], ['MKV', undefined]]) {
        assert.equal((await run(open, 'subtitle-muxer', { files: file('clip.mp4'), subs: ass, format })).note, note, format);
      }
      // A cue whose time cannot be read is still counted.
      const broken = text('mixed-time.vtt', 'WEBVTT\n\n00:01.000 --> 00:02.000\nGood\n\n00:03.000 --> 00:0x.000\nBad\n');
      assert.equal((await run(open, 'subtitle-muxer', { files: file('clip.mp4'), subs: broken, format: 'WebM' })).note, 'Left out 1 cue whose times could not be read.');
    },
  },
  {
    tool: 'subtitle-burner', name: 'marks for the direction set the side of a WebVTT cue, and signs written as numbers are drawn', timeout,
    async run({ open }) {
      const boxes = async (name, lines) => {
        const subs = text(name, 'WEBVTT\n\n' + lines.map((words, i) => `00:00.000 --> 00:03.000 line:${20 + 30 * i}% align:start\n${words}\n`).join('\n'));
        const { path: made } = (await run(open, 'subtitle-burner', { files: file('black.mp4'), subs })).read();
        const gray = toolCommand('ffmpeg', ['-v', 'error', '-ss', '1', '-i', made, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
        return lines.map((_, i) => {
          const from = Math.round(360 * (0.18 + 0.3 * i)), lit = [];
          for (let y = from; y < from + 60; y++) for (let x = 0; x < 640; x++) if (gray[y * 640 + x] > 120) lit.push(x);
          return [lit.reduce((least, x) => Math.min(least, x), 640), lit.reduce((most, x) => Math.max(most, x), 0)];
        });
      };
      // With a Japanese sign the browser draws the cues instead of the engine.
      for (const [name, more] of [['marks.vtt', ''], ['marks-drawn.vtt', ' \u65e5']]) {
        const [arabic, latin, plain] = await boxes(name, ['&lrm;\u0633\u0644\u0627\u0645' + more, '&rlm;Hello!', '&#72;&#x65;llo']);
        near(arabic[0], 17, 5, name + ': left side of the Arabic text');
        near(latin[1], 623, 5, name + ': right side of the Latin text');
        near(plain[0], 17, 5, name + ': left side of the text without a mark');
        assert.ok(plain[1] - plain[0] < 60, `${name}: Hello is ${plain[1] - plain[0]} pixels wide`);
      }
    },
  },
  {
    tool: 'filmstrip-sheet', name: 'pictures get smaller where so many rows would make the sheet too high', timeout,
    async run({ open }) {
      const upright = once('many.mp4', () => [...moving('180x320', 4, 25), ...h264]);
      const size = ({ error, files: [sheet] }) => { assert.equal(error, undefined); return [sheet.bytes.readUInt32BE(16), sheet.bytes.readUInt32BE(20)]; };
      assert.deepEqual(size(await run(open, 'filmstrip-sheet', { files: upright, frames: 60, columns: 1 })), [171, 60 * 272 + 16]);
      assert.deepEqual(size(await run(open, 'filmstrip-sheet', { files: upright, frames: 60, columns: 2 })), [2 * 182 + 16, 30 * 320 + 16]);
      assert.deepEqual(size(await run(open, 'video-thumbnails', { files: upright, count: 100, interval: 0.04, columns: 1 })), [92, 16300]);
    },
  },
  {
    tool: 'silence-splitter', name: 'parts of 16-bit sound are exact copies, also with six channels and where the browser reads it as Safari does', timeout,
    async run({ open }) {
      // Every value of 16 bits, one after the other.
      const all = Buffer.from(Int16Array.from({ length: 65536 * 2 }, (_, i) => (i >> 1) - 32768).buffer), raw = path('all.raw');
      writeFileSync(raw, all);
      const two = once('all.wav', () => ['-f', 's16le', '-ar', '44100', '-ac', '2', '-i', raw]), six = once('all-six.wav', () => ['-i', two, '-af', 'pan=5.1|c0=c0|c1=c1|c2=c0|c3=c1|c4=c0|c5=c1']);
      const sums = (from) => toolCommand('ffmpeg', ['-v', 'error', '-i', from, '-c:a', 'pcm_s16le', '-f', 'md5', '-']).toString();
      const safari = () => {
        const decode = OfflineAudioContext.prototype.decodeAudioData;
        OfflineAudioContext.prototype.decodeAudioData = async function (...rest) {
          const sound = await decode.apply(this, rest);
          for (let i = 0; i < sound.numberOfChannels; i++) { const data = sound.getChannelData(i); for (let at = 0; at < data.length; at++) if (data[at] > 0) data[at] *= 32767 / 32768; }
          return sound;
        };
      };
      // WebKit itself needs no stand-in.
      for (const [from, options] of [[two], [six], ...process.env.ENGINE === 'webkit' ? [] : [[two, { init: safari }]]]) {
        const { files: [archive], error } = await run(open, 'silence-splitter', { files: from, threshold: -120 }, options), saved = path(`exact-${++count}.zip`), part = path(`exact-${count}.wav`);
        assert.equal(error, undefined);
        writeFileSync(saved, archive.bytes);
        writeFileSync(part, toolCommand('bsdtar', ['-xOf', saved, 'segment-01.wav']));
        assert.equal(sums(part), sums(from), `${from}${options ? ' as in Safari' : ''}`);
      }
    },
  },
  {
    tool: 'video-joiner', name: 'a clip of another shape stands in the middle and is not cut', timeout,
    async run({ open }) {
      // In the frame of the first clip, 320 x 240, it would be 181 pixels high.
      const gray = once('gray-wide.mp4', () => [...source('color=0xAEAEAE:s=640x362:r=24:d=1'), ...h264]);
      const { path: made } = (await run(open, 'video-joiner', { files: [file('silent.mp4'), gray] })).read();
      const raw = toolCommand('ffmpeg', ['-v', 'error', '-ss', '2.5', '-i', made, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
      const rows = Array.from({ length: 240 }, (_, y) => y).filter((y) => raw[y * 320 + 160] > 140);
      assert.equal(rows.length % 2, 0);
      assert.equal(rows[0], 239 - rows.at(-1));
    },
  },
  {
    tool: 'subtitle-extractor', name: 'subtitles come out with their stored times, and a track that is not there is an error', timeout,
    async run({ open }) {
      const film = withSubtitles('extract.mkv');
      const times = (subtitles) => [...subtitles.toString().matchAll(/(\d+):(\d+):(\d+)[.,](\d+) -->/g)].map(([, h, m, s, ms]) => h * 3600 + m * 60 + Number(s) + ms / 1000);
      const stored = (from, stream) => JSON.parse(toolCommand('ffprobe', ['-v', 'error', '-select_streams', stream, '-show_entries', 'packet=pts_time', '-of', 'json', from])).packets.map(({ pts_time: at }) => Number(at));
      const late = path('extract-late.mkv');
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-copyts', '-i', film, '-map', '0', '-c', 'copy', '-output_ts_offset', '10', late]);
      // The times of a film that begins later count from its first picture. Sound in AAC begins a little before that, and
      // FFmpeg 7 stores picture and cues of such a film 21 ms later than FFmpeg 9.
      const [begin] = stored(late, 'v:0'), expected = [[film, stored(film, 's:0')], [late, stored(late, 's:0').map((at) => Math.round((at - begin) * 1000) / 1000)]];
      for (const [from, wanted] of expected) for (const target of ['SRT', 'VTT']) assert.deepEqual(times((await run(open, 'subtitle-extractor', { files: from, index: 0, target })).files[0].bytes), wanted, `${from} as ${target}`);
      assert.deepEqual(expected[1][1], [0, 2]);
      assert.match((await run(open, 'subtitle-extractor', { files: late, index: 0, target: 'ASS' })).files[0].bytes.toString(), /Dialogue: 0,0:00:02\.00,0:00:03\.00,/);
      assert.match((await run(open, 'subtitle-extractor', { files: film, index: 1 })).files[0].bytes.toString(), /Eins/);
      await failsWith(open, 'subtitle-extractor', { files: film, index: 5 }, /There is no subtitle track 5 in this video\. Choose 0 \(fra\) or 1 \(deu\)\./);
    },
  },
  {
    tool: 'deshake', name: 'every offered size works, and a link with another number takes the nearest one', timeout,
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('deshake'), field = page.locator('#tool-form [name="block"]');
      const offered = await field.locator('option').evaluateAll((options) => options.map((option) => option.value));
      assert.deepEqual(offered, ['16', '32', '48', '64']);
      for (const block of offered) assert.equal((await run(open, 'deshake', { files: file('silent.mp4'), block })).read().video.length, 1, block);
      for (const [old, now] of [[8, '16'], [45, '48']]) {
        await page.goto('about:blank');
        await page.goto(`${session.origin}/#/tool/deshake?d=${Buffer.from(JSON.stringify({ block: old })).toString('base64url')}`);
        await page.waitForFunction((value) => document.querySelector('#tool-form [name="block"]')?.value === value, now);
      }
    },
  },
  {
    tool: 'audio-spectrogram', name: 'a short loud sound in a long recording is seen', timeout,
    async run({ open }) {
      const burst = once('burst.flac', () => source("aevalsrc='0.05*sin(2*PI*300*t)+0.8*between(t,90.05,90.2)*sin(2*PI*5000*t)':d=180:s=44100"));
      const { stats, files: [picture] } = await run(open, 'audio-spectrogram', { files: burst });
      near(Number(stats['Strongest frequency (Hz)']), 5000, 45, 'strongest frequency');
      const saved = path('burst.png');
      writeFileSync(saved, picture.bytes);
      const gray = toolCommand('ffmpeg', ['-v', 'error', '-i', saved, '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
      const bright = Array.from({ length: 640 }, (_, x) => x).filter((x) => gray[(255 - 58) * 640 + x] > 150);
      assert.ok(bright.length >= 1 && bright.length <= 3 && Math.abs(bright[0] - 320) <= 1, 'columns with the sound: ' + bright);
    },
  },
  {
    tool: 'audio-converter', name: 'title, artist and album of Ogg and Opus files are kept in every format', timeout,
    async run({ open }) {
      const tags = { title: 'Žluťoučký kůň', artist: 'Müller & Söhne', album: 'Test 日本' };
      const song = (name) => once(name, () => [...tone(440, 1), ...Object.entries(tags).flatMap(([key, value]) => ['-metadata', `${key}=${value}`])]);
      const kept = ({ name, bytes }) => {
        const saved = path(`tags-${++count}-${name}`);
        writeFileSync(saved, bytes);
        const { format, streams } = JSON.parse(toolCommand('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', saved]));
        const all = Object.fromEntries(Object.entries({ ...streams[0].tags, ...format.tags }).map(([key, value]) => [key.toLowerCase(), value]));
        return { title: all.title, artist: all.artist, album: all.album };
      };
      const cases = [['song.ogg', 'MP3'], ['song.opus', 'M4A'], ['song.opus', 'FLAC'], ['song.ogg', 'OPUS'], ['song.ogg', 'WAV'], ['song.flac', 'MP3']];
      for (const [name, format] of cases) assert.deepEqual(kept((await run(open, 'audio-converter', { files: song(name), format })).files[0]), tags, `${name} to ${format}`);
      assert.deepEqual(kept((await run(open, 'ringtone-maker', { files: song('song.ogg'), format: 'MP3' })).files[0]), tags, 'ringtone');
      assert.deepEqual(kept((await run(open, 'audio-joiner', { files: [song('song.ogg'), song('song.opus')], format: 'MP3' })).files[0]), tags, 'joined');
    },
  },
  {
    tool: 'chapter-editor', name: 'a first chapter that starts later keeps its time, also in MP4 files', timeout,
    async run({ open }) {
      const list = '00:00:01 A\n00:00:02.600 B', marks = (chapters) => chapters.map(({ start_time: at, tags }) => [Number(at), tags.title]);
      const film = await run(open, 'chapter-editor', { files: file('clip.mp4'), chapters: list }), first = film.read();
      assert.deepEqual(marks(first.chapters), [[0, 'Start'], [1, 'A'], [2.6, 'B']]);
      assert.match(film.note, /^MP4 files show their first chapter from the beginning, so a chapter "Start" was added/);
      const kept = await run(open, 'chapter-editor', { files: once('plain.mkv', () => ['-i', file('clip.mp4'), '-c', 'copy']), chapters: list }), second = kept.read();
      assert.deepEqual(marks(second.chapters), [[1, 'A'], [2.6, 'B']]);
      assert.equal(kept.note, undefined);
      // The files have a type, so the page shows a player.
      assert.deepEqual([film, kept].map(({ files }) => files[0].type), ['video/mp4', 'video/x-matroska']);
      // The list can be put back as it is.
      const { text: listed } = await run(open, 'chapter-editor', { files: second.path, mode: 'List chapters' });
      assert.equal(listed.trim(), list);
      // Tools that change the format of a video keep the time as well.
      for (const [id, values, begin] of [['video-converter', {}, 1], ['video-trim', { start: 0.5, duration: 2 }, 0.5], ['video-speed', { speed: 2 }, 0.5], ['extract-audio', { format: 'M4A' }, 1], ['video-joiner', { files: [second.path, second.path] }, 1]]) {
        const { chapters } = (await run(open, id, { files: second.path, ...values })).read();
        assert.deepEqual(chapters.slice(0, 2).map(({ tags }) => tags.title), ['Start', 'A'], id);
        near(Number(chapters[1].start_time), begin, 0.03, id);
      }
    },
  },
  {
    tool: 'scene-detector', name: 'the times of cuts are exact', timeout,
    async run({ open }) {
      const cuts = once('cuts.mp4', () => [...['red', 'blue', 'white'].flatMap((name, i) => source(`color=${name}:s=320x180:r=25:d=${[2.6, 3.04, 1][i]}`)), '-filter_complex', '[0][1][2]concat=n=3', ...h264]);
      const { text: found } = await run(open, 'scene-detector', { files: cuts });
      assert.equal(found.trim(), '00:00:02.600  (2.6s)\n00:00:05.640  (5.64s)');
      // Without any, the sentence about it is a note and not the result, which goes on to the next tool.
      const none = await run(open, 'scene-detector', { files: file('silent.mp4') });
      assert.deepEqual([none.text || '', none.files.length, none.stats['Scene changes']], ['', 0, '0']);
      assert.match(none.note, /^No scene changes passed the threshold/);
      const bare = await run(open, 'chapter-editor', { files: file('silent.mp4'), mode: 'List chapters' });
      assert.deepEqual([bare.text || '', bare.note], ['', 'This file has no chapters.']);
    },
  },
  {
    tool: 'audio-trimmer', name: 'WAV files keep the depth of a lossless recording', timeout,
    async run({ open }) {
      const deep = once('deep.wav', () => [...tone(440, 3, 44100), '-c:a', 'pcm_s24le']);
      const sums = (from, part = []) => toolCommand('ffmpeg', ['-v', 'error', '-i', from, ...part, '-c:a', 'pcm_s32le', '-f', 'md5', '-']).toString();
      const copy = (name, codec) => once(name, () => ['-i', deep, '-c:a', codec]);
      for (const [from, codec] of [[deep, 'pcm_s24le'], [copy('deep.flac', 'flac'), 'pcm_s24le'], [copy('decimals.wav', 'pcm_f32le'), 'pcm_f32le'], [copy('shallow.wav', 'pcm_s16le'), 'pcm_s16le'], [copy('lossy.mp3', 'libmp3lame'), 'pcm_s16le']]) {
        const result = (await run(open, 'audio-trimmer', { files: from, start: 1, duration: 1.5 })).read();
        assert.equal(result.audio[0].codec_name, codec, from);
        if (!from.endsWith('.mp3')) assert.equal(sums(result.path), sums(from, ['-ss', '1', '-t', '1.5']), from);
      }
      assert.equal((await run(open, 'audio-joiner', { files: [file('stereo.wav'), deep] })).read().audio[0].codec_name, 'pcm_s24le');
      const { files } = await run(open, 'silence-splitter', { files: deep }), saved = path('deep.zip'), part = path('segment.wav');
      writeFileSync(saved, files[0].bytes);
      writeFileSync(part, toolCommand('bsdtar', ['-xOf', saved, 'segment-01.wav']));
      assert.equal(sums(part), sums(deep));
    },
  },
  {
    tool: 'audio-volume', name: 'a note says when a louder recording is cut off at full scale', timeout,
    async run({ open }) {
      const full = once('full.wav', () => source('aevalsrc=0.98*sin(2*PI*440*t):s=44100:d=2'));
      assert.match((await run(open, 'audio-volume', { files: full })).note, /^At 125 % the loudest places go 1\.8 dB past full scale.* can take up to 102 %\..*Normalize Audio/);
      assert.equal((await run(open, 'audio-volume', { files: full, gain: 102 })).note, undefined);
    },
  },
  {
    tool: 'normalize-audio', name: 'the loudness that was reached is shown, and a note says when it is not the target', timeout,
    async run({ open }) {
      const measured = (result) => Number(toolCommand('sh', ['-c', 'exec ffmpeg "$@" 2>&1', 'ffmpeg', '-nostats', '-i', result.path, '-af', 'ebur128=framelog=quiet', '-f', 'null', '-']).toString().match(/I: +(-?[\d.]+) LUFS/)[1]);
      // Short strokes on a quiet hum: their peaks stand far above the loudness, as in speech.
      const strokes = once('strokes.wav', () => source("aevalsrc='0.02*sin(2*PI*200*t)+0.5*sin(2*PI*300*t)*exp(-20*mod(t,0.6))':s=44100:d=12"));
      const missed = await run(open, 'normalize-audio', { files: strokes, level: -9 }), reached = measured(missed.read());
      near(Number(missed.stats['Integrated loudness (LUFS)']), reached, 0.11, 'shown loudness');
      assert.ok(reached < -9.5, String(reached));
      assert.match(missed.note, new RegExp(`^The result has -[\\d.]+ LUFS instead of -9\\. Its peaks leave no room for more without distortion\\.$`));
      const met = await run(open, 'normalize-audio', { files: strokes, level: -30 });
      near(measured(met.read()), -30, 0.15, 'target');
      assert.equal(met.note, undefined);
      assert.match((await run(open, 'normalize-audio', { files: once('nothing.wav', () => source('anullsrc=r=44100:cl=mono:d=2')) })).note, /silent or too quiet/);
    },
  },
  {
    tool: 'normalize-audio', name: 'short, uneven and loud recordings come close to the target, and no peak passes -1.5 dB', timeout,
    async run({ open }) {
      const levels = (from) => {
        const said = toolCommand('sh', ['-c', 'exec ffmpeg "$@" 2>&1', 'ffmpeg', '-nostats', '-i', from, '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-']).toString();
        return [/I: +(-?[\d.]+) LUFS/, /Peak: +(-?[\d.]+) dBFS/].map((pattern) => Number(said.match(pattern)[1]));
      };
      const word = once('word.wav', () => source("aevalsrc='0.25*(sin(1300*t)+0.6*sin(5200*t))*exp(-9*mod(t,0.3))':s=22050:d=1.5"));
      const uneven = once('uneven.wav', () => [...source('anoisesrc=d=16:c=pink:r=44100:a=0.3:seed=5'), '-af', "volume='0.05+0.95*gt(t,10)':eval=frame"]);
      const bursts = once('bursts.wav', () => [...source('anoisesrc=d=12:c=white:r=48000:a=0.03:seed=3'), '-af', "volume='if(lt(mod(t,4),0.2),20,1)':eval=frame", '-c:a', 'pcm_f32le']);
      for (const [files, level, least] of [[word, -16, -16.4], [word, -9, -15], [uneven, -14, -14.3], [uneven, -5, -13], [bursts, -14, -14.4]]) {
        const result = await run(open, 'normalize-audio', { files, level }), [reached, peak] = levels(result.read().path), label = `${files} ${level}: ${reached} LUFS, ${peak} dB`;
        assert.ok(reached >= least && reached <= level + 0.3, label);
        assert.ok(peak <= -1.3, label);
        // The reason is given only where it is true.
        if (reached < level - 0.6) assert.match(result.note, /no room for more/, label);
        if (Math.abs(reached - level) < 0.4) assert.equal(result.note, undefined, label);
      }
    },
  },
  {
    tool: 'normalize-audio', name: 'a sound that cannot be measured keeps its level, and only peaks that are too high are held down', timeout,
    async run({ open }) {
      const peak = (path) => Number(toolCommand('sh', ['-c', 'exec ffmpeg "$@" 2>&1', 'ffmpeg', '-nostats', '-i', path, '-af', 'volumedetect', '-f', 'null', '-']).toString().match(/max_volume: (-?[\d.]+)/)[1]);
      const few = 'Loudness needs at least 0.4 seconds of sound, and this recording has only 0.3. So it was ', none = 'This recording is silent or too quiet to measure. So it was not made louder or quieter.';
      for (const [name, level, seconds, expected, note] of [
        ['beep', 0.5, 0.3, -6, few + 'not made louder or quieter.'], ['loud-beep', 0.98, 0.3, -1.5, few + 'only turned down by 1.3 dB, to keep its peaks below -1.5 dB.'], ['hush', 0.0003, 2, -70.5, none],
      ]) {
        const files = once(name + '.wav', () => [...source(`aevalsrc=${level}*sin(2*PI*440*t):s=44100:d=${seconds}`), '-c:a', 'pcm_s24le']);
        const result = await run(open, 'normalize-audio', { files, level: -16 });
        near(peak(result.read().path), expected, 0.3, name);
        assert.equal(result.note, note, name);
      }
    },
  },
  {
    tool: 'normalize-audio', name: 'a louder target does not give a quieter result', timeout,
    async run({ open }) {
      // Where the noise between the strokes gets loud enough to be counted, more gain makes the whole quieter.
      const files = once('drums.wav', () => [...source('anoisesrc=d=20:c=white:r=48000:a=0.3:seed=3'), '-af', "volume='if(lt(mod(t,1),0.05),1,0.05)':eval=frame"]), reached = [];
      for (const level of [-17, -14, -8, -5]) reached.push(Number((await run(open, 'normalize-audio', { files, level })).stats['Integrated loudness (LUFS)']));
      // The engine rounds loudness and peaks to 0.1.
      reached.forEach((value, i) => assert.ok(!i || value >= reached[i - 1] - 0.15, reached.join()));
    },
  },
  {
    tool: 'audio-fade', name: 'a note names the fades that were shortened, and only those', timeout,
    async run({ open }) {
      const files = once('one-second.wav', () => source('sine=440:d=1:r=44100'));
      for (const [from, to, note] of [
        [0, 3, 'The recording is shorter than the fade-out, so that was shortened to 1 s.'], [3, 0, 'The recording is shorter than the fade-in, so that was shortened to 1 s.'],
        [2, 0.2, 'The recording is shorter than both fades together, so they were shortened to 0.91 s and 0.09 s.'], [0, 1, undefined],
      ]) assert.equal((await run(open, 'audio-fade', { files, from, to })).note, note);
    },
  },
  {
    tool: 'subtitle-burner', name: 'a word that is wider than the picture is broken into lines, also in a styled file and with letters of the engine', timeout,
    async run({ open }) {
      const address = 'https://example.org/' + 'abcdefghij'.repeat(12), accents = 'e\u0301'.repeat(120);
      const styled = (words, style = '') => `[Script Info]\nScriptType: v4.00+\nPlayResX: 640\nPlayResY: 360\n${style}\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, Bold, ScaleX, ScaleY, Outline, Alignment, MarginL, MarginR, MarginV\nStyle: Default,Arial,24,&H00FFFFFF,0,100,100,1,2,10,10,10\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:03.00,Default,,0,0,0,,${words}\n`;
      const box = async (subs) => {
        const { path: made } = (await run(open, 'subtitle-burner', { files: file('black.mp4'), subs, format: 'MP4' })).read();
        const gray = toolCommand('ffmpeg', ['-v', 'error', '-ss', '1', '-i', made, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
        let [left, right, top, bottom] = [640, 0, 360, 0];
        for (let y = 0; y < 360; y++) for (let x = 0; x < 640; x++) if (gray[y * 640 + x] > 90) [left, right, top, bottom] = [Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y)];
        return { left, right, tall: bottom - top };
      };
      for (const [name, contents, from, rows] of [
        ['address.srt', `1\n00:00:00,000 --> 00:00:03,000\n${address}\n`, 5, 60], ['accents.srt', `1\n00:00:00,000 --> 00:00:03,000\n${accents}\n`, 5, 30],
        ['address.ass', styled(`{\\fad(100,0)}See {\\b1}${address}`), 5, 60], ['place.ass', styled(`{\\an7\\pos(40,60)}${address}`), 38, 60],
        // The browser draws this one, because of the note.
        ['place-drawn.ass', styled(`{\\an7\\pos(40,60)}${address}\u266a`), 38, 60],
      ]) {
        const { left, right, tall } = await box(text(name, contents));
        assert.ok(left >= from && right <= 634 && right > 560 && tall >= rows, `${name}: from ${left} to ${right}, ${tall} high`);
      }
      // A file can ask for lines that are never broken.
      assert.ok((await box(text('one-line.ass', styled(address, 'WrapStyle: 2\n')))).tall < 30);
    },
  },
  {
    tool: 'audio-trimmer', name: 'chapters are called left out only when some lie in the chosen part', timeout,
    async run({ open }) {
      const list = text('late-chapters.txt', ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=1000\nEND=2600\ntitle=One\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=2600\nEND=4000\ntitle=Two\n');
      const files = once('late-chapters.mka', () => ['-i', file('stereo.wav'), '-i', list, '-map_chapters', '1', '-c:a', 'flac']);
      for (const format of ['M4A', 'WAV']) assert.equal((await run(open, 'audio-trimmer', { files, duration: 0.9, format })).note, undefined, format);
      assert.match((await run(open, 'audio-trimmer', { files, duration: 2, format: 'WAV' })).note, /^Left out, because WAV cannot hold them: the chapters\./);
      const kept = await run(open, 'audio-trimmer', { files, duration: 2, format: 'M4A' });
      assert.match(kept.note, /a chapter "Start" was added/);
      assert.equal(JSON.parse(toolCommand('ffprobe', ['-v', 'error', '-show_chapters', '-of', 'json', kept.read().path])).chapters.length, 2);
    },
  },
  {
    tool: 'video-suite', name: 'an export begins with the picture that the preview shows, also right before the next one', timeout,
    async run({ open }) {
      // Every picture holds its number as eight fields, black for 0 and white for 1.
      const counted = (name, args) => once(name, () => [...source('nullsrc=s=256x64:r=30:d=4'), '-vf', "geq=lum='16+219*mod(floor(N/pow(2,floor(X/32))),2)':cb=128:cr=128", ...args]);
      const numbers = (from) => {
        const raw = toolCommand('ffmpeg', ['-v', 'error', '-i', from, '-vf', 'format=gray,crop=256:1:0:32', '-f', 'rawvideo', '-pix_fmt', 'gray', '-fps_mode', 'passthrough', '-']);
        return Array.from({ length: raw.length / 256 }, (_, i) => Array.from({ length: 8 }, (_, bit) => (raw[i * 256 + bit * 32 + 16] > 128 ? 2 ** bit : 0)).reduce((sum, value) => sum + value));
      };
      for (const files of [counted('counted.mp4', [...h264, '-g', '30']), counted('counted.webm', ['-c:v', 'libvpx', '-b:v', '1M'])]) {
        const { page, openTool } = await open();
        await openTool('video-suite');
        const studio = page.locator('#tool-widget'), set = (name, value) => studio.locator(name).evaluate((field, at) => { field.value = at; field.dispatchEvent(new Event('input', { bubbles: true })); field.dispatchEvent(new Event('change', { bubbles: true })); }, String(value));
        await studio.locator('[data-add-clips]').setInputFiles(files);
        await page.waitForFunction(() => /Timeline: 1/.test(document.querySelector('[data-timeline-info]').textContent));
        // In WebM the pictures 41 and 100 begin at 1.367 and 3.333.
        for (const [at, first] of [[3.333, files.endsWith('mp4') ? 99 : 100], [1.366, 40], [2.433, files.endsWith('mp4') ? 72 : 73], [1.034, 31], [2, 60]]) {
          await set('[data-trim-end]', 4); await set('[data-trim-start]', at); await set('[data-trim-end]', at + 0.4);
          await studio.locator('[data-export-status]').evaluate((status) => { status.textContent = ''; });
          await studio.locator('[data-export2]').evaluate((button) => button.click());
          await page.waitForFunction(() => /^Exported|failed/.test(document.querySelector('[data-export-status]').textContent), null, { timeout: 240000 });
          const bytes = await studio.locator('[data-export-link] a').evaluate(async (link) => Array.from(new Uint8Array(await (await fetch(link.href)).arrayBuffer())));
          assert.deepEqual(numbers(read({ name: 'studio.mp4', bytes: Buffer.from(bytes) }).path), Array.from({ length: 12 }, (_, i) => first + i), `${files} from ${at}`);
        }
      }
    },
  },
  {
    tool: 'video-converter', name: 'a note says when a file breaks off before the length that it states', timeout,
    async run({ open }) {
      const cut = (name, args) => { const whole = readFileSync(once(name, args)), at = path('cut-' + name); if (!made.has(at)) { writeFileSync(at, whole.subarray(0, Math.round(whole.length * 0.45))); made.set(at, at); } return at; };
      const film = ['-i', file('long.mp4'), '-t', '6', '-vf', 'scale=320:180', ...h264], says = /^This file breaks off early: it states a length of 6(?:\.\d+)? s, but its picture and sound end after [1-4](?:\.\d+)? s\. The rest is missing\.$/;
      const broken = cut('part.mkv', () => [...film, '-c:a', 'aac']);
      for (const [id, values] of [['video-converter', { files: broken }], ['video-trim', { files: broken, format: 'MKV' }], ['video-converter', { files: cut('part.avi', () => [...film, '-c:a', 'libmp3lame']) }], ['video-converter', { files: cut('part.mp4', () => [...film, '-c:a', 'aac', '-movflags', '+faststart']) }], ['video-inspector', { files: broken }]]) {
        const { note, error } = await run(open, id, values);
        assert.equal(error, undefined);
        assert.match(note, says, `${id} ${values.files}`);
      }
      assert.equal((await run(open, 'video-trim', { files: broken, start: 0, duration: 1 })).note, undefined);
      await failsWith(open, 'video-trim', { files: broken, start: 5 }, /^The result is empty.* This file breaks off early/);
      // Broken off right behind the header, so nothing can be played.
      const whole = readFileSync(once('part.mp4', () => [...film, '-c:a', 'aac', '-movflags', '+faststart']));
      for (const [rest, name] of [[0, 'head.mp4'], [100, 'head-100.mp4']]) {
        writeFileSync(path(name), whole.subarray(0, whole.indexOf('mdat') + rest));
        assert.match((await run(open, 'video-inspector', { files: path(name) })).note || 'no note', /^This file breaks off early: it states a length of 6(?:\.\d+)? s, but holds no picture or sound that can be played\.$/, name);
      }
      // Sound, also of files that name no wrong length to the engine.
      for (const name of ['stereo.flac', 'stereo.wav', 'stereo.mp3']) assert.match((await run(open, 'audio-converter', { files: cut(name, () => recipes[name]) })).note, /breaks off early: .* but its sound ends after/, name);
      // Complete files: pictures that stand for five seconds, subtitles that last longer than the film, a film that begins at 10 s, and
      // an MP3 file without a stated length.
      const slides = once('slides.mp4', () => [...moving('320x180', 30, 0.2), ...h264]), late = once('starts-later.mkv', () => ['-i', file('clip.mp4'), '-c', 'copy', '-output_ts_offset', '10']);
      for (const from of [slides, withTrack('late', 'mkv', 'srt'), late, once('guessed.mp3', () => ['-i', file('stereo.wav'), '-q:a', '6', '-write_xing', '0'])]) assert.equal((await run(open, 'video-inspector', { files: from })).note, undefined, from);
    },
  },
  {
    tool: 'hls-ladder', name: 'no version is larger than the video, and the playlist names the codecs', timeout,
    async run({ open }) {
      const small = once('small.mp4', () => [...moving('320x180', 2), ...tone(440, 2), ...h264, '-c:a', 'aac']);
      const versions = ({ text: playlist }) => [...playlist.matchAll(/RESOLUTION=(\w+),CODECS="([^"]*)"/g)].map(([, size, codecs]) => [size, codecs]);
      const one = await run(open, 'hls-ladder', { files: small });
      assert.deepEqual(versions(one), [['320x180', 'avc1.64000d,mp4a.40.2']]);
      assert.match(one.note, /^This video is 320 × 180, so 720p, 480p and 360p were left out/);
      // ffprobe reads the profile and the level of the same picture: High and 1.3.
      const saved = path('small.zip'), segment = path('segment.ts');
      writeFileSync(saved, one.files[0].bytes);
      writeFileSync(segment, toolCommand('bsdtar', ['-xOf', saved, '180/index0.ts']));
      assert.match(toolCommand('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=profile,level', '-of', 'csv=p=0', segment]).toString(), /^High,13\b/);
      const two = await run(open, 'hls-ladder', { files: file('silent.mp4'), ladder: '480p + 360p' });
      assert.deepEqual(versions(two).map(([size, codecs]) => [size, codecs.includes('mp4a')]), [['320x240', false]]);
      // The size of the video takes the place of a larger version, unless the next one comes close.
      const three = await run(open, 'hls-ladder', { files: once('between.mp4', () => [...moving('1066x600', 1), ...h264]) });
      assert.deepEqual(versions(three).map(([size]) => size.split('x')[1]), ['600', '480', '360']);
    },
  },
  {
    tool: 'audio-spectrogram', name: 'a long recording does not wait for timers, which a background tab delays to one a second', timeout,
    async run({ open }) {
      const long = once('ten-minutes.flac', () => source('aevalsrc=0.4*sin(2*PI*1500*t)|0.3*sin(2*PI*1200*t):s=48000:d=600'));
      // As in a background tab, and with a note of every timer without a time that is set while the frequencies are measured.
      const delayed = () => {
        const set = globalThis.setTimeout;
        globalThis.timers = 0;
        globalThis.setTimeout = (work, wait = 0, ...rest) => { if (wait < 50 && document.body?.innerText.includes('Measuring frequencies')) globalThis.timers++; return set(work, Math.max(1000, wait), ...rest); };
      };
      const session = await open({ init: delayed });
      const { stats, error } = await session.runTool('audio-spectrogram', { files: long }, { timeout: 240000 });
      assert.equal(error, undefined);
      near(Number(stats['Strongest frequency (Hz)']), 1500, 60, 'frequency');
      const timers = await session.page.evaluate(() => globalThis.timers);
      assert.ok(timers <= 3, `${timers} timers`);
    },
  },
  {
    tool: 'vocal-remover', name: 'LK-915 a mono recording is refused', timeout,
    async run({ open }) {
      await failsWith(open, 'vocal-remover', { files: file('mono.wav'), format: 'WAV' }, /stereo mix is needed/);
    },
  },
];
// The engines of several checks can keep the computer so busy that a page takes long to answer.
export const checks = list.map((check) => ({
  ...check,
  run: ({ open, ...rest }) => check.run({
    ...rest,
    open: async (options) => {
      const session = await open(options);
      session.page.setDefaultTimeout(60000);
      return session;
    },
  }),
}));
