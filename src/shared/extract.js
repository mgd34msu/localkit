// Finds addresses, links, phone numbers, card numbers and other values in plain text.
// Each finder returns [{ index, text }] in order. They run in one pass, so a log of several MB stays fast. No page access.
import { UNSPACED } from './words.js';

// ---- Mail addresses ----

// Patterns that look behind them name a character first. Engines of 2024 look back from every position otherwise.
const mailDomain = /(?:[\p{L}\p{N}_][\p{L}\p{M}\p{N}_-]*\.)+[\p{L}\p{N}][\p{L}\p{M}\p{N}-]*/u;
const mail = new RegExp(`@(?<=([\\p{L}\\p{M}\\p{N}_.%+'’&-]+)@)(${mailDomain.source})`, 'gu');
// "写信给bob@example.com谢谢": text of a script without spaces that touches a Latin address is not part of it.
const touchingBefore = new RegExp(`^.*[${UNSPACED}](?=[a-z\\d][\\w.%+'’&-]*$)`, 'isu');
const touchingAfter = new RegExp(`[${UNSPACED}](?<=\\.[a-z]{2,}.).*$`, 'isu');
// logo@2x.png and brief@final.pdf are files. None of these endings is one of a domain.
export const fileEnding = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff?|hei[cf]|apng|psd|css|js|mjs|json|html?|pdf|txt|csv|docx?|xlsx?|pptx?|mp[34]|wav|webm|mkv|woff2?|ttf|otf)$/i;
// A drive or a network folder: the backslash behind it stands in front of a name.
const rootedPath = /(?:(?<![\p{L}\p{N}])[A-Za-z]:|(?<![^\s"'(<=])\\\\[\p{L}\p{N}_.$-]+)\\(?!\\)(?:[^\\\n"<>|,;:]+\\(?!\\))*$/u;
// A domain in capitals with a folder, as in "CORP\rnd\". JSON and source code have lines such as "NOTE\nSent to\n" too.
const domainPath = /(?<![^\s"'(<=])(?=[\p{N}_-]*\p{Lu})[\p{Lu}\p{N}_-]{2,}\\(?!\\)(?:[^\\\n"<>|,;:]+\\(?!\\))+$/u;
// Tells whether a position lies in a string in double quotation marks or of a program (1), in single ones or backticks (2), both or neither.
// A mark behind a letter or number is an inch sign or an apostrophe unless a string is open or the letters are those that
// programs write in front of one, as in f"..." and b'...', and an apostrophe in front of
// a letter closes none. The text is read once, however many positions are asked for.
const stringPrefix = /(?<![\p{L}\p{N}_])(?:[bfru]{1,2}|L|u8)$/iu;
function quoteReader(text) {
  const changes = [0], states = [0];
  let double = false, single = '', coded = false;
  for (const { 0: mark, index } of text.matchAll(/\\.|["'`\n]/g)) {
    if (mark.length > 1) continue;
    const prefixed = /[\p{L}8]/u.test(text[index - 1] ?? '') && stringPrefix.test(text.slice(Math.max(0, index - 4), index)) && !/^'s\b/.test(text.slice(index, index + 3));
    const opens = prefixed || !/[\p{L}\p{N}]/u.test(text[index - 1] ?? '');
    if (mark === '\n') { double = false; single = ''; }
    else if (mark === '"') { if (double || opens) double = !double; }
    else if (!single) { if (opens) { single = mark; coded = prefixed; } }
    else if (mark === single && !/\p{L}/u.test(text[index + 1] ?? '')) single = '';
    changes.push(index + 1);
    states.push((double || single && coded ? 1 : 0) | (single ? 2 : 0));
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
  // In "DRIVE C:\nbob@x.com", a line ends behind the name of the drive. "C:\nbob@x.com" is the path of a file.
  if (rootedPath.test(before + '\\')) return /[^"'`][A-Za-z]:$/.test(before) && quoted(start) > 0;
  // Inside a quoted string, a single backslash behind capitals is far more often an escape than a folder.
  if (domainPath.test(before + '\\')) return quoted(start) > 0;
  // Behind punctuation or another escape, and anywhere inside a string in double quotation marks. In single ones,
  // "DOMAIN\robert" is a single word, and "Sent to\n" is not.
  return !/[\p{L}\p{N}_$.-]$/u.test(before) || /\\(?:[nrt]|u[\da-f]{4})[^\\\s]{0,40}$/i.test(before)
    || (quoted(start) & 1) > 0 || (quoted(start) & 2) > 0 && /['`][^'`\n]*\s[^\\\s'`]*$/.test(before);
}
// "a@example.org-b.c@example.net": the end of the first domain is the name of the next address. user@db.example.com@gateway, as used for
// logins through another computer, has a complete domain. "dev" and "shop" are endings too, but more often names in front of one, so
// a domain is not cut there. No ending has a hyphen.
const completeDomain = new RegExp('\\.(?:(?!xn--)\\p{L}{2}|xn--[a-z\\d]+|com|org|net|edu|gov|mil|int|info|biz|name|pro|mobi|app|dev|cloud|online|site|website|shop|store|blog|tech|digital|email|agency|studio|media|news|world|group|team|company|'
  + 'solutions|services|systems|network|software|xyz|club|life|live|space|top|internal|intranet|intra|local|localdomain|localhost|lan|home|corp|private|arpa|example|test|invalid)$', 'iu');
const domainBeforeName = new RegExp('^(?:(.+\\.(?:com|org|net|edu|gov|info|biz)(?:\\.[a-z]{2})?)|(.+\\.(?:xn--[a-z\\d]+|ac|ae|ai|ar|at|au|be|br|ca|ch|cl|cn|co|cz|de|dk|ee|es|eu|fi|fr|gr|hk|hu|ie|il|in|io|is|it|jp|kr|lt|lu|lv|me|mx|nl|no|nz|pl|pt|ro|ru|se|sg|si|sk|tr|tv|tw|ua|uk|us|za))'
  + '|(.+\\.[^.-]{2,})(?=-[^.]*$))[._-]', 'i');
// Two parts with a hyphen or underscore behind .org or .co.uk: jane.do is a name there, although .do is an ending. No domain has "net_", but
// db.net-ops.de is one.
const clearName = /^(.+\.(?:(?:com|org|edu|gov)(?:\.[a-z]{2})?|(?:co|ac)\.[a-z]{2}|(?:[a-z]{2}|net|xn--[a-z\d]+)(?=_)))[-_][^.]+\.[^.]+$/i;
const nextName = /[\p{L}\p{N}_.%+'’&-]{0,64}@/uy, domainAt = new RegExp(mailDomain, 'uy');
// How much of a domain is left when a second address follows, whose name may go on behind the domain, as in bob@example.org-ann+shop@example.net.
// An IP address behind the @ is a gateway.
function withoutNextName(text, end, domain) {
  nextName.lastIndex = end;
  const name = nextName.exec(text)?.[0];
  if (!name) return domain;
  domainAt.lastIndex = end + name.length;
  const [next] = domainAt.exec(text) ?? [];
  if (!next || /\.\d+$/.test(next) || fileEnding.test(next)) return domain;
  const parts = clearName.exec(domain) ?? (completeDomain.test(domain) ? null : domainBeforeName.exec(domain));
  return parts ? parts[1] ?? parts[2] ?? parts[3] : domain;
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
    if (/[@_%+'’&]/.test(text[match.index + 1 + domain.length] ?? '')) domain = withoutNextName(text, match.index + 1 + domain.length, domain);
    while (/-$/.test(domain)) domain = domain.slice(0, -1);
    const index = match.index - local.length;
    last = match.index + 1 + domain.length;
    // react@18.2.0 is a package version, not an address.
    if (!local || !domain.includes('.') || fileEnding.test(domain) || /\.\d+$/.test(domain) && !IPV4_ONLY.test(domain)) continue;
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
// without a colon end at 14 hours, so that "-2026/01/05" is a date. Two digits are none in "-12/03/2026". No zone is 11:30 behind,
// so "10:30:00-11:30" is a time range, as is "10:30:00-11:30:00".
const HOURS = '(?:\\d{2}:\\d{2}(?!\\d)|(?:0\\d|1[0-4])\\d{2}(?!\\d)|\\d{2}(?![\\d-]|:\\d|/\\d{1,2}/\\d))';
const ZONE = `(?:Z\\b| ?(?:UTC|GMT)\\b|(?:\\+|-(?!\\d\\d:\\d\\d:\\d)(?=${OFFSET}|\\d\\d(?!:?\\d)))${HOURS}| [+-]${OFFSET}(?!:\\d))?`;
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
const NAMES = 'UT|[ECMP][SD]?T|CES?T|MES?Z|MES?T|EES?T|WES?T|BST|IST|MSK|TRT|AK[SD]T|A[SD]T|H[SD]?T|N[SD]T|SST|JST|KST|HKT|SGT|PHT|ICT|WIB|WITA?|MYT|PKT|NPT|GST|AE[SD]?T|AC[SD]?T|AWS?T|NZ[SD]?T|SAST|WAT|EAT|CAT|BRT|ART|CLS?T|COT|PET|VET';
const WORDS = 'west|wet|met|ist|wit|eat|cat|art|cot|pet|vet|act|ht';
const PLACE = '(?:Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific|Etc)/[A-Za-z][\\w/+-]*';
const CALLED = '(?:[A-Z][a-z]+ ){1,3}(?:Standard|Daylight|Summer) Time|(?:US )?(?:Eastern|Central(?: European)?|Mountain|Pacific|Atlantic) Time';
const named = names => new RegExp(`^,?${SPACE}?[(\\[]?(${names})(/(?:${names}))?(?![\\w/])[)\\]]?`);
const nameBehind = named(`${NAMES}|${PLACE}|${CALLED}`), smallNameBehind = named(`(?!(?:${WORDS})(?!\\w))(?:${NAMES.toLowerCase()})`);
// "+5:30", "+05" and "+10" are offsets too. "+5", "+1230" and "-1130" are only pointed out: no zone has the last two today.
const shortOffset = new RegExp(`^${SPACE}?(\\+(?:\\d:(?:00|15|30|45)|(?:0\\d|1[0-4])(?!${SPACE}?[\\p{L}%])))(?![\\d:]|[ .-]?\\d)`, 'u');
const oddOffset = new RegExp(`^${SPACE}?(?:\\+\\d(?!${SPACE}?[\\p{L}%])|\\+(?:\\d|1[0-4]):[0-5]\\d|[+\\u2212-](?:0\\d|1[0-4])[0-5]\\d)(?![\\d:]|[ .-]?\\d)`, 'u');
// The length of a range from `start`, in minutes of the day, to a time such as "3:30". Without AM or PM it ends at the next
// such time after the start: "2:00 PM – 3:30" and "9:00 – 5:00" are 90 minutes and 8 hours, "22:00 – 06:00" 8 hours.
// "00:00 – 24:00" is the whole day and "00:00 – 12:00" half of it. `shift` is how many minutes the clocks at the end are ahead.
function rangeLength(start, last, half, lastHalf, shift = 0) {
  const [hours, rest] = [Math.floor(minutesOf(last) / 60), minutesOf(last) % 60], open = !lastHalf && hours > 0 && hours <= 12 && (half || start < 780);
  const until = (lastHalf && hours <= 12 ? hours % 12 + (lastHalf === 'p' ? 12 : 0) : hours) * 60 + rest, day = open ? 720 : 1440, from = (start + shift + 2880) % 1440;
  return ((until - from) % day + day) % day || (until === from ? null : day);
}
const minutesOf = time => { const [hour, minute = 0] = time.split(':').map(Number); return hour * 60 + minute; };

// The minutes of an offset such as "-05:00", "+5" or "UTC".
function offsetMinutes(zone) {
  const [, sign, hours = 0, minutes = 0] = /^([+-])(\d\d?):?(\d\d)?$/.exec(zone) || [];
  return (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes));
}

// Reads the time behind a date that ends at the given place. written is the time and the zone that findDates()
// took along. Gives { end, clock: [hour, minute, second] or null, minutes, zone, foreign, twofold, endless }: where the text of the
// time ends, the length of a time range, "Z", "UTC" or an offset such as "-05:00", whether a zone was found that has no known offset, and whether the offset
// could also be the end of a time range. endless says that a range has no length, because its ends stand in different zones
// and not both offsets are known.
function readTime(all, end, written) {
  const behind = pattern => pattern.exec(all.slice(end, end + 40));
  const next = pattern => { const match = behind(pattern); end += match?.[0].length ?? 0; return match; };
  const time = (written || next(timeBehind))?.[1];
  if (!time) return { end, clock: null, zone: '' };
  let [hour, minute = 0, second = 0] = time.split(':').map(part => Math.floor(part)), zone = written?.[2] || '', foreign = false, twofold = false, minutes = null, half;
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
    const short = next(shortOffset)?.[1];
    if (short) return short;
    const [, name, second] = next(nameBehind) || half && next(smallNameBehind) || [];
    if (!name) { foreign = Boolean(next(oddOffset)); return ''; }
    // EST/EDT depends on the day of the year.
    const hours = second ? undefined : MAIL_ZONES[name.toUpperCase()];
    foreign = hours === undefined;
    return foreign ? '' : (hours < 0 ? '-0' : '+0') + Math.abs(hours);
  };
  if (!zone) {
    half = readHalf();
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
      minutes = rangeLength(hour * 60 + minute, last, half, lastHalf);
      zone = readZone(half || lastHalf, true);
    }
  }
  const withOffset = zone => /^(?:UTC|GMT)$/i.test(zone) && next(offsetBehind)?.[0].trim().replace(/[\u2212\u2013]/, '-') || zone;
  zone = withOffset(zone);
  let endless = false;
  // "10:30 UTC - 11:30 UTC" and "10:30 UTC - 11:30 PST": a zone stands behind both times.
  const last = minutes === null && !twofold && (zone || foreign) && behind(rangeBehind);
  if (last) {
    const known = [zone, foreign], back = end;
    end += last[0].length;
    foreign = false;
    const lastHalf = readHalf(), before = end, own = withOffset(readZone(lastHalf, true));
    if (own ? zone : !foreign || known[1] && all.slice(0, back).endsWith(all.slice(before, end).trim())) minutes = rangeLength(hour * 60 + minute, last[1], half, lastHalf, own ? offsetMinutes(own) - offsetMinutes(zone) : 0);
    else endless = true;
    [zone, foreign] = known;
  }
  return { end, clock: [hour, minute, second], minutes, zone, foreign, twofold, endless };
}

// Reads the dates that findDates() finds, with the time behind them. Each is { index, text, day: '2026-01-31',
// time: '14:30:00' or null, minutes: the length of a time range or null, instant }. A date with a time and a zone, such as 2026-01-05T14:30:00Z, has its moment as a
// Date in instant.
// 03/04/2026 is March 4, unless another date in the text, such as 31/12/2026, shows that the day comes first.
// skipped lists the texts that no calendar has, such as 2026-02-30. unclear is one that can be read both ways, if any.
// unzoned is one whose zone is left out of the time, such as 10:30 CET, and shifted one whose offset could also be the
// end of a time range, such as 04:30 -05:00, if any. endless is a time range without a length, such as 10:30 UTC - 11:30 CET.
export function readDates(all) {
  const found = findDates(all).map(entry => ({ ...entry, date: entry.text, short: /^(\d{1,2})[/-](\d{1,2})[/-](\d+)$/.exec(entry.text)?.slice(1).map(Number) }));
  const shorts = found.flatMap(entry => entry.short ? [entry.short] : []);
  const dayLeads = shorts.some(([a, b]) => a > 12 && b <= 12), monthLeads = shorts.some(([a, b]) => b > 12 && a <= 12);
  const dayFirst = dayLeads && !monthLeads;
  const dates = [], skipped = [];
  let unzoned, shifted, endless;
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
    const { end, clock, minutes = null, zone, foreign, twofold, endless: isEndless } = readTime(all, index + date.length, written);
    const text = all.slice(index, end).trimEnd(), [hour, minute, second] = clock || [0, 0, 0];
    const dayExists = year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= lastDay(year, month);
    if (!dayExists || hour > 23 || minute > 59 || second > 59) { skipped.push(text); continue; }
    const two = value => String(value).padStart(2, '0');
    const entry = { index, text, day: `${String(year).padStart(4, '0')}-${two(month)}-${two(day)}`, time: clock && `${two(hour)}:${two(minute)}:${two(second)}`, minutes, instant: null };
    if (zone) {
      entry.instant = new Date(Date.parse(`${entry.day}T${entry.time}Z`) - offsetMinutes(zone) * 60000);
      if (!/^\d/.test(entry.instant.toISOString())) { skipped.push(text); continue; }
    }
    if (foreign) unzoned ??= text;
    if (twofold) shifted ??= text;
    if (isEndless) endless ??= text;
    dates.push(entry);
  }
  const unclear = dayLeads === monthLeads ? found.find(({ short }) => short && short[0] <= 12 && short[1] <= 12 && short[0] !== short[1])?.text : undefined;
  return { dates, skipped, unclear, unzoned, shifted, endless };
}

// ---- Bank account, card and phone numbers ----

// How long an IBAN is in each country, so that the words behind it are not taken for a part of it.
export const IBAN_LENGTHS = Object.fromEntries('AD24 AE23 AL28 AT20 AZ28 BA20 BE16 BG22 BH22 BI27 BR29 BY28 CH21 CR22 CY28 CZ24 DE22 DJ27 DK18 DO28 EE20 EG29 ES24 FI18 FK18 FO18 FR27 GB22 GE22 GI23 GL18 GR27 GT28 HN28 HR21 HU28 IE22 IL23 IQ23 IS26 IT27 JO30 KW30 KZ20 LB28 LC32 LI21 LT20 LU20 LV21 LY25 MC27 MD24 ME22 MK19 MN20 MR27 MT31 MU30 NI28 NL18 NO15 OM23 PK24 PL28 PS29 PT25 QA29 RO24 RS22 RU33 SA24 SC31 SD18 SE24 SI19 SK24 SM27 SO23 ST25 SV28 TL23 TN24 TR26 UA29 VA22 VG24 XK20 YE30'
  .split(' ').map(entry => [entry.slice(0, 2), Number(entry.slice(2))]));
// "at", "is", "no", "it" and "do" are words too: "at 10 Park Road on Monday" has the length of an account in Austria and by chance its
// check digits. So these countries need digits where their accounts have them, and the others at least six behind the check digits.
const DIGITS_ONLY = new Set('AE AT BA BE BI CR CZ DE DJ DK EE EG ES FI FO GL HR HU IL IS LT LY ME MN MR NO PL PT RS SD SE SI SK SO ST TL TN VA XK'.split(' '));
const ACCOUNT_DIGITS = { AL: /^\d{8}/, BY: /^.{4}\d{4}/, DO: /^.{4}\d{20}/, IT: /^[A-Z]\d{10}/i };
const isAccountLike = (country, value) => DIGITS_ONLY.has(country) ? /^\d+$/.test(value) : (ACCOUNT_DIGITS[country]?.test(value) ?? true) && digitsOf(value).length > 5;
const accountStart = /(?<![\p{L}\p{N}])[A-Z]{2} ?\d{2}(?=[ \u00a0\u202f-]{0,2}[A-Z\d])/giu;
// Whether an IBAN in capitals and without spaces has the right check digits
export function hasAccountCheck(value) {
  let remainder = 0;
  for (const char of value.slice(4) + value.slice(0, 4)) remainder = Number(String(remainder) + parseInt(char, 36)) % 97;
  return remainder === 1;
}
// International bank account numbers (IBAN) with the right check digits, or written in groups of four, or behind the word "IBAN".
export function findAccounts(text) {
  const found = [], source = text.replace(writtenOut, zeros);
  let last = 0;
  for (const { 0: head, index } of source.matchAll(accountStart)) {
    const country = head.slice(0, 2).toUpperCase(), size = IBAN_LENGTHS[country];
    if (index < last || !size) continue;
    const row = source.slice(index, index + 70).match(/^[A-Z\d]+(?:[ \u00a0\u202f-]{1,2}[A-Z\d]+)*/i)[0];
    let end = 0, value = '';
    for (; end < row.length && value.length < size; end++) value += row[end].replace(/[^A-Z\d]/i, '');
    if (value.length < size || /[A-Z\d]/i.test(row[end] ?? '') || !isAccountLike(country, value.slice(4))) continue;
    const written = /^[A-Z]{2} ?\d\d(?:[ \u00a0\u202f-]{1,2}[A-Z\d]{4})+(?:[ \u00a0\u202f-]{1,2}[A-Z\d]{1,3})?$/i.test(row.slice(0, end));
    if (!written && !hasAccountCheck(value.toUpperCase()) && !/iban[^\p{L}\d\n]{1,6}$/iu.test(source.slice(Math.max(0, index - 12), index))) continue;
    last = index + end;
    found.push({ index, text: text.slice(index, last) });
  }
  return found;
}

// Dates, times, IP addresses and UUIDs are blanked out at the same length first, so that no number runs into them.
const DOTTED_DATE = '(?<![\\d.])(?:0?[1-9]|[12]\\d|3[01])\\.(?:0?[1-9]|1[0-2])\\.(?:19|20)?\\d{2}(?!\\d|\\.\\d)|(?<![\\d.])(?:19|20)\\d{2}\\.(?:0[1-9]|1[0-2])\\.(?:0[1-9]|[12]\\d|3[01])(?![\\d.])';
const COMPACT_DATE = '(?<!\\d)(?:19|20)\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])[-_ T](?=\\d{6}(?!\\d))\\d{6}';
const YEARS = '(?<!\\d|\\d[-–])(?:19|20)\\d{2} ?[-–] ?(?:19|20)\\d{2}(?!\\d|[-–]\\d)';
// "2024-01-05-3" is something else than a date, "2024-01-05-555-123-4567" is a date and a phone number.
const DATE_END = '(?!\\d|-\\d(?!\\d{8,}|\\d{2}-\\d{3}-\\d{4}))';
// "10:30:00,089 123456" may be a row of a table with a phone number, and "10:30:00,612 34567" is one when the cell ends there. In a log, text
// follows behind the number of a process.
const NEAR_PHONE = FRACTION.replace(',\\d{3}', ',(?!0\\d\\d[ /.-]\\d{5}|\\d{3}[ .-]\\d{5}[ \\t]*(?:[\\r\\n\\0,;|]|$))\\d{3}');
const FULL_DATE = `(?<!\\d|\\d-)[12]\\d{3}${ISO_DAY}(?:-[12]\\d{3}${ISO_DAY})?(?:-(?:${TIME}|(?:[01]\\d|2[0-3])(?:[0-5]\\d){1,2}|(?:[01]\\d|2[0-3])(?:-[0-5]\\d){1,2}))?${DATE_END}${clock(NEAR_PHONE)}?`;
const SHORT_DATE = `(?<!\\d|\\d[/-])(?:${SLASHED}|${DASHED})(?:-(?:${SLASHED}|${DASHED}|${TIME}))?(?!\\d|[/-]\\d)`;
const UUID = '\\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\\b';
const notPhones = new RegExp(`${UUID}|${FULL_DATE}|${SHORT_DATE}|${DOTTED_DATE}|${COMPACT_DATE}|${YEARS}|(?<![\\d.])${IPV4}(?!\\d|\\.\\d)|(?<!\\d)\\d{1,2}:\\d{2}(?::\\d{2}${NEAR_PHONE})?(?!\\d)`, 'gi');
const zeros = found => '\0'.repeat(found.length);
// Rows of a file in hexadecimal or octal digits, as hexdump, xxd and od write them: 00000010  00 11 22 33 44 55 66 77. They have 8 or 16
// bytes, or as many as there are characters behind them. Two French phone numbers have ten pairs. Groups of four digits may be
// cards, so there a letter, three groups of zeros or the 16 characters have to show what it is.
const HEX = '[\\da-f]{2}', PAIRS = `${HEX}(?: {1,2}${HEX}){7}`, OCTAL = '[0-3][0-7]{2}(?: +[0-3][0-7]{2}){7}', END = '[ \\t]*\\r?$';
const dumpRow = new RegExp(`^(?:0[\\da-f]{4,6}[08]:?[ \\t]{1,3}(?:${PAIRS}(?: {1,2}${PAIRS})?(?![ \\t]?[^\\s\\0])|((?:${HEX} {1,2}){1,16}) *(?=\\|([^\\n]{1,16})\\|${END})|${OCTAL}(?: +${OCTAL})?(?=${END})`
  + `|(?=[\\d ]{0,38}[a-f]|[\\d ]*?(?: 0000){3}|[\\d ]{39}  [^\\n]{16}$)(?:${HEX}){2}(?: (?:${HEX}){2}){7}(?!\\S))|[ \\t]{0,8}(?=[\\da-f][\\d ]{0,46}[a-f]|[a-f])${PAIRS}(?: {1,2}${PAIRS})?(?=${END}))`, 'gim');
// The other layouts of od and hexdump have columns of the same width: 0000020 000003 000076 000001 …
const columnRow = /^((?:[\da-f]{6,8}(?= ))?)( [^\n]{2,130})$/gim;
const characterCells = /^(?: (?: {2}\S| \\[0abfnrtv]| [a-z]{2}|[a-z]{3}|[0-3][0-7]{2}| \*\*| {3})){16}$/;
// How many bytes a column has, or 0 when this is no such row. Columns that may hold phone numbers or cards, such as four numbers of ten
// digits, are not among them.
function bytesInColumn(address, columns, size) {
  const all = pattern => columns.every(column => pattern.test(column)), upTo = limit => columns.every(column => Math.abs(column) <= limit);
  const plain = size > 3 && size < 8 && all(/^-?(?:0|[1-9]\d*)$/);
  if (plain && size < 6 && upTo(255)) return 1;
  if (all(/^[01][0-7]{5}$/) || plain && size > 5 && upTo(65535) && (address || new Set(columns.map(column => column.length)).size > 1)) return 2;
  if (!address) return 0;
  if (size === 3 && all(/^[\da-f]{2}$/i) || size === 4 && all(/^[0-3][0-7]{2}$/)) return 1;
  if (size === 8 && (all(/^[\da-f]{4}$/i) || all(/^\d{5}$/) && upTo(65535))) return 2;
  const isHex = columns.some(column => /[a-f]|^000/i.test(column));
  // Eight columns of four digits may be two cards, see dumpRow.
  if (size === 5 && columns.length < 8 && isHex && all(/^[\da-f]{4}$/i)) return 2;
  if (size === 12 && all(/^[0-3][0-7]{10}$/) || size === 9 && isHex && all(/^[\da-f]{8}$/i)) return 4;
  return size === 17 && isHex && all(/^[\da-f]{16}$/i) ? 8 : 0;
}
// How long the columns of such a row are, or 0. The characters that od -z writes behind them are text.
function columnsLength(address, row, behind) {
  // The last row may be shorter. Behind it stands the address at which the file ends.
  const last = address && /^\n([\da-f]{6,8})[ \t\r]*(?:\n|$)/i.exec(behind)?.[1];
  const endsAt = size => last && [8, 10, 16].some(base => parseInt(last, base) - parseInt(address, base) === size);
  if (characterCells.test(row.padEnd(64)) && ((/[^\d\s]/.test(row) ? row.length > 32 : address && row.length === 64) || endsAt(row.length / 4))) return row.length;
  const [columns] = row.match(/^(?: +[^\s>]+)*/), cells = columns.match(/ +\S+/g), size = cells?.[0].length;
  if (!cells || cells.length > 16 || cells.some(cell => cell.length !== size) || !/^(?: *>.{1,16}<)?$/.test(row.slice(columns.length))) return 0;
  const bytes = bytesInColumn(address, cells.map(cell => cell.trim()), size), length = bytes * cells.length;
  return length && (length === 16 || endsAt(length) || endsAt(length - 1)) ? columns.length : 0;
}
export const withoutDumps = text => text.replace(columnRow, (all, address, row, at) => {
  const length = columnsLength(address, row.trimEnd(), text.slice(at + all.length, at + all.length + 12));
  return length ? zeros(address + row.slice(0, length)) + all.slice(address.length + length) : all;
}).replace(dumpRow, (row, bytes, characters) => bytes && bytes.split(/ +/).length - 1 !== characters.length ? row : zeros(row));
const blank = text => withoutDumps(text).replace(writtenOut, zeros).replace(notPhones, zeros).replace(fixedAmount, zeros);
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
// Whether digits are the month of an expiry date: 12/27, 03 / 28, 5.2027
const isMonth = (digits, after) => /^(?:0?[1-9]|1[0-2])$/.test(digits) && /^(?:[/.-]| [/-] )\d\d(?:\d\d)?(?!\d|[.-]\d)/.test(after);
// Words in front of a number that is no phone number. "To order", "in any case" and "caller ID" say nothing of the kind.
const reference = /(?:^|[^\p{L}])(?:(?<!\bto\s+)orders?|tickets?|invoices?|(?<!\b(?:in|any|no|this|that|which|either|each|every|most|some|all|worst|best)\s+)cases?|ref(?:erence)?|serial|(?<!\b(?:caller|contact|phone|mobile|whats ?app|viber|sms|fax)[\s_-]*)id|sku|tracking|part|item)[\s\0:#.,-]*(?:(?:no|nr|numbers?|id)[\s\0:#.,-]*)?$/iu;
const listWord = /(?:^|[^\p{L}])(?:ports?|sizes?|steps?|bytes?|grid|pixels?|rgba?|colou?rs?|offsets?)[\s:=]*$/iu;
// Signs that numbers with only spaces between them are a list: three rising numbers of four digits, as in "8080 8443 9090", the same
// step from each to the next, as in "100 200 300 400" and "512 1024 2048", or a line of "wc". Behind such a word less is enough.
// Everything else may be a phone number in the layout of some country, also with an age or a year behind it, and is hidden:
// a number that is replaced in vain does less harm than a phone number that stays readable.
const isRising = (values, step = () => 0) => values.every((value, i) => !i || value > values[i - 1] && step(value, values[i - 1]) === step(values[1], values[0]));
const isDoubling = values => values.length > 2 && isRising(values, (value, before) => value / before);
function isList(groups) {
  const values = groups.map(Number);
  if (values.length === 3 && isRising(values) && groups.every(group => group.length === 4) && !isYear(groups[0]) && !isYear(groups[2])) return true;
  // 123 456 789, 12 34 56 78 and 1 23 45 67 89 are phone numbers.
  return isDoubling(values) || values.length > 3 && isRising(values, (value, before) => value - before) && !/^(?:1-)?2-2-2-2$/.test(shapeOf(groups));
}
// "sizes 256 512 1024" and "ports 80 443 3306 5432 8080": a word such as "ports" stands in front of phone numbers too, as in "True
// Colors 555 123 4567" and "size 38 612 345 678". So the numbers have to show that they are a list: three of the same length rise,
// and no phone number of a common layout begins at the first of them or behind short ones. "rgb 255 87 51" is a colour.
function isNamedList(before, groups) {
  if (!listWord.test(before) || phoneWord.test(before)) return false;
  if (isList(groups)) return true;
  if (/rgba?[\s:=]*$/i.test(before) && groups.every(group => Number(group) < 256) && (groups.length === 3 || groups.length === 4 && (!hasPhoneLayout(groups) || groups.every(group => group.length === 3)))) return true;
  if (!isRising(groups.map(Number)) || !groups.some((group, i) => group.length === groups[i + 1]?.length && group.length === groups[i + 2]?.length)) return false;
  // No layout has more than eight groups. As the numbers rise, none in front of a group is longer than the one next to it.
  const last = groups.slice(-8);
  return !last.some((_, i) => !(groups.at(i - last.length - 1)?.length > 3) && hasPhoneLayout(last.slice(i)));
}
// "  325  2399 19113 src/words.js": a line that begins with numbers in columns, which end at the same distance, and goes on with the
// name of a file or "total". With single spaces, as in "1805 11248 100494 src/words.js", the numbers must rise and not have the layout
// of a phone number.
const countedFile = /^ +(?:(?!\S*@|https?:|www\.)(?:\S*\/\w\S*|\S+\.(?:[cm]?[jt]sx?|json|css|html?|md|txt|csv|tsv|log|xml|svg|ya?ml|toml|ini|conf|cfg|sql|sh|py|rb|go|rs|java|kt|php|pl|lua|swift|[ch](?:pp|h)?|cs|tex))|total|insgesamt)[ \t]*(?:$|[\r\n\0])/i;
function isCounted(text, index, row, groups) {
  if (groups.length > 5 || !countedFile.test(text.slice(index + row.length, index + row.length + 300)) || !/(?:^|[\r\n\0])[ \t]*$/.test(inFront(text, index))) return false;
  const [lines, words, bytes] = groups.map(({ digits }) => Number(digits));
  if (!/ {2}/.test(row)) return groups.length === 3 && lines <= words && words < bytes && !hasPhoneLayout(groups.map(({ digits }) => digits));
  const step = groups.at(-1).end - groups.at(-2).end;
  return groups[0].end <= step && groups.every(({ end }, i) => !i || end - groups[i - 1].end === step) && (groups.length > 2 || words > lines);
}
const tradeNumber = /(?:^|[^\p{L}])(?:isbn|ean|upc|gtin)(?:[ -]?1[0-4])?[\s\0:#.,-]*(?:(?:no|nr|numbers?)[\s\0:#.,-]*)?$/iu;
const inFront = (text, index) => text.slice(Math.max(0, index - 60), index);
// How many groups at the start of a row belong to such a number. An order number is one plain row of digits: "Tickets: 030 12345678"
// and "orders 01712345678" are phone numbers. Numbers of books and goods are written in groups, but have a fixed length.
function referenceGroups(before, groups) {
  // "order 1234 0171 1234567" is a short order number and a phone number.
  if (reference.test(before)) return /^[1-9]\d{6}/.test(groups[0].digits) || /^[1-9]\d{3}/.test(groups[0].digits) && (/^0[1-9]\d/.test(groups[1]?.digits) || shapeOf(groups.map(({ digits }) => digits)) === '4-4-4') ? 1 : 0;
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
// Cards of 13 to 17 digits written in groups of four. They count with the same sign in every gap.
const SHORT_SHAPE = /^4-4-4-[1-5]$/;
// No card starts with 0 or 1, but time stamps in milliseconds do. Those of 14 digits start with 19 or 20.
const cardStart = /^(?:[3-9]|2[2-7])/;
// Digits of two phone numbers side by side pass the check digit by chance: 312-"555-0147 415-555-0132". A number in an unusual
// layout is no card when it starts or ends inside a phone number, phone numbers cover all of it, and they are clearly some:
// one that is cut is written as in North America, or all of them are written alike. A number with a whole phone number in it is
// less certain than one beside it: 312 555 0147 [375 615 527 677 100]
const CLEAR_PHONE = /^\+?1?\D{0,3}[2-9]\d\d\D{1,3}[2-9]\d\d\D{1,3}\d{4}$/;
// With a hyphen or full stop in front of the last four digits, as few other numbers have it: 312 867-5309
const CLEAR_LOCAL = /^\(?[2-9]\d\d(?:\) ?|[ \u00a0.-])[2-9]\d\d[.-]\d{4}$/;
// 22 245 59 67, 612 34 56 78, 532 123 45 67 and 8 916 123 45 67
const PAIRS_BEHIND = /^(?:[78]\D{1,2})?(?:\d\d\D{1,2}\d{3}|\d{3}\D{1,2}(?:\d\d|\d{3}))\D\d\d\D\d\d$/;
const isClear = text => digitsOf(text).length > 8 && (/^\(?(?:\+|0\d{1,4}\D)/.test(text) || CLEAR_PHONE.test(text) || PAIRS_BEHIND.test(text));
function phonesAcross(phones, masked, start, end, { mixed, regular, isPhone }) {
  let low = 0, high = phones.length, at = start, cuts = false, clear = false;
  const isCut = ({ index, text }) => /\d/.test(text.slice(0, Math.max(0, start - index)) + text.slice(end - index));
  while (low < high) {
    const middle = (low + high) >> 1;
    if (phones[middle].index + phones[middle].text.length <= start) low = middle + 1; else high = middle;
  }
  // Groups of different length, as in 88 0532 617 02 21, are far more often parts of phone numbers than a card.
  for (let i = low; !regular && phones[i]?.index < end; i++) if (isCut(phones[i]) && isClear(phones[i].text) && isPhone(phones[i])) return 'cut';
  const layouts = [], near = [];
  for (; low < phones.length && phones[low].index < end; low++) {
    const { index, text } = phones[low];
    const stop = index + text.length, afterStart = index < start && /\d/.test(text.slice(0, start - index));
    near.push(phones[low]);
    if (digitsOf(text).length > 8 && isPhone(phones[low])) {
      // 090-5873-7819 12345: a phone number with hyphens, a space, and a postcode.
      if (mixed && text.includes('-') && (stop < end && /\s/.test(masked[stop]) || index > start && /\s/.test(masked[index - 1]))) return 'cut';
      // 020 7945 7034 12345: all but the first digits of a phone number, and a postcode.
      if (afterStart && /^(?:[0+(]|[78]\D)/.test(text) && /^\s\d{4,5}$/.test(masked.slice(stop, end))) return 'cut';
    }
    if (index > at + 3) return ''; // More than a gap: digits that belong to no phone number.
    if (isCut(phones[low])) {
      cuts = true;
      clear ||= CLEAR_PHONE.test(text);
    }
    layouts.push(text.replace(/\d/g, '0'));
    at = index + text.length;
  }
  const inside = near.filter(phone => phone.index >= start && phone.index + phone.text.length <= end);
  if (cuts && at >= end && (clear || layouts.length > 1 && new Set(layouts).size === 1) && (near.every(isPhone) || inside.some(isPhone))) return 'cut';
  return inside.some(phone => CLEAR_PHONE.test(phone.text) && isPhone(phone)) ? 'whole' : '';
}
// 0170 4111 1111 1111 1111 and 4111 1111 1111 1111 0170 123456: four groups that take the area code of a phone number along are
// less sure than others that share digits with them.
const besidePhone = (row, groups, from, to) => /^0[1-9]\d?$/.test(groups[from - 1]?.digits) || /^0[1-9]\d\d$/.test(groups[to].digits) && /^(?:\d{3}|\d{5,})$/.test(groups[to + 1]?.digits) || /\+\d[\d ()-]{0,8}$/.test(row.slice(0, groups[from].start));
function cardsIn(masked, isPhone) {
  const found = [];
  let phones;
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
        // 978 begins the number of a book. Turkish cards have 9792 and 16 digits.
        if (digits.length < 13 || /^97[89]/.test(digits) && !/^9792\d{12}$/.test(digits)) continue;
        const starts = cardStart.test(digits), valid = starts && hasCheckDigit(digits);
        const shape = groups.slice(from, to + 1).map(group => group.digits.length).join('-');
        // "Visa4111 1111 1111 1111" is a card, SKU4111111111111111 is not.
        if (!from && afterLetter && !(valid && to)) continue;
        // Four groups of four are a card even with a mistyped digit, but not four years, and 1024 2048 4096 8192 are sizes.
        const mistyped = !valid && shape === '4-4-4-4' && gaps.size === 1 && !isDoubling(digits.match(/.{4}/g).map(Number)) && !isNamedList(inFront(masked, index), digits.match(/.{4}/g)) && !/^(?:(?:19|20)\d\d){4}$/.test(digits) && !tradeNumber.test(inFront(masked, index + groups[from].start));
        // (312) 555-4123 4111 1111 1111 1111: the first four digits behind the hyphen belong to the number in front of them.
        const torn = from && gaps.size === 1 && !gaps.has('-') && row[groups[from].start - 1] === '-';
        // 17 or 18 digits with the right check digit are surer than the first 16 of them with a wrong one. If both are right, the
        // last ones belong to the card unless they are the month in "12/27".
        const longer = valid && gaps.size === 1 && /^4-4-4-4-[12]$/.test(shape);
        const stop = index + groups[to].end;
        const rank = longer ? !gaps.has('-') && isMonth(groups[to].digits, masked.slice(stop, stop + 9)) ? 0.5 : 0 : valid && (CARD_SHAPE.test(shape) || gaps.size === 1 && SHORT_SHAPE.test(shape) && cardIssuer.test(digits)) ? torn || gaps.size > 1 ? 2 : besidePhone(row, groups, from, to) ? 0.7 : 0 : mistyped ? starts && !torn ? 1 : 2 : valid && (narrow || even) && !(from && isDialled(groups[from - 1].digits)) ? 3 : -1;
        // +44 20 7170 8717 555, 8 16 24 32 40 48 56 64, 4155550132 0 0 0 0
        const regular = /^(\d+)(?:-\1)*$/.test(shape);
        if (rank === 3 && (!from && masked[index - 1] === '+' || !regular && (to - from > 4 && narrow || /-1-1-1(?!\d)/.test(shape)))) continue;
        // 7318 739771 2024 has the layout of a card, but no card begins with 7.
        const across = (rank === 3 || /-6-/.test(shape) && !cardIssuer.test(digits)) && phonesAcross(phones ??= findPhones(masked), masked, index + groups[from].start, index + groups[to].end, { mixed: gaps.size > 1, regular, isPhone });
        if (rank >= 0 && across !== 'cut') possible.push({ from, to, rank: across && (from || to < groups.length - 1) ? 4 : rank });
      }
    }
    // The most certain ones first. When two valid numbers share digits, both are covered.
    const owner = [];
    for (const card of possible.sort((a, b) => a.rank - b.rank || a.from - b.from || b.to - a.to)) {
      const other = owner.slice(card.from, card.to + 1).find(Boolean);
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
// Numbers that may be cards, for callers that look at the words around them themselves. isPhone may be stricter than findPhones:
// { index, text } => whether a card has to leave this phone number whole.
export const findCardCandidates = (text, isPhone = () => true) => cardsIn(blank(text), isPhone);

// Groups of digits as they stand on a card, the first digits of the card companies, and of others that 1.1.0 took for a card
export const cardGroups = /^(?:\d{13,19}|\d{4}(?:\D{1,3}\d{4}){3}(?:\D{1,3}\d{1,3})?|\d{4}\D{1,3}\d{6}\D{1,3}\d{4,5}|\d{4}(?:[ \u00a0\u202f-]\d{4}){2}[ \u00a0\u202f-]?\d{1,5}|\d{4}(?:[ \u00a0\u202f-]\d{3}){3}|\d{6}[ \u00a0\u202f-]\d{13})$/;
export const cardIssuer = /^(?:[456]|2[2-7]|3[04-9]|8[126]|9792|9860)/;
export const isIssued = digits => digits.length > 12 && digits.length < 20 && cardIssuer.test(digits) && hasCheckDigit(digits);

// The floor for cards: what the PII Scanner of version 1.1.0 hid stays hidden, whatever the rules above make of the words and numbers
// around it. It took 13 to 19 digits with the right check digit for a card, with a space or hyphen between any two of them. That also
// gave false alarms, and only these are left out:
// - a number that begins like no card, such as a time stamp or 2025-02-18 37625
// - several numbers side by side that have the right check digit together by chance: 5384 1991-06-10 14. Those that are one number stand
//   in the groups of a card, or in groups of four and more digits with the same sign between them.
// - without spaces: the number of an order, ticket, parcel, book, article or device, a number of bytes, and the places of a fraction
const numberOfThing = /(?<!\p{L})(?:orders?|tickets?|invoices?|tracking|parcel|shipment|isbn|ean|upc|gtin|barcode|imei|imsi|iccid|meid|auftrag|bestellung|rechnung|sendung|commande|facture|pedido|factura)(?:[ _-]?(?:numbers?|nummer|num|no|nr|id|code|#))?["'\]]?[^\p{L}\d\n]{0,5}$/iu;
// "4111111111111111 GB72 WEST …" goes on with an account number.
const bytesBehind = /^ ?(?:bytes?|[kKMGT]i?B)(?![\p{L}\p{N}])/u;
// 212.25662451639585 has the 17 digits that programs write at most. In 07:06.4687998327357 the 06 belongs to a time, in
// 11/32.36421301493603 the 32 to a date.
const isFraction = (before, digits) => { const whole = /(?<![\w./]|\d[:-])(0|[1-9]\d{0,3})\.$/.exec(before)?.[1]; return whole !== undefined && (whole === '0' ? 0 : whole.length) + digits.length < 18; };
const isOneNumber = value => { const parts = value.split(/\D/); return cardGroups.test(value) || new Set(value.match(/\D/g)).size === 1 && parts.slice(0, -1).every(part => part.length > 3); };
function isCardAsBefore(text, index, value) {
  if (!isIssued(digitsOf(value)) || !isOneNumber(value)) return false;
  const before = text.slice(Math.max(0, index - 60), index), after = text.slice(index + value.length, index + value.length + 12);
  return !(/^\d+$/.test(value) && (numberOfThing.test(before) || bytesBehind.test(after) || isFraction(before, value)));
}
export function findCardsAsBefore(text) {
  const found = [];
  for (const { 0: match, index } of text.matchAll(/\b(?:\d[ -]?){13,19}\b/g)) {
    const row = match.replace(/[ -]+$/, '');
    if (!hasCheckDigit(digitsOf(row))) continue;
    // All of it, or a card in it with other digits beside it that have the right check digit together: 26 6011 9672 9221 0584
    const groups = groupsOf(row);
    search: for (let count = groups.length; count; count--) for (let from = 0; from + count <= groups.length; from++) {
      const start = groups[from].start, value = row.slice(start, groups[from + count - 1].end);
      if (isCardAsBefore(text, index + start, value)) { found.push({ index: index + start, text: value }); break search; }
    }
  }
  return found;
}
// found and those of more that have letters or digits which found leaves open, in order. Both are lists of { index, text, ... } without
// overlaps in themselves. What overlaps then is one match, with the other fields of the one from found.
export function addMatches(text, found, more) {
  const order = (a, b) => a.index - b.index, endOf = match => match.index + match.text.length, known = [...found].sort(order), result = [];
  let next = 0;
  const added = new Set([...more].sort(order).filter(match => {
    while (next < known.length && endOf(known[next]) <= match.index) next++;
    let at = match.index, open = '';
    for (let i = next; known[i]?.index < endOf(match); i++) { open += text.slice(at, known[i].index); at = Math.max(at, endOf(known[i])); }
    return /[\p{L}\p{N}]/u.test(open + text.slice(at, endOf(match)));
  }));
  for (const match of [...known, ...added].sort(order)) {
    const last = result.at(-1);
    if (!last || match.index >= endOf(last)) { result.push(match); continue; }
    const joined = { ...(added.has(last) ? match : last), index: last.index, text: text.slice(last.index, Math.max(endOf(last), endOf(match))) };
    if (added.has(last) && added.has(match)) added.add(joined);
    result[result.length - 1] = joined;
  }
  return result;
}
export function findCards(text) {
  const rows = withoutDumps(text), plain = rows.replace(writtenOut, zeros), found = addMatches(text, findCardCandidates(text), findCardsAsBefore(rows));
  return plain === rows ? found : addMatches(text, found, findCardsAsBefore(plain));
}

// How sure it is that some groups of digits are one phone number, or 0 if they are none. The surest kinds may be read
// out of a longer row, so that a postcode or a year next to them does not hide them.
const NORTH_AMERICA = /^(?:1-)?3-[23]-4$/;
const isYear = group => /^(?:19|20)\d\d$/.test(group);
// Russian numbers with the 8 or 7 in front, Chinese mobile numbers and German ones that look like them behind 49, and Turkish
// numbers with a separate 0.
const RUSSIA = /^[78](?:-?[3489]\d\d)-(?:\d{3}-(?:\d\d-\d\d|\d{4})|\d{7})$/, CHINA = /^(?:86-|49-(?=1[5-7]))?1[3-9]\d-\d{4}-\d{4}$/, TURKEY = /^0-[2-9]\d\d-\d{3}-(?:\d\d-\d\d|\d{4})$/;
// Layouts that lists of other numbers rarely have.
const PHONE_SHAPE = /^(?:3-4|3-3-[34]|3-2-2-2|2-3-2-2|3-2-3|5-5|2-5-4|2-4-4|4-3-3|3-7)$/;
// Layouts of numbers without "+", zero or brackets in front, and with the code of a country instead. They are needed only where a
// row holds more than one number: "612 345 678 652 164 131" are two phone numbers. An 8 is dialled in front of numbers in Russia.
const LAYOUT = /^(?:1-(?:1-)?(?:2-2-2-2|2-4-4|2-[56]|3-2-2|3-3-2|3-3|3-4|3-5|4-4|7|8)|2-(?:1-4-4|2-2-2(?:-2)?|2-[34]|3-2-2|3-[345]|4-[34]|5-4|[678])|3-(?:1-2-2-2|2-2(?:-2){0,2}|2-2-3|2-[34]|3-2(?:-2)?|3-3(?:-[34])?|3-4|4-[34]|[4-8])|4-(?:2-2-2|3-[234]|4-3|[4-7])|5-(?:2-2|[3-6]))$/;
const COUNTRY = /^(?:[178]|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|2[1-689]\d|3[578]\d|42[013]|5(?:0[1-9]|9\d)|6[789]\d|8[05789]\d|9[679]\d)$/;
const phoneWord = /(?:^|[^\p{L}])(?:t[eé]l(?:e(?:f[oó]n\p{L}*|phones?|fax))?|t[ée]l[ée]phone|phones?|mobiles?|mobil\p{L}*|cell|handy|fax|fon|rufnummer|hotline|call|dial|ring|contact|sms|whats ?app|viber|тел\p{L}*)[^\p{L}\d\n]*(?:\p{L}+[^\p{L}\d\n]+){0,2}$/iu;
const shapeOf = groups => groups.map(group => group.length).join('-');
const hasPhoneLayout = groups => LAYOUT.test(shapeOf(groups)) || COUNTRY.test(groups[0]) && LAYOUT.test(shapeOf(groups.slice(1)));
// Whether numbers with only spaces between them are ordinary ones. list says that they belong to a list. In a longer row, two groups
// of five digits are a phone number only where they begin like one in India: 98765 43210, but not 11248 17551.
function isNumberRow(value, groups, { whole, before, list }) {
  return (list || !whole && (!hasPhoneLayout(groups) || /^[0-5]\d{4}$/.test(groups[0]))) && /^[\d \u00a0]+$/.test(value) && !phoneWord.test(before());
}
// The longest international number has 15 digits. The prefix dialled in front of it does not count.
const isDialled = group => /^(?:00|0011|011(?:[1-9]\d{1,2})?)$/.test(group);
// How many digits follow the code of a country, at least and at most. In other countries a number has 9 to 15 digits with the code.
const NATIONAL = { 1: [10, 10], 7: [10, 10], 20: [9, 10], 30: [10, 10], 31: [9, 9], 32: [8, 9], 33: [9, 9], 34: [9, 9], 36: [8, 9], 39: [8, 11], 41: [9, 9], 43: [7, 13], 44: [9, 10], 45: [8, 8], 46: [7, 9], 47: [8, 8], 48: [9, 9], 49: [7, 11], 55: [10, 11], 61: [9, 9], 86: [10, 11], 90: [10, 10], 91: [10, 10], 351: [9, 9], 353: [8, 9], 420: [9, 9] };
const country = /^(?:1(?=[2-9]\d\d[2-9])|7(?=[3489])|(?:39|225|24[12]|378)|(?:2[07]|2[1-69]\d|3[0-469]|3[578]\d|4[013-9]|42\d|5[1-8]|5[09]\d|6[0-6]|6[789]\d|8[1246]|8[05789]\d|9[0-58]|9[679]\d)(?=[1-9]))/;
// digits is an international number without the + or 00 in front.
export function readCountry(digits) {
  const [code] = digits.match(country) ?? [];
  if (!code) return null;
  const [least, high] = NATIONAL[code] ?? [9 - code.length, 15 - code.length];
  return { code, least: /^4(?:91[567]|36)/.test(digits) ? 10 : least, high, known: code in NATIONAL };
}
// Whether the first digits of an international number may be all of it: "+971 52 197" is not, so 1931 2024 behind it is no number
// of its own. rest is what follows. Several numbers in a row are kept apart by the zero in front of the next one, or by their length.
function mayBeWhole(front, rest) {
  const land = readCountry(front + rest), zero = /^0[1-9]\d/.test(rest) && rest.length > 8;
  return front.length >= (land ? land.code.length + land.least + !land.known : 10) - zero;
}
const longest = (group, next) => isDialled(group) || /^0(?:0|11)\d{11}/.test(group) ? 18 : /^00[1-9]\d{0,2}$/.test(group) && next === '0' ? 16 : 15;
function phoneScore(value, groups, place) {
  const digits = groups.join(''), count = digits.length;
  if (count < 7 || count > longest(groups[0], groups[1])) return 0;
  const { whole, long, abroad, first } = place, layout = groups.join('-'), shape = shapeOf(groups);
  const area = groups[0] === '1' ? groups[1] : groups[0];
  // 792 55 1234 6829 does not begin with a number of its own.
  if (NORTH_AMERICA.test(shape) && (whole && !/ {2}/.test(value) || area?.length === 3 && area >= '2' && groups[groups.indexOf(area) + 1][0] !== '0' && (shape.endsWith('3-3-4') || /[^\d ]/.test(value)))) return value[0] === '+' ? 110 : 90;
  // Surer than two numbers next to each other: 138 9750 5402 12345 is a phone number and a postcode, +44 20 7807 2257 0 532 410 14 81 are two.
  // In +49 151 6468 3312 and 693 193 8960 2024 the same digits are the rest of a number.
  if (!abroad && (first || !isYear(groups.at(-1))) && (CHINA.test(layout) || TURKEY.test(layout)) && !/ [-–] /.test(value)) return 150;
  if (/^\(?\+/.test(value)) return 100;
  // A little surer than other numbers with a zero in front, so that several in a row are split behind five pairs.
  if (/^0\d$/.test(groups[0]) && shape === '2-2-2-2-2') return 93;
  if (count === 13 && /^97[89]/.test(digits)) return 0;
  if (RUSSIA.test(layout)) return 110;
  // The first half of 020 7305 8813 12345.
  if (!whole && /^0[1-9]/.test(digits) && count < 8) return 0;
  if (isDialled(groups[0]) && count > 13) return 200;
  if (groups.length === 1) {
    // A plain row of digits: long enough for a phone, and not a time stamp.
    return count >= 9 && (count < 13 || /^0(?:0|11)/.test(digits)) && !(count === 10 && digits[0] === '1') ? 60 : 0;
  }
  // Rows of single digits, and rows of years.
  if (groups.filter(group => group.length === 1).length > 1 || (groups.length > 2 || !whole) && groups.every(isYear)) return 0;
  // 0171.1234567 and 312.5551234 are phone numbers, other rows with one full stop in each number are decimals.
  const areaCode = groups.length === 2 && (/^0\d/.test(digits) || /^[2-9]\d\d\.[2-9]\d{6}$/.test(value));
  if (!areaCode && value.includes('.') && /^\d+\.\d+(?:[ \u00a0-]+\d+\.\d+)*$/.test(value)) return 0;
  if ((/^0[1-9]/.test(digits) && count > 7 || /^00[1-9]/.test(digits) && !/^00[2-689]$/.test(groups[0]) && count > 9) && groups[0].length > 1) {
    // No national number has more than twelve digits. What follows then is a postcode or a year.
    // In 01385 002012 2024 the second group is no 00 with the code of a country.
    if (digits[1] === '0') return /^00\d{4}/.test(groups[0]) && count < 12 ? 80 : 100;
    return count > 12 && groups.at(-1).length > 3 ? 80 : 90;
  }
  // 612 34567 and 21 234567, but not 325  19113 in two columns.
  if (groups.length === 2 && count < 9 && !/^[34]-4$/.test(shape) && !(count > 7 && LAYOUT.test(shape) && !/\s{2}/.test(value))) return 0;
  if (!whole && !PHONE_SHAPE.test(shape) && (!long || value.includes('.') && /(?<![\d.])\d+\.\d+(?![\d.])/.test(value))) return 0;
  if (isNumberRow(value, groups, place)) return 0;
  return 50 - Math.max(0, count - 11) / 2;
}
// Whether groups are a phone number without the help of what stands beside them. Behind a zero it has at most twelve digits, and
// others have more than eleven only with the code of a country, as have those behind 011: "$8,011 336 508 6504" is an amount.
function isPhoneAlone(groups, most = 12) {
  const digits = groups.join(''), size = digits.length;
  if (/^(?:00|011)[1-9]/.test(groups[0]) || /^0?011$/.test(groups[0]) && COUNTRY.test(groups[1])) return size > 9;
  if (/^0[1-9]/.test(digits)) return size > 8 && size <= most;
  return size > 6 && hasPhoneLayout(groups) && (size < 12 || COUNTRY.test(groups[0]));
}
const amountBefore = new RegExp(`(?:[\\d\\0][.,]|[$€£¥￥₹₩₽] ?|(?:^|[^\\p{L}])(?:EUR|USD|GBP|CHF|JPY|CNY|SEK|NOK|DKK|PLN|CZK|RUB|CAD|AUD|INR) ?)$`, 'u');
// The fewest digits of a row that belong to no phone number of nine digits or more. The whole row may be a shorter one. most is how many
// digits a number has at most that begins at the first group with a zero.
function openDigits(groups, most = 12) {
  const open = Array(groups.length + 1).fill(0);
  for (let from = groups.length - 1; from >= 0; from--) {
    open[from] = open[from + 1] + groups[from].length;
    for (let to = from + 1, digits = 0; to <= groups.length && digits < 18; to++) {
      digits += groups[to - 1].length;
      if (open[to] < open[from] && (digits > 8 || !from && to === groups.length && LAYOUT.test(shapeOf(groups))) && isPhoneAlone(groups.slice(from, to), from ? 12 : most)) open[from] = open[to];
    }
  }
  return open[0];
}
// How many groups at the start and at the end of a row are numbers of their own, because a phone number stands beside them that they
// are no part of: the end of an amount, as in "$1,050 415 555 0132", "EUR 37,02 07 33 80 70 55" and "EUR 404 812 4410 1400", or a
// single digit next to a number that has one too, as in "Room 5 9 1234 5678 2024". "Numbers: 3 7 12 23 34 45" are those of a lottery.
function groupsApart(before, groups, gaps) {
  // No layout has more than eight groups.
  if (groups.length > 12) return [0, 0];
  // In "26 € 0812 9893 5015" the amount ends in front of the phone number, and "5,0812 9893 5015" are two cells.
  if (amountBefore.test(before) && (/[.,]$/.test(before) ? groups[0].length < 4 : !/^0\d/.test(groups[0]))) {
    // "25,50 777 149 483 447": the amount ends where the fewest digits are left over. It goes on only with groups of three digits. Those
    // behind a space count as left over too: "EUR 25 664 218 530 42" is rather 25 than 25 664. In "EUR 12 500 812 3456 7890" nothing is left
    // behind 12 500.
    let apart = 0, least = openDigits(groups, 11), more = 0;
    for (let size = 1; size < groups.length - 1; size++, more += 3) {
      // EUR 5.419 9915 6889
      while (gaps[size] === '.' && groups[size].length < 4) size++;
      const open = size < groups.length ? openDigits(groups.slice(size)) : Infinity;
      if (open + more < least || apart && !open && more === least) [apart, least] = [size, open + more];
      if (/[.,]$/.test(before) || groups[size]?.length !== 3 || !/^[ \u00a0]$/.test(gaps[size])) break;
    }
    if (apart) return [apart, 0];
  }
  const singles = row => row.filter(group => group.length === 1).length;
  const isLottery = groups.every(group => group < 50) && isRising(groups.map(Number)) && /(?:^|[^\p{L}\p{N}\s])\s*$/u.test(before);
  // 978 3 16 148410 0 is the number of a book.
  if (singles(groups) < 2 || isLottery || /^97[89]\d{10}$/.test(groups.join(''))) return [0, 0];
  return [[1, 0], [0, 1], [1, 1]].find(([front, back]) => {
    const inner = groups.slice(front, groups.length - back);
    return (!front || /^[1-9]$/.test(groups[0])) && (!back || groups.at(-1).length === 1 || isYear(groups.at(-1))) && inner.at(-1).length > 1 && singles(inner) < 2 && isPhoneAlone(inner);
  }) ?? [0, 0];
}
// Whether a phone number of nine digits or more begins at the first of these groups.
const startsWhole = groups => groups.some((_, i) => { const part = groups.slice(0, i + 1); return i < 8 && part.join('').length > 8 && isPhoneAlone(part); });
// How many groups at the start are a number in the usual layout of France, London or a mobile phone in Germany, or 0. gaps stand behind them.
function zeroFirst(groups, gaps) {
  const count = /^0[1-9]/.test(groups[0]) && /^(?:2-2-2-2-2|3-4-4|4-[67])/.exec(shapeOf(groups))?.[0].split('-').length || 0;
  return gaps.slice(0, Math.max(0, count - 1)).every(gap => gap === gaps[0]) ? count : 0;
}
// Where one number may end and the next one start.
function mayPart(gap, before, after) {
  if (/[\s(–]/.test(gap)) return true;
  if (gap === '.') return before >= 7 && after >= 7;
  return before >= 7 && after >= 4 || after >= 9;
}
const isAmerican = (groups, end) => end > 2 && groups[end - 3].digits.length === 3 && groups[end - 2].digits.length === 3 && groups[end - 1].digits.length === 4;
// A function for each row and not one for all of them: browsers speed up a function when it is called again, not in the middle of a
// call, and a text can have many thousand rows.
function phonesIn(masked) {
  const found = [];
  for (const { 0: row, index } of masked.matchAll(phoneRow)) if (row.length > 6) splitRow(masked, row, index, found);
  return found;
}
// Splits a row of digits into phone numbers and other numbers so that the sum of the scores is highest.
function splitRow(masked, row, index, found) {
  const groups = groupsOf(row), count = groups.length, numbers = groups.map(({ digits }) => digits);
  const total = groups.reduce((sum, group) => sum + group.digits.length, 0);
  if (total < 7 || /^[1-9]\d*(?: +(?:0|[1-9]\d*))+$/.test(row) && (isNamedList(inFront(masked, index), numbers) || isCounted(masked, index, row, groups))) return;
  const gaps = groups.map((group, i) => i ? row.slice(groups[i - 1].end, group.start) : ''), long = total > 15;
  const front = /^\d/.test(row) ? referenceGroups(inFront(masked, index), groups) : 0;
  const [apart, behind] = /^\d/.test(row) && !front ? groupsApart(inFront(masked, index), numbers, gaps) : [0, 0], reserved = front || apart;
  // The first pair of 01 06 12 34 56 78 is the number of a row, a day or a room.
  const isPair = i => numbers[i]?.length === 2;
  const isLead = i => /^0[1-9]$/.test(numbers[i]) && /^0[1-9]$/.test(numbers[i + 1]) && ![i - 1, i + 6].some(k => isPair(k) && gaps[Math.max(k, i)] === gaps[i + 2]) && [2, 3, 4, 5].every(k => isPair(i + k) && gaps[i + k] === gaps[i + 2]);
  // The postcode of Rome or Helsinki, as in 00184 0171 4610152: behind the 00 stands no country, or more digits follow than a number there has.
  const isPostcode = i => {
    if (!/^00\d{3}$/.test(numbers[i])) return false;
    const digits = numbers.slice(i, i + 9).join('').slice(2), land = readCountry(digits);
    return !land || digits.length > land.code.length + land.high;
  };
  // Such groups are never the start of a phone number.
  const isApart = i => isLead(i) || isPostcode(i) && (total - passed[i] > 15 || /^0[1-9]/.test(numbers[i + 1]) && !COUNTRY.test(numbers[i].slice(2)));
  // A short number and a hyphen between spaces in front of a whole phone number: 1042 - 312 867-5309, but not 1 - 312 867-5309
  const isHead = / [-–] /.test(gaps[1]) && gaps[1] !== gaps[2] && (/^[1-9]\d{0,4}$/.test(numbers[0]) || /^0[1-9]\d{3}$/.test(numbers[0]) && /^3-3-4/.test(shapeOf(numbers.slice(1)))) && /^\d/.test(row) && numbers[0] !== '1' && !/^3-3-4/.test(shapeOf(numbers)) && startsWhole(numbers.slice(1));
  const isBreak = i => / [-–] /.test(gaps[i]) && (i > 1 ? gaps[i - 1] !== gaps[i] : isHead);
  // The group with the code of a country in front of each group, and how many digits have passed since the row began. A hyphen between
  // spaces behind nine digits or more ends a number: 011 1234-4196 - 912 366 177
  const codes = [], passed = [0], isClosed = i => isBreak(i) && passed[i] - passed[codes[i - 1]] > 8;
  for (const [i, digits] of numbers.entries()) {
    codes.push(/^(?:00[1-9]\d{0,2}|00|011)$/.test(digits) && !isPostcode(i) || !i && /^\(?\+/.test(row) ? i : isClosed(i) ? undefined : codes[i - 1]);
    passed.push(passed[i] + digits.length);
  }
  // Whether the digits in front of a group may be a complete number with the code of a country, so that the next one may begin.
  // +49 (30) 123456 is one number, 0043 1 234567 (312) 555-0147 are two.
  const isWhole = i => !reserved && codes[i - 1] !== undefined && i - codes[i - 1] < 10 && (gaps[i].includes('(') && passed[i] - passed[codes[i - 1]] > 5
    || mayBeWhole(numbers.slice(codes[i - 1], i).join('').replace(codes[i - 1] || !/^\(?\+/.test(row) ? /^(?:0011|011|00)/ : '', ''), numbers.slice(i, i + 9).join('')));
  const inside = numbers.map((_, i) => !reserved && codes[i - 1] === 0 && !isClosed(i) && i < 10 && !isWhole(i));
  // How many digits an international number has at most in its country, if one of its groups ends there and a space follows: the year in
  // +34 612 345 678 2024 is no part of it.
  const fullLength = from => {
    const prefix = from || !/^\(?\+/.test(row) ? /^(?:0011|011|00)/.exec(numbers.slice(from, from + 2).join(''))?.[0].length ?? 0 : 0;
    const land = readCountry(numbers.slice(from, from + 9).join('').slice(prefix)), size = land?.known && prefix + land.code.length + land.high;
    const end = size ? passed.indexOf(passed[from] + size, from) : -1;
    return end > 0 && end < count && /^\s+$/.test(gaps[end]) ? size : 0;
  };
  // Two numbers written alike with a hyphen between them: 06 12 34 56 78-06 98 76 54 32
  const isTwin = i => i > 1 && i * 2 === count && passed[i] > 6 && /^[-–]$/.test(gaps[i]) && !gaps.slice(1, i).some((gap, at) => gap === gaps[i] || gap !== gaps[i + at + 1]) && shapeOf(numbers.slice(0, i)) === shapeOf(numbers.slice(i));
  // A row of more than 15 digits holds several numbers. A hyphen may stand between them behind a number written with spaces, a date
  // or an American social security number: 1300 309 682-382-70-6771, 2024-01-05-0171 1234567
  const dated = /^(?:(?:19|20)\d\d-\d\d-\d\d|\d{3}-\d\d-\d{4})-/.test(row);
  // So may one in front of an area code, as in 37543-07743 256974, but not the one in 1-604-828-0131 10115, (593) 630-0413 10115, 11 91234-0393 16752 or 11 9 1234-0511 10115.
  const isAreaCode = i => /^0[1-9]\d{1,3}$/.test(numbers[i]) && i < count - 1 && count - i < 8 && gaps[i + 1] !== '-' && isPhoneAlone(numbers.slice(i))
    && (i === 1 ? numbers[0].length === 5 || numbers[0][0] !== '0' : gaps[i - 1] !== '-' && !/^(?:2-[45]|1-4|3-3)$/.test(shapeOf(numbers.slice(i - 2, i))));
  const isJoint = i => (long || total > 12 && /^0[1-9]/.test(numbers[0])) && gaps[i] === '-' && (dated && i === 3 || isAreaCode(i) || /\s/.test(gaps[i - 1]) && passed[i] > 8 && total - passed[i] > 3 && numbers[i].length !== 2 && (numbers[i].length !== 4 || gaps[i + 1] === '-') && !/^97[89]$/.test(numbers[i - 1]));
  const parts = i => !i || i === count || i === reserved || isApart(i - 1) || isWhole(i) || isTwin(i) || isJoint(i) || mayPart(gaps[i], groups[i - 1].digits.length, groups[i].digits.length);
  // A version behind a complete number is something else: +49 155 7537 3987 5.0.22
  const starts = [], inVersion = [];
  for (let i = 1; i < count; i++) {
    const version = /^\s+$/.test(gaps[i]) && isWhole(i) && /^(?:0|[1-9]\d?)\.(?:0|[1-9]\d?)(?:\.(?:0|[1-9]\d{0,4})){1,2}(?!\d|\.\d)/.exec(row.slice(groups[i].start, groups[i].start + 24))?.[0];
    if (version) { starts[i] = true; for (let at = i; at < i + version.split('.').length; at++) inVersion[at] = true; }
  }
  // A decimal such as 1.5 or 12.50 is a number of its own.
  const isDecimal = i => i > 0 && i < count && gaps[i] === '.' && gaps[i - 1] !== '.' && gaps[i + 1] !== '.' && /^(?:0|[1-9]\d{0,3})$/.test(groups[i - 1].digits) && groups[i].digits.length < 3;
  // So are the mark of a list item, as in "1) 612 34 56 78", and what stands in front of a full stop with a space or of a
  // hyphen between spaces, as in "0171 1234567 - 612 345 678".
  const isMark = /^(?:\d\d?|\(\d)\)\s/.test(row);
  const isStop = i => !i || i === count || i === reserved || starts[i] || isTwin(i) || behind && i === count - 1 || isBreak(i) || i === 1 && isMark || /\.\s/.test(gaps[i]) || isDecimal(i - 1) || isDecimal(i + 1);
  // Two or more spaces end a column of a table, but not in "612  345  678", where all gaps are alike.
  const mixed = new Set(gaps.slice(1)).size > 1, isWide = i => mixed && /^[ \u00a0]{2,}$/.test(gaps[i]);
  const stops = numbers.map((_, i) => isStop(i)).concat(true), ends = stops.map((stop, i) => stop || isWide(i)), lists = [];
  for (let from = 0, to = 1; to <= count; to++) if (ends[to]) for (const list = isList(numbers.slice(from, to)); from < to; from++) lists[from] = list;
  const best = Array(count + 1);
  best[count] = { score: 0 };
  for (let from = count - 1; from >= 0; from--) {
    // A few digits directly in front of a number are more likely its first part than something else, unless it has the layout of a
    // Chinese mobile number, or begins with an area code and is long enough: "20 7946 0958 2024" does not end with a number, and in
    // "512 083 295 2024" none begins at the zero.
    const behind = numbers.slice(from + 1, best[from + 1].range ? best[from + 1].next : from + 1);
    const own = /^0[1-9]\d/.test(behind[0]) && behind.join('').length > 9 && !isYear(behind.at(-1)) || /^(?:1[3-9]\d-\d{4}-\d{4}|0[1-9](?:-\d\d){4})$/.test(behind.join('-')) || behind.length > 0 && !/^(?:0|\d{3}$|1[38]00$)/.test(numbers[from]) && CLEAR_LOCAL.test(row.slice(...best[from + 1].range));
    const torn = groups[from].digits.length < 5 && !isYear(groups[from].digits) && behind.length && !ends[from + 1] && !own;
    best[from] = { score: best[from + 1].score - (torn ? 40 : 0), next: from + 1 };
    if (from < reserved || inside[from] || inVersion[from] || isApart(from) || !parts(from) && !isAmerican(groups, from)) continue;
    const limit = codes[from] === from && fullLength(from) || longest(numbers[from], numbers[from + 1]), code = codes[from - 1];
    let digits = 0, singles = 0, crossed = false;
    const wholeUntil = /^(?:[1-9]\d{0,3}|0[1-9]\d{3,5})$/.test(numbers[from]) && /^(?:\s+| [-–] )$/.test(gaps[from + 1] ?? '') ? from + 1 + zeroFirst(numbers.slice(from + 1, from + 6), gaps.slice(from + 2, from + 6)) : 0;
    const plain = groups[from].digits[0] !== '0' && !/[+(]/.test(row[groups[from].start - 1] ?? '');
    for (let to = from + 1; to <= count; to++) {
      const size = groups[to - 1].digits.length;
      digits += size;
      singles += size === 1;
      if (digits > limit) break;
      // A number with "+" or a zero in front may have a wide gap inside, but in "65 01 23 45  1800" 01 is no area code.
      crossed ||= to - 1 > from && (stops[to - 1] || ends[to - 1] && (plain || !ends[from]));
      if (to - 1 > from && isBreak(to - 1) && (digits - size > 8 || to === 2)) break;
      if (digits < 7 || singles > 1 && (from || row[0] !== '+' && row[1] !== '+') || !parts(to) && !isAmerican(groups, to)) continue;
      // 7431 020 7742 0890 and 2563 06 35 47 96 39 196: a short number and a whole one.
      if (to > from + 1 && to < wholeUntil) continue;
      // 10115 0171 476-09-47: the area code belongs to what follows.
      if (to < count && !isBreak(to) && to - from === 2 && /^[1-9]\d{4}$/.test(groups[from].digits) && /^0[1-9]\d{1,3}$/.test(groups[from + 1].digits)) continue;
      // So it does in 174 5885 0165 9286014. A postcode in China has six digits.
      if (to < count && /^1/.test(groups[from].digits) && /^0[1-9]\d\d$/.test(groups[to - 1].digits) && groups[to].digits.length > 6) continue;
      const range = span(row, groups, from, to);
      const score = phoneScore(row.slice(...range), numbers.slice(from, to), { whole: ends[from] && ends[to], first: ends[from], long, before: () => inFront(masked, index + range[0]), list: lists.slice(from, to).some(Boolean), abroad: code !== undefined && passed[to] - passed[code] <= (numbers[code][0] === '0' ? 18 : 15) });
      if (!score) continue;
      // 302  812 3456 9009: the wide gap is a better place to part the row than the space in front of 9009.
      const sum = score + digits - (crossed ? ends[from] && ends[to] ? 20 : 45 : 0) + best[to].score;
      if (sum >= best[from].score) best[from] = { score: sum, next: to, range };
    }
  }
  for (let i = 0; i < count; i = best[i].next) {
    if (best[i].range) found.push({ index: index + best[i].range[0], text: row.slice(...best[i].range) });
  }
}
// The first group takes its "+" or "(" with it. "(5551234567)" is found without the brackets.
function span(row, groups, from, to) {
  let end = groups[to - 1].end;
  if (row[end] === ')' && row.slice(0, end).lastIndexOf('(') > row.slice(0, end).lastIndexOf(')')) end++;
  let start = from ? groups[from].start - (row[groups[from].start - 1] === '(') : 0;
  const closing = row.slice(start, end).indexOf(')');
  // "(+1 (312) 555-0147)": the first bracket belongs to the sentence.
  if (/^\([^)]*\(/.test(row.slice(start, end))) return [start + 1, end];
  if (row[start] !== '(' || closing >= 0 && start + closing < end - 1) return [start, end];
  return [start + 1, closing < 0 ? end : end - 1];
}
// Amounts of money. "$20 555 123 4567" is an amount and a phone number, "$1 000 000 000" is an amount. Two digits behind a full stop, or
// two zeros behind a comma, with a space behind them are cents: in "$45.00 612 345 678" the phone number does not begin with "00".
const amount = /[$€£¥￥₹₩₽](?:[1-9]\d{0,2}(?:(?:([\u00a0\u2009\u202f.,'’])\d{3})(?:\1\d{3})*|(?: \d{3}){1,2}|(?: \d{3})+(?<= 000))(?:[.,]\d{1,2})?(?![ .,'’\u00a0\u2009\u202f-]?\d)|\d+(?:[.,]\d{1,3}(?!\d))*)/gu;
const cents = /(?:\.\d\d|,00)$/;
// In "Ada,$450,312-555-0147" the comma begins the next cell. What stands behind it stays when a phone number may begin there. An amount
// with the same sign between all thousands and no digits behind it is clear. So is one with a whole number behind it, as in "Ada $2,350
// 415 555 0132", but "Ada,$450,254 712 769 745" holds a number with the code of a country.
function withoutAmount(found, thousands, index, all) {
  const end = index + found.length;
  if (thousands || cents.test(found) && /[ \u00a0-]/.test(all[end])) return zeros(found);
  const rest = /^\D\d{1,3}(?:[.,]\d{3})+$/.test(found) && all.slice(end, end + 40).match(/^[ \u00a0-]\d+(?:(?! {2})[ \u00a0.()-]{1,2}\d+)*/)?.[0].match(/\d+/g);
  const open = rest ? openDigits(rest) : 0;
  if (rest && rest.join('').length - open > 8) {
    const inCell = found.at(-4) === ',' && !/[^\s,;|"'][ \u00a0]*$/.test(all.slice(Math.max(0, index - 8), index));
    if (!inCell || rest[0][0] === '0' || open < openDigits([found.slice(-3), ...rest], 11)) return zeros(found);
  }
  for (const { index: at } of found.matchAll(/[.,]/g)) {
    const groups = all.slice(index + at + 1, index + at + 41).match(/^\d+(?:(?! {2})[ \u00a0.()-]{1,2}\d+)*/)[0].match(/\d+/g);
    if (groups.some((_, i) => i && isPhoneAlone(groups.slice(0, i + 1)))) return zeros(found.slice(0, at)) + found.slice(at);
  }
  return zeros(found);
}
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
const commaAmount = /(?<![\d.,])(\d{1,3})(?:,\d{3})+\.\d{1,2}(?![\d.])/g;
// In "06 84 71 96 20,159.23" the 20 is the end of a phone number, not of the amount in the next cell.
function endsPhone(before, last) {
  if (/(?<![\d .-])(?:[5-9]\d\d \d{3} \d{3}|[67]\d\d \d\d \d\d \d\d)$/.test(before + last)) return true;
  const row = /(?<![\d.])(?:[+0]\d|[78] ?\(?[3489]\d\d)[\d .()/-]*[ .-]$/.exec(before)?.[0], sizes = row?.match(/\d+/g).map(group => group.length) ?? [], count = sizes.reduce((sum, size) => sum + size, 0);
  if (sizes.at(-1) !== last.length) return false;
  return last.length === 3 ? count > 5 && count < 10 : last.length === 2 && count > 6 && count < (row[0] === '+' && sizes.at(-2) === 3 ? 11 : 10);
}
// A line break or tab written as \n or \t in JSON, source code and logs.
export const writtenOut = /\\(?:[nrt]|u[\da-f]{4}|x[\da-f]{2})/gi;
// Digits after an underscore, as in file_202401051030.log, belong to a file name or an identifier.
const inFileName = /\d(?<=[\p{L}\p{N}]_+\d)\d*(?:[.-]\d+)*/gu;
// 0171/1234567 and +49 171/1234567, but not 012/2024.
const slash = /\/(?<=(?<![\d/])(?:0\d{2,5}|\+\d{1,3}[ -]?(?:\(0\) ?)?\d{2,5}) ?\/)(?= ?\d{2})(?! ?(?:19|20)\d\d(?!\d))/g;
function withoutAccounts(text) {
  const parts = [];
  let last = 0;
  for (const { index, text: account } of findAccounts(text)) {
    parts.push(text.slice(last, index), zeros(account));
    last = index + account.length;
  }
  return parts.length ? parts.join('') + text.slice(last) : text;
}
const withoutOthers = text => blank(withoutAccounts(text)).replace(amount, withoutAmount).replace(commaAmount, (found, last, index, all) => endsPhone(all.slice(Math.max(0, index - 24), index), last) ? found : zeros(found)).replace(inFileName, zeros).replace(slash, '-');
// The beginning of a North American number in front of a group of four digits
export const beforeLocal = /(?<!\d[ \u00a0.,:/]?)[2-9]\d\d([ \u00a0])[2-9]\d\d\1$/;
export const findPhones = text => phonesIn(withoutOthers(text)).map(({ index, text: { length } }) => ({ index, text: text.substr(index, length) }));
// "Suite 404 812 4410 1400" can be read as 404 812 4410 and as 812 4410 1400. How many characters behind a phone number or card belong to
// a phone number that begins at its second group. A zero in front begins one, but not in "$1,050" and not always in the five digits of
// a postcode: "03821 8123 7397" can be 03821 8123 and 8123 7397.
export function sharedLength(value, before, after) {
  if (!/^\d[^@]*$/.test(value) || /^0(?!\d{4}(?!\d))/.test(value) && !/\d[.,]$/.test(before) || !/^[ \u00a0.-]\d/.test(after)) return 0;
  const groups = groupsOf(value), numbers = groups.map(({ digits }) => digits);
  // 312-555-0147 2024 and 138 0013 8000 12 are clear, and so is the end of a card.
  if (CARD_SHAPE.test(shapeOf(numbers)) || /^00/.test(numbers[1]) || /^[ \u00a0]/.test(after) && /[^\d \u00a0]/.test(value.slice(groups[1]?.start))) return 0;
  const behind = groupsOf(withoutOthers(after.slice(0, 40)).match(/^(?:[ \u00a0.-]\d+(?![.,:/]?\d))*/)[0]);
  return behind.findLast((_, i) => {
    const other = [...numbers.slice(1), ...behind.slice(0, i + 1).map(({ digits }) => digits)];
    return other.join('').length > 7 && isPhoneAlone(other);
  })?.end ?? 0;
}
// The digits of a phone number and of what stands beside it can have the check digit of a card by chance: 61 [412 345 678 2024]. Phone
// numbers that begin or end inside such a card are covered with it, those beside a number written like a card are not.
function cardsAndPhones(text) {
  const cards = findCards(text), inside = cards.filter(({ text: value }) => !(cardGroups.test(value) && (isIssued(digitsOf(value)) || /^\d{4}(?:\D+\d{4}){3}$/.test(value))));
  if (!inside.length) return cards;
  let next = 0;
  const cut = findPhones(text).filter(({ index, text: { length } }) => {
    while (inside[next]?.index + inside[next]?.text.length <= index) next++;
    return inside[next]?.index < index + length;
  });
  return addMatches(text, cards, cut);
}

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
// Replaces addresses, bank accounts, cards and phone numbers first and names last, so that a name never splits an address or a marker.
export function redact(text, { names = [], emails = true, cards = true, phones = true } = {}) {
  let pieces = [{ text }];
  const mark = (find, marker) => {
    pieces = pieces.flatMap(piece => {
      if (piece.marker) return [piece];
      const result = [];
      let last = 0;
      for (const { index, text: value } of find(piece.text)) {
        if (index > last) result.push({ text: piece.text.slice(last, index) });
        result.push({ text: marker, marker: true, value });
        last = index + value.length;
      }
      if (last < piece.text.length) result.push({ text: piece.text.slice(last) });
      return result;
    });
  };
  if (emails) mark(findEmails, '[email]');
  if (cards) { mark(findAccounts, '[account]'); mark(phones ? cardsAndPhones : findCards, '[card]'); }
  if (phones) {
    mark(findPhones, '[phone]');
    pieces.forEach(({ value }, i) => {
      const next = pieces[i + 1];
      if (value && next && !next.marker) next.text = next.text.slice(sharedLength(value, pieces[i - 1]?.text ?? '', next.text));
      // 07 06 28 60 64 47 can also be read as 07 06 28 60 64, 93718 06436 2024 as 93718 06436 and a year, and 512 762 0171 4621191 as
      // 512 762 0171 and a local number.
      const before = pieces[i - 1], first = /^0[1-9]([ \u00a0])\d\d(?:\1\d\d){3}$/.test(value) ? /(?<![\d.,:/-])0[1-9][ \u00a0]$/ : /^0\d{4}[ \u00a0](?:19|20)\d\d$/.test(value) ? /(?<![\d.,:/-])[6-9]\d{4}[ \u00a0]$/ : /^0\d{3}(?!\d)/.test(value) && beforeLocal;
      if (first && before && !before.marker) before.text = before.text.replace(first, '');
    });
  }
  if (names.length) {
    const pattern = namePattern(names);
    mark(value => Array.from(value.matchAll(pattern), match => ({ index: match.index, text: match[0] })), '[redacted]');
  }
  return pieces.map(piece => piece.text).join('');
}
