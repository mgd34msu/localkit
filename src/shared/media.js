// Media engine (FFmpeg) for the audio and video tools, the trim widgets and the Studios:
// running a job, reading a file's tracks, encoder settings per format and checking the result.
import { bytesOf, requireFile } from '../tools/schema.js';
import { goneFiles } from './changed-files.js';
import { loadProblem, ofEngine, startEngine } from './loading.js';
import { unstatedLength } from './webm-length.js';

const limit = 512 * 1024 ** 2;
export const extension = file => file.name.split('.').at(-1).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'bin';

export const audioTypes = { WAV: 'audio/wav', MP3: 'audio/mpeg', FLAC: 'audio/flac', OGG: 'audio/ogg', M4A: 'audio/mp4', OPUS: 'audio/ogg' };
export const videoTypes = { MP4: 'video/mp4', WebM: 'video/webm', MKV: 'video/x-matroska' };
// The type of a file for players, from the ending of its name. `film` says whether it has a picture track.
export function mediaType(ending, film) {
  const kind = { mp4: 'mp4', m4v: 'mp4', m4a: 'mp4', m4b: 'mp4', m4r: 'mp4', mkv: 'x-matroska', mka: 'x-matroska', webm: 'webm', ogg: 'ogg', oga: 'ogg', ogv: 'ogg', opus: 'ogg', mp3: 'mpeg' }[ending];
  return ending === 'mov' ? 'video/quicktime' : kind ? (film ? 'video/' : 'audio/') + kind : 'application/octet-stream';
}
const audioCodecs = { WAV: 'pcm_s16le', MP3: 'libmp3lame', FLAC: 'flac', OGG: 'libvorbis', M4A: 'aac', OPUS: 'libopus', MP4: 'aac', MKV: 'aac', WebM: 'libopus' };
// Tracks that can be moved into a container unchanged. MKV takes everything.
const copyable = {
  MP4: { video: ['h264', 'hevc', 'av1', 'vp9', 'mpeg4'], audio: ['aac', 'mp3', 'ac3', 'eac3', 'opus', 'alac', 'flac'] },
  WebM: { video: ['vp8', 'vp9', 'av1'], audio: ['opus', 'vorbis'] },
};
// Arguments behind '-c copy' for H.265 in MP4 and MOV: Apple's players show the picture only with the mark hvc1, and the
// engine writes hev1. With hvc1 the settings of the decoder stand in the header, so they have to be known.
export const hevcMark = (format, stream, track = 0) => format === 'MP4' && stream?.codec_name === 'hevc' && stream.extradata_hash ? ['-tag:v:' + track, 'hvc1'] : [];
export const canCopy = (format, stream) => !copyable[format] || Boolean(copyable[format][stream.codec_type]?.includes(stream.codec_name));
// AVI does not state when a picture is shown. For H.264 with pictures stored out of order only a decoder can tell,
// and a copy in another container would play them in the wrong order.
export const orderKnown = (info, stream) => !(info.format.format_name === 'avi' && /^(h264|hevc)$/.test(stream.codec_name) && stream.has_b_frames);
// H.264 with the common 4:2:0 colour format needs even sizes. Where a picture stores colours for two by two pixels, the filter
// rounds its size down first and would replace the last column or row as well. evenSizeOf() keeps those for a track, or for a
// picture of a given width and height.
export const evenSize = 'pad=ceil(iw/2)*2:ceil(ih/2)*2';
export const evenSizeOf = ({ width, height }) => (width % 2 || height % 2 ? 'format=yuv444p,' : '') + evenSize;

// The speakers of each layout, in the order of its channels. The engine writes others as "8 channels (FL+FR+...)".
const layouts = Object.fromEntries(`mono FC|stereo FL+FR|2.1 FL+FR+LFE|3.0 FL+FR+FC|3.0(back) FL+FR+BC|4.0 FL+FR+FC+BC|quad FL+FR+BL+BR|quad(side) FL+FR+SL+SR|3.1 FL+FR+FC+LFE
5.0 FL+FR+FC+BL+BR|5.0(side) FL+FR+FC+SL+SR|4.1 FL+FR+FC+LFE+BC|5.1 FL+FR+FC+LFE+BL+BR|5.1(side) FL+FR+FC+LFE+SL+SR|6.0 FL+FR+FC+BC+SL+SR|6.0(front) FL+FR+FLC+FRC+SL+SR
hexagonal FL+FR+FC+BL+BR+BC|6.1 FL+FR+FC+LFE+BC+SL+SR|6.1(back) FL+FR+FC+LFE+BL+BR+BC|6.1(front) FL+FR+LFE+FLC+FRC+SL+SR|7.0 FL+FR+FC+BL+BR+SL+SR|7.0(front) FL+FR+FC+FLC+FRC+SL+SR
7.1 FL+FR+FC+LFE+BL+BR+SL+SR|7.1(wide) FL+FR+FC+LFE+BL+BR+FLC+FRC|7.1(wide-side) FL+FR+FC+LFE+FLC+FRC+SL+SR|octagonal FL+FR+FC+BL+BR+BC+SL+SR
hexadecagonal FL+FR+FC+BL+BR+BC+SL+SR+TFL+TFC+TFR+TBL+TBC+TBR+WL+WR|22.2 FL+FR+FC+LFE+BL+BR+FLC+FRC+BC+SL+SR+TC+TFL+TFC+TFR+TBL+TBC+TBR+LFE2+TSL+TSR+BFC+BFL+BFR`
  .split(/[|\n]/).map(line => line.split(' ')).map(([name, speakers]) => [name, speakers.split('+')]));
