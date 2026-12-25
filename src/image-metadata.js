// Removes metadata from JPEG, PNG and WebP files without touching the image data. Only the blocks a
// viewer needs to draw the picture are kept. A rotation tag is written back on its own, because
// phone photos would otherwise display sideways.
const pngHeader = [137, 80, 78, 71, 13, 10, 26, 10];
const keepPNG = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND', 'CgBI', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'cICP', 'mDCV', 'mDCv', 'cLLI', 'cLLi',
  'bKGD', 'pHYs', 'acTL', 'fcTL', 'fdAT',
]);
const keepWebP = new Set(['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);

function ascii(bytes, begin, end) {
  return String.fromCharCode(...bytes.subarray(begin, end));
}
const sameBytes = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);

// Reads the rotation (2 to 8) from EXIF data that starts at its TIFF header. Returns 1 when there is none.
function orientationOf(bytes) {
  const order = ascii(bytes, 0, 2);
  if (bytes.length < 14 || !['II', 'MM'].includes(order)) return 1;
  const little = order === 'II';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const start = view.getUint32(4, little);
  if (start + 2 > bytes.length) return 1;
  const count = view.getUint16(start, little);
  for (let i = 0, at = start + 2; i < count && at + 12 <= bytes.length; i++, at += 12) {
    if (view.getUint16(at, little) !== 0x0112) continue;
    const value = view.getUint16(at + 8, little);
    return value >= 2 && value <= 8 ? value : 1;
  }
  return 1;
}
// EXIF data that holds the rotation and nothing else.
const orientationTIFF = value => new Uint8Array([77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0]);
const orientationJPEG = value => new Uint8Array([255, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, ...orientationTIFF(value)]);

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}
function pngChunk(type, data) {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set([...type].map(char => char.charCodeAt(0)), 4);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
  return chunk;
}
function webpChunk(type, parts) {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const chunk = new Uint8Array(8 + length + (length & 1));
  chunk.set([...type].map(char => char.charCodeAt(0)));
  new DataView(chunk.buffer).setUint32(4, length, true);
  let offset = 8;
  for (const part of parts) { chunk.set(part, offset); offset += part.length; }
  return chunk;
}

// Returns the part of a JPEG segment that is needed to draw the picture, or null to leave it out.
function neededSegment(marker, segment) {
  if (marker === 0xe0) {
    if (ascii(segment, 4, 9) !== 'JFIF\0' || segment.length < 18) return null;
    const plain = Uint8Array.from(segment.subarray(0, 18)); // A longer block carries a thumbnail.
    plain.set([0, 16], 2);
    plain.set([0, 0], 16);
    return plain;
  }
  if (marker === 0xe2) return ascii(segment, 4, Math.min(16, segment.length)) === 'ICC_PROFILE\0' ? segment : null;
  if (marker === 0xee) {
    if (ascii(segment, 4, 9) !== 'Adobe' || segment.length < 16) return null;
    const plain = Uint8Array.from(segment.subarray(0, 16));
    plain.set([0, 14], 2);
    return plain;
  }
  return marker >= 0xc0 && marker <= 0xdf || marker === 0xf7 || marker === 0xf8 ? segment : null;
}

