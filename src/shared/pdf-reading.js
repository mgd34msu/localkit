// The text of PDF pages as people read it.
//
//   readPage(page, source)          the text of a page of pdf.js. `source()` resolves with the same file as a document of
//                                   pdf-lib. It is only asked for if parts of the page may state their text (/ActualText).
//   hasLetters(page)                whether there are letters on it, also ones that nobody can name
//   isDrawn(document, index)       whether a page of a document of pdf-lib shows anything, such as the picture of a scan
//   pageStrings(items, stated)      the text of the items that pdf.js found on a page. `stated` comes from statedTexts() of
//                                   pdf-erase.js.
//   usualLetters(text)              ordinary letters in place of radicals and of the joined forms of Arabic letters
//
// Programs draw Arabic and Hebrew from left to right, letter by letter, and many write their dots as signs of their own.
// The text then comes from what the file states, and its order from the places on the page.
import { pageContent, statedTexts } from './pdf-erase.js';

// Radicals that look like a letter and are drawn with the same sign. Unicode names no usual letter for these in its tables of
// forms, unlike for U+2F00 to U+2FD5.
const radicals = new Map(Object.entries({
  '⺎': '兀', '⺏': '尣', '⺐': '尢', '⺒': '巳', '⺓': '幺', '⺔': '彑', '⺖': '忄', '⺘': '扌', '⺙': '攵', '⺛': '旡', '⺝': '月', '⺞': '歺', '⺠': '民',
  '⺡': '氵', '⺢': '氺', '⺣': '灬', '⺤': '爫', '⺦': '丬', '⺨': '犭', '⺩': '王', '⺫': '罒', '⺬': '示', '⺭': '礻', '⺯': '糹', '⺰': '纟', '⺱': '罓', '⺲': '罒',
  '⺹': '耂', '⺺': '肀', '⺼': '月', '⺽': '臼', '⺾': '艹', '⺿': '艹', '⻀': '艹', '⻁': '虎', '⻂': '衤', '⻃': '覀', '⻄': '西', '⻅': '见', '⻆': '角', '⻈': '讠', '⻉': '贝',
  '⻋': '车', '⻌': '辶', '⻍': '辶', '⻎': '辶', '⻏': '阝', '⻐': '钅', '⻑': '長', '⻒': '镸', '⻓': '长', '⻔': '门', '⻖': '阝', '⻘': '青', '⻙': '韦', '⻚': '页',
  '⻛': '风', '⻜': '飞', '⻝': '食', '⻟': '飠', '⻠': '饣', '⻢': '马', '⻣': '骨', '⻤': '鬼', '⻥': '鱼', '⻦': '鸟', '⻧': '卤', '⻨': '麦', '⻩': '黄', '⻪': '黾', '⻫': '斉',
  '⻬': '齐', '⻭': '歯', '⻮': '齿', '⻯': '竜', '⻰': '龙', '⻱': '龜', '⻲': '亀',
}));
export const usualLetters = text => text
  .replace(/[\u2e80-\u2fd5]/g, sign => radicals.get(sign) || sign.normalize('NFKC'))
  .replace(/[\ufb50-\ufc5d\ufc64-\ufdfb\ufe80-\ufefc]/g, sign => sign.normalize('NFKC'));

