// Shows Markdown or HTML documents inside the app and prepares them for download.
//
// showMarkdown() and showHtml() return HTML for an element with the class "shown-document". The
// document's buttons, forms, classes and stylesheets are left out, its ids get the prefix "doc-",
// and openShownLink(), which src/main.js registers once, handles every click inside it.
// exportMarkdown() and exportMarkdownParts() return HTML for a separate file and keep everything except scripts.
// Only headingIds(), markdownTable() and htmlToMarkdown() for text without tables work without a browser.
import { splitFrontmatter } from './frontmatter.js';

const PREFIX = 'doc-';
const inert = html => new DOMParser().parseFromString(html, 'text/html');
const name = node => node.localName?.toLowerCase();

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
async function markdownBody(source) {
  const { marked } = await import('marked');
  const [, body] = await splitFrontmatter(source);
  return marked.parse(body.replace(/^\uFEFF/, ''));
}
// In ordinary text these characters would start a tag or an entity. The rest of either may be in the next element.
const TAG_START = /<(?=[a-z/!?]|$)/gi, ENTITY_START = /&(?=(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);)/gi;
const escapeMarkup = text => text.replace(TAG_START, '\\<').replace(ENTITY_START, '\\&').replace(/&$/, '\\&')
  // Readers that turn plain web addresses into links take the backslash for a part of the address, so such a word must not become a link.
  .replace(/\S+/g, word => /\\[<&]/.test(word) ? word.replace(/:(?=\/\/)|(?<=www)\./gi, '\\$&') : word);
