// Whole pages and stored objects of PDF files, for the PDF tools and PDF Studio.
//
//   openPdf(bytes)               opens a file for changes, with its title and author also if it is made for fast web view
//   assemblePdf(pages, options)  puts pages from one or more documents into a new document, together with the form fields,
//                                bookmarks, page labels, tags and layers that belong to them, and nothing of other pages
//   pageView(page)               what the reader sees of a page, and how that maps to coordinates in the file
//   drawOnView(page, draw)       draws on a page as the reader sees it
//   embedView(document, from, index)   makes a page of another document drawable
//   drawFormValues, flattenForm   draw the current values of form fields, and make them part of the page
//   drawChangedFields(document)   draws the fields that were filled in, in any script; call it before saving
//   removeMetadata, removeScripts, removeAttachments, removeUnused   take objects out of the file, not only their links
//   eachDictionary(document, visit)   goes through every dictionary in the file
//   metadataTest(document)       which of these dictionaries have XMP metadata
//   attachedFiles, attachFiles    read the files inside a PDF, and add some
//   encryptionOf(bytes)           how a file is encrypted, also without its password
//
// Documents and pages are those of pdf-lib. Nothing here needs a browser, except the fonts for form values with letters
// outside Western European.
import { nameCounter } from './file-names.js';
import { loadProblem } from './loading.js';
import { hasRight, isRight, mirrored, paragraph, runs } from './bidi.js';
import { missingNote, pdfText, PICTURES_NOTE } from './pdf-text.js';
import { characters } from './words.js';

