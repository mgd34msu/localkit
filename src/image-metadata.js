const pngHeader = [137, 80, 78, 71, 13, 10, 26, 10];
const stripPNG = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);
const stripWebP = new Set(['EXIF', 'XMP ']);

function ascii(bytes, begin, end) {
  return String.fromCharCode(...bytes.subarray(begin, end));
}

function stripJPEG(bytes, view) {
  const segments = [bytes.subarray(0, 2)];
  let offset = 2;
  let inScan = false;
  let removed = 0;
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
        if (marker !== 0 && !(marker >= 0xd0 && marker <= 0xd7)) break;
        offset = markerAt + 1;
      }
      segments.push(bytes.subarray(start, offset));
      inScan = false;
    }
    const start = offset;
    if (bytes[offset++] !== 255) break;
    while (bytes[offset] === 255) offset++;
    const marker = bytes[offset++];
    if (marker === 0xd9) {
      segments.push(bytes.subarray(start, offset));
      return { blob: new Blob(segments, { type: 'image/jpeg' }), removed: removed + Number(offset < bytes.length) };
    }
    if (marker === 0x01) {
      segments.push(bytes.subarray(start, offset));
      continue;
    }
    if (!marker || offset + 2 > bytes.length) break;
    const length = view.getUint16(offset);
    if (length < 2 || offset + length > bytes.length) break;
    const end = offset + length;
    const keptApplication = marker === 0xe0 || marker === 0xe2 && ascii(bytes, offset + 2, Math.min(offset + 14, end)) === 'ICC_PROFILE\0' || marker === 0xee;
    const application = marker >= 0xe0 && marker <= 0xef;
    if (marker === 0xfe || application && !keptApplication) removed++;
    else segments.push(bytes.subarray(start, end));

    inScan = marker === 0xda;
    offset = end;
  }
  throw new Error('The JPEG data is incomplete or malformed.');
}

function stripChunks(bytes, view, webp) {
  const headerLength = webp ? 12 : 8;
  const limit = webp ? view.getUint32(4, true) + 8 : bytes.length;
  if (limit > bytes.length || limit < headerLength) throw new Error('The image container is incomplete.');
  const deleteTypes = webp ? stripWebP : stripPNG;
  const header = bytes.slice(0, headerLength);
  const segments = [header];
  let offset = headerLength;
  let removed = 0;
  while (offset + (webp ? 8 : 12) <= limit) {
    const lengthAt = offset + (webp ? 4 : 0);
    const typeAt = offset + (webp ? 0 : 4);
    const length = view.getUint32(lengthAt, webp);
    const type = ascii(bytes, typeAt, typeAt + 4);
    const end = offset + (webp ? 8 + (length & 1) : 12) + length;
    if (end > limit) break;
    if (deleteTypes.has(type)) removed++;
    else if (webp && type === 'VP8X' && length === 10) {
      const chunk = bytes.slice(offset, end);
      chunk[8] &= ~0x0c;
      segments.push(chunk);
    } else segments.push(bytes.subarray(offset, end));
    offset = end;
    if (!webp && type === 'IEND') {
      return { blob: new Blob(segments, { type: 'image/png' }), removed: removed + Number(offset < limit) };
    }
  }
  if (webp && offset === limit && segments.length > 1) {
    const size = segments.reduce((sum, segment) => sum + segment.length, 0);
    new DataView(header.buffer).setUint32(4, size - 8, true);
    return { blob: new Blob(segments, { type: 'image/webp' }), removed: removed + Number(limit < bytes.length) };
  }
  throw new Error('The image chunks are incomplete or malformed.');
}

export async function removeImageMetadata(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  if (bytes[0] === 255 && bytes[1] === 216) return stripJPEG(bytes, view);
  if (pngHeader.every((byte, index) => byte === bytes[index])) return stripChunks(bytes, view, false);
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return stripChunks(bytes, view, true);
  throw new Error('Choose a JPEG, PNG or WebP image for metadata removal without re-encoding.');
}
