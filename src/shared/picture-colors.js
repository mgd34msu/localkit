// The colors of picture files on screens with a color profile of their own. Firefox gives a picture that names its colors the
// numbers of the screen instead of those of sRGB, and every file made from it would have wrong colors. There LocalKit reads the
// plain numbers and converts them itself, as Firefox does on a screen without a profile. CMYK pictures have the same numbers on
// every screen, because Firefox does not use their profiles.
//
//   const bitmap = await bitmapOf(blob)          like createImageBitmap(blob), always in sRGB
//   const bitmap = await steadyBitmap(blob)      null where the browser does it right, or where the profile is not understood
//   const markup = await steadyLinks(markup)      the same for the pictures inside of a drawing
//   const { cmyk, icc, cicp } = await colorsIn(bytes)   what a PNG, JPEG, WebP, AVIF or BMP file says about its colors
import { canvasWorks, keptContext } from './canvas.js';
import { linksIn, withoutLineEnds } from './ready-image.js';

const SRGB = [[.4361, .2225, .0139], [.3851, .7169, .0971], [.1431, .0606, .7141]], WHITE = [.9642, 1, .8249], D65 = [.3127, .329];
const toLinear = x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4, fromLinear = x => x <= .0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - .055;
const letters = (bytes, at, count = 4) => String.fromCharCode(...bytes.subarray(at, at + count));
const across = ([a, b, c], [d, e, f]) => [b * f - c * e, c * d - a * f, a * e - b * d], times = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
// The rows of the matrix that undoes the one with these columns
const undone = ([a, b, c]) => { const size = times(a, across(b, c)); return [across(b, c), across(c, a), across(a, b)].map(row => row.map(value => value / size)); };
const toRed = undone(SRGB);
const joined = async parts => new Uint8Array(await new Blob(parts).arrayBuffer());

