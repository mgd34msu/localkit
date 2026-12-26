// The server part of Settings, the Services wall, the update check and URL Status Batch.
// Requests that change server settings are answered by the check itself, so the tested server keeps its own.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { alteredServer } from '../altered-server.mjs';

const listen = (handler) =>
  new Promise((done) => {
    const server = createServer(handler).listen(0, '127.0.0.1', () => done({ url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() }));
  });
async function closedPort() {
  const server = await listen(() => {});
  server.close();
  return server.url;
}
const stats = { version: 'test', appVersion: '1.1.0', profile: 'full', removedEngines: [], host: '0.0.0.0', port: 8318, httpsPort: 443, httpsEnabled: false, tlsHasCert: false, hasPassword: false, passwordSource: null, hosts: ['127.0.0.1', '0.0.0.0'], container: false, canSave: true, needsSetupCode: false, uptimeSec: 60, requests: 1, bytesServed: 1, topPaths: [] };

// Opens Settings with a stand-in for the server's settings. `answer(body)` returns [status, reply].
// The port of the page is reported as the server's HTTP port, as in an ordinary installation. After a new
// port, nothing answers at the address of the page any more, until `now.port` is set back.
async function openSettings(open, { info = {}, answer = () => [200, {}], ...options } = {}) {
  const session = await open(options);
  const { page } = session;
  const sent = [];
  const now = { ...stats, port: Number(new URL(session.origin).port), ...info };
  const { port } = now;
  await page.route('**/api/stats', (route) => (now.port === port ? route.fulfill({ json: now }) : route.abort('connectionrefused')));
  await page.route(/\/api\/(server|bind)$/, (route) => {
    if (now.port !== port) return route.abort('connectionrefused');
    const body = route.request().postDataJSON();
    sent.push(body);
    const [status, reply] = answer(body, sent.length);
    if (status === 200) {
      const { httpPort = now.port, ...rest } = body;
      Object.assign(now, rest, { port: httpPort });
    }
    route.fulfill({ status, json: { ok: status === 200, saved: true, overridden: [], host: now.host, port: now.port, httpPort: now.port, httpsPort: now.httpsPort, httpsEnabled: now.httpsEnabled, hasPassword: now.hasPassword, ...reply } });
  });
  await page.goto(session.origin + '/#/settings');
  await page.waitForFunction((port) => document.querySelector('[data-bind-current]')?.textContent.includes(port), String(now.port));
  const section = page.locator('section.watch-section', { has: page.locator('[data-action="save-server"]') });
  return { ...session, sent, now, section, notice: page.locator('[data-server-notice]') };
}

