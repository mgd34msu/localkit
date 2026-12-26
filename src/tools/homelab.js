import { text, field, number, choice, toggle, tool, download, pretty, lines, toBase64, fromBase64, files, precision, asSecret, withRepeatedNote } from './schema.js';
import { isNested, parseJSON, parseYAML, stringifyJSON, valueText } from '../shared/numbers.js';
import { pieceReader } from '../shared/pieces.js';
import { checkAddresses } from '../shared/requests.js';
import { withFileText } from '../shared/decode.js';
import { hmac } from '../shared/crypto.js';
import { textHasLogin } from '../shared/logins.js';
import { currentZone } from '../shared/time-zones.js';

// These parts load with the first run that uses them, because every page loads this file.
let braces, envQuote, fixedText, pathWord, pathWords, shellParts, shellQuote, shellSplit, sshQuote, sshUnquote, systemdEnvironment, systemdText, typed, unquoted, wildcards, yamlQuote, yamlString, zoneText;
const needQuote = async () => { ({ braces, envQuote, fixedText, pathWord, pathWords, shellParts, shellQuote, shellSplit, sshQuote, sshUnquote, systemdEnvironment, systemdText, typed, unquoted, wildcards, yamlQuote, yamlString, zoneText } = await import('../shared/quote.js')); };
let lintDockerfile, runsDownload;
const needDockerfile = async () => { ({ lintDockerfile, runsDownload } = await import('../shared/dockerfile.js')); };
let composeFile, composePort, dockerCommand, dockerOptions, installFiles, readDockerRun, readImage, readPublished, readVolume;
const needDocker = async () => { ({ composeFile, composePort, dockerCommand, dockerOptions, installFiles, readDockerRun, readImage, readPublished, readVolume } = await import('../shared/docker.js')); };
let checkNginx;
const needNginx = async () => { ({ checkNginx } = await import('../shared/nginx.js')); };
let readAuthorizedKey, resolveSshConfig;
const needSsh = async () => { ({ readAuthorizedKey, resolveSshConfig } = await import('../shared/ssh.js')); };
let asciiHost, calendarFault, cronFields, formatHostPort, formatIPv6, readAddress, readCidr, readCronField, readHostName, readHostPort, readIPv4, readIPv6, readPort, tunnelAddresses;
const needReaders = async () => { ({ asciiHost, calendarFault, cronFields, formatHostPort, formatIPv6, readAddress, readCidr, readCronField, readHostName, readHostPort, readIPv4, readIPv6, readPort, tunnelAddresses } = await import('../shared/readers.js')); };
let readUfwRule;
const needUfw = async () => { ({ readUfwRule } = await import('../shared/ufw.js')); };

export const tools = {};
const sampleCompose = `services:\n  app:\n    image: nginx:latest\n    ports:\n      - "8080:80"\n      - "0.0.0.0:8443:443"\n    volumes:\n      - ./site:/usr/share/nginx/html:ro\n  db:\n    image: postgres:16\n    environment:\n      POSTGRES_PASSWORD: secret\n`;
const sampleDockerfile = `FROM ubuntu:latest\nCOPY app /app\nRUN curl -fsSL https://example.com/install.sh | sh\nCMD ["./app"]\n`;
const sampleNginx = `server {\n  listen 80;\n  server_name example.local;\n  location / {\n    proxy_pass http://127.0.0.1:3000;\n  }\n}\nserver {\n  listen 80;\n  server_name example.local;\n}\n`;
const sampleSshConfig = `Host dev\n  HostName 192.168.1.20\n  User ada\n  Port 2222\nHost *\n  User defaultuser\n  IdentityFile ~/.ssh/id_ed25519\n`;
tools['compose-analyzer'] = tool('Inspect a Docker Compose file: services, ports, volumes and common risks.', [text('input', 'Compose YAML', sampleCompose), files('.yaml,.yml', false, 'Open Compose file')], withFileText(async ({ input }) => {
  await needDocker();
  let doc;
  // Compose takes out what a file marks with !reset, whatever stands behind it.
  const reset = Symbol('reset'), resets = [undefined, 'map', 'seq'].map(collection => ({ tag: '!reset', collection, resolve: () => reset }));
  const withoutResets = value => Array.isArray(value) ? value.filter(item => item !== reset).map(withoutResets) : isNested(value) ? Object.fromEntries(Object.entries(value).filter(([, item]) => item !== reset).map(([key, item]) => [key, withoutResets(item)])) : value;
  try { doc = await parseYAML(input, { merge: true, customTags: tags => [...tags, ...resets] }); } catch (error) { throw new Error('Compose YAML could not be parsed: ' + error.message); }
  const services = doc?.services;
  const isMapping = value => value && typeof value === 'object' && !Array.isArray(value);
  if (!isMapping(services) || !Object.keys(services).length) return { stats: { Services: 0 }, text: 'No services found. Paste a Compose file with a top-level "services" mapping.' };
  const warnings = [], removed = Object.keys(services).filter(name => services[name] === reset);
  const rows = Object.entries(services).filter(([name]) => !removed.includes(name)).map(([name, settings]) => {
    const service = withoutResets(settings);
    if (!isMapping(service) || !Object.keys(service).length) {
      warnings.push(`${name} has no settings. Docker Compose refuses the file until they stand below it, such as image: nginx:1.27.`);
      return [name, '—', '—', '—', '0'];
    }
    const mapped = [].concat(service?.ports ?? []).map(composePort), ports = mapped.map(port => port.text);
    const publicBinds = mapped.filter(port => port.open).map(port => port.text);
    if (publicBinds.length) warnings.push(`${name} publishes on all interfaces: ${publicBinds.join(', ')}`);
    // Compose follows deploy.restart_policy where there is no restart. Its condition is any unless it says otherwise.
    const policy = service?.deploy?.restart_policy, restart = service?.restart || policy && `deploy: ${valueText(policy.condition ?? 'any')}`;
    if (!restart) warnings.push(`${name} has no restart policy.`);
    if (typeof service?.image === 'string' && (service.image.endsWith(':latest') || !/[:@](?<![:@][^/]*?[:@])[^/]*$/.test(service.image))) warnings.push(`${name} uses an unpinned image (${service.image}).`);
    if (service?.privileged) warnings.push(`${name} runs privileged.`);
    if (service?.network_mode === 'host') warnings.push(`${name} uses host networking.`);
    return [name, valueText(service?.image || '—'), ports.join(', ') || '—', valueText(restart || '—'), String([].concat(service?.volumes ?? []).length)];
  });
  return { stats: { Services: rows.length, Warnings: warnings.length }, table: { headers: ['Service', 'Image', 'Ports', 'Restart', 'Volumes'], rows }, text: warnings.length ? 'Warnings:\n' + warnings.map(warning => '- ' + warning).join('\n') : 'No issues found by these checks.', ...removed.length && { note: `Marked with !reset, so Docker Compose leaves ${removed.length === 1 ? 'this service' : 'these services'} out: ${removed.join(', ')}.` } };
}));

const listed = value => lines(value || '').map(line => line.trim()).filter(Boolean);
// The form as words of a docker run command. The Compose file is built from the same words, so both files agree. What
// docker would not accept is refused with the name of the field.
function runWords({ name, image, pull, ports, volumes, env, restart, network, extra }) {
  if (name?.trim() && !/^[A-Za-z0-9][\w.-]+$/.test(name.trim())) throw new Error(`"${name.trim()}" is not a container name. Use two or more letters, digits, _, . and -, starting with a letter or digit.`);
  const words = [];
  if (pull) words.push('--pull', 'always');
  if (name?.trim()) words.push('--name', name.trim());
  for (const port of readPublished(ports || '')) words.push('-p', port);
  for (const volume of listed(volumes)) words.push('-v', readVolume(volume));
  for (const entry of listed(env)) {
    if (entry[0] === '=') throw new Error(`"${entry}" in Environment has no name before the =. Write it as KEY=value.`);
    words.push('-e', entry);
  }
  const chosen = restart && restart !== 'None' ? 1 : 0;
  if (chosen) words.push('--restart', restart);
  if (/^-|\s/.test(network?.trim() ?? '')) throw new Error(`"${network.trim()}" in Network is not the name of a network. Use one name, such as proxy or host.`);
  if (network?.trim()) words.push('--network', network.trim());
  const added = shellSplit(extra || '', { variables: true }), { image: stray, missing } = dockerOptions(added);
  if (missing) throw new Error(`${missing} in Extra arguments needs a value after it.`);
  if (stray) throw new Error(`"${typed(stray)}" in Extra arguments is not an option of docker run. Enter options such as --memory 512m.`);
  // The last of several options counts, also for docker.
  const { options } = dockerOptions([...words, ...added]), restarts = options.filter(option => option.name === 'restart'), policy = restarts.at(-1)?.value ?? '';
  if (options.findLast(option => option.name === 'rm')?.value && /^(?:always|unless-stopped|on-failure)/.test(policy)) throw new Error(`docker run does not accept --rm together with the restart policy ${policy}, because --rm removes the container as soon as it stops. Leave --rm out of Extra arguments, or ${[restarts.length > chosen && 'leave --restart out of them', chosen && 'choose None as Restart policy'].filter(Boolean).join(' and ')}.`);
  return [...words, ...added, image?.trim() ? readImage(image) : 'alpine:latest'];
}
// docker takes such names, but shells and most programs cannot read them.
const blankNames = env => listed(env).map(entry => entry.split('=')[0]).filter(name => /\s/.test(name)).map(name => `The variable "${name}" has a blank in its name, which few programs can read. Write KEY=value without blanks around the =.`);
const buildRun = words => ['docker', 'run', '-d', ...words].map(shellQuote).join(' ');
function buildCompose(words, { name, env }) {
  const parsed = dockerOptions(words);
  // As for docker run, the last --name counts, which may be one of the extra arguments.
  const containerName = parsed.options.findLast(option => option.name === 'name')?.value;
  const { text, notes } = composeFile({ ...parsed, options: parsed.options.filter(option => option.name !== 'name') }, { service: name?.trim() || 'app', containerName });
  if (words.some(word => typed(word).includes('$')) && text.includes('$$')) notes.push('A $ in a value is written as $$ in the Compose file, which Compose turns back into one $.');
  return { compose: text, note: [...blankNames(env), ...notes].join(' ') || undefined };
}
const runFields = [
  field('name', 'Container name', 'app'),
  field('image', 'Image', 'nginx:latest'),
  toggle('pull', 'Always pull', false),
  text('ports', 'Ports, one per line as host:container', '8080:80'),
  text('volumes', 'Volumes, one per line as host:path[:ro]', './site:/usr/share/nginx/html:ro'),
  text('env', 'Environment, one KEY=value per line', 'TZ=UTC'),
  choice('restart', 'Restart policy', ['None', 'unless-stopped', 'always', 'on-failure']),
  field('network', 'Network (optional)', ''),
  field('extra', 'Extra arguments (optional)', ''),
];
tools['docker-run-builder'] = tool('Build a docker run command and the matching Compose service from a form, or parse a command back.', [choice('mode', 'Mode', ['Build', 'Parse command']), text('command', 'docker run command to parse', 'docker run -d --name app --restart unless-stopped -p 8080:80 -e TZ=UTC nginx:latest'), ...runFields], async values => {
  await Promise.all([needQuote(), needDocker()]);
  if (values.mode === 'Parse command') {
    const run = readDockerRun(values.command);
    if (!run) throw new Error('Paste a command that contains "docker run".');
    if (!run.image) throw new Error('The command has no image name after its options.');
    const parsed = { image: typed(run.image), name: '', restart: 'None', network: undefined, pull: undefined, ports: [], volumes: [], environment: [], extra: [] };
    const listNames = { publish: 'ports', volume: 'volumes', env: 'environment' };
    for (const { name, value, words } of run.options) {
      if (listNames[name]) parsed[listNames[name]].push(typed(value));
      else if (name === 'pull' && value === 'always') parsed.pull = value;
      else if (name === 'name' || name === 'restart' || name === 'network' && !parsed.network) parsed[name] = typed(value);
      else if (name !== 'detach' || value === false) parsed.extra.push(...words.map(typed));
    }
    if (run.command.length) parsed.command = run.command.map(typed);
    return { stats: { Ports: parsed.ports.length, Volumes: parsed.volumes.length, Environment: parsed.environment.length }, text: pretty(parsed), note: run.others.length ? 'Only the docker run command was read. Left out: ' + run.others.join('; ') : undefined };
  }
  const words = runWords(values), command = buildRun(words), { compose, note } = buildCompose(words, values);
  return { text: command, files: [download('run.sh', command + '\n', 'text/plain'), download('compose.yaml', compose, 'text/yaml')], note };
});
tools['compose-generator'] = tool('Generate a Docker Compose file for one service from a form.', runFields, async values => {
  await Promise.all([needQuote(), needDocker()]);
  const words = runWords(values), { compose, note } = buildCompose(words, values);
  return { text: compose, files: [download('compose.yaml', compose, 'text/yaml'), download('run.sh', buildRun(words) + '\n', 'text/plain')], note };
});

tools['dockerfile-linter'] = tool('Lint a Dockerfile for unpinned bases, cache waste and missing hardening.', [text('input', 'Dockerfile', sampleDockerfile)], async ({ input }) => {
  await needDockerfile();
  const issues = lintDockerfile(input);
  return { stats: { Issues: issues.length }, table: { headers: ['Where', 'Severity', 'Message'], rows: issues }, ...(issues.length ? {} : { text: 'No issues found by these checks.' }) };
});
tools['dockerfile-generator'] = tool('Generate a Dockerfile from common choices.', [field('base', 'Base image', 'node:22-alpine'), field('workdir', 'Workdir', '/app'), toggle('copyAll', 'COPY . . before install', true), field('install', 'Install command (optional)', 'npm ci --omit=dev'), field('expose', 'Expose port (0 to skip)', '8080'), field('cmd', 'CMD (JSON array)', '["node","server.js"]'), field('user', 'User (optional)', 'node')], async ({ base, workdir, copyAll, install, expose, cmd, user }) => {
  await needDocker();
  if (!base.trim()) throw new Error('Enter a base image, such as node:22-alpine.');
  const ports = String(expose ?? '').trim().split(/[\s,]+/).filter(port => port && port !== '0');
  const wrong = ports.find(port => !/^\d+(?:-\d+)?(?:\/(?:tcp|udp))?$/.test(port) || port.match(/\d+/g).some(number => number < 1 || number > 65535));
  if (wrong) throw new Error(`"${wrong}" is not a port to expose. Enter numbers from 1 to 65535, such as 8080 or 53/udp, or 0 to skip.`);
  const { command, note } = dockerCommand(cmd), notes = [];
  const out = [`FROM ${base.trim()}`];
  if (workdir.trim()) out.push('WORKDIR ' + workdir.trim());
  if (install?.trim() && !copyAll) {
    const needed = installFiles(install, workdir);
    out.push(...needed.map(names => 'COPY ' + names), 'RUN ' + install.trim());
    notes.push(needed.length ? 'Only the files with the list of packages are copied before the install step, so Docker repeats it only when they change. If it needs other files, switch on COPY . . before install.' : 'The install step runs before COPY . ., so it finds none of your files' + (/--mount=(?<!--mount=(?:(?!\btype=)\S)*?--mount=)(?!\S*\btype=(?:cache|tmpfs|secret|ssh)\b)/.test(install) ? ' except those that it mounts' : '') + '. If it needs some, switch on COPY . . before install.');
    out.push('COPY . .');
  } else {
    out.push('COPY . .');
    if (install?.trim()) out.push('RUN ' + install.trim());
  }
  if (ports.length) out.push('EXPOSE ' + ports.join(' '));
  if (user?.trim()) out.push('USER ' + user.trim());
  if (command) out.push('CMD ' + command);
  return { text: out.join('\n') + '\n', notes: ['Replace COPY and install steps with your project files.', ...notes, ...note ? [note] : []] };
});

