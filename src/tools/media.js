import { text, field, files, number, choice, toggle, tool, download, bytesOf, requireFile, basename, clamp, precision } from './schema.js';
import { canvasOf, imageOf, imageBlob, imageCanvas } from './images.js';
import { packageFiles } from './files.js';
import { audioArgs, audioTypes, canCopy, coverArgs, engineTask, evenSize, extension, frameRate, lengthFrom, needTrack, orderKnown, pictureArgs, pictureSize, pixelAspect, tracksOf, videoArgs, videoTypes } from '../shared/media.js';
import { burnSubtitles, subtitleText } from '../shared/subtitles.js';

export const tools = {};
const video = files('video/*,.mkv,.mov,.avi,.m4v', false, 'Choose video');
const audio = files('audio/*,.flac,.opus,.aiff,.m4a', false, 'Choose audio');
const image = files('image/*,.heic,.heif', true, 'Choose frames');
const dec = (key, label, value, min = 0, max = 100000) => number(key, label, value, { min, max, step: 'any' });
const integer = (key, label, value, min = 0, max = 10000) => number(key, label, value, { min, max });
const start = dec('start', 'Start (seconds)', 0);
const duration = dec('duration', 'Duration (seconds, 0 for full length)', 0);
const span = [start, duration];
const percent = (key, label, value) => integer(key, label, value, 0, 500);
const audioFormat = choice('format', 'Output format', ['WAV', 'MP3', 'FLAC', 'OGG', 'M4A', 'OPUS']);
const videoFormat = choice('format', 'Output format', ['MP4', 'WebM', 'MKV']);
export { engineTask };
const timeline = values => [...(values.start ? ['-ss', String(values.start)] : []), ...(values.duration ? ['-t', String(values.duration)] : [])];
function tempoFilter(speed) {
  const filters = [];
  for (; speed > 2; speed /= 2) filters.push('atempo=2');
  for (; speed < .5; speed *= 2) filters.push('atempo=0.5');
  return [...filters, 'atempo=' + speed].join(',');
}
// afade treats a length of 0 as its default of one second, so a fade of 0 is left out.
const fades = (from, to, seconds) => [from > 0 && `afade=t=in:d=${from}`, to > 0 && `afade=t=out:st=${Math.max(0, seconds - to)}:d=${to}`].filter(Boolean).join(',');
const mediaAudio = {
  'audio-trimmer': ['Trim a region of an audio recording.', [...span], () => ''],
  'extract-audio': ['Extract the audio track from a local video.', [...span], () => ''],
  'audio-volume': ['Adjust audio volume by a percentage.', [percent('gain', 'Volume (%)', 125)], ({ gain }) => 'volume=' + gain / 100],
  'audio-fade': ['Fade in and out using the file duration.', [dec('from', 'Fade-in seconds', 2), dec('to', 'Fade-out seconds', 2)], async ({ from, to }, { duration }) => fades(from, to, await duration('audio'))],
  'audio-speed': ['Change playback speed and pitch together.', [dec('speed', 'Speed multiplier', 1.25, .1, 5)], ({ speed }) => `aresample=48000,asetrate=${Math.round(48000 * speed)},aresample=48000`],
  'audio-tempo': ['Change audio tempo while keeping pitch stable.', [dec('speed', 'Tempo multiplier', 1.25, .1, 5)], ({ speed }) => tempoFilter(speed)],
  'audio-pitch': ['Shift the pitch in semitones while preserving the duration.', [dec('semitones', 'Semitones', 3, -24, 24)], ({ semitones }) => {
    const factor = 2 ** (semitones / 12);
    return `aresample=48000,asetrate=${Math.round(48000 * factor)},aresample=48000,${tempoFilter(1 / factor)}`;
  }],
  'reverse-audio': ['Play samples in reverse and export the result.', [], () => 'areverse'],
  'normalize-audio': ['Normalize audio loudness to a target LUFS value.', [dec('level', 'Target LUFS', -16, -70, -5)], async ({ level }, { probe }) => `loudnorm=I=${level}:LRA=11:TP=-1.5,aformat=sample_rates=${needTrack(await probe(), 'audio').sample_rate}`],
  'remove-silence': ['Remove quiet sections from an audio recording.', [dec('threshold', 'Silence threshold (dB)', -45, -100, -1), dec('seconds', 'Minimum silence (seconds)', .5, .01, 30)], ({ threshold, seconds }) => `silenceremove=start_periods=1:start_duration=${seconds}:start_threshold=${threshold}dB:stop_periods=-1:stop_duration=${seconds}:stop_threshold=${threshold}dB`],
  'stereo-to-mono': ['Mix audio channels down to a single channel.', [], () => ''],
  'audio-converter': ['Convert audio to WAV, MP3, FLAC, Ogg, AAC or Opus.', [], () => ''],
};
for (const [id, [description, fields, filter]] of Object.entries(mediaAudio)) {
  tools[id] = tool(description, [id === 'extract-audio' ? video : audio, ...fields, audioFormat], (values, context) => engineTask(values.files, async job => {
    const output = 'audio.' + values.format.toLowerCase();
    const track = needTrack(await job.probe(), 'audio');
    const rest = values.start ? await lengthFrom(job, values.start, 'audio') : undefined;
    const af = await filter(values, job);
    const mono = id === 'stereo-to-mono';
    await job.exec(['-i', job.names[0], ...timeline(values), '-map', '0:a:0', '-vn', ...(af ? ['-af', af] : []), ...(mono ? ['-ac', '1'] : []), ...audioArgs(values.format, { channels: mono ? 1 : track.channels, layout: track.channel_layout }), output], { seconds: values.duration || rest });
    const bytes = await job.result(output, { audio: true, empty: id === 'remove-silence' ? 'The whole recording is quieter than the threshold, so nothing would be left. Choose a lower threshold.' : undefined });
    return { files: [download(basename(values.files[0].name) + '-' + output, bytes, audioTypes[values.format])] };
  }, context));
}
tools['audio-joiner'] = tool('Join audio files in selection order and export a single recording.', [{ ...audio, multiple: true, label: 'Choose audio files' }, audioFormat], (values, context) => engineTask(values.files, async job => {
  let seconds = 0;
  for (const [i, name] of job.names.entries()) {
    if (!tracksOf(await job.probe(name)).audio.length) throw new Error(`"${values.files[i].name}" has no sound.`);
    seconds += await job.duration('audio', name);
  }
  const inArgs = job.names.flatMap(name => ['-i', name]);
  const normalization = job.names.map((_, i) => `[${i}:a:0]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`).join(';');
  const join = job.names.map((_, i) => `[a${i}]`).join('') + `concat=n=${job.names.length}:v=0:a=1[out]`;
  const filename = 'joined.' + values.format.toLowerCase();
  await job.exec([...inArgs, '-filter_complex', normalization + ';' + join, '-map', '[out]', ...audioArgs(values.format), filename], { seconds });
  return { files: [download(filename, await job.result(filename, { audio: true }), audioTypes[values.format])] };
}, context));

