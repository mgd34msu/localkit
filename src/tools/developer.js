import { text, field, files, number, choice, tool, toggle, lines, utf8, decoder, download, asHex, fromHex, fromBase64, toBase64, base64url, pretty, bytesOf, requireFile, randomInt, asSecret, withRepeatedNote } from './schema.js';
import { parseJSON, readYAMLStream } from '../shared/numbers.js';
import { withFileText } from '../shared/decode.js';
import { displayWidth, slug } from '../shared/words.js';
import { workerJob } from '../shared/worker-job.js';
import { addressHasLogin, requestHasLogin, textHasLogin } from '../shared/logins.js';
import { cannotLoad } from '../shared/loading.js';

// These parts load with the first run that uses them, because every page loads this file.
let dataToJSON, joinNotes, leadingZeros, listNames, readYAMLValues, writeYAML;
const needConfigText = async () => { ({ dataToJSON, joinNotes, leadingZeros, listNames, readYAMLValues, writeYAML } = await import('../shared/config-text.js')); };
let ansiText, curlStart, readCommand, shellPath, shellQuote, shellSingle, unquoted;
const needQuote = async () => { ({ ansiText, curlStart, readCommand, shellPath, shellQuote, shellSingle, unquoted } = await import('../shared/quote.js')); };
let formatXML, minifyCSS, minifyHTML, minifySQL, openBrackets, sqlMistake;
const needCodeFormat = async () => { ({ formatXML, minifyCSS, minifyHTML, minifySQL, openBrackets, sqlMistake } = await import('../shared/code-format.js')); };
let readAddress, readCidr, readCron;
const needReaders = async () => { ({ readAddress, readCidr, readCron } = await import('../shared/readers.js')); };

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
  const [pattern, about] = {
    2: [/^[01]+$/, 'Write each byte as eight zeros and ones, with a space between the bytes, such as 01001000 01101001.'],
    8: [/^[0-7]+$/, 'Write each byte as an octal number from 0 to 377, with a space between the bytes, such as 110 151.'],
    10: [/^\d+$/, 'Write each byte as a number from 0 to 255, with a space between the bytes, such as 72 105.'],
  }[base];
  const parts = value.trim().split(/[\s,]+/).filter(Boolean).flatMap(part => {
    const wrong = reason => new Error(`${part.length > 24 ? part.slice(0, 23) + '…' : part} ${reason}. ${about}`);
    if (!pattern.test(part)) throw wrong('is not a byte');
    // Binary code without spaces is clear when it divides into groups of eight.
    if (base === 2 && part.length > 8) {
      if (part.length % 8) throw wrong(`has ${part.length} digits, and that is no whole number of bytes`);
      return part.match(/.{8}/g);
    }
    if (parseInt(part, base) > 255) throw wrong('is more than one byte holds');
    return [part];
  });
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
  try { return fromBase64(source); }
  catch { throw new Error('This is not valid Base64. Check for characters that do not belong there, and that nothing is missing at the end.'); }
}
const codecs = [
  ['url-encoder', 'Percent-encode text for a URL.', encodeURIComponent],
  ['url-decoder', 'Decode percent escapes into readable text.', decodeURL],
  ['html-entities', 'Escape special characters as HTML entities.', escapeHTML],
  ['html-decode', 'Decode named and numeric HTML entities.', decodeHTML],
  ['hex-encoder', 'Encode Unicode text as hexadecimal UTF-8 bytes.', input => asHex(utf8(input))],
  ['hex-decoder', 'Decode hexadecimal bytes as UTF-8 text.', input => decoder.decode(fromHex(input))],
  ['rot13', 'Hide or read text with ROT13, which moves each Latin letter by thirteen places.', input => input.replace(/[A-Za-z]/g, char => String.fromCharCode((char.charCodeAt(0) - (char < 'a' ? 65 : 97) + 13) % 26 + (char < 'a' ? 65 : 97)))],
  ['unicode-inspector', 'Show the code point and UTF-8 bytes of each character in a text.', input => ({ table: { headers: ['Character', 'Code point', 'UTF-8 bytes'], rows: [...input].map(char => [char, 'U+' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'), asHex(utf8(char)).match(/../g).join(' ')]) } })],
  ['regex-escape', 'Escape special characters for a literal regular expression.', input => input.replace(/[.*+?${}()|[\]\\]/g, '\\$&')],
];
for (const [id, desc, run] of codecs) map(id, desc, run);
for (const [id, base, pad, about] of [
  ['binary-converter', 2, 8, 'Turn text into binary code (zeros and ones, 8 bits per byte), or binary code back into text.'],
  ['octal-converter', 8, 3, 'Turn text into octal byte codes (base 8) such as 110 151, or octal codes back into text.'],
  ['ascii-converter', 10, 1, 'Turn text into decimal ASCII and UTF-8 byte codes such as 72 105, or codes back into text.'],
]) {
  map(id, about, (input, { mode }) => mode === 'Encode' ? byteFormat(input, base, pad) : parseBytes(input, base), [choice('mode', 'Direction', ['Encode', 'Decode'])]);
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
for (const [id, about] of Object.entries({
  'unicode-converter': 'Decode escapes such as \\u00E9 or U+1F600 into characters, or write text as U+ numbers.',
  'code-point-converter': 'List the U+ code point of every character in a text, or turn code points back into text.',
})) {
  map(id, about, (input, { mode }) => mode === 'Encode' ?
    [...input].map(char => 'U+' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).join(' ') :
    readCodePoints(input), [choice('mode', 'Direction', ['Encode', 'Decode'])]);
}
tools.base64 = tool('Encode text or a file as Base64 or a data URL.', [editor, files('', false, 'Open file'), choice('format', 'Output', ['Base64', 'Data URL', 'Base64URL'])], async ({ input, files, format }) => {
  const file = files[0];
  const content = toBase64(file ? await bytesOf(file) : utf8(input));
  if (format === 'Data URL') return 'data:' + (file ? file.type || 'application/octet-stream' : 'text/plain;charset=utf-8') + ';base64,' + content;
  return format === 'Base64URL' ? content.replaceAll('+', '-').replaceAll('/', '_').replace(/(?<!=)=+$/, '') : content;
});
map('base64-decode', 'Decode Base64, Base64URL or a data URL to text or a file.', input => {
  const bytes = base64Bytes(input);
  return { text: decoder.decode(bytes), files: [download('decoded.bin', bytes)] };
});
map('base32-encoder', 'Encode text as RFC 4648 Base32 or decode Base32 back to text.', (input, { mode }) => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  if (mode === 'Decode') {
    const normalized = input.replace(/\s/g, '').replace(/(?<!=)=+$/, '').toUpperCase();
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
tools['uuid-generator'] = tool('Generate random UUIDs (GUIDs), version 4 or the time-ordered version 7.', [choice('version', 'Version', ['v4', 'v7']), number('count', 'Quantity', 5, { min: 1, max: 1000 })], ({ version, count }) => Array.from({ length: count }, () => {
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

async function regexWork(values, { signal } = {}) {
  const worker = new Worker(new URL('./regex-worker.js', import.meta.url), { type: 'module' });
  // The expression has 1.5 seconds from the moment its worker is loaded.
  let timer;
  const onPart = (_, stop) => { timer = setTimeout(() => stop({ error: 'The expression took too long. Try a simpler pattern or smaller input.' }), 1500); };
  const { error, output } = await workerJob(worker, values, { signal, raw: true, onPart, seconds: 30, late: cannotLoad('The part that runs expressions'), name: 'The part that runs expressions' }).finally(() => clearTimeout(timer));
  if (error) throw new Error(error);
  return output;
}
const regexFields = [text('input', 'Test text'), field('pattern', 'Pattern', '\\d+', 'text', { placeholder: '\\d+' }), field('flags', 'Flags', 'g')];
tools['regex-tester'] = tool('Test a regular expression on a text: show matches and capture groups, or preview a replacement or split.', [...regexFields, choice('mode', 'Action', ['Match', 'Replace', 'Split']), field('replacement', 'Replacement')], regexWork);
tools['regex-splitter'] = tool('Split text around regular expression matches.', regexFields, values => regexWork({ ...values, mode: 'Split' }));
tools['regex-match-extractor'] = tool('Extract matching text with positions and capture groups.', regexFields, values => regexWork({ ...values, mode: 'Match' }));
tools['regex-library'] = tool('Copy a ready-made regular expression for email addresses, dates, URLs, IPv4 addresses, UUIDs and more.', [choice('key', 'Pattern', ['Email-like address', 'ISO date', 'HTTP URL', 'IPv4-like address', 'UUID', 'Hex color', 'Integer'])], ({ key }) => ({
  'Email-like address': String.raw`[^\s@]+@[^\s@]+\.[^\s@]+`, 'ISO date': String.raw`\b\d{4}-\d{2}-\d{2}\b`,
  'HTTP URL': String.raw`https?:\/\/[^\s<>]+`, 'IPv4-like address': String.raw`\b(?:\d{1,3}\.){3}\d{1,3}\b`, UUID: '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',
  'Hex color': '#(?:[A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})\\b', Integer: String.raw`[+-]?\d+`,
})[key]);

for (const [id, about] of Object.entries({
  'timestamp-converter': 'Turn a Unix or epoch timestamp into a readable date, or a date into seconds and milliseconds.',
  'unix-timestamp': 'Convert Unix time (seconds or milliseconds since 1970) to a date, or a date to Unix time.',
  'iso-8601-formatter': 'Write a date or Unix timestamp in ISO 8601 format, such as 2026-01-01T00:00:00Z.',
})) {
  tools[id] = tool(about, [field('value', 'Timestamp or date', '', 'text', { placeholder: '2026-01-01T00:00:00Z or 1767225600' })], async ({ value }) => {
    const source = value.trim();
    const { date, note } = !source ? { date: new Date() } : /^-?\d+(?:\.\d+)?$/.test(source) ? { date: new Date(Number(source) * (Math.abs(Number(source)) < 1e11 ? 1000 : 1)) } : (await import('../shared/timestamps.js')).readTimestamp(source);
    if (Number.isNaN(+date)) throw new Error('Enter a valid date or timestamp.');
    return { ...(note && { note }), stats: { 'ISO 8601': date.toISOString(), 'Unix seconds': Math.floor(+date / 1000), 'Unix milliseconds': +date, Local: date.toLocaleString() } };
  });
}
// An address can hold a password or a key. Then neither it nor the result is stored.
const urlInput = [field('url', 'URL', '', 'text', { placeholder: 'https://example.test/page?utm_source=newsletter', secretWhen: addressHasLogin })];
const kept = (holdsLogin, output) => holdsLogin ? { ...typeof output === 'string' ? { text: output } : output, secret: true } : output;
function readURL(value) {
  try { return new URL(value); }
  catch { throw new Error('Enter a full address, such as https://example.test/page.'); }
}
tools['url-parser'] = tool('Break a URL into its origin, user name, path, query and fragment.', urlInput, ({ url }) => {
  const parsed = readURL(url);
  return kept(addressHasLogin(url), { stats: { Origin: parsed.origin, Protocol: parsed.protocol, ...(parsed.username && { 'User name': parsed.username }), ...(parsed.password && { Password: parsed.password }), Host: parsed.hostname, Port: parsed.port || 'Default', Path: parsed.pathname, Fragment: parsed.hash || '—' }, table: { headers: ['Query key', 'Value'], rows: [...parsed.searchParams] } });
});
// Added by newsletters and by the ad services and apps of Google, Meta, Microsoft, TikTok, X, LinkedIn, Pinterest, Snapchat,
// Reddit, Yandex, Mailchimp, HubSpot and Marketo.
const trackers = /^utm_|^(?:gclid|gclsrc|gbraid|wbraid|dclid|gad_source|gad_campaignid|srsltid|_ga|_gl|fbclid|igshid|igsh|mibextid|msclkid|ttclid|twclid|li_fat_id|epik|sccid|rdt_cid|yclid|ysclid|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok)$/i;
// The parameters without the tags, or undefined when there are none. The others keep their exact spelling, which signed
// links depend on. Behind #, a word without "=" is the name of a place in the page.
function withoutTags(query, named = false) {
  const parts = query.split('&'), others = parts.filter(part => named && !part.includes('=') || !trackers.test([...new URLSearchParams(part).keys()][0] ?? ''));
  return others.length < parts.length ? others.join('&') : undefined;
}
for (const [id, about] of Object.entries({
  'url-cleaner': 'Remove tracking parameters such as fbclid, gclid, igshid and utm_ from a link.',
  'utm-cleaner': 'Remove UTM campaign tags and click IDs from a link, and keep its other parameters.',
})) tools[id] = tool(about, urlInput, ({ url }) => {
  const parsed = readURL(url), search = withoutTags(parsed.search.slice(1));
  // Tags can also stand behind #, as in #utm_source=a and #/page?utm_source=a. A ? inside of a value is no such start.
  const [, route = '', query, rest] = /^#([^=?]*\?)?([^#]*)([^]*)$/.exec(parsed.hash) ?? [], fragment = query && withoutTags(query, true);
  const found = search !== undefined || fragment !== undefined;
  if (search !== undefined) parsed.search = search;
  if (fragment !== undefined) parsed.hash = (fragment ? route + fragment : route.slice(0, -1)) + rest;
  return kept(addressHasLogin(parsed.href), found ? parsed.href : { text: parsed.href, note: 'This address has none of the known tracking parameters.' });
});
const queryInput = { ...editor, secretWhen: value => addressHasLogin(value) || textHasLogin(value) };
tools['query-string-parser'] = tool('Decode the parameters of a query string or URL into a list of names and values.', [queryInput], ({ input }) => {
  const source = input.trim(), mark = source.indexOf('?'), before = source.slice(0, Math.max(mark, 0));
  // Text in front of the first "?" is an address unless it looks like parameters, as in a=1&next=/b?c=2.
  const address = mark >= 0 && (!/[=&]/.test(before) || /^(?:[a-z][a-z\d+.-]*:\/\/|\/|(?:localhost|[\w-]+(?:\.[\w-]+)+)(?::\d+)?\/)/i.test(before));
  const bare = mark < 0 && /^https?:\/\/[^=&\s]*$/i.test(source);
  const rows = bare ? [] : [...new URLSearchParams(address ? source.slice(mark + 1).split('#')[0] : source)];
  return kept(queryInput.secretWhen(input), { table: { headers: ['Key', 'Value'], rows }, ...(bare ? { note: 'This address has no query string.' } : {}) });
}, { live: true });
tools['query-string-builder'] = tool('Encode one key=value pair per line into a query string.', [queryInput], ({ input }) => {
  const given = lines(input), skipped = given.filter(line => line.trim() && !line.includes('='));
  const query = new URLSearchParams(given.filter(line => line.includes('=')).map(line => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1)])).toString();
  return kept(queryInput.secretWhen(input), skipped.length ? { text: query, note: `Left out, because there is no "=": ${skipped.map(line => line.trim()).join(', ')}. Write name= for an empty value.` } : query);
}, { live: true });
tools['utm-builder'] = tool('Build a campaign URL with UTM parameters.', [...urlInput, ...['source', 'medium', 'campaign', 'term', 'content'].map(key => field(key, 'UTM ' + key))], values => {
  const url = readURL(values.url);
  for (const key of ['source', 'medium', 'campaign', 'term', 'content']) if (values[key]) url.searchParams.set('utm_' + key, values[key]);
  return kept(addressHasLogin(url.href), url.href);
});
tools['github-url-parser'] = tool('Extract repository information and clone or raw-file URLs.', urlInput, ({ url }) => {
  // git@github.com:owner/repository.git, the SSH address that GitHub offers for cloning.
  const ssh = /^\s*[^@\s/:]+@github\.com:(\S+)\s*$/i.exec(url);
  const parsed = readURL(ssh ? 'https://github.com/' + ssh[1] : url);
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
const requestFields = [...urlInput, choice('method', 'Method', methods), asSecret(text('headers', 'Headers (one per line)')), { ...text('body', 'Request body'), secretWhen: textHasLogin }];
function requestHeaders(value) {
  return lines(value).flatMap((line, i) => {
    if (!line.trim()) return [];
    const at = line.indexOf(':'), name = line.slice(0, Math.max(at, 0)).trim();
    if (!name) throw new Error(`Enter headers as one Name: value pair per line. Line ${i + 1} ${at < 0 ? 'has no colon' : 'has no name before the colon'}.`);
    return [[name, line.slice(at + 1).trim()]];
  });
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
  // cURL Converter gives [name, value] pairs, the generators the text of the field.
  const pairs = Array.isArray(headers) ? headers : requestHeaders(headers);
  // A semicolon instead of the colon sends the header with an empty value. "Name:" would leave it out.
  const header = (key, val, colon) => shellSingle(val ? key + colon + val : key + ';');
  // "curl --head" takes no body, and fetch() throws for a GET or HEAD request with one.
  const head = target === 'cURL' && method === 'HEAD';
  const refused = body && (head || target === 'Fetch' && ['GET', 'HEAD'].includes(method));
  const sent = refused ? '' : body;
  const note = refused ? `${head ? 'curl' : 'fetch()'} cannot send a body with ${method}, so it is left out. Choose POST or another method to send it.` : '';
  const config = { method, ...(pairs.length ? { headers: joinedHeaders(pairs) } : {}), ...(sent ? { [target === 'Axios' ? 'data' : 'body']: sent } : {}) };
  const code = target === 'cURL' ? [...curlStart(shellQuote(method), url), ...pairs.map(([key, val]) => '-H ' + header(key, val, ': ')), ...(sent ? ['--data-raw ' + shellSingle(sent)] : [])].join(' ')
    : target === 'HTTPie' ? ['http', shellQuote(method), shellSingle(url), ...pairs.map(([key, val]) => header(key, val, ':')), ...(sent ? ['--raw ' + shellSingle(sent)] : [])].join(' ')
      : target === 'Axios' ? `const response = await axios(${pretty({ url, ...config })});\nconsole.log(response.data);` : `const response = await fetch(${JSON.stringify(url)}, ${pretty(config)});\nconsole.log(await response.text());`;
  return { text: code, note, secret: requestHasLogin({ url, headers: pairs, body: sent }) };
}
for (const [id, target, about] of [
  ['curl-generator', 'cURL', 'Generate a cURL request from a URL, headers and body.'],
  ['fetch-generator', 'Fetch', 'Generate JavaScript fetch() code for a request from a URL, headers and body.'],
  ['axios-generator', 'Axios', 'Generate JavaScript code for an Axios request from a URL, headers and body.'],
  ['httpie-generator', 'HTTPie', 'Generate an HTTPie command for the terminal from a URL, headers and body.'],
]) {
  tools[id] = tool(about, requestFields, async values => { await needQuote(); return requestCode(values, target); });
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
      // "Name:" removes a header that curl would add, also with more lines behind it, and "Name;" sends it empty.
      if (line[at] === ':' ? /^[ \t]*\S/.test(line.slice(at + 1)) : !content) headers.push([key, line[at] === ':' ? content : '']);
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
  // curl sends a value with line breaks as it stands, so every further line is a header of its own. A line that begins
  // with a space goes on with the one before it.
  const unread = [], sent = headers.filter(([name, value, fromOption]) => value !== null && !(fromOption && typed.has(name.toLowerCase()))).flatMap(([name, value]) => {
    const [first, ...more] = lines(value), found = [[name, first]];
    for (const line of more) {
      const at = line.indexOf(':');
      if (/^[ \t]/.test(line)) found.at(-1)[1] = (found.at(-1)[1] + ' ' + line.trim()).trim();
      else if (at > 0) found.push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
      else if (line) unread.push(line);
    }
    return found;
  });
  if (unread.length) notes.push(`Left out, because it is no header with a name and a value: ${unread.join(', ')}.`);
  if (variables.length) notes.push(`${variables.join(', ')} is filled in by the shell. Replace it with its value.`);
  return { url, method: method || (head ? 'HEAD' : data !== null && !get ? 'POST' : 'GET'), headers: sent, body, notes };
}
tools['curl-converter'] = tool('Convert a cURL command into JavaScript code for Fetch or Axios, or into an HTTPie command.', [asSecret(text('input', 'cURL command')), choice('target', 'Target', ['Fetch', 'Axios', 'HTTPie'])], async ({ input, target }) => {
  await needQuote();
  const { url, method, headers, body, notes } = readCurl(input);
  const { note, ...result } = requestCode({ url, method, headers, body }, target);
  return { ...result, note: [note, ...notes].filter(Boolean).join(' ') };
});
const status = { 100: 'Continue', 101: 'Switching Protocols', 102: 'Processing', 103: 'Early Hints', 200: 'OK', 201: 'Created', 202: 'Accepted', 203: 'Non-Authoritative Information', 204: 'No Content', 205: 'Reset Content', 206: 'Partial Content', 207: 'Multi-Status', 208: 'Already Reported', 226: 'IM Used', 300: 'Multiple Choices', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 305: 'Use Proxy', 307: 'Temporary Redirect', 308: 'Permanent Redirect', 400: 'Bad Request', 401: 'Unauthorized', 402: 'Payment Required', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable', 407: 'Proxy Authentication Required', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 411: 'Length Required', 412: 'Precondition Failed', 413: 'Content Too Large', 414: 'URI Too Long', 415: 'Unsupported Media Type', 416: 'Range Not Satisfiable', 417: 'Expectation Failed', 418: "I'm a teapot", 421: 'Misdirected Request', 422: 'Unprocessable Content', 423: 'Locked', 424: 'Failed Dependency', 425: 'Too Early', 426: 'Upgrade Required', 428: 'Precondition Required', 429: 'Too Many Requests', 431: 'Request Header Fields Too Large', 451: 'Unavailable For Legal Reasons', 500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout', 505: 'HTTP Version Not Supported', 506: 'Variant Also Negotiates', 507: 'Insufficient Storage', 508: 'Loop Detected', 510: 'Not Extended', 511: 'Network Authentication Required' };
// Lists such as "html text/html|css text/css". The first `mark` ends the name.
const pairs = (mark, list) => list.split(/\|\s*/).map(entry => { const at = entry.indexOf(mark); return [entry.slice(0, at), entry.slice(at + mark.length)]; });
const mime = pairs(' ', `html text/html|htm text/html|css text/css|js text/javascript|json application/json|xml application/xml|csv text/csv|txt text/plain|svg image/svg+xml|png image/png|jpg image/jpeg|jpeg image/jpeg|gif image/gif|webp image/webp|avif image/avif|pdf application/pdf|zip application/zip|mp3 audio/mpeg|wav audio/wav|mp4 video/mp4|webm video/webm|wasm application/wasm|woff2 font/woff2|
  mjs text/javascript|cjs text/javascript|map application/json|jsonld application/ld+json|geojson application/geo+json|webmanifest application/manifest+json|xhtml application/xhtml+xml|xsl application/xslt+xml|xslt application/xslt+xml|dtd application/xml-dtd|rss application/rss+xml|atom application/atom+xml|gpx application/gpx+xml|kml application/vnd.google-earth.kml+xml|kmz application/vnd.google-earth.kmz|
  md text/markdown|yaml application/yaml|yml application/yaml|toml application/toml|ini text/plain|conf text/plain|log text/plain|tsv text/tab-separated-values|ics text/calendar|vcf text/vcard|vtt text/vtt|srt application/x-subrip|eml message/rfc822|mbox application/mbox|sh application/x-sh|py text/x-python|php application/x-httpd-php|sql application/sql|diff text/x-diff|patch text/x-diff|
  docx application/vnd.openxmlformats-officedocument.wordprocessingml.document|xlsx application/vnd.openxmlformats-officedocument.spreadsheetml.sheet|pptx application/vnd.openxmlformats-officedocument.presentationml.presentation|doc application/msword|xls application/vnd.ms-excel|ppt application/vnd.ms-powerpoint|odt application/vnd.oasis.opendocument.text|ods application/vnd.oasis.opendocument.spreadsheet|odp application/vnd.oasis.opendocument.presentation|rtf application/rtf|epub application/epub+zip|ps application/postscript|eps application/postscript|
  ico image/vnd.microsoft.icon|bmp image/bmp|tif image/tiff|tiff image/tiff|heic image/heic|heif image/heif|jxl image/jxl|apng image/apng|psd image/vnd.adobe.photoshop|woff font/woff|ttf font/ttf|otf font/otf|ttc font/collection|eot application/vnd.ms-fontobject|
  flac audio/flac|ogg audio/ogg|oga audio/ogg|opus audio/ogg|m4a audio/mp4|aac audio/aac|weba audio/webm|mid audio/midi|midi audio/midi|aif audio/x-aiff|aiff audio/x-aiff|m3u audio/x-mpegurl|ogv video/ogg|m4v video/x-m4v|mov video/quicktime|avi video/x-msvideo|mkv video/x-matroska|mpg video/mpeg|mpeg video/mpeg|ts video/mp2t|3gp video/3gpp|m3u8 application/vnd.apple.mpegurl|mpd application/dash+xml|
  gz application/gzip|tgz application/gzip|tar application/x-tar|bz2 application/x-bzip2|xz application/x-xz|zst application/zstd|7z application/x-7z-compressed|rar application/vnd.rar|jar application/java-archive|apk application/vnd.android.package-archive|deb application/vnd.debian.binary-package|rpm application/x-rpm|iso application/x-iso9660-image|dmg application/x-apple-diskimage|exe application/vnd.microsoft.portable-executable|msi application/x-msi|bin application/octet-stream|torrent application/x-bittorrent|
  sqlite application/vnd.sqlite3|parquet application/vnd.apache.parquet|p12 application/x-pkcs12|pfx application/x-pkcs12|cer application/pkix-cert|crl application/pkix-crl|pem application/x-pem-file|gltf model/gltf+json|glb model/gltf-binary|stl model/stl|obj model/obj`);
const httpHeaders = pairs(': ', `Accept: Preferred response media types|Accept-Encoding: Compression formats the client can read|Accept-Language: Preferred languages|Authorization: Request credentials|Cache-Control: Caching directives|Content-Type: Body media type|Content-Length: Body size in bytes|Content-Encoding: Compression of the body|Content-Language: Language of the body|Content-Disposition: Show the body or save it under a file name|Content-Range: Part of the full body that is sent|Content-Location: Address of the returned version|
  Cookie: Request cookies|ETag: Entity validator|If-None-Match: Conditional request validator|If-Match: Change only this version|If-Modified-Since: Send only if changed since a time|If-Unmodified-Since: Change only if unchanged since a time|If-Range: Continue a download only if unchanged|Last-Modified: Time of the last change|Expires: Time after which a stored copy is stale|Age: Seconds a stored copy has been in a cache|Date: Time the message was sent|Vary: Cache key dimensions|
  Location: Redirect or new resource URL|Origin: Request origin|Referer: Referring page|Set-Cookie: Store a cookie|User-Agent: Client description|Host: Host name and port of the request|Server: Server software|Allow: Methods the resource supports|Range: Request a part of the body|Accept-Ranges: Whether parts can be requested|Retry-After: When to try again|Link: Related resources, such as the next page|Expect: Wait for 100 Continue before sending the body|Priority: Order in which responses are wanted|
  Content-Security-Policy: Sources a page may load scripts, styles and other content from|Content-Security-Policy-Report-Only: Report breaches of a policy without blocking|Strict-Transport-Security: Use only HTTPS for this host (HSTS)|X-Content-Type-Options: Keep browsers from guessing the media type (nosniff)|X-Frame-Options: Whether other pages may show this one in a frame|Referrer-Policy: How much of the address the Referer header tells|Permissions-Policy: Browser features a page may use|Clear-Site-Data: Delete stored data of the site|Cross-Origin-Opener-Policy: Separate the window from other origins|Cross-Origin-Embedder-Policy: Load only resources that allow it|Cross-Origin-Resource-Policy: Origins that may load the resource|
  Access-Control-Allow-Origin: Origin that may read the response (CORS)|Access-Control-Allow-Methods: Methods allowed across origins|Access-Control-Allow-Headers: Request headers allowed across origins|Access-Control-Allow-Credentials: Whether cookies may be sent across origins|Access-Control-Expose-Headers: Response headers that scripts may read|Access-Control-Max-Age: Seconds to remember the answer to a preflight request|Access-Control-Request-Method: Method of the request to come (preflight)|Access-Control-Request-Headers: Headers of the request to come (preflight)|Timing-Allow-Origin: Origins that may read detailed timing|
  Connection: Whether the connection stays open|Keep-Alive: Time and number of requests for an open connection|Transfer-Encoding: How the body is split for transfer (chunked)|Trailer: Headers that follow the body|TE: Transfer encodings the client accepts|Upgrade: Switch to another protocol, such as WebSocket|Upgrade-Insecure-Requests: The client prefers HTTPS|Alt-Svc: Other addresses and protocols of the service (HTTP/3)|Via: Proxies the message passed|Forwarded: Client, host and protocol before the proxy|X-Forwarded-For: Client address before the proxy|X-Forwarded-Host: Host before the proxy|X-Forwarded-Proto: Protocol before the proxy|
  WWW-Authenticate: How to sign in to the server|Proxy-Authenticate: How to sign in to the proxy|Proxy-Authorization: Credentials for the proxy|Sec-Fetch-Site: Whether the request comes from the same site|Sec-Fetch-Mode: Kind of request, such as navigate or cors|Sec-Fetch-Dest: Use of the response, such as image or script|Sec-WebSocket-Key: Start of a WebSocket connection|Sec-WebSocket-Accept: Answer to Sec-WebSocket-Key|Server-Timing: Durations measured on the server|X-Robots-Tag: Rules for search engines|X-Request-ID: Number to follow a request through logs|DNT: Do not track (retired)`);
const gitCommands = pairs(': ', `git status --short: Show working tree changes|git log --oneline --graph: Inspect history|git diff --staged: Review staged changes|git switch -c <branch>: Create and switch to a branch|git restore --staged <file>: Unstage a file|git revert <commit>: Record an inverse commit|git fetch --prune: Refresh remote-tracking branches|git stash push -u: Temporarily store changes|git bisect start: Start narrowing down a regression|
  git init: Create a repository in this folder|git clone <url>: Copy a remote repository|git config --global user.name <name>: Set the name for your commits|git remote -v: List remote repositories|git remote add origin <url>: Connect a remote repository|
  git add <file>: Stage a file|git add -p: Choose the changes to stage piece by piece|git commit -m <message>: Record the staged changes|git commit --amend: Change the last commit|git rm --cached <file>: Stop tracking a file and keep it on disk|git mv <old> <new>: Rename a file|git diff: Show changes that are not staged|git diff <branch>...HEAD: Show what this branch changed|
  git branch -vv: List branches with their remote branch and last commit|git switch <branch>: Switch to a branch|git switch -: Switch to the previous branch|git branch -m <name>: Rename the current branch|git branch -d <branch>: Delete a merged branch|git push origin --delete <branch>: Delete a remote branch|
  git merge <branch>: Merge a branch into the current one|git merge --abort: Give up a merge with conflicts|git rebase <branch>: Replay your commits on top of another branch|git rebase -i <commit>: Reorder, combine or edit commits|git rebase --continue: Go on after a conflict is solved|git rebase --abort: Give up a rebase|git cherry-pick <commit>: Copy a commit to this branch|
  git pull --rebase: Fetch and replay your commits on top|git push: Send commits to the remote branch|git push -u origin <branch>: Send a new branch and follow it|git push --force-with-lease: Replace the remote branch unless it has new commits|
  git restore <file>: Discard changes in a file|
  git checkout <branch>: Switch to a branch, the older form of git switch <branch>|git checkout -b <branch>: Create and switch to a branch, the older form of git switch -c <branch>|git checkout -- <file>: Discard changes in a file, the older form of git restore <file>|git checkout <commit>: Look at the files of an old commit, the older form of git switch --detach <commit>|git checkout <commit> -- <file>: Bring back a file as it was in a commit|
  git reset --soft HEAD~1: Undo the last commit and keep its changes staged|git reset --hard <commit>: Move the branch and discard all changes|git clean -n: List untracked files that a clean would delete|git clean -fd: Delete untracked files and folders|git reflog: Find commits that no branch points to|
  git stash list: List stored changes|git stash pop: Apply and remove the last stored changes|git show <commit>: Show a commit and its changes|git blame <file>: Show who last changed each line|git log -p <file>: Show the history of a file with its changes|git log -S <text>: Find commits that added or removed a text|git grep <text>: Search the tracked files|
  git tag -a <name> -m <message>: Mark a commit with a described tag|git push origin <tag>: Send a tag|git worktree add <path> <branch>: Check out a branch in a second folder|git submodule update --init --recursive: Fetch the submodules|git archive -o <file.zip> HEAD: Export the files without history`);
const exactFirst = (rows, name) => { const exact = row => String(row[0]).toLowerCase() === name; return [...rows.filter(exact), ...rows.filter(row => !exact(row))]; };
// `find` returns { rows, note } for a filter that is not searched as a piece of text, and nothing for all others.
function lookup(description, headers, entries, find = () => undefined) {
  return tool(description, [field('query', 'Filter')], ({ query }) => {
    const wanted = query.trim(), name = wanted.toLowerCase();
    const { rows, note } = find(name) ?? { rows: exactFirst(entries.filter(row => row.join(' ').toLowerCase().includes(name)), name) };
    if (rows.length) return { table: { headers, rows }, ...(note && { note }) };
    return { text: `Nothing in this list fits “${wanted}”. Try a shorter or another word.` };
  }, { auto: true, live: true });
}
// ".html", "*.html" and "index.html" stand for an extension.
function findExtension(name) {
  const [, extension] = /^\*?\.(\w*)$/.exec(name) || /^(?!vnd\.)[^/]+\.(\w+)$/.exec(name) || [];
  if (extension === undefined) return;
  const rows = exactFirst(mime.filter(([known]) => known.startsWith(extension)), extension);
  if (rows.length) return { rows, note: extension && rows[0][0] !== extension ? `The extension .${extension} is not in this list. These begin with it.` : '' };
  // A piece of a media type can look like a file name, such as "oasis.opendocument.text".
  return { rows: name.startsWith('.') || name.startsWith('*') ? [] : mime.filter(([, type]) => [...'/.+-'].some(mark => type.includes(mark + name))) };
}
tools['http-status'] = lookup('Look up standard HTTP status codes.', ['Code', 'Meaning'], Object.entries(status));
tools['mime-lookup'] = lookup('Look up the MIME type (content type) that belongs to a file extension.', ['Extension', 'Media type'], mime, findExtension);
tools['http-headers-reference'] = lookup('Look up commonly used HTTP headers.', ['Header', 'Purpose'], httpHeaders);
tools['git-commands'] = lookup('Find common Git commands and their purposes.', ['Command', 'Purpose'], gitCommands);
tools['gitignore-generator'] = tool('Create a .gitignore file for Node.js, Python, Rust, editors and operating systems.', [toggle('node', 'Node.js', true), toggle('python', 'Python'), toggle('rust', 'Rust'), toggle('ide', 'IDE settings', true), toggle('os', 'OS and environment files', true)], options => Object.entries({
  node: 'node_modules/\ndist/\ncoverage/', python: '.venv/\n__pycache__/\n*.py[cod]\n.pytest_cache/', rust: 'target/', ide: '.idea/\n.vscode/', os: '.DS_Store\nThumbs.db\n.env\n.env.local',
}).filter(([key]) => options[key]).map(([, value]) => value).join('\n\n') + '\n');
tools['conventional-commit'] = tool('Compose a Conventional Commit message.', [choice('type', 'Type', ['feat', 'fix', 'docs', 'refactor', 'test', 'chore', 'perf', 'build', 'ci', 'style']), field('scope', 'Scope'), field('subject', 'Summary'), text('body', 'Details'), toggle('breaking', 'Breaking change')], values => {
  const { type, breaking } = values, [scope, subject, body] = [values.scope, values.subject, values.body].map(value => value.trim());
  if (!subject) throw new Error('Enter a summary. A commit message needs a short description after the type.');
  if (/[\r\n]/.test(subject)) throw new Error('The summary is one line. Put the other lines into Details.');
  if (/[()\r\n]/.test(scope)) throw new Error('The scope is one name without parentheses, such as parser. They are added around it.');
  return `${type}${scope ? '(' + scope + ')' : ''}${breaking ? '!' : ''}: ${subject}${body ? '\n\n' + body : ''}`;
});
tools['git-branch-name'] = tool('Convert an issue title into a Git branch name.', [field('title', 'Issue title'), choice('prefix', 'Prefix', ['feature', 'fix', 'chore', 'docs', 'none'])], ({ title, prefix }) => {
  let name = slug(title.replace(/[ßẞ]/g, 'ss'));
  // A file system allows 255 bytes for the file that Git keeps a branch in, so very long titles are shortened.
  if (name.length > 240) name = name.slice(0, 241);
  while (utf8(name).length > 240) name = name.includes('-') ? name.slice(0, name.lastIndexOf('-')) : [...name].slice(0, -1).join('');
  if (!name) throw new Error('Enter a title with letters or digits to name the branch after.');
  return (prefix === 'none' ? '' : prefix + '/') + name;
});
map('semver-parser', 'Split a semantic version into major, minor, patch, prerelease and build.', async input => {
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
tools['ascii-table'] = tool('Draw CSV rows as a plain-text table with borders for consoles, comments and emails.', [text('input', 'CSV')], async ({ input }) => {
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
    await needCodeFormat();
    if (id === 'sql-minifier') return minifySQL(input, dialect);
    // The package needs minutes to say where it stopped in a text with many open brackets.
    const open = openBrackets(input, dialect);
    if (open) throw new Error(open);
    const { format } = await import('sql-formatter');
    try { return format(input, { language: dialect, keywordCase: 'upper' }); }
    catch (error) { throw error instanceof RangeError || error.name === 'InternalError' ? error : new Error(sqlMistake(error.message, input, dialect)); } // the first two for too many levels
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
    return emptyDocument(document) ? output.replace(/(?<!\n)\n{2,}$/, '\n') : output;
  }).join('');
}
for (const [id, about] of Object.entries({
  'yaml-formatter': 'Format YAML and report its syntax errors, or convert it to JSON.',
  'yaml-json': 'Convert YAML to JSON or JSON to YAML.',
})) {
  map(id, about, async (input, { mode }) => {
    await needConfigText();
    const yaml = await import('yaml');
    if (mode === 'JSON to YAML') {
      const written = await writeYAML(parseJSON(input, { exact: true })), { addRepeatedNote } = await import('../shared/repeated-keys.js');
      return addRepeatedNote(written, input);
    }
    if (mode !== 'YAML to JSON') {
      const documents = await readYAMLStream(input);
      for (const document of documents) if (document.errors.length) throw document.errors[0];
      const tokens = [...new yaml.Parser().parse(input)];
      const moved = tokens.filter(token => token.type === 'document' && outdentComments(token.value)).length;
      // The mistakes are reported above, so this second reading only has to place the comments. Should it fail
      // all the same, the comments stay where the first reading put them.
      const placed = moved ? [...new yaml.Composer({ intAsBigInt: true, uniqueKeys: false }).compose(tokens, true, input.length)] : documents;
      return formatYAML(yaml, placed.some(document => document.errors.length) ? documents : placed, documentHeads(tokens), input);
    }
    const { values, tags, padded } = await readYAMLValues(input), several = values.length > 1;
    const { data, texts, binary } = dataToJSON(several ? values : values[0] ?? null);
    return { text: pretty(data), note: joinNotes(
      several && `The input holds ${values.length} documents. The JSON is a list with one entry for each.`,
      texts.length && `JSON has no infinity and no “not a number”, so they were written as text: ${listNames(texts)}.`,
      binary.length && `JSON has no binary data, so it was written as Base64 text: ${listNames(binary)}.`,
      leadingZeros(padded),
      tags.length && `These YAML tags were left out, and their values kept as they stand: ${listNames(tags)}.`,
    ) };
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
  const firefox = /XML Parsing Error: (?<!XML Parsing Error: [^]*?XML Parsing Error: )([^\n]*)\n[^]*?Line Number (\d+), Column (\d+)/.exec(report);
  const [message, line, column] = chromium ? [chromium[3].replace(/\s+/g, ' ').trim(), chromium[1], chromium[2]] : firefox ? firefox.slice(1) : [report.split('\n')[0]];
  const external = /entity/i.test(message) && /<!DOCTYPE(?<!<!DOCTYPE[^>[]*?<!DOCTYPE)[^>[]*\s(?:SYSTEM|PUBLIC)\s/.test(source);
  throw new Error(message.replace(/\.$/, '') + (line ? ` (line ${line}, column ${column})` : '') + (external ? '. The DTD that DOCTYPE names is not loaded here.' : ''));
}
for (const id of ['xml-formatter', 'xml-validator']) {
  map(id, id === 'xml-validator' ? 'Check whether XML is well formed.' : 'Indent and format XML markup.', async input => {
    await needCodeFormat();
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
map('html-minifier', 'Minify HTML: remove comments and the formatting whitespace between block elements.', async input => { await needCodeFormat(); return minifyHTML(input); });
map('css-minifier', 'Minify CSS: remove comments and the whitespace that is not needed.', async input => { await needCodeFormat(); return minifyCSS(input); }, [], false);
tools['browser-info'] = tool('Show your browser\'s version, languages, platform, screen size and time zone.', [], () => ({ stats: {
  Browser: navigator.userAgent, Languages: navigator.languages.join(', '), Platform: navigator.platform,
  'CPU threads': navigator.hardwareConcurrency, 'Screen size': `${screen.width} × ${screen.height}`,
  'Secure context': String(window.isSecureContext), 'Time zone': Intl.DateTimeFormat().resolvedOptions().timeZone,
} }), { auto: true });
// Most browsers name the engines they are built on as well, so the order matters. The second name is the one shown.
const browserTokens = [['EdgiOS', 'Edg'], ['EdgA', 'Edg'], ['Edg'], ['OPiOS', 'OPR'], ['OPT', 'OPR'], ['OPR'], ['SamsungBrowser'], ['Vivaldi'], ['YaBrowser'], ['FxiOS', 'Firefox'], ['CriOS', 'Chrome'], ['Firefox'], ['Chrome']];
function browserName(userAgent) {
  for (const [token, name = token] of browserTokens) {
    const version = new RegExp(token + '/([\\d.]+)').exec(userAgent)?.[1];
    if (version) return `${name}/${version}`;
  }
  const version = /Version\/([\d.]+)/.exec(userAgent)?.[1];
  // Safari gives its version as "Version/17.4". Old Opera did the same.
  return version ? (/Safari\//.test(userAgent) ? 'Safari/' : /^Opera\//.test(userAgent) ? 'Opera/' : 'Version/') + version : 'Unknown';
}
map('user-agent', 'Read the browser, platform and mobile flag from a user-agent string.', input => {
  const userAgent = input || navigator.userAgent;
  const browser = browserName(userAgent);
  const platform = userAgent.match(/\((?<!\([^)]*?\()([^)]+)\)/)?.[1] || 'Unknown';
  return { stats: { Browser: browser, Platform: platform, Mobile: /Mobile|Android/i.test(userAgent) ? 'Yes' : 'No' }, text: userAgent };
});
tools['keyboard-tester'] = tool('Test a keyboard: press keys to see their key codes and modifier states.', [], null, { widget: 'keyboard' });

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
  await needReaders();
  const ipaddr = await iplib();
  // readCidr() takes only four decimal numbers for IPv4. ipaddr.js also reads "192.168.1" and octal "010".
  const range = readCidr(value);
  return { ipaddr, prefix: range.prefix, bits: range.version === 4 ? 32 : 128, size: range.size, first: range.start };
}
for (const [id, about] of Object.entries({
  'subnet-calculator': 'Show the network, address range, subnet mask and usable hosts of a CIDR block.',
  'ipv6-calculator': 'Show the network, first and last address and address count of an IPv6 prefix.',
})) tools[id] = tool(about, id === 'ipv6-calculator' ? [field('cidr', 'IPv6 CIDR block', '2001:db8::/48')] : cidrInput, async ({ cidr: input }) => {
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
  await needReaders();
  const ipaddr = await iplib();
  const first = ipaddr.parse(readAddress(start).text);
  const last = ipaddr.parse(readAddress(end).text);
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
  await needReaders();
  const ipaddr = await iplib();
  // One whole number, such as the Decimal result, has only one reading, unlike a dotted address with a part left out.
  const whole = /^\s*(0x[\da-f]+|[1-9]\d*|0)\s*$/i.exec(input)?.[1];
  const address = ipaddr.parse(whole && Number(whole) <= 0xffffffff ? whole : readAddress(input).text);
  const value = ipNumber(address);
  return { stats: { Address: address.toString(), Expanded: address.toNormalizedString(), Decimal: value.toString(), Hexadecimal: value.toString(16) } };
});

// Five fields or a shortcut such as @daily.
function cronSchedule(input) {
  if (/^\s*@reboot\b/i.test(input)) throw new Error('@reboot runs once when the computer starts, so it has no five fields. A systemd timer uses OnBootSec= for this.');
  return readCron(input);
}
tools['cron-helper'] = tool('Explain a five-field cron expression field by field, such as 0 8 * * 1-5.', [field('input', 'Cron expression', '0 8 * * 1-5')], async ({ input }) => {
  await needReaders();
  const schedule = cronSchedule(input);
  const values = schedule.text.split(' ');
  const names = ['Minute', 'Hour', 'Day of month', 'Month', 'Day of week'];
  const descriptions = values.map(value => value === '*' ? 'Every value' : /^\*\/\d+$/.test(value) ? 'Every ' + value.slice(2) + ' values' : value);
  const note = !schedule.day.any && !schedule.weekday.any ? 'Runs when either the day of the month or the weekday matches.' : undefined;
  return { stats: Object.fromEntries(names.map((name, i) => [name, descriptions[i]])), text: schedule.text, note };
});

const sampleHar = JSON.stringify({ log: { version: '1.2', entries: [
  { startedDateTime: '2026-01-01T00:00:00Z', time: 42, request: { method: 'GET', url: 'https://example.local/api/items' }, response: { status: 200, content: { mimeType: 'application/json', size: 512 } } },
  { startedDateTime: '2026-01-01T00:00:01Z', time: 230, request: { method: 'POST', url: 'https://example.local/api/items' }, response: { status: 500, content: { mimeType: 'text/html', size: 96 } } },
] } }, null, 2);
tools['har-viewer'] = tool('Inspect a HAR file: requests, statuses, sizes and timings, filterable by text.', [asSecret(text('input', 'HAR JSON', sampleHar)), files('.har,.json', false, 'Open HAR file'), field('filter', 'URL contains (optional)'), toggle('errorsOnly', 'Errors only (4xx and 5xx)')], withFileText(async ({ input, files: chosen, filter, errorsOnly }) => {
  const file = chosen?.[0];
  // A chosen file is read whatever it is called, so that the figures never belong to the sample instead.
  let doc;
  try { doc = JSON.parse(input); } catch { throw new Error(`${file ? file.name : 'The input'} is not valid JSON. Export a HAR file from your browser developer tools.`); }
  const entries = doc?.log?.entries;
  if (!Array.isArray(entries)) throw new Error('No log.entries array was found. This does not look like a HAR file.');
  if (entries.some(entry => !entry || typeof entry !== 'object')) throw new Error('log.entries holds something that is not a request. This does not look like a HAR file.');
  const wanted = (filter || '').trim().toLowerCase();
  const shown = entries.map(entry => {
    let address = String(entry.request?.url ?? '');
    // Without the name and password that can stand before the host.
    try { const parsed = new URL(address); if (parsed.username || parsed.password) { parsed.username = parsed.password = ''; address = parsed.href; } } catch { /* Keep the raw text. */ }
    return { entry, address };
  }).filter(({ entry, address }) => [address, String(entry.request?.url ?? '')].some(text => text.toLowerCase().includes(wanted)) && (!errorsOnly || Number(entry.response?.status) >= 400));
  const rows = shown.map(({ entry, address }) => [entry.request?.method || '—', address.length > 500 ? `${address.slice(0, 500)}… (${address.length - 500} more characters)` : address, entry.response?.status ?? '—', entry.response?.content?.mimeType || '—', entry.response?.content?.size ?? '—', Math.round(entry.time || 0)]);
  const totalTime = entries.reduce((sum, entry) => sum + (entry.time || 0), 0);
  return { stats: { Requests: entries.length, Shown: rows.length, Errors: entries.filter(entry => entry.response?.status >= 400).length, 'Total time (ms)': Math.round(totalTime) }, table: { headers: ['Method', 'URL', 'Status', 'Type', 'Size', 'Time ms'], rows }, ...shown.some(({ address }) => addressHasLogin(address)) ? { secret: true } : {} };
}));
tools['cookie-inspector'] = tool('Parse Set-Cookie lines and audit security attributes.', [asSecret(text('input', 'Set-Cookie lines', 'session=abc123; Domain=example.local; Path=/; Secure; HttpOnly; SameSite=Lax\nprefs=dark; Path=/\nlegacy=1; Expires=Wed, 01 Jan 2020 00:00:00 GMT'))], ({ input }) => {
  const rows = [], issues = [];
  // `headers`: a whole response with its first line, or only its header lines. `body`: behind the empty line that ends them.
  let headers = '', body = false;
  for (const line of lines(input)) {
    // The lines of a response, as curl -i and curl -v show it. Only those with a cookie are read. The page follows after
    // an empty line. Without the first line of the response, a line there is read when it looks like a cookie, such as c=d.
    const plain = line.trim().replace(/^<(?:\s+|$)/, ''), trimmed = plain.replace(/^set-cookie:\s*/i, ''), named = trimmed !== plain, other = /^[\w-]+:(?:\s|$)/.test(plain);
    if (/^HTTP\/[\d.]+\s+\d{3}(?:\s|$)/i.test(plain)) { headers = 'all'; body = false; }
    else if (!plain && headers) body = true;
    else if (!headers && other) headers = 'some';
    if (!trimmed || !named && (other || /^(?:HTTP\/[\d.]+\s|[>*{}](?:\s|$))/i.test(plain) || body && (headers === 'all' || !/^[^\s"(),/:;<=>?@[\]{}\\]+=/.test(plain)))) continue;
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
tools['jwks-viewer'] = tool('Inspect JWKS documents and JWK thumbprints, and convert an RSA JWK to PEM.', [asSecret(text('input', 'JWKS or JWK JSON', '{"keys":[{"kty":"RSA","kid":"local-1","use":"sig","alg":"RS256","n":"0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw","e":"AQAB"}]}')), choice('mode', 'Output', ['Inspect', 'RSA JWK to PEM (first key)'])], withRepeatedNote(async ({ input, mode }) => {
  const doc = JSON.parse(input);
  const keys = Array.isArray(doc?.keys) ? doc.keys : doc?.kty ? [doc] : null;
  if (!keys || keys.some(key => !key || typeof key !== 'object')) throw new Error('Expected a JWKS object with a keys array, or a single JWK object.');
  const { sha256 } = await import('@noble/hashes/sha2.js');
  const thumbprints = keys.map(key => {
    const required = { RSA: ['e', 'kty', 'n'], EC: ['crv', 'kty', 'x', 'y'], OKP: ['crv', 'kty', 'x'], oct: ['k', 'kty'] }[key.kty];
    if (!required) return '—';
    const canonical = '{' + required.slice().sort().map(name => JSON.stringify(name) + ':' + JSON.stringify(key[name] ?? '')).join(',') + '}';
    return base64url(sha256(utf8(canonical)));
  });
  const rows = keys.map((key, index) => [key.kid || '—', key.kty || '—', key.use || '—', key.alg || '—', thumbprints[index]]);
  const result = { stats: { Keys: keys.length }, table: { headers: ['kid', 'kty', 'use', 'alg', 'Thumbprint (RFC 7638)'], rows } };
  if (!mode.startsWith('RSA')) return result;
  const rsa = keys.find(key => key.kty === 'RSA');
  if (!rsa) throw new Error('No RSA key was found. Only a key with "kty": "RSA" can be written as PEM here.');
  const [{ numberOf, rsaPublicKey }, { toPem }] = await Promise.all([import('../shared/rsa.js'), import('../shared/certificates.js')]);
  const value = name => {
    let bytes;
    try { bytes = fromBase64(rsa[name]); } catch { bytes = []; }
    if (!bytes.length) throw new Error(`The RSA key has no readable "${name}" value. It must be Base64URL text.`);
    return numberOf(bytes);
  };
  const pem = toPem('PUBLIC KEY', rsaPublicKey(value('n'), value('e')));
  return { ...result, text: pem, files: [download('jwks-public.pem', pem, 'text/plain')] };
}));
// Each lockfile reader returns [name, version, license] rows. Yarn and pnpm record no licenses.
// "name@range", where the name may start with "@". Yarn writes an alias as "other@npm:name@range".
function lockedName(descriptor) {
  const at = descriptor.indexOf('@', 1);
  if (at < 0) return descriptor;
  const range = descriptor.slice(at + 1), inner = range.startsWith('npm:') ? range.indexOf('@', 5) : -1;
  return inner < 0 ? descriptor.slice(0, at) : range.slice(4, inner);
}
function yarnRows(source) {
  const rows = [];
  let name;
  for (const line of source.split('\n')) {
    if (/^\S/.test(line)) name = !line.startsWith('#') && line.endsWith(':') ? lockedName(line.slice(0, -1).split(',')[0].replaceAll('"', '')) : null;
    else {
      const version = name && /^ {2}version "?([^"\s]+)"?\s*$/.exec(line)?.[1];
      if (version) { rows.push([name, version, '—']); name = null; }
    }
  }
  return rows;
}
// Yarn 2 and later write YAML.
function berryRows(doc) {
  const rows = new Map();
  for (const [key, info] of Object.entries(doc)) {
    if (key === '__metadata' || !info?.version) continue;
    const resolution = info.resolution || key.split(', ')[0];
    // The project itself. A patched package is listed beside the package it is made from.
    if (resolution.endsWith('@workspace:.')) continue;
    const row = [lockedName(resolution), info.version, '—'];
    rows.set(row.join('\n'), row);
  }
  return [...rows.values()];
}
// pnpm names a package "/name/1.0.0" (version 5), "/name@1.0.0" (6) or "name@1.0.0" (9), with peers behind it.
function pnpmRows(documents) {
  const rows = new Map();
  for (const doc of documents) {
    for (const [key, info] of Object.entries(doc?.packages || {})) {
      const id = key.replace(/^\//, '').replace(/\((?<!\(.*?\().*$/, '');
      // pnpm 7 can write "5.4-inlineSpecifiers".
      const old = parseFloat(doc.lockfileVersion) < 6 ? /^((?:@[^/]+\/)?[^/@]+)\/([^/_]+)/.exec(id) : null;
      const at = id.indexOf('@', 1);
      const name = info?.name || old?.[1] || (at < 0 ? id : id.slice(0, at));
      const version = info?.version || old?.[2] || (at < 0 ? '—' : id.slice(at + 1));
      rows.set(name + '\n' + version, [name, version, '—']);
    }
  }
  return [...rows.values()];
}
function npmRows(doc) {
  if (doc.packages && typeof doc.packages === 'object') {
    const entries = Object.entries(doc.packages);
    const nameIn = path => path.replace(/^node_modules\//, '').split('/node_modules/').at(-1);
    // A "link" entry only points to a workspace folder, which has an entry of its own. npm leaves the name out of
    // that entry when the folder is called like the package, and then only the link has it.
    const linked = new Map(entries.filter(([, info]) => info?.link).map(([path, info]) => [info.resolved, nameIn(path)]));
    return entries.filter(([path, info]) => path !== '' && !info?.link)
      .map(([path, info]) => [info.name || linked.get(path) || nameIn(path), info.version || '—', info.license || '—']);
  }
  if (!doc.dependencies || typeof doc.dependencies !== 'object') throw new Error('Expected an npm package-lock JSON document.');
  // Version 1 nests the packages that only one other package uses.
  const walk = dependencies => Object.entries(dependencies).flatMap(([name, info]) => [[name, info.version || '—', info.license || '—'], ...walk(info.dependencies || {})]);
  return walk(doc.dependencies);
}
tools['lockfile-analyzer'] = tool('List the packages, versions and licenses in an npm, Yarn or pnpm lockfile.', [text('input', 'Lockfile excerpt', JSON.stringify({ name: 'app', lockfileVersion: 3, packages: { '': { name: 'app', version: '1.0.0' }, 'node_modules/lodash': { version: '4.17.21', license: 'MIT' }, 'node_modules/react': { version: '18.3.1', license: 'MIT' } } }, null, 2))], withRepeatedNote(async ({ input }) => {
  const source = input.replace(/\r\n?/g, '\n').trim();
  const byName = rows => rows.sort((a, b) => a[0].localeCompare(b[0]));
  const table = rows => ({ headers: ['Package', 'Version', 'License'], rows });
  if (!source.startsWith('{')) {
    const pnpm = /^lockfileVersion:/m.test(source);
    const classic = !pnpm && !/^__metadata:/m.test(source) && /^# yarn lockfile|^ {2}version "?[^":\s]+"?$/m.test(source);
    let rows = [];
    if (classic) rows = yarnRows(source);
    else if (pnpm || /^__metadata:|^ {2}version:/m.test(source)) {
      // Every value stays text, so that a version such as 1.10 keeps its last digit.
      const documents = (await readYAMLStream(source, { schema: 'failsafe', uniqueKeys: false })).map(document => { if (document.errors.length) throw document.errors[0]; return document.toJS(); });
      rows = pnpm ? pnpmRows(documents) : documents.flatMap(document => berryRows(document || {}));
    }
    if (!rows.length && !pnpm) throw new Error('No packages were found. Paste a package-lock.json, yarn.lock or pnpm-lock.yaml file.');
    return { stats: { Packages: rows.length, Format: pnpm ? 'pnpm lock' : 'Yarn lock' }, table: table(byName(rows)) };
  }
  const doc = JSON.parse(source);
  const rows = byName(npmRows(doc));
  const licenses = [...new Set(rows.map(row => row[2]))].filter(value => value !== '—');
  return { stats: { Packages: rows.length, Licenses: licenses.length, 'Lockfile version': doc.lockfileVersion ?? '—' }, table: table(rows), text: 'Licenses seen: ' + (licenses.join(', ') || 'none recorded'), files: [download('licenses.csv', 'Package,Version,License\n' + rows.map(row => row.map(cell => '"' + String(cell).replaceAll('"', '""') + '"').join(',')).join('\n') + '\n', 'text/csv')] };
}));
const commitType = /^(?:feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)[(!:]/;
// The branch and tag names that git shows in a terminal, such as "(HEAD -> main, tag: v1)".
const refNames = /^\((?:HEAD -> |tag: )?[^\s,()]+(?:, (?:HEAD -> |tag: )?[^\s,()]+)*\)\s+/;
// What "git log --graph" draws in front of a commit. "*-." starts a merge of three or more branches.
const graphDrawing = /^[|\\/_ ]*\*[*|\\/_ .-]*/;
// What a line of "git log --oneline" holds behind the drawing: a word that can be the hash, and the message.
function logLine(line) {
  const bare = line.replace(graphDrawing, '');
  const [start, hash] = /^([0-9a-f]{4,40})\s+/.exec(bare) || [];
  if (!hash) return { line };
  const rest = bare.slice(start.length);
  const names = refNames.exec(rest)?.[0] || '';
  const after = rest.slice(names.length);
  // git's own names or a commit type appear behind a hash, not behind a word of a message.
  return { line, hash, rest, after, sure: commitType.test(after) || /\bHEAD\b|tag: |origin\/| -> /.test(names) };
}
// The message of every commit line, without drawing, hash and names. "decade" and "e2ee" are also made of the letters
// a to f, so the lines are judged together: in a log, every one of them starts with a hash.
function commitSubjects(commitLines, drawn) {
  const commits = commitLines.map(logLine);
  const digit = hash => /\d/.test(hash), mixed = hash => digit(hash) && /[a-f]/.test(hash);
  // Lines of the graph, git's names, a commit type or a long hash show that it is a log. Without them it takes several
  // different words, one of them with both digits and letters.
  const log = commits.every(commit => commit.hash) && (drawn
    || commits.some(({ hash, sure }) => sure || hash.length >= 7 && digit(hash))
    || commits.length > 1 && new Set(commits.map(commit => commit.hash)).size === commits.length && commits.some(commit => mixed(commit.hash)));
  // git shortens the hashes of a log to one length, and makes one longer only where that would be ambiguous.
  const lengths = new Map();
  for (const { hash } of commits) if (hash) lengths.set(hash.length, (lengths.get(hash.length) || 0) + 1);
  const shortest = Math.min(...lengths.keys());
  const likeTheOthers = ({ hash }) => lengths.get(hash.length) > 1 || hash.length > shortest && mixed(hash);
  return commits.map(commit => {
    const { line, hash, rest, after, sure } = commit;
    if (!hash) return line;
    const known = sure || log && likeTheOthers(commit);
    if (hash.length < 7 && !known) return line;
    // Behind a long word without a digit, "(…)" may be part of the message.
    return known || digit(hash) ? after : rest;
  });
}
tools['changelog-generator'] = tool('Turn git log lines into a grouped Markdown changelog.', [text('input', 'git log --oneline output', '9f3a1b2 feat(auth): add passkey sign-in\n77aa10c fix(api): stop retry storm\n02bc991 docs: write README\n')], ({ input }) => {
  const groups = { Added: [], Changed: [], Deprecated: [], Removed: [], Fixed: [], Security: [], Other: [] };
  const all = lines(input).map(line => line.trim()).filter(Boolean);
  // Some lines of "git log --graph" are nothing but the drawing.
  const commitLines = all.filter(line => !/^[*_ ]*[|\\/][*|\\/_ ]*$/.test(line));
  const total = commitLines.length;
  for (const subject of commitSubjects(commitLines, total < all.length)) {
    const conventional = subject.match(/^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(?:\(([^)]+)\))?(!)?:\s*(?!\s)(.+)$/);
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
  const sections = Object.entries(groups).filter(([, entries]) => entries.length).map(([name, entries]) => `### ${name}\n\n` + entries.map(entry => '- ' + entry).join('\n'));
  const output = '## Unreleased\n\n' + sections.join('\n\n') + '\n';
  return { stats: { Commits: total, Sections: sections.length }, text: output, files: [download('CHANGELOG.md', output, 'text/markdown')] };
});

// Finds the lines of a hunk in the text, the way GNU patch does: `guess` is where its header and the hunks before it put
// it, and nothing before `from` can match. `at` is -1 when they stand nowhere, `places` tells for a hunk that is not where
// it was expected how many places fit. `lastLine` says that the hunk ends with the last line of the text.
function findHunk(source, old, { guess, from, atStart, atEnd, lastLine }) {
  if (!old.length) return { at: guess <= source.length ? guess : -1 };
  const last = source.length - old.length, fits = at => at >= from && at <= last && old.every((line, i) => source[at + i] === line);
  // Fewer unchanged lines on one side than on the other mean that the text begins or ends there.
  const edge = lastLine ? last : atStart ? 0 : atEnd ? last : guess, sure = [edge, guess].find(fits);
  if (sure === guess) return { at: guess };
  let at = -1, places = 0;
  for (let place = from; place <= last; place++) {
    if (!fits(place)) continue;
    places++;
    if (at < 0 || Math.abs(place - guess) <= Math.abs(at - guess)) at = place;
  }
  return { at: sure ?? at, places };
}
function applyUnifiedPatch(source, patch) {
  // The line break at the end is kept apart, so that it does not count as an empty line.
  const newline = source.endsWith('\n');
  const sourceLines = source ? source.slice(0, newline ? -1 : undefined).split('\n') : [];
  const patchLines = patch.split('\n');
  const fileHeader = at => patchLines[at].startsWith('--- ') && patchLines[at + 1]?.startsWith('+++ ');
  const out = [], additions = [], removals = [], moved = [];
  let cursor = 0, hunks = 0, files = 0, i = 0, ending = newline, offset = 0;
  while (i < patchLines.length) {
    if (fileHeader(i) && ++files > 1) throw new Error('This diff changes more than one file. Paste the part for one file.');
    const header = patchLines[i++].match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (!header) continue;
    hunks++;
    let oldLeft = Number(header[2] ?? 1), newLeft = Number(header[4] ?? 1);
    // A hunk that only adds lines names the line they go after, any other the first line it covers.
    const start = Number(header[1]) - (oldLeft ? 1 : 0);
    const changes = [];
    let last = '', oldOpen = false, newOpen = false;
    for (; i < patchLines.length && !patchLines[i].startsWith('@@ '); i++) {
      const line = patchLines[i];
      // "\ No newline at end of file" is about the line above it.
      if (line.startsWith('\\')) { oldOpen ||= last !== '+'; newOpen ||= last !== '-'; continue; }
      // What split() leaves behind the last line break is no line of the patch.
      if (line === '' && i === patchLines.length - 1) continue;
      // The counts in the header tell where the hunk ends, before the next file or a mail signature.
      if (oldLeft <= 0 && newLeft <= 0 && (line === '' || line === '-- ' || fileHeader(i) || !/^[ +-]/.test(line))) break;
      const marker = line[0] || ' ', content = line.slice(1);
      if (!' +-'.includes(marker)) throw new Error(`Line ${i + 1} of the patch starts with neither a space, "+" nor "-".`);
      last = marker;
      changes.push([marker, content]);
      if (marker !== '+') oldLeft--;
      if (marker !== '-') newLeft--;
    }
    const guess = start + offset, old = changes.filter(([marker]) => marker !== '+');
    if (guess < cursor) throw new Error('Hunks overlap or are out of order near line ' + (start + 1) + '.');
    const before = changes.findIndex(([marker]) => marker !== ' '), after = changes.length - 1 - changes.findLastIndex(([marker]) => marker !== ' ');
    const { at, places } = findHunk(sourceLines, old.map(([, content]) => content), { guess, from: cursor, atStart: before >= 0 && before < after && start <= 0, atEnd: before >= 0 && after < before, lastLine: oldOpen && !newline });
    if (at < 0) {
      if (guess >= sourceLines.length) throw new Error(`The patch starts a hunk at line ${start + 1}, but the text has ${sourceLines.length} ${sourceLines.length === 1 ? 'line' : 'lines'}${old.length ? ', and the lines of the hunk stand nowhere in it' : ''}.`);
      const wrong = old.findIndex(([, content], n) => sourceLines[guess + n] !== content), [marker, content] = old[wrong];
      throw new Error(`${marker === ' ' ? 'Context' : 'Removed line'} mismatch at line ${guess + wrong + 1}: expected "${content}", found "${sourceLines[guess + wrong] ?? ''}". The lines of hunk ${hunks} stand nowhere else in the text either.`);
    }
    if (at !== start) moved.push({ hunk: hunks, line: at + 1, by: at - start, places });
    offset = at - start;
    while (cursor < at) out.push(sourceLines[cursor++]);
    for (const [marker, content] of changes) {
      if (marker !== '+') cursor++;
      if (marker !== '-') out.push(content);
      if (marker === '+') additions.push(content);
      if (marker === '-') removals.push(content);
    }
    if (cursor === sourceLines.length) ending = newOpen ? false : oldOpen || !sourceLines.length ? true : newline;
  }
  if (!hunks) throw new Error('No @@ hunks were found. Paste a unified diff.');
  while (cursor < sourceLines.length) out.push(sourceLines[cursor++]);
  const notes = moved.slice(0, 5).map(({ hunk, line, by, places }) => `Hunk ${hunk} was applied at line ${line}, ${Math.abs(by)} ${Math.abs(by) === 1 ? 'line' : 'lines'} ${by > 0 ? 'below' : 'above'} the one that the patch names.${places > 1 ? ` Its lines stand in ${places} places, so check that this is the right one.` : ''}`);
  if (moved.length > 5) notes.push(`${moved.length - 5} more hunks were moved as well.`);
  return { text: out.join('\n') + (ending && out.length ? '\n' : ''), hunks, additions, removals, note: notes.join(' ') };
}
for (const [id, mode] of [['patch-applier', 'Apply'], ['patch-viewer', 'Preview']]) {
  tools[id] = tool(id === 'patch-applier' ? 'Apply a unified diff to the original text.' : 'Preview a unified diff as hunks, additions, and removals, or apply it.', [text('input', 'Original text', 'alpha\nbravo\ncharlie\n'), text('patch', 'Unified diff', '--- a/file.txt\n+++ b/file.txt\n@@ -1,3 +1,3 @@\n alpha\n-bravo\n+bravo two\n charlie\n'), choice('mode', 'Mode', ['Apply', 'Preview'], mode)], async ({ input, patch, mode: chosen }) => {
    await needQuote();
    const patchLines = patch.split('\n'), at = patchLines.findIndex(line => line.startsWith('+++ '));
    // "diff -u" writes the time of the file behind a tab. A patch that deletes a file has /dev/null as the new one,
    // so the name comes from the "---" line above. git quotes a name with letters outside ASCII and writes their
    // UTF-8 bytes as octal codes, such as \303\274.
    const paths = [patchLines[at], patchLines[at - 1]].map(line => /^(?:\+\+\+|---) ([^\t]*)/.exec(line || '')?.[1].trim().replace(/^"(.*)"$/, (_, quoted) => ansiText(quoted)));
    const outName = paths.find(path => path && path !== '/dev/null')?.split('/').pop() || 'patched.txt';
    const { text: patched, hunks, additions, removals, note } = applyUnifiedPatch(input, patch);
    const result = { ...note ? { note } : {}, stats: { Hunks: hunks, Added: additions.length, Removed: removals.length }, text: patched, files: [download(outName, patched, 'text/plain')] };
    if (chosen !== 'Preview') return result;
    return { ...result, table: { headers: ['Change', 'Line'], rows: [...additions.map(line => ['+', line]), ...removals.map(line => ['-', line])] } };
  });
}
tools['graphql-formatter'] = tool('Format or minify a GraphQL document.', [text('input', 'GraphQL', 'query GetUser($id:ID!){user(id:$id){id name email friends{name}}}'), choice('mode', 'Mode', ['Format', 'Minify'])], async ({ input, mode }) => {
  const { parse, Lexer, Source, TokenKind } = await import('graphql');
  try { parse(input); } catch (error) { throw new Error('GraphQL parse error: ' + error.message); }
  if (mode === 'Format') {
    // Printing the parsed tree would lose every comment, which Prettier keeps.
    const [prettier, plugin] = await Promise.all([import('prettier/standalone'), import('prettier/plugins/graphql')]);
    return prettier.format(input, { parser: 'graphql', plugins: [plugin] });
  }
  const lexer = new Lexer(new Source(input));
  let output = '', previous = '';
  for (let token = lexer.advance(); token.kind !== TokenKind.EOF; token = lexer.advance()) {
    const value = input.slice(token.start, token.end);
    // Names, numbers and strings that follow each other need a space, or they would be read as one.
    if (/[\w"]$/.test(previous) && /^[\w"$-]/.test(value)) output += ' ';
    output += previous = value;
  }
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
// Password formats that end in a fixed number of characters after the last "$": the beginning, the name, that number, how many
// "$" the value has, and a note. The formats of crypt(3) can have the part "rounds=5000$" before the salt.
const cryptFormats = [
  [/^\$1\$/, 'MD5 crypt', 22, 3, 'Password hashing of old Linux and BSD systems. Quick to guess today.'], [/^\$apr1\$/, 'Apache MD5 crypt (apr1)', 22, 3, 'Password hashing of htpasswd files. Quick to guess today.'],
  [/^\$5\$/, 'SHA-256 crypt', 43, 3, 'Password hashing of Linux systems.'], [/^\$6\$/, 'SHA-512 crypt', 86, 3, 'Password hashing of Linux systems.'],
  [/^\$y\$/, 'yescrypt', 43, 4, 'Password hashing of newer Linux systems.'], [/^\$gy\$/, 'GOST-yescrypt', 43, 4, 'Password hashing.'], [/^\$7\$/, 'scrypt', 43, 3, 'Password hashing.'],
];
function cryptFormat(value) {
  const format = cryptFormats.find(([start]) => start.test(value));
  if (!format) return null;
  const [, name, size, marks, note] = format, parts = value.replace(/^(\$[56]\$)rounds=\d+\$/, '$1').split('$'), hash = parts.at(-1);
  const wrong = parts.length - 1 < marks || hash.length < size ? 'Incomplete.' : parts.length - 1 > marks || hash.length > size ? 'Too long.' : '';
  return [name, wrong ? `${wrong} After the salt and a $, this format has ${size} characters.` : /^[./A-Za-z0-9]+$/.test(hash) ? note : 'Not valid. After the last $, this format has only letters, digits, . and /.'];
}
tools['hash-identifier'] = tool('Identify likely hash algorithms from hash strings.', [text('input', 'Hashes, one per line', '5d41402abc4b2a76b9719d911017c592\n$2b$12$abcdefghijklmnopqrstuutwZ1IOTtu3SsEBT5lI/LFncP31tIybm\n5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8\n550e8400-e29b-41d4-a716-446655440000')], ({ input }) => {
  const classify = value => {
    if (/^\$2[aby]\$\d{2}\$/.test(value)) return ['bcrypt', value.length < 60 ? 'Incomplete. A bcrypt value has 60 characters.'
      : value.length > 60 ? 'Too long. A bcrypt value has 60 characters.'
      : /^.{7}[./A-Za-z0-9]{53}$/.test(value) ? 'Password hashing.' : 'Not valid. After the last $, a bcrypt value has only letters, digits, . and /.'];
    if (/^\$argon2/.test(value)) return ['Argon2', 'Password hashing.'];
    if (value[0] === '$' && cryptFormat(value)) return cryptFormat(value);
    if (/^\*[0-9a-f]{40}$/i.test(value)) return ['MySQL password (mysql_native_password)', 'SHA-1 applied twice, without a salt. Quick to guess today.'];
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
tools['snowflake-decoder'] = tool('Find the creation time and worker fields in a Twitter/X or Discord snowflake ID.', [field('input', 'Snowflake ID', '1724551110456258602'), choice('layout', 'Layout', ['Twitter/X', 'Discord', 'Custom epoch']), number('epoch', 'Custom epoch ms (custom layout only)', 1288834974657, { min: 0 })], ({ input, layout, epoch }) => {
  let value;
  try { value = input.trim() ? BigInt(input.trim()) : -1n; } catch { value = -1n; }
  if (value < 0n) throw new Error('Enter a snowflake ID, which is a whole number such as 1724551110456258602.');
  if (value >> 64n) throw new Error('This number is too long. A snowflake ID has at most 64 bits, which is 18446744073709551615 at most.');
  if (layout === 'Discord') {
    const timestamp = Number(value >> 22n) + 1420070400000;
    return { stats: { Timestamp: new Date(timestamp).toISOString(), 'Worker ID': Number((value >> 17n) & 31n), 'Process ID': Number((value >> 12n) & 31n), Increment: Number(value & 4095n) } };
  }
  const base = layout === 'Twitter/X' ? 1288834974657 : Number(epoch);
  const timestamp = Number(value >> 22n) + base;
  if (Number.isNaN(+new Date(timestamp))) throw new Error('With this custom epoch the date lies too far away. Enter the epoch in milliseconds since 1970, such as 1288834974657.');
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
// The digits of a number in base 58 and back. Both work on halves of a long number, down to 8 digits. Digit by digit, the time
// would grow with the square of the length. `length` is 8, 16, 32 …
const powersOf58 = new Map(), powerOf58 = length => powersOf58.get(length) ?? powersOf58.set(length, length > 8 ? powerOf58(length / 2) ** 2n : 58n ** 8n).get(length);
function toBase58(value, length) {
  if (length > 8) return toBase58(value / powerOf58(length / 2), length / 2) + toBase58(value % powerOf58(length / 2), length / 2);
  let digits = '';
  for (let rest = Number(value); digits.length < 8; rest = Math.floor(rest / 58)) digits = base58Alphabet[rest % 58] + digits;
  return digits;
}
function fromBase58(text) {
  if (text.length <= 8) return BigInt([...text].reduce((sum, digit) => sum * 58 + base58Alphabet.indexOf(digit), 0));
  let half = 8;
  while (half * 2 < text.length) half *= 2;
  return fromBase58(text.slice(0, -half)) * powerOf58(half) + fromBase58(text.slice(-half));
}
function base58Encode(bytes) {
  // Only the zero bytes at the start are written as "1". The number below holds all others.
  let zeros = 0, length = 8;
  while (bytes[zeros] === 0) zeros++;
  while (length < bytes.length * 1.4) length *= 2; // A byte needs 1.37 digits.
  return '1'.repeat(zeros) + toBase58(BigInt('0x0' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')), length).replace(/^1+/, '');
}
function base58Decode(text) {
  for (const char of text) if (!base58Alphabet.includes(char)) throw new Error(`"${char}" is not in the Base58 alphabet.`);
  const zeros = text.match(/^1*/)[0].length, value = fromBase58(text), hex = value ? value.toString(16) : '', digits = hex.padStart(hex.length + hex.length % 2, '0');
  const bytes = new Uint8Array(zeros + digits.length / 2);
  for (let i = 0; i < digits.length; i += 2) bytes[zeros + i / 2] = parseInt(digits.slice(i, i + 2), 16);
  return bytes;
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
// A Bitcoin address: the first 5-bit value is the witness version and only the rest is the program (BIP 141, 173, 350).
const segwitPrefixes = ['bc', 'tb', 'bcrt'];
function segwitProgram([version, ...words], variant) {
  if (version === undefined || version > 16) throw new Error('This is not a Bitcoin address: the witness version after the "1" must be 0 to 16.');
  const program = Uint8Array.from(convertBits(words, 5, 8, false));
  if (program.length < 2 || program.length > 40) throw new Error(`This is not a Bitcoin address: the witness program has ${program.length} ${program.length === 1 ? 'byte' : 'bytes'} instead of 2 to 40.`);
  if (version === 0 && ![20, 32].includes(program.length)) throw new Error(`This is not a Bitcoin address: a version 0 program has 20 or 32 bytes, not ${program.length}.`);
  const needed = version === 0 ? 'Bech32' : 'Bech32m';
  if (variant !== needed) throw new Error(`This is not a Bitcoin address: version ${version} needs a ${needed} checksum, and this one is ${variant}.`);
  return { version, program };
}
tools['bech32-decoder'] = tool('Decode and verify a Bech32 or Bech32m string.', [text('input', 'Bech32 string', 'A12UEL5L')], ({ input }) => {
  const value = input.trim();
  const lower = value.toLowerCase();
  if (value !== lower && value !== value.toUpperCase()) throw new Error('Bech32 strings must be all lowercase or all uppercase.');
  const separator = lower.lastIndexOf('1');
  if (separator < 1 || separator + 7 > lower.length) throw new Error('The separator position is invalid.');
  const hrp = lower.slice(0, separator);
  if (/[^!-~]/.test(hrp)) throw new Error('The part before the "1" may only hold printable ASCII characters without spaces.');
  const data = [...lower.slice(separator + 1)].map(char => bech32Charset.indexOf(char));
  if (data.some(digit => digit < 0)) throw new Error('The data part contains a character outside the Bech32 charset.');
  const polymod = bech32Polymod([...hrp.split('').map(char => char.charCodeAt(0) >> 5), 0, ...hrp.split('').map(char => char.charCodeAt(0) & 31), ...data]);
  const variant = polymod === 1 ? 'Bech32' : polymod === 0x2bc830a3 ? 'Bech32m' : null;
  if (!variant) throw new Error('Checksum verification failed. This is not a valid Bech32 or Bech32m string.');
  const words = data.slice(0, -6);
  if (segwitPrefixes.includes(hrp)) {
    const { version, program } = segwitProgram(words, variant);
    const script = asHex([version && version + 0x50, program.length]) + asHex(program);
    return { stats: { HRP: hrp, Variant: variant, 'Witness version': version, 'Payload bytes': program.length, Hex: asHex(program) }, text: 'scriptPubKey: ' + script };
  }
  let bytes;
  try { bytes = Uint8Array.from(convertBits(words, 5, 8, false)); }
  catch {
    return { stats: { HRP: hrp, Variant: variant, 'Data characters': words.length }, text: '5-bit values: ' + words.join(' '), note: 'The checksum is correct, but the data is not a whole number of bytes, so it is shown as 5-bit values.' };
  }
  let text = '';
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = '(binary data)'; }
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
  const clean = input.replace(/\s/g, '').replace(/^<~/, '').replace(/~>$/, '');
  const bytes = [];
  let group = '';
  const take = () => {
    let value = 0;
    for (const char of group.padEnd(5, 'u')) value = value * 85 + (char.charCodeAt(0) - 33);
    if (value > 0xffffffff) throw new Error('ASCII85 group exceeds 32 bits.');
    bytes.push(...[24, 16, 8, 0].map(shift => (value >>> shift) & 255).slice(0, group.length - 1));
    group = '';
  };
  for (const char of clean) {
    // "z" is short for a group of five "!", which is four zero bytes.
    if (char === 'z' && !group) { bytes.push(0, 0, 0, 0); continue; }
    if (char === 'z') throw new Error('In ASCII85, "z" stands for a whole group and cannot be inside one.');
    if (char < '!' || char > 'u') throw new Error(`"${char}" is not an ASCII85 character.`);
    group += char;
    if (group.length === 5) take();
  }
  if (group.length === 1) throw new Error('ASCII85 data ends mid-group.');
  if (group) take();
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
// The four characters that separate the labels of a domain name (UTS 46).
const fullStops = /[.\u3002\uFF0E\uFF61]/;
function labelToAscii(label) {
  if (!label) return label;
  if (/^xn--/i.test(label)) return label.toLowerCase();
  let host = '';
  try { host = new URL(`https://${label}.localkit.invalid`).hostname; } catch { /* Reported below. */ }
  if (!host || host.includes('%')) throw new Error(`"${label}" cannot be part of a domain name.`);
  return host.slice(0, -'.localkit.invalid'.length);
}
function convertDomain(domain, convert) {
  const labels = domain.split(fullStops);
  // These characters end a host name in an address, so converting around them would lose a part of the text.
  if (labels.some(label => /[/:@?#\\%]/.test(label))) throw new Error(domain.includes('@') && !domain.includes('/') ? `"${domain}" is an email address. Enter only the domain, the part after @.` : `"${domain}" is more than a domain name. Enter only the domain, such as münchen.de.`);
  return labels.map(convert).join('.');
}
// The host name of a full address such as https://münchen.de:8080/path.
function addressHost(word) {
  const authority = /^[a-z][a-z\d+.-]*:\/\/([^/?#\\]*)/i.exec(word)?.[1];
  if (authority === undefined) return null;
  const host = authority.slice(authority.lastIndexOf('@') + 1).replace(/:\d*$/, '');
  if (!host || host.startsWith('[')) throw new Error(`The address "${word}" names no domain.`);
  try { return decodeURIComponent(host); } catch { return host; }
}
tools['punycode-converter'] = tool('Convert internationalized domains to and from Punycode (IDNA).', [choice('mode', 'Direction', ['Unicode to Punycode', 'Punycode to Unicode']), text('input', 'Domain', 'münchen.de')], ({ mode, input }) => {
  const convert = mode.startsWith('Unicode') ? labelToAscii : label => /^xn--/i.test(label) ? punycodeDecodeLabel(label) : label;
  let fromAddress = false;
  const output = input.trim().split(/\s+/).filter(Boolean).map(word => {
    const host = addressHost(word);
    fromAddress ||= host !== null;
    return convertDomain(host ?? word, convert);
  });
  const result = { text: output.join('\n'), stats: { Domains: output.length } };
  return fromAddress ? { ...result, note: 'Only the domain name of each full address was converted.' } : result;
});
tools['confusables-checker'] = tool('Find look-alike characters and mixed-script words that enable spoofing.', [text('input', 'Text to inspect', 'Visit pаypal.example and paypal.example today.')], async ({ input }) => {
  const [{ findLookAlikes, mixedScripts, scriptOf }, { tools: { 'invisible-char-inspector': inspector } }] = await Promise.all([import('../shared/look-alikes.js'), import('./text.js')]);
  // Joiners that an emoji or a word needs are no finding.
  const hidden = (inspector.run({ input }).table?.rows ?? []).filter(([, , , kind]) => kind !== 'Joiner, kept'), places = new Set(hidden.map(([at]) => at));
  const visible = [...input].filter((_, at) => !places.has(at)).join('');
  const { found } = findLookAlikes(input), { plain } = findLookAlikes(visible);
  const rows = [
    ...found.map(({ at, char, like }) => [at, char, 'U+' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'), scriptOf(char), `Looks like "${like}"`]),
    ...hidden.map(([at, point, name]) => [at, '(invisible)', point, '—', 'Invisible: ' + name]),
  ].sort((a, b) => a[0] - b[0]);
  const mixed = [];
  for (const [word] of visible.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
    const scripts = mixedScripts(word);
    if (scripts.length) mixed.push(`- ${word} (${scripts.join(', ')})`);
  }
  return {
    stats: { 'Confusable characters': found.length, 'Invisible characters': hidden.length, 'Mixed-script words': mixed.length },
    table: rows.length ? { headers: ['Position', 'Character', 'Code point', 'Script', 'Risk'], rows } : undefined,
    text: (mixed.length ? 'Mixed-script words:\n' + mixed.join('\n') + '\n\n' : '') + 'Skeleton (look-alikes folded to Latin):\n' + plain.normalize('NFKC'),
  };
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
// Escapes and strings are kept, so that "/*" inside them is not taken for a comment.
const withoutComments = css => css.replace(/(\\[^]|"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*')|\/\*[^]*?(?:\*\/|$)/g, (all, kept) => kept || '');
// The specificity of the most specific selector in a list.
const mostSpecific = list => splitTopLevel(list).map(part => specificityOf(part)).sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0] || [0, 0, 0];
function specificityOf(selector) {
  const totals = [0, 0, 0];
  const add = list => mostSpecific(list).forEach((count, i) => { totals[i] += count; });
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
        if (!element && ['not', 'is', 'matches', 'has', 'global', 'local'].includes(name)) add(args);
        else if (element || pseudoElements.has(name)) {
          totals[2]++;
          if (name === 'slotted') add(args);
        } else if (name !== 'where') {
          // These count as a class of their own, and their argument counts as well.
          totals[1]++;
          if (['host', 'host-context'].includes(name)) add(args);
          const of = ['nth-child', 'nth-last-child'].includes(name) && /\sof\b([^]*)$/i.exec(args)?.[1];
          if (of) add(of);
        }
        i = close;
      } else if (element || pseudoElements.has(name)) totals[2]++;
      else totals[1]++;
    }
    else if (char === '*') i++;
    else if (/[A-Za-z_-]/.test(char) || char.codePointAt(0) >= 128 || char === '\\') {
      i = readIdent(i);
      // In "svg|a" the name before the bar is a namespace, which does not count.
      if (!(selector[i] === '|' && selector[i + 1] !== '|')) totals[2]++;
    }
    else i++;
  }
  return totals;
}
tools['css-specificity'] = tool('Calculate CSS selector specificity (a, b, c) for each selector.', [text('input', 'CSS selectors, one per line or a comma list', '#nav .item:hover > a[href^="/"]\nul li.active::before')], ({ input }) => {
  const selectors = withoutComments(input).split('\n').flatMap(line => splitTopLevel(line)).map(value => value.trim()).filter(Boolean);
  if (!selectors.length) throw new Error('Enter at least one selector.');
  const rows = selectors.map(selector => {
    const [a, b, c] = specificityOf(selector);
    return [selector, a, b, c, `${a}-${b}-${c}`];
  });
  const winner = rows.reduce((best, row) => (row[1] - best[1] || row[2] - best[2] || row[3] - best[3]) > 0 ? row : best, rows[0]);
  return { stats: { Selectors: rows.length, Highest: winner[0] }, table: { headers: ['Selector', 'IDs (a)', 'Classes (b)', 'Elements (c)', 'Specificity'], rows }, note: ':where() contributes nothing. :not(), :is(), and :has() take the most specific argument. :nth-child(… of …), :host() and ::slotted() add it to their own.' };
});
tools['tailwind-sorter'] = tool('Sort Tailwind classes into the conventional order and flag conflicts.', [text('input', 'Class list', 'mt-4 p-2 hover:bg-red-500 text-white flex p-4 items-center mt-2')], async ({ input }) => {
  const tokens = input.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) throw new Error('Enter a class list.');
  const { sortTailwind } = await import('../shared/tailwind.js');
  // "md:hover:p-4" as its variants and utility. A colon inside brackets belongs to an arbitrary value.
  const { sorted, unknown, conflicts } = sortTailwind(tokens, token => splitTopLevel(token, ':'));
  const note = [!conflicts.length && 'No conflicting utilities found.', unknown.length && `Not known as Tailwind classes, so they come first: ${unknown.slice(0, 10).join(', ')}${unknown.length > 10 ? ` and ${unknown.length - 10} more` : ''}.`].filter(Boolean).join(' ');
  return { stats: { Classes: tokens.length, Conflicts: conflicts.length }, text: sorted.join(' '), table: conflicts.length ? { headers: ['Utility family', 'Conflicting classes'], rows: conflicts } : undefined, note: note || undefined };
});
tools['package-json-editor'] = tool('List the dependencies and scripts of a package.json file, or format the file.', [text('input', 'package.json', JSON.stringify({ name: 'app', version: '1.0.0', type: 'module', scripts: { dev: 'vite', test: 'node --test' }, dependencies: { react: '^18.3.1' }, devDependencies: { vite: '^5.0.0' } }, null, 2)), choice('mode', 'Mode', ['Inspect', 'Format'])], withRepeatedNote(({ input, mode }) => {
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
}));
tools['prettier-config-builder'] = tool('Create a .prettierrc configuration from options such as print width, quotes and tabs.', [number('printWidth', 'Print width', 100, { min: 40, max: 1000 }), number('tabWidth', 'Tab width', 2, { min: 1, max: 16 }), toggle('useTabs', 'Use tabs', false), toggle('semi', 'Semicolons', true), toggle('singleQuote', 'Single quotes', false), choice('trailingComma', 'Trailing commas', ['all', 'es5', 'none']), toggle('bracketSpacing', 'Space inside brackets', true), choice('arrowParens', 'Arrow parens', ['always', 'avoid'])], values => {
  const config = { printWidth: values.printWidth, tabWidth: values.tabWidth, useTabs: values.useTabs, semi: values.semi, singleQuote: values.singleQuote, trailingComma: values.trailingComma, bracketSpacing: values.bracketSpacing, arrowParens: values.arrowParens };
  const json = JSON.stringify(config, null, 2) + '\n';
  const js = 'export default ' + JSON.stringify(config, null, 2) + ';\n';
  return { text: json, files: [download('.prettierrc.json', json, 'application/json'), download('prettier.config.js', js, 'text/javascript')] };
});
tools['editorconfig-generator'] = tool('Create an .editorconfig file with indentation, line endings and charset for a project.', [choice('charset', 'Charset', ['utf-8', 'utf-8-bom', 'latin1']), choice('indentStyle', 'Indent style', ['space', 'tab']), number('indentSize', 'Indent size', 2, { min: 1, max: 16 }), choice('endOfLine', 'End of line', ['lf', 'crlf', 'cr']), toggle('finalNewline', 'Final newline', true), toggle('trim', 'Trim trailing whitespace', true), field('maxLine', 'Max line length (a number, off, or blank to leave it out)', '')], ({ charset, indentStyle, indentSize, endOfLine, finalNewline, trim, maxLine }) => {
  const longest = String(maxLine ?? '').trim().toLowerCase();
  if (longest && longest !== 'off' && !/^[1-9]\d*$/.test(longest)) throw new Error('The maximum line length must be a whole number such as 100, or the word off. Leave it empty to say nothing about it.');
  const out = `# EditorConfig is awesome: https://EditorConfig.org\n\nroot = true\n\n[*]\ncharset = ${charset}\nend_of_line = ${endOfLine}\nindent_style = ${indentStyle}\n${indentStyle === 'space' ? 'indent_size = ' + indentSize + '\n' : ''}insert_final_newline = ${finalNewline}\ntrim_trailing_whitespace = ${trim}\n${longest ? 'max_line_length = ' + longest + '\n' : ''}`;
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
// What a group starts with. A label is a text, or null for a group that captures.
const regexGroups = [
  [/^\(\?:/, 'Non-capturing group'], [/^\(\?=/, 'Positive lookahead'], [/^\(\?!/, 'Negative lookahead'], [/^\(\?<=/, 'Positive lookbehind'], [/^\(\?<!/, 'Negative lookbehind'],
  [/^\(\?P?<([^<>=!()]*)>/, null], [/^\(\?>/, 'Atomic group (not supported by JavaScript)'], [/^\(\?#[^)]*\)?/, 'Comment (not supported by JavaScript)'],
  [/^\(\?[a-z]*(?:-[a-z]*)?:/, 'Non-capturing group with its own flags'], [/^\(\?[a-z-]+\)/, 'Flags for the rest of the pattern (not supported by JavaScript)'],
  [/^\(\?/, 'Group with a prefix that is not known'], [/^\(/, null],
];
const regexEscapes = { d: 'digit [0-9]', D: 'non-digit', w: 'word character [A-Za-z0-9_]', W: 'non-word character', s: 'whitespace', S: 'non-whitespace', b: 'word boundary', B: 'non-word boundary', n: 'newline', t: 'tab', r: 'carriage return', f: 'form feed', v: 'vertical tab', 0: 'the NUL character' };
// What a flag behind /…/ does in JavaScript.
const regexFlags = { d: 'Note where each group begins and ends', g: 'Find every match, not only the first one', i: 'Upper and lower case count as the same', m: '^ and $ also match at the start and end of every line', s: '. also matches a line break', u: 'Read the text as whole Unicode characters', v: 'Read the text as whole Unicode characters, with extended character classes', y: 'Match only where the last match ended' };
// An expression as it stands in JavaScript code, such as /ab+/gi. A slash inside of it has a backslash or stands in brackets.
function regexLiteral(input) {
  const match = /^\/((?!\*)(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+)\/([a-z]*)$/i.exec(input.trim());
  if (!match) return { pattern: input, flags: '' };
  const [, pattern, flags] = match, unknown = [...new Set(flags)].filter(flag => !regexFlags[flag]);
  if (unknown.length) return { pattern: input, flags: '', note: ` The slashes are read as text, because ${unknown.join(', ')} ${unknown.length > 1 ? 'are no flags' : 'is no flag'} of JavaScript. Leave them out if they only enclose the expression.` };
  return { pattern, flags, note: ` The slashes around the expression${flags ? ' and the flags after it' : ''} are not part of the pattern. To look for the slashes themselves, write \\/ for each.` };
}
const wholeOnly = ' (needs the u or v flag)';
function regexEscape(rest) {
  let match;
  if ((match = /^\\k<([^>]*)>/.exec(rest))) return [match[0], `Backreference to the group named ${match[1]}`];
  if ((match = /^\\([1-9]\d*)/.exec(rest))) return [match[0], `Backreference to group ${match[1]}`];
  if ((match = /^\\([pP])\{([^}]*)\}/.exec(rest))) return [match[0], `${match[1] === 'p' ? 'A' : 'Any character but a'} character with the Unicode property ${match[2]}${wholeOnly}`];
  if ((match = /^\\(?:u\{([\da-fA-F]+)\}|u([\da-fA-F]{4})|x([\da-fA-F]{2}))/.exec(rest))) return [match[0], 'The character U+' + (match[1] || match[2] || match[3]).toUpperCase().padStart(4, '0') + (match[1] ? wholeOnly : '')];
  if ((match = /^\\c([A-Za-z])/.exec(rest))) return [match[0], `The control character Ctrl+${match[1].toUpperCase()}`];
  const next = [...rest.slice(1, 3)][0] || '';
  return ['\\' + next, regexEscapes[next] || `Literal "${next}"`];
}
// Without these flags, JavaScript reads such a character as two halves. A quantifier then repeats only the second one, and
// a class matches a half. \p{L} and \u{61} are then the letters p{L} and u{61}.
const emoji = /[\u{10000}-\u{10ffff}]/u, wholeEscape = /(?<!\\)(?:\\\\)*\\(?:[pP]\{(?<!(?<!\\)(?:\\\\)*\\[pP]\{[^}]*?\{)[^}]*\}|u\{[\da-fA-F]+\})/;
tools['regex-explainer'] = tool('Explain a regular expression token by token in plain words.', [text('input', 'Regular expression', '^(\\w+)@([\\w.]+)\\.(com|org)$')], ({ input }) => {
  const { pattern, flags, note = '' } = regexLiteral(input);
  const rows = [], whole = /[uv]/.test(flags);
  let groups = 0, alternations = 0, quantifiers = 0;
  for (let i = 0; i < pattern.length;) {
    const rest = pattern.slice(i), char = String.fromCodePoint(rest.codePointAt(0));
    let token = char, meaning = `Literal "${char}"`, match;
    if (char === '\\') [token, meaning] = regexEscape(rest);
    else if (char === '[') {
      let end = rest[1] === '^' ? 2 : 1;
      while (end < rest.length && rest[end] !== ']') end += rest[end] === '\\' ? 2 : 1;
      token = rest.slice(0, end + 1);
      meaning = 'Character class ' + rest.slice(1, end) + (emoji.test(token) || wholeEscape.test(token) ? wholeOnly : '');
    } else if (char === '(') {
      const [prefix, label] = regexGroups.find(([start]) => start.test(rest));
      match = prefix.exec(rest);
      token = match[0];
      meaning = label ?? (match[1] === undefined ? `Capturing group ${++groups}` : `Named group ${match[1]}, capturing group ${++groups}`);
    } else if ((match = /^(?:([*+?])|\{(\d+)(,(\d*))?\})(\??)/.exec(rest))) {
      const [all, sign, from, comma, to, lazy] = match;
      token = all;
      meaning = (sign ? { '*': 'Zero or more of the previous token', '+': 'One or more of the previous token', '?': 'Zero or one of the previous token (optional)' }[sign]
        : comma === undefined ? `Exactly ${from} of the previous token` : `Between ${from} and ${to || 'unbounded'} of the previous token`) + (lazy ? ', as few as possible (lazy)' : '');
      quantifiers++;
    } else if (char === '|') { meaning = 'Alternation: match the left or right side'; alternations++; }
    else if (char === '^') meaning = flags.includes('m') ? 'Start of string or of any line' : 'Start of string (or line in multiline mode)';
    else if (char === '$') meaning = flags.includes('m') ? 'End of string or of any line' : 'End of string (or line in multiline mode)';
    else if (char === '.') meaning = flags.includes('s') ? 'Any character, also a newline' : 'Any character except newline';
    else if (char === ')') meaning = 'End of group';
    else if (emoji.test(char) && /^(?:[*+?]|\{\d+(?:,\d*)?\})/.test(rest.slice(char.length))) meaning += wholeOnly;
    rows.push([token, whole ? meaning.replace(wholeOnly, '') : meaning]);
    i += token.length;
  }
  for (const flag of flags) rows.push([`Flag ${flag}`, regexFlags[flag]]);
  let invalid = '';
  try { new RegExp(pattern, flags); } catch (error) { invalid = ` JavaScript does not accept this pattern: ${error.message}.`; }
  return { stats: { Groups: groups, Alternations: alternations, Quantifiers: quantifiers }, table: { headers: ['Token', 'Meaning'], rows }, note: 'This explains the most common tokens. Full parsing (prohibited backreferences, nested class set operations) is out of scope.' + note + invalid };
});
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
const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function cronToSystemd(input) {
  const { minute, hour, day, month, weekday } = cronSchedule(input);
  const list = (field, count) => field.values.length === count ? '*' : field.values.join(',');
  const time = `${list(hour, 24)}:${list(minute, 60)}`, months = list(month, 12), days = list(day, 31);
  const names = weekday.values.length === 7 ? '' : weekday.values.map(value => weekdayNames[value]).join(',') + ' ';
  const notes = ['Names, ranges and steps are expanded into lists. Cron 0 and 7 are both Sunday.'];
  // Cron runs on either day when neither day field starts with *. systemd needs both in one line, so there are two.
  if (!day.any && !weekday.any) {
    if (days === '*' || !names) return { text: `*-${months}-* ${time}`, note: notes[0] };
    notes.unshift('Cron runs the job when either the day of the month or the weekday matches, so there are two OnCalendar= lines. Put both into the [Timer] section.');
    return { text: `OnCalendar=*-${months}-${days} ${time}\nOnCalendar=${names}*-${months}-* ${time}`, note: notes.join(' ') };
  }
  return { text: `${names}*-${months}-${days} ${time}`, note: notes[0] };
}
// The forms of systemd.time(7) that have a meaning in cron. Everything else is refused with the reason.
const calendarShorthands = { minutely: '*-*-* *:*', hourly: '*-*-* *:00', daily: '*-*-* 00:00', weekly: 'Mon *-*-* 00:00', monthly: '*-*-01 00:00', quarterly: '*-01,04,07,10-01 00:00', semiannually: '*-01,07-01 00:00', yearly: '*-01-01 00:00', annually: '*-01-01 00:00' };
const calendarDays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
// Weekdays as cron numbers. systemd counts a range from Monday to Sunday.
function calendarWeekdays(spec) {
  const values = new Set();
  for (const item of spec.split(',')) {
    const ends = item.toLowerCase().split(/\.\.|-/).map(name => calendarDays.findIndex(day => day === name || day.slice(0, 3) === name));
    if (ends.length > 2 || ends.includes(-1) || ends.at(-1) < ends[0]) throw new Error(`"${item}" is not a weekday or a range of weekdays. Write Mon, Mon,Fri or Mon..Fri. A range runs from Monday towards Sunday.`);
    for (let day = ends[0]; day <= ends.at(-1); day++) values.add((day + 1) % 7);
  }
  return [...values].sort((a, b) => a - b);
}
// One part of a date or time: values, ranges such as 1..5, lists, and repetitions such as 0/15.
function calendarValues(spec, name, min, max) {
  const fail = why => new Error(`The ${name} "${spec}" cannot be read: ${why}.`);
  const values = new Set();
  for (const item of spec.split(',')) {
    const match = /^(?:(\*)|(\d+)(?:\.\.(\d+))?(?:\/(\d+))?)$/.exec(item);
    if (!match) throw fail(/^\*\/\d+$/.test(item) ? `systemd writes "every ${item.slice(2)}" as ${min}/${item.slice(2)}` : `write numbers, ranges such as ${min}..${min + 5} or steps such as ${min}/5`);
    const [, any, from, to, step = '1'] = match;
    const first = any ? min : Number(from), last = any || (to === undefined && match[4] !== undefined) ? max : Number(to ?? from);
    if (first < min || first > max || last > max) throw fail(`values go from ${min} to ${max}`);
    if (last < first) throw fail(`the range ${from}..${to} runs backwards`);
    if (!Number(step)) throw fail('the step must be above 0');
    for (let value = first; value <= last; value += Number(step)) values.add(value);
  }
  return [...values].sort((a, b) => a - b);
}
function readOnCalendar(line) {
  let value = line.trim().replace(/^OnCalendar\s*=\s*/i, '');
  const [first, ...after] = value.split(/\s+/), short = calendarShorthands[first.toLowerCase()];
  if (short) value = [short, ...after].join(' ');
  const parts = value.split(/\s+/);
  const weekdayPart = /^[a-z]/i.test(parts[0]) ? parts.shift() : '';
  const datePart = parts[0] && !parts[0].includes(':') && /[-~]/.test(parts[0]) ? parts.shift() : '*-*-*';
  const timePart = parts[0]?.includes(':') ? parts.shift() : '00:00';
  if (parts.length) {
    if (/^[a-z]/i.test(parts[0])) throw new Error(`A crontab line cannot name a time zone such as ${parts[0]}. Translate the value without it, and set the time zone for cron, for example with CRON_TZ=${parts[0]} where your cron supports it.`);
    throw new Error(`"${line.trim()}" is not an OnCalendar value. Try daily, weekly, monthly or "Mon *-*-* 02:30".`);
  }
  if (datePart.includes('~')) throw new Error('Cron cannot count days from the end of the month, so "~" cannot be expressed.');
  const date = datePart.split('-'), time = timePart.split(':');
  if (date.length < 2 || date.length > 3 || time.length > 3) throw new Error(`"${line.trim()}" is not an OnCalendar value. Write the date as *-*-* and the time as 02:30.`);
  if (date.length === 3 && date.shift() !== '*') throw new Error(`Cron has no year field, so the year in "${datePart}" cannot be expressed. Write * for the year.`);
  const [hours, minutes, seconds = '00'] = time;
  if (!/^0{1,2}(\.0*)?$/.test(seconds)) throw new Error(`Cron starts jobs at second 0 only, so the seconds "${seconds}" cannot be expressed. Leave them out or write :00.`);
  const job = {
    weekday: weekdayPart ? calendarWeekdays(weekdayPart) : [0, 1, 2, 3, 4, 5, 6],
    month: calendarValues(date[0], 'month', 1, 12), day: calendarValues(date[1], 'day', 1, 31),
    hour: calendarValues(hours, 'hour', 0, 23), minute: calendarValues(minutes, 'minute', 0, 59),
  };
  if (job.weekday.length < 7 && job.day.length < 31) throw new Error('systemd runs this only on days that match both the weekday and the day of the month. Cron runs a job when either of them matches, so it cannot express this. Run it on the weekday and check the date inside the command.');
  return job;
}
// A cron field for a sorted list of values. "*/n" counts as * when cron combines the two day fields, so star: false avoids it.
function cronList(values, min, max, star = true) {
  if (values.length === max - min + 1) return '*';
  const step = values[1] - values[0];
  if (values.length > 2 && step > 1 && values.every((value, i) => value === values[0] + i * step))
    return star && values[0] === min && values.at(-1) + step > max ? '*/' + step : `${values[0]}-${values.at(-1)}/${step}`;
  const runs = [];
  for (const value of values) { if (runs.at(-1)?.at(-1) === value - 1) runs.at(-1).push(value); else runs.push([value]); }
  return runs.map(run => run.length > 2 ? `${run[0]}-${run.at(-1)}` : run.join(',')).join(',');
}
function systemdToCron(input) {
  const given = lines(input).filter(line => line.trim() && !line.trim().startsWith('#'));
  if (!given.length) throw new Error('Enter an OnCalendar value, such as "Mon *-*-* 02:30".');
  // Lines for the same months and times become one crontab line, so that the command does not start twice.
  const jobs = new Map();
  for (const job of given.map(readOnCalendar)) {
    const time = [cronList(job.minute, 0, 59), cronList(job.hour, 0, 23)].join(' '), month = cronList(job.month, 1, 12);
    const key = time + ' ' + month;
    if (!jobs.has(key)) jobs.set(key, { time, month, every: false, days: new Set(), weekdays: new Set() });
    const merged = jobs.get(key);
    if (job.day.length < 31) job.day.forEach(value => merged.days.add(value));
    else if (job.weekday.length < 7) job.weekday.forEach(value => merged.weekdays.add(value));
    else merged.every = true;
  }
  const sorted = set => [...set].sort((a, b) => a - b);
  const cron = [...jobs.values()].map(({ time, month, every, days, weekdays }) => {
    const all = every || days.size === 31 || weekdays.size === 7;
    const day = all || !days.size ? '*' : cronList(sorted(days), 1, 31, !weekdays.size);
    const weekday = all || !weekdays.size ? '*' : cronList(sorted(weekdays), 0, 6, false);
    return `${time} ${day} ${month} ${weekday}`;
  });
  return { text: cron.join('\n'), note: 'Cron starts jobs at second 0, in the time zone of the cron service.' + (cron.length > 1 ? ' Where two of these lines name the same minute, cron starts the command for each, and systemd only once.' : '') };
}
tools['cron-systemd-translator'] = tool('Translate between cron expressions and systemd OnCalendar values.', [choice('mode', 'Direction', ['Cron to systemd', 'Systemd to cron']), text('input', 'Expression', '30 3 * * 1')], async ({ mode, input }) => { await needReaders(); return mode === 'Cron to systemd' ? cronToSystemd(input) : systemdToCron(input); });
// The rules of "git check-ref-format --branch".
const branchName = /^(?!-|HEAD$|@$)(?!.*(?:\.\.|@\{|\.lock(?:\/|$)))[^/.\x00-\x20\x7f~^:?*[\\][^/\x00-\x20\x7f~^:?*[\\]*(?:\/[^/.\x00-\x20\x7f~^:?*[\\][^/\x00-\x20\x7f~^:?*[\\]*)*(?<!\.)$/;
// No branch name has spaces. A starting point may follow the name of a new branch, and otherwise there is one name.
function branchNote(operation, given) {
  if (!['Create branch', 'Switch branch', 'Worktree add'].includes(operation)) return;
  // The word behind --conflict or --reason is no name.
  const plain = given.filter((word, i) => !word.startsWith('-') && !/^--(?:con|rea)[a-z]*$/.test(given[i - 1]));
  const creates = operation === 'Create branch' || given.some(word => /^-[a-z]*[cb]|^--(?:cr|force-)/i.test(word)), most = creates ? 2 : 1;
  const hyphens = text => text.trim().replace(/\s+/g, '-'), joined = hyphens(plain.join(' ')), spaced = plain.find(word => /\s/.test(word));
  if (spaced || plain.length > most) {
    // Quotes show where the name ends. Without them, all words may belong to it.
    const [name, start] = !spaced || plain.length > 2 ? [joined] : creates ? plain.map(hyphens) : [hyphens(spaced)];
    throw new Error(`A branch name cannot have spaces.${branchName.test(name) ? ` Write ${start ? name + ' ' + start : name} instead.` : ''}${creates ? ' Only a starting point may follow the name, as in feat/x origin/main.' : ''}`);
  }
  if (operation === 'Create branch' && given.length === 2 && plain.length === 2 && !plain[1].includes('/') && branchName.test(joined)) return `This creates the branch ${plain[0]} from ${plain[1]}. For one branch name without spaces, write ${joined}.`;
}
tools['git-command-builder'] = tool('Build a git command to branch, commit, push, pull, stash, show the log or add a worktree.', [choice('operation', 'Operation', ['Create branch', 'Switch branch', 'Commit', 'Push', 'Pull', 'Log', 'Stash push', 'Worktree add']), field('branch', 'Branch', 'feat/new-thing'), field('message', 'Commit message (for Commit and Stash)', 'Add the thing'), field('remote', 'Remote', 'origin'), field('path', 'Path (for Worktree)', '../new-thing'), toggle('all', 'Include all changes (-a) / force (-f)', false)], async ({ operation, branch, message, remote, path, all }) => {
  await needQuote();
  const name = unquoted(branch.trim()), needs = { 'Create branch': name, 'Switch branch': name, 'Worktree add': path.trim() }[operation];
  if (['Push', 'Pull'].includes(operation) && name && !unquoted(remote.trim())) throw new Error('Enter a remote, such as origin, or leave the branch empty too.');
  if (needs === '') throw new Error(operation === 'Worktree add' ? 'Enter a path for the worktree.' : 'Enter a branch name.');
  const split = value => (value.match(/(?:"[^"]*"|'[^']*')(?!\S)|\S+/g) || []).map(unquoted);
  const note = branchNote(operation, split(branch).filter(Boolean));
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
  if (operation === 'Commit' && !message.trim()) throw new Error('Enter a commit message. Git records no commit without one.');
  const command = commands[operation];
  return { text: command, ...(note && { note }), files: [download('git-command.sh', command + '\n', 'text/plain')] };
});
