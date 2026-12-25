// Typed firewall rules as commands for ufw. No page access.
import { shellSplit } from './quote.js';
import { readAddress, readCidr, readIPv4 } from './readers.js';

// The words of a ufw rule. The name of an application may be typed without quotes, as in Nginx Full. It stands behind the
// action, in, out or log, or behind the word app, and in "ufw app info" it takes the rest of the line.
const keyword = /^(?:from|to|in|out|on|proto|port|app|log|log-all|any|comment)$/;
const action = /^(?:allow|deny|reject|limit)$/i;
const protocols = ['tcp', 'udp', 'ipv6', 'esp', 'ah', 'igmp', 'gre', 'vrrp', 'any'], protocol = new RegExp(`^(?:${protocols.join('|')})$`, 'i');
// Names that /etc/services has for a port. Another name alone may be a service or an application.
const service = /^(?:ssh|https?|domain|smtps?|submissions?|imaps?|imap2|pop3s?|ftp|ftps|tftp|telnet|ntp|snmp|syslog|ldaps?|kerberos|nfs|sunrpc|mysql|postgresql|redis|openvpn|ipp|printer|rsync|git|svn|xmpp-client|xmpp-server|sip|sips|bootps|bootpc|netbios-(?:ns|dgm|ssn)|microsoft-ds|mdns|ircd?|x11|gopher|whois|bgp)$/;
// Those that /etc/services has only for one protocol, and those for which many systems, such as Debian, have only one.
const onlyTcp = /^(?:imap2?|imaps|submissions|redis|xmpp-client|xmpp-server)$/, onlyUdp = /^syslog$/;
const mostlyTcp = /^(?:ssh|https?|smtps?|submission|pop3s?|ftps?|telnet|mysql|postgresql|ipp|printer|rsync|git|svn|netbios-ssn|ircd?|x11|gopher|whois|bgp)$/, mostlyUdp = /^(?:tftp|ntp|bootp[sc]|mdns|netbios-(?:ns|dgm))$/;
const portList = '\\d+(?:\\s*[-:]\\s*\\d+)?(?:(?:\\s*,\\s*|\\s+)\\d+(?:\\s*[-:]\\s*\\d+)?)*', portEnd = '(?:\\s*\\/\\s*|\\s+)';
const portsFirst = new RegExp(`^(?:port\\s+)?(${portList})(?:${portEnd}(tcp|udp))?(?=\\s|$)([^]*)$`, 'i'), protocolFirst = new RegExp(`^(tcp|udp)${portEnd}(?:port\\s+)?(${portList})(?=\\s|$)([^]*)$`, 'i');
const portPart = new RegExp(`(^|\\s)port\\s+(${portList})(?:${portEnd}(tcp|udp))?(?=\\s|$)`, 'gi');
// 80, 443 and 6000-6007 as ufw writes them: 80,443 and 6000:6007.
const portText = typed => typed.replace(/\s*[-:]\s*/g, ':').replace(/[\s,]+/g, ',');

