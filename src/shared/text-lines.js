// Lines of text for a picture. The caller measures the text, so Node can test this file.
import { linePieces } from './social-text.js';
import { characters } from './words.js';

// Breaks a text into lines of at most `width`: at its own line breaks, between words, in Chinese, Japanese and the like where
// a line may end, and inside a word only when it is wider than a line. measure(text) returns the width.
export function wrapLines(text, width, measure) {
  return text.split(/\r\n?|\n/).flatMap(paragraph => {
    const lines = [];
    let line = '', gap = '';
    for (const piece of linePieces(paragraph)) {
      if (!piece.trim()) { gap += piece; continue; }
      const joined = line + gap + piece;
      gap = '';
      if (measure(joined) <= width) { line = joined; continue; }
      if (line) lines.push(line);
      line = piece;
      if (measure(piece) <= width) continue;
      line = '';
      for (const character of characters(piece)) {
        if (line && measure(line + character) > width) { lines.push(line); line = ''; }
        line += character;
      }
    }
    return [...lines, line];
  });
}
