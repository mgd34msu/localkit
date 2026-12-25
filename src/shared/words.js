// Words, sentences, visible characters, slugs and file names for text in any script.
// Built on Intl.Segmenter, with a simpler fallback for browsers that lack it. No page access.
import { once } from './once.js';

const segmenters = {};
function segments(text, granularity) {
  if (typeof Intl === 'undefined' || !Intl.Segmenter) return null;
  return (segmenters[granularity] ??= new Intl.Segmenter('en', { granularity })).segment(text);
}

// Scripts written without spaces between words, or, for Korean, with endings attached to foreign words.
export const UNSPACED = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}ー';
const LETTER = '[\\p{L}\\p{N}\\p{M}]';
// A letter or digit with its marks. Zero-width joiners stay inside Persian and Indic words.
const PLAIN_WORD = `[\\p{L}\\p{N}]${LETTER}*(?:[\\u200c\\u200d]${LETTER}+)*`;

// ---- Visible characters ----

// Characters as people see them: a joined emoji, a flag or a letter with its accents is one item.
export function characters(text) {
  const found = segments(text, 'grapheme');
  return found ? Array.from(found, part => part.segment) : text.match(/\P{M}(?:\p{M}|\u200d\P{M})*|\p{M}+/gu) || [];
}
export function countCharacters(text) {
  if (!/[^\t\n\x20-\u02ff]/.test(text)) return text.length;
  const found = segments(text, 'grapheme');
  if (!found) return characters(text).length;
  let count = 0;
  for (const _ of found) count++;
  return count;
}

