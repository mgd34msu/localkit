// Reads the pictures stored in .ico and .cur files. A picture is either a whole PNG file or a bitmap with a color
// table and a one-bit mask that marks its transparent pixels.

// The pictures of the file: { width, height, size, png } or { width, height, size, depth, data } with RGBA bytes.
// An entry that cannot be read holds { width, height, size, problem }.
export function iconImages(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 6 || view.getUint16(0, true) !== 0 || ![1, 2].includes(view.getUint16(2, true))) throw new Error('This is not a valid ICO or CUR file.');
  return Array.from({ length: view.getUint16(4, true) }, (_, i) => {
    const at = 6 + i * 16;
    if (at + 16 > bytes.length) return { size: 0, problem: 'This icon is missing. The file is damaged or cut off.' };
    const size = view.getUint32(at + 8, true), from = view.getUint32(at + 12, true);
    const entry = { width: bytes[at] || 256, height: bytes[at + 1] || 256, size };
    const data = bytes.subarray(from, from + size);
    try {
      if (from + size > bytes.length || size < 16) throw new RangeError();
      const inside = new DataView(data.buffer, data.byteOffset, data.length);
      if (inside.getUint32(0) === 0x89504e47) return { ...entry, width: inside.getUint32(16), height: inside.getUint32(20), png: data };
      return { ...entry, ...iconBitmap(data, inside) };
    } catch (error) { return { ...entry, problem: error instanceof RangeError ? 'This icon is damaged or cut off.' : error.message }; }
  });
}

// `data` is a bitmap without a file header, as programs store it in icons: twice as high as the icon, because the
// mask lies below the colors. Rows run from the bottom to the top and fill up to four bytes.
function iconBitmap(data, view) {
  const head = view.getUint32(0, true), old = head === 12;
  if (!old && head < 40) throw new RangeError();
  const width = old ? view.getUint16(4, true) : view.getInt32(4, true);
  const tall = old ? view.getUint16(6, true) : view.getInt32(8, true), height = Math.floor(Math.abs(tall) / 2);
  const depth = view.getUint16(old ? 10 : 14, true), packing = old ? 0 : view.getUint32(16, true);
  if (width < 1 || height < 1 || width > 16384 || height > 16384) throw new RangeError();
  const masked = (packing === 3 || packing === 6) && depth > 8;
  if (![1, 4, 8, 16, 24, 32].includes(depth) || (packing && !masked)) throw new Error('This kind of icon cannot be read here.');
  // Which bits of a pixel hold red, green, blue and opacity.
  const masks = masked ? [0, 4, 8, 12].map(at => at < 12 || packing === 6 || head >= 56 ? view.getUint32(40 + at, true) : 0)
    : depth === 16 ? [0x7c00, 0x3e0, 0x1f, 0] : [0xff0000, 0xff00, 0xff, 0xff000000];
  const channels = masks.map(mask => mask && { mask, shift: 31 - Math.clz32(mask & -mask), top: mask >>> 31 - Math.clz32(mask & -mask) });
  const table = head + (masked && head === 40 ? packing === 6 ? 16 : 12 : 0), step = old ? 3 : 4;
  const colors = depth > 8 ? (old ? 0 : view.getUint32(32, true)) : (!old && view.getUint32(32, true)) || 2 ** depth;
  const start = table + colors * step, rowBytes = Math.ceil(width * depth / 32) * 4, maskRow = Math.ceil(width / 32) * 4;
  const mask = start + rowBytes * height;
  if (mask > data.length) throw new RangeError();
  const out = new Uint8ClampedArray(width * height * 4);
  let sheer = false; // whether the pixels hold their own opacity
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const row = start + (tall < 0 ? y : height - 1 - y) * rowBytes, to = (y * width + x) * 4;
    if (depth <= 8) {
      const color = table + (data[row + (x * depth >> 3)] >> 8 - depth - (x * depth & 7) & 2 ** depth - 1) * step;
      if (color < start) [out[to + 2], out[to + 1], out[to]] = data.subarray(color, color + 3);
    } else {
      const at = row + x * depth / 8;
      const pixel = depth === 16 ? view.getUint16(at, true) : (data[at] | data[at + 1] << 8 | data[at + 2] << 16 | (depth === 32 ? data[at + 3] << 24 : 0)) >>> 0;
      channels.forEach((channel, c) => { if (channel) out[to + c] = ((pixel & channel.mask) >>> channel.shift) * 255 / channel.top; });
      sheer ||= out[to + 3] > 0;
    }
  }
  // Without opacity of their own, pixels are solid except where the mask hides them. Some files leave the mask out.
  if (!sheer) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const hidden = data[mask + (tall < 0 ? y : height - 1 - y) * maskRow + (x >> 3)] >> 7 - (x & 7) & 1;
    const to = (y * width + x) * 4;
    if (hidden) out.fill(0, to, to + 4); else out[to + 3] = 255;
  }
  return { width, height, depth, data: out };
}
