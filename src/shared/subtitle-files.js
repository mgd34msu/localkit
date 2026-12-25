// Reads SRT, WebVTT and ASS subtitles, converts them into each other and shifts their times. No page access.
// Within one format everything but the times stays as it is: styles, comments, positions and unknown tags.
import { cueLines, cueSpans, cueTags, readAss, withoutJoiners } from './subtitles.js';

const CLOCK = '(?:\\d+:)?\\d{1,2}:\\d{2}(?:[,.]\\d{1,3})?';
const TIMING = new RegExp(`^\\s*(${CLOCK})\\s*-->\\s*(${CLOCK})(?:\\s+(.*?))?\\s*$`);
const NUMBER = /^\s*\d+\s*$/;
const milliseconds = text => {
  const [, h = 0, m, s, part = ''] = text.match(/^(?:(\d+):)?(\d+):(\d+)(?:[,.](\d+))?$/);
  return ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(part.padEnd(3, '0'));
};
// 01:02:03.004, or 1:02:03.00 for ASS, which has hundredths.
function clock(ms, separator, hundredths = false) {
  const total = Math.max(0, hundredths ? Math.round(ms / 10) * 10 : Math.round(ms));
  const [h, m, s] = [Math.floor(total / 3600000), Math.floor(total / 60000) % 60, Math.floor(total / 1000) % 60].map(value => String(value).padStart(2, '0'));
  return `${hundredths ? Number(h) : h}:${m}:${s}${separator}${hundredths ? String(total % 1000 / 10).padStart(2, '0') : String(total % 1000).padStart(3, '0')}`;
}

// Every timing line starts a cue, with the number in the line above it. Empty lines may be missing, hold spaces or
// stand inside the text of a cue.
function readSrt(lines) {
  const cues = [];
  let cue, unread = 0;
  lines.forEach((line, i) => {
    const timing = line.match(TIMING), numbered = i > 0 && NUMBER.test(lines[i - 1]);
    if (!timing && !(numbered && line.includes('-->'))) { if (line.trim()) cue?.text.push(line); return; }
    if (cue && numbered) cue.text.pop();
    cue = { start: 0, end: 0, text: [] };
    if (!timing) { unread++; return; }
    cues.push(Object.assign(cue, { start: milliseconds(timing[1]), end: milliseconds(timing[2]), settings: timing[3] || '' }));
  });
  for (const each of cues) each.text = each.text.join('\n');
  return { cues, unread };
}
// `parts` holds the cues and, as text, the header and the blocks for notes, styles and regions.
function readVtt(lines) {
  const parts = [], cues = [];
  let block = [], unread = 0;
  const finish = () => {
    if (!block.length) return;
    const at = block.findIndex(line => TIMING.test(line));
    if (at >= 0) {
      const [, start, end, settings = ''] = block[at].match(TIMING);
      const cue = { id: block.slice(0, at).join('\n'), start: milliseconds(start), end: milliseconds(end), settings, text: block.slice(at + 1).join('\n') };
      cues.push(cue); parts.push(cue);
    } else if (block.some(line => line.includes('-->'))) unread++;
    else parts.push(block.join('\n'));
    block = [];
  };
  lines.forEach((line, i) => {
    if (!line.trim()) {
      // A line of spaces belongs to the cue, unless the next cue follows.
      if (!line || !lines[i + 1]?.trim() || TIMING.test(lines[i + 1]) || TIMING.test(lines[i + 2] ?? '')) finish();
      return;
    }
    if (TIMING.test(line) && block.some((other, k) => TIMING.test(other) || (!k && /^\s*WEBVTT/.test(other)))) finish();
    block.push(line);
  });
  finish();
  return { cues, parts, unread };
}
// LocalKit 1.1.0 wrote every cue in this bold style, whether or not the text was bold.
const OLD_STYLE = 'Style: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1';
// Reads a subtitle file. The name only counts where the text does not show the format.
export function readSubtitles(source, name = '') {
  const lines = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const timed = lines.some(line => TIMING.test(line));
  if (!timed && (/\.ass$/i.test(name) || lines.some(line => /^\s*(?:\[(?:script info|events)\]\s*$|Dialogue\s*:[^,]*,\s*\d+:\d\d:\d\d)/i.test(line)))) {
    const ass = readAss(lines.join('\n'));
    if (lines.includes(OLD_STYLE)) ass.styles.get('Default').Bold = '0';
    const read = ass.cues.filter(cue => cue.start >= 0 && cue.end >= 0).map(cue => ({ ...cue, start: Math.round(cue.start * 1000), end: Math.round(cue.end * 1000) }));
    return { format: 'ASS', ass, cues: read, unread: ass.cues.length - read.length };
  }
  const vtt = /^\s*WEBVTT/.test(lines.join('\n')) || /\.vtt$/i.test(name);
  return vtt ? { format: 'VTT', ...readVtt(lines) } : { format: 'SRT', ...readSrt(lines) };
}

