// Developer and network tools and playgrounds through the page: what is stored, what the frame runs, time limits, notes.
import assert from 'node:assert/strict';
import { inWebKit } from '../other-browsers.mjs';

const check = (tool, name, run, { mistakes = false, ...options } = {}) => ({ tool, name, async run({ open }) {
  const session = await open(options);
  await run((values, other = tool, more) => session.runTool(other, values, more), session);
  if (!mistakes) assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
} });
const stored = (page) => page.evaluate(() => JSON.stringify({ ...localStorage }));
const kept = (page, id) => page.evaluate((id) => JSON.parse(localStorage.getItem('localkit:your-files') || '[]').filter((entry) => entry.tool === id).length, id);
const until = async (test, message, seconds = 30) => {
  for (let i = 0; i < seconds * 10; i++) { if (await test()) return; await new Promise((done) => setTimeout(done, 100)); }
  assert.fail(message);
};

export const checks = [
  check('docker-compose-converter', 'drops the marker `#optional` of LinuxServer.io commands', async (run) => {
    const command = 'docker run -d --name=plex -e PLEX_CLAIM= `#optional` -v /lib:/config lscr.io/linuxserver/plex:latest';
    const { text } = await run({ input: command });
    assert.match(text, /image: "?lscr\.io\/linuxserver\/plex:latest/);
    assert.doesNotMatch(text, /optional|command:/);
    assert.match((await run({ mode: 'Parse command', command }, 'docker-run-builder')).text, /"image": "lscr\.io\/linuxserver\/plex:latest"/);
  }, { plainHttp: true }),
  check('mail-auth-records', 'takes the key out of a whole DKIM record and leaves out an empty report address', async (run) => {
    const { text } = await run({ domain: 'example.com', dmarcMail: '', dkimKey: 'mail._domainkey IN TXT ( "v=DKIM1; h=sha256; k=rsa; " "p=MIIBIjANBgkqhkiG9w0B" ) ; ----- DKIM key' });
    assert.match(text, /mail\._domainkey\.example\.com\. IN TXT "v=DKIM1; h=sha256; k=rsa; p=MIIBIjANBgkqhkiG9w0B"\n_dmarc\.example\.com\. IN TXT "v=DMARC1; p=none"$/);
    assert.equal((await run({ domain: '' })).error, 'Enter the domain, such as example.com.');
    const several = await run({ domain: 'example.com', spfIncludes: '"v=spf1 include:_spf.google.com ~all"\n"MS=ms1"' });
    assert.match(several.text, /^example\.com\. IN TXT "v=spf1 include:_spf\.google\.com ~all"\n/);
    assert.match(several.content, /Left out, because it does not belong to an SPF record: "MS=ms1"/);
    const moved = await run({ domain: 'example.com', spfIncludes: 'v=spf1 a:mail.x.example -all include:after.example' });
    assert.match(moved.content, /include:after\.example stood behind "all", where mail servers ignore it/);
    assert.match((await run({ domain: 'fd00::5' }, 'caddyfile-generator')).text, /^\[fd00::5\] \{/);
    assert.match((await run({ domain: 'a:b:c' }, 'caddyfile-generator')).error, /"a:b:c"/);
    const redirected = await run({ domain: 'example.com', spfIncludes: '"v=spf1 redirect=_spf.a.example"\n"v=spf1 mx -all"' });
    assert.match(redirected.text, /^example\.com\. IN TXT "v=spf1 mx include:_spf\.a\.example -all"\n/);
    assert.match(redirected.content, /redirect=_spf\.a\.example is written as include:_spf\.a\.example, because mail servers ignore redirect= next to -all\./);
  }),
  check('known-hosts-hasher', 'names the form that ssh stores and compares every line', async (run) => {
    const first = await run({ host: 'nas.local:2222' });
    assert.match(first.note, /Hashed as \[nas\.local\]:2222|random per entry/);
    assert.match(first.content, /Hashed as \[nas\.local\]:2222/);
    const second = await run({ host: 'b.example' });
    const both = await run({ mode: 'Verify host', host: 'b.example', entry: `${first.text} ssh-ed25519 AAAA\n${second.text} ssh-ed25519 AAAA` });
    assert.deepEqual([both.stats.Match, both.text], ['Yes', 'This host matches the hashed entry on line 2.']);
  }, { plainHttp: true }),
  check('nginx-generator', 'writes names without port and path, and other scripts as browsers send them', async (run) => {
    const { text, content } = await run({ domain: 'https://app.example.local/path bücher.example' });
    assert.match(text, /server_name app\.example\.local xn--bcher-kva\.example;/);
    assert.match(content, /\/path was left out/);
    assert.match((await run({ domain: '[FD00:0:0::5]' })).text, /listen 443 ssl;\n {2}listen \[::\]:443 ssl;\n {2}server_name \[fd00::5\];/);
    assert.match((await run({ domain: '[abc]' })).error, /"\[abc\]" is not an IPv6 address/);
    assert.match((await run({ domain: '[fd00::5' })).error, /"\[fd00::5" is not a host name/);
    assert.match((await run({ input: 'services:\n  a:\n    image: x:1\n    deploy:\n      restart_policy:\n        condition: any' }, 'compose-analyzer')).content, /deploy: any/);
    assert.match((await run({ input: 'a: 1\n---\nb: 2' }, 'compose-analyzer')).error, /several documents.*line 2/);
    assert.match((await run({ input: 'on: push\npermissions: {}\njobs:\n  a:\n    steps:\n      - uses: docker://alpine:3.20' }, 'github-actions-linter')).content, /Image is not pinned to a digest/);
    assert.match((await run({ peerSubnet: '10.8.0.2/24' }, 'wireguard-generator')).files[0].bytes.toString(), /AllowedIPs = 10\.8\.0\.2\/32/);
    assert.match((await run({ rules: 'Nginx Full' }, 'ufw-builder')).text, /ufw allow 'Nginx Full'/);
    const rules = await run({ rules: "3CX Phone System comment don't close" }, 'ufw-builder');
    assert.match(rules.text, /ufw allow '3CX Phone System' comment 'don’t close'/);
    assert.match(rules.content, /Line 1: ufw takes no ' in a comment/);
    const typed = await run({ rules: 'Allow 22\n22 tcp\n80, 443/tcp\nNginx Full from 10.0.0.1' }, 'ufw-builder');
    assert.deepEqual(typed.text.split('\n').slice(2, 6), ['ufw allow 22', 'ufw allow 22/tcp', 'ufw allow 80,443/tcp', "ufw allow from 10.0.0.1 to any app 'Nginx Full'"]);
    assert.match((await run({ rules: '22\n80,443' }, 'ufw-builder')).error, /Line 2: ufw needs a protocol for several ports/);
    assert.match((await run({ rules: '22\n192.168.1.10:22' }, 'ufw-builder')).error, /Line 2: .*Write "from 192\.168\.1\.10 to any port 22"/);
    assert.match((await run({ rules: '22/tcp 80/tcp' }, 'ufw-builder')).error, /Write each port on its own line/);
    assert.match((await run({ rules: '22 ssh' }, 'ufw-builder')).error, /Write a remark as "comment ssh"/);
    assert.match((await run({ rules: '443 Webserver' }, 'ufw-builder')).content, /Line 1: "443 Webserver" was read as the name of an application/);
    const cookies = (await run({ input: 'Set-Cookie: a=b\nContent-Type: text/html\n\n<p class="x">hi</p>\nc=d' }, 'cookie-inspector')).stats;
    assert.equal(cookies.Cookies, '2');
    assert.match((await run({ input: 'HTTP/1.1 200 OK\nContent-Type: text/html\n\n<p class="x">hi</p>' }, 'cookie-inspector')).error, /No cookies were found/);
    assert.match((await run({ input: 'FROM alpine:3.20\nRUN curl u -o f && chmod +x f && ./f' }, 'dockerfile-linter')).content, /Running a downloaded script or program without checking it/);
    assert.match((await run({ input: 'FROM alpine:3.20\nWORKDIR /tmp\nRUN curl u -o f\nRUN install -m 755 f /usr/local/bin/f\nRUN f --help' }, 'dockerfile-linter')).content, /Line 5\s*Warning\s*Running a downloaded script or program without checking it/);
  }),
  check('html-playground', 'a handler runs as it was typed, also with text such as "one = " in it', async (run, { page }) => {
    const frame = () => page.locator('#result iframe').contentFrame(), empty = { css: '', script: '' };
    await run({ ...empty, html: `<ul id="list"></ul><button id="add" onclick="for (const name of ['Milk', 'Bread']) list.innerHTML += '<li onclick=this.remove()>' + name + '</li>'">Add</button>` });
    await frame().locator('#add').click();
    // Read as a script of the page reads it. In Safari the handler holds additions that no script gets to see.
    assert.equal(await frame().locator('#list').evaluate((list) => list.innerHTML), '<li onclick="this.remove()">Milk</li><li onclick="this.remove()">Bread</li>');
    await frame().locator('#list li').first().click();
    assert.equal(await frame().locator('#list li').count(), 1);
    await run({ ...empty, html: `<p id="out">no</p><script>var once = 1;</script><button id="go" onclick="once == 1 && [1, 2].forEach(n => { out.textContent = 'turn One = ' + n + &quot; on /on=&copy; &quot; })">Go</button>` });
    await frame().locator('#go').click();
    assert.equal(await frame().locator('#out').textContent(), 'turn One = 2 on /on=© ');
    // Text that a script of the page adds goes the same way.
    await run({ ...empty, html: '<p id="out">no</p><div id="box"></div>', script: `box.innerHTML = '<button id="go" onclick="for (const n of [1]) out.textContent = \\'the one = \\' + n">Go</button>'` });
    await frame().locator('#go').click();
    assert.equal(await frame().locator('#out').textContent(), 'the one = 1');
  }, { plainHttp: true }),
  check('javascript-playground', 'names a line of the typed script for a mistake in a call', async (run) => {
    assert.equal((await run({ input: 'const a = 1;\nconst r = Promise.all(5);' })).error, 'Uncaught TypeError: value is not iterable (line 2)');
    assert.match((await run({ input: 'const a = 1;\nsetInterval("tick()", 5)' })).error, /has to be a function\. \(line 2\)$/);
  }),
  check('curl-generator', 'headers and cURL commands with login data stay out of the storage, the other fields stay', async (run, { page }) => {
    for (const id of ['curl-generator', 'fetch-generator', 'axios-generator', 'httpie-generator']) await run({ url: 'http://127.0.0.1/' + id, headers: 'Authorization: Bearer SECRETTOKEN' }, id);
    await run({ input: "curl 'https://a.example/api' -H 'Cookie: session=SECRETTOKEN'", target: 'Axios' }, 'curl-converter');
    await run({ url: page.url().split('/#')[0] + '/healthz', headers: 'X-Test: SECRETTOKEN' }, 'http-client');
    await until(async () => /127\.0\.0\.1\/httpie-generator/.test(await stored(page)), 'The address is not in the draft');
    const all = await stored(page);
    assert.doesNotMatch(all, /SECRETTOKEN/);
    assert.match(all, /draft:curl-converter[^}]*Axios/);
    assert.equal(await kept(page, 'curl-generator') + await kept(page, 'curl-converter'), 0);
    await run({ url: 'http://127.0.0.1/', headers: 'Accept: text/plain' });
    await until(() => kept(page, 'curl-generator'), 'A result without login data is not in Your Files');
  }),
  check('curl-converter', 'login data that version 1.1.0 stored is removed when the page opens, everything else stays', async (run, { page }) => {
    const steps = [{ id: 'curl-converter', kind: 'auto', values: { input: 'curl -u a:SECRETTOKEN http://h/', target: 'HTTPie' } }];
    await run({ url: 'http://h/' }, 'curl-generator');
    await page.evaluate((steps) => {
      localStorage.setItem('localkit:draft:http-client', JSON.stringify({ url: 'http://10.0.0.9/', headers: 'Cookie: a=SECRETTOKEN', body: 'kept' }));
      const preferences = JSON.parse(localStorage.getItem('localkit:preferences') || '{}');
      localStorage.setItem('localkit:preferences', JSON.stringify({ ...preferences, recipes: [{ id: 'custom-1', title: 'Old', steps }] }));
    }, steps);
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#tool-form'));
    const all = await stored(page);
    assert.doesNotMatch(all, /SECRETTOKEN/);
    assert.match(all, /HTTPie.*ask/s);
    await page.evaluate(() => { location.hash = '#/tool/http-client'; });
    await page.waitForFunction(() => document.querySelector('#tool-form [name="headers"]'));
    assert.deepEqual(await page.locator('#tool-form').evaluate((form) => [form.elements.url.value, form.elements.headers.value, form.elements.body.value]), ['http://10.0.0.9/', '', 'kept']);
  }),
  check('http-client', 'says that a GET request goes without its body', async (run, { page, openTool }) => {
    await openTool('http-client');
    const url = page.url().split('/#')[0] + '/healthz';
    assert.match((await run({ url, body: 'a=1' })).note, /cannot send a body with GET.*Choose POST/);
    const plain = await run({ url, body: '' });
    assert.deepEqual([plain.error, plain.note, plain.stats.Status], [undefined, undefined, '200 OK']);
  }),
  check('regex-tester', 'the time limit starts when the part that runs expressions is loaded', async (run, { page }) => {
    await page.route(/regex-worker/, async (route) => { await new Promise((done) => setTimeout(done, 2500)); await route.continue(); });
    assert.equal((await run({ input: 'abc', pattern: 'b', flags: 'g' })).stats.Matches, '1');
    await page.unroute(/regex-worker/);
    // WebKit gives up such an expression by itself, long before the time limit.
    if (!inWebKit) assert.match((await run({ input: 'a'.repeat(40) + 'b', pattern: '^(a+)+$', flags: '' })).error, /took too long/);
    assert.match((await run({ input: 'a', pattern: '(' }, 'regex-splitter')).error, /regular expression|unterminated parenthetical/i); // the browser's own words, the last ones in Firefox
    assert.match((await run({ input: 'a1b2', pattern: '\\d', flags: 'g' }, 'regex-match-extractor')).text, /"match": "1"/);
  }),
  check('cookie-inspector', 'reads a line with its header name, and Base64 Decode a data: address with %3D', async (run) => {
    const { table, text } = await run({ input: 'HTTP/1.1 200 OK\nSet-Cookie: a=b; Secure' });
    assert.deepEqual([table.length, table[0][0], text], [1, 'a', 'a: No HttpOnly, No SameSite']);
    assert.equal((await run({ input: 'data:text/plain;base64,SGk%3D' }, 'base64-decode')).text, 'Hi');
  }),
  check('openapi-explorer', 'writes a form for an operation that takes one', async (run) => {
    const input = JSON.stringify({ swagger: '2.0', host: 'h', paths: { '/login': { post: { consumes: ['application/x-www-form-urlencoded'], parameters: [{ in: 'formData', name: 'user', type: 'string' }] } } } });
    const { text } = await run({ input, mode: 'cURL snippets' });
    assert.match(text, /-X POST \\\n {2}'http:\/\/h\/login' \\\n {2}--data-urlencode 'user=<user>'\n/);
    assert.match((await run({ url: 'http://h/?filter[name]=x' }, 'curl-generator')).text, /^curl --globoff -X GET 'http:\/\/h\/\?filter\[name\]=x'$/);
  }),
  check('dockerfile-linter', 'answers soon for a line with many spaces, and finds a script that is run after then', async (run) => {
    const started = Date.now();
    const { content } = await run({ input: `FROM alpine:3.20\nRUN curl u |${' '.repeat(80000)}sh\nRUN if true; then bash <(curl u); fi` }, undefined, { timeout: 12000 });
    assert.match(content, /remote script into a shell[^]*downloaded script or program without checking it/);
    assert.ok(Date.now() - started < 12000);
  }),
];
