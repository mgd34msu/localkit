// Gzip for whole files. The browser's own reader stops with an error when a file holds several
// joined gzip parts (cat a.gz b.gz, bgzip, some backup programs), so those are read here.
const CUT = 'This gzip file is cut off, so part of its data is missing.';
const DAMAGED = 'This gzip file is damaged.';

const viaStream = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
export const isGzip = bytes => bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 8;

// The functions below that unpack data are generators, so that a large file can let the page respond in between.
function finish(steps) {
  let step;
  do step = steps.next(); while (!step.done);
  return step.value;
}
async function finishCalmly(steps, signal) {
  for (let since = performance.now(); ;) {
    const step = steps.next();
    if (step.done) return step.value;
    if (performance.now() - since < 40) continue;
    await new Promise(resolve => setTimeout(resolve));
    signal?.throwIfAborted();
    since = performance.now();
  }
}
const PAUSE = 2 ** 20;

// Returns the data of all parts and the number of bytes after the last part that are not gzip. When the file is cut
// off, the error has the data in front of the cut as `data`.
export async function gunzip(bytes, { signal } = {}) {
  if (!isGzip(bytes)) throw new Error('This is not a gzip file.');
  try { return { bytes: await viaStream(bytes, new DecompressionStream('gzip')), ignored: 0 }; }
  catch { signal?.throwIfAborted(); return gunzipParts(bytes, { signal }); }
}
// Raw deflate data that other bytes may follow. They are ignored; the browser's own reader stops at them.
export async function inflateStart(bytes) {
  try { return await viaStream(bytes, new DecompressionStream('deflate-raw')); }
  catch {
    const out = { data: new Uint8Array(Math.max(1024, bytes.length * 4)), length: 0 };
    await finishCalmly(inflate(bytes, 0, out));
    return out.data.slice(0, out.length);
  }
}
export async function gunzipParts(bytes, { signal } = {}) {
  const out = { data: new Uint8Array(Math.max(1024, bytes.length * 4)), length: 0 };
  let at = 0;
  try {
    at = await finishCalmly(function* () {
      while (isGzip(bytes.subarray(at))) { at = yield* gunzipPart(bytes, at, out); yield; }
      return at;
    }(), signal);
  } catch (error) {
    if (error.message === CUT) error.data = out.data.subarray(0, out.length);
    throw error;
  }
  const rest = bytes.subarray(at);
  return { bytes: out.data.slice(0, out.length), ignored: rest.every(byte => byte === 0) ? 0 : rest.length };
}
// Reads one gzip part at `at`, appends its data to `out` and returns the position after it.
function* gunzipPart(bytes, at, out) {
  const flags = bytes[at + 3], start = out.length;
  if (flags & 0xe0) throw new Error(DAMAGED);
  at += 10;
  if (flags & 4) at += 2 + (bytes[at] | bytes[at + 1] << 8);
  for (const flag of [8, 16]) if (flags & flag) { while (at < bytes.length && bytes[at]) at++; at++; }
  if (flags & 2) at += 2;
  at = yield* inflate(bytes, at, out);
  if (at + 8 > bytes.length) throw new Error(CUT);
  const trailer = new DataView(bytes.buffer, bytes.byteOffset + at, 8);
  let sum = 0;
  for (let i = start; i < out.length; i += PAUSE) { sum = crc32(out.data.subarray(i, Math.min(i + PAUSE, out.length)), sum); yield; }
  if (trailer.getUint32(4, true) !== (out.length - start) % 2 ** 32 || trailer.getUint32(0, true) !== sum) throw new Error(DAMAGED);
  return at + 8;
}
// The same without waiting, for small pieces such as the pages of a Parquet file.
export function gunzipNow(bytes) {
  const out = { data: new Uint8Array(Math.max(1024, bytes.length * 4)), length: 0 };
  let at = 0;
  if (!isGzip(bytes)) throw new Error('This is not a gzip file.');
  while (isGzip(bytes.subarray(at))) at = finish(gunzipPart(bytes, at, out));
  return out.data.slice(0, out.length);
}
// Raw deflate data without a header, as in Avro files. Throws when it is cut off or followed by other bytes.
export function inflateRaw(bytes) {
  const out = { data: new Uint8Array(Math.max(1024, bytes.length * 4)), length: 0 };
  if (finish(inflate(bytes, 0, out)) !== bytes.length) throw new Error('This compressed data is damaged.');
  return out.data.slice(0, out.length);
}

let crcTable;
// `before` is the checksum of the bytes in front of these.
export function crc32(bytes, before = 0) {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n; });
  let crc = ~before;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ crc >>> 8;
  return ~crc >>> 0;
}