// Whether several words in front of from, to or comment are the name of an application, such as 7 Days to Die, and not a
// port or service with a remark behind it, such as 22 ssh.
const isName = ([first, second]) => !service.test(first.replace(/\/(?:tcp|udp)$/, '')) && !(/^\d+$/.test(first) && (!/^[A-Z][a-z]/.test(second) || service.test(second.toLowerCase()) || /^Comment$/.test(second)));
// Says what to do with the words behind a complete port or service, as in "22/tcp ssh" and "22/tcp 80/tcp".
function behindPort(port, after) {
  const rest = after.trim(), [, face] = /^(?:in\s+)?on\s+(\S+)$/i.exec(rest) ?? [], [, act] = /^(allow|deny|reject|limit)(?:\s|$)/i.exec(rest) ?? [];
  if (/^comment$/i.test(rest)) return 'The text of the remark is missing behind "comment".';
  if (/^(?:tcp|udp)$/i.test(rest)) return 'Write one line for tcp and one for udp.';
  if (service.test(port) && /^\d[\d,:-]*(?:\/(?:tcp|udp))?$/i.test(rest)) return `Write the port first: ${shown(`${rest} comment ${port}`)}.`;
  if (/^(?:and|&+|\+|;|,)(?:\s|$)|^(?:(?:port|tcp|udp)\s+)?\d[\d:,-]*(?:[\/,;]|\s|$)|^[\w-]+\/(?:tcp|udp)(?:\W|$)/i.test(rest)) return `Write each port on its own line, not ${shown(`${port} ${rest}`)}.`;
  if (service.test(rest) && service.test(port)) return `Write each service on its own line, not ${shown(`${port} ${rest}`)}.`;
  if (face) return `Write the interface in front, as in "in on ${face} to any port ${port.replace(/\/(\w+)$/, ' proto $1')}".`;
  if (act) return `Write "${act.toLowerCase()}" in front of the port, as in "${act.toLowerCase()} ${port}".`;
  if (/^(?:in|out)$/i.test(rest)) return `Write "${rest.toLowerCase()}" in front of the port, as in "${rest.toLowerCase()} ${port}".`;
  // The remark without its brackets, and what belongs to the rule behind it.
  const [, words, place] = /^([^]*?)(?:\s+((?:from|to)\s+(?:any|[\da-f]*[.:])[^]*))?$/i.exec(rest), remark = words.replace(/^[\s(\[:–—-]+/, '').replace(/(?<![\s)\]])[\s)\]]+$/, '');
  const advice = !remark ? '' : place ? ` Write a remark at the end of the line, as "comment ${remark}".` : ` Write a remark as "comment ${remark}".`;
  return `${shown(words)} behind ${service.test(port.replace(/\/\w+$/, '')) ? 'the service' : 'the port'} is not part of a rule.${advice}`;
}
// Joins the names of applications that were typed in several words.
function joinNames(rule) {
  if (rule[0] === 'app' && /^(?:info|update)$/.test(rule[1] ?? '')) {
    const at = rule[2] === '--add-new' ? 3 : 2;
    return rule.length > at ? [...rule.slice(0, at), rule.slice(at).join(' ')] : rule;
  }
  const from = bodyStart(rule);
  if (!from) return rule;
  // A word such as "to" belongs to the name when a word with a capital letter follows, as in 7 Days to Die.
  const ends = at => keyword.test(rule[at]) && !(rule[at] !== 'comment' && /^[A-Z][\w.+-]*$/.test(rule[at + 1] ?? '') && !/^any$/i.test(rule[at + 1]));
  const words = rule.slice(0, from);
  for (let i = from, end; i < rule.length; i = end) {
    end = i + 1;
    if (rule[i - 1] === 'app' || i === from && !keyword.test(rule[i])) while (end < rule.length && !ends(end)) end++;
    const name = rule.slice(i, end).join(' ');
    // A name may begin with a digit, but 80,443 are ports, and so is the number in front of a remark.
    if (rule[i - 1] !== 'app' && end > i + 1 && !isName(rule.slice(i, end))) throw new Error(behindPort(rule[i], rule.slice(i + 1).join(' ')));
    if (rule[i - 1] !== 'app' && !/^[a-z]/i.test(name) && !/^\d[\w .+-]*$(?<=[a-z][^]*)/i.test(name)) end = i + 1;
    words.push(rule.slice(i, end).join(' '));
  }
  return words;
}
// Where the part behind the action, "in on eth0" and "log" begins, or 0 without an action.
function bodyStart(rule) {
  let at = rule.findIndex(word => action.test(word)) + 1;
  if (!at) return 0;
  while (/^(?:in|out|log|log-all)$/.test(rule[at] ?? '')) at += rule[at + 1] === 'on' ? 3 : 1;
  return Math.min(at, rule.length);
}
// Phones begin a line with a capital letter. ufw knows its own words only in small letters. Those of a name such as
// Any App In Use stay, because nothing fitting follows them.
function lowerWords(rule) {
  const words = [...rule], small = at => { words[at] = words[at].toLowerCase(); }, is = (at, pattern) => pattern.test(words[at] ?? '');
  let at = 0;
  if (is(0, /^route$/i) && is(1, /^(?:allow|deny|reject|limit|insert|prepend|delete)$/i)) small(at++);
  if (is(at, /^delete$/i) && (is(at + 1, action) || is(at + 1, /^\d+$/))) small(at++);
  else if (is(at, /^insert$/i) && is(at + 1, /^-?\d+$/)) { small(at); at += 2; }
  else if (is(at, /^prepend$/i) && is(at + 1, action)) small(at++);
  const typed = is(at, action);
  if (typed) small(at++);
  // ufw reads "allow Out 25" as out.
  if (typed && is(at, /^(?:in|out)$/i) && words.length > at + 1) small(at);
  const address = /^(?:any|[\da-f]*[.:][\da-f.:]*(?:\/[\d.]+)?)$/i;
  for (; at < words.length; at++) {
    if (is(at, /^(?:in|out)$/i) && is(at + 1, /^(?:on|from|to|log|log-all|proto|port|\d.*)$/i)) small(at);
    else if (is(at, /^on$/i) && is(at - 1, /^(?:in|out)$/)) small(at++);
    else if (is(at, /^log(?:-all)?$/i) && is(at + 1, /^(?:from|to|proto|port|\d.*)$/i)) small(at);
    else if (is(at, /^(?:from|to)$/i) && is(at + 1, address)) { small(at); small(++at); }
    else if (is(at, /^(?:FROM|TO)$/) && at < words.length - 1) small(at);
    else if (is(at, /^proto$/i) && is(at + 1, protocol)) { small(at); small(++at); }
    else if (is(at, /^port$/i) && (is(at + 1, /^\d/) || is(at - 2, /^(?:from|to)$/))) small(at);
    else if (is(at, /^app$/i) && is(at - 2, /^(?:from|to)$/)) small(at);
    // ssh/TCP
    else if (is(at, /^[\w-]+\/(?:tcp|udp)$/i)) words[at] = words[at].replace(/\/.*/, end => end.toLowerCase());
  }
  return words;
}
// Ports as ufw reads them, also from "22 tcp", "tcp 22", "80, 443/tcp" and "port 6000-6007 udp". With an interface or an
// address the rule needs its long form, as in "in on eth0 to any port 22 proto tcp".
function writePorts(rule) {
  const from = bodyStart(rule), typed = rule.slice(from);
  if (!from || !typed.length || typed.some(word => /\s/.test(word))) return rule;
  const head = rule.slice(0, from), body = typed.join(' ').replace(/^(\d+):(?= \D)/, '$1'), first = portsFirst.exec(body), turned = first ? null : protocolFirst.exec(body);
  const [ports, proto, after] = first ? [first[1], first[2], first[3]] : turned ? [turned[2], turned[1], turned[3]] : [];
  if (ports !== undefined && /^\s*(?:$|(?:from|to|proto)\s)/.test(after)) return longForm(head, ['port', portText(ports)], proto, writeParts(after));
  if (/^[\w-]+\/(?:tcp|udp)\s*[,;&+]\s*(?:\d|[\w-]+\/)/i.test(body)) throw new Error(`Write each port on its own line, not ${shown(body)}.`);
  if (ports !== undefined && (proto || /[\s,:-]/.test(ports.trim()) || !isName([ports, ...after.trim().split(/\s+/)]))) throw new Error(behindPort(portText(ports) + (proto ? '/' + proto.toLowerCase() : ''), after));
  // The name of an application may stand in front of from and to.
  const parts = /(?:^|\s)(?:from|to|proto)\s/.exec(body)?.index ?? -1;
  return parts < 0 || /\sapp\s/.test(body) ? rule : [...head, ...body.slice(0, parts).split(' ').filter(Boolean), ...writeParts(body.slice(parts))];
}
// The words behind from, to and proto, with ports as ufw reads them and the protocol of "port 22/tcp" at the end.
function writeParts(typed) {
  let found;
  const words = typed.trim().replace(portPart, (_, blank, list, end) => { found ??= end; return `${blank}port ${portText(list)}`; }).split(/\s+/).filter(Boolean);
  return found && !words.includes('proto') ? [...words, 'proto', found.toLowerCase()] : words;
}
// `what` is a port, service or application, as ['port', '22'] or ['app', 'Nginx Full'], and `rest` the from, to and proto behind it.
function longForm(head, what, proto, rest) {
  const [kind, value] = what, at = rest.indexOf('proto');
  if (at >= 0 && !proto) proto = rest.splice(at, 2)[1];
  proto = proto?.toLowerCase();
  if (!rest.length && !head.includes('on')) return [...head, value + (proto ? '/' + proto : '')];
  const to = rest.indexOf('to');
  if (to >= 0) rest.splice(to + 2, 0, kind, value); else rest.push('to', 'any', kind, value);
  return [...head, ...rest, ...proto ? ['proto', proto] : []];
}
// A service or application in front of from or to, or behind an interface.
function writeName(rule) {
  const from = bodyStart(rule), [name, ...rest] = rule.slice(from);
  if (!from || !name || keyword.test(name) || /^\d[\d,:]*(?:\/|$)/.test(name) || !rest.length && !rule.slice(0, from).includes('on')) return rule;
  const fault = placeFault(name), [, plain, proto] = /^([^]*?)(?:\/(tcp|udp))?$/.exec(name);
  if (fault) throw new Error(fault);
  if (!proto && !service.test(name) && /^[a-z\d][a-z\d-]*$/.test(name)) throw new Error(`Write "to any port ${name}" at the end if ${name} is a service, or "to any app ${name}" if it is an application.`);
  return longForm(rule.slice(0, from), [proto || service.test(name) ? 'port' : 'app', plain], proto, rest);
}

