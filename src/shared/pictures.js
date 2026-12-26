// Opens picture files for the Studios and widgets, including formats that createImageBitmap() cannot read.
import { keptContext, keptPicture } from './canvas.js';
import { goneNote, isGone } from './changed-files.js';
import { isMissingPart } from './loading.js';
import { decodeChosen, decodeFile, decodeNamed } from './decode.js';
import { jpegEnds } from './pdf-image.js';
import { bitmapOf } from './picture-colors.js';
import { withoutOpen, withoutOpenTags } from './pieces.js';
import { readyImage, withShadows } from './ready-image.js';

// For file inputs: the formats that pictureOf() opens, JPEG XL where the browser reads it. (`image/*` would
// also offer PSD, RAW and others.)
export const PICTURES = 'image/png,image/apng,image/jpeg,image/webp,image/avif,image/gif,image/bmp,image/svg+xml,image/tiff,image/heic,image/heif,image/jxl,image/x-icon,image/vnd.microsoft.icon,image/x-win-bitmap,.png,.apng,.jpg,.jpeg,.jpe,.jif,.jfi,.jfif,.pjpeg,.pjp,.webp,.avif,.avifs,.gif,.bmp,.dib,.svg,.tif,.tiff,.heic,.heif,.heics,.heifs,.hif,.jxl,.ico,.cur';

const OPENED = ['PNG', 'JPEG', 'WebP', 'AVIF', 'GIF', 'BMP', 'SVG', 'TIFF', 'HEIC', 'ICO'];
const NAMES = {
  apng: 'PNG', jpg: 'JPEG', jpeg: 'JPEG', jpe: 'JPEG', jif: 'JPEG', jfi: 'JPEG', jfif: 'JPEG', pjpeg: 'JPEG', pjp: 'JPEG', webp: 'WebP', avifs: 'AVIF', dib: 'BMP',
  tif: 'TIFF', heif: 'HEIC', heics: 'HEIC', heifs: 'HEIC', hif: 'HEIC', icon: 'ICO', cur: 'ICO', 'win-bitmap': 'ICO', psb: 'PSD',
};
// Camera files that are built like a TIFF. Their first picture is only a small preview.
const RAW = /^(?:DNG|NEF|NRW|CR2|ARW|SR2|SRF|SRW|PEF|ERF|KDC|DCR|MEF|MOS|IIQ|3FR|FFF|RWL|GPR)$/;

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
  // Icons and pointers. A TGA file can begin like a pointer file that holds no picture.
  if (/^\0\0(?:\x01\0|\x02\0(?!\0\0))/.test(text)) return 'ICO';
  if (/^BM[^]{4}\0{4}/.test(text)) return 'BMP';
  if (/^(?:\xff\x0a|\0\0\0\x0cJXL )/.test(text)) return 'JXL';
  if (text.startsWith('8BPS')) return 'PSD';
  if (text.slice(4, 8) === 'ftyp') {
    const brands = text.slice(8, Math.min(64, text.charCodeAt(2) * 256 + text.charCodeAt(3)));
    return /avi[fs]/.test(brands) ? 'AVIF' : /hei[cxms]|hev[cxms]|mif1|msf1/.test(brands) ? 'HEIC' : '';
  }
  return /^(?:\xef\xbb\xbf)?\s*</.test(text) && /<(?:\w+:)?svg[\s>]/.test(text) ? 'SVG' : '';
}
export const contentFormat = async file => formatOfBytes(new Uint8Array(await file.slice(0, 4096).arrayBuffer().catch(() => new ArrayBuffer(0))));

