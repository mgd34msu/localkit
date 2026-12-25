// Starts copies of server.mjs in temporary folders with a small stand-in for dist/ and talks to them over HTTP.
// Starting Node takes most of the time, so the tests run side by side. LOCALKIT_TEST_SERVER tests another
// server.mjs, for example the one of an older version.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomBytes, randomInt, scryptSync } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, suite, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const serverFile = resolve(process.env.LOCALKIT_TEST_SERVER || fileURLToPath(new URL('../../server.mjs', import.meta.url)));
const work = mkdtempSync(join(tmpdir(), 'localkit-server-'));
after(() => rmSync(work, { recursive: true, force: true }));

// Queues a test for the suite at the end of this file. The servers that it starts with the functions it is given end with it.
const queue = [];
const check = (name, ...rest) => queue.push([name, rest.length > 1 ? rest[0] : {}, rest.at(-1)]);

// Ports below those that the system gives out by itself, so that nothing takes one between its choice and its use. Each run
// has a block of its own: it keeps the first port open, and another run that wants to start with it chooses another block.
const listenOn = (port) =>
  new Promise((done) => {
    // It must not keep the test process alive when an assertion fails before close().
    const other = createServer().unref();
    other.on('error', () => done(null));
    other.listen(port, '127.0.0.1', () => done({ port, close: () => new Promise((closed) => other.close(closed)) }));
  });
let lastPort;
do lastPort = 20000 + 200 * randomInt(60);
while (!(await listenOn(lastPort)));
// A port that another program uses.
const takenPort = async () => (await listenOn(++lastPort)) || takenPort();
async function freePort() {
  const { port, close } = await takenPort();
  await close();
  return port;
}
let folders = 0;
function folder(files = {}) {
  const dir = join(work, 'server-' + ++folders);
  mkdirSync(join(dir, 'dist/assets'), { recursive: true });
  copyFileSync(serverFile, join(dir, 'server.mjs'));
  writeFileSync(join(dir, 'dist/index.html'), '<!doctype html><title>LocalKit</title>');
  writeFileSync(join(dir, 'dist/lan-request.js'), 'self.onmessage = () => {};');
  writeFileSync(join(dir, 'dist/assets/app.js'), 'export {};');
  writeFileSync(join(dir, 'dist/engine.wasm'), Buffer.alloc(1024, 7));
  for (const [name, contents] of Object.entries(files)) writeFileSync(join(dir, name), typeof contents === 'string' ? contents : JSON.stringify(contents));
  return dir;
}
// Runs something while no file can be added to a folder.
async function whileClosed(dir, run) {
  chmodSync(dir, 0o555);
  try {
    return await run();
  } finally {
    chmodSync(dir, 0o755);
  }
}
// What a test can do with the server in `dir`.
const serverIn = (dir, port) => ({
  dir, port, log: '', code: null,
  send(path, options = {}) {
    return send({ port: this.port, path, ...options });
  },
  settings(body, options = {}) {
    return this.send('/api/server', { method: 'POST', body: JSON.stringify(body), ...options, headers: { 'Content-Type': 'application/json', ...options.headers } });
  },
  async stats() {
    return (await this.send('/api/stats')).json;
  },
  saved: () => JSON.parse(readFileSync(join(dir, 'localkit-server.json'), 'utf8')),
});
// Starts a server and waits until it prints `ready` or ends. `env` replaces the settings, `port: false` leaves PORT unset.
async function start(mine, { dir = folder(), port, env = {}, file = 'server.mjs', ready = /listening on http:/ } = {}) {
  if (port === undefined) port = await freePort();
  const child = spawn(process.execPath, [file], { cwd: dir, env: { ...variables(port), ...env } });
  const ended = new Promise((done) => child.on('close', (code) => done((started.code = code ?? 'signal'))));
  const started = Object.assign(serverIn(dir, port), {
    child,
    async stop() {
      if (started.code === null) child.kill('SIGKILL');
      await ended;
    },
  });
  mine.push(started);
  const listening = new Promise((done) => {
    const read = (chunk) => {
      started.log += chunk;
      if (ready.test(started.log)) done();
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
  });
  await Promise.race([listening, ended, new Promise((done) => setTimeout(done, 90000).unref())]);
  return started;
}
const variables = (port) => ({ PATH: process.env.PATH, HOME: process.env.HOME, HOST: '127.0.0.1', ...(port ? { PORT: String(port) } : {}) });
// Starts one server per case in a single process, one after the other, which is much quicker than a process for each.
// It is for tests that look at what a start does, also at a second start in the same folder. The variables of a case are
// gone afterwards. While they are there, its server is sent the `changes` of settings, signed in as `user`. The result
// has the `replies` to them, the `log` until then, the settings file as it was then in `file`, and `code` if the start ended.
async function startCases(mine, cases) {
  const items = [];
  for (const { dir = folder(), port, env = {}, changes = [], user = '' } of cases) items.push({ dir, port: port ?? (await freePort()), env, changes, user });
  const list = items.map((item) => ({ ...item, env: { ...variables(item.port), ...item.env } }));
  const host = await start(mine, { dir: folder({ 'cases.mjs': runCases, 'cases.json': list }), port: false, file: 'cases.mjs', ready: /all cases started/ });
  assert.equal(host.code, null, host.log);
  const results = JSON.parse(readFileSync(join(host.dir, 'results.json'), 'utf8'));
  return items.map(({ dir, port }, i) => ({ ...serverIn(dir, port), ...results[i] }));
}
const runCases = `
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { format } from 'node:util';
const { log } = console;
const results = [];
const end = new Error('ended');
process.setMaxListeners(0);
for (const [i, { dir, port, env, changes, user }] of JSON.parse(readFileSync('cases.json', 'utf8')).entries()) {
  const result = { log: '', code: null, replies: [] };
  results.push(result);
  process.env = env;
  process.exit = (code) => { result.code = code; throw end; };
  console.log = console.error = (...text) => { result.log += format(...text) + '\\n'; };
  try {
    await import(pathToFileURL(dir + '/server.mjs') + '?' + i);
    const headers = { 'Content-Type': 'application/json', Authorization: 'Basic ' + btoa(user) };
    for (const change of changes) result.replies.push(await (await fetch('http://127.0.0.1:' + port + '/api/server', { method: 'POST', headers, body: JSON.stringify(change) })).json());
  } catch (error) { if (error !== end) throw error; }
  const file = dir + '/localkit-server.json';
  if (existsSync(file)) result.file = readFileSync(file, 'utf8');
}
writeFileSync('results.json', JSON.stringify(results));
log('all cases started');
`;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
// What the server prints can arrive a little later than its answer.
async function printed(server, text) {
  for (let i = 0; i < 3000 && !(typeof text === 'function' ? text(server.log) : text.test(server.log)); i++) await wait(20);
  return server.log;
}
function send({ port, host = '127.0.0.1', path = '/', method = 'GET', headers = {}, body, secure = false, user }) {
  return new Promise((done) => {
    const request = (secure ? httpsRequest : httpRequest)(
      { host, port, path, method, agent: false, rejectUnauthorized: false, headers: { ...(user === undefined ? {} : { Authorization: 'Basic ' + Buffer.from(user).toString('base64') }), ...headers } },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('error', (error) => done({ status: 0, error: error.code }));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString();
          let json;
          try {
            json = JSON.parse(text);
          } catch {}
          done({ status: response.statusCode, headers: response.headers, text, json });
        });
      },
    );
    request.on('error', (error) => done({ status: 0, error: error.code }));
    request.setTimeout(60000, () => request.destroy());
    request.end(body);
  });
}
const openssl = (...args) => promisify(execFile)('openssl', args, { cwd: work });
let pairs = 0;
async function certificate(...kind) {
  const name = 'pair' + ++pairs;
  const [certFile, keyFile] = ['crt', 'key'].map((part) => join(work, `${name}.${part}.pem`));
  await openssl('req', '-x509', '-newkey', ...kind, '-nodes', '-days', '30', '-subj', `/CN=${name}.test`, '-keyout', keyFile, '-out', certFile);
  return { name, certFile, keyFile, certText: readFileSync(certFile, 'utf8'), keyText: readFileSync(keyFile, 'utf8') };
}
// Making a key is slow, so the tests share these. Each one is made when a test asks for it first.
const [pair, otherPair, curvePair, modernPair] = [['rsa:2048'], ['rsa:2048'], ['ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1'], ['ed25519']].map((kind) => {
  let made;
  return () => (made ??= certificate(...kind));
});
// The folder of the certificate that a browser uploaded.
function withUploaded({ certText, keyText }, dir) {
  mkdirSync(join(dir, 'localkit-tls'));
  writeFileSync(join(dir, 'localkit-tls/cert.pem'), certText);
  writeFileSync(join(dir, 'localkit-tls/key.pem'), keyText);
  return dir;
}
// A check of this password takes no time. The server itself makes hashes that take about 50 ms.
const salt = randomBytes(16);
const quickHash = ['scrypt', 16, 8, 1, salt.toString('hex'), scryptSync('long password', salt, 64, { N: 16, r: 8, p: 1 }).toString('hex')].join('$');
const locked = { LOCALKIT_PASSWORD_HASH: quickHash };
// Published in RFC 7914, section 12, for the password "pleaseletmein". As strong as the hashes that the server makes.
const publishedHash = 'scrypt$16384$8$1$536f6469756d43686c6f72696465$7023bdcb3afd7348461c06cd81fd38ebfda8fbba904f8e3ea9b543f6545da1f2d5432955613f0fcf62d49705242a9af9e61e85dc0d651e40dfcf017b45575887';
const policyOf = async (server) => (await server.send('/')).headers['content-security-policy'];
const setupCodes = (log) => [...log.matchAll(/\b([A-Z2-9]{5}-[A-Z2-9]{5})\b/g)].map((match) => match[1]);
// How another device reaches the server through a name; the server cannot tell who asks.
const elsewhere = { headers: { Host: 'localkit.example:8318' } };

