// Sound samples for the tools that measure, draw or cut recordings: all channels at the file's own sample rate,
// WAV files, places to split at and loudness. For Audio Studio also waveforms, two channels from any number and fades.
import { engineTask, needTrack, storedDuration, wavCodec } from './media.js';
import { extent, sumNumbers } from './numbers.js';

const MP3_RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
const MP3_BITS = [[0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]];
// Rate and length in bytes of the MP3 frame that starts at a position, or undefined when there is none.
function mp3Frame(bytes, at) {
  const [a, b, c] = bytes.subarray(at, at + 3);
  if (a !== 0xff || (b & 0xe6) !== 0xe2) return undefined;
  const version = b >> 3 & 3, rate = MP3_RATES[version]?.[c >> 2 & 3], kilobits = MP3_BITS[version === 3 ? 1 : 0][c >> 4];
  return rate && kilobits ? { rate, size: Math.floor((version === 3 ? 144000 : 72000) * kilobits / rate) + (c >> 1 & 1) } : undefined;
}
// Files made of parts with a length in front of each: MP4 and MOV files with their boxes, WebM and MKV files with their
// elements. These return the content of the parts with a name, or number, inside `data`.
const viewOf = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const nameAt = (bytes, at) => String.fromCharCode(...bytes.subarray(at, at + 4));
function boxes(data, name) {
  const view = viewOf(data), found = [];
  for (let at = 0; at + 8 <= data.length;) {
    const long = view.getUint32(at) === 1 && at + 16 <= data.length, head = long ? 16 : 8;
    const size = long ? Number(view.getBigUint64(at + 8)) : view.getUint32(at) || data.length - at;
    if (size < head) break;
    if (nameAt(data, at + 4) === name) found.push(data.subarray(at + head, at + size));
    at += size;
  }
  return found;
}
function elements(data, wanted) {
  const found = [];
  for (let at = 0; at < data.length;) {
    // The zeros in front of the first bit that is set tell how many bytes follow.
    const idLength = Math.clz32(data[at]) - 23, sizeAt = at + idLength, sizeLength = Math.clz32(data[sizeAt]) - 23;
    if (idLength > 4 || sizeLength > 8 || sizeAt + sizeLength > data.length) break;
    let id = 0, size = data[sizeAt] & (1 << 8 - sizeLength) - 1, open = size === (1 << 8 - sizeLength) - 1;
    for (let i = at; i < sizeAt; i++) id = id * 256 + data[i];
    for (let i = 1; i < sizeLength; i++) { size = size * 256 + data[sizeAt + i]; open &&= data[sizeAt + i] === 255; }
    const from = sizeAt + sizeLength, end = open ? data.length : from + size;
    if (id === wanted) found.push(data.subarray(from, end));
    at = end;
  }
  return found;
}
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
// AAC at a low rate can hold a part that doubles the rate, which often shows only when it is decoded.
const plainAac = rate => rate > 24000 ? rate : 0;
// Rate in the settings of an AAC decoder: 5 bits for the kind and 4 bits for the rate, where 15 means that 24 bits with
// the rate follow, then 4 bits for the channels. A doubled rate follows after the kinds 5 and 29, or behind the settings.
function aacRate(settings) {
  let bits = Array.from(settings.subarray(0, 20), byte => byte.toString(2).padStart(8, '0')).join('');
  const take = count => { const value = parseInt(bits.slice(0, count), 2); bits = bits.slice(count); return value; };
  const rate = () => { const index = take(4); return (index === 15 ? take(24) : AAC_RATES[index]) || 0; };
  const kind = take(5), first = rate();
  if (kind === 31) return 0;
  take(4);
  if (kind === 5 || kind === 29) return rate();
  bits = bits.slice(3);
  if (take(11) === 0x2b7 && take(5) === 5 && take(1)) return rate();
  return plainAac(first);
}
// The parts of an esds box have a kind and a length in groups of seven bits. Returns the kind of sound and the settings.
function soundSettings(data) {
  let at = 4, kind = 0;
  while (at < data.length) {
    const tag = data[at++];
    let size = 0;
    do size = size << 7 | data[at] & 127; while (data[at++] & 128);
    if (tag === 5) return { kind, settings: data.subarray(at, at + size) };
    // The first part has a number and flags, and what these announce. The second one has the kind and 12 further bytes.
    if (tag === 3) { const flags = data[at + 2]; at += 3 + (flags & 128 ? 2 : 0) + (flags & 64 ? 1 + data[at + 3] : 0) + (flags & 32 ? 2 : 0); }
    else if (tag === 4) { kind = data[at]; at += 13; }
    else at += size;
  }
  return { kind, settings: new Uint8Array() };
}
function mp4Rate(bytes) {
  const inside = (data, ...path) => path.reduce((list, name) => list.flatMap(data => boxes(data, name)), [data]);
  const track = inside(bytes, 'moov', 'trak', 'mdia').find(data => boxes(data, 'hdlr').some(box => nameAt(box, 8) === 'soun'));
  const [table] = track ? inside(track, 'minf', 'stbl', 'stsd') : [];
  if (!table || table.length < 44) return 0;
  // The entry states a rate too, but only up to 65535. For more, some programs write half of it and some nothing.
  const codec = nameAt(table, 12), more = table.subarray(44 + ([0, 16, 36][viewOf(table).getUint16(24)] || 0));
  if (codec === 'Opus') return 48000;
  if (codec === 'fLaC') { const [data] = boxes(more, 'dfLa'); return data?.length > 20 ? data[18] << 12 | data[19] << 4 | data[20] >> 4 : 0; }
  // MOV files have the settings one level deeper.
  const [data] = codec === 'mp4a' ? [more, ...boxes(more, 'wave')].flatMap(part => boxes(part, 'esds')) : [];
  if (!data) return 0;
  const { kind, settings } = soundSettings(data);
  // 0x40 and 0x66 to 0x68 stand for AAC, others for example for MP3.
  return /^(?:64|10[2-4])$/.test(kind) ? aacRate(settings) : viewOf(table).getUint16(40);
}
function webmRate(bytes) {
  const inside = (data, ...path) => path.reduce((list, id) => list.flatMap(data => elements(data, id)), [data]);
  // The segment, its list of tracks and each track. Kind 2 is sound.
  const track = inside(bytes, 0x18538067, 0x1654ae6b, 0xae).find(data => elements(data, 0x83)[0]?.at(-1) === 2);
  if (!track) return 0;
  const codec = String.fromCharCode(...elements(track, 0x86)[0] ?? []);
  if (codec.startsWith('A_OPUS')) return 48000;
  const [stated, played] = [0xb5, 0x78b5].map(id => { const [value] = inside(track, 0xe1, id); return value?.length === 4 ? viewOf(value).getFloat32(0) : value?.length === 8 ? viewOf(value).getFloat64(0) : 0; });
  return Math.round(played || (codec.startsWith('A_AAC') ? plainAac(stated) : stated));
}
// Rate and length in bytes of the raw AAC frame that starts at a position, or undefined when there is none.
function aacFrame(bytes, at) {
  if (bytes[at] !== 0xff || (bytes[at + 1] & 0xf6) !== 0xf0) return undefined;
  const size = (bytes[at + 3] & 3) << 11 | bytes[at + 4] << 3 | bytes[at + 5] >> 5, rate = AAC_RATES[bytes[at + 2] >> 2 & 15];
  return rate && size > 7 ? { rate, size } : undefined;
}
// Sample rate stated in a WAV, FLAC, Ogg, MP3, MP4, WebM or raw AAC file. 0 for other files and where it is not certain.
export function sampleRateOf(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (from, length) => String.fromCharCode(...bytes.subarray(from, from + length));
  if (/^(RIFF|RF64|BW64)$/.test(text(0, 4)) && text(8, 4) === 'WAVE') {
    for (let at = 12; at + 16 <= bytes.length; at += 8 + view.getUint32(at + 4, true) + view.getUint32(at + 4, true) % 2) if (text(at, 4) === 'fmt ') return view.getUint32(at + 12, true);
    return 0;
  }
  if (/^(?:ftyp|moov|mdat|wide|free|skip)$/.test(text(4, 4))) return mp4Rate(bytes);
  if (view.byteLength > 4 && view.getUint32(0) === 0x1a45dfa3) return webmRate(bytes);
  if (text(0, 4) === 'OggS') {
    const at = 27 + bytes[26];
    if (text(at, 8) === 'OpusHead') return 48000;
    return text(at, 7) === '\x01vorbis' && at + 16 <= bytes.length ? view.getUint32(at + 12, true) : 0;
  }
  // Tags at the start, with their length in groups of seven bits.
  let at = 0;
  while (text(at, 3) === 'ID3') at += 10 + (bytes[at + 6] << 21 | bytes[at + 7] << 14 | bytes[at + 8] << 7 | bytes[at + 9]) + (bytes[at + 5] & 16 ? 10 : 0);
  if (text(at, 4) === 'fLaC') return at + 21 <= bytes.length ? bytes[at + 18] << 12 | bytes[at + 19] << 4 | bytes[at + 20] >> 4 : 0;
  const raw = aacFrame(bytes, at);
  if (raw && aacFrame(bytes, at + raw.size)?.rate === raw.rate) return plainAac(raw.rate);
  for (const end = Math.min(bytes.length, at + 65536); at < end; at++) {
    const frame = mp3Frame(bytes, at);
    if (frame && mp3Frame(bytes, at + frame.size)?.rate === frame.rate) return frame.rate;
  }
  return 0;
}

