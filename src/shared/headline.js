// Lays out a headline on a picture: lines that end between words, a smaller size where the text needs it, and a place
// inside the safe area. The caller measures the text, so Node can test this file.
import { linePieces } from './social-text.js';
import { characters } from './words.js';

export const LINE_HEIGHT = 1.2;
const GLUE = /^[\u00a0\u2007\u202f]+$/; // spaces that keep the words around them together

// The parts a line can be made of, as { text, gap }. `gap` is the space in front of a part.
function unitsOf(text) {
  const units = [];
  let gap = '', glued = '';
  for (const piece of linePieces(text.trim())) {
    if (!piece.trim()) { if (GLUE.test(piece) && units.length) glued = piece; else gap = piece.replace(/\s/g, ' '); continue; }
    if (glued) units.at(-1).text += glued + piece; else units.push({ text: piece, gap });
    gap = glued = '';
  }
  return units;
}
// Hyphens and strokes inside a word. A line ends there only when the whole word is wider than a line.
const hyphens = /(?<=[\p{L}\p{N}][-‐–—/])(?=[\p{L}\p{N}])/u;
const partsOf = ({ text, gap }, parts) => parts(text).map((part, index) => ({ text: part, gap: index ? '' : gap }));
// Cuts a word into pieces that are no wider than a line.
function cut(text, width, measure) {
  const result = [];
  let line = '';
  for (const character of characters(text)) {
    if (line && measure(line + character) > width) { result.push(line); line = ''; }
    line += character;
  }
  return [...result, line];
}
// Fills lines of at most `width` and returns the units of each one.
function fill(units, width) {
  const lines = [];
  let used = 0;
  for (const unit of units) {
    const size = unit.space + unit.width;
    if (lines.length && used + size <= width) { lines.at(-1).push(unit); used += size; } else { lines.push([unit]); used = unit.width; }
  }
  return lines;
}
// Gives null as soon as the words need more than `most` lines.
function linesAt(units, width, measure, most = Infinity) {
  const spaces = new Map();
  const measured = [];
  let total = 0;
  for (const unit of units) {
    const own = measure(unit.text);
    if (own <= width) measured.push({ ...unit, width: own });
    else for (const part of partsOf(unit, text => cut(text, width, measure))) measured.push({ ...part, width: measure(part.text) });
    total += own;
    if (total > width * most * 1.1) return null;
  }
  for (const unit of measured) {
    if (!spaces.has(unit.gap)) spaces.set(unit.gap, unit.gap ? measure(unit.gap) : 0);
    unit.space = spaces.get(unit.gap);
  }
  let lines = fill(measured, width);
  // Lines of about the same length instead of one word left over: the narrowest width that needs no further line.
  if (lines.length > 1) {
    let low = measured.reduce((most, unit) => Math.max(most, unit.width), width / 2), high = width;
    while (high - low > width / 200) {
      const middle = (low + high) / 2;
      if (fill(measured, middle).length > lines.length) low = middle; else high = middle;
    }
    lines = fill(measured, high);
  }
  return lines.map(line => line.map(({ text, gap }, index) => (index ? gap : '') + text).join(''));
}

// Places a headline on a picture of width × height. x is where its lines begin, are centred or end, depending on `align`,
// and y is the middle of the block. `margin` is the part of each side that belongs to no safe area.
// measure(text, size) returns the width of a text in pixels.
// Returns { size, lines: [{ text, y }], x, y, left, top, width, height } in pixels, or null for a text without characters.
export function placeHeadline({ text, x, y, size, align = 'center', width, height, margin = 0.05 }, measure) {
  const [sideways, upright] = [width * margin, height * margin];
  const [wide, high] = [width - 2 * sideways, height - 2 * upright];
  const units = unitsOf(text).flatMap(unit => measure(unit.text, size) > wide ? partsOf(unit, long => long.split(hyphens)) : [unit]);
  if (!units.length) return null;
  // A very long word makes the text smaller, down to half the size. Below that it is cut.
  const attempt = own => {
    // Words come up again in long texts.
    const known = new Map();
    const measureOwn = part => {
      if (!known.has(part)) known.set(part, measure(part, own));
      return known.get(part);
    };
    if (own > size / 2 && units.some(unit => measureOwn(unit.text) > wide)) return null;
    const lines = linesAt(units, wide, measureOwn, Math.max(1, high / (own * LINE_HEIGHT)));
    return !lines ? null : lines.length === 1 || lines.length * own * LINE_HEIGHT <= high ? { size: own, lines } : null;
  };
  let best = attempt(size);
  if (!best) {
    let low = 0, up = size;
    best = attempt(size / 2);
    if (best) low = size / 2; else up = size / 2;
    for (let i = 0; i < 9; i++) {
      const middle = (low + up) / 2, found = attempt(middle);
      if (found) { best = found; low = middle; } else up = middle;
    }
    best ||= { size: up, lines: linesAt(units, wide, part => measure(part, up)) };
  }
  const line = best.size * LINE_HEIGHT;
  const block = { width: Math.max(...best.lines.map(part => measure(part, best.size))), height: line * best.lines.length };
  const within = (from, length, low, high) => Math.max(low, Math.min(from, high - length));
  // The user may put a line closer to the edge than the safe area. What does not fit there moves inwards.
  const shift = { left: 0, center: block.width / 2, right: block.width }[align];
  const left = within(x - shift, block.width, align === 'left' ? Math.max(0, Math.min(sideways, x)) : sideways, align === 'right' ? Math.min(width, Math.max(width - sideways, x)) : width - sideways);
  const top = within(y - block.height / 2, block.height, Math.max(0, Math.min(upright, y - line / 2)), Math.min(height, Math.max(height - upright, y + line / 2)));
  return { size: best.size, lines: best.lines.map((part, index) => ({ text: part, y: top + line * (index + 0.5) })), x: left + shift, y: top + block.height / 2, left, top, ...block };
}
