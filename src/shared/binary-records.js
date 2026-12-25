// Records in binary files (Avro, BSON, Parquet) and values from binary decoders as data that JSON can show. Files that are cut
// off or damaged give an error. No page access.
import { ExactNumber, exactNumber, parseJSON, shortInteger, stringifyJSON } from './numbers.js';
import { emptyObject, objectFrom } from './key-order.js';
import { crc32, inflateRaw } from './gzip.js';
import { asHex, dayExists, decoder } from '../tools/schema.js';

// Makes data for stringifyJSON and the tree view. Bytes become hex, dates become ISO text, and values that JSON would
// change or leave out become null (undefined) or text (NaN, Infinity). Maps become objects. With { loops: true } data that contains itself does so in the result as well.
export function plainData(value, { loops = false } = {}) {
  return plain(value, 0, loops ? new Map() : null);
}
function plain(value, depth, seen) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'bigint') return shortInteger(value);
  if (typeof value === 'function' || typeof value === 'symbol') return String(value);
  if (typeof value !== 'object' || value instanceof ExactNumber) return value;
  if (seen?.has(value)) return seen.get(value);
  if (depth > 500) throw new Error('This data is nested too deeply to be shown.');
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid date' : value.toISOString();
  if (value instanceof ArrayBuffer) return asHex(new Uint8Array(value));
  if (value instanceof Uint8Array || value instanceof DataView) return asHex(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  if (value instanceof RegExp || value instanceof Error) return String(value);
  if (Array.isArray(value) || ArrayBuffer.isView(value) || value instanceof Set) {
    const list = [];
    seen?.set(value, list);
    for (const item of value) list.push(plain(item, depth + 1, seen));
    return list;
  }
  const map = value instanceof Map, names = map ? mapNames(value, depth) : Object.keys(value), items = map ? [...value.values()] : value, copy = emptyObject(names);
  seen?.set(value, copy);
  names.forEach((name, i) => { copy[name] = plain(items[map ? i : name], depth + 1, seen); });
  return copy;
}
// The keys of a Map as texts. A binary map can hold both 1 and "1", a JSON object only one of them.
function mapNames(map, depth) {
  const names = new Set();
  for (const key of map.keys()) {
    let name = key !== null && typeof key === 'object' ? stringifyJSON(plain(key, depth + 1)).replace(/^"(.*)"$/, '$1') : String(key);
    while (names.has(name)) name += ` (${key === null ? 'null' : typeof key})`;
    names.add(name);
  }
  return [...names];
}

// 1275 with scale 2 is 12.75.
export function decimalText(whole, scale) {
  const digits = String(whole < 0n ? -whole : whole).padStart(scale + 1, '0'), point = digits.length - scale;
  return (whole < 0n ? '-' : '') + digits.slice(0, point) + (scale > 0 ? '.' + digits.slice(point) : '');
}
// A signed whole number with its highest byte first.
export function signedInteger(bytes) {
  return bytes.length ? BigInt.asIntN(bytes.length * 8, BigInt('0x' + asHex(bytes))) : 0n;
}

// --- Dates and times ---

// A date with the digits below a millisecond that Date cannot hold.
class LongDate extends Date {
  constructor(time, digits) { super(time); this.digits = digits; }
  toISOString() { return super.toISOString().replace('Z', this.digits + 'Z'); }
}
// dateFrom(6) makes dates from whole microseconds since 1970, dateFrom(9) from nanoseconds. The least is 3.
export const dateFrom = digits => {
  const unit = 10n ** BigInt(digits - 3);
  return count => {
    const rest = (count % unit + unit) % unit, time = Number((count - rest) / unit);
    return rest ? new LongDate(time, String(rest).padStart(digits - 3, '0')) : new Date(time);
  };
};
// A length of time, counted in milliseconds (3 digits), microseconds (6) or nanoseconds (9), such as 04:05:06.789.
function clockText(count, digits) {
  const unit = 10n ** BigInt(digits), seconds = count / unit, rest = count % unit, two = value => String(value).padStart(2, '0');
  const fraction = String(rest).padStart(digits, '0').replace(/^(\d{3})0+$/, '$1');
  return `${two(seconds / 3600n)}:${two(seconds / 60n % 60n)}:${two(seconds % 60n)}${rest ? '.' + fraction : ''}`;
}
// Decodes the time type of MessagePack. Times that are too far away for a Date become seconds since 1970.
export function messagePackTime(data) {
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  let seconds, nanos = 0n;
  if (data.length === 4) seconds = BigInt(view.getUint32(0));
  else if (data.length === 8) [seconds, nanos] = [view.getBigUint64(0) & (1n << 34n) - 1n, view.getBigUint64(0) >> 34n];
  else if (data.length === 12) [seconds, nanos] = [view.getBigInt64(4), BigInt(view.getUint32(0))];
  else throw new Error(`a time has ${data.length} ${data.length === 1 ? 'byte' : 'bytes'} instead of 4, 8 or 12.`);
  const total = seconds * 1000000000n + nanos, date = dateFrom(9)(total);
  return !Number.isNaN(date.getTime()) ? date : nanos ? exactNumber(decimalText(total, 9)) : shortInteger(seconds);
}

