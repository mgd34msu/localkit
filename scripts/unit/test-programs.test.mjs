// The programs that test LocalKit: what the log of a page leaves out, how the unit tests measure time, and samples that
// are the same in every run, results that depend on the clock, and which checks cannot work in Firefox and WebKit.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { tools } from '../../src/tools/devkit.js';
import { openSession } from '../verification/browser.mjs';
import { checkResult, exact } from '../verification/check-result.mjs';
import { carelessCatches, readModule } from '../verification/load-catches.mjs';
import { cannotWork, needsChromium, whyNot } from '../verification/other-browsers.mjs';
import { assertEven } from './processor-time.mjs';

test('a request that the page canceled is no fault, whatever the browser calls it, and every other failed request is', async () => {
  const page = new EventEmitter();
  const context = { setDefaultTimeout() {}, newPage: async () => page };
  const browser = Object.assign(new EventEmitter(), { newContext: async () => context });
  const { log } = await openSession(browser, 'http://127.0.0.1:1');
  const failed = (reason) => page.emit('requestfailed', { url: () => 'http://127.0.0.1:1/words.json', resourceType: () => 'fetch', failure: () => reason && { errorText: reason } });
  // Chromium, Firefox, and WebKit on macOS and Linux
  for (const reason of ['net::ERR_ABORTED', 'NS_BINDING_ABORTED', 'cancelled', 'Load request cancelled']) failed(reason);
  assert.deepEqual(log, []);
  const faults = ['net::ERR_CONNECTION_REFUSED', 'net::ERR_CONNECTION_ABORTED', 'net::ERR_EMPTY_RESPONSE', 'net::ERR_FAILED', 'csp', 'NS_ERROR_CONNECTION_REFUSED', 'NS_ERROR_NET_RESET', 'Could not connect to the server.', 'The network connection was lost.', undefined];
  faults.forEach(failed);
  assert.deepEqual(log, faults.map((reason) => `requestfailed: http://127.0.0.1:1/words.json ${reason}`));
});

test('a script that Chromium gives up is a fault, unless the news of another page follow at once', async () => {
  const main = {}, inner = {}, page = Object.assign(new EventEmitter(), { mainFrame: () => main });
  const browser = Object.assign(new EventEmitter(), { newContext: async () => ({ setDefaultTimeout() {}, newPage: async () => page }) });
  const { log } = await openSession(browser, 'http://127.0.0.1:1');
  const failed = (name, frame) => page.emit('requestfailed', { url: () => 'http://127.0.0.1:1/' + name, resourceType: () => 'script', frame: () => frame, failure: () => ({ errorText: 'net::ERR_ABORTED' }) });
  const line = (name) => `requestfailed: http://127.0.0.1:1/${name} net::ERR_ABORTED`;
  failed('worker.js', main);
  assert.deepEqual(log, [line('worker.js')]);
  await new Promise((done) => setTimeout(done, 200));
  failed('late.js', main);
  failed('frame.js', inner);
  page.emit('framenavigated', inner);
  assert.deepEqual(log, [line('worker.js'), line('late.js')]);
  page.emit('framenavigated', main);
  assert.deepEqual(log, [line('worker.js')]);
  // A check may empty the log in between.
  failed('late.js', main);
  log.splice(0, 2, 'another');
  page.emit('framenavigated', main);
  assert.deepEqual(log, ['another']);
});

test('what WebKit writes about a file in memory that the page took back, or about a file of the app when the page is left, is no fault, and other refused addresses are', async () => {
  const page = new EventEmitter(), browser = Object.assign(new EventEmitter(), { newContext: async () => ({ setDefaultTimeout() {}, newPage: async () => page }) });
  const { log } = await openSession(browser, 'http://127.0.0.1:1');
  const say = (text) => { page.emit('pageerror', new Error(text)); page.emit('console', { type: () => 'error', text: () => text }); };
  say('ttp://127.0.0.1:1/31fec35d-5786-48c5-8cfa-6ed97b5daf61 due to access control checks.');
  say('/127.0.0.1:1/build-profile.json due to access control checks.');
  say('ResizeObserver loop completed with undelivered notifications.');
  assert.deepEqual(log, []);
  const refused = 'Fetch API cannot load http://127.0.0.1:2/words.json due to access control checks.';
  say(refused);
  assert.deepEqual(log, ['pageerror: ' + refused, 'console.error: ' + refused]);
});

