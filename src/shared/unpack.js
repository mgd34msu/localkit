// Zstandard (RFC 8878) and LZ4 block data, as found inside Parquet and Avro files. No page access and no waiting.
import { xxhash64 } from 'hyparquet/src/xxhash.js';

const CUT = 'This compressed data is cut off.', DAMAGED = 'This compressed data is damaged.';
const need = (good, message = DAMAGED) => { if (!good) throw new Error(message); };
const topBit = value => 31 - Math.clz32(value);

// Output that grows. `start` is where the current frame begins: nothing may be copied from before it.
class Output {
  constructor(size) { this.data = new Uint8Array(size); this.length = 0; this.start = 0; }
  room(count) {
    if (this.length + count <= this.data.length) return;
    const bigger = new Uint8Array(Math.max(this.length + count, this.data.length * 2));
    bigger.set(this.data.subarray(0, this.length));
    this.data = bigger;
  }
  add(bytes, from = 0, end = bytes.length) {
    this.room(end - from);
    if (end - from > 32) this.data.set(bytes.subarray(from, end), this.length);
    else for (let to = this.length, i = from; i < end; i++) this.data[to++] = bytes[i];
    this.length += end - from;
  }
  fill(byte, count) { this.room(count); this.data.fill(byte, this.length, this.length += count); }
  copy(distance, count) {
    need(distance > 0 && distance <= this.length - this.start);
    this.room(count);
    const { data } = this;
    let to = this.length, from = to - distance;
    this.length += count;
    if (distance >= count && count > 32) data.copyWithin(to, from, from + count);
    else while (to < this.length) data[to++] = data[from++];
  }
  result() { return this.length === this.data.length ? this.data : this.data.slice(0, this.length); }
}

// Reads bits from the end of the bytes to their start. The highest set bit of the last byte only marks the end.
class BackwardBits {
  constructor(bytes) {
    need(bytes.length && bytes.at(-1), CUT);
    this.bytes = bytes;
    this.left = bytes.length * 8 - 8 + topBit(bytes.at(-1));
  }
  // The next `count` bits, up to 24, without moving on. Bits before the start are 0.
  peek(count) {
    let from = this.left - count, short = 0;
    if (from < 0) { short = -from; if (short >= count) return 0; count -= short; from = 0; }
    const { bytes } = this, at = from >> 3;
    return ((bytes[at] | bytes[at + 1] << 8 | bytes[at + 2] << 16 | bytes[at + 3] << 24) >>> (from & 7) & (1 << count) - 1) << short;
  }
  read(count) {
    if (count > 24) { const high = this.read(count - 16); return high * 65536 + this.read(16); }
    const value = this.peek(count);
    this.left -= count;
    return value;
  }
}

function fseTable(counts, log) {
  const size = 1 << log, symbols = new Uint8Array(size), bits = new Uint8Array(size), base = new Uint16Array(size), next = [];
  let high = size - 1, at = 0;
  counts.forEach((count, symbol) => { if (count === -1) { symbols[high--] = symbol; next[symbol] = 1; } else next[symbol] = count; });
  const step = (size >> 1) + (size >> 3) + 3;
  counts.forEach((count, symbol) => {
    for (let i = 0; i < count; i++) {
      symbols[at] = symbol;
      do at = at + step & size - 1; while (at > high);
    }
  });
  need(at === 0);
  for (let i = 0; i < size; i++) {
    const state = next[symbols[i]]++;
    bits[i] = log - topBit(state);
    base[i] = (state << bits[i]) - size;
  }
  return { log, symbols, bits, base };
}
// Reads a table description and returns the table and its length in bytes.
function readFseTable(bytes, maxLog, maxSymbol) {
  let at = 0;
  const peek = count => { let value = 0; for (let i = 0; i < count; i++) value |= ((bytes[at + i >> 3] ?? 0) >> (at + i & 7) & 1) << i; return value; };
  const log = peek(4) + 5, counts = [];
  at += 4;
  need(log <= maxLog);
  for (let left = 1 << log; left > 0;) {
    need(counts.length <= maxSymbol);
    const count = topBit(left + 1) + 1, low = (1 << count - 1) - 1, spare = (1 << count) - 2 - left;
    let value = peek(count);
    if ((value & low) < spare) { value &= low; at += count - 1; }
    else { if (value > low) value -= spare; at += count; }
    counts.push(--value);
    left -= Math.abs(value);
    need(left >= 0);
    if (value === 0) for (let more = 3; more === 3;) { more = peek(2); at += 2; for (let i = 0; i < more; i++) counts.push(0); }
  }
  need(counts.length <= maxSymbol + 1);
  const length = at + 7 >> 3;
  need(length <= bytes.length, CUT);
  return { table: fseTable(counts, log), length };
}

