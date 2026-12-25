// The programs that test LocalKit: what the log of a page leaves out, how the unit tests measure time, and samples that
// are the same in every run.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { openSession } from '../verification/browser.mjs';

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
