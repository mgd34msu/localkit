// Refuses a chosen file that has changed on disk, as the File API wants it, with a NotReadableError.
//
// Chromium and Safari compare the date of a file when a reading begins. A file that is written while a long reading goes on
// comes half old and half new. So the date is compared once more behind each longer reading.
// Firefox compares nothing and reads the new content, although the File and every copy of it still state the old size and
// date. Only the content shows the change there. So watchFiles() takes a fingerprint of a file when it is chosen, and
// everything that is read from it afterwards is compared with that.
//
// This holds for the File, for its parts from slice(), for new File([file]) and for every Blob made with it. What a worker or
// an element of the page reads by itself is not compared, so ask isGone() when it has finished.

// A file up to WHOLE has a fingerprint for each TILE of it, as long as the files of one choice are not larger than TOGETHER.
// Of a larger one, SPOTS places of SPOT bytes are compared, spread over all of it, which takes some milliseconds at any size.
const WHOLE = 16 * 1024 ** 2, TOGETHER = 4 * WHOLE, TILE = 65536, SPOTS = 64, SPOT = 4096, STEP = 1024 ** 2;
// So many files of one choice get their fingerprint at once, the others when they are read for the first time.
const AT_ONCE = 2000;
// A long row of small readings compares all places of a large file again after this time, and three of them each time.
const AGAIN = 250;
// A browser reads a part up to this size in one go.
const AT_A_TIME = 65536;

const GONE = 'A file can no longer be read, because it was changed, moved or deleted. Choose it again.';
const refused = () => new DOMException(GONE, 'NotReadableError');
// Two sums of 32 bits. They have to notice a change, not to withstand somebody who wants to hide one.
function fingerprint(bytes) {
  const { byteOffset, length } = bytes, whole = byteOffset % 4 ? bytes.slice() : bytes, count = length >> 2;
  const words = new Uint32Array(whole.buffer, whole.byteOffset, count);
  let a = 0x9e3779b1 ^ length, b = 0x85ebca77;
  for (let i = 0; i < count; i++) {
    a = Math.imul(a ^ words[i], 0x01000193);
    b = Math.imul((b << 13 | b >>> 19) ^ words[i], 0x5bd1e995);
  }
  for (let i = count * 4; i < length; i++) { a = Math.imul(a ^ whole[i], 0x01000193); b = Math.imul(b ^ whole[i], 0x5bd1e995); }
  return `${a >>> 0} ${b >>> 0}`;
}

/**
 * Gives `scope` (the window) a Blob, a File and a createImageBitmap() that refuse changed files. Returns { watch, isWatched,
 * hasChanged, describe, fits }. `byContent` is for a browser that does not compare the dates.
 */
