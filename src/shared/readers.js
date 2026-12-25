// Strict readers for addresses, ports and schedule fields. Each one throws an error that names
// the part it cannot read. No page access.
const shown = value => `"${value}"`;

/** 192.168.1.20 as { version: 4, parts: [192, 168, 1, 20], value: BigInt, text }. */
export function readIPv4(input) {
  const text = String(input).trim(), parts = text.split('.');
  if (parts.length !== 4 || parts.some(part => !part)) throw new Error(`${shown(text)} is not an IPv4 address. Enter four numbers, such as 192.168.1.20.`);
  for (const part of parts) {
    if (!/^\d+$/.test(part) || Number(part) > 255) throw new Error(`${shown(part)} in ${shown(text)} is not a number from 0 to 255.`);
    if (/^0\d/.test(part)) throw new Error(`${shown(part)} in ${shown(text)} starts with a zero, which some programs read as octal. Enter ${Number(part)}.`);
  }
  const numbers = parts.map(Number);
  return { version: 4, parts: numbers, value: numbers.reduce((sum, part) => (sum << 8n) + BigInt(part), 0n), text };
}
/** An IPv6 address as { version: 6, parts: [8 numbers], value: BigInt, zone, text } with the short RFC 5952 text. */
export function readIPv6(input) {
  const source = String(input).trim(), fail = why => new Error(`${shown(source)} is not an IPv6 address: ${why}.`);
  const [address, zone, ...more] = source.split('%');
  if (more.length || zone === '') throw fail('the part after % must be an interface name such as eth0');
  if (!address.includes(':')) throw fail('it has no colon');
  const halves = address.split('::');
  if (halves.length > 2) throw fail('"::" can appear only once');
  const groups = (half, last) => half === '' ? [] : half.split(':').flatMap((group, index, all) => {
    if (last && index === all.length - 1 && group.includes('.')) { const { parts: [a, b, c, d] } = readIPv4(group); return [a << 8 | b, c << 8 | d]; }
    if (!/^[\da-f]{1,4}$/i.test(group)) throw fail(group ? `${shown(group)} is not one to four hexadecimal digits` : 'it starts, ends or continues with a single colon');
    return [parseInt(group, 16)];
  });
  const head = groups(halves[0], halves.length === 1), tail = halves.length === 2 ? groups(halves[1], true) : [];
  const count = head.length + tail.length;
  if (halves.length === 1 ? count !== 8 : count > 7) throw fail(`it has ${count} groups${halves.length === 1 ? ' instead of 8' : ' and "::", which stands for at least one more'}`);
  const parts = [...head, ...Array(8 - count).fill(0), ...tail];
  return { version: 6, parts, value: parts.reduce((sum, part) => (sum << 16n) + BigInt(part), 0n), zone, text: formatIPv6(parts) + (zone ? '%' + zone : '') };
}
/** Eight 16-bit numbers as RFC 5952 text, such as fe80::1. */
export function formatIPv6(parts) {
  let best = { at: -1, length: 1 };
  for (let i = 0; i < 8; i++) { let length = 0; while (i + length < 8 && parts[i + length] === 0) length++; if (length > best.length) best = { at: i, length }; }
  const hex = parts.map(part => part.toString(16));
  return best.at < 0 ? hex.join(':') : hex.slice(0, best.at).join(':') + '::' + hex.slice(best.at + best.length).join(':');
}
export function readAddress(input) {
  refuseWebAddress(String(input).trim());
  return String(input).includes(':') ? readIPv6(input) : readIPv4(input);
}

