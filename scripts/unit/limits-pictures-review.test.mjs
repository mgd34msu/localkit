// PNG files whose packed data stands for far more than their picture.
import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { mendedPNG } from '../../src/shared/png-mend.js';
import { processorTime } from './processor-time.mjs';

const chunk = (name, data) => {
  const part = Buffer.alloc(data.length + 12);
  part.writeUInt32BE(data.length);
  part.write(name, 4, 'latin1');
  part.set(data, 8);
  part.writeUInt32BE(crc32(part.subarray(4, -4)), data.length + 8);
  return part;
};
const file = packed => Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', Buffer.from([0, 0, 0, 40, 0, 0, 0, 30, 8, 2, 0, 0, 0])), chunk('IDAT', packed), chunk('IEND', Buffer.alloc(0))]);
const packedIn = bytes => { const { buffer, byteOffset } = bytes, view = Buffer.from(buffer, byteOffset, bytes.length); let at = 8; while (view.toString('latin1', at + 4, at + 8) !== 'IDAT') at += view.readUInt32BE(at) + 12; return view.subarray(at + 8, at + 8 + view.readUInt32BE(at)); };

test('a PNG with far more packed data than pixels is not unpacked to its end, and keeps its pixels', async () => {
  const size = 30 * (40 * 3 + 1), pixels = Buffer.from(Array.from({ length: size }, (_, i) => i % 121 ? i * i >> 3 & 255 : 0));
  const packed = deflateSync(Buffer.concat([pixels, Buffer.alloc(6e8)]), { level: 1 }), wrong = Buffer.from(packed);
  wrong[wrong.length - 1] ^= 1;
  for (const [name, data] of [['with the right checksum', packed], ['with a wrong one', wrong]]) {
    const start = processorTime(), made = await mendedPNG(new Uint8Array(file(data))), time = processorTime() - start;
    assert.ok(inflateSync(packedIn(made)).equals(pixels), name);
    assert.ok(time < 1500, `${name}: ${Math.round(time)} ms`);
  }
  // A few bytes behind the pixels are left where they are.
  const few = new Uint8Array(file(deflateSync(Buffer.concat([pixels, Buffer.alloc(500)]))));
  assert.equal(await mendedPNG(few), few);
});
