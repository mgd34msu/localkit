// Runs the regression checks in scripts/verification/checks/ against a running LocalKit server.
//
//   npm run verify:checks                          every check
//   npm run verify:checks -- text json-formatter   only these check files, tool ids or words from a check's name
//   npm run verify:checks -- text-tools.mjs        only this check file
//
//   --jobs N                                       checks at the same time, default half of the processor cores, 2 to 8
//   --part N/M                                     one of M parts, for several computers. All parts together have every check once.
//   --slow N                                       a processor that seems N times slower, to find checks that depend on speed
//   --again                                        a check that fails runs once more at the end, alone, and the run names it. It
//                                                  counts as passed if it passes then. For computers that stall at times.
//   --list                                         only name the checks
//
// LOCALKIT_TEST_ORIGIN    server to test, default http://127.0.0.1:8318, may contain a user name and password
// LOCALKIT_TEST_PASSWORD  the server's password, when it is not part of the address
// LOCALKIT_TEST_CHROMIUM  browser to use, default Playwright's own or an installed Chromium or Chrome
// LOCALKIT_TEST_SLOWER    how many times longer than usual the run waits, for a slow computer or browser
// ENGINE                  firefox or webkit: runs the checks there. Playwright's own browser is used, which
//                         "npx playwright install firefox webkit" installs. Checks that cannot work there, see
//                         verification/other-browsers.mjs, are left out and counted.
// ENGINE_SERVER           address of a Playwright server that has this browser, for a system that it does not run on
//
// Exit code 0: every check passed. 1: a check failed. 2: the run could not start or not go on.
//
// A check file exports a list. Each check gets fresh browser profiles. One that hangs ends after 180
// seconds. A longer `timeout` in milliseconds is for checks that need several minutes on a busy computer:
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
// fixtures() returns a folder with sample images, PDFs, audio, video and archives. Each check has its own, and can write into it.
// Await everything that a check starts, also a page.waitForEvent(). What fails without being awaited makes the check fail.
// Checks also run on slow and busy computers. So wait for what the page shows, never for a time, and leave the limits of
// waitFor and waitForFunction as they are. Put texts of many lines into a field with fillText() or paste() from
// verification/browser.mjs. Where the cost of something matters, count steps or measure it with processorTime().
// A check that still depends on time gets alone: true. These run one by one after the others.
// For Studios, openStudio(context, id) in verification/studio.mjs has menus, exports and reloads. "npm run verify" also
// uses the checks in studio-*.mjs that are marked with flow: true, one for each Studio.
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { hasEnded, launchBrowser, openSession, slower } from './verification/browser.mjs';
import { ownSamples, sharedSamples } from './verification/samples.mjs';
import { readOptions, schedule, serveJobs, takePart, unseenFailure } from './verification/schedule.mjs';
import { shownPages } from './verification/shown-pages.mjs';
import { engine, leftOut as cannotWorkHere, needsChromium } from './verification/other-browsers.mjs';
import { browserPath, serverProblem, testServer } from './verification/target.mjs';

const job = process.env.LOCALKIT_CHECKS_JOB && process.send ? JSON.parse(process.env.LOCALKIT_CHECKS_JOB) : null;
let slow = job?.slow ?? 1;
const folder = fileURLToPath(new URL('./verification/checks/', import.meta.url));
const loadChecks = async (file) =>
  (await import(join(folder, file))).checks.map((check, index) => ({ file, index, area: file.slice(0, -4), ...check, timeout: Math.max(check.timeout || 0, 180000) * Math.max(slow, slower) }));

// About how many times longer than others the checks of a file take, for an even split into parts
const costs = { verifier: 8, media: 6, 'media-tools': 6, 'image-tools': 3, offline: 2, 'pdf-tools': 2, results: 2, 'image-formats-design': 2 };
const cost = ({ area }) => costs[area] || (area.startsWith('studio-') ? 2 : 1);

