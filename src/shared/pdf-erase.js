// Takes text out of an area of a PDF page, so that it can no longer be copied or searched, and tells what a page says about
// its text.
//
//   eraseText(document, index, area)   removes the letters whose middle lies in the area { x, y, width, height }, which is
//                                      given as the reader sees the page, with 0,0 at the top left
//
// Call it before anything is drawn on that page. For several pages pass a pdfSource instead of the document, so that it is
// read only once. Returns { letters, pictures, unread, notes }: how many letters were
// removed, how many pictures lie in the area, how many pieces of text there could not be read and stay, and how many form
// fields and notes stay. With { try: true } nothing is changed. Pictures and drawn shapes are never changed.
//
//   pageContent(document, index)       what draws a page, with one character for each byte
//   statedTexts(document, index)       every marked part of a page, in the order of the file: { tag, text, from, to, y, size }.
//                                      `text` is there where the file says what the letters stand for (/ActualText), and the
//                                      rest where these letters are: along their line and across it, in points of the file
import { chain, pageView, pdfSource, storedText, streamData } from './pdf-pages.js';

const space = '\\0\\t\\n\\f\\r ', marks = '()<>[\\]{}/%';
const token = new RegExp(`[${space}]+|%[^\\r\\n]*|/[^${space}${marks}]*|<<|>>|<[^<>]*>|[[\\]{}]|[^${space}${marks}]+|[)>]`, 'y');
const isNumber = text => /^[-+]*(?:\d+\.?\d*|\.\d+)/.test(text);