const videoOps = {
  'video-trim': ['Cut a segment from a video file.', span, () => ''],
  'video-crop': ['Crop video to a rectangle in pixel coordinates.', [integer('w', 'Width', 640, 2), integer('h', 'Height', 360, 2), integer('x', 'Left', 0), integer('y', 'Top', 0)], ({ w, h, x, y }) => `crop=${w}:${h}:${x}:${y}`],
  'video-compress': ['Reduce video dimensions or quality for a smaller file.', [integer('w', 'Maximum width', 1280, 2)], ({ w }) => `scale='min(${w},iw)':-2`],
  'video-resize': ['Resize video, preserving the aspect ratio when height is zero.', [integer('w', 'Output width', 1280, 2), integer('h', 'Output height, 0 for automatic', 0)], ({ w, h }) => `scale=${w}:${h || -2}`],
  'mute-video': ['Remove the audio stream from a video.', [], () => ''],
  'video-rotate': ['Turn a video a quarter or half turn.', [choice('angle', 'Rotation', ['90° clockwise', '180°', '90° counterclockwise'])], ({ angle }) => angle === '180°' ? 'hflip,vflip' : angle === '90° clockwise' ? 'transpose=1' : 'transpose=2'],
  'video-speed': ['Change the speed of video and audio.', [dec('speed', 'Speed multiplier', 1.5, .1, 5)], ({ speed }) => `settb=AVTB,setpts=(PTS-STARTPTS)/${speed}`],
  'video-converter': ['Convert a video file to MP4, WebM or Matroska.', [], () => ''],
};
for (const [id, [description, fields, filter]] of Object.entries(videoOps)) {
  tools[id] = tool(description, [video, ...fields, videoFormat, integer('quality', 'Compression level (0–51)', id === 'video-compress' ? 33 : 24, 0, 51)], (values, context) => engineTask(values.files, async job => {
    const target = values.format;
    const output = 'video.' + target.toLowerCase();
    const info = await job.probe();
    const picture = needTrack(info, 'video');
    if (id === 'video-crop') {
      const { width, height } = pictureSize(picture);
      if (values.x + values.w > width || values.y + values.h > height) throw new Error(`The crop area goes past the edge. This video is ${width} × ${height}, so left + width can be at most ${width} and top + height at most ${height}.`);
    }
    const sound = id === 'mute-video' ? [] : tracksOf(info).audio.slice(0, 1);
    const rest = values.start ? await lengthFrom(job, values.start) : undefined;
    // MKV and WebM state the frame rate, which a new speed changes.
    const changed = id === 'video-speed' && Math.min(240, frameRate(picture) * values.speed);
    const args = ['-i', job.names[0], ...timeline(values), '-map', '0:' + picture.index, ...(sound.length ? ['-map', '0:a:0'] : []), '-vf', [filter(values), changed && target !== 'MP4' && `fps=${changed}`, evenSize].filter(Boolean).join(',')];
    if (changed) {
      args.push('-fps_mode', 'vfr', '-enc_time_base', '1:1000');
      if (sound.length) args.push('-af', tempoFilter(values.speed));
    }
    await job.exec([...args, ...videoArgs(target, { quality: values.quality, audio: sound }), output], { seconds: values.duration || rest || (await job.duration('video')) / (values.speed || 1) });
    return { files: [download(basename(values.files[0].name) + '-' + output, await job.result(output, { video: true }), videoTypes[target])] };
  }, context));
}
for (const [id, kind] of [['audio-inspector', 'audio'], ['video-inspector', 'video']]) {
  tools[id] = tool('Inspect media streams, codecs, dimensions and available tags.', [kind === 'audio' ? audio : video], ({ files }, context) => engineTask(files, async job => {
    const info = await job.probe();
    const common = { Name: files[0].name, Format: info.format.format_long_name || info.format.format_name, 'Duration (s)': precision(await job.duration().catch(() => NaN)) || '—', Bytes: files[0].size, 'Bit rate': info.format.bit_rate || '—' };
    const rows = info.streams.map(stream => [stream.index, stream.codec_type, stream.codec_name, stream.width ? `${stream.width} × ${stream.height}` : '—', stream.sample_rate || '—', stream.channels || '—', stream.avg_frame_rate || '—']);
    return { stats: common, table: { headers: ['Index', 'Type', 'Codec', 'Resolution', 'Sample rate', 'Channels', 'FPS'], rows }, ...(info.format.tags ? { tree: info.format.tags } : {}) };
  }, context));
}
const frameCount = integer('count', 'Frames', 12, 1, 100);
const frameFields = [video, start, frameCount, dec('interval', 'Seconds between frames', 1, .01, 10000), integer('width', 'Maximum width', 720, 16, 4096)];
async function collectFrames(values, job, gif = false) {
  const filename = 'frame-%04d.png';
  needTrack(await job.probe(), 'video');
  if (values.start) await lengthFrom(job, values.start, 'video');
  const rate = gif ? String(values.interval ? 1 / values.interval : 12) : `1/${values.interval}`;
  const options = [...(values.start ? ['-ss', String(values.start)] : []), '-i', job.names[0], '-vf', `fps=${rate}:start_time=0,scale='min(${values.width},iw)':-2`, '-frames:v', String(values.count), filename];
  await job.exec(options);
  const list = (await job.ffmpeg.listDir('/')).filter(entry => /^frame-\d+\.png$/.test(entry.name)).sort((a, b) => a.name.localeCompare(b.name));
  if (!list.length) throw new Error('No frames were found in that interval.');
  const results = [];
  for (const entry of list) results.push(download(entry.name, await job.ffmpeg.readFile(entry.name), 'image/png'));
  return results;
}
tools['video-frames'] = tool('Save still frames at the selected time and interval.', frameFields, (values, context) => engineTask(values.files, async job => {
  const results = await collectFrames(values, job);
  return { stats: { Frames: results.length }, files: results.length > 3 ? [await packageFiles(results, 'frames')] : results };
}, context));
tools['video-thumbnails'] = tool('Build a contact sheet of evenly sampled video frames.', [...frameFields, integer('columns', 'Columns', 4, 1, 12)], (values, context) => engineTask(values.files, async job => {
  const frames = await collectFrames(values, job);
  const columns = Math.min(values.columns, frames.length);
  const first = await imageOf(frames[0].blob);
  const width = Math.min(320, first.width);
  const height = Math.round(width * first.height / first.width);
  first.close?.();
  const canvas = canvasOf(columns * width, Math.ceil(frames.length / columns) * height);
  const ctx = canvas.getContext('2d');
  for (const [i, frame] of frames.entries()) {
    const image = await imageOf(frame.blob);
    try { ctx.drawImage(image, i % columns * width, Math.floor(i / columns) * height, width, height); }
    finally { image.close?.(); }
  }
  return { files: [download(job.names[0].replace(/\.[^.]+$/, '') + '-thumbnails.png', await imageBlob(canvas))] };
}, context));
tools['video-to-gif'] = tool('Encode a local video clip as an animated GIF.', [video, start, dec('duration', 'Duration (seconds)', 4, .1, 45), integer('fps', 'Frames per second', 12, 1, 30), integer('width', 'Maximum width', 480, 32, 1280)], (values, context) => engineTask(values.files, async job => {
  needTrack(await job.probe(), 'video');
  if (values.start) await lengthFrom(job, values.start, 'video');
  const filter = `fps=${values.fps},scale='min(${values.width},iw)':-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse`;
  await job.exec(['-ss', String(values.start), '-i', job.names[0], '-t', String(values.duration), '-filter_complex', filter, '-an', '-loop', '0', 'clip.gif'], { seconds: values.duration });
  return { files: [download(job.names[0].replace(/\.[^.]+$/, '') + '.gif', await job.result('clip.gif', { video: true }), 'image/gif')] };
}, context));
tools['gif-frames'] = tool('Extract rendered frames from an animated GIF.', [files('image/gif,.gif', false, 'Choose GIF'), integer('count', 'Maximum frames', 100, 1, 500)], (values, context) => engineTask(values.files, async job => {
  await job.exec(['-i', job.names[0], '-fps_mode', 'passthrough', '-frames:v', String(values.count), 'frame-%04d.png']);
  const entries = (await job.ffmpeg.listDir('/')).filter(entry => /^frame-\d+\.png$/.test(entry.name)).sort((a, b) => a.name.localeCompare(b.name));
  const outputs = [];
  for (const entry of entries) outputs.push(download(entry.name, await job.ffmpeg.readFile(entry.name), 'image/png'));
  return { stats: { Frames: outputs.length }, files: [await packageFiles(outputs, 'gif-frames')] };
}, context));
for (const id of ['gif-maker', 'gif-maker-media']) tools[id] = tool('Combine local images into an animated GIF.', [image, integer('width', 'Width (px)', 480, 16, 1600), integer('delay', 'Milliseconds per frame', 270, 20, 60000), toggle('loop', 'Repeat animation', true)], async ({ files, width, delay, loop }, { progress }) => {
  requireFile(files, 'image');
  const module = await import('gifenc');
  const { GIFEncoder, quantize, applyPalette } = module.default || module;
  const encoder = GIFEncoder();
  let height;
  for (const [index, file] of files.entries()) {
    const source = await imageOf(file).catch(error => { throw new Error(`${file.name}: ${error.message}`); });
    try {
      height ??= Math.max(1, Math.round(width * source.height / source.width));
      const canvas = canvasOf(width, height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height);
      const scale = Math.min(width / source.width, height / source.height);
      ctx.drawImage(source, (width - source.width * scale) / 2, (height - source.height * scale) / 2, source.width * scale, source.height * scale);
      const { data } = ctx.getImageData(0, 0, width, height);
      const palette = quantize(data, 256);
      encoder.writeFrame(applyPalette(data, palette), width, height, { palette, delay, repeat: loop ? 0 : -1 });
      progress(`Encoding frame ${index + 1} of ${files.length}…`);
    } finally { source.close?.(); }
  }
  encoder.finish();
  return { files: [download(basename(files[0].name) + '.gif', encoder.bytes(), 'image/gif')] };
});