test('the check of ETA Calculator takes the right answer on every day of the month, also at midnight', async (t) => {
  const { check } = exact['eta-calculator'], input = { distance: 120, distanceUnit: 'km', speed: 80, speedKind: 'Speed (km/h or mph)' };
  t.mock.timers.enable({ apis: ['Date'] });
  for (const start of [[2027, 0, 5, 12], [2027, 8, 9, 23, 30], [2027, 0, 15, 12], [2026, 11, 31, 22, 45]]) {
    const since = new Date(...start).getTime();
    t.mock.timers.setTime(since);
    const result = await tools['eta-calculator'].run(input);
    check(result, { since });
    assert.throws(() => check({ ...result, text: result.text.replace(/\d+(?= \w+, )/, (day) => String(Number(day) + 1).padStart(2, '0')) }, { since }), 'Another day');
  }
});

test('the check of TOTP Generator takes the code of any half minute between the start of the run and now, and no other', async (t) => {
  // RFC 6238, appendix B: the last six digits for the key 12345678901234567890 at this many seconds
  const [at, code] = [1111111109, '081804'], begin = Math.floor(at / 30) * 30, shown = { pictures: [], files: [], stats: {}, table: [], text: code, content: code };
  const refused = (since, now) => {
    t.mock.timers.setTime((begin + now) * 1000);
    return checkResult('totp-generator', shown, { values: {}, since: (begin + since) * 1000 }).then(() => false, () => true);
  };
  t.mock.timers.enable({ apis: ['Date'] });
  for (const [since, now] of [[1, 3], [-1, 1], [-1, 31], [-5, 32], [-20, 45], [-59, 59], [29, 200]]) assert.equal(await refused(since, now), false, `${since} to ${now}`);
  for (const [since, now] of [[-40, -1], [30, 31], [31, 95]]) assert.equal(await refused(since, now), true, `${since} to ${now}`);
});

const textsIn = async (folder) => {
  const at = new URL(folder, import.meta.url), names = (await readdir(at)).filter((name) => name.endsWith('.mjs'));
  return Promise.all(names.map(async (name) => ({ name, text: await readFile(new URL(name, at), 'utf8') })));
};

test('unit tests measure processor time only with processorTime(), which knows how fast the computer is', async () => {
  const direct = 'process.' + 'cpuUsage';
  const texts = await textsIn('./');
  assert.deepEqual(texts.filter(({ name, text }) => name.endsWith('.test.mjs') && text.includes(direct)).map(({ name }) => name), []);
});

