// Where the letters of a line with Hebrew, Arabic or other letters from the right stand on the page, for text that is not
// drawn by the browser (Unicode Bidirectional Algorithm).
//
//   hasRight(text)                 whether a text has letters or marks from the right. Without them nothing here is needed.
//   isRight(line)                  whether a line begins at the right side: its first letter decides
//   runs(line)                     its pieces from left to right on the page, as { from, to, right }
//   inOrder(parts)                 the same for a line in parts such as { text, style }: cuts and sorts them, and adds `right`
//   paragraph(source)              returns line => line with marks, for the lines into which this paragraph is broken
//   mirrored(char)                 the sign that stands in for a bracket or the like in a text from the right, or null
//   toward(text, 'right')          the text with a mark in every line, so that all of them begin at this side
//
// A line that was broken out of a paragraph no longer shows on which side the paragraph begins, nor what stands before and
// after the line. paragraph() writes that into the line as marks that nobody sees, and isRight() and runs() read it there.
import bidiFactory from 'bidi-js';

const RIGHT = /[\u0590-\u08ff\u200f\u202b\u202e\u2067\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
export const hasRight = text => RIGHT.test(text);

let bidi = null;
// bidi-js looks at one UTF-16 unit at a time. Two signs of the same kind stand in for a character that has two units.
const standIn = text => text.replace(/[\u{10000}-\u{10ffff}]/gu, char => (/[\u{10d00}-\u{10d3f}\u{10ec0}-\u{10eff}\u{10f30}-\u{10f6f}\u{1ec70}-\u{1eeff}]/u.test(char) ? '\u0627\u0627' : RIGHT.test(char) ? '\u05d0\u05d0'
  : /[\p{M}\p{Cf}]/u.test(char) ? '\u0300\u0300' : /[\p{L}\p{RI}]/u.test(char) ? 'aa' : /\p{Nd}/u.test(char) ? '00' : '\u2603\u2603'));
const resolved = line => (bidi ??= bidiFactory()).getEmbeddingLevels(standIn(line));
const kindOf = char => (bidi ??= bidiFactory()).getBidiCharTypeName(char);

export const mirrored = char => (bidi ??= bidiFactory()).getMirroredCharacter(char);

// The first letter outside of isolated parts decides. Looking at the levels of a long text would take minutes.
export function isRight(line) {
  if (!hasRight(line)) return false;
  let inside = 0;
  for (const char of line) {
    const kind = kindOf(char.length > 1 ? standIn(char)[0] : char);
    if (kind === 'B') return false;
    if (/^(?:LRI|RLI|FSI)$/.test(kind)) inside++;
    else if (kind === 'PDI') inside = Math.max(0, inside - 1);
    else if (!inside && MARKS[kind]) return kind !== 'L';
  }
  return false;
}

export function runs(line) {
  if (!line) return [];
  const { levels, paragraphs } = resolved(line), all = Array.from(levels), found = [];
  // Joiners inside a word have no direction of their own.
  for (let i = 1; i < all.length; i++) if (/^(?:BN|LRE|RLE|LRO|RLO|PDF)$/.test(kindOf(line[i]))) all[i] = all[i - 1];
  for (let i = line.search(/(?<![\s\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069])[\s\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]*$/); i < all.length; i++) all[i] = paragraphs[0].level;
  for (const [i, level] of all.entries()) if (found.at(-1)?.level === level) found.at(-1).to = i + 1; else found.push({ from: i, to: i + 1, level });
  for (let level = Math.max(...all); level > 0; level--) {
    for (let i = 0; i < found.length; i++) {
      let end = i;
      while (found[end]?.level >= level) end++;
      if (end > i) { found.splice(i, end - i, ...found.slice(i, end).reverse()); i = end; }
    }
  }
  return found.map(({ from, to, level }) => ({ from, to, right: level % 2 === 1 }));
}

// Arabic letters that do not join the letter behind them
const LAST = /[\u0621-\u0625\u0627\u0629\u062f-\u0632\u0648\u0671-\u0673\u0675-\u0677\u0688-\u0699\u06c0\u06c3-\u06cb\u06cd\u06cf\u06d2\u06d3\u06d5\u06ee\u06ef]\p{M}*$/u;
const joins = (before, after) => /\p{sc=Arabic}\p{M}*$/u.test(before) && /\p{L}\p{M}*$/u.test(before) && !LAST.test(before) && /^(?=\p{L})\p{sc=Arabic}/u.test(after);
export function inOrder(parts) {
  const line = parts.map(({ text }) => text).join('');
  if (!hasRight(line)) return parts;
  const out = [];
  for (const { from, to, right } of runs(line)) {
    const own = [];
    let at = 0;
    for (const part of parts) {
      const [start, end] = [Math.max(from, at), Math.min(to, at + part.text.length)];
      at += part.text.length;
      if (start >= end) continue;
      // Letters that join keep doing so across the edge between two styles.
      const text = line.slice(start, end), [before, after] = right ? [start > from && joins(line.slice(from, start), text), end < to && joins(text, line.slice(end, to))] : [];
      own.push({ ...part, text: (before ? '\u200d' : '') + text + (after ? '\u200d' : ''), right });
    }
    out.push(...(right ? own.reverse() : own));
  }
  return out;
}

const MARKS = { L: '\u200e', R: '\u200f', AL: '\u061c' };
const CONTROLS = /[\u202a-\u202e\u2066-\u2069]/;
export function paragraph(source) {
  if (!hasRight(source)) return line => line;
  const base = isRight(source) ? 'R' : 'L', plain = standIn(source), hasControls = CONTROLS.test(source), open = [];
  // The lines come one after the other, so nothing is read twice: `seen` is how far the text in front of a line was read, with
  // the last letter in it, and `ahead` the first letter or number behind a line.
  let seen = 0, last = base, ahead = { at: -1 };
  const before = from => {
    for (; seen < from; seen++) {
      const char = source[seen], kind = kindOf(plain[seen]);
      if (MARKS[kind]) last = kind;
      if (!hasControls) continue;
      if (/[\u202a\u202b\u202d\u202e\u2066-\u2068]/.test(char)) open.push(char);
      else if (char === '\u202c' && /[\u202a-\u202e]/.test(open.at(-1))) open.pop();
      else if (char === '\u2069') { const start = open.findLastIndex(mark => mark > '\u2065'); if (start >= 0) open.length = start; }
    }
    return last;
  };
  const behind = (from, last) => {
    if (ahead.at < from) {
      let at = from, kind;
      for (; at < plain.length; at++) if (MARKS[kind = kindOf(plain[at])] || kind === 'AN' || kind === 'EN') break;
      ahead = { at, kind: at < plain.length ? kind : '' };
    }
    const { kind } = ahead;
    return !kind ? base : MARKS[kind] ? kind : kind === 'EN' && last === 'L' ? 'L' : 'R';
  };
  let next = 0;
  return line => {
    const lead = line.match(/^\s*/)[0].length, text = line.slice(lead);
    if (!text) return line;
    const from = Math.max(source.indexOf(text, next), next), first = before(from), marks = open.join('');
    next = from + text.length;
    return line.slice(0, lead) + MARKS[base] + marks + MARKS[first] + text + MARKS[behind(next, before(next))];
  };
}
export const toward = (text, side) => text.replace(/^([^\S\r\n]*)(?=\S)/gm, '$1' + MARKS[side === 'right' ? 'R' : 'L']);
