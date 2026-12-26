import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasClearPixels, softShare, solidOnWhite } from '../../src/shared/gif.js';
import { compareContent, contentOnPlain } from '../../src/shared/likeness.js';
import { playableDuration } from '../../src/shared/media.js';
import { listFit } from '../../src/shared/pdf-pages.js';
import { bareVtt, hasStyleBlocks, readSubtitles } from '../../src/shared/subtitle-files.js';
import { engineAss, readAss } from '../../src/shared/subtitles.js';
import { processorTime } from './processor-time.mjs';

const styles = '[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Top,Arial,30,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,0,8,10,10,10,1\n';
const events = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n';
const cue = 'Dialogue: 0,0:00:01.00,0:00:02.00,Top,,0,0,0,,{\\i1}a{\\i0}, b';

test('ASS files get the first line, the styles and the order of columns that the media engine needs', () => {
  const whole = `[Script Info]\nScriptType: v4.00+\n\n${styles}\n${events}${cue}\n`;
  assert.equal(engineAss(whole), whole);
  assert.equal(engineAss('\uFEFF' + whole.replaceAll('\n', '\r\n')), whole.replaceAll('\n', '\r\n'));
  for (const source of [`${styles}\n${events}${cue}\n`, events + cue, cue, `; note\n${whole.replace('[Script Info]', '[script info]')}`, `[Script Info]\n${events}${cue}`]) {
    const made = engineAss(source), { cues, styles: known } = readAss(made);
    assert.match(made, /^\[Script Info\]\n/);
    assert.ok(known.size, 'a style');
    assert.ok(made.indexOf('[V4+ Styles]') < made.indexOf('[Events]') && made.indexOf('[Events]') < made.indexOf('Dialogue:'));
    assert.ok(made.includes('\n' + cue), 'the cue stays as it is');
    assert.deepEqual([cues.length, cues[0].start, cues[0].text], [1, 1, 'a, b']);
  }
  const short = engineAss('[Script Info]\n[Events]\nFormat: Start, End, Style, Text\n  Dialogue: 0:00:01.00,0:00:02.00,Top, a, b\n');
  assert.match(short, /\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01\.00,0:00:02\.00,Top,,0,0,0,, a, b/);
  // readAss() takes the outlines of a file with other columns as scaled. That stays so.
  assert.equal(readAss(short).scaledBorder, true);
  assert.equal(readAss(engineAss(whole)).scaledBorder, false);
  assert.equal(readAss(engineAss(events + cue)).scaledBorder, false);
  // Files of the older SSA format keep their version.
  assert.match(engineAss('[V4 Styles]\nFormat: Name, Fontname\nStyle: Default,Arial\n[Events]\nDialogue: Marked=0,0:00:01.00,0:00:02.00,Default,,0,0,0,,a'), /^\[Script Info\]\nScriptType: v4\.00\n/);
  assert.equal(readSubtitles(cue).format, 'ASS');
  assert.equal(readSubtitles('1\n00:00:01,000 --> 00:00:02,000\nDialogue: 0,0:00:01.00,x').format, 'SRT');
});
test('WebVTT files for the media engine hold nothing but cues', () => {
  const source = 'WEBVTT - title\nKind: captions\n\nSTYLE\n::cue(b) { color: red }\n\nNOTE a\n\nid1\n00:03.000 --> 00:04.000 line:0\n<v Bob>Hi &lt;5\n\nREGION\nid:fred\n\nodd\n\n00:05.xx --> 00:06.000\nbad\n\n00:07.000 --> 00:08.000\nSTYLE';
  assert.equal(bareVtt(source), 'WEBVTT\n\nid1\n00:00:03.000 --> 00:00:04.000 line:0\n<v Bob>Hi &lt;5\n\n00:00:07.000 --> 00:00:08.000\nSTYLE\n');
  assert.equal(hasStyleBlocks(source), true);
  assert.equal(hasStyleBlocks('WEBVTT\nSTYLE\n::cue { color: red }\n\n00:01.000 --> 00:02.000\na'), true);
  assert.equal(hasStyleBlocks(bareVtt(source)), false);
  assert.equal(hasStyleBlocks(cue), false);
});