function stripJPEG(bytes, view) {
  const segments = [bytes.subarray(0, 2)];
  let offset = 2, removed = 0, orientation = 0, scans = 0, inScan = false;
  const finish = ({ repaired, behind }) => {
    // The rotation goes after the JFIF block, where viewers expect it.
    if (orientation > 1) segments.splice(segments[1]?.[1] === 0xe0 ? 2 : 1, 0, orientationJPEG(orientation));
    return { blob: new Blob(segments, { type: 'image/jpeg' }), removed, ...(repaired ? { repaired } : {}), ...(behind ? { behind } : {}) };
  };
  while (offset < bytes.length) {
    if (inScan) {
      const start = offset;
      while (offset < bytes.length) {
        if (bytes[offset] !== 255) {
          offset++;
          continue;
        }
        let markerAt = offset + 1;
        while (bytes[markerAt] === 255) markerAt++;
        const marker = bytes[markerAt];
        if (markerAt >= bytes.length || marker !== 0 && !(marker >= 0xd0 && marker <= 0xd7)) break;
        offset = markerAt + 1;
      }
      segments.push(bytes.subarray(start, offset));
      inScan = false;
      continue;
    }
    const start = offset;
    while (offset < bytes.length && bytes[offset] !== 255) offset++;
    if (offset > start) removed++; // Stray bytes between two segments. Viewers skip them.
    while (bytes[offset] === 255) offset++;
    const marker = bytes[offset++];
    if (marker === 0xd9) {
      segments.push(Uint8Array.of(255, 0xd9));
      removed += Number(offset < bytes.length);
      return finish({ behind: bytes.length - offset });
    }
    if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) {
      segments.push(Uint8Array.of(255, marker));
      continue;
    }
    if (!marker || offset + 2 > bytes.length) break;
    const length = view.getUint16(offset);
    if (length < 2 || offset + length > bytes.length) break;
    const segment = bytes.subarray(offset - 2, offset + length);
    if (marker === 0xe1 && !orientation && ascii(segment, 4, Math.min(10, segment.length)) === 'Exif\0\0') orientation = orientationOf(segment.subarray(10));
    const kept = neededSegment(marker, segment);
    if (kept) segments.push(kept);
    if (kept !== segment && !(kept && sameBytes(kept, segment)) && !(orientation > 1 && sameBytes(segment, orientationJPEG(orientation)))) removed++;
    inScan = marker === 0xda;
    scans += Number(inScan);
    offset += length;
  }
  if (!scans) throw new Error('The JPEG data is incomplete or malformed.');
  // The file stops inside or right after the picture data. Browsers still display it, so close it properly.
  segments.push(Uint8Array.of(255, 0xd9));
  return finish({ repaired: true });
}

function stripPNG(bytes, view) {
  const segments = [bytes.subarray(0, 8)];
  let offset = 8, removed = 0, orientation = 0;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = ascii(bytes, offset + 4, offset + 8);
    const end = offset + 12 + length;
    if (end > bytes.length) break;
    const chunk = bytes.subarray(offset, end);
    offset = end;
    if (keepPNG.has(type)) segments.push(chunk);
    else {
      if (type === 'eXIf' && !orientation) orientation = orientationOf(chunk.subarray(8, 8 + length));
      if (!(type === 'eXIf' && orientation > 1 && sameBytes(chunk, pngChunk('eXIf', orientationTIFF(orientation))))) removed++;
    }
    if (type === 'IEND') {
      if (orientation > 1) segments.splice(segments.findIndex(part => ascii(part, 4, 8) === 'IHDR') + 1, 0, pngChunk('eXIf', orientationTIFF(orientation)));
      const behind = bytes.length - offset;
      return { blob: new Blob(segments, { type: 'image/png' }), removed: removed + Number(behind > 0), ...(behind ? { behind } : {}) };
    }
  }
  throw new Error('The image chunks are incomplete or malformed.');
}

function stripWebP(bytes, view) {
  const limit = view.getUint32(4, true) + 8;
  if (limit > bytes.length || limit < 12) throw new Error('The image container is incomplete.');
  let removed = Number(limit < bytes.length), orientation = 0;
  const cleaned = (begin, stop, segments) => {
    let offset = begin;
    while (offset + 8 <= stop) {
      const length = view.getUint32(offset + 4, true);
      const type = ascii(bytes, offset, offset + 4);
      const end = offset + 8 + length + (length & 1);
      const padMissing = end === stop + 1 && length & 1;
      if (end > stop && !padMissing) break;
      const chunk = bytes.subarray(offset, end);
      const data = bytes.subarray(offset + 8, offset + 8 + length);
      if (type === 'VP8X' && length === 10) segments.push(Uint8Array.from(chunk));
      else if (type === 'ANMF' && length >= 16) {
        const before = removed;
        const parts = cleaned(offset + 24, offset + 8 + length, [data.subarray(0, 16)]);
        segments.push(removed === before ? chunk : webpChunk('ANMF', parts));
      } else if (keepWebP.has(type)) segments.push(chunk);
      else {
        if (type === 'EXIF' && !orientation) orientation = orientationOf(ascii(data, 0, 4) === 'Exif' ? data.subarray(6) : data);
        if (!(type === 'EXIF' && orientation > 1 && sameBytes(data, orientationTIFF(orientation)))) removed++;
      }
      if (padMissing && segments.at(-1) === chunk) segments.push(Uint8Array.of(0));
      offset = Math.min(end, stop);
    }
    if (offset !== stop) throw new Error('The image chunks are incomplete or malformed.');
    return segments;
  };
  const header = bytes.slice(0, 12);
  const segments = cleaned(12, limit, [header]);
  if (segments.length < 2) throw new Error('The image chunks are incomplete or malformed.');
  if (ascii(segments[1], 0, 4) === 'VP8X') {
    segments[1][8] &= ~0x0c;
    if (orientation > 1) {
      segments[1][8] |= 0x08;
      segments.push(webpChunk('EXIF', [orientationTIFF(orientation)]));
    }
  }
  new DataView(header.buffer).setUint32(4, segments.reduce((sum, segment) => sum + segment.length, 0) - 8, true);
  return { blob: new Blob(segments, { type: 'image/webp' }), removed, ...(limit < bytes.length ? { behind: bytes.length - limit } : {}) };
}

