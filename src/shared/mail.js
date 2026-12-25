// Reads mails (.eml) and mailboxes (.mbox). Works on bytes, because every part of a mail can
// have its own encoding.
import { binaryToBytes, byteOrderMark, bytesToBinary, decodeMailWords, decodeText, encodingNote, isUtf8, mailBase64, mailParameters, readMailHeaders, windows1252Char } from './decode.js';

const EXTENSIONS = { 'message/rfc822': '.eml', 'text/plain': '.txt', 'text/html': '.html', 'text/calendar': '.ics', 'text/csv': '.csv', 'application/pdf': '.pdf', 'application/zip': '.zip', 'image/jpeg': '.jpg', 'image/svg+xml': '.svg', 'application/pgp-signature': '.asc', 'application/pkcs7-signature': '.p7s', 'message/delivery-status': '.txt' };
const extensionFor = type => EXTENSIONS[type] || (/^image\/(\w+)$/.test(type) ? '.' + type.slice(6) : type.startsWith('text/') ? '.txt' : '.bin');
const BLANK_LINE = /\r?\n\r?\n/;

// A file with a byte order mark was saved again by a text editor. Returns its bytes without the
// mark, turned into UTF-8 when it was UTF-16, and whether all of it is UTF-8 now.
function withoutMark(bytes) {
  const [encoding, length] = byteOrderMark(bytes);
  if (!encoding) return { bytes, resaved: false };
  const content = encoding === 'utf-8' ? bytes.subarray(length) : new TextEncoder().encode(decodeText(bytes).text);
  return { bytes: content, resaved: isUtf8(content) };
}
function splitHead(raw) {
  if (/^\r?\n/.test(raw)) return ['', raw.replace(/^\r?\n/, '')];
  const at = raw.match(BLANK_LINE), head = at ? raw.slice(0, at.index) : raw;
  // Some programs forget the empty line, so text after the last header belongs to the body.
  let end = 0;
  for (const line of head.matchAll(/^([!-9;-~]+[ \t]*:.*|[ \t].*)(?:\r?\n|$)/gm)) if (line.index === end || /^[!-9;-~]/.test(line[0])) end = line.index + line[0].length;
  if (end < head.length) return [raw.slice(0, end), raw.slice(end)];
  return [head, at ? raw.slice(at.index + at[0].length) : ''];
}
// The sections between the boundary lines. The line break before a boundary belongs to it.
// Returns null when the boundary does not occur.
function splitParts(body, boundary) {
  const parts = [];
  let from = -1;
  for (let at = body.indexOf('--' + boundary); at >= 0; at = body.indexOf('--' + boundary, at + 1)) {
    if (at && body[at - 1] !== '\n') continue;
    const [line, closing] = body.slice(at + boundary.length + 2, at + boundary.length + 80).match(/^(--)?[ \t]*(?:\r?\n|$)/) || [];
    if (line === undefined) continue;
    if (from >= 0) parts.push(body.slice(from, Math.max(from, at)).replace(/\r?\n$/, ''));
    from = at + boundary.length + 2 + line.length;
    if (closing) return parts;
  }
  if (from >= 0) parts.push(body.slice(from));
  return from < 0 ? null : parts;
}
function decodeBody(raw, encoding) {
  if (encoding === 'base64') return mailBase64(raw);
  if (encoding === 'quoted-printable') {
    const clean = raw.replace(/(?<![ \t])[ \t]+(?=\r?\n|$)/g, '').replace(/=(\r?\n|$)/g, '');
    return { bytes: binaryToBytes(clean.replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))), damaged: false };
  }
  return { bytes: binaryToBytes(raw), damaged: !/^(|7bit|8bit|binary)$/.test(encoding) };
}
const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', bull: '•', middot: '·', euro: '€', pound: '£', copy: '©', reg: '®', trade: '™', zwnj: '', zwj: '', shy: '' };
function entity(whole, name) {
  if (name[0] === '#') {
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    // Older mail programs use the numbers of Windows-1252 here, and browsers read them that way.
    if (code >= 128 && code < 160) return windows1252Char(code);
    return code === 160 ? ' ' : code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code < 0xe000) ? String.fromCodePoint(code) : whole;
  }
  if (Object.hasOwn(ENTITIES, name)) return ENTITIES[name];
  return globalThis.DOMParser ? new DOMParser().parseFromString(whole, 'text/html').documentElement.textContent : whole;
}
// White space inside <pre>, or an element styled like it, is kept. It is replaced by the control
// characters 1 to 3 until the rest of the text is done. Character 4 stands for a new line, unless
// one begins there anyway.
const KEPT = { ' ': '\x01', '\t': '\x02', '\n': '\x03' };
const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
const BLOCK = /^(address|blockquote|div|dl|h[1-6]|ol|p|pre|table|ul)$/;
// These only change how the text looks, so no space takes their place.
const STYLE = /^(b|big|code|del|em|font|i|ins|kbd|mark|s|samp|small|span|strike|strong|tt|u|var|wbr)$/;
function markLines(html) {
  let inside = '', depth = 0, atStart = false, inCell = false;
  return html.replace(/<(\/?)([a-z][a-z0-9]*)\b([^<>]*)>|[^<]+/gi, (whole, closing, name, attributes) => {
    const tag = name?.toLowerCase();
    if (!tag) {
      if (/\S/.test(whole)) inCell = false;
      if (!inside) return whole;
      const text = whole.replace(/\r\n?/g, '\n').replace(atStart ? /^\n/ : /^$/, '');
      atStart = false;
      return text.replace(/&nbsp;|&#160;|&#xa0;|\xa0/gi, ' ').replace(/[ \t\n]/g, char => KEPT[char]);
    }
    atStart = false;
    // A paragraph cannot hold another one, so a new one ends it.
    if (inside === tag) depth += closing ? -1 : tag === 'p' ? 0 : 1;
    else if (!inside && !closing && !VOID.test(tag) && (tag === 'pre' || /white-space\s*:\s*(pre|break-spaces)/i.test(attributes))) { inside = tag; depth = 1; atStart = tag === 'pre'; }
    if (!depth) inside = '';
    if (/^t[dh]$/.test(tag)) inCell = !closing;
    if (STYLE.test(tag)) return '';
    // The first block of a table cell stays beside the cell before it.
    return !closing && BLOCK.test(tag) && !inCell ? whole + '\x04' : whole;
  });
}
// Plain text of an HTML mail, without its styles and scripts.
export function mailHtmlToText(html) {
  const clean = html
    .replace(/[\x01-\x04]/g, '')
    .replace(/<!--[\s\S]*?(-->|$)/g, '')
    .replace(/<(style|script|title)\b[\s\S]*?(<\/\1\s*>|$)/gi, '');
  return markLines(clean)
    .replace(/\s+/g, ' ')
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h[1-6]|\/table|\/pre|\/blockquote|hr)\b[^<>]*>/gi, '\n')
    .replace(/<[a-z!/?][^<>]*>/gi, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi, entity)
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/(^|\n)[ \x04]*\x04 ?/g, '$1').replace(/ ?\x04[ \x04]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .replace(/[\x01-\x03]/g, char => ' \t\n'[char.charCodeAt(0) - 1])
    .replace(/^\n+/, '').trimEnd();
}

