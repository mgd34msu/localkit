// Opens picture files for the Studios and widgets, including formats that createImageBitmap() cannot read.
import { isMissingPart } from './loading.js';
import { decodeFile } from './decode.js';

// For file inputs: the formats that pictureOf() opens, JPEG XL where the browser reads it. (`image/*` would
// also offer PSD, RAW and others.)
export const PICTURES = 'image/png,image/apng,image/jpeg,image/webp,image/avif,image/gif,image/bmp,image/svg+xml,image/tiff,image/heic,image/heif,image/jxl,image/x-icon,image/vnd.microsoft.icon,image/x-win-bitmap,.png,.apng,.jpg,.jpeg,.jpe,.jif,.jfi,.jfif,.pjpeg,.pjp,.webp,.avif,.avifs,.gif,.bmp,.dib,.svg,.tif,.tiff,.heic,.heif,.heics,.heifs,.hif,.jxl,.ico,.cur';

const OPENED = ['PNG', 'JPEG', 'WebP', 'AVIF', 'GIF', 'BMP', 'SVG', 'TIFF', 'HEIC', 'ICO'];
const NAMES = {
  apng: 'PNG', jpg: 'JPEG', jpeg: 'JPEG', jpe: 'JPEG', jif: 'JPEG', jfi: 'JPEG', jfif: 'JPEG', pjpeg: 'JPEG', pjp: 'JPEG', webp: 'WebP', avifs: 'AVIF', dib: 'BMP',
  tif: 'TIFF', heif: 'HEIC', heics: 'HEIC', heifs: 'HEIC', hif: 'HEIC', icon: 'ICO', cur: 'ICO', 'win-bitmap': 'ICO', psb: 'PSD',
};
// Camera files that are built like a TIFF. Their first picture is only a small preview.
const RAW = /^(?:DNG|NEF|NRW|CR2|ARW|SR2|SRF|SRW|PEF|ERF|KDC|DCR|MEF|MOS|IIQ|3FR|FFF|RWL)$/;

// The file's ending in small letters, or ''.
const endingOf = file => /\.([a-z0-9]{2,5})$/i.exec(file?.name || '')?.[1].toLowerCase() || '';

// The format of a file by its name or type, as people write it: 'SVG', 'TIFF', 'JPEG'.
export function pictureFormat(file) {
  const kind = endingOf(file) || (file?.type || '').toLowerCase().replace(/^image\/(?:x-|vnd\.microsoft\.)?/, '').split('+')[0];
  return NAMES[kind] || kind.toUpperCase();
}

// The format by the first bytes of a file, or '' when they say nothing. A photo app or a download can give
// a file the wrong ending.
export function formatOfBytes(bytes) {
  const text = String.fromCharCode(...bytes.subarray(0, 4096));
  if (text.startsWith('\x89PNG')) return 'PNG';
  if (text.startsWith('\xff\xd8\xff')) return 'JPEG';
  if (text.startsWith('GIF8')) return 'GIF';
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') return 'WebP';
  if (/^(?:II[*+]\0|MM\0[*+])/.test(text)) return 'TIFF';
  if (text.startsWith('\0\0\x01\0')) return 'ICO';
  if (text.startsWith('8BPS')) return 'PSD';
  if (text.slice(4, 8) === 'ftyp') {
    const brands = text.slice(8, Math.min(64, text.charCodeAt(2) * 256 + text.charCodeAt(3)));
    return /avi[fs]/.test(brands) ? 'AVIF' : /hei[cxms]|hev[cxms]|mif1|msf1/.test(brands) ? 'HEIC' : '';
  }
  return /^(?:\xef\xbb\xbf)?\s*</.test(text) && /<(?:\w+:)?svg[\s>]/.test(text) ? 'SVG' : '';
}
export const contentFormat = async file => formatOfBytes(new Uint8Array(await file.slice(0, 4096).arrayBuffer().catch(() => new ArrayBuffer(0))));

