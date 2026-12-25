// Titles of playlists, sample rates, WAV files, chapters, subtitle times and rows that stay in the page.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as media from '../../src/shared/media.js';
import { parsePlaylist } from '../../src/shared/playlist.js';
import { sampleRateOf, wavBlob } from '../../src/shared/sound.js';
import { createHistory } from '../../src/shared/studio.js';
import { convertSubtitles } from '../../src/shared/subtitle-files.js';

test('the title of a playlist entry begins after the attributes, also when they hold commas', () => {
  const title = (line) => parsePlaylist(`#EXTM3U\n${line}\na.mp3`)[0].title;
  assert.equal(title('#EXTINF:123 tvg-name="Hello, World",My Title'), 'My Title');
  assert.equal(title('#EXTINF:-1 tvg-name="Hello, World" group-title="News, UK",Channel 1, HD'), 'Channel 1, HD');
  assert.equal(title('#EXTINF:123,Artist, "Song, live"'), 'Artist, "Song, live"');
  assert.equal(title('#EXTINF:123 name="open, My Title'), 'My Title');
  assert.equal(title('#EXTINF:123'), 'a.mp3');
  assert.equal(title('#EXTINF:123,'), 'a.mp3');
});

const bytes = (...parts) => new Uint8Array(Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part)))));
const uint = (value, size) => { const data = Buffer.alloc(size); data.writeUIntBE(value, 0, size); return data; };
const box = (name, ...parts) => { const inside = bytes(...parts); return bytes(uint(inside.length + 8, 4), name, inside); };
const film = (codec, stated, more, version = 0) => bytes(box('ftyp', 'isom', uint(0, 4)), box('moov', box('trak', box('mdia', box('hdlr', Buffer.alloc(8), 'soun', Buffer.alloc(12)), box('minf', box('stbl', box('stsd', uint(0, 4), uint(1, 4),
  box(codec, Buffer.alloc(6), uint(1, 2), uint(version, 2), Buffer.alloc(6), uint(2, 2), uint(16, 2), Buffer.alloc(4), uint(stated, 2), uint(0, 2), Buffer.alloc(version ? 16 : 0), more))))))));
