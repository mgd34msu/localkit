// Finds addresses, links, phone numbers, card numbers and other values in plain text, and replaces them.
// Each finder returns [{ index, text }] in order. They run in one pass, so a log of several MB stays fast. No page access.
import { findEmails } from './extract-mail.js';
import { beforeLocal, cardsAndPhones, findCards, findPhones, plainDigits, sharedLength } from './extract-phones.js';
import { findAccountNumbers } from './accounts.js';
import { UNSPACED } from './words.js';

export { findAccountNumbers, ssn } from './accounts.js';
export { fileEnding, findEmails, findLinks, markdownLinks } from './extract-mail.js';
export { findDates, findIPs, findMACs, findNumbers, isIPv6, readDates } from './extract-values.js';
export { addMatches, beforeLocal, cardGroups, cardIssuer, findAccounts, findCardCandidates, findCards, findCardsAsBefore, findPhones, hasAccountCheck, hasCheckDigit, IBAN_LENGTHS, isIssued, readCountry, sharedLength, withoutDumps, writtenOut } from './extract-phones.js';

// ---- Replacing ----

// Scripts without spaces, and scripts whose grammatical endings or prefixes are written together with a name.
const attached = new RegExp(`[${UNSPACED}\\p{Script=Georgian}\\p{Script=Ethiopic}\\p{Script=Tamil}\\p{Script=Telugu}\\p{Script=Kannada}\\p{Script=Malayalam}]`, 'u');
// Short words such as "and", "to" or "the" that Arabic and Hebrew write in front of a name without a space.
const PREFIXES = [
  [/\p{Script=Arabic}/u, '(?:[وف]\\p{M}*)?(?:[بكلس]\\p{M}*)?(?:ا?ل\\p{M}*)?'],
  [/\p{Script=Hebrew}/u, '(?:ו\\p{M}*)?(?:[שבכלמה]\\p{M}*){0,3}'],
];
const SCRIPTS = ['Latin', 'Greek', 'Cyrillic', 'Armenian', 'Arabic', 'Hebrew', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Sinhala'];
// A letter at the end of \n, \u0020, %20 or a colour code of a terminal is not part of the next word.
const ESCAPES = '\\\\(?:[bfnrtv]|u[\\da-f]{4}|x[\\da-f]{2})|%[\\da-f]{2}|\\[[\\d;]*m';
const escape = value => value.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
// The dots of i and I differ between languages: IŞIK is Işık, ALİ is Ali, and i̇pek is what a program makes of İpek.
const DOTTED = '[iıİ]\\u0307?';
// Greek capitals drop the accents, and add a diaeresis where one held two vowels apart: ΝΙΚΟΣ is Νίκος, ΜΑΪΟΣ is Μάιος. So a vowel stands
// for all of its forms.
const greek = char => /\p{Script=Greek}/u.test(char) ? char.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase() : '';
const greekForms = letter => (greekForms.known ??= Array.from({ length: 0x490 }, (_, i) => String.fromCodePoint(i < 0x90 ? 0x370 + i : 0x1f00 + i - 0x90))
  .reduce((forms, char) => { const base = greek(char); if (/^[αεηιουω]$/.test(base)) (forms[base] ??= []).push(char); return forms; }, {}))[letter]?.join('');
// Names as whole words in any letter case, the longest first.
function namePattern(names) {
  const parts = [...names].sort((a, b) => b.length - a.length).map(name => {
    const composed = name.normalize('NFC');
    const body = Array.from(composed.match(/ss|./gisu) ?? [], char => {
      if (/\s/.test(char)) return ' ';
      if (/['’]/.test(char)) return "['’]";
      if (/[-\u2010\u2011]/.test(char)) return '[-\u2010\u2011]';
      // Vowel signs are optional in Arabic and Hebrew.
      if (/(?=\p{L})[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(char)) return char + '\\p{M}*';
      if (/^[iıİ]$/iu.test(char)) return DOTTED;
      const vowel = greekForms(greek(char));
      if (vowel) return `[${vowel}]\\p{M}*`;
      if (/^ss$/i.test(char)) return '(?:ss|ß)';
      // ß is SS in capitals, é may be stored as two characters.
      const forms = [...new Set([char, char.normalize('NFD'), char.toUpperCase()])].filter((form, i) => !i || form.length > char.length);
      return forms.length === 1 ? escape(char) : `(?:${forms.map(escape).join('|')})`;
    }).join('').replace(/ +/g, '\\s+');
    // "smith" is found in bob_smith and smith42, but not in smithson.
    // Letters of another script, as in 我是Anna的朋友, do not belong to the name.
    const beside = char => {
      if (attached.test(char)) return '';
      if (!/[\p{L}\p{M}]/u.test(char)) return /\p{N}/u.test(char) ? '\\p{N}' : '';
      const script = SCRIPTS.find(script => new RegExp(`\\p{Script=${script}}`, 'u').test(char));
      return script ? `[\\p{Script=${script}}\\p{Script=Inherited}]` : '[\\p{L}\\p{M}]';
    };
    const chars = [...composed], before = beside(chars[0]), after = beside(chars.at(-1));
    const prefix = PREFIXES.find(([script]) => script.test(chars[0]))?.[1];
    const suffix = /\p{Script=Arabic}/u.test(chars.at(-1)) ? `(?=(?:ا\\p{M}*)?(?!${after}))` : after && `(?!${after})`;
    const start = before && `(?<!${before}(?<!${ESCAPES}))`;
    return (prefix ? `(?<=${start}${prefix})` : start) + body + suffix;
  });
  return new RegExp(parts.join('|'), 'giu');
}
// How many characters in front of a phone number may belong to it as well. 07 06 28 60 64 47 can also be read as 07 06 28 60 64, 93718 06436 2024
// as 93718 06436 and a year or, with six digits, an Indian postcode, and 512 762 0171 4621191 as 512 762 0171 and a local number.
export function lengthInFront(...texts) {
  const [value, before] = texts.map(plainDigits);
  const first = /^0[1-9]([ \u00a0])\d\d(?:\1\d\d){3}$/.test(value) ? /(?<![\d.,:/-])0[1-9][ \u00a0]$/ : /^0\d{4}[ \u00a0](?:(?:19|20)\d\d|[1-8]\d{5})$/.test(value) ? /(?<![\d.,:/-])[6-9]\d{4}[ \u00a0]$/ : /^0\d{3}(?!\d)/.test(value) && beforeLocal;
  return first && before.slice(-20).match(first)?.[0].length || 0;
}
// ---- Characters behind the rows of a dump ----

// hexdump -C, xxd, od -z, Wireshark and tcpdump -X write a full stop for every byte that is no visible character: "4e 40 44 c5 71 …  |N@D.q…|" holds
// no address N@D.q. Gives the places of these full stops in rows that have an @. The bytes tell which ones are written: 2e.
export function dumpStops(text) {
  const stops = [];
  let start = 0, end = -1;
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', Math.max(at, end) + 1)) {
    if (at > start + 240 || at > end) {
      const line = text.slice(Math.max(0, at - 240), at), from = line.lastIndexOf('\n');
      if (from < 0 && at > 240) { end = at; continue; }
      start = at - line.length + from + 1;
    }
    const row = text.slice(start, start + 241).split('\n', 1)[0];
    end = start + row.length;
    if (row.length > 240 || !/[\da-f]{2}[ -][\da-f]{2}/i.test(row) || !row.includes('.')) continue;
    for (const index of rowStops(row)) stops.push(start + index);
  }
  return stops;
}
const readBytes = [
  [/^(?:[\da-f]{2}){1,8}$/i, group => group.match(/../g).map(byte => parseInt(byte, 16))],
  // Two or four bytes in the order of the processor
  [/^(?:[\da-f]{2}){2,8}$/i, group => group.match(/../g).map(byte => parseInt(byte, 16)).reverse()],
  [/^[0-3][0-7]{2}$/, group => [parseInt(group, 8)]],
  [/^\d{1,3}$/, group => [Number(group)]],
];
function rowStops(row) {
  const groups = [...row.matchAll(/(?<![^\s:>|-])[\da-f]{1,16}(?![^\s|>-])/gi)].slice(0, 40);
  for (const [layout, read] of readBytes) for (let first = 0; first < Math.min(4, groups.length); first++) {
    const bytes = [];
    for (let i = first; i < groups.length && layout.test(groups[i][0]) && (i === first || /^[\s-]{1,4}$/.test(row.slice(groups[i - 1].index + groups[i - 1][0].length, groups[i].index))); i++) {
      bytes.push(...read(groups[i][0]));
      // The characters begin behind a gap, or behind a sign as in |...| and >...<.
      const behind = groups[i].index + groups[i][0].length, gap = row.slice(behind).match(/^[ \t]*[|>*]?/)[0].length;
      for (let at = behind + gap; bytes.length > 3 && at > behind; at--) {
        const written = row.slice(at, at + bytes.length);
        if (written.length + 1 < bytes.length || !/^\s*[|<*]?\s*$/.test(row.slice(at + bytes.length)) || !written.includes('@')) continue;
        if (Array.from(written).every((char, i) => char === '.' || char > '~' ? bytes[i] < 33 || bytes[i] > 126 || char === '.' && bytes[i] === 46 : char.charCodeAt(0) === bytes[i])) return bytes.flatMap((byte, i) => written[i] === '.' && byte !== 46 ? [at + i] : []);
      }
    }
  }
  return [];
}

// Replaces addresses, bank accounts, cards and phone numbers first and names last, so that a name never splits an address or a marker.
export function redact(text, { names = [], emails = true, cards = true, phones = true } = {}) {
  let pieces = [{ text }];
  // A finder reads the whole text, because a label counts for the lines of a list below it. What has been found already is \0 there.
  const mark = (find, marker) => {
    const found = find(pieces.map(({ text, value }) => value === undefined ? text : '\0'.repeat(value.length)).join(''));
    let next = 0, start = 0;
    pieces = pieces.flatMap(piece => {
      const { text, value } = piece, end = start + (value ?? text).length, result = [];
      let last = start;
      while (value === undefined && found[next]?.index < end) {
        const { index, text: match } = found[next++];
        if (index > last) result.push({ text: text.slice(last - start, index - start) });
        result.push({ text: marker, value: match });
        last = index + match.length;
      }
      if (value === undefined && last < end) result.push({ text: text.slice(last - start) });
      start = end;
      return value === undefined ? result : [piece];
    });
  };
  if (emails) mark(value => {
    const stops = new Set(dumpStops(value));
    return findEmails(stops.size ? value.replace(/\./g, (stop, index) => stops.has(index) ? '\0' : stop) : value);
  }, '[email]');
  if (cards) { mark(findAccountNumbers, '[account]'); mark(phones ? cardsAndPhones : findCards, '[card]'); }
  if (phones) {
    mark(findPhones, '[phone]');
    pieces.forEach(({ value }, i) => {
      const next = pieces[i + 1];
      if (value && next && next.value === undefined) next.text = next.text.slice(sharedLength(value, pieces[i - 1]?.text ?? '', next.text));
      const before = pieces[i - 1];
      if (value && before && before.value === undefined) before.text = before.text.slice(0, before.text.length - lengthInFront(value, before.text));
    });
  }
  if (names.length) {
    const pattern = namePattern(names);
    mark(value => Array.from(value.matchAll(pattern), match => ({ index: match.index, text: match[0] })), '[redacted]');
  }
  return pieces.map(piece => piece.text).join('');
}
