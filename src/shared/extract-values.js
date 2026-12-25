// Finds numbers, IP and hardware addresses and dates in plain text. Used through extract.js.
// Each finder returns [{ index, text }] in order. They run in one pass, so a log of several MB stays fast. No page access.
import { UNSPACED } from './words.js';

const OCTET = '(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)';
export const IPV4 = `(?:${OCTET}\\.){3}${OCTET}`;
export const IPV4_ONLY = new RegExp(`^${IPV4}$`);

// ---- Numbers ----

// In numbers with groups of three, the first group has no zero in front, and no digit with the same sign stands before it: 001,002,003 and 5,1,234 are
// rows of numbers. A row that does not fit is cut at its signs, never between two digits.
const FRACTION_DIGITS = String.raw`(?:\.\d+(?!\.?\d))?`;
const NUMBER = [
  String.raw`(?<!\d,)[1-9]\d?(?:,\d{2})+,\d{3}(?!,?\d)${FRACTION_DIGITS}`, // 12,34,567 as written in India
  String.raw`(?<!\d[\u00a0\u2009\u202f])[1-9]\d{0,2}(?:[\u00a0\u2009\u202f]\d{3})+(?![\u00a0\u2009\u202f]?\d)(?:[.,]\d+(?![.,]?\d))?`, // 1 234 567,89 with fixed spaces
  String.raw`(?<!\d,)[1-9]\d{0,2}(?:,\d{3})+(?!,?\d)${FRACTION_DIGITS}`, // 1,234,567.89
  String.raw`(?<!\d['’])[1-9]\d{0,2}(?:(['’])\d{3})(?:\1\d{3})*(?!\1?\d)${FRACTION_DIGITS}`, // 1'234'567.89
  String.raw`(?<![\p{L}\p{N}_])[1-9]\d{0,2}(?:_\d{3})+(?!_?\d)${FRACTION_DIGITS}`, // 1_234_567 as programs write it
  String.raw`(?<!\d\.)(?!${IPV4}(?!\.?\d))[1-9]\d{0,2}(?:\.\d{3}){2,}(?!\.?\d)(?:,\d+(?!,?\d))?`, // 1.234.567,89, and no address such as 192.168.100.200
  String.raw`(?<![\d.,])[1-9]\d{0,2}\.\d{3},\d{2}(?![.,]?\d)`, // 1.234,56
  String.raw`(?<![\d.,])0,\d{3}(?![.,]?\d)`, // 0,125 is a decimal number in German, for example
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

const ipv4 = new RegExp(`(?<![\\w]|\\d\\.)${IPV4}(?:(?=\\.([1-9]\\d{0,4})(?!\\w|\\.\\d))|(?!\\w|\\.\\d))`, 'g');
// tcpdump and the netstat of macOS write a port behind a full stop: 10.0.0.1.51234 > 10.0.0.2.443. A number above 255 can only be one. A smaller one
// may be part of a version such as 1.2.3.4.5, unless the address is that of a home network, or the line is one of netstat, or beside it stands an address
// with a sure port, an arrow with an address behind it, "*.*" or another address with a port. The ">" of a tag, of a quoted line or of "a > 1.2.3.4.5" is no arrow.
const SURE_PORT = '(?!(?:1?\\d?\\d|2[0-4]\\d|25[0-5])(?!\\d))\\d{3,5}(?!\\w|\\.\\d)';
const surePort = new RegExp(`(?<![\\w.])${IPV4}\\.${SURE_PORT}`);
// "version 1.2.3.4.5" and <FileVersion>1.2.3.4.5. The arrow in "build-host.22 > 10.0.0.5.51234" ends no tag.
const versionWord = /(?:(?:\b(?:v|ver|release|build)|(?<!con|di|in|per|re)versions?)\.?|<(?=[^<>\n]*(?:\b(?:ve?r?\b|release|build)|(?<!con|di|in|per|re)version))[a-z][^<>\n]*(?<![\s=-])>)[\s:="']*$/i, versionLine = /(?<!con|di|in|per|re)version|\b(?:release|build)/i;
const netstatLine = /^\s*(?:tcp|udp)\d{0,2}\s+\d+\s+\d+\s/i;
// An address, an address with a port, or the name of a computer with a port or a service, as tcpdump writes them. A number up to 255 is a port behind
// a letter: python3.11 and log4j-2.17 are versions.
const HOST = `(?:${IPV4}(?:\\.\\d{1,5})?(?!\\w|\\.\\d)|[\\da-f:]*:[\\da-f:]+(?:\\.\\d{1,5})?(?!\\w)|(?:[a-z\\d_-]+\\.)+(?:${SURE_PORT}|(?:https?|http-alt|domain(?:-s)?|ssh|ftp(?:-data)?|smtps?|submissions?|imap2?|imaps|pop3s?|ntp|snmp|mdns|telnet|ldaps?|bootp[cs]|rtsp|sips?|postgresql|mysql|ms-sql-[sm]|ms-wbt-server|microsoft-ds|netbios-(?:ns|dgm|ssn)|redis|mongodb|amqps?|kerberos|nfs|sunrpc|syslog|tftp|x11)\\b)`
  + '|(?:[a-z\\d_-]+\\.)*[a-z_](?:[a-z\\d_-]*[a-z])?\\.\\d{1,5}(?!\\w|\\.\\d))';
const ARROW = '(?: ?(?:<?[-=]>|<[-=]|[→←↔]) ?| [<>] ?| ?[<>] )';
const arrowBefore = new RegExp(`(?<![^\\s([])${HOST}${ARROW}$`, 'i'), arrowAfter = new RegExp(`^\\.\\d+${ARROW}${HOST}`, 'i');
const pairBefore = new RegExp(`(?:(?<![\\w.])(${IPV4})|(?<!\\S)\\*)\\.\\d{1,5}\\s+$`), pairAfter = new RegExp(`^\\.\\d+\\s+(?:\\*\\.(?:\\*|\\d{1,5})(?!\\S)|(${IPV4})\\.\\d{1,5}(?!\\w|\\.\\d))`);
// A line of tcpdump says what it is at its start or behind the receiver: "10:30:00 eth0 In IP a.80 > b.90: Flags [S]". There any name may stand beside the arrow.
const packetStart = /^[\d\s:.-]*(?:\S+\s+(?:In|Out|[BMP])\s+)?IP\s+(?:\S+ > )?$/, packetEnd = /^\.\d+(?: > \S+)?: (?:Flags \[|(?:UDP|SCTP)\b|\[)/;
const isPacket = (before, after) => (/\S > $/.test(before) || /^\.\d+ > \S/.test(after)) && (packetStart.test(before) || packetEnd.test(after));
function isPort(text, start, end, port) {
  if (port > 65535) return false;
  const before = text.slice(Math.max(0, start - 200), start).replace(/^[^]*\n/, ''), after = text.slice(end, end + 200).split('\n', 1)[0], address = text.slice(start, end);
  if (versionWord.test(before)) return false;
  if (port > 255 || /^(?:192\.168\.|127\.0\.0\.1$)/.test(address) || arrowBefore.test(before) || arrowAfter.test(after) || isPacket(before, after) || surePort.test(before) || surePort.test(after.slice(1 + String(port).length)) || netstatLine.test(before)) return true;
  // "1.2.3.4.5 1.2.3.4.6" is a row of versions.
  return !versionLine.test(before) && [pairBefore.exec(before), pairAfter.exec(after)].some((pair) => pair && pair[1] !== address);
}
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
// DB::add, B::C and Ace::Bad are names in program code, also behind the number of a line or a short word, as in 12:DB::add and Bad:DB::add. An address
// without a digit has more groups, a zone, a prefix length or brackets, as in abcd::beef/32 and [abcd::beef]:80. A number below 8 behind a slash counts
// the arguments of a function, and %s is a placeholder.
function isName(text, start, address, zone) {
  const groups = address.split(':'), end = start + address.length, [numbers] = /^(?:\d+:(?!:))*/.exec(address), name = address.slice(numbers.length);
  // A group such as db8 or fe80 belongs to an address.
  if (zone.length > 2 || address.includes('.') || !address.includes('::') || groups.some((group) => /\d/.test(group) && /[a-f]/i.test(group)) || !/[a-f]/i.test(address)) return false;
  if (/^\/(?:[89]|[1-9]\d|1[01]\d|12[0-8])(?![\w/])/.test(text.slice(end, end + 6))) return false;
  // [2001::Ab]:80 has the port of an address, and in 1:2:3:4::Ab a number stands in front of the two colons, where a program has a name.
  const isBracketed = text[end] === ']' && /(?:^|[^\w[#])\[$/.test(text.slice(Math.max(0, start - 2), start));
  if (isBracketed && /^\]:\d/.test(text.slice(end, end + 3)) || /\d::/.test(address)) return false;
  // Nobody writes another address with small and capital letters.
  if (/[a-f]/.test(address) && /[A-F]/.test(address)) return true;
  if (/\d/.test(name) || name.split(':').length > (/^(?:[a-f]{3}|[A-F]{1,3}):[a-f]/i.test(name) && !/^[a-f]{1,2}:/.test(name) ? 4 : 3) || isBracketed) return false;
  // 2001:db::add can be an address, unless the name of a file stands in front of it or a call follows.
  return !/^[23]\d{3}:/.test(numbers) || text[end] === '(' || /\.\w{1,5}:$/.test(text.slice(Math.max(0, start - 8), start));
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
      let address = value.slice(start, end);
      // fe80::1.5353 as tcpdump writes a port
      if (address.includes('.') && !isIPv6(address)) { address = address.replace(/\.\d{1,5}$/, ''); end = start + address.length; }
      const zone = end === value.length ? text.slice(index + end, index + end + 40).match(/^%[\w.-]*\w/)?.[0] ?? '' : '';
      if (address !== '::' && isIPv6(address) && !isName(text, index + start, address, zone)) {
        found.push({ index: index + start, text: address + zone });
        continue;
      }
    }
    if (!value.includes('.')) continue;
    // Look at one character more on each side, so that v1.2.3.4 and 1.2.3.4x are not addresses.
    const from = Math.max(0, index - 1);
    for (const part of text.slice(from, index + value.length + 1).matchAll(ipv4)) {
      const at = from + part.index;
      if (!part[1] || isPort(text, at, at + part[0].length, Number(part[1]))) found.push({ index: at, text: part[0] });
    }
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

// Whole names only, so that "Marching" is none. These stand in front of the day, as in English, or behind it.
const MONTH = `(?:${[
  'Jan(?:uar(?:y|ie?)?|v(?:ier)?|eiro)?', 'Feb(?:r(?:uar(?:y|ie?)?|ero)?|braio)?', 'Mar(?:ch|s|t|ts|tie|zo|zec|ca|ec|et)?', 'Apr(?:il(?:e|ie|is|l)?)?', 'Mayo?',
  'Jun(?:e|i|ie|io|ij|ho)?', 'Jul(?:y|i|ie|io|ij|ho)?', 'Aug(?:ust(?:us|i|a)?|usztus)?', 'Sep(?:t(?:emb(?:er|re|rie|ra|ar|ri)|iembre)?)?',
  'Oct(?:ober|obre|ubre|ombrie)?', 'Nov(?:emb(?:er|re|ro|ra|ar|ri)|iembre)?', 'Dec(?:emb(?:er|re|rie|ra|ar|ri))?',
].join('|')})\\.?`;
const DAY = '(?:0?[1-9]|[12]\\d|3[01])';
// The names and their short forms in German, Danish, Norwegian, Swedish, Dutch, French, Italian, Spanish, Portuguese and Polish, one line for each month.
// They stand behind the day: 5. Januar, 1er mars, 3 de marzo de. January, March, May, June, July and October are left out, because "5. March 2024" is a
// line in a numbered list. Without the full stop those are dates by the pattern above.
const LOCAL_NAMES = [
  'januar januari jan janvier janv jänner jän gennaio gen enero ene janeiro stycznia styczeń sty', 'februar februari feb feber février févr fév febbraio febrero fevereiro fev lutego luty lut',
  'märz mär mrz mars marts maart mrt marzo mar março marca marzec', 'april apr avril avr aprile abril abr kwietnia kwiecień kwi', 'mai maj mei maggio mag mayo maio maja',
  'juni jun juin giugno giu junio junho czerwca czerwiec cze', 'juli jul juillet juil luglio lug julio julho lipca lipiec lip', 'august aug augusti augustus août agosto ago sierpnia sierpień sie',
  'september sep sept septembre settembre sett set septiembre setiembre setembro września wrzesień wrz', 'oktober okt octobre ottobre ott octubre outubro out października październik paź',
  'november nov novembre noviembre novembro listopada listopad lis', 'dezember december dez dec décembre déc dicembre dic diciembre dezembro desember des grudnia grudzień gru',
].map(names => names.split(' '));
// Marks may be left out or be characters of their own: février, fevrier, fe\u0301vrier.
const withMarks = name => name.replace(/[^a-z]/g, char => { const [letter, mark] = char.normalize('NFD'); return `(?:${char}|${letter}${mark}?)`; });
const LOCAL_MONTH = `(?:${LOCAL_NAMES.flat().sort((a, b) => b.length - a.length).map(withMarks).join('|')})\\.?`;
const LOCAL_YEAR = '(?:1\\d{3}|2[01]\\d\\d)', USUAL_YEAR = '(?:1[5-9]|2[01])\\d\\d';
const LOCAL_DAY = `${DAY}(?:\\.[^\\S\\r\\n]*|(?:er|\\.?[ºª°]|o|:?e|:a)?\\s+)(?:d[eo]\\s+)?`;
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
export const FRACTION = `(?:\\.\\d{1,9}${NO_NUMBER}|,\\d{3}${NO_NUMBER}(?![ ./-]{1,3}(?:\\d{6}|\\d+[ ./-]{1,3}\\d))(?!,\\S|[ \\t]*(?:[\\r\\n]|$)))?`;
// "10:30-11:30" after a space is a time range, so an offset with a minus sign needs seconds in front of it.
export const clock = fraction => `(?:T\\d{2}:\\d{2}(?::\\d{2}${fraction})?(?!\\d)${ZONE}| \\d{2}:\\d{2}(?::\\d{2}${fraction}(?!\\d)${ZONE}|(?!\\d)(?:Z\\b| ?(?:UTC|GMT)\\b|\\+${HOURS}| \\+${OFFSET})?))`;
export const ISO_DAY = '-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])';
const short = (separator, year) => `(?:(?:0?[1-9]|1[0-2])${separator}${DAY}|${DAY}${separator}(?:0?[1-9]|1[0-2]))${separator}${year}`;
export const SLASHED = short('/', '(?:\\d{4}|\\d{2})'), LONG_YEAR = short('-', '\\d{4}'), SHORT_YEAR = short('-', '\\d{2}'), DASHED = `(?:${LONG_YEAR}|${SHORT_YEAR})`;
export const TIME = '(?:[01]\\d|2[0-3])(?::[0-5]\\d(?::[0-5]\\d)?|\\.[0-5]\\d(?:\\.[0-5]\\d)?)';
// A hyphen may join two dates, or a date and a time. Longer rows such as 01-02-03-04-05 are not dates.
const ANY_DAY = `(?:\\d{4}${ISO_DAY}|${SLASHED}|${DASHED})`;
// The time behind a date written year first, with its zone. A date may be joined to it by "/" or "-".
const WITH_TIME = '(?:[T ]\\d{2}:\\d{2}(?::\\d{2}(?:[.,]\\d+)?)?(?:Z|[+-]\\d{2}(?::?\\d{2})?)?)';
const LOCAL_DATE = `(?<![\\da-zà-ÿ]|\\d\\.)${LOCAL_DAY}${LOCAL_MONTH},?\\s+(?:del?\\s+)?${LOCAL_YEAR}(?:\\b|(?=r\\b))`;
const date = new RegExp([
  `(?<!\\d)\\d{4}${ISO_DAY}(?!\\d)${clock(FRACTION)}?`,
  // A slash may join a date written year first, also one with a time, and one written otherwise: 2024-01-05/12/03/2026.
  `(?:(?<!\\d|\\d/)|(?<=(?<!\\d)\\d{4}${ISO_DAY}${WITH_TIME}?/))${SLASHED}(?!\\d|/\\d)`,
  `(?:(?<!\\d|\\d[/-])|(?<=(?<!\\d|\\d-)${ANY_DAY}-)|(?<=(?<!\\d)\\d{4}${ISO_DAY}${WITH_TIME}-))${LONG_YEAR}(?!\\d)`,
  `(?:(?<!\\d|\\d[/-])|(?<=(?<!\\d|\\d-)${SHORT_YEAR}-))${SHORT_YEAR}(?!\\d|/\\d|-(?!${ANY_DAY}(?!\\d|-\\d)|${TIME})\\d)`,
  `\\b${MONTH}\\s+${DAY}(?:st|nd|rd|th)?,?\\s+\\d{4}\\b`,
  `(?<!\\d)${DAY}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH},?\\s+\\d{4}\\b`,
  // "2024r." is short for the year in Polish.
  LOCAL_DATE,
  // 24.12.2026 and 24. 12. 2026. With a year of two digits, 20.10.14 is more often the version of a program.
  `(?<![a-z\\d.])${DAY}\\.[ \\u00a0\\u202f]?(?:0?[1-9]|1[0-2])\\.[ \\u00a0\\u202f]?${USUAL_YEAR}(?!\\d|\\.\\d)`,
  // 2026/12/24 as in Japan and in log files, and 2026.12.24
  `(?<!\\d|\\d/)[12]\\d{3}/(?:0?[1-9]|1[0-2])/${DAY}(?!\\d|/\\d\\d?(?!\\d))`,
  `(?<![a-z\\d.])${USUAL_YEAR}\\.(?:0[1-9]|1[0-2])\\.(?:0[1-9]|[12]\\d|3[01])(?!\\d|\\.\\d)`,
].join('|'), 'gi');
// These short names are words of other languages too: "GTA 6 out 2026", "pick 3 set 2025 goals", "Ryzen 5 Gen 2024", "les 3 des 2024 candidats". Each stands
// with the signs of its own languages: words in front of a date or behind it, and words or letters anywhere in the text. foreign are words that show another one.
const WORD = '(?<![\\p{L}\\p{M}\\d])', NO_WORD = '(?![\\p{L}\\p{M}])';
const FOREIGN = 'the|of|and|with|you|your|our|that|this|goals?|colou?rs?|wheels?|rims?|nuts?|bolts?|patterns?|rounds?|rifles?|gloss|balm|und|nicht|noch|ich|ist|wer|wir|auch|haben?|hat';
const languageSigns = (before, behind, words, letters, foreign) => ({
  before: new RegExp(`${WORD}(?:${before})\\.?,?\\s+$`, 'iu'), behind: new RegExp(`^\\.?,?\\s+(?:${behind})${NO_WORD}`, 'u'),
  anywhere: new RegExp(`${WORD}(?:${words})${NO_WORD}|[${letters}]`, 'u'), foreign: new RegExp(`${WORD}(?:${FOREIGN}|${foreign})${NO_WORD}`, 'iu'),
});
const ROMANCE = languageSigns('il|al|dal|del|nel|entro|ed?|em|dia|até|desde|lun(?:edì)?|mar(?:tedì)?|mer(?:coledì)?|gio(?:vedì)?|ven(?:erdì)?|sab(?:ato)?|dom(?:enica|ingo)?|seg(?:unda)?|ter(?:ça)?|qua(?:rta)?|qui(?:nta)?|sex(?:ta)?|sáb(?:ado)?|(?:segunda|terça|quarta|quinta|sexta)-feira',
  'alle|dalle|ore|às|al|dal|di|da|del|della|nel|ed?|con|presso|em|por|para|até|a\\s+\\p{Lu}[\\p{L}\\p{M}]*',
  '[Gg]ennaio|[Ff]ebbraio|[Mm]arzo|[Aa]prile|[Mm]aggio|[Gg]iugno|[Ll]uglio|[Aa]gosto|[Ss]ettembre|[Oo]ttobre|[Dd]icembre|[Jj]aneiro|[Ff]evereiro|[Mm]arço|[Aa]bril|[Mm]aio|[Jj]unho|[Jj]ulho|[Ss]etembro|[Oo]utubro|[Nn]ovembro|[Dd]ezembro|'
  + '\\d{1,2}[º°]?\\s+(?:de\\s+)?(?:[Gg]iu|[Oo]tt|[Dd]ic|[Ff]ev|[Aa]br|[Aa]go|[Dd]ez)\\.?,?\\s+(?:de\\s+)?\\d{4}|della|delle|dello|degli|dalla|nella|giorno|sono|gli|una|uma|você|às|é|è|pelo|pela|alle ore|hoje|foi|'
  + '[Ss]caden[zç]a|[Rr]iunione|[Aa]ppuntamento|[Cc]onsegna|[Ff]attura|[Pp]agamento|[Bb]onifico|[Pp]relievo|[Aa]ddebito|[Aa]ccredito|[Vv]ersamento|[Ss]tipendio|[Aa]ffitto|[Cc]ompleanno|[Ii]ncontro|[Pp]artenza|[Aa]rrivo|[Ee]ntrega|[Vv]encimento|[Cc]omprado|[Rr]ecebido|[Ff]atura', 'ãõìòÃÕ',
  'is|are|was|for|we|they|new|pick|top|die|der');
const POLISH = languageSigns('dnia|od|do|z|w|we|i', 'roku|godz|o|i|w|we|na|do', 'dnia|roku|godz|\\d{1,2}\\s+(?:sty|lut|kwi|maj|cze|wrz|paź|gru)\\.?\\s+\\d{4}', 'ąęłńśźżŁŚŹŻ', 'is|are|was|for|die|der|das|es|sie');
const NORDIC = languageSigns('den|til|fra|fre|man|tir|ons|tor|lør|søn', 'kl|klokken|og|i|til|fra|på', '[Dd]esember|ikke|og', 'øåØÅ', 'les|la|le|sur|une|pour|die|das|des');
const WORD_MONTHS = { set: ROMANCE, out: ROMANCE, gen: ROMANCE, mag: ROMANCE, lug: ROMANCE, lip: POLISH, sie: POLISH, des: NORDIC };
// These four are no words of English, so they count unless their line has a foreign word. "13 Gen 2024" beside the name of a device is its generation.
const CLEAR_NAMES = /^(?:mag|lug|lip|sie)$/i;
const device = /(?<!\p{L})(?:Intel|AMD|Ryzen|Core|Xeon|Epyc|Celeron|Pentium|[CG]PU|[RG]TX|SSD|NVMe|PCIe|RAM|DDR\d|i[3579]|iPad|iPhone|AirPods?|Apple|Lenovo|ThinkPad|Dell|XPS|Surface|Laptops?|Notebooks?|Tablets?|Kindle|Processors?|Prozessor)(?!\p{L})|\d ?[GT]B(?!\p{L})/iu;
// The short name between a day and a year. A full stop behind it, "de" and "º" are no English. "10. Gen 2024" is German for a tenth generation.
const wordMonth = /^\d{1,2}(?:(?:\.|er|o|:?e|:a)?\s*(gen)\.?|\s*(set|out|mag|lug|lip|sie|des)),?\s+(\d{4})$/i;
// Nothing else stands with the date in its line, cell or brackets, except a time or a second date.
const aloneBefore = /(?:^|[\n\r\t,;|:("'«“[>/–-]|\d{4}\s+(?:a|al|e|do))\s*$/, aloneBehind = /^\s*(?:$|[\n\r\t,;|)"'»”\]</–-]|\.\s|\.$|(?:(?:alle|às|ore|o|kl\.?)\s+)*\d{1,2}[:.h]\d\d|(?:a|al|e|do)\s+\d)/;
// The word in front of a number says that it is one of a version, as in "Windows [Version 5.1.2600]" and <version>1.2.2024</version>. "v. 1.2.2024" is short for
// "vom" in German, and "Release: 24.12.2026" names a day.
const versionBefore = /(?:(?<![\p{L}\p{N}])(?:ver|release|build|v(?!\.\s))|(?<!con|di|in|per|re)(?:versi(?:on(?:s|e|en)?|ón|e)|versão|wersja))(?:\.|[ _-](?:number|no\.?|nr\.?|is)|[^<>\n]{0,80}(?<!-)>)?[^\S\n]*[:=]?[^\S\n]*["'_/-]?$/iu;
const releaseDay = /(?<![\p{L}\p{N}])release[^\S\n]*:[^\S\n]*$/iu;
// What stands on the same line beside a date
const besideDate = (text, index, end) => `${text.slice(Math.max(0, index - 80), index).replace(/^[^]*\n/, '')} | ${text.slice(end, end + 80).split('\n', 1)[0]}`;
const localDate = new RegExp(LOCAL_DATE, 'gi');
// Whether the dates of a text show one of these languages: by a word beside one of them, by a second one with another month or on another line, or by a second
// date of this kind at the start of a line, as in the list of a bank.
function hasLanguageDates(text, language) {
  const months = new Set(), days = new Map(), firsts = new Set();
  let line = 0, last = 0, starts = false;
  for (const { 0: found, index } of text.matchAll(localDate)) {
    if (text.slice(last, index).includes('\n')) line++;
    last = index;
    const isFirst = /(?:^|\n)[ \t]*$/.test(text.slice(Math.max(0, index - 20), index)), [, gen, other, year] = wordMonth.exec(found) ?? [], name = (gen ?? other ?? '').toLowerCase();
    if (WORD_MONTHS[name] === language && year >= 1800) {
      const end = index + found.length, beside = besideDate(text, index, end);
      if (name === 'gen' && device.test(beside)) continue;
      if (language.before.test(text.slice(Math.max(0, index - 30), index)) || language.behind.test(text.slice(end, end + 30))) return true;
      if (!language.foreign.test(beside) || isFirst && language !== NORDIC) {
        const day = days.get(name + year), known = months.size && !months.has(name) || day && day.line !== line && day.found !== found;
        if (known) return true;
        months.add(name);
        if (!day) days.set(name + year, { line, found });
        starts ||= isFirst;
      }
    } else if (name) continue;
    if (isFirst) firsts.add(found);
    if (starts && firsts.size > 1) return true;
  }
  return false;
}
function isDate(text, index, found, signs) {
  if (/^[\d.\s]+$/.test(found)) {
    const before = text.slice(Math.max(0, index - 120), index);
    return !versionBefore.test(before) || releaseDay.test(before) && /^(?:\d\d\.\s?\d\d\.|\d{4}\.)/.test(found);
  }
  const [, gen, other, year] = wordMonth.exec(found) ?? [], name = gen ?? other;
  if (!name) return true;
  if (year < 1800) return false;
  const language = WORD_MONTHS[name.toLowerCase()], end = index + found.length, before = text.slice(Math.max(0, index - 30), index), behind = text.slice(end, end + 30);
  if (language.before.test(before)) return true;
  const beside = besideDate(text, index, end), isDevice = gen && device.test(beside);
  if (aloneBefore.test(before) && aloneBehind.test(behind) && !isDevice && !(gen && /\.\s*\p{Lu}/u.test(found)) || language.behind.test(behind) && !isDevice || CLEAR_NAMES.test(name) && !language.foreign.test(beside)) return true;
  if (!signs.has(language)) signs.set(language, language.anywhere.test(text) || hasLanguageDates(text, language));
  return signs.get(language);
}
export function findDates(text) {
  const found = [], signs = new Map();
  date.lastIndex = 0;
  for (let match; (match = date.exec(text));) {
    if (isDate(text, match.index, match[0], signs)) found.push({ index: match.index, text: match[0] });
    // In "GTA 6 out 2026-01-05" the year begins a date.
    else date.lastIndex = match.index + 1;
  }
  return found;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const plainName = name => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const monthNumbers = new Map(LOCAL_NAMES.flatMap((names, i) => names.map(name => [plainName(name), i + 1])));
const monthOf = date => plainName(date).match(/[a-z]{3,}/g).map(name => monthNumbers.get(name) ?? MONTHS.indexOf(name.slice(0, 3)) + 1).find(Boolean);
const englishMonth = /(?<!\p{L})(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?!\p{L})/iu;
const lastDay = (year, month) => new Date(Date.UTC(year % 400 + 2000, month, 0)).getUTCDate();
// What may follow a date on the same line: a time as in "1/5/2026, 2:30 PM" or "January 5, 2026 at 14:30", then AM or PM,
// then a zone. Or a time range such as "2:00 – 3:30 PM EST". Browsers write a narrow space in front of PM.
const SPACE = '[ \\u00a0\\u202f]';
const HALF = `${SPACE}?[ap](?:m\\b|\\.${SPACE}?m\\b\\.?)`;
const MINUTES = ':[0-5]\\d(?::[0-5]\\d)?';
const RANGE = `${SPACE}?(?:[-\\u2010-\\u2015\\u2212]|(?:to|until|till|bis)\\b)${SPACE}?`;
const timeBehind = new RegExp(`^,?${SPACE}(?:(?:at|from|um|ab|von|kl\\.?|om|à|às|a las|alle|o)${SPACE})?((?:23:59:60|24:00(?::00)?|(?:[01]?\\d|2[0-3])${MINUTES})(?:\\.\\d{1,9})?(?![\\d:]|\\.\\d)|(?:0?\\d|1[0-2])(?=(?:${RANGE}\\d\\d?(?:${MINUTES})?)?${HALF}))`, 'i');
// The time as it is written in other languages: 14.30 Uhr, 14 Uhr 30, 14h30, 14 heures, kl. 14.30, 14.30 uur, alle ore 14:30, also with a second one behind it, as in
// "von 14 bis 16 Uhr". A number alone is a time only behind a word for the clock, and one with a full stop also behind "um" and the like.
const CLOCK_WORD = '(?:(?:um|gegen|à|a|às|alle|dalle|o|od|do)\\s)?(?:klokken|klockan|klo|kl\\.?|ore|godz\\.?|godzin[aey])', AT_WORD = 'at|um|om|à|a las|às|alle|o';
const timeWord = new RegExp(`^,?${SPACE}(?:(${CLOCK_WORD})${SPACE}?|(${AT_WORD})${SPACE}|(ab|gegen|ca\\.?|von|vom|van|vanaf|fra|från|de las|desde las|a partir de las|das|de|dès|dalle|od|as|kell)${SPACE})?`, 'iu');
const localTime = new RegExp(`^(?:([01]?\\d|2[0-4])(?:${SPACE}?(h(?:eures?|oras?)?)${SPACE}?([0-5]\\d)(?:${SPACE}?min)?|(u)([0-5]\\d)|([.:])([0-5]\\d)(?:[.:]([0-5]\\d))?)?)(?:${SPACE}?(?:(uhr|uur)(?:${SPACE}([0-5]\\d)(?!${SPACE}?(?!(?:bis|tot)${SPACE}\\d{1,2}(?:[.:]\\d\\d)?${SPACE}?(?:uhr|uur))[\\p{L}%€$]|\\+|/\\d{1,3}${SPACE}(?!uhr|uur)\\p{L}|${SPACE}?[-\\u2010-\\u2015]${SPACE}?\\d{1,3}(?!\\d|${SPACE}?(?:uhr|uur|h)|[.:]\\d)))?|(h(?:eures?|oras?)?|u)))?(?![\\p{L}\\p{N}]|[.:,]\\d)`, 'iu');
const timeJoin = new RegExp(`^(?:${SPACE}?[-\\u2010-\\u2015\\u2212]${SPACE}?|${SPACE}(?:bis|tot|til|till|to|until|à|a|as|às|até|até as|até às|a las|hasta las|al|alle|do)${SPACE})(?:(?:um|${CLOCK_WORD})${SPACE})?`, 'iu');
// Prices, shares and points: "at 12.50 per share", "um 3.20 Prozent". In Italian "alle 14.30 per la riunione" is a time, as is "um 14.30 per Telefon" in German.
const noTimeBehind = new RegExp(`^${SPACE}?(?:[€$£¥%‰]|(?:eur|euros?|usd|chf|gbp|kr|zł|mio|mrd|dollars?|pounds?|cents?|pence|(?:(?:swiss|schweizer|french)${SPACE})?(?:francs?|franken)|kron(?:e|er|or|en)|apiece|(?:per|pro|a|each)${SPACE}(?:share|unit|piece|item|person|head|hour|user|seat|ticket|barrel|gallon|ton(?:ne)?|litre|liter|kilo|kg|stück|aktie)|(?:per|pro)${SPACE}(?:day|night|month|year|ounce|metre|meter|mile|kopf|tag|nacht|monat|jahr)|par${SPACE}(?:action|personne|unité|titre)|per${SPACE}?cent|percent(?:age)?|pct|prozent|procent|prosent|pour${SPACE}cent|por${SPACE}cien?to|percento|per${SPACE}cento|(?:prozent|basis)?punkte?n?|(?:basis${SPACE}|percentage${SPACE})?points?|degrees?|grad|met(?:er|re)s?|pts|punten|poeng|puntos?|punti|pontos?|[ap]\\.?m)(?!\\p{L}))`, 'iu');
// "um 1.50 auf 14.30 Punkte", "at 1.50 to 2.30 percent"
const valueRange = new RegExp(`^${SPACE}(?:(?:auf|bis|to|à)${SPACE}\\d{1,4}(?:[.,]\\d{1,3})?|(?:and|und)${SPACE}\\d{1,4}[.,]\\d{1,3})|^${SPACE}?[-\\u2010-\\u2015]${SPACE}?\\d{1,4}[.,]\\d{1,3}`, 'iu'), isValue = behind => {
  const last = behind.replace(valueRange, '');
  // "14.30 to 3 PM" ends with a time.
  return noTimeBehind.test(behind) || last !== behind && noTimeBehind.test(last) && !halfBehind.test(last);
};
// "7. januar", "15. Februar", "15. 2. 2026" and "06.01. 12 Uhr" go on as a date, "bis 16.30. Danach" is the end of a sentence. "Sie" and "des" are German words too.
const MONTH_NAMES = [...LOCAL_NAMES.flat(), 'january', 'february', 'march', 'june', 'july', 'october', 'december'].filter(name => !/^(?:sie|des|mar|set|out|mag)$/.test(name)).join('|');
const monthBehind = new RegExp(`^(?:\\.?${SPACE}?(?:de${SPACE})?(?:${MONTH_NAMES})(?!\\p{L})|\\.${SPACE}?(?:0?[1-9]|1[0-2])\\.(?!\\d\\d:))`, 'iu'), dateBehind = new RegExp(`^\\.${SPACE}?(?:\\d|(?:um|ab|kl|klo|at|om|à|às|alle|o)(?!\\p{L}))`, 'iu');
// At the end of a range, 06.01. without anything behind it is a day too, and 16.10. a time: few times end with other minutes than 5 and 10.
const dayAtEnd = new RegExp(`^(?:\\.(?!\\d)|\\.?,?${SPACE}\\d{1,2}(?:[.:]\\d\\d)?${SPACE}?(?:uhr|uur|h)(?!\\p{L}))`, 'iu');
// "8 Uhr abends" and "8 heures du soir" are in the second half of the day, and "12 Uhr nachts" is its end.
const EVENING = `(?:abends|nachmittags|am${SPACE}(?:abend|nachmittag)|du${SPACE}soir|de${SPACE}l['’]après-midi|de${SPACE}la${SPACE}(?:tarde|noche)|da${SPACE}(?:tarde|noite)|di${SPACE}(?:sera|pomeriggio)|della${SPACE}sera|del${SPACE}pomeriggio|['’]s${SPACE}(?:avonds|middags)|om${SPACE}(?:aftenen|eftermiddagen|kvelden|ettermiddagen)|på${SPACE}(?:kvällen|eftermiddagen|kvelden|ettermiddagen)|wieczorem|po${SPACE}południu)`;
const eveningBehind = new RegExp(`^${SPACE}${EVENING}(?!\\p{L})`, 'iu'), nightBehind = new RegExp(`^${SPACE}(?:nachts|in${SPACE}der${SPACE}nacht|de${SPACE}la${SPACE}(?:nuit|noche)|da${SPACE}noite|di${SPACE}notte|['’]s${SPACE}nachts|om${SPACE}natten|på${SPACE}natten|w${SPACE}nocy)(?!\\p{L})`, 'iu');
// Gives { length, start: '14:30', last: '16:00' or undefined }, or null where no such time stands. A number of hours is a time of the day in "5 janvier 2026 8h",
// and more often a length of work in "2026-01-05 8 h" and "2026-01-05 7.50 h", so there it has to be behind a word or in the afternoon.
function readLocalTime(rest, inLanguage) {
  const [front, clockWord, atWord, fromWord] = timeWord.exec(rest) ?? [];
  if (front === undefined) return null;
  const read = (from, first) => {
    const match = localTime.exec(rest.slice(from));
    if (!match || match[1] === '24' && /[1-9]/.test(match[0].slice(2))) return null;
    let [whole, hour, h, afterH, u, afterU, sign, minute = afterH ?? afterU, second, name, afterName, hours] = match;
    const behind = rest.slice(from + whole.length);
    // 14 Uhr [15. Februar]
    if (afterName && monthBehind.test(behind)) { whole = whole.replace(/.\d\d$/, ''); afterName = undefined; }
    // bis [7. januar], - [06.01. 12 Uhr]
    else if (whole === hour && monthBehind.test(behind) || sign === '.' && minute > 0 && minute < 13 && !second && !name && !hours && (dateBehind.test(behind) || first && first.minutes % 5 === 0 && minute % 5 && dayAtEnd.test(behind))) return null;
    return { end: from + whole.length, hour, time: `${hour}:${minute ?? afterName ?? '00'}${second ? ':' + second : ''}`, named: Boolean(name), hours: Boolean(h || u || hours), dotted: sign === '.', bare: whole === hour, hasMinutes: Boolean(minute), minutes: Number(minute ?? afterName ?? 0) };
  };
  const first = read(front.length);
  if (!first) return null;
  const [join] = timeJoin.exec(rest.slice(first.end)) ?? [];
  let second = join === undefined ? null : read(first.end + join.length, first);
  const isNamed = time => time.named || time.hours, pair = /^dalle$/i.test(fromWord ?? '') && /alle/i.test(join ?? '');
  if (second && !isNamed(second) && !(second.hasMinutes && !isValue(rest.slice(second.end)) || (clockWord || pair) && !/^\s?[\p{L}%€$£]/u.test(rest.slice(second.end)))) second = null;
  const end = second?.end ?? first.end, known = isNamed(first) || second && isNamed(second), half = [eveningBehind, nightBehind].map(pattern => pattern.exec(rest.slice(end))?.[0]), last = second ?? first;
  // "a las 8 de la tarde" needs no other word. At night only the hour 12 moves.
  const isLate = Boolean(half[0]) && last.hour > 0 && last.hour < 12 && !(half[1] && last.hour < 6), isMidnight = Boolean(half[1]) && Number(last.hour) === 12 && !last.hasMinutes;
  if ((isLate || isMidnight) && (known || clockWord || atWord || fromWord && second || last.hasMinutes)) {
    const later = time => time.time.replace(/^\d+/, hour => isMidnight ? 24 : Number(hour) + 12), both = second && isLate && Number(first.hour) < Number(second.hour);
    return { length: end + (half[0] ?? half[1]).length, start: !second || both ? later(first) : first.time, last: second && later(second) };
  }
  if (!known && !clockWord && !(atWord && first.dotted) && !(pair && second)) return null;
  if (!known && isValue(rest.slice(end))) return null;
  if ((first.hours || !isNamed(first) && second?.hours) && !first.named && !second?.named && !clockWord && !atWord && !fromWord && (/^\s(?:de\s|d['’])/.test(rest.slice(end)) || !inLanguage && first.hour < 13 && !/^0\d/.test(first.hour))) return null;
  return { length: end, start: first.time, last: second?.time };
}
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
// The length in minutes of a range from `start`, in seconds of the day, to a time such as "3:30" or "3:30:15". Without AM or PM it ends at the next
// such time after the start: "2:00 PM – 3:30" and "9:00 – 5:00" are 90 minutes and 8 hours, "22:00 – 06:00" 8 hours.
// "00:00 – 24:00" is the whole day and "00:00 – 12:00" half of it. `shift` is how many minutes the clocks at the end are ahead.
// 10:00:30 – 10:00:45 are a quarter of a minute, and 10:00:30 – 10:00 has no length.
function rangeLength(start, last, half, lastHalf, shift = 0) {
  const [hours, minutes = 0, seconds] = last.split(':').map(Number), open = !lastHalf && hours > 0 && hours <= 12 && (half || start < 780 * 60);
  const until = ((lastHalf && hours <= 12 ? hours % 12 + (lastHalf === 'p' ? 12 : 0) : hours) * 60 + minutes) * 60 + (seconds ?? 0), day = (open ? 720 : 1440) * 60, from = (start + (shift + 2880) * 60) % 86400;
  if (until === (seconds === undefined ? from - from % 60 : from)) return null;
  // Rounded up by less than a millisecond, because 7 / 60 * 60000 is a little less than 7000 and a date drops what is behind the point.
  return Math.ceil((((until - from) % day + day) % day || day) / 60 * 2 ** 20) / 2 ** 20;
}
const secondsOf = ([hour, minute = 0, second = 0]) => (hour * 60 + minute) * 60 + second;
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
function readTime(all, end, written, inLanguage) {
  const behind = pattern => pattern.exec(all.slice(end, end + 40));
  const next = pattern => { const match = behind(pattern); end += match?.[0].length ?? 0; return match; };
  const local = written ? null : readLocalTime(all.slice(end, end + 80), inLanguage);
  end += local?.length ?? 0;
  const time = local?.start ?? (written || next(timeBehind))?.[1];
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
  if (local) {
    if (local.last) minutes = rangeLength(secondsOf([hour, minute, second]), local.last);
    zone = readZone(null, true);
  } else if (!zone) {
    half = readHalf();
    hour = inHalf(hour, half);
    zone = readZone(half);
    const last = zone || foreign ? null : next(rangeBehind)?.[1];
    if (last) {
      const lastHalf = readHalf(), lastHour = Number(last.split(':')[0]);
      // In "2:00 – 3:30 PM" both times are in the afternoon. "9:00 – 5:00 PM" begins in the other half of the day.
      if (lastHalf && !half && hour >= 1 && hour <= 12 && lastHour >= 1 && lastHour <= 12) {
        hour = inHalf(hour, lastHalf);
        if (secondsOf([hour, minute, second]) > secondsOf([inHalf(lastHour, lastHalf), ...last.split(':').slice(1).map(Number)])) hour = (hour + 12) % 24;
      }
      minutes = rangeLength(secondsOf([hour, minute, second]), last, half, lastHalf);
      zone = readZone(half || lastHalf, true);
    }
  }
  const withOffset = zone => /^(?:UTC|GMT)$/i.test(zone) && next(offsetBehind)?.[0].trim().replace(/[\u2212\u2013]/, '-') || zone;
  zone = withOffset(zone);
  let endless = false;
  // "10:30 UTC - 11:30 UTC" and "10:30 UTC - 11:30 PST": a zone stands behind both times.
  const last = minutes === null && !local && !twofold && (zone || foreign) && behind(rangeBehind);
  if (last) {
    const known = [zone, foreign], back = end;
    end += last[0].length;
    foreign = false;
    const lastHalf = readHalf(), before = end, own = withOffset(readZone(lastHalf, true));
    if (own ? zone : !foreign || known[1] && all.slice(0, back).endsWith(all.slice(before, end).trim())) minutes = rangeLength(secondsOf([hour, minute, second]), last[1], half, lastHalf, own ? offsetMinutes(own) - offsetMinutes(zone) : 0);
    else endless = true;
    [zone, foreign] = known;
  }
  return { end, clock: [hour, minute, second], minutes, zone, foreign, twofold, endless };
}

// Reads the dates that findDates() finds, with the time behind them. Each is { index, text, day: '2026-01-31',
// time: '14:30:00' or null, minutes: the length of a time range or null, with its seconds as a fraction, instant }. A date with a time and a zone, such as 2026-01-05T14:30:00Z, has its moment as a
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
    } else if (/^\d{4}/.test(date)) [year, month, day] = date.match(/\d+/g).map(Number);
    else if (/^[\d.\s]+$/.test(date)) [day, month, year] = date.match(/\d+/g).map(Number);
    else {
      month = monthOf(date);
      year = Number(date.match(/\d{4}$/)[0]);
      day = Number(date.slice(0, -4).match(/\d+/)[0]);
    }
    // findDates() takes the time and the zone along only where they are written the ISO way.
    const written = /^\d{4}-/.test(date) ? /^[T ](\d\d:\d\d(?::\d\d)?)(?:[.,]\d+)?\s*(.*)$/.exec(date.slice(10)) : null;
    const { end, clock, minutes = null, zone, foreign, twofold, endless: isEndless } = readTime(all, index + date.length, written, /\p{L}/u.test(date) && !englishMonth.test(date));
    const text = all.slice(index, end).trimEnd(), [hour, minute, second] = clock || [0, 0, 0], offset = zone ? offsetMinutes(zone) : 0;
    const dayExists = year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= lastDay(year, month);
    // ISO 8601 writes the end of a day as 24:00, and a leap second as 23:59:60 of UTC. A calendar has the moment that follows.
    const isEnd = hour === 24 && !minute && !second, isLeap = second === 60 && hour < 24 && minute < 60 && (hour * 60 + minute - offset + 2880) % 1440 === 1439;
    if (!dayExists || !isEnd && !isLeap && (hour > 23 || minute > 59 || second > 59)) { skipped.push(text); continue; }
    const two = value => String(value).padStart(2, '0');
    const local = Date.parse(`${String(year).padStart(4, '0')}-${two(month)}-${two(day)}T00:00:00Z`) + ((hour * 60 + minute) * 60 + second) * 1000, plain = new Date(local).toISOString();
    const entry = { index, text, day: plain.slice(0, 10), time: clock && plain.slice(11, 19), minutes, instant: zone ? new Date(local - offset * 60000) : null };
    if (!/^\d/.test(plain) || zone && !/^\d/.test(entry.instant.toISOString())) { skipped.push(text); continue; }
    if (foreign) unzoned ??= text;
    if (twofold) shifted ??= text;
    if (isEndless) endless ??= text;
    dates.push(entry);
  }
  const unclear = dayLeads === monthLeads ? found.find(({ short }) => short && short[0] <= 12 && short[1] <= 12 && short[0] !== short[1])?.text : undefined;
  return { dates, skipped, unclear, unzoned, shifted, endless };
}
