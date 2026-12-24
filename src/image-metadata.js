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
  const finish = repaired => {
    // The rotation goes after the JFIF block, where viewers expect it.
    if (orientation > 1) segments.splice(segments[1]?.[1] === 0xe0 ? 2 : 1, 0, orientationJPEG(orientation));
    return { blob: new Blob(segments, { type: 'image/jpeg' }), removed, ...(repaired ? { repaired } : {}) };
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
      return finish();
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
  return finish(true);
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
      return { blob: new Blob(segments, { type: 'image/png' }), removed: removed + Number(offset < bytes.length) };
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
  return { blob: new Blob(segments, { type: 'image/webp' }), removed };
}

// Returns { blob, removed } with the number of blocks taken out, and `repaired` when the end of a cut-off JPEG was added.
export async function removeImageMetadata(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  if (bytes[0] === 255 && bytes[1] === 216) return stripJPEG(bytes, view);
  if (pngHeader.every((byte, index) => byte === bytes[index])) return stripPNG(bytes, view);
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return stripWebP(bytes, view);
  throw new Error('Choose a JPEG, PNG or WebP image for metadata removal without re-encoding.');
}