function readHuffmanTable(bytes) {
  need(bytes.length, CUT);
  const header = bytes[0], weights = [];
  let length = 1;
  if (header < 128) {
    length += header;
    need(length <= bytes.length, CUT);
    const { table, length: used } = readFseTable(bytes.subarray(1, length), 6, 12);
    const bits = new BackwardBits(bytes.subarray(1 + used, length));
    const states = [bits.read(table.log), bits.read(table.log)];
    for (let turn = 0; ; turn ^= 1) {
      need(weights.length < 255);
      weights.push(table.symbols[states[turn]]);
      states[turn] = table.base[states[turn]] + bits.read(table.bits[states[turn]]);
      if (bits.left < 0) { weights.push(table.symbols[states[turn ^ 1]]); break; }
    }
  } else {
    const count = header - 127;
    length += count + 1 >> 1;
    need(length <= bytes.length, CUT);
    for (let i = 0; i < count; i++) weights.push(i % 2 ? bytes[1 + (i >> 1)] & 15 : bytes[1 + (i >> 1)] >> 4);
  }
  const sum = weights.reduce((total, weight) => total + (weight ? 1 << weight - 1 : 0), 0);
  need(sum);
  const log = topBit(sum) + 1, rest = (1 << log) - sum;
  need(log <= 11 && (rest & rest - 1) === 0);
  weights.push(topBit(rest) + 1);
  const symbols = new Uint8Array(1 << log), bits = new Uint8Array(1 << log);
  let at = 0;
  for (let weight = 1; weight <= log; weight++) weights.forEach((value, symbol) => {
    if (value !== weight) return;
    symbols.fill(symbol, at, at + (1 << weight - 1));
    bits.fill(log + 1 - weight, at, at += 1 << weight - 1);
  });
  return { table: { log, symbols, bits }, length };
}
function readHuffman({ log, symbols, bits }, bytes, target) {
  const reader = new BackwardBits(bytes);
  for (let i = 0; i < target.length; i++) {
    const found = reader.peek(log);
    target[i] = symbols[found];
    reader.left -= bits[found];
  }
  need(reader.left === 0);
}

