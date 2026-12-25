// The home lab generators and checkers: WireGuard, DNS zones, systemd units, alert rules, Compose, Dockerfile and Ansible.
// OnCalendar values and units are compared with systemd-analyze, keys with node:crypto.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { domainToASCII } from 'node:url';
import { test } from 'node:test';
import { parse } from 'yaml';
import { calendarFault } from '../../src/shared/readers.js';
import { tools } from '../../src/tools/homelab.js';

const run = async (id, values = {}) => tools[id].run({ ...Object.fromEntries(tools[id].fields.map((field) => [field.id, field.value])), ...values });
const file = async (result, name) => {
  const found = result.files.find((item) => item.name === name);
  assert.ok(found, `${name} is not among ${result.files.map((item) => item.name)}`);
  return found.blob.text();
};
const all = (text, name) => [...text.matchAll(new RegExp(`^${name} = (.*)$`, 'gm'))].map((match) => match[1]);
const systemd = spawnSync('systemd-analyze', ['--version']).status === 0;

// --- WireGuard Generator ---
const serverAddress = async (values) => all(await file(await run('wireguard-generator', values), 'wg0.conf'), 'Address')[0];
test('u-homelab 1 the WireGuard server gets an address in the network of the peer', async () => {
  for (const [values, expected] of [
    [{}, '10.8.0.1/24'],
    [{ peerSubnet: '10.9.0.5/32', peerAllowed: '10.9.0.0/24' }, '10.9.0.1/24'],
    [{ peerSubnet: '10.9.0.5' }, '10.9.0.1/24'],
    [{ peerSubnet: '10.8.0.1/32' }, '10.8.0.2/24'],
    [{ peerSubnet: 'fd00:1::2/128', peerAllowed: 'fd00:1::/64' }, 'fd00:1::1/64'],
    [{ peerSubnet: '10.7.3.9/16' }, '10.7.0.1/16'],
    [{ peerSubnet: '10.8.0.70/32', peerAllowed: '10.8.0.64/26' }, '10.8.0.65/26'],
    // A whole private range in AllowedIPs is not the network of the tunnel.
    [{ peerSubnet: '10.9.1.5/32', peerAllowed: '10.0.0.0/8' }, '10.9.1.1/24'],
    [{ peerSubnet: '10.9.0.5/32', peerAllowed: '10.9.0.254/32, 192.168.1.0/24' }, '10.9.0.254/24'],
    [{ peerSubnet: '10.8.0.0/31' }, '10.8.0.1/31'],
    [{ peerSubnet: '10.8.0.2/24, fd00::1/64' }, '10.8.0.1/24, fd00::2/64'],
    [{ peerSubnet: '10.8.0.1/32, 10.8.0.2/32, 192.168.5.0/24' }, '10.8.0.3/24'],
    [{ serverAddress: '10.8.0.254' }, '10.8.0.254/24'],
    [{ peerSubnet: '10.8.5.2/32', serverAddress: '10.8.0.1/16' }, '10.8.0.1/16'],
    // A recipe of version 1.1.0 does not have the field.
    [{ serverAddress: undefined }, '10.8.0.1/24'],
  ]) assert.equal(await serverAddress(values), expected, JSON.stringify(values));
});
test('u-homelab 1 addresses that cannot work together are refused or named', async () => {
  for (const [values, message] of [
    [{ serverAddress: '10.8.0.2/24' }, /server and the peer both have the address 10\.8\.0\.2/],
    [{ peerSubnet: 'fd00::2/128', serverAddress: 'fd00:0:0::2/64' }, /both have the address fd00::2/],
    [{ serverAddress: '10.8.0.0/24' }, /is a whole network\. .*10\.8\.0\.1\/24/],
    [{ peerSubnet: 'fd00::2/128', serverAddress: '10.8.0.1/24' }, /only an IPv4 address and the peer only an IPv6/],
    [{ serverAddress: '10.8.0' }, /Server address: /],
    [{ peerSubnet: '10.8.0.1/30, 10.8.0.2/30' }, /10\.8\.0\.0\/30 has no address left/],
  ]) await assert.rejects(run('wireguard-generator', values), message, JSON.stringify(values));
  assert.match((await run('wireguard-generator', { peerAllowed: '192.168.1.0/24' })).notes.join(' '), /AllowedIPs does not hold 10\.8\.0\.1/);
  assert.doesNotMatch((await run('wireguard-generator', { peerAllowed: '10.8.0.0/24' })).notes.join(' '), /does not hold/);
});
test('u-homelab 2 WireGuard gives one file for each side, and the text is the config of the peer', async () => {
  const result = await run('wireguard-generator', { peerName: 'laptop' });
  const server = await file(result, 'wg0.conf'), peer = await file(result, 'laptop.conf');
  assert.equal(result.text, peer);
  for (const config of [server, peer]) assert.deepEqual([config.match(/^\[Interface\]$/gm).length, config.match(/^\[Peer\]$/gm).length], [1, 1]);
  const [key] = all(server, 'PrivateKey');
  assert.ok(!result.text.includes(key));
  assert.ok(result.html.includes(key));
  const publicOf = (secret) => createPublicKey(createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), Buffer.from(secret, 'base64')]), format: 'der', type: 'pkcs8' })).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
  assert.deepEqual([publicOf(key), publicOf(all(peer, 'PrivateKey')[0])], [all(peer, 'PublicKey')[0], all(server, 'PublicKey')[0]]);
});
test('u-homelab 2 the file of the peer has a name that wg-quick takes', async () => {
  const name = async (peerName) => (await run('wireguard-generator', { peerName })).files[1].name;
  for (const [typed, expected] of [['laptop', 'laptop.conf'], ['Büro PC', 'Buro-PC.conf'], ['mikes-macbook-pro-2024', 'mikes-macbook-p.conf'], ['', 'peer.conf'], ['WG0', 'wg0-peer.conf'], ['../x', 'x.conf'], ['电脑', 'peer.conf']]) {
    assert.equal(await name(typed), expected, typed);
    assert.match(expected, /^[\w=+.-]{1,15}\.conf$/);
  }
  assert.match((await run('wireguard-generator', { peerName: '<img src=x>' })).html, /# &lt;img src=x>/);
});

// --- DNS Zone Builder ---
test('u-homelab 3 names in other scripts are written as DNS servers read them', async () => {
  const wanted = domainToASCII('bücher.example') + '.';
  const line = async (values) => (await run('dns-zone-builder', values)).text.trim();
  assert.equal(await line({ name: 'bücher.example' }), `${wanted} 3600 IN A 192.168.1.20`);
  assert.equal(await line({ type: 'CNAME', name: '*.bücher.example', value: 'bücher.example' }), `*.${wanted} 3600 IN CNAME ${wanted}`);
  assert.equal(await line({ type: 'MX', name: '@', value: 'bücher.example' }), `@ 3600 IN MX 10 ${wanted}`);
  assert.equal(await line({ type: 'SRV', name: '_sip._tcp.bücher.example', value: '5 5060 bücher.example' }), `_sip._tcp.${wanted} 3600 IN SRV 10 5 5060 ${wanted}`);
  assert.equal(await line({ type: 'PTR', name: '192.168.1.20', value: 'bücher.example' }), `20.1.168.192.in-addr.arpa. 3600 IN PTR ${wanted}`);
  // Text is not a name.
  assert.match(await line({ type: 'TXT', name: 'münchen', value: 'app' }), /^xn--mnchen-3ya 3600 IN TXT "app"$/);
  await assert.rejects(line({ name: 'bü/cher.example' }), /cannot be part of a host name/);
});

// --- Systemd Unit Generator ---
const calendars = ['daily', 'Weekly', 'semi-annually', 'daily UTC', 'daily Europe/Berlin', 'Mon', 'Mon,Fri 9:00', 'Mon..Fri 09:00', '*:0/15', '0/2:00', '*-*-1/2', '*-*~3', '12-24', '2030-1-1', '30-1-1', '9:00:0.5', '@1395716396', '*-*-1..7 8:0', '*-*', '2024/2-*-*', '1..3/5:00', '*-*-01,15 *:*', '9:00 EST5EDT', 'mon  *-*-*  02:30:00 utc',
  'fortnightly', 'daily +01:00', 'daily europe/berlin', 'Mon, Fri 9:00', 'Fri..Mon', '9', '*/2:00', '*:*/5', '*-13-1', '*-*-32', '24:00', '9:60', '*-*-* 9am', 'every day', '0 6 * * *', '*/5 * * * 1-5', '@daily', '*-*-7..1', '2030', '*-*-*T9:00', '9:00 PST', '9:00 Mars/Base', 'daily 9:00', 'Mon Tue', '*', '*-*-01,', '0/0:00', '0/70:00', '5/23:00', '1:2:3:4', '1-2-3-4'];
test('u-homelab 4 OnCalendar values are read as systemd reads them', { skip: !systemd && 'systemd-analyze is not installed' }, () => {
  for (const value of calendars) {
    const { status } = spawnSync('systemd-analyze', ['calendar', '--iterations=0', '--', value], { env: { ...process.env, LC_ALL: 'C' } });
    assert.equal(calendarFault(value) === '', status === 0, `${value}: ${calendarFault(value)}`);
  }
});
test('u-homelab 4 a timer or folder that systemd refuses is an error', async () => {
  const unit = (values) => run('systemd-unit-generator', values);
  assert.equal(calendarFault('Mon *-*-* 02:30'), '');
  for (const value of ['0 6 * * *', '*/5 * * * 1-5', '0 6 * * MON', '@daily']) await assert.rejects(unit({ timer: true, onCalendar: value }), /written for cron\. Cron to Systemd Translator/, value);
  await assert.rejects(unit({ timer: true, onCalendar: '*/2:00' }), /writes "every 2" as 0\/2/);
  // Without the timer the field is not used.
  assert.equal((await unit({ onCalendar: '0 6 * * *' })).files.length, 1);
  await assert.rejects(unit({ workdir: 'srv/app' }), /"srv\/app" in Working directory is not a full path.*such as \/srv\/app\./);
  for (const workdir of ['~/app', '$HOME', './app', '-srv', '%n', '~root']) await assert.rejects(unit({ workdir }), /not a full path/, workdir);
  await assert.rejects(unit({ workdir: '/srv/../x' }), /without "\.\."/);
  for (const exec of ['~/bin/app', 'srv/app --x', './run', '-bin/x']) await assert.rejects(unit({ exec }), /ExecStart is not a full path/, exec);
  assert.match((await unit({ workdir: '"/srv/my app"' })).text, /^WorkingDirectory=\/srv\/my app$/m);
  // The translator writes two lines for some cron expressions.
  const two = await file(await unit({ timer: true, onCalendar: 'OnCalendar=*-*-1 9:0 OnCalendar=Mon *-*-* 9:0' }), 'myapp.timer');
  assert.match(two, /\[Timer\]\nOnCalendar=\*-\*-1 9:0\nOnCalendar=Mon \*-\*-\* 9:0\nPersistent=true\n/);
});
test('u-homelab 4 systemd takes the units that are written', { skip: !systemd && 'systemd-analyze is not installed' }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'localkit-units-'));
  try {
    for (const [index, values] of [{ workdir: '~' }, { workdir: '' }, { workdir: '-/srv/lk' }, { workdir: '%h/app' }, { workdir: '%S/app' }, { exec: 'true --x' }, { exec: '-"/usr/bin/true" x' }, { onCalendar: 'Mon..Fri 6:00' }].entries()) {
      const name = `lk-homelab-${index}`, result = await run('systemd-unit-generator', { name, exec: '/usr/bin/true', user: 'root', workdir: '/', timer: true, ...values });
      for (const item of result.files) writeFileSync(join(folder, item.name), await item.blob.text());
      const { stdout, stderr } = spawnSync('systemd-analyze', ['verify', '--man=no', join(folder, `${name}.timer`)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
      assert.doesNotMatch(stdout + stderr, new RegExp(`${name}.*(?:not absolute|Failed to parse|bad unit|Refusing|valid executable)`), JSON.stringify(values));
    }
  } finally { rmSync(folder, { recursive: true }); }
});

