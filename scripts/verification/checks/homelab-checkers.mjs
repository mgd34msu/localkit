// The Dockerfile, .env, reverse proxy, systemd, DNS, hosts and SSH tools, run through the page.
import assert from 'node:assert/strict';

const check = (id, tool, name, run, options = {}) => ({ tool, name: `LK-${id} ${name}`, async run({ open }) {
  const session = await open(options);
  await run(async (values, other = tool) => {
    const result = await session.runTool(other, values);
    // A finding-free result shows no "undefined".
    assert.notEqual(result.text, 'undefined', other);
    return result;
  });
  assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
} });
const file = (result, name) => result.files.find((item) => item.name === name).bytes.toString();
const messages = (result) => result.table.map((row) => `${row[0]}: ${row.at(-1)}`);

const nginxPair = 'server {\n  listen 80;\n  server_name git.example;\n  return 301 https://$host$request_uri;\n}\nserver {\n  listen 443 ssl;\n  server_name git.example;\n}\n';
const ed25519 = 'AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkvzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl';
// A key and its certificate, made with ssh-keygen -s.
const certified = 'AAAAC3NzaC1lZDI1NTE5AAAAIA8VyuGwOOdecI6SbKv7QzCZ1V2czhSxwPjLLLeYnTer';
const certificate = 'AAAAIHNzaC1lZDI1NTE5LWNlcnQtdjAxQG9wZW5zc2guY29tAAAAIG2GqS10gZb+bWQOynlZdP9m6Xmkg1GJoD2DhWpWKxbUAAAAIA8VyuGwOOdecI6SbKv7QzCZ1V2czhSxwPjLLLeYnTerAAAAAAAAAAAAAAABAAAAAmlkAAAABwAAAANhZGEAAAAAay0TzAAAAABtDPZAAAAAAAAAAIIAAAAVcGVybWl0LVgxMS1mb3J3YXJkaW5nAAAAAAAAABdwZXJtaXQtYWdlbnQtZm9yd2FyZGluZwAAAAAAAAAWcGVybWl0LXBvcnQtZm9yd2FyZGluZwAAAAAAAAAKcGVybWl0LXB0eQAAAAAAAAAOcGVybWl0LXVzZXItcmMAAAAAAAAAAAAAADMAAAALc3NoLWVkMjU1MTkAAAAg+z9rDWoywB++U7jS4IztluiejbMmHuT/idE4Dqz5qLgAAABTAAAAC3NzaC1lZDI1NTE5AAAAQLj3cLtxtwLo1OGZXfKe3UG5s5ENdorD2Tt7psGiyn2eL2DjYvTE27ErVO9zI30XNhnDI8owu7zYTKvdf7f4VAM=';

