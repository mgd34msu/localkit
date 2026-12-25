import { text, field, number, choice, toggle, tool, download, pretty, lines, utf8, toBase64, fromBase64, withRepeatedNote } from './schema.js';
import { parseJSON, isNested, shortIntegers, ExactNumber } from '../shared/numbers.js';
import { objectFrom } from '../shared/key-order.js';

// These parts load with the first run that uses them, because every page loads this file.
let cronFields, formatIPv6, readCidr, readCronField, readIPv4;
const needReaders = async () => { ({ cronFields, formatIPv6, readCidr, readCronField, readIPv4 } = await import('../shared/readers.js')); };
let YAMLText, commentNote, joinNotes, listNames, countYAMLComments, dataToTOML, formatTOML, isTime, leadingZeros, readTOML, readYAMLValues, writeYAML, yamlDecimal;
const needConfigText = async () => { ({ YAMLText, commentNote, joinNotes, listNames, countYAMLComments, dataToTOML, formatTOML, isTime, leadingZeros, readTOML, readYAMLValues, writeYAML, yamlDecimal } = await import('../shared/config-text.js')); };

export const tools = {};

// --- ASCII banner (figlet-style block letters) ---
const FONT = {
  A: ['#.#', '#.#', '###', '#.#', '#.#'], B: ['##.', '#.#', '##.', '#.#', '##.'], C: ['.##', '#..', '#..', '#..', '.##'],
  D: ['##.', '#.#', '#.#', '#.#', '##.'], E: ['###', '#..', '##.', '#..', '###'], F: ['###', '#..', '##.', '#..', '#..'],
  G: ['.##', '#..', '#.#', '#.#', '.##'], H: ['#.#', '#.#', '###', '#.#', '#.#'], I: ['###', '.#.', '.#.', '.#.', '###'],
  J: ['..#', '..#', '..#', '#.#', '.#.'], K: ['#.#', '#.#', '##.', '#.#', '#.#'], L: ['#..', '#..', '#..', '#..', '###'],
  M: ['#...#', '##.##', '#.#.#', '#...#', '#...#'], N: ['#.#', '##.', '#.#', '#.#', '#.#'],
  O: ['.#.', '#.#', '#.#', '#.#', '.#.'], P: ['##.', '#.#', '##.', '#..', '#..'], Q: ['.#.', '#.#', '#.#', '##.', '.#.'],
  R: ['##.', '#.#', '##.', '#.#', '#.#'], S: ['.##', '#..', '.#.', '..#', '##.'], T: ['###', '.#.', '.#.', '.#.', '.#.'],
  U: ['#.#', '#.#', '#.#', '#.#', '###'], V: ['#.#', '#.#', '#.#', '#.#', '.#.'], W: ['#...#', '#...#', '#.#.#', '##.##', '#...#'],
  X: ['#.#', '#.#', '.#.', '#.#', '#.#'], Y: ['#.#', '#.#', '.#.', '.#.', '.#.'], Z: ['###', '..#', '.#.', '#..', '###'],
  '0': ['.#.', '#.#', '#.#', '#.#', '.#.'], '1': ['.#.', '##.', '.#.', '.#.', '###'], '2': ['##.', '..#', '.#.', '#..', '###'],
  '3': ['##.', '..#', '.#.', '..#', '##.'], '4': ['#.#', '#.#', '###', '..#', '..#'], '5': ['###', '#..', '##.', '..#', '##.'],
  '6': ['.##', '#..', '##.', '#.#', '.#.'], '7': ['###', '..#', '.#.', '.#.', '.#.'], '8': ['.#.', '#.#', '.#.', '#.#', '.#.'],
  '9': ['.#.', '#.#', '.##', '..#', '##.'], ' ': ['  ', '  ', '  ', '  ', '  '],
  '!': ['.#.', '.#.', '.#.', '...', '.#.'], '?': ['##.', '..#', '.#.', '...', '.#.'], '.': ['...', '...', '...', '...', '.#.'],
  ',': ['...', '...', '...', '.#.', '#..'], '-': ['...', '...', '###', '...', '...'], '+': ['...', '.#.', '###', '.#.', '...'],
  '/': ['..#', '..#', '.#.', '#..', '#..'], '_': ['...', '...', '...', '...', '###'], "'": ['.#.', '.#.', '...', '...', '...'],
  ':': ['...', '.#.', '...', '.#.', '...'], '&': ['##.', '#.#', '.#.', '#.#', '.##'], '*': ['...', '#.#', '.#.', '#.#', '...'],
  '#': ['#.#', '###', '#.#', '###', '#.#'], '%': ['#.##', '..#.', '.#..', '#..#', '##.#'], '(': ['..#', '.#.', '.#.', '.#.', '..#'],
  ')': ['#..', '.#.', '.#.', '.#.', '#..'], '=': ['...', '###', '...', '###', '...'], '<': ['..#', '.#.', '#..', '.#.', '..#'],
  '>': ['#..', '.#.', '..#', '.#.', '#..'], '$': ['##.', '#.#', '.##', '..#', '##.'],
  '"': ['#.#', '#.#', '...', '...', '...'], '@': ['.###.', '#.#.#', '#.###', '#....', '.###.'], ';': ['...', '.#.', '...', '.#.', '#..'],
  '[': ['##.', '#..', '#..', '#..', '##.'], ']': ['.##', '..#', '..#', '..#', '.##'], '\\': ['#..', '#..', '.#.', '..#', '..#'],
  '{': ['.##', '.#.', '##.', '.#.', '.##'], '}': ['##.', '.#.', '.##', '.#.', '##.'], '|': ['.#.', '.#.', '.#.', '.#.', '.#.'],
  '^': ['.#.', '#.#', '...', '...', '...'], '~': ['....', '.#.#', '#.#.', '....', '....'], '`': ['#..', '.#.', '...', '...', '...'],
  'Ä': ['#.#', '...', '.#.', '###', '#.#'], 'Ö': ['#.#', '...', '###', '#.#', '###'], 'Ü': ['#.#', '...', '#.#', '#.#', '###'],
  '€': ['.###', '###.', '#...', '###.', '.###'], '£': ['.##', '.#.', '###', '.#.', '###'], '°': ['.#.', '#.#', '.#.', '...', '...'],
  '¡': ['.#.', '...', '.#.', '.#.', '.#.'], '¿': ['.#.', '...', '.#.', '#..', '.##'], '·': ['...', '...', '.#.', '...', '...'],
};
// Letters that have no accent to take off, and signs that look like one with a drawing.
const DRAWN_AS = { 'Æ': 'AE', 'Œ': 'OE', 'Ø': 'O', 'Đ': 'D', 'Ð': 'D', 'Ł': 'L', 'Þ': 'TH', 'Ħ': 'H', '×': 'X', '•': '·', '…': '...', '“': '"', '”': '"', '„': '"', '‘': "'", '’': "'", '‚': ',', '‐': '-', '‑': '-', '–': '-', '—': '-', '−': '-' };
tools['ascii-art'] = tool('Draw text as block-letter banner art.', [
  text('input', 'Text', 'HELLO'), choice('mode', 'Mode', ['Blocks', 'Hashes']),
], async ({ input, mode }) => {
  const { characters } = await import('../shared/words.js');
  const plainer = new Map(), missing = new Set();
  // Signs that only some fonts have get their number, because the note cannot show them everywhere.
  const nameOf = character => /^[\p{Co}\p{Cn}\p{Cs}]/u.test(character) ? `${character} (U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')})` : character;
  const drawing = written => {
    if (/^[^\S\ufeff]+$/.test(written)) return ' ';
    // Without control characters and those that no font shows, such as a soft hyphen, also behind a letter, and without the frame of a keycap
    const character = written.replace(/[\p{Cc}\p{DI}\ufff9-\ufffb]+/gu, '').replace(/^([\d#*])\u20e3$/, '$1');
    if (!character) return '';
    const upper = character.normalize('NFC').toUpperCase().replaceAll('ẞ', 'SS'), drawn = text => text && [...text].every(part => Object.hasOwn(FONT, part));
    if (drawn(upper)) return upper;
    // Only letters and digits stay the same without their marks: ≠ would become =.
    const letter = /[\p{L}\p{N}]/u.test(character);
    const plain = [...(letter ? upper.normalize('NFD').replace(/\p{M}+/gu, '') : upper)].map(part => DRAWN_AS[part] ?? part).join('');
    if (!drawn(plain)) { missing.add(nameOf(written)); return '?'; }
    if (letter) plainer.set(upper, plain);
    return plain;
  };
  const renderLine = line => {
    const glyphs = [...characters(line).map(drawing).join('')].map(part => FONT[part]);
    const rows = [];
    for (let r = 0; r < 5; r++) rows.push(glyphs.map(g => g[r]).join(' '));
    const sub = mode === 'Blocks' ? '█' : '#';
    return rows.map(row => row.replaceAll('#', sub).replaceAll('.', ' ').trimEnd()).join('\n');
  };
  const out = lines(input).map(renderLine).join('\n\n');
  const some = list => list.slice(0, 10).join(', ') + (list.length > 10 ? ' and others' : '');
  const notes = [plainer.size && `Drawn in a simpler form: ${some([...plainer].map(pair => pair.join(' as ')))}.`, missing.size && `There is no drawing for ${some([...missing])}. A question mark stands for each.`].filter(Boolean);
  return { text: out, files: [download('ascii-art.txt', out + '\n', 'text/plain')], ...notes.length ? { note: notes.join(' ') } : {} };
});

// --- Basic auth header ---
tools['basic-auth-header'] = tool('Build an HTTP Basic authorization header from a username and password.', [
  // Empty, because a password that shows as dots and was never typed would go into the header unnoticed.
  field('username', 'Username', 'user'), field('password', 'Password', '', 'password'),
], async ({ username, password }) => {
  await needConfigText();
  const header = 'Basic ' + toBase64(utf8(`${username}:${password}`));
  return {
    text: `Authorization: ${header}\n\ncurl example:\ncurl -H "Authorization: ${header}" https://example.com`,
    stats: { Username: username, 'Header length': header.length },
    note: joinNotes(!password && 'The password is empty.', username.includes(':') && 'A user name cannot contain a colon: the server reads what follows it as part of the password.'),
  };
}, { secret: true });

// --- Crontab generator ---
// The next times at which cron starts a line with these five fields.
function cronNext(parts, count = 5) {
  const [minute, hour, day, month, weekday] = parts.map((part, index) => {
    if (/\s/.test(part)) throw new Error(`Write the ${cronFields[index].name} field without spaces, such as 1,15.`);
    return readCronField(part, cronFields[index]);
  });
  // A day has to match both day fields when one of them starts with *, such as */2, and otherwise one of them.
  const either = !day.any && !weekday.any;
  const now = new Date(), out = [], date = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  // 29 February on a chosen weekday comes back after 28 years.
  for (let n = 0; n < 29 * 366 && out.length < count; n++, date.setDate(date.getDate() + 1)) {
    if (!month.values.includes(date.getMonth() + 1)) continue;
    const dayHit = day.values.includes(date.getDate()), weekdayHit = weekday.values.includes(date.getDay());
    if (!(either ? dayHit || weekdayHit : dayHit && weekdayHit)) continue;
    for (const h of hour.values) for (const m of minute.values) {
      if (out.length >= count) break;
      const run = new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m);
      // A time that the change to summer time leaves out is skipped.
      if (run > now && run.getHours() === h) out.push(run);
    }
  }
  return out;
}
tools['crontab-generator'] = tool('Build a cron expression from fields and preview its next run times.', [
  field('minute', 'Minute', '0'), field('hour', 'Hour', '9'), field('dom', 'Day of month', '*'),
  field('month', 'Month', '*'), field('dow', 'Day of week', '1-5'),
], async v => {
  await needReaders();
  const parts = [v.minute, v.hour, v.dom, v.month, v.dow].map(x => String(x).trim()), expr = parts.join(' ');
  const next = cronNext(parts);
  const aliases = { '0 0 * * *': '@daily', '0 0 * * 0': '@weekly', '0 0 1 * *': '@monthly', '0 0 1 1 *': '@yearly', '*/5 * * * *': 'every 5 minutes' };
  const text = [`Expression: ${expr}${aliases[expr] ? `  (${aliases[expr]})` : ''}`, '', 'Next runs:']
    .concat(next.length ? next.map(x => '- ' + x.toLocaleString('en-GB', { weekday: 'short', year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' })) : ['- never: no date matches the day and month fields'])
    .join('\n');
  return { text, stats: { Expression: expr, 'Next run': next[0]?.toLocaleString('en-GB') || 'none' } };
});

// --- Device information ---
tools['device-information'] = tool('Show this browser, device, screen, and connection at a glance.', [], () => {
  const nav = navigator;
  const rows = {
    'User agent': nav.userAgent,
    Platform: nav.userAgentData?.platform || nav.platform,
    'Browser brands': (nav.userAgentData?.brands || []).map(b => `${b.brand} ${b.version}`).join(', ') || 'unknown',
    'CPU cores': nav.hardwareConcurrency, 'Device memory (GB)': nav.deviceMemory ?? 'unknown',
    Languages: nav.languages?.join(', '), 'Touch points': nav.maxTouchPoints,
    Screen: `${screen.width}×${screen.height} @${window.devicePixelRatio}x`,
    Viewport: `${innerWidth}×${innerHeight}`, 'Color depth': screen.colorDepth,
    Connection: nav.connection ? `${nav.connection.effectiveType} (${nav.connection.downlink} Mbps${nav.connection.saveData ? ', data saver on' : ''})` : 'unknown',
    WebGL: (() => { try { const gl = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl'); const ext = gl?.getExtension('WEBGL_debug_renderer_info'); return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'available'; } catch { return 'unknown'; } })(),
    Online: String(nav.onLine),
  };
  return { text: Object.entries(rows).map(([k, v]) => `${k}: ${v}`).join('\n'), stats: rows };
});

// --- Email normalizer ---
tools['email-normalizer'] = tool('Normalize email addresses: lowercase the domain, drop +tags and, for Gmail, dots.', [
  text('input', 'Emails (one per line)', 'First.Last+promo@googlemail.com\nUSER@Example.COM'),
  toggle('stripDots', 'Strip dots before the @ of Gmail addresses', true),
  toggle('stripTag', 'Strip +tag suffixes', true),
  toggle('lowerLocal', 'Lowercase the local part too', false),
], ({ input, stripDots, stripTag, lowerLocal }) => {
  const normalize = address => {
    const at = address.lastIndexOf('@');
    if (at < 1 || at === address.length - 1) return address;
    let local = address.slice(0, at), domain = address.slice(at + 1).toLowerCase();
    if (domain === 'googlemail.com') domain = 'gmail.com';
    // In a part in quotes, dots and + belong to the name.
    if (!local.startsWith('"')) {
      if (stripTag) local = local.split('+')[0];
      // Only Gmail is known to deliver with and without dots to the same mailbox.
      if (stripDots && domain === 'gmail.com') local = local.replaceAll('.', '');
      // Nothing would be left of +tag@ or ...@, which are other mailboxes than the domain alone.
      if (!local) return address;
    }
    if (lowerLocal) local = local.toLowerCase();
    return `${local}@${domain}`;
  };
  const out = lines(input).map(line => line.trim()).filter(Boolean).map(line => {
    // Jane Doe <jane@example.com> keeps the name as it is.
    const named = /^(.*)<([^<>]*)>$/.exec(line);
    return named ? `${named[1]}<${normalize(named[2].trim())}>` : normalize(line);
  });
  return { text: out.join('\n'), stats: { Addresses: out.length } };
});

// --- ETA calculator ---
tools['eta-calculator'] = tool('Estimate arrival time from distance and speed or pace.', [
  number('distance', 'Distance', 120, { min: 0, step: 'any' }), choice('distanceUnit', 'Distance unit', ['km', 'miles']),
  number('speed', 'Speed', 80, { min: 0, step: 'any' }), choice('speedKind', 'Speed entered as', ['Speed (km/h or mph)', 'Pace (min per km or mile)']),
], ({ distance, distanceUnit, speed, speedKind }) => {
  if (!(distance > 0) || !(speed > 0)) throw new Error('Distance and speed must be positive.');
  const km = distanceUnit === 'km' ? distance : distance * 1.60934;
  const hours = speedKind.startsWith('Speed') ? km / (distanceUnit === 'km' ? speed : speed * 1.60934) : (km / (distanceUnit === 'km' ? 1 : 1.60934) * speed) / 60;
  const arrival = new Date(Date.now() + hours * 3600000);
  // Rounded first and split after, so that the minutes stay below 60.
  const minutes = Math.round(hours * 60);
  if (!Number.isFinite(arrival.getTime())) throw new Error('That trip is too long to give an arrival date. Check the distance and the speed.');
  const dur = `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
  return {
    text: `Travel time: ${dur}\nArrival: ${arrival.toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}`,
    stats: { 'Travel time': dur, Arrival: arrival.toLocaleString('en-GB'), 'Distance (km)': Math.round(km * 10) / 10 },
  };
});

// The part behind the check digits for each country of the IBAN registry: n digits, a capital letters, c both.
const IBANS = new Map('AD8n12c AE19n AL8n16c AT16n AZ4a20c BA16n BE12n BG4a6n8c BH4a14c BI23n BR23n1a1c BY4c4n16c CH5n12c CR18n CY8n16c CZ20n DE18n DJ23n DK14n DO4c20n EE16n EG25n ES20n FI14n FK2a12n FO14n FR10n11c2n GB4a14n GE2a16n GI4a15c GL14n GR7n16c GT24c HN4a20n HR17n HU24n IE4a14n IL19n IQ4a15n IS22n IT1a10n12c JO4a4n18c KW4a22c KZ3n13c LB4n20c LC4a24c LI5n12c LT16n LU3n13c LV4a13c LY21n MC10n11c2n MD20c ME18n MK3n10c2n MN16n MR23n MT4a5n18c MU4a19n3a NI4a20n NL4a10n NO11n OM3n16c PK4a16c PL24n PS4a21c PT21n QA4a21c RO4a16c RS18n RU14n15c SA2n18c SC4a20n3a SD14n SE20n SI15n SK20n SM1a10n12c SO19n ST21n SV4a20n TL19n TN20n TR6n16c UA6n19c VA18n VG4a16n XK16n YE4a4n18c'
  .split(' ').map(entry => [entry.slice(0, 2), [...entry.slice(2).matchAll(/(?<!\d)(\d+)([nac])/g)].map(([, count, kind]) => kind.repeat(Number(count))).join('')]));
tools['iban-validator'] = tool('Check whether an IBAN (international bank account number) is valid and show its parts.', [
  text('input', 'IBAN', 'DE89370400440532013000'),
], ({ input }) => {
  const iban = input.replaceAll(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban)) throw new Error('An IBAN is two country letters, two check digits, then the account part.');
  const country = iban.slice(0, 2), pattern = IBANS.get(country), expected = pattern && pattern.length + 4;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let mod = 0;
  for (const ch of rearranged) {
    const digits = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const dgt of digits) mod = (mod * 10 + Number(dgt)) % 97;
  }
  // 00, 01 and 99 have the same remainder as 97, 98 and 02, but no bank gives them out.
  const checked = mod === 1 && /^(?:0[2-9]|[1-8]|9[0-8])/.test(iban.slice(2, 4));
  const fits = !expected || iban.length === expected;
  const wrong = pattern && fits ? [...pattern].findIndex((kind, i) => kind === 'n' && !/\d/.test(iban[i + 4]) || kind === 'a' && !/[A-Z]/.test(iban[i + 4])) : -1;
  const place = wrong < 0 ? '' : `character ${wrong + 5} is ${iban[wrong + 4]}, but must be a ${pattern[wrong] === 'n' ? 'digit' : 'letter'}`;
  const count = Math.abs(iban.length - expected), many = `${count} character${count === 1 ? '' : 's'}`;
  const problems = [
    !pattern && `${country} is not in the IBAN registry, so there is no IBAN of that country.`,
    !fits && `The length is wrong: ${iban.length} ${iban.length === 1 ? 'character' : 'characters'} instead of ${expected}. ${iban.length < expected ? `${many} ${count === 1 ? 'is' : 'are'} missing` : `${many} too many`}.`,
    place && `The structure is wrong: ${place}.`,
    !checked && 'The check digits do not match the rest. Look for a mistyped character.',
  ].filter(Boolean);
  const formatted = iban.replace(/(.{4})/g, '$1 ').trim();
  return {
    text: `${formatted}\n\nCountry: ${country}${pattern ? '' : ' (not in the IBAN registry)'}\nCheck digits: ${iban.slice(2, 4)}\nBBAN: ${iban.slice(4)}\nLength: ${iban.length}${expected ? ` (expected ${expected} for ${country})` : ''}\nStructure: ${!pattern ? 'unknown' : !fits ? 'not checked, because the length is wrong' : place || 'valid'}\nMod-97: ${checked ? 'valid' : 'invalid'}`,
    stats: { Valid: problems.length ? 'No' : 'Yes', Country: country, Length: iban.length },
    ...problems.length ? { note: problems.join(' ') } : {},
  };
});

// --- IPv4 range expander ---
const intToIpv4 = n => [24, 16, 8, 0].map(shift => String((n >>> shift) & 255)).join('.');
// A CIDR range, a single address, or two addresses with a dash. After the dash the last number alone is enough.
function ipv4Span(value) {
  if (value.includes('/')) return readCidr(value, { version: 4 });
  const [first, last, ...more] = value.split('-').map(part => part.trim());
  if (more.length) throw new Error('Write a range with one start and one end, such as 192.168.1.10-20.');
  const start = readIPv4(first).value;
  if (last === undefined) return { start, end: start };
  let end;
  if (last.includes('.')) end = readIPv4(last).value;
  else if (/^\d+$/.test(last) && Number(last) <= 255) end = start - (start & 255n) + BigInt(last);
  else throw new Error(`"${last}" after the dash is not a number from 0 to 255. Give the last number of the end address, or the whole address.`);
  if (end < start) throw new Error('End of range must be after the start.');
  return { start, end };
}
tools['ipv4-range-expander'] = tool('Expand IPv4 CIDR or start-end ranges into individual addresses.', [
  text('input', 'CIDR or range, one per line', '192.168.1.0/30'),
], async ({ input }) => {
  await needReaders();
  const rows = lines(input).flatMap((row, i) => row.split(/[,;]/).map(entry => ({ entry: entry.trim(), line: i + 1 }))).filter(({ entry }) => entry);
  if (!rows.length) throw new Error('Enter a range, such as 192.168.1.0/24 or 192.168.1.10-20.');
  const spans = rows.map(({ entry, line }) => {
    try { return ipv4Span(entry); } catch (error) { throw rows.length === 1 ? error : new Error(`Line ${line}: ${error.message}`); }
  });
  const count = spans.reduce((sum, { start, end }) => sum + Number(end - start) + 1, 0);
  if (count > 65536) throw new Error(`${spans.length === 1 ? 'That range has' : 'These ranges have'} ${count.toLocaleString()} addresses. Narrow ${spans.length === 1 ? 'it' : 'them'} to 65,536 or fewer.`);
  const found = new Set();
  for (const { start, end } of spans) for (let n = Number(start); n <= Number(end); n++) found.add(n);
  const out = Array.from(found, intToIpv4), twice = count - out.length;
  return {
    text: out.join('\n'), files: [download('ipv4-range.txt', out.join('\n') + '\n', 'text/plain')],
    stats: { ...(spans.length > 1 ? { Ranges: spans.length } : {}), Addresses: out.length, First: out[0], Last: out[out.length - 1] },
    note: twice ? `The ranges overlap. ${twice === 1 ? '1 address is' : `${twice.toLocaleString()} addresses are`} listed only once.` : undefined,
  };
});

// --- IPv6 ULA generator ---
tools['ipv6-ula-generator'] = tool('Generate random IPv6 Unique Local Addresses (fd00::/8).', [
  choice('prefixBits', 'Generated prefix length', ['48', '56', '64']), number('count', 'How many', 5, { min: 1, max: 100 }),
], async ({ prefixBits, count }) => {
  await needReaders();
  const bits = Number(prefixBits);
  const out = [];
  for (let i = 0; i < count; i++) {
    const random = crypto.getRandomValues(new Uint16Array(8));
    // RFC 4193: fd, a random global ID of 40 bits, a subnet ID of 16 bits and an interface ID of 64 bits.
    // The subnet bits inside the chosen prefix are random, the others are zero.
    const subnet = random[3] & 0xffff << (64 - bits);
    out.push(formatIPv6([0xfd00 | random[0] & 0xff, random[1], random[2], subnet, ...random.subarray(4)]));
  }
  return { text: out.join('\n'), stats: { Generated: out.length, 'Prefix length': '/' + bits, Range: 'fd00::/8' } };
});

// --- Math evaluator ---
tools['math-evaluator'] = tool('Calculate the result of a math expression with parentheses, powers and functions such as sqrt.', [
  text('input', 'Expression', '(1.25 + 2.75) * 3 ^ 2 - sqrt(16)'),
], async ({ input }) => {
  const { calculate, showResults } = await import('../shared/expressions.js');
  const { results, notes } = calculate(input);
  return results.length > 1 ? showResults(results, notes) : { text: `${results[0].text} = ${results[0].value}`, stats: { Result: results[0].value }, ...notes.length ? { note: notes.join(' ') } : {} };
});

// --- Meta tag generator ---
tools['meta-tag-generator'] = tool('Generate HTML meta, Open Graph, and Twitter card tags.', [
  field('title', 'Title', ''), text('description', 'Description', 'A short summary of this page.'), field('url', 'Canonical URL', 'https://example.com/'),
  field('image', 'Image URL', 'https://example.com/og.png'), field('siteName', 'Site name', ''), choice('card', 'Twitter card', ['summary_large_image', 'summary', 'app', 'player']),
], v => {
  const linesOut = [];
  const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  if (v.title) linesOut.push(`<title>${esc(v.title)}</title>`, `<meta property="og:title" content="${esc(v.title)}">`, `<meta name="twitter:title" content="${esc(v.title)}">`);
  if (v.description) linesOut.push(`<meta name="description" content="${esc(v.description)}">`, `<meta property="og:description" content="${esc(v.description)}">`, `<meta name="twitter:description" content="${esc(v.description)}">`);
  if (v.url) linesOut.push(`<link rel="canonical" href="${esc(v.url)}">`, `<meta property="og:url" content="${esc(v.url)}">`);
  if (v.image) linesOut.push(`<meta property="og:image" content="${esc(v.image)}">`, `<meta name="twitter:image" content="${esc(v.image)}">`);
  if (v.siteName) linesOut.push(`<meta property="og:site_name" content="${esc(v.siteName)}">`);
  linesOut.push(`<meta property="og:type" content="website">`, `<meta name="twitter:card" content="${esc(v.card)}">`);
  const out = linesOut.join('\n');
  return { text: out, files: [download('meta-tags.html', out + '\n', 'text/html')] };
});

// --- JSON-LD schema generator ---
tools['og-schemas'] = tool('Generate JSON-LD structured data (schema.org) for a page.', [
  choice('schemaType', 'Schema type', ['WebSite', 'Article', 'Person', 'Organization', 'Product', 'Event', 'FAQPage', 'BreadcrumbList']),
  field('name', 'Name / headline', 'LocalKit'), text('description', 'Description', 'Keep your data yours.'), field('url', 'URL', 'https://example.com/'),
], ({ schemaType, name, description, url }) => {
  const data = { '@context': 'https://schema.org', '@type': schemaType, name, description, url };
  if (schemaType === 'Article') data.headline = name;
  if (schemaType === 'FAQPage') data.mainEntity = [{ '@type': 'Question', name: 'What is this?', acceptedAnswer: { '@type': 'Answer', text: description } }];
  if (schemaType === 'BreadcrumbList') data.itemListElement = [{ '@type': 'ListItem', position: 1, name, item: url }];
  const json = JSON.stringify(data, null, 2);
  // Written as \u003c, a < cannot end the script element, and the JSON means the same.
  const out = `<script type="application/ld+json">\n${json.replaceAll('<', '\\u003c')}\n</script>`;
  return { text: out, files: [download('schema.jsonld', json + '\n', 'application/ld+json')] };
});

// --- Safelink decoder ---
tools['safelink-decoder'] = tool('Find the real address in a redirect link from Outlook, Google, Bing, DuckDuckGo or Facebook.', [
  text('input', 'Safelink URL', 'https://www.google.com/url?q=https%3A%2F%2Fexample.com%2Fpage&sa=D'),
], ({ input }) => {
  let current = input.trim();
  const chain = [current];
  for (let depth = 0; depth < 5; depth++) {
    let next = null;
    try {
      const u = new URL(current);
      const host = u.hostname.replace(/^www\./, '');
      const q = u.searchParams;
      if (/(^|\.)google\.(com?\.)?[a-z]{2,3}$/.test(host) && u.pathname === '/url') next = q.get('q') || q.get('url');
      else if (host.endsWith('duckduckgo.com') && u.pathname === '/l/') next = q.get('uddg');
      else if (host === 'facebook.com' && u.pathname === '/l.php') next = q.get('u');
      else if (host.endsWith('bing.com') && u.pathname === '/ck/a') {
        // "a1" and the address in Base64URL, as UTF-8. Its own percent codes are part of the address.
        try {
          next = new TextDecoder('utf-8', { fatal: true }).decode(fromBase64((q.get('u') || '').replace(/^a1/, '')));
          if (/^https?%3a/i.test(next)) next = decodeURIComponent(next);
        } catch { next = null; }
      }
      if (!next) {
        for (const key of ['url', 'u', 'target', 'redirect', 'to', 'dest', 'continue']) {
          const v = q.get(key);
          if (v && /^https?:\/\//i.test(v) && v !== current) { next = v; break; }
        }
      }
    } catch { break; }
    if (!next || next === current) break;
    current = next;
    chain.push(current);
  }
  return {
    text: chain.join('\n→ '),
    stats: { 'Redirects unwrapped': chain.length - 1, Final: current.slice(0, 120) },
  };
});

// --- JSON <-> XML ---
// XML's own white space. Around text it is indentation when it holds a line break, and part of the text when not.
const unindent = value => value.replace(/^[ \t\r\n]+/, space => space.includes('\n') ? '' : space).replace(/(?<![ \t\r\n])[ \t\r\n]+$/, space => space.includes('\n') ? '' : space);
// The text of an element without child elements. CDATA stays as it is, also with text or indentation around it.
function leafText(nodes) {
  if (!nodes.some(node => node.nodeType === Node.CDATA_SECTION_NODE)) return unindent(nodes.map(node => node.data).join(''));
  return nodes.filter(node => node.nodeType === Node.CDATA_SECTION_NODE || !/^[ \t\r]*\n[ \t\r\n]*$/.test(node.data)).map(node => node.data).join('');
}
// `lost` collects what JSON cannot hold.
function xmlToValue(node, lost) {
  // Without inherited names, so that elements such as <constructor> and <__proto__> are ordinary keys.
  const obj = Object.create(null);
  for (const attr of node.attributes) obj['@' + attr.name] = attr.value;
  const attributed = node.attributes.length > 0;
  // The text in front of the first child element, between two of them and after the last one.
  const runs = [[]];
  for (const child of node.childNodes) {
    if (child.nodeType === Node.ELEMENT_NODE) runs.push([]);
    else if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) runs.at(-1).push(child);
    else countNode(child, lost);
  }
  if (!node.children.length) {
    const text = leafText(runs[0]);
    if (!attributed) return text ? autoValue(text) : null;
    if (text) obj['#text'] = autoValue(text);
    return obj;
  }
  let previous;
  const seen = new Set();
  for (const kid of node.children) {
    const key = kid.tagName;
    const val = xmlToValue(kid, lost);
    if (seen.has(key) && previous !== key) lost.order.add(node.tagName);
    seen.add(previous = key);
    if (key in obj) obj[key] = Array.isArray(obj[key]) ? (obj[key].push(val), obj[key]) : [obj[key], val];
    else obj[key] = val;
  }
  const directText = runs.map(run => leafText(run).replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '')).filter(Boolean).join(' ');
  if (directText) {
    obj['#text'] = autoValue(directText);
    lost.mixed.add(node.tagName);
  }
  return obj;
}
function countNode(node, lost) {
  if (node.nodeType === Node.COMMENT_NODE) lost.comments++;
  else if (node.nodeType === Node.PROCESSING_INSTRUCTION_NODE) lost.instructions++;
}
// A number only where JSON writes the same digits back, so that 007, 1.10, -0 and long IDs stay text.
const autoValue = s => {
  if (s === 'true') return true;
  if (s === 'false') return false;
  const exact = /^-?\d+(\.\d+)?$/.test(s) && String(Number(s)) === s && (s.includes('.') || Number.isSafeInteger(Number(s)));
  return exact ? Number(s) : s;
};
const elements = names => listNames([...names].map(name => `<${name}>`));
tools['xml-to-json'] = tool('Convert XML to JSON (attributes become @name keys).', [
  text('input', 'XML', '<person id="1"><name>Ada</name><tags><tag>x</tag><tag>y</tag></tags></person>'),
], async ({ input }) => {
  await needConfigText();
  const doc = new DOMParser().parseFromString(input, 'text/xml');
  const err = doc.querySelector('parsererror');
  if (err) throw new Error('XML parse error: ' + err.textContent.slice(0, 200));
  const lost = { comments: 0, instructions: 0, mixed: new Set(), order: new Set() };
  for (const node of doc.childNodes) countNode(node, lost);
  const data = Object.create(null);
  data[doc.documentElement.tagName] = xmlToValue(doc.documentElement, lost);
  const note = joinNotes(
    lost.mixed.size && `Text stood between elements in ${elements(lost.mixed)}. JSON cannot keep its place, so the pieces were joined in "#text".`,
    lost.order.size && `JSON puts elements with the same name into one list, so their order among other elements in ${elements(lost.order)} is not kept.`,
    commentNote(lost.comments, 'JSON'),
    lost.instructions && `Processing instructions were left out: ${lost.instructions}.`,
  );
  return { tree: data, text: pretty(data), files: [download('data.json', pretty(data), 'application/json')], note };
});
// --- JSON to XML ---
// The characters of XML 1.0 names, without the colon that separates a namespace prefix. Of these, only letters, marks,
// digits and . _ - · are kept: many readers follow an older edition of XML, which refuses symbols and emoji in names.
const NAME_START = String.raw`A-Z_a-z\xC0-\xD6\xD8-\xF6\xF8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD`;
const NAME_CHAR = new RegExp(`^(?=[\\p{L}\\p{M}\\p{Nd}._·-])[${NAME_START}\\-.0-9\\xB7\\u0300-\\u036F\\u203F-\\u2040]$`, 'u');
const STARTS_NAME = new RegExp(`^(?=[\\p{L}_])[${NAME_START}]`, 'u');
// Characters that XML cannot hold at all, not even written as &#1;.
const NOT_XML = /[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]|\p{Surrogate}/u;
const PLAIN_NAME = /^[A-Za-z_][\w.-]*$/;
const localName = part => {
  if (PLAIN_NAME.test(part)) return part;
  const name = Array.from(part, char => NAME_CHAR.test(char) ? char : '_').join('');
  return STARTS_NAME.test(name) ? name : '_' + name;
};
// 'soap:Body' keeps its colon where the prefix is declared. Parsers refuse a prefix that is not.
function xmlName(raw, prefixes) {
  const parts = raw.split(':');
  return parts.length === 2 && prefixes.has(parts[0]) && parts.every(part => localName(part) === part) ? raw : localName(raw.replaceAll(':', '_'));
}
const XML_NS = 'http://www.w3.org/XML/1998/namespace', XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
// The prefix that an attribute declares ('' for the default namespace), or null when it is no declaration.
const declares = name => name === 'xmlns' ? '' : name.startsWith('xmlns:') ? name.slice(6) : null;
// Declarations that parsers refuse: an empty address behind a prefix, the prefix xmlns, and the two reserved
// addresses, except the first one behind the prefix xml.
function refused(name, value) {
  const prefix = declares(name);
  if (prefix === null || value === null || isNested(value)) return false;
  const address = String(value);
  return prefix === 'xmlns' || address === XMLNS_NS || (prefix === 'xml') !== (address === XML_NS) || prefix !== '' && !address;
}
// The namespace prefixes that an element declares itself, with their addresses.
const declarations = value => new Map(!isNested(value) || Array.isArray(value) ? [] : Object.entries(value)
  .filter(([key, item]) => key.startsWith('@xmlns:') && item !== null && !isNested(item) && !refused(key.slice(1), item))
  .map(([key, item]) => [key.slice(7), String(item)]));
// For the name of an element, or of each element of a list: only what every one of them declares.
function declaredByAll(value) {
  const [first = new Map(), ...rest] = (Array.isArray(value) ? value : [value]).map(declarations);
  return first.size ? new Map([...first].filter(([prefix]) => rest.every(own => own.has(prefix)))) : first;
}
const withPrefixes = (outer, own) => own.size ? new Map([...outer, ...own]) : outer;
// The XML name of each [key, value]. Keys that are names already keep theirs, so a changed one never takes their place.
function xmlNames(entries, prefixes, renamed, nameOf = (key, value) => key.includes(':') ? xmlName(key, withPrefixes(prefixes, declaredByAll(value))) : localName(key)) {
  const names = new Map(entries.map(([key, value]) => [key, nameOf(key, value)]));
  const used = new Set([...names].filter(([key, name]) => key === name).map(([key]) => key));
  // The next number to try for each name, so that thousands of keys with one name are not counted through again.
  const next = new Map();
  for (const [key, name] of names) {
    if (name === key) continue;
    let free = name;
    if (used.has(free)) {
      let n = next.get(name) || 2;
      while (used.has(free = `${name}_${n}`)) n++;
      next.set(name, n + 1);
    }
    used.add(free);
    names.set(key, free);
    renamed.set(key, free);
  }
  return names;
}
// The XML names of an element's attributes. A declaration that parsers refuse keeps its value as an ordinary
// attribute. Two prefixes for one address make p:a and q:a the same attribute, so the second one loses its colon.
function attributeXmlNames(attributes, prefixes, renamed) {
  if (!attributes.length) return new Map();
  const scope = new Map([...prefixes, ['xmlns', XMLNS_NS]]);
  const names = xmlNames(attributes, scope, renamed, (name, value) => {
    if (!refused(name, value)) return xmlName(name, scope);
    const plain = localName(name.replaceAll(':', '_'));
    return plain === 'xmlns' ? '_xmlns' : plain;
  });
  const taken = new Set(names.values()), written = new Set();
  for (const [key, name] of names) {
    const [prefix, local] = name.split(':');
    if (!local || prefix === 'xmlns') continue;
    const expanded = JSON.stringify([scope.get(prefix), local]);
    if (!written.has(expanded)) { written.add(expanded); continue; }
    let free = `${prefix}_${local}`;
    for (let n = 2; taken.has(free); n++) free = `${prefix}_${local}_${n}`;
    taken.add(free);
    names.set(key, free);
    renamed.set(key, free);
  }
  return names;
}
const NEEDS_NO_ESCAPE = /^[\w .,:;/+()-]*$/;
function escapeXml(value, place, attribute) {
  const string = String(value);
  if (typeof value === 'number' || NEEDS_NO_ESCAPE.test(string)) return string;
  const bad = NOT_XML.exec(string);
  if (bad) throw new Error(`XML cannot hold the character U+${bad[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}, found in ${place()}. Remove it and convert again.`);
  // A reader turns line breaks and tabs in attributes into spaces, and \r in text into \n, unless written as numbers.
  return string.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    .replace(attribute ? /[\t\n\r]/g : /\r/g, char => `&#${char.charCodeAt(0)};`);
}
// An element for each value, several for a list. `name` is already an XML name. The lists and objects that are being
// written wait in `open`, and not in calls of this function, so that deeply nested data does not exceed the depth a
// browser allows. Places such as $.item[3].name are only put together where a message or a nested value needs them.
function valueToXml(name, value, state, path, prefixes) {
  const blocks = [], open = [{ names: [name], items: [value], at: 0, depth: 0, prefixes, end: '', place: () => path }];
  let lines = [], length = 0;
  const write = line => {
    lines.push(line);
    length += line.length;
    // Joined text takes far less memory than its many short pieces, and less time to clear away.
    if (lines.length === 256) { blocks.push(lines.join('\n')); lines = []; }
    if (length > 5e8) throw new Error('The XML would have more than 500 million characters, which is more than a browser can hold. Deeply nested data takes this much because each level is indented. Convert an inner part on its own.');
  };
  while (open.length) {
    const from = open.at(-1), i = from.at++, { depth, prefixes, place } = from;
    if (i === from.items.length) { open.pop(); if (from.end) write(from.end); continue; }
    // A list in a list keeps its bounds: each inner list is one element that holds <item> elements.
    const name = from.list ?? from.names[i], value = from.list && Array.isArray(from.items[i]) ? { item: from.items[i] } : from.items[i], pad = '  '.repeat(depth);
    if (Array.isArray(value)) {
      const path = place(i);
      if (value.length) open.push({ list: name, items: value, at: 0, depth, prefixes, end: '', place: n => `${path}[${n}]` }); else state.empty.push(path);
      continue;
    }
    if (value === null || value === undefined) { write(`${pad}<${name}/>`); continue; }
    if (typeof value !== 'object' || !isNested(value)) { write(`${pad}<${name}>${escapeXml(value, () => place(i))}</${name}>`); continue; }
    // The place of most objects is never asked for.
    let known = null;
    const path = { toString: () => known ??= place(i) }, attributes = [];
    let keys = Object.keys(value);
    // Most objects have neither attributes nor text of their own, which saves much time for large files.
    if (keys.some(key => key[0] === '@' || key === '#text')) {
      for (const key of keys) if (key[0] === '@') attributes.push([key, value[key]]);
      keys = keys.filter(key => key[0] !== '@' && key !== '#text');
    }
    const scope = attributes.length ? withPrefixes(prefixes, declarations(value)) : prefixes;
    // Attributes with null are not written, so they take no name.
    const attributeNames = attributes.length && attributeXmlNames(attributes.filter(([, item]) => item !== null).map(([key, item]) => [key.slice(1), item]), scope, state.renamed);
    const childNames = keys.every(key => PLAIN_NAME.test(key)) ? null : xmlNames(keys.map(key => [key, value[key]]), scope, state.renamed);
    let attrs = '';
    for (const [key, item] of attributes) {
      if (isNested(item)) throw new Error(`The attribute ${path}.${key} holds an object or a list. An XML attribute holds only text.`);
      if (item === null) state.nulls.push(`${path}.${key}`);
      else attrs += ` ${attributeNames.get(key.slice(1))}="${escapeXml(item, () => `${path}.${key}`, true)}"`;
    }
    const text = Object.hasOwn(value, '#text') ? value['#text'] : null;
    if (isNested(text)) throw new Error(`${path}.#text holds an object or a list. It must be text.`);
    const start = `${pad}<${name}${attrs}>${text === null ? '' : escapeXml(text, () => `${path}.#text`)}`;
    // Nothing is written for an empty list, so an element with nothing else closes on the same line.
    const filled = keys.some(key => !Array.isArray(value[key]) || value[key].length);
    write(filled ? start : `${start}</${name}>`);
    // Values and lists of values are written here, which takes much less time than another round for each. The first
    // child that holds objects, and all behind it, wait in `open`.
    const names = childNames ? keys.map(key => childNames.get(key)) : keys, inner = pad + '  ', end = filled ? `${pad}</${name}>` : '';
    let n = 0;
    for (; n < keys.length; n++) {
      const child = value[keys[n]], childName = names[n];
      if (child === null) write(`${inner}<${childName}/>`);
      else if (typeof child !== 'object') write(`${inner}<${childName}>${escapeXml(child, () => `${path}.${keys[n]}`)}</${childName}>`);
      else if (Array.isArray(child) && child.length && child.every(item => item !== null && typeof item !== 'object')) child.forEach((item, at) => write(`${inner}<${childName}>${escapeXml(item, () => `${path}.${keys[n]}[${at}]`)}</${childName}>`));
      else break;
    }
    if (n === keys.length) { if (end) write(end); continue; }
    open.push({ names, items: keys.map(key => value[key]), at: n, depth: depth + 1, prefixes: scope, end, place: n => `${path}.${keys[n]}` });
  }
  if (lines.length) blocks.push(lines.join('\n'));
  return blocks.join('\n');
}
tools['json-to-xml'] = tool('Convert JSON to pretty XML (use @name keys for attributes, #text for text).', [
  text('input', 'JSON', '{"person":{"@id":"1","name":"Ada"}}'), field('root', 'Root element (when JSON is not an object with one key)', 'root'),
], withRepeatedNote(async ({ input, root }) => {
  await needConfigText();
  // Numbers are written as they were typed, so that 1.50 and very long ones keep all their digits.
  let data = parseJSON(input, { written: true });
  const keys = isNested(data) && !Array.isArray(data) ? Object.keys(data) : [];
  // One key names the root element, unless it is an attribute or text, or a list that needs several elements.
  const single = keys.length === 1 && keys[0] !== '#text' && !keys[0].startsWith('@') && !(Array.isArray(data[keys[0]]) && data[keys[0]].length !== 1);
  const state = { renamed: new Map(), empty: [], nulls: [] };
  const key = single ? keys[0] : root.trim() || 'root';
  if (single) data = [data[key]].flat(1)[0];
  // A list directly in the root element, or at the top, has no name for its elements: each becomes an <item>.
  if (Array.isArray(data)) {
    if (!data.length) state.empty.push(single ? key : 'the list');
    data = data.length ? { item: data } : {};
  }
  const prefixes = new Map([['xml', XML_NS]]);
  const name = xmlNames([[key, data]], prefixes, state.renamed).get(key);
  const xml = valueToXml(name, data, state, single ? key : '$', prefixes);
  const out = `<?xml version="1.0" encoding="UTF-8"?>\n${xml}\n`;
  const note = joinNotes(
    state.renamed.size && `XML does not allow these keys as they are, so they were changed: ${listNames([...state.renamed].map(([from, to]) => `${JSON.stringify(from)} to ${to}`))}.`,
    state.empty.length && `XML has no empty list, so nothing was written for: ${listNames(state.empty)}.`,
    state.nulls.length && `An XML attribute cannot be null, so these were left out: ${listNames(state.nulls)}.`,
  );
  return { text: out, files: [download('data.xml', out, 'text/xml')], note };
}));

// --- TOML <-> YAML and YAML outline ---
tools['toml-to-yaml'] = tool('Convert TOML to YAML.', [
  text('input', 'TOML', '[owner]\nname = "Ada"\n'),
], async ({ input }) => {
  await needConfigText();
  // Refuses days that do not exist, which the reader takes for days of the next month.
  const parsed = await readTOML(input), { comments } = formatTOML(input);
  // Times of day are text: unquoted, readers of YAML 1.1 take 12:30:00 for a number.
  const dated = text => /^\d{4}-/.test(text) ? new YAMLText(text) : text;
  const forYAML = value => {
    // Whole numbers arrive as BigInt, so a Number is a decimal. YAML would read 1 as a whole number.
    if (Number.isInteger(value)) return new YAMLText(yamlDecimal(value));
    if (value instanceof ExactNumber) return isTime(value) ? dated(value.text) : value;
    if (Array.isArray(value)) return value.map(forYAML);
    if (value instanceof Date) return dated(value.toISOString());
    if (!isNested(value)) return value;
    return objectFrom(Object.entries(value).map(([key, item]) => [key, forYAML(item)]));
  };
  const out = await writeYAML(forYAML(parsed));
  return { text: out, files: [download('data.yaml', out, 'text/yaml')], note: leftOutComments(comments) };
});
const leftOutComments = count => count ? `${count} ${count === 1 ? 'comment was' : 'comments were'} left out.` : undefined;
tools['yaml-to-toml'] = tool('Convert YAML to TOML (tables and scalars only).', [
  text('input', 'YAML', 'owner:\n  name: Ada\nport: 8080\n'),
], async ({ input }) => {
  await needConfigText();
  const [{ stringify }, { values, tags, padded }] = await Promise.all([import('smol-toml'), readYAMLValues(input)]);
  if (values.length > 1) throw new Error(`This YAML has ${values.length} documents, and a TOML file holds one. Convert one at a time.`);
  const [value] = values;
  if (!isNested(value) || Array.isArray(value) || value instanceof Set || value instanceof Date || value instanceof Uint8Array) throw new Error('Enter YAML with names and values, such as port: 8080. A TOML file cannot hold a list or a single value on its own.');
  const { data, missing, texts, inexact, binary, finish } = dataToTOML(value);
  const out = finish(stringify(data, { numbersAsFloat: true }));
  const note = joinNotes(
    missing.length && `TOML has no null, so these keys were left out: ${listNames(missing)}.`,
    texts.length && `Whole numbers of more than 64 bits do not fit into TOML and were written as text: ${listNames(texts)}.`,
    inexact.length && `TOML cannot hold every digit of these values, so they were written as text: ${listNames(inexact)}.`,
    binary.length && `TOML has no binary data, so it was written as Base64 text: ${listNames(binary)}.`,
    leadingZeros(padded),
    tags.length && `These YAML tags were left out, and their values kept as they stand: ${listNames(tags)}.`,
    leftOutComments(await countYAMLComments(input)),
  );
  return { text: out, files: [download('data.toml', out, 'text/plain')], note };
});
tools['yaml-outline'] = tool('Show a YAML document as an indented outline of keys, types, and counts.', [
  text('input', 'YAML', 'server:\n  host: example.com\n  ports: [80, 443]\nusers:\n  - name: Ada\n'),
], async ({ input }) => {
  await needConfigText();
  const documents = shortIntegers((await readYAMLValues(input)).values);
  const outLines = [], parents = new Set();
  // Line breaks in a text would break the outline, so such a text is shown in quotes.
  const show = value => {
    if (value instanceof Date) return value.toISOString();
    if (value instanceof Uint8Array) return `binary data, ${value.length} ${value.length === 1 ? 'byte' : 'bytes'}`;
    return typeof value === 'string' && /[\r\n]/.test(value) ? JSON.stringify(value) : String(value);
  };
  // Lists and names with values. A date, bytes and a long number are single values.
  const nested = value => isNested(value) && !(value instanceof Date || value instanceof Uint8Array);
  const plain = value => value instanceof Set ? [...value] : value instanceof Map ? objectFrom([...value]) : value;
  const walk = (node, indent, label) => {
    const pad = '  '.repeat(indent), value = plain(node);
    if (parents.has(node)) outLines.push(`${pad}${label}: (refers to itself)`);
    else if (Array.isArray(value)) {
      parents.add(node);
      outLines.push(`${pad}${label}: list (${value.length})`);
      value.slice(0, 50).forEach((v, i) => {
        if (nested(v)) walk(v, indent + 1, `[${i}]`);
        else outLines.push(`${'  '.repeat(indent + 1)}[${i}] ${show(v)}`);
      });
      if (value.length > 50) outLines.push(`${pad}  … and ${value.length - 50} more`);
      parents.delete(node);
    } else if (nested(value)) {
      parents.add(node);
      outLines.push(indent ? `${pad}${label}:` : label);
      for (const [k, v] of Object.entries(value)) {
        if (nested(v)) walk(v, indent + 1, k);
        else outLines.push(`${'  '.repeat(indent + 1)}${k}: ${show(v)}`);
      }
      parents.delete(node);
    } else {
      outLines.push(`${pad}${label}: ${show(value)}`);
    }
  };
  const outline = data => {
    if (nested(data) && !Array.isArray(data)) {
      for (const [k, v] of Object.entries(plain(data))) {
        parents.add(data);
        if (nested(v)) walk(v, 0, k);
        else outLines.push(`${k}: ${show(v)}`);
      }
      parents.clear();
    } else walk(data, 0, 'document');
  };
  if (documents.length < 2) outline(documents.length ? documents[0] : null);
  else documents.forEach((data, i) => { outLines.push(`document ${i + 1}`); outline(data); });
  const out = outLines.join('\n');
  return { text: out, files: [download('yaml-outline.txt', out + '\n', 'text/plain')] };
});
// Bytes written as hex: "de ad", "0xDE, 0xA", "\\xde\\xad" or "de:ad". Anything else is refused.
function hexBytes(input) {
  const tokens = input.replace(/\\x/gi, ' $&').replace(/(?<![0-9a-z])0x/gi, ' $&').split(/[\s,;:_.|'"<>()[\]{}-]+/).filter(Boolean);
  return Uint8Array.from(tokens.flatMap(token => {
    const [, prefix, digits] = /^(0x|\\x)?([0-9a-f]+)$/i.exec(token) || [];
    // Only a prefix says that 0xA is the byte 0A. Without one a lost digit would shift all that follows.
    if (!digits || digits.length % 2 && !prefix) throw new Error(digits ? `"${token}" has an odd number of hex digits. Write two digits for every byte.` : `"${token.slice(0, 20)}" is not hex. Use the digits 0-9 and A-F, with or without 0x.`);
    if (prefix === '\\x' && digits.length > 2) throw new Error(`"${token.slice(0, 20)}" has more than two digits after \\x. Write each byte as \\x and two digits.`);
    return (digits.length % 2 ? '0' + digits : digits).match(/../g).map(pair => Number.parseInt(pair, 16));
  }));
}
tools['hexdump-viewer'] = tool('Show text or a hex string as a hex dump with offsets, hex bytes and an ASCII column.', [
  text('input', 'Text or hex', 'Hello, hexdump!'), choice('mode', 'Input is', ['Text bytes', 'Hex bytes']),
  number('perLine', 'Bytes per line', 16, { min: 1, max: 64 }),
], ({ input, mode, perLine }) => {
  // A recipe or link can hold any number, and 0 would never reach the end.
  if (!Number.isInteger(perLine) || perLine < 1 || perLine > 64) throw new Error('Bytes per line must be a whole number from 1 to 64.');
  const bytes = mode === 'Hex bytes' ? hexBytes(String(input)) : utf8(String(input));
  if (!bytes.length) throw new Error(mode === 'Hex bytes' ? 'Enter hexadecimal bytes.' : 'Nothing to dump.');
  const rows = [];
  for (let offset = 0; offset < bytes.length; offset += perLine) {
    const slice = bytes.subarray(offset, offset + perLine);
    const hexPart = [...slice].map(b => b.toString(16).padStart(2, '0')).join(' ');
    const pad = slice.length < perLine ? ' '.repeat((perLine - slice.length) * 3) : '';
    const ascii = [...slice].map(b => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join('');
    rows.push(`${offset.toString(16).padStart(8, '0')}  ${hexPart}${pad}  |${ascii}|`);
  }
  return { text: rows.join('\n'), stats: { Bytes: bytes.length, Lines: rows.length } };
});
