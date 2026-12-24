// Note names, guitar chord shapes, and tempo and key estimates from sound. No page access.
import { extent } from './numbers.js';

const LETTERS = 'CDEFGAB';
const NATURALS = [0, 2, 4, 5, 7, 9, 11];
// Notes from the lowest string to the highest: E A D G B E.
export const GUITAR_STRINGS = ['E', 'A', 'D', 'G', 'B', 'e'];

// ---- Notes ----

// 'C' is 0, 'B' is 11. Any number of sharps (#) or flats (b) may follow the letter.
export function pitchOf(name) {
  const shift = [...name.slice(1)].reduce((sum, sign) => sum + (sign === '#' ? 1 : -1), 0);
  return (((NATURALS[LETTERS.indexOf(name[0])] + shift) % 12) + 12) % 12;
}
// The note a number of letters and semitones above another: ('C', 2, 3) is Eb, ('A', 4, 8) is E#.
export function noteAbove(root, letters, semitones) {
  const letter = LETTERS[(LETTERS.indexOf(root[0]) + letters) % 7];
  const shift = ((pitchOf(root) + semitones - pitchOf(letter) + 18) % 12) - 6;
  return letter + (shift < 0 ? 'b' : '#').repeat(Math.abs(shift));
}

// ---- Chords ----

// Letters and semitones above the root for every note of a chord.
const CHORDS = {
  Major: [[0, 0], [2, 4], [4, 7]],
  Minor: [[0, 0], [2, 3], [4, 7]],
  7: [[0, 0], [2, 4], [4, 7], [6, 10]],
  Maj7: [[0, 0], [2, 4], [4, 7], [6, 11]],
  Min7: [[0, 0], [2, 3], [4, 7], [6, 10]],
  Sus4: [[0, 0], [3, 5], [4, 7]],
  Dim: [[0, 0], [2, 3], [4, 6]],
  Aug: [[0, 0], [2, 4], [4, 8]],
  Power: [[0, 0], [4, 7]],
};
export const CHORD_QUALITIES = ['Major', 'Minor', '7', 'Maj7', 'Min7', 'Sus4', 'Dim', 'Aug', 'Power'];
// Movable shapes, lowest string first, with the root on the lowest string or on the A string. null is a string that is not played.
const E_SHAPES = { Major: [0, 2, 2, 1, 0, 0], Minor: [0, 2, 2, 0, 0, 0], 7: [0, 2, 0, 1, 0, 0], Maj7: [0, 2, 1, 1, 0, 0], Min7: [0, 2, 0, 0, 0, 0], Sus4: [0, 2, 2, 2, 0, 0], Aug: [0, 3, 2, 1, 1, 0], Power: [0, 2, 2, null, null, null] };
const A_SHAPES = { Major: [null, 0, 2, 2, 2, 0], Minor: [null, 0, 2, 2, 1, 0], 7: [null, 0, 2, 0, 2, 0], Maj7: [null, 0, 2, 1, 2, 0], Min7: [null, 0, 2, 0, 1, 0], Sus4: [null, 0, 2, 2, 3, 0], Dim: [null, 0, 1, 2, 1, null], Power: [null, 0, 2, 2, null, null] };

export const chordNotes = (root, quality) => CHORDS[quality].map(([letters, semitones]) => noteAbove(root, letters, semitones));
// The position the shape starts at, and the real fret for every string. 0 is an open string.
export function guitarChord(root, quality) {
  const eFret = (pitchOf(root) + 8) % 12, aFret = (pitchOf(root) + 3) % 12;
  const low = quality === 'Aug' || (quality !== 'Dim' && eFret <= 7);
  const base = low ? eFret : aFret;
  return { base, frets: (low ? E_SHAPES : A_SHAPES)[quality].map(fret => fret === null ? null : base + fret) };
}

// ---- Tempo ----

