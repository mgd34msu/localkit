// Brotli data (RFC 7932). The reader is the one in fontkit, which LocalKit has for PDF fonts: WOFF2 fonts are compressed
// with Brotli. fontkit does not offer it on its own, so the data is handed over as a font with one table. No page access.
const DAMAGED = 'This compressed data is damaged.';

/** Loads the reader. It gives a function (bytes, size) => bytes, where `size` is the length of the data without compression. */
export async function brotliReader() {
  const { default: fontkit } = await import('@pdf-lib/fontkit');
  return (bytes, size) => {
    if (!size) return new Uint8Array();
    const head = new Uint8Array(48), view = new DataView(head.buffer), length = [];
    // The size of the table: seven bits in each byte, the highest ones first.
    for (let rest = size; rest || !length.length; rest = Math.floor(rest / 128)) length.unshift(rest % 128 | (length.length ? 128 : 0));
    const font = new Uint8Array(49 + length.length + bytes.length);
    view.setUint32(0, 0x774f4632); // wOF2
    view.setUint32(4, 0x10000);
    view.setUint32(8, font.length);
    view.setUint16(12, 1); // tables
    view.setUint32(16, size);
    view.setUint32(20, bytes.length);
    font.set(head);
    font.set(length, 49); // behind a zero, which says that the table is a cmap
    font.set(bytes, 49 + length.length);
    let data;
    try {
      const read = fontkit.create(font);
      read._decompress();
      data = read.stream.buffer;
    } catch { throw new Error(DAMAGED); }
    return new Uint8Array(data.buffer, data.byteOffset, data.length);
  };
}
