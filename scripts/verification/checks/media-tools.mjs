// Frames, waveforms, silence, subtitles, chapters, loudness, stickers, HLS and timelapse. Compared with ffmpeg and ffprobe.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolCommand } from '../fixtures.mjs';
import { onMac } from '../other-browsers.mjs';

let folder, count = 0;
const path = (name) => {
  if (!folder) {
    folder = mkdtempSync(join(tmpdir(), 'localkit-media-tools-'));
    process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  }
  return join(folder, name);
};
const source = (filter) => ['-f', 'lavfi', '-i', filter];
const h264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'];
const recipes = {
  'right.wav': source("aevalsrc='0|if(between(t,1,2),0,0.5*sin(2*PI*1000*t))':s=8000:d=3"),
  'pauses.wav': source("aevalsrc='if(between(t,1,1.6),0,0.5*sin(2*PI*440*t))|if(between(t,1.4,2),0,0.3*sin(2*PI*880*t))':s=44100:d=3"),
  'voice.m4a': source('aevalsrc=0.2*sin(2*PI*440*t):s=22050:d=2'),
  'quiet.wav': [...source('sine=f=1000:r=48000:d=2'), '-af', 'volume=-14dB', '-ac', '2'],
  'silent.wav': source('anullsrc=r=48000:cl=stereo:d=1'),
  'five.wav': source('aevalsrc=0.2*sin(2764*t)|0.2*sin(3456*t)|0.1*sin(4147*t)|0.4*sin(377*t)|0.2*sin(6283*t)|0.2*sin(7540*t):c=5.1:s=48000:d=2'),
  // The brightness tells the time: 3.5 steps for each tenth of a second.
  'clock.mp4': [...source("color=black:s=32x32:r=10:d=6,format=gray,geq=lum='20+N*3.5',format=yuv420p"), '-c:v', 'libx264', '-qp', '0'],
  'cover.jpg': [...source('color=red:s=64x64'), '-frames:v', '1'],
  'portrait.mp4': [...source('testsrc2=s=180x320:r=10:d=8'), ...source('sine=f=440:d=8'), ...h264, '-c:a', 'aac'],
  'tall.mp4': [...source('testsrc2=s=360x640:r=10:d=8'), ...source('sine=f=440:d=8'), ...h264, '-c:a', 'aac'],
  'moving.gif': source('testsrc2=s=64x64:r=10:d=1'),
  'img1.png': [...source('color=0x00ff00:s=64x64'), '-frames:v', '1'],
  'img2.png': [...source('color=red:s=64x64'), '-frames:v', '1'],
  'img10.png': [...source('color=blue:s=64x64'), '-frames:v', '1'],
};
const made = new Map();
// Checks run side by side, and a page cannot read a chosen file any more once it is written again.
const file = (name, args = recipes[name]) => {
  if (!made.has(name)) {
    if (Array.isArray(args)) toolCommand('ffmpeg', ['-v', 'error', '-y', ...args, path(name)]);
    else writeFileSync(path(name), args);
    made.set(name, path(name));
  }
  return made.get(name);
};
const saved = ({ name, bytes }) => {
  const to = path(`${++count}-${name}`);
  writeFileSync(to, bytes);
  return to;
};
const probe = (from, ...options) => JSON.parse(toolCommand('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-show_chapters', ...options, '-of', 'json', from]));
// A Photoshop file without layers, 48 × 32 pixels, uncompressed. `planes` holds one value from 0 to 255 per channel:
// for each pixel, or as a function of the pixel's column.
const photoshop = (planes, mode = 3) => {
  const head = Buffer.alloc(40);
  head.write('8BPS');
  for (const [at, value] of [[4, 1], [12, planes.length], [16, 32], [20, 48], [22, 8], [24, mode]]) head.writeUInt16BE(value, at);
  return Buffer.concat([head, ...planes.map((value) => Buffer.from(Array.from({ length: 48 * 32 }, (_, i) => (typeof value === 'function' ? value(i % 48) : value))))]);
};
// Files of a ZIP archive as { name, bytes }.
const unzip = (archive) => {
  const from = saved(archive);
  const names = toolCommand('bsdtar', ['-tf', from]).toString().trim().split('\n').sort();
  return names.map((name) => ({ name, bytes: toolCommand('bsdtar', ['-xOf', from, name]) }));
};
const peaks = (from, channels) => {
  const raw = toolCommand('ffmpeg', ['-v', 'error', '-i', from, '-f', 's16le', '-']);
  const found = Array(channels).fill(0);
  for (let i = 0; i < raw.length / 2; i++) found[i % channels] = Math.max(found[i % channels], Math.abs(raw.readInt16LE(i * 2)) / 32768);
  return found;
};
const pixels = (from, format, ...options) => toolCommand('ffmpeg', ['-v', 'error', '-i', from, ...options, '-f', 'rawvideo', '-pix_fmt', format, '-']);
// Makes stickers from pictures with these shades and compares every pixel of the first frame.
const shades = ['-f', 'lavfi', '-i', "color=black:s=512x512,format=gray,geq=lum='(X+Y)/4'", '-frames:v', '1'];
const shadesKept = async (open, samples) => {
  for (const sample of samples) {
    const { files } = await run(open, 'sticker-maker', { files: sample, format: 'GIF', seconds: 0.5 });
    const raw = pixels(saved(files[0]), 'rgb24', '-frames:v', '1'), found = new Set();
    let coloured = 0, furthest = 0;
    for (let i = 0; i < 512 * 512; i++) {
      const [red, green, blue] = raw.subarray(i * 3, i * 3 + 3);
      if (red !== green || green !== blue) coloured++;
      furthest = Math.max(furthest, Math.abs(red - ((i % 512) + Math.floor(i / 512)) / 4));
      found.add(red);
    }
    assert.equal(coloured, 0, 'colored dots in the sticker from ' + sample);
    assert.ok(found.size > 240, `${found.size} shades from ${sample}`);
    assert.ok(furthest < 6, `a shade is off by ${furthest} in the sticker from ${sample}`);
  }
};
// Reads from the bytes of an MP4 which tracks are switched on: 'vide+' is, 'soun-' is not.
const switches = ({ bytes }) => {
  const data = Buffer.from(bytes), found = [];
  for (let at = data.indexOf('tkhd'); at > 0; at = data.indexOf('tkhd', at + 4)) {
    const kind = data.indexOf('hdlr', at) + 12;
    found.push(data.toString('latin1', kind, kind + 4) + (data[at + 7] & 1 ? '+' : '-'));
  }
  return found.filter((track) => !track.startsWith('text'));
};
// Apple's players show the middle tones of a film lighter than those of a picture with the same numbers. So a picture made from a
// film has other numbers there, see pictureColors() in src/shared/film-colors.js.
const asPicture = (value) => {
  const light = (value / 255) ** 1.961;
  return onMac ? 255 * (light <= 0.0031308 ? 12.92 * light : 1.055 * light ** (1 / 2.4) - 0.055) : value;
};
const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected} ± ${tolerance}, got ${actual}`);
const timeout = 480000;
const run = async (open, id, values, options) => {
  const result = await (await open(options)).runTool(id, values, { timeout: 240000 });
  assert.equal(result.error, undefined);
  return result;
};
const subtitles = async (session, name, contents, target, shift = 0) => session.runTool('subtitle-studio', { files: file(name, contents), target, shift });
const srt = '1\n00:00:01,000 --> 00:00:03,000\n<i>Hi</i> & x<5 while y>3\n\n2\n00:00:05,000 --> 00:00:06,500\nBye\n';

export const checks = [
  {
    tool: 'silence-splitter', name: 'LK-121 segments keep all channels and the sample rate', timeout,
    async run({ open }) {
      const segments = unzip((await run(open, 'silence-splitter', { files: file('right.wav') }, { plainHttp: true })).files[0]);
      assert.equal(segments.length, 2);
      for (const segment of segments) {
        const from = saved(segment), [left, right] = peaks(from, 2), [stream] = probe(from).streams;
        assert.deepEqual([stream.channels, stream.sample_rate], [2, '8000']);
        near(Number(stream.duration), 1.5, 0.01, 'length');
        near(right, 0.5, 0.01, 'right channel');
        assert.ok(left < 0.01);
      }
      // Silent for 0.6 s on each side, but only for 0.2 s on both.
      assert.equal((await run(open, 'silence-splitter', { files: file('pauses.wav'), minSilence: 0.4 })).stats.Segments, '1');
      assert.equal((await run(open, 'silence-splitter', { files: file('pauses.wav'), minSilence: 0.1 })).stats.Segments, '2');
    },
  },
  {
    tool: 'audio-waveform', name: 'LK-121 LK-469 waveform and spectrogram show all channels at the rate of the file', timeout,
    async run({ open }) {
      const wave = await run(open, 'audio-waveform', { files: file('right.wav') });
      assert.deepEqual([wave.stats['Sample rate'], wave.stats['Duration (s)']], ['8000', '3']);
      const picture = pixels(saved(wave.files[0]), 'gray');
      const bright = (y) => picture.subarray(y * 1100, y * 1100 + 1100).filter((value) => value > 150).length;
      near(bright(100), 733, 12, 'columns with sound');
      const spectrum = await run(open, 'audio-spectrogram', { files: file('right.wav') });
      assert.equal(spectrum.stats['Maximum frequency (Hz)'], '4000');
      near(Number(spectrum.stats['Strongest frequency (Hz)']), 1000, 16, 'strongest frequency');
      assert.equal((await run(open, 'audio-waveform', { files: file('voice.m4a') })).stats['Sample rate'], '22050');
    },
  },
  {
    tool: 'audio-trim-widget', name: 'LK-121 the preview shows sound that is only on the right channel',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('audio-trim-widget');
      const widget = page.locator('#tool-widget');
      await widget.locator('input[type="file"]').first().setInputFiles(file('right.wav'));
      await page.waitForFunction(() => /Loaded right\.wav/.test(document.querySelector('#tool-widget').textContent));
      const tall = await widget.locator('canvas').first().evaluate((canvas) => {
        const { data } = canvas.getContext('2d').getImageData(0, Math.round(canvas.height * 0.35), canvas.width, 1);
        return Array.from({ length: canvas.width }, (_, x) => data[x * 4]).filter((red) => red > 150).length / canvas.width;
      });
      near(tall, 0.6, 0.15, 'share of the preview with sound');
    },
  },
  {
    tool: 'subtitle-studio', name: 'LK-204 LK-608 LK-609 VTT and ASS files are read, tags and text stay',
    async run({ open }) {
      const session = await open();
      const vtt = await subtitles(session, 'a.srt', srt, 'VTT'), ass = await subtitles(session, 'a.srt', srt, 'ASS');
      for (const [name, from] of [['own.vtt', vtt], ['own.ass', ass]]) {
        const back = await subtitles(session, name, from.files[0].bytes, 'SRT');
        assert.equal(back.files[0].bytes.toString(), srt, name);
      }
      assert.equal((await subtitles(session, 'a.srt', srt, 'SRT', 1.5)).text, srt.replace('01,000 -->', '02,500 -->').replace('03,000\n', '04,500\n').replace('05,000 -->', '06,500 -->').replace('06,500\nBye', '08,000\nBye'));
      // ffmpeg reads the same cues from all three.
      const read = (from) => toolCommand('ffmpeg', ['-v', 'error', '-i', from, '-f', 'srt', '-']).toString().replace(/<\/?font[^>]*>/g, '').trim();
      for (const result of [vtt, ass]) assert.equal(read(saved(result.files[0])), srt.trim());
      const foreign = path('ffmpeg.ass');
      const plain = srt.replace('x<5 while y>3', 'x');
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-i', file('plain.srt', plain), foreign]);
      assert.equal((await session.runTool('subtitle-studio', { files: foreign, target: 'SRT', shift: 0 })).text, plain);
    },
  },
  {
    tool: 'subtitle-studio', name: 'LK-610 LK-911 LK-912 LK-913 accents, odd files and cues before zero',
    async run({ open }) {
      const session = await open();
      const french = '1\n00:00:01,000 --> 00:00:02,000\nCafé déjà\n';
      const old = await subtitles(session, 'old.srt', Buffer.from(french, 'latin1'), 'SRT');
      assert.equal(old.text, french);
      assert.match(old.content, /read as Windows-1252/);
      assert.equal((await subtitles(session, 'wide.srt', Buffer.from('\ufeff' + french, 'utf16le'), 'SRT')).text, french);
      const odd = '1\n00:00:01,000 --> 00:00:03,000\nDialogue: is key\n \n2\n00:00:05,000 --> 00:00:08,000\nB\n';
      const kept = await subtitles(session, 'odd.srt', odd, 'SRT');
      assert.deepEqual([kept.stats.Cues, kept.text], ['2', odd.replace('\n \n', '\n\n')]);
      const shifted = await subtitles(session, 'odd.srt', odd, 'SRT', -4);
      assert.deepEqual([shifted.stats.Cues, shifted.text], ['1', '1\n00:00:01,000 --> 00:00:04,000\nB\n']);
      assert.match(shifted.content, /Left out 1 cue /);
      assert.match((await subtitles(session, 'odd.srt', odd, 'SRT', -20)).error, /every cue would end before/);
    },
  },
  {
    tool: 'chapter-editor', name: 'LK-205 LK-914 new chapters replace the old ones, tags and tracks stay', timeout,
    async run({ open }) {
      const old = file('old.txt', ';FFMETADATA1\ntitle=Clip\nartist=Band\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=4000\ntitle=OLD ONE\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=4000\nEND=8000\ntitle=OLD TWO\n');
      const mp4 = file('old.mp4', ['-i', file('portrait.mp4'), '-i', old, '-map', '0', '-map_metadata', '1', '-map_chapters', '1', '-c', 'copy']);
      const mkv = file('two.mkv', ['-i', mp4, '-map', '0:v', '-map', '0:a', '-map', '0:a', '-map_chapters', '-1', '-c', 'copy', '-attach', file('cover.jpg'), '-metadata:s:t', 'mimetype=image/jpeg']);
      const mp3 = file('song.mp3', ['-i', file('portrait.mp4'), '-i', file('cover.jpg'), '-map', '0:a', '-map', '1', '-c:v', 'copy', '-disposition:v', 'attached_pic', '-metadata', 'title=Clip', '-metadata', 'artist=Band']);
      const titles = ['C:\\temp\\new', 'a=b;c#d', 'ends\\'];
      const chapters = titles.map((title, i) => `00:0${i * 2} ${title}`).join('\n');
      for (const [from, kinds] of [[mp4, ['audio', 'video']], [mkv, ['audio', 'audio', 'video', 'video']], [mp3, ['audio', 'video']]]) {
        const { files, stats } = await run(open, 'chapter-editor', { files: from, chapters });
        const info = probe(saved(files[0]));
        assert.equal(stats.Chapters, '3');
        assert.deepEqual(info.chapters.map((chapter) => [Number(chapter.start_time), chapter.tags.title]), titles.map((title, i) => [i * 2, title]), files[0].name);
        assert.deepEqual([info.format.tags.title ?? info.format.tags.TITLE, info.format.tags.artist ?? info.format.tags.ARTIST], ['Clip', 'Band'], files[0].name);
        assert.deepEqual(info.streams.map((stream) => stream.codec_type).filter((type) => type !== 'data').sort(), kinds, files[0].name);
        assert.equal(info.streams.filter((stream) => stream.disposition.attached_pic).length, from === mp4 ? 0 : 1, files[0].name);
      }
    },
  },
  {
    tool: 'chapter-editor', name: 'LK-205 subtitles that are off stay off, and all other flags stay', timeout,
    async run({ open }) {
      const chapters = '00:00 A\n00:03 B';
      const kinds = /audio|video|subtitle/;
      const flags = (from) => probe(from).streams.filter((stream) => kinds.test(stream.codec_type)).map(({ codec_type: type, disposition }) => [type, ...Object.keys(disposition).filter((key) => disposition[key])].join(' ')).sort();
      const chaptered = async (from, expected = flags(from)) => {
        const to = saved((await run(open, 'chapter-editor', { files: from, chapters })).files[0]);
        assert.equal(probe(to).chapters.length, 2);
        assert.deepEqual(flags(to), expected, from);
      };
      const inputs = [...source('testsrc2=s=64x64:r=10:d=5'), ...source('sine=f=440:d=5'), '-i', file('flag-cues.srt', srt)];
      const maps = ['-map', '0', '-map', '1', '-map', '1', '-map', '2', '-map', '2', ...h264, '-c:a', 'aac'];
      const off = file('off.mkv', [...inputs, ...maps, '-disposition:v', 'default', '-disposition:a', '0', '-disposition:s', '0']);
      const allOff = ['audio', 'audio', 'subtitle', 'subtitle', 'video default'];
      assert.deepEqual(flags(off), allOff);
      await chaptered(off);
      await chaptered(file('some.mkv', ['-i', off, '-map', '0', '-c', 'copy', '-disposition:a:1', 'default+comment', '-disposition:s:0', 'forced', '-disposition:s:1', 'default+hearing_impaired']));
      // In an MP4 ffmpeg always turns on the first track of each kind. The mark is removed here to get such a file.
      const on = file('on.mp4', ['-i', file('cover.jpg'), '-i', off, '-map', '0', '-map', '1', '-c', 'copy', '-c:s', 'mov_text', '-disposition:v:0', 'attached_pic']);
      const bytes = readFileSync(on);
      for (let at = bytes.indexOf('tkhd'), track = 0; at > 0; at = bytes.indexOf('tkhd', at + 4), track++) if (track) bytes[at + 7] &= ~1;
      const mp4 = file('off.mp4', bytes);
      assert.deepEqual(flags(mp4), [...allOff.slice(0, 4), 'video attached_pic', 'video default']);
      // Without any sound that is on, the first one is turned on.
      await chaptered(mp4, ['audio', 'audio default', ...allOff.slice(2, 4), 'video attached_pic', 'video default']);
      await chaptered(on);
    },
  },
  {
    tool: 'subtitle-muxer', name: 'LK-205 picture and sound of an MKV without default marks are switched on in MP4', timeout,
    async run({ open }) {
      const inputs = [...source('testsrc2=s=64x64:r=10:d=5'), ...source('sine=f=440:d=5'), ...source('sine=f=880:d=5'), '-i', file('flag-cues.srt', srt)];
      const mkv = file('plain.mkv', [...inputs, '-map', '0', '-map', '1', '-map', '3', ...h264, '-c:a', 'aac', '-disposition', '0']);
      const two = file('plain-two.mkv', [...inputs, '-map', '0', '-map', '1', '-map', '2', ...h264, '-c:a', 'aac', '-disposition', '0']);
      const webm = file('plain.webm', [...inputs, '-map', '0', '-map', '1', '-c:v', 'libvpx', '-c:a', 'libopus', '-disposition', '0']);
      const second = file('second.mp4', ['-i', two, '-map', '0', '-c', 'copy', '-disposition:a:1', 'default']);
      for (const from of [mkv, two, webm]) assert.ok(probe(from).streams.every((stream) => !stream.disposition.default), from);
      const subs = file('flag-cues.srt'), on = ['vide+', 'soun+'], format = 'MP4';
      for (const [id, values, expected] of [
        ['subtitle-muxer', { files: mkv, subs, format }, [...on, 'sbtl-', 'sbtl-']],
        ['subtitle-muxer', { files: two, subs, format }, [...on, 'soun-', 'sbtl+']],
        ['subtitle-muxer', { files: webm, subs, format }, [...on, 'sbtl+']],
        ['subtitle-muxer', { files: second, subs, format }, ['vide+', 'soun-', 'soun+', 'sbtl+']],
        ['video-joiner', { files: [mkv, mkv], format }, [...on, 'sbtl-']],
        ['video-joiner', { files: [webm, webm], format }, on],
        ['chapter-editor', { files: second, chapters: '00:00 A\n00:03 B' }, ['vide+', 'soun-', 'soun+']],
      ]) assert.deepEqual(switches((await run(open, id, values)).files[0]), expected, `${id} ${JSON.stringify(values.files)}`);
    },
  },
  {
    tool: 'subtitle-muxer', name: 'LK-205 subtitles that are off stay off when another one is added or clips are joined', timeout,
    async run({ open }) {
      const args = [...source('testsrc2=s=64x64:r=10:d=7'), '-i', file('flag-cues.srt', srt), '-map', '0', '-map', '1', '-map', '1', ...h264];
      const off = file('subs-off.mkv', [...args, '-disposition:s', '0']), some = file('subs-some.mkv', [...args, '-disposition:s:0', 'forced', '-disposition:s:1', 'default']);
      const flags = async (id, values) => probe(saved((await run(open, id, values)).files[0])).streams.filter((stream) => stream.codec_type === 'subtitle').map(({ disposition }) => ['default', 'forced'].filter((key) => disposition[key]).join(' '));
      for (const format of ['MKV', 'MP4']) {
        assert.deepEqual(await flags('subtitle-muxer', { files: off, subs: file('flag-cues.srt'), format }), ['', '', ''], format);
        assert.deepEqual(await flags('subtitle-muxer', { files: some, subs: file('flag-cues.srt'), format }), ['forced', 'default', ''], format);
        assert.deepEqual(await flags('video-joiner', { files: [off, off], format }), ['', ''], format);
        assert.deepEqual(await flags('video-joiner', { files: [some, some], format }), ['forced', 'default'], format);
      }
    },
  },
  {
    tool: 'loudness-analyzer', name: 'LK-207 the gain brings a file to the target', timeout,
    async run({ open }) {
      const lufs = (...filters) => Number(toolCommand('ffmpeg', ['-nostats', '-v', 'info', '-i', file('quiet.wav'), '-af', [...filters, 'ebur128=metadata=1', 'ametadata=print:key=lavfi.r128.I:file=-'].join(','), '-f', 'null', '-']).toString().trim().split('=').at(-1));
      const { stats } = await run(open, 'loudness-analyzer', { files: file('quiet.wav') });
      near(Number(stats['Integrated loudness (LUFS)']), lufs(), 0.1, 'loudness');
      near(lufs(`volume=${stats['Gain to apply (dB)']}dB`), -16, 0.1, 'loudness after the gain');
      near(Number(stats['Gating threshold (LUFS)']), Number(stats['Integrated loudness (LUFS)']) - 10, 0.1, 'threshold');
      const silent = await run(open, 'loudness-analyzer', { files: file('silent.wav') });
      assert.equal(silent.stats['Gain to apply (dB)'], '—');
      assert.match(silent.content, /silent or too quiet/);
    },
  },
  {
    tool: 'loudness-meter', name: 'LK-916 5.1 files read as ffmpeg measures them', timeout,
    async run({ open }) {
      const shown = toolCommand('ffmpeg', ['-nostats', '-i', file('five.wav'), '-af', 'ebur128=metadata=1,ametadata=print:key=lavfi.r128.I:file=-', '-f', 'null', '-']).toString();
      const { stats } = await run(open, 'loudness-meter', { files: file('five.wav') });
      near(Number(stats['Integrated LUFS']), Number(shown.trim().split('=').at(-1)), 0.1, 'loudness');
      // Peaks of a square wave rise when it is converted to another sample rate.
      const square = await run(open, 'loudness-meter', { files: file('square.wav', source("aevalsrc='0.9*sgn(sin(2*PI*997*t))':s=44100:d=1")) });
      assert.deepEqual([square.stats['Peak dBFS'], square.stats['RMS dBFS']], ['-0.9', '-0.9']);
    },
  },
  {
    tool: 'loudness-analyzer', name: 'LK-207 values and text state the same loudness for 2.1 sound', timeout,
    async run({ open }) {
      const three = file('three.wav', source('aevalsrc=0.1*sin(2764*t)|0.1*sin(3456*t)|0.5*sin(377*t):c=2.1:s=48000:d=3'));
      const { stats, text } = await run(open, 'loudness-analyzer', { files: three });
      const shown = JSON.parse(text);
      assert.deepEqual([shown.input_i, shown.input_thresh, shown.input_lra], [stats['Integrated loudness (LUFS)'], stats['Gating threshold (LUFS)'], stats['Loudness range (LU)']]);
      const lufs = toolCommand('ffmpeg', ['-nostats', '-i', three, '-af', 'ebur128=metadata=1,ametadata=print:key=lavfi.r128.I:file=-', '-f', 'null', '-']).toString().trim().split('=').at(-1);
      near(Number(shown.input_i), Number(lufs), 0.1, 'loudness');
    },
  },
  {
    tool: 'video-frames', name: 'LK-468 LK-910 frames come from the requested times, downloads carry the name of the video', timeout,
    async run({ open }) {
      const full = pixels(file('clock.mp4'), 'rgb24');
      const frameAt = (seconds) => asPicture(full[3072 * seconds * 10 + 1500]);
      assert.ok(frameAt(0.1) - frameAt(0) >= 3);
      for (const [start, times] of [[0, [0, 2, 4]], [1.5, [1.5, 3.5, 5.5]]]) {
        const { files } = await run(open, 'video-frames', { files: file('clock.mp4'), start, count: 3, interval: 2 });
        files.forEach((frame, i) => near(pixels(saved(frame), 'rgb24')[1500], frameAt(times[i]), 2.4, `${times[i]} s`));
      }
      // A transport stream with a single full picture gives no place to jump to.
      const stream = await run(open, 'video-frames', { files: file('clock.ts', ['-i', file('clock.mp4'), '-c', 'copy']), start: 2, count: 1 });
      near(pixels(saved(stream.files[0]), 'rgb24')[1500], frameAt(2), 2.4, 'transport stream');
      const sheet = await run(open, 'video-thumbnails', { files: file('clock.mp4'), count: 2, interval: 3, columns: 2 });
      assert.equal(sheet.files[0].name, 'clock-thumbnails.png');
      const gif = await run(open, 'video-to-gif', { files: file('clock.mp4'), duration: 0.5 });
      assert.equal(gif.files[0].name, 'clock.gif');
    },
  },
  {
    tool: 'video-frames', name: 'LK-468 pictures of transport streams come from the requested times, also between two full ones', timeout,
    async run({ open }) {
      const full = pixels(file('clock.mp4'), 'rgb24');
      const frameAt = (seconds) => asPicture(full[3072 * Math.round(seconds * 10) + 1500]);
      // Full pictures at 0, 2.5 and 5 s.
      const stream = file('apart.ts', ['-i', file('clock.mp4'), '-c:v', 'libx264', '-qp', '0', '-g', '25', '-keyint_min', '25', '-sc_threshold', '0']);
      const { files } = await run(open, 'video-frames', { files: stream, start: 3.2, count: 3, interval: 0.5 });
      files.forEach((frame, i) => near(pixels(saved(frame), 'rgb24')[1500], frameAt(3.2 + i / 2), 4, `${3.2 + i / 2} s`));
      const gif = await run(open, 'video-to-gif', { files: stream, start: 3.2, duration: 0.5, fps: 10 });
      near(pixels(saved(gif.files[0]), 'rgb24')[1500], frameAt(3.2), 6, 'GIF');
    },
  },
  {
    tool: 'subtitle-muxer', name: 'LK-609 signs such as < stay when subtitles are embedded, extracted or drawn', timeout,
    async run({ open }) {
      const line = 'x<5 while y>3 ok', cues = file('signs.srt', `1\n00:00:01,200 --> 00:00:02,000\n${line}\n`);
      const read = (from, ...options) => toolCommand('ffmpeg', ['-v', 'error', '-i', from, '-map', '0:s:0', ...options, '-']).toString();
      for (const format of ['MKV', 'MP4', 'WebM']) {
        const { files } = await run(open, 'subtitle-muxer', { files: file('clock.mp4'), subs: cues, format });
        const from = saved(files[0]);
        if (format === 'WebM') assert.match(read(from, '-c', 'copy', '-f', 'webvtt'), /x&lt;5 while y(>|&gt;)3 ok/);
        else assert.equal(read(from, '-f', 'srt').split('\n')[2].trim().replace('\u2060', ''), line, format);
        const back = await run(open, 'subtitle-extractor', { files: from, target: format === 'MKV' ? 'VTT' : 'SRT' });
        assert.match(back.files[0].bytes.toString(), format === 'MKV' ? /\nx&lt;5 while y&gt;3 ok\n/ : /\nx<5 while y>3 ok\n/, format);
      }
      // Signs that are left out make the drawn line shorter.
      const clip = file('black.mp4', [...source('color=black:s=320x180:r=5:d=1'), ...h264]);
      const drawn = async (name, text) => pixels(saved((await run(open, 'subtitle-burner', { files: clip, subs: file(name, text) })).files[0]), 'gray', '-frames:v', '1');
      const vtt = (text) => `WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n${text}\n`;
      const srtText = (text) => `1\n00:00:00,000 --> 00:00:01,000\n${text}\n`;
      const long = (picture) => { let [left, right] = [320, 0]; picture.forEach((value, i) => { if (value > 120) { left = Math.min(left, i % 320); right = Math.max(right, i % 320); } }); return right - left; };
      const whole = long(await drawn('b.srt', srtText('x<5 y>3 {A: hi} C:\\new'))), bare = long(await drawn('c.srt', srtText('x5 y3 A: hi C:new')));
      assert.ok(whole > bare, `text is ${whole} pixels long, without its signs ${bare}`);
      near(long(await drawn('d.vtt', vtt('x&lt;5 y&gt;3 {A: hi} C:\\new'))), whole, 2, 'length of the WebVTT text');
    },
  },
  {
    tool: 'subtitle-extractor', name: 'LK-609 doubled braces, <> and a backslash before a tag stay in embedded subtitles', timeout,
    async run({ open }) {
      // Cue 1 holds a brace without partner, which must not reach into cue 2.
      const texts = ['a {\\oops', 'x<5 while y>3 }', 'if a <> b', 'Hi {{name}} there', '<b>C:\\dir\\</b> ok'];
      const cues = file('odd-signs.srt', texts.map((line, i) => `${i + 1}\n00:00:0${i},000 --> 00:00:0${i},900\n${line}\n`).join('\n'));
      const rows = (text) => text.replaceAll('\u2060', '').split('\n').filter((row) => row.trim() && !row.includes('-->') && !/^\d+$/.test(row.trim())).map((row) => row.trim());
      for (const format of ['MKV', 'MP4']) {
        const { files } = await run(open, 'subtitle-muxer', { files: file('clock.mp4'), subs: cues, format });
        const from = saved(files[0]);
        assert.deepEqual(rows(toolCommand('ffmpeg', ['-v', 'error', '-i', from, '-map', '0:s:0', '-f', 'srt', '-']).toString()), texts, format);
        const back = await run(open, 'subtitle-extractor', { files: from, target: 'ASS' });
        const styled = rows(back.files[0].bytes.toString()).filter((row) => row.startsWith('Dialogue:')).map((row) => row.split(',,').at(-1));
        assert.deepEqual(styled, ['a \\{\\oops', 'x<5 while y>3 \\}', 'if a <> b', 'Hi \\{\\{name\\}\\} there', '{\\b1}C:\\dir\\{\\b0} ok'], format);
        assert.match(back.files[0].bytes.toString(), /dir\\\u2060\{\\b0\}/, format);
      }
      const head = '[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n';
      const ass = file('braces.ass', head + 'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hi \\{\\{name\\}\\} there {\\b1}C:\\dir\\\u2060{\\b0} ok\n');
      for (const format of ['MKV', 'MP4']) {
        const { files } = await run(open, 'subtitle-muxer', { files: file('clock.mp4'), subs: ass, format });
        const back = await run(open, 'subtitle-extractor', { files: saved(files[0]), target: 'SRT' });
        assert.match(back.files[0].bytes.toString().replace(/<\/?font[^>]*>/g, ''), /Hi \{\{name\}\} there <b>C:\\dir\\<\/b> ok/, format + ' from ASS');
        if (format === 'MP4') continue;
        const same = await run(open, 'subtitle-extractor', { files: saved(files[0]), target: 'ASS' });
        assert.match(same.files[0].bytes.toString(), /C:\\dir\\\u2060\{\\b0\} ok/);
        const vtt = await run(open, 'subtitle-extractor', { files: saved(files[0]), target: 'VTT' });
        assert.match(vtt.files[0].bytes.toString(), /Hi \{\{name\}\} there <b>C:\\dir\\<\/b> ok/);
      }
    },
  },
  {
    tool: 'video-joiner', name: 'LK-609 signs stay when a clip with SRT subtitles is joined with one that has ASS', timeout,
    async run({ open }) {
      const picture = [...source('color=black:s=64x64:r=10:d=2')], store = [...h264, '-c:s', 'copy'];
      const plain = file('j.srt', '1\n00:00:00,100 --> 00:00:01,000\nif a <> b {{name}} <b>C:\\dir\\</b> ok\n');
      const styled = file('j.ass', '[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.10,0:00:01.00,Default,,0,0,0,,Bye\n');
      const clips = [plain, styled].map((subs, i) => file(`join-${i}.mkv`, [...picture, '-i', subs, ...store]));
      for (const [format, codec] of [['MKV', 'ass'], ['MP4', 'srt']]) {
        const { files } = await run(open, 'video-joiner', { files: clips, format });
        const text = toolCommand('ffmpeg', ['-v', 'error', '-i', saved(files[0]), '-map', '0:s:0', '-f', codec, '-']).toString().replaceAll('\u2060', '');
        assert.ok(text.includes(format === 'MKV' ? 'if a <> b \\{\\{name\\}\\} {\\b1}C:\\dir\\{\\b0} ok' : 'if a <> b {{name}} <b>C:\\dir\\</b> ok'), format + ': ' + text);
        assert.match(text, /Bye/);
      }
    },
  },
  {
    tool: 'subtitle-burner', name: 'LK-609 doubled braces, <> and a backslash before a tag are drawn', timeout,
    async run({ open }) {
      const clip = file('black.mp4', [...source('color=black:s=320x180:r=5:d=1'), ...h264]);
      const drawn = async (name, text) => {
        const picture = pixels(saved((await run(open, 'subtitle-burner', { files: clip, subs: file(name, `1\n00:00:00,000 --> 00:00:01,000\n${text}\n`) })).files[0]), 'gray', '-frames:v', '1');
        const columns = [...picture.keys()].filter((i) => picture[i] > 120).map((i) => i % 320);
        return columns.reduce((most, x) => Math.max(most, x), 0) - columns.reduce((least, x) => Math.min(least, x), 320);
      };
      // The same letters in another order take the same space.
      for (const [name, text, same] of [['two', 'Hi {{name}} there', 'Hi {name}{ there}'], ['ne', 'if a <> b then', 'if a >< b then'], ['end', '<b>C:\\dir\\</b> I like it', 'I like it <b>C:\\dir\\ </b>']]) {
        const wide = await drawn(name + '.srt', text);
        assert.ok(wide > 40, `${text} is drawn ${wide} pixels wide`);
        near(wide, await drawn(name + '-same.srt', same), 5, 'width of ' + text);
      }
    },
  },
  {
    tool: 'subtitle-studio', name: 'LK-608 LK-609 ASS files keep italics and can lack sections or columns',
    async run({ open }) {
      const session = await open();
      const head = '[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, Bold, Italic\nStyle: Default,Arial,20,0,0\nStyle: It,Arial,20,0,-1\n\n';
      const events = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n';
      const songs = ['It', 'It', 'Default'].map((style, i) => `Dialogue: 0,0:00:0${i + 1}.00,0:00:0${i + 2}.00,${style},,0,0,0,,Line ${i}\n`).join('');
      const { text } = await subtitles(session, 'songs.ass', head + events + songs, 'SRT');
      assert.deepEqual(text.split('\n').filter((row) => row.includes('Line')), ['<i>Line 0</i>', '<i>Line 1</i>', 'Line 2']);
      assert.match((await subtitles(session, 'bare.ass', 'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello\n', 'SRT')).text, /\nHello\n/);
      assert.match((await subtitles(session, 'short.ass', '[Events]\nFormat: Start, End, Text\nDialogue: 0:00:01.00,0:00:02.00,Hello\n', 'SRT')).text, /\nHello\n/);
      assert.match((await subtitles(session, 'empty.ass', '[Events]\nFormat: Layer, Text\nDialogue: 0,Hello\n', 'SRT')).error, /No subtitle cues were found/);
    },
  },
  {
    tool: 'sticker-maker', name: 'LK-614 GIF and AVIF become stickers', timeout,
    async run({ open, fixtures }) {
      const moving = await run(open, 'sticker-maker', { files: file('moving.gif'), format: 'GIF', seconds: 2 });
      const [gif] = probe(saved(moving.files[0]), '-count_frames').streams;
      assert.deepEqual([gif.width, gif.height], [512, 512]);
      near(Number(gif.nb_read_frames), 12, 1, 'pictures of one round');
      const still = await run(open, 'sticker-maker', { files: join(await fixtures(), 'chart.avif'), format: 'GIF', seconds: 1 });
      near(Number(probe(saved(still.files[0]), '-count_frames').streams[0].nb_read_frames), 12, 1, 'pictures of a still');
      const webp = await run(open, 'sticker-maker', { files: join(await fixtures(), 'chart.avif'), format: 'WebP', seconds: 1 });
      assert.equal(webp.files[0].bytes.subarray(8, 12).toString(), 'WEBP');
    },
  },
  {
    // This passes on 1.1.0 as well. It keeps formats that only the media engine reads from being lost.
    tool: 'sticker-maker', name: 'LK-614 PSD and TGA files still become stickers', timeout,
    async run({ open }) {
      const samples = [file('blue.psd', photoshop([20, 40, 250])), file('blue.tga', [...source('color=0x1428fa:s=48x32'), '-frames:v', '1'])];
      for (const sample of samples) {
        const { files } = await run(open, 'sticker-maker', { files: sample, format: 'GIF', seconds: 1 });
        const sticker = saved(files[0]), [stream] = probe(sticker, '-count_frames').streams;
        assert.deepEqual([stream.width, stream.height], [512, 512]);
        near(Number(stream.nb_read_frames), 12, 1, 'pictures');
        const raw = pixels(sticker, 'rgb24', '-frames:v', '1');
        for (const [i, value] of [20, 40, 250].entries()) near(raw[(256 * 512 + 256) * 3 + i], value, 20, `color ${i} of ${sample}`);
      }
    },
  },
  {
    // This passes on 1.1.0 as well.
    tool: 'sticker-maker', name: 'LK-614 gray pictures keep their shades in GIF stickers', timeout,
    async run({ open }) {
      const jpeg = toolCommand('magick', [file('gray.png', [...shades, '-pix_fmt', 'gray']), '-quality', '98', 'jpg:-']);
      await shadesKept(open, [file('gray.jpg', jpeg), file('gray-alpha.png', [...shades, '-pix_fmt', 'ya8']), file('gray16.png', [...shades, '-pix_fmt', 'gray16be'])]);
    },
  },
  {
    tool: 'sticker-maker', name: 'LK-614 gray pictures stored in color keep their shades, others their colors', timeout,
    async run({ open }) {
      await shadesKept(open, [file('gray-rgb.png', [...shades, '-pix_fmt', 'rgb24'])]);
      // A little color is enough to keep the colors.
      const spot = file('spot.png', [...shades.slice(0, 3), shades[3] + ',format=rgb24,drawbox=x=200:y=200:w=60:h=60:color=red:t=fill', ...shades.slice(4)]);
      const { files } = await run(open, 'sticker-maker', { files: spot, format: 'GIF', seconds: 0.5 });
      const [red, green, blue] = pixels(saved(files[0]), 'rgb24', '-frames:v', '1').subarray((230 * 512 + 230) * 3);
      assert.ok(red > 200 && green < 50 && blue < 50, `the red box is ${[red, green, blue]}`);
    },
  },
  {
    tool: 'sticker-maker', name: 'LK-614 transparent parts stay transparent in GIF stickers', timeout,
    async run({ open }) {
      // Black, gray or red on the left, the last one faint. The right half is transparent, with white or black stored below it.
      for (const [name, planes] of Object.entries({
        black: [0, 0, 0, 255], gray: [120, 120, 120, 0], red: [200, 30, 30, 255], faint: [200, 30, 30, 0, 90],
      })) {
        const [red, green, blue, hidden, opacity = 255] = planes, row = [...Array(24).fill([red, green, blue, opacity]), ...Array(24).fill([hidden, hidden, hidden, 0])].flat();
        const pam = file(`half-${name}.pam`, Buffer.concat([Buffer.from('P7\nWIDTH 48\nHEIGHT 32\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n'), Buffer.from(Array(32).fill(row).flat())]));
        const png = file(`half-${name}.png`, ['-i', pam]);
        const { files } = await run(open, 'sticker-maker', { files: png, format: 'GIF', seconds: 15 });
        const sticker = saved(files[0]);
        near(Number(probe(sticker).format.duration), 15, 0.1, 'duration');
        assert.ok(files[0].bytes.length < 200000, `${files[0].bytes.length} bytes for ${name}`);
        for (const when of ['0', '7.5']) {
          const raw = pixels(sticker, 'rgba', '-ss', when, '-frames:v', '1'), at = (x) => [...raw.subarray((256 * 512 + x) * 4, (256 * 512 + x) * 4 + 4)];
          for (const [i, value] of [red, green, blue, 255].entries()) near(at(100)[i], value, 6, `value ${i} in ${name}`);
          assert.equal(at(400)[3], 0, `opacity of the clear half in ${name}`);
        }
      }
    },
  },
  {
    tool: 'sticker-maker', name: 'LK-614 pictures without a type and all kinds of PSD become stickers', timeout,
    async run({ open }) {
      // Browsers have no type for PAM pictures.
      const pam = file('blue.pam', Buffer.concat([Buffer.from('P7\nWIDTH 48\nHEIGHT 32\nDEPTH 3\nMAXVAL 255\nTUPLTYPE RGB\nENDHDR\n'), Buffer.from(Array(48 * 32).fill([20, 40, 250]).flat())]));
      const cmyk = file('cmyk.psd', photoshop([255, 255, 0, 255], 4));
      // The GIF has steps of 85 for blue.
      for (const [sample, colour, tolerance] of [[pam, [20, 40, 250], 25], [cmyk, [255, 242, 0], 86]]) {
        const { files } = await run(open, 'sticker-maker', { files: sample, format: 'GIF', seconds: 1 });
        const raw = pixels(saved(files[0]), 'rgb24', '-frames:v', '1');
        for (const [i, value] of colour.entries()) near(raw[(256 * 512 + 256) * 3 + i], value, tolerance, `color ${i} of ${sample}`);
      }
      // The right half is transparent.
      const clear = file('clear.psd', photoshop([250, 20, 20, (x) => (x < 24 ? 255 : 0)]));
      const { files: [webp] } = await run(open, 'sticker-maker', { files: clear, format: 'WebP', seconds: 1 });
      const alpha = toolCommand('magick', [saved(webp) + '[0]', '-alpha', 'extract', '-depth', '8', 'gray:-']);
      assert.deepEqual([alpha[256 * 512 + 100], alpha[256 * 512 + 400]], [255, 0]);
      const session = await open();
      const { error } = await session.runTool('sticker-maker', { files: file('broken.tga', 'not a picture'), format: 'GIF', seconds: 1 });
      assert.match(error, /^This TGA file could not be read\. It may be damaged\./);
    },
  },
  {
    tool: 'hls-ladder', name: 'LK-616 the playlist states the real size and data rate', timeout,
    async run({ open }) {
      const cues = file('flag-cues.srt', '1\n00:00:01,000 --> 00:00:02,000\nOne\n\n2\n00:00:07,000 --> 00:00:07,500\nSeven\n');
      const clip = file('subtitled.mkv', ['-i', file('tall.mp4'), '-i', cues, '-map', '0', '-map', '1', '-c', 'copy', '-c:s', 'srt', '-metadata:s:s:0', 'language=fra']);
      const { files, stats } = await run(open, 'hls-ladder', { files: clip, ladder: '480p + 360p' });
      const entries = new Map(unzip(files[0]).map((entry) => [entry.name, entry.bytes]));
      const master = entries.get('master.m3u8').toString();
      const variants = [...master.matchAll(/#EXT-X-STREAM-INF:BANDWIDTH=(\d+),AVERAGE-BANDWIDTH=(\d+),RESOLUTION=(\d+)x(\d+).*\n(.*)/g)];
      assert.equal(variants.length, 2);
      let segments = 0;
      for (const [, peak, average, width, height, list] of variants) {
        const base = list.slice(0, -'index.m3u8'.length);
        const parts = [...entries.get(list).toString().matchAll(/#EXTINF:([\d.]+).*\n(.*)/g)].map(([, seconds, name]) => ({ seconds: Number(seconds), bytes: entries.get(base + name) }));
        segments += parts.length;
        assert.deepEqual(parts.map((part) => part.seconds), [6, 2]);
        const real = (parts.reduce((sum, part) => sum + part.bytes.length, 0) * 8) / 8;
        near(Number(average), real, 1, 'average rate');
        assert.ok(Number(peak) >= Number(average));
        const picture = probe(saved({ name: 'part.ts', bytes: parts[0].bytes })).streams.find((stream) => stream.codec_type === 'video');
        assert.deepEqual([picture.width, picture.height], [Number(width), Number(height)]);
      }
      assert.equal(stats.Segments, String(segments));
      assert.match(master, /TYPE=SUBTITLES,.*LANGUAGE="fr",.*URI="480\/index_vtt\.m3u8"/);
      assert.match(entries.get('480/index0.vtt').toString(), /^WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:126000,LOCAL:00:00:00\.000\n/);
    },
  },
  {
    tool: 'timelapse', name: 'LK-618 photos play in the order of their numbers', timeout,
    async run({ open }) {
      const { files } = await run(open, 'timelapse', { files: ['img10.png', 'img1.png', 'img2.png'].map((name) => file(name)), fps: 1 });
      const raw = pixels(saved(files[0]), 'rgb24');
      const strongest = [0, 1, 2].map((i) => [...raw.subarray(i * 64 * 64 * 3, i * 64 * 64 * 3 + 3)]).map((colour) => colour.indexOf(Math.max(...colour)));
      assert.deepEqual(strongest, [1, 0, 2]);
    },
  },
  {
    tool: 'gif-maker', name: 'a picture that cannot be read is named',
    async run({ open }) {
      const session = await open();
      const broken = file('broken.png', 'not a picture');
      for (const id of ['gif-maker', 'images-to-pdf', 'timelapse']) assert.match((await session.runTool(id, { files: [file('img1.png'), broken] })).error, /broken\.png/, id);
    },
  },
];
