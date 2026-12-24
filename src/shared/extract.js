// Finds addresses, links, phone numbers, card numbers and other values in plain text.
// Each finder returns [{ index, text }] in order. They run in one pass, so a log of several MB stays fast. No page access.
import { UNSPACED } from './words.js';

// ---- Mail addresses ----

const mail = /(?<=([\p{L}\p{M}\p{N}_.%+'’&-]+))@((?:[\p{L}\p{N}_][\p{L}\p{M}\p{N}_-]*\.)+[\p{L}\p{N}][\p{L}\p{M}\p{N}-]*)/gu;
// "写信给bob@example.com谢谢": text of a script without spaces that touches a Latin address is not part of it.
const touchingBefore = new RegExp(`^.*[${UNSPACED}](?=[a-z\\d][\\w.%+'’&-]*$)`, 'isu');
const touchingAfter = new RegExp(`(?<=\\.[a-z]{2,})[${UNSPACED}].*$`, 'isu');
export function findEmails(text) {
  const found = [];
  let last = 0;
  for (const match of text.matchAll(mail)) {
    let local = match[1].slice(Math.max(0, match[1].length - (match.index - last)));
    // "see...bob@x.com" starts after the dots. Two dots belong to the address: some phone companies gave out such names.
    // The "n" in front of an address may belong to a line break written as \n.
    if (text[match.index - local.length - 1] === '\\') local = local.replace(/^[nrt](?=[\p{L}\p{N}])/u, '');
    local = local.replace(touchingBefore, '').replace(/^.*\.{3,}/s, '').replace(/^[^\p{L}\p{N}_+]+/u, '');
    let domain = match[2].replace(touchingAfter, '');
    while (/-$/.test(domain)) domain = domain.slice(0, -1);
    const index = match.index - local.length;
    last = match.index + 1 + domain.length;
    // react@18.2.0 is a package version, not an address.
    if (!local || !domain.includes('.') || /\.\d+$/.test(domain) && !IPV4_ONLY.test(domain)) continue;
    found.push({ index, text: local + '@' + domain });
  }
  return found;
}

// ---- Web links ----

const link = /https?:\/\/(?:(?!\]\(|[,;|]https?:\/\/)[^\s<>"'`\\“”„«»\u3001\u3002\u3008-\u3011\uff01\uff08\uff09\uff0c\uff1a\uff1b\uff1f]|'(?=[\p{L}\p{N}]))+/giu;
const partner = { ')': '(', ']': '[', '}': '{' };
export function findLinks(text) {
  const found = [];
  for (const { 0: raw, index } of text.matchAll(link)) {
    let url = text[index - 1] === "'" ? raw.split("'", 1)[0] : raw;
    const open = { '(': 0, '[': 0, '{': 0, ')': 0, ']': 0, '}': 0 };
    for (const char of url) if (char in open) open[char]++;
    let end = url.length;
    for (; end; end--) {
      const char = url[end - 1];
      if (char in partner) {
        if (open[char] <= open[partner[char]]) break;
        open[char]--;
      } else if (!'.,;:!?*’…|'.includes(char)) break;
    }
    url = url.slice(0, end);
    if (/^https?:\/\/[^/]/i.test(url)) found.push({ index, text: url });
  }
  return found;
}

// The text and address of every Markdown link, with nested brackets, <addresses> and titles. Images are left out.
export function markdownLinks(source) {
  const links = [], images = [], open = [];
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '\\') { i++; continue; }
    if (char === '[') { open.push(i); continue; }
    if (char !== ']' || !open.length) continue;
    const start = open.pop();
    if (source[i + 1] !== '(') continue;
    const target = linkTarget(source, i + 2);
    if (!target) continue;
    // An image inside the label stands for its description.
    let label = '', last = i;
    for (let j = images.length - 1; images[j]?.start > start; j--) {
      if (images[j].end > last) continue;
      label = images[j].label + source.slice(images[j].end, last) + label;
      last = images[j].start;
    }
    label = (source.slice(start + 1, last) + label).replace(/\s+/g, ' ').trim();
    i = target.end;
    if (source[start - 1] === '!') images.push({ start: start - 1, end: i + 1, label });
    else links.push({ index: start, label, url: target.url });
  }
  return links.sort((a, b) => a.index - b.index);
}
function linkTarget(source, from) {
  let depth = 1, end = -1, first = -1;
  const pointed = source.slice(from, from + 4000).match(/^\s*<([^<>\n]*)>/);
  for (let i = from + (pointed ? pointed[0].length : 0); i < source.length && i < from + 4000; i++) {
    const char = source[i];
    if (char === '\\') { i++; continue; }
    if (char === '\n' && /^\n\s*\n/.test(source.slice(i, i + 40))) break;
    if (char === '(') depth++;
    if (char === ')') {
      if (first < 0) first = i;
      if (!--depth) { end = i; break; }
    }
  }
  if (end < 0) end = first;
  if (end < 0) return null;
  if (pointed) return { url: pointed[1], end };
  const url = source.slice(from, end).trim().replace(/\s+(?:"[^"]*"|'[^']*'|\([^()]*\))$/, '').replace(/\\([()\\])/g, '$1');
  return url ? { url, end } : null;
}

// ---- Numbers ----

const NUMBER = [
  String.raw`(?<!\d,)\d{1,2}(?:,\d{2})+,\d{3}(?!,?\d)(?:\.\d+)?(?!\.\d)`, // 12,34,567 as written in India
  String.raw`\d{1,3}(?:[\u00a0\u2009\u202f]\d{3})+(?![\u00a0\u2009\u202f]?\d)(?:[.,]\d+)?(?![.,]\d)`, // 1 234 567,89 with fixed spaces
  String.raw`\d{1,3}(?:([,'’])\d{3})(?:\1\d{3})*(?!\1?\d)(?:\.\d+)?(?!\.\d)`, // 1,234,567.89
  String.raw`\d{1,3}(?:\.\d{3}){2}(?!\.?\d)(?:,\d+)?`, // 1.234.567,89
  String.raw`(?<![\d.,])[1-9]\d{0,2}\.\d{3},\d{2}(?![.,]?\d)`, // 1.234,56
  String.raw`(?<!\d\.)\d+(?:\.\d+(?!\.?\d))?(?:e[+-]?\d+(?![\p{L}\d]))?`, // 12, 3.14, 6.02e23, and each part of 1.2.3
  String.raw`(?<![\p{L}\p{N}])\.\d+`, // .25
  String.raw`\d+`,
].join('|');
const number = new RegExp(String.raw`(?:(?<![\p{N}.)\]]|(?![${UNSPACED}])\p{L})[+\-−])?(?:${NUMBER})`, 'giu');
const unitBefore = new RegExp(`\\p{N}([${UNSPACED}]{1,2})$`, 'u');
export const findNumbers = text => Array.from(text.matchAll(number), ({ 0: value, index }) => {
  // The hyphen in "3月-5月" joins two numbers, the one in "温度-5度" is a sign.
  const unit = /^[+\-−]/.test(value) && text.slice(Math.max(0, index - 4), index).match(unitBefore)?.[1];
  if (unit && text.startsWith(unit, index + value.length)) return { index: index + 1, text: value.slice(1) };
  return { index, text: value.replace('−', '-') };
});

// ---- IP addresses ----

const OCTET = '(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)';
const IPV4 = `(?:${OCTET}\\.){3}${OCTET}`;
const IPV4_ONLY = new RegExp(`^${IPV4}$`);
const ipv4 = new RegExp(`(?<![\\w]|\\d\\.)${IPV4}(?!\\w|\\.\\d)`, 'g');
export function isIPv6(value) {
  const parts = value.split('::');
  if (parts.length > 2) return false;
  const groups = parts.flatMap(part => part ? part.split(':') : []);
  let count = groups.length;
  if (groups.at(-1)?.includes('.')) {
    if (value.endsWith('::') || !IPV4_ONLY.test(groups.pop())) return false;
    count++;
  }
  if (!groups.every(group => /^[0-9a-f]{1,4}$/i.test(group))) return false;
  // Eight pairs are a hardware address such as 00:11:22:33:44:55:66:77.
  if (count === 8 && groups.length === 8 && groups.every(group => group.length === 2)) return false;
  return parts.length === 2 ? count < 8 : count === 8;
}
export function findIPs(text) {
  const found = [];
  for (const match of text.matchAll(/[0-9a-f:.]{2,}/gi)) {
    let { 0: value, index } = match;
    const colon = value.indexOf(':');
    if (colon < 0 && !value.includes('.')) continue;
    const after = text[index + value.length] ?? '';
    if (colon !== value.lastIndexOf(':') && !/[\w]/.test(after)) {
      let start = 0, end = value.length;
      // "addr:fe80::1": skip a label in front of the address.
      if (/\w/.test(text[index - 1] ?? '')) start = value[colon + 1] === ':' ? end : colon + 1;
      while (value[end - 1] === '.' || value[end - 1] === ':' && value[end - 2] !== ':') end--;
      const address = value.slice(start, end);
      if (address !== '::' && isIPv6(address)) {
        const zone = end === value.length ? text.slice(index + end, index + end + 40).match(/^%[\w.-]*\w/)?.[0] ?? '' : '';
        found.push({ index: index + start, text: address + zone });
        continue;
      }
    }
    if (!value.includes('.')) continue;
    // Look at one character more on each side, so that v1.2.3.4 and 1.2.3.4x are not addresses.
    const from = Math.max(0, index - 1);
    for (const part of text.slice(from, index + value.length + 1).matchAll(ipv4)) found.push({ index: from + part.index, text: part[0] });
  }
  return found;
}

// ---- Hardware addresses ----

// Rows of hex pairs: six are one address. Fourteen are the MAC= field of a Linux firewall log, which holds the
// receiver, the sender and the protocol. Other lengths are something else.
const pairs = /(?<![a-z\d])[0-9a-f]{2}([:.-])[0-9a-f]{2}(?:\1[0-9a-f]{2}){4,}(?![a-z\d])/gi;
export function findMACs(text) {
  const found = [];
  for (const { 0: row, index } of text.matchAll(pairs)) {
    const count = (row.length + 1) / 3;
    if (count !== 6 && count !== 14) continue;
    // The end of a full IPv6 address such as 2001:db8:00:11:22:33:44:55.
    const before = text.slice(Math.max(0, index - 30), index).match(/[0-9a-f:]*$/i)[0];
    if (row[2] === ':' && isIPv6(before + row)) continue;
    for (let i = 0; i < (count === 14 ? 2 : 1); i++) found.push({ index: index + i * 18, text: row.substr(i * 18, 17) });
  }
  return found;
}

// ---- Dates ----

// Whole names only, so that "Marching" is none. Other languages are covered where a name begins like the English one.
const MONTH = `(?:${[
  'Jan(?:uar(?:y|ie?)?|v(?:ier)?|eiro)?', 'Feb(?:r(?:uar(?:y|ie?)?|ero)?|braio)?', 'Mar(?:ch|s|t|ts|tie|zo|zec|ca|ec|et)?', 'Apr(?:il(?:e|ie|is|l)?)?', 'Mayo?',
  'Jun(?:e|i|ie|io|ij|ho)?', 'Jul(?:y|i|ie|io|ij|ho)?', 'Aug(?:ust(?:us|i|a)?|usztus)?', 'Sep(?:t(?:emb(?:er|re|rie|ra|ar|ri)|iembre)?)?',
  'Oct(?:ober|obre|ubre|ombrie)?', 'Nov(?:emb(?:er|re|ro|ra|ar|ri)|iembre)?', 'Dec(?:emb(?:er|re|rie|ra|ar|ri))?',
].join('|')})\\.?`;
const DAY = '(?:0?[1-9]|[12]\\d|3[01])';
// Only offsets that exist, so that +1415 555 1234 stays a phone number.
const OFFSET = '(?:0\\d:?(?:00|15|30|45)|10:?[03]0|1[1-4]:?00|12:?45|13:45)(?!\\d)';
const ZONE = `(?:Z\\b| ?(?:UTC|GMT)\\b|[+-]\\d{2}(?::?\\d{2})?(?![\\d-])| [+-]${OFFSET})?`;
// Fractions of a second: up to nine digits after a full stop. After a comma only the three digits that log files write,
// because in a table the comma starts the next column. No fraction runs into a longer number such as 555-123-4567 or 612 345 678.
const NO_NUMBER = '(?!\\d|[./]\\d|-(?!(?:0\\d|1[0-2]):?\\d{2}(?!\\d))\\d|[ .()-]{1,3}\\d{3}[ .-]\\d{4}(?!\\d))';
const FRACTION = `(?:\\.\\d{1,9}${NO_NUMBER}|,\\d{3}${NO_NUMBER}(?![ ./-]{1,3}(?:\\d{6}|\\d+[ ./-]{1,3}\\d))(?!,\\S|[ \\t]*(?:[\\r\\n]|$)))?`;
// "10:30-11:30" after a space is a time range, so an offset with a minus sign needs seconds in front of it.
const clock = fraction => `(?:T\\d{2}:\\d{2}(?::\\d{2}${fraction})?(?!\\d)${ZONE}| \\d{2}:\\d{2}(?::\\d{2}${fraction}(?!\\d)${ZONE}|(?!\\d)(?:Z\\b| ?(?:UTC|GMT)\\b|\\+\\d{2}(?::?\\d{2})?(?![\\d-])| \\+${OFFSET})?))`;
const ISO_DAY = '-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])';
const short = (separator, year) => `(?:(?:0?[1-9]|1[0-2])${separator}${DAY}|${DAY}${separator}(?:0?[1-9]|1[0-2]))${separator}${year}`;
const SLASHED = short('/', '(?:\\d{4}|\\d{2})'), LONG_YEAR = short('-', '\\d{4}'), SHORT_YEAR = short('-', '\\d{2}'), DASHED = `(?:${LONG_YEAR}|${SHORT_YEAR})`;
const TIME = '(?:[01]\\d|2[0-3])(?::[0-5]\\d(?::[0-5]\\d)?|\\.[0-5]\\d(?:\\.[0-5]\\d)?)';
// A hyphen may join two dates, or a date and a time. Longer rows such as 01-02-03-04-05 are not dates.
const ANY_DAY = `(?:\\d{4}${ISO_DAY}|${SLASHED}|${DASHED})`;
const date = new RegExp([
  `(?<!\\d)\\d{4}${ISO_DAY}(?!\\d)${clock(FRACTION)}?`,
  `(?<!\\d|\\d/)${SLASHED}(?!\\d|/\\d)`,
  `(?:(?<!\\d|\\d[/-])|(?<=(?<!\\d|\\d-)${ANY_DAY}-))${LONG_YEAR}(?!\\d)`,
  `(?:(?<!\\d|\\d[/-])|(?<=(?<!\\d|\\d-)${SHORT_YEAR}-))${SHORT_YEAR}(?!\\d|/\\d|-(?!${ANY_DAY}(?!\\d|-\\d)|${TIME})\\d)`,
  `\\b${MONTH}\\s+${DAY}(?:st|nd|rd|th)?,?\\s+\\d{4}\\b`,
  `(?<!\\d)${DAY}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH},?\\s+\\d{4}\\b`,
].join('|'), 'gi');
export const findDates = text => Array.from(text.matchAll(date), match => ({ index: match.index, text: match[0] }));

// ---- Card and phone numbers ----

// Dates, times, IP addresses and UUIDs are blanked out at the same length first, so that no number runs into them.
const DOTTED_DATE = '(?<![\\d.])(?:0?[1-9]|[12]\\d|3[01])\\.(?:0?[1-9]|1[0-2])\\.(?:19|20)?\\d{2}(?!\\d|\\.\\d)|(?<![\\d.])(?:19|20)\\d{2}\\.(?:0[1-9]|1[0-2])\\.(?:0[1-9]|[12]\\d|3[01])(?![\\d.])';
const COMPACT_DATE = '(?<!\\d)(?:19|20)\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])[-_ T](?=\\d{6}(?!\\d))\\d{6}';
const YEARS = '(?<!\\d|\\d[-–])(?:19|20)\\d{2} ?[-–] ?(?:19|20)\\d{2}(?!\\d|[-–]\\d)';
// "2024-01-05-3" is something else than a date, "2024-01-05-555-123-4567" is a date and a phone number.
const DATE_END = '(?!\\d|-\\d(?!\\d{8,}|\\d{2}-\\d{3}-\\d{4}))';
// "10:30:00,089 123456" may be a row of a table with a phone number.
const NEAR_PHONE = FRACTION.replace(',\\d{3}', ',(?!0\\d\\d[ /.-]\\d{5})\\d{3}');
const FULL_DATE = `(?<!\\d|\\d-)[12]\\d{3}${ISO_DAY}(?:-[12]\\d{3}${ISO_DAY})?(?:-(?:${TIME}|(?:[01]\\d|2[0-3])(?:[0-5]\\d){1,2}|(?:[01]\\d|2[0-3])(?:-[0-5]\\d){1,2}))?${DATE_END}${clock(NEAR_PHONE)}?`;
const SHORT_DATE = `(?<!\\d|\\d[/-])(?:${SLASHED}|${DASHED})(?:-(?:${SLASHED}|${DASHED}|${TIME}))?(?!\\d|[/-]\\d)`;
const UUID = '\\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\\b';
const notPhones = new RegExp(`${UUID}|${FULL_DATE}|${SHORT_DATE}|${DOTTED_DATE}|${COMPACT_DATE}|${YEARS}|(?<![\\d.])${IPV4}(?!\\d|\\.\\d)|(?<!\\d)\\d{1,2}:\\d{2}(?::\\d{2}${NEAR_PHONE})?(?!\\d)`, 'gi');
const zeros = found => '\0'.repeat(found.length);
const blank = text => text.replace(writtenOut, zeros).replace(notPhones, zeros).replace(fixedAmount, zeros);
const digitsOf = value => value.replace(/\D/g, '');
export function hasCheckDigit(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let digit = Number(digits.at(-1 - i));
    if (i % 2) digit = digit * 2 - (digit > 4 ? 9 : 0);
    sum += digit;
  }
  return sum % 10 === 0;
}
// Words in front of a number that is no phone number. "To order", "in any case" and "caller ID" say nothing of the kind.
const reference = /(?:^|[^\p{L}])(?:(?<!\bto\s+)orders?|tickets?|invoices?|(?<!\b(?:in|any|no|this|that|which|either|each|every|most|some|all|worst|best)\s+)cases?|ref(?:erence)?|serial|(?<!\b(?:caller|phone|mobile|whats ?app|viber|sms|fax)[\s_-]*)id|sku|tracking|part|item)[\s\0:#.,-]*(?:(?:no|nr|numbers?|id)[\s\0:#.,-]*)?$/iu;
const tradeNumber = /(?:^|[^\p{L}])(?:isbn|ean|upc|gtin)(?:[ -]?1[0-4])?[\s\0:#.,-]*(?:(?:no|nr|numbers?)[\s\0:#.,-]*)?$/iu;
const inFront = (text, index) => text.slice(Math.max(0, index - 60), index);
// How many groups at the start of a row belong to such a number. An order number is one plain row of digits: "Tickets: 030 12345678"
// and "orders 01712345678" are phone numbers. Numbers of books and goods are written in groups, but have a fixed length.
function referenceGroups(before, groups) {
  // "order 1234 0171 1234567" is a short order number and a phone number.
  if (reference.test(before)) return /^[1-9]\d{6}/.test(groups[0].digits) || /^[1-9]\d{3}/.test(groups[0].digits) && /^0[1-9]\d/.test(groups[1]?.digits) ? 1 : 0;
  if (!tradeNumber.test(before)) return 0;
  let digits = '', found = 0;
  for (let i = 0; i < groups.length && digits.length < 14; i++) {
    digits += groups[i].digits;
    if ([8, 9, 10, 12, 13, 14].includes(digits.length) && !(found && /^0/.test(groups[i].digits) && groups[i].digits.length > 1)) found = i + 1;
  }
  return found;
}

// Rows of digits. A letter in front belongs to the number only in the Latin alphabet (A4, SKU123): Chinese and Japanese
// have no spaces, and Arabic writes "and" and "my" together with the next word. "Tel030 12345678" is a phone number. Columns of a table have wide gaps.
const GAP = '(?:[ \\u00a0]{4,}|[ .()\\-\\u00a0\\u2009\\u2011\\u202f–]{1,3})';
const cardRow = new RegExp(`(?<!\\p{N})\\d+(?:${GAP.replace('()', '')}\\d+)*(?!\\p{N})`, 'gu');
const phoneRow = new RegExp(`(?:(?<![a-z\\p{N}]|\\d\\.)|(?<=(?<![a-z])(?:tel|ph|phone|mobile?|fax|cell|handy))|(?=[+(]))(?:\\+|\\(\\+?)?\\d+\\)?(?:${GAP}\\d+)*(?!\\p{N})`, 'giu');
const groupsOf = row => Array.from(row.matchAll(/\d+/g), group => ({ start: group.index, end: group.index + group[0].length, digits: group[0] }));

// How card companies group the digits.
const CARD_SHAPE = /^(?:1[3-9]|4-4-4-4(?:-3)?|4-6-[45]|6-13)$/;
// No card starts with 0 or 1, but time stamps in milliseconds do. Those of 14 digits start with 19 or 20.
const cardStart = /^(?:[3-9]|2[2-7])/;
function cardsIn(masked) {
  const found = [];
  for (const { 0: row, index } of masked.matchAll(cardRow)) {
    if (row.length < 13) continue;
    const groups = groupsOf(row), afterLetter = /[a-z]/i.test(masked[index - 1] ?? '');
    const possible = [];
    for (let from = 0; from < groups.length; from++) {
      let digits = '', narrow = true, even = true;
      const gaps = new Set();
      for (let to = from; to < groups.length; to++) {
        digits += groups[to].digits;
        if (to > from) {
          const gap = row.slice(groups[to - 1].end, groups[to].start);
          gaps.add(gap);
          narrow &&= /^[ \u00a0-]$/.test(gap);
          // 52.5200081 is a decimal number, 40963306.28929653 is not.
          even &&= gaps.size === 1 && (gap !== '.' || groups[to - 1].digits.length > 5 && groups[to].digits.length > 5);
        }
        if (digits.length > 19) break;
        if (digits.length < 13 || /^97[89]/.test(digits)) continue;
        const starts = cardStart.test(digits), valid = starts && hasCheckDigit(digits);
        const shape = groups.slice(from, to + 1).map(group => group.digits.length).join('-');
        // "Visa4111 1111 1111 1111" is a card, SKU4111111111111111 is not.
        if (!from && afterLetter && !(valid && to)) continue;
        // Four groups of four are a card even with a mistyped digit, but not four years.
        const mistyped = shape === '4-4-4-4' && gaps.size === 1 && !/^(?:(?:19|20)\d\d){4}$/.test(digits) && !tradeNumber.test(inFront(masked, index + groups[from].start));
        const rank = valid && CARD_SHAPE.test(shape) ? 0 : mistyped ? starts ? 1 : 2 : valid && (narrow || even) && !(from && isDialled(groups[from - 1].digits)) ? 3 : -1;
        if (rank >= 0) possible.push({ from, to, rank });
      }
    }
    // The most certain ones first. When two valid numbers share digits, both are covered.
    const owner = [];
    for (const card of possible.sort((a, b) => a.rank - b.rank || a.from - b.from || b.to - a.to)) {
      const other = owner[card.from] ?? owner[card.to];
      if (other && (card.rank || other.rank)) continue;
      const target = other ?? card;
      target.from = Math.min(target.from, card.from);
      target.to = Math.max(target.to, card.to);
      for (let i = target.from; i <= target.to; i++) owner[i] = target;
    }
    for (const { from, to } of new Set(owner.filter(Boolean))) found.push({ index: index + groups[from].start, text: row.slice(groups[from].start, groups[to].end) });
  }
  return found;
}
export const findCards = text => cardsIn(blank(text));

// How sure it is that some groups of digits are one phone number, or 0 if they are none. The surest kinds may be read
// out of a longer row, so that a postcode or a year next to them does not hide them.
const NORTH_AMERICA = /^(?:1-)?3-[23]-4$/;
const isYear = group => /^(?:19|20)\d\d$/.test(group);
// Russian numbers with the 8 or 7 in front, and Chinese mobile numbers.
const RUSSIA = /^[78](?:-?[3489]\d\d)-(?:\d{3}-(?:\d\d-\d\d|\d{4})|\d{7})$/, CHINA = /^(?:86-)?1[3-9]\d-\d{4}-\d{4}$/;
// Layouts that lists of other numbers rarely have.
const PHONE_SHAPE = /^(?:3-4|3-3-3|3-2-2-2|2-3-2-2|3-2-3|5-5|2-5-4|2-4-4|4-3-3|3-7)$/;
// The longest international number has 15 digits. The prefix dialled in front of it does not count.
const isDialled = group => /^(?:00|0011|011(?:[1-9]\d{1,2})?)$/.test(group);
const longest = group => isDialled(group) || /^0(?:0|11)\d{11}/.test(group) ? 18 : 15;
function phoneScore(value, groups, { whole, long }) {
  const digits = groups.join(''), count = digits.length, last = groups.at(-1);
  if (count < 7 || count > longest(groups[0])) return 0;
  const shape = groups.map(group => group.length).join('-');
  const area = groups[0] === '1' ? groups[1] : groups[0];
  if (NORTH_AMERICA.test(shape) && (whole || area?.length === 3 && area >= '2')) return value[0] === '+' ? 110 : 90;
  if (/^\(?\+/.test(value)) return 100;
  if (/^0\d$/.test(groups[0]) && shape === '2-2-2-2-2') return 90;
  if (count === 13 && /^97[89]/.test(digits)) return 0;
  if (RUSSIA.test(groups.join('-')) || CHINA.test(groups.join('-'))) return 100;
  if (isDialled(groups[0]) && count > 13) return 200;
  if (groups.length === 1) {
    // A plain row of digits: long enough for a phone, and not a time stamp.
    return count >= 9 && (count < 13 || /^0(?:0|11)/.test(digits)) && !(count === 10 && digits[0] === '1') ? 60 : 0;
  }
  // Rows of single digits, and rows of years.
  if (groups.filter(group => group.length === 1).length > 1 || (groups.length > 2 || !whole) && groups.every(isYear)) return 0;
  // 0171.1234567 and 312.5551234 are phone numbers, other rows with one full stop in each number are decimals.
  const areaCode = groups.length === 2 && (/^0\d/.test(digits) || /^[2-9]\d\d\.[2-9]\d{6}$/.test(value));
  if (!areaCode && /^\d+\.\d+(?:[ \u00a0-]+\d+\.\d+)*$/.test(value)) return 0;
  if ((/^0[1-9]/.test(digits) && count > 7 || /^00[1-9]/.test(digits) && count > 9) && groups[0].length > 1) {
    // No national number has more than twelve digits. What follows then is a postcode or a year.
    if (digits[1] === '0') return 100;
    return count > 12 && last.length > 3 ? 80 : 90;
  }
  if (groups.length === 2 && count < 9 && !/^[34]-4$/.test(shape)) return 0;
  if (!whole && !PHONE_SHAPE.test(shape) && (!long || /(?<![\d.])\d+\.\d+(?![\d.])/.test(value))) return 0;
  return 50 - Math.max(0, count - 11) / 2;
}
// Where one number may end and the next one start.
function mayPart(gap, before, after) {
  if (/[\s(–]/.test(gap)) return true;
  if (gap === '.') return before >= 7 && after >= 7;
  return before >= 7 && after >= 4 || after >= 9;
}
const isAmerican = (groups, end) => end > 2 && groups[end - 3].digits.length === 3 && groups[end - 2].digits.length === 3 && groups[end - 1].digits.length === 4;
// Splits every row of digits into phone numbers and other numbers so that the sum of the scores is highest.
function phonesIn(masked) {
  const found = [];
  for (const { 0: row, index } of masked.matchAll(phoneRow)) {
    if (row.length < 7) continue;
    const groups = groupsOf(row), count = groups.length;
    const total = groups.reduce((sum, group) => sum + group.digits.length, 0);
    if (total < 7) continue;
    const reserved = /^\d/.test(row) ? referenceGroups(inFront(masked, index), groups) : 0, long = total > 15;
    const gaps = groups.map((group, i) => i ? row.slice(groups[i - 1].end, group.start) : '');
    const parts = i => !i || i === count || mayPart(gaps[i], groups[i - 1].digits.length, groups[i].digits.length);
    // A decimal such as 1.5 or 12.50 is a number of its own.
    const isDecimal = i => i > 0 && i < count && gaps[i] === '.' && gaps[i - 1] !== '.' && gaps[i + 1] !== '.' && /^(?:0|[1-9]\d{0,3})$/.test(groups[i - 1].digits) && groups[i].digits.length < 3;
    // So are the mark of a list item, as in "1) 612 34 56 78", and what stands in front of a full stop with a space.
    const isMark = /^(?:\d\d?|\(\d)\)\s/.test(row);
    const ends = i => !i || i === count || i === reserved || i === 1 && isMark || /\.\s/.test(gaps[i]) || isDecimal(i - 1) || isDecimal(i + 1);
    const best = Array(count + 1);
    best[count] = { score: 0 };
    for (let from = count - 1; from >= 0; from--) {
      // A few digits directly in front of a number are more likely its first part than something else.
      const torn = groups[from].digits.length < 5 && !isYear(groups[from].digits) && best[from + 1].range && !ends(from + 1);
      best[from] = { score: best[from + 1].score - (torn ? 40 : 0), next: from + 1 };
      if (from < reserved || !parts(from) && !isAmerican(groups, from)) continue;
      const limit = longest(groups[from].digits);
      let digits = 0, singles = 0, stops = 0;
      for (let to = from + 1; to <= count; to++) {
        const size = groups[to - 1].digits.length;
        digits += size;
        singles += size === 1;
        if (digits > limit) break;
        if (to - 1 > from && ends(to - 1)) stops = 20;
        if (digits < 7 || singles > 1 && (from || row[0] !== '+' && row[1] !== '+') || !parts(to) && !isAmerican(groups, to)) continue;
        const range = span(row, groups, from, to);
        const score = phoneScore(row.slice(...range), groups.slice(from, to).map(group => group.digits), { whole: ends(from) && ends(to), long });
        if (!score) continue;
        const sum = score + digits - stops + best[to].score;
        if (sum >= best[from].score) best[from] = { score: sum, next: to, range };
      }
    }
    for (let i = 0; i < count; i = best[i].next) {
      if (best[i].range) found.push({ index: index + best[i].range[0], text: row.slice(...best[i].range) });
    }
  }
  return found;
}
// The first group takes its "+" or "(" with it. "(5551234567)" is found without the brackets.
function span(row, groups, from, to) {
  let end = groups[to - 1].end;
  if (row[end] === ')' && row.slice(0, end).lastIndexOf('(') > row.slice(0, end).lastIndexOf(')')) end++;
  let start = from ? groups[from].start - (row[groups[from].start - 1] === '(') : 0;
  const closing = row.slice(start, end).indexOf(')');
  if (row[start] !== '(' || closing >= 0 && start + closing < end - 1) return [start, end];
  return [start + 1, closing < 0 ? end : end - 1];
}
// Amounts of money. "$20 555 123 4567" is an amount and a phone number, "$1 000 000 000" is an amount.
const amount = /[$€£¥￥₹₩₽](?:[1-9]\d{0,2}(?:(?:([\u00a0\u2009\u202f.,'’])\d{3})(?:\1\d{3})*|(?: \d{3}){1,2}|(?: \d{3})+(?<= 000))(?:[.,]\d{1,2})?(?![ .,'’\u00a0\u2009\u202f-]?\d)|\d+(?:[.,]\d{1,3}(?!\d))*)/gu;
// Thousands with fixed spaces: 1\u202f234\u202f567,89 \u20ac. Narrow spaces are used for nothing else. With wider ones, three groups of three
// digits are a phone number unless a decimal part, a currency or a unit follows.
const CURRENCY = '[$€£¥￥₹₩₽₺₪₴฿]|(?:EUR|USD|GBP|CHF|JPY|CNY|SEK|NOK|DKK|PLN|CZK|RUB|CAD|AUD|INR|euros?|dollars?|francs?|Kč|kr|zł|руб)(?!\\p{L})';
const UNIT = '[%‰°]|(?:[kcmµ]?m[²³23]?|km/h|ha|[kmµ]?g|t|[cmh]?l|[kMGT]?(?:i?B|bit|W|Wh|Hz|J|V)|kcal|s|ms|h|min|people|inhabitants|personnes|habitants|hab|Einwohner|Menschen|Stück|times|fois|чел)(?![\\p{L}\\p{N}])';
const fixedAmount = new RegExp(`(?<![\\p{N}.,]|[+(]\\d*|(?:\\+\\d+|\\(\\d+\\)|(?<!\\d)0\\d*|\\d(?=[\\u00a0\\u2009\\u202f]))[ \\u00a0\\u2009\\u202f.-])[1-9](?:`
  + '\\d{0,2}(?:([\\u2009\\u202f])\\d{3})(?:\\1\\d{3})*|\\d?(?:\\u00a0\\d{3})+|\\d{0,2}(?:\\u00a0\\d{3})+'
  + `(?=[.,]\\d{1,2}(?!\\d)|[ \\u00a0\\u2009\\u202f]?(?:${CURRENCY}|${UNIT})))(?:[.,]\\d+)?(?![\\u00a0\\u2009\\u202f]?\\d)`, 'gu');
// 1,234.50 as in "1,234.50 0171 1234567".
const commaAmount = /(?<![\d.,])\d{1,3}(?:,\d{3})+\.\d{1,2}(?![\d.])/g;
// A line break or tab written as \n or \t in JSON, source code and logs.
const writtenOut = /\\(?:[nrt]|u[\da-f]{4}|x[\da-f]{2})/gi;
// Digits after an underscore, as in file_202401051030.log, belong to a file name or an identifier.
const inFileName = /(?<=[\p{L}\p{N}]_+)\d+(?:[.-]\d+)*/gu;
// 0171/1234567 and +49 171/1234567, but not 012/2024.
const slash = /(?<=(?<![\d/])(?:0\d{2,5}|\+\d{1,3}[ -]?(?:\(0\) ?)?\d{2,5}) ?)\/(?= ?\d{2})(?! ?(?:19|20)\d\d(?!\d))/g;
export const findPhones = text => phonesIn(blank(text).replace(amount, zeros).replace(commaAmount, zeros).replace(inFileName, zeros).replace(slash, '-'))
  .map(({ index, text: { length } }) => ({ index, text: text.substr(index, length) }));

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
// Names as whole words in any letter case, the longest first.
function namePattern(names) {
  const parts = [...names].sort((a, b) => b.length - a.length).map(name => {
    const composed = name.normalize('NFC');
    const body = Array.from(composed, char => {
      if (/\s/.test(char)) return ' ';
      if (/['’]/.test(char)) return "['’]";
      if (/[-\u2010\u2011]/.test(char)) return '[-\u2010\u2011]';
      // Vowel signs are optional in Arabic and Hebrew.
      if (/(?=\p{L})[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(char)) return char + '\\p{M}*';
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
// Replaces addresses, cards and phone numbers first and names last, so that a name never splits an address or a marker.
export function redact(text, { names = [], emails = true, cards = true, phones = true } = {}) {
  let pieces = [{ text }];
  const mark = (find, marker) => {
    pieces = pieces.flatMap(piece => {
      if (piece.marker) return [piece];
      const result = [];
      let last = 0;
      for (const { index, text: value } of find(piece.text)) {
        if (index > last) result.push({ text: piece.text.slice(last, index) });
        result.push({ text: marker, marker: true });
        last = index + value.length;
      }
      if (last < piece.text.length) result.push({ text: piece.text.slice(last) });
      return result;
    });
  };
  if (emails) mark(findEmails, '[email]');
  if (cards) mark(findCards, '[card]');
  if (phones) mark(findPhones, '[phone]');
  if (names.length) {
    const pattern = namePattern(names);
    mark(value => Array.from(value.matchAll(pattern), match => ({ index: match.index, text: match[0] })), '[redacted]');
  }
  return pieces.map(piece => piece.text).join('');
}
