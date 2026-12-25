// Calendar files (.ics) as RFC 5545 describes them: writing and reading events, and the clock changes of time zones.
// No page access.
import { readDates } from './extract.js';

const DAY = 86400000, HOUR = 3600000;
const pad = (value, length = 2) => String(value).padStart(length, '0');

// ---- Time zones ----
// A local time is held as the milliseconds that Date.UTC() gives for its year, month, day, hour, minute and second.

const formats = new Map();
// The local time that a clock in the zone shows at an instant.
export function toLocal(instant, zone) {
  if (!formats.has(zone)) formats.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
  const at = {};
  for (const { type, value } of formats.get(zone).formatToParts(instant)) at[type] = Number(value);
  return Date.UTC(at.year, at.month - 1, at.day, at.hour % 24, at.minute, at.second);
}
const offsetAt = (instant, zone) => toLocal(instant, zone) - Math.floor(instant / 1000) * 1000;
// The instant of a local time. One that the clock shows twice means the first of the two, and one that it skips
// is counted from the time before the change, as the format asks for.
export function toInstant(local, zone) {
  const before = offsetAt(local - DAY, zone), after = offsetAt(local + DAY, zone);
  if (before === after || offsetAt(local - before, zone) === before) return local - before;
  return offsetAt(local - after, zone) === after ? local - after : local - before;
}
// The zone this computer is set to, or UTC when the browser does not know it.
export function localZone() {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    toLocal(0, zone);
    return zone || 'UTC';
  } catch { return 'UTC'; }
}
const isUTC = zone => /^(?:Etc\/)?(?:UTC|UCT|GMT|Greenwich|Universal|Zulu)$/i.test(zone);

// Every change of the zone's offset as { at, local, from, to }, where local is the old time at that moment.
function changesBetween(start, end, zone, step) {
  const changes = [];
  for (let low = start, from = offsetAt(low, zone); low < end;) {
    const next = Math.min(low + step, end), to = offsetAt(next, zone);
    if (to !== from) {
      let before = low, after = next;
      while (after - before > 1000) {
        const middle = Math.floor((before + after) / 2000) * 1000;
        if (offsetAt(middle, zone) === from) before = middle; else after = middle;
      }
      const reached = offsetAt(after, zone);
      changes.push({ at: after, local: after + from, from, to: reached });
      low = after;
      from = reached;
    } else low = next;
  }
  return changes;
}

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const monthLength = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
// Finds the yearly rule that gives exactly these changes up to the given year, such as the second Sunday in March.
function yearlyRule(changes, untilYear) {
  const dates = changes.map(change => new Date(change.local));
  const month = dates[0].getUTCMonth(), weekday = dates[0].getUTCDay(), days = dates.map(date => date.getUTCDate());
  const low = Math.min(...days), high = Math.max(...days), week = Math.ceil(low / 7);
  const seen = dates.map(date => date.getUTCDate() + '.' + date.getUTCFullYear()).join();
  const gives = range => {
    const expected = [];
    for (let year = dates[0].getUTCFullYear(); year <= untilYear; year++) {
      const [from, to] = range(monthLength(year, month));
      const day = from + (weekday - new Date(Date.UTC(year, month, from)).getUTCDay() + 7) % 7;
      if (day <= to) expected.push(day + '.' + year);
    }
    return expected.join() === seen;
  };
  const rule = `FREQ=YEARLY;BYMONTH=${month + 1};`;
  if (gives(length => [length - 6, length])) return rule + 'BYDAY=-1' + DAYS[weekday];
  if (gives(() => [week * 7 - 6, week * 7])) return rule + 'BYDAY=' + week + DAYS[weekday];
  if (gives(() => [low, high])) return rule + `BYMONTHDAY=${Array.from({ length: high - low + 1 }, (_, i) => low + i)};BYDAY=${DAYS[weekday]}`;
  return null;
}

