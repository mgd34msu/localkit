// How social networks and text messages count text, where hashtags are, and splitting a long post into a thread.
// No page access.
import { characters, countCharacters, UNSPACED } from './words.js';
import { findLinks } from './extract.js';

// ---- Links as X reads them ----

// Endings that make "example.com" a link without "http://". Two-letter country endings need a path, as in "bbc.de/news",
// unless the name has two dots or the ending is one that is used like a general one.
const GENERIC = 'com|net|org|edu|gov|mil|int|info|biz|name|pro|app|dev|xyz|online|site|shop|store|blog|tech|cloud|news|live|club|page|link|email|agency|world|today|design|studio|art|fun|social|space|website|wiki|zone|media|digital|software|solutions|systems|network|academy|company|center|life|guru|ninja|rocks|one|top';
const COUNTRY = 'ac|ad|ae|af|ag|ai|al|am|ao|aq|ar|as|at|au|aw|ax|az|ba|bb|bd|be|bf|bg|bh|bi|bj|bm|bn|bo|br|bs|bt|bw|by|bz|ca|cc|cd|cf|cg|ch|ci|ck|cl|cm|cn|co|cr|cu|cv|cw|cx|cy|cz|de|dj|dk|dm|do|dz|ec|ee|eg|er|es|et|eu|fi|fj|fk|fm|fo|fr|ga|gb|gd|ge|gf|gg|gh|gi|gl|gm|gn|gp|gq|gr|gt|gu|gw|gy|hk|hm|hn|hr|ht|hu|id|ie|il|im|in|io|iq|ir|is|it|je|jm|jo|jp|ke|kg|kh|ki|km|kn|kp|kr|kw|ky|kz|la|lb|lc|li|lk|lr|ls|lt|lu|lv|ly|ma|mc|md|me|mg|mh|mk|ml|mm|mn|mo|mp|mq|mr|ms|mt|mu|mv|mw|mx|my|mz|na|nc|ne|nf|ng|ni|nl|no|np|nr|nu|nz|om|pa|pe|pf|pg|ph|pk|pl|pm|pn|pr|ps|pt|pw|py|qa|re|ro|rs|ru|rw|sa|sb|sc|sd|se|sg|sh|si|sk|sl|sm|sn|so|sr|ss|st|su|sv|sx|sy|sz|tc|td|tf|tg|th|tj|tk|tl|tm|tn|to|tr|tt|tv|tw|tz|ua|ug|uk|us|uy|uz|va|vc|ve|vg|vi|vn|vu|wf|ws|ye|yt|za|zm|zw';
const bare = new RegExp(`(?<![a-z0-9@$#＃_.\\/-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:${GENERIC}|${COUNTRY})(?![a-z0-9_@-]|\\.[a-z0-9])(?::\\d+)?(?:\\/(?:[^\\s<>"${UNSPACED}]*[^\\s<>"'.,;:!?()\\[\\]${UNSPACED}])?)?`, 'giu');
const shortCountry = new RegExp(`^[a-z0-9-]+\\.(?!(?:ai|co|io|me|tv|ly|gg|sh)$)(?:${COUNTRY})$`, 'i');
// Chinese, Japanese and Thai text, with the punctuation that goes with it.
const WIDE = `${UNSPACED}\\u3000-\\u303f\\uff00-\\uffef`;
const unspaced = new RegExp(`[${WIDE}]`, 'u');
// An ending such as ".com" with such text directly behind it: "example.com再见".
const endingBeforeText = new RegExp(`\\.(?:[a-z]{2,}|xn--[a-z0-9-]+)(?::\\d+)?(?=[${WIDE}])(?![^/?#]*\\.[a-z]{2})`, 'iu');
// Where X ends a link. It reads no such text as part of an address, except in the name of a site: "https://例え.jp/x".
function linkEnd(link) {
  const host = link.match(/^https?:\/\/[^/?#]*/i)[0];
  if (unspaced.test(host)) {
    const glued = host.match(endingBeforeText);
    if (glued) return glued.index + glued[0].length;
    const mark = host.search(/[\u3000-\u303f\uff00-\uffef]/);
    if (mark >= 0) return mark;
    // A name without a dot is no site name.
    if (!host.includes('.')) return host.search(unspaced);
  }
  const end = link.slice(host.length).search(unspaced);
  return end < 0 ? link.length : host.length + end;
}

// The text with the links turned into spaces, at the same length.
function without(text, links) {
  let result = '', last = 0;
  for (const { index, text: link } of links) {
    result += text.slice(last, index) + ' '.repeat(link.length);
    last = index + link.length;
  }
  return result + text.slice(last);
}
// Positions of the links, in order.
export function findXLinks(text) {
  // Every link has a dot in it.
  if (!text.includes('.')) return [];
  const found = [];
  // X reads the post as it is written: a backslash ends a link, and stars at its end are no part of it. findLinks() reads
  // signs written as \u0026 or \/ and may keep such stars, so it gets other characters of one length in their place.
  const written = text.replace(/[\\*]/g, sign => sign === '*' ? '!' : '<');
  for (const { index, end } of findLinks(written)) { const link = text.slice(index, end); found.push({ index, text: link.slice(0, linkEnd(link)) }); }
  // Addresses without "http://", outside the links found so far.
  for (const { 0: link, index } of without(text, found).matchAll(bare)) if (!shortCountry.test(link)) found.push({ index, text: link });
  return found.sort((a, b) => a.index - b.index);
}

// ---- Length on X ----

// X counts every link as 23, every emoji as 2, the characters of these ranges as 1 and all others as 2.
const single = [[0, 4351], [8192, 8205], [8208, 8223], [8242, 8247]];
const emoji = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\ufe0f|[#*0-9]\ufe0f?\u20e3|\p{Regional_Indicator}|\p{Emoji_Modifier_Base}\p{Emoji_Modifier}/u;
const weightOf = part => { const code = part.codePointAt(0); return single.some(([from, to]) => code >= from && code <= to) ? 1 : 2; };
// Only these can be, or belong to, an emoji. Other text is counted character by character, which is much faster.
const maybeEmoji = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u;
function weigh(text) {
  let total = 0;
  if (!maybeEmoji.test(text)) { for (const part of text) total += weightOf(part); return total; }
  for (const character of characters(text)) {
    if (emoji.test(character)) total += 2;
    else for (const part of character) total += weightOf(part);
  }
  return total;
}
export function xLength(value) {
  const text = value.replace(/\r\n?/g, '\n').normalize('NFC');
  let total = 0, last = 0;
  for (const { index, text: link } of findXLinks(text)) {
    total += weigh(text.slice(last, index)) + 23;
    last = index + link.length;
  }
  return total + weigh(text.slice(last));
}

// ---- Text messages ----

// The GSM 03.38 alphabet. A message with any other character is sent as Unicode and holds far less.
const GSM = new Set('@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà');
// These take two places each.
const GSM_EXTENDED = new Set('\f^{}\\[~]|€');
export function smsInfo(value) {
  const text = value.replace(/\r\n?/g, '\n'), list = [...text];
  const gsm = list.every(character => GSM.has(character) || GSM_EXTENDED.has(character));
  const sizes = list.map(character => gsm ? (GSM_EXTENDED.has(character) ? 2 : 1) : character.length);
  const units = sizes.reduce((sum, size) => sum + size, 0);
  const limit = gsm ? 160 : 70, part = gsm ? 153 : 67;
  let parts = units ? 1 : 0;
  // A longer message is sent in parts, each with room for less. No two-place character is split between parts.
  if (units > limit) for (let i = 0, used = 0; i < sizes.length; i++) {
    if (used + sizes[i] > part) { parts++; used = 0; }
    used += sizes[i];
  }
  return { encoding: gsm ? 'GSM-7' : 'Unicode', units, limit, parts };
}

// ---- Limits ----

// What the networks allow, in characters.
export const LIMITS = {
  'X post': 280, 'Instagram caption': 2200, 'LinkedIn post': 3000, 'TikTok caption': 2200,
  'YouTube title': 100, 'YouTube description': 5000, 'SEO description': 160,
};
// How much of each limit a text uses, as [name, used, limit]. X has its own way of counting. The other limits are compared
// with the number of characters.
export function limitsUsed(text) {
  const used = [...text].length;
  return Object.entries(LIMITS).map(([name, limit]) => [name, name === 'X post' ? xLength(text) : used, limit]);
}

// ---- Hashtags ----

// A "#" in the middle of a word or an address is no hashtag. Chinese and Japanese put tags directly behind words.
const insideWord = `(?<!(?![${UNSPACED}\\ufe00-\\ufe0f\\u20e3])[\\p{L}\\p{M}\\p{N}_]|[#&/?=])`;
const tagBody = '[\\p{L}\\p{N}_][\\p{L}\\p{M}\\p{N}_]*(?:[\\u200c\\u200d][\\p{L}\\p{M}\\p{N}_]+)*';
const tagRun = new RegExp(`${insideWord}#+${tagBody}(?:#+${tagBody})*`, 'gu');
const oneTag = new RegExp(`#+(${tagBody})`, 'gu');
// Every hashtag as { index, length, text }. The place includes doubled "#" signs, the text has one.
export function findHashtags(text) {
  if (!text.includes('#')) return [];
  const found = [];
  for (const run of without(text, findXLinks(text)).matchAll(tagRun)) for (const tag of run[0].matchAll(oneTag)) found.push({ index: run.index + tag.index, length: tag[0].length, text: '#' + tag[1] });
  return found;
}

// ---- Threads ----

const unspacedWord = new RegExp(`[${UNSPACED}]`, 'u');
// Latin letters, digits and the signs between them, as in mail addresses, times, dates and "iPhone-15", with a sign in
// front as in ".NET" and "+81". Text written without spaces and its punctuation are none of these, but full-width letters
// and digits are, and so is a full-width colon or stroke between two digits.
const latin = `(?:(?![${WIDE}])[\\p{L}\\p{M}\\p{N}]|[０-９Ａ-Ｚａ-ｚ])`;
const latinRun = new RegExp(`(?:(?<![!-~])[+\\-./~\\\\])?(?!\\p{M})${latin}(?:(?:${latin}|[!-~’]|(?<=\\p{N})[：／．，－](?=\\p{N}))*${latin})?`, 'gu');
// Links, the hashtags that fit into a post and, beside text written without spaces, the runs of Latin text that fit, in
// order. Each is one piece that a post does not end inside.
function wholes(text, fits) {
  const marks = findXLinks(text);
  // "＃" begins a hashtag too, as Japanese keyboards write it.
  for (const { index, length } of findHashtags(text.replaceAll('＃', '#'))) {
    const tag = text.slice(index, index + length);
    if (fits(tag)) marks.push({ index, text: tag });
  }
  if (!unspacedWord.test(text)) return marks.sort((a, b) => a.index - b.index);
  const all = [...text.matchAll(latinRun)].map(({ 0: run, index }) => ({ index, text: run, run: true })).concat(marks).sort((a, b) => a.index - b.index);
  // Those that overlap become one piece if it fits. Otherwise the links and hashtags among them stay.
  const found = [];
  let from = 0, to = 0, group = [];
  const close = () => {
    if (!group.length) return;
    const whole = text.slice(from, to);
    if (fits(whole)) found.push({ index: from, text: whole });
    else for (const { index, text: mark, run } of group) if (!run) found.push({ index, text: mark });
  };
  for (const span of all) {
    if (span.index >= to) { close(); from = span.index; group = []; }
    group.push(span);
    to = Math.max(to, span.index + span.text.length);
  }
  close();
  return found;
}
// Whether this piece of punctuation stands in front of what it belongs to: a bracket, "#", "@" or a currency sign in front
// of a word, and a straight quotation mark that opens. Those open and close in turn; `quotes` holds the open ones.
function opens(mark, before, after, quotes) {
  if (/^[\p{Ps}\p{Pi}]+$/u.test(mark)) return true;
  if (/^[#＃@＠$£€¥￥]+$/.test(mark)) return !/\p{N}/u.test(before) && /^[\p{L}\p{N}]/u.test(after);
  if (!/^["'＂＇]$/.test(mark) || quotes.delete(mark)) return false;
  // At the end of a word it closes one, and behind a number it is an inch sign.
  if (!after || /\p{N}/u.test(before)) return false;
  quotes.add(mark);
  return true;
}
// The places where a post may end: at spaces and line breaks, and between the words of text written without spaces.
function pieces(text, fits) {
  const result = [];
  let segmenter;
  for (const [token] of text.matchAll(/\s+|\S+/g)) {
    if (!unspacedWord.test(token) || !Intl.Segmenter) { result.push(token); continue; }
    segmenter ??= new Intl.Segmenter('en', { granularity: 'word' });
    let opening = '', start = true, last = 0;
    const quotes = new Set();
    const add = piece => { result.push(opening + piece); opening = ''; start = false; };
    const divide = (from, to) => {
      for (const { segment, index, isWordLike: said } of segmenter.segment(token.slice(from, to))) {
        // Firefox calls the last word of a run no word. 々 alone repeats the sign before it.
        const isWordLike = said || /(?![々〻ﾞﾟ])[\p{L}\p{Nd}]/u.test(segment);
        // Punctuation stays with its word, so that no post begins with "。" or ends with "「".
        const at = from + index, end = at + segment.length;
        if (!isWordLike && opens(segment, token[at - 1] ?? '', token.slice(end, end + 2), quotes)) { opening += segment; continue; }
        if (!isWordLike && !opening && !start) result[result.length - 1] += segment;
        else add(segment);
      }
    };
    // A link, hashtag or run of Latin text is one piece, also when text touches it.
    for (const { index, text: whole } of wholes(token, fits)) {
      divide(last, index);
      add(whole);
      // Quotation marks inside it open and close too.
      for (let marks = whole.split('"').length - 1; marks > 0; marks--) quotes.delete('"') || quotes.add('"');
      last = index + whole.length;
    }
    divide(last, token.length);
    if (opening) result.push(opening);
  }
  return result;
}
// The same for lines of text on a picture: words, the spaces between them, and hashtags and links in one piece.
export const linePieces = text => pieces(text, () => true);
// The parts a run longer than a whole post can be cut into: single characters, and the pieces of wholes(), which stay whole
// if they fit.
function* parts(unit, fits) {
  let last = 0;
  for (const { index, text: whole } of wholes(unit, fits)) {
    if (!fits(whole)) continue;
    yield* characters(unit.slice(last, index));
    yield whole;
    last = index + whole.length;
  }
  yield* characters(unit.slice(last));
}
// Fills posts of at most `max`, keeping the spaces and line breaks inside each one.
function fill(units, max, measure, count, weighted) {
  const posts = [];
  let current = '', used = 0, gap = '';
  const finish = () => { if (current) posts.push(current); current = ''; used = 0; };
  // Text that touches other text can turn into a link or out of one, so from the first dot on the two are measured together.
  const touching = (unit, size) => {
    const next = current + unit;
    return weighted && next.includes('.') ? count(next) : used + size;
  };
  for (const unit of units) {
    if (/^\s/.test(unit)) { gap += unit; continue; }
    const size = measure(unit);
    if (current) {
      const total = gap ? used + measure(gap) + size : touching(unit, size);
      if (total <= max) { current += gap + unit; used = total; gap = ''; continue; }
    }
    gap = '';
    finish();
    if (size <= max) { current = unit; used = size; continue; }
    const list = [...parts(unit, whole => measure(whole) <= max)];
    for (let from = 0; from < list.length;) {
      // The most parts that fit, found by halving: measuring after every one takes too long. Each counts at least 1.
      let low = 1, high = Math.min(list.length - from, max);
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (count(list.slice(from, from + middle).join('')) <= max) low = middle;
        else high = middle - 1;
      }
      finish();
      current = list.slice(from, from + low).join('');
      used = count(current);
      from += low;
    }
  }
  finish();
  return posts;
}
// The posts of a thread, with "1/3 " in front of each when numbered. `weighted` counts as X does.
export function splitThread(text, limit, { numbered = true, weighted = true } = {}) {
  const source = text.replace(/\r\n?/g, '\n').replace(/[\t ]+$/gm, '').trim();
  // The same word is met many times, and measuring it takes a while.
  const known = new Map(), count = weighted ? xLength : countCharacters;
  const measure = part => {
    let size = known.get(part);
    if (size === undefined) known.set(part, size = count(part));
    return size;
  };
  let digits = 1, posts;
  for (;;) {
    const room = Math.max(2, limit - (numbered ? 2 * digits + 2 : 0));
    posts = fill(pieces(source, whole => measure(whole) <= room), room, measure, count, weighted);
    if (!numbered || String(posts.length).length <= digits) break;
    digits++;
  }
  return numbered ? posts.map((post, i) => `${i + 1}/${posts.length} ${post}`) : posts;
}
