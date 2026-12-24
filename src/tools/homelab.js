import { text, field, number, choice, toggle, tool, download, pretty, lines, utf8, toBase64, fromBase64, bytesOf, requireFile, files, precision } from './schema.js';
import { parseJSON, stringifyJSON } from '../shared/numbers.js';
import { braces, envQuote, fixedText, pathWord, pathWords, shellParts, shellQuote, shellSplit, sshQuote, sshUnquote, sshWholeLine, systemdEnvironment, systemdText, typed, unquoted, wildcards, yamlQuote, yamlString, zoneText } from '../shared/quote.js';
import { composeFile, composePort, dockerOptions, readDockerRun } from '../shared/docker.js';
import { readIPv4 } from '../shared/readers.js';

export const tools = {};
const sampleCompose = `services:\n  app:\n    image: nginx:latest\n    ports:\n      - "8080:80"\n      - "0.0.0.0:8443:443"\n    volumes:\n      - ./site:/usr/share/nginx/html:ro\n  db:\n    image: postgres:16\n    environment:\n      POSTGRES_PASSWORD: secret\n`;
const sampleDockerfile = `FROM ubuntu:latest\nCOPY app /app\nRUN curl -fsSL https://example.com/install.sh | sh\nCMD ["./app"]\n`;
const sampleNginx = `server {\n  listen 80;\n  server_name example.local;\n  location / {\n    proxy_pass http://127.0.0.1:3000;\n  }\n}\nserver {\n  listen 80;\n  server_name example.local;\n}\n`;
const sampleSshConfig = `Host dev\n  HostName 192.168.1.20\n  User ada\n  Port 2222\nHost *\n  User defaultuser\n  IdentityFile ~/.ssh/id_ed25519\n`;
async function inputText({ files: chosen, input }) {
  const file = chosen?.[0];
  return file ? file.text() : input;
}
tools['compose-analyzer'] = tool('Inspect a Compose file: services, ports, volumes and common risks.', [text('input', 'Compose YAML', sampleCompose), files('.yaml,.yml', false, 'Open Compose file')], async values => {
  const yaml = await import('yaml');
  let doc;
  try { doc = yaml.parse(await inputText(values), { merge: true }); } catch (error) { throw new Error('Compose YAML could not be parsed: ' + error.message); }
  const services = doc?.services;
  if (!services || typeof services !== 'object') return { stats: { Services: 0 }, text: 'No services found. Paste a Compose file with a top-level "services" mapping.' };
  const warnings = [];
  const rows = Object.entries(services).map(([name, service]) => {
    const mapped = [].concat(service?.ports ?? []).map(composePort), ports = mapped.map(port => port.text);
    const publicBinds = mapped.filter(port => port.open).map(port => port.text);
    if (publicBinds.length) warnings.push(`${name} publishes on all interfaces: ${publicBinds.join(', ')}`);
    if (!service?.restart) warnings.push(`${name} has no restart policy.`);
    if (typeof service?.image === 'string' && (service.image.endsWith(':latest') || !/[:@][^/]*$/.test(service.image))) warnings.push(`${name} uses an unpinned image (${service.image}).`);
    if (service?.privileged) warnings.push(`${name} runs privileged.`);
    if (service?.network_mode === 'host') warnings.push(`${name} uses host networking.`);
    return [name, service?.image || '—', ports.join(', ') || '—', service?.restart || '—', String((service?.volumes || []).length)];
  });
  return { stats: { Services: rows.length, Warnings: warnings.length }, table: { headers: ['Service', 'Image', 'Ports', 'Restart', 'Volumes'], rows }, text: warnings.length ? 'Warnings:\n' + warnings.map(warning => '- ' + warning).join('\n') : 'No issues found by these checks.' };
});

const listed = value => lines(value || '').map(line => line.trim()).filter(Boolean);
// The form as words of a docker run command. The Compose file is built from the same words, so both files agree.
function runWords({ name, image, pull, ports, volumes, env, restart, network, extra }) {
  if (name?.trim() && !/^[A-Za-z0-9][\w.-]*$/.test(name.trim())) throw new Error(`"${name.trim()}" is not a container name. Use letters, digits, _, . and -, starting with a letter or digit.`);
  const words = [];
  if (pull) words.push('--pull', 'always');
  if (name?.trim()) words.push('--name', name.trim());
  for (const port of listed(ports)) words.push('-p', port);
  for (const volume of listed(volumes)) words.push('-v', pathWord(volume));
  for (const entry of listed(env)) words.push('-e', entry);
  if (restart && restart !== 'None') words.push('--restart', restart);
  if (network?.trim()) words.push('--network', network.trim());
  const added = shellSplit(extra || '', { variables: true }), { image: stray, missing } = dockerOptions(added);
  if (missing) throw new Error(`${missing} in Extra arguments needs a value after it.`);
  if (stray) throw new Error(`"${typed(stray)}" in Extra arguments is not an option of docker run. Enter options such as --memory 512m.`);
  return [...words, ...added, image?.trim() || 'alpine:latest'];
}
const buildRun = words => ['docker', 'run', '-d', ...words].map(shellQuote).join(' ');
function buildCompose(words, { name }) {
  const parsed = dockerOptions(words);
  const { text, notes } = composeFile({ ...parsed, options: parsed.options.filter(option => option.name !== 'name') }, { service: name?.trim() || 'app' });
  if (words.some(word => typed(word).includes('$')) && text.includes('$$')) notes.push('A $ in a value is written as $$ in the Compose file, which Compose turns back into one $.');
  return { compose: text, note: notes.join(' ') || undefined };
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
tools['docker-run-builder'] = tool('Build a docker run command and the matching Compose service from a form, or parse a command back.', [choice('mode', 'Mode', ['Build', 'Parse command']), text('command', 'docker run command to parse', 'docker run -d --name app --restart unless-stopped -p 8080:80 -e TZ=UTC nginx:latest'), ...runFields], values => {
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
      else if (name !== 'detach') parsed.extra.push(...words.map(typed));
    }
    if (run.command.length) parsed.command = run.command.map(typed);
    return { stats: { Ports: parsed.ports.length, Volumes: parsed.volumes.length, Environment: parsed.environment.length }, text: pretty(parsed), note: run.others.length ? 'Only the docker run command was read. Left out: ' + run.others.join('; ') : undefined };
  }
  const words = runWords(values), command = buildRun(words), { compose, note } = buildCompose(words, values);
  return { text: command, files: [download('run.sh', command + '\n', 'text/plain'), download('compose.yaml', compose, 'text/yaml')], note };
});
tools['compose-generator'] = tool('Generate a one-service Compose file from a form.', runFields, values => {
  const words = runWords(values), { compose, note } = buildCompose(words, values);
  return { text: compose, files: [download('compose.yaml', compose, 'text/yaml'), download('run.sh', buildRun(words) + '\n', 'text/plain')], note };
});