const stamp = local => new Date(local).toISOString().slice(0, 19).replace(/[-:]/g, '');
function offsetText(offset) {
  const seconds = Math.abs(offset) / 1000, rest = seconds % 60;
  return (offset < 0 ? '-' : '+') + pad(Math.floor(seconds / 3600)) + pad(Math.floor(seconds / 60) % 60) + (rest ? pad(rest) : '');
}
// The VTIMEZONE block for events from the given local time on. Regular clock changes become yearly rules, others,
// such as those around Ramadan in Morocco, are listed one by one for the next 28 years.
export function timeZoneLines(zone, firstLocal, now = Date.now(), step = 7 * DAY) {
  const first = toInstant(firstLocal, zone);
  const lastYear = new Date(Math.max(first, now)).getUTCFullYear() + 28;
  let changes = changesBetween(first - 400 * DAY, Math.min(Date.UTC(lastYear + 1, 0, 2), Date.UTC(9999, 11, 1)), zone, step).filter(change => new Date(change.local).getUTCFullYear() <= lastYear);
  const current = changes.findLastIndex(change => change.at <= first);
  const lines = ['BEGIN:VTIMEZONE', 'TZID:' + zone];
  const block = (kind, start, from, to, repeat) => lines.push('BEGIN:' + kind, 'DTSTART:' + stamp(start), ...repeat, 'TZOFFSETFROM:' + offsetText(from), 'TZOFFSETTO:' + offsetText(to), 'END:' + kind);
  if (current >= 0) changes = changes.slice(current);
  else {
    const offset = offsetAt(first, zone);
    block('STANDARD', Math.min(Date.UTC(1970, 0, 1), Date.UTC(new Date(firstLocal).getUTCFullYear() - 1, 0, 1)), offset, offset, []);
  }
  const groups = new Map();
  for (const change of changes) {
    const local = new Date(change.local);
    const key = [change.from, change.to, local.getUTCMonth(), local.getUTCDay(), change.local % DAY].join();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(change);
  }
  const kindOf = change => change.to > change.from ? 'DAYLIGHT' : 'STANDARD';
  const single = new Map(), blocks = [];
  for (const group of groups.values()) {
    // A rule may begin after some years that followed another one.
    let start = 0, rule = null;
    for (; start <= group.length - 3; start++) if (rule = yearlyRule(group.slice(start), lastYear)) break;
    if (rule) blocks.push([group[start], ['RRULE:' + rule]]);
    for (const change of rule ? group.slice(0, start) : group) {
      const key = change.from + ',' + change.to;
      if (!single.has(key)) single.set(key, []);
      single.get(key).push(change);
    }
  }
  // Where changes ahead follow no yearly rule, look at every day: in Gaza summer time returns for a few days after
  // Ramadan in some years.
  if (step > DAY && [...single.values()].flat().some(change => change.at > now)) return timeZoneLines(zone, firstLocal, now, DAY);
  for (const group of single.values()) {
    group.sort((a, b) => a.at - b.at);
    blocks.push([group[0], group.length > 1 ? ['RDATE:' + group.slice(1).map(change => stamp(change.local)).join(',')] : []]);
  }
  for (const [change, repeat] of blocks.sort(([a], [b]) => a.at - b.at)) block(kindOf(change), change.local, change.from, change.to, repeat);
  return [...lines, 'END:VTIMEZONE'];
}

// ---- Writing ----

