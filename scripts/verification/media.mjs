import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toolCommand } from './fixtures.mjs';
import { imageDimensions } from './images.mjs';

export const mediaInputs = {
  'audio-converter': { format: 'FLAC' },
  'video-converter': { format: 'WebM' },
  'video-compress': { w: 320 },
  'remove-silence': { files: 'silence.wav', seconds: 0.3 },
  'audio-fade': { from: 0.5, to: 0.5 },
};

function probe(path) {
  return JSON.parse(
    toolCommand('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path]),
  );
}
function pcm(path, start, seconds, rate = 16000, channels = 1) {
  const raw = toolCommand('ffmpeg', [
    '-v',
    'error',
    '-ss',
    String(start),
    '-i',
    path,
    '-t',
    String(seconds),
    '-f',
    's16le',
    '-ac',
    String(channels),
    '-ar',
    String(rate),
    'pipe:1',
  ]);
  return Array.from({ length: channels }, (_, channel) =>
    Array.from(
      { length: raw.length / (channels * 2) },
      (_, index) => raw.readInt16LE((index * channels + channel) * 2) / 32768,
    ),
  );
}
function frequency(samples, rate = 16000) {
  let hits = 0;
  for (let i = 1; i < samples.length; i++) if (samples[i - 1] <= 0 && samples[i] > 0) hits++;
  return (hits * rate) / samples.length;
}
const rms = (samples) => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
const near = (actual, expected, tolerance, label) =>
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected} ± ${tolerance}, got ${actual}`,
  );
function energy(samples, hz, rate = 16000) {
  return Math.hypot(
    ...[Math.sin, Math.cos].map((fn) =>
      samples.reduce((sum, sample, index) => sum + sample * fn(((index * hz) / rate) * 2 * Math.PI), 0),
    ),
  );
}
const videoDimensions = {
  'video-trim-widget': [640, 360],
  'chapter-editor': [640, 360],
  'video-joiner': [640, 360],
  'deinterlace-tool': [640, 360],
  'video-enhance': [640, 360],
  'subtitle-muxer': [640, 360],
  'subtitle-burner': [640, 360],
  'video-compare': [3840, 1080],
  'video-compress': [320, 180],
  'video-converter': [640, 360],
  'video-crop': [320, 200],
  'video-resize': [320, 180],
  'video-rotate': [360, 640],
  'video-speed': [640, 360],
  'video-trim': [640, 360],
  'deshake': [640, 360],
  'timelapse': [384, 256],
  'mute-video': [640, 360],
};
const audioDurations = {
  'audio-trim-widget': 1,
  'vocal-remover': 2,
  'ringtone-maker': 2,
  'audio-converter': 2,
  'audio-fade': 2,
  'audio-joiner': 3,
  'audio-pitch': 2,
  'audio-speed': 1.6,
  'audio-tempo': 1.6,
  'audio-trimmer': 0.75,
  'audio-volume': 2,
  'extract-audio': 2,
  'normalize-audio': 2,
  'remove-silence': 2,
  'reverse-audio': 2,
  'stereo-to-mono': 2,
  'tone-generator': 3,
  'noise-generator': 3,
  'binaural-beats': 3,
  'frequency-sweep': 3,
  'dtmf-generator': 1.04,
};
export async function verifyMedia(id, files, { output, fixture }) {
  if (id === 'webcam-photo') {
    assert.deepEqual(imageDimensions(files[0].bytes), [[640, 480]]);
    return true;
  }
  if (!Object.hasOwn(videoDimensions, id) && !Object.hasOwn(audioDurations, id) && !id.endsWith('-recorder'))
    return false;
  const { name, bytes } = files[0];
  const path = join(output, 'output-' + id + '-' + name);
  await writeFile(path, bytes);
  const info = probe(path);
  const audio = info.streams.find((stream) => stream.codec_type === 'audio');
  const video = info.streams.find((stream) => stream.codec_type === 'video');
  if (id.endsWith('-recorder')) {
    if (id === 'screen-recorder') assert.deepEqual([video.width, video.height], [320, 200]);
    if (id === 'webcam-recorder') assert.deepEqual([video.width, video.height], [640, 480]);
    if (id === 'voice-recorder') {
      assert.ok(audio);
      assert.equal(video, undefined);
    }
    return true;
  }
  if (Object.hasOwn(videoDimensions, id)) {
    assert.deepEqual([video.width, video.height], videoDimensions[id]);
    const duration = id === 'video-trim' ? 0.75 : id === 'video-trim-widget' ? 1 : id === 'video-speed' ? 2 / 1.5 : id === 'timelapse' ? 0.4 : 2;
    near(Number(info.format.duration), duration, 0.16, id + ' duration');
    assert.equal(Boolean(audio), id !== 'mute-video' && id !== 'timelapse');
    assert.equal(video.codec_name, id === 'video-converter' ? 'vp9' : 'h264');
    return true;
  }
  assert.ok(audio);
  assert.equal(video, undefined);
  assert.equal(audio.codec_name, id === 'audio-converter' ? 'flac' : id === 'ringtone-maker' ? 'mp3' : 'pcm_s16le');
  near(Number(info.format.duration), audioDurations[id], 0.12, id + ' duration');
  if (id === 'stereo-to-mono') assert.equal(audio.channels, 1);
  const input = join(fixture, 'sound.wav');
  const samples = pcm(path, 0.25, 0.25)[0];
  if (id === 'vocal-remover') assert.ok(rms(samples) < 0.01, 'Centered mono content should cancel out');
  else assert.ok(rms(samples) > 0.005 && Math.max(...samples.map(Math.abs)) < 1);
  if (
    [
      'audio-speed',
      'audio-tempo',
      'audio-pitch',
      'tone-generator',
      'audio-converter',
      'extract-audio',
    ].includes(id)
  ) {
    const hz = id === 'audio-speed' ? 550 : id === 'audio-pitch' ? 440 * 2 ** 0.25 : 440;
    near(frequency(samples), hz, 8, id + ' pitch');
  } else if (id === 'reverse-audio') {
    const from = pcm(input, 1.5, 0.25, 22050, 2);
    const to = pcm(path, 0.25, 0.25, 22050, 2);
    // Native seek snaps to a PCM sample boundary. Compare the waveform allowing a one-sample offset.
    const reversed = from[0].reverse();
    const errors = [-1, 0, 1].map((offset) =>
      rms(to[0].slice(1, -1).map((value, i) => value - reversed[i + 1 + offset])),
    );
    assert.ok(Math.min(...errors) < 0.01);
  } else if (id === 'audio-volume') {
    near(rms(samples) / rms(pcm(input, 0.25, 0.25)[0]), 1.25, 0.02, 'gain');
  } else if (id === 'audio-fade') {
    const middle = rms(pcm(path, 1, 0.1)[0]);
    assert.ok(rms(pcm(path, 0, 0.05)[0]) < middle / 5 && rms(pcm(path, 1.95, 0.05)[0]) < middle / 5);
  } else if (id === 'audio-joiner') {
    near(frequency(samples), 440, 8, 'first clip');
    near(frequency(pcm(path, 2.25, 0.25)[0]), 660, 8, 'second clip');
  } else if (id === 'normalize-audio') {
    assert.ok(rms(samples) > rms(pcm(input, 0.25, 0.25)[0]) * 1.5);
  } else if (id === 'binaural-beats') {
    assert.equal(audio.channels, 2);
    const channels = pcm(path, 0.25, 0.25, 16000, 2);
    near(frequency(channels[0]), 220, 4, 'left frequency');
    near(frequency(channels[1]), 228, 4, 'right frequency');
  } else if (id === 'frequency-sweep') {
    near(frequency(pcm(path, 0.2, 0.1)[0]), 292, 12, 'early swept frequency');
    near(frequency(pcm(path, 2.5, 0.1)[0]), 2055, 12, 'late swept frequency');
  } else if (id === 'dtmf-generator') {
    const first = pcm(path, 0.03, 0.11)[0];
    assert.ok(energy(first, 697) > energy(first, 770) * 12 && energy(first, 1209) > energy(first, 1336) * 12);
    assert.ok(rms(pcm(path, 0.2, 0.04)[0]) < 0.001);
  } else if (id === 'noise-generator') {
    assert.ok(new Set(samples).size > 500);
    assert.ok(Math.abs(samples.reduce((sum, sample) => sum + sample, 0) / samples.length) < 0.025);
  }
  return true;
}
