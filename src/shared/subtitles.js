// Subtitles in the picture. The media engine has no fonts of its own, so this gives it Noto Sans for
// Latin, Greek, Cyrillic and Vietnamese. Cues with other characters are drawn by the browser, which uses the
// fonts of the device, and laid over the video as pictures. subtitle-files.js converts and shifts subtitle files.
import { decodeChosen, decodeText, isUtf8, subtitleEncodings } from './decode.js';
import { letteringColors, statement } from './film-colors.js';
import { cannotLoad } from './loading.js';
import { UNSPACED } from './words.js';

const fontFiles = [
  ['latin', '400', () => import('@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff?url')],
  ['latin', '700', () => import('@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff?url')],
  ['latin-ext', '400', () => import('@fontsource/noto-sans/files/noto-sans-latin-ext-400-normal.woff?url')],
  ['latin-ext', '700', () => import('@fontsource/noto-sans/files/noto-sans-latin-ext-700-normal.woff?url')],
  ['cyrillic', '400', () => import('@fontsource/noto-sans/files/noto-sans-cyrillic-400-normal.woff?url')],
  ['cyrillic', '700', () => import('@fontsource/noto-sans/files/noto-sans-cyrillic-700-normal.woff?url')],
  ['cyrillic-ext', '400', () => import('@fontsource/noto-sans/files/noto-sans-cyrillic-ext-400-normal.woff?url')],
  ['cyrillic-ext', '700', () => import('@fontsource/noto-sans/files/noto-sans-cyrillic-ext-700-normal.woff?url')],
  ['greek', '400', () => import('@fontsource/noto-sans/files/noto-sans-greek-400-normal.woff?url')],
  ['greek', '700', () => import('@fontsource/noto-sans/files/noto-sans-greek-700-normal.woff?url')],
  ['greek-ext', '400', () => import('@fontsource/noto-sans/files/noto-sans-greek-ext-400-normal.woff?url')],
  ['greek-ext', '700', () => import('@fontsource/noto-sans/files/noto-sans-greek-ext-700-normal.woff?url')],
  ['vietnamese', '400', () => import('@fontsource/noto-sans/files/noto-sans-vietnamese-400-normal.woff?url')],
  ['vietnamese', '700', () => import('@fontsource/noto-sans/files/noto-sans-vietnamese-700-normal.woff?url')],
];
const family = 'Noto Sans';
const loadFonts = () => Promise.all(fontFiles.map(async ([subset, weight, load]) => {
  const response = await fetch(new URL((await load()).default, location.href)).catch(() => null);
  if (!response?.ok) throw new Error(cannotLoad('The subtitle font'));
  return { name: `${subset}-${weight}.woff`, subset, weight, bytes: new Uint8Array(await response.arrayBuffer()) };
}));

