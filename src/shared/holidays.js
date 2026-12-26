// Reads the holidays typed for Working Days: dates such as 2026-12-25, several to a line if wanted and with names beside
// them. What could be a further day or a range is refused, because it would not be counted. No page access.

// Letters without their accents, each still one character long, so that places in the text stay the same. The Ukrainian
// п'ятниця is written with three different apostrophes, and Turkish has an i without a point.
const OTHERS = { 'ʼ': "'", '’': "'", 'ı': 'i' };
const plain = text => text.normalize('NFC').replace(/[^\0-\x7f]/g, letter => OTHERS[letter] || letter.normalize('NFD')[0]);
const languages = ['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'da', 'nb', 'sv', 'pl', 'cs', 'hu', 'ro', 'tr', 'ru', 'uk', 'nn', 'fi', 'is'];
// The Russian, Ukrainian, Hungarian, Romanian, Turkish, Danish, Norwegian, Swedish, Finnish and Icelandic words were compared with
// CLDR, the locales of glibc, the translations of programs such as KDE, Chromium, Steam and util-linux ("%1 tarihinden %2 tarihine
// kadar", "Din %1 până în %2", "Voimassa $1 asti"), Wiktionary, and pages of ministries, schools and newspapers.
// All of them are written here as plain() leaves them.
// Short names of months. Those with a point are other words without it, such as "des" in French and "лист", a leaf.
const MONTHS = 'янв фев|февр мар апр мая июн июл авг сен|сент окт ноя|нояб дек,січ лют бер квіт трав черв лип серп вер. жовт лист. груд,jan febr marc. apr maj jun jul aug szept okt nov dec,ian feb mar. apr mai iun iul aug sept oct noi dec,oca sub mar. nis may haz tem. agu eyl eki kas. ara.,jan feb mars apr mai juni juli aug sep okt nov des.';
// Weekdays as they stand behind "from" and "until": с понедельника по пятницу, з понеділка по п'ятницю. Romanian has "vinerea", too.
const DAY_FORMS = "понедельника вторника среду среды четверга пятницу пятницы субботу субботы воскресенья понеділка вівторка середу середи четверга п'ятницю п'ятниці суботу суботи неділю неділі lunea martea miercurea joia vinerea sambata duminica".split(' ');
// Short weekdays beside those of CLDR. They are only looked for in front of a date, because many are words of their own.
const SHORT_DAYS = 'mo di mi do fr sa so ma wo vr za zo tir tor lor lør son søn ti on to lø sø tys lau lu jo vi sb du prs crs cts pn wt sr czw pt so nd ut st ct pa ne'.split(' ');
const HUNGARIAN_DAYS = 'hetfo|kedd|szerda|csutortok|pentek|szombat|vasarnap', TURKISH_DAYS = 'pazartesi|sali|carsamba|persembe|cuma|cumartesi|pazar', FINNISH_DAYS = 'maanantai|tiistai|keskiviik?ko|torstai|perjantai|lauantai|sunnuntai';
let words;
// The names of months and weekdays, with short forms where these are no everyday words of another language.
function calendarWords() {
  if (words) return words;
  const months = new Map(), weekdays = new Set(DAY_FORMS), short = new Set(SHORT_DAYS);
  for (const [i, language] of [...languages, ...globalThis.navigator?.language ? [navigator.language] : []].entries()) for (const length of i < 4 ? ['long', 'short'] : ['long']) {
    // With a day beside it, the month has the form that dates use: 28 grudnia.
    const month = new Intl.DateTimeFormat(language, { month: length, day: 'numeric', timeZone: 'UTC' }), weekday = new Intl.DateTimeFormat(language, { weekday: length, timeZone: 'UTC' });
    // Alone it is the word itself: декабрь, joulukuu.
    const alone = new Intl.DateTimeFormat(language, { month: length, timeZone: 'UTC' }), shortDay = new Intl.DateTimeFormat(language, { weekday: 'short', timeZone: 'UTC' });
    const nameIn = (format, type, day) => plain(format.formatToParts(day).find(part => part.type === type)?.value || '').replace(/\.$/, '').toLowerCase();
    for (let i = 0; i < 12; i++) {
      for (const name of [nameIn(month, 'month', Date.UTC(2023, i, 2)), nameIn(alone, 'month', Date.UTC(2023, i, 2))]) if (/^\p{L}{3,}$/u.test(name) && !months.has(name)) months.set(name, i + 1);
    }
    for (let i = 1; i < 8; i++) {
      const name = nameIn(weekday, 'weekday', Date.UTC(2023, 0, i));
      if (/^\p{L}[\p{L}\s'-]+$/u.test(name)) weekdays.add(name);
      const other = nameIn(shortDay, 'weekday', Date.UTC(2023, 0, i));
      if (/^\p{L}+$/u.test(other)) short.add(other);
    }
  }
  for (const [name, month] of [['sept', 9], ['mrt', 3], ['okt', 10], ['dez', 12]]) months.set(name, month);
  const pointed = new Set();
  for (const list of MONTHS.split(',')) for (const [i, forms] of list.split(' ').entries()) for (const form of forms.split('|')) {
    const name = form.replace('.', '');
    if (months.has(name)) continue;
    months.set(name, i + 1);
    if (name !== form) pointed.add(name);
  }
  for (const name of ['tues', 'thur', 'thurs']) weekdays.add(name);
  const anyOf = names => [...names].sort((a, b) => b.length - a.length).map(name => pointed.has(name) ? name + '(?=\\.)' : name).join('|'), name = `(?<!\\p{L})(${anyOf(months.keys())})(?!\\p{L})`, gap = '(?:\\s+|[.-]\\s?|)';
  return words = {
    months,
    // One of all short weekdays at the end, right in front of a date
    shortDay: new RegExp(`(?<![\\p{L}\\p{N}])(?:${anyOf(short)})\\.?[\\s()[\\],]*$`, 'iu'),
    opensRange: rangeOpener(anyOf(weekdays)),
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
// Words of the languages above. The first ones say that a range ends, also with a name behind them: "until Monday".
const LIMITS = 'until|untill|till|til|through|thru|up to|up until|bis|hasta|jusqu[\'’](?:au|a|en)|jusque|tot|t/m|t\\.?e\\.?m|t\\.?\\s?o\\.?\\s?m|tills|indtil|inntil|þangað til|fino|ate|az do|p[ai]na(?: la)?|до';
// "fr.o.m." is without its "fr." here, which is taken for a German Friday.
const FROM = 'from|between|since|von|vom|ab|seit|zwischen|desde|entre|depuis|tussen|mellan|mellem|mellom|miedzy|mezi|tra|intre|между|між|milli|fra|fran|f\\.?\\s?o\\.?\\s?m|o\\.?\\s?m|siden|sidan|sedan|de la|incepand|со?|з|із|зі|по';
const word = list => `(?<![\\p{L}\\p{N}])(?:${list})(?![\\p{L}\\p{N}])`;
// "to and including", "tot en met", "bis und mit", "til og med", "bis zum", "hasta el", "fino al", "până la data de", "до и включая"
const MORE = `(?:[\\s.]+${word('and|und|en|et|e|y|i|og|och|with|mit|met|med|með|including|inclusive|incl|einschließlich|inklusive|inkl|inclusief|inclusi[fv]e|inclus|compris|inclusivamente|on|the|den|dem|zum|zur|el|la|le|al|ao|a|o|d|in|pe|cu|din|data|de|ziua|и|і|та|включая|включительно|включно')})*[\\s.]*`;
const namesRange = new RegExp(`(?:${word(`to|${LIMITS}|${FROM}`)}|^\\s*din)${MORE}$`, 'iu'), linksDates = new RegExp(`(?:${SIGNS}|${word('a|al|ao|au|do')}${MORE}|^\\s*(?:[:_]|${word('az|ile|po|la')}|(?:(?:and|und)\\s+)?${word('end|ends|ending|конец|кінець|vege|sfarsit(?:ul)?|bitis|slutt?|loppu|lok')}${MORE}))$`, 'iu');
// "Break ending 2026-12-28". In "School ends, 2027-01-04" the comma ends a name.
const ends = new RegExp(`${word('ends|ending')}${MORE}$`, 'iu');
// "to" and the like could begin a name behind the last date, but hardly between two dates without a comma.
// A word for the free day can stand before it: "2026-12-24 holiday until Monday", "2026-12-24 выходные до понедельника".
const FREE = 'off|closed|break|vacation|holidays?|weekend\\p{L}*|(?:выходн|праздник|отпуск|каникул|вихідн|свят|відпустк|канікул|unnep|szabadsag|szabadnap|munkaszunet|hetveg|sarbato|concedi|vacant|tatil|bayram|izin|fridag|ferie|helligdag|heilagdag|helgdag|helg|ledig|loma|vapaa|pyhapaiv|viikonlo)\\p{L}*|(?:zi(?:le)? )?liber\\p{L}*|szunet|hafta sonu|fri|frí|semester|lov|lukket|stengt|stangt|roda? dag(?:ar)?';
const rangeOpener = weekdays => new RegExp(`^\\s*(?:(?:${weekdays}|${FREE})(?!\\p{L})[\\s,.]{1,5}){0,4}${word(LIMITS)}`, 'iu');
// Hungarian, Turkish, Finnish and Estonian say it behind the date or the weekday: 2026-12-24-től, 2026-12-28-ig, 2026-12-28'e kadar,
// 2026-12-24 ve 2026-12-28 arasında, 2026-12-28 asti, 2026-12-24:stä, 2026-12-28ni. "Asti" is also a town.
const SUFFIX = `[-–]?(?:j?[ae])?(?:tol|ig)|'?[dt][ae]n|:(?:sta|lta|aan|een|iin)|[-–]?ni`;
const isBehind = new RegExp(`^\\.?(?:${SUFFIX}|\\s+(?:tarihi|gunu)nden|\\s+(?:kozott\\p{L}*|kozt|arasi(?:nda\\p{L}*)?|itibaren|alkaen|lahtien|valilla|valise\\p{L}+|valinen)|\\S{0,5}\\s+bezarolag)(?!\\p{L})`, 'iu');
const endsBehind = new RegExp(`(?<!\\p{L})(?:(?:${HUNGARIAN_DAYS})(?:tol|ig)|(?:${TURKISH_DAYS})(?:'?[dt][ae]n|\\s+gununden)|(?:${FINNISH_DAYS})(?:sta|hin)|kadar|saakka|\\p{L}+[ae]\\s+(?:dek|degin)|bezarolag)(?!\\p{L})|^'?[ny]?[ae]\\s+(?:dek|degin)(?!\\p{L})`, 'iu'), lowerCase = /(?<!\p{L})(?:óta|asti)(?!\p{L})/u;
// "From", "until" and the like in further languages, as they are typed: 2026-12-24から2026-12-28まで, 2026-12-24 έως 2026-12-28. Chinese,
// Japanese, Korean, Arabic, Greek, Hebrew, Vietnamese, Indonesian and Malay, Thai, Hindi, Lithuanian, Latvian, Estonian, Bulgarian, Albanian,
// Bengali, Urdu, Persian, Tamil, Telugu, Marathi, Gujarati, Punjabi, Malayalam, Filipino, Swahili and Azerbaijani.
// Where a word is also another one in a language above, only the note about single days tells.
const FURTHER = word('から|より|まで|至|到|부터|까지|إلى|الى|حتى|لغاية|έως|εως|ως|μέχρι|μεχρι|עד|đến|tới|sampai|hingga|s/d|s\\.d\\.?|จนถึง|ถึง|से|तक|iki|līdz|lidz|kuni|докато|deri|gjer|থেকে|পর্যন্ত|سے|تک|تا|முதல்|வரை|నుండి|వరకు|पासून|पर्यंत|થી|સુધી|ਤੋਂ|ਤੱਕ|മുതൽ|വരെ|hanggang|mpaka|qədər');
const furtherRange = new RegExp(`^\\s*(?:[(（][^()（）]{1,14}[)）]\\s*)?${FURTHER}|${FURTHER}\\s*$`, 'iu');
// What parts a list. Without that, words between two dates could mean a range in a language that is not known here.
const listed = new RegExp(`[,;|+&\\t、，；،؛]|${word('and|or|und|oder|et|ou|y|e|i|en|of|och|og|eller|и|і|та|или|або|es|vagy|si|sau|ve|veya|ja|tai|eða|a|και|및|和|と|dan|và')}\\s*$`, 'iu');
// "Перенос с субботы" is a day moved from a Saturday, and no range.
const MOVED = /(перен[ое]с[^,;\d]{0,40}?\s)(?:со?|з|із|зі)(?=\s)/giu;
// Names of people that plain() would make a word: "Birthday of Fran", "Kádár János". Swedish has från, and Turkish kadar.
const PEOPLE = /(?<!\p{L})(?:Fran|K[aá]d[aá]r)(?!\p{L})/gu;
const opensLink = new RegExp(`^\\s*${word('to|do')}\\s[^,;|]*$`, 'iu');
// A hyphen inside a name, as in Covid-19, separates nothing.
const separators = new RegExp(`[,;|+&]|(?<!\\p{L})(?:${SIGNS})|[-=]+>|${word(`to|${LIMITS}|${FROM}|and|or|und|oder|et|y|e|i|en|och|og|a|au|al|do|и|і|та|или|або|es|vagy|si|sau|ve|veya|ile|eller|ja|tai|eða|la`)}`, 'giu');
// Also 28-го, 28 числа, 28-ig, 28-án, 28'i, 28:e
const DAY = `\\d{1,2}(?:st|nd|rd|th|er|[º日号]|-(?:го|е|ого|ое|а|я|и)|\\s?числа|-?(?:[ae]?ig|[aeo]?n|tol)|[':](?:[ny]?[aeiu]|[dt][ae]n|n|s))?`;
const bareDays = new RegExp(`^[\\s().[\\]:'"]*${DAY}(?:[\\s().[\\]:'"]+${DAY})*[\\s().[\\]:'"]*$`, 'iu');
const otherDate = /\d+[-/.]\d+(?:[-/.]\d+)?|\d{6,}|\d{1,2}(?:\.|st|nd|rd|th)? \p{L}+\.?,? \d{4}|\p{L}+\.? \d{1,2}(?:st|nd|rd|th)?,? \d{4}|\d{1,2}月\s?\d{1,2}/u;

const isThursday = ([, year, month, day]) => new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 4;
// The text without its weekdays. "do" is "to" in Polish and Czech, and Thursday in German and Dutch. It is the weekday if one of
// the two dates beside it is a Thursday and "Do" has a capital letter, a sign parts it from the other date, or that one has its
// weekday in the same place: "ma 2026-12-21 do 2026-12-24". "to" is Thursday in Finnish and Norwegian: "2026-12-24 to, 2026-12-25 pe".
function withoutWeekdays(text, between) {
  if (between && /(?<!\p{L})to(?!\p{L})/iu.test(text)) {
    const [first, second] = between.dates.map(isThursday);
    if (first) text = text.replace(/^(\s*\(?)to(?=\.?\s*[,;|)])/i, '$1  ');
    if (second && /(?<!\p{L})(?:ma|ti|on|ke|to|pe|fr|la|lø|su|sø)\.?\s*$/iu.test(between.before)) text = text.replace(/(?<!\p{L})to(\.?\s*)$/iu, '  $1');
  }
  const { weekday } = calendarWords(), name = `(?:${weekday.source}|(?<!\\p{L})(?:ma|di|wo|vr|za|zo)(?!\\p{L}))`;
  const has = (pattern, text) => new RegExp(pattern, 'iu').test(plain(text));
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
  const other = plain(rest.replace(PEOPLE, 'Name')).replace(weekday, ' ').split(separators).map(part => part.replace(/(?<!\p{L})(?:the|den|le|el|il)\s+(?=\d)/giu, '')).find(part => bareDays.test(part))?.trim();
  return { other, rest };
}

/** Reads the holidays: { times, note } with their times in UTC, and a note about names that hold a number. */
export function readHolidays(input) {
  const times = [], numbered = new Set(), apart = [], { opensRange, shortDay } = calendarWords();
  let entries = 0;
  input.split(/\r\n?|\n/).forEach((typed, i) => {
    if (!typed.trim()) return;
    entries++;
    const wrong = message => new Error(`Holiday dates, line ${i + 1}: ${message}`);
    const text = typed.normalize('NFC').replace(clock, ' '), matches = [...text.matchAll(isoDate)], beside = text.replace(isoDate, '\n').split('\n');
    if (!matches.length && text.length > 1000) throw wrong(`"${typed.trim().slice(0, 60)}" is not a date such as 2026-12-25.`);
    if (beside.some(name => name.length > 1000)) throw wrong('a name beside a date can have at most 1,000 characters.');
    // The number of a line in a list: "2. 2027-01-01"
    if (Number(/^\s*\(?(\d{1,4})\s*[.),:;]?\s*$/.exec(beside[0])?.[1]) === entries && matches.length) beside[0] = '';
    const dates = new Set(matches.map(([, , month, day]) => `${Number(month)}-${Number(day)}`));
    // "Christmas - 2026-12-25, New Year - 2027-01-01" has no range.
    const nameFirst = /\p{L}.*[-–—]\s*$/u.test(beside[0]);
    // "2026-12-24 go dtí 2026-12-28", "ó 2026-12-24 go 2026-12-28", "2026-12-24tik 2026-12-28ra". In a list, the names stand before
    // every date or behind every date, and they are longer.
    const isBetween = ![beside[0], beside.at(-1)].some(part => /\p{L}/u.test(part)) || matches.length === 2
      && (beside.slice(1).every(part => /^[\p{Ll}\p{Lo}]/u.test(part)) || beside.slice(0, 2).every(part => /^\s*[\p{Ll}\p{Lo}\p{M}]{1,4}\s*$/u.test(part)));
    beside.forEach((typedPart, at) => {
      const part = typedPart.replace(PEOPLE, 'Name'), refused = 'write each day of a range as a date of its own.';
      if (at && (opensRange.test(plain(part)) || isBehind.test(plain(part)) || endsBehind.test(plain(part)) || lowerCase.test(part) || furtherRange.test(part))) throw wrong(refused);
      if (at === beside.length - 1 || !part.trim()) return;
      const end = (/\p{L}/u.test(part) ? withoutWeekdays(plain(part), at ? { before: beside[at - 1], after: beside[at + 1], dates: [matches[at - 1], matches[at]] } : null) : part).replace(MOVED, '$1').replace(/(?<![\s()[\],])[\s()[\],]+$/, ''), tails = [end.slice(-100), end.slice(-100).replace(shortDay, '').trimEnd()];
      const named = nameFirst && /^\s*[,;|].*\p{L}.*[-–—]$/u.test(end);
      if (tails.some(tail => namesRange.test(tail) || at && !named && linksDates.test(tail)) || at && (opensLink.test(end) || ends.test(part.slice(-100)))) throw wrong(refused);
      if (at && isBetween && /\p{L}/u.test(tails[1]) && !listed.test(part)) {
        const [from, to] = [matches[at - 1], matches[at]].map(([date]) => date), days = (Date.parse(to) - Date.parse(from)) / 86400000;
        if (days > 1 && days < 100) apart.push(`${from} and ${to}`);
      }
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
  const names = [...numbered], single = apart.length ? `Read as single days: ${apart.slice(0, 3).join(', ')}${apart.length > 3 ? ` and ${apart.length - 3} more` : ''}. If the days between are free as well, write each of them as a date of its own.` : '';
  const known = names.length ? `Read as names and not as further dates: ${names.slice(0, 5).map(name => `"${name}"`).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}.` : '';
  return { times, note: [known, single].filter(Boolean).join(' ') || undefined };
}
