// What a tool's result says in text and what it passes on to the next tool.
import { byteOrderMark, decodeChosen, decodeNamed, decodeText, isUtf8 } from './decode.js';
import { controlShare, readTypes } from './file-routing.js';
import { isNested, stringifyJSON } from './numbers.js';
import { oneStop } from './studio.js';
import { tableText } from './tables.js';
import { localDateTime } from '../tools/schema.js';

// Dates come from the clock of a camera or another device that states no zone, so they are written as they stand in the file.
export const dateText = date => Number.isNaN(date.getTime()) ? 'Invalid date' : localDateTime(date).replace('T', ' ');
// The same data with such texts for its dates. JSON would write them as times in UTC.
function withDateTexts(value) {
  if (value instanceof Date) return dateText(value);
  if (!isNested(value)) return value;
  const entries = Object.entries(value), written = entries.map(([key, item]) => [key, withDateTexts(item)]);
  if (written.every(([, item], i) => item === entries[i][1])) return value;
  return Array.isArray(value) ? written.map(([, item]) => item) : Object.fromEntries(written);
}

// A comparison as text. Whole lines are written as diff -u and Git do, with " ", "-" or "+" in front of each. When only a part
// of a line has changed, it is marked in its place, as "git diff --word-diff" does: Pay [-100-]{+250+} euros.
export function diffText(parts) {
  if (!parts.some(part => part.added || part.removed)) return parts.map(part => part.value).join('');
  // Only the last part of each text can end without a line break.
  let before = false, after = false, wholeLines = true;
  for (const { added, removed, value } of [...parts].reverse()) {
    if (!value.endsWith('\n') && (before && !added || after && !removed)) wholeLines = false;
    before ||= !added;
    after ||= !removed;
  }
  if (!wholeLines) return parts.map(({ added, removed, value }) => added ? `{+${value}+}` : removed ? `[-${value}-]` : value).join('');
  return parts.flatMap(({ added, removed, value }) => value.replace(/\n$/, '').split('\n').map(line => (added ? '+' : removed ? '-' : ' ') + line)).join('\n');
}

// The result as text, or null when it has none (only files, a picture or a rendered page).
export function resultText(result) {
  if (typeof result === 'string') return result;
  if (!result || typeof result !== 'object') return null;
  if (result.text != null) return String(result.text);
  if (result.table) return tableText(result.table.headers, result.table.rows);
  if (result.tree !== undefined) return stringifyJSON(withDateTexts(result.tree), 2);
  if (result.diff) return diffText(result.diff);
  if (result.stats) return Object.entries(result.stats).map(([key, val]) => key + ': ' + val).join('\n');
  if (result.swatches) return result.swatches.join('\n');
  return null;
}

