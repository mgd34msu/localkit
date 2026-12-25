// Text on a page that the user sees in the browser and gets in the PDF: the same letters in the same place.
//
//   styleText(element, text, { bold })          for a note in the page. Its first line stands `size` below its top.
//   paintText(ctx, text, options)               for a canvas
//   const write = await textWriter(document)    for a PDF: await write(page, text, options)
//   textWidth(text, { size, bold })             the width in all three
//   pageStamps({ width, height }, wanted, textWidth)   where watermark, header, footer and page number go
//   linePlaces(height, size, [lines above, below])     where lines at the top and the bottom of a page go
//
// Liberation Sans, whose letters are as wide as those of Helvetica, writes every text that it has all letters for. Other
// texts get Noto Sans. What neither of them has, such as Chinese or emoji, is shown by a font of the user's device. That
// one cannot be put into a file, so the PDF gets a picture of these characters, which can still be searched and copied.
import { imageBlob } from './canvas.js';
import { clusters, files, inLiberation, inNoto, loadFont, pdfText, subsets, writtenForm } from './pdf-text.js';

const FAMILIES = {
  sans: "'LocalKit Sans', 'Liberation Sans', Arimo, Helvetica, Arial, sans-serif",
  noto: "'LocalKit Noto', 'LocalKit Sans', Helvetica, Arial, sans-serif",
};
// Line heights that put the first baseline one font size below the top: 2 - ascent + descent of the font.
const LINE = { sans: 1.3066, noto: 1.224 };
const rightToLeft = /[\u0590-\u08ff\u200f\u202b\u202e\u2067\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

// One line without the characters that are never seen.
export const pageText = value => writtenForm(String(value ?? '').replace(/[\t\r\n\v\f\u0085\u2028\u2029]+/g, ' ')).replace(/[\p{Cc}\u00ad\u200b\u2060\ufeff]/gu, '');
const codesOf = text => Array.from(text, char => char.codePointAt(0));

// Splits a text into { text, drawn }: `drawn` parts have no font for the file. `font` is 'sans' or 'noto'.
export function textParts(value) {
  const text = pageText(value), parts = [];
  let font = 'sans';
  // The order of the letters changes on the way to the screen, so this text is taken as it is shown.
  if (rightToLeft.test(text)) return { font, parts: [{ text, drawn: true }] };
  for (const cluster of clusters(text)) {
    const codes = codesOf(cluster), last = parts.at(-1);
    const isSans = codes.length === 1 && inLiberation(codes[0]);
    const drawn = !isSans && !(!cluster.includes('\ufe0f') && codes.every(code => inNoto(code) || inLiberation(code)));
    if (!isSans && !drawn) font = 'noto';
    if (last?.drawn === drawn) last.text += cluster; else parts.push({ text: cluster, drawn });
  }
  // A single space between two pictures joins them.
  for (let i = parts.length - 2; i > 0; i--) {
    if (parts[i].text === ' ' && parts[i - 1].drawn) parts.splice(i - 1, 3, { text: parts[i - 1].text + ' ' + parts[i + 1].text, drawn: true });
  }
  return { font, parts };
}

// ---- In the browser

let faces = null;
const addFonts = () => faces ||= Promise.all(['regular', 'bold'].map(async (face, i) => {
  const weight = String(400 + i * 300);
  const urls = Object.fromEntries(Object.keys(subsets).map(subset => [subset, files[face][subset]()]));
  for (const url of Object.values(urls)) url.catch(() => {}); // The loop below meets the failure.
  document.fonts.add(new FontFace('LocalKit Sans', await loadFont(face, 'liberation'), { weight }));
  for (const [subset, ranges] of Object.entries(subsets)) {
    const { default: url } = await urls[subset];
    document.fonts.add(new FontFace('LocalKit Noto', `url(${url})`, { weight, unicodeRange: ranges.map(range => 'U+' + range.map(code => code.toString(16)).join('-')).join(',') }));
  }
})).catch(() => { faces = null; });
// Fetches all that most texts need. Called when a document is opened, so that later the server need not be there.
export const prepareText = () => Promise.all([addFonts(), import('@pdf-lib/fontkit')]).catch(() => {});
// Loads the fonts for these texts. Without them the browser shows its own fonts, so a failure is no reason to stop.
export async function textFonts(texts, { bold = false } = {}) {
  if (!texts.some(Boolean)) return;
  await addFonts();
  await Promise.all(texts.filter(Boolean).map(text => document.fonts.load(fontFor(text, 20, bold), pageText(text)).catch(() => {})));
}
const fontFor = (text, size, bold) => `${bold ? 700 : 400} ${size}px ${FAMILIES[textParts(text).font]}`;

export function styleText(element, value, { bold = false } = {}) {
  const { font } = textParts(value);
  element.textContent = pageText(value);
  Object.assign(element.style, { fontFamily: FAMILIES[font], fontWeight: bold ? 700 : 400, lineHeight: LINE[font] });
}

let measuring = null;
// `value` is the whole text, which decides on the font; `part` is what of it is measured.
function measure(value, bold, part = pageText(value)) {
  measuring ||= document.createElement('canvas').getContext('2d');
  setFont(measuring, value, 1000, bold);
  return measuring.measureText(part);
}
function setFont(ctx, value, size, bold) {
  ctx.font = fontFor(value, size, bold);
  ctx.fontKerning = 'none';
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}
export const textWidth = (value, { size = 1, bold = false } = {}) => measure(value, bold).width / 1000 * size;

// Writes a text with its baseline starting at x, y, in pixels from the top left. `angle` turns it anticlockwise.
export function paintText(ctx, value, { x, y, size, color, bold = false, opacity = 1, angle = 0 }) {
  ctx.save();
  setFont(ctx, value, size, bold);
  ctx.translate(x, y);
  ctx.rotate(-angle * Math.PI / 180);
  ctx.globalAlpha = opacity;
  ctx.fillStyle = color;
  ctx.fillText(pageText(value), 0, 0);
  ctx.restore();
}

// ---- In the PDF

const utf16 = text => 'FEFF' + Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, '0')).join('');

