// Numbers and headings of a long text that is being edited. No page access.
import { countCharacters, sentenceRanges, unwrap, words } from './words.js';

// A long text is counted in parts, so that typing goes on meanwhile and only changed parts are counted again. Parts end
// at a blank line if possible, then behind a sentence, a line or a word.
// Sentences go on across the end of a part, except at a blank line. So the text between two blank lines is looked at as a
// whole, and each part counts the sentences that end in it, with NEAR characters or more on both sides to judge its first and last one.
// Without any of these in reach, as in a long run of letters and digits, a part goes on to the next one, up to FAR characters.
// A longer run is cut, and the pieces of the word on both sides of the cut are counted as one.
const LEAST = 4000, MOST = 12000, NEAR = 600, FAR = 200000;
const endings = [/\n[^\S\n]*\n(?:[^\S\n]*\n)*/, /[.!?…。！？]["'”’»)\]」』]*[^\S\n]*\n/, /\n/, /[.!?…]["'”’»)\]]*[^\S\n]+(?=[^\p{Ll}])|[。！？][」』”’）]*/u, /\s/];
// Returns the end of the part, whether no sentence can go on behind it, and whether it cuts a word.
function partEnd(text, from) {
  if (text.length - from <= MOST) return [text.length, true];
  const window = text.slice(from + LEAST, from + MOST);
  for (const ending of endings) {
    const found = window.match(ending);
    if (found) return [from + LEAST + found.index + found[0].length, ending === endings[0]];
  }
  const next = text.slice(from + MOST, from + FAR).search(/[\s。！？]/), to = next < 0 ? Math.min(from + FAR, text.length) : from + MOST + next + 1;
  return [to - (/[\ud800-\udbff]/.test(text[to - 1]) ? 1 : 0), to === text.length, next < 0 && to < text.length];
}
// How many fewer there are of something when the text on both sides of a cut is looked at as a whole.
const joined = (text, at, size) => size(text.slice(Math.max(0, at - 100), at)) + size(text.slice(at, at + 100)) - size(text.slice(Math.max(0, at - 100), at + 100));
// Sentences are judged by the text near their end, but not by the length of a run of blanks, full stops, dashes or letters.
// The middle of a run that NEAR may not reach across is left out. Returns the text and a function that gives the new place
// of a place in the old one.
const inToken = /[^\s.!?…。！？।॥؟۔"]/;
function condense(text) {
  const cuts = [];
  const cut = (from, to, step) => { const length = Math.floor((to - from - 200) / step) * step; if (to - from > NEAR / 2) cuts.push({ from: from + 100, to: from + 100 + length }); return to; };
  for (let at = 0; at < text.length; at += NEAR / 4) {
    let from = at, to = at;
    if (inToken.test(text[at])) {
      while (from > 0 && inToken.test(text[from - 1])) from--;
      while (to < text.length && inToken.test(text[to])) to++;
      at = Math.max(at, cut(from, to, 1));
      continue;
    }
    // The same few signs again and again, such as ". . . ", also with digits when no sentence ends among them, as in "1) 1) ".
    // Quotes are left out in pairs.
    const step = [1, 2, 3, 4, 5, 6].find(step => { for (let i = at; i < at + 40; i++) if (text[i] === undefined || text[i] !== text[i + step]) return false; return true; });
    if (!step || /\p{L}|\p{N}(?=[^]*[.!?…。！？।॥؟۔])|[.!?…。！？।॥؟۔](?=[^]*\p{N})/u.test(text.slice(at, at + step))) continue;
    while (from > 0 && text[from - 1] === text[from - 1 + step]) from--;
    while (text[to + step] !== undefined && text[to] === text[to + step]) to++;
    at = Math.max(at, cut(from, to + step, step * 2));
  }
  if (!cuts.length) return [text, at => at];
  let short = '', done = 0;
  for (const { from, to } of cuts) { short += text.slice(done, from); done = to; }
  return [short + text.slice(done), at => { let gone = 0; for (const { from, to } of cuts) if (at > from) gone += Math.min(at, to) - from; return at - gone; }];
}
function countPart(text) {
  const list = words(text), small = list.map(word => word.toLowerCase());
  return { characters: countCharacters(text), words: list.length, letters: countCharacters(list.join('')), first: small[0], last: small.at(-1), unique: [...new Set(small.slice(1, -1))] };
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
      const [flat, place] = condense(unwrap(text.slice(start, ends.at(-1))));
      // Where a sentence ends can depend on where it began, as in "1. 2. 3. 4. ". So each part is read from the beginning of a
      // sentence that the part before it has found, unless that is far away.
      let from = 0, first = 0, sentences = 0;
      for (const end of ends) {
        const to = place(end - start), near = flat.slice(first, to + NEAR), least = from - first, most = to - first;
        const [found, next] = yield* once(`${least} ${most} ${near}`, () => {
          const ranges = sentenceRanges(near, near), begun = ranges.findLast(({ start }) => start <= most - NEAR / 2)?.start ?? 0;
          return [ranges.filter(({ end }) => end > least && end <= most).length, most - begun <= LEAST ? begun : most - NEAR];
        });
        sentences += found;
        from = to;
        first += next;
      }
      return sentences;
    }
    const parts = new Map(), unique = new Set();
    const sum = { characters: 0, words: 0, letters: 0, sentences: 0, paragraphs: 0, lines: 0, unique: 0, longest: 0 };
    // `open` is the last word so far, which a part behind a cut may go on with.
    let done = false, open;
    try {
      for (let from = 0, start = 0, ends = [], to, closed, cuts = false, cutBefore; from < text.length; from = to) {
        cutBefore = cuts;
        [to, closed, cuts] = partEnd(text, from);
        // The copy keeps the words in the result from holding on to the whole text.
        const part = ' ' + text.slice(from, to), result = yield* once(part, () => countPart(part.slice(1)));
        for (const name of ['characters', 'words', 'letters']) sum[name] += result[name];
        const goesOn = cutBefore ? joined(text, from, part => words(part).length) : 0;
        sum.words -= goesOn;
        if (cutBefore) { sum.characters -= joined(text, from, countCharacters); sum.letters -= joined(text, from, part => countCharacters(words(part).join(''))); }
        if (result.words) {
          const first = goesOn ? open + result.first : result.first;
          if (open !== undefined && !goesOn) unique.add(open);
          if (result.words > 1) unique.add(first);
          for (const word of result.unique) unique.add(word);
          open = result.words > 1 ? result.last : first;
        }
        ends.push(to);
        if (closed) { sum.sentences += yield* sentencesIn(start, ends); start = to; ends = []; }
      }
      if (open !== undefined) unique.add(open);
      sum.unique = unique.size;
      yield;
      const body = text.trim();
      if (body) sum.paragraphs = 1;
      for (const _ of body.matchAll(/\n\s*\n/g)) sum.paragraphs++;
      yield;
      let longest = '';
      // A line break at the end closes the last line, as for Line Counter and wc -l, and begins no further one.
      for (let from = 0; from < text.length;) {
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
// `from` is where the document begins behind its settings, see splitFrontmatter().
const marked = /(?: {0,3}(#{1,6})[ \t]+(\S.*)|([ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*)(`{3,}(?=[^`\n]*$)|~{3,})(.*)| {0,3}<!--.*)$/my;
const inList = (text, start, index, width) => {
  const lines = text.slice(Math.max(start, index - 4000), index).split('\n').slice(0, -1);
  const above = lines.reverse().find(line => line.trim() && line.search(/\S/) < width);
  return /^\s*(?:[-*+]|\d{1,9}[.)])\s/.test(above || '');
};
export function outline(text, { from: start = 0, most = 200 } = {}) {
  const found = [];
  let fence = null;
  for (let from = start, next; from < text.length && found.length < most; from = next) {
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
      if (width < 4 || inList(text, start, from, width)) fence = mark;
    } else if (fence) continue;
    else if (signs) {
      const label = title.replace(/(?:^|(?<![ \t])[ \t]+)#+[ \t]*$/, '').trim();
      if (label) found.push({ index: from, level: signs.length, text: label });
    } else {
      const end = text.indexOf('-->', from + line.indexOf('<!--') + 4);
      if (end < 0) break;
      if (end >= next) next = text.indexOf('\n', end) + 1 || text.length;
    }
  }
  return found;
}
