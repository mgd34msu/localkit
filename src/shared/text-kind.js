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
// Every line has the same number of columns. Marks inside quotes do not count.
function isTable(value) {
  const lines = value.replace(/"(?:[^"]|"")*"/g, '""').split(/\r\n?|\n/).filter(line => line.trim());
  return lines.length > 1 && ['\t', ',', ';'].some(mark => {
    const counts = lines.map(line => line.split(mark).length - 1);
    // 'Dear Sam,' is a greeting, not a heading with an empty second column.
    return counts[0] > 0 && counts.every(count => count === counts[0]) && !(mark !== '\t' && counts[0] === 1 && lines[0].trimEnd().endsWith(mark));
  });
}

// Returns { label, ids } with the ids of matching tools, the best one first, or null for empty text.
export function textKind(text) {
  const value = String(text || '').trim();
  if (!value) return null;
  try { JSON.parse(value); if (/^[{[]/.test(value)) return { label: 'Looks like JSON', ids: ['json-formatter', 'json-minifier', 'json-to-xml', 'yaml-to-toml'] }; } catch { /* not JSON */ }
  if (/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(value)) return { label: 'Looks like a JWT', ids: ['jwt-decoder'] };
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(value.replace(/\s/g, ''))) return { label: 'Looks like an IBAN', ids: ['iban-validator'] };
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return { label: 'Looks like an email address', ids: ['email-normalizer'] };
  if (/^https?:\/\/\S+$/.test(value)) return { label: 'Looks like a URL', ids: ['url-encoder', 'meta-tag-generator', 'safelink-decoder'] };
  if (isDate(value)) return { label: 'Looks like a date', ids: ['timestamp-converter', 'relative-time'] };
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(value)) return { label: 'Looks like an IP address', ids: ['ip-converter', 'subnet-calculator'] };
  if (/^(?:\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/.test(value)) return { label: 'Looks like a network', ids: ['subnet-calculator', 'cidr-splitter'] };
  if (isPhone(value)) return { label: 'Looks like a phone number', ids: ['phone-formatter', 'extract-phone-numbers'] };
  if (/^-?[\d\s.+\-*/()^%]+$/.test(value) && /\d/.test(value) && /[+\-*/^()]/.test(value)) return { label: 'Looks like a math expression', ids: ['math-evaluator'] };
  if (/^<\?xml|^<!|^<html[\s>]|^<[a-zA-Z][\w-]*[\s>]/.test(value)) return { label: 'Looks like XML or HTML', ids: ['xml-to-json', 'html-formatter'] };
  const lines = value.split(/\r\n?|\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  if (lines.length > 1 && lines.every(line => /^(?:export\s+)?[^\s=]+=(?:\S*|"[^"]*"|'[^']*')$/.test(line))) return { label: 'Looks like key=value lines', ids: ['env-studio'] };
  if (isTable(value)) return { label: 'Looks like CSV', ids: ['csv-studio', 'csv-to-json'] };
  return { label: 'Plain text', ids: ['word-counter', 'text-analyzer', 'case-converter'] };
}
