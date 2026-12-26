// Finds bank accounts, card numbers and phone numbers in plain text. Used through extract.js.
// Each finder returns [{ index, text }] in order. They run in one pass, so a log of several MB stays fast. Tables of plain numbers take up to 3 seconds for 1 MB. No page access.
import { DASHED, FRACTION, IPV4, ISO_DAY, SLASHED, TIME, clock } from './extract-values.js';
import { NUMBER_WORDS, PHONE_NAMES } from './phone-words.js';

// ---- Bank account, card and phone numbers ----

// Digits of other scripts (０９０, ٠٥٠, ०९८) as 0 to 9, and full-width letters and signs between digits as the usual ones, at the same length.
// The minus sign, the hyphens and dashes of other keyboards (−‐‒―) and the Japanese long sign (ー) count as a hyphen between digits.
let digitValues;
const otherSign = /(?!\d)[\p{Nd}\uff0b\uff0d\uff08\uff09\uff0e\uff0f\u3000\uff21-\uff3a\uff41-\uff5a]|[\u2010\u2012\u2015\u2212\u30fc\ufe63\uff1a\uff70](?<=[\p{Nd})\uff09].)(?=[\p{Nd}(\uff08])/gu;
export function plainDigits(text) {
  if (!/[^\0-\u024f]/.test(text)) return text;
  return text.replace(otherSign, char => {
    if (char === '\u3000') return ' ';
    if (/[\u2010-\u2212\u30fc\ufe63\uff70]/.test(char)) return '-';
    if (char >= '\uff01') return char.length > 1 ? char : String.fromCharCode(char.charCodeAt(0) - 0xfee0);
    // Each script has its digits from 0 to 9 one after the other.
    digitValues ??= new Map(Array.from(Array.from({ length: 0xa900 }, (_, i) => String.fromCharCode(i + 0x300)).join('').matchAll(/\p{Nd}/gu), ([digit], i) => [digit, i % 10]));
    return digitValues.get(char) ?? char;
  });
}
// Finders work on that text and give what was written.
const asWritten = find => text => {
  const plain = plainDigits(text), found = find(plain);
  return plain === text ? found : found.map(match => ({ ...match, text: text.substr(match.index, match.text.length) }));
};

// How long an IBAN is in each country, so that the words behind it are not taken for a part of it.
export const IBAN_LENGTHS = Object.fromEntries('AD24 AE23 AL28 AT20 AZ28 BA20 BE16 BG22 BH22 BI27 BR29 BY28 CH21 CR22 CY28 CZ24 DE22 DJ27 DK18 DO28 EE20 EG29 ES24 FI18 FK18 FO18 FR27 GB22 GE22 GI23 GL18 GR27 GT28 HN28 HR21 HU28 IE22 IL23 IQ23 IS26 IT27 JO30 KW30 KZ20 LB28 LC32 LI21 LT20 LU20 LV21 LY25 MC27 MD24 ME22 MK19 MN20 MR27 MT31 MU30 NI28 NL18 NO15 OM23 PK24 PL28 PS29 PT25 QA29 RO24 RS22 RU33 SA24 SC31 SD18 SE24 SI19 SK24 SM27 SO23 ST25 SV28 TL23 TN24 TR26 UA29 VA22 VG24 XK20 YE30'
  .split(' ').map(entry => [entry.slice(0, 2), Number(entry.slice(2))]));
// The same for countries that write account numbers like an IBAN, but are not on the official list
export const OTHER_IBAN_LENGTHS = Object.fromEntries('AO25 BF28 BJ28 CF27 CG27 CI28 CM27 CV25 DZ26 GA27 GQ27 GW25 IR26 KM27 MA28 MG27 ML28 MZ25 NE28 SN28 TD27 TG28'
  .split(' ').map(entry => [entry.slice(0, 2), Number(entry.slice(2))]));
// "at", "is", "no", "it" and "do" are words too: "at 10 Park Road on Monday" has the length of an account in Austria and by chance its
// check digits. So these countries need digits where their accounts have them, and the others at least six behind the check digits.
const DIGITS_ONLY = new Set('AE AT BA BE BI CR CZ DE DJ DK EE EG ES FI FO GL HR HU IL IS LT LY ME MN MR NO PL PT RS SD SE SI SK SO ST TL TN VA XK'.split(' '));
const ACCOUNT_DIGITS = { AL: /^\d{8}/, BY: /^.{4}\d{4}/, DO: /^.{4}\d{20}/, IT: /^[A-Z]\d{10}/i };
const isAccountLike = (country, value) => DIGITS_ONLY.has(country) ? /^\d+$/.test(value) : (ACCOUNT_DIGITS[country]?.test(value) ?? true) && digitsOf(value).length > 5;
// Chinese and Japanese have no spaces: 账号DE89… is an account number.
const accountStart = /(?<![\p{Script=Latin}\p{N}])[A-Z]{2} ?\d{2}(?=[ \u00a0\u202f-]{0,2}[A-Z\d])/giu;
// Whether an IBAN in capitals and without spaces has the right check digits
export function hasAccountCheck(value) {
  let remainder = 0;
  for (const char of value.slice(4) + value.slice(0, 4)) remainder = Number(String(remainder) + parseInt(char, 36)) % 97;
  return remainder === 1;
}
// International bank account numbers (IBAN) with the right check digits, or written in groups of four, or behind the word "IBAN". For the
// countries that are not on the official list, the groups alone are not enough.
export const findAccounts = asWritten(text => {
  const found = [], source = text.replace(writtenOut, zeros);
  let last = 0;
  for (const { 0: head, index } of source.matchAll(accountStart)) {
    const country = head.slice(0, 2).toUpperCase(), size = IBAN_LENGTHS[country] ?? OTHER_IBAN_LENGTHS[country];
    if (index < last || !size) continue;
    const row = source.slice(index, index + 70).match(/^[A-Z\d]+(?:[ \u00a0\u202f-]{1,2}[A-Z\d]+)*/i)[0];
    let end = 0, value = '';
    for (; end < row.length && value.length < size; end++) value += row[end].replace(/[^A-Z\d]/i, '');
    if (value.length < size || /[A-Z\d]/i.test(row[end] ?? '') || !isAccountLike(country, value.slice(4))) continue;
    const written = country in IBAN_LENGTHS && /^[A-Z]{2} ?\d\d(?:[ \u00a0\u202f-]{1,2}[A-Z\d]{4})+(?:[ \u00a0\u202f-]{1,2}[A-Z\d]{1,3})?$/i.test(row.slice(0, end));
    if (!written && !hasAccountCheck(value.toUpperCase()) && !/iban[^\p{L}\d\n]{1,6}$/iu.test(source.slice(Math.max(0, index - 12), index))) continue;
    last = index + end;
    found.push({ index, text: text.slice(index, last) });
  }
  return found;
});

// Dates, times, IP addresses and UUIDs are blanked out at the same length first, so that no number runs into them.
const DOTTED_DATE = '(?<![\\d.])(?:0?[1-9]|[12]\\d|3[01])\\.(?:0?[1-9]|1[0-2])\\.(?:19|20)?\\d{2}(?!\\d|\\.\\d)|(?<![\\d.])(?:19|20)\\d{2}\\.(?:0[1-9]|1[0-2])\\.(?:0[1-9]|[12]\\d|3[01])(?![\\d.])';
const COMPACT_DATE = '(?<!\\d)(?:19|20)\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])[-_ T](?=\\d{6}(?!\\d))\\d{6}';
// 2019-2024, but not in 011 2046-2086, 416.371.2055-1994 and 138 9459 2077-1986
const YEARS = '(?<!\\d|\\d[-–]|(?<!\\d)(?:0[1-9]\\d\\)?|\\(?[2-9]\\d\\d(?:\\) ?|[ .-])[2-9]\\d\\d|1[3-9]\\d \\d{4})[ .-])(?:19|20)\\d{2} ?[-–] ?(?:19|20)\\d{2}(?!\\d|[-–]\\d)';
// "2024-01-05-3" is something else than a date, "2024-01-05-555-123-4567" is a date and a phone number.
// So is one in front of a number with a zero, "05-01-2024-0171 1234567", but not of a second date: 2024-01-05-01 2024-01-06.
const PHONE_BEHIND = '(?:\\d{9,}|\\d{3}-\\d{3}-\\d{4}|[2-9]\\d\\d[ .-]\\d{3}[ .-]\\d{3,4}|1[3-9]\\d \\d{4} \\d{4}|(?=0(?:[ ./-]?\\d){7})0[1-9]\\d{0,3}[ ./-](?!(?:19|20)\\d\\d-)\\d+)(?!\\d)';
const DATE_END = `(?!\\d|-(?!${PHONE_BEHIND})\\d)`;
// "10:30:00,089 123456" may be a row of a table with a phone number, and "10:30:00,612 34567" is one when the cell ends there. In a log, text
// follows behind the number of a process.
const NEAR_PHONE = FRACTION.replace(',\\d{3}', ',(?!0\\d\\d[ /.-]\\d{5}|\\d{3}[ .-]\\d{5}[ \\t]*(?:[\\r\\n\\0,;|]|$))\\d{3}');
// In "2017-10-05-0412 397 929" a phone number follows and no time.
const NO_AREA = '(?!0[1-9]\\d\\d(?:[ /-]\\d{6,8}|[ .-]\\d{3}[ .-]\\d{3,4}|[ .-]\\d{2,3}(?:[ .-]\\d\\d){2,3})(?!\\d))';
const FULL_DATE = `(?<!\\d|\\d-)[12]\\d{3}${ISO_DAY}(?:-[12]\\d{3}${ISO_DAY})?(?:-(?:${TIME}(?:-${TIME})?|${NO_AREA}(?:[01]\\d|2[0-3])(?:[0-5]\\d){1,2}|(?:[01]\\d|2[0-3])(?:-[0-5]\\d){1,2}))?${DATE_END}${clock(NEAR_PHONE)}?`;
// In 8 (48762) 6-12-34 and 8 (4852) 10-12-24 the last digits are none.
const SHORT_DATE = `(?<!\\d|\\d[/-]|(?<!\\d)[78](?: ?\\([034689]\\d{3,4}\\) ?|[ -](?:0[12]|[348]\\d)\\d{3}[ -]))(?:${SLASHED}|${DASHED})(?:-(?:${SLASHED}|${DASHED}|${TIME}))?(?!\\d|/\\d|-(?!(?<=(?:19|20)\\d\\d-|:\\d\\d-)${PHONE_BEHIND}|0[1-9]\\d{1,3} \\d{6,8}(?!\\d))\\d)`;
const S = '[ \\u00a0]?';
// "24/7", "7/24" and "24 h" behind a hotline are the hours in which it answers. The first ones are clear. The 24 of the others belongs to the
// phone number when that is not complete without it: 06 12 34 56 24 H. Martin
const HOURS = 'h(?:rs?|ours?|eures|oras|odin(?:y|a)?)?|std|stunden|saat|uur|or[eë]|ór[aá]k?|timer|timmar|tuntia|godzin[ay]?|giờ|jam|час(?:а|ов)?|годин[аи]?|ώρες|ώρ|שעות|ساعة|ساعت|घंटे';
const hours = new RegExp(`(?<!\\d|\\d[/.:])(?:(24/7(?:/365)?|7/24|24x7|24${S}(?:h|hrs?|std|j)\\.?${S}/${S}(?:24|7)(?:${S}[jdt])?|7${S}[jdtg]\\.?${S}/${S}7|24${S}(?:時間|时间|小时|小時|시간|ชั่วโมง))`
  + `|24${S}(?:${HOURS})(?![\\p{L}\\p{M}])|24(?:${S}[x×/]${S}|-)7|24/24|7/7)(?!\\d|[/.:]\\d)`, 'giu');
// Numbers in pairs, or with pairs at the end, that lack the last pair: 06 12 34 56, 0212 345 67, 612 34 56, 22 345 67, 12 34 56
const pairMissing = /(?:(?<!\d\d[ \u00a0.-])0[1-9](?:[ \u00a0.-]\d\d){3}|(?<!\d)0\d{1,3}\)?[ \u00a0./-]{1,2}\d{3}[ \u00a0.-]\d\d|(?<!\d[ \u00a0.-]?)(?:[5-9]\d\d(?:[ \u00a0.-]\d\d){2}|[2-9]\d[ \u00a0.-]\d{3}[ \u00a0.-]\d\d|[2-9]\d(?:[ \u00a0.-]\d\d){2}))[ \u00a0.-]$/;
function withoutHours(found, clear, index, all) {
  const front = clear ? null : /(?:\(?\+|\()?\d[\d \u00a0()./-]*$/.exec(all.slice(Math.max(0, index - 30), index))?.[0];
  if (!front) return zeros(found);
  const digits = digitsOf(front), prefix = /^(?:\(?\+|00(?=[1-9]))/.exec(front)?.[0], land = prefix && readCountry(digitsOf(front.slice(prefix.length)).replace(/^(\d+?)(?<=^(?:3[0-46]|4[0-9]))0/, '$1'));
  if (land) {
    const size = digitsOf(front.slice(prefix.length)).length - land.code.length;
    return size < land.least || size + 2 <= land.high && /\D\d{3}\D\d\d\D$/.test(front) ? found : zeros(found);
  }
  // 0800-24-7 is a whole number.
  return pairMissing.test(front) || found.endsWith('-7') && digits.length < 8 || digits[0] === '0' && digits.length > 5 && digits.length < 8 ? found : zeros(found);
}
const UUID = '\\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\\b';
const notPhones = new RegExp(`${UUID}|${FULL_DATE}|${SHORT_DATE}|${DOTTED_DATE}|${COMPACT_DATE}|${YEARS}|(?<![\\d.])${IPV4}(?!\\d|\\.\\d)|(?<!\\d)\\d{1,2}:\\d{2}(?::\\d{2}${NEAR_PHONE})?(?!\\d)`, 'gi');
const zeros = found => '\0'.repeat(found.length);
// Rows of a file in hexadecimal or octal digits, as hexdump, xxd and od write them: 00000010  00 11 22 33 44 55 66 77. They have 8 or 16
// bytes, or as many as there are characters behind them. Two French phone numbers have ten pairs. Groups of four digits may be
// cards, so there a letter, three groups of zeros or the 16 characters have to show what it is.
const HEX = '[\\da-f]{2}', PAIRS = `${HEX}(?: {1,2}${HEX}){7}`, OCTAL = '[0-3][0-7]{2}(?: +[0-3][0-7]{2}){7}', END = '[ \\t]*\\r?$';
// Wireshark writes four digits in front, and tcpdump 0x0050:
const dumpRow = new RegExp(`^(?:[\\da-f]{3}0[ \\t]{2,3}${PAIRS} {1,2}${PAIRS}(?![ \\t]?[^\\s\\0])|0x[\\da-f]{4,8}:[ \\t]{1,3}(?:${PAIRS}(?: {1,2}${PAIRS})?|(?:(?:${HEX}){2} ){0,7}${HEX}(?:${HEX})?)(?=[ \\t]{2}|${END})|0[\\da-f]{4,6}[08]:?[ \\t]{1,3}(?:${PAIRS}(?: {1,2}${PAIRS})?(?![ \\t]?[^\\s\\0])|((?:${HEX} {1,2}){1,16}) *(?=\\|([^\\n]{1,16})\\|${END})|${OCTAL}(?: +${OCTAL})?(?=${END})`
  + `|(?=[\\d ]{0,38}[a-f]|[\\d ]*?(?: 0000){3}|[\\d ]{39}  [^\\n]{16}$)(?:${HEX}){2}(?: (?:${HEX}){2}){7}(?!\\S))|[ \\t]{0,8}(?=[\\da-f][\\d ]{0,46}[a-f]|[a-f])${PAIRS}(?: {1,2}${PAIRS})?(?=${END}))`, 'gim');
// The other layouts of od and hexdump have columns of the same width: 0000020 000003 000076 000001 …
// The address in front may have a colon (xxd) or four digits (Wireshark).
const columnRow = /^((?:[\da-f]{6,8}:?(?= )|[\da-f]{4}(?=  [\da-f]{2} ))?)( [^\n]{2,150})$/gim;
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
  // Eight columns of four digits may be two cards, see dumpRow. Four without a letter may be one card, or two phone numbers of eight digits.
  const isCard = columns.length === 4 && !/[a-f]/i.test(columns.join('')) && (columns.filter(column => column.startsWith('000')).length < 2 || isIssued(columns.join('')));
  if (size === 5 && columns.length < 8 && isHex && !isCard && all(/^[\da-f]{4}$/i)) return 2;
  if (size === 12 && all(/^[0-3][0-7]{10}$/) || size === 9 && isHex && all(/^[\da-f]{8}$/i)) return 4;
  return size === 17 && isHex && all(/^[\da-f]{16}$/i) ? 8 : 0;
}
// How long the columns of such a row are, or 0. The characters that od -z writes behind them are text. A row of another length than 16 bytes
// needs the next address behind it, or the one that the row before leads to: follows(bytes) tells whether they fit.
function columnsLength(address, row, behind, follows) {
  // The last row may be shorter. Behind it stands the address at which the file ends.
  const last = address && /^\n([\da-f]{6,8})[ \t\r]*(?:\n|$)/i.exec(behind)?.[1];
  const endsAt = size => last && [8, 10, 16].some(base => parseInt(last, base) - parseInt(address, base) === size);
  if (characterCells.test(row.padEnd(64)) && ((/[^\d\s]/.test(row) ? row.length > 32 : address && row.length === 64) || endsAt(row.length / 4))) return row.length;
  const [columns] = row.match(/^(?: +[^\s>]+)*/), cells = columns.match(/(?<! ) +\S+/g), size = cells?.[0].length;
  if (!cells || cells.length > 32 || cells.some(cell => cell.length !== size) || !/^(?: *>.{1,32}<)?$/.test(row.slice(columns.length))) return hexLength(address, row, follows);
  const bytes = bytesInColumn(address, cells.map(cell => cell.trim()), size), length = bytes * cells.length;
  return length && (length === 16 || endsAt(length) || endsAt(length - 1) || follows(length)) ? columns.length : hexLength(address, row, follows);
}
// The same for hexadecimal columns with characters behind two spaces or more: 00000010: 03003e00 01000000  ..>..... Wireshark has a wider gap
// in the middle. The characters may look like columns, so the number of bytes has to fit. In "10000010: 4539 1488 0343 6467  Ada" a customer number
// stands in front of a card, so rows without a letter need the characters of their bytes.
function hexLength(address, row, follows) {
  let found = 0, bytes = 0, size = 0;
  if (address) for (const { 0: cell, 1: value, index } of row.matchAll(/ {1,2}([\da-f]{2,16})(?![^ ])/giy)) {
    if (value.length % 2 || size && value.length > size) break;
    size ||= value.length;
    bytes += value.length / 2;
    const end = index + cell.length, columns = row.slice(0, end).trim().split(/ +/);
    const isSure = () => size === 2 && address.length < 6 || bytes > 15 && !columns.some((_, i) => isIssued(columns.slice(i).join('').slice(0, 16))) || /[a-f]/i.test(columns.join('')) || showsBytes(row.slice(end), columns);
    if (follows(bytes) && /^(?: {2}|$)/.test(row.slice(end)) && isSure()) found = end;
    if (value.length < size) break;
  }
  return found;
}
// Whether characters are those of these columns. xxd -e writes the bytes of each column from the last to the first.
function showsBytes(characters, columns) {
  const shown = reverse => columns.map(column => { const bytes = column.match(/../g); return (reverse ? bytes.reverse() : bytes).map(shownAs).join(''); }).join('').trim();
  return characters.trim() === shown(false) || characters.trim() === shown(true);
}
// A row that is indented, or quoted with "> ", is looked at without what stands in front.
const rowMargin = /^(?:[ \t]{1,16}|[ \t]{0,3}(?:> ?){1,4}[ \t]{0,16})(?=(?:0x)?[\da-f]{4,8}:?[ \t]{1,3}[\da-f]{2,16}(?![^\s]))/gim;
export function withoutDumps(text) {
  const source = blankDumps(text), margins = Array.from(source.matchAll(rowMargin), ({ 0: { length }, index }) => [index, index + length]);
  if (!margins.length) return source;
  const parts = margins.map(([start], i) => source.slice(margins[i - 1]?.[1] ?? 0, start)).concat(source.slice(margins.at(-1)[1])), plain = parts.join(''), found = blankDumps(plain);
  if (found === plain) return source;
  let at = 0;
  return parts.map((part, i) => { at += part.length; return found.slice(at - part.length, at) + (margins[i] ? source.slice(...margins[i]) : ''); }).join('');
}
// Whether characters are what a program writes for these bytes, with a full stop for all that cannot be seen: 47 03 17 is G..
const shownAs = byte => { const code = parseInt(byte, 16); return code > 31 && code < 127 ? String.fromCharCode(code) : '.'; };
const areWritten = (characters, bytes) => characters.length === bytes.length && bytes.every((byte, i) => characters[i] === shownAs(byte));
const shortRow = /^([\da-f]{3,7}0:? {1,3})((?:[\da-f]{2} {1,2}){1,16}) *(?=(\S[^\n\r]{0,15})\r?$)/gim;
function blankDumps(text) {
  // The address that the next row has to have after a row of a dump, where that row starts, and how many bytes the row before had
  let next = {};
  return text.replace(columnRow, (all, address, row, at) => {
    const end = at + all.length, behind = text.slice(end, end + 12), after = /^\n([\da-f]{4,8})(?![\da-f])/i.exec(behind)?.[1], known = next.at === at ? next : null;
    // How many bytes lie between this address and the next one. Its base is known from the rows before: 0000010 follows 0000000 after 16 bytes, or
    // after 8 in octal digits.
    const steps = after?.length === address.replace(':', '').length ? (known ? [known.base] : [16, 8, 10]).map(base => ({ base, address: parseInt(after, base), bytes: parseInt(after, base) - parseInt(address, base) })).filter(({ bytes }) => bytes > 7 && bytes < 65 && bytes % 8 === 0) : [];
    let step = steps[0];
    const isNext = known && parseInt(address, known.base) === known.address;
    const length = columnsLength(address, row.trimEnd(), behind, bytes => { step = steps.find(step => step.bytes === bytes) ?? step; return step ? step.bytes === bytes : !!isNext && bytes <= known.bytes; });
    if (!length) return all;
    next = step ? { ...step, at: end + 1 } : {};
    return zeros(address + row.slice(0, length)) + all.slice(address.length + length);
  }).replace(dumpRow, (row, bytes, characters) => bytes && bytes.split(/ +/).length - 1 !== characters.length ? row : zeros(row))
    .replace(shortRow, (row, address, bytes, characters) => areWritten(characters, bytes.trim().split(/ +/)) ? zeros(row) : row);
}
const blank = text => withoutDumps(text).replace(writtenOut, zeros).replace(notPhones, zeros).replace(hours, withoutHours).replace(fixedAmount, zeros).replace(dottedAmount, zeros);
const digitsOf = value => value.replace(/\D/g, '');
export function hasCheckDigit(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let digit = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2) digit = digit * 2 - (digit > 4 ? 9 : 0);
    sum += digit;
  }
  return sum % 10 === 0;
}
// Whether digits are the month of an expiry date: 12/27, 03 / 28, 5.2027
const isMonth = (digits, after) => /^(?:0?[1-9]|1[0-2])$/.test(digits) && /^(?:[/.-]| [/-] )\d\d(?:\d\d)?(?!\d|[.-]\d)/.test(after);
// Words in front of a number that is no phone number. "To order", "in any case" and "caller ID" say nothing of the kind.
const reference = /(?:^|[^\p{L}])(?:(?<!\bto\s+)orders?|tickets?|invoices?|(?<!\b(?:in|any|no|this|that|which|either|each|every|most|some|all|worst|best)\s+)cases?|ref(?:erence)?|serial|(?<!\b(?:caller|contact|phone|mobile|whats ?app|viber|sms|fax)[\s_-]*)id|sku|tracking|part|item)[\s\0:#.,-]*(?:(?:no|nr|numbers?|id)[\s\0:#.,-]*)?$/iu;
const listWord = /(?:^|[^\p{L}])(?:ports?|sizes?|steps?|bytes?|grid|pixels?|rgba?|colou?rs?|offsets?|scores?|marks?|grades?|results?|points?)[\s:=]*$/iu;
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
// "ports 21 22 80 443" are a list, whatever their lengths are.
const USUAL_PORTS = new Set([20, 21, 22, 23, 25, 53, 67, 68, 69, 80, 88, 110, 111, 123, 135, 137, 138, 139, 143, 161, 162, 389, 443, 445, 465, 514, 587, 631, 636, 853, 993, 995, 1080, 1194, 1433, 1521, 1723, 1883, 2049, 2375, 2376, 3000, 3128, 3306, 3389, 5000, 5060, 5061, 5432, 5672, 5900, 5984, 5985, 6379, 6443, 8000, 8080, 8081, 8086, 8123, 8443, 8883, 8888, 9000, 9090, 9092, 9100, 9200, 9300, 9443, 10000, 11211, 27017, 32400, 51820]);
// "sizes 256 512 1024" and "ports 80 443 3306 5432 8080": a word such as "ports" stands in front of phone numbers too, as in "True
// Colors 555 123 4567" and "size 38 612 345 678". So the numbers have to show that they are a list: three of the same length rise,
// and no phone number of a common layout begins at the first of them or behind short ones. "rgb 255 87 51" is a colour.
function isNamedList(before, groups) {
  if (!listWord.test(before) || isCalled(before)) return false;
  if (isList(groups)) return true;
  if (/rgba?[\s:=]*$/i.test(before) && groups.every(group => Number(group) < 256) && (groups.length === 3 || groups.length === 4 && (!hasPhoneLayout(groups) || groups.every(group => group.length === 3)))) return true;
  const values = groups.map(Number);
  // Marks of up to 100. 98 87 76 91 is a phone number in Norway, but not behind these words.
  if (/(?:scores?|marks?|grades?|results?|points?)[\s:=]*$/i.test(before)) return values.length > 2 && values.every((value, i) => value <= 100 && !/^0\d/.test(groups[i]));
  if (!isRising(values)) return false;
  if (/ports?[\s:=]*$/i.test(before) && values.length > 2 && values.every(value => USUAL_PORTS.has(value))) return true;
  // 80 443 8080 8443 have the layout of a Chinese number behind the 80. Such numbers begin with 13 to 19, and others with the code of a country.
  if (/ports?[\s:=]*$/i.test(before) && groups.length > 3 && values.at(-1) < 65536 && groups.some((group, i) => group.length > 3 && group.length === groups[i + 1]?.length) && !hasPhoneLayout(groups)
    && !groups.some((group, i) => COUNTRY.test(group) && groups.slice(i + 1).join('').length > 7 || NORTH_AMERICA.test(shapeOf(groups.slice(i, i + 3))) || CHINA.test(groups.slice(i, i + 3).join('-')))) return true;
  if (!groups.some((group, i) => group.length === groups[i + 1]?.length && group.length === groups[i + 2]?.length)) return false;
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
// What stands in front of the whole list when other phone numbers lie between, as in "Phone numbers:" with one on each line. A number that is
// hidden already, such as a card, consists of \0. The last place is kept, so that a table is not read again for each of its numbers.
let lastList = {};
function inFrontOfList(text, index) {
  const known = lastList.text === text && lastList.index < index ? lastList : { index: -1 };
  let from = index;
  for (let code; from > 0 && from !== known.index && index - from < 401 && ((code = text.charCodeAt(from - 1)) < 65 || code === 160);) from--;
  if (from === known.index) from = known.from;
  lastList = { text, index, from };
  const row = index - from > 30 && index - from < 401 ? text.slice(from, index) : '', first = row.search(/[\d\0][\d\0 \u00a0().+-]{5}/);
  return first < 0 || /[^\d\0\s().+,;/|&-]/.test(row.slice(first)) ? inFront(text, index) : text.slice(Math.max(0, from - 60), from + first);
}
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
function groupsOf(row) {
  const groups = [], isDigit = at => { const code = row.charCodeAt(at); return code > 47 && code < 58; };
  for (let at = 0; at < row.length; at++) {
    if (!isDigit(at)) continue;
    const start = at;
    while (isDigit(at)) at++;
    groups.push({ start, end: at, digits: row.slice(start, at) });
  }
  return groups;
}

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
  let at = start, cuts = false, clear = false;
  const isCut = ({ index, text }) => /\d/.test(text.slice(0, Math.max(0, start - index)) + text.slice(end - index));
  // Groups of different length, as in 88 0532 617 02 21, are far more often parts of phone numbers than a card.
  if (!regular && phones.some(phone => isCut(phone) && isClear(phone.text) && isPhone(phone))) return 'cut';
  const layouts = [];
  for (const phone of phones) {
    const { index, text } = phone;
    const stop = index + text.length, afterStart = index < start && /\d/.test(text.slice(0, start - index));
    if (digitsOf(text).length > 8 && isPhone(phone)) {
      // 090-5873-7819 12345: a phone number with hyphens, a space, and a postcode.
      if (mixed && text.includes('-') && (stop < end && /\s/.test(masked[stop]) || index > start && /\s/.test(masked[index - 1]))) return 'cut';
      // 020 7945 7034 12345: all but the first digits of a phone number, and a postcode.
      if (afterStart && /^(?:[0+(]|[78]\D)/.test(text) && /^\s\d{4,5}$/.test(masked.slice(stop, end))) return 'cut';
    }
    if (index > at + 3) return ''; // More than a gap: digits that belong to no phone number.
    if (isCut(phone)) {
      cuts = true;
      clear ||= CLEAR_PHONE.test(text);
    }
    layouts.push(text.replace(/\d/g, '0'));
    at = index + text.length;
  }
  const inside = phones.filter(phone => phone.index >= start && phone.index + phone.text.length <= end);
  if (cuts && at >= end && (clear || layouts.length > 1 && new Set(layouts).size === 1) && (phones.every(isPhone) || inside.some(isPhone))) return 'cut';
  return inside.some(phone => CLEAR_PHONE.test(phone.text) && isPhone(phone)) ? 'whole' : '';
}
// 0170 4111 1111 1111 1111 and 4111 1111 1111 1111 0170 123456: four groups that take the area code of a phone number along are
// less sure than others that share digits with them.
const besidePhone = (row, groups, from, to) => /^0[1-9]\d?$/.test(groups[from - 1]?.digits) || /^0[1-9]\d\d$/.test(groups[to].digits) && /^(?:\d{3}|\d{5,})$/.test(groups[to + 1]?.digits) || /\+\d[\d ()-]{0,8}$/.test(row.slice(0, groups[from].start));
function cardsIn(masked, isPhone, known) {
  const found = [];
  let near;
  const phonesNear = (from, to) => (near ??= phonesAround(masked, known?.(), masked)).between(from, to);
  for (const { 0: row, index } of masked.matchAll(cardRow)) if (row.length > 12) cardsInRow(masked, row, index, found, phonesNear, isPhone);
  return found;
}
// Whether phone numbers begin right behind a place and leave at most an extension or a year in front of the end
const isBehindAmount = (phones, start, end, isPhone) => { const last = phones.at(-1); return !!last && phones.every(isPhone) && phones[0].index > start - 1 && phones[0].index < start + 3 && digitsOf(phones[0].text).length > 8 && last.index + last.text.length > end - 7; };
// A function for each row, as at phonesIn()
function cardsInRow(masked, row, index, found, phonesNear, isPhone) {
  const groups = groupsOf(row), afterLetter = /[a-z]/i.test(masked[index - 1] ?? '');
  const possible = [];
  for (let from = 0; from < groups.length; from++) {
    // In a long table most numbers are left out here: a number that begins like no card is one only in four groups of four.
    if (!cardStart.test(groups[from].digits.length > 1 ? groups[from].digits : groups[from].digits + groups[from + 1]?.digits) && groups[from].digits.length !== 4) continue;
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
      if (!valid && (to - from !== 3 || digits.length !== 16)) continue;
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
      const across = (rank === 3 || /-6-/.test(shape) && !cardIssuer.test(digits)) && phonesAcross(phonesNear(index + groups[from].start, index + groups[to].end), masked, index + groups[from].start, index + groups[to].end, { mixed: gaps.size > 1, regular, isPhone });
      // In "$57,872 812 3456 5101" the 872 are thousands: without the amount, a phone number begins behind them.
      const amountEnd = rank === 3 && groups[from].digits.length === 3 && /[$€£¥￥₹₩₽]\d{1,3}(?:[.,]\d{3})*[.,]$/.exec(masked.slice(Math.max(0, index + groups[from].start - 14), index + groups[from].start))?.[0];
      if (amountEnd && !(/^.\d{3},$/.test(amountEnd) && behindCellPhone(groups.slice(from, to + 1).map(group => group.digits)) >= 0) && isBehindAmount(phonesNear(index + groups[from].start, stop), index + groups[from].end, stop, isPhone)) continue;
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
// Numbers that may be cards, for callers that look at the words around them themselves. isPhone may be stricter than findPhones:
// { index, text } => whether a card has to leave this phone number whole.
export const findCardCandidates = (text, isPhone = () => true, known) => cardsIn(blank(text), isPhone, known);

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
    const row = match.replace(/(?<![ -])[ -]+$/, '');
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
function cardsOf(text, known, masked = blank(text)) {
  const rows = withoutDumps(text), plain = rows.replace(writtenOut, zeros), found = addMatches(text, cardsIn(masked, () => true, known), findCardsAsBefore(rows));
  return plain === rows ? found : addMatches(text, found, findCardsAsBefore(plain));
}
export const findCards = asWritten(text => cardsOf(text));

// How sure it is that some groups of digits are one phone number, or 0 if they are none. The surest kinds may be read
// out of a longer row, so that a postcode or a year next to them does not hide them.
const NORTH_AMERICA = /^(?:1-)?3-[23]-4$/;
const townStart = /^(?:8-0(?:1[5-7]|2[1-3])\d\d|[78]-[348]\d{4})-\d-\d\d-\d\d(?:-|$)/, startsWithTown = groups => groups[1]?.length === 5 && groups[2]?.length === 1 && townStart.test(groups.slice(0, 5).join('-'));
const isYear = group => group?.length === 4 && /^(?:19|20)\d\d$/.test(group);
// Russian numbers with the 8 or 7 in front, those of Belarus and Ukraine with 8 0 (only codes that few other
// countries have, because there the 8 may be the number of a row), Chinese mobile numbers and German ones that look like them behind 49, and Turkish
// numbers with a separate 0. Towns whose area code has five digits have numbers of five, written 8 (49624) 2-34-56 and 8 (01512) 2-34-56.
const RUSSIA = /^(?:[78]-?[3489]\d\d|8-0(?:17|2[59]|33|39|44|6[3678]|73|9[2-9]))-(?:\d{3}-(?:\d\d-\d\d|\d{4})|\d{7})$|^8-0(?:1[56]\d|17[467]|2[1-3]\d)-(?:\d\d-\d\d-\d\d|\d{3}-\d{3}|\d{6})$|^(?:8-0(?:1[5-7]|2[1-3])\d\d|[78]-[348]\d{4})-(?:\d-\d\d-\d\d|\d\d-\d{3}|\d{5})$/, CHINA = /^(?:86-|49-(?=1[5-7]))?1[3-9]\d-\d{4}-\d{4}$/, TURKEY = /^0-[2-9]\d\d-\d{3}-(?:\d\d-\d\d|\d{4})$/;
// Layouts that lists of other numbers rarely have.
const PHONE_SHAPE = /^(?:3-4|3-3-[34]|3-2-2-2|2-3-2-2|3-2-3|5-5|2-5-4|2-4-4|4-3-3|3-7)$/;
// Layouts of numbers without "+", zero or brackets in front, and with the code of a country instead. They are needed only where a
// row holds more than one number: "612 345 678 652 164 131" are two phone numbers. An 8 is dialled in front of numbers in Russia.
const LAYOUT = /^(?:1-(?:1-)?(?:2-2-2-2|2-4-4|2-[56]|3-2-2|3-3-2|3-3|3-4|3-5|4-4|7|8)|2-(?:1-4-4|2-2-2(?:-2)?|2-[34]|3-2-2|3-[345]|4-[34]|5-4|[6-9])|3-(?:1-2-2-2|2-2(?:-2){0,2}|2-2-3|2-[34]|3-2(?:-2)?|3-3(?:-[34])?|3-4|4-[34]|[4-8])|4-(?:2-2-2|3-[234]|4-3|[4-7])|5-(?:2-2|[3-6]))$/;
const COUNTRY = /^(?:[178]|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|2[1-689]\d|3[578]\d|42[013]|5(?:0[1-9]|9\d)|6[789]\d|8[05789]\d|9[679]\d)$/;
// "Room 44 - 20 7946 0958" and "Phone list, row 12 - 206 555-0147" begin with the number of something else.
const placeWord = /(?:^|[^\p{L}])(?:rooms?|rm|suite|ste|apt|apartment|unit|desk|floor|building|bldg|block|table|gate|level|house|ext(?:ension)?|team|group|rows?|lines?|entry|page|id|zimmer|gebäude|haus|tisch|etage|raum|platz|zeile|salle|chambre|sala|habitaci[oó]n|fila|#)[\s:.#]*$/iu;
// "No. 11 - 98765-4321", but not "Phone no. 11 - 98765-4321"
const numberWord = /(?:^|[^\p{L}])(?:no|nr|nº|n°|№)[\s:.#]*$/iu;
// Up to two other words may stand between it and the number: "Telefonnummer von Anna: ". "Headphones" and "iPhone" are something else.
const phoneName = new RegExp(`(?:(?<!(?<!\\p{L})(?:i-?|head|ear|micro|mega|saxo|xylo|gramo))${PHONE_NAMES}|(?<!\\p{L})(?:mobil\\p{L}*|тел\\p{L}*|call|dial|ring|contact)(?!\\p{L}))[^\\p{L}\\d\\n]*(?:\\p{L}+[^\\p{L}\\d\\n]+){0,2}$`, 'iu');
// Whether such a word stands in front. The pattern is long, so only what lies behind the last digit and line break is searched.
function isCalled(before) {
  let from = before.length;
  for (let code; from > 0 && (code = before.charCodeAt(from - 1)) !== 10 && !(code > 47 && code < 58);) from--;
  const words = before.slice(from);
  return /\p{L}/u.test(words) && phoneName.test(words);
}
// The same for digits without separators, where more has to show what they are: the word stands right in front of them, or in front of a
// list of numbers.
const CALLS = 'contact|kontakt|contacto|contato|contatto|call|dial|ring|anrufen|appele[rz]|llam[ae]r?|chiam[ai]r?e?|ligue|hubungi|звон\\p{L}*|ватсап|вотсап';
const PHONE_LABEL = `${PHONE_NAMES}|(?<!\\p{L})(?:t[eé]l[eé]?(?:f|ph)[oóô]n\\p{L}*|phones|${CALLS})(?!\\p{L})|(?<![\\p{L}\\d])wa\\.me/`;
// "Phone 1:", "Tel. (2)" and "phone no. 3 =" count the numbers of a person, "iPhone 15:" is a model. The number may stand on the line below.
const COUNTER = '(?:(?<!i-?phones?[^\\p{L}\\d\\n]*)\\d{1,2}(?=[^\\p{L}\\d\\n]{0,2}[:=(：]|\\)?[ \\u00a0]+$)[^\\p{L}\\d\\n]*)?';
const phoneLabel = new RegExp(`(?:${PHONE_LABEL})[^\\p{L}\\d\\n]*(?:${NUMBER_WORDS}(?:是|は|는|은)?(?!\\p{L})[^\\p{L}\\d\\n]*|(?:nomor|नंबर|me|us|him|her|them|now|back|at|on|or|is|the|my|our|your|office|home|work|private|privat|mobile?|cell|direct|direkt|unter|under|au|al|via)[^\\p{L}\\d\\n]+){0,3}${COUNTER}(?:\\([^()\\d\\n]{1,20}\\)[^\\p{L}\\d\\n]*)?(?:\\n[^\\p{L}\\d\\n]*)?(?:[\\d\\0][\\d\\0 \\u00a0().+-]{5,}(?:[,;/|&、，；\\s]|or|and|und|oder|ou|et|или)[ \\t]*)*[^\\p{L}\\d\\n]*$`, 'iu');
// These words stand in front of dates too: "last contact 20240105", "SMS 20240105 10:30". Behind "Tel" or "Phone" that is a number in Denmark.
const callWord = new RegExp(`(?<!\\p{L})(?:${CALLS}|sms|whats ?app|viber)(?!\\p{L})`, 'giu');
function isDay(digits) {
  const [, year, month, day] = /^((?:19|20)\d\d)(\d\d)(\d\d)$/.exec(digits) ?? [];
  return !!year && month > 0 && month < 13 && day > 0 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}
function hasKnownLength(digits) {
  const land = digits.length > 10 && readCountry(digits);
  return !!land && digits.length <= land.code.length + land.high && digits.length >= land.code.length + land.least;
}
// "5511912345678 (WhatsApp)" and "1712345678 mobile" at the end of a line or cell
const nameBehind = new RegExp(`^[ \\u00a0]?(?:\\([ ]?${PHONE_NAMES}[^()\\d\\n]{0,15}\\)|(?<=[ \\u00a0])${PHONE_NAMES}(?=[ \\t\\r]*(?:$|[\\n,;|)])))`, 'iu');
// Whether a number stands in a table below a heading such as "phone 1" or "Customer phone no.", but not "Calls per phone" and "iPhone"
const phoneColumn = new RegExp(`^[^\\p{L}\\d]*(?!.*(?<!\\p{L})(?:per|by|pro|par|por|with|mit|id|calls?)(?!\\p{L}))(?:\\p{L}+[ _-]+){0,2}(?<!(?<!\\p{L})(?:i-?|head|ear|micro|mega|saxo|xylo|gramo))${PHONE_NAMES}(?:[ _.-]*${NUMBER_WORDS})?[ _.-]*(?:\\(?\\d{1,2}\\)?)?(?: ?\\([^()\\d]{1,20}\\))?[^\\p{L}\\d]*$`, 'iu');
let lastTable = {};
function inPhoneColumn(text, index) {
  // A row has at most 1000 characters in front of the number. The search ends there, or one long line would be read again for each of its numbers.
  const front = Math.max(0, index - 1000), start = front + text.slice(front, index).lastIndexOf('\n') + 1;
  if (start === front) return false;
  const sign = (/[\t;|,](?=[^\t;|,]*$)/.exec(text.slice(start, index)) ?? /^[^\n]{0,40}?([\t;|,])/.exec(text.slice(index, index + 60)))?.at(-1);
  if (!sign) return false;
  // The heading is the first line behind an empty one. It is kept, so that a long table is searched once.
  if (lastTable.text !== text || index < lastTable.from || index >= lastTable.to) {
    const from = text.lastIndexOf('\n\n', start - 1), top = from < 0 ? 0 : from + 2, to = text.indexOf('\n\n', index);
    lastTable = { text, from: top, to: to < 0 ? text.length : to, head: text.slice(top, Math.min(text.indexOf('\n', top), top + 2000)) };
  }
  const { from, head } = lastTable, cells = head.split(sign), end = text.indexOf('\n', index), row = text.slice(start, Math.min(end < 0 ? text.length : end, start + 2000)).split(sign);
  const name = cells[text.slice(start, index).split(sign).length - 1];
  return start > from && cells.length === row.length && name.length < 200 && phoneColumn.test(name);
}
// Whether 7 to 15 digits are a phone number because of the words in front of them. More than 12 need the code of a country and the length
// that numbers have there, so 1712345678901 is a time stamp behind "call at" too. With such a code, a name may stand between them.
function isLabelled(digits, before, behind, inColumn) {
  if (digits.length > 9 && (digits.length < 13 || hasKnownLength(digits)) && (nameBehind.test(behind) || inColumn())) return true;
  // CEP is a postcode of eight digits in Brazil, and in Turkey the word for a mobile phone, whose numbers have ten.
  if (!/\p{L}/u.test(before) || digits.length === 8 && /(?<!\p{L})cep[^\p{L}\d]*$/iu.test(before)) return false;
  const known = hasKnownLength(digits);
  if (digits.length > 12 && (!known || numberOfThing.test(before))) return false;
  // "Mobile" and "1234567 users" on the next line are the words of a table.
  if (/\p{L}[^\p{L}\d\n]*(?:\d{1,2}[^\p{L}\d\n]*)?\n[^\p{L}]*$/u.test(before) && !/^[^\S\n]*(?:$|[\n\0,;|/&(])/.test(behind)) return false;
  if (isDay(digits)) return phoneLabel.test(before.replace(callWord, '\n\n')) && !/\n[^\n]*$/.test(before);
  return phoneLabel.test(before) || known && isCalled(before);
}
// Whether the first group is the code of a country and the next ones are as long as a number there
function isAbroadBehind([code, ...groups], gaps) {
  const land = readCountry(code + groups.join(''));
  let size = 0;
  return !!land?.known && land.code === code && groups[0] !== '8' && groups.some((group, i) => { size += group.length; return !/^[-.]$/.test(gaps[i + 2] ?? '') && size >= Math.max(8, land.least) && size <= land.high; });
}
const shapeOf = groups => groups.map(group => group.length).join('-');
// What the lengths of groups alone say. A table has very many numbers but few shapes, so each shape is looked at once: from the shape of
// some groups, withGroup() leads to the one with one more group behind them. No layout has more than eight groups or nine digits in one.
// possible: without a zero, a sign or a word in front, such groups can be a phone number.
function newShape(shape, count) {
  const behind = shape.replace(/^\d+-?/, ''), america = NORTH_AMERICA.test(shape), layout = LAYOUT.test(shape), layoutBehind = LAYOUT.test(behind);
  const triple = /^(?:\d-){0,2}\d-4-4$|^1-3-3-/.test(shape), russia = /^(?:1-3|4)-(?:3-(?:2-2|4)|7)$|^1-4-(?:2-2-2|3-3|6)$|^1-5-(?:1-2-2|2-3|5)$/.test(shape);
  return { shape, count, singles: shape.match(/\b1\b/g)?.length ?? 0, america, layout, layoutBehind, triple, russia, extended: /^3-4-4-[1-4]$/.test(shape), usual: PHONE_SHAPE.test(shape), possible: count === 1 || america || layout || layoutBehind || triple || russia, next: [] };
}
// Up to 18 digits in more than nine groups have several groups of one digit.
const noGroups = newShape('', 0), otherShape = { ...newShape('other', 0), singles: 2 };
const withGroup = (kind, size) => kind === otherShape || size > 19 || kind.count > 8 ? otherShape : kind.next[size] ??= newShape(kind.count ? `${kind.shape}-${size}` : String(size), kind.count + 1);
function shapeKind(groups) {
  let kind = noGroups;
  for (const group of groups) kind = withGroup(kind, group.length);
  return kind;
}
function hasPhoneLayout(groups) {
  const kind = shapeKind(groups);
  return kind.layout || kind.layoutBehind && COUNTRY.test(groups[0]);
}
// Four numbers and more with a few digits, which no phone number has in such lengths, also not one with something in front or behind it:
// 48 32 0 96, 5 14 2 380
const isMixed = groups => groups.length > 3 && groups.join('').length < 10 && ![groups.slice(1), groups.slice(0, -1)].some(part => part.join('').length > 6 && LAYOUT.test(shapeOf(part)));
// Whether numbers with only spaces between them are ordinary ones. list says that they belong to a list. In a longer row, two groups
// of five digits are a phone number only where they begin like one in India: 98765 43210, but not 11248 17551.
// "12 36 32 266,248" ends with a number in thousands.
function isNumberRow(value, groups, { whole, before, behind, list }) {
  if (groups.length > 3 && groups.at(-1).length === 3 && groups.slice(0, -1).join('').length < 7 && !LAYOUT.test(shapeOf(groups)) && /^,\d{3}(?![\d,.]*\d)/.test(behind())) list = true;
  return (list || (!whole || isMixed(groups)) && (!hasPhoneLayout(groups) || /^[0-5]\d{4}$/.test(groups[0]))) && /^[\d \u00a0]+$/.test(value) && !isCalled(before());
}
// The longest international number has 15 digits. The prefix dialled in front of it does not count.
const isDialled = group => group?.[0] === '0' && /^(?:00|0011|011(?:[1-9]\d{1,2})?)$/.test(group);
// How many digits follow the code of a country, at least and at most. In other countries a number has 9 to 15 digits with the code.
const NATIONAL = {
  1: [10, 10], 7: [10, 10], 20: [9, 10], 27: [9, 9], 30: [10, 10], 31: [9, 9], 32: [8, 9], 33: [9, 9], 34: [9, 9], 36: [8, 9], 39: [8, 11], 40: [9, 9], 41: [9, 9], 43: [7, 13], 44: [9, 10], 45: [8, 8], 46: [7, 9], 47: [8, 8], 48: [9, 9], 49: [7, 11],
  51: [8, 9], 52: [10, 11], 54: [10, 11], 55: [10, 11], 56: [9, 9], 57: [8, 10], 60: [8, 10], 61: [9, 9], 65: [8, 8], 66: [8, 9], 81: [9, 10], 82: [8, 10], 84: [9, 10], 86: [10, 11], 90: [10, 10], 91: [10, 10], 92: [9, 10], 94: [9, 9], 98: [10, 10],
  212: [9, 9], 216: [8, 8], 225: [10, 10], 233: [9, 9], 234: [8, 10], 254: [9, 9], 351: [9, 9], 353: [8, 9], 359: [8, 9], 370: [8, 8], 371: [8, 8], 372: [7, 8], 375: [9, 9], 380: [9, 9], 385: [8, 9], 420: [9, 9], 421: [9, 9], 852: [8, 8], 880: [8, 10], 886: [8, 9], 966: [8, 9], 971: [8, 9], 972: [8, 9],
};
const country = /^(?:1(?=[2-9]\d\d[2-9])|7(?=[3489])|(?:39|225|24[12]|378)|(?:2[07]|2[1-69]\d|3[0-469]|3[578]\d|4[013-9]|42[013]|5[1-8]|5[09]\d|6[0-6]|6[789]\d|8[1246]|8[05789]\d|9[0-58]|9[679]\d)(?=[1-9]))/;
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
// Whether the first of these groups is the prefix of an international number. The code of a country stands behind it, and does not go on in the
// group after that: in "123 00 87 55" 00 is none. In "011 1234-2059 614" 011 is an area code, as nobody writes 1 234 205 9614 like that.
function isPrefix(groups) {
  if (!isDialled(groups[0])) return false;
  const [, behind = ''] = /^(?:0011|011|00)(.*)$/.exec(groups[0]), rest = (behind ? [behind] : []).concat(groups.slice(1, 9));
  const land = readCountry(rest.join(''));
  return !!land && land.code.length <= rest[0].length && (land.code !== '1' || rest[0].length === 1 || /^(?:4-(?:3-4|7)|7-4|11)(?:-|$)/.test(shapeOf(rest)));
}
// Whether groups with 00 in front may be a whole number with the code of a country
function isWholeAbroad(groups) {
  const digits = groups.join(''), land = readCountry(digits.slice(2));
  return !!land && (groups[0].length > 2 ? land.code.length <= groups[0].length - 2 : isPrefix(groups)) && mayBeWhole(digits.slice(2), '');
}
// Whether the four digits at the end belong to a number although they look like a year: 0221 4768 1936 and 0800 822 1975 have too few digits without them.
const needsEnd = groups => groups.join('').length < 13 && !(isYear(groups.at(-2)) && isPhoneAlone(groups.slice(0, -1))) && groups.slice(0, -1).some(group => group.length === 4);
// Whether a phone number may begin at the group in front of them, so that the last digits are a year: 022 0937 9396 1998. None begins like 105.
const beginsInFront = (front, groups) => !!front && !/^1(?![3-9]\d$)/.test(front) && isPhoneAlone([front, ...groups.slice(0, -1)]);
const hasYearBehind = (front, groups) => isYear(groups.at(-1)) && (!needsEnd(groups) || beginsInFront(front, groups));
const longest = (group, next) => group[0] !== '0' ? 15 : isDialled(group) || /^0(?:0|11)\d{11}/.test(group) ? 18 : /^00[1-9]\d{0,2}$/.test(group) && next?.[0] === '0' ? 16 : 15;
function phoneScore(value, groups, kind, place) {
  const digits = groups.join(''), count = digits.length;
  if (count < 7 || count > longest(groups[0], groups[1])) return 0;
  const { whole, long, abroad, first } = place, endsWithYear = count > 11 && isYear(groups.at(-1)) && /[\d)]\s+\d{4}$/.test(value);
  const area = groups[0] === '1' ? groups[1] : groups[0];
  // 792 55 1234 6829 does not begin with a number of its own.
  if (kind.america && (groups.length < 4 || groups[0] === '1') && (whole && !/ {2}/.test(value) || area?.length === 3 && area >= '2' && groups[groups.indexOf(area) + 1][0] !== '0' && (kind.shape.endsWith('3-3-4') || /[^\d ]/.test(value)))) return value[0] === '+' ? 110 : !first && kind.shape === '3-3-4' && isYear(groups[2]) && !/[^\d ]/.test(value) ? 70 : 90;
  // Budapest: 06 1 136 5726
  if (kind.shape === '2-1-3-4' && /^06([ -])1\1\d{3}\1/.test(value)) return 160;
  // Surer than two numbers next to each other: 138 9750 5402 12345 is a phone number and a postcode, +44 20 7807 2257 0 532 410 14 81 are two.
  // In +49 151 6468 3312 and 693 193 8960 2024 the same digits are the rest of a number.
  // An extension belongs to it: 138 0013 8000-12
  if (!abroad && kind.extended && /^1[3-9]\d([ \u00a0])\d{4}\1\d{4}-\d+$/.test(value)) return 150;
  if (!abroad && (first || !isYear(groups.at(-1))) && kind.triple && (CHINA.test(groups.join('-')) || TURKEY.test(groups.join('-'))) && !/ [-–] /.test(value)) return 150;
  if (/^\(?\+/.test(value)) return 100;
  // Surer than a number that begins with the zero in it: [98765 04321] 400001, [912 034 567] 28001
  if (place.postcode && /^(?:(?:2-)?5-5|3-3-3)$/.test(kind.shape)) return 110;
  const zero = digits[0] === '0';
  // A little surer than other numbers with a zero in front, so that several in a row are split behind five pairs.
  if (zero && kind.shape === '2-2-2-2-2') return 93;
  if (count === 13 && /^97[89]/.test(digits)) return 0;
  if (kind.russia && !/^\d(?:\)|\. )/.test(value) && (RUSSIA.test(groups.join('-')) || /^8[ \u00a0-]?\(0\d{2,3}\)/.test(value))) return 110;
  // The first half of 020 7305 8813 12345.
  if (zero && !whole && digits[1] !== '0' && count < 8) return 0;
  if (count > 13 && isPrefix(groups)) return 200;
  if (groups.length === 1) {
    // A plain row of digits: long enough for a phone, and not a time stamp. Behind a word such as "phone" it may be shorter, and with the
    // code of a country it may have 13 digits and more.
    return count >= 9 && (count < 13 || /^0(?:0|11)/.test(digits)) && !(count === 10 && digits[0] === '1') || isLabelled(digits, place.words(), place.behind(40), place.inColumn) ? first || count > 8 ? 60 : 45 : 0;
  }
  // Rows of single digits, and rows of years.
  if (kind.singles > 1 || (groups.length > 2 || !whole) && groups.every(isYear)) return 0;
  // 0171.1234567 and 312.5551234 are phone numbers, 0.0123456 and other rows with one full stop in each number are decimals.
  const areaCode = groups.length === 2 && (/^0\d/.test(groups[0]) || /^[2-9]\d\d\.[2-9]\d{6}$/.test(value));
  if (!areaCode && value.includes('.') && /^\d+\.\d+(?:[ \u00a0-]+\d+\.\d+)*$/.test(value)) return 0;
  if (zero && (/^0[1-9]/.test(digits) && count > 7 || /^00[1-9]/.test(digits) && !/^00[2-689]$/.test(groups[0]) && count > 9) && groups[0].length > 1) {
    // No national number has more than twelve digits. What follows then is a postcode or a year.
    // In 01385 002012 2024 the second group is no 00 with the code of a country.
    if (digits[1] === '0') return /^00\d{4}/.test(groups[0]) && count < 12 ? 80 : 100;
    const many = count > 12 + (groups[1] === '15');
    if (!first && groups.length > 2 && endsWithYear && hasYearBehind(place.front, groups)) return 75;
    if (place.year && kind.shape === '4-4-4') return 110;
    if (/-[\d.]+$/.test(value) || groups[0].length > 6 || /^0\d$/.test(groups[0]) && groups[1][0] !== '0') return many && groups.at(-1).length > 3 ? 80 : 90;
    return many ? 80 : kind.shape === '3-3-2-2-2' ? 85 : 90;
  }
  // Surer than the same with a year or an age behind it: 958-876-566 2024
  if (kind.shape === '3-3-3' && /^[2-9]\d\d([.-])\d{3}\1\d{3}$/.test(value)) return 56;
  // 612 34567 and 21 234567, but not 325  19113 in two columns.
  if (groups.length === 2 && count < 9 && !/^[34]-4$/.test(kind.shape) && !(count > 7 && kind.layout && !/\s{2}/.test(value))) return 0;
  if (!whole && !kind.usual && (!(long || place.year) || value.includes('.') && /(?<![\d.])\d+\.\d+(?![\d.])/.test(value))) return 0;
  if (isNumberRow(value, groups, place)) return 0;
  // A year at the start or the end of a row is hardly a part of the number: 2003 532 123 64 44 1993, 1998 612 345 678 2024
  // But 2038 8721 is a number in Denmark behind a phone word and in front of a postcode, and 42 010 8909 1959 may be an age and a number that is too short
  // without the last digits.
  const startsWithYear = isYear(groups[0]) && /^\d+\s/.test(value) && !place.isEight;
  if (startsWithYear && !whole) return 8;
  if (groups.length > 2 ? startsWithYear || !zero && (endsWithYear && !kind.usual && !(groups.length > 3 && /^[1-9]\d{1,3}$/.test(groups[0]) && /^0[1-9]/.test(groups[1]) && needsEnd(groups.slice(1))) || !first && count < 9 && isYear(groups.at(-1))) : count < 9 && !first && isYear(groups[1])) return 10;
  return 50 - Math.max(0, count - 11) / 2;
}
// Whether groups are a phone number without the help of what stands beside them. Behind a zero it has at most twelve digits, and
// others have more than eleven only with the code of a country, as have those behind 011: "$8,011 336 508 6504" is an amount.
function isPhoneAlone(groups, most = 12) {
  const digits = groups.join(''), size = digits.length;
  if (/^(?:00|011)[1-9]/.test(groups[0]) || /^0?011$/.test(groups[0]) && COUNTRY.test(groups[1])) return size > 9;
  // 011 15-3592-8597 is a mobile number in Argentina.
  if (/^0[1-9]/.test(digits)) return size > 8 && size <= most + (groups[1] === '15');
  return size > 6 && hasPhoneLayout(groups) && (size < 12 || COUNTRY.test(groups[0]));
}
// What may stand between the digits of an amount and its currency: 25,- €, CHF 25.-, 12 Mio. €, 25% €
const AMOUNT_END = '(?:[.,][-–—]{1,2})?(?:[ \\u00a0]?(?:Mio|Mill|Mrd|Md|Tsd|mln|mld|bn|k|K|M|[Mm]illi(?:on|ard)(?:e|en|i|s)?|[Bb]illion(?:en|s)?|млн|млрд|тыс)\\.?|[ \\u00a0]?%)?';
// In "25,50 € 958-876-566" the sign belongs to the number in front of it.
const amountBefore = new RegExp(`(?:[\\d\\0][.,]|(?:[$€£¥￥₹₩₽]|(?:^|[^\\p{L}])(?:EUR|USD|GBP|CHF|JPY|CNY|SEK|NOK|DKK|PLN|CZK|RUB|CAD|AUD|INR))(?<![\\d\\0]${AMOUNT_END}[ \\u00a0]?(?:\\p{Lu}{3}|\\p{Sc})(?= )) ?)$`, 'u');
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
// The same behind an amount, where a year, an age or a postcode at the end hardly counts: "EUR 25 085 870 5125 2024" is 25 and a phone number,
// not 25 085 and one.
function openBehind(groups, most) {
  const open = openDigits(groups, most), last = groups.at(-1);
  return open > 1 && groups.length > 2 && (isYear(last) || /^(?:\d\d?|\d{5})$/.test(last) || groups[0][0] === '0' && last.length === 3) ? Math.min(open, openDigits(groups.slice(0, -1), most) + 1) : open;
}
// National numbers as they are written without a zero in North America, China, Indonesia, Spain, Turkey, Russia, Switzerland and the countries with nine digits
const CELL_PHONE = /^(?:[78]-[3489]\d\d-\d{3}-(?:\d\d-\d\d|\d{4})|(?:1-)?[2-9]\d\d-[2-9]\d\d-\d{4}|1[3-9]\d-\d{4}-\d{4}|8[1-9]\d-\d{4}-\d{3,4}|[4-9]\d\d-\d{3}-\d{3}|[6-9]\d\d(?:-\d\d){3}|[2-59]\d\d-\d{3}-(?:\d\d-\d\d|\d{4}))$/;
// The first digits of a national number with ten digits in Nigeria, Bangladesh and, in pairs, Ivory Coast
const TEN_DIGITS = { 234: /^[789][01]/, 880: /^1/, 225: /^[02]\d(?:-\d\d){4}$/ };
function isInternational(groups) {
  const land = readCountry(groups.join(''));
  let size = -land?.code.length;
  return !!land?.known && groups.some((group, i) => { size += group.length; return size >= land.least && size <= land.high && !(size === 10 && groups[0] === land.code && TEN_DIGITS[land.code]?.test(groups.slice(1, i + 1).join('-')) === false); });
}
// How many groups stand behind such a number at the start of a row: none, or one with an extension, a year, an age or a postcode. -1: there is no such number.
function behindCellPhone(groups) {
  return [0, 1].find(more => {
    const phone = groups.slice(0, groups.length - more);
    return phone.length > 2 && !(more && groups.at(-1).length > 5) && (CELL_PHONE.test(phone.join('-')) || phone[0].length === 3 && readCountry(phone.join(''))?.code === phone[0] && isInternational(phone) && isInternational(phone.slice(0, -1)) === false);
  }) ?? -1;
}
// What the three digits behind a comma are, as in "Ada,$450,312-555-0147 123" and "$2,350 612 345 678 2024": 'cell', the start of a phone number in the
// next cell, 'amount', the last thousands in front of one, or nothing when neither is clear. When both are possible, the first is more likely in a table
// with commas, which has one in front of the amount too, and behind three digits: $450 stands in texts more often than $450,612. gaps stand
// in front of the groups.
function behindComma(groups, gaps, inTable) {
  // In "86,580  333 12 34 906" two spaces stand between two columns. $5,180 0812 7281 7242
  if (/\s{2}/.test(gaps[1])) return '';
  if (/^0[1-9]/.test(groups[1]) && (inTable ? WITH_ZERO.test(shapeOf(groups.slice(1))) && !/^1[3-9]\d-\d{4}-\d{4}-/.test(groups.join('-')) : startsWhole(groups.slice(1)))) return 'amount';
  const cell = behindCellPhone(groups), other = cell && behindCellPhone(groups.slice(1));
  if (cell < 0) return other < 0 ? '' : 'amount';
  // $450,671 307-920-1234, and $31,880 8 916 123 18 41 with the code of Bangladesh
  if (cell && (!other && /^[-.]$/.test(gaps[2]) && gaps[2] === gaps[3] && gaps[1] !== gaps[2] || !inTable && !isYear(groups.at(-1)) && !openDigits(groups.slice(1)))) return 'amount';
  return !cell || other || inTable || isYear(groups.at(-1)) && !/^1[3-9]\d-\d{4}-/.test(groups.slice(1).join('-')) ? 'cell' : 'amount';
}
// How many groups at the start and at the end of a row are numbers of their own, because a phone number stands beside them that they
// are no part of: the end of an amount, as in "$1,050 415 555 0132", "EUR 37,02 07 33 80 70 55" and "EUR 404 812 4410 1400", or a
// single digit next to a number that has one too, as in "Room 5 9 1234 5678 2024" and "no 5 9 8368 1131 42". "Numbers: 3 7 12 23 34 45" are those of a lottery.
function groupsApart(before, groups, gaps) {
  // No layout has more than eight groups.
  if (groups.length > 12) return [0, 0];
  // In "26 € 0812 9893 5015" the amount ends in front of the phone number, and "5,0812 9893 5015" are two cells.
  if (/,$/.test(before) && groups[0].length === 3 && behindComma(groups, gaps, /,\0+,$|(?:^|[^\0])\0{4},$/.test(before)) === 'cell') return [0, gaps.at(-1) === '-' ? 0 : behindCellPhone(groups)];
  if (amountBefore.test(before) && (/[.,]$/.test(before) ? groups[0].length < 4 : !/^0\d/.test(groups[0]))) {
    // "25,50 777 149 483 447": the amount ends where the fewest digits are left over. It goes on only with groups of three digits. Those
    // behind a space count as left over too: "EUR 25 664 218 530 42" is rather 25 than 25 664. In "EUR 12 500 812 3456 7890" nothing is left
    // behind 12 500.
    // The first group of "CHF 120 (482) 434-4235 10115" belongs to the amount when a phone number begins behind it.
    const isCell = /[.,]$/.test(before);
    let apart = 0, least = !isCell && startsWhole(groups.slice(1)) ? Infinity : (isCell && groups[0].length === 3 ? openBehind : openDigits)(groups, 11), more = 0;
    for (let size = 1; size < groups.length - 1; size++, more += 3) {
      // EUR 5.419 9915 6889
      while (gaps[size] === '.' && groups[size].length < 4) size++;
      const open = size < groups.length ? openBehind(groups.slice(size)) : Infinity;
      if (open + more < least || apart && !open && more === least && !/^[2-9]\d\d-[2-9]\d\d-\d{4}(?:-(?:\d{1,3}|\d{5}))?$/.test(groups.slice(apart).join('-'))) [apart, least] = [size, open + more];
      if (isCell || groups[size]?.length !== 3 || size + 1 < groups.length && !/^[ \u00a0]+$/.test(gaps[size + 1]) || !/^[ \u00a0]$/.test(gaps[size])) break;
    }
    // "CHF 5 9 8368 1131 42" has a number behind it, too.
    const rest = groups.slice(apart), hasMore = rest[0].length === 1 && rest.length > 2 && rest.at(-1).length < 6 && gaps.at(-1) === ' ' && !isPhoneAlone(rest) && startsWhole(rest.slice(0, -1)) && isPhoneAlone(rest.slice(0, -1));
    if (apart) return [apart, Number(hasMore)];
  }
  const singles = row => row.filter(group => group.length === 1).length;
  const isLottery = groups.every(group => group < 50) && isRising(groups.map(Number)) && /(?:^|[^\p{L}\p{N}\s])\s*$/u.test(before);
  // 978 3 16 148410 0 is the number of a book.
  if (singles(groups) < 2 || isLottery || startsWithTown(groups) || /^97[89]\d{10}$/.test(groups.join(''))) return [0, 0];
  return [[1, 0], [0, 1], [1, 1]].find(([front, back]) => {
    const inner = groups.slice(front, groups.length - back), last = groups.at(-1), isOther = /^(?:\d\d|\d{5})$/.test(last) || /^\d{3,4}$/.test(last) && inner.join('').length > 8;
    return (!front || /^[1-9]$/.test(groups[0])) && (!back || last.length === 1 || isYear(last) || front && isOther && gaps[1] === ' ' && gaps.at(-1) === ' ' && inner.some(group => group.length > 2)) && inner.at(-1).length > 1 && singles(inner) < 2 && isPhoneAlone(inner);
  }) ?? [0, 0];
}
// Whether a phone number of nine digits or more begins at the first of these groups.
const startsWhole = groups => groups.some((_, i) => { const part = groups.slice(0, i + 1); return i < 8 && part.join('').length > 8 && isPhoneAlone(part); });
// Whether one ends with the last of them. Without a zero it has nine digits or ten.
const endsWhole = groups => groups.some((_, i) => { const part = groups.slice(i), size = part.join('').length; return size > 8 && (part[0][0] === '0' || size < 11) && !(/^[0-5]\d{4}$/.test(part[0]) && part.length === 2) && isPhoneAlone(part); });
// Whether the five digits at the end of a row are a postcode: in front of the name of a place, behind "#12 347 2943804", or behind a year and a number
// of seven or nine digits. This and the next functions stand outside of splitRow(), which browsers speed up only while it is not much longer.
function isTownBehind(numbers, gaps, spaced, isCounter, next) {
  const count = numbers.length;
  if (!/^(?!00)\d{5}$/.test(numbers[count - 1]) || gaps[count - 1] !== ' ') return false;
  if (isCounter && endsWhole(numbers.slice(1, -1)) || spaced && isYear(numbers[0]) && /^[2-9]/.test(numbers[1]) && /^4-(?:3-4|3-3-3)-5$/.test(shapeOf(numbers))) return true;
  return /^ \p{Lu}\p{Ll}{2}/u.test(next()) && !(!spaced && isTorn(numbers, gaps)) && endsWhole(numbers.slice(0, -1));
}
// In "1042 - 98765 43210 Ravi" and "1043. 98765 43210 Ravi" the last five digits belong to the phone number, and a name stands behind it.
function isTorn(numbers, gaps) {
  const cut = gaps.findLastIndex((gap, i) => i && i < numbers.length - 1 && / [-–] |\.\s/.test(gap)), behind = numbers.slice(cut);
  return cut > 0 && !/^0[1-9]\d{1,2}$/.test(numbers[cut - 1]) && behind.slice(0, -1).join('').length < 7 && !/^[1-5]\d{4}$/.test(behind[0]) && behind.join('').length > 8 && isPhoneAlone(behind);
}
// Eight digits in two groups of which the first looks like a year, as in Denmark, Norway and Singapore: "Tel 2038 8721 1050", "2003 6949 10115 Berlin" and
// "2066 6211 2100 København". Without a phone word, a postcode or another number of four digits stands behind them, and no word in front that belongs to a
// year. "Anna 2019 6307 8557" can also be a year and a number, so all of it is hidden. No such number begins with 19, and Jan and Marie are names. Gives the group at which it
// starts, or -1, and whether the second half begins with a zero and is no number of its own either: Tel 2061 0476 1050
const NO_EIGHT = [-1, false], yearWord = /(?<!\p{L})(?:since|in|from|until|till|by|of|year|early|late|before|after|seit|im|ab|von|vom|bis|jahr|jahre|vor|nach|siden|fra|til|året?|år|sedan|från|sinds|vanaf|depuis|en|de|dès|année|desde|del?|año|dal|nel|anno|od|do|rok|roku|w|copyright|©|\(c\)|januar[yi]?|februar[yi]?|march|märz|marts|juli|july|september|o[ck]tober|november|de[csz]ember)[^\p{L}\d\n]*$/iu;
function eightAtStart(numbers, gaps, called, before) {
  const count = numbers.length, from = count === 4 && isYear(numbers[0]) && numbers[3].length === 5 ? 1 : 0, last = numbers[from + 2];
  if (!isYear(numbers[from]) || numbers[from + 1]?.length !== 4) return NO_EIGHT;
  const isHalved = count === from + 3 && /^0\d{3}$/.test(numbers[from + 1]) && /^\d{4,5}$/.test(last);
  if (called && !from) return [0, isHalved && numbers[0][0] === '2'];
  if (count !== from + 3 || last.length !== 5 && !(last.length === 4 && numbers[0][0] === '2' && /^[ \u00a0]$/.test(gaps[1]) && /^[ \u00a0]$/.test(gaps[2]) && !(isYear(numbers[1]) && isYear(last)))) return NO_EIGHT;
  return from || !yearWord.test(before()) ? [from, isHalved && numbers[from][0] === '2'] : NO_EIGHT;
}
// Whether the last group behind the number of something, a hyphen and a whole phone number is a postcode, a year or another short number:
// No. 26 - 93525-8913 10115, Building 26 - 98685 56202 1050. In "26 - 69115 0622 12345" it belongs to the phone number.
function isTailBehind(numbers, gaps) {
  const phone = numbers.slice(1, -1), last = numbers.at(-1), size = last.length;
  if (numbers.length < 4 || !/^[ \u00a0]$/.test(gaps.at(-1)) || size > 5 || size < 4 && !gaps.slice(2, -1).includes('-')) return false;
  return !(phone[0].length === 5 && gaps[2] === ' ' && isRegion(phone[0], phone[1])) && phone.join('').length > 8 && isPhoneAlone(phone) && !isPhoneAlone(numbers.slice(1));
}
// Whether a short group in front of one with a zero is more likely the start of its number than another group is
const belongsInFront = (front, behind) => /^[1-9]\d\d?$/.test(front) && (/^0[1-9]$/.test(behind[0]) || behind[0] === '00' && behind.join('').length < 12 || /^[2-9]\d\d$/.test(front) && /^0\d\d$/.test(behind[0]) && behind[1]?.length < 4 && isYear(behind.at(-1)));
// 12 00 45 26 04 97 27 and (42) 0049 171 3963391, but not 624 00 46 21
const isNumberInFront = (numbers, from, behind) => /^[1-9]/.test(numbers[from]) && !(/^3-2-2-2(?!-2)/.test(shapeOf(numbers.slice(from, from + 5))) && numbers[from] > '2') && isWholeAbroad(behind);
// How many groups at the start are a number in the usual layout of France, London or a mobile phone in Germany, or 0. gaps stand behind them.
function zeroFirst(groups, gaps) {
  const count = /^0[1-9]/.test(groups[0]) && /^(?:2-2-2-2-2|3-4-4|4-[67])/.exec(shapeOf(groups))?.[0].split('-').length || 0;
  return !isYear(groups[count - 1]) && gaps.slice(0, Math.max(0, count - 1)).every(gap => gap === gaps[0]) ? count : 0;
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
// Which of some matches in order is the first that ends behind a place
function firstBehind(matches, place) {
  let low = 0, high = matches.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (matches[middle].index + matches[middle].text.length <= place) low = middle + 1; else high = middle;
  }
  return low;
}
// The phone numbers that have digits between two places, for those who need only a few of them: in a table of plain numbers, some rows hold
// digits that may be a card. known is the same for a text that differs only in what no phone number contains, rest is blank(text).
function phonesAround(text, known, rest) {
  const masked = withoutOthers(text, rest);
  if (known?.masked === masked) return known;
  const rows = Array.from(masked.matchAll(phoneRow), ({ 0: row, index }) => ({ index, text: row, phones: row.length > 6 ? null : [] }));
  const endOf = ({ index, text }) => index + text.length;
  function between(from, to) {
    const found = [];
    for (let i = firstBehind(rows, from); rows[i]?.index < to; i++) {
      const row = rows[i];
      if (!row.phones) {
        splitRow(masked, row.text, row.index, row.phones = []);
        row.phones = row.phones.map(phone => ({ index: phone.index, text: text.slice(phone.index, endOf(phone)) }));
      }
      for (let at = firstBehind(row.phones, from); row.phones[at]?.index < to; at++) found.push(row.phones[at]);
    }
    return found;
  }
  return { masked, between };
}
// Whether a German area code belongs to the region of a postcode: 69115 and 06221. From 88 on, some regions have another first digit.
const isRegion = (postcode, area) => area[0] === '0' && (area[1] === postcode[0] || area[1] === { 88: '7', 98: '3', 99: '3' }[postcode.slice(0, 2)]);
// Where a phone number begins that ends in front of the postcode or year at the end of a row, or -1: 98765 04321 400001 and 98765 04321 2024 in
// India, 912 034 567 28001 and 501 023 456 00-950 in countries with nine digits. "69115 06221 543210" are a postcode in Germany and a number,
// unless a phone word stands in front or the name of a place behind.
function postcodeBehind(numbers, gaps, called, behind) {
  const count = numbers.length, last = numbers[count - 1], isPolish = count > 4 && gaps[count - 1] === '-' && /^\d\d-\d{3}$/.test(`${numbers[count - 2]}-${last}`), tail = isPolish ? count - 2 : count - 1;
  if (count < 3 || gaps[tail] !== ' ' && gaps[tail] !== '\u00a0') return -1;
  const isIndian = !isPolish && (isYear(last) || /^[1-8]\d{5}$/.test(last)), from = tail - (isIndian ? 2 : 3);
  if (from < 0 || !isIndian && !isPolish && last.length !== 5 || from && !(isIndian && from === 1 && numbers[0] === '91')) return -1;
  const shape = shapeOf(numbers.slice(from, tail));
  if (isIndian ? shape !== '5-5' || numbers[from] < '6' : shape !== '3-3-3' || numbers[from] < '4' || gaps[from + 1] !== gaps[from + 2] || !/^\s$/.test(gaps[from + 1])) return -1;
  if (from) return 0;
  return isIndian && isRegion(numbers[from], numbers[from + 1]) && !called && !/^ \p{Lu}\p{Ll}{2}/u.test(behind()) ? -1 : from;
}
// Whether the 8 in front of a zero is the number of a row, a room or a house and not dialled: the line above begins with 7 in the same way, or
// the one below with 9.
const rowInFront = /^[ \t>*-]*([79])([ \u00a0-]{1,3}\(?|\()0/;
function isEighthRow(text, index, row, gap) {
  if (placeWord.test(inFront(text, index))) return true;
  const isRow = (line, digit) => { const [, number, sign] = rowInFront.exec(line ?? '') ?? []; return number === digit && sign.includes('(') === gap.includes('('); };
  const above = text.slice(Math.max(0, index - 200), index).split('\n'), below = text.slice(index + row.length, index + row.length + 200).split('\n'), hasText = line => /[^\s>*-]/.test(line);
  return !hasText(above.pop()) && isRow(above.slice(-2).findLast(hasText), '7') || isRow(below.slice(1, 3).find(hasText), '9');
}
// The same for the short number in front of a hyphen with spaces: the line above begins with the number before it, or the one below with the next one.
const hyphenInFront = /^[ \t>*-]*([1-9]\d{0,2}) [-–] /;
function isNextRow(text, index, row, number) {
  const above = text.slice(Math.max(0, index - 200), index).split('\n'), below = text.slice(index + row.length, index + row.length + 200).split('\n'), hasText = line => /[^\s>*-]/.test(line);
  const begins = (line, value) => Number(hyphenInFront.exec(line ?? '')?.[1]) === value;
  return !hasText(above.pop()) && (begins(above.slice(-2).findLast(hasText), number - 1) || begins(below.slice(1, 3).find(hasText), number + 1));
}
// Numbers with a zero in front that have ten digits or more and cannot be the rest of a longer one
const WITH_ZERO = /^(?:3-4-4|4-4-4|4-3-(?:2-2|[34])|4-[678]|3-[78]|5-[56]|2-2-2-2-2)(?:-|$)/;
function isBehindRow(groups, isLong) {
  const shape = shapeOf(groups), endsWithYear = groups.slice(1, 3).some(isYear);
  if (/^(?:3-4-4|3-8|7-4|11)(?:-|$)/.test(shape) && /^1[3-9]\d{9}/.test(groups.slice(0, 3).join(''))) return !endsWithYear || !isLong && groups[0].length === 3;
  // 06.04.38.70.88 35 is one in France, and an age.
  return !endsWithYear && groups[0].length > 2 && WITH_ZERO.test(shape) && /^0[1-9]/.test(groups[0]);
}
// Splits a row of digits into phone numbers and other numbers so that the sum of the scores is highest.
function splitRow(masked, row, index, found) {
  const groups = groupsOf(row), count = groups.length, numbers = groups.map(({ digits }) => digits);
  const total = groups.reduce((sum, group) => sum + group.digits.length, 0);
  if (total < 7 || /^[1-9]\d*(?: +(?:0|[1-9]\d*))+$/.test(row) && (isNamedList(inFront(masked, index), numbers) || isCounted(masked, index, row, groups))) return;
  // Most rows of a table hold only digits and spaces, and no number begins with a zero. Much of what follows is not needed there.
  const spaced = /^[\d \u00a0]+$/.test(row), hasZeros = numbers.some(digits => digits[0] === '0'), never = () => false;
  const gaps = groups.map((group, i) => i ? row.slice(groups[i - 1].end, group.start) : ''), long = total > 15;
  const front = !/^\d/.test(row) ? 0 : numbers[0] === '8' && numbers[1]?.[0] === '0' && isEighthRow(masked, index, row, gaps[1]) ? 1 : referenceGroups(inFront(masked, index), groups);
  const [apart, lastApart] = /^\d/.test(row) && !front ? groupsApart(inFront(masked, index), numbers, gaps) : [0, 0], reserved = front || apart;
  // The first pair of 01 06 12 34 56 78 is the number of a row, a day or a room.
  const isPair = i => numbers[i]?.length === 2;
  const isLead = i => /^0[1-9]$/.test(numbers[i]) && /^0[1-9]$/.test(numbers[i + 1]) && ![i - 1, i + 6].some(k => isPair(k) && gaps[Math.max(k, i)] === gaps[i + 2]) && [2, 3, 4, 5].every(k => isPair(i + k) && gaps[i + k] === gaps[i + 2]);
  // The postcode of Rome or Helsinki, or a number filled up with zeros, as in 00184 0171 4610152 and 00225 0171 1234567: behind the 00 stands
  // no country, or more digits follow than a number there has. How many a number with a zero in front has is known from its own groups.
  const isPostcode = i => {
    if (!/^00\d{3}$/.test(numbers[i])) return false;
    const head = numbers[i].slice(2), next = numbers.slice(i + 1, i + 9), zero = /^0[1-9]/.test(next[0]);
    const land = readCountry(head + next.join('')) ?? (zero && readCountry(head + 1));
    if (!land) return true;
    const { code: { length }, least, high, known } = land;
    if (length < 3 && / [-–] /.test(gaps[i + 1]) && startsWhole(next)) return true;
    let size = 3;
    const sizes = next.map(group => size += group.length);
    // How many digits the number with a zero has that begins at the next group
    if (zero && sizes.find(sum => sum > 11) - 3 > (length < 3 ? 8 : known ? high + 1 : 10)) return true;
    return !sizes.some(sum => sum >= length + least && sum <= length + high + zero);
  };
  // A postcode or the number of a row in front of the zero of an area code: 01283 0812 3456 2719, 05 0532 123 92 15. In 07401 098 204 and
  // 02 051 2141 the second zero is a digit like others.
  const isBeforeArea = i => /^0[1-9](?:\d{3})?$/.test(numbers[i]) && /^0[1-9]\d{0,2}$/.test(numbers[i + 1]) && /^(?:\s+| - )$/.test(gaps[i + 1]) && !(gaps[i + 1] === gaps[i + 2] && /^(?:5-3-3|2-3-4|2-4-4)$/.test(shapeOf(numbers.slice(i, i + 3))) && (numbers[i + 1].length < 4 || numbers[i + 3]?.length !== 4 || isYear(numbers[i + 3])))
    && !(i && numbers[i].length === 5 && gaps[i] === ' ' && /^[6-9]\d{4}$/.test(numbers[i - 1])) && (numbers[i].length > 2 || numbers[i + 1].length > 2 || /^2-2-3-4/.test(shapeOf(numbers.slice(i + 1, i + 6)))) && startsWhole(numbers.slice(i + 1, i + 9));
  // The number of a row in front of a whole number dialled with 00 or 011: 01 0049 30 1234567. In 06 00 33 61 23, (03) 0046-3590 10115 and
  // 090-0082-9132 the zeros are digits like others, so a year or postcode at the end does not count.
  const isBeforePrefix = i => {
    if (!/^0\d{0,4}$/.test(numbers[i]) || !/^(?:00\d{0,3}|011|00\d{9,})$/.test(numbers[i + 1]) || gaps[i + 1].includes(')') || /^00[1-9]/.test(numbers[i]) || /^(?:3-4-4|2-2-2-2-2)(?:-|$)/.test(shapeOf(numbers.slice(i, i + 6))) || isPrefix(numbers.slice(i, i + 9))) return false;
    const next = numbers.slice(i + 1, i + 10), [prefix] = /^(?:0011|011|00)/.exec(next.join(''));
    if (!isPrefix(next) && !(next[0].length > 2 && readCountry(next.join('').slice(2))?.code.length < next[0].length - 1)) return false;
    if (next.length > 2 && (isYear(next.at(-1)) || /^\d{5}$/.test(next.at(-1)))) next.pop();
    return mayBeWhole(next.join('').slice(prefix.length), '');
  };
  // Such groups are never the start of a phone number.
  const isApart = !hasZeros ? never : i => isLead(i) || isBeforeArea(i) || isBeforePrefix(i) || isPostcode(i) && (total - passed[i] > 15 || (/^0[1-9]/.test(numbers[i + 1]) || / [-–] /.test(gaps[i + 1])) && readCountry(numbers[i].slice(2) + 1)?.code.length !== 3);
  // The code of a country or an area may stand there too: "49 - 171 1234567", "11 - 98765-4321", and all short numbers behind a phone word.
  // A North American number is whole without it, so there only the word counts.
  const called = isCalled(inFront(masked, index)), mayHaveCode = !spaced && / [-–] /.test(gaps[1]) && /^[1-9]\d{0,2}$/.test(numbers[0]) && numbers[1][0] !== '0' && gaps[1] !== gaps[2] && !/[\d\0][.,]$/.test(inFront(masked, index)) && !placeWord.test(inFront(masked, index)) && !reference.test(inFront(masked, index)) && !(!called && numberWord.test(inFront(masked, index))) && !isNextRow(masked, index, row, Number(numbers[0]));
  const isCode = mayHaveCode && (/^[1-9][1-9]$/.test(numbers[0]) && /^9\d{4}$/.test(numbers[1]) && numbers[2]?.length === 4 || numbers[1] !== '1' && (called || numbers[0] === '86' || !/^(?:3-3-4|3-4-4)/.test(shapeOf(numbers.slice(1)))) && isAbroadBehind(numbers, gaps)), withCode = isCode || mayHaveCode && called;
  // Where the next hyphen between spaces stands: no number has thirteen digits behind a zero, so 04925 - 22 12 93 55 are two.
  const dash = spaced ? -1 : gaps.findIndex((gap, i) => i > 1 && / [-–] /.test(gap)), headEnd = dash < 0 ? count : dash;
  // A short number and a hyphen between spaces in front of a whole phone number: 1042 - 312 867-5309, but not 1 - 312 867-5309
  const isHead = !withCode && / [-–] /.test(gaps[1]) && gaps[1] !== gaps[2] && (/^[1-9]\d{0,4}$/.test(numbers[0]) || /^0[1-9]\d{3}$/.test(numbers[0]) && (/^0[1-9]/.test(numbers[1]) || /^3-3-4/.test(shapeOf(numbers.slice(1))) || numbers.slice(0, headEnd).join('').length > 12 && isPhoneAlone(numbers.slice(1, headEnd)))) && /^\d/.test(row) && numbers[0] !== '1' && !/^3-3-4/.test(shapeOf(numbers)) && startsWhole(numbers.slice(1));
  const tail = lastApart || isHead && isTailBehind(numbers, gaps);
  const isBreak = spaced ? never : i => / [-–] /.test(gaps[i]) && (i > 1 ? gaps[i - 1] !== gaps[i] && !(/^0[1-9]\d{0,3}$/.test(numbers[i - 1]) && (i === 2 && isYear(numbers[0]) || i === reserved + 1)) : isHead);
  // The group with the code of a country in front of each group, and how many digits have passed since the row began. A hyphen between
  // spaces behind nine digits or more ends a number: 011 1234-4196 - 912 366 177
  const codes = [], passed = [0], isClosed = i => isBreak(i) && passed[i] - passed[codes[i - 1]] > 8;
  for (const [i, digits] of numbers.entries()) {
    codes.push(digits[0] === '0' && /^(?:00[1-9]\d{0,2}|00|011)$/.test(digits) && !isPostcode(i) && (digits.length > 3 || isPrefix(numbers.slice(i, i + 9))) || !i && /^\(?\+/.test(row) ? i : isClosed(i) ? undefined : codes[i - 1]);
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
  const isTwin = spaced ? never : i => i > 1 && i * 2 === count && passed[i] > 6 && /^[-–]$/.test(gaps[i]) && !gaps.slice(1, i).some((gap, at) => gap === gaps[i] || gap !== gaps[i + at + 1]) && shapeOf(numbers.slice(0, i)) === shapeOf(numbers.slice(i));
  // A row of more than 15 digits holds several numbers. A hyphen may stand between them behind a number written with spaces, a date
  // or an American social security number: 1300 309 682-382-70-6771, 2024-01-05-0171 1234567
  const isDate = /^(?:19|20)\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])-/.test(row), dated = /^(?:(?:19|20)\d\d-\d\d-\d\d|\d{3}-\d\d-\d{4})-/.test(row);
  // So may one in front of an area code, as in 37543-07743 256974, but not the one in 1-604-828-0131 10115, (593) 630-0413 10115, 11 91234-0393 16752 or 11 9 1234-0511 10115.
  const isAreaCode = i => /^0[1-9]\d{1,3}$/.test(numbers[i]) && i < count - 1 && count - i < 8 && (gaps[i + 1] !== '-' || i === 1 && /^0\d{4}$/.test(numbers[0])) && isPhoneAlone(numbers.slice(i))
    && (i === 1 ? numbers[0].length === 5 || numbers[0].length === 2 && numbers[1].length === 5 || numbers[0][0] !== '0' : gaps[i - 1] !== '-' && !/^(?:2-[45]|1-4|3-3)$/.test(shapeOf(numbers.slice(i - 2, i))));
  // And one in front of a year, a social security number or thousands: 044 668 53 98-2006, 0171-1254258-554-24-2735, 0171 5703740-16.624
  const isLastJoint = i => passed[i] > 8 && (long && gaps[i + 1] === '.' ? numbers[i].length < 4 && (gaps[i - 1] !== '.' || numbers[i - 1].length > 4) && numbers[i + 1].length === 3 && gaps[i + 2] !== '-' : isYear(numbers[i]) ? passed[i] > 9 && numbers[i - 1].length === 2 && gaps[i + 1] !== '-' : gaps[i + 1] === '-' && gaps[i + 2] === '-' && gaps[i + 3] !== '-' && /^(?!000|666|9)\d{3}-(?!00)\d\d-(?!0000)\d{4}$/.test(numbers.slice(i, i + 3).join('-')));
  const isJoint = i => gaps[i] === '-' && isLastJoint(i) || (long || total > 12 && /^0[1-9]/.test(numbers[0])) && gaps[i] === '-' && (dated && i === 3 || isAreaCode(i) || /\s/.test(gaps[i - 1]) && passed[i] > 8 && total - passed[i] > 3 && numbers[i].length !== 2 && (numbers[i].length !== 4 || gaps[i + 1] === '-') && !/^97[89]$/.test(numbers[i - 1]));
  // In 08-138 1234 5075 and 08-0171 1234567 the number of a row stands in front: no number in China has thirteen digits, and none has a zero behind the
  // area code and as many digits as these layouts. In 012-187 9920 1998 and 03-1490007 2024 a number stands in front of a year.
  const isRowNumber = hasZeros && count > 1 && /^0\d\d?$/.test(numbers[0]) && /^[-.]$/.test(gaps[1]) && (gaps[2] !== '-' || total > 12) && isBehindRow(numbers.slice(1), numbers[0].length > 2 || gaps[2] === '-');
  const parts = i => spaced || !i || i === 1 && isRowNumber || i === count || i === reserved || isApart(i - 1) || isWhole(i) || isTwin(i) || isJoint(i) || mayPart(gaps[i], groups[i - 1].digits.length, groups[i].digits.length);
  // A version behind a complete number is something else: +49 155 7537 3987 5.0.22
  const starts = [], inVersion = [];
  for (let i = 1; !spaced && i < count; i++) {
    const version = /^\s+$/.test(gaps[i]) && isWhole(i) && /^(?:0|[1-9]\d?)\.(?:0|[1-9]\d?)(?:\.(?:0|[1-9]\d{0,4})){1,2}(?!\d|\.\d)/.exec(row.slice(groups[i].start, groups[i].start + 24))?.[0];
    if (version) { starts[i] = true; for (let at = i; at < i + version.split('.').length; at++) inVersion[at] = true; }
  }
  // A decimal such as 1.5 or 12.50 is a number of its own.
  const isDecimal = spaced ? never : i => i > 0 && i < count && gaps[i] === '.' && gaps[i - 1] !== '.' && gaps[i + 1] !== '.' && /^(?:0|[1-9]\d{0,3})$/.test(groups[i - 1].digits) && groups[i].digits.length < 3;
  // So are the mark of a list item, as in "1) 612 34 56 78", and what stands in front of a full stop with a space or of a
  // hyphen between spaces, as in "0171 1234567 - 612 345 678".
  // "#17 912 320 816 10115 Berlin" has the number of something in front and a postcode with a place behind.
  // In "#12 97895-2106" the 12 may be the area code of a mobile number in Brazil.
  const isCounter = count > 2 && masked[index - 1] === '#' && /^\d{1,5}\s/.test(row) && startsWhole(numbers.slice(1));
  const isMark = /^(?:\d\d?|\(\d)\)\s/.test(row) || isCounter && !(/^[1-9][1-9]$/.test(numbers[0]) && /^9\d{4}$/.test(numbers[1]) && gaps[2] === '-');
  const isTown = count > 2 && numbers[count - 1].length === 5 && isTownBehind(numbers, gaps, spaced, isCounter, () => masked.slice(index + row.length, index + row.length + 4));
  const isStop = i => !i || i === count || i === 1 && isRowNumber || i === reserved || starts[i] || isTwin(i) || tail && i === count - 1 || isBreak(i) || i === 1 && isMark || numbers[i - 1].length > 3 && gaps[i].includes('(') || /\.\s/.test(gaps[i]) || isDecimal(i - 1) || isDecimal(i + 1);
  const [eight, isHalved] = isYear(numbers[0]) ? eightAtStart(numbers, gaps, called, () => inFront(masked, index)) : called && /^[2-9]\d{3}-0\d{3}-\d{4,5}$/.test(numbers.join('-')) ? [-1, true] : NO_EIGHT;
  const textBehind = () => masked.slice(index + row.length, index + row.length + 4);
  const beforePostcode = isHead && postcodeBehind(numbers.slice(1), gaps.slice(1), called, textBehind) === 0 ? 1 : postcodeBehind(numbers, gaps, called, textBehind);
  // Two or more spaces end a column of a table, but not in "612  345  678", where all gaps are alike.
  const mixed = new Set(gaps.slice(1)).size > 1, isWide = i => mixed && gaps[i].length > 1 && /^[ \u00a0]{2,}\(?$/.test(gaps[i]);
  // Filled with push(): the arrays of map() come in two kinds, and the browser would translate this function anew for nearly every row.
  const stops = [], ends = [], lists = [];
  for (let i = 0; i <= count; i++) { stops.push(i === count || isStop(i)); ends.push(stops[i] || isWide(i)); }
  for (let from = 0, to = 1; to <= count; to++) if (ends[to]) for (const list = isList(numbers.slice(from, to)); from < to; from++) lists[from] = list;
  // Array(count) with more than 32,768 places would be a slow table of single entries.
  const best = [];
  for (let i = 0; i <= count; i++) best.push(null);
  best[count] = { score: 0 };
  for (let from = count - 1; from >= 0; from--) {
    // A few digits directly in front of a number are more likely its first part than something else, unless it has the layout of a
    // Chinese mobile number, or begins with an area code and is long enough: "20 7946 0958 2024" does not end with a number, and in
    // "512 083 295 2024" none begins at the zero. In "021 072 683 90210" both may, and the last group is a postcode.
    const behind = best[from + 1].range ? numbers.slice(from + 1, best[from + 1].next) : [];
    const own = behind.length > 0 && (/^0[1-9]\d/.test(behind[0]) && !(behind[0].length === 4 && /^[2-9]\d\d-[2-9]\d\d$/.test(`${numbers[from - 1]}-${numbers[from]}`)) && !(/^0\d$/.test(numbers[from]) && (gaps[from + 1] === '-' && !isAreaCode(from + 1) || /^(?:4-4(?!-4)|8)(?:-|$)/.test(shapeOf(behind)))) && behind.join('').length > 9 && !hasYearBehind(numbers[from], behind) && !(gaps[from + 1][0] === ')' && !WITH_ZERO.test(shapeOf(behind))) && !(/^0[1-9]/.test(numbers[from]) && /^\d{5}$/.test(behind.at(-1)) && isPhoneAlone(numbers.slice(from, from + behind.length))) || /^(?:1[3-9]\d-\d{4}-\d{4}|0[1-9](?:-\d\d){4})$/.test(behind.join('-')) || behind.length > 0 && !/^(?:0|\d{3}$|1[38]00$)/.test(numbers[from]) && CLEAR_LOCAL.test(row.slice(...best[from + 1].range)) || behind[0] === '8' && RUSSIA.test(behind.join('-'))
      || behind[0]?.startsWith('00') && codes[from] === undefined && !(isPair(from) && isPair(from - 1)) && isNumberInFront(numbers, from, behind)
      // 42 (02) 9045 2019, but not 61 (02) 9045 2019
      || gaps[from + 1]?.endsWith('(') && /^0[1-9]/.test(behind[0]) && behind.join('').length > 8 && !COUNTRY.test(numbers[from])
      // 12 02 307 43 31 10115 Berlin
      || isTown && best[from + 1].next === count - 1 && /^[1-9]\d?$/.test(numbers[from]) && /^0[1-9]/.test(behind[0]) && behind.join('').length > 8);
    const torn = groups[from].digits.length < 5 && !isYear(groups[from].digits) && behind.length && !ends[from + 1] && !own;
    best[from] = { score: best[from + 1].score - (!torn ? 0 : gaps[from + 1][0] === ')' || behind[0][0] === '0' && belongsInFront(numbers[from], behind) ? 60 : 40), next: from + 1 };
    if (from < reserved || isHalved && from === Math.max(0, eight) + 1 || inside[from] || inVersion[from] || isApart(from) || !parts(from) && !isAmerican(groups, from)) continue;
    const limit = codes[from] === from && fullLength(from) || longest(numbers[from], numbers[from + 1]), code = codes[from - 1];
    let digits = 0, singles = 0, crossed = false;
    const wholeUntil = hasZeros && /^(?:[1-9]\d{0,3}|0[1-9]\d{3,5})$/.test(numbers[from]) && /^(?:\s+| [-–] )$/.test(gaps[from + 1] ?? '') ? from + 1 + zeroFirst(numbers.slice(from + 1, from + 6), gaps.slice(from + 2, from + 6)) : 0;
    const plain = groups[from].digits[0] !== '0' && !/[+(]/.test(row[groups[from].start - 1] ?? '');
    // Behind other digits stands no word that could show what a number is.
    const needsLayout = spaced && !hasZeros && (from > 0 || !called);
    let kind = noGroups;
    for (let to = from + 1; to <= count; to++) {
      const size = groups[to - 1].digits.length;
      digits += size;
      singles += size === 1;
      kind = withGroup(kind, size);
      // Two single digits are in no number without a plus, but in 8 (49624) 2-34-56 of a town. With spaces alone, only the zero shows that.
      const isTownNumber = singles > 1 && numbers[from + 1].length === 5 && startsWithTown(numbers.slice(from, from + 5)) && (!spaced || numbers[from + 1][0] === '0');
      if (digits > limit || singles > 1 && spaced && !isTownNumber) break;
      // A number with "+" or a zero in front may have a wide gap inside, but in "65 01 23 45  1800" 01 is no area code.
      if (to - 1 > from && (isTown && to === count || ends[to - 1] && isPrefix(numbers.slice(to - 1, to + 8)))) break;
      crossed ||= to - 1 > from && (stops[to - 1] || ends[to - 1] && (plain || !ends[from] || isDialled(groups[to - 1].digits)));
      if (to - 1 > from && isBreak(to - 1) && (digits - size > 8 || to === 2) || isRowNumber && !from && to > 1 || tail && to === count && to - 1 > from) break;
      if (digits < 7 || singles > 1 && !isTownNumber && (from || row[0] !== '+' && row[1] !== '+') || !parts(to) && !isAmerican(groups, to)) continue;
      if (needsLayout && !(ends[from] && ends[to]) && !kind.possible) continue;
      // 7431 020 7742 0890 and 2563 06 35 47 96 39 196: a short number and a whole one.
      if (to > from + 1 && to < wholeUntil) continue;
      // 10115 0171 476-09-47: the area code belongs to what follows.
      if (to < count - (isTown || tail) && from !== beforePostcode && !isBreak(to) && to - from === 2 && /^[1-9]\d{4}$/.test(groups[from].digits) && /^0[1-9]\d{1,3}$/.test(groups[from + 1].digits) && !(/^[6-9]\d{4} 0\d{4} 0[1-9]/.test(row.slice(groups[from].start, groups[to].end)))) continue;
      // So it does in 174 5885 0165 9286014. A postcode in China has six digits.
      if (to < count && /^1/.test(groups[from].digits) && /^0[1-9]\d\d$/.test(groups[to - 1].digits) && groups[to].digits.length > 6) continue;
      const range = spaced ? [groups[from].start, groups[to - 1].end] : span(row, groups, from, to);
      const own = phoneScore(row.slice(...range), numbers.slice(from, to), kind, { whole: ends[from] && ends[to] || from === eight && to === count || isRowNumber && from === 1 && /^1[3-9]\d{9}$/.test(numbers.slice(1, to).join('')), first: ends[from], long: long || isTown, year: to === count - 1 && isYear(numbers[to]) || from === 1 && isYear(numbers[0]), before: () => inFront(masked, index + range[0]), words: () => inFrontOfList(masked, index + range[0]), behind: (size = 8) => masked.slice(index + range[1], index + range[1] + size), inColumn: () => inPhoneColumn(masked, index + range[0]), list: lists.slice(from, to).some(Boolean), postcode: from === beforePostcode, isEight: from === eight, front: numbers[from - 1], abroad: code !== undefined && passed[to] - passed[code] <= (numbers[code][0] === '0' ? 18 : 15) });
      if (!own) continue;
      const score = isCode && !from && to > 2 && !crossed ? Math.max(own, 160) : own;
      // 302  812 3456 9009: the wide gap is a better place to part the row than the space in front of 9009.
      const sum = score + digits - (crossed ? ends[from] && ends[to] ? 20 : 45 : 0) + best[to].score;
      // The date in front of a phone number is none itself.
      if (sum >= best[from].score) best[from] = { score: sum, next: to, range: isDate && !from && to === 3 ? undefined : range };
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
const amount = /[$€£¥￥₹₩₽](?:[1-9]\d{0,2}(?:(?:([\u00a0\u2009\u202f.,'’])\d{3})(?:\1\d{3})*|(?: \d{3}){1,2}|(?: \d{3})+(?<= 000))(?:[.,]\d{1,2})?(?![ .,'’\u00a0\u2009\u202f-]?\d| ?\/ ?\d\d)|\d+(?:[.,]\d{1,3}(?!\d))*)/gu;
const cents = /(?:\.\d\d|,00)$/;
// In "Ada,$450,312-555-0147" the comma begins the next cell. What stands behind it stays when a phone number may begin there. An amount
// with the same sign between all thousands and no digits behind it is clear. So is one with a whole number behind it, as in "Ada $2,350
// 415 555 0132", but "Ada,$450,254 712 769 745" holds a number with the code of a country. In "$2,350 415 555 0132" the 350 is none. See behindComma().
function withoutAmount(found, thousands, index, all) {
  const end = index + found.length;
  if (thousands || cents.test(found) && /[ \u00a0-]/.test(all[end])) return zeros(found);
  const rest = /^\D\d{1,3}(?:[.,]\d{3})+$/.test(found) && all.slice(end, end + 40).match(/^[ \u00a0-]\d+(?:(?! {2})[ \u00a0.()-]{1,2}\d+)*/)?.[0].match(/\d+/g);
  const open = rest ? openDigits(rest) : 0;
  if (rest && rest.join('').length - open > 8) {
    const before = all.slice(Math.max(0, index - 8), index), inCell = found.at(-4) === ',' && !/[^\s,;|"'][ \u00a0]*$/.test(before), row = [found.slice(-3), ...rest];
    const inTable = inCell && (before.endsWith(',') || /^\D\d{3},\d{3}$/.test(found)), kind = found.at(-4) === ',' && behindComma(row, ['', ...all.slice(end, end + 40).match(/\D+(?=\d)/g)], inTable);
    // In a sentence, as in "Paid $450,312-555-0147 123", the comma ends the amount only when no number begins behind the three digits.
    if ((kind !== 'cell' || !inCell && !behindCellPhone(rest)) && (!inCell || kind || rest[0][0] === '0' || !inTable && !open && !isInternational(row) || open < openDigits(row, 11))) return zeros(found);
  }
  // "$1,200 45 60 80" is an amount too: numbers in this layout begin with 4 to 9, and in a sentence round thousands belong to the amount.
  const pairs = rest && /^\d\d-\d\d-\d\d$/.test(rest.join('-')) && /^\D\d{1,3},\d{3}$/.test(found);
  if (pairs && (/[1-3]\d\d$/.test(found) || found.endsWith('00') && /[^\s,;|"'][ \u00a0]*$/.test(all.slice(Math.max(0, index - 8), index)))) return zeros(found);
  for (const { index: at } of found.matchAll(/[.,]/g)) {
    const groups = all.slice(index + at + 1, index + at + 41).match(/^\d+(?:(?! {2})[ \u00a0.()-]{1,2}\d+)*/)[0].match(/\d+/g);
    if (groups.some((_, i) => i && isPhoneAlone(groups.slice(0, i + 1)))) return zeros(found.slice(0, at)) + found.slice(at);
  }
  return zeros(found);
}
// Thousands with fixed spaces: 1\u202f234\u202f567,89 \u20ac. Narrow spaces are used for nothing else. With wider ones, three groups of three
// digits are a phone number unless a decimal part, a currency or a unit follows.
const CURRENCY = '[$€£¥￥₹₩₽₺₪₴฿]|(?:EUR|USD|GBP|CHF|JPY|CNY|SEK|NOK|DKK|PLN|CZK|RUB|CAD|AUD|INR|[Ee]uros?|EUROS?|[Dd]ollars?|[Ff]rancs?|Franken|Kč|kr|zł|руб)(?!\\p{L})';
const UNIT = '[%‰°]|(?:[kcmµ]?m[²³23]?|km/h|ha|[kmµ]?g|t|[cmh]?l|[kMGT]?(?:i?B|bit|W|Wh|Hz|J|V)|kcal|s|ms|h|min|people|inhabitants|personnes|habitants|hab|Einwohner|Menschen|Stück|times|fois|чел)(?![\\p{L}\\p{N}])';
// The rest of a phone number, which shows that the digits in front of it are no amount unless they are round thousands: "8 916 123-45-67",
// "91 123 45 67", "10 123 456 78" and "1 800 555 0199", with a fixed space behind the first group. Four digits behind a hyphen
// count only after two such groups, as in "1 800 555-0199": "2 500-3500 €" is a range of amounts.
const PHONE_TAIL = '[-\\u2011–]\\d\\d[-\\u2011–]\\d\\d(?!\\d)|(?<=\\d(?:[ \\u00a0\\u2009\\u202f]\\d{3}){2})[-\\u2011–]\\d{4}(?!\\d)|(?:[ \\u00a0\\u2009\\u202f]\\d{3})*[ \\u00a0\\u2009\\u202f]\\d\\d(?![\\p{L}\\p{N}]|[.,]\\d)|[ \\u00a0\\u2009\\u202f]\\d{3}[ \\u00a0\\u2009\\u202f-]\\d{4}(?!\\d)';
// Nor is there an amount in a number that began with "+": "+34 612 345 678".
const fixedAmount = new RegExp(`(?<!\\p{N})(?=[1-9])(?<!\\+\\d[\\d \\u00a0\\u2009\\u202f]{0,18})(?<![\\p{N}.,]|[+(]\\d*|(?:\\+\\d+|\\(\\d+\\)|(?<!\\d)0\\d*|\\d(?=[\\u00a0\\u2009\\u202f]))[ \\u00a0\\u2009\\u202f.-])[1-9](?:`
  + '\\d{0,2}(?:([\\u2009\\u202f])\\d{3})(?:\\1\\d{3})*|\\d?(?:\\u00a0\\d{3})+|\\d{0,2}(?:\\u00a0\\d{3})+'
  + `(?=[.,]\\d{1,2}(?!\\d)|[ \\u00a0\\u2009\\u202f]?(?:${CURRENCY}|${UNIT})))(?:[.,]\\d+)?(?![\\u00a0\\u2009\\u202f]?\\d|(?<![\\u00a0\\u2009\\u202f]000)(?:${PHONE_TAIL}))`, 'gu');
// 1.234.567,89 with a decimal comma, or a currency on one side: 1.234.567 €, Rp 12.500.000. In "€25 612.345.678" and "612.345.678 €25" the
// sign belongs to the other number. Without a currency, 612.345.678,25 may be a phone number and the next cell, and so may 34.612.345.678,25.
// €1.234.567 without a space is left to the pattern for amounts above. Behind a plus, 1.234.567 € has too few digits for a phone number. A
// hyphen may stand in front when a phone number ends there: 0171 5703740-16.624 €. In "612.345.678 € (25)" the nine digits have the layout of a phone
// number, so there the sign belongs to the 25 as well.
const CODE = '\\p{Lu}{1,3}\\$|(?:đồng|[đĐ]|Rp|IDR|BRL|COP|ARS|CLP|VN[DĐ]|vn[dđ]|TRY|TL|HUF|Ft|RON|lei|RSD|din|ISK|PYG|UYU)(?!\\p{L})|[₫₲]', DOTTED = '[1-9]\\d{0,2}(?:\\.\\d{3})', NO_DIGIT = '(?![\\d.,-]*\\d)';
const dottedAmount = new RegExp(`(?<=(?<!\\p{L}|\\d${AMOUNT_END}[ \\u00a0]?)(?:${CURRENCY}|${CODE})(?:\\.?[ \\u00a0]|(?<=[A-Z]{3}|Rp)))${DOTTED}+(?:,\\d\\d?(?![ \\u00a0]\\d)|,00(?=[ \\u00a0]0[1-9])|(?<=\\.\\d{3}\\.\\d{3}),\\d\\d?)?${NO_DIGIT}`
  + `|(?:(?<!\\p{N}|\\p{N}[.,-]|\\+)|(?<=\\+)(?=\\d{1,3}(?:\\.\\d{3}){1,2}[^.\\d]|[\\d.]+,\\d)|(?<=\\d(?:[ .()/-]{0,2}\\d){6}-))${DOTTED}+(?:,(?:\\d\\d?|[-–—]{1,2}))?(?=\\)?[ \\u00a0\\u202f]?(?:${CURRENCY}|${CODE})(?![ \\u00a0]?(?!0\\d)\\d|(?<=(?<![\\d.])[4-9]\\d\\d\\.\\d{3}\\.\\d{3}\\D{1,8})(?:[ \\u00a0]{2,3}[1-9]\\d{0,2}(?![\\d.,]|${UNIT})|[ \\u00a0]{0,3}\\([1-9]\\d{0,2}\\))))`
  + `|(?<!\\p{N}|\\p{N}[.,-])(?!\\d{3}(?:\\.\\d{3}){2},|[34]\\d(?:\\.\\d{3}){3},)${DOTTED}{2,},\\d\\d?${NO_DIGIT}`, 'gu');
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
// rest is blank(text), if it is known already.
function withoutOthers(text, rest) {
  const own = withoutAccounts(text);
  return (own === text && rest || blank(own)).replace(amount, withoutAmount).replace(commaAmount, (found, last, index, all) => endsPhone(all.slice(Math.max(0, index - 24), index), last) ? found : zeros(found)).replace(inFileName, zeros).replace(slash, '-');
}
// The beginning of a North American number in front of a group of four digits
export const beforeLocal = /(?<!\d[ \u00a0.,:/]?)[2-9]\d\d([ \u00a0])[2-9]\d\d\1$/;
export const findPhones = asWritten(text => phonesIn(withoutOthers(text)).map(({ index, text: { length } }) => ({ index, text: text.substr(index, length) })));
// "Suite 404 812 4410 1400" can be read as 404 812 4410 and as 812 4410 1400. How many characters behind a phone number or card belong to
// a phone number that begins at its second group. A zero in front begins one, but not in "$1,050" and not always in the five digits of
// a postcode: "03821 8123 7397" can be 03821 8123 and 8123 7397.
export function sharedLength(...texts) {
  const [value, before, after] = texts.map(plainDigits);
  // 512 762 0171 4621191 can also be 512 762 and 0171 4621191.
  const local = /(?<!\d)[2-9]\d\d([ \u00a0])[2-9]\d\d\1[0][1-9]\d\d$/.test(value) && /^[ \u00a0]\d{5,8}(?![\d]|[.,:/]\d)/.exec(after);
  if (local) return local[0].length;
  // 06 06 39 09 49 65 can also be 06 and 06 39 09 49 65.
  if (/^0[1-9]([ \u00a0])0[1-9](?:\1\d\d){3}$/.test(value) && after[0] === value[2] && /^.\d\d(?!\d)/.test(after)) return 3;
  // 501 234 567 00-950 is a number in Poland and a postcode.
  if (/^[4-9]\d\d([ \u00a0])\d{3}\1\d{3}$/.test(value) && /^[ \u00a0]\d\d-\d{3}(?![\d-])/.test(after)) return 0;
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
// numbers that begin or end inside such a card are covered with it, those beside a number written like a card are not. In a layout that
// few cards have, a whole phone number is covered there too: 138 [5441 5438 0438 695] 506, but not the month in 4222 012 345 670 12/27.
const RARE_CARD = /^(?:\d{4}(?:\D+\d{4}){2}\D*\d{1,3}|\d{4}(?:\D+\d{4}){2}\D+\d{5}|\d{4}(?:\D+\d{4}){3}\D+\d{1,3}|\d{4}(?:\D+\d{3}){3}|\d{4}\D+\d{4}\D+\d{5,}|\d{6}\D+\d{13})$/;
const surePhone = /^(?:\(?[+0]|1[3-9]\d[ -]\d{4}[ -]\d{4}(?!\d)|\(?[1-9][1-9]\)? 9 ?\d{4}-|[78]\D{1,2}[3489]\d\d|(?:1\D)?\(?[2-9]\d\d\D{1,2}[2-9]\d\d\D\d{4}$)/;
export const cardsAndPhones = asWritten(text => {
  let near;
  const masked = blank(text), around = () => near ??= phonesAround(text, undefined, masked), cards = cardsOf(text, around, masked), cut = new Map();
  const isWritten = value => cardGroups.test(value) && (isIssued(digitsOf(value)) || cardIssuer.test(value) && /^\d{4}(?:\D+\d{4}){3}$/.test(value));
  for (const { index, text: value } of cards) {
    const written = isWritten(value), end = index + value.length;
    if (written && !RARE_CARD.test(value)) continue;
    const near = around().between(index, end).map(phone => ({ ...phone, end: phone.index + phone.text.length }));
    if (!written) { for (const phone of near) cut.set(phone.index, phone); continue; }
    const inside = near.filter(phone => (phone.index < index || phone.end > end) && digitsOf(phone.text).length > 8 && isPhoneAlone(phone.text.match(/\d+/g)) && !(phone.end > end && isMonth(digitsOf(text.slice(end, phone.end)), text.slice(phone.end, phone.end + 9))));
    // 138 [6866 8011 62619] 57791 are two phone numbers when one is clear. In [4538 8649 9550 8282 333] 9198697 the card is complete in front of the second one.
    const isOver = inside.some(({ text }) => surePhone.test(text)), last = /^((?:\d{4}\D+){4})\d{1,3}$/.exec(value)?.[1];
    for (const phone of inside) if (isOver || last && phone.index === index + last.length && isIssued(digitsOf(last))) cut.set(phone.index, phone);
  }
  return addMatches(text, cards, [...cut.values()]);
});
