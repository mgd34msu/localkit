// Where a file goes: what its name and its first bytes say about its type, which tools take it, and which field of a
// tool receives it. Nothing here touches the page, so Node can test it.
import { byteOrderMark, decodeText, isWide } from './decode.js';
import { isTar } from './tar.js';

// 'backup.tar.gz' gives ['tar.gz', 'gz']. A name without a dot, such as Dockerfile, counts as a type itself.
export function nameTypes(name) {
  const parts = String(name || '').toLowerCase().split('.').filter(Boolean);
  if (parts.length < 2) return [parts[0] || ''];
  return parts.length > 2 ? [parts.slice(-2).join('.'), parts.at(-1)] : [parts.at(-1)];
}

// Endings that mean the same type. A rule or a default tool for one of them counts for the others. A .tgz file is a .gz
// file as well, but not every .gz file holds an archive.
const SAME = Object.fromEntries([['jpg', 'jpeg', 'jpe', 'jfif'], ['tif', 'tiff'], ['heic', 'heif'], ['sqlite', 'sqlite3', 'db'], ['parquet', 'pq'], ['tgz', 'tar.gz'], ['mp4', 'm4v'], ['mpg', 'mpeg'], ['ogg', 'oga', 'opus'], ['mid', 'midi'], ['htm', 'html'], ['yml', 'yaml'], ['md', 'markdown']]
  .flatMap(types => types.map(type => [type, types])));
const sameTypes = type => [...new Set([type, ...(Object.hasOwn(SAME, type) ? SAME[type] : []), ...(type === 'tgz' ? ['gz'] : [])])];

