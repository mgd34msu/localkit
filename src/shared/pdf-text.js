// Text for the PDFs LocalKit writes: picks and embeds the installed fonts a text needs, measures with them, wraps,
// shrinks, centres and draws. Characters that no installed font has are drawn by the browser with the fonts of the device and
// stored as pictures, which can still be searched and copied. note() says so. Where the device has no letter for them either,
// or there is no browser, as in tests, the PDF shows '?' and note() names them.
//
//   const type = await pdfText(document, { regular: [body, footer], bold: [title], mono: [code] });
//   const y = 700, { width } = type.regular;
//   type.regular.draw(page, 'Łódź ₹5', { x: 48, y, size: 11, color: rgb(0, 0, 0) });
//   type.note();   // '' or a sentence for the user
//
// Lines with Hebrew or Arabic letters are put in order as they are drawn (bidi.js). With `room`, the space that a line has, one
// that is read from the right ends at the right edge of it. So give draw() the lines of wrap(), lines(), fit() or tabbed() as
// they are: they hold marks that say on which side their paragraph begins.
//
// type.page and type.pageBold write in Liberation Sans alone, for page-text.js, which shows the same text in the browser.
// Every text has to be named in pdfText() or in use() before it is measured or drawn.
// Liberation Sans, which is installed for showing PDFs, has the line drawing, block, card and music signs the others lack.
import { hasRight, isRight, mirrored, paragraph, runs } from './bidi.js';
import { drawnLetters } from './drawn-words.js';
import { cannotLoad } from './loading.js';
import { characters } from './words.js';

const served = name => async () => ({ default: `/pdf-assets/standard_fonts/${name}.ttf` });
export const files = {
  regular: {
    latin: () => import('@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff?url'),
    'latin-ext': () => import('@fontsource/noto-sans/files/noto-sans-latin-ext-400-normal.woff?url'),
    cyrillic: () => import('@fontsource/noto-sans/files/noto-sans-cyrillic-400-normal.woff?url'),
    greek: () => import('@fontsource/noto-sans/files/noto-sans-greek-400-normal.woff?url'),
    vietnamese: () => import('@fontsource/noto-sans/files/noto-sans-vietnamese-400-normal.woff?url'),
    'cyrillic-ext': () => import('@fontsource/noto-sans/files/noto-sans-cyrillic-ext-400-normal.woff?url'),
    'greek-ext': () => import('@fontsource/noto-sans/files/noto-sans-greek-ext-400-normal.woff?url'),
    devanagari: () => import('@fontsource/noto-sans/files/noto-sans-devanagari-400-normal.woff?url'),
    hebrew: () => import('@fontsource/noto-sans-hebrew/files/noto-sans-hebrew-hebrew-400-normal.woff?url'),
    arabic: () => import('@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff?url'),
    liberation: served('LiberationSans-Regular'),
  },
  bold: {
    latin: () => import('@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff?url'),
    'latin-ext': () => import('@fontsource/noto-sans/files/noto-sans-latin-ext-700-normal.woff?url'),
    cyrillic: () => import('@fontsource/noto-sans/files/noto-sans-cyrillic-700-normal.woff?url'),
    greek: () => import('@fontsource/noto-sans/files/noto-sans-greek-700-normal.woff?url'),
    vietnamese: () => import('@fontsource/noto-sans/files/noto-sans-vietnamese-700-normal.woff?url'),
    'cyrillic-ext': () => import('@fontsource/noto-sans/files/noto-sans-cyrillic-ext-700-normal.woff?url'),
    'greek-ext': () => import('@fontsource/noto-sans/files/noto-sans-greek-ext-700-normal.woff?url'),
    devanagari: () => import('@fontsource/noto-sans/files/noto-sans-devanagari-700-normal.woff?url'),
    hebrew: () => import('@fontsource/noto-sans-hebrew/files/noto-sans-hebrew-hebrew-700-normal.woff?url'),
    arabic: () => import('@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-700-normal.woff?url'),
    liberation: served('LiberationSans-Bold'),
  },
  mono: {
    latin: () => import('@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url'),
    'latin-ext': () => import('@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-ext-wght-normal.woff2?url'),
    cyrillic: () => import('@fontsource-variable/jetbrains-mono/files/jetbrains-mono-cyrillic-wght-normal.woff2?url'),
    greek: () => import('@fontsource-variable/jetbrains-mono/files/jetbrains-mono-greek-wght-normal.woff2?url'),
    vietnamese: () => import('@fontsource-variable/jetbrains-mono/files/jetbrains-mono-vietnamese-wght-normal.woff2?url'),
    'cyrillic-ext': () => import('@fontsource-variable/jetbrains-mono/files/jetbrains-mono-cyrillic-ext-wght-normal.woff2?url'),
  },
};
const ranges = lists => Object.fromEntries(Object.entries(lists).map(([name, list]) => [name, list.split(' ').map(range => range.split('-').map(value => parseInt(value, 16)))]));
// Which characters each font file is made for, from the unicode.json of @fontsource/noto-sans, noto-sans-hebrew and
// noto-sans-arabic, there without the letters for formulas.
export const subsets = ranges({
  latin: '0-ff 131 152-153 2bb-2bc 2c6 2da 2dc 304 308 329 2000-206f 20ac 2122 2191 2193 2212 2215 feff fffd',
  'latin-ext': '100-2ba 2bd-2c5 2c7-2cc 2ce-2d7 2dd-2ff 304 308 329 1d00-1dbf 1e00-1e9f 1ef2-1eff 2020 20a0-20ab 20ad-20c0 2113 2c60-2c7f a720-a7ff',
  cyrillic: '301 400-45f 490-491 4b0-4b1 2116',
  greek: '370-377 37a-37f 384-38a 38c 38e-3a1 3a3-3ff',
  vietnamese: '102-103 110-111 128-129 168-169 1a0-1a1 1af-1b0 300-301 303-304 308-309 323 329 1ea0-1ef9 20ab',
  'cyrillic-ext': '460-52f 1c80-1c8a 20b4 2de0-2dff a640-a69f fe2e-fe2f',
  'greek-ext': '1f00-1fff',
  devanagari: '900-97f 1cd0-1cf9 200c-200d 20a8 20b9 20f0 25cc a830-a839 a8e0-a8ff 11b00-11b09',
  hebrew: '307-308 590-5ff 200c-2010 20aa 25cc fb1d-fb4f',
  arabic: '600-6ff 750-77f 870-88e 890-891 897-8e1 8e3-8ff 200c-200e 2010-2011 204f 2e41 fb50-fdff fe70-fe74 fe76-fefc 102e0-102fb 10e60-10e7e 10ec2-10ec4 10efc-10eff',
});
// The signs in Liberation Sans that the files before it lack.
export const signs = ranges({
  liberation: '2d8-2d9 2db 2015 2017 201b 2021 2030 203c 203e 207f 2105 2126 212e 215b-215e 2190-2195 21a8 2202 2206 220f 2211-2212 2215 2219-221a 221e-221f 2229 222b 2248 2260-2261 2264-2265 2302 2310 2320-2321 2500 2502 250c 2510 2514 2518 251c 2524 252c 2534 253c 2550-256c 2580 2584 2588 258c 2590-2593 25a0-25a1 25aa-25ac 25b2 25ba 25bc 25c4 25ca-25cb 25cf 25d8-25d9 25e6 263a-263c 2640 2642 2660 2663 2665-2666 266a-266c',
});
const within = (list, code) => list.some(([from, to = from]) => code >= from && code <= to);
const covers = (name, code) => within(subsets[name] || signs[name], code);
// All characters that Liberation Sans has, in regular and bold.
const { liberation } = ranges({
  liberation: '20-7e a0-17f 192 1fa-1ff 218-21b 2c6-2c7 2c9 2d8-2dd 37e 384-38a 38c 38e-3a1 3a3-3ce 400-45f 472-473 490-491 1e80-1e85 1ef2-1ef3 2010-2011 2013-2015 2017-201e 2020-2022 2026 2030 2032-2033 2039-203a 203c 203e 2044 207f 20a3-20a4 20a7 20ac 2105 2113 2116 2122 2126 212e 215b-215e 2190-2195 21a8 2202 2206 220f 2211-2212 2215 2219-221a 221e-221f 2229 222b 2248 2260-2261 2264-2265 2302 2310 2320-2321 2500 2502 250c 2510 2514 2518 251c 2524 252c 2534 253c 2550-256c 2580 2584 2588 258c 2590-2593 25a0-25a1 25aa-25ac 25b2 25ba 25bc 25c4 25ca-25cb 25cf 25d8-25d9 25e6 263a-263c 2640 2642 2660 2663 2665-2666 266a-266c fb01-fb02',
});
export const inLiberation = code => within(liberation, code);
export const inNoto = code => Object.values(subsets).some(list => within(list, code));

