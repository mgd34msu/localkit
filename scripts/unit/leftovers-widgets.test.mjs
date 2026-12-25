import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateKey, estimateTempo, tempoSteps, toneSteps } from '../../src/shared/music.js';
import { inTurns } from '../../src/shared/turns.js';

const rate = 11025;
const tones = (seconds, ...frequencies) => Float32Array.from({ length: seconds * rate }, (_, i) => frequencies.reduce((sum, frequency) => sum + 0.2 * Math.sin(2 * Math.PI * frequency * i / rate), 0));
const clicks = tones(20, 220).map((value, i) => value + (i % (rate / 2) < 60 ? 0.6 * Math.sin(i / 2) : 0));
const countOf = (steps) => { let count = 0; while (!steps.next().done) count++; return count; };

test('tempo and notes are read in short steps, with the same result', async () => {
  assert.equal(await inTurns(tempoSteps(clicks, rate)), estimateTempo(clicks, rate));
  assert.ok(Math.abs(estimateTempo(clicks, rate) - 120) < 0.1);
  // Twice as long a track has more steps, not longer ones.
  const longer = new Float32Array(clicks.length * 2);
  longer.set(clicks); longer.set(clicks, clicks.length);
  assert.ok(countOf(tempoSteps(longer, rate)) > countOf(tempoSteps(clicks, rate)) + 60);
  assert.equal(countOf(toneSteps(clicks, rate)), Math.ceil(clicks.length / 16384));
  await assert.rejects(inTurns(toneSteps(tones(60, 440), rate), { length: 0, signal: AbortSignal.abort() }), { name: 'AbortError' });
});
test('the loudest note is the one that sounds', async () => {
  for (const [frequency, note] of [[261.63, 0], [440, 9], [987.77, 11], [1244.51, 3]]) {
    const { chroma, all } = await inTurns(toneSteps(tones(5, frequency), rate));
    assert.equal(chroma.indexOf(Math.max(...chroma)), note, String(frequency));
    assert.ok(all >= chroma.reduce((sum, value) => sum + value, 0));
  }
  assert.equal(estimateKey((await inTurns(toneSteps(tones(5, 220, 261.63, 329.63), rate))).chroma).key, 'A minor');
});
test('texts that could not be stored are dropped by an import or by erasing', async () => {
  const values = new Map();
  globalThis.localStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); }, removeItem: (key) => { values.delete(key); } };
  globalThis.BroadcastChannel = class { addEventListener() {} postMessage() {} };
  const { announceChange, isStored, save, unstored } = await import('../../src/storage.js?widgets');
  unstored.set('scratchpad', { stored: '', text: 'typed' });
  announceChange();
  assert.equal(unstored.size, 0);
  assert.equal(isStored('draft:snippets'), false);
  save('draft:snippets', null);
  assert.equal(isStored('draft:snippets'), true);
});
