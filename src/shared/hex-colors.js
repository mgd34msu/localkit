// Finds hex colors such as #fff and #d3f578 in HTML, CSS and other text. No page access.
import { findLinks } from './extract.js';
import { UNSPACED } from './words.js';

// Letters that belong to the same word as a neighbour. Chinese and Japanese put a color directly between words.
const joining = `(?![${UNSPACED}])[\\p{L}\\p{M}\\p{N}_]`;
const pattern = `#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?!${joining})`;
const code = new RegExp(pattern, 'giu');
// Minified CSS leaves out the space between such a value and a color: 1px solid#ccc, 0 2px 5px#000, 12px/1.5#333.
const units = '(?:px|r?em|ex|ch|v[wh]|vmin|vmax|pt|pc|cm|mm|in|q|deg|turn|g?rad)';
const digits = '[-+]?(?:\\d*\\.\\d+|\\d+)';
const cssValue = new RegExp(`(?:(?<![\\p{L}\\p{M}\\p{N}_.-])(?:solid|dashed|dotted|double|groove|ridge|inset|outset|none|hidden|thin|medium|thick|auto|cover|contain|center|left|right|top|bottom|(?:no-)?repeat(?:-[xy])?|round|space|fixed|local|scroll|(?:border|padding|content)-box|important|${digits}${units})|(?<![\\p{L}\\p{M}\\p{N}_./-])${digits}|(?<![\\p{L}\\p{M}\\p{N}_./-])${digits}(?:${units}|%) ?/ ?${digits})$`, 'iu');
// The marks that make an emoji of a sign (❤️ and 1️⃣) belong to no word.
const wordEnd = new RegExp(`(?![${UNSPACED}])[\\p{L}\\p{N}_](?:(?![\\ufe0f\\u20e3])\\p{M})*$`, 'u');
// A place in the same page or drawing, not a color: href="#add", url(#fade)
const target = /(?:\bhref["']?\s*[:=]|\burl\()\s*["']?$/i;

// JSON and program code write a line break as \n and other signs as \", \/ or \u0022. The letters in them are part of no word.
const written = /(?<!\\)\\+(?:u([\da-f]{4})|x([\da-f]{2})|[nrt]|(["'/]))/gi;
const withSigns = text => text.includes('\\') ? text.replace(written, (_, long, short, sign) => long || short ? String.fromCharCode(parseInt(long || short, 16)) : sign || '\n') : text;

// Whether the text in front of a "#" shows that no color follows: a character written as a number (&#8217;), a word, or
// a web address without https:// as in page.html#add and docs/a.b/#add. `last` is where the color before it ends.
function isOther(text, index, last) {
  if (index && index === last) return false; // #fff#000
  const from = Math.max(0, index - 100), before = withSigns(text.slice(from, index));
  if (/(?:&(?:amp;)?|[#?])$/i.test(before) || target.test(before)) return true;
  if (wordEnd.test(before)) return !cssValue.test(before);
  const attached = before.match(/(?<![^\s"'`<>()[\]{};,|])[^\s"'`<>()[\]{};,|]*$/)[0];
  if (attached.endsWith('=')) return attached.includes('?');
  // In a list such as #fff/white/#000 the color in front shows that this is no path.
  if (last > from && !/[\s"'`<>()[\]{};,|]/.test(withSigns(text.slice(last, index)))) return false;
  return /^\/$|[./?].*\/$/.test(attached);
}

// Where a link ends for the colors behind it: at a bracket that was opened in front of it, as in url(https://a.org/b.png)#fff,
// or at the sign between two cells, as in https://a.org,#fff
const cellEnd = new RegExp(`[,;|](?=${pattern}(?!-\\p{L}))`, 'iu');
function linkEnd(text, { index, end }) {
  const link = text.slice(index, end), cell = link.search(cellEnd), length = cell < 0 ? link.length : cell;
  let open = 0;
  for (let i = 0; i < length; i++) if (link[i] === '(') open++; else if (link[i] === ')' && --open < 0) return index + i;
  return index + length;
}

// Every color as { index, text }, as it is written.
export function findHexColors(text) {
  const found = [], links = text.includes('#') ? findLinks(text).map(link => ({ from: link.index, to: linkEnd(text, link) })) : [];
  let link = 0, last = 0;
  for (const { 0: color, index } of text.matchAll(code)) {
    while (links[link]?.to <= index) link++;
    if (links[link]?.from <= index || isOther(text, index, last)) continue;
    found.push({ index, text: color });
    last = index + color.length;
  }
  return found;
}