export function pictureKind(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg' : '';
}
const isIcon = bytes => letters(bytes, 0) === '\0\0\x01\0';
// The segments of a JPEG file that stand before its picture. `channels` is a number in the one that describes the picture: 1 for gray, 4 for CMYK.
function* segmentsOf(bytes) {
  for (let at = 2; at + 10 < bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda;) {
    const marker = bytes[at + 1], end = at + 2 + (bytes[at + 2] << 8 | bytes[at + 3]);
    if (marker === 0xff) { at++; continue; }
    yield { marker, at, end, channels: marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) ? bytes[at + 9] : undefined };
    at = end;
  }
}
const fitting = (icc, isGray = false) => isGray || letters(icc, 16) !== 'GRAY' ? { icc } : { misfit: icc };
// `icc`: the profile. `misfit`: one for gray pictures in a picture with colors, or in a PNG also the other way round. Firefox passes over it. `cicp`: the
// numbers of the primaries and the curve, and in a PNG also matrix and range. `places`: where white, red, green and blue are in the diagram of all colors,
// as x and y, with an exponent for the curve of each. A PNG and a BMP may have them.
export async function colorsIn(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (pictureKind(bytes) === 'image/jpeg') {
    const parts = [];
    let isGray = false;
    for (const { marker, at, end, channels } of segmentsOf(bytes)) {
      if (channels === 4) return { cmyk: true };
      if (channels) isGray = channels === 1;
      if (marker === 0xe2 && letters(bytes, at + 4, 12) === 'ICC_PROFILE\0') parts[bytes[at + 16]] = bytes.subarray(at + 18, end);
    }
    return parts.length ? fitting(await joined(parts.filter(Boolean)), isGray) : {};
  }
  if (letters(bytes, 0, 2) === 'BM') {
    // The longer headers may name a profile behind the pixels, or places and exponents. Many programs leave these empty.
    const read = (from, count, one) => Array.from({ length: count }, (_, i) => view.getInt32(from + i * 4, true) / one), kind = view.getUint32(14, true) < 108 ? '' : letters(bytes, 70);
    if (kind === 'DEBM') { const at = 14 + view.getUint32(126, true); return fitting(bytes.slice(at, at + view.getUint32(130, true))); }
    const places = kind === '\0\0\0\0' ? read(74, 9, 2 ** 30).filter((_, i) => i % 3 < 2) : [];
    return places.some(Boolean) ? { places: [...D65, ...places], exponents: read(110, 3, 65536) } : {};
  }
  if (isIcon(bytes)) return {};
  if (letters(bytes, 0) === 'RIFF') {
    for (let at = 12; at + 8 <= bytes.length;) {
      const size = view.getUint32(at + 4, true);
      if (letters(bytes, at) === 'ICCP') return fitting(bytes.slice(at + 8, at + 8 + size));
      at += 8 + size + size % 2;
    }
    return {};
  }
  if (letters(bytes, 4) === 'ftyp') {
    // One character for each byte. The box av1C says whether the picture is gray.
    const start = new TextDecoder('latin1').decode(bytes.subarray(0, 65536)), isGray = Boolean(bytes[start.indexOf('av1C') + 6] & 16);
    let cicp;
    for (const { index: at, 1: kind } of start.matchAll(/colr(nclx|prof|rICC)/g)) {
      if (kind !== 'nclx') return fitting(bytes.slice(at + 8, at - 4 + view.getUint32(at - 4)), isGray);
      // 2 stands for a number that is not stated, and in these files that means sRGB.
      cicp ??= [1, 13].map((usual, i) => { const number = view.getUint16(at + 8 + i * 2); return number === 2 ? usual : number; });
    }
    return { cicp };
  }
  const chunks = {};
  for (let at = 8; at + 12 <= bytes.length;) {
    const size = view.getUint32(at), name = letters(bytes, at + 4);
    if (name === 'IDAT') break;
    chunks[name] ??= bytes.subarray(at + 8, at + 8 + size); // The first of two counts.
    at += size + 12;
  }
  const { cICP, iCCP, sRGB, gAMA, cHRM } = chunks, cicp = cICP && [...cICP], isGray = !(bytes[25] & 2);
  let misfit;
  if (iCCP) {
    const icc = new Uint8Array(await new Response(new Blob([iCCP.subarray(iCCP.indexOf(0) + 2)]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    if ((letters(icc, 16) === 'GRAY') === isGray) return { cicp, icc };
    misfit = icc;
  }
  if (sRGB) return { cicp, misfit };
  // Both hold their values times 100,000.
  const read = chunk => chunk && Array.from({ length: chunk.length >> 2 }, (_, i) => new DataView(chunk.buffer, chunk.byteOffset).getUint32(i * 4) / 1e5);
  return { cicp, misfit, places: read(cHRM), exponents: gAMA && Array(3).fill(1 / read(gAMA)[0]) };
}

// Numbers of a profile as values from 0 to 1. A damaged one may claim billions of them, so this looks at its length first.
function numbersAt(profile, at, count, bytes = 2) {
  if (at + count * bytes > profile.length) throw new RangeError('The color profile is cut off.');
  return Float64Array.from({ length: count }, (_, i) => bytes === 1 ? profile[at + i] / 255 : (profile[at + i * 2] << 8 | profile[at + i * 2 + 1]) / 65535);
}
// The place of a value from 0 to 1 between numbers that are evenly spread
const between = numbers => x => {
  const place = Math.min(1, Math.max(0, x)) * (numbers.length - 1), low = Math.floor(place);
  return numbers[low] + ((numbers[low + 1] ?? 0) - numbers[low]) * (place - low);
};
// A curve of a profile as a function, and the place behind it
function curveAt(profile, at) {
  const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength);
  if (letters(profile, at) === 'curv') {
    const count = view.getUint32(at + 8), numbers = numbersAt(profile, at + 12, count);
    return [count > 1 ? between(numbers) : x => x ** (count ? numbers[0] * 65535 / 256 : 1), at + 12 + count * 2];
  }
  const type = view.getUint16(at + 8), count = [1, 3, 4, 5, 7][type], [g, a = 1, b = 0, c = 0, d = -b / a, e = 0, f = 0] = Array.from({ length: count || 0 }, (_, i) => view.getInt32(at + 12 + i * 4) / 65536);
  if (letters(profile, at) !== 'para' || !count) return [() => NaN, at];
  return [type === 2 ? x => (x < d ? 0 : (a * x + b) ** g) + c : x => x < d ? c * x + f : (a * x + b) ** g + e, at + 12 + count * 4];
}
// The table of a profile as a function that returns the numbers of ICC for red, green and blue from 0 to 1. null for one that
// Firefox does not use either.
function tableAt(profile, at) {
  const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength), kind = letters(profile, at), isLab = letters(profile, 20) === 'Lab ', steps = [];
  if (!/^(?:mft[12]|mAB )$/.test(kind) || profile[at + 8] !== 3 || profile[at + 9] !== 3) return null;
  const each = curves => steps.push(color => color.map((value, i) => curves[i](value)));
  // Between the places of a table, the eight colors around are mixed.
  const mix = (sizes, colors) => steps.push(color => {
    const places = color.map((value, i) => Math.min(1, Math.max(0, value)) * (sizes[i] - 1)), out = [0, 0, 0];
    for (let corner = 0; corner < 8; corner++) {
      let share = 1, place = 0;
      places.forEach((value, i) => { const low = Math.floor(value), part = value - low, isHigh = corner >> i & 1; share *= isHigh ? part : 1 - part; place = place * sizes[i] + low + isHigh; });
      if (share) for (let i = 0; i < 3; i++) out[i] += share * colors[place * 3 + i];
    }
    return out;
  });
  if (kind === 'mAB ') {
    const [last, matrix, middle, table, first] = [12, 16, 20, 24, 28].map(i => view.getUint32(at + i) && at + view.getUint32(at + i));
    const three = from => { const curves = []; for (let i = 0; i < 3; i++) { const [curve, end] = curveAt(profile, from); curves.push(curve); from = end + (at - end & 3); } each(curves); };
    if (first && table) three(first);
    if (table) { const sizes = [...profile.subarray(table, table + 3)], bytes = profile[table + 16]; mix(sizes, numbersAt(profile, table + 20, sizes[0] * sizes[1] * sizes[2] * 3, bytes)); }
    if (middle) three(middle);
    if (matrix) { const n = Array.from({ length: 12 }, (_, i) => view.getInt32(matrix + i * 4) / 65536); steps.push(color => [0, 1, 2].map(i => times(color, n.slice(i * 3, i * 3 + 3)) + n[9 + i])); }
    three(last);
  } else {
    const bytes = kind === 'mft1' ? 1 : 2, size = profile[at + 10], [before, after] = bytes === 1 ? [256, 256] : [view.getUint16(at + 48), view.getUint16(at + 50)];
    const start = at + (bytes === 1 ? 48 : 52), colors = start + before * 3 * bytes, end = colors + size ** 3 * 3 * bytes, three = (from, count) => each([0, 1, 2].map(i => between(numbersAt(profile, from + i * count * bytes, count, bytes))));
    three(start, before);
    mix([size, size, size], numbersAt(profile, colors, size ** 3 * 3, bytes));
    three(end, after);
  }
  // The brightest white of Lab is 0xff00 in tables of the type mft2. Browsers do not know that, so there it is a little gray in all of them.
  const cube = t => t > 6 / 29 ? t ** 3 : (t - 4 / 29) * 108 / 841;
  return color => {
    const [x, y, z] = steps.reduce((value, step) => step(value), color);
    if (!isLab) return [x, y, z].map(value => value * 65535 / 32768);
    const [a, b] = [y, z].map(value => value * 255 - 128), light = (x * 100 + 16) / 116;
    return [light + a / 500, light, light - b / 200].map((value, i) => cube(value) * WHITE[i]);
  };
}
// A profile as { curves, primaries }: three functions from 0..1 to 0..1, and red, green and blue in the numbers of ICC. A gray one
// has no primaries. One of a scanner or a printer is { table }. null for one without the parts that Firefox uses.
function readProfile(profile) {
  const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength), tags = {};
  for (let i = 0; i < view.getUint32(128); i++) tags[letters(profile, 132 + i * 12)] = view.getUint32(136 + i * 12);
  const names = { 'RGB ': 'rgb', GRAY: 'k' }[letters(profile, 16)];
  if (!names) return null;
  const table = tags.A2B0 && names === 'rgb' ? tableAt(profile, tags.A2B0) : null;
  if (table) return { table };
  return {
    hasMore: Boolean(tags.cicp || tags.A2B0 || tags.A2B1), // Other browsers use these parts and Firefox does not.
    curves: [...'rgb'].map((name, i) => curveAt(profile, tags[names[i] ? names[i] + 'TRC' : 'kTRC'])[0]),
    primaries: names === 'k' ? null : [...names].map(name => [0, 1, 2].map(i => view.getInt32(tags[name + 'XYZ'] + 8 + i * 4) / 65536)),
  };
}
// Primaries from the places of white, red, green and blue, which cICP gives by number and a PNG as they are. ICC has another
// white, and Bradford's matrix says how the colors look the same under it.
const BRADFORD = [[.8951, .2664, -.1614], [-.7502, 1.7135, .0367], [.0389, -.0685, 1.0296]];
const PLACES = {
  1: [...D65, .64, .33, .3, .6, .15, .06], 4: [.31, .316, .67, .33, .21, .71, .14, .08], 5: [...D65, .64, .33, .29, .6, .15, .06], 6: [...D65, .63, .34, .31, .595, .155, .07],
  8: [.31, .316, .681, .319, .243, .692, .145, .049], 9: [...D65, .708, .292, .17, .797, .131, .046], 10: [1 / 3, 1 / 3, 1, 0, 0, 1, 0, 0],
  11: [.314, .351, .68, .32, .265, .69, .15, .06], 12: [...D65, .68, .32, .265, .69, .15, .06], 22: [...D65, .63, .34, .295, .605, .155, .077],
};
PLACES[7] = PLACES[6];
function primariesAt(places) {
  const [light, ...colors] = [0, 2, 4, 6].map(i => [places[i], places[i + 1], 1 - places[i] - places[i + 1]]), white = light.map(value => value / light[1]), shares = undone(colors).map(row => times(row, white));
  const back = undone([0, 1, 2].map(i => BRADFORD.map(row => row[i])));
  return colors.map((color, i) => { const cones = BRADFORD.map(row => times(row, color) * shares[i] * times(row, WHITE) / times(row, white)); return back.map(row => times(row, cones)); });
}
// The curves of cICP by number. Firefox reads those of cameras, 1, 6, 14 and 15, like the one of sRGB, and shows HDR, 16 and 18, dark.
// It passes over the ones that are missing here.
const brightest = x => { const power = x ** (1 / 78.84375); return (Math.max(power - .8359375, 0) / (18.8515625 - 18.6875 * power)) ** (1 / .1593017578125); };
const CURVES = {
  1: toLinear, 4: x => x ** 2.2, 5: x => x ** 2.8, 6: toLinear, 8: x => x, 9: x => 10 ** (2 * x - 2), 10: x => 10 ** (2.5 * x - 2.5),
  13: toLinear, 14: toLinear, 15: toLinear, 16: brightest, 18: x => x <= .5 ? x * x / 3 : (Math.exp((x - .55991073) / .17883277) + .28466892) / 12,
};
const isClose = (value, wanted, distance) => Math.abs(value - wanted) <= distance;
// Whether numbers with this profile are those of sRGB, judged by its primaries and its curves, because names differ from program to program.
const isSRGB = read => Boolean(read?.curves) && !read.hasMore && (read.primaries || SRGB).every((color, i) => color.every((value, j) => isClose(value, SRGB[i][j], .003)))
  && read.curves.every(curve => [.1, .25, .5, .75].every(x => isClose(curve(x), toLinear(x), .0015)));
