import { text, field, files, number, choice, toggle, tool, download, bytesOf, requireFile, basename, clamp, precision } from './schema.js';
import { canvasOf, imageOf, imageBlob } from './images.js';
import { packageFiles } from './files.js';
import { encodingNote, subtitleEncodings } from '../shared/decode.js';
import { drawSmooth } from '../shared/canvas.js';
import { isMissingPart } from '../shared/loading.js';
import { nextTurn } from '../shared/turns.js';

// These parts load with the first run that uses them, because every page loads this file.
let audioArgs, audioTypes, canCopy, chapterArgs, chaptersOf, coverArgs, engineTask, evenSize, evenSizeOf, extension, flagArgs, frameRate, frameRateText, h264Name, hevcMark, keepOff, lengthFrom, mediaType, moveChapters, needTrack, openChapters, orderKnown, pictureArgs, pictureSize, pixelAspect, playedSize, rotationOf, samePixels, segmentRates, squarePixels, stereoFilter, stopped, tagArgs, tagsOf, tempoFilter, tracksOf, videoArgs, videoTypes, wavCodec;
const needMedia = async () => { ({ audioArgs, audioTypes, canCopy, chapterArgs, chaptersOf, coverArgs, engineTask, evenSize, evenSizeOf, extension, flagArgs, frameRate, frameRateText, h264Name, hevcMark, keepOff, lengthFrom, mediaType, moveChapters, needTrack, openChapters, orderKnown, pictureArgs, pictureSize, pixelAspect, playedSize, rotationOf, samePixels, segmentRates, squarePixels, stereoFilter, stopped, tagArgs, tagsOf, tempoFilter, tracksOf, videoArgs, videoTypes, wavCodec } = await import('../shared/media.js')); ({ colorsFor, colorsOf, intoColors, keepColors, pictureColors, sharedColors, statement } = await import('../shared/film-colors.js')); };
let colorsFor, colorsOf, intoColors, keepColors, pictureColors, sharedColors, statement;
let contentFormat, isAnimated, isPicture, pictureFormat, pictureOf;
const needPictures = async () => { ({ contentFormat, isAnimated, isPicture, pictureFormat, pictureOf } = await import('../shared/pictures.js')); };
let flattenLayers, psdNotes, readPsdFile;
const needPsd = async () => { ({ flattenLayers, psdNotes, readPsdFile } = await import('../shared/psd.js')); };
let bareVtt, convertSubtitles, joinOverlaps, leaveOutDrawings, onlyDrawings, readSubtitles, subtitleNotes;
const needSubtitleFiles = async () => { ({ bareVtt, convertSubtitles, joinOverlaps, leaveOutDrawings, onlyDrawings, readSubtitles, subtitleNotes } = await import('../shared/subtitle-files.js')); };
let channelWeights, decodeSound, fft, fitFades, levels, loudness, pauses, spectrum, wavBlob;
const needSound = async () => { ({ channelWeights, decodeSound, fft, fitFades, levels, loudness, pauses, spectrum, wavBlob } = await import('../shared/sound.js')); };
let bareBraces, burnSubtitles, engineAss, engineText, plainBraces, readSubtitleFile, withoutJoiners;
const needSubtitles = async () => { ({ bareBraces, burnSubtitles, engineAss, engineText, plainBraces, readSubtitleFile, withoutJoiners } = await import('../shared/subtitles.js')); };
let gifColors, hasClearPixels, readGif, softShare, solidOnWhite;
const needGif = async () => { ({ gifColors, hasClearPixels, readGif, softShare, solidOnWhite } = await import('../shared/gif.js')); };

