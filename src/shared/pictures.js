// Opens picture files for the Studios and widgets, including formats that createImageBitmap() cannot read.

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

// The browser runs no scripts and loads nothing from outside for a drawing shown as an image.
async function drawing(file, side) {
  const parse = source => new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
  const source = await file.text();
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
const refuse = message => { throw Object.assign(new Error(message), { refused: true }); };

// Where a stored pixel belongs, by the orientation written in the file.
const TURNED = {
  2: (x, y, w) => [w - 1 - x, y], 3: (x, y, w, h) => [w - 1 - x, h - 1 - y], 4: (x, y, w, h) => [x, h - 1 - y],
  5: (x, y) => [y, x], 6: (x, y, w, h) => [h - 1 - y, x], 7: (x, y, w, h) => [h - 1 - y, w - 1 - x], 8: (x, y, w) => [y, w - 1 - x],
};
// Colour types, as numbers of samples: gray (0 is white, 0 is black), RGB, palette, CMYK, YCbCr.
const TIFF_COLOURS = { 0: 1, 1: 1, 2: 3, 3: 1, 5: 4, 6: 3 };
const TIFF_PACKINGS = [1, 3, 4, 5, 6, 7, 8, 32773, 32946];

// The first full page of a TIFF file as { width, height, data }, with 8-bit RGBA pixels. `UTIF` is the utif
// library. It misreads some kinds of TIFF without saying so; those are refused here.
export function tiffPixels(UTIF, buffer) {
  const head = new Uint8Array(buffer, 0, 4);
  const bigEndian = head[0] === 0x4d;
  if (head[bigEndian ? 3 : 2] === 43) refuse(OTHER_TIFF); // BigTIFF
  const pages = UTIF.decode(buffer);
  const page = pages.find(({ t254 }) => !(t254?.[0] & 1)) || pages[0]; // not a preview, if there is more
  const tag = (number, otherwise) => page[`t${number}`]?.[0] ?? otherwise;
  const samples = tag(277, 1), depth = tag(258, 1), packing = tag(259, 1), predictor = tag(317, 1), colour = tag(262);
  const colours = TIFF_COLOURS[colour];
  if (!tag(256) || !tag(257)) throw new Error('No picture');
  if ((tag(254, 0) & 1 && page.t330) || !colours || samples < colours || !TIFF_PACKINGS.includes(packing)
    || ![1, 2, 4, 8, 16].includes(depth) || (page.t258 || []).some(bits => bits !== depth) || (page.t339 || []).some(format => format !== 1)
    || (depth < 8 && (samples > 1 || predictor > 1)) || predictor > 2
    || (tag(284, 1) === 2 && samples > 1) || (tag(266, 1) === 2 && ![3, 4].includes(packing))
    || (colour === 6 && ![6, 7].includes(packing)) || (colour === 5 && tag(332, 1) !== 1) || (colour === 3 && (!page.t320 || depth > 8))
    || (page.t322 && (packing === 6 || predictor > 1 || (depth === 16 && bigEndian)))
  ) refuse(OTHER_TIFF);
  page.t258 = Array(samples).fill(depth);
  if (packing === 32946) page.t259 = [8];
  // Without this marker the library takes red, green and blue in JPEG data for YCbCr.
  if (packing === 7 && colour === 2) page.t347 = [0xff, 0xd8, 0xff, 0xee, 0, 14, 65, 100, 111, 98, 101, 0, 100, 0, 0, 0, 0, 0, ...(page.t347?.slice(2) || [0xff, 0xd9])];
  UTIF.decodeImage(buffer, page);

  const { width, height, data: bytes } = page;
  const pixels = width * height;
  const kind = tag(262); // the library has turned YCbCr into RGB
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
  if (!turn) return { width, height, data: rgba };
  const sideways = tag(274, 1) > 4;
  const stored = new Uint32Array(rgba.buffer), shown = new Uint32Array(pixels);
  for (let i = 0; i < pixels; i++) {
    const [x, y] = turn(i % width, Math.floor(i / width), width, height);
    shown[y * (sideways ? height : width) + x] = stored[i];
  }
  return { width: sideways ? height : width, height: sideways ? width : height, data: new Uint8ClampedArray(shown.buffer) };
}

async function tiff(file) {
  const module = await import('utif');
  const { data, width, height } = tiffPixels(module.default || module, await file.arrayBuffer());
  return createImageBitmap(new ImageData(data, width, height));
}

async function heic(file) {
  const { heicTo } = await import('heic-to/csp');
  return heicTo({ blob: file, type: 'bitmap' });
}

// Opens a picture file as an ImageBitmap. Drawings (SVG) get their own size, or `side` pixels on the
// longer side when that is more. The message of the error names the format.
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
    try { return await read(file, side); } catch (error) { if (error.refused) refusal = error.message; }
  }
  try { return await createImageBitmap(file); } catch { /* Tried in another way below. */ }
  if (!read) {
    try { return await throughElement(file); } catch { /* Reported below. */ }
  }
  throw new Error(refusal || (OPENED.includes(format)
    ? `This ${format} file could not be read. It may be damaged.`
    : `${format || 'This kind of'} files cannot be opened here. Use ${OPENED.slice(0, -1).join(', ')} or ${OPENED.at(-1)}.`));
}
