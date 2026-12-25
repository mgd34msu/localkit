import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateVision, VISION } from '../../src/shared/color-vision.js';
import { tools } from '../../src/tools/media.js';

test('color vision is simulated in linear light with the published matrices', () => {
  const pixels = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [200, 150, 40], [230, 230, 230], [0, 0, 0], [255, 255, 255]];
  // What Chromium shows for the same colors with Emulation.setEmulatedVisionDeficiency
  const shown = {
    Protanopia: [[109, 95, 0], [255, 229, 0], [0, 89, 255], [171, 151, 17]],
    Deuteranopia: [[163, 144, 0], [239, 214, 58], [0, 61, 251], [182, 163, 46]],
    Tritanopia: [[255, 0, 15], [0, 247, 217], [0, 107, 150], [218, 135, 129]],
    Achromatopsia: [[127, 127, 127], [220, 220, 220], [76, 76, 76], [158, 158, 158]],
  };
  for (const [name, wanted] of Object.entries(shown)) {
    const data = Uint8ClampedArray.from(pixels.flatMap((pixel) => [...pixel, 128]));
    simulateVision(data, name);
    [...wanted, ...pixels.slice(4)].forEach((colour, i) => {
      colour.forEach((value, c) => assert.ok(Math.abs(data[i * 4 + c] - value) <= 1, `${name}, pixel ${i}: ${data.slice(i * 4, i * 4 + 3)}, not ${colour}`));
      assert.equal(data[i * 4 + 3], 128, 'Transparency');
    });
  }
  // Grey stays grey, and the milder forms lie between the picture and the strong ones.
  for (const matrix of Object.values(VISION)) for (const row of [0, 3, 6]) assert.ok(Math.abs(matrix[row] + matrix[row + 1] + matrix[row + 2] - 1) < 1e-5);
  for (const [mild, strong] of [['Protanomaly', 'Protanopia'], ['Deuteranomaly', 'Deuteranopia'], ['Tritanomaly', 'Tritanopia'], ['Achromatomaly', 'Achromatopsia']]) {
    const change = (name) => VISION[name].reduce((sum, value, i) => sum + Math.abs(value - (i % 4 ? 0 : 1)), 0);
    assert.ok(change(mild) > change(strong) * 0.15 && change(mild) < change(strong) * 0.75, `${mild}: ${change(mild)}, ${strong}: ${change(strong)}`);
  }
});

const samplesOf = async (values) => {
  const { files: [file] } = await tools['tone-generator'].run({ seconds: 1.2, volume: 30, ...values });
  return new Int16Array((await file.blob.arrayBuffer()).slice(44)).subarray(4410, 48510);
};
// How strong one frequency is in a second of sound
const strengthAt = (samples, frequency) => {
  let re = 0, im = 0;
  samples.forEach((value, i) => { const angle = 2 * Math.PI * frequency * i / 44100; re += value * Math.cos(angle); im += value * Math.sin(angle); });
  return Math.hypot(re, im) / 22050 / 32767;
};
const decibels = (value) => 20 * Math.log10(value);
test('tones have no parts below their own frequency and keep their overtones', async () => {
  for (const [shape, second, third] of [['Square', -Infinity, 1 / 3], ['Sawtooth', 1 / 2, 1 / 3], ['Triangle', -Infinity, 1 / 9], ['Sine', -Infinity, 0]]) {
    const samples = await samplesOf({ frequency: 5000, shape }), tone = strengthAt(samples, 5000);
    for (const wrong of [900, 4100, 9100, 14100]) assert.ok(decibels(strengthAt(samples, wrong) / tone) < -90, `${shape}: ${wrong} Hz`);
    for (const [frequency, share] of [[10000, second], [15000, third]]) if (share > 0) assert.ok(Math.abs(strengthAt(samples, frequency) / tone - share) < 0.002, `${shape}: ${frequency} Hz`);
  }
  // As loud as in version 1.1.0, unless the wave would be cut off.
  assert.ok(Math.abs(strengthAt(await samplesOf({ frequency: 440, shape: 'Square' }), 440) - 0.3 * 4 / Math.PI) < 0.001);
  const loud = await samplesOf({ frequency: 5000, shape: 'Square', volume: 100 });
  for (const wrong of [900, 9100]) assert.ok(decibels(strengthAt(loud, wrong) / strengthAt(loud, 5000)) < -90, `${wrong} Hz at full volume`);
});

// ---- The length of recordings