export const tools = {};
const video = files('video/*,.mkv,.mov,.avi,.m4v', false, 'Choose video');
const audio = files('audio/*,.flac,.opus,.aiff,.m4a', false, 'Choose audio');
const image = files('image/*,.heic,.heif', true, 'Choose frames');
const dec = (key, label, value, min = 0, max = 100000) => number(key, label, value, { min, max, step: 'any' });
const integer = (key, label, value, min = 0, max = 10000) => number(key, label, value, { min, max });
const start = dec('start', 'Start (seconds)', 0);
const duration = dec('duration', 'Duration (seconds, 0 for full length)', 0);
const span = [start, duration];
const percent = (key, label, value) => dec(key, label, value, 0, 500);
const audioFormat = choice('format', 'Output format', ['WAV', 'MP3', 'FLAC', 'OGG', 'M4A', 'OPUS']);
const videoFormat = choice('format', 'Output format', ['MP4', 'WebM', 'MKV']);
const timeline = values => [...(values.start ? ['-ss', String(values.start)] : []), ...(values.duration ? ['-t', String(values.duration)] : [])];
// afade treats a length of 0 as its default of one second, so a fade of 0 is left out.
const fades = (from, to, seconds) => {
  const [first, last] = fitFades(seconds, from, to);
  return [first > 0 && `afade=t=in:d=${first}`, last > 0 && `afade=t=out:st=${seconds - last}:d=${last}`].filter(Boolean).join(',');
};
const silenceFilter = ({ threshold, seconds }) => `silenceremove=start_periods=1:start_duration=0:start_threshold=${threshold}dB:stop_periods=-1:stop_duration=${seconds}:stop_threshold=${threshold}dB`;
// Where moments of a recording are after its silence was taken out. The filter gets the time as one more channel, too faint
// to count as sound, so what comes out tells which times are left.
async function timesAfterSilence(values, job) {
  const { index, channels } = needTrack(await job.probe(), 'audio'), total = await job.duration('audio'), rate = 100;
  const layout = { 1: 'stereo', 2: '2.1', 3: '4.0', 4: '5.0', 5: '5.1', 6: '6.1', 7: '7.1' }[channels] || 'hexadecagonal', count = Math.max(channels + 1, channels > 7 ? 16 : 0);
  const faint = 10 ** (values.threshold / 20) / 10 / total;
  const signals = Array.from({ length: count }, (_, i) => i < channels ? `val(${i})` : i === channels ? 't*' + faint.toExponential(12) : '0');
  await job.exec(['-i', job.names[0], '-map', '0:' + index, '-af', `aeval=${signals.join('|')}:c=${layout},${silenceFilter(values)},pan=mono|c0=c${channels},aresample=${rate}`, '-f', 'f32le', 'times.raw'], { seconds: total });
  const bytes = await job.ffmpeg.readFile('times.raw', undefined, { signal: job.signal });
  const left = Array.from(new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 4)), value => value / faint);
  return time => { const at = left.findIndex(value => value >= time); return at < 0 ? left.length / rate : at / rate - Math.min(1 / rate, left[at] - time); };
}
// Runs `work` and hands every line that the engine writes meanwhile to `hear`.
async function listen(job, hear, work) {
  const handler = ({ message }) => { hear(String(message)); };
  job.ffmpeg.on('log', handler);
  try { return await work(); } finally { job.ffmpeg.off?.('log', handler); }
}
// Loudness is measured over 0.4 seconds at a time.
const SHORTEST_LOUDNESS = .4;
const tooShort = seconds => `Loudness needs at least ${SHORTEST_LOUDNESS} seconds of sound, and this recording has only ${precision(seconds)}.`;
const loudnessIn = lines => lines.join('\n').match(/^[^\S\r\n\u2028\u2029]*I:\s*(-?[\d.]+|-inf)/m)?.[1];
const peakIn = lines => lines.join('\n').match(/^[^\S\r\n\u2028\u2029]*Peak:\s*(-?[\d.]+|-inf)/m)?.[1];
// Loudness and true peak of the first sound track of a file behind the given filters.
async function levelsBehind(job, name, filter, seconds) {
  const lines = [];
  await listen(job, line => lines.push(line), () => job.exec(['-i', name, '-map', '0:a:0', '-vn', '-af', [filter, 'ebur128=peak=true:framelog=verbose'].filter(Boolean).join(','), '-f', 'null', '-'], { seconds }));
  return { level: Number(loudnessIn(lines)), peak: Number(peakIn(lines)) };
}
// Loudness of the first sound track: { integrated, gate, range } as the engine writes them, `level` and `peak` as numbers, and
// `measured`, what the filter loudnorm says with this target. It knows only a few layouts: it counts the bass channel of 2.1
// and ignores the last channels of 7.1. For the others (`other`) another filter measures.
async function measureLoudness(job, target, seconds) {
  const { channels, channel_layout: layout } = needTrack(await job.probe(), 'audio'), other = channels > 2 && !/^(quad|5\.[01])/.test(layout), lines = [];
  await listen(job, line => lines.push(line), () => job.exec(['-i', job.names[0], '-map', '0:a:0', '-vn', '-af', (other ? 'ebur128=peak=true:framelog=verbose,' : '') + `loudnorm=I=${target}:TP=-1.5:LRA=11:print_format=json`, '-f', 'null', '-'], { seconds }));
  const joined = lines.join('\n');
  const measured = [...joined.matchAll(/\{(?<!\{[^}]*?\{)[\s\S]*?\}/g)].map(match => { try { return JSON.parse(match[0]); } catch { return null; } }).filter(Boolean).at(-1);
  if (!measured?.input_i) throw new Error('The loudness measurement did not return data. The engine logs were: ' + joined.slice(-400));
  const [integrated, gate, range] = other ? [loudnessIn(lines), ...[/Threshold:\s*(-?[\d.]+)/, /^[^\S\r\n\u2028\u2029]*LRA:\s*(-?[\d.]+)/m].map(pattern => joined.match(pattern)?.[1])] : [measured.input_i, measured.input_thresh, measured.input_lra];
  return { other, integrated, gate, range, measured, level: Number(integrated), peak: Number(other && peakIn(lines) || measured.input_tp) };
}
// The filters that bring a recording to a loudness in LUFS. Its true peaks stay below PEAK, in dB. One gain does it where they
// leave room for that. Otherwise a limiter holds them down, by at most HELD dB, because more sounds distorted. As that takes
// loudness away again, the filters are tried and measured, and the closest result counts. A recording whose loudness cannot
// be measured keeps its level, unless its peaks are too high, and `unmeasured` holds a note about that for its job.
const PEAK = -1.5, HELD = 10, unmeasured = new WeakMap();
async function loudnessFilter(level, job) {
  const seconds = await job.duration('audio'), rate = needTrack(await job.probe(), 'audio').sample_rate, found = await measureLoudness(job, level, seconds), { measured } = found, own = Number(measured.input_i);
  if (!(found.level > -70)) {
    const less = found.peak > PEAK ? found.peak - PEAK : 0;
    unmeasured.set(job, `${seconds < SHORTEST_LOUDNESS ? tooShort(seconds) : 'This recording is silent or too quiet to measure.'} ${less ? `So it was only turned down by ${precision(Number(less.toFixed(1)))} dB, to keep its peaks below ${PEAK} dB.` : 'So it was not made louder or quieter.'}`);
    return less ? `volume=${(-less).toFixed(3)}dB` : '';
  }
  // `first` is a filter in front of the gain, and `from` holds loudness and peak behind it.
  const closest = async (first, from) => {
    // Peaks between the samples are seen at a high rate.
    const filters = (gain, limit) => [first, `volume=${gain.toFixed(3)}dB`, from.peak + gain > PEAK && `aformat=sample_fmts=dbl:sample_rates=${Math.max(96000, rate)},alimiter=limit=${(10 ** (limit / 20)).toFixed(5)}:attack=5:release=100:level=false:latency=true,aformat=sample_rates=${rate}`].filter(Boolean).join(',');
    const free = PEAK - from.peak, wished = level - from.level;
    if (wished <= free) return { filter: filters(wished), miss: 0 };
    let best = { gain: free, filter: filters(free), miss: wished - free }, gain = Math.min(wished, free + HELD), limit = PEAK, top;
    const tried = [free], attempt = async gain => {
      tried.push(gain);
      for (let again = 2; ; again--) {
        const filter = filters(gain, limit), made = await levelsBehind(job, job.names[0], filter, seconds), miss = Math.abs(level - made.level), over = made.peak - PEAK;
        if (miss > best.miss || over <= .1) return { gain, filter, miss, level: made.level };
        // The way back to the rate of the file can raise peaks again.
        if (!again) return { gain, miss: Infinity };
        limit -= over;
      }
    };
    for (let tries = 0; tries < 7 && best.miss > .15 && Math.abs(gain - best.gain) > .2; tries++) {
      const made = await attempt(gain), closer = best.miss - made.miss;
      // Where pauses get loud enough to be counted, more gain can make the whole quieter.
      if (closer < 0) { top = gain; gain = (best.gain + top) / 2; continue; }
      best = made;
      if (closer < .1 && !top) break;
      gain = top ? (gain + top) / 2 : Math.min(free + HELD, gain + (level - made.level) * (made.level < level ? 1.5 : 1));
    }
    // Even the best gain so far can lie behind such a drop, so when the loudness is missed others are tried over the whole way:
    // the same for every target, so that a louder one does not end quieter. The best place is often right before a drop.
    if (best.miss > .5) {
      const better = async next => {
        if (next > free + HELD || tried.some(gain => Math.abs(gain - next) < .2)) return;
        const made = await attempt(next);
        if (made.miss < best.miss) best = made;
      };
      for (let step = 1; step <= 4; step++) await better(free + HELD * step / 4);
      for (let step = HELD / 8; step > .3; step /= 2) await better(best.gain + step);
    }
    return best;
  };
  // Quiet and loud parts that are far apart are brought closer together first, unless the loudness is missed that way. The
  // filter for this needs at least 3 seconds.
  let evened;
  if (Number(found.range) > 11 && own > -70 && own <= 0 && seconds >= 3) {
    const first = `loudnorm=I=${clamp(level + own - found.level, -70, -5)}:LRA=11:TP=${PEAK}:measured_I=${own}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh},aformat=sample_rates=${rate}`;
    evened = await closest(first, await levelsBehind(job, job.names[0], first, seconds));
    if (evened.miss < .5) return evened.filter;
  }
  const plain = await closest('', found);
  return evened?.miss <= plain.miss ? evened.filter : plain.filter;
}
// Says which parts the format cannot hold, listed as `coverName()` and the others name them.
const notHeld = (format, parts, joined) => `Left out, because ${format} cannot hold ${parts.length > 1 || !/^(?:1 [^,]*|the cover picture)$/.test(parts[0]) ? 'them' : 'it'}: ${parts.join(joined)}.`;
// Says that fades of these lengths did not fit into a recording, or nothing.
const fadeNote = (wished, made) => {
  if (made[0] + made[1] >= wished[0] + wished[1] - .001) return '';
  const lengths = made.map(value => precision(Number(value.toFixed(2))) + ' s'), only = wished.every(value => value > 0) ? -1 : Number(!(wished[0] > 0));
  return only < 0 ? `The recording is shorter than both fades together, so they were shortened to ${lengths.join(' and ')}.` : `The recording is shorter than the ${['fade-in', 'fade-out'][only]}, so that was shortened to ${lengths[only]}.`;
};
const listed = words => words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words.join('');
// Description, fields and filter of each tool. Where the timing changes, a function returns another one that gives the new
// time for an old one, for the chapters. The last function gets the lines of the engine and more about the finished file, and
// returns { stats, note }.
const mediaAudio = {
  'audio-trimmer': ['Cut a part out of an audio file by start time and duration.', [...span], () => ''],
  'extract-audio': ['Save the sound of a video as an MP3, WAV, FLAC, OGG, M4A or Opus file.', [...span], () => ''],
  'audio-volume': ['Make an audio file louder or quieter by a percentage.', [percent('gain', 'Volume (%)', 125)], ({ gain }) => `volume=${gain / 100},astats=measure_perchannel=none:measure_overall=Peak_level`, undefined, (lines, { gain }, { isFloat }) => {
    const over = Number(lines.join('\n').match(/Peak level dB:\s*(-?[\d.]+)/)?.[1]);
    return over > .01 && !isFloat ? { note: `At ${gain} % the loudest places go ${over.toFixed(1)} dB past full scale, so they are cut off and sound distorted. This recording can take up to ${Math.floor(gain / 10 ** (over / 20))} %. To make it louder than that, use Normalize Audio, which keeps the peaks below the limit.` } : {};
  }],
  'audio-fade': ['Let an audio file start softly and end softly, with the seconds you set.', [dec('from', 'Fade-in seconds', 2), dec('to', 'Fade-out seconds', 2)], async ({ from, to }, { duration }) => fades(from, to, await duration('audio'))],
  'audio-speed': ['Change playback speed and pitch together.', [dec('speed', 'Speed multiplier', 1.25, .1, 5)], ({ speed }) => `aresample=48000,asetrate=${Math.round(48000 * speed)},aresample=48000`, ({ speed }) => time => time / (Math.round(48000 * speed) / 48000)],
  'audio-tempo': ['Change audio tempo while keeping pitch stable.', [dec('speed', 'Tempo multiplier', 1.25, .1, 5)], ({ speed }) => tempoFilter(speed), ({ speed }) => time => time / speed],
  'audio-pitch': ['Shift the pitch in semitones while preserving the duration.', [dec('semitones', 'Semitones', 3, -24, 24)], ({ semitones }) => {
    const factor = 2 ** (semitones / 12);
    return `aresample=48000,asetrate=${Math.round(48000 * factor)},aresample=48000,${tempoFilter(1 / factor)}`;
  }],
  'reverse-audio': ['Play samples in reverse and export the result.', [], () => 'areverse', async (values, { duration }) => { const total = await duration('audio'); return time => total - time; }],
  'normalize-audio': ['Normalize audio loudness to a target LUFS value.', [dec('level', 'Target LUFS', -16, -70, -5)], ({ level }, job) => loudnessFilter(level, job), undefined, async (_, { level }, { job, output }) => {
    if (unmeasured.has(job)) return { note: unmeasured.get(job) };
    const { level: reached, peak } = await levelsBehind(job, output);
    if (!(reached > -70)) return { note: 'The result is too quiet to measure.' };
    const reason = reached < level && peak > PEAK - 1 ? ' Its peaks leave no room for more without distortion.' : '';
    return { stats: { 'Integrated loudness (LUFS)': reached }, note: Math.abs(reached - level) >= .5 ? `The result has ${reached} LUFS instead of ${level}.${reason}` : '' };
  }],
  'remove-silence': ['Remove quiet sections from an audio recording.', [dec('threshold', 'Silence threshold (dB)', -45, -100, -1), dec('seconds', 'Minimum silence (seconds)', .5, .01, 30)], silenceFilter, timesAfterSilence],
  'stereo-to-mono': ['Mix audio down to one channel, or make two channels from it.', [choice('channels', 'Output channels', ['Mono', 'Stereo'])], () => ''],
  'audio-converter': ['Convert audio to WAV, MP3, FLAC, Ogg, AAC or Opus.', [], () => ''],
};
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
// Encodes the first sound track of the first file, with its cover picture and its chapters where the format can hold them,
// and returns { bytes, note }. The note says what is left out. `values` can have `start` and `duration`, `before` are arguments
// for the input, `args` belong to audioArgs(), and `time` resolves to a function that gives the new times of the chapters. `hear`
// gets the lines of the engine.
async function encodeSound(job, format, output, { values = {}, before = [], args = {}, more = [], time, seconds, empty, hear = () => {} }) {
  const info = await job.probe(), track = needTrack(info, 'audio'), further = tracksOf(info).audio.length - 1;
  const covers = await coverArgs(job, info, format, { first: 0, start: values.start || 0 }), chapters = chaptersOf(info);
  const newTime = time ? await time() : at => at - (values.start || 0), within = moveChapters(chapters, newTime, time ? seconds : values.duration || undefined);
  const opened = time ? openChapters(format, within) : openChapters(format, chapters, values.start, values.duration || undefined);
  const moved = chapters.length && (time || opened.note) ? await chapterArgs(job, opened.chapters, 1 + covers.inputs.filter(value => value === '-i').length) : { inputs: [], args: [] };
  const wav = wavCodec([track]);
  await listen(job, hear, () => job.exec([...before, '-i', job.names[0], ...covers.inputs, ...moved.inputs, ...timeline(values), '-map', '0:a:0', ...covers.args, ...tagArgs(info, 'audio'), ...moved.args, ...more, ...audioArgs(format, { channels: track.channels, layout: track.channel_layout, wav, ...args }), output], { seconds }));
  const bytes = await job.result(output, { audio: true, empty });
  const lost = [covers.lost && coverName(covers.lost), within.length && !(await job.probe(output)).chapters?.length && 'the chapters'].filter(Boolean);
  const note = [
    lost.length && notHeld(format, lost, ' and ') + ' Choose M4A to keep everything.',
    further && `Only the first of ${further + 1} sound tracks is in the new file.`,
    !lost.includes('the chapters') && opened.note,
    format === 'WAV' && track.codec_name.startsWith('pcm_f64') && 'The new file has 32 bits per sample instead of 64, because browsers do not play the others.',
    await job.brokenOff(undefined, output, seconds),
  ].filter(Boolean).join(' ');
  return { bytes, note, isFloat: format === 'WAV' && wav.startsWith('pcm_f') };
}
for (const [id, [description, fields, filter, newTimes, about]] of Object.entries(mediaAudio)) {
  tools[id] = tool(description, [id === 'extract-audio' ? video : audio, ...fields, audioFormat], async (values, context) => { await Promise.all([needMedia(), needSound()]); return engineTask(values.files, async job => {
    const output = 'audio.' + values.format.toLowerCase();
    needTrack(await job.probe(), 'audio');
    const rest = values.start ? await lengthFrom(job, values.start, 'audio') : undefined;
    // Only the channel converter has `channels`. All others keep those of the recording.
    const channels = id === 'stereo-to-mono' && (values.channels === 'Stereo' ? 2 : 1);
    const lines = [], { bytes, note, isFloat } = await encodeSound(job, values.format, output, {
      hear: about && (line => lines.push(line)), values, args: { filter: await filter(values, job), ...(channels && { channels }) }, more: channels ? ['-ac', String(channels)] : [], time: newTimes && (() => newTimes(values, job)), seconds: values.duration || rest,
      empty: id === 'remove-silence' ? 'The whole recording is quieter than the threshold, so nothing would be left. Choose a lower threshold.' : undefined,
    });
    const shorter = id === 'audio-fade' && fitFades(await job.duration('audio'), values.from, values.to);
    const { stats, note: said } = await about?.(lines, values, { isFloat, job, output }) || {};
    const notes = [said, shorter && fadeNote([values.from, values.to], shorter), note].filter(Boolean).join(' ');
    return { ...(stats && { stats }), files: [download(basename(values.files[0].name) + '-' + output, bytes, audioTypes[values.format])], ...(notes ? { note: notes } : {}) };
  }, context); });
}
tools['stereo-to-mono'].upgrade = values => ({ channels: 'Mono', ...values });
// Chapters of files that are joined, given as [{ info, seconds, title }]. When any of them has chapters, the others become one
// chapter each. Otherwise a gap would be left, which MP4 cannot store: it gives the time to the chapter beside it.
function joinChapters(parts) {
  if (!parts.some(({ info }) => chaptersOf(info).length)) return [];
  let at = 0;
  return parts.flatMap(({ info, seconds, title }) => {
    const from = at, own = chaptersOf(info);
    at += seconds;
    return moveChapters(own.length ? own : [{ start: 0, end: seconds, tags: { title } }], time => time + from, at);
  });
}
tools['audio-joiner'] = tool('Join audio files in selection order and export a single recording.', [{ ...audio, multiple: true, label: 'Choose audio files' }, audioFormat], async (values, context) => { await needMedia(); return engineTask(values.files, async job => {
  const sounds = [], parts = [], left = { covers: 0, sounds: 0 };
  for (const [i, name] of job.names.entries()) {
    const info = await job.probe(name), { audio: [sound, ...further], cover } = tracksOf(info);
    if (!sound) throw new Error(`"${values.files[i].name}" has no sound.`);
    sounds.push(sound);
    parts.push({ info, seconds: await job.duration('audio', name), title: basename(values.files[i].name) });
    left.covers += cover.length;
    left.sounds += further.length;
  }
  const inArgs = job.names.flatMap(name => ['-i', name]), seconds = parts.reduce((total, part) => total + part.seconds, 0), { chapters, note: opened } = openChapters(values.format, joinChapters(parts)), marks = await chapterArgs(job, chapters, job.names.length);
  const normalization = job.names.map((_, i) => `[${i}:a:0]aresample=48000,${stereoFilter(sounds[i])},asetpts=PTS-STARTPTS[a${i}]`).join(';');
  const join = job.names.map((_, i) => `[a${i}]`).join('') + `concat=n=${job.names.length}:v=0:a=1[out]`;
  const filename = 'joined.' + values.format.toLowerCase();
  await job.exec([...inArgs, ...marks.inputs, '-filter_complex', normalization + ';' + join, '-map', '[out]', ...tagArgs(parts[0].info, 'audio'), ...marks.args, ...audioArgs(values.format, { wav: wavCodec(sounds) }), filename], { seconds });
  const bytes = await job.result(filename, { audio: true });
  const short = [], made = (await job.probe(filename)).chapters?.length;
  for (const name of job.names) short.push(await job.brokenOff(name));
  const note = [
    ...short, made && opened,
    chapters.length && !made && `The chapters were left out, because ${values.format} cannot hold them. Choose M4A to keep them.`,
    left.covers && `Left out: ${plural(left.covers, 'cover picture')}.`,
    left.sounds && 'Only the first sound track of each file is joined.',
  ].filter(Boolean).join(' ');
  return { files: [download(filename, bytes, audioTypes[values.format])], ...(note ? { note } : {}) };
}, context); });

// Cuts at the very pixels. Most videos store colours for two by two pixels, so odd numbers need them for every pixel.
const cropFilter = ({ w, h, x, y }) => `${[w, h, x, y].some(value => value % 2) ? 'format=yuv444p,' : ''}crop=${w}:${h}:${x}:${y}:exact=1`;
const nextEven = value => value + value % 2;
const videoOps = {
  'video-trim': ['Cut a segment from a video file.', span, () => ''],
  'video-crop': ['Crop video to a rectangle in pixel coordinates.', [integer('w', 'Width', 640, 2), integer('h', 'Height', 360, 2), integer('x', 'Left', 0), integer('y', 'Top', 0)], cropFilter],
  'video-compress': ['Reduce video dimensions or quality for a smaller file.', [integer('w', 'Maximum width', 1280, 2)], ({ w }, stream) => `scale='min(${w - w % 2},iw)':-2,${samePixels(stream)}`],
  'video-resize': ['Resize video, preserving the aspect ratio when height is zero.', [integer('w', 'Output width', 1280, 2), integer('h', 'Output height, 0 for automatic', 0)], ({ w, h }) => `scale=${nextEven(w)}:${nextEven(h) || `'max(2,round(${nextEven(w)}/dar/2)*2)'`},setsar=1`],
  'mute-video': ['Mute a video: its sound is removed and the picture stays.', [], () => ''],
  'video-rotate': ['Turn a video a quarter or half turn, mirror it, or both.', [choice('angle', 'Rotation', ['90° clockwise', '180°', '90° counterclockwise', 'No turn']), choice('flip', 'Flip (after the turn)', ['No flip', 'Left to right', 'Top to bottom'])], ({ angle, flip }) => [
    { '90° clockwise': 'transpose=1', '180°': 'hflip,vflip', '90° counterclockwise': 'transpose=2' }[angle],
    { 'Left to right': 'hflip', 'Top to bottom': 'vflip' }[flip],
  ].filter(Boolean).join(',')],
  'video-speed': ['Change the speed of video and audio.', [dec('speed', 'Speed multiplier', 1.5, .1, 5)], ({ speed }) => `settb=AVTB,setpts=(PTS-STARTPTS)/${speed}`],
  'video-converter': ['Convert a video file to MP4, WebM or Matroska.', [], () => ''],
};
for (const [id, [description, fields, filter]] of Object.entries(videoOps)) {
  tools[id] = tool(description, [video, ...fields, videoFormat, integer('quality', 'Compression level (0–51)', id === 'video-compress' ? 33 : 24, 0, 51)], async (values, context) => { await needMedia(); return engineTask(values.files, async job => {
    const { format, speed = 1, start = 0 } = values, output = 'video.' + format.toLowerCase();
    const picture = needTrack(await job.probe(), 'video'), { width, height } = pictureSize(picture);
    const fits = size => values.x + values.w <= size.width && values.y + values.h <= size.height;
    if (id === 'video-crop' && !fits({ width, height })) throw new Error(`The crop area goes past the edge. This video is ${width} × ${height}, so left + width can be at most ${width} and top + height at most ${height}.`);
    const rest = start ? await lengthFrom(job, start) : undefined;
    // MKV and WebM state the frame rate, which a new speed changes.
    const pictureFilter = stream => [filter(values, stream), id === 'video-speed' && format !== 'MP4' && `fps=${Math.min(240, frameRate(stream) * speed)}`].filter(Boolean).join(',');
    const { bytes, left, notes } = await filterVideo(job, pictureFilter, format, output, { start, duration: values.duration, speed, quality: values.quality, mute: id === 'mute-video', wanted: stream => id !== 'video-crop' || fits(pictureSize(stream)), seconds: values.duration || rest });
    const added = id === 'video-crop' && [values.w % 2 && 'on the right', values.h % 2 && 'at the bottom'].filter(Boolean);
    if (added?.length) notes.unshift(`The video is ${Math.ceil(values.w / 2) * 2} × ${Math.ceil(values.h / 2) * 2}, because its width and height have to be even. A black line one pixel wide was added ${added.join(' and ')}.`);
    const larger = id === 'video-resize' && [values.w % 2 && `${nextEven(values.w)} pixels wide instead of ${values.w}`, values.h % 2 && `${nextEven(values.h)} pixels high instead of ${values.h}`].filter(Boolean);
    if (larger?.length) notes.unshift(`The video is ${larger.join(' and ')}, because its width and height have to be even.`);
    return { files: [download(basename(values.files[0].name) + '-' + output, bytes, videoTypes[format])], ...leftOut(format, left, notes) };
  }, context); });
}
tools['video-rotate'].upgrade = values => ({ flip: 'No flip', ...values });
const sizeText = ({ width, height }) => `${width} × ${height}`;
for (const [id, kind, about] of [
  ['audio-inspector', 'audio', 'Show codec, bit rate, sample rate, channels, length and tags of an audio file.'],
  ['video-inspector', 'video', 'Show codec, resolution, frame rate, bit rate, length and tags of a video file.'],
]) {
  tools[id] = tool(about, [kind === 'audio' ? audio : video], async ({ files }, context) => { await needMedia(); return engineTask(files, async job => {
    const info = await job.probe();
    const common = { Name: files[0].name, Format: info.format.format_long_name || info.format.format_name, 'Duration (s)': precision(await job.duration().catch(() => NaN)) || '—', Bytes: files[0].size, 'Bit rate': info.format.bit_rate || '—' };
    const rows = info.streams.map(stream => [stream.index, stream.codec_type, stream.codec_name, stream.width ? sizeText(pictureSize(stream)) : '—', stream.sample_rate || '—', stream.channels || '—', frameRateText(stream) || '—']);
    const turned = tracksOf(info).video.find(rotationOf), angle = turned && rotationOf(turned), tags = tagsOf(info), note = await job.brokenOff();
    if (turned) common.Rotation = `Stored as ${sizeText(turned)}, shown turned ${Math.abs(angle)}°${angle === 180 ? '' : angle > 0 ? ' counterclockwise' : ' clockwise'}`;
    return { stats: common, table: { headers: ['Index', 'Type', 'Codec', 'Resolution', 'Sample rate', 'Channels', 'FPS'], rows }, ...(note ? { note } : {}), ...(Object.keys(tags).length ? { tree: tags } : {}) };
  }, context); });
}
const frameCount = integer('count', 'Frames', 12, 1, 100);
const frameFields = [video, start, frameCount, dec('interval', 'Seconds between frames', 1, .01, 10000), integer('width', 'Maximum width', 720, 16, 4096)];
// Input arguments and the beginning of a filter that show the pictures of the first file from a start time on.
// MPEG streams have no list of the places to jump to. A jump ends between two full pictures there, and the pictures
// before the next one are lost. So the jump goes to a time with a full picture before the start, or to the beginning.
async function picturesFrom(job, start) {
  const { format } = await job.probe();
  if (start) await lengthFrom(job, start, 'video');
  let from = start;
  if (/^(mpeg|h26|hevc|m4v)/.test(format.format_name)) {
    from = 0;
    for (const back of [10, 60]) if (!from && start > back && await job.fullPicture(start - back, start)) from = start - back;
  }
  const skip = Number((start - from).toFixed(6));
  return { before: from ? ['-ss', String(from)] : [], filter: skip ? `trim=start=${skip},setpts=PTS-${skip}/TB,` : '' };
}
async function collectFrames(values, job) {
  const filename = 'frame-%04d.png';
  const picture = needTrack(await job.probe(), 'video'), { before, filter } = await picturesFrom(job, values.start);
  // Rounding up gives the picture that is on screen at each time, not the one half an interval later.
  await job.exec([...before, '-i', job.names[0], '-vf', pictureColors(picture, `${filter}fps=1/${values.interval}:start_time=0:round=up,${squarePixels},scale='min(${values.width},iw)':-2`), '-frames:v', String(values.count), filename]);
  const list = (await job.ffmpeg.listDir('/')).filter(entry => /^frame-\d+\.png$/.test(entry.name)).sort((a, b) => a.name.localeCompare(b.name));
  if (!list.length) throw new Error('No frames were found in that interval.');
  const results = [];
  results.note = list.length < values.count && await job.brokenOff();
  for (const entry of list) results.push(download(entry.name, await job.ffmpeg.readFile(entry.name), 'image/png'));
  return results;
}
// Size of the pictures on a contact sheet: `scale` times that of the first one, or less where so many rows would go past the
// longest side that a picture can have. `gap` stands between the pictures and `border` around them.
const longestSide = 16384;
function cellSize({ width, height }, scale, count, columns, gap = 0, border = 0) {
  const room = Math.floor((longestSide - border) / Math.ceil(count / columns)) - gap, fit = Math.min(scale, room / height);
  return { width: Math.max(1, Math.round(width * fit)), height: Math.max(1, Math.round(height * fit)) };
}
tools['video-frames'] = tool('Save still frames at the selected time and interval.', frameFields, async (values, context) => { await needMedia(); return engineTask(values.files, async job => {
  const results = await collectFrames(values, job);
  return { stats: { Frames: results.length }, files: results.length > 3 ? [await packageFiles(results, 'frames')] : [...results], ...(results.note ? { note: results.note } : {}) };
}, context); });
tools['video-thumbnails'] = tool('Build a contact sheet of evenly sampled video frames.', [...frameFields, integer('columns', 'Columns', 4, 1, 12)], async (values, context) => { await needMedia(); return engineTask(values.files, async job => {
  const frames = await collectFrames(values, job);
  const columns = Math.min(values.columns, frames.length);
  const first = await imageOf(frames[0].blob);
  const { width, height } = cellSize(first, Math.min(1, 320 / first.width), frames.length, columns);
  first.close?.();
  const canvas = canvasOf(columns * width, Math.ceil(frames.length / columns) * height);
  const ctx = canvas.getContext('2d');
  for (const [i, frame] of frames.entries()) {
    const image = await imageOf(frame.blob);
    try { drawSmooth(ctx, image, i % columns * width, Math.floor(i / columns) * height, width, height); }
    finally { image.close?.(); }
  }
  return { files: [download(basename(values.files[0].name) + '-thumbnails.png', await imageBlob(canvas))], ...(frames.note ? { note: frames.note } : {}) };
}, context); });
tools['video-to-gif'] = tool('Turn up to 45 seconds of a video into an animated GIF with your frame rate and width.', [video, start, dec('duration', 'Duration (seconds)', 4, .1, 45), dec('fps', 'Frames per second', 12, 1, 30), integer('width', 'Maximum width', 480, 32, 1280)], async (values, context) => { await needMedia(); return engineTask(values.files, async job => {
  const picture = needTrack(await job.probe(), 'video'), { before, filter } = await picturesFrom(job, values.start);
  const animated = pictureColors(picture, `${filter}fps=${values.fps},${squarePixels},scale='min(${values.width},iw)':-1:flags=lanczos`) + ',split[a][b];[a]palettegen[p];[b][p]paletteuse';
  await job.exec([...before, '-i', job.names[0], '-t', String(values.duration), '-filter_complex', animated, '-an', '-loop', '0', 'clip.gif'], { seconds: values.duration });
  const bytes = await job.result('clip.gif', { video: true }), note = await job.brokenOff(undefined, 'clip.gif', values.duration);
  return { files: [download(basename(values.files[0].name) + '.gif', bytes, 'image/gif')], ...(note ? { note } : {}) };
}, context); });
tools['gif-frames'] = tool('Save the frames of an animated GIF, 500 at most, as PNG pictures in a ZIP file.', [files('image/gif,.gif', false, 'Choose GIF'), integer('count', 'Maximum frames', 100, 1, 500)], async ({ files, count }, { signal, progress }) => {
  await Promise.all([needMedia(), needGif()]);
  // The media engine paints cleared parts in the background color of the file. Browsers show them transparent.
  const { width, height, frames, cut, pictures } = readGif(await bytesOf(requireFile(files, 'GIF')));
  const canvas = canvasOf(width, height), ctx = canvas.getContext('2d'), total = Math.min(count, frames.length), outputs = [];
  for (const data of pictures()) {
    if (signal?.aborted) throw stopped();
    ctx.putImageData(new ImageData(data, width, height), 0, 0);
    outputs.push(download(`frame-${String(outputs.length + 1).padStart(4, '0')}.png`, await imageBlob(canvas), 'image/png'));
    progress(`Saving frame ${outputs.length} of ${total}…`);
    if (outputs.length === total) break;
  }
  return { stats: { Frames: outputs.length }, files: [await packageFiles(outputs, 'gif-frames')], ...(cut ? { note: 'This GIF file ends too early, so frames or parts of the last one can be missing.' } : {}) };
});
for (const [id, about] of Object.entries({
  'gif-maker': 'Turn a series of images into an animated GIF with a chosen width and time per frame.',
  'gif-maker-media': 'Turn several pictures into one animated GIF, shown one after another with the pause you set.',
})) tools[id] = tool(about, [image, integer('width', 'Width (px)', 480, 16, 1600), integer('delay', 'Milliseconds per frame', 270, 20, 60000), toggle('loop', 'Repeat animation', true)], async ({ files, width, delay, loop }, { signal, progress }) => {
  await Promise.all([needMedia(), needGif()]);
  requireFile(files, 'image');
  const module = await import('gifenc');
  const { GIFEncoder, quantize, applyPalette } = module.default || module;
  const encoder = GIFEncoder(), frames = [];
  let height, soft = false;
  for (const [index, file] of files.entries()) {
    if (signal?.aborted) throw stopped();
    const source = await imageOf(file).catch(error => { throw isMissingPart(error) || error.message.startsWith(file.name) ? error : new Error(`${file.name}: ${error.message}`); });
    try {
      height ??= Math.max(1, Math.round(width * source.height / source.width));
      const canvas = canvasOf(width, height);
      const ctx = canvas.getContext('2d');
      const scale = Math.min(width / source.width, height / source.height), wide = source.width * scale, high = source.height * scale;
      const left = (width - wide) / 2, top = (height - high) / 2;
      drawSmooth(ctx, source, left, top, wide, high);
      // Only the picture counts, not the bars beside one of another shape. They become white, and transparent beside a
      // picture that has transparent parts itself.
      const inner = [Math.ceil(left), Math.ceil(top), Math.max(1, Math.floor(wide) - 1), Math.max(1, Math.floor(high) - 1)];
      const clear = hasClearPixels(solidOnWhite(ctx.getImageData(...inner).data));
      if (!clear) { ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height); }
      const { data } = ctx.getImageData(0, 0, width, height);
      if (clear) {
        soft ||= softShare(data) > .03;
        frames.push({ clear, ...gifColors(solidOnWhite(data), { quantize, applyPalette }, true) });
      } else { const palette = quantize(data, 256); frames.push({ clear, palette, index: applyPalette(data, palette) }); }
      progress(`Encoding frame ${index + 1} of ${files.length}…`);
    } finally { source.close?.(); }
  }
  // Each picture is taken away before the next one if any of them would show it through.
  const dispose = frames.some(({ clear }) => clear) ? 2 : -1;
  for (const { index, palette, clear } of frames) encoder.writeFrame(index, width, height, { palette, delay, repeat: loop ? 0 : -1, transparent: clear, dispose });
  encoder.finish();
  return { files: [download(basename(files[0].name) + '.gif', encoder.bytes(), 'image/gif')], ...(soft ? { note: 'GIF pixels are either solid or clear, so soft edges and shadows were mixed with white. On a dark page they show as a light rim.' } : {}) };
});