async function samples(file, context) {
  try {
    const decoder = new AudioContext();
    try {
      const audio = await decoder.decodeAudioData(await file.arrayBuffer());
      return { sampleRate: audio.sampleRate, values: audio.getChannelData(0) };
    } finally { await decoder.close(); }
  } catch {
    return engineTask([file], async job => {
      await job.exec(['-i', job.names[0], '-vn', '-ac', '1', '-ar', '22050', '-f', 'f32le', '-c:a', 'pcm_f32le', 'raw.f32']);
      const bytes = await job.ffmpeg.readFile('raw.f32');
      return { sampleRate: 22050, values: new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4)) };
    }, context);
  }
}
tools['audio-waveform'] = tool('Render the peak amplitude over time as a waveform image.', [audio], async ({ files }, context) => {
  const source = requireFile(files, 'audio file');
  const { values, sampleRate } = await samples(source, context);
  const canvas = canvasOf(1100, 280);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#151b18'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#d3f578'; ctx.beginPath();
  for (let x = 0; x < canvas.width; x++) {
    let max = 0;
    const lo = Math.floor(x / canvas.width * values.length);
    const hi = Math.floor((x + 1) / canvas.width * values.length);
    for (let i = lo; i < hi; i++) max = Math.max(max, Math.abs(values[i]));
    ctx.moveTo(x, canvas.height / 2 - max * 125); ctx.lineTo(x, canvas.height / 2 + max * 125);
  }
  ctx.stroke();
  return { stats: { 'Duration (s)': precision(values.length / sampleRate), 'Sample rate': sampleRate }, files: [download(basename(source.name) + '-waveform.png', await imageBlob(canvas))] };
});
function fft(real, imaginary) {
  const n = real.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [real[i], real[j]] = [real[j], real[i]];
  }
  for (let len = 2; len <= n; len *= 2) {
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const angle = -2 * Math.PI * k / len;
      const b = i + k + len / 2, a = i + k;
      const r = real[b] * Math.cos(angle) - imaginary[b] * Math.sin(angle);
      const m = real[b] * Math.sin(angle) + imaginary[b] * Math.cos(angle);
      real[b] = real[a] - r; imaginary[b] = imaginary[a] - m; real[a] += r; imaginary[a] += m;
    }
  }
}
tools['audio-spectrogram'] = tool('Show how audio frequencies change over time using an FFT.', [audio, choice('fftSize', 'FFT resolution', ['256', '512', '1024', '2048'], '512')], async ({ files, fftSize }, context) => {
  const source = requireFile(files, 'audio file');
  const { values, sampleRate } = await samples(source, context);
  const n = Number(fftSize);
  const canvas = canvasOf(640, n / 2);
  const ctx = canvas.getContext('2d');
  const data = ctx.createImageData(canvas.width, canvas.height);
  let strongest = 0, frequency = 0;
  const window = Float32Array.from({ length: n }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / (n - 1)));
  for (let x = 0; x < canvas.width; x++) {
    const offset = Math.floor(x / canvas.width * Math.max(0, values.length - n));
    const real = Float32Array.from(window, (weight, i) => (values[offset + i] || 0) * weight);
    const imaginary = new Float32Array(n);
    fft(real, imaginary);
    for (let k = 0; k < n / 2; k++) {
      const magnitude = Math.hypot(real[k], imaginary[k]);
      if (k > 0 && magnitude > strongest) { strongest = magnitude; frequency = k * sampleRate / n; }
      const db = 20 * Math.log10(magnitude / n + 1e-9);
      const p = clamp((db + 85) / 70, 0, 1);
      const i = ((canvas.height - 1 - k) * canvas.width + x) * 4;
      data.data.set([25 + 225 * p ** 2, 25 + 220 * p, 42 + 116 * p * (1 - p), 255], i);
    }
  }
  ctx.putImageData(data, 0, 0);
  return { stats: { 'Strongest frequency (Hz)': precision(frequency), 'Maximum frequency (Hz)': sampleRate / 2 }, files: [download(basename(source.name) + '-spectrogram.png', await imageBlob(canvas))] };
});

function wave(seconds, rate, sample, channels = 1) {
  const length = Math.round(seconds * rate);
  const buffer = new ArrayBuffer(44 + length * channels * 2);
  const view = new DataView(buffer);
  const ascii = (value, start) => [...value].forEach((char, i) => view.setUint8(start + i, char.charCodeAt(0)));
  ascii('RIFF', 0); ascii('WAVEfmt ', 8); ascii('data', 36);
  view.setUint32(4, buffer.byteLength - 8, true); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, channels, true); view.setUint32(24, rate, true); view.setUint32(28, rate * channels * 2, true);
  view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true); view.setUint32(40, length * channels * 2, true);
  for (let i = 0; i < length; i++) {
    const fade = Math.min(1, i / (rate * .005), (length - 1 - i) / (rate * .005));
    for (let channel = 0; channel < channels; channel++) view.setInt16(44 + (i * channels + channel) * 2, Math.round(clamp(sample(i / rate, channel), -1, 1) * fade * 32767), true);
  }
  return buffer;
}
const length = dec('seconds', 'Duration (seconds)', 3, .01, 90);
const frequency = dec('frequency', 'Frequency (Hz)', 440, 1, 20000);
const volume = integer('volume', 'Volume (%)', 30, 1, 100);
const sine = cycles => Math.sin(2 * Math.PI * cycles);
const kinds = {
  'tone-generator': ['Generate a sine, square, sawtooth or triangle tone.', [frequency, choice('shape', 'Waveform', ['Sine', 'Square', 'Sawtooth', 'Triangle'])], ({ frequency, shape }) => t => {
    const phase = t * frequency % 1;
    return shape === 'Square' ? (phase < .5 ? 1 : -1) : shape === 'Sawtooth' ? 2 * phase - 1 : shape === 'Triangle' ? 1 - 4 * Math.abs(phase - .5) : sine(phase);
  }],
  'noise-generator': ['Generate white, pink or brown noise as a WAV file.', [choice('shape', 'Noise', ['White', 'Pink', 'Brown'])], ({ shape }) => {
    let a = 0, b = 0, c = 0;
    return () => {
      const white = Math.random() * 2 - 1;
      if (shape === 'White') return white;
      if (shape === 'Brown') { a = (a + .025 * white) / 1.025; return a * 4; }
      a = .99765 * a + white * .099046; b = .963 * b + white * .2965164; c = .57 * c + white * 1.0526913;
      return (a + b + c + white * .1848) * .18;
    };
  }],
  'frequency-sweep': ['Generate a linear sweep from one frequency to another.', [dec('low', 'Starting frequency (Hz)', 100, 1, 20000), dec('high', 'Ending frequency (Hz)', 2400, 1, 20000)], ({ low, high, seconds }) => t => sine(low * t + (high - low) * t * t / (2 * seconds))],
  'binaural-beats': ['Generate two neighboring frequencies as a stereo WAV file.', [{ ...frequency, value: 220 }, dec('difference', 'Frequency difference (Hz)', 8, 0, 120)], ({ frequency, difference }) => (t, channel) => sine(t * (frequency + difference * channel))],
};
for (const [id, [description, fields, create]] of Object.entries(kinds)) {
  tools[id] = tool(description, [...fields, length, volume], values => {
    const sample = create(values);
    return { files: [download(id + '.wav', wave(values.seconds, 44100, (t, c) => values.volume / 100 * sample(t, c), id === 'binaural-beats' ? 2 : 1), 'audio/wav')] };
  });
}
tools['dtmf-generator'] = tool('Generate standard telephone keypad tones.', [field('keys', 'Key sequence', '123#'), dec('tone', 'Tone seconds', .18, .03, 2), dec('gap', 'Gap seconds', .08, 0, 2), volume], ({ keys, tone, gap, volume }) => {
  const sequence = keys.replace(/\s/g, '').toUpperCase();
  const alphabet = '123A456B789C*0#D';
  if (!sequence || sequence.length > 100 || [...sequence].some(char => !alphabet.includes(char))) throw new Error('Enter up to 100 keypad characters: 0–9, A–D, * or #.');
  const step = tone + gap;
  const shape = (time) => {
    const index = Math.floor(time / step), local = time - index * step;
    if (local >= tone || index >= sequence.length) return 0;
    const n = alphabet.indexOf(sequence[index]);
    const low = [697, 770, 852, 941][Math.floor(n / 4)], high = [1209, 1336, 1477, 1633][n % 4];
    return volume / 200 * Math.min(1, local / .004, (tone - local) / .004) * (sine(low * local) + sine(high * local));
  };
  return { files: [download('dtmf-' + (sequence.toLowerCase().replaceAll(/[^0-9a-z]/g, '').slice(0, 24) || 'tones') + '.wav', wave(sequence.length * step, 22050, shape), 'audio/wav')] };
});
for (const [id, description] of Object.entries({
  'screen-recorder': 'Capture a screen or window and save a local recording.',
  'webcam-recorder': 'Record and download video from the camera.',
  'voice-recorder': 'Record and download audio from the microphone.',
  'webcam-photo': 'Capture a still image from the camera.',
})) tools[id] = tool(description, [], null, { widget: id });