// Raw deflate data (RFC 1951). Appends to `out` and returns the position after the last block.
const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCE_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
// Lookup table: the next bits of the input give symbol * 16 + code length.
function codeTable(lengths) {
  const size = Math.max(...lengths), table = new Uint16Array(1 << size);
  for (let length = 1, code = 0; length <= size; length++, code <<= 1) {
    for (let symbol = 0; symbol < lengths.length; symbol++) {
      if (lengths[symbol] !== length) continue;
      if (code >= 1 << length) throw new Error(DAMAGED);
      let reversed = 0;
      for (let i = 0; i < length; i++) reversed |= (code >> i & 1) << length - 1 - i;
      for (let i = reversed; i < table.length; i += 1 << length) table[i] = symbol << 4 | length;
      code++;
    }
  }
  return table;
}
let fixedTables;
function* inflate(source, at, out) {
  let hold = 0, held = 0, final = 0;
  const bits = count => {
    while (held < count) {
      if (at >= source.length) throw new Error(CUT);
      hold |= source[at++] << held; held += 8;
    }
    const value = hold & (1 << count) - 1;
    hold >>>= count; held -= count;
    return value;
  };
  const symbol = table => {
    while (held < 15 && at < source.length) { hold |= source[at++] << held; held += 8; }
    const found = table[hold & table.length - 1], length = found & 15;
    if (length > held || (!length && at >= source.length)) throw new Error(CUT);
    if (!length) throw new Error(DAMAGED);
    hold >>>= length; held -= length;
    return found >> 4;
  };
  const room = count => {
    if (out.length + count <= out.data.length) return;
    const bigger = new Uint8Array(Math.max(out.length + count, out.data.length * 2));
    bigger.set(out.data.subarray(0, out.length));
    out.data = bigger;
  };
  const first = out.length;
  let pause = first + PAUSE;
  while (!final) {
    final = bits(1);
    const kind = bits(2);
    if (kind === 3) throw new Error(DAMAGED);
    if (kind === 0) {
      at -= held >> 3; hold = held = 0;
      const size = source[at] | source[at + 1] << 8, check = source[at + 2] | source[at + 3] << 8;
      if (at + 4 > source.length) throw new Error(CUT);
      if ((size ^ check) !== 0xffff) throw new Error(DAMAGED);
      at += 4;
      const there = source.subarray(at, at + size);
      room(there.length);
      out.data.set(there, out.length);
      out.length += there.length; at += size;
      if (at > source.length) throw new Error(CUT);
      if (out.length > pause) { pause = out.length + PAUSE; yield; }
      continue;
    }
    let codes, distances;
    if (kind === 1) [codes, distances] = fixedTables ??= [codeTable(Array.from({ length: 288 }, (_, i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)), codeTable(Array(30).fill(5))];
    else {
      const codeCount = bits(5) + 257, distanceCount = bits(5) + 1, orderCount = bits(4) + 4;
      const lengths = Array(19).fill(0);
      for (let i = 0; i < orderCount; i++) lengths[CODE_ORDER[i]] = bits(3);
      const lengthTable = codeTable(lengths), all = [];
      while (all.length < codeCount + distanceCount) {
        const value = symbol(lengthTable);
        if (value < 16) { all.push(value); continue; }
        if (value === 16 && !all.length) throw new Error(DAMAGED);
        const repeated = value === 16 ? all.at(-1) : 0;
        for (let n = value === 16 ? 3 + bits(2) : value === 17 ? 3 + bits(3) : 11 + bits(7); n > 0; n--) all.push(repeated);
      }
      if (all.length > codeCount + distanceCount) throw new Error(DAMAGED);
      codes = codeTable(all.slice(0, codeCount));
      distances = codeTable(all.slice(codeCount));
    }
    for (;;) {
      if (out.length > pause) { pause = out.length + PAUSE; yield; }
      const value = symbol(codes);
      if (value === 256) break;
      if (value < 256) { room(1); out.data[out.length++] = value; continue; }
      if (value > 285) throw new Error(DAMAGED);
      const length = LENGTH_BASE[value - 257] + bits(LENGTH_BITS[value - 257]);
      const step = symbol(distances);
      if (step > 29) throw new Error(DAMAGED);
      const distance = DISTANCE_BASE[step] + bits(step < 4 ? 0 : (step >> 1) - 1);
      if (distance > out.length - first) throw new Error(DAMAGED);
      room(length);
      for (let i = 0; i < length; i++, out.length++) out.data[out.length] = out.data[out.length - distance];
    }
  }
  return at - (held >> 3);
}