export function refuseChanged(scope, byContent) {
  const { Blob, File, createImageBitmap } = scope, { slice, arrayBuffer, text, stream } = Blob.prototype;
  // What a Blob holds of watched files: Blob -> [{ at, record, from, to }], where `at` is the place in the Blob.
  const contents = new WeakMap();
  const read = (blob, from = 0, to = blob.size) => arrayBuffer.call(from || to < blob.size ? slice.call(blob, from, to) : blob);

  const spot = ({ size, isWhole }, i) => isWhole ? [i * TILE, Math.min(size, (i + 1) * TILE)] : (from => [from, from + SPOT])(Math.floor((size - SPOT) * i / (SPOTS - 1)));
  // Compares what `bytes`, which begin at `from`, hold of the places. Returns how many these are, or -1 for a difference.
  function compare(record, from, bytes) {
    const { prints, size, isWhole } = record, to = from + bytes.length;
    let i = isWhole ? Math.ceil(from / TILE) : Math.max(0, Math.ceil(from * (SPOTS - 1) / (size - SPOT)) - 1), count = 0;
    for (; i < prints.length; i++) {
      const [start, end] = spot(record, i);
      if (end > to) break;
      if (start < from) continue;
      if (fingerprint(bytes.subarray(start - from, end - from)) !== prints[i]) return -1;
      count++;
    }
    return count;
  }
  // Reads the places of a file, all of them or those with these numbers: [[number, bytes]]. A small file is read as a whole,
  // because then one that has grown is longer.
  async function places(record, some) {
    const { file, size, isWhole } = record;
    if (isWhole) {
      const bytes = new Uint8Array(await read(file));
      if (bytes.length !== size) throw refused();
      return Array.from({ length: Math.ceil(size / TILE) }, (_, i) => [i, bytes.subarray(...spot(record, i))]);
    }
    return Promise.all((some ?? Array.from({ length: SPOTS }, (_, i) => i)).map(async i => {
      const bytes = new Uint8Array(await read(file, ...spot(record, i)));
      if (bytes.length !== SPOT) throw refused();
      return [i, bytes];
    }));
  }
  const ready = async record => byContent && await (record.ready ??= places(record).then(list => { record.prints = list.map(([, bytes]) => fingerprint(bytes)); record.checked = performance.now(); }).catch(() => { record.gone = true; }));
  // Throws when the file differs from what was chosen. `quick` is for one of many small readings.
  async function check(record, quick = false) {
    await ready(record);
    if (!byContent) {
      try { await read(record.file, 0, 1); } catch { throw refused(); }
      return;
    }
    const isDue = !quick || performance.now() - record.checked > AGAIN, begun = performance.now();
    const some = isDue ? undefined : [0, SPOTS - 1, record.turn = (record.turn ?? 0) % (SPOTS - 2) + 1];
    if (!record.gone) {
      const found = await places(record, some).catch(() => null);
      if (!found || found.some(([i, bytes]) => fingerprint(bytes) !== record.prints[i])) record.gone = true;
      else if (isDue) record.checked = begun;
    }
    if (record.gone) throw refused();
  }

  async function checkedRead(blob) {
    const parts = contents.get(blob), records = [...new Set(parts.map(part => part.record))], { size } = blob;
    await Promise.all(records.map(ready));
    if (records.some(record => record.gone)) throw refused();
    // Another reason, such as too little memory, stays the reason.
    const failed = async error => { for (const record of records) await check(record); throw error; };
    const differs = () => { if (records.length === 1) records[0].gone = true; throw refused(); };
    const [{ record, from, to }] = parts;
    // A part of a small file is read with the rest of its tiles, so that all of it can be compared.
    if (byContent && parts.length === 1 && record.isWhole && size === to - from) {
      const start = Math.floor(from / TILE) * TILE, end = Math.min(record.size, Math.ceil(to / TILE) * TILE);
      const bytes = await read(record.file, start, end).catch(failed);
      if (bytes.byteLength !== end - start || compare(record, start, new Uint8Array(bytes)) < 0) differs();
      // Only the whole file shows that it has grown.
      if (to === record.size && from) await check(record);
      return from === start && to === end ? bytes : bytes.slice(from - start, to - start);
    }
    const bytes = await arrayBuffer.call(blob).catch(failed);
    if (bytes.byteLength !== size) differs();
    if (!byContent) {
      if (size > AT_A_TIME) await Promise.all(records.map(record => check(record)));
      return bytes;
    }
    for (const { at, record, from, to } of parts) {
      const count = compare(record, from, new Uint8Array(bytes, at, to - from));
      if (count < 0) { record.gone = true; throw refused(); }
      if (!count || record.isWhole) await check(record, true);
    }
    return bytes;
  }
  const isWatched = blob => contents.has(blob);

  Object.assign(Blob.prototype, {
    arrayBuffer() { return isWatched(this) ? checkedRead(this) : arrayBuffer.call(this); },
    async text() { return isWatched(this) ? new TextDecoder().decode(await checkedRead(this)) : text.call(this); },
    stream() {
      if (!isWatched(this)) return stream.call(this);
      let at = 0;
      return new ReadableStream({
        pull: async controller => {
          if (at < this.size) controller.enqueue(new Uint8Array(await this.slice(at, at += STEP).arrayBuffer()));
          if (at >= this.size) controller.close();
        },
      }, { highWaterMark: 0 });
    },
    slice(...values) {
      if (!isWatched(this)) return slice.apply(this, values);
      const place = (value, other) => { const at = value === undefined ? other : Math.trunc(Number(value)) || 0; return at < 0 ? Math.max(0, this.size + at) : Math.min(at, this.size); };
      const from = place(values[0], 0), to = Math.max(from, place(values[1], this.size)), made = slice.call(this, from, to, values[2]);
      return holding(made, contents.get(this).filter(part => part.at < to && part.at + part.to - part.from > from).map(part => {
        const cut = Math.max(0, from - part.at), length = Math.min(to, part.at + part.to - part.from) - Math.max(from, part.at);
        return { at: Math.max(0, part.at - from), record: part.record, from: part.from + cut, to: part.from + cut + length };
      }));
    },
  });
  if (Blob.prototype.bytes) Object.assign(Blob.prototype, { async bytes() { return new Uint8Array(await this.arrayBuffer()); } });
  const holding = (blob, parts) => { if (parts.length) contents.set(blob, parts); return blob; };

  // A Blob made with a watched file holds it up to the size that it had. Firefox would add what has been written behind that.
  const construct = (target, values, made) => {
    const [given, ...rest] = values, list = given && typeof given === 'object' && given[Symbol.iterator] ? [...given] : null;
    if (!list?.some(isWatched)) return Reflect.construct(target, list ? [list, ...rest] : values, made);
    const parts = [];
    let at = 0;
    const sources = list.map(part => {
      const blob = isWatched(part) ? slice.call(part, 0, part.size) : part instanceof Blob ? part : new Blob([part], ...target === Blob ? rest : rest.slice(1));
      for (const held of contents.get(part) ?? []) parts.push({ ...held, at: at + held.at });
      at += blob.size;
      return blob;
    });
    return holding(Reflect.construct(target, [sources, ...rest], made), parts);
  };
  scope.Blob = new Proxy(Blob, { construct });
  scope.File = new Proxy(File, { construct });
  if (createImageBitmap) scope.createImageBitmap = async (source, ...rest) => {
    const bitmap = await createImageBitmap.call(scope, source, ...rest);
    if (isWatched(source) && await hasChanged(source)) { bitmap.close(); throw refused(); }
    return bitmap;
  };

  async function hasChanged(blob) {
    try { for (const { record } of contents.get(blob) ?? []) await check(record); return false; } catch { return true; }
  }
  // What a chosen file was like, as a value that can be stored with it, and whether a file read back later is still that one.
  const describe = file => {
    const [{ record } = {}] = contents.get(file) ?? [];
    return byContent && record?.file === file ? { size: record.size, isWhole: record.isWhole, prints: record.prints, gone: record.gone } : undefined;
  };
  async function fits(file, seen) {
    if (seen.gone || file.size !== seen.size) return false;
    const found = seen.prints && await places({ file, size: seen.size, isWhole: seen.isWhole }).catch(() => null);
    return !seen.prints || Boolean(found) && found.every(([i, bytes]) => fingerprint(bytes) === seen.prints[i]);
  }
  return {
    isWatched, hasChanged, describe, fits,
    // Takes the fingerprints of files from disk. Call it when they are chosen, before anything else is done with them.
    watch(files) {
      const added = [];
      let room = TOGETHER;
      for (const file of files) {
        if (!(file instanceof Blob) || isWatched(file)) continue;
        const { size } = file, isWhole = size <= SPOTS * SPOT || size <= WHOLE && size <= room;
        if (isWhole) room -= size;
        const record = { file, size, isWhole };
        contents.set(file, [{ at: 0, record, from: 0, to: size }]);
        added.push(record);
      }
      if (!byContent) return;
      const waiting = added.slice(0, AT_ONCE);
      const next = async () => { for (let record; (record = waiting.shift());) await ready(record); };
      for (let i = 0; i < 8; i++) void next();
    },
  };
}