// --- CBOR ---

const isFraction = data => Array.isArray(data) && data.length === 2 && data.every(item => typeof item === 'bigint' || Number.isInteger(item));
// Decoders for cbor-x, which rounds or refuses these values when they hold whole numbers of 8 bytes.
export const cborTags = [
  // A date as text. Anything else, days and hours that do not exist, and times with more digits than a Date can hold, stay text.
  { tag: 0, decode: text => { const date = new Date(/^\d{4}-\d\d-\d\dT(?!24)[\d:]+(\.\d{1,3})?(Z|[+-]\d\d:\d\d)$/i.test(text) && dayExists(text) ? text : NaN); return Number.isNaN(date.getTime()) ? text : date; } },
  // Seconds since 1970, with all digits of a fraction. Times that are too far away for a Date, or so close to 1970
  // that they need more than 20 digits, stay numbers.
  { tag: 1, decode: seconds => {
    let date;
    if (typeof seconds === 'bigint') date = dateFrom(3)(seconds * 1000n);
    else if (Math.abs(seconds) < 1e13 && typeof seconds === 'number') {
      for (let digits = 3; digits <= 20 && !date; digits++) {
        const text = seconds.toFixed(digits);
        if (Number(text) === seconds) date = dateFrom(digits)(BigInt(text.replace('.', '')));
      }
    }
    return date && !Number.isNaN(date.getTime()) ? date : seconds;
  } },
  // Decimal fractions: [-2, 1275] is 12.75.
  { tag: 4, decode: fraction => {
    if (!isFraction(fraction)) return fraction;
    const [exponent, whole] = fraction;
    return exactNumber(exponent <= 0 && exponent > -400 ? decimalText(BigInt(whole), -Number(exponent)) : `${whole}e${exponent}`);
  } },
  // Binary fractions: [-1, 3] is 3 * 2^-1. Those that do not fit into a Number are written like that.
  { tag: 5, decode: fraction => {
    if (!isFraction(fraction)) return fraction;
    const [exponent, whole] = fraction, factor = 2 ** Number(exponent), near = Number(whole), value = near * factor;
    return Number.isSafeInteger(near) && Number.isFinite(value) && value / factor === near ? value : `${whole} * 2^${exponent}`;
  } },
];

// --- Avro ---

const PRIMITIVES = ['null', 'boolean', 'int', 'long', 'float', 'double', 'bytes', 'string'];