// Whether a WebP, AVIF or PNG file holds a moving picture. (GIF files do not state it.)
export async function isAnimated(file) {
  const bytes = new Uint8Array(await file.slice(0, 65536).arrayBuffer()), format = formatOfBytes(bytes);
  const text = String.fromCharCode(...bytes.subarray(0, 32));
  if (format === 'WebP') return text.slice(12, 16) === 'VP8X' && Boolean(bytes[20] & 2);
  if (format === 'AVIF') return text.slice(8, 12) === 'avis';
  if (format !== 'PNG') return false;
  // The part that announces the frames comes before the first picture data.
  const view = new DataView(bytes.buffer);
  for (let at = 8; at + 8 <= bytes.length; at += 12 + view.getUint32(at)) {
    const part = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (part === 'acTL' || part === 'IDAT') return part === 'acTL';
  }
  return false;
}

export const isPicture = file => (file?.type || '').startsWith('image/') || `${PICTURES},.psd`.split(',').includes('.' + endingOf(file));

const PER_UNIT = { px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, em: 16, rem: 16 };
const pixels = value => {
  const match = /^\s*\+?(\d*\.?\d+(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i.exec(value || '');
  const unit = match && (match[2] ? PER_UNIT[match[2].toLowerCase()] : 1);
  return unit ? Number(match[1]) * unit : 0;
};

// Size of a drawing from its width, height and viewBox. A missing side follows the shape of the viewBox.
export function drawingSize({ width, height, viewBox }) {
  const box = String(viewBox || '').trim().split(/[\s,]+/).map(Number);
  const [boxWidth, boxHeight] = box.length === 4 && box[2] > 0 && box[3] > 0 ? box.slice(2) : [0, 0];
  let w = pixels(width), h = pixels(height);
  if (!w && !h) [w, h] = boxWidth ? [boxWidth, boxHeight] : [300, 150];
  else if (!w) w = boxWidth ? h * boxWidth / boxHeight : h * 2;
  else if (!h) h = boxWidth ? w * boxHeight / boxWidth : w / 2;
  return { width: w, height: h };
}

async function throughElement(blob, size) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(size?.width || image.naturalWidth));
    canvas.height = Math.max(1, Math.round(size?.height || image.naturalHeight));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return await createImageBitmap(canvas);
  } finally { URL.revokeObjectURL(url); }
}