const rightward = /[\u0590-\u08ff\u200f\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
const count = (text, pattern) => text.match(pattern)?.length || 0;
const rightLetters = text => count(text, /(?=\p{L})[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/gu);
const leftLetters = text => count(text, /\p{L}/gu) - rightLetters(text);
const kindOf = text => (rightLetters(text) ? 'right' : leftLetters(text) ? 'left' : /\p{N}/u.test(text) ? 'number' : 'other');

// Whether a line is read from the right. In "Name: محمد" and "محمد: Name" the sign stands at the word it belongs to.
function fromRight(parts) {
  const shown = parts.map(({ text, gap }) => (gap ? ' ' : '') + text).join('');
  const right = rightLetters(shown), left = leftLetters(shown);
  const words = parts.map(({ text }) => kindOf(text)).filter(kind => kind === 'left' || kind === 'right');
  if (!left || (words[0] === 'right' && words.at(-1) === 'right')) return true;
  const votes = count(shown, /(?=[\p{P}\p{L}])[^\s][:;,!?](?= )/gu) - count(shown, / [:;,!?؛،؟](?=\S)/gu);
  return votes < 0 || (!votes && right >= left);
}
// Puts the parts of a line, which come from left to right, into the order in which they are read. The same steps lead back.
function inOrder(parts, right = fromRight(parts)) {
  const kinds = parts.map(({ text }) => kindOf(text));
  // What runs against the direction of the line, with the signs and spaces between two such parts
  const against = right ? kind => kind === 'left' || kind === 'number' : kind => kind === 'right';
  const joined = (a, b) => {
    if (!right) return true;
    if (kinds[a] === 'left' || kinds[b] === 'left') return true;
    // Two numbers side by side are two words, and "3.50" and "24/12" are one.
    return parts.slice(a + 1, b + 1).every(({ text, gap }, i) => !gap && (a + 1 + i === b || /^[.,:/٫٬'’-]$/.test(text)));
  };
  const groups = [];
  for (let i = 0; i < parts.length;) {
    if (!against(kinds[i])) { groups.push([parts[i++]]); continue; }
    let last = i;
    for (let next = i + 1; next < parts.length; next++) {
      if (!against(kinds[next])) { if (kinds[next] === 'other' || kinds[next] === 'number') continue; break; }
      if (!joined(last, next)) break;
      last = next;
    }
    // Numbers between Arabic words keep their digits in order.
    const group = parts.slice(i, last + 1);
    groups.push(right ? group : inOrderFromRight(group));
    i = last + 1;
  }
  return (right ? groups.reverse() : groups).flat();
}
const inOrderFromRight = parts => {
  const groups = [];
  for (const part of parts) {
    const kind = kindOf(part.text), last = groups.at(-1);
    if (kind === 'number' && last?.number && !part.gap) last.push(part);
    else { groups.push([part]); groups.at(-1).number = kind === 'number'; }
  }
  return groups.reverse().flat();
};

// pdf.js has already put the words of one piece of text in order, and takes it for Arabic from about a third of Arabic letters
// on, as in "Name: محمد". This gives such words back their places on the page.
const wordsOf = text => text.match(/\p{N}+(?:[.,:/٫٬'’-]\p{N}+)*|(?:[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc](?<=[\p{L}\p{M}]))+|(?:(?![\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc])\p{L}\p{M}*)+|\s+|[^]/gu) || [];
function wordParts(part) {
  if (part.stated || !leftLetters(part.text) || !rightLetters(part.text)) return [part];
  const unit = (part.to - part.from) / part.text.length;
  let at = part.from;
  return inOrder(wordsOf(part.text).map(text => ({ text })), part.dir === 'rtl')
    .map(({ text }) => ({ ...part, text, from: at, to: at += text.length * unit })).filter(({ text }) => text.trim());
}
// Letters further apart than this have a space between them. It counts in letter sizes, like the next one.
const SPACE = .12;
// Wide gaps separate columns and the cells of a table. These stay in the order of the file.
const COLUMN = 1.25;
// Signs that nobody sees, such as the one that parts two letters in Persian, can have a width in the font.
const isThin = part => part.to - part.from < .02 * part.size || /^[\u200b-\u200f]+$/.test(part.text);
// One line in which something is read from the right
function orderedLine(all) {
  const cells = [], parts = all.flatMap((part, order) => wordParts({ ...part, order }));
  // An accent that is drawn on its own comes behind its letter, whichever side of it the accent is drawn on.
  for (const accent of parts.filter(part => isThin(part) && /^\p{M}+$/u.test(part.text))) {
    const away = part => Math.max(part.from - accent.from, accent.from - part.to, 0) + Math.abs(accent.from - (part.from + part.to) / 2) * .01;
    const letter = parts.filter(part => !isThin(part)).sort((a, b) => away(a) - away(b))[0];
    if (!letter || !/^\P{M}\p{M}*$/u.test(letter.text)) continue;
    letter.text += accent.text;
    parts.splice(parts.indexOf(accent), 1);
  }
  // Signs without a width stand to the left of the letter that they follow.
  const left = part => (isThin(part) ? part.from - .02 * part.size : part.from);
  for (const part of parts.sort((a, b) => left(a) - left(b) || a.order - b.order)) {
    const cell = cells.at(-1), space = cell ? (part.from - cell.to) / Math.max(part.size, cell.at(-1).size) : Infinity;
    if (space > COLUMN) { cells.push(Object.assign([{ ...part, gap: false }], { to: part.to, order: part.order })); continue; }
    cell.push({ ...part, gap: space > SPACE });
    cell.to = Math.max(cell.to, part.to);
    cell.order = Math.min(cell.order, part.order);
  }
  return cells.sort((a, b) => a.order - b.order).map(cell => {
    const hasRight = cell.some(({ text }) => rightLetters(text)), ordered = hasRight ? inOrder(cell) : cell;
    cell.forEach((part, place) => { part.place = place; });
    return ordered.map((part, i) => {
      const last = ordered[i - 1];
      // Parts that are not neighbours on the page are separated by what stands at the near side of the later one.
      const spaced = last && (part.place > last.place ? cell[part.place === last.place + 1 ? part.place : last.place + 1].gap || part.gap : last.gap || cell[part.place + 1].gap);
      return (spaced && !/\s$/.test(last.text) ? ' ' : '') + part.text;
    }).join('');
  }).join(' ');
}
// Lines with letters from the right, one below the other. pdf.js does not look at the place of accents and so breaks some of
// these lines behind the first accent of the next one, or not at all.
function splitLines(parts) {
  const lines = [];
  let accents = [];
  const isNear = (part, line) => line && Math.abs(part.y - line.y) < .6 * Math.max(part.size, line.size);
  for (const part of parts) {
    if (isThin(part)) { accents.push(part); continue; }
    const last = lines.at(-1), line = isNear(part, last) ? last : { y: part.y, size: part.size, parts: [] };
    for (const accent of accents) (last && Math.abs(accent.y - last.y) < Math.abs(accent.y - line.y) ? last : line).parts.push(accent);
    accents = [];
    line.parts.push(part);
    if (line !== last) lines.push(line);
  }
  if (accents.length) { if (lines.length) lines.at(-1).parts.push(...accents); else lines.push({ parts: accents }); }
  return lines.map(({ parts }) => orderedLine(parts));
}
// A line that is read from the left, with the spaces that pdf.js found. It does not see all letters of a part that states its text.
function plainLine(parts) {
  let line = '', last, between = '';
  for (const part of parts) {
    if (!part.text) { between += part.raw; continue; }
    const measured = last && (last.stated || part.stated) && last.size && part.size;
    const space = measured ? (part.from - last.to > SPACE * Math.max(part.size, last.size) ? ' ' : '') : between + (part.stated ? '' : /^\s*/.exec(part.raw)[0]);
    line += (/\s$/.test(line) && !space.trim() ? '' : space) + part.text;
    between = part.stated ? '' : /\s*$/.exec(part.raw)[0];
    last = part;
  }
  return line + between;
}

export function pageStrings(items, stated = []) {
  // Each line is a list of parts { text, raw, stated, from, to, y, size }. `raw` holds the spaces that pdf.js put around the text.
  const lines = [[]], open = [];
  let marks = 0, within = null;
  const place = ({ transform: [a, b, c, d, x, y], width }) => {
    const long = Math.hypot(a, b) || 1, from = (x * a + y * b) / long;
    return { from, to: from + width, y: (y * a - x * b) / long, size: Math.hypot(c, d) || long };
  };
  const show = item => {
    if (item.str) lines.at(-1).push({ raw: item.str, text: item.str.trim(), dir: item.dir, ...(item.str.trim() ? place(item) : {}) });
    if (item.hasEOL) lines.push([]);
  };
  const finish = () => {
    const { mark: { text, ...spot }, inner } = within, seen = inner.filter(item => item.str.trim());
    within = null;
    if (seen.length && !spot.size) {
      const spots = seen.map(place);
      Object.assign(spot, spots[0], { from: Math.min(...spots.map(({ from }) => from)), to: Math.max(...spots.map(({ to }) => to)) });
    }
    // The line breaks that pdf.js found before and behind the letters
    const first = seen.length ? inner.indexOf(seen[0]) : inner.length;
    for (const item of inner.slice(0, first)) show(item);
    if (text) lines.at(-1).push({ raw: text, text, stated: true, ...spot });
    if (seen.length) for (const item of [{ hasEOL: seen.at(-1).hasEOL }, ...inner.slice(inner.indexOf(seen.at(-1)) + 1)]) show(item);
  };
  for (const item of items) {
    if (item.type === 'endMarkedContent') {
      if (within?.depth === open.length) finish();
      open.pop();
    } else if (item.type) {
      const mark = stated[marks++];
      open.push(item);
      if (mark?.text !== undefined && !within) within = { mark, inner: [], depth: open.length };
    } else if (item.str != null) { if (within) within.inner.push(item); else show(item); }
  }
  if (within) finish();
  const found = [];
  let right = [];
  for (const parts of [...lines, null]) {
    if (parts?.some(({ text }) => rightward.test(text))) { right.push(...parts.filter(part => part.size)); continue; }
    if (right.length) found.push(...splitLines(right));
    right = [];
    if (parts) found.push(plainLine(parts));
  }
  return usualLetters(found.join('\n')).replace(/(?![\t\n])\p{Cc}/gu, '').trim();
}

export const hasLetters = async page => (await page.getTextContent()).items.some(({ str }) => str?.trim());
// Paints an area, a line, a picture or a drawing
const paints = /(?:^|[\s\])}>])(?:[fFsS]|[fbB]\*|[bB]|sh|BI|Do)(?=\s|$)/;
export const isDrawn = async (document, index) => paints.test(await pageContent(document, index));
export async function readPage(page, source) {
  const { items } = await page.getTextContent({ includeMarkedContent: true });
  const marks = items.filter(({ type }) => type && type !== 'endMarkedContent');
  let stated;
  // A part with a number of its own mostly belongs to the tags of the document and states nothing.
  if (source && marks.some(({ type, tag, id }) => type === 'beginMarkedContentProps' && tag !== 'OC' && (id === null || tag === 'Span'))) {
    try {
      stated = await statedTexts(await source(), page.pageNumber - 1);
      if (stated.length !== marks.length || stated.some(({ tag }, i) => tag !== marks[i].tag)) stated = undefined;
    } catch (error) { if (error.name === 'AbortError') throw error; /* A file that only pdf.js can read. */ }
  }
  return pageStrings(items, stated);
}