const speakersOf = layout => layouts[layout] || layout.match(/\b[A-Z]+\d?(?:\+[A-Z]+\d?)+\b/)?.[0].split('+');
// Opus and Vorbis know one layout per number of channels: this one. Their only one with a speaker in the middle behind the
// listener is 6.1, which has the two others at the sides. For any other sound, the smallest one that has all its parts.
const known = ['', 'mono', 'stereo', '3.0', 'quad', '5.0', '5.1', '6.1', '7.1'];
function knownLayout(channels, speakers) {
  if (!speakers) return known[Math.min(channels, 8)];
  const has = name => speakers.includes(name), pairs = Number(has('BL')) + Number(has('SL'));
  if (pairs > 1) return '7.1';
  return has('BC') ? '6.1' : has('LFE') ? '5.1' : pairs ? (has('FC') ? '5.0' : 'quad') : has('FC') ? '3.0' : 'stereo';
}
// Where the sound of a speaker goes that the new layout does not have: to the first place that it does have.
const [half, pair] = [Math.SQRT1_2, ['FL', 'FR']], behind = [['BC'], ['BL', 'BR'], ['SL', 'SR'], pair];
const places = {
  BL: [['SL']], BR: [['SR']], SL: [['BL']], SR: [['BR']], FC: [pair], BC: behind, LFE2: [['LFE']], FLC: [['FL']], FRC: [['FR']], WL: [['FL']], WR: [['FR']], SDL: [['SL'], ['BL']], SDR: [['SR'], ['BR']],
  TFL: [['FL']], TFR: [['FR']], TFC: [['FC'], pair], TC: [pair], TSL: [['SL'], ['BL'], ['FL']], TSR: [['SR'], ['BR'], ['FR']], TBL: [['BL'], ['SL'], ['FL']], TBR: [['BR'], ['SR'], ['FR']], TBC: behind, BFL: [['FL']], BFR: [['FR']], BFC: [['FC'], pair],
};
// The filter that mixes the channels into another layout. Like the engine's own mixer it turns everything down where the sum
// could be too loud. That one drops speakers above the listener and joins all that are behind, if one is in the middle.
function mixInto(speakers, layout) {
  const into = Object.fromEntries(layouts[layout].map(name => [name, []]));
  speakers.forEach((name, channel) => {
    const [to = []] = into[name] ? [[name]] : (places[name] || []).filter(([first]) => into[first]);
    for (const other of to) into[other].push([channel, to.length > 1 || /^(?:T|BF)/.test(name) ? half : 1]);
  });
  const loudest = Math.max(1, ...Object.values(into).map(parts => parts.reduce((sum, [, gain]) => sum + gain, 0)));
  // With 1 as the gain of every channel the engine would mix once more, as if the sound still had its old layout.
  return `pan=${layout}|` + Object.entries(into).filter(([, parts]) => parts.length).map(([name, parts]) => `${name}=${parts.map(([channel, gain]) => `${Math.min(.9999, gain / loudest).toFixed(4)}*c${channel}`).join('+')}`).join('|');
}
// The layout for the encoder, and the filter that the sound needs for it, if any. The other encoders take more layouts, but
// at most 8 channels, and all except FLAC and WAV no speakers above the listener.
function placeSpeakers(codec, channels, layout = '') {
  const speakers = speakersOf(layout), fixed = /libopus|libvorbis/.test(codec), wanted = channels > 2 && fixed ? knownLayout(channels, speakers) : '';
  const foreign = speakers?.some(name => !/^(?:[FBS][LRC]|LFE|F[LR]C)$/.test(name)), many = speakers?.length > 8;
  if (codec.startsWith('pcm_') || !speakers || !(fixed || many || (foreign && codec !== 'flac'))) return { wanted, filter: '' };
  const to = wanted || knownLayout(channels, speakers), side = { SL: 'BL', SR: 'BR' };
  return { wanted, filter: speakers.every(name => [name, side[name]].some(other => layouts[to].includes(other))) || (channels < 3 && !foreign) ? '' : mixInto(speakers, to) };
}
// The codec that keeps the depth of these audio tracks (streams from probe()) in a WAV file. Lossy sound has no depth of its own.
// Decimals of 64 bits become ones of 32 bits, because browsers do not play the others.
export function wavCodec(streams) {
  const codecs = ['pcm_s16le', 'pcm_s24le', 'pcm_s32le', 'pcm_f32le'];
  return codecs[Math.max(...streams.map(({ codec_name: codec, sample_fmt: format = '', bits_per_raw_sample: raw, bits_per_sample: bits }) => {
    if (/^(?:pcm_f|wavpack)/.test(codec) && /^(?:flt|dbl)/.test(format)) return 3;
    const depth = Number(raw) || Number(bits) || 16;
    return depth > 24 ? 2 : depth > 16 ? 1 : 0;
  }))];
}
// The filters that turn an audio track, a stream from probe(), into stereo sound.
export const stereoFilter = ({ channels, channel_layout: layout }) => [placeSpeakers('aac', channels, layout).filter, 'aformat=channel_layouts=stereo'].filter(Boolean).join(',');
// Encoder arguments for one audio track. `track` numbers the audio tracks of the output. `channels` and `layout`
// describe the sound, as ffprobe reports them in `channels` and `channel_layout`. `filter` changes the sound before that.
// `wav` is the codec for WAV, from wavCodec().
export function audioArgs(format, { channels = 2, layout = '', track = 0, filter = '', wav = audioCodecs.WAV } = {}) {
  const at = ':a:' + track, codec = format === 'WAV' ? wav : audioCodecs[format], { wanted, filter: mix } = placeSpeakers(codec, channels, layout);
  const args = [...(filter || mix ? ['-filter' + at, [filter, mix].filter(Boolean).join(',')] : []), '-c' + at, codec];
  if (codec === 'libopus') {
    const count = Math.min(channels, layouts[wanted]?.length || 8);
    // libopus above -compression_level 4 stops this engine with a memory error on ordinary stereo sound.
    args.push('-compression_level' + at, '0', '-b' + at, (count > 1 ? count * 64 : 80) + 'k');
  }
  if (wanted) args.push('-channel_layout' + at, wanted);
  // Without the mapping family the engine mixes up the channels of 5.0 and 6.1.
  if (wanted && codec === 'libopus') args.push('-mapping_family' + at, '1');
  return args;
}
// Filters for another speed at the same pitch. One filter alone goes from half to double speed without artefacts.
export function tempoFilter(speed) {
  const filters = [];
  for (; speed > 2; speed /= 2) filters.push('atempo=2');
  for (; speed < .5; speed *= 2) filters.push('atempo=0.5');
  return [...filters, 'atempo=' + speed].join(',');
}
// Encoder arguments for a picture. `quality` is the 0 to 51 scale of H.264, where lower is better.
// `track` limits them to one video track of the output.
export function pictureArgs(format, quality = 23, track) {
  const at = track === undefined ? '' : ':v:' + track;
  // The VP9 encoder in this engine stops with a memory error on ordinary clips, so WebM uses VP8.
  // With this high bitrate ceiling -crf alone decides the quality; the factor matches H.264 by eye and SSIM.
  if (format === 'WebM') return ['-c' + (at || ':v'), 'libvpx', '-crf' + at, String(Math.min(63, Math.round(4 + quality * 1.6))), '-b' + (at || ':v'), '50M', '-deadline' + at, 'good', '-cpu-used' + at, '4', '-pix_fmt' + at, 'yuv420p'];
  return ['-c' + (at || ':v'), 'libx264', '-crf' + at, String(quality), '-preset' + at, 'veryfast', '-pix_fmt' + at, 'yuv420p'];
}
// Encoder arguments for a video file with the given audio tracks (streams from probe()). `soundFilter` changes all of them.
export const videoArgs = (format, { quality, audio = [{}], soundFilter } = {}) => [
  ...pictureArgs(format, quality),
  ...audio.flatMap((stream, track) => audioArgs(format, { channels: stream.channels, layout: stream.channel_layout, track, filter: soundFilter })),
  ...(format === 'MP4' ? ['-movflags', '+faststart'] : []),
];

