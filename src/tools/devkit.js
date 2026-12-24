import { text, field, files, number, choice, color, toggle, tool, download, pretty, lines, utf8, toBase64, asHex, randomInt, fromBase64, dayExists } from './schema.js';
import { parseJSON, stringifyJSON, isNested, readYAMLStream, shortIntegers, ExactNumber, exactNumber } from '../shared/numbers.js';
import { cronFields, formatIPv6, readCidr, readCronField, readIPv4 } from '../shared/readers.js';
import { commentNote, joinNotes, listNames, countYAMLComments, dataToTOML, formatTOML } from '../shared/config-text.js';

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
};
tools['ascii-art'] = tool('Draw text as block-letter banner art.', [
  text('input', 'Text', 'HELLO'), choice('mode', 'Mode', ['Blocks', 'Hashes']),
], ({ input, mode }) => {
  const renderLine = line => {
    const glyphs = [...line.toUpperCase()].map(ch => FONT[ch] || FONT['?']);
    const rows = [];
    for (let r = 0; r < 5; r++) rows.push(glyphs.map(g => g[r]).join(' '));
    const sub = mode === 'Blocks' ? '█' : '#';
    return rows.map(row => row.replaceAll('#', sub).replaceAll('.', ' ').trimEnd()).join('\n');
  };
  const out = lines(input).map(renderLine).join('\n\n');
  return { text: out, files: [download('ascii-art.txt', out + '\n', 'text/plain')] };
});