// Reads an Avro object container file and returns { schema, records }.
export async function readAvro(file) {
  let bytes = file, view, pos = 4;
  const open = data => { bytes = data; view = new DataView(data.buffer, data.byteOffset, data.length); };
  open(file);
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'Obj\x01') throw new Error('Not an Avro object container file.');
  const take = count => {
    if (!(count >= 0)) throw new Error('This Avro file is damaged: it states a negative length.');
    if (pos + count > bytes.length) throw new Error('Unexpected end of Avro data. The file is cut off or damaged.');
    pos += count;
    return pos - count;
  };
  const readLong = () => {
    // Up to 7 bytes fit into a Number.
    let value = 0, factor = 1, byte;
    for (let i = 0; i < 7; i++, factor *= 128) {
      byte = bytes[take(1)];
      value += (byte & 127) * factor;
      if (byte < 128) return value % 2 ? -(value + 1) / 2 : value / 2;
    }
    let long = BigInt(value);
    for (let shift = 49n; byte > 127; shift += 7n) {
      if (shift > 63n) throw new Error('This Avro file is damaged: a number is longer than 64 bits.');
      byte = bytes[take(1)];
      long |= BigInt(byte & 127) << shift;
    }
    return shortInteger(BigInt.asIntN(64, long >> 1n ^ -(long & 1n)));
  };
  const readBytes = () => { const from = take(Number(readLong())); return bytes.subarray(from, pos); };
  const readString = () => decoder.decode(readBytes());
  // Lists and maps come in blocks. A negative count is followed by the size of the block in bytes.
  const readBlocks = read => {
    for (;;) {
      let count = Number(readLong()), end;
      if (!count) return;
      if (count < 0) {
        const size = Number(readLong());
        count = -count;
        end = pos + size;
        pos = take(size);
      }
      readItems(count, read);
      if (end !== undefined && pos !== end) throw new Error('This Avro file is damaged: a block does not end where it should.');
    }
  };
  const readItems = (count, read) => {
    const from = pos;
    for (let i = 0; i < count; i++) {
      read();
      if (i > 1e6 && pos === from) throw new Error('This Avro file is damaged: it states too many empty items.');
    }
  };
  const names = new Map();
  // Turns a schema into a function that reads one value.
  function reader(schema, space = '') {
    if (Array.isArray(schema)) {
      const branches = schema.map(branch => reader(branch, space));
      return () => {
        const index = readLong();
        if (!branches[index]) throw new Error('This Avro file is damaged: a union refers to a type that it does not have.');
        return branches[index]();
      };
    }
    if (typeof schema === 'string') {
      if (!PRIMITIVES.includes(schema)) {
        const named = names.get(space && !schema.includes('.') ? space + '.' + schema : schema) || names.get(schema);
        if (!named) throw new Error('Unsupported Avro type: ' + schema);
        return () => named.read();
      }
      schema = { type: schema };
    }
    const type = schema?.type;
    if (type && typeof type === 'object') return reader(type, space);
    const decimal = schema?.logicalType === 'decimal' ? data => decimalText(signedInteger(data), schema.scale || 0) : asHex;
    const named = {};
    if (['record', 'error', 'enum', 'fixed'].includes(type)) {
      const name = String(schema.name ?? '');
      space = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : schema.namespace ?? space;
      names.set(name.includes('.') || !space ? name : space + '.' + name, named);
    }
    switch (type) {
      case 'null': return () => null;
      case 'boolean': return () => { const byte = bytes[take(1)]; if (byte > 1) throw new Error('This Avro file is damaged: a boolean is neither true nor false.'); return byte === 1; };
      case 'int': case 'long': return readLong;
      case 'float': return () => view.getFloat32(take(4), true);
      case 'double': return () => view.getFloat64(take(8), true);
      case 'bytes': return () => decimal(readBytes());
      case 'string': return readString;
      case 'fixed': return named.read = () => { const from = take(schema.size); return decimal(bytes.subarray(from, pos)); };
      case 'enum': return named.read = () => { const index = readLong(); if (typeof schema.symbols?.[index] !== 'string') throw new Error('This Avro file is damaged: an enum value is out of range.'); return schema.symbols[index]; };
      case 'array': { const item = reader(schema.items, space); return () => { const list = []; readBlocks(() => list.push(item())); return list; }; }
      case 'map': { const item = reader(schema.values, space); return () => { const map = []; readBlocks(() => { map.push([readString(), item()]); }); return objectFrom(map); }; }
      case 'record': case 'error': {
        const fields = schema.fields.map(field => [field.name, reader(field.type, space)]);
        return named.read = () => { const record = Object.create(null); for (const [name, read] of fields) record[name] = read(); return record; };
      }
      default:
        // A type that was defined before, with further attributes: {"type":"Address"}.
        if (typeof type === 'string') return reader(type, space);
        throw new Error('Unsupported Avro type: ' + JSON.stringify(schema));
    }
  }

  const meta = Object.create(null);
  readBlocks(() => { meta[readString()] = readBytes(); });
  if (!meta['avro.schema']) throw new Error('Avro header has no avro.schema metadata.');
  const codec = decoder.decode(meta['avro.codec'] ?? new Uint8Array()) || 'null';
  const unpack = {
    null: data => data,
    deflate: inflateRaw,
    zstandard: async data => (await import('./unpack.js')).unzstd(data),
    snappy: async data => {
      const { snappyUncompress } = await import('hyparquet');
      let size = 0;
      for (let i = 0; i < 5; i++) { size += (data[i] & 127) * 2 ** (7 * i); if (data[i] < 128) break; }
      // Snappy writes at most 64 bytes for 3 bytes. The last 4 bytes are a checksum of the result.
      const packed = data.subarray(0, -4), output = new Uint8Array(size <= data.length * 32 ? size : 0);
      snappyUncompress(packed, output);
      if (new DataView(data.buffer, data.byteOffset + packed.length, 4).getUint32(0) !== crc32(output)) throw new Error('The checksum is wrong.');
      return output;
    },
  }[codec];
  if (!unpack) throw new Error(`This Avro file is compressed with ${codec}, which cannot be read here. Files without compression and with deflate, snappy or zstandard can.`);
  const sync = bytes.slice(take(16), pos), schema = JSON.parse(decoder.decode(meta['avro.schema'])), read = reader(schema), records = [];
  while (pos < file.length) {
    const count = Number(readLong()), size = Number(readLong()), from = take(size), next = take(16) + 16;
    if (sync.some((byte, i) => byte !== file[from + size + i])) throw new Error('Avro sync marker mismatch. The file is damaged.');
    if (count < 0) throw new Error('This Avro file is damaged: it states a negative number of records.');
    let data;
    try { data = await unpack(file.subarray(from, from + size)); }
    catch (error) { throw new Error(`The ${codec} data in this Avro file could not be unpacked. ${error.message}`); }
    open(data);
    pos = 0;
    readItems(count, () => records.push(read()));
    if (pos !== data.length) throw new Error('This Avro file is damaged: a block does not end where it should.');
    open(file);
    pos = next;
  }
  return { schema, codec, records };
}