// Returns { blob, removed } with the number of blocks taken out, `repaired` when the end of a cut-off JPEG was added, and
// `behind` with the number of bytes that stood behind the end of the picture and are left out.
export async function removeImageMetadata(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  if (bytes[0] === 255 && bytes[1] === 216) return stripJPEG(bytes, view);
  if (pngHeader.every((byte, index) => byte === bytes[index])) return stripPNG(bytes, view);
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return stripWebP(bytes, view);
  throw new Error('Choose a JPEG, PNG or WebP image for metadata removal without re-encoding.');
}

// Reading metadata. exifr handles JPEG, PNG and TIFF. In WebP, HEIC and AVIF files it finds no block or only some,
// so the EXIF and XMP blocks are looked up here and passed on: EXIF as it is, XMP as the only entry of a TIFF header.
function webpBlocks(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), blocks = {};
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const length = view.getUint32(offset + 4, true), type = ascii(bytes, offset, offset + 4);
    if (type === 'EXIF' || type === 'XMP ') blocks[type.trim()] ??= bytes.slice(offset + 8, offset + 8 + length);
    offset += 8 + length + (length & 1);
  }
  if (blocks.EXIF && ascii(blocks.EXIF, 0, 4) === 'Exif') blocks.EXIF = blocks.EXIF.slice(6);
  return blocks;
}
function positionOf(bytes, word, from = 0) {
  const codes = [...word].map(char => char.charCodeAt(0));
  for (let at = bytes.indexOf(codes[0], from); at >= 0; at = bytes.indexOf(codes[0], at + 1)) if (codes.every((code, i) => bytes[at + i] === code)) return at;
  return -1;
}
// HEIC and AVIF list their contents in a "meta" box: "iinf" names the kind of every item, "iloc" says where its bytes are.
function heifBoxes(bytes, from, to) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), boxes = {};
  for (let at = from; at + 8 <= to;) {
    let size = view.getUint32(at), head = 8;
    if (size === 1 && at + 16 <= to) { size = Number(view.getBigUint64(at + 8)); head = 16; }
    const end = size ? at + size : to;
    if (end < at + head || end > to) break;
    (boxes[ascii(bytes, at + 4, at + 8)] ??= []).push([at + head, end]);
    at = end;
  }
  return boxes;
}
function heifItems(bytes, [start, end]) {
  const { iinf: [info] = [], iloc: [places] = [], idat: [inside] = [] } = heifBoxes(bytes, start + 4, end);
  if (!info || !places) return [];
  let at = places[0] + 4;
  const next = size => { let value = 0; for (const last = at + size; at < last; at++) value = value * 256 + bytes[at]; return value; };
  const version = bytes[places[0]], sizes = next(2), wide = version < 2 ? 2 : 4;
  const [offsetSize, lengthSize, baseSize, indexSize] = [sizes >> 12, sizes >> 8 & 15, sizes >> 4 & 15, version ? sizes & 15 : 0];
  const contents = new Map();
  for (let count = next(wide); count > 0 && at < places[1]; count--) {
    const id = next(wide), method = version ? next(2) & 15 : 0, elsewhere = next(2), base = next(baseSize), parts = [];
    for (let extents = next(2); extents > 0 && at < places[1]; extents--) {
      next(indexSize);
      const from = base + next(offsetSize) + (method === 1 && inside ? inside[0] : 0), length = next(lengthSize);
      parts.push([from, length ? from + length : method === 1 && inside ? inside[1] : bytes.length]);
    }
    const total = parts.reduce((sum, [from, to]) => sum + to - from, 0);
    const whole = !elsewhere && (!method || method === 1 && inside) && total > 0 && total <= bytes.length && parts.every(([, to]) => to <= bytes.length);
    if (whole) contents.set(id, () => {
      const out = new Uint8Array(total);
      let done = 0;
      for (const [from, to] of parts) { out.set(bytes.subarray(from, to), done); done += to - from; }
      return out;
    });
  }
  const entries = heifBoxes(bytes, info[0] + (bytes[info[0]] ? 8 : 6), info[1]).infe || [];
  return entries.filter(([from]) => bytes[from] >= 2).map(([from, to]) => {
    at = from + 4;
    const id = next(bytes[from] === 2 ? 2 : 4), locked = next(2), detail = ascii(bytes, at + 4, Math.min(to, at + 260));
    const packed = /application\/rdf\+xml\0[^\0]/.test(detail);
    return { type: ascii(bytes, at, at + 4), detail, read: locked || packed ? null : contents.get(id) };
  });
}
const startsTIFF = (bytes, at) => ['II*\0', 'MM\0*'].includes(ascii(bytes, at, at + 4));
// `unread` is set when the file has a block that could not be taken out, `unlisted` when it has no usable list of contents.
function heifBlocks(bytes) {
  const { meta: [meta] = [], moov } = heifBoxes(bytes, 0, bytes.length), items = meta ? heifItems(bytes, meta) : [], blocks = { unlisted: !items.length };
  for (const { type, detail, read } of items) {
    const kind = type === 'Exif' ? 'EXIF' : type === 'mime' && detail.includes('application/rdf+xml') ? 'XMP' : '';
    if (!kind || blocks[kind]) continue;
    const data = read?.() || new Uint8Array();
    // Four bytes say how far behind them the TIFF header stands. "Exif\0\0" may come in between, also when they say 0.
    const at = kind === 'XMP' ? positionOf(data, '<') : [data.length > 8 ? new DataView(data.buffer).getUint32(0) + 4 : 4, 4, 10].find(at => startsTIFF(data, at)) ?? -1;
    if (at < 0) blocks.unread = true;
    else blocks[kind] = data.slice(at);
  }
  // Without a list that can be relied on, and in image sequences, the blocks can still be found by how they begin.
  if (!blocks.unlisted && !blocks.unread && !moov) return blocks;
  if (!blocks.EXIF) {
    let at = positionOf(bytes, 'Exif\0\0');
    while (at >= 0 && !startsTIFF(bytes, at + 6)) at = positionOf(bytes, 'Exif\0\0', at + 1);
    if (at >= 0) blocks.EXIF = bytes.slice(at + 6);
  }
  if (!blocks.XMP) {
    const start = positionOf(bytes, '<x:xmpmeta'), end = start < 0 ? -1 : positionOf(bytes, '</x:xmpmeta>', start);
    if (end >= 0) blocks.XMP = bytes.slice(start, end + 12);
  }
  return blocks;
}
function xmpTIFF(xmp) {
  const out = new Uint8Array(26 + xmp.length);
  out.set([77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 0x02, 0xbc, 0, 1]);
  new DataView(out.buffer).setUint32(14, xmp.length);
  out[21] = 26;
  out.set(xmp, 26);
  return out;
}
const sizes = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4]; // Bytes of one value, by the number of its type
// Tells whether the content of an EXIF block contradicts itself, which exifr passes over: the first directory or the one with the camera
// data or the position leads out of the block or is empty, values lie outside of the block, or the number of entries is too small.
// `placed` says that the position was read.
function isDamaged(bytes, placed) {
  const order = ascii(bytes, 0, 2), little = order === 'II', view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (bytes.length < 8 || !little && order !== 'MM') return true;
  // The entries of a directory as { tag: [type, count, position of the value] }, or null
  const directory = start => {
    const count = start >= 8 && start + 2 <= bytes.length ? view.getUint16(start, little) : 0, entries = {};
    if (!count || start + 2 + count * 12 > bytes.length) return null;
    for (let at = start + 2; at < start + 2 + count * 12; at += 12) {
      const type = view.getUint16(at + 2, little), values = view.getUint32(at + 4, little), size = sizes[type] * values;
      const place = size > 4 ? view.getUint32(at + 8, little) : at + 8;
      if (!sizes[type] || size > 4 && (place < 8 || place + size > bytes.length)) return null;
      entries[view.getUint16(at, little)] = [type, values, place];
    }
    return entries;
  };
  const start = view.getUint32(4, little), main = directory(start);
  if (!main) return true;
  // Behind the last entry stands where the preview picture begins. One more entry there gives a number that no block can have.
  const end = start + 2 + view.getUint16(start, little) * 12;
  if (end + 4 <= bytes.length && view.getUint32(end, little) >= Math.max(65536, bytes.length)) return true;
  const [camera, position] = [0x8769, 0x8825].map(tag => main[tag] && directory(main[tag][0] === 3 ? view.getUint16(main[tag][2], little) : view.getUint32(main[tag][2], little)));
  if (camera === null || position === null) return true;
  // A side such as N, or a number for the latitude or longitude, without a position that can be used. Cameras write 0/0 and no side
  // as long as they do not know where they are.
  const isStated = tag => position[tag]?.[0] === 2 && /[NSEW]/i.test(ascii(bytes, position[tag][2], position[tag][2] + 1));
  const isNumber = tag => [5, 10].includes(position[tag]?.[0]) && view.getUint32(position[tag][2] + 4, little) > 0;
  return Boolean(position && !placed && (isStated(1) || isStated(3) || isNumber(2) || isNumber(4)));
}
// exifr passes over a block whose name or beginning is damaged, and stops without a word where the blocks no longer follow each other.
// Returns 'block' for metadata of a JPEG that cannot be read, 'file' when the blocks cannot be followed to the picture data of a
// JPEG or to the end of a PNG or WebP file, or ''. Calls found() with the first EXIF block of a JPEG or PNG.
function damageIn(bytes, webp, found) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (webp) {
    const limit = view.getUint32(4, true) + 8;
    let at = 12;
    while (at + 8 <= Math.min(limit, bytes.length) && /^[ -~]{4}$/.test(ascii(bytes, at, at + 4))) {
      const length = view.getUint32(at + 4, true), type = ascii(bytes, at, at + 4);
      if (type !== 'EXIF' && !keepWebP.has(type) && startsTIFF(bytes, at + 8)) return 'block';
      at += 8 + length + (length & 1);
    }
    return at < limit || limit > bytes.length + 1 || at > bytes.length + 1 ? 'file' : '';
  }
  if (pngHeader.every((byte, index) => byte === bytes[index])) {
    for (let at = 8; at + 12 <= bytes.length;) {
      const type = ascii(bytes, at + 4, at + 8), end = at + 12 + view.getUint32(at);
      if (!/^[A-Za-z]{4}$/.test(type) || end > bytes.length) break;
      if (type === 'IEND') return '';
      if (type === 'eXIf') found(bytes.subarray(at + 8, end - 4));
      else if (!keepPNG.has(type) && startsTIFF(bytes, at + 8)) return 'block';
      at = end;
    }
    return 'file';
  }
  if (bytes[0] !== 255 || bytes[1] !== 216) return '';
  let own = false, strange = false;
  for (let at = 2, behindExif = false; at < bytes.length;) {
    const start = at;
    while (at < bytes.length && bytes[at] !== 255) at++;
    // Viewers skip bytes between two blocks. Zeros and a few others are filling, more can be a block that lost its beginning. Behind an
    // EXIF block they are the rest of it, when its length is wrong.
    if ((behindExif || at - start >= 10) && bytes.subarray(start, at).some(Boolean)) return 'block';
    while (bytes[at] === 255) at++;
    const marker = bytes[at++];
    if (marker === 0xda || marker === 0xd9) return strange && !own ? 'block' : '';
    if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
    if (!marker || at + 2 > bytes.length) break;
    const length = view.getUint16(at), name = ascii(bytes, at + 2, Math.min(at + 8, at + length));
    if (length < 2 || at + length > bytes.length) return marker === 0xe1 ? 'block' : 'file';
    // The block begins with the name of its kind: "Exif" and two zeros, the address of XMP, or a word of another program.
    if (marker === 0xe1 && (!/^[A-Za-z]{3}/.test(name) || /^Exif(?!\0\0)/i.test(name))) return 'block';
    behindExif = marker === 0xe1 && name === 'Exif\0\0';
    // EXIF data under another name of six bytes or of another kind: its name was changed when most of it is left. Otherwise it can be a
    // block of a camera of its own, which matters when the file has no EXIF block besides. Kodak writes "Meta", Toshiba "EPPIM".
    if (!behindExif && marker >= 0xe0 && marker <= 0xef && length > 16 && startsTIFF(bytes, at + 8) && !/^(?:meta\0\0|EPPIM\0)$/i.test(name)) {
      const same = [...name].filter((letter, index) => letter === 'Exif\0\0'[index]).length;
      if (same === 4 || same === 5) return 'block';
      strange = true;
    }
    if (behindExif) { own = true; found(bytes.subarray(at + 8, at + length)); }
    at += length;
  }
  return strange && !own ? 'block' : 'file';
}
const pngFacts = new Set(['ImageWidth', 'ImageHeight', 'BitDepth', 'ColorType', 'Compression', 'Filter', 'Interlace', 'ProfileName']);

