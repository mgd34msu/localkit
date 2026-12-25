// The network, monitoring and planning tools and the schedule and address tools, run through the page.
import assert from 'node:assert/strict';

const check = (id, tool, name, run, options = {}) => ({ tool, name: `LK-${id} ${name}`, async run({ open }) {
  const session = await open(options);
  await run((values, other = tool) => session.runTool(other, values), session);
  assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
} });
const file = (result, name) => result.files.find((item) => item.name === name).bytes.toString();
const nextRuns = (result) => result.text.split('Next runs:\n')[1].split('\n');

export const checks = [
  check('165', 'email-normalizer', 'keeps the dots of addresses outside Gmail', async (run) => {
    assert.equal((await run({ input: 'jane.q.doe@outlook.com\n+tag@example.com\nFirst.Last+x@googlemail.com' })).text, 'jane.q.doe@outlook.com\n+tag@example.com\nFirstLast@gmail.com');
  }),
  check('166', 'ipv6-ula-generator', 'writes addresses that start with fd', async (run) => {
    for (const prefixBits of ['48', '56', '64']) {
      const { text } = await run({ prefixBits });
      for (const address of text.split('\n')) {
        assert.match(address, /^fd[0-9a-f]{2}:/);
        assert.equal(new URL(`http://[${address}]/`).hostname, `[${address}]`);
      }
    }
  }),
  check('189', 'mac-address-generator', 'puts ff:fe into the link-local address', async (run) => {
    for (const [mac, address] of (await run({ count: 20 })).table) {
      const [a, b, c, d, e, f] = mac.split(':').map((part) => parseInt(part, 16));
      assert.equal(new URL(`http://[${address}]/`).hostname, new URL(`http://[fe80::${((a ^ 2) << 8 | b).toString(16)}:${(c << 8 | 0xff).toString(16)}:${(0xfe00 | d).toString(16)}:${(e << 8 | f).toString(16)}]/`).hostname, mac);
    }
  }),
  check('190', 'prometheus-config-generator', 'keeps the ports of the default targets', async (run) => {
    const { text } = await run({});
    assert.deepEqual([...text.matchAll(/job_name: (.*)/g)].map((match) => match[1]), ['"node"', '"cadvisor"']);
    assert.deepEqual([...text.matchAll(/targets: (.*)/g)].map((match) => match[1]), ['["192.168.1.20:9100"]', '["192.168.1.20:8080"]']);
  }),
  check('191', 'github-actions-generator', 'writes the default and typed commands into the workflow', async (run) => {
    assert.match((await run({})).text, /\n {8}run: \|\n {10}npm ci\n {10}npm test\n/);
    const typed = await run({ commands: 'make build\nmake test' }).catch(() => null);
    assert.ok(typed, 'the form has a box for the commands');
    assert.match(typed.text, /\n {10}make build\n {10}make test\n/);
  }),
  // Version 1.1.0 called the field "run". Links and recipes made then still fill the box.
  check('191', 'github-actions-generator', 'takes the commands of an older link', async (run, session) => {
    const state = Buffer.from(JSON.stringify({ name: 'Old', run: 'make old' })).toString('base64url');
    await session.openTool(`github-actions-generator?d=${state}`);
    assert.equal(await session.page.locator('#tool-form textarea').inputValue(), 'make old');
    await session.page.locator('#tool-form #run').click();
    await session.page.locator('#result .text-output').waitFor();
    assert.match(await session.page.locator('#result .text-output').textContent(), /\n {10}make old\n/);
  }),
  check('192', 'network-scan-parser', 'reads ss -tulnp and netstat -tlnp output', async (run) => {
    const ss = await run({ input: 'Netid State  Recv-Q Send-Q Local Address:Port  Peer Address:PortProcess\nudp   UNCONN 0      0      127.0.0.53%lo:53         0.0.0.0:*\ntcp   LISTEN 0      128          0.0.0.0:22         0.0.0.0:*    users:(("sshd",pid=1,fd=3))\n' });
    assert.deepEqual(ss.table.map((row) => row[1]), ['53/udp', '22/tcp']);
    const netstat = await run({ input: 'Proto Recv-Q Send-Q Local Address  Foreign Address  State  PID/Program name\ntcp        0      0 127.0.0.1:5432   0.0.0.0:*   LISTEN  123/postgres\n' });
    assert.deepEqual(netstat.table, [['127.0.0.1 (this machine)', '5432/tcp', 'LISTEN', 'postgres']]);
  }),
  check('193', 'network-scan-parser', 'shows the address a socket listens on', async (run) => {
    const { table } = await run({ input: 'State  Recv-Q Send-Q Local Address:Port  Peer Address:PortProcess\nLISTEN 0 4096 127.0.0.1:5432 0.0.0.0:*\nLISTEN 0 128 192.168.1.5:80 0.0.0.0:*\n' });
    assert.deepEqual(table.map((row) => row[0]), ['127.0.0.1 (this machine)', '192.168.1.5']);
  }),
  check('539', 'crontab-generator', 'lists only days that match both fields when one starts with *', async (run) => {
    assert.ok(nextRuns(await run({ dom: '*/2', dow: '1' })).every((line) => /^- Mon, \d[13579] |^- Mon, [012][13579] |^- Mon, 3[13] /.test(line)));
    assert.ok(nextRuns(await run({ dom: '13', dow: '*/1' })).every((line) => / 13 /.test(line)));
  }),
  check('889', 'crontab-generator', 'refuses a stray comma and takes names', async (run) => {
    assert.match((await run({ hour: '9,' })).error ?? '', /a value is missing/);
    const named = await run({ hour: '9', dow: 'MON-FRI', month: 'jan' });
    assert.equal(named.error, undefined);
    assert.ok(nextRuns(named).every((line) => / Jan /.test(line) && !/Sat|Sun/.test(line)));
  }),
  check('540', 'ipv4-range-expander', 'takes the short form of a range above 128', async (run) => {
    assert.equal((await run({ input: '192.168.1.10-12' })).text, '192.168.1.10\n192.168.1.11\n192.168.1.12');
    assert.match((await run({ input: '10.0.0.250-300' })).error ?? '', /not a number from 0 to 255/);
  }),
  check('584', 'github-actions-linter', 'finds pull_request_target in a list of events', async (run) => {
    const result = await run({ input: 'on: [push, pull_request_target]\npermissions: {}\njobs: {}\n' });
    assert.equal(result.stats.Issues, '1');
    assert.match(result.table[0][1], /pull_request_target/);
  }),
  check('584', 'github-actions-linter', 'follows a pipe onto the next line and past a here-document', async (run) => {
    const script = ['cat <<EOF > note', "It's ready", 'EOF', 'curl -fsSL https://x.example/install.sh |', '  sh'].map((line) => `          ${line}`).join('\n');
    const result = await run({ input: `on: [pull_request_target]\npermissions: {}\njobs:\n  a:\n    steps:\n      - run: |\n${script}\n` });
    assert.equal(result.stats.Issues, '2');
    assert.equal(result.table[1][1], 'A remote script is piped into a shell or interpreter.');
  }),
  check('584', 'github-actions-linter', 'follows a download through groups and quoted scripts', async (run) => {
    const steps = ['{ curl u || exit 1; } | sh', 'for u in a b; do curl $u; done | sh', 'ssh host "curl u | sh"', 'echo "$(curl u | sh)"', 'curl u && echo a | sh', 'echo "curl u | sh"'];
    const result = await run({ input: `on: push\npermissions: {}\njobs:\n  a:\n    steps:\n${steps.map((step) => `      - run: ${JSON.stringify(step)}\n`).join('')}` });
    // The first four run the download. The last two only look alike.
    assert.equal(result.stats.Issues, '4');
  }),
  check('190', 'prometheus-config-generator', 'leaves a comment out of the job name', async (run) => {
    const { text } = await run({ jobs: 'node # main\nx # http://a' });
    assert.deepEqual([...(text ?? '').matchAll(/job_name: (.*)/g)].map((match) => match[1]), ['"node"', '"x"']);
  }),
  check('192', 'network-scan-parser', 'shows every ss state, and no process number for netstat -e', async (run) => {
    const ss = await run({ input: 'State Recv-Q Send-Q Local Address:Port Peer Address:Port\nTIME-WAIT 0 0 10.0.0.1:80 10.0.0.2:5555\nLISTEN 0 5 0.0.0.0:22 0.0.0.0:*\n' });
    assert.deepEqual(ss.table.map((row) => row[2]), ['TIME-WAIT', 'LISTEN']);
    const netstat = await run({ input: 'tcp 0 0 0.0.0.0:22 0.0.0.0:* LISTEN 0 23456\ntcp 0 0 0.0.0.0:23 0.0.0.0:* LISTEN 812/sshd             off (0.00/0/0)\n' });
    assert.deepEqual(netstat.table.map((row) => row[3]), ['—', 'sshd']);
  }),
  check('192', 'network-scan-parser', 'reads ports written as service names', async (run) => {
    const ss = await run({ input: 'State Recv-Q Send-Q Local Address:Port Peer Address:Port\nLISTEN 0 128 0.0.0.0:EtherNet-IP-1 0.0.0.0:*\nLISTEN 0 128 0.0.0.0:9pfs 0.0.0.0:*\n' });
    assert.deepEqual(ss.table?.map((row) => row[1]), ['EtherNet-IP-1', '9pfs']);
    const netstat = await run({ input: 'tcp 0 0 0.0.0.0:9pfs 0.0.0.0:* LISTEN\n' });
    assert.deepEqual(netstat.table?.map((row) => row[1]), ['9pfs/tcp']);
  }),
  check('899', 'alertmanager-rules-validator', 'takes the expression 0', async (run) => {
    const result = await run({ input: 'groups:\n  - name: g\n    rules:\n      - record: job:errors:base\n        expr: 0\n      - alert: Always\n        expr: 0\n        labels: {severity: 0}\n' });
    assert.equal(result.stats.Issues, '0');
    assert.deepEqual(result.table, [['Always', '0', '0']]);
  }),
  check('190', 'prometheus-config-generator', 'explains how to write a pasted URL', async (run) => {
    assert.match((await run({ jobs: 'http://h:9100' })).error ?? '', /without http:\/\/ and without a path/);
  }),
  check('190', 'prometheus-config-generator', 'takes targets separated by spaces', async (run) => {
    assert.match((await run({ jobs: 'node: h1:9100 h2:9100' })).text ?? '', /targets: \["h1:9100", "h2:9100"\]/);
  }),
  check('898', 'cidr-overlap-analyzer', 'takes spaces around the slash, as the range expander does', async (run) => {
    assert.equal((await run({ input: '192.168.1.0 / 24\n192.168.1.0/25' })).stats?.Overlaps, '1');
    assert.equal((await run({ input: '192.168.1.0 / 30' }, 'ipv4-range-expander')).stats?.Addresses, '4');
  }),
  check('899', 'alertmanager-rules-validator', 'reads merge keys', async (run) => {
    const result = await run({ input: 'groups:\n  - name: a\n    rules:\n      - &d {alert: X, expr: up, labels: {severity: page}}\n      - <<: *d\n        alert: Y\n' });
    assert.equal(result.stats.Issues, '0');
    assert.deepEqual(result.table, [['X', 'page', 'up'], ['Y', 'page', 'up']]);
  }),
  check('585', 'raid-calculator', 'asks for the total number of drives', async (run, session) => {
    await session.openTool('raid-calculator');
    assert.match(await session.page.locator('#tool-form').textContent(), /Total drives in array \(excluding hot spares\)/);
  }),
  check('586', 'raid-calculator', 'states the guaranteed and the best case of RAID 10', async (run) => {
    const { stats } = await run({ level: '10' });
    assert.equal(stats['Drive failures tolerated'], '1');
    assert.equal(stats['Best case'], '2, one in each mirror pair');
  }),
  check('587', 'common-ports-reference', 'gives port 22 as tcp and 6053 as ESPHome', async (run) => {
    assert.deepEqual((await run({ query: 'ssh' })).table, [['22', 'tcp', 'SSH']]);
    assert.deepEqual((await run({ query: '6053' })).table, [['6053', 'tcp', 'ESPHome native API']]);
    assert.match((await run({ service: 'apache-auth' }, 'fail2ban-builder')).text, /\nlogpath = %\(apache_error_log\)s\n/);
  }),
  check('890', 'eta-calculator', 'never shows 60 minutes', async (run) => {
    assert.equal((await run({ distance: 239, speed: 120 })).stats['Travel time'], '2h 00m');
  }),
  check('898', 'cidr-overlap-analyzer', 'refuses numbers above 255', async (run) => {
    assert.match((await run({ input: '999.999.0.0/16\n10.0.1.44/32' })).error ?? '', /not a number from 0 to 255/);
  }),
  check('899', 'alertmanager-rules-validator', 'accepts recording rules', async (run) => {
    const result = await run({ input: 'groups:\n  - name: g\n    rules:\n      - record: job:up:sum\n        expr: sum(up) by (job)\n      - alert: Down\n        expr: up == 0\n        labels: {severity: page}\n' });
    assert.equal(result.stats.Issues, '0');
    assert.equal(file(result, 'alert_rules.yml').includes('record:'), true);
  }),
  check('900', 'wireguard-generator', 'uses 51820 for an endpoint without a port', async (run) => {
    const result = await run({ endpoint: 'vpn.example.com' });
    assert.match(file(result, 'wg0.conf'), /\nListenPort = 51820\n/);
    assert.match(result.text, /\nEndpoint = vpn\.example\.com:51820\n/);
  }),
  check('900', 'wireguard-generator', 'works over plain HTTP', async (run) => {
    assert.match((await run({ endpoint: 'vpn.example.local' })).text, /\nEndpoint = vpn\.example\.local:51820\n/);
  }, { plainHttp: true }),
];
