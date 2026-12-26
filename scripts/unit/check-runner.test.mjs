import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { writeFileSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { firstPage, openSession, waitLonger } from '../verification/browser.mjs';
import { pressAgain } from '../verification/other-browsers.mjs';
import { readOptions, readPart, schedule, takePart } from '../verification/schedule.mjs';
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

test('both runners list what is in their part', async () => {
  const [first, second, all, part] = await Promise.all([
    run('verify-tools.mjs', '--list', '--part', '1/2'),
    run('verify-tools.mjs', '--list', '--part', '2/2'),
    run('verify-checks.mjs', '--list'),
    run('verify-checks.mjs', '--list', '--part', '2/3', 'json-formatter', 'word-counter'),
  ]);
  const files = ['reference-catalog.json', 'catalog-additions.json'];
  const tools = (await Promise.all(files.map((name) => readFile(new URL('../../src/' + name, import.meta.url), 'utf8')))).flatMap((text) => JSON.parse(text).map(([id]) => id));
  assert.deepEqual([...lines(first.stdout), ...lines(second.stdout)].sort(), tools.sort(), first.stderr);
  assert.ok(lines(all.stdout).length > 1000, all.stderr);
  // The words choose first, then the part is taken.
  const chosen = lines(all.stdout).filter((line) => /json-formatter|word-counter/.test(line));
  const own = lines(part.stdout);
  assert.ok(own.length > 0 && own.length < chosen.length && own.every((line) => chosen.includes(line)), part.stdout + part.stderr);
});

const rules = { flags: ['list', 'self-test'], numbers: ['jobs', 'slow'], hint: 'There is --jobs N.' };
test('the options of the runners are read', () => {
  assert.deepEqual(readOptions([], rules), { names: [] });
  assert.deepEqual(readOptions(['a', '--jobs', '3', '--self-test', '--part', '2/6', 'list', 'jobs'], rules), { names: ['a', 'list', 'jobs'], jobs: 3, 'self-test': true, part: { part: 2, parts: 6 } });
  for (const [words, message] of [
    [['--part', '7/6'], /^--part needs .* such as 2\/6\.$/],
    [['--part'], /^--part needs /],
    [['--parts', '1/2'], /^Unknown option --parts\. There is --jobs N\.$/],
    [['-x'], /^Unknown option -x\. /],
    [['--jobs', '0'], /^--jobs needs a whole number from 1\.$/],
    [['--jobs', '1.5'], /^--jobs needs /],
    [['a', '--slow'], /^--slow needs /],
  ])
    assert.throws(() => readOptions(words, rules), { message }, words.join(' '));
});

test('a wrong option ends both runners with exit code 2 and one line', async () => {
  for (const [script, hint] of [['verify-tools.mjs', '"npm run verify -- --help" lists the options.'], ['verify-checks.mjs', 'There are --jobs N, --part N/M, --slow N, --again and --list.']])
    assert.deepEqual(await run(script, '--parts', '1/2'), { code: 2, stdout: '', stderr: `Unknown option --parts. ${hint}\n` });
});

// Runs jobs in copies that work without a browser. `setup` and `job` are code. `turn(name)` counts across all copies from 1.
async function inCopies(t, { setup = '', job = 'return { job };', ...options }) {
  const folder = await mkdtemp(join(tmpdir(), 'localkit-runner-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const script = join(folder, 'worker.mjs');
  await writeFile(script, `import { mkdirSync, existsSync } from 'node:fs';
    import { serveJobs } from ${JSON.stringify(new URL('../verification/schedule.mjs', import.meta.url).href)};
    const path = (name) => ${JSON.stringify(folder)} + '/' + name;
    const turn = (name) => { for (let n = 1; ; n++) try { mkdirSync(path(name + n)); return n; } catch (error) { if (error.code !== 'EEXIST') throw error; } };
    const until = async (name) => { while (!existsSync(path(name))) await new Promise((resolve) => setTimeout(resolve, 10)); };
    await serveJobs(async () => {
      const start = turn('start');
      ${setup}
      return { close: async () => {}, run: async (job) => { ${job} } };
    });`);
  const seen = [];
  const fewer = [];
  const failure = await schedule({
    script, env: process.env, copies: 1, limit: () => 60000, lost: (job, reason) => ({ job: `${job} lost: ${reason}` }), onFewer: (problem) => { fewer.push(problem); writeFileSync(join(folder, 'fewer'), ''); },
    onResult: ({ job }) => void seen.push(job),
    ...options,
  }).done.then(() => null, (error) => error.message);
  const starts = (await readdir(folder)).filter((name) => name.startsWith('start')).length;
  return { seen: seen.sort(), fewer, failure, starts };
}
const jobs = ['a', 'b', 'c', 'd', 'e', 'f'];

test('a browser that does not start while others work is started again', async (t) => {
  // The second copy waits until the first one works, and fails twice. The first one waits with its last jobs for the third start.
  const found = await inCopies(t, {
    jobs, copies: 2,
    setup: `if (start > 1) await until('job1'); if (start === 2) throw new Error('It ended.'); if (start === 3) process.exit(5);`,
    job: `if (turn('job') === 3) await until('start4'); return { job };`,
  });
  assert.deepEqual(found, { seen: jobs, fewer: [], failure: null, starts: 4 });
});

test('the run goes on without a browser that fails three times, and ends when the last one fails', async (t) => {
  const found = await inCopies(t, {
    jobs, copies: 2,
    setup: `if (start > 1) { await until('job1'); throw new Error('It ended.'); }`,
    job: `if (turn('job') === 3) await until('fewer'); return { job };`,
  });
  assert.deepEqual(found, { seen: jobs, fewer: ['It ended.'], failure: null, starts: 4 });
  const last = await inCopies(t, { jobs, setup: `if (start > 1) throw new Error('It ended.');`, job: `return { job, renew: job === 'b' };` });
  assert.deepEqual(last, { seen: ['a', 'b'], fewer: [], failure: 'It ended.', starts: 4 });
});

test('a browser that never worked is not tried again, one of an earlier part of the run is', async (t) => {
  const setup = `if (start === 1) throw new Error('It ended.');`;
  assert.deepEqual(await inCopies(t, { jobs, setup }), { seen: [], fewer: [], failure: 'It ended.', starts: 1 });
  assert.deepEqual(await inCopies(t, { jobs, setup, works: true }), { seen: jobs, fewer: [], failure: null, starts: 2 });
});

test('a job that a copy could not begin runs in a new one, and is lost only after three times', async (t) => {
  const once = await inCopies(t, { jobs, job: `return job === 'c' && start === 1 ? { undone: true } : { job, renew: job === 'e' };` });
  assert.deepEqual(once, { seen: jobs, fewer: [], failure: null, starts: 3 });
  const never = await inCopies(t, { jobs: ['a', 'b', 'c'], job: `return job === 'b' ? { undone: true } : { job };` });
  assert.deepEqual(never, { seen: ['a', 'b lost: The browser ended again and again before this could begin.', 'c'], fewer: [], failure: null, starts: 4 });
});

// Stands for a browser that ends while a page opens. The real one then never answers newPage().
const endingBrowser = () => {
  let connected = true;
  const browser = Object.assign(new EventEmitter(), {
    isConnected: () => connected,
    newContext: async () => ({
      setDefaultTimeout() {},
      newPage: () => new Promise(() => setImmediate(() => { connected = false; browser.emit('disconnected'); })),
    }),
  });
  return browser;
};

test('on a slow computer the limits of a check count as many times longer, and each of them once', async () => {
  const seen = [];
  class Frame { waitForFunction(what, arg, options) { seen.push(['frame', arg, options]); } }
  class Page {
    frame = new Frame();
    setDefaultTimeout(time) { seen.push(['default', time]); }
    async waitForFunction(...given) { await this.frame.waitForFunction(...given); }
    async goto(...given) { seen.push(given); }
    evaluate(...given) { seen.push(given); }
  }
  const page = new Page(), other = new Page();
  waitLonger(3, page, page.frame);
  waitLonger(3, other, other.frame);
  other.setDefaultTimeout(1000);
  await page.waitForFunction('what', { timeout: 7 }, { timeout: 5000, polling: 50 });
  await page.waitForFunction('what', null);
  page.frame.waitForFunction('what', null, { timeout: 20 });
  await page.goto('there', { timeout: 100 });
  page.evaluate('what', { timeout: 7 });
  assert.deepEqual(seen, [
    ['default', 3000], ['frame', { timeout: 7 }, { timeout: 15000, polling: 50 }], ['frame', null, undefined], ['frame', null, { timeout: 60 }],
    ['there', { timeout: 300 }], ['what', { timeout: 7 }],
  ]);
});

test('a press that the page has not heard of is made again, once', async (t) => {
  const said = [];
  t.mock.method(console, 'log', (text) => said.push(text));
  let presses = 0, lost = 0, late = 0, state = null, hasGone = false;
  const press = () => { const own = state; presses++; if (presses > lost) setTimeout(() => { own.heard = true; }, late); };
  const listen = async () => { state = { heard: false }; const own = state; return { evaluate: async (read) => { if (hasGone) throw new Error('The page has gone.'); return read(own); } }; };
  class Frame {
    locator() { return { first: () => ({ evaluateHandle: listen }) }; }
    async click() { press(); }
    async dblclick() { press(); }
    async tap() { press(); }
    async check() { presses++; if (presses <= lost) throw new Error('Clicking the checkbox did not change its state'); }
    async uncheck() { presses++; throw new Error('Timeout'); }
  }
  class Mouse { async move() {} async down() { press(); } async click() { press(); } }
  class Page { frame = new Frame(); mouse = new Mouse(); mainFrame() { return this.frame; } evaluateHandle = listen; }
  const page = new Page();
  pressAgain(page);
  pressAgain(new Page()); // the same kinds a second time
  const times = async (act, { losing = 0, after = 0 } = {}) => { [presses, lost, late] = [0, losing, after]; await act(); return presses; };
  for (const act of [() => page.frame.click('a'), () => page.frame.dblclick('a'), () => page.frame.tap('a'), () => page.mouse.click(1, 2), () => page.mouse.down()]) {
    assert.deepEqual([await times(act), await times(act, { after: 100 }), said.length], [1, 1, 0]);
    assert.equal(await times(act, { losing: 1 }), 2);
    assert.equal(await times(act, { losing: 5 }), 2);
    assert.match(said.splice(0).join(), /^Firefox has lost a press, so it was made again: (?:a|at 1, 2),Firefox has lost/);
  }
  assert.deepEqual([await times(() => page.frame.check('b'), { losing: 1 }), said.splice(0).length], [2, 1]);
  await assert.rejects(times(() => page.frame.uncheck('b')), /Timeout/);
  assert.equal(await times(() => page.frame.click('a', { trial: true }), { losing: 1 }), 1);
  hasGone = true;
  assert.deepEqual([await times(() => page.frame.click('a'), { losing: 1 }), said.length], [1, 0]);
});

test('a page that opens while its browser ends is given up, and the browser is started once more', async (t) => {
  const before = process.env.LOCALKIT_TEST_CHROMIUM;
  process.env.LOCALKIT_TEST_CHROMIUM = process.execPath;
  t.after(() => { if (before === undefined) delete process.env.LOCALKIT_TEST_CHROMIUM; else process.env.LOCALKIT_TEST_CHROMIUM = before; });
  let browser, starts;
  const start = async () => { starts++; return (browser = endingBrowser()); };
  const open = () => openSession(browser, 'http://127.0.0.1:1');
  starts = 0;
  await assert.rejects(firstPage(start, open), /did not start\. It ended before its first page was open\. LOCALKIT_TEST_CHROMIUM selects/);
  assert.equal(starts, 2);
  assert.equal(browser.listenerCount('disconnected'), 0);
  starts = 0;
  assert.equal(await firstPage(start, async () => (starts === 1 ? open() : 'page')), 'page');
  assert.equal(starts, 2);
  // Another problem is not repeated.
  starts = 0;
  await assert.rejects(firstPage(start, async () => { throw new Error('something else'); }), /something else/);
  assert.equal(starts, 1);
});

test('a job that is given back runs once more, also when it is the last one', async (t) => {
  const seen = [];
  await inCopies(t, {
    jobs: ['a', 'b', 'c'],
    onResult: ({ job }) => {
      seen.push(job);
      if (job === 'c' && seen.length === 3) return 'again';
    },
  });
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
