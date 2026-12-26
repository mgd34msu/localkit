// The numbers of lists and headings in Word files, as Word shows them. mammoth only tells whether a paragraph is in a
// numbered list and how deep, so numberWordLists() writes each number or bullet into its paragraph before mammoth reads the file.
//
//   const { bytes, lost, failed } = await numberWordLists(file);   // bytes of a .docx file for mammoth
//   '<li>\ufdd02:7.\ufdd1seventh</li>'                        // what mammoth makes of it; wordMarker finds label and width
//
// It also takes out hidden text, which mammoth would show, and counts in `lost` what mammoth leaves out (wordLeftOut()).
import { hasRight, isRight } from './bidi.js';

// The label stands between two code points that no text contains, after the length of the longest label of its list.
export const wordMarker = /\ufdd0(\d+):([^\ufdd1]*)\ufdd1/;

const kids = (node, name) => Array.from(node?.childNodes || []).filter(child => child.localName === name);
const kid = (node, name) => kids(node, name)[0];
const attribute = (node, name) => node?.getAttributeNS(node.namespaceURI, name) || undefined;
const value = (node, name) => attribute(kid(node, name), 'val');
const whole = text => /^-?\d+$/.test(text) ? Number(text) : undefined;

const romans = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
export function roman(number) {
  let out = '';
  for (const [amount, sign] of romans) for (; number >= amount; number -= amount) out += sign;
  return out;
}
// Word repeats the letter after z: y, z, aa, bb, cc.
const repeated = (number, alphabet) => alphabet[(number - 1) % alphabet.length].repeat(Math.ceil(number / alphabet.length));
const latin = 'abcdefghijklmnopqrstuvwxyz', russian = 'абвгдежзиклмнопрстуфхцчшщыэюя';
const units = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens = '. . twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const inWords = number => number < 20 ? units[number] : number < 100 ? tens[Math.floor(number / 10)] + (number % 10 ? '-' + units[number % 10] : '')
  : number < 1000 ? units[Math.floor(number / 100)] + ' hundred' + (number % 100 ? ' ' + inWords(number % 100) : '') : String(number);
const irregular = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
const ordinalWords = number => inWords(number).replace(/(?<![a-z])[a-z]+$/, word => irregular[word] || word.replace(/y$/, 'ie') + 'th');
const capital = text => text[0].toUpperCase() + text.slice(1);
// Formats not listed here are written with ordinary digits.
const formats = {
  none: () => '', bullet: () => '',
  decimalZero: number => String(number).padStart(2, '0'),
  ordinal: number => number + (/1\d$/.test(number) ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[number % 10] || 'th'),
  cardinalText: number => capital(inWords(number)), ordinalText: number => capital(ordinalWords(number)),
  lowerRoman: roman, upperRoman: number => roman(number).toUpperCase(),
  lowerLetter: number => repeated(number, latin), upperLetter: number => repeated(number, latin).toUpperCase(),
  russianLower: number => repeated(number, russian), russianUpper: number => repeated(number, russian).toUpperCase(),
};
const formatted = (number, { format, digits }) => format in formats && (number > 0 && number < 1000 || format === 'none' || format === 'bullet')
  ? formats[format](number) : String(number).padStart(digits, '0');

function readLevel(node) {
  const kinds = Array.from(node.getElementsByTagNameNS(node.namespaceURI, 'numFmt')), custom = kinds.map(kind => attribute(kind, 'format')).find(Boolean);
  return {
    start: whole(value(node, 'start')) ?? 0, format: attribute(kinds.at(-1), 'val') || 'decimal', digits: custom?.match(/^0*1(?=,)/)?.[0].length || 1,
    text: value(node, 'lvlText') || '', restart: whole(value(node, 'lvlRestart')), style: value(node, 'pStyle'),
    legal: Boolean(kid(node, 'isLgl')) && !/^(?:0|false|off)$/.test(value(node, 'isLgl')),
  };
}
const readLevels = node => new Map(kids(node, 'lvl').map(level => [whole(attribute(level, 'ilvl')) ?? 0, readLevel(level)]));

