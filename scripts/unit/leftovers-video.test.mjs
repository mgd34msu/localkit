import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readGif } from '../../src/shared/gif.js';
import { createHistory } from '../../src/shared/studio.js';
import { engineLead, exportRate, rateText, timelineGraph } from '../../src/shared/timeline.js';
import { convertSubtitles, subtitleNotes } from '../../src/shared/subtitle-files.js';

test('names after & that WebVTT does not know stay as they are', () => {
  const names = ['constructor', 'toString', 'valueOf', '__proto__', 'hasOwnProperty', 'foo'];
  const cue = (text) => `WEBVTT\n\n00:00.000 --> 00:01.000\n${text}\n`;
  for (const target of ['SRT', 'ASS']) {
    const { text } = convertSubtitles(cue(names.map((name) => `&${name};`).join(' ') + ' &amp; &lt; &#65;'), { target });
    assert.ok(text.includes(names.map((name) => `&${name};`).join(' ') + ' & < A'), text);
  }
});
test('subtitleNotes counts the cues without readable times and names styles', () => {
  const damaged = '1\n00:00:00,000 --> 00:00:01,000\nHello\n\n2\n00:00:0x,000 --> 00:00:03,000\nlost\n';
  assert.deepEqual(subtitleNotes(damaged, 'a.srt'), ['Left out 1 cue whose times could not be read.']);
  assert.deepEqual(subtitleNotes(damaged, 'a.srt', 2), ['Left out 3 cues whose times could not be read.']);
  assert.deepEqual(subtitleNotes('1\n00:00:00,000 --> 00:00:01,000\nHello\n', 'a.srt'), []);
  assert.match(subtitleNotes('WEBVTT\n\nSTYLE\n::cue { color: red }\n\n00:00.000 --> 00:01.000\nHello\n', 'a.vtt').join(), /STYLE and REGION blocks were left out\.$/);
});
test('the undo history gives the states of all steps', () => {
  let value = ['a'];
  const history = createHistory({ capture: () => [...value], restore: (state) => { value = [...state]; }, limit: 2 });
  history.reset();
  for (const next of ['b', 'c']) { value = [next]; history.commit(next); }
  history.undo();
  assert.deepEqual(history.states, [['a'], ['b'], ['c']]);
  // A step that has gone out of the history takes its files with it.
  history.redo();
  value = ['d'];
  history.commit('d');
  assert.deepEqual(history.states, [['b'], ['c'], ['d']]);
});
test('a GIF file that states more than 64 megapixels is refused before its memory is taken', () => {
  const gif = (width, height) => Uint8Array.from([...Buffer.from('GIF89a'), width & 255, width >> 8, height & 255, height >> 8, 0x80, 0, 0, 0, 0, 0, 255, 255, 255, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3b]);
  assert.throws(() => readGif(gif(65535, 65535)), /states a size of 65535 × 65535 pixels/);
  assert.throws(() => readGif(gif(16385, 1)), /states a size/);
  const { width, height, frames, pictures } = readGif(gif(16384, 2));
  assert.deepEqual([width, height, frames.length, [...pictures()].length], [16384, 2, 1, 1]);
});

const clip = (more) => ({ name: 'a.mkv', duration: 16, w: 640, h: 480, trimStart: 0, trimEnd: 16, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, ...more });
const info = (rate, start = 0, first = start) => ({ format: { start_time: String(start) }, streams: [{ index: 0, codec_type: 'video', width: 640, height: 480, r_frame_rate: rate, avg_frame_rate: rate, start_time: String(first) }, { index: 1, codec_type: 'audio', channels: 2 }] });
test('the export takes the frame rate that shows every picture of every clip', () => {
  const rate = (...parts) => exportRate(parts.map(([value, speed = 1]) => ({ clip: clip({ speed }), info: info(value) })));
  assert.deepEqual(['24/1', '25/1', '30/1', '50/1', '60/1', '15/1', '12/1', '120/1', '240/1', '1/1'].map((value) => rate([value])), [24, 25, 30, 50, 60, 30, 24, 60, 60, 24]);
  assert.deepEqual([rateText(rate(['24000/1001'])), rateText(rate(['30000/1001'])), rateText(rate(['60000/1001']))], ['24000/1001', '30000/1001', '60000/1001']);
  assert.equal(rate(['24/1'], ['60/1'], ['30/1']), 60);
  // Slowed down to half, a file with 60 pictures per second shows 30.
  assert.deepEqual([rate(['60/1', 0.5]), rate(['30/1', 0.5]), rate(['30/1', 0.9]), rate(['30/1', 2])], [30, 30, 30, 30]);
  // Browser recordings state their time unit or nothing.
  assert.deepEqual([rate(['1000/1']), rate(['0/0']), exportRate([{ clip: clip(), info: { streams: [{ codec_type: 'video' }] } }])], [30, 30, 30]);
  assert.equal(exportRate([{ clip: clip(), info: info('60/1') }], { gif: true }), 30);
  assert.match(timelineGraph([{ clip: clip(), name: 'a.mkv', info: info('30/1') }], { w: 640, h: 480 }, { rate: 60000 / 1001 }).filters[0], /fps=60000\/1001:round=up/);
});
test('the times of a file are those of the browser, also when it does not start at 0', () => {
  const graph = (trimStart, about, shown) => timelineGraph([{ clip: clip({ trimStart }), name: 'a.mkv', info: about, lead: engineLead(about, shown) }], { w: 640, h: 480 });
  const seek = ({ inputs }) => Number(inputs[inputs.indexOf('-ss') + 1]);
  // The sound begins 21 ms before the pictures, and the engine counts from there.
  assert.equal(seek(graph(3.4, info('25/1', -0.021, 0), 0)), 3.421);
  assert.match(graph(0, info('25/1', -0.021, 0), 0).filters[0], /if\(N\*gt\(PTS-0\.021\/TB,10\),.*,min\(PTS-0\.021\/TB,0\)\/1-2000\)/);
  // A part cut out of a recording: the browser counts on from 10, or from 0 in browsers that start every file there.
  assert.equal(seek(graph(13, info('30/1', 10), 10)), 3);
  assert.equal(seek(graph(3, info('30/1', 10), 0)), 3);
  assert.ok(!graph(4, info('30/1', 10), 10).inputs.includes('-ss'));
  assert.match(graph(4, info('30/1', 10), 10).filters[1], /asetpts=PTS\+6\/TB,atrim/);
  // The engine moves times by whole steps of the clock of the file, here milliseconds. The rest is added.
  const coarse = info('30/1');
  coarse.streams[0].time_base = '1/1000';
  assert.match(graph(3.3326, coarse, 0).filters[0], /gt\(PTS\+0\.0004\/TB,10\)/);
  assert.match(graph(3.332, coarse, 0).filters[0], /gt\(PTS,10\)/);
  assert.deepEqual([engineLead(info('30/1', 10), undefined), engineLead(info('30/1'), 0)], [-10, 0]);
});
