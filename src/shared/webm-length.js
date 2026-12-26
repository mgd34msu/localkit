// Writes the length into a WebM or Matroska recording, and a list of places to jump to. Browsers write such a file while
// they record, so neither is in it, and players show no total time or a wrong one. No page access.
//
// The parts of the file are elements: a number that names the element, the size of its content, and the content.

const EBML = 0x1a45dfa3, SEGMENT = 0x18538067, SEEK_HEAD = 0x114d9b74, INFO = 0x1549a966, TRACKS = 0x1654ae6b, CLUSTER = 0x1f43b675, CUES = 0x1c53bb6b, VOID = 0xec;
const TIME_SCALE = 0x2ad7b1, DURATION = 0x4489, TRACK_NUMBER = 0xd7, TRACK_TYPE = 0x83, CLUSTER_TIME = 0xe7, SIMPLE_BLOCK = 0xa3, BLOCK_GROUP = 0xa0, BLOCK = 0xa1, REFERENCE = 0xfb;
const CUE = 0xbb, CUE_TIME = 0xb3, CUE_PLACE = 0xb7, CUE_TRACK = 0xf7, CUE_CLUSTER = 0xf1;
const WINDOW = 1 << 22; // bytes that are read at once

const bytesFor = (value, least = 1) => { const bytes = []; for (let rest = value; rest > 0 || bytes.length < least; rest = Math.floor(rest / 256)) bytes.unshift(rest % 256); return bytes; };
const sizeOf = length => { const bytes = bytesFor(length, 8); bytes[0] = 1; return bytes; };
const element = (id, content) => [...bytesFor(id), ...sizeOf(content.length), ...content];
const float64 = value => { const view = new DataView(new ArrayBuffer(8)); view.setFloat64(0, value); return [...new Uint8Array(view.buffer)]; };

// Reads the file from front to back, a window at a time.
function reader(blob) {
  let bytes = new Uint8Array(0), from = 0;
  return {
    async at(place, length) {
      if (place < from || place + length > from + bytes.length) {
        from = place;
        bytes = new Uint8Array(await blob.slice(place, place + Math.max(length, WINDOW)).arrayBuffer());
      }
      return bytes.subarray(place - from, place - from + length);
    },
  };
}
// The number at the start of some bytes, whose first bits say how long it is. An unknown size is Infinity.
function numberIn(bytes, whole) {
  const length = Math.clz32(bytes[0]) - 23;
  if (length > 8 || length > bytes.length) return null;
  let value = whole ? bytes[0] : bytes[0] & 0xff >> length, unknown = value === 0xff >> length;
  for (let i = 1; i < length; i++) { value = value * 256 + bytes[i]; unknown &&= bytes[i] === 255; }
  return { value: unknown && !whole ? Infinity : value, length };
}
const plain = bytes => bytes.reduce((sum, byte) => sum * 256 + byte, 0);
function headOf(bytes, at = 0) {
  const id = numberIn(bytes.subarray(at), true), size = id && numberIn(bytes.subarray(at + id.length));
  return size && { id: id.value, begin: at + id.length + size.length, size: size.value };
}
function* elementsIn(bytes) {
  for (let at = 0; at < bytes.length;) {
    const head = headOf(bytes, at);
    if (!head || head.begin + head.size > bytes.length) return;
    yield { id: head.id, start: at, end: at + (head.begin - at) + head.size, content: bytes.subarray(head.begin, head.begin + head.size) };
    at = head.begin + head.size;
  }
}