export const checks = [
  {
    name: 'LK-020 LK-332 the Services wall shows running and stopped services',
    async run({ open }) {
      let requests = 0;
      const running = await listen((request, response) => {
        requests++;
        response.end('ok');
      });
      try {
        for (const plainHttp of [false, true]) {
          const { page, origin } = await open({ plainHttp });
          const stopped = await closedPort();
          await page.goto(origin + '/#/settings');
          for (const [name, url] of [['Running', running.url], ['Stopped', stopped], ['Named', running.url.replace('127.0.0.1', 'localhost')]]) {
            await page.fill('[data-service-name]', name);
            await page.fill('input[data-service-url]', url);
            await page.click('[data-action="add-service"]');
            await page.waitForFunction((text) => document.querySelector('.settings-list').textContent.includes(text), name + ' remove');
          }
          await page.goto(origin + '/#/');
          await page.waitForFunction(() => document.querySelectorAll('.service-dot').length === 3 && [...document.querySelectorAll('.service-dot')].every((dot) => dot.title !== 'Checking…'));
          const dots = await page.locator('.service-dot').evaluateAll((nodes) => nodes.map((node) => [node.className, node.title]));
          assert.deepEqual(dots, [['service-dot up', 'Reachable'], ['service-dot down', 'Unreachable'], ['service-dot up', 'Reachable']]);
        }
        assert.ok(requests >= 4, `the service received ${requests} requests`);
      } finally {
        running.close();
      }
    },
  },
  {
    tool: 'url-status-batch',
    name: 'LK-020 URL Status Batch reaches other addresses and names unusable ones',
    async run({ open }) {
      const running = await listen((request, response) => response.end('ok'));
      try {
        const session = await open();
        const stopped = await closedPort();
        const named = running.url.replace('127.0.0.1', 'localhost');
        const urls = [running.url, named, stopped, session.origin + '/healthz', '192.168.1.5:8080', running.url.replace('//', '//me:secret@')];
        const result = await session.runTool('url-status-batch', { urls: urls.join('\n') });
        assert.deepEqual(result.table.map((row) => row[1]), [
          'Reachable (status hidden)',
          'Reachable (status hidden)',
          'Unreachable',
          '200',
          'Not a full address with http:// or https://',
          'Not checked: remove the user name and password from the address',
        ]);
        assert.deepEqual(result.stats, { URLs: '6', Reachable: '3' });
      } finally {
        running.close();
      }
    },
  },
  {
    tool: 'url-status-batch',
    name: 'LK-020 URL Status Batch gives up after the chosen time',
    async run({ open }) {
      const silent = await listen(() => {});
      try {
        const session = await open();
        const started = Date.now();
        const result = await session.runTool('url-status-batch', { urls: silent.url, timeout: 1 });
        assert.equal(result.table[0][1], 'Unreachable');
        assert.ok(Number(result.table[0][2]) >= 900 && Date.now() - started < 45000, result.table[0][2] + ' ms');
      } finally {
        silent.close();
      }
    },
  },
  {
    name: 'LK-020 LK-332 the update check asks GitHub and reports each kind of answer',
    async run({ open }) {
      const { page, context, origin } = await open();
      let answer;
      let asked = 0;
      await context.route('https://api.github.com/**', (route) => {
        asked++;
        return answer ? route.fulfill({ status: answer[0], headers: { 'Access-Control-Allow-Origin': '*' }, json: answer[1] }) : route.abort();
      });
      await page.route('**/healthz', (route) => route.fulfill({ json: { ok: true, version: 'abc', appVersion: '1.1.0', uptimeSec: 1 } }));
      await page.goto(origin + '/#/admin');
      const url = 'https://github.com/mgd34msu/localkit/releases/tag/v9.9.9';
      for (const [reply, expected] of [
        [[200, { tag_name: 'v9.9.9', html_url: url }], /Version 9\.9\.9 is available — you have 1\.1\.0/],
        [[200, { tag_name: 'v1.1.0', html_url: url }], /^You are up to date: version 1\.1\.0 is the latest release\.$/],
        [[200, { tag_name: 'v1.0.1', html_url: url }], /^You are up to date: you have version 1\.1\.0, and the latest release is 1\.0\.1\.$/],
        [[404, { message: 'Not Found' }], /no published LocalKit release/],
        [[403, { message: 'rate limit' }], /status 403/],
        [null, /Could not reach GitHub/],
      ]) {
        answer = reply;
        await page.click('[data-action="check-update"]');
        await page.waitForFunction((source) => new RegExp(source).test(document.querySelector('[data-update-status]').textContent), expected.source);
        if (reply?.[1].tag_name === 'v9.9.9') assert.equal(await page.locator('[data-update-status] a').getAttribute('href'), url);
      }
      assert.equal(asked, 6);
    },
  },
  {
    name: 'LK-332 the update check says when LocalKit itself does not answer',
    async run({ open }) {
      const { page, context, origin } = await open();
      let asked = 0;
      await context.route('https://api.github.com/**', (route) => {
        asked++;
        return route.abort();
      });
      let answer;
      await page.route('**/healthz', (route) => answer(route));
      await page.goto(origin + '/#/admin');
      const stopped = 'Could not reach the LocalKit server. Check that it is running. If its address or port was changed, open LocalKit at the new one.';
      const noVersion = 'This server does not report a LocalKit version (static hosting?), so update checks do not apply.';
      for (const [reply, expected] of [
        [(route) => route.abort('connectionrefused'), stopped],
        [(route) => route.fulfill({ status: 404, body: 'Not found' }), noVersion],
        [(route) => route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad Gateway</h1>' }), stopped],
        [(route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }), noVersion],
      ]) {
        answer = reply;
        await page.click('[data-action="check-update"]');
        await page.waitForFunction((text) => document.querySelector('[data-update-status]').textContent === text, expected);
      }
      assert.equal(asked, 0);
    },
  },
  {
    name: 'LK-021 LK-278 Settings says when a change lasts only until the server restarts',
    async run({ open }) {
      const session = await openSettings(open, { info: { canSave: false }, answer: () => [200, { saved: false, hasPassword: true, passwordSource: 'settings', overridden: ['PORT', 'HTTPS_PORT'] }] });
      await session.section.getByText('last only until it restarts').first().waitFor();
      await session.page.fill('[data-server-password]', 'long password');
      await session.page.click('[data-action="server-set-password"]');
      await session.notice.getByText('Server password set').waitFor();
      const text = await session.notice.textContent();
      assert.match(text, /lasts only until it restarts/);
      assert.match(text, /After a restart, PORT and HTTPS_PORT .* apply again/);
      assert.equal(await session.page.textContent('[data-password-status]'), 'Password protection is on.');
      assert.equal(await session.page.inputValue('[data-server-password]'), '');
    },
  },
  {
    name: 'LK-022 Settings asks another device for the setup code and keeps the next one',
    async run({ open }) {
      const session = await openSettings(open, {
        plainHttp: true,
        info: { needsSetupCode: true },
        answer: ({ setupCode }) =>
          setupCode === 'AAAAA-BBBBB' ? [200, { setupCode: 'CCCCC-DDDDD' }] : setupCode === 'CCCCC-DDDDD' ? [200, { hasPassword: true, setupCode: undefined }] : [403, { needsSetupCode: true, error: 'This setup code is wrong.' }],
      });
      const { page, sent, notice } = session;
      const field = page.locator('[data-setup-code]');
      await field.waitFor();
      await page.fill('[data-https-port]', '8443');
      await field.fill('WRONG');
      await page.click('[data-action="save-server"]');
      await notice.getByText('This setup code is wrong.').waitFor();
      assert.equal(await page.inputValue('[data-https-port]'), '8443', 'the typed values stay');
      await field.fill('AAAAA-BBBBB');
      await page.click('[data-action="save-server"]');
      await notice.getByText('Server settings applied.').waitFor();
      assert.equal(await field.isVisible(), false);
      await page.fill('[data-server-password]', 'long password');
      await page.click('[data-action="server-set-password"]');
      await notice.getByText('Server password set').waitFor();
      assert.deepEqual(sent.map((body) => body.setupCode), ['WRONG', 'AAAAA-BBBBB', 'CCCCC-DDDDD']);
    },
  },
  {
    name: 'LK-281 a refused change is shown with its reason and not as a restart',
    async run({ open }) {
      const reason = 'The certificate and key could not be saved in /data (EACCES).';
      const { page, sent, notice } = await openSettings(open, { answer: () => [500, { error: reason }] });
      await page.setInputFiles('[data-tls-cert-file]', { name: 'cert.pem', mimeType: 'text/plain', buffer: Buffer.from('certificate') });
      await page.click('[data-action="save-server"]');
      await notice.getByText('Choose both the certificate and the key').waitFor();
      assert.equal(sent.length, 0);
      await page.setInputFiles('[data-tls-key-file]', { name: 'key.pem', mimeType: 'text/plain', buffer: Buffer.from('key') });
      await page.locator('.switch', { has: page.locator('[data-https-enabled]') }).click();
      await page.click('[data-action="save-server"]');
      await notice.getByText(reason).waitFor();
      assert.deepEqual(sent, [{ httpsEnabled: true, certText: 'certificate', keyText: 'key' }]);
      assert.doesNotMatch(await page.textContent('body'), /restarted on/);
    },
  },
  {
    name: 'LK-282 a file is not downloaded again on the next visit over plain HTTP',
    async run({ open, origin: tested }) {
      const file = '/ocr/eng.traineddata.gz', answers = [], server = await alteredServer(tested, { onAnswer: (path, status) => { if (path === file) answers.push(status); } });
      try {
        const { page, origin } = await open({ plainHttp: true }), sizes = [];
        for (let visit = 0; visit < 2; visit++) {
          await page.goto('about:blank');
          await page.goto(`http://${new URL(origin).hostname}:${new URL(server.origin).port}/#/`);
          sizes.push(await page.evaluate(async (file) => (await (await fetch(file)).arrayBuffer()).byteLength, file));
        }
        // The browser takes its copy, or asks whether that is still the present one.
        assert.ok(sizes[0] > 100000 && sizes[1] === sizes[0], sizes.join());
        assert.equal(answers[0], 200);
        assert.ok(answers.length < 3 && [undefined, 304].includes(answers[1]), answers.join());
      } finally { server.close(); }
    },
  },
  {
    name: 'LK-283 an invalid port is refused in the page',
    async run({ open }) {
      const { page, sent, notice } = await openSettings(open);
      for (const [field, value, expected] of [['http', '70000', /HTTP port from 1 to 65535/], ['http', '', /HTTP port from 1 to 65535/], ['http', '0', /HTTP port/], ['https', '99999', /HTTPS port from 1 to 65535/]]) {
        const before = await page.inputValue(`[data-${field}-port]`);
        await page.fill(`[data-${field}-port]`, value);
        await page.click('[data-action="save-server"]');
        await page.waitForFunction((source) => new RegExp(source).test(document.querySelector('[data-server-notice]')?.textContent), expected.source);
        await page.fill(`[data-${field}-port]`, before);
      }
      await page.click('[data-action="save-server"]');
      await notice.getByText('Nothing to apply').waitFor();
      assert.deepEqual(sent, []);
    },
  },
  {
    name: 'LK-283 after a new port, a link to the new address stays on the page',
    async run({ open }) {
      for (const plainHttp of [false, true]) {
        const { page, sent, notice, origin } = await openSettings(open, { plainHttp });
        await page.fill('[data-http-port]', '18999');
        await page.click('[data-action="save-server"]');
        const link = notice.locator('a');
        await link.waitFor();
        assert.equal(await link.getAttribute('href'), `http://${new URL(origin).hostname}:18999/#/settings`);
        assert.deepEqual(sent, [{ httpPort: 18999 }]);
        await page.goto(origin + '/#/browse');
        await page.goto(origin + '/#/settings');
        await link.waitFor();
      }
    },
  },
  {
    name: 'LK-283 the link to the new address stays beside later messages until the old address answers again',
    async run({ open }) {
      const session = await openSettings(open, { viewport: { width: 390, height: 800 }, answer: () => [200, { overridden: ['PORT'] }] });
      const { page, now, notice, origin } = session;
      const oldPort = now.port;
      const address = `http://${new URL(origin).hostname}:18999/#/settings`;
      const shows = async (text) => {
        await page.waitForFunction((words) => document.querySelector('[data-server-notice]')?.textContent.includes(words), text);
        assert.deepEqual(await notice.locator('a').evaluateAll((links) => links.map((link) => link.getAttribute('href'))), [address], `link beside "${text}"`);
        assert.match(await notice.textContent(), /This page no longer reaches it/);
      };
      await page.fill('[data-http-port]', '18999');
      await page.click('[data-action="save-server"]');
      await shows('LocalKit has a new address.');
      await page.fill('[data-server-password]', 'abc');
      await page.click('[data-action="server-set-password"]');
      await shows('Password must be at least 8 characters.');
      await page.fill('[data-server-password]', 'long password');
      await page.click('[data-action="server-set-password"]');
      await shows('Could not reach the server to change its settings.');
      await page.click('[data-action="server-clear-password"]');
      await shows('Could not reach the server to change its settings.');
      await page.click('[data-action="save-server"]');
      await shows('Nothing to apply');
      await page.fill('[data-http-port]', '70000');
      await page.click('[data-action="save-server"]');
      await shows('HTTP port from 1 to 65535');
      await page.goto(origin + '/#/browse');
      await page.goto(origin + '/#/settings');
      await shows('LocalKit has a new address.');
      await page.waitForFunction(() => document.querySelector('[data-bind-current]').textContent.includes('Could not reach the server'));
      // On localhost, the service worker opens the app again although nothing answers there.
      await page.reload();
      await shows('LocalKit has a new address.');
      assert.ok(await notice.evaluate((node) => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth), 'the message fits on a phone');
      now.port = oldPort;
      await page.goto(origin + '/#/browse');
      await page.goto(origin + '/#/settings');
      await page.waitForFunction(() => document.querySelector('[data-server-notice]')?.textContent === '');
      await page.reload();
      await page.waitForFunction((port) => document.querySelector('[data-bind-current]')?.textContent.includes(port), String(oldPort));
      assert.equal(await notice.textContent(), '');
    },
  },
  {
    name: 'LK-283 LK-306 IPv6 addresses are named, and the link to one opens',
    async run({ open }) {
      const { page, sent, notice, section, origin } = await openSettings(open, { info: { host: '::', hosts: ['127.0.0.1', '0.0.0.0', '::', '::1', 'fd00::5'] } });
      assert.deepEqual(await page.locator('[data-bind-select] option').allTextContents(), ['This machine only (127.0.0.1)', 'Local network (0.0.0.0)', 'Local network, also IPv6 (::)', 'This machine only, IPv6 (::1)', 'Only fd00::5']);
      assert.match(await section.textContent(), new RegExp(`listening on \\[::\\]:${new URL(origin).port}\\.`));
      await page.selectOption('[data-bind-select]', 'fd00::5');
      await page.click('[data-action="save-server"]');
      const link = notice.locator('a');
      await link.waitFor();
      const address = `http://[fd00::5]:${new URL(origin).port}/#/settings`;
      assert.equal(await link.getAttribute('href'), address);
      assert.equal(await link.evaluate((node) => node.href), address, 'the browser accepts the address');
      assert.deepEqual(sent, [{ host: 'fd00::5' }]);
    },
  },
  {
    name: 'LK-281 HTTPS that could not start is shown with its reason and tried again or left off',
    async run({ open }) {
      const httpsProblem = 'Port 443 needs elevated permission.';
      let works = false;
      const { page, sent, section, notice } = await openSettings(open, {
        info: { tlsHasCert: true, httpsProblem },
        answer: ({ httpsEnabled }) => (httpsEnabled && !works ? [400, { error: httpsProblem + ' Nothing was changed.' }] : [200, { httpsProblem: null }]),
      });
      await section.getByText('HTTPS is switched on but could not start. ' + httpsProblem).waitFor();
      assert.equal(await page.isChecked('[data-https-enabled]'), true);
      await page.click('[data-action="save-server"]');
      await notice.getByText('Nothing was changed.').waitFor();
      works = true;
      await page.fill('[data-https-port]', '8443');
      await page.click('[data-action="save-server"]');
      await notice.locator('a[href^="https://"]').waitFor();
      assert.deepEqual(sent, [{ httpsEnabled: true }, { httpsPort: 8443, httpsEnabled: true }]);
      const other = await openSettings(open, { info: { tlsHasCert: true, httpsProblem }, answer: () => [200, { httpsProblem: null }] });
      await other.page.locator('.switch', { has: other.page.locator('[data-https-enabled]') }).click();
      await other.page.click('[data-action="save-server"]');
      await other.notice.getByText('HTTPS is off.').waitFor();
      assert.deepEqual(other.sent, [{ httpsEnabled: false }]);
      await other.section.getByText('Certificate saved; HTTPS is off.').waitFor();
    },
  },
  {
    name: 'LK-306 the form keeps the known settings while the server cannot be asked',
    async run({ open }) {
      const { page, sent, now, notice, origin } = await openSettings(open, { info: { host: '192.168.1.5', hosts: ['127.0.0.1', '0.0.0.0', '192.168.1.5'], httpsPort: 8443 } });
      let stopped = true;
      await page.route('**/api/stats', (route) => (stopped ? route.abort('connectionrefused') : route.fulfill({ json: now })));
      await page.goto(origin + '/#/browse');
      await page.goto(origin + '/#/settings');
      await page.waitForFunction(() => document.querySelector('[data-bind-current]')?.textContent.includes('Could not reach'));
      assert.deepEqual([await page.inputValue('[data-bind-select]'), await page.inputValue('[data-http-port]'), await page.inputValue('[data-https-port]')], ['192.168.1.5', String(now.port), '8443']);
      stopped = false;
      await page.fill('[data-https-port]', '8444');
      await page.click('[data-action="save-server"]');
      await notice.getByText('applied').waitFor();
      assert.deepEqual(sent, [{ httpsPort: 8444 }]);
    },
  },
  {
    name: 'LK-303 in a container, the choices that would cut LocalKit off are closed',
    async run({ open }) {
      const { page, section } = await openSettings(open, { info: { container: true } });
      assert.equal(await page.locator('[data-bind-select] option[value="127.0.0.1"]').evaluate((option) => option.disabled), true);
      assert.equal(await page.isDisabled('[data-http-port]'), true);
      assert.match(await section.textContent(), /LOCALKIT_BIND and LOCALKIT_PORT/);
    },
  },
  {
    name: 'LK-306 a specific address in HOST is shown and not replaced by another change',
    async run({ open }) {
      const { page, sent, notice } = await openSettings(open, { info: { host: '192.168.1.5', hosts: ['127.0.0.1', '0.0.0.0', '192.168.1.5'] } });
      assert.equal(await page.inputValue('[data-bind-select]'), '192.168.1.5');
      await page.fill('[data-https-port]', '8443');
      await page.click('[data-action="save-server"]');
      await notice.getByText('applied').waitFor();
      assert.deepEqual(sent, [{ httpsPort: 8443 }]);
      await page.selectOption('[data-bind-select]', '0.0.0.0');
      await page.click('[data-action="save-server"]');
      await page.waitForFunction(() => document.querySelector('[data-bind-current]').textContent.includes('0.0.0.0'));
      assert.deepEqual(sent[1], { host: '0.0.0.0' });
    },
  },
  {
    name: 'LK-732 the empty Service URL box has no tooltip',
    async run({ open }) {
      const { page, origin } = await open();
      await page.goto(origin + '/#/settings');
      await page.locator('input[data-service-url]').waitFor();
      await page.waitForTimeout(700);
      assert.deepEqual(await page.locator('input[data-service-url]').evaluate((node) => [node.title, node.className]), ['', '']);
    },
  },
  {
    name: 'LK-768 the server password box is one line high',
    async run({ open }) {
      for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 800 }]) {
        const { page, origin } = await open({ viewport });
        await page.goto(origin + '/#/settings');
        const heights = await page.locator('[data-server-password]').evaluate((node) => [node.getBoundingClientRect().height, document.querySelector('[data-profile-name]').getBoundingClientRect().height]);
        assert.ok(heights[0] >= 30 && heights[0] <= 52, `password ${heights[0]} px, profile name ${heights[1]} px high at ${viewport.width} px width`);
      }
    },
  },
];
