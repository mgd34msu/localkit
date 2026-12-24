import { text, field, files, number, choice, tool, toggle, lines, utf8, decoder, download, asHex, fromHex, fromBase64, toBase64, pretty, bytesOf, requireFile, randomInt, asSecret } from './schema.js';
import { parseJSON, readYAMLStream, shortIntegers } from '../shared/numbers.js';
import { readCommand, shellPath, shellQuote, shellSingle, unquoted } from '../shared/quote.js';
import { displayWidth, slug } from '../shared/words.js';
import { formatXML, minifyCSS, minifyHTML, minifySQL } from '../shared/code-format.js';

export const tools = {};
const editor = text();
const map = (id, description, run, extra = [], live = true) => { tools[id] = tool(description, [editor, ...extra], values => run(values.input, values), { live }); };
const escapeHTML = value => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const decodeHTML = value => {
  const textarea = document.createElement('textarea');
  textarea.innerHTML = value.replaceAll('<', '&lt;');
  return textarea.value;
};
const fromCode = value => {
  if (!Number.isInteger(value) || value < 0 || value > 0x10ffff) throw new Error('A code point is outside the Unicode range.');
  return String.fromCodePoint(value);
};
const byteFormat = (value, base, pad) => Array.from(utf8(value), byte => byte.toString(base).padStart(pad, '0')).join(' ');
function parseBytes(value, base) {
  const pattern = { 2: /^[01]+$/, 8: /^[0-7]+$/, 10: /^\d+$/ }[base];
  const parts = value.trim().split(/[\s,]+/).filter(Boolean);
  if (parts.some(part => !pattern.test(part) || parseInt(part, base) > 255)) throw new Error('Enter valid byte values.');
  return decoder.decode(Uint8Array.from(parts, part => parseInt(part, base)));
}
function decodeURL(input) {
  try { return decodeURIComponent(input.replaceAll('+', ' ')); }
  catch { throw new Error('This is not valid percent encoding. Every % needs two hexadecimal digits after it, and the bytes must be UTF-8.'); }
}
// A data URL without ";base64" holds percent-encoded text.
function base64Bytes(input) {
  const source = input.trim(), head = /^data:[^,]*,/i.exec(source)?.[0];
  if (head && !/;base64\s*,$/i.test(head)) {
    const data = utf8(source.slice(head.length));
    const bytes = [];
    for (let i = 0; i < data.length; i++) {
      const hex = data[i] === 37 ? String.fromCharCode(data[i + 1], data[i + 2]) : '';
      if (/^[\da-f]{2}$/i.test(hex)) { bytes.push(parseInt(hex, 16)); i += 2; } else bytes.push(data[i]);
    }
    return Uint8Array.from(bytes);
  }
  // fromBase64() knows the head only in lower case, so it is removed here.
  try { return fromBase64(source.slice(head?.length || 0)); }
  catch { throw new Error('This is not valid Base64. Check for characters that do not belong there, and that nothing is missing at the end.'); }
}
const codecs = [
  ['url-encoder', 'Percent-encode text for a URL.', encodeURIComponent],
  ['url-decoder', 'Decode percent escapes into readable text.', decodeURL],
  ['html-entities', 'Escape special characters as HTML entities.', escapeHTML],
  ['html-decode', 'Decode named and numeric HTML entities.', decodeHTML],
  ['hex-encoder', 'Encode Unicode text as hexadecimal UTF-8 bytes.', input => asHex(utf8(input))],
  ['hex-decoder', 'Decode hexadecimal bytes as UTF-8 text.', input => decoder.decode(fromHex(input))],
  ['rot13', 'Rotate Latin letters by thirteen positions.', input => input.replace(/[A-Za-z]/g, char => String.fromCharCode((char.charCodeAt(0) - (char < 'a' ? 65 : 97) + 13) % 26 + (char < 'a' ? 65 : 97)))],
  ['unicode-inspector', 'Inspect each Unicode character and its UTF-8 bytes.', input => ({ table: { headers: ['Character', 'Code point', 'UTF-8 bytes'], rows: [...input].map(char => [char, 'U+' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'), asHex(utf8(char)).match(/../g).join(' ')]) } })],
  ['regex-escape', 'Escape special characters for a literal regular expression.', input => input.replace(/[.*+?${}()|[\]\\]/g, '\\$&')],
];
for (const [id, desc, run] of codecs) map(id, desc, run);
for (const [id, base, pad] of [['binary-converter', 2, 8], ['octal-converter', 8, 3], ['ascii-converter', 10, 1]]) {
  map(id, 'Convert text to byte values or decode the bytes as UTF-8.', (input, { mode }) => mode === 'Encode' ? byteFormat(input, base, pad) : parseBytes(input, base), [choice('mode', 'Direction', ['Encode', 'Decode'])]);
}
// One item of a list: \u{1F600}, \U0001F600, \u00E9, U+00E9, 0xE9 or E9. Items with a prefix may follow each other
// without a space. Bare hexadecimal needs one on both sides, so that "caf\u00E9" is not read as a list. A long
// escape such as \u1F600 is a code point only when it stands alone, because \u00E9e in a text is "ée".
const codeToken = /[\s,]*(?:(?:\\u\{([\da-fA-F]{1,6})\}|\\U([\da-fA-F]{8})|\\u([\da-fA-F]{4})|(?:[Uu]\+|0[Xx])([\da-fA-F]{1,6}))(?=$|[\s,\\]|[Uu]\+)|(?<=^|[\s,])(?:\\u([1-9a-fA-F][\da-fA-F]{4,5})|([\da-fA-F]{1,6}))(?=$|[\s,]))/y;
const textEscape = /\\\\|\\u\{([\da-fA-F]{1,6})\}|\\U([\da-fA-F]{8})|\\u([\da-fA-F]{4})/g;
function codeList(source) {
  const codes = [], notes = [], words = [];
  let at = 0, escaped = false;
  while (!/^[\s,]*$/.test(source.slice(at))) {
    codeToken.lastIndex = at;
    const match = codeToken.exec(source);
    if (!match) return;
    at = codeToken.lastIndex;
    const [, braced, eight, four, prefixed, long, bare] = match;
    const code = fromCode(Number.parseInt(braced || eight || four || prefixed || long || bare, 16));
    codes.push(code);
    escaped ||= match[0].includes('\\');
    if (long) notes.push(`\\u${long} was read as the one code point U+${long.toUpperCase()}. In source code \\u takes four digits, so there it means \\u${long.slice(0, 4)} followed by ${long.slice(4)}.`);
    if (bare && /[a-f]/i.test(bare)) words.push(`${bare} was read as the code point U+${bare.toUpperCase().padStart(4, '0')}.`);
  }
  return { text: codes.join(''), notes: escaped ? [...notes, ...words] : notes };
}
// Text copied from source code, such as caf\u00E9: the escapes are decoded and the rest stays.
function escapedText(source) {
  const notes = [];
  let found = false;
  const text = source.replace(textEscape, (escape, braced, eight, four, at) => {
    const hex = braced || eight || four;
    if (!hex) return escape;
    found = true;
    const next = source[at + escape.length] || '';
    if (four && four[0] !== '0' && /[\da-f]/i.test(next)) notes.push(`Only four digits belong to ${escape}, so the ${next} after it is kept as text. Write a code point above U+FFFF as \\u{1F600}.`);
    return fromCode(Number.parseInt(hex, 16));
  });
  if (!found) throw new Error('Enter hexadecimal code points such as U+1F600 or escapes such as \\u00E9.');
  return { text, notes };
}
function readCodePoints(input) {
  let source = input.trim();
  // Quotes around the whole text, as copied from source code.
  const quote = source[0];
  if (source.length > 1 && '"\'`'.includes(quote) && source.endsWith(quote) && !source.slice(1, -1).replace(/\\[^]/g, '').includes(quote)) source = source.slice(1, -1);
  const { text, notes } = codeList(source) || escapedText(source);
  // Two halves of a surrogate pair, such as \uD83D\uDE00, have joined into one character by now.
  const half = /\p{Cs}/u.exec(text)?.[0];
  if (half) throw new Error(`U+${half.charCodeAt(0).toString(16).toUpperCase()} is one half of a surrogate pair. Enter both halves, such as \\uD83D\\uDE00.`);
  return notes.length ? { text, note: [...new Set(notes)].join(' ') } : text;
}
for (const id of ['unicode-converter', 'code-point-converter']) {
  map(id, 'Convert between Unicode characters and code point numbers.', (input, { mode }) => mode === 'Encode' ?
    [...input].map(char => 'U+' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).join(' ') :
    readCodePoints(input), [choice('mode', 'Direction', ['Encode', 'Decode'])]);
}
tools.base64 = tool('Encode text or a file as Base64 or a data URL.', [editor, files('', false, 'Open file'), choice('format', 'Output', ['Base64', 'Data URL', 'Base64URL'])], async ({ input, files, format }) => {
  const file = files[0];
  const content = toBase64(file ? await bytesOf(file) : utf8(input));
  if (format === 'Data URL') return 'data:' + (file?.type || 'text/plain;charset=utf-8') + ';base64,' + content;
  return format === 'Base64URL' ? content.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '') : content;
});
map('base64-decode', 'Decode Base64, Base64URL or a data URL to text or a file.', input => {
  const bytes = base64Bytes(input);
  return { text: decoder.decode(bytes), files: [download('decoded.bin', bytes)] };
});
map('base32-encoder', 'Encode text as RFC 4648 Base32 or decode Base32 back to text.', (input, { mode }) => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  if (mode === 'Decode') {
    const normalized = input.replace(/\s/g, '').replace(/=+$/, '').toUpperCase();
    if (/[^A-Z2-7]/.test(normalized) || [1, 3, 6].includes(normalized.length % 8)) throw new Error('Enter valid Base32.');
    const bits = [...normalized].map(char => alphabet.indexOf(char).toString(2).padStart(5, '0')).join('');
    return decoder.decode(Uint8Array.from(bits.match(/.{8}/g) || [], chunk => parseInt(chunk, 2)));
  }
  const bits = [...utf8(input)].map(byte => byte.toString(2).padStart(8, '0')).join('');
  const value = (bits.match(/.{1,5}/g) || []).map(chunk => alphabet[parseInt(chunk.padEnd(5, '0'), 2)]).join('');
  return value.padEnd(Math.ceil(value.length / 8) * 8, '=');
}, [choice('mode', 'Direction', ['Encode', 'Decode'])]);
const morse = Object.fromEntries(Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', (char, i) => [char, '.- -... -.-. -.. . ..-. --. .... .. .--- -.- .-.. -- -. --- .--. --.- .-. ... - ..- ...- .-- -..- -.-- --.. ----- .---- ..--- ...-- ....- ..... -.... --... ---.. ----.'.split(' ')[i]]));
Object.assign(morse, {
  '.': '.-.-.-', ',': '--..--', '?': '..--..', "'": '.----.', '!': '-.-.--', '/': '-..-.', '(': '-.--.', ')': '-.--.-', '&': '.-...', ':': '---...', ';': '-.-.-.',
  '=': '-...-', '+': '.-.-.', '-': '-....-', _: '..--.-', '"': '.-..-.', $: '...-..-', '@': '.--.-.', É: '..-..',
});
function encodeMorse(input) {
  const missing = new Set();
  // Curly quotes, long dashes and the ellipsis stand for the plain signs that have a code.
  const plain = input.normalize('NFC').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replaceAll('…', '...');
  const text = Array.from(plain, char => {
    if (/\s/.test(char)) return '/';
    const code = morse[char.toUpperCase()] || [...char.toUpperCase()].map(part => morse[part]).join(' ');
    if (!code.trim()) missing.add(char);
    return code.trim();
  }).filter(Boolean).join(' ');
  return missing.size ? { text, note: `Morse code has no sign for ${[...missing].join(' ')}. ${missing.size > 1 ? 'They are' : 'It is'} left out.` } : text;
}
map('morse-code', 'Translate letters, digits and punctuation to and from Morse code.', (input, { mode }) => mode === 'Encode' ?
  encodeMorse(input) :
  input.trim().split(/\s+/).map(symbol => symbol === '/' ? ' ' : Object.keys(morse).find(char => morse[char] === symbol) || symbol).join(''), [choice('mode', 'Direction', ['Encode', 'Decode'])]);
tools['uuid-generator'] = tool('Generate cryptographically random UUID v4 or time-ordered UUID v7 values.', [choice('version', 'Version', ['v4', 'v7']), number('count', 'Quantity', 5, { min: 1, max: 1000 })], ({ version, count }) => Array.from({ length: count }, () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  if (version === 'v7') {
    let now = BigInt(Date.now());
    for (let i = 5; i >= 0; i--) {
      bytes[i] = Number(now & 255n);
      now >>= 8n;
    }
  }
  bytes[6] = (bytes[6] & 15) | (version === 'v7' ? 112 : 64);
  bytes[8] = (bytes[8] & 63) | 128;
  return asHex(bytes).replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
}).join('\n'));
tools['nanoid-generator'] = tool('Generate short random identifiers with a custom alphabet.', [field('alphabet', 'Alphabet', '_-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'), number('size', 'Characters per ID', 21, { min: 1, max: 1024 }), number('count', 'Quantity', 5, { min: 1, max: 100 })], ({ alphabet, size, count }) => {
  const unique = [...new Set(alphabet)];
  if (unique.length < 2) throw new Error('Use at least two different characters.');
  return Array.from({ length: count }, () => Array.from({ length: size }, () => unique[randomInt(unique.length)]).join('')).join('\n');
});

function regexWork(values) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./regex-worker.js', import.meta.url), { type: 'module' });
    const timer = setTimeout(() => finish(new Error('The expression took too long. Try a simpler pattern or smaller input.')), 1500);
    function finish(error, result) {
      clearTimeout(timer);
      worker.terminate();
      if (error) reject(error);
      else resolve(result);
    }
    worker.onmessage = ({ data }) => finish(data.error && new Error(data.error), data.output);
    worker.onerror = () => finish(new Error('The regex worker could not start.'));
    worker.postMessage(values);
  });
}
const regexFields = [text('input', 'Test text'), field('pattern', 'Pattern', '\\d+', 'text', { placeholder: '\\d+' }), field('flags', 'Flags', 'g')];
function explainRegex(pattern) {
  const lines = [];
  let literal = '';
  const flush = () => { if (literal) { lines.push(`Literal text "${literal}"`); literal = ''; } };
  const escapes = { d: 'Digit (0-9)', D: 'Non-digit', w: 'Word character (letter, digit, underscore)', W: 'Non-word character', s: 'Whitespace', S: 'Non-whitespace', b: 'Word boundary', B: 'Non-word boundary', n: 'Newline', t: 'Tab', r: 'Carriage return' };
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === '\\') {
      flush();
      const next = pattern[i + 1] || '';
      i++;
      lines.push(escapes[next] ? `${escapes[next]} (\\${next})` : `Literal character "${next}" (\\${next})`);
    } else if (char === '[') {
      flush();
      const end = pattern.indexOf(']', i + 1);
      const body = end === -1 ? pattern.slice(i + 1) : pattern.slice(i + 1, end);
      lines.push(`Character class [${body}]${body.startsWith('^') ? ' (negated: anything except these)' : ''}`);
      i = end === -1 ? pattern.length : end;
    } else if (char === '(') {
      flush();
      if (pattern.startsWith('(?:', i)) { lines.push('Opening of a non-capturing group'); i += 2; }
      else if (pattern.startsWith('(?=', i)) { lines.push('Opening of a lookahead group'); i += 2; }
      else if (pattern.startsWith('(?!', i)) { lines.push('Opening of a negative lookahead group'); i += 2; }
      else lines.push('Opening of a capturing group');
    } else if (char === ')') { flush(); lines.push('End of group'); }
    else if (char === '*') { flush(); lines.push('Quantifier: zero or more of the previous element'); if (pattern[i + 1] === '?') { lines[lines.length - 1] += ' (lazy)'; i++; } }
    else if (char === '+') { flush(); lines.push('Quantifier: one or more of the previous element'); if (pattern[i + 1] === '?') { lines[lines.length - 1] += ' (lazy)'; i++; } }
    else if (char === '?') { flush(); lines.push('Quantifier: zero or one of the previous element'); }
    else if (char === '{') {
      const match = pattern.slice(i).match(/^\{(\d+)(,(\d*))?\}/);
      if (match) {
        flush();
        lines.push(match[2] === undefined ? `Quantifier: exactly ${match[1]} of the previous element` : `Quantifier: between ${match[1]} and ${match[3] || 'unlimited'} of the previous element`);
        i += match[0].length - 1;
        if (pattern[i + 1] === '?') { lines[lines.length - 1] += ' (lazy)'; i++; }
      } else literal += char;
    }
    else if (char === '^') { flush(); lines.push('Start of string (or line with the m flag)'); }
    else if (char === '$') { flush(); lines.push('End of string (or line with the m flag)'); }
    else if (char === '.') { flush(); lines.push('Any character except a newline'); }
    else if (char === '|') { flush(); lines.push('Or: match either side'); }
    else literal += char;
  }
  flush();
  return lines;
}
tools['regex-explainer'] = tool('Explain a regular expression pattern part by part and test it on sample text.', [text('pattern', 'Regular expression', '[A-Z][a-z]+\\s\\d{4}'), text('input', 'Sample text', 'Ada Lovelace in 1842 and Bo in 2026'), field('flags', 'Flags (i, m, s, g, y, u)', 'g')], ({ pattern, input, flags }) => {
  const cleanFlags = [...new Set(String(flags || '').replaceAll(/[^gimsuy]/g, ''))].join('');
  let regex;
  try { regex = new RegExp(pattern, cleanFlags.includes('g') ? cleanFlags : cleanFlags + 'g'); }
  catch (error) { throw new Error('Invalid regular expression: ' + error.message); }
  const rows = [];
  let match;
  while ((match = regex.exec(input)) && rows.length < 25) {
    rows.push([match[0], match.index]);
    if (!match[0]) regex.lastIndex++;
  }
  return { text: explainRegex(pattern).join('\n'), stats: { Matches: rows.length }, table: rows.length ? { headers: ['Match', 'Index'], rows } : undefined };
});
tools['regex-tester'] = tool('Test matches and capture groups or preview replacements.', [...regexFields, choice('mode', 'Action', ['Match', 'Replace', 'Split']), field('replacement', 'Replacement')], regexWork);
tools['regex-splitter'] = tool('Split text around regular expression matches.', regexFields, values => regexWork({ ...values, mode: 'Split' }));
tools['regex-match-extractor'] = tool('Extract matching text with positions and capture groups.', regexFields, values => regexWork({ ...values, mode: 'Match' }));
tools['regex-library'] = tool('Look up practical regular expression examples.', [choice('key', 'Pattern', ['Email-like address', 'ISO date', 'HTTP URL', 'IPv4-like address', 'UUID', 'Hex color', 'Integer'])], ({ key }) => ({
  'Email-like address': String.raw`[^\s@]+@[^\s@]+\.[^\s@]+`, 'ISO date': String.raw`\b\d{4}-\d{2}-\d{2}\b`,
  'HTTP URL': String.raw`https?:\/\/[^\s<>]+`, 'IPv4-like address': String.raw`\b(?:\d{1,3}\.){3}\d{1,3}\b`, UUID: '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',
  'Hex color': '#(?:[A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})\\b', Integer: String.raw`[+-]?\d+`,
})[key]);