const esds = (settings, kind = 0x40) => box('esds', uint(0, 4), [3, 0x80, 0x80, 0x80, 20 + settings.length, 0, 0, 0, 4, 15 + settings.length, kind], Buffer.alloc(12), [5, settings.length], settings);
test('the sample rate of sound in MP4 and MOV files comes from the settings of the codec', () => {
  // The settings that FFmpeg writes for AAC, and the half rate that it states beside them.
  assert.equal(sampleRateOf(film('mp4a', 48000, esds([0x10, 0x08, 0x56, 0xe5, 0x00]))), 96000);
  assert.equal(sampleRateOf(film('mp4a', 44100, esds([0x10, 0x88, 0x56, 0xe5, 0x00]))), 88200);
  assert.equal(sampleRateOf(film('mp4a', 0, box('wave', box('frma', 'mp4a'), esds([0x10, 0x08, 0x56, 0xe5, 0x00])), 1)), 96000);
  assert.equal(sampleRateOf(film('mp4a', 44100, esds([0x12, 0x10]))), 44100);
  assert.equal(sampleRateOf(film('mp4a', 22050, esds([0x13, 0x90]))), 0, 'could be doubled');
  assert.equal(sampleRateOf(film('mp4a', 22050, esds([0x2b, 0x92, 0x08, 0x00]))), 44100, 'the doubled rate is stated');
  assert.equal(sampleRateOf(film('mp4a', 22050, esds([], 0x69))), 22050, 'MP3');
  const flac = (rate) => box('dfLa', uint(0, 4), uint(0x80000022, 4), Buffer.alloc(10), uint(rate * 16 + 3, 3), Buffer.alloc(21));
  assert.equal(sampleRateOf(film('fLaC', 48000, flac(96000))), 96000);
  assert.equal(sampleRateOf(film('fLaC', 0, flac(192000))), 192000);
});
test('a file that ends anywhere in its header gives no error', () => {
  const ogg = bytes('OggS', Buffer.alloc(22), [1, 30], '\x01vorbis', uint(0, 4), [2], [0x22, 0x56, 0, 0], Buffer.alloc(14));
  assert.equal(sampleRateOf(ogg), 22050);
  for (const file of [ogg, film('mp4a', 48000, esds([0x10, 0x08])), film('fLaC', 48000, box('dfLa', Buffer.alloc(42)))]) for (let end = 0; end <= file.length; end++) assert.doesNotThrow(() => sampleRateOf(file.subarray(0, end)), 'cut at ' + end);
});
test('a WAV file gives every 16-bit value back as it was decoded', async () => {
  // Chromium divides by these two numbers.
  const values = Int16Array.from({ length: 65536 }, (_, i) => i - 32768), decoded = Float32Array.from(values, (value) => value / (value < 0 ? 32768 : 32767));
  const file = await wavBlob([decoded], 44100).arrayBuffer();
  assert.deepEqual(new Int16Array(file, 44), values);
  const tools = await readFile(new URL('../../src/tools/media.js', import.meta.url), 'utf8');
  assert.match(tools, /segment-[^\n]*wavBlob\(/);
});

test('chapters follow another timing, and those of which nothing is left go', () => {
  const chapters = media.chaptersOf({ format: { start_time: '1.0' }, chapters: [{ start_time: '1.0', end_time: '5.0', tags: { title: 'One' } }, { start_time: '5.0', end_time: '9.0', tags: { title: 'Two' } }, { start_time: '9.0', end_time: '11.0' }] });
  const list = (moved) => moved.map(({ start, end, tags }) => [start, end, tags.title]);
  assert.deepEqual(list(chapters), [[0, 4, 'One'], [4, 8, 'Two'], [8, 10, undefined]]);
  assert.deepEqual(list(media.moveChapters(chapters, (time) => time / 2)), [[0, 2, 'One'], [2, 4, 'Two'], [4, 5, undefined]]);
  assert.deepEqual(list(media.moveChapters(chapters, (time) => 10 - time)), [[0, 2, undefined], [2, 6, 'Two'], [6, 10, 'One']]);
  assert.deepEqual(list(media.moveChapters(chapters, (time) => time - 5, 2)), [[0, 2, 'Two']]);
});
test('subtitles can be cut to a part and get another speed', () => {
  const srt = '1\n00:00:00,500 --> 00:00:02,000\nOne\n\n2\n00:00:03,000 --> 00:00:05,000\nTwo\n\n3\n00:00:07,000 --> 00:00:08,000\nThree\n';
  const times = (options) => convertSubtitles(srt, { target: 'SRT', ...options }).text.match(/\d\d:\d\d:\d\d,\d{3} --> .*/g);
  assert.deepEqual(times({ speed: 2 }), ['00:00:00,250 --> 00:00:01,000', '00:00:01,500 --> 00:00:02,500', '00:00:03,500 --> 00:00:04,000']);
  assert.deepEqual(times({ shift: -1000, until: 3000 }), ['00:00:00,000 --> 00:00:01,000', '00:00:02,000 --> 00:00:03,000']);
  assert.deepEqual(times({}), ['00:00:00,500 --> 00:00:02,000', '00:00:03,000 --> 00:00:05,000', '00:00:07,000 --> 00:00:08,000']);
  const vtt = 'WEBVTT\n\n00:02.000 --> 00:04.000\nA <00:03.000>B\n';
  assert.match(convertSubtitles(vtt, { target: 'VTT', speed: 2 }).text, /00:00:01\.000 --> 00:00:02\.000\nA <00:00:01\.500>B/);
  const ass = '[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:02.00,0:00:04.00,Default,{\\k50}La {\\kf100}la\n';
  assert.match(convertSubtitles(ass, { target: 'ASS', speed: 2 }).text, /0:00:01\.00,0:00:02\.00,Default,\{\\k25\}La \{\\kf50\}la/);
  assert.match(convertSubtitles(ass, { target: 'ASS', shift: 1000 }).text, /0:00:03\.00,0:00:05\.00,Default,\{\\k50\}La \{\\kf100\}la/);
});
test('the undo history names the states of all its steps', () => {
  let value = 1;
  const history = createHistory({ capture: () => ({ value }), restore: (state) => { ({ value } = state); } });
  history.reset();
  value = 2;
  history.commit('Two');
  history.undo();
  assert.deepEqual(history.states, [{ value: 1 }, { value: 2 }]);
});