// exifr makes a Date of the date of a photo, in the time zone of this computer. An hour that the clock skips here in spring would become
// another one, and an empty date the year 1899. So the text is kept as it stands in the file, as 2024-03-10 02:30:00, and an empty one left out.
const dateTags = ['ModifyDate', 'DateTimeOriginal', 'CreateDate'];
function readDates(found, asText) {
  for (const tag of dateTags) {
    if (typeof found[tag] !== 'string') continue;
    const value = found[tag].trim(), [, year, month, day, time = ''] = /^(\d{4})[:/.-](\d\d)[:/.-](\d\d)(?!\d)(.*)$/s.exec(value) || [];
    if (!/[1-9]/.test(value)) delete found[tag];
    else if (asText) found[tag] = year ? `${year}-${month}-${day}${time}` : value;
    else {
      const [hours = 0, minutes = 0, seconds = 0] = time.match(/\d+/g) || [], date = new Date(year, month - 1, day, hours, minutes, seconds);
      if (date.getMonth() === month - 1) found[tag] = date; else delete found[tag];
    }
  }
}

// Returns { metadata, note }. `metadata` holds the tags by name, or is null. `note` says in plain words when
// nothing was found, when the format cannot be read, or when a block or the file is damaged.
// The dates of a photo are texts with the option `dates: 'text'`, and Date objects without it.
export async function readImageMetadata(file, { dates, ...options } = { tiff: true, exif: true, gps: true, xmp: true, iptc: true, dates: 'text' }) {
  const module = await import('exifr'), exifr = module.parse ? module : module.default, { parse } = exifr;
  for (const [block, tags] of [['ifd0', [0x0132]], ['exif', [0x9003, 0x9004]]]) for (const tag of tags) exifr.tagRevivers.get(block).set(tag, value => value);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const webp = ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP';
  const heif = ascii(bytes, 4, 8) === 'ftyp';
  let failed = false, unknown = false, broken = false;
  const read = async part => {
    if (!part) return null;
    try {
      const { errors, ApplicationNotes, ...found } = await parse(part, options) || {};
      failed ||= Boolean(errors);
      readDates(found, dates === 'text');
      return found;
    } catch (error) {
      if (part === bytes && /unknown file format/i.test(error.message)) unknown = true;
      else failed = true;
      return null;
    }
  };
  let metadata, block;
  if (webp || heif) {
    const { EXIF, XMP, unread, unlisted } = webp ? webpBlocks(bytes) : heifBlocks(bytes);
    failed = Boolean(unread);
    unknown = Boolean(unlisted && !EXIF && !XMP);
    metadata = { ...options.xmp && await read(XMP && xmpTIFF(XMP)), ...await read(EXIF) };
    block = EXIF;
  } else metadata = await read(bytes);
  const damage = damageIn(bytes, webp, exif => { block ??= exif; });
  if (damage === 'block' || block && isDamaged(block, Math.abs(metadata?.latitude) <= 90 && Math.abs(metadata?.longitude) <= 180)) failed = true;
  else broken = Boolean(damage);
  if (!Object.keys(metadata || {}).length) metadata = null;
  const note = unknown ? 'Metadata in this kind of file cannot be read here, so the file may still contain some.'
    : failed ? 'This file has a metadata block that could not be read, so it may contain more than is shown here.'
    : broken ? 'This file is damaged. What stands behind the damaged place could not be read, so it may contain more than is shown here.'
    : Object.keys(metadata || {}).some(key => !pngFacts.has(key)) ? undefined : 'No EXIF, GPS, XMP or IPTC data was found in this file.';
  return { metadata, note };
}
