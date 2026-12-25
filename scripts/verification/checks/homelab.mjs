// The home lab generators and checkers, run through the page.
import assert from 'node:assert/strict';
import QRCode from 'qrcode';

const check = (id, tool, name, run, options = {}) => ({ tool, name: `u-homelab ${id} ${name}`, async run({ open }) {
  const session = await open(options);
  await run((values, other = tool) => session.runTool(other, values), session);
  assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
} });
const file = (result, name) => {
  const found = result.files?.find((item) => item.name === name);
  assert.ok(found, `There is no file ${name}`);
  return found.bytes.toString();
};

// The squares of the QR code that the page shows, and those of a code for `text`, as rows of 0 and 1
async function codeSquares(page, selector, text) {
  const { size, data } = QRCode.create(text).modules, margin = 2;
  const shown = await page.locator(selector).evaluate(async (image, { size, margin }) => {
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight }), context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const at = (index) => Math.floor(((index + margin + 0.5) * canvas.width) / (size + 2 * margin));
    return Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => (context.getImageData(at(x), at(y), 1, 1).data[0] < 128 ? 1 : 0)).join(''));
  }, { size, margin });
  return [shown, Array.from({ length: size }, (_, y) => Array.from(data.subarray(y * size, (y + 1) * size), Number).join(''))];
}
const wireguard = async (run, session) => {
  const result = await run({ peerSubnet: '10.9.0.5/32', peerAllowed: '10.9.0.0/24' });
  const server = file(result, 'wg0.conf');
  assert.match(server, /\nAddress = 10\.9\.0\.1\/24\n/);
  assert.equal(file(result, 'laptop.conf'), result.text);
  const key = /PrivateKey = (\S+)/.exec(server)[1];
  assert.ok(result.content.includes(key), 'The config of the server is shown');
  await session.page.locator('[data-action="qr-result"]').first().click();
  assert.ok(!result.text.includes(key));
  assert.equal(result.text.match(/\[Interface\]/g).length, 1);
  assert.deepEqual(...await codeSquares(session.page, '#qr-result-dialog[open] img', result.text));
};

