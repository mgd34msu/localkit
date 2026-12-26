// When each picture of a video file begins, read from the lists in the file. Browsers tell the time of a picture only while
// they show it, some of them not exactly and some not at all. Knows MP4, MOV and 3GP, MKV and WebM, and gives the times that
// FFmpeg gives. Nothing touches the page, so Node can test it.
export const bytesAt = async (file, from, to) => new Uint8Array(await file.slice(from, Math.min(to, file.size)).arrayBuffer());
export const letters = (bytes, at, length = 4) => String.fromCharCode(...bytes.subarray(at, at + length));
export const big = (bytes, at, length) => { let value = 0; for (let i = 0; i < length; i++) value = value * 256 + (bytes[at + i] || 0); return value; };
const signed = (bytes, at) => big(bytes, at, 4) | 0;
// The lists take a few megabytes at most, also in files of several hours.
const MOST = 64 * 1024 ** 2;

// ---- MP4: boxes with a length and a name of four letters
export function* boxes(bytes, from, to) {
  for (let at = from; at + 8 <= to;) {
    let size = big(bytes, at, 4), head = 8;
    if (size === 1) { size = big(bytes, at + 8, 8); head = 16; } else if (size === 0) size = to - at;
    if (size < head) return;
    yield { type: letters(bytes, at + 4), from: at + head, to: Math.min(to, at + size) };
    at += size;
  }
}
const inside = (bytes, box, ...path) => path.reduce((at, type) => { for (const part of at ? boxes(bytes, at.from, at.to) : []) if (part.type === type) return part; return null; }, box);

