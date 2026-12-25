import { stringifyJSON } from '../shared/numbers.js';

export const text = (id = 'input', label = 'Input', value = '', placeholder = '') => ({ id, label, value, placeholder, type: 'textarea' });
// Field options besides min, max and step:
//   secret    holds a password, key, recovery phrase or text to encrypt. It is never stored in drafts, presets, links,
//             recipes or profile exports. Set for every password field.
//   secretWhen(value)  tells for a field that is not always secret whether this value is, such as an address with a
//             password in it. Such a value is treated like that of a secret field.
//   optional  may stay empty: an empty number reaches the tool as '', and recipes do not ask for an empty password.
export const field = (id, label, value = '', type = 'text', extra = {}) => ({ id, label, value, type, ...(type === 'password' ? { secret: true } : {}), ...extra });
export const number = (id, label, value = 0, extra) => field(id, label, value, 'number', extra);
export const color = (id, label, value = '#d3f578') => field(id, label, value, 'color');
export const choice = (id, label, options, value = Array.isArray(options[0]) ? options[0][0] : options[0]) => ({ id, label, options, value, type: 'select' });
export const toggle = (id, label, value = false) => field(id, label, value, 'checkbox');
// For the tools that hide personal data, see shared/possible-numbers.js
export const uncertainField = toggle('uncertain', 'Hide uncertain numbers too: possible phone numbers, cards, postcodes and IDs');
export const files = (accept = '', multiple = false, label = multiple ? 'Choose files' : 'Choose a file', id = 'files') => ({ id, label, accept, multiple, type: 'files' });
// A field that a tool uses only with a certain choice, such as { mode: 'ZIP archive' }. Choosing a file for the field, or
// passing something on to it, sets that choice.
export const usedWith = (when, entry) => ({ ...entry, when });
export const asSecret = entry => ({ ...entry, secret: true });
// run(values, { signal, progress, stage }) returns a string or any of these parts:
//   text, stats, table, tree, diff, swatches, html, preview, canvas, chart, files
//   preview  HTML text for a frame without scripts, or an element that run() already put on the page with stage(element)
//   follow   for a preview that goes on printing: called with a function that takes the new text of the result
//   notes    lines shown above the result, such as 'Showing 150 of 365 rows'
//   secret   true when this one result holds login data, so it is not kept in Your Files
//   skipped  input that could not be read, as [{ input: 'line 4: abc', reason: 'not a number' }]
//   offer    a way to change this result with one button: { values: { uncertain: true }, label: 'Hide the 2 uncertain numbers too' } sets fields and runs again
//   isReduced  true when the picture in `canvas` only illustrates the figures, so a download holds the figures without it
// The option `secret: true` marks tools that make or show passwords, keys, recovery phrases or decrypted text.
// Their results are never kept in Your Files.
export const tool = (description, fields, run, options = {}) => ({ description, fields, run, ...options });
// For the run() of a tool that reads typed JSON: names the keys that an object in it has more than once, because only the last value of
// each is read. Other text, such as YAML in the same field, is left alone.
export const withRepeatedNote = run => async (values, context) => {
  const result = await run(values, context);
  return /^\s*[[{]/.test(values.input) ? (await import('../shared/repeated-keys.js')).addRepeatedNote(result, values.input) : result;
};
export const download = (name, contents, type = 'application/octet-stream') => ({ name, blob: contents instanceof Blob ? contents : new Blob([contents], { type }) });
export const encoder = new TextEncoder();
export const decoder = new TextDecoder();
export const utf8 = value => encoder.encode(value);
export const asHex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
// Bytes as in a dump (48 65 or 48:65), a list (0x48, 0x65) or program code (\x48\x65). Spaces, colons and dashes may
// stand anywhere, but a comma or a prefix ends a byte. Only a prefix says that 0xA is the byte 0A. In program code \x takes
// two digits, and what follows is ordinary text: \x43af is "Caf".
export function fromHex(input) {
  const [long] = /\\x[\da-f]{3,}/i.exec(input) ?? [];
  if (long) throw new Error(`"${long.length > 20 ? long.slice(0, 19) + '…' : long}" has more than two digits after \\x. Write each byte as \\x and two digits.`);
  const parts = input.split(/(0x|\\x|[,;|'"()[\]{}]+)/i);
  let hex = '';
  for (let i = 0; i < parts.length; i += 2) {
    const digits = parts[i].replace(/[\s:-]/g, ''), single = digits.length === 1 && /x$/i.test(parts[i - 1] ?? '');
    if (digits.length % 2 && !single || /[^a-f\d]/i.test(digits)) throw new Error('Enter complete hexadecimal bytes with two digits each, such as 48 65, 0x48, 0x65 or \\x48\\x65.');
    hex += single ? '0' + digits : digits;
  }
  return Uint8Array.from(hex.match(/../g) || [], byte => Number.parseInt(byte, 16));
}
export function toBase64(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
export function fromBase64(input) {
  let source = input.trim();
  const head = /^data:[^,]*,/i.exec(source)?.[0];
  // In an address, = may be written as %3D.
  if (head) source = source.slice(head.length).replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  const binary = atob(source.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
// The same for text that a user entered: says what is wrong with it in the words of the tool.
export function readBase64(input, problem = 'This is not complete Base64 text.') {
  try { return fromBase64(input); } catch { throw new Error(problem); }
}
export const base64url = bytes => toBase64(bytes).replace(/(?<!=)=+$/, '').replaceAll('+', '-').replaceAll('/', '_');
export const basename = name => name.replace(/\.[^.]+$/, '');
export const bytesOf = async file => new Uint8Array(await file.arrayBuffer());
export const pretty = value => stringifyJSON(value, 2);
export const lines = value => value.replace(/\r\n?/g, '\n').split('\n');
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const precision = value => Number.isFinite(value) ? Number(value.toPrecision(12)) : value;
export const formatNumber = value => new Intl.NumberFormat('en', { maximumFractionDigits: 8 }).format(value);
// False for text such as 2003-02-30 or 2003-02-30T18:30:02Z, which Date may read as a day in March.
export const dayExists = text => new Date(text.slice(0, 10)).getUTCDate() === Number(text.slice(8, 10));
// The calendar date in the user's own time zone, as 2026-01-31.
export const localDate = (date = new Date()) => `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
// The same with the time, as 2026-01-31T18:30:05.
export const localDateTime = (date = new Date()) => `${localDate(date)}T${[date.getHours(), date.getMinutes(), date.getSeconds()].map(part => String(part).padStart(2, '0')).join(':')}`;
// A field whose default value is made each time it is read. localDate gives today, also in a tab that stays open overnight.
export const freshField = (id, label, makeValue, type = 'text') => Object.defineProperty(field(id, label, '', type), 'value', { get: () => makeValue(), enumerable: true });
export const todayField = (id, label) => freshField(id, label, localDate, 'date');
// The currencies that business documents and reports offer.
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'INR', 'CHF'];
export function requireFile(input, label = 'file') {
  if (!input?.length) throw new Error(`Choose ${/^([aeiou]|mbox|RTF)/i.test(label) ? 'an' : 'a'} ${label} to continue.`);
  return input[0];
}
export function randomInt(max) {
  if (!Number.isInteger(max) || max < 1 || max > 0x100000000) throw new Error('The random selection range is out of bounds.');
  const number = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / max) * max;
  do { crypto.getRandomValues(number); } while (number[0] >= limit);
  return number[0] % max;
}
// Text of `length` characters from all `sets` together, with at least one from each. All such texts are equally likely.
export function randomText(sets, length) {
  if (length < sets.length) throw new Error('The text is too short to hold a character of every kind.');
  const all = sets.join('');
  for (;;) {
    const made = Array.from({ length }, () => all[randomInt(all.length)]);
    if (sets.every(set => made.some(char => set.includes(char)))) return made.join('');
  }
}
