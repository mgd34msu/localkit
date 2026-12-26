// Lines of text for a picture. The caller measures the text, so Node can test this file.
import { linePieces } from './social-text.js';
import { characters } from './words.js';

// Breaks a text into lines of at most `width`: at its own line breaks, between words, in Chinese, Japanese and the like where
// a line may end, and inside a word only when it is wider than a line. measure(text) returns the width. Wrapping ends early when
// there are more than `most` lines.
export function wrapLines(text, width, measure, most = Infinity) {
  const all = [], widths = new Map();
  const widthOf = piece => { if (!widths.has(piece)) widths.set(piece, measure(piece)); return widths.get(piece); };
  // Whether `more` fits behind the line. Only close to the edge does it take the width of all of it.
  let used = 0;
  const fits = (line, more) => { used += widthOf(more); return used < width * .9 || measure(line + more) <= width; };
  for (const paragraph of text.split(/\r\n?|\n/)) {
    const lines = [];
    let line = '', gap = '';
    used = 0;
    for (const piece of linePieces(paragraph)) {
      if (all.length + lines.length > most) break;
      if (!piece.trim()) { gap += piece; continue; }
      const more = gap + piece;
      gap = '';
      if (fits(line, more)) { line += more; continue; }
      if (line) lines.push(line);
      line = piece;
      used = widthOf(piece);
      if (used <= width) continue;
      line = '';
      used = 0;
      for (const character of characters(piece)) {
        if (!fits(line, character) && line) { lines.push(line); line = ''; used = widthOf(character); }
        line += character;
        if (all.length + lines.length > most) break;
      }
    }
    for (const row of lines) all.push(row);
    all.push(line);
    if (all.length > most) break;
  }
  return all;
}