let library;
const load = async () => {
  if (library) return library;
  const lib = await import('pdf-lib');
  if (!library) { readLowercaseNames(lib.PDFName); readWholeStreams(lib); keepNameTexts(lib.PDFName); }
  return (library = lib);
};
// Names can hold any byte as two hexadecimal digits. pdf-lib knows only capital ones, so /F#c4 became another name, and
// the page did not find its font any more.
function readLowercaseNames(PDFName) {
  const { of } = PDFName;
  PDFName.of = name => of(name.replace(/#[\da-f]{2}/gi, code => code.toUpperCase()));
}
// There is one object for each name, and copying a page asks for the text of the same few names again and again.
function keepNameTexts({ prototype }) {
  const { decodeText } = prototype, texts = new WeakMap();
  prototype.decodeText = function () {
    let text = texts.get(this);
    if (text === undefined) texts.set(this, (text = decodeText.call(this)));
    return text;
  };
}
// The dictionary of a stream says how long it is, often through another object that stands behind it. pdf-lib then looked for
// the next "endstream" and took a line break before it for a separator. If the data ended with such a byte, it was cut off.
// Data that holds the word "stream" itself, such as the text of a page, even took the next object with it.
const lateLengths = new WeakMap(); // streams of a document for which no length that was known when they were read fits
function readWholeStreams({ PDFName, PDFNumber, PDFObjectParser, PDFRawStream, PDFRef }) {
  const { prototype } = PDFObjectParser, { parseDict, parseDictOrStream, findEndOfStreamFallback } = prototype, key = PDFName.of('Length');
  prototype.parseDict = function () { return (this.lastDict = parseDict.call(this)); };
  prototype.findEndOfStreamFallback = function (from) {
    const ref = this.lastDict?.get(key), start = this.bytes.offset(), { bytes } = this.bytes;
    if (ref instanceof PDFRef) {
      // In a file with appended changes the number read so far can belong to an older version of the stream.
      const held = this.context.lookup(ref), next = length => streamEnd(bytes, start + length);
      let length = held instanceof PDFNumber ? held.asNumber() : undefined;
      if (!next(length)) length = [...(this.bytes.lengths ??= storedNumbers(bytes)).get(ref.objectNumber) || []].find(next);
      if (length !== undefined) { this.bytes.moveTo(next(length)); return start + length; }
      this.late = { ref, start, bytes };
    }
    return findEndOfStreamFallback.call(this, from);
  };
  prototype.parseDictOrStream = function () {
    this.late = undefined; // also when the stream before this one could not be read
    const found = parseDictOrStream.call(this), { late } = this;
    this.late = undefined;
    if (late && found instanceof PDFRawStream) {
      if (!lateLengths.has(this.context)) lateLengths.set(this.context, []);
      lateLengths.get(this.context).push({ ...late, stream: found });
    }
    return found;
  };
}
// The length, or only its last version, can be stored in an object stream that is read later.
function setLateLengths(context) {
  for (const { ref, start, bytes, stream } of lateLengths.get(context) || []) {
    const end = start + context.lookup(ref)?.asNumber?.();
    if (streamEnd(bytes, end)) stream.contents = bytes.slice(start, end);
  }
  lateLengths.delete(context);
}
const isBlank = byte => byte === 32 || byte === 10 || byte === 13 || byte === 9 || byte === 12 || byte === 0;
const isDigit = byte => byte >= 48 && byte <= 57;
const wordAt = (bytes, at, word) => { for (let i = 0; i < word.length; i++) if (bytes[at + i] !== word.charCodeAt(i)) return false; return true; };
// The place behind the word "endstream" if data can end here, or 0.
function streamEnd(bytes, at) {
  if (!(at >= 0 && at < bytes.length)) return 0;
  while (isBlank(bytes[at])) at++;
  return wordAt(bytes, at, 'endstream') ? at + 9 : 0;
}
// The objects of a file that are only a number: every version of each, by the number of the object.
function storedNumbers(bytes) {
  const found = new Map();
  for (let i = bytes.indexOf(106); i >= 0; i = bytes.indexOf(106, i + 1)) { // the j of "12 0 obj 345 endobj"
    if (bytes[i - 1] !== 98 || bytes[i - 2] !== 111 || !isBlank(bytes[i - 3])) continue;
    let at = i + 1, value = 0, from = i - 3;
    while (isBlank(bytes[at])) at++;
    const first = at;
    for (; isDigit(bytes[at]); at++) value = value * 10 + bytes[at] - 48;
    if (at === first) continue;
    while (isBlank(bytes[at])) at++;
    if (!wordAt(bytes, at, 'endobj')) continue;
    while (isBlank(bytes[from])) from--;
    while (isDigit(bytes[from])) from--;
    if (!isBlank(bytes[from])) continue;
    while (isBlank(bytes[from])) from--;
    let number = 0;
    for (let unit = 1; isDigit(bytes[from]); unit *= 10) number += (bytes[from--] - 48) * unit;
    found.set(number, (found.get(number) || new Set()).add(value));
  }
  return found;
}

// ---- Opening ----

// The trailer of a file says where its title and author are, and whether it is encrypted. A file for fast web view has two
// trailers. The first one counts, because the end of the file points to it. pdf-lib keeps what the last one says, and that
// one mostly says nothing about them if it is stored as a stream.
export async function openPdf(bytes) {
  const lib = await load();
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const trailer = lastTrailer(lib, data);
  const stated = name => trailer?.get(lib.PDFName.of(name));
  let document;
  try { document = await lib.PDFDocument.load(data, { updateMetadata: false }); }
  catch (error) { throw stated('Encrypt') ? new lib.EncryptedPDFError() : error; }
  const { context } = document;
  setLateLengths(context);
  if (context.lookup(stated('Encrypt'))) throw new lib.EncryptedPDFError();
  for (const name of ['Info', 'ID']) context.trailerInfo[name] ||= stated(name);
  return document;
}

// Tells how a file is encrypted: null if it is not, or else for example 'AES-256', and '' if that cannot be told.
export async function encryptionOf(bytes) {
  const lib = await load();
  const held = (lastTrailer(lib, bytes) ?? encryptedTrailer(lib, bytes))?.get(lib.PDFName.of('Encrypt'));
  if (!held || held === lib.PDFNull) return null;
  const dict = held instanceof lib.PDFRef ? storedObject(lib, bytes, held) : held;
  if (!(dict instanceof lib.PDFDict)) return '';
  const number = name => { const value = dict.get(lib.PDFName.of(name)); return value instanceof lib.PDFNumber ? value.asNumber() : 0; };
  const name = (from, key) => { const value = from?.get?.(lib.PDFName.of(key)); return value instanceof lib.PDFName ? value.decodeText() : ''; };
  if (name(dict, 'Filter') !== 'Standard') return 'certificate or another program';
  const version = number('V');
  if (version < 4) return `RC4, ${version === 1 ? 40 : number('Length') || 40} bits`;
  const kind = name(dict.get(lib.PDFName.of('CF'))?.get?.(lib.PDFName.of(name(dict, 'StmF') || 'StdCF')), 'CFM');
  return { V2: 'RC4, 128 bits', AESV2: 'AES-128', AESV3: 'AES-256' }[kind] || '';
}
// The last trailer that names an encryption, for files whose end does not lead to one.
function encryptedTrailer({ PDFContext, PDFDict, PDFName, PDFObjectParser, PDFStream }, bytes) {
  const places = [...new TextDecoder('latin1').decode(bytes).matchAll(/\btrailer\b|\bobj(?=\s*<<[^>]{0,300}\/XRef\b)/g)].map(match => match.index + match[0].length);
  for (const at of places.reverse()) {
    try {
      const found = PDFObjectParser.forBytes(bytes.subarray(at), PDFContext.create()).parseObject(), dict = found instanceof PDFStream ? found.dict : found;
      if (dict instanceof PDFDict && dict.has(PDFName.of('Encrypt'))) return dict;
    } catch { /* Damaged as well. */ }
  }
  return null;
}
// The last object with this number that is not inside another object.
function storedObject({ PDFContext, PDFObjectParser }, bytes, ref) {
  const head = `${ref.objectNumber} ${ref.generationNumber} obj`;
  for (let i = bytes.length - head.length; i > 0; i--) {
    if (bytes[i] !== head.charCodeAt(0) || (bytes[i - 1] >= 48 && bytes[i - 1] <= 57)) continue;
    if (![...head].every((char, at) => bytes[i + at] === char.charCodeAt(0))) continue;
    try { return PDFObjectParser.forBytes(bytes.subarray(i + head.length), PDFContext.create()).parseObject(); } catch { return null; }
  }
  return null;
}

// The dictionary behind the last "startxref", or null if the file is damaged there.
function lastTrailer({ PDFContext, PDFDict, PDFObjectParser, PDFStream }, bytes) {
  const text = (from, length) => new TextDecoder('latin1').decode(bytes.subarray(from, from + length));
  const isAt = (word, from) => bytes[from] === word.charCodeAt(0) && text(from, word.length) === word;
  let end = bytes.length - 1;
  while (end >= 0 && !isAt('startxref', end)) end--;
  const stated = end < 0 ? null : text(end + 9, 40).match(/^\s*(\d+)/);
  if (!stated) return null;
  // Places count from the start of the PDF. Some files have a few other bytes before it.
  let start = 0;
  while (start < 1024 && !isAt('%PDF-', start)) start++;
  for (const from of [Number(stated[1]), Number(stated[1]) + start]) {
    const head = text(from, 40).match(/^\s*(xref|\d+\s+\d+\s+obj)/);
    if (!head) continue;
    let at = from + head[0].length;
    if (head[1] === 'xref') { while (at < bytes.length && !isAt('trailer', at)) at++; at += 7; }
    try {
      const found = PDFObjectParser.forBytes(bytes.subarray(at), PDFContext.create()).parseObject();
      return found instanceof PDFStream ? found.dict : found instanceof PDFDict ? found : null;
    } catch { return null; }
  }
  return null;
}

// ---- What the reader sees ----

// Matrices are PDF matrices [a, b, c, d, e, f]. chain(m, n) applies m first.
export const chain = ([a, b, c, d, e, f], [g, h, i, j, k, l]) =>
  [a * g + b * i, a * h + b * j, c * g + d * i, c * h + d * j, e * g + f * i + k, e * h + f * j + l];
const invert = ([a, b, c, d, e, f]) => {
  const size = a * d - b * c;
  return [d / size, -b / size, -c / size, a / size, (c * f - d * e) / size, (b * e - a * f) / size];
};
const at = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f];
const around = points => {
  const xs = points.map(point => point[0]), ys = points.map(point => point[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const corners = ([left, bottom, right, top]) => [[left, bottom], [right, bottom], [left, top], [right, top]];

function readBox(context, value) {
  const list = context.lookup(value)?.asArray?.().map(item => context.lookup(item)?.asNumber?.());
  if (!(list?.length >= 4) || !list.slice(0, 4).every(Number.isFinite)) return null;
  const box = around([[list[0], list[1]], [list[2], list[3]]]);
  return box[2] > box[0] && box[3] > box[1] ? box : null;
}

// The visible part of a page the way viewers show it: the crop box inside the media box, turned by the page's rotation.
//   width, height   size as seen, in points
//   matrix          from "as seen" coordinates (0,0 at the bottom left, y upwards) to coordinates in the file
//   toFile(x, y)    from a point as seen (0,0 at the top left, y downwards) to the file; toView goes the other way
//   areaToFile      the same for { x, y, width, height }
export function pageView(page) {
  const { node } = page;
  const { context } = node;
  const inherited = name => context.lookup(node.getInheritableAttribute(context.obj(name)));
  const media = readBox(context, inherited('MediaBox')) || [0, 0, 612, 792];
  const crop = readBox(context, inherited('CropBox')) || media;
  const cut = [Math.max(media[0], crop[0]), Math.max(media[1], crop[1]), Math.min(media[2], crop[2]), Math.min(media[3], crop[3])];
  const box = cut[2] > cut[0] && cut[3] > cut[1] ? cut : media;
  const [left, bottom, right, top] = box;
  const turn = inherited('Rotate')?.asNumber?.() || 0;
  const rotation = turn % 90 ? 0 : ((turn % 360) + 360) % 360;
  const stated = context.lookup(node.get(context.obj('UserUnit')))?.asNumber?.();
  const unit = stated > 0 ? stated : 1;
  const s = 1 / unit;
  const matrix = { 0: [s, 0, 0, s, left, bottom], 90: [0, s, -s, 0, right, bottom], 180: [-s, 0, 0, -s, right, top], 270: [0, -s, s, 0, left, top] }[rotation];
  const inverse = invert(matrix);
  const sideways = rotation % 180 === 90;
  const width = (sideways ? top - bottom : right - left) * unit;
  const height = (sideways ? right - left : top - bottom) * unit;
  const toFile = (x, y) => at(matrix, x, height - y);
  const toView = (x, y) => { const [seenX, seenY] = at(inverse, x, y); return [seenX, height - seenY]; };
  const areaToFile = area => {
    const [x, y, x2, y2] = around([toFile(area.x, area.y), toFile(area.x + area.width, area.y + area.height)]);
    return { x, y, width: x2 - x, height: y2 - y };
  };
  return { width, height, rotation, unit, box, matrix, inverse, toFile, toView, areaToFile };
}

// Calls draw(view) with the page set up as the reader sees it: 0,0 is the bottom left corner of the visible page, y goes
// up and text is upright, whatever rotation, crop box or origin the page has. The usual page.drawText and so on follow it.
export async function drawOnView(page, draw) {
  const { pushGraphicsState, popGraphicsState, concatTransformationMatrix, PDFArray, PDFName, PDFRef } = await load();
  ownContents(page, { PDFArray, PDFName, PDFRef });
  const view = pageView(page);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...view.matrix));
  try { await draw(view); } finally { page.pushOperators(popGraphicsState()); }
}

// Hides everything of a page outside an area, which is given in the coordinates of the file. Later drawings are not affected.
export async function clipPage(page, { x, y, width, height }) {
  ownContents(page, await load());
  const { context } = page.node;
  page.node.normalize();
  page.node.wrapContentStreams(context.register(context.stream(`q ${numbers([x, y, width, height])} re W n`)), context.register(context.stream('Q')));
}

// Pages can share one list of content streams. This gives a page its own before something is added to it.
function ownContents({ node }, { PDFArray, PDFName, PDFRef }) {
  const key = PDFName.of('Contents');
  const contents = node.get(key), list = node.context.lookup(contents);
  if (contents instanceof PDFRef && list instanceof PDFArray) node.set(key, list.clone());
}

// ---- Reading what belongs to the pages of a document ----

// Strings can be written as hexadecimal digits, with spaces and line breaks among them. pdf-lib misreads those.
const unbroken = value => (value?.asBytes && /^<[^]*\s/.test(value.toString()) ? value.constructor.of(value.asString().replace(/\s/g, '')) : value);
// The text of a string or name. pdf-lib does not know the mark for UTF-8, which strings can start with since PDF 2.0.
const plain = held => {
  try {
    const value = unbroken(held);
    const marked = /^(?:\xef|\\357|ef)/i.test(value?.asString?.()) && value.asBytes();
    if (marked && marked[1] === 0xbb && marked[2] === 0xbf) return new TextDecoder().decode(marked);
    return value?.decodeText?.() ?? value?.asString?.() ?? '';
  } catch { return ''; }
};
export { plain as storedText };
const rawText = value => {
  if (!value?.asBytes) return plain(value);
  let text = '';
  for (const byte of unbroken(value).asBytes()) text += String.fromCharCode(byte);
  return text;
};

// The title, author, subject and keywords of a document, or other entries. An entry that is missing is empty.
export function documentInfo(document, names = ['Title', 'Author', 'Subject', 'Keywords']) {
  const { context } = document;
  const entries = context.lookup(context.trailerInfo.Info)?.entries?.() || [];
  const found = Object.fromEntries(entries.map(([name, value]) => [name.decodeText(), plain(context.lookup(value))]));
  return Object.fromEntries(names.map(name => [name, found[name] || '']));
}

// Reads a document once so that several files can be made from it. assemblePdf accepts this or the document itself.
export async function pdfSource(document) {
  if (document instanceof Source) return document;
  return new Source(await load(), document);
}

class Source {
  constructor(lib, document) {
    // The classes of pdf-lib, reachable as this.PDFDict and so on.
    for (const [name, value] of Object.entries(lib)) if (/^(?:PDF|decodePDF|StandardFonts$|default\w+Provider$)/.test(name)) this[name] = value;
    this.document = document;
    this.context = document.context;
    this.catalog = document.catalog;
    this.pages = document.getPages();
    // Some files list a page twice. Links to it then mean the first one.
    this.indexOf = new Map(this.pages.map((page, index) => [page.ref, index]).reverse());
    this.notes = this.pages.map(page => this.list(page.node, 'Annots'));
    this.notePage = new Map();
    this.notes.forEach((notes, index) => notes.forEach(note => { if (note instanceof lib.PDFRef && !this.notePage.has(note)) this.notePage.set(note, index); }));
    this.readForm();
  }
  read(value) {
    const found = this.context.lookup(value);
    return found === this.PDFNull ? undefined : found;
  }
  raw(dict, key) { return dict?.get?.(this.PDFName.of(key)); }
  get(dict, key) { return this.read(this.raw(dict, key)); }
  dict(value) { const found = this.read(value); return found instanceof this.PDFDict ? found : null; }
  list(dict, key) { const found = this.get(dict, key); return found instanceof this.PDFArray ? found.asArray() : []; }
  name(dict, key) { const found = this.get(dict, key); return found instanceof this.PDFName ? found.decodeText() : ''; }
  number(dict, key) { return this.get(dict, key)?.asNumber?.(); }

  // Entries of a name tree or number tree as [key, value].
  tree(value, leaves, seen = new Set()) {
    const node = this.dict(value);
    if (!node || seen.has(node)) return [];
    seen.add(node);
    const own = this.list(node, leaves), entries = [];
    for (let i = 0; i + 1 < own.length; i += 2) entries.push([this.read(own[i]), own[i + 1]]);
    for (const kid of this.list(node, 'Kids')) for (const entry of this.tree(kid, leaves, seen)) entries.push(entry);
    return entries;
  }

  // The entries of a name tree of the document, for example its scripts.
  nameTree(name) {
    this.nameTrees ??= {};
    return (this.nameTrees[name] ??= this.tree(this.raw(this.dict(this.raw(this.catalog, 'Names')), name), 'Names').filter(([key]) => key));
  }
  // What is behind each name that stands for a place in the document. Older files keep these names in a dictionary.
  get byName() {
    if (this.named) return this.named;
    this.placeList = [
      ...(this.dict(this.raw(this.catalog, 'Dests'))?.entries() || []).map(([name, value]) => ({ name, text: name.decodeText(), value, old: true })),
      ...this.nameTree('Dests').map(([name, value]) => ({ name, text: rawText(name), value })),
    ];
    return (this.named = new Map(this.placeList.map(({ text, value }) => [text, value])));
  }
  // The same names by the page they lead to, in the order of the file.
  get placesOn() {
    if (this.placeMap) return this.placeMap;
    this.placeMap = new Map();
    void this.byName;
    for (const [order, place] of this.placeList.entries()) {
      const page = this.targetPage(this.destination(place.value));
      if (page == null) continue;
      if (!this.placeMap.has(page)) this.placeMap.set(page, []);
      this.placeMap.get(page).push({ ...place, order });
    }
    return this.placeMap;
  }
  // The array [page, how to show it ...] behind a destination, which can also be a name or a dictionary.
  destination(value, depth = 0) {
    const found = this.read(value);
    if (found instanceof this.PDFArray) return found;
    if (depth > 4 || !found) return null;
    if (found instanceof this.PDFDict) return this.destination(this.raw(found, 'D'), depth + 1);
    return this.destination(this.byName.get(found instanceof this.PDFName ? found.decodeText() : rawText(found)), depth + 1);
  }
  targetPage(destination) {
    if (!destination?.size()) return null;
    const first = destination.get(0);
    if (first instanceof this.PDFNumber) return this.pages[first.asNumber()] ? first.asNumber() : null;
    return this.indexOf.get(first) ?? null;
  }

  // The bookmarks as a tree of { dict, dest, action, page, had, kids }. `page` is where a bookmark leads if it does nothing
  // else, and null if that page is missing. It is undefined for all others. `had`: there are bookmarks below it.
  get bookmarks() {
    if (this.bookmarkTree) return this.bookmarkTree;
    const seen = new Set();
    const read = (first, depth) => {
      const found = [];
      for (let ref = first, dict; (dict = this.dict(ref)) && !seen.has(dict) && depth < 60; ref = this.raw(dict, 'Next')) {
        seen.add(dict);
        const kids = read(this.raw(dict, 'First'), depth + 1);
        const dest = this.raw(dict, 'Dest'), action = this.raw(dict, 'A'), jump = this.dict(action);
        const place = this.destination(dest || (this.name(jump, 'S') === 'GoTo' && !this.get(jump, 'Next') ? this.raw(jump, 'D') : undefined));
        found.push({ dict, dest, action, page: place ? this.targetPage(place) : undefined, had: Boolean(this.raw(dict, 'First')), kids });
      }
      return found;
    };
    return (this.bookmarkTree = read(this.raw(this.dict(this.raw(this.catalog, 'Outlines')), 'First'), 0));
  }
  // The bookmarks that can matter for these pages, with those above them: { kids, left }. kids(bookmark) are the ones below
  // it, or the ones at the top without an argument. `left` is the number of all others, which lead only to other pages.
  bookmarksFor(pages) {
    if (!this.bookmarkPlaces) {
      const byPage = new Map(), places = new Map();
      const visit = (list, above) => { for (const item of list) {
        places.set(item, { above, order: places.size });
        if (item.page !== null) { if (byPage.has(item.page)) byPage.get(item.page).push(item); else byPage.set(item.page, [item]); }
        visit(item.kids, item);
      } };
      visit(this.bookmarks);
      this.bookmarkPlaces = { byPage, places };
    }
    const { byPage, places } = this.bookmarkPlaces, wanted = new Set(), below = new Map();
    for (const page of [undefined, ...pages]) for (const item of byPage.get(page) || []) for (let step = item; step && !wanted.has(step); step = places.get(step).above) wanted.add(step);
    const listed = [...wanted].sort((a, b) => places.get(a).order - places.get(b).order);
    for (const item of listed) { const { above } = places.get(item); if (below.has(above)) below.get(above).push(item); else below.set(above, [item]); }
    return { kids: item => below.get(item) || [], left: places.size - wanted.size };
  }

  // References to what a page draws: its content streams, and the list of them if it is an object of its own.
  contents(index) {
    this.contentLists ??= this.pages.map(({ node }) => { const held = this.raw(node, 'Contents'), list = this.read(held); return [held, ...(list instanceof this.PDFArray ? list.asArray() : [])].filter(item => item instanceof this.PDFRef); });
    return this.contentLists[index];
  }
  isContent(ref) {
    this.contentRefs ??= new Set(this.pages.flatMap((_, index) => this.contents(index)));
    return this.contentRefs.has(ref);
  }

  // Fields form a tree. A box on a page is a leaf of it, or a field and its only box are the same object.
  readForm() {
    this.form = this.dict(this.raw(this.catalog, 'AcroForm'));
    this.fields = new Map();
    const walk = (ref, parent) => {
      const dict = this.dict(ref);
      if (!dict || !(ref instanceof this.PDFRef) || this.fields.has(ref)) return null;
      const node = { ref, dict, parent, kids: [], box: this.notePage.has(ref) };
      this.fields.set(ref, node);
      for (const kid of this.list(dict, 'Kids')) { const made = walk(kid, node); if (made) node.kids.push(made); }
      return node;
    };
    this.roots = this.list(this.form, 'Fields').map(ref => walk(ref, null)).filter(Boolean);
    // Boxes that the form does not list, which happens in files from other programs.
    for (const ref of this.notePage.keys()) {
      if (this.fields.has(ref) || this.name(this.dict(ref), 'Subtype') !== 'Widget') continue;
      let top = ref;
      for (const seen = new Set([ref]); ;) {
        const above = this.raw(this.dict(top), 'Parent');
        if (!(above instanceof this.PDFRef) || seen.has(above) || !this.dict(above)) break;
        seen.add(top = above);
        if (this.fields.has(above)) break;
      }
      const known = this.fields.get(top);
      if (!known) this.roots.push(walk(top, null));
      if (this.fields.has(ref)) continue;
      const owner = this.fields.get(this.raw(this.dict(ref), 'Parent')) || known;
      const node = { ref, dict: this.dict(ref), parent: owner || null, kids: [], box: true };
      this.fields.set(ref, node);
      (owner ? owner.kids : this.roots).push(node);
    }
  }
  fieldValue(node, key) {
    for (let step = node; step; step = step.parent) { const found = this.get(step.dict, key); if (found) return found; }
    return undefined;
  }

  // Layers (optional content groups) that are switched off when the document opens.
  get offLayers() {
    if (this.switchedOff) return this.switchedOff;
    const all = this.dict(this.raw(this.catalog, 'OCProperties'));
    const view = this.dict(this.raw(all, 'D'));
    const on = new Set(this.list(view, 'ON'));
    const start = this.name(view, 'BaseState') === 'OFF' ? this.list(all, 'OCGs').filter(layer => !on.has(layer)) : [];
    this.switchedOff = new Set([...start, ...this.list(view, 'OFF')]);
    return this.switchedOff;
  }
  isHidden(value) {
    if (!value) return false;
    const dict = this.dict(value);
    if (this.name(dict, 'Type') !== 'OCMD') return this.offLayers.has(value);
    const layers = this.get(dict, 'OCGs') instanceof this.PDFArray ? this.list(dict, 'OCGs') : [this.raw(dict, 'OCGs')];
    return layers.length > 0 && layers.every(layer => this.offLayers.has(layer));
  }

  // The notes of a page that leave marks on it, unless they are hidden. isField tells the boxes of form fields.
  shownNotes(index) {
    return this.notes[index].map(value => ({ value, dict: this.dict(value) })).filter(({ dict }) => dict && !['Link', 'Popup'].includes(this.name(dict, 'Subtype'))
      && !((this.number(dict, 'F') || 0) & 0b100010) && !this.isHidden(this.raw(dict, 'OC'))).map(note => ({ ...note, isField: this.name(note.dict, 'Subtype') === 'Widget' }));
  }
  // How each of them looks: the drawing, a reference to it, and the matrix that puts it into its rectangle (PDF 32000-1, 12.5.5).
  // missing: there is no drawing, although the note should have one.
  looks(index) {
    return this.shownNotes(index).map(({ value, dict, isField }) => {
      const drawings = this.dict(this.raw(dict, 'AP')), looks = this.get(drawings, 'N');
      const ref = looks instanceof this.PDFDict ? this.raw(looks, this.name(dict, 'AS')) : this.raw(drawings, 'N');
      const look = this.read(ref);
      if (!(look instanceof this.PDFStream)) return { value, isField, missing: !isField && !(looks instanceof this.PDFDict) };
      const rect = readBox(this.context, this.raw(dict, 'Rect')), own = readBox(this.context, look.dict.get(this.PDFName.of('BBox')));
      if (!rect || !own) return { value, isField };
      const stated = this.get(look.dict, 'Matrix')?.asArray?.().map(item => this.read(item)?.asNumber?.());
      const turned = around(corners(own).map(([x, y]) => at(stated?.length === 6 && stated.every(Number.isFinite) ? stated : [1, 0, 0, 1, 0, 0], x, y)));
      const [across, up] = [(rect[2] - rect[0]) / (turned[2] - turned[0]), (rect[3] - rect[1]) / (turned[3] - turned[1])];
      if (!Number.isFinite(across) || !Number.isFinite(up)) return { value, isField };
      return { value, isField, look, ref, matrix: [across, 0, 0, up, rect[0] - turned[0] * across, rect[1] - turned[1] * up] };
    });
  }

  get labels() {
    if (this.labelList) return this.labelList;
    const ranges = this.tree(this.raw(this.catalog, 'PageLabels'), 'Nums').map(([start, value]) => ({ start: start?.asNumber?.() ?? 0, dict: this.dict(value) })).filter(range => range.dict).sort((a, b) => a.start - b.start);
    this.labelList = ranges.length ? this.pages.map((_, index) => {
      const range = ranges.findLast(item => item.start <= index);
      if (!range) return { style: 'D', prefix: '', number: index + 1 };
      return { style: this.name(range.dict, 'S'), prefix: plain(this.get(range.dict, 'P')), number: (this.number(range.dict, 'St') || 1) + index - range.start };
    }) : null;
    return this.labelList;
  }

  // Tags: which pages each element covers, so that whole branches can be skipped.
  get tags() {
    if (this.tagTree !== undefined) return this.tagTree;
    const root = this.dict(this.raw(this.catalog, 'StructTreeRoot'));
    if (!root) return (this.tagTree = null);
    const spans = new Map(), lists = new Map();
    // What an element holds: { value, item, kind, on, span }, with the page that the mark or note is on.
    const kidsOf = dict => {
      if (lists.has(dict)) return lists.get(dict);
      const held = this.get(dict, 'K'), list = [];
      for (const value of held instanceof this.PDFArray ? held.asArray() : held ? [this.raw(dict, 'K')] : []) {
        const item = this.read(value);
        if (item instanceof this.PDFNumber) list.push({ value, item, kind: 'MCID' });
        if (!(item instanceof this.PDFDict)) continue;
        const kind = this.name(item, 'Type');
        if (kind === 'MCR' || kind === 'OBJR') list.push({ value, item, kind, on: this.indexOf.get(this.raw(item, 'Pg')) ?? this.notePage.get(this.raw(item, 'Obj')) });
        else list.push({ value, item, kind: 'element', span: null });
      }
      lists.set(dict, list);
      return list;
    };
    const span = (dict, above, seen) => {
      if (spans.has(dict) || seen.has(dict)) return spans.get(dict) || null;
      seen.add(dict);
      const page = this.indexOf.get(this.raw(dict, 'Pg')) ?? above;
      let found = null;
      const widen = part => { if (part) found = found ? [Math.min(found[0], part[0]), Math.max(found[1], part[1])] : [...part]; };
      for (const kid of kidsOf(dict)) {
        if (kid.kind === 'element') { widen(kid.span = span(kid.item, page, seen)); continue; }
        const own = kid.on ?? page;
        widen(own == null ? null : [own, own]);
      }
      spans.set(dict, found);
      return found;
    };
    const seen = new Set();
    for (const kid of kidsOf(root)) if (kid.kind === 'element') kid.span = span(kid.item, null, seen);
    this.tagTree = { root, spans, kidsOf, parents: new Map(this.tree(this.raw(root, 'ParentTree'), 'Nums').map(([key, value]) => [key?.asNumber?.(), value])) };
    return this.tagTree;
  }
}

// ---- Copying ----

// Objects that describe the whole document or another page. They are never copied by following a reference.
const elsewhere = new Set(['Page', 'Pages', 'Template', 'Catalog', 'Outlines', 'StructTreeRoot', 'StructElem', 'Thread', 'Bead']);
const pageOnly = new Set(['Type', 'Parent', 'B', 'Annots', 'Contents', 'StructParents', 'SeparationInfo', 'DPart', 'TemplateInstantiated']);
const tagKeys = new Set(['StructParent', 'StructParents']);

// Copies objects from one source into the new document. Fonts, pictures and everything else that pages share is copied once.
class Copier {
  constructor(job, source) {
    this.job = job;
    this.source = source;
    this.made = new Map();     // object in the source: its copy
    this.sets = [];            // one for the document, and one more for every time a page appears again
    this.placed = new Map();   // page index: the sheet it was put on
    this.drawings = new Map();
  }
  newSet() {
    const set = { pages: new Map(), notes: new Map(), fields: new Map(), parents: new Map(), renamed: new Map(), fonts: new Map(), formDefaults: {}, tagKeys: new Map(), tags: new Map() };
    this.sets.push(set);
    return set;
  }
  // `set` tells which copies of pages, notes and fields a reference to one of them means.
  copy(value, set) {
    const { PDFRef, PDFDict, PDFArray, PDFStream, PDFRawStream, PDFNull } = this.source;
    if (value === undefined || value === PDFNull) return PDFNull;
    if (value instanceof PDFRef) return this.reference(value, set);
    if (value instanceof PDFStream) {
      // Nothing changes the bytes of a stream in place, so all copies of a font or picture can share them.
      const made = value instanceof PDFRawStream ? PDFRawStream.of(PDFDict.withContext(this.job.context), value.contents) : value.clone(this.job.context);
      this.fill(made.dict, value.dict, set);
      return made;
    }
    if (value instanceof PDFArray) {
      const made = PDFArray.withContext(this.job.context);
      for (const item of value.asArray()) made.push(this.copy(item, set));
      return made;
    }
    if (value instanceof PDFDict) return this.belongsElsewhere(value) ? PDFNull : this.fill(PDFDict.withContext(this.job.context), value, set);
    return value.clone ? value.clone() : value;
  }
  fill(made, dict, set, skip) {
    for (const [key, value] of dict.entries()) {
      const name = key.decodeText();
      if (skip?.has(name)) continue;
      const copied = tagKeys.has(name) ? this.tagKey(value, this.sets[0]) : this.copy(value, set);
      if (copied && copied !== this.source.PDFNull) made.set(key, copied); else made.delete(key);
    }
    return made;
  }
  belongsElsewhere(value) {
    return value instanceof this.source.PDFDict && !(value instanceof this.source.PDFStream) && elsewhere.has(this.source.name(value, 'Type'));
  }
  reference(ref, set) {
    const { source, job } = this;
    if (source.indexOf.has(ref)) return this.page(source.indexOf.get(ref), set)?.ref || source.PDFNull;
    if (source.notePage.has(ref) || source.fields.has(ref)) return set.notes.get(ref) || set.fields.get(ref) || source.PDFNull;
    if (this.made.has(ref)) return this.made.get(ref);
    const object = source.read(ref);
    const made = object === undefined || this.belongsElsewhere(object) ? source.PDFNull : job.context.nextRef();
    this.made.set(ref, made);
    // Copied later, not here, so that long chains of objects do not run out of stack.
    if (made !== source.PDFNull) job.queue.push(() => job.context.assign(made, this.copy(object, set)));
    return made;
  }
  // Where a page of the source went: its own copy in this set, or else the first copy, or the sheet it was placed on.
  page(index, set) { return set.pages.get(index) || this.sets[0].pages.get(index) || this.placed.get(index); }

  // Keys that connect a page or note to the tags get new numbers, because several documents can come together.
  tagKey(value, set) {
    if (this.untagged) return null;
    const key = this.source.read(value)?.asNumber?.();
    if (!this.source.tags?.parents.has(key)) return null;
    if (!set.tagKeys.has(key)) set.tagKeys.set(key, this.job.nextTagKey++);
    return this.source.PDFNumber.of(set.tagKeys.get(key));
  }

  // undefined: there was no page behind the destination; null: the page is not in the new document.
  destination(value, set) {
    const { source, job } = this;
    const found = source.destination(value);
    if (!found) return undefined;
    const index = source.targetPage(found);
    const target = index == null ? null : this.page(index, set);
    if (!target) return null;
    const made = job.context.obj([target.ref]);
    let rest = found.asArray().slice(1).map(item => source.read(item));
    if (target.move) rest = moveDestination(source, rest, target.move);
    for (const item of rest) made.push(item?.clone?.() ?? item ?? source.PDFNull);
    return made;
  }
  // Copies an action. Jumps to pages that are not in the new document are left out, and what follows them moves up.
  action(value, set, seen = new Set()) {
    const { source, job } = this;
    const dict = source.dict(value);
    if (!dict || seen.has(dict)) return null;
    seen.add(dict);
    const following = source.get(dict, 'Next');
    const next = (following instanceof source.PDFArray ? following.asArray() : following ? [following] : []).map(item => this.action(item, set, seen)).filter(Boolean);
    const kind = source.name(dict, 'S');
    let made = null;
    if (kind === 'GoTo') {
      const target = this.destination(source.raw(dict, 'D'), set);
      if (target) made = job.context.obj({ S: 'GoTo', D: target });
      else if (target === undefined) made = this.fill(source.PDFDict.withContext(job.context), dict, set, new Set(['Next', 'SD']));
    } else if (!['Thread', 'GoToDp'].includes(kind)) {
      made = this.fill(source.PDFDict.withContext(job.context), dict, set, new Set(['Next']));
      for (const key of ['Fields', 'T']) {
        const listed = made.get(source.PDFName.of(key));
        if (listed instanceof source.PDFArray) {
          made.set(source.PDFName.of(key), job.context.obj(listed.asArray().filter(item => item !== source.PDFNull).map(item => this.fieldName(item, set))));
        } else if (listed && key === 'T' && kind === 'Hide') made.set(source.PDFName.of(key), this.fieldName(listed, set));
      }
    }
    if (!made) {
      if (next.length > 1 && !next[0].has(source.PDFName.of('Next'))) next[0].set(source.PDFName.of('Next'), job.context.obj(next.slice(1)));
      return next[0] || null;
    }
    if (next.length) made.set(source.PDFName.of('Next'), next.length === 1 ? next[0] : job.context.obj(next));
    return made;
  }
  actions(value, set) {
    const { source, job } = this;
    const made = source.PDFDict.withContext(job.context);
    for (const [key, item] of source.dict(value)?.entries() || []) { const copied = this.action(item, set); if (copied) made.set(key, copied); }
    return made.keys().length ? made : null;
  }
  fieldName(item, set) {
    if (!(item instanceof this.source.PDFString || item instanceof this.source.PDFHexString)) return item;
    const [root, ...rest] = plain(item).split('.');
    return set.renamed.has(root) ? this.source.PDFHexString.fromText([set.renamed.get(root), ...rest].join('.')) : item;
  }

  // A link that leads only to a page that stays behind is left out.
  leadsNowhere(dict, set) {
    const { source } = this;
    if (source.name(dict, 'Subtype') !== 'Link') return false;
    const gone = value => this.destination(value, set) === null;
    if (source.raw(dict, 'Dest')) return gone(source.raw(dict, 'Dest'));
    const action = source.dict(source.raw(dict, 'A'));
    return Boolean(action) && source.name(action, 'S') === 'GoTo' && gone(source.raw(action, 'D')) && !this.action(action, set);
  }
  note(value, set, page) {
    const { source, job } = this;
    const dict = source.dict(value);
    const key = name => source.PDFName.of(name);
    const made = this.fill(source.PDFDict.withContext(job.context), dict, set, new Set(['P', 'Dest', 'A', 'AA', 'Parent', 'StructParent', 'Kids']));
    made.set(key('P'), page.ref);
    if (source.raw(dict, 'Dest')) {
      const target = this.destination(source.raw(dict, 'Dest'), set);
      if (target) made.set(key('Dest'), target); else if (target === undefined) made.set(key('Dest'), this.copy(source.raw(dict, 'Dest'), set));
    }
    const action = this.action(source.raw(dict, 'A'), set);
    if (action) made.set(key('A'), action);
    const actions = this.actions(source.raw(dict, 'AA'), set);
    if (actions) made.set(key('AA'), actions);
    const above = source.raw(dict, 'Parent');
    const parent = set.parents.get(value) || set.notes.get(above);
    if (parent) made.set(key('Parent'), parent);
    if (source.raw(dict, 'StructParent')) { const tag = this.tagKey(source.raw(dict, 'StructParent'), set); if (tag) made.set(key('StructParent'), tag); }
    if (source.fields.has(value)) this.finishField(made, source.fields.get(value), set);
    return made;
  }

  // The fields that have a box on a copied page, and those above them. Fields without any box go with the whole document.
  usedFields(set) {
    const { fields } = this.source, used = new Set();
    const mark = node => { for (let step = node; step && !used.has(step) && (step === node || !step.box); step = step.parent) used.add(step); };
    for (const ref of set.notes.keys()) mark(fields.get(ref));
    if (set.whole) for (const node of fields.values()) if (!node.box && !node.kids.length) mark(node);
    return used;
  }
  // Copies a field with those of its boxes that are on copied pages.
  field(node, parent, set, used) {
    if (!used.has(node)) return null;
    const { source, job } = this;
    const self = node.box ? set.notes.get(node.ref) : job.context.nextRef();
    if (node.box) {
      set.fields.set(node.ref, self);
      if (parent) set.parents.set(node.ref, parent);
      return self;
    }
    set.fields.set(node.ref, self);
    const kids = node.kids.map(kid => this.field(kid, self, set, used));
    const kept = kids.filter(Boolean);
    job.queue.push(() => {
      const made = this.fill(source.PDFDict.withContext(job.context), node.dict, set, new Set(['Parent', 'Kids', 'AA', 'A']));
      const key = name => source.PDFName.of(name);
      if (parent) made.set(key('Parent'), parent);
      if (kept.length) made.set(key('Kids'), job.context.obj(kept));
      const options = source.get(node.dict, 'Opt');
      if (source.name(node.dict, 'FT') === 'Btn' && options instanceof source.PDFArray && options.size() === kids.length && kept.length < kids.length) {
        made.set(key('Opt'), job.context.obj(options.asArray().filter((_, i) => kids[i]).map(item => this.copy(item, set))));
      }
      const actions = this.actions(source.raw(node.dict, 'AA'), set);
      if (actions) made.set(key('AA'), actions);
      this.finishField(made, node, set);
      job.context.assign(self, made);
    });
    return self;
  }
  finishField(made, node, set) {
    const { source, job } = this;
    const key = name => source.PDFName.of(name);
    if (!node.parent) {
      const name = set.renamed.get(plain(source.get(node.dict, 'T')));
      if (name) made.set(key('T'), source.PDFHexString.fromText(name));
      for (const [entry, value] of Object.entries(set.formDefaults)) if (!made.has(key(entry))) made.set(key(entry), value);
    }
    const look = source.get(made, 'DA');
    if (look && set.fonts.size) made.set(key('DA'), renameFonts(source, look, set.fonts));
    if (source.fieldValue(node, 'FT')?.decodeText?.() === 'Sig' && source.raw(node.dict, 'V')) {
      made.delete(key('V'));
      job.report.signatures++;
    }
  }

  // The contents of a page as one object that can be drawn on a sheet, with form values and other notes drawn in.
  drawing(index) {
    const { source, job } = this;
    if (this.drawings.has(index)) return this.drawings.get(index);
    const set = this.sets[0];
    const { node } = source.pages[index];
    const { box } = pageView(source.pages[index]);
    const resources = this.copy(node.getInheritableAttribute(source.PDFName.of('Resources')), set);
    const group = source.raw(node, 'Group') && this.copy(source.raw(node, 'Group'), set);
    const make = (content, entries) => {
      Object.entries({ Type: 'XObject', Subtype: 'Form', FormType: 1, BBox: box, ...entries }).forEach(([key, value]) => content.dict.set(source.PDFName.of(key), job.context.obj(value)));
      return job.context.register(content);
    };
    let made = null;
    const content = pageContent(source, node, job.context);
    if (content) made = make(content, { Resources: resources === source.PDFNull ? {} : resources, ...(group && group !== source.PDFNull ? { Group: group } : {}) });
    const notes = source.looks(index);
    job.report.drawnFields += notes.filter(note => note.isField).length;
    job.report.undrawn += notes.filter(note => note.missing).length;
    const looks = notes.filter(note => note.look);
    if (looks.length) {
      const objects = Object.fromEntries(looks.map(({ look }, i) => ['Note' + i, job.context.register(asForm(source, this.copy(look, set)))]));
      const lines = looks.map(({ matrix }, i) => `q ${numbers(matrix)} cm /Note${i} Do Q`);
      if (made) { objects.Page = made; lines.unshift('/Page Do'); }
      made = make(job.context.flateStream(lines.join('\n')), { Resources: { XObject: objects } });
    }
    this.drawings.set(index, made);
    return made;
  }
}

const newJob = context => ({
  context, queue: [], nextTagKey: 0, formFonts: new Map(),
  report: { links: 0, bookmarks: 0, attachments: 0, signatures: 0, renamed: 0, drawnFields: 0, undrawn: 0, lost: 0, older: 0, unformatted: 0 },
  finish() { for (let task; (task = this.queue.pop());) task(); },
});

// Drawings of notes are drawn like any other form, but not all of them say that they are one.
function asForm({ PDFName }, look) {
  for (const [name, value] of [['Type', 'XObject'], ['Subtype', 'Form']]) look.dict.set(PDFName.of(name), PDFName.of(value));
  return look;
}

const numbers = list => list.map(value => Number(value.toFixed(5))).join(' ');

function pageContent(source, node, context) {
  const contents = source.get(node, 'Contents');
  const streams = (contents instanceof source.PDFArray ? contents.asArray() : [contents]).map(item => source.read(item)).filter(item => item instanceof source.PDFStream);
  if (!streams.length) return null;
  if (streams.length === 1 && streams[0] instanceof source.PDFRawStream) {
    const made = source.PDFRawStream.of(source.PDFDict.withContext(context), streams[0].contents);
    for (const key of ['Filter', 'DecodeParms']) {
      const value = source.get(streams[0].dict, key);
      if (value) made.dict.set(source.PDFName.of(key), plainCopy(source, value, context));
    }
    return made;
  }
  const parts = streams.map(stream => streamBytes(source, stream));
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length + 1, 0));
  let offset = 0;
  for (const part of parts) { joined.set(part, offset); joined[offset + part.length] = 10; offset += part.length + 1; }
  return context.flateStream(joined);
}
function plainCopy(source, value, context) {
  const found = source.read(value);
  if (found instanceof source.PDFArray) return context.obj(found.asArray().map(item => plainCopy(source, item, context)));
  if (found instanceof source.PDFDict) return context.obj(Object.fromEntries(found.entries().map(([key, item]) => [key.decodeText(), plainCopy(source, item, context)])));
  return found ?? source.PDFNull;
}

