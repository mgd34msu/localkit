// Finds mail addresses and web links in plain text and in Markdown. Used through extract.js.
// Each finder returns [{ index, text }] in order. They run in one pass, so a log of several MB stays fast. No page access.
import { IPV4_ONLY } from './extract-values.js';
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