const fetched = new Map();
export function loadFont(face, subset) {
  const key = face + subset;
  if (!fetched.has(key)) {
    const bytes = files[face][subset]().then(({ default: url }) => fetch(url)).then(response => {
      if (!response.ok) throw new Error(response.statusText);
      return response.arrayBuffer();
    }).catch(() => {
      fetched.delete(key);
      throw new Error(cannotLoad('A font for this PDF'));
    });
    fetched.set(key, bytes);
  }
  return fetched.get(key);
}

// Line spacing for a font size. The fonts need 1.36 for stacked accents, so tighter lines are for short labels only.
export const lineHeight = size => size * 1.4;
export const splitLines = value => String(value).split(/\r\n?|[\n\v\f\u0085\u2028\u2029]/);
export function expandTabs(line, stop = 8) {
  if (!line.includes('\t')) return line;
  let out = '', column = 0;
  for (const char of line) {
    const add = char === '\t' ? ' '.repeat(stop - column % stop) : char;
    out += add; column += char === '\t' ? add.length : 1;
  }
  return out;
}
// Lets the page handle clicks and redraw. Call it often: it only pauses when 30 ms have passed.
export function breather(signal) {
  let started = performance.now();
  return async () => {
    if (performance.now() - started < 30) return;
    await new Promise(resolve => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => { port1.close(); resolve(); };
      port2.postMessage(0);
    });
    signal?.throwIfAborted();
    started = performance.now();
  };
}

const special = /[\p{M}\p{Cf}\p{Cc}\p{Extended_Pictographic}\p{Regional_Indicator}\p{Cs}\u{10000}-\u{10ffff}\u115f\u1160\u3164]/u;
const invisible = /[\p{Default_Ignorable_Code_Point}\p{Cc}]/gu;
// The characters of a text as a reader counts them: letters with their marks and joined emoji are one.
export const clusters = function* (text) {
  if (!special.test(text)) { yield* text; return; }
  // Some vowel signs, as in Burmese, count as characters of their own.
  let last = '';
  for (const character of characters(text)) {
    if (last && /^\p{M}/u.test(character)) { last += character; continue; }
    if (last) yield last;
    last = character;
  }
  if (last) yield last;
};
// The beginning of a text, at most `limit` UTF-16 units long unless its first character is longer. No character is cut in two.
export function beginning(text, limit) {
  if (text.length <= limit) return text;
  let end = 0;
  for (const character of characters(text.slice(0, limit + 200))) {
    if (end && end + character.length > limit) break;
    end += character.length;
  }
  return text.slice(0, end);
}
// The same letter in a form the fonts have: spaces and hyphens of special width, ligatures, full-width letters.
const plain = value => value.normalize('NFC').replace(/[\ufb00-\ufb06\uff01-\uff5e]/g, char => char.normalize('NFKC'))
  .replace(/[^\S\r\n\t\v\f\u0085\u2028\u2029]/g, ' ').replace(/[\u2010\u2011]/g, '-');
export { plain as writtenForm };
const breakable = value => value.normalize('NFC').replace(/[\ufb00-\ufb06\uff01-\uff5e]/g, char => char.normalize('NFKC')).replace(/[\u2010\u2011]/g, '-');
// Letters of scripts that have to be laid out as words: from the right, or without a font. Those of the other fonts are not here,
// nor full-width letters, which are written as ordinary ones.
export const beyond = /[\u0530-\u08ff\u0980-\u1c7f\u1c90-\u1cbf\u200f\u2067\u2d00-\u2ddf\u2e80-\ua63f\ua6a0-\ua6ff\ua800-\ua82f\ua840-\ua8df\ua900-\uab2f\uab70-\ufaff\ufb07-\uff00\uff5f-\uffef\u{10000}-\u{10ffff}]/u;
const invisibleCode = code => /^[\p{Default_Ignorable_Code_Point}\p{Cc}]$/u.test(String.fromCodePoint(code));
const codes = text => Array.from(text, char => char.codePointAt(0));
const joinedText = /[\S\u00a0\u2007\u202f]+/g;
// Spaces and words in turn. Text joined by no-break spaces is one word if it fits on a line, and is taken apart at these spaces if not.
function* tokens(text, fits) {
  for (const [token] of text.matchAll(/[^\S\u00a0\u2007\u202f]+|[\S\u00a0\u2007\u202f]+/g)) {
    if (/[\u00a0\u2007\u202f]/.test(token) && !fits(token)) yield* token.match(/\s+|\S+/g); else yield token;
  }
}

const utf16 = text => 'FEFF' + Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, '0')).join('');
const op = (lib, name, ...args) => lib.PDFOperator.of(name, args);
const decimal = value => String(Number(value.toFixed(4)));

