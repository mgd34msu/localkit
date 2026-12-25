// What a tool's result says in text and what it passes on to the next tool.
import { byteOrderMark, decodeFile, decodeText, isUtf8 } from './decode.js';
import { controlShare, readTypes } from './file-routing.js';
import { isNested, stringifyJSON } from './numbers.js';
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

// Whether the lines of a text stand in columns, as in a hex dump, a table drawn with letters or the output of ls. When they
// break at the edge of the page, nothing stands below each other any more. A column begins behind two spaces or at a line
// that is drawn with | + or box characters, at the same place in most lines.
export function standsInColumns(text) {
  const lines = text.split('\n', 500).filter(line => line.trim());
  if (lines.length && lines.every(line => /^[\da-f]{6,}:? +(?:[\da-f]{2,4} +){2}/i.test(line))) return true;
  const starts = new Map();
  for (const line of lines) for (const { index, 0: found } of line.slice(0, 1000).matchAll(/(?<=\S) {2,}(?=\S)|(?<!^)[|+\u2500-\u257f]/g)) {
    const at = index + (found[0] === ' ' ? found.length : 0);
    starts.set(at, (starts.get(at) || 0) + 1);
  }
  return lines.length > 1 && Math.max(0, ...starts.values()) >= lines.length * .7;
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
  return new File([blob], file.name, { type: typed ? blob.type : TYPES[file.name.split('.').pop().toLowerCase()] || 'application/octet-stream' });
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
  return decodeFile(bytes);
}

// The files that a table lists by name in its first column, as tools that unpack or convert files do, or null when it is
// about something else. Those tools put more than five files into one ZIP.
async function listedFiles({ rows }, files) {
  const lastPart = name => String(name ?? '').split('/').at(-1), names = new Set(rows.map(row => lastPart(row[0])));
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
  const notes = [result?.note, ...[result?.notes ?? []].flat(), ...(result?.files || []).map(file => file?.note)].filter(Boolean).map(String);
  const skipped = (result?.skipped || []).map(entry => typeof entry === 'string' ? { input: entry, reason: '' } : { input: String(entry.input ?? ''), reason: String(entry.reason ?? '') });
  return { notes, skipped };
}