// Bits per sample of a WAV or FLAC file as wavParts() can write them: 24, 32 for more and for decimals, and 16 for all others.
export function depthOf(bytes) {
  const view = viewOf(bytes);
  let bits = 0;
  if (nameAt(bytes, 0) === 'RIFF' || nameAt(bytes, 0) === 'RF64') {
    for (let at = 12; at + 24 <= bytes.length; at += 8 + view.getUint32(at + 4, true) + view.getUint32(at + 4, true) % 2) if (nameAt(bytes, at) === 'fmt ') { bits = view.getUint16(at + 22, true); break; }
  } else if (nameAt(bytes, 0) === 'fLaC' && bytes.length > 21) bits = ((bytes[20] & 1) << 4 | bytes[21] >> 4) + 1;
  return bits > 24 ? 32 : bits > 16 ? 24 : 16;
}
// Speaker positions as in WAV files, one bit each: 8 is the bass channel, 0x730 are those behind and beside the listener.
const SPEAKERS = {
  mono: 0x4, stereo: 0x3, 2.1: 0xb, '3.0': 0x7, '3.0(back)': 0x103, '4.0': 0x107, quad: 0x33, 'quad(side)': 0x603, 3.1: 0xf, '5.0': 0x37, '5.0(side)': 0x607, 4.1: 0x10f,
  5.1: 0x3f, '5.1(side)': 0x60f, '6.0': 0x707, '6.0(front)': 0x6c3, hexagonal: 0x137, 6.1: 0x70f, '6.1(back)': 0x13f, '6.1(front)': 0x6cb, '7.0': 0x637, '7.0(front)': 0x6c7,
  7.1: 0x63f, '7.1(wide)': 0xff, '7.1(wide-side)': 0x6cf, octagonal: 0x737,
};
// For a file that states only the number of channels. FFmpeg assumes the same.
const USUAL = ['', 'mono', 'stereo', '2.1', '4.0', '5.0', '5.1', '6.1', '7.1'];
export const speakersOf = (count, layout) => SPEAKERS[layout] ?? SPEAKERS[USUAL[count]] ?? 0;
// Share of each channel in the loudness after BS.1770: none for the bass channel, 1.41 for those behind and beside.
export function channelWeights(count, speakers = 0) {
  const bits = Array.from({ length: 18 }, (_, i) => 1 << i).filter(bit => speakers & bit);
  return Array.from({ length: count }, (_, i) => bits[i] === 8 ? 0 : bits[i] & 0x730 ? 1.41 : 1);
}