export { subtitleEncodings };
// Reads the text of a subtitle file, as decodeText() returns it: UTF-8, UTF-16, or else one of these encodings. The choice
// stays in the form for the next file, so a file that is UTF-8 is read as such whatever is chosen.
export const readSubtitleText = (bytes, encoding = '') => decodeText(bytes, isUtf8(bytes) ? '' : encoding);
export const subtitleText = (bytes, encoding) => readSubtitleText(bytes, encoding).text;
// The same for a chosen file, for which the user may have answered the question about its encoding.
export const readSubtitleFile = async (file, encoding) => decodeChosen(file, new Uint8Array(await file.arrayBuffer()), bytes => readSubtitleText(bytes, encoding));
const seconds = text => { const [h, m, s] = text.trim().split(':').map(Number); return h * 3600 + m * 60 + s; };
// Braces that belong to the text of an ASS cue are written \{ and \}. Two private characters stand for them while the
// style blocks in braces are taken apart. A word joiner keeps a backslash in the text apart from the letter after it.
const hideBraces = raw => raw.replace(/\\([{}])/g, (_, brace) => brace === '{' ? '\ue000' : '\ue001');
const plain = text => hideBraces(text).replace(/\{(?<!\{[^}]*?\{)[^}]*\}/g, '').replace(/\\N/g, '\n').replace(/\\n/g, ' ').replace(/\\h/g, '\u00a0')
  .replace(/\ue000/g, '{').replace(/\ue001/g, '}').replace(/([\\{])\u2060/g, '$1');
// The usual columns of ASS and of the older SSA files.
const list = names => names.split(' ');
const usualColumns = {
  ass: {
    styles: list('Name Fontname Fontsize PrimaryColour SecondaryColour OutlineColour BackColour Bold Italic Underline StrikeOut ScaleX ScaleY Spacing Angle BorderStyle Outline Shadow Alignment MarginL MarginR MarginV Encoding'),
    events: list('Layer Start End Style Name MarginL MarginR MarginV Effect Text'),
  },
  ssa: {
    styles: list('Name Fontname Fontsize PrimaryColour SecondaryColour TertiaryColour BackColour Bold Italic BorderStyle Outline Shadow Alignment MarginL MarginR MarginV AlphaLevel Encoding'),
    events: list('Marked Start End Style Name MarginL MarginR MarginV Effect Text'),
  },
};
// Only tags that the format knows count as tags. Anything else in angle brackets is text.
export const cueTags = {
  SRT: /<(\/?)([bius]|font)(?:[ \t][^<>\r\n]*)?>|\{\\[^{}]+\}|<br\s*\/?>/gi,
  VTT: /<(\/?)([biu]|c|v|lang|ruby|rt)(?:[.\s][^<>]*)?>|<(?:\d+:)?\d\d:\d\d\.\d{3}>/g,
};
// The signs that WebVTT files spell with their names or numbers.
const ENTITIES = new Map(Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', lrm: '\u200e', rlm: '\u200f' }));
export const decodeEntities = text => text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, decimal, hex, name) => {
  const code = decimal ? Number(decimal) : Number.parseInt(hex, 16);
  return name ? ENTITIES.get(name) ?? whole : code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
});
// The engine knows only some of the names and draws the others as text. This leaves those of signs that it would read as
// something else, and a line break would end the cue.
const named = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\n': ' ', '\r': ' ' };
const plainEntities = text => text.replace(/&#?\w+;/g, found => { const sign = decodeEntities(found); return named[sign] || sign; });
// The media engine drops everything in angle brackets that looks like a tag, <> too, and words in braces that look like a
// command, for which a brace at the end of a line is enough. It takes \N, \n and \h for commands, and a backslash before a
// tag for part of the command that it writes there. This marks such signs in the text of an SRT or WebVTT file as text:
// SRT has no spelling for that, so an invisible word joiner follows them.
const joiner = '\u2060', loose = { SRT: '<(?=/?(?:[\\w/]+(?: [^<>]*)?)?>)|\\{(?=\\\\| *[\\r\\n]|[cfopsy]:(?![^\\s{}<>][^{}<>]*\\}))', VTT: '<' };
// Changes the text of each cue on its own, so that a sign without its partner is not matched with one of a later cue.
const eachCue = (source, change) => source.split(/^([ \t\uFEFF]*[\d:.,]+[ \t]*-->.*)$/m).map((part, i) => i % 2 ? part : change(part)).join('');
export function engineText(source) {
  const format = /^\uFEFF?\s*WEBVTT/.test(source) ? 'VTT' : 'SRT', { source: known, flags } = cueTags[format];
  const signs = new RegExp(`${known}|${loose[format]}|[\\\\{](?=${known})`, flags);
  return eachCue(source, part => part.replace(signs, found => found.length > 1 ? found : found === '<' && format === 'VTT' ? '&lt;' : found + joiner)
    .replace(/\\(?=[Nnh])/g, '\\' + joiner));
}
// The same text as it was before engineText().
export const withoutJoiners = text => text.replace(/([<{\\])\u2060/g, '$1');
// When subtitles are drawn, text in braces counts as style commands and is left out. This takes the result of engineText()
// and marks braces as text. Real commands of an SRT file, such as {\an8} or {Y:i}, stay. The engine would take a brace
// before the backslash of the next one for the start of a command.
export const plainBraces = source => eachCue(source, part => part.replace(/\{(?:\\[^{}]+|[CcFfoPSsYy]:[^\s{}<>][^{}<>]*)\}|[{}]/g, (found, at) => found.length > 1 ? found : '\\' + found + (found === '{' && /[{}]/.test(part[at + 1] ?? '') ? joiner : '')));
// The engine copies the backslashes of \{ and \} when it turns ASS into other formats. This leaves them out.
export const bareBraces = ass => ass.replace(/\\([{}])(?=(\{?\\[^{}])?)/g, (_, brace, next) => brace + (brace === '{' && next ? joiner : ''));
// Splits an ASS or SSA file into lines and reads its styles and cues, whatever the order of their columns. Columns that
// are missing count as empty, and files without section or column names as having the usual columns.
// `scaledBorder` tells whether outlines are in the units of the file, or else in pixels of the video. Like the engine,
// this takes a file without the header line as scaled when it has other columns than usual, as from old FFmpeg versions.
export function readAss(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const styles = new Map(), cues = [], comments = [];
  let columns = {}, section = '', legacy = false, custom = false, stated;
  const size = { width: 0, height: 0 };
  lines.forEach((line, at) => {
    if (/^\s*\[/.test(line)) {
      section = line.trim().toLowerCase();
      if (/^\[v4/.test(section)) legacy = !section.includes('v4+');
      columns = {};
    }
    const [, key, rest] = line.match(/^\s*(?!\s)([\w ]*\w)\s*:\s*(?!\s)(.*)$/) || [];
    if (!key) return;
    if (key === 'PlayResX') size.width = Number(rest);
    if (key === 'PlayResY') size.height = Number(rest);
    if (/^ScaledBorderAndShadow$/i.test(key)) stated = /^yes/i.test(rest) || Number.parseInt(rest, 10) > 0;
    const kind = key === 'Style' || (key === 'Format' && section !== '[events]' && !/,\s*text\s*$/i.test(rest)) ? 'styles' : 'events';
    const usual = usualColumns[legacy ? 'ssa' : 'ass'][kind];
    if (key === 'Format') {
      columns[kind] = rest.split(',').map(name => usual.find(known => known.toLowerCase() === name.trim().toLowerCase()) || name.trim());
      if (columns[kind].join() !== usual.join()) custom = true;
    }
    if (key !== 'Style' && key !== 'Dialogue' && key !== 'Comment') return;
    const parts = rest.split(','), names = columns[kind] || usual;
    const values = [...parts.slice(0, names.length - 1), parts.slice(names.length - 1).join(',')];
    const row = Object.fromEntries(names.map((name, i) => [name, values[i] ?? '']));
    const { Name = '', Start = '', End = '', Style = '', Text = '' } = row;
    if (key === 'Style') styles.set(Name.trim(), { ...row, at, columns: names, values, legacy });
    else (key === 'Comment' ? comments : cues).push({ at, start: seconds(Start), end: seconds(End), style: Style.trim(), raw: Text, text: plain(Text), columns: names, values });
  });
  return { lines, styles, cues, comments, size, scaledBorder: stated ?? custom };
}
// The media engine reads an ASS file only when its first line is [Script Info], and from each cue only the usual columns in
// their usual order. Other files give an empty track, or none. This brings a file into that form. Without any style the
// engine writes letters of size 0 into MP4, so such a file gets the usual one.
export function engineAss(source) {
  const text = source.replace(/^\uFEFF/, ''), { lines, cues, styles, scaledBorder } = readAss(text), usual = usualColumns.ass.events;
  const plain = cues.every(({ at, columns }) => /^Dialogue:/.test(lines[at]) && columns.length === usual.length && ['Start', 'End', 'Text'].every(name => columns.indexOf(name) === usual.indexOf(name)));
  const headed = /^[\r\n]*\[Script Info\]/.test(text), old = /^[^\S\r\n\u2028\u2029]*\[v4 styles\]/im.test(text);
  if (headed && plain && styles.size) return text;
  if (!plain) {
    lines.forEach((line, at) => { if (/^\s*Format\s*:.*,\s*text\s*$/i.test(line)) lines[at] = 'Format: ' + usual.join(', '); });
    for (const { at, columns, values } of cues) lines[at] = 'Dialogue: ' + usual.map(name => {
      const value = values[columns.indexOf(name)] ?? '';
      return name === 'Text' ? value : value.trim() || ({ Style: 'Default', Name: '', Effect: '' }[name] ?? '0');
    }).join(',');
  }
  if (!lines.some(line => /^\s*\[events\]/i.test(line))) lines.splice(cues[0]?.at ?? lines.length, 0, '[Events]', 'Format: ' + usual.join(', '));
  if (!styles.size) lines.splice(lines.findIndex(line => /^\s*\[events\]/i.test(line)), 0, '[V4+ Styles]', 'Format: ' + usualColumns.ass.styles.join(', '), 'Style: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1', '');
  // With other columns the outlines count as scaled, see readAss(). This keeps them so.
  const scaled = !plain && scaledBorder && !/^[^\S\r\n\u2028\u2029]*ScaledBorderAndShadow\s*:/im.test(text) ? ['ScaledBorderAndShadow: yes'] : [];
  if (headed) lines.splice(lines.findIndex(line => line.startsWith('[Script Info]')) + 1, 0, ...scaled);
  else lines.unshift('[Script Info]', ...scaled, ...(/^[^\S\r\n\u2028\u2029]*ScriptType\s*:/im.test(text) ? [] : ['ScriptType: v4.00' + (old ? '' : '+')]), '');
  return lines.join('\n');
}
// ASS font sizes are line heights. The engine takes them from the Windows metrics of the font: 1.124 em above and
// 0.395 em below the baseline in Noto Sans, 1.117 em together in Arial.
const ascent = 1.124, lineHeight = 1.519, enlarge = lineHeight / 1.117;
const sized = value => Number(value) > 0 ? String(Math.round(Number(value) * enlarge * 100) / 100) : value;
// The same file with every font replaced by the one the engine has, in letters as large as Arial would have.
export function withOwnFont({ lines, styles }) {
  const out = lines.map(line => /^\s*Dialogue\s*:/.test(line) ? line.replace(/\\fn[^\\}]*/g, '\\fn' + family).replace(/\\fs([\d.]+)/g, (_, value) => '\\fs' + sized(value)) : line);
  for (const { at, columns, values } of styles.values()) out[at] = 'Style: ' + values.map((value, i) => columns[i] === 'Fontname' ? family : columns[i] === 'Fontsize' ? sized(value) : value).join(',');
  return out;
}

// ---- Colors of the letters
// The filter of the engine that draws subtitles gives letters the numbers of old small films, whatever film they go into, and takes no
// notice of wide colors. Black and white are the same everywhere. For a file with other colors, each of them is written as the numbers that
// it has in this film: the difference to red, the brightness and the difference to blue stand where red, green and blue should be. The
// parts of the picture get the names of red, green and blue in the same way while the letters are drawn.
// changeColors() calls change() with the digits for blue, green and red of every color in the lines of withOwnFont(), and writes what it
// returns. Gives null when a style leaves a color out.
export function changeColors(lines, styles, change) {
  const out = lines.map(line => /^\s*Dialogue\s*:/.test(line) ? line.replace(/(\\[1-4]?c\(?)(?:[&H]+([\da-f]*)|([\da-f]+))&?/gi, (_, tag, digits, bare) => `${tag}&H${change((digits ?? bare).padStart(6, '0').slice(-6).toLowerCase())}&`) : line);
  for (const { at, columns } of styles.values()) {
    const values = out[at].replace(/^Style: /, '').split(','), places = columns.flatMap((name, i) => /Colour$/.test(name) ? [i] : []);
    if (places.length !== 4 || !places.every(i => hexOf(values[i]))) return null;
    for (const i of places) { const hex = hexOf(values[i]).toLowerCase(); values[i] = '&H' + hex.slice(0, 2) + change(hex.slice(2)); }
    out[at] = 'Style: ' + values.join(',');
  }
  return out;
}
// Lets the engine work the numbers out, from a picture with a square for each color. Returns a map from digits to digits.
async function numbersInFilm(job, list, colors) {
  const side = 16, across = 64, width = side * across, height = side * Math.ceil(list.length / across), given = new Uint8Array(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const hex = list[Math.floor(y / side) * across + Math.floor(x / side)];
    if (hex) given.set([4, 2, 0].map(i => Number.parseInt(hex.slice(i, i + 2), 16)), (y * width + x) * 4);
  }
  await job.ffmpeg.writeFile('letters.rgba', given, { signal: job.signal });
  await job.exec(['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-i', 'letters.rgba', '-vf', letteringColors(colors), '-pix_fmt', 'yuv444p', '-f', 'rawvideo', 'letters.yuv']);
  const made = await job.ffmpeg.readFile('letters.yuv', undefined, { signal: job.signal }), plane = width * height;
  return new Map(list.map((hex, i) => {
    const at = (Math.floor(i / across) + .5) * side * width + (i % across + .5) * side;
    return [hex, [1, 0, 2].map(k => made[k * plane + at].toString(16).padStart(2, '0')).join('')];
  }));
}

const legacyAlignment = { 1: 1, 2: 2, 3: 3, 5: 7, 6: 8, 7: 9, 9: 4, 10: 5, 11: 6 };
// The eight digits of a color, for how clear it is, blue, green and red. SSA files write colors as decimal numbers.
const hexOf = value => {
  const [, digits, decimal] = String(value ?? '').match(/&H([\da-f]+)|^\s*(-?\d+)\s*$/i) || [];
  return (digits ?? (decimal && (Number(decimal) >>> 0).toString(16)))?.padStart(8, '0').slice(-8);
};
const color = (value, fallback) => {
  const hex = hexOf(value);
  return hex ? `rgba(${[6, 4, 2].map(i => Number.parseInt(hex.slice(i, i + 2), 16)).join(',')},${(255 - Number.parseInt(hex.slice(0, 2), 16)) / 255})` : fallback;
};
// The texts of a cue between its style blocks, without drawings, as { text, at, look }. `at` is the place in the result of
// hideBraces(), and `look` is { bold, italic, underline, strike, size, fill, stroke, stretch, spacing }, with sizes in the units
// of the file.
function cueParts(hidden, style, styles) {
  const on = value => Boolean(Number(value));
  const base = from => ({ bold: on(from.Bold), italic: on(from.Italic), underline: on(from.Underline), strike: on(from.StrikeOut), size: Number(from.Fontsize) || 16, stretch: (Number(from.ScaleX) || 100) / 100, spacing: Number(from.Spacing) || 0, fill: color(from.PrimaryColour, '#fff'), stroke: color(from.legacy ? from.BackColour : from.OutlineColour, '#000') });
  const start = base(style), names = { b: 'bold', i: 'italic', u: 'underline', s: 'strike' };
  let now = start, drawing = false, at = 0;
  const parts = [];
  for (const part of hidden.split(/(\{(?<!\{[^}]*?\{)[^}]*\})/)) {
    const from = at;
    at += part.length;
    if (/^\{.*\}$/s.test(part)) {
      // After \p1 come the lines of a drawing and no text.
      for (const [, scale] of part.matchAll(/\\p(\d+)/g)) drawing = Number(scale) > 0;
      // Animated values, as in \t(\fs40), are not drawn.
      for (const [, key, value] of part.replace(/\\t\((?:[^()]|\([^()]*\))*\)/g, '').matchAll(/\\(r|(?:fscx|fsp|fs|1c|3c|c|[bius])(?![a-z]))([^\\}]*)/g)) {
        if (key === 'r') now = base(styles.get(value.trim()) || style);
        else if (key === 'fs') now = { ...now, size: Number(value) || start.size };
        else if (key === 'fscx') now = { ...now, stretch: value.trim() ? Number(value) / 100 || 0 : start.stretch };
        else if (key === 'fsp') now = { ...now, spacing: value.trim() ? Number(value) || 0 : start.spacing };
        else if (key === '3c') now = { ...now, stroke: color(value, start.stroke) };
        else if (key === 'c' || key === '1c') now = { ...now, fill: color(value, start.fill) };
        else now = { ...now, [names[key]]: value.trim() ? Number(value) === 1 || Number(value) >= 600 : start[names[key]] };
      }
      continue;
    }
    if (part && !drawing) parts.push({ text: part, at: from, look: now });
  }
  return parts;
}
// Text of a cue with its styling: one list per line of { text, ...look } with the look from cueParts().
export function cueLines(raw, style = {}, styles = new Map()) {
  const lines = [[]];
  for (const { text: part, look } of cueParts(hideBraces(raw), style, styles)) plain(part).split('\n').forEach((text, i) => {
    if (i) lines.push([]);
    if (text) lines.at(-1).push({ ...look, text });
  });
  return lines;
}
// The first letter decides, or a mark in front of it that is there to set the direction.
const marks = /[\u200e\u200f]/g, rightToLeft = text => /^[^\p{L}\u200e\u200f]*[\u200f\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text);
// Pieces of one line in the order they are seen, left to right.
export function inOrder(pieces) {
  const base = rightToLeft(pieces.map(piece => piece.text).join(''));
  // Spaces between two pieces belong to neither.
  const parts = pieces.flatMap(piece => piece.text.split(/^(\s+)|(\s+)$/).filter(Boolean).map(text => ({ ...piece, text })));
  const turned = parts.map(({ text }) => /[\p{L}\p{N}]/u.test(text) ? rightToLeft(text.replace(marks, '')) !== base : null);
  const groups = [];
  parts.forEach((part, i) => {
    // Spaces and signs follow the letters around them.
    const turn = turned[i] ?? Boolean(turned.slice(0, i).findLast(value => value !== null) && turned.slice(i).find(value => value !== null));
    if (turn && groups.at(-1)?.turn) groups.at(-1).list.push(part);
    else groups.push({ turn, list: [part] });
  });
  if (base) groups.reverse();
  else for (const { list } of groups) list.reverse();
  return groups.flatMap(group => group.list);
}
const blob = canvas => new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('The subtitles could not be drawn.')), 'image/png'));
// Parts of a list of cues between which the picture stays the same: [{ from, to, cues }], starting at 0.
export function cueSpans(cues) {
  const shown = cues.filter(cue => cue.end > cue.start);
  const times = [...new Set([0, ...shown.flatMap(cue => [cue.start, cue.end])])].sort((a, b) => a - b);
  const waiting = shown.map((cue, place) => ({ cue, place })).sort((a, b) => a.cue.start - b.cue.start);
  let now = [], next = 0;
  return times.slice(0, -1).map((from, i) => {
    now = now.filter(({ cue }) => cue.end > from);
    for (; next < waiting.length && waiting[next].cue.start <= from; next++) now.push(waiting[next]);
    return { from, to: times[i + 1], cues: now.sort((a, b) => a.place - b.place).map(({ cue }) => cue) };
  });
}
// The pieces between which a line may be broken. Browsers without Intl.Segmenter break lines at spaces, behind every
// character of a script that is written without spaces, and between emoji. Flags, skin tones and joined emoji stay whole.
const EMOJI = '\\p{RI}{2}|\\p{Extended_Pictographic}[\\p{M}\\p{EMod}\\u{e0020}-\\u{e007f}]*(?:\\u200d\\p{Extended_Pictographic}[\\p{M}\\p{EMod}]*)*';
const simplePieces = new RegExp(`${EMOJI}|[${UNSPACED}]\\p{M}*|(?:(?!${EMOJI})[^\\s${UNSPACED}])+|\\s+`, 'gu');
const linePieces = text => Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text) : Array.from(text.matchAll(simplePieces), ({ 0: segment, index }) => ({ segment, index }));
// The signs of a piece that is wider than the picture, such as 80 notes or a long address.
const SIGN = new RegExp(`${EMOJI}|[^]\\p{M}*`, 'gu');
// Making a segmenter takes longer than its work on a word, so there is only one.
let segmenter;
const signs = text => Array.from(Intl.Segmenter ? (segmenter ??= new Intl.Segmenter()).segment(text) : text.matchAll(SIGN), part => ({ segment: part.segment ?? part[0], index: part.index }));
// The engine breaks lines only at spaces, so a word that is wider than the picture would lose its ends on both sides. This puts
// line breaks into such words of a cue and returns its text. `most` is the room for a line, and `widthOf` measures a sign with
// a look from cueParts().
export function breakLongWords(raw, { style = {}, styles = new Map(), most, widthOf }) {
  const hidden = hideBraces(raw), words = [[]];
  for (const { text, at, look } of cueParts(hidden, style, styles)) for (const { 0: found, 1: space, index } of text.matchAll(/(\\[Nn]|[ \t])|\\h|\\|[^\\ \t]+/g)) {
    if (space) words.push([]);
    else for (const sign of found === '\\h' ? [{ segment: found, index: 0 }] : signs(found)) {
      const word = words.at(-1);
      // An invisible sign such as the joiner of engineText() stays with the sign that it belongs to.
      if (word.length && /^\p{Cf}/u.test(sign.segment)) continue;
      const shown = plain(sign.segment);
      word.push({ text: shown, at: at + index + sign.index, wide: widthOf(shown, look) });
    }
  }
  const total = list => list.reduce((sum, sign) => sum + sign.wide, 0), breaks = [];
  for (const word of words) {
    if (total(word) <= most) continue;
    let used = 0, place = 0, next = 0;
    for (const { segment } of linePieces(word.map(sign => sign.text).join(''))) {
      const piece = [];
      for (const end = place + segment.length; place < end; place += word[next++].text.length) piece.push(word[next]);
      for (const part of total(piece) <= most ? [piece] : piece.map(sign => [sign])) {
        if (!part.length) continue;
        if (used && used + total(part) > most) { breaks.push(part[0].at); used = 0; }
        used += total(part);
      }
    }
  }
  if (!breaks.length) return raw;
  return [0, ...breaks].map((from, i) => hidden.slice(from, breaks[i])).join('\\N').replace(/\ue000/g, '\\{').replace(/\ue001/g, '\\}');
}
// Pixels of the picture for one unit of the file, down and across.
const unitsOf = ({ size }, { width, height }) => ({ scale: height / (size.height || 288), scaleX: width / (size.width || 384) });
const styleOf = (ass, cue) => ass.styles.get(cue.style) || ass.styles.get('Default') || {};
// A cue can have margins of its own. 0 stands for those of the style.
const marginOf = (cue, style, name) => Number(cue.values[cue.columns.indexOf(name)]) || Number(style[name] || 10);
// The place of a cue as on a number pad, and the point that it is tied to, in units of the file.
const tagOf = (cue, pattern) => cue.raw.match(pattern)?.[1];
const alignOf = (cue, style) => Number(tagOf(cue, /\\an(\d)/) || legacyAlignment[tagOf(cue, /\\a(\d+)/)] || (style.legacy ? legacyAlignment[Number(style.Alignment)] : Number(style.Alignment)) || 2);
const pointOf = cue => cue.raw.match(/\\pos\(\s*([\d.-]+)\s*,\s*([\d.-]+)/)?.slice(1).map(Number);
// The pixels that a line of a cue can take. A text that is tied to a point has the room beside it, unless it was meant to run
// out of the picture there.
function roomOf(cue, style, width, scaleX) {
  const [left, right] = ['MarginL', 'MarginR'].map(name => marginOf(cue, style, name) * scaleX), x = pointOf(cue)?.[0] * scaleX;
  const most = width - left - right, beside = [width - right - x, 2 * Math.min(x - left, width - right - x), x - left][(alignOf(cue, style) - 1) % 3];
  return beside > most / 3 ? Math.min(most, beside) : most;
}
async function drawCues(job, ass, cues, fonts, { width, height, colors, name: prefix }) {
  const faces = fonts.map((font, i) => new FontFace(`LocalKit subtitle ${i >> 1}`, font.bytes.slice().buffer, { weight: font.weight }));
  await Promise.all(faces.map(face => face.load()));
  for (const face of faces) document.fonts.add(face);
  try {
    const families = [...new Set(faces.map(face => face.family.replaceAll('"', '')))].map(name => `"${name}"`).join(', ') + ', sans-serif';
    const { scale, scaleX } = unitsOf(ass, { width, height });
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const fontOf = piece => `${piece.italic ? 'italic ' : ''}${piece.bold ? 700 : 400} ${piece.line / lineHeight}px ${families}`;
    const measure = pieces => pieces.reduce((total, piece) => { ctx.font = fontOf(piece); return total + ctx.measureText(piece.text).width; }, 0);
    // The part of a line between two positions in its text.
    const cut = (pieces, from, to) => {
      let at = 0;
      return pieces.flatMap(piece => {
        const text = piece.text.slice(Math.max(0, from - at), Math.max(0, to - at));
        at += piece.text.length;
        return text ? [{ ...piece, text }] : [];
      });
    };
    // Sizes are in units of the file. Outlines are in pixels of the video unless the file asks for the same units.
    const layout = cue => {
      const style = styleOf(ass, cue);
      const [left, right] = ['MarginL', 'MarginR'].map(name => marginOf(cue, style, name) * scaleX);
      const lineOf = piece => ({ ...piece, line: piece.size * enlarge * scale }), most = width - left - right, room = roomOf(cue, style, width, scaleX);
      // Between words the lines are broken as the engine does it, whose lines are as long at every place.
      const raw = room < most ? breakLongWords(cue.raw, { style, styles: ass.styles, most: room, widthOf: (text, look) => measure([lineOf({ ...look, text })]) }) : cue.raw;
      const lines = cueLines(raw, style, ass.styles).map(line => line.map(lineOf));
      // Empty lines before and after the text are left out, those inside keep their height.
      while (lines.length > 1 && !lines[0].some(piece => piece.text.trim())) lines.shift();
      while (lines.length > 1 && !lines.at(-1).some(piece => piece.text.trim())) lines.pop();
      const rows = lines.flatMap(pieces => {
        const text = pieces.map(piece => piece.text).join('');
        const ranges = [[0, 0]];
        const small = Array.from(linePieces(text)).flatMap(({ index, segment }) => measure(cut(pieces, index, index + segment.length)) <= most ? [{ index, segment }]
          : signs(segment).map(sign => ({ segment: sign.segment, index: index + sign.index })));
        for (const { index, segment } of small) {
          const [from] = ranges.at(-1), to = index + segment.length;
          if (text.slice(from, index).trim() && measure(cut(pieces, from, to)) > most) ranges.push([index, to]);
          else ranges.at(-1)[1] = to;
        }
        return ranges.map(([from, to]) => {
          const part = text.slice(from, to), row = cut(pieces, from + part.length - part.trimStart().length, from + part.trimEnd().length);
          return { pieces: row, wide: measure(row), tall: Math.max(...(row.length ? row : [{ line: (Number(style.Fontsize) || 16) * enlarge * scale }]).map(piece => piece.line)) };
        });
      });
      const at = pointOf(cue);
      return { rows, align: alignOf(cue, style), at: at && [at[0] * scaleX, at[1] * scale], left, right, edge: marginOf(cue, style, 'MarginV') * scale, outline: Number(style.Outline ?? 1) * (ass.scaledBorder ? scale : 1) };
    };
    const spans = cueSpans(cues), layouts = new Map(cues.map(cue => [cue, layout(cue)]));
    for (const span of spans) {
      const boxes = [];
      span.rows = span.cues.flatMap(cue => {
        const box = layouts.get(cue), tall = box.rows.reduce((total, row) => total + row.tall, 0), column = (box.align - 1) % 3;
        const place = box.align > 6 ? 'top' : box.align > 3 ? 'middle' : 'bottom';
        const x = box.at ? box.at[0] : [box.left, width / 2 + (box.left - box.right) / 2, width - box.right][column];
        const anchor = box.at ? box.at[1] : { top: box.edge, middle: height / 2, bottom: height - box.edge }[place];
        let y = { top: anchor, middle: anchor - tall / 2, bottom: anchor - tall }[place];
        if (!box.at) {
          // Where a text stands already, the next one goes below it, or above it at the bottom of the picture.
          const wide = Math.max(...box.rows.map(row => row.wide)), from = x - wide * column / 2, to = from + wide;
          const inWay = () => boxes.find(other => other.from < to && from < other.to && other.y < y + tall - .01 && y < other.y + other.tall - .01);
          for (let other = inWay(); other; other = inWay()) y = place === 'bottom' ? other.y - tall : other.y + other.tall;
          boxes.push({ from, to, y, tall });
        }
        return box.rows.map(row => {
          const placed = { ...row, outline: box.outline, x: x - row.wide * column / 2, y };
          y += row.tall;
          return placed;
        });
      });
    }
    // Only the strip of the picture that holds text is drawn.
    const all = spans.flatMap(span => span.rows);
    const top = Math.max(0, Math.floor(Math.min(...all.map(row => row.y - row.outline)) - 2));
    canvas.width = width;
    canvas.height = Math.max(2, Math.min(height, Math.ceil(Math.max(...all.map(row => row.y + row.tall + row.outline)) + 2)) - top);
    const save = async (name, rows) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round'; ctx.textAlign = 'left';
      for (const row of rows) {
        const y = row.y - top + row.tall * ascent / lineHeight;
        let x = row.x;
        const placed = inOrder(row.pieces).map(piece => { const at = x, wide = measure([piece]); x += wide; return { ...piece, x: at, wide }; });
        // Outlines first, so that none covers the letters beside it.
        for (const outlined of row.outline > 0 ? [true, false] : [false]) for (const piece of placed) {
          ctx.font = fontOf(piece);
          ctx.direction = rightToLeft(piece.text) ? 'rtl' : 'ltr';
          ctx.fillStyle = piece.fill; ctx.strokeStyle = piece.stroke; ctx.lineWidth = row.outline * 2;
          const em = piece.line / lineHeight;
          if (outlined) ctx.strokeText(piece.text, piece.x, y); else ctx.fillText(piece.text, piece.x, y);
          for (const [shown, up] of [[piece.underline, -.125], [piece.strike, .3]]) if (shown) ctx[outlined ? 'strokeRect' : 'fillRect'](piece.x, y - up * em, piece.wide, em * .05);
        }
      }
      await job.ffmpeg.writeFile(name, new Uint8Array(await (await blob(canvas)).arrayBuffer()), { signal: job.signal });
    };
    await save(prefix + '-none.png', []);
    let list = 'ffconcat version 1.0\n';
    for (const [i, span] of spans.entries()) {
      const name = prefix + (span.rows.length ? `-${i}.png` : '-none.png');
      if (span.rows.length) await save(name, span.rows);
      if (i % 20 === 0) job.progress(`Drawing subtitles… ${i + 1} of ${spans.length}`);
      list += `file ${name}\nduration ${(span.to - span.from).toFixed(3)}\n`;
    }
    await job.ffmpeg.writeFile(prefix + '.txt', list + `file ${prefix}-none.png\nduration 0.04\n`, { signal: job.signal });
    return `null[lkpicture];movie=${prefix}.txt:f=concat,setpts=PTS-STARTPTS,${letteringColors(colors, { name: prefix })}[lkcues];[lkpicture][lkcues]overlay=0:${top}:eof_action=pass`;
  } finally { for (const face of faces) document.fonts.delete(face); }
}