// Whether the plain numbers of a PNG or JPEG are its sRGB colors in every browser. Other pictures have a color profile, or are CMYK.
export async function hasPlainColours(bytes) {
  try {
    const said = await colorsIn(bytes), { misfit, cicp: [colors, curve, matrix] = [1, 13, 0] } = said;
    // Other browsers use some of what Firefox passes over.
    return understood(said) === 'plain' && (!misfit || isSRGB(readProfile(misfit))) && [1, 2].includes(colors) && [2, 13].includes(curve) && !matrix;
  } catch { return false; } // a damaged profile
}
// What Firefox makes of the answer of colorsIn(): 'plain', a profile as above, or null.
export function understood({ cmyk, icc, cicp, places, exponents }) {
  const [colors, curve, matrix = 0, isFull = 1] = cicp ?? [];
  if (cmyk) return null;
  if (PLACES[colors] && CURVES[curve] && !matrix) return colors === 1 && curve === 13 && isFull ? 'plain' : { curves: Array(3).fill(CURVES[curve]), primaries: primariesAt(PLACES[colors]) };
  if (icc) { const read = readProfile(icc); return isSRGB(read) ? 'plain' : read; }
  if ((!exponents || exponents.every(value => isClose(value, 2.2, .025))) && (!places || places.every((value, i) => isClose(value, PLACES[1][i], .005)))) return 'plain';
  // With only one of the two, the numbers do not depend on the screen.
  return places && exponents ? { curves: exponents.map(value => x => x ** value), primaries: primariesAt(places) } : null;
}