const ascii = (bytes, from = 0, to = bytes.length) => String.fromCharCode(...bytes.subarray(from, to));
// Version, layer, bit rate and sampling rate of an MPEG frame. Only Layer III is MP3. The mark at the start of UTF-16
// text (ff fe) reads as Layer I.
const isMp3 = ([first, second, third]) => first === 0xff && (second & 0xe6) === 0xe2 && (second & 0x18) !== 0x08 && (third & 0xf0) !== 0xf0 && (third & 0x0c) !== 0x0c;
const isClean = bytes => Boolean(byteOrderMark(bytes)[0]) || bytes.length > 0 && !/[\0-\x08\x0e-\x1a\x1c-\x1f\x7f-\x84\x86-\x9f]/.test(decodeText(bytes).text);
// The share of control characters that ordinary text does not have. About a tenth of the bytes of packed data are such.
export const controlShare = bytes => bytes.reduce((sum, byte) => sum + (byte < 9 || byte > 13 && byte < 32 && byte !== 27), 0) / (bytes.length || 1);
const hasOnlyZeros = bytes => { const rest = bytes.filter(Boolean); return !controlShare(rest) && rest.length * 2 >= bytes.length; };
// Some texts hold control characters: messages with fields divided by them, lists divided by zero bytes, damaged logs.
// Any few bytes can look like letters of UTF-16, so a short file counts as that only with basic letters or with the mark of
// such texts, if nothing in it is damaged. In a short file one stray zero byte is already more than a tenth.
function isText(bytes) {
  let isWhole = true; // `stream` allows a character that is cut off at the end.
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true }); } catch { isWhole = false; }
  if (bytes.length < 32 && byteOrderMark(bytes)[0] && !/[\0-\x08\x0e-\x1a\x1c-\x1f\x7f-\x84\x86-\x9f\ufffd\uffff]/.test(decodeText(bytes).text)) return true;
  return controlShare(bytes) < (isWhole ? 0.1 : 0.02) || isWhole && (!bytes.includes(0) || hasOnlyZeros(bytes)) || (bytes.length >= 32 || bytes.includes(0) && !controlShare(bytes.filter(Boolean))) && isClean(bytes) || bytes.includes(0) && isWide(bytes);
}
// The two kinds of MPEG files. The stream of a camcorder has four more bytes in front of each part of 188.
const isMpegStream = bytes => [[0, 188], [4, 192]].some(([start, step]) => bytes.length > start + step * 2 && [0, 1, 2].every(part => bytes[start + part * step] === 0x47));
// The same in a recording that was cut anywhere: each part begins with this byte. In at least five parts that is no accident.
const isCutStream = bytes => [188, 192].some(step => {
  for (let start = 0; start < step && start + step * 4 < bytes.length; start++) {
    let at = start;
    while (at < bytes.length && bytes[at] === 0x47) at += step;
    if (at >= bytes.length) return true;
  }
  return false;
});
// Pictures of phones, films and sounds share a kind of file. Its first letters name the use, and those behind them what
// else it can be read as. Camera raw files (crx) are none of these.
function boxType(bytes) {
  const [size1, size2] = [bytes[2], bytes[3]], brand = ascii(bytes, 8, 12), all = brand + ascii(bytes, 16, Math.max(16, Math.min(bytes.length, 64, size1 * 256 + size2)));
  if (/^(?:avi[fs]|hei|hev|mif1|msf1)/.test(brand)) return /avi[fs]/.test(all) ? 'avif' : 'heic';
  return brand === 'crx ' ? 'cr3' : brand.startsWith('M4A') ? 'm4a' : brand.includes('qt') ? 'mov' : 'mp4';
}
// Whether a text is an SVG drawing: <svg> after any XML line, comments and DOCTYPE. Graphviz writes comments behind the
// DOCTYPE, and Illustrator writes entities into it. Each part is skipped once, so many comments take no longer.
export function isSvg(text) {
  const part = /\s*(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE\s+svg\b[^[>]*(?:\[[\s\S]*?\]\s*)?>)/iy, drawing = /\s*<svg[\s>]/iy;
  while (part.test(text)) drawing.lastIndex = part.lastIndex;
  return drawing.test(text);
}
const START = 2048;
// The types that the first bytes of a file show, the best one first. Text of any encoding gives 'txt'.
export function contentTypes(bytes) {
  const text = ascii(bytes, 0, 512), starts = (...codes) => codes.every((code, index) => bytes[index] === code);
  const found = [];
  if (text.startsWith('%PDF-')) found.push('pdf');
  if (starts(0x89, 0x50, 0x4e, 0x47)) found.push('png');
  if (starts(0xff, 0xd8, 0xff)) found.push('jpg', 'jpeg');
  if (text.startsWith('GIF8')) found.push('gif');
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') found.push('webp');
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WAVE') found.push('wav');
  if (starts(0x50, 0x4b) && [3, 5, 7].includes(bytes[2])) found.push('zip');
  if (starts(0x1f, 0x8b)) found.push('gz', 'tgz');
  if (starts(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c)) found.push('7z');
  if (isTar(bytes)) found.push('tar');
  if (text.startsWith('BM')) found.push('bmp');
  if (starts(0x49, 0x49, 42, 0) || starts(0x4d, 0x4d, 0, 42)) found.push('tiff', 'tif');
  if (text.startsWith('8BPS')) found.push('psd');
  if (text.startsWith('SQLite format 3')) found.push('sqlite', 'db', 'sqlite3');
  if (text.startsWith('PAR1')) found.push('parquet', 'pq');
  if (text.startsWith('ID3') || isMp3(bytes)) found.push('mp3');
  if (text.startsWith('OggS')) found.push('ogg');
  if (text.startsWith('fLaC')) found.push('flac');
  if (starts(0x1a, 0x45, 0xdf, 0xa3)) found.push(text.includes('webm') ? 'webm' : 'mkv');
  if (starts(0, 0, 1, 0)) found.push('ico');
  if (isMpegStream(bytes)) found.push('m2ts');
  if (starts(0, 0, 1, 0xba)) found.push('mpg');
  if (text.slice(4, 8) === 'ftyp') found.push(boxType(bytes));
  if (!found.length && isCutStream(bytes)) found.push('m2ts');
  // A short 'BM' or 'ID3' also starts ordinary words, so text is checked before anything else is believed. A PDF can be
  // plain text throughout.
  if (found[0] === 'pdf' || !bytes.length || !(found.length ? !bytes.includes(0) && isClean(bytes) : isText(bytes))) return found;
  const start = decodeText(bytes).text.trimStart();
  return [
    ...(start.startsWith('{\\rtf') ? ['rtf'] : /^[{[]/.test(start) ? ['json'] : []),
    ...(isSvg(start) ? ['svg'] : /^<\?xml/.test(start) ? ['xml'] : /^<(?:!doctype html|html[\s>])/i.test(start) ? ['html'] : []),
    ...(/^-----BEGIN (?:X509 |TRUSTED )?CERTIFICATE-----/.test(start) ? ['pem'] : []),
    'txt',
  ];
}
// Whether a file is a PDF. Some programs write a few bytes or a message in front of the header. In any other file, such as
// a ZIP archive that holds a PDF or a note about the format, the same characters mean nothing.
export function isPdf(bytes, name = '') {
  const at = ascii(bytes, 0, 1032).search(/%PDF-\d/);
  if (at <= 0 || !nameTypes(name).includes('pdf')) return at === 0;
  const types = contentTypes(bytes.subarray(0, START));
  return !types.length || types.includes('txt');
}
// Whether a file of another kind, such as a ZIP archive, holds a PDF at its start. The PDF programs would open that one.
export const holdsPdf = bytes => /%PDF-\d/.test(ascii(bytes, 0, 1032)) && !isPdf(bytes, 'file.pdf');
export const readTypes = async file => contentTypes(new Uint8Array(await file.slice(0, START).arrayBuffer()));
// The same, and none for a file that the browser cannot read.
export const typesInFile = file => readTypes(file).catch(() => []);

const tokensOf = field => String(field.accept || '').toLowerCase().split(',').map(part => part.trim()).filter(Boolean);
const takesAny = field => { const tokens = tokensOf(field); return !tokens.length || tokens.includes('*/*'); };
// What browsers can open from a field that takes pictures. Others, such as Photoshop files, need a tool of their own.
const PICTURES = /^image\/(?:a?png|jpe?g|gif|webp|avif|bmp|x-ms-bmp|svg\+xml|x-icon|vnd\.microsoft\.icon|hei[cf])$/;
const inKind = (type, kind) => type.startsWith(kind + '/') && (kind !== 'image' || PICTURES.test(type));
// How well a file field fits a file: 3 names its type, 2 takes its kind (image/*), 1 its content fits, the field takes
// any file, or it is a picture that few tools can read, 0 it does not take the file. `found` holds the types of
// typesInFile().
export function fieldFit(field, file, found = []) {
  const tokens = tokensOf(field), type = typeOf(file, found);
  if (takesAny(field)) return 1;
  const names = nameTypes(file.name).map(name => '.' + name);
  if (tokens.some(token => token === type || names.includes(token))) return 3;
  const kinds = tokens.filter(token => token.endsWith('/*')).map(token => token.slice(0, -2));
  if (kinds.some(kind => inKind(type, kind))) return 2;
  return kinds.some(kind => [type, ...found.map(name => MIME[name] || '')].some(value => value.startsWith(kind + '/'))) || found.some(name => tokens.includes('.' + name)) ? 1 : 0;
}
const MIME = {
  __proto__: null, png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', heic: 'image/heic', heif: 'image/heif', ico: 'image/x-icon', svg: 'image/svg+xml',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', m2ts: 'video/mp2t', mpg: 'video/mpeg',
};
const isMedia = type => /^(?:audio|video)\//.test(type);
// The type of a file. Browsers derive it from the name, but some endings stand for a text as well as for a film or a sound:
// .ts, .mts, .mod. There the content decides. A picture stays one: some hold a film in the same kind of file.
export function typeOf(file, found = []) {
  const given = (file.type || MIME[nameTypes(file.name).at(-1)] || '').toLowerCase(), inside = found.map(name => MIME[name]).find(Boolean) || '';
  if (found.includes('txt') && given !== 'image/svg+xml' && (isMedia(given) || given.startsWith('font/') || PICTURES.test(given))) return inside;
  return isMedia(inside) && !given.startsWith('image/') && (!isMedia(given) || ['m2ts', 'mpg'].includes(found[0])) ? inside : given;
}

const fileFields = fields => (fields || []).filter(field => field.type === 'files');
const takesSeveral = field => Boolean(field.multiple || field.directory);
const takesRest = field => takesAny(field) && !field.when;
// Some fields belong to a choice in another one, such as { mode: 'Create' }. False if `values` hold another choice.
export const fitsChoice = (field, values = {}) => Object.entries(field.when || {}).every(([id, value]) => values[id] == null || values[id] === value);
// The part of a text that a text field can hold, as { text, lines }. A field of one line takes the first line that is not
// blank: the browser would join all of them to one word. `lines` counts the lines to choose from.
export function fitText(field, text) {
  if (field.type === 'textarea' || !/[\r\n]/.test(text)) return { text, lines: 1 };
  const filled = text.split(/\r\n?|\n/).filter(line => line.trim());
  return { text: filled[0] ?? '', lines: filled.length };
}
// The file field that receives these files, or undefined when none takes one of them. The field that names their type
// goes before one for any file, and one that belongs to another choice than the user's in `values`, such as
// { mode: 'Create' }, comes last. A field for any file that follows one for a type, such as the attachments of a PDF, is
// for the other files. `fit` returns how well a field takes a file.
export function receivingField(fields, files, { typesOf = () => [], values = {}, fit = (field, file) => fieldFit(field, file, typesOf(file)) } = {}) {
  const rated = fileFields(fields).map(field => {
    const fits = files.map(file => Number(fit(field, file))), all = fits.every(Boolean);
    return { field, fits: fits.some(Boolean), rate: [fitsChoice(field, values), all && (files.length < 2 || takesSeveral(field)), all, Math.max(0, ...fits)].map(Number) };
  }).filter(entry => entry.fits);
  rated.sort((a, b) => b.rate.map((value, index) => value - a.rate[index]).find(Boolean) || 0);
  const [best] = rated;
  if (!best || !takesRest(best.field)) return best?.field;
  const before = fileFields(fields).slice(0, fileFields(fields).indexOf(best.field));
  return before.find(field => !takesAny(field) && rated.some(entry => entry.field === field && entry.rate[0] === best.rate[0])) || best.field;
}
// The files that a field keeps of those it is given: the ones that fit, and only the first if it takes one file.
export function filesFor(field, files, typesOf = () => []) {
  const fitting = files.filter(file => fieldFit(field, file, typesOf(file)));
  const kept = fitting.length ? fitting : files;
  return takesSeveral(field) ? kept : kept.slice(0, 1);
}
// Shares files among the fields of a tool: [{ field, files }]. What the receiving field leaves over goes to a field for
// any file that follows it. Empty when no field takes one of the files.
export function shareFiles(fields, files, { typesOf = () => [], values = {} } = {}) {
  const field = receivingField(fields, files, { typesOf, values });
  if (!field) return [];
  const list = fileFields(fields), kept = filesFor(field, files, typesOf), rest = files.filter(file => !kept.includes(file));
  const next = rest.length && !takesAny(field) && list.slice(list.indexOf(field) + 1).find(takesRest);
  return [{ field, files: kept }, ...(next ? [{ field: next, files: filesFor(next, rest, typesOf) }] : [])];
}

// Pictures in a field other than `files` are logos, watermarks and covers. Such a tool does not work on pictures.
const isExtra = field => field.id !== 'files' && tokensOf(field).some(token => token.startsWith('image/'));
// The app does not put longer files into a text box.
const TEXT_LIMIT = 25 * 1024 ** 2;
// For pictures, sounds and films of a type without an alias.
const openers = [['image', 'image-convert'], ['audio', 'audio-inspector'], ['video', 'video-inspector']];
// A name ending that says nothing about the content.
const UNCLEAR = new Set(['bin']);

// Endings of texts and keys that films (.ts) and slides (.key) have as well.
const SHARED = new Set(['ts', 'key']);

// Ranks the tools of the catalog for files. `aliases` maps a type to the tool that opens it.
export function fileRouter(catalog, aliases) {
  const items = new Map(catalog.map((item, order) => [item.id, { item, order, fields: fileFields(item.fields).filter(field => !isExtra(field)) }]));
  const types = new Map(), several = new Set();
  for (const [id, { fields }] of items) for (const field of fields) {
    const tokens = tokensOf(field);
    if (tokens.length && takesSeveral(field)) several.add(id);
    for (const token of tokens) {
      const key = token.replace(/^\./, '');
      types.set(key, [...(types.get(key) || []).filter(other => other !== id), id]);
    }
  }
  const aliasOf = type => Object.hasOwn(aliases, type) ? aliases[type] : undefined;
  const isKnown = type => types.has(type) || Boolean(aliasOf(type));
  // The name decides. The content does only when the name says nothing.
  const deciding = (file, found) => {
    const names = nameTypes(file.name), clear = names.some(name => isKnown(name) && !UNCLEAR.has(name));
    return clear || !found.length ? names : [...names, ...found];
  };
  // The first entry of `list` whose type a file has. The longest ending counts first: tar.gz before gz. An entry for the
  // ending itself goes before one for another spelling of it.
  const matching = (file, found, list) => {
    for (const type of deciding(file, found).flatMap(sameTypes)) { const entry = list.find(([name]) => name === type); if (entry) return entry[1]; }
    return undefined;
  };
  const cleanType = type => String(type || '').toLowerCase().replace(/^\./, '');

  const canOpen = (id, file) => Boolean(id) && (file.size <= TEXT_LIMIT || items.get(id)?.fields.length > 0);

  // The tools for files that are opened together, the best one first. `rules` ([{ ext, tool }]) beat `defaults`
  // ({ type: tool }), and both beat the rest. `usage` counts how often each tool was opened.
  function candidates(files, { rules = [], defaults = {}, usage = {}, typesOf = () => [] } = {}) {
    const many = files.length > 1, scores = new Map(), byContent = new Set();
    const add = (id, points) => { if (items.has(id)) scores.set(id, (scores.get(id) || 0) + points / files.length); };
    for (const file of files) {
      const found = typesOf(file), isOther = found.length > 0 && !found.includes('txt'), type = typeOf(file, found);
      const named = deciding(file, found).filter(name => !(isOther && SHARED.has(name))), exact = new Set([...named, type].flatMap(key => types.get(key) || []));
      for (const id of exact) add(id, 20);
      if (type.includes('/') && inKind(type, type.split('/')[0])) for (const id of types.get(type.split('/')[0] + '/*') || []) if (!exact.has(id)) add(id, 3);
      const alias = aliasOf(named.find(aliasOf));
      if (!many) add((canOpen(alias, file) && alias) || openers.find(([kind]) => inKind(type, kind))?.[1], 50);
      // What only the content suggests, such as a ZIP tool for a Word file, stays behind everything else.
      if (!many) for (const key of found) if (!named.includes(key)) for (const id of [aliasOf(key), ...(types.get(key) || [])]) if (canOpen(id, file) && !scores.has(id)) byContent.add(id);
    }
    const allFor = id => many && items.has(id) && files.every(file => items.get(id).fields.some(field => fieldFit(field, file, typesOf(file)) > 1));
    if (allFor('pdf-merge')) add('pdf-merge', 50 * files.length);
    for (const [id, count] of Object.entries(usage)) if (scores.has(id)) scores.set(id, scores.get(id) + Math.min(Number(count) || 0, 20) * 3);
    const byScore = (a, b) => b[1] - a[1] || items.get(a[0]).order - items.get(b[0]).order;
    let ranked = [...scores].sort(byScore).map(([id]) => id);
    if (many) {
      // Only a field that names types says that a tool is made for these files.
      const all = ranked.filter(id => items.get(id).fields.some(field => takesSeveral(field) && !takesAny(field) && files.every(file => fieldFit(field, file, typesOf(file)))));
      ranked = [...all, ...ranked.filter(id => !all.includes(id) && several.has(id))];
      if (!all.length) ranked.unshift('zip-create');
      if (allFor('batch-images')) ranked.unshift('batch-images');
    } else ranked.push(...byContent);
    ranked.push('file-inspector');
    // Several files need the same tool for each of them, and one that takes several.
    const chosen = list => {
      const ids = files.map(file => matching(file, typesOf(file), list)), [id] = ids;
      return items.has(id) && ids.every(other => other === id) && (!many || fileFields(items.get(id).item.fields).some(takesSeveral)) ? [id] : [];
    };
    ranked.unshift(...chosen(rules.filter(rule => items.has(rule?.tool)).map(rule => [cleanType(rule.ext), rule.tool])), ...chosen(Object.entries(defaults || {}).filter(([, id]) => items.has(id))));
    return [...new Set(ranked)].filter(id => items.has(id));
  }
  // The type to show for a file and to store a default tool for: its name ending, or what its content shows.
  function type(file, found = []) {
    const names = nameTypes(file.name);
    return names.find(isKnown) || (/.\./.test(file.name) ? names.at(-1) : found[0] || names[0]);
  }
  return { candidates, type, matching, toolsFor: key => types.get(key) || [] };
}