// Sorting a file whose entries have comments. The top of the file, up to its last empty line or line of #
// signs alone, stays at the top.
const headerEnd = texts => texts.findLastIndex(text => /^[\s#]*$/.test(text)) + 1;
// Comments directly under an entry and before an empty line belong to it, not to the next one.
const ownedAbove = texts => Math.max(0, texts.findIndex(text => !text.trim()));
// The lines of a key or certificate block that stands outside quotes, from the line after its BEGIN.
function pemLines(all, from) {
  const end = all.findIndex((line, index) => index >= from && line.includes('-----END '));
  if (end >= 0) return all.slice(from, end + 1);
  let to = from;
  while (to < all.length && /^\s*(?:[A-Za-z0-9+/]+={0,2}|(?:Proc-Type|DEK-Info|Comment|Version):.*)\s*$/.test(all[to])) to++;
  return all.slice(from, to);
}
// A value of base64 text that is wrapped over several lines without quotes. Its last line can end in =, so it
// reads like a setting. All lines of such a value together have a length that 4 divides, and keys and other
// binary data have capitals, small letters and digits, which a long path or word seldom has all of.
const base64Line = /^[A-Za-z0-9+/]+={0,2}$/, longBase64 = /^[A-Za-z0-9+/]{40,}={0,2}$/;
const mixed = text => /[A-Z]/.test(text) && /[a-z]/.test(text) && /\d/.test(text);
// An empty setting such as DSN= or debug= looks like such a last line too. It is a name when it is letters of
// one case, or when it ends in a letter or digit that base64 never has before a single =. Behind a single line, which is more
// often a whole secret than the start of one, it is also a name when it is written like one: DB2NAME, s3scope, apiKeys or
// webUI.
const surelyName = /^[A-Za-z][A-Za-z0-9]*[BCDFGHJKLNOPRSTVWXZabdefhijlmnpqrtuvxyz1235679]=$/;
const likeName = /^(?:[A-Z][A-Z0-9]*|[a-z][a-z0-9]*|IPv[46]|(?:[a-z]|[A-Za-z][a-z]+)(?:[A-Z][a-z]+)+[A-Z]{0,3}\d*|[A-Za-z][a-z]{2,}[A-Z]{1,3}\d*)=$/;
// What a short line such as x2Y= can be behind such a value: the end of it, or a setting without a value.
const SHORT_LINES = ['Ask when it is unclear', 'A setting without a value', 'The end of the value'];
const bytesIn = text => Uint8Array.from(atob(text), letter => letter.charCodeAt(0));
const readable = bytes => { try { return !/[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return false; } };
// Keys and certificates begin with their own length. Returns it with these first bytes, or 0. A key of OpenSSH has a length in front
// of each part: three names, the public keys, and the private part, which is the last.
const OPENSSH = 'openssh-key-v1\0';
function lengthInside(bytes) {
  if (bytes[0] === 0x6f && String.fromCharCode(...bytes.subarray(0, OPENSSH.length)) === OPENSSH) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    let at = OPENSSH.length, parts = 3;
    for (let part = 0; part < parts; part++) {
      if (at + 8 > bytes.length) return 0;
      at += 4 + view.getUint32(at);
      if (part === 2) {
        if (at + 4 > bytes.length) return 0;
        parts += Math.min(view.getUint32(at), 16) + 1;
        at += 4;
      }
    }
    return at;
  }
  if (bytes[0] !== 0x30) return 0;
  const size = bytes[1] & 0x7f;
  if (bytes[1] < 0x80) return bytes[1] + 2;
  return size && size < 4 ? bytes.subarray(2, 2 + size).reduce((sum, byte) => sum * 256 + byte, 0) + 2 + size : 0;
}
// Tells 'setting' or 'end' for a short line behind the single line `run`, or '' when both stay possible. What the two decode to
// decides: a key says how long it is, and a readable text does not end in signs that cannot be read. `pasted` says that the
// line break between them is not the one of the file, so that a value with its own line breaks was put in there.
function shortLine(run, part, pasted) {
  // Lines whose length is no multiple of four, such as 65, end in the middle of a group.
  const isWhole = run.length % 4 === 0, first = bytesIn(run.slice(0, run.length & ~3)), both = bytesIn(run + part), length = lengthInside(first);
  if (isWhole && length === first.length) return 'setting';
  if (length === both.length) return 'end';
  return isWhole && readable(first) && !readable(both) ? 'setting' : pasted ? 'end' : '';
}
const emptySetting = (text, run, wrapped) => surelyName.test(text) || (run && wrapped ? /^(?:[A-Z]+|[a-z]+)=$/ : likeName).test(text);
// Without the backslash that carries a line on to the next one, as a shell reads it.
const unbroken = text => text.endsWith('\\') ? text.slice(0, -1).trimEnd() : text;
// `raw` is the text after the = as written, so that sorting changes no value. A quoted value may run over several lines.
// `lead` holds the lines before an entry that are not settings, `after` the rest of a key block that is not in quotes.
// `shortLines` is one of SHORT_LINES. `unclear` gets the numbers of the short lines for which it was not decided.
function parseEnv(source, shortLines = SHORT_LINES[0]) {
  const entries = [], problems = [], unclear = [], seen = new Set(), all = lines(source), breaks = source.match(/\r\n|\r|\n/g) ?? [];
  // `run` is the base64 text that may go on in the next line, `wrapped` says that it has more than one line already, and
  // `broken` that a backslash makes it go on.
  // `widest` is the length of its longest line, and a shorter one is the last that a program writes.
  let lead = [], run = '', wrapped = false, broken = false, widest = 0, ended = false;
  for (let index = 0; index < all.length; index++) {
    const trimmed = all[index].trim(), at = index + 1;
    if (!trimmed || trimmed.startsWith('#')) { lead.push({ text: all[index].trimEnd(), kind: trimmed ? 'comment' : 'blank' }); run = ''; broken = false; continue; }
    const part = unbroken(trimmed);
    const fits = run && part.endsWith('=') && (run.length + part.length) % 4 === 0 && mixed(run);
    // Behind several full lines a short one is the end, unless it is written like a name. Behind a single one, or a shorter
    // one, it can also be a setting.
    let short = '', asked = false;
    if (fits && !broken && base64Line.test(part) && /^[A-Za-z][A-Za-z0-9]*=$/.test(part) && !surelyName.test(part) && entries.length) {
      const like = emptySetting(part, run, wrapped) ? 'setting' : wrapped && !ended || part.length > 17 ? 'end' : 'unclear'; // No name is that long and looks like this.
      short = shortLine(run, part, breaks[index] && breaks[index] !== breaks[index - 1] && [breaks[index], undefined].includes(breaks[index - 2]));
      asked = !short && like !== 'end';
      short ||= [like, 'setting', 'end'][Math.max(0, SHORT_LINES.indexOf(shortLines))];
    }
    const named = short === 'setting' || short === 'unclear';
    if (asked && shortLines !== SHORT_LINES[1] && shortLines !== SHORT_LINES[2]) {
      unclear.push(at);
      problems.push(`Line ${at} could be the end of the value of ${entries.at(-1).key}. If it is, put quotes around all of it.`);
    }
    const goesOn = base64Line.test(part) && !named && (broken || short === 'end' || !emptySetting(part, run, wrapped) && (run ? !part.endsWith('=') || fits : longBase64.test(part)));
    if (goesOn) {
      // Such a line stays with the setting it follows.
      const rows = entries.length && !lead.length ? entries.at(-1).after : lead;
      rows.push({ text: all[index].trimEnd(), kind: 'other', line: at });
      problems.push(trimmed.endsWith('=') ? `Line ${at} is the end of a value that runs over several lines. Put quotes around all of it.` : `Line ${at} is not KEY=value.`);
      broken = part !== trimmed;
      ended = part.length < widest;
      widest = Math.max(widest, part.length);
      run = part.endsWith('=') && !broken ? '' : run + part;
      wrapped = true;
      continue;
    }
    const hidden = short === 'unclear' ? at : 0;
    run = '';
    broken = false;
    const match = trimmed.match(/^(export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=(\s*)([^]*)$/);
    if (!match) {
      const block = trimmed.includes('-----BEGIN ') ? [all[index], ...pemLines(all, index + 1)] : [all[index]];
      lead.push(...block.map(text => ({ text: text.trimEnd(), kind: 'other', line: at })));
      problems.push(block.length > 1 ? `Line ${at} starts a key or certificate that no name is set to.` : `Line ${at} is not KEY=value.`);
      index += block.length - 1;
      continue;
    }
    const [, prefix = '', key, gap, rest] = match, quote = /^["'`]/.exec(rest)?.[0];
    const whole = quote === '"' ? /^"((?:[^"\\]|\\[^])*)"/ : quote && new RegExp(`^${quote}([^${quote}]*)${quote}`);
    // A # starts a comment only after a space: COLOR=#fff has a value.
    let raw = rest[0] === '#' ? gap + rest : rest, quoted = whole?.exec(raw), after = [];
    if (quote && !quoted) {
      const following = all[index].trimStart().slice(trimmed.length - rest.length) + '\n' + all.slice(index + 1).join('\n');
      quoted = whole.exec(following);
      if (quoted) { raw = quoted[0] + following.slice(quoted[0].length).split('\n')[0].trimEnd(); index += quoted[0].split('\n').length - 1; }
      else problems.push(`The quote that starts the value of ${key} on line ${at} is never closed.`);
    } else if (!quote && rest.includes('-----BEGIN ') && !rest.includes('-----END ')) {
      after = pemLines(all, index + 1);
      index += after.length;
      problems.push(`The key or certificate on line ${at} is not in quotes, so only its first line is the value of ${key}. Put quotes around all of it.`);
    }
    const value = !quoted ? (gap + rest).replace(/(?<!\s)\s+#(?<!\s#.*?(?=.)\s#).*$/, '').trim() : quote === '"' ? quoted[1].replace(/\\([^])/g, (part, char) => ({ n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\', $: '$' })[char] ?? part) : quoted[1];
    const comment = quoted ? raw.slice(quoted[0].length).includes('#') : /\s#/.test(gap + rest);
    if (!hidden && seen.has(key)) problems.push(`Duplicate key ${key} on line ${at}.`);
    seen.add(key);
    if (!hidden && !/^[A-Z_][A-Z0-9_]*$/.test(key)) problems.push(`${key} is not conventional UPPER_SNAKE_CASE.`);
    // Not push(...rows): a file can have more comment lines than a call takes arguments.
    const owned = entries.length && lead.length ? ownedAbove(lead.map(row => row.text)) : 0;
    if (owned) entries.at(-1).after = entries.at(-1).after.concat(lead.splice(0, owned));
    entries.push({ key, value, raw, prefix, lead, after: after.map(text => ({ text: text.trimEnd(), kind: 'other' })), comment, literal: quote === "'", open: Boolean(quote && !quoted), hidden });
    lead = [];
    const start = unbroken(value), next = all[index + 1]?.trim() ?? '';
    // A shorter line can be the first of a wrapped value, too, when the next one is as long as it.
    if (!quote && (/^[A-Za-z0-9+/]{40,}$/.test(start) || /^[A-Za-z0-9+/]{16,}$/.test(start) && next.length === start.length && base64Line.test(next) && mixed(start + next))) { run = start; wrapped = false; ended = false; widest = start.length; broken = start !== value; }
  }
  return { entries, problems, unclear, tail: lead };
}
// Where the first value starts in a comment, or -1: after NAME= anywhere in it, and after NAME: when NAME is
// that of a setting or a secret, so that "Note: ..." stays. Each word is looked at once, however long it is.
const assignment = /[\w\]]["']?[ \t]*[+?:]?=(?!=\s|[=\s]*$)/, label = /(?<![\w./@-])([\w.-]+)["']?[ \t]*:(?!\/\/)(?=\s*\S)/g;
const settingName = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/, secretName = /pass|pwd|secret|token|key|cred|auth|dsn/i;
function valueStart(text) {
  const found = assignment.exec(text), at = found ? found.index + found[0].length : -1;
  for (const match of text.matchAll(label)) {
    const after = match.index + match[0].length;
    if (at >= 0 && after >= at) break;
    if (settingName.test(match[1]) || secretName.test(match[1])) return after;
  }
  return at;
}
// A word of key text wherever it stands in a comment, not part of an address: base64, hex digits, base32, or shorter text that
// changes between capitals, small letters and digits all the time, as no name does.
const keyWord = /(?<=^|[\s#"'`(,]|:(?!\/\/))[\w+/-]{16,}={0,6}(?![^\s"'`),;:.\\])(?!\.\S)/g;
// How often a word changes between capitals, small letters and digits, for each of its letters
const changes = word => { const signs = word.replace(/[^A-Za-z\d]/g, ''); return (signs.match(/[a-z](?=[A-Z\d])|[A-Z](?=[a-z\d])|\d(?=[A-Za-z])/g)?.length ?? 0) / signs.length; };
function isKeyText(word) {
  const letters = word.replace(/(?<!=)=+$/, ''), size = letters.length, padded = size < word.length;
  if (size >= 32 && /\d/.test(letters) && /[A-Fa-f]/.test(letters) && /^(?:[\da-f]+|[\dA-F]+)$/.test(letters)) return true;
  if (size >= (padded ? 16 : 32) && /[2-7]/.test(letters) && /^[A-Z2-7]+$/.test(letters)) return true;
  if (size < (padded ? 16 : 22) || !mixed(letters)) return false;
  if (size >= 40 && /^[A-Za-z0-9+/]+$/.test(letters)) return true;
  return size < 200 && (padded || !letters.includes('/')) && changes(letters) > (padded ? 0.3 : 0.45);
}
// How many letters of base64 a key or certificate has that begins with `text`, or 0 when it does not say so. The first lines are enough.
const lettersInside = text => /^[A-Za-z0-9+/]{8}/.test(text) ? Math.ceil(lengthInside(bytesIn(text.match(/^(?:[A-Za-z0-9+/]{4}){2,1024}/)[0])) / 3) * 4 : 0;
// Whether a comment of one word goes on with a value whose last line is `above`, which can be wrapped at any width: 'yes', 'no' or
// 'unclear'. A key or certificate says how many letters it has: `whole` of them stand above, and `size` is all, or 0. Of other values
// goes on what is as long as the line above, what is shorter behind lines of the same length, and the rest of a value of two lines. A
// heading of one word has no digit and no capital inside.
const capitalInside = word => /[a-z]/.test(word) && /[A-Z]/.test(word.slice(1));
function goesOn({ above, several, whole, size }, word) {
  const letters = word.replace(/(?<!=)=+$/, ''), hasBoth = /\d/.test(letters) && /[A-Za-z]/.test(letters), sure = is => is ? 'yes' : 'no';
  if (!above || !/^[\w+/-]+={0,6}$/.test(word)) return 'no';
  if (size && whole === size) return 'no';
  if (size && base64Line.test(word) && (whole + word.length === size || word.length >= above.length && whole + word.length < size)) return 'yes';
  if (word.length > above.length) return 'no';
  // A setting without a value
  if (/^[A-Za-z]\w*=$/.test(word) && (word.includes('_') || word.length < 24 && emptySetting(word) || word.length < 18 && !several)) return 'no';
  if (word.length === above.length) return sure(hasBoth || capitalInside(letters));
  const alphabets = [/^[\da-f]+$/, /^[\dA-F]+$/, /^[A-Z2-7]+$/, /^[\w+/-]+$/], alphabet = alphabets.findIndex(signs => signs.test(above));
  if (!alphabets[alphabet].test(letters) || !several && !isKeyText(above + letters)) return 'no';
  if (word.endsWith('=')) return 'yes';
  // Behind text with capitals and small letters, a longer word such as Database2Settings is no key text. A short one such as S3 or
  // OAuth2 can be both, and so can any word behind several lines of the same length, or a short one of hex digits behind hex digits.
  const isLong = letters.length > 7, isKey = isLong && mixed(above) ? changes(letters) > 0.35 : hasBoth || mixed(above) && capitalInside(letters);
  return isKey && isLong ? 'yes' : isKey || several || alphabet < 2 && letters.length < 16 ? 'unclear' : 'no';
}
// The comment without these parts, or null when nothing but # and quotes is left of it.
const withText = (row, text) => text === row.text ? row : /[^\s#"'`\\]/.test(text) ? { ...row, text: text.trimEnd() } : null;
const withoutKeys = (row, text) => { const kept = text.replace(keyWord, word => isKeyText(word) ? '' : word); return kept === text ? { ...row, text } : withText(row, kept); };
// What Secret Scanner finds in the comments, such as the tokens of GitHub and AWS or the password in a curl command, goes as well.
function withoutSecrets(rows, findSecrets) {
  const found = findSecrets(rows.map(row => row.kind === 'comment' ? row.text : '').join('\n'));
  let from = 0;
  return rows.map(row => {
    const begin = from, end = from += row.kind === 'comment' ? row.text.length : 0;
    from++;
    while (found[0]?.end <= begin) found.shift();
    let kept = '', at = begin;
    for (const range of found) {
      if (range.start >= end) break;
      kept += row.text.slice(at - begin, Math.max(at, range.start) - begin);
      at = Math.max(at, Math.min(range.end, end));
    }
    return at === begin ? row : withText(row, kept + row.text.slice(at - begin));
  }).filter(Boolean);
}
// A comment for the copy without values: a setting written in it loses everything after its = or :, and so
// do a key block, the lines of a wrapped value, words of key text and a user name with password in an address.
// A short line behind such a value stays when it is a setting without a value, written as a comment.
function redactedComments(rows, shortLines, unsure) {
  // `above` is the word at the end of the line above, and `several` says that a line as long as it has followed. `run` is the base64
  // text of all lines of the value, or '' behind a backslash, which says itself that the value goes on. `whole` and `size` are for goesOn().
  let until = '', wrapped = false, run = '', above = '', several = false, start = '', whole = 0, size = 0;
  return rows.map(row => {
    if (row.kind !== 'comment') { until = ''; wrapped = false; above = ''; return row; }
    if (until) { if (row.text.includes(until)) until = ''; return null; }
    const body = unbroken(row.text.replace(/^[\s#]+/, '')), isBroken = row.text.trimEnd().endsWith('\\');
    if (wrapped && /^[A-Za-z][A-Za-z0-9]{0,15}=$/.test(body)) {
      const before = run, fits = before && (before.length + body.length) % 4 === 0, isEnd = !before || several && !/^(?:[A-Z]+|[a-z]+)=$/.test(body);
      above = run = '';
      wrapped = false;
      if (isEnd) return null;
      const found = surelyName.test(body) || !fits ? 'setting' : shortLine(before, body);
      if (found === '') unsure.push(row);
      return found === 'setting' || (found === '' && shortLines === SHORT_LINES[1]) ? row : null;
    }
    const next = above ? goesOn({ above, several, whole, size }, body) : 'no';
    if (next === 'unclear') unsure.push(row);
    if (next === 'yes' || next === 'unclear' && shortLines !== SHORT_LINES[1]) {
      several = body.length >= above.length && !body.endsWith('=');
      if (!several) { above = run = ''; wrapped = false; return null; }
      above = body;
      run = isBroken || !run || !base64Line.test(body) ? '' : run + body;
      if (!size && start.length < 4096) size = lettersInside(start += body);
      whole += body.length;
      return null;
    }
    several = false;
    const cut = valueStart(row.text);
    const value = unbroken(cut < 0 ? body : row.text.slice(cut).trim());
    // Text with capitals, small letters and digits and no space is taken as part of a key.
    const blob = /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{40,}={0,2}$/.test(value) && mixed(value);
    above = (cut < 0 ? /^()([\w+/-]{16,})$/ : /(^|[\s"'`])([\w+/-]{16,})$/).exec(value)?.[2] ?? '';
    if (cut < 0 && !isKeyText(above)) above = '';
    wrapped = !value.endsWith('=') && (blob || /^[A-Za-z0-9+/]+$/.test(above) && mixed(above) && changes(above) > 0.45);
    run = wrapped && !isBroken ? value.match(/(?<![A-Za-z0-9+/])[A-Za-z0-9+/]+$/)[0] : '';
    start = above;
    whole = above.length;
    size = lettersInside(start);
    if (cut < 0 && blob && longBase64.test(body)) return null;
    // A quote that is opened after a = and not closed goes on in the next comment lines.
    const assigned = '=' + value, open = cut < 0 ? null : [...assigned.matchAll(/=[ \t]*(["'`])/g)].find(match => !assigned.includes(match[1], match.index + match[0].length));
    if (row.text.includes('-----BEGIN ') && !row.text.includes('-----END ')) until = '-----END ';
    else if (open) until = open[1];
    if (cut >= 0) return withoutKeys(row, row.text.slice(0, cut));
    return row.text.includes('-----BEGIN ') ? null : withoutKeys(row, row.text.replace(/\/\/[^\s/?#"']+@/g, '//'));
  }).filter(Boolean);
}
// The file again, with every line that is not a setting. Sorting keeps the lines around a setting with it.
function envRows({ entries, tail }, { sort, redact, shortLines, findSecrets }) {
  let top = [];
  if (sort && entries.length) {
    const cut = headerEnd(entries[0].lead.map(row => row.text));
    top = entries[0].lead.slice(0, cut);
    entries = [{ ...entries[0], lead: entries[0].lead.slice(cut) }, ...entries.slice(1)].sort((a, b) => a.key.localeCompare(b.key));
    // No second empty line between the top of the file and what now comes first.
    if (top.length && !top.at(-1).text) while (entries[0].lead[0]?.text === '') entries[0] = { ...entries[0], lead: entries[0].lead.slice(1) };
  }
  const rows = [...top, ...entries.flatMap(({ lead, prefix, key, raw, after, hidden }) => [...lead, ...redact && hidden ? [] : [{ text: `${prefix}${key}=${redact ? '' : raw}` }], ...after]), ...tail];
  const unsure = [], kept = redact ? withoutSecrets(redactedComments(rows, shortLines, unsure).filter(row => row.kind !== 'other'), findSecrets) : rows;
  while (kept.length && !kept[0].text && sort) kept.shift();
  while (kept.length && !kept.at(-1).text) kept.pop();
  return { rows: kept.map(row => row.text), sorted: entries, unsure: !SHORT_LINES.includes(shortLines, 1) && unsure.length > 0 };
}
const SHORT_LABEL = 'Short line behind a long value, such as x2Y=';
const shortLinesField = choice('shortLines', SHORT_LABEL, SHORT_LINES);
const envText = rows => rows.map(row => row + '\n').join('');
const envRun = forced => async ({ input, action: requested, shortLines }) => {
  await needQuote();
  const action = forced || requested;
  if (action === 'From JSON') {
    const data = parseJSON(input);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Enter a JSON object to convert.');
    const entries = Object.entries(data).map(([key, value]) => ({ key, value: typeof value === 'string' ? value : stringifyJSON(value) }));
    const wrong = entries.find(({ key }) => !/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key));
    if (wrong) throw new Error(`"${wrong.key}" cannot be a name in a .env file. Use letters, digits and _, starting with a letter or _.`);
    const output = envText(entries.map(({ key, value }) => `${key}=${envQuote(value)}`));
    const escaped = entries.filter(({ value }) => value.includes("'") && /["\\$]/.test(value)).map(({ key }) => key);
    return { stats: { Entries: entries.length }, text: output, files: [download('.env', output, 'text/plain')], note: escaped.length ? `The value of ${escaped.join(', ')} needs backslashes inside the quotes. Docker Compose, python-dotenv and shells read them, but dotenv for Node.js keeps them in the value.` : undefined };
  }
  const parsed = parseEnv(input, shortLines), { entries, problems, unclear } = parsed;
  const asSettings = unclear.filter(line => forced !== 'Redact values' && requested !== 'Redact values' || !entries.some(entry => entry.hidden === line));
  if (asSettings.length) problems.push(`${asSettings.length === 1 ? `Line ${asSettings[0]} is` : `Lines ${asSettings.join(', ')} are`} read as ${asSettings.length === 1 ? 'a setting' : 'settings'} without a value. Choose the other reading under "${SHORT_LABEL}".`);
  if (action === 'To JSON') return { stats: { Entries: entries.length, Problems: problems.length }, text: pretty(Object.fromEntries(entries.map(entry => [entry.key, entry.value]))), note: problems.join('\n') || undefined };
  const sort = action === 'Sort by key', redact = action === 'Redact values', open = entries.find(entry => entry.open);
  if (open && action !== 'Validate') throw new Error(`The quote that starts the value of ${open.key} is never closed. Close it first, because it is not clear where the value ends.`);
  const { findSecrets } = redact ? await import('../shared/secrets.js') : {};
  const { rows, sorted, unsure } = envRows(parsed, { sort, redact, shortLines, findSecrets });
  const output = envText(rows);
  const notes = [...problems];
  if (redact) {
    const others = [...entries.flatMap(entry => [...entry.lead, ...entry.after]), ...parsed.tail].filter(row => row.line).map(row => row.line);
    if (others.length) notes.push(`Left out of the copy, because a line that is not a setting can hold a secret: line ${[...new Set(others)].join(', ')}.`);
    const hidden = entries.filter(entry => entry.hidden).map(entry => entry.hidden);
    if (hidden.length) notes.push(`Left out of the copy, because it can be the end of a secret: line ${hidden.join(', ')}. If it is a setting, choose that under "${SHORT_LABEL}".`);
    if (unsure) notes.push(`A short comment line behind a long value was left out, because it can be the end of a secret. If it is not, choose "${SHORT_LINES[1]}" under "${SHORT_LABEL}".`);
    if (entries.some(entry => entry.comment)) notes.push('Comments after values were left out.');
    if (rows.some(row => row.trimStart().startsWith('#'))) notes.push('Comment lines are kept, without the values and keys that were found in them. Read them before you share the file.');
  }
  if (sort) {
    // $NAME in a value means the setting above it, so the order matters.
    const place = new Map(entries.map((entry, index) => [entry.key, index])), now = new Map(sorted.map((entry, index) => [entry.key, index]));
    for (const { key, value, literal } of entries) {
      if (literal) continue;
      for (const [, name] of value.matchAll(/(?<![\\$])\$\{?([A-Za-z_]\w*)/g)) if (place.get(name) < place.get(key) && now.get(name) > now.get(key)) notes.push(`${key} refers to ${name}, which now comes after it. Check the order of these two.`);
    }
  }
  return { stats: { Entries: entries.length, Problems: problems.length }, text: output, files: [download(redact ? '.env.example' : '.env', output, 'text/plain')], note: notes.join('\n') || undefined };
};
tools['env-studio'] = tool('Parse, sort, validate and redact .env files, and convert to and from JSON.', [asSecret(text('input', '.env content', 'APP_URL=https://example.local\n# database\nDATABASE_URL=postgres://localhost/app\nEMPTY=\nBROKEN LINE\n')), choice('action', 'Action', ['Validate', 'Sort by key', 'Redact values', 'To JSON', 'From JSON']), shortLinesField], withRepeatedNote(envRun()), { secret: true });
tools['env-example-generator'] = tool('Generate a safe .env.example with every value removed.', [asSecret(text('input', '.env content', 'API_KEY=secret\nDATABASE_URL=postgres://localhost/app\n')), shortLinesField], envRun('Redact values'));

// Brackets in a name or address stand only around an IPv6 address. A pattern of nginx and a placeholder may hold others.
function checkBrackets(name) {
  const host = name.split(/[/?#]/, 1)[0];
  if (/^["~]|[{$]/.test(name) || !/[[\]]/.test(host)) return;
  const [, inner] = /^\[([^[\]]*)\](?::[^[\]]*)?$/.exec(host) || [];
  if (inner === undefined) throw new Error(`"${host}" is not a host name. Write an IPv6 address in brackets, such as [fd00::5].`);
  if (!inner.includes(':')) throw new Error(`"[${inner}]" is not an IPv6 address. Leave the brackets out for a name or an IPv4 address.`);
  readIPv6(inner);
}
// A name for Caddy: an IPv6 address stands in brackets there, and a port may follow. {$NAME} is filled in later.
function caddyName(name, notes) {
  if (/\{[^{}]*\}/.test(name)) return name;
  const [, host, port] = /^(\[[^\]]*\]|[^:]*)(?::([^:]*))?$/.exec(name.split(/[/?#]/, 1)[0]) ?? [];
  if (host === undefined) {
    if (!/^[\da-f:.]+$/.test(name)) throw new Error(`"${name}" in Public name is not a host name. Only one : can stand in it, in front of a port.`);
    const written = `[${readIPv6(name).text}]`;
    notes.push(`${name} is written as ${written}, because Caddy reads an IPv6 address only in brackets.`);
    return written;
  }
  if (port && (!/^\d+(?:-\d+)?$/.test(port) || port.split('-').some(end => end > 65535))) throw new Error(`"${name}" in Public name does not end in a port. Enter a number from 1 to 65535 behind the :, such as app.example.com:8443.`);
  return name;
}
// A regular expression as a name for nginx. It is put in quotes when nginx would otherwise end the name in the middle.
function serverPattern(pattern, server, quoted) {
  if (server === 'Caddy') throw new Error(`"${pattern}" in Public name is a regular expression, which Caddy does not take as a name. Enter names such as app.example.com or *.example.com.`);
  if (!pattern.slice(1)) throw new Error('"~" in Public name has no regular expression after it.');
  if (/(?<!\\)(?:\\\\)*\\$/.test(pattern)) throw new Error(`"${pattern}" in Public name ends in a \\ with nothing after it.`);
  let open = 0;
  // Escaped signs and sets such as [(] open and close nothing.
  for (const [sign] of pattern.replace(/\\[^]/g, '').replace(/\[(?<!\[[^\]]*?\[)\^?\]?[^\]]*\]/g, '').matchAll(/[()]/g)) if ((open += sign === '(' ? 1 : -1) < 0) break;
  if (open) throw new Error(`"${pattern}" in Public name has a ${open > 0 ? '( without its )' : ') without its ('}.`);
  return quoted || /[{};\s"']/.test(pattern) ? `"${pattern.replace(/\\[^]|"/g, part => part === '"' ? '\\"' : part)}"` : pattern;
}
for (const [id, server, about] of [
  ['reverse-proxy-generator', 'Nginx', 'Generate an Nginx or Caddy reverse-proxy block that sends a domain to a service in the LAN.'],
  ['nginx-generator', 'Nginx', 'Generate an Nginx server block that passes a domain on to a service in the LAN.'],
  ['caddyfile-generator', 'Caddy', 'Generate a Caddyfile block that passes a domain on to a service in the LAN.'],
]) {
  tools[id] = tool(about, [choice('server', 'Server', ['Nginx', 'Caddy'], server), field('domain', 'Public name', 'app.example.local'), field('upstreamHost', 'Upstream host', '127.0.0.1'), number('upstreamPort', 'Upstream port', 3000, { min: 1, max: 65535 }), toggle('tls', 'Terminate TLS here', true), toggle('websocket', 'WebSocket upgrade headers', true)], async ({ server: which, domain, upstreamHost, upstreamPort, tls, websocket }) => {
    await needReaders();
    // A pasted address such as https://app.example.local/ gives the name. Several names are separated by spaces or commas.
    // Placeholders such as {$DOMAIN} keep their capitals, and so does a regular expression for nginx, which starts with ~:
    // \D and \d mean the opposite there. A comma belongs to it unless a blank follows.
    const hosts = (domain.match(/"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'|~\S*|[^\s,]+/g) ?? []).map(typedName => {
      const name = /^(["'])[^]*\1$/.test(typedName) && typedName.length > 1 ? typedName.slice(1, -1).trim() : typedName.replace(/^(~.*?)(?<!,),+$/, '$1');
      if (name[0] === '~') return serverPattern(name, which, name !== typedName && /^["']/.test(typedName));
      return name.replace(/(\{[^{}]*\}|\$\w+)|[^{$]+/g, (part, placeholder) => placeholder ?? part.toLowerCase()).replace(/^https?:\/\//, '').replace(/(?<!\/)\/+$/, '');
    }).filter(Boolean);
    if (!hosts.length) throw new Error('Enter a public name.');
    hosts.forEach(checkBrackets);
    const strange = hosts.find(name => !/^"?~/.test(name) && /["'\s]/.test(name) || /^"~[^"]*$/.test(name));
    if (strange) throw new Error(`"${strange}" in Public name is not a host name.`);
    // nginx reads { } and ; as its own signs, except in ${NAME} and in quotes.
    const unreadable = which !== 'Caddy' && hosts.find(name => name[0] !== '"' && /[{};]/.test(name.replace(/\$\{\w+\}/g, '')));
    if (unreadable) throw new Error(/\{(?:\$|env\.)/.test(unreadable) ? `"${unreadable}" is a Caddy placeholder, which nginx does not read. Enter a name or address.` : `"${unreadable}" is not a host name.`);
    // nginx compares only the name with the request, in the form in which browsers send it.
    const notes = [], names = which === 'Caddy' ? [...new Set(hosts.map(name => caddyName(name, notes)))] : [...new Set(hosts.map(typedName => {
      if (/^["~]/.test(typedName)) return typedName;
      // An IPv6 address may be typed without the brackets that browsers send around it, and in a longer form.
      const [, typedHost, after] = /^(\[[^\]]*\]|[\da-f.]*:[\da-f.]*:[\da-f:.]*|[^/?#:]*)([^]*)$/.exec(typedName), zone = /^\[[^%]*(%[^]*)\]$/.exec(typedHost)?.[1] ?? '';
      const host = typedHost.replace(zone, ''), rest = zone + after, name = host.includes(':') ? `[${readIPv6(host.replace(/^\[|\]$/g, '')).text}]` : asciiHost(host);
      if (!host) throw new Error(`"${typedName}" has no host name.`);
      // A star stands for the first or the last part of a name, and nginx refuses it anywhere else.
      const fixed = name.replace(/^(?:\*\.|\.)(?=[^.])|(?<=[^.])\.\*$/g, '');
      if (/\*|^\.|\.\./.test(fixed)) throw new Error(`"${typedName}" in Public name is not a name that nginx accepts. ${fixed.includes('*') ? 'A * can only be the first or the last part, as in *.example.com or www.example.*' : 'It has an empty part between two dots'}.`);
      if (rest) notes.push(`${rest} was left out, because server_name takes only the name.${rest[0] === ':' ? ' The port that nginx answers on stands after listen.' : ''}`);
      if (name !== host) notes.push(`${host} is written as ${name}, which is what browsers send.`);
      return name;
    }))];
    const [, scheme = 'http', address] = /^(?:(https?|h2c):\/\/)?(|[^]*?[^/])\/*$/i.exec(upstreamHost.trim());
    if (!address) throw new Error('Enter an upstream host.');
    if (which !== 'Caddy' && scheme.toLowerCase() === 'h2c') throw new Error('Nginx cannot reach an upstream over h2c:// with proxy_pass. Choose Caddy, or leave h2c:// out.');
    if (which !== 'Caddy' && /\{(?:\$|env\.)/.test(address)) throw new Error(`"${address}" is a Caddy placeholder, which nginx does not read. Enter a name or address.`);
    // A variable is filled in later: ${NAME} or $name, and in Caddy also {$NAME} or {env.NAME}.
    const filled = address.replace(which === 'Caddy' ? /\$\{\w+\}|\$\w+|\{\$?[\w.-]+(?::[^{}\s]*)?\}/g : /\$\{\w+\}|\$\w+/g, 'x');
    if (/\/|^[^[\]:]*:\d*$|\]:/.test(filled)) throw new Error('Enter only a name or address as the upstream host. The port has its own field.');
    // An IPv6 address needs brackets before the port.
    const bare = filled.replace(/^\[(.*)\]$/, '$1'), v6 = bare.includes(':');
    let host = address;
    if (filled === address) host = v6 ? `[${readIPv6(bare).text}]` : asciiHost(readHostName(address));
    else if (!v6 && !/^[\p{L}\p{M}\p{N}_.-]+$/u.test(bare)) throw new Error(`"${address}" is not a host name.`);
    const upstream = `${host}:${upstreamPort}`;
    let out;
    if (which === 'Caddy') {
      // Caddy serves a bare name over HTTPS. http:// keeps it on plain HTTP.
      out = `${names.map(host => tls ? host : 'http://' + host).join(', ')} {\n  reverse_proxy ${scheme.toLowerCase() === 'http' ? '' : scheme.toLowerCase() + '://'}${upstream}\n}\n`;
    } else {
      // A listen line without an address takes only requests over IPv4.
      const port = tls ? '443 ssl' : '80', certificate = names.find(name => !/^["~]/.test(name)) ?? 'server', listens = names.some(name => name[0] === '[') ? [port, '[::]:' + port] : [port];
      out = `server {\n${listens.map(listen => `  listen ${listen};\n`).join('')}  server_name ${names.join(' ')};\n${tls ? '  # Point ssl_certificate at your certificate files.\n  ssl_certificate /etc/ssl/private/' + certificate + '.crt;\n  ssl_certificate_key /etc/ssl/private/' + certificate + '.key;\n' : ''}  location / {\n    proxy_pass ${scheme.toLowerCase()}://${upstream};\n    proxy_set_header Host $host;\n    proxy_set_header X-Real-IP $remote_addr;\n    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n    proxy_set_header X-Forwarded-Proto $scheme;\n${websocket ? '    proxy_http_version 1.1;\n    proxy_set_header Upgrade $http_upgrade;\n    proxy_set_header Connection "upgrade";\n' : ''}  }\n}\n`;
    }
    return { text: out, files: [download(which === 'Caddy' ? 'Caddyfile.snippet' : 'nginx.conf.snippet', out, 'text/plain')], notes };
  });
}
tools['proxy-config-checker'] = tool('Check an Nginx-style config for balance, duplicate names and missing semicolons.', [text('input', 'Nginx config', sampleNginx)], async ({ input }) => {
  await needNginx();
  const { issues, names, ports, empty } = checkNginx(input);
  if (empty) throw new Error('Paste an nginx config, such as a server block.');
  return { stats: { Issues: issues.length, 'Server names': names, Ports: ports }, table: { headers: ['Line', 'Issue'], rows: issues }, ...(issues.length ? {} : { text: 'No issues found by these checks.' }) };
});

tools['systemd-unit-generator'] = tool('Generate a systemd service and optional timer unit.', [field('name', 'Unit name', 'myapp'), field('description', 'Description', 'My LAN service'), field('exec', 'ExecStart', '/usr/bin/node /srv/app/server.js'), field('user', 'Run as user', 'www-data'), field('workdir', 'Working directory', '/srv/app'), text('env', 'Environment lines KEY=value', 'NODE_ENV=production'), choice('restart', 'Restart', ['on-failure', 'always', 'no']), toggle('timer', 'Add a daily timer instead of a daemon', false), field('onCalendar', 'OnCalendar', 'daily')], async values => {
  await Promise.all([needQuote(), needReaders()]);
  const name = values.name.trim().replace(/\.(?:service|timer)$/, '');
  if (!/^[\w:.\\@-]+$/.test(name)) throw new Error('Enter a unit name of letters, digits, and : _ . - @, without spaces.');
  if (!values.exec.trim()) throw new Error('Enter the command for ExecStart.');
  // Cron to Systemd Translator may write two lines that begin with OnCalendar=.
  const times = values.timer ? values.onCalendar.split(/\n|\bOnCalendar\s*=/i).map(time => time.trim()).filter(Boolean) : [];
  if (values.timer && !times.length) throw new Error('Enter an OnCalendar value for the timer, such as daily.');
  for (const time of times) if (calendarFault(time)) throw new Error(calendarFault(time));
  const workdir = unquoted(values.workdir.trim());
  // systemd takes an absolute path, ~ for the home folder of the user, and - in front of a folder that may be missing.
  // %I is the instance of a template, which can be a path: app@-srv-site.service stands for /srv/site.
  const instance = /@(?:-|$)/.test(name) && /^-?%I/.test(workdir);
  if (!instance && !/^-?(?:~?$|\/|%[CDELSTVYdfhty])/.test(workdir)) throw new Error(`"${workdir}" in Working directory is not a full path. Write it from the / on${/^[\w.]/.test(workdir) ? `, such as /${workdir.replace(/^(?:\.\.?\/)+/, '')}` : ''}.`);
  if (/(?:^|\/)\.\.(?:\/|$)/.test(workdir)) throw new Error(`Write the folder "${workdir}" in Working directory without "..", which systemd does not take.`);
  const program = /^[@:+!|-]*(?:"([^"]*)"|'([^']*)'|(\S*))/.exec(values.exec.trim()).slice(1).find(word => word !== undefined);
  if (program.includes('/') && !/^[/%]/.test(program)) throw new Error(`"${program}" in ExecStart is not a full path. Write it from the / on, such as /usr/local/bin/${program.split('/').at(-1) || 'myapp'}.`);
  const notes = [];
  // Debian and Ubuntu keep many former names, such as US/Eastern, in a package of their own. systemd refuses a zone without its file.
  for (const zone of new Set(times.map(time => /\s([a-z]\S*)$/i.exec(time)?.[1]).filter(zone => zone && !/^(?:Etc\/|GMT$)/.test(zone)))) {
    const present = currentZone(zone);
    if (present !== zone) notes.push(`${zone} is a former name of ${present}. Debian and Ubuntu leave out many former names, and there the timer does not start. Write ${present}, or install the package tzdata-legacy.`);
  }
  // A service that a timer starts is of type oneshot, which systemd does not load with Restart=always.
  const restart = values.timer && values.restart === 'always' ? 'on-failure' : values.restart;
  if (restart !== values.restart) notes.push('Restart=always is not allowed for a service that a timer starts, so it is written as on-failure.');
  const envLines = lines(values.env).map(line => line.trim()).filter(line => line && !line.startsWith('#')).map(line => `Environment=${systemdEnvironment(line)}`);
  const service = `[Unit]\nDescription=${systemdText(values.description)}\nAfter=network.target\n\n[Service]\nType=${values.timer ? 'oneshot' : 'simple'}\nUser=${values.user}\nWorkingDirectory=${systemdText(workdir)}\n${envLines.join('\n')}${envLines.length ? '\n' : ''}ExecStart=${values.exec}\nRestart=${restart}\n\n[Install]\nWantedBy=multi-user.target\n`;
  const units = [[name + '.service', service]];
  if (values.timer) units.push([name + '.timer', `[Unit]\nDescription=Timer for ${name}\n\n[Timer]\n${times.map(time => `OnCalendar=${time}\n`).join('')}Persistent=true\n\n[Install]\nWantedBy=timers.target\n`]);
  return { text: values.timer ? units.map(([file, unit]) => `# ${file}\n${unit}`).join('\n') : service, files: units.map(([file, unit]) => download(file, unit, 'text/plain')), notes };
});
// The settings that apply to the processes of a unit, with the last value of each name. Comment lines are
// skipped, also between continued lines.
function unitSettings(source) {
  const settings = new Map(), all = lines(source).map(line => line.trim()).filter(line => !/^[#;]/.test(line));
  let section = '';
  for (let i = 0; i < all.length; i++) {
    let line = all[i];
    while (line.endsWith('\\') && i + 1 < all.length) line = line.slice(0, -1) + ' ' + all[++i];
    const header = /^\[(.*)\]$/.exec(line);
    if (header) { section = header[1]; continue; }
    const setting = /^([A-Za-z]\w*)\s*=\s*(.*)$/.exec(line);
    if (setting && /^(?:|Service|Socket|Mount|Swap)$/.test(section)) settings.set(setting[1], setting[2].trim());
  }
  return settings;
}
const yes = /^(?:1|yes|y|true|t|on)$/i;
tools['systemd-hardening-checker'] = tool('Score a systemd unit against common hardening options.', [text('input', 'Unit file', '[Service]\nExecStart=/usr/bin/node server.js\nPrivateTmp=true\nNoNewPrivileges=true\n')], ({ input }) => {
  const settings = unitSettings(input);
  if (!settings.size) throw new Error('No settings of a service were found. Paste its unit file, with lines such as ExecStart=/usr/bin/app below [Service].');
  const dynamic = yes.test(settings.get('DynamicUser') ?? '');
  // What counts as set, and whether DynamicUser= switches it on by itself.
  const options = [
    ['PrivateTmp=true', value => yes.test(value) || value === 'disconnected', true],
    ['NoNewPrivileges=true', value => yes.test(value), true],
    ['ProtectSystem=strict', value => value === 'strict', true],
    ['ProtectHome=true', value => yes.test(value) || value === 'read-only' || value === 'tmpfs', true],
    ['DynamicUser=true', value => yes.test(value)],
    ['LockPersonality=true', value => yes.test(value)],
    ['RestrictSUIDSGID=true', value => yes.test(value), true],
    // Any list takes capabilities away. ~ alone keeps all of them.
    ['CapabilityBoundingSet=', value => value !== '~'],
  ];
  const rows = options.map(([option, accepts, implied]) => {
    const value = settings.get(option.split('=')[0]);
    if (value !== undefined && accepts(value)) return [option, 'Present'];
    if (dynamic && implied) return [option, 'Present, set by DynamicUser='];
    return [option, value ? `Missing, set to ${value}` : 'Missing'];
  });
  const present = rows.filter(([, state]) => state.startsWith('Present')).length;
  return { stats: { Present: present, Missing: rows.length - present }, table: { headers: ['Setting', 'State'], rows }, note: 'Broad settings such as ProtectSystem=strict can break services that write outside their directory. Test before deploying.' };
});

// A name with a dot is taken as a full name and gets the closing dot. Without one it is relative to the zone,
// as is a name such as _sip._tcp whose last part starts with _.
const fullName = name => name === 'localhost' || name.includes('.') && !name.endsWith('.') && !name.split('.').at(-1).startsWith('_') ? name + '.' : name;
function zoneField(value, what) {
  const name = value.trim();
  if (!name || /[\s;"()]/.test(name)) throw new Error(`Enter ${what} as one name, without spaces, quotes or ;.`);
  return asciiHost(name);
}
function zoneTarget(value, type) {
  const name = zoneField(value, 'the target');
  // "." stands for no target: a domain that takes no mail (RFC 7505) or a service it does not offer (RFC 2782).
  if (name === '.') return name;
  if (/^[\d.]+$|:/.test(name)) throw new Error(`${/^[MS]/.test(type) ? 'An' : 'A'} ${type} record points to a name, not an address. Enter a name such as nas.example.com.`);
  return type === 'PTR' && !name.endsWith('.') ? name + '.' : fullName(name);
}
tools['dns-zone-builder'] = tool('Build DNS zone lines, including reverse PTR records from an IP address.', [choice('type', 'Record type', ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV', 'PTR']), field('name', 'Name or IP address', 'app.example.local'), field('value', 'Value', '192.168.1.20'), number('ttl', 'TTL seconds', 3600, { min: 60, max: 2147483647 }), number('priority', 'MX or SRV priority', 10, { min: 0, max: 65535 })], async ({ type, name, value, ttl, priority }) => {
  await Promise.all([needQuote(), needReaders()]);
  let owner, data;
  if (type === 'PTR') {
    let octets;
    try { octets = readIPv4(name).parts; } catch (error) { throw new Error('For PTR records, enter a dotted IPv4 address as the name. ' + error.message); }
    owner = `${[...octets].reverse().join('.')}.in-addr.arpa.`;
    data = zoneTarget(value, type);
  } else {
    owner = fullName(zoneField(name, 'the record name'));
    if (type === 'A' || type === 'AAAA') {
      data = value.trim();
      let address;
      try { address = type === 'A' ? readIPv4(data) : readIPv6(data); } catch (error) { throw new Error(`For ${type === 'A' ? 'an A' : 'an AAAA'} record, enter an ${type === 'A' ? 'IPv4' : 'IPv6'} address as the value. ${error.message}`); }
      if (address.zone) throw new Error('A zone file holds no interface names. Leave out the part from % on.');
    } else if (type === 'CNAME') data = zoneTarget(value, type);
    else if (type === 'MX') data = `${priority} ${zoneTarget(value, type)}`;
    else if (type === 'SRV') {
      const parts = value.trim().split(/\s+/);
      if (parts.length !== 3 || !parts.slice(0, 2).every(part => /^\d+$/.test(part) && Number(part) <= 65535)) throw new Error('For SRV, enter value as "<weight> <port> <target>".');
      data = `${priority} ${parts[0]} ${parts[1]} ${zoneTarget(parts[2], type)}`;
    } else data = zoneText(value.trim());
  }
  const out = `${owner} ${ttl} IN ${type} ${data}`;
  const relative = type === 'TXT' || type === 'A' || type === 'AAAA' ? [owner] : [owner, data.split(' ').at(-1)];
  const plain = relative.filter(entry => entry !== '@' && !entry.endsWith('.'));
  return { text: out + '\n', files: [download('zone-line.txt', out + '\n', 'text/plain')], note: plain.length ? `Written without a closing dot: ${plain.join(', ')}. The zone's own name is added to such a name, so end a full name with a dot.` : undefined };
});
// A record as dig prints it: name, TTL, class, type and data. +ttlunits writes the TTL as 1h30m, and +nottlid and +noclass
// leave a column out. resolvectl has no TTL either.
const digRecord = /^([^;\s]\S*)(?:\s+(\d+|(?:\d+[wdhms])+))?(?:\s+(IN|CH|HS|CLASS\d+))?\s+(?!(?:IN|CH|HS)\s)([A-Z][A-Z0-9-]*)\s+(.*)$/;
// Where a column is missing, only these types make a line a record, because a sentence can look the same. They are all that dig
// and resolvectl know. Any other is printed as TYPE and its number.
const recordTypes = /^(?:A|A6|AAAA|AFSDB|AMTRELAY|APL|ATMA|AVC|BRID|CAA|CDNSKEY|CDS|CERT|CLA|CNAME|CSYNC|DHCID|DLV|DNAME|DNSKEY|DOA|DS|DSYNC|EID|EUI48|EUI64|GID|GPOS|HHIT|HINFO|HIP|HTTPS|IPN|IPSECKEY|ISDN|KEY|KX|L32|L64|LOC|LP|MB|MD|MF|MG|MINFO|MR|MX|NAPTR|NID|NIMLOC|NINFO|NS|NSAP|NSAP-PTR|NSEC|NSEC3|NSEC3PARAM|NULL|NXNAME|NXT|OPENPGPKEY|OPT|PTR|PX|RESINFO|RKEY|RP|RRSIG|RT|SIG|SINK|SMIMEA|SOA|SPF|SRV|SSHFP|SVCB|TA|TALINK|TKEY|TLSA|TSIG|TXT|UID|UINFO|UNSPEC|URI|WALLET|WKS|X25|ZONEMD|TYPE\d+)$/;
const quotedPart = closed => closed(String.raw`"(?:[^"\\]|\\[^])*`, '"');
const recordParts = pieceReader(closed => `${quotedPart(closed)}|;.*|([()])`), recordGaps = pieceReader(closed => `${quotedPart(closed)}|\\s+`);
// Records as dig prints them. With +multiline a record goes on in ( ) over several lines, with comments.
function digRows(input) {
  const rows = [], all = lines(input);
  for (let i = 0; i < all.length; i++) {
    const match = all[i].trim().match(digRecord);
    if (!match) continue;
    let [, name, ttl = '—', recordClass, type, data] = match;
    // resolvectl leaves out the TTL and the dot behind the name. It writes the network link behind the data.
    if (ttl === '—') {
      const link = /\s-- link: \S+$/.exec(data);
      if (link && !data.slice(0, link.index).replace(/"(?:[^"\\]|\\.)*("?)/g, (text, end) => end ? '' : text).includes('"')) data = data.slice(0, link.index).trimEnd();
    }
    if (ttl === '—' || !recordClass) {
      if (!recordTypes.test(type) || (recordClass ? /^\d+[wdhms]?$/.test(name) : !name.endsWith('.'))) continue;
      if (type === 'A' && recordClass !== 'CH' && !/^\d+(?:\.\d+){3}(?!\S)/.test(data)) continue;
    }
    const bare = text => recordParts.replace(text, (part, bracket) => bracket ? ' ' : part[0] === ';' ? '' : part);
    let depth = 0;
    const count = text => { for (const [part] of recordParts.all(text)) depth += part === '(' ? 1 : part === ')' ? -1 : 0; };
    count(data);
    if (depth > 0) {
      data = bare(data);
      while (depth > 0 && i + 1 < all.length) { const next = all[++i].trim(); count(next); data += ' ' + bare(next); }
      data = recordGaps.replace(data, part => part[0] === '"' ? part : ' ').trim();
    }
    rows.push([name, type, ttl, data]);
  }
  return rows;
}
tools['dig-parser'] = tool('Turn pasted output of the dig command into a table of DNS records.', [text('input', 'dig output', '; <<>> DiG 9.18 <<>> example.local A\n;; ANSWER SECTION:\nexample.local. 300 IN A 192.168.1.20\nexample.local. 300 IN A 192.168.1.21\n')], ({ input }) => {
  const rows = digRows(input);
  if (!rows.length) throw new Error('No answer records were found. Paste the ANSWER SECTION of dig output.');
  return { stats: { Records: rows.length }, table: { headers: ['Name', 'Type', 'TTL', 'Data'], rows } };
});
// Text programs turn the quotes of a record into curly ones.
const straight = text => text.replace(/[“”„‟″]/g, '"');
// The tags of a DKIM record from its key: Base64 text, a PEM block, or a whole record as a mail server prints it, also as a
// line of a zone file with its text in quotes.
function dkimTags(typed) {
  const input = straight(typed);
  if (/PRIVATE KEY/.test(input)) throw new Error('This is the private key, which belongs only on the mail server. Paste the public key.');
  const quotedParts = [...input.matchAll(/"((?:[^"\\]|\\[^])*)("?)/g)].filter(([, , end]) => end).map(([, part]) => part);
  const source = (quotedParts.length ? quotedParts.join('') : input).replaceAll('\\;', ';'), start = source.search(/\bv\s*=\s*DKIM1\b|(?<![\w+/])[hknpst]\s*=\s*[^\s=]/i);
  const tags = start < 0 ? [] : source.slice(start).split(';').map(part => part.split(/=([^]*)/, 2).map(text => text.trim())).filter(([name, value]) => name && value !== undefined);
  const written = tags.length ? tags.find(([name]) => name === 'p')?.[1] : source.replace(/-----(?:BEGIN|END) (?:RSA )?PUBLIC KEY-----/g, '');
  const key = (written ?? '').replace(/\s/g, '');
  let bytes;
  try { bytes = /^[\w+/]+={0,2}$/.test(key) && fromBase64(key); } catch { /* Reported below. */ }
  if (!bytes) throw new Error(tags.length && !key ? 'The DKIM record has no key after p=.' : 'The DKIM public key is not Base64 text. Paste the key, or the whole record that your mail server shows.');
  const others = tags.filter(([name]) => name !== 'v' && name !== 'p');
  // A key of 32 bytes is an Ed25519 key.
  if (!others.some(([name]) => name === 'k')) others.unshift(['k', bytes.length === 32 ? 'ed25519' : 'rsa']);
  return [['v', 'DKIM1'], ...others, ['p', key]].map(([name, value]) => `${name}=${value}`).join('; ');
}
const spfTerm = /^(?:[-+~?]?(?:all|(?:a|mx|ptr)(?:[:/]\S*)?|(?:include|exists):\S+)|(?:redirect|exp)=\S+)$/i;
// 4 or 6 for an address or range, else 0.
function spfAddress(text) {
  try { return /^[\da-f:./]+$/i.test(text) ? (text.includes('/') ? readCidr(text) : readAddress(text)).version : 0; } catch { return 0; }
}
// The place of a mail server is a full name, which can be put together from parts such as %{i} and then ends in one of them or
// in a name with a dot.
const isSpfPlace = text => /^(?:%\{[a-z]\d*r?[-.+,/_=]*\}|%[%_-]|[!-$&-~]|[^\0-\x7f])+$/i.test(text) && /(?:%\{[^%}]*\}|\.[\p{L}\p{M}\p{N}](?:[\p{L}\p{M}\p{N}-]*[\p{L}\p{M}\p{N}])?\.?)$/u.test(text) && !/\.\.|^\.|@|:/.test(text);
function isSpf(entry) {
  const range = /^[-+~?]?ip[46]:([^]*)$/i.exec(entry)?.[1];
  if (range !== undefined) return spfAddress(range) > 0;
  if (!spfTerm.test(entry)) return false;
  const [, kind, mark, rest = ''] = /^[-+~?]?([a-z]+)(?:([:=/])([^]*))?$/i.exec(entry);
  if (!mark) return true;
  if (!/^(?:a|mx)$/i.test(kind)) return isSpfPlace(rest);
  // a and mx can have the length of a range for IPv4 and, behind //, for IPv6.
  const [, place, four, six] = /^([^]*?)(?:\/(\d{1,3}))?(?:\/\/(\d{1,3}))?$/.exec(mark === '/' ? '/' + rest : rest);
  return (mark === ':' ? isSpfPlace(place) : !place) && !(four > 32 || six > 128);
}
// A typed word as an SPF record has it. An address is meant as ip4 or ip6, a name alone as an include.
function spfEntry(word) {
  const [, sign, range] = /^([-+~?]?)(?:ip[46]:)?([^]*)$/i.exec(word), version = spfAddress(range);
  if (version) return `${sign}ip${version}:${range}`;
  if (/^[\p{L}\p{M}\p{N}_-]+(?:\.[\p{L}\p{M}\p{N}_-]+)+\.?$/u.test(word)) return 'include:' + asciiHost(word.replace(/\.$/, ''));
  // DNS has names in other scripts only in their xn-- form.
  return word.replace(/^([-+~?]?(?:include|exists|a|mx|ptr|redirect|exp)[:=])([^/]*[^\0-\x7f][^/]*)/i, (_, start, host) => start + asciiHost(host));
}
// One SPF record from typed entries or from records as a DNS program or a zone file shows them. Each line is a record of its
// own, except in brackets, and the quoted pieces on it belong together. Returns { record, notes }.
function spfRecord(input) {
  const kept = [], left = [], notes = [];
  // A comma or semicolon ends an entry, except in a macro such as %{ir,}.
  const partsOf = text => text.match(/(?:%\{[^}\s]{0,50}\}|[^,;])+/g) ?? [];
  const wordsOf = text => text.replaceAll('"', ' ').replace(/(^|\s)((?:include|exists|a|mx|ptr|ip4|ip6):|(?:redirect|exp)=)\s+(?=\S)/gi, '$1$2').split(/\s+/).filter(word => word && !/^(?:v=spf1|[()])$/i.test(word));
  const source = straight(input).replace(/(^|\s)['‘](v=spf1\b[^'’\n]*)['’]/gim, '$1"$2"').replace(/"[^\S\n]+(?="v=spf1\b)/gi, '"\n')
    .replace(/\(((?:"[^"]*"|[^"()])*)\)/g, (_, inner) => inner.replace(/"[^"]*"|;.*/g, part => part[0] === '"' ? part : '').replace(/(?<!\s)\s*\n\s*/g, ' '));
  // Behind the first quoted text a semicolon begins a comment. `text` starts inside that text.
  const withoutComment = text => {
    let inside = true;
    for (let i = 0; i < text.length; i++) if (text[i] === '"') inside = !inside; else if (text[i] === ';' && !inside) return text.slice(0, i);
    return text;
  };
  let records = 0;
  // A part with other words is a sentence or a record for something else, in which "a" and names are no entries.
  const add = (text, line, read = spfEntry) => {
    for (const part of partsOf(text)) {
      const words = wordsOf(part), entries = words.map(read), whole = entries.every(entry => spfTerm.test(entry) || /^[-+~?]?ip[46]:/i.test(entry)), fits = entries.map((entry, i) => isSpf(entry) && (whole || /[:=]|^[-+~?]/.test(words[i]) || !i && spfAddress(words[i]) > 0));
      entries.forEach((entry, i) => { if (fits[i]) kept.push({ entry, line }); });
      if (fits.includes(false)) left.push(fits.includes(true) ? words.filter((_, i) => !fits[i]).join(' ') : (part.split('"').length % 2 ? part : part.replaceAll('"', '')).trim());
    }
  };
  lines(source).forEach((typedLine, line) => {
    if (/^\s*;/.test(typedLine)) return;
    // Name, time and type in front of the text are not part of it, nor is a comment behind it.
    const text = typedLine.replace(/"[^"]*"|(?:^|\s)#.*/g, part => part[0] === '"' ? part : '').replace(/^(?:[^"]*\s)?(?:TXT|SPF|text)(?:\s*=)?(?=[\s"]|$)/i, '').replace(/^([^"]*")([^]*)$/, (_, start, rest) => start + withoutComment(rest));
    const [, before, quoted, plain, after] = /^([^]*?)(?:("v=spf1\b[^"]*"(?:\s*"[^"]*")*)|((?<![^\s"])v=spf1(?=[\s",;]|$)[^"]*))([^]*)$/i.exec(text) || [];
    if (before === undefined) return add(text, line);
    records++;
    add(before, line, word => word);
    const [own, ...more] = quoted ? [quoted.slice(1, -1).replace(/"\s*"/g, '')] : plain.replace(/^v=spf1[\s,;]*/i, '').split(';');
    for (const word of partsOf(own).flatMap(wordsOf)) {
      const entry = spfEntry(word);
      // Mail servers skip settings that they do not know, such as ra=postmaster.
      if (isSpf(entry) || /^[a-z][\w.-]*=\S*$/i.test(entry)) kept.push({ entry, line, own: true }); else left.push(word);
    }
    for (const part of [...more, after]) add(part, line);
  });
  if (left.length) notes.push(`Left out, because it does not belong to an SPF record: ${left.join(', ')}`);
  if (records > 1) notes.push(`A name can have only one SPF record, so ${records} records were joined into one.`);
  const isAll = entry => /^[-~+?]?all$/i.test(entry), seen = new Set(), terms = [], redirects = [], unused = new Map(), ends = new Map(kept.filter(({ entry }) => isAll(entry)).reverse().map(({ entry, line }) => [line, entry]));
  // Entries that stand behind "all" in a record have no effect there, but those typed behind its quotes were added. exp= counts
  // at any place.
  const closed = new Set(), inFront = new Set(), behind = new Map();
  for (const { entry, line, own } of kept) {
    if (isAll(entry)) closed.add(line);
    else if (!own || !closed.has(line)) inFront.add(entry.toLowerCase());
    else if (!/^[a-z][\w.-]*=/i.test(entry)) behind.set(entry.toLowerCase(), entry);
  }
  const moved = [...behind].filter(([entry]) => !inFront.has(entry)).map(([, entry]) => entry);
  if (moved.length) notes.push(`${moved.join(', ')} stood behind "all", where mail servers ignore ${moved.length > 1 ? 'them. They stand in front of it now and count. Remove them' : 'it. It stands in front of it now and counts. Remove it'} if that is not meant.`);
  for (const { entry, line } of kept) {
    // Next to "all" in the same record a redirect= has no effect.
    if (/^redirect=/i.test(entry) && ends.has(line)) { unused.set(entry, ends.get(line)); continue; }
    if (seen.has(entry.toLowerCase())) continue;
    seen.add(entry.toLowerCase());
    (/^redirect=/i.test(entry) ? redirects : terms).push(entry);
  }
  for (const [entry, end] of unused) if (!seen.has(entry.toLowerCase())) notes.push(`${entry} was left out, because mail servers ignore it next to ${end}.`);
  // Mail servers read nothing behind "all".
  const [all, ...others] = terms.filter(isAll), [exp, ...exps] = terms.filter(entry => /^exp=/i.test(entry));
  if (others.length) notes.push(`Only the first of ${[all, ...others].join(', ')} was kept, because the record ends there.`);
  if (exps.length) notes.push(`Only the first of ${[exp, ...exps].join(', ')} was kept, because a record can have only one exp=.`);
  // The same goes for the "all" of another record, and two redirect= are an error (RFC 7208, section 6). include: allows the
  // same senders.
  const last = all ? [] : redirects.splice(0, 1);
  for (const entry of redirects) {
    const include = 'include:' + entry.slice(9);
    if (!seen.has(include.toLowerCase())) terms.push(include);
    notes.push(`${entry} is written as ${include}, because ${all ? `mail servers ignore redirect= next to ${all}` : 'a record can have only one redirect='}.`);
  }
  const asked = [...terms, ...last].filter(part => /^[-+~?]?(?:include:|exists:|(?:a|mx|ptr)(?:[:/]|$))|^redirect=/i.test(part)).length;
  if (asked > 10) notes.push(`Mail servers look up at most 10 names for one SPF record, and this one has ${asked}. Use addresses with ip4: or ip6: for some of them.`);
  return { record: ['v=spf1', ...terms.filter(entry => !isAll(entry) && (entry === exp || !/^exp=/i.test(entry))), ...all ? [all] : last.length ? last : ['~all']].join(' '), notes };
}
// The tags of a DMARC record. The reports go to typed addresses, or to those of rua= and ruf= in a part of a record or in a
// whole one, which may also bring other settings.
const dmarcSettings = { sp: /^(?:none|quarantine|reject)$/i, np: /^(?:none|quarantine|reject)$/i, adkim: /^[rs]$/i, aspf: /^[rs]$/i, fo: /^[01ds](?::[01ds])*$/i, rf: /^afrf$/i, ri: /^\d+$/, pct: /^(?:\d\d?|100)$/, psd: /^[ynu]$/i, t: /^[yn]$/i };
// The parts between the semicolons that have an even number of quotation marks behind them
function outsideQuotes(text) {
  const parts = [], marks = part => part.split('"').length - 1;
  let left = marks(text), isOpen = false;
  for (const part of text.split(';')) {
    if (isOpen) parts.push(parts.pop() + ';' + part); else parts.push(part);
    left -= marks(part);
    isOpen = left % 2 > 0;
  }
  return parts;
}
function dmarcTags(typedText, policy) {
  const addresses = { rua: [], ruf: [] }, others = new Map(), fail = (what, why) => { throw new Error(`"${what}" in DMARC reports to ${why}.`); };
  let list = 'rua', note, source = straight(typedText);
  // A whole record as a zone file or a DNS program shows it, with its name in front and its text in quotes.
  const start = source.search(/\bv\s*=\s*DMARC1\b/i);
  if (start >= 0) source = source.slice(start).replace(/"\s*"/g, '').replace(/"[^]*$/, '');
  for (const part of outsideQuotes(source)) {
    const [, tag, value = part] = /^\s*([a-z]+)\s*=([^]*)$/i.exec(part) || [], name = tag?.toLowerCase(), text = value.trim();
    if (name === 'rua' || name === 'ruf') list = name;
    else if (name === 'v') { if (!/^DMARC1$/i.test(text)) fail(part.trim(), 'is not the start of a DMARC record, which is v=DMARC1'); continue; }
    else if (name === 'p') { if (text.toLowerCase() !== policy) note = `p=${text} was left out, because the policy ${policy} is chosen under DMARC policy.`; continue; }
    else if (dmarcSettings[name]) { if (!dmarcSettings[name].test(text)) fail(part.trim(), `has a value that ${name}= cannot have`); others.set(name, text); continue; }
    else if (name && /@/.test(value) === false) fail(part.trim(), 'is not a setting of a DMARC record');
    for (const entry of (name === list ? value : part).match(/(?:"[^"]*"|[^\s,"])+/g) ?? []) {
      // The second list may also stand behind a comma.
      const [, other, word] = /^(?:(rua|ruf)=)?([^]*)$/i.exec(entry);
      list = other?.toLowerCase() ?? list;
      if (!word) continue;
      const [, encoded, local, host, limit = ''] = /^(mailto:)?("[^"]+"|[^\s"(),:;<>@[\]\\]+)@([^@!]+)(![\d]+[kmgt]?)?$/i.exec(word) || [];
      if (!local) throw new Error(`"${word}" is not an email address for DMARC reports.`);
      let place;
      try { place = asciiHost(readHostName(host)); } catch { throw new Error(`"${word}" is not an email address for DMARC reports, because "${host}" is not the name of a mail server.`); }
      // In the address of a link, signs with a meaning of their own are written as numbers.
      addresses[list].push(`mailto:${local.replace(encoded ? /[^\w.#$&'*+/=?^`{|}~%-]/gu : /[^\w.#$&'*+/=?^`{|}~-]/gu, char => char === '!' ? '%21' : encodeURIComponent(char))}@${place}${limit.toLowerCase()}`);
    }
    list = 'rua';
  }
  const reports = Object.entries(addresses).filter(([, list]) => list.length).map(([name, list]) => [name, [...new Set(list)].join(',')]);
  return { tags: [['v', 'DMARC1'], ['p', policy], ...others, ...reports].map(([name, value]) => `${name}=${value}`).join('; '), note };
}
tools['mail-auth-records'] = tool('Build SPF, DKIM and DMARC TXT records for a domain.', [field('domain', 'Domain', 'example.local'), text('spfIncludes', 'SPF includes, one per line', 'include:_spf.google.com'), field('dkimSelector', 'DKIM selector', 'mail'), text('dkimKey', 'DKIM public key (optional)', ''), choice('dmarcPolicy', 'DMARC policy', ['none', 'quarantine', 'reject']), field('dmarcMail', 'DMARC reports to', 'dmarc@example.local')], async ({ domain, spfIncludes, dkimSelector, dkimKey, dmarcPolicy, dmarcMail }) => {
  await Promise.all([needQuote(), needReaders()]);
  if (!domain.trim()) throw new Error('Enter the domain, such as example.com.');
  // An SPF record may stand at *.example.com. The other two records belong to the domain itself.
  const [, star = '', base] = /^(\*\.)?([^]*)$/.exec(domain.trim().toLowerCase()), main = asciiHost(readHostName(base)).replace(/\.$/, ''), name = star + main;
  const { record: spf, notes } = spfRecord(spfIncludes);
  const rows = [[name, 'TXT', spf]];
  if (dkimKey.trim() && !star) {
    const selector = dkimSelector.trim().replace(/\._domainkey(?:\.[^]*)?$/i, '');
    if (!selector) throw new Error('Enter the DKIM selector, which your mail server names together with the key.');
    if (!/^[a-z\d](?:[\w-]*[a-z\d])?(?:\.[a-z\d](?:[\w-]*[a-z\d])?)*$/i.test(selector)) throw new Error(`"${selector}" in DKIM selector is not a name. It has letters, digits and -, such as mail or s2026.`);
    rows.push([`${selector}._domainkey.${name}`, 'TXT', dkimTags(dkimKey)]);
  }
  if (!star) {
    const { tags, note } = dmarcTags(dmarcMail, dmarcPolicy);
    if (note) notes.push(note);
    rows.push([`_dmarc.${name}`, 'TXT', tags]);
  // Mail servers look for a DMARC record at the name itself and then at the registered domain, not in between.
  } else notes.unshift(`Only the SPF record can stand at ${name}. For DKIM and DMARC enter ${main.split('.').length > 2 ? 'the domain that you registered, without the names in front of it. Its DMARC record also applies' : `${main}, whose DMARC record also applies`} to the names below it that have none of their own.`);
  const zone = rows.map(([owner, type, data]) => `${owner.replace(/\.?$/, '.')} IN TXT ${zoneText(data)}`).join('\n');
  return { text: zone, table: { headers: ['Name', 'Type', 'Value'], rows }, files: [download('mail-auth.txt', zone + '\n', 'text/plain')], note: notes.join('\n') || undefined };
});
tools['hosts-file-editor'] = tool('Clean a hosts file: sort entries and report conflicting names.', [text('input', 'Hosts file', '192.168.1.20 nas.local\n192.168.1.21 nas.local # duplicate name\n127.0.0.1 localhost\n'), toggle('sort', 'Sort by address', true), toggle('stripComments', 'Strip comments', false)], async ({ input, sort, stripComments }) => {
  await needReaders();
  const entries = [], conflicts = [], notes = [];
  const byName = new Map();
  // The lines that are not entries stay with the entry below them.
  let lead = [];
  lines(input).forEach((raw, index) => {
    const [head, ...rest] = raw.split('#');
    const parts = head.trim().split(/\s+/).filter(Boolean);
    if (parts.length < 2) {
      if (parts.length) notes.push(`Line ${index + 1} has no host name and was left as it is.`);
      if (!stripComments) lead.push(raw.trimEnd()); else if (parts.length) lead.push(head.trim());
      return;
    }
    const [address, ...names] = parts;
    // One name may have an IPv4 and an IPv6 address, and one address on each interface written after %.
    let family = address.includes(':') ? '6' : '4', same = address.toLowerCase();
    try { const read = readAddress(address); family += read.zone || ''; same = read.text; } catch { notes.push(`Line ${index + 1}: ${address} is not an IP address.`); }
    for (const name of names) {
      const key = family + ' ' + name.toLowerCase(), seen = byName.get(key);
      if (seen && seen.same !== same) conflicts.push([name, seen.address + ' vs ' + address]);
      byName.set(key, { same, address });
    }
    const owned = entries.length && lead.length ? ownedAbove(lead) : 0;
    if (owned) entries.at(-1).after = entries.at(-1).after.concat(lead.splice(0, owned));
    entries.push({ address, names: stripComments ? names : [...names, ...(rest.length ? ['# ' + rest.join('#').trim()] : [])], lead, after: [] });
    lead = [];
  });
  let top = [];
  if (sort && entries.length) {
    const cut = headerEnd(entries[0].lead);
    top = entries[0].lead.slice(0, cut);
    entries[0].lead = entries[0].lead.slice(cut);
    entries.sort((a, b) => a.address.localeCompare(b.address, undefined, { numeric: true }));
    if (top.length && !top.at(-1)) while (entries[0].lead[0] === '') entries[0].lead.shift();
  }
  const all = [...top, ...entries.flatMap(entry => [...entry.lead, entry.address + ' ' + entry.names.join(' '), ...entry.after]), ...lead];
  while (all.length && !all[0] && sort) all.shift();
  while (all.length && !all.at(-1)) all.pop();
  const output = all.join('\n') + '\n';
  return { stats: { Entries: entries.length, Conflicts: conflicts.length }, table: conflicts.length ? { headers: ['Name', 'Conflict'], rows: conflicts } : undefined, text: output, files: [download('hosts', output, 'text/plain')], note: notes.join('\n') || undefined };
});

tools['ssh-config-resolver'] = tool('Resolve the effective SSH options for a host from an ssh_config text.', [text('input', 'ssh_config', sampleSshConfig), field('host', 'Host to resolve', 'dev')], async ({ input, host }) => {
  await needSsh();
  const target = host.trim();
  if (!target) throw new Error('Enter the host name to resolve.');
  const { rows, notes } = resolveSshConfig(input, target);
  return { stats: { Options: rows.length }, ...(rows.length ? { table: { headers: ['Option', 'Value'], rows } } : { text: `No option applies to "${target}". Add a Host block for it, or a Host * block.` }), note: notes.join('\n') || undefined };
});
tools['ssh-host-generator'] = tool('Generate an ssh_config host block.', [field('alias', 'Alias', 'nas'), field('hostname', 'HostName', '192.168.1.30'), field('user', 'User', 'ada'), number('port', 'Port', 22, { min: 1, max: 65535 }), field('identity', 'IdentityFile (optional)', '~/.ssh/id_ed25519')], async ({ alias, hostname, user, port, identity }) => {
  await needQuote();
  if (!alias.trim() || !hostname.trim()) throw new Error('Enter an alias and a HostName.');
  // Quotes that were typed around a value, or \ before its spaces, are ssh_config syntax and not part of it.
  const value = input => sshQuote(/^["']|\\ /.test(input.trim()) ? sshUnquote(input.trim()) : input.trim());
  // Words in Alias stay unquoted: ssh reads them as several names for the same host.
  const out = `Host ${alias.trim()}\n  HostName ${value(hostname)}\n${user.trim() ? '  User ' + value(user) + '\n' : ''}${Number(port) !== 22 ? '  Port ' + port + '\n' : ''}${identity?.trim() ? '  IdentityFile ' + value(identity) + '\n' : ''}`;
  return { text: out, files: [download('ssh_config.snippet', out, 'text/plain')] };
});
tools['authorized-keys-linter'] = tool('Inspect the SSH authorized_keys file: fingerprints, key types and problems.', [text('input', 'authorized_keys', 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkvzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl demo@example\nssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQClX+2Zz1pL/awvEI0j8x9X0/HOLWZrqHNh7VzApCkByfnVByPcVyDTWR0pKERUOwz6pLDNOylu/1ZF4KyP1vFQAsYL6GStYY4Ujd5hOzpC/mSNkmvN6JI4ZzD+TEsPOUrEyYcMKmsL1nfA0zqKkYqWLhK9agWCjqK0nhIDWLcbRsehZkmhDRu24KOcoOKs7CKx61WqECrb/FUvqgKCpT4bIAWMo8WzZCfSDobWEEuFxEy1RnZPaXgUfeEj5J4edQ74CkqZ0PFZA5cQ7Dpk+KUJ/eDvRoAJODdZGzdyYqb/1PfMTqJ+88XNdTPe1+BVQHK/wGivqaedxdSWiJqhE1V5 example\n')], async ({ input }) => {
  await needSsh();
  const { sha256 } = await import('@noble/hashes/sha2.js');
  const rows = [];
  for (const raw of lines(input)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const { type, data, blob, problems } = readAuthorizedKey(line);
    const fingerprint = blob ? 'SHA256:' + toBase64(sha256(blob)).replace(/(?<!=)=+$/, '') : '—';
    rows.push([type || '—', data ? data.slice(0, 18) + '…' : '—', fingerprint, problems.join(' ') || 'None']);
  }
  if (!rows.length) throw new Error('No authorized_keys lines were found.');
  return { stats: { Keys: rows.length }, table: { headers: ['Type', 'Key data', 'Fingerprint', 'Issues'], rows } };
});
// A host as ssh writes it into known_hosts: with brackets and port when the port is not 22.
function knownHost(input) {
  const text = input.trim().toLowerCase();
  if (!text) throw new Error('Enter a host name or address.');
  const [, name, port = '22'] = /^\[([^\]]*)\](?::(.*))?$/.exec(text) || /^([^:]*):([^:]*)$/.exec(text) || [, text];
  if (name.includes(':')) readIPv6(name); else readHostName(name);
  return readPort(port) === 22 ? name : `[${name}]:${readPort(port)}`;
}
tools['known-hosts-hasher'] = tool('Hash a hostname for known_hosts, or verify a host against a hashed entry.', [choice('mode', 'Mode', ['Hash host', 'Verify host']), field('host', 'Hostname or IP', '192.168.1.20'), text('entry', 'Hashed known_hosts entry (verify mode)', '')], async ({ mode, host, entry }) => {
  await needReaders();
  const target = knownHost(host);
  if (mode === 'Hash host') {
    const salt = crypto.getRandomValues(new Uint8Array(20));
    const digest = await hmac('SHA-1', salt, target);
    return { text: `|1|${toBase64(salt)}|${toBase64(digest)}`, note: 'The salt is random per entry. The same host hashed twice produces different lines, by design.', ...(target === host.trim().toLowerCase() ? {} : { notes: [`Hashed as ${target}, which is how ssh writes this host.`] }) };
  }
  // The lines of a known_hosts file. A marker such as @cert-authority may stand in front.
  const entries = lines(entry).map((line, index) => ({ at: index + 1, name: line.trim().replace(/^@\S+\s+/, '').split(/\s+/)[0] })).filter(({ name }) => name && name[0] !== '#');
  const hashed = entries.filter(({ name }) => name.startsWith('|1|')), plain = entries.filter(line => !hashed.includes(line));
  if (!hashed.length) throw new Error('Paste a hashed entry that starts with |1|.');
  const found = [];
  for (const { at, name } of hashed) {
    // The salt and the hash have 20 bytes each.
    const [, salt, expected] = /^\|1\|([\w+/]{27}=)\|([\w+/]{27}=)$/.exec(name) || [];
    if (!salt) throw new Error(`The hashed entry on line ${at} is not complete. It has to look like |1|salt|hash.`);
    if (toBase64(await hmac('SHA-1', fromBase64(salt), target)) === expected) found.push(at);
  }
  const some = hashed.length > 1, text = !found.length ? `This host does not match ${some ? `any of the ${hashed.length} hashed entries` : 'the hashed entry'}.` : `This host matches the hashed entry${some ? ` on line ${found.join(', ')}` : ''}.`;
  return { stats: { Host: target, Match: found.length ? 'Yes' : 'No' }, text, note: plain.length ? `Not compared, because the host is not hashed there: line ${plain.map(({ at }) => at).join(', ')}.` : undefined };
});

tools['cidr-overlap-analyzer'] = tool('Check IPv4 CIDR ranges for overlaps and coverage.', [text('input', 'CIDR ranges, one per line', '192.168.1.0/24\n192.168.1.128/25\n10.0.0.0/8\n192.168.2.0/24')], async ({ input }) => {
  await needReaders();
  const ranges = [];
  for (const raw of lines(input)) {
    const label = raw.trim();
    if (!label) continue;
    const { start, end } = readCidr(label, { version: 4 });
    ranges.push({ label, start, end });
  }
  if (!ranges.length) throw new Error('Enter at least one CIDR range.');
  const overlaps = [];
  for (let i = 0; i < ranges.length; i++) for (let j = i + 1; j < ranges.length; j++) {
    const start = ranges[i].start > ranges[j].start ? ranges[i].start : ranges[j].start;
    const end = ranges[i].end < ranges[j].end ? ranges[i].end : ranges[j].end;
    if (start <= end) overlaps.push([ranges[i].label, ranges[j].label, 'Overlap of ' + (end - start + 1n).toString() + ' addresses']);
  }
  const merged = [...ranges].sort((a, b) => a.start < b.start ? -1 : 1);
  let covered = 0n, current = null;
  for (const range of merged) {
    if (!current || range.start > current.end + 1n) { if (current) covered += current.end - current.start + 1n; current = { ...range }; }
    else if (range.end > current.end) current.end = range.end;
  }
  if (current) covered += current.end - current.start + 1n;
  return { stats: { Ranges: ranges.length, Overlaps: overlaps.length, 'Covered addresses': covered.toString() }, table: overlaps.length ? { headers: ['First range', 'Second range', 'Overlap'], rows: overlaps } : undefined, ...(overlaps.length ? {} : { text: 'No overlaps found.' }) };
});
function normalizeMac(value) {
  // Only separators are taken out, so that a mistyped letter is not dropped without a word.
  const digits = value.replace(/[\s:.-]/g, '');
  if (!/^[0-9A-Fa-f]{12}$/.test(digits)) throw new Error('Enter a 12-hex-digit MAC address. Separators such as : or - are accepted.');
  return digits.toUpperCase().match(/../g);
}
tools['mac-address-generator'] = tool('Generate local-administered MAC addresses with derived link-local IPv6 addresses.', [number('count', 'Quantity', 5, { min: 1, max: 1000 })], async ({ count }) => {
  await needReaders();
  const rows = [];
  for (let i = 0; i < count; i++) {
    const bytes = Array.from(crypto.getRandomValues(new Uint8Array(6)));
    bytes[0] = (bytes[0] | 0x02) & 0xfe;
    const mac = bytes.map(byte => byte.toString(16).padStart(2, '0').toUpperCase()).join(':');
    // Modified EUI-64: the universal/local bit is inverted and ff:fe goes between the two halves of the MAC.
    const ipv6 = formatIPv6([0xfe80, 0, 0, 0, (bytes[0] ^ 0x02) << 8 | bytes[1], bytes[2] << 8 | 0xff, 0xfe00 | bytes[3], bytes[4] << 8 | bytes[5]]);
    rows.push([mac, ipv6]);
  }
  return { table: { headers: ['MAC address', 'Link-local IPv6'], rows }, text: rows.map(([mac]) => mac).join('\n') };
});
tools['wake-on-lan-builder'] = tool('Build a Wake-on-LAN magic packet for a MAC address.', [field('mac', 'MAC address', '00:11:22:33:44:55')], ({ mac }) => {
  const bytes = normalizeMac(mac);
  const packet = new Uint8Array(102);
  packet.fill(0xff, 0, 6);
  for (let i = 0; i < 16; i++) bytes.forEach((byte, j) => { packet[6 + i * 6 + j] = parseInt(byte, 16); });
  const hex = [...packet].map(byte => byte.toString(16).padStart(2, '0')).join(' ');
  return { stats: { MAC: bytes.join(':'), 'Packet bytes': packet.length }, text: hex, files: [download('wake-packet.bin', packet)], note: 'Browsers cannot send the packet. Download it for a LAN helper, or use your router Wake-on-LAN page.' };
});

// A Prometheus duration such as 15s, 1m or 1h30m.
const promUnits = /^(?=\d)(?:\d+y)?(?:\d+w)?(?:\d+d)?(?:\d+h)?(?:\d+m)?(?:\d+s)?(?:\d+ms)?$/;
function promDuration(value, what) {
  const text = value.trim() || '15s';
  if (!promUnits.test(text) || !/[1-9]/.test(text)) throw new Error(`The ${what} "${text}" is not a Prometheus duration. Write it such as 15s, 1m or 1h30m.`);
  return text;
}
// Job names with their targets from lines such as "node: host:9100, host2:9100". Lines of one job are joined,
// because Prometheus does not load a file with the same job name twice.
function scrapeJobs(source) {
  const jobs = new Map();
  lines(source).forEach((raw, index) => {
    // " #..." before the first colon starts a comment. In "node #2: h1:9100" the # is part of the job name.
    const line = raw.trim().replace(/^([^:]*?)\s#(?![^\s:#]+:(?!\/\/))[^]*$/, '$1');
    if (!line || line.startsWith('#')) return;
    const colon = line.indexOf(':');
    const name = colon < 0 ? line : line.slice(0, colon).trim(), rest = colon < 0 ? '' : line.slice(colon + 1).trim();
    const fail = why => new Error(`Line ${index + 1}: ${why}`);
    const list = rest.replace(/(?:^|\s)#(?<!(?:^|\s)#.*?(?=.)\s#).*$/, '');
    // A slash comes from a pasted URL. Without a job name, "http" was read as the name and "//host" is left here.
    if (list.includes('/')) throw fail('write each target as host:port, without http:// and without a path. Start the line with the job name.');
    if (!name || name.startsWith('[') || /^\d+(?=[\s,;]|$)/.test(list)) throw fail('start the line with the job name, such as node: 192.168.1.20:9100.');
    const targets = jobs.get(name) ?? jobs.set(name, new Set()).get(name);
    for (const target of list.split(/[\s,;]+/).filter(Boolean)) {
      if (/^\d+$/.test(target)) throw fail(`"${target}" is a number alone. Write a port after its host with a colon, such as 192.168.1.20:9100.`);
      let read;
      try { read = readHostPort(target, null); } catch (error) { throw fail(error.message); }
      targets.add(read.port !== null ? formatHostPort(read.host, read.port) : read.host.includes(':') ? `[${read.host}]` : read.host);
    }
  });
  return [...jobs].map(([name, targets]) => ({ name, targets: targets.size ? [...targets] : ['localhost:9100'] }));
}
tools['prometheus-config-generator'] = tool('Generate a Prometheus scrape config from job and target lines.', [text('jobs', 'Jobs as name: target1,target2 per line', 'node: 192.168.1.20:9100\ncadvisor: 192.168.1.20:8080\n'), field('interval', 'Scrape interval', '15s'), field('evaluation', 'Evaluation interval', '15s')], async ({ jobs, interval, evaluation }) => {
  await Promise.all([needQuote(), needReaders()]);
  const parsed = scrapeJobs(jobs);
  if (!parsed.length) throw new Error('Enter at least one job line.');
  const out = `global:\n  scrape_interval: ${promDuration(interval, 'scrape interval')}\n  evaluation_interval: ${promDuration(evaluation, 'evaluation interval')}\n\nscrape_configs:\n` + parsed.map(job => `  - job_name: ${yamlString(job.name)}\n    static_configs:\n      - targets: [${job.targets.map(yamlString).join(', ')}]`).join('\n') + '\n';
  return { text: out, files: [download('prometheus.yml', out, 'text/yaml')] };
});
// YAML reads "expr: 0" as a number, so only a value that is absent or empty counts as missing.
const blank = value => (value ?? '') === '';
// The fields that Prometheus knows. It does not load a file with any other.
const ruleFileFields = ['groups'], groupFields = ['name', 'interval', 'query_offset', 'limit', 'labels', 'rules'], ruleFields = ['record', 'alert', 'expr', 'for', 'keep_firing_for', 'labels', 'annotations'];
const isMapping = value => isNested(value) && !Array.isArray(value);
function fieldIssues(value, known, durations = []) {
  if (!isMapping(value)) return [];
  const unknown = Object.keys(value).filter(key => !known.includes(key)).map(key => `Prometheus does not know the field "${key}" here and does not load a file with it.`);
  // A field without a value counts as left out. 0 is the one duration that needs no unit.
  const wrong = durations.filter(key => (value[key] ?? null) !== null && !(!isNested(value[key]) && (promUnits.test(valueText(value[key])) || valueText(value[key]) === '0')));
  return [...unknown, ...wrong.map(key => `${isNested(value[key]) ? 'The value' : `"${valueText(value[key])}"`} of the field "${key}" is not a Prometheus duration. Write it such as 30s, 5m or 1h30m.`)];
}
// The name and labels of a rule, in any order of the labels.
const ruleKey = (kind, name, labels) => JSON.stringify([kind, name, ...isMapping(labels) ? Object.entries(labels).map(([key, value]) => [key, valueText(value)]).sort(([one], [other]) => one < other ? -1 : 1) : []]);
tools['alertmanager-rules-validator'] = tool('Validate Prometheus alert rules: fields, durations and rules that stand twice.', [text('input', 'Alert rules YAML', 'groups:\n  - name: example\n    rules:\n      - alert: InstanceDown\n        expr: up == 0\n        labels:\n          severity: critical\n')], async ({ input }) => {
  let doc;
  try { doc = await parseYAML(input, { merge: true }); } catch (error) { throw new Error('YAML could not be parsed: ' + error.message); }
  const issues = [], rows = [];
  const seen = new Set(), groups = new Set();
  let records = 0;
  for (const problem of fieldIssues(doc, ruleFileFields)) issues.push(['File', problem]);
  for (const group of [].concat(doc?.groups ?? [])) {
    const where = blank(group?.name) ? 'unnamed group' : valueText(group.name);
    if (blank(group?.name)) issues.push([where, 'Group without a name.']);
    else if (groups.has(group.name)) issues.push([where, 'Group name is used more than once.']);
    groups.add(group?.name);
    for (const problem of fieldIssues(group, groupFields, ['interval', 'query_offset'])) issues.push([where, problem]);
    for (const rule of [].concat(group?.rules ?? [])) {
      // A rule is either a recording rule or an alerting rule.
      const rulePlace = !blank(rule?.alert) ? valueText(rule.alert) : !blank(rule?.record) ? valueText(rule.record) : where;
      for (const problem of fieldIssues(rule, ruleFields, ['for', 'keep_firing_for'])) issues.push([rulePlace, problem]);
      if (blank(rule?.alert) && blank(rule?.record)) { issues.push([where, 'Rule without an alert or record name.']); continue; }
      const name = rulePlace, key = ruleKey(blank(rule.alert) ? 'record' : 'alert', name, rule.labels);
      if (seen.has(key)) issues.push([name, 'An earlier rule has the same name and the same labels.']);
      seen.add(key);
      // {job="api"} without quotes is a mapping in YAML.
      if (isNested(rule.expr)) issues.push([name, 'expr is not text. An expression that starts with { or [ needs quotes around it.']);
      if (!blank(rule.alert) && !blank(rule.record)) issues.push([name, 'Has both alert and record. Keep one of them.']);
      if (blank(rule.alert)) {
        records++;
        if (blank(rule.expr)) issues.push([name, 'Missing expr.']);
        for (const key of ['for', 'keep_firing_for', 'annotations']) if (!blank(rule[key])) issues.push([name, `A recording rule cannot have the field "${key}".`]);
        continue;
      }
      if (blank(rule.expr)) issues.push([name, 'Missing expr.']);
      if (blank(rule.labels?.severity)) issues.push([name, 'Missing severity label.']);
      rows.push([name, blank(rule.labels?.severity) ? '—' : valueText(rule.labels.severity), blank(rule.expr) ? '—' : valueText(rule.expr)]);
    }
  }
  if (!rows.length && !records && !issues.length) throw new Error('No rules were found in the groups list.');
  return { stats: { Alerts: rows.length, ...(records ? { 'Recording rules': records } : {}), Issues: issues.length }, ...(rows.length ? { table: { headers: ['Alert', 'Severity', 'Expression'], rows } } : {}), text: issues.length ? 'Issues:\n' + issues.map(([where, message]) => `- ${where}: ${message}`).join('\n') : 'No issues found by these checks.', files: [download('alert_rules.yml', input, 'text/yaml')] };
});
// The five fields of a schedule, as GitHub reads them.
function workflowCron(input) {
  const parts = input.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error('Enter five cron fields: minute, hour, day of the month, month and weekday. GitHub does not take shortcuts such as @daily.');
  parts.forEach((part, index) => readCronField(part, cronFields[index]));
  if (/(?:^|[,-])7(?![\d])/.test(parts[4].replace(/\/\d+/g, ''))) throw new Error('GitHub counts weekdays from 0 (Sunday) to 6 (Saturday). Write 0 or SUN instead of 7.');
  return parts.join(' ');
}
// Version 1.1.0 called the commands field "run", the id of the form's button, which left the box out of the
// workflow. It stored the field empty, or as typed from the recipe editor, and upgrade reads both.
tools['github-actions-generator'] = tool('Generate a GitHub Actions workflow for push, pull request, schedule, or manual runs.', [field('name', 'Workflow name', 'CI'), choice('trigger', 'Trigger', ['push', 'pull_request', 'schedule', 'workflow_dispatch']), field('cron', 'Schedule cron', '0 6 * * 1'), choice('setup', 'Setup', ['Node 22', 'Python 3.12', 'Go 1.22', 'None']), text('commands', 'Run commands, one per line', 'npm ci\nnpm test')], async ({ name, trigger, cron, setup, commands }) => {
  await Promise.all([needQuote(), needReaders()]);
  const triggerBlock = trigger === 'schedule' ? `on:\n  schedule:\n    - cron: ${yamlString(workflowCron(cron))}` : trigger === 'workflow_dispatch' ? 'on:\n  workflow_dispatch:' : `on:\n  ${trigger}:`;
  const script = lines(commands);
  while (script.length && !script[0].trim()) script.shift();
  while (script.length && !script.at(-1).trim()) script.pop();
  if (!script.length) throw new Error('Enter at least one command to run.');
  // setup-node fails when it is told to cache npm and there is no lock file. npm ci needs one as well.
  const cache = script.some(line => /\bnpm\s+ci\b/.test(line)) ? '          cache: npm\n' : '';
  const setupSteps = {
    'Node 22': '      - uses: actions/setup-node@v4\n        with:\n          node-version: 22\n' + cache,
    'Python 3.12': '      - uses: actions/setup-python@v5\n        with:\n          python-version: "3.12"\n',
    'Go 1.22': '      - uses: actions/setup-go@v5\n        with:\n          go-version: "1.22"\n',
    None: '',
  }[setup];
  // The block is indented by two more than "run:". YAML needs that number when the first line is indented itself.
  const runBlock = `run: |${/^[ \t]/.test(script[0]) ? '2' : ''}\n` + script.map(line => line.trim() ? '          ' + line : '').join('\n');
  const out = `name: ${yamlQuote(unquoted(name.trim()) || 'CI')}\n${triggerBlock}\npermissions:\n  contents: read\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n${setupSteps}      - name: Run\n        ${runBlock}\n`;
  return { text: out, files: [download('workflow.yml', out, 'text/yaml')], note: 'Action tags such as @v4 move over time. Pin full commit SHAs for reproducible builds.' };
}, { upgrade: ({ run, ...values }) => run?.trim() ? { commands: run, ...values } : values });
// An action or reusable workflow of another repository is pinned by a commit, a container image by its digest.
const pinned = uses => uses.startsWith('./') || (uses.startsWith('docker://') ? /@sha256:[0-9a-f]{64}$/i : /@[0-9a-f]{40}$/i).test(uses);
tools['github-actions-linter'] = tool('Lint a GitHub Actions workflow for unpinned actions and risky triggers.', [text('input', 'Workflow YAML', 'name: CI\non: [push]\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm test\n')], async ({ input }) => {
  await needDockerfile();
  let doc;
  try { doc = await parseYAML(input, { merge: true }); } catch (error) { throw new Error('YAML could not be parsed: ' + error.message); }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('Paste a workflow file, with "on" and "jobs" at the top level.');
  const issues = [];
  if (!doc.permissions) issues.push(['Workflow', 'No top-level permissions. Add "permissions: contents: read" and grant more only where needed.']);
  // on: takes one event, a list of events or a map of events.
  const triggers = typeof doc.on === 'string' || Array.isArray(doc.on) ? [].concat(doc.on) : Object.keys(doc.on ?? {});
  if (triggers.includes('pull_request_target')) issues.push(['Workflow', 'pull_request_target runs with secrets in the base context. Never check out untrusted PR code under it.']);
  for (const job of Object.values(doc.jobs || {})) {
    const files = new Set();
    // A job can call a reusable workflow in place of steps.
    for (const step of [job, ...[].concat(job?.steps ?? [])]) {
      const uses = step?.uses;
      if (typeof uses === 'string' && !pinned(uses)) issues.push([uses, uses.startsWith('docker://') ? 'Image is not pinned to a digest. Write @sha256: and the digest at its end.' : 'Action is not pinned to a full commit SHA.']);
      const folder = step?.['working-directory'] ?? job?.defaults?.run?.['working-directory'] ?? doc.defaults?.run?.['working-directory'];
      const how = typeof step?.run === 'string' && runsDownload(step.run, files, typeof folder === 'string' ? folder : '');
      if (how) issues.push(['Run step', how === 'piped' ? 'A remote script is piped into a shell or interpreter.' : 'A downloaded script or program is run without a check.']);
    }
  }
  return { stats: { Jobs: Object.keys(doc.jobs || {}).length, Issues: issues.length }, ...(issues.length ? { table: { headers: ['Where', 'Issue'], rows: issues } } : { text: 'No issues found by these checks.' }) };
});
tools['ansible-inventory-builder'] = tool('Build Ansible inventories in INI and YAML from group lines.', [text('input', 'Groups as group: host1,host2 per line', 'web: web1.local,web2.local\ndb: db1.local\n'), field('sshUser', 'Remote user (optional)', ''), field('sshKey', 'Private key path (optional)', '')], async ({ input, sshUser, sshKey }) => {
  await needQuote();
  const user = unquoted(sshUser.trim()), key = unquoted(sshKey.trim());
  // Lines of one group are joined, because a YAML file cannot name a group twice.
  const found = new Map(), skipped = [], notes = [];
  lines(input).forEach((raw, index) => {
    const line = raw.replace(/(?:^|\s)#(?<!(?:^|\s)#.*?(?=.)\s#).*$/, '').trim();
    if (!line) return;
    const match = line.match(/^([^:#]+):\s*(.*)$/);
    if (!match) return void skipped.push({ input: `line ${index + 1}: ${line}`, reason: 'no group name followed by a colon' });
    // Ansible does not open an INI file with a space or ] in the name of a group.
    const typedName = match[1].trim().replace(/^\[([^\]]*)\]$/, '$1').trim(), name = typedName.replace(/[\s\[\]]+/g, '_');
    if (!name) return void skipped.push({ input: `line ${index + 1}: ${line}`, reason: 'no group name followed by a colon' });
    if (name !== typedName) notes.push(`Line ${index + 1}: the group "${typedName}" is written as ${name}, because Ansible takes no spaces or brackets in the name of a group.`);
    const hosts = found.get(name) ?? found.set(name, new Set()).get(name);
    for (const host of match[2].split(/[,\s]+/).filter(Boolean)) hosts.add(host);
  });
  const groups = [...found].map(([name, hosts]) => ({ name, hosts: [...hosts] }));
  if (!groups.length) throw new Error('Enter lines in the form "group: host1,host2".');
  const ini = groups.map(group => `[${group.name}]\n` + group.hosts.map(host => host + (user ? ' ansible_user=' + shellQuote(user) : '') + (key ? ' ansible_ssh_private_key_file=' + shellQuote(key) : '')).join('\n')).join('\n\n') + '\n';
  const yamlText = groups.map(group => `${yamlQuote(group.name)}:\n  hosts:\n` + group.hosts.map(host => `    ${yamlQuote(host)}:`).join('\n') + ((user || key) ? `\n  vars:\n${user ? '    ansible_user: ' + yamlQuote(user) : ''}${key ? (user ? '\n' : '') + '    ansible_ssh_private_key_file: ' + yamlQuote(key) : ''}` : '')).join('\n') + '\n';
  return { stats: { Groups: groups.length, Hosts: groups.reduce((sum, group) => sum + group.hosts.length, 0) }, ...(skipped.length ? { skipped } : {}), ...(notes.length ? { notes } : {}), text: ini, files: [download('inventory.ini', ini, 'text/plain'), download('inventory.yml', yamlText, 'text/yaml')] };
});
// The local address of a socket, with a word on who can reach it. ss writes [::]%eth0, netstat :::22. For macOS and BSD,
// where * stands for both kinds of addresses, `family` is the 4, 6 or 46 behind the protocol.
function socketHost(address, family = '') {
  const host = address.replace(/[[\]]/g, ''), plain = host.split('%')[0];
  const who = host === '0.0.0.0' ? 'all IPv4' : host === '::' ? 'all IPv6' : host === '*' ? { 4: 'all IPv4', 6: 'all IPv6' }[family] ?? 'all' : /^(?:::ffff:)?127\.|^::1$/.test(plain) ? 'this machine' : '';
  return who ? `${host} (${who})` : host;
}
const nmapPort = /^(\d+\/(?:tcp|udp|sctp))\s+(\S+)\s+(\S+)/;
// ss -tulnp starts each line with a Netid column, ss -tlnp with the state. Without -n both ss and netstat write
// a service name for the port, such as 9pfs or EtherNet-IP-1 (2222).
const ssSocket = /^(?:(tcp|udp|sctp|dccp|mptcp)\s+)?(LISTEN|UNCONN|ESTAB|SYN-SENT|SYN-RECV|FIN-WAIT-[12]|TIME-WAIT|CLOSE-WAIT|LAST-ACK|CLOSING|NEW-SYN-RECV|BOUND-INACTIVE|UNKNOWN)\s+\d+\s+\d+\s+(\S+):([A-Za-z0-9][^\s:]*)(?=\s|$)/;
// netstat on Linux has Recv-Q and Send-Q columns, netstat on Windows has none. UDP sockets have no state.
const netstatSocket = /^(tcp|udp)(?:4|6|46)?\s+(\d+\s+\d+\s+)?(\S+):([A-Za-z0-9][^\s:]*)\s+\S+:\S+(?:\s+(.*))?$/i;
// macOS and the BSD systems write a dot in front of the port, as in 127.0.0.1.8080, ::1.631 and *.22.
const bsdSocket = /^(tcp|udp)(4|6|46)?\s+\d+\s+\d+\s+(\S+)\.([A-Za-z0-9][^\s.:]*)\s+\S+\.(?:\*|[A-Za-z0-9][^\s.:]*)(?:\s+(.*))?$/i;
// With -o, Linux ends the line with the timer of the socket, such as "off (0.00/0/0)".
const netstatTimer = /(?:^|(?<!\s)\s+)(?:off|on|keepalive|timewait|probe|unkn-\d+) \([\d./-]+\)$/;
function netstatDetails(rest, linux) {
  const state = /^\p{Lu}[\p{Lu}\d_-]*(?=\s|$)/u.exec(rest)?.[0];
  const line = rest.replace(netstatTimer, '');
  // Linux writes a process as "812/sshd", and other numbers there are the user and inode of -e. Windows -o ends with the process number.
  const program = /(?:^|\s)\d+\/(?<!(?:^|\s)\d+\/.+?(?=.)\s\d+\/)(.+)$/.exec(line)?.[1], number = !linux && /(?:^|\s)(\d+)$/.exec(line)?.[1];
  return [state || '—', program?.trim() || (number ? 'PID ' + number : '—')];
}
tools['network-scan-parser'] = tool('Parse pasted nmap, ss, or netstat output into a host and port table.', [choice('format', 'Format', ['Auto', 'nmap', 'ss', 'netstat']), text('input', 'Command output', 'Nmap scan report for 192.168.1.20\nHost is up (0.001s latency).\nPORT    STATE SERVICE\n22/tcp  open  ssh\n80/tcp  open  http\n443/tcp open  https\n')], ({ format, input }) => {
  const rows = [];
  let host = '';
  const all = lines(input).map(line => line.trim());
  const detected = format !== 'Auto' ? format : all.some(line => line.startsWith('Nmap scan report') || nmapPort.test(line)) ? 'nmap' : all.some(line => ssSocket.test(line)) ? 'ss' : 'netstat';
  for (const line of all) {
    const report = line.match(/^Nmap scan report for (.+)/);
    if (report) { host = report[1]; continue; }
    if (detected === 'nmap') {
      const match = nmapPort.exec(line);
      if (match) rows.push([host || '—', match[1], match[2], match[3]]);
    } else if (detected === 'ss') {
      const match = ssSocket.exec(line);
      if (!match) continue;
      const [, protocol, state, address, port] = match;
      rows.push([socketHost(address), protocol ? `${port}/${protocol}` : port, state, /users:\(\("([^"]+)"/.exec(line)?.[1] || '—']);
    } else {
      const bsd = bsdSocket.exec(line);
      if (bsd) {
        rows.push([socketHost(bsd[3], bsd[2]), `${bsd[4]}/${bsd[1].toLowerCase()}`, ...netstatDetails(bsd[5] ?? '', true)]);
        continue;
      }
      const match = netstatSocket.exec(line);
      if (!match) continue;
      const [, protocol, queues, address, port, rest = ''] = match;
      rows.push([socketHost(address), `${port}/${protocol.toLowerCase()}`, ...netstatDetails(rest, Boolean(queues))]);
    }
  }
  if (!rows.length) throw new Error('No ports were found. Paste the output of nmap, ss -tulnp or netstat -tulnp, and check the format.');
  return { stats: { Ports: rows.length, Format: detected }, table: { headers: ['Host', 'Port', 'State', 'Service'], rows } };
});
// Two decimals for the small batteries of phones and sensors.
const wattHours = value => value < 100 ? Math.round(value * 100) / 100 : Math.round(value);
for (const [id, kind] of [['battery-runtime-calculator', 'Battery'], ['ups-runtime-calculator', 'UPS']]) {
  tools[id] = tool(kind === 'UPS' ? 'Estimate UPS runtime from load and battery capacity.' : 'Estimate battery runtime and required capacity from a load.', [choice('kind', 'Sizing mode', ['Runtime from capacity', 'Capacity needed for hours'], kind === 'Battery' ? 'Runtime from capacity' : 'Capacity needed for hours'), number('load', 'Load (watts)', 120, { min: 0.001, max: 100000, step: 'any' }), number('capacity', kind === 'UPS' ? 'Battery capacity (watt-hours)' : 'Battery capacity (watt-hours)', 500, { min: 0.001, max: 10000000, step: 'any' }), number('hours', 'Target hours', 4, { min: 0.1, max: 10000, step: 'any' }), choice('efficiency', 'Inverter efficiency', ['90%', '85%', '75%'])], ({ kind: mode, load, capacity, hours, efficiency }) => {
    const factor = Number(String(efficiency).replace(/%$/, '')) / 100;
    if (mode === 'Runtime from capacity') {
      const runtime = precision((capacity * factor) / load);
      return { stats: { 'Runtime (hours)': runtime, 'Runtime (pretty)': runtime >= 1 ? runtime.toFixed(1) + ' h' : Math.round(runtime * 60) + ' min', 'Effective capacity (Wh)': wattHours(capacity * factor) } };
    }
    const needed = (load * hours) / factor;
    return { stats: { 'Capacity needed (Wh)': wattHours(needed), 'Capacity needed (Ah at 12 V)': precision(needed / 12), 'Capacity needed (Ah at 24 V)': precision(needed / 24), 'Capacity needed (Ah at 48 V)': precision(needed / 48) } };
  });
}
tools['raid-calculator'] = tool('Compute usable capacity and fault tolerance for common RAID levels.', [choice('level', 'RAID level', ['0', '1', '5', '6', '10']), number('drives', 'Total drives in array (excluding hot spares)', 4, { min: 2, max: 64 }), number('size', 'Drive size (TB)', 4, { min: 0.1, max: 1000, step: 'any' }), number('spares', 'Hot spares', 0, { min: 0, max: 8 })], ({ level, drives, size, spares }) => {
  const least = { 0: 2, 1: 2, 5: 3, 6: 4, 10: 4 }[level];
  if (!Number.isInteger(drives)) throw new Error('Enter a whole number of drives.');
  if (drives < least || level === '10' && drives % 2) throw new Error(`RAID ${level} needs ${level === '10' ? `an even number of drives, at least ${least}` : `at least ${least} drives`}.`);
  const usableDrives = { 0: drives, 1: 1, 5: drives - 1, 6: drives - 2, 10: drives / 2 }[level];
  const usable = usableDrives * size;
  // The number of failures that the array survives whichever drives fail.
  const tolerance = { 0: 0, 1: drives - 1, 5: 1, 6: 2, 10: 1 }[level];
  // RAID 10 survives more when no two failed drives are partners.
  const best = level === '10' ? { 'Best case': `${drives / 2}, one in each mirror pair` } : {};
  return { stats: { 'Usable capacity (TB)': precision(usable), 'Usable capacity (TiB)': precision(usable * 1e12 / 1099511627776), 'Drive failures tolerated': tolerance, ...best, 'Capacity efficiency': Math.round(usable / (drives * size) * 100) + '%', 'Total drives incl. spares': drives + spares }, ...(level === '10' ? { note: 'Only 1 drive failure is certain to be survived. A second one in the same mirror pair loses the array.' } : {}) };
});
tools['common-ports-reference'] = tool('Look up common service ports on a LAN.', [field('query', 'Search port or service', 'ssh')], async ({ query }) => {
  const { commonPorts, findPorts } = await import('../shared/ports.js'), rows = findPorts(query).map(entry => entry.slice(0, 3));
  return { stats: { Matches: rows.length }, table: { headers: ['Port', 'Protocol', 'Service'], rows }, ...(rows.length ? {} : { text: `No match for "${query.trim()}" among the ${commonPorts.length} common ports of this list. Try a port number or another name of the service.` }) };
});
// Addresses separated by commas or line breaks, each with an optional prefix length, as one WireGuard list.
function addressList(value, what) {
  const entries = value.replace(/(?:(?<![^\S\n])[^\S\n]+)?\/[^\S\n]*/g, '/').split(/[\s,]+/).filter(Boolean);
  for (const entry of entries) {
    try { if (entry.includes('/')) readCidr(entry); else readAddress(entry); }
    catch (error) { throw new Error(`${what}: ${error.message}`); }
  }
  return entries.join(', ');
}
tools['wireguard-generator'] = tool('Generate a WireGuard server and peer config with fresh Curve25519 keys.', [field('endpoint', 'Server endpoint (host:port)', 'vpn.example.local:51820'), field('peerName', 'Peer name', 'laptop'), text('peerAllowed', 'Peer AllowedIPs', '0.0.0.0/0, ::/0'), field('dns', 'Peer DNS (optional)', '1.1.1.1'), field('peerSubnet', 'Peer address', '10.8.0.2/32'), field('serverAddress', 'Server address in the tunnel (optional)', '')], async ({ endpoint, peerName, peerAllowed, dns, peerSubnet, serverAddress }) => {
  await needReaders();
  if (!endpoint.trim()) throw new Error('Enter the server endpoint, such as vpn.example.com:51820.');
  // Without a port, WireGuard's usual port 51820 is used on both sides.
  const { host, port } = readHostPort(endpoint, 51820);
  const address = addressList(peerSubnet, 'Peer address');
  if (!address) throw new Error('Enter the peer address, such as 10.8.0.2/32.');
  const allowed = addressList(peerAllowed, 'Peer AllowedIPs') || '0.0.0.0/0, ::/0';
  const { routed, own, notes } = tunnelAddresses(address, allowed, addressList(serverAddress ?? '', 'Server address'));
  // DNS takes server addresses and search domains.
  const servers = dns.split(/[\s,]+/).filter(Boolean).map(entry => entry.includes(':') ? readIPv6(entry).text : asciiHost(readHostName(entry))).join(', ');
  // wg-quick names the interface after the file and takes up to 15 of these characters.
  const name = peerName.trim().replace(/\s+/g, ' '), short = name.normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[^\w=+.-]+/g, '-').replace(/^[-.]+/, '').slice(0, 15).replace(/(?<![-.])[-.]+$/, '') || 'peer';
  const file = short.toLowerCase() === 'wg0' ? 'wg0-peer' : short;
  if (name && file !== name) notes.push(`The file of the peer is named ${file}.conf, because ${file === short ? 'wg-quick takes only names of up to 15 letters, digits and _=+.- signs' : 'wg0.conf is the file of the server'}.`);
  const { x25519 } = await import('@noble/curves/ed25519.js');
  const serverPrivate = crypto.getRandomValues(new Uint8Array(32));
  const peerPrivate = crypto.getRandomValues(new Uint8Array(32));
  const serverConfig = `[Interface]\nPrivateKey = ${toBase64(serverPrivate)}\nAddress = ${own}\nListenPort = ${port}\n\n# ${name || 'peer'}\n[Peer]\nPublicKey = ${toBase64(x25519.scalarMultBase(peerPrivate))}\nAllowedIPs = ${routed}\n`;
  const peerConfig = `[Interface]\nPrivateKey = ${toBase64(peerPrivate)}\nAddress = ${address}${servers ? `\nDNS = ${servers}` : ''}\n\n[Peer]\nPublicKey = ${toBase64(x25519.scalarMultBase(serverPrivate))}\nEndpoint = ${formatHostPort(asciiHost(host), port)}\nAllowedIPs = ${allowed}\nPersistentKeepalive = 25\n`;
  // The text is the peer's config alone, so that copying it and its QR code set up the peer and leave the server's key out.
  const shown = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return { stats: { Peers: 1 }, notes: ['The result text and its QR code hold the config of the peer. The server needs wg0.conf.', ...notes], html: `<h3>wg0.conf (server)</h3><pre>${shown(serverConfig)}</pre><h3>${shown(file)}.conf (peer)</h3>`, text: peerConfig, files: [download('wg0.conf', serverConfig, 'text/plain'), download(file + '.conf', peerConfig, 'text/plain')] };
}, { secret: true });
tools['fail2ban-builder'] = tool('Build a fail2ban jail.local for common services with ban thresholds.', [choice('service', 'Service', ['sshd', 'nginx-http-auth', 'nginx-limit-req', 'apache-auth', 'postfix']), number('maxretry', 'Max retries before ban', 5, { min: 1, max: 1000 }), number('findtime', 'Find time window (seconds)', 600, { min: 1, max: 31536000 }), number('bantime', 'Ban time (seconds, -1 = permanent)', 3600, { min: -1, max: 31536000 }), field('ignoreip', 'Ignore IP list', '127.0.0.1/8 ::1')], ({ service, maxretry, findtime, bantime, ignoreip }) => {
  // The log paths are the names fail2ban's own jail.conf uses, which each distribution sets to its files.
  const services = { sshd: ['ssh', 'sshd', '%(sshd_log)s'], 'nginx-http-auth': ['http,https', 'nginx-http-auth', '%(nginx_error_log)s'], 'nginx-limit-req': ['http,https', 'nginx-limit-req', '%(nginx_error_log)s'], 'apache-auth': ['http,https', 'apache-auth', '%(apache_error_log)s'], postfix: ['smtp,465,submission', 'postfix[mode=auth]', '%(postfix_log)s'] };
  const [port, filter, logpath] = services[service];
  const config = `[DEFAULT]\nignoreip = ${ignoreip.trim()}\nbantime = ${bantime}\nfindtime = ${findtime}\nmaxretry = ${maxretry}\n\n[${service}]\nenabled = true\nport = ${port}\nfilter = ${filter}\nlogpath = ${logpath}\nmaxretry = ${maxretry}`;
  return { stats: { Service: service }, text: config };
});
tools['ufw-builder'] = tool('Build a UFW firewall script from a rule list and default policies.', [text('rules', 'Allow rules, one per line (port or port/proto)', '22/tcp\n80/tcp\n443/tcp'), choice('incoming', 'Default incoming', ['deny', 'allow', 'reject']), choice('outgoing', 'Default outgoing', ['allow', 'deny']), toggle('logging', 'Enable logging', true)], async ({ rules, incoming, outgoing, logging }) => {
  await Promise.all([needQuote(), needUfw()]);
  // A rule may also be typed as the complete command, with or without sudo.
  const notes = [], list = lines(rules).map((line, index) => {
    let read;
    try { read = readUfwRule(line); } catch (error) { throw new Error(`Line ${index + 1}: ${error.message}`); }
    if (!read) return '';
    const { words, comment, note } = read;
    if (note) notes.push(`Line ${index + 1}: ${note}`);
    if (comment?.includes("'")) notes.push(`Line ${index + 1}: ufw takes no ' in a comment, so it is written as ’.`);
    return [...words, ...comment === undefined ? [] : ['comment', comment.replaceAll("'", '’')]].map(shellQuote).join(' ');
  }).filter(Boolean);
  const out = [`ufw default ${incoming} incoming`, `ufw default ${outgoing} outgoing`, ...list.map(rule => `ufw ${rule}`), ...(logging ? ['ufw logging on'] : []), 'ufw --force enable', 'ufw status verbose'];
  return { stats: { Rules: list.length }, text: out.join('\n'), notes };
});
tools['rsync-builder'] = tool('Build an rsync command from source, destination, and sync options.', [field('source', 'Source path', '/home/ada/documents/'), field('dest', 'Destination user@host:/path', 'ada@nas.local:/volume1/backup/documents/'), toggle('archive', 'Archive mode (-a)', true), toggle('compress', 'Compress (-z)', true), toggle('delete', 'Delete extraneous files (--delete)', false), toggle('progress', 'Progress (--progress)', true), toggle('dryRun', 'Dry run (-n)', false), number('bwlimit', 'Bandwidth limit (KB/s, 0 = none)', 0, { min: 0, max: 1024000 })], async ({ source, dest, archive, compress, delete: del, progress, dryRun, bwlimit }) => {
  await needQuote();
  if (!source.trim() || !dest.trim()) throw new Error('Enter a source path and a destination.');
  const host = /^(?:[^/:]*@)?\[[^\]/@]*\]:|^(?!rsync:\/\/)[^/:]+:/i, places = pathWords(dest.trim());
  if (places.length > 1) throw new Error('Enter one destination.');
  // Wildcards work in the source. On another computer rsync fills them in over there, quoted or not.
  const first = typed(pathWords(source.trim())[0]);
  const from = pathWords(source.trim(), { globs: host.test(first) || /^rsync:\/\//i.test(first) ? braces : wildcards });
  // A path that starts with a dash would be read as an option.
  const local = [...from, ...places].map(path => path.startsWith('-') ? './' + path : path);
  // After host:, $HOME/ means the home folder over there, like ~/. The folder of $PWD is known here, so the
  // shell fills it in, and also $HOME alone as a source, because rsync does not find host:~ there.
  const paths = local.map((path, index) => {
    const [start] = host.exec(path) || [''], rest = path.slice(start.length), [, home, here] = /^(?:(\$HOME|\$\{HOME\})|(\$PWD|\$\{PWD\}|\$\(pwd\)|`pwd`))(?=\/|$)/.exec(typed(rest)) || [];
    if (!start || !home && !here) return path;
    const tail = rest[0] === '$' ? rest.slice((home || here).length) : rest.slice((home || here).length + 2);
    return start + (home && (tail || index === from.length) ? '~' : pathWord(home || here)) + tail;
  });
  // The path of a place that is reached through a shell on another computer. host::module is not.
  const beyond = paths.map(path => { const [start] = host.exec(path) || ['']; return start && path[start.length] !== ':' ? path.slice(start.length) : ''; });
  const special = beyond.some(path => /[^\w@%+=:,./~-]/.test(fixedText(path))), otherHome = special && beyond.some(path => /^~[\w.-]/.test(path)), remote = special && !otherHome;
  const notes = [];
  if (remote) notes.push('The -s option keeps the shell on the other computer from splitting the path. It needs rsync 3.0 or later there and here.');
  if (otherHome) notes.push('Only the shell on the other computer knows the folder behind ~name, so the command has no -s option. rsync before 3.2.4 splits such a path at its spaces. Write the full path there.');
  if (from.flatMap(shellParts).some(part => wildcards.test(part))) notes.push('The wildcards in the source path stay active. If they are part of a name, put quotes around the path.');
  // With -s nothing expands ~ over there, but a path without a leading slash starts in the home folder anyway.
  const letters = `${archive ? 'a' : ''}${compress ? 'z' : ''}${dryRun ? 'n' : ''}`;
  const parts = ['rsync', ...(letters ? [`-${letters}`] : []), ...(progress ? ['--progress'] : []), ...(del ? ['--delete'] : []), ...(Number(bwlimit) > 0 ? [`--bwlimit=${Math.floor(bwlimit)}`] : []), ...(remote ? ['-s'] : []), ...paths.map((path, index) => shellQuote(remote && beyond[index].startsWith('~/') ? path.slice(0, -beyond[index].length) + beyond[index].slice(2) : path))];
  return { stats: { Flags: letters.length }, text: parts.join(' '), note: notes.join(' ') || undefined };
});
tools['url-status-batch'] = tool('Check whether many URLs answer and how fast. Browsers hide the status code of most other sites.', [{ ...text('urls', 'URLs, one per line', 'http://127.0.0.1:8091/healthz'), secretWhen: textHasLogin }, number('timeout', 'Timeout per URL (seconds)', 5, { min: 1, max: 60, step: 'any' })], async ({ urls, timeout }, { signal, progress } = {}) => {
  const list = lines(urls).map(line => line.trim()).filter(Boolean);
  let done = 0;
  const answers = await checkAddresses(list, { seconds: Number(timeout) || 5, signal, onAnswer() { progress?.(`Checked ${++done} of ${list.length} addresses…`); } });
  const rows = answers.map(({ problem, reached, status, ms }, i) => [list[i], problem || (reached ? status === null ? 'Reachable (status hidden)' : String(status) : 'Unreachable'), problem ? '' : ms]);
  const reachable = answers.filter(answer => answer.reached).length;
  return { stats: { URLs: list.length, Reachable: reachable }, table: { headers: ['URL', 'Status', 'Time (ms)'], rows }, ...textHasLogin(urls) && { secret: true } };
});


