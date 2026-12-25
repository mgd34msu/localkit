// Sample rates stated in sound files, messages of the media engine, Stop, encodings of subtitles and style commands in SRT files.
import assert from 'node:assert/strict';
import test from 'node:test';
import { audioArgs, engineMessage } from '../../src/shared/media.js';
import { sampleRateOf } from '../../src/shared/sound.js';
import * as stop from '../../src/shared/stop.js';
import { convertSubtitles } from '../../src/shared/subtitle-files.js';
import * as subtitles from '../../src/shared/subtitles.js';

const bytes = (...parts) => new Uint8Array(Buffer.concat(parts.map((part) => typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part))));
const uint = (value, size) => { const data = Buffer.alloc(size); data.writeUIntBE(value, 0, size); return data; };
const box = (name, ...parts) => { const inside = bytes(...parts); return bytes(uint(inside.length + 8, 4), name, inside); };
// The rate stands in the settings of the codec, and for up to 65535 also in the entry.
const settings = {
  mp4a: (rate) => box('esds', uint(0, 4), [3, 22, 0, 0, 0, 4, 17, 0x40], Buffer.alloc(12), [5, 2], uint((2 << 11) | ([96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050].indexOf(rate) << 7) | (2 << 3), 2)),
  fLaC: (rate) => box('dfLa', uint(0, 4), uint(0x80000022, 4), Buffer.alloc(10), uint(rate * 16 + 3, 3), Buffer.alloc(21)),
};
const sound = (codec, rate, stated = rate) => box('stsd', uint(0, 4), uint(1, 4), box(codec, Buffer.alloc(6), uint(1, 2), Buffer.alloc(8), uint(2, 2), uint(16, 2), Buffer.alloc(4), uint(stated, 2), uint(0, 2), settings[codec]?.(rate) || Buffer.alloc(8)));
const track = (kind, table) => box('trak', box('mdia', box('hdlr', Buffer.alloc(8), kind, Buffer.alloc(12)), box('minf', box('stbl', table))));
const film = (codec, rate) => bytes(box('ftyp', 'isom', uint(0, 4)), box('mdat', Buffer.alloc(50)), box('moov', track('vide', box('stsd', Buffer.alloc(60))), track('soun', sound(codec, rate))));
const element = (id, ...parts) => { const inside = bytes(...parts); return bytes(uint(id, Math.ceil(id.toString(16).length / 2)), uint(0x4000 | inside.length, 2), inside); };
const float = (value) => { const data = Buffer.alloc(8); data.writeDoubleBE(value); return data; };
const web = (codec, ...rates) => bytes(element(0x1a45dfa3, 'webm'), uint(0x18538067, 4), [0x01, 255, 255, 255, 255, 255, 255, 255], element(0x1654ae6b, element(0xae, element(0x83, [1])), element(0xae, element(0x83, [2]), element(0x86, codec), element(0xe1, ...rates))));

test('the sample rate of MP4, WebM and AAC files is read from the file', () => {
  assert.equal(sampleRateOf(film('mp4a', 32000)), 32000);
  assert.equal(sampleRateOf(film('fLaC', 22050)), 22050);
  assert.equal(sampleRateOf(film('Opus', 16000)), 48000);
  assert.equal(sampleRateOf(web('A_VORBIS', element(0xb5, float(44100)))), 44100);
  assert.equal(sampleRateOf(web('A_OPUS', element(0xb5, float(16000)))), 48000);
  assert.equal(sampleRateOf(web('A_AAC', element(0xb5, float(22050)), element(0x78b5, float(44100)))), 44100);
  const frame = bytes([0xff, 0xf1, 0x54, 0x80, 0x02, 0x1f, 0xfc], Buffer.alloc(9)); // 32 kHz, 16 bytes
  assert.equal(sampleRateOf(bytes(frame, frame, frame)), 32000);
});
test('a rate that is not certain is not stated', () => {
  for (const file of [film('mp4a', 22050), film('ac-3', 48000), film('mp4a', 32000).subarray(0, 60), web('A_AAC', element(0xb5, float(22050))), bytes('ftyp'), new Uint8Array(0)]) assert.equal(sampleRateOf(file), 0);
  // A box whose length is 0 or too small must not keep the search going forever.
  assert.equal(sampleRateOf(bytes(uint(16, 4), 'ftypisom', uint(0, 4), uint(3, 4), 'moov', Buffer.alloc(20))), 0);
});
test('a file that holds something else gets one plain message', () => {
  for (const line of ['[mp3 @ 0x1] Failed to read frame size: Could not seek to 1280.', '[in#0 @ 0x2] Cannot determine format of input stream 0:0 after EOF', 'input-0.mp3: Invalid argument', 'inputs/input-0.aac: End of file']) assert.equal(engineMessage(['ffmpeg version 5.1.4', line]), 'The file is damaged or not in a format this tool can read.', line);
  assert.match(engineMessage(['output.mp4: Invalid argument']), /could not finish: output\.mp4: Invalid argument/);
});
test('the middle speaker behind the listener keeps its own channel in Opus files', () => {
  const layout = (channels, name) => audioArgs('OPUS', { channels, layout: name }).join(' ');
  for (const [channels, name] of [[6, '6.0'], [6, 'hexagonal'], [7, '6.1']]) assert.match(layout(channels, name), /-channel_layout:a:0 6\.1 -mapping_family:a:0 1/);
  assert.match(layout(6, '5.1'), /-channel_layout:a:0 5\.1/);
  assert.doesNotMatch(layout(2, 'stereo'), /mapping_family/);
});
test('work on many files ends when it is stopped', () => {
  const control = new AbortController();
  stop.checkStop(control.signal); stop.checkStop();
  control.abort();
  assert.throws(() => stop.checkStop(control.signal), stop.Stopped);
});
test('the chosen encoding counts only for subtitles that are not UTF-8', () => {
  const old = bytes([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]), modern = new TextEncoder().encode('Привет');
  assert.equal(subtitles.subtitleText(old, 'windows-1251'), 'Привет');
  assert.equal(subtitles.subtitleText(old, 'Automatic'), 'Ïðèâåò');
  for (const encoding of [undefined, 'Automatic', 'windows-1251', 'gbk']) assert.equal(subtitles.subtitleText(modern, encoding), 'Привет');
  for (const [encoding] of subtitles.subtitleEncodings.slice(1)) assert.ok(new TextDecoder(encoding), encoding);
});
test('style commands in an SRT file reach the ASS file and are reported for other formats', () => {
  const source = '1\n00:00:01,000 --> 00:00:02,000\n{\\pos(160,60)\\c&H0000FF&}Red <i>there</i> {\\k20}now {1}\n';
  const { text, lost } = convertSubtitles(source, { name: 'a.srt', target: 'ASS' });
  assert.match(text, /\{\\pos\(160,60\)\\c&H0000FF&\}Red \{\\i1\}there \{\\i0\}\{\\k20\}now /);
  assert.deepEqual(lost, []);
  const plain = convertSubtitles(source, { name: 'a.srt', target: 'VTT' });
  assert.match(plain.text, /\nRed <i>there <\/i>now \{1\}/);
  assert.deepEqual([...plain.lost].sort(), ['colours and fonts', 'exact positions', 'fades, movement and karaoke timing']);
});