// The files that the engine makes from WebVTT are 384 units wide and 288 high, with letters of size 16 and margins of 10.
// A line of WebVTT in a player is as high as this part of the picture, in percent.
const vttWide = 384, vttHigh = 288, vttLine = 16 * enlarge, vttRow = 16 / 3;
// The words of a WebVTT cue without tags.
const vttWords = text => decodeEntities(text.replace(cueTags.VTT, '')).trim();
const wideSign = new RegExp(`[${UNSPACED}]|\\p{Extended_Pictographic}`, 'gu');
// Where the settings of a WebVTT cue put it, or nothing for vertical text, for which they mean something else: `side` of the
// text as in the bottom row of a number pad, the margins `left` and `right`, `y` and `tall` of its lines, and `from` and `to`,
// about where its letters begin and end, all in the units of that file. `order` says how far down it was meant to be, in
// percent. Players of WebVTT have lower lines, so cues that are apart there can come too close here. `usual` cues have no settings.
function vttBox({ settings = '', text = '' }) {
  const set = new Map(Array.from(settings.matchAll(/(?:^|\s)(line|position|size|align|vertical):(\S+)/g), ([, key, value]) => [key, value]));
  if (set.has('vertical')) return;
  const percent = key => { const [, value] = set.get(key)?.match(/^(\d+(?:\.\d+)?)%(?:,|$)/) || []; return value <= 100 ? Number(value) : undefined; };
  const words = vttWords(text), rtl = rightToLeft(words), lines = words.replace(marks, '').split('\n');
  const side = { start: rtl ? 3 : 1, end: rtl ? 1 : 3, left: 1, right: 3 }[set.get('align')] || 2;
  const at = percent('position'), size = percent('size'), top = percent('line'), [, row] = set.get('line')?.match(/^(-?\d+)(?:,|$)/) || [];
  // Across: the box of the cue begins, ends or has its middle at the position and is as wide as the picture allows.
  const anchor = { 'line-left': 1, center: 2, 'line-right': 3 }[set.get('position')?.split(',')[1]] || side;
  const middle = at ?? { 1: 0, 2: 50, 3: 100 }[side], most = { 1: 100 - middle, 2: 2 * Math.min(middle, 100 - middle), 3: middle }[anchor];
  const wide = Math.max(20, Math.min(size ?? 100, most)), begin = Math.min(100 - wide, Math.max(0, middle - wide * (anchor - 1) / 2));
  const units = value => { const all = Math.round(value / 100 * vttWide); return all > 10 ? all : 0; };
  const left = units(begin), right = units(100 - begin - wide), room = vttWide - (left || 10) - (right || 10);
  const letters = Math.min(room, Math.max(...lines.map(line => [...line].length + (line.match(wideSign)?.length || 0))) * 7.5), from = (left || 10) + (room - letters) * (side - 1) / 2;
  // Down: a number counts lines from the top or, below 0, from the bottom, and a share is that of the height.
  const tall = lines.length * vttLine, shift = top !== undefined && { center: .5, end: 1 }[set.get('line').split(',')[1]] || 0;
  const y = top !== undefined ? top / 100 * vttHigh - shift * tall : row >= 0 ? row * vttLine : vttHigh - 10 + (row ?? -1) * vttLine;
  return {
    side, left, right, from, to: from + letters, tall, y: Math.max(10, Math.min(vttHigh - 10 - tall, y)),
    order: top !== undefined ? top - shift * lines.length * vttRow : (row >= 0 ? 0 : 100) + (row ?? -1) * vttRow,
    usual: side === 2 && at === undefined && size === undefined && top === undefined && row === undefined,
    // A text that is broken into more lines grows down, but up where little room is left or where lines count from the bottom.
    above: row === undefined || row >= 0 ? y + tall + 2 * vttLine < vttHigh : false,
  };
}
// The places of WebVTT cues, as a map in the order in which they are to be drawn: for each cue { align, margins }, the place as
// on a number pad and the margins on the left, on the right and above or below in the units of that file, where 0 stands for the
// usual ones, or undefined for a cue that needs none. The engine moves a cue that would cover one drawn before it, up at
// the bottom of the picture and down at the top. So cues that are shown together keep their order from top to bottom only
// when they leave room for each other and the one at the edge is drawn first.
export function vttPlaces(cues) {
  const boxes = cues.map(cue => ({ cue, near: [], ...vttBox(cue) })).sort((a, b) => a.cue.start - b.cue.start), placed = boxes.filter(box => box.side);
  placed.forEach((box, i) => {
    box.wanted = box.y;
    for (let k = i + 1; placed[k]?.cue.start < box.cue.end; k++) {
      const other = placed[k];
      if (other.cue.end > other.cue.start && box.from < other.to && other.from < box.to) { box.near.push(other); other.near.push(box); }
    }
  });
  const down = placed.toSorted((a, b) => a.order - b.order), up = down.toReversed(), gap = 3;
  const lower = box => box.near.filter(other => other.order > box.order);
  for (const box of up) box.y = Math.min(box.y, ...lower(box).map(other => other.y - box.tall - gap));
  for (const box of down) box.y = Math.max(box.y, 10, ...box.near.filter(other => other.order < box.order).map(other => other.y + other.tall + gap));
  // Two that are close to each other grow the same way.
  for (const box of up) box.above &&= !lower(box).some(other => !other.above && other.y - box.y - box.tall < 2 * vttLine);
  const placeOf = ({ side, usual, y, wanted, above, tall, left, right }) => {
    if (!side || usual && y === wanted) return;
    const edge = Math.round(above ? y : vttHigh - y - tall);
    return { align: side + (above ? 6 : 0), margins: [left, right, edge > 10 ? edge : 0] };
  };
  const first = box => box.side ? (box.above ? box.order : -box.order - 100) : 0;
  return new Map(boxes.sort((a, b) => a.cue.start - b.cue.start || first(a) - first(b)).map(box => [box.cue, placeOf(box)]));
}