// Takes the root elements of word/numbering.xml and word/styles.xml. The function it returns goes through the root of a text part
// from top to bottom and lists its numbered paragraphs, { paragraph, id, level, label, list }, and those that only look numbered.
export function readWordLists(numbering, styles) {
  const outlines = new Map(kids(numbering, 'abstractNum').map(node => [attribute(node, 'abstractNumId'), { levels: readLevels(node), link: value(node, 'numStyleLink') }]));
  const lists = new Map(kids(numbering, 'num').map(node => [attribute(node, 'numId'), {
    outline: value(node, 'abstractNumId'),
    changes: kids(node, 'lvlOverride').map(change => ({ level: whole(attribute(change, 'ilvl')) ?? 0, start: whole(value(change, 'startOverride')), own: kid(change, 'lvl') })),
  }]));
  const known = new Map(kids(styles, 'style').map(node => {
    const list = kid(kid(node, 'pPr'), 'numPr');
    return [attribute(node, 'styleId'), { id: attribute(node, 'styleId'), based: value(node, 'basedOn'), list: value(list, 'numId'), level: whole(value(list, 'ilvl')), node }];
  }));
  const linked = new Set(Array.from(numbering.getElementsByTagNameNS(numbering.namespaceURI, 'pStyle')).map(node => attribute(node, 'val')));
  const usual = [...known.values()].find(({ node }) => attribute(node, 'type') === 'paragraph' && /^(?:1|true|on)$/.test(attribute(node, 'default')))?.id;
  const family = id => {
    const found = [];
    for (let style = known.get(id); style && !found.includes(style); style = known.get(style.based)) found.push(style);
    return found;
  };
  // A list with its levels. Lists that share an outline are counted together, except where one sets its own start.
  const resolved = new Map();
  function resolve(id, seen = []) {
    if (resolved.has(id)) return resolved.get(id);
    const list = lists.get(id), outline = outlines.get(list?.outline);
    if (!outline || seen.includes(id)) return null;
    const other = outline.link && !outline.levels.size ? resolve(known.get(outline.link)?.list, [...seen, id]) : null;
    const levels = new Map(other?.levels || outline.levels), starts = new Map();
    for (const { level, start, own } of list.changes) {
      if (own) levels.set(level, readLevel(own));
      if (start !== undefined) starts.set(level, start);
    }
    const out = { id, key: other?.key || list.outline, levels, starts };
    resolved.set(id, out);
    return out;
  }
  // The list and level of a paragraph: its own, or else those of its style.
  function place(properties) {
    const own = kid(properties, 'numPr'), chain = family(value(properties, 'pStyle') ?? usual);
    const list = resolve(value(own, 'numId') ?? chain.find(style => style.list !== undefined)?.list);
    if (!list) return null;
    let level = whole(value(own, 'ilvl'));
    if (level === undefined) {
      for (const { id } of chain) level ??= [...list.levels].find(([, { style }]) => style === id)?.[0];
      level ??= chain.find(style => style.level !== undefined)?.level;
    }
    return list.levels.has(level ?? 0) ? { list, level: level ?? 0 } : null;
  }

  return function* number(root) {
    const counts = new Map(), pending = new Map();
    for (const paragraph of Array.from(root.getElementsByTagNameNS(root.namespaceURI, 'p'))) {
      const properties = kid(paragraph, 'pPr');
      if (kid(kid(properties, 'rPr'), 'del') || unread(paragraph)) continue;
      const found = place(properties);
      if (!found) { if (kid(properties, 'numPr') || linked.has(value(properties, 'pStyle'))) yield { paragraph }; continue; }
      const { list, level } = found, { levels, starts } = list;
      if (!counts.has(list.key)) counts.set(list.key, []);
      const count = counts.get(list.key);
      // The start a list sets for a level applies once, to its first item there.
      if (!pending.has(list.id)) pending.set(list.id, new Map(starts));
      const own = pending.get(list.id);
      for (let at = 0; at <= level; at++) if (levels.has(at)) {
        // An item without the items above it counts as the first item below those.
        if (count[at] !== undefined && !(at === level && own.has(at))) { if (at === level) count[at]++; continue; }
        count[at] = own.get(at) ?? levels.get(at).start;
        own.delete(at);
      }
      for (const [at, { restart }] of levels) if (at > level && (restart === undefined || level < restart)) delete count[at];
      const here = levels.get(level);
      const label = here.format === 'bullet' ? '•' : here.text.replace(/%(\d)/g, (_, digit) => {
        const at = digit - 1, other = levels.get(at);
        return other && at <= level ? formatted(count[at], here.legal ? { digits: 1 } : other) : '';
      }).replace(/\s+/g, ' ').trim();
      yield { paragraph, id: list.id, level, label, list: list.key + ' ' + level };
    }
  };
}
// mammoth leaves out deleted table rows, and of two versions of the same drawing it reads the second.
function unread(node) {
  for (let up = node.parentNode; up; up = up.parentNode) if (up.localName === 'Choice' || up.localName === 'tr' && kid(kid(up, 'trPr'), 'del')) return true;
  return false;
}