// --- Alert Rules Validator ---
const issues = async (input) => {
  const { text, stats } = await run('alertmanager-rules-validator', { input });
  const found = text.split('\n').slice(1);
  assert.equal(stats.Issues, found.length);
  return found;
};
const rules = (body, group = '') => `groups:\n  - name: g\n${group}    rules:\n${body}`;
test('u-homelab 5 alerts with one name and different labels are no duplicates', async () => {
  const alert = (labels, expr = 'disk > 80') => `      - {alert: DiskFull, expr: "${expr}", labels: ${labels}}\n`;
  assert.deepEqual(await issues(rules(alert('{severity: warning}') + alert('{severity: critical}', 'disk > 95'))), []);
  const twice = ['- DiskFull: An earlier rule has the same name and the same labels.'];
  assert.deepEqual(await issues(rules(alert('{severity: page, team: "1"}') + alert('{team: 1, severity: page}', 'disk > 95'))), twice);
  assert.deepEqual(await issues(rules(alert('{severity: page}')) + '  - name: h\n    rules:\n' + alert('{severity: page}')), twice);
  assert.deepEqual(await issues(rules('      - {record: r, expr: a}\n      - {record: r, expr: b, labels: {x: y}}\n      - {record: r, expr: c}\n')), ['- r: An earlier rule has the same name and the same labels.']);
});
test('u-homelab 5 unknown fields and wrong durations are named', async () => {
  const found = await issues(rules('      - alert: A\n        exp: 1\n        expr: up\n        for: 5 minutes\n        keep_firing_for: 90\n        labels: {severity: page}\n', '    interval: 5 minutes\n    evaluate: 1\n') + 'version: 3\n');
  assert.deepEqual(found, [
    '- File: Prometheus does not know the field "version" here and does not load a file with it.',
    '- g: Prometheus does not know the field "evaluate" here and does not load a file with it.',
    '- g: "5 minutes" of the field "interval" is not a Prometheus duration. Write it such as 30s, 5m or 1h30m.',
    '- A: Prometheus does not know the field "exp" here and does not load a file with it.',
    '- A: "5 minutes" of the field "for" is not a Prometheus duration. Write it such as 30s, 5m or 1h30m.',
    '- A: "90" of the field "keep_firing_for" is not a Prometheus duration. Write it such as 30s, 5m or 1h30m.',
  ]);
  const good = '      - alert: A\n        expr: up\n        for: 1h30m\n        keep_firing_for: 0\n        labels: {severity: page}\n        annotations: {summary: x}\n      - alert: B\n        expr: up\n        for:\n        labels: {severity: page}\n';
  assert.deepEqual(await issues(rules(good, '    interval: 500ms\n    query_offset: 0s\n    limit: 10\n    labels: {a: b}\n')), []);
  assert.deepEqual(await issues(rules('      - {record: r, expr: a, for: 5m}\n')), ['- r: A recording rule cannot have the field "for".']);
});

