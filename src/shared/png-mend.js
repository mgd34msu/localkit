// PNG files whose pixels are all there although something else in them is wrong or missing. Browsers check that differently:
// Firefox and Safari leave out the last row of pixels when the checksum behind the packed pixels is wrong, and most of a
// picture can be missing when the one of a single part is.
import { crc32, gunzipParts, inflateStart } from './gzip.js';

const IDAT = 0x49444154, IEND = 0x49454e44, IHDR = 0x49484452, SIGNATURE = 8;

// The parts of the file up to its end mark, or as far as it goes: { name, data, named, fits }.
function partsOf(bytes, view) {
  const parts = [];
  for (let at = SIGNATURE, size; at + 8 < bytes.length; at += size + 12) {
    size = view.getUint32(at);
    const end = at + 8 + size, name = view.getUint32(at + 4), named = bytes.subarray(at + 4, end);
    parts.push({ name, data: bytes.subarray(at + 8, end), named, fits: end + 4 <= bytes.length && crc32(named) === view.getUint32(end) });
    if (name === IEND) break;
  }
  return parts;
}
// The number of bytes that the pixels need when they are unpacked
function neededBytes(bytes, view) {
  const width = view.getUint32(16), height = view.getUint32(20), bits = bytes[24] * [1, 0, 3, 1, 2, 0, 4][bytes[25]];
  // The first pixel and the distances of the pixels in each round. An interlaced picture is stored in seven.
  const rounds = bytes[28] ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  return rounds.reduce((sum, [x, y, across, down]) => {
    const columns = Math.ceil((width - x) / across), rows = Math.ceil((height - y) / down);
    return columns > 0 && rows > 0 ? sum + rows * (1 + Math.ceil(columns * bits / 8)) : sum;
  }, 0);
}
// Unpacks data and returns { count, sum, isClean }: how much it is, its Adler-32 checksum, and whether nothing was wrong. With
// more than `most` bytes it stops there and returns { isFull: true }.
async function unpacked(data, format, most) {
  let count = 0, a = 1, b = 0;
  try {
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream(format)).getReader();
    for (let step; !(step = await reader.read()).done;) {
      const { value } = step;
      count += value.length;
      if (count > most) { reader.cancel().catch(() => {}); return { count, isClean: false, isFull: true }; }
      if (format === 'deflate') continue; // That one checks the sum itself.
      for (let at = 0; at < value.length;) {
        for (const end = Math.min(value.length, at + 3800); at < end; at++) { a += value[at]; b += a; }
        a %= 65521; b %= 65521;
      }
    }
    return { count, sum: (b << 16 | a) >>> 0, isClean: true };
  } catch { return { count, isClean: false }; }
}
function partOf(name, data) {
  const part = new Uint8Array(data.length + 12), view = new DataView(part.buffer);
  view.setUint32(0, data.length);
  view.setUint32(4, name);
  part.set(data, 8);
  view.setUint32(data.length + 8, crc32(part.subarray(4, data.length + 8)));
  return part;
}
// The first `size` bytes of what is packed in data, packed again
async function packedStart(data, size) {
  const rest = { left: size }, cut = new TransformStream({
    transform(part, to) {
      to.enqueue(part.subarray(0, rest.left));
      rest.left -= Math.min(rest.left, part.length);
      if (!rest.left) to.terminate();
    },
  });
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate')).pipeThrough(cut).pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
}
// Returns a file that every browser draws whole: `bytes` itself when nothing is wrong with them, else a new one with the same
// packed pixels, and null when pixels are missing.
export async function mendedPNG(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(12) !== IHDR) return bytes; // a kind of its own that Apple's programs write
  const parts = partsOf(bytes, view), pixels = parts.filter(({ name }) => name === IDAT), needed = neededBytes(bytes, view);
  let packed = new Uint8Array(await new Blob(pixels.map(({ data }) => data)).arrayBuffer());
  if ((packed[0] & 15) !== 8 || (packed[0] << 8 | packed[1]) % 31) return null;
  // A few bytes behind the pixels are no fault, but a small file can stand for more of them than anyone wants to wait for.
  const most = needed + 2 ** 24;
  let { count, isClean, isFull } = await unpacked(packed, 'deflate', most);
  if (isClean && count < needed) return null;
  if (isClean && parts.at(-1).name === IEND && parts.every(({ fits }) => fits)) return bytes;
  if (isFull) {
    packed = await packedStart(packed, needed);
    count = needed;
  } else if (!isClean) {
    const raw = await unpacked(packed.subarray(2, -4), 'deflate-raw', most);
    if (raw.isClean) {
      count = raw.count;
      new DataView(packed.buffer).setUint32(packed.length - 4, raw.sum);
    } else {
      // The checksum is not there as a whole, or other bytes follow it. The browser does not say how far it came, so the own
      // reader does it.
      if (raw.isFull) return null;
      // The start of a gzip file instead of the own one. The length at the end of one is missing, so the reader stops behind
      // the data of a cut-off file and hands over what it has read.
      const data = new Uint8Array(packed.length + 8);
      data.set([0x1f, 0x8b, 8]);
      data.set(packed.subarray(2), 10);
      const read = await gunzipParts(data).then(({ bytes }) => bytes, error => error.data || inflateStart(data.subarray(10)).catch(() => null));
      if (!(read?.length >= needed)) return null;
      count = read.length;
      packed = new Uint8Array(await new Response(new Blob([read.subarray(0, needed)]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
    }
    if (count < needed) return null;
  }
  // The size of the picture is only sure when it fits the pixels.
  if (!parts[0].fits && count !== needed) return null;
  const first = parts.indexOf(pixels[0]);
  // Browsers skip what they do not need when its checksum is wrong. The names of such parts begin with a small letter.
  const kept = parts.filter(({ name, fits }) => name !== IDAT && name !== IEND && (fits || !(name & 0x20000000)));
  const file = [bytes.subarray(0, SIGNATURE), ...kept.filter(part => parts.indexOf(part) < first).map(({ name, data }) => partOf(name, data)), partOf(IDAT, packed), ...kept.filter(part => parts.indexOf(part) > first).map(({ name, data }) => partOf(name, data)), partOf(IEND, new Uint8Array(0))];
  return new Uint8Array(await new Blob(file).arrayBuffer());
}
