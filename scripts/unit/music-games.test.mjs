import test from 'node:test';
import assert from 'node:assert/strict';
import { CHORD_QUALITIES, chordNotes, estimateKey, estimateTempo, guitarChord, noteAbove, pitchOf } from '../../src/shared/music.js';

const roots = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'];
const semitones = { Major: [0, 4, 7], Minor: [0, 3, 7], 7: [0, 4, 7, 10], Maj7: [0, 4, 7, 11], Min7: [0, 3, 7, 10], Sus4: [0, 5, 7], Dim: [0, 3, 6], Aug: [0, 4, 8], Power: [0, 7] };
const natural = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const value = name => (natural[name[0]] + (name.match(/#/g) || []).length - (name.match(/b/g) || []).length + 24) % 12;
const sorted = list => [...new Set(list)].sort((a, b) => a - b);

test('LK-264 LK-693 every guitar shape sounds the notes of its chord and only those', () => {
  const strings = [4, 9, 2, 7, 11, 4];
  for (const root of roots) for (const quality of CHORD_QUALITIES) {
    const want = sorted(semitones[quality].map(step => (value(root) + step) % 12));
    const { base, frets } = guitarChord(root, quality);
    const played = frets.flatMap((fret, i) => fret === null ? [] : [(strings[i] + fret) % 12]);
    assert.deepEqual(sorted(played), want, `${root} ${quality}`);
    assert.equal(played[0], value(root), `${root} ${quality} has its root in the bass`);
    assert.deepEqual(sorted(chordNotes(root, quality).map(value)), want, `${root} ${quality} names`);
    const pressed = frets.filter(fret => fret > 0);
    assert.ok(Math.min(...pressed) >= base && Math.max(...pressed) < Math.max(1, base) + 5, `${root} ${quality} fits in five frets`);
  }
  assert.deepEqual(guitarChord('E', 'Major'), { base: 0, frets: [0, 2, 2, 1, 0, 0] });
  assert.deepEqual(guitarChord('E', 'Aug').frets, [0, 3, 2, 1, 1, 0]);
  assert.deepEqual(guitarChord('C', 'Major'), { base: 3, frets: [null, 3, 5, 5, 5, 3] });
});

test('LK-967 chord notes keep one letter per degree', () => {
  const cases = { 'C Minor': 'C Eb G', 'C 7': 'C E G Bb', 'A Dim': 'A C Eb', 'F Minor': 'F Ab C', 'F Sus4': 'F Bb C', 'G Minor': 'G Bb D', 'A Aug': 'A C# E#', 'Eb Major': 'Eb G Bb', 'Bb 7': 'Bb D F Ab', 'E Maj7': 'E G# B D#', 'C# Minor': 'C# E G#', 'D# Major': 'D# F## A#', 'Eb Dim': 'Eb Gb Bbb' };
  for (const [chord, notes] of Object.entries(cases)) assert.equal(chordNotes(...chord.split(' ')).join(' '), notes, chord);
  assert.equal(noteAbove('B', 1, 1), 'C');
  assert.equal(pitchOf('Cb'), 11);
  assert.equal(pitchOf('B#'), 0);
});

const rate = 11025;
// A track of short sounds, one per beat, placed between the samples where needed.
function track(bpm, seconds, hits) {
  const samples = new Float32Array(rate * seconds);
  const beat = 60 / bpm;
  for (let n = 0; n * beat < seconds; n++) for (const { every = 1, on = 0, part = 0, loud = 0.8, pitch = 1000, decay = 0.01 } of hits) {
    if (n % every !== on) continue;
    const start = (n + part) * beat * rate;
    for (let i = Math.ceil(start); i < Math.min(samples.length, start + decay * rate * 6); i++) samples[i] += loud * Math.exp((start - i) / rate / decay) * Math.sin(2 * Math.PI * pitch * (i - start) / rate);
  }
  return samples;
}
const near = (samples, bpm, name) => {
  const got = estimateTempo(samples, rate);
  assert.ok(Math.abs(got - bpm) < 0.1, `${name} at ${bpm} read ${got}`);
};

test('LK-694 tempo of clicks from 60 to 180 beats per minute', () => {
  for (const bpm of [60, 71, 82, 90, 99.3, 110, 119, 120, 121, 125, 127.5, 128, 133.33, 140, 150, 163, 174, 180]) near(track(bpm, 10, [{}]), bpm, 'clicks');
});

test('LK-694 tempo of drum patterns, also over a held bass note', () => {
  const kick = { pitch: 55, decay: 0.08 };
  for (const bpm of [90, 120, 128, 140]) {
    near(track(bpm, 10, [kick]), bpm, 'bass drum');
    near(track(bpm, 10, [{ every: 4, pitch: 1500 }, { loud: 0.4 }]), bpm, 'four beats, the first louder');
    near(track(bpm, 10, [kick, { part: 0.5, loud: 0.3, pitch: 4000 }]), bpm, 'drum with off-beats');
    const band = track(bpm, 10, [{ ...kick, every: 2 }, { every: 2, on: 1, loud: 0.5, pitch: 1900, decay: 0.04 }, { loud: 0.3, pitch: 5000 }, { part: 0.5, loud: 0.3, pitch: 5000 }]);
    near(band.map((value, i) => value + 0.3 * Math.sin(2 * Math.PI * 65 * i / rate) + 0.1 * Math.sin(2 * Math.PI * 262 * i / rate)), bpm, 'drums, hi-hat and bass');
  }
  assert.equal(estimateTempo(Float32Array.from({ length: rate * 5 }, (_, i) => 0.5 * Math.sin(2 * Math.PI * 440 * i / rate)), rate), null, 'a held note has no tempo');
});

test('LK-694 silence and very short clips have no tempo', () => {
  assert.equal(estimateTempo(new Float32Array(rate * 5), rate), null);
  assert.equal(estimateTempo(new Float32Array(0), rate), null);
  assert.equal(estimateTempo(track(120, 1, [{}]).subarray(0, 2000), rate), null);
});

test('LK-967 keys have their usual names and a match that tells music from noise', () => {
  const scale = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 11] };
  const chroma = (root, mode) => Array.from({ length: 12 }, (_, i) => (scale[mode].includes((i - root + 12) % 12) ? 2 : 0) + (i === root ? 2 : 0) + (i === (root + 7) % 12 ? 1 : 0));
  assert.equal(estimateKey(chroma(3, 'major')).key, 'Eb major');
  assert.equal(estimateKey(chroma(10, 'minor')).key, 'Bb minor');
  assert.equal(estimateKey(chroma(1, 'minor')).key, 'C# minor');
  for (let root = 0; root < 12; root++) for (const mode of ['major', 'minor']) {
    const { key, match } = estimateKey(chroma(root, mode));
    assert.equal(value(key.split(' ')[0]), root);
    assert.equal(key.split(' ')[1], mode);
    assert.ok(match > 0.8);
  }
  assert.ok(estimateKey([10, 10.1, 10, 9.9, 10, 10, 10.1, 10, 9.9, 10, 10, 10.1]).match < 0.7);
  assert.equal(estimateKey(new Array(12).fill(0)), null);
});