// Returns write(page, text, { x, y, size, color, bold, opacity, angle }) for text with its baseline at x, y, in points
// from the bottom left. `plain` and `bold` are the texts known so far: their fonts are then loaded side by side. write.pictures counts the texts that are pictures at least in part.
export async function textWriter(document, { plain = [], bold = [], ...options } = {}) {
  const lib = await import('pdf-lib');
  const wanted = {};
  for (const [texts, sans, noto] of [[plain, 'page', 'regular'], [bold, 'pageBold', 'bold']]) for (const text of texts.filter(Boolean)) {
    const { font, parts } = textParts(text);
    (wanted[font === 'sans' ? sans : noto] ||= [' ']).push(...parts.filter(part => !part.drawn).map(part => part.text));
  }
  const type = await pdfText(document, { ...wanted, ...options });
  const drawings = new Map(); // the same characters on many pages are stored once
  const draw = (value, part, size, color, bold) => {
    const key = JSON.stringify([part, size, color, bold, textParts(value).font]);
    if (!drawings.has(key)) drawings.set(key, (async () => {
      // Sharp in print. Browsers refuse canvases that are much larger.
      const box = measure(value, bold, part), long = Math.max(box.width, box.actualBoundingBoxRight + box.actualBoundingBoxLeft, 1000) / 1000 + .4;
      const scale = Math.min(Math.max(64, size * 300 / 72), 4000 / Math.max(long, 2));
      const [left, right, top, bottom] = [box.actualBoundingBoxLeft, box.actualBoundingBoxRight, box.actualBoundingBoxAscent, box.actualBoundingBoxDescent].map(side => Math.ceil((side / 1000 + .1) * scale));
      const canvas = globalThis.document.createElement('canvas');
      canvas.width = Math.max(1, left + right);
      canvas.height = Math.max(1, top + bottom);
      const ctx = canvas.getContext('2d');
      setFont(ctx, value, scale, bold);
      ctx.fillStyle = color;
      ctx.fillText(part, left, top);
      const image = await document.embedPng(await (await imageBlob(canvas)).arrayBuffer());
      const unit = size / scale;
      return { image, left: -left * unit, bottom: -bottom * unit, width: canvas.width * unit, height: canvas.height * unit };
    })());
    return drawings.get(key);
  };
  const write = async (page, value, { x, y, size, color, bold = false, opacity = 1, angle = 0 }) => {
    const { font, parts } = textParts(value);
    const face = type[font === 'sans' ? (bold ? 'pageBold' : 'page') : bold ? 'bold' : 'regular'];
    const written = ' ' + parts.filter(part => !part.drawn).map(part => part.text).join('');
    if (codesOf(written).some(code => !face.has(code))) await face.use(written);
    const turn = angle * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
    const at = (along, up = 0) => ({ x: x + along * cos - up * sin, y: y + along * sin + up * cos });
    const n = parseInt(color.slice(1), 16), ink = lib.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
    let along = 0;
    if (parts.some(part => part.drawn)) write.pictures++;
    for (const { text, drawn } of parts) {
      if (!drawn) {
        face.draw(page, text, { ...at(along), size, color: ink, opacity, angle });
        along += face.width(text, size);
        continue;
      }
      const wide = measure(value, bold, text).width / 1000 * size;
      if (wide > 0) {
        const { image, left, bottom, width, height } = await draw(value, text, size, color, bold);
        // An unseen space as wide as the picture stands for its characters when the text is searched or copied.
        const op = (name, ...args) => lib.PDFOperator.of(name, args);
        page.pushOperators(op('BDC', '/Span', `<</ActualText <${utf16(text)}>>>`), op('q'), op('Tr', '3'), op('Tz', (wide / face.width(' ', size) * 100).toFixed(3)));
        face.draw(page, ' ', { ...at(along), size, angle });
        page.pushOperators(op('Q'));
        page.drawImage(image, { ...at(along + left, bottom), width, height, rotate: lib.degrees(angle), opacity });
        page.pushOperators(op('EMC'));
      }
      along += wide;
    }
  };
  write.pictures = 0;
  write.note = () => write.pictures ? 'Characters that the bundled fonts do not have are in the file as pictures.' : '';
  return write;
}

