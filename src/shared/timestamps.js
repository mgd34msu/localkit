// Reads one typed date with or without a time, the same way in every browser. Date() reads only the ISO forms alike
// everywhere: the others it refuses in some browsers, or takes 5.12.2026 for 12 May. No page access.
import { readDates } from './extract-values.js';

const lastDay = (year, month) => new Date(Date.UTC(year % 400 + 2000, month, 0)).getUTCDate();
const fullYear = text => text.length > 2 ? Number(text) : Number(text) + (Number(text) < 50 ? 2000 : 1900);
const monthOf = name => { const { dates: [found] } = readDates(`1 ${name} 2026`); return found ? Number(found.day.slice(5, 7)) : 0; };

// Whether a word is a day of the week: Mon, Monday, Mo., lundi, 月
const bareWord = word => word.toLowerCase().replace(/\.$/, '').replace(/[ʼ’]/g, "'");
let weekdays;
function isWeekday(word) {
  weekdays ??= new Set(['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'da', 'nb', 'nn', 'sv', 'fi', 'is', 'pl', 'cs', 'hu', 'ro', 'tr', 'ru', 'uk', 'ja', 'ko', ...globalThis.navigator?.language ? [navigator.language] : []].flatMap(language => ['long', 'short'].flatMap(length => {
    const format = new Intl.DateTimeFormat(language, { weekday: length, timeZone: 'UTC' });
    return [1, 2, 3, 4, 5, 6, 7].map(day => bareWord(format.format(Date.UTC(2023, 0, day))));
  })));
  return weekdays.has(bareWord(word));
}

// The day in a text that holds nothing else, as { year, month, day }. `utc` says that it is written the ISO way, where a
// day without a time begins at midnight UTC, `other` is another day that the same numbers could mean.
function readDay(text) {
  let match = /^(\d{4})-(\d\d)(?:-(\d\d))?$/.exec(text);
  if (match) return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3] ?? 1), utc: true };
  match = /^(\d{4})([-/. ])(\d{1,2})(?:\2(\d{1,2}))?$/.exec(text);
  if (match) return { year: Number(match[1]), month: Number(match[3]), day: Number(match[4] ?? 1) };
  match = /^(\d{1,2})([-/])(\d{1,2})(?:\2(\d{4}|\d\d))?$/.exec(text) || /^(\d{1,2})( )(\d{1,2}) (\d{4})$/.exec(text) || /^(\d{1,2})(\.) ?(\d{1,2})\. ?(\d{4}|\d\d)$/.exec(text);
  if (match) {
    const [a, b] = [Number(match[1]), Number(match[3])], dots = match[2] === '.', dayFirst = dots ? !(b > 12 && a <= 12) : a > 12;
    const year = match[4] && fullYear(match[4]), last = Number(match[4]), begins = fullYear(match[1]);
    // 26-01-05 can begin with its year.
    const other = dots ? undefined : a <= 12 ? b <= 12 && a !== b && { year, month: b, day: a } : match[4]?.length === 2 && b > 0 && b <= 12 && last > 0 && last <= lastDay(begins, b) && { year: begins, month: b, day: last };
    return { year, month: dayFirst ? b : a, day: dayFirst ? a : b, other };
  }
  const word = "(\\p{L}[\\p{L}\\p{M}]{2,}\\.?)", gap = '[ .,/-]*';
  for (const [pattern, name, day, year] of [
    [`^${word}${gap}(\\d{1,2})(?:st|nd|rd|th)?(?:[ .,/-]+'?(\\d{4}|\\d\\d))?$`, 1, 2, 3],
    [`^(\\d{1,2})(?:st|nd|rd|th|er|[ºª°])?${gap}(?:(?:of|de) )?${word}(?:${gap}(?:del? )?'?(\\d{4}|\\d\\d))?$`, 2, 1, 3],
    [`^(\\d{4})${gap}${word}${gap}(\\d{1,2})$`, 2, 3, 1],
    [`^${word}${gap}(\\d{4})$`, 1, 0, 2],
    [`^(\\d{4})${gap}${word}$`, 2, 0, 1],
  ]) {
    match = new RegExp(pattern, 'iu').exec(text);
    const month = match && monthOf(match[name]);
    if (month) return { year: match[year] && fullYear(match[year]), month, day: day ? Number(match[day]) : 1 };
  }
  // A day of the week, or another word in front.
  const rest = text.replace(/^\p{L}+[ .,/-]*/u, '');
  return rest !== text && rest ? readDay(rest) : null;
}

// Minutes ahead of UTC, or null for a name whose hours are not known, such as CET. "+2", "+02", "+0200" and "UTC+02:00" are offsets.
function readZone(text) {
  if (/^(?:Z|UTC?|GMT)$/i.test(text)) return 0;
  const [, sign, hours, minutes = 0] = /^(?:UTC?|GMT)?([+-])(\d\d?)(?::?(\d\d))?$/i.exec(text) || [];
  if (sign) return Number(hours) < 24 && minutes < 60 ? (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes)) : null;
  const { dates: [found] } = readDates('2026-01-05 10:00:00 ' + text.toUpperCase());
  return found?.instant ? (Date.UTC(2026, 0, 5, 10) - found.instant) / 60000 : null;
}