// Returns a function that changes the pixels of an ImageData to sRGB, or null for a profile with an unknown curve or impossible colors.
export function toSRGB({ curves, primaries, table }) {
  if (table) return throughTable(table);
  const [red, green, blue] = curves.map(curve => Float64Array.from({ length: 256 }, (_, i) => curve(i / 255)));
  if ([red, green, blue].some(curve => curve.some(Number.isNaN))) return null;
  const rows = primaries ? toRed.map(row => primaries.map(color => times(row, color))) : [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[rr, rg, rb], [gr, gg, gb], [br, bg, bb]] = rows;
  if (!rows.flat().every(Number.isFinite)) return null;
  const steps = 65535, codes = Uint8Array.from({ length: steps + 1 }, (_, i) => Math.round(fromLinear(i / steps) * 255)), shown = value => codes[value <= 0 ? 0 : value >= 1 ? steps : value * steps + .5 | 0];
  return data => {
    for (let i = 0; i < data.length; i += 4) {
      const x = red[data[i]], y = green[data[i + 1]], z = blue[data[i + 2]];
      data[i] = shown(rr * x + rg * y + rb * z);
      data[i + 1] = shown(gr * x + gg * y + gb * z);
      data[i + 2] = shown(br * x + bg * y + bb * z);
    }
  };
}

