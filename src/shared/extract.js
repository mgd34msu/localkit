// Finds addresses, links, phone numbers, card numbers and other values in plain text.
// Each finder returns [{ index, text }] in order. They run in one pass, so a log of several MB stays fast. No page access.
import { UNSPACED } from './words.js';

// ---- Mail addresses ----

// Patterns that look behind them name a character first. Engines of 2024 look back from every position otherwise.
const mail = /@(?<=([\p{L}\p{M}\p{N}_.%+'’&-]+)@)((?:[\p{L}\p{N}_][\p{L}\p{M}\p{N}_-]*\.)+[\p{L}\p{N}][\p{L}\p{M}\p{N}-]*)/gu;
// "写信给bob@example.com谢谢": text of a script without spaces that touches a Latin address is not part of it.
const touchingBefore = new RegExp(`^.*[${UNSPACED}](?=[a-z\\d][\\w.%+'’&-]*$)`, 'isu');
const touchingAfter = new RegExp(`[${UNSPACED}](?<=\\.[a-z]{2,}.).*$`, 'isu');
// A drive or a network folder: the backslash behind it stands in front of a name.
const rootedPath = /(?:(?<![\p{L}\p{N}])[A-Za-z]:|(?<![^\s"'(<=])\\\\[\p{L}\p{N}_.$-]+)\\(?!\\)(?:[^\\\n"<>|,;:]+\\(?!\\))*$/u;
// A domain in capitals with a folder, as in "CORP\rnd\". JSON and source code have lines such as "NOTE\nSent to\n" too.
const domainPath = /(?<![^\s"'(<=])(?=[\p{N}_-]*\p{Lu})[\p{Lu}\p{N}_-]{2,}\\(?!\\)(?:[^\\\n"<>|,;:]+\\(?!\\))+$/u;
// Tells whether a position lies in a string in double quotation marks (1), in single ones or backticks (2), both or neither.
// A mark behind a letter or number is an inch sign or an apostrophe unless a string is open, and an apostrophe in front of
// a letter closes none. The text is read once, however many positions are asked for.
function quoteReader(text) {
  const changes = [0], states = [0];
  let double = false, single = '';
  for (const { 0: mark, index } of text.matchAll(/\\.|["'`\n]/g)) {
    if (mark.length > 1) continue;
    const opens = !/[\p{L}\p{N}]/u.test(text[index - 1] ?? '');
    if (mark === '\n') { double = false; single = ''; }
    else if (mark === '"') { if (double || opens) double = !double; }
    else if (!single) { if (opens) single = mark; }
    else if (mark === single && !/\p{L}/u.test(text[index + 1] ?? '')) single = '';
    changes.push(index + 1);
    states.push((double ? 1 : 0) | (single ? 2 : 0));
  }
  return (at) => {
    let low = 0, high = changes.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (changes[middle] <= at) low = middle;
      else high = middle - 1;
    }
    return states[low];
  };
}
// Whether a backslash in front of this position begins an escape, and not a name as in "DOMAIN\robert@corp.com".
function writtenBreak(text, at, quoted) {
  let slashes = 0;
  while (text[at - slashes - 1] === '\\') slashes++;
  if (!(slashes % 2)) return false;
  const start = at - slashes, before = text.slice(Math.max(0, start - 500), start);
  if (rootedPath.test(before + '\\')) return false;
  // Inside a quoted string, a single backslash behind capitals is far more often an escape than a folder.
  if (domainPath.test(before + '\\')) return quoted(start) > 0;
  // Behind punctuation or another escape, and anywhere inside a string in double quotation marks. In single ones,
  // "DOMAIN\robert" is a single word, and "Sent to\n" is not.
  return !/[\p{L}\p{N}_$.-]$/u.test(before) || /\\(?:[nrt]|u[\da-f]{4})[^\\\s]{0,40}$/i.test(before)
    || (quoted(start) & 1) > 0 || (quoted(start) & 2) > 0 && /['`][^'`\n]*\s[^\\\s'`]*$/.test(before);
}
export function findEmails(text) {
  const found = [];
  let last = 0, quotes;
  const quoted = (at) => (quotes ??= quoteReader(text))(at);
  for (const match of text.matchAll(mail)) {
    let local = match[1].slice(Math.max(0, match[1].length - (match.index - last)));
    // "see...bob@x.com" starts after the dots. Two dots belong to the address: some phone companies gave out such names.
    // The "n" in front of an address may belong to a line break written as \n.
    if (writtenBreak(text, match.index - local.length, quoted)) local = local.replace(/^[nrt](?=[\p{L}\p{N}])/u, '');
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
// The digits of an offset without a space, taken whole or not at all, also in front of the "/" of an interval. Four digits
// without a colon end at 14 hours, so that "-2026/01/05" is a date. Two digits are none in "-12/03/2026".
const HOURS = '(?:\\d{2}:\\d{2}(?!\\d)|(?:0\\d|1[0-4])\\d{2}(?!\\d)|\\d{2}(?![\\d-]|:\\d|/\\d{1,2}/\\d))';
const ZONE = `(?:Z\\b| ?(?:UTC|GMT)\\b|[+-]${HOURS}| [+-]${OFFSET})?`;
// Fractions of a second: up to nine digits after a full stop. After a comma only the three digits that log files write,
// because in a table the comma starts the next column. No fraction runs into a longer number such as 555-123-4567 or 612 345 678.
const NO_NUMBER = '(?!\\d|[./]\\d|-(?!(?:0\\d|1[0-2]):?\\d{2}(?!\\d))\\d|[ .()-]{1,3}\\d{3}[ .-]\\d{4}(?!\\d))';
const FRACTION = `(?:\\.\\d{1,9}${NO_NUMBER}|,\\d{3}${NO_NUMBER}(?![ ./-]{1,3}(?:\\d{6}|\\d+[ ./-]{1,3}\\d))(?!,\\S|[ \\t]*(?:[\\r\\n]|$)))?`;
// "10:30-11:30" after a space is a time range, so an offset with a minus sign needs seconds in front of it.
const clock = fraction => `(?:T\\d{2}:\\d{2}(?::\\d{2}${fraction})?(?!\\d)${ZONE}| \\d{2}:\\d{2}(?::\\d{2}${fraction}(?!\\d)${ZONE}|(?!\\d)(?:Z\\b| ?(?:UTC|GMT)\\b|\\+${HOURS}| \\+${OFFSET})?))`;
const ISO_DAY = '-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])';
const short = (separator, year) => `(?:(?:0?[1-9]|1[0-2])${separator}${DAY}|${DAY}${separator}(?:0?[1-9]|1[0-2]))${separator}${year}`;
const SLASHED = short('/', '(?:\\d{4}|\\d{2})'), LONG_YEAR = short('-', '\\d{4}'), SHORT_YEAR = short('-', '\\d{2}'), DASHED = `(?:${LONG_YEAR}|${SHORT_YEAR})`;
const TIME = '(?:[01]\\d|2[0-3])(?::[0-5]\\d(?::[0-5]\\d)?|\\.[0-5]\\d(?:\\.[0-5]\\d)?)';
// A hyphen may join two dates, or a date and a time. Longer rows such as 01-02-03-04-05 are not dates.
const ANY_DAY = `(?:\\d{4}${ISO_DAY}|${SLASHED}|${DASHED})`;
// The time behind a date written year first, with its zone. A date may be joined to it by "/" or "-".
const WITH_TIME = '(?:[T ]\\d{2}:\\d{2}(?::\\d{2}(?:[.,]\\d+)?)?(?:Z|[+-]\\d{2}(?::?\\d{2})?)?)';
const date = new RegExp([
  `(?<!\\d)\\d{4}${ISO_DAY}(?!\\d)${clock(FRACTION)}?`,
  // A slash may join a date written year first, also one with a time, and one written otherwise: 2024-01-05/12/03/2026.
  `(?:(?<!\\d|\\d/)|(?<=(?<!\\d)\\d{4}${ISO_DAY}${WITH_TIME}?/))${SLASHED}(?!\\d|/\\d)`,
  `(?:(?<!\\d|\\d[/-])|(?<=(?<!\\d|\\d-)${ANY_DAY}-)|(?<=(?<!\\d)\\d{4}${ISO_DAY}${WITH_TIME}-))${LONG_YEAR}(?!\\d)`,
  `(?:(?<!\\d|\\d[/-])|(?<=(?<!\\d|\\d-)${SHORT_YEAR}-))${SHORT_YEAR}(?!\\d|/\\d|-(?!${ANY_DAY}(?!\\d|-\\d)|${TIME})\\d)`,
  `\\b${MONTH}\\s+${DAY}(?:st|nd|rd|th)?,?\\s+\\d{4}\\b`,
  `(?<!\\d)${DAY}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH},?\\s+\\d{4}\\b`,
].join('|'), 'gi');
export const findDates = text => Array.from(text.matchAll(date), match => ({ index: match.index, text: match[0] }));

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const lastDay = (year, month) => new Date(Date.UTC(year % 400 + 2000, month, 0)).getUTCDate();
// What may follow a date on the same line: a time as in "1/5/2026, 2:30 PM" or "January 5, 2026 at 14:30", then AM or PM,
// then a zone. Or a time range such as "2:00 – 3:30 PM EST". Browsers write a narrow space in front of PM.
const SPACE = '[ \\u00a0\\u202f]';
const HALF = `${SPACE}?[ap](?:m\\b|\\.${SPACE}?m\\b\\.?)`;
const MINUTES = ':[0-5]\\d(?::[0-5]\\d)?';
const RANGE = `${SPACE}?(?:[-\\u2010-\\u2015\\u2212]|(?:to|until|till)\\b)${SPACE}?`;
const timeBehind = new RegExp(`^,?${SPACE}(?:(?:at|from)${SPACE})?((?:[01]?\\d|2[0-3])${MINUTES}(?:\\.\\d{1,9})?(?![\\d:]|\\.\\d)|(?:0?\\d|1[0-2])(?=(?:${RANGE}\\d\\d?(?:${MINUTES})?)?${HALF}))`, 'i');
const halfBehind = new RegExp('^' + HALF.replace('[ap]', '([ap])'), 'i');
const rangeBehind = new RegExp(`^${RANGE}((?:[01]?\\d|2[0-4])${MINUTES}(?![\\d:]|\\.\\d)|\\d\\d?(?=${HALF}))`, 'i');
const zoneBehind = new RegExp(`^(?:${SPACE}?(?:Z|UTC|GMT)\\b|${SPACE}?[+\\u2212-]${OFFSET}(?!:\\d))`, 'i');
// "UTC+2" and "GMT+0100", but not the time range "10:30 UTC-11:30 UTC".
const offsetBehind = new RegExp(`^(?:[+\\u2212\\u2013-](?:0?\\d|1[0-4])(?::?(?:00|15|30|45))?|${SPACE}[+\\u2212-]${OFFSET})(?![\\d:]|${SPACE}?(?:UTC|GMT)\\b)`, 'i');
// The hours of the abbreviations that RFC 5322 defines for the dates of mails. Others are only pointed out: BST and IST,
// for example, have several meanings. "est" and "cat" are also words, so small letters count behind AM or PM only.
const MAIL_ZONES = { UT: 0, EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7 };
const NAMES = 'UT|[ECMP][SD]?T|CES?T|MES?Z|MEST|EES?T|WES?T|BST|IST|MSK|TRT|AK[SD]T|A[SD]T|H[SD]?T|N[SD]T|SST|JST|KST|HKT|SGT|PHT|ICT|WIB|WITA?|MYT|PKT|NPT|GST|AE[SD]?T|AC[SD]?T|AWS?T|NZ[SD]?T|SAST|WAT|EAT|CAT|BRT|ART|CLS?T|COT|PET|VET';
const WORDS = 'west|wet|ist|wit|eat|cat|art|cot|pet|vet|act|ht';
const PLACE = '(?:Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific|Etc)/[A-Za-z][\\w/+-]*';
const CALLED = '(?:[A-Z][a-z]+ ){1,3}(?:Standard|Daylight|Summer) Time|(?:US )?(?:Eastern|Central(?: European)?|Mountain|Pacific|Atlantic) Time';
const named = names => new RegExp(`^,?${SPACE}?[(\\[]?(${names})(?![\\w/])[)\\]]?`);
const nameBehind = named(`${NAMES}|${PLACE}|${CALLED}`), smallNameBehind = named(`(?!(?:${WORDS})(?!\\w))(?:${NAMES.toLowerCase()})`);
const minutesOf = time => { const [hour, minute = 0] = time.split(':').map(Number); return hour * 60 + minute; };

// Reads the time behind a date that ends at the given place. written is the time and the zone that findDates()
// took along. Gives { end, clock: [hour, minute, second] or null, zone, foreign, twofold }: where the text of the time ends,
// "Z", "UTC" or an offset such as "-05:00", whether a zone was found that has no known offset, and whether the offset
// could also be the end of a time range.
function readTime(all, end, written) {
  const behind = pattern => pattern.exec(all.slice(end, end + 40));
  const next = pattern => { const match = behind(pattern); end += match?.[0].length ?? 0; return match; };
  const time = (written || next(timeBehind))?.[1];
  if (!time) return { end, clock: null, zone: '' };
  let [hour, minute = 0, second = 0] = time.split(':').map(part => Math.floor(part)), zone = written?.[2] || '', foreign = false, twofold = false;
  // "10:30:00-11:30 AM", "10:30:00-11:30:00" and "10:30:00-11:30" are time ranges. No zone is 11:30 behind.
  if (/^-\d\d:\d\d$/.test(zone) && (!zoneBehind.test(zone) || behind(/^:\d/) || behind(halfBehind))) { end -= zone.length; zone = ''; }
  const readHalf = () => next(halfBehind)?.[1].toLowerCase();
  // 12:15 AM is 00:15. 14:30 PM means 14:30.
  const inHalf = (hours, half) => half && hours <= 12 ? hours % 12 + (half === 'p' ? 12 : 0) : hours;
  const readZone = (half, afterRange) => {
    const start = end, sign = next(zoneBehind)?.[0].replace('\u2212', '-');
    if (sign) {
      const offset = sign.trim(), spaced = sign !== offset;
      if (afterRange || !/^-\d\d:/.test(offset)) return offset;
      // An offset with a minus sign looks like the end of a time range. It is no end if it comes before the start, and
      // " -05:00" is how programs write an offset. A night such as 22:00-06:00 and an early 04:30 -05:00 can be both.
      const later = minutesOf(offset.slice(1)) - (hour * 60 + minute);
      if (!behind(halfBehind) && (time.length > 5 || later < 0 || spaced && offset[1] === '0')) {
        twofold = time.length <= 5 && (later >= 0 || !spaced && later + 1440 <= 720);
        return offset;
      }
      end = start;
    }
    const name = (next(nameBehind) || half && next(smallNameBehind))?.[1];
    if (!name) return '';
    const hours = MAIL_ZONES[name.toUpperCase()];
    foreign = hours === undefined;
    return foreign ? '' : (hours < 0 ? '-0' : '+0') + Math.abs(hours);
  };
  if (!zone) {
    const half = readHalf();
    hour = inHalf(hour, half);
    zone = readZone(half);
    const last = zone || foreign ? null : next(rangeBehind)?.[1];
    if (last) {
      const lastHalf = readHalf(), lastHour = Number(last.split(':')[0]);
      // In "2:00 – 3:30 PM" both times are in the afternoon. "9:00 – 5:00 PM" begins in the other half of the day.
      if (lastHalf && !half && hour >= 1 && hour <= 12 && lastHour >= 1 && lastHour <= 12) {
        hour = inHalf(hour, lastHalf);
        if (hour * 60 + minute > inHalf(lastHour, lastHalf) * 60 + minutesOf(last) % 60) hour = (hour + 12) % 24;
      }
      zone = readZone(half || lastHalf, true);
    }
  }
  if (/^(?:UTC|GMT)$/i.test(zone)) zone = next(offsetBehind)?.[0].trim().replace(/[\u2212\u2013]/, '-') || zone;
  return { end, clock: [hour, minute, second], zone, foreign, twofold };
}

// Reads the dates that findDates() finds, with the time behind them. Each is { index, text, day: '2026-01-31',
// time: '14:30:00' or null, instant }. A date with a time and a zone, such as 2026-01-05T14:30:00Z, has its moment as a
// Date in instant.
// 03/04/2026 is March 4, unless another date in the text, such as 31/12/2026, shows that the day comes first.
// skipped lists the texts that no calendar has, such as 2026-02-30. unclear is one that can be read both ways, if any.
// unzoned is one whose zone is left out of the time, such as 10:30 CET, and shifted one whose offset could also be the
// end of a time range, such as 04:30 -05:00, if any.
export function readDates(all) {
  const found = findDates(all).map(entry => ({ ...entry, date: entry.text, short: /^(\d{1,2})[/-](\d{1,2})[/-](\d+)$/.exec(entry.text)?.slice(1).map(Number) }));
  const shorts = found.flatMap(entry => entry.short ? [entry.short] : []);
  const dayLeads = shorts.some(([a, b]) => a > 12 && b <= 12), monthLeads = shorts.some(([a, b]) => b > 12 && a <= 12);
  const dayFirst = dayLeads && !monthLeads;
  const dates = [], skipped = [];
  let unzoned, shifted;
  for (const { index, date, short } of found) {
    let year, month, day;
    if (short) {
      const [a, b, last] = short, swap = a > 12 || dayFirst && b <= 12;
      [day, month] = swap ? [a, b] : [b, a];
      year = last > 99 ? last : last + (last < 70 ? 2000 : 1900);
    } else if (/^\d{4}-/.test(date)) [year, month, day] = date.slice(0, 10).split('-').map(Number);
    else {
      month = MONTHS.indexOf(date.match(/[a-z]{3}/i)[0].toLowerCase()) + 1;
      year = Number(date.match(/\d{4}$/)[0]);
      day = Number(date.slice(0, -4).match(/\d+/)[0]);
    }
    // findDates() takes the time and the zone along only where they are written the ISO way.
    const written = /^\d{4}-/.test(date) ? /^[T ](\d\d:\d\d(?::\d\d)?)(?:[.,]\d+)?\s*(.*)$/.exec(date.slice(10)) : null;
    const { end, clock, zone, foreign, twofold } = readTime(all, index + date.length, written);
    const text = all.slice(index, end).trimEnd(), [hour, minute, second] = clock || [0, 0, 0];
    const dayExists = year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= lastDay(year, month);
    if (!dayExists || hour > 23 || minute > 59 || second > 59) { skipped.push(text); continue; }
    const two = value => String(value).padStart(2, '0');
    const entry = { index, text, day: `${String(year).padStart(4, '0')}-${two(month)}-${two(day)}`, time: clock && `${two(hour)}:${two(minute)}:${two(second)}`, instant: null };
    if (zone) {
      const [, sign, hours = 0, minutes = 0] = /^([+-])(\d\d?):?(\d\d)?$/.exec(zone) || [];
      const shift = (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes));
      entry.instant = new Date(Date.parse(`${entry.day}T${entry.time}Z`) - shift * 60000);
      if (!/^\d/.test(entry.instant.toISOString())) { skipped.push(text); continue; }
    }
    if (foreign) unzoned ??= text;
    if (twofold) shifted ??= text;
    dates.push(entry);
  }
  const unclear = dayLeads === monthLeads ? found.find(({ short }) => short && short[0] <= 12 && short[1] <= 12 && short[0] !== short[1])?.text : undefined;
  return { dates, skipped, unclear, unzoned, shifted };
}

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
const reference = /(?:^|[^\p{L}])(?:(?<!\bto\s+)orders?|tickets?|invoices?|(?<!\b(?:in|any|no|this|that|which|either|each|every|most|some|all|worst|best)\s+)cases?|ref(?:erence)?|serial|(?<!\b(?:caller|contact|phone|mobile|whats ?app|viber|sms|fax)[\s_-]*)id|sku|tracking|part|item)[\s\0:#.,-]*(?:(?:no|nr|numbers?|id)[\s\0:#.,-]*)?$/iu;
const tradeNumber = /(?:^|[^\p{L}])(?:isbn|ean|upc|gtin)(?:[ -]?1[0-4])?[\s\0:#.,-]*(?:(?:no|nr|numbers?)[\s\0:#.,-]*)?$/iu;
const inFront = (text, index) => text.slice(Math.max(0, index - 60), index);
// How many groups at the start of a row belong to such a number. An order number is one plain row of digits: "Tickets: 030 12345678"
// and "orders 01712345678" are phone numbers. Numbers of books and goods are written in groups, but have a fixed length.
function referenceGroups(before, groups) {
  // "order 1234 0171 1234567" is a short order number and a phone number.
  if (reference.test(before)) return /^[1-9]\d{6}/.test(groups[0].digits) || /^[1-9]\d{3}/.test(groups[0].digits) && /^0[1-9]\d/.test(groups[1]?.digits) ? 1 : 0;
  if (!tradeNumber.test(before)) return 0;
  // "ISBN 555-123-4567": ten digits written like a phone number that are no ISBN by their check digit are one.
  const isbn = /isbn[^\p{L}]*(?:(?:no|nr|numbers?)[^\p{L}]*)?$/iu.test(before);
  const isPhone = count => {
    const value = groups.slice(0, count).map(group => group.digits);
    const digits = value.join(''), shape = value.map(group => group.length).join('-');
    return digits.length === 10 && (NORTH_AMERICA.test(shape) || count === 1) && !(isbn && Array.from(digits).reduce((sum, digit, i) => sum + digit * (10 - i), 0) % 11 === 0);
  };
  let digits = '', found = 0;
  for (let i = 0; i < groups.length && digits.length < 14; i++) {
    digits += groups[i].digits;
    if ([8, 9, 10, 12, 13, 14].includes(digits.length) && !(found && /^0/.test(groups[i].digits) && groups[i].digits.length > 1)) found = i + 1;
  }
  return isPhone(found) ? 0 : found;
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
// The rest of a phone number, which shows that the digits in front of it are no amount unless they are round thousands: "8 916 123-45-67",
// "91 123 45 67", "10 123 456 78" and "1 800 555 0199", with a fixed space behind the first group. Four digits behind a hyphen
// count only after two such groups, as in "1 800 555-0199": "2 500-3500 €" is a range of amounts.
const PHONE_TAIL = '[-\\u2011–]\\d\\d[-\\u2011–]\\d\\d(?!\\d)|(?<=\\d(?:[ \\u00a0\\u2009\\u202f]\\d{3}){2})[-\\u2011–]\\d{4}(?!\\d)|(?:[ \\u00a0\\u2009\\u202f]\\d{3})*[ \\u00a0\\u2009\\u202f]\\d\\d(?![\\p{L}\\p{N}]|[.,]\\d)|[ \\u00a0\\u2009\\u202f]\\d{3}[ \\u00a0\\u2009\\u202f-]\\d{4}(?!\\d)';
// Nor is there an amount in a number that began with "+": "+34 612 345 678".
const fixedAmount = new RegExp(`(?<!\\p{N})(?=[1-9])(?<!\\+\\d[\\d \\u00a0\\u2009\\u202f]{0,18})(?<![\\p{N}.,]|[+(]\\d*|(?:\\+\\d+|\\(\\d+\\)|(?<!\\d)0\\d*|\\d(?=[\\u00a0\\u2009\\u202f]))[ \\u00a0\\u2009\\u202f.-])[1-9](?:`
  + '\\d{0,2}(?:([\\u2009\\u202f])\\d{3})(?:\\1\\d{3})*|\\d?(?:\\u00a0\\d{3})+|\\d{0,2}(?:\\u00a0\\d{3})+'
  + `(?=[.,]\\d{1,2}(?!\\d)|[ \\u00a0\\u2009\\u202f]?(?:${CURRENCY}|${UNIT})))(?:[.,]\\d+)?(?![\\u00a0\\u2009\\u202f]?\\d|(?<![\\u00a0\\u2009\\u202f]000)(?:${PHONE_TAIL}))`, 'gu');
// 1,234.50 as in "1,234.50 0171 1234567".
const commaAmount = /(?<![\d.,])\d{1,3}(?:,\d{3})+\.\d{1,2}(?![\d.])/g;
// A line break or tab written as \n or \t in JSON, source code and logs.
const writtenOut = /\\(?:[nrt]|u[\da-f]{4}|x[\da-f]{2})/gi;
// Digits after an underscore, as in file_202401051030.log, belong to a file name or an identifier.
const inFileName = /\d(?<=[\p{L}\p{N}]_+\d)\d*(?:[.-]\d+)*/gu;
// 0171/1234567 and +49 171/1234567, but not 012/2024.
const slash = /\/(?<=(?<![\d/])(?:0\d{2,5}|\+\d{1,3}[ -]?(?:\(0\) ?)?\d{2,5}) ?\/)(?= ?\d{2})(?! ?(?:19|20)\d\d(?!\d))/g;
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
