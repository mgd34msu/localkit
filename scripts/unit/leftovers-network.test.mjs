// Small faults in the developer and network tools and the playgrounds: what they write is given to the real program
// (bash, curl, ssh-keygen) where this computer has it.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { processorTime } from './processor-time.mjs';

const load = async (name) => (await import(`../../src/tools/${name}.js`)).tools;
const homelab = await load('homelab'), developer = await load('developer'), playgrounds = await load('playgrounds');
const runTool = async (tool, values = {}, helpers = {}) => {
  const result = await tool.run({ ...Object.fromEntries(tool.fields.map((field) => [field.id, field.value])), ...values }, { progress() {}, ...helpers });
  return typeof result === 'string' ? { text: result } : result;
};
const net = (id, values) => runTool(homelab[id], values), dev = (id, values) => runTool(developer[id], values), play = (id, values) => runTool(playgrounds[id], values);
const has = (program) => !spawnSync(program, ['--version']).error;
const cpu = async (work) => { const from = processorTime(); await work(); return (processorTime() - from) / 1000; };

// --- docker run ---
test('an empty `#comment` or $( ) between the options of a command is dropped, as bash does', { skip: !has('bash') }, async () => {
  const { readCommand } = await import('../../src/shared/quote.js');
  for (const line of [
    'a -e CLAIM= `#optional` -v /lib:/config img', 'a -e A=`#optional` b', 'a `` b $( ) c$()d', 'a "`#x`" "$( )" b', "a '`#x`' b", 'a -e A= `#optional` \\\n  -v /a:/b `#optional` \\\n  img', 'a $(#x\n) b', 'a ` # x y`b',
  ]) {
    const words = execFileSync('bash', ['-c', `a() { printf '%s\\0' "$@"; }; ${line}`], { encoding: 'utf8' }).split('\0').slice(0, -1);
    assert.deepEqual(readCommand(line).words, ['a', ...words], line);
  }
  assert.deepEqual(readCommand('a `id #x` $(id) $((1))').words, ['a', '$(id #x)', '$(id)', '$((1))']);
});
test('the installation command of a LinuxServer.io image gives a Compose file with its real image', async () => {
  const command = 'docker run -d \\\n  --name=plex \\\n  -e PUID=1000 \\\n  -e PLEX_CLAIM= `#optional` \\\n  -v /lib:/config \\\n  --device /dev/dri:/dev/dri `#optional` \\\n  lscr.io/linuxserver/plex:latest';
  const parsed = JSON.parse((await net('docker-run-builder', { mode: 'Parse command', command })).text);
  assert.deepEqual([parsed.image, parsed.volumes, parsed.environment, parsed.command], ['lscr.io/linuxserver/plex:latest', ['/lib:/config'], ['PUID=1000', 'PLEX_CLAIM='], undefined]);
  const { text } = await runTool((await load('textkit'))['docker-compose-converter'], { input: command });
  assert.match(text, /image: "?lscr\.io\/linuxserver\/plex:latest/);
  assert.doesNotMatch(text, /optional|command:/);
});

// --- Dockerfile Linter ---
test('a downloaded script that a shell runs after then, do or { is found', async () => {
  const { runsDownload } = await import('../../src/shared/dockerfile.js');
  for (const script of ['if true; then bash <(curl u); fi', 'for i in 1; do bash <(curl u); done', 'test -x a || { bash <(curl u); }', 'if a; then\n  sudo bash <(curl u)\nfi', 'cd /x && bash <(curl u)',
    'case x in a) bash <(curl u);; esac', 'case "$(uname -m)" in x86_64) echo a;; *) sh <(curl u);; esac', 'case $a in (a) bash <(curl u);; esac', 'case $a in "x y"|b)\n bash <(curl u);; esac', '(cd /x; curl u -o f; sh f)']) assert.equal(runsDownload(script), 'run', script);
  for (const script of ['if true; then diff <(curl u) f; fi', 'for i in 1; do cat <(curl u); done', '{ bash f <(curl u); }', 'case x in a) cat <(curl u);; esac', 'case bash in sh) curl u -o f;; esac']) assert.equal(runsDownload(script), '', script);
});
test('Dockerfile Linter takes no longer per character for a long run of spaces', async () => {
  const { lintDockerfile, readDockerfile } = await import('../../src/shared/dockerfile.js');
  const gap = ' '.repeat(30000);
  const time = await cpu(() => {
    for (const line of [`RUN curl u |${gap}sh`, `RUN case${gap}a in${gap}b) curl u${gap}`, `RUN case a${' in'.repeat(10000)} b) sh <(curl u)`, `RUN case a in ${'"a"'.repeat(10000)}`, `ENV A${gap}1`, `RUN apt-get${gap}install${gap}x`, `FROM${gap}a:1${gap}AS${gap}b`]) lintDockerfile('FROM alpine:3.20\n' + line);
  });
  assert.ok(time < 1, `${time} s`);
  const parts = readDockerfile('  FROM   a:1  AS b  \nWORKDIR\nRUN \t echo  "a  b" \t').map(({ name, args }) => [name, args]);
  assert.deepEqual(parts, [['FROM', 'a:1  AS b'], ['WORKDIR', ''], ['RUN', 'echo  "a  b"']]);
});

// --- Mail records ---
const records = async (values) => Object.fromEntries((await net('mail-auth-records', values)).table.rows.map(([name, , value]) => [name.split('.')[0] === '_dmarc' ? 'dmarc' : name.includes('._domainkey.') ? 'dkim' : 'spf', value]));
const rsaKey = 'MFwwDQYJKoZIhvcNAQEBBQADSwAwSAJBAL2nUxS0JV2jcQ8ykVhFtCTFMbXFJdrYEcVvPeVyKRTnGmy6GsVTlDpvvjSV1rYTZ9Gv5hr9yCoYkFYz0sZ6mzcCAwEAAQ==';
test('a DKIM key is taken from Base64 text, a PEM block, a record or the file of opendkim', async () => {
  const expected = `v=DKIM1; k=rsa; p=${rsaKey}`, dkim = async (dkimKey) => (await records({ dkimKey })).dkim;
  for (const key of [rsaKey, rsaKey.replace(/(.{64})/g, '$1\n'), `-----BEGIN PUBLIC KEY-----\n${rsaKey}\n-----END PUBLIC KEY-----\n`, expected, `v=DKIM1;k=rsa;p=${rsaKey};`, `p=${rsaKey}`, `v=DKIM1\\; k=rsa\\; p=${rsaKey}`, `mail._domainkey.example.com. 300 IN TXT "${expected.slice(0, 60)}" "${expected.slice(60)}"`]) assert.equal(await dkim(key), expected, key);
  const file = `mail._domainkey\tIN\tTXT\t( "v=DKIM1; h=sha256; k=rsa; "\n\t  "p=${rsaKey.slice(0, 50)}"\n\t  "${rsaKey.slice(50)}" )  ; ----- DKIM key mail for example.com`;
  assert.equal(await dkim(file), `v=DKIM1; h=sha256; k=rsa; p=${rsaKey}`);
  assert.equal(await dkim('11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo='), 'v=DKIM1; k=ed25519; p=11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=');
  assert.equal((await records({ dkimKey: '' })).dkim, undefined);
  for (const [dkimKey, message] of [['my key!', /not Base64/], ['-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----', /private key.*Paste the public key/], ['v=DKIM1; p=', /no key after p=/]]) await assert.rejects(dkim(dkimKey), message);
  await assert.rejects(records({ dkimKey: rsaKey, dkimSelector: ' ' }), /Enter the DKIM selector/);
});
test('mail records ask for the domain and leave out a report address that is not given', async () => {
  for (const domain of ['', '  ']) await assert.rejects(records({ domain }), /Enter the domain/);
  await assert.rejects(records({ domain: 'https://example.com/' }), /is a web address/);
  assert.match((await net('mail-auth-records', { domain: 'Bücher.example' })).text, /^xn--bcher-kva\.example\. IN TXT/);
  assert.equal((await records({ dmarcMail: ' ' })).dmarc, 'v=DMARC1; p=none');
  assert.equal((await records({ dmarcMail: 'a@x.example, mailto:b@x.example' })).dmarc, 'v=DMARC1; p=none; rua=mailto:a@x.example,mailto:b@x.example');
  await assert.rejects(records({ dmarcMail: 'reports' }), /"reports" is not an email address/);
  assert.equal((await records({ spfIncludes: '_spf.x.example\n192.0.2.0/24\nmx' })).spf, 'v=spf1 include:_spf.x.example ip4:192.0.2.0/24 mx ~all');
  assert.equal((await records({ spfIncludes: 'v=spf1 a -all' })).spf, 'v=spf1 a -all');
});
test('an SPF record is read from the output of dig, and a name with a star gets only that record', async () => {
  const spf = async (spfIncludes) => (await records({ spfIncludes })).spf;
  for (const typed of ['"v=spf1 include:x.example -all"', 'example.com. 300 IN TXT "v=spf1 include:x.exa" "mple -all"', '"v=spf1 include:x.example"\n"-all"'.replace('"\n"', ' ')]) assert.equal(await spf(typed), 'v=spf1 include:x.example -all', typed);
  assert.equal(await spf('"include:a.example"\n"include:b.example"'), 'v=spf1 include:a.example include:b.example ~all');
  const { table, text, note } = await net('mail-auth-records', { domain: '*.Example.com', dkimKey: rsaKey });
  assert.deepEqual(table.rows, [['*.example.com', 'TXT', 'v=spf1 include:_spf.google.com ~all']]);
  assert.match(text, /^\*\.example\.com\. IN TXT "v=spf1 [^\n]*"$/);
  assert.match(note, /Only the SPF record can stand at \*\.example\.com\. For DKIM and DMARC enter example\.com,/);
  assert.equal((await net('mail-auth-records', {})).note, undefined);
  for (const domain of ['*', 'a.*.example', '*.*.example']) await assert.rejects(records({ domain }), /not a valid part of a host name/);
});

// --- SSH ---
test('ssh-keygen finds the hashed hosts, also on another port', { skip: spawnSync('ssh-keygen', ['-?']).error }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'lk-hosts-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const key = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkvzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl';
  const hosts = [['nas.local:2222', '[nas.local]:2222'], ['[nas.local]:2222', '[nas.local]:2222'], ['NAS.local:22', 'nas.local'], ['[fe80::1]:2222', '[fe80::1]:2222'], ['fe80::1', 'fe80::1'], ['192.168.1.20', '192.168.1.20']];
  for (const [typed, stored] of hosts) {
    const { text, notes = [] } = await net('known-hosts-hasher', { host: typed });
    const file = join(folder, 'known');
    writeFileSync(file, `${text} ${key}\n`);
    assert.match(spawnSync('ssh-keygen', ['-F', stored, '-f', file], { encoding: 'utf8' }).stdout, /found: line 1/, typed);
    assert.equal(notes.length, typed.toLowerCase() === stored ? 0 : 1, typed);
  }
  for (const host of ['', 'nas.local:0', 'http://nas.local', 'ada@nas.local']) await assert.rejects(net('known-hosts-hasher', { host }), Error, host);

  // A whole file, hashed by ssh-keygen itself.
  const file = join(folder, 'hashed');
  writeFileSync(file, ['a.example', 'b.example', '[c.example]:2222'].map((host) => `${host} ${key}\n`).join(''));
  execFileSync('ssh-keygen', ['-H', '-f', file], { stdio: 'ignore' });
  const { readFileSync } = await import('node:fs');
  const entry = '# hosts\n' + readFileSync(file, 'utf8') + `d.example ${key}\n`, verify = async (host) => net('known-hosts-hasher', { mode: 'Verify host', host, entry });
  for (const [host, line] of [['a.example', 2], ['b.example', 3], ['c.example:2222', 4]]) {
    const { stats, text, note } = await verify(host);
    assert.deepEqual([stats.Match, text], ['Yes', `This host matches the hashed entry on line ${line}.`]);
    assert.match(note, /not hashed there: line 5\./);
  }
  assert.equal((await verify('c.example')).text, 'This host does not match any of the 3 hashed entries.');
  await assert.rejects(net('known-hosts-hasher', { mode: 'Verify host', entry: '|1|abc|def' }), /hashed entry on line 1 is not complete/);
});