tools['audio-waveform'] = tool('Render the peak amplitude over time as a waveform image.', [audio], async ({ files }, context) => {
  await needSound();
  const source = requireFile(files, 'audio file');
  const { channels, sampleRate } = await decodeSound(source, context);
  const { length } = channels[0];
  const canvas = canvasOf(1100, 280);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#151b18'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#d3f578'; ctx.beginPath();
  for (let x = 0; x < canvas.width; x++) {
    let max = 0;
    const lo = Math.floor(x / canvas.width * length);
    const hi = Math.max(lo + 1, Math.floor((x + 1) / canvas.width * length));
    for (const channel of channels) for (let i = lo; i < hi; i++) max = Math.max(max, Math.abs(channel[i]));
    ctx.moveTo(x, canvas.height / 2 - max * 125); ctx.lineTo(x, canvas.height / 2 + max * 125);
  }
  ctx.stroke();
  return { stats: { 'Duration (s)': precision(length / sampleRate), 'Sample rate': sampleRate }, files: [download(basename(source.name) + '-waveform.png', await imageBlob(canvas))] };
});
tools['audio-spectrogram'] = tool('Show how audio frequencies change over time using an FFT.', [audio, choice('fftSize', 'FFT resolution', ['256', '512', '1024', '2048'], '512')], async ({ files, fftSize }, context) => {
  const { signal, progress } = context || {};
  await needSound();
  const source = requireFile(files, 'audio file');
  const { channels, sampleRate } = await decodeSound(source, context);
  const n = Number(fftSize);
  const canvas = canvasOf(640, n / 2);
  const ctx = canvas.getContext('2d');
  const data = ctx.createImageData(canvas.width, canvas.height);
  let strongest = 0, frequency = 0;
  let x = 0, paused = performance.now();
  for (const strength of spectrum(channels, n, canvas.width)) {
    for (let k = 0; k < n / 2; k++) {
      if (k > 0 && strength[k] > strongest) { strongest = strength[k]; frequency = k * sampleRate / n; }
      const p = clamp((20 * Math.log10(strength[k] / n + 1e-9) + 85) / 70, 0, 1);
      data.data.set([25 + 225 * p ** 2, 25 + 220 * p, 42 + 116 * p * (1 - p), 255], ((canvas.height - 1 - k) * canvas.width + x) * 4);
    }
    x++;
    // Long recordings take seconds.
    if (performance.now() - paused < 50) continue;
    progress?.(`Measuring frequencies… ${Math.round(x / canvas.width * 100)}%`);
    await nextTurn();
    signal?.throwIfAborted();
    paused = performance.now();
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
const volume = dec('volume', 'Volume (%)', 30, 1, 100);
const sine = cycles => Math.sin(2 * Math.PI * cycles);
// How strong each overtone of a waveform is. The tone itself has the number 1.
const OVERTONES = {
  Square: n => n % 2 ? 4 / (Math.PI * n) : 0,
  Sawtooth: n => -2 / (Math.PI * n),
  Triangle: n => n % 2 ? -8 / (Math.PI * n) ** 2 : 0,
};
// A tone as a function of the time in seconds. Overtones from half the sample rate on would be heard as false tones below, so
// they are left out. That makes some peaks higher than 1: a tone that would be cut off at this volume is lowered.
function toneOf(shape, frequency, rate, volume) {
  const strength = OVERTONES[shape];
  if (!strength) return t => sine(frequency * t);
  const most = Math.ceil(rate / 2 / frequency) - 1;
  // One turn of the wave in so many points that a straight line between two of them is exact enough
  const size = Math.max(8192, 2 ** Math.ceil(Math.log2(most * 16)));
  const cosines = new Float64Array(size), sines = new Float64Array(size);
  for (let n = 1; n <= most; n++) cosines[size - n] = strength(n);
  fft(cosines, sines);
  const wave = shape === 'Triangle' ? cosines : sines; // The triangle begins at its lowest point, the others in the middle of a step.
  const peak = volume * wave.reduce((most, value) => Math.max(most, Math.abs(value)), 0), level = peak > 1 ? 1 / peak : 1;
  return t => {
    const place = t * frequency % 1 * size, before = Math.floor(place), after = (before + 1) % size;
    return level * (wave[before] + (wave[after] - wave[before]) * (place - before));
  };
}
const kinds = {
  'tone-generator': ['Generate a sine, square, sawtooth or triangle tone.', [frequency, choice('shape', 'Waveform', ['Sine', 'Square', 'Sawtooth', 'Triangle'])], ({ frequency, shape, volume }) => toneOf(shape, frequency, 44100, volume / 100)],
  'noise-generator': ['Generate white, pink or brown noise as a WAV file of up to 90 seconds.', [choice('shape', 'Noise', ['White', 'Pink', 'Brown'])], ({ shape }) => {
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
  tools[id] = tool(description, [...fields, length, volume], async values => {
    await needSound();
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
  'screen-recorder': 'Record the screen, a window or a browser tab, with its sound where the browser allows it.',
  'webcam-recorder': 'Record and download video from the camera.',
  'voice-recorder': 'Record and download audio from the microphone.',
  'webcam-photo': 'Capture a still image from the camera.',
})) tools[id] = tool(description, [], null, { widget: id });

const encodingField = choice('encoding', 'Text encoding of subtitle files that are not UTF-8', subtitleEncodings);
const encodingHint = read => { const note = encodingNote(read); return note + (note && read.encoding === 'windows-1252' ? ' If letters are wrong, choose the text encoding of the file and run the tool again.' : ''); };
tools['subtitle-studio'] = tool('Convert subtitles between SRT, VTT, and ASS, and shift all timings.', [files('.srt,.vtt,.ass', false, 'Choose a subtitle file'), choice('target', 'Convert to', ['SRT', 'VTT', 'ASS']), dec('shift', 'Shift all timings (seconds)', 0, -3600, 3600), encodingField], async ({ files, target, shift, encoding }) => {
  await Promise.all([needSubtitleFiles(), needSubtitles()]);
  const file = requireFile(files, 'subtitle file');
  const source = await readSubtitleFile(file, encoding), ms = Math.round(Number(shift) * 1000);
  const { text, count, dropped, unread, lost } = convertSubtitles(source.text, { name: file.name, target, shift: ms });
  const cues = number => `${number} cue${number > 1 ? 's' : ''}`;
  const note = [
    encodingHint(source),
    dropped && `Left out ${cues(dropped)} that would end before the start of the video.`,
    unread && `Left out ${cues(unread)} whose times could not be read.`,
    lost.length && `Not carried over to ${target}: ${lost.join(', ')}.`,
  ].filter(Boolean).join(' ');
  return { stats: { Cues: count, Shift: ms + ' ms' }, text, files: [download(basename(file.name) + '.' + target.toLowerCase(), text, 'text/plain')], ...(note ? { note } : {}) };
});
// Subtitles that are stored as pictures, as on DVD and Blu-ray. Only MKV can hold them.
const drawnSubtitle = stream => /pgs|dvd|dvb|xsub|vobsub/.test(stream.codec_name || '');
// Text tracks of an MP4 are copied, because the engine loses the end of italic text when it writes them anew.
const subtitleCodec = (format, stream) => format === 'MP4' ? (stream?.codec_name === 'mov_text' ? 'copy' : 'mov_text') : format === 'WebM' ? (stream?.codec_name === 'webvtt' ? 'copy' : 'webvtt') : stream?.codec_name === 'mov_text' ? 'srt' : 'copy';
// Arguments that give a subtitle track the language and title of another one.
const namesOf = (tags, track) => ['language', 'title'].flatMap(key => tags?.[key] ? ['-metadata:s:s:' + track, `${key}=${tags[key]}`] : []);
// Samples in front of the sound that encoders add at most and players leave out.
const leadIn = { aac: 2112, opus: 2400, mp3: 1105, mp2: 481, vorbis: 1024, ac3: 256, eac3: 256 };
// How far behind their stored times the engine reads the cues of a file: it counts from the first sound, and in formats such as
// AAC that begins a few hundredths of a second before the picture with sound that players leave out. A file whose picture begins
// at 10 s counts from there, as in players. The tools that keep picture and sound beside the cues need the engine's own times.
function lateBy(info) {
  const begin = Number(info.format.start_time) || 0, { video, audio } = tracksOf(info), ahead = Number(video[0]?.start_time) - begin;
  if (begin <= 0) return -begin;
  // MKV rounds times to milliseconds.
  const isSilent = stream => ahead < (leadIn[stream.codec_name] || 0) / Number(stream.sample_rate) + .002;
  const first = audio.filter(stream => Number(stream.start_time) < begin + .001);
  return ahead > 0 && first.length && first.every(isSilent) ? ahead : 0;
}
// Text of a subtitle track, as it is stored where a subtitle file can hold it, or else as SRT. `late` moves the times back.
async function trackText(job, stream, name = job.names[0], late = 0) {
  await needSubtitles();
  const kind = { subrip: 'srt', webvtt: 'vtt', ass: 'ass' }[stream.codec_name], output = 'track-text.' + (kind || 'srt');
  await job.exec(['-y', ...(late ? ['-itsoffset', (-late).toFixed(6)] : []), '-i', name, '-map', '0:' + stream.index, '-c', kind ? 'copy' : 'srt', output]);
  const text = await job.ffmpeg.readFile(output, 'utf8', { signal: job.signal });
  // In ASS a joiner after a backslash or a brace keeps text and commands apart.
  return kind === 'ass' ? text.replaceAll('<\u2060', '<') : withoutJoiners(text);
}
// Writes subtitles into the engine in a form that it stores in a format without losing text, and returns the file and
// the codec for it, with `missing`, the number of cues that the engine does not find in it, or nothing when only MKV can
// hold them because all are drawings. `given` is the name of a file that the user chose. The engine writes no signs such as <
// into WebM as text, so WebVTT is made here and copied.
async function storeSubtitles(job, source, format, name, given = '') {
  await needSubtitles();
  const { format: from, cues, unread } = readSubtitles(source, given);
  if (format !== 'MKV' && onlyDrawings(source, given)) return;
  const target = !cues.length ? from : format === 'WebM' ? 'VTT' : format === 'MP4' && from === 'VTT' ? 'SRT' : from;
  // The engine adds a cue whose times it cannot read to the text of the one before.
  const taken = target === from && !(cues.length && unread) ? source : convertSubtitles(source, { name: given, target }).text, file = `${name}.${target.toLowerCase()}`;
  const text = format === 'MP4' && cues.length ? joinOverlaps(taken, file) : taken;
  // Drawings are left out of other formats, so the cues are counted in the text that is stored.
  const stored = text === source ? cues : readSubtitles(text, file).cues;
  const own = !cues.length ? text : target === 'VTT' ? bareVtt(text) : target === 'ASS' ? engineAss(text) : text;
  await job.ffmpeg.writeFile(file, new TextEncoder().encode(target !== 'ASS' ? engineText(own) : format === 'MP4' ? bareBraces(own) : own), { signal: job.signal });
  const found = (await job.cueTimes(file).catch(error => { if (job.signal?.aborted) throw error; return []; })).length;
  if (!found) throw new Error('No subtitle cues were found in the subtitle file. Choose an SRT, VTT or ASS file with cues and their times.');
  // The engine takes a cue that is there twice only once.
  const missing = Math.max(0, new Set(stored.filter(cue => cue.end > cue.start && cue.text.trim()).map(cue => [cue.start, cue.end, cue.text].join())).size - found);
  return { file, codec: format === 'WebM' && target === 'VTT' ? 'copy' : subtitleCodec(format), missing };
}
// Writes SRT that the engine is to turn into ASS, or the other way round, without losing signs, and returns the file.
async function plainTrack(job, source, target) {
  const file = target === 'ASS' ? 'plain.srt' : 'plain.ass';
  await job.ffmpeg.writeFile(file, new TextEncoder().encode(target === 'ASS' ? plainBraces(engineText(source)) : bareBraces(source)), { signal: job.signal });
  return file;
}
tools['subtitle-extractor'] = tool('Extract a subtitle stream from a video file.', [video, integer('index', 'Subtitle stream index (0-based)', 0, 0, 30), choice('target', 'Output format', ['SRT', 'VTT', 'ASS'])], async (values, context) => { await Promise.all([needMedia(), needSubtitleFiles(), needSubtitles()]); return engineTask(values.files, async job => {
  const info = await job.probe();
  const tracks = info.streams.filter(stream => stream.codec_type === 'subtitle');
  if (!tracks.length) throw new Error('This video has no subtitle streams. Streams found: ' + info.streams.map(stream => stream.codec_type + ':' + (stream.codec_name || '?')).join(', '));
  const chosen = tracks[Number(values.index)];
  if (!chosen) throw new Error(`There is no subtitle track ${values.index} in this video. Choose ${tracks.map(({ tags }, i) => i + (!tags?.language || tags.language === 'und' ? '' : ` (${tags.language})`)).join(', ').replace(/, ([^,]*)$/, ' or $1')}.`);
  const { target } = values;
  let text;
  if (drawnSubtitle(chosen)) throw new Error('This subtitle track is stored as pictures, so it holds no text to extract.');
  // The engine keeps colours and fonts between ASS and SRT. It would lose signs such as < when it reads SRT or writes WebVTT.
  if (target === 'ASS' ? /^(ass|webvtt)$/.test(chosen.codec_name) : target === 'VTT' || chosen.codec_name !== 'ass') {
    const source = await trackText(job, chosen, undefined, lateBy(info));
    text = readSubtitles(source).format === target ? source : convertSubtitles(source, { target }).text;
  } else {
    const source = await trackText(job, chosen, undefined, lateBy(info));
    if (target === 'SRT' && onlyDrawings(source)) throw new Error('This subtitle track holds only drawings and no text.');
    await job.exec(['-i', await plainTrack(job, target === 'SRT' ? leaveOutDrawings(source) : source, target), '-c:s', target.toLowerCase(), 'extracted.' + target.toLowerCase()]);
    text = (await job.ffmpeg.readFile('extracted.' + target.toLowerCase(), 'utf8')).replace(/([<{])\u2060(?!\\)/g, '$1');
    if (target === 'SRT') text = withoutJoiners(text);
  }
  return { stats: { Track: chosen.codec_name || chosen.index, Language: chosen.tags?.language || '—' }, files: [download(basename(values.files[0].name) + '-' + (chosen.tags?.language || 'sub') + '.' + target.toLowerCase(), text, 'text/plain')] };
}, context); });
const coverName = count => count > 1 ? `${count} cover pictures` : 'the cover picture';
// Note about parts of the source that the output format cannot hold, after other notes.
const leftOut = (format, parts, notes = []) => {
  const note = [...notes, parts.some(Boolean) && notHeld(format, parts.filter(Boolean), ', ') + ' Choose MKV to keep everything.'].filter(Boolean).join(' ');
  return note ? { note } : {};
};
// The subtitle tracks of a video for an output in this format, as { inputs, subtitles, notes, drawn }: files inside the engine
// that belong behind input 0, for each track { map, args(track), stream }, sentences about tracks that are left out, and the
// names of those with pictures or drawings, which only MKV can hold. The times fit the part from `start` that is `seconds` long,
// or another speed.
async function keepSubtitles(job, info, format, { start = 0, seconds = Infinity, speed = 1 } = {}) {
  const inputs = [], subtitles = [], isMoved = start > 0 || seconds < Infinity || speed !== 1;
  // Rounded like the times in the file, so that a cue which only touches the part is not in it.
  const [from, until] = [Math.round(start * 1000), Math.round(seconds * 1000)];
  let drawn = 0, signs = 0, empty = 0, unread = 0;
  if (tracksOf(info).subtitle.length) await Promise.all([needSubtitleFiles(), needSubtitles()]);
  for (const stream of tracksOf(info).subtitle) {
    const codec = stream.codec_name, count = inputs.filter(value => value === '-i').length;
    const add = (map, codec, names = []) => subtitles.push({ map, stream, args: at => ['-c:s:' + at, codec, ...names, ...flagArgs('s:' + at, stream)] });
    if (drawnSubtitle(stream)) {
      if (format !== 'MKV') drawn++;
      else if (speed === 1) add('0:' + stream.index, 'copy');
      else {
        // The same file once more, with other times.
        inputs.push('-itsscale', String(1 / speed), '-i', job.names[0]);
        add(`${count + 1}:${stream.index}`, 'copy');
      }
      continue;
    }
    if (!/^(?:subrip|srt|webvtt|ass|ssa|mov_text|text)$/.test(codec)) { unread++; continue; }
    // Tracks that the engine would have to read as SRT or write as WebVTT come from a file of their own, and so do cues
    // with new times.
    const apart = isMoved || (format === 'WebM' ? codec !== 'webvtt' : format === 'MP4' ? /^(subrip|webvtt|ass)$/.test(codec) : codec === 'mov_text');
    let source = apart && await trackText(job, stream);
    const { cues, format: kind } = apart ? readSubtitles(source) : {};
    if (!cues?.length) { add('0:' + stream.index, subtitleCodec(format, stream)); continue; }
    if (isMoved) {
      if (!cues.some(cue => cue.end > from && cue.start - from < until)) { empty++; continue; }
      source = convertSubtitles(source, { target: kind, shift: -from, speed, until }).text;
    }
    const stored = await storeSubtitles(job, source, format, 'kept-' + subtitles.length);
    if (!stored) { signs++; continue; }
    // The output begins `start` later than its inputs.
    inputs.push(...(start ? ['-itsoffset', String(start)] : []), '-i', stored.file);
    add(count + 1 + ':0', stored.codec, namesOf(stream.tags, subtitles.length));
  }
  const notes = [empty && `Left out: ${plural(empty, 'subtitle track')} without a cue in this part.`, unread && `Left out: ${plural(unread, 'subtitle track')} in a format that cannot be read.`].filter(Boolean);
  return { inputs, subtitles, drawn: [drawn && plural(drawn, 'subtitle track') + ' stored as pictures', signs && plural(signs, 'subtitle track') + ' with drawings and no text'].filter(Boolean).join(', '), notes };
}
const subtitleFile = files('.srt,.vtt,.ass', false, 'Choose subtitle file', 'subs');
tools['subtitle-muxer'] = tool('Embed a subtitle file into a video as a selectable track.', [video, subtitleFile, videoFormat, encodingField], async (values, context) => { await Promise.all([needMedia(), needSubtitleFiles(), needSubtitles()]); return engineTask(values.files, async job => {
  const subtitle = requireFile(values.subs, 'subtitle file');
  const { format } = values, output = 'output.' + format.toLowerCase();
  const info = await job.probe();
  needTrack(info, 'video');
  const tracks = tracksOf(info);
  const { inputs, subtitles, drawn, notes } = await keepSubtitles(job, info, format), before = subtitles.length;
  const read = await readSubtitleFile(subtitle, values.encoding), source = read.text, added = await storeSubtitles(job, source, format, 'subs', subtitle.name);
  const signs = format !== 'MKV' && leaveOutDrawings(source, subtitle.name) !== source;
  if (!added) throw new Error(`This subtitle file holds only drawings and no text, which ${format} cannot hold. Choose MKV as the output format.`);
  inputs.push('-i', added.file);
  subtitles.push({ map: inputs.length / 2 + ':0', args: track => ['-c:s:' + track, added.codec, ...flagArgs('s:' + track)] });
  const covers = await coverArgs(job, info, format, { first: tracks.video.length, attached: info.streams.filter(stream => stream.codec_type === 'attachment').length });
  // AVI and MPEG program streams do not state the time of every picture, which MKV needs.
  const args = ['-fflags', '+genpts', '-i', job.names[0], ...inputs, ...tracks.video.flatMap(stream => ['-map', '0:' + stream.index]), ...tracks.audio.flatMap(stream => ['-map', '0:' + stream.index]), ...subtitles.flatMap(({ map }) => ['-map', map])];
  // Fonts and other attachments belong to styled subtitles.
  if (format === 'MKV') args.push('-map', '0:t?', '-c:t', 'copy');
  tracks.video.forEach((stream, track) => args.push(...(canCopy(format, stream) && orderKnown(info, stream) ? ['-c:v:' + track, 'copy', ...hevcMark(format, stream, track)] : ['-filter:v:' + track, `${keepColors(stream, format)},${evenSizeOf(stream)}`, ...pictureArgs(format, undefined, track)])));
  tracks.audio.forEach((stream, track) => args.push(...(canCopy(format, stream) ? ['-c:a:' + track, 'copy'] : audioArgs(format, { channels: stream.channels, layout: stream.channel_layout, track }))));
  tracks.audio.forEach((stream, track) => args.push(...flagArgs('a:' + track, stream)));
  subtitles.forEach((subtitle, track) => args.push(...subtitle.args(track)));
  const opened = openChapters(format, chaptersOf(info)), marks = opened.note ? await chapterArgs(job, opened.chapters, 1 + inputs.length / 2) : { inputs: [], args: [] };
  args.splice(args.indexOf('-map'), 0, ...marks.inputs);
  await job.exec([...args, ...tagArgs(info, 'video'), ...marks.args, ...covers.args, output], { seconds: await job.duration('video') });
  const bytes = await keepOff(job, output, await job.result(output, { video: true }), [...tracks.video, ...tracks.audio, ...subtitles.map(({ stream }) => stream)]);
  const count = tracksOf(await job.probe(output)).subtitle.length;
  if (count !== before + 1) throw new Error('The subtitle track could not be stored in this file. Choose MKV as the output format.');
  return { stats: { 'Subtitle tracks': count }, files: [download(basename(values.files[0].name) + '-subtitled.' + format.toLowerCase(), bytes, videoTypes[format])], ...leftOut(format, [drawn, signs && 'the drawings in the subtitle file', covers.lost && coverName(covers.lost)], [await job.brokenOff(undefined, output), ...notes, opened.note, encodingHint(read), ...subtitleNotes(source, subtitle.name, added.missing)]) };
}, context); });
tools['subtitle-burner'] = tool('Burn subtitles visibly into a video (re-encodes the picture).', [video, subtitleFile, videoFormat, encodingField], async (values, context) => { await Promise.all([needMedia(), needSubtitleFiles(), needSubtitles()]); return engineTask(values.files, async job => {
  const subtitle = requireFile(values.subs, 'subtitle file'), read = await readSubtitleFile(subtitle, values.encoding), source = read.text;
  const info = await job.probe();
  needTrack(info, 'video');
  const filters = [];
  for (const [i, picture] of tracksOf(info).video.entries()) filters.push(await burnSubtitles(job, subtitle, { ...pictureSize(picture), colors: colorsFor(values.format, colorsOf(picture)), name: 'cue' + i, encoding: values.encoding }));
  const { bytes, left, notes } = await filterVideo(job, (_, i) => filters[i], values.format, 'output.' + values.format.toLowerCase(), { subtitles: false });
  return { files: [download(basename(values.files[0].name) + '-subtitled.' + values.format.toLowerCase(), bytes, videoTypes[values.format])], ...leftOut(values.format, left, [...notes, encodingHint(read), ...subtitleNotes(source, subtitle.name)]) };
}, context); });
// A time as Chapter Editor takes it: 00:01:02, with thousandths when it is no whole second.
const clockTime = seconds => {
  const total = Math.max(0, Math.round(seconds * 1000)), two = value => String(Math.floor(value)).padStart(2, '0');
  return `${two(total / 3600000)}:${two(total / 60000 % 60)}:${two(total / 1000 % 60)}` + (total % 1000 ? '.' + String(total % 1000).padStart(3, '0') : '');
};
tools['chapter-editor'] = tool('Embed chapters into a media file, or list the chapters already inside.', [files('video/*,audio/*,.mkv,.mov,.m4a,.mp4', false, 'Choose media'), choice('mode', 'Mode', ['Embed chapters', 'List chapters']), text('chapters', 'Chapters as HH:MM:SS Title per line', '00:00:00 Intro\n00:02:30 Main part\n00:05:00 Outro')], async (values, context) => { await needMedia(); return engineTask(values.files, async job => {
  const name = job.names[0];
  if (values.mode === 'List chapters') {
    const { chapters = [], format } = await job.probe();
    if (!chapters.length) return { stats: { Chapters: 0 }, text: '', note: 'This file has no chapters.' };
    // A file that begins at a later time counts from there, as the new times of the other mode do.
    const rows = chapters.map(chapter => [clockTime(chapter.start_time - Math.max(0, Number(format.start_time) || 0)), chapter.tags?.title || '(untitled)']);
    return { stats: { Chapters: rows.length }, table: { headers: ['Start', 'Title'], rows }, text: rows.map(([at, title]) => `${at} ${title}`).join('\n') };
  }
  const points = (values.chapters || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const match = line.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\s+(?!\s)(.+)$/);
    if (!match) throw new Error(`Chapter line does not parse: "${line}". Use HH:MM:SS Title.`);
    const ms = ((Number(match[1] || 0) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000 + Number((match[4] || '0').padEnd(3, '0'));
    return { start: ms, title: match[5] };
  }).sort((a, b) => a.start - b.start);
  if (!points.length) throw new Error('Enter at least one chapter line.');
  const durationMs = Math.round(await job.duration() * 1000);
  const late = points.filter(point => point.start >= durationMs), kept = points.slice(0, points.length - late.length);
  const lengthText = `this file, which is ${precision(durationMs / 1000)} s long`;
  if (!kept.length) throw new Error(`Every chapter starts at or after the end of ${lengthText}. Change the times.`);
  const ext = extension(values.files[0]);
  const opened = openChapters(/^(?:mp4|m4[abrv]|mov)$/.test(ext) ? 'MP4' : ext, kept.map(({ start, title }, i) => ({ start: start / 1000, end: (kept[i + 1]?.start ?? durationMs) / 1000, tags: { title } })));
  const marks = await chapterArgs(job, opened.chapters);
  const output = 'chaptered.' + ext;
  const info = await job.probe(), { streams, format } = info;
  // MP4 and MOV keep chapter titles in a track of their own, which is written anew.
  const tracks = streams.filter(stream => !(/mp4/.test(format.format_name) && stream.codec_type === 'data' && stream.codec_tag_string === 'text'));
  const covers = tracksOf(info).cover;
  // MKV holds covers as attached files. Copied like a track they would become a video track of one picture.
  const attached = ext === 'mkv' || ext === 'mka' ? await coverArgs(job, info, 'MKV', { attached: tracks.filter(stream => stream.codec_type === 'attachment').length }) : { args: [], lost: 0 };
  const wanted = attached.args.length ? tracks.filter(stream => !covers.includes(stream)) : tracks;
  // Some formats refuse data tracks that they are read with, and Ogg refuses cover pictures.
  const played = wanted.filter(stream => stream.codec_type !== 'data');
  const choices = [wanted, played, played.filter(stream => !covers.includes(stream))].filter((list, i, all) => !i || list.length < all[i - 1].length);
  let stored;
  for (const [i, choice] of choices.entries()) {
    stored = choice;
    try {
      await job.exec(['-i', name, ...marks.inputs, ...stored.flatMap((stream, track) => ['-map', '0:' + stream.index, ...flagArgs(track, stream)]), '-map_metadata', '0', ...marks.args, '-c', 'copy', ...(/^(mp4|m4v|mov)$/.test(ext) ? stored.filter(stream => stream.codec_type === 'video').flatMap((stream, track) => hevcMark('MP4', stream, track)) : []), ...attached.args, output]);
      break;
    } catch (error) { if (job.signal?.aborted || i === choices.length - 1) throw error; }
  }
  const bytes = await keepOff(job, output, await job.result(output), stored);
  const count = (await job.probe(output)).chapters?.length || 0;
  if (count < opened.chapters.length) throw new Error(`${ext.toUpperCase()} files cannot hold chapters${count ? ` like these: only ${count} of ${opened.chapters.length} were stored` : ''}. Convert the file to M4A, MP3, Opus, MP4 or MKV first, then add the chapters.`);
  const lost = wanted.filter(stream => !stored.includes(stream)), data = lost.filter(stream => !covers.includes(stream)).length, pictures = lost.length - data + attached.lost;
  const left = [pictures && coverName(pictures), data && plural(data, 'data track')].filter(Boolean).join(', ');
  const note = [
    await job.brokenOff(undefined, output), opened.note.replace('MP4', ext.toUpperCase()),
    late.length && `Left out ${plural(late.length, 'chapter')} that start${late.length === 1 ? 's' : ''} at or after the end of ${lengthText}: ${late.map(point => point.title).join(', ')}.`,
    left && `Left out, because this file format cannot be written with it: ${left}.`,
  ].filter(Boolean).join(' ');
  return { stats: { Chapters: count }, files: [download(basename(values.files[0].name) + '-chaptered.' + ext, bytes, mediaType(ext, tracksOf(info).video.length))], ...(note ? { note } : {}) };
}, context); });
// Joins the subtitles of all clips: the first tracks of the clips to one track, the second ones to another, and so on.
// Clips without subtitles, or with a track that has no cues, leave a gap. Returns a file inside the engine for each
// joined track.
async function joinSubtitles(job, clips, format) {
  await Promise.all([needSubtitleFiles(), needSubtitles()]);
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
        let text = await trackText(job, { index: 0, codec_name: part.codec }, part.name);
        if (part.codec === 'webvtt') text = convertSubtitles(text, { name: '.vtt', target: 'SRT' }).text;
        if (codec === 'subrip') await job.ffmpeg.writeFile('plain.srt', new TextEncoder().encode(engineText(text)), { signal: job.signal });
        const from = codec === 'ass' ? await plainTrack(job, text, 'ASS') : 'plain.srt';
        part.name = 'converted-' + part.name;
        await job.exec(['-y', '-i', from, '-c', codec, part.name]);
      }
      const list = parts.map(({ name, start, end }, i) => `file ${name}\nduration ${(parts[i + 1]?.start ?? at) - start}\n${end < Infinity ? `outpoint ${end}\n` : ''}`);
      await job.ffmpeg.writeFile('subtitles.txt', 'ffconcat version 1.0\n' + list.join(''), { signal: job.signal });
      // Styled cues are numbered from 0 in each clip, and players skip a number they have seen. An ASS file numbers them anew.
      const styled = codec === 'ass', name = `subtitles-${track}.` + (styled ? 'ass' : 'mkv');
      await job.exec(['-itsoffset', String(parts[0].start), '-f', 'concat', '-safe', '0', '-i', 'subtitles.txt', '-map', '0:0', '-c', 'copy', ...(styled ? ['-ignore_readorder', '1'] : []), name]);
      // The engine reports success even when it could not open one of the parts.
      if ((await job.cueTimes(name)).length !== parts.reduce((total, part) => total + part.cues, 0)) throw new Error('Cues are missing.');
      const { stream } = parts[0];
      if (format === 'MKV') joined.push({ name, codec: 'copy', stream });
      else {
        const stored = await storeSubtitles(job, await trackText(job, { index: 0, codec_name: codec }, name), format, 'joined-' + track);
        if (stored) joined.push({ name: stored.file, codec: stored.codec, stream }); else lost++;
      }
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
// Seconds from the start of a file to the end of its picture and sound, or of one of them. A stated track length does not include the time
// before a track that starts late.
async function playedSeconds(job, name, kinds = ['video', 'audio']) {
  const info = await job.probe(name), tracks = tracksOf(info), ends = [];
  for (const kind of kinds) {
    const [stream] = tracks[kind];
    if (stream) ends.push(await job.duration(kind, name) + (stream.duration > 0 ? Math.max(0, stream.start_time - info.format.start_time) || 0 : 0));
  }
  return Math.max(...ends);
}
tools['video-joiner'] = tool('Concatenate video clips in order (stream copy when compatible, re-encode otherwise).', [{ ...video, multiple: true, label: 'Choose videos in order' }, videoFormat], async (values, context) => { await needMedia(); return engineTask(values.files, async job => {
  const clips = [];
  for (const [i, name] of job.names.entries()) {
    const info = await job.probe(name), tracks = tracksOf(info);
    if (!tracks.video.length) throw new Error(`"${values.files[i].name}" has no video track.`);
    clips.push({ name, info, title: basename(values.files[i].name), picture: tracks.video[0], sound: tracks.audio[0], seconds: await playedSeconds(job, name) });
  }
  const seconds = clips.reduce((total, clip) => total + clip.seconds, 0);
  const output = 'joined.' + values.format.toLowerCase();
  const { picture: first } = clips[0], sound = clips.some(clip => clip.sound);
  const subtitles = await joinSubtitles(job, clips, values.format);
  const { chapters, note: opened } = openChapters(values.format, joinChapters(clips));
  // The joined subtitle tracks are read as further inputs after the clips, and the chapters behind them.
  const inputs = subtitles.joined.flatMap(({ name }) => ['-i', name]);
  const subtitleArgs = first => subtitles.joined.flatMap(({ codec, stream }, track) => ['-map', `${first + track}:0`, '-c:s:' + track, codec, ...namesOf(stream.tags, track), ...flagArgs('s:' + track, stream)]);
  const marks = first => chapterArgs(job, chapters, first + subtitles.joined.length), copied = await marks(1), encoded = await marks(clips.length);
  const fits = clips.every(({ info, picture, sound }) => joinKey(info) === joinKey(clips[0].info) && orderKnown(info, picture) && [picture, sound].every(stream => !stream || canCopy(values.format, stream)));
  let bytes, method;
  if (fits) {
    try {
      // A subtitle can last longer than picture and sound. The next clip starts where those end.
      const list = clips.map(({ name, info, seconds }) => `file '${name}'\n` + (tracksOf(info).subtitle.length ? `duration ${seconds}\n` : ''));
      await job.ffmpeg.writeFile('concat.txt', list.join(''), { signal: job.signal });
      // The list does not pass on the tags of the first clip, so that one is read once more for them.
      const extra = [...inputs, ...copied.inputs, '-i', clips[0].name], tags = tagArgs(clips[0].info, 'video', extra.length / 2);
      await job.exec(['-f', 'concat', '-safe', '0', '-i', 'concat.txt', ...extra, '-map', '0:' + first.index, ...(sound ? ['-map', '0:' + clips[0].sound.index] : []), '-c', 'copy', ...hevcMark(values.format, first), ...subtitleArgs(1), ...(tags.length ? tags : ['-map_metadata', String(extra.length / 2)]), ...copied.args, output], { seconds });
      if (Math.abs(await playedSeconds(job, output) - seconds) <= .1 * clips.length) bytes = await job.result(output, { video: true, audio: sound });
      method = 'Copied without re-encoding';
    } catch (error) { if (job.signal?.aborted) throw error; }
  }
  if (!bytes) {
    // Everything follows the size of the first clip and the highest frame rate.
    const shown = playedSize(first), [width, height] = [shown.width, shown.height].map(value => Math.max(2, Math.ceil(value / 2) * 2));
    const rate = Math.min(60, Math.max(...clips.map(clip => frameRate(clip.picture)))), colors = colorsFor(values.format, sharedColors(clips.map(({ picture }) => picture)));
    const parts = clips.flatMap((clip, i) => [
      `[${i}:${clip.picture.index}]${intoColors(clip.picture, colors).join(',')},scale='if(gt(sar,0),iw*sar,iw)':ih,scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${rate}:start_time=0,format=yuv420p[v${i}]`,
      ...(!sound ? [] : [clip.sound ? `[${i}:${clip.sound.index}]aresample=48000:async=1:first_pts=0,${stereoFilter(clip.sound)}[a${i}]` : `anullsrc=r=48000:cl=stereo,atrim=duration=${clip.seconds}[a${i}]`]),
    ]);
    const join = clips.map((_, i) => `[v${i}]` + (sound ? `[a${i}]` : '')).join('') + `concat=n=${clips.length}:v=1:a=${sound ? 1 : 0}[v]` + (sound ? '[a]' : '');
    await job.exec([...job.names.flatMap(name => ['-i', name]), ...inputs, ...encoded.inputs, '-filter_complex', [...parts, join].join(';'), '-map', '[v]', ...(sound ? ['-map', '[a]'] : []), ...videoArgs(values.format, { audio: sound ? [{}] : [] }), ...subtitleArgs(clips.length), ...tagArgs(clips[0].info, 'video'), ...encoded.args, output], { seconds });
    bytes = await job.result(output, { video: true, audio: sound });
    method = `Re-encoded at ${width} × ${height}`;
  }
  bytes = await keepOff(job, output, bytes, [first, ...(sound ? [undefined] : []), ...subtitles.joined.map(({ stream }) => stream)]);
  const short = [];
  for (const name of job.names) short.push(await job.brokenOff(name));
  const further = clips.some(({ info }) => { const { video, audio } = tracksOf(info); return video.length > 1 || audio.length > 1; });
  const note = [
    ...short, opened,
    subtitles.lost && `Left out: ${subtitles.lost} subtitle track${subtitles.lost > 1 ? 's' : ''} that ${values.format === 'MKV' ? 'could not be joined' : `${values.format} cannot hold`}.`,
    further && 'Only the first video and the first sound track of each clip are joined.',
  ].filter(Boolean).join(' ');
  return { stats: { Clips: clips.length, Method: method, ...(subtitles.joined.length ? { 'Subtitle tracks': subtitles.joined.length } : {}) }, files: [download(basename(values.files[0].name) + '-joined.' + values.format.toLowerCase(), bytes, videoTypes[values.format])], ...(note ? { note } : {}) };
}, context); });
tools['video-compare'] = tool('Place two videos side by side or stacked for comparison.', [video, { ...video, id: 'other', label: 'Choose second video' }, choice('layout', 'Layout', ['Side by side', 'Stacked']), videoFormat], async (values, context) => { await needMedia(); return engineTask([requireFile(values.files, 'media file'), requireFile(values.other, 'second video')], async job => {
  const infos = [];
  for (const name of job.names) infos.push(await job.probe(name));
  const pictures = infos.map(info => needTrack(info, 'video'));
  const sizes = pictures.map(playedSize), even = value => Math.max(2, Math.round(value / 2) * 2);
  const output = 'compared.' + values.format.toLowerCase();
  const stacked = values.layout === 'Stacked';
  // Both follow the smaller of the two, so nothing is enlarged.
  const side = Math.max(2, Math.floor(Math.min(...sizes.map(size => stacked ? size.width : size.height)) / 2) * 2);
  // With two frame rates the engine would repeat frames thousands of times per second.
  const rate = Math.min(60, Math.max(...pictures.map(frameRate)));
  const colors = colorsFor(values.format, sharedColors(pictures));
  const parts = pictures.map((picture, i) => `[${i}:${picture.index}]${intoColors(picture, colors).join(',')},scale=${stacked ? `${side}:${even(side * sizes[i].height / sizes[i].width)}` : `${even(side * sizes[i].width / sizes[i].height)}:${side}`},setsar=1,fps=${rate},format=yuv420p[p${i}]`);
  const sound = tracksOf(infos[0]).audio;
  // The shorter picture stands still at its end until the longer one is over. The sound does not change the length.
  const seconds = Math.max(await playedSeconds(job, job.names[0], ['video']), await playedSeconds(job, job.names[1], ['video']));
  await job.exec(['-i', job.names[0], '-i', job.names[1], '-filter_complex', [...parts, `[p0][p1]${stacked ? 'vstack' : 'hstack'}=inputs=2,${statement(colors)}[v]`].join(';'), '-map', '[v]', ...sound.flatMap((stream, track) => ['-map', '0:' + stream.index, ...flagArgs('a:' + track, stream)]), ...tagArgs(infos[0], 'video'), ...videoArgs(values.format, { audio: sound }), '-t', String(seconds), output], { seconds });
  const short = [];
  for (const name of job.names) short.push(await job.brokenOff(name));
  const lost = [tracksOf(infos[1]).audio.length && 'the sound of the second video', infos.some(info => tracksOf(info).subtitle.length) && 'the subtitles'].filter(Boolean);
  const note = [...short, lost.length && `Left out: ${lost.join(' and ')}.`].filter(Boolean).join(' ');
  return { files: [download(basename(values.files[0].name) + '-compare.' + values.format.toLowerCase(), await job.result(output, { video: true }), videoTypes[values.format])], ...(note ? { note } : {}) };
}, context); });
tools['filmstrip-sheet'] = tool('Sample frames evenly over the whole video and tile them into one contact sheet.', [video, integer('frames', 'Frames to sample', 12, 1, 96), integer('columns', 'Columns', 4, 1, 12)], async (values, context) => { await needMedia(); return engineTask(values.files, async job => {
  const picture = needTrack(await job.probe(), 'video');
  const duration = await job.duration('video');
  const count = Math.min(Number(values.frames), 96);
  const columns = Math.min(Number(values.columns), 12);
  await job.exec(['-i', job.names[0], '-vf', pictureColors(picture, `fps=1/${duration / count},${squarePixels}`), '-frames:v', String(count), 'frame-%04d.png']);
  const frameList = (await job.ffmpeg.listDir('/')).filter(entry => /^frame-\d+\.png$/.test(entry.name)).sort((a, b) => a.name.localeCompare(b.name));
  if (!frameList.length) throw new Error('No frames could be extracted from this video.');
  // Every picture is shown whole, 316 pixels on its longer side if they fit, with a gap of 4 pixels.
  let canvas, ctx, width, height;
  for (const [index, entry] of frameList.entries()) {
    const bytes = await job.ffmpeg.readFile(entry.name);
    const frameFile = new File([bytes], entry.name, { type: 'image/png' });
    const image = await imageOf(frameFile);
    try {
      if (!canvas) {
        ({ width, height } = cellSize(image, 316 / Math.max(image.width, image.height), count, columns, 4, 16));
        canvas = canvasOf(columns * (width + 4) + 16, Math.ceil(count / columns) * (height + 4) + 16);
        ctx = canvas.getContext('2d');
        ctx.fillStyle = '#101512'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      drawSmooth(ctx, image, 8 + index % columns * (width + 4), 8 + Math.floor(index / columns) * (height + 4), width, height);
    } finally { image.close?.(); }
  }
  const blob = await imageBlob(canvas, 'PNG', 90), note = frameList.length < count && await job.brokenOff();
  return { canvas, stats: { Frames: frameList.length, Duration: Math.round(duration) + ' s' }, files: [download(basename(values.files[0].name) + '-filmstrip.png', blob, 'image/png')], ...(note ? { note } : {}) };
}, context); });
tools['scene-detector'] = tool('List timestamps where the picture cuts (scene changes).', [video, dec('threshold', 'Scene threshold (0-1)', 0.4, 0.01, 1)], async (values, context) => { await needMedia(); return engineTask(values.files, async job => {
  needTrack(await job.probe(), 'video');
  const times = [];
  await listen(job, line => {
    const match = line.match(/pts_time:([\d.]+)/);
    if (match && line.includes('showinfo')) times.push(Number(match[1]));
  }, () => job.exec(['-i', job.names[0], '-vf', `select='gt(scene\\,${values.threshold})',showinfo`, '-f', 'null', '-']));
  const unique = [...new Set(times.map(time => Math.round(time * 1000) / 1000))].sort((a, b) => a - b);
  const rows = unique.map((time, index) => [index + 1, time, clockTime(time)]), broken = await job.brokenOff();
  // A sentence in place of the list would go to the next tool as if it were one.
  if (!rows.length) return { stats: { 'Scene changes': 0 }, text: '', note: ['No scene changes passed the threshold. Lower it to detect softer cuts.', broken].filter(Boolean).join(' ') };
  const text = rows.map(row => row[2] + '  (' + row[1] + 's)').join('\n') + '\n';
  return { stats: { 'Scene changes': unique.length }, table: { headers: ['#', 'Seconds', 'Time'], rows }, text, files: [download(basename(values.files[0].name) + '-scenes.txt', text, 'text/plain')], ...(broken ? { note: broken } : {}) };
}, context); });
tools['loudness-analyzer'] = tool('Measure integrated loudness (LUFS), true peak, and loudness range without changing audio.', [audio, dec('target', 'Reference target (LUFS)', -16, -70, -5)], async (values, context) => { await needMedia(); return engineTask(values.files, async job => {
  needTrack(await job.probe(), 'audio');
  const seconds = await job.duration('audio'), { other, integrated, gate, range, measured, level, peak } = await measureLoudness(job, values.target, seconds);
  // The other values of loudnorm follow from its own loudness and would be wrong as well.
  const shown = other ? { input_i: integrated, input_tp: measured.input_tp, input_lra: range, input_thresh: gate } : measured;
  // Sound below -70 LUFS does not count, so there is nothing to bring to the target.
  const silent = !(level > -70), gain = Math.round((values.target - level) * 100) / 100;
  const note = silent && seconds < SHORTEST_LOUDNESS ? tooShort(seconds) + ' So no gain is shown.' : silent ? 'This recording is silent or too quiet to measure, so no gain is shown.'
    : peak + gain > 0 ? `With this gain the true peak would reach +${(peak + gain).toFixed(1)} dBTP, which distorts. Use Normalize Audio, which keeps peaks below the limit, or choose a lower target.` : '';
  return { stats: { 'Integrated loudness (LUFS)': silent ? '—' : integrated, 'True peak (dBTP)': Number.isFinite(peak) ? measured.input_tp : '—', 'Loudness range (LU)': range, 'Gating threshold (LUFS)': gate, 'Gain to apply (dB)': silent ? '—' : gain }, text: JSON.stringify(shown, null, 2), ...(note ? { note } : {}) };
}, context); });
tools['vocal-remover'] = tool('Reduce vocals with a mid-side channel subtraction (works best on centered mixes).', [audio, audioFormat], async (values, context) => { await needMedia(); return engineTask(values.files, async job => {
  if (needTrack(await job.probe(), 'audio').channels < 2) throw new Error('This recording is mono. Removing vocals compares the left and right channels, so a stereo mix is needed.');
  const output = 'no-vocals.' + values.format.toLowerCase();
  const { bytes, note } = await encodeSound(job, values.format, output, { args: { channels: 2, layout: 'stereo', filter: 'pan=stereo|c0=0.5*c0-0.5*c1|c1=0.5*c0-0.5*c1' }, seconds: await job.duration('audio') });
  return { files: [download(basename(values.files[0].name) + '-no-vocals.' + values.format.toLowerCase(), bytes, audioTypes[values.format])], note: ['Centered vocals cancel out; bass and kick usually sit in the center too and will thin out.', note].filter(Boolean).join(' ') };
}, context); });
// Encodes a whole video, or the part from `start` that is `duration` long, with all its tracks, cover pictures and chapters.
// `filter` returns the picture filter for a video track and its number, and `speed` is the one that this filter gives the
// picture, for sound, subtitles and chapters. `wanted` can refuse further video tracks. Returns the bytes, in `left` what the
// format cannot hold and in `notes` what else is missing.
async function filterVideo(job, filter, format, output, { start = 0, duration = 0, speed = 1, quality, mute = false, subtitles: keep = true, wanted = () => true, seconds } = {}) {
  const info = await job.probe();
  needTrack(info, 'video');
  const tracks = tracksOf(info), pictures = tracks.video.filter(wanted), sound = mute ? [] : tracks.audio, others = tracks.video.length - pictures.length;
  // Fonts and other attachments belong to styled subtitles.
  const attached = keep && format === 'MKV' ? info.streams.filter(stream => stream.codec_type === 'attachment') : [];
  const covers = await coverArgs(job, info, format, { first: pictures.length, attached: attached.length, start });
  const { inputs, subtitles, drawn, notes } = keep ? await keepSubtitles(job, info, format, { start, seconds: duration || (start && seconds) || Infinity, speed }) : { inputs: [], subtitles: [], notes: [] };
  const count = args => args.filter(value => value === '-i').length, first = count(covers.inputs), chapters = chaptersOf(info);
  const opened = openChapters(format, moveChapters(chapters, time => time / speed), start, duration || undefined);
  const marks = chapters.length && (speed !== 1 || opened.note) ? await chapterArgs(job, opened.chapters, 1 + first + count(inputs)) : { inputs: [], args: [] };
  const args = [...pictures, ...sound].flatMap((stream, track) => ['-map', '0:' + stream.index, ...flagArgs(track, stream)]);
  pictures.forEach((stream, i) => args.push('-filter:v:' + i, [keepColors(stream, format), filter(stream, i), evenSizeOf(stream)].filter(Boolean).join(',')));
  if (speed !== 1) args.push('-fps_mode', 'vfr', '-enc_time_base', '1:1000');
  // Subtitles are read from files that stand behind those with the covers.
  for (const [track, subtitle] of subtitles.entries()) args.push('-map', subtitle.map.replace(/^[1-9]\d*/, input => Number(input) + first), ...subtitle.args(track));
  if (attached.length) args.push('-map', '0:t', '-c:t', 'copy');
  await job.exec(['-i', job.names[0], ...covers.inputs, ...inputs, ...marks.inputs, ...timeline({ start, duration }), ...args, ...tagArgs(info, 'video'), ...marks.args, ...videoArgs(format, { quality, audio: sound, soundFilter: speed === 1 ? '' : tempoFilter(speed) }), ...covers.args, output], { seconds: seconds || (await job.duration('video')) / speed });
  const bytes = await keepOff(job, output, await job.result(output, { video: true }), [...pictures, ...sound, ...subtitles.map(({ stream }) => stream)]);
  return {
    bytes,
    left: [drawn, covers.lost && coverName(covers.lost)],
    notes: [
      await job.brokenOff(undefined, output, duration || seconds || (speed === 1 ? undefined : (await job.duration()) / speed)), opened.note,
      others && `Left out: ${plural(others, 'further video track')}, because the crop area goes past the edge there.`,
      ...notes,
      !keep && tracks.subtitle.length && `Left out: ${plural(tracks.subtitle.length, 'subtitle track')} that this video already had, so that no text is shown twice.`,
    ].filter(Boolean),
  };
}
for (const [id, description, filterOf] of [
  ['deinterlace-tool', 'Remove interlacing from archived video (yadif).', () => 'yadif=1'],
  ['video-enhance', 'Denoise and sharpen video with named presets.', preset => ({ Denoise: 'hqdn3d=4:3:6:4', Sharpen: 'unsharp=5:5:0.8:3:3:0.5', 'Denoise and sharpen': 'hqdn3d=4:3:6:4,unsharp=5:5:0.8:3:3:0.5' })[preset]]
]) {
  const fields = [video, videoFormat];
  if (id === 'video-enhance') fields.splice(1, 0, choice('preset', 'Preset', ['Denoise', 'Sharpen', 'Denoise and sharpen']));
  tools[id] = tool(description, fields, async (values, context) => { await needMedia(); return engineTask(values.files, async job => {
    const output = 'enhanced.' + values.format.toLowerCase();
    const { bytes, left, notes } = await filterVideo(job, () => filterOf(values.preset), values.format, output);
    return { files: [download(basename(values.files[0].name) + '-enhanced.' + values.format.toLowerCase(), bytes, videoTypes[values.format])], ...leftOut(values.format, left, notes) };
  }, context); });
}
tools['video-to-webp'] = tool('Convert a video clip to a looping animated WebP.', [video, dec('fps', 'Frames per second', 12, 1, 30), integer('width', 'Width (px)', 480, 16, 1920), integer('quality', 'Quality (0-100)', 80, 1, 100)], async (values, context) => { await needMedia(); return engineTask(values.files, async job => {
  const picture = needTrack(await job.probe(), 'video');
  await job.exec(['-i', job.names[0], '-vf', pictureColors(picture, `fps=${values.fps},${squarePixels},scale=${values.width}:-2`, { formats: 'bgra' }), '-c:v', 'libwebp', '-quality', String(values.quality), '-loop', '0', 'output.webp']);
  const bytes = await job.result('output.webp');
  const note = await job.brokenOff();
  return { files: [download(basename(values.files[0].name) + '.webp', bytes, 'image/webp')], ...(note ? { note } : {}) };
}, context); });
// Pictures that the media engine opens and browsers do not.
const RARE = /^(?:TGA|JP2|J2K|J2C|JPC|JPX|PCX|P[ABGNPF]M|PGMYUV|EXR|DDS|QOI|SGI|RGB|BW|RAS|SUN|XBM|XPM|XWD|DPX|HDR)$/;
// A picture that pictureOf() does not open. Photoshop files have a reader of their own, and the media engine knows
// TGA, JPEG 2000, PCX, PPM, EXR, DDS, QOI and more kinds of TIFF. It returns the middle square, `side` pixels wide.
async function rarePicture(job, file, side, refusal) {
  await needPsd();
  if (await contentFormat(file) === 'PSD') {
    try {
      const { width, height, layers, merged, notes, depth } = await readPsdFile(await bytesOf(file), { need: 'picture' });
      if (notes.nothing || notes.incomplete) throw new Error(psdNotes({ notes, depth }).join(' '));
      return await createImageBitmap(new ImageData((merged || flattenLayers(layers, width, height)).data, width, height));
    } catch (error) { refusal = error; }
  }
  try {
    // Without -loop, which would try a file that cannot be read again and again without end.
    await job.exec(['-i', job.names[0], '-frames:v', '1', '-vf', `crop='min(iw,ih)':'min(iw,ih)',scale=${side}:${side}`, '-pix_fmt', 'rgba', 'square.png']);
    return await imageOf(new Blob([await job.ffmpeg.readFile('square.png', undefined, { signal: job.signal })], { type: 'image/png' }));
  } catch (error) {
    if (job.signal?.aborted || isMissingPart(error)) throw error;
    // The refusal of pictureOf() names these formats as ones that never open.
    const kind = pictureFormat(file);
    throw RARE.test(kind) && / files cannot be opened here/.test(refusal.message) ? new Error(`This ${kind} file could not be read. It may be damaged.`) : refusal;
  }
}
tools['sticker-maker'] = tool('Turn a short clip or still image into a square sticker (WebP or GIF).', [files('video/*,.mkv,.mov,.avi,.m4v,image/*,.heic,.heif', false, 'Choose video or image'), choice('format', 'Sticker format', ['WebP', 'GIF']), dec('seconds', 'Duration from stills/clips (s)', 3, 0.5, 15)], async (values, context) => { await Promise.all([needMedia(), needPictures(), needGif()]); return engineTask(values.files, async job => {
  const file = values.files[0], output = values.format === 'WebP' ? 'sticker.webp' : 'sticker.gif';
  const kind = await contentFormat(file);
  // Browsers have no type for some pictures. The engine opens those as "image2" or, for example, "pam_pipe".
  const still = kind === 'GIF' ? !(Number((await job.probe()).streams[0].nb_frames) > 1) : kind || isPicture(file) || /^image2$|_pipe$/.test((await job.probe()).format.format_name);
  let input = ['-i', job.names[0]], gray = false, clear = 0, soft = false, note;
  // Writes the middle square of a picture into the engine and finds out whether all of them are gray and which parts are clear.
  const canvas = canvasOf(512, 512), ctx = canvas.getContext('2d', { willReadFrequently: true });
  let faintest = 255, strongest = 0, colored = false;
  const addSquare = async (picture, name) => {
    const scale = Math.max(512 / picture.width, 512 / picture.height);
    ctx.clearRect(0, 0, 512, 512);
    drawSmooth(ctx, picture, (512 - picture.width * scale) / 2, (512 - picture.height * scale) / 2, picture.width * scale, picture.height * scale);
    // Reading pixels back can move a value by one step, and Safari mixes a gray picture of 16 bits from colors that are up to
    // three steps apart. So gray does not mean exactly equal here.
    const { data } = ctx.getImageData(0, 0, 512, 512);
    for (let i = 0; i < data.length; i += 4) {
      faintest = Math.min(faintest, data[i + 3]);
      strongest = Math.max(strongest, data[i + 3]);
      if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 4) colored = true;
    }
    gray = !colored;
    // A GIF pixel is either solid or clear. Measured by the strongest one, a faint watermark does not vanish.
    const half = Math.ceil(strongest / 2);
    clear = faintest < half ? half : 0;
    if (clear && kind !== 'GIF') soft ||= softShare(data) > .03;
    await job.ffmpeg.writeFile(name, await bytesOf(await imageBlob(canvas)), { signal: job.signal });
  };
  if (still) {
    // The browser reads more kinds of pictures than the media engine, and turns photos upright.
    const picture = await pictureOf(file, { side: 512 }).catch(refusal => rarePicture(job, file, 512, refusal));
    try { await addSquare(picture, 'still.png'); } finally { picture.close?.(); }
    input = ['-loop', '1', '-t', String(values.seconds), '-i', 'still.png'];
    if (await isAnimated(file)) note = `Only the first picture of this animated ${kind} was used. Stickers keep the movement of GIF files and videos.`;
  } else if (kind === 'GIF') {
    // The engine paints transparent parts of a moving GIF in the background color of the file. So the pictures of a GIF with
    // such parts are read here, as many as are shown.
    const { width, height, frames, pictures } = readGif(await bytesOf(file));
    let shown = 0, some = false;
    for (let time = 0; shown < frames.length && time < values.seconds * 1000; shown++) time += frames[shown].delay;
    let left = shown;
    for (const data of pictures()) if ((some = hasClearPixels(data)) || !--left) break;
    if (some) {
      const whole = canvasOf(width, height), list = ['ffconcat version 1.0'];
      let i = 0;
      for (const data of pictures()) {
        whole.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
        await addSquare(whole, `moving-${i}.png`);
        list.push(`file moving-${i}.png`, `duration ${frames[i].delay / 1000}`);
        job.progress(`Reading picture ${i + 1} of ${shown}…`);
        if (++i === shown) break;
      }
      // The list ignores the duration of its last picture unless one more follows.
      await job.ffmpeg.writeFile('moving.txt', [...list, `file moving-${i - 1}.png`].join('\n'), { signal: job.signal });
      input = ['-f', 'concat', '-safe', '0', '-i', 'moving.txt'];
    }
  }
  const gif = values.format === 'GIF';
  if (gif && soft) note = [note, 'GIF pixels are either solid or clear, so soft edges and shadows became hard. Choose WebP to keep them.'].filter(Boolean).join(' ');
  // By itself the engine uses a fixed colour palette for GIF, which has few grays and nothing transparent. It stores
  // every frame with transparent parts in full, so a still picture gets only two, each shown for half of the time.
  const palette = gif && clear ? `,split[a][b];[a]${still ? 'trim=end_frame=1,' : ''}palettegen[p];[b][p]paletteuse=alpha_threshold=${clear}` : '';
  // The plain WebP encoder lays every picture over the one before. Soft shadows then get darker each time, and what moves
  // in a clip with transparent parts leaves a trail.
  const seeThrough = faintest < 255 || (!still && kind !== 'GIF' && (await job.probe()).streams.some(({ pix_fmt }) => /^(yuva|ya|gbrap|rgba|bgra|argb|abgr)/.test(pix_fmt)));
  const square = `fps=${palette && still ? 2 / values.seconds : 12},${squarePixels},scale=512:512:force_original_aspect_ratio=increase,crop=512:512`;
  const codecArgs = gif ? ['-gifflags', '-transdiff', ...(gray && !clear ? ['-pix_fmt', 'gray'] : [])] : ['-c:v', seeThrough ? 'libwebp_anim' : 'libwebp', '-quality', '80', '-loop', '0'];
  await job.exec([...input, '-t', String(values.seconds), '-vf', (still || kind === 'GIF' ? square : pictureColors(needTrack(await job.probe(), 'video'), square, gif ? {} : { formats: 'bgra' })) + palette, ...codecArgs, output]);
  const bytes = await job.result(output, { video: true, empty: 'This clip is too short for a sticker.' });
  return { files: [download(basename(file.name) + '-sticker.' + values.format.toLowerCase(), bytes, values.format === 'WebP' ? 'image/webp' : 'image/gif')], ...(note ? { note } : {}) };
}, context); });
tools['ringtone-maker'] = tool('Cut a ringtone-length clip with fade in and out.', [audio, dec('start', 'Start (seconds)', 0), dec('duration', 'Length (seconds)', 30, 1, 120), dec('fade', 'Fade (seconds)', 2, 0, 10), choice('format', 'Output format', ['MP3', 'M4A', 'OGG'])], async (values, context) => { await Promise.all([needMedia(), needSound()]); return engineTask(values.files, async job => {
  needTrack(await job.probe(), 'audio');
  const start = Number(values.start), length = Math.min(Number(values.duration), await lengthFrom(job, start, 'audio'));
  const { bytes, note } = await encodeSound(job, values.format, 'ringtone.' + values.format.toLowerCase(), {
    before: ['-ss', String(start), '-t', String(length)], args: { filter: fades(Number(values.fade), Number(values.fade), length) }, time: () => time => time - start, seconds: length,
  });
  return { stats: { Length: Math.round(length * 10) / 10 + ' s' }, files: [download(basename(values.files[0].name) + '-ringtone.' + values.format.toLowerCase(), bytes, audioTypes[values.format])], ...(note ? { note } : {}) };
}, context); });
tools['hls-ladder'] = tool('Encode an adaptive HLS ladder (720p, 480p, 360p) as a ZIP of playlists and segments, without versions larger than the video.', [video, choice('ladder', 'Ladder', ['720p + 480p + 360p', '720p only', '480p + 360p'])], async (values, context) => { await Promise.all([needMedia(), needSubtitleFiles()]); return engineTask(values.files, async job => {
  const { ffmpeg, exec, probe, names, signal, progress } = job;
  const wanted = { '720p + 480p + 360p': [720, 480, 360], '720p only': [720], '480p + 360p': [480, 360] }[values.ladder];
  const items = [], variants = [];
  const info = await probe();
  const picture = needTrack(info, 'video'), sound = tracksOf(info).audio.slice(0, 1), seconds = await job.duration('video');
  // A larger version would hold no more detail. The size of the video itself stands in for those that are left out, unless
  // the next smaller one comes close to it.
  const own = Math.max(2, Math.floor(pictureSize(picture).height / 2) * 2), heights = wanted.filter(height => height <= own);
  if (heights.length < wanted.length && !(heights[0] >= own * .9)) heights.unshift(own);
  let segments = 0, subtitle, cues;
  for (const stream of tracksOf(info).subtitle.filter(stream => !drawnSubtitle(stream))) {
    const source = stream.codec_name !== 'webvtt' && await trackText(job, stream);
    if (source && onlyDrawings(source)) continue;
    subtitle = stream;
    if (source && readSubtitles(source).cues.length) cues = (await storeSubtitles(job, source, 'WebM', 'cues')).file;
    break;
  }
  for (const height of heights) {
    progress(`Encoding ${height}p variant…`);
    const folder = `hls${height}/`;
    await ffmpeg.createDir(`hls${height}`, { signal }).catch(() => {});
    // Every version is cut at the same times, so that a player can change between them.
    await exec(['-i', names[0], ...(cues ? ['-i', cues] : []), '-map', '0:' + picture.index, ...(sound.length ? ['-map', '0:a:0'] : []), ...(subtitle ? ['-map', cues ? '1:0' : '0:' + subtitle.index, '-c:s', cues ? 'copy' : subtitleCodec('WebM', subtitle)] : []), '-vf', `${keepColors(picture, 'MKV')},scale=-2:${height},${samePixels(picture)}`, ...videoArgs('MKV', { audio: sound }), '-force_key_frames', 'expr:gte(t,n_forced*6)', '-hls_time', '6', '-hls_list_size', '0', folder + 'index.m3u8'], { seconds });
    const sizes = new Map();
    let codec = '';
    for (const entry of await ffmpeg.listDir(`hls${height}`, { signal })) {
      if (entry.isDir) continue;
      progress(`Packing ${height}p segment ${entry.name}…`);
      let bytes = await ffmpeg.readFile(folder + entry.name, undefined, { signal });
      sizes.set(entry.name, bytes.length);
      if (entry.name === 'index0.ts') codec = h264Name(bytes);
      // The media engine begins the clock of picture and sound at 1.4 s (126,000 ticks) but that of the subtitles at 0.
      if (entry.name.endsWith('.vtt')) bytes = new TextDecoder().decode(bytes).replace(/^WEBVTT[^\n]*/, '$&\nX-TIMESTAMP-MAP=MPEGTS:126000,LOCAL:00:00:00.000');
      items.push({ name: `${height}/${entry.name}`, blob: new Blob([bytes]) });
    }
    const playlist = await ffmpeg.readFile(folder + 'index.m3u8', 'utf8', { signal });
    const cut = [...playlist.matchAll(/^#EXTINF:([\d.]+)(?![\d.]).*\n(\S+)/gm)].map(([, seconds, name]) => ({ seconds: Number(seconds), bytes: sizes.get(name) }));
    segments += cut.length;
    variants.push({ folder: height, codecs: [codec, sound.length && 'mp4a.40.2'].filter(Boolean).join(','), ...pictureSize(needTrack(await probe(folder + 'index0.ts'), 'video')), ...segmentRates(cut, Number(playlist.match(/#EXT-X-TARGETDURATION:(\d+)/)[1])) });
  }
  const plain = value => value.replace(/["\r\n]/g, ' ');
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3'];
  if (subtitle) {
    let language = subtitle.tags?.language;
    try { [language] = Intl.getCanonicalLocales(language); } catch { language = ''; }
    if (language === 'und') language = '';
    const title = subtitle.tags?.title || (language && new Intl.DisplayNames('en', { type: 'language' }).of(language)) || 'Subtitles';
    lines.push(`#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subtitles",NAME="${plain(title)}",${language ? `LANGUAGE="${language}",` : ''}DEFAULT=NO,AUTOSELECT=YES,URI="${heights[0]}/index_vtt.m3u8"`);
  }
  for (const { folder, width, height, peak, average, codecs } of variants) lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${peak},AVERAGE-BANDWIDTH=${average},RESOLUTION=${width}x${height}${codecs ? `,CODECS="${codecs}"` : ''}${subtitle ? ',SUBTITLES="subtitles"' : ''}`, `${folder}/index.m3u8`);
  const master = lines.join('\n') + '\n';
  items.push({ name: 'master.m3u8', blob: new Blob([master], { type: 'application/vnd.apple.mpegurl' }) });
  const packed = await packageFiles(items, 'hls-ladder');
  const further = [['further sound track', tracksOf(info).audio.length - 1], [subtitle ? 'further subtitle track' : 'subtitle track', tracksOf(info).subtitle.length - (subtitle ? 1 : 0)]].filter(([, count]) => count > 0);
  const larger = wanted.filter(height => height > own).map(height => height + 'p');
  const note = [
    await job.brokenOff(),
    larger.length && `This video is ${sizeText(pictureSize(picture))}, so ${listed(larger)} ${larger.length > 1 ? 'were' : 'was'} left out: a larger version holds no more detail.${wanted.includes(heights[0]) ? '' : ` A version with ${heights[0]} lines, the size of the video, takes ${larger.length > 1 ? 'their' : 'its'} place.`}`,
    further.length && `Left out: ${further.map(([kind, count]) => plural(count, kind)).join(' and ')}.`,
  ].filter(Boolean).join(' ');
  return { stats: { Variants: heights.length, Segments: segments }, text: master, files: [packed], ...(note ? { note } : {}) };
}, context); });
tools['loudness-meter'] = tool('Measure the integrated and highest momentary loudness (LUFS), peak and RMS level of an audio file.', [audio], async ({ files }, context) => {
  await needSound();
  const file = requireFile(files, 'audio file');
  let sound = await decodeSound(file, context);
  const { peak, rms } = levels(sound.channels), seconds = sound.channels[0].length / sound.sampleRate;
  // The filters of BS.1770 are defined at 48 kHz. Made for a lower rate they weigh high notes up to half a decibel wrong.
  // The conversion adds peaks that are not in the file.
  if (sound.sampleRate < 48000) sound = await decodeSound(file, context, { lowest: 48000 });
  const { integrated, momentary } = loudness(sound.channels, sound.sampleRate, channelWeights(sound.channels.length, sound.speakers));
  const fmt = value => Number.isFinite(value) ? Math.round(value * 10) / 10 : '—';
  const note = Number.isFinite(integrated) ? '' : seconds < SHORTEST_LOUDNESS ? tooShort(seconds) : 'This recording is silent or too quiet to measure.';
  return { ...(note ? { note } : {}), stats: { 'Integrated LUFS': fmt(integrated), 'Momentary max LUFS': fmt(momentary), 'Peak dBFS': fmt(Math.max(-180, peak)), 'RMS dBFS': fmt(Math.max(-120, rms)) } };
});
tools['silence-splitter'] = tool('Split audio into segments at silences and download them as a ZIP of WAV files.', [audio, dec('threshold', 'Silence threshold (dB)', -50, -120, 0), dec('minSilence', 'Minimum silence (seconds)', 0.5, 0.01, 3600)], async ({ files, threshold, minSilence }, context) => {
  await needSound();
  const source = requireFile(files, 'audio file');
  const sound = await decodeSound(source, context);
  const { sampleRate, channels, speakers, bits, full } = sound;
  const bounds = [0, ...pauses(channels, 10 ** (threshold / 20), Math.round(minSilence * sampleRate)), channels[0].length];
  const items = [];
  for (let s = 0; s < bounds.length - 1; s++) items.push({ name: `segment-${String(s + 1).padStart(2, '0')}.wav`, blob: wavBlob(channels.map(channel => channel.subarray(bounds[s], bounds[s + 1])), sampleRate, 1, speakers, bits, full) });
  const archive = await packageFiles(items, basename(source.name) + '-segments');
  return { stats: { Segments: items.length, 'Sample rate': sampleRate }, files: [archive] };
});
// The filter searches in steps of 16 pixels. The field was a number from 8 to 64 before.
const searchRange = value => clamp(Math.round(Number(value) / 16) * 16 || 16, 16, 64);
tools['deshake'] = tool('Steady a shaky, hand-held video with the FFmpeg deshake filter.', [video, choice('block', 'Largest movement to correct (px)', ['16', '32', '48', '64'])], async ({ files, block }, context) => {
  await needMedia();
  const most = searchRange(block);
  const source = requireFile(files, 'video file');
  return engineTask([source], async job => {
    const { bytes, left, notes } = await filterVideo(job, () => `deshake=rx=${most}:ry=${most}`, 'MP4', 'output.mp4'), lost = left.filter(Boolean);
    return { stats: { 'Largest movement (px)': most }, files: [download(basename(source.name) + '-stable.mp4', bytes, 'video/mp4')], ...(lost.length || notes.length ? { note: [...notes, lost.length && notHeld('MP4', lost, ' and ')].filter(Boolean).join(' ') } : {}) };
  }, context);
});
tools['deshake'].upgrade = ({ block, ...values }) => block == null ? values : { ...values, block: String(searchRange(block)) };
tools['timelapse'] = tool('Turn a sequence of photos into a timelapse MP4, frames ordered by filename.', [image, dec('fps', 'Frames per second', 5, 1, 120)], async ({ files, fps }, context) => {
  await needMedia();
  const list = [...(Array.isArray(files) ? files : files ? [files] : [])].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!list.length) throw new Error('Choose at least one image.');
  return engineTask(list, async job => {
    const pngs = [];
    let width, height;
    for (const file of list) {
      if (job.signal?.aborted) throw stopped();
      const img = await imageOf(file);
      try {
        width ??= img.width; height ??= img.height;
        const canvas = canvasOf(width, height);
        const ctx = canvas.getContext('2d');
        const scale = Math.max(width / img.width, height / img.height);
        drawSmooth(ctx, img, (width - img.width * scale) / 2, (height - img.height * scale) / 2, img.width * scale, img.height * scale);
        pngs.push(new Uint8Array(await (await imageBlob(canvas)).arrayBuffer()));
      } finally { img.close?.(); }
    }
    for (const [i, png] of pngs.entries()) await job.ffmpeg.writeFile(`frame${String(i + 1).padStart(4, '0')}.png`, png);
    await job.exec(['-framerate', String(fps), '-i', 'frame%04d.png', '-vf', `${keepColors({ pix_fmt: 'rgba' })},${evenSize}`, ...videoArgs('MP4', { audio: [] }), 'output.mp4'], { seconds: list.length / fps });
    const bytes = await job.result('output.mp4', { video: true });
    return { stats: { Frames: list.length, FPS: fps }, files: [download('timelapse.mp4', bytes, 'video/mp4')] };
  }, context);
});
tools['audio-trim-widget'] = tool('Trim audio interactively with a waveform preview, then export the selection.', [], null, { widget: 'audio-trim-widget' });
tools['video-trim-widget'] = tool('Trim video interactively with start and end sliders, then export the selection.', [], null, { widget: 'video-trim-widget' });
