// Reads the file list of an ISO 9660 disc image, with the long names of its Rock Ridge or Joliet
// extension. Only the parts that are needed are read, so an image of several gigabytes works too.
import { bytesToBinary } from './decode.js';

const SECTOR = 2048, MAX_FOLDER = 2 ** 26, UDF = /BEA01|NSR0[23]/;
const latin = (bytes, start, end) => bytesToBinary(bytes.subarray(start, end));
const viewOf = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
function unixName(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('windows-1252').decode(bytes); }
}
const plainName = name => name.replace(/;\d*$/, '').replace(/(?<=.)\.$/, '');

// Extension fields behind the name of a directory record. `more` reads a part of the image.
async function systemUse(bytes, more) {
  const fields = [], visited = new Set();
  for (let next = null; ;) {
    for (let at = 0; at + 4 <= bytes.length && bytes[at + 2] >= 4 && at + bytes[at + 2] <= bytes.length; at += bytes[at + 2]) {
      const type = latin(bytes, at, at + 2), data = bytes.subarray(at + 4, at + bytes[at + 2]);
      if (type === 'ST') break;
      if (type === 'CE' && data.length >= 24) {
        const view = viewOf(data);
        next = [view.getUint32(0, true), view.getUint32(8, true), view.getUint32(16, true)];
      } else fields.push({ type, data });
    }
    if (!next || visited.has(next.join()) || visited.size > 100) return fields;
    visited.add(next.join());
    bytes = await more(...next);
    next = null;
  }
}
// The parts of a link target (SL) and of a name (NM) may be spread over several fields.
function linkTarget(fields) {
  const parts = [];
  let open = false;
  for (const { data } of fields.filter(field => field.type === 'SL')) {
    for (let at = 1; at + 2 <= data.length; at += 2 + data[at + 1]) {
      const flags = data[at], text = flags & 2 ? '.' : flags & 4 ? '..' : flags & 8 ? '' : unixName(data.subarray(at + 2, at + 2 + data[at + 1]));
      if (open) parts[parts.length - 1] += text; else parts.push(text);
      open = Boolean(flags & 1);
    }
  }
  return parts.length === 1 && !parts[0] ? '/' : parts.join('/');
}
function longName(fields) {
  const parts = fields.filter(field => field.type === 'NM' && !(field.data[0] & 6)).map(field => field.data.subarray(1));
  return parts.length ? unixName(new Uint8Array(parts.flatMap(part => [...part]))) : '';
}

// Date of a directory record: year since 1900, month, day, hour, minute, second, and the time zone in quarters of an hour.
function recordDate(record) {
  const [year, month, day, hour, minute, second] = record.subarray(18, 24);
  return month && day ? Date.UTC(1900 + year, month - 1, day, hour, minute, second) / 1000 - (record[24] << 24 >> 24) * 900 : undefined;
}