// Turns the position in a destination, such as /XYZ left top zoom, into the coordinates of the page it moved to.
function moveDestination(source, rest, move) {
  const kind = rest[0] instanceof source.PDFName ? rest[0].decodeText() : '';
  const value = i => rest[i]?.asNumber?.();
  if (kind === 'XYZ' && value(1) != null && value(2) != null) {
    const [x, y] = move(value(1), value(2));
    return [rest[0], source.PDFNumber.of(x), source.PDFNumber.of(y), ...(value(3) ? [rest[3]] : [])];
  }
  if (kind === 'FitR' && [1, 2, 3, 4].every(i => value(i) != null)) {
    const [left, bottom, right, top] = around([move(value(1), value(2)), move(value(3), value(4))]);
    return [rest[0], ...[left, bottom, right, top].map(item => source.PDFNumber.of(item))];
  }
  return [source.PDFName.of('Fit')];
}
function renameFonts(source, look, fonts) {
  const text = rawText(look).replace(/\/([^\s/()<>[\]{}%]+)/g, (all, name) => (fonts.has(name) ? '/' + fonts.get(name) : all));
  return source.PDFString.of(text.replace(/[\\()]/g, '\\$&'));
}

// Puts pages into a new document, in the given order. Each entry is one of
//   { document, index }                 a copy of that page with its links, notes and form fields
//   { size: [width, height], place }    a new page. `place` lists pages to draw on it, upright and as the reader sees them:
//                                       { document, index, x, y, scale }, with x and y from the bottom left corner.
//                                       draw: false only leads bookmarks and links there, links: false leaves out its links.
// `document` is a pdf-lib document or a pdfSource. Options:
//   main: document     the others are added to this one. The new file keeps its title, language, opening page, output colours,
//                      XMP metadata and field names, as if it had been changed. Without it, files count the same: title and
//                      language are those of the first page, and what can only be true for one file stays behind.
//   part: true         the pages leave their document, so attachments, XMP metadata and opening actions stay behind
//   info: ['Title']    keep only these entries of the document information
//   names: false       leave out named places
// Returns { document, report }. Pages that were left out are not in the file in any form; if one still were, this throws.
export async function assemblePdf(entries, { main, part = false, info, names = true } = {}) {
  if (!entries.length) throw new Error('The output must contain at least one page.');
  const lib = await load();
  const { PDFDocument, PDFPageLeaf, PDFArray, PDFDict, PDFName, PDFNumber, PDFNull } = lib;
  const document = await PDFDocument.create({ updateMetadata: false });
  const { context, catalog } = document;
  const key = name => PDFName.of(name);
  const job = newJob(context);

  // 1. Decide which pages there are and give each its number, so that everything can refer to them.
  const copiers = new Map();
  const ownerOf = from => (from instanceof Source ? from.document : from);
  const copierFor = async ({ document: from }) => {
    const owner = ownerOf(from);
    if (!copiers.has(owner)) copiers.set(owner, new Copier(job, await pdfSource(from)));
    return copiers.get(owner);
  };
  const pages = [];
  for (const entry of entries) {
    const page = { ref: context.nextRef(), notes: [] };
    pages.push(page);
    if (!entry.size) {
      page.copier = await copierFor(entry);
      page.index = entry.index;
      if (!page.copier.source.pages[entry.index]) throw new Error(`This PDF has ${page.copier.source.pages.length} page${page.copier.source.pages.length === 1 ? '' : 's'}.`);
      // A page that appears again gets its own notes and fields, which form another set.
      page.set = page.copier.sets.find(set => !set.pages.has(entry.index)) || page.copier.newSet();
      page.set.pages.set(entry.index, page);
      continue;
    }
    page.size = entry.size;
    page.place = [];
    for (const item of entry.place || []) {
      const copier = await copierFor(item);
      if (!copier.sets.length) copier.newSet();
      const { scale = 1, x = 0, y = 0 } = item;
      const matrix = chain(pageView(copier.source.pages[item.index]).inverse, [scale, 0, 0, scale, x, y]);
      const placed = { ...item, copier, matrix };
      page.place.push(placed);
      if (!copier.placed.has(item.index)) copier.placed.set(item.index, { ref: page.ref, move: (left, top) => at(matrix, left, top) });
    }
  }
  for (const copier of copiers.values()) {
    for (const set of copier.sets) set.whole = set.pages.size === copier.source.pages.length;
    const drawn = await drawFormValues(copier.source, pages.flatMap(page => page.place || []).filter(item => item.copier === copier && item.draw !== false).map(item => item.index));
    for (const name of ['lost', 'older', 'unformatted']) job.report[name] += drawn[name];
    if (drawn.pictures) job.report.pictures = true;
    if (drawn.missing) job.report.missing = [...new Set([...job.report.missing || [], ...drawn.missing])];
  }

  // 2. Notes: number those that come along, then the fields that own boxes among them.
  for (const page of pages) {
    if (page.copier) {
      const { source } = page.copier;
      for (const value of source.notes[page.index]) {
        const dict = source.dict(value);
        if (!dict) continue;
        if (page.copier.leadsNowhere(dict, page.set)) { job.report.links++; continue; }
        const ref = context.nextRef();
        if (value instanceof lib.PDFRef && !page.set.notes.has(value)) page.set.notes.set(value, ref);
        page.notes.push({ value, ref });
      }
    }
    for (const item of page.place || []) {
      const { source } = item.copier;
      if (item.draw === false) job.report.drawnFields += source.notes[item.index].filter(note => source.fields.has(note)).length;
      if (item.links === false) continue;
      for (const value of source.notes[item.index]) {
        const dict = source.dict(value);
        if (source.name(dict, 'Subtype') !== 'Link') continue;
        if (item.copier.leadsNowhere(dict, item.copier.sets[0])) { job.report.links++; continue; }
        page.notes.push({ value, ref: context.nextRef(), item });
      }
    }
  }
  // Two orders: that of the pages, and one in which the main document decides wherever only one can.
  const all = [...copiers.values()];
  const chief = main && copiers.get(ownerOf(main));
  const ranked = chief ? [chief, ...all.filter(copier => copier !== chief)] : all;
  const form = mergeForms(job, ranked);
  job.report.formLeft = Boolean(form);

  // 3. Copy the pages and draw the sheets.
  for (const page of pages) {
    const leaf = PDFPageLeaf.fromMapWithContext(new Map([[key('Type'), key('Page')], [key('Parent'), catalog.get(key('Pages'))]]), context);
    if (page.copier) {
      const { copier, set } = page;
      const { source } = copier;
      const { node } = source.pages[page.index];
      copier.fill(leaf, node, set, new Set([...pageOnly, 'AA']));
      for (const name of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
        const value = !leaf.has(key(name)) && node.getInheritableAttribute(key(name));
        const copied = value && copier.copy(value, set);
        if (copied && copied !== PDFNull) leaf.set(key(name), copied);
      }
      const contents = source.get(node, 'Contents');
      if (contents) leaf.set(key('Contents'), contents instanceof PDFArray ? context.obj(contents.asArray().map(item => copier.copy(item, set)).filter(item => item !== PDFNull)) : copier.copy(source.raw(node, 'Contents'), set));
      const actions = copier.actions(source.raw(node, 'AA'), set);
      if (actions) leaf.set(key('AA'), actions);
      const tag = source.raw(node, 'StructParents') && copier.tagKey(source.raw(node, 'StructParents'), set);
      if (tag) leaf.set(key('StructParents'), tag);
      for (const { value, ref } of page.notes) context.assign(ref, copier.note(value, set, page));
    } else {
      leaf.set(key('MediaBox'), context.obj([0, 0, ...page.size]));
      const objects = {}, lines = [];
      for (const [i, item] of page.place.entries()) {
        const drawing = item.draw === false ? null : item.copier.drawing(item.index);
        if (!drawing) continue;
        objects['Page' + i] = drawing;
        lines.push(`q ${numbers(item.matrix)} cm /Page${i} Do Q`);
      }
      leaf.set(key('Resources'), context.obj(lines.length ? { XObject: objects } : {}));
      if (lines.length) leaf.set(key('Contents'), context.register(context.stream(lines.join('\n'))));
      for (const { value, ref, item } of page.notes) context.assign(ref, moveNote(lib, item.copier.note(value, item.copier.sets[0], page), item.matrix));
    }
    if (page.notes.length) leaf.set(key('Annots'), context.obj(page.notes.map(note => note.ref)));
    context.assign(page.ref, leaf);
    job.finish();
  }
  const tree = catalog.Pages();
  tree.set(key('Kids'), context.obj(pages.map(page => page.ref)));
  tree.set(key('Count'), PDFNumber.of(pages.length));

  // 4. What the document says about its pages.
  if (form) catalog.set(key('AcroForm'), context.register(form));
  job.finish();
  mergeTags(job, all, catalog);
  mergeBookmarks(job, all, catalog);
  const [first] = ranked;
  const single = Boolean(chief) || all.length === 1;
  mergeNames(job, ranked, catalog, { part, form, names, single });
  mergeLayers(job, ranked, catalog);
  mergeLabels(job, pages, catalog);
  if (first) {
    const { source } = first;
    const set = first.sets[0];
    const carry = ['Lang', 'ViewerPreferences', 'PageLayout', 'Extensions', 'Version'];
    if (single) carry.push('URI', 'OutputIntents', ...(part ? [] : ['Metadata']));
    for (const name of carry) {
      const copied = source.raw(source.catalog, name) && first.copy(source.raw(source.catalog, name), set);
      if (copied && copied !== PDFNull) catalog.set(key(name), copied);
    }
    const mode = source.name(source.catalog, 'PageMode');
    if (mode && !(mode === 'UseOutlines' && !catalog.has(key('Outlines'))) && !(mode === 'UseAttachments' && part)) catalog.set(key('PageMode'), key(mode));
    if (single && !part) {
      const opening = source.get(source.catalog, 'OpenAction');
      const copied = opening instanceof PDFDict ? first.action(opening, set) : opening && first.destination(opening, set);
      if (copied) catalog.set(key('OpenAction'), copied);
      const actions = first.actions(source.raw(source.catalog, 'AA'), set);
      if (actions) catalog.set(key('AA'), actions);
    }
    const facts = source.dict(source.context.trailerInfo.Info);
    if (facts) {
      const made = PDFDict.withContext(context);
      for (const [name, value] of facts.entries()) {
        const found = source.read(value);
        if (found && (!info || info.includes(name.decodeText()))) made.set(name, first.copy(found, set));
      }
      if (made.keys().length) context.trailerInfo.Info = context.register(made);
    }
  }
  job.finish();

  // 5. Nothing may be left that no page uses, and above all no page that was not asked for.
  await removeUnused(document);
  checkPages(document, all, lib);
  return { document, report: job.report };
}