// Works out a table for 33 steps of each channel, as Firefox does, and mixes the colors in between.
function throughTable(table) {
  const size = 33, grid = new Float32Array(size ** 3 * 3), [forRed, forGreen] = [size * size * 3, size * 3];
  for (let at = 0; at < grid.length; at += 3) {
    const xyz = table([at / forRed, at / forGreen, at / 3].map(step => Math.floor(step) % size / (size - 1)));
    toRed.forEach((row, i) => { grid[at + i] = fromLinear(Math.min(1, Math.max(0, times(row, xyz)))) * 255; });
  }
  if (grid.some(Number.isNaN)) return null;
  return data => {
    for (let i = 0; i < data.length; i += 4) {
      // The way from the place below to the one above goes along the channel with the largest rest first. Its four stops are mixed.
      let r = data[i] * (size - 1) / 255, g = data[i + 1] * (size - 1) / 255, b = data[i + 2] * (size - 1) / 255, one = r | 0, two = g | 0, three = b | 0;
      const from = one * forRed + two * forGreen + three * 3;
      r -= one; g -= two; b -= three;
      one = r ? forRed : 0; two = g ? forGreen : 0; three = b ? 3 : 0;
      if (r < g) { [r, g] = [g, r]; [one, two] = [two, one]; }
      if (g < b) { [g, b] = [b, g]; [two, three] = [three, two]; }
      if (r < g) { [r, g] = [g, r]; [one, two] = [two, one]; }
      const next = from + one, after = next + two, last = after + three;
      for (let j = 0; j < 3; j++) data[i + j] = grid[from + j] * (1 - r) + grid[next + j] * (r - g) + grid[after + j] * (g - b) + grid[last + j] * b;
    }
  };
}

