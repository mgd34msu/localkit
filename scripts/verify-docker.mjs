// Builds the Docker image, starts it with compose.yaml, and checks that it works and keeps its settings.
//
//   node scripts/verify-docker.mjs          the full image
//   node scripts/verify-docker.mjs slim     the image without the large engines
//
// It uses names of its own, port 18418 of this machine and a volume of its own, and removes them at the end,
// also when it is stopped with Ctrl+C. What a run with the same image that was ended by force has left (container,
// volume, image and temporary folder) is removed at the start.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { constants, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const profile = process.argv[2] || 'full';
if (!['full', 'slim'].includes(profile)) {
  console.error('Usage: node scripts/verify-docker.mjs [full|slim]');
  process.exit(2);
}
const root = fileURLToPath(new URL('../', import.meta.url));
// The name of the folder tells which image it belongs to, because a run with the other one may be at work.
const folderName = `localkit-docker-${profile}-`;
for (const old of readdirSync(tmpdir()).filter((entry) => entry.startsWith(folderName)))
  try {
    if (lstatSync(join(tmpdir(), old)).uid === userInfo().uid) rmSync(join(tmpdir(), old), { recursive: true, force: true });
  } catch (error) {
    console.log('Not removed: ' + error.message);
  }
const folder = mkdtempSync(join(tmpdir(), folderName));
const port = '18418';
const origin = 'http://127.0.0.1:' + port;
const name = 'localkit-verify-' + profile;
const password = 'a password for this test';
const credentials = 'Basic ' + Buffer.from(':' + password).toString('base64');

const stop = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.on(signal, () => {
    if (stop.signal.aborted) return;
    process.exitCode = 128 + constants.signals[signal];
    stop.abort(new Error('Stopped.'));
    console.log('Stopping. The container, volume, image and folder of this test are being removed.');
  });
// After its terminal was closed, nothing can be written any more, but the rest still has to be removed.
for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});

// Every program gets a process group of its own, so that Ctrl+C in the terminal does not end those that clean up.
async function run(command, args, { show, signal = stop.signal } = {}) {
  signal?.throwIfAborted();
  const child = spawn(command, args, {
    cwd: root,
    env: { ...process.env, LOCALKIT_BIND: '127.0.0.1', LOCALKIT_PORT: port },
    stdio: ['ignore', show ? 'inherit' : 'pipe', show ? 'inherit' : 'pipe'],
    detached: true,
  });
  let stdout = '', stderr = '', problem;
  child.stdout?.setEncoding('utf8').on('data', (part) => (stdout += part));
  child.stderr?.setEncoding('utf8').on('data', (part) => (stderr += part));
  child.on('error', (error) => (problem = error.message));
  const end = () => {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* It has just ended by itself. */ }
  };
  signal?.addEventListener('abort', end);
  const [status, killed] = await new Promise((resolve) => child.on('close', (...how) => resolve(how)));
  signal?.removeEventListener('abort', end);
  signal?.throwIfAborted();
  if (problem || status !== 0) throw new Error(`${command} ${args.join(' ')} failed: ${problem || stderr || (killed ? 'ended by ' + killed : 'exit code ' + status)}`);
  return stdout;
}
const override = join(folder, 'compose.verify.json');
writeFileSync(override, JSON.stringify({ services: { localkit: { image: name, restart: 'no' } } }));
const compose = (args, options) => run('docker', ['compose', '-p', name, '-f', 'compose.yaml', '-f', override, ...args], options);
const removeAll = (options) => compose(['down', '--volumes', '--remove-orphans'], options);
const removeImage = (options) => run('docker', ['image', 'rm', name], options);
const start = () => compose(['up', '-d', '--wait', '--wait-timeout', '120']);
// Every request gets a connection of its own, because the container behind the port is replaced on the way.
const ask = (path, { headers = {}, method = 'GET', body } = {}) =>
  new Promise((resolve, reject) => {
    const call = request(origin + path, { method, headers, agent: false, timeout: 20000, signal: stop.signal }, (response) => {
      let text = '';
      response.setEncoding('utf8').on('data', (part) => (text += part)).on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode, text }));
    });
    call.on('timeout', () => call.destroy(new Error('no answer after 20 seconds'))).on('error', reject).end(body);
  });
async function change(settings, headers = {}) {
  const { status, text } = await ask('/api/server', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(settings),
  });
  return { status, ...JSON.parse(text) };
}

const steps = {
  async 'serves the page and its files'() {
    const health = JSON.parse((await ask('/healthz')).text);
    assert.equal(health.ok, true);
    assert.equal(health.profile, profile);
    const page = (await ask('/')).text;
    const script = page.match(/src="(\/assets\/[^"]+\.js)"/)[1];
    assert.equal((await ask(script)).status, 200);
    assert.equal((await ask('/busytex/LICENSE.txt')).status, profile === 'full' ? 200 : 404);
  },
  async 'runs as an ordinary user and cannot change the program'() {
    assert.notEqual((await compose(['exec', '-T', 'localkit', 'id', '-u'])).trim(), '0');
    await assert.rejects(compose(['exec', '-T', 'localkit', 'touch', '/app/server.mjs']), /Read-only/);
  },
  async 'asks for the setup code before settings are changed'() {
    const refused = await change({ password });
    assert.equal(refused.status, 403);
    assert.equal(refused.needsSetupCode, true);
    const setupCode = (await compose(['logs', '--no-log-prefix'])).match(/setup code in Settings: (\S+)/)[1];
    const accepted = await change({ password, setupCode });
    assert.equal(accepted.ok, true, accepted.error);
    assert.equal(accepted.saved, true);
  },
  async 'turns on HTTPS with an uploaded certificate'() {
    const [key, certificate] = ['key.pem', 'certificate.pem'].map((file) => join(folder, file));
    await run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', key, '-out', certificate]);
    const settings = { httpsEnabled: true, certText: readFileSync(certificate, 'utf8'), keyText: readFileSync(key, 'utf8') };
    const accepted = await change(settings, { Authorization: credentials });
    assert.equal(accepted.httpsEnabled, true, accepted.error);
    assert.equal(accepted.saved, true);
  },
  async 'keeps password, HTTPS and certificate in a new container'() {
    const headers = { Authorization: credentials };
    await compose(['down']);
    await start();
    assert.equal((await ask('/')).status, 401);
    assert.equal((await ask('/', { headers })).status, 200);
    const state = JSON.parse((await ask('/api/stats', { headers })).text);
    assert.equal(state.httpsEnabled, true, state.httpsProblem);
    assert.equal(state.passwordSource, 'settings');
  },
};

let failed = 0;
try {
  // An old volume holds the password of the run before, and this one would fail with it.
  await removeAll();
  // Usually there is no old image.
  await removeImage().catch(() => {});
  await compose(['build', '--build-arg', 'LOCALKIT_PROFILE=' + profile], { show: true });
  await start();
  for (const [step, check] of Object.entries(steps)) {
    try {
      await check();
      console.log('ok   ' + step);
    } catch (error) {
      stop.signal.throwIfAborted();
      failed++;
      console.log(`FAIL ${step}\n     ${error.message}`);
    }
  }
  if (failed) console.log(await compose(['logs', '--no-log-prefix']));
} catch (error) {
  failed++;
  if (!stop.signal.aborted) console.log('FAIL ' + error.message);
} finally {
  for (const clean of [removeAll, removeImage])
    await clean({ signal: null }).catch((error) => console.log('Not removed: ' + error.message.trim()));
  rmSync(folder, { recursive: true, force: true });
}
process.exit(process.exitCode || (failed ? 1 : 0));
