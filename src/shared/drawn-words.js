// Draws words with the fonts of the device, for PDFs with letters that the installed fonts do not have.
//
//   const words = await drawnWords(['あいこくしん'], 'Japanese');   // null when the device has no font for one of the letters
//   // [{ png, width, height, above }], sizes for a font size of 1. `above` is the part of the height above the baseline.
//
//   const letters = drawnLetters('ไทย', { bold, right });   // the same for one word of any script, for pdf-text.js
//   // { width, paint(pixels, [red, green, blue]) }: how far the text goes, and its picture with so many pixels per font size
//   // With the `family` of a text that the page shows already, it is drawn as it looks there, also where a letter is missing.
import { canvasOf, imageBlob } from './canvas.js';

// The same Chinese character looks different in these languages, so each one names its fonts.
const FONTS = {
  Japanese: ['ja', 'Noto Sans CJK JP', 'Noto Sans JP', 'Hiragino Sans', 'Yu Gothic', 'Meiryo'],
  Korean: ['ko', 'Noto Sans CJK KR', 'Noto Sans KR', 'Apple SD Gothic Neo', 'Malgun Gothic'],
  'Chinese (simplified)': ['zh-Hans', 'Noto Sans CJK SC', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei'],
  'Chinese (traditional)': ['zh-Hant', 'Noto Sans CJK TC', 'Noto Sans TC', 'PingFang TC', 'Microsoft JhengHei'],
};
// No character has these numbers. GNU Unifont, which many Linux systems have, shows such a number in a box: one size of it below
// U+FFFF and another one above.
const NOTHING = ['\u0378', '\u{1000c}'];
const PIXELS = 100; // per font size, so 13 points are printed with 550 dots per inch
const ABOVE = 1.1, BELOW = .4, SIDE = .05;

function draw(text, language) {
  const [lang, ...fonts] = FONTS[language], font = `${PIXELS}px ${fonts.map(name => `"${name}"`).join(', ')}, sans-serif`;
  const prepared = canvas => {
    canvas.lang = lang;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.font = font;
    return ctx;
  };
  const wide = prepared(canvasOf(1, 1)).measureText(text).width / PIXELS + 2 * SIDE;
  const canvas = canvasOf(Math.ceil(wide * PIXELS), Math.ceil((ABOVE + BELOW) * PIXELS));
  prepared(canvas).fillText(text, SIDE * PIXELS, ABOVE * PIXELS);
  return canvas;
}
// The outermost pixels of what is drawn. `right` is -1 when nothing is.
function inkIn(canvas) {
  const { width, height } = canvas, { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  const isInk = (x, y) => data[(y * width + x) * 4 + 3] > 127;
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (isInk(x, y)) {
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = y;
  }
  return { left, right, top, bottom, isInk };
}
// The size of the letter and its outermost pixels, as text. Browsers show a missing letter as an empty box or as a box around its
// number, so the outline of the box is the same for all of them. '' for a letter that leaves no trace.
function outline(canvas) {
  const { left, right, top, bottom, isInk } = inkIn(canvas);
  if (right < 0) return '';
  const across = y => Array.from({ length: right - left + 1 }, (_, i) => Number(isInk(left + i, y))).join('');
  const down = x => Array.from({ length: bottom - top + 1 }, (_, i) => Number(isInk(x, top + i))).join('');
  return [across(top), across(bottom), down(left), down(right)].join(' ');
}

export async function drawnWords(words, language) {
  const missing = ['', ...NOTHING.map(letter => outline(draw(letter, language)))];
  for (const letter of new Set(words.join(''))) if (missing.includes(outline(draw(letter, language)))) return null;
  return Promise.all(words.map(async word => {
    const canvas = draw(word, language);
    return { png: new Uint8Array(await (await imageBlob(canvas)).arrayBuffer()), width: canvas.width / PIXELS, height: canvas.height / PIXELS, above: ABOVE };
  }));
}

const DEVICE_FONTS = 'Helvetica, Arial, sans-serif';
let sheet = null;
const tried = new Map();
// The canvas for measuring and trying, or null outside of a browser
function measuring(font, right) {
  if (typeof document === 'undefined' || !document.createElement) return null;
  sheet ||= canvasOf(3 * PIXELS, 2 * PIXELS).getContext('2d', { willReadFrequently: true });
  return prepare(sheet, font, right);
}
function prepare(ctx, font, right) {
  Object.assign(ctx, { font, fontKerning: 'none', direction: right ? 'rtl' : 'ltr', textAlign: 'left', textBaseline: 'alphabetic' });
  return ctx;
}
// The outline of a letter as the device shows it
function shown(letter, font) {
  const key = font + letter;
  if (!tried.has(key)) {
    const ctx = measuring(font);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.fillStyle = '#000';
    ctx.fillText(letter, PIXELS / 2, 1.3 * PIXELS);
    tried.set(key, outline(ctx.canvas));
  }
  return tried.get(key);
}
// The size of a text in letters of 1000 pixels. WebKit draws Tifinagh, Runic and some other letters, but says that they have no
// width. There the text is as wide as its ink, with the same room behind it as before it.
function measured(text, font, right) {
  const ctx = measuring(font(1000), right), box = ctx.measureText(text);
  if (![...text].some(letter => /[\p{L}\p{N}\p{P}\p{S}]/u.test(letter) && !ctx.measureText(letter).width)) return box;
  const size = Math.min(PIXELS, 2000 / text.length), canvas = canvasOf(Math.ceil((2 * text.length + 2) * size), 4 * size), own = prepare(canvas.getContext('2d'), font(size), right);
  own.fillText(text, canvas.width / 2, 2 * size);
  const ink = inkIn(canvas), of = pixels => pixels / size * 1000;
  if (ink.right < 0) return box;
  const from = of(ink.left - canvas.width / 2), to = of(ink.right + 1 - canvas.width / 2), end = ctx.measureText(text.slice(text.trimEnd().length)).width;
  return {
    width: Math.max(box.width, to + Math.max(0, from) + end), actualBoundingBoxLeft: -from, actualBoundingBoxRight: to,
    actualBoundingBoxAscent: of(2 * size - ink.top), actualBoundingBoxDescent: of(ink.bottom + 1 - 2 * size),
  };
}
export function drawnLetters(text, { bold = false, right = false, family } = {}) {
  const font = pixels => `${bold ? 700 : 400} ${pixels}px ${family || DEVICE_FONTS}`, ctx = measuring(font(PIXELS), right);
  if (!ctx) return null;
  const missing = ['', ...NOTHING.map(letter => shown(letter, font(PIXELS)))];
  if (!family) for (const letter of new Set(text)) if (!/[\p{M}\p{C}\s]/u.test(letter.replace(/\p{Cn}|\p{Co}/u, 'x')) && missing.includes(shown(letter, font(PIXELS)))) return null;
  // Measured in large letters, because some browsers round the width.
  const box = measured(text, font, right), wide = Math.max(box.width, box.actualBoundingBoxRight + box.actualBoundingBoxLeft) / 1000 + .4;
  return {
    width: box.width / 1000,
    paint(sharp, ink) {
      const scale = Math.min(sharp, 4000 / wide);
      const [left, end, top, bottom] = [box.actualBoundingBoxLeft, box.actualBoundingBoxRight, box.actualBoundingBoxAscent, box.actualBoundingBoxDescent].map(side => Math.ceil((side / 1000 + .1) * scale));
      const canvas = canvasOf(Math.max(1, left + end), Math.max(1, top + bottom)), { width, height } = canvas, ctx = prepare(canvas.getContext('2d'), font(scale), right);
      ctx.fillStyle = `rgb(${ink.join()})`;
      ctx.fillText(text, left, top);
      const { data } = ctx.getImageData(0, 0, width, height), colors = new Uint8Array(width * height * 3), alpha = new Uint8Array(width * height);
      canvas.width = canvas.height = 0;
      // Pale pixels lose their exact colour in a canvas. Letters in one colour keep it.
      let own = false;
      for (let i = 0; i < alpha.length && !own; i++) own = data[i * 4 + 3] > 127 && ink.some((value, at) => Math.abs(data[i * 4 + at] - value) > 8);
      for (let i = 0; i < alpha.length; i++) {
        alpha[i] = data[i * 4 + 3];
        for (let at = 0; at < 3; at++) colors[i * 3 + at] = own ? data[i * 4 + at] : ink[at];
      }
      return { colors, alpha, pixels: [width, height], left: -left / scale, bottom: -bottom / scale, width: width / scale, height: height / scale };
    },
  };
}
