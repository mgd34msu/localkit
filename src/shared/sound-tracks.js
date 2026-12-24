// Whether a video file has sound, read from the list of tracks at its start or end. Browsers do not tell, and the media
// engine would first have to load the whole file. Knows MP4, MOV and 3GP, MKV and WebM, and Ogg.
const bytesAt = async (file, from, to) => new Uint8Array(await file.slice(from, to).arrayBuffer());
const letters = (bytes, at, length = 4) => String.fromCharCode(...bytes.subarray(at, at + length));
const big = (bytes, at, length) => { let value = 0; for (let i = 0; i < length; i++) value = value * 256 + (bytes[at + i] || 0); return value; };
// The list of tracks takes a few megabytes at most, also in files of several hours.
const MOST = 64 * 1024 ** 2;

async function inMp4(file) {
  for (let at = 0; at + 8 <= file.size;) {
    const head = await bytesAt(file, at, at + 16);
    let size = big(head, 0, 4);
    if (size === 1) size = big(head, 8, 8); else if (size === 0) size = file.size - at;
    if (size < 8) return undefined;
    if (letters(head, 4) === 'moov') {
      const box = await bytesAt(file, at, at + Math.min(size, MOST));
      // Every track says in its 'hdlr' box what it holds: 'vide', 'soun' and others.
      let found = false;
      for (let i = 8; i + 16 <= box.length; i++) {
        if (box[i] !== 0x68 || letters(box, i) !== 'hdlr') continue;
        const kind = letters(box, i + 12);
        if (kind === 'soun') return true;
        found ||= kind === 'vide';
      }
      return found ? false : undefined;
    }
    at += size;
  }
  return undefined;
}

// An EBML element: { id, from, to } with the range of its content. A length of only ones means "not known".
function element(bytes, at) {
  const width = first => Math.clz32(first) - 23;
  const idWidth = width(bytes[at]), sizeAt = at + idWidth, sizeWidth = width(bytes[sizeAt]);
  if (!(idWidth <= 4) || !(sizeWidth <= 8)) return null;
  const from = sizeAt + sizeWidth, first = bytes[sizeAt] & (0xff >> sizeWidth);
  const size = first * 256 ** (sizeWidth - 1) + big(bytes, sizeAt + 1, sizeWidth - 1);
  return { id: big(bytes, at, idWidth), from, to: size >= 2 ** (7 * sizeWidth) - 1 ? Infinity : from + size };
}
async function inMatroska(file) {
  const bytes = await bytesAt(file, 0, Math.min(file.size, MOST / 16));
  const children = function* (from, to) {
    for (let at = from; at < Math.min(to, bytes.length - 1);) {
      const part = element(bytes, at);
      if (!part) return;
      yield part;
      at = part.to;
    }
  };
  for (const segment of children(0, Infinity)) if (segment.id === 0x18538067) {
    for (const tracks of children(segment.from, segment.to)) if (tracks.id === 0x1654ae6b) {
      for (const track of children(tracks.from, tracks.to)) if (track.id === 0xae) {
        for (const { id, from } of children(track.from, track.to)) if (id === 0x83 && bytes[from] === 2) return true;
      }
      return false;
    }
  }
  return undefined;
}

async function inOgg(file) {
  const bytes = await bytesAt(file, 0, 65536);
  for (let at = 0; letters(bytes, at) === 'OggS' && bytes[at + 5] & 2;) {
    const count = bytes[at + 26], from = at + 27 + count;
    if (/^(?:\x01vorbis|OpusHead|\x7fFLAC|Speex|fLaC)/.test(letters(bytes, from, 8))) return true;
    at = from + bytes.subarray(at + 27, from).reduce((sum, part) => sum + part, 0);
  }
  return false;
}

// true, false, or undefined when the file does not say.
export async function hasSound(file) {
  const head = await bytesAt(file, 0, 16);
  if (big(head, 0, 4) === 0x1a45dfa3) return inMatroska(file);
  if (letters(head, 0) === 'OggS') return inOgg(file);
  return /^(?:ftyp|moov|mdat|wide|free|skip|pnot)$/.test(letters(head, 4)) ? inMp4(file) : undefined;
}