// Reads an SVG file as text in the encoding that it names. The text says nothing about an encoding any more: a browser that
// gets it as UTF-8 and reads the old name would show other letters.
export const decodedSVG = bytes => decodeFile(bytes).replace(/^(\s*<\?xml[^>]*?)\s+encoding\s*=\s*(?:"[^"]*"|'[^']*')/, '$1');
export const svgText = async file => decodedSVG(new Uint8Array(await file.arrayBuffer()));
// The browser runs no scripts and loads nothing from outside for a drawing shown as an image.
async function drawing(file, side) {
  const parse = source => new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
  const source = await svgText(file);
  let root = parse(source);
  if (root.localName === 'svg' && !root.namespaceURI) root = parse(source.replace(/<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"'));
  if (root.localName !== 'svg') throw new Error('No drawing');
  // A canvas that has shown HTML from a drawing can no longer be read.
  for (const node of [...root.querySelectorAll('foreignObject')]) node.remove();
  const own = drawingSize({ width: root.getAttribute('width'), height: root.getAttribute('height'), viewBox: root.getAttribute('viewBox') });
  if (!root.hasAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${own.width} ${own.height}`);
  const longest = Math.max(own.width, own.height);
  const scale = Math.min(Math.max(1, (side || 0) / longest), 8192 / longest);
  const size = { width: own.width * scale, height: own.height * scale };
  root.setAttribute('width', size.width);
  root.setAttribute('height', size.height);
  return throughElement(new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' }), size);
}

const OTHER_TIFF = 'This kind of TIFF file cannot be opened here. Save the picture as PNG and open that.';
const refuse = (message, detail) => { throw Object.assign(new Error(message), { refused: true, detail }); };

// Where a stored pixel belongs, by the orientation written in the file.
const TURNED = {
  2: (x, y, w) => [w - 1 - x, y], 3: (x, y, w, h) => [w - 1 - x, h - 1 - y], 4: (x, y, w, h) => [x, h - 1 - y],
  5: (x, y) => [y, x], 6: (x, y, w, h) => [h - 1 - y, x], 7: (x, y, w, h) => [h - 1 - y, w - 1 - x], 8: (x, y, w) => [y, w - 1 - x],
};
// Colour types, as numbers of samples: gray (0 is white, 0 is black), RGB, palette, CMYK, YCbCr.
const TIFF_COLOURS = { 0: 1, 1: 1, 2: 3, 3: 1, 5: 4, 6: 3 };
const TIFF_PACKINGS = [1, 3, 4, 5, 6, 7, 8, 32773, 32946];

const PACKING_NAMES = { 2: 'CCITT RLE compression', 34712: 'JPEG 2000 compression', 34887: 'LERC compression', 34925: 'LZMA compression', 50000: 'ZSTD compression', 50001: 'WebP compression' };
const COLOUR_NAMES = { 6: 'YCbCr color', 8: 'CIE Lab color', 9: 'ICC Lab color', 10: 'ITU Lab color' };

// The pages of a TIFF file, previews included, for tiffPage(). `UTIF` is the utif library.
export function tiffPages(UTIF, buffer) {
  const view = new DataView(buffer), size = view.byteLength;
  const order = size > 7 && view.getUint16(0), little = order === 0x4949;
  const version = (little || order === 0x4d4d) && view.getUint16(2, little);
  if (version === 43) refuse(OTHER_TIFF, 'The BigTIFF format'); // for files above 4 GB
  if (version !== 42) refuse('This is not a TIFF file.');
  // The library would follow a list of pages that leads back to its start for ever.
  const seen = new Set();
  for (let at = view.getUint32(4, little); at; at = view.getUint32(at, little)) {
    if (seen.has(at) || at + 6 > size) refuse('This TIFF file is damaged or cut off.');
    seen.add(at);
    at += 2 + view.getUint16(at, little) * 12;
    if (at + 4 > size) refuse('This TIFF file is damaged or cut off.');
  }
  return UTIF.decode(buffer).filter(page => page.t256?.[0] && page.t257?.[0]);
}

// Unpacks the strips or tiles of a page one by one and puts their samples together, pixel by pixel. The library
// itself would mix up tiles with a predictor or fax data, and pages that store each color on its own.
function tiffSamples(UTIF, buffer, page, { samples, depth, packing, planar }) {
  const [width] = page.t256, [height] = page.t257;
  const offsets = page.t324 || page.t273, sizes = page.t325 || page.t279;
  const wide = page.t322?.[0] || width, high = page.t322 ? page.t323[0] : Math.min(page.t278?.[0] || height, height);
  const each = planar ? 1 : samples, across = Math.ceil(width / wide), down = Math.ceil(height / high);
  const rowBytes = Math.ceil(width * samples * depth / 8), blockBytes = Math.ceil(wide * each * depth / 8), step = depth / 8;
  const data = new Uint8Array(rowBytes * height);
  const count = across * down * (samples / each);
  let incomplete = false, found = 0;
  for (let i = 0; i < count; i++) {
    const plane = Math.floor(i / (across * down)), left = i % across * wide, top = Math.floor(i / across) % down * high;
    const rows = page.t322 ? high : Math.min(high, height - top), full = blockBytes * rows;
    // A part of length 0 was never written. Only for a single part the length can be told from the file.
    const at = offsets[i], size = sizes?.[i] === 0 && count > 1 ? 0 : packing === 1 ? full : sizes?.[i] || buffer.byteLength - at;
    if (!(at + size <= buffer.byteLength) || !at || !size) incomplete = true;
    if (!(at < buffer.byteLength) || !at || !size) continue;
    found++;
    // The library copies data as it is when it is as long as the result, so the result gets one more row then.
    const block = {
      ...page, t256: [wide], t257: [rows + (packing !== 1 && size === full)], t258: Array(each).fill(depth), t262: [...page.t262],
      t273: [at], t277: [each], t278: [rows], t279: [size], t284: [1], t322: undefined,
    };
    UTIF.decodeImage(buffer, block);
    if (packing === 7 && page.t262[0] === 6) page.kind = 2; // The JPEG decoder has turned YCbCr into RGB.
    const used = Math.min(rows, height - top);
    for (let y = 0; y < used; y++) {
      const from = y * blockBytes, to = (top + y) * rowBytes;
      if (!planar) data.set(block.data.subarray(from, from + Math.min(blockBytes, rowBytes - left * each * step)), to + left * each * step);
      else for (let x = Math.min(wide, width - left) - 1; x >= 0; x--) for (let b = 0; b < step; b++) data[to + ((left + x) * samples + plane) * step + b] = block.data[from + x * step + b];
    }
  }
  if (!found) throw new Error('No picture data');
  return { data, incomplete };
}

// One page of tiffPages() as { width, height, data, incomplete }, with 8-bit RGBA pixels. `incomplete` is true when
// a part of the picture is missing in the file; without any part the page counts as damaged. The library misreads some kinds of TIFF without saying so; those
// are refused here, and `detail` of the error names what cannot be read.
export function tiffPage(UTIF, buffer, page) {
  const tag = (number, otherwise) => page[`t${number}`]?.[0] ?? otherwise;
  const samples = tag(277, 1), depth = tag(258, 1), packing = tag(259, 1), predictor = tag(317, 1), colour = tag(262);
  const colours = TIFF_COLOURS[colour], planar = tag(284, 1) === 2 && samples > 1;
  if (!TIFF_PACKINGS.includes(packing)) refuse(OTHER_TIFF, PACKING_NAMES[packing] || `Compression type ${packing}`);
  if (!colours || (colour === 6 && ![6, 7].includes(packing))) refuse(OTHER_TIFF, COLOUR_NAMES[colour] || 'Its color type');
  if (![1, 2, 4, 8, 16].includes(depth)) refuse(OTHER_TIFF, `Color with ${depth} bits per channel`);
  if ((tag(254, 0) & 1 && page.t330) || samples < colours
    || (page.t258 || []).some(bits => bits !== depth) || (page.t339 || []).some(format => format !== 1)
    || (depth < 8 && (samples > 1 || predictor > 1)) || predictor > 2
    || (planar && [6, 7].includes(packing)) || (tag(266, 1) === 2 && ![3, 4].includes(packing))
    || (colour === 5 && tag(332, 1) !== 1) || (colour === 3 && (!page.t320 || depth > 8)) || (page.t322 && packing === 6)
  ) refuse(OTHER_TIFF, 'The way it stores its pixels');
  page.t258 = Array(samples).fill(depth);
  if (packing === 32946) page.t259 = [8];
  // Whether lines of a fax refer to the line before. The library would guess this from the first line.
  if (packing === 3) UTIF.decode._decodeG3.allow2D = Boolean(tag(292, 0) & 1);
  // Without this marker the library takes red, green and blue in JPEG data for YCbCr.
  if (packing === 7 && colour === 2) page.t347 = [0xff, 0xd8, 0xff, 0xee, 0, 14, 65, 100, 111, 98, 101, 0, 100, 0, 0, 0, 0, 0, ...(page.t347?.slice(2) || [0xff, 0xd9])];
  page.kind = colour;
  let bytes, incomplete = false;
  if (packing === 6) { UTIF.decodeImage(buffer, page); bytes = page.data; page.kind = tag(262); }
  else ({ data: bytes, incomplete } = tiffSamples(UTIF, buffer, page, { samples, depth, packing, planar }));

  const width = tag(256), height = tag(257), pixels = width * height, { kind } = page;
  let data = bytes; // one byte per sample from here on
  if (depth === 16) {
    data = new Uint8Array(pixels * samples);
    for (let i = 0; i < data.length; i++) data[i] = ((bytes[i * 2] | bytes[i * 2 + 1] << 8) + 128) / 257;
  } else if (depth < 8) {
    data = new Uint8Array(pixels);
    const top = 2 ** depth - 1, step = kind === 3 ? 1 : 255 / top, rowBytes = Math.ceil(width * depth / 8);
    for (let i = 0; i < pixels; i++) {
      const bit = i % width * depth;
      data[i] = (bytes[Math.floor(i / width) * rowBytes + (bit >> 3)] >> (8 - depth - (bit & 7)) & top) * step;
    }
  }
  const map = kind === 3 && page.t320, third = map && map.length / 3;
  const mapTop = map && map.some(value => value > 255) ? 257 : 1;
  // 1: colours already multiplied by the opacity, 2: plain opacity. Other extra samples are not opacity.
  const opacity = samples > colours ? tag(338, kind === 2 && samples === 4 ? 2 : 0) : 0;
  const rgba = new Uint8ClampedArray(pixels * 4);
  for (let i = 0, from = 0, to = 0; i < pixels; i++, from += samples, to += 4) {
    let red = data[from], green = red, blue = red;
    if (kind === 0) red = green = blue = 255 - red;
    else if (map) { green = map[red + third] / mapTop; blue = map[red + third * 2] / mapTop; red = map[red] / mapTop; }
    else if (kind !== 1) { green = data[from + 1]; blue = data[from + 2]; }
    if (kind === 5) {
      const light = 1 - data[from + 3] / 255;
      red = (255 - red) * light; green = (255 - green) * light; blue = (255 - blue) * light;
    }
    const alpha = opacity === 1 || opacity === 2 ? data[from + colours] : 255;
    const share = opacity === 1 && alpha ? 255 / alpha : 1;
    rgba[to] = red * share; rgba[to + 1] = green * share; rgba[to + 2] = blue * share; rgba[to + 3] = alpha;
  }
  const turn = TURNED[tag(274, 1)];
  if (!turn) return { width, height, data: rgba, incomplete };
  const sideways = tag(274, 1) > 4;
  const stored = new Uint32Array(rgba.buffer), shown = new Uint32Array(pixels);
  for (let i = 0; i < pixels; i++) {
    const [x, y] = turn(i % width, Math.floor(i / width), width, height);
    shown[y * (sideways ? height : width) + x] = stored[i];
  }
  return { width: sideways ? height : width, height: sideways ? width : height, data: new Uint8ClampedArray(shown.buffer), incomplete };
}

// The first full page of a TIFF file, and as `pages` the number of its full pages.
export function tiffPixels(UTIF, buffer) {
  const pages = tiffPages(UTIF, buffer);
  if (!pages.length) throw new Error('No picture');
  const full = pages.filter(({ t254 }) => !(t254?.[0] & 5)); // no previews and no masks of transparency
  return { ...tiffPage(UTIF, buffer, full[0] || pages[0]), pages: full.length || 1 };
}

async function tiff(file) {
  const module = await import('utif');
  const { data, width, height, incomplete, pages } = tiffPixels(module.default || module, await file.arrayBuffer());
  return Object.assign(await createImageBitmap(new ImageData(data, width, height)), { incomplete: Boolean(incomplete), pages });
}

async function heic(file) {
  const { heicTo } = await import('heic-to/csp');
  return heicTo({ blob: file, type: 'bitmap' });
}

// What to say about a bitmap of pictureOf(), or ''.
export const pictureNote = ({ incomplete, pages }) => [
  incomplete && 'The file is cut off or damaged, so a part of the picture is missing.',
  pages > 1 && `The file has ${pages} pages and only the first one is used. TIFF Converter turns every page into a PNG picture.`,
].filter(Boolean).join(' ');

// Opens a picture file as an ImageBitmap. Drawings (SVG) get their own size, or `side` pixels on the
// longer side when that is more. The message of the error names the format. The bitmap has `incomplete: true` when a part
// of the picture is missing in the file, as far as that is known: so far for TIFF. `pages` is the number of pages of a
// TIFF file, of which only the first is opened.
export async function pictureOf(file, { side } = {}) {
  const named = pictureFormat(file);
  const content = await contentFormat(file);
  const format = !content || (content === 'TIFF' && RAW.test(named)) ? named : content;
  const read = { SVG: drawing, TIFF: tiff, HEIC: heic }[format];
  let refusal = '';
  if (format === 'HEIC') {
    try { return await createImageBitmap(file); } catch { /* Only Safari reads it itself, which is much quicker. */ }
  }
  if (read) {
    try { return await read(file, side); } catch (error) {
      if (isMissingPart(error)) throw error;
      if (error.refused) refusal = error.message;
    }
  }
  try { return await createImageBitmap(file); } catch { /* Tried in another way below. */ }
  if (!read) {
    try { return await throughElement(file); } catch { /* Reported below. */ }
  }
  throw new Error(refusal || (OPENED.includes(format)
    ? `This ${format} file could not be read. It may be damaged.`
    : `${format || 'This kind of'} files cannot be opened here. Use ${OPENED.slice(0, -1).join(', ')} or ${OPENED.at(-1)}.`));
}
