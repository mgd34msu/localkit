// ICC colour profiles for test pictures.
import { crc32, deflateSync } from 'node:zlib';

// Red, green and blue as a profile holds them.
export const SRGB = [[0.4361, 0.2225, 0.0139], [0.3851, 0.7169, 0.0971], [0.1431, 0.0606, 0.7141]];
export const DISPLAY_P3 = [[0.5151, 0.2412, -0.0011], [0.292, 0.6922, 0.0419], [0.1571, 0.0666, 0.7841]];
const fixed = (values) => { const out = Buffer.alloc(values.length * 4); values.forEach((value, i) => out.writeInt32BE(Math.round(value * 65536), i * 4)); return out; };
const tag = (type, ...parts) => Buffer.concat([Buffer.from(type + '\0\0\0\0'), ...parts]);
export const CURVES = {
  srgb: tag('para', Buffer.from([0, 3, 0, 0]), fixed([2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045])),
  // A formula by its number in ICC, with its values
  para: (type, ...values) => tag('para', Buffer.from([0, type, 0, 0]), fixed(values)),
  gamma: (value) => tag('curv', Buffer.from([0, 0, 0, 1, Math.floor(value), Math.round(value % 1 * 256), 0, 0])),
  table: (count) => {
    const data = Buffer.alloc(4 + count * 2);
    data.writeUInt32BE(count);
    for (let i = 0; i < count; i++) { const x = i / (count - 1); data.writeUInt16BE(Math.round((x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4) * 65535), 4 + i * 2); }
    return tag('curv', data);
  },
};
// A profile for a screen with these primaries, or for grey pictures when there are none.
export const colourProfile = (primaries, curve = CURVES.srgb) =>
  profileOf(primaries ? 'mntrRGB XYZ ' : 'mntrGRAYXYZ ', primaries ? ['r', 'g', 'b'].flatMap((name, i) => [[name + 'XYZ', tag('XYZ ', fixed(primaries[i]))], [name + 'TRC', curve]]) : [['kTRC', curve]]);
// A profile that holds its colours in a table, as those of scanners and printers do: XYZ or Lab colours, in a table of the type mft1, mft2 or
// mAB. `light` is the curve in front of it. The table has only the eight corners, black, blue, green and so on, and all others are mixed.
export function tableProfile(primaries, light, type = 'mft2', isLab = false) {
  const [size, most] = type === 'mft1' ? [1, 255] : [2, 65535], entries = size === 1 ? 256 : 1024, white = [0.9642, 1, 0.8249];
  const numbers = (values) => { const out = Buffer.alloc(values.length * size); values.forEach((value, i) => out.writeUIntBE(Math.round(Math.min(1, Math.max(0, value)) * most), i * size, size)); return out; };
  const curve = numbers(Array.from({ length: entries }, (_, i) => light(i / (entries - 1)))), same = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const corners = numbers(Array.from({ length: 8 }, (_, i) => {
    const xyz = [0, 1, 2].map((at) => [4, 2, 1].reduce((sum, bit, j) => sum + (i & bit ? primaries[j][at] : 0), 0));
    if (!isLab) return xyz.map((value) => value * 32768 / 65535); // 1 is half of the largest number.
    const [x, y, z] = xyz.map((value, j) => { const share = value / white[j]; return share > 216 / 24389 ? Math.cbrt(share) : (24389 / 27 * share + 16) / 116; });
    return [(116 * y - 16) / 100, (500 * (x - y) + 128) / 255, (200 * (y - z) + 128) / 255].map((value) => type === 'mft2' ? value * 65280 / 65535 : value);
  }).flat());
  const shape = { mft1: () => [Buffer.from([3, 3, 2, 0]), fixed(same), curve, curve, curve, corners, ...Array(3).fill(Buffer.from(Array.from({ length: 256 }, (_, i) => i)))],
    mft2: () => [Buffer.from([3, 3, 2, 0]), fixed(same), Buffer.from([entries >> 8, entries & 255, 0, 2]), curve, curve, curve, corners, numbers([0, 1, 0, 1, 0, 1])],
    // Its parts stand behind each other: three curves that change nothing, the table, and the curves in front of it.
    'mAB ': () => [Buffer.from([3, 3, 0, 0, 0, 0, 0, 32, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 80, 0, 0, 0, 148]), ...Array(3).fill(tag('para', Buffer.alloc(4), fixed([1]))), Buffer.from([2, 2, 2, ...Array(13).fill(0), 2, 0, 0, 0]), corners, ...Array(3).fill(tag('curv', Buffer.from([0, 0, entries >> 8, entries & 255]), curve))] };
  return profileOf(isLab ? 'scnrRGB Lab ' : 'scnrRGB XYZ ', [['A2B0', tag(type, ...shape[type]())]]);
}
function profileOf(kind, colours) {
  const words = (text) => tag('mluc', Buffer.from([0, 0, 0, 1, 0, 0, 0, 12, 101, 110, 85, 83, 0, 0, 0, text.length * 2, 0, 0, 0, 28]), Buffer.from(text, 'utf16le').swap16());
  const tags = [['desc', words('Test')], ['cprt', words('None')], ['wtpt', tag('XYZ ', fixed([0.9642, 1, 0.8249]))], ...colours];
  const head = Buffer.alloc(132 + tags.length * 12), body = [];
  let at = head.length;
  tags.forEach(([name, data], i) => {
    const padded = Buffer.concat([data, Buffer.alloc(-data.length & 3)]);
    head.write(name, 132 + i * 12);
    head.writeUInt32BE(at, 136 + i * 12);
    head.writeUInt32BE(data.length, 140 + i * 12);
    body.push(padded);
    at += padded.length;
  });
  head.writeUInt32BE(at, 0);
  head.writeUInt32BE(0x04300000, 8);
  head.write(kind, 12);
  head.write('acsp', 36);
  fixed([0.9642, 1, 0.8249]).copy(head, 68);
  head.writeUInt32BE(tags.length, 128);
  return Buffer.concat([head, ...body]);
}
// Adds a chunk to a PNG, right after its header.
export function withPngChunk(png, name, data) {
  const body = Buffer.concat([Buffer.from(name), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([png.subarray(0, 33), size, body, sum, png.subarray(33)]);
}
// Adds a profile to a PNG, or to a JPEG in parts of at most `limit` bytes.
export function withProfile(picture, profile, limit = 65000) {
  if (picture[0] === 0x89) return withPngChunk(picture, 'iCCP', Buffer.concat([Buffer.from('Test\0\0'), deflateSync(profile)]));
  const count = Math.ceil(profile.length / limit);
  const parts = Array.from({ length: count }, (_, i) => {
    const part = profile.subarray(i * limit, (i + 1) * limit), head = Buffer.from([0xff, 0xe2, 0, 0]);
    head.writeUInt16BE(part.length + 16, 2);
    return Buffer.concat([head, Buffer.from('ICC_PROFILE\0'), Buffer.from([i + 1, count]), part]);
  });
  return Buffer.concat([picture.subarray(0, 2), ...parts, picture.subarray(2)]);
}