class Face {
  constructor(shared, name) {
    Object.assign(this, { shared, name, parts: new Map(), cells: new Map(), joined: new Map(), units: new Map() });
    this.grid = name === 'mono' ? .6 : 0;
  }
  has(code) { for (const part of this.parts.values()) if (part.has(code)) return true; return false; }
  // The visible characters of these texts for which no font is there yet
  wanted(texts) {
    const wanted = new Set([63]);
    for (const text of texts.flat(Infinity)) for (const code of codes([...new Set(plain(String(text ?? '')))].join(''))) wanted.add(code);
    return [...wanted].filter(code => !this.has(code) && !/^\s?$/.test(String.fromCodePoint(code).replace(invisible, ''))).sort((a, b) => a - b);
  }
  // Starts loading all files that use() is going to need for these texts, side by side.
  fetch(...texts) {
    for (const code of this.wanted(texts)) {
      const [set, subset] = this.shared.order[this.name].find(([, name, whole]) => whole || covers(name, code)) || [];
      if (set) this.shared.bytes(set, subset).catch(() => {}); // use() meets the failure.
    }
  }
  // Loads the fonts these texts need.
  async use(...texts) {
    this.fetch(texts);
    for (const code of this.wanted(texts)) {
      for (const [set, subset, whole] of this.shared.order[this.name]) {
        if (this.has(code)) break;
        if ((whole || covers(subset, code)) && !this.parts.has(set + subset)) this.parts.set(set + subset, await this.shared.part(set, subset));
      }
      if (this.has(code)) continue;
      for (const symbols of ['Symbol', 'ZapfDingbats']) if (!this.has(code) && this.shared.symbols(symbols).includes(code)) this.parts.set(symbols, await this.shared.part(symbols));
    }
    this.cells.clear(); this.joined.clear(); this.units.clear();
    return this;
  }
  // One written character: the pieces to draw, each { part, hex, width } with the width for size 1.
  cell(cluster) {
    let pieces = this.cells.get(cluster);
    if (pieces) return pieces;
    const visible = cluster.replace(invisible, '');
    const find = text => { const list = codes(text); return [...this.parts.values()].find(part => list.every(code => part.has(code))); };
    if (!visible) pieces = [];
    else {
      const whole = find(visible);
      if (whole) pieces = [visible.length > 1 && /\p{M}/u.test(visible) || whole.joins ? this.shape(whole, visible) : whole.glyph(visible)];
      else {
        const letters = [...visible];
        const found = letters.map(letter => [letter, find(letter)]);
        if (found.every(([, part]) => part)) pieces = found.map(([letter, part]) => part.glyph(letter));
        else {
          // use() has tried every font made for a character. If one is not there, the caller did not name this text.
          if (!this.parts.size || codes(visible).some(code => !this.has(code) && this.shared.order[this.name].some(([set, subset]) => covers(subset, code) && !this.parts.has(set + subset)))) {
            throw new Error('Name this text in pdfText() or use() before measuring or drawing it: ' + visible);
          }
          const drawn = this.drawn(cluster);
          if (drawn) pieces = [drawn];
          else {
            const first = this.parts.values().next().value;
            this.shared.missing.add(visible);
            pieces = [first.glyph('?')];
          }
        }
      }
    }
    if (this.grid) pieces = this.onGrid(pieces, Boolean(pieces[0]?.drawn) && !WIDE.test(cluster));
    this.cells.set(cluster, pieces);
    return pieces;
  }
  // Fixed-width text: a wide symbol is drawn smaller to fit one column, joined letters take as many columns as they need.
  onGrid(pieces, owed = false) {
    if (pieces.length === 1 && !pieces[0].glyphs && !pieces[0].text && pieces[0].width > this.grid + .001) return [{ ...pieces[0], width: this.grid, scale: this.grid / pieces[0].width }];
    const width = pieces.reduce((sum, piece) => sum + piece.width, 0);
    const extra = Math.ceil(width / this.grid - .02) * this.grid - width;
    return extra > .001 ? [...pieces, { gap: extra, width: extra, ...(owed ? { owed } : {}) }] : pieces;
  }
  // A piece for characters without a font, drawn by the browser: { drawn, text, width }. null when that is not possible.
  drawn(text, right = false, family) {
    const { shared } = this, bold = /bold/i.test(this.name), key = JSON.stringify([text, right, bold, family]);
    if (!shared.drawings.has(key)) {
      const letters = drawnLetters(text, { bold, right, family });
      shared.drawings.set(key, letters && { drawn: { ...letters, key }, text, right, width: letters.width });
      if (letters) shared.pictures = true;
    }
    return shared.drawings.get(key);
  }
  // A sign that stands in a text from the right, where brackets and the like turn round. It is still copied as it was written.
  // It says so itself, because readers otherwise take it for a part of the English word or the number next to it.
  turned(char) {
    const key = '\u202e' + char;
    if (!this.cells.has(key)) {
      const other = mirrored(char), part = other && [...this.parts.values()].find(part => part.has(other.codePointAt(0)));
      const pieces = part ? [part.glyph(other, char)] : this.cell(char);
      this.cells.set(key, (part && this.grid ? this.onGrid(pieces) : pieces).map(piece => (/\S/.test(char) && piece.hex ? { ...piece, says: char } : piece)));
    }
    return this.cells.get(key);
  }
  // Letters that change shape or carry marks: laid out together, with the position of every glyph.
  shape(part, text, right = false) {
    const key = part.key + (right ? '\u202e' : '') + text;
    if (!this.joined.has(key)) {
      if (this.joined.size > 5000) this.joined.clear();
      this.joined.set(key, part === DRAWN ? this.drawn(text, right) : part.shape(text, right));
    }
    return this.joined.get(key);
  }
  // What lays out this cluster together with its neighbours: a font, DRAWN for scripts that join and have no font, or null.
  unit(cluster) {
    if (!this.units.has(cluster)) {
      const list = codes(cluster), parts = [...this.parts.values()], bare = list.filter(code => !invisibleCode(code));
      let unit = null;
      if (/\p{sc=Devanagari}/u.test(cluster)) unit = parts.find(part => part.joins && list.every(code => part.has(code))) || null;
      else if (hasRight(cluster) && bare.length) unit = parts.find(part => part.right && bare.every(code => part.has(code))) || null;
      if (!unit && bare.length && /[\p{L}\p{M}]/u.test(cluster) && !ALONE.test(cluster) && !parts.some(part => bare.every(code => part.has(code))) && bare.some(code => !this.has(code)) && this.drawn(cluster, hasRight(cluster))) unit = DRAWN;
      this.units.set(cluster, unit);
    }
    return this.units.get(cluster);
  }
  // The pieces of a line from left to right. `right` says in which direction the text runs when it is in order already.
  pieces(text, right) {
    text = plain(text);
    const list = right === undefined && hasRight(text) ? runs(text).flatMap(({ from, to, right }) => this.run(text.slice(from, to), right)) : this.run(text, right);
    return this.grid ? this.spaced(list, right ?? isRight(text)) : list;
  }
  // In fixed-width text, letters of any width are followed by a gap up to the next column. It goes to the next place with two
  // spaces, where a column can begin, or to the end of the line. Between the words it would look like a column.
  spaced(list, right) {
    if (!list.some(({ owed }) => owed)) return list;
    const [space] = this.cell(' '), out = [];
    let owed = 0;
    if (right) list.reverse();
    for (const [i, piece] of list.entries()) {
      if (piece.owed) { owed += piece.gap; continue; }
      if (owed && piece === space && list[i + 1] === space) { out.push({ gap: owed, width: owed }); owed = 0; }
      out.push(piece);
    }
    if (owed) out.push({ gap: owed, width: owed });
    return right ? out.reverse() : out;
  }
  run(text, right) {
    const list = [];
    let run = '', joining = null;
    const finish = () => { if (run) { const pieces = [this.shape(joining, run, right)]; list.push(this.grid ? this.onGrid(pieces, !joining.joins) : pieces); } run = ''; joining = null; };
    for (const cluster of clusters(text)) {
      const unit = special.test(cluster) || cluster > '\u0530' ? this.unit(cluster) : null;
      if (unit) { if (unit !== joining) finish(); run += cluster; joining = unit; continue; }
      finish();
      list.push(right ? this.turned(cluster) : this.cell(cluster));
    }
    finish();
    // The space that fills up a column stands behind the letters.
    return (right ? list.reverse().map(pieces => (pieces.at(-1)?.gap ? [pieces.at(-1), ...pieces.slice(0, -1)] : pieces)) : list).flat();
  }
  width(text, size = 1) {
    let total = 0;
    if (special.test(text) || beyond.test(text)) for (const piece of this.pieces(text)) total += piece.width;
    else for (const char of plain(text)) for (const piece of this.cell(char)) total += piece.width;
    return total * size;
  }
  // Text joined by no-break spaces counts as one word when it is no wider than `room`, as in lines().
  widestWord(text, size = 1, limit = 2000, room = 0) {
    let widest = 0;
    const whole = joined => {
      const wide = joined.length > limit ? Infinity : this.width(joined);
      if (wide * size <= room + .001) widest = Math.max(widest, wide);
      return wide * size <= room + .001;
    };
    for (const [joined] of String(text).matchAll(joinedText)) {
      if (/\s/.test(joined) && whole(joined)) continue;
      for (const [word] of joined.matchAll(/\S+/g)) widest = Math.max(widest, this.width(beginning(word, limit)));
    }
    return widest * size;
  }
  // The lines a text needs, one at a time. `width` is a number, or a function when the room changes from line to line.
  // Spaces and tabs at the start of a line and between words are kept. Text joined by no-break spaces stays on one line if it can.
  *lines(text, width, size) {
    const room = typeof width === 'function' ? () => width() + .001 : () => width + .001;
    for (const written of splitLines(text)) {
      const source = expandTabs(breakable(written)), marked = paragraph(source), joins = beyond.test(source);
      let line = '', used = 0, gap = '';
      const measure = token => token.length > 2000 ? Infinity : this.width(token, size);
      for (const token of tokens(source, token => measure(token) <= room())) {
        if (!/\S/.test(token)) { gap += token; continue; }
        const wide = measure(token);
        let space = this.width(gap, size);
        if (line && used + space + wide > room()) { yield marked(line); line = ''; used = 0; gap = ''; space = 0; }
        // An indented word that fits without all of its indentation is not broken.
        if (!line && gap && space + (wide <= room() ? wide : room() * .3) > room()) {
          gap = gap.slice(0, Math.max(0, Math.floor((room() - (wide <= room() ? wide : room() * .3)) / space * gap.length)));
          space = this.width(gap, size);
        }
        line += gap; used += space; gap = '';
        if (used + wide <= room()) { line += token; used += wide; continue; }
        if (!joins) {
          for (const cluster of clusters(token)) {
            const step = this.width(cluster, size);
            if (line && used + step > room()) { yield marked(line); line = ''; used = 0; }
            line += cluster; used += step;
          }
          continue;
        }
        // Letters that join have another width than each on its own. So this looks for the most of them that fit together.
        const letters = [...clusters(token)];
        for (let at = 0; at < letters.length;) {
          const left = letters.length - at, fits = count => this.width(line + letters.slice(at, at + count).join(''), size) <= room();
          let most = 0, over = 32;
          while (over <= left && fits(over)) { most = over; over *= 2; }
          over = Math.min(over, left + 1);
          while (over - most > 1) { const middle = (most + over) >> 1; if (fits(middle)) most = middle; else over = middle; }
          if (most || !line) line += letters.slice(at, at += most || 1).join('');
          if (at < letters.length) { yield marked(line); line = ''; }
        }
        used = this.width(line, size);
      }
      yield marked(line);
    }
  }
  wrap(text, width, size) { return [...this.lines(text, width, size)]; }
  // Where the columns of lines with tabs begin: behind the longest entry, at a multiple of `step` as in a word processor.
  // Empty when the lines have different numbers of tabs or leave too little room. Then tabbed() uses every multiple of `step`.
  stops(lines, width, size, step = 36) {
    const rows = lines.filter(line => line.includes('\t')).map(line => line.split('\t')), found = [];
    if (rows.some(row => row.length !== rows[0].length)) return found;
    for (let i = 0; i < rows[0]?.length - 1; i++) {
      const longest = Math.max(...rows.map(row => row[i].length > 500 ? Infinity : this.width(row[i], size)));
      found.push((Math.floor(((found.at(-1) || 0) + longest + (longest && 2)) / step) + 1) * step);
    }
    return found.at(-1) > width * .8 ? [] : found;
  }
  // Like lines(), for text whose tabs lead to stops. Every line is a list of { x, text }, with x from the right for a line
  // that is read from there.
  *tabbed(text, width, size, stops = [], step = 36) {
    const room = typeof width === 'function' ? width : () => width;
    for (const source of splitLines(text)) {
      let line = [], x = 0;
      const side = hasRight(source) && (isRight(source) ? '\u200f' : '\u200e');
      for (const [i, cell] of source.split('\t').entries()) {
        if (i) x = stops[i - 1] > x ? stops[i - 1] : (Math.floor(x / step + .001) + 1) * step;
        // The first word, and all that no-break spaces join to it.
        const firsts = [/^\s*\S*/, /^\s*[\S\u00a0\u2007\u202f]*/].map(first => beginning(cell.match(first)[0], 400));
        if (x && (x >= room() || cell.trim() && firsts.some(first => x + this.width(first, size) > room() && this.width(first.trim(), size) <= room()))) {
          if (line.length) yield line;
          line = []; x = 0;
        }
        let begin = x, more = false;
        for (const part of this.lines(side && /\S/.test(cell) ? cell.replace(/(?=\S)/, side) : cell, () => room() - begin, size)) {
          if (more) { yield line; line = []; x = 0; }
          if (part) { line.push({ x, text: part }); x += this.width(part, size); }
          more = true; begin = 0;
        }
      }
      yield line;
    }
  }
  // The largest size from `size` down to `min` at which the text fits on one line of this width.
  shrink(text, width, size, min = 6) { return Math.max(min, Math.min(size, width / (this.width(text) || 1e-9))); }
  // Wraps and shrinks a text into a box. Returns { size, lines, leading } or null when it does not fit at `min` either.
  fit(text, { width, height = Infinity, size, min = 6, leading = 1.3 }) {
    const longest = this.widestWord(text), total = this.width(splitLines(text).join(' '));
    for (let now = size; now >= min - .001; now = now > min && now - .5 < min ? min : now - .5) {
      if (now > min && longest * now > width || total * now / width * now * leading > height * 1.5 + now * leading) continue;
      const lines = this.wrap(text, width, now);
      if (lines.length * now * leading <= height + .001) return { size: now, lines, leading: now * leading };
    }
    return null;
  }
  // Draws one line with its baseline starting at x, y. `angle` turns it around that point, in degrees. `room` is the space that
  // a line from the right ends in. `right` is for text that inOrder() has put in order.
  draw(page, text, { x, y, size, color, opacity = 1, angle = 0, room, right }) {
    this.drawPieces(page, this.pieces(text, right), { x: x + this.shift(text, size, room), y, size, color, opacity, angle });
  }
  shift(text, size, room) { return room !== undefined && isRight(text) ? Math.max(0, room - this.width(text, size)) : 0; }
  drawPieces(page, pieces, { x, y, size, color, opacity = 1, angle = 0 }) {
    const { lib, document } = this.shared;
    if (!pieces.length || opacity <= 0) return;
    let names = this.shared.names.get(page.node);
    if (!names) this.shared.names.set(page.node, names = new Map());
    const named = (key, make) => { if (!names.has(key)) names.set(key, String(make())); return names.get(key); };
    const turn = angle * Math.PI / 180, cos = decimal(Math.cos(turn)), sin = Math.sin(turn);
    const out = [];
    if (opacity < 1) {
      const state = named('opacity' + opacity, () => page.node.newExtGState('GS', document.context.obj({ Type: 'ExtGState', ca: opacity, CA: opacity })));
      out.push(op(lib, 'q'), op(lib, 'gs', state));
    }
    out.push(op(lib, 'BT'));
    if (color) out.push(lib.setFillingColor(color));
    const start = along => op(lib, 'Tm', cos, decimal(sin), decimal(-sin), cos, decimal(x + along * Math.cos(turn)), decimal(y + along * sin));
    out.push(start(0));
    let part = null, scale = 1, shown = '', along = 0;
    const flush = () => { if (shown) out.push(op(lib, 'TJ', '[' + shown.replaceAll('><', '') + ']')); shown = ''; };
    for (const [i, piece] of pieces.entries()) {
      const before = along;
      along += piece.width * size;
      if (piece.drawn) {
        // Pictures side by side are one text: unseen letters, which are searched and copied.
        if (pieces[i - 1]?.drawn) continue;
        const all = pieces.slice(i), group = all.slice(0, all.findIndex(({ drawn }) => !drawn) + 1 || undefined).filter(({ drawn }) => drawn);
        const [{ part: holder }] = this.cell(' '), letters = [];
        let stretch;
        for (const { text, right, width } of group) {
          const said = unseenLetters(text, right), wide = decimal(Math.max(.01, width / said.length / UNSEEN) * 100);
          if (wide !== stretch) letters.push(op(lib, 'Tz', stretch = wide));
          letters.push(op(lib, 'Tj', `<${said.map(holder.unseen).join('')}>`));
        }
        flush();
        out.push(op(lib, 'ET'), op(lib, 'q'), op(lib, 'BT'), op(lib, 'Tf', named(holder.key, () => page.node.newFontDictionary(holder.font.name, holder.font.ref)), decimal(size)), op(lib, 'Tr', '3'), start(before), ...letters, op(lib, 'ET'), op(lib, 'Q'));
        let place = before;
        for (const { drawn, width } of group) {
          const picture = this.shared.picture(drawn, size, color);
          if (picture) {
            const name = named(picture.ref, () => page.node.newXObject('Image', picture.ref)), left = place + picture.left * size, up = picture.bottom * size, [wide, high] = [picture.width * size, picture.height * size];
            out.push(op(lib, 'q'), op(lib, 'cm', ...[wide * Math.cos(turn), wide * sin, -high * sin, high * Math.cos(turn), x + left * Math.cos(turn) - up * sin, y + left * sin + up * Math.cos(turn)].map(decimal)), op(lib, 'Do', name), op(lib, 'Q'));
          }
          place += width * size;
        }
        out.push(op(lib, 'BT'), start(place));
        continue;
      }
      // Without a font, nothing can be moved by a part of its size.
      if (piece.gap && !part) { out.push(start(along)); continue; }
      if (piece.gap) { shown += ` ${decimal(-piece.gap * 1000 / scale)} `; continue; }
      if (piece.part !== part || (piece.scale || 1) !== scale) {
        flush();
        part = piece.part; scale = piece.scale || 1;
        out.push(op(lib, 'Tf', named(part.key, () => page.node.newFontDictionary(part.font.name, part.font.ref)), decimal(size * scale)));
      }
      if (piece.says) { flush(); out.push(op(lib, 'BDC', '/Span', `<</ActualText <${utf16(piece.says)}>>>`)); }
      if (!piece.glyphs) { shown += `<${piece.hex}>`; if (piece.says) { flush(); out.push(op(lib, 'EMC')); } continue; }
      flush();
      // Copying and searching use the text as written, not the order of the glyphs.
      out.push(op(lib, 'BDC', '/Span', `<</ActualText <${utf16(piece.text)}>>>`));
      let rise = 0;
      for (const glyph of piece.glyphs) {
        if (glyph.up !== rise) { flush(); rise = glyph.up; out.push(op(lib, 'Ts', decimal(rise * size))); }
        shown += (glyph.before ? ` ${decimal(-glyph.before * 1000)} ` : '') + `<${glyph.hex}>` + (glyph.after ? ` ${decimal(-glyph.after * 1000)} ` : '');
      }
      flush();
      if (rise) out.push(op(lib, 'Ts', '0'));
      out.push(op(lib, 'EMC'));
    }
    flush();
    out.push(op(lib, 'ET'));
    if (opacity < 1) out.push(op(lib, 'Q'));
    page.pushOperators(...out);
  }
  // Draws one line turned by `angle` around the middle of a box, no larger than `size` and small enough for the box.
  drawCentred(page, text, { x = 0, y = 0, width, height, size, angle = 0, color, opacity }) {
    const line = splitLines(text).join(' ').trim();
    const turn = angle * Math.PI / 180, cos = Math.abs(Math.cos(turn)), sin = Math.abs(Math.sin(turn));
    // Capital letters are .714 of the size high, tails reach .29 below the line.
    const long = this.width(line), tall = 1.1;
    const fitted = Math.min(size, width / (long * cos + tall * sin), height / (long * sin + tall * cos));
    const halfWidth = long * fitted / 2, halfHeight = .357 * fitted;
    this.draw(page, line, {
      x: x + width / 2 - halfWidth * Math.cos(turn) + halfHeight * Math.sin(turn),
      y: y + height / 2 - halfWidth * Math.sin(turn) - halfHeight * Math.cos(turn),
      size: fitted, angle, color, opacity,
    });
    return fitted;
  }
}

