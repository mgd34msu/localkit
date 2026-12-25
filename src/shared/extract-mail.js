// Finds mail addresses and web links in plain text and in Markdown. Used through extract.js.
// Each finder returns [{ index, text }] in order, markdownLinks() [{ label, url }]. text is the piece of the source, except in findLinks(), and address the
// mail address with \u00fc read as ü. They run in one pass, so a log of several MB stays fast. No page access.
import { Marked } from 'marked';
import { IPV4_ONLY } from './extract-values.js';
import { UNSPACED } from './words.js';

// ---- Written signs ----

// JSON and program code write signs as \u003c, \u00fc or \x3c, and "/" as \/. A text inside another one has more backslashes in front.
// Gives the text with the signs themselves, and a function from its positions to those in the text as it is written.
const writtenSign = /\\(?<!\\\\)(\\*)(?:u([\da-f]{4})|x([\da-f]{2})|\/)/gi;
function readSigns(text, isSign) {
  const pieces = [], places = [], shifts = [];
  let last = 0, shift = 0;
  for (const match of text.matchAll(writtenSign)) {
    const sign = String.fromCharCode(parseInt(match[2] ?? match[3] ?? '2f', 16));
    if (!isSign(match, sign)) continue;
    pieces.push(text.slice(last, match.index), sign);
    last = match.index + match[0].length;
    shift += match[0].length - 1;
    places.push(last - shift);
    shifts.push(shift);
  }
  if (!last) return { plain: text, at: position => position };
  const at = position => {
    let low = 0, high = places.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (places[middle] <= position) low = middle + 1; else high = middle;
    }
    return position + (low ? shifts[low - 1] : 0);
  };
  return { plain: pieces.join('') + text.slice(last), at };
}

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
// Tells where the strings begin that a position lies in: { double, single }, each the place of its quotation mark or -1. double is also a string of a
// program in single marks with a letter in front, single also one in backticks.
// A mark behind a letter or number is an inch sign or an apostrophe unless a string is open or the letters are those that
// programs write in front of one, as in f"..." and b'...', and an apostrophe in front of
// a letter closes none. The text is read once, however many positions are asked for.
const stringPrefix = /(?<![\p{L}\p{N}_])(?:[bfru]{1,2}|L|u8)$/iu;
function quoteReader(text) {
  const changes = [0], states = [{ double: -1, single: -1 }];
  let double = -1, single = '', from = -1, coded = false;
  for (const { 0: mark, index } of text.matchAll(/\\.|["'`\n]/g)) {
    if (mark.length > 1) continue;
    const prefixed = /[\p{L}8]/u.test(text[index - 1] ?? '') && stringPrefix.test(text.slice(Math.max(0, index - 4), index)) && !/^'s\b/.test(text.slice(index, index + 3));
    const opens = prefixed || !/[\p{L}\p{N}]/u.test(text[index - 1] ?? '');
    if (mark === '\n') { double = -1; single = ''; }
    else if (mark === '"') { if (double >= 0) double = -1; else if (opens) double = index; }
    else if (!single) { if (opens) { single = mark; coded = prefixed; from = index; } }
    else if (mark === single && !/\p{L}/u.test(text[index + 1] ?? '')) single = '';
    changes.push(index + 1);
    states.push({ double: double >= 0 ? double : single && coded ? from : -1, single: single ? from : -1 });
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
// Whether the string that begins here is one of a program or of JSON, by what stands in front of it: a call, a list, a value or a letter such as f.
// In user="CORP\nina@corp.com", as log files write it, the name in front says that it is an account.
const accountKey = /\b(?:user(?:[-_ ]?name)?s?|login|account|owner|upn)[ \t]*[:=]$/i;
const beforeDouble = /(?:[([{=+?|&]|=>|<<|["'\]]\s*:|(?:^|[\n{,])[ \t-]*[\w.-]+:|[([{][^()[\]{}]*,|\$\w+\s*\.|#[ \t]*define[ \t]+\w+|\b(?:echo|printf?|puts|return|throw|yield))$/;
const beforeSingle = /(?:[\w$]\((?:[^()\n]*,)?|[{,]\s*[\w$]+:|\b(?:print|return|yield))$/;
// @"..." is a string with escapes in Objective-C. In C# it is one without them, so that a backslash stands for itself in it.
const objectiveC = /\b(?:NS|UI)[A-Z]|@[[{]|\[[\w.]+ \w+[^"\n]*:$/;
// Where the string begins whose last quotation mark stands at this position, or -1
function stringStart(text, end) {
  for (let at = end - 1; at >= 0 && text[at] !== '\n'; at--) {
    if (text[at] !== text[end]) continue;
    let slashes = 0;
    while (text[at - slashes - 1] === '\\') slashes++;
    if (!(slashes % 2)) return at;
  }
  return -1;
}
function isCodeString(text, from, known) {
  const passed = [];
  let result = false;
  for (let at = from; at >= 0;) {
    if (known.has(at)) { result = known.get(at); break; }
    passed.push(at);
    let before = text.slice(Math.max(0, at - 200), at);
    if (stringPrefix.test(before)) { result = true; break; }
    const [signs] = /[$@]*$/.exec(before);
    before = before.slice(0, before.length - signs.length);
    if (signs.includes('@') && (signs.length > 1 || !objectiveC.test(before))) break;
    before = before.trimEnd();
    if ((text[at] === "'" ? beforeSingle : beforeDouble).test(before)) { result = !accountKey.test(before); break; }
    // "a" "b", also over several lines, or joined with a full stop: the string goes on from the one in front of it.
    before = before.replace(/(?<=["'])\s*\.{1,2}$/, '');
    if (!/["']$/.test(before)) break;
    let end = at - signs.length - 1;
    while (!/["']/.test(text[end])) end--;
    at = stringStart(text, end);
  }
  for (const at of passed) known.set(at, result);
  return result;
}
// Other written line breaks, quotation marks or doubled backslashes. Line breaks stand behind a sign or a mail address, or in front of a capital, a space or the end. The
// first letter of a folder does not.
const otherBreak = /(?:@[\p{L}\p{N}.-]+|[^\p{L}\p{N}_$:\\-])\\[nrt]|\\[nrt](?=["'`\s\\]|\p{Lu})|[^\\"'`(<=\s]\\\\|\\"/u;
// Whether a backslash in front of this position begins an escape such as \n, and not a name as in "DOMAIN\robert@corp.com". It does where the same text has
// other escapes, or is a string of a program or of JSON. Otherwise the letter belongs to the name of an account or of a file.
function writtenBreak(text, at, quoted) {
  let slashes = 0;
  while (text[at - slashes - 1] === '\\') slashes++;
  if (!(slashes % 2)) return false;
  const start = at - slashes, { double, single } = quoted(start), inside = Math.max(double, single);
  const before = text.slice(Math.max(0, start - 500, inside + 1), start);
  const isEscape = () => isCodeString(text, double, quoted.known) || isCodeString(text, single, quoted.known)
    || otherBreak.test(before) || otherBreak.test(text.slice(at + 1, at + 200).split(inside < 0 ? '\n' : text[inside], 1)[0]);
  // In "DRIVE C:\nbob@x.com", a line may end behind the name of the drive. "C:\nbob@x.com" is the path of a file.
  if (rootedPath.test(before + '\\')) return inside >= 0 && /.[A-Za-z]:$/.test(before) && isEscape();
  if (domainPath.test(before + '\\')) return isEscape();
  if (!/[\p{L}\p{N}_$.-]$/u.test(before) || /@[\p{L}\p{N}.-]+$/u.test(before) || /\\(?:[nrt]|u[\da-f]{4})[^\\\s@]{0,40}$/i.test(before) || isEscape()) return true;
  // Within quotation marks in a sentence, "CORP\nina" and "Domain\robert" are accounts, and "Sent to\nbob" is none.
  if (inside < 0 || /(?<![^\s"'(<=,;])(?=[\p{N}_-]*\p{Lu})[\p{Lu}\p{N}_-]{2,}$/u.test(before)) return false;
  return /\s/.test(before) || double > single && isWholeLine(text, inside);
}
// "Hi\nbob@x.com" with nothing else on its line is a string of JSON.
const isWholeLine = (text, from) => /(?:^|\n)[ \t]*$/.test(text.slice(Math.max(0, from - 40), from)) && /^"(?:[^"\\\n]|\\.){0,2000}"[ \t]*(?:\r?\n|$)/.test(text.slice(from, from + 2010));
// "CORP\u1234567" and "CORP\ub1234" are accounts, and \u003c is a sign. Those in knownSign, which stand beside words and in names, count everywhere, others
// where \n would be a line break. A letter such as \u5173 needs another sign beside it, unless it is one of a European alphabet.
const knownSign = /^(?:u(?:00(?=.?[a-f])(?:0[ad]|[2-7a-f][\da-f])|20[0-6][a-f]|30[01][a-f]|feff|ff[0-6][a-f])|x(?:0[ad]|2[cf]|3[a-f]|5[b-e]|7[b-e]|a0))$/i;
// The name of a domain or a folder in front of a backslash, in JSON also with two of them
const accountPlace = /(?:(?<![^\s"'(<=,;\\])(?=[\p{N}_-]*\p{Lu})[\p{Lu}\p{N}_-]{2,}|(?<![\p{L}\p{N}])[A-Za-z]:(?:\\+[^\\\n"<>|,;:]+)*|(?<![^\s"'(<=])\\\\[\p{L}\p{N}_.$-]+(?:\\+[^\\\n"<>|,;:]+)*)$/u;
function isMailSign(text, { 0: written, 1: more, index }, sign, quoted) {
  const digits = written.slice(1 + more.length), end = index + written.length, next = text[end] ?? '';
  if (digits === '/') return false;
  const isBreak = () => writtenBreak(text, index + 1 + more.length, quoted), behindPlace = () => accountPlace.test(text.slice(Math.max(0, index - 200), index));
  if (knownSign.test(digits)) return /^u/i.test(digits) || !behindPlace() || next !== '@' && (/^x3[ce]/i.test(digits) && !/\d/.test(next) || isBreak());
  const beside = /\\(?:u[\da-f]{4}|x[\da-f]{2})$/i.test(text.slice(Math.max(0, index - 6), index)) || /^\\+[ux][\da-f]{2}/i.test(text.slice(end, end + 12));
  if (/^u(?=.*\d)(?=.*[a-f])/i.test(digits)) {
    if (/^u0[1-5]/i.test(digits)) return !behindPlace() || isBreak();
    if (beside) return true;
    const before = text.slice(Math.max(0, index - 80), index);
    if (/@[\p{L}\p{N}.-]*$/u.test(before)) return true;
    // ub1234, uc01234 and u7a123 are usual names of accounts.
    if (/\p{C}/u.test(sign) || /\d/.test(next) || behindPlace()) return false;
    return /[\p{L}\p{N}_$.:%}-]$/u.test(before) ? isBreak() : true;
  }
  return (!/[\p{L}\p{N}]/u.test(sign) || /^u0[0-5]/i.test(digits) || beside) && isBreak();
}
// Signs written as %XX, as in %3Cbob@x.com%3E, also %253C. Gives the name with the signs themselves, and where each character stands in the name as it is
// written. "user%10.0.0.1" and "%dean" hold none: a byte that is no UTF-8 counts only at the start and with a digit or a capital letter.
const webSign = /%((?:25)*)([\da-f]{2})/gi;
function readWebSigns(name) {
  const places = [];
  let plain = '', last = 0;
  const copy = (to) => { for (; last < to; last++) { places.push(last); plain += name[last]; } };
  for (const { 0: { length }, 1: nested, 2: hex, index } of name.matchAll(webSign)) {
    if (index < last) continue;
    const first = parseInt(hex, 16), count = first < 0x80 ? 0 : first < 0xe0 ? 1 : first < 0xf0 ? 2 : 3;
    let sign = String.fromCharCode(first), size = length;
    if (first < 0x20 && !'\0\t\n\r'.includes(sign)) continue;
    if (count) {
      size += count * length;
      try { sign = decodeURIComponent(name.slice(index, index + size).replaceAll(`%${nested}`, '%')); } catch {
        size = length;
        if (index && last !== index || !/[\dA-F]/.test(hex)) { if (!nested) continue; sign = '%'; size = 3; }
      }
      if ([...sign].length > 1) continue;
    }
    copy(index);
    for (let i = 0; i < sign.length; i++) places.push(index);
    plain += sign;
    last = index + size;
  }
  copy(name.length);
  return { plain, places };
}
// Of these signs, spaces, brackets, quotation marks and the like end a name in front of them. %40, %26 and %27 do not, but no name begins with one.
const webBreak = /^.*(?:[\0\t\n\r "(),/:;<=>?[\\\]`{|}]|(?![\p{L}\p{M}\p{N}’])[^\0-\x7f])(?=[^\p{L}\p{N}_+.]{0,8}[\p{L}\p{N}_+])/su;
// The name of an address without what stands in front of it. "see...bob@x.com" starts after the dots. Two dots belong to the address: some phone
// companies gave out such names.
function withoutTextBefore(name) {
  const { plain, places } = name.includes('%') ? readWebSigns(name) : { plain: name };
  const rest = plain.replace(webBreak, '').replace(touchingBefore, '').replace(/^.*\.{3,}/s, '').replace(/^[^\p{L}\p{N}_+]+/u, '');
  return rest && places ? name.slice(places[plain.length - rest.length]) : rest;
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
  if (!next || !addressDomain(next) || IPV4_ONLY.test(addressDomain(next))) return domain;
  const parts = clearName.exec(domain) ?? (completeDomain.test(domain) ? null : domainBeforeName.exec(domain));
  return parts ? parts[1] ?? parts[2] ?? parts[3] : domain;
}
// The domain without what follows it in the name of a file or in a text, as in bob@example.com.csv, bob@example.com.2024-01-05.zip and the
// footnote ann@example.org.2. What is left has to end like a domain: logo@2x.png, react@18.2.0 and brief@final.v2.pdf have none, and give ''.
const moreEndings = /^\.(?:zip|xml|eml|msg|mbox|pst|ost|vcf|ics|log|bak|old|orig|tmp|tar|t?gz|bz2|xz|7z|rar|gpg|pgp|asc|key|pem|crt|cer|p12|pfx|ya?ml|toml|conf|cfg|ini|sql|sqlite|od[tsp]|rtf|tsv|epub|jsonl|ndjson|parquet)$/i;
const noDomainEnding = /^\.(?:.|v\d+|min|slim|bundle|chunk|module|config|spec|final|draft|copy|backup|orig|alpha|beta|rc|canary|nightly|snapshot)$/iu;
// "bob@example.com_my.notes.csv" and "bob@example.com-backup": no domain has "com_", and no ending "com-".
const behindSite = /^(.*?\.(?:(?:com|org|net|edu|gov|info|biz)(?:\.[a-z]{2})?|(?:co|ac)\.[a-z]{2}))(?:_.*|-[^.]*)$/i;
function addressDomain(domain) {
  let end = domain.length, ending, known = false;
  for (;; end -= ending.length) {
    if (end < 16 && IPV4_ONLY.test(domain.slice(0, end))) return domain.slice(0, end);
    const dot = domain.lastIndexOf('.', end - 1);
    if (dot < 0) { end = 0; break; }
    ending = domain.slice(dot, end);
    // "com_2024-01-05" and "com-backup" in front of the ending of a file. No ending of a domain has such a sign, except xn--.
    const [cut] = (end < domain.length && /^\.(?!xn--)(?:[^_-]+(?=_)|[^\d_-][^_-]*(?=-))|^\.xn--[^_-]+(?=[_-])/i.exec(ending)) || [];
    if (cut) { end = dot + cut.length; ending = ''; continue; }
    if (/^\.\d/.test(ending) || fileEnding.test(ending)) continue;
    // These could also be names in a private network, so a common ending has to stand in front of them.
    if (!moreEndings.test(ending)) break;
    known = true;
  }
  // "logo@2x.dark.png" is a picture, "bob@2x.com.csv" is none.
  if (end && end < domain.length && (noDomainEnding.test(ending) || (known || /^\d+(?:\.\d+)?x\./i.test(domain)) && !completeDomain.test(ending))) end = 0;
  if (end) return domain.slice(0, end).replace(behindSite, '$1');
  const last = domain.slice(domain.lastIndexOf('.'));
  return fileEnding.test(last) || /^\.\d+$/.test(last) ? '' : domain;
}
// "关注@bob.smith@example.com": the text touches the first @ of a handle, whose name may have a full stop. "张三@mail.example.com@gateway" is a login.
const touchingHandle = new RegExp(`[${UNSPACED}]$`, 'u'), handle = /@([\w.%+-]{1,64})@/y;
const siteName = /\.(?:com|org|net|edu|gov|info|biz)(?:\.[a-z]{2})?$/i;
function isHandle(text, at) {
  handle.lastIndex = at;
  const [whole, name] = handle.exec(text) ?? [];
  if (!whole || siteName.test(name) || /\..*\./.test(name) && completeDomain.test(name)) return false;
  domainAt.lastIndex = at + whole.length;
  return addressDomain(domainAt.exec(text)?.[0] ?? '').includes('.');
}
export function findEmails(source) {
  const found = [];
  let last = 0, quotes;
  // known: what isCodeString() has found, by the place of the quotation mark
  const quoted = Object.assign((at) => (quotes ??= quoteReader(source))(at), { known: new Map() });
  const { plain: text, at } = /@|\\[ux](?:00)?40/i.test(source) ? readSigns(source, (match, sign) => isMailSign(source, match, sign, quoted)) : { plain: '' };
  for (const match of text.matchAll(mail)) {
    let local = match[1].slice(Math.max(0, match[1].length - (match.index - last)));
    // The "n" in front of an address may belong to a line break written as \n.
    if (writtenBreak(source, at(match.index - local.length), quoted)) local = local.replace(/^[nrt](?=[\p{L}\p{N}])/u, '');
    local = withoutTextBefore(local);
    if (touchingHandle.test(local) && isHandle(text, match.index)) { last = match.index + 1; continue; }
    let domain = match[2].replace(touchingAfter, '');
    if (/[@_%+'’&]/.test(text[match.index + 1 + domain.length] ?? '')) domain = withoutNextName(text, match.index + 1 + domain.length, domain);
    while (/-$/.test(domain)) domain = domain.slice(0, -1);
    last = match.index + 1 + domain.length;
    domain = domain.includes('.') ? addressDomain(domain) : '';
    if (!local || !domain) continue;
    const from = match.index - local.length, to = match.index + 1 + domain.length;
    found.push({ index: at(from), text: source.slice(at(from), at(to)), address: text.slice(from, to) });
  }
  return found;
}

// ---- Web links ----

const link = /https?:\/\/(?:(?!\]\(|[,;|]https?:\/\/)[^\s\x00-\x1f\x7f<>"'`\\“”„«»\u3001\u3002\u3008-\u3011\uff01\uff08\uff09\uff0c\uff1a\uff1b\uff1f]|'(?=[\p{L}\p{N}]))+/giu;
const partner = { ')': '(', ']': '[', '}': '{' };
// Tells how many of the stars behind the link at a position end bold or slanted text that begins in front of it, as in "**see https://a.com/x**", at most 1000
// characters before and in the same paragraph. Stars begin such text in front of a letter and end it behind one, by the rules of Markdown, but "*.txt" and
// "a/*" begin none, and stars inside of a link are its own. In https://a.com/* the star behind the slash is one of the address, unless the text begins right at
// the link or in the same line behind a space. The text is read once, so the positions have to come in order.
const starsOrLink = /https?:\/\/[^\s*]*(?:\*+(?=\.?[\w/?&=#%-])[^\s*]+)*|\*+|\n(?:[^\S\n]*\n)?/gi, freeSign = /[\s\p{P}\p{S}]/u;
function starReader(text) {
  let open = [], from = 0, line = 0, linkEnd = -1;
  return (at, count, behindSlash) => {
    for (const { 0: part, index: offset } of text.slice(from, at).matchAll(starsOrLink)) {
      const index = from + offset, end = index + part.length;
      if (part[0] === '\n') { line = end; if (part.length > 1) open = []; continue; }
      if (part[0] !== '*') { linkEnd = end; continue; }
      const left = text[index - 1] ?? ' ', right = text[end] ?? ' ', free = freeSign.test(left);
      let size = part.length;
      if (/\S/.test(left) && (!free || freeSign.test(right))) while (open.length && open.at(-1).size <= size) size -= open.pop().size;
      if (size && index !== linkEnd && !/[\s./,;:)\]}]/.test(right) && (!freeSign.test(right) || free && !/[/.]/.test(left))) open.push({ index, end, size, free });
    }
    from = at;
    let sum = 0;
    for (let i = open.length - 1; i >= 0; i--) {
      const { index, end, size, free } = open[i];
      if (index < at - 1000 || size > count - sum || behindSlash && count === 1 && end !== at && (index < line || !free)) break;
      sum += size;
    }
    return sum;
  };
}
// The text of a link is its address with the signs themselves, "&" for \u0026 and "/" for \/. end is where it ends in the source.
export function findLinks(source) {
  const { plain: text, at } = /http/i.test(source) ? readSigns(source, () => true) : { plain: '' };
  const found = [], closingStars = starReader(text);
  for (const { 0: raw, index } of text.matchAll(link)) {
    let url = text[index - 1] === "'" ? raw.split("'", 1)[0] : raw;
    const open = { '(': 0, '[': 0, '{': 0, ')': 0, ']': 0, '}': 0 };
    for (const char of url) if (char in open) open[char]++;
    let end = url.length, stars;
    for (; end; end--) {
      const char = url[end - 1];
      if (char in partner) {
        if (open[char] <= open[partner[char]]) break;
        open[char]--;
      } else if (char === '*') {
        // https://example.com/* is a pattern for addresses. Only the stars of bold or slanted text are none of its own, and a link behind a
        // quotation mark, as in JSON, has none of these.
        if (stars === undefined) {
          const [row] = /\**$/.exec(url.slice(Math.max(0, end - 9), end));
          stars = /["'`]/.test(text[index - 1] ?? '') ? 0 : closingStars(index, row.length, url[end - row.length - 1] === '/');
        }
        if (!stars--) break;
      } else if (!'.,;:!?’…|'.includes(char)) break;
    }
    url = url.slice(0, end);
    const start = at(index), stop = at(index + end);
    // /https:\/\/example\.com/ is a search pattern of a program.
    if (/^https?:\/\/[^/]/i.test(url) && !(/^\\[.sdwb?+*()[\]{}|$^-]/i.test(source.slice(stop, stop + 2)) && /^https?:\\\//i.test(source.slice(start, start + 8)))) found.push({ index: start, text: url, end: stop });
  }
  return found;
}

// The text and address of every link that Markdown Preview shows, read by the same package: [text](address), [text][name], <address>, addresses in the
// text and <a href>. Nothing from code. Images are left out, and one inside a link stands for its description. In order, as [{ label, url }].
export function markdownLinks(source) {
  const links = [];
  let anchor = null;
  const add = (label, url) => { const target = withSigns(url).trim(); if (target) links.push({ label: withSigns(label).replace(/\s+/g, ' ').trim(), url: target }); };
  const readHtml = html => {
    for (const { 0: part, 1: ending, 2: name, 3: attributes } of html.matchAll(htmlPart)) {
      const tag = name?.toLowerCase();
      if (tag === 'a') {
        if (anchor?.url) add(anchor.label, anchor.url);
        anchor = ending ? null : { label: '', url: attribute(attributes, 'href') };
      } else if (anchor) anchor.label += tag === 'img' ? attribute(attributes, 'alt') : /^<[a-z/!]/i.test(part) ? ' ' : part;
    }
  };
  const visit = tokens => {
    for (const token of tokens) {
      if (token.type === 'link') {
        let label = token.text;
        for (const image of imagesIn(token.tokens ?? [])) label = label.replace(image.raw, () => image.text);
        add(label, token.href);
      } else if (token.type === 'html') readHtml(token.raw);
      else if (anchor && !token.tokens && token.type !== 'table') anchor.label += token.type === 'image' || token.type === 'escape' ? token.text : token.raw;
      else for (const list of [token.tokens, token.items, ...token.type === 'table' ? [token.header, ...token.rows].map(row => row.flatMap(cell => cell.tokens)) : []]) if (list) visit(list);
    }
  };
  visit(new Marked().lexer(withoutSettings(source).replace(deepNesting, '$1')));
  if (anchor?.url) add(anchor.label, anchor.url);
  return links;
}
const imagesIn = tokens => tokens.flatMap(token => token.type === 'image' ? [token] : imagesIn(token.tokens ?? []));
// Settings between two lines of --- at the start are no part of the page.
const withoutSettings = source => source.replace(/^\uFEFF/, '').replace(/^---[ \t]*\r?\n(?=[\w"'#][^\n]*(?::|#))[^]*?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, '');
// The package calls itself for every list or quote inside another, so more than 100 on one line are left out. What they hold stays.
const deepNesting = /^((?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]))){100})(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))+/gm;
// Comments, scripts and styles as a whole, then tags, then text
const htmlPart = /<!--[^]*?(?:-->|$)|<(?:script|style|textarea|title)\b[^]*?(?:<\/(?:script|style|textarea|title)\s*>|$)|<(\/?)([a-z][a-z\d-]*)((?:[^<>"']|"[^"<]*"|'[^'<]*')*)>|[^<]+|</gi;
const attribute = (attributes, name) => { const [, ...values] = new RegExp(`(?:^|[\\s"'/])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attributes) ?? []; return values.find(value => value !== undefined) ?? ''; };
const NAMED_SIGNS = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const withSigns = text => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (whole, decimal, hex, name) => {
  if (name) return NAMED_SIGNS[name.toLowerCase()];
  const code = decimal ? Number(decimal) : parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});
