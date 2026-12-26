// Subtitle files the media engine cannot read by itself, moving GIFs with transparent parts, small pictures, pages of text
// in the duplicate finder, and list boxes in PDF forms. Compared with ffmpeg, ffprobe, ImageMagick and Poppler.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { toolCommand } from '../fixtures.mjs';
import { textPdf } from '../pdf-samples.mjs';

let folder, count = 0;
const path = (name) => {
  if (!folder) {
    folder = mkdtempSync(join(tmpdir(), 'localkit-leftovers-'));
    process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  }
  return join(folder, name);
};
const made = new Map();
const file = (name, make) => {
  if (!made.has(name)) {
    if (Array.isArray(make)) toolCommand('ffmpeg', ['-v', 'error', '-y', ...make, path(name)]);
    else writeFileSync(path(name), typeof make === 'function' ? make() : make);
    made.set(name, path(name));
  }
  return made.get(name);
};
const magick = (name, ...args) => {
  if (!made.has(name)) toolCommand('magick', [...args, path(name)]);
  made.set(name, path(name));
  return path(name);
};
const saved = ({ name, bytes }) => file(`${++count}-${name}`, bytes);
const film = (seconds = 8) => file(`film${seconds}.mp4`, ['-f', 'lavfi', '-i', `color=black:s=320x180:r=10:d=${seconds}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p']);
const say = (program, ...args) => toolCommand(program, args).toString().trim();
// The text of a subtitle track, as native FFmpeg reads it, without tags and joiners.
const cuesOf = (from, track = 0) => say('ffmpeg', '-v', 'error', '-i', from, '-map', '0:s:' + track, '-f', 'srt', '-').replace(/\r/g, '');
const lines = (srt) => srt.split('\n').filter((line) => line && !/^\d+$|-->/.test(line)).map((line) => line.replace(/<\/?font[^>]*>|\{\\an\d\}|[\u2060]/g, ''));
const pixels = (from, ...options) => toolCommand('ffmpeg', ['-v', 'error', ...options, '-i', from, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
const timeout = 200000;
const run = async (session, id, values) => {
  const result = await session.runTool(id, values, { timeout: 120000 });
  assert.equal(result.error, undefined);
  return result;
};

const vtt = 'WEBVTT\n\nSTYLE\n::cue(b) { color: red }\n\nREGION\nid:fred\nwidth:40%\n\n00:01.000 --> 00:02.000 region:fred\nHello\n\nodd block\n\n00:03.000 --> 00:04.000\n<i>it</i> two\n';
const ass = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello\nDialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,{\\i1}it{\\i0} two\n';
const unusual = [['styles.vtt', vtt, true], ['events.ass', ass, false], ['lines.ass', ass.split('\n').slice(2).join('\n'), false]];
const srt = (text) => `1\n00:00:01,000 --> 00:00:02,000\n${text}\n`;

// A GIF whose frames are plain rectangles { x, y, w, h, color, dispose }. `background` is the number of the background color.
function gifFile({ width, height, colors, background, frames }) {
  const u16 = (value) => [value & 255, value >> 8];
  const out = [...Buffer.from('GIF89a'), ...u16(width), ...u16(height), 0xf7, background, 0, ...colors.flat(), ...Array(768 - colors.length * 3).fill(0)];
  for (const { x = 0, y = 0, w = width, h = height, color, dispose = 1 } of frames) {
    out.push(0x21, 0xf9, 4, dispose << 2, 20, 0, 0, 0, 0x2c, ...u16(x), ...u16(y), ...u16(w), ...u16(h), 0, 8);
    // Color numbers without compression: codes of 9 bits, and a clear code often enough to keep them that long.
    const packed = [];
    let bits = 0, held = 0;
    const put = (code) => { bits |= code << held; held += 9; for (; held >= 8; held -= 8, bits >>>= 8) packed.push(bits & 255); };
    for (let i = 0; i < w * h; i++) { if (i % 200 === 0) put(256); put(color); }
    put(257);
    packed.push(bits & 255);
    for (let at = 0; at < packed.length; at += 255) out.push(Math.min(255, packed.length - at), ...packed.slice(at, at + 255));
    out.push(0);
  }
  return Buffer.from([...out, 0x3b]);
}
// The second picture is taken away before the third one, which leaves its place empty.
const uncovered = () => file('uncovered.gif', () => gifFile({ width: 100, height: 70, colors: [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]], background: 3, frames: [{ color: 0 }, { x: 10, y: 10, w: 30, h: 20, color: 1, dispose: 2 }, { x: 50, y: 40, w: 30, h: 20, color: 2 }] }));
const moving = () => magick('moving.gif', '-size', '90x60', 'xc:none', '(', '-clone', '0', '-fill', 'red', '-draw', 'rectangle 20,20 30,40', ')', '(', '-clone', '0', '-fill', 'blue', '-draw', 'rectangle 60,20 70,40', ')', '-delete', '0', '-set', 'delay', '50', '-set', 'dispose', 'background', '-loop', '0');
const colorsAt = (from, ...places) => say('magick', from, '-coalesce', '-format', places.map((place) => `%[pixel:p{${place}}]`).join(' ') + '\n', 'info:').split('\n');
// Fine stripes of black and white, which become an even gray when they get small.
const stripes = () => file('stripes.png', ['-f', 'lavfi', '-i', "color=black:s=1600x900,format=gray,geq=lum='255*mod(floor(X/2),2)'", '-frames:v', '1']);
const spread = (values) => Math.max(...values) - Math.min(...values);

export const checks = [
  ...['MKV', 'MP4', 'WebM'].map((format) => ({
    tool: 'subtitle-muxer', name: `${format} gets every cue of WebVTT files with styles and of ASS files without a header`, timeout,
    async run({ open }) {
      const session = await open();
      for (const [name, contents, noted] of unusual) {
        const result = await run(session, 'subtitle-muxer', { files: film(), subs: file(name, contents), format });
        const srt = cuesOf(saved(result.files[0]));
        assert.deepEqual(lines(srt), ['Hello', '<i>it</i> two'], name);
        assert.doesNotMatch(srt, /size="0"/);
        assert.equal(/STYLE and REGION/.test(result.note || result.content), noted, name);
      }
      const empty = await session.runTool('subtitle-muxer', { files: film(), subs: file('empty.srt', 'no cues here\n'), format }, { timeout: 60000 });
      assert.match(empty.error, /No subtitle cues were found/);
    },
  })),
  {
    tool: 'subtitle-burner', name: 'cues of WebVTT files with styles and of ASS files without a header are drawn', timeout,
    async run({ open }) {
      const session = await open();
      for (const [name, contents] of unusual) {
        const from = saved((await run(session, 'subtitle-burner', { files: film(), subs: file(name, contents), format: 'MP4' })).files[0]);
        const bright = (time) => pixels(from, '-ss', String(time)).filter((value) => value > 150).length;
        assert.deepEqual([bright(0.5) > 0, bright(1.5) > 10, bright(2.5) > 0, bright(3.5) > 10], [false, true, false, true], name);
      }
    },
  },
  {
    tool: 'video-joiner', name: 'words in doubled braces stay when WebVTT subtitles are joined with SRT or ASS', timeout,
    async run({ open }) {
      const session = await open();
      const clip = (name, subs) => file(name, ['-i', film(3), '-i', subs, '-map', '0', '-map', '1', '-c', 'copy']);
      const first = clip('vtt.mkv', file('braces.vtt', 'WEBVTT\n\n00:01.000 --> 00:02.000\n<i>it</i> two {{x}}\n'));
      const seconds = [clip('srt.mkv', file('plain.srt', srt('Second'))), clip('ass.mkv', file('whole.ass', '[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize\nStyle: Default,Arial,20\n\n' + ass))];
      for (const second of seconds) for (const format of ['MKV', 'MP4']) {
        const [line] = lines(cuesOf(saved((await run(session, 'video-joiner', { files: [first, second], format })).files[0])));
        assert.equal(line.replace(/\\(?=[{}])/g, ''), '<i>it</i> two {{x}}', format);
      }
    },
  },
  {
    tool: 'subtitle-muxer', name: 'a text track that an MP4 already has stays as it is, in MKV with its signs', timeout,
    async run({ open }) {
      const session = await open();
      const source = file('kept.mp4', ['-i', film(), '-i', file('signs.ass', '[Script Info]\nScriptType: v4.00+\n\n' + ass.replace('Hello', 'x<5 y>3')), '-map', '0', '-map', '1', '-c:v', 'copy', '-c:s', 'mov_text']);
      const text = lines(cuesOf(source));
      assert.deepEqual(text, ['x<5 y>3', '<i>it</i> two']);
      for (const format of ['MP4', 'MKV']) {
        const from = saved((await run(session, 'subtitle-muxer', { files: source, subs: file('added.srt', srt('Added')), format })).files[0]);
        assert.deepEqual([lines(cuesOf(from)), lines(cuesOf(from, 1))], [text, ['Added']], format);
      }
    },
  },
  {
    tool: 'phash-duplicates', name: 'pages of text and small icons are duplicates only when they show the same, also with a date or a strip cut off', timeout,
    async run({ open }) {
      const session = await open();
      const words = (seed) => Array.from({ length: 220 }, (_, i) => 'abcdefghijklmnopqrstuvwxyz'.repeat(2).slice((i * seed * 7) % 26, ((i * seed * 7) % 26) + 2 + ((i * seed * 5) % 9))).join(' ');
      const page = (seed) => magick(`page${seed}.png`, '-size', '800x1100', 'xc:white', '(', '-size', '640x', '-pointsize', '18', 'caption:' + words(seed), ')', '-geometry', '+80+80', '-composite');
      const icon = (at) => magick(`icon${at}.png`, '-size', '600x600', 'xc:white', '-fill', 'black', '-draw', `circle ${at},300 ${at},285`);
      const copies = [1, 3].flatMap((seed) => [page(seed), magick(`half${seed}.png`, page(seed), '-resize', '50%'), magick(`low${seed}.jpg`, page(seed), '-quality', '40'), magick(`cut${seed}.png`, page(seed), '-shave', '12x16', '+repage'), magick(`stamped${seed}.png`, page(seed), '-gravity', 'SouthEast', '-pointsize', '20', '-fill', 'gray40', '-annotate', '+40+30', '2026-12-24'), magick(`foot${seed}.png`, page(seed), '-gravity', 'South', '-chop', '0x45')]);
      const pages = await run(session, 'phash-duplicates', { files: copies });
      assert.deepEqual([pages.stats.Groups, pages.stats.Duplicates], ['2', '10']);
      assert.equal((await run(session, 'phash-duplicates', { files: [100, 220, 340, 460].map(icon) })).stats.Groups, '0');
    },
  },
  {
    tool: 'phash-duplicates', name: 'photos of an object with a date, a shop name or a strip cut off are still duplicates', timeout,
    async run({ open }) {
      const session = await open();
      const spots = (seed) => Array.from({ length: 9 }, (_, i) => ['-fill', `hsl(${(seed * 67 + i * 41) % 360},${40 + ((i * 17) % 50)}%,${25 + ((seed * i * 13) % 60)}%)`, '-draw', `circle ${380 + ((seed * 97 + i * 173) % 440)},${460 + ((seed * 53 + i * 89) % 280)} ${410 + ((seed * 97 + i * 173) % 440)},${470 + ((seed * 53 + i * 89) % 280)}`]).flat();
      const object = (seed) => magick(`object${seed}.png`, '-size', '1200x1200', 'xc:white', '-fill', `hsl(${seed * 110},45%,35%)`, '-draw', seed % 2 ? 'roundrectangle 270,370 930,830 60,60' : 'circle 600,600 600,270', ...spots(seed));
      const text = (name, seed, gravity, color, words) => magick(`${name}${seed}.png`, object(seed), '-gravity', gravity, '-pointsize', '28', '-fill', color, '-annotate', '+40+30', words);
      const [dated, named, cut] = [1, 2].map((seed) => [text('dated', seed, 'SouthEast', 'orange', '2026-12-24'), text('named', seed, 'South', '#777', '(c) Shop 2026'), magick(`strip${seed}.png`, object(seed), '-gravity', 'South', '-chop', '0x90')]).reduce((all, copies) => all.map((list, i) => [...list, copies[i]]), [[], [], []]);
      for (const copies of [dated, named, cut]) for (const [i, copy] of copies.entries()) {
        const { stats } = await run(session, 'phash-duplicates', { files: [object(i + 1), copy] });
        assert.deepEqual([stats.Groups, stats.Duplicates], ['1', '1'], copy);
      }
      // The two objects are no duplicates of each other.
      const { stats } = await run(session, 'phash-duplicates', { files: [1, 2].flatMap((seed) => [object(seed), dated[seed - 1], cut[seed - 1]]) });
      assert.deepEqual([stats.Groups, stats.Duplicates], ['2', '4']);
    },
  },
  {
    tool: 'pdf-form-filler', name: 'every option of a list box fits the box, and the chosen one is in sight', timeout,
    async run({ open }) {
      const doc = await PDFDocument.create(), page = doc.addPage([420, 240]), form = doc.getForm();
      for (const [name, options, x] of [['short', ['Russian', 'Deutsch', 'Lodz'], 10], ['many', Array.from({ length: 30 }, (_, i) => 'Row' + (i + 1)), 220]]) {
        const list = form.createOptionList(name);
        list.addToPage(page, { x, y: 130, width: 190, height: 80 });
        list.setOptions(options);
      }
      const filled = await run(await open(), 'pdf-form-filler', { files: file('lists.pdf', await doc.save()), valuesToFill: 'short=Lodz\nmany=Row25' });
      const shown = [...say('pdftotext', '-bbox', saved(filled.files[0]), '-').matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]+)</g)].map(([, ...found]) => ({ box: found.slice(0, 4).map(Number), word: found[4] }));
      const inside = (left) => shown.filter(({ box }) => box[0] >= left && box[2] <= left + 190 && box[1] >= 28 && box[3] <= 112 && box[3] - box[1] < 20).map(({ word }) => word);
      assert.deepEqual(inside(10), ['Russian', 'Deutsch', 'Lodz']);
      assert.ok(inside(220).includes('Row25'), inside(220).join());
    },
  },
  {
    tool: 'gif-frames', name: 'parts that a GIF clears are transparent in the saved frames', timeout,
    async run({ open }) {
      const { files, stats } = await run(await open(), 'gif-frames', { files: uncovered() });
      assert.equal(stats.Frames, '3');
      const archive = saved(files[0]), third = saved({ name: 'third.png', bytes: toolCommand('bsdtar', ['-xOf', archive, 'frame-0003.png']) });
      assert.deepEqual(colorsAt(third, '12,12', '52,42', '90,5'), ['srgba(0,0,0,0) srgba(0,0,255,1) srgba(255,0,0,1)']);
    },
  },
  {
    tool: 'sticker-maker', name: 'moving GIFs keep their transparent parts and leave no picture behind', timeout,
    async run({ open }) {
      const session = await open();
      for (const format of ['GIF', 'WebP']) {
        const shown = colorsAt(saved((await run(session, 'sticker-maker', { files: moving(), format, seconds: 1 })).files[0]), '20,20', '85,256', '427,256').map((line) => line.split(' ').map((color) => (/,0\)$|^none$/.test(color) ? 'clear' : /(?:rgba?\(2\d\d,)/.test(color) ? 'red' : 'blue')).join(' '));
        assert.deepEqual([shown[0], shown.at(-1)], ['clear red clear', 'clear clear blue'], format);
      }
      const damaged = await session.runTool('sticker-maker', { files: file('damaged.tga', 'hello'), format: 'GIF' }, { timeout: 60000 });
      assert.match(damaged.error, /This TGA file could not be read\. It may be damaged\./);
    },
  },
  {
    tool: 'sticker-maker', name: 'a WebP sticker with a soft shadow looks the same from the first to the last picture', timeout,
    async run({ open }) {
      const session = await open();
      const shadow = magick('soft.png', '-size', '512x512', 'xc:none', '(', '-size', '512x512', 'xc:none', '-fill', 'rgba(0,0,0,.6)', '-draw', 'circle 256,280 256,440', '-blur', '0x16', ')', '-composite', '-fill', '#22aa77', '-draw', 'circle 256,240 256,390');
      const faint = magick('even.png', '-size', '200x200', 'xc:rgba(0,80,200,.4)');
      for (const [source, ...places] of [[shadow, '256,400', '256,440'], [faint, '256,256']]) {
        const wanted = say('magick', source, '-resize', '512x512', '-format', places.map((place) => `%[fx:255*p{${place}}.a]`).join(' '), 'info:').split(' ').map(Number);
        const shown = say('magick', saved((await run(session, 'sticker-maker', { files: source, format: 'WebP', seconds: 2 })).files[0]), '-coalesce', '-format', places.map((place) => `%[fx:255*p{${place}}.a]`).join(' ') + '\n', 'info:').split('\n').map((line) => line.split(' ').map(Number));
        for (const seen of [shown[0], shown.at(-1)]) seen.forEach((alpha, i) => assert.ok(Math.abs(alpha - wanted[i]) < 6, `opacity ${alpha} instead of ${wanted[i]} at ${places[i]}`));
      }
      // A bar with half opacity that moves to the right leaves no trail.
      const bar = file('bar.mov', ['-f', 'lavfi', '-i', "color=red:s=200x200:r=10:d=1,format=rgba,geq=r=255:g=0:b=0:a='if(between(X-100*T,10,40),128,0)'", '-c:v', 'qtrle']);
      const alphas = say('magick', saved((await run(session, 'sticker-maker', { files: bar, format: 'WebP', seconds: 1 })).files[0]), '-coalesce', '-format', '%[fx:255*p{64,256}.a] %[fx:255*p{295,256}.a]\n', 'info:').split('\n').map((line) => line.split(' ').map(Number));
      for (const [seen, wanted] of [[alphas[0], [128, 0]], [alphas.at(-1), [0, 128]]]) seen.forEach((alpha, i) => assert.ok(Math.abs(alpha - wanted[i]) < 6, `opacity ${seen} instead of ${wanted}`));
    },
  },
  {
    tool: 'gif-maker', name: 'transparent parts of pictures stay, and fine patterns get smaller evenly', timeout,
    async run({ open }) {
      const session = await open();
      const parts = ['red', 'blue'].map((color, i) => magick(color + '.png', '-size', '80x60', 'xc:none', '-fill', color, '-draw', `rectangle ${i * 40},0 ${i * 40 + 30},59`));
      const plain = magick('green.png', '-size', '80x60', 'xc:#008000');
      const shown = colorsAt(saved((await run(session, 'gif-maker', { files: [...parts, plain], width: 80 })).files[0]), '10,30', '50,30');
      assert.deepEqual(shown.map((line) => line.replace(/srgba\(0,0,0,0\)/g, 'clear')), ['srgba(255,0,0,1) clear', 'clear srgba(0,0,255,1)', 'srgba(0,128,0,1) srgba(0,128,0,1)']);
      const small = saved((await run(session, 'gif-maker', { files: stripes(), width: 370 })).files[0]);
      assert.ok(spread(pixels(small)) < 150, `gray levels ${spread(pixels(small))} apart`);
    },
  },
  {
    tool: 'image-convert', name: 'a gray scan keeps every value', timeout,
    async run({ open }) {
      // iPhones and iPads give gray pictures a noise of one step when they open them in the usual way.
      const session = await open(), gray = ['-colorspace', 'Gray', '-define', 'png:color-type=0', '-define', 'png:bit-depth=8'];
      const scan = magick('scan.png', '-size', '640x256', 'gradient:white-black', ...gray), white = magick('white.jpg', '-size', '640x480', 'xc:white', '-colorspace', 'Gray');
      assert.deepEqual([scan, white].map((from) => say('magick', 'identify', '-format', '%[channels]', from).split(' ')[0]), ['gray', 'gray']);
      for (const from of [scan, white]) {
        const [wanted, made] = [from, saved((await run(session, 'image-convert', { files: from, format: 'PNG' })).files[0])].map((one) => toolCommand('magick', [one, '-depth', '8', 'gray:-']));
        assert.equal(made.length, wanted.length);
        assert.equal(made.filter((value, i) => value !== wanted[i]).length, 0, 'so many pixels differ');
      }
    },
  },
  {
    tool: 'gif-maker', name: 'soft shadows and faint pictures look as on white, and a note says so', timeout,
    async run({ open }) {
      const session = await open();
      const shadow = magick('shadow.png', '-size', '400x400', 'xc:none', '(', '-size', '400x400', 'xc:none', '-fill', 'rgba(0,0,0,.6)', '-draw', 'circle 210,220 210,110', '-blur', '0x12', ')', '-composite', '-fill', '#22aa77', '-draw', 'circle 200,190 200,80');
      const made = await run(session, 'gif-maker', { files: shadow, width: 200 });
      const gif = saved(made.files[0]), white = toolCommand('magick', [gif + '[0]', '-background', 'white', '-flatten', '-depth', '8', 'gray:-']);
      const wanted = toolCommand('magick', [shadow, '-background', 'white', '-flatten', '-resize', '50%', '-depth', '8', 'gray:-']);
      const off = white.map((value, i) => Math.abs(value - wanted[i])).toSorted();
      assert.ok(off[Math.floor(off.length * 0.99)] < 16, `${off[Math.floor(off.length * 0.99)]} levels off`);
      assert.deepEqual(colorsAt(gif, '2,2'), ['srgba(0,0,0,0)']);
      assert.match(made.note || made.content, /mixed with white/);
      const faint = magick('faint.png', '-size', '100x100', 'xc:none', '-fill', 'rgba(0,0,0,.35)', '-draw', 'rectangle 20,20 79,79');
      assert.deepEqual(colorsAt(saved((await run(session, 'gif-maker', { files: faint, width: 100 })).files[0]), '50,50', '5,5'), ['srgba(166,166,166,1) srgba(0,0,0,0)']);
      const sticker = await run(session, 'sticker-maker', { files: shadow, format: 'GIF', seconds: 1 });
      assert.match(sticker.note || sticker.content, /Choose WebP/);
      const plain = await run(session, 'sticker-maker', { files: moving(), format: 'GIF', seconds: 1 });
      assert.doesNotMatch(`${plain.note} ${plain.content}`, /Choose WebP/);
    },
  },
  {
    tool: 'filmstrip-sheet', name: 'fine patterns get smaller evenly in sheets of video pictures and in timelapses', timeout,
    async run({ open }) {
      const session = await open();
      const video = file('stripes.mp4', ['-loop', '1', '-i', stripes(), '-t', '1', '-r', '5', '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv420p']);
      const strip = saved((await run(session, 'filmstrip-sheet', { files: video, frames: 1, columns: 1 })).files[0]);
      const inner = toolCommand('magick', [strip, '-crop', '280x140+20+20', '+repage', '-depth', '8', 'gray:-']);
      assert.ok(spread(inner) < 150, `gray levels ${spread(inner)} apart`);
      const small = magick('small.png', '-size', '370x208', 'xc:white');
      const lapse = saved((await run(session, 'timelapse', { files: [small, stripes()], fps: 1 })).files[0]), second = pixels(lapse, '-ss', '1');
      assert.ok(spread(second) < 150, `gray levels ${spread(second)} apart`);
    },
  },
  {
    tool: 'video-trim-widget', name: 'the media engine measures a recording whose length the player does not find in time', timeout,
    async run({ open }) {
      // A browser under heavy load reports the length late, here never.
      const session = await open({ init: () => Object.defineProperty(HTMLMediaElement.prototype, 'duration', { get: () => Infinity }) });
      const recording = file('recording.webm', () => toolCommand('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=64x64:r=10:d=3', '-c:v', 'libvpx', '-f', 'webm', '-']));
      const page = await session.openTool('video-trim-widget');
      await page.locator('#tool-widget input[type=file]').first().setInputFiles(recording);
      await page.waitForFunction(() => /Loaded recording|could not/.test(document.querySelector('#tool-widget').textContent), null, { timeout: 90000 });
      assert.match(await page.locator('#tool-widget').textContent(), /Loaded recording\.webm \(0?(?:2\.9|3)/);
    },
  },
  {
    tool: 'video-suite', name: 'Video Studio gets the length of a recording from the media engine when the player does not find it in time', timeout,
    async run({ open }) {
      const session = await open({ init: () => Object.defineProperty(HTMLMediaElement.prototype, 'duration', { get: () => Infinity }) });
      const recording = file('recording.webm', () => toolCommand('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=64x64:r=10:d=3', '-c:v', 'libvpx', '-f', 'webm', '-']));
      const page = await session.openTool('video-suite');
      await page.locator('[data-add-clips]').first().setInputFiles(recording);
      await page.waitForFunction(() => /Added 1 clip|Could not read/.test(document.querySelector('#tool-widget').textContent), null, { timeout: 90000 });
      const shown = await page.locator('#tool-widget').textContent();
      assert.doesNotMatch(shown, /Infinity|NaN/);
      assert.match(shown, /1 clip · 0?0:0?[23]/);
    },
  },
  {
    tool: 'crop-marks', name: 'the marks lie outside the page, on a larger sheet', timeout,
    async run({ open }) {
      const from = saved((await run(await open(), 'crop-marks', { files: file('page.pdf', textPdf(['Page'], {})), length: 8, offset: 3 })).files[0]);
      const box = (name) => say('pdfinfo', '-box', from).match(new RegExp(name + ':\\s+(.*)'))[1].split(/\s+/).map(Number);
      const [media, trim] = [box('MediaBox'), box('TrimBox')], room = (11 * 72) / 25.4;
      trim.forEach((edge, i) => assert.ok(Math.abs(edge - media[i] - (i < 2 ? room : -room)) < 0.1, `${media} around ${trim}`));
    },
  },
  {
    tool: 'ocr-studio', name: 'a scan with a password is read with the password', timeout,
    async run({ open }) {
      const scan = magick('scan.pdf', '-density', '100', '-size', '500x200', 'xc:white', '-fill', 'black', '-pointsize', '32', '-annotate', '+40+100', 'LOCKED 42');
      if (!made.has('locked.pdf')) toolCommand('qpdf', ['--encrypt', 'open', 'open', '256', '--', scan, path('locked.pdf')]);
      const { text } = await run(await open(), 'ocr-studio', { mode: 'Scanned PDF', pdfFile: path('locked.pdf'), password: 'open' });
      assert.match(text, /LOCKED/);
    },
  },
];
