import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sameBytes } from '../verification/compare.mjs';
import { movedFile, valueChanges } from '../verification/damage.mjs';
import { schedule } from '../verification/schedule.mjs';
import { browserPath, serverProblem, testServer } from '../verification/target.mjs';
import { processorTime } from './processor-time.mjs';

const script = fileURLToPath(new URL('../verify-tools.mjs', import.meta.url));
const verify = (args, env = {}) =>
  new Promise((resolve) =>
    execFile(process.execPath, [script, ...args], { env: { ...process.env, ...env }, timeout: 120000 }, (error, stdout, stderr) =>
      resolve({ code: error ? error.code : 0, stdout, stderr }),
    ),
  );
const temporary = async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'localkit-verifier-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
};

test('LK-699 the default address is the default port of the server', async () => {
  const source = await readFile(new URL('../../server.mjs', import.meta.url), 'utf8');
  assert.match(source, /\b8318\b/);
  assert.deepEqual(testServer({}), { origin: 'http://127.0.0.1:8318' });
});

test('LK-699 an installed Chromium is found without a setting', async (t) => {
  const folder = await temporary(t);
  await writeFile(join(folder, 'chromium'), '#!/bin/sh\n');
  await chmod(join(folder, 'chromium'), 0o755);
  const { chromium } = await import('playwright');
  const own = chromium.executablePath();
  t.mock.method(chromium, 'executablePath', () => join(folder, 'not-installed'));
  assert.equal(await browserPath({ PATH: folder }), join(folder, 'chromium'));
  assert.equal(await browserPath({ PATH: '', LOCALKIT_TEST_CHROMIUM: join(folder, 'chromium') }), join(folder, 'chromium'));
  await assert.rejects(browserPath({ LOCALKIT_TEST_CHROMIUM: join(folder, 'missing') }), /missing, which does not exist/);
  assert.ok(own);
});

test('LK-700 the address may contain a user name and password', () => {
  assert.deepEqual(testServer({ LOCALKIT_TEST_ORIGIN: 'https://me:p%40ss@192.168.1.5:8443/x' }), {
    origin: 'https://192.168.1.5:8443',
    credentials: { username: 'me', password: 'p@ss' },
  });
  assert.deepEqual(testServer({ LOCALKIT_TEST_PASSWORD: 'secret' }).credentials, { username: 'localkit', password: 'secret' });
  assert.throws(() => testServer({ LOCALKIT_TEST_ORIGIN: '192.168.1.5:8443' }), /must be an address/);
});

test('LK-700 a % that is not written as %25 in the address is explained', async () => {
  for (const origin of ['http://me:50%@127.0.0.1:1', 'http://100%zz:secret@127.0.0.1:1'])
    assert.throws(() => testServer({ LOCALKIT_TEST_ORIGIN: origin }), /^Error: LOCALKIT_TEST_ORIGIN has a % .*%25/);
  assert.equal(testServer({ LOCALKIT_TEST_ORIGIN: 'http://me:50%25@127.0.0.1:1' }).credentials.password, '50%');
  const { code, stderr } = await verify(['crc32-tool'], { LOCALKIT_TEST_ORIGIN: 'http://me:50%@127.0.0.1:1' });
  assert.equal(code, 2);
  assert.match(stderr, /^LOCALKIT_TEST_ORIGIN has a % .*%25\.\n$/);
});

test('LK-700 one line says why a server cannot be tested', async (t) => {
  const start = (status, body) =>
    new Promise((resolve) => {
      const server = createServer((request, response) => response.writeHead(request.headers.authorization ? 200 : status).end(body));
      t.after(() => server.close());
      server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
    });
  const locked = await start(401, 'LocalKit');
  assert.match(await serverProblem({ origin: locked }), /asks for a password/);
  assert.equal(await serverProblem({ origin: locked, credentials: { username: 'a', password: 'b' } }), undefined);
  assert.match(await serverProblem({ origin: await start(200, 'another program') }), /not with LocalKit/);
  assert.match(await serverProblem({ origin: 'http://127.0.0.1:1' }), /No LocalKit server answers .*"npm start"/);
});

