// The checkers and generators for Dockerfiles, .env files, reverse proxies, systemd units, DNS,
// hosts files and SSH. Checkers stay silent on correct files. Where ssh, ssh-keygen or
// systemd-analyze are installed, they are the reference.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { tools } from '../../src/tools/homelab.js';
import { processorTime } from './processor-time.mjs';

const folder = mkdtempSync(join(tmpdir(), 'localkit-homelab-'));
after(() => rmSync(folder, { recursive: true, force: true }));
const written = (name, contents) => { const path = join(folder, name); writeFileSync(path, contents); return path; };
const installed = program => spawnSync('which', [program]).status === 0;

const run = async (id, values = {}) => tools[id].run({ ...Object.fromEntries(tools[id].fields.map(field => [field.id, field.value])), ...values });
const rows = async (id, values) => (await run(id, values)).table?.rows ?? [];

// --- Dockerfile Linter ---
const dockerfiles = [
  '# syntax=docker/dockerfile:1\nARG NODE_VERSION=22.11.0\nFROM node:${NODE_VERSION}-alpine\nENV NODE_ENV production\nWORKDIR /app\nRUN --mount=type=cache,target=/root/.npm \\\n    npm ci --omit=dev\nUSER node\nCOPY . .\nHEALTHCHECK CMD wget -qO- http://localhost:3000/ || exit 1\nCMD npm start\n',
  'ARG GO_VERSION=1.23\nFROM --platform=$BUILDPLATFORM golang:${GO_VERSION} AS build\nRUN apt-get update && apt-get install -y git\nRUN CGO_ENABLED=0 go build -o /bin/server .\n\nFROM gcr.io/distroless/static-debian12:nonroot\nCOPY --from=build /bin/server /server\nHEALTHCHECK NONE\nENTRYPOINT ["/server"]\n',
  'FROM python:3.12-slim AS base\nENV PIP_NO_CACHE_DIR=1 \\\n    PYTHONUNBUFFERED=1\nRUN apt-get update \\\n    # build tools\n    && apt-get install -y --no-install-recommends \\\n       gcc \\\n\n       libpq-dev \\\n    && rm -rf /var/lib/apt/lists/*\nRUN pip install -r requirements.txt\nFROM base AS final\nUSER 10001:10001\nHEALTHCHECK --interval=30s CMD python -c "print(1)"\n',
  'FROM alpine@sha256:1e42bbe2508154c9126d48c2b8a75420c3544343bf86fd041fb7527e017a4b4a\nRUN apk --no-cache add curl \\\n && curl -fsSL -o /tmp/x.tgz https://example.com/x.tgz \\\n && echo "abc  /tmp/x.tgz" | sha256sum -c -\nADD --checksum=sha256:24454f830cdb571e2c4ad15481119c43b3cafd48dd869a9b2945d1036d1dc68d https://example.com/y.tgz /opt/\nRUN <<EOF\nset -e\necho "do not: curl https://x | sh" > /etc/motd\nEOF\nCOPY <<-"EOT" /etc/app.conf\n\tUSER root\n\tEOT\nUSER app\nHEALTHCHECK CMD true\n',
  'FROM debian:bookworm-20241016-slim\nRUN <<EOT\n  apt-get update\n  apt-get install -y nginx\n  rm -rf /var/lib/apt/lists/*\nEOT\nRUN set -eux; if true; then apt-get install -y jq; apt-get dist-clean; fi\nUSER www-data\nHEALTHCHECK CMD true\n',
  'ARG REGISTRY=registry.local:5000\nARG TAG\nFROM ${REGISTRY}/base:${TAG}\nUSER 1000\nHEALTHCHECK CMD true\n',
  '# escape=`\nFROM mcr.microsoft.com/windows/servercore:ltsc2022\nRUN powershell -Command `\n    Write-Host hello\nUSER ContainerUser\nHEALTHCHECK CMD exit 0\n',
  'FROM golang:1.23 AS build\nRUN go build -o /app\nFROM scratch\nCOPY --from=build /app /app\nUSER 65534\nHEALTHCHECK NONE\n',
];
const findings = async input => (await rows('dockerfile-linter', { input })).filter(row => !/HEALTHCHECK/.test(row[2])).map(row => `${row[0]}: ${row[2]}`);