const bases = (first, bits) => bits.map((count, i) => { const value = first; first += 2 ** count; return value; });
const LITERAL_BITS = [...Array(16).fill(0), 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const MATCH_BITS = [...Array(32).fill(0), 1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const LITERAL_BASE = bases(0, LITERAL_BITS), MATCH_BASE = bases(3, MATCH_BITS);
const KINDS = [
  { max: 35, maxLog: 9, log: 6, counts: [4, 3, ...Array(11).fill(2), 1, 1, 1, ...Array(9).fill(2), 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1] },
  { max: 31, maxLog: 8, log: 5, counts: [1, 1, 1, 1, 1, 1, 2, 2, 2, ...Array(15).fill(1), -1, -1, -1, -1, -1] },
  { max: 52, maxLog: 9, log: 6, counts: [1, 4, 3, 2, 2, 2, 2, 2, 2, ...Array(37).fill(1), -1, -1, -1, -1, -1, -1, -1] },
];

function readLiterals(bytes, frame) {
  need(bytes.length, CUT);
  const type = bytes[0] & 3, format = bytes[0] >> 2 & 3;
  const head = count => { need(bytes.length >= count, CUT); let value = 0; for (let i = 0; i < count; i++) value += bytes[i] * 2 ** (8 * i); return value; };
  if (type < 2) {
    const size = format === 1 ? 2 : format === 3 ? 3 : 1, count = size === 1 ? bytes[0] >> 3 : head(size) >> 4;
    const end = size + (type ? 1 : count);
    need(end <= bytes.length, CUT);
    return { literals: type ? new Uint8Array(count).fill(bytes[size]) : bytes.subarray(size, end), length: end };
  }
  const size = Math.max(3, format + 2), width = [10, 10, 14, 18][format], value = head(size);
  const count = Math.floor(value / 16) % 2 ** width, packed = Math.floor(value / 2 ** (4 + width)), end = size + packed;
  need(end <= bytes.length, CUT);
  need(count <= 131072);
  let body = bytes.subarray(size, end);
  if (type === 2) { const { table, length } = readHuffmanTable(body); frame.huffman = table; body = body.subarray(length); }
  need(frame.huffman);
  const literals = new Uint8Array(count);
  if (!format) readHuffman(frame.huffman, body, literals);
  else {
    need(body.length >= 6, CUT);
    const part = count + 3 >> 2;
    let at = 6;
    for (let i = 0; i < 4; i++) {
      const next = i < 3 ? at + (body[i * 2] | body[i * 2 + 1] << 8) : body.length;
      need(next <= body.length && part * 3 <= count, CUT);
      readHuffman(frame.huffman, body.subarray(at, next), literals.subarray(part * i, i < 3 ? part * (i + 1) : count));
      at = next;
    }
  }
  return { literals, length: end };
}

function readBlock(bytes, frame, out) {
  const { literals, length } = readLiterals(bytes, frame);
  let at = length;
  need(at < bytes.length, CUT);
  let count = bytes[at++];
  if (count === 255) { count = (bytes[at] | bytes[at + 1] << 8) + 0x7f00; at += 2; }
  else if (count > 127) count = (count - 128 << 8) + bytes[at++];
  if (!count) { need(at === bytes.length); out.add(literals); return; }
  need(at < bytes.length, CUT);
  const modes = bytes[at++];
  need((modes & 3) === 0);
  const [literalTable, offsetTable, matchTable] = KINDS.map((kind, i) => {
    const mode = modes >> 6 - i * 2 & 3;
    if (mode === 0) return frame.tables[i] = kind.table ??= fseTable(kind.counts, kind.log);
    if (mode === 1) {
      need(at < bytes.length, CUT);
      need(bytes[at] <= kind.max);
      return frame.tables[i] = { log: 0, symbols: Uint8Array.of(bytes[at++]), bits: new Uint8Array(1), base: new Uint16Array(1) };
    }
    if (mode === 2) {
      const { table, length } = readFseTable(bytes.subarray(at), kind.maxLog, kind.max);
      at += length;
      return frame.tables[i] = table;
    }
    need(frame.tables[i]);
    return frame.tables[i];
  });
  const bits = new BackwardBits(bytes.subarray(at)), { repeats } = frame;
  let literal = bits.read(literalTable.log), offset = bits.read(offsetTable.log), match = bits.read(matchTable.log), used = 0;
  for (let i = 0; i < count; i++) {
    const offsetCode = offsetTable.symbols[offset], matchCode = matchTable.symbols[match], literalCode = literalTable.symbols[literal];
    let distance = 2 ** offsetCode + bits.read(offsetCode);
    const matchLength = MATCH_BASE[matchCode] + bits.read(MATCH_BITS[matchCode]);
    const literalLength = LITERAL_BASE[literalCode] + bits.read(LITERAL_BITS[literalCode]);
    // 1 to 3 stand for one of the last three distances.
    const which = distance > 3 ? 3 : distance - (literalLength ? 1 : 0);
    if (distance > 3) distance -= 3;
    else distance = which === 3 ? repeats[0] - 1 : repeats[which];
    if (which > 1) repeats[2] = repeats[1];
    if (which) { repeats[1] = repeats[0]; repeats[0] = distance; }
    if (i < count - 1) {
      literal = literalTable.base[literal] + bits.read(literalTable.bits[literal]);
      match = matchTable.base[match] + bits.read(matchTable.bits[match]);
      offset = offsetTable.base[offset] + bits.read(offsetTable.bits[offset]);
    }
    need(bits.left >= 0, CUT);
    need(used + literalLength <= literals.length);
    out.add(literals, used, used += literalLength);
    out.copy(distance, matchLength);
  }
  need(bits.left === 0);
  out.add(literals, used);
}

// Unpacks Zstandard data: one or more frames. Checks the size and the checksum that a frame states.
export function unzstd(bytes) {
  const out = new Output(Math.max(1024, bytes.length * 4)), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let at = 0;
  need(bytes.length >= 4, CUT);
  while (at < bytes.length) {
    need(at + 5 <= bytes.length, CUT);
    const magic = view.getUint32(at, true);
    at += 4;
    if ((magic & 0xfffffff0) >>> 0 === 0x184d2a50) { need(at + 4 <= bytes.length, CUT); at += 4 + view.getUint32(at, true); need(at <= bytes.length, CUT); continue; }
    need(magic === 0xfd2fb528, 'This is not Zstandard data.');
    const flags = bytes[at++], single = flags >> 5 & 1;
    need(!(flags & 8));
    if (!single) at++;
    const number = count => { let value = 0; need(at + count <= bytes.length, CUT); for (let i = 0; i < count; i++) value += bytes[at++] * 2 ** (8 * i); return value; };
    need(!number([0, 1, 2, 4][flags & 3]), 'This Zstandard data needs a dictionary, which is not part of the file.');
    const width = [single, 2, 4, 8][flags >> 6], size = width ? number(width) + (width === 2 ? 256 : 0) : null;
    const frame = { tables: [], repeats: [1, 4, 8] };
    out.start = out.length;
    for (let last = 0; !last;) {
      const head = number(3), count = head >> 3, type = head >> 1 & 3;
      last = head & 1;
      need(type < 3 && (type === 1 || at + count <= bytes.length), type < 3 ? CUT : DAMAGED);
      if (type === 1) { need(at < bytes.length, CUT); out.fill(bytes[at++], count); }
      else {
        const block = bytes.subarray(at, at += count);
        if (type) readBlock(block, frame, out); else out.add(block);
      }
    }
    const data = out.data.subarray(out.start, out.length);
    need(size === null || size === data.length);
    if (flags & 4) need(number(4) === Number(xxhash64(data) & 0xffffffffn));
  }
  return out.result();
}

// Unpacks one LZ4 block of `size` bytes. Also reads the variant of Hadoop, which puts sizes in front of each block.
export function unlz4(bytes, size) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  // Hadoop: [size][packed size][block] …, both numbers with the highest byte first.
  for (let at = 0, total = 0; at + 8 <= bytes.length;) {
    total += view.getUint32(at);
    at += 8 + view.getUint32(at + 4);
    if (at !== bytes.length) continue;
    if (total !== size) break;
    const out = new Output(size);
    for (at = 0; at < bytes.length;) { const count = view.getUint32(at), packed = view.getUint32(at + 4); out.add(lz4Block(bytes.subarray(at + 8, at += 8 + packed), count)); }
    return out.result();
  }
  return lz4Block(bytes, size);
}
function lz4Block(bytes, size) {
  const out = new Output(size);
  let at = 0;
  const longer = count => { if (count === 15) for (let byte = 255; byte === 255; count += byte) { need(at < bytes.length, CUT); byte = bytes[at++]; } return count; };
  while (at < bytes.length) {
    const token = bytes[at++], literals = longer(token >> 4);
    need(at + literals <= bytes.length, CUT);
    out.add(bytes.subarray(at, at += literals));
    if (at === bytes.length) break;
    need(at + 2 <= bytes.length, CUT);
    const distance = bytes[at] | bytes[at + 1] << 8;
    at += 2;
    out.copy(distance, longer(token & 15) + 4);
    need(out.length <= size);
  }
  need(out.length === size, CUT);
  return out.result();
}
