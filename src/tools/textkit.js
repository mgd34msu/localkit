import { text, field, files, number, choice, toggle, tool, download, lines, utf8, fromBase64, usedWith } from './schema.js';
import { characters, UNSPACED } from '../shared/words.js';
import { decodeText, encodingNote } from '../shared/decode.js';

// These parts load with the first run that uses them, because every page loads this file.
let typed;
const needQuote = async () => { ({ typed } = await import('../shared/quote.js')); };
let composeFile, readDockerRun;
const needDocker = async () => { ({ composeFile, readDockerRun } = await import('../shared/docker.js')); };

export const tools = {};

// --- List converter ---
const DELIMS = { Comma: /,/g, Newline: /\n/g, Semicolon: /;/g, Pipe: /\|/g, Space: /\s+/g, Tab: /\t/g };
const DELIM_OUT = { Comma: ', ', Newline: '\n', Semicolon: '; ', Pipe: ' | ', Space: ' ', Tab: '\t', 'JSON array': null };
tools['list-converter'] = tool('Convert lists between delimiters, with optional sort, dedupe, and cleanup.', [
  text('input', 'List', 'banana, apple, cherry, apple'), choice('from', 'Split on', ['Comma', 'Newline', 'Semicolon', 'Pipe', 'Space', 'Tab']),
  choice('to', 'Join with', ['Newline', 'Comma', 'Semicolon', 'Pipe', 'Space', 'Tab', 'JSON array']),
  toggle('sort', 'Sort A-Z', false), toggle('dedupe', 'Remove duplicates', false), toggle('trim', 'Trim items and drop empties', true),
], ({ input, from, to, sort, dedupe, trim }) => {
  let items = input.split(DELIMS[from]);
  if (trim) items = items.map(x => x.trim()).filter(x => x !== '');
  if (dedupe) items = [...new Set(items)];
  if (sort) items = [...items].sort((a, b) => a.localeCompare(b));
  const out = to === 'JSON array' ? JSON.stringify(items, null, 2) : items.join(DELIM_OUT[to]);
  return { text: out, stats: { Items: items.length } };
});

// --- List compare ---
tools['list-compare'] = tool('Compare two lists: what is common, only in the first, or only in the second.', [
  text('first', 'First list (one item per line)', 'apples\nbread\nmilk'), text('second', 'Second list (one per line)', 'bread\ncheese\nmilk'),
], ({ first, second }) => {
  const parse = s => lines(s).map(x => x.trim()).filter(Boolean);
  const a = parse(first), b = parse(second);
  const setB = new Set(b), setA = new Set(a);
  const common = [...setA].filter(x => setB.has(x));
  const onlyA = [...setA].filter(x => !setB.has(x));
  const onlyB = [...setB].filter(x => !setA.has(x));
  const section = (title, items) => `${title} (${items.length}):\n${items.length ? items.join('\n') : '—'}`;
  const out = [section('Common to both', common), section('Only in first', onlyA), section('Only in second', onlyB)].join('\n\n');
  return { text: out, stats: { Common: common.length, 'Only in first': onlyA.length, 'Only in second': onlyB.length } };
});

