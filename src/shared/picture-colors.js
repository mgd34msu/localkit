// The colors of picture files on screens with a color profile of their own. Firefox gives a picture that names its colors the
// numbers of the screen instead of those of sRGB, and every file made from it would have wrong colors. There LocalKit reads the
// plain numbers and converts them itself.
//
//   const bitmap = await bitmapOf(blob)          like createImageBitmap(blob), always in sRGB
//   const bitmap = await steadyBitmap(blob)      null where the browser does it right, or where the profile is not understood
//   const markup = await steadyLinks(markup)      the same for the pictures inside of a drawing
//   const { cmyk, icc, cicp } = await colorsIn(bytes)   what a PNG, JPEG, WebP or AVIF file says about its colors
import { linksIn } from './ready-image.js';

const SRGB = [[.4361, .2225, .0139], [.3851, .7169, .0971], [.1431, .0606, .7141]], P3 = [[.5151, .2412, -.0011], [.292, .6922, .0419], [.1571, .0666, .7841]];
const toLinear = x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4, fromLinear = x => x <= .0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - .055;
const letters = (bytes, at, count = 4) => String.fromCharCode(...bytes.subarray(at, at + count));
const joined = async parts => new Uint8Array(await new Blob(parts).arrayBuffer());

export function pictureKind(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg' : '';
}
// `icc`: the profile. `cicp`: the numbers of the primaries and the curve, and in a PNG also matrix and range. `gamma`, `primaries`: the parts gAMA and cHRM of a PNG.
export async function colorsIn(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (pictureKind(bytes) === 'image/jpeg') {
    const parts = [];
    for (let at = 2; at + 10 < bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda;) {
      const marker = bytes[at + 1];
      if (marker === 0xff) { at++; continue; }
      const end = at + 2 + view.getUint16(at + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && bytes[at + 9] === 4) return { cmyk: true };
      if (marker === 0xe2 && letters(bytes, at + 4, 12) === 'ICC_PROFILE\0') parts[bytes[at + 16]] = bytes.subarray(at + 18, end);
      at = end;
    }
    return parts.length ? { icc: await joined(parts.filter(Boolean)) } : {};
  }
  if (letters(bytes, 0) === 'RIFF') {
    for (let at = 12; at + 8 <= bytes.length;) {
      const size = view.getUint32(at + 4, true);
      if (letters(bytes, at) === 'ICCP') return { icc: bytes.slice(at + 8, at + 8 + size) };
      at += 8 + size + size % 2;
    }
    return {};
  }
  if (letters(bytes, 4) === 'ftyp') {
    const end = Math.min(bytes.length - 12, 65536);
    for (let at = 8; at < end; at++) if (bytes[at] === 0x63 && letters(bytes, at, 4) === 'colr') {
      const kind = letters(bytes, at + 4);
      if (kind === 'nclx') return { cicp: [view.getUint16(at + 8), view.getUint16(at + 10)] };
      if (kind === 'prof' || kind === 'rICC') return { icc: bytes.slice(at + 8, at - 4 + view.getUint32(at - 4)) };
    }
    return {};
  }
  const chunks = {};
  for (let at = 8; at + 12 <= bytes.length;) {
    const size = view.getUint32(at), name = letters(bytes, at + 4);
    if (name === 'IDAT') break;
    chunks[name] = bytes.subarray(at + 8, at + 8 + size);
    at += size + 12;
  }
  const { cICP, iCCP, sRGB, gAMA: gamma, cHRM: primaries } = chunks;
  if (cICP) return { cicp: [...cICP] };
  if (iCCP) return { icc: new Uint8Array(await new Response(new Blob([iCCP.subarray(iCCP.indexOf(0) + 2)]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()) };
  return sRGB ? {} : { gamma, primaries };
}

// A profile as { curves, primaries }: three functions from 0..1 to 0..1, and red, green and blue in the numbers of ICC. A gray one
// has no primaries. null for the profiles of printers and others with tables.
function readProfile(profile) {
  const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength), tags = {}, fixed = at => view.getInt32(at) / 65536;
  for (let i = 0; i < view.getUint32(128); i++) tags[letters(profile, 132 + i * 12)] = view.getUint32(136 + i * 12);
  const names = { 'RGB ': 'rgb', GRAY: 'k' }[letters(profile, 16)];
  if (!names || tags.A2B0 || tags.A2B1 || tags.cicp) return null;
  const curve = at => {
    const count = view.getUint32(at + 8);
    if (letters(profile, at) === 'curv') {
      if (count < 2) return x => x ** (count ? view.getUint16(at + 12) / 256 : 1);
      return x => {
        const place = x * (count - 1), low = Math.floor(place), value = i => view.getUint16(at + 12 + Math.min(i, count - 1) * 2) / 65535;
        return value(low) + (value(low + 1) - value(low)) * (place - low);
      };
    }
    const type = view.getUint16(at + 8), n = i => fixed(at + 12 + i * 4);
    if (letters(profile, at) !== 'para' || ![0, 3].includes(type)) return () => NaN;
    return x => type && x < n(4) ? n(3) * x : (type ? n(1) * x + n(2) : x) ** n(0);
  };
  return {
    curves: [...'rgb'].map((name, i) => curve(tags[names[i] ? names[i] + 'TRC' : 'kTRC'])),
    primaries: names === 'k' ? null : [...names].map(name => [0, 1, 2].map(i => fixed(tags[name + 'XYZ'] + 8 + i * 4))),
  };
}
const isClose = (value, wanted, distance) => Math.abs(value - wanted) <= distance;
// Whether numbers with this profile are those of sRGB, judged by its primaries and its curves, because names differ from program to program.
const isSRGB = read => Boolean(read) && (read.primaries || SRGB).every((color, i) => color.every((value, j) => isClose(value, SRGB[i][j], .003)))
  && read.curves.every(curve => [.1, .25, .5, .75].every(x => isClose(curve(x), toLinear(x), .0015)));
// Whether the plain numbers of a PNG or JPEG are its sRGB colors. Other pictures have a color profile, or are CMYK.
export async function hasPlainColours(bytes) {
  try { return (await understood(bytes)) === 'plain'; } catch { return false; } // a damaged profile
}
// 'plain', a profile as above, or null.
async function understood(bytes) {
  const { cmyk, icc, cicp, gamma, primaries } = await colorsIn(bytes);
  if (cmyk) return null;
  if (cicp) {
    const [colors, curve, matrix = 0, isFull = 1] = cicp;
    if (![2, 13].includes(curve) || matrix || !isFull) return null;
    return [1, 2].includes(colors) ? 'plain' : colors === 12 ? { curves: Array(3).fill(toLinear), primaries: P3 } : null;
  }
  if (icc) { const read = readProfile(icc); return isSRGB(read) ? 'plain' : read; }
  // Both hold their values times 100,000: the exponent, and the positions of white, red, green and blue.
  const near = (chunk, wanted) => !chunk || wanted.every((value, i) => isClose(new DataView(chunk.buffer, chunk.byteOffset).getUint32(i * 4), value, 500));
  return near(gamma, [45455]) && near(primaries, [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000]) ? 'plain' : null;
}

// Returns a function that changes the pixels of an ImageData to sRGB, or null for a profile with an unknown curve.
export function toSRGB({ curves, primaries }) {
  const [red, green, blue] = curves.map(curve => Float64Array.from({ length: 256 }, (_, i) => curve(i / 255)));
  if ([red, green, blue].some(table => table.some(Number.isNaN))) return null;
  // Rows of the matrix from the primaries of the picture to those of sRGB
  const across = ([a, b, c], [d, e, f]) => [b * f - c * e, c * d - a * f, a * e - b * d], times = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  const [r, g, b] = SRGB, size = times(r, across(g, b)), rows = [across(g, b), across(b, r), across(r, g)].map(row => row.map(value => value / size));
  const [[rr, rg, rb], [gr, gg, gb], [br, bg, bb]] = primaries ? rows.map(row => primaries.map(color => times(row, color))) : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const steps = 65535, table = Uint8Array.from({ length: steps + 1 }, (_, i) => Math.round(fromLinear(i / steps) * 255)), shown = value => table[value <= 0 ? 0 : value >= 1 ? steps : value * steps + .5 | 0];
  return data => {
    for (let i = 0; i < data.length; i += 4) {
      const x = red[data[i]], y = green[data[i + 1]], z = blue[data[i + 2]];
      data[i] = shown(rr * x + rg * y + rb * z);
      data[i + 1] = shown(gr * x + gg * y + gb * z);
      data[i + 2] = shown(br * x + bg * y + bb * z);
    }
  };
}

// Red, green, blue and a brown pixel in a PNG that says it is sRGB. Firefox changes them when the screen has other colors.
const SAMPLE = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAABCAIAAAB2XpiaAAAAAXNSR0IArs4c6QAAABFJREFUeNpj+M/AwADGJ1KMABtHBFxAsZbQAAAAAElFTkSuQmCC', COLORS = [255, 0, 0, 0, 255, 0, 0, 0, 255, 200, 100, 50];
let changed = null;
const pixelsOf = (bitmap, y = 0, height = bitmap.height) => {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [bitmap.width, height];
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, -y);
  return context.getImageData(0, 0, canvas.width, height);
};
const screenChanges = () => changed ||= (async () => {
  if (!CSS.supports('-moz-appearance', 'none')) return false;
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(SAMPLE), char => char.charCodeAt(0))], { type: 'image/png' }));
  return pixelsOf(bitmap).data.filter((_, i) => i % 4 < 3).some((value, i) => Math.abs(value - COLORS[i]) > 1);
})().catch(() => false);