export const checks = [
  check('1 and 2', 'wireguard-generator', 'gives a file for each side, and a QR code of the peer alone', wireguard),
  check('1 and 2', 'wireguard-generator', 'does the same over plain HTTP', wireguard, { plainHttp: true }),
  check('1', 'wireguard-generator', 'takes a server address and refuses that of the peer', async (run) => {
    assert.match(file(await run({ serverAddress: '10.8.0.254/24' }), 'wg0.conf'), /\nAddress = 10\.8\.0\.254\/24\n/);
    assert.match((await run({ serverAddress: '10.8.0.2' })).error, /both have the address 10\.8\.0\.2/);
  }),
  check('3', 'dns-zone-builder', 'writes names in other scripts as DNS servers read them', async (run) => {
    assert.equal((await run({ type: 'MX', name: 'bücher.example', value: 'mail.bücher.example' })).text, 'xn--bcher-kva.example. 3600 IN MX 10 mail.xn--bcher-kva.example.\n');
  }),
  check('4', 'systemd-unit-generator', 'refuses a cron expression and a relative folder', async (run) => {
    assert.match((await run({ timer: true, onCalendar: '0 6 * * *' })).error ?? '', /written for cron\. Cron to Systemd Translator/);
    assert.match((await run({ timer: false, workdir: 'srv/app' })).error ?? '', /not a full path/);
    assert.match(file(await run({ timer: true, workdir: '/srv/app', onCalendar: 'Mon..Fri *-*-* 06:00 Europe/Berlin' }), 'myapp.timer'), /\nOnCalendar=Mon\.\.Fri \*-\*-\* 06:00 Europe\/Berlin\n/);
  }),
  check('5', 'alertmanager-rules-validator', 'names wrong fields and durations, not alerts with other labels', async (run) => {
    const { text, stats } = await run({ input: 'groups:\n  - name: disk\n    interval: 5 minutes\n    rules:\n      - alert: DiskFull\n        exp: 1\n        expr: disk > 80\n        for: 5 minutes\n        labels: {severity: warning}\n      - alert: DiskFull\n        expr: disk > 95\n        labels: {severity: critical}\n' });
    assert.equal(stats.Issues, '3', text);
    assert.match(text, /disk: "5 minutes" of the field "interval"[^]*field "exp"[^]*DiskFull: "5 minutes" of the field "for"/);
  }),
  check('7', 'docker-run-builder', 'names the container in compose.yaml as in run.sh', async (run) => {
    assert.match(file(await run({ name: 'web' }), 'compose.yaml'), /\n {4}container_name: web\n/);
    assert.match((await run({ name: 'web' }, 'compose-generator')).text, /\n {4}container_name: web\n/);
  }),
  check('9 and 10', 'dockerfile-generator', 'copies the files behind the install step and reads single quotes', async (run) => {
    assert.match((await run({ copyAll: false, cmd: "['node','server.js']" })).text, /\nCOPY package\*\.json \.\/\nRUN npm ci --omit=dev\nCOPY \. \.\n[^]*\nCMD \["node","server\.js"\]\n$/);
  }),
  check('c1', 'dockerfile-generator', 'reads an install step as a shell does, and escapes in an array that is nearly JSON', async (run) => {
    const text = async (values) => (await run({ copyAll: false, ...values })).text;
    assert.match(await text({ install: 'pip install -r https://example.com/requirements.txt' }), /\nWORKDIR \/app\nRUN pip install -r https:/);
    assert.match(await text({ install: 'uv pip install --system -r "requirements.txt"' }), /\nWORKDIR \/app\nCOPY requirements\.txt \.\/\nRUN uv pip/);
    assert.match(await text({ install: '--mount=type=cache,target=/root/.npm npm ci' }), /\nWORKDIR \/app\nCOPY package\*\.json \.\/\nRUN --mount/);
    assert.ok((await text({ install: 'npm ci', cmd: String.raw`["sh","-c","printf 'a\nb'",]` })).endsWith(String.raw`CMD ["sh","-c","printf 'a\nb'"]` + '\n'));
  }),
  check('c1', 'wireguard-generator', 'picks the server among several addresses, and refuses a prefix length of 0', async (run) => {
    const address = async (values) => /\nAddress = (.*)/.exec(file(await run(values), 'wg0.conf'))[1];
    assert.equal(await address({ peerAllowed: '10.8.0.7/32, 10.8.0.1/32' }), '10.8.0.1/24');
    assert.equal(await address({ peerAllowed: '10.8.0.255/32, 192.168.1.0/24' }), '10.8.0.1/24');
    const several = await run({ peerAllowed: '10.8.0.7/32, 10.8.0.9/32', peerName: 'wg0' });
    assert.match(several.content, /names several addresses in 10\.8\.0\.0\/24\. The server got 10\.8\.0\.7\./);
    assert.match(several.content, /wg0-peer\.conf, because wg0\.conf is the file of the server/);
    assert.match((await run({ peerSubnet: '10.8.0.2/0' })).error ?? '', /Peer address: 10\.8\.0\.2\/0 makes a network that reaches into the internet/);
  }),
  check('c1', 'systemd-unit-generator', 'names the right spelling of a time zone, and takes the instance of a template as folder', async (run) => {
    const refused = async (zone) => (await run({ timer: true, onCalendar: `daily ${zone}` })).error ?? '';
    assert.match(await refused('Europe/berlin'), /than the time zone Europe\/Berlin\.$/);
    // Browsers may give another name back for these.
    assert.match(await refused('us/eastern'), /than the time zone US\/Eastern\.$/);
    assert.match(await refused('Asia/kolkata'), /than the time zone Asia\/Kolkata\.$/);
    for (const zone of ['US/Eastern', 'Asia/Kolkata', 'Etc/GMT+5']) assert.match(file(await run({ timer: true, onCalendar: `daily ${zone}` }), 'myapp.timer'), /\nOnCalendar=daily /);
    assert.match(file(await run({ timer: false, name: 'app@', workdir: '%I' }), 'app@.service'), /\nWorkingDirectory=%I\n/);
  }),
  check('c2', 'wireguard-generator', 'writes names in other scripts as DNS servers read them', async (run) => {
    assert.match((await run({ endpoint: 'vpn.bücher.example:51820', dns: '1.1.1.1, bücher.example' })).text, /\nDNS = 1\.1\.1\.1, xn--bcher-kva\.example\n[^]*\nEndpoint = vpn\.xn--bcher-kva\.example:51820\n/);
  }),
  check('c2', 'dockerfile-generator', 'copies a package list that the step deletes at its end, and follows a cd', async (run) => {
    const text = async (install) => (await run({ copyAll: false, install })).text;
    assert.match(await text('pip install -r /tmp/requirements.txt && rm /tmp/requirements.txt'), /\nWORKDIR \/app\nCOPY requirements\.txt \/tmp\/requirements\.txt\nRUN pip/);
    assert.match(await text('cd frontend && npm ci'), /\nWORKDIR \/app\nCOPY frontend\/package\*\.json frontend\/\nRUN cd frontend/);
  }),
  check('c2', 'dig-parser', 'keeps the text of a record, knows rare types, and takes no sentence for a record', async (run) => {
    assert.deepEqual((await run({ input: 'example.com. 300 IN TXT "see -- link: page"\nexample.com. ZONEMD 2018031900 1 1 c68090d9' })).table, [['example.com.', 'TXT', '300', '"see -- link: page"'], ['example.com.', 'ZONEMD', '—', '2018031900 1 1 c68090d9']]);
    assert.match((await run({ input: 'Chapter 5 A new start' })).error ?? '', /No answer records were found/);
  }),
  check('c2', 'compose-analyzer', 'says that !reset takes a service out, and that an empty one is refused', async (run) => {
    const { stats, text, content } = await run({ input: 'services:\n  old: !reset null\n  web: {}\n' });
    assert.deepEqual([stats.Services, stats.Warnings], ['1', '1']);
    assert.match(text, /^Warnings:\n- web has no settings\. Docker Compose refuses the file[^\n]*$/);
    assert.match(content, /leaves this service out: old\./);
  }),
  check('c2', 'docker-run-builder', 'names --restart in Extra arguments, and reserves memory beside a GPU', async (run) => {
    assert.match((await run({ restart: 'None', extra: '--rm --restart always' })).error ?? '', /or leave --restart out of them\.$/);
    assert.match(file(await run({ extra: '--gpus all --memory-reservation 256m' }), 'compose.yaml'), /\n {8}reservations:\n {10}memory: 256m\n {10}devices:\n/);
  }),
  check('11', 'ansible-inventory-builder', 'writes a group name without spaces', async (run) => {
    const { text, content } = await run({ input: 'web servers: web1,web2' });
    assert.equal(text, '[web_servers]\nweb1\nweb2\n');
    assert.match(content, /Line 1: the group "web servers" is written as web_servers/);
  }),
  check('12 and 13', 'dig-parser', 'reads a TTL with units, a missing class and netstat of macOS', async (run) => {
    assert.deepEqual((await run({ input: 'example.com.\t5m\tIN\tA\t1.2.3.4\nexample.com.\t300\tA\t1.2.3.5' })).table, [['example.com.', 'A', '5m', '1.2.3.4'], ['example.com.', 'A', '300', '1.2.3.5']]);
    assert.deepEqual((await run({ input: 'tcp4       0      0  *.22                   *.*                    LISTEN\ntcp4       0      0  127.0.0.1.8080         *.*                    LISTEN' }, 'network-scan-parser')).table, [['* (all IPv4)', '22/tcp', 'LISTEN', '—'], ['127.0.0.1 (this machine)', '8080/tcp', 'LISTEN', '—']]);
  }),
  check('14 and 15', 'docker-run-builder', 'refuses --rm with a restart policy, and a list of services', async (run) => {
    assert.match((await run({ restart: 'unless-stopped', extra: '--rm' })).error ?? '', /does not accept --rm together with the restart policy unless-stopped/);
    assert.match((await run({ restart: 'None', extra: '--rm' })).text, / --rm nginx:latest$/);
    const { stats, text } = await run({ input: 'services:\n  - web' }, 'compose-analyzer');
    assert.equal(stats.Services, '0');
    assert.match(text, /^No services found/);
  }),
  check('16', 'common-ports-reference', 'knows MQTT and Remote Desktop, and says that its list is short', async (run) => {
    assert.deepEqual((await run({ query: 'rdp' })).table, [['3389', 'udp/tcp', 'Remote Desktop (RDP)']]);
    assert.deepEqual((await run({ query: 'mqtt' })).table.map((row) => row[0]), ['1883', '8883']);
    assert.match((await run({ query: '12345' })).text, /No match for "12345" among the \d+ common ports of this list/);
  }),
  check('17', 'raid-calculator', 'names the drives that a level needs', async (run) => {
    assert.match((await run({ level: '5', drives: 2 })).error ?? '', /RAID 5 needs at least 3 drives\./);
    assert.match((await run({ level: '10', drives: 5 })).error ?? '', /RAID 10 needs an even number of drives, at least 4\./);
  }),
  check('18', 'proxy-config-checker', 'asks for a config when the box is empty', async (run) => {
    assert.match((await run({ input: '' })).error ?? '', /Paste an nginx config/);
    assert.match((await run({ input: '' }, 'systemd-hardening-checker')).error ?? '', /Paste its unit file/);
  }),
];