const guard = globalThis.document && globalThis.HTMLMediaElement ? refuseChanged(globalThis, 'mozGetMetadata' in HTMLMediaElement.prototype) : null;
export const watchFiles = files => { guard?.watch(files); };
// For a field that holds its files until they are read. Safari makes a new object for a file that no script holds meanwhile,
// and nothing would be known about that one.
const held = new WeakMap();
export function holdFiles(input) {
  const files = [...input.files];
  held.set(input, files);
  watchFiles(files);
}
// Whether a Blob holds a chosen file or a part of it, so that the browser reads it from disk.
export const isWatched = blob => Boolean(guard?.isWatched(blob));
export const describeFile = file => guard?.describe(file);
export const fitsDescription = async (file, seen) => !seen || !guard || guard.fits(file, seen);
export const hasChanged = async blob => Boolean(await guard?.hasChanged(blob));
if (guard) {
  // Before any other listener
  const chosen = ({ target, dataTransfer, clipboardData }) => { if (target.files) holdFiles(target); else watchFiles((dataTransfer || clipboardData)?.files ?? []); };
  for (const type of ['input', 'change', 'drop', 'paste']) addEventListener(type, chosen, true);
}

// Whether the content of a chosen file is gone. A file from disk cannot be read any more after another program has changed,
// moved or deleted it. Programs that read the whole file then report all kinds of errors, so this asks for one byte.
export async function isGone(file) {
  try { if (file instanceof Blob) await file.slice(0, 1).arrayBuffer(); return await hasChanged(file); } catch { return true; }
}
export const goneNote = (names, { many = false, again = 'Open' } = {}) => `${names} can no longer be read, because ${many ? 'they were' : 'it was'} changed, moved or deleted. ${again} ${many ? 'them' : 'it'} again.`;
// The same for the files that a tool was working with, or '' when all of them can be read.
export async function goneFiles(files) {
  const all = [...new Set(files)], gone = (await Promise.all(all.map(isGone))).flatMap((isLost, i) => isLost ? [all[i].name || 'The file'] : []), more = gone.length - 3;
  return gone.length ? goneNote(gone.length === 1 ? gone[0] : `${gone.slice(0, more > 0 ? 3 : -1).join(', ')} and ${more > 0 ? `${more} more file${more > 1 ? 's' : ''}` : gone.at(-1)}`, { many: gone.length > 1, again: 'Choose' }) : '';
}
