// Dates and times of day in the ways in which people and programs write them. The one reader for sorting, formulas,
// statistics, pivot tables, SQL and spreadsheet files. No page access.

const DAY = 86400;
const FIRST = 61, LAST = 2958465; // 1900-03-01 and 9999-12-31, counted as Excel does. It counts earlier days differently
const MONTHS = new Map('january february march april may june july august september october november december'.split(' ')
  .flatMap((name, i) => [name, name.slice(0, 3), ...name === 'september' ? ['sept'] : []].map(word => [word, i + 1])));
// German, Danish, Norwegian, Swedish, Dutch, French, Italian, Spanish, Portuguese and Polish, one text for each month, without the
// marks on the letters.
const LOCAL_MONTHS = new Map([
  'januar januari janner janvier janv jan gennaio gen enero ene janeiro stycznia styczen sty', 'februar februari feber fevrier fevr fev febbraio febrero fevereiro lutego luty lut',
  'marz mrz mars marts maart mrt marzo marco marca marzec', 'april avril avr aprile abril abr kwietnia kwiecien kwi', 'mai maj mei maggio mag mayo maio maja',
  'juni juin giugno giu junio junho czerwca czerwiec cze', 'juli juillet juil luglio lug julio julho lipca lipiec lip', 'augusti augustus aout agosto ago sierpnia sierpien sie',
  'septembre settembre sett set septiembre setiembre setembro wrzesnia wrzesien wrz', 'oktober okt octobre ottobre ott octubre outubro out pazdziernika pazdziernik paz',
  'novembre noviembre novembro listopada listopad lis', 'dezember dez decembre dicembre dic diciembre dezembro desember des grudnia grudzien gru',
].flatMap((names, i) => names.split(' ').map(name => [name, i + 1])));
const WEEKDAYS = new Set(`mon monday tue tues tuesday wed weds wednesday thu thur thurs thursday fri friday sat saturday sun sunday
  mo di mi do fr sa so die mit don fre sam son montag dienstag mittwoch donnerstag freitag samstag sonnabend sonntag
  lun mar mer jeu ven dim lundi mardi mercredi jeudi vendredi samedi dimanche mie jue vie sab dom lunes martes miercoles jueves viernes sabado domingo
  gio lunedi martedi mercoledi giovedi venerdi sabato domenica seg ter qua qui sex segunda terca quarta quinta sexta
  ma wo vr za zo maandag dinsdag woensdag donderdag vrijdag zaterdag zondag man tir tirs tis tys ty on ons to tor tors lor lau la mandag tirsdag tisdag tysdag onsdag torsdag fredag lordag laurdag sondag
  pon wt sr czw pt sob nd niedz poniedzialek wtorek sroda czwartek piatek sobota niedziela`.split(/\s+/));
// Without the marks: marz for März.
const plainName = name => name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ø', 'o').replaceAll('ł', 'l');

const CLOCK = '(?:[T, ]+(\\d{1,2}:\\d\\d.*))?$', WEEKDAY = '^(?:(?!(?:den|on|to|la) )([\\p{L}\\p{M}]{2,12})(?:-feira)?\\.?,? )?', NAME = '(\\p{L}[\\p{L}\\p{M}]{2,13})\\.?';
const YEAR_FIRST = new RegExp('^(\\d{4})([-/])(\\d{1,2})\\2(\\d{1,2})' + CLOCK), IN_DIGITS = new RegExp('^(\\d{1,2})([-/.])(\\d{1,2})\\2(\\d{4}|\\d\\d)' + CLOCK);
// 5 March 2024, 5-Mar-2024, 5. Juni 2024, 1er mars 2024, 3 de enero de 2024.
// Also "torsdag den 1. august 2024", as Danish writes it, and "Montag, den 5. August 2024". The Norwegian "to." is Thursday, and "to" is a word.
const DAY_NAMED = new RegExp(WEEKDAY + '(?:den )?(\\d{1,2})(-|\\. ?|(?:er|\\.?[ºª°])? (?:de )?)' + NAME + '[ -](?:del? )?(\\d{4})' + CLOCK, 'iu'), MONTH_NAMED = new RegExp(WEEKDAY + NAME + ' (\\d{1,2})(,?) (\\d{4})' + CLOCK, 'iu');
const TIME_OF_DAY = /^(\d{1,2}):(\d\d)(?::(\d\d)(?:[.,](\d+))?)?(\s*[ap]\.?m\.?)?\s*(z|gmt|utc|[+-]\d\d:?\d\d)?$/i;
// Two digits, or more without a leading zero: 007:30 is a code.
const LENGTH = /^([-\u2212]?)(\d{1,2}|[1-9]\d{2,4}):([0-5]\d)(?::([0-5]\d)(?:\.(\d+))?)?$/, HALF_DAY = /^(1?\d|2[0-3])(?::([0-5]\d)(?::([0-5]\d)(?:\.(\d+))?)?)?(\s*)([ap])\.?m\.?$/i;