// ---- Text of a cue, as pieces { text, bold, italic, underline, strike } ----

const LOOKS = { b: 'bold', i: 'italic', u: 'underline', s: 'strike' };
const ENTITIES = new Map(Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', lrm: '\u200e', rlm: '\u200f' }));
const decodeEntities = text => text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, decimal, hex, name) => {
  const code = decimal ? Number(decimal) : Number.parseInt(hex, 16);
  return name ? ENTITIES.get(name) ?? whole : code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
});
// SRT files can hold style commands of ASS, which players know, such as {\pos(160,60)} or {\fad(200,200)}. In an ASS file
// they keep working. A private character that the text does not have stands for each until the text around it is written.
// The writer sets the place and looks such as italics itself.
const commandsOf = block => block.slice(1, -1).replace(/\\(?:an?\d+|[bius]\d+)(?![\w.])/g, '');
function standFor(command, commands, text) {
  let code = 0xf0000 + commands.size, mark;
  do mark = String.fromCodePoint(code++); while (text.includes(mark) || commands.has(mark));
  commands.set(mark, command);
  return mark;
}
// `commands`, a map from such characters to commands, collects them. Without it they are left out.
function markedPieces(text, format, commands) {
  const pieces = [], open = { bold: 0, italic: 0, underline: 0, strike: 0 };
  const add = value => { if (value) pieces.push({ text: format === 'VTT' ? decodeEntities(value) : withoutJoiners(value), ...Object.fromEntries(Object.entries(open).map(([key, depth]) => [key, depth > 0])) }); };
  let from = 0;
  for (const match of text.matchAll(cueTags[format])) {
    add(text.slice(from, match.index));
    from = match.index + match[0].length;
    if (/^<br/i.test(match[0])) add('\n');
    // SRT files can hold style blocks of ASS, such as {\an8} or {\i1}.
    for (const [, key, on] of match[0].startsWith('{') ? match[0].matchAll(/\\(?:([bius])(\d+)|r(?![a-z]))/g) : []) {
      if (key) open[LOOKS[key]] = Number(on) ? 1 : 0;
      else for (const look in open) open[look] = 0;
    }
    const command = commands && match[0].startsWith('{') && commandsOf(match[0]);
    if (command) add(standFor(`{${command}}`, commands, text));
    const look = LOOKS[match[2]?.toLowerCase()];
    if (look) open[look] = Math.max(0, open[look] + (match[1] ? -1 : 1));
  }
  add(text.slice(from));
  return pieces;
}
const numpad = raw => { const [, an, old] = raw.match(/\\an([1-9])|\\a(\d+)/) || []; return an ? Number(an) : old ? { 5: 7, 6: 8, 7: 9, 9: 4, 10: 5, 11: 6 }[old] ?? (Number(old) || 2) : 0; };
// Place of a cue on the picture as on a number pad, where 2 is the usual one at the bottom.
function placeOf(cue, { format, ass }) {
  if (format === 'VTT') {
    const [, line, percent] = cue.settings.match(/(?:^|\s)line:(-?[\d.]+)(%?)/) || [];
    if (line === undefined || line < 0) return 2;
    return percent ? (line < 40 ? 8 : line <= 60 ? 5 : 2) : line < 8 ? 8 : 2;
  }
  if (format === 'SRT') return numpad(cue.text) || 2;
  const style = ass.styles.get(cue.style) || ass.styles.get('Default');
  return numpad(cue.raw) || (style?.legacy ? numpad(`\\a${(style.Alignment || '').trim()}`) : Number(style?.Alignment)) || 2;
}
function piecesOf(cue, subtitles, commands) {
  if (subtitles.format !== 'ASS') return markedPieces(cue.text, subtitles.format, subtitles.format === 'SRT' ? commands : undefined);
  const { styles } = subtitles.ass;
  return cueLines(cue.raw, styles.get(cue.style) || styles.get('Default'), styles).flatMap((line, i) => [...(i ? [{ text: '\n' }] : []), ...line]);
}
// SRT has no spelling for text that looks like a tag, such as <i>. An invisible word joiner makes it text.
// In ASS a word joiner keeps a backslash in the text apart from the sign after it, and a brace apart from a backslash,
// because many programs take {\ for the start of a command.
const WRITERS = {
  SRT: { looks: 'bius', open: key => `<${key}>`, close: key => `</${key}>`, text: value => value.replace(cueTags.SRT, found => found[0] + '\u2060' + found.slice(1)), place: at => `{\\an${at}}` },
  VTT: { looks: 'biu', open: key => `<${key}>`, close: key => `</${key}>`, text: value => value.replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]), place: () => '' },
  ASS: { looks: 'bius', open: key => `{\\${key}1}`, close: key => `{\\${key}0}`, text: value => value.replace(/\\(?=[Nnh{}])/g, '\\\u2060').replace(/[{}]/g, '\\$&').replaceAll('\n', '\\N').replace(/\{(?=\\)/g, '{\u2060'), place: at => `{\\an${at}}` },
};
function writeText(pieces, target, place) {
  const { looks, open, close, text } = WRITERS[target], joined = [];
  for (const piece of pieces) {
    const keys = [...looks].filter(key => piece[LOOKS[key]]).join('');
    if (joined.at(-1)?.keys === keys || (joined.length && !piece.text.trim())) joined.at(-1).text += piece.text;
    else joined.push({ keys, text: piece.text });
  }
  // An empty line would end the cue.
  const whole = joined.map(piece => ({ ...piece, text: target === 'ASS' ? piece.text : piece.text.replace(/\n(?:[ \t]*\n)+/g, '\n') }));
  // A tag stays open as long as the look goes on.
  const now = [];
  let out = place === 2 ? '' : WRITERS[target].place(place);
  const tag = value => { out += (target === 'ASS' && out.endsWith('\\') ? '\u2060' : '') + value; };
  for (const piece of [...whole, { keys: '', text: '' }]) {
    const keys = [...piece.keys], kept = now.findIndex(key => !keys.includes(key));
    if (kept >= 0) tag(now.splice(kept).reverse().map(close).join(''));
    for (const key of keys) if (!now.includes(key)) { now.push(key); tag(open(key)); }
    out += text(piece.text);
  }
  return out;
}