export const escapeText = value => String(value).replace(/\r\n?/g, '\n').replace(/[\0-\x08\x0b-\x1f\x7f]/g, '').replace(/[\\;,]/g, '\\$&').replaceAll('\n', '\\n');
const bytes = char => { const code = char.codePointAt(0); return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4; };
// Breaks a line so that no part has more than 75 bytes and no character is cut in two.
export function foldLine(line) {
  let folded = '', length = 0;
  for (const char of line) {
    if (length + bytes(char) > 75) { folded += '\r\n '; length = 1; }
    folded += char;
    length += bytes(char);
  }
  return folded;
}
// Reads 2026-01-31 or 2026-01-31T09:00, with or without seconds. Null for days and times that do not exist.
export function readLocal(value) {
  const parts = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?)?$/.exec(String(value).trim());
  if (!parts) return null;
  const [year, month, day, hour = 0, minute = 0, second = 0] = parts.slice(1).map(part => part === undefined ? undefined : Number(part));
  if (month < 1 || month > 12 || day < 1 || day > monthLength(year, month - 1) || hour > 23 || minute > 59 || second > 59) return null;
  const local = new Date(Date.UTC(2000, month - 1, day, hour, minute, second));
  local.setUTCFullYear(year, month - 1, day);
  return { local: +local, allDay: parts[4] === undefined };
}
const nextDay = day => {
  const next = new Date(readLocal(day).local + DAY).toISOString();
  return next.startsWith('+') ? null : next.slice(0, 10);
};
function timeLine(name, value, zone) {
  if (value instanceof Date) return `${name}:${stamp(+value)}Z`;
  const read = readLocal(value);
  if (!read) throw new Error(`${value} is not a date in the calendar.`);
  if (read.allDay) return `${name};VALUE=DATE:${stamp(read.local).slice(0, 8)}`;
  return zone && isUTC(zone) ? `${name}:${stamp(read.local)}Z` : `${name}${zone ? ';TZID=' + zone : ''}:${stamp(read.local)}`;
}
export function newUID() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => pad(byte.toString(16))).join('') + '@localkit';
}
// Writes a calendar file. Each event is { title, start, end, zone, repeat, location, description, uid }.
//   start and end as '2026-07-01'         whole days. The end is the last day of the event, as people say it.
//   start and end as '2026-07-01T09:00'   the time on a clock in the zone, or on any clock if no zone is given.
//   start and end as Date                 one moment, written in UTC.
// repeat is DAILY, WEEKLY, MONTHLY or YEARLY. The end may be left out.
export function writeCalendar(events, { product = 'Calendar', now = new Date() } = {}) {
  const zones = new Map();
  const body = events.flatMap(({ title, start, end, zone, repeat, location, description, uid = newUID() }) => {
    const from = timeLine('DTSTART', start, zone);
    if (from.includes(';TZID=')) zones.set(zone, Math.min(zones.get(zone) ?? Infinity, readLocal(start).local));
    let until = end ? timeLine('DTEND', end, zone) : '';
    // The format counts whole days up to the day after the last one.
    if (end && from.includes(';VALUE=DATE:')) { const day = nextDay(end); until = day && timeLine('DTEND', day); }
    return [
      'BEGIN:VEVENT', 'UID:' + uid, `DTSTAMP:${stamp(+now)}Z`, from, ...(until ? [until] : []),
      ...(repeat ? ['RRULE:FREQ=' + repeat] : []), 'SUMMARY:' + escapeText(title),
      ...(location?.trim() ? ['LOCATION:' + escapeText(location)] : []), ...(description?.trim() ? ['DESCRIPTION:' + escapeText(description)] : []), 'END:VEVENT',
    ];
  });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//LocalKit//${product}//EN`, ...[...zones].flatMap(([zone, first]) => timeZoneLines(zone, first, +now)), ...body, 'END:VCALENDAR'].map(line => foldLine(line) + '\r\n').join('');
}

// ---- Reading ----