// Puts the labels into the paragraphs of a text part, and the list into each paragraph itself, because mammoth does not follow all styles.
export function writeWordLabels(root, number) {
  const found = [...number(root)], longest = new Map(), space = root.namespaceURI, document = root.ownerDocument;
  for (const { label, list } of found) if (label) longest.set(list, Math.max(longest.get(list) || 0, label.length));
  for (const { paragraph, id, level, label, list } of found) {
    const make = (name, content) => {
      const node = document.createElementNS(space, (paragraph.prefix ? paragraph.prefix + ':' : '') + name);
      if (typeof content === 'string') node.setAttributeNS(space, (paragraph.prefix || 'w') + ':val', content); else for (const child of content) node.appendChild(child);
      return node;
    };
    let properties = kid(paragraph, 'pPr');
    if (!properties) { properties = make('pPr', []); paragraph.insertBefore(properties, paragraph.firstChild); }
    const old = kid(properties, 'numPr');
    if (old) properties.removeChild(old);
    properties.appendChild(make('numPr', [make('ilvl', String(level ?? 0)), make('numId', label ? id : '0')]));
    if (!label) continue;
    const text = make('t', []);
    text.appendChild(document.createTextNode(`\ufdd0${longest.get(list)}:${label}\ufdd1`));
    paragraph.insertBefore(make('r', [text]), properties.nextSibling);
  }
  return found.length > 0;
}

// ---- What Word shows and mammoth does not, and the other way round ----