const two = value => String(value).padStart(2, '0');
// A number format of Excel with as many digits as the text has. It holds at most milliseconds.
const digits = (letter, text) => letter.repeat(text.length > 1 ? 2 : 1);
const fractionFormat = fraction => fraction ? '.' + '0'.repeat(fraction.length) : '';
const hoursOf = (hour, half) => half ? hour % 12 + (/p/i.test(half) ? 12 : 0) : Number(hour);
const fractionText = fraction => fraction.slice(0, 6).replace(/(?<!0)0+$/, '').replace(/^(?=.)/, '.');

const fullYear = year => year.length === 2 ? (Number(year) < 70 ? '20' : '19') + year : year;
const isDay = (year, month, day) => month >= 1 && month <= 12 && day >= 1 && day <= (month === 2 ? year % 4 || !(year % 100) && year % 400 ? 28 : 29 : [4, 6, 9, 11].includes(month) ? 30 : 31);
// The day and the time as one moment, or null when there is no such day or time.
function moment(year, month, day, time, format, joint = ' ') {
  const clock = time === undefined ? ['', '0', '0', '0'] : TIME_OF_DAY.exec(time.trim());
  if (!clock) return null;
  const [, hour, minute, second = '0', fraction = '', half, zone = ''] = clock, offset = /^([+-])(\d\d):?(\d\d)$/.exec(zone), hours = hoursOf(hour, half);
  year = fullYear(year);
  if (Number(year) < 1 || !isDay(Number(year), Number(month), Number(day)) || hour > 23 || minute > 59 || second > 60) return null;
  let start = Date.UTC(year, month - 1, day);
  if (Number(year) < 100) start = new Date(0).setUTCFullYear(year, month - 1, day);
  const seconds = start / 1000 + hours * 3600 + Number(minute) * 60 + Number(second) - (offset ? Number(offset[1] + 1) * (offset[2] * 3600 + offset[3] * 60) : 0);
  let shownDay = `${year}-${two(month)}-${two(day)}`, shownTime = `${two(hours)}:${minute}:${two(second)}`;
  // In UTC, or after a 61st second, it can be another day.
  if (offset || second > 59) [shownDay, shownTime] = new Date(seconds * 1000).toISOString().slice(0, 19).split('T');
  const number = (seconds + Number('0.' + fraction)) / DAY + 25569;
  // Excel has no time zones, no days before 1900 and no 61st second.
  const fits = format && !zone && fraction.length < 4 && second < 60 && !(half && hour > 12) && number >= FIRST && number < LAST + 1;
  const clockFormat = time === undefined ? '' : joint + digits('h', hour) + ':mm' + (clock[3] ? ':ss' : '') + fractionFormat(fraction) + (half ? ' AM/PM' : '');
  return { kind: 'date', number, iso: time === undefined ? shownDay : `${shownDay} ${shownTime}${fractionText(fraction)}`, format: fits ? format + clockFormat : null };
}
// Two digits for the year are only usual between slashes. 10-12-24 and 1.2.24 may be anything.
const isUsual = ([, , sign, , year]) => year.length === 4 || sign === '/';
// What a date in digits such as 3/5/2024 or 05.03.2024 is with the day or the month in front.
function inDigits([, first, sign, second, year, time], dayFirst) {
  const [day, month] = dayFirst ? [first, second] : [second, first], between = sign === '/' ? '\\/' : sign === '.' ? '\\.' : sign;
  const format = (dayFirst ? [digits('d', first), digits('m', second)] : [digits('m', first), digits('d', second)]).concat(year.length === 2 ? 'yy' : 'yyyy').join(between);
  return moment(year, month, day, time, format);
}

/** Whether a text is a date in which only digits say what is the day and what the month. */
export const isInDigits = text => IN_DIGITS.test(text.trim());
/** Whether people write the day before the month here. A year in front, as in Japan, says nothing about it. */
export const dayComesFirst = () => new Intl.DateTimeFormat().formatToParts(new Date(0)).find(part => part.type !== 'literal').type === 'day';
/**
 * Whether the day comes first in the dates of a column: true, false, or null when some fit only one order and some only
 * the other. 13/5/2024 decides it. Between points the day comes first everywhere, and otherwise `usual` decides.
 */