// Date() turns 30 February into 2 March, and reads a date in many forms. So each number that could be such a day is
// changed: where the result then moves by whole days, that number was the day.
function checkDay(source) {
  const day = 864e5, about = (milliseconds, days) => Math.abs(milliseconds - days * day) <= 36e5 * 2;
  for (const match of source.matchAll(/\d+/g)) {
    const typed = Number(match[0]);
    if (typed < 29 || typed > 31) continue;
    const instead = value => new Date(source.slice(0, match.index) + value + source.slice(match.index + match[0].length));
    const middle = instead(15);
    if (!about(middle - instead(14), 1) || !about(new Date(source) - middle, typed - 15)) continue;
    const last = new Date(middle);
    last.setUTCMonth(middle.getUTCMonth() + 1, 0);
    const days = last.getUTCDate();
    if (typed > days) throw new Error(`There is no ${typed} ${last.toLocaleString('en', { month: 'long', timeZone: 'UTC' })} ${last.getUTCFullYear()}. That month has ${days} days.`);
  }
}
for (const id of ['timestamp-converter', 'unix-timestamp', 'iso-8601-formatter']) {
  tools[id] = tool('Convert dates between ISO 8601 and Unix seconds or milliseconds.', [field('value', 'Timestamp or date', '', 'text', { placeholder: '2026-01-01T00:00:00Z or 1767225600' })], ({ value }) => {
    const source = value.trim();
    const date = !source ? new Date() : /^-?\d+(?:\.\d+)?$/.test(source) ? new Date(Number(source) * (Math.abs(Number(source)) < 1e11 ? 1000 : 1)) : new Date(source);
    if (Number.isNaN(+date)) throw new Error('Enter a valid date or timestamp.');
    checkDay(source);
    return { stats: { 'ISO 8601': date.toISOString(), 'Unix seconds': Math.floor(+date / 1000), 'Unix milliseconds': +date, Local: date.toLocaleString() } };
  });
}
const urlInput = [field('url', 'URL', '', 'text', { placeholder: 'https://example.test/page?utm_source=newsletter' })];
function readURL(value) {
  try { return new URL(value); }
  catch { throw new Error('Enter a full address, such as https://example.test/page.'); }
}
tools['url-parser'] = tool('Break a URL into its origin, path, query and fragment.', urlInput, ({ url }) => {
  const parsed = readURL(url);
  return { stats: { Origin: parsed.origin, Protocol: parsed.protocol, Host: parsed.hostname, Port: parsed.port || 'Default', Path: parsed.pathname, Fragment: parsed.hash || '—' }, table: { headers: ['Query key', 'Value'], rows: [...parsed.searchParams] } };
});
for (const id of ['url-cleaner', 'utm-cleaner']) tools[id] = tool('Strip common tracking parameters from a URL.', urlInput, ({ url }) => {
  const parsed = readURL(url);
  // The other parameters keep their exact spelling, which signed links depend on.
  const parts = parsed.search.slice(1).split('&');
  const kept = parts.filter(part => !/^utm_|^(?:fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|_ga)$/i.test([...new URLSearchParams(part).keys()][0] ?? ''));
  if (kept.length < parts.length) parsed.search = kept.length ? '?' + kept.join('&') : '';
  return parsed.toString();
});
map('query-string-parser', 'Decode a query string into its key-value pairs.', input => {
  const source = input.trim(), mark = source.indexOf('?'), before = source.slice(0, Math.max(mark, 0));
  // Text in front of the first "?" is an address unless it looks like parameters, as in a=1&next=/b?c=2.
  const address = mark >= 0 && (!/[=&]/.test(before) || /^(?:[a-z][a-z\d+.-]*:\/\/|\/|(?:localhost|[\w-]+(?:\.[\w-]+)+)(?::\d+)?\/)/i.test(before));
  const bare = mark < 0 && /^https?:\/\/[^=&\s]*$/i.test(source);
  const rows = bare ? [] : [...new URLSearchParams(address ? source.slice(mark + 1).split('#')[0] : source)];
  return { table: { headers: ['Key', 'Value'], rows }, ...(bare ? { note: 'This address has no query string.' } : {}) };
});
map('query-string-builder', 'Encode one key=value pair per line into a query string.', input => {
  const given = lines(input), skipped = given.filter(line => line.trim() && !line.includes('='));
  const query = new URLSearchParams(given.filter(line => line.includes('=')).map(line => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1)])).toString();
  return skipped.length ? { text: query, note: `Left out, because there is no "=": ${skipped.map(line => line.trim()).join(', ')}. Write name= for an empty value.` } : query;
});
tools['utm-builder'] = tool('Build a campaign URL with UTM parameters.', [...urlInput, ...['source', 'medium', 'campaign', 'term', 'content'].map(key => field(key, 'UTM ' + key))], values => {
  const url = readURL(values.url);
  for (const key of ['source', 'medium', 'campaign', 'term', 'content']) if (values[key]) url.searchParams.set('utm_' + key, values[key]);
  return url.toString();
});
tools['github-url-parser'] = tool('Extract repository information and clone or raw-file URLs.', urlInput, ({ url }) => {
  const parsed = readURL(url);
  if (parsed.hostname !== 'github.com') throw new Error('Enter a github.com repository URL.');
  const [owner, repoName, kind, ...rest] = parsed.pathname.split('/').filter(Boolean);
  if (!owner || !repoName) throw new Error('Enter a repository URL.');
  const repo = repoName.replace(/\.git$/, '');
  // Only these pages name a branch, tag or commit. /pull/5 and /issues/12 do not.
  const tag = kind === 'releases' && ['tag', 'download'].includes(rest[0]);
  let named = ['tree', 'blob', 'raw', 'blame', 'commits', 'commit', 'edit', 'new', 'find', 'delete', 'upload', 'zipball', 'tarball', 'archive'].includes(kind) ? rest : tag ? rest.slice(1) : [];
  // Raw links and some branch links give the full name of the ref, as in refs/heads/main.
  if (named[0] === 'refs' && ['heads', 'tags'].includes(named[1]) && named[2]) named = named.slice(2);
  // Behind these pages there is nothing but the name of the ref, slashes included.
  if (named.length && (['zipball', 'tarball'].includes(kind) || tag && rest[0] === 'tag')) named = [named.join('/')];
  if (named.length && kind === 'archive') {
    const path = named.join('/').replace(/\.(?:zip|tar\.gz)$/, '');
    // Package build files use <ref>/<repository>-<version>.tar.gz. There the file name is no part of the ref. A
    // branch such as fix/<repository>-server has no version in it and does not repeat what stands before it.
    const file = named.length > 1 && path !== named.join('/') ? path.slice(path.lastIndexOf('/') + 1) : '';
    const ref = named.slice(0, -1).join('/'), version = file.toLowerCase().startsWith(`${repo.toLowerCase()}-`) ? file.slice(repo.length + 1) : '';
    named = [version && (/\d/.test(version) || version === ref.replaceAll('/', '-')) ? ref : path];
  }
  const [ref, ...file] = named;
  const branch = ref ?? 'HEAD';
  return { stats: { Owner: owner, Repository: repo, Branch: ref ?? (kind ? '—' : 'HEAD'), Path: file.join('/') || '—' }, text: `Clone: https://github.com/${owner}/${repo}.git\nArchive: https://github.com/${owner}/${repo}/archive/${branch}.zip` + (kind === 'blob' && file.length ? `\nRaw: https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${file.join('/')}` : '') };
});