// Reads a content stream, one character for each byte. Calls visit(name, operands, start, end) for every operator.
// Operands are numbers, { text } for strings, { name }, { raw } for dictionaries, and lists.
function readContent(content, visit) {
  let at = 0, start = -1, lists = [[]];
  const string = () => {
    const from = at++;
    for (let depth = 1; at < content.length && depth; at++) {
      if (content[at] === '\\') at++; else if (content[at] === '(') depth++; else if (content[at] === ')') depth--;
    }
    return content.slice(from + 1, at - 1).replace(/\r\n?/g, '\n').replace(/\\([0-7]{1,3}|\n|[\s\S])/g, (all, code) => (
      /^[0-7]/.test(code) ? String.fromCharCode(parseInt(code, 8) & 255) : { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '\n': '' }[code] ?? code));
  };
  while (at < content.length) {
    if (content[at] === '(') { if (start < 0) start = at; const text = string(); lists.at(-1).push({ text }); continue; }
    token.lastIndex = at;
    const [found] = token.exec(content) || [content[at]];
    const from = at;
    at += found.length;
    if (/^[\0\t\n\f\r %]/.test(found)) continue;
    if (start < 0) start = from;
    const list = lists.at(-1);
    if (found === '<<') {
      for (let depth = 1; at < content.length && depth;) {
        if (content[at] === '(') { string(); continue; }
        token.lastIndex = at;
        const [part] = token.exec(content) || [content[at]];
        at += part.length;
        depth += part === '<<' ? 1 : part === '>>' ? -1 : 0;
      }
      list.push({ raw: content.slice(from, at) });
    } else if (found[0] === '<') {
      const digits = found.replace(/[^\da-f]/gi, '');
      list.push({ text: (digits.length % 2 ? digits + '0' : digits).replace(/../g, pair => String.fromCharCode(parseInt(pair, 16))) });
    } else if (found[0] === '/') list.push({ name: found.slice(1).replace(/#([\da-f]{2})/gi, (all, code) => String.fromCharCode(parseInt(code, 16))) });
    else if (found === '[') lists.push([]);
    else if (found === ']') { if (lists.length > 1) { const inner = lists.pop(); lists.at(-1).push(inner); } }
    else if (isNumber(found)) list.push(Number.parseFloat(found.replace(/^[-+]*(?=[-+])/, '')) || 0);
    else if (/^(?:true|false|null)$/.test(found)) list.push(null);
    else if (found === 'BI') {
      // The bytes of a picture in the page can look like anything. It ends at an EI after which text goes on.
      const data = content.slice(at).search(/[\0\t\n\f\r ]ID[\0\t\n\f\r ]/) + at + 4;
      const from = data < at + 4 ? at : data;
      let ending;
      for (const pattern of [/[\0\t\n\f\r ]EI(?=[\0\t\n\f\r ]|$)/g, /EI(?=[\0\t\n\f\r ]|$)/g]) {
        pattern.lastIndex = from;
        while ((ending = pattern.exec(content)) && !/^[\0\t\n\f\r -~]*$/.test(content.slice(pattern.lastIndex, pattern.lastIndex + 12)));
        if (ending) { at = pattern.lastIndex; break; }
      }
      if (!ending) at = content.length;
      visit('BI', [], start, at);
      start = -1; lists = [[]];
    } else {
      visit(found, lists.length > 1 ? lists.flat() : lists[0], start, at);
      start = -1; lists = [[]];
    }
  }
}

const hex = text => Array.from(text, char => char.charCodeAt(0).toString(16).padStart(2, '0')).join('');
const latin = bytes => { let text = ''; for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192)); return text; };
const bytesOf = text => Uint8Array.from(text, char => char.charCodeAt(0));
const decimal = value => String(Number(value.toFixed(4)));

// ---- How wide the letters of a font are ----

const codeMap = text => {
  const number = digits => parseInt(digits, 16);
  const blocks = kind => [...text.matchAll(new RegExp(`begin${kind}(?<!begin${kind}(?:(?!end${kind})[^])*?begin${kind})([^]*?)end${kind}`, 'g'))].map(match => match[1]);
  const sizes = blocks('codespacerange').flatMap(block => [...block.matchAll(/<([\da-f]+)>\s*<([\da-f]+)>/gi)]).map(([, from, to]) => ({ length: from.length / 2, from: number(from), to: number(to) })).sort((a, b) => a.length - b.length);
  const ranges = [
    ...blocks('cidrange').flatMap(block => [...block.matchAll(/<([\da-f]+)>\s*<([\da-f]+)>\s*(\d+)/gi)]).map(([, from, to, id]) => ({ length: from.length / 2, from: number(from), to: number(to), id: Number(id) })),
    ...blocks('cidchar').flatMap(block => [...block.matchAll(/<([\da-f]+)>\s*(\d+)/gi)]).map(([, code, id]) => ({ length: code.length / 2, from: number(code), to: number(code), id: Number(id) })),
  ];
  return { sizes, ranges };
};
// Every byte of a code has to lie in the range of that byte.
const inRange = (code, { from, to, length }) => {
  for (let i = 0; i < length; i++) { const shift = i * 8, part = value => (value >>> shift) & 255; if (part(code) < part(from) || part(code) > part(to)) return false; }
  return true;
};

// Returns { read(text), across, low, high } or null if the codes of the font cannot be told apart. read() gives a list of
// { text, width, space }: the bytes of each letter, how far it moves on for size 1, and whether it is a space of one byte.
async function readFont(source, dict) {
  const number = (from, key, otherwise) => source.number(from, key) ?? otherwise;
  const list = (from, key) => source.list(from, key).map(item => source.read(item));
  if (source.name(dict, 'Subtype') === 'Type0') {
    const inner = source.dict(source.list(dict, 'DescendantFonts')[0]);
    const encoding = source.get(dict, 'Encoding');
    let map = null, vertical;
    if (encoding instanceof source.PDFStream) {
      const text = latin(await streamData(source.document, encoding));
      const base = source.name(encoding.dict, 'UseCMap') || text.match(/\/(?<!\/\S*?\/)(\S+)\s+usecmap/)?.[1] || '';
      if (base && !/^Identity-/.test(base)) return null;
      map = codeMap(text);
      if (!map.sizes.length) { if (!base) return null; map = null; }
      vertical = number(encoding.dict, 'WMode', 0) === 1;
    } else {
      const name = source.name(dict, 'Encoding');
      if (!/^Identity-[HV]$/.test(name)) return null;
      vertical = name.endsWith('V');
    }
    const widths = new Map(), stated = list(inner, 'W');
    for (let i = 0; i < stated.length;) {
      const first = stated[i]?.asNumber?.(), next = stated[i + 1];
      if (first === undefined) break;
      if (next instanceof source.PDFArray) { next.asArray().forEach((item, k) => widths.set(first + k, source.read(item)?.asNumber?.() ?? 0)); i += 2; continue; }
      const last = Math.min(next?.asNumber?.() ?? first, first + 65535), width = stated[i + 2]?.asNumber?.() ?? 0;
      for (let id = first; id <= last; id++) widths.set(id, width);
      i += 3;
    }
    const usual = number(inner, 'DW', 1000), down = list(inner, 'DW2')[1]?.asNumber?.() ?? -1000;
    return {
      vertical, low: -.2, high: .8,
      read(text) {
        const found = [];
        for (let i = 0; i < text.length;) {
          let length = 2, id;
          const codeOf = size => [...text.slice(i, i + size)].reduce((sum, char) => sum * 256 + char.charCodeAt(0), 0);
          if (map) {
            const size = map.sizes.find(range => i + range.length <= text.length && inRange(codeOf(range.length), range));
            length = size?.length || map.sizes[0].length;
            const code = codeOf(length), range = map.ranges.find(item => item.length === length && code >= item.from && code <= item.to);
            id = range ? range.id + code - range.from : 0;
          } else id = codeOf(2);
          const across = (widths.get(id) ?? usual) / 1000;
          found.push({ text: text.slice(i, i + length), across, width: vertical ? down / 1000 : across, space: length === 1 && text[i] === ' ' });
          i += length;
        }
        return found;
      },
    };
  }
  const drawn = source.name(dict, 'Subtype') === 'Type3';
  const matrix = drawn ? list(dict, 'FontMatrix').map(item => item?.asNumber?.() ?? 0) : [];
  const unit = drawn ? matrix[0] || .001 : .001;
  const facts = source.dict(source.raw(dict, 'FontDescriptor'));
  const first = number(dict, 'FirstChar', 0), stated = list(dict, 'Widths').map(item => item?.asNumber?.());
  const missing = number(facts, 'MissingWidth', 0);
  const standard = stated.length ? null : await standardWidths(source, dict);
  const box = drawn ? list(dict, 'FontBBox').map(item => item?.asNumber?.() ?? 0) : [];
  const tall = drawn && box[3] > box[1] ? [box[1] * Math.abs(matrix[3] || unit), box[3] * Math.abs(matrix[3] || unit)] : [-.2, .8];
  return {
    vertical: false, low: tall[0], high: tall[1],
    read: text => Array.from(text, char => {
      const code = char.charCodeAt(0);
      const width = (standard ? standard(code) : stated[code - first] ?? missing) * unit;
      return { text: char, across: width, width, space: char === ' ' };
    }),
  };
}
// Files do not have to list the widths of the 14 fonts that every reader knows.
async function standardWidths(source, dict) {
  const { StandardFonts, StandardFontEmbedder } = await import('pdf-lib');
  const stated = source.name(dict, 'BaseFont').replace(/^[A-Z]{6}\+/, '');
  const bold = /bold/i.test(stated), slanted = /italic|oblique/i.test(stated);
  const known = Object.values(StandardFonts).find(name => name === stated)
    || (/times/i.test(stated) ? `Times-${bold ? (slanted ? 'BoldItalic' : 'Bold') : slanted ? 'Italic' : 'Roman'}` : `${/courier/i.test(stated) ? 'Courier' : 'Helvetica'}${bold || slanted ? '-' : ''}${bold ? 'Bold' : ''}${slanted ? 'Oblique' : ''}`);
  const { font, encoding } = StandardFontEmbedder.for(known);
  const held = source.get(dict, 'Encoding'), table = source.dict(held);
  const names = new Map();
  let code = 0;
  for (const item of source.list(table, 'Differences')) {
    const value = source.read(item);
    if (value instanceof source.PDFNumber) code = value.asNumber(); else names.set(code++, value.decodeText());
  }
  const base = held instanceof source.PDFName ? held.decodeText() : source.name(table, 'BaseEncoding');
  const decoder = new TextDecoder(base === 'MacRomanEncoding' ? 'macintosh' : 'windows-1252');
  if (/^(?:Symbol|ZapfDingbats)$/.test(known)) {
    for (const { code: at, name } of encoding.supportedCodePoints.map(point => encoding.encodeUnicodeCodePoint(point))) if (!names.has(at)) names.set(at, name);
  }
  return value => {
    try {
      const name = names.get(value) ?? encoding.encodeUnicodeCodePoint(decoder.decode(Uint8Array.of(value)).codePointAt(0)).name;
      return font.getWidthOfGlyph(name) ?? 0;
    } catch { return 0; }
  };
}

// ---- Taking letters out ----

const start = matrix => ({ matrix, font: null, size: 0, gap: 0, wordGap: 0, stretch: 1, leading: 0, rise: 0 });
const touches = (points, [left, bottom, right, top]) => {
  const xs = points.map(point => point[0]), ys = points.map(point => point[1]);
  return Math.max(...xs) >= left && Math.min(...xs) <= right && Math.max(...ys) >= bottom && Math.min(...ys) <= top;
};
const corners = ([a, b, c, d, e, f], left, low, right, high) => [[left, low], [right, low], [left, high], [right, high]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);

// Programs such as Illustrator keep their own copy of a page or drawing here, with the old text.
const copies = ['PieceInfo', 'LastModified'];

class Eraser {
  constructor(source, area) {
    Object.assign(this, { source, area, fonts: new Map(), marks: new Set(), found: { letters: 0, pictures: 0, unread: 0, notes: 0 } });
  }
  async font(dict) {
    if (!dict) return null;
    if (!this.fonts.has(dict)) this.fonts.set(dict, await readFont(this.source, dict).catch(() => null));
    return this.fonts.get(dict);
  }
  // Fonts and nested drawings have to be read before the content is, because reading them takes time.
  async prepare(resources, seen = new Set()) {
    const { source } = this;
    if (!resources || seen.has(resources)) return;
    seen.add(resources);
    for (const value of source.dict(source.raw(resources, 'Font'))?.values() || []) await this.font(source.dict(value));
    for (const value of source.dict(source.raw(resources, 'ExtGState'))?.values() || []) await this.font(source.dict(source.list(source.dict(value), 'Font')[0]));
    for (const value of source.dict(source.raw(resources, 'XObject'))?.values() || []) {
      const drawing = source.read(value);
      if (!(drawing instanceof source.PDFStream) || source.name(drawing.dict, 'Subtype') !== 'Form') continue;
      this.contents ??= new Map();
      if (!this.contents.has(drawing)) this.contents.set(drawing, await streamData(source.document, drawing).then(latin, () => null));
      await this.prepare(source.dict(source.raw(drawing.dict, 'Resources')), seen);
    }
  }

  // Returns the content without the letters in the area and the drawings that had to be changed as { name: stream }, or null
  // if there is nothing to change.
  clean(content, resources, matrix, depth = 0, inherited) {
    const { source, area, found } = this;
    const edits = [], drawings = {}, kept = new Set(), changed = new Set(), open = [];
    const held = (kind, name) => source.dict(source.raw(source.dict(source.raw(resources, kind)), name));
    let state = inherited ? { ...inherited, matrix } : start(matrix), line = [1, 0, 0, 1, 0, 0], text = line;
    const states = [];
    const next = (x, y) => { text = line = chain([1, 0, 0, 1, x, y], line); };

    const show = (items, before, from, to) => {
      const { font, size, gap, wordGap, stretch, rise } = state;
      if (!size) return;
      const parts = [];
      let removed = 0;
      const push = part => { if (typeof part === typeof parts.at(-1)) parts[parts.length - 1] += part; else parts.push(part); };
      const move = amount => { text = chain(font?.vertical ? [1, 0, 0, 1, 0, amount] : [1, 0, 0, 1, amount * stretch, 0], text); };
      for (const item of items) {
        if (typeof item === 'number') { push(item); move(-item / 1000 * size); continue; }
        if (item?.text === undefined) continue;
        if (!font) {
          // The place of these letters is not known, only where they begin. Half their size stands for the width.
          const place = chain([size * stretch, 0, 0, size, 0, rise], chain(text, state.matrix));
          if (item.text.trim() && touches(corners(place, 0, .1, Math.max(.5, item.text.length * .3), .5), area)) found.unread++;
          push(item.text); move(item.text.length * .5 * size);
          continue;
        }
        const tall = font.high - font.low;
        for (const letter of font.read(item.text)) {
          const place = chain([size * stretch, 0, 0, size, 0, rise], chain(text, state.matrix));
          const side = letter.across * .2;
          // Letters stand above the line. A third of their height counts, so that an area may also touch the lines around it.
          const spot = font.vertical ? corners(place, -letter.across * .3, -.7, letter.across * .3, -.3) : corners(place, side, font.low + tall * .32, letter.across - side, font.low + tall * .68);
          const step = letter.width * size + gap + (letter.space ? wordGap : 0);
          if (this.within) this.spread(place, letter.across);
          if (touches(spot, area)) { removed++; if (!letter.space) found.letters++; push(-step / size * 1000); } else push(letter.text);
          move(step);
        }
      }
      if (!removed) return;
      open.forEach(mark => { mark.touched = true; });
      edits.push({ from, to, text: `${before}[${parts.map(part => (typeof part === 'number' ? decimal(part) : `<${hex(part)}>`)).join(' ')}] TJ` });
    };
    const picture = () => { if (touches(corners(state.matrix, .001, .001, .999, .999), area)) found.pictures++; };

    readContent(content, (name, args, from, to) => {
      const [first] = args, last = args.at(-1);
      const value = i => (typeof args[i] === 'number' ? args[i] : 0);
      if (name === 'q') states.push({ ...state });
      else if (name === 'Q') { if (states.length) state = states.pop(); }
      else if (name === 'cm') state.matrix = chain(args.slice(-6).map(Number), state.matrix);
      else if (name === 'BT') text = line = [1, 0, 0, 1, 0, 0];
      else if (name === 'Tm') text = line = args.slice(-6).map(Number);
      else if (name === 'Td') next(value(0), value(1));
      else if (name === 'TD') { state.leading = -value(1); next(value(0), value(1)); }
      else if (name === 'T*') next(0, -state.leading);
      else if (name === 'Tc') state.gap = value(0);
      else if (name === 'Tw') state.wordGap = value(0);
      else if (name === 'Tz') state.stretch = value(0) / 100;
      else if (name === 'TL') state.leading = value(0);
      else if (name === 'Ts') state.rise = value(0);
      else if (name === 'Tf') { state.font = this.fonts.get(held('Font', first?.name)) || null; state.size = value(1); }
      else if (name === 'gs') {
        const [font, size] = source.list(held('ExtGState', first?.name), 'Font');
        if (font) { state.font = this.fonts.get(source.dict(font)) || null; state.size = source.read(size)?.asNumber?.() || 0; }
      } else if (name === 'Tj') show(args, '', from, to);
      else if (name === 'TJ') show(Array.isArray(last) ? last : args, '', from, to);
      else if (name === "'") { next(0, -state.leading); show(args, 'T* ', from, to); }
      else if (name === '"') {
        state.wordGap = value(0); state.gap = value(1);
        next(0, -state.leading);
        show(args.slice(2), `${decimal(value(0))} Tw ${decimal(value(1))} Tc T* `, from, to);
      } else if (name === 'BMC' || name === 'BDC') {
        open.push({ name, args, from, to });
        if (this.parts) open.at(-1).part = this.listen(open.at(-1), held);
      } else if (name === 'EMC') {
        const mark = open.pop();
        if (mark?.touched) this.unspoken(mark, held, edits);
        if (mark?.part && mark.part === this.within) this.within = null;
      }
      else if (name === 'BI') picture();
      else if (name === 'Do') {
        const drawing = source.read(source.raw(source.dict(source.raw(resources, 'XObject')), first?.name));
        if (!(drawing instanceof source.PDFStream)) return;
        if (source.name(drawing.dict, 'Subtype') === 'Image') { picture(); return; }
        const inner = this.contents?.get(drawing);
        const own = source.list(drawing.dict, 'Matrix').map(item => source.read(item)?.asNumber?.() ?? 0);
        const place = own.length === 6 ? chain(own, state.matrix) : state.matrix;
        const [left, low, right, high] = source.list(drawing.dict, 'BBox').map(item => source.read(item)?.asNumber?.() ?? 0);
        if (!this.parts && right !== undefined && !touches(corners(place, left, low, right, high), area)) { kept.add(first.name); return; }
        if (inner == null || depth > 12) { kept.add(first.name); found.unread++; return; }
        const before = found.letters;
        const made = this.clean(inner, source.dict(source.raw(drawing.dict, 'Resources')) || resources, place, depth + 1, state);
        if (!made) { kept.add(first.name); return; }
        if (found.letters > before) open.forEach(mark => { mark.touched = true; });
        let fresh = `Edited${Object.keys(drawings).length + 1}`;
        while (drawings[fresh] || source.raw(source.dict(source.raw(resources, 'XObject')), fresh)) fresh += 'n';
        drawings[fresh] = { ...made, dict: drawing.dict };
        changed.add(first.name);
        edits.push({ from, to, text: `/${fresh} Do` });
      }
    });
    if (!edits.length) return null;
    let out = '', at = 0;
    for (const edit of edits.sort((a, b) => a.from - b.from)) { out += content.slice(at, edit.from) + edit.text; at = edit.to; }
    return { content: out + content.slice(at), resources, drawings, unused: [...changed].filter(name => !kept.has(name)) };
  }

  // Notes what a marked part says about its text. Inside of such a part another one does not count.
  listen({ name, args: [tag, list] }, held) {
    const part = { tag: tag?.name ?? null };
    this.parts.push(part);
    const said = name === 'BDC' && !this.within && this.source.raw(list?.name !== undefined ? held('Properties', list.name) : this.parse(list?.raw), 'ActualText');
    const text = said && storedText(this.source.read(said));
    // Some programs only say with a soft hyphen that a word goes on in the next line. The hyphen itself can be seen.
    if (typeof text === 'string' && text !== '\u00ad') { part.text = text; this.within = part; }
    return part;
  }
  spread([a, b, c, d, x, y], across) {
    const part = this.within, long = Math.hypot(a, b), from = (x * a + y * b) / long, to = from + across * long;
    if (!(long > 0) || !across) return;
    part.from = Math.min(part.from ?? from, from);
    part.to = Math.max(part.to ?? to, to);
    part.y ??= (y * a - x * b) / long;
    part.size = Math.max(part.size ?? 0, Math.hypot(c, d));
  }

  // Text can carry a second version of itself for copying and for screen readers. That goes as well.
  unspoken({ name, args, from, to }, held, edits) {
    const { source } = this;
    const [tag, list] = args;
    if (name !== 'BDC') return;
    const dict = list?.name ? held('Properties', list.name) : this.parse(list?.raw);
    if (!dict) return;
    const number = source.number(dict, 'MCID');
    if (number !== undefined) this.marks.add(number);
    if (!['ActualText', 'Alt', 'E'].some(key => source.raw(dict, key))) return;
    const rest = dict.clone();
    for (const key of ['ActualText', 'Alt', 'E']) rest.delete(source.PDFName.of(key));
    edits.push({ from, to, text: `/${tag?.name || 'Span'} ${[...rest.toString()].every(char => char.charCodeAt(0) < 256) ? rest.toString().replace(/\n/g, ' ') : '<<>>'} BDC` });
  }
  parse(raw) {
    if (!raw) return null;
    try { const made = this.source.PDFObjectParser.forBytes(bytesOf(raw), this.source.context).parseObject(); return made instanceof this.source.PDFDict ? made : null; } catch { return null; }
  }

  // Gives a page or drawing its own list of resources with the changed drawings in it.
  store({ resources, drawings, unused }) {
    const { source } = this;
    const { context, PDFName, PDFDict } = source;
    if (!Object.keys(drawings).length) return null;
    const own = resources.clone(), list = (source.dict(source.raw(resources, 'XObject')) || PDFDict.withContext(context)).clone();
    for (const name of unused) list.delete(PDFName.of(name));
    for (const [name, made] of Object.entries(drawings)) {
      const stream = context.flateStream(bytesOf(made.content));
      for (const [key, value] of made.dict.entries()) if (!['Filter', 'DecodeParms', 'Length', 'DL', ...copies].includes(key.decodeText())) stream.dict.set(key, value);
      const inner = this.store(made);
      if (inner) stream.dict.set(PDFName.of('Resources'), inner);
      list.set(PDFName.of(name), context.register(stream));
    }
    own.set(PDFName.of('XObject'), list);
    return own;
  }

  // Tags repeat the text of what they cover too: their element, and with ActualText or Alt also the elements around it.
  cleanTags(index) {
    const { source, marks } = this;
    const { tags } = source;
    if (!tags || !marks.size) return;
    const drop = (dict, keys) => { for (const key of keys) dict.delete(source.PDFName.of(key)); };
    const seen = new Set(), covers = ({ span }) => span && span[0] <= index && span[1] >= index;
    const visit = (dict, above) => {
      if (seen.has(dict)) return false;
      seen.add(dict);
      const page = source.indexOf.get(source.raw(dict, 'Pg')) ?? above;
      let own = false, below = false;
      for (const kid of tags.kidsOf(dict)) {
        const { item, kind, on = page } = kid;
        if (kind === 'element') below = (covers(kid) && visit(item, page)) || below;
        else if (on === index && marks.has(kind === 'MCID' ? item.asNumber() : source.number(item, 'MCID'))) own = true;
      }
      if (own || below) drop(dict, own ? ['ActualText', 'Alt', 'E', 'T'] : ['ActualText', 'Alt', 'E']);
      return own || below;
    };
    for (const kid of tags.kidsOf(tags.root)) if (kid.kind === 'element' && covers(kid)) visit(kid.item, null);
  }
}

export async function eraseText(document, index, area, { try: only = false } = {}) {
  const source = await pdfSource(document);
  document = source.document;
  const page = source.pages[index], { node } = page, view = pageView(page);
  const { x, y, width, height } = view.areaToFile(area), box = [x, y, x + width, y + height];
  const eraser = new Eraser(source, box), { found } = eraser;
  for (const { dict } of source.shownNotes(index)) {
    const rect = source.list(dict, 'Rect').map(item => source.read(item)?.asNumber?.() ?? 0);
    if (rect.length === 4 && touches([[rect[0], rect[1]], [rect[2], rect[3]]], box)) found.notes++;
  }
  const contents = source.get(node, 'Contents');
  const streams = (contents instanceof source.PDFArray ? contents.asArray() : [contents]).map(item => source.read(item)).filter(item => item instanceof source.PDFStream);
  const parts = [];
  try { for (const stream of streams) parts.push(latin(await streamData(document, stream))); } catch { found.unread++; return found; }
  const resources = source.dict(node.getInheritableAttribute(source.PDFName.of('Resources'))) || source.PDFDict.withContext(source.context);
  await eraser.prepare(resources);
  const made = eraser.clean(parts.join('\n'), resources, [1, 0, 0, 1, 0, 0]);
  if (only || !made) return found;
  node.set(source.PDFName.of('Contents'), source.context.register(source.context.flateStream(bytesOf(made.content))));
  const own = eraser.store(made);
  if (own) node.set(source.PDFName.of('Resources'), own);
  for (const key of [...copies, 'Thumb']) node.delete(source.PDFName.of(key));
  eraser.cleanTags(index);
  return found;
}

// The content of a page, with one character for each byte
export async function pageContent(document, index) {
  const source = await pdfSource(document), contents = source.get(document.getPage(index).node, 'Contents'), parts = [];
  for (const item of contents instanceof source.PDFArray ? contents.asArray() : [contents]) {
    const stream = source.read(item);
    if (stream instanceof source.PDFStream) parts.push(latin(await streamData(document, stream)));
  }
  return parts.join('\n');
}
const readers = new WeakMap();
const nowhere = [Infinity, Infinity, -Infinity, -Infinity];
export async function statedTexts(document, index) {
  if (!readers.has(document)) readers.set(document, new Eraser(await pdfSource(document), nowhere));
  const reader = readers.get(document), { source } = reader, { node } = document.getPage(index);
  const content = await pageContent(document, index), resources = source.dict(node.getInheritableAttribute(source.PDFName.of('Resources'))) || source.PDFDict.withContext(source.context);
  await reader.prepare(resources);
  Object.assign(reader, { parts: [], within: null });
  reader.clean(content, resources, [1, 0, 0, 1, 0, 0]);
  return reader.parts;
}