// --- Basic auth header ---
tools['basic-auth-header'] = tool('Build an HTTP Basic authorization header from a username and password.', [
  // Empty, because a password that shows as dots and was never typed would go into the header unnoticed.
  field('username', 'Username', 'user'), field('password', 'Password', '', 'password'),
], ({ username, password }) => {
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
], v => {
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
  number('distance', 'Distance', 120), choice('distanceUnit', 'Distance unit', ['km', 'miles']),
  number('speed', 'Speed', 80), choice('speedKind', 'Speed entered as', ['Speed (km/h or mph)', 'Pace (min per km or mile)']),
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

const IBAN_LENGTHS = { AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22, DJ: 27, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27, GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20, MC: 27, MD: 24, ME: 22, MK: 19, MR: 27, MT: 31, MU: 30, NL: 18, NO: 15, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, RU: 33, SA: 24, SC: 31, SE: 24, SG: 27, SI: 19, SK: 24, SM: 27, ST: 25, SV: 28, TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20 };
tools['iban-validator'] = tool('Validate an IBAN with the mod-97 check and show its parts.', [
  text('input', 'IBAN', 'DE89370400440532013000'),
], ({ input }) => {
  const iban = input.replaceAll(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban)) throw new Error('An IBAN is two country letters, two check digits, then the account part.');
  const country = iban.slice(0, 2), expected = IBAN_LENGTHS[country];
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let mod = 0;
  for (const ch of rearranged) {
    const digits = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const dgt of digits) mod = (mod * 10 + Number(dgt)) % 97;
  }
  const valid = mod === 1 && (!expected || iban.length === expected);
  const formatted = iban.replace(/(.{4})/g, '$1 ').trim();
  return {
    text: `${formatted}\n\nCountry: ${country}\nCheck digits: ${iban.slice(2, 4)}\nBBAN: ${iban.slice(4)}\nLength: ${iban.length}${expected ? ` (expected ${expected} for ${country})` : ''}\nMod-97: ${valid && (!expected || iban.length === expected) ? 'valid' : 'invalid'}`,
    stats: { Valid: valid ? 'Yes' : 'No', Country: country, Length: iban.length },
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
tools['ipv4-range-expander'] = tool('Expand an IPv4 CIDR or start-end range into individual addresses.', [
  text('input', 'CIDR or range', '192.168.1.0/30'),
], ({ input }) => {
  const { start, end } = ipv4Span(input.trim());
  const count = Number(end - start) + 1;
  if (count > 65536) throw new Error(`That range has ${count.toLocaleString()} addresses. Narrow it to 65,536 or fewer.`);
  const out = [];
  for (let n = Number(start); n <= Number(end); n++) out.push(intToIpv4(n));
  return { text: out.join('\n'), files: [download('ipv4-range.txt', out.join('\n') + '\n', 'text/plain')], stats: { Addresses: count, First: out[0], Last: out[out.length - 1] } };
});

// --- IPv6 ULA generator ---
tools['ipv6-ula-generator'] = tool('Generate random IPv6 Unique Local Addresses (fd00::/8).', [
  choice('prefixBits', 'Generated prefix length', ['48', '56', '64']), number('count', 'How many', 5, { min: 1, max: 100 }),
], ({ prefixBits, count }) => {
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
tools['math-evaluator'] = tool('Evaluate an arithmetic expression safely (no code execution).', [
  text('input', 'Expression', '(1.25 + 2.75) * 3 ^ 2 - sqrt(16)'),
], ({ input }) => {
  const tokens = [];
  const src = String(input);
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      let j = i; while (j < src.length && /[0-9.]/.test(src[j])) j++;
      if (src[j] === 'e' || src[j] === 'E') { let k = j + 1; if (src[k] === '+' || src[k] === '-') k++; if (/[0-9]/.test(src[k] || '')) { while (k < src.length && /[0-9]/.test(src[k])) k++; j = k; } }
      tokens.push({ t: 'num', v: Number(src.slice(i, j)) }); i = j; continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i; while (j < src.length && /[a-zA-Z0-9_]/.test(src[j])) j++;
      tokens.push({ t: 'name', v: src.slice(i, j).toLowerCase() }); i = j; continue;
    }
    if ('+-*/%^(),'.includes(ch)) { tokens.push({ t: ch }); i++; continue; }
    throw new Error(`Unexpected character "${ch}".`);
  }
  tokens.push({ t: 'end' });
  let pos = 0;
  const peek = () => tokens[pos];
  const FUNCS = {
    sqrt: Math.sqrt, abs: Math.abs, sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
    ln: Math.log, log: Math.log10, log2: Math.log2, exp: Math.exp, floor: Math.floor, ceil: Math.ceil, round: Math.round,
    min: Math.min, max: Math.max, pow: Math.pow,
  };
  const CONSTS = { pi: Math.PI, e: Math.E, tau: Math.PI * 2 };
  function parseExpr() {
    let v = parseTerm();
    while (peek().t === '+' || peek().t === '-') { const op = tokens[pos++].t; const r = parseTerm(); v = op === '+' ? v + r : v - r; }
    return v;
  }
  function parseTerm() {
    let v = parseUnary();
    while (peek().t === '*' || peek().t === '/' || peek().t === '%') { const op = tokens[pos++].t; const r = parseUnary(); v = op === '*' ? v * r : op === '/' ? v / r : v % r; }
    return v;
  }
  function parseUnary() {
    if (peek().t === '-') { pos++; return -parseUnary(); }
    if (peek().t === '+') { pos++; return parseUnary(); }
    return parsePower();
  }
  function parsePower() {
    const base = parseAtom();
    if (peek().t === '^') { pos++; return Math.pow(base, parseUnary()); }
    return base;
  }
  function parseAtom() {
    const tok = tokens[pos++];
    if (tok.t === 'num') return tok.v;
    if (tok.t === '(') { const v = parseExpr(); if (peek().t !== ')') throw new Error('Missing closing parenthesis.'); pos++; return v; }
    if (tok.t === 'name') {
      if (peek().t === '(') {
        pos++;
        const args = [];
        if (peek().t !== ')') { args.push(parseExpr()); while (peek().t === ',') { pos++; args.push(parseExpr()); } }
        if (peek().t !== ')') throw new Error('Missing closing parenthesis.');
        pos++;
        const fn = FUNCS[tok.v];
        if (!fn) throw new Error(`Unknown function ${tok.v}().`);
        return fn(...args);
      }
      if (tok.v in CONSTS) return CONSTS[tok.v];
      throw new Error(`Unknown name ${tok.v}.`);
    }
    throw new Error('Unexpected token in expression.');
  }
  const value = parseExpr();
  if (peek().t !== 'end') throw new Error('Trailing characters after the expression.');
  if (!Number.isFinite(value)) throw new Error('The expression does not produce a finite number.');
  return { text: `${src.trim()} = ${value}`, stats: { Result: value } };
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
tools['safelink-decoder'] = tool('Unwrap redirect ("safelink") URLs from Google, Bing, DuckDuckGo, and Facebook.', [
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
const unindent = value => value.replace(/^[ \t\r\n]+/, space => space.includes('\n') ? '' : space).replace(/[ \t\r\n]+$/, space => space.includes('\n') ? '' : space);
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
], ({ input }) => {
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
const localName = part => {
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
function xmlNames(entries, prefixes, renamed, nameOf = (key, value) => xmlName(key, withPrefixes(prefixes, declaredByAll(value)))) {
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
function escapeXml(value, path, attribute) {
  const string = String(value);
  const bad = NOT_XML.exec(string);
  if (bad) throw new Error(`XML cannot hold the character U+${bad[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}, found in ${path}. Remove it and convert again.`);
  // A reader turns line breaks and tabs in attributes into spaces, and \r in text into \n, unless written as numbers.
  return string.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    .replace(attribute ? /[\t\n\r]/g : /\r/g, char => `&#${char.charCodeAt(0)};`);
}
// An element for each value, several for a list. `name` is already an XML name.
function valueToXml(name, value, depth, state, path, prefixes) {
  const pad = '  '.repeat(depth);
  if (Array.isArray(value)) {
    if (!value.length) state.empty.push(path);
    // A list in a list keeps its bounds: each inner list is one element that holds <item> elements.
    return value.flatMap((item, i) => valueToXml(name, Array.isArray(item) ? { item } : item, depth, state, `${path}[${i}]`, prefixes) || []).join('\n');
  }
  if (value === null || value === undefined) return `${pad}<${name}/>`;
  if (!isNested(value)) return `${pad}<${name}>${escapeXml(value, path)}</${name}>`;
  const entries = Object.entries(value);
  const attributes = entries.filter(([key]) => key.startsWith('@')), children = entries.filter(([key]) => key !== '#text' && !key.startsWith('@'));
  const scope = withPrefixes(prefixes, declarations(value));
  // Attributes with null are not written, so they take no name.
  const attributeNames = attributeXmlNames(attributes.filter(([, item]) => item !== null).map(([key, item]) => [key.slice(1), item]), scope, state.renamed);
  const childNames = xmlNames(children, scope, state.renamed);
  let attrs = '', body = '';
  for (const [key, item] of attributes) {
    if (isNested(item)) throw new Error(`The attribute ${path}.${key} holds an object or a list. An XML attribute holds only text.`);
    if (item === null) state.nulls.push(`${path}.${key}`);
    else attrs += ` ${attributeNames.get(key.slice(1))}="${escapeXml(item, `${path}.${key}`, true)}"`;
  }
  const text = Object.hasOwn(value, '#text') ? value['#text'] : null;
  if (isNested(text)) throw new Error(`${path}.#text holds an object or a list. It must be text.`);
  const content = text === null ? '' : escapeXml(text, `${path}.#text`);
  for (const [key, item] of children) {
    const xml = valueToXml(childNames.get(key), item, depth + 1, state, `${path}.${key}`, scope);
    if (xml) body += '\n' + xml;
  }
  return body ? `${pad}<${name}${attrs}>${content}${body}\n${pad}</${name}>` : `${pad}<${name}${attrs}>${content}</${name}>`;
}
tools['json-to-xml'] = tool('Convert JSON to pretty XML (use @name keys for attributes, #text for text).', [
  text('input', 'JSON', '{"person":{"@id":"1","name":"Ada"}}'), field('root', 'Root element (when JSON is not an object with one key)', 'root'),
], ({ input, root }) => {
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
  const xml = valueToXml(name, data, 0, state, single ? key : '$', prefixes);
  const out = `<?xml version="1.0" encoding="UTF-8"?>\n${xml}\n`;
  const note = joinNotes(
    state.renamed.size && `XML does not allow these keys as they are, so they were changed: ${listNames([...state.renamed].map(([from, to]) => `${JSON.stringify(from)} to ${to}`))}.`,
    state.empty.length && `XML has no empty list, so nothing was written for: ${listNames(state.empty)}.`,
    state.nulls.length && `An XML attribute cannot be null, so these were left out: ${listNames(state.nulls)}.`,
  );
  return { text: out, files: [download('data.xml', out, 'text/xml')], note };
});

// --- TOML <-> YAML and YAML outline ---
// TOML times with more digits than the milliseconds of a Date, outside texts and comments.
const LONG_TIME = /("""(?:[^\\]|\\[^])*?"{3,5}|'''[^]*?'{3,5}|"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|#[^\n]*)|(?<![\w-])(\d{4}-\d\d-\d\d[Tt ])?(\d\d:\d\d:\d\d\.\d{4,})([Zz]|[+-]\d\d:\d\d)?/g;
// A TOML decimal that is written without a point, such as 1.0 or 5e22. YAML would read it as a whole number, and
// readers of YAML 1.1 would read 5e+22 as text.
class Decimal { constructor(number) { this.number = number; } }
const decimalTag = { identify: value => value instanceof Decimal, default: true, tag: 'tag:yaml.org,2002:float', test: /^-?\d+\.0(e[-+]\d+)?$/, resolve: Number, stringify: ({ value: { number } }) => (Object.is(number, -0) ? '-0' : String(number)).replace(/(?=e)|$/, '.0') };
// A date or date-time, written without quotes so that it stays one for readers that know dates.
class Stamp { constructor(text) { this.text = text; } }
const stampTag = { identify: value => value instanceof Stamp, default: true, tag: 'tag:yaml.org,2002:timestamp', test: /^\d{4}-\d\d-\d\d(T[\d:.]+(Z|[+-]\d\d:\d\d)?)?$/, resolve: String, stringify: ({ value }) => value.text };
// Times of day are text: unquoted, readers of YAML 1.1 take 12:30:00 for a number.
const dated = text => /^\d{4}-/.test(text) ? new Stamp(text) : text;
// TOML decimals with more digits than a Number holds, in the place of a value, outside texts and comments.
const LONG_DECIMAL = /("""(?:[^\\]|\\[^])*?"{3,5}|'''[^]*?'{3,5}|"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|#[^\n]*)|(?<=[=[,]\s*)[+-]?\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?(?![\w.:+-])(?!\s*=)/g;
// The digits as they were typed, with the point and the signed exponent that readers of YAML 1.1 need.
const longDecimal = text => new Stamp(text.replace(/^\+/, '').replace(/^(-?\d+)(?=[eE]|$)/, '$1.0').replace(/[eE](?=\d)/, 'e+'));
// Text that readers of YAML 1.1 refuse or change unless it is in double quotes: the signs = and <<, a tab in text of
// one line, and control characters and line separators, which are also written as \u escapes.
const NOT_PRINTED = /[\x7F-\x9F\u2028\u2029\uFFFE\uFFFF]/g;
const needsQuotes = value => value === '=' || value === '<<' || value.search(NOT_PRINTED) >= 0 || value.includes('\t') && !value.includes('\n');
tools['toml-to-yaml'] = tool('Convert TOML to YAML.', [
  text('input', 'TOML', '[owner]\nname = "Ada"\n'),
], async ({ input }) => {
  const [{ parse }, { Document, visit }] = await Promise.all([import('smol-toml'), import('yaml')]);
  const options = { integersAsBigInt: true };
  let parsed = parse(input, options);
  // Refuses days that do not exist, which the reader above takes for days of the next month.
  const { comments } = formatTOML(input);
  // Times and decimals that the reader would cut short are set aside and put back into the result as typed.
  const mark = '#' + Math.random().toString(36).slice(2) + ':', kept = [];
  const keep = value => `"${mark}${kept.push(value) - 1}"`;
  const source = input
    .replace(LONG_TIME, (all, other, date = '', time, zone = '') => other ? all : keep(dated((date && date.slice(0, 10) + 'T') + time + zone.toUpperCase())))
    .replace(LONG_DECIMAL, (all, other) => {
      const typed = all.replaceAll('_', '');
      return !other && /[.eE]/.test(typed) && exactNumber(typed) instanceof ExactNumber ? keep(longDecimal(typed)) : all;
    });
  if (kept.length) parsed = parse(source, options);
  const forYAML = value => {
    // Whole numbers arrive as BigInt, so a Number is a decimal.
    if (typeof value === 'number' && Number.isFinite(value) && !String(value).includes('.') && (Number.isInteger(value) || String(value).includes('e'))) return new Decimal(value);
    if (typeof value === 'string') return value.startsWith(mark) ? kept[value.slice(mark.length)] : value;
    if (Array.isArray(value)) return value.map(forYAML);
    if (value instanceof Date) return dated(value.toISOString());
    if (!isNested(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, forYAML(item)]));
  };
  // Quoted also where only YAML 1.1 readers, such as Python's, would not read text as text: yes, on, 07:32:00.
  const style = { customTags: tags => [decimalTag, stampTag, ...tags], compat: 'yaml-1.1' };
  const document = new Document(forYAML(parsed), style);
  visit(document, { Scalar(_, node) { if (typeof node.value === 'string' && needsQuotes(node.value)) node.type = 'QUOTE_DOUBLE'; } });
  const out = document.toString(style).replace(NOT_PRINTED, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  return { text: out, files: [download('data.yaml', out, 'text/yaml')], note: leftOutComments(comments) };
});
const leftOutComments = count => count ? `${count} ${count === 1 ? 'comment was' : 'comments were'} left out.` : undefined;
// Keys become names, and the number 1 and the text "1" become the same one: one of the two values would be lost.
function checkNames(document, { isAlias, isCollection, visit }) {
  const check = (_, mapping) => {
    // A set keeps both.
    if (mapping.tag === 'tag:yaml.org,2002:set') return;
    const names = new Set();
    for (const { key } of mapping.items) {
      const node = isAlias(key) ? key.resolve(document) : key;
      // "<<" of YAML 1.1 takes the names of other mappings and is none itself.
      if (typeof node?.value === 'symbol') continue;
      const name = isCollection(node) ? stringifyJSON(node.toJS(document)) : String(node?.value ?? '');
      if (names.has(name)) throw new Error(`Two keys in the YAML become the same name, “${name}”, so one value would be lost. Rename one of them.`);
      names.add(name);
    }
  };
  visit(document, { Map: check, Seq: (key, node) => node.tag === 'tag:yaml.org,2002:omap' ? check(key, node) : undefined });
}
// The documents of a YAML file that hold something, with whole numbers as BigInt. A decimal or time with more digits
// than JavaScript holds is an ExactNumber with the typed text, and a day without a time stays one. `tags` names the
// tags that say nothing to the reader, such as !Ref: their values are kept as they stand.
async function yamlValues(input) {
  const [documents, yaml, { TomlDate }] = await Promise.all([readYAMLStream(input), import('yaml'), import('smol-toml')]);
  const tags = new Set(), own = tag => tag?.startsWith('tag:yaml.org,2002:') ? '!!' + tag.slice(18) : tag;
  const asTyped = (key, node) => {
    const { source = '', tag } = node, digits = source.replaceAll('_', '');
    const decimal = /^[+-]?(\.\d+|\d+(\.\d*)?)([eE][+-]?\d+)?$/.test(digits);
    let { value } = node;
    // The reader takes !!float 3 for text, because it has no point.
    if (decimal && tag === 'tag:yaml.org,2002:float' && typeof value === 'string') value = node.value = Number(digits);
    if (typeof value === 'number') {
      if (decimal && typeof exactNumber(digits) !== 'number') node.value = key === 'key' ? source : new ExactNumber(digits);
    } else if (value instanceof Date) {
      if (/^\d{4}-\d\d-\d\d/.test(source) && !dayExists(source)) throw new Error(`The day ${source.slice(0, 10)} does not exist. Correct it and convert again.`);
      // As a name, a date would be written out in words and in local time.
      if (key === 'key') node.value = source;
      else if (/:\d\d\.\d{3}\d*[1-9]/.test(source)) node.value = new ExactNumber(source);
      else if (/^\d{4}-\d\d-\d\d$/.test(source)) node.value = new TomlDate(source);
    } else if (typeof value === 'string' && tag && tag !== '!' && tag !== 'tag:yaml.org,2002:str') tags.add(own(tag));
  };
  const custom = (_, node) => { if (node.tag && !node.tag.startsWith('tag:yaml.org,2002:')) tags.add(node.tag); };
  for (const document of documents) if (document.errors.length) throw document.errors[0];
  const values = documents.filter(document => document.contents && !(document.contents.value === null && document.contents.source === ''))
    .map(document => {
      yaml.visit(document, { Scalar: asTyped, Collection: custom });
      checkNames(document, yaml);
      return document.toJS({ maxAliasCount: 100 });
    });
  return { values, tags: [...tags] };
}
tools['yaml-to-toml'] = tool('Convert YAML to TOML (tables and scalars only).', [
  text('input', 'YAML', 'owner:\n  name: Ada\nport: 8080\n'),
], async ({ input }) => {
  const [{ stringify }, { values, tags }] = await Promise.all([import('smol-toml'), yamlValues(input)]);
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
    tags.length && `These YAML tags were left out, and their values kept as they stand: ${listNames(tags)}.`,
    leftOutComments(await countYAMLComments(input)),
  );
  return { text: out, files: [download('data.toml', out, 'text/plain')], note };
});
tools['yaml-outline'] = tool('Show a YAML document as an indented outline of keys, types, and counts.', [
  text('input', 'YAML', 'server:\n  host: example.com\n  ports: [80, 443]\nusers:\n  - name: Ada\n'),
], async ({ input }) => {
  const documents = shortIntegers((await yamlValues(input)).values);
  const outLines = [], parents = new Set();
  // Line breaks in a text would break the outline, so such a text is shown in quotes.
  const show = value => {
    if (value instanceof Date) return value.toISOString();
    if (value instanceof Uint8Array) return `binary data, ${value.length} ${value.length === 1 ? 'byte' : 'bytes'}`;
    return typeof value === 'string' && /[\r\n]/.test(value) ? JSON.stringify(value) : String(value);
  };
  // Lists and names with values. A date, bytes and a long number are single values.
  const nested = value => isNested(value) && !(value instanceof Date || value instanceof Uint8Array);
  const plain = value => value instanceof Set ? [...value] : value instanceof Map ? Object.fromEntries(value) : value;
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
tools['hexdump-viewer'] = tool('Canonical hex dump with offset, hex bytes, and ASCII gutter. Input is text bytes or a hex string.', [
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