// A copy without everything above a frequency (second-order Butterworth filter).
function lowpass(samples, rate, frequency) {
  const angle = 2 * Math.PI * frequency / rate, slope = Math.sin(angle) / Math.SQRT2, turn = Math.cos(angle);
  const gain = (1 - turn) / 2 / (1 + slope), back1 = -2 * turn / (1 + slope), back2 = (1 - slope) / (1 + slope);
  const out = new Float32Array(samples.length);
  let in1 = 0, in2 = 0, out1 = 0, out2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const value = gain * (samples[i] + 2 * in1 + in2) - back1 * out1 - back2 * out2;
    in2 = in1; in1 = samples[i]; out2 = out1; out1 = value; out[i] = value;
  }
  return out;
}
// Beats per minute, between 40 and 200, of single-channel samples. null when there is no beat to measure.
export function estimateTempo(samples, rate) {
  const hop = Math.round(rate / 200), size = hop * 8;
  const envelopeRate = rate / hop;
  // Loudness every 5 ms, measured over 40 ms that fade in and out so that held notes give a steady value.
  const fade = Float64Array.from({ length: size }, (_, i) => (1 - Math.cos(2 * Math.PI * (i + 0.5) / size)) / size);
  const loudness = band => {
    const envelope = new Float64Array(Math.max(0, Math.floor((band.length - size) / hop) + 1));
    for (let step = 0; step < envelope.length; step++) {
      let sum = 0;
      for (let i = 0, from = step * hop; i < size; i++) sum += band[from + i] * band[from + i] * fade[i];
      envelope[step] = Math.sqrt(sum);
    }
    return envelope;
  };
  const peak = extent(loudness(samples))[1];
  if (!(peak > 1e-6)) return null;
  // Rises in loudness, added up over four frequency bands so that a held bass note does not hide the drums.
  // Counted in proportion, so that a soft drum weighs almost as much as a loud one.
  const rises = new Float64Array(Math.floor((samples.length - size) / hop) + 1);
  let below = new Float32Array(samples.length);
  for (const limit of [150, 600, 2400, Infinity]) {
    const upTo = limit < rate / 2 ? lowpass(samples, rate, limit) : samples;
    const envelope = loudness(upTo.map((value, i) => value - below[i]));
    below = upTo;
    for (let i = 1; i < envelope.length; i++) rises[i] += Math.max(0, Math.log1p(10 * envelope[i] / peak) - Math.log1p(10 * envelope[i - 1] / peak));
  }
  const at = i => rises[i] || 0;
  if (!(extent(rises)[1] > 0.02)) return null;
  // Slightly blurred, so that beats which fall between two steps still line up.
  const onsets = rises.map((value, i) => (at(i - 2) + 2 * at(i - 1) + 3 * value + 2 * at(i + 1) + at(i + 2)) / 9);
  const mean = onsets.reduce((sum, value) => sum + value, 0) / (onsets.length || 1);
  for (let i = 0; i < onsets.length; i++) onsets[i] -= mean;
  const cache = new Map();
  const score = lag => {
    if (!cache.has(lag)) {
      let sum = 0;
      for (let i = lag; i < onsets.length; i++) sum += onsets[i] * onsets[i - lag];
      cache.set(lag, sum / (onsets.length - lag));
    }
    return cache.get(lag);
  };
  // The top of the curve through the best whole lag near `lag` and its two neighbours.
  const peakNear = (lag, reach) => {
    let best = Math.round(lag);
    for (let i = Math.ceil(lag - reach); i <= lag + reach; i++) if (score(i) > score(best)) best = i;
    const before = score(best - 1), top = score(best), after = score(best + 1);
    const bend = before - 2 * top + after;
    const shift = bend < 0 ? Math.max(-1, Math.min(1, (before - after) / (2 * bend))) : 0;
    return { lag: best + shift, score: top - (before - after) * shift / 4 };
  };
  const shortest = Math.floor(60 * envelopeRate / 200), longest = Math.min(Math.ceil(60 * envelopeRate / 40), Math.floor(onsets.length * 0.6));
  let best = null;
  for (let lag = shortest; lag <= longest; lag++) {
    if (score(lag) <= 0 || score(lag) < score(lag - 1) || score(lag) <= score(lag + 1)) continue;
    // Bars and pairs of beats repeat as well as single beats do, so prefer the speeds that people tap along to.
    const peak = peakNear(lag, 0);
    peak.weighted = peak.score * Math.exp(-0.5 * (Math.log2(60 * envelopeRate / peak.lag / 120)) ** 2);
    if (!best || peak.weighted > best.weighted) best = peak;
  }
  if (!best) return null;
  // Beats that all sound alike fit just as well when every second or third one is skipped. Take them all.
  for (const beats of [3, 2]) {
    if (best.lag / beats < shortest) continue;
    const single = peakNear(best.lag / beats, 1);
    if (single.score > best.score * 0.9) { best = single; break; }
  }
  const top = best.score;
  let beat = best.lag;
  // Measuring across 2, 4, 8 and more beats divides the remaining error by the same number.
  for (let beats = 2; beats <= 64 && beat * beats < onsets.length * 0.6; beats *= 2) {
    const far = peakNear(beat * beats, 2);
    if (far.score < top * 0.5) break;
    beat = far.lag / beats;
  }
  return 60 * envelopeRate / beat;
}

// ---- Key ----

// How well each scale degree fits a key (Krumhansl and Kessler).
const PROFILES = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
};
// The usual name of each key, the one with fewer sharps or flats.
const KEY_NAMES = {
  major: ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'],
  minor: ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'],
};
// The key that fits the loudness of the 12 notes from C to B best, with a match from 0 to 1. null for silence.
export function estimateKey(chroma) {
  const centred = list => { const mean = list.reduce((sum, value) => sum + value, 0) / 12; return list.map(value => value - mean); };
  const notes = centred(chroma);
  const size = Math.hypot(...notes);
  if (!(size > 0)) return null;
  let best = null;
  for (const [mode, profile] of Object.entries(PROFILES)) {
    const weights = centred(profile);
    for (let root = 0; root < 12; root++) {
      const match = notes.reduce((sum, value, i) => sum + value * weights[(i - root + 12) % 12], 0) / (size * Math.hypot(...weights));
      if (!best || match > best.match) best = { key: `${KEY_NAMES[mode][root]} ${mode}`, match };
    }
  }
  return best;
}