const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const requestFields = [...urlInput, choice('method', 'Method', methods), text('headers', 'Headers (one per line)'), text('body', 'Request body')];
function requestHeaders(value) {
  return lines(value).filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]);
}
// One entry per name, because an object keeps only the last value of a repeated header.
function joinedHeaders(pairs) {
  const headers = new Map();
  for (const [key, value] of pairs) {
    const id = key.toLowerCase(), seen = headers.get(id);
    if (seen) seen[1] += (id === 'cookie' ? '; ' : ', ') + value; else headers.set(id, [key, value]);
  }
  return Object.fromEntries(headers.values());
}
function requestCode({ url, method, headers, body }, target) {
  if (!url.trim()) throw new Error('Enter the request URL.');
  const pairs = requestHeaders(headers);
  // A semicolon instead of the colon sends the header with an empty value. "Name:" would leave it out.
  const header = (key, val, colon) => shellSingle(val ? key + colon + val : key + ';');
  // "curl -X HEAD" waits for a body that never comes, and fetch() throws for a GET or HEAD request with one.
  const head = target === 'cURL' && method === 'HEAD';
  const refused = body && (head || target === 'Fetch' && ['GET', 'HEAD'].includes(method));
  const sent = refused ? '' : body;
  const note = refused ? `${head ? 'curl' : 'fetch()'} cannot send a body with ${method}, so it is left out. Choose POST or another method to send it.` : '';
  const config = { method, ...(pairs.length ? { headers: joinedHeaders(pairs) } : {}), ...(sent ? { [target === 'Axios' ? 'data' : 'body']: sent } : {}) };
  const code = target === 'cURL' ? ['curl', head ? '--head' : '-X ' + shellQuote(method), shellSingle(url), ...pairs.map(([key, val]) => '-H ' + header(key, val, ': ')), ...(sent ? ['--data-raw ' + shellSingle(sent)] : [])].join(' ')
    : target === 'HTTPie' ? ['http', shellQuote(method), shellSingle(url), ...pairs.map(([key, val]) => header(key, val, ':')), ...(sent ? ['--raw ' + shellSingle(sent)] : [])].join(' ')
      : target === 'Axios' ? `const response = await axios(${pretty({ url, ...config })});\nconsole.log(response.data);` : `const response = await fetch(${JSON.stringify(url)}, ${pretty(config)});\nconsole.log(await response.text());`;
  return { code, note };
}
const withNotes = (code, notes) => notes.filter(Boolean).length ? { text: code, note: notes.filter(Boolean).join(' ') } : code;
for (const [id, target] of Object.entries({ 'curl-generator': 'cURL', 'fetch-generator': 'Fetch', 'axios-generator': 'Axios', 'httpie-generator': 'HTTPie' })) {
  tools[id] = tool(`Generate a ${target} request from a URL, headers and body.`, requestFields, values => { const { code, note } = requestCode(values, target); return withNotes(code, [note]); });
}
const curlShort = { X: 'request', H: 'header', d: 'data', G: 'get', I: 'head', A: 'user-agent', e: 'referer', b: 'cookie', u: 'user', s: 'silent', S: 'show-error', L: 'location', k: 'insecure', v: 'verbose', i: 'include', f: 'fail', N: 'no-buffer', g: 'globoff', '#': 'progress-bar', o: 'output', O: 'remote-name', m: 'max-time', F: 'form', T: 'upload-file', x: 'proxy', K: 'config', c: 'cookie-jar', w: 'write-out', 0: 'http1.0', 4: 'ipv4', 6: 'ipv6' };
const curlValues = new Set(['request', 'header', 'data', 'data-ascii', 'data-raw', 'data-binary', 'data-urlencode', 'json', 'url', 'user-agent', 'referer', 'cookie', 'user', 'oauth2-bearer', 'output', 'max-time', 'connect-timeout', 'retry', 'retry-delay', 'retry-max-time', 'write-out', 'cookie-jar', 'max-redirs']);
const curlSilent = new Set(['silent', 'show-error', 'location', 'compressed', 'verbose', 'include', 'fail', 'fail-with-body', 'no-buffer', 'globoff', 'progress-bar', 'no-progress-meter', 'http1.0', 'http1.1', 'http2', 'http3', 'ipv4', 'ipv6']);
const curlDropped = new Set(['insecure', 'output', 'remote-name', 'max-time', 'connect-timeout', 'retry', 'retry-delay', 'retry-max-time', 'write-out', 'cookie-jar', 'max-redirs']);
// Escapes like curl's --data-urlencode: "content", "=content" or "name=content", with + for a space.
function curlEncode(value) {
  const at = value.search(/[=@]/);
  if (value[at] === '@') throw new Error(`curl reads ${value.slice(at)} from a file, which this page cannot open. Put the content itself into the command.`);
  const encode = part => encodeURIComponent(part).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase()).replaceAll('%20', '+');
  return at > 0 ? value.slice(0, at + 1) + encode(value.slice(at + 1)) : encode(value.slice(at + 1));
}
function readCurl(input) {
  let { words, rest, variables, redirects } = readCommand(input, { cmd: true });
  // An address on a line of its own without a backslash before it.
  while (/^\s*\^?['"]?https?:\/\//i.test(rest) && !words.some(word => /^https?:\/\//i.test(word)))
    ({ words, rest, variables, redirects } = readCommand(input, { cmd: true, through: input.length - rest.length + 1 }));
  if (words[0] === '$') words.shift();
  if (!/^(?:.*[\\/])?curl(?:\.exe)?$/.test(words.shift() || '')) throw new Error('Enter a cURL command.');
  const headers = [], dropped = [], urls = [];
  let method = '', data = null, get = false, head = false, form = false, json = false, optionsEnd = false;
  const file = (value, option) => { if (value.startsWith('@')) throw new Error(`curl reads ${option} ${value} from a file, which this page cannot open. Put the content itself into the command.`); return value; };
  // A header that an option adds. The last option counts, except that a token goes before a password and cookies are joined.
  const own = (name, value) => {
    const seen = headers.find(header => header[2] && header[0] === name);
    if (!seen) headers.push([name, value, true]);
    else if (name === 'Cookie') seen[1] += '; ' + value;
    else if (!(name === 'Authorization' && /^Basic /.test(value) && /^Bearer /.test(seen[1]))) seen[1] = value;
  };
  const append = (value, joint = '&') => { data = data === null ? value : data + joint + value; };
  const apply = (name, value, written) => {
    if (name === 'request') method = value;
    else if (name === 'header') {
      const line = file(value, written), at = line.search(/[:;]/);
      if (at < 0) return;
      const key = line.slice(0, at).trim(), content = line.slice(at + 1).trim();
      // "Name:" removes a header that curl would add, and "Name;" sends it empty.
      if (line[at] === ':' ? content : !content) headers.push([key, line[at] === ':' ? content : '']);
      else if (line[at] === ':') headers.push([key, null]);
    } else if (['data', 'data-ascii', 'data-binary'].includes(name)) { append(file(value, written)); form = true; }
    else if (name === 'data-raw') { append(value); form = true; }
    else if (name === 'data-urlencode') { append(curlEncode(value)); form = true; }
    else if (name === 'json') { append(file(value, written), ''); json = true; }
    else if (name === 'get') get = true;
    else if (name === 'head') head = true;
    else if (name === 'url') urls.push(value);
    else if (name === 'user-agent') own('User-Agent', value || null);
    else if (name === 'referer') own('Referer', value.replace(/;auto$/, '') || null);
    else if (name === 'oauth2-bearer') own('Authorization', 'Bearer ' + value);
    else if (name === 'user') own('Authorization', 'Basic ' + toBase64(utf8(value.includes(':') ? value : value + ':')));
    else if (name === 'cookie') { if (!value.includes('=')) throw new Error(`curl reads the cookies from the file ${value}, which this page cannot open. Write them as name=value.`); own('Cookie', value); }
    else if (curlDropped.has(name)) dropped.push(written);
    else if (!curlSilent.has(name)) throw new Error('Unsupported cURL argument: ' + written);
  };
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const next = () => { if (i + 1 >= words.length) throw new Error(`${word} needs a value after it.`); return words[++i]; };
    if (optionsEnd || word[0] !== '-' || word === '-') urls.push(word);
    else if (word === '--') optionsEnd = true;
    else if (word.startsWith('--')) apply(word.slice(2), curlValues.has(word.slice(2)) ? next() : '', word);
    else for (let j = 1; j < word.length; j++) {
      const name = curlShort[word[j]];
      if (!curlValues.has(name)) { apply(name, '', '-' + word[j]); continue; }
      apply(name, word.slice(j + 1) || next(), '-' + word[j]);
      break;
    }
  }
  if (!urls.length) throw new Error('The command has no address.');
  if (urls.length > 1) throw new Error(`The command has more than one address: ${urls.join(', ')}. Convert one request at a time.`);
  let url = /^[a-z][a-z\d+.-]*:\/\//i.test(urls[0]) ? urls[0] : 'http://' + urls[0], body = data ?? '';
  if (data !== null && (get || head)) { const [address, ...fragment] = url.split('#'); url = address + (address.includes('?') ? '&' : '?') + data + (fragment.length ? '#' + fragment.join('#') : ''); body = ''; form = json = false; }
  // curl leaves out what an option adds when -H names the same header, even without a value.
  const typed = new Set(headers.filter(([, , fromOption]) => !fromOption).map(([name]) => name.toLowerCase()));
  const given = name => headers.some(([key]) => key.toLowerCase() === name);
  if (json && !given('content-type')) headers.push(['Content-Type', 'application/json']);
  if (json && !given('accept')) headers.push(['Accept', 'application/json']);
  if (form && !given('content-type')) headers.push(['Content-Type', 'application/x-www-form-urlencoded']);
  const notes = [], left = [...redirects, rest.trim()].filter(Boolean);
  if (left.length) notes.push('Only the first command was converted. Left out: ' + left.join(' '));
  if (dropped.length) notes.push(`Not converted: ${[...new Set(dropped)].join(', ')}.`);
  if (variables.length) notes.push(`${variables.join(', ')} is filled in by the shell. Replace it with its value.`);
  return { url, method: method || (head ? 'HEAD' : data !== null && !get ? 'POST' : 'GET'), headers: headers.filter(([name, value, fromOption]) => value !== null && !(fromOption && typed.has(name.toLowerCase()))), body, notes };
}
tools['curl-converter'] = tool('Convert a common cURL invocation into Fetch, Axios or HTTPie code.', [text('input', 'cURL command'), choice('target', 'Target', ['Fetch', 'Axios', 'HTTPie'])], ({ input, target }) => {
  const { url, method, headers, body, notes } = readCurl(input);
  const { code, note } = requestCode({ url, method, headers: headers.map(([key, value]) => `${key}: ${value}`).join('\n'), body }, target);
  return withNotes(code, [note, ...notes]);
});
const status = { 100: 'Continue', 101: 'Switching Protocols', 102: 'Processing', 103: 'Early Hints', 200: 'OK', 201: 'Created', 202: 'Accepted', 203: 'Non-Authoritative Information', 204: 'No Content', 205: 'Reset Content', 206: 'Partial Content', 207: 'Multi-Status', 208: 'Already Reported', 226: 'IM Used', 300: 'Multiple Choices', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 305: 'Use Proxy', 307: 'Temporary Redirect', 308: 'Permanent Redirect', 400: 'Bad Request', 401: 'Unauthorized', 402: 'Payment Required', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable', 407: 'Proxy Authentication Required', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 411: 'Length Required', 412: 'Precondition Failed', 413: 'Content Too Large', 414: 'URI Too Long', 415: 'Unsupported Media Type', 416: 'Range Not Satisfiable', 417: 'Expectation Failed', 418: "I'm a teapot", 421: 'Misdirected Request', 422: 'Unprocessable Content', 423: 'Locked', 424: 'Failed Dependency', 425: 'Too Early', 426: 'Upgrade Required', 428: 'Precondition Required', 429: 'Too Many Requests', 431: 'Request Header Fields Too Large', 451: 'Unavailable For Legal Reasons', 500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout', 505: 'HTTP Version Not Supported', 506: 'Variant Also Negotiates', 507: 'Insufficient Storage', 508: 'Loop Detected', 510: 'Not Extended', 511: 'Network Authentication Required' };
const mime = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', xml: 'application/xml', csv: 'text/csv', txt: 'text/plain', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', pdf: 'application/pdf', zip: 'application/zip', mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', wasm: 'application/wasm', woff2: 'font/woff2' };
function lookup(description, headers, items) {
  return tool(description, [field('query', 'Filter')], ({ query }) => ({ table: { headers, rows: Object.entries(items).filter(row => row.join(' ').toLowerCase().includes(query.toLowerCase())) } }), { auto: true, live: true });
}
tools['http-status'] = lookup('Look up standard HTTP status codes.', ['Code', 'Meaning'], status);
tools['mime-lookup'] = lookup('Look up media types by extension.', ['Extension', 'Media type'], mime);
tools['http-headers-reference'] = lookup('Look up commonly used HTTP headers.', ['Header', 'Purpose'], {
  Accept: 'Preferred response media types', Authorization: 'Request credentials', 'Cache-Control': 'Caching directives', 'Content-Type': 'Body media type', 'Content-Length': 'Body size in bytes',
  Cookie: 'Request cookies', ETag: 'Entity validator', 'If-None-Match': 'Conditional request validator', Location: 'Redirect or new resource URL', Origin: 'Request origin', Referer: 'Referring page', 'Set-Cookie': 'Store a cookie', 'User-Agent': 'Client description', Vary: 'Cache key dimensions',
});
tools['git-commands'] = lookup('Find common Git commands and their purposes.', ['Command', 'Purpose'], {
  'git status --short': 'Show working tree changes', 'git log --oneline --graph': 'Inspect history', 'git diff --staged': 'Review staged changes', 'git switch -c <branch>': 'Create and switch to a branch',
  'git restore --staged <file>': 'Unstage a file', 'git revert <commit>': 'Record an inverse commit', 'git fetch --prune': 'Refresh remote-tracking branches', 'git stash push -u': 'Temporarily store changes', 'git bisect start': 'Start narrowing down a regression',
});
tools['gitignore-generator'] = tool('Compose common ignore rules for development projects.', [toggle('node', 'Node.js', true), toggle('python', 'Python'), toggle('rust', 'Rust'), toggle('ide', 'IDE settings', true), toggle('os', 'OS and environment files', true)], options => Object.entries({
  node: 'node_modules/\ndist/\ncoverage/', python: '.venv/\n__pycache__/\n*.py[cod]\n.pytest_cache/', rust: 'target/', ide: '.idea/\n.vscode/', os: '.DS_Store\nThumbs.db\n.env\n.env.local',
}).filter(([key]) => options[key]).map(([, value]) => value).join('\n\n') + '\n');
tools['conventional-commit'] = tool('Compose a Conventional Commit message.', [choice('type', 'Type', ['feat', 'fix', 'docs', 'refactor', 'test', 'chore', 'perf', 'build', 'ci', 'style']), field('scope', 'Scope'), field('subject', 'Summary'), text('body', 'Details'), toggle('breaking', 'Breaking change')], ({ type, scope, subject, body, breaking }) => `${type}${scope ? '(' + scope + ')' : ''}${breaking ? '!' : ''}: ${subject.trim()}${body.trim() ? '\n\n' + body.trim() : ''}`);
tools['git-branch-name'] = tool('Convert an issue title into a Git branch name.', [field('title', 'Issue title'), choice('prefix', 'Prefix', ['feature', 'fix', 'chore', 'docs', 'none'])], ({ title, prefix }) => {
  let name = slug(title.replace(/[ßẞ]/g, 'ss'));
  // A file system allows 255 bytes for the file that Git keeps a branch in, so very long titles are shortened.
  while (utf8(name).length > 240) name = name.includes('-') ? name.slice(0, name.lastIndexOf('-')) : [...name].slice(0, -1).join('');
  if (!name) throw new Error('Enter a title with letters or digits to name the branch after.');
  return (prefix === 'none' ? '' : prefix + '/') + name;
});
map('semver-parser', 'Inspect the parts of a semantic version.', async input => {
  const semver = await import('semver');
  const value = semver.parse(input.trim());
  if (!value) throw new Error('Enter a valid semantic version.');
  return { stats: { Major: value.major, Minor: value.minor, Patch: value.patch, Prerelease: value.prerelease.join('.') || '—', Build: value.build.join('.') || '—' } };
}, [], false);
tools['semver-calculator'] = tool('Increment or compare semantic versions and check ranges.', [field('version', 'Version', '1.2.3'), choice('action', 'Action', ['major', 'minor', 'patch', 'prerelease', 'Compare', 'Satisfies range']), field('other', 'Second version or range')], async ({ version, action, other }) => {
  const semver = await import('semver');
  if (!semver.valid(version)) throw new Error('Enter a valid semantic version.');
  if (action === 'Compare') {
    if (!semver.valid(other)) throw new Error('Enter a second version to compare with, such as 1.2.0.');
    return ['Previous version', 'Same version', 'Later version'][semver.compare(version, other) + 1];
  }
  if (action === 'Satisfies range') {
    // satisfies() takes an empty range for "any version" and answers false for one it cannot read.
    if (!other.trim() || semver.validRange(other) === null) throw new Error('Enter a version range, such as ^1.2.0 or >=2.0.0 <3.0.0.');
    return String(semver.satisfies(version, other));
  }
  return semver.inc(version, action);
});
tools['ascii-table'] = tool('Make a fixed-width text table from comma-separated rows.', [text('input', 'CSV')], async ({ input }) => {
  const { default: Papa } = await import('papaparse');
  const { data } = Papa.parse(input, { skipEmptyLines: true });
  const rows = data.map(row => row.map(cell => cell.replaceAll('\t', '    ').split(/\r\n?|\n/)));
  // Loops, because a list of this length cannot be spread into Math.max.
  const widest = (values, start) => values.reduce((most, value) => Math.max(most, value), start);
  const widths = rows.reduce((widths, row) => { row.forEach((cell, i) => { widths[i] = widest(cell.map(displayWidth), widths[i] || 0); }); return widths; }, []);
  const rule = '+' + widths.map(width => '-'.repeat(width + 2)).join('+') + '+';
  const pad = (value, width) => value + ' '.repeat(width - displayWidth(value));
  // A row is as tall as its tallest cell.
  const draw = row => Array.from({ length: widest(row.map(cell => cell.length), 1) }, (_, line) => '| ' + widths.map((width, j) => pad(row[j]?.[line] || '', width)).join(' | ') + ' |');
  return [rule, ...rows.flatMap((row, i) => [...draw(row), ...(i === 0 ? [rule] : [])]), rule].join('\n');
});
// setuid, setgid and sticky, each written in the execute place of its group: s and S, s and S, t and T.
const specialBits = [[4, 's'], [2, 's'], [1, 't']];
tools['chmod-calculator'] = tool('Convert octal Unix permissions to symbolic mode and back.', [field('mode', 'Mode', '755', 'text', { placeholder: '755, 4755, rwxr-xr-x or -rwsr-xr-x' })], ({ mode }) => {
  const source = mode.trim();
  if (/^[0-7]{3,4}$/.test(source)) {
    const special = source.length === 4 ? Number(source[0]) : 0;
    const symbolic = [...source.slice(-3)].map((digit, group) => {
      const [bit, letter] = specialBits[group];
      const [read, write, run] = [4, 2, 1].map(value => Number(digit) & value);
      return (read ? 'r' : '-') + (write ? 'w' : '-') + (special & bit ? (run ? letter : letter.toUpperCase()) : run ? 'x' : '-');
    }).join('');
    return { stats: { Octal: source, Symbolic: symbolic } };
  }
  // ls -l puts the file type in front, and "." or "+" behind for extended attributes.
  const symbolic = /^[-bcdlps]?((?:[r-][w-][xsS-]){2}[r-][w-][xtT-])[.+@]?$/.exec(source)?.[1];
  if (!symbolic) throw new Error('Enter three or four octal digits, or symbolic permissions such as rwxr-xr-x.');
  let special = 0;
  const digits = symbolic.match(/.{3}/g).map(([read, write, run], group) => {
    if ('sStT'.includes(run)) special += specialBits[group][0];
    return (read === 'r' ? 4 : 0) + (write === 'w' ? 2 : 0) + ('xst'.includes(run) ? 1 : 0);
  }).join('');
  return { stats: { Symbolic: symbolic, Octal: (special || '') + digits } };
});
const sqlDialect = choice('dialect', 'SQL dialect', ['sql', 'postgresql', 'mysql', 'sqlite', 'bigquery', 'tsql']);
for (const id of ['sql-formatter', 'sql-minifier']) {
  map(id, id === 'sql-formatter' ? 'Format SQL with your preferred dialect.' : 'Compact SQL while preserving quoted strings.', async (input, { dialect }) => {
    if (id === 'sql-minifier') return minifySQL(input, dialect);
    const { format } = await import('sql-formatter');
    return format(input, { language: dialect, keywordCase: 'upper' });
  }, [sqlDialect], false);
}
// Numbers, dates and binary data are written the way they were typed, so that 1.10, 007, 1e400 and time zones stay
// as they are. A tag that does not fit its content, such as !!str on a map or !!bool on "maybe", leaves the content
// as it was too: the writer for that tag would put "undefined", "true" or ".nan" in its place.
function asWritten(tags) {
  const string = tags.find(tag => tag.tag === 'tag:yaml.org,2002:str');
  return tags.map(tag => tag.collection ? tag : { ...tag, stringify(node, ...rest) {
    if (node.items) return node.toString(...rest);
    if (typeof node.value === 'string' && !tag.identify?.(node.value)) return string.stringify(node, ...rest);
    if (node.source !== undefined) {
      if (/:(?:int|float|timestamp|merge)$/.test(tag.tag)) return node.source;
      if (tag.tag.endsWith(':binary')) return string.stringify({ type: node.type, comment: node.comment, value: node.source }, ...rest);
    }
    return (tag.stringify ?? string.stringify)(node, ...rest);
  } });
}
// A document that holds nothing, such as what follows a last "---".
const emptyDocument = document => !document.contents || document.contents.value === null && document.contents.source === '';
// The parser gives a comment to the deepest block that is still open, also when it is written further left, such as a
// heading for the next section. This moves those comments out, in the syntax tree, and says whether there were any.
function outdentComments(block) {
  if (!['block-map', 'block-seq'].includes(block?.type)) return false;
  let moved = false;
  for (let i = 0; i < block.items.length; i++) {
    const { key, value } = block.items[i];
    if (outdentComments(key)) moved = true;
    if (outdentComments(value)) moved = true;
    const last = value?.items?.at(-1);
    if (!last?.start || last.key !== undefined || last.value !== undefined || last.sep || !['block-map', 'block-seq'].includes(value.type)) continue;
    // A list may start in the same column as the name above it. A comment in that column is about the next name.
    const limit = value.indent > block.indent ? value.indent : value.indent + 1;
    // An empty item also holds its "-" or "?" sign, an anchor or a tag. Those, and what stands before them, stay.
    const own = last.start.findLastIndex(token => !['space', 'newline', 'comment'].includes(token.type));
    let from = last.start.findIndex((token, at) => at > own && token.type === 'comment' && token.indent < limit);
    if (from < 0) continue;
    // Blank lines in front of the comment go with it, the end of the line before stays.
    while (from && ['space', 'newline'].includes(last.start[from - 1].type)) from--;
    if (from) from = last.start.findIndex((token, at) => at >= from && token.type === 'newline') + 1;
    const comments = last.start.splice(from);
    if (block.items[i + 1]) block.items[i + 1].start = comments.concat(block.items[i + 1].start);
    else block.items.push({ start: comments });
    moved = true;
  }
  return moved;
}
// What each document begins with: its %YAML and %TAG lines, and the tag and anchor on its "---" line.
function documentHeads(tokens) {
  const found = [];
  let lines = [];
  for (const token of tokens) {
    if (token.type === 'directive') lines.push(token.source.trimEnd());
    else if (token.type === 'document') {
      const marker = token.start.findIndex(part => part.type === 'doc-start');
      const rest = marker < 0 ? [] : token.start.slice(marker + 1), end = rest.findIndex(part => !['space', 'tag', 'anchor'].includes(part.type));
      found.push({ directives: lines.join('\n'), properties: rest.slice(0, end < 0 ? rest.length : end).filter(part => part.type !== 'space').map(part => part.source) });
      lines = [];
    }
  }
  return found;
}
function formatYAML(yaml, documents, heads, input) {
  // Only comments, or nothing at all.
  if (!documents.length) return input.trim() ? input.trimEnd() + '\n' : '';
  return documents.map((document, i) => {
    // Not while reading: the package adds tags such as !!binary to this list as it meets them.
    document.schema.tags = asWritten(document.schema.tags);
    // Indented blocks instead of [a, b] and {a: 1}. Empty ones stay as they are.
    // A key left empty, as in "? ", is written as ~. The package would write ": null", which other readers refuse.
    // A block text with nothing in it cannot carry a comment behind its "|" or ">": the package puts the comment on
    // the next line, where it becomes the text. It is written as "" instead.
    yaml.visit(document, {
      Scalar: (_, node) => { if (node.source === '' && node.comment && /^BLOCK_/.test(node.type)) node.type = 'QUOTE_DOUBLE'; },
      Collection: (_, node) => { if (node.items.length) node.flow = false; },
      Pair: (_, { key }) => { if (yaml.isScalar(key) && key.value === null && !key.source) key.source = '~'; },
    });
    // A block text that is a whole document would be written without indentation, which other readers take for an
    // empty text. Written as the item of a list it is indented, and then the "- " goes.
    // With no visible line it has nothing to take an indentation from, and a comment below it would become its text.
    const root = document.contents;
    if (yaml.isScalar(root) && /^BLOCK_/.test(root.type) && !root.source.trim()) root.type = 'QUOTE_DOUBLE';
    const block = yaml.isScalar(root) && /^BLOCK_/.test(root.type);
    if (block) (document.contents = new yaml.YAMLSeq()).items.push(root);
    let output = document.toString();
    if (block) output = output.replace(/^- (?=(?:[&!]\S* )*[|>])/m, '');
    // The package writes directives of its own: again in front of later YAML 1.1 documents, where they need a
    // "..." line first, and without a %TAG that only a later document uses. The lines of the input replace them.
    const written = document.directives.toString(document), { directives, properties } = heads[i];
    if (written) output = output.replace(written + '\n', '');
    // Some readers, such as Unity's, expect the tag and anchor of a document beside its "---", in the typed order.
    if (properties.length) output = output.replace(/^---\n((?:[&!]\S* )*[&!]\S*)$/m, (all, own) => own.split(' ').length === properties.length ? '--- ' + properties.join(' ') : all);
    if (directives) output = output.replace(/^---(?=[ \n])/m, () => directives + '\n---');
    return emptyDocument(document) ? output.replace(/\n{2,}$/, '\n') : output;
  }).join('');
}
for (const id of ['yaml-formatter', 'yaml-json']) {
  map(id, 'Parse YAML and convert between YAML and JSON.', async (input, { mode }) => {
    const yaml = await import('yaml');
    if (mode === 'JSON to YAML') return yaml.stringify(parseJSON(input));
    const documents = await readYAMLStream(input);
    for (const document of documents) if (document.errors.length) throw document.errors[0];
    if (mode !== 'YAML to JSON') {
      const tokens = [...new yaml.Parser().parse(input)];
      const moved = tokens.filter(token => token.type === 'document' && outdentComments(token.value)).length;
      // The mistakes are reported above, so this second reading only has to place the comments. Should it fail
      // all the same, the comments stay where the first reading put them.
      const placed = moved ? [...new yaml.Composer({ intAsBigInt: true, uniqueKeys: false }).compose(tokens, true, input.length)] : documents;
      return formatYAML(yaml, placed.some(document => document.errors.length) ? documents : placed, documentHeads(tokens), input);
    }
    const data = documents.filter(document => !emptyDocument(document)).map(document => shortIntegers(document.toJS({ maxAliasCount: 100 })));
    if (data.length < 2) return pretty(data[0] ?? null);
    return { text: pretty(data), note: `The input holds ${data.length} documents. The JSON is a list with one entry for each.` };
  }, [choice('mode', 'Conversion', id === 'yaml-formatter' ? ['Format YAML', 'YAML to JSON'] : ['YAML to JSON', 'JSON to YAML'])], false);
}
// The browser's XML parser is the judge. Its message names the line and column of the first mistake.
function checkXML(source) {
  const parsed = new DOMParser().parseFromString(source, 'application/xml');
  const found = ['http://www.w3.org/1999/xhtml', 'http://www.mozilla.org/newlayout/xml/parsererror.xml'].map(space => parsed.getElementsByTagNameNS(space, 'parsererror')[0]).find(Boolean);
  if (!found) return;
  // Chromium puts the message in an element of its own, between two headings that are no part of it.
  const report = (found.getElementsByTagName('div')[0] || found).textContent;
  const chromium = /error on line (\d+) at column (\d+): ([^]*?)(?=error on line \d+ at column |$)/.exec(report);
  const firefox = /XML Parsing Error: ([^\n]*)[^]*?Line Number (\d+), Column (\d+)/.exec(report);
  const [message, line, column] = chromium ? [chromium[3].replace(/\s+/g, ' ').trim(), chromium[1], chromium[2]] : firefox ? firefox.slice(1) : [report.split('\n')[0]];
  const external = /entity/i.test(message) && /<!DOCTYPE[^>[]*\s(?:SYSTEM|PUBLIC)\s/.test(source);
  throw new Error(message.replace(/\.$/, '') + (line ? ` (line ${line}, column ${column})` : '') + (external ? '. The DTD that DOCTYPE names is not loaded here.' : ''));
}
for (const id of ['xml-formatter', 'xml-validator']) {
  map(id, id === 'xml-validator' ? 'Check whether XML is well formed.' : 'Indent and format XML markup.', input => {
    checkXML(input);
    return id === 'xml-validator' ? 'Valid XML.' : formatXML(input);
  }, [], false);
}
for (const lang of ['html', 'css']) {
  map(lang + '-formatter', `Format ${lang.toUpperCase()} with consistent indentation.`, async input => {
    const [prettier, plugin] = await Promise.all([import('prettier/standalone'), lang === 'html' ? import('prettier/plugins/html') : import('prettier/plugins/postcss')]);
    return prettier.format(input, { parser: lang, plugins: [plugin] });
  }, [], false);
}
map('html-minifier', 'Remove comments and formatting whitespace between block elements.', minifyHTML);
map('css-minifier', 'Remove CSS comments and compact safe whitespace.', minifyCSS, [], false);
tools['browser-info'] = tool('Inspect the features your browser reports.', [], () => ({ stats: {
  Browser: navigator.userAgent, Languages: navigator.languages.join(', '), Platform: navigator.platform,
  'CPU threads': navigator.hardwareConcurrency, 'Screen size': `${screen.width} × ${screen.height}`,
  'Secure context': String(window.isSecureContext), 'Time zone': Intl.DateTimeFormat().resolvedOptions().timeZone,
} }), { auto: true });
map('user-agent', 'Identify the major components in a browser user-agent string.', input => {
  const userAgent = input || navigator.userAgent;
  const browser = userAgent.match(/(?:Edg|OPR|Firefox|Chrome|Version)\/[\d.]+/g)?.at(-1) || 'Unknown';
  const platform = userAgent.match(/\(([^)]+)\)/)?.[1] || 'Unknown';
  return { stats: { Browser: browser, Platform: platform, Mobile: /Mobile|Android/i.test(userAgent) ? 'Yes' : 'No' }, text: userAgent };
});
tools['keyboard-tester'] = tool('Press keys to inspect key codes and modifier states.', [], null, { widget: 'keyboard' });

const iplib = async () => (await import('ipaddr.js')).default;
function ipNumber(address) {
  return address.toByteArray().reduce((integer, value) => (integer << 8n) | BigInt(value), 0n);
}
function ipString(ipaddr, number, bits) {
  const bytes = Array.from({ length: bits / 8 }, (_, i) => Number(number >> BigInt(bits - (i + 1) * 8) & 255n));
  return ipaddr.fromByteArray(bytes).toString();
}
const cidrInput = [field('cidr', 'CIDR block', '192.168.1.0/24')];
async function cidr(value) {
  const ipaddr = await iplib();
  const [address, prefix] = ipaddr.parseCIDR(value.trim());
  const bits = address.kind() === 'ipv4' ? 32 : 128;
  const size = 1n << BigInt(bits - prefix);
  const first = ipNumber(address) / size * size;
  return { ipaddr, address, prefix, bits, size, first };
}
for (const id of ['subnet-calculator', 'ipv6-calculator']) tools[id] = tool('Inspect the network boundary and address range of a CIDR block.', id === 'ipv6-calculator' ? [field('cidr', 'IPv6 CIDR block', '2001:db8::/48')] : cidrInput, async ({ cidr: input }) => {
  const { ipaddr, prefix, bits, size, first } = await cidr(input);
  return { stats: { Network: ipString(ipaddr, first, bits) + '/' + prefix, First: ipString(ipaddr, first, bits), Last: ipString(ipaddr, first + size - 1n, bits), Addresses: size.toString(), ...(bits === 32 ? { 'Subnet mask': ipString(ipaddr, (1n << 32n) - size, 32), 'Usable hosts': (prefix >= 31 ? size : size - 2n).toString() } : {}) } };
});
tools['cidr-splitter'] = tool('Divide a network into equal smaller subnets.', [...cidrInput, number('target', 'New prefix length', 26, { min: 0, max: 128 })], async ({ cidr: input, target }) => {
  const { ipaddr, prefix, bits, first } = await cidr(input);
  if (target < prefix || target > bits || target - prefix > 12) throw new Error('Choose a larger prefix within the address size and at most 4,096 subnets.');
  const step = 1n << BigInt(bits - target);
  return Array.from({ length: 2 ** (target - prefix) }, (_, i) => ipString(ipaddr, first + BigInt(i) * step, bits) + '/' + target).join('\n');
});
tools['ip-range-to-cidr'] = tool('Cover an inclusive address range with the smallest set of CIDR blocks.', [field('start', 'First address', '192.168.1.0'), field('end', 'Last address', '192.168.1.255')], async ({ start, end }) => {
  const ipaddr = await iplib();
  const first = ipaddr.parse(start);
  const last = ipaddr.parse(end);
  const bits = first.kind() === 'ipv4' ? 32 : 128;
  if (first.kind() !== last.kind()) throw new Error('Use matching address families.');
  let cursor = ipNumber(first);
  const limit = ipNumber(last);
  if (cursor > limit) throw new Error('The end address comes before the start address.');
  const blocks = [];
  while (cursor <= limit) {
    let host = 0;
    while (host < bits && cursor % (2n << BigInt(host)) === 0n && cursor + (2n << BigInt(host)) - 1n <= limit) host++;
    blocks.push(ipString(ipaddr, cursor, bits) + '/' + (bits - host));
    cursor += 1n << BigInt(host);
  }
  return blocks.join('\n');
});
tools['ip-converter'] = tool('Convert IP addresses to integer, hex and expanded forms.', [field('input', 'IP address', '192.168.1.1')], async ({ input }) => {
  const ipaddr = await iplib();
  const address = ipaddr.parse(input.trim());
  const value = ipNumber(address);
  return { stats: { Address: address.toString(), Expanded: address.toNormalizedString(), Decimal: value.toString(), Hexadecimal: value.toString(16) } };
});

tools['cron-helper'] = tool('Build or inspect a five-field cron schedule.', [field('input', 'Cron expression', '0 8 * * 1-5')], ({ input }) => {
  const values = input.trim().split(/\s+/);
  const names = ['Minute', 'Hour', 'Day of month', 'Month', 'Day of week'];
  const ranges = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
  if (values.length !== 5) throw new Error('Enter the five cron fields.');
  const descriptions = values.map((value, i) => {
    const [min, max] = ranges[i];
    const valid = value.split(',').every(part => {
      const match = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
      if (!match || match[2] === '0') return false;
      if (match[1] === '*') return true;
      const [from, to = from] = match[1].split('-').map(Number);
      return from >= min && to <= max && from <= to;
    });
    if (!valid) throw new Error('Invalid ' + names[i].toLowerCase() + ' field.');
    return value === '*' ? 'Every value' : value.startsWith('*/') ? 'Every ' + value.slice(2) + ' values' : value;
  });
  return { stats: Object.fromEntries(names.map((name, i) => [name, descriptions[i]])), text: values.join(' ') };
});

const sampleHar = JSON.stringify({ log: { version: '1.2', entries: [
  { startedDateTime: '2026-01-01T00:00:00Z', time: 42, request: { method: 'GET', url: 'https://example.local/api/items' }, response: { status: 200, content: { mimeType: 'application/json', size: 512 } } },
  { startedDateTime: '2026-01-01T00:00:01Z', time: 230, request: { method: 'POST', url: 'https://example.local/api/items' }, response: { status: 500, content: { mimeType: 'text/html', size: 96 } } },
] } }, null, 2);
tools['har-viewer'] = tool('Inspect a HAR file: requests, statuses, sizes and timings, filterable by text.', [text('input', 'HAR JSON', sampleHar), files('.har,.json', false, 'Open HAR file'), field('filter', 'URL contains (optional)'), toggle('errorsOnly', 'Errors only (4xx and 5xx)')], async ({ input, files: chosen, filter, errorsOnly }) => {
  const file = chosen?.[0];
  const source = file && /\.(har|json)$/i.test(file.name) ? await file.text() : input;
  let doc;
  try { doc = JSON.parse(source); } catch { throw new Error('The input is not valid JSON. Export a HAR file from your browser developer tools.'); }
  const entries = doc?.log?.entries;
  if (!Array.isArray(entries)) throw new Error('No log.entries array was found. This does not look like a HAR file.');
  const rows = entries.map(entry => {
    const url = entry.request?.url || '';
    let path = url;
    try { const parsed = new URL(url); path = parsed.origin + parsed.pathname; } catch { /* Keep the raw text. */ }
    return [entry.request?.method || '—', path, entry.response?.status ?? '—', entry.response?.content?.mimeType || '—', entry.response?.content?.size ?? '—', Math.round(entry.time || 0)];
  }).filter(([, url, status]) => (!filter || url.toLowerCase().includes(filter.toLowerCase())) && (!errorsOnly || Number(status) >= 400));
  const totalTime = entries.reduce((sum, entry) => sum + (entry.time || 0), 0);
  return { stats: { Requests: entries.length, Shown: rows.length, Errors: entries.filter(entry => entry.response?.status >= 400).length, 'Total time (ms)': Math.round(totalTime) }, table: { headers: ['Method', 'URL', 'Status', 'Type', 'Size', 'Time ms'], rows } };
});
tools['cookie-inspector'] = tool('Parse Set-Cookie lines and audit security attributes.', [asSecret(text('input', 'Set-Cookie lines', 'session=abc123; Domain=example.local; Path=/; Secure; HttpOnly; SameSite=Lax\nprefs=dark; Path=/\nlegacy=1; Expires=Wed, 01 Jan 2020 00:00:00 GMT'))], ({ input }) => {
  const rows = [], issues = [];
  for (const line of lines(input)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [pair, ...attributes] = trimmed.split(';').map(part => part.trim());
    const [name, ...rest] = pair.split('=');
    const attrs = Object.fromEntries(attributes.map(attr => { const [key, ...val] = attr.split('='); return [key.toLowerCase(), val.join('=') || true]; }));
    const flags = [];
    if (!('secure' in attrs)) flags.push('No Secure');
    if (!('httponly' in attrs)) flags.push('No HttpOnly');
    if (!('samesite' in attrs)) flags.push('No SameSite');
    if (flags.length) issues.push(`${name}: ${flags.join(', ')}`);
    rows.push([name, attrs.domain || '—', attrs.path || '—', 'secure' in attrs ? 'Yes' : 'No', 'httponly' in attrs ? 'Yes' : 'No', attrs.samesite || '—', attrs.expires || attrs['max-age'] || 'Session', flags.join(', ') || 'None']);
  }
  if (!rows.length) throw new Error('No cookies were found. Paste one Set-Cookie line per cookie.');
  return { stats: { Cookies: rows.length, 'With issues': issues.length }, table: { headers: ['Name', 'Domain', 'Path', 'Secure', 'HttpOnly', 'SameSite', 'Expires', 'Issues'], rows }, text: issues.length ? issues.join('\n') : 'No attribute issues found.' };
});
tools['jwks-viewer'] = tool('Inspect JWKS documents and JWK thumbprints, and convert an RSA JWK to PEM.', [asSecret(text('input', 'JWKS or JWK JSON', '{"keys":[{"kty":"RSA","kid":"local-1","use":"sig","alg":"RS256","n":"0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw","e":"AQAB"}]}')), choice('mode', 'Output', ['Inspect', 'RSA JWK to PEM (first key)'])], async ({ input, mode }) => {
  const [{ base64url }, forge] = await Promise.all([import('@noble/hashes/utils.js').catch(() => ({})), import('node-forge').then(module => module.default || module).catch(() => null)]);
  void base64url;
  const doc = JSON.parse(input);
  const keys = Array.isArray(doc?.keys) ? doc.keys : doc?.kty ? [doc] : null;
  if (!keys) throw new Error('Expected a JWKS object with a keys array, or a single JWK object.');
  const { sha256 } = await import('@noble/hashes/sha2.js');
  const b64url = bytes => toBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  const thumbprints = keys.map(key => {
    const required = { RSA: ['e', 'kty', 'n'], EC: ['crv', 'kty', 'x', 'y'], OKP: ['crv', 'kty', 'x'], oct: ['k', 'kty'] }[key.kty];
    if (!required) return '—';
    const canonical = '{' + required.slice().sort().map(name => JSON.stringify(name) + ':' + JSON.stringify(key[name] ?? '')).join(',') + '}';
    return b64url(sha256(utf8(canonical)));
  });
  const rows = keys.map((key, index) => [key.kid || '—', key.kty || '—', key.use || '—', key.alg || '—', thumbprints[index]]);
  let pemOut;
  if (mode.startsWith('RSA')) {
    const rsa = keys.find(key => key.kty === 'RSA');
    if (!rsa || !forge) throw new Error('No RSA key was found, or the conversion library is unavailable.');
    const decode = value => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(value.length / 4) * 4, '=')), char => char.charCodeAt(0));
    const bigInt = bytes => forge.util.createBigInteger([...bytes].map(byte => byte.toString(16).padStart(2, '0')).join(''), 16);
    const publicKey = forge.pki.setRsaPublicKey(bigInt(decode(rsa.n)), bigInt(decode(rsa.e)));
    pemOut = forge.pki.publicKeyToPem(publicKey);
  }
  return { stats: { Keys: keys.length }, table: { headers: ['kid', 'kty', 'use', 'alg', 'Thumbprint (RFC 7638)'], rows }, text: pemOut, files: pemOut ? [download('jwks-public.pem', pemOut, 'text/plain')] : [] };
});
tools['lockfile-analyzer'] = tool('Summarize an npm package-lock or Yarn lockfile.', [text('input', 'Lockfile excerpt', JSON.stringify({ name: 'app', lockfileVersion: 3, packages: { '': { name: 'app', version: '1.0.0' }, 'node_modules/lodash': { version: '4.17.21', license: 'MIT' }, 'node_modules/react': { version: '18.3.1', license: 'MIT' } } }, null, 2))], ({ input }) => {
  const trimmed = input.trim();
  if (trimmed.startsWith('# yarn') || /^__metadata:/m.test(trimmed) || /^\S+@\S+:\n/m.test(trimmed)) {
    const rows = [...trimmed.matchAll(/^([^@\s][^:\n]*?)@[^:\n]*:\n(?:.*\n)*?\s+version:\s*(\S+)/gm)].map(match => [match[1], match[2], '—']);
    if (rows.length) return { stats: { Packages: rows.length, Format: 'Yarn lock' }, table: { headers: ['Package', 'Version', 'License'], rows } };
  }
  const doc = JSON.parse(trimmed);
  const packages = doc.packages || doc.dependencies;
  if (!packages || typeof packages !== 'object') throw new Error('Expected an npm package-lock JSON document.');
  const rows = Object.entries(packages).filter(([path]) => path !== '').map(([path, info]) => {
    const name = path.replace(/^node_modules\//, '').split('/node_modules/').at(-1);
    return [name, info.version || '—', info.license || '—'];
  }).sort((a, b) => a[0].localeCompare(b[0]));
  const licenses = [...new Set(rows.map(row => row[2]))].filter(value => value !== '—');
  return { stats: { Packages: rows.length, Licenses: licenses.length, 'Lockfile version': doc.lockfileVersion ?? '—' }, table: { headers: ['Package', 'Version', 'License'], rows }, text: 'Licenses seen: ' + (licenses.join(', ') || 'none recorded'), files: [download('licenses.csv', 'Package,Version,License\n' + rows.map(row => row.map(cell => '"' + String(cell).replaceAll('"', '""') + '"').join(',')).join('\n') + '\n', 'text/csv')] };
});
tools['changelog-generator'] = tool('Turn git log lines into a grouped Markdown changelog.', [text('input', 'git log --oneline output', '9f3a1b2 feat(auth): add passkey sign-in\n77aa10c fix(api): stop retry storm\n02bc991 docs: write README\n')], ({ input }) => {
  const groups = { Added: [], Changed: [], Deprecated: [], Removed: [], Fixed: [], Security: [], Other: [] };
  let total = 0;
  for (const raw of lines(input)) {
    const line = raw.trim();
    if (!line) continue;
    total++;
    const subject = line.replace(/^[0-9a-f]{7,40}\s+/, '');
    const conventional = subject.match(/^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(?:\(([^)]+)\))?(!)?:\s*(.+)$/);
    const breaking = conventional?.[3] === '!';
    if (!conventional) { groups.Other.push(subject); continue; }
    const [, type, scope, , message] = conventional;
    const entry = (scope ? `**${scope}:** ` : '') + message + (breaking ? ' (breaking)' : '');
    if (breaking) groups.Changed.push(entry);
    else if (type === 'feat') groups.Added.push(entry);
    else if (type === 'fix' || type === 'perf') groups.Fixed.push(entry);
    else if (type === 'revert') groups.Removed.push(entry);
    else if (type === 'docs' || type === 'style' || type === 'test' || type === 'chore' || type === 'ci' || type === 'build') groups.Changed.push(entry);
    else groups.Changed.push(entry);
  }
  if (!total) throw new Error('Paste git log output, one commit per line.');
  const securityHint = groups.Added.some(entry => /security|auth|token|password/i.test(entry));
  void securityHint;
  const sections = Object.entries(groups).filter(([, entries]) => entries.length).map(([name, entries]) => `### ${name}\n\n` + entries.map(entry => '- ' + entry).join('\n'));
  const output = '## Unreleased\n\n' + sections.join('\n\n') + '\n';
  return { stats: { Commits: total, Sections: sections.length }, text: output, files: [download('CHANGELOG.md', output, 'text/markdown')] };
});