// Backslashes would become a part of a web address in the text, because readers make a link of it as it stands.
const bareAddresses = text => text.replace(/(?:https?:\/\/|www\.)\S+/gi, address => (/\\[<&]/.test(address) ? address : address.replace(/\\([\\*_[\]`])/g, '$1')));
function addHeadingIds(body, nextId = headingIds()) {
  for (const heading of body.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    const id = nextId(heading.textContent);
    if (!id || heading.id === id) continue;
    if (!heading.id) heading.id = id;
    else { const anchor = body.ownerDocument.createElement('a'); anchor.id = id; heading.prepend(anchor); }
  }
}

// Returns [{ level, id, label }] for every heading, with the label written as Markdown for use as link text.
export async function markdownHeadings(source) {
  const nextId = headingIds();
  const marks = { code: '`', strong: '**', b: '**', em: '*', i: '*', del: '~~', s: '~~' };
  const escaped = text => escapeMarkup(text.replace(/[\\`*[\]]/g, '\\$&')).replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_').replace(/\s+/g, ' ');
  const label = node => [...node.childNodes].map(child => {
    if (child.nodeType === 3) return escaped(child.data);
    if (child.nodeType !== 1) return '';
    if (name(child) === 'code') {
      const fence = '`'.repeat(Math.max(0, ...(child.textContent.match(/`+/g) || []).map(run => run.length)) + 1);
      return fence.length > 1 ? `${fence} ${child.textContent} ${fence}` : '`' + child.textContent + '`';
    }
    const inside = label(child), mark = marks[name(child)];
    return mark && inside.trim() ? mark + inside + mark : inside;
  }).join('');
  return [...inert(await markdownBody(source)).querySelectorAll('h1, h2, h3, h4, h5, h6')]
    .map(heading => ({ level: Number(heading.localName[1]), id: nextId(heading.textContent), label: label(heading).trim() }))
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
const linkOf = node => node.getAttribute('href') ?? node.getAttribute('xlink:href') ?? '';

// source: HTML text or an element of an inert document, which is changed.
// options.ids      prefix for this part's ids, needed when several parts are shown together
// options.link     address => '#id' of a place in the shown document, or undefined
// options.picture  address => data or blob address of a picture that travels with the document, or undefined
export async function showHtml(source, { ids = '', link, picture } = {}) {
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

  const clean = purifier.sanitize(body, {
    RETURN_DOM: true, ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTRIBUTES, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, SANITIZE_DOM: false,
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|sms|blob):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i,
  });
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

export async function showMarkdown(source, options) {
  const { body } = inert(await markdownBody(source));
  addHeadingIds(body);
  return showHtml(body, options);
}

async function exportBody(html, nextId) {
  const { default: purifier } = await import('dompurify');
  const body = purifier.sanitize(html, { RETURN_DOM: true, FORCE_BODY: true, SANITIZE_DOM: false });
  addHeadingIds(body, nextId);
  return body.innerHTML;
}
export const exportMarkdown = async source => exportBody(await markdownBody(source));
// For one document in several parts. Heading ids are unique across the parts, "[name]: address" lines count
// for all of them, and parts that show nothing are left out.
export async function exportMarkdownParts(parts) {
  const { Lexer, marked } = await import('marked');
  let links = {};
  const read = part => { const lexer = new Lexer(); Object.assign(lexer.tokens.links, links); return lexer.lex(part.replace(/^\uFEFF/, '')); };
  for (const part of parts) links = { ...read(part).links };
  const nextId = headingIds(), shown = [];
  for (const part of parts) shown.push(await exportBody(marked.parser(read(part)), nextId));
  return shown.filter(html => html.trim());
}

// Click handler for the whole page. Nothing outside a shown document learns about clicks inside it.
// "#" links scroll to their target, web links open in a new tab, all other links do nothing.
export function openShownLink(event) {
  const shown = event.target.closest?.('.shown-document');
  if (!shown) return;
  const anchor = event.target.closest('a');
  if (!anchor && event.target.closest('th[data-sortable]')) return; // The app itself makes result tables sortable.
  event.stopImmediatePropagation();
  // "auxclick" also reports the right button, which only opens the context menu.
  if (!anchor || !shown.contains(anchor) || event.type === 'auxclick' && event.button !== 1) return;
  const href = linkOf(anchor).trim();
  if (!href.startsWith('#')) {
    if (/^(?:mailto|tel|sms):/i.test(href) || /^https?:/i.test(href) && anchor.getAttribute('target') === '_blank') return;
    event.preventDefault();
    if (/^https?:/i.test(href)) window.open(href, '_blank', 'noopener,noreferrer');
    return;
  }
  event.preventDefault();
  let id = href.slice(1);
  try { id = decodeURIComponent(id); } catch { /* A plain "%" in the address. */ }
  const find = value => value && shown.querySelector('#' + CSS.escape(PREFIX + value));
  const target = find(id) || find(id.toLowerCase()) || (/^(?:top)?$/i.test(id) ? shown : null);
  if (!target) return;
  for (let box = target.closest('details:not([open])'); box; box = box.parentElement?.closest('details:not([open])')) box.open = true;
  if (target === shown) shown.scrollTop = 0;
  target.scrollIntoView({ block: 'start' });
  if (!target.matches('a[href], summary')) target.tabIndex = -1;
  target.focus({ preventScroll: true });
}

const SKIPPED = new Set(['script', 'style', 'noscript', 'template', 'head', 'title']);
const BLOCKS = 'address, article, aside, blockquote, body, center, dd, details, dialog, dir, div, dl, dt, fieldset, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, '
  + 'header, hgroup, hr, legend, li, main, menu, nav, ol, optgroup, option, p, pre, search, section, summary, table, tbody, tfoot, thead, tr, caption, ul';
const BLOCK_NAMES = new Set(BLOCKS.split(', '));

// The text a reader sees: blocks on their own lines, paragraphs apart, tabs between table cells, no code from scripts or styles.
export function readableText(source) {
  const root = typeof source === 'string' ? inert(source).body : source;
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

// An aligned Markdown table. Cells hold text in which "|" is not yet escaped. escaped: true means that their backslashes are.
// Without a header the first line stays blank, because Markdown tables must have one. aligned: false adds no spaces, for
// long tables in which one long cell would widen every row.
export function markdownTable(rows, { header = true, align = [], escaped = false, aligned = true } = {}) {
  // Only an odd number of backslashes keeps a bar inside its cell.
  const bar = (_, slashes) => (escaped ? slashes + (slashes.length % 2 ? '\\' : '') : slashes + slashes) + '\\|';
  const cells = rows.map(row => row.map(cell => cell.trim().replace(/(\\*)\|/g, bar).replace(/\s*[\r\n]\s*/g, '<br>')));
  const width = cells.reduce((most, row) => Math.max(most, row.length), 0);
  if (!header) cells.unshift([]);
  const widths = Array.from({ length: width }, (_, x) => cells.reduce((most, row) => Math.max(most, (row[x] || '').length), 3));
  const line = row => '| ' + widths.map((size, x) => (row[x] || '').padEnd(aligned ? size : 0)).join(' | ') + ' |';
  const rule = widths.map(size => aligned ? size : 3).map((size, x) => align[x] === 'center' ? ':' + '-'.repeat(size - 2) + ':' : align[x] === 'right' ? '-'.repeat(size - 1) + ':' : '-'.repeat(size));
  return [line(cells[0] || []), '| ' + rule.join(' | ') + ' |', ...cells.slice(1).map(line)].join('\n');
}

// HTML to Markdown with tables. plain: true is for text files: no backslashes, pictures as their description.
export async function htmlToMarkdown(source, { plain = false, ...options } = {}) {
  const { default: Turndown } = await import('turndown');
  const service = new Turndown({ headingStyle: 'atx', codeBlockStyle: 'fenced', ...options });
  service.remove(['script', 'style']);
  if (plain) {
    service.escape = text => text;
    service.addRule('pictureText', { filter: 'img', replacement: (content, node) => node.getAttribute('alt') || '' });
    service.addRule('bookLink', { filter: node => name(node) === 'a' && !/^https?:/i.test(node.getAttribute('href') || ''), replacement: content => content });
  } else {
    const { escape, options: { rules } } = service;
    const escaped = text => escapeMarkup(escape(text));
    service.escape = text => bareAddresses(escaped(text));
    // Markdown reads entities in addresses, titles and descriptions as well.
    const attributes = node => ({ getAttribute: key => {
      const value = node.getAttribute(key)?.replace(ENTITY_START, '&amp;');
      return key === 'alt' ? value?.replace(TAG_START, '&lt;') : value;
    } });
    service.addRule('pictureAttributes', { filter: rules.image.filter, replacement: (content, node) => rules.image.replacement(content, attributes(node)) });
    // An address inside a link does not become one itself, so its backslashes stay. Code has none.
    service.addRule('linkAttributes', { filter: rules.inlineLink.filter, replacement: (content, node) => rules.inlineLink.replacement(node.children.length || node.isCode ? content : escaped(node.textContent.trim()), attributes(node)) });
  }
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
  service.addRule('tableCell', { filter: node => ['td', 'th', 'caption'].includes(name(node)) && inTable(node), replacement: (content, node) => { texts.set(node, content.trim()); return content; } });
  // Backticks cannot hold a backslash before a bar inside a table, a <code> tag can.
  const barred = text => !plain && text.includes('\\|');
  const codeTag = text => `<code>${service.escape(text)}</code>`;
  service.addRule('tableCode', { filter: node => name(node) === 'pre' && node.closest('td, th') && inTable(node), replacement: (content, node) => node.textContent.replace(/\n$/, '').split('\n').map(line => !line.trim() ? '' : barred(line) ? codeTag(line) : '`' + line + '`').join('\n') });
  service.addRule('tableCodeSpan', { filter: node => name(node) === 'code' && !node.closest('pre') && barred(node.textContent) && node.closest('td, th') && inTable(node), replacement: (content, node) => codeTag(node.textContent) });
  service.addRule('table', {
    filter: node => name(node) === 'table' && gridOf(node),
    replacement: (content, node) => {
      const grid = gridOf(node), first = grid[0].filter(Boolean);
      const header = name(node.rows[0].parentNode) === 'thead' || first.length > 0 && first.every(cell => name(cell) === 'th');
      const align = grid[0].map((cell, x) => { const from = grid.find(row => row[x])?.[x]; return (from?.getAttribute('align') || from?.style.textAlign || '').toLowerCase(); });
      const caption = node.caption && texts.get(node.caption);
      return `\n\n${caption ? caption + '\n\n' : ''}${markdownTable(grid.map(row => row.map(cell => cell && texts.get(cell) || '')), { header, align, escaped: !plain })}\n\n`;
    },
  });
  return service.turndown(source);
}
