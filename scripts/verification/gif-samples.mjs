// Writes small GIF files for the tests, with full control over delays, disposal, frame areas and color tables.
export const COLORS = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [17, 34, 51], [1, 1, 1]];

const u16 = (number) => [number & 255, (number >> 8) & 255];
const table = (colors) => Array.from({ length: 768 }, (_, i) => colors[Math.floor(i / 3)]?.[i % 3] ?? 0);
// frames: [{ fill: (x, y) => color number, left, top, width, height, delay in hundredths of a second or null for none,
// dispose, clear: transparent color number, colors: own table, interlaced }]
export function gifFile({ width, height, loop, background = 0, shared = true, frames }) {
  const bytes = [...Buffer.from('GIF89a'), ...u16(width), ...u16(height), shared ? 0xf7 : 0x70, background, 0];
  if (shared) bytes.push(...table(COLORS));
  if (loop !== undefined) bytes.push(0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, ...u16(loop), 0);
  for (const { fill, left = 0, top = 0, width: wide = width, height: high = height, delay = 10, dispose = 0, clear, colors, interlaced } of frames) {
    if (delay !== null) bytes.push(0x21, 0xf9, 4, (dispose << 2) | (clear === undefined ? 0 : 1), ...u16(delay), clear ?? 0, 0);
    bytes.push(0x2c, ...u16(left), ...u16(top), ...u16(wide), ...u16(high), (colors ? 0x87 : 0) | (interlaced ? 0x40 : 0));
    if (colors) bytes.push(...table(colors));
    const rows = Array.from({ length: high }, (_, y) => y), pass = (y) => (y % 8 === 0 ? 0 : y % 8 === 4 ? 1 : y % 4 === 2 ? 2 : 3);
    if (interlaced) rows.sort((a, b) => pass(a) - pass(b) || a - b);
    // Nine-bit codes: a clear code every 200 pixels keeps the code size.
    const data = [];
    let bits = 0, held = 0;
    const put = (code) => { bits |= code << held; held += 9; while (held >= 8) { data.push(bits & 255); bits >>= 8; held -= 8; } };
    rows.forEach((y, row) => { for (let x = 0; x < wide; x++) { if ((row * wide + x) % 200 === 0) put(256); put(fill(x, y)); } });
    put(257);
    if (held) data.push(bits & 255);
    bytes.push(8);
    for (let at = 0; at < data.length; at += 255) { const part = data.slice(at, at + 255); bytes.push(part.length, ...part); }
    bytes.push(0);
  }
  return new Uint8Array([...bytes, 0x3b]);
}