// --- Docker Run Builder, Compose Generator ---
test('u-homelab 7 compose.yaml names the container as run.sh does', async () => {
  for (const id of ['docker-run-builder', 'compose-generator']) {
    const service = async (values) => parse(await file(await run(id, values), 'compose.yaml')).services;
    assert.equal((await service({ name: 'web' })).web.container_name, 'web', id);
    assert.equal((await service({ name: '123' }))['123'].container_name, '123', id);
    assert.ok(!('container_name' in (await service({ name: '' })).app), id);
    // The last --name counts for docker run.
    assert.equal((await service({ name: 'web', extra: '--name=other' })).web.container_name, 'other', id);
    await assert.rejects(run(id, { name: 'w' }), /two or more letters/);
  }
});

// --- UFW Builder ---
test('u-homelab 8 several ports without a protocol are refused', async () => {
  for (const rules of ['22/tcp\n8000:8010', '22/tcp\n80,443']) await assert.rejects(run('ufw-builder', { rules }), /Line 2: ufw needs a protocol for several ports\. Write \S+\/tcp or \S+\/udp\./);
});

// --- Dockerfile Generator ---
const docker = async (values) => (await run('dockerfile-generator', values)).text.trim().split('\n');
test('u-homelab 9 without COPY before the install step the files are copied behind it', async () => {
  assert.deepEqual((await docker({ copyAll: false })).slice(1, 5), ['WORKDIR /app', 'COPY package*.json ./', 'RUN npm ci --omit=dev', 'COPY . .']);
  assert.deepEqual((await docker({})).slice(1, 4), ['WORKDIR /app', 'COPY . .', 'RUN npm ci --omit=dev']);
  assert.deepEqual((await docker({ copyAll: false, install: '' })).slice(1, 3), ['WORKDIR /app', 'COPY . .']);
  const copied = async (install) => { const list = await docker({ copyAll: false, install }), at = list.indexOf('RUN ' + install); assert.equal(list[at + 1], 'COPY . .'); return list.slice(2, at).map((line) => line.slice(5)); };
  for (const [install, expected] of [
    ['yarn --frozen-lockfile', ['package.json yarn.lock* .yarnrc.yml* ./']],
    ['corepack enable && pnpm install --prod', ['package.json pnpm-lock.yaml* pnpm-workspace.yaml* ./']],
    ['pip install --no-cache-dir -r requirements.txt', ['requirements.txt ./']],
    ['python -m pip install -r requirements/prod.txt -c ./limits.txt', ['requirements/prod.txt requirements/prod.txt', 'limits.txt ./']],
    ['go mod download', ['go.mod go.sum* ./']],
    ['apk add --no-cache yarn npm', []],
    ['npm install -g pm2', []],
    ['apt-get update && NODE_ENV=production npm ci', ['package*.json ./']],
  ]) assert.deepEqual(await copied(install), expected, install);
  assert.match((await run('dockerfile-generator', { copyAll: false, install: 'make' })).notes.join(' '), /finds none of your files/);
});
test('u-homelab 10 CMD is an array with double quotes or a shell command', async () => {
  const cmd = async (typed) => (await docker({ cmd: typed })).at(-1);
  for (const typed of ["['node','server.js']", "[ 'node', \"server.js\", ]", '[“node”, “server.js”]', '[‘node’,‘server.js’]', '["node", "server.js"]']) assert.equal(await cmd(typed), 'CMD ["node","server.js"]', typed);
  assert.equal(await cmd(String.raw`['sh','-c','echo "a" it\'s, ok']`), String.raw`CMD ["sh","-c","echo \"a\" it's, ok"]`);
  assert.equal(await cmd('["sleep", 5]'), 'CMD ["sleep","5"]');
  assert.equal(await cmd("[ 'node' ]"), 'CMD ["node"]');
  // Commands for a shell stay as they are.
  for (const typed of ['node server.js', '[ -f /x ] && node a.js', '[[ -f /x ]] || exit 1']) assert.equal(await cmd(typed), 'CMD ' + typed);
  for (const typed of ['[node, server.js]', '["node","server.js"', "['node' 'x']", '["a", null]']) await assert.rejects(cmd(typed), /not a complete JSON array/, typed);
  assert.match((await run('dockerfile-generator', { cmd: "['node']" })).notes.join(' '), /double quotes/);
  assert.equal((await run('dockerfile-generator')).notes.length, 1);
});

// --- Ansible Inventory Builder ---
test('u-homelab 11 the name of a group has no spaces', async () => {
  const result = await run('ansible-inventory-builder', { input: 'web servers: web1,web2\nweb_servers: web3\n[db]: db1' });
  const inventory = await file(result, 'inventory.ini');
  // The section pattern of Ansible's INI plugin
  for (const line of inventory.split('\n').filter((line) => line.startsWith('['))) assert.match(line, /^\[([^:\]\s]+)(?::(\w+))?\]\s*(?:#.*)?$/);
  assert.equal(inventory, '[web_servers]\nweb1\nweb2\nweb3\n\n[db]\ndb1\n');
  assert.deepEqual(Object.keys(parse(await file(result, 'inventory.yml'))), ['web_servers', 'db']);
  assert.equal(result.notes.length, 1);
  assert.match(result.notes[0], /^Line 1: the group "web servers" is written as web_servers/);
});