// Lets the browser read a sound file. WebKit never answers when it is asked to decode nothing.
export const openSound = async (data, rate = 44100) => {
  if (!data.byteLength) throw new Error('The file is empty.');
  return new OfflineAudioContext(1, 1, rate).decodeAudioData(data);
};

// Samples of the first sound track as { sampleRate, channels, speakers, bits, full }: one Float32Array per channel, at the file's own
// sample rate or, when that is lower, at `lowest`. `bits` is the depth for a WAV file that is to keep that of the recording, and
// with `full` wavParts() writes its samples as they were.
export async function decodeSound(file, context, { lowest = 0 } = {}) {
  // The browser converts the sound to the rate it is asked for. It does not tell which channel is which, so for more than
  // two the media engine is asked first.
  const decode = async (data, rate, most = 2) => {
    const sound = await openSound(data, rate);
    if (sound.numberOfChannels > most) return undefined;
    await knownFull;
    return { full: browserFull, sampleRate: rate, channels: Array.from({ length: sound.numberOfChannels }, (_, i) => sound.getChannelData(i)), speakers: speakersOf(sound.numberOfChannels) };
  };
  const data = await file.arrayBuffer();
  const stated = sampleRateOf(new Uint8Array(data));
  if (stated) {
    const bits = depthOf(new Uint8Array(data));
    try { const sound = await decode(data, Math.max(stated, lowest)); if (sound) return { ...sound, bits }; } catch { /* The media engine reads more formats. */ }
  }
  const read = async job => {
    const info = await job.probe(), track = needTrack(info, 'audio');
    const sampleRate = Math.max(Number(track.sample_rate), lowest), count = track.channels, bits = { pcm_s16le: 16, pcm_s24le: 24 }[wavCodec([track])] || 32;
    if (!stated && count < 3) {
      try { const sound = await decode(await file.arrayBuffer(), sampleRate); if (sound) return { ...sound, bits }; } catch { /* Not a format of this browser. */ }
    }
    // Pieces of five minutes, so that a long recording is not held twice.
    const seconds = storedDuration(info, 'audio') || undefined;
    await job.exec(['-i', job.names[0], '-map', '0:' + track.index, '-c:a', 'pcm_f32le', '-ar', String(sampleRate), '-f', 'segment', '-segment_time', '300', '-segment_format', 'f32le', 'sound-%05d.raw'], { seconds });
    let channels = Array.from({ length: count }, () => new Float32Array(Math.ceil((seconds || 0) * sampleRate))), length = 0;
    for (const { name } of (await job.ffmpeg.listDir('/')).filter(entry => /^sound-\d+\.raw$/.test(entry.name)).sort((a, b) => a.name.localeCompare(b.name))) {
      const bytes = await job.ffmpeg.readFile(name, undefined, { signal: job.signal });
      await job.ffmpeg.deleteFile(name);
      const values = new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4)), frames = Math.floor(values.length / count);
      if (length + frames > channels[0].length) {
        channels = channels.map(channel => { const longer = new Float32Array(Math.ceil((length + frames) * 1.2)); longer.set(channel.subarray(0, length)); return longer; });
      }
      channels.forEach((channel, i) => { for (let at = i, to = length; to < length + frames; at += count, to++) channel[to] = values[at]; });
      length += frames;
    }
    if (!length) throw new Error('This file has no sound.');
    return { full: 32768, sampleRate, channels: channels.map(channel => channel.subarray(0, length)), speakers: speakersOf(count, track.channel_layout), bits };
  };
  try { return await engineTask([file], read, context); }
  catch (error) {
    if (context?.signal?.aborted) throw error;
    // The slim edition has no media engine, and files above its limit do not go in. Browsers read many formats themselves.
    try { return await decode(await file.arrayBuffer(), Math.max(stated || 48000, lowest), 32); } catch { throw error; }
  }
}

