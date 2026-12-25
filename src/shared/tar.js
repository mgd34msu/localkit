// Tells whether a file is a TAR archive, by the header in its first block. This is part of the start file, because a dropped
// file is looked at with it. What only a run needs is in tar-files.js.

export const BLOCK = 512;
export const ascii = bytes => String.fromCharCode(...bytes);

// Octal digits, or a binary number when the first bit is set (GNU, for sizes of 8 GB and more).
export function numberAt(header, offset, length) {
  const field = header.subarray(offset, offset + length);
  if (field[0] & 0x80) {
    let value = field[0] & 0x40 ? -1 : 0;
    for (const [i, byte] of field.entries()) value = value * 256 + (i || value ? byte : byte & 0x7f);
    return value;
  }
  const digits = ascii(field).replace(/\0[\s\S]*$/, '').trim();
  return digits === '' ? 0 : /^[0-7]+$/.test(digits) ? parseInt(digits, 8) : NaN;
}
// The checksum counts its own field as spaces. Very old programs added signed bytes.
export function checksumFits(header) {
  let sum = 0, signed = 0;
  for (let i = 0; i < BLOCK; i++) {
    const byte = i >= 148 && i < 156 ? 32 : header[i];
    sum += byte; signed += byte > 127 ? byte - 256 : byte;
  }
  const stored = numberAt(header, 148, 8);
  return stored === sum || stored === signed;
}
export const isTar = bytes => bytes.length >= BLOCK && bytes.subarray(0, BLOCK).some(byte => byte) && checksumFits(bytes.subarray(0, BLOCK));