// Red, green, blue and a brown pixel in a PNG that says it is sRGB. Firefox changes them when the screen has other colors.
const SAMPLE = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAABCAIAAAB2XpiaAAAAAXNSR0IArs4c6QAAABFJREFUeNpj+M/AwADGJ1KMABtHBFxAsZbQAAAAAElFTkSuQmCC', COLORS = [255, 0, 0, 0, 255, 0, 0, 0, 255, 200, 100, 50];
let changed = null;
// Lets the page answer between the parts of a large picture. A timer would wait a second in a tab in the background.
const pause = () => new Promise(resolve => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); resolve(); }; port2.postMessage(0); });
const pixelsOf = (bitmap, y = 0, height = bitmap.height) => {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [bitmap.width, height];
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, -y);
  return context.getImageData(0, 0, canvas.width, height);
};
const screenChanges = () => changed ||= (async () => {
  if (!CSS.supports('-moz-appearance', 'none')) return false;
  return pixelsOf(await sampleOf(SAMPLE)).data.filter((_, i) => i % 4 < 3).some((value, i) => Math.abs(value - COLORS[i]) > 1);
})().catch(() => false);
const sampleOf = text => createImageBitmap(new Blob([Uint8Array.from(atob(text), char => char.charCodeAt(0))], { type: 'image/png' }));

export async function steadyBitmap(blob) {
  if (!await screenChanges()) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!pictureKind(bytes) && !isIcon(bytes) && letters(bytes, 0) !== 'RIFF' && letters(bytes, 0, 2) !== 'BM' && letters(bytes, 4) !== 'ftyp') return null;
  const colors = await colorsIn(bytes).then(understood).catch(() => null), change = colors && colors !== 'plain' ? toSRGB(colors) : null;
  if (!colors || colors !== 'plain' && !change) return null;
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
  if (!change) return bitmap;
  const canvas = document.createElement('canvas'), { width, height } = bitmap, step = Math.max(1, Math.floor(2 ** 20 / width));
  [canvas.width, canvas.height] = [width, height];
  const context = canvas.getContext('2d', { willReadFrequently: true });
  for (let y = 0; y < height; y += step) {
    await pause();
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
    if (/^data:image\/svg/i.test(link)) {
      const inner = await fetch(withoutLineEnds(link)).then(found => found.text()).catch(() => ''), steady = await steadyLinks(inner), made = 'data:image/svg+xml,' + encodeURIComponent(steady).replace(/['()]/g, char => '%' + char.charCodeAt(0).toString(16));
      if (steady !== inner) for (const given of new Set([link, link.replaceAll('&', '&amp;')])) markup = markup.replaceAll(given, made);
      continue;
    }
    const bitmap = await fetch(withoutLineEnds(link)).then(found => found.blob()).then(steadyBitmap).catch(() => null);
    if (!bitmap) continue;
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [bitmap.width, bitmap.height];
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    bitmap.close();
    markup = markup.replaceAll(link, canvas.toDataURL());
  }
  return markup;
}

// 32 × 32 pixels of a gray PNG, one half white and one half black. iPhones and iPads give gray pictures a noise of one step when
// they open them into a bitmap, so white is 254 here and there, and a scan saved as PNG gets many times larger.
const GRAY = 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgAQAAAABbAUdZAAAAEElEQVR42mP4/5+BgWHwEgAtjD/BjYA5EgAAAABJRU5ErkJggg==';
let noisy = null;
const addsNoise = () => noisy ||= (async () => 'GestureEvent' in globalThis && pixelsOf(await sampleOf(GRAY)).data.some(value => value % 255))().catch(() => false);
const isGray = bytes => pictureKind(bytes) === 'image/png' ? !(bytes[25] & 3) : pictureKind(bytes) === 'image/jpeg' && [...segmentsOf(bytes)].some(({ channels }) => channels === 1);
// A gray picture without this noise: an image that is drawn on a canvas in memory has none. Returns null for all others.
async function quietBitmap(blob) {
  if (!await addsNoise() || !isGray(new Uint8Array(await blob.arrayBuffer()))) return null;
  const image = new Image(), address = URL.createObjectURL(blob), canvas = document.createElement('canvas');
  try {
    image.src = address;
    await image.decode();
    [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
    const context = keptContext(canvas);
    if (!canvasWorks(canvas)) return null;
    context.drawImage(image, 0, 0);
    return await createImageBitmap(canvas);
  } finally { URL.revokeObjectURL(address); canvas.width = canvas.height = 0; }
}
export const bitmapOf = async blob => await steadyBitmap(blob).catch(() => null) || await quietBitmap(blob).catch(() => null) || createImageBitmap(blob);
