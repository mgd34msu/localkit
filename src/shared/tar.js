// Reads and writes TAR archives: ustar, PAX (POSIX 2001), GNU and the oldest form without a mark.
// Names are UTF-8. No page access, so Node can test it.
import { decodeText } from './decode.js';

const BLOCK = 512;
const encoder = new TextEncoder();
const cutAtZero = bytes => { const end = bytes.indexOf(0); return end < 0 ? bytes : bytes.subarray(0, end); };
const nameText = bytes => decodeText(cutAtZero(bytes), 'utf-8').text;
const ascii = bytes => String.fromCharCode(...bytes);
export const NO_TAR = 'No TAR entries were found. The file may not be a TAR archive.';

// Octal digits, or a binary number when the first bit is set (GNU, for sizes of 8 GB and more).
function numberAt(header, offset, length) {
  const field = header.subarray(offset, offset + length);
  if (field[0] & 0x80) {
    let value = field[0] & 0x40 ? -1 : 0;
    for (const [i, byte] of field.entries()) value = value * 256 + (i || value ? byte : byte & 0x7f);
    return value;
  }
  const digits = ascii(field).replace(/\0[\s\S]*$/, '').trim();
  return digits === '' ? 0 : /^[0-7]+$/.test(digits) ? parseInt(digits, 8) : NaN;
}
// The checksum counts its own field as spaces. Very old programs added signed bytes.
function checksumFits(header) {
  let sum = 0, signed = 0;
  for (let i = 0; i < BLOCK; i++) {
    const byte = i >= 148 && i < 156 ? 32 : header[i];
    sum += byte; signed += byte > 127 ? byte - 256 : byte;
  }
  const stored = numberAt(header, 148, 8);
  return stored === sum || stored === signed;
}
export const isTar = bytes => bytes.length >= BLOCK && bytes.subarray(0, BLOCK).some(byte => byte) && checksumFits(bytes.subarray(0, BLOCK));
const nextHeader = (bytes, at) => { while (at < bytes.length && !isTar(bytes.subarray(at, at + BLOCK))) at += BLOCK; return at; };
// Whether the first block is a header, or a damaged one: most of its fields still look like those of a header.
export function headerLike(bytes) {
  if (isTar(bytes)) return true;
  if (bytes.length < BLOCK || !bytes[0]) return false;
  const fields = [[100, 8], [108, 8], [116, 8], [124, 12], [136, 12], [148, 8]].filter(([at, length]) => /^ *[0-7]+[ \0]*$/.test(ascii(bytes.subarray(at, at + length)))).length;
  return fields + 2 * (ascii(bytes.subarray(257, 262)) === 'ustar') >= 4;
}
// Also true for an archive whose first header is damaged, if an intact one follows.
export const startsLikeTar = bytes => isTar(bytes) || headerLike(bytes) && nextHeader(bytes, BLOCK) < bytes.length;

// PAX records: "<length> <key>=<value>\n". The sparse map may repeat its keys, so it is a list.
function paxRecords(data, before = {}) {
  const records = { ...before };
  const map = [];
  for (let at = 0; at < data.length && data[at];) {
    const space = data.indexOf(32, at), length = Number(ascii(data.subarray(at, Math.min(space, at + 12))));
    const equals = data.indexOf(61, space);
    if (space < 0 || !Number.isInteger(length) || length < 5 || equals < 0 || equals >= at + length || at + length > data.length) throw new Error('The TAR archive is damaged: an extended header cannot be read.');
    const key = ascii(data.subarray(space + 1, equals)), value = data.subarray(equals + 1, at + length - 1);
    if (key === 'GNU.sparse.offset' || key === 'GNU.sparse.numbytes') map.push(Number(ascii(value)));
    else if (!value.length) delete records[key];
    else records[key] = decodeText(value, 'utf-8').text;
    at += length;
  }
  if (map.length) records['GNU.sparse.map'] = map.join(',');
  return records;
}
// Puts the stored pieces of a file with holes back in their places. `map` is offset, length, …
function fillHoles(stored, map, size, name) {
  if (size > 2 ** 31) throw new Error(`"${name}" is a file with holes that becomes ${size} bytes long, which is too large to unpack here.`);
  const out = new Uint8Array(size);
  let at = 0;
  for (let i = 0; i + 1 < map.length; i += 2) {
    const [offset, length] = [map[i], map[i + 1]];
    if (!(offset >= 0 && length >= 0 && offset + length <= size && at + length <= stored.length)) throw new Error(`The TAR archive is damaged: the list of holes in "${name}" is wrong.`);
    out.set(stored.subarray(at, at + length), offset);
    at += length;
  }
  return out;
}

