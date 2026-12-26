// Shows Markdown or HTML documents inside the app and prepares them for download.
//
// showMarkdown() and showHtml() return HTML for an element with the class "shown-document". The
// document's buttons, forms, classes and stylesheets are left out, its ids get the prefix "doc-",
// and openShownLink() in shown-links.js handles every click inside it.
// exportMarkdown() and exportMarkdownParts() return HTML for a separate file and keep everything except scripts.
// Only headingIds(), markdownTable() and htmlToMarkdown() for text without tables work without a browser.
import { splitFrontmatter } from './frontmatter.js';
import { longWork } from './long-work.js';
import { checkMarkup } from './markup-depth.js';
import { linkOf, PREFIX } from './shown-links.js';
import { nextTurn } from './turns.js';
import { displayWidth } from './words.js';

const inert = (html, options) => { checkMarkup(html, options); return new DOMParser().parseFromString(html, 'text/html'); };
const name = node => node.localName?.toLowerCase();

// The body of a page, for readers that leave out what only browsers without scripts show. A page is read without scripts here,
// and the text of a <noscript> element in its head then is the start of its body. So these elements are taken out, and
// `leftOut` is called with the content of each. Comments, scripts, styles and text boxes keep theirs.
const NOSCRIPT = /<!--[^]*?(?:-->|$)|<(script|style|title|textarea)\b[^]*?(?:<\/\1\s*>|$)|<noscript\b(?<!<noscript\b[^>]*?<noscript)[^>]*>([^]*?)(?:<\/noscript\s*>|$)/gi;
export function readPage(markup, leftOut) {
  const page = inert(markup);
  if (!page.head.querySelector('noscript')) return page.body;
  return inert(markup.replace(NOSCRIPT, (part, name, inside) => {
    if (inside === undefined) return part;
    leftOut?.(inert(inside).body);
    return '';
  })).body;
}

// GitHub's rule for heading links: lower case, drop everything except letters, marks, digits,
// "_" and "-", turn each space into "-", and add "-1", "-2" and so on to repeated headings.
export function headingIds() {
  const used = new Map();
  return heading => {
    const base = heading.trim().toLowerCase().replace(/[^\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\u200C\u200D\- ]/gu, '').replaceAll(' ', '-');
    let id = base;
    while (used.has(id)) { used.set(base, used.get(base) + 1); id = `${base}-${used.get(base)}`; }
    used.set(id, 0);
    return id;
  };
}

// The settings block at the start of a document is not part of what a reader sees.
// `context` is that of the run, whose signal ends the reading of a long text.
async function markdownBody(source, context) {
  const [, body] = await splitFrontmatter(source, context);
  return longWork('markdownHTML', [body.replace(/^\uFEFF/, '')], context);
}
// In ordinary text these characters would start a tag or an entity. The rest of either may be in the next element.
const TAG_START = /<(?=[a-z/!?]|$)/gi, ENTITY_START = /&(?=(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);)/gi;
const escapeMarkup = text => text.replace(TAG_START, '\\<').replace(ENTITY_START, '\\&').replace(/&$/, '\\&')
  // Readers that turn plain web addresses into links take the backslash for a part of the address, so such a word must not become a link.
  .replace(/\S+/g, word => /\\[<&]/.test(word) ? word.replace(/:(?=\/\/)|(?<=www)\./gi, '\\$&') : word);
