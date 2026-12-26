// Makes an EPUB 3 book from Markdown.
//
//   const { blob, titles, missing } = await makeEpub({ title, author, language, markdown, cover });
//
// Every "# " heading starts a chapter. `titles` are the names of the chapters, `missing` counts pictures that are not in the
// text itself and so cannot be in the book. `cover` is { data, type } with the bytes of a PNG or JPEG, or null. Needs a browser.
import { nameCounter } from './file-names.js';
import { splitFrontmatter } from './frontmatter.js';
import { shortenLong } from './long-words.js';
import { checkMarkup } from './markup-depth.js';
import { longWork } from './long-work.js';
import { exportMarkdownParts } from './render.js';
import { fromBase64 } from '../tools/schema.js';

const xhtml = 'http://www.w3.org/1999/xhtml';
// Characters that XML does not allow at all.
const cleaned = text => text.replace(/[^\t\n\r\x20-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '');
const escaped = text => cleaned(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const extensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' };

// The parts of a text that start with a "# " heading, and what stands before the first one. Lines in a code block do not
// count, and a settings block at the start is left out.
export async function splitChapters(markdown, context) {
  const [, body] = await splitFrontmatter(markdown, context);
  return longWork('markdownChapters', [body.replace(/^\uFEFF/, '')], context);
}

// The language a text is most likely in, by its script. Latin letters say nothing, so they count as English.
export function languageOf(source) {
  // Without long words and data: addresses, which are no words of any language and hundreds of MB to count.
  const text = shortenLong(source).text.replace(/"data:[^"]*"|'data:[^']*'|data:[^\s"'()<>]*/gi, '');
  const share = script => (text.match(new RegExp(`\\p{Script=${script}}`, 'gu')) || []).length;
  const counts = { en: share('Latin'), ru: share('Cyrillic'), el: share('Greek'), ko: share('Hangul'), zh: share('Han'), ar: share('Arabic'), he: share('Hebrew'), th: share('Thai'), hi: share('Devanagari') };
  const kana = share('Hiragana') + share('Katakana');
  if (kana) { counts.ja = kana + counts.zh; counts.zh = 0; }
  const [best] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best === 'ru' && /[іїєґ]/i.test(text) ? 'uk' : best;
}

// A new identifier for a book. crypto.randomUUID() is missing over plain HTTP.
export function bookIdentifier() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return 'urn:uuid:' + hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

const renamed = { center: 'div', font: 'span', marquee: 'span', big: 'span', tt: 'code', strike: 's' };
const outdated = /^(?:align|background|bgcolor|border|cellpadding|cellspacing|char|charoff|clear|color|compact|face|frame|hspace|name|noshade|nowrap|rules|size|sizes|srcset|target|valign|vspace)$/;
const isOutdated = ({ localName }, name) => outdated.test(name) || (name === 'type' && !['input', 'ol', 'button'].includes(localName)) || (/^(?:width|height)$/.test(name) && /^(?:table|t[dhr]|col|hr|pre)$/.test(localName));
// Turns the HTML of the chapters into elements that the rules for books allow, with links and pictures that work inside the book.
function chapterBodies(chapters, addPicture) {
  for (const html of chapters) checkMarkup(html, { lines: false });
  const bodies = chapters.map(html => new DOMParser().parseFromString(html, 'text/html').body);
  const places = new Map(), taken = new Set(), freeId = nameCounter({ write: (id, number) => `${id}-${number}` });
  let missing = 0;
  const swap = (node, tag) => {
    const made = node.ownerDocument.createElement(tag);
    for (const { name, value } of [...node.attributes]) made.setAttribute(name, value);
    made.append(...node.childNodes);
    node.replaceWith(made);
  };
  for (const [i, body] of bodies.entries()) {
    for (const node of body.querySelectorAll('style, link, meta, base, source, track, map, dialog')) node.remove();
    for (const node of body.querySelectorAll('audio, video')) node.replaceWith(node.getAttribute('src') || '');
    for (const node of body.querySelectorAll('picture')) node.replaceWith(...node.childNodes);
    for (const [tag, other] of Object.entries(renamed)) for (const node of body.querySelectorAll(tag)) swap(node, other);
    for (const node of body.querySelectorAll('*')) {
      const id = node.id || (node.localName === 'a' && node.getAttribute('name')) || '', align = node.getAttribute('align'), inDrawing = node.closest('svg, math');
      for (const { name } of [...node.attributes]) {
        if (inDrawing ? !/^(?:xlink:)?[A-Za-z_][\w.-]*$/.test(name) : !/^[A-Za-z_][\w.-]*$/.test(name) || isOutdated(node, name)) node.removeAttribute(name);
      }
      if (/^(?:left|right|center|justify)$/i.test(align || '') && !inDrawing) node.style.textAlign = align.toLowerCase();
      if (!id) continue;
      // Identifiers in a book cannot start with a digit or hold signs.
      const plain = 'h-' + id.replace(/[^\p{L}\p{N}_.-]/gu, '-');
      const free = freeId(plain, other => taken.has(other));
      taken.add(free);
      node.id = free;
      if (!places.has(id)) places.set(id, [i, free]);
    }
  }
  for (const [i, body] of bodies.entries()) {
    for (const link of body.querySelectorAll('a[href], area[href]')) {
      const href = link.getAttribute('href').trim();
      if (/^(?:https?|mailto|tel):/i.test(href) && URL.canParse(href)) { link.setAttribute('href', new URL(href).href); continue; }
      let id = href.slice(1);
      try { id = decodeURIComponent(id); } catch { /* A plain "%" in the address. */ }
      const place = href.startsWith('#') && (places.get(id) || places.get(id.toLowerCase()));
      if (place) link.setAttribute('href', `${place[0] === i ? '' : `chap${place[0] + 1}.xhtml`}#${place[1]}`);
      else link.removeAttribute('href');
    }
    for (const node of body.querySelectorAll('svg image')) { if (!/^data:image\/(?:png|jpeg|gif);/i.test(node.getAttribute('href') || node.getAttribute('xlink:href') || '')) { node.remove(); missing++; } }
    for (const image of body.querySelectorAll('img')) {
      const alt = image.getAttribute('alt') || '', name = addPicture(image.getAttribute('src') || '');
      if (name) { image.setAttribute('src', name); image.setAttribute('alt', alt); continue; }
      missing++;
      image.replaceWith(alt ? `[${alt}]` : '');
    }
  }
  return { bodies, missing };
}
const serialized = body => {
  const page = document.implementation.createDocument(xhtml, 'body');
  page.documentElement.append(...[...body.childNodes].map(node => page.importNode(node, true)));
  return cleaned(new XMLSerializer().serializeToString(page).replace(/^<body[^>]*>|<\/body>$/g, ''));
};
const look = 'pre{white-space:pre-wrap}table{border-collapse:collapse}td,th{border:1px solid;padding:.2em .5em}img{max-width:100%}';

export async function makeEpub({ title, author, language, markdown, cover }, context) {
  const source = cleaned(markdown), parts = await splitChapters(source, context);
  if (!parts.length) throw new Error('Enter the text of the book. Each line that starts with "# " begins a chapter.');
  const html = await exportMarkdownParts(parts, context);
  if (!html.length) throw new Error('There is no text in these chapters.');
  const pictures = new Map();
  const addPicture = address => {
    const [, type, coded, data] = address.match(/^data:(image\/[\w.+-]+)(?:;[\w-]+=[^;,]*)*(;base64)?,([^]*)$/i) || [];
    if (!extensions[type?.toLowerCase()]) return '';
    if (!pictures.has(address)) {
      let bytes;
      try { bytes = coded ? fromBase64(decodeURIComponent(data).replace(/\s/g, '')) : new TextEncoder().encode(decodeURIComponent(data)); } catch { return ''; }
      pictures.set(address, { name: `images/picture${pictures.size + 1}.${extensions[type.toLowerCase()]}`, type: type.toLowerCase(), bytes });
    }
    return pictures.get(address).name;
  };
  const { bodies, missing } = chapterBodies(html, addPicture);
  const chapters = bodies.map((body, i) => {
    const heading = body.querySelector('h1, h2, h3, h4, h5, h6'), words = (heading?.textContent.trim() ? heading : body).textContent.replace(/\s+/g, ' ').trim();
    const has = [body.querySelector('svg') && 'svg', body.querySelector('math') && 'mathml'].filter(Boolean).join(' ');
    return { name: `chap${i + 1}.xhtml`, title: words.length > 80 ? words.slice(0, 80).replace(/\s+\S*$/, '') + '…' : words || `Chapter ${i + 1}`, body: serialized(body), has };
  });
  const tongue = escaped(language);
  const page = (name, body, extra = '') => `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="${xhtml}"${extra} xml:lang="${tongue}" lang="${tongue}"><head><title>${escaped(name)}</title><style>${look}</style></head><body>\n${body}\n</body></html>`;
  const coverName = cover && 'cover.' + extensions[cover.type];
  const manifest = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    ...chapters.map(({ name, has }, i) => `<item id="chap${i + 1}" href="${name}" media-type="application/xhtml+xml"${has ? ` properties="${has}"` : ''}/>`),
    ...[...pictures.values()].map(({ name, type }, i) => `<item id="picture${i + 1}" href="${name}" media-type="${type}"/>`),
    ...(cover ? [`<item id="cover" href="${coverName}" media-type="${cover.type}" properties="cover-image"/>`] : []),
  ].join('\n');
  const opf = `<?xml version="1.0" encoding="UTF-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">\n<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n<dc:identifier id="bookid">${bookIdentifier()}</dc:identifier>\n<dc:title>${escaped(title)}</dc:title>\n<dc:creator>${escaped(author)}</dc:creator>\n<dc:language>${tongue}</dc:language>\n<meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta>\n</metadata>\n<manifest>\n${manifest}\n</manifest>\n<spine>\n${chapters.map((_, i) => `<itemref idref="chap${i + 1}"/>`).join('\n')}\n</spine>\n</package>`;
  const nav = page('Contents', `<nav epub:type="toc"><h1>Contents</h1><ol>${chapters.map(({ name, title }) => `<li><a href="${name}">${escaped(title)}</a></li>`).join('')}</ol></nav>`, ' xmlns:epub="http://www.idpf.org/2007/ops"');

  const { ZipWriter, BlobWriter, TextReader, Uint8ArrayReader } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/epub+zip'), { useWebWorkers: false, extendedTimestamp: false });
  // The rules ask for this entry first, stored as it is and without additional fields.
  await writer.add('mimetype', new TextReader('application/epub+zip'), { level: 0, dataDescriptor: false });
  await writer.add('META-INF/container.xml', new TextReader('<?xml version="1.0"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'));
  await writer.add('OEBPS/content.opf', new TextReader(opf));
  await writer.add('OEBPS/nav.xhtml', new TextReader(nav));
  for (const { name, title, body } of chapters) await writer.add('OEBPS/' + name, new TextReader(page(title, body)));
  for (const { name, bytes } of pictures.values()) await writer.add('OEBPS/' + name, new Uint8ArrayReader(bytes));
  if (cover) await writer.add('OEBPS/' + coverName, new Uint8ArrayReader(new Uint8Array(cover.data)));
  return { blob: await writer.close(), titles: chapters.map(chapter => chapter.title), missing };
}
