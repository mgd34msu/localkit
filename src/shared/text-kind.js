// Guesses what a pasted text is, and names tools for it. Works without a page.

const DATE = /^(?:(?<y>\d{4})([-/.])(?<m>\d{1,2})\2(?<d>\d{1,2})|(?<a>\d{1,2})([-/.])(?<b>\d{1,2})\6(?:\d{4}|(?<=\/)\d{2}))(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
function isDate(value) {
  const parts = value.match(DATE)?.groups;
  if (!parts) return false;
  const [month, day] = parts.y ? [Number(parts.m), Number(parts.d)] : [Math.min(parts.a, parts.b), Math.max(parts.a, parts.b)];
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}
// With a country code, an area code in brackets, a leading zero or three and more groups. 1200-300 stays a subtraction.
function isPhone(value) {
  const digits = value.replace(/\D/g, '').length;
  if (digits < 7 || digits > 15 || !/^\+?[\d\s().\/-]+$/.test(value) || /\s[-/]\s/.test(value)) return false;
  if (/^\+\d{1,3}(?:[\s.-]?\(?\d{1,5}\)?)(?:[\s.-]?\d{2,5}){0,5}$/.test(value)) return true;
  if (/^(?:\d{1,3}[\s.-])?\(0?\d{2,5}\)[\s.-]?\d{2,5}(?:[\s.-]?\d{2,5}){0,3}$/.test(value)) return true;
  if (digits >= 9 && /^(?:\d{1,5}(?:-\d{2,5}){2,5}|0\d{0,4}(?:[\s.-]\d{2,5}){2,5}|(?:1[\s.-])?\d{3}([\s.-])\d{3}\1\d{4})$/.test(value)) return true;
  return /^0\d{1,5}[\s./-]\d{3,}(?:[\s.-]\d{2,5})*$/.test(value) || /^\d{3}-0\d{3}$/.test(value);
}
// The lines that are not blank, one at a time, because a long text has millions of them.
function* linesOf(text) {
  for (let start = 0; start <= text.length;) {
    let end = start;
    while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++;
    const line = text.slice(start, end);
    if (line.trim()) yield line;
    start = end + 1;
  }
}
// True for more than one line, if `fits` holds for all of them.
function everyLine(lines, fits) {
  let count = 0;
  for (const line of lines) { if (!fits(line)) return false; count++; }
  return count > 1;
}
// The text without what stands in quotes. A mark without a partner, as in 5" pipe, is an ordinary character.
function outsideQuotes(value) {
  const parts = value.split('"');
  return parts.length < 3 ? value : parts.map((part, at) => at % 2 === 0 ? part : at === parts.length - 1 ? '"' + part : '""').join('');
}
// Every line has the same number of columns. Marks inside quotes do not count.
function isTable(value) {
  const text = outsideQuotes(value), first = linesOf(text).next().value;
  return ['\t', ',', ';'].some(mark => {
    const countIn = line => { let found = 0; for (let at = line.indexOf(mark); at >= 0; at = line.indexOf(mark, at + 1)) found++; return found; };
    const count = countIn(first);
    // 'Dear Sam,' is a greeting, not a heading with an empty second column.
    return count > 0 && !(mark !== '\t' && count === 1 && first.trimEnd().endsWith(mark)) && everyLine(linesOf(text), line => countIn(line) === count);
  });
}
// Lines such as NAME=value and comments.
function* settingsOf(text) { for (const line of linesOf(text)) if (!line.trimStart().startsWith('#')) yield line.trim(); }
const isSettings = text => everyLine(settingsOf(text), line => /^(?:export\s+)?[^\s=]+=(?:\S*|"[^"]*"|'[^']*')$/.test(line));

// Returns { label, ids } with the ids of matching tools, the best one first, or null for empty text.
export function textKind(text) {
  const value = String(text || '').trim();
  if (!value) return null;
  try { JSON.parse(value); if (/^[{[]/.test(value)) return { label: 'Looks like JSON', ids: ['json-formatter', 'json-minifier', 'json-to-xml', 'yaml-to-toml'] }; } catch { /* not JSON */ }
  if (/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(value)) return { label: 'Looks like a JWT', ids: ['jwt-decoder'] };
  // The longest email address has 254 characters. In a long text the pattern would try every dot with every other.
  const isShort = value.length < 1000;
  if (isShort && /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(value.replace(/\s/g, ''))) return { label: 'Looks like an IBAN', ids: ['iban-validator'] };
  if (value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return { label: 'Looks like an email address', ids: ['email-normalizer'] };
  if (/^https?:\/\/\S+$/.test(value)) return { label: 'Looks like a URL', ids: ['url-encoder', 'meta-tag-generator', 'safelink-decoder'] };
  if (isShort && isDate(value)) return { label: 'Looks like a date', ids: ['timestamp-converter', 'relative-time'] };
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(value)) return { label: 'Looks like an IP address', ids: ['ip-converter', 'subnet-calculator'] };
  if (/^(?:\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/.test(value)) return { label: 'Looks like a network', ids: ['subnet-calculator', 'cidr-splitter'] };
  if (isShort && isPhone(value)) return { label: 'Looks like a phone number', ids: ['phone-formatter', 'extract-phone-numbers'] };
  if (/^-?[\d\s.+\-*/()^%]+$/.test(value) && /\d/.test(value) && /[+\-*/^()]/.test(value)) return { label: 'Looks like a math expression', ids: ['scientific-calculator'] };
  if (/^<\?xml|^<!|^<html[\s>]|^<[a-zA-Z][\w-]*[\s>]/.test(value)) return { label: 'Looks like XML or HTML', ids: ['xml-to-json', 'html-formatter'] };
  if (isSettings(value)) return { label: 'Looks like key=value lines', ids: ['env-studio'] };
  if (isTable(value)) return { label: 'Looks like CSV', ids: ['csv-studio', 'csv-to-json'] };
  return { label: 'Plain text', ids: ['word-counter', 'text-analyzer', 'case-converter'] };
}
