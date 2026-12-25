// The network, monitoring and planning tools, and the schedule and address tools beside them.
// Cron times are compared with systemd-analyze, addresses with node:net, generated files with a YAML reader.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { isIPv6 } from 'node:net';
import { parse } from 'yaml';
import { tools as homelab } from '../../src/tools/homelab.js';
import { tools as devkit } from '../../src/tools/devkit.js';
import { tools as developer } from '../../src/tools/developer.js';
import { runsDownload } from '../../src/shared/dockerfile.js';
import { processorTime } from './processor-time.mjs';

const tools = { ...homelab, ...devkit };
const defaults = id => Object.fromEntries(tools[id].fields.map(field => [field.id, field.value]));
const run = async (id, values = {}) => tools[id].run({ ...defaults(id), ...values });
const installed = program => spawnSync('which', [program]).status === 0;

// --- Crontab Generator ---
const runs = async values => (await run('crontab-generator', values)).text.split('Next runs:\n')[1].split('\n').map(line => line.slice(2));
const cronDays = async values => (await runs(values)).map(line => /^(\w{3}), (\d{2}) (\w{3})/.exec(line).slice(1));
test('LK-539 a day field that starts with * has to match together with the other day field', async () => {
  assert.ok((await cronDays({ dom: '*/2', dow: '1' })).every(([weekday, day]) => weekday === 'Mon' && Number(day) % 2 === 1));
  assert.ok((await cronDays({ dom: '13', dow: '*/1' })).every(([, day]) => day === '13'));
  // Two fields without * are either of them.
  const either = await cronDays({ dom: '13', dow: '1' });
  assert.ok(either.every(([weekday, day]) => weekday === 'Mon' || day === '13'));
  assert.ok(either.some(([weekday]) => weekday === 'Mon'));
});
test('LK-539 the listed times are the ones systemd-analyze gives for the same calendar', { skip: !installed('systemd-analyze') && 'systemd-analyze is not installed' }, async () => {
  for (const [values, calendar] of [[{ dom: '*/2', dow: '1' }, 'Mon *-*-1/2 09:00'], [{ dom: '13', dow: '*/1' }, '*-*-13 09:00'], [{ minute: '*/20', hour: '8-9', dom: '*', dow: 'sat,sun' }, 'Sat,Sun *-*-* 8,9:00/20'], [{ dom: '29', month: 'feb', dow: '*' }, '*-02-29 09:00']]) {
    const listed = () => [...execFileSync('systemd-analyze', ['calendar', '--iterations=5', calendar], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } }).matchAll(/(?:Next elapse|Iteration #\d): \w{3} (\d{4})-(\d\d)-(\d\d) (\d\d:\d\d)/g)].map(([, year, month, day, time]) => `${day} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'][month - 1]} ${year} at ${time}`);
    // Asked again when one of the times has passed in between.
    let expected, actual;
    do {
      expected = listed();
      actual = (await runs(values)).map(line => line.replace(/^\w{3}, /, '').replace('Sep ', 'Sept ').replace(/,? (?:at )?(\d\d:\d\d)$/, ' at $1'));
    } while (expected.join() !== listed().join());
    assert.deepEqual(actual, expected, calendar);
  }
});
test('LK-889 a stray comma is an error, and month and weekday names work', async () => {
  for (const values of [{ hour: '9,' }, { hour: ',9' }, { minute: '5,,10' }]) await assert.rejects(run('crontab-generator', values), /field ".*" cannot be read: a value is missing/);
  await assert.rejects(run('crontab-generator', { hour: '9, 10' }), /without spaces/);
  const named = await runs({ dow: 'MON-FRI', month: 'jan' });
  assert.deepEqual(named, await runs({ dow: '1-5', month: '1' }));
  assert.match(named[0], /Jan/);
  assert.match((await run('crontab-generator', { dom: '30', month: 'feb', dow: '*' })).text, /never: no date matches/);
});

// --- Email Normalizer ---
const mails = async (input, values) => (await run('email-normalizer', { input, ...values })).text.split('\n');
test('LK-165 dots are removed for Gmail only, and a local part is never left empty', async () => {
  const kept = ['jane.q.doe@outlook.com', 'jane.doe@hotmail.com', 'jane.doe@icloud.com', 'jane.doe@live.com', '+tag@example.com', '...@gmail.com', '.+x@gmail.com', '"a+b.c"@gmail.com'];
  assert.deepEqual(await mails(kept.join('\n')), kept);
  assert.deepEqual(await mails('First.Last+promo@googlemail.com\nuser+x@Outlook.COM'), ['FirstLast@gmail.com', 'user@outlook.com']);
  assert.deepEqual(await mails('C++ Team <dev.ops+x@gmail.com>'), ['C++ Team <devops@gmail.com>']);
});

// --- ETA Calculator ---
test('LK-890 the travel time never shows 60 minutes', async () => {
  for (const [distance, speed, expected] of [[239, 120, '2h 00m'], [119, 120, '1h 00m'], [119.99, 60, '2h 00m'], [99.9, 50, '2h 00m'], [90, 60, '1h 30m']]) assert.equal((await run('eta-calculator', { distance, speed })).stats['Travel time'], expected, `${distance} at ${speed}`);
  for (let distance = 1; distance <= 500; distance += 17) for (let speed = 1; speed <= 130; speed += 11) assert.doesNotMatch((await run('eta-calculator', { distance, speed })).stats['Travel time'], / 60m/);
});

// --- IPv4 Range Expander ---
const expand = async input => (await run('ipv4-range-expander', { input })).text.split('\n');
test('LK-540 the short form of a range works for every address, and the last number is checked', async () => {
  for (const base of ['10.0.0', '127.0.0', '128.0.0', '172.16.0', '192.168.1', '255.255.255']) assert.deepEqual(await expand(`${base}.10-12`), [`${base}.10`, `${base}.11`, `${base}.12`]);
  for (const input of ['10.0.0.250-300', '10.0.0.1-2.5', '10.0.0.1-', '10.0.0.1-x', '10.0.0.1-2-3']) await assert.rejects(run('ipv4-range-expander', { input }), undefined, input);
  await assert.rejects(run('ipv4-range-expander', { input: '192.168.1.20-10' }), /End of range must be after the start/);
  assert.deepEqual(await expand('192.168.1.5/30'), ['192.168.1.4', '192.168.1.5', '192.168.1.6', '192.168.1.7']);
  assert.deepEqual(await expand('255.255.255.254 - 255.255.255.255'), ['255.255.255.254', '255.255.255.255']);
  await assert.rejects(run('ipv4-range-expander', { input: '0.0.0.0/0' }), /4,294,967,296 addresses/);
});

test('LK-540 LK-898 LK-900 spaces around the slash of a range are accepted', async () => {
  assert.deepEqual(await expand('192.168.1.0 / 30'), ['192.168.1.0', '192.168.1.1', '192.168.1.2', '192.168.1.3']);
  assert.equal((await run('cidr-overlap-analyzer', { input: '192.168.1.0 / 24\n192.168.1.0/ 25' })).stats.Overlaps, 1);
  const text = await wireguard({ peerSubnet: '10.8.0.2 / 32', peerAllowed: '10.0.0.0 /8, ::/ 0\n192.168.0.0\t/ 16' });
  assert.match(text, /\nAllowedIPs = 10\.8\.0\.2\/32\n/);
  assert.match(text, /\nAllowedIPs = 10\.0\.0\.0\/8, ::\/0, 192\.168\.0\.0\/16\n/);
  assert.equal((await developer['subnet-calculator'].run({ cidr: '192.168.1.0 / 24' })).stats.Addresses, '256');
  for (const input of ['192.168.1.0 /', '192.168.1.0 / 3 0', '192.168.1 .0/24']) await assert.rejects(run('ipv4-range-expander', { input }), undefined, input);
});

// --- IPv6 ULA Generator ---
test('LK-166 every address is a valid unique local address with the chosen prefix', async () => {
  for (const prefixBits of ['48', '56', '64']) {
    const result = await run('ipv6-ula-generator', { prefixBits, count: 100 });
    const subnets = new Set(), globals = new Set();
    for (const address of result.text.split('\n')) {
      assert.ok(isIPv6(address), address);
      const [head, tail = ''] = address.split('::'), before = head.split(':'), after = tail ? tail.split(':') : [];
      const parts = (address.includes('::') ? [...before, ...Array(8 - before.length - after.length).fill('0'), ...after] : before).map(part => parseInt(part, 16));
      assert.equal(parts[0] >> 8, 0xfd, address);
      assert.equal(parts[3] & (0xffff >> (Number(prefixBits) - 48)), 0, address);
      globals.add(parts.slice(0, 3).join());
      subnets.add(parts[3]);
    }
    assert.equal(globals.size, 100);
    if (prefixBits === '48') assert.equal(subnets.size, 1);
    else assert.ok(subnets.size > 50, `${subnets.size} subnets at /${prefixBits}`);
    assert.equal(result.stats['Prefix length'], '/' + prefixBits);
  }
});

// --- CIDR Overlap Analyzer ---
test('LK-898 a number above 255 is refused', async () => {
  for (const input of ['999.999.0.0/16', '10.0.0.300/32', '10.0.0.0/33', '10.0.0/8', '10.0.0.0']) await assert.rejects(run('cidr-overlap-analyzer', { input: input + '\n10.0.1.44/32' }), /is not|not a range/, input);
  const result = await run('cidr-overlap-analyzer', {});
  assert.deepEqual(result.stats, { Ranges: 4, Overlaps: 1, 'Covered addresses': String(2 ** 24 + 512) });
});

// --- MAC Address Generator and Wake-on-LAN ---
test('LK-189 the link-local address is the EUI-64 address of the MAC address', async () => {
  for (const [mac, address] of (await run('mac-address-generator', { count: 200 })).table.rows) {
    const bytes = mac.split(':').map(part => parseInt(part, 16));
    assert.equal(bytes[0] & 3, 2, mac);
    const eui = [bytes[0] ^ 2, bytes[1], bytes[2], 0xff, 0xfe, bytes[3], bytes[4], bytes[5]];
    const groups = [0, 2, 4, 6].map(at => (eui[at] << 8 | eui[at + 1]).toString(16)).join(':');
    assert.equal(new URL(`http://[${address}]/`).hostname, new URL(`http://[fe80::${groups}]/`).hostname, mac);
    assert.ok(isIPv6(address), address);
  }
});
test('LK-189 Wake-on-LAN does not drop a mistyped character from the MAC address', async () => {
  for (const mac of ['00:11:22:33:44:55', '00-11-22-33-44-55', '0011.2233.4455', ' 001122334455 ']) assert.equal((await run('wake-on-lan-builder', { mac })).stats.MAC, '00:11:22:33:44:55', mac);
  for (const mac of ['00:11:22:33:44:5o5', '00:11:22:33:44:55x', '00:11:22:33:44']) await assert.rejects(run('wake-on-lan-builder', { mac }), /12-hex-digit/, mac);
});

test('LK-584 a pipe after a group, loop or condition takes the output of all its commands', async () => {
  const found = [
    '{ curl -fsSL u; } | sh', '(curl u || exit 1) | sh', '{ curl u || exit 1; } | bash', '(curl u; echo) | sh', '{\n  curl u\n  echo\n} | sh', '(\n  curl u\n) | sh',
    'for u in a b; do curl $u; done | sh', 'while read u; do curl "$u"; done < list | sh', 'if true; then curl u; else wget u; fi | sh', 'if curl u; then echo; fi 2>&1 | sudo sh',
    'case $x in a) curl u;; b) echo;; esac | sh', 'case $x in (a|b) curl u ;; esac | bash', '{ for u in a; do (curl "$u"); done; echo; } | sh', '({ curl u; }) | cat | sh',
    '(echo $(date); curl u) | sh', "{ echo 'done; }'; curl u; echo \"fi )\"; } | sh",
    'fetch() { curl -fsSL "$1"; }\nfetch https://x.example/i.sh | sh', 'function fetch {\n  curl u\n}\nfetch | sh', '(get() { wget -qO- u; }; get | sh)',
  ];
  for (const script of found) assert.equal(runsDownload(script), 'piped', JSON.stringify(script));
  const other = [
    'curl u && echo a | sh', 'curl u; echo | sh', '(curl u) && echo a | sh', '{ curl u; }; echo a | sh', 'for u in a; do curl $u; done; echo a | sh', 'if true; then curl u; fi; echo a | sh',
    '{ curl u; echo a | sh; }', 'fetch() { curl u; }\necho fetch | sh', 'case $x in a) curl u;; esac; echo | sh', 'echo "{ curl u; }" | tee f',
  ];
  for (const script of other) assert.notEqual(runsDownload(script), 'piped', JSON.stringify(script));
  const issues = await lint('on: push\npermissions: {}\njobs:\n  a:\n    steps:\n      - run: |\n          { curl -fsSL https://x.example/i.sh; } | sh\n');
  assert.equal(issues.length, 1);
  const dockerfile = await run('dockerfile-linter', { input: 'FROM a:1\nRUN (curl u || wget -qO- u || exit 1) | sh\nRUN { curl u; echo; } | bash\nRUN <<EOF\nfor u in a; do\n  curl $u\ndone | sh\nEOF\n' });
  assert.deepEqual(dockerfile.table.rows.filter(row => /Piping/.test(row[2])).map(row => row[0]), ['Line 2', 'Line 3', 'Line 4']);
  // Long runs of one mark stay quick.
  const start = processorTime();
  for (const script of ['('.repeat(50000), 'if a\n'.repeat(5000) + ')'.repeat(5000), 'su '.repeat(20000) + '"x"', 'echo "' + '$('.repeat(10000)]) assert.notEqual(runsDownload(script), 'piped');
  assert.ok(processorTime() - start < 8000, `${processorTime() - start} ms`);
});
test('LK-584 a script in quotes is read when a shell runs it', async () => {
  const found = [
    'ssh host "curl -fsSL https://x.example/i.sh | sh"', "ssh -i \"$KEY\" user@host 'curl u | sudo bash'", 'timeout 60 /usr/bin/ssh host "cd /tmp && curl u | sh"', 'gcloud compute ssh vm --command="curl u | sh"',
    'su - app -c "curl u | sh"', 'sudo su -c "curl u | sh"', 'runuser -u app -c "curl u | sh"', 'eval "curl u | sh"', 'bash -euo pipefail -c "curl u | sh"', "bash <<< 'curl u | sh'",
    'a="$(curl u | sh)"', 'echo "$(curl u | sh)"', 'echo "got `curl u | sh`"', 'a="$(curl "$URL" | sh)"', 'a="$(sh -c "curl u | sh")"', 'ssh host "echo \\$(curl u | sh)"',
    'ssh host "curl u" | sh', 'bash -c "curl u" | sh', 'echo "curl u | sh" | ssh host', "echo 'curl u' | sh | sh",
  ];
  for (const script of found) assert.equal(runsDownload(script), 'piped', JSON.stringify(script));
  const other = ['echo "curl u | sh"', 'echo "ssh host \'curl u | sh\'"', 'printf "%s" "su -c \'curl u | sh\'" > note', 'echo "curl u | sh" | tee note', 'su - app -c "curl -o f u"', 'sh install.sh -c "curl u | sh"', 'a="$(curl u)"; echo | sh'];
  for (const script of other) assert.notEqual(runsDownload(script), 'piped', JSON.stringify(script));
  const issues = await lint('on: push\npermissions: {}\njobs:\n  a:\n    steps:\n      - run: ssh host "curl -fsSL https://x.example/i.sh | sh"\n');
  assert.equal(issues.length, 1);
  // The commands of a quoted script count where the command stands: what follows it cleans up after it.
  const cache = async input => (await run('dockerfile-linter', { input })).table.rows.filter(row => /apt-get|pip|apk/.test(row[2]));
  assert.deepEqual(await cache('FROM a:1\nRUN bash -c "apt-get update && apt-get install -y x" && rm -rf /var/lib/apt/lists/*\n'), []);
  assert.equal((await cache('FROM a:1\nRUN su app -c "pip install x"\n')).length, 1);
});

// --- Prometheus Config Generator ---
const scrape = async jobs => parse((await run('prometheus-config-generator', jobs === undefined ? {} : { jobs })).text).scrape_configs.map(job => [job.job_name, job.static_configs[0].targets]);
test('LK-190 targets keep their ports, and each job name appears once', async () => {
  const two = [['node', ['192.168.1.20:9100']], ['cadvisor', ['192.168.1.20:8080']]];
  assert.deepEqual(await scrape(), two);
  // The default of 1.1.0, which drafts and presets may hold.
  assert.deepEqual(await scrape('node\nnode: 192.168.1.20:9100\ncadvisor: 192.168.1.20:8080\n'), two);
  assert.deepEqual(await scrape('a: h1:8080, h2:8080\n# comment\na: h2:8080, [fd00::1]:9100, fd00::2, h3\nb\nc:'), [['a', ['h1:8080', 'h2:8080', '[fd00::1]:9100', '[fd00::2]', 'h3']], ['b', ['localhost:9100']], ['c', ['localhost:9100']]]);
  for (const jobs of ['192.168.1.20:9100', '[fd00::1]:9100', 'node: http://h:9100/metrics', 'node: h:99999', 'node: 300.1.1.1:80', 'http://h:9100']) await assert.rejects(run('prometheus-config-generator', { jobs }), /^Error: Line 1:/, jobs);
});
test('LK-190 targets can be separated by commas, spaces or semicolons, and a line can end with a comment', async () => {
  for (const jobs of ['node: h1:9100 h2:9100', 'node: h1:9100;h2:9100', 'node: h1:9100 ;, h2:9100 # both', 'node #2: h1:9100\th2:9100']) {
    const [[name, targets]] = await scrape(jobs);
    assert.deepEqual(targets, ['h1:9100', 'h2:9100'], jobs);
    assert.equal(name, jobs.split(':')[0], jobs);
  }
  for (const jobs of ['node: 192.168.1.20 9100', 'node: h1, 9100']) await assert.rejects(run('prometheus-config-generator', { jobs }), /Line 1: "9100" is a number alone\. Write a port after its host with a colon/, jobs);
  await assert.rejects(run('prometheus-config-generator', { jobs: 'h1: 9100 h2' }), /start the line with the job name/);
});
test('LK-190 a comment after a job name without a colon is not part of the name', async () => {
  assert.deepEqual(await scrape('node # main'), [['node', ['localhost:9100']]]);
  assert.deepEqual(await scrape('node #main'), [['node', ['localhost:9100']]]);
  assert.deepEqual(await scrape('kube/node: h:1\nx # http://a\ny # see: docs'), [['kube/node', ['h:1']], ['x', ['localhost:9100']], ['y', ['localhost:9100']]]);
  assert.deepEqual(await scrape('node #2: h1:9100'), [['node #2', ['h1:9100']]]);
});
test('LK-190 a pasted URL gets the message about http:// and paths', async () => {
  for (const jobs of ['http://h:9100', 'https://h:9100/metrics', 'node: http://h:9100', 'node: //h:9100', 'node http://h:9100', 'node: h:9100/metrics', 'node: a:1, https://b']) {
    await assert.rejects(run('prometheus-config-generator', { jobs }), /Line 1: write each target as host:port, without http:\/\/ and without a path\. Start the line with the job name\./, jobs);
  }
  // A comment may hold a URL.
  assert.deepEqual((await scrape('node: h:9100 # see http://docs/page'))[0][1], ['h:9100']);
});
test('LK-190 an interval that Prometheus cannot read is refused', async () => {
  for (const interval of ['15s', '1m', '1h30m', '500ms']) assert.match((await run('prometheus-config-generator', { interval })).text, new RegExp(`scrape_interval: ${interval}\n`));
  for (const interval of ['15', '15 s', '0s', 'abc', '1m1h']) await assert.rejects(run('prometheus-config-generator', { interval }), /not a Prometheus duration/, interval);
});

// --- Alert Rules Validator ---
const rules = body => `groups:\n  - name: g\n    rules:\n${body}`;
test('LK-899 recording rules are not reported as alerts without a name', async () => {
  const record = '      - record: job:up:sum\n        expr: sum(up) by (job)\n', alert = '      - alert: Down\n        expr: up == 0\n        labels: {severity: page}\n';
  const mixed = await run('alertmanager-rules-validator', { input: rules(record + alert) });
  assert.deepEqual(mixed.stats, { Alerts: 1, 'Recording rules': 1, Issues: 0 });
  const only = await run('alertmanager-rules-validator', { input: rules(record) });
  assert.deepEqual([only.stats.Issues, only.text], [0, 'No issues found by these checks.']);
  const broken = await run('alertmanager-rules-validator', { input: rules('      - expr: up\n      - record: x\n      -\n' + alert) + '  - name: g\n    rules: []\n' });
  assert.deepEqual(broken.text.split('\n').slice(1), ['- g: Rule without an alert or record name.', '- x: Missing expr.', '- g: Rule without an alert or record name.', '- g: Group name is used more than once.']);
});

test('LK-899 a rule that takes its expression and labels from a merge key is complete', async () => {
  const input = 'groups:\n  - name: g\n    rules:\n      - &base\n        alert: A\n        expr: up == 0\n        labels: &labels {severity: page}\n      - <<: *base\n        alert: B\n      - alert: C\n        expr: up\n        labels:\n          <<: *labels\n          team: x\n';
  const result = await run('alertmanager-rules-validator', { input });
  assert.equal(result.stats.Issues, 0, result.text);
  assert.deepEqual(result.table.rows, [['A', 'page', 'up == 0'], ['B', 'page', 'up == 0'], ['C', 'page', 'up']]);
});

test('LK-899 the number 0 is an expression, a severity and a group name, not a missing value', async () => {
  const zero = await run('alertmanager-rules-validator', { input: 'groups:\n  - name: 0\n    rules:\n      - record: job:errors:base\n        expr: 0\n      - alert: Always\n        expr: 0\n        labels: {severity: 0}\n' });
  assert.deepEqual([zero.stats.Issues, zero.table.rows], [0, [['Always', '0', '0']]], zero.text);
  const empty = await run('alertmanager-rules-validator', { input: rules('      - record: a\n        expr:\n      - alert: b\n        expr: ""\n        labels: {severity: ""}\n') });
  assert.deepEqual(empty.text.split('\n').slice(1), ['- a: Missing expr.', '- b: Missing expr.', '- b: Missing severity label.']);
  assert.deepEqual(empty.table.rows, [['b', '—', '—']]);
});

// --- GitHub Actions Generator ---
const workflow = async values => { const result = await run('github-actions-generator', values); return { text: result.text, doc: parse(result.text) }; };
const runStep = doc => doc.jobs.build.steps.at(-1).run;
test('LK-191 the commands are in the workflow, as typed', async () => {
  assert.equal(runStep((await workflow()).doc), 'npm ci\nnpm test\n');
  for (const [commands, expected] of [['make build\nmake test', 'make build\nmake test\n'], ['\n\n  indented first\nif x; then\n  y: z # note\nfi\n\n', '  indented first\nif x; then\n  y: z # note\nfi\n'], ['\techo a\n\necho ${{ github.sha }}', '\techo a\n\necho ${{ github.sha }}\n']]) assert.equal(runStep((await workflow({ commands })).doc), expected, JSON.stringify(commands));
  await assert.rejects(run('github-actions-generator', { commands: ' \n ' }), /at least one command/);
});
test('LK-191 the field has a name that no button of the tool form has, and values stored by 1.1.0 are converted', async () => {
  const { upgrade, fields } = tools['github-actions-generator'];
  assert.ok(fields.every(field => field.id !== 'run'));
  assert.deepEqual(upgrade({ name: 'x', run: 'make' }), { name: 'x', commands: 'make' });
  assert.deepEqual(upgrade({ name: 'x', run: '' }), { name: 'x' });
});
test('LK-191 the npm cache is asked for only with npm ci, and a schedule that GitHub cannot read is refused', async () => {
  assert.match((await workflow()).text, /cache: npm/);
  assert.doesNotMatch((await workflow({ commands: 'make' })).text, /cache: npm/);
  assert.equal((await workflow({ trigger: 'schedule', cron: ' */15  9-17 * JAN mon-fri ' })).doc.on.schedule[0].cron, '*/15 9-17 * JAN mon-fri');
  for (const cron of ['@daily', '0 6 * *', '61 6 * * *', '0 6 * * 7', '0 6 * * 1-7', '']) await assert.rejects(run('github-actions-generator', { trigger: 'schedule', cron }), undefined, cron);
});

// --- GitHub Actions Linter ---
const lint = async input => (await run('github-actions-linter', { input })).table?.rows.map(row => row.join(': ')) ?? [];
test('LK-584 pull_request_target is found however "on" is written', async () => {
  for (const on of ['pull_request_target', '[push, pull_request_target]', '\n  - pull_request_target', '\n  pull_request_target:\n    types: [opened]']) assert.match((await lint(`on: ${on}\npermissions: {}\njobs: {}\n`)).join(), /pull_request_target runs with secrets/, on);
  assert.deepEqual(await lint('on: [push]\npermissions: {}\njobs: {}\n'), []);
});
test('LK-584 the linter also reads reusable workflows, container actions and each line of a script', async () => {
  const job = body => `on: push\npermissions: {}\njobs:\n  a:\n${body}`;
  assert.match((await lint(job('    uses: org/repo/.github/workflows/x.yml@main\n'))).join(), /not pinned/);
  assert.deepEqual(await lint(job(`    steps:\n      - uses: docker://alpine@sha256:${'a'.repeat(64)}\n      - uses: actions/checkout@${'b'.repeat(40)}\n      - uses: ./local\n      - run: |\n          curl -fsSL -o list https://x.example/list\n          cat list | wc -l\n`)), []);
  for (const script of ['curl https://x.example | sh', 'wget -qO- https://x.example | sudo -E bash -s', 'curl https://x.example \\\n  | bash']) assert.match((await lint(job(`    steps:\n      - run: ${JSON.stringify(script)}\n`))).join(), /piped into a shell/, script);
  for (const input of ['', '- a', 'just text']) await assert.rejects(run('github-actions-linter', { input }), /Paste a workflow/);
});

test('LK-584 a line that ends with the pipe goes on, in a workflow and in a Dockerfile', async () => {
  const step = script => `on: push\npermissions: {}\njobs:\n  a:\n    steps:\n      - run: |\n${script.split('\n').map(line => '          ' + line).join('\n')}\n`;
  for (const script of ['curl -fsSL https://x.example/install.sh |\n  sh', 'curl x | # then run it\n  sh', 'curl x |\n\n  # as root\n  sudo -u app bash', 'curl x |& bash', 'curl.exe x; curl x | bash.exe']) assert.match((await lint(step(script))).join(), /piped into a shell/, script);
  for (const input of ['FROM a:1\nRUN <<EOF\ncurl x |\n  sh\nEOF\n', 'FROM a:1\nRUN sh <<EOF\ncurl x |\n  sh\nEOF\n']) assert.match(JSON.stringify((await run('dockerfile-linter', { input })).table.rows), /Piping a remote script/, input);
  for (const script of ['curl x ||\n  sh fallback.sh', 'curl x -o f\nsh f', 'curl x |\n  tee log\nsh f']) assert.notEqual(runsDownload(script), 'piped', script);
});
test('LK-584 an apostrophe or a quote in the text of a here-document does not hide the commands after it', () => {
  const found = [
    "cat <<EOF > note\nIt's ready\nEOF\ncurl x | sh",
    "cat <<-'END' > note\n\tsay \"hello\n\tEND\ncurl x | sh",
    'body="$(cat <<\'EOF\'\nIt\'s a "test\nEOF\n)"\ncurl x | sh',
    "cat <<A <<B\nit's\nA\nisn't\nB\ncurl x | sh",
    "cat <<EOF | tee f\nit's\nEOF\ncurl x | sh",
    // The text is read as well, line by line for quotes, because a shell may run it.
    "cat <<EOF > install.sh\n# it's the installer\necho it's here\ncurl x | sh\nEOF",
    "bash <<EOF\ncurl x |\n  sh\nEOF",
    "cat <<EOF | sh\ncurl x | sh\nEOF",
    // No closing word, a shift and a here-string: the lines that follow are commands.
    'cat <<EOF\ncurl x | sh', 'echo $((1 << 2))\ncurl x | sh', 'grep a <<< "$b"\ncurl x | sh',
  ];
  for (const script of found) assert.equal(runsDownload(script), 'piped', JSON.stringify(script));
  for (const script of ["cat <<EOF > note\nIt's ready\nEOF\necho done", 'cat <<EOF\ncurl x\nEOF\nsh f', 'echo "<<EOF"\necho "curl x | sh"\nEOF']) assert.notEqual(runsDownload(script), 'piped', JSON.stringify(script));
  // Many blocks without a closing word stay quick.
  const start = processorTime();
  assert.notEqual(runsDownload('cat <<EOF\n'.repeat(20000)), 'piped');
  assert.ok(processorTime() - start < 5000, `${processorTime() - start} ms`);
});

// --- Network Scan Parser ---
const scan = async (input, format = 'Auto') => (await run('network-scan-parser', { input, format })).table.rows.map(row => row.join(' | '));
// As ss -tulnp and ss -tlnp print them.
const tulnp = `Netid State  Recv-Q Send-Q Local Address:Port  Peer Address:PortProcess
udp   UNCONN 0      0      127.0.0.53%lo:53         0.0.0.0:*
udp   UNCONN 0      0               [::]:5353          [::]:*
tcp   LISTEN 0      128          0.0.0.0:22         0.0.0.0:*    users:(("sshd",pid=1,fd=3))
tcp   LISTEN 0      4096               *:8080             *:*
tcp   LISTEN 0      4096           [::1]:631           [::]:*
tcp   LISTEN 0      4096            [::]:22            [::]:*users:(("sshd",pid=1,fd=4))
`;
test('LK-192 LK-193 ss output with a Netid column is read, with the address each socket listens on', async () => {
  const expected = ['127.0.0.53%lo (this machine) | 53/udp | UNCONN | —', ':: (all IPv6) | 5353/udp | UNCONN | —', '0.0.0.0 (all IPv4) | 22/tcp | LISTEN | sshd', '* (all) | 8080/tcp | LISTEN | —', '::1 (this machine) | 631/tcp | LISTEN | —', ':: (all IPv6) | 22/tcp | LISTEN | sshd'];
  assert.deepEqual(await scan(tulnp), expected);
  assert.deepEqual(await scan(tulnp, 'ss'), expected);
  assert.deepEqual(await scan('State  Recv-Q Send-Q Local Address:Port  Peer Address:PortProcess\nLISTEN 0 4096 127.0.0.1:5432 0.0.0.0:* users:(("postgres",pid=1,fd=3))\nLISTEN 0 128 :::80 :::*\n'), ['127.0.0.1 (this machine) | 5432 | LISTEN | postgres', ':: (all IPv6) | 80 | LISTEN | —']);
  // Lines without the header, and UDP alone, which has no LISTEN.
  assert.deepEqual(await scan('UNCONN 0 0 192.168.1.5:68 0.0.0.0:*'), ['192.168.1.5 | 68 | UNCONN | —']);
});
test('LK-192 LK-193 netstat output of Linux and of Windows is read', async () => {
  const linux = `Active Internet connections (only servers)
Proto Recv-Q Send-Q Local Address           Foreign Address         State       PID/Program name
tcp        0      0 127.0.0.1:5432          0.0.0.0:*               LISTEN      123/postgres
tcp        0      0 0.0.0.0:22              0.0.0.0:*               LISTEN      -
tcp6       0      0 :::22                   :::*                    LISTEN      812/sshd: /usr/sbin
udp        0      0 0.0.0.0:68              0.0.0.0:*                           789/dhclient
udp6       0      0 fe80::1%eth0:546        :::*                                -
`;
  assert.deepEqual(await scan(linux), ['127.0.0.1 (this machine) | 5432/tcp | LISTEN | postgres', '0.0.0.0 (all IPv4) | 22/tcp | LISTEN | —', ':: (all IPv6) | 22/tcp | LISTEN | sshd: /usr/sbin', '0.0.0.0 (all IPv4) | 68/udp | — | dhclient', 'fe80::1%eth0 | 546/udp | — | —']);
  const windows = `  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1044
  TCP    [::1]:49670            [::]:0                 LISTENING
  UDP    0.0.0.0:123            *:*                                    1234
  UDP    [::]:123               *:*
`;
  assert.deepEqual(await scan(windows), ['0.0.0.0 (all IPv4) | 135/tcp | LISTENING | PID 1044', '::1 (this machine) | 49670/tcp | LISTENING | —', '0.0.0.0 (all IPv4) | 123/udp | — | PID 1234', ':: (all IPv6) | 123/udp | — | —']);
});
test('LK-192 the user and inode columns of netstat -e are not a process number, and the timer of -o is not part of a name', async () => {
  const header = 'Proto Recv-Q Send-Q Local Address           Foreign Address         State       User       Inode      PID/Program name     Timer\n';
  const lines = [
    'tcp        0      0 0.0.0.0:22              0.0.0.0:*               LISTEN      0          23456',
    'tcp        0      0 0.0.0.0:23              0.0.0.0:*               LISTEN      0          23457      812/sshd             off (0.00/0/0)',
    'tcp        0      0 10.0.0.1:24             10.0.0.2:5              ESTABLISHED 812/nginx: worker    keepalive (7200.00/0/0)',
    'tcp        0      0 0.0.0.0:25              0.0.0.0:*               LISTEN      off (0.00/0/0)',
    'tcp        0      0 0.0.0.0:26              0.0.0.0:*               LISTEN      -                    off (0.00/0/0)',
    'udp        0      0 0.0.0.0:68              0.0.0.0:*                           0          23458      789/dhclient',
    'udp        0      0 0.0.0.0:69              0.0.0.0:*                           101        23459',
  ];
  assert.deepEqual((await scan(header + lines.join('\n'))).map(row => row.split(' | ').slice(2).join(' | ')), ['LISTEN | —', 'LISTEN | sshd', 'ESTABLISHED | nginx: worker', 'LISTEN | —', 'LISTEN | —', '— | dhclient', '— | —']);
});
test('LK-192 a port written as a service name is read, also a name that starts with a digit or a capital letter', async () => {
  // Without -n, ss and netstat take these names from /etc/services. 2222 is EtherNet-IP-1 and 564 is 9pfs.
  const names = ['ssh', 'EtherNet-IP-1', '9pfs', 'XSIP-network', '3com-tsmux'];
  const ss = 'State  Recv-Q Send-Q Local Address:Port          Peer Address:Port\n' + names.map(name => `LISTEN 0      128        127.0.0.1:${name}           0.0.0.0:*`).join('\n');
  assert.deepEqual(await scan(ss), names.map(name => `127.0.0.1 (this machine) | ${name} | LISTEN | —`));
  assert.deepEqual(await scan('tcp LISTEN 0 128 [::]:EtherNet-IP-1 [::]:*'), [':: (all IPv6) | EtherNet-IP-1/tcp | LISTEN | —']);
  const netstat = names.map(name => `tcp        0      0 0.0.0.0:${name}   0.0.0.0:*   LISTEN`).join('\n');
  assert.deepEqual(await scan(netstat), names.map(name => `0.0.0.0 (all IPv4) | ${name}/tcp | LISTEN | —`));
  assert.deepEqual(await scan('  TCP    0.0.0.0:9pfs    HOST:0    LISTENING', 'netstat'), ['0.0.0.0 (all IPv4) | 9pfs/tcp | LISTENING | —']);
  // "*" stands for no port.
  await assert.rejects(run('network-scan-parser', { input: 'UNCONN 0 0 *:* *:*\nUNCONN 0 0 :::* :::*\nudp 0 0 :::* :::*' }), /No ports were found/);
});
test('LK-192 ss rows in every state are shown', async () => {
  const states = ['LISTEN', 'UNCONN', 'ESTAB', 'SYN-SENT', 'SYN-RECV', 'FIN-WAIT-1', 'FIN-WAIT-2', 'TIME-WAIT', 'CLOSE-WAIT', 'LAST-ACK', 'CLOSING', 'UNKNOWN'];
  const input = 'State Recv-Q Send-Q Local Address:Port Peer Address:Port\n' + states.map((state, i) => `${state} 0 0 10.0.0.1:${80 + i} 10.0.0.2:5555`).join('\n');
  assert.deepEqual(await scan(input), states.map((state, i) => `10.0.0.1 | ${80 + i} | ${state} | —`));
  assert.deepEqual(await scan('tcp TIME-WAIT 0 0 10.0.0.1:80 10.0.0.2:5555'), ['10.0.0.1 | 80/tcp | TIME-WAIT | —']);
});
test('LK-192 nmap output is read, also the port lines alone', async () => {
  assert.deepEqual(await scan('Nmap scan report for nas.lan (192.168.1.20)\nPORT   STATE SERVICE\n22/tcp open  ssh\n'), ['nas.lan (192.168.1.20) | 22/tcp | open | ssh']);
  assert.deepEqual(await scan('22/tcp open ssh\n53/udp open|filtered domain\n'), ['— | 22/tcp | open | ssh', '— | 53/udp | open|filtered | domain']);
  await assert.rejects(run('network-scan-parser', { input: 'nothing here' }), /No ports were found/);
});

// --- RAID Calculator ---
test('LK-585 LK-586 the drive field is the total, and RAID 10 states the guaranteed and the best case', async () => {
  assert.equal(tools['raid-calculator'].fields.find(field => field.id === 'drives').label, 'Total drives in array (excluding hot spares)');
  for (const [drives, best] of [[4, 2], [8, 4]]) {
    const { stats } = await run('raid-calculator', { level: '10', drives });
    assert.equal(stats['Drive failures tolerated'], 1);
    assert.match(stats['Best case'], new RegExp(`^${best}, one in each mirror pair$`));
  }
  for (const [level, expected, capacity] of [['0', 0, 16], ['1', 3, 4], ['5', 1, 12], ['6', 2, 8]]) {
    const { stats } = await run('raid-calculator', { level });
    assert.deepEqual([stats['Drive failures tolerated'], stats['Usable capacity (TB)'], stats['Best case']], [expected, capacity, undefined], level);
  }
  await assert.rejects(run('raid-calculator', { level: '10', drives: 5 }), /RAID 10 needs an even number of drives, at least 4\./);
});

// --- Common Ports and fail2ban ---
test('LK-587 ports have a transport protocol and the right service, and jails use the log paths of the system', async () => {
  const rows = (await run('common-ports-reference', { query: '' })).table.rows, port = number => rows.find(row => row[0] === number).slice(1);
  assert.deepEqual(port('22'), ['tcp', 'SSH']);
  assert.deepEqual(port('6053'), ['tcp', 'ESPHome native API']);
  assert.match(port('9000')[1], /^Portainer web UI/);
  assert.ok(rows.every(row => /^(?:tcp|udp|udp\/tcp)$/.test(row[1])));
  for (const [service, log, filter] of [['sshd', 'sshd_log', 'sshd'], ['nginx-http-auth', 'nginx_error_log', 'nginx-http-auth'], ['nginx-limit-req', 'nginx_error_log', 'nginx-limit-req'], ['apache-auth', 'apache_error_log', 'apache-auth'], ['postfix', 'postfix_log', 'postfix[mode=auth]']]) {
    const lines = (await run('fail2ban-builder', { service })).text.split('\n');
    assert.ok(lines.includes(`logpath = %(${log})s`), service);
    assert.ok(lines.includes(`filter = ${filter}`), service);
  }
});

// --- WireGuard Generator ---
// The config of the server and that of the peer behind it.
const wireguard = async values => (await Promise.all((await run('wireguard-generator', values)).files.map(file => file.blob.text()))).join('\n');
const settings = (text, name) => [...text.matchAll(new RegExp(`^${name} = (.*)$`, 'gm'))].map(match => match[1]);
test('LK-900 an endpoint without a port gets 51820 on both sides', async () => {
  for (const [endpoint, port, written] of [['vpn.example.com', '51820', 'vpn.example.com:51820'], ['vpn.example.com:443', '443', 'vpn.example.com:443'], ['[2001:db8::1]', '51820', '[2001:db8::1]:51820'], ['2001:db8::1', '51820', '[2001:db8::1]:51820'], ['[2001:db8::1]:7000', '7000', '[2001:db8::1]:7000'], [' 203.0.113.7 ', '51820', '203.0.113.7:51820']]) {
    const text = await wireguard({ endpoint });
    assert.deepEqual([settings(text, 'ListenPort'), settings(text, 'Endpoint')], [[port], [written]], endpoint);
  }
  for (const endpoint of ['', 'vpn.example.com:', 'vpn.example.com:wg', 'http://vpn.example.com', '999.1.1.1']) await assert.rejects(run('wireguard-generator', { endpoint }), undefined, endpoint);
});
test('LK-900 address lists over several lines stay one setting, and a wrong address is refused', async () => {
  const text = await wireguard({ peerAllowed: '10.0.0.0/8\n192.168.0.0/16', dns: '1.1.1.1, lan.example' });
  assert.deepEqual(settings(text, 'AllowedIPs'), ['10.8.0.2/32', '10.0.0.0/8, 192.168.0.0/16']);
  assert.deepEqual(settings(text, 'DNS'), ['1.1.1.1, lan.example']);
  for (const values of [{ peerSubnet: '' }, { peerSubnet: '10.8.0.300/32' }, { peerAllowed: '10.0.0.0/33' }, { dns: '1.1.1' }]) await assert.rejects(run('wireguard-generator', values), undefined, JSON.stringify(values));
});

// --- Ansible Inventory Builder ---
test('Ansible Inventory Builder joins lines of one group, so that the YAML file opens', async () => {
  const result = await run('ansible-inventory-builder', { input: '# servers\nweb: a1, a2 # front\nweb: a2 a3\nlonely-line\n', sshUser: '' });
  assert.equal(result.text, '[web]\na1\na2\na3\n');
  assert.deepEqual(parse(await result.files[1].blob.text(), { uniqueKeys: true }), { web: { hosts: { a1: null, a2: null, a3: null } } });
  assert.deepEqual(result.skipped, [{ input: 'line 4: lonely-line', reason: 'no group name followed by a colon' }]);
});
