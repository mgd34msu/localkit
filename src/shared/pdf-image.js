// Pictures for the PDFs LocalKit writes. PDF files take PNG and JPEG, so every other picture the browser can show is
// redrawn as PNG, and photos that carry a rotation tag are turned upright.
import { drawSmooth, imageBlob } from './canvas.js';
import { contentTypes } from './file-routing.js';
import { rememberNote } from './removed-notes.js';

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
// Whether a JPEG has its end mark. A file that was cut off has none. A small picture inside the file has one of its own.
export function jpegEnds(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 2; at >= 0 && at + 1 < bytes.length;) {
    const mark = bytes[at + 1];
    if (bytes[at] !== 0xff) at = bytes.indexOf(0xff, at);
    else if (mark === 0xd9) return true;
    else if (mark === 0xff) at++;
    else if (mark < 2 || (mark >= 0xd0 && mark <= 0xd8)) at += 2; // a part of the pixels or a mark without content
    else if (at + 3 < bytes.length) at += 2 + view.getUint16(at + 2);
    else return false;
  }
  return false;
}
// The number of bytes that come out of packed data before a mistake in it. What was unpacked from a piece together with the
// mistake is lost, so the pieces are small at the start.
async function unpackedBefore(blob, enough) {
  const packed = new Uint8Array(await blob.arrayBuffer());
  const stream = new DecompressionStream('deflate'), writer = stream.writable.getWriter(), reader = stream.readable.getReader();
  let count = 0;
  const reading = (async () => { for (let part; !(part = await reader.read()).done;) count += part.value.length; })().catch(() => {});
  try {
    for (let at = 0, step = 16; at < packed.length && count < enough; at += step, step = Math.min(step * 2, 65536)) await writer.write(packed.subarray(at, at + step));
    if (count >= enough) { reader.cancel().catch(() => {}); return count; }
    await writer.close();
  } catch { /* The mistake */ }
  await reading;
  return count;
}
// What is known about a PNG: 'cut off' when parts are missing, 'damaged' when not even its first row of pixels can be
// unpacked, 'odd' when its pixels do not unpack cleanly, else 'whole'. Firefox shows a damaged one as a black area.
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
  if (!packed.length) return 'odd';
  const pixels = new Blob(packed);
  try {
    const reader = pixels.stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    while (!(await reader.read()).done);
    return 'whole';
  } catch {
    const samples = { 2: 3, 4: 2, 6: 4 }[bytes[25]] || 1, row = bytes[28] ? 2 : 1 + Math.ceil(view.getUint32(16) * bytes[24] * samples / 8);
    return await unpackedBefore(pixels, row) < row ? 'damaged' : 'odd';
  }
}
// Whether an ICC profile describes sRGB, judged by its primaries and its curves, because names differ from program to program.
function isSRGBProfile(profile) {
  const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength), tags = {};
  const word = at => String.fromCharCode(...profile.subarray(at, at + 4)), fixed = at => view.getInt32(at) / 65536;
  for (let i = 0; i < view.getUint32(128); i++) tags[word(132 + i * 12)] = view.getUint32(136 + i * 12);
  const colours = { 'RGB ': 'rgb', GRAY: 'k' }[word(16)];
  if (!colours || tags.A2B0 || tags.A2B1 || tags.cicp) return false;
  const curve = at => {
    const count = view.getUint32(at + 8);
    if (word(at) === 'curv') {
      if (count < 2) return x => x ** (count ? view.getUint16(at + 12) / 256 : 1);
      return x => {
        const place = x * (count - 1), low = Math.floor(place), value = i => view.getUint16(at + 12 + Math.min(i, count - 1) * 2) / 65535;
        return value(low) + (value(low + 1) - value(low)) * (place - low);
      };
    }
    const type = view.getUint16(at + 8), n = i => fixed(at + 12 + i * 4);
    if (word(at) !== 'para' || ![0, 3].includes(type)) return () => NaN;
    return x => type && x < n(4) ? n(3) * x : (type ? n(1) * x + n(2) : x) ** n(0);
  };
  const close = (value, wanted, distance) => Math.abs(value - wanted) <= distance;
  const primaries = { r: [.4361, .2225, .0139], g: [.3851, .7169, .0971], b: [.1431, .0606, .7141] };
  return [...colours].every(name => (primaries[name] || []).every((wanted, i) => close(fixed(tags[name + 'XYZ'] + 8 + i * 4), wanted, .003))
    && [.1, .25, .5, .75].every(x => close(curve(tags[name + 'TRC'])(x), ((x + .055) / 1.055) ** 2.4, .0015)));
}
// Whether the plain numbers of a PNG or JPEG are its sRGB colours. Other pictures have a colour profile, or are CMYK.
export async function hasPlainColours(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (pictureKind(bytes) === 'image/jpeg') {
      const parts = [];
      for (let at = 2; at + 10 < bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda;) {
        const marker = bytes[at + 1];
        if (marker === 0xff) { at++; continue; }
        const end = at + 2 + view.getUint16(at + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && bytes[at + 9] === 4) return false;
        if (marker === 0xe2 && String.fromCharCode(...bytes.subarray(at + 4, at + 16)) === 'ICC_PROFILE\0') parts[bytes[at + 16]] = bytes.subarray(at + 18, end);
        at = end;
      }
      return !parts.length || isSRGBProfile(new Uint8Array(await new Blob(parts.filter(Boolean)).arrayBuffer()));
    }
    const chunks = {};
    for (let at = 8; at + 12 <= bytes.length;) {
      const size = view.getUint32(at), name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      if (name === 'IDAT') break;
      chunks[name] = bytes.subarray(at + 8, at + 8 + size);
      at += size + 12;
    }
    const { cICP, iCCP, sRGB, gAMA, cHRM } = chunks;
    if (cICP) return cICP.join() === '1,13,0,1';
    if (iCCP) {
      const packed = new Blob([iCCP.subarray(iCCP.indexOf(0) + 2)]).stream().pipeThrough(new DecompressionStream('deflate'));
      return isSRGBProfile(new Uint8Array(await new Response(packed).arrayBuffer()));
    }
    if (sRGB) return true;
    // Both hold their values times 100,000: the exponent, and the positions of white, red, green and blue.
    const near = (chunk, wanted) => !chunk || wanted.every((value, i) => Math.abs(new DataView(chunk.buffer, chunk.byteOffset).getUint32(i * 4) - value) <= 500);
    return near(gAMA, [45455]) && near(cHRM, [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000]);
  } catch { return false; } // a damaged profile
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
// `name` is what a message calls a picture that the user chose. PDF files get the plain numbers of a picture without its
// colour profile, so pictures whose colours would change by that are redrawn in the colours the browser shows.
// `keepProfile` leaves them as they are, for files whose readers understand colour profiles, such as EPUB.
// `room` is the place [width, height] on the page that the picture is fitted into, in points. A picture with more than 300 dots
// per inch there is reduced to that, because a printer cannot show more, and photos would make every document very large.
const PRINT_DPI = 300;
export async function pictureForPDF(blob, name, { keepProfile = false, room } = {}) {
  let data = await blob.arrayBuffer(), bytes = new Uint8Array(data);
  const kind = pictureKind(bytes);
  const unreadable = () => { throw new Error(`${name || 'The picture'} could not be read. Choose a PNG, JPEG, WebP, GIF, BMP or SVG picture.`); };
  let isWhole = false;
  if (kind === 'image/png') {
    const { mendedPNG } = await import('./png-mend.js'), whole = await mendedPNG(bytes).catch(() => null);
    isWhole = Boolean(whole) && bytes[12] === 0x49; // Files of Apple's programs have another part in front of IHDR.
    if (whole && whole !== bytes) { bytes = whole; data = whole.buffer; blob = new Blob([whole], { type: kind }); }
  }
  const state = isWhole ? 'whole' : kind === 'image/png' ? await pngState(bytes) : kind && jpegOrientation(bytes) === 1 && jpegEnds(bytes) ? 'whole' : '';
  if (state === 'cut off' || state === 'damaged') unreadable();
  // The browser takes the type from the name, which can be wrong. A drawing is text, and any other picture is not.
  const named = /svg/i.test(blob.type), others = kind ? [kind] : contentTypes(bytes.subarray(0, 2048)), isText = !others.length || others.includes('txt');
  const vector = isText && (named || /^[^<]*<(?:\?xml|svg|!--|!doctype svg)/i.test(new TextDecoder().decode(bytes.subarray(0, 300))));
  // Browsers read a picture of this kind as UTF-8, whatever encoding it names.
  const { svgText, withViewBox } = vector ? await import('./svg.js') : {}, markup = vector && await svgText(blob);
  let url = URL.createObjectURL(vector ? new Blob([markup], { type: 'image/svg+xml' }) : new Blob([bytes], { type: named ? kind : blob.type }));
  try {
    const isCut = kind === 'image/jpeg' && !jpegEnds(bytes);
    // Safari draws what is there of a cut-off JPEG, but decode() refuses the file.
    const shown = async () => {
      const image = new Image();
      const loaded = isCut && new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; });
      image.src = url;
      await (loaded || image.decode()).catch(unreadable);
      return image;
    };
    let image = await shown();
    // Browsers show a JPEG as far as it goes. The tool says what is missing.
    if (isCut) {
      const { pictureNote, pictureOf } = await import('./pictures.js'), opened = await pictureOf(blob), note = pictureNote(opened);
      opened.close();
      if (note) rememberNote(blob, note);
    }
    const width = image.naturalWidth || 300, height = image.naturalHeight || 150, longest = Math.max(width, height);
    const fitting = room ? Math.min(room[0] / width, room[1] / height) * PRINT_DPI / 72 : Infinity;
    if (vector) {
      const { steadyDrawing } = await import('./svg-frame.js'), drawing = await steadyDrawing(withViewBox(markup, width, height), { width, height });
      if (drawing !== markup) {
        URL.revokeObjectURL(url);
        url = URL.createObjectURL(new Blob([drawing], { type: 'image/svg+xml' }));
        // Firefox goes on drawing the first file of an element that gets another one.
        image = await shown();
      }
    }
    const redraw = async () => {
      // Drawings are redrawn large enough for print. Browsers refuse canvases that are much larger than this.
      const scale = Math.min(fitting, vector ? 2000 / longest : Math.min(1, 8000 / longest)), whole = scale === fitting ? Math.floor : Math.round;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, whole(width * scale));
      canvas.height = Math.max(1, whole(height * scale));
      const context = canvas.getContext('2d');
      drawSmooth(context, image, 0, 0, canvas.width, canvas.height);
      // Browsers accept a picture with damaged pixels and draw nothing. Transparent GIFs inside documents are only spacers.
      if ((kind || name) && isBlank(canvas, context)) unreadable();
      const type = kind || 'image/png';
      const redrawn = await imageBlob(canvas, kind === 'image/jpeg' ? 'JPEG' : 'PNG', 92)
        .catch(() => { throw new Error(`${name || 'The picture'} is too large to use here. Choose a smaller one.`); });
      return { data: await redrawn.arrayBuffer(), type, width, height };
    };
    if (state === 'whole' && fitting >= 1 && (keepProfile || await hasPlainColours(bytes))) return { data, type: kind, redraw };
    return await redraw();
  } finally { URL.revokeObjectURL(url); }
}
export async function embedPicture(document, picture) {
  const embed = ({ type, data }) => type === 'image/png' ? document.embedPng(data) : document.embedJpg(data);
  // A picture that the browser shows and pdf-lib cannot read, such as a JPEG with an unusual header, is redrawn.
  return embed(picture).catch(async error => { if (!picture.redraw) throw error; return embed(await picture.redraw()); });
}