// Lists an archive. Throws when it is not a TAR or when no entry can be read.
//   entries   { name, type, size, mtime (seconds), mode, link, read() }
//             type: 'file', 'folder', 'symlink', 'hardlink' or 'other' (devices, pipes)
//             read() returns the bytes. It is null for everything that has no content.
//             A hard link has the size and content of the file it points to.
//   complete  false when the end mark is missing, which can mean that entries are missing
//   problem   what is wrong with an archive that is cut off or damaged, else ''. The entries are the intact ones.
export function readTar(bytes) {
  const entries = [], byName = new Map();
  let at = 0, complete = false, problem = '', globals = {}, pax = null, longName = null, longLink = null;
  // As tar does, go on behind a damaged first header. A file without any header is no archive.
  if (!isTar(bytes) && (!bytes.subarray(0, BLOCK).some(byte => byte) || nextHeader(bytes, BLOCK) >= bytes.length)) throw new Error(NO_TAR);
  const last = () => entries.length ? ` after "${entries.at(-1).name}"` : '';
  try { while (at < bytes.length) {
    const header = bytes.subarray(at, at + BLOCK);
    if (header.every(byte => byte === 0)) { complete = header.length === BLOCK; break; }
    if (header.length < BLOCK) throw new Error(`The TAR archive is cut off${last()}.`);
    if (!checksumFits(header)) {
      // The content of the damaged entry follows. As tar does, go on with the next header.
      problem ||= `The TAR archive is damaged${last()}: a checksum is wrong, so files are missing from this list.`;
      pax = longName = longLink = null;
      at = nextHeader(bytes, at + BLOCK);
      continue;
    }
    const flag = header[156] ? String.fromCharCode(header[156]) : '0';
    const info = { ...globals, ...pax };
    const magic = ascii(header.subarray(257, 263));
    // GNU archives ("ustar" and a space) keep other data where ustar keeps the start of a long name.
    // LocalKit 1.1.0 wrote "ustar00" without the zero byte.
    const prefix = magic.startsWith('ustar') && magic[5] !== ' ' ? nameText(header.subarray(345, ascii(header.subarray(508, 512)) === 'tar\0' ? 476 : 500)) : '';
    const short = nameText(header.subarray(0, 100));
    const name = info['GNU.sparse.name'] ?? info.path ?? longName ?? (prefix ? prefix + '/' + short : short);
    const link = info.linkpath ?? longLink ?? nameText(header.subarray(157, 257));
    let size = 'LKxgX'.includes(flag) || info.size === undefined ? numberAt(header, 124, 12) : Number(info.size);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error(`The TAR archive is damaged: the size of "${name}" cannot be read.`);
    let start = at + BLOCK;
    // These kinds never have content, whatever their size field says.
    if ('23456'.includes(flag)) size = 0;
    // Some old programs give a hard link the size of its target but store no content.
    if (flag === '1' && size) { const next = bytes.subarray(start, start + BLOCK); if (next.length < BLOCK || next.every(byte => !byte) || checksumFits(next)) size = 0; }
    let map = null, realSize = size;
    if (flag === 'S') {
      map = [];
      for (let block = header, offset = 386, count = 4, more = 482; ; offset = 0, count = 21, more = 504) {
        for (let i = 0; i < count; i++) if (block[offset + i * 24]) map.push(numberAt(block, offset + i * 24, 12), numberAt(block, offset + i * 24 + 12, 12));
        if (!block[more]) break;
        block = bytes.subarray(start, start + BLOCK);
        if (block.length < BLOCK) throw new Error(`The TAR archive is cut off in "${name}".`);
        start += BLOCK;
      }
      realSize = numberAt(header, 483, 12);
    }
    if (start + size > bytes.length) throw new Error(`The TAR archive is cut off: "${name}" should have ${size} bytes, but only ${Math.max(0, bytes.length - start)} are there.`);
    let data = bytes.subarray(start, start + size);
    at = start + Math.ceil(size / BLOCK) * BLOCK;
    if (flag === 'L') { longName = nameText(data); continue; }
    if (flag === 'K') { longLink = nameText(data); continue; }
    if (flag === 'x' || flag === 'X') { pax = paxRecords(data); continue; }
    if (flag === 'g') { globals = paxRecords(data, globals); continue; }
    pax = longName = longLink = null;
    if ('VNA'.includes(flag)) continue; // Volume label and old GNU or Solaris extras
    if (info['GNU.sparse.major'] === '1') {
      let used = 0;
      const line = () => { const end = data.indexOf(10, used), value = Number(ascii(data.subarray(used, Math.min(end, used + 24)))); if (end < 0 || !Number.isSafeInteger(value)) throw new Error(`The TAR archive is damaged: the list of holes in "${name}" is wrong.`); used = end + 1; return value; };
      map = [];
      for (let count = line() * 2; count > 0; count--) map.push(line());
      data = data.subarray(Math.ceil(used / BLOCK) * BLOCK);
    } else if (info['GNU.sparse.map']) map = info['GNU.sparse.map'].split(',').map(Number);
    if (map && flag !== 'S') realSize = Number(info['GNU.sparse.realsize'] ?? info['GNU.sparse.size']);
    if (!Number.isSafeInteger(realSize) || realSize < 0) throw new Error(`The TAR archive is damaged: the size of "${name}" cannot be read.`);
    const type = flag === '5' || flag === 'D' ? 'folder' : flag === '2' ? 'symlink' : flag === '1' ? 'hardlink' : '346'.includes(flag) ? 'other' : name.endsWith('/') ? 'folder' : 'file';
    const entry = { name, type, size: type === 'file' ? realSize : 0, mtime: Number(info.mtime ?? numberAt(header, 136, 12)) || 0, mode: numberAt(header, 100, 8) & 0o7777, link: type === 'symlink' || type === 'hardlink' ? link : '', read: null };
    if (type === 'file') entry.read = map ? () => fillHoles(data, map, realSize, name) : () => data;
    const plain = name.replace(/^(\.?\/)+/, '');
    if (type === 'hardlink') {
      const target = byName.get(link.replace(/^(\.?\/)+/, ''));
      if (size) { entry.size = size; entry.read = () => data; }
      else if (target) { entry.size = target.size; entry.read = target.read; }
    }
    if (entry.read) byName.set(plain, entry);
    entries.push(entry);
  } } catch (error) {
    if (!entries.length) throw error;
    problem = [problem, error.message, 'Only the files before that place are listed.'].filter(Boolean).join(' ');
  }
  if (!entries.length) throw new Error(problem || NO_TAR);
  return { entries, complete, problem };
}