// --- Web servers and firewalls ---
test('the nginx file has names without port and path, in the form that browsers send', async () => {
  for (const id of ['nginx-generator', 'reverse-proxy-generator']) {
    for (const [domain, name, note] of [
      ['https://app.example.local/path', 'app.example.local', /^\/path was left out/], ['app.example.local:8443', 'app.example.local', /^:8443 was left out.*after listen\.$/],
      ['Bücher.example', 'xn--bcher-kva.example', /written as xn--/], ['*.bücher.example', '*.xn--bcher-kva.example', /written as/], ['[fd00::5]:8443', '[fd00::5]', /^:8443/], ['FD00:0:0::5', '[fd00::5]', /written as \[fd00::5\]/], ['https://fd00::5/path', '[fd00::5]', /^\/path was left out.*\n?.*written as/], ['app.example.local app.example.local:8443', 'app.example.local', /8443/],
    ]) {
      const { text, notes } = await net(id, { domain });
      assert.match(text, new RegExp(`server_name ${name.replace(/[.*[\]]/g, '\\$&')};`), domain);
      assert.ok(text.includes(`/etc/ssl/private/${name}.crt;`), domain);
      assert.match(notes.join('\n'), note, domain);
    }
    for (const domain of ['app.example.local', '_', '*.a.example .b.example', '${NAME}.example', '~^www\\d+\\.example$']) {
      const { text, notes } = await net(id, { domain });
      assert.ok(text.includes(`server_name ${domain.toLowerCase().replace('${name}', '${NAME}')};`), text);
      assert.deepEqual(notes, []);
    }
    await assert.rejects(net(id, { domain: ':8443' }), /no host name/);
    await assert.rejects(net(id, { domain: 'a:b:c' }), /not an IPv6 address/);
  }
  assert.match((await net('caddyfile-generator', { domain: 'app.example.local:8443' })).text, /^app\.example\.local:8443 \{/);
});
test('Compose Analyzer reads the restart rule under deploy', async () => {
  const analyze = (rest) => net('compose-analyzer', { input: `services:\n  a:\n    image: x:1\n    ports: ["127.0.0.1:80:80"]\n${rest}` });
  for (const [rest, shown] of [['    deploy:\n      restart_policy:\n        condition: on-failure\n', 'deploy: on-failure'], ['    deploy:\n      restart_policy: {}\n', 'deploy: any'], ['    restart: always\n    deploy:\n      restart_policy:\n        condition: any\n', 'always']]) {
    const { table, stats } = await analyze(rest);
    assert.deepEqual([table.rows[0][3], stats.Warnings], [shown, 0], rest);
  }
  for (const rest of ['', '    deploy:\n      replicas: 2\n', '    deploy:\n      restart_policy:\n']) assert.match((await analyze(rest)).text, /a has no restart policy/);
});
test('GitHub Actions Linter asks for the digest of an image and the commit of an action', async () => {
  const lint = async (uses) => (await net('github-actions-linter', { input: `on: push\npermissions: {}\njobs:\n  a:\n    steps:\n      - uses: ${uses}\n` })).table?.rows[0][1];
  assert.match(await lint('docker://alpine:3.20'), /^Image is not pinned to a digest\. .*@sha256:/);
  assert.equal(await lint('docker://alpine@sha256:' + 'a'.repeat(64)), undefined);
  assert.equal(await lint('actions/checkout@v4'), 'Action is not pinned to a full commit SHA.');
});
test('a text with several YAML documents is named as such, with the line', async () => {
  const input = 'services:\n  a:\n    image: x:1\n---\nservices:\n  b:\n    image: y:1';
  for (const id of ['compose-analyzer', 'alertmanager-rules-validator', 'github-actions-linter']) await assert.rejects(net(id, { input }), (error) => /several documents\. The next one starts on line 4\. Paste one of them/.test(error.message) && !/parseAllDocuments/.test(error.message), id);
  await assert.rejects(play('openapi-explorer', { input: 'paths: {}\n---\npaths: {}' }), /several documents.*line 2/);
  // After ... the next document needs no --- line.
  await assert.rejects(net('compose-analyzer', { input: 'a: 1\n...\nb: 2' }), /The next one starts on line 3\./);
  assert.equal((await net('compose-analyzer', { input: '---\nservices:\n  a:\n    image: x:1\n' })).stats.Services, 1);
});
test('the WireGuard server sends only the address of a peer to it, not its whole network', async () => {
  const allowed = async (peerSubnet) => { const { text } = await net('wireguard-generator', { peerSubnet }); return [/AllowedIPs = (.*)/.exec(text)[1], text.match(/Address = (.*)/g)[1].slice(10)]; };
  assert.deepEqual(await allowed('10.8.0.2/24'), ['10.8.0.2/32', '10.8.0.2/24']);
  assert.deepEqual(await allowed('10.8.0.2/24, fd00::2/64'), ['10.8.0.2/32, fd00::2/128', '10.8.0.2/24, fd00::2/64']);
  // A range that starts at its first address is a network behind the peer.
  assert.deepEqual(await allowed('10.8.0.2/32, 192.168.5.0/24'), ['10.8.0.2/32, 192.168.5.0/24', '10.8.0.2/32, 192.168.5.0/24']);
});
test('ufw gets the name of an application as one word', async () => {
  const rules = (await net('ufw-builder', { rules: "Nginx Full\nallow Nginx Full comment 'web'\nufw limit Apache Secure\n'Nginx HTTP'\nOpenSSH\n22/tcp\nssh comment 'my ssh'\nallow from 10.0.0.0/8 to any port 22\nin on eth0\ndeny out 25" })).text.split('\n').slice(2, 12);
  assert.deepEqual(rules, ["ufw allow 'Nginx Full'", "ufw allow 'Nginx Full' comment web", "ufw limit 'Apache Secure'", "ufw allow 'Nginx HTTP'", 'ufw allow OpenSSH', 'ufw allow 22/tcp', "ufw allow ssh comment 'my ssh'", 'ufw allow from 10.0.0.0/8 to any port 22', 'ufw allow in on eth0', 'ufw deny out 25']);
  const more = [['allow in Nginx Full', "allow in 'Nginx Full'"], ['allow log Nginx Full', "allow log 'Nginx Full'"], ['allow from 10.0.0.0/8 to any app Nginx Full', "allow from 10.0.0.0/8 to any app 'Nginx Full'"], ['allow from 10.0.0.0/8 app Open SSH to any app Nginx Full comment my web server', "allow from 10.0.0.0/8 app 'Open SSH' to any app 'Nginx Full' comment 'my web server'"],
    ['delete allow Nginx Full', "delete allow 'Nginx Full'"], ['route allow in on eth0 out on eth1', 'route allow in on eth0 out on eth1'], ['insert 1 allow in from 192.0.2.4', 'insert 1 allow in from 192.0.2.4'], ['allow proto tcp from any to any port 80,443', 'allow proto tcp from any to any port 80,443']];
  assert.deepEqual((await net('ufw-builder', { rules: more.map(([typed]) => typed).join('\n') })).text.split('\n').slice(2, 2 + more.length), more.map(([, written]) => 'ufw ' + written));
});

// --- Requests ---
const curl = (command) => new Promise((done, failed) => execFile('sh', ['-c', command.replaceAll('curl', 'curl -sS --max-time 20')], { timeout: 60000 }, (error, stdout, stderr) => error ? failed(new Error(stderr || error.message)) : done(stdout)));
const listen = async (t) => {
  const seen = [], server = createServer((request, response) => { let body = ''; request.setEncoding('latin1').on('data', (part) => { body += part; }).on('end', () => { seen.push({ method: request.method, url: request.url, type: request.headers['content-type'] ?? '', body }); response.end('ok'); }); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  return { seen, origin: `http://127.0.0.1:${server.address().port}` };
};
test('the curl command sends one request to the address as typed', { skip: !has('curl') }, async (t) => {
  const { seen, origin } = await listen(t);
  const paths = ['/?filter[name]=x', '/?q={id}', '/?r=[1-3]', '/?x={a,b}', '/a?b=1&c=$HOME'];
  for (const path of [...paths, '/a b?c=d e']) await curl((await dev('curl-generator', { url: origin + path })).text);
  assert.deepEqual(seen.map(({ url }) => url), [...paths, '/a%20b?c=d%20e']);
  assert.equal((await dev('curl-generator', { url: 'http://h/a?b=1' })).text, "curl -X GET 'http://h/a?b=1'");
});
test('an OpenAPI operation that takes a form or a file gets a command that sends one', { skip: !has('curl') }, async (t) => {
  const { seen, origin } = await listen(t), folder = mkdtempSync(join(tmpdir(), 'lk-openapi-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const send = async (spec) => {
    const { text } = await play('openapi-explorer', { input: JSON.stringify(spec), mode: 'cURL snippets' });
    writeFileSync(join(folder, 'photo.txt'), 'PICTURE');
    await curl(text.replace(/@<\w+>/g, '@' + join(folder, 'photo.txt')));
    return { ...seen.pop(), text };
  };
  const host = origin.slice(7), swagger = (parameters, more) => ({ swagger: '2.0', host, paths: { '/login': { post: { parameters, ...more } } } });
  const login = await send(swagger([{ in: 'formData', name: 'user', type: 'string' }, { in: 'formData', name: 'a&b', type: 'string' }], { consumes: ['application/x-www-form-urlencoded'] }));
  assert.deepEqual([login.type, Object.fromEntries(new URLSearchParams(login.body))], ['application/x-www-form-urlencoded', { user: '<user>', 'a&b': '<a&b>' }]);
  const upload = await send(swagger([{ in: 'formData', name: 'user', type: 'string' }, { in: 'formData', name: 'photo', type: 'file' }]));
  assert.match(upload.type, /^multipart\/form-data; boundary=/);
  assert.match(upload.body, /name="user"\r\n\r\n<user>\r\n[^]*name="photo"; filename="photo\.txt"[^]*PICTURE/);
  const open = (content, more) => ({ openapi: '3.0.3', servers: [{ url: origin }], paths: { '/upload': { post: { requestBody: { content } } } }, ...more });
  const form = await send(open({ 'multipart/form-data': { schema: { $ref: '#/components/schemas/F' } } }, { components: { schemas: { F: { type: 'object', properties: { title: { type: 'string' }, photos: { type: 'array', items: { type: 'string', format: 'binary' } } } } } } }));
  assert.match(form.body, /name="title"\r\n\r\n<title>\r\n[^]*name="photos"; filename=[^]*PICTURE/);
  const xml = await send(open({ 'application/xml': {} }));
  assert.deepEqual([xml.type, xml.body], ['application/xml', '<body>']);
  const binary = await send(open({ 'application/octet-stream': {} }));
  assert.deepEqual([binary.type, binary.body], ['application/octet-stream', 'PICTURE']);
  for (const content of [{ 'application/json': {} }, { 'multipart/form-data': {}, 'application/json': {} }, { '*/*': {} }, undefined]) {
    const json = await send(open(content));
    assert.deepEqual([json.type, json.body], ['application/json', '{"example": true}']);
    assert.match(json.text, /-H "Content-Type: application\/json" \\\n {2}-d '\{"example": true\}'/);
  }
  assert.equal((await send(open({ 'application/vnd.api+json': {} }))).type, 'application/vnd.api+json');

  const { item } = JSON.parse((await play('openapi-explorer', { input: JSON.stringify(swagger([{ in: 'formData', name: 'user' }, { in: 'formData', name: 'photo', type: 'file' }])), mode: 'Postman collection' })).text);
  assert.deepEqual([item[0].request.header, item[0].request.body], [[], { mode: 'formdata', formdata: [{ key: 'user', value: '', type: 'text' }, { key: 'photo', type: 'file', src: [] }] }]);
});
test('headers, cURL commands and HAR files are never stored, and a result with login data is marked', async () => {
  const { isSecret } = await import('../../src/shared/fields.js');
  for (const [tools, id, field] of [...['curl-generator', 'fetch-generator', 'axios-generator', 'httpie-generator'].map((id) => [developer, id, 'headers']), [developer, 'curl-converter', 'input'], [developer, 'har-viewer', 'input'], [playgrounds, 'http-client', 'headers']]) assert.ok(isSecret(tools[id].fields.find((entry) => entry.id === field)), id);
  const request = { url: 'http://h/' };
  for (const id of ['curl-generator', 'fetch-generator', 'axios-generator', 'httpie-generator']) {
    for (const headers of ['Authorization: Bearer x', 'Accept: a/b\nCookie: a=b', 'X-Api-Key: 1']) assert.equal((await dev(id, { ...request, headers })).secret, true, id + headers);
    assert.ok(!(await dev(id, { ...request, headers: 'Accept: a/b' })).secret, id);
  }
  assert.equal((await dev('curl-converter', { input: 'curl -u ada:pw http://h/' })).secret, true);
  assert.ok(!(await dev('curl-converter', { input: 'curl http://h/' })).secret);
});
test('a recipe with login data in one of its steps ends in a result that is marked', async () => {
  const { runSteps } = await import('../../src/shared/recipes.js');
  const step = (output) => ({ name: 'S', fields: [{ id: 'input', type: 'textarea', value: '' }], run: () => output });
  const tools = { login: step({ text: 'a', secret: true }), text: step('b'), figures: step({ stats: { A: 1 } }) };
  const run = (...ids) => runSteps(ids.map((id) => ({ id, values: {} })), { text: 'x' }, { find: (id) => tools[id], accepts: () => true });
  assert.deepEqual(await run('login', 'text'), { text: 'b', secret: true });
  assert.deepEqual(await run('login', 'figures'), { stats: { A: 1 }, secret: true });
  assert.equal(await run('text', 'text'), 'b');
});
test('Cookie Inspector reads lines with their header name, also inside a whole response', async () => {
  const names = async (input) => (await dev('cookie-inspector', { input })).table.rows.map((row) => row[0]);
  assert.deepEqual(await names('Set-Cookie: a=b; Secure\nset-cookie:c=d\ne=f:g; Path=/'), ['a', 'c', 'e']);
  assert.deepEqual(await names('HTTP/1.1 200 OK\nContent-Type: text/html; charset=utf-8\nSet-Cookie: a=b\nX-Empty:\n'), ['a']);
  assert.deepEqual(await names('> GET / HTTP/1.1\n* Connected\n< HTTP/2 200\n< set-cookie: a=b\n< date: x\n'), ['a']);
  // The page behind the headers is no cookie. A list of plain cookies may have empty lines.
  assert.deepEqual(await names('HTTP/2 200\nset-cookie: a=b\n\n<html>\nx=1</html>'), ['a']);
  assert.deepEqual(await names('> GET / HTTP/1.1\n> \n< HTTP/1.1 302 Found\n< Set-Cookie: a=b\n< \n{ [5 bytes data]\n< HTTP/1.1 200 OK\n< Set-Cookie: c=d\n< \n<p>x=1'), ['a', 'c']);
  assert.deepEqual(await names('a=b\n\nc=d'), ['a', 'c']);
  await assert.rejects(names('Content-Type: text/html'), /No cookies were found/);
});
test('Base64 in a data: address may write its last characters as %3D', async () => {
  const { fromBase64 } = await import('../../src/tools/schema.js');
  const read = (input) => new TextDecoder().decode(fromBase64(input));
  for (const input of ['data:text/plain;base64,SGk%3D', 'DATA:text/plain;base64,SGk=', 'data:;base64,SGk%3d', 'SGk=', ' SGk ']) assert.equal(read(input), 'Hi', input);
  assert.deepEqual([...fromBase64('data:x;base64,%2B%2f-_')], [...Buffer.from('+/+/', 'base64')]);
  assert.throws(() => read('SGk%3D'));
  assert.equal((await dev('base64-decode', { input: 'data:text/plain;base64,SGk%3D' })).text, 'Hi');
  const { files } = await runTool((await load('textkit'))['base64-file-converter'], { mode: 'Base64 to File', input: 'Data:text/plain;base64,SGk%3D' });
  assert.equal(await files[0].blob.text(), 'Hi');
});

// --- Playgrounds ---
test('a script is prepared in a time that grows with its length, and typedCode() gives it back', async () => {
  const { editScript, typedCode } = await import('../../src/shared/script-guard.js');
  const options = { guard: '__guard', place: '__place' };
  const code = (count) => Array.from({ length: count }, (_, i) => `function f${i}(a){return a+${i}}`).join('\n');
  for (let i = 0; i < 3; i++) await editScript(code(4000), options);
  const short = await cpu(() => editScript(code(4000), options)), long = await cpu(() => editScript(code(32000), options));
  // Eight times the length. When the time grew with its square, it took more than 20 times as long.
  assert.ok(long < short * 15, `${short} s and ${long} s`);
  assert.equal(typedCode(await editScript(code(200), options)), code(200));
  for (const source of ['const a = 4 /location.x/ 2', 'for (const x of [1]) /a/.test(x)', 'x => /b/', 'const f = () => 1 /(() => 2)()', 'while (0) for (;0;) if (1) /a/;', 'async function f() { for (const a of /x/[Symbol.matchAll]("x")) yield_(a) }\nfunction yield_() {}']) {
    const made = await editScript(source, options);
    assert.equal(typedCode(made), source, source);
    new Function(made);
  }
});
test('JavaScript Playground names a line of the typed script, or none, for errors in its own functions', async () => {
  const answers = [];
  globalThis.self = { postMessage: (answer) => { if (!answer.part) answers.shift()(answer); } };
  await import('../../src/tools/script-worker.js');
  const error = async (code) => (await new Promise((done) => { answers.push(done); self.onmessage({ data: { code } }); })).error;
  for (const last of ['const r = Promise.all(5);', 'setInterval("tick()", 5)', 'setTimeout(undefined, 1000)', 'console.log("%d", Symbol("a"))', 'null.x', 'JSON.parse("{")']) assert.match(await error('const a = 1;\n' + last), /^Uncaught (?!.*\(line (?!2\)))/s, last);
  assert.match(await error('const a = 1;\nconst r = Promise.all(5);'), /\(line 2\)$/);
  assert.match(await error('const a = 1;\nsetInterval("tick()", 5)'), /has to be a function\. \(line 2\)$/);
});
