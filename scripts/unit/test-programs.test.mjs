// The programs that test LocalKit: what the log of a page leaves out, how the unit tests measure time, and samples that
// are the same in every run, and which checks cannot work in Firefox and WebKit.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { openSession } from '../verification/browser.mjs';
import { cannotWork, needsChromium, whyNot } from '../verification/other-browsers.mjs';

test('a request that the page canceled is no fault, whatever the browser calls it, and every other failed request is', async () => {
  const page = new EventEmitter();
  const context = { setDefaultTimeout() {}, newPage: async () => page };
  const browser = Object.assign(new EventEmitter(), { newContext: async () => context });
  const { log } = await openSession(browser, 'http://127.0.0.1:1');
  const failed = (reason) => page.emit('requestfailed', { url: () => 'http://127.0.0.1:1/words.json', failure: () => reason && { errorText: reason } });
  // Chromium, Firefox, and WebKit on macOS and Linux
  for (const reason of ['net::ERR_ABORTED', 'NS_BINDING_ABORTED', 'cancelled', 'Load request cancelled']) failed(reason);
  assert.deepEqual(log, []);
  const faults = ['net::ERR_CONNECTION_REFUSED', 'net::ERR_CONNECTION_ABORTED', 'net::ERR_EMPTY_RESPONSE', 'net::ERR_FAILED', 'csp', 'NS_ERROR_CONNECTION_REFUSED', 'NS_ERROR_NET_RESET', 'Could not connect to the server.', 'The network connection was lost.', undefined];
  faults.forEach(failed);
  assert.deepEqual(log, faults.map((reason) => `requestfailed: http://127.0.0.1:1/words.json ${reason}`));
});

test('what WebKit writes about a file in memory that the page took back is no fault, and other refused addresses are', async () => {
  const page = new EventEmitter(), browser = Object.assign(new EventEmitter(), { newContext: async () => ({ setDefaultTimeout() {}, newPage: async () => page }) });
  const { log } = await openSession(browser, 'http://127.0.0.1:1');
  const say = (text) => { page.emit('pageerror', new Error(text)); page.emit('console', { type: () => 'error', text: () => text }); };
  say('ttp://127.0.0.1:1/31fec35d-5786-48c5-8cfa-6ed97b5daf61 due to access control checks.');
  assert.deepEqual(log, []);
  const refused = 'Fetch API cannot load http://127.0.0.1:2/words.json due to access control checks.';
  say(refused);
  assert.deepEqual(log, ['pageerror: ' + refused, 'console.error: ' + refused]);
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

test('each check that cannot work in Firefox or WebKit is there, and has a reason', async () => {
  const folder = new URL('../verification/checks/', import.meta.url);
  for (const [browser, file, begin, reason] of cannotWork) {
    assert.match(browser, /^(?:firefox|webkit)$/);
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

test('the size of the start file is also tested on GitHub, where the other unit tests run before the build', async () => {
  const steps = await readFile(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'), job = steps.slice(steps.indexOf('\n  unit:'), steps.indexOf('\n  build:'));
  const build = job.indexOf('npm run build'), size = job.indexOf('node --test scripts/unit/start-size.test.mjs');
  assert.ok(build > 0 && size > build, 'start-size.test.mjs does not run after the build');
});