// The number of the first picture or sound of which a part is behind the end of the file, or Infinity.
function firstMissing(bytes, table, size) {
  const get = type => inside(bytes, table, type), sizes = get('stsz'), groups = get('stsc'), wide = get('co64'), places = wide || get('stco');
  if (!sizes || !groups || !places) return Infinity;
  const each = big(bytes, sizes.from + 4, 4), count = big(bytes, sizes.from + 8, 4), step = wide ? 8 : 4;
  let sample = 0, first = Infinity;
  for (let group = 0, chunk = 0, chunks = big(bytes, places.from + 4, 4), at = groups.from + 8; chunk < chunks && sample < count; chunk++) {
    // A group holds for all chunks from its first one on.
    while (group + 1 < big(bytes, groups.from + 4, 4) && big(bytes, at + 12, 4) <= chunk + 1) { group++; at += 12; }
    let end = big(bytes, places.from + 8 + chunk * step, step);
    for (let n = big(bytes, at + 4, 4); n > 0 && sample < count; n--, sample++) {
      end += each || big(bytes, sizes.from + 12 + sample * 4, 4);
      // The chunks can stand in any order.
      if (end > size) { first = Math.min(first, sample); n = 0; }
    }
    if (first < Infinity) return first;
  }
  return first;
}
function readTrack(bytes, trak, size) {
  const get = (...path) => inside(bytes, trak, ...path), header = get('mdia', 'mdhd'), kind = get('mdia', 'hdlr'), table = get('mdia', 'minf', 'stbl'), number = get('tkhd');
  if (!header || !kind || !table || !number) return null;
  const track = { id: big(bytes, number.from + (bytes[number.from] ? 20 : 12), 4), kind: letters(bytes, kind.from + 8), scale: big(bytes, header.from + (bytes[header.from] ? 20 : 12), 4), starts: [], next: 0, early: 0, edits: [], missing: Infinity };
  const durations = inside(bytes, table, 'stts'), offsets = inside(bytes, table, 'ctts'), edits = get('edts', 'elst');
  // Both lists hold runs: how many pictures, and the value for each of them.
  const later = [];
  if (offsets) for (let i = 0, at = offsets.from + 8; i < big(bytes, offsets.from + 4, 4) && at + 8 <= offsets.to; i++, at += 8) later.push([big(bytes, at, 4), signed(bytes, at + 4)]);
  let run = 0, left = later[0]?.[0] || 0;
  if (durations) for (let i = 0, at = durations.from + 8; i < big(bytes, durations.from + 4, 4) && at + 8 <= durations.to; i++, at += 8) {
    const count = big(bytes, at, 4), each = big(bytes, at + 4, 4);
    if (track.starts.length + count > 1e7) return null;
    for (let n = 0; n < count; n++) {
      while (run < later.length && !left) left = later[++run]?.[0] || 0;
      if (left) left--;
      track.starts.push(track.next + (later[run]?.[1] || 0));
      track.next += each;
      track.last = each;
    }
  }
  track.missing = firstMissing(bytes, table, size);
  if (edits) {
    const wide = bytes[edits.from] === 1 ? 8 : 4;
    for (let i = 0, at = edits.from + 8; i < big(bytes, edits.from + 4, 4) && at + wide * 2 + 4 <= edits.to; i++, at += wide * 2 + 4) {
      const from = big(bytes, at + wide, wide);
      track.edits.push({ length: big(bytes, at, wide), from: from >= 2 ** (wide * 8 - 1) ? -1 : from });
    }
  }
  return track;
}
// Files that were written while they were recorded have further lists between the pictures.
function readFragment(bytes, moof, tracks, usual, { at: begin, size: most }) {
  for (const traf of boxes(bytes, moof.from, moof.to)) if (traf.type === 'traf') {
    const head = inside(bytes, traf, 'tfhd'), track = head && tracks.find(({ id }) => id === big(bytes, head.from + 4, 4));
    if (!track) continue;
    const flags = big(bytes, head.from + 1, 3), base = inside(bytes, traf, 'tfdt'), { length: often = 0, size: usually = 0 } = usual.get(track.id) || {};
    let place = head.from + 8;
    const next = flag => { if (!(flags & flag)) return undefined; const length = flag === 1 ? 8 : 4; place += length; return big(bytes, place - length, length); };
    const from = next(1) ?? begin;
    next(2);
    const each = next(8) ?? often, large = next(16) ?? usually;
    let end = from;
    if (base) track.next = big(bytes, base.from + 4, bytes[base.from] ? 8 : 4);
    for (const trun of boxes(bytes, traf.from, traf.to)) if (trun.type === 'trun') {
      const has = big(bytes, trun.from + 1, 3), count = big(bytes, trun.from + 4, 4), width = 4 * [0x100, 0x200, 0x400, 0x800].filter(flag => has & flag).length;
      let at = trun.from + 8 + (has & 1 ? 4 : 0) + (has & 4 ? 4 : 0);
      if (has & 1) end = from + signed(bytes, trun.from + 8);
      if (at + count * width > trun.to || track.starts.length + count > 1e7) return;
      for (let n = 0; n < count; n++, at += width) {
        const length = has & 0x100 ? big(bytes, at, 4) : each;
        const later = has & 0x800 ? signed(bytes, at + width - 4) : 0;
        end += has & 0x200 ? big(bytes, at + (has & 0x100 ? 4 : 0), 4) : large;
        if (end > most) track.missing = Math.min(track.missing, track.starts.length);
        track.starts.push(track.next + later);
        track.early = Math.max(track.early, -later);
        track.next += length;
        track.last = length;
      }
    }
  }
}
// The edits say which part of a track is played, and when.
function placeTrack({ starts, last = 0, early, scale, edits }, movieScale) {
  const all = Float64Array.from(starts).sort(), times = [];
  if (!all.length || !scale || edits.length > 500) return null;
  if (!edits.some(({ from }) => from >= 0)) {
    // Like FFmpeg: when some in the further lists begin before they are decoded, all of them are moved.
    const by = early / scale;
    return { times: Array.from(all, at => at / scale + by), end: (all.at(-1) + last) / scale + by };
  }
  let out = 0, end = 0;
  for (const { length, from } of edits) {
    const seconds = length / movieScale || (from < 0 ? 0 : Infinity);
    if (from >= 0) {
      // Like FFmpeg: the first picture of a part begins with it.
      const first = all.find(at => at >= from);
      if (first !== undefined) for (const at of all) if (at >= from && (at - from) / scale < seconds - 0.0015) {
        times.push(out + (at - first) / scale);
        end = Math.min(out + seconds, out + (at - first + last) / scale);
      }
    }
    out += seconds;
  }
  return times.length ? { times, end } : null;
}
async function inMp4(file) {
  let tracks = null, movieScale = 0, isCut = false;
  const usual = new Map();
  for (let at = 0; at + 8 <= file.size;) {
    const head = await bytesAt(file, at, at + 16), type = letters(head, 4);
    let size = big(head, 0, 4);
    if (size === 1) size = big(head, 8, 8); else if (size === 0) size = file.size - at;
    if (size < 8) return null;
    if (type === 'moov' || (type === 'moof' && tracks)) {
      if (size > MOST) return null;
      const bytes = await bytesAt(file, at, at + size), [box] = boxes(bytes, 0, bytes.length);
      if (type === 'moov') {
        const movie = inside(bytes, box, 'mvhd');
        if (!movie) return null;
        movieScale = big(bytes, movie.from + (bytes[movie.from] ? 20 : 12), 4);
        tracks = [...boxes(bytes, box.from, box.to)].filter(part => part.type === 'trak').map(trak => readTrack(bytes, trak, file.size)).filter(track => /^(?:vide|soun)$/.test(track?.kind));
        const more = inside(bytes, box, 'mvex');
        for (const part of more ? boxes(bytes, more.from, more.to) : []) if (part.type === 'trex') usual.set(big(bytes, part.from + 4, 4), { length: big(bytes, part.from + 12, 4), size: big(bytes, part.from + 16, 4) });
      } else readFragment(bytes, box, tracks, usual, { at, size: file.size });
      if (type === 'moov' && !usual.size) break;
    }
    at += size;
    isCut ||= type === 'mdat' && at > file.size;
  }
  if (!tracks) return null;
  // Of a file that was cut off, `last` counts only what is there.
  const place = track => {
    const placed = placeTrack(track, movieScale);
    if (placed && track.missing < track.starts.length) placed.last = placeTrack({ ...track, starts: track.starts.slice(0, track.missing) }, movieScale)?.end ?? placed.times[0];
    return placed;
  };
  return { pictures: place(tracks.find(({ kind }) => kind === 'vide') || { starts: [] }), others: tracks.filter(({ kind }) => kind === 'soun').map(place), isCut: isCut || tracks.some(track => track.missing < track.starts.length) };
}

