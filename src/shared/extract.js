// Finds addresses, links, phone numbers, card numbers and other values in plain text, and replaces them.
// Each finder returns [{ index, text }] in order. They run in one pass, so a log of several MB stays fast. No page access.
import { findEmails } from './extract-mail.js';
import { beforeLocal, cardsAndPhones, findCards, findPhones, plainDigits, sharedLength } from './extract-phones.js';
import { findAccountNumbers } from './accounts.js';
import { UNSPACED } from './words.js';

export { findAccountNumbers, ssn } from './accounts.js';
export { dumpStops } from './dump-rows.js';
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
// as 93718 06436 and a year or, with six digits, an Indian postcode, 659 007 500 2100 as 659 007 500 and a postcode, and 512 762 0171 4621191 as
// 512 762 0171 and a local number.
export function lengthInFront(...texts) {
  const [value, before] = texts.map(plainDigits);
  const first = /^0[1-9]([ \u00a0])\d\d(?:\1\d\d){3}$/.test(value) ? /(?<![\d.,:/-])0[1-9][ \u00a0]$/ : /^0\d{4}[ \u00a0](?:(?:19|20)\d\d|[1-8]\d{5})$/.test(value) ? /(?<![\d.,:/-])[6-9]\d{4}[ \u00a0]$/ : /^0\d\d([ \u00a0])\d{3}\1\d{1,5}$/.test(value) ? /(?<![\d.,:/-])[4-9]\d\d[ \u00a0]$/ : /^0\d{3}(?!\d)/.test(value) && beforeLocal;
  return first && before.slice(-20).match(first)?.[0].length || 0;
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
  if (emails) mark(findEmails, '[email]');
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
