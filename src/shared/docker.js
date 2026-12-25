// Reading docker run commands and writing the matching Compose file. Used by Docker Run Builder,
// Compose Generator, Compose Analyzer and Docker Run to Compose. At the end are the CMD and COPY lines of
// Dockerfile Generator. No page access.
import { composeQuote, composeText, pathWord, readCommand, shellOnly, shellParts, shellQuote, takeVariables, typed, yamlQuote } from './quote.js';
import { valueText } from './numbers.js';
import { readIPv4, readIPv6 } from './readers.js';

const switches = new Set(['detach', 'disable-content-trust', 'help', 'init', 'interactive', 'no-healthcheck', 'oom-kill-disable', 'privileged', 'publish-all', 'quiet', 'read-only', 'replace', 'rm', 'sig-proxy', 'tty', 'use-api-socket']);
const short = { a: 'attach', c: 'cpu-shares', d: 'detach', e: 'env', h: 'hostname', i: 'interactive', l: 'label', m: 'memory', p: 'publish', P: 'publish-all', q: 'quiet', t: 'tty', u: 'user', v: 'volume', w: 'workdir' };
const renamed = { net: 'network', 'net-alias': 'network-alias', 'dns-opt': 'dns-option' };
const commas = value => value.match(/(?:"[^"]*"|[^,])+/g)?.map(part => part.replace(/^"(.*)"$/s, '$1').replace(/="(?<!="[^]*?=")(.*)"$/s, '=$1')) || [];
const split = (text, mark) => { const at = text.indexOf(mark); return at < 0 ? [text] : [text.slice(0, at), text.slice(at + mark.length)]; };

/**
 * Reads the words after "docker run" as { options, image, command, missing }. Each option is
 * { name, value, words }: the long name without dashes, its value (true for a switch, or false as in
 * --init=false) and the words that write it. `missing` is an option at the end that lacks its value.
 */
export function dockerOptions(words) {
  const options = [];
  let i = 0;
  const found = (name, value, written) => options.push({ name: renamed[name] || name, value, words: written });
  for (; i < words.length; i++) {
    const word = words[i];
    if (word === '--') { i++; break; }
    if (word[0] !== '-' || word === '-') break;
    if (word.startsWith('--')) {
      const [flag, inline] = split(word, '='), name = flag.slice(2);
      if (switches.has(name)) { found(name, inline === undefined || /^(?:1|t|true)$/i.test(inline), [word]); continue; }
      if (inline !== undefined) { found(name, inline, [word]); continue; }
      if (i + 1 >= words.length) return { options, image: '', command: [], missing: word };
      found(name, words[i + 1], [word, words[++i]]);
      continue;
    }
    for (let j = 1; j < word.length; j++) {
      const name = short[word[j]];
      if (!name) { found('', word, [word]); break; }
      if (switches.has(name)) {
        if (word[j + 1] === '=') { const yes = /^(?:1|t|true)$/i.test(word.slice(j + 2)); found(name, yes, ['-' + word[j] + (yes ? '' : word.slice(j + 1))]); break; }
        found(name, true, ['-' + word[j]]);
        continue;
      }
      const inline = word.slice(j + 1).replace(/^=/, '');
      if (!inline && i + 1 >= words.length) return { options, image: '', command: [], missing: '-' + word[j] };
      const value = inline || words[++i];
      found(name, value, ['-' + word[j], value]);
      break;
    }
  }
  return { options, image: words[i] || '', command: words.slice(i + 1) };
}

const globalValues = new Set(['--config', '-c', '--context', '-H', '--host', '-l', '--log-level', '--tlscacert', '--tlscert', '--tlskey']);
const program = /^(?:.*[\\/]|\w+=)?(?:docker|podman|nerdctl)(?:\.exe)?$/s;
// Words before a command that say nothing about the container, with their options that take a value.
const wrappers = new Map([...['exec', 'time', 'nohup', 'command', 'then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{', '~'].map(word => [word, []]),
  ['sudo', ['-u', '-g', '-h', '-p', '-C', '-r', '-t', '-U', '-D', '-R', '-T', '--user', '--group', '--host', '--prompt']], ['doas', ['-u', '-C']], ['env', ['-u', '-C', '--unset', '--chdir']], ['nice', ['-n']]]);
// The end of a prompt, such as user@host:~$ or [root@nas ~]#.
const promptEnd = /[$#%>\u276f\u279c\u00bb\u2717]$/;
// A prompt at the start of a line with docker directly after it: $, user@host:~$, [root@nas ~]#, PS C:\Users\me> or C:\>.
const prompt = /^(?:\([^)\n]*\)[ \t]*)?(?:PS(?:[ \t][^\n>]*)?|[A-Za-z]:[\\/][^\n>]*|\[[^\]\n]*\]|[^\s@'"=]+@[^\n$#%>'"=;|&]*|[~/][^\s$#%>'"=;|&]*)?(?<![$%#>\u276f\u279c\u00bb])[$%#>\u276f\u279c\u00bb]+(?![$%#>\u276f\u279c\u00bb])[ \t]*(?=(?:(?:sudo|doas)[ \t]+)?(?:[^\s'"]*[\\/])?(?:docker|podman|nerdctl)(?:\.exe)?[ \t])/;
// A bare # is a comment unless `hash` is set. After a prompt, wrapped lines may start with > or >>.
function withoutPrompts(text, hash) {
  let found = false;
  const out = text.replace(/^([ \t]*)(\S[^\n]{0,300})/gm, (line, pad, start) => {
    const [mark] = prompt.exec(start) || [''];
    if (!mark || !hash && mark[0] === '#') return line;
    found = true;
    return pad + start.slice(mark.length);
  });
  return found ? out.replace(/([\\`^][ \t]*\r?\n)>{1,2}(?=[ \t])/g, '$1') : out;
}
// What the words before docker say apart from prompts, sudo and the like, such as "ssh nas".
function wordsBefore(words) {
  const out = [];
  for (let i = words.findLastIndex(word => promptEnd.test(word)) + 1; i < words.length; i++) {
    const values = wrappers.get(words[i]);
    if (!values) { out.push(words[i]); continue; }
    while (words[i + 1]?.[0] === '-') i += values.includes(words[i + 1]) ? 2 : 1;
  }
  return out.join(' ');
}
// The words after "docker run" as { run, lead }, where `lead` is what stands before docker. `docker` is set when a docker command
// starts the words. Accepts options of docker itself, "docker container run", "docker create", podman and nerdctl.
function runWords(words) {
  const before = at => wordsBefore(words.slice(0, at).map(typed));
  let docker;
  for (let at = 0; at < words.length; at++) {
    if (!program.test(words[at])) continue;
    docker ??= !before(at);
    let i = at + 1;
    while (words[i]?.[0] === '-') i += globalValues.has(words[i]) ? 2 : 1;
    if (words[i] === 'container') i++;
    if (words[i] === 'run' || words[i] === 'create') return { docker, run: words.slice(i + 1), lead: before(at) };
  }
  return { docker };
}
// Reads the first command of a text. `parsed` is set for docker run.
function readFirst(text, loose) {
  for (let through = 0; ;) {
    const { words, rest, redirects } = readCommand(text, { variables: true, through, groups: true }), end = text.length - rest.length;
    const { docker, run, lead = '' } = loose ? { run: words.slice(words[0] === 'run' ? 1 : 0) } : runWords(words);
    let parsed = run && dockerOptions(run);
    // A command wrapped over lines without backslashes: the next line belongs to it until there is an image.
    if (parsed && !lead && (!parsed.image || parsed.missing) && /^[\r\n]/.test(rest) && rest.trim()) { through = end + 1; continue; }
    if (parsed?.missing && !lead) throw new Error(`${parsed.missing} needs a value after it.`);
    if (lead && !parsed.image) parsed = null;
    // The end of a block, as in "; fi", says nothing.
    const following = /^(?:[\s;&)}]|(?:fi|done)\b)*$/.test(rest) ? '' : rest.trim().replace(/^\)\s*/, '');
    return { words, docker, parsed, end, lead, after: [...redirects, following].filter(Boolean).join(' ') };
  }
}
// The docker run command inside $(...) or quotes, as in ssh nas 'docker run nginx'.
function runInside(words) {
  for (const [at, word] of words.map(typed).entries()) {
    const inner = /\$\((?<!\$\([^]*?\$\()([^]*)\)/.exec(word)?.[1] ?? word;
    if (!/\s/.test(inner) || !/(?:docker|podman|nerdctl)(?:\.exe)?\s/.test(inner) || !/(?:run|create)\s/.test(inner)) continue;
    try {
      const { run } = findRun(inner, true);
      if (run) return { ...run, others: [wordsBefore(words.slice(0, at).map(typed)), ...run.others].filter(Boolean) };
    } catch { /* Ordinary text, for example with an apostrophe. */ }
  }
}
// Finds docker run among the commands of a text. A command that starts with it goes before one that only mentions it, such as
// "ssh nas docker run nginx" or "echo docker run". With `strict`, only the first kind counts.
function findRun(text, strict) {
  const before = [];
  let docker = false, other;
  try {
    while (text.trim()) {
      const first = readFirst(text), whole = text.slice(0, first.end).trim();
      const result = (run, lead) => ({ ...run, others: [...before, lead, ...(run.others || []), first.after].filter(Boolean) });
      if (first.parsed && !first.lead) return { run: result(first.parsed) };
      docker ||= first.docker;
      if (!strict && !other) {
        const inside = first.parsed ? null : runInside(first.words);
        if (first.parsed || inside) other = result(first.parsed || inside, first.lead);
      }
      if (whole) before.push(whole.replace(/^[({]\s*/, ''));
      text = text.slice(first.end).replace(/^\s*[;|&)]*/, '');
    }
  } catch (error) { if (!other) throw error; }
  return { run: other, docker };
}
/**
 * Finds and reads the docker run command in a pasted text. When the text has no docker command at
 * all, `loose` accepts what follows "docker run" alone. Returns null when there is none, otherwise
 * dockerOptions() plus `others`: the commands and words before and after it, and its redirects.
 */
export function readDockerRun(source, { loose = false } = {}) {
  const text = withoutPrompts(source, false), bare = loose && /^\s*(?:-|run\s)/.test(text);
  const found = findRun(text, bare);
  if (found.run) return found.run;
  // Lines that start with # may be typed as root.
  const typedByRoot = bare ? text : withoutPrompts(source, true), run = typedByRoot !== text && findRun(typedByRoot).run;
  if (run) return run;
  if (!loose || found.docker || !text.trim() || !bare && /(?:docker|podman|nerdctl)\s+(?:container\s+)?(?:run|create)\b/.test(text)) return null;
  const { words, parsed, after } = readFirst(text, true);
  return words.length ? { ...parsed, others: [after].filter(Boolean) } : null;
}

const scalar = { restart: 'restart', user: 'user', workdir: 'working_dir', hostname: 'hostname', domainname: 'domainname', platform: 'platform', pull: 'pull_policy', memory: 'mem_limit', 'memory-reservation': 'mem_reservation', 'memory-swap': 'memswap_limit', 'memory-swappiness': 'mem_swappiness', cpus: 'cpus', 'cpu-shares': 'cpu_shares', 'cpu-period': 'cpu_period', 'cpu-quota': 'cpu_quota', 'cpu-rt-period': 'cpu_rt_period', 'cpu-rt-runtime': 'cpu_rt_runtime', 'cpu-count': 'cpu_count', 'cpu-percent': 'cpu_percent', 'cpuset-cpus': 'cpuset', 'shm-size': 'shm_size', 'pids-limit': 'pids_limit', 'oom-score-adj': 'oom_score_adj', ipc: 'ipc', pid: 'pid', uts: 'uts', userns: 'userns_mode', cgroupns: 'cgroup', 'cgroup-parent': 'cgroup_parent', isolation: 'isolation', runtime: 'runtime', 'mac-address': 'mac_address', 'stop-signal': 'stop_signal' };
const list = { publish: 'ports', env: 'environment', 'env-file': 'env_file', label: 'labels', 'label-file': 'label_file', dns: 'dns', 'dns-search': 'dns_search', 'dns-option': 'dns_opt', 'add-host': 'extra_hosts', 'cap-add': 'cap_add', 'cap-drop': 'cap_drop', device: 'devices', 'device-cgroup-rule': 'device_cgroup_rules', 'group-add': 'group_add', 'security-opt': 'security_opt', expose: 'expose', tmpfs: 'tmpfs', link: 'external_links', annotation: 'annotations', sysctl: 'sysctls' };
const on = { init: 'init', interactive: 'stdin_open', tty: 'tty', privileged: 'privileged', 'read-only': 'read_only', 'oom-kill-disable': 'oom_kill_disable' };
const health = { 'health-cmd': 'test', 'health-interval': 'interval', 'health-timeout': 'timeout', 'health-retries': 'retries', 'health-start-period': 'start_period', 'health-start-interval': 'start_interval' };
const order = ['image', 'container_name', 'pull_policy', 'restart', 'networks', 'network_mode', 'ports', 'volumes', 'environment'];

/** The name of a volume in "name:/path", or nothing for a folder of the host. */
const volumeName = source => /^[A-Za-z0-9][\w.-]*$/.test(source) ? source : undefined;
function gpuDevice(value) {
  const parts = commas(value), device = { driver: 'nvidia' };
  if (value === 'all' || /^\d+$/.test(value)) device.count = value === 'all' ? 'all' : Number(value);
  else if (/^device=/.test(parts[0] || '') && parts.slice(1).every(part => !part.includes('='))) device.device_ids = [...parts[0].slice(7).split(','), ...parts.slice(1)];
  else return null;
  return { ...device, capabilities: ['gpu'] };
}
function mountEntry(value) {
  const mount = { type: 'volume' }, extra = {};
  for (const part of commas(value)) {
    const [key, text = 'true'] = split(part, '='), yes = /^(?:1|t|true)$/i.test(text);
    if (key === 'type') mount.type = text;
    else if (key === 'source' || key === 'src') mount.source = text;
    else if (['target', 'destination', 'dst'].includes(key)) mount.target = text;
    else if (key === 'readonly' || key === 'ro') { if (yes) mount.read_only = true; }
    else if (key === 'bind-propagation') extra.propagation = text;
    else if (key === 'volume-nocopy') { if (yes) extra.nocopy = true; }
    else if (key === 'volume-subpath') extra.subpath = text;
    else if (key === 'tmpfs-size') extra.size = text;
    else return null;
  }
  return mount.target ? { ...mount, ...(Object.keys(extra).length ? { [mount.type]: extra } : {}) } : null;
}

// The parts of an image name: [host[:port]/]path[:tag][@digest], where only the host may have capital letters.
const imagePart = '[a-z\\d]+(?:(?:\\.|_{1,2}|-+)[a-z\\d]+)*', imageHost = '(?:[A-Za-z\\d](?:[A-Za-z\\d.-]*[A-Za-z\\d])?|\\[[\\da-fA-F:]+\\])(?::\\d+)?';
const imageName = new RegExp(`^(?:${imageHost}/)?${imagePart}(?:/${imagePart})*(?::\\w[\\w.-]{0,127})?(?:@[A-Za-z][A-Za-z\\d]*(?:[-_+.][A-Za-z][A-Za-z\\d]*)*:[\\da-fA-F]{32,})?$`);
// In the fields Image, Ports and Volumes, variables such as $TAG and ${PORT:-8080} are filled in by the shell and by Compose. takeVariables() writes
// one of these characters for each while the value is checked.
const variable = /[\uFDD2-\uFDEF]/;
// A digit fits everywhere in a name where a variable can stand. Of a digest, only what stands behind sha256: may be one, or all of it.
const isImage = text => imageName.test(text.replace(/@(?:[a-z\d]+:)?[\uFDD2-\uFDEF]$/i, '').replace(/[\uFDD2-\uFDEF]/g, '1'));
/** The typed name of an image as a word for shellQuote() and composeQuote(), or an error that says what docker does not accept in it. */
export function readImage(value) {
  const { text: name, restore } = takeVariables(value.trim()), fail = why => new Error(typed(restore(`"${name}" in Image is not the name of an image${why}.`)));
  if (isImage(name)) return restore(name);
  if (name[0] === '-') throw fail(', but looks like an option. Enter options under Extra arguments');
  if (/\s/.test(name)) throw fail(', because it has a blank in it');
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(name)) throw fail(`. Leave out ${name.match(/^[^:]+:\/\//)[0]}`);
  const [, host = '', path] = /^((?:[^/.:]*[.:][^/]*|localhost)\/)?([^]*)$/.exec(name), lower = path.replace(/^[^:@]*/, part => part.toLowerCase());
  if (lower !== path && isImage(host + lower)) throw fail(`, because it has capital letters. Write ${host}${lower}`);
  throw fail('. Write it as nginx, nginx:1.27 or registry.example.com/team/app:1.0');
}
/**
 * The typed ports as docker run -p takes them, from lines or a list with commas, as [ip:][host port:]container port[/protocol],
 * as words for shellQuote() and composeQuote(). Fails with the entry that docker does not accept.
 */
export function readPublished(value) {
  const found = [];
  for (const typedLine of value.split('\n')) {
    // The long form of docker, such as published=8080,target=80, has commas of its own.
    const entries = /(?:^|,)\s*(?:target|published)\s*=/.test(typedLine) ? [typedLine.trim()] : typedLine.split(/[\s,]+/);
    for (const { text: entry, restore } of entries.filter(Boolean).map(text => takeVariables(text))) {
      const fail = why => new Error(typed(restore(`"${entry}" in Ports is not a port to publish: ${why}.`)));
      let written = entry;
      if (entry.includes('=')) {
        const { target, published = '', protocol = '', ...others } = Object.fromEntries(entry.split(',').map(part => part.split('=').map(text => text.trim())));
        const unknown = Object.keys(others).filter(key => key !== 'mode');
        if (!target || unknown.length) throw fail(target ? `it cannot have ${unknown.join(', ')}` : 'it has no target');
        written = `${published ? published + ':' : ''}${target}${protocol ? '/' + protocol : ''}`;
      }
      const [, ip, host, container, protocol = 'tcp'] = /^(?:(?:(\[[^\]]*\]|[^:[\]]*):)?([^:]*):)?([^:/]*)(?:\/([^/]*))?$/.exec(written) || [];
      if (container === undefined) throw fail('write it as host:container, such as 8080:80 or 127.0.0.1:8080:80');
      // The first and the last port, or null when a variable stands for one.
      const range = (text, least, what) => {
        if (variable.test(text) && /^[\d\uFDD2-\uFDEF-]+$/.test(text)) return null;
        const [first, last = first] = /^\d+(?:-\d+)?$/.test(text) ? text.split('-').map(Number) : [];
        if (first === undefined) throw fail(text ? `${text} is not a number` : `it has no ${what}`);
        if ([first, last].some(port => port < least || port > 65535)) throw fail(`${text} is not from ${least} to 65535`);
        if (last < first) throw fail(`${text} runs backwards`);
        return [first, last];
      };
      const inside = range(container, 1, 'port of the container'), outside = host ? range(host, 0, 'port of the host') : null, several = inside && inside[1] > inside[0];
      if (outside && several && outside[1] - outside[0] !== inside[1] - inside[0]) throw fail('both ranges need the same length');
      if (!/^(?:tcp|udp|sctp)$/i.test(protocol) && !variable.test(protocol)) throw fail(protocol ? `${protocol} is not a protocol. Use tcp, udp or sctp` : 'there is no protocol after the /');
      if (ip && !variable.test(ip)) try { if (ip[0] === '[') readIPv6(ip.slice(1, -1)); else readIPv4(ip); } catch (error) { throw fail(error.message.replace(/\.$/, '')); }
      // Only one container port can be reached at a port of the host. For a single port, docker picks a free one of a range.
      const fixed = outside?.[0] && (outside[1] === outside[0] || several) ? outside : null, word = restore(written);
      const taken = fixed && found.find(other => other.fixed && other.fixed[0] <= fixed[1] && other.fixed[1] >= fixed[0] && other.protocol === protocol.toLowerCase()
        && (other.ip === ip || !other.ip || !ip || [other.ip, ip].some(address => /^(?:0\.0\.0\.0|\[::\])$/.test(address)) && other.ip[0] === '[' === (ip[0] === '[')) && other.word !== word);
      if (taken) throw fail(`the port of the host is used by ${typed(taken.word)} already`);
      found.push({ word, ip, fixed, protocol: protocol.toLowerCase() });
    }
  }
  return found.map(({ word }) => word);
}
/** A typed volume of docker run -v as a word for shellQuote() and composeQuote(), or an error that says what docker does not accept in it. */
export function readVolume(typedValue) {
  const { text: value, restore } = takeVariables(typedValue, { inPath: true }), word = restore(pathWord(value));
  const fail = why => new Error(typed(restore(`"${value}" in Volumes ${why}.`)));
  // C:\data and C:/data are folders of Windows, and x:/data is a volume with the name x.
  const drive = /^[A-Za-z]:(?:\\|\/(?=[^:]*:(?:[\\/]|[A-Za-z]:[\\/])))/.exec(value)?.[0] ?? '', inner = text => /^[A-Za-z]:[\\/]/.test(text);
  const parts = value.slice(drive.length).split(':');
  parts[0] = drive + parts[0];
  // A container of Windows has drives as well.
  for (let i = 1; i < parts.length - 1; i++) if (inner(`${parts[i]}:${parts[i + 1]}`)) parts.splice(i, 2, `${parts[i]}:${parts[i + 1]}`);
  const absolute = text => text[0] === '/' || variable.test(text[0]) || inner(text);
  if (parts.length === 1) { if (!absolute(parts[0])) throw fail('has no path in the container. Write it as folder:/path or name:/path'); return word; }
  const [source, target, mode, ...more] = parts;
  if (more.length) throw fail('has too many parts. Write it as folder:/path or folder:/path:ro');
  if (!source) throw fail('has nothing before the colon. Write the folder or the name of a volume there');
  if (!absolute(target)) throw fail(`needs a path in the container that starts with /, not "${target}"`);
  if (/^\/+$/.test(target)) throw fail('would replace the root folder of the container. Choose a folder in it, such as /data');
  if (mode !== undefined && !mode.split(',').every(option => variable.test(option) || /^(?:ro|rw|z|Z|nocopy|copy|U|exec|noexec|(?:r?shared|r?slave|r?private)|cached|delegated|consistent)$/.test(option))) throw fail(`ends in "${mode}", which is no option of a volume. Use ro for a volume that cannot be written to`);
  if (!drive && !/^(?:[/~.$`\\\uFDD2-\uFDEF]|[A-Za-z\d][\w.\uFDD2-\uFDEF-]+$)/.test(source)) throw fail(`starts with "${source}", which is no volume name${source.length < 2 ? ', because that needs two characters or more' : ''}. For a folder write ./${source}`);
  return word;
}

/**
 * A Compose file with one service for a command from dockerOptions(). Values may hold shell
 * variables from readCommand(). Returns { text, notes }, where notes name what was left out.
 */
export function composeFile({ options, image, command = [] }, { service: serviceName, containerName }) {
  const service = { image }, left = [], notes = [], volumes = new Map(), networks = new Map();
  const push = (key, value) => { const values = service[key] ||= []; if (!values.some(item => JSON.stringify(item) === JSON.stringify(value))) values.push(value); };
  const inside = (key, name, value) => { (service[key] ||= {})[name] = value; };
  const address = {};
  if (containerName) service.container_name = containerName;
  const attach = (name, settings = {}) => {
    const key = composeText(name).replace(/[^\w.-]+/g, '_').replace(/^_+(?=.)|_+$/g, '') || 'network';
    networks.set(key, name);
    inside('networks', key, { ...service.networks?.[key], ...settings });
  };
  for (const { name, value, words } of options) {
    // These switches are off in Compose as well, unless an earlier option turned one on.
    if (value === false) { delete service[on[name]]; continue; }
    if (scalar[name]) service[scalar[name]] = value;
    else if (list[name]) push(list[name], value);
    else if (on[name]) service[on[name]] = true;
    else if (health[name]) inside('healthcheck', health[name], value);
    else if (name === 'no-healthcheck') service.healthcheck = { disable: true };
    else if (name === 'volume') {
      push('volumes', value);
      const [source, target] = split(value, ':'), volume = target !== undefined && !(source.length === 1 && /^[\\/]/.test(target)) && volumeName(source);
      if (volume) volumes.set(volume, volume);
    } else if (name === 'mount') {
      const mount = mountEntry(value);
      if (!mount) { left.push(words); continue; }
      push('volumes', mount);
      if (mount.type === 'volume' && volumeName(mount.source || '')) volumes.set(mount.source, mount.source);
    } else if (name === 'volumes-from') push('volumes_from', 'container:' + value);
    else if (name === 'network') {
      const parts = /(?:^|,)name=/.test(value) ? commas(value) : null;
      if (!parts) { if (/^(?:host|none|bridge|default|container:.*)$/s.test(value)) service.network_mode = value === 'default' ? 'bridge' : value; else attach(value); continue; }
      const settings = {}, unknown = [];
      let target = '';
      for (const part of parts) {
        const [key, text = ''] = split(part, '=');
        if (key === 'name') target = text;
        else if (key === 'alias') (settings.aliases ||= []).push(text);
        else if (key === 'ip') settings.ipv4_address = text;
        else if (key === 'ip6') settings.ipv6_address = text;
        else if (key === 'mac-address') settings.mac_address = text;
        else unknown.push(part);
      }
      attach(target, settings);
      if (unknown.length) left.push(['--network', unknown.join(',')]);
    } else if (name === 'network-alias') (address.aliases ||= []).push(value);
    else if (name === 'ip') address.ipv4_address = value;
    else if (name === 'ip6') address.ipv6_address = value;
    else if (name === 'link-local-ip') (address.link_local_ips ||= []).push(value);
    else if (name === 'entrypoint') service.entrypoint = value ? [value] : [];
    else if (name === 'stop-timeout') service.stop_grace_period = value + 's';
    else if (name === 'log-driver') inside('logging', 'driver', value);
    else if (name === 'log-opt') { const [key, text = ''] = split(value, '='); inside('logging', 'options', { ...service.logging?.options, [key]: text }); }
    else if (name === 'storage-opt') { const [key, text = ''] = split(value, '='); inside('storage_opt', key, text); }
    else if (name === 'ulimit' && /^\w+=-?\d+(?::-?\d+)?$/.test(value)) {
      const [key, limits] = split(value, '='), [soft, hard] = limits.split(':').map(Number);
      inside('ulimits', key, hard === undefined ? soft : { soft, hard });
    } else if (name === 'blkio-weight' && /^\d+$/.test(value)) inside('blkio_config', 'weight', Number(value));
    else if (/^device-(?:read|write)-(?:bps|iops)$/.test(name) && value.includes(':')) {
      const at = value.lastIndexOf(':'), key = name.replaceAll('-', '_');
      inside('blkio_config', key, [...(service.blkio_config?.[key] || []), { path: value.slice(0, at), rate: value.slice(at + 1) }]);
    } else if (name === 'gpus' && gpuDevice(value)) service.deploy = { resources: { reservations: { devices: [gpuDevice(value)] } } };
    else if (!['detach', 'quiet', 'sig-proxy', 'disable-content-trust'].includes(name)) left.push(words);
  }
  // Compose refuses two different reservations of memory, and the one for the GPU has no memory of its own.
  if (service.deploy && service.mem_reservation !== undefined) {
    service.deploy.resources.reservations = { memory: service.mem_reservation, ...service.deploy.resources.reservations };
    delete service.mem_reservation;
  }
  if (Object.keys(address).length) {
    const target = Object.keys(service.networks || {})[0];
    if (target) inside('networks', target, { ...service.networks[target], ...address });
    else left.push(...options.filter(option => ['network-alias', 'ip', 'ip6', 'link-local-ip'].includes(option.name)).map(option => option.words));
  }
  // Compose does not accept both, and docker run uses the mode only when it is the single choice.
  if (service.networks && service.network_mode) { left.push(['--network', service.network_mode]); delete service.network_mode; }
  if (service.network_mode === 'host' && service.ports) { delete service.ports; notes.push('Published ports were left out, because they have no effect with the host network.'); }
  if (service.networks && Object.values(service.networks).every(settings => !Object.keys(settings).length)) service.networks = Object.keys(service.networks);
  if (command.length) service.command = command;

  const out = ['services:', `  ${yamlQuote(serviceName)}:`];
  const write = (value, pad, lead) => {
    if (Array.isArray(value)) {
      if (!value.length) out.push(`${lead} []`);
      else { out.push(lead); for (const item of value) if (typeof item === 'object') { const at = out.length; for (const [key, inner] of Object.entries(item)) write(inner, pad + '    ', `${pad}    ${yamlQuote(key)}:`); out[at] = `${pad}  - ` + out[at].slice(pad.length + 4); } else out.push(`${pad}  - ${composeQuote(item)}`); }
    } else if (value && typeof value === 'object') {
      if (!Object.keys(value).length) out.push(`${lead} {}`);
      else { out.push(lead); for (const [key, inner] of Object.entries(value)) write(inner, pad + '  ', `${pad}  ${yamlQuote(typed(key))}:`); }
    } else out.push(`${lead} ${typeof value === 'string' ? composeQuote(value) : value}`);
  };
  const keys = [...order.filter(key => key in service), ...Object.keys(service).filter(key => !order.includes(key) && key !== 'entrypoint' && key !== 'command'), ...['entrypoint', 'command'].filter(key => key in service)];
  for (const key of keys) write(service[key], '    ', `    ${key}:`);
  if (networks.size) { out.push('networks:'); for (const [key, name] of networks) { out.push(`  ${yamlQuote(key)}:`, '    external: true'); if (key !== name) out.push(`    name: ${composeQuote(name)}`); } }
  // Without `name`, Compose would create a new empty volume called <project>_<name>.
  if (volumes.size) { out.push('volumes:'); for (const name of volumes.keys()) out.push(`  ${yamlQuote(name)}:`, `    name: ${yamlQuote(name)}`); }

  if (left.length) notes.push(`Not converted to Compose: ${left.map(words => words.map(shellQuote).join(' ')).join(', ')}.`);
  const parts = [...new Set([image, containerName || '', ...command, ...options.flatMap(option => typeof option.value === 'string' ? [option.value] : [])].flatMap(shellParts))];
  const commands = parts.filter(shellOnly), variables = parts.filter(part => !shellOnly(part) && !/^\$(?:\(\s*pwd\s*\)|\{?(?:PWD|HOME)\}?)$/.test(part));
  if (commands.length) notes.push(`Compose cannot work out ${commands.join(', ')}. Replace ${commands.length === 1 ? 'it' : 'each'} with the value itself.`);
  if (variables.length) notes.push(`Compose reads ${variables.join(', ')} from the environment or from a file named .env next to the Compose file.`);
  if (networks.size) notes.push(`Compose does not create ${[...networks.values()].map(typed).join(', ')} itself. If ${networks.size === 1 ? 'the network does' : 'the networks do'} not exist yet, use "docker network create" first.`);
  return { text: out.join('\n') + '\n', notes };
}

// True for an address that stands for every address of the host, or that can turn out to be one: a variable without a value.
const everyAddress = host => /^(?:0\.0\.0\.0|\[?::\]?|\[?\$\w*\]?|)$/.test(host);
// Variables with a default become that default, and all others a single $ or $NAME.
function withDefaults(text) {
  for (let before; before !== text;) { before = text; text = text.replace(/\$\{\w+:?-([^${}]*)\}/g, '$1'); }
  return text.replace(/\$\{[^{}]*\}/g, () => '$');
}
/** One entry of a Compose "ports" list as { text, open }. `open` is true when the port is reachable on every address of the host, also when that depends on a variable. */
export function composePort(entry) {
  if (entry && typeof entry === 'object') {
    const host = valueText(entry.host_ip ?? ''), published = valueText(entry.published ?? '');
    const text = [...(host ? [host.includes(':') && !host.includes('$') ? `[${host}]` : host] : []), ...(host || published !== '' ? [published] : []), valueText(entry.target ?? '?')].join(':') + (entry.protocol && entry.protocol !== 'tcp' ? '/' + valueText(entry.protocol) : '');
    return { text, open: everyAddress(withDefaults(host)) };
  }
  const text = String(entry), parts = withDefaults(text).replace(/\/\w+$/, '').split(':');
  return { text, open: everyAddress(parts.length > 2 ? parts.slice(0, -2).join(':') : parts[0].includes('.') ? parts[0] : '') };
}

// --- Dockerfile ---
/**
 * A typed CMD as { command, note }. Docker takes only JSON with double quotes as an array. It runs anything else in a
 * shell, where ['node','server.js'] is a command that does not exist.
 */
export function dockerCommand(typedText) {
  const source = typedText.trim();
  // "[ -f x ] && run" is a command for the shell, which needs the blank behind the bracket.
  if (!/^\[(?:[^\s[]|[^\]]*,[^]*\]$|\s*(?:'[^']*'|"[^"]*")\s*\]$)/.test(source)) return { command: source };
  let list;
  try { list = JSON.parse(source); } catch {
    const words = source.replace(/[“”„‟″]/g, '"').replace(/[‘’‚‛′]/g, "'"), item = /\s*(?:'((?:[^'\\]|\\[^])*)'|"((?:[^"\\]|\\[^])*)")\s*(?:,|(?=\]$))/y;
    list = [];
    for (let at = item.lastIndex = 1, found; at < words.length && !/^\s*\]$/.test(words.slice(at)); at = item.lastIndex) {
      found = item.exec(words);
      if (!found) { list = null; break; }
      // Double quotes have the escapes of JSON, such as \n and \u0041. In single quotes only quotes and backslashes have one.
      list.push(found[1]?.replace(/\\([\\'"])/g, '$1') ?? found[2].replace(/\\(?:u[\da-fA-F]{4}|[\\/bfnrt'"])/g, escape => escape === "\\'" ? "'" : JSON.parse(`"${escape}"`)));
    }
  }
  if (!Array.isArray(list) || list.some(word => typeof word !== 'string' && typeof word !== 'number')) throw new Error(`CMD ${source} is not a complete JSON array of texts. Write it as ["node","server.js"], or as a command without brackets.`);
  const command = JSON.stringify(list.map(String));
  return { command, note: command.replace(/\s/g, '') === source.replace(/\s/g, '') ? '' : 'CMD was written as JSON with double quotes, because Docker runs any other array as a shell command.' };
}
// Each command of a script as { words, redirects, lead }, where `lead` holds the operators and brackets in front of it. A quote
// without its partner ends the reading.
function* scriptCommands(script) {
  for (let rest = script; ;) {
    const [lead] = /^[\s;&|()]*/.exec(rest);
    rest = rest.slice(lead.length);
    let read;
    try { read = rest && readCommand(rest, { variables: true, groups: true }); } catch { return; }
    if (!read) return;
    yield { ...read, lead };
    if (read.rest.length >= rest.length) return;
    rest = read.rest;
  }
}
// For each program its step, the files that the step reads, and the options that name another folder of the project.
// A name with * may be missing, but one file has to be there.
const installers = {
  npm: [/^(?:ci|i|install|clean-install)$/, 'package*.json', /^(?:--prefix|-C)$/],
  yarn: [/^(?:install|)$/, 'package.json yarn.lock* .yarnrc.yml*', /^--cwd$/],
  pnpm: [/^(?:i|install|fetch)$/, 'package.json pnpm-lock.yaml* pnpm-workspace.yaml*', /^(?:--dir|-C)$/],
  bun: [/^(?:i|install)$/, 'package.json bun.lock*', /^--cwd$/],
  go: [/^mod$/, 'go.mod go.sum*', /^-C$/],
  composer: [/^install$/, 'composer.json composer.lock*', /^(?:--working-dir|-d)$/],
  bundle: [/^(?:install|)$/, 'Gemfile Gemfile.lock*'],
  poetry: [/^install$/, 'pyproject.toml poetry.lock*', /^(?:--directory|--project|-C|-P)$/],
  uv: [/^(?:sync|pip)$/, 'pyproject.toml uv.lock*', /^--(?:directory|project)$/],
  pip: [/^(?:install|wheel|download|sync)$/],
};
const otherSteps = /^(?:run|run-script|exec|x|dlx|add|remove|rm|uninstall|global|config|cache|set|start|build)$/;
// The step among the words behind a program, with the words after it.
function installStep(args, known) {
  const optional = known.test('') && args[0]?.[0] === '-';
  for (const [index, word] of args.entries()) {
    if (word[0] === '-') continue;
    if (known.test(word)) return { step: word, rest: args.slice(index + 1) };
    // A word behind an option is its value, as in npm --loglevel warn ci. An option can have two: bundle --without dev test.
    if (!optional && !/^-[^=]*$/.test(args[index - 1] ?? '') || otherSteps.test(word)) return null;
  }
  return known.test('') ? { step: '', rest: args } : null;
}
// A path as seen from the project folder, which becomes `workdir`. `from` is the folder that the command stands in, seen the same
// way. The path stays absolute outside of the project. null stands for a web address, a relative path that leaves the project,
// and a name that only the shell knows.
function projectPath(path, workdir, from = '') {
  if (!path || path === '-' || /^[a-z][\w+.-]*:|[\uFDD0$*?]/i.test(path) || from === null && path[0] !== '/') return null;
  const root = workdir.split('/').filter(part => part && part !== '.').join('/'), relative = path[0] !== '/' && from[0] !== '/', parts = [];
  for (const part of `${path[0] === '/' ? '' : relative ? `${root}/${from}` : from}/${path}`.split('/')) {
    if (part !== '..') { if (part && part !== '.') parts.push(part); }
    else if (parts.pop() === undefined) return null;
  }
  const full = parts.join('/');
  if (root ? (full + '/').startsWith(root + '/') : relative) return root ? full.slice(root.length + 1) : full;
  return relative ? null : '/' + full;
}
const inFolder = (folder, name) => folder ? folder.replace(/\/$/, '') + '/' + name : name;
const isBelow = (path, folder) => folder ? path.startsWith(inFolder(folder, '')) : path !== '' && path[0] !== '/';
function optionValue(args, names) {
  const at = args.findIndex(word => names.test(split(word, '=')[0]));
  return at < 0 ? undefined : split(args[at], '=')[1] ?? args[at + 1];
}
// Adds to `made` what a command makes: `files`, `folders` that it fills completely, and folders in which it unpacks an `archive`.
// `place` turns a typed name into a path for projectPath().
function noteMade(made, { program, args, redirects }, place) {
  const file = name => made.files.add(place(name)), last = name => typed(name).replace(/[?#](?<![?#].*?[?#]).*$/, '').split('/').at(-1);
  for (const redirect of redirects) {
    const [, mark, target] = /^\d*(&?>>|&>|>\||>)\s*([^&\s][^]*)$/.exec(redirect) ?? [], [name] = target ? readCommand(target, { variables: true }).words : [];
    // With >> a file of the project becomes longer.
    if (name && (!mark.endsWith('>>') || place(name)?.[0] === '/')) file(name);
  }
  const into = optionValue(args, /^(?:-P|--directory-prefix|--output-dir)$/), output = name => file(into && name[0] !== '/' ? inFolder(into, name) : name);
  for (const [index, word] of args.entries()) {
    const [, inline] = /^(?:--output(?:-document|-file)?=|-[A-Za-z#]*?[oO](?=[./]))(.+)$/.exec(word) ?? [];
    if (inline) output(inline);
    else if (/^(?:-[A-Za-z#]*[oO]|--output(?:-document|-file)?)$/.test(word) && args[index + 1]) output(args[index + 1]);
  }
  // Without a name for the file it has that of the address.
  if (program === 'wget' || program === 'curl' && args.some(word => /^(?:-[A-NP-Za-z#]*O[A-Za-z#]*|--remote-name(?:-all)?)$/.test(word))) for (const word of args) if (word[0] !== '-' && word.includes('/')) output(last(word));
  const names = args.filter(word => word[0] !== '-');
  if (program === 'tee') names.forEach(file);
  if (/^(?:cp|mv|ln|install)$/.test(program) && names.length > 1) {
    const target = optionValue(args, /^(?:-t|--target-directory)$/) ?? names.at(-1);
    for (const name of [target, ...names.map(source => inFolder(target, last(source)))]) file(name);
  }
  const folder = (list, name) => { const path = place(name); if (path !== null) list.push(path); };
  if (program === 'git' && args.includes('clone')) {
    const rest = args.slice(args.indexOf('clone') + 1), at = rest.findIndex(word => /^\uFDD0|:\/\/|^[\w.-]+@[^/:]+:|\.git\/?$/.test(word));
    if (at >= 0) folder(made.folders, rest[at + 1] && rest[at + 1][0] !== '-' ? rest[at + 1] : rest[at].replace(/(?<!\/)\/+$/, '').replace(/\/?\.git$/, '').split(/[/:]/).at(-1));
  }
  if (/^(?:bsd|g)?tar$/.test(program) && args.some((word, index) => word === '--extract' || (index ? /^-[A-Za-z]*x/ : /^-?[A-Za-wyz]*x[A-Za-z]*$/).test(word))) folder(made.archives, optionValue(args, /^(?:-C|--directory)$/) ?? '.');
  if (program === 'unzip') folder(made.archives, optionValue(args, /^-d$/) ?? '.');
}
/** The files that an install command reads before the project is copied, as the words of COPY lines. */
export function installFiles(command, workdir = '') {
  const found = [], made = { files: new Set(), folders: [], archives: [] };
  const isMade = path => made.files.has(path) || made.folders.some(folder => path === folder || isBelow(path, folder));
  const copy = (...words) => {
    const line = words.some(word => /[\s"'\\]/.test(word)) ? JSON.stringify(words) : words.join(' ');
    if (!found.includes(line)) found.push(line);
  };
  // RUN has options of its own, and it takes a JSON array in place of a script.
  const [options] = /^(?:--(?:mount|network|security)=\S+\s+)*/.exec(command.trim()), script = command.trim().slice(options.length);
  for (const [, mount] of options.matchAll(/--mount=(\S+)/g)) {
    const { target, dst = target, destination = dst } = Object.fromEntries(commas(mount).map(part => split(part, '='))), path = projectPath(destination, workdir);
    if (path !== null) made.folders.push(path);
  }
  let list;
  try { list = [{ words: JSON.parse(script).map(String), redirects: [], lead: '' }]; } catch { list = scriptCommands(script); }
  // The folder that the commands stand in, and the one before it for "cd -". A cd in brackets ends with them.
  let here = '', before = null;
  const outer = [];
  for (const { words, redirects, lead } of list) {
    for (const [bracket] of lead.matchAll(/[()]/g)) if (bracket === '(') outer.push([here, before]); else if (outer.length) [here, before] = outer.pop();
    const start = words.findIndex(word => !/^(?:\w+=|(?:env|exec|time|sudo|if|then|else|do|!|\{)$)/.test(word));
    let program = typed(words[start] ?? '').split('/').at(-1), args = words.slice(start + 1);
    if (program === 'cd') {
      const target = args.find(word => !/^-./.test(word));
      let next = target === '-' ? before : projectPath(target, workdir, here);
      // Not certain: a cd that runs only when something else fails. And the files of an unpacked folder are not those of the project.
      if (lead.includes('||') && next !== here || next && made.archives.some(folder => isBelow(next, folder) || next === folder && next[0] === '/')) next = null;
      [here, before] = [next, here];
      continue;
    }
    noteMade(made, { program, args, redirects }, name => projectPath(name, workdir, here));
    if (here?.[0] === '/' && made.archives.includes(here)) here = null;
    if (/^python[\d.]*$/.test(program)) {
      const at = args.findIndex(word => /^-[A-Za-z]*m$/.test(word));
      if (at < 0) continue;
      [program, ...args] = args.slice(at + 1);
    }
    program = program?.replace(/^pip[\d.]+$/, 'pip');
    // Installed for the whole image, not for the project.
    if (!Object.hasOwn(installers, program) || args.some(word => /^(?:-g|--global|--location=global)$/.test(word))) continue;
    const [known, names, folderOption] = installers[program];
    let folder = here, at = folderOption ? args.findIndex(word => folderOption.test(word.split('=')[0])) : -1;
    if (at >= 0) {
      const [option, inline] = split(args[at], '=');
      const value = inline ?? args[at + 1];
      args = args.toSpliced(at, inline === undefined ? 2 : 1);
      // uv finds the files of its pip commands from the folder of --directory, not from that of --project.
      if (option !== '--project' || installStep(args, known)?.step !== 'pip') folder = projectPath(value, workdir, here);
    }
    let read = installStep(args, known);
    if (!read) continue;
    if (read.step === 'pip') { program = 'pip'; read = installStep(read.rest, installers.pip[0]); }
    if (program !== 'pip') {
      const all = names.split(' ');
      if (folder !== null && !isMade(inFolder(folder, all[0].replace('*', '')))) copy(...all.map(name => folder[0] === '/' ? name : inFolder(folder, name)), folder ? inFolder(folder, '') : './');
      continue;
    }
    if (!read) continue;
    for (const [index, word] of args.entries()) {
      const [, inline] = /^(?:-[UIqv]*[rc]|--(?:requirements?|(?:build-)?constraints?|overrides?)(?:=|$))(.*)$/.exec(word) ?? [];
      const name = inline || (inline === '' ? args[index + 1] : read.step === 'sync' && /^[^-].*\.(?:txt|in|toml)$/.test(word) ? word : '');
      const path = name ? projectPath(name, workdir, folder) : null;
      // /tmp/list.txt comes from the project too, unless the command itself mounts, loads or writes it.
      if (path && !isMade(path)) copy(path[0] === '/' ? path.split('/').at(-1) : path, path.includes('/') ? path : './');
    }
  }
  return found;
}