check('LK-001 unreadable addresses get 400 and the server keeps running', async ({ startCases }) => {
  for (const server of await startCases([{}, { env: locked }])) {
    for (const path of ['/%', '//', '///', '//?x=1', '/%E0%A4%A', 'http://[']) {
      assert.equal((await server.send(path)).status, 400, path);
      assert.equal((await server.send('/healthz')).status, 200, 'still running after ' + path);
    }
    assert.equal((await server.send('/%00', { user: 'me:long password' })).status, 400);
    assert.equal((await server.send('/missing%2F..%2F..%2Fserver.mjs', { user: 'me:long password' })).status, 404);
  }
});

check('LK-001 settings that are not of the expected kind get 400 and the server keeps running', async ({ start }) => {
  const server = await start();
  const bodies = [
    '{"httpPort":{"valueOf":1,"toString":1}}',
    '{"httpsPort":{"toString":null,"valueOf":null}}',
    '{"httpPort":[1]}',
    '{"host":{"a":1}}',
    '{"httpsEnabled":"no"}',
    '{"password":12345678}',
    '{"password":{"length":9}}',
    '{"clearPassword":"no"}',
    '{"clearPassword":{"toString":1}}',
    '{"certText":{"a":1},"keyText":"x"}',
    '[]',
    'null',
    '"text"',
    '{',
  ];
  await Promise.all(bodies.map(async (body) => {
    const reply = await server.send('/api/server', { method: 'POST', body, headers: { 'Content-Type': 'application/json' } });
    assert.equal(reply.status, 400, body);
    assert.ok(reply.json.error, body);
  }));
  // No kind of value in any field reaches the point where the server gives up with an error of its own.
  for (const key of ['host', 'httpPort', 'httpsPort', 'httpsEnabled', 'certText', 'keyText', 'password', 'clearPassword', 'setupCode']) {
    await Promise.all([null, true, 1, -1, 'x', '', [], [1], {}, { toString: 1 }, { length: 9 }].map(async (value) => {
      const reply = await server.settings({ [key === 'httpPort' ? 'httpsPort' : 'httpPort']: 'x', [key]: value });
      assert.equal(reply.status, 400, `${key} ${JSON.stringify(value)}`);
    }));
  }
  assert.doesNotMatch(server.log, /failed|TypeError/);
  const large = await server.settings({ password: 'x'.repeat(600 * 1024) });
  assert.equal(large.status, 413);
  assert.equal(server.code, null);
  assert.equal((await server.stats()).hasPassword, false);
});