// How many columns a text takes in a fixed-width font: two for Chinese, Japanese, Korean and emoji, none for
// marks and invisible characters that sit on the character before them.
const wideEmoji = /^(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\ufe0f|\p{Regional_Indicator}{2}|[#*0-9]\ufe0f\u20e3)/u;
const wide = /[\u1100-\u115f\u2329\u232a\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4dc0-\u4dff\u4e00-\u9fff\ua000-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{16fe0}-\u{16fe4}\u{17000}-\u{18cff}\u{1aff0}-\u{1b2ff}\u{1f200}-\u{1f2ff}\u{20000}-\u{2fffd}\u{30000}-\u{3fffd}]/u;
const noWidth = /[\p{Mn}\p{Me}\p{Cf}\p{Cc}\u1160-\u11ff]/u;
export function displayWidth(text) {
  if (/^[\x20-\x7e]*$/.test(text)) return text.length;
  let width = 0;
  // Only emoji are made of several signs that show as one, so only they need the slower split.
  for (const part of /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(text) ? characters(text) : [text]) {
    if (wideEmoji.test(part)) { width += 2; continue; }
    for (const char of part) if (!noWidth.test(char)) width += wide.test(char) ? 2 : 1;
  }
  return width;
}

// ---- Words ----

// A hyphen joins the words on both sides into one, as in state-of-the-art, 24-hour and 2024-03-07, also with an apostrophe
// beside it, as in rock-'n'-roll and jack-o'-lantern. A dash does not.
const HYPHEN = '[-\u2010\u2011]', APOSTROPHE = "['’‘]", HYPHENATED = `(?![${UNSPACED}])${LETTER}`;
const plainWords = once(() => new RegExp(`${PLAIN_WORD}(?:(?:['’]|(?<=${HYPHENATED})${APOSTROPHE}?${HYPHEN}${APOSTROPHE}?(?=${HYPHENATED}))${PLAIN_WORD})*`, 'gu'));
// Browsers disagree about full stops and colons between letters. Here i.e, U.S.A and example.com are one word each and
// "key:value" is two, everywhere.
const DOTTABLE = `(?![${UNSPACED}])[\\p{L}\\p{M}]`;
const beforeDot = once(() => new RegExp(`${DOTTABLE}$`, 'u')), afterDot = once(() => new RegExp(`^${DOTTABLE}`, 'u'));
const hyphenJoint = once(() => new RegExp(`^(?:(?:\\.|${APOSTROPHE})?${HYPHEN})?${APOSTROPHE}?$`)), beforeHyphen = once(() => new RegExp(`${HYPHENATED}$`, 'u')), afterHyphen = once(() => new RegExp(`^${HYPHENATED}`, 'u'));
const loneApostrophe = once(() => new RegExp(`^${APOSTROPHE}$`));
// Whether a part that Intl.Segmenter found is a word. Firefox says no for the last word of a text in Chinese, Japanese, Thai or
// Burmese and for some Hindi words. The four signs left out repeat or change the character before them.
const lettered = /(?![々〻ﾞﾟ])[\p{L}\p{Nd}]/u;
export const isWordPart = part => part.isWordLike || lettered.test(part.segment);
function eachWord(text, add) {
  text = text.normalize('NFC').replace(/(?<=\p{L}):(?=\p{L})/gu, ' ');
  const found = segments(text, 'word');
  if (!found) { for (const word of text.match(plainWords()) || []) add(word); return; }
  // `joint` is the full stop or the hyphen behind the word so far, or a hyphen with a full stop or apostrophes beside it, as in
  // U.S.-based and rock-'n'-roll, and `last` the end of that word.
  let current = '', last = '', joint = '';
  for (const part of found) {
    const { segment, index } = part;
    if (segment === '.' && current && !joint && beforeDot().test(last)) { joint = '.'; continue; }
    if (current && hyphenJoint().test(joint + segment) && (joint || beforeHyphen().test(last))) { joint += segment; continue; }
    // Signs such as ½ or ② are not words for Intl.Segmenter. They count when they stand alone.
    const isWord = isWordPart(part) || /^[\p{No}\p{Nl}]/u.test(segment) && !/\S/.test((text[index - 1] ?? '') + (text[index + segment.length] ?? ''));
    if (isWord && joint && !loneApostrophe().test(joint) && (joint === '.' ? afterDot : afterHyphen)().test(segment)) current += joint + segment;
    else {
      if (current) add(current);
      current = isWord ? segment : '';
    }
    last = segment;
    joint = '';
  }
  if (current) add(current);
}
export function words(text) {
  const result = [];
  eachWord(text, word => result.push(word));
  return result;
}
export function countWords(text) {
  let count = 0;
  eachWord(text, () => count++);
  return count;
}
// Minutes that reading so many words takes, for every tool that names a reading time
export const READING_RATE = 230;
export const readingMinutes = count => Math.ceil(count / READING_RATE);
// Long enough to be a useful keyword: three letters in alphabets such as Latin, two in other scripts.
export function isKeyword(word) {
  if (/^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Nd}\p{M}\p{P}]+$/u.test(word)) return word.length > 2 && (/\p{L}/u.test(word) || /^\p{Nd}+$/u.test(word));
  return /\p{L}/u.test(word) && characters(word).length > 1;
}

// ---- Sentences ----

const set = text => new Set(text.split(' '));
// Always followed by the rest of their sentence.
const leading = set('mr mrs ms mx dr prof messrs mme mlle rev hon gen col capt cpt lt sgt cmdr maj adm gov sen rep pres supt vs cf viz e.g i.e z.b d.h u.a fr hr');
// Abbreviations only in front of a number: "No. 5", "Fig. 2", "Jan. 5".
const beforeNumber = set('no nos nr fig figs vol vols p pp ch sec art eq ref bd abs ver v tel ext max min approx ca est jan feb mar apr jun jul aug sep sept oct nov dec');
// May also end a sentence. The next word decides.
const either = set('st ste mt ft jr sr');
const others = set('etc inc ltd co corp dept ave blvd rd misc incl excl resp al bros');
const starters = set('the a an it he she we they you i this that these those there here then in on at by for from to of and but or so if when while after before as although however also my your his her our their its what who why how where which yes not now today yesterday each every some many most all both one once since until with without please let is are was were do does did can will');
const dotted = /^(?:\p{L}{1,3}\.)+\p{L}{1,3}$/u;