// Whether the lines are a hex dump: an offset, as many bytes as lie between it and the next one, and often the same bytes
// as characters. A single line has no next offset, so it needs the characters.
function isHexDump(lines) {
  // A * stands for lines that are left out because they repeat the one before.
  const rows = lines.filter(line => line !== '*'), offsets = rows.map(row => parseInt(/^[\da-f]{6,16}(?=[:h]? |$)/i.exec(row)?.[0], 16));
  if (offsets.some(Number.isNaN) || rows.some(row => row.length > 400)) return false;
  const holds = (row, count, least) => count > 0 && count <= 64 && new RegExp(String.raw`^[\da-f]+[:h]? +(?:[\da-f]{2} {0,2}){${count}} *(?! )\|?.{${least},${count}}\|? *$`, 'i').test(row);
  // The characters can look like bytes as well, so every number of bytes is tried.
  if (rows.length === 1) return Array.from({ length: 64 }, (_, i) => i + 1).some(count => holds(rows[0], count, 1));
  return rows.length > 1 && rows.slice(0, -1).every((row, i) => holds(row, Math.min(offsets[1] - offsets[0], offsets[i + 1] - offsets[i]), 0));
}
// Whether the lines are a picture made of characters: all of the same length without a letter or digit, or block letters.
const isPicture = lines => lines.length > 1 && lines.every(line => line.length <= 1000 && !/[\p{L}\p{N}]/u.test(line))
  && (lines.every(line => line.length === lines[0].length) || lines.every(line => /^[\s#\u2580-\u259f]+$/.test(line)));
// Whether the lines of a text stand in columns, as in a hex dump, a table drawn with letters, the output of kubectl get or
// a picture made of characters. When they break at the edge of the page, nothing stands below each other any more. A column
// begins behind two spaces or at a line that is drawn with | + or box characters, at the same place in most lines.
export function standsInColumns(text) {
  const all = text.split('\n', 500).map(line => line.replace(/\r$/, '')).filter(line => line.trim());
  if (all.length && (isHexDump(all) || isPicture(all))) return true;
  // The same line twice says nothing about columns.
  const lines = [...new Set(all)].map(line => line.slice(0, 1000)), places = new Map();
  if (lines.length < 2) return false;
  for (const line of lines) for (const { index, 0: found } of line.matchAll(/(?<=\S) {2,}(?=\S)|(?<!^)[|+\u2500-\u257f]/g)) {
    const drawn = found[0] !== ' ';
    // The number or mark of a list item is no column.
    if (!drawn && /^\s*(?:[-*+\u2022\u2013]|\(?(?:\d+|[a-z])[.)])$/i.test(line.slice(0, index))) continue;
    const at = index + (drawn ? 0 : found.length), place = places.get(at) || { lines: 0, last: 0, drawn: 0, widths: new Set() };
    places.set(at, place);
    place.lines++;
    if (drawn) { place.drawn++; if (at === line.length - 1) place.last++; } else place.widths.add(found.length);
  }
  const most = count => count >= lines.length * .7, columns = [...places.values()].filter(place => most(place.lines)), drawn = columns.filter(place => most(place.drawn));
  // A line at the right edge or several columns make a table, however long its cells are.
  if (columns.length > 2 || drawn.length > 1 || drawn.some(place => most(place.last))) return true;
  // Spaces fill a column up, so their number differs. Behind a label or a sentence it is always the same.
  if (columns.length < 2 && !drawn.length && !columns.some(place => place.widths.size > 1)) return false;
  // Sentences behind a name or a time are read as text, which breaks.
  const sentence = line => line.split(/ {2,}|[|\u2500-\u257f]/).some(cell => cell.length > 80 && cell.split(' ').length > 8);
  return lines.filter(sentence).length < lines.length / 2;
}

// Something like a date: it lets through every form that readDates() in extract-values.js reads. holdsDates() in ics.js loads that
// and says whether it is one. Of the names of months in ten languages only the beginnings stand here.
const DAY_MARK = '(?:\\.|er|\\.?[ºª°]|o|:?e|:a)?', MONTH_START = '(?:j|f|m|a[pbvgou]|s[tei]|o[ckut]|n|d|gen|giu|gru|ene|lu[tg]|li[ps]|kw|cz|wr|pa)';
export const anyDate = new RegExp([
  String.raw`\d{4}-\d\d-\d\d`, String.raw`\d{1,2}([/\-])\d{1,2}\1\d{2}`,
  String.raw`[12]\d{3}([/.])\d{1,2}\2\d{1,2}(?!\d|\.\d)`, String.raw`(?<![a-z\d.])\d{1,2}\.[ \u00a0\u202f]?(?:0?[1-9]|1[0-2])\.[ \u00a0\u202f]?[12]\d{3}(?!\d|\.\d)`,
  String.raw`\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}`,
  String.raw`\d(?:(?:st|nd|rd|th)?\s+(?:of\s+)?|${DAY_MARK}\s*(?:d[eo]\s+)?)${MONTH_START}[\p{L}\p{M}]*\.?,?\s+(?:del?\s+)?\d{4}`,
].join('|'), 'iu');

// Decrypted and unpacked files often come without a type. Tools and Studios choose what they accept by it.
const TYPES = {
  __proto__: null,
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml', tif: 'image/tiff', tiff: 'image/tiff',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac',
  pdf: 'application/pdf', json: 'application/json', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', html: 'text/html',
};
// More types to show for a file that comes without one. Browsers give none to some files, such as those of a folder in Firefox.
const MORE_TYPES = {
  __proto__: null,
  xml: 'application/xml', zip: 'application/zip', gz: 'application/gzip', tgz: 'application/gzip', tar: 'application/x-tar', '7z': 'application/x-7z-compressed', rar: 'application/vnd.rar', iso: 'application/x-iso9660-image',
  htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', markdown: 'text/markdown', log: 'text/plain', tsv: 'text/tab-separated-values', yaml: 'application/yaml', yml: 'application/yaml', ics: 'text/calendar', vcf: 'text/vcard', eml: 'message/rfc822', rtf: 'application/rtf', epub: 'application/epub+zip', sqlite: 'application/vnd.sqlite3',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet', odp: 'application/vnd.oasis.opendocument.presentation', doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
  heic: 'image/heic', ico: 'image/x-icon', psd: 'image/vnd.adobe.photoshop', opus: 'audio/ogg', aac: 'audio/aac', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
};
// The type that the ending of a file name stands for, or ''.
export function typeOfName(name) {
  const ending = /[^/]\.([^./]+)$/.exec(name)?.[1].toLowerCase();
  return TYPES[ending] || MORE_TYPES[ending] || '';
}
function asFile(file) {
  const blob = file.blob || file;
  const typed = blob.type && blob.type !== 'application/octet-stream';
  if (file instanceof File && typed) return file;
  // The date of a file from an archive stays, as in packageFiles().
  const lastModified = Number.isFinite(file.time) ? file.time : blob.lastModified ?? Date.now();
  return new File([blob], file.name, { type: typed ? blob.type : TYPES[file.name.split('.').pop().toLowerCase()] || 'application/octet-stream', lastModified });
}
export const TEXT_LIMIT = 25 * 1024 ** 2;
// The text of a file in any encoding, or null if it does not hold text or is longer than 25 MB. The content decides, not the
// type: browsers derive that from the name, and .ts and .mod are endings of films and sounds as well.
export async function fileText(file) {
  if (file.size > TEXT_LIMIT || file.size && !(await readTypes(file)).includes('txt')) return null;
  const bytes = new Uint8Array(await file.arrayBuffer()), zero = bytes.indexOf(0);
  // Something else can follow a start of plain text. Zero bytes in a damaged log are no reason to refuse it.
  if (zero >= 0 && !byteOrderMark(bytes)[0] && !isUtf8(bytes) && !/^utf-(?:16|32)/.test(decodeText(bytes).encoding)
    && controlShare(bytes.subarray(zero).filter(Boolean)) >= 0.02) return null;
  return decodeChosen(file, bytes, decodeNamed).text;
}

// The files that a table lists by name in its first column, as tools that unpack or convert files do, or null when it is
// about something else. Those tools put more than five files into one ZIP. The table has the names of the archive, and the
// files those that Windows accepts, so both are compared in the way that namesOnly() in tools/files.js writes them.
// The tools that rename files list old and new names, and that list is their result.
async function listedFiles({ headers, rows }, files) {
  if (headers?.[0] === 'Original') return null;
  const lastPart = name => String(name ?? '').split(/[/\\]/).at(-1).replace(/[<>:"|?*\u0000-\u001f]/g, '_'), names = new Set(rows.map(row => lastPart(row[0])));
  const list = files => files.some(file => names.has(lastPart(file.name))) ? files : null;
  if (list(files) || files.length !== 1 || !/\.zip$/i.test(files[0].name)) return list(files);
  const { BlobWriter } = await import('@zip.js/zip.js');
  const zip = await (await import('./zip.js')).openZip(files[0]);
  try {
    const entries = zip.entries.filter(entry => !entry.directory);
    if (!list(entries.map(entry => ({ name: entry.filename }))) || entries.some(entry => entry.encrypted)) return null;
    // Too long to be handed over as text.
    if (entries.reduce((sum, entry) => sum + entry.uncompressedSize, 0) > TEXT_LIMIT) return files;
    const unpacked = [];
    for (const entry of entries) unpacked.push(asFile({ name: entry.filename, blob: await entry.getData(new BlobWriter(), { useWebWorkers: false }) }));
    return unpacked;
  } finally { await zip.close(); }
}

// What the next tool in a chain or recipe receives: `files`, and `text` or null. A result whose content is only
// in files hands over the content of its text files, also when a table lists them. If they are pictures, PDFs or too long,
// it hands over no text, not their names or the figures about them.
export async function handover(output) {
  const files = (output?.files || []).filter(file => file instanceof File || file?.blob).map(asFile);
  const names = files.map(file => file.name).join('\n');
  const onlyInFiles = files.length > 0 && [undefined, null, names].includes(output.text) && output.tree === undefined;
  const contents = onlyInFiles && (output.table ? await listedFiles(output.table, files) : files);
  if (!contents) return { files, text: resultText(output) };
  const readable = [];
  if (contents.reduce((sum, file) => sum + file.size, 0) <= TEXT_LIMIT) {
    for (const file of contents) readable.push(await fileText(file));
  }
  const texts = readable.filter(text => text !== null);
  return { files, text: texts.length ? texts.join('\n') : resultText({ diff: output.diff, swatches: output.swatches }) };
}

// Lines to show above a result: `note` and `notes` as given, the `note` of a file such as a ZIP that had to rename something, and `skipped` as a heading with its entries.
export function resultNotes(result) {
  const notes = [result?.note, ...[result?.notes ?? []].flat(), ...(result?.files || []).map(file => file?.note)].filter(Boolean).map(note => oneStop(String(note)));
  const skipped = (result?.skipped || []).map(entry => typeof entry === 'string' ? { input: entry, reason: '' } : { input: String(entry.input ?? ''), reason: String(entry.reason ?? '') });
  return { notes, skipped };
}
