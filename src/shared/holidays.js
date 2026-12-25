// Reads the holidays typed for Working Days: dates such as 2026-12-25, several to a line if wanted and with names beside
// them. What could be a further day or a range is refused, because it would not be counted. No page access.

// Letters without their accents, each still one character long, so that places in the text stay the same.
const plain = text => text.normalize('NFC').replace(/[^\0-\x7f]/g, letter => letter.normalize('NFD')[0]);
const languages = ['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'da', 'nb', 'sv', 'pl', 'cs', 'hu', 'ro', 'tr', 'ru', 'uk'];
let words;
// The names of months and weekdays, with short forms where these are no everyday words of another language.
function calendarWords() {
  if (words) return words;
  const months = new Map(), weekdays = new Set();
  for (const [i, language] of [...languages, ...globalThis.navigator?.language ? [navigator.language] : []].entries()) for (const length of i < 4 ? ['long', 'short'] : ['long']) {
    // With a day beside it, the month has the form that dates use: 28 grudnia.
    const month = new Intl.DateTimeFormat(language, { month: length, day: 'numeric', timeZone: 'UTC' }), weekday = new Intl.DateTimeFormat(language, { weekday: length, timeZone: 'UTC' });
    const nameIn = (format, type, day) => plain(format.formatToParts(day).find(part => part.type === type)?.value || '').replace(/\.$/, '').toLowerCase();
    for (let i = 0; i < 12; i++) {
      const name = nameIn(month, 'month', Date.UTC(2023, i, 2));
      if (/^\p{L}{3,}$/u.test(name) && !months.has(name)) months.set(name, i + 1);
    }
    for (let i = 1; i < 8; i++) {
      const name = nameIn(weekday, 'weekday', Date.UTC(2023, 0, i));
      if (/^\p{L}[\p{L}\s-]+$/u.test(name)) weekdays.add(name);
    }
  }
  for (const [name, month] of [['sept', 9], ['mrt', 3], ['okt', 10], ['dez', 12]]) months.set(name, month);
  for (const name of ['tues', 'thur', 'thurs']) weekdays.add(name);
  const anyOf = names => [...names].sort((a, b) => b.length - a.length).join('|'), name = `(?<!\\p{L})(${anyOf(months.keys())})(?!\\p{L})`, gap = '(?:\\s+|[.-]\\s?|)';
  return words = {
    months,
    weekday: new RegExp(`(?<!\\p{L})(?:${anyOf(weekdays)})(?!\\p{L})\\.?`, 'giu'),
    // 28 December, 28th of Dec., 28. Dezember, 28 de diciembre
    dayFirst: new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th|er|º)?${gap}(?:(?:of|de)\\s+)?${name.replace('(?<!\\p{L})', '(?<=[\\s\\d.-]|st|nd|rd|th)')}`, 'giu'),
    // December 28, Dec. 28th, December the 28th
    monthFirst: new RegExp(`${name}\\.?${gap}(?:the\\s+)?(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?`, 'giu'),
  };
}

const isoDate = /(?<!\d)(\d{4})-(\d\d?)-(\d\d?)(?!\d)/g, clock = /(?:(?<=\d)T|(?<![\p{L}\d:]))\d\d?:\d\d(?::\d\d(?:[.,]\d+)?)?(?:\s?(?:Z|[-+]\d\d:?\d\d))?(?![\p{L}\d])/giu;
// The ">" that ends a tag such as </td> is no sign for a range.
const SIGNS = '[-=~]+>|(?<!<[^<>]*)>|[»›▶►▸]|[\u2190-\u21ff\u2794-\u27be\u27f0-\u27ff\u2900-\u297f\u2b00-\u2b11]\\ufe0f?|[-–—−‐‑―~〜～/]|\\.{2,}|…';
// Words of the languages above without their accents, as plain() leaves them. The first ones say that a range ends, also
// with a name behind them: "until Monday".
const LIMITS = 'until|untill|till|til|through|thru|up to|up until|bis|hasta|jusqu[\'’](?:au|a|en)|jusque|tot|t/m|t\\.?e\\.?m|t\\.?o\\.?m|tills|fino|ate|az do|pana(?: la)?|до';
const FROM = 'from|between|since|von|vom|ab|seit|zwischen|desde|entre|depuis|tussen|mellan|mellem|mellom|miedzy|mezi|tra|intre|между|між';
const word = list => `(?<![\\p{L}\\p{N}])(?:${list})(?![\\p{L}\\p{N}])`;
// "to and including", "tot en met", "bis und mit", "til og med", "bis zum", "hasta el", "fino al"
const MORE = `(?:[\\s.]+${word('and|und|en|et|e|y|i|og|och|with|mit|met|med|including|inclusive|incl|einschließlich|inklusive|inkl|inclusief|inclusi[fv]e|inclus|compris|inclusivamente|on|the|den|dem|zum|zur|el|la|le|al|ao|a|o')})*[\\s.]*`;
const namesRange = new RegExp(`${word(`to|${LIMITS}|${FROM}`)}${MORE}$`, 'iu'), linksDates = new RegExp(`(?:${SIGNS}|${word('a|al|ao|au|do')}${MORE}|^\\s*(?:[:_]|${word('az|ile|po|по')}|-tol|(?:(?:and|und)\\s+)?${word('end|ends|ending')}${MORE}))$`, 'iu');
// "Break ending 2026-12-28". In "School ends, 2027-01-04" the comma ends a name.
const ends = new RegExp(`${word('ends|ending')}${MORE}$`, 'iu');
// "to" and the like could begin a name behind the last date, but hardly between two dates without a comma.
const opensRange = new RegExp(`^\\s*${word(LIMITS)}`, 'iu'), opensLink = new RegExp(`^\\s*${word('to|do')}\\s[^,;|]*$`, 'iu');
// A hyphen inside a name, as in Covid-19, separates nothing.
const separators = new RegExp(`[,;|+&]|(?<!\\p{L})(?:${SIGNS})|[-=]+>|${word(`to|${LIMITS}|${FROM}|and|or|und|oder|et|y|e|i|en|och|og|a|au|al|do`)}`, 'giu');
const bareDays = /^[\s().[\]:'"]*\d{1,2}(?:st|nd|rd|th|er|[º日号])?(?:[\s().[\]:'"]+\d{1,2}(?:st|nd|rd|th|er|[º日号])?)*[\s().[\]:'"]*$/iu;
const otherDate = /\d+[-/.]\d+(?:[-/.]\d+)?|\d{6,}|\d{1,2}(?:\.|st|nd|rd|th)? \p{L}+\.?,? \d{4}|\p{L}+\.? \d{1,2}(?:st|nd|rd|th)?,? \d{4}|\d{1,2}月\s?\d{1,2}/u;

// The text without its weekdays. "do" is "to" in Polish and Czech, and Thursday in German and Dutch. It is the weekday if one of
// the two dates beside it is a Thursday and "Do" has a capital letter, a sign parts it from the other date, or that one has its
// weekday in the same place: "ma 2026-12-21 do 2026-12-24".
function withoutWeekdays(text, between) {
  const { weekday } = calendarWords(), name = `(?:${weekday.source}|(?<!\\p{L})(?:ma|di|wo|vr|za|zo)(?!\\p{L}))`;
  const has = (pattern, text) => new RegExp(pattern, 'iu').test(plain(text));
  const isThursday = ([, year, month, day]) => new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 4;
  return text.replace(weekday, (typed, index) => {
    if (!between || !/^do$/i.test(typed)) return ' ';
    const [first, second] = between.dates.map(isThursday), rest = text.slice(index + 2, index + 60), ahead = text.slice(Math.max(0, index - 60), index);
    if (typed === 'Do' && (first || second) || first && (/^\s*[,;|)]/.test(rest) || has(`^[\\s(]*${name}`, between.after.slice(0, 60)))) return ' ';
    return second && (/[,;|(]\s*$/.test(ahead) || has(`${name}[\\s)]*$`, between.before.slice(-60)) && !has(name, rest)) ? ' ' : typed;
  });
}

// Finds what is a day but no date such as 2026-12-25, as `other`. A month with a day that is one of `dates` may stand
// there: 2026-07-04 4th of July. `rest` is the text without it.
function otherDay(text, dates) {
  const found = otherDate.exec(text)?.[0];
  if (found || !/\d/.test(text)) return { other: found, rest: text };
  const { months, weekday, dayFirst, monthFirst } = calendarWords(), bare = plain(text);
  let rest = text;
  for (const [form, monthAt, dayAt] of [[dayFirst, 2, 1], [monthFirst, 1, 2]]) for (const match of bare.matchAll(form)) {
    const typed = text.slice(match.index, match.index + match[0].length);
    if (!dates.has(`${months.get(match[monthAt].toLowerCase())}-${Number(match[dayAt])}`)) return { other: typed, rest };
    rest = rest.replace(typed, ' ');
  }
  // A number that stands alone: ", 28", "/26", "until Mon 28th"
  const other = plain(rest).replace(weekday, ' ').split(separators).map(part => part.replace(/(?<!\p{L})(?:the|den|le|el|il)\s+(?=\d)/giu, '')).find(part => bareDays.test(part))?.trim();
  return { other, rest };
}

/** Reads the holidays: { times, note } with their times in UTC, and a note about names that hold a number. */
export function readHolidays(input) {
  const times = [], numbered = new Set();
  let entries = 0;
  input.split(/\r\n?|\n/).forEach((typed, i) => {
    if (!typed.trim()) return;
    entries++;
    const wrong = message => new Error(`Holiday dates, line ${i + 1}: ${message}`);
    const text = typed.normalize('NFC').replace(clock, ' '), matches = [...text.matchAll(isoDate)], beside = text.replace(isoDate, '\n').split('\n');
    // The number of a line in a list: "2. 2027-01-01"
    if (Number(/^\s*\(?(\d{1,4})\s*[.),:;]?\s*$/.exec(beside[0])?.[1]) === entries && matches.length) beside[0] = '';
    const dates = new Set(matches.map(([, , month, day]) => `${Number(month)}-${Number(day)}`));
    // "Christmas - 2026-12-25, New Year - 2027-01-01" has no range.
    const nameFirst = /\p{L}.*[-–—]\s*$/u.test(beside[0]);
    beside.forEach((part, at) => {
      const refused = 'write each day of a range as a date of its own.';
      if (at && opensRange.test(plain(part))) throw wrong(refused);
      if (at === beside.length - 1 || !part.trim()) return;
      const end = (/\p{L}/u.test(part) ? withoutWeekdays(plain(part), at ? { before: beside[at - 1], after: beside[at + 1], dates: [matches[at - 1], matches[at]] } : null) : part).replace(/(?<![\s()[\],])[\s()[\],]+$/, ''), tail = end.slice(-100);
      const named = nameFirst && /^\s*[,;|].*\p{L}.*[-–—]$/u.test(end);
      if (namesRange.test(tail) || at && (!named && linksDates.test(tail) || opensLink.test(end) || ends.test(part.slice(-100)))) throw wrong(refused);
    });
    const days = beside.map(name => otherDay(name, dates)), other = days.find(day => day.other)?.other;
    if (other || !matches.length) throw wrong(`"${(other || typed.trim()).slice(0, 60)}" is not a date such as 2026-12-25.`);
    for (const [date, year, month, day] of matches) {
      const time = new Date(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T00:00:00Z`);
      if (Number.isNaN(+time) || time.getUTCDate() !== Number(day)) throw wrong(`${date} is not in the calendar.`);
      times.push(+time);
    }
    for (const [at, name] of beside.entries()) if (/(?<!\d)\d{1,3}(?!\d)/.test(days[at].rest)) numbered.add(name.replace(/^[\s,;:|–—-]+|[\s,;:|–—-]+$/g, '').slice(0, 60));
  });
  const names = [...numbered];
  return { times, note: names.length ? `Read as names and not as further dates: ${names.slice(0, 5).map(name => `"${name}"`).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}.` : undefined };
}
