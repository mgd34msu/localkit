// Compares two files piece by piece, so that files of any size need little memory.
const PIECE = 4 * 1024 * 1024, SHOWN = 16, GAP = 4;
const HEX = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, '0'));
function hexAt(bytes, from) {
  let out = '';
  for (let i = from; i < from + SHOWN && i < bytes.length; i++) out += HEX[bytes[i]];
  return out;
}

// Returns { differing, ranges, count }. `differing` is the exact number of bytes that differ, where the
// tail of a longer file counts as different. `ranges` holds [offset, length, first bytes of a, first
// bytes of b]; ranges with up to four equal bytes between them are joined. At most `limit` ranges are
// kept, and `count` is the number of all.
export async function differingRanges(a, b, { limit = 1000000, progress } = {}) {
  const size = Math.max(a.size, b.size), shared = Math.min(a.size, b.size);
  const read = async (file, from, to) => new Uint8Array(await file.slice(from, to).arrayBuffer());
  const ranges = [];
  let differing = size - shared, count = 0, start = -1, end = 0, first = '', second = '';
  const close = () => {
    if (start < 0) return;
    if (count++ < limit) {
      const length = end - start, bytes = Math.min(length, SHOWN) * 2;
      ranges.push([start, length, first.slice(0, bytes) || '(missing)', second.slice(0, bytes) || '(missing)']);
    }
    start = -1;
  };
  for (let base = 0; base < shared; base += PIECE) {
    progress?.(base, size);
    // A few bytes more than needed, for the first bytes of a range at the end of the piece.
    const [left, right] = await Promise.all([read(a, base, base + PIECE + SHOWN), read(b, base, base + PIECE + SHOWN)]);
    const length = Math.min(PIECE, shared - base), whole = length & ~3;
    const [leftWords, rightWords] = [left, right].map(bytes => new Uint32Array(bytes.buffer, 0, whole / 4));
    for (let i = 0; i < length; i++) {
      // Equal parts are skipped four bytes at a time.
      if (!(i & 3)) while (i < whole && leftWords[i >> 2] === rightWords[i >> 2]) i += 4;
      if (i === length || left[i] === right[i]) continue;
      differing++;
      const at = base + i;
      if (start >= 0 && at - end > GAP) close();
      if (start < 0) {
        start = at;
        if (count < limit) { first = hexAt(left, i); second = hexAt(right, i); }
      }
      end = at + 1;
    }
  }
  if (size > shared) {
    if (start >= 0 && shared - end > GAP) close();
    if (start < 0) {
      start = shared;
      [first, second] = (await Promise.all([read(a, shared, shared + SHOWN), read(b, shared, shared + SHOWN)])).map(bytes => hexAt(bytes, 0));
    }
    end = size;
  }
  close();
  return { differing, ranges, count };
}
