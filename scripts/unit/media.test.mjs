import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  audioArgs, canCopy, engineMessage, evenSizeOf, frameRate, frameRateText, h264Name, headerLength, hevcMark, mediaType, needTrack, openChapters, pictureArgs, pictureSize, pixelAspect, playedSize, progressText, rotationOf, samePixels, statedLength, storedDuration, tagArgs, tagsOf, tracksOf, videoArgs, wavCodec,
} from '../../src/shared/media.js';
import { depthOf, fft, spectrum, wavBlob } from '../../src/shared/sound.js';
import { joinOverlaps, leaveOutDrawings, onlyDrawings, readSubtitles } from '../../src/shared/subtitle-files.js';
import { breakLongWords, cueLines, cueSpans, inOrder, readAss, subtitleText, vttPlaces, withOwnFont } from '../../src/shared/subtitles.js';
import { tools } from '../../src/tools/media.js';

const root = new URL('../../src/', import.meta.url);

test('LK-119 no engine call has a time limit', async () => {
  for (const file of ['shared/media.js', 'shared/subtitles.js', 'tools/media.js', 'widgets.js', 'suite-video.js', 'suite-audio.js']) {
    const source = await readFile(new URL(file, root), 'utf8');
    assert.doesNotMatch(source, /\b180000\b/, file);
    for (const [call] of source.matchAll(/ffmpeg\.(?:exec|ffprobe)\(.*/g)) assert.match(call, /, -1, \{ signal \}\)/, file + ': ' + call);
  }
});
test('LK-119 progress names the share and the time left', () => {
  assert.equal(progressText(0.354, 3), 'Processing media… 35%');
  assert.equal(progressText(0.25, 60), 'Processing media… 25%, about 3 min left');
  assert.equal(progressText(1.2, 60), 'Processing media… 100%');
  assert.equal(progressText(undefined, 60, 42), 'Processing media… 42 s finished');
  assert.equal(progressText(0.354, 3, 42, 'Reading the file…'), 'Reading the file… 35%');
});
test('LK-120 LK-467 WebM uses VP8 and Opus stays at the level the engine can run', async () => {
  const webm = videoArgs('WebM', { quality: 24, audio: [{ channels: 2 }, { channels: 6, channel_layout: '5.1(side)' }] }).join(' ');
  assert.match(webm, /-c:v libvpx -crf 42 -b:v 50M/);
  assert.match(webm, /-c:a:0 libopus -compression_level:a:0 0 .*-c:a:1 libopus -compression_level:a:1 0 /);
  assert.equal(pictureArgs('WebM', 51)[3], '63');
  assert.deepEqual(audioArgs('MP3'), ['-c:a:0', 'libmp3lame']);
  for (const file of ['tools/media.js', 'widgets.js', 'suite-video.js', 'suite-audio.js']) {
    assert.doesNotMatch(await readFile(new URL(file, root), 'utf8'), /'libvpx-vp9'|'libopus'/, file);
  }
});
test('LK-467 every speaker layout goes into one that Opus knows', () => {
  const layout = (channels, name) => audioArgs('OPUS', { channels, layout: name }).join(' ').match(/-channel_layout:a:0 (\S+)/)?.[1];
  const cases = [[1, 'mono'], [2, 'stereo'], [3, '3.0', '3.0'], [3, '2.1', '5.1'], [4, 'quad', 'quad'], [4, '4.0', '6.1'], [4, '3.1', '5.1'], [4, undefined, 'quad'], [5, '5.0(side)', '5.0'], [5, '4.1', '6.1'], [6, '5.1(side)', '5.1'], [7, '6.1', '6.1'], [7, '7.0', '7.1'], [8, '7.1(wide)', '5.1'], [8, undefined, '7.1'], [12, '12 channels (FL+FR+FC+LFE+BL+BR+SL+SR+TFL+TFR+TBL+TBR)', '7.1']];
  for (const [channels, name, expected] of cases) assert.equal(layout(channels, name), expected, name);
});
test('encoder settings can be limited to one video track', () => {
  assert.equal(pictureArgs('MP4', 23, 1).join(' '), '-c:v:1 libx264 -crf:v:1 23 -preset:v:1 veryfast -pix_fmt:v:1 yuv420p');
  assert.equal(pictureArgs('WebM', 24, 0).join(' '), '-c:v:0 libvpx -crf:v:0 42 -b:v:0 50M -deadline:v:0 good -cpu-used:v:0 4 -pix_fmt:v:0 yuv420p');
});
test('LK-470 H.264 output uses the common colour format', () => {
  assert.match(videoArgs('MP4', { audio: [] }).join(' '), /libx264 .*-pix_fmt yuv420p -movflags \+faststart$/);
});
test('a picture of an odd size gets colours for every pixel before it is made even', () => {
  const pad = 'pad=ceil(iw/2)*2:ceil(ih/2)*2';
  assert.deepEqual([[640, 360], [641, 360], [640, 361]].map(([width, height]) => evenSizeOf({ width, height })), [pad, 'format=yuv444p,' + pad, 'format=yuv444p,' + pad]);
});
test('16-bit sound is written with the number that its reader took for 1', async () => {
  const all = Int16Array.from({ length: 65536 }, (_, i) => i - 32768);
  for (const full of [32767, 32768]) {
    const read = Float32Array.from(all, (value) => value / (value < 0 ? 32768 : full));
    const written = new Int16Array(await wavBlob([read], 44100, 1, 0, 16, full).slice(44).arrayBuffer());
    assert.deepEqual(written, all, String(full));
  }
  assert.deepEqual([...new Int16Array(await wavBlob([Float32Array.of(2, 1, 0.99999, -2)], 44100, 1, 0, 16, 32768).slice(44).arrayBuffer())], [32767, 32767, 32767, -32768]);
});
test('LK-611 only tracks that the container can hold are copied', () => {
  const track = (codec_type, codec_name) => ({ codec_type, codec_name });
  assert.equal(canCopy('WebM', track('video', 'h264')), false);
  assert.equal(canCopy('WebM', track('audio', 'aac')), false);
  assert.equal(canCopy('WebM', track('video', 'vp9')), true);
  assert.equal(canCopy('MP4', track('audio', 'pcm_s16le')), false);
  assert.equal(canCopy('MKV', track('audio', 'pcm_s16le')), true);
});
test('tracks, picture size, frame rate and length are read from ffprobe data', () => {
  const info = {
    format: { duration: '5.0' },
    streams: [
      { index: 0, codec_type: 'video', codec_name: 'mjpeg', disposition: { attached_pic: 1 } },
      { index: 1, codec_type: 'audio', tags: { DURATION: '00:01:02.500000000' } },
      { index: 2, codec_type: 'video', width: 640, height: 360, avg_frame_rate: '0/0', r_frame_rate: '30000/1001', sample_aspect_ratio: '4:3', side_data_list: [{ rotation: -90 }] },
    ],
  };
  const { video, cover } = tracksOf(info);
  assert.equal(video.length + cover.length, 2);
  assert.equal(needTrack(info, 'video').index, 2);
  assert.throws(() => needTrack({ ...info, streams: info.streams.slice(0, 2) }, 'video'), /no video track/);
  assert.deepEqual(pictureSize(video[0]), { width: 360, height: 640 });
  assert.ok(Math.abs(frameRate(video[0]) - 29.97) < 0.01);
  assert.equal(frameRate({ avg_frame_rate: '1000/1', r_frame_rate: '1000/1' }), 30);
  assert.ok(Math.abs(pixelAspect(video[0]) - 4 / 3) < 1e-9);
  assert.equal(storedDuration(info, 'audio'), 62.5);
  assert.equal(storedDuration(info, 'video'), 5);
  assert.equal(storedDuration({ format: { duration: 'N/A' }, streams: [] }), 0);
});
test('LK-689 engine messages are short', () => {
  const log = ['frame=    1 fps=0.0', '[libx264 @ 0x55] width not divisible by 2 (641x361)', 'Error initializing output stream 0:0', 'Conversion failed!', 'Aborted()'];
  assert.equal(engineMessage(log), 'The media engine could not finish: width not divisible by 2 (641x361)');
  assert.match(engineMessage(['RuntimeError: memory access out of bounds']), /ran out of memory or stopped/);
  assert.match(engineMessage(['[mov @ 0x1] moov atom not found']), /damaged/);
});

