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

// Decrypted and unpacked files often come without a type. Tools and Studios choose what they accept by it.
const TYPES = {
  __proto__: null,
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml', tif: 'image/tiff', tiff: 'image/tiff',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac',
  pdf: 'application/pdf', json: 'application/json', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', html: 'text/html',
};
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

// Lines to show above a result: `note` and `notes` as given, and `skipped` as a heading with its entries.
export function resultNotes(result) {
  const notes = [result?.note, ...[result?.notes ?? []].flat()].filter(Boolean).map(String);
  const skipped = (result?.skipped || []).map(entry => typeof entry === 'string' ? { input: entry, reason: '' } : { input: String(entry.input ?? ''), reason: String(entry.reason ?? '') });
  return { notes, skipped };
}