function checkPages(document, copiers, { PDFDict, PDFName, PDFStream }) {
  const listed = new Set(document.catalog.Pages().Kids().asArray());
  const fail = () => { throw new Error('A page that should not be in the new PDF could not be taken out, so no file was made.'); };
  const type = PDFName.of('Type');
  for (const [ref, object] of document.context.enumerateIndirectObjects()) {
    if (object instanceof PDFDict && !(object instanceof PDFStream) && ['Page', 'Template'].includes(object.lookup(type)?.decodeText?.()) && !listed.has(ref)) fail();
  }
  // The text of a page is in its content streams. A stream of a page that was left out may only be here if a copied page uses it too.
  const present = new Set(document.context.enumerateIndirectObjects().map(([ref]) => ref));
  for (const { source, sets, made, placed } of copiers) {
    const used = new Set([placed, ...sets.map(set => set.pages)].flatMap(pages => [...pages.keys()]).flatMap(index => source.contents(index)));
    for (const [ref, copied] of made) if (source.isContent(ref) && !used.has(ref) && present.has(copied)) fail();
  }
}

// Links keep working on a sheet: their area moves with the page they were on.
function moveNote({ PDFName, PDFNumber, PDFArray }, note, matrix) {
  const { context } = note;
  const list = name => note.lookup(PDFName.of(name));
  const rect = readBox(context, note.get(PDFName.of('Rect')));
  if (rect) note.set(PDFName.of('Rect'), context.obj(around(corners(rect).map(([x, y]) => at(matrix, x, y)))));
  const quads = list('QuadPoints');
  if (quads instanceof PDFArray) {
    const values = quads.asArray().map(item => context.lookup(item)?.asNumber?.() ?? 0), moved = [];
    for (let i = 0; i + 1 < values.length; i += 2) moved.push(...at(matrix, values[i], values[i + 1]));
    note.set(PDFName.of('QuadPoints'), context.obj(moved.map(value => PDFNumber.of(value))));
  }
  return note;
}

function mergeForms(job, copiers) {
  const { context } = job;
  const names = new Set(), freeName = nameCounter();
  let form = null, needLooks = false;
  const fields = [], order = [];
  for (const copier of copiers) {
    const { source } = copier;
    const key = name => source.PDFName.of(name);
    for (const set of copier.sets) {
      const used = copier.usedFields(set);
      const roots = source.roots.filter(root => used.has(root));
      // Fields of different files, or of a page that appears twice, may have the same name but not the same value.
      if (source.form) {
        for (const root of roots) {
          const name = plain(source.get(root.dict, 'T'));
          if (!name) continue;
          const free = freeName(name, other => names.has(other));
          if (free !== name) { set.renamed.set(name, free); job.report.renamed++; }
        }
      }
      const made = roots.map(root => copier.field(root, null, set, used));
      if (!source.form || !made.length) continue;
      for (const root of roots) { const name = plain(source.get(root.dict, 'T')); names.add(set.renamed.get(name) || name); }
      fields.push(...made);
      const skip = new Set(['Fields', 'CO', 'XFA', 'SigFlags', 'DR', 'DA', 'Q', 'NeedAppearances']);
      needLooks ||= source.get(source.form, 'NeedAppearances') === source.PDFBool.True;
      if (!form) form = copier.fill(source.PDFDict.withContext(context), source.form, set, skip);
      mergeFormResources(copier, set, form);
      // Defaults of the form as a whole. The first form sets them; other forms keep theirs on each field.
      for (const name of ['DA', 'Q']) {
        const value = source.get(source.form, name);
        if (!value) continue;
        const own = name === 'DA' && set.fonts.size ? renameFonts(source, value, set.fonts) : value.clone();
        if (!form.has(key(name)) && fields.length === made.length) form.set(key(name), own);
        else if (form.get(key(name))?.toString() !== own.toString()) set.formDefaults[name] = own;
      }
      order.push(...source.list(source.form, 'CO').map(ref => set.fields.get(ref)).filter(Boolean));
    }
  }
  if (!form) return null;
  const { PDFName, PDFBool } = copiers[0].source;
  form.set(PDFName.of('Fields'), context.obj(fields));
  if (order.length) form.set(PDFName.of('CO'), context.obj(order));
  if (needLooks) form.set(PDFName.of('NeedAppearances'), PDFBool.True);
  return form;
}

// Fields name the fonts they type with. The same name can mean another font in another file.
function mergeFormResources(copier, set, form) {
  const { source } = copier;
  const { PDFDict, PDFName } = source;
  const resources = source.dict(source.raw(source.form, 'DR'));
  if (!resources) return;
  const { context, formFonts } = copier.job;
  const isFont = category => category === PDFName.of('Font');
  const own = (dict, key) => { let found = dict.get(key); if (!(found instanceof PDFDict)) dict.set(key, (found = PDFDict.withContext(context))); return found; };
  const all = own(form, PDFName.of('DR'));
  for (const [category, value] of resources.entries()) {
    const entries = source.dict(value);
    if (!entries) continue;
    const target = own(all, category);
    for (const [name, item] of entries.entries()) {
      const copied = copier.copy(item, set);
      if (!target.has(name)) target.set(name, copied);
      else if (isFont(category) && target.get(name) !== copied && !(formFonts.get(name) && formFonts.get(name) === fontFacts(source, item))) {
        const fresh = [...Array(1000).keys()].map(i => PDFName.of(`${name.decodeText()}_${i + 2}`)).find(option => !target.has(option));
        target.set(fresh, copied);
        set.fonts.set(name.decodeText(), fresh.decodeText());
      }
      if (isFont(category) && !formFonts.has(name)) formFonts.set(name, fontFacts(source, item));
    }
  }
}
const fontFacts = (source, item) => {
  const font = source.dict(item);
  // An embedded font can hold other letters than one of the same name in another file.
  return font && !source.raw(font, 'FontDescriptor') && !source.raw(font, 'DescendantFonts') ? ['Subtype', 'BaseFont', 'Encoding'].map(name => String(source.get(font, name))).join() : null;
};