// Readers make a link of a web or mail address in the text as it stands, and take backslashes for a part of it. How an
// address is written depends on what stands around it, which is known only later. Until then it is between two marks.
const START = '\ufdd0', END = '\ufdd1', DONE = '\ufdd2', WEB = /(?:https?|ftp):\/\/|www\./gi;
// Text of the next elements that follows without a space belongs to the address. The third part is what ends it, if not a space.
const MARKED = /\ufdd0([^\ufdd0\ufdd1]*)\ufdd1((?:\\[^a-z\d\s]|[^\\\s*_[\]`<!~\ufdd0]|~(?!~)|!(?!\[))*)(?=(\S?))/gi;
const MAIL = /(?<![\w.!#$%&'*+/=?^{|}~\\-])(?:[\w.!#$%&'*+/=?^{|}~-]|\\[_*`~]){1,64}@[a-z\d-]{1,63}(?:\.[a-z\d-]{1,63})+/gi;
// A star, or an underscore that is not between letters, can begin or end emphasis.
const EMPHASIS = /\*|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/u;
// Some readers take "](" for a part of a link even behind a backslash, and then do not see the link or emphasis around it. Behind two
// backslashes, which mean one, the bracket is the end of a link.
const noPair = text => text.replace(/\\(?:\](\()?|[^])/g, (pair, open) => open ? '\\]\\(' : pair);
const unmarked = text => text.replace(/[\ufdd0\ufdd1]/g, '');
const unescaped = text => text.replace(/\\([^a-z\d\s])/gi, '$1');
function markAddresses(text) {
  const marked = text.replace(/[\ufdd0-\ufdd2]/g, '').replace(/\S+/g, word => word.search(WEB) >= 0 || word.includes('@') && word.includes('\\') ? START + word + END : word);
  // An exclamation mark before a link would make a picture of it, so that one is looked at later as well.
  return marked.endsWith('!') ? marked.slice(0, -1) + START + '!' + END : marked;
}
// Where the address that starts at `from` ends: at "<", at a bracket that was not opened in it, and before the last punctuation.
// A star at the end belongs to it behind a slash, as in /web/*, and an underscore does, unless the same sign stands before it.
function addressEnd(word, from) {
  let end = from, open = 0, round = 0;
  for (; end < word.length && word[end] !== '<'; end++) {
    if (word[end] === '[') open++; else if (word[end] === ']' && --open < 0) break;
    if (word[end] === '(') round++; else if (word[end] === ')') round--;
  }
  const isExtra = (char, before) => /[?!.,:;'"]/.test(char) || /[*_~]/.test(char) && (char === word[from - 1] || char !== '_' && before !== '/') || char === ')' && round++ < 0;
  while (end > from && isExtra(word[end - 1], word[end - 2])) end--;
  return end;
}
// Writes the marked addresses so that a link gets the right address and no other: as they stand, or as <address> where that
// could be misread.
const writeAddresses = (escaped, text) => text.replace(MARKED, (_, first, more, next) => {
  const written = first + more, word = unescaped(written);
  const noLink = part => part.replace(/:(?=\/\/)|(?<=www)\./gi, '\\$&');
  if (/\\[<&]/.test(written)) return noLink(written);
  const before = text => next === '[' ? text.replace(/!$/, '\\!') : text;
  if (word.search(WEB) < 0) return before(written.replace(MAIL, mail => { const address = unescaped(mail); return EMPHASIS.test(address) || address.includes('`') ? `<${address}>` : address; }));
  let out = '', done = 0;
  for (const { index, 0: { length } } of word.matchAll(WEB)) {
    if (index < done) continue;
    const end = addressEnd(word, index), address = word.slice(index, end), host = word[index + length] || '';
    // The start of the text has its backslashes already.
    out += out ? escaped(word.slice(done, index)) : written.slice(0, written.search(WEB));
    done = end;
    if (end <= index + length || !/[\p{L}\p{N}]/u.test(host)) { done = index + length; out += word.slice(index, done); continue; }
    if (!next && !/[[\]\\`]/.test(address) && !EMPHASIS.test(address) && !/[[\]\\`*_~<]/.test(word.slice(end))) return out + word.slice(index);
    // Bold or other text that follows without a space may be the rest of the address.
    if (address.includes('>') || next && !'[!'.includes(next) && end === word.length) out += noLink(escaped(address));
    else out += /^www/i.test(address) ? `[${escaped(address)}](http://${address.replace(/[()]/g, '\\$&')})` : `<${address}>`;
  }
  return before(out + escaped(word.slice(done)));
});
function addHeadingIds(body, nextId = headingIds()) {
  for (const heading of body.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    const id = nextId(heading.textContent);
    if (!id || heading.id === id) continue;
    if (!heading.id) heading.id = id;
    else { const anchor = body.ownerDocument.createElement('a'); anchor.id = id; heading.prepend(anchor); }
  }
}

// Returns [{ level, id, label }] for every heading, with the label written as Markdown for use as link text.
export async function markdownHeadings(source, context) {
  const nextId = headingIds();
  const marks = { code: '`', strong: '**', b: '**', em: '*', i: '*', del: '~~', s: '~~' };
  const escaped = text => escapeMarkup(text.replace(/[\\`*[\]]/g, '\\$&')).replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_').replace(/\s+/g, ' ');
  const label = node => [...node.childNodes].map(child => {
    if (child.nodeType === 3) return escaped(child.data);
    if (child.nodeType !== 1) return '';
    if (name(child) === 'br') return '\v';
    if (name(child) === 'code') {
      const fence = '`'.repeat(Math.max(0, ...(child.textContent.match(/`+/g) || []).map(run => run.length)) + 1);
      return fence.length > 1 ? `${fence} ${child.textContent} ${fence}` : '`' + child.textContent + '`';
    }
    const inside = label(child), text = inside.trim(), mark = marks[name(child)];
    // Marks do not work with a space on their inner side.
    return mark && text ? inside.replace(text, () => mark + text + mark) : inside;
  }).join('');
  return [...inert(await markdownBody(source, context)).querySelectorAll('h1, h2, h3, h4, h5, h6')]
    .map(heading => ({ level: Number(heading.localName[1]), id: nextId(heading.textContent), label: noPair(label(heading).replace(/ ?\v[ \v]*/g, ' ').trim()) }))
    .filter(heading => heading.label);
}

const TAGS = ('a abbr b bdi bdo big blockquote br caption center cite code col colgroup dd del details dfn div dl dt em figcaption figure font '
  + 'h1 h2 h3 h4 h5 h6 hr i img input ins kbd li mark ol p pre q rp rt ruby s samp small span strike strong sub summary sup table tbody td tfoot '
  + 'th thead time tr tt u ul var wbr math mi mn mo ms mtext mspace mrow mfrac msqrt mroot msub msup msubsup munder mover munderover mmultiscripts '
  + 'mprescripts mtable mtr mtd mstyle mpadded mphantom merror menclose').split(' ');
const ATTRIBUTES = ('align alt checked color colspan datetime dir display headers height hidden href id lang linethickness mathvariant name open '
  + 'reversed rowspan scope span src start style title type valign value width').split(' ');
const AS_DIV = 'address, article, aside, dialog, fieldset, footer, form, header, hgroup, legend, main, menu, nav, search, section';
const TRAVELS = /^(?:data:image\/|blob:)/i;

function rename(node, tag) {
  const copy = node.ownerDocument.createElement(tag);
  for (const key of ['id', 'dir', 'lang', 'align', 'style']) if (node.hasAttribute(key)) copy.setAttribute(key, node.getAttribute(key));
  copy.append(...node.childNodes);
  node.replaceWith(copy);
}
// Text styles stay. Colours keep their hue but take a lightness from the app's theme, so that
// black text remains readable on a dark page. Positions, sizes and pictures are left out.
function textStyle(node) {
  const { style } = node, kept = [];
  if (style.display === 'none') node.setAttribute('hidden', '');
  for (const key of ['text-align', 'font-weight', 'font-style', 'text-decoration-line', 'vertical-align', 'white-space', 'visibility']) {
    const value = style.getPropertyValue(key);
    if (/^[\w -]+$/.test(value)) kept.push(`${key}:${value}`);
  }
  const hue = (key, value, lightness) => {
    if (/^(?:#[\da-f]{3,8}|[a-z]{3,20}|(?:rgb|hsl)a?\([\d\s.,%/-]+\))$/i.test(value) && !/^(?:transparent|inherit|initial|unset|revert|currentcolor|none)$/i.test(value)) {
      kept.push(`${key}:oklch(from ${value} var(${lightness}) c h)`);
    }
  };
  hue('color', style.color || (name(node) === 'font' && node.getAttribute('color')) || '', '--shown-ink');
  hue('background-color', style.backgroundColor, '--shown-paper');
  node.removeAttribute('color');
  if (kept.length) node.setAttribute('style', kept.join(';')); else node.removeAttribute('style');
}
const svgAddress = svg => {
  if (!svg.hasAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
};

// DOMPurify puts copies of all that is in an unknown element behind it. With hundreds of them inside each other, every element
// would be copied hundreds of times. So their content is moved instead. Of these elements it leaves out the content as well, and
// the page itself stays.
const WITH_CONTENT = new Set(('html body annotation-xml audio colgroup desc foreignobject head iframe math mi mn mo ms mtext noembed noframes noscript '
  + 'plaintext script style svg template thead title video xmp').split(' '));
export function sanitize(purifier, source, options) {
  const move = (node, { tagName, allowedTags }) => {
    if (node.nodeType !== 1 || allowedTags[tagName] || WITH_CONTENT.has(tagName) || !node.firstChild) return;
    const content = node.ownerDocument.createDocumentFragment();
    while (node.firstChild) content.append(node.firstChild);
    node.after(content);
  };
  purifier.addHook('uponSanitizeElement', move);
  try { return purifier.sanitize(source, options); } finally { purifier.removeHook('uponSanitizeElement', move); }
}

// The same for the body of a long page, a few thousand elements at a time, so that the page can respond in between. Takes the content
// out of `body`.
const MOST_AT_ONCE = 5000;
async function sanitizeInTurns(purifier, body, options, signal) {
  if (body.getElementsByTagName('*').length < MOST_AT_ONCE * 2) return sanitize(purifier, body, options);
  let whole;
  while (body.firstChild) {
    const part = body.cloneNode(false);
    for (let count = 0; body.firstChild && count < MOST_AT_ONCE; part.append(body.firstChild)) count += 1 + (body.firstChild.getElementsByTagName?.('*').length ?? 0);
    const clean = sanitize(purifier, part, options);
    if (whole) while (clean.firstChild) whole.append(clean.firstChild); else whole = clean;
    await nextTurn();
    signal?.throwIfAborted();
  }
  return whole;
}

// source: HTML text or an element of an inert document, which is changed.
// options.ids      prefix for this part's ids, needed when several parts are shown together
// options.link     address => '#id' of a place in the shown document, or undefined
// options.picture  address => data or blob address of a picture that travels with the document, or undefined
export async function showHtml(source, { ids = '', link, picture, signal } = {}) {
  const { default: purifier } = await import('dompurify');
  const body = typeof source === 'string' ? inert(source).body : source;
  const doc = body.ownerDocument;
  const travelling = async address => TRAVELS.test(address) ? address : await picture?.(address) || '';
  for (const image of body.querySelectorAll('svg image')) {
    const address = linkOf(image).trim(), found = await travelling(address);
    image.removeAttribute('xlink:href');
    if (found) image.setAttribute('href', found); else image.remove();
  }
  for (const svg of body.querySelectorAll('svg')) {
    if (svg.parentElement?.closest('svg')) continue;
    const image = doc.createElement('img');
    image.src = svgAddress(svg);
    image.alt = svg.getAttribute('aria-label') || svg.querySelector('title')?.textContent.trim() || 'Drawing';
    for (const key of ['width', 'height']) if (/^\d+(?:\.\d+)?(?:px)?$/.test(svg.getAttribute(key) || '')) image.setAttribute(key, Math.round(parseFloat(svg.getAttribute(key))));
    svg.replaceWith(image);
  }
  for (const media of body.querySelectorAll('audio, video, iframe, embed, object')) {
    const address = media.getAttribute('src') || media.getAttribute('data') || media.querySelector('source[src]')?.getAttribute('src') || '';
    if (/^(?:https?:)?\/\//i.test(address)) { const anchor = doc.createElement('a'); anchor.href = anchor.textContent = address; media.replaceWith(anchor); }
    else media.replaceWith(address && !/^(?:data|blob):/i.test(address) ? address : '');
  }
  for (const select of body.querySelectorAll('select')) select.replaceWith((select.querySelector('option[selected]') || select.querySelector('option'))?.textContent.trim() || '');
  for (const node of body.querySelectorAll(AS_DIV)) rename(node, 'div');

  const clean = await sanitizeInTurns(purifier, body, {
    RETURN_DOM: true, ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTRIBUTES, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, SANITIZE_DOM: false,
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|sms|blob):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i,
  }, signal);
  for (const node of [...clean.querySelectorAll('*')]) {
    const tag = name(node), id = node.getAttribute('id') || (tag === 'a' && node.getAttribute('name')) || '';
    node.removeAttribute('name');
    if (id) node.setAttribute('id', PREFIX + ids + id);
    if (node.hasAttribute('style') || node.hasAttribute('color')) textStyle(node);
    if (node.hasAttribute('href')) {
      const href = node.getAttribute('href').trim();
      if (tag !== 'a') { node.removeAttribute('href'); continue; }
      const inside = link?.(href) ?? (href.startsWith('#') ? '#' + ids + href.slice(1) : undefined);
      if (inside) node.setAttribute('href', inside);
      else if (/^(?:https?:)?\/\//i.test(href)) {
        node.setAttribute('href', href.startsWith('//') ? 'https:' + href : href);
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      } else if (!/^(?:mailto|tel|sms):/i.test(href)) { node.removeAttribute('href'); if (href && !node.title) node.title = href; }
    }
    if (tag === 'input') {
      if (node.getAttribute('type')?.toLowerCase() !== 'checkbox') { node.remove(); continue; }
      const checked = node.hasAttribute('checked');
      for (const key of node.getAttributeNames()) node.removeAttribute(key);
      node.setAttribute('type', 'checkbox'); node.setAttribute('disabled', ''); node.toggleAttribute('checked', checked);
    }
    if (tag === 'img') {
      const address = (node.getAttribute('src') || '').trim(), found = await travelling(address), alt = node.getAttribute('alt')?.trim();
      if (found) { node.setAttribute('src', found); node.setAttribute('alt', alt || ''); continue; }
      const words = doc.createElement('span');
      words.className = 'missing-picture';
      words.textContent = alt || address || 'Picture';
      if (address) words.title = address;
      node.replaceWith(clean.ownerDocument.adoptNode(words));
    }
  }
  return clean.innerHTML;
}

// options are those of showHtml(), and the signal of the run.
export async function showMarkdown(source, options) {
  const { body } = inert(await markdownBody(source, options), { lines: false });
  addHeadingIds(body);
  return showHtml(body, options);
}

async function exportBody(html, nextId, signal) {
  const { default: purifier } = await import('dompurify');
  // An element in front keeps comments and spaces at the start in the body.
  const page = inert('<remove></remove>' + html, { lines: false }).body;
  page.firstChild.remove();
  const body = await sanitizeInTurns(purifier, page, { RETURN_DOM: true, SANITIZE_DOM: false }, signal);
  addHeadingIds(body, nextId);
  return body.innerHTML;
}
export const exportMarkdown = async (source, context) => exportBody(await markdownBody(source, context), undefined, context?.signal);
// For one document in several parts. Heading ids are unique across the parts, "[name]: address" lines count
// for all of them, and parts that show nothing are left out.
export async function exportMarkdownParts(parts, context) {
  const nextId = headingIds(), shown = [];
  for (const html of await longWork('markdownParts', [parts.map(part => part.replace(/^\uFEFF/, ''))], context)) shown.push(await exportBody(html, nextId, context?.signal));
  return shown.filter(html => html.trim());
}

const SKIPPED = new Set(['script', 'style', 'noscript', 'template', 'head', 'title']);
const BLOCKS = 'address, article, aside, blockquote, body, center, dd, details, dialog, dir, div, dl, dt, fieldset, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, '
  + 'header, hgroup, hr, legend, li, main, menu, nav, ol, optgroup, option, p, pre, search, section, summary, table, tbody, tfoot, thead, tr, caption, ul';
const BLOCK_NAMES = new Set(BLOCKS.split(', '));

// The text a reader sees: blocks on their own lines, paragraphs apart, tabs between table cells, no code from scripts or styles.
export function readableText(source) {
  const root = typeof source === 'string' ? readPage(source) : source;
  const page = name(root) === 'body', loose = page && !root.querySelector(BLOCKS + ', br, td, th');
  // No part is empty. Joining them only at the end keeps long documents fast.
  const parts = [], last = () => parts.at(-1)?.at(-1) ?? '';
  let breaks = 0, space = false;
  const line = count => { breaks = Math.max(breaks, count); space = false; };
  const add = text => {
    if (breaks && parts.length) { const missing = breaks - (last() === '\n' ? 1 : 0); if (missing > 0) parts.push('\n'.repeat(missing)); }
    else if (space && /\S/.test(last())) parts.push(' ');
    breaks = 0; space = false;
    parts.push(text);
  };
  const inline = text => {
    const words = text.replace(/[ \t\r\n\f]+/g, ' ');
    if (!words.trim()) { space ||= words !== ''; return; }
    space ||= words.startsWith(' ');
    add(words.replace(/^ | $/g, ''));
    space = words.endsWith(' ');
  };
  const visit = (node, mode) => {
    if (node.nodeType === 3) {
      if (mode === 'pre') { if (node.data) add(node.data); }
      // Text outside every block was probably typed line by line, so its line breaks count.
      else if (mode === 'loose') for (const part of node.data.match(/\n[\s]*|[^\n]+/g) || []) part.startsWith('\n') ? line(part.split('\n').length - 1) : inline(part);
      else inline(node.data);
      return;
    }
    const tag = name(node);
    if (node.nodeType !== 1 || SKIPPED.has(tag)) return;
    if (tag === 'br') { space = false; add('\n'); return; }
    if (tag === 'tr') {
      line(1);
      const cells = [...node.children].filter(cell => ['td', 'th'].includes(name(cell))).map(cell => readableText(cell));
      if (cells.some(Boolean)) add(cells.join('\t'));
      line(1);
      return;
    }
    const block = BLOCK_NAMES.has(tag);
    if (block) line(tag === 'p' ? 2 : 1);
    const inside = tag === 'pre' || tag === 'textarea' ? 'pre' : block && node !== root ? '' : mode;
    for (const child of node.childNodes) visit(child, inside);
    if (tag === 'pre' && last() === '\n') { const rest = parts.pop().slice(0, -1); if (rest) parts.push(rest); }
    if (block) line(tag === 'p' ? 2 : 1);
  };
  visit(root, loose ? 'pre' : page ? 'loose' : '');
  const out = parts.join('');
  return loose ? out : out.trim();
}

// Rows of a table with every cell at its real column. Places covered by a merged cell are null.
export function tableGrid(table) {
  const rows = [...table.rows], grid = rows.map(() => []), left = new Map();
  for (let y = rows.length - 1; y >= 0; y--) left.set(rows[y], rows[y + 1]?.parentNode === rows[y].parentNode ? left.get(rows[y + 1]) + 1 : 1);
  let width = 0;
  rows.forEach((row, y) => {
    let x = 0;
    for (const cell of row.cells) {
      while (grid[y][x] !== undefined) x++;
      const down = Math.min(cell.rowSpan || Infinity, left.get(row));
      for (let dy = 0; dy < down; dy++) for (let dx = 0; dx < cell.colSpan; dx++) if (grid[y + dy][x + dx] === undefined) grid[y + dy][x + dx] = dy || dx ? null : cell;
      width = Math.max(width, x + 1);
    }
  });
  return grid.map(row => Array.from({ length: width }, (_, x) => row[x] ?? null));
}

// An aligned Markdown table, in which Chinese, Japanese and Korean characters take two columns. Cells hold text in which "|" is not yet escaped. escaped: true means that their backslashes are.
// Without a header the first line stays blank, because Markdown tables must have one. aligned: false adds no spaces, for
// long tables in which one long cell would widen every row.
export function markdownTable(rows, { header = true, align = [], escaped = false, aligned = true } = {}) {
  // Only an odd number of backslashes keeps a bar inside its cell.
  const bar = (_, slashes) => (escaped ? slashes + (slashes.length % 2 ? '\\' : '') : slashes + slashes) + '\\|';
  const cells = rows.map(row => row.map(cell => cell.trim().replace(/(?<!\\)(\\*)\|/g, bar).replace(/(?<!\s)\s*[\r\n]\s*/g, '<br>')));
  const width = cells.reduce((most, row) => Math.max(most, row.length), 0);
  if (!header) cells.unshift([]);
  const widths = Array.from({ length: width }, (_, x) => aligned ? cells.reduce((most, row) => Math.max(most, displayWidth(row[x] || '')), 3) : 3);
  const line = row => '| ' + widths.map((size, x) => (row[x] || '') + (aligned ? ' '.repeat(size - displayWidth(row[x] || '')) : '')).join(' | ') + ' |';
  const rule = widths.map((size, x) => align[x] === 'center' ? ':' + '-'.repeat(size - 2) + ':' : align[x] === 'right' ? '-'.repeat(size - 1) + ':' : '-'.repeat(size));
  return [line(cells[0] || []), '| ' + rule.join(' | ') + ' |', ...cells.slice(1).map(line)].join('\n');
}

// For each element without a text the package searches everything inside for pictures, links and the like: 20 seconds for 40,000 tags without an
// end in Firefox. It writes nothing of such an element but a blank line around a block, so what stands inside goes before.
const NOT_EMPTY = new Set(['AREA', 'BASE', 'BR', 'COL', 'COMMAND', 'EMBED', 'HR', 'IMG', 'INPUT', 'KEYGEN', 'LINK', 'META', 'PARAM', 'SOURCE', 'TRACK', 'WBR',
  'A', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TH', 'TD', 'IFRAME', 'SCRIPT', 'AUDIO', 'VIDEO']);
function withoutEmptyParts(source) {
  if (typeof DOMParser === 'undefined') return source; // a unit test
  if (typeof source === 'string') checkMarkup(source);
  // Parsed as the package does it with a text
  const root = typeof source !== 'string' ? source.cloneNode(true) : new DOMParser().parseFromString(`<x-turndown id="turndown-root">${source}</x-turndown>`, 'text/html').getElementById('turndown-root');
  if (!root) return source;
  const full = new Set(), elements = [...root.querySelectorAll('*')], fill = node => { for (; node && node !== root && !full.has(node); node = node.parentNode) full.add(node); };
  // Each list and quote puts signs in front of all lines inside of it. With hundreds around each other that takes minutes.
  const depths = new Map();
  let work = 0, deepest = 0;
  for (const element of elements) {
    const depth = (depths.get(element.parentNode) ?? 0) + /^(?:LI|BLOCKQUOTE)$/.test(element.nodeName);
    depths.set(element, depth);
    deepest = Math.max(deepest, depth);
    if (/^(?:LI|BLOCKQUOTE|P|DIV|BR|TR)$/.test(element.nodeName)) work += depth * depth;
  }
  if (work > 1e8) throw new Error(`The lists and quotes in this HTML stand inside each other, up to ${deepest} deep. Is the end of them missing, such as </li> or </ul>?`);
  for (const element of elements) {
    if (NOT_EMPTY.has(element.nodeName)) fill(element);
    for (const part of element.childNodes) if (part.nodeType === 3 || part.nodeType === 4) { fill(element); break; }
  }
  for (const element of elements) if (!full.has(element) && element.firstElementChild && (element.parentNode === root || full.has(element.parentNode))) element.replaceChildren();
  return root;
}

// HTML to Markdown with tables. plain: true is for text files: no backslashes, pictures as their description.
export async function htmlToMarkdown(source, { plain = false, ...options } = {}) {
  const { default: Turndown } = await import('turndown');
  const service = new Turndown({ headingStyle: 'atx', codeBlockStyle: 'fenced', ...options });
  service.remove(['script', 'style', 'title']);
  // What stands in <noscript> is for browsers without scripts: a request to turn them on, or a picture of one pixel that counts visitors.
  // Only the pictures of a page that loads them late belong to the text. A book is mostly read without scripts.
  const isSeen = picture => Number(picture.getAttribute('width') || 2) > 1 && !/display\s*:\s*none/i.test(picture.getAttribute('style') || '');
  if (!plain) service.addRule('withoutScripts', { filter: 'noscript', replacement: (content, node) => /\S/.test(node.textContent) || ![...node.querySelectorAll('img')].some(isSeen) ? '' : content });
  let written = text => text; // see writeAddresses(). `node` is the element that the text is from.
  let isStruck = () => false; // whether an element stands in a part that is struck out
  const done = text => text.replace(/.$/gm, '$&' + DONE);
  // A checkbox at the start of a list item makes it a task. Others are shown as text.
  const isBlank = node => node.nodeType === 8 || node.nodeType === 3 && !/\S/.test(node.data);
  const startsItem = node => {
    for (let at = node; at.parentNode?.nodeType === 1; at = at.parentNode) {
      for (let before = at.previousSibling; before; before = before.previousSibling) if (!isBlank(before)) return false;
      if (name(at.parentNode) === 'li') return true;
    }
    return false;
  };
  service.addRule('checkbox', { filter: node => name(node) === 'input' && node.getAttribute('type')?.toLowerCase() === 'checkbox', replacement: (content, node) => {
    // A page can use a hidden box to fold an answer in and out.
    if (node.hasAttribute('hidden') || /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!\s*important\s*)?(?:;|$)/i.test(node.getAttribute('style') || '')) return '';
    const box = node.hasAttribute('checked') ? '[x]' : '[ ]', { nextSibling: next } = node;
    return (plain || startsItem(node) ? box : box.replace(/[[\]]/g, '\\$&')) + (next?.nodeType === 3 && /^\s/.test(next.data) ? '' : ' ');
  } });
  if (plain) {
    service.escape = text => text;
    service.addRule('pictureText', { filter: 'img', replacement: (content, node) => node.getAttribute('alt') || '' });
    service.addRule('bookLink', { filter: node => name(node) === 'a' && !/^https?:/i.test(node.getAttribute('href') || ''), replacement: content => content });
  } else {
    const { escape, options: { rules } } = service;
    // What the package leaves: two tildes around a word strike it through, and "1)" or a number alone in its line begins a list.
    const escaped = text => {
      const safe = escape(text).replace(/^(\d{1,9})(?=[.)](?:\s|$))|^(?=(?:\+|#{1,6})$)/, '$1\\');
      return escapeMarkup(/\S~/.test(text) ? safe.replace(/(\\\\)|\\?~/g, (tilde, slash) => slash || '\\~') : safe);
    };
    service.escape = text => markAddresses(escaped(text));
    const within = (node, wanted) => { for (let at = node.parentNode; at?.nodeType === 1; at = at.parentNode) if (wanted(at)) return true; return false; };
    // An address inside a link does not become one itself, so its backslashes stay.
    written = (text, node) => node && within(node, at => name(at) === 'a' && at.getAttribute('href')) ? unmarked(text) : writeAddresses(escaped, text);
    // Markdown reads entities in addresses, titles and descriptions as well.
    const attributes = node => ({ getAttribute: key => {
      const value = node.getAttribute(key)?.replace(ENTITY_START, '&amp;');
      return key === 'alt' ? value?.replace(TAG_START, '&lt;') : value;
    } });
    const inCode = node => name(node) === 'code';
    service.addRule('pictureAttributes', { filter: rules.image.filter, replacement: (content, node) => rules.image.replacement(content, attributes(node)) });
    service.addRule('linkAttributes', { filter: rules.inlineLink.filter, replacement: (content, node) => within(node, inCode) ? content : rules.inlineLink.replacement(noPair(unmarked(content)), attributes(node)) });
    const inlineTags = { em: rules.emphasis.filter, strong: rules.strong.filter, del: ['del', 's', 'strike'] };
    // The character before (side 'previousSibling') or behind an element in its line, or 'em', 'strong', 'del' or 'code' next to one of these.
    const beside = (node, side) => {
      while (!node[side] && node.parentNode?.nodeType === 1 && !BLOCK_NAMES.has(name(node.parentNode))) node = node.parentNode;
      let at = node[side];
      while (at?.nodeType === 1 && at.childNodes.length) {
        for (const tag in inlineTags) if (inlineTags[tag].includes(name(at))) return tag;
        if (inCode(at)) return 'code';
        at = at[side === 'nextSibling' ? 'firstChild' : 'lastChild'];
      }
      return at?.nodeType === 3 ? at.data.at(side === 'nextSibling' ? 0 : -1) ?? '' : '';
    };
    isStruck = node => within(node, at => inlineTags.del.includes(name(at)));
    service.addRule('struckRule', { filter: node => name(node) === 'hr' && isStruck(node), replacement: (content, node, options) => `\n\n${done(options.hr)}\n\n` });
    const codeBlock = (node, options) => [rules.fencedCodeBlock, rules.indentedCodeBlock].find(({ filter }) => filter(node, options));
    service.addRule('struckCode', { filter: (node, options) => isStruck(node) && Boolean(codeBlock(node, options)), replacement: (content, node, options) => `\n\n${done(`<del>\n\n${codeBlock(node, options).replacement(content, node, options).replace(/^\n+|\n+$/g, '')}\n\n</del>`)}\n\n` });
    // Nothing inside code is read as a mark, so links go around their part of it.
    service.addRule('codeParts', { filter: rules.code.filter, replacement: (content, node) => {
      if (within(node, inCode)) return content;
      // The marks of two pieces of code without a space between them would be read as one.
      const parts = [], code = text => beside(node, 'previousSibling') === 'code' ? codeTag(text, node) : rules.code.replacement(text);
      const visit = (at, link) => {
        if (at.nodeType === 3 || name(at) === 'br') { if (parts.at(-1)?.link === link) parts.at(-1).text += at.data ?? ' '; else parts.push({ link, text: at.data ?? ' ' }); return; }
        const inside = name(at) === 'a' && at.getAttribute('href') ? at : link;
        for (const child of at.childNodes) visit(child, inside);
      };
      visit(node, null);
      if (!parts.some(({ link }) => link) || within(node, at => name(at) === 'a')) return code(content);
      return parts.map(({ link, text }) => link ? rules.inlineLink.replacement(code(text), attributes(link)) : text.trim() ? code(text) : text).join('');
    } });
    const isWord = char => /[\p{L}\p{N}]/u.test(char);
    for (const [tag, signs] of [['em', ['_', '*']], ['strong', ['**']], ['del', ['~~']]]) service.addRule(tag + 'Marks', {
      filter: inlineTags[tag],
      replacement(content, node) {
        // Emphasis inside the same emphasis needs no marks of its own, and inside code they would be shown.
        if (!content.trim() || within(node, at => inlineTags[tag].includes(name(at)) || inCode(at))) return content;
        if (tag === 'del' && /\n|\ufdd2/.test(content.trim())) return strikeLines(written(content, node));
        // A single paragraph has blank lines around it, which stay outside of the marks.
        const [, start, text, end] = /^(\s*)(|[^]*?\S)(\s*)$/.exec(noPair(written(content, node))), { textContent } = node;
        const before = /^\s/.test(textContent) ? '' : beside(node, 'previousSibling'), behind = /\s$/.test(textContent) ? '' : beside(node, 'nextSibling');
        // Next to a letter only stars work, and only with a letter on their inner side. Two groups of marks would be read as one.
        const works = sign => (tag === 'del' ? before !== 'del' && behind !== 'del' && before !== '~' && behind !== '~' && !/^~|~$/.test(text) : before !== 'em' && before !== 'strong') && [[before, text[0]], [behind, text.at(-1)]].every(([outer, inner]) => outer.length > 1 || !isWord(outer) || sign !== '_' && isWord(inner));
        const sign = signs.find(works);
        return start + (sign ? sign + text + sign : `<${tag}>${text}</${tag}>`) + end;
      },
    });
    // Markdown has no marks for raised and lowered characters. Its readers take the HTML.
    service.addRule('raised', { filter: ['sup', 'sub'], replacement: (content, node) => (!content.trim() || within(node, inCode) ? content : `<${name(node)}>${written(content, node)}</${name(node)}>`) });
  }
  // Struck-out paragraphs, list items, headings and table cells get their marks one by one, because no mark reaches over a
  // blank line. Lines that end with DONE stay as they are: rules, tables and code.
  const strikeLines = text => text.replace(/^((?:[ \t]*(?:#{1,6}|[*+>-]|\d{1,9}[.)])[ \t]+(?![ \t])(?:\[[ x]\][ \t]+(?![ \t]))?)*[ \t]*)(\S.*?)(?<![ \t])([ \t]*)$/gm, (line, start, part, end) =>
    line.endsWith(DONE) || /^(?:#{1,6}|[*+>-]|\d{1,9}[.)])$/.test(part) ? line : start + (/^~|~$/.test(part) ? `<del>${part}</del>` : `~~${part}~~`) + end).replaceAll(DONE, '');
  const grids = new WeakMap(), texts = new WeakMap();
  // Tables that only arrange a page (nested, one column, or headings and lists without header cells) stay ordinary text.
  const gridOf = table => {
    if (!table) return null;
    if (!grids.has(table)) {
      const grid = tableGrid(table), named = table.querySelector('th');
      const layout = !grid.length || table.querySelector('table') || /^(?:presentation|none)$/i.test(table.getAttribute('role') || '')
        || !named && (grid[0].length < 2 || table.querySelector('h1, h2, h3, h4, h5, h6, ul, ol, pre, blockquote, hr'));
      grids.set(table, layout ? null : grid);
    }
    return grids.get(table);
  };
  const inTable = node => gridOf(node.closest('table'));
  service.addRule('tableCell', { filter: node => ['td', 'th', 'caption'].includes(name(node)) && inTable(node), replacement: (content, node) => {
    const text = written(content.trim(), node);
    texts.set(node, name(node) !== 'caption' && isStruck(node.closest('table')) ? strikeLines(text) : text);
    return content;
  } });
  // Backticks cannot hold a backslash before a bar inside a table, a <code> tag can.
  const barred = text => !plain && text.includes('\\|');
  const codeTag = (text, node) => written(`<code>${service.escape(text)}</code>`, node);
  service.addRule('tableCode', { filter: node => name(node) === 'pre' && node.closest('td, th') && inTable(node), replacement: (content, node) => node.textContent.replace(/\n$/, '').split('\n').map(line => !line.trim() ? '' : barred(line) ? codeTag(line, node) : '`' + line + '`').join('\n') });
  service.addRule('tableCodeSpan', { filter: node => name(node) === 'code' && !node.closest('pre') && barred(node.textContent) && node.closest('td, th') && inTable(node), replacement: (content, node) => codeTag(node.textContent, node) });
  service.addRule('table', {
    filter: node => name(node) === 'table' && gridOf(node),
    replacement: (content, node) => {
      const grid = gridOf(node), first = grid[0].filter(Boolean);
      const header = name(node.rows[0].parentNode) === 'thead' || first.length > 0 && first.every(cell => name(cell) === 'th');
      const align = grid[0].map((cell, x) => { const from = grid.find(row => row[x])?.[x]; return (from?.getAttribute('align') || from?.style.textAlign || '').toLowerCase(); });
      const caption = node.caption && texts.get(node.caption);
      const table = markdownTable(grid.map(row => row.map(cell => cell && texts.get(cell) || '')), { header, align, escaped: !plain });
      return `\n\n${caption ? caption + '\n\n' : ''}${isStruck(node) ? done(table) : table}\n\n`;
    },
  });
  return written(service.turndown(withoutEmptyParts(source))).replaceAll(DONE, '');
}
