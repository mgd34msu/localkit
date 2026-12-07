import { field, files, number, choice, toggle, tool, download, bytesOf, requireFile, basename, clamp, precision } from './schema.js';
import { canvasOf, imageOf, imageBlob, imageCanvas } from './images.js';
import { packageFiles } from './files.js';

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
const limit = 512 * 1024 ** 2;
const extension = file => file.name.split('.').at(-1).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'bin';
const originName = (file, i = 0) => `input-${i}.${extension(file)}`;

async function engineTask(files, job, { signal, progress }) {
  requireFile(files, 'media file');
  if (files.reduce((total, file) => total + file.size, 0) > limit) throw new Error('Choose up to 512 MB of media per operation.');
  const [{ FFmpeg }, { default: coreURL }, { default: wasmURL }] = await Promise.all([
    import('@ffmpeg/ffmpeg'), import('@ffmpeg/core?url'), import('@ffmpeg/core/wasm?url'),
  ]);
  const ffmpeg = new FFmpeg();
  const terminate = () => ffmpeg.terminate();
  signal?.addEventListener('abort', terminate, { once: true });
  if (signal?.aborted) throw new Error('Media task cancelled.');
  let logs = [];
  let lastProgress = -10;
  ffmpeg.on('log', ({ message }) => {
    logs.push(message);
    if (logs.length > 24) logs.shift();
  });
  ffmpeg.on('progress', ({ progress: value }) => {
    const percent = Math.round(Math.max(0, Math.min(1, value)) * 100);
    if (percent >= lastProgress + 5) { lastProgress = percent; progress(`Processing media… ${percent}%`); }
  });
  try {
    progress('Loading the local media engine…');
    await ffmpeg.load({ coreURL: new URL(coreURL, location.href).href, wasmURL: new URL(wasmURL, location.href).href }, { signal });
    const names = files.map(originName);
    for (const [i, file] of files.entries()) await ffmpeg.writeFile(names[i], await bytesOf(file), { signal });
    const exec = async args => {
      logs = [];
      const status = await ffmpeg.exec(args, 180000, { signal });
      if (status !== 0) throw new Error(logs.join('\n') || 'The input format or encoding settings could not be processed.');
    };
    const probe = async (name = names[0]) => {
      const output = 'probe.json';
      logs = [];
      await ffmpeg.ffprobe(['-v', 'error', '-show_format', '-show_streams', '-of', 'json', name, '-o', output], 20000, { signal });
      let info;
      try {
        info = JSON.parse(await ffmpeg.readFile(output, 'utf8', { signal }));
      } catch {
        throw new Error(logs.join('\n') || 'Unable to identify the media streams.');
      }
      if (!info.format || !info.streams?.length) throw new Error('No supported media stream was found.');
      return info;
    };
    return await job({ ffmpeg, exec, probe, names, signal, progress });
  } finally {
    terminate();
    signal?.removeEventListener('abort', terminate);
  }
}
const audioCodecs = {
  WAV: ['pcm_s16le', 'audio/wav'], MP3: ['libmp3lame', 'audio/mpeg'], FLAC: ['flac', 'audio/flac'],
  OGG: ['libvorbis', 'audio/ogg'], M4A: ['aac', 'audio/mp4'], OPUS: ['libopus', 'audio/ogg'],
};
const videoTypes = { MP4: 'video/mp4', WebM: 'video/webm', MKV: 'video/x-matroska' };
const timeline = values => [...(values.start ? ['-ss', String(values.start)] : []), ...(values.duration ? ['-t', String(values.duration)] : [])];
function tempoFilter(speed) {
  const filters = [];
  for (; speed > 2; speed /= 2) filters.push('atempo=2');
  for (; speed < .5; speed *= 2) filters.push('atempo=0.5');
  return [...filters, 'atempo=' + speed].join(',');
}
const mediaAudio = {
  'audio-trimmer': ['Trim a region of an audio recording.', [...span], () => ''],
  'extract-audio': ['Extract the audio track from a local video.', [...span], () => ''],
  'audio-volume': ['Adjust audio volume by a percentage.', [percent('gain', 'Volume (%)', 125)], ({ gain }) => 'volume=' + gain / 100],
  'audio-fade': ['Fade in and out using the file duration.', [dec('from', 'Fade-in seconds', 2), dec('to', 'Fade-out seconds', 2)], async ({ from, to }, { probe }) => {
    const seconds = Number((await probe()).format.duration);
    return `afade=t=in:d=${from},afade=t=out:st=${Math.max(0, seconds - to)}:d=${to}`;
  }],
  'audio-speed': ['Change playback speed and pitch together.', [dec('speed', 'Speed multiplier', 1.25, .1, 5)], ({ speed }) => `aresample=48000,asetrate=${Math.round(48000 * speed)},aresample=48000`],
  'audio-tempo': ['Change audio tempo while keeping pitch stable.', [dec('speed', 'Tempo multiplier', 1.25, .1, 5)], ({ speed }) => tempoFilter(speed)],
  'audio-pitch': ['Shift the pitch in semitones while preserving the duration.', [dec('semitones', 'Semitones', 3, -24, 24)], ({ semitones }) => {
    const factor = 2 ** (semitones / 12);
    return `aresample=48000,asetrate=${Math.round(48000 * factor)},aresample=48000,${tempoFilter(1 / factor)}`;
  }],
  'reverse-audio': ['Play samples in reverse and export the result.', [], () => 'areverse'],
  'normalize-audio': ['Normalize audio loudness to a target LUFS value.', [dec('level', 'Target LUFS', -16, -70, -5)], ({ level }) => `loudnorm=I=${level}:LRA=11:TP=-1.5`],
  'remove-silence': ['Remove quiet sections from an audio recording.', [dec('threshold', 'Silence threshold (dB)', -45, -100, -1), dec('seconds', 'Minimum silence (seconds)', .5, .01, 30)], ({ threshold, seconds }) => `silenceremove=start_periods=1:start_duration=${seconds}:start_threshold=${threshold}dB:stop_periods=-1:stop_duration=${seconds}:stop_threshold=${threshold}dB`],
  'stereo-to-mono': ['Mix audio channels down to a single channel.', [], () => ''],
  'audio-converter': ['Convert audio to WAV, MP3, FLAC, Ogg, AAC or Opus.', [], () => ''],
};
for (const [id, [description, fields, filter]] of Object.entries(mediaAudio)) {
  tools[id] = tool(description, [id === 'extract-audio' ? video : audio, ...fields, audioFormat], (values, context) => engineTask(values.files, async job => {
    const [codec, mime] = audioCodecs[values.format];
    const output = 'audio.' + values.format.toLowerCase();
    const af = await filter(values, job);
    const args = ['-i', job.names[0], ...timeline(values), '-map', '0:a:0', '-vn', ...(af ? ['-af', af] : []), ...(id === 'stereo-to-mono' ? ['-ac', '1'] : []), '-c:a', codec, output];
    await job.exec(args);
    const bytes = await job.ffmpeg.readFile(output);
    return { files: [download(basename(values.files[0].name) + '-' + output, bytes, mime)] };
  }, context));
}
tools['audio-joiner'] = tool('Join audio files in selection order and export a single recording.', [{ ...audio, multiple: true, label: 'Choose audio files' }, audioFormat], (values, context) => engineTask(values.files, async job => {
  const [codec, mime] = audioCodecs[values.format];
  const inArgs = job.names.flatMap(name => ['-i', name]);
  const normalization = job.names.map((_, i) => `[${i}:a:0]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`).join(';');
  const join = job.names.map((_, i) => `[a${i}]`).join('') + `concat=n=${job.names.length}:v=0:a=1[out]`;
  const filename = 'joined.' + values.format.toLowerCase();
  await job.exec([...inArgs, '-filter_complex', normalization + ';' + join, '-map', '[out]', '-c:a', codec, filename]);
  return { files: [download(filename, await job.ffmpeg.readFile(filename), mime)] };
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
    const output = 'video.' + (target === 'WebM' ? 'webm' : target.toLowerCase());
    const vf = filter(values);
    const args = ['-i', job.names[0], ...timeline(values), '-map', '0:v:0', '-map', '0:a:0?', '-vf', [vf, 'pad=ceil(iw/2)*2:ceil(ih/2)*2'].filter(Boolean).join(',')];
    if (id === 'mute-video') args.push('-an');
    if (id === 'video-speed') {
      args.push('-fps_mode', 'vfr', '-enc_time_base', '1:1000');
      if ((await job.probe()).streams.some(stream => stream.codec_type === 'audio')) args.push('-af', tempoFilter(values.speed));
    }
    args.push(...(target === 'WebM' ? ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(values.quality), '-deadline', 'good', '-cpu-used', '3', '-threads:v', '1', '-row-mt', '0', '-pix_fmt', 'yuv420p', '-c:a', 'libopus'] : ['-c:v', 'libx264', '-crf', String(values.quality), '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac']));
    if (target === 'MP4') args.push('-movflags', '+faststart');
    await job.exec([...args, output]);
    return { files: [download(basename(values.files[0].name) + '-' + output, await job.ffmpeg.readFile(output), videoTypes[target])] };
  }, context));
}
for (const [id, kind] of [['audio-inspector', 'audio'], ['video-inspector', 'video']]) {
  tools[id] = tool('Inspect media streams, codecs, dimensions and available tags.', [kind === 'audio' ? audio : video], ({ files }, context) => engineTask(files, async job => {
    const info = await job.probe();
    const common = { Name: files[0].name, Format: info.format.format_long_name || info.format.format_name, 'Duration (s)': precision(Number(info.format.duration)), Bytes: files[0].size, 'Bit rate': info.format.bit_rate || '—' };
    const rows = info.streams.map(stream => [stream.index, stream.codec_type, stream.codec_name, stream.width ? `${stream.width} × ${stream.height}` : '—', stream.sample_rate || '—', stream.channels || '—', stream.avg_frame_rate || '—']);
    return { stats: common, table: { headers: ['Index', 'Type', 'Codec', 'Resolution', 'Sample rate', 'Channels', 'FPS'], rows }, ...(info.format.tags ? { tree: info.format.tags } : {}) };
  }, context));
}
const frameCount = integer('count', 'Frames', 12, 1, 100);
const frameFields = [video, start, frameCount, dec('interval', 'Seconds between frames', 1, .01, 10000), integer('width', 'Maximum width', 720, 16, 4096)];
async function collectFrames(values, job, gif = false) {
  const filename = 'frame-%04d.png';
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
  return { files: [download('thumbnails.png', await imageBlob(canvas))] };
}, context));
tools['video-to-gif'] = tool('Encode a local video clip as an animated GIF.', [video, start, dec('duration', 'Duration (seconds)', 4, .1, 45), integer('fps', 'Frames per second', 12, 1, 30), integer('width', 'Maximum width', 480, 32, 1280)], (values, context) => engineTask(values.files, async job => {
  const filter = `fps=${values.fps},scale='min(${values.width},iw)':-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse`;
  await job.exec(['-ss', String(values.start), '-i', job.names[0], '-t', String(values.duration), '-filter_complex', filter, '-an', '-loop', '0', 'clip.gif']);
  return { files: [download('clip.gif', await job.ffmpeg.readFile('clip.gif'), 'image/gif')] };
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
    const source = await imageOf(file);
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
  return { files: [download('animation.gif', encoder.bytes(), 'image/gif')] };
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
  const { values, sampleRate } = await samples(requireFile(files, 'audio file'), context);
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
  return { stats: { 'Duration (s)': precision(values.length / sampleRate), 'Sample rate': sampleRate }, files: [download('waveform.png', await imageBlob(canvas))] };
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
  const { values, sampleRate } = await samples(requireFile(files, 'audio file'), context);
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
  return { stats: { 'Strongest frequency (Hz)': precision(frequency), 'Maximum frequency (Hz)': sampleRate / 2 }, files: [download('spectrogram.png', await imageBlob(canvas))] };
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
  return { files: [download('dtmf.wav', wave(sequence.length * step, 22050, shape), 'audio/wav')] };
});
for (const [id, description] of Object.entries({
  'screen-recorder': 'Capture a screen or window and save a local recording.',
  'webcam-recorder': 'Record and download video from the camera.',
  'voice-recorder': 'Record and download audio from the microphone.',
  'webcam-photo': 'Capture a still image from the camera.',
})) tools[id] = tool(description, [], null, { widget: id });