// Sorts the streams of a probe() result. Cover art is not a video track.
export function tracksOf(info) {
  const of = type => info.streams.filter(stream => stream.codec_type === type);
  const cover = of('video').filter(stream => stream.disposition?.attached_pic);
  return { video: of('video').filter(stream => !cover.includes(stream)), audio: of('audio'), subtitle: of('subtitle'), cover };
}
// Arguments that take the title, artist and other tags of an input along. Ogg stores them in the track and the other
// formats in the file, and the engine copies each only to the same place.
export const tagArgs = (info, kind, input = 0) => info.format.format_name === 'ogg' && tracksOf(info)[kind].length ? ['-map_metadata', `${input}:s:${kind[0]}:0`] : [];
// The tags of a file with a probe() result, wherever the format stores them. Those of the first track count most.
export const tagsOf = ({ format, streams }) => ({ ...(format.format_name === 'ogg' ? Object.assign({}, ...streams.filter(stream => !stream.disposition?.attached_pic).map(stream => stream.tags).reverse()) : {}), ...format.tags });
// Arguments that give a track of the output, such as 's:0', the flags of a source track: default, forced and so on.
// Without any, the engine marks the first of several tracks as default, and players show subtitles that were off.
export const flagArgs = (track, stream) => ['-disposition:' + track, Object.keys(stream?.disposition || {}).filter(key => stream.disposition[key]).join('+') || '0'];
// Removes the mark "on by default" from the tracks of an MP4 or MOV file that have one of the given track numbers.
export function clearDefault(bytes, ids) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const walk = (from, end) => {
    for (let at = from; at + 8 <= end;) {
      const long = view.getUint32(at) === 1, head = at + (long ? 16 : 8);
      const size = long ? Number(view.getBigUint64(at + 8)) : view.getUint32(at) || end - at;
      if (size < head - at || at + size > end) return;
      const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      if (type === 'moov' || type === 'trak') walk(head, at + size);
      // Version, three bytes of flags, two times of 4 or 8 bytes, then the number of the track.
      if (type === 'tkhd' && ids.includes(view.getUint32(head + (bytes[head] ? 20 : 12)))) bytes[head + 3] &= ~1;
      at += size;
    }
  };
  walk(0, bytes.length);
  return bytes;
}
// The engine turns on the first subtitle track of an MP4 or MOV file when none is marked as default. Turns it off again
// when it was off in the source. Picture and sound stay on: in MKV and WebM a missing default mark only means "not
// preferred", but in MP4 it means "switched off", and players may treat such a track as if it were not there.
// `sources` lists the source tracks in output order.
export async function keepOff(job, name, bytes, sources) {
  const { format, streams } = await job.probe(name);
  if (!/mp4/.test(format.format_name)) return bytes;
  return clearDefault(bytes, streams.filter(stream => stream.codec_type === 'subtitle' && stream.disposition?.default).map(stream => Number(stream.id)).filter(id => sources[id - 1]?.disposition?.default === 0));
}
// Arguments that take the cover pictures of input 0 along: `first` is the number of video tracks before them in the
// output, `attached` the number of attachments. MKV stores covers as attached files, WebM, WAV and Ogg not at all, and the
// others as pictures. With `start`, for a file other than MKV that begins later than its source, `inputs` belong between
// input 0 and the other arguments.
export async function coverArgs(job, info, format, { first = 1, attached = 0, start = 0 } = {}) {
  const { cover } = tracksOf(info), args = [], inputs = [];
  const kept = cover.filter(stream => ({ MP4: ['mjpeg', 'png', 'bmp'], M4A: ['mjpeg', 'png', 'bmp'], MP3: ['mjpeg', 'png'], FLAC: ['mjpeg', 'png'], MKV: ['mjpeg', 'png', 'gif', 'bmp', 'tiff', 'webp'] })[format]?.includes(stream.codec_name));
  for (const [i, { index, codec_name: codec }] of kept.entries()) {
    const track = ':v:' + (first + i);
    if (format !== 'MKV' && !start) { args.push('-map', '0:' + index, '-c' + track, 'copy'); continue; }
    const name = `cover${i || ''}.${codec === 'mjpeg' ? 'jpg' : codec}`;
    await job.exec(['-i', job.names[0], '-map', '0:' + index, '-c', 'copy', '-frames:v', '1', '-f', 'image2', '-update', '1', name]);
    if (format !== 'MKV') {
      // A cover inside a video always has the time 0 and would be cut off. A picture file can be moved past the start.
      inputs.push('-framerate', '1000', '-itsoffset', String(start + .002), '-i', name);
      args.push('-map', `${1 + i}:0`, '-c' + track, 'copy', '-disposition' + track, 'attached_pic');
    } else args.push('-attach', name, `-metadata:s:t:${attached + i}`, 'mimetype=image/' + (codec === 'mjpeg' ? 'jpeg' : codec));
  }
  return { args, inputs, lost: cover.length - kept.length };
}
// Chapters as [{ start, end, tags }] in seconds from the beginning of a file, from a probe() result.
export const chaptersOf = info => (info.chapters || []).map(({ start_time, end_time, tags = {} }) => {
  const [start, end] = [start_time, end_time].map(time => Math.max(0, Number(time) - (Number(info.format.start_time) || 0)));
  return { start, end, tags };
});
// Chapters for a file with another timing: `time` returns the new time for an old one, also when the sound runs backwards,
// and `length` is that of the new file. A chapter of which nothing is left goes.
export const moveChapters = (chapters, time, length = Infinity) => chapters.map(({ start, end, tags }) => {
  const times = [start, end].map(at => Math.min(length, Math.max(0, time(at))));
  return { start: Math.min(...times), end: Math.max(...times), tags };
}).filter(({ start, end }) => end - start > .001).sort((a, b) => a.start - b.start);
// Chapters for a part of a file from `start` that is `length` seconds long, as { chapters, note }. MP4 and MOV keep the titles in
// a track that begins with the file, so players would show a first chapter that starts later from there on. These get
// one more chapter in front of it.
export function openChapters(format, chapters, start = 0, length = Infinity) {
  const from = chapters.findIndex(({ end }) => end > start), first = chapters[from]?.start;
  if (!/^(?:MP4|M4A)$/.test(format) || !(first - start > .05 && first < start + length)) return { chapters, note: '' };
  return { chapters: [{ start, end: first, tags: { title: 'Start' } }, ...chapters.slice(from).filter(chapter => chapter.start < start + length)], note: `${format} files show their first chapter from the beginning, so a chapter "Start" was added in front of the others.` };
}
// Arguments that give an output these chapters in place of those of its inputs. `inputs` belong behind the other inputs,
// of which there are `count`.
export async function chapterArgs(job, chapters, count = 1) {
  if (!chapters.length) return { inputs: [], args: ['-map_chapters', '-1'] };
  const lines = chapters.flatMap(({ start, end }) => {
    const from = Math.round(start * 1000);
    return ['[CHAPTER]', 'TIMEBASE=1/1000', 'START=' + from, 'END=' + Math.max(from + 1, Math.round(end * 1000)), ''];
  });
  await job.ffmpeg.writeFile('chapters.txt', [';FFMETADATA1', '', ...lines].join('\n'), { signal: job.signal });
  // As arguments the titles need no escaping. In the file a backslash at the end would take the line break along.
  const names = chapters.flatMap(({ tags }, i) => Object.entries(tags).flatMap(([key, value]) => ['-metadata:c:' + i, `${key}=${value}`]));
  return { inputs: ['-i', 'chapters.txt'], args: ['-map_chapters', String(count), ...names] };
}
const missing = { video: 'This file has no video track.', audio: 'This file has no sound.' };
export function needTrack(info, kind) {
  const [track] = tracksOf(info)[kind];
  if (!track) throw new Error(missing[kind]);
  return track;
}
// How far players turn the stored picture, in degrees counterclockwise from -179 to 180. The older tag counts clockwise.
export function rotationOf(stream) {
  const turn = Math.round(Number(stream.side_data_list?.find(data => data.rotation !== undefined)?.rotation ?? -(stream.tags?.rotate ?? 0))) % 360 || 0;
  return turn > 180 ? turn - 360 : turn <= -180 ? turn + 360 : turn;
}
// Whether phones and players show the stored picture on its side.
const isTurned = stream => Boolean(Math.round(rotationOf(stream) / 90) % 2);
// Size of the picture as it is shown, after the rotation that phones store in the file.
export const pictureSize = stream => isTurned(stream) ? { width: stream.height, height: stream.width } : { width: stream.width, height: stream.height };
const ratio = value => { const [a, b = 1] = String(value || '').split(':').join('/').split('/').map(Number); return a > 0 && b > 0 ? a / b : 0; };
export const pixelAspect = stream => ratio(stream.sample_aspect_ratio) || 1;
// Size in which players show the picture: pixels that are not square make its stored width another one, before the rotation.
export const playedSize = stream => pictureSize({ ...stream, width: stream.width * pixelAspect(stream) });
// Filter behind a change of the size that keeps the shape of the picture. Sizes are whole numbers, and the engine would make
// up for the rounding with pixels that are not quite square. This gives them the shape that they had, after the rotation.
export function samePixels(stream) {
  const [wide, high] = ratio(stream.sample_aspect_ratio) ? stream.sample_aspect_ratio.split(':') : [1, 1];
  return 'setsar=' + (isTurned(stream) ? `${high}/${wide}` : `${wide}/${high}`);
}
// Filter that gives a picture square pixels at the shape in which players show it.
export const squarePixels = "scale='if(gt(sar,0),iw*sar,iw)':ih,setsar=1";
// Frames per second. Browser recordings state 1000, which is their time unit, or nothing.
const statedRate = (stream, most) => [stream.avg_frame_rate, stream.r_frame_rate].map(ratio).find(rate => rate > 0 && rate <= most);
export const frameRate = stream => statedRate(stream, 240) || 30;
// The same for people to read, such as 29.97, or nothing for sound, cover pictures and recordings that do not state it.
export const frameRateText = stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic ? String(Number((statedRate(stream, 999) || 0).toFixed(3)) || '') : '';
// Data rates in bits per second for an HLS playlist from its segments [{ seconds, bytes }]: `average` over everything and
// `peak`, the highest of any run of segments that lasts between half and one and a half times the `target` length.
export function segmentRates(segments, target) {
  const rate = list => list.reduce((sum, { bytes }) => sum + bytes, 0) * 8 / list.reduce((sum, { seconds }) => sum + seconds, 0);
  const average = rate(segments);
  let peak = average;
  segments.forEach((_, from) => {
    for (let to = from + 1, seconds = segments[from].seconds; seconds <= target * 1.5; seconds += segments[to++].seconds) {
      if (seconds >= target / 2) peak = Math.max(peak, rate(segments.slice(from, to)));
      if (to === segments.length) break;
    }
  });
  return { average: Math.ceil(average), peak: Math.ceil(peak) };
}
// The name that playlists state for H.264, such as avc1.64001f, from the settings in front of the first picture, or ''.
export function h264Name(bytes) {
  for (let at = 0; at + 7 <= bytes.length; at++) {
    if (!bytes[at] && !bytes[at + 1] && bytes[at + 2] === 1 && (bytes[at + 3] & 31) === 7) return 'avc1.' + Array.from(bytes.subarray(at + 4, at + 7), byte => byte.toString(16).padStart(2, '0')).join('');
  }
  return '';
}
const clockSeconds = text => { const match = String(text || '').match(/^(\d+):(\d+):(\d+(?:\.\d+)?)/); return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : 0; };
// Length in seconds as stored in the file, or 0 when the file does not state it.
export function storedDuration(info, kind) {
  const track = kind && tracksOf(info)[kind][0];
  return [track?.duration, clockSeconds(track?.tags?.DURATION), info.format.duration].map(Number).find(seconds => seconds > 0 && Number.isFinite(seconds)) || 0;
}
// How long picture and sound last by what the file states, without subtitles, or 0.
export function statedLength(info) {
  const { video, audio, subtitle } = tracksOf(info), whole = Number(info.format.duration) || 0;
  // MKV counts from 0, also when nothing plays before a later start.
  const before = /matroska/.test(info.format.format_name) ? Math.max(0, Number(info.format.start_time) || 0) : 0;
  const tracks = Math.max(0, ...[...video, ...audio].map(stream => Number(stream.duration) || clockSeconds(stream.tags?.DURATION)));
  return Math.max(0, (tracks ? Math.min(tracks, whole || tracks) : subtitle.length ? 0 : whole) - before);
}
// Whether an MP3 file says how long it is. For others the engine guesses from the first data rate.
async function statesLength(file) {
  const read = async (from, to) => new Uint8Array(await file.slice(from, to).arrayBuffer());
  const head = await read(0, 10), at = head[0] === 73 && head[1] === 68 && head[2] === 51 ? 10 + (head[6] << 21 | head[7] << 14 | head[8] << 7 | head[9]) : 0;
  return /Xing|Info|VBRI/.test(String.fromCharCode(...await read(at, at + 2048)));
}
// Seconds that the header of a WAV or AVI file states. The engine goes by the size of the file and names only what is there.
// Sizes that no real sound has stand for "unknown". Without a header, or for other files, 0.
export function headerLength(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), name = at => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (name(0) !== 'RIFF' || bytes.length < 60) return 0;
  // The header of an AVI file has the microseconds per picture and, as its fifth number, the count of pictures.
  if (name(8) === 'AVI ') return name(24) === 'avih' ? view.getUint32(32, true) * view.getUint32(48, true) / 1e6 : 0;
  let rate = 0;
  if (name(8) === 'WAVE') for (let at = 12; at + 20 <= bytes.length; at += 8 + view.getUint32(at + 4, true) + view.getUint32(at + 4, true) % 2) {
    if (name(at) === 'fmt ') rate = view.getUint32(at + 16, true);
    else if (name(at) === 'data') { const size = view.getUint32(at + 4, true); return rate && size < 0x7ffff000 ? size / rate : 0; }
  }
  return 0;
}
const isShort = (seconds, full) => full - seconds > Math.max(.5, full * .01);