// The scripts whose letters stand side by side without a change. Letters of all others are drawn together.
const ALONE = /^[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Bopomofo}\p{sc=Yi}\p{sc=Thai}\p{sc=Lao}\p{sc=Georgian}\p{sc=Armenian}\p{sc=Ethiopic}\p{sc=Cherokee}\p{sc=Canadian_Aboriginal}\p{sc=Common}]/u;
// Those of them, and the signs, that are about as wide as two letters of a fixed-width font
const WIDE = /^[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Bopomofo}\p{sc=Yi}\p{sc=Common}]/u;
const DRAWN = { key: 'drawn' };
const UNSEEN = .5; // The width of an unseen letter for size 1, before it is stretched
// What the unseen letters behind a picture stand for, from left to right. Readers turn a word from the right around character by
// character, so there each mark is a letter of its own, to the left of the one it belongs to. At the left end one letter
// stands for all of them, because pdf.js would add the mark to the text before it.
const unseenLetters = (text, right) => {
  const letters = [...clusters(text)];
  if (!right || !hasRight(text)) return letters;
  return letters.reverse().flatMap((letter, i) => (!i || /[\u200c\u200d]/.test(letter) ? [[...letter].reverse().join('')] : [...letter].reverse()));
};

// ---- Hebrew and Arabic ----

