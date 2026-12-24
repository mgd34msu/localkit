// Builds small PSD files byte by byte from Adobe's file format specification, without the library the app uses.
//
//   makePsd({ width, height, depth: 8 or 16, layers, merged, alpha, realMerged, likeLocalKit110, palette })
//
// layers run from bottom to top. layer(...) makes one, group(...) wraps several. Colors are [r, g, b] or
// [r, g, b, a], or a function of x and y inside the layer. Blend modes are the four letters of the format.
// mask: { box, value(x, y), outside, off, relative, density (0 to 255), feather (pixels), vector: a second mask from a path }.
// relative says that box counts from the layer's corner. With a palette (a list of colors), the first value of each
// color is the number of its place in the palette.
const u16 = (value) => [(value >> 8) & 255, value & 255];
const u32 = (value) => [...u16(value >>> 16), ...u16(value)];
const letters = (text) => [...text].map((letter) => letter.charCodeAt(0));
const wide = (text) => {
  const units = Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
  return [...u32(units.length), ...units.flatMap(u16)];
};
const pad = (bytes, size) => [...bytes, ...Array((size - (bytes.length % size)) % size).fill(0)];
const colorAt = (color, x, y) => {
  const [r, g, b, a = 255] = typeof color === 'function' ? color(x, y) : color;
  return [r, g, b, a];
};

export const layer = (name, [left, top, width, height], color, extra = {}) => ({
  name, left, top, width, height, color, opacity: 255, fill: 255, blend: 'norm', ...extra,
});
export const group = (name, children, extra = {}) => ({ name, children, opacity: 255, blend: 'pass', ...extra });

function records(layers) {
  return layers.flatMap((item) =>
    item.children
      ? [{ divider: 3 }, ...records(item.children), { ...item, divider: 1 }]
      : [item],
  );
}

export function makePsd({ width, height, depth = 8, layers = [], merged = [0, 0, 0], alpha = false, realMerged, likeLocalKit110 = false, palette }) {
  const values = (list) => list.flatMap((value) => (depth === 16 ? u16(value * 257) : [value]));
  const plane = (w, h, color, channel) => {
    const list = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) list.push(colorAt(color, x, y)[channel]);
    return values(list);
  };
  const list = records(layers);
  const heads = [];
  const pixels = [];
  for (const item of list) {
    const { name = '</Layer group>', left = 0, top = 0, width: w = 0, height: h = 0, opacity = 255, fill = 255, blend = 'norm', mask } = item;
    const planes = [3, 0, 1, 2].map((channel, i) => [i - 1, w && h ? plane(w, h, item.color, channel) : []]);
    let maskBytes = u32(0);
    if (mask) {
      const box = ([l, t, w, h]) => [t, l, t + h, l + w].flatMap(u32);
      const gray = (one) => plane(one.box[2], one.box[3], (x, y) => [one.value(x, y), 0, 0], 0);
      const { vector, density = 255, feather = 0 } = mask, settings = density < 255 || feather > 0;
      const flags = (one) => (one.relative ? 1 : 0) + (one.off ? 2 : 0) + (one === vector ? 8 : 0) + (settings ? 16 : 0);
      const first = vector || mask, float = Buffer.alloc(8);
      float.writeDoubleBE(feather);
      planes.push([-2, gray(first)]);
      if (vector) planes.push([-3, gray(mask)]);
      const bytes = pad([
        ...box(first.box), first.outside || 0, flags(first),
        ...(vector ? [flags(mask), mask.outside || 0, ...box(mask.box)] : []),
        ...(settings ? [3, density, ...float] : []),
      ], 4);
      maskBytes = [...u32(bytes.length), ...bytes];
    }
    const block = (key, bytes) => [...letters('8BIM' + key), ...u32(bytes.length), ...bytes];
    const extra = [
      ...maskBytes, ...u32(0), ...pad([0], 4), ...block('luni', pad(wide(name), 4)),
      ...(fill < 255 ? block('iOpa', [fill, 0, 0, 0]) : []),
      ...(item.divider === 3 ? block('lsct', u32(3)) : item.divider ? block('lsct', [...u32(1), ...letters('8BIM' + blend)]) : []),
    ];
    heads.push(
      ...[top, left, top + h, left + w].flatMap(u32), ...u16(planes.length),
      ...planes.flatMap(([id, bytes]) => [...u16(id), ...u32(bytes.length + 2)]),
      ...letters('8BIM' + (item.divider && blend === 'pass' ? 'norm' : blend)), opacity, item.clipped ? 1 : 0, item.hidden ? 10 : 8, 0,
      ...u32(extra.length), ...extra,
    );
    for (const [, bytes] of planes) pixels.push(0, 0, ...bytes);
  }
  const info = pad([...u16(alpha ? -list.length : list.length), ...heads, ...pixels], 4);
  const layerPart = !list.length ? [] : depth === 8 ? [...u32(info.length), ...info, ...u32(0)] : [...u32(0), ...u32(0), ...letters('8BIMLr16'), ...u32(info.length), ...info];
  const resource = (id, bytes) => [...letters('8BIM'), ...u16(id), 0, 0, ...u32(bytes.length), ...pad(bytes, 2)];
  const resources = [
    ...(realMerged === undefined ? [] : resource(1057, [...u32(1), realMerged ? 1 : 0, ...wide('a'), ...wide('b'), ...u32(1)])),
    ...(likeLocalKit110 ? [...resource(1026, list.flatMap(() => [0, 0])), ...resource(1072, list.map(() => 1))] : []),
  ];
  const colors = palette ? [0, 1, 2].flatMap((channel) => Array.from({ length: 256 }, (_, i) => palette[i]?.[channel] ?? 0)) : [];
  const channels = palette ? [0] : [0, 1, 2, ...(alpha ? [3] : [])];
  const picture = channels.flatMap((channel) => plane(width, height, merged, channel));
  return Buffer.concat([
    Buffer.from([...letters('8BPS'), ...u16(1), 0, 0, 0, 0, 0, 0, ...u16(channels.length), ...u32(height), ...u32(width), ...u16(depth), ...u16(palette ? 2 : 3), ...u32(colors.length), ...colors, ...u32(resources.length), ...resources, ...u32(layerPart.length)]),
    Buffer.from(layerPart),
    Buffer.from([0, 0, ...picture]),
  ]);
}

// Reads the layer records of a PSD back: name, position, blend mode, opacity and visibility, from bottom to top.
export function layerRecords(bytes) {
  let at = 26;
  at += 4 + bytes.readUInt32BE(at);
  at += 4 + bytes.readUInt32BE(at);
  at += 8;
  const count = Math.abs(bytes.readInt16BE(at));
  at += 2;
  return Array.from({ length: count }, () => {
    const [top, left, bottom, right] = [0, 4, 8, 12].map((offset) => bytes.readInt32BE(at + offset));
    at += 18 + 6 * bytes.readUInt16BE(at + 16);
    const [blend, opacity, flags] = [bytes.toString('latin1', at + 4, at + 8), bytes[at + 8], bytes[at + 10]];
    const end = at + 16 + bytes.readUInt32BE(at + 12);
    const unicode = bytes.indexOf('8BIMluni', at, 'latin1') + 12;
    const name = Array.from({ length: bytes.readUInt32BE(unicode) }, (_, i) => String.fromCharCode(bytes.readUInt16BE(unicode + 4 + i * 2))).join('');
    at = end;
    return { name: name.replace(/\0+$/, ''), box: [left, top, right - left, bottom - top], blend, opacity, hidden: Boolean(flags & 2) };
  });
}