const damaged = 'The file is damaged or not in a format this tool can read.';
// The line in which the engine says that it is going to decode AV1, with the number of the input. A copied track is no such line.
const decodesAv1 = line => String(line).match(/^\s*Stream #(\d+):\d+(?: -> #\d+:\d+)? \(av1\b/)?.[1];
// The engine has no decoder for AV1. What it says about each picture then sounds as if the file were damaged.
export const av1Problem = (name = '') => `${name ? `"${name}"` : 'This file'} holds AV1 video, which cannot be decoded here. This does not mean that the file is damaged. Convert it to H.264 or VP9 with another program first, or get it in one of these formats.`;
// One or two readable sentences from the engine's log.
export function engineMessage(logs) {
  const text = logs.map(String);
  const all = text.join('\n');
  if (text.some(decodesAv1)) return av1Problem();
  if (/memory access out of bounds|table index|out of memory|cannot enlarge memory|bad_alloc|Cannot allocate memory/i.test(all)) return 'The media engine ran out of memory or stopped at this file. Try a shorter clip, a smaller size or another output format.';
  // The last ones stand for files that hold something else than their name says, or nothing.
  if (/moov atom not found|EBML header parsing failed|Invalid data found when processing input|Failed to read frame size|Cannot determine format of input stream|^(?:inputs\/)?input-\d+\.\w+: (?:Invalid argument|End of file)/im.test(all)) return damaged;
  if (/matches no streams|does not contain any stream/i.test(all)) return 'This file has no track of the kind this tool needs.';
  const lines = text.map(line => line.replace(/^\s*(\[[^\]]*\]\s*)+/, '').trim()).filter(line => line && !/^(Conversion failed!|Aborted\(\))/.test(line));
  const cause = lines.find(line => /error|invalid|cannot|could not|unable|fail|unsupported|unknown|undefined|not (supported|divisible|found|valid|within|a )|too (big|small|large)|\bonly\b/i.test(line)) || lines.at(-1);
  return cause ? 'The media engine could not finish: ' + cause.slice(0, 240) : 'The input format or encoding settings could not be processed.';
}
const clock = seconds => seconds < 90 ? `${Math.max(1, Math.round(seconds))} s` : `${Math.round(seconds / 60)} min`;
// "Processing media… 35%, about 2 min left". `done` is a share from 0 to 1, or undefined when unknown.
export function progressText(done, elapsed, at, what = 'Processing media…') {
  if (done === undefined) return `${what} ${clock(at)} finished`;
  const share = Math.min(1, Math.max(0, done));
  return `${what} ${Math.round(share * 100)}%` + (elapsed > 8 && share > .03 && share < 1 ? `, about ${clock(elapsed / share - elapsed)} left` : '');
}
export const stopped = () => Object.assign(new Error('Stopped.'), { name: 'AbortError' });