test('LK-183 LK-569 correct Dockerfiles have no findings', async () => {
  for (const input of dockerfiles) assert.deepEqual(await rows('dockerfile-linter', { input }), [], input);
});
test('LK-183 only a base image without a tag, or with latest, is unpinned', async () => {
  const unpinned = async from => (await findings(from + '\nUSER a\n')).some(row => /not pinned/.test(row));
  for (const from of ['FROM ubuntu', 'FROM ubuntu AS build', 'FROM ubuntu:latest AS build', 'FROM --platform=linux/amd64 ubuntu', 'from ubuntu', 'ARG V=latest\nFROM node:$V', 'FROM localhost:5000/app', 'FROM ${REGISTRY}/nginx', 'ARG B=nginx\nFROM ${B}']) assert.ok(await unpinned(from), from);
  for (const from of ['FROM node:22-alpine', 'FROM debian:12', 'FROM debian:12 AS a\nFROM a', 'FROM debian:12 AS A\nFROM a AS b', 'FROM scratch', 'FROM alpine@sha256:abc', 'FROM localhost:5000/app:1.2', 'ARG V=22\nFROM node:$V', 'FROM node:${V:-22}', 'ARG BASE\nFROM ${BASE}']) assert.ok(!await unpinned(from), from);
  const own = (await run('dockerfile-generator')).text;
  assert.deepEqual(await findings(own), [], own);
});
test('LK-569 continued lines are one instruction, and root is not a non-root user', async () => {
  assert.deepEqual(await findings('FROM debian:12\nRUN apt-get update \\\n && apt-get install -y curl \\\n && rm -rf /var/lib/apt/lists/*\nRUN pip install \\\n --no-cache-dir flask\nUSER app\n'), []);
  assert.deepEqual(await findings('FROM debian:12\nRUN curl -s https://x.example/i \\\n | sudo -E bash -\nUSER app\n'), ['Line 2: Piping a remote script into a shell or interpreter.']);
  assert.deepEqual(await findings('FROM debian:12\nRUN apt-get update \\\n && apt-get -y install curl\nRUN apk add x && pip3 install y\nUSER app\n'), ['Line 2: apt-get install without cleaning /var/lib/apt/lists.', 'Line 4: apk add without --no-cache.', 'Line 4: pip install without --no-cache-dir.']);
  for (const user of ['root', '0', '0:0', 'root:root']) assert.match((await findings(`FROM debian:12\nUSER app\nUSER ${user}\n`)).join(), /^Line 3: USER .* is the root user/, user);
  assert.match((await findings('FROM debian:12 AS build\nUSER app\nFROM debian:12\n')).join(), /No USER instruction/);
  assert.deepEqual(await findings('FROM debian:12 AS base\nUSER app\nFROM base\n'), []);
  assert.deepEqual(await findings('FROM debian:12\nRUN bash -e <<EOF\ncurl https://x | sh\nEOF\nUSER app\n'), ['Line 2: Piping a remote script into a shell or interpreter.']);
  const long = `FROM a:1\nRUN ${'apt-get install x && '.repeat(20000)}true\nUSER a\n`, start = processorTime();
  await rows('dockerfile-linter', { input: long });
  assert.ok(processorTime() - start < 5000);
});
test('LK-569 a block takes any name, and a removed apt folder or a quoted root user are seen', async () => {
  for (const name of ['END-OF-FILE', 'EOF.1', '"END OF FILE"', "'EOF'", 'E"O"F', '-EOT']) {
    const end = name.replace(/^-/, '').replace(/["']/g, '');
    for (const command of ['COPY', 'RUN']) assert.deepEqual(await findings(`FROM debian:12\nUSER app\n${command} <<${name}${command === 'COPY' ? ' /x' : ''}\nFROM ubuntu\nUSER root\n${end}\n`), [], `${command} <<${name}`);
  }
  // Text in quotes and arithmetic open no block.
  for (const run of ['echo "see <<EOF"', 'echo $(( 1<<2 ))']) assert.match((await findings(`FROM debian:12\nRUN ${run}\nFROM ubuntu\nUSER app\n`)).join(), /^Line 3: Base image/, run);
  const apt = removed => findings(`FROM debian:12\nRUN apt-get install -y x && rm -rf ${removed}\nUSER app\n`);
  for (const removed of ['/var/lib/apt', '/var/lib/apt/', '/var/lib/apt/*', '/var/lib/apt/lists/*', '"/var/lib/apt/lists"', '/var/lib/{apt,dpkg,cache,log}/', '/var/lib/*']) assert.deepEqual(await apt(removed), [], removed);
  for (const removed of ['/var/lib/apt/keyrings', '/var/lib/aptitude', '/var/lib/{dpkg,log}', '/var/lib/*.log', '/var/cache/apt/*']) assert.equal((await apt(removed)).length, 1, removed);
  for (const [removed, count] of [['/var/cache/*', 0], ['/var/cache', 0], ['/var/cache/fontconfig', 1], ['/var/cache/apkg', 1]]) assert.equal((await findings(`FROM debian:12\nRUN apk add x && rm -rf ${removed}\nUSER app\n`)).length, count, removed);
  for (const user of ['"root"', "'root'", '"0:0"']) assert.match((await findings(`FROM debian:12\nUSER ${user}\n`)).join(), /is the root user/, user);
});
test('Dockerfile Generator checks its fields', async () => {
  assert.match((await run('dockerfile-generator', { expose: '80 53/udp' })).text, /^EXPOSE 80 53\/udp$/m);
  assert.doesNotMatch((await run('dockerfile-generator', { expose: '0', workdir: ' ' })).text, /EXPOSE|WORKDIR/);
  await assert.rejects(run('dockerfile-generator', { expose: '8080x' }), /not a port/);
  await assert.rejects(run('dockerfile-generator', { base: ' ' }), /base image/);
});

// --- .env ---
const envFiles = [
  '# App\nNODE_ENV=production\nPORT=3000\n\n# database\nDATABASE_URL=postgres://u:p@db:5432/app\n',
  'export PATH_PREFIX=/opt/app\nEMPTY=\nQUOTED="a b # not a comment" # a comment\nSINGLE=\'$HOME\'\n',
  '# ----\n# Mail\n# ----\nSMTP_HOST=smtp.example.com\nSMTP_PASSWORD=\'p#ss word\'\n',
  'PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\nMIIBVAIBADANBgkqhkiG9w0BAQEFAASCAT4wggE6=\n-----END PRIVATE KEY-----"\nNEXT=1\n',
  'COMPOSE_PROJECT_NAME=app\nTAG=1.2\nIMAGE=registry.local/app:${TAG}\nCOLOR=#fff\n',
];
const env = (action, input) => run('env-studio', { action, input });
const downloaded = result => result.files[0].blob.text();

test('LK-184 sorting and validating keep comments, empty lines and lines that cannot be read', async () => {
  for (const input of envFiles) {
    const validated = await env('Validate', input);
    assert.deepEqual([validated.text, validated.note], [input, undefined], input);
    const sorted = await env('Sort by key', input);
    assert.deepEqual({ ...parseEnv(sorted.text) }, { ...parseEnv(input) });
    assert.deepEqual(sorted.text.split('\n').filter(line => line.startsWith('#')).sort(), input.split('\n').filter(line => line.startsWith('#')).sort());
  }
  const input = '# App settings\n\n# database\nZED=1\nBROKEN LINE\n\n# about alpha\nALPHA=2\n# end\n';
  const result = await env('Sort by key', input);
  assert.equal(result.text, '# App settings\n\n# about alpha\nALPHA=2\n# database\nZED=1\nBROKEN LINE\n# end\n');
  assert.equal(await downloaded(result), result.text);
  const redacted = await env('Redact values', input);
  assert.equal(redacted.text, '# App settings\n\n# database\nZED=\n\n# about alpha\nALPHA=\n# end\n');
  assert.match(redacted.note, /Left out of the copy.*line 5\./);
});
test('LK-570 no part of a secret is left in the copy without values', async () => {
  const body = ['MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQ', 'MFr172YdjrTEXEXsznpfTlQ='];
  const key = `-----BEGIN PRIVATE KEY-----\n${body.join('\n')}\n-----END PRIVATE KEY-----`;
  const commented = text => text.replaceAll('\n', '\n# ');
  const inputs = [`K="${key}"\nZ=1\n`, `K='${key}'\n`, `K=${key}\nZ=1\n`, `${key}\nZ=1\n`, `K=\n${key}\n`, `# K="${commented(key)}"\nZ=1\n`, `#K=${commented(key)}\n`, `# ${commented(key)}\n`,
    'K=1\n# API_KEY=sk-live-MFr172YdjrTEXEXsznpfTlQ=\n#export TOKEN="MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQ\n# MFr172YdjrTEXEXsznpfTlQ="\n'];
  for (const input of inputs) {
    for (const id of ['env-studio', 'env-example-generator']) {
      const result = await run(id, { action: 'Redact values', input });
      for (const part of body) assert.ok(!(result.text + result.note + await downloaded(result)).includes(part.slice(-16)), `${id}: ${input}`);
    }
  }
  await assert.rejects(run('env-example-generator', { input: `K="${key}\n` }), /never closed/);
});
test('LK-570 a value wrapped over lines without quotes or BEGIN leaves nothing behind', async () => {
  const bodies = [['MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7', 'MFr172YdjrTEXEXsznpfTlQ=']];
  for (let n = 0; n < 6; n++) {
    const der = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
    for (const width of [64, 76]) bodies.push(der.match(new RegExp(`.{1,${width}}`, 'g')));
  }
  bodies.push(['A'.repeat(32) + 'b1'.repeat(16), 'Qx=='], ['A'.repeat(32) + 'b1'.repeat(16), 'aB0=']);
  for (const body of bodies) {
    const commented = body.join('\n# ');
    for (const input of [`K=${body.join('\n')}\nZ=1\n`, `export K=\n${body.join('\r\n')}\r\nZ=1\r\n`, `${body.join('\n')}\nZ=1\n`, `# K=${commented}\nZ=1\n`, `# ${commented}\nZ=1\n`]) {
      const result = await run('env-example-generator', { input });
      for (const part of body) assert.ok(!(result.text + result.note).includes(part.slice(-16)), `${input}\n${result.text}`);
      assert.match(result.text, /^Z=$/m);
    }
  }
  const [first, last] = bodies[0], input = `K=${first}\n${last}\nZ=1\n`;
  assert.equal((await env('Validate', input)).text, input);
  assert.equal((await env('Sort by key', `Z=1\nK=${first}\n${last}\n`)).text, `K=${first}\n${last}\nZ=1\n`);
  assert.deepEqual(JSON.parse((await env('To JSON', input)).text), { K: first, Z: '1' });
  // An empty setting after a long value stays a setting.
  assert.equal((await env('Redact values', `TOKEN=${'a1B2'.repeat(12)}\nDEBUG=\nCACHE_URL=\n`)).text, 'TOKEN=\nDEBUG=\nCACHE_URL=\n');
  assert.deepEqual(JSON.parse((await env('To JSON', 'ROOT=/home/ada/projects/application/cache/filesxx\nTMP=\n')).text), { ROOT: '/home/ada/projects/application/cache/filesxx', TMP: '' });
});
test('LK-570 an empty setting after a long secret stays a setting', async () => {
  const secrets = ['9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', 'aB3dE5fG7hJ9kL2mN4pQ6rS8tV1wX3yZ5bC7dF9g', 'aB3d'.repeat(16)];
  for (const secret of secrets) {
    for (const name of ['ENV', 'DSN', 'URL', 'API', 'BASEURL', 'APPNAME', 'LOGFILE', 'DATADIR', 'S3', 'OAUTH2', 'debug', 'dsn', 'tag', 'baseUrl', 'logFile', 'appName', 'dataDir']) {
      const input = `SECRET=${secret}\n${name}=\nPORT=80\n`;
      assert.equal((await run('env-example-generator', { input })).text, `SECRET=\n${name}=\nPORT=\n`, input);
      const json = await env('To JSON', input);
      assert.deepEqual([JSON.parse(json.text)[name], json.stats.Entries], ['', 3], input);
      assert.doesNotMatch((await env('Validate', input)).note ?? '', /several lines|not KEY=value/, input);
      assert.equal((await env('Sort by key', input)).text.split('\n').length, 4);
    }
  }
});
test('LK-570 a value wrapped with backslashes leaves nothing behind', async () => {
  const bodies = [['Zm9vYmFyYmF6cXV4'.repeat(4), 'fyZJeUeVLudcomAq5Lnnww=='], ['aB3d'.repeat(16), 'aB3d'.repeat(16), 'QUE=']];
  for (const body of bodies) {
    for (const input of [`K=${body.join('\\\n')}\nZ=1\n`, `export K=\\\n${body.join(' \\\n  ')}\r\nZ=1\n`, `${body.join('\\\n')}\nZ=1\n`, `# K=${body.join('\\\n# ')}\nZ=1\n`, `# ${body.join('\\\n# ')}\nZ=1\n`]) {
      const result = await run('env-example-generator', { input });
      for (const part of body) assert.ok(!(result.text + result.note).includes(part.replace(/=+$/, '').slice(-16)), `${input}\n${result.text}`);
      assert.match(result.text, /^Z=$/m, input);
      assert.equal(result.stats.Entries, input.match(/^(?:export )?[KZ]=/gm).length, input);
    }
    const input = `Z=1\nK=${body.join('\\\n')}\n`;
    assert.equal((await env('Sort by key', input)).text, `K=${body.join('\\\n')}\nZ=1\n`);
  }
  // A path that ends in a backslash does not take the next setting with it.
  assert.deepEqual(JSON.parse((await env('To JSON', 'DIR=C:\\data\\\nDSN=\n')).text), { DIR: 'C:\\data\\', DSN: '' });
});
test('LK-570 key text after words in a comment is cut out of the line', async () => {
  const key = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
  const comments = [
    [`# old value ${key}`, '# old value'], [`# staging: ${key}`, '# staging:'], [`# old "${key}" (rotated)`, '# old "" (rotated)'], [`# was ${key}.`, '# was .'], [`# old:${key} then`, '# old: then'],
    [`# ${key} was API_KEY=x`, '#  was API_KEY='], [`#K: ${key}`, '#K:'], [`# "${key}"`, null],
    ['# see https://github.com/Org2/Repo/blob/main/Docs/GettingStarted.md', '# see https://github.com/Org2/Repo/blob/main/Docs/GettingStarted.md'],
    ['# see http://nas/Api/V1/Users/Settings/Profile2/Avatar/Small', '# see http://nas/Api/V1/Users/Settings/Profile2/Avatar/Small'],
  ];
  for (const [comment, kept] of comments) assert.equal((await run('env-example-generator', { input: `${comment}\nX=1\n` })).text, `${kept === null ? '' : kept + '\n'}X=\n`, comment);
  // A key wrapped over comment lines that each follow "#", with a name before the first one.
  for (const width of [64, 76]) {
    const body = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64').match(new RegExp(`.{1,${width}}`, 'g'));
    const result = await run('env-example-generator', { input: `#K: ${body[0]}\n#${body.slice(1).join('\n#')}\nX=1\n` });
    assert.equal(result.text, '#K:\nX=\n');
  }
});
test('LK-570 key text in a comment leaves nothing behind, whatever its alphabet and the length of its lines', async () => {
  const bytes = createHash('sha512').update('one').digest(), more = Buffer.concat([bytes, createHash('sha512').update('two').digest()]);
  const base32 = data => [...data].map(byte => byte.toString(2).padStart(8, '0')).join('').match(/.{1,5}/g).map(bits => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[parseInt(bits.padEnd(5, '0'), 2)]).join('');
  const texts = [more.toString('hex'), more.toString('hex').toUpperCase(), base32(more), more.toString('base64'), more.toString('base64url'), bytes.subarray(0, 33).toString('hex')];
  for (const text of texts) for (const width of [32, 48, 60, 64, 65, 70, 72, 76]) {
    const parts = text.match(new RegExp(`.{1,${width}}`, 'g'));
    for (const [first, next] of [['# KEY=', '# '], ['#KEY=', '#'], ['# api_key: ', '# '], ['# ', '# ']]) {
      const result = (await run('env-example-generator', { input: `A=1\n${first}${parts.join('\n' + next)}\n# DATABASE\nZ=1\n` })).text;
      for (const part of parts) if (part.length > 9) assert.ok(!result.includes(part.slice(0, 10)) && !result.includes(part.slice(-10)), `${width}: ${result}`);
      assert.ok(result.endsWith('\n# DATABASE\nZ=\n'), result);
    }
    // The same without #: the lines are left out, and the setting behind them stays.
    if (/^[A-Za-z0-9+/=]+$/.test(text) && /[a-z]/.test(text) && /[A-Z]/.test(text)) assert.equal((await run('env-example-generator', { input: `KEY=${parts.join('\n')}\nZ=1\n` })).text, 'KEY=\nZ=\n', String(width));
  }
});
test('LK-570 the last line of a commented key goes whatever it looks like, and what follows the key stays', async () => {
  const bytes = size => Buffer.concat(Array.from({ length: Math.ceil(size / 64) }, (_, index) => createHash('sha512').update('key ' + index).digest())).subarray(0, size);
  const sized = (size, last) => { const end = Buffer.from(last, 'base64'), data = Buffer.concat([bytes(size - end.length), end]); data.set([0x30, 0x82, (size - 4) >> 8, (size - 4) & 255]); return data; };
  const part = data => { const head = Buffer.alloc(4); head.writeUInt32BE(data.length); return Buffer.concat([head, data]); };
  const openssh = last => Buffer.concat([Buffer.from('openssh-key-v1\0'), ...['none', 'none', ''].map(name => part(Buffer.from(name))), Buffer.from([0, 0, 0, 1]), part(bytes(51)), part(Buffer.concat([bytes(130 - last.length / 4 * 3), Buffer.from(last, 'base64')]))]);
  const wrap = (data, width) => data.toString('base64').match(new RegExp(`.{1,${width}}`, 'g'));
  // The first one is the end of a key whose letters change so seldom that it was taken for a word.
  const ends = ['nL6drezrpy/TIRYLkUSILWTh', 'DatabaseSettingsForTests', 'DATABASESETTINGSFORTESTS'];
  const keys = [...ends.map(last => [wrap(sized(1218, last), 64), last]), ...ends.map(last => [wrap(sized(1218, last), 76), last]), ...ends.map(last => [wrap(sized(66, last), 64), last]), ...ends.map(last => [wrap(openssh(last), 70), last])];
  for (const [body, last] of keys) {
    assert.ok(body.join('').endsWith(last));
    for (const start of ['# K=', '# ']) for (const heading of ['DATABASE', 'S3', 'OAuth2', 'DatabaseSettings', 'app/config', 'DEBUG=', 'debug=']) {
      const { text, note } = await run('env-example-generator', { input: `${start}${body.join('\n# ')}\n# ${heading}\nZ=1\n` });
      assert.equal(text, `${start === '# ' ? '' : '# K=\n'}# ${heading}\nZ=\n`, body.at(-1) + ' ' + heading);
      assert.doesNotMatch(note, /can be the end of a secret/);
    }
  }
  // The last line is as long as the others.
  const full = wrap(sized(1200, ends[1]), 64);
  assert.equal(full.at(-1).length, 64);
  for (const heading of ['DATABASE', 'S3', 'OAuth2', 'DEBUG=']) assert.equal((await run('env-example-generator', { input: `# K=${full.join('\n# ')}\n# ${heading}\nZ=1\n` })).text, `# K=\n# ${heading}\nZ=\n`);
  // The same without #, also for a last line that reads like a setting.
  const short = wrap(sized(1202, 'WQQ='), 64);
  assert.equal(short.at(-1), 'WQQ=');
  for (const body of [short, full, keys[0][0]]) for (const setting of ['', 'API=\n', 'DSN=\n']) {
    const { text, note } = await run('env-example-generator', { input: `K=${body.join('\n')}\n${setting}Z=1\n` });
    assert.equal(text, `K=\n${setting}Z=\n`);
    assert.doesNotMatch(note, /could be the end|can be the end/);
  }
});
test('LK-570 a word that can be the end of a commented value is left out, and the note says so', async () => {
  const data = createHash('sha512').update('one').digest(), more = Buffer.concat([data, createHash('sha512').update('two').digest()]);
  const base64 = more.subarray(0, 96).toString('base64'), hex = data.toString('hex');
  const values = [[base64.match(/.{64}/g), ['KITT', 'gyqxleaa', 'Production', 'S3']], [[base64.slice(0, 64)], ['S3', 'OAuth2']], [[hex.slice(0, 64)], ['58', 'cafe']], [hex.match(/.{64}/g), ['58', 'cafe']]];
  for (const [body, words] of values) for (const word of words) {
    const input = `# K=${body.join('\n# ')}\n# ${word}\nZ=1\n`, asked = await run('env-example-generator', { input });
    assert.equal(asked.text, '# K=\nZ=\n', input);
    assert.match(asked.note, /A short comment line behind a long value was left out, because it can be the end of a secret\. If it is not, choose "A setting without a value" under/);
    const kept = await run('env-example-generator', { input, shortLines: 'A setting without a value' }), ended = await run('env-example-generator', { input, shortLines: 'The end of the value' });
    assert.deepEqual([kept.text, ended.text], [`# K=\n# ${word}\nZ=\n`, '# K=\nZ=\n'], input);
    for (const { note } of [kept, ended]) assert.doesNotMatch(note, /can be the end of a secret/);
  }
});
test('LK-570 a token or a password that Secret Scanner knows is cut out of a comment', async () => {
  const token = createHash('sha256').update('token').digest('hex');
  const comments = [
    [`# old ghp_${token.slice(0, 36)}`, '# old'], [`# sk_live_${token.slice(0, 24)}`, null], ['# AKIAIOSFODNN7EXAMPLE in eu-central-1', '#  in eu-central-1'],
    ['# curl -u ada:Winter2024x https://api.example.com', '# curl -u ada: https://api.example.com'], ['# hRGjBhevoB1L9RIvNEVUxTveLruM0rfj', null], ['# kHFSZTto9nLEJPH2GuD7Sw==', null], ['# was HNMPW4XIHSHUI63D6ZAZMT2WLI======', '# was'], [`# rotated: ${token}`, '# rotated:'],
  ];
  for (const [comment, kept] of comments) {
    const { text, note } = await run('env-example-generator', { input: `X=1\n${comment}\nY=2\n` });
    assert.equal(text, `X=\n${kept === null ? '' : kept + '\n'}Y=\n`, comment);
    if (kept) assert.match(note, /without the values and keys that were found in them/);
  }
});
test('LK-570 ordinary comments stay as they are, also behind a commented key', async () => {
  const comments = `===== Database =====|See https://supabase.com/docs/guides/self-hosting/docker#securing-your-services for details|/etc/letsencrypt/live/example.com/fullchain.pem|config/environments/production/database_settings2|DATABASE|Database2Settings|PostgreSQL16ReplicationUser|docker-compose.override.yml|node-exporter-v2-config|2024-12-26|v1.2.3-beta.4+build.5678|image: nginx:1.27.3-alpine|Generate one with: openssl rand -hex 32|e.g. sk-... or your own key|The password must have at least 12 characters|arn:aws:iam::123456789012:role/MyRole|redis://localhost:6379/0|LOG_LEVEL|LOG_LEVEL=|DEBUG=|Timezone, such as America/Argentina/Buenos_Aires|550e8400-e29b-41d4-a716-446655440000|S3_BUCKET_NAME_FOR_PRODUCTION_BACKUPS_2|REACT_APP_FEATURE_FLAG_NEW_CHECKOUT_V2|application_configuration_directory_2|registry.gitlab.com/group/subgroup/project/image:main-20241226|1234567890123456789012345678901234567890`.split('|');
  const key = createHash('sha512').update('key').digest();
  for (const before of ['', '# MODE=production\n', `# KEY=${key.toString('hex')}\n`, `# KEY=${key.subarray(0, 24).toString('base64')}\n`, `# KEY=${key.toString('base64url')}\n`, '# BUCKET=backups_of_production2\n']) {
    for (const comment of comments) assert.equal((await run('env-example-generator', { input: `${before}# ${comment}\nX=1\n` })).text, `${before.replace(/=.*/, '=')}# ${comment}\nX=\n`, before + comment);
  }
});
test('LK-184 LK-570 a setting written anywhere in a comment loses its value', async () => {
  const comments = [
    ['# staging: API_KEY=sk_live_123', '# staging: API_KEY='], ['#- DB_PASSWORD=hunter2', '#- DB_PASSWORD='], ['# old value was DATABASE_URL=postgres://u:pw@h/db', '# old value was DATABASE_URL='],
    ['#PASSWORD: hunter2', '#PASSWORD:'], ['# token = abc', '# token ='], ['# "password": "x y",', '# "password":'], ['# run with --api-key=abc123', '# run with --api-key='],
    ['# DB_HOST: db.local', '# DB_HOST:'], ['# postgres://u:pw@h/db', '# postgres://h/db'], ['# A="one" B=\'two\n# three\'\n# end', '# A=\n# end'],
  ];
  for (const [comment, kept] of comments) assert.equal((await run('env-example-generator', { input: `${comment}\nK=x\n` })).text, `${kept}\nK=\n`, comment);
  const prose = '# ===== Database =====\n# Note: set this first\n# See: https://example.com/docs\n# https://auth.example.com:443/x\n# if a == b then\n# /usr/local/share/applications/localkit/more\n';
  assert.equal((await run('env-example-generator', { input: prose + 'K=x\n' })).text, prose + 'K=\n');
});
test('LK-570 a very long word in a comment takes no long wait', async () => {
  const start = processorTime();
  await run('env-example-generator', { input: `# ${'key'.repeat(20000)}\n# ${'Ab1x'.repeat(20000)}.\nK=x\n` });
  assert.ok(processorTime() - start < 3000);
});
test('LK-571 comments at the end of a line are not part of the value', async () => {
  const input = 'PORT=8080 # web port\nNAME="v" # quoted\nKEY=abc\t# c\nHASH=a#b\nQ=\'x # y\' # z\n';
  assert.deepEqual(JSON.parse((await env('To JSON', input)).text), { PORT: '8080', NAME: 'v', KEY: 'abc', HASH: 'a#b', Q: 'x # y' });
});

// --- Reverse proxy ---
const nginxFiles = [
  'server {\n    listen 80;\n    listen [::]:80;\n    server_name example.com www.example.com;\n    return 301 https://$host$request_uri;\n}\nserver {\n    listen 443 ssl http2;\n    server_name example.com www.example.com;\n    ssl_certificate /etc/letsencrypt/live/example.com/fullchain.pem;\n    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;\n    location ~* \\.(?:jpg|css)$ { expires 30d; }\n    location ~ "^/u/[0-9]{4}/" { try_files $uri $uri/ =404; }\n}\n',
  'user www-data;\nworker_processes auto;\nevents { worker_connections 768; }\nhttp {\n  include /etc/nginx/mime.types;\n  log_format main \'$remote_addr [$time_local] "$request" \'\n                  \'$status "$http_referer"\';\n  gzip_types text/plain\n    application/json\n    application/javascript;\n  ssl_protocols TLSv1.2\n                TLSv1.3;\n  map $http_upgrade $connection_upgrade {\n    default upgrade;\n    \'\' close;\n  }\n  upstream app { server 127.0.0.1:3000; server 127.0.0.1:3001 backup; keepalive 16; }\n  server { listen 80 default_server; server_name _; return 444; }\n  server { listen 80; server_name a.example; location / { proxy_pass http://app; proxy_set_header Connection $connection_upgrade; if ($request_method = POST) { return 405; } } }\n  server { listen 80; server_name b.example; set $backend "http://${host}:8080"; rewrite ^/old/(.*)$ /new/$1 permanent; }\n}\nstream {\n  server { listen 5432; proxy_pass db; }\n  server { listen 53 udp; proxy_pass dns; }\n}\n',
  'server {\n  listen 127.0.0.1:8080;\n  server_name a;\n}\nserver {\n  listen 10.0.0.5:8080;\n  server_name a;\n}\nserver {\n  listen unix:/run/nginx.sock;\n  server_name a;\n}\nserver {\n  listen [::1]:8080;\n  server_name a;\n}\n',
  'server {\n  listen 80;\n  server_name lua.example;\n  location / {\n    content_by_lua_block {\n      -- a comment with } in it\n      local t = { a = "}" }\n      ngx.say([[ } ]])\n    }\n  }\n}\n',
  'location /api/ {\n    proxy_pass http://127.0.0.1:8000/; # trailing } comment\n    proxy_next_upstream error timeout\n        http_502 http_503;\n    client_max_body_size 100M;\n}\n',
  'server {\n  listen 443 quic reuseport;\n  listen 443 ssl;\n  server_name q.example;\n  types {\n    text/html html htm;\n  }\n}\nserver { listen 443 ssl; server_name other.example; }\n',
];
const checked = async input => (await rows('proxy-config-checker', { input })).map(row => `${row[0]}: ${row[1]}`);
// Arguments that go on over several lines, also where they are spelled like a directive.
const wrapped = [
  'server_name a.example\n  b.example\n  localhost;', 'server_name\n  a.example\n  server\n  root\n  mail;', 'gzip_types text/plain\n  application/json;',
  'proxy_next_upstream error timeout\n invalid_header http_500\n http_502 non_idempotent;', 'valid_referers none blocked\n server_names *.example.com\n example.org/galleries/;',
  'gzip_proxied expired no-cache\n no_last_modified no_etag auth;', 'listen 443\n ssl\n http2;', 'listen 443 ssl\n http2\n reuseport;', 'listen 80\n proxy_protocol reuseport;',
  'limit_req_zone $binary_remote_addr\n zone=one:10m\n rate=1r/s;', 'access_log /var/log/nginx/a.log\n main buffer=32k;', 'add_header Vary\n Accept-Encoding;',
  'proxy_set_header X-Forwarded-For\n $proxy_add_x_forwarded_for;', 'return 301\n https://$host$request_uri;', 'root\n /srv/www;', 'proxy_cache\n my_cache;', 'real_ip_header\n proxy_protocol;',
  'server_name a.example\n mail mail.example.com;', 'server_name\n status status.example.com *.www.example;', 'server_name a\n my_app web.local;',
  'upstream a { random two\n least_conn; server 10.0.0.1:80\n weight=5\n backup; }', 'try_files $uri\n $uri/\n /index.php?$args;', 'error_page 500 502\n 503 504\n /50x.html;', 'sticky cookie srv_id\n expires=1h\n path=/;',
];

test('LK-574 LK-896 correct nginx files have no findings, also those the generator writes', async () => {
  for (const input of [...nginxFiles, ...wrapped]) assert.deepEqual(await checked(input), [], input);
  for (const tls of [true, false]) for (const websocket of [true, false]) for (const upstreamHost of ['127.0.0.1', 'fd00::5', 'https://nas.local/']) {
    const { text } = await run('nginx-generator', { tls, websocket, upstreamHost });
    assert.deepEqual(await checked(text), [], text);
  }
});
test('LK-574 names are compared for each address and port', async () => {
  const pair = (a, b, extra = '') => `server {\n listen ${a};\n server_name git.example;\n}\nserver {\n listen ${b};\n server_name ${extra}git.example;\n}\n`;
  assert.deepEqual(await checked(pair('80', '443 ssl')), []);
  assert.deepEqual(await checked(pair('80', '[::]:80')), []);
  for (const [a, b] of [['80', '80'], ['80', '0.0.0.0:80'], ['443 ssl', '*:443 ssl']]) assert.match((await checked(pair(a, b, 'x.example '))).join(), /^7: Duplicate server_name git\.example/, `${a} ${b}`);
});
test('LK-896 listen addresses and missing semicolons', async () => {
  const input = 'server {\n listen 10.0.0.5:8080;\n server_name a;\n}\nserver {\n listen 10.0.0.5:9090;\n server_name b;\n client_max_body_size 10m\n location / {\n  return 200\n }\n proxy_set_header Host $host\n}\n';
  assert.deepEqual(await checked(input), [8, 10, 12].map(line => `${line}: Directive may be missing a semicolon.`));
  assert.deepEqual((await run('proxy-config-checker', { input })).stats, { Issues: 3, 'Server names': 2, Ports: 2 });
  for (const wrong of ['return 301 https://$host$request_uri', 'proxy_set_header Host $host\nproxy_set_header X-Real-IP $remote_addr;\n', 'server {\n listen 80\n server_name a;\n}\n']) assert.match((await checked(wrong)).join(), /missing a semicolon/, wrong);
  for (const [wrong, message] of [['server {\n', /never closed/], ['server { }}', /no \{ before/], ['add_header X "a', /never closed/], ['location ~ ^/a{3}$ { }', /quotes around a regular expression/], ['server { listen 80; };', /nothing before it/]]) assert.match((await checked(wrong)).join(), message, wrong);
});
test('LK-896 a missing ; is seen before any directive, and a surplus value on a new line', async () => {
  const next = ['if ($a) { return 1; }', 'gzip on;', 'http2 on;', 'http3 on;', 'ssl on;', 'satisfy any;', 'aio on;', 'user www;', 'merge_slashes off;', 'large_client_header_buffers 4 8k;', 'underscores_in_headers on;', 'absolute_redirect off;', 'chunked_transfer_encoding off;', 'open_file_cache max=10;', 'gunzip on;', 'brotli on;', 'more_set_headers "A: b";', 'js_import a.js;', 'secure_link $arg_md5;', 'userid on;', 'dav_methods PUT;', 'recursive_error_pages on;', 'port_in_redirect off;', 'server_name_in_redirect on;', 'internal;', 'autoindex on;'];
  // Every directive that 1.1.0 looked at, and two of the others.
  for (const before of ['listen 80', 'server_name a.example', 'root /srv', 'proxy_pass http://a', 'index index.html', 'ssl_certificate /a', 'ssl_certificate_key /b', 'return 200', 'gzip_types text/css']) {
    for (const line of next) assert.deepEqual(await checked(`location / {\n ${before}\n ${line}\n}\n`), ['2: Directive may be missing a semicolon.'], `${before} / ${line}`);
  }
  for (const input of ['server_name a.example\n server_name b.example;', 'server_name a.example\n root /var/www/a.example;', 'server_name a.example\n include snippets/a.conf;', 'server_name a.example\n vendor_module on;', 'root /srv\n some_new_directive x;', 'listen 80\n vendor_thing x;']) assert.deepEqual(await checked(input), ['1: Directive may be missing a semicolon.'], input);
  const result = await run('proxy-config-checker', { input: 'server {\n listen 443 ssl;\n server_name a.example\n http2 on;\n}\n' });
  assert.equal(result.stats['Server names'], 1);
});
test('LK-896 break on its own line is the flag of the rewrite above it', async () => {
  for (const rule of ['^/old/(.*)$ /new/$1\n   break;', '^/old/(.*)$\n /new/$1\n break;', '^/a /b\n last;', '^/a /b\n permanent;']) {
    assert.deepEqual(await checked(`server {\n listen 80;\n location / {\n  rewrite ${rule}\n  proxy_pass http://x;\n }\n}`), [], rule);
  }
  // After a flag, break is a directive of its own.
  assert.deepEqual(await checked('server {\n rewrite ^ /x last\n break;\n}'), ['2: Directive may be missing a semicolon.']);
  assert.deepEqual(await checked('server {\n rewrite ^ /x\n return 200;\n}'), ['2: Directive may be missing a semicolon.']);
});
test('LK-896 a missing ; is seen after log_format and between entries of map and geo', async () => {
  const semicolons = lines => lines.map(line => `${line}: Directive may be missing a semicolon.`);
  assert.deepEqual(await checked("http {\n log_format m '$remote_addr'\n access_log /x m;\n map $a $b {\n  default 1\n  x 2;\n }\n}\n"), semicolons([2, 5]));
  for (const next of ['include x.conf;', 'gzip on;', 'server {\n }']) assert.deepEqual(await checked(`log_format m '$a'\n ${next}\n`), semicolons([1]), next);
  for (const [input, lines] of [['map $a $b {\n a 1\n b 2\n c 3\n}', [2, 3, 4]], ['map $a $b {\n volatile\n default 1;\n}', [2]], ['map $a $b {\n default 1 x 2;\n}', [2]], ['geo $g {\n ranges\n default x;\n}', [2]], ['split_clients x $y {\n 50% a\n * b;\n}', [2]]]) assert.deepEqual(await checked(input), semicolons(lines), input);
  // Correct files, after the examples in the documentation of nginx.
  for (const input of [
    'map $http_host $name {\n hostnames;\n default 0;\n example.com 1;\n *.example.com 1;\n wap.* 4;\n}\n',
    'map $uri $new {\n volatile;\n include /etc/nginx/map.conf;\n ~^/(?<a>\\d+)$ $a;\n \'\' "";\n default "a b";\n}\n',
    'geo $country {\n default ZZ;\n include conf/geo.conf;\n delete 127.0.0.0/16;\n proxy 2001:0db8::/32;\n proxy_recursive;\n 127.0.0.0/24 US;\n}\ngeo $x {\n ranges;\n 10.1.0.0-10.1.0.255 RU;\n}\n',
    'charset_map koi8-r windows-1251 {\n FE FE ; # small yu\n}\nsplit_clients "${remote_addr}AAA" $variant {\n 0.5% .one;\n * "";\n}\n',
    'log_format compression \'$remote_addr [$time_local] \'\n \'"$request" $status "$gzip_ratio"\';\naccess_log /spool/a.log compression buffer=32k;\n',
    'log_format main escape=json\n \'{"a":"$a"}\';\nlog_format b $remote_addr\n $status $request_time;\nlog_format c $remote_addr\n status $status;\nlog_format\n d\n $status;\n',
  ]) assert.deepEqual(await checked(input), [], input);
});
test('LK-574 UDP and TCP on one port are two addresses', async () => {
  assert.deepEqual(await checked('stream {\n server {\n  listen 53;\n  listen 53 udp;\n  proxy_pass dns;\n }\n}\n'), []);
  assert.deepEqual(await checked('stream {\n server { listen 53 udp; proxy_pass dns; }\n server { listen 53; proxy_pass dns; }\n}\n'), []);
  assert.deepEqual(await checked('stream {\n server {\n  listen 53 udp;\n  listen 53 udp;\n }\n}\n'), ['4: listen 53 udp is repeated in this server block. nginx refuses it.']);
});
test('LK-573 Caddy without TLS listens on plain HTTP', async () => {
  for (const id of ['caddyfile-generator', 'reverse-proxy-generator']) {
    const off = (await run(id, { server: 'Caddy', tls: false })).text;
    assert.equal(off, 'http://app.example.local {\n  reverse_proxy 127.0.0.1:3000\n}\n');
    assert.equal((await run(id, { server: 'Caddy', tls: true })).text, 'app.example.local {\n  reverse_proxy 127.0.0.1:3000\n}\n');
  }
  for (const upstreamHost of ['127.0.0.1:3000', 'http://nas.local:3000/', 'nas.local/app', 'a b', '999.1.1.1']) await assert.rejects(run('nginx-generator', { upstreamHost }), /upstream host|host name|999/, upstreamHost);
  // Placeholders and h2c:// are written as typed, with the capitals of variable names.
  for (const upstreamHost of ['{$UPSTREAM}', '{$UPSTREAM:app}', '{env.UPSTREAM}', 'app-{$ENV}', '${UPSTREAM}', 'h2c://10.0.0.1']) assert.ok((await run('caddyfile-generator', { upstreamHost })).text.includes(`reverse_proxy ${upstreamHost}:3000\n`), upstreamHost);
  assert.match((await run('caddyfile-generator', { domain: '{$DOMAIN} WWW.Example.COM' })).text, /^\{\$DOMAIN\}, www\.example\.com \{/);
  assert.match((await run('nginx-generator', { upstreamHost: 'app_${ENV}' })).text, /proxy_pass http:\/\/app_\$\{ENV\}:3000;/);
  for (const [upstreamHost, message] of [['{$UPSTREAM}', /Caddy placeholder/], ['{env.A}', /Caddy placeholder/], ['h2c://a', /h2c/]]) await assert.rejects(run('nginx-generator', { upstreamHost }), message, upstreamHost);
  await assert.rejects(run('caddyfile-generator', { upstreamHost: '{$A} b' }), /not a host name/);
  assert.match((await run('nginx-generator', { upstreamHost: '[FD00::5]' })).text, /proxy_pass http:\/\/\[fd00::5\]:3000;/);
  // The public name goes into server_name, where nginx reads { as the start of a block.
  for (const id of ['nginx-generator', 'reverse-proxy-generator']) {
    for (const domain of ['{$DOMAIN}', '{env.DOMAIN}', 'a.example {$OTHER}']) await assert.rejects(run(id, { server: 'Nginx', domain, tls: false }), /Caddy placeholder/, domain);
    for (const domain of ['a{b}', 'a.example;', '{domain}']) await assert.rejects(run(id, { server: 'Nginx', domain }), /not a host name/, domain);
    for (const domain of ['${NGINX_HOST}', '$host.example', '*.example.com', '"~^www\\d{2}\\.example$"']) assert.ok((await run(id, { server: 'Nginx', domain })).text.includes(`server_name ${domain.toLowerCase().replace('nginx_host', 'NGINX_HOST')};`), domain);
  }
  assert.match((await run('caddyfile-generator', { tls: false, domain: 'https://a.example/, b.example', upstreamHost: 'fd00::5' })).text, /^http:\/\/a\.example, http:\/\/b\.example \{\n {2}reverse_proxy \[fd00::5\]:3000\n/);
});

// --- systemd ---
const units = [
  '[Unit]\nDescription=A\n[Service]\nExecStart=/usr/bin/true\nPrivateTmp=yes\nNoNewPrivileges=on\nProtectSystem=strict\nProtectHome=1\nDynamicUser=true\nLockPersonality=y\nRestrictSUIDSGID=TRUE\nCapabilityBoundingSet=\n',
  '[Service]\nExecStart=/usr/bin/true\nDynamicUser=yes\nLockPersonality=yes\nCapabilityBoundingSet=CAP_NET_BIND_SERVICE\n',
  '[Service]\n# hardening\nPrivateTmp = true\nNoNewPrivileges= true\nProtectSystem=strict\nProtectHome=read-only\nDynamicUser=t\nLockPersonality=true\nRestrictSUIDSGID=true\nCapabilityBoundingSet=~CAP_SYS_ADMIN \\\n  # comment\n  CAP_SYS_PTRACE\n',
  '[Service]\nPrivateTmp=disconnected\nNoNewPrivileges=yes\nProtectSystem=strict\nProtectHome=tmpfs\nDynamicUser=yes\nLockPersonality=yes\nRestrictSUIDSGID=yes\nCapabilityBoundingSet=CAP_CHOWN\n',
  '[Service]\nPrivateTmp=no\nPrivateTmp=yes\nNoNewPrivileges=yes\nProtectSystem=strict\nProtectHome=yes\nDynamicUser=yes\nLockPersonality=yes\nRestrictSUIDSGID=yes\nCapabilityBoundingSet=\n[Install]\nWantedBy=multi-user.target\n',
];
test('LK-185 every way systemd writes a setting is read', async () => {
  for (const input of units) assert.deepEqual((await run('systemd-hardening-checker', { input })).stats, { Present: 8, Missing: 0 }, input);
  const state = async input => Object.fromEntries((await rows('systemd-hardening-checker', { input })).map(([setting, value]) => [setting.split('=')[0], value]));
  for (const value of ['yes', 'on', '1', 'true']) assert.equal((await state(`[Service]\nPrivateTmp=${value}\n`)).PrivateTmp, 'Present', value);
  const weak = await state('[Unit]\nNoNewPrivileges=true\n[Service]\nPrivateTmp=yes\nPrivateTmp=no\nProtectSystem=full\n# LockPersonality=true\n');
  assert.deepEqual([weak.PrivateTmp, weak.ProtectSystem, weak.NoNewPrivileges, weak.LockPersonality], ['Missing, set to no', 'Missing, set to full', 'Missing', 'Missing']);
});
test('LK-576 LK-577 units load, and each is shown under its file name', async () => {
  for (const timer of [false, true]) {
    for (const restart of ['on-failure', 'always', 'no']) {
      const result = await run('systemd-unit-generator', { name: 'lk-unit', exec: '/usr/bin/true', user: 'root', workdir: '/', timer, restart });
      const files = Object.fromEntries(await Promise.all(result.files.map(async file => [file.name, await file.blob.text()])));
      assert.equal(files['lk-unit.service'].includes('Restart=always'), restart === 'always' && !timer);
      assert.equal(result.notes.length, restart === 'always' && timer ? 1 : 0);
      assert.equal(result.text, timer ? Object.entries(files).map(([name, unit]) => `# ${name}\n${unit}`).join('\n') : files['lk-unit.service']);
      if (timer) assert.match(result.text, /^\[Timer\]$/m);
      assert.doesNotMatch(result.text, /\[timer\]/);
      if (!installed('systemd-analyze')) continue;
      const verified = spawnSync('systemd-analyze', ['verify', '--man=no', ...Object.entries(files).map(([name, unit]) => written(name, unit))], { encoding: 'utf8', timeout: 60000 });
      assert.doesNotMatch(verified.stderr, /lk-unit\.(service|timer).*(Refusing|Unknown|Failed to parse)/i, `${timer} ${restart}: ${verified.stderr}`);
    }
  }
  await assert.rejects(run('systemd-unit-generator', { name: 'my app' }), /unit name/);
  await assert.rejects(run('systemd-unit-generator', { timer: true, onCalendar: ' ' }), /OnCalendar/);
  assert.equal((await run('systemd-unit-generator', { name: 'x.service' })).files[0].name, 'x.service');
});

// --- DNS ---
test('LK-186 addresses get no dot, names get exactly one', async () => {
  const line = async values => (await run('dns-zone-builder', values)).text;
  assert.equal(await line({}), 'app.example.local. 3600 IN A 192.168.1.20\n');
  assert.equal(await line({ type: 'AAAA', value: 'fd00::7' }), 'app.example.local. 3600 IN AAAA fd00::7\n');
  for (const value of ['nas.example.com', 'nas.example.com.']) {
    assert.equal(await line({ type: 'CNAME', value }), 'app.example.local. 3600 IN CNAME nas.example.com.\n');
    assert.equal(await line({ type: 'MX', name: '@', value }), '@ 3600 IN MX 10 nas.example.com.\n');
    assert.equal(await line({ type: 'SRV', name: '_sip._tcp', value: '5 5060 ' + value }), '_sip._tcp 3600 IN SRV 10 5 5060 nas.example.com.\n');
    assert.equal(await line({ type: 'PTR', name: '192.168.1.20', value }), '20.1.168.192.in-addr.arpa. 3600 IN PTR nas.example.com.\n');
  }
  assert.equal(await line({ type: 'CNAME', name: 'www', value: 'app' }), 'www 3600 IN CNAME app\n');
  // RFC 7505 writes "takes no mail" as MX 0 . and RFC 2782 "not offered" as an SRV target of .
  assert.equal(await line({ type: 'MX', name: 'example.com', value: '.', priority: 0 }), 'example.com. 3600 IN MX 0 .\n');
  assert.equal(await line({ type: 'SRV', name: '_imap._tcp.example.com', value: '0 0 .', priority: 0 }), '_imap._tcp.example.com. 3600 IN SRV 0 0 0 .\n');
  assert.match((await run('dns-zone-builder', { type: 'CNAME', name: 'www', value: 'app' })).note, /www, app/);
  for (const [values, message] of [[{ value: '192.168.1.20.' }, /IPv4 address/], [{ value: 'fd00::1' }, /IPv4 address/], [{ type: 'AAAA' }, /IPv6 address/], [{ type: 'CNAME' }, /not an address/], [{ type: 'MX', value: '10 mail' }, /one name/], [{ name: ' ' }, /record name/]]) await assert.rejects(run('dns-zone-builder', values), message);
});
test('LK-897 every record type is listed', async () => {
  const records = [['A', '192.0.2.1'], ['CAA', '0 issue "ca.example; (x)"'], ['HTTPS', '1 . alpn="h2,h3"'], ['SVCB', '0 svc.example.net.'], ['DS', '370 13 2 BE74359954660069D5C6'], ['NAPTR', '100 50 "s" "SIP+D2U" "" _sip._udp.example.com.'], ['TLSA', '3 1 1 0C72AC70B745AC19998811B1'], ['SSHFP', '4 2 123456789ABCDEF'], ['TYPE65534', '\\# 4 0A000001']];
  const input = ';; ANSWER SECTION:\n' + records.map(([type, data]) => `example.com.\t300\tIN\t${type}\t${data}\n`).join('');
  assert.deepEqual(await rows('dig-parser', { input }), records.map(([type, data]) => ['example.com.', type, '300', data]));
  // dig +multiline, as for the SOA record of RFC 1035.
  const soa = 'ISI.EDU.\t86400 IN SOA VENERA.ISI.EDU. Action\\.domains.ISI.EDU. (\n\t\t\t\t20 ; serial\n\t\t\t\t7200 ; refresh (2 hours)\n\t\t\t\t600\n\t\t\t\t3600000\n\t\t\t\t60 )\nISI.EDU.\t86400 IN MX 10 VENERA.ISI.EDU.\n';
  assert.deepEqual((await rows('dig-parser', { input: soa })).map(row => [row[1], row[3]]), [['SOA', 'VENERA.ISI.EDU. Action\\.domains.ISI.EDU. 20 7200 600 3600000 60'], ['MX', '10 VENERA.ISI.EDU.']]);
});

// --- hosts ---
const hostsFiles = [
  '##\n# Host Database\n#\n# localhost is used to configure the loopback interface\n##\n127.0.0.1\tlocalhost\n255.255.255.255\tbroadcasthost\n::1             localhost\nfe80::1%lo0\tlocalhost\n',
  '127.0.0.1\tlocalhost\n127.0.1.1\tdebian\n\n# The following lines are desirable for IPv6 capable hosts\n::1     localhost ip6-localhost ip6-loopback\nff02::1 ip6-allnodes\nff02::2 ip6-allrouters\n',
  '127.0.0.1   localhost localhost.localdomain localhost4 localhost4.localdomain4\n::1         localhost localhost.localdomain localhost6 localhost6.localdomain6\n',
  '# Copyright (c) 1993-2009 Microsoft Corp.\n#\n# This is a sample HOSTS file.\n#\n#\t127.0.0.1       localhost\n#\t::1             localhost\n',
  '127.0.0.1 localhost\n::1 localhost\n\n# nas section\n192.168.1.20 nas nas.lan\nfd00::20 nas nas.lan\n#192.168.1.3 old\n\n# printers\n192.168.1.4 printer # hall\n',
];
test('LK-188 comment lines stay unless they are to be stripped', async () => {
  for (const input of hostsFiles) {
    const commentLines = input.split('\n').filter(line => line.startsWith('#'));
    for (const sort of [false, true]) {
      const result = await run('hosts-file-editor', { input, sort });
      for (const line of commentLines) assert.ok(result.text.split('\n').includes(line), `${sort}: ${line}`);
      assert.equal(await downloaded(result), result.text);
    }
    assert.ok(!(await run('hosts-file-editor', { input, stripComments: true })).text.includes('#'));
  }
  const input = '# managed\n\n# printers\n192.168.1.40 pr\n#192.168.1.8 oldpr\n\n# servers\n192.168.1.20 nas # hall\n# end\n';
  assert.equal((await run('hosts-file-editor', { input })).text, '# managed\n\n# servers\n192.168.1.20 nas # hall\n# printers\n192.168.1.40 pr\n#192.168.1.8 oldpr\n# end\n');
  assert.equal((await run('hosts-file-editor', { input, sort: false })).text, input);
  const broken = await run('hosts-file-editor', { input: '10.0.0.9\n10.0.0.1 a\n' });
  assert.match(broken.text, /^10\.0\.0\.9$/m);
  assert.match(broken.note, /Line 1 has no host name/);
});
test('LK-184 LK-188 a long run of comment lines can be sorted', async () => {
  const comments = '# old\n'.repeat(150000);
  assert.equal((await run('hosts-file-editor', { input: `10.0.0.1 a\n${comments}\n10.0.0.2 b\n` })).stats.Entries, 2);
  assert.equal((await run('env-studio', { action: 'Sort by key', input: `A=1\n${comments}\nB=2\n` })).stats.Entries, 2);
});
test('LK-579 IPv4 and IPv6 addresses of one name are no conflict', async () => {
  for (const input of hostsFiles) assert.equal((await run('hosts-file-editor', { input })).stats.Conflicts, 0, input);
  assert.deepEqual(await rows('hosts-file-editor', { input: '10.0.0.1 NAS\n10.0.0.2 nas\nfd00::1 nas\nfd00:0::1 nas\n::1 a\n::2 a\n' }), [['nas', '10.0.0.1 vs 10.0.0.2'], ['a', '::1 vs ::2']]);
});

// --- ssh_config ---
const sshConfigs = [
  'Host github.com\n  User git\n  IdentityFile ~/.ssh/github\n  IdentitiesOnly yes\n',
  'User everyone # trailing\nPort=2200\nHost web?\n  HostName = 10.0.0.5\nHost dev\n  HostName %h.lan\n  IdentityFile=~/a\n  IdentityFile ~/b\n  IdentityFile ~/a\n  Match user nobody_x\n    ProxyJump bad.example\n',
  'Host bastion\n  HostName bastion.example.com\nHost * !bastion\n  ProxyJump bastion\n  ServerAliveInterval 60\n',
  'Host *\n  ForwardAgent no\nMatch host *.lan\n  User admin\nMatch originalhost dev,web*\n  Port 2222\nMatch all\n  Compression yes\nHost dev\n  HostName Dev.LAN\n',
  'HostName Real.Example\nMatch final\n  Port 7\nHost real.example\n  User viafinal\n',
];
// "ProxyJump none" leaves room for a ProxyCommand, and Match tagged reads the Tag set so far.
for (const [a, b] of [['ProxyJump none', 'ProxyCommand nc x 1'], ['ProxyCommand nc x 1', 'ProxyJump none'], ['ProxyCommand none', 'ProxyJump b'], ['ProxyJump none', 'ProxyJump b'], ['ProxyJump b', 'ProxyCommand nc x 1']]) sshConfigs.push(`Host dev\n  ${a}\nHost *\n  ${b}\n`);
// ssh compares ProxyJump with "none" before it removes a comment, which starts at any #.
for (const jump of ['none # c', 'none#c', 'none\t# c', '"none"', 'NONE', 'b # c', 'b#c', 'none #c']) sshConfigs.push(`Host dev\n ProxyJump ${jump}\n ProxyCommand nc x 1\n`);
for (const match of ['tagged foo', '!tagged foo', 'tagged *', 'tagged ""', 'tagged f*,!x']) sshConfigs.push(`Host dev\n Tag foo\nMatch ${match}\n Port 9\n`, `Match ${match}\n Port 9\nHost dev\n Tag foo\n`);
const sshHosts = ['github.com', 'dev', 'Dev', 'web1', 'web22', 'bastion', 'db'];
const compared = ['hostname', 'user', 'port', 'identityfile', 'proxyjump', 'proxycommand', 'tag', 'compression', 'forwardagent', 'serveraliveinterval', 'identitiesonly'];
const effective = (path, host) => {
  const out = {};
  for (const line of execFileSync('ssh', ['-G', '-F', path, host], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000 }).split('\n')) (out[line.split(' ')[0]] ||= []).push(line.slice(line.indexOf(' ') + 1));
  return out;
};
test('LK-580 the resolver gives what ssh -G gives', { skip: !installed('ssh') }, async () => {
  const empty = written('empty.conf', '');
  for (const [index, input] of sshConfigs.entries()) {
    const path = written(`ssh-${index}.conf`, input);
    for (const host of sshHosts) {
      const real = effective(path, host), defaults = effective(empty, host), mine = {};
      // ssh -G does not print a ProxyJump or ProxyCommand of none, except for a none with a comment.
      for (const [key, value] of await rows('ssh-config-resolver', { input, host })) if (!(key.startsWith('proxy') && value.toLowerCase() === 'none' && !real[key])) (mine[key] ||= []).push(value);
      for (const key of compared) assert.deepEqual(mine[key] ?? defaults[key], real[key], `config ${index}, ${host}, ${key}`);
    }
  }
});
test('LK-580 top options, ?, = and Match', async () => {
  const input = 'User everyone\nPort=2200\nHost web?\n  HostName 10.0.0.5\nHost dev\n  HostName = 1.2.3.4\n  IdentityFile ~/a\n  IdentityFile ~/b\n  Match user nobody_x\n    ProxyJump bad.example\n';
  assert.deepEqual(await rows('ssh-config-resolver', { input, host: 'web1' }), [['user', 'everyone'], ['port', '2200'], ['hostname', '10.0.0.5']]);
  assert.deepEqual(await rows('ssh-config-resolver', { input, host: 'dev' }), [['user', 'everyone'], ['port', '2200'], ['hostname', '1.2.3.4'], ['identityfile', '~/a'], ['identityfile', '~/b']]);
  const unknown = await run('ssh-config-resolver', { input: 'Match exec "test -f x"\n  Port 1\nHost dev\n  Port 2\nInclude other\n', host: 'dev' });
  assert.deepEqual(unknown.table.rows, [['port', '2']]);
  assert.match(unknown.note, /line 1.*exec/);
  assert.match(unknown.note, /Include line 5/);
  const proxies = await run('ssh-config-resolver', { input: 'ProxyCommand nc %h %p\nProxyJump a@b\n', host: 'x' });
  assert.deepEqual(proxies.table.rows, [['proxycommand', 'nc %h %p']]);
  assert.match(proxies.note, /ssh ignores ProxyJump/);
  assert.match((await run('ssh-config-resolver', { input: 'User John Doe\nPort\n', host: 'x' })).note, /more than one value[^]*Port has no value/);
  await assert.rejects(run('ssh-config-resolver', { host: ' ' }), /host name/);
  // A pattern with many * gives its answer at once.
  const start = processorTime();
  assert.deepEqual(await rows('ssh-config-resolver', { input: `Host ${'*a'.repeat(30)}b\n  User u\n`, host: 'a'.repeat(60) }), []);
  assert.ok(processorTime() - start < 2000);
});

// --- authorized_keys ---
const bytes = value => { const data = Buffer.from(value), size = Buffer.alloc(4); size.writeUInt32BE(data.length); return Buffer.concat([size, data]); };
const unsigned = base64url => { const data = Buffer.from(base64url, 'base64url'); return data[0] & 128 ? Buffer.concat([Buffer.alloc(1), data]) : data; };
const publicKey = (type, options) => generateKeyPairSync(type, options).publicKey.export({ format: 'jwk' });
const key = (type, ...fields) => ({ type, data: Buffer.concat([type, ...fields].map(bytes)).toString('base64') });
const point = jwk => Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
const ed = publicKey('ed25519'), rsa = publicKey('rsa', { modulusLength: 3072 }), small = publicKey('rsa', { modulusLength: 1024 });
const edPoint = Buffer.from(ed.x, 'base64url');
const keys = [
  key('ssh-ed25519', edPoint),
  key('ssh-rsa', unsigned(rsa.e), unsigned(rsa.n)),
  ...[['P-256', 'nistp256'], ['P-384', 'nistp384'], ['P-521', 'nistp521']].map(([namedCurve, curve]) => key('ecdsa-sha2-' + curve, curve, point(publicKey('ec', { namedCurve })))),
  key('sk-ssh-ed25519@openssh.com', edPoint, 'ssh:'),
  key('sk-ecdsa-sha2-nistp256@openssh.com', 'nistp256', point(publicKey('ec', { namedCurve: 'P-256' })), 'ssh:'),
];
const [edKey] = keys;
const fingerprint = data => 'SHA256:' + createHash('sha256').update(Buffer.from(data, 'base64')).digest('base64').replace(/=+$/, '');
const keygen = line => {
  const result = spawnSync('ssh-keygen', ['-l', '-f', written('key.pub', line + '\n')], { encoding: 'utf8', timeout: 20000 });
  return result.status ? null : result.stdout.split(' ')[1];
};
const linted = async line => (await rows('authorized-keys-linter', { input: line }))[0];
const options = ['', 'restrict ', 'no-port-forwarding,no-pty ', 'from="10.0.0.0/8,*.lan" ', 'command="/usr/bin/rsync --server" ', 'command="echo \\"a b\\"",no-agent-forwarding ', 'environment="A=b c",RESTRICT,pty ', 'cert-authority,principals="a,b" ', 'expiry-time="20300101",permitopen="localhost:80",permitlisten="8080",tunnel="1",no-touch-required,verify-required ', 'no-verify-required,touch-required,no-x11-forwarding '];

test('LK-582 options before a key are skipped, quotes included', async () => {
  for (const { type, data } of keys) {
    for (const prefix of options) {
      const line = `${prefix}${type} ${data} user@host`;
      const row = await linted(line);
      assert.deepEqual([row[0], row[2]], [type, fingerprint(data)], line);
      assert.equal(row[3].replace(/RSA keys depend.*/, ''), type === 'ssh-rsa' ? '' : 'None', line);
      // Every option with one key, every key with one option.
      if (installed('ssh-keygen') && (type === 'ssh-ed25519' || prefix === options[1])) assert.equal(keygen(line), row[2], line);
    }
  }
  const problem = async prefix => (await linted(`${prefix} ${edKey.type} ${edKey.data}`))[3];
  assert.match(await problem('bogus'), /does not know the option "bogus"/);
  for (const option of ['no-restrict', 'no-cert-authority']) assert.match(await problem(option), /does not know/, option);
  // sshd refuses principals= on a key that is not the key of an authority.
  assert.match(await problem('principals="ada"'), /together with cert-authority/);
  assert.match(await problem('from=10.0.0.1'), /double quotes/);
  assert.match(await problem('no-pty, restrict'), /without spaces/);
});
test('LK-583 the sample of the linter holds two whole keys', async () => {
  const sample = await rows('authorized-keys-linter', {});
  assert.deepEqual(sample.map(row => [row[0], row[2].startsWith('SHA256:')]), [['ssh-ed25519', true], ['ssh-rsa', true]]);
  assert.doesNotMatch(sample.map(row => row[3]).join(), /cut off|damaged|bits/);
});
test('LK-583 a certificate shows the fingerprint of the key in it', { skip: !installed('ssh-keygen') }, async () => {
  const authority = join(folder, 'authority');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', authority], { timeout: 20000 });
  for (const [index, { type, data }] of keys.entries()) {
    const path = written(`cert-${index}.pub`, `${type} ${data} u\n`);
    execFileSync('ssh-keygen', ['-q', '-s', authority, '-I', 'id', '-n', 'ada', path], { timeout: 20000 });
    const certificate = readFileSync(path.replace('.pub', '-cert.pub'), 'utf8').trim();
    const row = await linted(certificate);
    assert.deepEqual([row[0], row[2]], [certificate.split(' ')[0], fingerprint(data)], type);
    assert.equal(keygen(certificate), row[2], type);
    assert.match(row[3], /certificate does not work here/);
  }
});
test('LK-583 a key that is cut off or damaged is reported', async () => {
  for (const { type, data } of keys) {
    const cuts = [40, 60, 64, data.length - 4, data.length - 1].filter(length => length < data.length);
    for (const damaged of [...cuts.map(length => data.slice(0, length)), data + 'AAAA']) {
      const row = await linted(`${type} ${damaged} c`);
      assert.equal(row[2], '—', `${type} ${damaged.length}`);
      assert.match(row[3], /cut off|damaged|base64/, `${type} ${damaged.length}`);
      if (installed('ssh-keygen') && damaged.length < data.length) assert.equal(keygen(`${type} ${damaged} c`), null);
    }
  }
  const short = key('ssh-ed25519', edPoint.subarray(1));
  assert.match((await linted(`ssh-ed25519 ${short.data}`))[3], /right length/);
  assert.match((await linted(`ssh-rsa ${edKey.data}`))[3], /does not match the prefix/);
  assert.match((await linted(`ssh-rsa ${key('ssh-rsa', unsigned(small.e), unsigned(small.n)).data}`))[3], /1024 bits\. Use 2048/);
});