// Positions in the middle of every pause of at least `shortest` samples in which all channels stay below `limit`.
// Silence before the first and after the last sound is not a pause.
export function pauses(channels, limit, shortest) {
  const found = [], { length } = channels[0];
  let begin = -1;
  for (let i = 0; i < length; i++) {
    let quiet = true;
    for (let k = 0; quiet && k < channels.length; k++) quiet = Math.abs(channels[k][i]) < limit;
    if (quiet) continue;
    if (begin >= 0 && i > begin && i - begin >= shortest) found.push(Math.round((begin + i) / 2));
    begin = i + 1;
  }
  return found;
}

// Highest and mean level of the samples as { peak, rms } in dBFS, -Infinity without sound.
export function levels(channels) {
  let peak = 0, squares = 0;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) {
      const size = Math.abs(channel[i]);
      if (size > peak) peak = size;
      squares += size * size;
    }
  }
  return { peak: 20 * Math.log10(peak), rms: 10 * Math.log10(squares / (channels.length * channels[0].length)) };
}
// Loudness after ITU-R BS.1770 with the filters and gates of FFmpeg's ebur128: { integrated, momentary } in LUFS,
// -Infinity without sound.
export function loudness(channels, sampleRate, weights = channels.map(() => 1)) {
  const filter = (hz, q) => { const k = Math.tan(Math.PI * hz / sampleRate); return { k, q, a0: 1 + k / q + k * k }; };
  const shelf = filter(1681.974450955533, 0.7071752369554196), low = filter(38.13547087602444, 0.5003270373238773);
  const high = 10 ** (3.999843853973347 / 20), band = high ** 0.4996667741545416;
  const [b0, b1, b2] = [high + band * shelf.k / shelf.q + shelf.k ** 2, 2 * (shelf.k ** 2 - high), high - band * shelf.k / shelf.q + shelf.k ** 2].map(value => value / shelf.a0);
  const [[a1, a2], [c1, c2]] = [shelf, low].map(({ k, q, a0 }) => [2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]);
  // Energy of each tenth of a second. Four of them make one block of 400 ms.
  const step = Math.max(1, Math.round(sampleRate / 10)), steps = new Float64Array(Math.floor(channels[0].length / step));
  for (const [index, channel] of channels.entries()) {
    const weight = weights[index], { length } = channel;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0;
    for (let at = 0, k = 0; at < length; at += step, k++) {
      const end = Math.min(length, at + step);
      let sum = 0;
      for (let i = at; i < end; i++) {
        const x = channel[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2, z = y - 2 * y1 + y2 - c1 * z1 - c2 * z2;
        x2 = x1; x1 = x; y2 = y1; y1 = y; z2 = z1; z1 = z;
        sum += z * z;
      }
      if (k < steps.length) steps[k] += sum * weight;
      // After sound the filters fade towards values so small that calculating with them takes many times longer.
      if (Math.abs(z1) + Math.abs(y1) < 1e-30) x1 = x2 = y1 = y2 = z1 = z2 = 0;
    }
  }
  const blocks = Array.from({ length: Math.max(0, steps.length - 3) }, (_, i) => (steps[i] + steps[i + 1] + steps[i + 2] + steps[i + 3]) / (4 * step));
  const level = energy => energy > 0 ? 10 * Math.log10(energy) - 0.691 : -Infinity;
  const mean = values => values.length ? sumNumbers(values) / values.length : 0;
  const audible = blocks.filter(energy => level(energy) > -70), gate = level(mean(audible)) - 10;
  return { integrated: level(mean(audible.filter(energy => level(energy) > gate))), momentary: level(extent(blocks)[1]) };
}

// ---- Audio Studio. Channels are Float32Arrays of equal length with values from -1 to 1, as in an AudioBuffer.
export const channelsOf = buffer => Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
export const decibels = gain => 20 * Math.log10(gain);
export const gainOf = db => 10 ** (db / 20);

function loudest(channels, from, to) {
  let peak = 0;
  for (const data of channels) for (let i = from; i < to; i++) {
    const value = Math.abs(data[i]);
    if (value > peak) peak = value;
  }
  return peak;
}
// The largest value in any channel, from every sample.
export const peakOf = channels => loudest(channels, 0, channels[0]?.length || 0);

const BLOCK = 256;
// Returns peak(from, to): the largest value of any channel from sample `from` up to, not including, sample `to`.
// The peaks of whole blocks are kept, so a long recording can be drawn again and again.
export function waveform(channels) {
  const length = channels[0]?.length || 0, blocks = new Float32Array(Math.ceil(length / BLOCK));
  for (let i = 0; i < blocks.length; i++) blocks[i] = loudest(channels, i * BLOCK, Math.min(length, (i + 1) * BLOCK));
  return (from, to) => {
    const start = Math.max(0, Math.floor(from)), end = Math.min(length, Math.ceil(to));
    const first = Math.ceil(start / BLOCK), last = Math.floor(end / BLOCK);
    if (first >= last) return loudest(channels, start, end);
    return Math.max(loudest(channels, start, first * BLOCK), loudest([blocks], first, last), loudest(channels, last * BLOCK, end));
  };
}

const HALF = Math.SQRT1_2;
// Share of every channel in the left and the right one, for the layouts that browsers mix by dropping
// channels: 3.0, 5.0, 6.1 and 7.1. The low-frequency channel is left out, as browsers do for 5.1.
const mixes = {
  3: [[1, 0, HALF], [0, 1, HALF]],
  5: [[1, 0, HALF, HALF, 0], [0, 1, HALF, 0, HALF]],
  7: [[1, 0, HALF, 0, HALF, HALF, 0], [0, 1, HALF, 0, HALF, 0, HALF]],
  8: [[1, 0, HALF, 0, HALF, 0, HALF, 0], [0, 1, HALF, 0, 0, HALF, 0, HALF]],
};
// Left and right for such a layout, or null when the browser mixes this number of channels itself.
export function stereoOf(channels) {
  const parts = mixes[Math.min(8, channels.length)];
  if (!parts) return null;
  return parts.map(shares => {
    const mixed = new Float32Array(channels[0].length);
    shares.forEach((share, i) => { if (share) for (let at = 0; at < mixed.length; at++) mixed[at] += share * channels[i][at]; });
    return mixed;
  });
}

// Fades that together are longer than the clip get shorter in proportion, so that they meet.
export function fitFades(length, fadeIn, fadeOut) {
  const share = Math.min(1, length / Math.max(fadeIn + fadeOut, Number.MIN_VALUE));
  return [fadeIn * share, fadeOut * share];
}

// Shortest fade in and fade out in seconds of a clip that plays `from` to `to` of a sound of this length. Where trimming cut
// into the sound, it would click without a fade. Where the clip begins or ends with its file, nothing is changed, so that
// a drum hit at the start keeps its attack.
const EDGE = 0.003;
export function edgeFades({ from, to, length, reverse = false }) {
  const fades = [from > 1e-4 ? EDGE : 0, length - to > 1e-4 ? EDGE : 0];
  return reverse ? fades.reverse() : fades;
}

const FRAMES = 2 ** 20;
// The parts of a WAV file: the header and then about a million samples of every channel at a time. For more than two
// channels it can name the `speakers`, as speakersOf() returns them. `bits` is 16, 24 or 32, which stands for decimals.
// `full` is the number of a 16-bit sample that the reader of the sound took for 1.
export function* wavParts(channels, rate, gain = 1, speakers = 0, bits = 16, full = browserFull) {
  const size = bits / 8, kind = bits === 32 ? 3 : 1;
  const count = channels.length, length = channels[0].length, bytes = length * count * size, padding = bytes % 2, named = count > 2 && speakers > 0, head = named ? 68 : 44;
  if (bytes + padding + head - 8 > 0xffffffff) throw new Error(`A WAV file holds up to 4 GB, which is ${Math.floor(0xffffffff / (rate * count * size) / 3600)} hours of this sound.`);
  const header = new DataView(new ArrayBuffer(head));
  const text = (at, value) => [...value].forEach((letter, i) => header.setUint8(at + i, letter.charCodeAt(0)));
  text(0, 'RIFF'); header.setUint32(4, bytes + padding + head - 8, true); text(8, 'WAVEfmt ');
  header.setUint32(16, head - 28, true); header.setUint16(20, named ? 0xfffe : kind, true); header.setUint16(22, count, true);
  header.setUint32(24, rate, true); header.setUint32(28, rate * count * size, true);
  header.setUint16(32, count * size, true); header.setUint16(34, bits, true);
  if (named) {
    header.setUint16(36, 22, true); header.setUint16(38, bits, true); header.setUint32(40, speakers, true);
    [kind, 0, 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71].forEach((value, i) => header.setUint8(44 + i, value));
  }
  text(head - 8, 'data'); header.setUint32(head - 4, bytes, true);
  yield header;
  for (let from = 0; from < length; from += FRAMES) {
    const frames = Math.min(FRAMES, length - from);
    if (bits !== 16) { yield deepPart(channels, from, frames, gain, bits); continue; }
    const part = new Int16Array(frames * count);
    channels.forEach((data, channel) => {
      for (let i = 0, at = channel; i < frames; i++, at += count) {
        const value = data[from + i] * gain;
        part[at] = value < 0 ? Math.max(-32768, Math.round(value * 32768)) : Math.min(32767, Math.round(value * full));
      }
    });
    yield part;
  }
  if (padding) yield new Uint8Array(1);
}
// The same samples with 24 bits, or as decimals of 32 bits, which keep values past full scale.
function deepPart(channels, from, frames, gain, bits) {
  const size = bits / 8, view = new DataView(new ArrayBuffer(frames * channels.length * size));
  channels.forEach((data, channel) => {
    for (let i = 0, at = channel * size; i < frames; i++, at += channels.length * size) {
      const value = data[from + i] * gain;
      if (bits === 32) { view.setFloat32(at, value, true); continue; }
      const whole = Math.max(-8388608, Math.min(8388607, Math.round(value * 8388608)));
      view.setUint16(at, whole & 0xffff, true); view.setInt8(at + 2, whole >> 16);
    }
  });
  return view;
}
export const wavBlob = (...sound) => new Blob([...wavParts(...sound)], { type: 'audio/wav' });
// The same file as bytes, for callers that cannot wait until a Blob is read.
export function wavBytes(...sound) {
  const parts = [...wavParts(...sound)], bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const { buffer, byteOffset, byteLength } of parts) { bytes.set(new Uint8Array(buffer, byteOffset, byteLength), at); at += byteLength; }
  return bytes;
}
// Chromium and Firefox divide 16-bit samples below 0 by 32,768 and others by 32,767. WebKit divides all by 32,768, as the media
// engine does. Sound that is written with the number of its reader leaves as it came. A short loud sound shows which it is here.
let browserFull = 32767;
const knownFull = (async () => {
  if (!globalThis.OfflineAudioContext) return;
  const loud = await wavBlob([new Float32Array(64).fill(1)], 44100).arrayBuffer(), read = await openSound(loud);
  if (read.getChannelData(0)[32] < 1) browserFull = 32768;
})().catch(() => {});