const isOn = node => !/^(?:0|false|off|none)$/.test(attribute(node, 'val') ?? '');
const inside = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
const hasText = node => inside(node, 't').some(({ textContent }) => /\S/.test(textContent));
const FORMATS = ['vanish', 'strike', 'dstrike', 'b', 'i'];
// The formats that styles turn on, as { vanish, strike, dstrike, b, i, u, vertAlign, position, size }, the last two in half
// points. A style takes those of the one it is based on.
function readFormats(styles) {
  const known = new Map(kids(styles, 'style').map(node => [attribute(node, 'styleId'), node])), done = new Map();
  const usual = [...known.values()].find(node => attribute(node, 'type') === 'paragraph' && attribute(node, 'default') && !/^(?:0|false|off)$/.test(attribute(node, 'default')));
  const own = properties => {
    const out = {};
    for (const name of FORMATS) if (kid(properties, name)) out[name] = isOn(kid(properties, name));
    if (value(properties, 'u')) out.u = isOn(kid(properties, 'u'));
    if (kid(properties, 'vertAlign')) out.vertAlign = value(properties, 'vertAlign');
    for (const [name, element] of [['position', 'position'], ['size', 'sz']]) if (value(properties, element) && !Number.isNaN(Number(value(properties, element)))) out[name] = Number(value(properties, element));
    return out;
  };
  const ofStyle = (id, seen = []) => {
    const node = known.get(id);
    if (!node || seen.includes(id)) return {};
    if (!done.has(id)) done.set(id, { ...ofStyle(value(node, 'basedOn'), [...seen, id]), ...own(kid(node, 'rPr')) });
    return done.get(id);
  };
  const usually = { size: 20, ...own(kid(kid(kid(styles, 'docDefaults'), 'rPrDefault'), 'rPr')) }.size;
  // The format of a run: its own, or else those of its styles. One that both styles turn on is off, as in Word, except for the
  // formats with a value.
  return (properties, paragraph) => {
    const lines = ofStyle(value(paragraph, 'pStyle') ?? (usual && attribute(usual, 'styleId'))), letters = ofStyle(value(properties, 'rStyle')), out = { size: usually, ...lines, ...letters };
    for (const name of FORMATS) out[name] = Boolean(lines[name]) !== Boolean(letters[name]);
    return { ...out, ...own(properties) };
  };
}
// Whether the properties of a paragraph, or those of its styles, say that it is read from the right
function readSides(styles) {
  const known = new Map(kids(styles, 'style').map(node => [attribute(node, 'styleId'), node])), usually = kid(kid(kid(kid(styles, 'docDefaults'), 'pPrDefault'), 'pPr'), 'bidi');
  const usual = [...known.values()].find(node => attribute(node, 'type') === 'paragraph' && /^(?:1|true|on)$/.test(attribute(node, 'default')));
  return properties => {
    const seen = new Set();
    let own = kid(properties, 'bidi');
    for (let style = known.get(value(properties, 'pStyle')) || usual; !own && style && !seen.has(style); style = known.get(value(style, 'basedOn'))) { seen.add(style); own = kid(kid(style, 'pPr'), 'bidi'); }
    own ??= usually;
    return Boolean(own) && isOn(own);
  };
}
// Marks the paragraphs and tables with Hebrew or Arabic letters that begin with another one and are read from the right all the
// same, which mammoth does not tell. The mark is a sign that nobody sees, in front of the text, or of the first letters of a table.
function markSides(root, styles) {
  const isFromRight = readSides(styles), space = root.namespaceURI, textOf = node => inside(node, 't').map(({ textContent }) => textContent).join('');
  const paragraphs = inside(root, 'p').filter(node => node.namespaceURI === space);
  const wanted = new Set(paragraphs.filter(node => hasRight(textOf(node)) && isFromRight(kid(node, 'pPr'))));
  for (const table of inside(root, 'tbl')) {
    const turned = kid(kid(table, 'tblPr'), 'bidiVisual'), first = turned && isOn(turned) && hasRight(textOf(table)) && inside(table, 'p').find(node => /\p{L}/u.test(textOf(node)));
    if (first) wanted.add(first);
  }
  let changed = false;
  for (const paragraph of wanted) {
    if (isRight(textOf(paragraph))) continue;
    const [run, text] = ['r', 't'].map(name => root.ownerDocument.createElementNS(space, (paragraph.prefix ? paragraph.prefix + ':' : '') + name));
    text.appendChild(root.ownerDocument.createTextNode('\u200f'));
    run.appendChild(text);
    const properties = kid(paragraph, 'pPr');
    paragraph.insertBefore(run, properties ? properties.nextSibling : paragraph.firstChild);
    changed = true;
  }
  return changed;
}
// Takes the hidden text out of a text part, writes the formats that come from styles into the runs, because mammoth knows only
// those of the runs themselves, and adds to `lost` what mammoth leaves out. Returns whether it has changed the part.
export function prepareWordText(root, styles, lost) {
  const formats = readFormats(styles), space = root.namespaceURI, document = root.ownerDocument;
  let changed = false;
  for (const paragraph of inside(root, 'p').filter(node => node.namespaceURI === space)) {
    const properties = kid(paragraph, 'pPr'), runs = inside(paragraph, 'r').filter(run => run.namespaceURI === space && nearest(run, 'p') === paragraph)
      .map(run => ({ run, format: formats(kid(run, 'rPr'), properties) }));
    // Text that is only moved up or down keeps its size in Word. LibreOffice writes raised and lowered characters as text that
    // is moved and smaller than the text beside it.
    const isMoved = ({ position }) => Math.abs(position) >= 4, inLine = ({ run, format }) => !format.vanish && !isMoved(format) && hasText(run);
    let hidden = 0, beside = (runs.find(inLine)?.format || formats(null, properties)).size;
    for (const { run, format } of runs) {
      let own = kid(run, 'rPr');
      if (inLine({ run, format })) beside = format.size;
      if (format.vanish) {
        hidden++;
        // Fields and their marks stay, so that what follows them is read as before.
        const content = Array.from(run.childNodes).filter(node => /^(?:t|tab|sym|br|drawing|pict|object|AlternateContent|noBreakHyphen|softHyphen|footnoteReference|endnoteReference)$/.test(node.localName));
        if (hasText(run) || content.some(node => !/^(?:t|tab|br)$/.test(node.localName))) lost.hidden++;
        for (const node of content) { run.removeChild(node); changed = true; }
        continue;
      }
      const wanted = { strike: format.strike || format.dstrike, b: format.b && !/^heading/i.test(value(properties, 'pStyle')), i: format.i };
      const put = (name, text) => {
        if (!own) { own = document.createElementNS(space, (run.prefix ? run.prefix + ':' : '') + 'rPr'); run.insertBefore(own, run.firstChild); }
        const node = document.createElementNS(space, (run.prefix ? run.prefix + ':' : '') + name);
        if (text) node.setAttributeNS(space, (run.prefix || 'w') + ':val', text);
        own.appendChild(node); changed = true;
      };
      for (const name of ['strike', 'b', 'i']) if (wanted[name] && !(kid(own, name) && isOn(kid(own, name)))) { if (kid(own, name)) own.removeChild(kid(own, name)); put(name); }
      if (format.u && !value(own, 'u')) { if (kid(own, 'u')) own.removeChild(kid(own, 'u')); put('u', 'single'); }
      const isScript = text => /^(?:super|sub)script$/.test(text);
      const script = isScript(format.vertAlign) ? format.vertAlign : isMoved(format) && format.size < beside * .85 ? format.position > 0 ? 'superscript' : 'subscript' : '';
      if (script && !isScript(value(own, 'vertAlign'))) { if (kid(own, 'vertAlign')) own.removeChild(kid(own, 'vertAlign')); put('vertAlign', script); }
    }
    // A paragraph that is hidden with its end takes no line and no number.
    if (hidden && hidden === runs.length && formats(kid(properties, 'rPr'), properties).vanish && !inside(paragraph, 'oMath').length && !kid(properties, 'sectPr')) { paragraph.parentNode.removeChild(paragraph); changed = true; }
  }
  const seen = node => { for (let up = node.parentNode; up; up = up.parentNode) if (/^(?:Fallback|oMath|del|moveFrom)$/.test(up.localName)) return false; return true; };
  lost.equations += inside(root, 'oMath').filter(seen).length;
  lost.comments += inside(root, 'commentReference').length;
  if (inside(root, 'delText').some(({ textContent }) => /\S/.test(textContent))) lost.deleted++;
  for (const node of [...inside(root, 'drawing'), ...inside(root, 'pict')].filter(seen)) {
    // Of two versions of a drawing mammoth reads the second. It takes pictures, and the text of boxes in the older format.
    const choice = nearest(node, 'AlternateContent'), read = choice ? kid(choice, 'Fallback') : node;
    if (nearest(node, 'drawing') || nearest(node, 'pict') || read && (inside(read, 'blip').length || inside(read, 'imagedata').length || inside(read, 'textbox').some(hasText))) continue;
    if (node.localName === 'pict' && inside(node, '*').some(shape => Array.from(shape.attributes).some(({ localName }) => localName === 'hr'))) continue; // a line across the page
    const kind = inside(node, 'graphicData')[0]?.getAttribute('uri') || '';
    if (/\/chart(?:ex)?$/.test(kind)) lost.charts++; else if (/\/diagram$/.test(kind)) lost.diagrams++; else lost.drawings++;
  }
  return markSides(root, styles) || changed;
}
function nearest(node, name) { for (let up = node.parentNode; up; up = up.parentNode) if (up.localName === name) return up; return null; }
// Whether a header or footer shows more than the number of the page, which the PDF has as well.
function saysMore(root, formats) {
  // Hidden runs show nothing, nor does what stands in them.
  const isHidden = node => {
    for (let run = node.parentNode; run; run = run.parentNode) if (run.localName === 'r' && run.namespaceURI === root.namespaceURI && formats(kid(run, 'rPr'), kid(nearest(run, 'p'), 'pPr')).vanish) return true;
    return false;
  };
  let depth = 0, code = '', result = false, text = '';
  for (const node of inside(root, '*')) {
    if (node.localName === 'fldChar') {
      const type = attribute(node, 'fldCharType');
      if (type === 'begin') { if (!depth++) code = ''; result = false; } else if (type === 'separate') result = true; else if (type === 'end') { depth = Math.max(0, depth - 1); result = false; }
    } else if (node.localName === 'instrText') code += node.textContent;
    else if (node.localName === 't' && !(depth && result && /^\s*(?:PAGE|NUMPAGES|SECTIONPAGES)\b/i.test(code)) && !/^\s*(?:PAGE|NUMPAGES)\b/i.test(attribute(nearest(node, 'fldSimple'), 'instr') || '') && !isHidden(node)) text += node.textContent;
    else if (/^(?:blip|imagedata)$/.test(node.localName) && !isHidden(node)) return true;
  }
  return /[\p{L}\p{N}]/u.test(text);
}
// Word prints the header of the first page or of even pages only where the document asks for one.
async function countHeaders(root, target, parse, settings, styles, lost) {
  const counted = new Set(), formats = readFormats(styles);
  for (const section of inside(root, 'sectPr')) for (const [name, key] of [['headerReference', 'headers'], ['footerReference', 'footers']]) for (const node of kids(section, name)) {
    const type = attribute(node, 'type'), path = target(Array.from(node.attributes).find(({ localName }) => localName === 'id')?.value);
    const wanted = type === 'first' ? kid(section, 'titlePg') : type === 'even' ? kid(settings, 'evenAndOddHeaders') : true;
    if (!path || !wanted || wanted !== true && !isOn(wanted) || counted.has(path)) continue;
    counted.add(path);
    const part = await parse(path).catch(() => null);
    if (part && saysMore(part, formats)) lost[key]++;
  }
}
const counted = (count, one, more = one + 's') => count && `${count} ${count === 1 ? one : more}`;
// A sentence about the parts of a Word file that the PDF does not have, or ''.
export function wordLeftOut({ headers = 0, footers = 0, equations = 0, charts = 0, diagrams = 0, drawings = 0, comments = 0, deleted = 0, hidden = 0 } = {}) {
  const parts = [counted(headers, 'header'), counted(footers, 'footer'), counted(equations, 'equation'), counted(charts, 'chart'), counted(diagrams, 'diagram'), counted(drawings, 'drawing'), counted(comments, 'comment'),
    deleted && 'text that was deleted while changes were recorded', hidden && 'hidden text'].filter(Boolean);
  return parts.length ? `Left out: ${parts.join(', ')}.` : '';
}

