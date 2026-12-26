// Formatting inside the paragraphs and table cells of the PDFs that documentPDF() in src/tools/business.js writes: bold,
// italic, struck through, underlined, code, raised and lowered characters, and links that can be clicked.
//
//   const styles = textStyles();
//   const text = 'Only ' + styles.mark('100', { strike: true }) + ' 80 Euro at ' + styles.mark('our shop', { link: 'https://example.com/' });
//   await documentPDF([{ text }], { styles });
//
// A style is { bold, italic, strike, underline, code, rise: 'super' or 'sub', link }. A link is a full address or "#" with one
// of the `ids` of a block. mark() writes the number of the style behind every visible character, as variation selectors that
// belong to the character before them. So marked text can be joined, trimmed and broken into lines like any other text.
// styles.connect() takes all blocks. Links to places that they do not have then look like ordinary text.
//
// No page access.
import { inOrder } from './bidi.js';
import { clusters } from './pdf-text.js';

const KEYS = ['bold', 'italic', 'strike', 'underline', 'code', 'rise', 'link'];
const FIRST = 0xe0100, COUNT = 240;
const marks = /[\u{e0100}-\u{e01ef}]+/gu, marked = /[\u{e0100}-\u{e01ef}]/u, parts = /([^\u{e0100}-\u{e01ef}]+)([\u{e0100}-\u{e01ef}]*)/gu;
export const withoutMarks = text => text.replace(marks, '');
// The id among `places`, a Set or a Map, that a link to #id leads to. Converters put "doc-" in front of the ids of headings.
const placeOf = (id, places) => [id, 'doc-' + id, id.toLowerCase(), 'doc-' + id.toLowerCase()].find(name => places.has(name));
// As on a web page, #top leads to the beginning when no place has that name.
const isTop = link => /^#top$/i.test(link);

export function textStyles() {
  const known = new Map(), list = [];
  const read = mark => Array.from(mark, char => char.codePointAt(0) - FIRST).reduceRight((sum, digit) => sum * COUNT + digit, 0);
  return {
    places: null,
    // Links to places that none of these blocks has look like ordinary text from now on.
    connect(blocks) { this.places = new Set(blocks.flatMap(({ ids = [] }) => ids)); },
    leads(link) { return !link.startsWith('#') || !this.places || placeOf(link.slice(1), this.places) !== undefined || isTop(link); },
    mark(text, style) {
      const bare = withoutMarks(text);
      if (!KEYS.some(name => style?.[name])) return bare;
      const key = JSON.stringify(KEYS.map(name => style[name] || 0));
      if (!known.has(key)) {
        let mark = '', number = list.push(style) - 1;
        do { mark += String.fromCodePoint(FIRST + number % COUNT); number = Math.floor(number / COUNT); } while (number);
        known.set(key, mark);
      }
      const mark = known.get(key);
      return bare.replace(/\S+/g, word => { let out = ''; for (const char of clusters(word)) out += char + mark; return out; });
    },
    // The text in parts of one style each, { text, style }. Spaces have the lines and the link that both their neighbours have.
    split(text) {
      if (!marked.test(text)) return [{ text, style: {} }];
      const out = [];
      const add = (text, mark) => {
        if (!text) return;
        const last = out.at(-1), before = out.at(-2);
        if (last?.mark === mark) last.text += text;
        else if (before?.mark === mark && !/\S/.test(last.text)) { before.text += last.text + text; out.pop(); }
        else {
          const style = mark ? list[read(mark)] || {} : {};
          if (before?.mark && mark && !/\S/.test(last.text)) last.style = Object.fromEntries(['strike', 'underline', 'link'].filter(name => before.style[name] === style[name]).map(name => [name, style[name]]));
          out.push({ text, mark, style });
        }
      };
      for (const [, chars, mark] of text.matchAll(parts)) {
        const own = !mark ? '' : chars.length === 1 ? chars : [...clusters(chars)].at(-1);
        add(chars.slice(0, chars.length - own.length), '');
        add(own, mark);
      }
      return out;
    },
  };
}

// The font of pdfText() for text of this style in a paragraph whose own font is `base`.
export const faceName = (base, style) => base === 'mono' || style.code ? 'mono' : style.bold ? 'bold' : base;
const scaleOf = (base, style) => (style.code && base !== 'mono' ? .92 : 1) * (style.rise ? .65 : 1);

// The font `base` of pdfText() for marked text. It measures, wraps and draws as the font itself does. `lib` is pdf-lib, and
// `link` is called with the page, the target and the area [left, bottom, right, top] of every piece of a link.
export function styledFace(type, base, styles, lib, link) {
  const plain = type[base], blue = lib.rgb(.05, .3, .62);
  return Object.assign(Object.create(plain), {
    width(text, size = 1) {
      if (!marked.test(text)) return plain.width(text, size);
      return inOrder(styles.split(text)).reduce((sum, { text, style }) => sum + type[faceName(base, style)].width(text, size * scaleOf(base, style)), 0);
    },
    draw(page, text, { x, y, size, color, room, ...rest }) {
      if (!marked.test(text)) { plain.draw(page, text, { x, y, size, color, room, ...rest }); return; }
      if (room !== undefined) x += this.shift(text, size, room);
      for (const { text: part, style, right } of inOrder(styles.split(text))) {
        const name = faceName(base, style), face = type[name], own = size * scaleOf(base, style), width = face.width(part, own);
        const at = y + (style.rise === 'super' ? .36 : style.rise === 'sub' ? -.14 : 0) * size, isLink = Boolean(style.link) && styles.leads(style.link), ink = isLink ? blue : color;
        // There is no slanted font and no bold one for code, so letters are slanted by the page and get a thin outline.
        const outlined = name === 'mono' && style.bold;
        if (style.italic || outlined) {
          page.pushOperators(lib.pushGraphicsState(), ...(style.italic ? [lib.concatTransformationMatrix(1, 0, .2, 1, -.2 * at, 0)] : []),
            ...(outlined ? [lib.setTextRenderingMode(lib.TextRenderingMode.FillAndOutline), lib.setLineWidth(own * .04), lib.setStrokingColor(ink)] : []));
        }
        face.draw(page, part, { x, y: at, size: own, color: ink, right, ...rest });
        if (style.italic || outlined) page.pushOperators(lib.popGraphicsState());
        const line = up => page.drawLine({ start: { x, y: at + up * own }, end: { x: x + width, y: at + up * own }, thickness: Math.max(.5, own * .06), color: ink });
        if (style.strike) line(.27);
        if (style.underline || isLink) line(-.12);
        if (isLink) link(page, style.link, [x, y - size * .3, x + width, y + size]);
        x += width;
      }
    },
  });
}