// --- BSON ---

// The 16 bytes of a Decimal128 value as text, such as 12.75 or 1.5E+30.
export function decimal128Text(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, 16), high = view.getBigUint64(8, true), sign = high >> 63n ? '-' : '';
  const top = Number(high >> 58n & 31n);
  if (top === 31) return 'NaN';
  if (top === 30) return sign + 'Infinity';
  const large = top >= 24, exponent = Number(high >> (large ? 47n : 49n) & 0x3fffn) - 6176;
  let whole = large ? 0n : (high & (1n << 49n) - 1n) << 64n | view.getBigUint64(0, true);
  // Larger values are not allowed and count as 0.
  if (whole >= 10n ** 34n) whole = 0n;
  const digits = String(whole), shown = exponent + digits.length - 1;
  if (exponent <= 0 && shown >= -6) return sign + decimalText(whole, -exponent);
  return `${sign}${digits[0]}${digits.length > 1 ? '.' + digits.slice(1) : ''}E${shown < 0 ? '' : '+'}${shown}`;
}

// Reads all documents of a BSON file. mongodump writes them one after the other.
export function readBSON(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), documents = [];
  let pos = 0, end = 0;
  const damaged = reason => { throw new Error(`Document ${documents.length + 1} in this BSON file is cut off or damaged: ${reason}.`); };
  const take = count => {
    if (count < 0 || pos + count > end) damaged('a value runs past its end');
    pos += count;
    return pos - count;
  };
  const readInt = () => view.getInt32(take(4), true);
  const readName = () => {
    const from = pos, stop = bytes.indexOf(0, pos);
    if (stop < 0 || stop >= end) damaged('a name has no end');
    pos = stop + 1;
    return decoder.decode(bytes.subarray(from, stop));
  };
  const readText = () => {
    const count = readInt();
    if (count < 1) damaged('a text has no length');
    const from = take(count);
    if (bytes[pos - 1]) damaged('a text has no end');
    return decoder.decode(bytes.subarray(from, pos - 1));
  };
  const readBytes = count => bytes.subarray(take(count), pos);
  // Runs read() on a part that starts with its own length, and checks that it fills that part.
  const readPart = read => {
    const outer = end, from = pos, count = readInt();
    if (count < 5 || from + count > outer) damaged('its length does not fit');
    end = from + count;
    const value = read();
    if (pos !== end) damaged('a part does not end where it should');
    end = outer;
    return value;
  };
  const readEntries = add => readPart(() => {
    for (let type = bytes[take(1)]; type; type = bytes[take(1)]) add(readName(), readValue(type));
  });
  const readDocument = () => { const output = []; readEntries((name, value) => { output.push([name, value]); }); return objectFrom(output); };
  const readValue = type => {
    switch (type) {
      case 0x01: return view.getFloat64(take(8), true);
      case 0x02: case 0x0e: case 0x0d: return readText();
      case 0x03: return readDocument();
      case 0x04: { const list = []; readEntries((name, value) => list.push(value)); return list; }
      case 0x05: {
        const count = readInt(), kind = bytes[take(1)], data = readBytes(count);
        // The old form of binary data repeats its length.
        return asHex(kind === 2 && count >= 4 && new DataView(data.buffer, data.byteOffset, 4).getInt32(0, true) === count - 4 ? data.subarray(4) : data);
      }
      case 0x06: case 0x0a: return null;
      case 0x07: return asHex(readBytes(12));
      case 0x08: { const byte = bytes[take(1)]; if (byte > 1) damaged('a boolean is neither true nor false'); return byte === 1; }
      case 0x09: {
        const time = view.getBigInt64(take(8), true), date = new Date(Number(time));
        return Number.isNaN(date.getTime()) ? { $date: shortInteger(time) } : date.toISOString();
      }
      case 0x0b: { const pattern = readName(); return `/${pattern}/${readName()}`; }
      case 0x0c: return { $ref: readText(), $id: asHex(readBytes(12)) };
      case 0x0f: return readPart(() => ({ $code: readText(), $scope: readDocument() }));
      case 0x10: return readInt();
      case 0x11: { const from = take(8); return `${view.getUint32(from + 4, true)}:${view.getUint32(from, true)}`; }
      case 0x12: return shortInteger(view.getBigInt64(take(8), true));
      case 0x13: return decimal128Text(readBytes(16));
      case 0xff: return 'MinKey';
      case 0x7f: return 'MaxKey';
      default: return damaged('it has the unknown value type 0x' + type.toString(16).padStart(2, '0'));
    }
  };
  while (pos < bytes.length) {
    end = bytes.length;
    documents.push(readDocument());
  }
  return documents;
}

