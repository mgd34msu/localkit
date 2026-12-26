// Films: what is there of a file that was cut off, the colors that a film gets, and films that state their matrix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BT709, colorsFor, colorsOf, correction, intoColors, keepColors, pictureColors, sharedColors, trackIn } from '../../src/shared/film-colors.js';
import { pictureTimes } from '../../src/shared/picture-times.js';
import { filmToShow, stateMatrix, webmTrack } from '../../src/shared/stated-film.js';
import { timelineGraph } from '../../src/shared/timeline.js';

const folder = mkdtempSync(join(tmpdir(), 'localkit-limits-films-'));
test.after(() => rmSync(folder, { recursive: true, force: true }));
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
const film = (name, ...how) => { const path = join(folder, name); ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=4', '-f', 'lavfi', '-i', 'sine=d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', ...how, path); return path; };
const blob = (path, share = 1) => { const bytes = readFileSync(path); return new Blob([bytes.subarray(0, bytes.length * share)]); };

test('an MP4 or MOV that was cut off tells until when it has pictures and sound', async () => {
  for (const how of [['-movflags', '+faststart'], ['-g', '10', '-movflags', '+frag_keyframe+empty_moov'], ['-g', '10', '-movflags', '+frag_keyframe+empty_moov+default_base_moof']]) {
    const path = film('cut.mp4', ...how), whole = await pictureTimes(blob(path));
    assert.equal(whole.isCut, false);
    assert.equal(whole.last, undefined);
    let before = 0;
    for (const share of [0.3, 0.6, 0.9]) {
      const part = await pictureTimes(blob(path, share));
      assert.equal(part.isCut, true, `${how} ${share}`);
      assert.ok(part.last > before && Math.abs(part.last - share * 4) < 0.7, `${how} ${share}: ${part.last}`);
      before = part.last;
    }
  }
});

test('a film for the preview states its matrix and begins at once, and keeps its pictures and sound', async () => {
  const look = (path) => [ffmpeg('-i', path, '-f', 'framemd5', '-').toString().replace(/^#.*\n/gm, ''), JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=color_space,width,height,sample_aspect_ratio,has_b_frames,start_time', '-of', 'json', path])).streams[0]];
  const small = film('plain.mp4'), parts = ['-movflags', '+frag_keyframe+empty_moov+default_base_moof'];
  for (const how of [[], ['-movflags', '+faststart', '-profile:v', 'baseline'], ['-preset', 'medium', '-vf', 'scale=162:92,setsar=4/3'], ['-x264-params', 'cqm=jvt'], parts, ['-bsf:v', 'h264_metadata=colour_primaries=2:transfer_characteristics=2:matrix_coefficients=2']]) {
    const path = film('any.mp4', ...how), { film: made, isRight } = await filmToShow(blob(path), { from: 0 }), other = join(folder, 'stated.mp4');
    writeFileSync(other, Buffer.from(await made.arrayBuffer()));
    const [pictures, track] = look(path), [same, stated] = look(other);
    assert.equal(same, pictures, String(how));
    assert.equal(isRight, true);
    assert.deepEqual(stated, { ...track, color_space: 'smpte170m' });
    // It has one now.
    assert.deepEqual(await filmToShow(new Blob([readFileSync(other)]), { from: 0 }), { film: null, isRight: true, track: undefined });
  }
  assert.deepEqual(await filmToShow(blob(small), { from: 577 }), { film: null, isRight: true, track: undefined }, 'the browser is right about this height');
  assert.equal(await filmToShow(blob(small), { from: 720 }), null);
  assert.deepEqual(await filmToShow(blob(film('repeated.mp4', '-x264-params', 'repeat-headers=1')), { from: 0 }), { film: null, isRight: false, track: { codec_name: 'h264', pix_fmt: 'yuv420p', height: 90 } }, 'the description is repeated before the pictures');
  assert.equal(await filmToShow(new Blob(['no film at all']), { from: 0 }), null);
  const later = join(folder, 'later.mp4'), earlier = join(folder, 'earlier.mp4');
  ffmpeg('-copyts', '-i', small, '-c', 'copy', '-output_ts_offset', '10', later);
  const { film: made } = await filmToShow(blob(later), { from: 0, fromStart: true });
  writeFileSync(earlier, Buffer.from(await made.arrayBuffer()));
  const [before, after] = [await pictureTimes(blob(later)), await pictureTimes(blob(earlier))];
  assert.ok(before.begin > 9.9 && after.begin === 0, `${before.begin} ${after.begin}`);
  after.times.forEach((time, i) => assert.ok(Math.abs(before.times[i] - before.begin - time) < 0.002));
  assert.deepEqual(after.times.length, before.times.length);
  const vp9 = ffmpeg('-i', small, '-an', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-frames:v', '2', '-vf', 'setparams=colorspace=smpte170m:range=pc', '-f', 'webm', '-');
  assert.deepEqual(await webmTrack(new Blob([vp9]), 90), { codec_name: 'vp9', pix_fmt: 'yuv420p', height: 90, color_space: 'smpte170m', color_range: 'pc' });
  assert.equal(await webmTrack(blob(small), 90), null);
  assert.equal(stateMatrix(Uint8Array.from([0x67, 66, 0, 10])), undefined);
});

const track = (more) => ({ codec_name: 'h264', pix_fmt: 'yuv420p', width: 1280, height: 720, ...more });
test('films keep their colors, and films of several kinds get those of BT.709', () => {
  assert.deepEqual(colorsOf(track({})), BT709);
  assert.equal(colorsOf(track({ height: 480 })).matrix, 'smpte170m');
  assert.equal(colorsOf(track({ codec_name: 'vp8' })).matrix, 'smpte170m', 'a recording of Firefox');
  assert.equal(colorsOf(track({ height: 480, color_space: 'bt709' })).matrix, 'bt709');
  assert.equal(sharedColors([track({ height: 480 }), track({ height: 360 })]).matrix, 'smpte170m');
  assert.deepEqual(sharedColors([track({ height: 480 }), track({})]), BT709);
  assert.deepEqual(sharedColors([]), BT709);
  assert.equal(colorsFor('WebM', BT709).matrix, 'smpte170m');
  assert.equal(correction({ format: { format_name: 'mov,mp4' } }, track({}), { firefox: true, from: 0 }), '');
  assert.notEqual(correction({ format: { format_name: 'mov,mp4' } }, track({ height: 480 }), { firefox: true, from: 0 }), '');
  assert.equal(correction({ format: { format_name: 'mov,mp4' } }, track({ height: 480 }), { from: 720 }), '');
  assert.notEqual(correction({ format: { format_name: 'matroska,webm' } }, track({ codec_name: 'vp8' }), { from: 720 }), '');
});

const COLORS = ['808080', 'c04020', '20c0a0', '4060c0'], RGB = COLORS.map((color) => [0, 2, 4].map((at) => parseInt(color.slice(at, at + 2), 16)));
const patches = (name, size, matrix, range = 'tv') => { const path = join(folder, name); ffmpeg('-f', 'lavfi', '-i', `color=black:s=${size}:r=5:d=0.2,format=rgb24,${COLORS.map((color, i) => `drawbox=x=${i}*iw/4:w=iw/4:h=ih:c=0x${color}:t=fill`)},scale=out_color_matrix=${matrix}:out_range=${range}:flags=accurate_rnd+full_chroma_int,format=yuv420p`, '-f', 'rawvideo', path); return ['-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', size, '-r', '5', '-i', path]; };
// The colors of raw pictures that were made with this matrix.
const colorsIn = (args, matrix, w, h) => {
  const path = join(folder, 'made.yuv');
  ffmpeg(...args, '-frames:v', '1', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', path);
  const data = ffmpeg('-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', `${w}x${h}`, '-i', path, '-vf', `setparams=colorspace=${matrix}:range=tv,scale=flags=accurate_rnd+full_chroma_int,format=rgb24`, '-f', 'rawvideo', '-');
  return COLORS.map((_, i) => [...data.subarray((Math.floor(h / 2) * w + (i + 0.5) * w / 4) * 3, (Math.floor(h / 2) * w + (i + 0.5) * w / 4) * 3 + 3)]);
};
const near = (colors, label) => { const worst = Math.max(...colors.flatMap((color, i) => color.map((value, k) => Math.abs(value - RGB[i][k])))); assert.ok(worst <= 4, `${label}: ${worst} apart, ${colors.join(' ')}`); };
test('the filters bring every film into the wanted colors', () => {
  const large = patches('large.yuv', '160x90', 'bt709'), small = patches('small.yuv', '80x46', 'bt601'), full = patches('full.yuv', '160x90', 'bt709', 'pc');
  near(colorsIn([...large, '-vf', keepColors(track({}), 'WebM')], 'smpte170m', 160, 90), 'WebM');
  near(colorsIn([...small, '-vf', intoColors(track({ height: 360 }), BT709, { size: '160:90' }).join()], 'bt709', 160, 90), 'small to large');
  near(colorsIn([...full, '-vf', keepColors(track({ color_range: 'pc' }), 'MP4')], 'bt709', 160, 90), 'the whole range');
  for (const [args, own] of [[large, {}], [small, { height: 360 }], [full, { color_range: 'pc' }]]) {
    const w = own.height ? 80 : 160, h = own.height ? 46 : 90, data = ffmpeg(...args, '-vf', pictureColors(track(own)), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-');
    near(COLORS.map((_, i) => [...data.subarray((Math.floor(h / 2) * w + (i + 0.5) * w / 4) * 3, (Math.floor(h / 2) * w + (i + 0.5) * w / 4) * 3 + 3)]), 'picture');
  }
});

test('the graph of a timeline tells its colors', () => {
  const { colors } = timelineGraph([], { w: 1280, h: 720 }, { picture: true });
  assert.deepEqual(colors, BT709);
  assert.equal(colorsOf(trackIn(colorsFor('webm', BT709))).matrix, 'smpte170m');
});