export function dayOrder(cells, usual = dayComesFirst()) {
  let dayOnly = false, monthOnly = false, points = false;
  for (const cell of cells) {
    const match = IN_DIGITS.exec(String(cell ?? '').trim());
    if (!match || !isUsual(match)) continue;
    const [, first, , second] = match.map(Number), year = Number(fullYear(match[4])), day = isDay(year, second, first), month = isDay(year, first, second);
    dayOnly ||= day && !month;
    monthOnly ||= month && !day;
    points ||= match[2] === '.';
  }
  return dayOnly && monthOnly ? null : dayOnly || !monthOnly && (points || usual);
}
/**
 * Reads a date or a time, or returns null: 2024-03-05, 2024-03-05T09:30:00Z, 3/5/2024, 05.03.2024 9:30, 5 Mar 2024,
 * March 5, 2024, 5. Juni 2024, 3 de enero de 2024, 9:30, 09:30:15, 30:15, 9:30 PM. `dayFirst` is what dayOrder() gives for
 * the column.
 *   kind      'date', also with a time, or 'time'
 *   number    days as Excel counts them. Times with a zone are in UTC
 *   iso       2024-03-05, 2024-03-05 09:30:00 or 09:30:00
 *   format    the number format with which an Excel cell shows the same, or null when Excel cannot hold the value
 *   parts     of a time: 2 for 9:30, 3 for 9:30:00 and 1 for 9 PM. `half` is true with AM or PM
 */
export function readMoment(input, dayFirst = null) {
  const text = input.trim();
  // Quick for all the numbers and words of a large table.
  if (!/^\d{1,4}[-/.: ]|:|\d\s*[ap]\.?m\.?$|[a-z]\.? \d/i.test(text)) return null;
  let match;
  if ((match = LENGTH.exec(text))) {
    const [, minus, hour, minute, second, fraction = ''] = match, seconds = hour * 3600 + minute * 60 + Number(second ?? 0) + Number('0.' + fraction);
    return { kind: 'time', number: minus && seconds ? -seconds / DAY : seconds / DAY, iso: `${minus && seconds ? '-' : ''}${two(hour)}:${minute}:${second ?? '00'}${fractionText(fraction)}`,
      format: minus || fraction.length > 3 ? null : (hour < 24 ? digits('h', hour) : '[h]') + ':mm' + (second ? ':ss' : '') + fractionFormat(fraction), parts: second ? 3 : 2, half: false };
  }
  if ((match = HALF_DAY.exec(text))) {
    const [, hour, minute, second, fraction = '', space, half] = match, hours = hoursOf(hour, half), seconds = hours * 3600 + Number(minute ?? 0) * 60 + Number(second ?? 0) + Number('0.' + fraction);
    return { kind: 'time', number: seconds / DAY, iso: `${two(hours)}:${minute ?? '00'}:${second ?? '00'}${fractionText(fraction)}`,
      format: hour > 12 || fraction.length > 3 ? null : digits('h', hour) + (minute ? ':mm' : '') + (second ? ':ss' : '') + fractionFormat(fraction) + (space && ' ') + 'AM/PM', parts: second ? 3 : minute ? 2 : 1, half: true };
  }
  if ((match = YEAR_FIRST.exec(text))) {
    const [, year, sign, month, day, time] = match, between = sign === '/' ? '\\/' : sign;
    return moment(year, month, day, time, ['yyyy', digits('m', month), digits('d', day)].join(between), text[text.length - (time ?? '').length - 1] === 'T' ? '"T"' : ' ');
  }
  if ((match = IN_DIGITS.exec(text))) return dayFirst === null || !isUsual(match) ? null : inDigits(match, dayFirst);
  // The names of the months stay English in every Excel. A name of a day can be wrong, so such a cell is not rewritten, and
  // neither are names in other languages. In front of the day only their long names count: "Set 5 2024" is no date.
  const named = (weekday, word, format, shortest) => {
    if (weekday && !WEEKDAYS.has(plainName(weekday))) return {};
    const month = MONTHS.get(word.toLowerCase()), isPlain = month && !weekday;
    return { month: month ?? (word.length >= shortest ? LOCAL_MONTHS.get(plainName(word)) : undefined), format: isPlain && format ? '[$-409]' + format.replace('MONTH', word.length > 4 ? 'mmmm' : 'mmm') : '' };
  };
  if ((match = DAY_NAMED.exec(text))) {
    const [, weekday, day, sign, word, year, time] = match, { month, format } = named(weekday, word, /^[ -]$/.test(sign) && [digits('d', day), 'MONTH', 'yyyy'].join(sign), 3);
    return month ? moment(year, month, day, time, format) : null;
  }
  if ((match = MONTH_NAMED.exec(text))) {
    const [, weekday, word, day, comma, year, time] = match, { month, format } = named(weekday, word, `MONTH ${digits('d', day)}${comma} yyyy`, 4);
    return month ? moment(year, month, day, time, format) : null;
  }
  return null;
}