test('unit tests that compare two measured times do it with assertEven() or leastTimes(), which measure again before they fail', async () => {
  // Such as `long < Math.max(short, 20) * 24`, where both were measured once
  const compared = /assert\.ok\([^;\n]*\b(?:short|small|usual)\b[^;\n]*\*|assert\.ok\([^;\n]*\*[^;\n]*\b(?:short|small|usual)\b|assert\.ok\(time\([^;\n]*[<>][^;\n]*time\(/;
  const places = [];
  for (const { name, text } of await textsIn('./')) if (name.endsWith('.test.mjs') && /processorTime\(/.test(text)) text.split('\n').forEach((line, i) => { if (compared.test(line)) places.push(`${name}:${i + 1}`); });
  assert.deepEqual(places, []);
  const steps = (count) => { let sum = 0; for (let i = 0; i < count; i++) sum += Math.sqrt(i % 7 + sum % 3); return sum; };
  await assertEven((count) => count, (count) => steps(count * 100), 20000);
  await assert.rejects(assertEven((count) => count, (count) => steps(count * count / 2), 1500, 'square', { doublings: 0 }), /^Error: square: \d+ ms, and \d+ ms for an eighth$/);
});

test('random pictures are the same in every run: -seed stands in front of plasma:, behind it has no effect on it', async () => {
  const random = 'plasma' + ':', places = [];
  for (const { name, text } of [...await textsIn('./'), ...await textsIn('../verification/'), ...await textsIn('../verification/checks/')])
    text.split('\n').forEach((line, i) => { if (line.includes(random) && !line.slice(0, line.indexOf(random)).includes('seed')) places.push(`${name}:${i + 1}`); });
  assert.deepEqual(places, []);
});

test('checks do not take "Opening two.png…" for the answer about that file', async () => {
  const early = [];
  for (const { name, text } of await textsIn('../verification/checks/'))
    text.split('\n').forEach((line, i) => {
      // A pattern that a check waits for in the status line, and the file that it names
      const [, pattern] = /\bsays\((?:\w+, )?\/((?:[^/\\]|\\.)+)\//.exec(line) || [], file = pattern && /([\w-]+)\\\.(\w{3,4})\b/.exec(pattern);
      if (file && !pattern.includes('Opening') && new RegExp(pattern).test(`Opening ${file[1]}.${file[2]}…`)) early.push(`${name}:${i + 1} ${pattern}`);
    });
  assert.deepEqual(early, []);
});

test('checks do not take the placeholder "Loading…" for the tool', async () => {
  const early = [], first = /waitFor\w*\((?:widget \+ '|'#tool-widget) > \*'/;
  for (const { name, text } of await textsIn('../verification/checks/')) text.split('\n').forEach((line, i) => { if (first.test(line)) early.push(`${name}:${i + 1}`); });
  assert.deepEqual(early, []);
});

test('a catch around a function that arrives with a deferred import is found, whatever the form of the import', () => {
  const part = readModule('/src/part.js', "export async function read(file) { return (await import('some-package')).read(file); }\nexport const plain = () => 1;");
  const careless = (code) => carelessCatches([part, readModule('/src/tools/user.js', code)]).length;
  const hides = (before, call = 'read(file)') => careless(`${before}\nasync function run(file) { try { return await ${call}; } catch { return 'damaged'; } }`);
  assert.equal(hides("import { read } from '../part.js';"), 1);
  assert.equal(hides("import * as part from '../part.js';", 'part.read(file)'), 1);
  assert.equal(hides("const { read } = await import('../part.js');"), 1);
  assert.equal(hides("const { read: own } = await import('../part.js');", 'own(file)'), 1);
  assert.equal(hides("let read; ({ read } = await import('../part.js'));"), 1);
  assert.equal(hides("const part = await import('../part.js');", 'part.read(file)'), 1);
  assert.equal(hides("const { read } = old ? await import('../part.js') : {};"), 1);
  assert.equal(hides("const [{ other }, { read }] = await Promise.all([import('./other.js'), import('../part.js')]);"), 1);
  assert.equal(careless("async function run(file) { const { read } = await import('../part.js'); return read(file).catch(() => 'damaged'); }"), 1);
  // Two functions may give the same name to different things.
  assert.equal(careless("async function run(file) { const { read } = await import('../part.js'); return read(file).catch(() => 'damaged'); }\nasync function other() { const { read } = await import('./other.js'); return read(); }"), 1);
  for (const before of ["const { plain } = await import('../part.js');", "import { plain } from '../part.js';"]) assert.equal(hides(before, 'plain(file)'), 0);
  assert.equal(careless("async function run(file) { const { read } = await import('../part.js'); return read(file).catch((error) => { if (loadProblem(error)) throw error; return 'damaged'; }); }"), 0);
});

test('each check that cannot work in another browser or on a phone is there, and has a reason', async () => {
  const folder = new URL('../verification/checks/', import.meta.url);
  for (const [browser, file, begin, reason] of cannotWork) {
    assert.match(browser, /^(?:firefox|webkit|mac|silent|safari|android|iphone)$/);
    assert.ok(reason.length > 20, begin);
    const { checks } = await import(new URL(`${file}.mjs`, folder)), named = checks.filter(({ name }) => name.startsWith(begin));
    assert.ok(named.length, `${file} has no check that begins with "${begin}"`);
    for (const { name } of named) assert.equal(whyNot(browser, { area: file, name }), reason);
    assert.equal(whyNot(undefined, { area: file, name: named[0].name }), undefined, 'Chromium does all checks');
  }
  assert.ok(needsChromium('browserContext.newCDPSession: CDP session is only available in Chromium'));
  assert.ok(needsChromium('page.pdf: PDF generation is only supported for Headless Chromium'));
  assert.ok(!needsChromium('page.waitForFunction: Timeout 60000ms exceeded.'));
});

test('on GitHub every part of the tools and checks runs, results go up as one file, and no run on main is dropped', async () => {
  const { jobs, concurrency } = parse(await readFile(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'));
  for (const [name, command, more = ''] of [['tools', 'npm run verify --'], ['checks', 'npm run verify:checks --', ' --again'], ['engines', 'npm run verify:checks --', ' --again']]) {
    const { name: title, strategy, steps } = jobs[name], { part } = strategy.matrix;
    assert.deepEqual(part, part.map((_, i) => i + 1));
    assert.ok(title.includes(`(\${{ matrix.part }} of ${part.length})`), title);
    assert.ok(steps.some(({ run }) => run === `${command} --part \${{ matrix.part }}/${part.length}${more}`), name);
  }
  // The samples have a file "a name: with "marks"?.txt", and upload-artifact refuses a folder with such a name in it.
  const uploads = Object.values(jobs).flatMap(({ steps }) => steps.filter(({ uses }) => uses?.startsWith('actions/upload-artifact@')).map((step) => [step, steps]));
  assert.equal(uploads.length, 2);
  for (const [step, steps] of uploads) {
    const packs = steps[steps.indexOf(step) - 1];
    assert.match(step.with.path, /^[\w.]+\.tar(?:\.gz)?$/);
    assert.ok(packs.run.startsWith(`tar -c`) && packs.run.includes(` ${step.with.path} `), packs.run);
    assert.equal(packs.if, step.if);
  }
  // GitHub keeps one waiting run of a group and cancels the one before it, whatever cancel-in-progress says.
  assert.match(concurrency.group, /refs\/heads\/main' && github\.run_id \|\| github\.ref/);
});

test('the size of the start file is also tested on GitHub, where the other unit tests run before the build', async () => {
  const steps = await readFile(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'), job = steps.slice(steps.indexOf('\n  unit:'), steps.indexOf('\n  build:'));
  const build = job.indexOf('npm run build'), size = job.indexOf('node --test scripts/unit/start-size.test.mjs');
  assert.ok(build > 0 && size > build, 'start-size.test.mjs does not run after the build');
});

// A folder with programs that stand in for others, removed after the test
async function standIns(t, programs) {
  const folder = await mkdtemp(join(tmpdir(), 'localkit-unit-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  for (const name of ['bin', 'temp']) await mkdir(join(folder, name));
  for (const [name, text] of Object.entries(programs)) await writeFile(join(folder, 'bin', name), '#!/bin/bash\n' + text, { mode: 0o755 });
  return { folder, env: { ...process.env, PATH: join(folder, 'bin') + ':' + process.env.PATH, TMPDIR: join(folder, 'temp'), FOLDER: folder } };
}

test('the test of the Docker image removes everything when it is stopped, and an old volume before it starts', { timeout: 120000 }, async (t) => {
  const script = fileURLToPath(new URL('../verify-docker.mjs', import.meta.url));
  // Ctrl+C reaches every program of the terminal, SIGTERM often only the one that is meant.
  for (const [command, signal, all, code] of [['build', 'SIGTERM', false, 143], ['up', 'SIGINT', true, 130], ['exec', 'SIGHUP', true, 129]]) {
    const { folder, env } = await standIns(t, { docker: `echo "$*" >> "$FOLDER/calls"\ncase " $* " in *" ${command} "*) echo waiting >> "$FOLDER/calls"; sleep 100;; *" down "*) sleep .3; echo removed >> "$FOLDER/calls";; esac\n` });
    const calls = async () => (await readFile(join(folder, 'calls'), 'utf8').catch(() => '')).trim().split('\n');
    const child = spawn(process.execPath, [script, 'slim'], { env, detached: true, stdio: ['ignore', 'pipe', 'inherit'] });
    t.after(() => child.exitCode ?? child.kill('SIGKILL'));
    const ended = new Promise((resolve) => child.on('exit', resolve));
    const send = () => process.kill(all ? -child.pid : child.pid, signal);
    let output = '', again;
    child.stdout.setEncoding('utf8').on('data', (part) => {
      output += part;
      // Somebody who presses the keys once more while it cleans up
      if (output.includes('Stopping.')) again ||= setTimeout(send, 100);
    });
    while (!(await calls()).includes('waiting') && child.exitCode === null) await new Promise((done) => setTimeout(done, 20));
    assert.deepEqual(await readdir(join(folder, 'temp')).then((names) => names.length), 1);
    send();
    assert.equal(await ended, code, output);
    const list = await calls(), removes = /^compose -p localkit-verify-slim .* down --volumes --remove-orphans$/;
    assert.match(list[0], removes);
    assert.equal(list[1], 'removed');
    assert.match(list.at(-4), / (?:build|up|exec) |^waiting$/);
    assert.match(list.at(-3), removes);
    assert.deepEqual(list.slice(-2), ['removed', 'image rm localkit-verify-slim']);
    assert.deepEqual(await readdir(join(folder, 'temp')), []);
  }
});

test('the test of the Docker image removes at its start what a run that was ended by force has left, also its folder with the key', { timeout: 120000 }, async (t) => {
  const script = fileURLToPath(new URL('../verify-docker.mjs', import.meta.url));
  // The build waits for the file "go", so that nothing of the first run stays at work, and then fails.
  const { folder, env } = await standIns(t, { docker: `echo "$*" >> "$FOLDER/calls"\ncase " $* " in *" build "*) echo waiting >> "$FOLDER/calls"; for i in {1..600}; do [ -e "$FOLDER/go" ] && exit 1; sleep .1; done;; esac\n` });
  const calls = async () => (await readFile(join(folder, 'calls'), 'utf8').catch(() => '')).trim().split('\n');
  // Another run, with the full image, may be at work.
  await mkdir(join(folder, 'temp', 'localkit-docker-full-abcdef'));
  const first = spawn(process.execPath, [script, 'slim'], { env, stdio: 'ignore' }), ended = new Promise((resolve) => first.on('exit', resolve));
  while (!(await calls()).includes('waiting') && first.exitCode === null) await new Promise((done) => setTimeout(done, 20));
  first.kill('SIGKILL');
  await ended;
  await writeFile(join(folder, 'go'), '');
  const left = (await readdir(join(folder, 'temp'))).filter((entry) => entry !== 'localkit-docker-full-abcdef');
  assert.equal(left.length, 1);
  await writeFile(join(folder, 'temp', left[0], 'key.pem'), 'a key');
  await rm(join(folder, 'calls'));
  const second = spawnSync(process.execPath, [script, 'slim'], { env, encoding: 'utf8' });
  assert.equal(second.status, 1, second.stdout + second.stderr);
  assert.deepEqual(await readdir(join(folder, 'temp')), ['localkit-docker-full-abcdef']);
  const list = await calls();
  assert.match(list[0], / down --volumes --remove-orphans$/);
  assert.equal(list[1], 'image rm localkit-verify-slim');
  assert.match(list[2], / build /);
});

test('on GitHub the log of a server that does not start is shown, and a damaged build ends the step at once', async (t) => {
  const { runs } = parse(await readFile(new URL('../../.github/actions/prepare/action.yml', import.meta.url), 'utf8'));
  const { folder, env } = await standIns(t, { node: 'echo started >> "$FOLDER/started"; echo "LocalKit did not start: a reason"\n', curl: 'sleep .5; exit 7\n' });
  // As GitHub runs it
  const step = () => spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', runs.steps.at(-1).run.replaceAll('/tmp/', folder + '/')], { cwd: folder, env, encoding: 'utf8' });
  await writeFile(join(folder, 'dist.tar'), 'no archive');
  assert.notEqual(step().status, 0);
  await assert.rejects(readFile(join(folder, 'started')), 'The server was started without its files');
  assert.equal(spawnSync('tar', ['-cf', 'dist.tar', 'bin'], { cwd: folder }).status, 0);
  const { status, stdout } = step();
  assert.equal(status, 1);
  assert.match(stdout, /LocalKit did not start: a reason/);
});