// The run starts this file again for every browser that works side by side.
if (job) await serveJobs(checkRunner);
else
  try {
    await runChecks();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }

// The lines of the check, and of what it called, at which it ended
const placesOf = (error) => {
  const places = new Set([...String(error?.stack).matchAll(/\/verification\/(?!schedule)(?:checks\/)?([\w-]+\.mjs:\d+)/g)].map(([, place]) => place));
  return places.size ? '\n     At ' + [...places].slice(0, 5).join(', ') : '';
};

async function checkRunner() {
  const { origin, samples } = job;
  const browser = await launchBrowser({ origin, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
  let made;
  async function run({ file, index }) {
    if (!browser.isConnected()) return { undone: true };
    const check = (await loadChecks(file))[index];
    const sessions = [];
    let own;
    const fixtures = () => (own ??= (made ??= sharedSamples(samples)).then((shared) => ownSamples(shared, samples)));
    const open = async (options) => {
      const session = await openSession(browser, origin, { slow, ...options });
      sessions.push(session);
      return session;
    };
    let timer;
    let failure = null;
    let late = false;
    const limit = new Promise((_, reject) => {
      timer = setTimeout(() => {
        late = true;
        reject(new Error(`No result after ${check.timeout / 1000} seconds. The check or the page hangs, or the computer is far too busy.`));
      }, check.timeout);
    });
    try {
      await Promise.race([check.run({ open, fixtures, origin }), limit]);
    } catch (error) {
      failure = stripVTControlCharacters(String(error?.message || error)).slice(0, 600) + placesOf(error);
    }
    clearTimeout(timer);
    const leftOut = Boolean(failure && engine && needsChromium(failure));
    if (leftOut) failure = null;
    const unseen = await unseenFailure();
    if (late && unseen) failure += ' Before that, something failed that the check did not wait for: ' + unseen.slice(0, 600);
    // A new copy with a new browser does the next check.
    if (failure && (await hasEnded(browser, failure))) return { failure, ended: true, renew: true };
    if (failure) failure += await shownPages(sessions);
    const closed = await Promise.race([
      Promise.all(sessions.map((session) => session.close().catch(() => {}))).then(() => true),
      new Promise((resolve) => setTimeout(resolve, 10000, false)),
    ]);
    if (own && closed && !late) await own.then((path) => rm(path, { recursive: true, force: true }), () => {}); // The check has told why there are no samples.
    const forgotten = unseen ?? (await unseenFailure());
    if (!failure && !leftOut && forgotten) failure = 'Something failed that the check did not wait for: ' + forgotten.slice(0, 600);
    // A page stuck in an endless loop cannot be closed, and a check that took too long still goes on. Neither may disturb the next check.
    return { failure, leftOut, renew: late || !closed };
  }
  return { run, close: () => browser.close() };
}

async function runChecks() {
  const { part, list, again, names, ...options } = readOptions(process.argv.slice(2), {
    flags: ['list', 'again'],
    numbers: ['jobs', 'slow'],
    hint: 'There are --jobs N, --part N/M, --slow N, --again and --list.',
  });
  slow = options.slow ?? 1;
  // safaridriver has one session.
  const jobs = engine === 'safari' ? 1 : options.jobs ?? Math.min(8, Math.max(2, Math.round(availableParallelism() / 2)));
  const wanted = names.map((name) => name.toLowerCase());
  const all = [];
  for (const file of (await readdir(folder)).filter((name) => name.endsWith('.mjs')).sort()) all.push(...(await loadChecks(file)));
  const matches = (check, word) => check.file === word || check.area === word || check.tool === word || check.name.toLowerCase().includes(word);
  const unknown = wanted.filter((word) => !all.some((check) => matches(check, word)));
  if (unknown.length) throw new Error('No check matches: ' + unknown.join(', '));
  let queue = wanted.length ? all.filter((check) => wanted.some((word) => matches(check, word))) : all;
  if (part) queue = takePart(queue, part, cost);
  const given = queue.length;
  if (engine) queue = queue.filter((check) => !cannotWorkHere(check));
  let leftOut = 0; // checks that only turned out to need Chromium while they ran
  const name = ({ area, tool, name }) => `${area} / ${tool || ''} / ${name}`;
  if (list) return console.log(queue.map(name).join('\n'));
  if (!given) return console.log(`Part ${part.part}/${part.parts} has no checks, because there are fewer checks than parts.`);
  const target = testServer();
  if (!engine) await browserPath();
  const problem = await serverProblem(target);
  if (problem) throw new Error(problem);

  const samples = await mkdtemp(join(tmpdir(), 'localkit-checks-'));
  const checkOf = (job) => queue.find((check) => check.file === job.file && check.index === job.index);
  let failed = 0;
  let finished = 0;
  const repeated = new Set();
  const second = new Map(); // with --again: the checks that failed the first time, and what they said
  let late = 0; // how many of them passed the second time
  let run;
  let stopped = false;
  const start = (checks, copies) =>
    schedule({
      script: fileURLToPath(import.meta.url),
      env: { ...process.env, LOCALKIT_CHECKS_JOB: JSON.stringify({ origin: target.origin, samples, slow }) },
      jobs: checks.map(({ file, index }) => ({ file, index })),
      copies,
      // The copy itself stops a check that takes too long. This is for one that also blocks the copy.
      limit: (job) => checkOf(job).timeout + 120000,
      lost: (job, failure) => ({ failure }),
      works: finished + second.size > 0,
      onFewer: (problem) => console.log('The run goes on with one browser less. ' + problem),
      onResult({ failure, ended, leftOut: without }, job) {
        const check = checkOf(job);
        if (ended && !repeated.has(check)) {
          repeated.add(check);
          console.log(`The browser ended during this check, so it is repeated: ${name(check)}`);
          return 'again';
        }
        if (failure && again && !second.has(check)) {
          second.set(check, failure);
          console.log(`Failed the first time: ${name(check)}\n     ${failure}`);
          return;
        }
        finished++;
        if (without) leftOut++;
        if (!failure) {
          if (!second.has(check)) return;
          late++;
          console.log(`Passed the second time: ${name(check)}`);
          return;
        }
        failed++;
        console.log(`FAIL ${name(check)}\n     ${ended ? 'The browser ended during this check, twice. ' : ''}${failure}`);
      },
    });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
    process.on(signal, () => {
      if (stopped) return;
      stopped = true;
      const running = run.running().map((job) => name(checkOf(job)));
      console.log('Stopped. Still running: ' + (running.join('; ') || 'none'));
      run.stop();
    });
  // The reader of the output is gone, as in "npm run verify:checks | head".
  process.stdout.on('error', () => {
    stopped = true;
    run.stop();
  });
  let broken;
  try {
    run = start(queue.filter((check) => !check.alone), jobs);
    await run.done;
    if (!stopped) run = start(queue.filter((check) => check.alone), 1);
    await run.done;
    // So many failures do not come from a computer that stalls.
    if (second.size > 10) {
      for (const [check, failure] of second) console.log(`FAIL ${name(check)}\n     ${failure}`);
      failed += second.size;
      finished += second.size;
    } else if (second.size && !stopped) {
      run = start([...second.keys()], 1);
      await run.done;
    }
  } catch (error) {
    broken = error;
  }
  await run.stop();
  await rm(samples, { recursive: true, force: true });
  if (!broken || finished) console.log(`${finished - failed - leftOut} of ${given} checks passed${late ? `, ${late} of them the second time` : ''}${given + leftOut > queue.length ? `, ${given - queue.length + leftOut} cannot work in ${engine} and were left out` : ''}`);
  if (broken) throw broken;
  process.exitCode = failed || finished < queue.length ? 1 : 0;
}