export async function steadyBitmap(blob) {
  if (!await screenChanges()) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!pictureKind(bytes) && letters(bytes, 0) !== 'RIFF' && letters(bytes, 4) !== 'ftyp') return null;
  const colors = await understood(bytes).catch(() => null), change = colors && colors !== 'plain' ? toSRGB(colors) : null;
  if (!colors || colors !== 'plain' && !change) return null;
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
  if (!change) return bitmap;
  const canvas = document.createElement('canvas'), { width, height } = bitmap, step = Math.max(1, Math.floor(2 ** 22 / width));
  [canvas.width, canvas.height] = [width, height];
  const context = canvas.getContext('2d', { willReadFrequently: true });
  for (let y = 0; y < height; y += step) {
    const part = pixelsOf(bitmap, y, Math.min(step, height - y));
    change(part.data);
    context.putImageData(part, 0, y);
  }
  bitmap.close();
  return createImageBitmap(canvas);
}
export async function steadyLinks(markup) {
  if (!markup.includes('data:image/') || !await screenChanges()) return markup;
  for (const link of linksIn(markup)) {
    if (!/^data:image\/(?:png|jpe?g|webp|avif);base64,/i.test(link)) continue;
    const bitmap = await fetch(link).then(found => found.blob()).then(steadyBitmap).catch(() => null);
    if (!bitmap) continue;
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [bitmap.width, bitmap.height];
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    bitmap.close();
    markup = markup.replaceAll(link, canvas.toDataURL());
  }
  return markup;
}
export const bitmapOf = async blob => await steadyBitmap(blob).catch(() => null) || createImageBitmap(blob);