function mergeTags(job, copiers, catalog) {
  const { context } = job;
  const kids = [], parents = [], ids = new Map(), spaces = new Set();
  let root = null, marked = true;
  for (const copier of copiers) {
    const { source } = copier;
    const { PDFName, PDFDict, PDFNumber, PDFArray, PDFNull, PDFRef } = source;
    const key = name => PDFName.of(name);
    if (source.get(source.dict(source.raw(source.catalog, 'MarkInfo')), 'Marked') !== source.PDFBool.True) marked = false;
    const { tags } = source;
    if (!tags) continue;
    for (const set of copier.sets) {
      if (!set.pages.size) continue;
      const kept = index => set.pages.has(index);
      const before = [0];
      source.pages.forEach((_, index) => before.push(before.at(-1) + (kept(index) ? 1 : 0)));
      const away = ([first, last]) => before[last + 1] === before[first];
      // Returns the copied element, or null if all it covers was on pages that stay behind. `lost` is set when a part was.
      const seen = new Set();
      const element = (value, dict, above, parent) => {
        if (seen.has(dict)) return {};
        seen.add(dict);
        const span = tags.spans.get(dict);
        if (span && away(span)) return { lost: true };
        const own = source.indexOf.get(source.raw(dict, 'Pg'));
        const page = own ?? above;
        const spoken = ['Alt', 'ActualText', 'E', 'T'];
        if (!span && ((own != null && !kept(own)) || (!set.whole && spoken.some(name => source.raw(dict, name))))) return { lost: true };
        const self = context.nextRef();
        const made = [];
        let lost = false;
        for (const { value: kid, item, kind, on = page, span: covered } of tags.kidsOf(dict)) {
          if (kind === 'element' ? covered && away(covered) : on == null || !kept(on)) { lost = true; continue; }
          if (kind === 'MCID') { made.push(item.clone()); continue; }
          if (kind !== 'element') {
            const object = source.raw(item, kind === 'MCR' ? 'Stm' : 'Obj');
            const target = object && (set.notes.get(object) || copier.made.get(object));
            if (object && !(target instanceof PDFRef)) { lost = true; continue; }
            const mark = context.obj({ Type: kind, Pg: set.pages.get(on).ref });
            if (object) mark.set(key(kind === 'MCR' ? 'Stm' : 'Obj'), target);
            if (kind === 'MCR') mark.set(key('MCID'), copier.copy(source.raw(item, 'MCID'), set));
            made.push(mark);
            continue;
          }
          const result = element(kid, item, page, self);
          if (result.ref) made.push(result.ref);
          lost ||= Boolean(result.lost);
        }
        if (span && !made.length) return { lost: true };
        const copy = copier.fill(PDFDict.withContext(context), dict, set, new Set(['K', 'P', 'Pg', 'Ref', 'AF', ...(lost ? spoken : [])]));
        copy.set(key('P'), parent);
        if (own != null && kept(own)) copy.set(key('Pg'), set.pages.get(own).ref);
        if (made.length) copy.set(key('K'), made.length === 1 ? made[0] : context.obj(made));
        context.assign(self, copy);
        if (value instanceof PDFRef) set.tags.set(value, self);
        const id = source.get(dict, 'ID');
        if (id && !ids.has(rawText(id))) ids.set(rawText(id), [id.clone(), self]);
        return { ref: self, lost };
      };
      root ||= { ref: context.nextRef(), dict: context.obj({ Type: 'StructTreeRoot' }) };
      for (const { value, item, kind, span } of tags.kidsOf(tags.root)) {
        const made = kind === 'element' && !(span && away(span)) && element(value, item, null, root.ref).ref;
        if (made) kids.push(made);
      }
      for (const [old, fresh] of set.tagKeys) {
        const value = tags.parents.get(old);
        const found = source.read(value);
        const target = found instanceof PDFArray ? context.obj(found.asArray().map(item => set.tags.get(item) || PDFNull)) : set.tags.get(value);
        if (target) parents.push([fresh, found instanceof PDFArray ? context.register(target) : target]);
      }
      for (const name of ['RoleMap', 'ClassMap']) {
        const entries = source.dict(source.raw(tags.root, name));
        if (!entries) continue;
        if (!root.dict.has(key(name))) root.dict.set(key(name), PDFDict.withContext(context));
        for (const [entry, item] of entries.entries()) if (!root.dict.get(key(name)).has(entry)) root.dict.get(key(name)).set(entry, copier.copy(item, set));
      }
      for (const item of source.list(tags.root, 'Namespaces')) spaces.add(copier.copy(item, set));
      job.finish();
    }
  }
  if (!kids.length) return;
  const { PDFName, PDFNumber } = copiers[0].source;
  root.dict.set(PDFName.of('K'), context.obj(kids));
  root.dict.set(PDFName.of('ParentTree'), context.register(context.obj({ Nums: parents.sort((a, b) => a[0] - b[0]).flatMap(([number, value]) => [PDFNumber.of(number), value]) })));
  root.dict.set(PDFName.of('ParentTreeNextKey'), PDFNumber.of(job.nextTagKey));
  if (spaces.size) root.dict.set(PDFName.of('Namespaces'), context.obj([...spaces]));
  if (ids.size) root.dict.set(PDFName.of('IDTree'), context.register(nameTree(context, [...ids].map(([name, [id, ref]]) => [name, id, ref]))));
  context.assign(root.ref, root.dict);
  catalog.set(PDFName.of('StructTreeRoot'), root.ref);
  if (marked) catalog.set(PDFName.of('MarkInfo'), context.obj({ Marked: true }));
}

// A name tree must be sorted by the bytes of its names. entries: [bytes as text, name object, value]
function nameTree(context, entries) {
  const sorted = entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return context.obj({ Names: sorted.flatMap(([, name, value]) => [name, value]) });
}

function mergeBookmarks(job, copiers, catalog) {
  const { context } = job;
  const top = [];
  for (const copier of copiers) {
    const { source } = copier;
    const set = copier.sets[0], near = source.bookmarksFor([...copier.sets.flatMap(({ pages }) => [...pages.keys()]), ...copier.placed.keys()]);
    job.report.bookmarks += near.left;
    const read = list => {
      const found = [];
      for (const bookmark of list) {
        const { dict, dest, action, page, had } = bookmark, kids = read(near.kids(bookmark));
        const gone = page === null || (page !== undefined && !copier.page(page, set));
        const target = gone ? null : dest ? copier.destination(dest, set) : action ? copier.action(action, set) : undefined;
        if (!kids.length && (target === null || (target === undefined && had))) { job.report.bookmarks++; continue; }
        found.push({ source, dict, kids, set, target, copier, key: dest ? 'Dest' : 'A', open: (source.number(dict, 'Count') || 0) > 0 });
      }
      return found;
    };
    top.push(...read(near.kids()));
  }
  if (!top.length) return;
  const { PDFName, PDFNumber } = top[0].source;
  const key = name => PDFName.of(name);
  const write = (items, parent) => {
    const refs = items.map(() => context.nextRef());
    let visible = items.length;
    items.forEach((item, i) => {
      const made = context.obj({ Parent: parent });
      for (const name of ['Title', 'C', 'F']) { const value = item.source.raw(item.dict, name); if (value) made.set(key(name), item.copier.copy(item.source.read(value), item.set)); }
      if (item.target) made.set(key(item.key), item.target);
      if (i) made.set(key('Prev'), refs[i - 1]);
      if (refs[i + 1]) made.set(key('Next'), refs[i + 1]);
      if (item.kids.length) {
        const below = write(item.kids, refs[i]);
        made.set(key('First'), below.refs[0]);
        made.set(key('Last'), below.refs.at(-1));
        made.set(key('Count'), PDFNumber.of(item.open ? below.visible : -below.visible));
        if (item.open) visible += below.visible;
      }
      context.assign(refs[i], made);
    });
    return { refs, visible };
  };
  const root = context.nextRef();
  const { refs, visible } = write(top, root);
  context.assign(root, context.obj({ Type: 'Outlines', First: refs[0], Last: refs.at(-1), Count: visible }));
  catalog.set(key('Outlines'), root);
}

// Named places, document scripts and attachments.
function mergeNames(job, copiers, catalog, { part, form, names: keepPlaces, single }) {
  const { context } = job;
  const places = new Map(), old = new Map(), scripts = new Map(), files = new Map(), linked = [];
  const counters = new Map([places, old, scripts, files].map(map => [map, nameCounter()]));
  const add = (map, name, value, { PDFString }) => {
    const free = counters.get(map)(rawText(name), other => map.has(other));
    map.set(free, [free === rawText(name) ? name.clone() : PDFString.of(free.replace(/[\\()]/g, '\\$&')), value]);
  };
  for (const copier of copiers) {
    const { source } = copier;
    const set = copier.sets[0];
    const present = keepPlaces ? new Set([...set.pages.keys(), ...copier.placed.keys()]) : [];
    for (const { name, text, value, old: isOld } of [...present].flatMap(page => source.placesOn.get(page) || []).sort((a, b) => a.order - b.order)) {
      if (isOld ? old.has(name) : places.has(text)) continue;
      const made = copier.destination(value, set);
      if (made) { if (isOld) old.set(name, made); else places.set(text, [name.clone(), made]); }
    }
    if (form || !part) for (const [name, value] of source.nameTree('JavaScript')) { const made = copier.action(value, set); if (made) add(scripts, name, made, source); }
    const attached = source.nameTree('EmbeddedFiles');
    if (part) job.report.attachments += attached.length;
    else {
      for (const [name, value] of attached) { const made = copier.copy(value, set); if (made !== source.PDFNull) add(files, name, made, source); }
      linked.push(...source.list(source.catalog, 'AF').map(item => copier.copy(item, set)).filter(item => item !== source.PDFNull));
      if (single && copier === copiers[0] && source.raw(source.catalog, 'Collection')) catalog.set(source.PDFName.of('Collection'), copier.copy(source.raw(source.catalog, 'Collection'), set));
    }
  }
  if (!copiers.length) return;
  const { PDFName, PDFDict } = copiers[0].source;
  const made = PDFDict.withContext(context);
  for (const [name, map] of [['Dests', places], ['JavaScript', scripts], ['EmbeddedFiles', files]]) {
    if (map.size) made.set(PDFName.of(name), context.register(nameTree(context, [...map].map(([text, [object, value]]) => [text, object, value]))));
  }
  if (made.keys().length) catalog.set(PDFName.of('Names'), made);
  if (old.size) { const dict = PDFDict.withContext(context); for (const [name, value] of old) dict.set(name, value); catalog.set(PDFName.of('Dests'), dict); }
  if (linked.length) catalog.set(PDFName.of('AF'), context.obj(linked));
}

// Layers: those that the copied pages use, switched on or off as before.
function mergeLayers(job, copiers, catalog) {
  const { context } = job;
  const groups = [], off = [], order = [], view = {};
  for (const copier of copiers) {
    const { source } = copier;
    const all = source.dict(source.raw(source.catalog, 'OCProperties'));
    if (!all) continue;
    const { PDFRef, PDFArray, PDFNull } = source;
    const layers = new Set(source.list(all, 'OCGs'));
    const target = ref => { const made = copier.made.get(ref); return made && made !== PDFNull ? made : null; };
    const present = [...layers].filter(target);
    if (!present.length) continue;
    groups.push(...present.map(target));
    off.push(...present.filter(ref => source.offLayers.has(ref)).map(target));
    const settings = source.dict(source.raw(all, 'D'));
    const narrow = list => {
      const made = [];
      for (const item of list) {
        if (item instanceof PDFRef && layers.has(item)) { if (target(item)) made.push(target(item)); continue; }
        const found = source.read(item);
        if (found instanceof PDFArray) { const inner = narrow(found.asArray()); if (inner.some(part => part instanceof PDFRef || part instanceof PDFArray)) made.push(context.obj(inner)); }
        else if (found) made.push(found.clone());
      }
      return made;
    };
    order.push(...narrow(source.list(settings, 'Order')));
    for (const name of ['RBGroups', 'Locked']) (view[name] ??= []).push(...narrow(source.list(settings, name)));
    for (const item of source.list(settings, 'AS')) {
      const dict = source.dict(item);
      const own = narrow(source.list(dict, 'OCGs'));
      if (!own.length) continue;
      const made = copier.fill(source.PDFDict.withContext(context), dict, copier.sets[0], new Set(['OCGs']));
      made.set(source.PDFName.of('OCGs'), context.obj(own));
      (view.AS ??= []).push(made);
    }
    for (const name of ['Name', 'Creator', 'ListMode', 'Intent']) if (!view[name] && source.raw(settings, name)) view[name] = copier.copy(source.raw(settings, name), copier.sets[0]);
  }
  if (!groups.length) return;
  const { PDFName, PDFDict, PDFArray } = copiers[0].source;
  const existing = context.lookup(catalog.get(PDFName.of('OCProperties')));
  if (existing instanceof PDFDict) {
    // Layers of a page that is drawn into a document with layers of its own.
    const add = (dict, name, items) => dict?.set(PDFName.of(name), context.obj([...(dict.lookupMaybe(PDFName.of(name), PDFArray)?.asArray() || []), ...items]));
    const settings = existing.lookupMaybe(PDFName.of('D'), PDFDict);
    add(existing, 'OCGs', groups);
    add(settings, 'OFF', off);
    add(settings, 'ON', groups.filter(group => !off.includes(group)));
    add(settings, 'Order', order);
    return;
  }
  const lists = Object.fromEntries(Object.entries({ OFF: off, Order: order, ...view }).filter(([, value]) => !Array.isArray(value) || value.length));
  catalog.set(PDFName.of('OCProperties'), context.obj({ OCGs: groups, D: { BaseState: 'ON', ...lists } }));
}

function mergeLabels(job, pages, catalog) {
  const labels = pages.map((page, position) => {
    const own = page.copier ? [page.copier, page.index] : page.place.length === 1 ? [page.place[0].copier, page.place[0].index] : null;
    return own?.[0].source.labels?.[own[1]] || { style: 'D', prefix: '', number: position + 1, physical: true };
  });
  if (labels.every(label => label.physical)) return;
  const { PDFName, PDFHexString, PDFNumber } = (pages.find(page => page.copier)?.copier || pages.find(page => page.place?.length).place[0].copier).source;
  const ranges = [];
  labels.forEach((label, index) => {
    const last = labels[index - 1];
    // Without a style there is only the prefix, which is the same for every page of the range.
    if (last && last.style === label.style && last.prefix === label.prefix && (!label.style || last.number + 1 === label.number)) return;
    ranges.push(PDFNumber.of(index), job.context.obj({ ...(label.style ? { S: label.style } : {}), ...(label.prefix ? { P: PDFHexString.fromText(label.prefix) } : {}), ...(label.style && label.number !== 1 ? { St: label.number } : {}) }));
  });
  catalog.set(PDFName.of('PageLabels'), job.context.obj({ Nums: ranges }));
}

// ---- Form values ----

const fieldModels = {
  text: ['PDFTextField', 'PDFAcroText', 'defaultTextFieldAppearanceProvider'], menu: ['PDFDropdown', 'PDFAcroComboBox', 'defaultDropdownAppearanceProvider'],
  list: ['PDFOptionList', 'PDFAcroListBox', 'defaultOptionListAppearanceProvider'], push: ['PDFButton', 'PDFAcroPushButton', 'defaultButtonAppearanceProvider'],
  check: ['PDFCheckBox', 'PDFAcroCheckBox', 'defaultCheckBoxAppearanceProvider'], radio: ['PDFRadioGroup', 'PDFAcroRadioButton', 'defaultRadioGroupAppearanceProvider'],
};
function fieldKind(source, node, flags) {
  const flag = bit => Boolean(flags & (1 << (bit - 1)));
  const type = source.fieldValue(node, 'FT')?.decodeText?.();
  if (type === 'Btn') return flag(17) ? 'push' : flag(16) ? 'radio' : 'check';
  return type === 'Tx' ? 'text' : type === 'Ch' ? (flag(18) ? 'menu' : 'list') : null;
}

// One of the fonts that every reader has. pdf-lib measures pairs of letters such as AV closer together than it draws them, so
// a text that it fits into a box could be cut off at the end. This font measures every letter by itself, as it is drawn.
export async function readerFont(document, name) {
  const font = await document.embedFont(name), measure = font.widthOfTextAtSize.bind(font), widths = new Map();
  const widthOf = char => { if (!widths.has(char)) widths.set(char, measure(char, 1)); return widths.get(char); };
  font.widthOfTextAtSize = (text, size) => { let width = 0; for (const char of text) width += widthOf(char); return width * size; };
  return font;
}