const ass = `[Script Info]
PlayResX: 640
PlayResY: 360

[V4+ Styles]
Format: Name, Fontname, Fontsize, Alignment
Style: Default,Arial,20,2
Style: Sign,Comic Sans MS,30,8

[Events]
Format: Layer, Start, End, Style, Text
Dialogue: 0,0:00:01.00,0:00:02.50,Sign,{\\fnImpact\\b1}One, two\\Nthree
Dialogue: 0,0:00:02.00,0:01:00.00,Default,字幕
`;
test('LK-122 subtitles are read and get the font that the engine has', () => {
  const parsed = readAss(ass);
  assert.deepEqual(parsed.cues.map(({ start, end, style, text }) => [start, end, style, text]), [[1, 2.5, 'Sign', 'One, two\nthree'], [2, 60, 'Default', '字幕']]);
  assert.deepEqual(parsed.size, { width: 640, height: 360 });
  const own = withOwnFont(parsed).join('\n');
  assert.match(own, /Style: Default,Noto Sans,27.2,2\nStyle: Sign,Noto Sans,40.8,8/);
  assert.match(own, /\{\\fnNoto Sans\\b1\}One, two\\Nthree/);
  assert.doesNotMatch(own, /Arial|Impact|Comic/);
  assert.deepEqual(cueSpans(parsed.cues).map(({ from, to, cues }) => [from, to, cues.length]), [[0, 1, 0], [1, 2, 1], [2, 2.5, 2], [2.5, 60, 1]]);
});
test('LK-122 outlines are in pixels or in the units of the file, as the engine takes them', () => {
  const styles = 'Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding';
  const events = 'Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text';
  const styled = (header, first = `Format: ${styles}`, second = `Format: ${events}`) => readAss(`[Script Info]\n${header}\n[V4+ Styles]\n${first}\nStyle: Default,Arial,20\n[Events]\n${second}\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Text, more\n`);
  // Measured with the bundled engine: with the usual columns the header line decides, other columns stand for "yes".
  for (const [value, expected] of [['yes', true], ['YES', true], ['1', true], ['no', false], ['0', false], ['true', false]]) assert.equal(styled('ScaledBorderAndShadow: ' + value).scaledBorder, expected, value);
  assert.equal(styled('').scaledBorder, false);
  assert.equal(styled('', `Format: ${styles.toLowerCase()}`, `Format:${events.replaceAll(' ', '')}`).scaledBorder, false);
  assert.equal(readAss(ass).scaledBorder, true);
  assert.equal(readAss(ass.replace('PlayResX', 'ScaledBorderAndShadow: no\nPlayResX')).scaledBorder, false);
  // Columns in lower case, or none at all.
  for (const parsed of [styled('', `Format: ${styles.toLowerCase()}`, `Format: ${events.toLowerCase()}`), styled('', '', '')]) {
    assert.deepEqual(parsed.cues.map(({ start, end, style, text }) => [start, end, style, text]), [[1, 2, 'Default', 'Text, more']]);
    assert.equal(parsed.styles.get('Default').Fontsize, '20');
  }
});
test('LK-122 colours of SSA files are decimal numbers', () => {
  const [[piece]] = cueLines('x', { PrimaryColour: '65280', TertiaryColour: '16711680', BackColour: '255', legacy: true });
  assert.deepEqual([piece.fill, piece.stroke], ['rgba(0,255,0,1)', 'rgba(255,0,0,1)']);
});
test('LK-122 styling inside a cue is kept when the browser draws it', () => {
  const looks = (raw, style, styles) => cueLines(raw, style, styles).map((line) => line.map(({ text, bold, italic, underline, strike, size, fill }) => [text, [bold && 'b', italic && 'i', underline && 'u', strike && 's'].filter(Boolean).join(''), size, fill]));
  const white = 'rgba(255,255,255,1)', style = { Fontsize: '16', PrimaryColour: '&Hffffff', Bold: '0', Italic: '0' };
  assert.deepEqual(looks('{\\c&H00FFFF&}Yellow{\\c} line', style), [[['Yellow', '', 16, 'rgba(255,255,0,1)'], [' line', '', 16, white]]]);
  assert.deepEqual(looks('plain {\\i1}slanted{\\i0} end\\N{\\b1}{\\u1}x{\\s1\\fs24}y', style), [[['plain ', '', 16, white], ['slanted', 'i', 16, white], [' end', '', 16, white]], [['x', 'bu', 16, white], ['y', 'bus', 24, white]]]);
  // Other tags that begin with the same letters, animations and a return to the style.
  assert.deepEqual(looks('{\\bord3\\blur2\\shad1\\clip(0,0,9,9)\\fscx90\\t(0,99,\\fs40)}a{\\b700}b{\\r}c{\\rSign}d', style, new Map([['Sign', { Fontsize: '30', Bold: '-1' }]])), [[['a', '', 16, white], ['b', 'b', 16, white], ['c', '', 16, white], ['d', 'b', 30, '#fff']]]);
});
test('words that are wider than the picture get places to break, whatever styles are inside', () => {
  // Every sign is as wide as its font size, times its stretch, plus the spacing.
  const widthOf = (text, look) => text.replace(/[\p{M}\p{Cf}]/gu, '').length * look.size * look.stretch + look.spacing;
  const broken = (raw, most = 100, style = { Fontsize: '10' }) => breakLongWords(raw, { style, most, widthOf });
  assert.equal(broken('abcdefghijklmnopqrstuvwxyz'), 'abcdefghij\\Nklmnopqrst\\Nuvwxyz');
  // Text that fits stays exactly as it is, and only the long word is changed.
  for (const raw of ['ten signs. and more of them', 'one\\Ntwo\\nthree\\hfour', '{\\i1}ab{\\i0}cd \\{ef\\}', '{\\p1}m 0 0 l 1000 0 1000 1000{\\p0}']) assert.equal(broken(raw), raw);
  assert.equal(broken('see abcdefghijkl now'), 'see abcdefghij\\Nkl now');
  // It breaks between its parts, if they fit.
  assert.equal(broken('abcdef/ghijkl/mn'), 'abcdef/\\Nghijkl/mn');
  // Letters stay with their marks, and invisible signs with the one before them.
  assert.equal(broken('e\u0301'.repeat(12)), 'e\u0301'.repeat(10) + '\\N' + 'e\u0301'.repeat(2));
  assert.equal(broken('\\\u2060'.repeat(12)), '\\\u2060'.repeat(10) + '\\N' + '\\\u2060'.repeat(2));
  assert.equal(broken('\\{'.repeat(12)), '\\{'.repeat(10) + '\\N' + '\\{'.repeat(2));
  // Styles count for the letters behind them, and stay there.
  assert.equal(broken('abcd{\\fs20}efghi{\\r}jk'), 'abcd{\\fs20}efg\\Nhi{\\r}jk');
  assert.equal(broken('{\\fscx50}' + 'a'.repeat(21)), '{\\fscx50}' + 'a'.repeat(20) + '\\Na');
  assert.equal(broken('{\\fsp10}abcdef'), '{\\fsp10}abcde\\Nf');
  assert.equal(broken('abcdef', 100, { Fontsize: '10', ScaleX: '200' }), 'abcde\\Nf');
  // The same without Intl.Segmenter, where only signs are known.
  const { Segmenter } = Intl;
  try { delete Intl.Segmenter; assert.equal(broken('see abcdefghijkl now'), 'see abcdefghij\\Nkl now'); }
  finally { Intl.Segmenter = Segmenter; }
});
test('LK-122 pieces of a line keep their order in both directions of writing', () => {
  const seen = (...texts) => inOrder(texts.map((text) => ({ text }))).map(({ text }) => text);
  assert.deepEqual(seen('one ', 'two'), ['one', ' ', 'two']);
  assert.deepEqual(seen('one ', 'א ', 'ב', ' two'), ['one', ' ', 'ב', ' ', 'א', ' ', 'two']);
  assert.deepEqual(seen('א ', 'one ', 'two', ' ב'), ['ב', ' ', 'one', ' ', 'two', ' ', 'א']);
  // A mark sets the direction of the line and not that of the words behind it.
  assert.deepEqual(seen('\u200fone ', 'two'), ['\u200fone', ' ', 'two']);
  assert.deepEqual(seen('\u200fone ', 'א'), ['א', ' ', '\u200fone']);
  assert.deepEqual(seen('\u200eא ', 'one'), ['\u200eא', ' ', 'one']);
});
test('LK-122 subtitle text is read in the usual encodings', () => {
  assert.equal(subtitleText(new TextEncoder().encode('Żółć')), 'Żółć');
  assert.equal(subtitleText(Uint8Array.of(0x63, 0x61, 0x66, 0xe9)), 'café');
  assert.equal(subtitleText(Uint8Array.of(0xff, 0xfe, 0x57, 0x5b)), '字');
});

