// Runs the regression checks in scripts/verification/checks/ against a running LocalKit server.
//
//   npm run verify:checks                          every check
//   npm run verify:checks -- text json-formatter   only these check files, tool ids or words from a check's name
//
//   --jobs N                                       checks at the same time, default half of the processor cores, 2 to 8
//
// LOCALKIT_TEST_ORIGIN    server to test, default http://127.0.0.1:8318, may contain a user name and password
// LOCALKIT_TEST_PASSWORD  the server's password, when it is not part of the address
// LOCALKIT_TEST_CHROMIUM  browser to use, default Playwright's own or an installed Chromium or Chrome
//
// A check file exports a list. Each check gets its own time limit and fresh browser profiles:
//
//   import assert from 'node:assert/strict';
//   export const checks = [
//     {
//       tool: 'json-formatter',
//       name: 'keeps whole numbers above 2^53',
//       async run({ open }) {
//         const session = await open();
//         const result = await session.runTool('json-formatter', { input: '{"id":12345678901234567890}' });
//         assert.match(result.text, /12345678901234567890/);
//       },
//     },
//   ];
//
// open({ plainHttp: true }) shows the page as a phone on the local network sees it.
// fixtures() returns a folder with sample images, PDFs, audio, video and archives.
// A check that measures time gets alone: true. These run one by one after the others.
// For Studios, openStudio(context, id) in verification/studio.mjs has menus, exports and reloads. "npm run verify" also
// uses the checks in studio-*.mjs that are marked with flow: true, one for each Studio.
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, openSession } from './verification/browser.mjs';
import { schedule, serveJobs } from './verification/schedule.mjs';
import { browserPath, serverProblem, testServer } from './verification/target.mjs';

const folder = fileURLToPath(new URL('./verification/checks/', import.meta.url));
const loadChecks = async (file) =>
  (await import(join(folder, file))).checks.map((check, index) => ({ file, index, area: file.slice(0, -4), ...check }));

// The run starts this file again for every browser that works side by side.
if (process.env.LOCALKIT_CHECKS_JOB && process.send) await serveJobs(checkRunner);
else
  try {
    await runChecks();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }

async function checkRunner() {
  const { origin, samples } = JSON.parse(process.env.LOCALKIT_CHECKS_JOB);
  const launch = () => launchBrowser({ origin, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
  let browser = await launch();
  let made;
  // The first check that needs the sample files makes them, others wait for it.
  const fixtures = () =>
    (made ??= (async () => {
      const [directory, ready] = [join(samples, 'fixtures'), join(samples, 'ready')];
      const first = await mkdir(directory).then(() => true, () => false);
      if (first) {
        const { makeFixtures } = await import('./verification/fixtures.mjs');
        const problem = await makeFixtures(directory).then(() => '', (error) => String(error.stderr || error.message));
        await writeFile(ready, problem);
      }
      while (!(await stat(ready).catch(() => null))) await new Promise((resolve) => setTimeout(resolve, 100));
      if ((await stat(ready)).size) throw new Error('The sample files could not be made.');
      return directory;
    })());
  async function run({ file, index }) {
    const check = (await loadChecks(file))[index];
    const sessions = [];
    const open = async (options) => {
      const session = await openSession(browser, origin, options);
      sessions.push(session);
      return session;
    };
    let timer;
    let failure = null;
    const limit = check.timeout || 60000;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`No result after ${limit / 1000} seconds`)), limit);
    });
    try {
      await Promise.race([check.run({ open, fixtures, origin }), late]);
    } catch (error) {
      failure = String(error?.message || error).slice(0, 600);
    }
    clearTimeout(timer);
    const closed = await Promise.race([
      Promise.all(sessions.map((session) => session.close().catch(() => {}))).then(() => true),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
    if (!closed) {
      // A page stuck in an endless loop cannot be closed, so continue in a new browser.
      browser.close().catch(() => {});
      browser = await launch();
    }
    return { failure };
  }
  return { run, close: () => browser.close() };
}

async function runChecks() {
  const words = process.argv.slice(2);
  let copies = Math.min(8, Math.max(2, Math.round(availableParallelism() / 2)));
  const at = words.indexOf('--jobs');
  if (at >= 0) copies = Number(words.splice(at, 2)[1]);
  if (!Number.isInteger(copies) || copies < 1) throw new Error('--jobs needs a whole number from 1.');
  const wanted = words.map((word) => word.toLowerCase());
  const all = [];
  for (const file of (await readdir(folder)).filter((name) => name.endsWith('.mjs')).sort()) all.push(...(await loadChecks(file)));
  const matches = (check, word) => check.area === word || check.tool === word || check.name.toLowerCase().includes(word);
  const unknown = wanted.filter((word) => !all.some((check) => matches(check, word)));
  if (unknown.length) throw new Error('No check matches: ' + unknown.join(', '));
  const queue = wanted.length ? all.filter((check) => wanted.some((word) => matches(check, word))) : all;
  const target = testServer();
  await browserPath();
  const problem = await serverProblem(target);
  if (problem) throw new Error(problem);

  const samples = await mkdtemp(join(tmpdir(), 'localkit-checks-'));
  let failed = 0;
  let finished = 0;
  const name = ({ area, tool, name }) => `${area} / ${tool || ''} / ${name}`;
  let run;
  let stopped = false;
  const start = (checks, copies) =>
    schedule({
      script: fileURLToPath(import.meta.url),
      env: { ...process.env, LOCALKIT_CHECKS_JOB: JSON.stringify({ origin: target.origin, samples }) },
      jobs: checks.map(({ file, index }) => ({ file, index })),
      copies,
      // The copy itself stops a check that takes too long. This is for one that also blocks the copy.
      limit: ({ file, index }) => (queue.find((check) => check.file === file && check.index === index).timeout || 60000) + 20000,
      lost: (job, failure) => ({ failure }),
      onResult({ failure }, job) {
        finished++;
        if (!failure) return;
        failed++;
        const check = queue.find((item) => item.file === job.file && item.index === job.index);
        console.log(`FAIL ${name(check)}\n     ${failure}`);
      },
    });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
    process.on(signal, () => {
      if (stopped) return;
      stopped = true;
      const running = run.running().map((job) => name(queue.find((item) => item.file === job.file && item.index === job.index)));
      console.log('Stopped. Still running: ' + (running.join('; ') || 'none'));
      run.stop();
    });
  try {
    run = start(queue.filter((check) => !check.alone), copies);
    await run.done;
    if (!stopped) run = start(queue.filter((check) => check.alone), 1);
    await run.done;
  } finally {
    await run.stop();
    await rm(samples, { recursive: true, force: true });
  }
  console.log(`${finished - failed} of ${queue.length} checks passed`);
  process.exitCode = failed || finished < queue.length ? 1 : 0;
}
