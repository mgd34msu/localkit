// What a tool's result says in text and what it passes on to the next tool.
import { byteOrderMark, decodeFile, isUtf8 } from './decode.js';
import { stringifyJSON } from './numbers.js';
import { tableText } from './tables.js';

// The result as text, or null when it has none (only files, a picture or a rendered page).
export function resultText(result) {
  if (typeof result === 'string') return result;
  if (!result || typeof result !== 'object') return null;
  if (result.text != null) return String(result.text);
  if (result.table) return tableText(result.table.headers, result.table.rows);
  if (result.tree !== undefined) return stringifyJSON(result.tree, 2);
  if (result.stats) return Object.entries(result.stats).map(([key, val]) => key + ': ' + val).join('\n');
  if (result.diff) return result.diff.map(part => part.value).join('');
  if (result.swatches) return result.swatches.join('\n');
  return null;
}

// Something like a date. holdsDates() in ics.js reads the text and says whether it is one.
export const anyDate = /\d{4}-\d\d-\d\d|\d{1,2}([/-])\d{1,2}\1\d{2}|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d(?:st|nd|rd|th)?\s+(?:of\s+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?,?\s+\d{4}/i;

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
const isBinaryType = type => /^(?:audio|video|font)\/|^image\/(?!svg)|\/(?:pdf|zip|gzip)$/.test(type);
// Binary formats fail here because of a zero byte or because they are not UTF-8.
export async function isTextFile(file) {
  if (isBinaryType(file.type)) return false;
  const start = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  if (start.includes(0)) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(start, { stream: true }); return true; }
  catch { return false; }
}
// The text of a file in any encoding, or null if it does not hold text or is longer than 25 MB.
export async function fileText(file) {
  if (file.size > TEXT_LIMIT || isBinaryType(file.type)) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!byteOrderMark(bytes)[0]) {
    const plain = await isTextFile(file);
    if (!plain && bytes.subarray(0, 4096).some(byte => byte < 9 || (byte > 13 && byte < 32 && byte !== 27))) return null;
    // Something else can follow a start of plain text. Zero bytes in a damaged log are no reason to refuse it.
    if (plain && bytes.includes(0) && !isUtf8(bytes)) return null;
  }
  return decodeFile(bytes);
}

// What the next tool in a chain or recipe receives: `files`, and `text` or null. A result whose content is only
// in files hands over the content of its text files. If they are pictures, PDFs or too long, it hands over no text,
// not their names or the figures about them.
export async function handover(output) {
  const files = (output?.files || []).filter(file => file instanceof File || file?.blob).map(asFile);
  const names = files.map(file => file.name).join('\n');
  const onlyInFiles = files.length > 0 && [undefined, null, names].includes(output.text) && !output.table && output.tree === undefined;
  if (!onlyInFiles) return { files, text: resultText(output) };
  const readable = [];
  if (files.reduce((sum, file) => sum + file.size, 0) <= TEXT_LIMIT) {
    for (const file of files) readable.push(await fileText(file));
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