const shorten = (bytes, length) => { while (length > 0 && (bytes[length] & 0xc0) === 0x80) length--; return bytes.subarray(0, length); };
function tarHeader({ name, prefix = '', link = '', size, mode, mtime, flag }) {
  const header = new Uint8Array(BLOCK);
  const put = (offset, value) => header.set(typeof value === 'string' ? encoder.encode(value) : value, offset);
  const octal = (offset, length, value) => put(offset, Math.trunc(value).toString(8).padStart(length - 1, '0').slice(1 - length));
  put(0, name);
  octal(100, 8, mode); octal(108, 8, 0); octal(116, 8, 0); octal(124, 12, size);
  octal(136, 12, Math.min(8 ** 11 - 1, Math.max(0, mtime || 0)));
  put(148, '        '); put(156, flag); put(157, link); put(257, 'ustar\0' + '00'); put(345, prefix);
  put(148, header.reduce((sum, byte) => sum + byte).toString(8).padStart(6, '0') + '\0 ');
  return header;
}
const padding = size => new Uint8Array((BLOCK - size % BLOCK) % BLOCK);
// Writes an archive and returns its pieces, ready for new Blob(pieces).
// items: { name, data (Uint8Array), type: 'file' | 'folder' | 'symlink', link, mode, mtime (seconds) }
export function writeTar(items) {
  const pieces = [];
  for (const { name, data = new Uint8Array(0), type = 'file', link = '', mtime = 0, mode = type === 'folder' ? 0o755 : 0o644 } of items) {
    const full = type === 'folder' ? name.replace(/\/*$/, '/') : name;
    const path = encoder.encode(full), target = encoder.encode(link);
    const records = [];
    const fields = { name: path, link: target, size: type === 'file' ? data.length : 0, mode, mtime, flag: { file: '0', folder: '5', symlink: '2' }[type] };
    // Two header fields can hold 255 bytes when a slash lies in the right place. Windows reads
    // these fields in its own encoding, so names with other characters go into a PAX record too.
    const slash = path.indexOf(47, path.length - 101);
    const simple = path.every(byte => byte < 128);
    if (path.length > 100 && simple && slash > 0 && slash <= 155 && slash < path.length - 1) { fields.prefix = path.subarray(0, slash); fields.name = path.subarray(slash + 1); }
    else if (path.length > 100 || !simple) { records.push(['path', full]); fields.name = shorten(path, Math.min(100, path.length)); }
    if (target.length > 100 || target.some(byte => byte > 127)) { records.push(['linkpath', link]); fields.link = shorten(target, Math.min(100, target.length)); }
    if (records.length) {
      const extra = encoder.encode(records.map(([key, value]) => {
        const rest = encoder.encode(` ${key}=${value}\n`).length;
        let length = rest + 1;
        while (String(length).length + rest !== length) length = String(length).length + rest;
        return `${length} ${key}=${value}\n`;
      }).join(''));
      pieces.push(tarHeader({ name: 'PaxHeaders/entry', size: extra.length, mode: 0o644, mtime, flag: 'x' }), extra, padding(extra.length));
    }
    pieces.push(tarHeader(fields));
    if (fields.size) pieces.push(data, padding(data.length));
  }
  pieces.push(new Uint8Array(BLOCK * 2));
  return pieces;
}