tools['dockerfile-linter'] = tool('Lint a Dockerfile for unpinned bases, cache waste and missing hardening.', [text('input', 'Dockerfile', sampleDockerfile)], ({ input }) => {
  const issues = [];
  let hasUser = false, hasHealthcheck = false;
  lines(input).forEach((line, index) => {
    const at = 'Line ' + (index + 1);
    const trimmed = line.trim();
    if (/^from\s+\S+$/i.test(trimmed) || /^from\s+\S+:/i.test(trimmed) && /:latest\s*$/i.test(trimmed)) issues.push([at, 'Warning', 'Base image is not pinned to a version.']);
    if (/^from\s+scratch/i.test(trimmed)) issues.push([at, 'Info', 'scratch base: make sure the build copies everything it needs.']);
    if (/\bapt-get\s+install\b/.test(trimmed) && !/rm\s+-rf\s+\/var\/lib\/apt\/lists/.test(trimmed)) issues.push([at, 'Warning', 'apt-get install without cleaning /var/lib/apt/lists.']);
    if (/\bapk\s+add\b/.test(trimmed) && !/--no-cache\b/.test(trimmed)) issues.push([at, 'Warning', 'apk add without --no-cache.']);
    if (/\bpip install\b/.test(trimmed) && !/--no-cache-dir\b/.test(trimmed)) issues.push([at, 'Warning', 'pip install without --no-cache-dir.']);
    if (/^(ADD)\s+https?:\/\//i.test(trimmed)) issues.push([at, 'Warning', 'ADD over HTTP cannot be verified. Download and checksum instead.']);
    if (/\b(curl|wget)\b[^#]*\|\s*(sudo\s+)?(ba)?sh\b/.test(trimmed)) issues.push([at, 'Warning', 'Piping a remote script into a shell.']);
    if (/^user\s+/i.test(trimmed)) hasUser = true;
    if (/^healthcheck\b/i.test(trimmed)) hasHealthcheck = true;
  });
  if (!hasUser) issues.push(['File', 'Warning', 'No USER instruction. The container runs as root.']);
  if (!hasHealthcheck) issues.push(['File', 'Info', 'No HEALTHCHECK instruction.']);
  return { stats: { Issues: issues.length }, table: { headers: ['Where', 'Severity', 'Message'], rows: issues }, text: issues.length ? undefined : 'No issues found by these checks.' };
});
tools['dockerfile-generator'] = tool('Generate a Dockerfile from common choices.', [field('base', 'Base image', 'node:22-alpine'), field('workdir', 'Workdir', '/app'), toggle('copyAll', 'COPY . . before install', true), field('install', 'Install command (optional)', 'npm ci --omit=dev'), field('expose', 'Expose port (0 to skip)', '8080'), field('cmd', 'CMD (JSON array)', '["node","server.js"]'), field('user', 'User (optional)', 'node')], ({ base, workdir, copyAll, install, expose, cmd, user }) => {
  let parsedCmd = cmd;
  try { parsedCmd = JSON.stringify(JSON.parse(cmd)); } catch { /* Keep the typed text; the download notes it must be valid JSON. */ }
  const out = [`FROM ${base.trim()}`, `WORKDIR ${workdir.trim()}`];
  if (copyAll) out.push('COPY . .');
  if (install?.trim()) out.push('RUN ' + install.trim());
  if (Number(expose) > 0) out.push('EXPOSE ' + Number(expose));
  if (user?.trim()) out.push('USER ' + user.trim());
  out.push('CMD ' + parsedCmd);
  return { text: out.join('\n') + '\n', note: 'Replace COPY and install steps with your project files.' };
});

// `raw` is the text after the = as written, so that sorting changes no value. A quoted value may run over several lines.
function parseEnv(source) {
  const entries = [], problems = [], seen = new Set(), all = lines(source);
  for (let index = 0; index < all.length; index++) {
    const trimmed = all[index].trim(), at = index + 1;
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^(export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=(\s*)([^]*)$/);
    if (!match) { problems.push(`Line ${at} is not KEY=value.`); continue; }
    const [, prefix = '', key, gap, rest] = match, quote = /^["'`]/.exec(rest)?.[0];
    const whole = quote === '"' ? /^"((?:[^"\\]|\\[^])*)"/ : quote && new RegExp(`^${quote}([^${quote}]*)${quote}`);
    // A # starts a comment only after a space: COLOR=#fff has a value.
    let raw = rest[0] === '#' ? gap + rest : rest, quoted = whole?.exec(raw);
    if (quote && !quoted) {
      const following = all[index].trimStart().slice(trimmed.length - rest.length) + '\n' + all.slice(index + 1).join('\n');
      quoted = whole.exec(following);
      if (quoted) { raw = quoted[0] + following.slice(quoted[0].length).split('\n')[0].trimEnd(); index += quoted[0].split('\n').length - 1; }
      else problems.push(`The quote that starts the value of ${key} on line ${at} is never closed.`);
    }
    const value = !quoted ? (gap + rest).replace(/\s+#.*$/, '').trim() : quote === '"' ? quoted[1].replace(/\\([^])/g, (part, char) => ({ n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\', $: '$' })[char] ?? part) : quoted[1];
    if (seen.has(key)) problems.push(`Duplicate key ${key} on line ${at}.`);
    seen.add(key);
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) problems.push(`${key} is not conventional UPPER_SNAKE_CASE.`);
    entries.push({ key, value, raw, prefix, open: Boolean(quote && !quoted) });
  }
  return { entries, problems };
}
const envText = rows => rows.map(row => row + '\n').join('');
const envRun = forced => ({ input, action: requested }) => {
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
  const { entries, problems } = parseEnv(input);
  if (action === 'To JSON') return { stats: { Entries: entries.length, Problems: problems.length }, text: pretty(Object.fromEntries(entries.map(entry => [entry.key, entry.value]))), note: problems.join('\n') || undefined };
  const sorted = action === 'Sort by key' ? [...entries].sort((a, b) => a.key.localeCompare(b.key)) : entries;
  const redact = action === 'Redact values', open = entries.find(entry => entry.open);
  if (open && action !== 'Validate') throw new Error(`The quote that starts the value of ${open.key} is never closed. Close it first, because it is not clear where the value ends.`);
  const output = envText(sorted.map(({ prefix, key, raw }) => `${prefix}${key}=${redact ? '' : raw}`));
  return { stats: { Entries: entries.length, Problems: problems.length }, text: output, files: [download(action === 'Redact values' ? '.env.example' : '.env', output, 'text/plain')], note: problems.join('\n') || undefined };
};
tools['env-studio'] = tool('Parse, sort, validate and redact .env files, and convert to and from JSON.', [text('input', '.env content', 'APP_URL=https://example.local\n# database\nDATABASE_URL=postgres://localhost/app\nEMPTY=\nBROKEN LINE\n'), choice('action', 'Action', ['Validate', 'Sort by key', 'Redact values', 'To JSON', 'From JSON'])], envRun());
tools['env-example-generator'] = tool('Generate a safe .env.example with every value removed.', [text('input', '.env content', 'API_KEY=secret\nDATABASE_URL=postgres://localhost/app\n')], envRun('Redact values'));

for (const [id, server] of [['reverse-proxy-generator', 'Nginx'], ['nginx-generator', 'Nginx'], ['caddyfile-generator', 'Caddy']]) {
  tools[id] = tool('Generate a reverse-proxy snippet for a LAN service.', [choice('server', 'Server', ['Nginx', 'Caddy'], server), field('domain', 'Public name', 'app.example.local'), field('upstreamHost', 'Upstream host', '127.0.0.1'), number('upstreamPort', 'Upstream port', 3000, { min: 1, max: 65535 }), toggle('tls', 'Terminate TLS here', true), toggle('websocket', 'WebSocket upgrade headers', true)], ({ server: which, domain, upstreamHost, upstreamPort, tls, websocket }) => {
    const host = domain.trim().toLowerCase();
    if (!host) throw new Error('Enter a public name.');
    let out;
    if (which === 'Caddy') {
      out = `${host} {\n  reverse_proxy ${upstreamHost}:${upstreamPort}\n${tls ? '' : '  tls internal off\n'}}\n`;
      if (!tls) out = `${host} {\n  reverse_proxy ${upstreamHost}:${upstreamPort}\n}\n# Plain HTTP: remove the tls line above if your Caddy build rejects it.\n`;
    } else {
      out = `server {\n  listen ${tls ? '443 ssl' : '80'};\n  server_name ${host};\n${tls ? '  # Point ssl_certificate at your certificate files.\n  ssl_certificate /etc/ssl/private/' + host + '.crt;\n  ssl_certificate_key /etc/ssl/private/' + host + '.key;\n' : ''}  location / {\n    proxy_pass http://${upstreamHost}:${upstreamPort};\n    proxy_set_header Host $host;\n    proxy_set_header X-Real-IP $remote_addr;\n    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n    proxy_set_header X-Forwarded-Proto $scheme;\n${websocket ? '    proxy_http_version 1.1;\n    proxy_set_header Upgrade $http_upgrade;\n    proxy_set_header Connection "upgrade";\n' : ''}  }\n}\n`;
    }
    return { text: out, files: [download(which === 'Caddy' ? 'Caddyfile.snippet' : 'nginx.conf.snippet', out, 'text/plain')] };
  });
}
tools['proxy-config-checker'] = tool('Check an Nginx-style config for balance, duplicate names and missing semicolons.', [text('input', 'Nginx config', sampleNginx)], ({ input }) => {
  const issues = [];
  let depth = 0;
  const names = new Map(), listens = new Map();
  lines(input).forEach((raw, index) => {
    const line = raw.split('#')[0].trim();
    if (!line) return;
    for (const char of line) { if (char === '{') depth++; if (char === '}') depth--; }
    const name = line.match(/^server_name\s+([^;]+);?/);
    if (name) {
      const value = name[1].trim();
      if (names.has(value)) issues.push([index + 1, 'Duplicate server_name ' + value + ' (first on line ' + names.get(value) + ')']);
      else names.set(value, index + 1);
    }
    const listen = line.match(/^listen\s+(\d+)/);
    if (listen) listens.set(listen[1], (listens.get(listen[1]) || 0) + 1);
    if (/^(server_name|listen|proxy_pass|root|index|ssl_certificate|ssl_certificate_key)\b/.test(line) && !line.endsWith(';') && !line.endsWith('{')) issues.push([index + 1, 'Directive may be missing a semicolon.']);
  });
  if (depth !== 0) issues.push(['File', `Unbalanced braces (depth ${depth}).`]);
  for (const [port, count] of listens) if (count > 1) issues.push(['File', `Port ${port} is listened on ${count} times; that is fine only with distinct server_name values.`]);
  return { stats: { Issues: issues.length, 'Server names': names.size, Ports: listens.size }, table: { headers: ['Line', 'Issue'], rows: issues.map(([where, message]) => [where, message]) }, text: issues.length ? undefined : 'No issues found by these checks.' };
});

tools['systemd-unit-generator'] = tool('Generate a systemd service and optional timer unit.', [field('name', 'Unit name', 'myapp'), field('description', 'Description', 'My LAN service'), field('exec', 'ExecStart', '/usr/bin/node /srv/app/server.js'), field('user', 'Run as user', 'www-data'), field('workdir', 'Working directory', '/srv/app'), text('env', 'Environment lines KEY=value', 'NODE_ENV=production'), choice('restart', 'Restart', ['on-failure', 'always', 'no']), toggle('timer', 'Add a daily timer instead of a daemon', false), field('onCalendar', 'OnCalendar', 'daily')], values => {
  const envLines = lines(values.env).map(line => line.trim()).filter(line => line && !line.startsWith('#')).map(line => `Environment=${systemdEnvironment(line)}`);
  const service = `[Unit]\nDescription=${systemdText(values.description)}\nAfter=network.target\n\n[Service]\nType=${values.timer ? 'oneshot' : 'simple'}\nUser=${values.user}\nWorkingDirectory=${systemdText(values.workdir)}\n${envLines.join('\n')}${envLines.length ? '\n' : ''}ExecStart=${values.exec}\nRestart=${values.restart}\n\n[Install]\nWantedBy=multi-user.target\n`;
  const timer = values.timer ? `\n[timer]\nOnCalendar=${values.onCalendar}\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n` : '';
  const body = values.timer ? service.replace('[Unit]', '[Unit]') + timer : service;
  return { text: body, files: [download(values.name + '.service', service, 'text/plain'), ...(values.timer ? [download(values.name + '.timer', `[Unit]\nDescription=Timer for ${values.name}\n\n[Timer]\nOnCalendar=${values.onCalendar}\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n`, 'text/plain')] : [])] };
});
tools['systemd-hardening-checker'] = tool('Score a systemd unit against common hardening options.', [text('input', 'Unit file', '[Service]\nExecStart=/usr/bin/node server.js\nPrivateTmp=true\nNoNewPrivileges=true\n')], ({ input }) => {
  const options = ['PrivateTmp=true', 'NoNewPrivileges=true', 'ProtectSystem=strict', 'ProtectHome=true', 'DynamicUser=true', 'LockPersonality=true', 'RestrictSUIDSGID=true', 'CapabilityBoundingSet='];
  const rows = options.map(option => [option, new RegExp('^\\s*' + option.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'im').test(input) ? 'Present' : 'Missing']);
  const present = rows.filter(([, state]) => state === 'Present').length;
  return { stats: { Present: present, Missing: rows.length - present }, table: { headers: ['Setting', 'State'], rows }, note: 'Broad settings such as ProtectSystem=strict can break services that write outside their directory. Test before deploying.' };
});

tools['dns-zone-builder'] = tool('Build DNS zone lines, including reverse PTR records from an IP address.', [choice('type', 'Record type', ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV', 'PTR']), field('name', 'Name or IP address', 'app.example.local'), field('value', 'Value', '192.168.1.20'), number('ttl', 'TTL seconds', 3600, { min: 60, max: 2147483647 }), number('priority', 'MX or SRV priority', 10, { min: 0, max: 65535 })], ({ type, name, value, ttl, priority }) => {
  let out;
  if (type === 'PTR') {
    let octets;
    try { octets = readIPv4(name).parts; } catch (error) { throw new Error('For PTR records, enter a dotted IPv4 address as the name. ' + error.message); }
    out = `${[...octets].reverse().join('.')}.in-addr.arpa. ${ttl} IN PTR ${value.trim()}.`;
  } else if (type === 'MX') out = `${name.trim()} ${ttl} IN MX ${priority} ${value.trim()}.`;
  else if (type === 'SRV') {
    const parts = value.trim().split(/\s+/);
    if (parts.length !== 3) throw new Error('For SRV, enter value as "<weight> <port> <target>".');
    out = `${name.trim()} ${ttl} IN SRV ${priority} ${parts[0]} ${parts[1]} ${parts[2]}.`;
  } else if (type === 'TXT') out = `${name.trim()} ${ttl} IN TXT ${zoneText(value.trim())}`;
  else out = `${name.trim()} ${ttl} IN ${type} ${value.trim()}${['A', 'AAAA', 'CNAME'].includes(type) ? '.' : ''}`;
  return { text: out + '\n', files: [download('zone-line.txt', out + '\n', 'text/plain')] };
});
tools['dig-parser'] = tool('Parse dig text output into a record table.', [text('input', 'dig output', '; <<>> DiG 9.18 <<>> example.local A\n;; ANSWER SECTION:\nexample.local. 300 IN A 192.168.1.20\nexample.local. 300 IN A 192.168.1.21\n')], ({ input }) => {
  const rows = lines(input).map(line => line.trim().match(/^(\S+)\s+(\d+)\s+IN\s+(A{1,4}|CNAME|MX|TXT|AAAA|PTR|SRV|NS|SOA)\s+(.*)$/)).filter(Boolean).map(match => [match[1], match[3], match[2], match[4]]);
  if (!rows.length) throw new Error('No answer records were found. Paste the ANSWER SECTION of dig output.');
  return { stats: { Records: rows.length }, table: { headers: ['Name', 'Type', 'TTL', 'Data'], rows } };
});
tools['mail-auth-records'] = tool('Build SPF, DKIM and DMARC TXT records for a domain.', [field('domain', 'Domain', 'example.local'), text('spfIncludes', 'SPF includes, one per line', 'include:_spf.google.com'), field('dkimSelector', 'DKIM selector', 'mail'), text('dkimKey', 'DKIM public key (optional)', ''), choice('dmarcPolicy', 'DMARC policy', ['none', 'quarantine', 'reject']), field('dmarcMail', 'DMARC reports to', 'dmarc@example.local')], ({ domain, spfIncludes, dkimSelector, dkimKey, dmarcPolicy, dmarcMail }) => {
  const name = domain.trim().toLowerCase();
  const includes = lines(spfIncludes).map(line => line.trim()).filter(Boolean);
  const spf = ['v=spf1', ...includes, '~all'].join(' ');
  const rows = [[name, 'TXT', spf]];
  const key = dkimKey.replace(/-----(BEGIN|END) PUBLIC KEY-----/g, '').replace(/\s/g, '');
  if (key) rows.push([`${dkimSelector.trim()}._domainkey.${name}`, 'TXT', `v=DKIM1; k=rsa; p=${key}`]);
  rows.push([`_dmarc.${name}`, 'TXT', `v=DMARC1; p=${dmarcPolicy}; rua=mailto:${dmarcMail.trim()}`]);
  const zone = rows.map(([owner, type, data]) => `${owner.replace(/\.?$/, '.')} IN TXT ${zoneText(data)}`).join('\n');
  return { text: zone, table: { headers: ['Name', 'Type', 'Value'], rows }, files: [download('mail-auth.txt', zone + '\n', 'text/plain')] };
});
tools['hosts-file-editor'] = tool('Clean a hosts file: sort entries and report conflicting names.', [text('input', 'Hosts file', '192.168.1.20 nas.local\n192.168.1.21 nas.local # duplicate name\n127.0.0.1 localhost\n'), toggle('sort', 'Sort by address', true), toggle('stripComments', 'Strip comments', false)], ({ input, sort, stripComments }) => {
  const entries = [], conflicts = [];
  const byName = new Map();
  for (const raw of lines(input)) {
    const [head, ...rest] = raw.split('#');
    const parts = head.trim().split(/\s+/).filter(Boolean);
    if (parts.length < 2) continue;
    const [address, ...names] = parts;
    for (const name of names) {
      if (byName.has(name) && byName.get(name) !== address) conflicts.push([name, byName.get(name) + ' vs ' + address]);
      byName.set(name, address);
    }
    entries.push({ address, names: stripComments ? names : [...names, ...(rest.length ? ['# ' + rest.join('#').trim()] : [])] });
  }
  if (sort) entries.sort((a, b) => a.address.localeCompare(b.address, undefined, { numeric: true }));
  const output = entries.map(entry => entry.address + ' ' + entry.names.join(' ')).join('\n') + '\n';
  return { stats: { Entries: entries.length, Conflicts: conflicts.length }, table: conflicts.length ? { headers: ['Name', 'Conflict'], rows: conflicts } : undefined, text: output, files: [download('hosts', output, 'text/plain')] };
});

function hostMatches(pattern, host) {
  const regex = new RegExp('^' + pattern.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i');
  return regex.test(host);
}
tools['ssh-config-resolver'] = tool('Resolve the effective SSH options for a host from an ssh_config text.', [text('input', 'ssh_config', sampleSshConfig), field('host', 'Host to resolve', 'dev')], ({ input, host }) => {
  const target = host.trim();
  const resolved = {};
  let active = false;
  for (const raw of lines(input)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const hostLine = line.match(/^Host\s+(.+)$/i);
    if (hostLine) {
      const patterns = hostLine[1].split(/\s+/);
      const negated = patterns.some(pattern => pattern.startsWith('!') && hostMatches(pattern.slice(1), target));
      active = !negated && patterns.some(pattern => !pattern.startsWith('!') && hostMatches(pattern, target));
      continue;
    }
    if (!active) continue;
    const option = line.match(/^([A-Za-z0-9]+)\s+(.+)$/);
    if (option) { const key = option[1].toLowerCase(); if (!(key in resolved)) resolved[key] = sshWholeLine.has(key) ? option[2].trim() : sshUnquote(option[2].trim()); }
  }
  const rows = Object.entries(resolved).map(([key, value]) => [key, value]);
  return { stats: { Options: rows.length }, table: rows.length ? { headers: ['Option', 'Value'], rows } : undefined, text: rows.length ? undefined : `No Host block matched "${target}". Host * blocks always match when reached.` };
});
tools['ssh-host-generator'] = tool('Generate an ssh_config host block.', [field('alias', 'Alias', 'nas'), field('hostname', 'HostName', '192.168.1.30'), field('user', 'User', 'ada'), number('port', 'Port', 22, { min: 1, max: 65535 }), field('identity', 'IdentityFile (optional)', '~/.ssh/id_ed25519')], ({ alias, hostname, user, port, identity }) => {
  if (!alias.trim() || !hostname.trim()) throw new Error('Enter an alias and a HostName.');
  // Quotes that were typed around a value, or \ before its spaces, are ssh_config syntax and not part of it.
  const value = input => sshQuote(/^["']|\\ /.test(input.trim()) ? sshUnquote(input.trim()) : input.trim());
  // Words in Alias stay unquoted: ssh reads them as several names for the same host.
  const out = `Host ${alias.trim()}\n  HostName ${value(hostname)}\n${user.trim() ? '  User ' + value(user) + '\n' : ''}${Number(port) !== 22 ? '  Port ' + port + '\n' : ''}${identity?.trim() ? '  IdentityFile ' + value(identity) + '\n' : ''}`;
  return { text: out, files: [download('ssh_config.snippet', out, 'text/plain')] };
});
tools['authorized-keys-linter'] = tool('Inspect authorized_keys lines: fingerprints, key types and problems.', [text('input', 'authorized_keys', 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkvzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl demo@example\nssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQC7 example\n')], async ({ input }) => {
  const { sha256 } = await import('@noble/hashes/sha2.js');
  const rows = [];
  for (const raw of lines(input)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const type = parts[0].startsWith('command=') || parts[0].includes('=') ? parts[1] : parts[0];
    const encoded = parts[0].startsWith('command=') ? parts[2] : parts[1];
    let fingerprint = '—', issue = 'None', blob = null;
    try {
      const binary = atob(encoded);
      blob = Uint8Array.from(binary, char => char.charCodeAt(0));
      const declared = new TextDecoder().decode(blob.subarray(4, 4 + new DataView(blob.buffer, blob.byteOffset).getUint32(0)));
      if (declared !== type) issue = `Key blob type "${declared}" does not match the prefix.`;
      fingerprint = 'SHA256:' + toBase64(sha256(blob)).replace(/=+$/, '');
    } catch { issue = 'Key data is not valid base64.'; }
    if (type === 'ssh-dss') issue = 'DSA keys are obsolete and rejected by modern servers.';
    else if (type === 'ssh-rsa') issue = (issue === 'None' ? '' : issue + ' ') + 'RSA keys depend on the negotiated signature algorithm; prefer Ed25519.';
    rows.push([type || '—', encoded ? encoded.slice(0, 18) + '…' : '—', fingerprint, issue.trim() || 'None']);
  }
  if (!rows.length) throw new Error('No authorized_keys lines were found.');
  return { stats: { Keys: rows.length }, table: { headers: ['Type', 'Key data', 'Fingerprint', 'Issues'], rows } };
});
tools['known-hosts-hasher'] = tool('Hash a hostname for known_hosts, or verify a host against a hashed entry.', [choice('mode', 'Mode', ['Hash host', 'Verify host']), field('host', 'Hostname or IP', '192.168.1.20'), text('entry', 'Hashed known_hosts entry (verify mode)', '')], async ({ mode, host, entry }) => {
  const target = host.trim().toLowerCase();
  const hmac = async (salt, value) => {
    const key = await crypto.subtle.importKey('raw', salt, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8(value)));
  };
  if (mode === 'Hash host') {
    const salt = crypto.getRandomValues(new Uint8Array(20));
    const digest = await hmac(salt, target);
    return { text: `|1|${toBase64(salt)}|${toBase64(digest)}`, note: 'The salt is random per entry. The same host hashed twice produces different lines, by design.' };
  }
  const match = entry.trim().match(/^\|1\|([^|]+)\|(\S+)/);
  if (!match) throw new Error('Paste a hashed entry that starts with |1|.');
  const salt = fromBase64(match[1]);
  const expected = fromBase64(match[2]);
  const actual = await hmac(salt, target);
  const matches = actual.length === expected.length && actual.every((byte, i) => byte === expected[i]);
  return { stats: { Host: target, Match: matches ? 'Yes' : 'No' }, text: matches ? 'This host matches the hashed entry.' : 'This host does not match the hashed entry.' };
});

const ipv4ToBig = parts => parts.reduce((acc, part) => (acc << 8n) + BigInt(part), 0n);
tools['cidr-overlap-analyzer'] = tool('Check IPv4 CIDR ranges for overlaps and coverage.', [text('input', 'CIDR ranges, one per line', '192.168.1.0/24\n192.168.1.128/25\n10.0.0.0/8\n192.168.2.0/24')], async ({ input }) => {
  const ranges = [];
  for (const raw of lines(input)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
    if (!match) throw new Error(`"${trimmed}" is not an IPv4 CIDR.`);
    const prefix = Number(match[2]);
    if (prefix > 32) throw new Error(`Prefix length in "${trimmed}" is out of range.`);
    const base = ipv4ToBig(match[1].split('.').map(Number));
    const size = 1n << BigInt(32 - prefix);
    const network = prefix === 0 ? 0n : (base >> BigInt(32 - prefix)) << BigInt(32 - prefix);
    ranges.push({ label: trimmed, start: network, end: network + size - 1n, prefix, size });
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
  return { stats: { Ranges: ranges.length, Overlaps: overlaps.length, 'Covered addresses': covered.toString() }, table: overlaps.length ? { headers: ['First range', 'Second range', 'Overlap'], rows: overlaps } : undefined, text: overlaps.length ? undefined : 'No overlaps found.' };
});
function normalizeMac(value) {
  const digits = value.replace(/[^0-9A-Fa-f]/g, '');
  if (!/^[0-9A-Fa-f]{12}$/.test(digits)) throw new Error('Enter a 12-hex-digit MAC address. Separators such as : or - are accepted.');
  return digits.toUpperCase().match(/../g);
}
tools['mac-address-generator'] = tool('Generate local-administered MAC addresses with derived link-local IPv6 addresses.', [number('count', 'Quantity', 5, { min: 1, max: 1000 })], ({ count }) => {
  const rows = [];
  for (let i = 0; i < count; i++) {
    const bytes = Array.from(crypto.getRandomValues(new Uint8Array(6)));
    bytes[0] = (bytes[0] | 0x02) & 0xfe;
    const mac = bytes.map(byte => byte.toString(16).padStart(2, '0').toUpperCase()).join(':');
    const modified = bytes.map((byte, index) => index === 0 ? byte ^ 0x02 : byte);
    const groups = [modified[0] << 8 | modified[1], modified[2] << 8 | modified[3], modified[4] << 8 | modified[5]];
    const ipv6 = 'fe80::' + groups.map(group => group.toString(16)).join(':');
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

tools['prometheus-config-generator'] = tool('Generate a Prometheus scrape config from job and target lines.', [text('jobs', 'Jobs as name: target1,target2 per line', 'node\nnode: 192.168.1.20:9100\ncadvisor: 192.168.1.20:8080\n'), field('interval', 'Scrape interval', '15s'), field('evaluation', 'Evaluation interval', '15s')], ({ jobs, interval, evaluation }) => {
  const parsed = [];
  for (const raw of lines(jobs)) {
    const line = raw.trim();
    if (!line) continue;
    const [name, targets] = line.split(':');
    if (targets?.trim()) parsed.push({ name: name.trim(), targets: targets.split(',').map(value => value.trim()).filter(Boolean) });
    else parsed.push({ name: line.trim(), targets: ['localhost:9100'] });
  }
  if (!parsed.length) throw new Error('Enter at least one job line.');
  const out = `global:\n  scrape_interval: ${interval.trim() || '15s'}\n  evaluation_interval: ${evaluation.trim() || '15s'}\n\nscrape_configs:\n` + parsed.map(job => `  - job_name: ${yamlString(job.name)}\n    static_configs:\n      - targets: [${job.targets.map(yamlString).join(', ')}]`).join('\n') + '\n';
  return { text: out, files: [download('prometheus.yml', out, 'text/yaml')] };
});
tools['alertmanager-rules-validator'] = tool('Validate Prometheus alert rules for shape and duplicate alert names.', [text('input', 'Alert rules YAML', 'groups:\n  - name: example\n    rules:\n      - alert: InstanceDown\n        expr: up == 0\n        labels:\n          severity: critical\n')], async ({ input }) => {
  const yaml = await import('yaml');
  let doc;
  try { doc = yaml.parse(input); } catch (error) { throw new Error('YAML could not be parsed: ' + error.message); }
  const issues = [], rows = [];
  const seen = new Set();
  for (const group of doc?.groups || []) {
    for (const rule of group.rules || []) {
      if (!rule.alert) { issues.push([group.name || 'unnamed group', 'Rule without an alert name.']); continue; }
      if (seen.has(rule.alert)) issues.push([rule.alert, 'Duplicate alert name.']);
      seen.add(rule.alert);
      if (!rule.expr) issues.push([rule.alert, 'Missing expr.']);
      if (!rule.labels?.severity) issues.push([rule.alert, 'Missing severity label.']);
      rows.push([rule.alert, rule.labels?.severity || '—', String(rule.expr || '—')]);
    }
  }
  if (!rows.length) throw new Error('No alert rules were found in the groups list.');
  return { stats: { Alerts: rows.length, Issues: issues.length }, table: { headers: ['Alert', 'Severity', 'Expression'], rows }, text: issues.length ? 'Issues:\n' + issues.map(([where, message]) => `- ${where}: ${message}`).join('\n') : 'No issues found by these checks.', files: [download('alert_rules.yml', input, 'text/yaml')] };
});
tools['github-actions-generator'] = tool('Generate a GitHub Actions workflow for push, pull request, schedule, or manual runs.', [field('name', 'Workflow name', 'CI'), choice('trigger', 'Trigger', ['push', 'pull_request', 'schedule', 'workflow_dispatch']), field('cron', 'Schedule cron', '0 6 * * 1'), choice('setup', 'Setup', ['Node 22', 'Python 3.12', 'Go 1.22', 'None']), text('run', 'Run commands, one per line', 'npm ci\nnpm test')], ({ name, trigger, cron, setup, run }) => {
  const triggerBlock = trigger === 'schedule' ? `on:\n  schedule:\n    - cron: ${yamlString(cron)}` : trigger === 'workflow_dispatch' ? 'on:\n  workflow_dispatch:' : `on:\n  ${trigger}:`;
  const setupSteps = {
    'Node 22': '      - uses: actions/setup-node@v4\n        with:\n          node-version: 22\n          cache: npm\n',
    'Python 3.12': '      - uses: actions/setup-python@v5\n        with:\n          python-version: "3.12"\n',
    'Go 1.22': '      - uses: actions/setup-go@v5\n        with:\n          go-version: "1.22"\n',
    None: '',
  }[setup];
  const runBlock = lines(run).map(line => '        ' + line).join('\n');
  const out = `name: ${yamlQuote(unquoted(name.trim()) || 'CI')}\n${triggerBlock}\npermissions:\n  contents: read\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n${setupSteps}      - name: Run\n        run: |\n${runBlock}\n`;
  return { text: out, files: [download('workflow.yml', out, 'text/yaml')], note: 'Action tags such as @v4 move over time. Pin full commit SHAs for reproducible builds.' };
});
tools['github-actions-linter'] = tool('Lint a GitHub Actions workflow for unpinned actions and risky triggers.', [text('input', 'Workflow YAML', 'name: CI\non: [push]\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm test\n')], async ({ input }) => {
  const yaml = await import('yaml');
  let doc;
  try { doc = yaml.parse(input); } catch (error) { throw new Error('YAML could not be parsed: ' + error.message); }
  const issues = [];
  if (!doc.permissions) issues.push(['Workflow', 'No top-level permissions. Add "permissions: contents: read" and grant more only where needed.']);
  const triggers = doc.on ? Object.keys(typeof doc.on === 'object' ? doc.on : { [doc.on]: true }) : [];
  if (triggers.includes('pull_request_target')) issues.push(['Workflow', 'pull_request_target runs with secrets in the base context. Never check out untrusted PR code under it.']);
  for (const job of Object.values(doc.jobs || {})) {
    for (const step of job?.steps || []) {
      const uses = step.uses;
      if (typeof uses === 'string' && !uses.startsWith('./')) {
        const at = uses.split('@')[1] || '';
        if (!/^[0-9a-f]{40}$/i.test(at)) issues.push([uses, 'Action is not pinned to a full commit SHA.']);
      }
      if (typeof step.run === 'string' && /\bcurl\b[^#]*\|\s*(sudo\s+)?(ba)?sh\b/.test(step.run)) issues.push(['Run step', 'A remote script is piped into a shell.']);
    }
  }
  return { stats: { Jobs: Object.keys(doc.jobs || {}).length, Issues: issues.length }, table: issues.length ? { headers: ['Where', 'Issue'], rows: issues } : undefined, text: issues.length ? undefined : 'No issues found by these checks.' };
});
tools['ansible-inventory-builder'] = tool('Build Ansible inventories in INI and YAML from group lines.', [text('input', 'Groups as group: host1,host2 per line', 'web: web1.local,web2.local\ndb: db1.local\n'), field('sshUser', 'Remote user (optional)', ''), field('sshKey', 'Private key path (optional)', '')], ({ input, sshUser, sshKey }) => {
  const user = unquoted(sshUser.trim()), key = unquoted(sshKey.trim());
  const groups = [];
  for (const raw of lines(input)) {
    const match = raw.match(/^([^:#]+):\s*(.*)$/);
    if (!match) continue;
    groups.push({ name: match[1].trim(), hosts: match[2].split(/[,\s]+/).filter(Boolean) });
  }
  if (!groups.length) throw new Error('Enter lines in the form "group: host1,host2".');
  const ini = groups.map(group => `[${group.name}]\n` + group.hosts.map(host => host + (user ? ' ansible_user=' + shellQuote(user) : '') + (key ? ' ansible_ssh_private_key_file=' + shellQuote(key) : '')).join('\n')).join('\n\n') + '\n';
  const yamlText = groups.map(group => `${yamlQuote(group.name)}:\n  hosts:\n` + group.hosts.map(host => `    ${yamlQuote(host)}:`).join('\n') + ((user || key) ? `\n  vars:\n${user ? '    ansible_user: ' + yamlQuote(user) : ''}${key ? (user ? '\n' : '') + '    ansible_ssh_private_key_file: ' + yamlQuote(key) : ''}` : '')).join('\n') + '\n';
  return { stats: { Groups: groups.length, Hosts: groups.reduce((sum, group) => sum + group.hosts.length, 0) }, text: ini, files: [download('inventory.ini', ini, 'text/plain'), download('inventory.yml', yamlText, 'text/yaml')] };
});
tools['network-scan-parser'] = tool('Parse pasted nmap, ss, or netstat output into a host and port table.', [choice('format', 'Format', ['Auto', 'nmap', 'ss', 'netstat']), text('input', 'Command output', 'Nmap scan report for 192.168.1.20\nHost is up (0.001s latency).\nPORT    STATE SERVICE\n22/tcp  open  ssh\n80/tcp  open  http\n443/tcp open  https\n')], ({ format, input }) => {
  const rows = [];
  let host = '';
  const detected = format === 'Auto' ? (input.includes('Nmap scan report') ? 'nmap' : /LISTEN/.test(input) && /\bss\b|State\s+Recv/.test(input) ? 'ss' : 'netstat') : format;
  for (const raw of lines(input)) {
    const line = raw.trim();
    const report = line.match(/^Nmap scan report for (\S+)/);
    if (report) { host = report[1]; continue; }
    if (detected === 'nmap') {
      const match = line.match(/^(\d+)\/(tcp|udp)\s+(\S+)\s+(\S+)/);
      if (match) rows.push([host || '—', match[1] + '/' + match[2], match[3], match[4]]);
    } else if (detected === 'ss') {
      const match = line.match(/^(LISTEN|UNCONN|ESTAB)\s+\d+\s+\d+\s+\S+:(\d+)\s+/);
      if (match) rows.push(['0.0.0.0 (local)', match[2], match[1], '—']);
      const process = line.match(/users:\(\("([^"]+)"/);
      if (match && process) rows[rows.length - 1][3] = process[1];
    } else {
      const match = line.match(/^(TCP|UDP)\s+\S+:(\d+)\s+\S+\s+(LISTEN|\S+)/i);
      if (match) rows.push([host || 'local', match[2], match[3], match[1].toLowerCase()]);
    }
  }
  if (!rows.length) throw new Error('No listening ports were found for the selected format.');
  return { stats: { Ports: rows.length, Format: detected }, table: { headers: ['Host', 'Port', 'State', 'Service'], rows } };
});
for (const [id, kind] of [['battery-runtime-calculator', 'Battery'], ['ups-runtime-calculator', 'UPS']]) {
  tools[id] = tool(kind === 'UPS' ? 'Estimate UPS runtime from load and battery capacity.' : 'Estimate battery runtime and required capacity from a load.', [choice('kind', 'Sizing mode', ['Runtime from capacity', 'Capacity needed for hours'], kind === 'Battery' ? 'Runtime from capacity' : 'Capacity needed for hours'), number('load', 'Load (watts)', 120, { min: 1, max: 100000 }), number('capacity', kind === 'UPS' ? 'Battery capacity (watt-hours)' : 'Battery capacity (watt-hours)', 500, { min: 1, max: 10000000 }), number('hours', 'Target hours', 4, { min: 0.1, max: 10000, step: 'any' }), choice('efficiency', 'Inverter efficiency', ['90%', '85%', '75%'])], ({ kind: mode, load, capacity, hours, efficiency }) => {
    const factor = Number(String(efficiency).replace(/%$/, '')) / 100;
    if (mode === 'Runtime from capacity') {
      const runtime = (capacity * factor) / load;
      return { stats: { 'Runtime (hours)': precision(runtime), 'Runtime (pretty)': runtime >= 1 ? runtime.toFixed(1) + ' h' : Math.round(runtime * 60) + ' min', 'Effective capacity (Wh)': Math.round(capacity * factor) } };
    }
    const needed = (load * hours) / factor;
    return { stats: { 'Capacity needed (Wh)': Math.round(needed), 'Capacity needed (Ah at 12 V)': precision(needed / 12), 'Capacity needed (Ah at 24 V)': precision(needed / 24), 'Capacity needed (Ah at 48 V)': precision(needed / 48) } };
  });
}
tools['raid-calculator'] = tool('Compute usable capacity and fault tolerance for common RAID levels.', [choice('level', 'RAID level', ['0', '1', '5', '6', '10']), number('drives', 'Data drives', 4, { min: 2, max: 64 }), number('size', 'Drive size (TB)', 4, { min: 0.1, max: 1000, step: 'any' }), number('spares', 'Hot spares', 0, { min: 0, max: 8 })], ({ level, drives, size, spares }) => {
  const errors = { 0: drives >= 2, 1: drives >= 2, 5: drives >= 3, 6: drives >= 4, 10: drives >= 4 && drives % 2 === 0 }[level];
  if (!errors) throw new Error(`RAID ${level} needs a different drive count.`);
  const usableDrives = { 0: drives, 1: 1, 5: drives - 1, 6: drives - 2, 10: drives / 2 }[level];
  const usable = usableDrives * size;
  const tolerance = { 0: 0, 1: drives - 1, 5: 1, 6: 2, 10: drives / 2 }[level];
  return { stats: { 'Usable capacity (TB)': precision(usable), 'Usable capacity (TiB)': precision(usable * 1e12 / 1099511627776), 'Drive failures tolerated': tolerance, 'Capacity efficiency': Math.round(usable / (drives * size) * 100) + '%', 'Total drives incl. spares': drives + spares } };
});
const commonPorts = [['22', 'ssh', 'SSH'], ['53', 'udp/tcp', 'DNS'], ['80', 'tcp', 'HTTP'], ['443', 'tcp', 'HTTPS'], ['445', 'tcp', 'SMB'], ['3000', 'tcp', 'Grafana and dev servers'], ['5432', 'tcp', 'PostgreSQL'], ['3306', 'tcp', 'MySQL'], ['6379', 'tcp', 'Redis'], ['8080', 'tcp', 'Alternate HTTP'], ['8443', 'tcp', 'Alternate HTTPS'], ['9000', 'tcp', 'Portainer agent and misc'], ['32400', 'tcp', 'Plex'], ['8123', 'tcp', 'Home Assistant'], ['6053', 'udp', 'Pi-hole DNS (custom)'], ['51820', 'udp', 'WireGuard'], ['25565', 'tcp', 'Minecraft Java']];
tools['common-ports-reference'] = tool('Look up common service ports on a LAN.', [field('query', 'Search port or service', 'ssh')], ({ query }) => {
  const needle = query.trim().toLowerCase();
  const rows = commonPorts.filter(([port, protocol, service]) => !needle || port.includes(needle) || protocol.includes(needle) || service.toLowerCase().includes(needle));
  return { stats: { Matches: rows.length }, table: { headers: ['Port', 'Protocol', 'Service'], rows }, text: rows.length ? undefined : 'No matches. Try a port number or a service name.' };
});
tools['wireguard-generator'] = tool('Generate a WireGuard server and peer config with fresh Curve25519 keys.', [field('endpoint', 'Server endpoint (host:port)', 'vpn.example.local:51820'), field('peerName', 'Peer name', 'laptop'), text('peerAllowed', 'Peer AllowedIPs', '0.0.0.0/0, ::/0'), field('dns', 'Peer DNS (optional)', '1.1.1.1'), field('peerSubnet', 'Peer address', '10.8.0.2/32')], async ({ endpoint, peerName, peerAllowed, dns, peerSubnet }) => {
  const { x25519 } = await import('@noble/curves/ed25519.js');
  const serverPrivate = crypto.getRandomValues(new Uint8Array(32));
  const peerPrivate = crypto.getRandomValues(new Uint8Array(32));
  const listenPort = endpoint.trim().split(':').pop() || '51820';
  const server = `[Interface]\nPrivateKey = ${toBase64(serverPrivate)}\nAddress = 10.8.0.1/24\nListenPort = ${listenPort}\n\n# ${peerName}\n[Peer]\nPublicKey = ${toBase64(x25519.scalarMultBase(peerPrivate))}\nAllowedIPs = ${peerSubnet}`;
  const peer = `[Interface]\nPrivateKey = ${toBase64(peerPrivate)}\nAddress = ${peerSubnet}${dns.trim() ? `\nDNS = ${dns.trim()}` : ''}\n\n[Peer]\nPublicKey = ${toBase64(x25519.scalarMultBase(serverPrivate))}\nEndpoint = ${endpoint.trim()}\nAllowedIPs = ${peerAllowed.trim() || '0.0.0.0/0, ::/0'}\nPersistentKeepalive = 25`;
  return { stats: { Peers: 1 }, text: `# wg0.conf (server)\n${server}\n\n# ${peerName}.conf (peer)\n${peer}` };
});
tools['fail2ban-builder'] = tool('Build a fail2ban jail.local for common services with ban thresholds.', [choice('service', 'Service', ['sshd', 'nginx-http-auth', 'nginx-limit-req', 'apache-auth', 'postfix']), number('maxretry', 'Max retries before ban', 5, { min: 1, max: 1000 }), number('findtime', 'Find time window (seconds)', 600, { min: 1, max: 31536000 }), number('bantime', 'Ban time (seconds, -1 = permanent)', 3600, { min: -1, max: 31536000 }), field('ignoreip', 'Ignore IP list', '127.0.0.1/8 ::1')], ({ service, maxretry, findtime, bantime, ignoreip }) => {
  const services = { sshd: ['ssh', 'sshd', '/var/log/auth.log'], 'nginx-http-auth': ['http,https', 'nginx-http-auth', '/var/log/nginx/error.log'], 'nginx-limit-req': ['http,https', 'nginx-limit-req', '/var/log/nginx/error.log'], 'apache-auth': ['http,https', 'apache-auth', '/var/log/apache2/error_log'], postfix: ['smtp', 'postfix-sasl', '/var/log/mail.log'] };
  const [port, filter, logpath] = services[service];
  const config = `[DEFAULT]\nignoreip = ${ignoreip.trim()}\nbantime = ${bantime}\nfindtime = ${findtime}\nmaxretry = ${maxretry}\n\n[${service}]\nenabled = true\nport = ${port}\nfilter = ${filter}\nlogpath = ${logpath}\nmaxretry = ${maxretry}`;
  return { stats: { Service: service }, text: config };
});
tools['ufw-builder'] = tool('Build a UFW firewall script from a rule list and default policies.', [text('rules', 'Allow rules, one per line (port or port/proto)', '22/tcp\n80/tcp\n443/tcp'), choice('incoming', 'Default incoming', ['deny', 'allow', 'reject']), choice('outgoing', 'Default outgoing', ['allow', 'deny']), toggle('logging', 'Enable logging', true)], ({ rules, incoming, outgoing, logging }) => {
  // A rule may also be typed as the complete command, with or without sudo.
  const list = lines(rules).map(line => shellSplit(line)).filter(words => words.length).map(words => {
    const at = words[0] === 'sudo' ? 1 : 0, whole = words[at] === 'ufw', rule = whole ? words.slice(at + 1) : words;
    return [...(whole || /^(?:allow|deny|reject|limit|route|insert|prepend|delete)$/.test(rule[0]) && rule.length > 1 ? [] : ['allow']), ...rule].map(shellQuote).join(' ');
  }).filter(Boolean);
  const out = [`ufw default ${incoming} incoming`, `ufw default ${outgoing} outgoing`, ...list.map(rule => `ufw ${rule}`), ...(logging ? ['ufw logging on'] : []), 'ufw --force enable', 'ufw status verbose'];
  return { stats: { Rules: list.length }, text: out.join('\n') };
});
tools['rsync-builder'] = tool('Build an rsync command from source, destination, and sync options.', [field('source', 'Source path', '/home/ada/documents/'), field('dest', 'Destination user@host:/path', 'ada@nas.local:/volume1/backup/documents/'), toggle('archive', 'Archive mode (-a)', true), toggle('compress', 'Compress (-z)', true), toggle('delete', 'Delete extraneous files (--delete)', false), toggle('progress', 'Progress (--progress)', true), toggle('dryRun', 'Dry run (-n)', false), number('bwlimit', 'Bandwidth limit (KB/s, 0 = none)', 0, { min: 0, max: 1024000 })], ({ source, dest, archive, compress, delete: del, progress, dryRun, bwlimit }) => {
  if (!source.trim() || !dest.trim()) throw new Error('Enter a source path and a destination.');
  const host = /^(?:[^/:]*@)?\[[^\]/]*\]:|^(?!rsync:\/\/)[^/:]+:/i, places = pathWords(dest.trim());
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
tools['url-status-batch'] = tool('Check a list of URLs in parallel and report reachability and response time. Browsers hide cross-origin status codes, so those show as reachable only.', [text('urls', 'URLs, one per line', 'http://127.0.0.1:8091/healthz'), number('timeout', 'Timeout per URL (seconds)', 5, { min: 1, max: 60 })], async ({ urls, timeout }) => {
  const list = lines(urls).map(line => line.trim()).filter(Boolean);
  const rows = await Promise.all(list.map(async url => {
    const started = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout * 1000);
    try {
      const response = await fetch(url, { mode: 'no-cors', signal: controller.signal, redirect: 'follow' });
      return [url, response.type === 'opaque' ? 'Reachable (status hidden)' : String(response.status), Math.round(performance.now() - started)];
    } catch { return [url, 'Unreachable', Math.round(performance.now() - started)]; }
    finally { clearTimeout(timer); }
  }));
  const reachable = rows.filter(row => row[1] !== 'Unreachable').length;
  return { stats: { URLs: list.length, Reachable: reachable }, table: { headers: ['URL', 'Status', 'Time (ms)'], rows } };
});


