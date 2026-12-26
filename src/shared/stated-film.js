// Firefox and Safari show H.264 pictures that do not state their matrix as BT.709, also small ones, which were made with BT.601. The
// statement belongs into the description that the encoder wrote, the SPS, and with it their preview has the colors of the export.
// Only the list of contents of an MP4 or MOV file is made anew, so nothing else has to be read or copied. Nothing touches the page.
import { big, boxes, bytesAt, letters } from './picture-times.js';

const HIGH = new Set([44, 83, 86, 100, 110, 118, 122, 128, 134, 135, 138, 139, 244]);
const bitsOf = bytes => Array.from(bytes, byte => byte.toString(2).padStart(8, '0')).join('');
// The description with the statement, as bytes, null when it has one already, and undefined when it cannot be read.
export function stateMatrix(sps) {
  // 00 00 03 stands for 00 00 in H.264.
  const plain = [];
  for (let i = 0; i < sps.length; i++) if (!(sps[i] === 3 && i > 1 && !sps[i - 1] && !sps[i - 2])) plain.push(sps[i]);
  const bits = bitsOf(plain);
  let at = 32;
  const take = count => { at += count; return parseInt(bits.slice(at - count, at), 2) || 0; };
  // A number whose length the zeros before it tell.
  const number = () => { let zeros = 0; while (bits[at + zeros] === '0' && zeros < 32) zeros++; at += zeros; return take(zeros + 1) - 1; };
  const signedNumber = () => { const value = number(); return value % 2 ? (value + 1) / 2 : -value / 2; };
  number();
  if (HIGH.has(plain[1])) {
    const chroma = number();
    if (chroma === 3) take(1);
    number(); number(); take(1);
    if (take(1)) for (let list = 0; list < (chroma === 3 ? 12 : 8); list++) if (take(1)) for (let i = 0, last = 8, next = 8; i < (list < 6 ? 16 : 64); i++) {
      if (next) next = (last + signedNumber() + 256) % 256;
      last = next || last;
    }
  }
  number();
  const order = number();
  if (order === 0) number();
  else if (order === 1) { take(1); number(); number(); for (let left = number(); left > 0; left--) number(); }
  number(); take(1); number(); number();
  if (!take(1)) take(1);
  take(1);
  if (take(1)) for (let i = 0; i < 4; i++) number();
  // Primaries and curve of BT.709, and the matrix of BT.601, as in colorsOf().
  const colors = bitsOf([1, 1, 6]), end = bits.lastIndexOf('1');
  if (at >= end) return undefined;
  let made;
  if (bits[at] === '0') made = `${bits.slice(0, at)}1001${bitsOf([5]).slice(5)}01${colors}000000${bits.slice(at + 1, end)}`;
  else {
    take(1);
    if (take(1) && take(8) === 255) take(32);
    if (take(1)) take(1);
    if (bits[at] === '0') made = `${bits.slice(0, at)}1${bitsOf([5]).slice(5)}01${colors}${bits.slice(at + 1, end)}`;
    else if (bits[at + 5] === '0') made = `${bits.slice(0, at + 5)}1${colors}${bits.slice(at + 6, end)}`;
    else {
      // 2 stands for unknown.
      if (parseInt(bits.slice(at + 22, at + 30), 2) !== 2) return null;
      made = `${bits.slice(0, at + 6)}${colors}${bits.slice(at + 30, end)}`;
    }
  }
  made += '1';
  const out = [];
  for (let i = 0; i < made.length; i += 8) {
    const byte = parseInt(made.slice(i, i + 8).padEnd(8, '0'), 2);
    if (byte < 4 && out.length > 1 && !out.at(-1) && !out.at(-2)) out.push(3);
    out.push(byte);
  }
  return Uint8Array.from(out);
}