test('a video in AV1 is named as such, and only when it was to be decoded', () => {
  const seen = ["[av1 @ 0xdf6510] Your platform doesn't suppport hardware accelerated AV1 decoding.", '  Stream #0:0[0x1](und): Video: av1 (Main) (av01 / 0x31307661), none(tv, progressive), 640x360'];
  const lost = 'Error while decoding stream #0:0: Invalid data found when processing input';
  for (const line of ['  Stream #0:0 -> #0:0 (av1 (native) -> h264 (libx264))', '  Stream #1:0 (av1) -> scale:default']) {
    assert.match(engineMessage([...seen, line, lost]), /holds AV1 video, which cannot be decoded here\. This does not mean that the file is damaged\./);
  }
  assert.equal(engineMessage([...seen, '  Stream #0:0 -> #0:0 (copy)', 'Conversion failed because the disk is full']), 'The media engine could not finish: Conversion failed because the disk is full');
  assert.match(engineMessage(['  Stream #0:0 -> #0:0 (h264 (native) -> h264 (libx264))', lost]), /damaged or not in a format/);
});
test('the pixels keep their shape when a video becomes smaller, also when it is turned', () => {
  const turned = { side_data_list: [{ rotation: -90 }] };
  assert.equal(samePixels({ sample_aspect_ratio: '64:45' }), 'setsar=64/45');
  assert.equal(samePixels({ sample_aspect_ratio: '64:45', ...turned }), 'setsar=45/64');
  for (const sample_aspect_ratio of [undefined, '0:1', '1:1']) assert.equal(samePixels({ sample_aspect_ratio }), 'setsar=1/1');
  // The stored width is what the shape of the pixels changes, also when the picture is stored square.
  const size = (width, height, sample_aspect_ratio, more) => { const shown = playedSize({ width, height, sample_aspect_ratio, ...more }); return [shown.width, shown.height].join(); };
  assert.deepEqual([size(720, 576, '64:45'), size(720, 576, '64:45', turned), size(480, 480, '4:3'), size(480, 480, '4:3', turned), size(640, 360)], ['1024,576', '576,1024', '640,480', '480,640', '640,360']);
});
test('tags of Ogg files are taken from the track', () => {
  const of = (format_name) => ({ format: { format_name }, streams: [{ codec_type: 'audio' }] });
  assert.deepEqual(tagArgs(of('ogg'), 'audio'), ['-map_metadata', '0:s:a:0']);
  assert.deepEqual(tagArgs(of('ogg'), 'video'), []);
  assert.deepEqual(tagArgs(of('mp3'), 'audio'), []);
});
test('parts of a list of cues are the same as when every cue is looked at for each part', () => {
  let seed = 7;
  const random = (most) => (seed = (seed * 48271) % 2147483647) % most;
  const cues = Array.from({ length: 200 }, (_, id) => { const start = random(300); return { id, start, end: start + random(12) }; });
  const spans = cueSpans(cues);
  assert.ok(spans.some((span) => span.cues.length > 2));
  for (const { from, to, cues: shown } of spans) assert.deepEqual(shown.map(({ id }) => id), cues.filter((cue) => cue.end > cue.start && cue.start <= from && cue.end > from).map(({ id }) => id), `${from} to ${to}`);
});
const timed = (source, name) => readSubtitles(source, name).cues.map((cue) => [cue.start / 1000, cue.end / 1000, cue.raw ?? cue.text]);
test('subtitles that overlap become one text for the common time', () => {
  const srt = (cues) => cues.map(([from, to, text], i) => `${i + 1}\n00:00:0${from},000 --> 00:00:0${to},000\n${text}\n`).join('\n');
  const speakers = srt([[1, 5, 'Anna: Where are you?'], [3, 6, 'Ben: Over here!'], [7, 9, 'Left sign'], [7, 9, 'Right sign']]);
  assert.deepEqual(timed(joinOverlaps(speakers)), [[1, 3, 'Anna: Where are you?'], [3, 5, 'Anna: Where are you?\nBen: Over here!'], [5, 6, 'Ben: Over here!'], [7, 9, 'Left sign\nRight sign']]);
  // Text at the top comes first, and an open tag ends with its text.
  assert.deepEqual(timed(joinOverlaps(srt([[1, 3, '<font color="red"><i>Low</i> red'], [1, 3, '{\\an8}High']]))), [[1, 3, '{\\an8}High\n<font color="red"><i>Low</i> red</font>']]);
  const apart = srt([[1, 3, '<i>One'], [3, 4, 'Two']]);
  assert.equal(joinOverlaps(apart), apart);
});
test('a cue that is twice in an SRT file counts once, as in the media engine', () => {
  const srt = (cues) => cues.map(([from, to, text], i) => `${i + 1}\n00:00:0${from},000 --> 00:00:0${to},000\n${text}\n`).join('\n');
  const twice = srt([[1, 3, 'Hello there'], [1, 3, 'Hello there'], [4, 5, 'Next']]);
  assert.equal(joinOverlaps(twice), twice);
  assert.deepEqual(timed(joinOverlaps(srt([[1, 3, 'Hello there'], [2, 5, 'Next'], [1, 3, 'Hello there']]))), [[1, 2, 'Hello there'], [2, 3, 'Hello there\nNext'], [3, 5, 'Next']]);
  // With other times it is another cue.
  assert.deepEqual(timed(joinOverlaps(srt([[1, 3, 'Yes'], [2, 4, 'Yes']]))), [[1, 2, 'Yes'], [2, 3, 'Yes\nYes'], [3, 4, 'Yes']]);
});
test('styled subtitles that overlap keep their looks, and drawings and copies of a sign are left out', () => {
  const head = '[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, Alignment\nStyle: Default,Arial,20,2\nStyle: Sign,Arial,20,8\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n';
  const line = (from, to, style, text) => `Dialogue: 0,0:00:0${from}.00,0:00:0${to}.00,${style},,0,0,0,,${text}\n`;
  const joined = joinOverlaps(head + line(1, 4, 'Default', '{\\i1}Hello, you') + line(2, 3, 'Sign', '{\\bord3}EXIT') + line(2, 3, 'Sign', '{\\bord0}EXIT') + line(2, 3, 'Sign', '{\\p1}m 0 0 l 9 9{\\p0}'), '.ass');
  assert.ok(joined.startsWith(head));
  assert.deepEqual(timed(joined, '.ass'), [[1, 2, '{\\i1}Hello, you'], [2, 3, '{\\bord3}EXIT\\N{\\b0\\i0\\u0\\rDefault}{\\i1}Hello, you'], [3, 4, '{\\i1}Hello, you']]);
  assert.deepEqual(readSubtitles(joined, '.ass').cues.map(({ style }) => style), ['Default', 'Sign', 'Default']);
  assert.deepEqual(timed(joinOverlaps(head + line(1, 2, 'Default', '{\\p1}m 0 0 l 9 9{\\p0}After') + line(3, 4, 'Default', 'Next'), '.ass'), '.ass'), [[1, 2, '{\\p1}{\\p0}After'], [3, 4, 'Next']]);
  // A file of drawings alone has no text to show.
  const signs = head + line(1, 2, 'Default', '{\\p1}m 0 0 l 9 9{\\p0}') + line(3, 4, 'Default', '');
  assert.deepEqual([joinOverlaps(signs, '.ass').includes('m 0 0'), timed(joinOverlaps(signs, '.ass'), '.ass')], [false, []]);
  const mixed = head + line(1, 2, 'Default', '{\\p1}m 0 0 l 9 9{\\p0}') + line(2, 3, 'Sign', '{\\p1}m 0 0 l 9 9{\\p0}Exit, now') + line(3, 4, 'Default', 'Next');
  assert.equal(leaveOutDrawings(mixed), head + line(2, 3, 'Sign', '{\\p1}{\\p0}Exit, now') + line(3, 4, 'Default', 'Next'));
  assert.deepEqual([signs, signs + line(4, 5, 'Default', 'Text'), head + line(1, 2, 'Default', '')].map((source) => onlyDrawings(source, '.ass')), [true, false, false]);
});
test('Video Stabilizer offers only sizes that the filter takes, and older values become the nearest one', () => {
  const [, block] = tools.deshake.fields;
  assert.deepEqual([block.id, block.type, block.options, block.value], ['block', 'select', ['16', '32', '48', '64'], '16']);
  for (const [old, now] of [[8, '16'], [16, '16'], [20, '16'], ['45', '48'], [64, '64'], ['', '16']]) assert.deepEqual(tools.deshake.upgrade({ block: old, other: 1 }), { block: now, other: 1 });
  assert.deepEqual(tools.deshake.upgrade({}), {});
});
test('the settings of a WebVTT cue give its place and margins in the burned picture', () => {
  const place = (settings, text = 'Hello') => { const [{ align, margins } = {}] = vttPlaces([{ settings, text }]).values(); return align && [align, ...margins].join(' '); };
  const cases = {
    '': undefined, 'align:center': undefined, 'align:middle region:a': undefined, 'line:auto': undefined, 'line:0 vertical:rl': undefined, 'position:150%': undefined,
    'line:0': '8 0 0 0', 'line:0%': '8 0 0 0', 'line:-1': '2 0 0 0', 'line:100%': '2 0 0 0', 'line:90%': '2 0 0 0', 'line:3': '8 0 0 65', 'line:50%': '8 0 0 144', 'line:50%,center': '8 0 0 133', 'line:-3': '2 0 0 54',
    'align:start': '1 0 0 0', 'align:right': '3 0 0 0', 'position:10% align:left': '1 38 0 0', 'line:0 position:80% align:end': '9 0 77 0', 'position:20%': '2 0 230 0', 'position:60% align:start size:30%': '1 230 38 0',
    'position:80%,line-right align:center': '2 0 77 0', 'position:0%': '2 0 307 0',
  };
  for (const [settings, expected] of Object.entries(cases)) assert.equal(place(settings), expected, settings);
  // The start of a line in Arabic or Hebrew is on the right, and a text of two lines begins higher.
  assert.equal(place('align:start', 'שלום'), '3 0 0 0');
  assert.equal(place('line:-3', 'One\ntwo'), '2 0 0 32');
  // Tags and entities say nothing about the direction, the letters behind them do.
  for (const text of ['<i>שלום</i>', '<v Dan>שלום', '&nbsp;<c.big>שלום</c>']) assert.equal(place('align:start', text), '3 0 0 0', text);
  assert.equal(place('align:start', '<lang he>Hello</lang>'), '1 0 0 0');
  // Marks for the direction count as letters, by name, by number and as they are.
  for (const text of ['&lrm;سلام', '&lrm;<b>سلام</b>', '\u200eسلام', '&#8206;سلام', '... &#x200E;سلام']) assert.equal(place('align:start', text), '1 0 0 0', text);
  for (const text of ['&rlm;Hello!', '<i>&rlm;</i>Hello', '\u200fHello', '&#8207;Hello']) assert.equal(place('align:start', text), '3 0 0 0', text);
  assert.equal(place('align:start', 'Hello &rlm;سلام'), '1 0 0 0');
});
test('WebVTT cues that are shown together keep their order from top to bottom and leave room for each other', () => {
  // Each cue as [settings, text, start, end], and the result as the text with its place and margin, in the order of drawing.
  const placed = (...cues) => Array.from(vttPlaces(cues.map(([settings, text, start = 0, end = 9]) => ({ settings, text, start, end }))), ([{ text }, place]) => text + (place ? ` ${place.align} ${place.margins[2]}` : '')).join(', ');
  // The one at the edge is drawn first, because the engine moves the later one away.
  assert.equal(placed(['line:84.66%', 'A'], ['line:90%', 'B']), 'B 2 0, A 2 35');
  assert.equal(placed(['line:-2', 'A'], ['line:-1', 'B']), 'B 2 0, A 2 35');
  assert.equal(placed(['line:1', 'B'], ['line:0', 'A']), 'A 8 0, B 8 35');
  assert.equal(placed(['line:40%', 'A'], ['line:46%', 'B']), 'A 8 108, B 8 132');
  // Also beside one without settings, when one begins later, and when one would grow down and the other up.
  assert.equal(placed(['line:-2', 'A'], ['', 'B']), 'B, A 2 35');
  assert.equal(placed(['line:84.66%', 'A', 0, 5], ['line:90%', 'B', 2, 9]), 'A 2 35, B 2 0');
  assert.equal(placed(['line:70%', 'A'], ['line:78%', 'B']), 'B 2 42, A 2 66');
  // Nothing moves for cues at other times, on other sides, or with the same place, of which the first stays at the edge.
  assert.equal(placed(['line:84.66%', 'A', 0, 2], ['line:90%', 'B', 2, 9]), 'A 2 22, B 2 0');
  assert.equal(placed(['line:50% align:left position:5%', 'A'], ['line:52% align:right position:95%', 'B']), 'A 7 144, B 9 150');
  assert.equal(placed(['', 'A'], ['', 'B'], ['line:-1', 'C']), 'A, B, C 2 0');
});
test('rotation, frame rate and tags are read as people need them', () => {
  const turned = (rotation) => ({ side_data_list: [{}, { rotation }], width: 640, height: 360 });
  assert.deepEqual([turned(90), turned(-90), turned(-180), turned(270), turned(0), { tags: { rotate: '90' } }, {}].map(rotationOf), [90, -90, 180, -90, 0, -90, 0]);
  assert.deepEqual(pictureSize(turned(-90)), { width: 360, height: 640 });
  const rate = (avg, r = avg, more) => frameRateText({ codec_type: 'video', avg_frame_rate: avg, r_frame_rate: r, ...more });
  assert.deepEqual([rate('25/1'), rate('30000/1001'), rate('24000/1001'), rate('480/1'), rate('0/0'), rate('0/0', '1000/1'), rate('1000/1'), rate('25/1', '25/1', { disposition: { attached_pic: 1 } }), rate('0/0', '0/0', { codec_type: 'audio' })], ['25', '29.97', '23.976', '480', '', '', '', '', '']);
  const ogg = { format: { format_name: 'ogg' }, streams: [{ tags: { title: 'Song' } }, { tags: { title: 'Other', artist: 'Band' } }, { tags: { comment: 'Cover' }, disposition: { attached_pic: 1 } }] };
  assert.deepEqual(tagsOf(ogg), { title: 'Song', artist: 'Band' });
  assert.deepEqual(tagsOf({ format: { format_name: 'mp3', tags: { title: 'A' } }, streams: [{ tags: { language: 'und' } }] }), { title: 'A' });
  assert.deepEqual(tagsOf({ format: { format_name: 'wav' }, streams: [{}] }), {});
});
test('H.265 that is copied into MP4 gets the mark that players of Apple need', () => {
  const hevc = { codec_name: 'hevc', extradata_hash: 'MD5:1' };
  assert.deepEqual([hevcMark('MP4', hevc, 1), hevcMark('MKV', hevc), hevcMark('MP4', { codec_name: 'h264', extradata_hash: 'MD5:1' }), hevcMark('MP4', { codec_name: 'hevc' })], [['-tag:v:1', 'hvc1'], [], [], []]);
});
test('the Fourier transform agrees with its definition', () => {
  const real = Float64Array.from({ length: 16 }, (_, i) => Math.sin(i * i)), imaginary = Float64Array.from({ length: 16 }, (_, i) => Math.cos(3 * i));
  const expected = Array.from(real, (_, k) => real.reduce(([r, m], value, i) => {
    const angle = (-2 * Math.PI * i * k) / 16;
    return [r + value * Math.cos(angle) - imaginary[i] * Math.sin(angle), m + value * Math.sin(angle) + imaginary[i] * Math.cos(angle)];
  }, [0, 0]));
  fft(real, imaginary);
  expected.forEach(([r, m], k) => assert.ok(Math.hypot(real[k] - r, imaginary[k] - m) < 1e-12, `frequency ${k}`));
});
test('a spectrogram misses no short sound in a long recording', () => {
  const rate = 8000, n = 256, long = Float32Array.from({ length: rate * 60 }, (_, i) => 0.05 * Math.sin((2 * Math.PI * 500 * i) / rate));
  const strongest = (column) => column.indexOf(Math.max(...column));
  // Each lasts 20 ms, a fifth of a column, and is on another channel than the tone.
  for (const second of [0, 30.01, 30.05, 59.98]) {
    const right = new Float32Array(long.length);
    for (let i = 0; i < rate * 0.02; i++) right[Math.round(second * rate) + i] = 0.8 * Math.sin((2 * Math.PI * 2000 * i) / rate);
    const columns = [...spectrum([long, right], n, 600)], loud = columns.flatMap((column, x) => (Math.abs(strongest(column) - 64) < 2 ? [x] : []));
    assert.equal(columns.length, 600);
    assert.ok(loud.length >= 1 && loud.length <= 2 && Math.abs(loud[0] / 10 - second) < 0.2, `at ${second} s: columns ${loud}`);
    // The tone of the other channel is in every column, as strong as a window with a tone of 0.05 makes it.
    for (const column of columns) assert.ok(Math.abs(column[16] - (0.05 * n) / 4) < 0.1, String(column[16]));
  }
  // A recording shorter than one window.
  const [first, second] = spectrum([long.subarray(0, 100)], n, 2);
  assert.deepEqual(first, second);
  assert.equal(strongest(first), 16);
});
test('WAV output keeps the depth of lossless sound', () => {
  const track = (codec_name, sample_fmt, bits_per_raw_sample, bits_per_sample = 0) => ({ codec_name, sample_fmt, bits_per_raw_sample, bits_per_sample });
  const cases = [[track('pcm_s24le', 's32', '24', 24), 'pcm_s24le'], [track('flac', 's32', '24'), 'pcm_s24le'], [track('alac', 's32p', '24'), 'pcm_s24le'], [track('pcm_s32le', 's32', '32', 32), 'pcm_s32le'],
    [track('pcm_f32le', 'flt', undefined, 32), 'pcm_f32le'], [track('pcm_f64le', 'dbl', undefined, 64), 'pcm_f32le'], [track('pcm_u8', 'u8', undefined, 8), 'pcm_s16le'], [track('mp3', 'fltp'), 'pcm_s16le'], [track('aac', 'fltp'), 'pcm_s16le']];
  for (const [stream, codec] of cases) assert.equal(wavCodec([stream]), codec, stream.codec_name);
  assert.equal(wavCodec(cases.slice(0, 2).map(([stream]) => stream).concat(cases[6][0])), 'pcm_s24le');
  assert.deepEqual(audioArgs('WAV', { wav: 'pcm_s24le' }), ['-c:a:0', 'pcm_s24le']);
  assert.deepEqual(audioArgs('WAV'), ['-c:a:0', 'pcm_s16le']);
  assert.deepEqual(audioArgs('MP3', { wav: 'pcm_s24le' }), ['-c:a:0', 'libmp3lame']);
});
test('WAV files of 24 bits and of decimals are written exactly', async () => {
  const left = Float32Array.of(0, 0.5, -0.5, 1, -1, 1.5, 1 / 8388608), right = Float32Array.from(left, (value) => -value);
  const deep = new DataView(await wavBlob([left, right], 48000, 1, 0, 24).arrayBuffer());
  assert.equal(depthOf(new Uint8Array(deep.buffer)), 24);
  assert.deepEqual([4, 28, 40].map((at) => deep.getUint32(at, true)), [36 + 42, 288000, 42]);
  assert.deepEqual([20, 32, 34].map((at) => deep.getUint16(at, true)), [1, 6, 24]);
  const values = Array.from(left, (_, i) => deep.getUint16(44 + i * 6, true) + deep.getInt8(46 + i * 6) * 65536);
  assert.deepEqual(values, [0, 4194304, -4194304, 8388607, -8388608, 8388607, 1]);
  const decimals = new DataView(await wavBlob([left], 48000, 1, 0, 32).arrayBuffer());
  assert.equal(depthOf(new Uint8Array(decimals.buffer)), 32);
  assert.deepEqual([decimals.getUint16(20, true), decimals.getFloat32(44 + 5 * 4, true)], [3, 1.5]);
  // An odd number of bytes is filled up, which the length of the whole file includes.
  const odd = await wavBlob([left], 48000, 1, 0, 24).arrayBuffer();
  assert.deepEqual([odd.byteLength, new DataView(odd).getUint32(4, true), new DataView(odd).getUint32(40, true)], [66, 58, 21]);
  assert.equal(depthOf(new Uint8Array(await wavBlob([left], 48000).arrayBuffer())), 16);
});
test('MP4 files get a chapter in front of a first one that starts later', () => {
  const chapters = [{ start: 1, end: 4, tags: { title: 'A' } }, { start: 4, end: 9, tags: { title: 'B' } }], times = (list) => list.map(({ start, end, tags }) => [start, end, tags.title]);
  const { chapters: opened, note } = openChapters('MP4', chapters);
  assert.deepEqual(times(opened), [[0, 1, 'Start'], [1, 4, 'A'], [4, 9, 'B']]);
  assert.match(note, /^MP4 .*"Start"/);
  assert.deepEqual(times(openChapters('M4A', chapters, 0.5, 3).chapters), [[0.5, 1, 'Start'], [1, 4, 'A']]);
  // Other formats, a part that begins inside of a chapter or ends before the first one, a few hundredths, and no chapters.
  for (const args of [['MKV', chapters], ['MP3', chapters], ['MP4', chapters, 2], ['MP4', chapters, 0, 1], ['MP4', [{ start: 0.02, end: 4, tags: {} }]], ['MP4', []]]) assert.deepEqual(openChapters(...args), { chapters: args[1], note: '' });
});
test('the length that a file states', () => {
  const info = (format, ...streams) => ({ format, streams });
  const picture = { codec_type: 'video', tags: { DURATION: '00:00:10.000000000' } }, cues = { codec_type: 'subtitle', tags: { DURATION: '00:00:14.000000000' } };
  assert.equal(statedLength(info({ duration: '14.0' }, picture, cues)), 10);
  assert.equal(statedLength(info({ duration: '14.0' }, { codec_type: 'video' }, cues)), 0);
  assert.equal(statedLength(info({ duration: '7.5' }, { codec_type: 'audio' })), 7.5);
  assert.equal(statedLength(info({ format_name: 'matroska,webm', duration: '20', start_time: '10' }, { codec_type: 'video', tags: { DURATION: '00:00:20.0' } })), 10);
  const wav = (size) => { const view = new DataView(new ArrayBuffer(100)); [...'RIFF    WAVEfmt '].forEach((sign, i) => view.setUint8(i, sign.charCodeAt(0))); view.setUint32(16, 16, true); view.setUint32(28, 88200, true); [...'data'].forEach((sign, i) => view.setUint8(36 + i, sign.charCodeAt(0))); view.setUint32(40, size, true); return new Uint8Array(view.buffer); };
  assert.equal(headerLength(wav(441000)), 5);
  // Programs that cannot go back to the header write the largest size.
  assert.equal(headerLength(wav(0xffffffff)), 0);
  assert.equal(headerLength(new Uint8Array(80)), 0);
});
test('type and H.264 profile of a result', () => {
  assert.deepEqual([['mp4', true], ['m4a', false], ['mov', true], ['mkv', true], ['webm', false], ['mp3', false], ['nut', true]].map((args) => mediaType(...args)), ['video/mp4', 'audio/mp4', 'video/quicktime', 'video/x-matroska', 'audio/webm', 'audio/mpeg', 'application/octet-stream']);
  assert.equal(h264Name(Uint8Array.of(0x47, 0, 0, 0, 1, 9, 0xf0, 0, 0, 0, 1, 0x67, 0x64, 0, 0x1f, 0xac)), 'avc1.64001f');
  assert.equal(h264Name(Uint8Array.of(0, 0, 1, 9)), '');
});