const parseTimestamp = value => {
  const match = value.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[,.](\d{1,3}))?$/);
  if (!match) return null;
  return ((Number(match[1] || 0) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000 + Number((match[4] || '0').padEnd(3, '0'));
};
const formatTimestamp = (ms, separator) => {
  const total = Math.max(0, Math.round(ms));
  const hours = Math.floor(total / 3600000), minutes = Math.floor(total % 3600000 / 60000), seconds = Math.floor(total % 60000 / 1000), millis = total % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}${separator}${String(millis).padStart(3, '0')}`;
};
const formatAssTimestamp = ms => {
  const total = Math.max(0, Math.round(ms / 10));
  const hours = Math.floor(total / 360000), minutes = Math.floor(total % 360000 / 6000), seconds = Math.floor(total % 6000 / 100), centis = total % 100;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
};
function parseSubtitles(source, name = '') {
  const cues = [];
  if (/\.ass$/i.test(name) || /^Dialogue:/m.test(source)) {
    for (const line of source.split(/\r?\n/)) {
      if (!line.startsWith('Dialogue:')) continue;
      const parts = line.slice('Dialogue:'.length).split(',');
      if (parts.length < 10) continue;
      const start = parseTimestamp(parts[1].replace(/\.\d+$/, match => match.replace('.', ',').padEnd(4, ',')));
      const end = parseTimestamp(parts[2].replace(/\.\d+$/, match => match.replace('.', ',').padEnd(4, ',')));
      const text = parts.slice(9).join(',').replace(/\{[^}]*\}/g, '').replaceAll('\\N', '\n').trim();
      if (start !== null && end !== null) cues.push({ start, end, text });
    }
    return cues;
  }
  const cleaned = source.replace(/^\uFEFF?WEBVTT[^\n]*(?:\n[^\n]*)*/i, '').trim();
  for (const block of cleaned.split(/\r?\n\r?\n+/)) {
    const lines = block.split(/\r?\n/).filter(Boolean);
    const timingIndex = lines.findIndex(line => line.includes('-->'));
    if (timingIndex < 0) continue;
    const [startText, endText] = lines[timingIndex].split('-->').map(part => part.trim().split(/\s+/)[0]);
    const start = parseTimestamp(startText), end = parseTimestamp(endText);
    if (start === null || end === null) continue;
    cues.push({ start, end, text: lines.slice(timingIndex + 1).join('\n').replace(/<[^>]+>/g, '').trim() });
  }
  return cues;
}
function serializeSubtitles(cues, format) {
  if (format === 'ASS') {
    const header = '[Script Info]\nTitle: Converted subtitles\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n';
    return header + cues.map(cue => `Dialogue: 0,${formatAssTimestamp(cue.start)},${formatAssTimestamp(cue.end)},Default,,0,0,0,,${cue.text.replaceAll('\n', '\\N')}`).join('\n') + '\n';
  }
  if (format === 'VTT') return 'WEBVTT\n\n' + cues.map(cue => `${formatTimestamp(cue.start, '.')} --> ${formatTimestamp(cue.end, '.')}\n${cue.text}`).join('\n\n') + '\n';
  return cues.map((cue, index) => `${index + 1}\n${formatTimestamp(cue.start, ',')} --> ${formatTimestamp(cue.end, ',')}\n${cue.text}`).join('\n\n') + '\n';
}
tools['subtitle-studio'] = tool('Convert subtitles between SRT, VTT, and ASS, and shift all timings.', [files('.srt,.vtt,.ass', false, 'Choose a subtitle file'), choice('target', 'Convert to', ['SRT', 'VTT', 'ASS']), dec('shift', 'Shift all timings (seconds)', 0, -3600, 3600)], async ({ files, target, shift }) => {
  const file = requireFile(files, 'subtitle file');
  const cues = parseSubtitles(await file.text(), file.name);
  if (!cues.length) throw new Error('No subtitle cues were found in this file.');
  const shiftMs = Math.round(Number(shift) * 1000);
  const shifted = cues.map(cue => ({ start: Math.max(0, cue.start + shiftMs), end: Math.max(0, cue.end + shiftMs), text: cue.text }));
  const output = serializeSubtitles(shifted, target);
  const ext = target.toLowerCase();
  return { stats: { Cues: cues.length, Shift: shiftMs + ' ms' }, text: output, files: [download(basename(file.name) + '.' + ext, output, 'text/plain')] };
});
tools['subtitle-extractor'] = tool('Extract a subtitle stream from a video file.', [video, integer('index', 'Subtitle stream index (0-based)', 0, 0, 30), choice('target', 'Output format', ['SRT', 'VTT', 'ASS'])], (values, context) => engineTask(values.files, async job => {
  const info = await job.probe();
  const tracks = info.streams.filter(stream => stream.codec_type === 'subtitle');
  if (!tracks.length) throw new Error('This video has no subtitle streams. Streams found: ' + info.streams.map(stream => stream.codec_type + ':' + (stream.codec_name || '?')).join(', '));
  const chosen = tracks[Math.min(Number(values.index), tracks.length - 1)];
  const codec = { SRT: 'srt', VTT: 'webvtt', ASS: 'ass' }[values.target];
  const output = 'extracted.' + values.target.toLowerCase();
  await job.exec(['-i', job.names[0], '-map', `0:${chosen.index}`, '-c:s', codec, output]);
  const bytes = await job.ffmpeg.readFile(output);
  return { stats: { Track: chosen.codec_name || chosen.index, Language: chosen.tags?.language || '—' }, files: [download(basename(values.files[0].name) + '-' + (chosen.tags?.language || 'sub') + '.' + values.target.toLowerCase(), bytes, 'text/plain')] };
}, context));
const coverName = count => count > 1 ? `${count} cover pictures` : 'the cover picture';
// Note about parts of the source that the output format cannot hold.
const leftOut = (format, parts) => parts.some(Boolean) ? { note: `Left out, because ${format} cannot hold it: ${parts.filter(Boolean).join(', ')}. Choose MKV to keep everything.` } : {};
const subtitleFile = files('.srt,.vtt,.ass', false, 'Choose subtitle file', 'subs');
// Subtitles that are stored as pictures, as on DVD and Blu-ray. Only MKV can hold them.
const drawnSubtitle = stream => /pgs|dvd|dvb|xsub|vobsub/.test(stream.codec_name || '');
const subtitleCodec = (format, stream) => format === 'MP4' ? 'mov_text' : format === 'WebM' ? 'webvtt' : stream?.codec_name === 'mov_text' ? 'srt' : 'copy';
tools['subtitle-muxer'] = tool('Embed a subtitle file into a video as a selectable track.', [video, subtitleFile, videoFormat], (values, context) => engineTask(values.files, async job => {
  const subtitle = requireFile(values.subs, 'subtitle file');
  const subName = 'subs.' + extension(subtitle);
  await job.ffmpeg.writeFile(subName, new TextEncoder().encode(subtitleText(await bytesOf(subtitle))), { signal: job.signal });
  const { format } = values, output = 'output.' + format.toLowerCase();
  const info = await job.probe();
  needTrack(info, 'video');
  const tracks = tracksOf(info);
  const kept = tracks.subtitle.filter(stream => format === 'MKV' || !drawnSubtitle(stream));
  const lost = tracks.subtitle.length - kept.length;
  const covers = await coverArgs(job, info, format, { first: tracks.video.length, attached: info.streams.filter(stream => stream.codec_type === 'attachment').length });
  // AVI and MPEG program streams do not state the time of every picture, which MKV needs.
  const args = ['-fflags', '+genpts', '-i', job.names[0], '-i', subName, ...tracks.video.flatMap(stream => ['-map', '0:' + stream.index]), ...tracks.audio.flatMap(stream => ['-map', '0:' + stream.index]), ...kept.flatMap(stream => ['-map', '0:' + stream.index]), '-map', '1:0'];
  // Fonts and other attachments belong to styled subtitles.
  if (format === 'MKV') args.push('-map', '0:t?', '-c:t', 'copy');
  tracks.video.forEach((stream, track) => args.push(...(canCopy(format, stream) && orderKnown(info, stream) ? ['-c:v:' + track, 'copy'] : ['-filter:v:' + track, evenSize, ...pictureArgs(format, undefined, track)])));
  tracks.audio.forEach((stream, track) => args.push(...(canCopy(format, stream) ? ['-c:a:' + track, 'copy'] : audioArgs(format, { channels: stream.channels, layout: stream.channel_layout, track }))));
  [...kept, null].forEach((stream, track) => args.push('-c:s:' + track, subtitleCodec(format, stream)));
  await job.exec([...args, ...covers.args, output], { seconds: await job.duration('video') });
  const bytes = await job.result(output, { video: true });
  const count = tracksOf(await job.probe(output)).subtitle.length;
  if (count !== kept.length + 1) throw new Error('The subtitle track could not be stored in this file. Choose MKV as the output format.');
  return { stats: { 'Subtitle tracks': count }, files: [download(basename(values.files[0].name) + '-subtitled.' + format.toLowerCase(), bytes, videoTypes[format])], ...leftOut(format, [lost && `${lost} subtitle track${lost > 1 ? 's' : ''} stored as pictures`, covers.lost && coverName(covers.lost)]) };
}, context));
tools['subtitle-burner'] = tool('Burn subtitles visibly into a video (re-encodes the picture).', [video, subtitleFile, videoFormat], (values, context) => engineTask(values.files, async job => {
  const subtitle = requireFile(values.subs, 'subtitle file');
  const info = await job.probe();
  needTrack(info, 'video');
  const filters = [];
  for (const [i, picture] of tracksOf(info).video.entries()) filters.push(await burnSubtitles(job, subtitle, { ...pictureSize(picture), name: 'cue' + i }));
  const { bytes, left } = await filterVideo(job, filters, values.format, 'output.' + values.format.toLowerCase());
  return { files: [download(basename(values.files[0].name) + '-subtitled.' + values.format.toLowerCase(), bytes, videoTypes[values.format])], ...leftOut(values.format, [left]) };
}, context));
tools['chapter-editor'] = tool('Embed chapters into a media file, or list the chapters already inside.', [files('video/*,audio/*,.mkv,.mov,.m4a,.mp4', false, 'Choose media'), choice('mode', 'Mode', ['Embed chapters', 'List chapters']), text('chapters', 'Chapters as HH:MM:SS Title per line', '00:00:00 Intro\n00:02:30 Main part\n00:05:00 Outro')], (values, context) => engineTask(values.files, async job => {
  const name = job.names[0];
  if (values.mode === 'List chapters') {
    const chapters = (await job.probe()).chapters || [];
    if (!chapters.length) return { stats: { Chapters: 0 }, text: 'This file has no chapters.' };
    const formatTime = seconds => {
      const total = Math.round(Number(seconds));
      return `${String(Math.floor(total / 3600)).padStart(2, '0')}:${String(Math.floor(total % 3600 / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
    };
    const rows = chapters.map(chapter => [formatTime(chapter.start_time), chapter.tags?.title || '(untitled)']);
    return { stats: { Chapters: rows.length }, table: { headers: ['Start', 'Title'], rows }, text: rows.map(([at, title]) => `${at} ${title}`).join('\n') };
  }
  const points = (values.chapters || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const match = line.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\s+(.+)$/);
    if (!match) throw new Error(`Chapter line does not parse: "${line}". Use HH:MM:SS Title.`);
    const ms = ((Number(match[1] || 0) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000 + Number((match[4] || '0').padEnd(3, '0'));
    return { start: ms, title: match[5] };
  }).sort((a, b) => a.start - b.start);
  if (!points.length) throw new Error('Enter at least one chapter line.');
  const durationMs = Math.round(await job.duration() * 1000);
  const metadata = [';FFMETADATA1', ''];
  points.forEach((point, index) => {
    const end = points[index + 1]?.start ?? durationMs;
    metadata.push('[CHAPTER]', 'TIMEBASE=1/1000', `START=${point.start}`, `END=${Math.max(end, point.start + 1)}`, `title=${point.title.replaceAll('=', '\\=')}`, '');
  });
  await job.ffmpeg.writeFile('chapters.txt', metadata.join('\n'), { signal: job.signal });
  const ext = extension(values.files[0]);
  const output = 'chaptered.' + ext;
  await job.exec(['-i', name, '-i', 'chapters.txt', '-map_metadata', '1', '-map_chapters', '1', '-codec', 'copy', output]);
  const bytes = await job.result(output);
  const count = (await job.probe(output)).chapters?.length || 0;
  if (count < points.length) throw new Error(`${ext.toUpperCase()} files cannot hold chapters${count ? ` like these: only ${count} of ${points.length} were stored` : ''}. Convert the file to M4A, MP3, Opus, MP4 or MKV first, then add the chapters.`);
  return { stats: { Chapters: count }, files: [download(basename(values.files[0].name) + '-chaptered.' + ext, bytes)] };
}, context));
// Joins the subtitles of all clips: the first tracks of the clips to one track, the second ones to another, and so on.
// Clips without subtitles, or with a track that has no cues, leave a gap. Returns a file inside the engine for each
// joined track.
async function joinSubtitles(job, clips, format) {
  const joined = [];
  let lost = 0;
  for (let track = 0; track < Math.max(...clips.map(clip => tracksOf(clip.info).subtitle.length)); track++) {
    try {
      const parts = [];
      let at = 0;
      for (const [i, { name, info, seconds }] of clips.entries()) {
        const stream = tracksOf(info).subtitle[track], start = at;
        at += seconds;
        if (!stream) continue;
        const codec = /^(ass|ssa)$/.test(stream.codec_name) ? 'ass' : drawnSubtitle(stream) || stream.codec_name === 'webvtt' ? stream.codec_name : 'subrip';
        const part = `subtitles-${track}-${i}.mkv`;
        await job.exec(['-i', name, '-map', '0:' + stream.index, '-c', codec === stream.codec_name && codec !== 'ass' ? 'copy' : codec, part]);
        // A cue that starts after the end of its clip is never seen, and would push the cues of the next clip back.
        // Subtitles stored as pictures stay complete, because an entry at the end can be the one that clears the screen.
        const end = drawnSubtitle(stream) ? Infinity : Number(seconds.toFixed(6));
        const cues = (await job.cueTimes(part)).filter(time => time < end).length;
        if (cues) parts.push({ name: part, stream, codec, start, end, cues });
      }
      if (!parts.length) continue;
      const codecs = [...new Set(parts.map(part => part.codec))];
      if (parts.some(part => drawnSubtitle(part.stream)) && !(codecs.length === 1 && format === 'MKV')) { lost++; continue; }
      const codec = codecs.length === 1 ? codecs[0] : codecs.includes('ass') ? 'ass' : 'subrip';
      for (const part of parts.filter(part => part.codec !== codec)) {
        const source = part.name;
        part.name = 'converted-' + source;
        await job.exec(['-i', source, '-c', codec, part.name]);
      }
      const list = parts.map(({ name, start, end }, i) => `file ${name}\nduration ${(parts[i + 1]?.start ?? at) - start}\n${end < Infinity ? `outpoint ${end}\n` : ''}`);
      await job.ffmpeg.writeFile('subtitles.txt', 'ffconcat version 1.0\n' + list.join(''), { signal: job.signal });
      // Styled cues are numbered from 0 in each clip, and players skip a number they have seen. An ASS file numbers them anew.
      const styled = codec === 'ass', name = `subtitles-${track}.` + (styled ? 'ass' : 'mkv');
      await job.exec(['-itsoffset', String(parts[0].start), '-f', 'concat', '-safe', '0', '-i', 'subtitles.txt', '-map', '0:0', '-c', 'copy', ...(styled ? ['-ignore_readorder', '1'] : []), name]);
      // The engine reports success even when it could not open one of the parts.
      if ((await job.cueTimes(name)).length !== parts.reduce((total, part) => total + part.cues, 0)) throw new Error('Cues are missing.');
      joined.push({ name, tags: parts[0].stream.tags });
    } catch (error) {
      if (job.signal?.aborted) throw error;
      lost++;
    }
  }
  return { joined, lost };
}
// Clips can be joined without encoding only when everything a player reads once per file is the same in all of them.
const joinKey = info => {
  const { video: [picture], audio: [sound] } = tracksOf(info);
  const of = (stream, keys) => stream && ['index', ...keys].map(key => stream[key] ?? null);
  return JSON.stringify([of(picture, ['codec_name', 'profile', 'width', 'height', 'pix_fmt', 'time_base', 'extradata_hash']), pixelAspect(picture), frameRate(picture), pictureSize(picture), of(sound, ['codec_name', 'profile', 'sample_rate', 'channels', 'channel_layout', 'time_base', 'extradata_hash'])]);
};
// Seconds from the start of a file to the end of its picture and sound. A stated track length does not include the time
// before a track that starts late.
async function playedSeconds(job, name) {
  const info = await job.probe(name), tracks = tracksOf(info), ends = [];
  for (const kind of ['video', 'audio']) {
    const [stream] = tracks[kind];
    if (stream) ends.push(await job.duration(kind, name) + (stream.duration > 0 ? Math.max(0, stream.start_time - info.format.start_time) || 0 : 0));
  }
  return Math.max(...ends);
}
tools['video-joiner'] = tool('Concatenate video clips in order (stream copy when compatible, re-encode otherwise).', [{ ...video, multiple: true, label: 'Choose videos in order' }, videoFormat], (values, context) => engineTask(values.files, async job => {
  const clips = [];
  for (const [i, name] of job.names.entries()) {
    const info = await job.probe(name), tracks = tracksOf(info);
    if (!tracks.video.length) throw new Error(`"${values.files[i].name}" has no video track.`);
    clips.push({ name, info, picture: tracks.video[0], sound: tracks.audio[0], seconds: await playedSeconds(job, name) });
  }
  const seconds = clips.reduce((total, clip) => total + clip.seconds, 0);
  const output = 'joined.' + values.format.toLowerCase();
  const { picture: first } = clips[0], sound = clips.some(clip => clip.sound);
  const subtitles = await joinSubtitles(job, clips, values.format);
  // The joined subtitle tracks are read as further inputs after the clips.
  const inputs = subtitles.joined.flatMap(({ name }) => ['-i', name]);
  const subtitleArgs = first => subtitles.joined.flatMap(({ tags }, track) => ['-map', `${first + track}:0`, '-c:s:' + track, subtitleCodec(values.format), ...['language', 'title'].flatMap(key => tags?.[key] ? [`-metadata:s:s:${track}`, `${key}=${tags[key]}`] : [])]);
  const fits = clips.every(({ info, picture, sound }) => joinKey(info) === joinKey(clips[0].info) && orderKnown(info, picture) && [picture, sound].every(stream => !stream || canCopy(values.format, stream)));
  let bytes, method;
  if (fits) {
    try {
      // A subtitle can last longer than picture and sound. The next clip starts where those end.
      const list = clips.map(({ name, info, seconds }) => `file '${name}'\n` + (tracksOf(info).subtitle.length ? `duration ${seconds}\n` : ''));
      await job.ffmpeg.writeFile('concat.txt', list.join(''), { signal: job.signal });
      await job.exec(['-f', 'concat', '-safe', '0', '-i', 'concat.txt', ...inputs, '-map', '0:' + first.index, ...(sound ? ['-map', '0:' + clips[0].sound.index] : []), '-c', 'copy', ...subtitleArgs(1), output], { seconds });
      if (Math.abs(await playedSeconds(job, output) - seconds) <= .1 * clips.length) bytes = await job.result(output, { video: true, audio: sound });
      method = 'Copied without re-encoding';
    } catch (error) { if (job.signal?.aborted) throw error; }
  }
  if (!bytes) {
    // Everything follows the size of the first clip and the highest frame rate.
    const shown = pictureSize(first), even = value => Math.max(2, Math.ceil(value / 2) * 2);
    const width = even(shown.width * (shown.width === first.width ? pixelAspect(first) : 1)), height = even(shown.height * (shown.width === first.width ? 1 : pixelAspect(first)));
    const rate = Math.min(60, Math.max(...clips.map(clip => frameRate(clip.picture))));
    const parts = clips.flatMap((clip, i) => [
      `[${i}:${clip.picture.index}]scale='if(gt(sar,0),iw*sar,iw)':ih,scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${rate}:start_time=0,format=yuv420p[v${i}]`,
      ...(!sound ? [] : [clip.sound ? `[${i}:${clip.sound.index}]aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo[a${i}]` : `anullsrc=r=48000:cl=stereo,atrim=duration=${clip.seconds}[a${i}]`]),
    ]);
    const join = clips.map((_, i) => `[v${i}]` + (sound ? `[a${i}]` : '')).join('') + `concat=n=${clips.length}:v=1:a=${sound ? 1 : 0}[v]` + (sound ? '[a]' : '');
    await job.exec([...job.names.flatMap(name => ['-i', name]), ...inputs, '-filter_complex', [...parts, join].join(';'), '-map', '[v]', ...(sound ? ['-map', '[a]'] : []), ...videoArgs(values.format, { audio: sound ? [{}] : [] }), ...subtitleArgs(clips.length), output], { seconds });
    bytes = await job.result(output, { video: true, audio: sound });
    method = `Re-encoded at ${width} × ${height}`;
  }
  const further = clips.some(({ info }) => { const { video, audio } = tracksOf(info); return video.length > 1 || audio.length > 1; });
  const note = [
    subtitles.lost && `Left out: ${subtitles.lost} subtitle track${subtitles.lost > 1 ? 's' : ''} that ${values.format === 'MKV' ? 'could not be joined' : `${values.format} cannot hold`}.`,
    further && 'Only the first video and the first sound track of each clip are joined.',
  ].filter(Boolean).join(' ');
  return { stats: { Clips: clips.length, Method: method, ...(subtitles.joined.length ? { 'Subtitle tracks': subtitles.joined.length } : {}) }, files: [download(basename(values.files[0].name) + '-joined.' + values.format.toLowerCase(), bytes, videoTypes[values.format])], ...(note ? { note } : {}) };
}, context));
tools['video-compare'] = tool('Place two videos side by side or stacked for comparison.', [video, { ...video, id: 'other', label: 'Choose second video' }, choice('layout', 'Layout', ['Side by side', 'Stacked']), videoFormat], (values, context) => engineTask([requireFile(values.files, 'media file'), requireFile(values.other, 'second video')], async job => {
  const infos = [];
  for (const name of job.names) infos.push(await job.probe(name));
  const pictures = infos.map(info => needTrack(info, 'video')), sizes = pictures.map(pictureSize);
  const output = 'compared.' + values.format.toLowerCase();
  const stacked = values.layout === 'Stacked';
  // Both follow the smaller of the two, so nothing is enlarged.
  const side = Math.max(2, Math.floor(Math.min(...sizes.map(size => stacked ? size.width : size.height)) / 2) * 2);
  // With two frame rates the engine would repeat frames thousands of times per second.
  const rate = Math.min(60, Math.max(...pictures.map(frameRate)));
  const parts = pictures.map((picture, i) => `[${i}:${picture.index}]scale=${stacked ? side + ':-2' : '-2:' + side},setsar=1,fps=${rate},format=yuv420p[p${i}]`);
  const sound = tracksOf(infos[0]).audio;
  const lengths = [await job.duration('video', job.names[0]), await job.duration('video', job.names[1])];
  await job.exec(['-i', job.names[0], '-i', job.names[1], '-filter_complex', [...parts, `[p0][p1]${stacked ? 'vstack' : 'hstack'}=inputs=2[v]`].join(';'), '-map', '[v]', ...sound.flatMap(stream => ['-map', '0:' + stream.index]), ...videoArgs(values.format, { audio: sound }), '-shortest', output], { seconds: Math.max(...lengths) });
  return { files: [download(basename(values.files[0].name) + '-compare.' + values.format.toLowerCase(), await job.result(output, { video: true }), videoTypes[values.format])] };
}, context));
tools['filmstrip-sheet'] = tool('Tile frames sampled across a video into one contact sheet.', [video, integer('frames', 'Frames to sample', 12, 1, 96), integer('columns', 'Columns', 4, 1, 12)], (values, context) => engineTask(values.files, async job => {
  needTrack(await job.probe(), 'video');
  const duration = await job.duration('video');
  const count = Math.min(Number(values.frames), 96);
  const columns = Math.min(Number(values.columns), 12);
  const cellW = 320, cellH = 180;
  const canvas = canvasOf(columns * cellW + 16, Math.ceil(count / columns) * cellH + 16);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#101512'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await job.exec(['-i', job.names[0], '-vf', `fps=1/${duration / count}`, '-frames:v', String(count), 'frame-%04d.png']);
  const frameList = (await job.ffmpeg.listDir('/')).filter(entry => /^frame-\d+\.png$/.test(entry.name)).sort((a, b) => a.name.localeCompare(b.name));
  if (!frameList.length) throw new Error('No frames could be extracted from this video.');
  for (const [index, entry] of frameList.entries()) {
    const bytes = await job.ffmpeg.readFile(entry.name);
    const frameFile = new File([bytes], entry.name, { type: 'image/png' });
    const image = await imageOf(frameFile);
    try {
      const col = index % columns, row = Math.floor(index / columns);
      const sourceAspect = image.width / image.height, targetAspect = cellW / cellH;
      let sx = 0, sy = 0, sw = image.width, sh = image.height;
      if (sourceAspect > targetAspect) { sw = Math.round(image.height * targetAspect); sx = Math.round((image.width - sw) / 2); }
      else { sh = Math.round(image.width / targetAspect); sy = Math.round((image.height - sh) / 2); }
      ctx.drawImage(image, sx, sy, sw, sh, 8 + col * cellW, 8 + row * cellH, cellW - 4, cellH - 4);
    } finally { image.close?.(); }
  }
  const blob = await imageBlob(canvas, 'PNG', 90);
  return { canvas, stats: { Frames: frameList.length, Duration: Math.round(duration) + ' s' }, files: [download(basename(values.files[0].name) + '-filmstrip.png', blob, 'image/png')] };
}, context));
tools['scene-detector'] = tool('List timestamps where the picture cuts (scene changes).', [video, dec('threshold', 'Scene threshold (0-1)', 0.4, 0.01, 1)], (values, context) => engineTask(values.files, async job => {
  const times = [];
  const handler = ({ message }) => {
    const match = String(message).match(/pts_time:([\d.]+)/);
    if (match && String(message).includes('showinfo')) times.push(Number(match[1]));
  };
  job.ffmpeg.on('log', handler);
  try {
    await job.exec(['-i', job.names[0], '-vf', `select='gt(scene\\,${values.threshold})',showinfo`, '-f', 'null', '-']);
  } finally { job.ffmpeg.off?.('log', handler); }
  const unique = [...new Set(times.map(time => Math.round(time * 1000) / 1000))].sort((a, b) => a - b);
  const formatAt = seconds => {
    const total = Math.round(seconds);
    return `${String(Math.floor(total / 3600)).padStart(2, '0')}:${String(Math.floor(total % 3600 / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  };
  const rows = unique.map((time, index) => [index + 1, Math.round(time * 10) / 10, formatAt(time)]);
  const text = rows.map(row => row[2] + '  (' + row[1] + 's)').join('\n') + '\n';
  return { stats: { 'Scene changes': unique.length }, table: rows.length ? { headers: ['#', 'Seconds', 'Time'], rows } : undefined, text: rows.length ? text : 'No scene changes passed the threshold. Lower it to detect softer cuts.', files: [download(basename(values.files[0].name) + '-scenes.txt', rows.length ? text : 'No scene changes passed the threshold. Lower it to detect softer cuts.\n', 'text/plain')] };
}, context));
tools['loudness-analyzer'] = tool('Measure integrated loudness (LUFS), true peak, and loudness range without changing audio.', [audio, dec('target', 'Reference target (LUFS)', -16, -70, -5)], (values, context) => engineTask(values.files, async job => {
  const chunks = [];
  const handler = ({ message }) => { chunks.push(String(message)); };
  job.ffmpeg.on('log', handler);
  try {
    await job.exec(['-i', job.names[0], '-vn', '-af', `loudnorm=I=${values.target}:TP=-1.5:LRA=11:print_format=json`, '-f', 'null', '-']);
  } finally { job.ffmpeg.off?.('log', handler); }
  const joined = chunks.join('\n');
  const blocks = [...joined.matchAll(/\{[\s\S]*?\}/g)].map(match => { try { return JSON.parse(match[0]); } catch { return null; } }).filter(Boolean);
  const measured = blocks.at(-1);
  if (!measured?.input_i) throw new Error('The loudness measurement did not return data. The engine logs were: ' + joined.slice(-400));
  return { stats: { 'Integrated loudness (LUFS)': measured.input_i, 'True peak (dBTP)': measured.input_tp, 'Loudness range (LU)': measured.input_lra, 'Threshold short-term (LUFS)': measured.input_thresh, 'Gain to apply (dB)': measured.target_offset }, text: JSON.stringify(measured, null, 2) };
}, context));
tools['vocal-remover'] = tool('Reduce vocals with a mid-side channel subtraction (works best on centered mixes).', [audio, audioFormat], (values, context) => engineTask(values.files, async job => {
  if (needTrack(await job.probe(), 'audio').channels < 2) throw new Error('This recording is mono. Removing vocals compares the left and right channels, so a stereo mix is needed.');
  const output = 'no-vocals.' + values.format.toLowerCase();
  await job.exec(['-i', job.names[0], '-map', '0:a:0', '-vn', '-af', 'pan=stereo|c0=0.5*c0-0.5*c1|c1=0.5*c0-0.5*c1', ...audioArgs(values.format), output], { seconds: await job.duration('audio') });
  const bytes = await job.result(output, { audio: true });
  return { files: [download(basename(values.files[0].name) + '-no-vocals.' + values.format.toLowerCase(), bytes, audioTypes[values.format])], note: 'Centered vocals cancel out; bass and kick usually sit in the center too and will thin out.' };
}, context));
// Runs one picture filter, or a list with one for each video track, over a whole video and keeps all its tracks.
async function filterVideo(job, filter, format, output) {
  const info = await job.probe();
  needTrack(info, 'video');
  const { video: pictures, audio: sound } = tracksOf(info), covers = await coverArgs(job, info, format, { first: pictures.length });
  const args = [...pictures, ...sound].flatMap(stream => ['-map', '0:' + stream.index]);
  pictures.forEach((_, i) => args.push('-filter:v:' + i, (Array.isArray(filter) ? filter[i] : filter) + ',' + evenSize));
  await job.exec(['-i', job.names[0], ...args, ...videoArgs(format, { audio: sound }), ...covers.args, output], { seconds: await job.duration('video') });
  return { bytes: await job.result(output, { video: true }), left: covers.lost && coverName(covers.lost) };
}
for (const [id, description, filterOf] of [
  ['deinterlace-tool', 'Remove interlacing from archived video (yadif).', () => 'yadif=1'],
  ['video-enhance', 'Denoise and sharpen video with named presets.', preset => ({ Denoise: 'hqdn3d=4:3:6:4', Sharpen: 'unsharp=5:5:0.8:3:3:0.5', 'Denoise and sharpen': 'hqdn3d=4:3:6:4,unsharp=5:5:0.8:3:3:0.5' })[preset]]
]) {
  const fields = [video, videoFormat];
  if (id === 'video-enhance') fields.splice(1, 0, choice('preset', 'Preset', ['Denoise', 'Sharpen', 'Denoise and sharpen']));
  tools[id] = tool(description, fields, (values, context) => engineTask(values.files, async job => {
    const output = 'enhanced.' + values.format.toLowerCase();
    const { bytes, left } = await filterVideo(job, filterOf(values.preset), values.format, output);
    return { files: [download(basename(values.files[0].name) + '-enhanced.' + values.format.toLowerCase(), bytes, videoTypes[values.format])], ...leftOut(values.format, [left]) };
  }, context));
}
tools['video-to-webp'] = tool('Convert a video clip to a looping animated WebP.', [video, dec('fps', 'Frames per second', 12, 1, 30), integer('width', 'Width (px)', 480, 16, 1920), integer('quality', 'Quality (0-100)', 80, 1, 100)], (values, context) => engineTask(values.files, async job => {
  await job.exec(['-i', job.names[0], '-vf', `fps=${values.fps},scale=${values.width}:-2`, '-c:v', 'libwebp', '-quality', String(values.quality), '-loop', '0', 'output.webp']);
  const bytes = await job.ffmpeg.readFile('output.webp');
  return { files: [download(basename(values.files[0].name) + '.webp', bytes, 'image/webp')] };
}, context));
tools['sticker-maker'] = tool('Turn a short clip or still image into a square sticker (WebP or GIF).', [files('video/*,image/*,.heic,.heif', false, 'Choose video or image'), choice('format', 'Sticker format', ['WebP', 'GIF']), dec('seconds', 'Duration from stills/clips (s)', 3, 0.5, 15)], (values, context) => engineTask(values.files, async job => {
  const file = values.files[0];
  const isImage = file.type.startsWith('image/');
  const inputArgs = isImage ? ['-loop', '1', '-t', String(values.seconds)] : [];
  const output = values.format === 'WebP' ? 'sticker.webp' : 'sticker.gif';
  const codecArgs = values.format === 'WebP' ? ['-c:v', 'libwebp', '-quality', '80', '-loop', '0'] : ['-gifflags', '-transdiff'];
  await job.exec([...inputArgs, '-i', job.names[0], '-t', String(values.seconds), '-vf', 'fps=12,scale=512:512:force_original_aspect_ratio=increase,crop=512:512', ...codecArgs, output]);
  const bytes = await job.ffmpeg.readFile(output);
  return { files: [download(basename(file.name) + '-sticker.' + values.format.toLowerCase(), bytes, values.format === 'WebP' ? 'image/webp' : 'image/gif')] };
}, context));
tools['ringtone-maker'] = tool('Cut a ringtone-length clip with fade in and out.', [audio, dec('start', 'Start (seconds)', 0), dec('duration', 'Length (seconds)', 30, 1, 120), dec('fade', 'Fade (seconds)', 2, 0, 10), choice('format', 'Output format', ['MP3', 'M4A', 'OGG'])], (values, context) => engineTask(values.files, async job => {
  const { channels } = needTrack(await job.probe(), 'audio');
  const start = Number(values.start), length = Math.min(Number(values.duration), await lengthFrom(job, start, 'audio'));
  const fade = Math.min(Number(values.fade), length / 2);
  const af = fades(fade, fade, length);
  const output = 'ringtone.' + values.format.toLowerCase();
  await job.exec(['-ss', String(start), '-i', job.names[0], '-t', String(length), '-map', '0:a:0', '-vn', ...(af ? ['-af', af] : []), ...audioArgs(values.format, { channels }), output], { seconds: length });
  const bytes = await job.result(output, { audio: true });
  return { stats: { Length: Math.round(length * 10) / 10 + ' s' }, files: [download(basename(values.files[0].name) + '-ringtone.' + values.format.toLowerCase(), bytes, audioTypes[values.format])] };
}, context));
tools['hls-ladder'] = tool('Encode an adaptive HLS ladder (720p, 480p, 360p) as a ZIP of playlists and segments.', [video, choice('ladder', 'Ladder', ['720p + 480p + 360p', '720p only', '480p + 360p'])], (values, context) => engineTask(values.files, async job => {
  const { ffmpeg, exec, probe, names, signal, progress } = job;
  const heights = { '720p + 480p + 360p': [720, 480, 360], '720p only': [720], '480p + 360p': [480, 360] }[values.ladder];
  const items = [];
  const info = await probe();
  const picture = needTrack(info, 'video'), sound = tracksOf(info).audio.slice(0, 1), seconds = await job.duration('video');
  const subtitle = tracksOf(info).subtitle.find(stream => !drawnSubtitle(stream));
  for (const height of heights) {
    progress(`Encoding ${height}p variant…`);
    await ffmpeg.createDir(`hls${height}`, { signal }).catch(() => {});
    await exec(['-i', names[0], '-map', '0:' + picture.index, ...(sound.length ? ['-map', '0:a:0'] : []), ...(subtitle ? ['-map', '0:' + subtitle.index, '-c:s', 'webvtt'] : []), '-vf', `scale=-2:${height}`, ...videoArgs('MKV', { audio: sound }), '-hls_time', '6', '-hls_list_size', '0', `hls${height}/index.m3u8`], { seconds });
    const entries = await ffmpeg.listDir(`hls${height}`, { signal });
    for (const entry of entries) {
      if (entry.isDir) continue;
      progress(`Packing ${height}p segment ${entry.name}…`);
      const bytes = await ffmpeg.readFile(`hls${height}/${entry.name}`, undefined, { signal });
      items.push({ name: `${height}/${entry.name}`, blob: new Blob([bytes]) });
    }
  }
  const master = '#EXTM3U\n#EXT-X-VERSION:3\n' + heights.map(height => `#EXT-X-STREAM-INF:BANDWIDTH=${height * 800},RESOLUTION=${Math.round(height * 16 / 9)}x${height}\n${height}/index.m3u8`).join('\n') + '\n';
  items.push({ name: 'master.m3u8', blob: new Blob([master], { type: 'application/vnd.apple.mpegurl' }) });
  const packed = await packageFiles(items, 'hls-ladder');
  return { stats: { Variants: heights.length, Segments: items.length - 1 }, text: master, files: [packed] };
}, context));
const wav16 = (values, rate) => {
  const buffer = new ArrayBuffer(44 + values.length * 2);
  const view = new DataView(buffer);
  const ascii = (value, start) => [...value].forEach((char, i) => view.setUint8(start + i, char.charCodeAt(0)));
  ascii('RIFF', 0); ascii('WAVEfmt ', 8); ascii('data', 36);
  view.setUint32(4, 36 + values.length * 2, true); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  view.setUint32(40, values.length * 2, true);
  for (let i = 0; i < values.length; i++) view.setInt16(44 + i * 2, Math.round(clamp(values[i], -1, 1) * 32767), true);
  return buffer;
};
async function decodeChannels(file, context) {
  try {
    const decoder = new AudioContext();
    try {
      const decoded = await decoder.decodeAudioData(await file.arrayBuffer());
      return { sampleRate: decoded.sampleRate, channels: Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i)) };
    } finally { await decoder.close(); }
  } catch {
    const { sampleRate, values } = await samples(file, context);
    return { sampleRate, channels: [values] };
  }
}
tools['loudness-meter'] = tool('Measure integrated loudness (BS.1770 LUFS) and peak level of an audio file.', [audio], async ({ files }, context) => {
  const source = requireFile(files, 'audio file');
  const { sampleRate, channels } = await decodeChannels(source, context);
  const biquad = (input, { b, a }) => {
    const out = new Float32Array(input.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < input.length; i++) {
      const x = input[i];
      const y = b[0] * x + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
      out[i] = y; x2 = x1; x1 = x; y2 = y1; y1 = y;
    }
    return out;
  };
  const shelf = { b: [1.53512485958697, -2.69169618940638, 1.19839281085285], a: [1, -1.69065929334858, 0.73248077421585] };
  const highpass = { b: [1, -2, 1], a: [1, -1.99004745483398, 0.99007225036621] };
  const weighted = channels.map(channel => biquad(biquad(channel, shelf), highpass));
  const blockLen = Math.round(0.4 * sampleRate), hop = Math.max(1, Math.round(0.1 * sampleRate));
  const blocks = [];
  for (let start = 0; start + blockLen <= weighted[0].length; start += hop) {
    let sum = 0;
    for (const channel of weighted) {
      let square = 0;
      for (let i = start; i < start + blockLen; i++) square += channel[i] * channel[i];
      sum += square / blockLen;
    }
    blocks.push(sum);
  }
  const loud = z => z > 0 ? -0.691 + 10 * Math.log10(z) : -Infinity;
  const average = values => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
  const absoluteGated = blocks.filter(z => loud(z) > -70);
  const relativeThreshold = loud(average(absoluteGated)) - 10;
  const gated = absoluteGated.filter(z => loud(z) > relativeThreshold);
  const integrated = loud(average(gated));
  const momentary = Math.max(...blocks.map(loud));
  let peak = 0, squareSum = 0, count = 0;
  for (const channel of channels) for (const value of channel) { peak = Math.max(peak, Math.abs(value)); squareSum += value * value; count++; }
  const fmt = value => Number.isFinite(value) ? Math.round(value * 10) / 10 : '—';
  return { stats: { 'Integrated LUFS': fmt(integrated), 'Momentary max LUFS': fmt(momentary), 'Peak dBFS': fmt(20 * Math.log10(peak || 1e-9)), 'RMS dBFS': fmt(10 * Math.log10((squareSum / Math.max(1, count)) || 1e-12)) } };
});
tools['silence-splitter'] = tool('Split audio into segments at silences and download them as a ZIP of WAV files.', [audio, dec('threshold', 'Silence threshold (dB)', -50, -120, 0), dec('minSilence', 'Minimum silence (seconds)', 0.5, 0.01, 3600)], async ({ files, threshold, minSilence }, context) => {
  const source = requireFile(files, 'audio file');
  const { sampleRate, values } = await samples(source, context);
  const limit = 10 ** (threshold / 20);
  const minSamples = Math.round(minSilence * sampleRate);
  const splits = [];
  let runStart = 0, silent = false;
  for (let i = 0; i <= values.length; i++) {
    const isSilent = i < values.length && Math.abs(values[i]) < limit;
    if (isSilent && !silent) { silent = true; runStart = i; }
    else if (!isSilent && silent) {
      if (i - runStart >= minSamples) splits.push(Math.round((runStart + i) / 2));
      silent = false;
    }
  }
  const bounds = [0, ...splits, values.length];
  const items = [];
  for (let s = 0; s < bounds.length - 1; s++) items.push({ name: `segment-${String(s + 1).padStart(2, '0')}.wav`, blob: new Blob([wav16(values.subarray(bounds[s], bounds[s + 1]), sampleRate)], { type: 'audio/wav' }) });
  const archive = await packageFiles(items, basename(source.name).replace(/\.[^.]+$/, '') + '-segments');
  return { stats: { Segments: items.length, 'Sample rate': sampleRate }, files: [archive] };
});
tools['deshake'] = tool('Stabilize a shaky video with the ffmpeg deshake filter.', [video, integer('block', 'Search block size (px)', 16, 8, 64)], async ({ files, block }, context) => {
  const source = requireFile(files, 'video file');
  return engineTask([source], async job => {
    const { bytes, left } = await filterVideo(job, `deshake=rx=${block}:ry=${block}`, 'MP4', 'output.mp4');
    return { stats: { 'Block size': block }, files: [download(basename(source.name).replace(/\.[^.]+$/, '') + '-stable.mp4', bytes, 'video/mp4')], ...(left ? { note: `MP4 cannot hold ${left} of this file, so that part was left out.` } : {}) };
  }, context);
});
tools['timelapse'] = tool('Turn a sequence of photos into a timelapse MP4, frames ordered by filename.', [image, integer('fps', 'Frames per second', 5, 1, 120)], async ({ files, fps }, context) => {
  const list = [...(Array.isArray(files) ? files : files ? [files] : [])].sort((a, b) => a.name.localeCompare(b.name));
  if (!list.length) throw new Error('Choose at least one image.');
  return engineTask(list, async job => {
    const pngs = [];
    let width, height;
    for (const file of list) {
      const img = await imageOf(file);
      try {
        width ??= img.width; height ??= img.height;
        const canvas = canvasOf(width, height);
        const ctx = canvas.getContext('2d');
        const scale = Math.max(width / img.width, height / img.height);
        ctx.drawImage(img, (width - img.width * scale) / 2, (height - img.height * scale) / 2, img.width * scale, img.height * scale);
        pngs.push(new Uint8Array(await (await imageBlob(canvas)).arrayBuffer()));
      } finally { img.close?.(); }
    }
    for (const [i, png] of pngs.entries()) await job.ffmpeg.writeFile(`frame${String(i + 1).padStart(4, '0')}.png`, png);
    await job.exec(['-framerate', String(fps), '-i', 'frame%04d.png', '-vf', evenSize, ...videoArgs('MP4', { audio: [] }), 'output.mp4'], { seconds: list.length / fps });
    const bytes = await job.result('output.mp4', { video: true });
    return { stats: { Frames: list.length, FPS: fps }, files: [download('timelapse.mp4', bytes, 'video/mp4')] };
  }, context);
});
tools['audio-trim-widget'] = tool('Trim audio interactively with a waveform preview, then export the selection.', [], null, { widget: 'audio-trim-widget' });
tools['video-trim-widget'] = tool('Trim video interactively with start and end sliders, then export the selection.', [], null, { widget: 'video-trim-widget' });
