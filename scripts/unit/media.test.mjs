import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  audioArgs, canCopy, engineMessage, frameRate, needTrack, pictureArgs, pictureSize, pixelAspect, progressText, storedDuration, tracksOf, videoArgs,
} from '../../src/shared/media.js';
import { cueLines, cueSpans, inOrder, readAss, subtitleText, withOwnFont } from '../../src/shared/subtitles.js';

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
test('LK-122 pieces of a line keep their order in both directions of writing', () => {
  const seen = (...texts) => inOrder(texts.map((text) => ({ text }))).map(({ text }) => text);
  assert.deepEqual(seen('one ', 'two'), ['one', ' ', 'two']);
  assert.deepEqual(seen('one ', 'א ', 'ב', ' two'), ['one', ' ', 'ב', ' ', 'א', ' ', 'two']);
  assert.deepEqual(seen('א ', 'one ', 'two', ' ב'), ['ב', ' ', 'one', ' ', 'two', ' ', 'א']);
});
test('LK-122 subtitle text is read in the usual encodings', () => {
  assert.equal(subtitleText(new TextEncoder().encode('Żółć')), 'Żółć');
  assert.equal(subtitleText(Uint8Array.of(0x63, 0x61, 0x66, 0xe9)), 'café');
  assert.equal(subtitleText(Uint8Array.of(0xff, 0xfe, 0x57, 0x5b)), '字');
});