// `file` is a Blob. Returns
//   names    'Rock Ridge', 'Joliet' or 'ISO 9660', where the names were taken from
//   root     block of the main folder
//   entries  { name, type, size, mtime, extent, link, zisofs, interleaved, read }: `name` is the full path, `type`
//            is 'file', 'folder', 'link' or 'other', `mtime` is in seconds, or undefined when the image has no
//            date, and read() gives a Blob, or is null when the entry has no data that can be read
//            (`interleaved` files lie in pieces between other data, which is not supported)
//   udf      the image has a second list of files in UDF format, which is not read
//   cut      number of files and folders whose data is missing at the end of the image
export async function readIso(file) {
  const part = async (start, length) => new Uint8Array(await file.slice(start, start + length).arrayBuffer());
  let primary = null, joliet = null, udf = false;
  for (let sector = 16; sector < 64; sector++) {
    const bytes = await part(sector * SECTOR, SECTOR);
    const mark = latin(bytes, 1, 6);
    if (UDF.test(mark)) udf = true;
    else if (mark === 'CD001' && bytes.length === SECTOR) {
      if (bytes[0] === 1) primary ??= bytes;
      if (bytes[0] === 2 && /^%\/[@CE]/.test(latin(bytes, 88, 91))) joliet ??= bytes;
    } else if (mark !== 'TEA01' && mark !== 'BOOT2') break;
  }
  if (!primary) {
    if (udf) throw new Error('This image only has a UDF file system, which cannot be read here.');
    throw new Error('This does not look like an ISO 9660 image (no primary volume descriptor).');
  }
  const rootOf = volume => {
    const view = viewOf(volume);
    return { block: view.getUint16(128, true) || SECTOR, extent: view.getUint32(158, true) + volume[157], size: view.getUint32(166, true) };
  };
  // Records of one folder. `skip` is the number of bytes in front of the extension fields.
  async function records(folder, block, { wide = false, rock = false, skip = 0 } = {}) {
    const bytes = await part(folder.extent * block, Math.min(folder.size, MAX_FOLDER)), found = [];
    for (let at = 0; at + 34 <= bytes.length;) {
      const length = bytes[at];
      if (!length) { at = (Math.floor(at / SECTOR) + 1) * SECTOR; continue; }
      const nameLength = bytes[at + 32], record = bytes.subarray(at, at + length);
      if (length < 34 || 33 + nameLength > record.length) break;
      const view = viewOf(record), raw = record.subarray(33, 33 + nameLength);
      const special = nameLength === 1 && raw[0] < 2;
      const fields = rock ? await systemUse(record.subarray(33 + nameLength + (nameLength % 2 ? 0 : 1) + (special ? 0 : skip)), (extent, start, size) => part(extent * block + start, size)) : [];
      const name = special ? '' : wide ? plainName(new TextDecoder('utf-16be').decode(raw)) : longName(fields) || plainName(unixName(raw));
      found.push({ special, name, fields, extent: view.getUint32(2, true) + record[1], size: view.getUint32(10, true), mtime: recordDate(record), flags: record[25], interleaved: Boolean(record[26]) });
      at += length;
    }
    return { found, short: bytes.length < folder.size };
  }
  const own = rootOf(primary);
  const [first] = (await records({ ...own, size: Math.min(own.size, SECTOR) }, own.block, { rock: true })).found;
  const sharing = first?.fields.find(field => field.type === 'SP' && field.data[0] === 0xbe && field.data[1] === 0xef);
  const rock = Boolean(sharing);
  const { block, ...root } = rock || !joliet ? own : rootOf(joliet);
  const options = { rock, wide: !rock && Boolean(joliet), skip: sharing?.data[2] || 0 };
  const entries = [], visited = new Set();
  let cut = 0;
  const pending = [{ ...root, path: '', entry: null }];
  while (pending.length) {
    const folder = pending.pop();
    if (visited.has(folder.extent)) continue;
    visited.add(folder.extent);
    const { found, short } = await records(folder, block, options);
    if (short) cut++;
    const inside = [];
    let relocated = 0;
    for (let i = 0; i < found.length; i++) {
      const { special, name, fields, extent, size, mtime, flags, interleaved } = found[i];
      const field = type => fields.find(item => item.type === type)?.data;
      // Rock Ridge moves folders that lie too deep. CL marks the place where such a folder belongs.
      if (special) continue;
      if (field('RE')) { relocated++; continue; }
      const path = folder.path + (name || 'unnamed'), moved = field('CL');
      const entry = { name: path, type: 'file', size, mtime, extent, link: '', zisofs: false, interleaved, read: null };
      inside.push(entry);
      if (flags & 2 || moved) {
        const target = moved ? viewOf(moved).getUint32(0, true) : extent;
        const [self] = moved ? (await records({ extent: target, size: SECTOR }, block, options)).found : [{ size }];
        Object.assign(entry, { type: 'folder', extent: target, size: self?.size ?? 0 });
        pending.push({ extent: target, size: entry.size, path: path + '/', entry });
        continue;
      }
      const mode = field('PX') ? viewOf(field('PX')).getUint32(0, true) & 0o170000 : 0;
      if (field('SL')) { Object.assign(entry, { type: 'link', link: linkTarget(fields), size: 0 }); continue; }
      if (mode && mode !== 0o100000) { Object.assign(entry, { type: 'other', size: 0 }); continue; }
      // Files over 4 GB have several records in a row, and all but the last one say so.
      const pieces = [[extent, size]];
      for (let more = flags; more & 128 && found[i + 1];) { more = found[++i].flags; entry.interleaved ||= found[i].interleaved; pieces.push([found[i].extent, found[i].size]); entry.size += found[i].size; }
      entry.zisofs = latin(field('ZF') || new Uint8Array(), 0, 2) === 'pz';
      if (entry.interleaved) continue;
      if (pieces.some(([start, length]) => length && start * block + length > file.size)) { cut++; continue; }
      entry.read = () => new Blob(pieces.map(([start, length]) => file.slice(start * block, start * block + length)), { type: 'application/octet-stream' });
    }
    entries.push(...inside);
    // The folder that only exists to hold moved ones (rr_moved)
    if (relocated && !inside.length && folder.entry) entries.splice(entries.indexOf(folder.entry), 1);
  }
  // Folders come right in front of their contents.
  const key = entry => (entry.type === 'folder' ? entry.name + '/' : entry.name).split('/');
  const keys = new Map(entries.map(entry => [entry, key(entry)]));
  const { compare } = new Intl.Collator('en');
  entries.sort((a, b) => {
    const x = keys.get(a), y = keys.get(b);
    let i = 0;
    while (i < x.length && i < y.length && x[i] === y[i]) i++;
    return i === x.length || i === y.length ? x.length - y.length : compare(x[i], y[i]) || (x[i] < y[i] ? -1 : 1);
  });
  return { names: rock ? 'Rock Ridge' : options.wide ? 'Joliet' : 'ISO 9660', root: root.extent, entries, udf, cut };
}
