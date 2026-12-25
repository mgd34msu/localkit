// Finds hex colors such as #fff and #d3f578 in HTML, CSS and other text. No page access.
import { findLinks } from './extract.js';
import { UNSPACED } from './words.js';

// Letters that belong to the same word as a neighbour. Chinese and Japanese put a color directly between words.
const joining = `(?![${UNSPACED}])[\\p{L}\\p{M}\\p{N}_]`;
const code = new RegExp(`#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?!${joining})`, 'giu');
// Minified CSS leaves out the space between such a value and a color: 1px solid#ccc, 0 2px 5px#000.
const units = '(?:px|r?em|ex|ch|v[wh]|vmin|vmax|pt|pc|cm|mm|in|q|deg|turn|g?rad)';
const digits = '[-+]?(?:\\d*\\.\\d+|\\d+)';
const cssValue = new RegExp(`(?:(?<![\\p{L}\\p{M}\\p{N}_.-])(?:solid|dashed|dotted|double|groove|ridge|inset|outset|none|hidden|thin|medium|thick|auto|cover|contain|center|left|right|top|bottom|(?:no-)?repeat(?:-[xy])?|round|space|fixed|local|scroll|(?:border|padding|content)-box|important|${digits}${units})|(?<![\\p{L}\\p{M}\\p{N}_./-])${digits})$`, 'iu');
const wordEnd = new RegExp(`${joining}$`, 'u');
// A place in the same page or drawing, not a color: href="#add", url(#fade)
const target = /(?:\bhref["']?\s*[:=]|\burl\()\s*["']?$/i;

// Whether the text in front of a "#" shows that no color follows: a character written as a number (&#8217;), a word, or
// a web address without https:// as in page.html#add and docs/a.b/#add.
function isOther(before) {
  if (/(?:&(?:amp;)?|[#?])$/i.test(before) || target.test(before)) return true;
  if (wordEnd.test(before)) return !cssValue.test(before);
  const attached = before.match(/[^\s"'`<>()[\]{};,|]*$/)[0];
  return attached.endsWith('/') ? /^\/$|[./?].*\/$/.test(attached) : attached.endsWith('=') && attached.includes('?');
}

// Where a link ends. A bracket that was opened in front of it closes it: url(https://a.org/b.png)#fff
function linkEnd({ index, text }) {
  let open = 0;
  for (let i = 0; i < text.length; i++) if (text[i] === '(') open++; else if (text[i] === ')' && --open < 0) return index + i;
  return index + text.length;
}

// Every color as { index, text }, as it is written.
export function findHexColors(text) {
  const found = [], links = text.includes('#') ? findLinks(text).map(link => ({ from: link.index, to: linkEnd(link) })) : [];
  let link = 0;
  for (const { 0: color, index } of text.matchAll(code)) {
    while (links[link]?.to <= index) link++;
    if (links[link]?.from <= index || isOther(text.slice(Math.max(0, index - 100), index))) continue;
    found.push({ index, text: color });
  }
  return found;
}