/** A port number from 1 to 65535. */
export function readPort(input) {
  const text = String(input).trim();
  if (!/^\d+$/.test(text) || Number(text) < 1 || Number(text) > 65535) throw new Error(`${shown(text)} is not a port. Enter a number from 1 to 65535.`);
  return Number(text);
}
// Says what to leave out of a pasted web address, such as http://nas.local:8080/admin.
function refuseWebAddress(text) {
  const [, scheme, host, path] = /^([a-z][a-z\d+.-]*:\/\/)?([^\s/?#]+)([/?#][^]*)?$/i.exec(text) || [];
  // 10.0.0.0/8 is a range, which the readers below name.
  if (scheme || path && !/^\/\d+$/.test(path)) throw new Error(`${shown(text)} is a web address. Leave out ${[scheme, path && (path === '/' ? 'the / at the end' : 'the path')].filter(Boolean).join(' and ')} and write only ${host}.`);
}
/** A host name or IPv4 address without a port. Letters of any script are allowed. */
export function readHostName(input) {
  const text = String(input).trim(), labels = text.replace(/\.$/, '').split('.');
  if (!text) throw new Error('Enter a host name or address.');
  refuseWebAddress(text);
  if (/^\d+$/.test(labels.at(-1))) return readIPv4(text).text;
  if (text.length > 254) throw new Error('A host name can have at most 253 characters.');
  for (const label of labels) if (!/^[\p{L}\p{N}_](?:[\p{L}\p{M}\p{N}_-]*[\p{L}\p{M}\p{N}_])?$/u.test(label) || label.length > 63) throw new Error(label ? `${shown(label)} in ${shown(text)} is not a valid part of a host name.` : `${shown(text)} has an empty part between two dots.`);
  return text;
}
/** A host name as browsers and DNS servers write it: bücher.example becomes xn--bcher-kva.example. */
export const asciiHost = input => String(input).split('.').map(label => {
  if (!/[^\0-\x7f]/.test(label)) return label;
  let host = '';
  try { if (!/[/:@?#\\%]/.test(label)) host = new URL(`http://${label}.x`).hostname.slice(0, -2); } catch { /* Reported below. */ }
  if (!host) throw new Error(`${shown(label)} cannot be part of a host name.`);
  return host;
}).join('.');
/** host:port, [IPv6]:port or a host alone, as { host, port, version }. `port` is `defaultPort` when none is given; without a default the port is required. */
export function readHostPort(input, defaultPort) {
  const text = String(input).trim();
  refuseWebAddress(text);
  const bracketed = /^\[([^\]]*)\](?::(.*))?$/.exec(text);
  if (!bracketed && text.startsWith('[')) throw new Error(`${shown(text)} is not complete. Write an IPv6 address with a port as [fe80::1]:8080.`);
  const bare = !bracketed && text.split(':').length > 2;
  const [host, port] = bracketed ? [bracketed[1], bracketed[2]] : bare ? [text] : text.split(':');
  if (port === undefined && defaultPort === undefined) throw new Error(bare ? `${shown(text)} has no port. Write an IPv6 address with a port as [fe80::1]:8080.` : `${shown(text)} has no port. Write it as ${host || 'host'}:8080.`);
  const address = bracketed || bare ? readIPv6(host) : null;
  return { host: address ? address.text : readHostName(host), port: port === undefined ? defaultPort : readPort(port), version: address ? 6 : /^[\d.]+$/.test(host) ? 4 : 0 };
}
/** host:port with brackets around an IPv6 address. */
export const formatHostPort = (host, port) => (String(host).includes(':') ? `[${String(host).replace(/^\[|\]$/g, '')}]` : host) + ':' + port;

/** 192.168.1.0/24 or 2001:db8::/32 as { version, prefix, address, start, end, size, exact }. `exact` is false when the address is not the first one of the range. */
export function readCidr(input, { version } = {}) {
  const text = String(input).trim(), [address, prefixText, ...more] = text.split('/').map(part => part.trim());
  if (prefixText === undefined || more.length) throw new Error(`${shown(text)} is not a range. Write an address and a prefix length, such as ${version === 6 ? '2001:db8::/32' : '192.168.1.0/24'}.`);
  const parsed = version === 4 ? readIPv4(address) : version === 6 ? readIPv6(address) : readAddress(address);
  const bits = parsed.version === 4 ? 32 : 128;
  if (!/^\d+$/.test(prefixText) || Number(prefixText) > bits) throw new Error(`The prefix length ${shown(prefixText)} in ${shown(text)} is not a number from 0 to ${bits}.`);
  const prefix = Number(prefixText), size = 1n << BigInt(bits - prefix), start = parsed.value / size * size;
  return { version: parsed.version, prefix, address: parsed, start, end: start + size - 1n, size, exact: start === parsed.value };
}

const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const weekdays = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
export const cronFields = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of the month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12, names: months, first: 1 },
  { name: 'weekday', min: 0, max: 7, names: weekdays, first: 0 },
];
/** One field of a cron expression as { any, values }. `any` is true for a field that starts with *, and weekday 7 becomes 0. */
export function readCronField(input, field) {
  const text = String(input).trim(), fail = why => new Error(`The ${field.name} field ${shown(text)} cannot be read: ${why}.`);
  const values = new Set();
  const one = part => {
    const named = field.names?.indexOf(part.toUpperCase()) ?? -1;
    const value = named >= 0 ? named + field.first : /^\d+$/.test(part) ? Number(part) : NaN;
    if (Number.isNaN(value)) throw fail(part ? `${shown(part)} is not a number${field.names ? ` or a name such as ${field.names[0]}` : ''}` : 'a value is missing');
    if (value < field.min || value > field.max) throw fail(`${part} is not between ${field.min} and ${field.max}`);
    return value;
  };
  for (const part of text.split(',')) {
    const [range, stepText, ...more] = part.split('/');
    if (more.length) throw fail(`${shown(part)} has more than one /`);
    if (stepText !== undefined && !(/^\d+$/.test(stepText) && Number(stepText) > 0)) throw fail(`the step ${shown(stepText)} is not a number above 0`);
    const ends = range === '*' ? null : range.split('-');
    if (ends?.length > 2) throw fail(`${shown(range)} has more than one -`);
    const from = ends ? one(ends[0]) : field.min;
    // Cron counts weekdays up to 7, so 1/2 is Monday, Wednesday, Friday and Sunday.
    let to = !ends ? field.max : ends.length === 2 ? one(ends[1]) : stepText === undefined ? from : field.max;
    if (field.name === 'weekday' && ends?.length === 2 && to === 0 && from > 0) to = 7; // FRI-SUN
    if (ends?.length === 2 && to < from) throw fail(`the range ${range} runs backwards`);
    for (let value = from; value <= to; value += Number(stepText || 1)) values.add(field.name === 'weekday' ? value % 7 : value);
  }
  return { any: text.startsWith('*'), values: [...values].sort((a, b) => a - b) };
}
const shortcuts = { '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *' };
/** A five-field cron expression or a shortcut such as @daily, as { minute, hour, day, month, weekday, text }. */
export function readCron(input) {
  const source = String(input).trim(), text = shortcuts[source.toLowerCase()] || source, parts = text.split(/\s+/);
  if (parts.length !== 5) throw new Error(`Enter five fields: minute, hour, day of the month, month and weekday. ${shown(source)} has ${source ? parts.length : 0}.`);
  const [minute, hour, day, month, weekday] = parts.map((part, index) => readCronField(part, cronFields[index]));
  return { minute, hour, day, month, weekday, text: parts.join(' ') };
}

// The names of the time zone database: Europe/Berlin, US/East-Indiana, Etc/GMT+5, America/Port_of_Spain.
const zoneWords = new Map('ACT CET CHAT EET EST GB HST IN LHI MET MST NSW NZ PRC ROC ROK SU UCT US UTC WET of au es McMurdo DumontDUrville ComodRivadavia BajaNorte BajaSur DeNoronha EasterIsland'.split(' ').map(word => [word.toLowerCase(), word]));
// The time zone that a browser finds for a name, spelled as its file is, or ''. Browsers do not tell capital letters from
// small ones, and older ones give another name back for the older of two names, so that one is put together from its words.
function zoneName(zone) {
  const small = zone.toLowerCase();
  // Browsers also know old names of three letters, which are no files of the time zone database.
  if (/^(?:act|aet|agt|art|ast|bet|bst|cat|cnt|cst|ctt|eat|ect|iet|ist|jst|mit|net|nst|plt|pnt|prt|pst|sst|vst)$/.test(small)) return '';
  let found;
  try { found = new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone; } catch { return ''; }
  if (found.toLowerCase() === small) return found;
  return small.replace(/[^/_-]+/g, word => zoneWords.get(word) ?? (/^gmt|\d/.test(word) ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)));
}
const calendarWords = /^(?:minutely|hourly|daily|weekly|monthly|quarterly|(?:bi|semi)-?annually|ann?ually|yearly)$/i;
const calendarDays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
// What is wrong with one part of a date or time, or ''. A step without an end, as in 0/15, has to reach a second value. A range
// with a step ends at the last value that it reaches, so 10..30/17 goes to 27. Days from the end of the month are counted down,
// and in a list of them, sorted and each once, the second goes only to 25, the third to 22 and so on. Seconds have six decimals.
function calendarPart(text, name, min, max, { number = '\\d+', down = false, fine = false } = {}) {
  if (text === '*') return '';
  const places = new Map();
  for (const item of text.split(',')) {
    const [, from, to, step] = new RegExp(`^(${number})(?:\\.\\.(${number}))?(?:/(${number}))?$`).exec(item) ?? [];
    if (from === undefined) return /^\*\//.test(item) ? `systemd writes "every ${item.slice(2)}" as ${min}/${item.slice(2)}` : `the ${name} "${text}" is no number, list, range such as ${min}..${min + 5} or step such as ${min}/5`;
    const [first, end, by] = [from, to ?? from, step ?? 1].map(value => Number(Number(value).toFixed(6))), last = end > first && by ? end - (end - first) % by : end;
    if (step !== undefined && !by) return `the step of the ${name} "${item}" must be above 0`;
    if (first < min || first > max || last > max) return `the ${name} goes from ${min} to ${max}`;
    if (end < first) return `the range ${from}..${to} runs backwards`;
    if (fine && to !== undefined && step === undefined && end < first + 1) return `the range ${item} is shorter than one ${name}. Write ${from} alone`;
    if (step !== undefined && to === undefined && (down ? first - by < min : first + by > max)) return `the step in the ${name} "${item}" is so long that only ${first} is left. Write ${first} alone`;
    places.set([first, last, last > first || to === undefined && step !== undefined ? by : 0].join(), [first, last, item]);
  }
  if (down) for (const [at, [, last, item]] of [...places.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]).entries()) if (last > max - 3 * at) return `in a list of days from the end of the month, number ${at + 1} goes only to ${max - 3 * at}, and here it is ${item}`;
  return '';
}
/** Why systemd would not take a value of OnCalendar=, as a sentence, or ''. It follows systemd.time(7). */
export function calendarFault(input) {
  const source = String(input).trim(), fail = why => `systemd does not take ${shown(source)} as OnCalendar: ${why}.`;
  const parts = source.split(/ +/);
  // Cron has five fields, or six with seconds in front, and none of them holds a colon.
  if (/^@[a-z]+$/i.test(source) || (parts.length === 5 || parts.length === 6) && parts.every(part => /^[\w*?,/#-]+$/.test(part)) && /^[\d*]/.test(source)) return `${shown(source)} is written for cron. Cron to Systemd Translator turns it into a value for OnCalendar, such as *-*-* 06:00.`;
  const zone = parts.length > 1 && /^[a-z]/i.test(parts.at(-1)) ? parts.pop() : '';
  if (zone && !/^utc$/i.test(zone)) {
    const name = zoneName(zone);
    if (!name) return fail(`"${zone}" is no time zone such as UTC or Europe/Berlin`);
    if (zone !== name) return fail(`"${zone}" has other capital letters than the time zone ${name}`);
  }
  if (parts.length === 1 && (calendarWords.test(parts[0]) || /^@\d+$/.test(parts[0]))) return '';
  let days = false, date = false;
  if (/^[a-z]/i.test(parts[0])) {
    days = true;
    // One comma may stand at the end.
    for (const item of parts.shift().replace(/,$/, '').split(',')) {
      const ends = item.toLowerCase().split(/\.\.|-/).map(day => calendarDays.findIndex(name => name === day || name.slice(0, 3) === day));
      if (ends.length > 2 || ends.includes(-1)) return fail(`"${item}" is not a weekday such as Mon or a range such as Mon..Fri. Lists have no spaces. The words for a whole value are hourly, daily, weekly, monthly and yearly`);
      if (ends.at(-1) < ends[0]) return fail(`the range ${item} runs backwards. A week begins with Monday`);
    }
  }
  if (parts[0] && !parts[0].includes(':')) {
    const [, year, month, sign, day] = /^(?:([^-~]+)-)?([^-~]+)([-~])([^-~]+)$/.exec(parts[0]) ?? [];
    if (!day) return fail(`"${parts[0]}" is neither a date such as *-*-01 nor a time such as 02:30`);
    // A year of two digits stands for 1970 to 2069.
    const full = year?.replace(/(?<![\d/])\d+/g, digits => digits.length < 3 ? Number(digits) + (Number(digits) < 70 ? 2000 : 1900) : digits);
    const fault = full && calendarPart(full, 'year', 1970, 2199) || calendarPart(month, 'month', 1, 12) || calendarPart(day, 'day', 1, sign === '~' ? 28 : 31, { down: sign === '~' });
    if (fault) return fail(fault);
    date = true;
    parts.shift();
  }
  if (parts.length > 1) return fail(`${shown(parts.slice(1).join(' '))} is left over behind the time`);
  if (!parts.length) return days || date ? '' : fail('a date or time is missing');
  const [hour, minute, second, ...more] = parts[0].split(':');
  if (minute === undefined || more.length) return fail(`${shown(parts[0])} is no time such as 02:30`);
  const fault = calendarPart(hour, 'hour', 0, 23) || calendarPart(minute, 'minute', 0, 59) || second !== undefined && calendarPart(second, 'second', 0, 59.999999, { number: '\\d+(?:\\.\\d+)?', fine: true });
  return fault ? fail(fault) : '';
}

const bitsOf = range => range.version === 4 ? 32 : 128;
const holds = (range, address) => range.version === address.version && address.value >= range.start && address.value <= range.end;
const addressText = (version, value) => version === 4 ? [24n, 16n, 8n, 0n].map(shift => value >> shift & 255n).join('.') : formatIPv6([112n, 96n, 80n, 64n, 48n, 32n, 16n, 0n].map(shift => Number(value >> shift & 0xffffn)));
// The entries of an addressList() as ranges, each with its text. An address alone is a range of one.
const readRanges = list => list.split(', ').map(entry => ({ entry, ...readCidr(entry.includes('/') ? entry : `${entry}/${entry.includes(':') ? 128 : 32}`) }));
// An address of a computer, such as 10.8.0.2/24. 192.168.5.0/24 is a network behind a peer.
const isHost = range => !range.exact || range.prefix >= bitsOf(range) - 1;
// The networks inside the tunnel, one for each address of the peer that is not in the network of another one.
function tunnelNetworks(hosts, allowed) {
  const networks = [];
  for (const host of hosts) {
    if (networks.some(network => holds(network, host.address))) continue;
    // 10.8.0.2/32 names no network. AllowedIPs may, if it is not a whole private range or the internet.
    const usual = host.version === 4 ? 24 : 64;
    const named = host.prefix < bitsOf(host) ? host : allowed.filter(range => range.prefix >= usual && range.prefix < bitsOf(range) && holds(range, host.address)).sort((a, b) => b.prefix - a.prefix)[0];
    networks.push(named ?? readCidr(`${host.address.text}/${usual}`));
  }
  return networks;
}
// The first free address of each network, or one that AllowedIPs names alone.
const freeAddresses = (networks, hosts, allowed, notes) => networks.map(network => {
  const free = value => !hosts.some(host => host.version === network.version && host.address.value === value);
  const text = value => addressText(network.version, value), name = `${text(network.start)}/${network.prefix}`;
  // The first and last address of a network belong to no computer.
  const edge = network.size > 2n ? 1n : 0n, last = network.end - (network.version === 4 ? edge : 0n);
  let value = network.start + edge;
  while (!free(value)) value++;
  const alone = new Set(allowed.filter(range => range.prefix === bitsOf(range) && holds(network, range.address) && range.start >= network.start + edge && range.start <= last && free(range.start)).map(range => range.start));
  if (alone.size && !alone.has(value)) {
    [value] = alone;
    if (alone.size > 1) notes.push(`Peer AllowedIPs names several addresses in ${name}. The server got ${text(value)}. If it has another one, fill in Server address.`);
  }
  if (value > last) throw new Error(`The network ${name} has no address left for the server. Fill in Server address.`);
  return `${text(value)}/${network.prefix}`;
});
// With 10.8.0.2/0 the network of the tunnel would be the whole internet. The widest private ranges are 10.0.0.0/8 and fc00::/7.
function refuseWide(ranges, what, usual) {
  const wide = ranges.find(range => range.prefix < (range.version === 4 ? 8 : 7));
  if (!wide) return;
  const example = wide.exact ? (wide.version === 4 ? '10.8.0.' : 'fd00::') + (usual ? 1 : 2) : wide.address.text;
  throw new Error(`${what}: ${wide.entry} makes a network that reaches into the internet. Write an address with a longer prefix length, such as ${example}/${usual ? wide.version === 4 ? 24 : 64 : bitsOf(wide)}.`);
}
/**
 * The addresses of both ends of a WireGuard tunnel, from lists of addresses that are already checked. Without `typed` the
 * server gets one in each network of the peer. Returns { routed, own, notes }: AllowedIPs and Address of the server.
 */
export function tunnelAddresses(peer, allowed, typed = '') {
  const ranges = readRanges(peer), reached = readRanges(allowed), notes = [];
  // The server sends a whole range to one peer when AllowedIPs has the prefix length of the network, as in 10.8.0.2/24.
  const routed = ranges.map(range => !range.entry.includes('/') || !isHost(range) ? range.entry : `${range.entry.split('/')[0]}/${bitsOf(range)}`).join(', ');
  const hosts = ranges.some(isHost) ? ranges.filter(isHost) : ranges;
  refuseWide(hosts, 'Peer address');
  if (typed) refuseWide(readRanges(typed), 'Server address', true);
  const networks = tunnelNetworks(hosts, reached);
  const own = typed ? readRanges(typed).map(range => {
    if (hosts.some(host => host.version === range.version && host.address.value === range.address.value)) throw new Error(`The server and the peer both have the address ${range.address.text}. Each needs its own.`);
    if (!isHost(range)) throw new Error(`Server address: ${range.entry} is a whole network. Enter one address in it, such as ${addressText(range.version, range.start + 1n)}/${range.prefix}.`);
    return range.entry.includes('/') ? range.entry : `${range.entry}/${networks.find(network => holds(network, range.address))?.prefix ?? bitsOf(range)}`;
  }).join(', ') : freeAddresses(networks, hosts, reached, notes).join(', ');
  const server = readRanges(own), kind = range => range.version === 4 ? 'IPv4' : 'IPv6';
  if (!server.some(range => hosts.some(host => host.version === range.version))) throw new Error(`The server has only an ${kind(server[0])} address and the peer only an ${kind(hosts[0])} address. Give both the same kind.`);
  if (!server.some(range => reached.some(other => holds(other, range.address)))) notes.push(`Peer AllowedIPs does not hold ${server.map(range => range.address.text).join(' or ')}, so the peer cannot reach the server at this address.`);
  return { routed, own, notes };
}
