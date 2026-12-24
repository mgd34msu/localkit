// Pictures for the PDFs LocalKit writes. PDF files take PNG and JPEG, so every other picture the browser can show is
// redrawn as PNG, and photos that carry a rotation tag are turned upright.
export function pictureKind(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg' : '';
}
// The EXIF orientation of a JPEG, 1 when there is none.
export function jpegOrientation(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 2; at + 10 < bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda; at += 2 + view.getUint16(at + 2)) {
    if (bytes[at + 1] !== 0xe1 || view.getUint32(at + 4) !== 0x45786966) continue;
    const start = at + 10;
    if (start + 8 > bytes.length) return 1;
    const little = view.getUint16(start) === 0x4949, entries = start + view.getUint32(start + 4, little);
    if (entries + 2 > bytes.length) return 1;
    for (let i = 0, entry = entries + 2; i < view.getUint16(entries, little) && entry + 12 <= bytes.length; i++, entry += 12) {
      if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little);
    }
    return 1;
  }
  return 1;
}
// What is known about a PNG: 'cut off' when parts are missing, 'odd' when its pixels do not unpack cleanly, else 'whole'.
// pdf-lib never returns from a file that was cut off.
export async function pngState(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), packed = [];
  for (let at = 8, size; ; at += size + 12) {
    if (at + 12 > bytes.length) return 'cut off';
    size = view.getUint32(at);
    if (at + size + 12 > bytes.length) return 'cut off';
    const name = view.getUint32(at + 4);
    if (name === 0x49454e44) break;
    if (name === 0x49444154) packed.push(bytes.subarray(at + 8, at + 8 + size));
  }
  try {
    const reader = new Blob(packed).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    while (!(await reader.read()).done);
    return packed.length ? 'whole' : 'odd';
  } catch { return 'odd'; }
}
// Whether nothing at all is drawn on a canvas. Reads it in strips, because a large picture needs much memory.
function isBlank(canvas, context) {
  const rows = Math.max(1, Math.floor(2 ** 20 / canvas.width));
  for (let y = 0; y < canvas.height; y += rows) {
    const { data } = context.getImageData(0, y, canvas.width, Math.min(rows, canvas.height - y));
    if (new Uint32Array(data.buffer).some(Boolean)) return false;
  }
  return true;
}
// Returns { data, type, width, height } for embedPicture(): PNG or JPEG bytes, and the size in CSS pixels when it was redrawn.
// `name` is what a message calls a picture that the user chose.
export async function pictureForPDF(blob, name) {
  const data = await blob.arrayBuffer(), bytes = new Uint8Array(data), kind = pictureKind(bytes);
  const unreadable = () => { throw new Error(`${name || 'The picture'} could not be read. Choose a PNG, JPEG, WebP, GIF, BMP or SVG picture.`); };
  const state = kind === 'image/png' ? await pngState(bytes) : kind && jpegOrientation(bytes) === 1 ? 'whole' : '';
  if (state === 'cut off') unreadable();
  const vector = !kind && (/svg/i.test(blob.type) || /^[^<]*<(?:\?xml|svg|!--|!doctype svg)/i.test(new TextDecoder().decode(bytes.subarray(0, 300))));
  const url = URL.createObjectURL(vector ? new Blob([data], { type: 'image/svg+xml' }) : blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(unreadable);
    const width = image.naturalWidth || 300, height = image.naturalHeight || 150, longest = Math.max(width, height);
    const redraw = async () => {
      // Drawings are redrawn large enough for print. Browsers refuse canvases that are much larger than this.
      const scale = vector ? 2000 / longest : Math.min(1, 8000 / longest);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      // Browsers accept a picture with damaged pixels and draw nothing. Transparent GIFs inside documents are only spacers.
      if ((kind || name) && isBlank(canvas, context)) unreadable();
      const type = kind || 'image/png';
      const redrawn = await new Promise(resolve => canvas.toBlob(resolve, type, .92));
      if (!redrawn) throw new Error(`${name || 'The picture'} is too large to use in a PDF.`);
      return { data: await redrawn.arrayBuffer(), type, width, height };
    };
    if (state === 'whole') return { data, type: kind, redraw };
    return await redraw();
  } finally { URL.revokeObjectURL(url); }
}
export async function embedPicture(document, picture) {
  const embed = ({ type, data }) => type === 'image/png' ? document.embedPng(data) : document.embedJpg(data);
  // A picture that the browser shows and pdf-lib cannot read, such as a JPEG with an unusual header, is redrawn.
  return embed(picture).catch(async error => { if (!picture.redraw) throw error; return embed(await picture.redraw()); });
}