export const checks = [
  check('183', 'dockerfile-linter', 'warns only about base images without a version', async (run) => {
    const pinned = await run({ input: 'FROM node:22-alpine AS build\nFROM build\nFROM alpine@sha256:1e42bbe2508154c9\nFROM scratch\nCOPY --from=build /a /a\nUSER app\nHEALTHCHECK NONE\n' });
    assert.deepEqual(messages(pinned), []);
    assert.match(pinned.content, /No issues found/);
    for (const from of ['FROM ubuntu AS build', 'FROM ubuntu:latest AS build', 'FROM --platform=linux/amd64 ubuntu']) assert.match(messages(await run({ input: from + '\nUSER app\n' })).join(), /Line 1: Base image is not pinned/, from);
    const generated = (await run({}, 'dockerfile-generator')).text;
    assert.doesNotMatch(messages(await run({ input: generated })).join(), /pinned/);
  }),
  check('569', 'dockerfile-linter', 'reads continued lines as one instruction and knows that root is root', async (run) => {
    const good = 'FROM debian:12\nRUN apt-get update \\\n && apt-get install -y curl \\\n && rm -rf /var/lib/apt/lists/*\nRUN pip install \\\n --no-cache-dir flask\nUSER app\nHEALTHCHECK NONE\n';
    assert.deepEqual(messages(await run({ input: good })), []);
    assert.deepEqual(messages(await run({ input: 'FROM debian:12\nRUN curl -s https://x.example/i \\\n | sh\nUSER 0:0\nHEALTHCHECK NONE\n' })), ['Line 2: Piping a remote script into a shell or interpreter.', 'Line 4: USER 0:0 is the root user. The container runs as root.']);
    assert.deepEqual(messages(await run({ input: 'FROM debian:12\nUSER app\nCOPY <<END-OF-FILE /x\nFROM ubuntu\nUSER root\nEND-OF-FILE\nRUN apt-get install -y x && rm -rf /var/lib/apt\nHEALTHCHECK NONE\n' })), []);
    assert.match(messages(await run({ input: 'FROM debian:12\nUSER "root"\nHEALTHCHECK NONE\n' })).join(), /root is the root user/);
  }),
  check('184', 'env-studio', 'keeps comments and unreadable lines', async (run) => {
    const input = '# App\n\n# database\nZED=1\nBROKEN LINE\n\n# about alpha\nALPHA=2\n';
    const sorted = await run({ input, action: 'Sort by key' });
    assert.equal(file(sorted, '.env'), '# App\n\n# about alpha\nALPHA=2\n# database\nZED=1\nBROKEN LINE\n');
    assert.equal(file(await run({ input, action: 'Validate' }), '.env'), input);
    const redacted = await run({ input, action: 'Redact values' });
    assert.equal(file(redacted, '.env.example'), '# App\n\n# database\nZED=\n\n# about alpha\nALPHA=\n');
    assert.match(redacted.content, /Left out of the copy.*line 5/);
  }),
  check('570', 'env-example-generator', 'leaves no part of a key in the copy', async (run) => {
    const last = 'MFr172YdjrTEXEXsznpfTlQ=';
    for (const input of [`K="-----BEGIN PRIVATE KEY-----\nMIIEvQIBADAN\n${last}\n-----END PRIVATE KEY-----"\nZ=1\n`, `K=-----BEGIN PRIVATE KEY-----\nMIIEvQIBADAN\n${last}\n-----END PRIVATE KEY-----\nZ=1\n`, `# KEY=-----BEGIN PRIVATE KEY-----\n# ${last}\n# -----END PRIVATE KEY-----\nZ=1\n`]) {
      const result = await run({ input });
      assert.doesNotMatch(result.content + file(result, '.env.example'), /MFr172Yd|MIIEvQ/, input);
      assert.match(result.text, /^Z=$/m);
    }
    const wrapped = await run({ input: `K=MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\n${last}\n# old: API_KEY=sk_live_123\n#PASSWORD: hunter2\nZ=1\n` });
    assert.equal(wrapped.text, 'K=\n# old: API_KEY=\n#PASSWORD:\nZ=\n');
    assert.doesNotMatch(wrapped.content, /MFr172Yd|sk_live|hunter2/);
    // A value wrapped with backslashes, and key text after words in a comment.
    const more = await run({ input: `K=${'aB3d'.repeat(16)}\\\nfyZJeUeVLudcomAq5Lnnww==\n# old value wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY\nZ=1\n` });
    assert.equal(more.text, 'K=\n# old value\nZ=\n');
    assert.doesNotMatch(more.content, /aB3daB3d|fyZJeUeV|wJalrX/);
    // Key text of any kind in comments: wrapped hex digits, a token that Secret Scanner knows, and a password in a command.
    const hex = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08'.repeat(2);
    const comments = await run({ input: `# KEY=${hex.slice(0, 60)}\n# ${hex.slice(60, 120)}\n# ${hex.slice(120)}\n# DATABASE\n# old ghp_${hex.slice(0, 36)}\n# curl -u ada:Winter2024x https://api.example.com\nZ=1\n` });
    assert.equal(comments.text, '# KEY=\n# DATABASE\n# old\n# curl -u ada: https://api.example.com\nZ=\n');
    // Empty settings after a long secret are not the end of it.
    const empty = await run({ input: 'SECRET=9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08\nDSN=\nAWS=wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY12\nBASEURL=\n' });
    assert.equal(empty.text, 'SECRET=\nDSN=\nAWS=\nBASEURL=\n');
  }),
  check('571', 'env-studio', 'leaves comments at the end of a line out of JSON', async (run) => {
    const result = await run({ action: 'To JSON', input: 'PORT=8080 # web port\nNAME="v" # quoted\nHASH=a#b\n' });
    assert.deepEqual(JSON.parse(result.text), { PORT: '8080', NAME: 'v', HASH: 'a#b' });
  }),
  check('186', 'dns-zone-builder', 'writes addresses without a dot', async (run) => {
    assert.equal((await run({})).text, 'app.example.local. 3600 IN A 192.168.1.20\n');
    assert.equal(file(await run({ type: 'AAAA', value: 'fd00::7' }), 'zone-line.txt'), 'app.example.local. 3600 IN AAAA fd00::7\n');
    for (const type of ['CNAME', 'MX']) assert.match((await run({ type, value: 'nas.example.com.' })).text, /nas\.example\.com\.\n$/);
    assert.match((await run({ type: 'PTR', name: '192.168.1.20', value: 'nas.example.com.' })).text, / PTR nas\.example\.com\.\n$/);
    assert.match((await run({ type: 'A', value: '192.168.1.20.' })).error, /IPv4 address/);
    assert.equal((await run({ type: 'MX', name: 'example.com', value: '.', priority: 0 })).text, 'example.com. 3600 IN MX 0 .\n');
  }),
  check('188', 'hosts-file-editor', 'keeps comment lines unless they are to be stripped', async (run) => {
    const input = '# managed by dnsmasq script\n\n# printers\n192.168.5.9 printer.lan # hall\n#192.168.5.8 oldprinter.lan\n';
    for (const sort of [false, true]) assert.equal(file(await run({ input, sort }), 'hosts'), input);
    assert.equal((await run({ input, stripComments: true })).text, '192.168.5.9 printer.lan\n');
  }),
  check('579', 'hosts-file-editor', 'accepts localhost on IPv4 and IPv6', async (run) => {
    const result = await run({ input: '127.0.0.1 localhost\n::1 localhost\nfe80::1%lo0 localhost\n' });
    assert.equal(result.stats.Conflicts, '0');
    assert.equal((await run({ input: '127.0.0.1 nas\n10.0.0.1 NAS\n' })).stats.Conflicts, '1');
  }),
  check('573', 'caddyfile-generator', 'serves plain HTTP when TLS is off', async (run) => {
    assert.equal(file(await run({ tls: false }), 'Caddyfile.snippet'), 'http://app.example.local {\n  reverse_proxy 127.0.0.1:3000\n}\n');
    assert.equal((await run({ tls: false, server: 'Caddy' }, 'reverse-proxy-generator')).text, 'http://app.example.local {\n  reverse_proxy 127.0.0.1:3000\n}\n');
    assert.match((await run({ tls: true })).text, /^app\.example\.local \{/);
    for (const upstreamHost of ['{$UPSTREAM}', 'h2c://10.0.0.1']) assert.ok((await run({ upstreamHost })).text.includes(`reverse_proxy ${upstreamHost}:3000`), upstreamHost);
    assert.match((await run({ server: 'Nginx', domain: '{$DOMAIN}' }, 'reverse-proxy-generator')).error, /Caddy placeholder/);
  }),
  check('574', 'proxy-config-checker', 'accepts an HTTP redirect beside the HTTPS server', async (run) => {
    const result = await run({ input: nginxPair });
    assert.equal(result.stats.Issues, '0');
    assert.match(result.content, /No issues found/);
    assert.match(messages(await run({ input: nginxPair.replace('443 ssl', '80') })).join(), /Duplicate server_name git\.example/);
  }),
  check('896', 'proxy-config-checker', 'reads listen addresses and finds missing semicolons', async (run) => {
    const result = await run({ input: 'server {\n listen 10.0.0.5:8080;\n server_name a;\n}\nserver {\n listen 10.0.0.5:9090;\n server_name b;\n client_max_body_size 10m\n location / {\n  return 200\n }\n proxy_set_header Host $host\n}\n' });
    assert.deepEqual(messages(result), [8, 10, 12].map((line) => `${line}: Directive may be missing a semicolon.`));
    assert.equal(result.stats.Ports, '2');
    const more = await run({ input: 'server {\n listen 443 ssl;\n server_name a.example\n http2 on;\n root /srv/www\n gzip on;\n}\n' });
    assert.deepEqual(messages(more), [3, 5].map((line) => `${line}: Directive may be missing a semicolon.`));
    assert.equal((await run({ input: 'stream {\n server {\n  listen 53;\n  listen 53 udp;\n  proxy_pass dns;\n }\n}\n' })).stats.Issues, '0');
    assert.equal((await run({ input: 'location / {\n rewrite ^/old/(.*)$ /new/$1\n  break;\n proxy_pass http://x;\n}\n' })).stats.Issues, '0');
    const unsplit = await run({ input: "http {\n log_format m '$remote_addr'\n access_log /x m;\n map $a $b {\n  default 1\n  x 2;\n }\n}\n" });
    assert.deepEqual(messages(unsplit), [2, 5].map((line) => `${line}: Directive may be missing a semicolon.`));
  }),
  check('185', 'systemd-hardening-checker', 'reads yes, on and 1', async (run) => {
    const result = await run({ input: '[Service]\nPrivateTmp=yes\nNoNewPrivileges=on\nProtectHome=1\nLockPersonality=yes\n' });
    assert.deepEqual([result.stats.Present, result.stats.Missing], ['4', '4']);
  }),
  check('576', 'systemd-unit-generator', 'never pairs a timer with Restart=always', async (run) => {
    const result = await run({ timer: true, restart: 'always' });
    assert.match(file(result, 'myapp.service'), /^Type=oneshot$[^]*^Restart=on-failure$/m);
    assert.match(result.content, /Restart=always is not allowed/);
    assert.match(file(await run({ timer: false, restart: 'always' }), 'myapp.service'), /^Restart=always$/m);
  }),
  check('577', 'systemd-unit-generator', 'shows each unit under its file name', async (run) => {
    const result = await run({ timer: true });
    assert.equal(result.text, `# myapp.service\n${file(result, 'myapp.service')}\n# myapp.timer\n${file(result, 'myapp.timer')}`);
    assert.match(result.text, /^\[Timer\]$/m);
  }),
  check('580', 'ssh-config-resolver', 'reads a config the way ssh does', async (run) => {
    const input = 'User everyone\nPort=2200\nHost web?\n  HostName 10.0.0.5\nHost dev\n  HostName = 1.2.3.4\n  IdentityFile ~/a\n  IdentityFile ~/b\n  Match user nobody_x\n    ProxyJump bad.example\n';
    assert.deepEqual((await run({ input, host: 'web1' })).table, [['user', 'everyone'], ['port', '2200'], ['hostname', '10.0.0.5']]);
    assert.deepEqual((await run({ input, host: 'dev' })).table, [['user', 'everyone'], ['port', '2200'], ['hostname', '1.2.3.4'], ['identityfile', '~/a'], ['identityfile', '~/b']]);
    assert.match((await run({ input: 'Match exec "true"\n  Port 1\n', host: 'dev' })).content, /Match block on line 1.*exec/);
    assert.deepEqual((await run({ input: 'Host dev\n  ProxyJump none\n  Tag foo\nMatch tagged foo\n  ProxyCommand nc x 1\n', host: 'dev' })).table, [['proxyjump', 'none'], ['tag', 'foo'], ['proxycommand', 'nc x 1']]);
    // With a comment behind it, none is not the word none to ssh.
    assert.deepEqual((await run({ input: 'Host dev\n  ProxyJump none # direct\n  ProxyCommand nc x 1\n', host: 'dev' })).table, [['proxyjump', 'none']]);
  }, { plainHttp: true }),
  check('582', 'authorized-keys-linter', 'accepts options before the key', async (run) => {
    const input = ['restrict', 'no-port-forwarding,no-pty', 'from="10.0.0.0/8"', 'command="/usr/bin/rsync --server"'].map((options) => `${options} ssh-ed25519 ${ed25519} a@b`).join('\n');
    const { table } = await run({ input });
    assert.deepEqual(table.map((row) => [row[0], row[3]]), Array(4).fill(['ssh-ed25519', 'None']));
    assert.equal(new Set(table.map((row) => row[2])).size, 1);
    assert.match(table[0][2], /^SHA256:/);
    assert.equal((await run({ input: `no-verify-required ssh-ed25519 ${ed25519} a@b` })).table[0][3], 'None');
  }, { plainHttp: true }),
  check('583', 'authorized-keys-linter', 'shows the fingerprint of the key in a certificate', async (run) => {
    const { table } = await run({ input: `ssh-ed25519-cert-v01@openssh.com ${certificate} u\nssh-ed25519 ${certified} u` });
    assert.deepEqual(table.map((row) => row[2]), Array(2).fill('SHA256:AkeyAyiEWEoaqPQWBfugTK+r2VQrq0WPkSzZbLenjoc'));
  }, { plainHttp: true }),
  check('583', 'authorized-keys-linter', 'reports a key that is cut off', async (run) => {
    for (const length of [40, 60, 64]) {
      const [row] = (await run({ input: `ssh-ed25519 ${ed25519.slice(0, length)} a@b` })).table;
      assert.equal(row[2], '—', String(length));
      assert.match(row[3], /cut off/, String(length));
    }
  }),
  check('897', 'dig-parser', 'lists CAA, HTTPS and other record types', async (run) => {
    const result = await run({ input: ';; ANSWER SECTION:\nexample.com. 300 IN A 192.0.2.1\nexample.com. 300 IN CAA 0 issue "ca.example"\nexample.com. 300 IN HTTPS 1 . alpn="h2"\nexample.com. 300 IN DS 370 13 2 BE74\n' });
    assert.equal(result.stats.Records, '4');
    assert.deepEqual(result.table.map((row) => row[1]), ['A', 'CAA', 'HTTPS', 'DS']);
  }),
];
