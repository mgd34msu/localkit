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
  check('11', 'ansible-inventory-builder', 'writes a group name without spaces', async (run) => {
    const { text, content } = await run({ input: 'web servers: web1,web2' });
    assert.equal(text, '[web_servers]\nweb1\nweb2\n');
    assert.match(content, /Line 1: the group "web servers" is written as web_servers/);
  }),
];