// ---- Writing ----

const HEAD = `[Script Info]
Title: Converted subtitles
ScriptType: v4.00+

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
const writeSrt = cues => cues.map(({ start, end, settings, text }, i) => `${i + 1}\n${clock(start, ',')} --> ${clock(end, ',')}${settings ? ' ' + settings : ''}\n${text}`).join('\n\n') + '\n';
const vttCue = ({ id, start, end, settings, text }) => `${id ? id + '\n' : ''}${clock(start, '.')} --> ${clock(end, '.')}${settings ? ' ' + settings : ''}\n${text}`;
// A WebVTT file with nothing but its cues. The media engine stops reading at anything else, such as a block with styles or
// regions or a cue whose time is misspelled. `source` is the text of the file or the list of its cues, and `textOf` can
// change the text of the cues.
export const bareVtt = (source, textOf = cue => cue.text) => 'WEBVTT\n\n' + (Array.isArray(source) ? source : readSubtitles(source, '.vtt').cues).map(cue => vttCue({ ...cue, text: textOf(cue) })).join('\n\n') + '\n';
// Whether a WebVTT file sets colors or places for its cues in blocks of their own, which other formats cannot take over.
export const hasStyleBlocks = (source, name = '') => { const { format, parts } = readSubtitles(source, name); return format === 'VTT' && parts.some(part => typeof part === 'string' && /^\s*(?:WEBVTT.*\n(?:.*\n)*?)?(?:STYLE|REGION)[ \t]*(?:\n|$)/.test(part)); };
// What burning in or storing this file leaves out, as sentences. `missing` counts cues that the media engine did not take.
export const subtitleNotes = (source, name = '', missing = 0) => {
  const count = readSubtitles(source, name).unread + missing;
  return [
    hasStyleBlocks(source, name) && 'The colors and places that this WebVTT file sets in STYLE and REGION blocks were left out.',
    count > 0 && `Left out ${count} cue${count > 1 ? 's' : ''} whose times could not be read.`,
  ].filter(Boolean);
};
// The text of an SRT cue with an end for each tag that has none.
function closeTags(text) {
  const open = [];
  for (const [, end, name] of text.matchAll(cueTags.SRT)) {
    const key = name?.toLowerCase();
    if (!key) continue;
    if (!end) open.push(key);
    else if (open.includes(key)) open.splice(open.lastIndexOf(key), 1);
  }
  return text + open.reverse().map(key => `</${key}>`).join('');
}
// The text of an ASS cue without its drawings, which are lists of points between {\p1} and {\p0}.
function withoutDrawings(raw) {
  if (!/\\p[1-9]/.test(raw)) return raw;
  let drawing = false;
  return raw.split(/((?<!\\)\{[^}]*\})/).filter((part, i) => {
    if (i % 2) for (const [, scale] of part.matchAll(/\\p(\d+)/g)) drawing = Number(scale) > 0;
    return i % 2 || !drawing;
  }).join('');
}
const wordsOf = (cue, subtitles) => piecesOf(cue, subtitles).map(piece => piece.text).join('').trim();
const isDrawn = ({ format, cues }) => format === 'ASS' && cues.some(cue => /\\p[1-9]/.test(cue.raw));
// Whether an ASS file shows nothing but drawings, which other formats cannot hold.
export function onlyDrawings(source, name = '') {
  const subtitles = readSubtitles(source, name);
  return isDrawn(subtitles) && !subtitles.cues.some(cue => cue.end > cue.start && wordsOf(cue, subtitles));
}
// An ASS file without its drawings and the cues that hold nothing else, for formats that would show their points as text.
export function leaveOutDrawings(source, name = '') {
  const subtitles = readSubtitles(source, name);
  if (!isDrawn(subtitles)) return source;
  const { lines, cues } = subtitles.ass, drawn = new Map(cues.filter(cue => /\\p[1-9]/.test(cue.raw)).map(cue => [cue.at, cue]));
  return lines.flatMap((line, at) => { const cue = drawn.get(at); return !cue ? [line] : wordsOf(cue, subtitles) ? [line.replace(cue.raw, () => withoutDrawings(cue.raw))] : []; }).join('\n');
}
// A text track of an MP4 file shows one text at a time: a cue ends where the next one begins, and of two that begin together
// the first is never seen. This splits the cues of an SRT or ASS file where they overlap and puts the texts of the common time
// into one, those at the top of the picture first. A cue that is there twice counts once, as in the media engine. Drawings of
// ASS files are left out, because their points would be shown as text. A file without overlaps and drawings stays as it is.
export function joinOverlaps(source, name = '') {
  const subtitles = readSubtitles(source, name), { format, cues, ass } = subtitles, drawn = isDrawn(subtitles);
  const words = new Map(cues.map(cue => [cue, wordsOf(cue, subtitles)])), seen = new Set();
  const isNew = ({ start, end, text }) => { const key = [start, end, text.trim()].join(), known = seen.has(key); seen.add(key); return !known; };
  const shown = cues.filter(cue => cue.end > cue.start && words.get(cue) && (format === 'ASS' || isNew(cue)));
  let last = 0;
  if (!drawn && !shown.toSorted((a, b) => a.start - b.start).some(({ start, end }) => { const early = start < last; last = Math.max(last, end); return early; })) return source;
  const row = new Map(shown.map(cue => [cue, Math.ceil(placeOf(cue, subtitles) / 3)])), joined = [];
  for (const { from, to, cues: together } of cueSpans(shown)) {
    if (!together.length) continue;
    // Signs in ASS files are often the same text several times, for its outline, shadow and letters.
    const parts = together.toSorted((a, b) => row.get(b) - row.get(a)).filter((cue, i, all) => format !== 'ASS' || all.findIndex(other => words.get(other) === words.get(cue)) === i);
    // The looks of one text end where the next one begins. For \r alone the media engine would leave italics on.
    const text = format === 'ASS' ? parts.map(({ raw, style }, i) => (i ? `\\N{\\b0\\i0\\u0\\r${style}}` : '') + withoutDrawings(raw)).join('') : parts.map(cue => closeTags(cue.text)).join('\n');
    const before = joined.at(-1);
    if (before?.end === from && before.text === text && before.together.some(cue => together.includes(cue))) Object.assign(before, { end: to, together });
    else joined.push({ ...parts[0], start: from, end: to, text, together });
  }
  if (format !== 'ASS') return writeSrt(joined);
  const lines = joined.map(({ start, end, text, columns, values }) => 'Dialogue: ' + values.map((value, i) => ({ Start: clock(start, '.', true), End: clock(end, '.', true), Text: text })[columns[i]] ?? value).join(','));
  const old = new Set(ass.cues.map(cue => cue.at)), first = Math.min(...old);
  return ass.lines.flatMap((line, at) => at === first ? lines : old.has(at) ? [] : [line]).join('\n');
}
// Only the lines with changed times are written anew. `time` returns the new milliseconds for old ones, or is null.
function rewriteAss({ lines, cues, comments }, time, speed, keep) {
  const changed = new Map();
  for (const { at } of cues) if (!keep.has(at)) changed.set(at, null);
  for (const { at, columns, values, ...cue } of [...cues, ...comments]) {
    const [start, end] = [cue.start, cue.end].map(seconds => Math.max(0, time ? time(seconds * 1000) : seconds * 1000));
    if (time && start >= 0 && end >= 0 && !changed.has(at)) changed.set(at, lines[at].match(/^\s*\w+\s*:\s*/)[0] + values.map((value, i) => columns[i] === 'Start' ? clock(start, '.', true) : columns[i] === 'End' ? clock(end, '.', true) : value).join(',').replace(KARAOKE, (_, name, length) => name + Math.round(length / speed)));
  }
  return lines.map((line, at) => changed.has(at) ? changed.get(at) : line).filter(line => line !== null).join('\n').replace(/\n*$/, '\n');
}
// What the target cannot take over from the texts of the cues.
function leftBehind({ format, cues }, target) {
  const all = cues.map(cue => cue.raw ?? cue.text).join('\n');
  const commands = target !== 'ASS' && format !== 'VTT' ? (all.match(/\{[^{}]*\\[^{}]+\}/g) || []).join('') : '';
  return [
    (/<font\s|<c\./i.test(all) || /\\(?:\d?c&|fn|fs\d)/i.test(commands)) && 'colours and fonts',
    /\\(?:pos|move)\s*\(/.test(commands) && 'exact positions',
    /\\(?:move|fade?|t)\s*\(|\\[kK][fo]?\d/.test(commands) && 'fades, movement and karaoke timing',
    format === 'VTT' && /<v[.\s]/.test(all) && 'speaker names',
    format === 'ASS' && target !== 'ASS' && /\\p[1-9]/.test(all) && 'drawings',
  ].filter(Boolean);
}
// How long a word of a song is marked, in hundredths of a second
const KARAOKE = /(\\(?:[kK]|kf|ko))(\d+)/g;
// Converts a subtitle file to 'SRT', 'VTT' or 'ASS' and moves all times by `shift` milliseconds, then divides them by
// `speed`. Cues that would end at or before 0 or begin at or after `until` are left out. Returns { text, count, dropped, unread, lost }: the new file, the number of cues in it, of
// cues left out and of cues without readable times, and the kinds of styling that did not fit in.
export function convertSubtitles(source, { name = '', target, shift = 0, speed = 1, until = Infinity }) {
  const subtitles = readSubtitles(source, name);
  const { format, cues, unread } = subtitles;
  if (!cues.length) throw new Error('No subtitle cues were found in this file.');
  const isMoved = shift !== 0 || speed !== 1 || until < Infinity, time = ms => Math.min(until, (ms + shift) / speed);
  const kept = cues.filter(cue => !isMoved || ((cue.end + shift) / speed > 0 && (cue.start + shift) / speed < until));
  if (!kept.length) throw new Error('With this shift every cue would end before the start of the video, so nothing would be left. Choose a smaller shift.');
  const moved = kept.map(cue => ({ ...cue, start: Math.max(0, time(cue.start)), end: time(cue.end) }));
  const report = { count: kept.length, dropped: cues.length - kept.length, unread, lost: format === target ? [] : leftBehind(subtitles, target) };
  if (format === target) {
    if (format === 'SRT') return { text: writeSrt(moved), ...report };
    if (format === 'ASS') return { text: rewriteAss(subtitles.ass, isMoved ? time : null, speed, new Set(kept.map(cue => cue.at))), ...report };
    const shifted = new Map(kept.map((cue, i) => [cue, {
      ...moved[i],
      // Times inside the text say when each word appears.
      text: cue.text.replace(new RegExp(`<(${CLOCK})>`, 'g'), (_, time) => `<${clock((milliseconds(time) + shift) / speed, '.')}>`),
    }]));
    const parts = subtitles.parts.map(part => typeof part === 'string' ? part : shifted.get(part) && vttCue(shifted.get(part))).filter(part => part !== undefined);
    return { text: (/^\s*WEBVTT/.test(parts[0]) ? '' : 'WEBVTT\n\n') + parts.join('\n\n') + '\n', ...report };
  }
  let struck = 0; // WebVTT has no tag for it.
  let converted = moved.map(cue => {
    const place = placeOf(cue, subtitles), commands = target === 'ASS' ? new Map() : undefined, pieces = piecesOf(cue, subtitles, commands);
    if (target === 'VTT' && !struck && pieces.some(piece => piece.strike && piece.text.trim())) struck = report.lost.push('strikethrough');
    return { start: cue.start, end: cue.end, settings: target === 'VTT' ? (place > 6 ? 'line:0' : place > 3 ? 'line:50%' : '') : '', text: writeText(pieces, target, place).replace(/[\u{f0000}-\u{10ffff}]/gu, char => commands?.get(char) ?? char) };
  });
  // ASS files need not be in the order of time, and drawings leave nothing.
  if (format === 'ASS') {
    converted = converted.filter((cue, i) => cue.text || !/\\p[1-9]/.test(moved[i].raw)).sort((a, b) => a.start - b.start);
    if (!converted.length) throw new Error('This file holds only drawings and no text.');
    report.count = converted.length;
  }
  const text = target === 'SRT' ? writeSrt(converted)
    : target === 'VTT' ? 'WEBVTT\n\n' + converted.map(vttCue).join('\n\n') + '\n'
    : HEAD + converted.map(({ start, end, text }) => `Dialogue: 0,${clock(start, '.', true)},${clock(end, '.', true)},Default,,0,0,0,,${text}\n`).join('');
  return { text, ...report };
}
