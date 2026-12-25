import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { hasSound } from '../../src/shared/sound-tracks.js';
import { areaInFile, areaOnScreen, clipLength, frameSize, placeInFrame, shownSize, soundLevel, textPixels, timelineGraph, timelineLength, videoStyle } from '../../src/shared/timeline.js';

const clip = (more) => ({ name: 'a.mp4', duration: 4, w: 640, h: 480, trimStart: 0, trimEnd: 4, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, mute: false, rot: 0, flipH: false, flipV: false, crop: null, text: null, ...more });
const info = (channels = 2) => ({ streams: [{ index: 0, codec_type: 'video', width: 640, height: 480 }, ...(channels ? [{ index: 1, codec_type: 'audio', channels }] : [])] });
const part = (more, sound) => ({ clip: clip(more), name: 'a.mp4', info: info(sound) });
const frame = { w: 640, h: 480 };
const rounded = (area) => Object.values(area).map((value) => Number(value.toFixed(4)));

test('LK-103 the sound runs at the speed of the picture from 0.1 to 4', () => {
  for (const speed of [0.1, 0.25, 0.4, 0.5, 0.75, 1, 1.5, 2, 3, 4]) {
    const graph = timelineGraph([part({ speed })], frame).filters.join(';');
    const steps = [...graph.matchAll(/atempo=([\d.]+)/g)].map((match) => Number(match[1]));
    assert.ok(steps.every((step) => step >= 0.5 && step <= 2), `${speed}: ${steps}`);
    assert.ok(Math.abs(steps.reduce((product, step) => product * step, 1) - speed) < 1e-4, `${speed}: ${steps}`);
    assert.match(graph, new RegExp(`\\(PTS\\)/${speed}\\+.*min\\(PTS,0\\)/${speed}-2000\\)'`));
    // Both end with the same frame.
    const [length] = graph.match(/atrim=end=[\d.]+/);
    assert.equal(Number(length.slice(10)), Number(graph.match(/trim=start=0:end=([\d.]+)/)[1]));
  }
});
test('LK-105 a graph without sound has no sound output, and one without a picture no picture', () => {
  const quiet = timelineGraph([part(), part()], frame, { sound: false }).filters;
  assert.match(quiet.at(-1), /^\[v0\]\[v1\]concat=n=2:v=1:a=0\[picture\]$/);
  assert.ok(!quiet.some((filter) => /\[a\d\]|\[sound\]/.test(filter)));
  const heard = timelineGraph([part()], frame, { picture: false }).filters;
  assert.match(heard.at(-1), /^\[a0\]concat=n=1:v=0:a=1\[sound\]$/);
  // A clip without sound in the file is silent, not an error.
  assert.match(timelineGraph([part({}, 0)], frame).filters.join(), /anullsrc/);
  assert.throws(() => timelineGraph([{ ...part(), info: { streams: info().streams.slice(1) } }], frame), /"a\.mp4" has no picture/);
});
test('LK-441 an area on the screen and in the file fit together for every flip and rotation', () => {
  const area = { x: 0.5, y: 0, w: 0.4, h: 0.3 };
  assert.deepEqual(rounded(areaInFile(clip({ flipH: true }), area)), [0.1, 0, 0.4, 0.3]);
  // Turned to the right, the left side of the file is at the top of the screen.
  assert.deepEqual(rounded(areaInFile(clip({ rot: 90 }), area)), [0, 0.1, 0.3, 0.4]);
  for (const rot of [0, 90, 180, 270]) for (const flipH of [false, true]) for (const flipV of [false, true]) {
    const own = clip({ rot, flipH, flipV });
    assert.deepEqual(rounded(areaOnScreen(own, areaInFile(own, area))), rounded(area));
  }
});
test('LK-446 flips come before the rotation, for the preview and for the export', () => {
  const own = { rot: 90, flipH: true, crop: { x: 0, y: 0, w: 0.5, h: 0.5 } };
  assert.match(timelineGraph([part(own)], frame).filters[0], /crop=iw\*0\.5:ih\*0\.5:iw\*0:ih\*0,hflip,transpose=1/);
  assert.match(videoStyle(clip(own), frame).transform, /rotate\(90deg\) scale\(-1, 1\) translate\(25%, 25%\)$/);
  assert.match(timelineGraph([part({ rot: 180, flipH: true })], frame).filters[0], /,hflip,hflip,vflip,/);
});
test('LK-443 the letters have the same share of every frame', () => {
  for (const [w, h] of [[320, 180], [1280, 720], [3840, 2160], [720, 1280]]) assert.equal(textPixels({ size: 72 }, { w, h }) / Math.min(w, h), 0.1);
});
test('LK-444 clips of one file name the same input, each from its own start', () => {
  const { inputs } = timelineGraph([part({ trimEnd: 1 }), part({ trimStart: 3 })], frame);
  assert.deepEqual(inputs, ['-i', 'a.mp4', '-noaccurate_seek', '-ss', '3', '-i', 'a.mp4']);
});
test('LK-448 LK-829 the size of the export follows the shape of the project and the first clip', () => {
  const small = [clip({ w: 320, h: 240 })];
  assert.deepEqual(frameSize([], { aspect: 21 / 9, height: 1080 }), { w: 2520, h: 1080 });
  assert.deepEqual(frameSize(small, { aspect: 1, height: 'orig' }), { w: 240, h: 240 });
  assert.deepEqual(frameSize(small), { w: 320, h: 240 });
  assert.deepEqual(frameSize([clip({ w: 320, h: 240, rot: 90 })], { height: '480' }), { w: 480, h: 640 });
  // 1080p means the shorter side, also for a frame that stands upright.
  assert.deepEqual(frameSize([], { aspect: 9 / 16, height: 1080 }), { w: 1080, h: 1920 });
  assert.deepEqual(frameSize([clip({ crop: { x: 0, y: 0, w: 0.5, h: 0.25 } })]), { w: 320, h: 120 });
  // An encoder cannot take more, and every size is even.
  for (const size of [frameSize([], { aspect: 32, height: 2160 }), frameSize([clip({ w: 641, h: 361 })])]) assert.ok(size.w <= 8192 && size.w % 2 === 0 && size.h % 2 === 0, JSON.stringify(size));
});
test('every picture lies inside the frame, centred and with its shape', () => {
  for (const [w, h] of [[640, 480], [720, 1280], [1920, 1080], [101, 77]]) for (const size of [{ w: 640, h: 360 }, { w: 270, h: 480 }, { w: 2520, h: 1080 }]) {
    const place = placeInFrame(clip({ w, h }), size);
    assert.ok(place.x >= 0 && place.y >= 0 && place.x + place.w <= size.w && place.y + place.h <= size.h);
    assert.ok(place.w >= size.w - 1 || place.h >= size.h - 1);
    assert.ok(Math.abs(place.w / place.h - w / h) < 0.03 * w / h, `${w}x${h} as ${place.w}x${place.h}`);
    assert.ok(Object.values(place).every((value) => value % 2 === 0));
  }
  assert.deepEqual(shownSize(clip({ rot: 270 })), { w: 480, h: 640 });
});
test('LK-822 lengths count the speed and are whole frames', () => {
  const clips = [clip({ speed: 2 }), clip({ speed: 0.5, trimStart: 1, trimEnd: 2 })];
  assert.deepEqual(clips.map((own) => clipLength(own)), [2, 2]);
  assert.equal(timelineLength(clips), 4);
  assert.equal(clipLength(clip({ trimEnd: 1.01 })), 1);
});
test('fades and the volume give one level for the preview and the export', () => {
  const own = clip({ volume: 2, fadeIn: 1, fadeOut: 1, speed: 2 });
  assert.deepEqual([0, 0.5, 1, 2, 3, 4].map((at) => soundLevel(own, at)), [0, 0.5, 1, 2, 1, 0]);
  assert.match(timelineGraph([part(own)], frame).filters[1], /volume=2,afade=t=in:d=1,afade=t=out:st=1:d=1,/);
  assert.match(timelineGraph([part({ mute: true })], frame).filters[1], /^anullsrc/);
});
test('LK-827 the speed is applied before frames are dropped', () => {
  const [picture] = timelineGraph([part({ speed: 0.5 })], frame).filters;
  assert.ok(picture.indexOf('setpts=') < picture.indexOf('fps='));
});
test('mono sound keeps its level', () => {
  assert.match(timelineGraph([part({}, 1)], frame).filters[1], /pan=stereo\|c0=c0\|c1=c0/);
  assert.doesNotMatch(timelineGraph([part({}, 2)], frame).filters[1], /pan=/);
});
test('LK-105 Video Studio asks the shared graph for its filters', async () => {
  const source = await readFile(new URL('../../src/suite-video.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /atempo|concat=|transpose=|setpts=PTS\//);
});

// ---- Which files have sound
const text = (value) => [...value].map((letter) => letter.charCodeAt(0));
const long = (value) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const box = (name, ...content) => { const body = content.flat(); return [...long(body.length + 8), ...text(name), ...body]; };
const track = (kind) => box('trak', box('mdia', box('hdlr', long(0), long(0), text(kind), long(0))));
const file = (...content) => new Blob([new Uint8Array(content.flat())]);
test('LK-828 the tracks of MP4 and MOV files say whether there is sound', async () => {
  const start = box('ftyp', text('isom'));
  assert.equal(await hasSound(file(start, box('moov', track('vide'), track('soun')))), true);
  assert.equal(await hasSound(file(start, box('moov', track('vide')))), false);
  // The list of tracks can be behind the pictures, which can need a length of 8 bytes.
  const media = [...long(1), ...text('mdat'), ...long(0), ...long(16 + 100), ...Array(100).fill(7)];
  assert.equal(await hasSound(file(start, media, box('moov', track('soun'), track('vide')))), true);
  // Damaged, cut off or something else: not known.
  assert.equal(await hasSound(file(start, media)), undefined);
  assert.equal(await hasSound(file(start, long(3), text('moov'))), undefined);
  assert.equal(await hasSound(file(text('RIFF....AVI '))), undefined);
  assert.equal(await hasSound(new Blob([])), undefined);
});
test('LK-828 the tracks of MKV and WebM files say whether there is sound', async () => {
  const entry = (kind) => [0xae, 0x83, 0x83, 0x81, kind];
  const list = (...entries) => { const body = entries.flat(); return [0x16, 0x54, 0xae, 0x6b, 0x80 | body.length, ...body]; };
  const head = [0x1a, 0x45, 0xdf, 0xa3, 0x80];
  // The length of the segment is not known in a recording, and takes 8 bytes in other files.
  for (const length of [[0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], [0x01, 0, 0, 0, 0, 0, 0, 0x40], [0xff]]) {
    const segment = [0x18, 0x53, 0x80, 0x67, ...length];
    assert.equal(await hasSound(file(head, segment, list(entry(1), entry(2)))), true);
    assert.equal(await hasSound(file(head, segment, list(entry(1)))), false);
  }
  assert.equal(await hasSound(file(head)), undefined);
});