const shown = value => `"${value}"`;
// Why ufw would not take these ports, or ''.
function portFault(ports, proto) {
  const parts = ports.split(','), wrong = parts.find(part => {
    const ends = part.split(':').map(end => /^\d+$/.test(end) ? Number(end) : 0);
    return ends.length > 2 || ends.some(end => end < 1 || end > 65535) || ends.length === 2 && ends[0] >= ends[1];
  });
  if (wrong !== undefined) return `${shown(wrong)} is not a port or range. Enter numbers from 1 to 65535, such as 443 or 6000:6007.`;
  if (/[,:]/.test(ports) && !/^(?:tcp|udp)$/.test(proto)) return `ufw needs a protocol for several ports. Write ${ports}/tcp or ${ports}/udp.`;
  return (ports.match(/[,:]/g)?.length ?? 0) > 14 ? 'ufw takes at most 15 ports in one rule. A range counts as two.' : '';
}
// Why ufw would not take a service with this protocol, or ''.
function serviceFault(name, proto) {
  const other = proto === 'udp' && onlyTcp.test(name) ? 'tcp' : proto === 'tcp' && onlyUdp.test(name) ? 'udp' : '';
  return other && `ufw knows the service ${name} only for ${other}. Leave out ${proto}, or write the number of the port.`;
}
// Reads an address with or without a length or mask, as ufw takes it. Its error says what is wrong.
function readPlace(value) {
  const [host, mask] = value.split('/');
  return mask?.includes('.') ? readIPv4(host) && readIPv4(mask) : mask === undefined ? readAddress(host) : readCidr(value);
}
const isPlace = value => { try { return Boolean(readPlace(value)); } catch { return false; } };
// An address and the port that was typed behind it, as in 192.168.1.10:22 and [fd00::1]:22/tcp, or null. `fault` says why ufw
// would take one of them in no rule. Several ports get the protocol that they need.
function placeAndPort(typed) {
  const [, place, list, end] = /^(\d+(?:\.\d+)+(?:\/[\d.]+)?|\[[^\]]*\]):(\d[\d:,-]*)(?:\/(tcp|udp))?$/i.exec(typed) ?? [], host = place?.replace(/^\[|\]$/g, '');
  if (!host) return null;
  const ports = portText(list), proto = end?.toLowerCase() ?? (/[,:]/.test(ports) ? 'tcp' : '');
  let fault = portFault(ports, proto);
  try { readPlace(host); } catch (error) { fault = error.message; }
  return { host, fault, port: `port ${ports}`, proto: proto && ` proto ${proto}` };
}
// Why one word that looks like an address is none, or how to write it, or '' for another word.
function placeFault(word) {
  const both = placeAndPort(word), bare = word.replace(/^\[([^\]]*)\]$/, '$1');
  if (both) return both.fault || `${shown(word)} is an address with a port. Write "from ${both.host} to any ${both.port}${both.proto}" for requests from this address, or "to ${both.host} ${both.port}${both.proto}" for requests to it.`;
  if (/^\d+(?::\d+){2,}$/.test(word) && !isPlace(word)) return `${shown(word)} is not a port or range. Enter numbers from 1 to 65535, such as 443 or 6000:6007.`;
  if (/^[\w-]+(?:\.[\w-]+)+:\d+$/.test(word) && !/^[\d.:]+$/.test(word)) return 'ufw takes no host names. Write the address, as in "from 192.168.1.10 to any port 22".';
  if (!/^(?:\d+(?:\.\d+)+|[\da-f]*(?::[\da-f]*){2,}(?:\d*(?:\.\d+){3})?)(?:\/[\d.]+)?$/i.test(bare)) return '';
  try { readPlace(bare); } catch (error) { return error.message; }
  return `${shown(bare)} is an address. Write "from ${bare}" for the computers that a request comes from.`;
}
const nameFault = name => /^[a-z\d][\w .+-]*$/i.test(name) && name !== 'all' && name !== 'any' ? '' : `${shown(name)} is not a port, a service or the name of an application.`;
function interfaceFault(name) {
  return name === undefined ? 'The name of the interface is missing behind "on".' : name.length > 15 || /[!:/\s]|^\.{0,2}$/.test(name) ? `${shown(name)} is not the name of an interface.` : '';
}
/** Why ufw would refuse a rule, given as its words without a comment, or ''. Whether an application exists is known only on the server. */
export function ufwFault(rule) {
  let words = [...rule];
  const routed = words[0] === 'route';
  if (routed) words.shift();
  if (words[0] === 'delete') {
    words.shift();
    if (words.length === 1 && /^\d+$/.test(words[0])) return routed ? `Write "delete ${words[0]}" without route.` : '';
  } else if (words[0] === 'insert') {
    if (!/^[1-9]\d*$/.test(words[1] ?? '')) return 'A number from 1 is missing behind "insert".';
    words.splice(0, 2);
  } else if (words[0] === 'prepend') words.shift();
  if (!action.test(words[0] ?? '')) return `${shown(words[0] ?? rule[0])} is not allow, deny, reject or limit.`;
  words.shift();
  const faces = [];
  while (/^(?:in|out)$/.test(words[0] ?? '')) {
    if (words[1] !== 'on') {
      if (routed || faces.length || words.length < 2) return `An interface is missing. Write "${words[0]} on eth0".`;
      words.shift();
      break;
    }
    const fault = interfaceFault(words[2]) || (faces.includes(words[0]) || faces.length && !routed ? 'Only a route rule can name two interfaces, one behind "in on" and one behind "out on".' : '');
    if (fault) return fault;
    faces.push(words[0]);
    words = words.slice(3);
  }
  if (/^log(?:-all)?$/.test(words[0] ?? '')) words.shift();
  if (!words.length) return faces.length ? '' : 'A port, a service or an application is missing.';
  if (words.length === 1 && !faces.length) {
    if (/^(?:in|out|log|log-all)$/i.test(words[0])) return `A port, a service or an application is missing behind "${words[0]}".`;
    const [, name, proto] = /^([^/]*)(?:\/([^]*))?$/.exec(words[0]);
    const place = placeFault(words[0]);
    if (place) return place;
    if (proto !== undefined && /[A-Z ]/.test(name)) return `An application has its protocol already. Leave out "/${proto}".`;
    if (proto !== undefined && !/^(?:tcp|udp|any)$/.test(proto)) return `${shown(proto)} is not a protocol. Write /tcp or /udp behind the port.`;
    if (/^[\d,:-]+$/.test(name)) return portFault(name, proto);
    if (serviceFault(name, proto)) return serviceFault(name, proto);
    return /[,:]/.test(name) ? `Write numbers in place of ${shown(name)}. ufw takes a list or a range only of port numbers.` : nameFault(name);
  }
  const has = {}, apps = new Set(), versions = new Set();
  let side = '';
  for (let i = 0; i < words.length; i += 2) {
    const [word, value] = words.slice(i, i + 2);
    // The port or service in front is right, but not what stands behind it.
    if (!i && value !== undefined && (/^\d[\d,:-]*(?:\/(?:tcp|udp))?$/i.test(word) || service.test(word.replace(/\/(?:tcp|udp)$/i, '')))) return behindPort(word, words.slice(1).join(' '));
    if (!/^(?:from|to|port|app|proto)$/.test(word)) return `${shown(word)} is not expected here. Write a rule as "from 10.0.0.0/8 to any port 22 proto tcp".`;
    if (value === undefined) return `The value behind "${word}" is missing.`;
    if (word === 'from' || word === 'to') side = word;
    const key = word === 'port' || word === 'app' ? side + ' port' : word;
    if (key === ' port') return `Write "to any" in front of "${word} ${value}".`;
    if (key in has) return `"${word}" stands twice in this rule.`;
    has[key] = value;
    if (word === 'app') { apps.add(key); if (nameFault(value)) return nameFault(value); }
    if (word === 'proto' && !protocols.includes(value)) return `${shown(value)} is not a protocol that ufw knows. Write tcp or udp.`;
    if ((word === 'from' || word === 'to') && value !== 'any') {
      const both = placeAndPort(value);
      if (both) return both.fault || `${shown(value)} is an address with a port. Write "${word} ${both.host}${word === 'from' ? ' to any' : ''} ${both.port}${both.proto}".`;
      try { versions.add(readPlace(value).version); } catch (error) { return error.message; }
      if (value.includes('%')) return `ufw takes no interface name behind the address. Leave out ${value.slice(value.indexOf('%'))}.`;
    }
  }
  if (has.proto !== undefined && !faces.length && !('from' in has) && !('to' in has)) return `A port or an address is missing. Write "proto ${has.proto} from any", or a port such as 22/tcp.`;
  if (versions.size > 1) return 'The addresses behind "from" and "to" are an IPv4 and an IPv6 address.';
  if (apps.size && has.proto !== undefined) return `An application has its protocol already. Leave out "proto ${has.proto}".`;
  for (const side of ['from port', 'to port']) {
    const ports = has[side];
    if (ports === undefined || apps.has(side)) continue;
    if (!/^(?:tcp|udp|any)$/.test(has.proto ?? 'any')) return `The protocol ${has.proto} has no ports.`;
    const fault = /^[\d,:-]+$/.test(ports) ? portFault(ports, has.proto).replace(/Write \S+\/tcp or \S+\/udp/, 'Write "proto tcp" or "proto udp" behind them') : ports === 'any' ? '' : /^[\w-]+$/.test(ports) ? nameFault(ports) : `${shown(ports)} is not a port or a service.`;
    if (fault || serviceFault(ports, has.proto)) return fault || serviceFault(ports, has.proto);
  }
  // A service with one protocol sets it for the whole rule.
  const single = ['from port', 'to port'].filter(side => !apps.has(side)).map(side => has[side]).filter(name => onlyTcp.test(name) || onlyUdp.test(name));
  if (single.length && apps.size || single.length > 1 && onlyTcp.test(single[0]) !== onlyTcp.test(single[1])) return `ufw does not take the service ${single[0]} together with ${apps.size ? 'an application' : 'the service ' + single[1]}. Write the number of its port.`;
  if (/^(?:ipv6|igmp)$/.test(has.proto) && versions.has(6)) return `The protocol ${has.proto} works only with IPv4 addresses.`;
  return '';
}