// ---- Styles of a page ----

const bold = { bold: true }, italic = { italic: true }, strike = { strike: true }, underline = { underline: true }, code = { code: true };
const looks = { B: bold, STRONG: bold, I: italic, EM: italic, CITE: italic, DFN: italic, VAR: italic, S: strike, STRIKE: strike, DEL: strike, U: underline, INS: underline,
  CODE: code, KBD: code, SAMP: code, TT: code, SUP: { rise: 'super' }, SUB: { rise: 'sub' } };
// The style of an element inside one with the style `outer`. Rules in stylesheets are not read. `left.links` counts links to
// other files, which have no address of their own, and `left.targets` takes the links to places in the document.
export function styleOf(node, outer, left) {
  const own = { ...looks[node.nodeName.toUpperCase()] }, { fontWeight = '', fontStyle = '', textDecorationLine = '', verticalAlign = '' } = node.style || {};
  if (/none/.test(textDecorationLine)) { delete own.strike; delete own.underline; }
  if (/line-through/.test(textDecorationLine)) own.strike = true;
  if (/underline/.test(textDecorationLine)) own.underline = true;
  if (/^(?:bold|bolder|[6-9]\d\d|1000)$/.test(fontWeight)) own.bold = true; else if (fontWeight && !/inherit|unset/.test(fontWeight)) own.bold = false;
  if (/italic|oblique/.test(fontStyle)) own.italic = true; else if (fontStyle === 'normal') own.italic = false;
  if (/^(?:super|sub)$/.test(verticalAlign)) own.rise = verticalAlign; else if (verticalAlign === 'baseline') own.rise = '';
  if (node.nodeName.toUpperCase() === 'A' && node.hasAttribute('href')) {
    own.link = linkTarget(node.getAttribute('href'));
    if (!own.link && !/^\s*(?:#|javascript:|$)/i.test(node.getAttribute('href')) && /\S/.test(node.textContent)) left.links++;
    if (own.link.startsWith('#') && /\S/.test(node.textContent)) left.targets.push(own.link);
  }
  return Object.keys(own).length ? { ...outer, ...own } : outer;
}
const decoded = text => { try { return decodeURIComponent(text); } catch { return text; } };
// A link that works in a file: a full address, or "#" and the place in the document. '' for all others.
export function linkTarget(href) {
  const address = href.trim();
  if (address.startsWith('#')) return address.length > 1 ? '#' + decoded(address.slice(1)) : '';
  const full = address.startsWith('//') ? 'https:' + address : address;
  return /^(?:https?|ftp|mailto|tel|sms):/i.test(full) && URL.canParse(full) ? new URL(full).href : '';
}
// What the note of a PDF says about links that are ordinary text in it: `links` counts those to other files, `lost` those to
// places that the document does not have. '' if there are none.
export const linksNote = ({ links = 0, lost = 0 }) => [
  links && `${links === 1 ? '1 link to another file is' : links + ' links to other files are'} ordinary text in the PDF.`,
  lost && `${lost === 1 ? '1 link leads to a place that was not found in the document and is' : lost + ' links lead to places that were not found in the document and are'} ordinary text in the PDF.`,
].filter(Boolean).join(' ');
// Adds the links that draw() has met, { page, target, area }. `places` holds the page and height of every id of a block.
export function addLinks(document, links, places, lib) {
  const { context } = document, { PDFHexString, PDFName } = lib, first = document.getPage(0), long = new Map();
  const action = target => {
    const ascii = Array.from(new TextEncoder().encode(target), byte => byte.toString(16).padStart(2, '0')).join('');
    return { Type: 'Action', S: 'URI', URI: PDFHexString.of(ascii) };
  };
  // Every line of a link is an area of its own. A long address is in the file once, and not again for each of its lines.
  const actionOf = target => {
    if (target.length < 1000) return action(target);
    if (!long.has(target)) long.set(target, context.register(context.obj(action(target))));
    return long.get(target);
  };
  for (const { page, target, area } of links) {
    const found = target.startsWith('#') && (places.get(placeOf(target.slice(1), places)) || isTop(target) && { page: first, y: first.getHeight() });
    if (target.startsWith('#') && !found) continue;
    page.node.addAnnot(context.register(context.obj({
      Type: 'Annot', Subtype: 'Link', Rect: area.map(value => Math.round(value * 100) / 100), Border: [0, 0, 0], F: 4,
      ...(found ? { Dest: [found.page.ref, PDFName.of('XYZ'), null, found.y, null] } : { A: actionOf(target) }),
    })));
  }
}