// ---- Frequencies

let waves = { cos: [], sin: [] };
// Fourier transform in place, for a length that is a power of two.
export function fft(real, imaginary) {
  const n = real.length;
  if (waves.cos.length !== n / 2) {
    const angles = Float64Array.from({ length: n / 2 }, (_, k) => -2 * Math.PI * k / n);
    waves = { cos: angles.map(Math.cos), sin: angles.map(Math.sin) };
  }
  const { cos, sin } = waves;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const [r, m] = [real[i], imaginary[i]];
      real[i] = real[j]; imaginary[i] = imaginary[j]; real[j] = r; imaginary[j] = m;
    }
  }
  for (let half = 1; half < n; half *= 2) {
    for (let i = 0; i < n; i += half * 2) for (let k = 0, step = n / 2 / half; k < half; k++) {
      const a = i + k, b = a + half, c = cos[k * step], s = sin[k * step];
      const r = real[b] * c - imaginary[b] * s, m = real[b] * s + imaginary[b] * c;
      real[b] = real[a] - r; imaginary[b] = imaginary[a] - m; real[a] += r; imaginary[a] += m;
    }
  }
}
// The strength of n / 2 frequencies for each column of a picture, from windows of n samples. A column covers its whole
// stretch of time with windows that overlap by half, and shows each frequency as strong as in the window and the channel
// where it is strongest. So a short sound in a long recording is not missed.
export function* spectrum(channels, n, columns) {
  const weights = Float64Array.from({ length: n }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / (n - 1)));
  const room = Math.max(0, channels[0].length - n), real = new Float64Array(n), imaginary = new Float64Array(n);
  for (let x = 0; x < columns; x++) {
    const windows = [], add = at => { for (const channel of channels) windows.push([channel, Math.floor(at)]); };
    const from = x / columns * room, to = (x + 1) / columns * room;
    add(from);
    for (let at = from + n / 2; at < to; at += n / 2) add(at);
    if (x === columns - 1 && room) add(room);
    const power = new Float64Array(n / 2);
    // One transform takes two windows: the strengths of both can be told apart by their symmetry.
    for (let i = 0; i < windows.length; i += 2) {
      const [one, first] = windows[i], [two, second] = windows[i + 1] || [];
      for (let k = 0; k < n; k++) {
        real[k] = (one[first + k] || 0) * weights[k];
        imaginary[k] = two ? (two[second + k] || 0) * weights[k] : 0;
      }
      fft(real, imaginary);
      for (let k = 0; k < n / 2; k++) {
        const other = (n - k) % n, r = real[k] + real[other], m = imaginary[k] - imaginary[other], s = imaginary[k] + imaginary[other], t = real[other] - real[k];
        power[k] = Math.max(power[k], r * r + m * m, s * s + t * t);
      }
    }
    yield power.map(value => Math.sqrt(value) / 2);
  }
}