// Reads one mail.
//   headers      by lower-case name, complete and decoded
//   bodyText     the text to show. Plain text is preferred to HTML. A text part with a file name is
//                shown when there is nothing else, unless it is marked as an attachment.
//   attachments  { filename, type, bytes }. Parts without a name get one.
//   assumed      how the first text that names no encoding was read, as decodeText() returns it, or undefined
//   notes        sentences for the user about anything that could not be read
export function parseMail(bytes, unnamed = '') {
  const { bytes: content, resaved } = withoutMark(bytes);
  const raw = bytesToBinary(content).replace(/^\s*\n/, '').replace(/^>?From .*\r?\n/, '');
  const attachments = [], notes = [];
  let assumed, spare; // The first text that is only offered as a file, shown when the mail has no other text
  const textOf = (type, params, data, encoding) => {
    // In a file that was saved again, unencoded text has the encoding of the file.
    let charset = resaved && !/^(base64|quoted-printable)$/.test(encoding) ? 'utf-8'
      : params.charset?.split(/[\s(]/)[0] || (type === 'text/html' ? bytesToBinary(data.subarray(0, 2048)).match(/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i)?.[1] : '');
    // HTML in UTF-16 or UTF-32 has zero bytes. Without any, the page still names what it had before the mail program converted it.
    if (type === 'text/html' && /^(utf-?(16|32)|unicode|ucs-?2)/i.test(charset) && !data.includes(0)) charset = '';
    const isNamed = Boolean(charset) || isUtf8(data), decoded = decodeText(data, isNamed ? charset : unnamed), text = decoded.text.replace(/\r\n/g, '\n');
    if (!isNamed) assumed ??= { ...decoded, sample: data, chosen: Boolean(unnamed), usual: 'windows-1252' };
    return { decoded, text: type === 'text/html' ? mailHtmlToText(text) : text, plain: type !== 'text/html' };
  };
  // Returns the text of a part and whether it was plain text. Attachments are collected.
  const read = (headers, body, inherited, inAlternative) => {
    const { value, params } = mailParameters(headers['content-type']);
    const { value: disposition, params: names } = mailParameters(headers['content-disposition']);
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(value) ? value : inherited;
    const filename = names.filename || params.name;
    const parts = type.startsWith('multipart/') && params.boundary ? splitParts(body, params.boundary) : null;
    if (parts) {
      const alternative = type === 'multipart/alternative';
      const texts = parts.map(part => {
        const [head, content] = splitHead(part);
        return read(readMailHeaders(head), content, type === 'multipart/digest' ? 'message/rfc822' : 'text/plain', alternative);
      }).filter(part => part?.text.trim());
      if (alternative) return texts.find(part => part.plain) || texts[0];
      return texts.length ? { text: texts.map(part => part.text).join('\n'), plain: texts.some(part => part.plain) } : undefined;
    }
    const encoding = (headers['content-transfer-encoding'] || '').replace(/\((?<!\([^)]*?\()[^)]*\)/g, '').trim().toLowerCase();
    const { bytes: data, damaged } = decodeBody(body, encoding);
    const isText = (type === 'text/plain' || type === 'text/html' || type.startsWith('multipart/')) && !filename && disposition !== 'attachment';
    const damage = encoding === 'base64' ? 'its encoded data is damaged or incomplete' : `its encoding "${encoding}" is not supported, so it is left as it was sent`;
    if (isText) {
      const { decoded, text, plain } = textOf(type, params, data, encoding);
      if (damaged) notes.push(`Part of the message text may be missing: ${damage}.`);
      const note = encodingNote(decoded);
      if (note) notes.push(note);
      return { text, plain };
    }
    // The second HTML version that some newsletters carry for mail apps with AMP.
    if (inAlternative && type === 'text/x-amp-html') return undefined;
    // A forwarded mail is named after its subject.
    const subject = type === 'message/rfc822' && !filename ? decodeMailWords(readMailHeaders(splitHead(bytesToBinary(data))[0]).subject || '') : '';
    const name = (filename || (subject ? subject + '.eml' : `attachment-${attachments.length + 1}${extensionFor(type)}`)).replace(/[\0-\x1f]+/g, ' ');
    if (damaged) notes.push(`"${name}": ${damage}.`);
    attachments.push({ filename: name, type, bytes: data });
    if (!spare && type.startsWith('text/') && disposition !== 'attachment') {
      const { decoded, text } = textOf(type, params, data, encoding);
      if (text.trim()) spare = { text, note: encodingNote(decoded) };
    }
    return undefined;
  };
  const [head, body] = splitHead(raw);
  const source = readMailHeaders(head, unnamed);
  const main = read(source, body, 'text/plain', false);
  if (!main?.text.trim() && spare?.note) notes.push(spare.note);
  const headers = Object.fromEntries(Object.entries(source).map(([key, value]) => [key, decodeMailWords(value)]));
  return { headers, assumed, bodyText: (main?.text.trim() ? main : spare || main)?.text ?? '', attachments, notes };
}

// Splits a mailbox at its "From " lines. Programs write different things after "From ", but all
// of them end with a date. Returns the bytes of each message, or [] when no such line is found.
const SEPARATOR = /^From (?:.*\s)?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),?\s+(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d|\d{1,2}[ -](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec))/;
export function splitMbox(file) {
  const { bytes, resaved } = withoutMark(file);
  const cuts = [];
  for (let at = 0; at < bytes.length;) {
    const next = bytes.indexOf(10, at), end = next < 0 ? bytes.length : next + 1;
    if (bytes[at] === 70 && bytes[at + 1] === 114 && bytes[at + 2] === 111 && bytes[at + 3] === 109 && bytes[at + 4] === 32 && SEPARATOR.test(bytesToBinary(bytes.subarray(at, Math.min(end, at + 500))))) cuts.push([at, end]);
    at = end;
  }
  return cuts.map(([, start], i) => {
    const message = bytes.subarray(start, cuts[i + 1]?.[0] ?? bytes.length);
    // The empty line before the next "From " line belongs to the mailbox, and body lines that
    // begin with "From " were stored as ">From ".
    const text = bytesToBinary(message).replace(/(\n)\r?\n$/, '$1');
    // A mark tells parseMail() that the text is UTF-8.
    return binaryToBytes((resaved ? '\xef\xbb\xbf' : '') + text.replace(/^>(>*From )/gm, '$1'));
  });
}
