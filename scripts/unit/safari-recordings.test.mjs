// What Safari does wrong when it records.
import assert from 'node:assert/strict';
import test from 'node:test';
import { withLength } from '../../src/shared/webm-length.js';

const number = (value) => [value >>> 24, value >> 16 & 255, value >> 8 & 255, value & 255];
const box = (name, ...content) => [...number(content.flat().length + 8), ...[...name].map((letter) => letter.charCodeAt()), ...content.flat()];
const list = (durations) => box('trun', number(0x301), number(durations.length), number(100), ...durations.flatMap((duration) => [number(duration), number(5000)]));
const part = (...lists) => box('moof', box('mfhd', number(0), number(1)), ...lists.map((durations) => box('traf', box('tfhd', number(0x20008), number(1), number(40)), list(durations))));
const film = (...parts) => new Blob([new Uint8Array([...box('ftyp', number(0)), ...box('moov'), ...parts.flatMap((lists) => [...part(...lists), ...box('mdat', number(7), number(0xffffffff))])])], { type: 'video/mp4' });
const bytes = async (blob) => [...new Uint8Array(await blob.arrayBuffer())];

test('the last picture of a part in a recording of Safari has no endless duration', async () => {
  const wrong = film([[28, 27, 0xffffffff], [1024, 1024]], [[30, 30]], [[0xffffffff]]);
  const mended = await withLength(wrong);
  assert.deepEqual(await bytes(mended), await bytes(film([[28, 27, 27], [1024, 1024]], [[30, 30]], [[40]])));
  assert.equal(mended.type, 'video/mp4');
  // Any other file stays as it is, also one that is cut off.
  for (const right of [film([[28, 27]]), new Blob([]), new Blob(['no film']), wrong.slice(0, 60)]) assert.equal(await withLength(right), right);
});