// Returns { bytes, lost } with the labels written in and without hidden text. `lost` is for wordLeftOut(). `failed` is true when
// the lists of the file cannot be read.
export async function numberWordLists(file) {
  const bytes = await file.arrayBuffer(), lost = { headers: 0, footers: 0, equations: 0, charts: 0, diagrams: 0, drawings: 0, comments: 0, deleted: 0, hidden: 0 };
  const head = new Uint8Array(bytes, 0, Math.min(8, bytes.byteLength));
  // The container of the older formats. Word puts documents with a password into it as well, and names that part in it.
  if ([0xd0, 0xcf, 0x11, 0xe0].every((value, i) => head[i] === value)) {
    const name = file.name ? `"${file.name}"` : 'This file', parts = new TextDecoder('utf-16le').decode(new Uint8Array(bytes, 0, bytes.byteLength & ~1));
    if (parts.includes('EncryptedPackage')) throw new Error(`${name} has a password. Open it in Word and save a copy without a password.`);
    if (parts.includes('WordDocument')) throw new Error(`${name} is in the old format of Word 97 to 2003 (.doc). Open it in Word or LibreOffice and save it as .docx.`);
  }
  const { ZipReader, ZipWriter, Uint8ArrayReader, Uint8ArrayWriter, TextReader } = await import('@zip.js/zip.js');
  const plain = { useWebWorkers: false }, reader = new ZipReader(new Uint8ArrayReader(new Uint8Array(bytes)));
  try {
    const entries = new Map((await reader.getEntries()).filter(entry => !entry.directory).map(entry => [entry.filename, entry]));
    const read = entry => entry.getData(new Uint8ArrayWriter(), plain);
    const parse = async name => {
      if (!entries.has(name)) return null;
      // In Firefox a part with a mistake consists of nothing but the message about it.
      const file = new DOMParser().parseFromString(new TextDecoder().decode(await read(entries.get(name))), 'application/xml');
      if (file.getElementsByTagName('parsererror').length) throw new Error('Damaged part ' + name);
      return file.documentElement;
    };
    // The file at the other end of a relationship, found as mammoth finds it.
    const relations = async name => {
      const root = await parse(name.replace(/(?<![^/])[^/]*$/, '_rels/$&.rels'));
      const target = node => decodeURI(new URL(node.getAttribute('Target'), 'http://package/' + name).pathname.slice(1));
      const found = kind => kids(root, 'Relationship').filter(node => node.getAttribute('Type').endsWith('/relationships/' + kind)).map(target).find(target => entries.has(target));
      return Object.assign((kind, usual) => found(kind) || usual, { byId: id => { const node = kids(root, 'Relationship').find(node => node.getAttribute('Id') === id); return node && target(node); } });
    };
    const main = (await relations(''))('officeDocument', 'word/document.xml'), part = await relations(main);
    const styles = await parse(part('styles', 'word/styles.xml')).catch(() => null), roots = new Map(), changed = new Map();
    for (const name of new Set([main, part('footnotes', 'word/footnotes.xml'), part('endnotes', 'word/endnotes.xml')])) {
      const root = await parse(name);
      if (!root) continue;
      roots.set(name, root);
      if (prepareWordText(root, styles, lost)) changed.set(name, root);
    }
    await countHeaders(roots.get(main), part.byId, parse, await parse(part('settings', 'word/settings.xml')).catch(() => null), styles, lost);
    let failed = false;
    try {
      const numbering = await parse(part('numbering', 'word/numbering.xml')), number = numbering && readWordLists(numbering, styles);
      if (number) for (const [name, root] of roots) if (writeWordLabels(root, number)) changed.set(name, root);
    } catch { failed = true; }
    if (!changed.size) return { bytes, lost, failed };
    const writer = new ZipWriter(new Uint8ArrayWriter(), { ...plain, level: 0 });
    for (const [name, entry] of entries) await writer.add(name, changed.has(name) ? new TextReader(new XMLSerializer().serializeToString(changed.get(name))) : new Uint8ArrayReader(await read(entry)));
    return { bytes: (await writer.close()).buffer, lost, failed };
  } catch { return { bytes, lost, failed: true }; } finally { await reader.close(); }
}