// ---- MKV and WebM: elements with a number, a length and what they hold
const ENTER = new Set([0x18538067, 0x1f43b675, 0xa0, 0x1549a966, 0x1654ae6b]); // segment, cluster, group of a block, information, list of tracks
async function inMatroska(file, most) {
  // Every read takes the browser about a millisecond, so few large ones are quicker than many that skip the pictures.
  let window = new Uint8Array(), windowAt = 0;
  const need = async (at, length) => {
    if (at < windowAt || at + length > windowAt + window.length) { window = await bytesAt(file, at, at + Math.max(length, Math.min(most, 16 * 1024 ** 2))); windowAt = at; }
    return window.subarray(at - windowAt, at - windowAt + length);
  };
  const width = first => Math.clz32(first) - 23, tracks = new Map(), found = new Map();
  let scale = 1e6, cluster = 0, latest = null, isCut = false;
  for (let at = 0; at + 2 <= Math.min(file.size, most);) {
    const head = await need(at, 12), idWidth = width(head[0]), sizeWidth = width(head[idWidth]);
    if (!(idWidth <= 4) || !(sizeWidth <= 8) || at + idWidth + sizeWidth > file.size) break;
    const id = big(head, 0, idWidth), size = (head[idWidth] & (0xff >> sizeWidth)) * 256 ** (sizeWidth - 1) + big(head, idWidth + 1, sizeWidth - 1);
    at += idWidth + sizeWidth;
    // A length of only ones means "not known", which only the segment and the clusters may have.
    const isKnown = size < 2 ** (7 * sizeWidth) - 1;
    isCut ||= isKnown && at + size > file.size;
    if (ENTER.has(id)) continue;
    if (!isKnown) break;
    if (id === 0x2ad7b1) scale = big(await need(at, size), 0, size);
    else if (id === 0xae) {
      if (size > MOST) return null;
      const track = readEntry(await bytesAt(file, at, at + size));
      tracks.set(track.number, track);
    } else if (id === 0xe7) cluster = big(await need(at, size), 0, size);
    else if (id === 0x9b && latest) latest.length = big(await need(at, size), 0, size);
    else if (id === 0xa3 || id === 0xa1) {
      const block = await need(at, 14), numberWidth = width(block[0]), number = big(block, 0, numberWidth) - 2 ** (7 * numberWidth), track = tracks.get(number);
      // Pictures that others are only computed from are never shown.
      if (track && !(track.codec === 'V_VP8' && !(block[numberWidth + 3] & 0x10))) {
        if (!found.has(number)) found.set(number, []);
        latest = { at: cluster + (big(block, numberWidth, 2) << 16 >> 16) };
        found.get(number).push(latest);
      }
    }
    at += size;
  }
  const place = ([number, blocks]) => {
    const seconds = value => value * scale / 1e9, all = blocks.sort((a, b) => a.at - b.at), last = all.at(-1);
    return { times: all.map(block => seconds(block.at)), end: seconds(last.at + (last.length ?? (tracks.get(number).each / scale || last.at - (all.at(-2)?.at ?? last.at)))) };
  };
  const all = [...found], is = kind => all.filter(([number]) => tracks.get(number).kind === kind).map(place);
  return { pictures: is(1)[0], others: is(2), isCut };
}
function readEntry(bytes) {
  const track = { number: 0, kind: 0, codec: '', each: 0 }, width = first => Math.clz32(first) - 23;
  for (let at = 0; at + 2 <= bytes.length;) {
    const idWidth = width(bytes[at]), sizeWidth = width(bytes[at + idWidth]), id = big(bytes, at, idWidth), from = at + idWidth + sizeWidth;
    const size = (bytes[at + idWidth] & (0xff >> sizeWidth)) * 256 ** (sizeWidth - 1) + big(bytes, at + idWidth + 1, sizeWidth - 1);
    if (!(idWidth <= 4) || !(sizeWidth <= 8)) break;
    if (id === 0xd7) track.number = big(bytes, from, size);
    else if (id === 0x83) track.kind = bytes[from];
    else if (id === 0x86) track.codec = letters(bytes, from, size);
    else if (id === 0x23e383) track.each = big(bytes, from, size);
    at = from + size;
  }
  return track;
}

