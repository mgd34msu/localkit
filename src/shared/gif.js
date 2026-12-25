// Reads the frames of GIF files the way browsers show them, and picks the colors of frames for gifenc.
// Works on plain bytes, so Node can test it.
import { fitsCanvas } from './canvas.js';

export const LONGEST_DELAY = 655350; // GIF stores hundredths of a second in 16 bits
export const MOST_REPEATS = 65535;
// Browsers play frames with a stored delay of 0 or 1 hundredths of a second for 100 ms.
export const SHORTEST_DELAY = 20;
export const shownDelay = milliseconds => Math.round(milliseconds / 10) < 2 ? 100 : milliseconds;

export const isGif = bytes => /^GIF8[79]a$/.test(String.fromCharCode(...bytes.subarray(0, 6)));

// Returns { width, height, loop, cut, frames, pictures }.
//   loop       repeats after the first play: 0 is forever, null is none
//   cut        the file ends too early; a last frame without all of its data is left out if there are others
//   frames     [{ delay, … }], delay in milliseconds as browsers play it
//   pictures() goes through the finished picture of every frame as RGBA bytes. All use the same memory, so take
//              or draw each one before asking for the next.
export function readGif(bytes) {
  if (!isGif(bytes) || bytes.length < 13) throw new Error('This is not a GIF file.');
  const u16 = at => bytes[at] | bytes[at + 1] << 8;
  const tableAt = (at, flags) => flags & 0x80 ? { at, count: 2 << (flags & 7) } : null;
  const sizeOf = table => table ? table.count * 3 : 0;
  const frames = [], shared = tableAt(13, bytes[10]);
  let width = u16(6), height = u16(8), loop = null, cut = true, control = {};
  let at = 13 + sizeOf(shared);
  const skipBlocks = () => { while (at < bytes.length && bytes[at]) at += bytes[at] + 1; at++; };
  while (at < bytes.length) {
    const marker = bytes[at++];
    if (marker === 0x3b) { cut = false; break; }
    if (marker === 0x21) {
      const label = bytes[at++];
      if (label === 0xf9 && bytes[at] >= 4) {
        const flags = bytes[at + 1];
        control = { delay: shownDelay(u16(at + 2) * 10), dispose: flags >> 2 & 7, clear: flags & 1 ? bytes[at + 4] : -1 };
      } else if (label === 0xff && /^(?:NETSCAPE2\.0|ANIMEXTS1\.0)$/.test(String.fromCharCode(...bytes.subarray(at + 1, at + 12)))) {
        const block = at + bytes[at] + 1;
        if (bytes[block] >= 3 && (bytes[block + 1] & 7) === 1) loop = u16(block + 2);
      }
      skipBlocks();
    } else if (marker === 0x2c) {
      const flags = bytes[at + 8], own = tableAt(at + 9, flags);
      const frame = { delay: 100, dispose: 0, clear: -1, ...control, left: u16(at), top: u16(at + 2), width: u16(at + 4), height: u16(at + 6), interlaced: Boolean(flags & 0x40), colors: own || shared };
      control = {};
      at += 9 + sizeOf(own);
      frame.data = at++;
      skipBlocks();
      if (at > bytes.length && frames.length) break;
      if (frame.width && frame.height) frames.push(frame);
    } else if (marker) break; // Some files have spare zeros between their blocks.
  }
  if (!frames.length) throw new Error('This GIF file holds no picture.');
  width = Math.max(width, frames[0].left + frames[0].width);
  height = Math.max(height, frames[0].top + frames[0].height);
  // Damaged files can state any size, and pictures() takes the memory for it.
  if (!fitsCanvas(width, height)) throw new Error(`This GIF file states a size of ${width} × ${height} pixels. Up to 16,384 pixels per side and 64 megapixels can be opened.`);

  function* pictures() {
    const screen = new Uint32Array(width * height), data = new Uint8ClampedArray(screen.buffer);
    for (const frame of frames) {
      // Disposal 4 is written by some programs that mean 3.
      const before = frame.dispose === 3 || frame.dispose === 4 ? screen.slice() : null;
      const { left, top, clear } = frame, wide = Math.min(frame.width, width - left), high = Math.min(frame.height, height - top);
      const { colors, count } = colorsOf(bytes, frame.colors);
      const { indexes, done } = unpack(bytes, frame.data, frame.width * (frame.interlaced ? frame.height : Math.max(0, high)));
      const rows = frame.interlaced ? interlacedRows(frame.height) : null;
      for (let row = 0, from = 0; from < done; row++, from += frame.width) {
        const y = rows ? rows[row] : row;
        if (y >= high) continue;
        for (let x = 0, to = (top + y) * width + left, end = Math.min(wide, done - from); x < end; x++) {
          const index = indexes[from + x];
          if (index !== clear && index < count) screen[to + x] = colors[index];
        }
      }
      yield data;
      if (before) screen.set(before);
      else if (frame.dispose === 2) for (let y = 0; y < high; y++) { const start = (top + y) * width + left; if (wide > 0) screen.fill(0, start, start + wide); }
    }
  }
  return { width, height, loop, cut, frames, pictures };
}
function colorsOf(bytes, table) {
  const colors = new Uint32Array(256), count = table?.count || 0;
  for (let i = 0; i < count; i++) {
    const at = table.at + i * 3;
    colors[i] = 0xff000000 | bytes[at + 2] << 16 | bytes[at + 1] << 8 | bytes[at];
  }
  return { colors, count };
}
function interlacedRows(height) {
  const rows = [];
  for (const [first, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = first; y < height; y += step) rows.push(y);
  return rows;
}
// LZW data to color numbers. `done` is less than `count` when the data ends early or is damaged.
function unpack(bytes, at, count) {
  const indexes = new Uint8Array(count), bitsPerPixel = bytes[at++];
  if (!(bitsPerPixel >= 1 && bitsPerPixel <= 8)) return { indexes, done: 0 };
  const reset = 1 << bitsPerPixel, end = reset + 1;
  const previous = new Uint16Array(4096), last = new Uint8Array(4096), lengths = new Uint16Array(4096).fill(1, 0, reset);
  let size = bitsPerPixel + 1, next = end + 1, old = -1, bits = 0, held = 0, left = 0, done = 0;
  while (done < count) {
    while (held < size) {
      if (!left && !(left = bytes[at++])) return { indexes, done };
      if (at >= bytes.length) return { indexes, done };
      bits |= bytes[at++] << held;
      held += 8;
      left--;
    }
    const code = bits & (1 << size) - 1;
    bits >>>= size;
    held -= size;
    if (code === reset) { size = bitsPerPixel + 1; next = end + 1; old = -1; continue; }
    if (code === end || code > next || (old < 0 && code > end) || (code === next && next === 4096)) break;
    // A code that is not in the table yet stands for the one before plus its own first color.
    const known = code < next, length = known ? lengths[code] : lengths[old] + 1;
    let part = known ? code : old, to = done + length - (known ? 1 : 2);
    for (; part > end; part = previous[part]) indexes[to--] = last[part];
    indexes[to] = part;
    if (!known) indexes[done + length - 1] = part;
    if (old >= 0 && next < 4096) {
      previous[next] = old;
      last[next] = part;
      lengths[next] = lengths[old] + 1;
      if (++next === 1 << size && size < 12) size++;
    }
    old = code;
    done += length;
  }
  return { indexes, done: Math.min(done, count) };
}

// Whether a frame needs transparency in a GIF, which knows only transparent and opaque.
export function hasClearPixels(data) {
  for (let i = 3; i < data.length; i += 4) if (data[i] < 128) return true;
  return false;
}
// Which share of the pixels that show is partly transparent. Smooth edges alone are about one in a hundred.
export function softShare(data) {
  let shown = 0, soft = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 15) { shown++; if (data[i] < 240) soft++; }
  return shown && soft / shown;
}
// Prepares a picture with soft edges or shadows for a GIF, in place: partly transparent pixels are mixed with white, as
// on a white page. Only pixels that can hardly be seen become clear, measured by the strongest one of a faint picture.
export function solidOnWhite(data) {
  let strongest = 0;
  for (let i = 3; i < data.length; i += 4) strongest = Math.max(strongest, data[i]);
  const least = Math.max(1, Math.min(16, strongest / 2));
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    if (alpha === 255) continue;
    if (alpha < least) { data.fill(0, i, i + 4); continue; }
    for (let c = i; c < i + 3; c++) data[c] = Math.round((data[c] * alpha + 255 * (255 - alpha)) / 255);
    data[i + 3] = 255;
  }
  return data;
}
// Palette and color numbers of one frame for writeFrame() of gifenc, which is passed as the second value. As many
// colors as fit are kept exactly. With `clear`, color 0 stands for transparency and the other pixels become opaque.
export function gifColors(data, { quantize, applyPalette }, clear = false) {
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  const index = new Uint8Array(pixels.length), first = clear ? 1 : 0, room = 256 - first;
  const known = new Map(), palette = clear ? [[0, 0, 0]] : [];
  let before = -1, number = 0, i = 0;
  for (; i < pixels.length; i++) {
    if (clear && pixels[i] >>> 24 < 128) continue;
    const color = pixels[i] & 0xffffff;
    if (color !== before) {
      number = known.get(color);
      if (number === undefined) {
        if (known.size === room) break;
        known.set(color, number = palette.length);
        palette.push([color & 255, color >> 8 & 255, color >> 16]);
      }
      before = color;
    }
    index[i] = number;
  }
  if (i === pixels.length) return { index, palette: palette.length ? palette : [[0, 0, 0]] };
  // More colors: gifenc chooses them, from the pixels that show.
  const shown = clear ? pixels.filter(pixel => pixel >>> 24 >= 128) : pixels.slice();
  const bytes = new Uint8Array(shown.buffer), chosen = quantize(bytes, room), numbers = applyPalette(bytes, chosen);
  if (!clear) return { index: numbers, palette: chosen };
  for (let from = 0, to = 0; to < pixels.length; to++) index[to] = pixels[to] >>> 24 < 128 ? 0 : numbers[from++] + 1;
  return { index, palette: [[0, 0, 0], ...chosen] };
}
