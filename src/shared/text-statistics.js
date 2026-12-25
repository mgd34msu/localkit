// Numbers and headings of a long text that is being edited. No page access.
import { countCharacters, sentenceRanges, unwrap, words } from './words.js';

// A long text is counted in parts, so that typing goes on meanwhile and only changed parts are counted again. Parts end
// at a blank line if possible, then behind a sentence, a line or a word.
// Sentences go on across the end of a part, except at a blank line. So the text between two blank lines is looked at as a
// whole, and each part counts the sentences that end in it, with NEAR characters on both sides to judge its first and last one.
// Without any of these in reach, as in a long run of letters and digits, a part goes on to the next one, up to FAR characters.
const LEAST = 4000, MOST = 12000, NEAR = 600, FAR = 200000;
const endings = [/\n[^\S\n]*\n(?:[^\S\n]*\n)*/, /[.!?…。！？]["'”’»)\]」』]*[^\S\n]*\n/, /\n/, /[.!?…]["'”’»)\]]*[^\S\n]+(?=[^\p{Ll}])|[。！？][」』”’）]*/u, /\s/];
// Returns the end of the part, and whether no sentence can go on behind it.
function partEnd(text, from) {
  if (text.length - from <= MOST) return [text.length, true];
  const window = text.slice(from + LEAST, from + MOST);
  for (const ending of endings) {
    const found = window.match(ending);
    if (found) return [from + LEAST + found.index + found[0].length, ending === endings[0]];
  }
  const next = text.slice(from + MOST, from + FAR).search(/[\s。！？]/), to = next < 0 ? Math.min(from + FAR, text.length) : from + MOST + next + 1;
  return [to - (/[\ud800-\udbff]/.test(text[to - 1]) ? 1 : 0), to === text.length];
}
function countPart(text) {
  const list = words(text);
  return { characters: countCharacters(text), words: list.length, letters: countCharacters(list.join('')), unique: [...new Set(list.map(word => word.toLowerCase()))] };
}
// Returns count(text), a generator that pauses after each part and returns the numbers of the whole text.
export function createTextCounter() {
  let known = new Map();
  return function* count(text) {
    function* once(key, work) {
      let result = parts.get(key) ?? known.get(key);
      if (result === undefined) { result = work(); yield; }
      parts.set(key, result);
      if (parts.size % 50 === 0) yield;
      return result;
    }
    // `ends` are the ends of the parts between two blank lines.
    function* sentencesIn(start, ends) {
      const flat = unwrap(text.slice(start, ends.at(-1)));
      let from = 0, sentences = 0;
      for (const end of ends) {
        const to = end - start, first = Math.max(0, from - NEAR), near = flat.slice(first, to + NEAR), least = from - first, most = to - first;
        sentences += yield* once(`${least} ${most} ${near}`, () => sentenceRanges(near, near).filter(({ end }) => end > least && end <= most).length);
        from = to;
      }
      return sentences;
    }
    const parts = new Map(), unique = new Set();
    const sum = { characters: 0, words: 0, letters: 0, sentences: 0, paragraphs: 0, lines: 0, unique: 0, longest: 0 };
    let done = false;
    try {
      for (let from = 0, start = 0, ends = [], to, closed; from < text.length; from = to) {
        [to, closed] = partEnd(text, from);
        // The copy keeps the words in the result from holding on to the whole text.
        const part = ' ' + text.slice(from, to), result = yield* once(part, () => countPart(part.slice(1)));
        for (const name of ['characters', 'words', 'letters']) sum[name] += result[name];
        for (const word of result.unique) unique.add(word);
        ends.push(to);
        if (closed) { sum.sentences += yield* sentencesIn(start, ends); start = to; ends = []; }
      }
      sum.unique = unique.size;
      yield;
      const body = text.trim();
      if (body) sum.paragraphs = 1;
      for (const _ of body.matchAll(/\n\s*\n/g)) sum.paragraphs++;
      yield;
      let longest = '';
      if (text) for (let from = 0; from <= text.length;) {
        const end = text.indexOf('\n', from), to = end < 0 ? text.length : end;
        if (to - from > longest.length) longest = text.slice(from, to);
        from = to + 1;
        if (++sum.lines % 100000 === 0) yield;
      }
      sum.longest = countCharacters(longest);
      done = true;
      return sum;
    } finally {
      if (done) known = parts; else parts.forEach((result, part) => known.set(part, result));
    }
  };
}

// The Markdown headings written with #, as { index, level, text }. Lines in code blocks and comments are not headings.
const marked = /(?: {0,3}(#{1,6})[ \t]+(\S.*)|([ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*)(`{3,}(?=[^`\n]*$)|~{3,})(.*)| {0,3}<!--.*)$/my;
const inList = (text, index, width) => {
  const lines = text.slice(Math.max(0, index - 4000), index).split('\n').slice(0, -1);
  const above = lines.reverse().find(line => line.trim() && line.search(/\S/) < width);
  return /^\s*(?:[-*+]|\d{1,9}[.)])\s/.test(above || '');
};
export function outline(text, most = 200) {
  const found = [];
  let fence = null;
  for (let from = 0, next; from < text.length && found.length < most; from = next) {
    next = text.indexOf('\n', from) + 1 || text.length;
    // Most lines of a long text begin with a letter.
    if (!' \t>-*+0123456789#`~<'.includes(text[from])) continue;
    marked.lastIndex = from;
    const match = marked.exec(text);
    if (!match) continue;
    const [line, signs, title, lead, mark, rest] = match;
    if (mark) {
      if (fence) { if (mark[0] === fence[0] && mark.length >= fence.length && !rest.trim()) fence = null; continue; }
      // Four spaces in front make a code block of their own, except inside a list.
      const width = lead.match(/^[ \t]*/)[0].replaceAll('\t', '    ').length;
      if (width < 4 || inList(text, from, width)) fence = mark;
    } else if (fence) continue;
    else if (signs) {
      const label = title.replace(/(?:^|[ \t]+)#+[ \t]*$/, '').trim();
      if (label) found.push({ index: from, level: signs.length, text: label });
    } else {
      const end = text.indexOf('-->', from + line.indexOf('<!--') + 4);
      if (end < 0) break;
      if (end >= next) next = text.indexOf('\n', end) + 1 || text.length;
    }
  }
  return found;
}