// 1 for the same object, 0 when only the hash can tell, -1 for different content.
const alike = (a, b) => { assert.equal(compareContent(a, b), compareContent(b, a)); return compareContent(a, b); };
const sameContent = (a, b) => alike(a, b) >= 0;
// Draws rectangles [x, y, width, height, gray] on a plain ground, `scale` times as large, with `cut` pixels less on each side and `foot` less below.
function picture(shapes, { width = 400, height = 400, ground = 255, scale = 1, cut = 0, foot = 0, dull = 1 } = {}) {
  const wide = Math.round(width * scale) - 2 * cut, high = Math.round(height * scale) - 2 * cut - foot, data = new Uint8ClampedArray(wide * high * 4).fill(255);
  // In quarters of a pixel, so that the edges of the shapes do not all lie on whole ones.
  const drawn = new Uint8Array(width * height * 16).fill(ground);
  for (const [left, top, w, h, gray = 0] of shapes) for (let y = Math.ceil(top * 4); y < (top + h) * 4; y++) drawn.fill(gray, y * width * 4 + Math.ceil(left * 4), y * width * 4 + Math.ceil((left + w) * 4));
  for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) {
    data.fill(drawn[Math.floor((y + cut + 0.5) / scale * 4) * width * 4 + Math.floor((x + cut + 0.5) / scale * 4)] * dull, (y * wide + x) * 4, (y * wide + x) * 4 + 3);
  }
  return contentOnPlain({ data, width: wide, height: high });
}
test('pages and icons on a plain ground are alike only with the same content in the same place', () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const lines = () => Array.from({ length: 40 }, (_, line) => Array.from({ length: 12 }, (_, word) => [40 + word * 27, 40 + line * 8, 5 + random() * 20, 4])).flat();
  const first = lines(), other = lines(), page = picture(first);
  for (const copy of [{ scale: 0.5 }, { scale: 2 }, { cut: 8 }, { dull: 0.7 }]) assert.equal(sameContent(page, picture(first, copy)), true, JSON.stringify(copy));
  assert.equal(sameContent(page, picture(other)), false);
  const square = picture([[100, 100, 60, 60]]), bars = picture([[100, 100, 60, 20], [100, 140, 60, 20]]);
  assert.equal(sameContent(square, picture([[100, 100, 60, 60]], { scale: 0.5 })), true);
  assert.equal(sameContent(square, bars), false);
  assert.equal(sameContent(square, picture([[200, 100, 60, 60]])), false);
  // Content that touches an edge is compared as well, and a blank page is like other blank pages only.
  const cut = picture([[0, 100, 60, 60]]);
  assert.equal(sameContent(cut, picture([[0, 100, 60, 60]], { scale: 0.5 })), true);
  for (const different of [[[0, 200, 60, 60]], [[0, 100, 60, 20], [0, 140, 60, 20]], [[100, 100, 60, 60]], []]) assert.equal(sameContent(cut, picture(different)), false);
  assert.equal(sameContent(picture([]), picture([], { scale: 0.5 })), true);
  assert.equal(sameContent(picture([]), page), false);
  // Pictures without a plain ground are not looked at.
  assert.equal(picture(Array.from({ length: 200 }, (_, i) => [0, i * 2, 400, 2, i])), null);
});

test('a date, a page number or a strip of margin cut off does not make a copy different', () => {
  // Small bars in place of the letters of a mark.
  const mark = (x, y, gray = 90) => Array.from({ length: 10 }, (_, i) => [x + i * 6, y, 4, 7, gray]);
  const date = mark(325, 380), title = mark(12, 10);
  const parts = [[150, 160, 40, 30, 200], [220, 180, 30, 60, 20]], object = [[90, 120, 220, 150, 110], ...parts];
  const plain = picture(object);
  assert.equal(plain.solid, true);
  for (const [shapes, options] of [[[...object, ...date]], [[...object, ...title, ...date]], [object, { foot: 30 }], [object, { cut: 25 }], [object, { cut: 36 }], [[...object, ...date], { foot: 8 }]]) assert.equal(alike(plain, picture(shapes, options)), 1, JSON.stringify(options));
  let seed = 11;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const lines = () => Array.from({ length: 36 }, (_, line) => Array.from({ length: 12 }, (_, word) => [40 + word * 27, 50 + line * 8, 5 + random() * 20, 4])).flat();
  const pages = [lines(), lines()], icons = [[[180, 170, 34, 34]], [[180, 170, 34, 10], [180, 194, 34, 10]], [[60, 280, 34, 34]]];
  for (const set of [pages, icons]) for (const one of set) {
    const first = picture(one);
    assert.equal(first.solid, false);
    for (const [shapes, options] of [[[...one, ...date]], [[...one, ...title, ...date]], [one, { foot: 28 }], [one, { cut: 20 }]]) {
      const copy = picture(shapes, options);
      assert.equal(alike(first, copy), 0, JSON.stringify([one.length, shapes.length, options]));
      for (const other of set) if (other !== one) assert.equal(alike(picture(other), copy), -1, 'another picture');
    }
    for (const other of set) if (other !== one) assert.equal(alike(picture([...one, ...date]), picture([...other, ...date])), -1, 'another picture with the same mark');
  }
  // A black date does not hide a small pale object.
  const pale = [[170, 170, 50, 60, 215]];
  assert.equal(alike(picture(pale), picture([...pale, ...mark(325, 380, 0)])), 0);
  // A thin shape is not taken for every other thin shape.
  assert.equal(alike(picture([[196, 150, 8, 100]]), picture([[196, 190, 8, 20]])), -1);
  assert.equal(alike(picture([[196, 150, 8, 100]]), picture([[196, 150, 8, 100]], { scale: 0.5 })), 0);
});

