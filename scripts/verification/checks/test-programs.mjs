// The helpers that the checks use: what counts as a fault of the page, and when a tool or Studio is ready.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { manualPdf } from '../pdf-samples.mjs';
import { studio } from './pdf-pages.mjs';

// The code of Studios and widgets comes 1.5 seconds late, long after "Loading…" has taken its place.
const late = (page) => page.route(/\/assets\/(?:suite-|widgets-|image-editor-)[^/]*\.js$/, async (route) => {
  await new Promise((done) => setTimeout(done, 1500));
  await route.continue().catch(() => {});
});
// The engine for PDF files draws in steps, each with the next picture of the page.
const drawLate = () => {
  const next = window.requestAnimationFrame;
  window.requestAnimationFrame = (step) => setTimeout(() => next.call(window, step), 1000);
};
const waits = (page) => page.locator('#tool-widget [data-studio-wait]').count();

export const checks = [
  {
    name: 'a request that ends because the page is left is no fault, one that the server does not answer is',
    async run({ open }) {
      let asked;
      const server = createServer((request, response) => {
        if (request.url === '/open') asked();
        else if (request.url === '/broken') request.socket.destroy();
        else response.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>Page</title><link rel="icon" href="data:,">');
      });
      await new Promise((done) => server.listen(0, '127.0.0.1', done));
      try {
        const { page, log } = await open(), address = `http://127.0.0.1:${server.address().port}`;
        for (const leave of [() => page.reload(), () => page.goto(address + '/next'), () => page.evaluate(() => window.stop.abort())]) {
          await page.goto(address);
          const arrived = new Promise((done) => { asked = done; }), failed = page.waitForEvent('requestfailed');
          await page.evaluate(() => { window.stop = new AbortController(); fetch('/open', { signal: window.stop.signal }).catch(() => {}); });
          await arrived;
          await leave();
          assert.equal((await failed).failure().errorText, 'net::ERR_ABORTED');
        }
        assert.deepEqual(log, []);
        await page.evaluate(() => fetch('/broken').catch(() => {}));
        server.closeAllConnections();
        await new Promise((done) => server.close(done));
        await page.evaluate(() => fetch('/gone').catch(() => {}));
        assert.deepEqual(log.filter((line) => line.startsWith('requestfailed')), [`requestfailed: ${address}/broken net::ERR_EMPTY_RESPONSE`, `requestfailed: ${address}/gone net::ERR_CONNECTION_REFUSED`]);
      } finally {
        server.closeAllConnections();
        server.close();
      }
    },
  },
  {
    name: 'a tool counts as open when its Studio or widget is there, not while "Loading…" stands in its place',
    async run({ open }) {
      for (const [id, part] of [['vector-suite', '.vector-studio [role=status]'], ['stopwatch', '[data-lap]']]) {
        const { page, openTool, close } = await open();
        await late(page);
        await openTool(id);
        assert.equal(await waits(page), 0, id);
        assert.equal(await page.locator(part).count(), 1, id);
        // A check that looks at the loading itself goes on at once.
        await openTool(id, { loading: true });
        assert.equal(await page.locator(part).count(), 0, id);
        await page.locator('#tool-widget').getByText('Loading…').waitFor();
        assert.equal(await waits(page), 1, id);
        await close();
      }
      // A part that cannot be loaded ends the waiting, too.
      const { page, openTool } = await open();
      await page.route(/\/assets\/suite-vector-[^/]*\.js$/, (route) => route.abort());
      await openTool('vector-suite');
      assert.match(await page.locator('#tool-widget [role=alert]').innerText(), /could not be loaded/);
    },
  },
  {
    name: 'a check that cannot work in WebKit is left out there and counted, and runs in Chromium',
    async run({ origin }) {
      const { LOCALKIT_CHECKS_JOB: _, ...env } = process.env, program = fileURLToPath(new URL('../../verify-checks.mjs', import.meta.url));
      const run = (engine) => promisify(execFile)(process.execPath, [program, 'LK-262 a phone that lies flat', '--jobs', '1'], { env: { ...env, LOCALKIT_TEST_ORIGIN: origin, ENGINE: engine }, timeout: 150000 });
      assert.equal((await run('webkit')).stdout.trim(), '0 of 1 checks passed, 1 cannot work in webkit and were left out');
      assert.equal((await run('')).stdout.trim(), '1 of 1 checks passed');
    },
  },
  {
    tool: 'pdf-suite',
    name: 'a check of PDF Studio begins when the first page is drawn, also when that comes long after the document',
    async run({ open }) {
      const app = await studio(open, { name: 'manual.pdf', mimeType: 'application/pdf', buffer: manualPdf(5) }, { init: drawLate });
      assert.match(await app.page.locator('[data-page-info]').textContent(), /^Page 1 of 5/);
      await app.goTo(3);
      assert.equal(await app.page.locator('[data-page-jump]').inputValue(), '3');
    },
  },
];