// What the bytes of a picture file say about its content, for each format as { animated, incomplete, short, later, opaque }.
//   animated    the file holds further pictures behind the first one, which is the only one that is opened
//   incomplete  a part of this first picture is missing in the file
//   short       the file ends too early, but this does not tell whether the first picture is hit. For PNG mendedPNG() can say it.
//   later       the file ends too early, but behind the first picture. Chromium then draws nothing of a moving WebP.
//   opaque      the picture has no transparent parts
const INSPECTED = {
  JPEG: bytes => ({ opaque: true, short: !jpegEnds(bytes) }),
  PNG(bytes, view) {
    let animated = false, data = false, behind = false, clear = [4, 6].includes(bytes[25]);
    for (let at = 8, size; at + 8 <= bytes.length; at += size + 12) {
      const name = view.getUint32(at + 4);
      size = view.getUint32(at);
      if (name === 0x6163544c) animated = view.getUint32(at + 8) > 1; // acTL, the number of frames
      if (name === 0x74524e53) clear = true; // tRNS
      if (name === 0x49444154) { // IDAT
        data = true;
        // The last four bytes are only a checksum.
        if (at + 4 + size > bytes.length) return { animated, incomplete: true, opaque: !clear };
      } else if (data) { behind = true; break; }
    }
    // Without a part behind them, further pixels can be missing.
    return { animated, incomplete: !data, short: !behind, opaque: !clear };
  },
  GIF(bytes) {
    const table = flags => flags & 128 ? 3 << (flags & 7) + 1 : 0;
    // The place behind a row of blocks, or Infinity when the file ends before.
    const behind = at => { while (bytes[at]) at += bytes[at] + 1; return at < bytes.length ? at + 1 : Infinity; };
    let first = false;
    for (let at = 13 + table(bytes[10]); at < bytes.length;) {
      if (bytes[at] === 0x21) at = behind(at + 2);
      else if (bytes[at] !== 0x2c) break;
      else if (first) return { animated: true };
      else {
        at = behind(at + 11 + table(bytes[at + 9]));
        if (at === Infinity) break;
        first = true;
      }
    }
    return { incomplete: !first };
  },
  WebP(bytes, view) {
    let frames = 0;
    for (let at = 12, size; at + 8 <= bytes.length; at += 8 + size + (size & 1)) {
      const name = String.fromCharCode(...bytes.subarray(at, at + 4)), picture = name === 'VP8 ' || name === 'VP8L';
      size = view.getUint32(at + 4, true);
      if (name === 'ANMF' && ++frames > 1) return { animated: true, later: view.getUint32(4, true) + 8 > bytes.length };
      if ((picture || name === 'ANMF' || name === 'ALPH') && at + 8 + size > bytes.length) return { incomplete: true };
      if (picture) return {};
    }
    return { incomplete: !frames };
  },
  AVIF: boxes, HEIC: boxes,
  BMP(bytes, view) {
    const old = view.getUint32(14, true) === 12;
    const [width, height, depth] = old ? [view.getUint16(18, true), view.getUint16(20, true), view.getUint16(24, true)] : [view.getInt32(18, true), Math.abs(view.getInt32(22, true)), view.getUint16(28, true)];
    const start = view.getUint32(10, true);
    if (!old && (depth === 8 && view.getUint32(30, true) === 1 || depth === 4 && view.getUint32(30, true) === 2)) return { incomplete: packedEnds(bytes, start, width, height, depth) };
    // The room for pixels packed in another way is only known from what the file says about its own length and theirs.
    if (!old && ![0, 3, 6].includes(view.getUint32(30, true))) return { short: Math.max(view.getUint32(2, true), start + view.getUint32(34, true)) > bytes.length };
    return { incomplete: start + Math.ceil(width * depth / 32) * 4 * height > bytes.length };
  },
  // Browsers show the largest picture of an icon, and of several the one with the most colors.
  ICO(bytes, view) {
    const entries = Array.from({ length: view.getUint16(4, true) }, (_, i) => 6 + i * 16).filter(at => at + 16 <= bytes.length)
      .map(at => ({ area: (bytes[at] || 256) * (bytes[at + 1] || 256), depth: view.getUint16(at + 6, true), end: view.getUint32(at + 8, true) + view.getUint32(at + 12, true) }));
    const [shown] = entries.sort((a, b) => b.area - a.area || b.depth - a.depth);
    return { incomplete: shown?.end > bytes.length };
  },
};
// Whether the file ends before the last packed pixel of a BMP (RLE). The end mark behind the pixels does not count.
function packedEnds(bytes, at, width, height, depth) {
  let x = 0, y = 0;
  while (at + 1 < bytes.length) {
    const count = bytes[at], value = bytes[at + 1];
    at += 2;
    if (count) x += count;
    else if (value === 0) { x = 0; y++; }
    else if (value === 1) return false;
    else if (value === 2) { x += bytes[at]; y += bytes[at + 1]; at += 2; }
    else {
      at += Math.ceil(value * depth / 16) * 2;
      if (at > bytes.length) return true;
      x += value;
    }
  }
  return !(y >= height || y === height - 1 && x >= width);
}
function boxes(bytes, view) {
  let short = false;
  for (let at = 0, size; at + 8 <= bytes.length && !short; at += size) {
    size = view.getUint32(at);
    if (size === 1 && at + 16 <= bytes.length) size = Number(view.getBigUint64(at + 8));
    if (size < 8) break; // 0: up to the end of the file
    short = view.getUint32(at + 4) === 0x6d646174 && at + size > bytes.length; // mdat
  }
  return { animated: /^(?:avis|msf1|hevc|hevx)/.test(String.fromCharCode(...bytes.subarray(8, 12))), short };
}
export function inspectPicture(bytes) {
  try { return INSPECTED[formatOfBytes(bytes)]?.(bytes, new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)) || {}; }
  catch { return { short: true }; } // The file ends inside its header.
}
// Whether the file holds a moving picture, of which only the first frame is opened.
export const isAnimated = async file => Boolean(inspectPicture(new Uint8Array(await file.arrayBuffer())).animated);