// Loads the engine, writes the files into it as input-0.mp4, input-1.srt, … and runs `job`, which gets
//   exec(args, { seconds })     runs FFmpeg; `seconds` is the expected length of the output, for the progress. A run that only
//                               measures a file says so with `measures`, and its progress is shown when it takes longer.
//   probe(name)                 streams and format of a file, as ffprobe reports them
//   duration(kind, name)        length in seconds, measured when the file does not state it
//   contentEnd(name)            where the last picture or sound of a file ends
//   brokenOff(name, …)          a sentence for a file that ends long before the length that it states, or ''
//   cueTimes(name)              start times of the cues in a file with one subtitle track
//   fullPicture(from, to)       whether a picture that needs no earlier ones starts between two times of the first file
//   result(name, { … })         reads an output after checking that it holds the expected tracks and is not empty. FFmpeg
//                               cannot read the WebP files that it writes, so for these only the beginning is checked.
// There is no time limit: `signal` stops the work.
// With `inPlace` FFmpeg reads the files where the browser keeps them. They take no memory then and may be larger
// than the limit, for sound and pictures that the app has made itself.
export async function engineTask(files, job, { signal, progress = () => {}, inPlace = false } = {}) {
  requireFile(files, 'media file');
  if (!inPlace && files.reduce((total, file) => total + file.size, 0) > limit) throw new Error('Choose up to 512 MB of media per operation.');
  const [{ FFmpeg }, { default: coreURL }, { default: wasmURL }, { default: classWorkerURL }] = await ofEngine('FFmpeg', Promise.all([
    import('@ffmpeg/ffmpeg'), import('@ffmpeg/core?url'), import('@ffmpeg/core/wasm?url'), import('@ffmpeg/ffmpeg/worker?worker&url'),
  ]));
  if (signal?.aborted) throw stopped();
  const ffmpeg = new FFmpeg();
  const terminate = () => ffmpeg.terminate();
  signal?.addEventListener('abort', terminate, { once: true });
  let logs = [], expected, what, begun = 0, shown = '', shownAt = 0;
  ffmpeg.on('log', ({ message }) => {
    logs.push(message);
    // What the tracks are is said once at the beginning.
    if (logs.length > 60) logs.splice(decodesAv1(logs[0]) ? 1 : 0, 1);
  });
  ffmpeg.on('progress', ({ progress: share, time }) => {
    const at = time / 1e6;
    // Before the first picture or sound is written, FFmpeg gives the largest number there is. Choosing the colors of a GIF
    // takes all of its run for that.
    if (!(at > 0 && at < 1e9)) return;
    const done = expected ? at / expected : share > 0 && share <= 1.05 ? share : undefined;
    const text = progressText(done, (performance.now() - begun) / 1000, at, what);
    // The result area is read out by screen readers, so it changes at most every two seconds.
    if (text === shown || performance.now() - shownAt < 2000) return;
    shown = text; shownAt = performance.now();
    progress(text);
  });
  try {
    progress('Loading the local media engine…');
    const [core, wasm, own] = [coreURL, wasmURL, classWorkerURL].map(url => new URL(url, location.href).href);
    await startEngine('FFmpeg', [core, wasm, own], ffmpeg.load({ coreURL: core, wasmURL: wasm, classWorkerURL: own }, { signal }), signal);
    const names = files.map((file, i) => `${inPlace ? 'inputs/' : ''}input-${i}.${extension(file)}`);
    if (inPlace) {
      await ffmpeg.createDir('inputs', { signal });
      await ffmpeg.mount('WORKERFS', { blobs: files.map((data, i) => ({ name: names[i].slice(7), data })) }, 'inputs');
    } else for (const [i, file] of files.entries()) await ffmpeg.writeFile(names[i], await bytesOf(file), { signal });
    progress('Processing media…');
    const exec = async (args, { seconds, measures = false } = {}) => {
      logs = []; expected = seconds; begun = performance.now(); shown = '';
      what = measures ? 'Reading the file…' : undefined; shownAt = measures ? begun : 0;
      // ffprobe's -v error would otherwise stay in force here.
      const status = await ffmpeg.exec(['-loglevel', 'info', ...args], -1, { signal });
      if (status !== 0) {
        const input = logs.map(decodesAv1).find(Boolean), name = args.filter((_, i) => args[i - 1] === '-i')[input];
        throw new Error(input ? av1Problem(files[names.indexOf(name)]?.name) : engineMessage(logs));
      }
    };
    const readInfo = async (name, options) => {
      logs = [];
      await ffmpeg.deleteFile('probe.json').catch(() => {});
      await ffmpeg.ffprobe(['-v', 'error', ...options, '-of', 'json', name, '-o', 'probe.json'], -1, { signal });
      try {
        return JSON.parse(await ffmpeg.readFile('probe.json', 'utf8', { signal }));
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new Error(logs.length ? engineMessage(logs) : 'Unable to identify the media streams.');
      }
    };
    const known = new Map();
    const probe = async (name = names[0]) => {
      if (known.has(name)) return known.get(name);
      const info = await readInfo(name, ['-show_format', '-show_streams', '-show_chapters', '-show_data_hash', 'md5']);
      if (!info.format || !info.streams?.length) throw new Error(logs.length ? engineMessage(logs) : 'No supported media stream was found.');
      // The engine takes any file named .flac for sound.
      if (info.streams.every(stream => stream.codec_type === 'audio' && !(stream.sample_rate > 0))) throw new Error(damaged);
      if (names.includes(name)) known.set(name, info);
      return info;
    };
    // The engine cannot open a subtitle file without cues, which gives an empty list here.
    const cueTimes = async name => ((await readInfo(name, ['-show_entries', 'packet=pts_time,size'])).packets || []).filter(packet => Number(packet.size) > 0).map(packet => Number(packet.pts_time));
    const fullPicture = async (from, to) => {
      const info = await probe(), begin = Number(info.format.start_time) || 0;
      const { packets = [] } = await readInfo(names[0], ['-select_streams', String(needTrack(info, 'video').index), '-read_intervals', `${begin + from}%${begin + to}`, '-show_entries', 'packet=pts_time,flags']);
      return packets.some(({ flags, pts_time: at }) => /^K/.test(flags) && at - begin >= from && at - begin <= to);
    };
    const measure = async (name, stream) => {
      for (const codec of [['-c', 'copy'], []]) {
        await exec(['-i', name, '-map', '0:' + stream.index, ...codec, '-f', 'null', '-'], { measures: true });
        const seconds = Math.max(0, ...logs.map(line => clockSeconds(line.match(/time=\s*(\d+:\d+:[\d.]+)/)?.[1])));
        if (seconds > 0) return seconds;
      }
      throw new Error('The length of this file could not be read.');
    };
    // Where the last picture or sound of a file ends, in seconds from its start, or 0 when that cannot be found out.
    // A file that was cut off still states its full length.
    const contentEnd = async (name = names[0]) => {
      await exec(['-i', name, '-map', '0:v?', '-map', '0:a?', '-c', 'copy', '-f', 'null', '-'], { measures: true }).catch(error => { if (signal?.aborted) throw error; });
      return Math.max(0, ...logs.map(line => clockSeconds(line.match(/time=\s*(\d+:\d+:[\d.]+)/)?.[1])));
    };
    // Such files come from downloads that stopped early. With the name of a result and the length that it should have, the
    // file is read again only when the result is shorter.
    const brokenOff = async (name = names[0], made, wanted) => {
      const info = await probe(name), file = files[names.indexOf(name)];
      const full = Math.max(statedLength(info), /^(?:avi|wav)$/.test(info.format.format_name) ? headerLength(new Uint8Array(await file.slice(0, 65536).arrayBuffer())) : 0);
      if (made && !isShort(statedLength(await probe(made)), wanted ?? full)) return '';
      if (info.format.format_name === 'aac' || info.format.format_name === 'mp3' && !await statesLength(file)) return '';
      let end = await contentEnd(name);
      if (!isShort(end, full)) return '';
      const called = files.length > 1 ? `"${file.name}"` : 'This file';
      if (!end) {
        // The first picture can be there in part. AV1 cannot be decoded here at all.
        const { frames = [] } = await readInfo(name, ['-read_intervals', '%+5', '-show_entries', 'frame=media_type']);
        return frames.some(frame => frame.media_type !== 'subtitle') || tracksOf(info).video.some(track => track.codec_name === 'av1') ? '' : `${called} breaks off early: it states a length of ${Number(full.toFixed(2))} s, but holds no picture or sound that can be played.`;
      }
      // Pictures that stand for seconds end long after the place where the last one is stored.
      const begin = Number(info.format.start_time) || 0;
      const { packets = [] } = await readInfo(name, ['-read_intervals', `${begin + Math.max(0, end - 1)}%`, '-show_entries', 'packet=stream_index,pts_time,duration_time']);
      for (const { index } of [...tracksOf(info).video, ...tracksOf(info).audio]) {
        const times = packets.filter(packet => packet.stream_index === index && packet.pts_time > -Infinity).sort((a, b) => a.pts_time - b.pts_time), [last, before] = [times.at(-1), times.at(-2)];
        if (last) end = Math.max(end, last.pts_time - begin + (Number(last.duration_time) || last.pts_time - (before?.pts_time ?? last.pts_time)));
      }
      if (!isShort(end, full)) return '';
      const { video, audio } = tracksOf(info);
      return `${called} breaks off early: it states a length of ${Number(full.toFixed(2))} s, but its ${video.length && audio.length ? 'picture and sound end' : video.length ? 'picture ends' : 'sound ends'} after ${Number(end.toFixed(2))} s. The rest is missing.`;
    };
    const duration = async (kind, name = names[0]) => {
      const info = await probe(name);
      const stored = storedDuration(info, kind);
      // Raw MP3 and AAC streams state an estimate that can be far off.
      if (stored && !/^(mp3|aac)$/.test(info.format.format_name)) return stored;
      const measured = await measure(name, (kind && tracksOf(info)[kind][0]) || info.streams[0]);
      return stored && Math.abs(stored - measured) < .15 ? stored : measured;
    };
    const result = async (name, { video = false, audio = false, empty = 'The result is empty, so no file was made. Check the start time and the other settings.' } = {}) => {
      if (name.endsWith('.webp')) {
        const bytes = await ffmpeg.readFile(name, undefined, { signal });
        if (String.fromCharCode(...bytes.subarray(8, 12)) !== 'WEBP') throw new Error(empty);
        return bytes;
      }
      const info = await probe(name).catch(error => { if (signal?.aborted) throw error; });
      const tracks = info && tracksOf(info);
      if (!info || (video && !tracks.video.length) || (audio && !tracks.audio.length) || !storedDuration(info)) throw new Error([empty, await brokenOff().catch(() => '')].filter(Boolean).join(' '));
      return ffmpeg.readFile(name, undefined, { signal });
    };
    const made = await job({ ffmpeg, exec, probe, duration, contentEnd, brokenOff, cueTimes, fullPicture, result, names, signal, progress });
    // The engine reads them itself, and Firefox gives it the new content of a file that has changed.
    const gone = inPlace && await goneFiles(files);
    if (gone) throw new Error(gone);
    return made;
  } catch (error) {
    if (signal?.aborted) throw stopped();
    // The engine reports its own crashes as plain text.
    throw error instanceof Error ? error : new Error(engineMessage([...logs, error]));
  } finally {
    terminate();
    signal?.removeEventListener('abort', terminate);
  }
}

