// The helpers that the checks use: what counts as a fault of the page, and when a tool or Studio is ready.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { engine } from '../other-browsers.mjs';
import { manualPdf } from '../pdf-samples.mjs';
import { runner } from './check-runner.mjs';
import { studio } from './pdf-pages.mjs';

// The code of Studios and widgets comes only when the check says so. Returns the function that says it.
async function held(page) {
  let release;
  const word = new Promise((done) => { release = done; });
  await page.route(/\/assets\/(?:suite-|widgets-|image-editor-)[^/]*\.js$/, async (route) => {
    await word;
    await route.continue().catch(() => {});
  });
  return release;
}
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
        if (request.url.startsWith('/open')) asked();
        else if (request.url.startsWith('/broken')) request.socket.destroy();
        else response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Page</title><link rel="icon" href="data:,">');
      });
      await new Promise((done) => server.listen(0, '127.0.0.1', done));
      try {
        const { page, log } = await open(), address = `http://127.0.0.1:${server.address().port}`;
        // WebKit does not ask for a script again whose page was left twice while it came, so each one has its own address.
        const ask = () => { window.stop = new AbortController(); fetch('/open', { signal: window.stop.signal }).catch(() => {}); };
        const worker = (i) => { new Worker('/open' + i, { type: 'module' }); }, part = (i) => { import('/open' + i).catch(() => {}); };
        const reload = () => page.reload(), next = () => page.goto(address + '/next'), blank = () => page.goto('about:blank');
        for (const [i, [open, leave]] of [[ask, reload], [ask, next], [ask, () => page.evaluate(() => window.stop.abort())], [worker, reload], [worker, blank], [part, next], [part, blank]].entries()) {
          await page.goto(address);
          const arrived = new Promise((done) => { asked = done; }), failed = page.waitForEvent('requestfailed');
          await page.evaluate(open, i);
          await arrived;
          await leave();
          assert.match((await failed).failure().errorText, /^(?:net::ERR_ABORTED|cancelled|Load request cancelled|NS_BINDING_ABORTED)$/); // Every browser says it in its own words.
        }
        // Firefox names the scripts that did not come.
        assert.deepEqual(log.splice(0).filter((line) => !/^console\.warning: .*Loading failed for the module with source/.test(line)), []);
        // Every browser gives the reason in its own words. Chromium's is the same here as for a page that was left.
        const missing = () => log.splice(0).filter((line) => line.startsWith('requestfailed: ')).map((line) => line.split(' ')[1]);
        await page.goto(address);
        for (const type of ['module', 'classic']) await page.evaluate((type) => new Promise((done) => { new Worker('/broken-' + type, { type }).onerror = done; }), type);
        assert.deepEqual(missing(), [address + '/broken-module', address + '/broken-classic']);
        await page.evaluate(() => fetch('/broken').catch(() => {}));
        server.closeAllConnections();
        await new Promise((done) => server.close(done));
        await page.evaluate(() => fetch('/gone').catch(() => {}));
        assert.deepEqual(missing(), [address + '/broken', address + '/gone']);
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
        const { page, openTool, close } = await open(), release = await held(page);
        // A check that looks at the loading itself goes on at once.
        await openTool(id, { loading: true });
        await page.locator('#tool-widget').getByText('Loading…').waitFor();
        assert.equal(await waits(page), 1, id);
        assert.equal(await page.locator(part).count(), 0, id);
        await page.evaluate(() => { window.earlier = true; });
        let opened = false;
        const opening = openTool(id).then(() => { opened = true; });
        // "Loading…" stands in the page that openTool() has opened.
        await page.waitForFunction(() => !window.earlier && document.querySelector('#tool-widget')?.textContent.includes('Loading…'));
        await new Promise((done) => setTimeout(done, 500));
        assert.equal(opened, false, id);
        release();
        await opening;
        assert.equal(await waits(page), 0, id);
        assert.equal(await page.locator(part).count(), 1, id);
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
    name: 'when a tool blocks its page right after its result, verify says so at the next tool and names both',
    timeout: 240000,
    async run({ origin }) {
      // The page hangs after verify has looked once for the heading of the next tool and waits for it. No time limit of
      // Playwright ends that wait.
      const inPage = `const look = Document.prototype.querySelector;
        Document.prototype.querySelector = function (wanted) {
          if (wanted !== 'main h1' || location.hash !== '#/tool/word-counter') return look.call(this, wanted);
          setTimeout(() => { for (;;); });
          return null;
        };`;
      const { code, output } = await runner('verify-tools.mjs', origin, ['json-minifier', 'word-counter'], () => false, { inPage });
      assert.match(output, /^FAIL word-counter The page does not answer any more\. \(this tool or json-minifier, which ran before it\)/m, output);
      assert.match(output, /^2 tools checked: 1 gave the exact result, .* 1 failed/m, output);
      assert.equal(code, 1, output);
    },
  },
  {
    name: 'when the tab of the tools with a form ends while a widget runs, the next tool is not blamed',
    timeout: 240000,
    async run({ origin }) {
      const folder = await mkdtemp(join(tmpdir(), 'lkt-'));
      try {
        // In place of the use of a widget: Pomodoro Timer ends the first tab of the browser, which is the one for the tools
        // with a form. Only Chromium has an address that does that. Elsewhere the tab is closed.
        const widgets = `export async function runWidget(id, { open }) {
          if (id !== 'pomodoro-timer') return { status: 'pass' };
          const { page } = await open(), form = page.context().browser().contexts()[0].pages().at(-1);
          const ended = form.waitForEvent('${engine ? 'close' : 'crash'}');
          form.${engine ? 'close()' : "goto('chrome://crash')"}.catch(() => {});
          await ended;
          return { status: 'pass' };
        }`;
        await writeFile(join(folder, 'hooks.mjs'), `export const load = async (url, context, next) => (url.endsWith('/verification/widgets.mjs') ? { format: 'module', source: ${JSON.stringify(widgets)}, shortCircuit: true } : next(url, context));`);
        await writeFile(join(folder, 'start.mjs'), `import { register } from 'node:module'; register('./hooks.mjs', import.meta.url);`);
        const env = { NODE_OPTIONS: `--no-deprecation --import=${pathToFileURL(join(folder, 'start.mjs'))}` };
        const verify = async (...tools) => (await runner('verify-tools.mjs', origin, tools, () => false, { env })).output.split('\n').filter((line) => /^FAIL|tools checked/.test(line)).map((line) => line.trim().replace(/, 0 load only.*known fault/, ''));
        assert.deepEqual(await verify('pomodoro-timer', 'raid-calculator', 'hash-identifier'), ['3 tools checked: 3 gave the exact result, 0 failed']);
        const named = 'FAIL word-counter After the result, while pomodoro-timer ran: The tab of the browser crashed or was closed.';
        assert.deepEqual(await verify('word-counter', 'pomodoro-timer', 'raid-calculator'), [named, '3 tools checked: 2 gave the exact result, 1 failed']);
        // Also when more widgets run before and after it
        assert.deepEqual(await verify('word-counter', 'stopwatch', 'pomodoro-timer', 'fake-terminal', 'snake-game'), [named, '5 tools checked: 4 gave the exact result, 1 failed']);
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'a check that cannot work in WebKit is left out there and counted, and runs in Chromium',
    async run({ origin }) {
      const { LOCALKIT_CHECKS_JOB: _, ...env } = process.env, program = fileURLToPath(new URL('../../verify-checks.mjs', import.meta.url));
      const run = (engine) => promisify(execFile)(process.execPath, [program, 'LK-487 a recorder that makes MP4', '--jobs', '1'], { env: { ...env, LOCALKIT_TEST_ORIGIN: origin, ENGINE: engine }, timeout: 150000 });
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