const { withLength } = await import('../../src/shared/webm-length.js');
const part = (id, content, size = [0x10 | content.length >>> 24, content.length >> 16 & 255, content.length >> 8 & 255, content.length & 255]) => [...id, ...size, ...content];
const text = (value) => [...new TextEncoder().encode(value)];
const unknown = [1, 255, 255, 255, 255, 255, 255, 255];
const block = (track, time, key = true, fill = 20) => part([0xa3], [0x80 | track, time >> 8 & 255, time & 255, key ? 0x80 : 0, ...new Array(fill).fill(7)]);
const HEADER = part([0x1a, 0x45, 0xdf, 0xa3], part([0x42, 0x82], text('webm')));
// Like a browser: no length, and parts that do not say how long they are
function recording({ info = [], tracks = [[1, 1], [2, 2]], clusters, clusterSize = unknown }) {
  const before = [
    ...part([0x15, 0x49, 0xa9, 0x66], [...part([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40]), ...info]),
    ...part([0x16, 0x54, 0xae, 0x6b], tracks.flatMap(([number, type]) => part([0xae], [...part([0xd7], [number]), ...part([0x83], [type])]))),
  ];
  const parts = clusters.map(([time, ...blocks]) => part([0x1f, 0x43, 0xb6, 0x75], [...part([0xe7], [time >> 16, time >> 8 & 255, time & 255]), ...blocks.flat()], clusterSize));
  return new Blob([new Uint8Array([...HEADER, 0x18, 0x53, 0x80, 0x67, ...unknown, ...before, ...parts.flat()])], { type: 'video/webm' });
}
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
const indexOf = (bytes, wanted, from = 0) => { for (let i = from; i < bytes.length; i++) if (wanted.every((byte, k) => bytes[i + k] === byte)) return i; return -1; };
const lengthIn = (bytes) => { const at = indexOf(bytes, [0x44, 0x89]); return at < 0 ? null : new DataView(bytes.buffer).getFloat64(at + 10); };

test('a WebM recording gets its length and places to jump to, and its pictures and sound stay as they are', async () => {
  const clusters = [0, 1000, 2000].map((time) => [time, block(1, 0), ...[100, 200, 900].map((at) => block(1, at, false)), ...[10, 70, 930].map((at) => block(2, at))]);
  const old = recording({ clusters }), made = await withLength(old), before = await bytesOf(old), after = await bytesOf(made);
  assert.equal(made.type, 'video/webm');
  // The last block begins at 2930, and the one before it was 860 long: at most 100 are added.
  assert.equal(lengthIn(after), 3030);
  const first = [0x1f, 0x43, 0xb6, 0x75], start = indexOf(after, first);
  assert.deepEqual(after.slice(start), before.slice(indexOf(before, first)));
  // Each place in the list is the beginning of a cluster, counted from the content of the segment.
  const content = indexOf(after, [0x18, 0x53, 0x80, 0x67]) + 12, places = [];
  for (let at = indexOf(after, [0xf1, 1]); at > 0 && at < start; at = indexOf(after, [0xf1, 1], at + 1)) places.push(after.slice(at + 9, at + 17).reduce((sum, byte) => sum * 256 + byte, 0));
  assert.equal(places.length, 3);
  for (const place of places) assert.deepEqual([...after.slice(content + place, content + place + 4)], first);
});
test('the length of a recording comes from its last block, or from the clock when a picture stood still', async () => {
  const clusters = [[0, block(1, 0), block(1, 40, false)]], screen = { tracks: [[1, 1]], clusters };
  assert.equal(lengthIn(await bytesOf(await withLength(recording(screen)))), 80);
  assert.equal(lengthIn(await bytesOf(await withLength(recording(screen), 9000))), 9000);
  // With sound the sound counts, because it never stops.
  assert.equal(lengthIn(await bytesOf(await withLength(recording({ clusters: [[0, block(1, 0), block(2, 60), block(2, 120)]] }), 9000))), 180);
  // Clusters that say how long they are, and a recording whose end is cut off
  const known = recording({ clusters: [[0, block(1, 0)], [70000, block(1, 0), block(1, 50)]], clusterSize: undefined });
  assert.equal(lengthIn(await bytesOf(await withLength(known))), 70100);
  assert.equal(lengthIn(await bytesOf(await withLength(known.slice(0, known.size - 5)))), 70100);
});
test('a file that has a length, is of another kind or is damaged stays as it is', async () => {
  const has = recording({ info: part([0x44, 0x89], [0x40, 0x8f, 0x40, 0, 0, 0, 0, 0]), clusters: [[0, block(1, 0), block(1, 40)]] });
  assert.equal(await withLength(has), has);
  for (const bytes of [[], [0], [0, 0, 0, 24, ...text('ftypmp42')], text('RIFF1234WAVE'), HEADER, [...HEADER, 0x18, 0x53, 0x80, 0x67, ...unknown], new Array(50).fill(255)]) {
    const file = new Blob([new Uint8Array(bytes)]);
    assert.equal(await withLength(file), file);
  }
  const none = recording({ clusters: [] });
  assert.equal(await withLength(none), none);
});