// The order in which the marks of a letter are attached to it, from HarfBuzz. That of Unicode puts a vowel under a shadda or dagesh.
const markOrder = new Map(Object.entries({
  '\u05c1': 10, '\u05c2': 11, '\u05bc': 12, '\u05bf': 13, '\u05b9': 14, '\u05ba': 14, '\u05b1': 15, '\u05b2': 16, '\u05b3': 17, '\u05b5': 18, '\u05b6': 19, '\u05b7': 20, '\u05b8': 21, '\u05c7': 21, '\u05b0': 22, '\u05b4': 23, '\u05bb': 24, '\u05bd': 25,
  '\u0654': 26, '\u0655': 25, '\u0658': 26, '\u06dc': 26, '\u06e3': 25, '\u06e7': 26, '\u06e8': 26, '\u08ca': 26, '\u08cb': 26, '\u08cd': 26, '\u08ce': 26, '\u08cf': 25, '\u08d3': 25, '\u08f3': 26,
  '\u0651': 27, '\u064b': 28, '\u08f0': 28, '\u064c': 29, '\u08f1': 29, '\u064d': 30, '\u08f2': 30, '\u064e': 31, '\u064f': 32, '\u0650': 33, '\u0652': 34, '\u0670': 35,
}));
const attached = cluster => cluster.replace(/\p{M}{2,}/gu, marks => [...marks].map((mark, i) => [mark, markOrder.get(mark) || 200, i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([mark]) => mark).join(''));
// Gives a font of pdf-lib a shape() that lays out a word and stores each letter, joined to its neighbours and with all of its dots
// and marks, as one glyph. Readers turn a word from the right around character by character. So the glyph stands for the letter
// alone, and next to it, to the left, each mark has an unseen glyph without a width. But pdf.js adds a mark at the beginning of
// a piece of text to the piece before it, and leaves out joiners on their own. In these places the glyph of the letter stands
// for all of them, from left to right.
function letterByLetter(part) {
  const { embedder } = part.font, { font: kit } = embedder, unit = 1 / kit.unitsPerEm, known = new Map();
  // fontkit unpacks a table of a WOFF file again for every glyph.
  const { _getTableStream } = kit, unpacked = new Map();
  kit._getTableStream = tag => {
    if (!unpacked.has(tag)) unpacked.set(tag, _getTableStream.call(kit, tag));
    const stream = unpacked.get(tag);
    return stream && stream !== kit.stream ? new stream.constructor(stream.buffer) : _getTableStream.call(kit, tag);
  };
  // fontkit keeps one object for each glyph, with the characters of its first use.
  const { getGlyph } = kit;
  kit.getGlyph = (id, codePoints = []) => Object.create(getGlyph.call(kit, id), { codePoints: { value: codePoints } });
  // Some rules are for a part of the marks and pass over the others, which fontkit does not know. And where the font has no
  // place for a mark on a letter, fontkit stops with an error, although the next rule may have one.
  kit.layout(' ');
  const { GSUBProcessor, GPOSProcessor } = kit._layoutEngine.engine;
  for (const [processor, table] of [[GSUBProcessor, kit.GSUB], [GPOSProcessor, kit.GPOS]]) {
    const { applyLookup } = processor, marksOf = new Map();
    for (const { flags, markFilteringSet, subTables } of table.lookupList.toArray()) {
      if (flags.flags.useMarkFilteringSet) for (const rule of subTables) marksOf.set(rule, kit.GDEF.markGlyphSetsDef.coverage[markFilteringSet]);
    }
    processor.applyLookup = function (type, rule) {
      const only = marksOf.get(rule), signs = this.glyphIterator;
      if (only) signs.shouldIgnore = glyph => glyph.isMark && this.coverageIndex(only, glyph.id) < 0;
      try { return applyLookup.call(this, type, rule); } catch { return false; } finally { delete signs.shouldIgnore; }
    };
  }
  part.right = true;
  part.shape = (text, right) => {
    const letters = [...clusters(text)], { glyphs, positions } = kit.layout(letters.map(attached).join(''), { kern: false }, undefined, undefined, right ? 'rtl' : 'ltr'), order = glyphs.map((_, i) => (right ? glyphs.length - 1 - i : i));
    let at = 0;
    const from = positions.map(({ xAdvance }) => (at += xAdvance) - xAdvance), groups = [];
    // The glyphs of each letter. A ligature belongs to several letters.
    let read = 0, end = 0;
    for (const i of order) {
      const count = glyphs[i].codePoints.length;
      if (count && read >= end) {
        const group = { glyphs: [], text: '' };
        while (end <= read && letters.length) { const letter = letters.shift(); group.text += letter; end += codes(letter).length; }
        groups.push(group);
      }
      read += count;
      while (end < read && letters.length) { const letter = letters.shift(); groups.at(-1).text += letter; end += codes(letter).length; }
      groups.at(-1).glyphs.push(i);
    }
    let hex = '';
    for (const [i, { glyphs: own, text }] of (right ? groups.reverse() : groups).entries()) {
      if (/^[\u200c\u200d]+$/.test(text)) continue;
      const left = Math.min(...own.map(i => from[i])), advance = own.reduce((sum, i) => sum + positions[i].xAdvance, 0);
      const outlines = own.map(i => [glyphs[i], from[i] - left + positions[i].xOffset, positions[i].yOffset]), said = text.replace(/^\u200d+(?=.)|(?<=.)\u200d+$/gu, '');
      const letters = right ? [...said].reverse() : [...said], whole = !right || !i || /[\u200c\u200d]/.test(said);
      const stands = whole ? letters.join('') : letters.pop(), key = outlines.map(([glyph, x, y]) => `${glyph.id},${x},${y}`).join(' ') + ' ' + advance + stands;
      if (!whole) for (const char of letters) {
        if (!known.has(char)) known.set(char, addGlyph(embedder, { path: { commands: [] }, advance: 0 }, 0, char));
        hex += known.get(char);
      }
      if (!known.has(key)) {
        const commands = outlines.flatMap(([glyph, x, y]) => glyph.path.commands.map(({ command, args }) => ({ command, args: args.map((value, i) => value + (i % 2 ? y : x)) })));
        const xs = commands.flatMap(({ args }) => args.filter((_, i) => i % 2 === 0)), ys = commands.flatMap(({ args }) => args.filter((_, i) => i % 2));
        const path = { commands, bbox: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) } };
        known.set(key, addGlyph(embedder, { path, advance }, advance, stands));
      }
      hex += known.get(key);
    }
    return { part, hex, text, width: at * unit };
  };
}
// Adds a glyph to a font of pdf-lib that stands for the characters `said`, and returns its code. `glyph` is the number of one in
// the font file, or an outline of its own.
function addGlyph(embedder, glyph, advanceWidth, said) {
  const id = embedder.subset.glyphs.push(glyph) - 1, key = `own ${id}`;
  embedder.glyphs[id - 1] = { id: key, advanceWidth, codePoints: codes(said) };
  embedder.glyphIdMap.set(key, id);
  embedder.glyphCache.invalidate();
  return id.toString(16).toUpperCase().padStart(4, '0');
}

