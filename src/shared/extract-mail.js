// Finds mail addresses and web links in plain text and in Markdown. Used through extract.js.
// Each finder returns [{ index, text }] in order. They run in one pass, so a log of several MB stays fast. No page access.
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
// "CORP\u1234567" is an account with a number, and \u003c a sign. Signs with a digit and a letter in their number count everywhere, others where
// \n would be a line break. A letter such as \u5173 needs another sign beside it, unless it is one of a European alphabet.
const sureSign = /^(?:u(?=.*\d)(?=.*[a-f])|x(?:0[ad]|2[cf]|3[a-f]|5[b-e]|7[b-e]|a0))/i;
function isMailSign(text, { 0: written, 1: more, index }, sign, quoted) {
  const digits = written.slice(1 + more.length), end = index + written.length;
  if (digits === '/') return false;
  if (sureSign.test(digits)) return true;
  if (/[\p{L}\p{N}]/u.test(sign) && !/^u0[0-5]/i.test(digits) && !/\\(?:u[\da-f]{4}|x[\da-f]{2})$/i.test(text.slice(Math.max(0, index - 6), index)) && !/^\\+[ux][\da-f]{2}/i.test(text.slice(end, end + 12))) return false;
  return writtenBreak(text, index + 1 + more.length, quoted);
}
// Signs of a web address that end a name: control characters, space, brackets, quotation marks and the like, as in %3Cbob@x.com%3E. %2B and %27 belong to one.
const webSign = /^.*%(?:25)*(?:0[09ad]|2[0289cf]|3[a-f]|5[bcd]|60|7[bcd]|c2%a0)(?=[\p{L}\p{N}_+])/isu;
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
function addressDomain(domain) {
  let end = domain.length, ending, known = false;
  for (;; end -= ending.length) {
    if (end < 16 && IPV4_ONLY.test(domain.slice(0, end))) return domain.slice(0, end);
    const dot = domain.lastIndexOf('.', end - 1);
    if (dot < 0) { end = 0; break; }
    ending = domain.slice(dot, end);
    if (/^\.\d/.test(ending) || fileEnding.test(ending)) continue;
    // These could also be names in a private network, so a common ending has to stand in front of them.
    if (!moreEndings.test(ending)) break;
    known = true;
  }
  // "logo@2x.dark.png" is a picture, "bob@2x.com.csv" is none.
  if (end && end < domain.length && (noDomainEnding.test(ending) || (known || /^\d+(?:\.\d+)?x\./i.test(domain)) && !completeDomain.test(ending))) end = 0;
  if (end) return domain.slice(0, end);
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
  const quoted = (at) => (quotes ??= quoteReader(source))(at);
  const { plain: text, at } = /@|\\[ux](?:00)?40/i.test(source) ? readSigns(source, (match, sign) => isMailSign(source, match, sign, quoted)) : { plain: '' };
  for (const match of text.matchAll(mail)) {
    let local = match[1].slice(Math.max(0, match[1].length - (match.index - last)));
    // "see...bob@x.com" starts after the dots. Two dots belong to the address: some phone companies gave out such names.
    // The "n" in front of an address may belong to a line break written as \n.
    if (writtenBreak(source, at(match.index - local.length), quoted)) local = local.replace(/^[nrt](?=[\p{L}\p{N}])/u, '');
    local = local.replace(webSign, '').replace(touchingBefore, '').replace(/^.*\.{3,}/s, '').replace(/^[^\p{L}\p{N}_+]+/u, '');
    if (touchingHandle.test(local) && isHandle(text, match.index)) { last = match.index + 1; continue; }
    let domain = match[2].replace(touchingAfter, '');
    if (/[@_%+'’&]/.test(text[match.index + 1 + domain.length] ?? '')) domain = withoutNextName(text, match.index + 1 + domain.length, domain);
    while (/-$/.test(domain)) domain = domain.slice(0, -1);
    last = match.index + 1 + domain.length;
    domain = domain.includes('.') ? addressDomain(domain) : '';
    if (!local || !domain) continue;
    const index = at(match.index - local.length);
    found.push({ index, text: source.slice(index, at(match.index + 1 + domain.length)) });
  }
  return found;
}

// ---- Web links ----

const link = /https?:\/\/(?:(?!\]\(|[,;|]https?:\/\/)[^\s\x00-\x1f\x7f<>"'`\\“”„«»\u3001\u3002\u3008-\u3011\uff01\uff08\uff09\uff0c\uff1a\uff1b\uff1f]|'(?=[\p{L}\p{N}]))+/giu;
const partner = { ')': '(', ']': '[', '}': '{' };
// How many of the stars behind a link end bold or slanted text that begins in front of it, as in "**see https://a.com/x**". "*.txt" and "a/*" begin none.
function closingStars(before, count) {
  const open = [];
  const close = (count) => { let sum = 0; while (open.length && open.at(-1) <= count - sum) sum += open.pop(); return sum; };
  for (const { 0: stars, index } of before.matchAll(/\*+/g)) {
    const left = before[index - 1] ?? ' ', right = before[index + stars.length] ?? 'h';
    if (/[\s([{"'“‘>_~|:,;.!?—–-]/.test(left) && !/[\s./,;:)\]}]/.test(right)) open.push(stars.length);
    else if (/\S/.test(left)) close(stars.length);
  }
  return close(count);
}
// The text of a link is its address with the signs themselves, "&" for \u0026 and "/" for \/. end is where it ends in the source.
export function findLinks(source) {
  const { plain: text, at } = /http/i.test(source) ? readSigns(source, () => true) : { plain: '' };
  const found = [];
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
        // https://example.com/* is a pattern for addresses. Only the stars of bold or slanted text are none of its own.
        stars ??= closingStars(text.slice(Math.max(0, index - 1000), index).replace(/^[^]*\n/, ''), /\**$/.exec(url.slice(Math.max(0, end - 9), end))[0].length);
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

// The text and address of every Markdown link, with nested brackets, <addresses> and titles. Images are left out.
export function markdownLinks(source) {
  const links = [], images = [], open = [], closing = bracketReader(source);
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '\\') { i++; continue; }
    if (char === '[') { open.push(i); continue; }
    if (char !== ']' || !open.length) continue;
    const start = open.pop();
    if (source[i + 1] !== '(') continue;
    const target = linkTarget(source, i + 2, closing);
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
// Gives for an opening bracket the one that closes it, or the next closing one if none does. Each paragraph is read once.
function bracketReader(source) {
  let read = 0, ends = new Map();
  return (from) => {
    if (from >= read) {
      const open = [], closed = [];
      ends = new Map();
      for (read = from; read < source.length; read++) {
        const char = source[read];
        if (char === '\\') read++;
        else if (char === '\n' && /^\n\s*\n/.test(source.slice(read, read + 40))) break;
        else if (char === '(') open.push(read);
        else if (char === ')') { closed.push(read); if (open.length) ends.set(open.pop(), read); }
      }
      for (let i = closed.length - 1; open.length;) {
        const at = open.pop();
        while (closed[i - 1] > at) i--;
        if (closed[i] > at) ends.set(at, closed[i]);
      }
    }
    return ends.get(from) ?? -1;
  };
}
// "<address>" with its title. Brackets between < and > belong to the address.
const pointedTarget = /\s*<([^<>\n]*)>(?:\s+(?:"[^"]*"|'[^']*'))?[^)]{0,300}\)/y, firstWord = /\s*\S*/y;
function linkTarget(source, from, closing) {
  pointedTarget.lastIndex = from;
  const pointed = pointedTarget.exec(source);
  if (pointed) return { url: pointed[1], end: pointedTarget.lastIndex - 1 };
  const end = closing(from - 1);
  if (end < 0) return null;
  // An address may have any length, such as that of a picture in the text. When far more than a title follows it, the bracket is that of another text.
  const inside = source.slice(from, end);
  firstWord.lastIndex = 0;
  const address = firstWord.exec(inside)[0].length, isLong = inside.length > address + 4000;
  const url = (isLong ? inside.slice(0, address) : inside).trim().replace(/\s+(?:"[^"]*"|'[^']*'|\([^()]*\))$/, '').replace(/\\([()\\])/g, '$1');
  return url ? { url, end: isLong ? from + address : end } : null;
}
