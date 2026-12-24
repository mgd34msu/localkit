// The numbers of lists and headings in Word files, as Word shows them. mammoth only tells whether a paragraph is in a
// numbered list and how deep, so numberWordLists() writes each number or bullet into its paragraph before mammoth reads the file.
//
//   const { bytes, failed } = await numberWordLists(file);   // bytes of a .docx file for mammoth
//   '<li>\ufdd02:7.\ufdd1seventh</li>'                        // what mammoth makes of it; wordMarker finds label and width
//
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
const ordinalWords = number => inWords(number).replace(/[a-z]+$/, word => irregular[word] || word.replace(/y$/, 'ie') + 'th');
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

// Returns { bytes } with the labels written in, or { bytes, failed: true } with the file as it is when its lists cannot be read.
export async function numberWordLists(file) {
  const bytes = await file.arrayBuffer();
  const { ZipReader, ZipWriter, Uint8ArrayReader, Uint8ArrayWriter, TextReader } = await import('@zip.js/zip.js');
  const plain = { useWebWorkers: false }, reader = new ZipReader(new Uint8ArrayReader(new Uint8Array(bytes)));
  try {
    const entries = new Map((await reader.getEntries()).filter(entry => !entry.directory).map(entry => [entry.filename, entry]));
    const read = entry => entry.getData(new Uint8ArrayWriter(), plain);
    const parse = async name => {
      if (!entries.has(name)) return null;
      const root = new DOMParser().parseFromString(new TextDecoder().decode(await read(entries.get(name))), 'application/xml').documentElement;
      if (root.getElementsByTagName('parsererror').length) throw new Error('Damaged part ' + name);
      return root;
    };
    // The file at the other end of a relationship, found as mammoth finds it.
    const relations = async name => {
      const root = await parse(name.replace(/[^/]*$/, '_rels/$&.rels'));
      return (kind, usual) => kids(root, 'Relationship').filter(node => node.getAttribute('Type').endsWith('/relationships/' + kind))
        .map(node => new URL(node.getAttribute('Target'), 'http://package/' + name).pathname.slice(1)).map(decodeURI).find(target => entries.has(target)) || usual;
    };
    const main = (await relations(''))('officeDocument', 'word/document.xml'), part = await relations(main);
    const numbering = await parse(part('numbering', 'word/numbering.xml'));
    if (!numbering) return { bytes };
    const number = readWordLists(numbering, await parse(part('styles', 'word/styles.xml'))), changed = new Map();
    for (const name of new Set([main, part('footnotes', 'word/footnotes.xml'), part('endnotes', 'word/endnotes.xml')])) {
      const root = await parse(name);
      if (root && writeWordLabels(root, number)) changed.set(name, new XMLSerializer().serializeToString(root));
    }
    if (!changed.size) return { bytes };
    const writer = new ZipWriter(new Uint8ArrayWriter(), { ...plain, level: 0 });
    for (const [name, entry] of entries) await writer.add(name, changed.has(name) ? new TextReader(changed.get(name)) : new Uint8ArrayReader(await read(entry)));
    return { bytes: (await writer.close()).buffer };
  } catch { return { bytes, failed: true }; } finally { await reader.close(); }
}