// ---- Text on every page

// Where lines at the top and the bottom of a page go: returns [baseline of the first line at the top, baseline of the last one
// at the bottom, font size], from the bottom of the page. `above` and `below` are the numbers of lines there, `top` and
// `bottom` the usual distances of the two baselines from the edges. A low page gets smaller edges first and then smaller
// letters, until all lines have room.
export function linePlaces(height, size, [above, below], { top = 28, bottom = 24 } = {}) {
  // In font sizes: a line reaches from .21 below its baseline to .73 above it, the next one is 1.2 further, and .3 are the
  // least between the two groups.
  const needed = [above, below].reduce((sum, lines) => sum + (lines ? (lines - 1) * 1.2 + .94 : 0), .3), high = Math.min(size, height * .8 / needed);
  const free = [Math.max(2, top - .73 * high), Math.max(2, bottom - .21 * high)];
  const part = Math.min(1, (height - needed * high) / ((above && free[0]) + (below && free[1]) || 1));
  const place = (usual, reach, edge) => part === 1 && usual - reach * high === edge ? usual : reach * high + edge * part;
  return [height - place(top, .73, free[0]), place(bottom, .21, free[1]), high];
}

// Where the watermark, header, footer and number of a page of this size go, as a list of { text, x, y, size, color, bold,
// opacity, angle } with y from the bottom. `measured(text, { size, bold })` is the width of a text. What is wider than the
// page is made smaller. `number` and `last` are the number of this page and of the last one.
export function pageStamps({ width, height }, { watermark, header, footer, size, align, numbers, format, place, number, last, markSize, markColor, markOpacity }, measured = textWidth) {
  const stamps = [];
  if (watermark) {
    // Turned by 45 degrees around the middle of the page. Capitals are .73 of the font size high, tails reach .21 below.
    const long = measured(watermark, { size: 1, bold: true }), tall = 1.15, half = Math.SQRT1_2;
    const short = Math.min(width, height), fits = short * .96 / ((long + tall) * half);
    const fitted = Math.min(short * markSize / 100, fits), along = long * fitted / 2, up = .365 * fitted;
    stamps.push({ text: watermark, x: width / 2 - (along - up) * half, y: height / 2 - (along + up) * half, size: fitted, color: markColor, bold: true, opacity: markOpacity, angle: 45 });
  }
  const margin = Math.min(36, width / 8), color = '#595959', atTop = place === 'tr', beside = atTop ? header : footer;
  const label = !numbers ? '' : format === 'of' ? `${number} of ${last}` : format === 'page' ? `Page ${number}` : `${number}`, side = { bc: 'center', bl: 'left' }[place] || 'right';
  const span = (text, side, most) => {
    const fitted = Math.min(most, (width - 2 * margin) / (measured(text, { size: 1 }) || 1e-9)), wide = measured(text, { size: fitted });
    const left = side === 'center' ? (width - wide) / 2 : side === 'right' ? width - margin - wide : margin;
    return { fitted, left, right: left + wide };
  };
  // Where the header or the footer stands already, the page number goes to the line next to it, away from the edge.
  const own = label && span(label, side, size), other = label && beside && span(beside, align, size);
  const isNext = Boolean(other) && own.left < other.right + size / 2 && own.right > other.left - size / 2;
  const lines = (text, hasLabel) => (text ? 1 : 0) + (hasLabel && (!text || isNext) ? 1 : 0);
  const [top, bottom, high] = linePlaces(height, size, [lines(header, label && atTop), lines(footer, label && !atTop)]);
  const line = (text, side, y) => {
    const { fitted, left } = span(text, side, high);
    stamps.push({ text, x: left, y, size: fitted, color });
  };
  if (header) line(header, align, top);
  if (footer) line(footer, align, bottom);
  if (label) line(label, side, (atTop ? top : bottom) + (isNext ? (atTop ? -1.4 : 1.4) * high : 0));
  return stamps;
}