const unescapeText = value => value.replace(/\\([\s\S])/g, (_, char) => char === 'n' || char === 'N' ? '\n' : char);
// Some programs write a zone name with a colon and no quotes: DTSTART;TZID=(UTC+01:00) Amsterdam:20260201T130000.
// The value of these two lines is known to be a date, so it is found from the end.
const dateLine = /^((?:[\w-]+\.)?(?:DTSTART|DTEND))\s*(;.*)?:\s*(\d{4}-?\d\d-?\d\d(?:[T ]\d\d:?\d\d(?::?\d\d)?(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?)?)\s*$/i;
// NAME;PARAMETER="a:b;c":value. Colons and semicolons inside quotes belong to the parameter.
// Only one part of the pattern may match a space, or a long run of them takes seconds.
const anyLine = /^([\w.-]+)(\s*|(?:;[\w-]+=(?:"[^"]*"\s*|[^";:,]*)(?:,(?:"[^"]*"\s*|[^";:,]*))*)+):([\s\S]*)$/;
function readLine(line) {
  const parts = dateLine.exec(line) || anyLine.exec(line);
  if (!parts) {
    // A stray quote, for example. Take the first colon then.
    const colon = line.indexOf(':');
    return colon > 0 ? { name: line.slice(0, colon).split(';')[0].trim().toUpperCase(), parameters: {}, value: line.slice(colon + 1) } : null;
  }
  const parameters = {};
  for (const [, name, value] of (parts[2] || '').matchAll(/;([\w-]+)=((?:"[^"]*"|(?!;[\w-]+=).)*)/g)) parameters[name.toUpperCase()] ??= value.replaceAll('"', '').trim();
  return { name: parts[1].replace(/^.*\./, '').toUpperCase(), parameters, value: parts[3] };
}
const compactTime = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/;
// The end of an event that has a DURATION such as P1DT2H30M: days count on the calendar, hours on the clock.
function endAfter(start, duration) {
  const time = compactTime.exec(start.value), length = /^([+-]?)P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(duration.trim());
  if (!time || !length || length[1] === '-') return null;
  const [weeks, days, hours, minutes, seconds] = length.slice(2).map(part => Number(part || 0));
  const day = Date.UTC(...time.slice(1, 7).map((part, i) => Number(part || 0) - (i === 1 ? 1 : 0))) + (weeks * 7 + days) * DAY;
  const exact = hours * HOUR + minutes * 60000 + seconds * 1000;
  let end = day + exact;
  if (exact && start.zone && !time[7]) try { end = toLocal(toInstant(day, start.zone) + exact, start.zone); } catch { /* Not a zone name the browser knows, so its clock changes are unknown. */ }
  if (!(end < Date.UTC(10000, 0))) return null;
  return { value: time[4] || exact ? stamp(end) + (time[7] || '') : stamp(end).slice(0, 8), zone: start.zone };
}
// Lists the events of a calendar file as { title, start, end, location, description, repeat, uid }. Start and end are
// { value, zone } with the value as written, such as 20260201T130000. Alarms inside an event are left out.
export function readCalendar(text) {
  const events = [], open = [];
  let event = null;
  for (const line of text.replace(/\r\n?|\n/g, '\n').replace(/\n[ \t]/g, '').split('\n')) {
    const read = readLine(line);
    if (!read) continue;
    const { name, parameters, value } = read;
    if (name === 'BEGIN') {
      const kind = value.trim().toUpperCase();
      // An event cannot be inside another one, so the last one was cut off.
      if (kind === 'VEVENT') { open.length = 0; events.push(event = {}); }
      open.push(kind);
    } else if (name === 'END') {
      const kind = value.trim().toUpperCase();
      if (open.includes(kind)) open.length = open.lastIndexOf(kind);
      if (kind === 'VEVENT') event = null;
    } else if (event && open.at(-1) === 'VEVENT') event[name] ??= { value, zone: parameters.TZID || '' };
  }
  return events.map(fields => {
    const plain = name => unescapeText(fields[name]?.value ?? '').trim();
    const time = name => fields[name]?.value.trim() ? { value: fields[name].value.trim(), zone: fields[name].zone } : null;
    const start = time('DTSTART');
    return {
      title: plain('SUMMARY'), start, end: time('DTEND') || (start && fields.DURATION ? endAfter(start, fields.DURATION.value) : null),
      location: plain('LOCATION'), description: plain('DESCRIPTION'), repeat: fields.RRULE?.value.trim() ?? '', uid: plain('UID'),
    };
  });
}

// ---- Dates in a text ----

const anyDate = /\d{4}-\d\d-\d\d|\d{1,2}([/-])\d{1,2}\1\d{2}|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d(?:st|nd|rd|th)?\s+(?:of\s+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?,?\s+\d{4}/i;
// Whether datesToEvents() is worth offering. In a text of several MB this only looks for something like a date.
export const holdsDates = text => anyDate.test(text) && (text.length > 300000 || readDates(text).dates.length > 0);
// One event for every date in a text: a time range as it is given, otherwise an hour from the time that is given, or from 09:00.
export function datesToEvents(text) {
  const { dates, ...reading } = readDates(text);
  const later = (local, length) => { const end = new Date(local + length).toISOString(); return end.startsWith('+') ? undefined : end.slice(0, 19); };
  const events = dates.map(({ text: label, day, time, minutes, instant }) => {
    const title = 'Found in result: ' + label, length = minutes ? minutes * 60000 : HOUR;
    if (instant) return { title, start: instant, end: new Date(+instant + length), order: +instant };
    const start = `${day}T${time || '09:00:00'}`;
    return { title, start, end: later(readLocal(start).local, length), order: +new Date(start) };
  });
  return { ...reading, events: events.sort((a, b) => a.order - b.order) };
}
