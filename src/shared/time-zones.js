// The names for lists of time zones. Browsers supply some zones under a name that the IANA database has replaced, such
// as Asia/Calcutta for Asia/Kolkata. No page access.

const RENAMED = {
  'Africa/Asmera': 'Africa/Asmara', 'America/Buenos_Aires': 'America/Argentina/Buenos_Aires', 'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Coral_Harbour': 'America/Atikokan', 'America/Cordoba': 'America/Argentina/Cordoba', 'America/Godthab': 'America/Nuuk',
  'America/Indianapolis': 'America/Indiana/Indianapolis', 'America/Jujuy': 'America/Argentina/Jujuy', 'America/Louisville': 'America/Kentucky/Louisville',
  'America/Mendoza': 'America/Argentina/Mendoza', 'Asia/Calcutta': 'Asia/Kolkata', 'Asia/Katmandu': 'Asia/Kathmandu', 'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh', 'Atlantic/Faeroe': 'Atlantic/Faroe', 'Europe/Kiev': 'Europe/Kyiv', 'Pacific/Enderbury': 'Pacific/Kanton',
  'Pacific/Ponape': 'Pacific/Pohnpei', 'Pacific/Truk': 'Pacific/Chuuk',
};
const newName = zone => Object.hasOwn(RENAMED, zone) ? RENAMED[zone] : zone;
let names;
// All zones of this browser under their present names, sorted, with UTC first.
export function zoneNames() {
  if (names) return names;
  let known = ['Europe/London', 'America/New_York', 'Asia/Tokyo', 'Australia/Sydney'];
  try { known = Intl.supportedValuesOf('timeZone'); } catch { /* the few above */ }
  return names = ['UTC', ...[...new Set(known.map(newName))].filter(zone => zone !== 'UTC').sort()];
}
// The name in that list for a zone, also for an older name from stored values. One that the browser does not know stays.
export function currentZone(zone) {
  if (zoneNames().includes(newName(zone))) return newName(zone);
  try {
    const known = newName(new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone);
    if (zoneNames().includes(known)) return known;
    // Newer browsers give a second name such as US/Pacific back as it is. They still take it for the same zone.
    const moment = Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(zone);
    return zoneNames().find(name => moment.equals(moment.withTimeZone(name))) ?? zone;
  } catch { return zone; }
}
// For `upgrade` of a tool: gives the zones that version 1.1.0 stored in these fields their present names.
export const upgradeZones = (...ids) => values => ({ ...values, ...Object.fromEntries(ids.filter(id => values[id]).map(id => [id, currentZone(values[id])])) });