// The word in front of a full stop that ends `text`, or nothing if it ends otherwise.
const wordBeforeStop = text => text.trimEnd().match(/(?:^|[\s("'“‘«[])([^\s("'“‘«[]+)\.$/u)?.[1];
// `before` holds the last characters of the sentence so far, `head` its first ones.
function continues(before, after, head) {
  const next = after.slice(0, 60).match(/^[\s"'“‘«([]*([\p{L}\p{M}\p{N}'’]+)/u)?.[1] ?? '';
  // "Really?" she asked.
  if (/[!?…][)"'”’»\]]+\s*$/u.test(before)) return /^\p{Ll}/u.test(next);
  const stop = wordBeforeStop(before);
  if (!stop) return false;
  const lower = stop.toLowerCase();
  // List numbers: "1. Open the box"
  if (/^\s*[(\[]?(?:\d{1,3}|\p{L})\.\s*$/u.test(head)) return true;
  if (leading.has(lower)) return true;
  if (beforeNumber.has(lower) && /^\p{N}/u.test(next)) return true;
  if (/^\p{Lu}$/u.test(stop) || dotted.test(stop) || either.has(lower)) return !starters.has(next.toLowerCase());
  return false;
}
// "it works. now try" is two sentences although the second one starts with a small letter.
function endsBeforeSmallLetter(text) {
  const stop = wordBeforeStop(text);
  if (!stop) return false;
  const lower = stop.toLowerCase();
  if (/^\d+$/.test(stop)) return stop.length > 2;
  return [...stop].length > 1 && !dotted.test(stop) && ![leading, beforeNumber, either, others].some(list => list.has(lower));
}

// Turns the line breaks inside wrapped paragraphs into spaces, at the same length. A break counts as wrapping when the
// next line goes on in small letters, or when its first word had no room left on the line above.
export function unwrap(text) {
  if (!/[\r\n]/.test(text)) return text;
  const parts = text.split(/(\r\n?|\n)/);
  let result = '';
  for (let start = 0; start < parts.length;) {
    let end = start;
    while (end + 2 < parts.length && parts[end].trim() && parts[end + 2].trim()) end += 2;
    let widest = 0;
    for (let i = start; i <= end; i += 2) widest = Math.max(widest, parts[i].length);
    for (let i = start; i <= end; i += 2) {
      const next = i < end ? parts[i + 2] : '';
      const first = next.match(/^\s*(\S+)/)?.[1] ?? '';
      const full = widest >= 40 && parts[i].trimEnd().length + 1 + first.length > widest;
      const block = /^\s*(?:[-*+•·>|#]|(?:\d{1,3}|\p{L})[.)]\s|[^\p{L}\p{N}]?\d{2,4}[-/:.]\d)/u.test(next) || /^\s*#/.test(parts[i]);
      const joins = i < end && !block && (/^\s*\p{Ll}/u.test(next) || full);
      result += parts[i] + (joins ? ' '.repeat(parts[i + 1].length) : parts[i + 1] ?? '');
    }
    start = end + 2;
  }
  return result;
}
const openingMarks = /(?<=[.!?…。！？]["'”’»\p{Pe}]*)[\p{Ps}\p{Pi}]+$/u;
// The full stop of a word such as .NET, left behind the end of the sentence in front of it.
const leadingDot = /(?<=[.!?…]["'”’»\p{Pe}]{0,3}[ \t\u00a0])\.$/u;
function sentencePieces(text) {
  const found = segments(text, 'sentence');
  if (found) {
    // Intl.Segmenter leaves an opening bracket or quote directly behind the full stop in the first sentence. It belongs to the next one.
    const pieces = [];
    let marks = '', quoted = false;
    const all = Array.from(found, part => part.segment);
    for (const [index, segment] of all.entries()) {
      const piece = marks + segment;
      for (const char of segment) if (char === '"') quoted = !quoted; else if (char === '\n') quoted = false;
      // In German text “ closes a quote that began with „. The sign " opens and closes in turn.
      const closed = piece.endsWith('“') && piece.lastIndexOf('„') > piece.lastIndexOf('“', piece.length - 2);
      marks = closed ? '' : piece.slice(-40).match(quoted ? /(?<=[.!?…。！？])"$/ : openingMarks)?.[0] ?? (/^\p{L}/u.test(all[index + 1] ?? '') ? piece.slice(-10).match(leadingDot)?.[0] : '') ?? '';
      pieces.push(piece.slice(0, piece.length - marks.length));
    }
    if (marks) pieces.push(marks);
    return pieces;
  }
  return text.split(/(?<=[.!?…][)"'”’»\]]*\s+)(?!\s|\p{Ll})|(?<=[。！？][」』”’）]*)(?![」』”’）])|(?<=[।॥؟۔]\s*)(?!\s)|(?<=\n)/u);
}
// Intl.Segmenter ends a sentence after every "?" and "!". Without a space behind it, as in "watch?v=1" or "a!=b", the
// text goes on, unless a capital letter shows that only the space is missing.
const spacedLetter = once(() => new RegExp(`^(?![${UNSPACED}])`, 'u')), unspacedEnd = once(() => new RegExp(`[${UNSPACED}][!?.…"'”’»)\\]]+$`, 'u'));
// A full stop directly in front of a letter begins a word when a space stands before it: .NET, .PDF, !important.
const wordStart = once(() => new RegExp(`(?:^|[\\s/,;:=\\p{Ps}\\p{Pi}-])["'\`]?[.!?]$|[${UNSPACED}]\\.$`, 'u'));
// A full stop behind a number stands inside "Section 3.A" and "Version 2.Beta", a "!" inside "x!Y".
const inWord = (before, after) => (/\p{N}\.$/u.test(before) && /^\p{L}/u.test(after) || /(?<![\p{L}\p{N}])\p{L}[!?]$/u.test(before) && /^\p{L}(?![\p{L}\p{N}])/u.test(after)) && spacedLetter().test(after);
const goesOn = (before, after) => inWord(before, after) || wordStart().test(before) && /^[\p{L}\p{N}]/u.test(after) && spacedLetter().test(after) || /[!?.…]["'”’»)\]]*$/.test(before) && !unspacedEnd().test(before) && spacedLetter().test(after) && !/^["'\p{Ps}\p{Pi}]*\p{Lu}/u.test(after);
// Footnote marks behind a full stop, as in "The sky is blue.[1] It is wide.", belong to the sentence in front of them.
const footnotes = /(?=\[|[¹²³⁰⁴-⁹]| \[)(?<=[\p{L}\p{M}\p{N}\p{Pe}%"'”’»][.!?…。！？]+["'”’»)」』）]*)(?:(?:\[(?:[1-9]\d{0,2}(?:[,–-] ?\d{1,3})*|\p{L}|(?:note|nb|n|lower-alpha) ?\d{1,3}|citation needed)\])+|[¹²³⁰⁴-⁹]+(?![\p{L}\p{N}])| (?:\[[1-9]\d{0,2}\])+(?=\s*(?:[\r\n]|$)))/giu;
// Positions of the sentences in a text, without the spaces around them. A part of a longer text is passed as the second
// argument, cut from what unwrap() made of the whole text.
export function sentenceRanges(text, unwrapped = unwrap(text)) {
  const notes = [];
  const flat = unwrapped.replace(footnotes, (found, index) => { notes.push({ start: index, end: index + found.length }); return ' '.repeat(found.length); });
  const ranges = [], links = Array.from(unwrapped.matchAll(addresses), match => ({ from: match.index, to: match.index + match[0].length }));
  let start = 0, position = 0, link = 0;
  const tail = end => flat.slice(Math.max(start, end - 40), end);
  const close = () => {
    const body = flat.slice(start, position), trimmed = body.trim();
    if (/[\p{L}\p{N}]/u.test(trimmed)) { const from = start + body.indexOf(trimmed); ranges.push({ start: from, end: from + trimmed.length }); }
    start = position;
  };
  for (const piece of sentencePieces(flat)) {
    if (position > start) {
      const before = tail(position);
      while (links[link]?.to <= position) link++;
      const joined = links[link]?.from < position || goesOn(before, piece);
      if (!joined && (/[\r\n\u2028\u2029](?<![\r\n\u2028\u2029]\s*?[\r\n\u2028\u2029])\s*$/.test(before) || !continues(before, piece, flat.slice(start, Math.min(position, start + 12))))) close();
    }
    const base = position;
    for (const match of piece.matchAll(/(?<=[\p{L}\p{M}\p{N}])\.\s+(?=\p{Ll})/gu)) {
      if (!endsBeforeSmallLetter(tail(base + match.index + 1))) continue;
      position = base + match.index + match[0].length;
      close();
    }
    position = base + piece.length;
  }
  close();
  let range = -1;
  for (const note of notes) {
    while (ranges[range + 1]?.start <= note.start) range++;
    if (range >= 0) ranges[range].end = Math.max(ranges[range].end, note.end);
  }
  return ranges;
}
export const sentences = text => sentenceRanges(text).map(({ start, end }) => text.slice(start, end));

// ---- Upper and lower case ----

export function capitalize(text) {
  const [first = ''] = text;
  // Georgian has no capital letters at the start of a word.
  if (/\p{Script=Georgian}/u.test(first)) return text;
  // ﬁ and ß become two letters, of which only the first is a capital.
  const [capital = '', ...others] = first.toLocaleUpperCase();
  return capital + others.join('').toLocaleLowerCase() + text.slice(first.length);
}
const addresses = /(?:https?:\/\/|www\.)[^\s<>"\u3001\u3002\u3008-\u3011\uff01\uff08\uff09\uff0c\uff1b\uff1f]+|(?<![^\s<>"@])[^\s<>"@]+@[^\s<>"@.]+\.[^\s<>"@]+/giu;
function outsideAddresses(text, change) {
  let result = '', last = 0;
  for (const match of text.matchAll(addresses)) {
    // The path of a web address may depend on capital letters, the rest does not.
    result += change(text.slice(last, match.index)) + match[0].replace(/^(?:https?:\/\/)?[^/?#]+/i, host => host.toLowerCase());
    last = match.index + match[0].length;
  }
  return result + change(text.slice(last));
}
const titleWords = once(() => new RegExp(`${PLAIN_WORD}(?:(?:['’]|\\.(?=\\p{L}{2}))${PLAIN_WORD})*`, 'gu'));
// Capital first letter in every word: "Don't", "O'Neil", "3rd". Web and mail addresses get small letters.
export function titleCase(text) {
  return outsideAddresses(text, part => part.toLocaleLowerCase().replace(titleWords(), found => {
    const name = found.match(/^([odl]['’])(\p{L}{3}.*)$/su);
    return name && !/^o['’]clock$/.test(found) ? capitalize(name[1]) + capitalize(name[2]) : capitalize(found);
  }));
}
// The sentence in "1. first step" and "a) first step" starts behind the mark. The letter of "A)" and "a)" stays as it is.
const listMark = /^(?:\d{1,3}(?:\.\d{1,3})*|\p{L}\p{M}*)[.)]\s+/u;
function capitalizeStart(text, lower) {
  let start = '';
  for (let mark; (mark = text.match(listMark)?.[0]); text = text.slice(mark.length)) start += mark.includes(')') ? mark : capitalize(mark);
  return start + capitalize(lower(text));
}
const loneI = /(?<![\p{L}\p{M}\p{N}])I(?![\p{L}\p{M}\p{N}]|\.\p{L})/u;
// Small letters with a capital at the start of each sentence. The word "I" stays, unless the whole text is in capitals.
export function sentenceCase(text) {
  const mixed = /\p{Ll}/u.test(text);
  const small = value => value.toLocaleLowerCase();
  const lower = part => outsideAddresses(part, value => mixed ? value.split(loneI).map(small).join('I') : small(value));
  let result = '', last = 0;
  for (const { start, end } of sentenceRanges(text)) {
    const body = text.slice(start, end);
    const at = body.search(/[\p{L}\p{N}]/u);
    const startsWithAddress = body.search(addresses) >= 0 && body.search(addresses) <= at;
    result += lower(text.slice(last, start)) + (startsWithAddress || /(?:^|\s)\.$/.test(body.slice(0, at)) ? lower(body) : body.slice(0, at) + capitalizeStart(body.slice(at), lower));
    last = end;
  }
  return result + lower(text.slice(last));
}

// ---- Names and slugs ----

// Removes accents from Latin and Greek letters only. Marks in other scripts are part of the letter.
export const stripAccents = text => text.normalize('NFD').replace(/([\p{Script=Latin}\p{Script=Greek}])\p{M}+/gu, '$1').normalize('NFC');

const nameWords = once(() => new RegExp(PLAIN_WORD, 'gu'));
const contraction = /(?<=\p{L})['’](?=(?:s|t|d|m|ll|re|ve)(?![\p{L}\p{M}\p{N}]))/giu;
const separateWords = text => text.replace(/[\ufe00-\ufe0f\u20e3]/g, '').replace(contraction, '').match(nameWords()) || [];
// The words of a phrase or an identifier: "XMLHttpRequest don't" gives XML, Http, Request, dont.
export function nameParts(text) {
  return separateWords(text.normalize('NFC').replace(/([\p{Ll}\p{N}]\p{M}*)(?=\p{Lu})/gu, '$1 ').replace(/(\p{Lu})(?=\p{Lu}\p{Ll})/gu, '$1 '));
}
// Letters and digits of any script joined with hyphens, for links, anchors and export names.
export function slug(text, { separator = '-', accents = false, max = Infinity, fallback = '' } = {}) {
  text = text.normalize('NFKC');
  const parts = separateWords((accents ? text : stripAccents(text)).toLowerCase());
  let result = parts.join(separator);
  if (countCharacters(result) > max) {
    // Shorten between words, or inside the first word if that alone is too long.
    result = '';
    for (const part of parts) {
      const next = result ? result + separator + part : part;
      if (countCharacters(next) > max) { result ||= characters(part).slice(0, max).join(''); break; }
      result = next;
    }
  }
  return result.normalize('NFC') || fallback;
}
// A name that Windows, macOS, Linux and Android accept, in its own script and with its extension.
export function fileName(name, { fallback = 'file', maxBytes = 200 } = {}) {
  const bytes = value => new TextEncoder().encode(value).length;
  let clean = name.normalize('NFC')
    .replace(/[\p{Cc}\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/gu, ' ')
    .replace(/\s+/g, ' ').replace(/ ?[\\/:*?"<>|]+ ?/g, '-')
    // The looks behind keep long runs of dots and hyphens from being tried once from every position.
    .replace(/^[-\s]+|(?<![-.\s])[-.\s]+$/g, '').replace(/(?<![-\s])[-\s]+(\.[^.\s]+)$/, '$1');
  if (!/[^.\s-]/.test(clean)) return fallback;
  if (/^(?:con|prn|aux|nul|com[\d¹²³]|lpt[\d¹²³]|conin\$|conout\$)(?:\.|$)/i.test(clean)) clean = '_' + clean;
  if (bytes(clean) <= maxBytes) return clean;
  const extension = clean.match(/[^.]\.([\p{L}\p{N}]{1,10})$/u) ? clean.slice(clean.lastIndexOf('.')) : '';
  const body = clean.slice(0, clean.length - extension.length);
  const shorten = parts => {
    let short = '', size = bytes(extension);
    for (const part of parts) {
      size += bytes(part);
      if (size > maxBytes) break;
      short += part;
    }
    return short.replace(/(?<![-.\s])[-.\s]+$/, '');
  };
  // A letter with hundreds of marks may be too long on its own.
  return (shorten(characters(body)) || shorten(body) || fallback) + extension;
}