test('LK-702 an unknown tool stops the run and is named', async () => {
  const { code, stdout, stderr } = await verify(['json-formatter', 'jsn-minifier', 'text']);
  assert.equal(code, 2);
  assert.equal(stderr, 'No tool or category is called jsn-minifier (did you mean json-minifier?).\n');
  assert.equal(stdout, '');
});

test('LK-699 LK-701 a run that cannot start says so in one line and leaves no folder', async (t) => {
  const folder = await temporary(t);
  await mkdir(join(folder, 'tmp'));
  const env = { TMPDIR: join(folder, 'tmp'), LOCALKIT_TEST_RESULTS: '', LOCALKIT_TEST_ORIGIN: 'http://127.0.0.1:1', LOCALKIT_TEST_CHROMIUM: process.execPath };
  const missing = await verify(['word-counter'], { ...env, PATH: '' });
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /^Missing on this computer: magick, ffmpeg, .*\n$/);
  const noBrowser = await verify(['word-counter'], { ...env, LOCALKIT_TEST_CHROMIUM: '/no/browser' });
  assert.match(noBrowser.stderr, /^LOCALKIT_TEST_CHROMIUM names \/no\/browser, which does not exist\.\n$/);
  assert.deepEqual(await readdir(env.TMPDIR), []);
});

test('LK-703 a job that never answers or fills the memory is named and the others go on', async (t) => {
  const folder = await temporary(t);
  const worker = join(folder, 'worker.mjs');
  await writeFile(
    worker,
    `import { serveJobs } from ${JSON.stringify(new URL('../verification/schedule.mjs', import.meta.url).href)};
     await serveJobs(async () => ({ close: async () => {}, run: async (job) => {
       if (job === 'loop') for (;;);
       if (job === 'crash') process.exit(7);
       if (job === 'grow') {
         const kept = [];
         const start = Date.now();
         while (Date.now() - start < 20000) if (kept.length < 60) kept.push(Buffer.alloc(10 * 2 ** 20, 1));
       }
       return job + ' done';
     } }));`,
  );
  const results = [];
  await schedule({
    script: worker,
    env: process.env,
    jobs: ['a', 'loop', 'crash', 'grow', 'b', 'c'],
    copies: 2,
    memoryLimit: 0.3 * 2 ** 30,
    limit: (job) => (job === 'loop' ? 1500 : 60000),
    lost: (job, reason) => `${job}: ${reason}`,
    onResult: (result) => results.push(result),
  }).done;
  // Only Linux tells how much memory another process uses.
  const grown = process.platform === 'linux' ? 'grow: Its process used more than 0.3 GB of memory.' : 'grow done';
  assert.deepEqual(results.sort(), ['a done', 'b done', 'c done', 'crash: Its process stopped (exit code 7).', grown, 'loop: No answer after 1.5 seconds.']);
});

test('LK-703 a copy whose browser does not start is ended together with this browser', async (t) => {
  const folder = await temporary(t);
  const worker = join(folder, 'worker.mjs');
  // Playwright ends its browsers when the process exits, as this one ends its child.
  await writeFile(
    worker,
    `import { spawn } from 'node:child_process';
     import { writeFileSync } from 'node:fs';
     import { serveJobs } from ${JSON.stringify(new URL('../verification/schedule.mjs', import.meta.url).href)};
     await serveJobs(() => {
       const browser = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true });
       process.on('exit', () => browser.kill('SIGKILL'));
       writeFileSync(${JSON.stringify(join(folder, 'pid'))}, String(browser.pid));
       return new Promise(() => {});
     });`,
  );
  const run = schedule({ script: worker, env: { ...process.env, LOCALKIT_TEST_CHROMIUM: process.execPath }, jobs: ['a'], copies: 1, startLimit: 5000, limit: () => 60000 });
  await assert.rejects(run.done, { message: `The browser ${process.execPath} did not start. It gave no answer in time. The computer may be too busy. LOCALKIT_TEST_CHROMIUM selects another browser.` });
  const pid = Number(await readFile(join(folder, 'pid'), 'utf8'));
  const there = () => { try { return process.kill(pid, 0); } catch { return false; } };
  for (let i = 0; there(); i++) assert.ok(await new Promise((resolve) => setTimeout(resolve, 100, i < 100)), 'The browser is still there');
});