// --- Parquet ---

// The 12 bytes of an interval as text, such as 1 year 2 months 3 days 04:05:06.789.
function intervalText(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, 12), [months, days, time] = [0, 4, 8].map(at => view.getUint32(at, true));
  const parts = [[Math.floor(months / 12), 'year'], [months % 12, 'month'], [days, 'day']].filter(([count]) => count).map(([count, unit]) => `${count} ${unit}${count === 1 ? '' : 's'}`);
  if (time || !parts.length) parts.push(clockText(BigInt(time), 3));
  return parts.join(' ');
}
// A time of day, counted from midnight. 24:00:00 is allowed. Counts outside of a day stay numbers.
const timeOfDay = digits => {
  const day = 86400n * 10n ** BigInt(digits);
  return value => {
    const count = BigInt(value);
    return count < 0n || count > day ? value : clockText(count, digits);
  };
};
const parquetTypes = {
  TIME_MILLIS: () => timeOfDay(3),
  TIME_MICROS: () => timeOfDay(6),
  TIME: ({ logical_type: logical }) => timeOfDay({ MILLIS: 3, MICROS: 6, NANOS: 9 }[logical.unit]),
  DECIMAL: ({ name, scale, logical_type: logical }) => {
    const places = scale ?? logical?.scale ?? 0;
    if (places < 0 || places > 10000) throw new Error(`the number of decimal places of the column "${name}" is damaged.`);
    return value => new ExactNumber(decimalText(value instanceof Uint8Array ? signedInteger(value) : BigInt(value), places));
  },
  INTERVAL: () => value => value.length === 12 ? intervalText(value) : value,
  JSON: () => value => { const text = decoder.decode(value); try { return parseJSON(text, { written: true }); } catch { return text; } },
  BSON: () => value => { try { const documents = readBSON(value); return documents.length === 1 ? documents[0] : documents; } catch { return value; } },
};
// Takes a column from parquetSchema() of hyparquet and returns a function that makes the real values from what the
// package reads. The package rounds decimals and long numbers in JSON, returns times of day as a bare count, refuses
// intervals and BSON, and turns the keys of maps into text. So this removes these types from the schema:
// call it for every column before reading. Maps become Map.
export function parquetValue(node, unwrap = false) {
  const { element, children } = node, type = element.converted_type, logical = element.logical_type?.type;
  const [child] = children, repeated = child?.element.repetition_type === 'REPEATED';
  let read = value => value;
  // The package decodes the parts of a VARIANT by itself.
  if (logical === 'VARIANT') return read;
  if (!child) {
    const name = Object.hasOwn(parquetTypes, type) ? type : logical;
    if (Object.hasOwn(parquetTypes, name)) {
      read = parquetTypes[name](element);
      delete element.converted_type;
    }
  } else if (unwrap && children.length === 1) read = parquetValue(child);
  // The package returns the items of a list without the groups around them.
  else if (type === 'LIST' && children.length === 1 && repeated && child.children.length < 2) read = parquetValue(child, true);
  else if (type === 'MAP' && children.length === 1 && repeated && child.children.length === 2) {
    const [key, item] = child.children, entries = parquetValue(child);
    delete element.converted_type;
    read = value => new Map(entries(value[child.element.name]).map(entry => [entry[key.element.name], entry[item.element.name]]));
  } else {
    const fields = children.map(field => [field.element.name, parquetValue(field)]);
    read = value => objectFrom(fields.map(([name, readField]) => [name, readField(value[name])]));
  }
  const readOne = value => value === null || value === undefined ? null : read(value);
  return element.repetition_type === 'REPEATED' ? list => list.map(readOne) : readOne;
}
