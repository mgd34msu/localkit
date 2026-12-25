import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readPart, schedule, takePart } from '../verification/schedule.mjs';
import { startProblem } from '../verification/target.mjs';
import './asset-urls.mjs';
import './windows-1252.mjs';

const run = (script, ...args) =>
  new Promise((resolve) =>
    execFile(process.execPath, [fileURLToPath(new URL(`../${script}`, import.meta.url)), ...args], { timeout: 120000 }, (error, stdout, stderr) =>
      resolve({ code: error ? error.code : 0, stdout, stderr }),
    ),
  );
const lines = (text) => text.split('\n').filter(Boolean);

test('--part takes the number of a part and how many there are', () => {
  assert.deepEqual(readPart('2/6'), { part: 2, parts: 6 });
  assert.deepEqual(readPart('1/1'), { part: 1, parts: 1 });
  for (const value of [undefined, '', '2', '0/4', '5/4', '1/0', 'a/b', '1/4/2', '-1/4', '1.5/4', ' 1/4', '1/', '--jobs'])
    assert.throws(() => readPart(value), /^Error: --part needs the number of the part and how many there are, such as 2\/6\.$/, String(value));
});

test('all parts together have every job once and take about the same time', () => {
  const time = (job) => (job % 17 === 0 ? 20 : job % 5 === 0 ? 3 : 1);
  for (const [count, parts] of [[904, 6], [1420, 4], [7, 3], [3, 5], [0, 2], [1, 1]]) {
    const jobs = Array.from({ length: count }, (_, i) => i);
    const split = Array.from({ length: parts }, (_, i) => takePart(jobs, { part: i + 1, parts }, time));
    assert.deepEqual(split.flat().sort((a, b) => a - b), jobs);
    for (const part of split) assert.deepEqual(part, part.toSorted((a, b) => a - b), 'the old order is kept');
    const totals = split.map((part) => part.reduce((sum, job) => sum + time(job), 0));
    if (count > 100) assert.ok(Math.max(...totals) - Math.min(...totals) <= 1, totals.join());
    // The slow jobs are dealt out evenly, too.
    const slow = split.map((part) => part.filter((job) => time(job) === 20).length);
    assert.ok(Math.max(...slow) - Math.min(...slow) <= 1, slow.join());
  }
});

test('the parts of both runners cover every tool and check once', async () => {
  for (const [script, parts, tool] of [['verify-tools.mjs', 4, 'json-formatter'], ['verify-checks.mjs', 3, 'word-counter']]) {
    const lists = await Promise.all([...Array(parts).keys()].map((i) => run(script, '--list', '--part', `${i + 1}/${parts}`)));
    const all = await run(script, '--list');
    assert.equal(all.code, 0, all.stderr);
    assert.ok(lines(all.stdout).length > 800);
    assert.deepEqual(lists.flatMap(({ stdout }) => lines(stdout)).sort(), lines(all.stdout).sort());
    const chosen = await run(script, '--list', tool);
    assert.ok(lines(chosen.stdout).length >= 1 && lines(chosen.stdout).every((line) => line.includes(tool)), chosen.stdout);
  }
});

test('a wrong option ends both runners with exit code 2 and one line', async () => {
  for (const script of ['verify-tools.mjs', 'verify-checks.mjs'])
    for (const [args, line] of [[['--part', '7/6'], /^--part needs .* such as 2\/6\.\n$/], [['--part'], /^--part needs .*\n$/], [['--parts', '1/2'], /^Unknown option --parts\. .*\n$/], [['--jobs', '0'], /^--jobs needs a whole number from 1\.\n$/]]) {
      const { code, stdout, stderr } = await run(script, ...args);
      assert.deepEqual([code, stdout], [2, ''], `${script} ${args}`);
      assert.match(stderr, line);
    }
});

test('a job that is given back runs once more, also when it is the last one', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'localkit-runner-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const script = join(folder, 'worker.mjs');
  await writeFile(script, `import { serveJobs } from ${JSON.stringify(new URL('../verification/schedule.mjs', import.meta.url).href)};
    let calls = 0;
    await serveJobs(() => ({ close: async () => {}, run: async (job) => ({ job, calls: ++calls }) }));`);
  const seen = [];
  await schedule({
    script,
    env: process.env,
    jobs: ['a', 'b', 'c'],
    copies: 1,
    limit: () => 60000,
    onResult: ({ job }) => {
      seen.push(job);
      if (job === 'c' && seen.length === 3) return 'again';
    },
  }).done;
  assert.deepEqual(seen, ['a', 'b', 'c', 'c']);
});

test('a browser that does not start is named with the reason and the setting', () => {
  const closed = 'browserType.launch: Target page, context or browser has been closed\nBrowser logs:\n\n<launching> /x/chrome --a\n<launched> pid=7\n';
  const problem = (message) => startProblem(new Error(message), '/x/chrome', '/long/folder');
  const cases = [
    [closed + '[pid=7][err] [7:7:1224/1.2:FATAL:process_singleton_posix.cc:315] Socket path too long: /long/folder/a/SingletonSocket.', /\/long\/folder, is too long for it\. Set TMPDIR to a shorter one\./],
    [closed + '[pid=7][err] /x/chrome: error while loading shared libraries: libnss3.so: cannot open shared object file: No such file or directory', /The system library libnss3\.so is missing\./],
    [closed, /It ended at once\. It may not be Chromium or Chrome\./],
    [closed + '[pid=7][err] Illegal instruction', /It ended at once: Illegal instruction\./],
    ['browserType.launch: Failed to launch: Error: spawn /x/chrome EACCES\nCall log:', /not a program that can be started\./],
    ["browserType.launch: ENOENT: no such file or directory, mkdtemp '/long/folder/playwright-artifacts-8OMKiw'", /\/long\/folder, does not exist\./],
    ['browserType.launch: Timeout 60000ms exceeded.\nCall log:', /It gave no answer in time\. The computer may be too busy\./],
    ['browserType.launch: something new\nmore', /did not start\. browserType\.launch: something new\. /],
  ];
  for (const [message, reason] of cases) {
    const line = problem(message);
    assert.match(line, reason);
    assert.match(line, /^The browser \/x\/chrome did not start\. .+ LOCALKIT_TEST_CHROMIUM selects another browser\.$/);
  }
});

test('test files that need them get the Windows-1252 signs and ?url imports of a browser on every supported Node version', async () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
  // The signs of the Encoding Standard, https://encoding.spec.whatwg.org/index-windows-1252.txt
  const signs = [0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178];
  const wanted = [...bytes].map((byte) => signs[byte - 0x80] ?? byte);
  for (const name of ['windows-1252', 'latin1']) assert.deepEqual([...new TextDecoder(name).decode(bytes)].map((sign) => sign.codePointAt()), wanted);
  assert.equal(new TextDecoder().decode(Uint8Array.of(0xc2, 0x80)), '\x80');
  assert.throws(() => new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.of(0x80)));
  const { default: url } = await import('../../package.json?url');
  assert.equal((await (await fetch(url)).json()).name, 'localkit');
});