// Prepares a subtitle file inside an engineTask job for a picture of the given size and returns the video filter
// that draws it. The filter takes one picture stream and gives one, so other filters and labels can surround it.
// `colors` are those of the film, as { matrix, primaries, curve }. When one job draws on several pictures, each needs its own `name`
// for the files it writes.
export async function burnSubtitles(job, file, { width, height, colors, name = 'cue', encoding }) {
  const { text } = await readSubtitleFile(file, encoding);
  const { bareVtt, readSubtitles } = await import('./subtitle-files.js');
  const { format, cues: listed } = readSubtitles(text, file.name), styled = format === 'ASS';
  let source = text.replace(/^\uFEFF/, '');
  if (styled) source = engineAss(source);
  else {
    const name = format === 'VTT' ? 'burn.vtt' : 'burn.srt', places = [];
    // The engine drops the place of a WebVTT cue. A private character in front of the text stands for it until then.
    if (format === 'VTT') {
      const placed = vttPlaces(listed), known = new Map();
      source = bareVtt([...placed.keys()], cue => {
        const place = placed.get(cue), key = place && String([place.align, place.margins]);
        if (place && !known.has(key)) known.set(key, places.push(place) - 1);
        return (place ? String.fromCodePoint(0xf0000 + known.get(key)) : '') + plainEntities(cue.text);
      });
    }
    source = name === 'burn.srt' ? plainBraces(engineText(source)) : engineText(source.replace(/\\(?=[{}])/g, '\\' + joiner));
    await job.ffmpeg.writeFile(name, new TextEncoder().encode(source), { signal: job.signal });
    try { await job.exec(['-i', name, 'converted.ass']); }
    catch (error) {
      if (job.signal?.aborted) throw error;
      throw new Error('The subtitle file could not be read. Choose an SRT, VTT or ASS file.');
    }
    source = (await job.ffmpeg.readFile('converted.ass', 'utf8', { signal: job.signal })).replaceAll('<' + joiner, '<');
    source = source.replace(/^(Dialogue:(?:[^,\n]*,){5})\d+,\d+,\d+,([^,]*,)([\u{f0000}-\u{ffffd}])/gmu, (whole, start, effect, mark) => {
      const place = places[mark.codePointAt(0) - 0xf0000];
      return place ? `${start}${place.margins},${effect}{\\an${place.align}}` : whole;
    });
  }
  const ass = readAss(source);
  const cues = ass.cues.filter(cue => cue.text.trim() && cue.end > cue.start);
  if (!cues.length) throw new Error('No subtitle cues were found in the subtitle file.');
  const [{ parse }, fonts] = await Promise.all([import('opentype.js'), loadFonts()]);
  const known = fonts.filter(font => font.weight === '400').map(font => parse(font.bytes.slice().buffer));
  const has = new Map();
  const canDraw = char => /[\s\p{Cf}]/u.test(char) || (has.get(char) ?? has.set(char, known.some(font => font.charToGlyphIndex(char) > 0)).get(char));
  const foreign = cues.filter(cue => !/\\p[1-9]/.test(cue.raw) && ![...cue.text].every(canDraw));
  // Plain subtitles get one look throughout. In a styled file the engine keeps drawing the cues it can.
  const drawn = foreign.length && !styled ? cues : foreign;
  // The width of a sign with the fonts of the engine, in pixels. Letters are joined to marks and to each other a little closer.
  const { scale, scaleX } = unitsOf(ass, { width, height }), bold = fonts.filter(font => font.weight === '700'), advances = new Map();
  const advanceOf = (char, isBold) => {
    const key = char + isBold;
    if (!advances.has(key)) {
      const at = Math.max(0, known.findIndex(font => font.charToGlyphIndex(char) > 0)), font = isBold ? bold[at].font ??= parse(bold[at].bytes.slice().buffer) : known[at];
      advances.set(key, /\p{Cf}/u.test(char) ? 0 : font.charToGlyph(char).advanceWidth / font.unitsPerEm);
    }
    return advances.get(key);
  };
  const widthOf = (text, look) => [...text].reduce((sum, char) => sum + advanceOf(char, look.bold), 0) * look.size * enlarge / lineHeight * scale * look.stretch + look.spacing * scaleX;
  // Files can also ask for lines that are never broken, and a banner runs through the picture in one line.
  const wrapping = source.match(/^[^\S\r\n\u2028\u2029]*WrapStyle\s*:\s*(\d)/im)?.[1];
  for (const cue of cues) {
    if (drawn.includes(cue) || (Array.from(cue.raw.matchAll(/\\q([0-3])/g)).at(-1)?.[1] ?? wrapping) === '2' || /^\s*Banner/i.test(cue.values[cue.columns.indexOf('Effect')])) continue;
    const style = styleOf(ass, cue), broken = breakLongWords(cue.raw, { style, styles: ass.styles, most: roomOf(cue, style, width, scaleX), widthOf });
    if (broken !== cue.raw) ass.lines[cue.at] = ass.lines[cue.at].slice(0, -cue.raw.length) + broken;
  }
  let lines = withOwnFont(ass), draw = 'subtitles=burn.ass:fontsdir=/subtitle-fonts';
  for (const cue of drawn) lines[cue.at] = '';
  const used = new Set(), isWhole = changeColors(lines, ass.styles, hex => { used.add(hex); return hex; });
  if (drawn.length < cues.length && isWhole && [...used].some(hex => !/^(?:0{6}|f{6})$/.test(hex))) {
    const numbers = await numbersInFilm(job, [...used], colors);
    lines = changeColors(lines, ass.styles, hex => numbers.get(hex));
    // The parts for color are half as large as the picture. Doubled and brought back like this, they stay as they are beside the letters.
    draw = `scale=flags=neighbor,format=yuv444p,mergeplanes=0x000102:gbrp,${draw},mergeplanes=0x000102:yuv444p,${statement(colors)},scale=flags=area,format=yuv420p`;
  }
  await job.ffmpeg.writeFile('burn.ass', new TextEncoder().encode(lines.join('\n')), { signal: job.signal });
  await job.ffmpeg.createDir('/subtitle-fonts', { signal: job.signal }).catch(() => {});
  for (const font of fonts) await job.ffmpeg.writeFile('/subtitle-fonts/' + font.name, font.bytes.slice(), { signal: job.signal });
  const filters = [];
  if (drawn.length < cues.length) filters.push(draw);
  if (drawn.length) filters.push(await drawCues(job, ass, drawn, fonts, { width, height, colors, name }));
  return filters.join(',');
}