function applyUnifiedPatch(source, patch) {
  const out = [];
  const sourceLines = source.split('\n');
  let cursor = 0, hunks = 0, added = 0, removed = 0;
  const patchLines = patch.split('\n');
  let i = 0;
  while (i < patchLines.length) {
    const header = patchLines[i].match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (!header) { i++; continue; }
    hunks++;
    const start = Number(header[1]) - 1;
    if (start < cursor) throw new Error('Hunks overlap or are out of order near line ' + (start + 1) + '.');
    while (cursor < start) { out.push(sourceLines[cursor]); cursor++; }
    i++;
    while (i < patchLines.length && !patchLines[i].startsWith('@@ ')) {
      const line = patchLines[i];
      if (line.startsWith('\\')) { i++; continue; }
      const marker = line[0] || ' ';
      const content = line.slice(1);
      if (marker === ' ') {
        if (sourceLines[cursor] !== content) throw new Error(`Context mismatch at line ${cursor + 1}: expected "${content}", found "${sourceLines[cursor] ?? ''}".`);
        out.push(content); cursor++;
      } else if (marker === '-') {
        if (sourceLines[cursor] !== content) throw new Error(`Removed line mismatch at line ${cursor + 1}: expected "${content}", found "${sourceLines[cursor] ?? ''}".`);
        cursor++; removed++;
      } else if (marker === '+') {
        out.push(content); added++;
      }
      i++;
    }
  }
  while (cursor < sourceLines.length) { out.push(sourceLines[cursor]); cursor++; }
  if (!hunks) throw new Error('No @@ hunks were found. Paste a unified diff.');
  return { text: out.join('\n'), hunks, added, removed };
}
for (const [id, mode] of [['patch-applier', 'Apply'], ['patch-viewer', 'Preview']]) {
  tools[id] = tool(id === 'patch-applier' ? 'Apply a unified diff to the original text.' : 'Preview a unified diff as hunks, additions, and removals, or apply it.', [text('input', 'Original text', 'alpha\nbravo\ncharlie\n'), text('patch', 'Unified diff', '--- a/file.txt\n+++ b/file.txt\n@@ -1,3 +1,3 @@\n alpha\n-bravo\n+bravo two\n charlie\n'), choice('mode', 'Mode', ['Apply', 'Preview'], mode)], ({ input, patch, mode: chosen }) => {
    const targetLine = patch.split('\n').find(line => line.startsWith('+++ '));
    const target = targetLine ? targetLine.slice(4).trim().replace(/^"(.*)"$/, '$1').replace(/^b\//, '').split('/').pop() : '';
    const outName = target && target !== '/dev/null' ? target : 'patched.txt';
    const applied = applyUnifiedPatch(input, patch);
    if (chosen === 'Preview') {
      const rows = patch.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++')).map(line => ['+', line.slice(1)])
        .concat(patch.split('\n').filter(line => line.startsWith('-') && !line.startsWith('---')).map(line => ['-', line.slice(1)]));
      return { stats: { Hunks: applied.hunks, Added: applied.added, Removed: applied.removed }, table: { headers: ['Change', 'Line'], rows }, text: applied.text, files: [download(outName, applied.text, 'text/plain')] };
    }
    return { stats: { Hunks: applied.hunks, Added: applied.added, Removed: applied.removed }, text: applied.text, files: [download(outName, applied.text, 'text/plain')] };
  });
}
tools['graphql-formatter'] = tool('Format or minify a GraphQL document.', [text('input', 'GraphQL', 'query GetUser($id:ID!){user(id:$id){id name email friends{name}}}'), choice('mode', 'Mode', ['Format', 'Minify'])], async ({ input, mode }) => {
  const { parse, print, lex } = await import('graphql');
  let doc;
  try { doc = parse(input); } catch (error) { throw new Error('GraphQL parse error: ' + error.message); }
  if (mode === 'Format') return print(doc) + '\n';
  const tokens = [];
  const lexer = lex(input);
  let token;
  while ((token = lexer.advance()).kind !== 'EOF') tokens.push(input.slice(token.start, token.end));
  const isWord = value => /^[\w$"]/.test(value);
  let output = '';
  tokens.forEach((value, index) => {
    if (index > 0 && isWord(tokens[index - 1].at(-1)) && isWord(value[0])) output += ' ';
    output += value;
  });
  return output;
});
tools['hmac-signer'] = tool('Compute an HMAC digest of text or a file, with a shared secret.', [text('input', 'Message', 'LocalKit HMAC test'), files('', false, 'Or sign a file instead'), field('secret', 'Secret', '', 'password'), choice('algorithm', 'Algorithm', ['SHA-256', 'SHA-512']), choice('format', 'Output encoding', ['Hex', 'Base64', 'Base64URL'])], async ({ input, files: chosen, secret, algorithm, format }) => {
  if (!secret) throw new Error('Enter the shared secret.');
  const { sha256, sha512 } = await import('@noble/hashes/sha2.js');
  const hash = algorithm === 'SHA-512' ? sha512 : sha256;
  const blockSize = algorithm === 'SHA-512' ? 128 : 64;
  const message = chosen?.[0] ? await bytesOf(chosen[0]) : utf8(input);
  let key = utf8(secret);
  if (key.length > blockSize) key = hash(key);
  const padded = new Uint8Array(blockSize);
  padded.set(key);
  const innerPad = Uint8Array.from(padded, byte => byte ^ 0x36);
  const outerPad = Uint8Array.from(padded, byte => byte ^ 0x5c);
  const innerInput = new Uint8Array(innerPad.length + message.length);
  innerInput.set(innerPad); innerInput.set(message, innerPad.length);
  const inner = hash(innerInput);
  const outerInput = new Uint8Array(outerPad.length + inner.length);
  outerInput.set(outerPad); outerInput.set(inner, outerPad.length);
  const digest = hash(outerInput);
  const encoded = format === 'Hex' ? asHex(digest) : format === 'Base64' ? toBase64(digest) : base64url(digest);
  return { stats: { Algorithm: 'HMAC-' + algorithm, 'Digest bytes': digest.length }, text: encoded, files: [download('hmac.txt', encoded + '\n', 'text/plain')] };
});
const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function adler32(bytes) {
  let a = 1, b = 0;
  for (const byte of bytes) { a = (a + byte) % 65521; b = (b + a) % 65521; }
  return ((b << 16) | a) >>> 0;
}
tools['crc32-tool'] = tool('Compute CRC-32 or Adler-32 checksums of text.', [choice('algorithm', 'Algorithm', ['CRC-32', 'Adler-32']), text('input', 'Text', 'Hello, LocalKit!')], ({ algorithm, input }) => {
  const bytes = utf8(input);
  const value = algorithm === 'CRC-32' ? crc32(bytes) : adler32(bytes);
  const hex = value.toString(16).padStart(8, '0');
  return { stats: { Algorithm: algorithm, Bytes: bytes.length, Value: value, Hex: hex, Signed: value | 0 }, text: hex };
});
tools['hash-identifier'] = tool('Identify likely hash algorithms from hash strings.', [text('input', 'Hashes, one per line', '5d41402abc4b2a76b9719d911017c592\n$2b$12$abcdefghijklmnopqrstuuVzvKTXjv3F6ZwLz8pQyZ9xK2mN4pQ\n5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8\n550e8400-e29b-41d4-a716-446655440000')], ({ input }) => {
  const classify = value => {
    if (/^\$2[aby]\$\d{2}\$/.test(value)) return ['bcrypt', 'Password hashing.'];
    if (/^\$argon2/.test(value)) return ['Argon2', 'Password hashing.'];
    if (/^[0-9a-f]{32}$/i.test(value)) return ['MD5 (or another 128-bit hash)', 'Broken for security use.'];
    if (/^[0-9a-f]{40}$/i.test(value)) return ['SHA-1', 'Broken for security use.'];
    if (/^[0-9a-f]{56}$/i.test(value)) return ['SHA-224', ''];
    if (/^[0-9a-f]{64}$/i.test(value)) return ['SHA-256 (or SHA3-256 / BLAKE2s)', ''];
    if (/^[0-9a-f]{96}$/i.test(value)) return ['SHA-384', ''];
    if (/^[0-9a-f]{128}$/i.test(value)) return ['SHA-512 (or SHA3-512)', ''];
    if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(value)) return ['UUID', 'An identifier, not a hash.'];
    if (/^[0-9a-f]+$/i.test(value) && value.length % 2 === 0) return ['Hexadecimal (unknown algorithm)', 'Length alone cannot identify the algorithm.'];
    return ['Unrecognized', 'Length and charset match no well-known format.'];
  };
  const rows = lines(input).map(line => line.trim()).filter(Boolean).map(value => {
    const [algorithm, note] = classify(value);
    return [value.length > 28 ? value.slice(0, 12) + '…' + value.slice(-6) : value, algorithm, value.length, note];
  });
  if (!rows.length) throw new Error('Enter at least one hash string.');
  return { table: { headers: ['Value', 'Likely algorithm', 'Length', 'Note'], rows } };
});
tools['snowflake-decoder'] = tool('Decode Twitter or Discord snowflake IDs into timestamps and worker fields.', [field('input', 'Snowflake ID', '1724551110456258602'), choice('layout', 'Layout', ['Twitter/X', 'Discord', 'Custom epoch']), number('epoch', 'Custom epoch ms (custom layout only)', 1288834974657, { min: 0 })], ({ input, layout, epoch }) => {
  let value;
  try { value = BigInt(input.trim()); } catch { throw new Error('Enter a decimal integer snowflake ID.'); }
  if (layout === 'Discord') {
    const timestamp = Number(value >> 22n) + 1420070400000;
    return { stats: { Timestamp: new Date(timestamp).toISOString(), 'Worker ID': Number((value >> 17n) & 31n), 'Process ID': Number((value >> 12n) & 31n), Increment: Number(value & 4095n) } };
  }
  const base = layout === 'Twitter/X' ? 1288834974657 : Number(epoch);
  const timestamp = Number(value >> 22n) + base;
  return { stats: { Timestamp: new Date(timestamp).toISOString(), 'Datacenter ID': Number((value >> 17n) & 31n), 'Worker ID': Number((value >> 12n) & 31n), Sequence: Number(value & 4095n) } };
});
const crockford = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function encodeCrockford(bytes) {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  let output = '';
  for (let position = 0; position < 26; position++) {
    const shift = BigInt(125 - position * 5);
    output += crockford[Number((value >> shift) & 31n)];
  }
  return output;
}
tools['ulid-generator'] = tool('Generate ULID identifiers (time-ordered, Crockford Base32).', [number('count', 'Quantity', 5, { min: 1, max: 1000 })], ({ count }) => {
  const rows = Array.from({ length: count }, () => crypto.getRandomValues(new Uint8Array(16)));
  const now = Date.now();
  const timeBytes = Uint8Array.from({ length: 6 }, (_, i) => Number(BigInt(now) >> BigInt((5 - i) * 8) & 255n));
  const values = rows.map(random => {
    const bytes = new Uint8Array(16);
    bytes.set(timeBytes);
    bytes.set(random.subarray(0, 10), 6);
    return encodeCrockford(bytes);
  });
  return { text: values.join('\n'), stats: { 'Timestamp used': new Date(now).toISOString() } };
});
tools['ksuid-generator'] = tool('Generate KSUID identifiers (timestamp plus random Base62).', [number('count', 'Quantity', 5, { min: 1, max: 1000 })], ({ count }) => {
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const epochSeconds = Math.floor(Date.now() / 1000) - 1400000000;
  const encode = bytes => {
    let value = bytes.reduce((acc, byte) => (acc << 8n) | BigInt(byte), 0n);
    let output = '';
    if (!value) output = alphabet[0];
    while (value > 0n) { output = alphabet[Number(value % 62n)] + output; value /= 62n; }
    return output.padStart(27, alphabet[0]);
  };
  const values = Array.from({ length: count }, () => {
    const timeBytes = Uint8Array.from({ length: 4 }, (_, i) => Number(BigInt(epochSeconds) >> BigInt((3 - i) * 8) & 255n));
    return encode(Uint8Array.from([...timeBytes, ...crypto.getRandomValues(new Uint8Array(16))]));
  });
  return { text: values.join('\n') };
});
const base58Alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58Encode(bytes) {
  const zeros = bytes.filter(byte => byte === 0).length;
  let value = bytes.reduce((acc, byte) => (acc << 8n) | BigInt(byte), 0n);
  let output = '';
  while (value > 0n) { output = base58Alphabet[Number(value % 58n)] + output; value /= 58n; }
  return '1'.repeat(zeros) + output;
}
function base58Decode(text) {
  const zeros = text.match(/^1*/)[0].length;
  let value = 0n;
  for (const char of text) {
    const digit = base58Alphabet.indexOf(char);
    if (digit < 0) throw new Error(`"${char}" is not in the Base58 alphabet.`);
    value = value * 58n + BigInt(digit);
  }
  const bytes = [];
  while (value > 0n) { bytes.unshift(Number(value & 255n)); value >>= 8n; }
  return Uint8Array.from([...new Uint8Array(zeros), ...bytes]);
}
tools['base58-codec'] = tool('Encode text as Base58, or decode Base58 back to text.', [choice('mode', 'Direction', ['Encode', 'Decode']), text('input', 'Input', 'LocalKit')], ({ mode, input }) => {
  if (mode === 'Encode') return { text: base58Encode(utf8(input)), stats: { Bytes: utf8(input).length } };
  const bytes = base58Decode(input.trim());
  return { text: decoder.decode(bytes), stats: { Bytes: bytes.length, Hex: asHex(bytes) } };
});
const bech32Charset = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function bech32Polymod(values) {
  const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let result = 1;
  for (const value of values) {
    const top = result >> 25;
    result = ((result & 0x1ffffff) << 5) ^ value;
    generators.forEach((generator, index) => { if ((top >> index) & 1) result ^= generator; });
  }
  return result;
}
function convertBits(data, from, to, pad) {
  let accumulator = 0, bits = 0;
  const output = [];
  for (const value of data) {
    accumulator = (accumulator << from) | value;
    bits += from;
    while (bits >= to) { bits -= to; output.push((accumulator >> bits) & ((1 << to) - 1)); }
  }
  if (pad) { if (bits) output.push((accumulator << (to - bits)) & ((1 << to) - 1)); }
  else if (bits >= from || (accumulator << (to - bits)) & ((1 << to) - 1)) throw new Error('Invalid padding in the data part.');
  return output;
}
tools['bech32-decoder'] = tool('Decode and verify a Bech32 or Bech32m string.', [text('input', 'Bech32 string', 'A12UEL5L')], ({ input }) => {
  const value = input.trim();
  const lower = value.toLowerCase();
  if (value !== lower && value !== value.toUpperCase()) throw new Error('Bech32 strings must be all lowercase or all uppercase.');
  const separator = lower.lastIndexOf('1');
  if (separator < 1 || separator + 7 > lower.length) throw new Error('The separator position is invalid.');
  const hrp = lower.slice(0, separator);
  const data = [...lower.slice(separator + 1)].map(char => bech32Charset.indexOf(char));
  if (data.some(digit => digit < 0)) throw new Error('The data part contains a character outside the Bech32 charset.');
  const polymod = bech32Polymod([...hrp.split('').map(char => char.charCodeAt(0) >> 5), 0, ...hrp.split('').map(char => char.charCodeAt(0) & 31), ...data]);
  const variant = polymod === 1 ? 'Bech32' : polymod === 0x2bc830a3 ? 'Bech32m' : null;
  if (!variant) throw new Error('Checksum verification failed. This is not a valid Bech32 or Bech32m string.');
  const payload = convertBits(data.slice(0, -6), 5, 8, false);
  const bytes = Uint8Array.from(payload);
  let text = '';
  try { text = decoder.decode(bytes, { fatal: true }); } catch { text = '(binary data)'; }
  return { stats: { HRP: hrp, Variant: variant, 'Payload bytes': bytes.length, Hex: asHex(bytes) }, text };
});
tools['base85-codec'] = tool('Encode text as ASCII85, or decode ASCII85 back to text.', [choice('mode', 'Direction', ['Encode', 'Decode']), text('input', 'Input', 'Hello, World!')], ({ mode, input }) => {
  if (mode === 'Encode') {
    const bytes = utf8(input);
    let output = '<~';
    for (let i = 0; i < bytes.length; i += 4) {
      const group = bytes.subarray(i, i + 4);
      const padded = Uint8Array.from({ length: 4 }, (_, j) => group[j] ?? 0);
      let value = padded.reduce((acc, byte) => acc * 256 + byte, 0) >>> 0;
      const chars = [];
      for (let j = 0; j < 5; j++) { chars.unshift(String.fromCharCode(33 + (value % 85))); value = Math.floor(value / 85); }
      output += chars.slice(0, group.length + 1).join('');
    }
    return { text: output + '~>' };
  }
  const clean = input.trim().replace(/^<~/, '').replace(/~>$/, '').replace(/\s/g, '');
  const bytes = [];
  for (let i = 0; i < clean.length; i += 5) {
    const group = clean.slice(i, i + 5);
    if (group.length === 1) throw new Error('ASCII85 data ends mid-group.');
    let value = 0;
    for (const char of group.padEnd(5, 'u')) value = value * 85 + (char.charCodeAt(0) - 33);
    if (value > 0xffffffff) throw new Error('ASCII85 group exceeds 32 bits.');
    const full = [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
    bytes.push(...full.slice(0, group.length - 1));
  }
  return { text: decoder.decode(Uint8Array.from(bytes)) };
});

function punycodeDecodeLabel(label) {
  const input = label.slice(4);
  const base = 36, tmin = 1, tmax = 26, skew = 38, damp = 700, initialBias = 72, initialN = 128;
  const digitValue = char => {
    const code = char.codePointAt(0);
    if (code >= 97 && code <= 122) return code - 97;
    if (code >= 65 && code <= 90) return code - 65;
    if (code >= 48 && code <= 57) return code - 48 + 26;
    throw new Error('Invalid punycode character "' + char + '".');
  };
  const adapt = (delta, numPoints, first) => {
    delta = first ? Math.floor(delta / damp) : Math.floor(delta / 2);
    delta += Math.floor(delta / numPoints);
    let k = 0;
    while (delta > Math.floor(((base - tmin) * tmax) / 2)) {
      delta = Math.floor(delta / (base - tmin));
      k += base;
    }
    return k + Math.floor((((base - tmin + 1) * delta) / (delta + skew)));
  };
  let n = initialN, i = 0, bias = initialBias;
  let output = [];
  const delimiter = input.lastIndexOf('-');
  let index = 0;
  if (delimiter >= 0) {
    output = [...input.slice(0, delimiter)];
    index = delimiter + 1;
  }
  while (index < input.length) {
    const oldi = i;
    let w = 1;
    for (let k = base; ; k += base) {
      if (index >= input.length) throw new Error('Truncated punycode input.');
      const digit = digitValue(input[index++]);
      i += digit * w;
      const t = k <= bias ? tmin : k >= bias + tmax ? tmax : k - bias;
      if (digit < t) break;
      w *= base - t;
    }
    bias = adapt(i - oldi, output.length + 1, oldi === 0);
    n += Math.floor(i / (output.length + 1));
    i %= output.length + 1;
    output.splice(i, 0, String.fromCodePoint(n));
    i++;
  }
  return output.join('');
}
function domainToAscii(domain) {
  return domain.split('.').map(label => {
    if (!label) return label;
    if (/^xn--/i.test(label)) return label.toLowerCase();
    const ascii = new URL('https://' + label + '.localkit.invalid').hostname.split('.')[0];
    return ascii;
  }).join('.');
}
function domainToUnicode(domain) {
  return domain.split('.').map(label => /^xn--/i.test(label) ? punycodeDecodeLabel(label) : label).join('.');
}
tools['punycode-converter'] = tool('Convert internationalized domains to and from Punycode (IDNA).', [choice('mode', 'Direction', ['Unicode to Punycode', 'Punycode to Unicode']), text('input', 'Domain', 'münchen.de')], ({ mode, input }) => {
  const convert = mode.startsWith('Unicode') ? domainToAscii : domainToUnicode;
  const output = input.trim().split(/\s+/).filter(Boolean).map(convert);
  return { text: output.join('\n'), stats: { Domains: output.length } };
});
const confusables = new Map(Object.entries({
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x', 'і': 'i', 'ј': 'j', 'ѕ': 's', 'һ': 'h',
  'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'Х': 'X', 'І': 'I', 'Ј': 'J', 'Ѕ': 'S',
  'ο': 'o', 'ν': 'v', 'α': 'a', 'ε': 'e', 'ι': 'i', 'κ': 'k', 'ρ': 'p', 'τ': 't', 'χ': 'x', 'μ': 'u', 'υ': 'u',
  'ո': 'n', 'ս': 's', 'Օ': 'O', 'ց': 'g',
}));
const scriptOf = char => {
  const code = char.codePointAt(0);
  if (/[A-Za-z]/.test(char)) return 'Latin';
  if (code >= 0x0400 && code <= 0x04ff) return 'Cyrillic';
  if (code >= 0x0370 && code <= 0x03ff) return 'Greek';
  if (code >= 0x0530 && code <= 0x058f) return 'Armenian';
  if (code >= 0x10a0 && code <= 0x10ff) return 'Georgian';
  if (code >= 0x3040 && code <= 0x30ff) return 'Japanese';
  if (code >= 0x4e00 && code <= 0x9fff) return 'Han';
  if (code >= 0xac00 && code <= 0xd7af) return 'Hangul';
  return 'Other';
};
tools['confusables-checker'] = tool('Find look-alike characters and mixed-script words that enable spoofing.', [text('input', 'Text to inspect', 'Visit pаypal.example and paypal.example today.')], ({ input }) => {
  const rows = [];
  [...input].forEach((char, index) => {
    if (confusables.has(char)) rows.push([index, char, 'U+' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'), scriptOf(char), 'Looks like "' + confusables.get(char) + '"']);
  });
  const mixed = [];
  for (const word of input.match(/[\p{L}\p{N}]+/gu) || []) {
    const scripts = new Set([...word].map(scriptOf));
    if (scripts.size > 1) mixed.push([word, [...scripts].join(', ')]);
  }
  const skeleton = [...input].map(char => confusables.get(char) || char).join('').normalize('NFKC');
  return { stats: { 'Confusable characters': rows.length, 'Mixed-script words': mixed.length }, table: rows.length ? { headers: ['Position', 'Character', 'Code point', 'Script', 'Risk'], rows } : undefined, text: (mixed.length ? 'Mixed-script words:\n' + mixed.map(([word, scripts]) => `- ${word} (${scripts})`).join('\n') + '\n\n' : '') + 'Skeleton (look-alikes folded to Latin):\n' + skeleton };
});
function splitTopLevel(value, separator = ',') {
  const parts = [];
  let depthParen = 0, depthBracket = 0, quote = null, current = '';
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === '\\') { current += char + (value[++i] || ''); continue; }
    if (quote) { current += char; if (char === quote) quote = null; continue; }
    if (char === '"' || char === "'") { quote = char; current += char; continue; }
    if (char === '(') depthParen++;
    if (char === ')') depthParen--;
    if (char === '[') depthBracket++;
    if (char === ']') depthBracket--;
    if (char === separator && depthParen === 0 && depthBracket === 0) { parts.push(current); current = ''; continue; }
    current += char;
  }
  if (current.trim()) parts.push(current);
  return parts;
}
function skipBalanced(value, index, open, close) {
  let depth = 0, quote = null;
  for (let i = index; i < value.length; i++) {
    const char = value[i];
    if (char === '\\') { i++; continue; }
    if (quote) { if (char === quote) quote = null; continue; }
    if (char === '"' || char === "'") quote = char;
    else if (char === open) depth++;
    else if (char === close) { depth--; if (!depth) return i + 1; }
  }
  return value.length;
}
function specificityOf(selector) {
  const totals = [0, 0, 0];
  const isIdent = char => /[A-Za-z0-9_-]/.test(char) || char.codePointAt(0) >= 128;
  const readIdent = index => {
    let end = index;
    while (end < selector.length) {
      if (selector[end] === '\\') { end += Math.min(2, selector.length - end); continue; }
      if (!isIdent(selector[end])) break;
      end++;
    }
    return end;
  };
  const pseudoElements = new Set(['before', 'after', 'first-line', 'first-letter', 'selection', 'placeholder', 'marker', 'backdrop']);
  for (let i = 0; i < selector.length;) {
    const char = selector[i];
    if (char === '#') { totals[0]++; i = readIdent(i + 1); }
    else if (char === '.') { totals[1]++; i = readIdent(i + 1); }
    else if (char === '[') { totals[1]++; i = skipBalanced(selector, i, '[', ']'); }
    else if (char === ':') {
      const element = selector[i + 1] === ':';
      const start = i + (element ? 2 : 1);
      const end = readIdent(start);
      const name = selector.slice(start, end).toLowerCase();
      i = end;
      if (selector[i] === '(') {
        const close = skipBalanced(selector, i, '(', ')');
        const args = selector.slice(i + 1, close - 1);
        if (!element && ['not', 'is', 'matches', 'has', 'global', 'local'].includes(name)) {
          const best = splitTopLevel(args).map(part => specificityOf(part)).sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0] || [0, 0, 0];
          totals[0] += best[0]; totals[1] += best[1]; totals[2] += best[2];
        } else if (element || pseudoElements.has(name)) totals[2]++;
        else if (name !== 'where') totals[1]++;
        i = close;
      } else if (element || pseudoElements.has(name)) totals[2]++;
      else totals[1]++;
    }
    else if (char === '*') i++;
    else if (/[A-Za-z_-]/.test(char) || char.codePointAt(0) >= 128 || char === '\\') { totals[2]++; i = readIdent(i); }
    else i++;
  }
  return totals;
}
tools['css-specificity'] = tool('Calculate CSS selector specificity (a, b, c) for each selector.', [text('input', 'CSS selectors, one per line or a comma list', '#nav .item:hover > a[href^="/"]\nul li.active::before')], ({ input }) => {
  const selectors = input.split('\n').flatMap(line => splitTopLevel(line)).map(value => value.trim()).filter(Boolean);
  if (!selectors.length) throw new Error('Enter at least one selector.');
  const rows = selectors.map(selector => {
    const [a, b, c] = specificityOf(selector);
    return [selector, a, b, c, `${a}-${b}-${c}`];
  });
  const winner = rows.reduce((best, row) => (row[1] - best[1] || row[2] - best[2] || row[3] - best[3]) > 0 ? row : best, rows[0]);
  return { stats: { Selectors: rows.length, Highest: winner[0] }, table: { headers: ['Selector', 'IDs (a)', 'Classes (b)', 'Elements (c)', 'Specificity'], rows }, note: ':where() contributes nothing. :not(), :is(), and :has() take the most specific argument.' };
});
const tailwindOrder = [
  /^(container)$/, /^(static|fixed|absolute|relative|sticky)$/, /^(visible|invisible|collapse)$/, /^z-/, /^(block|inline-block|inline|flex|inline-flex|table|grid|inline-grid|contents|list-item|hidden)$/,
  /^order-/, /^col-/, /^row-/, /^justify-/, /^justify-items-/, /^content-/, /^items-/, /^self-/, /^place-(content|items|self)-/, /^gap-/, /^space-[xy]-/, /^divide-[xy]-/,
  /^flex-(row|col|wrap|nowrap|1|auto|initial|none)/, /^shrink/, /^grow/, /^basis-/, /^m[xysrtble]?-/, /^p[xysrtble]?-/, /^(w|min-w|max-w|h|min-h|max-h|size)-/,
  /^font-(sans|serif|mono)$/, /^text-(xs|sm|base|lg|xl|[0-9]+xl)$/, /^font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/, /^tracking-/, /^leading-/,
  /^list-/, /^text-(left|center|right|justify|start|end)$/, /^whitespace-/, /^break-/, /^hyphens-/, /^content-/, /^rounded/, /^border/, /^bg-/, /^from-/, /^via-/, /^to-/,
  /^fill-/, /^stroke-/, /^object-/, /^p-/, /^shadow/, /^opacity-/, /^mix-blend-/, /^blur/, /^brightness/, /^contrast/, /^drop-shadow/, /^grayscale/, /^invert/, /^sepia/,
  /^ring/, /^outline/, /^translate-/, /^rotate-/, /^scale/, /^transform/, /^transition/, /^duration-/, /^ease-/, /^delay-/, /^animate-/, /^cursor-/, /^select-/, /^pointer-events-/, /^resize/, /^scroll-/, /^appearance-/,
];
const tailwindRank = token => {
  const base = token.split(':').at(-1).replace(/^-/, '');
  const index = tailwindOrder.findIndex(pattern => pattern.test(base));
  return index < 0 ? 90 : index;
};
function tailwindFamily(token) {
  const variants = token.split(':').slice(0, -1).join(':');
  const base = token.split(':').at(-1).replace(/^-/, '');
  const families = [
    [/^m([trblxyse])?-/, match => 'margin' + (match[1] || '')], [/^p([trblxyse])?-/, match => 'padding' + (match[1] || '')],
    [/^(min-w|max-w|min-h|max-h|w|h|size)-/, match => match[1]], [/^text-(left|center|right|justify|start|end)$/, () => 'text-align'],
    [/^text-(xs|sm|base|lg|xl|[0-9]+xl)$/, () => 'font-size'], [/^font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/, () => 'font-weight'],
    [/^gap-/, () => 'gap'], [/^rounded($|-)/, () => 'rounded'], [/^opacity-/, () => 'opacity'], [/^justify-/, () => 'justify'], [/^items-/, () => 'items'],
    [/^flex-(row|col|row-reverse|col-reverse)$/, () => 'flex-direction'], [/^bg-(fixed|local|scroll)$/, () => 'bg-attachment'],
  ];
  for (const [pattern, key] of families) {
    const match = base.match(pattern);
    if (match) return variants + '|' + key(match);
  }
  return null;
}
tools['tailwind-sorter'] = tool('Sort Tailwind classes into the conventional order and flag conflicts.', [text('input', 'Class list', 'mt-4 p-2 hover:bg-red-500 text-white flex p-4 items-center mt-2')], ({ input }) => {
  const tokens = input.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) throw new Error('Enter a class list.');
  const sorted = [...tokens].sort((a, b) => tailwindRank(a) - tailwindRank(b) || a.localeCompare(b));
  const groupsByFamily = new Map();
  for (const token of tokens) {
    const family = tailwindFamily(token);
    if (!family) continue;
    if (!groupsByFamily.has(family)) groupsByFamily.set(family, []);
    groupsByFamily.get(family).push(token);
  }
  const conflicts = [...groupsByFamily.entries()].filter(([, members]) => new Set(members).size > 1);
  return { stats: { Classes: tokens.length, Conflicts: conflicts.length }, text: sorted.join(' '), table: conflicts.length ? { headers: ['Utility family', 'Conflicting classes'], rows: conflicts.map(([family, members]) => [family.split('|')[1], [...new Set(members)].join(', ')]) } : undefined, note: conflicts.length ? undefined : 'No conflicting utilities found.' };
});
tools['package-json-editor'] = tool('Inspect or format a package.json file.', [text('input', 'package.json', JSON.stringify({ name: 'app', version: '1.0.0', type: 'module', scripts: { dev: 'vite', test: 'node --test' }, dependencies: { react: '^18.3.1' }, devDependencies: { vite: '^5.0.0' } }, null, 2)), choice('mode', 'Mode', ['Inspect', 'Format'])], ({ input, mode }) => {
  let doc;
  try { doc = parseJSON(input); } catch (error) { throw error instanceof SyntaxError ? new Error('package.json is not valid JSON: ' + error.message) : error; }
  if (mode === 'Format') return { text: pretty(doc) + '\n' };
  const rows = [
    ...Object.entries(doc.dependencies || {}).map(([name, range]) => ['Dependency', name, range]),
    ...Object.entries(doc.devDependencies || {}).map(([name, range]) => ['Dev dependency', name, range]),
    ...Object.entries(doc.peerDependencies || {}).map(([name, range]) => ['Peer dependency', name, range]),
  ];
  const scripts = Object.entries(doc.scripts || {}).map(([name, command]) => `- ${name}: ${command}`).join('\n');
  return { stats: { Name: doc.name || '—', Version: doc.version || '—', Packages: rows.length, Scripts: Object.keys(doc.scripts || {}).length, Type: doc.type || 'commonjs (default)' }, table: rows.length ? { headers: ['Kind', 'Package', 'Range'], rows } : undefined, text: scripts ? 'Scripts:\n' + scripts : 'No scripts defined.' };
});
tools['prettier-config-builder'] = tool('Build a Prettier configuration from common options.', [number('printWidth', 'Print width', 100, { min: 40, max: 1000 }), number('tabWidth', 'Tab width', 2, { min: 1, max: 16 }), toggle('useTabs', 'Use tabs', false), toggle('semi', 'Semicolons', true), toggle('singleQuote', 'Single quotes', false), choice('trailingComma', 'Trailing commas', ['all', 'es5', 'none']), toggle('bracketSpacing', 'Space inside brackets', true), choice('arrowParens', 'Arrow parens', ['always', 'avoid'])], values => {
  const config = { printWidth: values.printWidth, tabWidth: values.tabWidth, useTabs: values.useTabs, semi: values.semi, singleQuote: values.singleQuote, trailingComma: values.trailingComma, bracketSpacing: values.bracketSpacing, arrowParens: values.arrowParens };
  const json = JSON.stringify(config, null, 2) + '\n';
  const js = 'export default ' + JSON.stringify(config, null, 2) + ';\n';
  return { text: json, files: [download('.prettierrc.json', json, 'application/json'), download('prettier.config.js', js, 'text/javascript')] };
});
tools['editorconfig-generator'] = tool('Generate an .editorconfig file.', [choice('charset', 'Charset', ['utf-8', 'utf-8-bom', 'latin1']), choice('indentStyle', 'Indent style', ['space', 'tab']), number('indentSize', 'Indent size', 2, { min: 1, max: 16 }), choice('endOfLine', 'End of line', ['lf', 'crlf', 'cr']), toggle('finalNewline', 'Final newline', true), toggle('trim', 'Trim trailing whitespace', true), field('maxLine', 'Max line length (blank for off)', '')], ({ charset, indentStyle, indentSize, endOfLine, finalNewline, trim, maxLine }) => {
  const out = `# EditorConfig is awesome: https://EditorConfig.org\n\nroot = true\n\n[*]\ncharset = ${charset}\nend_of_line = ${endOfLine}\nindent_style = ${indentStyle}\n${indentStyle === 'space' ? 'indent_size = ' + indentSize + '\n' : ''}insert_final_newline = ${finalNewline}\ntrim_trailing_whitespace = ${trim}\n${maxLine?.trim() ? 'max_line_length = ' + maxLine.trim() + '\n' : ''}`;
  return { text: out, files: [download('.editorconfig', out, 'text/plain')] };
});