/** The moment of a typed date as { date, note }. Without a zone it is in the time of this computer. Throws with a sentence. */
export function readTimestamp(source) {
  const refused = new Error('Enter a valid date or timestamp.');
  // Years with a sign and six digits, which every browser reads alike.
  if (/^[+-]\d{6}-/.test(source)) { const date = new Date(source); if (Number.isNaN(+date)) throw refused; return { date }; }
  // The mail header Received ends with the date.
  if (/^received:/i.test(source)) source = source.slice(source.lastIndexOf(';') + 1);
  if (source.length > 200) throw refused;
  let front = '';
  const text = source.replace(/\s+/g, ' ').replaceAll('\u2212', '-').trim()
    // What stands around the date: "Last-Modified: …", expires=…; and "date": "…", signs of a list, quotes and brackets.
    .replace(/^["']?\p{L}[\p{L}\p{M} _-]*(?:\([^()\d]*\))?["']? ?[:=] ?|^(?:UTC|GMT|[ECMP][SD]T) (?=[^:]*\d)/iu, label => { front = label; return ''; })
    .replace(/^[-–—*•·=:@#> ]+(?=[^-–—*•·=:@#> ])/, '').replace(/(?<![ ,;.])[ ,;.]+$/, '').replace(/^(?:"(.*)"|'(.*)'|“(.*)”|„(.*)[“”]|‘(.*)’|«(.*)»|`(.*)`|\[(.*)\]|\(([^()]*)\)|<(.*)>)$/, (_, ...parts) => parts.slice(0, 10).find(part => part !== undefined).trim())
    // "Jan 5 2026 (Monday)", and a zone such as "10:00 (UTC)"
    .replace(/ ?\((\p{L}[\p{L}\p{M}'’-]*\.?)\)/gu, (typed, word) => isWeekday(word) ? '' : /^[A-Z]{2,5}$/.test(word) ? ' ' + word : typed).trim()
    // The name of the zone behind an offset, as in "GMT+0100 (Central European Standard Time)" and "+01:00[Europe/Berlin]".
    .replace(/(Z|UTC|GMT|[+-]\d\d:?\d\d) ?(?:\([^()]*\)|\[[^[\]]*\])$/, '$1')
    // 20260105T100000Z as in calendars, 2026:01:05 as in photos
    .replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)?(?!\d)/i, (_, year, month, day, hour, minute, second = '00') => `${year}-${month}-${day}T${hour}:${minute}:${second}`)
    .replace(/^(\d{4}):(\d\d):(\d\d)(?= |$)/, '$1-$2-$3');
  // A colon may join the time to the year, as in the logs of web servers: 05/Jan/2026:10:00:00.
  const time = /(?:(?<=\d{4}:)|(?<![\d:]))(\d{1,2}):(\d\d)(?::(\d\d)(?:[.,](\d+))?)?(?![\d:])(?: ?([ap])(?:m\b|\. ?m\b\.?))?/i.exec(text);
  let dayText = text, zone = '';
  if (time) {
    dayText = text.slice(0, time.index).replace(/(?:(?<=\d)[T:]|,| (?:at|um|om|kl\.?|à|às|alle|a las)|(?<! ))? *$/i, '');
    // Behind the time stand the zone and sometimes the year, or the whole date.
    for (const word of text.slice(time.index + time[0].length).replace(/^ ?(?:Uhr|h)\b/i, '').split(' ').filter(Boolean)) {
      if (/^(?:[a-z]+(?:[+-]\d[\d:]*)?|[+-]\d[\d:]*|[a-z]+\/[\w/+-]+)$/i.test(word) && !monthOf(word) && !/^(?:mon|tue|wed|thu|fri|sat|sun)/i.test(word)) zone += word;
      else dayText += ' ' + word;
    }
  } else dayText = text.replace(/(?<=\d)(?: ?((?:Z|UTC|GMT)(?:[+-]\d\d?:?(?:\d\d)?)?)| ([ECMP][SD]T|[+-]\d\d:?\d\d))$/i, (_, name, other) => { zone = name || other; return ''; });
  // "UTC time: 2026-01-05 10:00". In small letters "est" is a word.
  if (!zone) [zone] = /(?<!\p{L})(?:UTC|GMT|utc|gmt|[ECMP][SD]T)(?!\p{L})/u.exec(front) || [''];
  const found = readDay(dayText.trim().replace(/,$/, ''));
  if (!found) throw refused;
  const { year = 2001, month, day, utc, other } = found, [hours, minute, second] = [1, 2, 3].map(i => Number(time?.[i] ?? 0)), half = time?.[5]?.toLowerCase();
  const hour = half && hours <= 12 ? hours % 12 + (half === 'p' ? 12 : 0) : hours, milliseconds = Number((time?.[4] ?? '').padEnd(3, '0').slice(0, 3));
  if (month < 1 || month > 12 || day < 1 || day > 31 || minute > 59 || second > 59 || hour > 24 || hour === 24 && (minute || second || milliseconds)) throw refused;
  const name = month => new Date(Date.UTC(2000, month - 1)).toLocaleString('en', { month: 'long', timeZone: 'UTC' }), days = lastDay(year, month);
  if (day > days) throw new Error(`There is no ${day} ${name(month)} ${year}. That month has ${days} days.`);
  const date = new Date(0), offset = zone && readZone(zone);
  if (offset === null) throw new Error(`The hours of the time zone ${zone} are not known here. Write it as an offset, such as +01:00.`);
  if (zone || utc && !time) { date.setUTCFullYear(year, month - 1, day); date.setUTCHours(hour, minute - offset, second, milliseconds); }
  else { date.setFullYear(year, month - 1, day); date.setHours(hour, minute, second, milliseconds); }
  if (Number.isNaN(+date)) throw refused;
  const two = value => String(value).padStart(2, '0');
  return { date, note: [
    other && `Read as ${day} ${name(month)} ${year}, with the ${other.month === month ? 'day' : 'month'} first. For ${other.day} ${name(other.month)} ${other.year ?? year}, write ${String(other.year ?? year).padStart(4, '0')}-${two(other.month)}-${two(other.day)}.`,
    found.year === undefined && 'The date has no year, so 2001 was taken.',
  ].filter(Boolean).join(' ') };
}
