// The programs that test LocalKit: what the log of a page leaves out, and how the unit tests measure time.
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

test('unit tests measure processor time only with processorTime(), which knows how fast the computer is', async () => {
  const folder = new URL('./', import.meta.url), direct = 'process.' + 'cpuUsage';
  const names = (await readdir(folder)).filter((name) => name.endsWith('.test.mjs'));
  const texts = await Promise.all(names.map((name) => readFile(new URL(name, folder), 'utf8')));
  assert.deepEqual(names.filter((_, i) => texts[i].includes(direct)), []);
});