export const isPicture = file => (file?.type || '').startsWith('image/') || `${PICTURES},.psd`.split(',').includes('.' + endingOf(file));

const PER_UNIT = { px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, em: 16, rem: 16 };
const pixels = value => {
  const match = /^\s*\+?((?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)\s*(?!\s)([a-z]*)\s*$/i.exec(value || '');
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

// `cutOff`: draws the part of a cut-off file that is there. `markup`: the text of a drawing.
async function throughElement(blob, { size, cutOff, markup = '' } = {}) {
  const url = URL.createObjectURL(blob);
  try {
    const image = await readyImage(url, cutOff);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(size?.width || image.naturalWidth));
    canvas.height = Math.max(1, Math.round(size?.height || image.naturalHeight));
    keptContext(canvas).drawImage(await withShadows(image, markup, canvas.width, canvas.height), 0, 0, canvas.width, canvas.height); // The bitmap is kept in the same place as the canvas.
    return await createImageBitmap(canvas);
  } finally { URL.revokeObjectURL(url); }
}

// Reads an SVG file as text in the encoding that it names. The text says nothing about an encoding any more: a browser that
// gets it as UTF-8 and reads the old name would show other letters.
const withoutEncoding = text => text.replace(/^(\s*<\?xml[^>]*?)(?<!\s)\s+encoding\s*=\s*(?:"[^"]*"|'[^']*')/, '$1');
export const decodedSVG = bytes => withoutEncoding(decodeFile(bytes));
export const svgText = async file => withoutEncoding(decodeChosen(file, new Uint8Array(await file.arrayBuffer()), decodeNamed).text);
// Markup copied from a web page lacks what an XML file must have: the namespaces, and `&` and special characters written in
// the way of XML.
const asXML = source => {
  // The file can give names to texts of its own.
  const own = new Set([...source.matchAll(/<!ENTITY\s+([\w.:-]+)/g)].map(match => match[1]));
  return source.trim().replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')
    .replace(/&(?!#\d+;|#x[\da-fA-F]+;|(?:amp|lt|gt|quot|apos);)(?:(#X[\da-fA-F]+|[a-zA-Z][\w.:-]*);)?/g, (whole, name) => !name ? '&amp;' : own.has(name) ? whole : named(whole))
    .replace(/<svg\b(?:"[^"]*"|'[^']*'|[^"'>])*/, tag => {
      const known = new Set(['xml', 'xmlns', ...[...tag.matchAll(/\sxmlns:([\w.-]+)\s*=/g)].map(match => match[1])]);
      const used = new Set([...source.matchAll(/[\s<]([a-z_][\w.-]*):[a-z_][\w.-]*(?=[\s=/>])/gi)].map(match => match[1]).filter(name => !known.has(name)));
      const names = [...used].map(name => ` xmlns:${name}="${name === 'xlink' ? 'http://www.w3.org/1999/xlink' : 'urn:' + name}"`);
      return (/\sxmlns\s*=/.test(tag) ? '<svg' : '<svg xmlns="http://www.w3.org/2000/svg"') + names.join('') + tag.slice(4);
    });
};
// The characters that HTML means by a name such as '&eacute;', as XML writes them. A name that HTML does not know stays text.
const named = name => [...new DOMParser().parseFromString(name, 'text/html').body.textContent].map(letter => `&#${letter.codePointAt(0)};`).join('');
// The first drawing in the markup of a page, written as a file has it: quotes around the value of every attribute, and an
// end for tags such as <br>. XML refuses a "<" in a value, an attribute that stands there twice and names such as @click,
// which mean something only to the scripts of the page. Or '' when the drawing has no end.
const xmlName = /^[\p{L}_][\p{L}\p{N}_.-]*(?::[\p{L}_][\p{L}\p{N}_.-]*)?$/u;
function drawingIn(source) {
  let start, open = 0;
  for (const { 0: tag, 1: closing, 2: single, index } of withoutOpenTags(withoutOpen(source, '<!--', '-->')).matchAll(/<!--[\s\S]*?-->|<(\/?)svg(?![\w:.-])(?:"[^"]*"|'[^']*'|[^"'>])*?(\/?)>/gi)) {
    if (tag.startsWith('<!') || start === undefined && closing) continue;
    start ??= index;
    open += closing ? -1 : single ? 0 : 1;
    if (open < 1) return source.slice(start, index + tag.length).replace(/<!--(?<!<!(?=--)(?:(?!-->)[^])*?<!--)[\s\S]*?-->/g, '').replace(/<[a-z](?:"[^"]*"|'[^']*'|[^"'<>])*>/gi, part => {
      const names = new Set();
      return part.replace(/(\s)([^\s"'<>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'<>]+))?(?=[\s/>])/g, (all, space, name, value = '""') => {
        if (!xmlName.test(name) || names.size === names.add(name.toLowerCase()).size) return space;
        return `${space}${name}=${(/^["']/.test(value) ? value : `"${value}"`).replaceAll('<', '&lt;')}`;
      }).replace(/^(<(?:br|hr|img|input|wbr|col)(?=[\s>])[^]*?)(?<!\s)\s*>$/i, (all, inner) => inner.endsWith('/') ? all : inner + '/>');
    });
  }
  return '';
}
// The root element of an SVG file, or null when the file ends too early or has a mistake that browsers do not get over. What
// browsers accept in a page is no mistake: missing namespaces and quotes, and other markup around the drawing.
export function parseDrawing(source) {
  const read = text => { const file = new DOMParser().parseFromString(text, 'image/svg+xml'); return file.getElementsByTagName('parsererror').length ? null : file.documentElement; };
  const isDrawing = root => root?.localName === 'svg' && root.namespaceURI, root = read(source);
  if (isDrawing(root)) return root;
  const other = read(asXML(source));
  if (isDrawing(other)) return other;
  const inside = read(asXML(drawingIn(source)));
  return isDrawing(inside) ? inside : other || root;
}
// A picture as RGBA bytes, with at most 1024 pixels on its longer side
function smallPixels(image) {
  const canvas = document.createElement('canvas'), scale = Math.min(1, 1024 / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}
// Whether nothing at all can be seen on a picture
export const isClear = image => smallPixels(image).every((value, i) => i % 4 !== 3 || !value);
const isPlain = pixels => pixels.every((value, i) => value === pixels[i & 3]);
// The browser runs no scripts and loads nothing from outside for a drawing shown as an image.
async function drawing(file, side) {
  let root = parseDrawing(await svgText(file));
  if (root?.localName !== 'svg') throw new Error('No drawing');
  // A canvas that has shown HTML from a drawing can no longer be read.
  for (const node of [...root.querySelectorAll('foreignObject')]) node.remove();
  const own = drawingSize({ width: root.getAttribute('width'), height: root.getAttribute('height'), viewBox: root.getAttribute('viewBox') });
  if (!root.hasAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${own.width} ${own.height}`);
  const longest = Math.max(own.width, own.height);
  const scale = Math.min(Math.max(1, (side || 0) / longest), 8192 / longest);
  const size = { width: own.width * scale, height: own.height * scale };
  const written = sides => { for (const side of ['width', 'height']) root.setAttribute(side, sides[side]); return new XMLSerializer().serializeToString(root); };
  const { steadyDrawing } = await import('./svg-frame.js'), markup = written(own), steady = await steadyDrawing(markup, own);
  if (steady !== markup) root = parseDrawing(steady);
  const text = written(size);
  return throughElement(new Blob([text], { type: 'image/svg+xml' }), { size, markup: text });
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
  if (!found) throw Object.assign(new Error('No picture data'), { empty: true });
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
// Whether the first picture of a TIFF file, BigTIFF included, is only a preview of another one that is in the file, too.
export function beginsWithPreview(buffer) {
  const view = new DataView(buffer);
  try {
    const little = view.getUint16(0) === 0x4949, isBig = view.getUint16(2, little) === 43;
    const wide = at => isBig ? Number(view.getBigUint64(at, little)) : view.getUint32(at, little);
    const list = wide(isBig ? 8 : 4), count = isBig ? wide(list) : view.getUint16(list, little), first = list + (isBig ? 8 : 2), step = isBig ? 20 : 12;
    const find = tag => { for (let i = 0; i < Math.min(count, 65535); i++) if (view.getUint16(first + i * step, little) === tag) return first + i * step; };
    const kind = find(254), at = kind + (isBig ? 12 : 8);
    if (!kind || !((view.getUint16(kind + 2, little) === 3 ? view.getUint16(at, little) : view.getUint32(at, little)) & 1)) return false;
    return Boolean(find(330) || wide(first + count * step)); // Cameras name their picture in the list of the preview.
  } catch { return false; } // The file is cut off.
}

async function tiff(file) {
  const module = await import('utif'), buffer = await file.arrayBuffer();
  let found;
  try { found = tiffPixels(module.default || module, buffer); } catch (error) { throw Object.assign(error, { hasPreview: beginsWithPreview(buffer) }); }
  const { data, width, height, incomplete, pages } = found;
  return Object.assign(await createImageBitmap(new ImageData(data, width, height)), { incomplete: Boolean(incomplete), pages });
}

async function heic(file) {
  const { heicTo } = await import('heic-to/csp');
  return heicTo({ blob: file, type: 'bitmap' });
}

// The first picture, as far as its data goes
async function gif(file) {
  const { readGif } = await import('./gif.js'), { width, height, pictures } = readGif(new Uint8Array(await file.arrayBuffer()));
  return createImageBitmap(new ImageData(pictures().next().value, width, height));
}

// What to say about a bitmap of pictureOf(), or ''. The sentences also fit several files.
export const pictureNote = ({ animated, incomplete, short, pages }) => [
  incomplete ? 'The file is cut off or damaged, so a part of the picture is missing.' : short && 'The file is cut off, so a part of the picture can be missing or blurred.',
  animated && 'Only the first picture of the animation was used.',
  pages > 1 && `The file has ${pages} pages and only the first one is used. TIFF Converter turns every page into a PNG picture.`,
].filter(Boolean).join(' ');

function lastRow(image) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(image.width, 16384);
  canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, image.height - 1, canvas.width, 1, 0, 0, canvas.width, 1);
  return ctx.getImageData(0, 0, canvas.width, 1).data;
}
// Whether the last row of pixels is empty. Browsers draw a damaged picture down to the place where its data ends.
function endsEmpty(image, opaque) {
  const opacity = lastRow(image).filter((_, i) => i % 4 === 3);
  return opaque ? opacity.includes(0) : !opacity.some(Boolean);
}

// Opens a picture file as an ImageBitmap. Drawings (SVG) get their own size, or `side` pixels on the
// longer side when that is more. The message of the error names the format. The bitmap has `incomplete: true` when a part
// of the picture is missing in the file, `short: true` when the file ends too early but the picture may be whole, and
// `animated: true` when it is the first picture of an animation. `pages` is the number of pages of a TIFF file, of which
// only the first is opened. In Safari it is a canvas that has all of this too, see keptPicture().
export const pictureOf = async (file, options) => keptPicture(await inspected(file, options));
async function inspected(file, { side } = {}) {
  if (file.size === 0) throw new Error('This file is empty.');
  const content = await contentFormat(file);
  if (!INSPECTED[content]) return opened(file, side, content);
  const bytes = new Uint8Array(await file.arrayBuffer()), { animated, later, opaque, ...state } = inspectPicture(bytes);
  let { incomplete, short } = state, isMended = false;
  const mended = async () => {
    const { mendedPNG } = await import('./png-mend.js');
    const whole = await mendedPNG(bytes).catch(() => null);
    isMended = Boolean(whole);
    return whole === bytes ? null : whole && opened(new Blob([whole], { type: 'image/png' }), side, content);
  };
  let image = await opened(file, side, content).catch(async error => {
    const other = content === 'PNG' && !isMissingPart(error) && await mended();
    if (!other) throw error;
    return other;
  });
  // Where the pixels of a PNG cannot be read, the rest is empty, or white or black in Firefox. In an interlaced one it has the
  // colors of the pixels around.
  if (content === 'PNG' && !isMended && !incomplete && (short || bytes[28] || isPlain(lastRow(image)))) {
    const other = await mended();
    if (other) { image.close(); image = other; }
    incomplete = !isMended;
  }
  if (isMended) incomplete = short = false;
  const nothing = () => { image.close(); throw new Error(`This ${content} file is cut off or damaged, and there is nothing to see in the part that could be read.`); };
  if ((incomplete || short || later) && isClear(image)) {
    // Safari makes an empty bitmap of a cut-off file, although it draws the part that is there when it shows the file.
    const shown = await throughElement(file, { cutOff: true }).catch(() => null);
    if (shown && !isClear(shown)) { image.close(); image = shown; }
    else nothing();
  // Of a cut-off AVIF or HEIC file, Safari makes a black picture.
  } else if ((incomplete && content === 'PNG' || short && ['AVIF', 'HEIC'].includes(content)) && isPlain(smallPixels(image))) nothing();
  const missing = Boolean(incomplete || (short || opaque) && endsEmpty(image, opaque));
  return Object.assign(image, { animated: Boolean(animated), incomplete: missing, short: Boolean(short && !missing) });
}
async function opened(file, side, content) {
  const named = pictureFormat(file);
  const format = !content || (content === 'TIFF' && RAW.test(named)) ? named : content;
  const read = { SVG: drawing, TIFF: tiff, HEIC: heic }[format], damaged = `This ${format} file could not be read. It may be damaged.`;
  const unknown = `${format || 'This kind of'} files cannot be opened here. Use ${OPENED.slice(0, -1).join(', ')} or ${OPENED.at(-1)}.`;
  // On a Mac, Safari would take the small preview that some of these files begin with for the photo.
  if (content === 'TIFF' && format !== content) throw new Error(unknown);
  let refusal = '';
  if (format === 'HEIC') {
    try { return await bitmapOf(file); } catch { /* Only Safari reads it itself, which is much quicker. */ }
  }
  if (read) {
    try { return await read(file, side); } catch (error) {
      if (isMissingPart(error)) throw error;
      if (error?.empty) throw new Error(damaged); // Safari reads TIFF files itself and would open an empty picture.
      if (error?.refused) refusal = error.message;
      if (error?.hasPreview) throw new Error(refusal || damaged);
    }
  }
  try { return await bitmapOf(file); } catch { /* Tried in another way below. */ }
  const drawn = read ? null : await throughElement(file).catch(() => null);
  if (await isGone(file)) throw new Error(goneNote(file.name || 'The file', { again: 'Choose' }));
  if (drawn) return drawn;
  // Safari refuses a GIF that is cut off or has no table of colors.
  if (format === 'GIF') try { return await gif(file); } catch (error) { if (isMissingPart(error)) throw error; }
  throw new Error(refusal || (OPENED.includes(format) ? damaged : unknown));
}