// fontkit lays out Devanagari with one generator that was compiled for a global called regeneratorRuntime, and does not ship it.
const generatorRuntime = {
  mark: body => body,
  wrap(body) {
    const context = { prev: 0, next: 0, done: false, stop() { this.done = true; } };
    const next = () => { const value = context.done ? undefined : body(context); return { value, done: context.done }; };
    return { next, [Symbol.iterator]() { return this; } };
  },
};
// A TrueType outline: header, contour ends, no instructions, then flags and positions, all of them written out in full.
function encodeOutline({ commands, bbox }) {
  const points = [], ends = [];
  const middle = (a, b, c) => a[0] + c[0] === 2 * b[0] && a[1] + c[1] === 2 * b[1];
  for (const [i, { command, args }] of commands.entries()) {
    if (command === 'closePath') { ends.push(points.length - 1); continue; }
    if (command !== 'quadraticCurveTo') { points.push([...args, 1]); continue; }
    points.push([args[0], args[1], 0]);
    // A point halfway between two control points is implied and is often not a whole number.
    const next = commands[i + 1];
    if (next?.command !== 'quadraticCurveTo' || !middle(args, args.slice(2), next.args)) points.push([args[2], args[3], 1]);
  }
  const words = [ends.length, bbox.minX, bbox.minY, bbox.maxX, bbox.maxY, ...ends, 0];
  const size = words.length * 2 + points.length * 5, view = new DataView(new ArrayBuffer(size + (4 - size % 4) % 4));
  let at = 0;
  for (const word of words) { view.setInt16(at, Math.round(word)); at += 2; }
  for (const [, , onCurve] of points) view.setUint8(at++, onCurve);
  for (const axis of [0, 1]) {
    let last = 0;
    for (const point of points) { const value = Math.round(point[axis]); view.setInt16(at, value - last); last = value; at += 2; }
  }
  return new Uint8Array(view.buffer);
}
// fontkit copies glyphs from the file as they are, which works for TTF and WOFF. WOFF2 stores them packed, so write the outlines.
function addOutline(id) {
  const { path, advanceWidth } = this.font.getGlyph(id);
  return writeOutline(this, path, advanceWidth);
}
function writeOutline(subset, path, advance) {
  const empty = subset.empty ??= subset.font._getTableStream('glyf').readBuffer(0), bytes = path.commands.length ? empty.constructor.from(encodeOutline(path)) : empty;
  subset.glyf.push(bytes);
  subset.loca.offsets.push(subset.offset);
  subset.hmtx.metrics.push({ advance, bearing: path.commands.length ? Math.round(path.bbox.minX) : 0 });
  subset.offset += bytes.length;
  return subset.glyf.length - 1;
}
// The colour of pdf-lib as three bytes
const inkOf = color => {
  if (!color) return [0, 0, 0];
  const { red, green, blue, gray, cyan, magenta, yellow, key } = color;
  return (gray !== undefined ? [gray, gray, gray] : cyan !== undefined ? [cyan, magenta, yellow].map(value => (1 - value) * (1 - key)) : [red, green, blue]).map(value => Math.round(value * 255));
};
// `load(face, subset)` returns the bytes of a font file; tests outside the browser pass their own.
export async function pdfText(document, { regular, bold, mono, page, pageBold, load = loadFont } = {}) {
  const [lib, { default: fontkit }] = await Promise.all([import('pdf-lib'), import('@pdf-lib/fontkit')]);
  globalThis.regeneratorRuntime ??= generatorRuntime;
  document.registerFontkit(fontkit);
  const parts = new Map();
  const embedder = name => lib.StandardFontEmbedder.for(name).encoding.supportedCodePoints;
  const lists = {}, fonts = {}, stored = new Map();
  const shared = {
    lib, document, missing: new Set(), names: new WeakMap(), drawings: new Map(), pictures: false,
    // The picture of drawn letters in this colour, sharp enough for this size: { ref, left, bottom, width, height } for size 1
    picture(drawn, size, color) {
      // 300 dots per inch or more
      const sharp = 96 * 2 ** Math.min(4, Math.max(0, Math.ceil(Math.log2(size * 300 / 72 / 96)))), ink = inkOf(color), key = [drawn.key, sharp, ink].join();
      if (!stored.has(key)) {
        const picture = drawn.paint(sharp, ink), { context } = document;
        const image = (space, data, more = {}) => context.register(context.flateStream(data, { Type: 'XObject', Subtype: 'Image', Width: picture.pixels[0], Height: picture.pixels[1], ColorSpace: space, BitsPerComponent: 8, ...more }));
        stored.set(key, picture && { ...picture, ref: image('DeviceRGB', picture.colors, { SMask: image('DeviceGray', picture.alpha) }) });
      }
      return stored.get(key);
    },
    order: {
      regular: Object.keys(files.regular).map(subset => ['regular', subset]),
      bold: Object.keys(files.bold).map(subset => ['bold', subset]),
      // Liberation Sans alone, whose letters are as wide as those of Helvetica and Arial.
      page: [['regular', 'liberation', true]],
      pageBold: [['bold', 'liberation', true]],
      mono: [...Object.keys(files.mono).map(subset => ['mono', subset]), ...Object.keys(files.regular).map(subset => ['regular', subset])],
    },
    symbols: name => lists[name] ??= embedder(name),
    bytes: (set, subset) => fonts[set + subset] ??= Promise.resolve(load(set, subset)),
    async part(set, subset = '') {
      const key = set + subset;
      if (parts.has(key)) return parts.get(key);
      let part;
      if (!subset) {
        const font = await document.embedFont(lib.StandardFonts[set]);
        const list = new Set(shared.symbols(set)), used = new Map();
        part = {
          key, font, has: code => list.has(code),
          glyph(char) {
            const hex = font.encodeText(char).asString();
            used.set(hex, char);
            return { part, hex, width: font.widthOfTextAtSize(char, 1) };
          },
        };
        // pdf-lib writes these fonts without saying which character each code stands for, and readers then copy other letters.
        const { embedder } = font, write = embedder.embedIntoContext;
        embedder.embedIntoContext = (context, ref) => {
          const written = write.call(embedder, context, ref);
          const table = [...used].map(([hex, char]) => `<${hex}> <${utf16(char).slice(4)}>`);
          context.lookup(written).set(lib.PDFName.of('ToUnicode'), context.register(context.flateStream(`/CIDInit /ProcSet findresource begin 12 dict begin begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def
1 begincodespacerange <00> <FF> endcodespacerange
${Array.from({ length: Math.ceil(table.length / 100) }, (_, i) => table.slice(i * 100, i * 100 + 100)).map(rows => `${rows.length} beginbfchar\n${rows.join('\n')}\nendbfchar`).join('\n')}
endcmap CMapName currentdict /CMap defineresource pop end end`)));
          return written;
        };
        part.shape = part.glyph;
      } else {
        const font = await document.embedFont(await shared.bytes(set, subset), { subset: true, features: { liga: false, calt: false, kern: false, ccmp: false } });
        const kit = font.embedder.font, unit = 1 / kit.unitsPerEm, list = new Set(kit.characterSet);
        // A glyph is the number of one in the file, or an outline from addGlyph().
        const { subset: written } = font.embedder, add = set === 'mono' ? addOutline : written._addGlyph;
        written._addGlyph = function (glyph) { return typeof glyph === 'number' ? add.call(this, glyph) : writeOutline(this, glyph.path, glyph.advance); };
        // A glyph first met as a part of another one, like the e in é, does not know its own character.
        const both = new Map(), unseen = new Map();
        const named = text => { for (const code of codes(text)) { const glyph = kit.glyphForCodePoint(code); if (!glyph.codePoints.length) glyph.codePoints = [code]; } };
        part = {
          key, font, joins: subset === 'devanagari', has: code => list.has(code),
          // `said` is what a reader copies instead of the character.
          glyph(char, said) {
            named(char);
            const width = font.widthOfTextAtSize(char, 1);
            if (said && !both.has(said)) both.set(said, addGlyph(font.embedder, kit.glyphForCodePoint(char.codePointAt(0)).id, kit.glyphForCodePoint(char.codePointAt(0)).advanceWidth, said));
            return { part, hex: said ? both.get(said) : font.encodeText(char).asString(), width };
          },
          // A letter that nobody sees, for the text behind a picture
          unseen(said) {
            if (!unseen.has(said)) { const advance = kit.unitsPerEm * UNSEEN; unseen.set(said, addGlyph(font.embedder, { path: { commands: [] }, advance }, advance, said)); }
            return unseen.get(said);
          },
          shape(text) {
            named(text);
            let glyphs, positions, hex;
            try {
              ({ glyphs, positions } = kit.layout(text, font.embedder.fontFeatures));
              hex = font.encodeText(text).asString();
            } catch {
              // fontkit fails when a font has no place for this mark on this letter. Then marks are centred over the letter.
              glyphs = codes(text).map(code => kit.glyphForCodePoint(code));
              positions = glyphs.map((glyph, i) => ({ xAdvance: /\p{M}/u.test(String.fromCodePoint(codes(text)[i])) ? 0 : glyph.advanceWidth, xOffset: 0, yOffset: 0 }));
              hex = Array.from(text, char => font.encodeText(char).asString()).join('');
            }
            let letter = 0;
            return {
              part, text, width: positions.reduce((sum, place) => sum + place.xAdvance, 0) * unit,
              glyphs: glyphs.map((glyph, i) => {
                const { xAdvance, xOffset, yOffset } = positions[i];
                // A mark that is not attached would land on the next letter.
                const loose = i && !xOffset && !xAdvance && glyph.bbox.minX >= 0;
                const shift = loose ? -(letter + glyph.bbox.minX + glyph.bbox.maxX) / 2 : xOffset;
                if (xAdvance) letter = xAdvance;
                return { hex: hex.slice(i * 4, i * 4 + 4), up: yOffset * unit, before: shift * unit, after: (xAdvance - shift - glyph.advanceWidth) * unit };
              }),
            };
          },
        };
        if (subset === 'hebrew' || subset === 'arabic') letterByLetter(part);
      }
      parts.set(key, part);
      return part;
    },
  };
  const type = { regular: new Face(shared, 'regular'), bold: new Face(shared, 'bold'), mono: new Face(shared, 'mono'), page: new Face(shared, 'page'), pageBold: new Face(shared, 'pageBold') };
  const named = Object.entries({ regular, bold, mono, page, pageBold }).filter(([, texts]) => texts);
  for (const [name, texts] of named) type[name].fetch(texts);
  for (const [name, texts] of named) await type[name].use(texts);
  return {
    ...type,
    // Characters met so far that no installed font has.
    get missing() { return [...shared.missing]; },
    // Whether some of the text is stored as pictures
    get pictures() { return shared.pictures; },
    note: () => [missingNote([...shared.missing]), shared.pictures && PICTURES_NOTE].filter(Boolean).join(' '),
  };
}
export const PICTURES_NOTE = 'Characters that the bundled fonts do not have are in the file as pictures.';
export function nameCharacters(characters, limit = 8) {
  const names = characters.slice(0, limit).map(char => {
    const list = codes(char).filter(code => code !== 0xfe0f).map(code => 'U+' + code.toString(16).toUpperCase().padStart(4, '0'));
    return (/\p{Cs}|\p{Co}|\p{Cn}/u.test(char) ? '' : char + ' ') + (/\p{Cs}|\p{Co}|\p{Cn}/u.test(char) ? list.join(' ') : `(${list.join(' ')})`);
  });
  return names.join(', ') + (characters.length > limit ? ` and ${characters.length - limit} more` : '');
}
export const missingNote = characters => !characters.length ? '' : `The PDF shows ? instead of ${characters.length === 1 ? 'a character' : 'characters'} that the installed fonts do not have: ${nameCharacters(characters)}.`;