// --- Numeronym generator ---
// Words with their accents, apostrophes and joiners. Text written without spaces has no words to shorten.
const numeronymWord = /\p{L}[\p{L}\p{M}\p{N}]*(?:(?:['’]|[\u200c\u200d])[\p{L}\p{M}\p{N}]+)*/gu;
const unspaced = new RegExp(`[${UNSPACED}]`, 'u');
tools['numeronym-generator'] = tool('Turn words into numeronyms (internationalization becomes i18n).', [
  text('input', 'Text', 'internationalization accessibility kubernetes'),
], ({ input }) => {
  const out = input.replace(numeronymWord, word => {
    const letters = unspaced.test(word) ? [] : characters(word);
    return letters.length <= 2 ? word : letters[0] + (letters.length - 2) + letters.at(-1);
  });
  return { text: out, stats: { Words: (input.match(/\S+/g) || []).length } };
});

// --- String obfuscator ---
tools['string-obfuscator'] = tool('Mask the middle of each line, keeping a few characters visible at both ends.', [
  text('input', 'Text (one item per line)', '4111-1111-1111-1111\njohn.doe@example.com'), number('keepFirst', 'Keep first characters', 0, { min: 0, max: 50 }),
  number('keepLast', 'Keep last characters', 4, { min: 0, max: 50 }), field('maskChar', 'Mask character', '*'),
], ({ input, keepFirst, keepLast, maskChar }) => {
  const mask = characters(maskChar || '*')[0];
  const first = Math.max(0, Math.floor(keepFirst) || 0), last = Math.max(0, Math.floor(keepLast) || 0);
  let covered = 0;
  const out = lines(input).map(line => {
    const all = characters(line);
    if (!all.length) return '';
    // A line no longer than the kept parts would stay readable, so it is masked whole.
    if (first + last >= all.length) { covered++; return mask.repeat(all.length); }
    return all.slice(0, first).join('') + mask.repeat(all.length - first - last) + all.slice(all.length - last).join('');
  }).join('\n');
  const note = covered ? `${covered === 1 ? 'One line is' : covered + ' lines are'} no longer than the characters to keep, so ${covered === 1 ? 'it was' : 'they were'} masked completely.` : undefined;
  return { text: out, note };
});

// --- String escape / unescape ---
const named = { '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' };
const byteEscape = { Hex: byte => `\\x${byte.toString(16).padStart(2, '0')}`, Octal: byte => `\\${byte.toString(8).padStart(3, '0')}` };
function escapeString(s, format) {
  if (format === 'JSON string') return JSON.stringify(s).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
  let out = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if (named[ch]) out += named[ch];
    else if (cp >= 32 && cp < 127) out += ch;
    // "\x" and octal escapes stand for one byte each, so other characters are written as their UTF-8 bytes.
    // Half of a surrogate pair has no bytes.
    else if (byteEscape[format] && !/\p{Cs}/u.test(ch)) out += Array.from(utf8(ch), byteEscape[format]).join('');
    else out += cp > 0xffff ? `\\u{${cp.toString(16)}}` : `\\u${cp.toString(16).padStart(4, '0')}`;
  }
  return out;
}
// The text of a row of bytes: UTF-8 where it is, and otherwise the character with the number of the byte.
function textOfBytes(bytes) {
  const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const lead = bytes[i];
    const size = lead >= 0xc2 && lead < 0xe0 ? 2 : lead >= 0xe0 && lead < 0xf0 ? 3 : lead >= 0xf0 && lead < 0xf5 ? 4 : 1;
    if (size > 1) try { out += strict.decode(bytes.subarray(i, i + size)); i += size; continue; } catch { /* not UTF-8 */ }
    out += String.fromCharCode(lead);
    i++;
  }
  return out;
}
function unescapeString(s) {
  return s.replace(/((?:\\x[0-9a-fA-F]{2})+)|((?:\\[0-3][0-7]{2})+)|\\u\{([0-9a-fA-F]+)\}|\\u([0-9a-fA-F]{4})|\\([0-7]{3})|\\(.)/g, (m, hex, octal, cp, u4, large, other) => {
    if (hex || octal) return textOfBytes(Uint8Array.from((hex || octal).split('\\').slice(1), part => hex ? parseInt(part.slice(1), 16) : parseInt(part, 8)));
    if (cp) return parseInt(cp, 16) > 0x10ffff ? m : String.fromCodePoint(parseInt(cp, 16));
    if (u4) return String.fromCharCode(parseInt(u4, 16));
    if (large) return String.fromCharCode(parseInt(large, 8));
    return { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' }[other] ?? other;
  });
}
tools['string-escape'] = tool('Escape text into \\u, \\x, octal, or JSON-string form — or decode escapes back to text.', [
  text('input', 'Text', 'café\t"quoted"'), choice('mode', 'Direction', ['Escape', 'Unescape']), choice('format', 'Escape format', ['Unicode', 'Hex', 'Octal', 'JSON string']),
], ({ input, mode, format }) => {
  let out, note;
  const quoted = input.trim();
  if (mode === 'Escape') out = escapeString(input, format);
  else if (format === 'JSON string' && quoted.length > 1 && quoted.startsWith('"') && quoted.endsWith('"')) {
    try { out = JSON.parse(quoted); }
    catch (error) {
      out = unescapeString(input);
      note = `This is not a valid JSON string, so the escapes were decoded and the quotes kept. ${error.message}`;
    }
  } else out = unescapeString(input);
  return { text: out, note, files: [download('escaped.txt', out + '\n', 'text/plain')] };
});

// --- Base64 file converter ---
tools['base64-file-converter'] = tool('Convert a file to Base64 text, or decode Base64 back to a file.', [
  choice('mode', 'Direction', ['File to Base64', 'Base64 to File']),
  usedWith({ mode: 'Base64 to File' }, text('input', 'Base64 (for decoding)', '')), usedWith({ mode: 'File to Base64' }, files('', false, 'Choose a file (for encoding)')),
  field('fileName', 'Output file name (decoding)', 'decoded.bin'),
], async ({ mode, input, files: chosen, fileName }) => {
  if (mode === 'File to Base64') {
    if (!chosen?.length) throw new Error('Choose a file to encode.');
    const bytes = new Uint8Array(await chosen[0].arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const b64 = btoa(text);
    return { text: b64, files: [download((chosen[0].name || 'file') + '.base64.txt', b64, 'text/plain')], stats: { 'Input bytes': bytes.length, 'Base64 chars': b64.length } };
  }
  const trimmed = input.trim();
  if (!trimmed) throw new Error('Paste Base64 text to decode.');
  const [head = ''] = /^data:[^,]*,/i.exec(trimmed) || [];
  if (head && !/;base64,$/i.test(head)) throw new Error('This data URL is not Base64. Its start has to end in ";base64,".');
  let bytes;
  try { bytes = fromBase64(trimmed); }
  catch { throw new Error('This is not valid Base64 text. Check that it was copied completely.'); }
  const name = (fileName || 'decoded.bin').trim() || 'decoded.bin';
  return { text: `${bytes.length} ${bytes.length === 1 ? 'byte' : 'bytes'} decoded.`, files: [download(name, new Blob([bytes])), ], stats: { Bytes: bytes.length } };
});

// --- Phone formatter ---
// Dial code, name, shortest and longest number behind the dial code, and the prefix dialled within the country.
// Italy, Spain and others have none: a leading 0 belongs to the number there.
const PHONE_COUNTRIES = [
  ['1', 'US / Canada', 10, 10, '1'], ['1242', 'Bahamas', 10, 10, '1'], ['44', 'United Kingdom', 9, 10, '0'], ['49', 'Germany', 7, 12, '0'],
  ['33', 'France', 9, 9, '0'], ['39', 'Italy', 6, 11], ['34', 'Spain', 9, 9], ['61', 'Australia', 9, 9, '0'], ['81', 'Japan', 9, 10, '0'],
  ['86', 'China', 9, 11, '0'], ['91', 'India', 10, 10, '0'], ['7', 'Russia / Kazakhstan', 10, 10, '8'], ['55', 'Brazil', 10, 11, '0'],
  ['52', 'Mexico', 10, 10], ['27', 'South Africa', 9, 9, '0'], ['20', 'Egypt', 8, 10, '0'], ['234', 'Nigeria', 8, 10, '0'],
  ['92', 'Pakistan', 9, 10, '0'], ['62', 'Indonesia', 8, 12, '0'], ['90', 'Türkiye', 10, 10, '0'], ['48', 'Poland', 9, 9],
  ['82', 'South Korea', 8, 11, '0'], ['65', 'Singapore', 8, 8], ['64', 'New Zealand', 8, 10, '0'], ['353', 'Ireland', 7, 9, '0'],
  ['47', 'Norway', 8, 8], ['45', 'Denmark', 8, 8], ['358', 'Finland', 7, 10, '0'], ['46', 'Sweden', 7, 10, '0'], ['41', 'Switzerland', 9, 9, '0'],
  ['43', 'Austria', 7, 13, '0'], ['32', 'Belgium', 8, 9, '0'], ['31', 'Netherlands', 9, 9, '0'], ['351', 'Portugal', 9, 9], ['30', 'Greece', 10, 10],
  ['420', 'Czechia', 9, 9], ['36', 'Hungary', 8, 9, '06'], ['40', 'Romania', 9, 9, '0'], ['380', 'Ukraine', 9, 9, '0'], ['972', 'Israel', 8, 9, '0'],
  ['966', 'Saudi Arabia', 8, 9, '0'], ['971', 'UAE', 8, 9, '0'], ['54', 'Argentina', 10, 11, '0'], ['56', 'Chile', 9, 9], ['57', 'Colombia', 10, 10],
  ['51', 'Peru', 8, 9, '0'], ['254', 'Kenya', 9, 9, '0'], ['255', 'Tanzania', 9, 9, '0'], ['216', 'Tunisia', 8, 8], ['212', 'Morocco', 9, 9, '0'],
];
const countryLabel = country => `${country[1]} (+${country[0]})`;
// Bahamas and the US share the dial code 1. 242 is the area code of the Bahamas.
const northAmerica = digits => PHONE_COUNTRIES[digits.startsWith('242') ? 1 : 0];
function nationalNumber(digits, [dial, , , , trunk = '']) {
  if (dial.startsWith('1')) return digits.length === 11 && digits[0] === '1' ? digits.slice(1) : digits.length === 7 && dial === '1242' ? '242' + digits : digits;
  if (trunk === '8') return digits.length === 11 && /^[78]/.test(digits) ? digits.slice(1) : digits;
  return trunk && digits.startsWith(trunk) ? digits.slice(trunk.length) : digits;
}
function nationalFormat(digits, [dial, , , , trunk = '']) {
  if (dial.startsWith('1') && digits.length === 10) return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  if (dial === '55' && digits.length >= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, -4)}-${digits.slice(-4)}`;
  // Chinese mobile numbers are dialled as they are.
  return (dial.startsWith('1') || dial === '86' && /^1\d{10}$/.test(digits) ? '' : trunk) + digits;
}
// The groups behind the dial code: those of the country where every number of this length has the same ones, otherwise
// those that were typed. A number without any stays in one piece.
function phoneGroups(digits, dial, source) {
  if (dial === '1' && digits.length === 10) return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
  if (dial === '55' && digits.length >= 10) return `${digits.slice(0, 2)} ${digits.slice(2, -4)}-${digits.slice(-4)}`;
  const typed = source.match(/\d+/g) || [], groups = [];
  for (let left = digits.length; left > 0 && typed.length; left -= groups[0].length) groups.unshift(typed.pop().slice(-left));
  return groups.join('') === digits && groups.some(group => group.length > 1) ? groups.join(' ') : digits;
}
tools['phone-formatter'] = tool('Parse and format phone numbers in E.164 and international styles.', [
  text('input', 'Phone number', '+44 20 7946 0018'), choice('defaultCountry', 'If no country code is given, treat as', PHONE_COUNTRIES.map(countryLabel)),
], ({ input, defaultCountry }) => {
  let source = String(input).trim();
  // "Fax 22334455" is no extension: no letter stands before the "x" of one, and a number stands in front of it.
  let extension = source.match(/(?:(?<!\p{L})(?:ext(?:ension)?|x)|#)\s*(?!\s)[.:=]?\s*(\d{1,8})$/iu);
  if (extension && !/\d/.test(source.slice(0, extension.index))) extension = null;
  if (extension) source = source.slice(0, extension.index);
  const chosen = PHONE_COUNTRIES.find(c => countryLabel(c) === defaultCountry) || PHONE_COUNTRIES[0];
  let digits = source.replace(/[^\d+]/g, '');
  // "+44 (0)20" shows the prefix for calls within the country, which is left out after the dial code.
  const shown = /\(\s*0\s*\)\s*/;
  const prefix = digits.match(chosen[0].startsWith('1') ? /^(?:\++|00|011)/ : /^(?:\++|00)/)?.[0];
  let country = chosen;
  if (prefix) {
    digits = source.replace(shown, '').replace(/\D/g, '').slice(prefix.startsWith('+') ? 0 : prefix.length);
    country = digits.startsWith('1') ? northAmerica(digits.slice(1))
      : [...PHONE_COUNTRIES].sort((a, b) => b[0].length - a[0].length).find(c => digits.startsWith(c[0]));
    if (!country) throw new Error('Unknown country dial code. Check the number and try again.');
    digits = digits.slice(country[0].startsWith('1') ? 1 : country[0].length);
    if (country[4]?.startsWith('0') && digits.startsWith(country[4])) digits = digits.slice(country[4].length);
    // In Italy that 0 belongs to a landline number. Mobile numbers begin with 3 and have none.
    if (country[0] === '39' && shown.test(source) && !/^[03]/.test(digits)) digits = '0' + digits;
  } else {
    digits = nationalNumber(digits.replaceAll('+', ''), chosen);
    if (chosen[0].startsWith('1') && digits.length === 10) country = northAmerica(digits);
  }
  if (!digits) throw new Error('Enter a phone number.');
  const dial = country[0].startsWith('1') ? '1' : country[0];
  const [, cname, minLen, maxLen] = country;
  const validLen = digits.length >= minLen && digits.length <= maxLen;
  const international = `+${dial} ${phoneGroups(digits, dial, source.replace(shown, '0'))}`;
  const national = nationalFormat(digits, country);
  const e164 = `+${dial}${digits}`;
  return {
    text: `E.164: ${e164}\nInternational: ${international}\nNational: ${national}\n${extension ? `Extension: ${extension[1]}\n` : ''}Country: ${cname}\nLength check: ${validLen ? 'valid length' : `unexpected — expected ${minLen === maxLen ? maxLen : `${minLen}-${maxLen}`} national digits, got ${digits.length}`}`,
    stats: { Country: cname, E164: e164, Valid: validLen ? 'Yes' : 'Check length' },
  };
});

// --- Docker run to Compose converter ---
tools['docker-compose-converter'] = tool('Convert a docker run command into a Docker Compose service.', [
  text('input', 'docker run command', 'docker run -d --name web -p 8080:80 -e NODE_ENV=production -v app-data:/data nginx:alpine'),
], async ({ input }) => {
  await Promise.all([needQuote(), needDocker()]);
  const run = readDockerRun(input, { loose: true });
  if (!run) throw new Error('No docker run command was found. Paste a full docker run command.');
  if (!run.image) throw new Error('No image found in the command. Paste a full docker run command.');
  const containerName = run.options.findLast(option => option.name === 'name')?.value || '', name = typed(containerName), image = typed(run.image);
  const service = (name || image.split('/').pop().split(/[:@]/)[0]).replace(/[^a-zA-Z0-9_-]/g, '-') || 'service';
  const { text, notes } = composeFile({ ...run, options: run.options.filter(option => option.name !== 'name') }, { service, containerName });
  if (run.others.length) notes.unshift('Only the docker run command was converted. Left out: ' + run.others.join('; '));
  return { text, files: [download('docker-compose.yml', text, 'text/yaml')], stats: { Service: service, Image: image }, note: notes.join(' ') || undefined };
});
tools['char-code-tool'] = tool('Convert text to character codes (decimal, hex, or binary), or codes back to text.', [
  text('input', 'Text or codes', 'Hello'), choice('mode', 'Mode', ['Text to Codes', 'Codes to Text']),
  choice('radix', 'Code base', ['Decimal', 'Hexadecimal', 'Binary']),
], ({ input, mode, radix }) => {
  const base = { Decimal: 10, Hexadecimal: 16, Binary: 2 }[radix];
  if (mode === 'Text to Codes') {
    const codes = [...String(input)].map(ch => ch.codePointAt(0));
    const format = code => base === 10 ? String(code) : base === 16 ? code.toString(16).toUpperCase() : code.toString(2);
    return { text: codes.map(format).join(' '), stats: { Characters: codes.length, Base: radix } };
  }
  const tokens = String(input).split(/[\s,]+/).filter(Boolean);
  if (!tokens.length) throw new Error('Enter at least one code.');
  const valid = base === 10 ? /^\d+$/ : base === 16 ? /^(0x)?[0-9a-f]+$/i : /^[01]+$/;
  const out = tokens.map(token => {
    if (!valid.test(token)) throw new Error(`“${token}” is not a valid ${radix.toLowerCase()} code.`);
    const code = Number.parseInt(token, base);
    if (code > 0x10ffff) throw new Error(`“${token}” is outside the Unicode range.`);
    return String.fromCodePoint(code);
  }).join('');
  return { text: out, stats: { Characters: [...out].length, Base: radix } };
});
tools['quoted-printable-codec'] = tool('Quoted-printable encode and decode (RFC 2045), with soft line breaks at 75 columns.', [
  text('input', 'Text', 'Café — déjà vu! Price = €5'), choice('mode', 'Mode', ['Encode', 'Decode']),
], ({ input, mode }) => {
  if (mode === 'Encode') {
    const bytes = utf8(String(input));
    let out = '';
    let column = 0;
    const emit = token => {
      if (column + token.length > 75) { out += '=\n'; column = 0; }
      out += token;
      column += token.length;
    };
    bytes.forEach((byte, index) => {
      const next = bytes[index + 1];
      if (byte === 61) emit('=3D');
      else if (byte >= 33 && byte <= 126) emit(String.fromCharCode(byte));
      else if (byte === 32 || byte === 9) {
        if (next === undefined || next === 10 || next === 13) emit(byte === 32 ? '=20' : '=09');
        else emit(String.fromCharCode(byte));
      } else if (byte === 10) { out += '\n'; column = 0; }
      else if (byte === 13) { /* encoded CRLF handled by LF */ }
      else emit(`=${byte.toString(16).toUpperCase().padStart(2, '0')}`);
    });
    return { text: out, stats: { Bytes: bytes.length, 'Encoded chars': out.length } };
  }
  // Spaces at the end of a line were added on the way (RFC 2045), also behind the = that joins two lines.
  const joined = String(input).replace(/(?<![ \t])[ \t]+(?=\r?\n|$)/g, '').replace(/=(?:\r?\n|$)/g, '');
  const escapes = /(?:=[0-9A-Fa-f]{2})+/g, bytesOf = run => Uint8Array.from(run.split('=').slice(1), part => Number.parseInt(part, 16));
  // One encoding for the whole text: mails that are not in UTF-8 are mostly in one of Western Europe.
  const { encoding, ...found } = decodeText(Uint8Array.from((joined.match(escapes) || []).flatMap(run => [...bytesOf(run), 32])));
  const old = encoding === 'windows-1252', decoder = new TextDecoder(old ? encoding : 'utf-8');
  const decoded = joined.replace(escapes, run => decoder.decode(bytesOf(run))), note = old || encoding === 'utf-8' ? encodingNote({ encoding, ...found }) : '';
  return { text: decoded, stats: { Characters: [...decoded].length }, ...(note ? { note } : {}) };
});
