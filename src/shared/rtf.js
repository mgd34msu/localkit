// Reads RTF files by the rules of the published format, version 1.9.1, as Word, LibreOffice, WordPad and TextEdit write them.
//
//   const { blocks, pictures, comments, deleted, hidden, struck, links, unread } = readRtf(bytes);   // blocks as in text-blocks.js
//   const { blocks, lost } = readRtf(bytes, textStyles());   // their texts are marked, see text-styles.js
//
// Text is stored as bytes in the character set of the current font, as \uN codes with a replacement for old programs, or as
// words such as \rquote. Footnotes become [1] in the text and are listed at the end. Text boxes follow their paragraph.
// `unread` lists character sets that cannot be read, `struck` counts pieces of struck-out text, `links` those links to
// other files that have no address in a PDF, and `lost` the links to places that the document does not have. No page access.
import { hasRight, toward } from './bidi.js';
import { bytesToBinary, isUtf8 } from './decode.js';
import { pieceReader } from './pieces.js';
import { bulletChar, cellText, connectLinks, endPlaces, symbolChar, symbolFont, trimmed } from './text-blocks.js';
import { linkTarget } from './text-styles.js';

export const isRtf = bytes => /^(?:\xef\xbb\xbf)?\s*\{\s*\\rtf/.test(bytesToBinary(bytes.subarray(0, 200)));

// Code pages of Windows by the number that \fcharset gives for a font. 0 is Western European in every file.
const charsets = {
  0: 1252, 77: 10000, 78: 932, 79: 949, 80: 936, 81: 950, 83: 10005, 84: 10004, 85: 10006, 86: 10081, 87: 10021, 88: 10029, 89: 10007, 128: 932, 129: 949, 130: 1361, 134: 936, 136: 950,
  161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256, 179: 1256, 180: 1256, 181: 1255, 186: 1257, 204: 1251, 222: 874, 238: 1250, 254: 437, 255: 850,
};
const encodings = {
  708: 'iso-8859-6', 866: 'ibm866', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 10000: 'macintosh', 10001: 'shift_jis', 10002: 'big5', 10003: 'euc-kr', 10007: 'x-mac-cyrillic', 10008: 'gbk',
  20866: 'koi8-r', 20932: 'euc-jp', 20936: 'gbk', 21866: 'koi8-u', 51932: 'euc-jp', 51936: 'gbk', 51949: 'euc-kr', 54936: 'gb18030', 65001: 'utf-8',
};
// Characters 80 to ff of the code pages that browsers do not know.
const drawn = '░▒▓│┤';
const dos = {
  437: `ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»${drawn}╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0`,
  850: `ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»${drawn}ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0`,
};
// The first byte of a character that takes two.
const leads = (page, byte) => (page === 932 || page === 10001 ? (byte >= 0x81 && byte <= 0x9f) || (byte >= 0xe0 && byte <= 0xfc) : /^(?:shift|gb|euc|big)/.test(encodings[page]) && byte >= 0x81 && byte <= 0xfe);

const characters = {
  tab: '\t', line: '\n', lbr: '\n', emdash: '—', endash: '–', emspace: '\u2003', enspace: '\u2002', qmspace: '\u2005', bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”',
  zwj: '\u200d', zwnj: '\u200c', ltrmark: '\u200e', rtlmark: '\u200f',
};
const signs = { '\\': '\\', '{': '{', '}': '}', '~': '\u00a0', _: '\u2011', '-': '\u00ad' };
// Groups that hold settings, or text that belongs somewhere else than in the document. Groups that start with \* are left
// out as well, unless they are read below.
const skipped = new Set(`aftncn aftnsep aftnsepc annotation atnauthor atndate atnicn atnid atnparent atnref atntime atrfend atrfstart background bkmkend blipuid colorschememapping
  colortbl comment datafield datastore docvar falt filetbl fname fontemb fontfile footer footerf footerl footerr formfield ftncn ftnsep ftnsepc generator header headerf headerl headerr info
  latentstyles levelnumbers leveltext list listlevel listname listoverride listoverridetable listpicture liststylename listtable mathPr mmathPr mmathPict nextfile nonesttables nonshppict objalias
  objclass objdata objname objsect objtime oldcprops oldpprops oldsprops oldtprops panose passwordhash pgdsctbl picprop pn pnseclvl pntxta pntxtb private protusertbl revtbl rsidtbl rxe
  shprslt sn sp stylesheet sv tc template themedata txe userprops wgrffmtfilter windowcaption writereservation writereservhash xe xmlnstbl xmlopen xmlclose xmlattrname xmlattrvalue`.split(/\s+/));
const read = new Set('bkmkstart cs do dptxbxtext fldinst footnote moMath moMathPara nesttableprops shpinst shppict ud'.split(' '));

// The words for an underline: one line, two lines, a line below words only, dashes, waves and so on
const underlines = 'ul uld uldash uldashd uldashdd uldb ulhwave ulldash ulth ulthd ulthdash ulthdashd ulthdashdd ulthldash ululdbwave ulw ulwave'.split(' ');
// The settings of a run of letters. Styles do not count: programs repeat at the letters what their style says, and where
// they do not, Word and LibreOffice show the letters without it.
const unformatted = { bold: false, italic: false, rightBold: false, rightItalic: false, struck: false, twice: false, underline: false, rise: '', link: '', leading: null };
const quotedPart = closed => closed(String.raw`"((?:[^"\\]|\\[^])*)`, '"');
const fieldParts = pieceReader(closed => String.raw`\\([lotmnhs])(?:\s*${quotedPart(closed)}|\s+([^\s"\\]+))?|${quotedPart(closed)}|([^\s"\\]+)`, 'i');
// What the code of a link leads to: HYPERLINK "address" \l "place" \o "tip"
function linkOf(code) {
  const parts = /^\s*HYPERLINK\b([^]*)/i.exec(code);
  if (!parts) return null;
  let address = '', place = '';
  for (const [, option, first, second, own, bare] of fieldParts.all(parts[1])) {
    if (!option) address ||= own ?? bare; else if (option.toLowerCase() === 'l') place = first ?? second ?? '';
  }
  const full = (address + (place && '#' + place)).replace(/\\([^])/g, '$1');
  return { full, target: linkTarget(full) };
}

export function readRtf(bytes, marks) {
  const source = bytesToBinary(bytes);
  // Bytes above 127 that are not written as \'xx belong to the character set too, but some programs write UTF-8.
  const plainPage = /[\x80-\xff]/.test(source) && isUtf8(bytes) ? 65001 : 0;
  const fonts = new Map(), styles = new Map(), decoders = new Map(), unread = new Set(), notes = [];
  const targets = [];
  const counts = { pictures: 0, comments: 0, deleted: 0, hidden: 0, struck: 0, links: 0 };
  let page = 1252, usualFont = 0, font, waiting = 0;
  // What a run of text belongs to: the document, a footnote or a text box.
  // `looks` holds the places in its text where another formatting begins, `ids` the names of the places that links lead to.
  const newContext = () => ({ blocks: [], text: '', looks: [], ids: [], marker: '', boxes: [], levels: [], table: [], tableIds: [], edges: [] });
  const main = newContext();
  let state = { uc: 1, font: 0, sink: 'text', context: main, ...unformatted };
  const stack = [];

  // ---- Styles ----
  // Programs can leave out at a paragraph what its style says already. `s` and `cs` are the styles of paragraphs and letters,
  // `sheet` is the style whose definition is being read.
  const define = (kind, number = 0) => { state.kind = kind; styles.set(kind + number, state.sheet = {}); settled.clear(); };
  // What a style says, or the nearest style it is based on that says it.
  const settled = new Map();
  const fromStyle = (name, what) => {
    const key = what + name;
    if (!settled.has(key)) {
      const seen = new Set();
      let style = styles.get(name);
      while (style && style[what] === undefined && !seen.has(style)) { seen.add(style); style = styles.get(style.base); }
      settled.set(key, style?.[what]);
    }
    return settled.get(key);
  };
  // Paragraphs without a style have style 0.
  const ofParagraph = what => fromStyle('s' + (state.style ?? 0), what);
  const isHidden = () => state.hidden ?? fromStyle('cs' + state.letters, 'hidden') ?? ofParagraph('hidden') ?? false;

  // ---- Formatting ----
  const known = new Map();
  const lookOf = ({ bold, italic, rightBold, rightItalic, fromRight, struck, twice, underline, rise, dropped, link }) => {
    // Word names the bold and italic of Arabic and Hebrew letters on their own.
    const look = { bold: bold || (fromRight && rightBold), italic: italic || (fromRight && rightItalic), strike: struck || twice, underline, rise: dropped ? '' : rise, link };
    const key = JSON.stringify(look);
    if (!known.has(key)) known.set(key, look);
    return known.get(key);
  };
  const marked = ({ text, looks }) => (!marks ? text : looks.map(({ at, look }, i) => marks.mark(text.slice(at, looks[i + 1]?.at), look)).join(''));

  // ---- Characters ----
  let held = [], heldPage = 0, half = false;
  const decode = (list, codePage) => {
    if (dos[codePage]) return Array.from(list, byte => (byte < 128 ? String.fromCharCode(byte) : dos[codePage][byte - 128])).join('');
    if (!decoders.has(codePage)) {
      let decoder;
      try { decoder = new TextDecoder(encodings[codePage] || 'windows-' + codePage); } catch { unread.add(codePage); decoder = new TextDecoder('windows-1252'); }
      decoders.set(codePage, decoder);
    }
    return decoders.get(codePage).decode(Uint8Array.from(list));
  };
  const put = text => {
    if (state.skip) return;
    const { context, sink } = state;
    if (sink === 'none') return;
    if (sink === 'font') { if (font) font.name += text; return; }
    if (sink === 'marker') { context.marker += text; return; }
    if (sink === 'place') { context.ids[context.ids.length - 1] += text; return; }
    if (sink === 'field') { state.field.code += text; if (text.trim()) state.field.font ??= state.font; return; }
    for (let field = state.field; field; field = field.outer) field.shown = true;
    if (state.deleted) { counts.deleted++; return; }
    if (isHidden()) { if (text.trim()) counts.hidden++; return; }
    if ((state.struck || state.twice) && text.trim()) counts.struck++;
    // A link counts once, with its first letters.
    if (state.leading?.full && text.trim()) {
      const { full, target } = state.leading;
      state.leading.full = '';
      if (target.startsWith('#')) targets.push(target.slice(1)); else if (!target && !full.startsWith('#')) counts.links++;
    }
    if (marks) { const look = lookOf(state); if (context.looks.at(-1)?.look !== look) context.looks.push({ at: context.text.length, look }); }
    context.text += text;
  };
  const flush = () => {
    if (!held.length) return;
    const text = decode(held, heldPage);
    held = []; half = false;
    put(text);
  };
  const emit = text => { flush(); put(text); };
  const currentFont = () => fonts.get(state.font);
  const kindOf = known => (known ? known.kind ??= symbolFont(known.name) : '');
  const symbol = code => {
    const known = currentFont();
    if (state.sink === 'marker') emit(bulletChar(String.fromCharCode(0xf000 + code), kindOf(known) && known.name));
    else emit(symbolChar(kindOf(known) || 'symbol', code) || '\ufffd');
  };
  // Whether the letters of the current font are pictures. LibreOffice can name a text font for a bullet of Wingdings.
  const pictorial = () => !['font', 'field', 'place'].includes(state.sink) && Boolean(kindOf(currentFont()) || (state.sink === 'marker' && currentFont()?.charset === 2));
  const byte = (value, plain = false) => {
    if (state.skip) return;
    const known = currentFont();
    if (pictorial()) { symbol(value); return; }
    // The names of fonts are in their own character set.
    const own = state.sink === 'font' ? font : known;
    const codePage = plain && plainPage ? plainPage : own?.page || charsets[own?.charset] || page;
    if (codePage !== heldPage) { flush(); heldPage = codePage; }
    half = !half && leads(codePage, value);
    held.push(value);
  };
  const run = text => {
    if (waiting) { const gone = Math.min(waiting, text.length); waiting -= gone; text = text.slice(gone); }
    if (!text || state.skip) return;
    text = text.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
    if (pictorial()) { for (const char of text) symbol(char.charCodeAt(0)); return; }
    if (!half && !/[\x80-\xff]/.test(text)) { emit(text); return; }
    for (const [part] of text.matchAll(/[\0-\x7f]+|[\x80-\xff]/g)) {
      if (part >= '\x80') { byte(part.charCodeAt(0), true); continue; }
      let rest = part;
      // The second byte of a character can look like a letter.
      if (half) { held.push(part.charCodeAt(0)); half = false; rest = part.slice(1); }
      if (rest) emit(rest);
    }
  };

  // ---- Paragraphs and tables ----
  const tableLevel = () => (state.nested > 1 ? state.nested : state.inTable || state.nested ? 1 : 0);
  const levelOf = (context, level) => (context.levels[level] ??= { parts: [], cells: [] });
  // Takes the current paragraph out of its context.
  const takeParagraph = () => {
    flush();
    const { context } = state;
    const text = trimmed(marked(context)).trimEnd(), marker = context.marker.replace(/\s+/g, ' ').trim(), { boxes, ids } = context;
    Object.assign(context, { text: '', looks: [], marker: '', boxes: [] });
    if (!text.trim() && !boxes.length) return boxes;
    context.ids = [];
    if (!text.trim()) { if (ids.length) boxes[0].ids = [...ids, ...(boxes[0].ids || [])]; return boxes; }
    const heading = (state.outline ?? ofParagraph('outline') ?? -1) + 1, indent = Math.max(0, (state.left || 0) / 20);
    if (marks && heading > 0 && heading < 10) ids.push({ kind: 'outline', name: text, level: heading });
    return [{
      text, ...(heading > 0 && heading < 10 ? { heading } : {}), ...(marker ? { marker } : {}),
      ...(state.right && hasRight(text) ? { direction: 'rtl' } : {}),
      ...(marker && !(heading > 0) ? { level: Math.min(8, state.depth || 0) } : {}), ...(indent ? { indent } : {}), ...(ids.length ? { ids } : {}),
    }, ...boxes];
  };
  const endCell = level => {
    const { context } = state, own = levelOf(context, level);
    own.parts.push(...takeParagraph());
    context.tableIds.push(...own.parts.flatMap(({ ids = [] }) => ids));
    own.cells.push(cellText(marks ? own.parts.map(part => (part.direction ? { ...part, text: toward(part.text, 'right') } : part)) : own.parts));
    own.parts = [];
  };
  const endRow = () => {
    const { context } = state, own = levelOf(context, 1);
    if (context.text.trim() || own.parts.length) endCell(1);
    if (own.cells.length) context.table.push({ cells: own.cells, edges: context.edges, right: context.right });
    own.cells = [];
  };
  const endTable = () => {
    const { context } = state, own = levelOf(context, 1);
    if (own.cells.length || own.parts.length) endRow();
    if (!context.table.length) return;
    // Cells end at certain distances from the left. A cell that ends where another row has its third cell covers three columns.
    const ends = [];
    for (const right of context.table.flatMap(({ edges }) => edges.map(edge => edge.right)).sort((a, b) => a - b)) if (!(right - ends.at(-1) < 60)) ends.push(right);
    const rows = context.table.map(({ cells, edges }) => {
      const out = [];
      let from = 0;
      cells.forEach((text, i) => {
        const edge = edges.length >= cells.length ? edges[i] : null;
        const to = edge ? ends.findLastIndex(end => end <= edge.right) + 1 : 0, span = Math.max(1, to - from);
        from += span;
        if (edge?.merged && out.length && !text) out.at(-1).span += span; else out.push({ text, span });
      });
      return out;
    }).filter(cells => cells.some(({ text }) => text));
    const ids = context.tableIds, right = context.table[0].right && hasRight(rows.flat().map(({ text }) => text).join(' '));
    Object.assign(context, { table: [], tableIds: [] });
    if (rows.length) context.blocks.push({ rows, ...(right ? { direction: 'rtl' } : {}), ...(ids.length ? { ids } : {}) });
  };
  const endParagraph = () => {
    const { context } = state, level = tableLevel();
    if (level) { levelOf(context, level).parts.push(...takeParagraph()); return; }
    const found = takeParagraph();
    if (!found.length && !context.table.length) return;
    endTable();
    context.blocks.push(...found);
  };
  const open = kind => {
    if (state.skip) return;
    if (state.deleted) { state.skip = true; return; }
    // A footnote or text box in hidden text is hidden too, even if its own text has other settings.
    if (isHidden()) { counts.hidden++; state.skip = true; return; }
    if (kind === 'note') { notes.push([]); emit(`[${notes.length}]`); }
    flush();
    Object.assign(state, { context: newContext(), opened: kind, note: notes.length - 1, sink: 'text', field: null, inTable: false, nested: 0, depth: 0, left: 0, right: false, style: undefined, outline: undefined, letters: undefined, hidden: undefined, dropped: false, ...unformatted });
  };
  const closeGroup = () => {
    flush();
    waiting = 0;
    const outer = stack.pop(), { context, field } = state;
    if (!outer) return;
    if (context !== outer.context) {
      Object.assign(state, { inTable: false, nested: 0 });
      endParagraph(); endTable();
      outer.context.ids.push(...endPlaces(context.blocks, context.ids));
      if (state.opened === 'note') notes[state.note] = context.blocks; else outer.context.boxes.push(...context.blocks);
    }
    state = outer;
    if (field && field !== outer.field && !field.shown) put(unstored(field));
  };

  // ---- Control words ----
  const row = () => { if (!state.properties) endRow(); };
  const words = {
    ansi: () => { page = 1252; }, mac: () => { page = 10000; }, pc: () => { page = 437; }, pca: () => { page = 850; }, ansicpg: value => { if (value > 0) page = value; },
    deff: value => { usualFont = state.font = value || 0; },
    uc: value => { state.uc = Math.max(0, value ?? 1); },
    f(value) {
      if (state.sink !== 'font') { state.font = value; return; }
      fonts.set(value, font = { name: '' });
    },
    fcharset: value => { if (font && state.sink === 'font') font.charset = value; }, cpg: value => { if (font && state.sink === 'font') font.page = value; },
    plain: () => Object.assign(state, { font: usualFont, letters: undefined, hidden: undefined, deleted: false, ...unformatted, link: state.link, leading: state.leading }),
    v: value => { (state.sheet || state).hidden = value !== 0; }, deleted: value => { state.deleted = value !== 0; }, mvf: value => { state.deleted = value !== 0; },
    pard: () => Object.assign(state, { inTable: false, nested: 0, depth: 0, left: 0, style: undefined, outline: undefined, dropped: false, right: false }),
    rtlpar: () => { state.right = true; }, ltrpar: () => { state.right = false; },
    b: value => { state.bold = value !== 0; }, ab: value => { state.rightBold = value !== 0; }, i: value => { state.italic = value !== 0; }, ai: value => { state.rightItalic = value !== 0; },
    rtlch: () => { state.fromRight = true; }, ltrch: () => { state.fromRight = false; },
    strike: value => { state.struck = value !== 0; }, striked: value => { state.twice = value !== 0; },
    ...Object.fromEntries(underlines.map(name => [name, value => { state.underline = value !== 0; }])), ulnone: () => { state.underline = false; },
    super: value => { state.rise = value === 0 ? '' : 'super'; }, sub: value => { state.rise = value === 0 ? '' : 'sub'; }, nosupersub: () => { state.rise = ''; },
    // Without a number both mean 3 points. LibreOffice writes raised and lowered letters in this way. An initial that covers
    // several lines is lowered too, but it is no small letter.
    up: value => { state.rise = value === 0 ? '' : 'super'; }, dn: value => { state.rise = value === 0 ? '' : 'sub'; }, dropcapli: () => { state.dropped = true; },
    s(value) { if (state.sheet) define('s', value); else state.style = value; }, cs(value) { if (state.sheet) define('cs', value); else state.letters = value; },
    sbasedon: value => { if (state.sheet) state.sheet.base = state.kind + value; },
    outlinelevel: value => { (state.sheet || state).outline = value; },
    ilvl: value => { state.depth = value; }, li: value => { state.left = value; },
    intbl: () => { state.inTable = true; }, itap: value => { state.nested = value; },
    par: endParagraph,
    sect: () => (tableLevel() ? emit('\n') : endParagraph()), page: () => (tableLevel() ? emit('\n') : endParagraph()), column: () => (tableLevel() ? emit('\n') : endParagraph()),
    trowd: () => { if (!state.properties) Object.assign(state.context, { edges: [], right: false }); }, rtlrow: () => { if (!state.properties) state.context.right = true; },
    clmrg: () => { state.context.merged = true; },
    cellx(value) { if (!state.properties) state.context.edges.push({ right: value, merged: state.context.merged }); state.context.merged = false; },
    cell: () => endCell(1), nestcell: () => endCell(Math.max(2, state.nested || 0)), row,
    nestrow() {
      const { context } = state, level = Math.max(2, state.nested || 0), own = levelOf(context, level);
      if (own.cells.length) levelOf(context, level - 1).parts.push({ rows: [own.cells.map(text => ({ text }))] });
      own.cells = [];
    },
    // ---- Groups ----
    fonttbl: () => { state.sink = 'font'; },
    stylesheet: () => { state.sink = 'none'; define('s'); },
    listtext: () => { state.context.marker = ''; state.sink = 'marker'; }, pntext: () => { state.context.marker = ''; state.sink = 'marker'; },
    field: () => { state.field = { code: '', outer: state.field }; }, fldinst: () => { if (state.field) state.sink = 'field'; else state.skip = true; },
    fldrslt() {
      const link = state.field && linkOf(state.field.code);
      if (link) Object.assign(state, { link: link.target, leading: link });
    },
    bkmkstart: () => { if (marks) { state.context.ids.push(''); state.sink = 'place'; } else state.skip = true; },
    footnote: () => open('note'), shptxt: () => open('box'), dptxbxtext: () => open('box'),
    nesttableprops: () => { state.properties = true; },
    // The same text twice, the second time with all its characters. `whole` tells the group inside whether to read that text:
    // not if the group around both is left out.
    upr: () => { state.whole = !state.skip; state.skip = true; }, ud: () => { if (stack.at(-1)?.whole) state.skip = false; },
    pict() { if (!state.skip && !state.deleted) counts.pictures++; state.skip = true; },
  };
  const word = (name, value) => {
    const starred = state.starred;
    state.starred = false;
    if (name === 'u') {
      flush();
      waiting = state.uc;
      if (!state.skip && value) {
        const code = value < 0 ? value + 65536 : value;
        if (code >= 0xf000 && code < 0xf100) symbol(code - 0xf000);
        else if (code > 0 && code <= 0x10ffff) emit(code > 0xffff ? String.fromCodePoint(code) : String.fromCharCode(code));
      }
      return;
    }
    const stands = waiting > 0;
    if (stands) waiting--;
    if (Object.hasOwn(characters, name)) { if (!stands) emit(characters[name]); return; }
    flush();
    if (name === 'annotation' && !state.skip) counts.comments++;
    if (Object.hasOwn(words, name) && (!state.skip || name === 'ud' || name === 'upr')) words[name](value);
    if (starred ? !read.has(name) : name !== 'stylesheet' && (skipped.has(name) || /^m[a-zA-Z]+Pr$/.test(name))) state.skip = true;
  };

  // ---- The file ----
  const plain = /[^\\{}\r\n]+/y, control = /([a-zA-Z]+)(-?\d+)? ?/y, brace = /[\\{}]/g;
  for (let i = source.indexOf('{'); i < source.length && i >= 0;) {
    const char = source[i];
    if (char === '{') { waiting = 0; stack.push(state); state = { ...state, starred: false, opened: '', whole: false }; i++; continue; }
    if (char === '}') { closeGroup(); i++; if (!stack.length) break; continue; }
    if (char === '\r' || char === '\n') { i++; continue; }
    if (char !== '\\') {
      if (state.skip) { brace.lastIndex = i; i = brace.exec(source)?.index ?? source.length; continue; }
      plain.lastIndex = i;
      const [text] = plain.exec(source);
      run(text);
      i += text.length;
      continue;
    }
    const next = source[++i];
    if (next === "'") {
      const code = source.slice(i + 1, i + 3);
      if (!/^[\da-f]{2}$/i.test(code)) { i++; continue; }
      if (waiting) waiting--; else if (half) { held.push(parseInt(code, 16)); half = false; } else byte(parseInt(code, 16));
      i += 3;
      continue;
    }
    control.lastIndex = i;
    const found = control.exec(source);
    if (found) {
      i += found[0].length;
      const value = found[2] === undefined ? undefined : Number(found[2]);
      if (found[1] === 'bin') i += Math.max(0, value || 0); else word(found[1], value);
      continue;
    }
    i++;
    if (next === '*') state.starred = true;
    else if (next === '\r' || next === '\n') { flush(); if (!state.skip) endParagraph(); }
    else if (Object.hasOwn(signs, next ?? '')) { if (waiting) waiting--; else if (half) { held.push(next.charCodeAt(0)); half = false; } else emit(signs[next]); }
    // A control character means the word for it.
    else if (next === '\t') emit('\t');
  }
  while (stack.length) closeGroup();
  endParagraph(); endTable();
  endPlaces(main.blocks, main.ids);
  notes.forEach((blocks, i) => {
    const [first, ...rest] = blocks;
    if (first?.rows || !first) main.blocks.push({ text: `[${i + 1}]` }, ...blocks);
    else main.blocks.push({ text: `[${i + 1}] ${first.text.trim()}`, ...(first.ids ? { ids: first.ids } : {}) }, ...rest);
  });
  return { blocks: main.blocks, ...counts, ...(marks ? { lost: connectLinks(main.blocks, targets, marks) } : {}), unread: [...unread] };

  // Fields that programs compute, for which the file holds no result: signs, such as SYMBOL 252 \f "Wingdings", and readings
  // above Japanese characters, such as EQ \* jc2 \o\al(\s\up 9(かんじ),漢字).
  function unstored({ code, font }) {
    const sign = code.match(/^\s*SYMBOL\s+(0x[\da-f]+|\d+)(?![^\s\\])([^]*)/i);
    if (sign) {
      const number = Number(sign[1]), [, quoted, bare] = sign[2].match(/\\f\s*(?:"([^"]*)"|([^\s\\]+))/i) || [];
      const special = number >= 0xf000 && number < 0xf100, kind = symbolFont(quoted ?? bare ?? fonts.get(font)?.name ?? '') || (special ? 'symbol' : '');
      if (kind && (special || number < 256)) return symbolChar(kind, number & 255) || '\ufffd';
      if (number < 256) return number < 32 ? '' : decode([number], 1252);
      if (/\\j\b/i.test(sign[2]) && number < 65536) return decode([number >> 8, number & 255], 932);
      return number > 0x10ffff || (number >= 0xd800 && number < 0xe000) ? '' : String.fromCodePoint(number);
    }
    const found = code.match(/^\s*EQ\b(?=[^]*\)\s*$)[^]*?\\o\s*(?:\\a\w\s*)?\(\s*\\s\s*\\up\s*\d+\s*\(([^()]*)\)\s*[,;]([^]*)\)\s*$/i);
    return found ? `${found[2]}(${found[1]})` : '';
  }
}
