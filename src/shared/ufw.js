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
const portList = '\\d+(?:\\s*[-:]\\s*\\d+)?(?:(?:\\s*,\\s*|\\s+)\\d+(?:\\s*[-:]\\s*\\d+)?)*', portEnd = '(?:\\s*\\/\\s*|\\s+)';
const portsFirst = new RegExp(`^(?:port\\s+)?(${portList})(?:${portEnd}(tcp|udp))?(?=\\s|$)([^]*)$`, 'i'), protocolFirst = new RegExp(`^(tcp|udp)${portEnd}(?:port\\s+)?(${portList})(?=\\s|$)([^]*)$`, 'i');
const portPart = new RegExp(`(^|\\s)port\\s+(${portList})(?:${portEnd}(tcp|udp))?(?=\\s|$)`, 'gi');
// 80, 443 and 6000-6007 as ufw writes them: 80,443 and 6000:6007.
const portText = typed => typed.replace(/\s*[-:]\s*/g, ':').replace(/[\s,]+/g, ',');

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
    // A name may begin with a digit, but 80,443 are ports.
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
  const head = rule.slice(0, from), body = typed.join(' '), first = portsFirst.exec(body), turned = first ? null : protocolFirst.exec(body);
  const [ports, proto, after] = first ? [first[1], first[2], first[3]] : turned ? [turned[2], turned[1], turned[3]] : [];
  if (ports !== undefined && /^\s*(?:$|(?:from|to|proto)\s)/.test(after)) return longForm(head, ['port', portText(ports)], proto, writeParts(after));
  if (ports !== undefined && proto) throw new Error(`"${after.trim()}" behind the port is not part of a rule. Write a remark as "comment ${after.trim()}".`);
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
  const [, plain, proto] = /^([^]*?)(?:\/(tcp|udp))?$/.exec(name);
  if (!proto && !service.test(name) && /^[a-z\d-]+$/.test(name)) throw new Error(`Write "to any port ${name}" at the end if ${name} is a service, or "to any app ${name}" if it is an application.`);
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
    if (/^[\da-f]*(?:[.:][\da-f]*){2,}(?:\/[\d.]+)?$/i.test(words[0])) return `${shown(words[0])} is an address. Write "from ${words[0]}" for the computers that a request comes from.`;
    if (proto !== undefined && /[A-Z ]/.test(name)) return `An application has its protocol already. Leave out "/${proto}".`;
    if (proto !== undefined && !/^(?:tcp|udp|any)$/.test(proto)) return `${shown(proto)} is not a protocol. Write /tcp or /udp behind the port.`;
    if (/^[\d,:-]+$/.test(name)) return portFault(name, proto);
    return /[,:]/.test(name) ? `Write numbers in place of ${shown(name)}. ufw takes a list or a range only of port numbers.` : nameFault(name);
  }
  const has = {}, apps = new Set(), versions = new Set();
  let side = '';
  for (let i = 0; i < words.length; i += 2) {
    const [word, value] = words.slice(i, i + 2);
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
      try {
        // ufw also takes a mask such as 10.0.0.0/255.0.0.0.
        const [host, mask] = value.split('/');
        versions.add((mask?.includes('.') ? readIPv4(host) && readIPv4(mask) : mask === undefined ? readAddress(host) : readCidr(value)).version);
      } catch (error) { return error.message; }
      if (value.includes('%')) return `ufw takes no interface name behind the address. Leave out ${value.slice(value.indexOf('%'))}.`;
    }
  }
  if (versions.size > 1) return 'The addresses behind "from" and "to" are an IPv4 and an IPv6 address.';
  if (apps.size && has.proto !== undefined) return `An application has its protocol already. Leave out "proto ${has.proto}".`;
  for (const side of ['from port', 'to port']) {
    const ports = has[side];
    if (ports === undefined || apps.has(side)) continue;
    if (!/^(?:tcp|udp|any)$/.test(has.proto ?? 'any')) return `The protocol ${has.proto} has no ports.`;
    const fault = /^[\d,:-]+$/.test(ports) ? portFault(ports, has.proto).replace(/Write \S+\/tcp or \S+\/udp/, 'Write "proto tcp" or "proto udp" behind them') : ports === 'any' ? '' : /^[\w-]+$/.test(ports) ? nameFault(ports) : `${shown(ports)} is not a port or a service.`;
    if (fault) return fault;
  }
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
 * A typed line, such as "22 tcp", "Nginx Full" or "sudo ufw deny 23", as { words, comment } of the command behind "ufw", or
 * null for an empty line. Throws an error that says what ufw would not take.
 */
export function readUfwRule(line) {
  const [words, comment] = lineWords(line), at = /^sudo$/i.test(words[0] ?? '') ? 1 : 0, whole = /^ufw$/i.test(words[at] ?? '');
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
  rule = writeName(joinNames(writePorts(rule)));
  const fault = ufwFault(rule);
  if (fault) throw new Error(fault);
  return { words: rule, comment };
}