// Rejects a start time at or past the end of the file. Returns the length that is left after it.
export async function lengthFrom(job, start, kind) {
  const total = await job.duration(kind);
  if (start >= total) throw new Error(`The start (${start} s) is at or past the end of this file, which is ${Math.round(total * 100) / 100} s long.`);
  return total - start;
}

// WebKit on Linux plays a picture as a film without a length. A recording can have the length 0 too, so the content decides.
export const isPicture = async (media, file) => media.duration === 0 && Boolean(await import('./pictures.js').then(({ contentFormat }) => contentFormat(file)));

// Length of the file in a video or audio element, or 0 when it cannot be found out. Browser recordings report Infinity
// until the player has seen their end, 0 or nothing in Safari on a Mac, and in WebKit on Linux only the part that is read.
// When the end does not come within `wait` milliseconds and the file does not say it either, the media engine measures it.
export async function playableDuration(media, file, wait = 10000) {
  if (await isPicture(media, file)) throw new Error(`This browser cannot play ${file.name}. Video Converter can turn many other formats into MP4.`);
  const isEndless = media.duration === Infinity;
  if (isEndless) {
    await new Promise(resolve => {
      const finish = () => { if (Number.isFinite(media.duration)) done(); };
      const timer = setTimeout(done, wait);
      function done() {
        clearTimeout(timer);
        media.removeEventListener('durationchange', finish);
        resolve();
      }
      media.addEventListener('durationchange', finish);
      media.currentTime = 1e9;
    });
    media.currentTime = 0;
  }
  const played = Number.isFinite(media.duration) ? media.duration : 0;
  if (isEndless && played > 0) return played;
  const measured = Math.max(played, await unstatedLength(file).catch(() => 0));
  if (measured > 0) return measured;
  try {
    return await engineTask([new File([file], 'recording.webm')], job => job.duration());
  } catch (error) { if (loadProblem(error)) throw error; return 0; }
}