// A typed line as [words, comment]. The comment of a rule takes the rest of the line, where an apostrophe is no quote. It
// stays in the comment as '.
function lineWords(line) {
  for (const { index, 0: { length } } of line.matchAll(/\s(?:comment|COMMENT|(?<=(?:\d|tcp|udp)\s)Comment)\s+(?=\S)/g)) {
    let words;
    try { words = shellSplit(line.slice(0, index) + ' x'); } catch { continue; }
    if (words.length < 2 || words.at(-1) !== 'x') continue;
    const typed = line.slice(index + length).trim();
    if (/^["']/.test(typed)) try { return [words.slice(0, -1), shellSplit(typed).join(' ')]; } catch { /* An apostrophe follows. */ }
    // Pairs of quotes around whole words are left out.
    return [words.slice(0, -1), typed.replace(/(^|\s)(?:'([^']*(?:(?<=[\p{L}\p{N}])'(?=[\p{L}\p{N}])[^']*)*)'|"([^"]*)")(?=\s|$)/gu, (_, blank, single, double) => blank + (single ?? double)).replace(/\\(.)/g, '$1')];
  }
  return [shellSplit(line)];
}
// Commands of ufw that are no rules, behind the word ufw and without it.
const others = /^(?:enable|disable|reload|reset|status|show|logging|default|help|version|app|--?\w[\w-]*)$/i;
const alone = /^(?:enable|disable|reload|status(?: (?:verbose|numbered))?|default (?:allow|deny|reject)(?: (?:incoming|outgoing|routed))?|logging (?:on|off|low|medium|high|full))$/i;
/**
 * A typed line, such as "22 tcp", "Nginx Full" or "sudo ufw deny 23", as { words, comment, note } of the command behind "ufw", or
 * null for an empty line. `note` says what may be wrong with it. Throws an error that says what ufw would not take.
 */
export function readUfwRule(line) {
  // A number or sign of a list is no part of the rule.
  const [words, comment] = lineWords(line.replace(/^\s*(?:[-*•–]|\d+[.)])\s+(?=\S)/, '')), at = /^sudo$/i.test(words[0] ?? '') ? 1 : 0, whole = /^ufw$/i.test(words[at] ?? '');
  let rule = whole ? words.slice(at + 1) : words;
  // ufw writes its other commands itself in small letters, but not the word app.
  if (whole && others.test(rule[0] ?? '')) rule[0] = rule[0].toLowerCase();
  rule = lowerWords(rule);
  if (!rule.length) return null;
  if (!whole && alone.test(rule.join(' '))) return { words: rule.map(word => word.toLowerCase()), comment };
  if (rule[0] === 'app' ? whole || /^(?:list|info|update|default)$/.test(rule[1] ?? '') : whole && others.test(rule[0])) return { words: joinNames(rule), comment };
  if (!action.test(rule[0]) && !(/^(?:route|insert|prepend|delete)$/.test(rule[0]) && (whole || rule.length > 1))) rule.unshift('allow');
  // "22 log" is "log 22" for ufw.
  if (/^log(?:-all)?$/.test(rule.at(-1)) && bodyStart(rule) < rule.length) rule.splice(bodyStart(rule), 0, rule.pop());
  if (/^(?:comment|COMMENT)$/.test(rule.at(-1)) && bodyStart(rule) < rule.length) throw new Error('The text of the remark is missing behind "comment".');
  rule = writeName(joinNames(writePorts(rule)));
  const fault = ufwFault(rule);
  if (fault) throw new Error(fault);
  return { words: rule, comment, note: ruleNote(rule, words) };
}
// What may be wrong with a rule that ufw's own parser takes. `typed` are the words of the line, where quotes hold a name together.
function ruleNote(rule, typed) {
  const name = rule.find(word => /^\d+ /.test(word) && !typed.includes(word));
  if (name && name !== '7 Days to Die') return `${shown(name)} was read as the name of an application. For port ${name.match(/^\d+/)[0]} write ${shown(`${name.match(/^\d+/)[0]} comment ${name.replace(/^\d+ /, '')}`)}.`;
  const known = rule.map((word, i) => /^([a-z][\w-]*)\/(tcp|udp)$/.exec(word)?.slice(1) ?? (rule[i - 1] === 'port' ? [word, rule[rule.indexOf('proto') + 1]] : [])).find(([service, proto]) => proto === 'udp' ? mostlyTcp.test(service) : proto === 'tcp' && mostlyUdp.test(service));
  return known ? `Many servers know the service ${known[0]} only for ${known[1] === 'udp' ? 'tcp' : 'udp'}, and ufw refuses the rule there. The number of the port works everywhere.` : undefined;
}
