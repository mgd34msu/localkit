// Films: what is there of a file that was cut off, the colors that a film gets, and films that state their matrix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BT709, colorsFor, colorsOf, correction, intoColors, keepColors, letteringColors, pictureColors, sharedColors, trackIn } from '../../src/shared/film-colors.js';
import { pictureTimes } from '../../src/shared/picture-times.js';
import { filmToShow, stateMatrix, webmTrack } from '../../src/shared/stated-film.js';
import { changeColors, readAss, withOwnFont } from '../../src/shared/subtitles.js';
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

// The colors that Chromium 158 shows on a canvas for these numbers when a film states other primaries or another curve.
const WIDE = { matrix: 'bt709', primaries: 'bt2020', curve: 'bt2020-10' };
const SHOWN = [
  [WIDE, [[128, 128, 128], [238, 0, 10], [0, 202, 158], [0, 98, 195]]],
  [{ matrix: 'bt709', primaries: 'smpte432', curve: 'iec61966-2-1' }, [[128, 128, 128], [210, 49, 10], [0, 195, 159], [54, 97, 193]]],
  [{ matrix: 'bt709', primaries: 'smpte431', curve: 'bt709' }, [[128, 128, 128], [205, 50, 13], [0, 196, 158], [56, 96, 193]]],
  [{ matrix: 'bt709', primaries: 'bt470bg', curve: 'bt709' }, [[128, 128, 128], [196, 64, 35], [0, 192, 160], [62, 96, 186]]],
  [{ matrix: 'bt709', primaries: 'bt470bg', curve: 'bt470bg' }, [[106, 106, 106], [184, 40, 12], [0, 179, 143], [37, 72, 173]]],
];
const within = (actual, expected, most, label) => { const worst = Math.max(...actual.flatMap((color, i) => color.map((value, k) => Math.abs(value - expected[i][k])))); assert.ok(worst <= most, `${label}: ${worst} apart, ${actual.join(' ')} instead of ${expected.join(' ')}`); };
// Reads the raw patches as red, green and blue.
const READ = 'setparams=colorspace=bt709:range=tv,scale=flags=accurate_rnd+full_chroma_int,format=rgba';
// The colors in the middle of the four patches, with their opacity for 4 bytes.
const middles = (args, w, h, bytes = 3) => { const data = ffmpeg(...args, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', bytes === 3 ? 'rgb24' : 'rgba', '-'); return COLORS.map((_, i) => { const at = (Math.floor(h / 2) * w + (i + 0.5) * w / 4) * bytes; return [...data.subarray(at, at + bytes)]; }); };
test('pictures and joined films have the colors that Chromium shows in films with wide colors', () => {
  const player = 'chromium', film = patches('wide.yuv', '160x90', 'bt709');
  for (const [colors, shown] of SHOWN) {
    const own = track(trackIn(colors)), name = `${colors.primaries} ${colors.curve}`;
    within(middles([...film, '-vf', pictureColors(own, '', { player })], 160, 90), shown, 7, 'picture ' + name);
    within(colorsIn([...film, '-vf', intoColors(own, BT709, { player }).join()], 'bt709', 160, 90), shown, 7, 'joined ' + name);
    // Firefox takes the numbers as they are, and a film of one kind keeps its own in every browser.
    within(middles([...film, '-vf', pictureColors(own, '', { player: '' })], 160, 90), RGB, 4, 'other browsers ' + name);
    assert.doesNotMatch(intoColors(own, colors, { player }).join(), /colorspace=ispace/);
  }
  // These it shows as they are.
  for (const curve of ['bt709', 'smpte170m', 'smpte240m', 'iec61966-2-1', 'bt2020-10', 'bt2020-12', 'iec61966-2-4', 'bt1361e']) for (const primaries of ['bt709', 'smpte170m', 'smpte240m', ...(/-4$|1361/.test(curve) ? ['bt2020', 'smpte432'] : [])]) {
    assert.doesNotMatch(pictureColors(track(trackIn({ matrix: 'bt709', primaries, curve })), '', { player }), /colorspace=ispace/, `${primaries} ${curve}`);
  }
  // A film that states only one of the two is one that states neither, but not in the players of Apple. High dynamic range stays.
  const half = track({ color_space: 'bt709', color_primaries: 'smpte432' });
  assert.deepEqual(colorsOf(half, { player }), BT709);
  // WebKit on a Mac converts nothing in it either, and takes some curves for the exponent 1.8.
  assert.deepEqual(colorsOf(half, { player: 'apple' }), { matrix: 'bt709', primaries: 'bt709', curve: 'iec61966-2-1' });
  assert.deepEqual(colorsOf(track({ color_space: 'bt709', color_transfer: 'bt470bg' }), { player: 'apple' }), { matrix: 'bt709', primaries: 'bt709', curve: 'iec61966-2-1' });
  assert.deepEqual(colorsOf(track({ color_space: 'bt709', color_primaries: 'smpte170m' }), { player: 'apple' }), { matrix: 'bt709', primaries: 'smpte170m', curve: 'bt709' });
  assert.deepEqual(colorsOf(track({ color_space: 'bt709', color_transfer: 'bt709' }), { player: 'apple' }), BT709);
  for (const [colors, shown] of [[{ matrix: 'bt709', primaries: 'bt709', curve: 'bt470bg' }, [[147, 147, 147], [204, 81, 43], [44, 204, 176], [82, 116, 203]]], [{ matrix: 'bt709', primaries: 'smpte432', curve: 'bt470m' }, [[147, 147, 147], [221, 70, 22], [0, 208, 176], [72, 117, 210]]], [BT709, [[140, 140, 140], [200, 73, 35], [36, 200, 171], [74, 108, 199]]], [{ matrix: 'bt709', primaries: 'bt2020', curve: 'bt709' }, [[140, 140, 140], [246, 10, 6], [0, 211, 169], [0, 110, 207]]]]) {
    within(middles([...film, '-vf', pictureColors(track(trackIn(colors)), '', { player: 'apple' })], 160, 90), shown, 8, `Apple ${colors.primaries} ${colors.curve}`);
  }
  // Films with the curve of pictures, joined with others. Dark colors were too dark there.
  for (const primaries of ['bt709', 'smpte432']) {
    const own = track(trackIn({ matrix: 'bt709', primaries, curve: 'iec61966-2-1' })), alone = middles([...film, '-vf', pictureColors(own, '', { player: 'apple' })], 160, 90);
    within(middles([...film, '-vf', [...intoColors(own, BT709, { player: 'apple' }), pictureColors(track(trackIn(BT709)), '', { player: 'apple' })].join()], 160, 90), alone, 6, `Apple, joined, ${primaries}`);
  }
  assert.equal(colorsOf(track({ color_transfer: 'smpte2084' }), { player }).curve, 'smpte2084');
  // The films of iPhones in Safari.
  assert.match(pictureColors(track(trackIn(SHOWN[1][0])), '', { player: 'apple' }), /iprimaries=smpte432:.*:primaries=bt709:/);
});

test('pictures of films with wide colors keep their transparency and their depth', () => {
  const mixed = `${READ},geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(between(X,80,119),100,255)'`, film = patches('wide.yuv', '160x90', 'bt709'), [, shown] = SHOWN[0];
  for (const format of ['yuva420p', 'yuva444p10le']) {
    const made = middles([...film, '-vf', `${mixed},scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=${format},${pictureColors({ ...track(trackIn(WIDE)), pix_fmt: format }, '', { player: 'chromium' })}`], 160, 90, 4);
    within(made.map((color) => color.slice(0, 3)), shown, 7, format);
    assert.deepEqual(made.map((color) => color[3]), [255, 255, 100, 255]);
  }
  for (const [format, depth] of [['yuv420p', 8], ['yuv420p10le', 16]]) {
    const path = join(folder, 'depth.png');
    ffmpeg(...film, '-vf', `format=${format},${pictureColors({ ...track(trackIn(WIDE)), pix_fmt: format }, '', { player: 'chromium' })}`, '-frames:v', '1', path);
    assert.equal(readFileSync(path)[24], depth, format);
  }
});

test('letters over a film with wide colors have the chosen colors, also those of two clips', () => {
  const letters = `${READ},geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lt(Y,45),255,0)'`, given = patches('letters.yuv', '160x90', 'bt709');
  for (const player of ['chromium', 'apple']) for (const [colors] of SHOWN) {
    const graph = [0, 1].map((i) => `[${i}:v]${letters},${letteringColors(colors, { player, name: 't' + i })}[t${i}];color=c=gray:s=160x90,format=yuv420p,setparams=colorspace=bt709:color_primaries=${colors.primaries}:color_trc=${colors.curve}:range=tv[p${i}];[p${i}][t${i}]overlay=0:0:shortest=1,trim=end_frame=1[v${i}]`).join(';');
    // The middle row of the letters of the first and of the second one.
    for (const twice of [45, 225]) within(middles([...given, ...given, '-filter_complex', `${graph};[v0][v1]vstack,${pictureColors(track(trackIn(colors)), '', { player })}[out]`, '-map', '[out]'], 160, twice), RGB, 7, `${player} ${colors.primaries} ${colors.curve} ${twice}`);
  }
});

test('every color of a subtitle file is found, however it is written', () => {
  const file = (names, values, text) => readAss(`[Script Info]\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, ${names}, Bold\nStyle: Default,Arial,20,${values},0\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,${text}`);
  const colors = (ass) => { const found = [], lines = changeColors(withOwnFont(ass), ass.styles, (hex) => { found.push(hex); return '123456'; }); return { found, lines }; };
  const all = 'PrimaryColour, SecondaryColour, OutlineColour, BackColour';
  const { found, lines } = colors(file(all, '&H00A0C020,255,&HFF,&H80000000', 'a{\\c&HFF00FF&\\clip(0,0,9,9)\\1c&hAB&}b{\\t(0,9,\\3c&H00C0FFEE&)\\4c0000ff}c{\\c}d{\\c&H&}\\c&H1'));
  assert.deepEqual(found, ['ff00ff', '0000ab', 'c0ffee', '0000ff', '000000', '000001', 'a0c020', '0000ff', '0000ff', '000000']);
  assert.match(lines[3], /^Style: Default,.+,&H00123456,&H00123456,&H00123456,&H80123456,0$/);
  assert.match(lines[6], /\{\\c&H123456&\\clip\(0,0,9,9\)\\1c&H123456&\}b\{\\t\(0,9,\\3c&H123456&\)\\4c&H123456&\}c\{\\c\}d\{\\c&H123456&\}/);
  // The engine would take a color that a style leaves out for black, and that has other numbers in a film.
  assert.equal(colors(file('PrimaryColour', '&H00A0C020', 'a')).lines, null);
  assert.equal(colors(file(all, '&H00A0C020,,&HFF,&H80000000', 'a')).lines, null);
});

test('the graph of a timeline tells its colors', () => {
  const { colors } = timelineGraph([], { w: 1280, h: 720 }, { picture: true });
  assert.deepEqual(colors, BT709);
  assert.equal(colorsOf(trackIn(colorsFor('webm', BT709))).matrix, 'smpte170m');
});
