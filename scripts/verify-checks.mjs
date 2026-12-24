// Runs the regression checks in scripts/verification/checks/ against a running LocalKit server.
//
//   npm run verify:checks                          every check
//   npm run verify:checks -- text json-formatter   only these check files, tool ids or words from a check's name
//
// LOCALKIT_TEST_ORIGIN    server to test, default http://127.0.0.1:8318
// LOCALKIT_TEST_CHROMIUM  browser to use, default Playwright's own or an installed Chromium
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
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, openSession } from './verification/browser.mjs';

const folder = fileURLToPath(new URL('./verification/checks/', import.meta.url));
const origin = new URL(process.env.LOCALKIT_TEST_ORIGIN || 'http://127.0.0.1:8318').origin;
const wanted = process.argv.slice(2).map((word) => word.toLowerCase());

const all = [];
for (const file of (await readdir(folder)).filter((name) => name.endsWith('.mjs')).sort()) {
  const area = file.slice(0, -4);
  for (const check of (await import(join(folder, file))).checks) all.push({ area, ...check });
}
const matches = (check, word) => check.area === word || check.tool === word || check.name.toLowerCase().includes(word);
const unknown = wanted.filter((word) => !all.some((check) => matches(check, word)));
if (unknown.length) {
  console.error('No check matches: ' + unknown.join(', '));
  process.exit(2);
}
const queue = wanted.length ? all.filter((check) => wanted.some((word) => matches(check, word))) : all;
await fetch(origin + '/healthz').catch(() => {
  console.error(`No LocalKit server answers at ${origin}. Start it with "npm start" or set LOCALKIT_TEST_ORIGIN.`);
  process.exit(2);
});

let fixtureFolder;
const fixtures = () =>
  (fixtureFolder ??= (async () => {
    const { makeFixtures } = await import('./verification/fixtures.mjs');
    const directory = join(await mkdtemp(join(tmpdir(), 'localkit-checks-')), 'fixtures');
    await makeFixtures(directory);
    return directory;
  })());

const total = queue.length;
const failures = [];
async function worker() {
  let browser = await launchBrowser();
  for (let check = queue.shift(); check; check = queue.shift()) {
    const sessions = [];
    const open = async (options) => {
      const session = await openSession(browser, origin, options);
      sessions.push(session);
      return session;
    };
    let timer;
    const limit = check.timeout || 60000;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`No result after ${limit / 1000} seconds`)), limit);
    });
    try {
      await Promise.race([check.run({ open, fixtures, origin }), late]);
    } catch (error) {
      failures.push(check);
      console.log(`FAIL ${check.area} / ${check.tool || ''} / ${check.name}\n     ${String(error?.message || error).slice(0, 600)}`);
    }
    clearTimeout(timer);
    const closed = await Promise.race([
      Promise.all(sessions.map((session) => session.close().catch(() => {}))).then(() => true),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
    if (!closed) {
      // A page stuck in an endless loop cannot be closed, so continue in a new browser.
      browser.close().catch(() => {});
      browser = await launchBrowser();
    }
  }
  await browser.close().catch(() => {});
}
await Promise.all(Array.from({ length: Math.min(4, total) }, worker));
if (fixtureFolder) await rm(join(await fixtureFolder, '..'), { recursive: true, force: true });
console.log(`${total - failures.length} of ${total} checks passed`);
process.exit(failures.length ? 1 : 0);