// Stores drawings of the current values for the visible form boxes on the given pages, so that the values can become part
// of the page. A form can ask readers to draw its values themselves (/NeedAppearances). What is stored in the file can then
// be empty or show older values; LibreOffice, for example, writes fields without their text. A drawing that shows the
// current value stays, because it can have an embedded font or a number format. Returns how many values are
//   lost         not drawn, because they are damaged or only another program can draw them (barcodes),
//                and nothing in the file shows them
//   older        not drawn either, but the file has a drawing, which may show an older value
//   unformatted  drawn as they are stored, although a script of the field gives them another form, such as $1,234.50
//   ticked       ticks that had no drawing under the name the box asks for
//   missing      characters that no installed font has and the device does not either, if there are any
//   pictures     true if there are characters that the browser has drawn
export async function drawFormValues(document, indices, { load: loadFont } = {}) {
  const source = await pdfSource(document);
  const { context, PDFName, PDFDict, PDFStream } = source;
  const key = name => PDFName.of(name);
  const found = { lost: 0, older: 0, unformatted: 0, ticked: 0 };
  const anew = source.get(source.form, 'NeedAppearances') === source.PDFBool.True;
  const fonts = new Map();
  const useFont = async name => {
    if (!fonts.has(name)) fonts.set(name, await readerFont(source.document, name));
    return fonts.get(name);
  };
  let type;
  // Letters outside Western European come from the installed fonts.
  const drawValue = async (node, box, parts) => {
    const name = fieldFont(source, node), font = await useFont(name);
    try { return drawBox(source, node, box, { ...parts, font }); }
    catch {
      type ??= await pdfText(source.document, loadFont ? { load: loadFont } : {});
      return drawBox(source, node, box, { ...parts, font: await wideFont(source, type[/Bold/.test(name) ? 'bold' : 'regular'], font, [...parts.values, ...parts.options || []]) });
    }
  };
  const store = (box, look) => box.set(key('AP'), context.obj({ N: look }));
  for (const index of new Set(indices)) for (const { value, dict: box, isField } of source.shownNotes(index)) {
    if (!isField || !readBox(context, source.raw(box, 'Rect'))) continue;
    const node = source.fields.get(value) || { dict: box, parent: source.fields.get(source.raw(box, 'Parent')) };
    const flags = source.fieldValue(node, 'Ff')?.asNumber?.() || 0;
    const kind = fieldKind(source, node, flags);
    const drawing = source.get(source.dict(source.raw(box, 'AP')), 'N');
    const stored = drawing instanceof PDFStream || drawing instanceof PDFDict ? drawing : null;
    if (kind === 'check' || kind === 'radio') {
      if (stored instanceof PDFStream) continue;
      let state = source.name(box, 'AS');
      if (!state) {
        const held = plain(source.fieldValue(node, 'V'));
        state = held && (stored ? stored.has(key(held)) : kind === 'check') ? held : 'Off';
        box.set(key('AS'), key(state));
      }
      if (state === 'Off' ? stored : leavesMarks(source, source.get(stored, state))) continue;
      // Another button of a group is the chosen one.
      if (kind === 'radio' && node.parent?.kids.some(kid => source.dict(source.raw(source.dict(source.raw(kid.dict, 'AP')), 'N'))?.has(key(state)))) continue;
      const looks = stored?.clone() || PDFDict.withContext(context);
      const others = looks.entries().filter(([name, look]) => name !== key('Off') && leavesMarks(source, source.read(look)));
      try {
        looks.set(key(state), others.length === 1 ? others[0][1] : drawBox(source, node, box, { kind, flags, part: state === 'Off' ? 'off' : 'on' }));
        store(box, looks);
        if (state !== 'Off') found.ticked++;
      } catch { if (state !== 'Off') found.lost++; }
      continue;
    }
    const { options, values } = shownValue(source, node, kind, flags);
    const hasValue = values.some(text => text.trim());
    // The value of a barcode field is what the bars stand for, not a text to read. Only the stored drawing has the bars.
    if (source.fieldValue(node, 'PMD')) { if (hasValue && !leavesMarks(source, stored)) found.lost++; continue; }
    const shows = stored instanceof PDFStream && leavesMarks(source, stored, kind !== 'push');
    if (!kind) { if (!stored && hasValue) found.lost++; continue; }
    // The script can also leave a field blank on purpose, for example to hide a zero.
    const format = source.raw(source.dict(source.fieldValue(node, 'AA')), 'F');
    if (stored && (kind === 'push' || !anew) && (shows || !hasValue || format)) continue;
    if (shows && kind !== 'list' && showsValue(shownText(source, stored), values[0], format)) continue;
    try {
      store(box, await drawValue(node, box, { kind, flags, options, values }));
      if (format && hasValue) found.unformatted++;
    } catch (error) {
      if (loadProblem(error)) throw error;
      if (shows) found.older++; else if (hasValue) found.lost++;
    }
  }
  if (fonts.size) await source.document.flush();
  if (type?.missing.length) found.missing = type.missing;
  if (type?.pictures) found.pictures = true;
  return found;
}

// Draws the fields that were changed with document.getForm(). pdf-lib does it when it saves, but stops at letters outside
// Western European. Returns a report for assemblyNote. `barcodes` in it counts the barcodes that may hold older data now.
export async function drawChangedFields(document, options) {
  const form = document.formCache.getValue();
  if (!form) return {};
  const { PDFName, PDFOptionList, PDFTextField } = await load(), font = form.getDefaultFont(), others = [];
  let changed = false, barcodes = 0;
  for (const field of form.getFields()) {
    changed ||= form.fieldIsDirty(field.ref);
    if ([field.acroField, ...field.acroField.getWidgets()].some(({ dict }) => dict.has(PDFName.of('PMD')))) { barcodes++; form.markFieldAsClean(field.ref); continue; }
    if (!field.needsAppearancesUpdate()) continue;
    // pdf-lib changes the stated font before it finds out that it cannot write the text.
    const dicts = [field.acroField, ...field.acroField.getWidgets()].map(item => item.dict), stated = dicts.map(dict => dict.get(PDFName.of('DA')));
    try {
      // It takes no care of the letter size of a list box, and draws it from the first option on.
      if (field instanceof PDFOptionList) throw new Error('drawBox() draws list boxes.');
      if (field instanceof PDFTextField && field.isMultiline() && field.getText()?.length > longText) throw new Error('drawBox() breaks long texts faster.');
      // It would also draw what a list stores, and not what it shows for that.
      const held = field.acroField.getOptions && field.acroField.getValues().map(plain);
      if (held && field.acroField.getOptions().some(({ value, display }) => held.includes(plain(value)) && plain(display) !== plain(value))) throw new Error('This list shows another text.');
      field.defaultUpdateAppearances(font);
    } catch {
      dicts.forEach((dict, i) => { if (stated[i]) dict.set(PDFName.of('DA'), stated[i]); else dict.delete(PDFName.of('DA')); });
      others.push(field);
    }
  }
  const report = changed && barcodes ? { barcodes } : {};
  if (!others.length) return report;
  for (const field of others) {
    for (const { dict } of field.acroField.getWidgets()) dict.delete(PDFName.of('AP'));
    form.markFieldAsClean(field.ref);
  }
  const { missing, pictures, lost, older, unformatted } = await drawFormValues(document, document.getPageIndices(), options);
  // All values are drawn now. Readers that are still asked to draw them would use a font without these letters.
  if (!lost && !older && !unformatted && !barcodes) form.acroForm.dict.delete(PDFName.of('NeedAppearances'));
  return { ...report, lost, ...(missing ? { missing } : {}), ...(pictures ? { pictures } : {}) };
}

