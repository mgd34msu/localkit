import { text, field, files, number, choice, color, toggle, tool, download, pretty, lines, utf8, toBase64, asHex, randomInt } from './schema.js';
import { parseJSON, parseYAML } from '../shared/numbers.js';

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
  field('username', 'Username', 'user'), field('password', 'Password', 'secret', 'password'),
], ({ username, password }) => {
  const header = 'Basic ' + toBase64(utf8(`${username}:${password}`));
  return {
    text: `Authorization: ${header}\n\ncurl example:\ncurl -H "Authorization: ${header}" https://example.com`,
    stats: { Username: username, 'Header length': header.length },
  };
}, { secret: true });

// --- Crontab generator ---
function parseCronField(expr, min, max) {
  const set = new Set();
  for (const part of String(expr).split(',')) {
    const [range, stepStr] = part.split('/');
    const step = stepStr ? Number(stepStr) : 1;
    if (!Number.isInteger(step) || step < 1) throw new Error(`Bad step in "${expr}".`);
    let lo, hi;
    if (range === '*') { lo = min; hi = max; }
    else if (range.includes('-')) { [lo, hi] = range.split('-').map(Number); }
    else { lo = hi = Number(range); if (stepStr) hi = max; }
    if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < min || hi > max || lo > hi) throw new Error(`Out of range in "${expr}" (${min}-${max}).`);
    for (let v = lo; v <= hi; v += step) set.add(v);
  }
  return set;
}
function cronNext(expr, count = 5) {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) throw new Error('A cron expression needs five fields: minute hour day-of-month month day-of-week.');
  const mins = parseCronField(f[0], 0, 59), hours = parseCronField(f[1], 0, 23);
  const doms = parseCronField(f[2], 1, 31), months = parseCronField(f[3], 1, 12), dows = parseCronField(f[4], 0, 7);
  const dowSet = new Set([...dows].map(d => (d === 7 ? 0 : d)));
  const domRestricted = f[2] !== '*', dowRestricted = f[4] !== '*';
  const out = [];
  const d = new Date(); d.setSeconds(0, 0); d.setMinutes(d.getMinutes() + 1);
  for (let i = 0; i < 366 * 24 * 60 && out.length < count; i++, d.setMinutes(d.getMinutes() + 1)) {
    if (!mins.has(d.getMinutes()) || !hours.has(d.getHours()) || !months.has(d.getMonth() + 1)) continue;
    const domHit = doms.has(d.getDate()), dowHit = dowSet.has(d.getDay());
    const dayHit = domRestricted && dowRestricted ? (domHit || dowHit) : (domHit && dowHit);
    if (dayHit) out.push(new Date(d));
  }
  return out;
}
tools['crontab-generator'] = tool('Build a cron expression from fields and preview its next run times.', [
  field('minute', 'Minute', '0'), field('hour', 'Hour', '9'), field('dom', 'Day of month', '*'),
  field('month', 'Month', '*'), field('dow', 'Day of week', '1-5'),
], v => {
  const expr = [v.minute, v.hour, v.dom, v.month, v.dow].map(x => String(x).trim()).join(' ');
  const next = cronNext(expr);
  const aliases = { '0 0 * * *': '@daily', '0 0 * * 0': '@weekly', '0 0 1 * *': '@monthly', '0 0 1 1 *': '@yearly', '*/5 * * * *': 'every 5 minutes' };
  const text = [`Expression: ${expr}${aliases[expr] ? `  (${aliases[expr]})` : ''}`, '', 'Next runs:']
    .concat(next.length ? next.map(x => '- ' + x.toLocaleString('en-GB', { weekday: 'short', year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' })) : ['- none within a year (check the fields)'])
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
tools['email-normalizer'] = tool('Normalize email addresses the way providers deliver them (dots and +tags).', [
  text('input', 'Emails (one per line)', 'First.Last+promo@googlemail.com\nUSER@Example.COM'),
  toggle('stripDots', 'Strip dots in local part (Gmail-style)', true),
  toggle('stripTag', 'Strip +tag suffixes', true),
  toggle('lowerLocal', 'Lowercase the local part too', false),
], ({ input, stripDots, stripTag, lowerLocal }) => {
  const out = lines(input).map(line => line.trim()).filter(Boolean).map(addr => {
    const at = addr.lastIndexOf('@');
    if (at < 1 || at === addr.length - 1) return addr;
    let local = addr.slice(0, at), domain = addr.slice(at + 1).toLowerCase();
    if (domain === 'googlemail.com') domain = 'gmail.com';
    const providerStripsDots = stripDots && (domain === 'gmail.com' || domain === 'outlook.com' || domain === 'hotmail.com' || domain === 'icloud.com');
    if (providerStripsDots) local = local.replaceAll('.', '');
    if (stripTag) local = local.split('+')[0];
    if (lowerLocal) local = local.toLowerCase();
    return `${local}@${domain}`;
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
  const dur = `${Math.floor(hours)}h ${String(Math.round((hours % 1) * 60)).padStart(2, '0')}m`;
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
function ipv4ToInt(s) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(s).trim());
  if (!m) throw new Error(`Not an IPv4 address: ${s}`);
  const parts = m.slice(1).map(Number);
  if (parts.some(p => p > 255)) throw new Error(`Octet out of range in ${s}.`);
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}
const intToIpv4 = n => [24, 16, 8, 0].map(shift => String((n >>> shift) & 255)).join('.');
tools['ipv4-range-expander'] = tool('Expand an IPv4 CIDR or start-end range into individual addresses.', [
  text('input', 'CIDR or range', '192.168.1.0/30'),
], ({ input }) => {
  const value = input.trim();
  let lo, hi;
  if (value.includes('/')) {
    const [base, bitsStr] = value.split('/');
    const bits = Number(bitsStr);
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) throw new Error('CIDR prefix must be 0-32.');
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    lo = (ipv4ToInt(base) & mask) >>> 0;
    hi = (lo | (~mask >>> 0)) >>> 0;
  } else if (value.includes('-')) {
    const [a, b] = value.split('-').map(x => x.trim());
    lo = ipv4ToInt(a);
    hi = a.split('.').length === 4 && b.split('.').length === 1 ? (lo & 0xffffff00) + Number(b) : ipv4ToInt(b);
    if (!(Number.isInteger(hi) && hi >= lo)) throw new Error('End of range must be after the start.');
  } else {
    lo = hi = ipv4ToInt(value);
  }
  const count = hi - lo + 1;
  if (count > 65536) throw new Error(`That range has ${count.toLocaleString()} addresses. Narrow it to 65,536 or fewer.`);
  const out = [];
  for (let n = lo; n <= hi; n++) out.push(intToIpv4(n));
  return { text: out.join('\n'), files: [download('ipv4-range.txt', out.join('\n') + '\n', 'text/plain')], stats: { Addresses: count, First: out[0], Last: out[out.length - 1] } };
});

// --- IPv6 ULA generator ---
tools['ipv6-ula-generator'] = tool('Generate random IPv6 Unique Local Addresses (fd00::/8).', [
  choice('prefixBits', 'Generated prefix length', ['48', '56', '64']), number('count', 'How many', 5, { min: 1, max: 100 }),
], ({ prefixBits, count }) => {
  const bits = Number(prefixBits);
  const out = [];
  for (let i = 0; i < count; i++) {
    const bytes = new Uint8Array(8); crypto.getRandomValues(bytes);
    const groups = [0xfd00, 0, 0, 0, 0, 0, 0, 0].map((g, idx) => String(g || 0));
    const setGroup = (groupIdx, value) => { groups[groupIdx] = value.toString(16); };
    // global ID: 40 bits after fd00::/8 -> groups 1 (16) + group2 high 8 bits according to prefix length
    const gid = [bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]];
    setGroup(1, (gid[0] << 8) | gid[1]);
    const subnetBits = bits - 48;
    if (subnetBits >= 16) setGroup(2, (gid[2] << 8) | gid[3]);
    else if (subnetBits > 0) setGroup(2, ((gid[2] << 8) | gid[3]) & (0xffff << (16 - subnetBits)) & 0xffff);
    else setGroup(2, '0');
    if (bits >= 64) setGroup(3, (gid[4] << 8) | gid[2]);
    for (let gI = 4; gI < 8; gI++) { const b = new Uint8Array(2); crypto.getRandomValues(b); setGroup(gI, (b[0] << 8) | b[1]); }
    out.push(groups.join(':').replace(/(:0){2,}/, '::'));
  }
  return { text: out.join('\n'), stats: { Generated: out.length, Prefix: `fd00::/${bits}` } };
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
  const out = `<script type="application/ld+json">\n${JSON.stringify(data, null, 2)}\n</script>`;
  return { text: out, files: [download('schema.jsonld', out + '\n', 'text/html')] };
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
      if (host.endsWith('google.com') && u.pathname === '/url') next = q.get('q') || q.get('url');
      else if (host.endsWith('duckduckgo.com') && u.pathname === '/l/') next = q.get('uddg');
      else if (host === 'facebook.com' && u.pathname === '/l.php') next = q.get('u');
      else if (host.endsWith('bing.com') && u.pathname === '/ck/a') {
        const raw = q.get('u') || '';
        const b64 = raw.replace(/^a1/, '').replace(/-/g, '+').replace(/_/g, '/');
        try { next = decodeURIComponent(atob(b64)); } catch { next = null; }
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
function xmlToValue(node) {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent.trim() ? { '#text': node.textContent.trim() } : null;
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const obj = {};
  for (const attr of node.attributes) obj['@' + attr.name] = attr.value;
  const kids = [...node.children];
  if (!kids.length) {
    const text = node.textContent.trim();
    if (!Object.keys(obj).length) return text ? autoValue(text) : null;
    if (text) obj['#text'] = autoValue(text);
    return obj;
  }
  for (const kid of kids) {
    const key = kid.tagName;
    const val = xmlToValue(kid);
    if (key in obj) obj[key] = Array.isArray(obj[key]) ? [...obj[key], val] : [obj[key], val];
    else obj[key] = val;
  }
  const directText = [...node.childNodes].filter(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim()).map(n => n.textContent.trim()).join(' ');
  if (directText) obj['#text'] = autoValue(directText);
  return obj;
}
const autoValue = s => {
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s !== '' && Number.isFinite(Number(s)) && /^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
};
tools['xml-to-json'] = tool('Convert XML to JSON (attributes become @name keys).', [
  text('input', 'XML', '<person id="1"><name>Ada</name><tags><tag>x</tag><tag>y</tag></tags></person>'),
], ({ input }) => {
  const doc = new DOMParser().parseFromString(input, 'text/xml');
  const err = doc.querySelector('parsererror');
  if (err) throw new Error('XML parse error: ' + err.textContent.slice(0, 200));
  const data = { [doc.documentElement.tagName]: xmlToValue(doc.documentElement) };
  return { tree: data, text: pretty(data), files: [download('data.json', pretty(data), 'application/json')] };
});
function escapeXml(s) { return String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'); }
function valueToXml(key, value, depth) {
  const pad = '  '.repeat(depth);
  if (Array.isArray(value)) return value.map(v => valueToXml(key, v, depth)).join('\n');
  if (value === null || value === undefined) return `${pad}<${key}/>`;
  if (typeof value === 'object') {
    let attrs = '', text = '', inner = [];
    for (const [k, v] of Object.entries(value)) {
      if (k.startsWith('@')) attrs += ` ${k.slice(1)}="${escapeXml(v)}"`;
      else if (k === '#text') text = String(v);
      else inner.push(valueToXml(k, v, depth + 1));
    }
    if (!inner.length) return `${pad}<${key}${attrs}>${escapeXml(text)}</${key}>`;
    const body = inner.join('\n');
    return text ? `${pad}<${key}${attrs}>${escapeXml(text)}\n${body}\n${pad}</${key}>` : `${pad}<${key}${attrs}>\n${body}\n${pad}</${key}>`;
  }
  return `${pad}<${key}>${escapeXml(value)}</${key}>`;
}
tools['json-to-xml'] = tool('Convert JSON to pretty XML (use @name keys for attributes, #text for text).', [
  text('input', 'JSON', '{"person":{"@id":"1","name":"Ada"}}'), field('root', 'Root element (when JSON is not an object with one key)', 'root'),
], ({ input, root }) => {
  const data = parseJSON(input);
  const single = data && typeof data === 'object' && !Array.isArray(data) && Object.keys(data).length === 1;
  const xml = single ? valueToXml(Object.keys(data)[0], Object.values(data)[0], 0) : valueToXml(root || 'root', data, 0);
  const out = `<?xml version="1.0" encoding="UTF-8"?>\n${xml}\n`;
  return { text: out, files: [download('data.xml', out, 'text/xml')] };
});

// --- TOML <-> YAML and YAML outline ---
tools['toml-to-yaml'] = tool('Convert TOML to YAML.', [
  text('input', 'TOML', '[owner]\nname = "Ada"\n'),
], async ({ input }) => {
  const [{ parse }, { stringify }] = await Promise.all([import('smol-toml'), import('yaml')]);
  const out = stringify(parse(input, { integersAsBigInt: 'asNeeded' }));
  return { text: out, files: [download('data.yaml', out, 'text/yaml')] };
});
tools['yaml-to-toml'] = tool('Convert YAML to TOML (tables and scalars only).', [
  text('input', 'YAML', 'owner:\n  name: Ada\nport: 8080\n'),
], async ({ input }) => {
  const { stringify } = await import('smol-toml');
  const out = stringify(await parseYAML(input));
  return { text: out, files: [download('data.toml', out, 'text/plain')] };
});
tools['yaml-outline'] = tool('Show a YAML document as an indented outline of keys, types, and counts.', [
  text('input', 'YAML', 'server:\n  host: example.com\n  ports: [80, 443]\nusers:\n  - name: Ada\n'),
], async ({ input }) => {
  const data = await parseYAML(input);
  const outLines = [];
  const walk = (value, indent, label) => {
    const pad = '  '.repeat(indent);
    if (Array.isArray(value)) {
      outLines.push(`${pad}${label}: list (${value.length})`);
      value.slice(0, 50).forEach((v, i) => {
        if (v && typeof v === 'object') walk(v, indent + 1, `[${i}]`);
        else outLines.push(`${'  '.repeat(indent + 1)}[${i}] ${String(v)}`);
      });
      if (value.length > 50) outLines.push(`${pad}  … and ${value.length - 50} more`);
    } else if (value && typeof value === 'object') {
      outLines.push(indent ? `${pad}${label}:` : label);
      for (const [k, v] of Object.entries(value)) {
        if (v && typeof v === 'object') walk(v, indent + 1, k);
        else outLines.push(`${'  '.repeat(indent + 1)}${k}: ${String(v)}`);
      }
    } else {
      outLines.push(`${pad}${label}: ${String(value)}`);
    }
  };
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object') walk(v, 0, k);
      else outLines.push(`${k}: ${String(v)}`);
    }
  } else walk(data, 0, 'document');
  const out = outLines.join('\n');
  return { text: out, files: [download('yaml-outline.txt', out + '\n', 'text/plain')] };
});
tools['hexdump-viewer'] = tool('Canonical hex dump with offset, hex bytes, and ASCII gutter. Input is text bytes or a hex string.', [
  text('input', 'Text or hex', 'Hello, hexdump!'), choice('mode', 'Input is', ['Text bytes', 'Hex bytes']),
  number('perLine', 'Bytes per line', 16, { min: 1, max: 64 }),
], ({ input, mode, perLine }) => {
  let bytes;
  if (mode === 'Hex bytes') {
    const hex = String(input).replace(/[^0-9a-fA-F]/g, '');
    if (!hex) throw new Error('Enter hexadecimal bytes.');
    if (hex.length % 2) throw new Error('Hex input must have an even number of digits.');
    bytes = Uint8Array.from({ length: hex.length / 2 }, (_, i) => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16));
  } else {
    bytes = utf8(String(input));
  }
  if (!bytes.length) throw new Error('Nothing to dump.');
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