const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
tools['regex-generator'] = tool('Infer a regular expression from positive (+) and negative (-) example lines.', [text('samples', 'Examples: + for matches, - for non-matches per line', '+alpha-123\n+alpha-456\n+beta-789\n-alpha-beta\n')], ({ samples }) => {
  const positives = [], negatives = [];
  for (const raw of lines(samples)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('+')) positives.push(line.slice(1));
    else if (line.startsWith('-')) negatives.push(line.slice(1));
    else positives.push(line);
  }
  if (!positives.length) throw new Error('Add at least one positive example starting with +.');
  const tokenize = value => [...value].map(char => /[0-9]/.test(char) ? { kind: 'digit' } : /[A-Za-z]/.test(char) ? { kind: 'letter' } : { kind: 'literal', char });
  const classOf = tokens => {
    const kinds = new Set(tokens.map(token => token.kind));
    if (kinds.size === 1 && kinds.has('digit')) return '\\d';
    if (kinds.size === 1 && kinds.has('letter')) return '[A-Za-z]';
    if (kinds.has('digit') && kinds.has('letter')) return '\\w';
    return '[\\s\\S]';
  };
  const tokenLists = positives.map(tokenize);
  const width = Math.max(...tokenLists.map(list => list.length));
  const aligned = tokenLists.map(list => [...Array(width - list.length).fill(null), ...list]);
  const parts = [];
  for (let column = 0; column < width; column++) {
    const columnTokens = aligned.map(list => list[column]).filter(Boolean);
    if (!columnTokens.length) continue;
    if (columnTokens.length < positives.length) {
      parts.push(classOf(columnTokens) + '*');
      continue;
    }
    if (columnTokens.every(token => token.kind === 'literal' && token.char === columnTokens[0].char)) parts.push(escapeRegExp(columnTokens[0].char));
    else if (columnTokens.every(token => token.kind === 'literal')) parts.push('[' + [...new Set(columnTokens.map(token => escapeRegExp(token.char)))].join('') + ']');
    else parts.push(classOf(columnTokens));
  }
  const pattern = '^' + parts.join('') + '$';
  let regex;
  try { regex = new RegExp(pattern); } catch { throw new Error('The inferred pattern is not valid. Add more examples.'); }
  const matched = positives.filter(value => regex.test(value)).length;
  const falsePositives = negatives.filter(value => regex.test(value)).length;
  return { stats: { Positives: positives.length, 'Positives matched': matched, 'Negatives matched (bad)': falsePositives }, text: pattern, note: 'Inferred from ' + positives.length + ' positive and ' + negatives.length + ' negative examples. Unseen inputs may differ.' };
});
tools['regex-explainer'] = tool('Explain the common tokens in a regular expression.', [text('input', 'Regular expression', '^(\\w+)@([\\w.]+)\\.(com|org)$')], ({ input }) => {
  const pattern = input;
  const rows = [];
  let groups = 0, alternations = 0, quantifiers = 0;
  for (let i = 0; i < pattern.length;) {
    const char = pattern[i];
    if (char === '\\') {
      const next = pattern[i + 1] || '';
      const meanings = { d: 'digit [0-9]', D: 'non-digit', w: 'word character [A-Za-z0-9_]', W: 'non-word character', s: 'whitespace', S: 'non-whitespace', b: 'word boundary', B: 'non-word boundary', n: 'newline', t: 'tab', r: 'carriage return' };
      if (/[1-9]/.test(next)) rows.push(['\\' + next, `Backreference to group ${next}`]);
      else if (meanings[next]) rows.push(['\\' + next, meanings[next]]);
      else rows.push(['\\' + next, 'Literal "' + next + '"']);
      i += 2;
    } else if (char === '[') {
      let end = i + 1;
      if (pattern[end] === '^') end++;
      if (pattern[end] === ']') end++;
      while (end < pattern.length && pattern[end] !== ']') { if (pattern[end] === '\\') end++; end++; }
      const body = pattern.slice(i + 1, end);
      rows.push([pattern.slice(i, end + 1), 'Character class ' + body]);
      i = end + 1;
    } else if (char === '(') {
      groups++;
      let label = 'Capturing group ' + groups;
      if (pattern.startsWith('(?:', i)) label = 'Non-capturing group';
      else if (pattern.startsWith('(?=', i)) label = 'Positive lookahead';
      else if (pattern.startsWith('(?!', i)) label = 'Negative lookahead';
      else if (pattern.startsWith('(?<=', i)) label = 'Positive lookbehind';
      else if (pattern.startsWith('(?<!', i)) label = 'Negative lookbehind';
      else if (pattern.startsWith('(?<', i)) label = 'Named group';
      else if (pattern.startsWith('(?', i)) label = 'Group with flags';
      rows.push(['(', label]);
      i++;
    } else if (char === '*') { rows.push(['*', 'Zero or more of the previous token']); quantifiers++; i++; if (pattern[i] === '?') { rows.push(['*?', 'Lazy zero or more']); i++; } }
    else if (char === '+') { rows.push(['+', 'One or more of the previous token']); quantifiers++; i++; if (pattern[i] === '?') { rows.push(['+?', 'Lazy one or more']); i++; } }
    else if (char === '?') { rows.push(['?', 'Zero or one of the previous token (optional)']); quantifiers++; i++; }
    else if (char === '{') {
      const match = pattern.slice(i).match(/^\{(\d+)(?:,(\d*))?\}/);
      if (match) { rows.push([match[0], match[2] === undefined ? `Exactly ${match[1]} of the previous token` : `Between ${match[1]} and ${match[2] || 'unbounded'} of the previous token`]); quantifiers++; i += match[0].length; }
      else { rows.push(['{', 'Literal "{"']); i++; }
    } else if (char === '|') { rows.push(['|', 'Alternation: match the left or right side']); alternations++; i++; }
    else if (char === '^') { rows.push(['^', 'Start of string (or line in multiline mode)']); i++; }
    else if (char === '$') { rows.push(['$', 'End of string (or line in multiline mode)']); i++; }
    else if (char === '.') { rows.push(['.', 'Any character except newline']); i++; }
    else if (char === ')') { rows.push([')', 'End of group']); i++; }
    else { rows.push([char, `Literal "${char}"`]); i++; }
  }
  return { stats: { Groups: groups, Alternations: alternations, Quantifiers: quantifiers }, table: { headers: ['Token', 'Meaning'], rows }, note: 'This explains the most common tokens. Full parsing (prohibited backreferences, nested class set operations) is out of scope.' };
});
const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function expandCronField(field, min, max) {
  if (field === '*') return null;
  const values = new Set();
  for (const part of field.split(',')) {
    const [range, stepText] = part.split('/');
    const step = stepText ? Number(stepText) : 1;
    let lo = min, hi = max;
    if (range !== '*') {
      const [a, b] = range.split('-').map(Number);
      lo = a;
      hi = b === undefined ? (stepText ? max : a) : b;
    }
    for (let value = lo; value <= hi; value += step) values.add(value);
  }
  return [...values].sort((a, b) => a - b);
}
tools['wasm-inspector'] = tool('Inspect a WebAssembly binary: sections, imports, exports, and function types.', [files('.wasm', false, 'Choose a .wasm file')], async ({ files: chosen }) => {
  const file = requireFile(chosen, 'WebAssembly file');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== '\0asm') throw new Error('Not a WebAssembly binary.');
  const reader = {
    pos: 8,
    uleb() { let r = 0, s = 0, b; do { b = bytes[this.pos++]; r += (b & 0x7f) * 2 ** s; s += 7; } while (b & 0x80); return r; },
    byte() { return bytes[this.pos++]; },
    take(n) { const out = bytes.subarray(this.pos, this.pos + n); this.pos += n; return out; },
    name() { return decoder.decode(this.take(this.uleb())); },
  };
  const typeName = b => ({ 0x7f: 'i32', 0x7e: 'i64', 0x7d: 'f32', 0x7c: 'f64', 0x7b: 'v128', 0x70: 'funcref', 0x6f: 'externref' })[b] || '0x' + b.toString(16);
  const kindName = k => ['func', 'table', 'memory', 'global'][k] ?? `kind ${k}`;
  const types = [], imports = [], exportsList = [];
  let definedFunctions = 0, memories = 0, globals = 0, sections = 0;
  while (reader.pos < bytes.length) {
    const id = reader.byte(), size = reader.uleb(), end = reader.pos + size;
    sections++;
    if (id === 1) {
      const n = reader.uleb();
      for (let i = 0; i < n; i++) {
        reader.byte();
        const pc = reader.uleb();
        const params = Array.from({ length: pc }, () => typeName(reader.byte()));
        const rc = reader.uleb();
        const results = Array.from({ length: rc }, () => typeName(reader.byte()));
        types.push(`(${params.join(' ')}) -> (${results.join(' ')})`);
      }
    } else if (id === 2) {
      const n = reader.uleb();
      for (let i = 0; i < n; i++) {
        const mod = reader.name(), name = reader.name(), kind = reader.byte();
        let detail = '';
        if (kind === 0) detail = `type ${reader.uleb()}`;
        else if (kind === 1) { reader.byte(); const flags = reader.uleb(); reader.uleb(); if (flags & 1) reader.uleb(); detail = 'table'; }
        else if (kind === 2) { const flags = reader.uleb(); const min = reader.uleb(); if (flags & 1) reader.uleb(); detail = `memory, min ${min} pages`; }
        else if (kind === 3) { reader.byte(); reader.byte(); detail = 'global'; }
        imports.push({ module: mod, name, kind: kindName(kind), detail });
      }
    } else if (id === 3) {
      definedFunctions = reader.uleb();
    } else if (id === 5) {
      memories = reader.uleb();
    } else if (id === 6) {
      globals = reader.uleb();
    } else if (id === 7) {
      const n = reader.uleb();
      for (let i = 0; i < n; i++) {
        const name = reader.name(), kind = reader.byte(), index = reader.uleb();
        exportsList.push({ name, kind: kindName(kind), index });
      }
    }
    reader.pos = end;
  }
  const lines = [
    ...types.map((sig, i) => `type ${i}: ${sig}`),
    ...imports.map(entry => `import ${entry.module}.${entry.name} (${entry.kind}${entry.detail ? ', ' + entry.detail : ''})`),
  ];
  return { stats: { Sections: sections, Types: types.length, Imports: imports.length, Functions: definedFunctions, Exports: exportsList.length, Memories: memories, Globals: globals }, table: { headers: ['Export', 'Kind', 'Index'], rows: exportsList.map(entry => [entry.name, entry.kind, entry.index]) }, text: lines.join('\n') };
});
tools['cron-systemd-translator'] = tool('Translate between cron expressions and systemd OnCalendar values.', [choice('mode', 'Direction', ['Cron to systemd', 'Systemd to cron']), text('input', 'Expression', '30 3 * * 1')], ({ mode, input }) => {
  if (mode === 'Cron to systemd') {
    const fields = input.trim().split(/\s+/);
    if (fields.length !== 5) throw new Error('Enter a five-field cron expression: minute hour day-of-month month day-of-week.');
    const [minute, hour, dom, month, dow] = fields;
    const format = (field, min, max) => {
      if (field === '*') return '*';
      const values = expandCronField(field, min, max);
      return values.join(',');
    };
    const minutes = format(minute, 0, 59);
    const hours = format(hour, 0, 23);
    const dayOfMonth = format(dom, 1, 31);
    const months = format(month, 1, 12);
    let dowText = '';
    if (dow !== '*') {
      const days = expandCronField(dow, 0, 7).map(day => weekdayNames[day % 7]);
      dowText = [...new Set(days)].join(',') + ' ';
    }
    const out = `${dowText}*-${months}-${dayOfMonth} ${hours}:${minutes}`;
    return { text: out, note: 'Months by name (jan, feb) and steps on months are expanded or approximated. Check weekday numbering: cron 0 and 7 are both Sunday.' };
  }
  const value = input.trim();
  const named = { daily: '0 0 * * *', weekly: '0 0 * * 1', monthly: '0 0 1 * *', yearly: '0 0 1 1 *', hourly: '0 * * * *', minutely: '* * * * *' };
  if (named[value.toLowerCase()]) return { text: named[value.toLowerCase()] };
  const match = value.match(/^(?:(\w{3}(?:,\w{3})*)\s+)?(?:(\d{4}|\*)-(\d{2}|\*)-(\d{2}|\*)\s+)?(\d{1,2}|\*):(\d{1,2}|\*)/);
  if (!match) throw new Error('Unsupported OnCalendar form. Try daily, weekly, monthly, or "Mon *-*-* 02:30".');
  const [, days, , month, dom, hour, minute] = match;
  const dowField = days ? days.split(',').map(day => weekdayNames.findIndex(name => name.toLowerCase() === day.toLowerCase())).join(',') : '*';
  if (days && dowField.includes('-1')) throw new Error('Unknown weekday name in the expression.');
  const cron = `${minute} ${hour} ${dom} ${month} ${dowField}`;
  return { text: cron, note: 'Seconds in the systemd value are dropped; cron has no seconds field.' };
});
tools['git-command-builder'] = tool('Build a git command from an operation and options.', [choice('operation', 'Operation', ['Create branch', 'Switch branch', 'Commit', 'Push', 'Pull', 'Log', 'Stash push', 'Worktree add']), field('branch', 'Branch', 'feat/new-thing'), field('message', 'Commit message (for Commit and Stash)', 'Add the thing'), field('remote', 'Remote', 'origin'), field('path', 'Path (for Worktree)', '../new-thing'), toggle('all', 'Include all changes (-a) / force (-f)', false)], ({ operation, branch, message, remote, path, all }) => {
  const name = unquoted(branch.trim()), needs = { 'Create branch': name, 'Switch branch': name, 'Worktree add': path.trim() }[operation];
  if (['Push', 'Pull'].includes(operation) && name && !unquoted(remote.trim())) throw new Error('Enter a remote, such as origin, or leave the branch empty too.');
  if (needs === '') throw new Error(operation === 'Worktree add' ? 'Enter a path for the worktree.' : 'Enter a branch name.');
  const split = value => (/^\s*(?:"[^"]*"|'[^']*')\s*$/.test(value) ? [value.trim()] : value.trim().split(/\s+/)).map(unquoted);
  // A path that starts with a dash would be read as an option.
  const folder = shellPath(path.trim().replace(/^-/, './-')), words = (...values) => values.flatMap(split).filter(Boolean).map(value => ' ' + shellQuote(value)).join('');
  // A field may hold more than one word, such as "-u origin" or "main --tags". Git names have no spaces.
  const target = words(remote, branch);
  const commands = {
    'Create branch': `git switch -c${words(branch)}`,
    'Switch branch': `git switch${words(branch)}`,
    Commit: `git commit ${all ? '-a ' : ''}-m ${shellQuote(message)}`,
    Push: `git push${all ? ' -f' : ''}${target}`,
    Pull: `git pull${target}`,
    Log: `git log --oneline --graph --decorate${all ? ' --all' : ''} -20`,
    'Stash push': `git stash push${all ? ' -u' : ''}${message ? ' -m ' + shellQuote(message) : ''}`,
    'Worktree add': `git worktree add ${folder}${words(branch)}`,
  };
  const command = commands[operation];
  return { text: command, files: [download('git-command.sh', command + '\n', 'text/plain')] };
});