const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// Whether the text of a drawing is this value, or with a format script the same value in another form: 1234.5 as
// $1,234.50, 5551234567 as (555) 123-4567, 2024-06-23 as 23 June 2024. If that is not certain the answer is no.
function showsValue(shown, value, format) {
  const bare = text => text.replace(/\s/g, ''), digits = text => text.replace(/\D/g, '');
  if (bare(shown) === bare(value)) return true;
  if (!format || !digits(shown) || !digits(value)) return false;
  const negative = /^\D*[-\u2212]|^[^\d(]*\(.*\)\D*$/.test(shown);
  const number = Number(value.replace(',', '.'));
  if (!/[.,']/.test(shown) && digits(shown) === digits(value) && negative === number < 0) return true;
  if (Number.isNaN(number)) {
    const found = text => [...text.match(/\d+/g), ...monthNames.flatMap((name, i) => (new RegExp(`(?:\\b|\\d)${name}`, 'i').test(text) ? [i + 1] : []))].map(part => Number(part) % 100);
    const [ours, theirs] = [shown, value].map(text => found(text).sort((a, b) => a - b).join());
    return ours.includes(',') && ours === theirs;
  }
  if (negative !== number < 0) return false;
  // The last separator stands before the decimals, or all of them group digits.
  const groups = shown.match(/[.,]?\d[\d.,'\u2019\s]*/)[0].replace(/[^\d.,]/g, '').split(/[.,]/), last = groups.pop(), before = groups.join('');
  const target = Math.abs(number) * (shown.includes('%') ? 100 : 1);
  const near = (amount, decimals) => Math.abs(amount - target) <= 0.500001 * 10 ** -decimals;
  return (groups.length > 0 && near(Number(`${before}.${last}`), last.length)) || ((!groups.length || last.length === 3) && near(Number(before + last), 0));
}

// The standard font that a field types with. Arial, Times New Roman and Courier New are as wide as the standard fonts.
const shortFontNames = {
  HeBo: 'Helvetica-Bold', HeOb: 'Helvetica-Oblique', HeBO: 'Helvetica-BoldOblique', TiRo: 'Times-Roman', TiBo: 'Times-Bold', TiIt: 'Times-Italic', TiBI: 'Times-BoldItalic',
  Cour: 'Courier', CoBo: 'Courier-Bold', CoOb: 'Courier-Oblique', CoBO: 'Courier-BoldOblique',
};
function fieldFont(source, node) {
  const look = rawText(source.fieldValue(node, 'DA') ?? source.get(source.form, 'DA'));
  const name = [...look.matchAll(/\/([^\s/()<>[\]{}%]+)\s+[-+.\d]+\s+Tf/g)].at(-1)?.[1] || '';
  const listed = source.dict(source.raw(source.dict(source.raw(source.dict(source.raw(source.form, 'DR')), 'Font')), name));
  const font = source.name(listed, 'BaseFont') || shortFontNames[name] || name;
  const family = font.match(/^(?:[A-Z]{6}\+)?(Times|Courier)/)?.[1] || 'Helvetica';
  const style = (/bold/i.test(font) ? 'Bold' : '') + (/italic|oblique/i.test(font) ? (family === 'Times' ? 'Italic' : 'Oblique') : '');
  return family + (style ? '-' + style : family === 'Times' ? '-Roman' : '');
}

// What a reader shows for a field: the names of the chosen options instead of their stored values, and stars for a password.
function shownValue(source, node, kind, flags) {
  const { PDFArray, PDFStream, PDFHexString } = source;
  const text = value => {
    const found = source.read(value);
    const string = found instanceof PDFStream ? PDFHexString.of(Array.from(streamBytes(source, found), byte => byte.toString(16).padStart(2, '0')).join('')) : found;
    return plain(string).replace(/\r\n?/g, '\n');
  };
  const held = source.fieldValue(node, 'V');
  if (!['menu', 'list'].includes(kind)) return { values: [kind === 'text' && flags & (1 << 13) ? '*'.repeat(text(held).length) : text(held)] };
  const options = (source.fieldValue(node, 'Opt')?.asArray?.() || []).map(item => { const pair = source.read(item); return pair instanceof PDFArray ? pair.asArray().map(text) : [text(pair)]; });
  const values = (held instanceof PDFArray ? held.asArray() : [held]).map(text).map(value => options.find(([name]) => name === value)?.[1] ?? value);
  return { options: options.map(([name, shown]) => shown ?? name), values };
}

// Stands in for a font of pdf-lib while it lays out a field. It measures with all installed fonts, and in place of each text
// pdf-lib writes a number, which lettered() replaces by the letters.
async function wideFont({ PDFHexString }, face, basic, values) {
  await face.use(values);
  const texts = [];
  return {
    face, texts, name: 'Text',
    encodeText: text => PDFHexString.of((texts.push(text) - 1).toString(16).padStart(8, '0')),
    widthOfTextAtSize: (text, size) => face.width(text, size),
    heightAtSize: (size, options) => basic.heightAtSize(size, options),
  };
}
// Returns the drawing with its letters, and the fonts and pictures it uses.
function lettered({ PDFName, PDFOperator }, operators, { face, texts, across }) {
  const Font = {}, XObject = {}, out = [];
  let size = 0, drawn = [], place = [], color;
  const resource = (list, letter) => (tag, ref) => { const name = `${letter}${Object.keys(list).length + 1}`; list[name] = ref; return PDFName.of(name); };
  const page = { node: { newFontDictionary: resource(Font, 'F'), newXObject: resource(XObject, 'I') }, pushOperators: (...list) => { drawn = list; } };
  for (const operator of operators) {
    // The letters bring their own fonts.
    if (operator.name === 'Tf') { size = operator.args[1].asNumber(); continue; }
    if (operator.name === 'Tm') place = operator.args;
    else if (['g', 'rg', 'k'].includes(operator.name)) {
      const [first, second, third, key] = operator.args.map(value => value.asNumber());
      color = operator.name === 'g' ? { type: 'Grayscale', gray: first } : operator.name === 'rg' ? { type: 'RGB', red: first, green: second, blue: third } : { type: 'CMYK', cyan: first, magenta: second, yellow: third, key };
    }
    if (operator.name === 'Tj') {
      const text = texts[parseInt(operator.args[0].asString(), 16)];
      // Of a line from the right that is longer than the box, the beginning stays in sight.
      const x = isRight(text) && place[4].asNumber() >= 0 ? Math.min(0, across - face.width(text, size)) : 0;
      drawn = [];
      // Pictures cannot stand inside a text. So these lines are drawn on their own.
      if (face.pieces(text).some(piece => piece.drawn)) {
        face.draw(page, text, { x, y: 0, size, color });
        out.push(...[['ET'], ['q'], ['cm', ...place]].map(([name, ...args]) => PDFOperator.of(name, args)), ...drawn, ...['Q', 'BT'].map(name => PDFOperator.of(name)));
        continue;
      }
      face.draw(page, text, { x, y: 0, size });
      // Without the start of the text, its place and the end, which the drawing has already.
      out.push(...(x ? [PDFOperator.of('Td', [String(x), '0'])] : []), ...drawn.slice(2, -1));
    } else out.push(operator);
  }
  return [out, { Font, ...(Object.keys(XObject).length ? { XObject } : {}) }];
}

const sizeInFont = /(\/(?<!\/\S*?\/)\S+\s+)(-?[\d.]+)(\s+Tf)/;
// Letter size and first visible row of a list box, for a space of width × height points. Programs such as pdf-lib store
// the largest letters that fit an empty box, 69 points for example. Such a size counts as `unusable` when the widest
// option or two rows do not fit. Then, and when the form leaves the size open (0), it is at most 12 points, and smaller
// when that makes room for the widest option or for all rows and the letters stay readable.
export function listFit({ options, values, first = 0, size, width, height, font }) {
  const widest = Math.max(1, ...options.map(text => font.widthOfTextAtSize(text, 100) / 100)), row = font.heightAtSize(100) / 100 * 1.2;
  const rows = given => Math.max(1, Math.floor(height / (row * given) + 1e-6));
  const unusable = size > 12 && (widest * size > width || (options.length > 1 && rows(size) < 2));
  if (!size || unusable) {
    // At less than 8 points a long option is better broken into lines.
    size = Math.min(12, Math.max(8, (width - .1) / widest), Math.max(4, height / row));
    const all = height / row / options.length;
    if (all < size && all >= 7) size = all;
    size = Math.floor(size * 10) / 10;
  }
  // The chosen option has to be in sight.
  const chosen = options.findIndex(text => values.includes(text)), seen = rows(size);
  if (chosen >= 0 && (chosen < first || chosen >= first + seen)) first = Math.min(chosen, Math.max(0, options.length - seen));
  return { size, first, unusable };
}
// The lines of a text for a box of this width, broken where pdf-lib breaks them. pdf-lib tries every possible end of every
// line from the whole rest of the text, which takes minutes for a few pages. It also leaves a word that is wider than the
// box, and all that follows it, on one line, so that most of it cannot be seen. Here such a word goes on in the next line.
const longText = 500;
const plainLines = text => text.replace(/[\t\u0085\u2028\u2029]/g, '    ').replace(/[\b\v]/g, '').split(/[\n\f\r]/);
function brokenLines(text, width, measure) {
  return plainLines(text).flatMap(source => {
    const lines = [], marked = paragraph(source);
    let line = '', gap = '';
    for (const part of source.match(/\s+|\S+/g) || []) {
      if (/\s/.test(part)) { gap = part; continue; }
      if (line && measure(line + gap + part) >= width) { lines.push(line); line = part; } else line += gap + part;
      gap = '';
      if (measure(line) < width) continue;
      const signs = characters(line);
      line = '';
      for (const sign of signs) { if (line && measure(line + sign) >= width) { lines.push(line); line = ''; } line += sign; }
    }
    return [...lines, gap && measure(line + gap) < width ? line + gap : line].map(marked);
  });
}
// The size that pdf-lib takes for a text whose size the form leaves open: the largest whole one at which all lines fit.
function openSize(text, width, height, font) {
  const lines = plainLines(text).map(line => line.split(' ').map((word, i, all) => font.widthOfTextAtSize(i < all.length - 1 ? word + ' ' : word, 1000) / 1000));
  let size = 4;
  for (; size < 500; size++) {
    let used = 0;
    for (const line of lines) {
      let room = width;
      used++;
      for (const word of line) { room -= word * size; if (room <= 0) { used += Math.max(1, Math.ceil(word * size / width)); room = width - word * size % width; } }
    }
    if (used * font.heightAtSize(size) * 1.2 > height) return size - 1;
  }
  return size;
}
// Lets pdf-lib draw one box of a field and returns a reference to the drawing. pdf-lib reads from a single dictionary and
// writes to it too, so it gets one with everything the field takes over from its parents and from the form.
function drawBox(source, node, box, { kind, flags, options = [], values = [], part, font }) {
  const { context, document, PDFDict, PDFName, PDFHexString, PDFWidgetAnnotation, PDFRef } = source;
  const dict = PDFDict.withContext(context);
  const put = (name, value) => { if (value !== undefined) dict.set(PDFName.of(name), value); };
  const texts = list => context.obj(list.map(text => PDFHexString.fromText(text)));
  const [left, bottom, right, top] = readBox(context, source.raw(box, 'Rect'));
  put('Rect', context.obj([left, bottom, right, top]));
  for (const name of ['MK', 'BS']) put(name, source.get(box, name));
  for (const name of ['DA', 'Q']) put(name, source.fieldValue(node, name) ?? source.get(source.form, name));
  put('Ff', context.obj(kind === 'list' ? flags & ~(1 << 19) : flags));
  const edge = 2 * ((source.get(source.dict(source.raw(box, 'BS')), 'W')?.asNumber?.() ?? 0) + 1), turned = (source.get(source.dict(source.raw(box, 'MK')), 'R')?.asNumber?.() || 0) % 180;
  const [across, down] = (turned ? [top - bottom, right - left] : [right - left, top - bottom]).map(side => side - edge);
  const stated = plain(dict.get(PDFName.of('DA'))), size = Number(stated.match(sizeInFont)?.[2]) || 0;
  const withSize = size => PDFHexString.fromText(sizeInFont.test(stated) ? stated.replace(sizeInFont, `$1${size}$3`) : `${stated} /Helv ${size} Tf`.trim());
  if (kind === 'text') {
    let text = values[0];
    if (flags & (1 << 12) && across > 0) {
      const used = size > 0 ? size : openSize(text, across, down, font);
      text = brokenLines(text, across, line => font.widthOfTextAtSize(line, used)).join('\n');
      if (!(size > 0)) put('DA', withSize(used));
    }
    const cells = source.fieldValue(node, 'MaxLen');
    // In a field with a cell for each letter, pdf-lib fills the cells from the left.
    if (cells && flags & (1 << 24) && hasRight(text)) text = runs(text).map(({ from, to, right }) => (right ? [...text.slice(from, to)].reverse().map(char => mirrored(char) || char).join('') : text.slice(from, to))).join('');
    put('V', PDFHexString.fromText(text));
    if (cells?.asNumber?.() >= values[0].length) put('MaxLen', cells);
  } else if (kind === 'menu' || kind === 'list') {
    put('V', texts(values));
    let first = source.fieldValue(node, 'TI')?.asNumber?.() || 0;
    if (kind === 'list') {
      const fit = listFit({ options, values, first, size, width: across, height: down, font });
      put('DA', withSize(fit.size));
      // Other programs draw the list anew when it is used. They should not fall back to a size that does not work.
      if (fit.unusable) box.set(PDFName.of('DA'), withSize(fit.size));
      if (fit.first !== first) node.dict.set(PDFName.of('TI'), context.obj(first = fit.first));
    }
    put('Opt', texts(options.slice(first)));
  }
  const [field, model, provider] = fieldModels[kind], ref = PDFRef.of(0);
  const drawn = source[provider](source[field].of(source[model].fromDict(dict, ref), ref, document), PDFWidgetAnnotation.fromDict(dict), font);
  const { normal = drawn } = drawn;
  const [look, resources] = font?.face ? lettered(source, normal, { ...font, across }) : [part ? normal[part] : normal, font ? { Font: { [font.name]: font.ref } } : {}];
  return context.register(context.formXObject(look, { BBox: [0, 0, right - left, top - bottom], Resources: resources }));
}

// The short names belong to pictures inside page contents, but readers know them everywhere.
const shortFilters = { Fl: 'FlateDecode', LZW: 'LZWDecode', A85: 'ASCII85Decode', AHx: 'ASCIIHexDecode', RL: 'RunLengthDecode' };
// What a stream holds. `lib` is pdf-lib or a Source.
function streamBytes(lib, stream) {
  const { PDFRawStream, PDFDict, PDFArray, PDFName, PDFNull, decodePDFRawStream } = lib;
  if (!(stream instanceof PDFRawStream)) return stream.getUnencodedContents();
  const { context } = stream.dict;
  const entry = name => context.lookup(stream.dict.get(PDFName.of(name)));
  const listed = held => (held instanceof PDFArray ? held.asArray().map(item => context.lookup(item)) : [held]);
  const filters = listed(entry('Filter')).filter(item => item && item !== PDFNull), held = entry('DecodeParms'), settings = listed(held);
  let data = stream.contents;
  try {
    for (const [i, filter] of filters.entries()) {
      const name = shortFilters[filter.decodeText()] || filter.decodeText();
      // Some programs name a filter although they have nothing to store. pdf-lib looks for the start of the packed bytes.
      if (!data.length || (name === 'FlateDecode' && data.every(byte => byte === 10 || byte === 13 || byte === 32))) return new Uint8Array();
      const step = PDFDict.withContext(context), own = held instanceof PDFArray ? settings[i] : i === filters.length - 1 && held;
      step.set(PDFName.of('Filter'), PDFName.of(name));
      if (own instanceof PDFDict) step.set(PDFName.of('DecodeParms'), own);
      data = undoPredictor(lib, decodePDFRawStream(PDFRawStream.of(step, data)).decode(), own);
    }
  } catch (cause) { throw new Error('A damaged part of this PDF cannot be read. Validate PDF can tell more.', { cause }); }
  return data;
}

const contentText = (source, stream) => Array.from(streamBytes(source, stream), byte => String.fromCharCode(byte)).join('');
// Strings in the contents of a drawing as { index, text }, without the brackets of dictionaries, which are not part of one.
function contentStrings(content) {
  const found = [], begins = /<<|>>|[(<]/g, letters = /\((?:\\[^]|[^\\()]|\((?:\\[^]|[^\\()])*\))*(\)?)/y, codes = /<[\s\da-f]*>/iy;
  // Where a string has no end, an escaped bracket in it begins none that has one.
  let open = 0;
  const isEscaped = at => { let count = 0; while (content[at - 1 - count] === '\\') count++; return count % 2 > 0; };
  for (let match; (match = begins.exec(content));) {
    const { 0: sign, index } = match;
    if (sign.length > 1 || sign === '(' && index < open && isEscaped(index)) continue;
    const form = sign === '(' ? letters : codes;
    form.lastIndex = index;
    const whole = form.exec(content);
    if (!whole) continue;
    if (whole[1] === '') { open = form.lastIndex; continue; }
    found.push({ index, text: whole[0] });
    begins.lastIndex = form.lastIndex;
  }
  return found;
}
/** The contents of a drawing without their strings: \0 stands for each one that shows something. */
export function withoutStrings(content) {
  let bare = '', from = 0;
  for (const { index, text } of contentStrings(content)) { bare += content.slice(from, index).replace(/<<|>>/g, ' ') + (text.slice(1, -1).trim() ? ' \0 ' : ' '); from = index + text.length; }
  return bare + content.slice(from).replace(/<<|>>/g, ' ');
}

// The text of a drawing if its fonts have the usual codes for letters. Otherwise it does not make sense, or it is empty.
function shownText(source, look) {
  let content;
  try { content = contentText(source, look); } catch { return ''; }
  const bytes = contentStrings(content)
    .flatMap(({ text }) => [...(text[0] === '(' ? source.PDFString.of(text.slice(1, -1)) : source.PDFHexString.of(text.slice(1, -1).replace(/\s/g, ''))).asBytes()]);
  return new TextDecoder('windows-1252').decode(Uint8Array.from(bytes));
}

// Whether a drawing leaves anything on the page. With `letters` only text counts, not a background or a border.
function leavesMarks(source, look, letters = false) {
  if (!(look instanceof source.PDFStream)) return false;
  let content;
  try { content = contentText(source, look); } catch { return true; }
  // Keep only whether a string is empty. Its text could look like an operator.
  const bare = withoutStrings(content);
  if (/\0[\s\]\d.+-]*(?:T[jJ]|['"])/.test(bare) || /\sDo\b/.test(bare)) return true;
  return !letters && /(?:^|[\s\]])(?:[fF]\*?|[bB]\*?|[sS]|sh|BI)(?=\s|$)/.test(bare);
}

// Makes the form fields part of their pages, as the reader sees them, and removes the form. Hidden fields leave no trace.
// Returns a report for assemblyNote.
export async function flattenForm(document) {
  const { pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } = await load();
  const source = await pdfSource(document);
  const { lost, older, unformatted, missing, pictures } = await drawFormValues(source, source.pages.keys());
  for (const [index, page] of source.pages.entries()) {
    const looks = source.looks(index).filter(note => note.isField && note.look);
    if (looks.length) ownContents(page, source);
    for (const { look, ref, matrix } of looks) {
      asForm(source, look);
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matrix), drawObject(page.node.newXObject('Field', ref)), popGraphicsState());
    }
    const rest = source.notes[index].filter(note => source.name(source.dict(note), 'Subtype') !== 'Widget');
    if (rest.length === source.notes[index].length) continue;
    const key = source.PDFName.of('Annots');
    if (rest.length) page.node.set(key, source.context.obj(rest)); else page.node.delete(key);
  }
  // Tags can still refer to the fields. Without the objects nothing of the old values stays in the file.
  for (const ref of source.fields.keys()) source.context.delete(ref);
  source.catalog.delete(source.PDFName.of('AcroForm'));
  return { lost, older, unformatted, ...(missing ? { missing } : {}), ...(pictures ? { pictures } : {}) };
}

// Makes a page of one document drawable on the pages of another, upright and as the reader sees it.
// Returns { width, height, draw(page, { x, y, width, height }), report }; x and y are the bottom left corner.
export async function embedView(document, from, index) {
  const { pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } = await load();
  const source = await pdfSource(from);
  const job = newJob(document.context);
  const copier = new Copier(job, source);
  // Its tags stay behind, so its numbers would point at the tags of the other document.
  copier.untagged = true;
  copier.newSet();
  Object.assign(job.report, await drawFormValues(source, [index]));
  const drawing = copier.drawing(index);
  job.finish();
  mergeLayers(job, [copier], document.catalog);
  const view = pageView(source.pages[index]);
  const { lost, older, unformatted, undrawn, missing, pictures } = job.report;
  return {
    width: view.width, height: view.height, report: { lost, older, unformatted, undrawn, ...(missing ? { missing } : {}), ...(pictures ? { pictures } : {}) },
    draw(page, { x = 0, y = 0, width = view.width, height = view.height } = {}) {
      if (!drawing) return;
      const matrix = chain(view.inverse, [width / view.width, 0, 0, height / view.height, x, y]);
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matrix), drawObject(page.node.newXObject('Page', drawing)), popGraphicsState());
    },
  };
}

// Tells the reader in a few sentences what could not come along. Empty when nothing was left out. Takes one report, or
// a list of them when one document was split into several files.
export function assemblyNote(report) {
  if (Array.isArray(report)) {
    const total = name => report.reduce((sum, item) => sum + item[name], 0);
    // Every file lacks the bookmarks of the others, and each of them left the same attachments behind.
    return report.length ? assemblyNote({ ...report[0], links: total('links'), bookmarks: 0, signatures: total('signatures'), renamed: total('renamed'), lost: total('lost'), older: total('older'), unformatted: total('unformatted'), missing: [...new Set(report.flatMap(item => item.missing || []))], pictures: report.some(item => item.pictures) }) : '';
  }
  const count = (number, one, many = one + 's') => `${number} ${number === 1 ? one : many}`;
  const { links = 0, bookmarks = 0, attachments, signatures, renamed, drawnFields, formLeft, undrawn, lost = 0, older = 0, unformatted = 0, barcodes = 0, missing = [], pictures } = report;
  const dead = [links && count(links, 'link'), bookmarks && count(bookmarks, 'bookmark')].filter(Boolean);
  return [
    dead.length && `${dead.join(' and ')} to pages that are not in the new file ${links + bookmarks === 1 ? 'was' : 'were'} removed.`,
    renamed && `${count(renamed, 'form field')} had a name that was already used and got a new one, so that each keeps its own value.`,
    drawnFields && (formLeft ? 'Form fields on the changed pages can no longer be filled in.' : 'Form fields are now part of the page and can no longer be filled in.'),
    lost && `${count(lost, 'form value')} could not be drawn and ${lost === 1 ? 'is' : 'are'} missing.`,
    older && `${count(older, 'form value')} could not be drawn anew, so the page may show ${older === 1 ? 'an older one' : 'older ones'}.`,
    unformatted && `${count(unformatted, 'form value')} may be shown without ${unformatted === 1 ? 'its' : 'their'} number or date format.`,
    lost + older + unformatted && 'To keep every value as your PDF reader shows it, first print the form to a PDF file there.',
    barcodes && `${count(barcodes, 'barcode')} in this form may still hold the data from before. Only the program that the form was made for can draw ${barcodes === 1 ? 'it' : 'them'} anew.`,
    missingNote(missing),
    pictures && PICTURES_NOTE,
    undrawn && `${count(undrawn, 'annotation')} could not be drawn and ${undrawn === 1 ? 'is' : 'are'} missing.`,
    signatures && `${count(signatures, 'digital signature')} ${signatures === 1 ? 'was' : 'were'} removed, because a signature is valid only for the original file.`,
    attachments && `${count(attachments, 'attached file')} ${attachments === 1 ? 'was' : 'were'} not copied.`,
  ].filter(Boolean).join(' ');
}

// ---- Attached files ----

export const streamData = async (document, stream) => streamBytes(await load(), stream);
// Bytes can be stored as differences to their neighbours. pdf-lib leaves out this last step of reading them.
function undoPredictor({ PDFDict, PDFName }, data, settings) {
  const number = (name, otherwise) => (settings instanceof PDFDict && settings.lookup(PDFName.of(name))?.asNumber?.()) || otherwise;
  const kind = number('Predictor', 1), depth = number('BitsPerComponent', 8);
  if (kind < 2) return data;
  const step = Math.max(1, number('Colors', 1) * depth >> 3), row = Math.ceil(number('Colors', 1) * depth * number('Columns', 1) / 8);
  if (kind === 2) {
    if (depth !== 8) throw new Error('This stream cannot be read.');
    const out = data.slice();
    for (let i = 0; i < out.length; i++) if (i % row >= step) out[i] += out[i - step];
    return out;
  }
  const rows = Math.ceil(data.length / (row + 1)), out = new Uint8Array(data.length - rows);
  for (let y = 0; y < rows; y++) {
    const filter = data[y * (row + 1)];
    for (let x = 0; x < row && y * row + x < out.length; x++) {
      const at = y * row + x;
      const left = x >= step ? out[at - step] : 0, up = y ? out[at - row] : 0, corner = y && x >= step ? out[at - row - step] : 0;
      const near = left + up - corner, [a, b, c] = [left, up, corner].map(value => Math.abs(near - value));
      out[at] = data[y * (row + 1) + 1 + x] + [0, left, up, (left + up) >> 1, a <= b && a <= c ? left : b <= c ? up : corner][filter];
    }
  }
  return out;
}

const fileKeys = ['UF', 'F', 'Unix', 'Mac', 'DOS'];
// The files inside a PDF: those in its list of attachments, those pinned to a page, and files linked to the document or a
// page. Each is { name, page, data } with `page` for pinned files and `data` null if it cannot be read.
export async function attachedFiles(document) {
  const source = await pdfSource(document);
  const found = [], seen = new Set();
  const add = async (value, page, title = '') => {
    const dict = source.dict(value), held = source.dict(source.raw(dict, 'EF'));
    const stream = fileKeys.map(key => source.get(held, key)).find(item => item instanceof source.PDFStream);
    if (!held || seen.has(stream || held)) return;
    seen.add(stream || held);
    const stated = fileKeys.map(key => plain(source.get(dict, key))).find(Boolean) || title;
    found.push({ name: stated.split(/[\\/]/).at(-1) || 'attachment', page, data: stream ? await streamData(document, stream).catch(() => null) : null });
  };
  for (const [title, value] of source.nameTree('EmbeddedFiles')) await add(value, undefined, plain(title));
  for (const [index, notes] of source.notes.entries()) {
    for (const note of notes) if (source.name(source.dict(note), 'Subtype') === 'FileAttachment') await add(source.raw(source.dict(note), 'FS'), index + 1);
  }
  for (const owner of [source.catalog, ...source.pages.map(page => page.node)]) for (const value of source.list(owner, 'AF')) await add(value);
  return found;
}

// A file name that is not in `taken` yet: notes.txt, notes (2).txt. Adds it there, in small letters.
const fileCounters = new WeakMap(); // for each `taken`
export function freeFileName(name, taken) {
  const [, stem, ending] = name.match(/^(.+?)((?:\.tar)?\.[^.]*)?$/s) || ['', name, ''];
  if (!fileCounters.has(taken)) fileCounters.set(taken, new Map());
  const next = fileCounters.get(taken), key = name.toLowerCase();
  let free = name, number = next.get(key) ?? 2;
  while (taken.has(free.toLowerCase())) free = `${stem} (${number++})${ending || ''}`;
  next.set(key, number);
  taken.add(free.toLowerCase());
  return free;
}

// Adds files to the attachments of a document. Each is { name, data, type }. Returns their names, which get a number if
// they are taken. Readers look names up as in a dictionary, so the list has to be sorted. pdf-lib does not do that.
export async function attachFiles(document, files) {
  const list = async () => (await pdfSource(document)).nameTree('EmbeddedFiles');
  const taken = new Set((await list()).map(([title]) => plain(title).toLowerCase()));
  const names = [];
  for (const { name, data, type } of files) {
    names.push(freeFileName(name, taken));
    await document.attach(data, names.at(-1), { mimeType: type });
  }
  await document.flush();
  const { PDFDict, PDFName, PDFString } = await load();
  const entries = await list();
  // pdf-lib writes the plain name without a look at brackets, and one without its partner breaks the file.
  for (const [title, value] of entries) {
    const dict = names.includes(plain(title)) && document.context.lookup(value);
    if (dict instanceof PDFDict) dict.set(PDFName.of('F'), PDFString.of(plain(title).replace(/[^ -~]/g, '_').replace(/[\\()]/g, '\\$&')));
  }
  const sorted = nameTree(document.context, entries.map(([title, value]) => [rawText(title), title, value]));
  document.catalog.lookup(PDFName.of('Names'), PDFDict).set(PDFName.of('EmbeddedFiles'), document.context.register(sorted));
  return names;
}

// ---- Removing objects ----

// Calls visit(dictionary, object) for every dictionary in the file, also for those inside other objects.
export async function eachDictionary(document, visit) {
  const { PDFDict, PDFArray, PDFStream } = await load();
  for (const [, object] of document.context.enumerateIndirectObjects()) {
    const open = [object];
    while (open.length) {
      const item = open.pop();
      const dict = item instanceof PDFStream ? item.dict : item instanceof PDFDict ? item : null;
      if (dict) {
        visit(dict, item);
        for (const value of dict.values()) if (value instanceof PDFDict || value instanceof PDFArray || value instanceof PDFStream) open.push(value);
      } else if (item instanceof PDFArray) for (const value of item.asArray()) if (value instanceof PDFDict || value instanceof PDFArray) open.push(value);
    }
  }
}

// Deletes every object that nothing in the document refers to. pdf-lib stores such objects otherwise, so that a removed
// page, script or author's name could still be read from the file. Returns how many there were.
export async function removeUnused(document) {
  const { PDFDict, PDFArray, PDFStream, PDFRef } = await load();
  await document.flush();
  const { context } = document;
  const used = new Set(), open = Object.values(context.trailerInfo);
  while (open.length) {
    const item = open.pop();
    if (item instanceof PDFRef) {
      if (!used.has(item)) { used.add(item); open.push(context.lookup(item)); }
    } else if (item instanceof PDFStream) open.push(item.dict);
    else if (item instanceof PDFDict) for (const value of item.values()) open.push(value);
    else if (item instanceof PDFArray) for (const value of item.asArray()) open.push(value);
  }
  let removed = 0;
  for (const [ref] of context.enumerateIndirectObjects()) if (!used.has(ref)) { context.delete(ref); removed++; }
  return removed;
}

// Gives a function that tells whether the entry "Metadata" of a dictionary is XMP metadata, whether or not it says so itself.
// In a list of resources it can be the name of a font or picture. Such a list has no type.
export async function metadataTest(document) {
  const { PDFStream, PDFName } = await load();
  const key = name => PDFName.of(name), owners = new Set([document.catalog, ...document.getPages().map(page => page.node)]);
  return (dict, object) => {
    if (!dict.has(key('Metadata'))) return false;
    if (owners.has(dict) || object instanceof PDFStream || dict.lookup(key('Type')) instanceof PDFName) return true;
    const metadata = dict.lookup(key('Metadata'));
    return metadata instanceof PDFStream && (metadata.dict.lookup(key('Type')) === key('Metadata') || metadata.dict.lookup(key('Subtype')) === key('XML'));
  };
}

// Removes XMP metadata from the document, its pages, pictures and fonts, and with `info` also the whole document information
// and the private data that other programs stored in the file.
export async function removeMetadata(document, { info = true } = {}) {
  const { PDFDict, PDFStream, PDFName } = await load();
  const { context } = document;
  const key = name => PDFName.of(name), isMetadata = await metadataTest(document);
  await eachDictionary(document, (dict, object) => {
    if (isMetadata(dict, object)) dict.delete(key('Metadata'));
    const pieces = info && context.lookup(dict.get(key('PieceInfo')));
    if (pieces instanceof PDFDict && !(pieces instanceof PDFStream)) { dict.delete(key('PieceInfo')); dict.delete(key('LastModified')); }
  });
  if (info) delete context.trailerInfo.Info;
  await removeUnused(document);
}

const actionKinds = new Set(['GoTo', 'GoToR', 'GoToE', 'GoToDp', 'Launch', 'Thread', 'URI', 'Sound', 'Movie', 'Hide', 'Named', 'SubmitForm', 'ResetForm', 'ImportData', 'JavaScript', 'SetOCGState', 'Rendition', 'Trans', 'GoTo3DView', 'RichMediaExecute']);
// Entries that can only hold an action. Readers run what stands there whatever else the dictionary says.
const actionEntries = new Set(['A', 'PA', 'Next', 'OpenAction']);
const blockedActions = { JavaScript: 'scripts', Launch: 'programs', SubmitForm: 'submissions', ImportData: 'imports', Movie: 'media', Sound: 'media', RichMediaExecute: 'media' };

// Removes JavaScript, program starts, form submissions and everything that runs by itself, wherever it is attached: the
// document, pages, bookmarks, links, form fields, and actions that follow another action. Other actions stay.
export async function removeScripts(document) {
  const lib = await load(), { PDFDict, PDFArray, PDFStream, PDFName, PDFRef, PDFString, PDFHexString, PDFRawStream } = lib;
  const { context, catalog } = document;
  const key = name => PDFName.of(name);
  const read = value => context.lookup(value);
  // The kind of an action. Outside the entries for actions (`sure` is false) other objects have to be told apart from
  // them, such as an element of the tags, which also has its kind in /S.
  const kindOf = (value, sure = true) => {
    const dict = read(value);
    if (!(dict instanceof PDFDict)) return null;
    const type = dict.lookup(key('Type')), kind = dict.lookup(key('S'));
    if (!(kind instanceof PDFName)) return null;
    if (!sure && (dict.has(key('K')) || dict.has(key('P')) || !actionKinds.has(kind.decodeText()) || (type && type !== key('Action')))) return null;
    return kind.decodeText();
  };
  const removed = { scripts: 0, programs: 0, submissions: 0, imports: 0, media: 0, automatic: 0 };
  const counted = new Set();
  const count = (dict, group) => { if (!counted.has(dict)) { counted.add(dict); removed[group]++; } };
  const isScriptLink = dict => /^\s*javascript:/i.test(plain(read(dict.get(key('URI')))));
  // Counts what a list of automatic actions holds, before the list is dropped.
  const countAll = (value, seen = new Set()) => {
    const dict = read(value);
    if (dict instanceof PDFArray) { dict.asArray().forEach(item => countAll(item, seen)); return; }
    const kind = kindOf(value);
    if (!kind || seen.has(dict)) return;
    seen.add(dict);
    count(dict, blockedActions[kind] || 'automatic');
    countAll(dict.get(key('Next')), seen);
  };
  // The allowed part of an action and those after it, as a list of actions.
  const allowed = (value, seen = new Set()) => {
    const dict = read(value);
    if (dict instanceof PDFArray) return dict.asArray().flatMap(item => (read(item) instanceof PDFArray ? [item] : allowed(item, seen)));
    const kind = kindOf(value);
    if (!kind) return value ? [value] : [];
    if (seen.has(dict)) return [];
    seen.add(dict);
    const next = allowed(dict.get(key('Next')), seen);
    if (kind === 'Rendition' && dict.has(key('JS'))) { count(dict, 'scripts'); dict.delete(key('JS')); if (!dict.has(key('OP'))) return next; }
    const group = blockedActions[kind] || (kind === 'URI' && isScriptLink(dict) ? 'scripts' : null);
    if (group) { count(dict, group); return next; }
    if (next.length) dict.set(key('Next'), next.length === 1 ? next[0] : context.obj(next)); else dict.delete(key('Next'));
    return [value];
  };
  // The document, pages, notes and form fields can have a list of automatic actions in /AA. Elsewhere, for example in a
  // list of fonts, that is only a name, unless there is nothing but actions behind it.
  const canActAlone = dict => {
    const [type, subtype, field, rect, kids, name] = ['Type', 'Subtype', 'FT', 'Rect', 'Kids', 'T'].map(entry => read(dict.get(key(entry))));
    return dict === catalog || type === key('Page') || type === key('Pages') || type === key('Template') || type === key('Annot') || subtype instanceof PDFName
      || field instanceof PDFName || rect instanceof PDFArray || kids instanceof PDFArray || name instanceof PDFString || name instanceof PDFHexString;
  };
  const isAutomatic = value => {
    const dict = read(value);
    return dict instanceof PDFDict && dict.values().every(item => kindOf(item, false));
  };

  countAll(catalog.get(key('OpenAction')));
  if (read(catalog.get(key('OpenAction'))) instanceof PDFArray) removed.automatic++;
  catalog.delete(key('OpenAction'));
  const names = read(catalog.get(key('Names')));
  if (names instanceof PDFDict && names.has(key('JavaScript'))) {
    const open = [read(names.get(key('JavaScript')))], seen = new Set();
    while (open.length) {
      const node = open.pop();
      if (!(node instanceof PDFDict) || seen.has(node)) continue;
      seen.add(node);
      for (const name of ['Names', 'Kids']) for (const item of read(node.get(key(name)))?.asArray?.() || []) if (name === 'Kids') open.push(read(item)); else countAll(item);
    }
    names.delete(key('JavaScript'));
  }
  const form = read(catalog.get(key('AcroForm')));
  if (form instanceof PDFDict && form.has(key('XFA'))) {
    const parts = read(form.get(key('XFA')));
    const text = (parts instanceof PDFArray ? parts.asArray() : [parts]).map(item => read(item)).filter(item => item instanceof PDFRawStream)
      .map(stream => { try { return new TextDecoder().decode(streamBytes(lib, stream)); } catch { return '<script'; } }).join('');
    if (/<(?:\w+:)?script\b/i.test(text)) { form.delete(key('XFA')); removed.scripts++; }
  }
  await eachDictionary(document, dict => {
    const own = read(dict.get(key('AA')));
    if (own && !(own instanceof PDFName) && (canActAlone(dict) || isAutomatic(own))) {
      if (own instanceof PDFDict) for (const value of own.values()) countAll(value);
      dict.delete(key('AA'));
    }
    if (dict.has(key('OnInstantiate')) && read(dict.get(key('OnInstantiate'))) instanceof PDFStream) { dict.delete(key('OnInstantiate')); removed.scripts++; }
    for (const [name, value] of dict.entries()) {
      const sure = actionEntries.has(name.decodeText());
      if (!sure && !((value instanceof PDFRef || value instanceof PDFDict) && kindOf(value, false))) continue;
      const kept = allowed(value), list = read(value);
      const before = list instanceof PDFArray ? list.asArray() : [value];
      if (kept.length === before.length && kept.every((item, i) => item === before[i])) continue;
      if (!kept.length) { dict.delete(name); continue; }
      if (list instanceof PDFArray) { dict.set(name, context.obj(kept)); continue; }
      const first = read(kept[0]);
      if (kept.length > 1 && !first.has(key('Next'))) first.set(key('Next'), context.obj(kept.slice(1)));
      dict.set(name, kept[0]);
    }
  });
  await removeUnused(document);
  return removed;
}

// Removes attached files: those in the list of attachments, those pinned to a page, and files linked to an object.
// Returns how many there were.
export async function removeAttachments(document) {
  const { PDFDict, PDFArray, PDFName } = await load();
  const { context, catalog } = document;
  const key = name => PDFName.of(name);
  const read = value => context.lookup(value);
  const files = new Set();
  const add = value => { const dict = read(value); if (dict instanceof PDFDict && dict.has(key('EF'))) files.add(read(read(dict.get(key('EF')))?.get?.(key('F'))) || dict); };
  const names = read(catalog.get(key('Names')));
  if (names instanceof PDFDict && names.has(key('EmbeddedFiles'))) {
    const open = [read(names.get(key('EmbeddedFiles')))], seen = new Set();
    while (open.length) {
      const node = open.pop();
      if (!(node instanceof PDFDict) || seen.has(node)) continue;
      seen.add(node);
      for (const item of read(node.get(key('Names')))?.asArray?.() || []) add(item);
      for (const item of read(node.get(key('Kids')))?.asArray?.() || []) open.push(read(item));
    }
    names.delete(key('EmbeddedFiles'));
  }
  for (const page of document.getPages()) {
    const notes = read(page.node.get(key('Annots')));
    if (!(notes instanceof PDFArray)) continue;
    const pinned = notes.asArray().filter(item => read(item)?.get?.(key('Subtype')) === key('FileAttachment'));
    if (!pinned.length) continue;
    pinned.forEach(item => add(read(item).get(key('FS'))));
    const gone = new Set(pinned.flatMap(item => [item, read(item).get(key('Popup'))]).filter(Boolean));
    page.node.set(key('Annots'), context.obj(notes.asArray().filter(item => !gone.has(item))));
  }
  await eachDictionary(document, dict => {
    const linked = read(dict.get(key('AF')));
    const list = linked instanceof PDFArray ? linked.asArray() : linked instanceof PDFDict ? [linked] : [];
    if (!list.length || !list.every(item => read(item)?.has?.(key('EF')))) return;
    list.forEach(add);
    dict.delete(key('AF'));
  });
  catalog.delete(key('Collection'));
  if (catalog.get(key('PageMode')) === key('UseAttachments')) catalog.delete(key('PageMode'));
  await removeUnused(document);
  return files.size;
}
