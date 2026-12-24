import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fitFades, gainOf, peakOf, stereoOf, waveform, wavBlob, wavParts } from '../../src/shared/sound.js';
import { createHistory, sameState } from '../../src/shared/studio.js';

const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: expected ${expected}, got ${actual}`);

test('LK-355 the peak of a sound comes from every sample of every channel', () => {
  for (const at of [0, 1, 7, 15, 17, 999]) for (const channel of [0, 1]) {
    const channels = [new Float32Array(1000).fill(0.05), new Float32Array(1000).fill(0.05)];
    channels[channel][at] = -0.9;
    near(peakOf(channels), 0.9, `sample ${at}, channel ${channel}`);
  }
  assert.equal(peakOf([]), 0);
  near(gainOf(-1), 0.8912509, '-1 dBFS');
});
test('LK-776 a waveform finds a single loud sample in any channel, at the edges of a range too', () => {
  const channels = [new Float32Array(5000), new Float32Array(5000)];
  channels[1][1234] = -0.5;
  channels[0][4999] = 0.25;
  const peak = waveform(channels);
  assert.deepEqual([[0, 5000], [1234, 1235], [1000, 1234], [1235, 4999], [1235, 5000], [256, 1280], [1234.4, 1234.6], [6000, 7000], [10, 10]].map(([from, to]) => peak(from, to)), [0.5, 0.5, 0, 0, 0.25, 0.5, 0.5, 0, 0]);
  // Against a plain search.
  const noise = Float32Array.from({ length: 3000 }, (_, i) => ((i * 7919) % 1009) / 1009 - 0.5);
  const fast = waveform([noise]);
  for (let from = 0; from < 3000; from += 97) for (const width of [1, 100, 256, 700]) {
    assert.equal(fast(from, from + width), noise.slice(from, from + width).reduce((most, value) => Math.max(most, Math.abs(value)), 0));
  }
});
test('LK-352 fades that are longer than the clip meet instead of cutting each other off', () => {
  assert.deepEqual(fitFades(3, 2, 2), [1.5, 1.5]);
  assert.deepEqual(fitFades(3, 5, 1), [2.5, 0.5]);
  assert.deepEqual(fitFades(3, 1, 0.5), [1, 0.5]);
  assert.deepEqual(fitFades(3, 0, 0), [0, 0]);
  assert.deepEqual(fitFades(3, 9, 0), [3, 0]);
});
test('LK-356 a WAV file holds every channel, and 16-bit sound comes back unchanged', async () => {
  const values = [0, 1, -1, 2, 12345, -12345, 32767, -32768];
  const channels = Array.from({ length: 6 }, (_, channel) => Float32Array.from(values, (value) => (channel === 2 ? value : 0) / (value < 0 ? 32768 : 32767)));
  const bytes = Buffer.from(await wavBlob(channels, 48000).arrayBuffer());
  assert.equal(bytes.length, 44 + 6 * 2 * values.length);
  assert.deepEqual([bytes.toString('latin1', 0, 4), bytes.readUInt32LE(4), bytes.toString('latin1', 8, 16), bytes.readUInt16LE(22), bytes.readUInt32LE(24), bytes.readUInt32LE(28), bytes.readUInt16LE(32), bytes.toString('latin1', 36, 40), bytes.readUInt32LE(40)], ['RIFF', bytes.length - 8, 'WAVEfmt ', 6, 48000, 576000, 12, 'data', bytes.length - 44]);
  for (const [i, value] of values.entries()) for (let channel = 0; channel < 6; channel++) assert.equal(bytes.readInt16LE(44 + (i * 6 + channel) * 2), channel === 2 ? value : 0);
});
test('a WAV file applies the gain, limits what is too loud and can be made in parts', () => {
  const loud = [Float32Array.of(0.25, -0.75, 0.75, 0)];
  assert.deepEqual([...[...wavParts(loud, 8000, 2)][1]], [16384, -32768, 32767, 0]);
  const parts = [...wavParts([new Float32Array(2 ** 20 + 5)], 8000)];
  assert.deepEqual(parts.map((part) => part.byteLength), [44, 2 ** 21, 10]);
  assert.throws(() => [...wavParts([{ length: 2 ** 31 }, { length: 2 ** 31 }], 44100)], /up to 4 GB, which is 6 hours/);
});
test('sound with a number of channels that browsers do not mix keeps its centre and rear', () => {
  const tone = (count, at) => Array.from({ length: count }, (_, i) => new Float32Array(2).fill(i === at ? 1 : 0));
  for (const count of [1, 2, 4, 6]) assert.equal(stereoOf(tone(count, 0)), null);
  for (const [count, at, left, right] of [[3, 2, 0.70711, 0.70711], [5, 3, 0.70711, 0], [7, 4, 0.70711, 0.70711], [8, 2, 0.70711, 0.70711], [8, 0, 1, 0], [8, 1, 0, 1], [8, 3, 0, 0], [8, 5, 0, 0.70711], [8, 6, 0.70711, 0]]) {
    assert.deepEqual(stereoOf(tone(count, at)).map((data) => Number(data[1].toFixed(5))), [left, right], `${count} channels, sound in ${at}`);
  }
});
test('Undo counts the memory of decoded sound and compares it by identity', () => {
  const sound = () => ({ length: 1000, numberOfChannels: 2, getChannelData() {} });
  const one = sound();
  assert.equal(sameState({ buffer: one }, { buffer: one }), true);
  assert.equal(sameState({ buffer: one }, { buffer: sound() }), false);
  let state = { buffer: one };
  const history = createHistory({ capture: () => ({ ...state }), restore() {}, maxBytes: 20000 });
  history.reset();
  for (let i = 0; i < 5; i++) { state = { buffer: sound() }; history.commit('Change'); }
  assert.ok(history.bytes >= 8000 && history.bytes <= 20000, String(history.bytes));
  assert.ok(history.steps.length < 5);
});
test('LK-357 the engine reads sound that the app made without copying it, whatever its size', async () => {
  const [media, studio] = await Promise.all(['shared/media.js', 'suite-audio.js'].map((file) => readFile(new URL('../../src/' + file, import.meta.url), 'utf8')));
  assert.match(media, /if \(!inPlace && files\.reduce/);
  assert.match(studio, /inPlace: true/);
});