// What a WebM or MKV file with VP8 or VP9 says about its picture, like a track of a probe() result, or null for other files.
export async function webmTrack(file, height) {
  const text = new TextDecoder('latin1').decode(await bytesAt(file, 0, 65536)), found = /V_VP[89]/.exec(text);
  if (!text.startsWith('\x1aE') || !found) return null;
  // The numbers for the matrix and the range stand near the name in the description of the track.
  const near = text.slice(Math.max(0, found.index - 300), found.index + 300), of = name => near.match(new RegExp(`U${name}\\x81([^])`))?.[1].charCodeAt();
  return { codec_name: found[0].slice(2).toLowerCase(), pix_fmt: 'yuv420p', height, color_space: { 1: 'bt709', 5: 'bt470bg', 6: 'smpte170m', 9: 'bt2020nc' }[of('\xb1')], color_range: of('\xb9') === 2 ? 'pc' : 'tv' };
}

const joined = parts => { const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0; for (const part of parts) { all.set(part, at); at += part.length; } return all; };
const lengthBytes = (value, count = 4) => Uint8Array.from({ length: count }, (_, i) => value / 256 ** (count - 1 - i) % 256);
const boxOf = (bytes, box, ...path) => path.reduce((at, type) => at && [...boxes(bytes, at.from, at.to)].find(part => part.type === type), box);
const EMPTY = 2 ** 32 - 1;
// Takes the time before the first track out of the lists of all tracks. Firefox shows the pictures up to half a second late when
// a film begins at 10 seconds.
function leaveOutBeginning(bytes, movie, tracks) {
  const header = boxOf(bytes, movie, 'mvhd');
  if (!header || bytes[header.from]) return false;
  const lists = tracks.map(track => boxOf(bytes, track, 'edts', 'elst')), scale = big(bytes, header.from + 12, 4);
  if (lists.some(list => !list || bytes[list.from] || big(bytes, list.from + 12, 4) !== EMPTY)) return false;
  const least = Math.min(...lists.map(list => big(bytes, list.from + 8, 4)));
  if (!(least > scale / 2)) return false;
  const less = at => { const value = big(bytes, at, 4); if (value !== EMPTY && value >= least) bytes.set(lengthBytes(value - least), at); };
  for (const list of lists) less(list.from + 8);
  less(header.from + 16);
  for (const track of tracks) { const number = boxOf(bytes, track, 'tkhd'); if (number && !bytes[number.from]) less(number.from + 20); }
  return true;
}
// Whether a description stands before the pictures as well. Then that one counts. `at` is the place of the first picture.
async function isRepeated(file, at, width) {
  for (let i = 0; i < 30; i++) {
    const unit = await bytesAt(file, at, at + width + 1), kind = unit[width] & 31;
    if (kind === 7) return true;
    if (kind === 1 || kind === 5 || unit.length <= width) return false;
    at += width + big(unit, 0, width);
  }
  return true;
}
// { film, isRight, track }: the film as this browser has to get it to show it as it is, or null when it can have the file itself, and
// whether it then has the right colors for sure. `track` describes a film that cannot get the statement, for correction(). It takes all films from the height `from` on for BT.709, and `fromStart` says that
// it counts the time from the beginning of the content, as Firefox does. null for files of other kinds.
export async function filmToShow(file, { from, fromStart = false }) {
  if (from >= 720 && !fromStart) return null;
  let movie = null, part = null;
  for (let at = 0; at + 8 <= file.size;) {
    const head = await bytesAt(file, at, at + 16), type = letters(head, 4), short = big(head, 0, 4), size = short === 1 ? big(head, 8, 8) : short || file.size - at;
    if ((!at && type !== 'ftyp') || size < 8) return null;
    if (type === 'moov') { if (movie || short < 8 || size > 64 * 1024 ** 2 || at + size > file.size) return null; movie = { at, size }; }
    // Files that were written while they were recorded have a list before each part.
    if (type === 'moof') { if (!movie || size > 1024 ** 2) return null; part = { at, size }; break; }
    at += size;
  }
  if (!movie) return null;
  const bytes = await bytesAt(file, movie.at, movie.at + movie.size), whole = { from: 8, to: bytes.length, at: 0 };
  const tracks = [...boxes(bytes, 8, bytes.length)].filter(({ type }) => type === 'trak'), kindOf = track => { const kind = boxOf(bytes, track, 'mdia', 'hdlr'); return kind && letters(bytes, kind.from + 8); };
  const film = tracks.find(track => kindOf(track) === 'vide');
  if (!film) return null;
  const isEarlier = fromStart && !part && leaveOutBeginning(bytes, whole, tracks.filter(track => /^(?:vide|soun)$/.test(kindOf(track))));
  const { stated, isRight, track } = await stateColors(file, bytes, whole, film, part, from) || {}, made = list => new Blob([file.slice(0, movie.at), list, file.slice(movie.at + movie.size)], { type: file.type || 'video/mp4' });
  if (!stated) return { film: isEarlier ? made(bytes) : null, isRight: Boolean(isRight), track };
  // What stands behind the list moves by as much as it has grown.
  const grown = stated.length - bytes.length;
  for (const track of [...boxes(stated, 8, stated.length)].filter(({ type }) => type === 'trak')) for (const [name, width] of [['stco', 4], ['co64', 8]]) {
    const places = boxOf(stated, track, 'mdia', 'minf', 'stbl', name), count = places ? big(stated, places.from + 4, 4) : 0;
    for (let i = 0, at = places?.from + 8; i < count; i++, at += width) { const place = big(stated, at, width); if (place > movie.at) stated.set(lengthBytes(place + grown, width), at); }
  }
  return { film: made(stated), isRight: true };
}
// { stated }, the list of contents with the statement, { isRight } when none is missing, { track } when it would not
// count, or null when the file cannot be read.
async function stateColors(file, bytes, whole, film, part, from) {
  const path = [whole, film];
  for (const type of ['mdia', 'minf', 'stbl', 'stsd']) { const next = boxOf(bytes, path.at(-1), type); if (!next) return null; path.push(next); }
  const table = path.at(-2), list = path.at(-1), entry = [...boxes(bytes, list.from + 8, list.to)], height = entry[0] && big(bytes, entry[0].from + 26, 2);
  // One description for all pictures. 78 bytes with the size of the picture come before its parts.
  if (height >= 720 || height < from) return { isRight: true };
  if (entry.length !== 1 || entry[0].type !== 'avc1') return null;
  const inner = { from: entry[0].from + 78, to: entry[0].to }, how = boxOf(bytes, inner, 'avcC');
  // Firefox does not look at a statement beside the description. 5 and 6 stand for BT.601.
  const beside = boxOf(bytes, inner, 'colr');
  if (!how) return null;
  if (beside && ![5, 6].includes(big(bytes, beside.from + 8, 2))) return { isRight: true };
  const parts = [], count = bytes[how.from + 5] & 31;
  let at = how.from + 6;
  for (let i = 0; i < count; i++) {
    const length = big(bytes, at, 2), made = stateMatrix(bytes.subarray(at + 2, at + 2 + length));
    if (!made) return made === null ? { isRight: true } : null;
    parts.push(lengthBytes(made.length, 2), made);
    at += 2 + length;
  }
  if (!count || at > how.to) return null;
  const track = { codec_name: 'h264', pix_fmt: 'yuv420p', height };
  const places = boxOf(bytes, table, 'stco'), wide = boxOf(bytes, table, 'co64');
  let first = part ? 0 : places ? big(bytes, places.from + 8, 4) : wide ? big(bytes, wide.from + 8, 8) : 0;
  if (part) {
    const now = await bytesAt(file, part.at, part.at + part.size), number = boxOf(bytes, film, 'tkhd'), id = number && big(bytes, number.from + (bytes[number.from] ? 20 : 12), 4);
    for (const traf of boxes(now, 8, now.length)) if (traf.type === 'traf') {
      const head = boxOf(now, traf, 'tfhd'), run = boxOf(now, traf, 'trun');
      // A place that counts from the beginning of the file would be another one.
      if (!head || now[head.from + 3] & 1) return { track };
      if (run && big(now, head.from + 4, 4) === id && now[run.from + 3] & 1) first = part.at + big(now, run.from + 8, 4);
    }
  }
  if (!first || await isRepeated(file, first, (bytes[how.from + 4] & 3) + 1)) return { track };
  const made = joined(parts), grown = made.length - (at - how.from - 6), all = joined([bytes.subarray(0, how.from + 6), made, bytes.subarray(at)]);
  for (const box of [...path, entry[0], how]) { const place = box.at ?? box.from - 8; all.set(lengthBytes(big(bytes, place, 4) + grown), place); }
  return { stated: all };
}