// What a file without its length holds, or null when it has one already or is of another kind. Times are in units of `second`.
async function survey(blob) {
  const file = reader(blob);
  const head = async at => headOf(await file.at(at, 12));
  const first = await head(0);
  if (first?.id !== EBML) return null;
  const segment = await head(first.begin + first.size);
  if (segment?.id !== SEGMENT) return null;
  const segmentAt = first.begin + first.size;

  // What stands before the pictures and the sound. Lists of places are left out, because everything moves.
  const parts = [], tracks = new Map(), begin = segmentAt + segment.begin, last = Math.min(blob.size, begin + segment.size);
  let at = begin, scale = 1e6, info = null;
  for (;;) {
    const next = await head(at);
    if (!next) return null;
    if (next.id === CLUSTER) break;
    const from = at, to = at + next.begin + next.size;
    if (!(to <= last)) return null;
    at = to;
    if ([SEEK_HEAD, CUES, VOID].includes(next.id)) continue;
    const content = (await file.at(from + next.begin, next.size)).slice();
    if (next.id === INFO) {
      if (info) return null;
      const kept = [];
      for (const { id, start, end, content: value } of elementsIn(content)) {
        if (id === DURATION && value.some(Boolean)) return null;
        if (id === TIME_SCALE) scale = plain(value);
        if (id !== DURATION) kept.push(...content.subarray(start, end));
      }
      info = kept;
      parts.push(null);
      continue;
    }
    if (next.id === TRACKS) for (const track of elementsIn(content)) {
      const values = Object.fromEntries([...elementsIn(track.content)].map(({ id, content: value }) => [id, value]));
      if (values[TRACK_NUMBER]) tracks.set(plain(values[TRACK_NUMBER]), { video: plain(values[TRACK_TYPE] || []) === 1, last: -1, step: 0 });
    }
    parts.push([...bytesFor(next.id), ...sizeOf(content.length), ...content]);
  }
  if (!info) return null;
  const clusters = at, second = 1e9 / scale, hasVideo = [...tracks.values()].some(({ video }) => video);

  // The time of each block, and the clusters where a player can begin.
  const cues = [];
  let cluster = 0, clusterTime = 0, end = last;
  const useBlock = (bytes, key) => {
    const track = numberIn(bytes), entry = track && tracks.get(track.value);
    if (!entry) return;
    const time = clusterTime + (bytes[track.length] << 24 >> 16 | bytes[track.length + 1]);
    if (time > entry.last) { if (entry.last >= 0) entry.step = time - entry.last; entry.last = time; }
    if (key && entry.video === hasVideo && !(time < cues.at(-1)?.time + second)) cues.push({ time, track: track.value, cluster });
  };
  while (at < last) {
    const next = await head(at);
    if (!next) break;
    const content = at + next.begin;
    if (next.id === CUES) { end = at; break; } // Its places would be wrong.
    if (next.id === CLUSTER) { cluster = at; at = content; continue; } // Its parts follow, whether its size is known or not.
    if (next.size === Infinity || content + next.size > last) break; // The end is missing.
    if (next.id === CLUSTER_TIME) clusterTime = plain(await file.at(content, next.size));
    else if (next.id === SIMPLE_BLOCK) { const bytes = await file.at(content, Math.min(next.size, 12)); useBlock(bytes, bytes[numberIn(bytes).length + 2] & 0x80); }
    else if (next.id === BLOCK_GROUP) {
      const inner = [...elementsIn(await file.at(content, next.size))];
      const block = inner.find(({ id }) => id === BLOCK);
      if (block) useBlock(block.content, !inner.some(({ id }) => id === REFERENCE));
    }
    at = content + next.size;
  }
  // The last picture or piece of sound lasts as long as the one before, but at most a tenth of a second.
  const length = Math.max(...[...tracks.values()].map(({ last, step }) => last + Math.min(step, second / 10)));
  if (!(length > 0)) return null;
  return { segment, segmentAt, parts, info, tracks, clusters, cues, end, length, second };
}

// How many seconds a recording lasts that does not state it, or 0 for every other file.
export async function unstatedLength(blob) {
  const found = await survey(blob);
  return found ? found.length / found.second : 0;
}

// Resolves to a file with the length, or to the same file when it has one already or is of another kind. `recorded` is how
// many milliseconds were recorded: a screen without sound gives no pictures while nothing moves on it.
export async function withLength(blob, recorded = 0) {
  const found = await survey(blob);
  if (!found) return blob;
  const { segment, segmentAt, parts, info, tracks, clusters, cues, end, second } = found, seconds = recorded / 1000;
  let { length } = found;
  if ([...tracks.values()].every(({ video }) => video) && seconds > length / second + .5) length = seconds * second;

  const listOf = shift => element(CUES, cues.flatMap(({ time, track, cluster }) => element(CUE, [
    ...element(CUE_TIME, bytesFor(time)),
    ...element(CUE_PLACE, [...element(CUE_TRACK, bytesFor(track)), ...element(CUE_CLUSTER, bytesFor(cluster - clusters + shift, 8))]),
  ])));
  parts[parts.indexOf(null)] = element(INFO, [...info, ...element(DURATION, float64(length))]);
  const before = parts.flat(), shift = before.length + (cues.length ? listOf(0).length : 0);
  const segmentSize = segment.size === Infinity ? [1, 255, 255, 255, 255, 255, 255, 255] : sizeOf(end - clusters + shift);
  return new Blob([blob.slice(0, segmentAt), new Uint8Array([...bytesFor(SEGMENT), ...segmentSize, ...before, ...cues.length ? listOf(shift) : []]), blob.slice(clusters, end)], { type: blob.type });
}
