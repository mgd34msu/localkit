// Draws words with the fonts of the device, for PDFs with letters that the installed fonts do not have.
//
//   const words = await drawnWords(['あいこくしん'], 'Japanese');   // null when the device has no font for one of the letters
//   // [{ png, width, height, above }], sizes for a font size of 1. `above` is the part of the height above the baseline.
import { canvasOf, imageBlob } from './canvas.js';

// The same Chinese character looks different in these languages, so each one names its fonts.
const FONTS = {
  Japanese: ['ja', 'Noto Sans CJK JP', 'Noto Sans JP', 'Hiragino Sans', 'Yu Gothic', 'Meiryo'],
  Korean: ['ko', 'Noto Sans CJK KR', 'Noto Sans KR', 'Apple SD Gothic Neo', 'Malgun Gothic'],
  'Chinese (simplified)': ['zh-Hans', 'Noto Sans CJK SC', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei'],
  'Chinese (traditional)': ['zh-Hant', 'Noto Sans CJK TC', 'Noto Sans TC', 'PingFang TC', 'Microsoft JhengHei'],
};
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
// The size of the letter and its outermost pixels, as text. Browsers show a missing letter as an empty box or as a box around its
// number, so the outline of the box is the same for all of them. '' for a letter that leaves no trace.
function outline(canvas) {
  const { width, height } = canvas, { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  const isInk = (x, y) => data[(y * width + x) * 4 + 3] > 127;
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (isInk(x, y)) {
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = y;
  }
  if (right < 0) return '';
  const across = y => Array.from({ length: right - left + 1 }, (_, i) => Number(isInk(left + i, y))).join('');
  const down = x => Array.from({ length: bottom - top + 1 }, (_, i) => Number(isInk(x, top + i))).join('');
  return [across(top), across(bottom), down(left), down(right)].join(' ');
}

export async function drawnWords(words, language) {
  const missing = outline(draw('\u0378', language)); // No character has this number.
  for (const letter of new Set(words.join(''))) if (['', missing].includes(outline(draw(letter, language)))) return null;
  return Promise.all(words.map(async word => {
    const canvas = draw(word, language);
    return { png: new Uint8Array(await (await imageBlob(canvas)).arrayBuffer()), width: canvas.width / PIXELS, height: canvas.height / PIXELS, above: ABOVE };
  }));
}
