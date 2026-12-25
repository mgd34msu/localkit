// The home lab generators and checkers: WireGuard, DNS zones, systemd units, alert rules, Compose, Dockerfile and Ansible.
// OnCalendar values and units are compared with systemd-analyze, keys with node:crypto.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
test('homelab c1 of several addresses in AllowedIPs the server gets the first usable one, or the choice is named', async () => {
  const named = /names several addresses in/;
  for (const [values, expected, several] of [
    [{ peerAllowed: '10.8.0.7/32, 10.8.0.1/32' }, '10.8.0.1/24', false],
    [{ peerAllowed: '10.8.0.7/32, 10.8.0.9' }, '10.8.0.7/24', true],
    [{ peerAllowed: '10.8.0.7/32, 10.8.0.7' }, '10.8.0.7/24', false],
    [{ peerAllowed: '10.8.0.2/32, 10.8.0.7/32' }, '10.8.0.7/24', false],
    [{ peerAllowed: '10.8.0.7/32, 10.8.0.9/32', serverAddress: '10.8.0.9' }, '10.8.0.9/24', false],
    [{ peerSubnet: 'fd00::2/128', peerAllowed: 'fd00::9/128, fd00::1/128' }, 'fd00::1/64', false],
    // The first and last address of a network belong to no computer.
    [{ peerAllowed: '10.8.0.255/32, 192.168.1.0/24' }, '10.8.0.1/24', false],
    [{ peerAllowed: '10.8.0.0/32, 10.8.0.9/32' }, '10.8.0.9/24', false],
    [{ peerSubnet: '10.8.0.0/31', peerAllowed: '10.8.0.1/32' }, '10.8.0.1/31', false],
  ]) {
    const result = await run('wireguard-generator', values), notes = result.notes.join(' ');
    assert.equal(all(await file(result, 'wg0.conf'), 'Address')[0], expected, JSON.stringify(values));
    assert.equal(named.test(notes), several, notes);
  }
  assert.match((await run('wireguard-generator', { peerAllowed: '10.8.0.7/32, 10.8.0.9' })).notes.join(' '), /in 10\.8\.0\.0\/24\. The server got 10\.8\.0\.7\. .*Server address/);
});
test('homelab c1 a prefix length that reaches into the internet is refused', async () => {
  for (const [values, message] of [
    [{ peerSubnet: '10.8.0.2/0' }, /^Error: Peer address: 10\.8\.0\.2\/0 .* such as 10\.8\.0\.2\/32\./],
    [{ peerSubnet: '10.8.0.2/1', serverAddress: '10.8.0.1/24' }, /Peer address: 10\.8\.0\.2\/1 /],
    [{ peerSubnet: '0.0.0.0/0' }, /such as 10\.8\.0\.2\/32\./],
    [{ peerSubnet: 'fd00::2/0' }, /such as fd00::2\/128\./],
    [{ serverAddress: '10.8.0.1/0' }, /Server address: 10\.8\.0\.1\/0 .* such as 10\.8\.0\.1\/24\./],
  ]) await assert.rejects(run('wireguard-generator', values), message, JSON.stringify(values));
  assert.equal(await serverAddress({ peerSubnet: '10.8.0.2/8' }), '10.0.0.1/8');
  // A peer may route everything next to its own address.
  assert.equal(await serverAddress({ peerSubnet: '10.8.0.2/32, 0.0.0.0/0' }), '10.8.0.1/24');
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
  const reason = async (peerName) => (await run('wireguard-generator', { peerName })).notes.filter((note) => note.startsWith('The file of the peer')).join();
  assert.equal(await reason('wg0'), 'The file of the peer is named wg0-peer.conf, because wg0.conf is the file of the server.');
  assert.match(await reason('Büro PC'), /named Buro-PC\.conf, because wg-quick takes only names of up to 15/);
  assert.equal(await reason('laptop'), '');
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
test('homelab c2 WireGuard gets names in other scripts as DNS servers read them', async () => {
  const wanted = domainToASCII('bücher.example'), peer = async (values) => (await run('wireguard-generator', values)).text;
  const text = await peer({ endpoint: 'vpn.bücher.example:51820', dns: '1.1.1.1, bücher.example fd00::1' });
  assert.deepEqual([all(text, 'Endpoint')[0], all(text, 'DNS')[0]], [`vpn.${wanted}:51820`, `1.1.1.1, ${wanted}, fd00::1`]);
  for (const endpoint of ['vpn.example.com:443', '192.0.2.1:51820', '[2001:db8::1]:51820']) assert.equal(all(await peer({ endpoint }), 'Endpoint')[0], endpoint);
});

// --- Systemd Unit Generator ---
const calendars = ['daily', 'Weekly', 'semi-annually', 'daily UTC', 'daily Europe/Berlin', 'Mon', 'Mon,Fri 9:00', 'Mon..Fri 09:00', '*:0/15', '0/2:00', '*-*-1/2', '*-*~3', '12-24', '2030-1-1', '30-1-1', '9:00:0.5', '@1395716396', '*-*-1..7 8:0', '*-*~10..30/17', '*-*~5,24', '*-*~3,25,3', '*:59..60/7', '*:5..5', '*:*:1..2', '*:*:56..56.9999999', '12..13/12-*', '*-*', '2024/2-*-*', '1..3/5:00', '*-*-01,15 *:*', '9:00 EST5EDT', 'mon  *-*-*  02:30:00 utc',
  '*-*~27,11', '*-*~1,2,23', '*-*~11~28..28,2', '*:*:55..55', '*:*:10..10.5', '*:*:59.9999999', '*-*~10..30', '*:59..60',
  'fortnightly', 'daily +01:00', 'daily europe/berlin', 'daily Europe/berlin', '9:00 US/eastern', '9:00 Etc/Gmt+5', '9:00 America/Port_Of_Spain', '9:00 America/Port_of_Spain', '9:00 US/Eastern', '9:00 Etc/GMT+5', '9:00 Antarctica/McMurdo', '9:00 pst', 'Mon, Fri 9:00', 'Fri..Mon', '9', '*/2:00', '*:*/5', '*-13-1', '*-*-32', '24:00', '9:60', '*-*-* 9am', 'every day', '0 6 * * *', '*/5 * * * 1-5', '@daily', '*-*-7..1', '2030', '*-*-*T9:00', '9:00 PST', '9:00 Mars/Base', 'daily 9:00', 'Mon Tue', '*', '*-*-01,', '0/0:00', '0/70:00', '5/23:00', '1:2:3:4', '1-2-3-4'];
const zones = '/usr/share/zoneinfo';
// A zone that LocalKit knows and this computer has no file for. Debian keeps former names such as US/Eastern in a package of its own.
const missingZone = (value) => { const zone = value.split(' ').at(-1); return /^[A-Z]/.test(zone) && calendarFault(`daily ${zone}`) === '' && !existsSync(join(zones, zone)); };
test('u-homelab 4 OnCalendar values are read as systemd reads them', { skip: !systemd && 'systemd-analyze is not installed' }, () => {
  for (const value of calendars.filter((value) => !missingZone(value))) {
    const { status } = spawnSync('systemd-analyze', ['calendar', '--iterations=0', '--', value], { env: { ...process.env, LC_ALL: 'C' } });
    assert.equal(calendarFault(value) === '', status === 0, `${value}: ${calendarFault(value)}`);
  }
});
test('homelab c1 a time zone needs the capital letters of its file, and the message gives them', { skip: !existsSync(zones) && 'there is no time zone database' }, () => {
  assert.match(calendarFault('daily Europe/berlin'), /"Europe\/berlin" .*Europe\/Berlin\.$/);
  assert.match(calendarFault('daily Mars/Base'), /is no time zone/);
  const names = readdirSync(zones, { recursive: true }).filter((name) => !/^(?:posix|right)\//.test(name) && !/^(?:Factory|posixrules|localtime)$/.test(name) && statSync(join(zones, name)).isFile() && readFileSync(join(zones, name)).toString('latin1', 0, 4) === 'TZif');
  assert.ok(names.length > 300);
  let checked = 0;
  for (const name of names) {
    // The time zones that an older engine does not have yet
    if (/is no time zone/.test(calendarFault(`daily ${name}`))) continue;
    checked++;
    assert.equal(calendarFault(`daily ${name}`), '');
    const small = name.toLowerCase(), capital = name.toUpperCase();
    if (!/^utc$/.test(small)) assert.ok(calendarFault(`daily ${small}`).endsWith(` ${name}.`), calendarFault(`daily ${small}`));
    if (name !== capital) assert.ok(calendarFault(`daily ${capital}`).endsWith(` ${name}.`), name);
  }
  assert.ok(checked > names.length - 5, `${names.length - checked} zones are not known`);
});
test('a former name of a time zone in a timer is named with the present one, because Debian and Ubuntu may lack it', async () => {
  const notes = async (onCalendar) => (await run('systemd-unit-generator', { timer: true, onCalendar })).notes;
  assert.deepEqual(await notes('9:00 US/Eastern'), ['US/Eastern is a former name of America/New_York. Debian and Ubuntu leave out many former names, and there the timer does not start. Write America/New_York, or install the package tzdata-legacy.']);
  assert.match((await notes('OnCalendar=daily Europe/Kiev\nOnCalendar=Mon Europe/Kiev')).join(), /^Europe\/Kiev is a former name of Europe\/Kyiv\.[^/]+Write Europe\/Kyiv, or/);
  for (const value of ['daily', 'Mon', 'Mon 9:00', '9:00 UTC', '9:00 GMT', '9:00 Etc/GMT+5', '9:00 Etc/UTC', 'daily Europe/Berlin', 'daily America/New_York']) assert.deepEqual(await notes(value), [], value);
  assert.deepEqual((await run('systemd-unit-generator', { onCalendar: '9:00 US/Eastern' })).notes, []);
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
  // Only the instance of a template can hold a full path.
  for (const name of ['app', 'app@web', 'web@']) await (name === 'web@' ? unit({ name, workdir: '-%I/public' }) : assert.rejects(unit({ name, workdir: '%I' }), /not a full path/, name));
  await assert.rejects(unit({ name: 'app@', workdir: '%i' }), /not a full path/);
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
    for (const [index, values] of [{ workdir: '~' }, { workdir: '' }, { workdir: '-/srv/lk' }, { workdir: '%h/app' }, { workdir: '%S/app' }, { workdir: '%I', instance: '-usr-share' }, { exec: 'true --x' }, { exec: '-"/usr/bin/true" x' }, { onCalendar: 'Mon..Fri 6:00' }].entries()) {
      const { instance = '', ...fields } = values, name = `lk-homelab-${index}${instance && '@'}`, result = await run('systemd-unit-generator', { name, exec: '/usr/bin/true', user: 'root', workdir: '/', timer: true, ...fields });
      for (const item of result.files) writeFileSync(join(folder, item.name), await item.blob.text());
      const { stdout, stderr } = spawnSync('systemd-analyze', ['verify', '--man=no', join(folder, `${name}${instance}.timer`)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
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

test('variables such as $TAG and ${PORT:-8080} in Image, Ports and Volumes stay variables, in the command and in the Compose file', async () => {
  const builds = async (values) => {
    const { files, note = '' } = await run('compose-generator', { name: 'web', image: 'nginx', ports: '', volumes: '', env: '', ...values }), { web } = parse(files[0].text ?? await files[0].blob.text()).services;
    return [[web.image, ...web.ports ?? [], ...web.volumes ?? []].join(' '), (await files[1].blob.text()).trim().replace('docker run -d --name web ', ''), note];
  };
  for (const [values, compose, command] of [
    [{ image: 'nginx:${TAG:-1.27}', ports: '${PORT:-8080}:80' }, 'nginx:${TAG:-1.27} ${PORT:-8080}:80', '-p "${PORT:-8080}":80 nginx:"${TAG:-1.27}"'],
    [{ ports: '$PORT:80, ${P:-9}080:80/${PROTO:-tcp}\n${IP:-127.0.0.1}:443:443' }, 'nginx ${PORT}:80 ${P:-9}080:80/${PROTO:-tcp} ${IP:-127.0.0.1}:443:443', '-p "$PORT":80 -p "${P:-9}"080:80/"${PROTO:-tcp}" -p "${IP:-127.0.0.1}":443:443 nginx'],
    [{ ports: 'published=${PORT:-8080},target=80' }, 'nginx ${PORT:-8080}:80', '-p "${PORT:-8080}":80 nginx'], [{ image: '${REG:-ghcr.io}/team/app${TAG:+:$TAG}' }, '${REG:-ghcr.io}/team/app${TAG:+:$TAG}', '"${REG:-ghcr.io}"/team/app"${TAG:+:$TAG}"'],
    [{ image: 'nginx@sha256:${SHA}' }, 'nginx@sha256:${SHA}', 'nginx@sha256:"${SHA}"'], [{ image: 'registry:${PORT}/app:${A:-${B:-1}}' }, 'registry:${PORT}/app:${A:-${B:-1}}', 'registry:"${PORT}"/app:"${A:-${B:-1}}"'],
    [{ volumes: '${DATA:-./data}:/data:${MODE:-ro}\n/srv/$USER/x:/b\ndata-${ENV}:/c' }, 'nginx ${DATA:-./data}:/data:${MODE:-ro} /srv/${USER}/x:/b data-${ENV}:/c', '-v "${DATA:-./data}":/data:"${MODE:-ro}" -v /srv/"$USER"/x:/b -v data-"${ENV}":/c nginx'],
  ]) {
    const [inCompose, inCommand, note] = await builds(values);
    assert.deepEqual([inCompose, inCommand], [compose, command]);
    assert.match(note, /^Compose reads \$.* from the environment or from a file named \.env next to the Compose file\.$/);
  }
  // $ in the middle of a folder name is part of it.
  assert.deepEqual(await builds({ volumes: '/a/price$list:/d' }), ['nginx /a/price$$list:/d', "-v '/a/price$list:/d' nginx", 'A $ in a value is written as $$ in the Compose file, which Compose turns back into one $.']);
  for (const [values, message] of [
    [{ image: 'nginx:${TAG' }, /^"nginx:\$\{TAG" in Image is not the name of an image/], [{ image: '${REG}/Team/App:${Tag}' }, /because it has capital letters\. Write \$\{REG\}\/team\/app:\$\{Tag\}\.$/], [{ image: 'nginx:$(date)' }, /is not the name of an image/],
    [{ ports: '80a${X}:80' }, /: 80a\$\{X\} is not a number\.$/], [{ ports: '${PORT:-8080}:' }, /^"\$\{PORT:-8080\}:" in Ports is not a port to publish: it has no port of the container/], [{ ports: '8080:${A},8080:${B}' }, /the port of the host is used by 8080:\$\{A\} already/], [{ volumes: '${DATA}:data' }, /^"\$\{DATA\}:data" in Volumes needs a path/],
  ]) await assert.rejects(run('compose-generator', { name: 'web', image: 'nginx', ports: '', volumes: '', env: '', ...values }), ({ message: said }) => message.test(said), JSON.stringify(values));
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
test('homelab c1 an install step is read as a shell reads it', async () => {
  const copied = async (install, values) => { const list = await docker({ copyAll: false, install, ...values }); return list.slice(list.findIndex((line) => line.startsWith('WORKDIR')) + 1, list.lastIndexOf('RUN ' + install)).map((line) => line.slice(5)); };
  const packages = 'package*.json ./', requirements = 'requirements.txt ./';
  for (const [install, ...expected] of [
    // A web address, a variable, a file above the project and one that the step makes itself cannot be copied.
    ['pip install -r https://example.com/requirements.txt'],
    ['pip install -r https://example.com/a.txt -r requirements.txt', requirements],
    ['pip install -r file:///srv/requirements.txt'],
    ['pip install -r requirements-${STAGE}.txt'],
    ['curl -o /tmp/requirements.txt http://nas/r.txt && pip install -r /tmp/requirements.txt'],
    ['--mount=type=bind,source=requirements.txt,target=/tmp/requirements.txt pip install -r /tmp/requirements.txt'],
    ['pip install -r /tmp/requirements.txt', 'requirements.txt /tmp/requirements.txt'],
    ['pip install -r ../requirements.txt'],
    ['uv pip install --system -r -'],
    ['pip install -r /app/requirements.txt', requirements],
    // Options may stand in front of the step, with their values.
    ['uv pip install --system -r requirements.txt', requirements],
    ['uv pip sync --python 3.12 requirements.txt', requirements],
    ['uv --no-cache sync --frozen', 'pyproject.toml uv.lock* ./'],
    ['pip --no-cache-dir install -r requirements.txt', requirements],
    ['pip --cache-dir /tmp/pip install -r requirements.txt', requirements],
    ['pip3.12 install -Ur requirements.txt', requirements],
    ['pip wheel --wheel-dir /wheels -rrequirements.txt', requirements],
    ['python3 -u -m pip --no-cache-dir install --requirement=requirements.txt', requirements],
    ['npm --loglevel warn ci', packages],
    ['yarn --network-timeout 100000', 'package.json yarn.lock* .yarnrc.yml* ./'],
    ['bundle --jobs 4', 'Gemfile Gemfile.lock* ./'],
    ['bundle --without development test', 'Gemfile Gemfile.lock* ./'],
    ['yarn --silent build'],
    // Quotes, options of RUN, variables and brackets
    ['pip install -r "requirements.txt"', requirements],
    ["pip install -r 'my list.txt'", '["my list.txt","./"]'],
    ['--mount=type=cache,target=/root/.npm npm ci', packages],
    ['--mount=type=cache,target=/root/.npm --network=default npm ci', packages],
    ['A="1 2" npm ci', packages],
    ['(npm ci && npm cache clean --force) || exit 1', packages],
    ['["npm", "ci"]', packages],
    ['echo "a; npm ci"'],
    ['npm run install'],
    ['npm --silent run install'],
    ['npm --global install pm2'],
    // The folder of the project
    ['npm --prefix web ci', 'web/package*.json web/'],
    ['npm ci --prefix=./web/', 'web/package*.json web/'],
    ['npm ci --prefix /app', packages],
    ['uv sync --project api', 'api/pyproject.toml api/uv.lock* api/'],
  ]) assert.deepEqual(await copied(install), expected, install);
  assert.deepEqual(await copied('npm ci --prefix /srv/web'), ['package*.json /srv/web/']);
  assert.deepEqual(await copied('pip install -r /srv/requirements.txt', { workdir: '/srv/' }), [requirements]);
  assert.match((await run('dockerfile-generator', { copyAll: false, install: 'pip install -r https://example.com/requirements.txt' })).notes.join(' '), /finds none of your files/);
});
const copyLines = async (install, values) => { const list = await docker({ copyAll: false, install, ...values }); return list.slice(list.findIndex((line) => line.startsWith('WORKDIR')) + 1, list.lastIndexOf('RUN ' + install)).map((line) => line.slice(5)); };
test('homelab c2 a package list outside of the workdir is copied unless the step makes it first', async () => {
  const list = '/tmp/requirements.txt', copy = `requirements.txt ${list}`, install = `pip install -r ${list}`;
  for (const [command, ...expected] of [
    [`${install} && rm ${list}`, copy],
    [`pip download -d /w -r ${list} && pip install --no-index -f /w -r ${list}`, copy],
    [`${install} -r ${list}.dev`, copy, `requirements.txt.dev ${list}.dev`],
    [`${install} && pip freeze > ${list}`, copy],
    [`cat ${list} && ${install}`, copy],
    [`curl -o ${list}.dev http://nas/r && ${install}`, copy],
    [`--mount=type=cache,target=/tmp/requirements ${install}`, copy],
    // Made before the install
    [`curl -fsSLo ${list} http://nas/r && ${install}`],
    [`wget -qO ${list} http://nas/r && ${install}`],
    [`wget --output-document=${list} http://nas/r && ${install}`],
    [`wget -P /tmp http://nas/requirements.txt && ${install}`],
    ['cd /tmp && curl -fsSLO "http://nas/requirements.txt?raw=1" && pip install -r requirements.txt'],
    [`echo flask > "${list}" && ${install}`],
    [`echo flask >>${list}; ${install}`],
    [`echo flask | tee ${list} && ${install}`],
    [`uv export -o ${list} && ${install}`],
    [`cp /etc/requirements.txt /tmp/ && ${install}`],
    [`--mount=type=bind,source=requirements.txt,target=${list} ${install}`],
    [`--mount=type=bind,dst=/tmp ${install}`],
    ['git clone https://nas/tool.git /tmp/tool && pip install -r /tmp/tool/requirements.txt'],
    // The same for files of the project. With >> the file can have more lines than those.
    ['wget http://nas/requirements.txt && pip install -r requirements.txt'],
    ['echo flask > requirements.txt && pip install -r requirements.txt'],
    ['echo flask >> requirements.txt && pip install -r requirements.txt', 'requirements.txt ./'],
    ['--mount=type=bind,source=package.json,target=package.json npm ci'],
  ]) assert.deepEqual(await copyLines(command), expected, command);
  const note = async (install) => (await run('dockerfile-generator', { copyAll: false, install })).notes[1];
  assert.match(await note('--mount=type=bind,target=. npm ci'), /finds none of your files except those that it mounts\. /);
  assert.match(await note('--mount=type=cache,target=/root/.cache make'), /finds none of your files\. /);
});
test('homelab c2 a cd in front of an install step is followed', async () => {
  const packages = 'package*.json ./', web = 'web/package*.json web/', requirements = 'requirements.txt ./';
  for (const [command, ...expected] of [
    ['cd web && npm ci', web],
    ['cd ./web/ ; npm ci', web],
    ['cd /app/web && npm ci', web],
    ['cd /app && npm ci', packages],
    ['cd web && cd .. && npm ci', packages],
    ['cd web && npm ci && cd .. && pip install -r requirements.txt', web, requirements],
    ['cd web && npm ci && cd - && pip install -r requirements.txt', web, requirements],
    ['(cd web && npm ci) && pip install -r requirements.txt', web, requirements],
    ['((cd api; cd x); (cd web && npm ci)); go mod download', web, 'go.mod go.sum* ./'],
    ['{ cd web && npm ci; }', web],
    ['cd web || exit 1; npm ci', web],
    ['cd api && pip install -r ../requirements.txt -r dev.txt', requirements, 'api/dev.txt api/dev.txt'],
    ['cd packages && npm --prefix web ci', 'packages/web/package*.json packages/web/'],
    ['cd "my web" && npm ci', '["my web/package*.json","my web/"]'],
    ['cd /srv/web && npm ci', 'package*.json /srv/web/'],
    ['cd /tmp && pip install -r requirements.txt', 'requirements.txt /tmp/requirements.txt'],
    ['cd / && pip install -r app/requirements.txt', requirements],
    ['mkdir -p /srv/web && cd /srv/web && yarn', 'package.json yarn.lock* .yarnrc.yml* /srv/web/'],
    // Where the target is not known, only a full path is.
    ['cd $WEB && npm ci'],
    ['cd && npm ci'],
    ['cd ~/web && npm ci'],
    ['cd .. && npm ci'],
    ['cd - && npm ci'],
    ['cd web || cd site; npm ci'],
    ['cd $WEB && npm ci && cd /app && pip install -r requirements.txt', requirements],
    ['cd $WEB && pip install -r /app/requirements.txt', requirements],
    // The files of a program that the step loads itself
    ['git clone --depth 1 https://nas/tool.git && cd tool && npm ci'],
    ['git clone git@nas:me/tool.git /tmp/x && cd /tmp/x && npm ci && cd /app && npm ci', packages],
    ['curl -L https://nas/tool.tgz | tar xz && cd tool && pip install -r requirements.txt'],
    ['cd /tmp && wget https://nas/tool.zip && unzip tool.zip && cd tool && npm ci'],
    ['curl -L https://nas/node.tgz | tar -xz -C /usr/local && npm ci', packages],
  ]) assert.deepEqual(await copyLines(command), expected, command);
  assert.deepEqual(await copyLines('cd web && npm ci && cd .. && npm ci', { workdir: '/srv/site/' }), [web, packages]);
});
test('homelab c1 escapes in the double quotes of an array keep their meaning', async () => {
  const cmd = async (typed) => JSON.parse((await docker({ cmd: typed })).at(-1).slice(4));
  // The same array without the comma at its end is JSON.
  for (const array of [String.raw`["sh","-c","printf 'a\nb'"]`, String.raw`["\n\t\u0041\/\b\\n\"","x"]`, String.raw`["\ud83d\ude00","C:\\new"]`]) assert.deepEqual(await cmd(array.replace(/\]$/, ',]')), JSON.parse(array), array);
  assert.deepEqual(await cmd(String.raw`['a\nb', "a\nb", "it\'s \d"]`), ['a\\nb', 'a\nb', "it's \\d"]);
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

// --- dig Output Parser ---
const dig = async (input) => (await run('dig-parser', { input })).table.rows.map((row) => row.join(' | '));
test('u-homelab 12 dig output with +ttlunits, +nottlid and +noclass is read', async () => {
  for (const [line, ttl] of [['5m IN', '5m'], ['300', '300'], ['1w2d3h4m5s', '1w2d3h4m5s'], ['0s IN', '0s'], ['IN', '—'], ['', '—'], ['300 CH', '300'], ['1h CLASS32', '1h']]) assert.deepEqual(await dig(`example.com. ${line} A 1.2.3.4`.replaceAll(' ', '\t')), [`example.com. | A | ${ttl} | 1.2.3.4`], line);
  assert.deepEqual(await dig('isi.edu.\t1h SOA VENERA.ISI.EDU. a.ISI.EDU. (\n\t20 ; serial\n\t2h ; refresh\n\t10m ; retry\n\t1w ; expire\n\t1d ; minimum\n\t)\nisi.edu. 1h MX 10 a.isi.edu.'), ['isi.edu. | SOA | 1h | VENERA.ISI.EDU. a.ISI.EDU. 20 2h 10m 1w 1d', 'isi.edu. | MX | 1h | 10 a.isi.edu.']);
  // The question, comments, and lines that are no records
  for (const input of [';example.com. IN A', ';; Query time: 5 msec', 'example.com. 300 IN', 'example.com. IN lowercase text', 'Done. NOTE this', 'example.com A 1.2.3.4', '300 IN A 1.2.3.4', 'A new 5m plan']) await assert.rejects(dig(input), /No answer records/, input);
});
const resolved = spawnSync('resolvectl', ['query', '-t', 'A', 'localhost'], { encoding: 'utf8', timeout: 5000 });
test('u-homelab 12 output of resolvectl query is read, which has no TTL', { skip: !/^localhost IN A 127\.0\.0\.1/.test(resolved.stdout ?? '') && 'resolvectl does not answer here' }, async () => {
  assert.deepEqual(await dig(resolved.stdout), ['localhost | A | — | 127.0.0.1']);
});

test('homelab c2 dig data keeps its text, and every type is known', async () => {
  const text = '"see -- link: page"';
  for (const [line, ttl] of [['300 IN', '300'], ['IN', '—'], ['300', '300'], ['', '—']]) assert.deepEqual(await dig(`example.com. ${line} TXT ${text}`), [`example.com. | TXT | ${ttl} | ${text}`]);
  assert.deepEqual(await dig(`example.com IN TXT ${text} "b"  -- link: eth0`), [`example.com | TXT | — | ${text} "b"`]);
  assert.deepEqual(await dig('example.com IN TXT "a \\" -- link: x"'), ['example.com | TXT | — | "a \\" -- link: x"']);
  const types = 'A6 AMTRELAY APL AVC CERT DLV DOA DSYNC EID EUI48 EUI64 GPOS HIP IPSECKEY ISDN KEY KX L32 L64 LP MB MINFO NID NINFO NSAP-PTR NULL NXT PX RESINFO RKEY RT SIG SINK TA TALINK WALLET WKS X25 ZONEMD TYPE65400'.split(' ');
  for (const line of ['', '300', 'IN']) assert.equal((await dig(types.map((type) => `example.com. ${line} ${type} 1 2`).join('\n'))).length, types.length);
});
const listedTypes = spawnSync('resolvectl', ['--type=help'], { encoding: 'utf8', timeout: 5000 });
test('homelab c2 every record type that systemd knows is known', { skip: listedTypes.status !== 0 && 'resolvectl is not installed' }, async () => {
  // These are only questions, never answers.
  const types = listedTypes.stdout.split('\n').slice(1).filter((type) => type && !['ANY', 'AXFR', 'IXFR', 'MAILA', 'MAILB'].includes(type));
  assert.ok(types.length > 60);
  for (const type of types) assert.equal((await dig(`example.com. ${type} ${type === 'A' ? '1.2.3.4' : '1 2'}`)).length, 1, type);
});
test('homelab c2 sentences are no dig records', async () => {
  for (const input of ['Chapter 5 A new start', 'at 5 PM today', 'Fig. 5 A new start', 'See fig. 5 A new start', 'Log IN TO continue', 'Type IN A name', 'Done. 5 NOTE this']) await assert.rejects(dig(input), /No answer records/, input);
});

// --- Network Scan Parser ---
test('u-homelab 13 netstat output of macOS, FreeBSD and OpenBSD is read', async () => {
  const input = `Active Internet connections (including servers)
Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)
tcp4       0      0  *.22                   *.*                    LISTEN
tcp4       0      0  127.0.0.1.8080         *.*                    LISTEN
tcp46      0      0  *.80                   *.*                    LISTEN
tcp6       0      0  ::1.631                *.*                    LISTEN
tcp6       0      0  *.ssh                  *.*                    LISTEN
tcp4       0      0  192.168.1.5.50123      17.57.144.84.5223      ESTABLISHED
tcp6       0      0  fe80::1%lo0.1024       fe80::2%lo0.1025       FIN_WAIT_2
tcp4       0      0  mac.lan.50124          nas.lan.netbios-ns     CLOSE_WAIT
tcp          0      0  *.443                  *.*                    LISTEN     131072 131072    812      0
udp4       0      0  *.5353                 *.*
udp4       0      0  *.*                    *.*
udp6       0      0  fe80::1%en0.123        *.*
`;
  const expected = ['* (all IPv4) | 22/tcp | LISTEN | —', '127.0.0.1 (this machine) | 8080/tcp | LISTEN | —', '* (all) | 80/tcp | LISTEN | —', '::1 (this machine) | 631/tcp | LISTEN | —', '* (all IPv6) | ssh/tcp | LISTEN | —', '192.168.1.5 | 50123/tcp | ESTABLISHED | —', 'fe80::1%lo0 | 1024/tcp | FIN_WAIT_2 | —', 'mac.lan | 50124/tcp | CLOSE_WAIT | —', '* (all) | 443/tcp | LISTEN | —', '* (all IPv4) | 5353/udp | — | —', 'fe80::1%en0 | 123/udp | — | —'];
  for (const format of ['Auto', 'netstat']) {
    const { stats, table } = await run('network-scan-parser', { format, input });
    assert.deepEqual(table.rows.map((row) => row.join(' | ')), expected);
    assert.equal(stats.Format, 'netstat');
  }
  // A dot in the address of Linux is no port, also behind the name of an interface such as eth0.5.
  assert.deepEqual((await run('network-scan-parser', { input: 'tcp 0 0 127.0.0.1:5432 0.0.0.0:* LISTEN\nudp6 0 0 fe80::1%eth0.5:546 :::*\ntcp6 0 0 ::ffff:10.0.0.1:22 ::ffff:10.0.0.2:5 ESTABLISHED' })).table.rows.map((row) => row.slice(0, 2)), [['127.0.0.1 (this machine)', '5432/tcp'], ['fe80::1%eth0.5', '546/udp'], ['::ffff:10.0.0.1', '22/tcp']]);
});

// --- Docker Run Builder, Compose Generator, Compose Analyzer ---
test('u-homelab 14 --rm together with a restart policy is refused, as docker does', async () => {
  for (const id of ['docker-run-builder', 'compose-generator']) {
    for (const values of [{ restart: 'unless-stopped', extra: '--rm' }, { restart: 'on-failure', extra: '--memory 1g --rm=true' }, { extra: '--rm --restart=always' }]) await assert.rejects(run(id, values), /does not accept --rm together with the restart policy (?:unless-stopped|on-failure|always)/, JSON.stringify(values));
    // The last option counts. The policy no is none.
    for (const values of [{ extra: '--rm' }, { restart: 'always', extra: '--rm=false' }, { restart: 'always', extra: '--rm --restart no' }, { restart: 'always' }, { restart: 'always', extra: '--label --rm' }]) await run(id, values);
  }
  assert.match((await run('docker-run-builder', { mode: 'Parse command', command: 'docker run --rm --restart always nginx' })).text, /"restart": "always"/);
});
test('u-homelab 15 services have to be a mapping, and so does each of them', async () => {
  for (const input of ['services:\n  - web', 'services: [{image: a:1}]', 'services: {}', 'services: web', '']) {
    const { stats, text, table } = await run('compose-analyzer', { input });
    assert.deepEqual([stats, table], [{ Services: 0 }, undefined], input);
    assert.match(text, /^No services found\. Paste a Compose file with a top-level "services" mapping/, input);
  }
  for (const input of ['services:\n  web: nginx', 'services:\n  web:', 'services:\n  web: [a]', 'services:\n  web:\nimage: nginx']) {
    const { stats, text, table } = await run('compose-analyzer', { input });
    assert.deepEqual([stats, table.rows], [{ Services: 1, Warnings: 1 }, [['web', '—', '—', '—', '0']]], input);
    assert.match(text, /- web has no settings\. Docker Compose refuses the file/, input);
  }
});

// --- Common Ports Reference ---
test('u-homelab 16 the common ports are found by number, name and other names', async () => {
  const find = async (query) => (await run('common-ports-reference', { query })).table.rows.map((row) => row[0]);
  for (const [query, port] of [['mqtt', '1883'], ['rdp', '3389'], ['3389', '3389'], ['ftp', '21'], ['smtp', '587'], ['dhcp', '67'], ['ntp', '123'], ['imap', '993'], ['snmp', '161'], ['ldap', '389'], ['nfs', '2049'], ['vnc', '5900'], ['sftp', '22'], ['samba', '445'], ['Port 25', '25'], ['22/tcp', '22'], ['mqtt port', '8883'], ['remote desktop', '3389'], ['443/tcp https', '443'], ['mariadb', '3306']]) assert.ok((await find(query)).includes(port), query);
  assert.deepEqual([await find('80'), await find('ssh'), await find('22')], [['80'], ['22'], ['22']]);
  assert.ok((await find('808')).includes('8080'));
  const { stats, text, table } = await run('common-ports-reference', { query: 'nosuch' }), all = (await run('common-ports-reference', { query: '' })).table.rows;
  assert.deepEqual([stats.Matches, table.rows], [0, []]);
  assert.match(text, new RegExp(`No match for "nosuch" among the ${all.length} common ports of this list`));
  assert.deepEqual(all.map((row) => row[0]), [...new Set(all.map((row) => row[0]))].sort((a, b) => a - b));
  assert.ok(all.every((row) => row.length === 3));
});

// --- RAID Calculator ---
test('u-homelab 17 the message names the drives that a RAID level needs', async () => {
  for (const [level, drives, message] of [['5', 2, 'RAID 5 needs at least 3 drives.'], ['6', 3, 'RAID 6 needs at least 4 drives.'], ['0', 1, 'RAID 0 needs at least 2 drives.'], ['10', 5, 'RAID 10 needs an even number of drives, at least 4.'], ['10', 2, 'RAID 10 needs an even number of drives, at least 4.'], ['5', 3.5, 'Enter a whole number of drives.']]) await assert.rejects(run('raid-calculator', { level, drives }), { message });
  for (const [level, drives] of [['0', 2], ['1', 2], ['5', 3], ['6', 4], ['10', 4]]) await run('raid-calculator', { level, drives });
});

// --- Proxy Config Checker, Systemd Hardening Checker ---
test('u-homelab 18 an empty box is no checked file', async () => {
  for (const input of ['', ' \n\t\n', '# only a comment\n']) {
    await assert.rejects(run('proxy-config-checker', { input }), /^Error: Paste an nginx config/, input);
    await assert.rejects(run('systemd-hardening-checker', { input }), /^Error: No settings of a service were found\. Paste its unit file/, input);
  }
  await assert.rejects(run('systemd-hardening-checker', { input: '[Timer]\nOnCalendar=daily\n' }), /No settings of a service/);
  // A part of a file and a file with a mistake are still checked.
  assert.equal((await run('proxy-config-checker', { input: 'listen 80;' })).stats.Issues, 0);
  for (const input of [';', '"open', '}']) assert.equal((await run('proxy-config-checker', { input })).stats.Issues, 1, input);
  assert.equal((await run('systemd-hardening-checker', { input: 'PrivateTmp=yes' })).stats.Present, 1);
});

// --- Compose Analyzer, Docker Run Builder ---
test('homelab c2 services that are taken out or empty in a Compose file', async () => {
  const analyze = (services) => run('compose-analyzer', { input: 'services:\n' + services });
  const web = '  web:\n    image: a:1\n    restart: always\n';
  // What docker compose config leaves out as well
  for (const value of ['!reset null', '!reset', '!reset {}', '!reset []', '!reset {image: "b:1"}']) {
    const { stats, text, note, table } = await analyze(`  old: ${value}\n${web}`);
    assert.deepEqual([stats.Services, stats.Warnings, table.rows.length], [1, 0, 1], value);
    assert.equal(text, 'No issues found by these checks.');
    assert.match(note, /leaves this service out: old\.$/);
  }
  for (const value of ['{}', '', 'null', '!override {}']) assert.match((await analyze(`  old: ${value}\n${web}`)).text, /^Warnings:\n- old has no settings\. Docker Compose refuses the file[^\n]*$/, value);
  const { text, note, table } = await analyze(`${web}    ports: !reset ["80:80"]\n    volumes: !override [a:/b]\n`);
  assert.deepEqual([text, note, table.rows], ['No issues found by these checks.', undefined, [['web', 'a:1', '—', 'always', '1']]]);
});
test('homelab c2 the message about --rm names the place of the restart policy', async () => {
  const message = async (values) => { try { await run('docker-run-builder', values); } catch (error) { return error.message.split('. ')[1]; } };
  assert.equal(await message({ restart: 'None', extra: '--rm --restart always' }), 'Leave --rm out of Extra arguments, or leave --restart out of them.');
  assert.equal(await message({ restart: 'always', extra: '--rm' }), 'Leave --rm out of Extra arguments, or choose None as Restart policy.');
  assert.equal(await message({ restart: 'always', extra: '--rm --restart on-failure:3' }), 'Leave --rm out of Extra arguments, or leave --restart out of them and choose None as Restart policy.');
  assert.equal(await message({ restart: 'always', extra: '--rm --restart no' }), undefined);
});
test('homelab c2 a GPU and reserved memory stand together in the Compose file', async () => {
  for (const extra of ['--gpus all --memory-reservation 256m', '--memory-reservation 256m --gpus all']) {
    const { app } = parse((await run('compose-generator', { extra })).text).services;
    assert.deepEqual(app.deploy.resources.reservations, { memory: '256m', devices: [{ driver: 'nvidia', count: 'all', capabilities: ['gpu'] }] });
    assert.ok(!('mem_reservation' in app));
  }
  assert.equal(parse((await run('compose-generator', { extra: '--memory-reservation 256m' })).text).services.app.mem_reservation, '256m');
});