check('LK-002 only JSON from LocalKit\'s own page can change settings', async ({ startCases }) => {
  const [server, proxied] = await startCases([{}, { env: locked }]);
  const body = JSON.stringify({ password: 'set by another page' });
  const own = `http://127.0.0.1:${server.port}`;
  const refused = [
    { 'Content-Type': 'text/plain' },
    { 'Content-Type': 'application/x-www-form-urlencoded' },
    {},
    { 'Content-Type': 'application/json', Origin: 'http://other.example' },
    { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:1' },
    { 'Content-Type': 'application/json', Origin: 'null' },
    { 'Content-Type': 'application/json', Origin: 'http://other.example', 'Sec-Fetch-Site': 'cross-site' },
    { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:1', 'Sec-Fetch-Site': 'same-site' },
    { 'Content-Type': 'text/plain', Origin: own },
  ];
  for (const path of ['/api/server', '/api/bind']) {
    for (const headers of refused) {
      const reply = await server.send(path, { method: 'POST', headers, body });
      assert.ok([403, 415].includes(reply.status), `${path} ${JSON.stringify(headers)} got ${reply.status}`);
    }
  }
  assert.equal((await server.send('/api/server', { method: 'OPTIONS', headers: { Origin: 'http://other.example', 'Access-Control-Request-Method': 'POST' } })).status, 405);
  assert.equal((await server.stats()).hasPassword, false);
  // Behind a proxy that replaces Host, the browser's Sec-Fetch-Site or the proxy's X-Forwarded-Host still name the page.
  const accepted = [
    { Origin: own },
    { Origin: own, 'Sec-Fetch-Site': 'same-origin' },
    { 'Content-Type': 'application/json; charset=utf-8', Origin: own },
  ];
  for (const headers of accepted) assert.equal((await server.settings({ httpsPort: await freePort() }, { headers })).status, 200, JSON.stringify(headers));
  for (const headers of [{ Origin: 'https://kit.example', 'Sec-Fetch-Site': 'same-origin' }, { Origin: 'http://kit.example', 'X-Forwarded-Host': 'kit.example' }]) {
    assert.equal((await proxied.settings({ httpsPort: await freePort() }, { headers, user: 'me:long password' })).status, 200, JSON.stringify(headers));
  }
  assert.equal((await proxied.settings({ httpsPort: 8443 }, { headers: { Origin: 'http://other.example' }, user: 'me:long password' })).status, 403);
});

check('LK-020 LK-332 the page policy stays strict and only the request worker may contact other addresses', async ({ start }) => {
  const server = await start();
  assert.match(await policyOf(server), /connect-src 'self' blob: data:;/);
  // Safari 17 applies this rule to the frame in which Vector Studio opens a file, and 'none' keeps the file out.
  assert.match(await policyOf(server), /frame-ancestors 'self';/);
  for (const path of ['/lan-request.js', '/lan-request.js?v=2', '/assets%2F..%2Flan-request.js']) {
    assert.match((await server.send(path)).headers['content-security-policy'], /connect-src http: https:/, path);
  }
});

check('LK-021 settings and certificates share one folder that LOCALKIT_DATA names', async ({ start }) => {
  const dir = folder();
  const data = join(dir, 'data');
  const env = { LOCALKIT_DATA: 'data' };
  const { certText, keyText } = await pair();
  const server = await start({ dir, env });
  const httpsPort = await freePort();
  await whileClosed(dir, async () => {
    const reply = await server.settings({ password: 'long password', httpsEnabled: true, httpsPort, certText, keyText });
    assert.deepEqual([reply.status, reply.json.saved], [200, true]);
    assert.deepEqual(readdirSync(data).sort(), ['localkit-server.json', 'localkit-tls']);
    assert.equal(statSync(join(data, 'localkit-tls/key.pem')).mode & 0o777, 0o600);
    await server.stop();
    const again = await start({ dir, env, port: server.port });
    assert.equal((await again.send('/')).status, 401);
    assert.equal((await send({ port: httpsPort, secure: true, user: ':long password' })).status, 200);
  });
});

check('LK-021 a setting that cannot be saved is reported in the reply, the statistics and the log', { skip: process.getuid?.() === 0 && 'root can write everywhere' }, async ({ start }) => {
  const dir = folder();
  await whileClosed(dir, async () => {
    const server = await start({ dir });
    assert.equal((await server.stats()).canSave, false);
    const reply = await server.settings({ password: 'long password' });
    assert.deepEqual([reply.status, reply.json.ok, reply.json.saved, reply.json.hasPassword], [200, true, false, true]);
    assert.match(await printed(server, /saved/), /could not be saved.*localkit-server\.json/);
    assert.equal((await server.send('/')).status, 401);
  });
});

check('LK-021 saving keeps the permissions of the settings file, and a link to it stays a link', { skip: process.platform === 'win32' && 'needs file permissions' }, async ({ startCases }) => {
  const mode = (path) => (statSync(path).mode & 0o777).toString(8);
  let port = 8440;
  const save = async (server) => {
    assert.equal((await server.send('/api/stats', { user: 'me:long password' })).json.canSave, true);
    const reply = await server.settings({ httpsPort: ++port }, { user: 'me:long password' });
    assert.deepEqual([reply.status, reply.json.saved], [200, true]);
  };
  const isSavedIn = (path) => {
    const { httpsPort, passwordHash } = JSON.parse(readFileSync(path, 'utf8'));
    return httpsPort === port && passwordHash === quickHash;
  };
  const dir = folder({ 'localkit-server.json': { passwordHash: quickHash, httpsPort: 444 } });
  const file = join(dir, 'localkit-server.json');
  const target = join(dir, 'elsewhere/settings.json');
  mkdirSync(join(dir, 'elsewhere'));
  const link = (...names) => names.slice(1).forEach((name, i) => symlinkSync(names[i], join(dir, name)));
  const isKept = (kind) => {
    assert.ok(lstatSync(file).isSymbolicLink(), kind);
    assert.ok(isSavedIn(target), kind);
    assert.deepEqual(readdirSync(join(dir, 'elsewhere')), ['settings.json'], kind);
  };
  renameSync(file, target);
  chmodSync(target, 0o600);
  link('elsewhere/settings.json', 'between.json', 'localkit-server.json');
  const other = folder({ 'localkit-server.json': { passwordHash: quickHash } });
  chmodSync(join(other, 'localkit-server.json'), 0o600);
  const empty = folder();
  mkdirSync(join(empty, 'elsewhere'));
  symlinkSync('elsewhere/settings.json', join(empty, 'localkit-server.json'));
  const [server, moved, unsaved] = await startCases([{ dir }, { dir: other, env: { LOCALKIT_DATA: 'data' } }, { dir: empty, env: locked }]);
  assert.equal((await server.send('/api/stats', { user: 'me:long password' })).json.httpsPort, 444);
  await save(server);
  isKept('a link to a link');
  assert.equal(mode(target), '600');
  rmSync(file);
  link('elsewhere/settings.json', 'localkit-server.json');
  await save(server);
  isKept('a link');
  assert.equal(mode(target), '600');
  await whileClosed(join(dir, 'elsewhere'), () => save(server));
  isKept('a link into a folder that is closed');
  assert.equal(mode(target), '600');
  rmSync(target);
  await save(server);
  isKept('a link to a file that is not there any more');
  rmSync(file);
  for (const wanted of ['600', '640', '644', '664']) {
    writeFileSync(file, '{}');
    chmodSync(file, parseInt(wanted, 8));
    await save(server);
    assert.deepEqual([mode(file), isSavedIn(file)], [wanted, true]);
  }

  // Moving to LOCALKIT_DATA copies the password hash into a new file.
  await save(moved);
  assert.deepEqual([mode(join(other, 'data/localkit-server.json')), isSavedIn(join(other, 'data/localkit-server.json'))], ['600', true]);

  // The file behind the link was not there when the server started.
  await save(unsaved);
  assert.ok(lstatSync(join(empty, 'localkit-server.json')).isSymbolicLink());
  assert.deepEqual([JSON.parse(readFileSync(join(empty, 'elsewhere/settings.json'), 'utf8')), readdirSync(join(empty, 'elsewhere'))], [{ httpsPort: port }, ['settings.json']]);
});

check('LK-021 uploaded certificates in the old volume are used after a restart, also without saved settings', async ({ startCases }) => {
  const dir = withUploaded(await pair(), folder());
  const cases = [];
  for (const env of [{ HTTPS_ENABLED: '1' }, {}, { LOCALKIT_DATA: 'data' }]) cases.push({ dir, env: { HTTPS_PORT: String(await freePort()), ...env } });
  const servers = await startCases(cases);
  for (const [i, { env }] of cases.entries()) assert.equal((await send({ port: env.HTTPS_PORT, secure: true })).status, 200, servers[i].log);
});

check('LK-022 without a password, another device needs the setup code from the log, which works once', async ({ start }) => {
  const server = await start();
  const [code] = setupCodes(await printed(server, /setup code/));
  assert.ok(code, 'the log shows a setup code: ' + server.log);
  const away = { ...elsewhere, headers: { ...elsewhere.headers, Origin: 'http://localkit.example:8318' } };
  assert.equal((await server.send('/api/stats', elsewhere)).json.needsSetupCode, true);
  assert.equal((await server.stats()).needsSetupCode, false);
  await Promise.all([undefined, 'AAAAA-AAAAA', '', 5, null, true, {}, { toString: 1 }, { toString: 1, valueOf: 1 }, [code], [[]], 'A'.repeat(100000)].map(async (setupCode) => {
    const reply = await server.settings({ password: 'long password', setupCode }, away);
    assert.deepEqual([reply.status, reply.json.needsSetupCode], [403, true], JSON.stringify(setupCode)?.slice(0, 80));
  }));
  assert.doesNotMatch(server.log, /failed|TypeError/);
  assert.equal((await server.send('/api/bind', { method: 'POST', body: '{"host":"127.0.0.1"}', headers: { ...away.headers, 'Content-Type': 'application/json' } })).status, 403);
  // A refused value does not use the code up; an accepted change does.
  assert.equal((await server.settings({ httpsPort: 70000, setupCode: code }, away)).status, 400);
  const first = await server.settings({ httpsPort: 8443, setupCode: code.toLowerCase().replace('-', ' ') }, away);
  assert.equal(first.status, 200);
  assert.equal((await server.settings({ httpsPort: 8444, setupCode: code }, away)).status, 403);
  const next = setupCodes(await printed(server, (log) => setupCodes(log).length === 2)).at(-1);
  assert.notEqual(next, code);
  assert.equal(first.json.setupCode, next);
  const second = await server.settings({ password: 'long password', setupCode: next }, away);
  assert.deepEqual([second.status, second.json.hasPassword, second.json.setupCode], [200, true, undefined]);
  // With a password, the password decides and the code is gone.
  assert.equal((await server.settings({ httpsPort: 8445, setupCode: next }, away)).status, 401);
  assert.equal((await server.settings({ httpsPort: 8445 }, { ...away, user: 'x:long password' })).status, 200);
  const open = await server.settings({ clearPassword: true }, { ...away, user: 'x:long password' });
  await printed(server, (log) => setupCodes(log).length === 3);
  assert.equal(open.json.hasPassword, false);
  assert.equal(open.json.setupCode, setupCodes(server.log).at(-1));
  assert.equal((await server.settings({ httpsPort: 8446 }, away)).status, 403);
});

check('LK-022 requests passed on by a proxy or made inside a container also need the code', async ({ startCases }) => {
  const [server, container, closed] = await startCases([{}, { env: { LOCALKIT_CONTAINER: '1' } }, { env: locked }]);
  for (const headers of [{ 'X-Forwarded-For': '192.168.1.9' }, { Forwarded: 'for=192.168.1.9' }, { 'X-Real-IP': '192.168.1.9' }, { Via: '1.1 proxy' }]) {
    assert.equal((await server.settings({ httpsPort: 8443 }, { headers })).status, 403, JSON.stringify(headers));
  }
  for (const host of [`localhost:${server.port}`, `[::1]:${server.port}`, `127.0.0.1:${server.port}`]) assert.equal((await server.settings({ httpsPort: 8443 }, { headers: { Host: host } })).status, 200, host);
  assert.equal((await container.settings({ httpsPort: 8443 })).status, 403);
  assert.equal((await container.settings({ httpsPort: 8443, setupCode: setupCodes(container.log)[0] })).status, 200);
  assert.match(container.log, /HOST=127\.0\.0\.1.*LOCALKIT_BIND/, 'LK-268: Docker cannot reach this address');
  assert.equal((await closed.send('/')).status, 401);
  assert.deepEqual(setupCodes(closed.log), []);
});

check('LK-268 LK-303 in a container, addresses that Docker cannot reach are refused', async ({ start }) => {
  const server = await start({ env: { HOST: '0.0.0.0', LOCALKIT_CONTAINER: '1' } });
  await printed(server, /setup code/);
  const setupCode = () => setupCodes(server.log).at(-1);
  const only = await server.settings({ host: '127.0.0.1', setupCode: setupCode() });
  assert.equal(only.status, 400);
  assert.match(only.json.error, /LOCALKIT_BIND/);
  const bind = await server.send('/api/bind', { method: 'POST', body: JSON.stringify({ host: 'localhost', setupCode: setupCode() }), headers: { 'Content-Type': 'application/json' } });
  assert.equal(bind.status, 400);
  const port = await server.settings({ httpPort: await freePort(), setupCode: setupCode() });
  assert.equal(port.status, 400);
  assert.match(port.json.error, /LOCALKIT_PORT/);
  const stats = await server.stats();
  assert.deepEqual([stats.host, stats.port, stats.container], ['0.0.0.0', server.port, true]);
});

check('LK-268 compose.yaml and Dockerfile publish HTTPS, keep settings in a volume and do not suggest HOST 127.0.0.1', () => {
  const beside = (name) => readFileSync(join(serverFile, '..', name), 'utf8');
  const compose = beside('compose.yaml');
  const docker = beside('Dockerfile');
  assert.doesNotMatch(compose, /HOST: *127/);
  assert.match(compose, /# +- "\$\{LOCALKIT_BIND:-0\.0\.0\.0\}:\$\{LOCALKIT_HTTPS_PORT:-443\}:443"/);
  assert.match(compose, /^ +volumes:\n +- localkit-data:\/data$/m);
  assert.match(compose, /^volumes:\n +localkit-data:/m);
  assert.match(docker, /LOCALKIT_DATA=\/data/);
  assert.match(docker, /LOCALKIT_CONTAINER=1/);
  assert.match(docker, /chown node:node \/data/);
  assert.match(docker, /^EXPOSE 8318 443$/m);
});

check('LK-274 the custom tools setting follows one yes/no rule in the environment and in .env', async ({ startCases }) => {
  const name = 'LOCALKIT_ALLOW_CUSTOM_TOOLS';
  const cases = [['1', true], ['true', true], ['YES', true], ['0', false], ['false', false], ['no', false], ['', false]].flatMap(([value, on]) => [
    { on, place: `environment ${value}`, env: { [name]: value } },
    { on, place: `.env ${value}`, dir: folder({ '.env': `${name}=${value}\n` }) },
  ]);
  const servers = await startCases(cases);
  for (const [i, { on, place }] of cases.entries()) assert.equal((await policyOf(servers[i])).includes("'unsafe-eval'"), on, place);
});

check('LK-276 password hashes with other strengths and lengths work, unusable ones stop the start with a message', async ({ start, startCases }) => {
  // All but the first were made with Python: hashlib.scrypt(b'correct horse', salt=bytes(range(16)), n=…, r=8, p=…, maxmem=2**30, dklen=…).
  const made = '000102030405060708090a0b0c0d0e0f';
  const good = [
    ['pleaseletmein', publishedHash],
    ['correct horse', `scrypt$1024$8$2$${made}$4418c25d86e8a38ca31c7d0fd4aef9beb2f8c467222edea2a3ea36bf4caa4a5a`],
  ];
  // A check of these takes four and eight times as long, so they get a process each and no wrong password.
  const strong = [
    ['correct horse', `scrypt$65536$8$1$${made}$00476295b514821bb33bd97f5e3cedcc79f4134a659e2c209c44db8b6fe6e883e0a16213710ac8ae2648edf41e4b0108e469408058884794c4816beb231418aa`],
    ['correct horse', `scrypt$131072$8$1$${made}$4c6bc95145350a07e4000e6b475195a0b9c727c25a0517bbc2ac76edc10e426cb4b9dfb54ac5bdf498f6ee20b18e0fb6d8a01e9bc7c37f066d316a5666a92858`],
  ];
  const bad = ['correct horse', publishedHash.replace('$16384$', '$16000$'), publishedHash.slice(0, -1), publishedHash.replaceAll('$', ''), 'scrypt$16384$8$1$$'];
  const [, servers] = await Promise.all([
    Promise.all(strong.map(async ([password, hash]) => {
      const server = await start({ env: { LOCALKIT_PASSWORD_HASH: hash } });
      assert.equal((await server.send('/', { user: 'me:' + password })).status, 200, hash);
    })),
    startCases([...good.map(([, hash]) => hash), ...bad].map((hash) => ({ env: { LOCALKIT_PASSWORD_HASH: hash } })).concat({ dir: folder({ 'localkit-server.json': { passwordHash: 'scrypt$1$2$3' } }) })),
  ]);
  for (const [i, [password, hash]] of good.entries()) {
    assert.equal((await servers[i].send('/', { user: 'me:' + password })).status, 200, hash);
    assert.equal((await servers[i].send('/', { user: 'me:wrong horse' })).status, 401, hash);
  }
  for (const [i, hash] of bad.entries()) {
    const { code, log } = servers[good.length + i];
    assert.equal(code, 1, hash);
    assert.match(log, /LOCALKIT_PASSWORD_HASH/);
    assert.ok(!log.includes(hash), 'the value itself is not written to the log');
  }
  const saved = servers.at(-1);
  assert.equal(saved.code, 1);
  assert.match(saved.log, /passwordHash.*localkit-server\.json/s);
});

check('LK-277 comments and quotes in .env', async ({ startCases }) => {
  const port = await freePort();
  const httpsPort = await freePort();
  const { certFile, keyFile } = await pair();
  const dir = folder({
    '.env': `# LocalKit\nexport PORT=${port} # http\nHOST=127.0.0.1\t# local\nHTTPS_PORT = "${httpsPort}" # https\nHTTPS_ENABLED=1 # on\nTLS_CERT='${certFile}' # certificate\nTLS_KEY=${keyFile}\nLOCALKIT_PASSWORD="long # pass'word" # quoted\n`,
  });
  const [server, plain] = await startCases([{ dir, port: false, env: { HOST: '' } }, { dir: folder({ '.env': 'LOCALKIT_PASSWORD=pass#word\nLOCALKIT_ALLOW_CUSTOM_TOOLS= # not set\n' }) }]);
  assert.equal(server.code, null, server.log);
  server.port = port;
  assert.equal((await server.send('/', { user: "me:long # pass'word" })).status, 200);
  assert.equal((await send({ port: httpsPort, secure: true, path: '/healthz' })).status, 200);
  assert.equal((await plain.send('/', { user: 'me:pass#word' })).status, 200);
  assert.ok(!(await plain.send('/', { user: 'me:pass#word' })).headers['content-security-policy'].includes("'unsafe-eval'"));
});

check('LK-277 a setting that cannot be used stops the start with its name, value and place', async ({ start, startCases }) => {
  const cases = [
    [{ env: { PORT: '8318 http' } }, /PORT .*"8318 http".*environment/],
    [{ env: { PORT: '70000' } }, /PORT .*70000/],
    [{ env: { HTTPS_PORT: '1e3' } }, /HTTPS_PORT .*1e3/],
    [{ env: { HTTPS_ENABLED: 'maybe' } }, /HTTPS_ENABLED .*maybe/],
    [{ dir: folder({ '.env': 'HTTPS_PORT=abc' }) }, /HTTPS_PORT .*abc.*\.env/],
    [{ dir: folder({ 'localkit-server.json': { httpPort: 'abc' } }), port: false }, /httpPort .*abc.*localkit-server\.json/],
    [{ dir: folder({ 'localkit-server.json': '{"host": "127.0.0.1", "passwordHash": "scry' }) }, /localkit-server\.json/],
    [{ dir: folder({ 'localkit-server.json': '[]' }) }, /localkit-server\.json/],
    [{ env: { HOST: '203.0.113.7' } }, /HOST.*203\.0\.113\.7/],
  ];
  const servers = await startCases(cases.map(([options]) => options));
  for (const [i, [, message]] of cases.entries()) {
    assert.equal(servers[i].code, 1, String(message));
    assert.match(servers[i].log, message);
    assert.doesNotMatch(servers[i].log, /\bat .*node:/, 'no stack trace');
  }
  const other = await takenPort();
  const { port } = other;
  const taken = await start({ port });
  await other.close();
  assert.equal(taken.code, 1);
  assert.doesNotMatch(taken.log, /\bat .*node:/, 'no stack trace');
  assert.match(taken.log, new RegExp(`Port ${port} on 127\\.0\\.0\\.1 is already in use`));
});

check('LK-278 only the changed settings are saved, and the saved password survives a start with LOCALKIT_PASSWORD', async ({ startCases }) => {
  const dir = folder();
  const port = await freePort();
  const user = 'me:other password';
  const [first, second, third] = await startCases([
    { dir, changes: [{ password: 'saved password' }] },
    // An open page of version 1.1.0 sends every field of its form.
    { dir, port, env: { LOCALKIT_PASSWORD: 'other password' }, user, changes: [{ host: '127.0.0.1', httpPort: port, httpsPort: 8443, httpsEnabled: false }, { password: 'third password' }] },
    { dir },
  ]);
  assert.deepEqual([first.replies[0].ok, Object.keys(JSON.parse(first.file))], [true, ['passwordHash']]);
  assert.deepEqual(second.replies.map(({ ok }) => ok), [true, false]);
  assert.match(second.replies[1].error, /set by LOCALKIT_PASSWORD/);
  assert.equal((await second.send('/', { user })).status, 200);
  // The address and port of its variables are not in the file.
  assert.deepEqual(JSON.parse(second.file), { ...JSON.parse(first.file), httpsPort: 8443, httpsEnabled: false });
  assert.equal((await third.send('/')).status, 401);
  assert.equal((await third.send('/', { user: 'me:saved password' })).status, 200);
});

check('LK-278 the reply names variables that apply again after a restart', async ({ start, startCases }) => {
  const server = await start({ env: { HTTPS_PORT: '8443' } });
  const httpPort = await freePort();
  const reply = await server.settings({ httpPort, httpsPort: 8444 });
  assert.deepEqual(reply.json.overridden, ['PORT', 'HTTPS_PORT']);
  assert.deepEqual([server.saved().httpPort, server.saved().httpsPort], [httpPort, 8444]);
  const back = await send({ port: httpPort, path: '/api/server', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"httpsPort":8443}' });
  assert.deepEqual(back.json.overridden, [], 'the variable has the same value');
  const { certFile: cert, keyFile: key, certText, keyText } = await pair();
  const cases = [
    [{ TLS_CERT: cert, TLS_KEY: key }, { httpsEnabled: false }, ['TLS_CERT', 'TLS_KEY']],
    [{ TLS_CERT: cert, TLS_KEY: key, HTTPS_ENABLED: '1' }, { httpsEnabled: false }, ['HTTPS_ENABLED']],
    [{ TLS_CERT_PATH: cert, TLS_KEY: key }, { certText, keyText }, ['TLS_CERT_PATH', 'TLS_KEY']],
    [{ TLS_CERT: cert }, { certText, keyText }, ['TLS_CERT']],
    [{ HTTPS_ENABLED: '1' }, { certText, keyText, httpsEnabled: false }, ['HTTPS_ENABLED']],
    [{ HTTPS_ENABLED: '1' }, { certText, keyText }, ['HTTPS_ENABLED']],
    [{ HTTPS_ENABLED: '0' }, { certText, keyText }, []],
  ];
  const servers = await startCases(await Promise.all(cases.map(async ([env, change]) => ({ env: { HTTPS_PORT: String(await freePort()), ...env }, changes: [change] }))));
  for (const [i, [env, body, expected]] of cases.entries()) {
    const { ok, httpsEnabled, overridden } = servers[i].replies[0];
    assert.deepEqual([ok, httpsEnabled, overridden], [true, body.httpsEnabled ?? Boolean(env.TLS_CERT && env.TLS_KEY || env.TLS_CERT_PATH), expected], JSON.stringify([Object.keys(env), Object.keys(body)]));
  }
});

check('LK-278 a certificate uploaded while HTTPS stays off does not turn it on at the next start', async ({ startCases }) => {
  const { certText, keyText } = await pair();
  const upload = { certText, keyText };
  const report = async (server) => {
    const { httpsEnabled, httpsProblem, tlsHasCert } = await server.stats();
    return [httpsEnabled, httpsProblem, tlsHasCert];
  };
  await Promise.all([{}, { HTTPS_ENABLED: '0' }].map(async (firstEnv) => {
    const dir = folder();
    const cases = [
      { env: firstEnv, changes: [upload] },
      {},
      // Switched on without a new upload, it stays on.
      { changes: [{ httpsEnabled: true }, upload] },
      {},
      // HTTPS_ENABLED=0 for one start, with a new certificate, leaves the saved choice alone.
      { env: { HTTPS_ENABLED: '0' }, changes: [upload] },
    ];
    // The servers of all five starts run on, each on its own ports.
    for (const item of cases) Object.assign(item, { dir, env: { HTTPS_PORT: String(await freePort()), ...item.env } });
    const servers = await startCases(cases);
    assert.deepEqual(await Promise.all(servers.map(report)), [false, false, true, true, false].map((on) => [on, null, true]));
    assert.deepEqual(servers.map(({ replies }) => replies.map(({ ok, httpsEnabled }) => [ok, httpsEnabled])), [[[true, false]], [], [[true, true], [true, true]], [], [[true, false]]]);
    assert.equal((await send({ port: cases[1].env.HTTPS_PORT, secure: true })).error, 'ECONNREFUSED');
    assert.doesNotMatch(servers[1].log, /https/i);
    assert.equal((await send({ port: cases[3].env.HTTPS_PORT, secure: true })).status, 200);
    assert.equal(servers[4].saved().httpsEnabled, true);
  }));
});

check('LK-281 HTTPS that is on but could not start is reported with the reason, and can be left off', async ({ start }) => {
  const other = await takenPort();
  const taken = other.port;
  const dir = withUploaded(await pair(), folder({ 'localkit-server.json': { httpsEnabled: true, httpsPort: taken, tlsUploaded: true } }));
  const server = await start({ dir });
  await printed(server, /HTTPS could not start/);
  let stats = await server.stats();
  assert.equal(stats.httpsEnabled, false);
  assert.match(stats.httpsProblem, /already in use/);
  // Another setting does not decide about HTTPS.
  assert.match((await server.settings({ password: 'long password' })).json.httpsProblem, /already in use/);
  assert.equal(server.saved().httpsEnabled, true);
  const user = 'me:long password';
  const refused = await server.settings({ httpsEnabled: true }, { user });
  assert.deepEqual([refused.status, server.saved().httpsPort], [400, taken]);
  assert.match(refused.json.error, /already in use/);
  const elsewhere = await server.settings({ httpsPort: await freePort() }, { user });
  assert.deepEqual([elsewhere.status, elsewhere.json.httpsProblem], [200, 'Apply the settings again to start it.']);
  assert.equal((await server.settings({ httpsPort: taken }, { user })).status, 200);
  const off = await server.settings({ httpsEnabled: false }, { user });
  assert.deepEqual([off.status, off.json.httpsProblem, server.saved().httpsEnabled], [200, null, false]);
  await server.stop();
  const again = await start({ dir });
  assert.equal((await again.send('/api/stats', { user })).json.httpsProblem, null);
  assert.doesNotMatch(again.log, /HTTPS could not start/);
  const httpsPort = await freePort();
  assert.equal((await again.settings({ httpsEnabled: true, httpsPort }, { user })).status, 200);
  assert.equal((await send({ port: httpsPort, secure: true, path: '/healthz' })).status, 200);
  await other.close();
});

check('settings saved by version 1.1.0 still apply', async ({ startCases }) => {
  const port = await freePort();
  const httpsPort = await freePort();
  const dir = withUploaded(await pair(), folder({ 'localkit-server.json': { host: '127.0.0.1', httpPort: port, httpsPort, httpsEnabled: true, tlsUploaded: true, passwordHash: publishedHash } }));
  const [, legacy] = await startCases([{ dir, port: false, env: { HOST: '' } }, { dir: folder({ 'localkit-bind.json': { host: '127.0.0.1' } }), env: { HOST: '' } }]);
  assert.equal((await send({ port, user: 'me:pleaseletmein' })).status, 200);
  assert.equal((await send({ port: httpsPort, secure: true, user: 'me:pleaseletmein' })).status, 200);
  assert.equal((await legacy.stats()).host, '127.0.0.1');
});

check('LK-279 the user name may be empty', async ({ start }) => {
  const server = await start({ env: locked });
  for (const user of [':long password', 'me:long password']) assert.equal((await server.send('/', { user })).status, 200, user);
  for (const user of [':', 'long password', 'me:Long password', '', ':long password ']) assert.equal((await server.send('/', { user })).status, 401, user);
});

check('LK-280 a password that was right is not checked again, and wrong ones do not delay others', async ({ start }) => {
  const server = await start({ env: { LOCALKIT_PASSWORD: 'long password' } });
  const user = 'me:long password';
  assert.equal((await server.send('/assets/app.js', { user })).status, 200);
  // The order of the replies does not depend on how busy the computer is, as their times would.
  const order = [];
  const ask = async (kind, path, user) => {
    const { status } = await server.send(path, { user });
    order.push(kind);
    return status;
  };
  const wrong = Array.from({ length: 10 }, (_, i) => ask('wrong', '/', 'me:wrong password ' + i));
  const others = ['/healthz', ...Array(5).fill('/assets/app.js')].map((path) => ask('other', path, user));
  assert.deepEqual([...new Set(await Promise.all(others)), ...new Set(await Promise.all(wrong))], [200, 401]);
  const before = order.slice(0, order.lastIndexOf('other')).filter((kind) => kind === 'wrong').length;
  assert.ok(before <= 4, `${before} of 10 wrong passwords were checked before the last request that needs no check was answered`);
});

check('LK-280 a new password ends the access with the old one at once', async ({ start }) => {
  const server = await start();
  await server.settings({ password: 'first password' });
  const requests = Array.from({ length: 6 }, () => server.send('/', { user: 'me:first password' }));
  assert.ok((await Promise.all(requests)).every((reply) => reply.status === 200));
  const change = await server.settings({ password: 'second password' }, { user: 'me:first password' });
  assert.equal(change.status, 200);
  assert.equal((await server.send('/', { user: 'me:first password' })).status, 401);
  assert.equal((await server.settings({ clearPassword: true }, { user: 'me:first password' })).status, 401);
  assert.equal((await server.send('/', { user: 'me:second password' })).status, 200);
});

check('LK-281 a certificate that cannot be saved gets an error and changes nothing', { skip: process.getuid?.() === 0 && 'root can write everywhere' }, async ({ start }) => {
  const dir = folder();
  const { certText, keyText } = await pair();
  await whileClosed(dir, async () => {
    const server = await start({ dir });
    const reply = await server.settings({ httpsEnabled: true, httpsPort: await freePort(), certText, keyText });
    assert.equal(reply.status, 500);
    assert.match(reply.json.error, /certificate.*could not be saved/i);
    const stats = await server.stats();
    assert.deepEqual([stats.httpsEnabled, stats.httpsPort, stats.tlsHasCert], [false, 443, false]);
  });
});

check('LK-281 the reply states what the server really does', async ({ start }) => {
  const server = await start();
  const [first, second] = [await pair(), await otherPair()];
  const httpsPort = await freePort();
  const on = await server.settings({ httpsEnabled: true, httpsPort, certText: first.certText, keyText: first.keyText });
  assert.deepEqual([on.status, on.json.httpsEnabled, on.json.httpsPort, on.json.saved], [200, true, httpsPort, true]);
  assert.equal((await send({ port: httpsPort, secure: true })).status, 200);
  // A port that is taken: the old listeners, the old certificate and the saved settings stay.
  const other = await takenPort();
  const taken = other.port;
  const saved = readFileSync(join(server.dir, 'localkit-server.json'), 'utf8');
  for (const change of [{ httpsPort: taken }, { httpPort: taken }, { httpPort: await freePort(), httpsPort: taken }]) {
    const reply = await server.settings({ ...change, certText: second.certText, keyText: second.keyText });
    assert.equal(reply.status, 400);
    assert.match(reply.json.error, /already in use/);
    assert.equal((await server.send('/healthz')).status, 200);
    assert.equal((await send({ port: httpsPort, secure: true })).status, 200);
    assert.equal(readFileSync(join(server.dir, 'localkit-tls/cert.pem'), 'utf8'), first.certText);
    assert.equal(readFileSync(join(server.dir, 'localkit-tls/key.pem'), 'utf8'), first.keyText);
    assert.equal(readFileSync(join(server.dir, 'localkit-server.json'), 'utf8'), saved);
  }
  await other.close();
  // Both ports can change places in one request, also when it arrives over HTTPS.
  const swap = await send({ port: httpsPort, secure: true, path: '/api/server', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ httpPort: httpsPort, httpsPort: server.port }) });
  assert.deepEqual([swap.status, swap.json.httpPort, swap.json.httpsPort], [200, httpsPort, server.port]);
  assert.equal((await send({ port: httpsPort })).status, 200);
  assert.equal((await send({ port: server.port, secure: true })).status, 200);
  assert.deepEqual(readdirSync(server.dir).sort(), ['dist', 'localkit-server.json', 'localkit-tls', 'server.mjs']);
});

check('LK-282 unchanged files are confirmed with 304 instead of being sent again', async ({ start }) => {
  const server = await start();
  const first = await server.send('/engine.wasm');
  const { etag, 'last-modified': modified } = first.headers;
  assert.ok(etag && modified);
  for (const headers of [{ 'If-None-Match': etag }, { 'If-None-Match': `"other", W/${etag.replace('W/', '')}` }, { 'If-None-Match': '*' }, { 'If-Modified-Since': modified }]) {
    const reply = await server.send('/engine.wasm', { headers });
    assert.deepEqual([reply.status, reply.text, reply.headers.etag], [304, '', etag], JSON.stringify(headers));
  }
  for (const headers of [{ 'If-None-Match': '"other"' }, { 'If-None-Match': '"other"', 'If-Modified-Since': modified }, { 'If-Modified-Since': 'Thu, 01 Jan 2015 00:00:00 GMT' }, { 'If-Modified-Since': 'nonsense' }]) {
    assert.equal((await server.send('/engine.wasm', { headers })).status, 200, JSON.stringify(headers));
  }
  assert.match((await server.send('/lan-request.js', { headers: { 'If-None-Match': '*' } })).headers['content-security-policy'], /connect-src http: https:/);
  writeFileSync(join(server.dir, 'dist/engine.wasm'), Buffer.alloc(1024, 8));
  assert.equal((await server.send('/engine.wasm', { headers: { 'If-None-Match': etag } })).status, 200);
  assert.equal((await server.send('/assets/app.js')).headers['cache-control'], 'public, max-age=31536000, immutable');
});

check('LK-283 ports outside 1 to 65535 and values that are not numbers are refused', async ({ start }) => {
  const server = await start();
  for (const value of [70000, 0, -1, 80.5, '8400', null, true, '']) {
    for (const key of ['httpPort', 'httpsPort']) {
      const reply = await server.settings({ [key]: value });
      assert.equal(reply.status, 400, `${key} ${JSON.stringify(value)}`);
      assert.match(reply.json.error, /port must be a whole number from 1 to 65535/);
    }
  }
  assert.ok(!existsSync(join(server.dir, 'localkit-server.json')));
  const httpPort = await freePort();
  const reply = await server.settings({ httpPort });
  assert.deepEqual([reply.status, reply.json.httpPort], [200, httpPort]);
  assert.equal((await send({ port: httpPort })).status, 200);
  assert.equal((await server.send('/')).error, 'ECONNREFUSED');
});

check('LK-306 a specific address in HOST stays when another setting changes', async ({ start }) => {
  const server = await start({ env: { HOST: '127.0.0.2' } });
  const settings = (body) => server.settings(body, { host: '127.0.0.2' });
  assert.equal((await settings({ httpsPort: 8443 })).status, 200);
  assert.equal((await settings({ host: '127.0.0.2', httpsPort: 8444 })).status, 200);
  assert.equal((await settings({ host: '127.0.0.3' })).status, 400);
  const reply = await settings({ password: 'long password' });
  assert.deepEqual([reply.status, reply.json.host], [200, '127.0.0.2']);
  assert.equal((await server.send('/healthz')).error, 'ECONNREFUSED');
});

const hasIPv6 = await new Promise((done) => {
  const probe = createServer();
  probe.on('error', () => done(false)).listen(0, '::1', () => probe.close(() => done(true)));
});
check('LK-306 IPv6 addresses in HOST are reported in their short form', { skip: !hasIPv6 && 'no IPv6 here' }, async ({ startCases }) => {
  const names = [['::1', '::1'], ['[::1]', '::1'], ['0:0:0:0:0:0:0:1', '::1'], ['::', '::'], ['0:0:0:0:0:0:0:0', '::']];
  const servers = await startCases(names.map(([HOST]) => ({ env: { HOST } })));
  for (const [i, [HOST, host]] of names.entries()) {
    const { json } = await servers[i].send('/api/stats', { host: '::1' });
    assert.deepEqual([json.host, json.hosts], [host, ['127.0.0.1', '0.0.0.0', host]], HOST);
  }
});

check('a change of the address reaches the client, and the server can go back', async ({ start }) => {
  const server = await start();
  const wide = await server.send('/api/bind', { method: 'POST', body: '{"host":"0.0.0.0"}', headers: { 'Content-Type': 'application/json' } });
  assert.deepEqual([wide.status, wide.json.host, wide.json.port], [200, '0.0.0.0', server.port]);
  assert.equal((await server.send('/', { host: '127.0.0.2' })).status, 200);
  const narrow = await server.settings({ host: 'localhost' }, { host: '127.0.0.2' });
  assert.deepEqual([narrow.status, narrow.json.host], [200, '127.0.0.1']);
  assert.equal((await server.send('/', { host: '127.0.0.2' })).error, 'ECONNREFUSED');
  assert.equal((await server.send('/')).status, 200);
});

check('LK-704 only files that exist are counted, each under one name', async ({ start }) => {
  const server = await start();
  // Fewer than ten names are listed, so a remembered address of a missing file would be among them.
  await Promise.all(['/missing', '/' + 'x'.repeat(8000), '/assets/', '/assets/missing.js'].map(async (path) => assert.equal((await server.send(path)).status, 404)));
  for (const path of ['/', '/assets/app.js', '/assets//app.js', '/assets///app.js']) assert.equal((await server.send(path)).status, 200);
  const { topPaths } = await server.stats();
  assert.deepEqual(topPaths, [['/assets/app.js', 3], ['/', 1]]);
});

check('LK-705 cancelled downloads close their file', { skip: !existsSync('/proc/self/fd') && 'needs /proc' }, async ({ start }) => {
  const dir = folder();
  // Larger than what the connection takes at once, so that a cancelled download is unfinished.
  truncateSync(join(dir, 'dist/engine.wasm'), 64 * 1024 * 1024);
  const server = await start({ dir });
  const open = () => readdirSync(`/proc/${server.child.pid}/fd`).filter((fd) => {
    try {
      return readlinkSync(`/proc/${server.child.pid}/fd/${fd}`).endsWith('engine.wasm');
    } catch {}
  }).length;
  await Promise.all(Array.from({ length: 5 }, () => new Promise((done) => {
    const request = httpRequest({ host: '127.0.0.1', port: server.port, path: '/engine.wasm', agent: false }, (response) => {
      response.once('data', () => { request.destroy(); done(); });
      response.on('error', () => {});
    });
    request.on('error', () => {});
    request.end();
  })));
  for (let i = 0; i < 3000 && open(); i++) await wait(20);
  assert.equal(open(), 0);
  assert.equal((await server.send('/engine.wasm', { method: 'HEAD' })).status, 200);
});

check('LK-706 the reason for refusing a certificate or key is named', async ({ start, startCases }) => {
  const server = await start();
  const [{ name, certFile, keyFile, certText, keyText }, other, curve, modern] = await Promise.all([pair(), otherPair(), curvePair(), modernPair()]);
  await Promise.all([
    openssl('pkey', '-in', keyFile, '-aes256', '-passout', 'pass:abcd', '-out', `${name}.pkcs8.pem`),
    openssl('rsa', '-in', keyFile, '-aes256', '-passout', 'pass:abcd', '-traditional', '-out', `${name}.old.pem`),
    openssl('x509', '-in', certFile, '-outform', 'der', '-out', `${name}.cer`),
    openssl('pkey', '-in', keyFile, '-outform', 'der', '-out', `${name}.der`),
  ]);
  const read = (file) => readFileSync(join(work, file), 'utf8');
  const cases = [
    [certText, read(`${name}.pkcs8.pem`), /passphrase/],
    [certText, read(`${name}.old.pem`), /passphrase/],
    [read(`${name}.cer`), keyText, /certificate.*not a PEM/i],
    [certText, read(`${name}.der`), /key.*not a PEM/i],
    [keyText, certText, /certificate.*not a PEM/i],
    [certText, other.keyText, /do not belong together/],
    [certText.replace(/\n[^\n]{30}/, '\n'), keyText, /cannot be read/],
    [certText, '', /both/],
    ['', keyText, /both/],
    [certText, undefined, /both/],
  ];
  for (const [cert, key, message] of cases) {
    const reply = await server.settings({ certText: cert, keyText: key, httpsEnabled: true });
    assert.equal(reply.status, 400, String(message));
    assert.match(reply.json.error, message);
  }
  // Types that do not fit together. Without a check of its own, the server would offer HTTPS that no browser can open.
  for (const [cert, key] of [[certText, curve.keyText], [curve.certText, keyText], [curve.certText + certText, keyText], [other.certText + certText, keyText], [modern.certText, curve.keyText]]) {
    const reply = await server.settings({ certText: cert, keyText: key, httpsEnabled: true });
    assert.equal(reply.status, 400);
    assert.match(reply.json.error, /do not belong together/);
    assert.equal(/must come first/.test(reply.json.error), cert.includes(certText) && cert !== certText);
  }
  assert.ok(!existsSync(join(server.dir, 'localkit-tls')));
  const httpsPort = await freePort();
  const crlf = (text) => text.replaceAll('\n', '\r\n');
  for (const [cert, key] of [[certText + curve.certText, keyText], [curve.certText, curve.keyText], [keyText + certText, keyText + certText], [crlf(certText), crlf(keyText)]]) {
    const reply = await server.settings({ certText: cert, keyText: key, httpsEnabled: true, httpsPort });
    assert.equal(reply.status, 200, reply.json.error);
    assert.equal((await send({ port: httpsPort, secure: true, path: '/healthz' })).status, 200);
  }
  const [mixed, started] = await startCases([curve.keyFile, join(work, `${name}.pkcs8.pem`)].map((TLS_KEY) => ({ env: { TLS_CERT: certFile, TLS_KEY } })));
  assert.match(mixed.log, /HTTPS could not start.*do not belong together/);
  assert.match((await mixed.stats()).httpsProblem, /do not belong together/);
  assert.match(started.log, /HTTPS could not start.*passphrase/);
  assert.equal((await started.send('/healthz')).json.httpsEnabled, false);
});

check('a new settings file can be read only by the account that runs the server', { skip: process.platform === 'win32' && 'needs file permissions' }, async ({ start }) => {
  const server = await start();
  assert.equal((await server.settings({ password: 'long password' })).status, 200);
  assert.equal(statSync(join(server.dir, 'localkit-server.json')).mode & 0o777, 0o600);
  assert.ok(server.saved().passwordHash);
});

check('the server goes on when the program that reads its output has ended', {}, async ({ start }) => {
  const server = await start();
  server.child.stdout.destroy();
  server.child.stderr.destroy();
  for (let round = 0; round < 3; round++) {
    assert.equal((await server.settings({ password: 'long password' })).status, 200);
    assert.equal((await server.settings({ clearPassword: true }, { user: 'me:long password' })).status, 200);
    await new Promise((done) => setTimeout(done, 50));
  }
  assert.equal((await server.send('/healthz')).status, 200);
  assert.equal(server.code, null);
});

suite('server.mjs', { concurrency: true }, () => {
  for (const [name, options, run] of queue) {
    test(name, options, async (t) => {
      const mine = [];
      t.after(() => Promise.all(mine.map((server) => server.stop())));
      await run({ start: (options) => start(mine, options), startCases: (cases) => startCases(mine, cases) });
    });
  }
});