test('LK-703 one browser that hangs at its start does not end the run', async (t) => {
  const folder = await temporary(t);
  const worker = join(folder, 'worker.mjs');
  // The second copy that starts hangs, all others work.
  await writeFile(
    worker,
    `import { mkdirSync } from 'node:fs';
     import { serveJobs } from ${JSON.stringify(new URL('../verification/schedule.mjs', import.meta.url).href)};
     const take = (name) => { try { return !mkdirSync(${JSON.stringify(folder)} + '/' + name); } catch { return false; } };
     await serveJobs(async () => {
       if (!take('first') && take('second')) await new Promise(() => setInterval(() => {}, 1000));
       return { close: async () => {}, run: (job) => new Promise((resolve) => setTimeout(resolve, 400, job)) };
     });`,
  );
  const results = [];
  const jobs = Array.from({ length: 12 }, (_, i) => i);
  await schedule({ script: worker, env: process.env, jobs, copies: 2, startLimit: 6000, limit: () => 60000, onResult: (job) => results.push(job) }).done;
  assert.deepEqual(results.sort((a, b) => a - b), jobs);
});

test('LK-272 the self-test changes each value of a result on its own', async () => {
  const shown = {
    stats: { Total: '165', Name: 'Ada', Empty: '—' },
    headers: ['City', 'Score'],
    table: [['Oslo', '7'], ['Rome', '9']],
    text: 'first line\nsecond line 2',
    files: [{ name: 'a.csv', bytes: Buffer.from('City,Score\nOslo,7\n') }],
  };
  const names = [];
  for await (const [part, name, change] of valueChanges(shown, 30)) {
    names.push(name);
    assert.deepEqual(Object.keys(change), [part]);
    assert.notDeepEqual(change[part], shown[part], name);
  }
  assert.deepEqual(names, [
    ...['Total', 'Name'],
    ...['row 1, City: Oslo', 'row 1, Score: 7', 'row 2, City: Rome', 'row 2, Score: 9', 'last row', 'order of the rows'],
    ...['line 1: first line', 'line 2: second line 2', 'last line', 'capital letters', 'order of the lines'],
    ...['a.csv, line 1: City,Score', 'a.csv, line 2: Oslo,7', 'a.csv, last line', 'a.csv, capital letters', 'a.csv, order of the lines'],
  ]);
  assert.equal(await movedFile('blob.bin', Buffer.from([0, 1, 2])), undefined);
});

test('LK-272 files that differ in every byte are reported at once', () => {
  const [a, b] = [randomBytes(400000), randomBytes(400000)];
  const start = processorTime();
  assert.throws(() => sameBytes(a, b, 'photo.png'), /^AssertionError.*photo\.png is not the expected one: 400000 bytes instead of 400000/);
  assert.throws(() => sameBytes(Buffer.from('abcd'), Buffer.from('abc')), /4 bytes instead of 3, other bytes from 3/);
  assert.throws(() => sameBytes(undefined, b), /0 bytes instead of 400000/);
  assert.ok(processorTime() - start < 5000);
  sameBytes(a, Uint8Array.from(a));
});

test('LK-272 no tool has two entries in a table of expected results', async () => {
  for (const file of ['../verify-tools.mjs', '../verification/on-screen.mjs', '../verification/calculations.mjs', '../verification/downloads.mjs']) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8');
    for (const [, name, body] of source.matchAll(/^(?:export )?const (\w+) = \{\n([\s\S]*?)\n\};$/gm)) {
      const ids = [...body.matchAll(/^ {2}(?:'([^']+)'|(\w+)):/gm)].map((match) => match[1] ?? match[2]);
      assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], `${file} ${name}`);
    }
  }
});