test('pages with a page number are compared quickly, however many there are', () => {
  let seed = 5;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const page = (at) => picture([...Array.from({ length: 40 }, (_, line) => Array.from({ length: 12 }, (_, word) => [40 + word * 27, 30 + line * 8, 5 + random() * 20, 4])).flat(), [190 + at, 372, 4, 7], [196 + at, 372, 4, 7]], { width: 400, height: 400 });
  const one = page(0), other = page(3);
  assert.ok(one.views.length > 3 && other.views.length > 3, `${one.views.length} and ${other.views.length} views`);
  assert.equal(alike(one, other), -1);
  // Two hundred files make 19,900 pairs. The best of several measurements counts, because the computer may be busy.
  const times = Array.from({ length: 5 }, () => {
    const from = processorTime();
    for (let i = 0; i < 40; i++) compareContent(one, other);
    return (processorTime() - from) / 40;
  });
  assert.ok(Math.min(...times) < 1, `${Math.min(...times).toFixed(2)} ms for a pair`);
});

test('partly transparent pixels are mixed with white for a GIF', () => {
  const mixed = (...pixels) => [...solidOnWhite(Uint8ClampedArray.from(pixels.flat()))];
  assert.deepEqual(mixed([10, 20, 30, 255], [0, 0, 0, 153], [0, 0, 0, 51], [9, 9, 9, 15], [9, 9, 9, 0]), [10, 20, 30, 255, 102, 102, 102, 255, 204, 204, 204, 255, 0, 0, 0, 0, 0, 0, 0, 0]);
  // A very faint picture does not vanish.
  assert.deepEqual(mixed([0, 0, 0, 10], [0, 0, 0, 0]), [245, 245, 245, 255, 0, 0, 0, 0]);
  assert.deepEqual(mixed([7, 7, 7, 0]), [0, 0, 0, 0]);
  assert.equal(hasClearPixels(Uint8ClampedArray.from(mixed([0, 0, 0, 90]))), false);
  assert.equal(softShare(Uint8ClampedArray.from([0, 0, 0, 255, 0, 0, 0, 128, 0, 0, 0, 0])), 0.5);
  assert.equal(softShare(new Uint8ClampedArray(8)), 0);
});

test('a ground that shades from top to bottom is no content', () => {
  // Two small marks far apart, and much ground between them. The brightness taken for the ground can differ by a few steps
  // between copies of such a picture.
  const shaded = (more, left = 20) => {
    const data = new Uint8ClampedArray(200 * 100 * 4).fill(255);
    for (let i = 0; i < 20000; i++) {
      const x = i % 200, y = Math.floor(i / 200), mark = (x >= left && x < left + 12 && y >= 10 && y < 22) || (x >= 170 && x < 182 && y >= 75 && y < 87);
      data.fill(mark ? 200 : 96 + Math.floor(y / 5) + (y % 5 < more ? 1 : 0), i * 4, i * 4 + 3);
    }
    return contentOnPlain({ data, width: 200, height: 100 });
  };
  for (const more of [1, 2, 3, 4, 5]) assert.equal(sameContent(shaded(0), shaded(more)), true, `${more} of 5 rows brighter`);
  assert.equal(sameContent(shaded(0), shaded(0, 60)), false);
});

test('letters in a list box fit the box, and the chosen option is in sight', () => {
  const font = { widthOfTextAtSize: (text, size) => text.length * size / 2, heightAtSize: (size) => size };
  const fit = (size, options, values, more) => listFit({ options, values, size, width: 196, height: 76, font, ...more });
  const three = ['Russian', 'Deutsch', 'Lodz'], many = Array.from({ length: 30 }, (_, i) => 'Option ' + (i + 1));
  assert.deepEqual(fit(69, three, ['Lodz']), { size: 12, first: 0, unusable: true });
  assert.deepEqual(fit(0, three, ['Lodz']), { size: 12, first: 0, unusable: false });
  for (const size of [8, 12, 18]) assert.deepEqual(fit(size, three, ['Lodz']), { size, first: 0, unusable: false }, 'a size that works stays');
  assert.equal(fit(0, ['x'.repeat(39)], []).size, 10);
  assert.equal(fit(0, ['x'.repeat(100)], []).size, 8);
  assert.equal(fit(0, three.concat('Four', 'Five', 'Six'), []).size, 10.5);
  assert.deepEqual(fit(0, many, ['Option 25']), { size: 12, first: 24, unusable: false });
  assert.equal(fit(0, many, ['Option 30']).first, 25);
  assert.equal(fit(0, many, ['Option 3']).first, 0);
  assert.equal(fit(0, many, ['Option 12'], { first: 10 }).first, 10);
  assert.equal(fit(0, many, [], { first: 10 }).first, 10);
});

test('a recording whose length stays unknown has the length 0, not Infinity', async () => {
  const media = (values) => ({ addEventListener() {}, removeEventListener() {}, currentTime: 0, src: 'blob:gone', ...values });
  assert.equal(await playableDuration(media({ duration: 3 }), new Blob([]), 1), 3);
  assert.equal(await playableDuration(media({ duration: Infinity }), new Blob([]), 1), 0);
  assert.equal(await playableDuration(media({ duration: NaN }), new Blob([]), 1), 0);
});