// { times, begin, end, isCut, last } in seconds: when each picture of the first video track begins, and where the first and the
// last of picture and sound begin and end. null when the file does not say. Of a file that was cut off, with `isCut`, MKV and WebM give
// what is there, and MP4 and MOV what was there before. `last` is then the end of what is there. MKV and WebM have no list for the
// whole file, so with `most` only what begins in so many bytes is read.
export async function pictureTimes(file, most = Infinity) {
  const head = await bytesAt(file, 0, 16);
  const isMp4 = /^(?:ftyp|moov|mdat|wide|free|skip|pnot|styp)$/.test(letters(head, 4));
  const read = big(head, 0, 4) === 0x1a45dfa3 ? await inMatroska(file, most) : isMp4 ? await inMp4(file) : null;
  if (!read?.pictures?.times.length) return null;
  const all = [read.pictures, ...read.others.filter(Boolean)];
  return { times: read.pictures.times, begin: Math.min(...all.map(({ times }) => times[0])), end: Math.max(...all.map(({ end }) => end)), isCut: Boolean(read.isCut), ...(all.some(({ last }) => last !== undefined) && { last: Math.max(...all.map(({ end, last = end }) => last)) }) };
}
// The place in `times` of the picture that is shown at a time, or -1 before the first one. Browsers count in millionths.
export function pictureAt(times, at) {
  let from = 0, to = times.length;
  while (from < to) { const middle = (from + to) >> 1; if (times[middle] <= at + 0.00001) from = middle + 1; else to = middle; }
  return from - 1;
}
