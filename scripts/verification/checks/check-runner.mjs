// Checks "npm run verify:checks" and "npm run verify" themselves, with a browser that ends in the middle of the work, and
// the helpers that make checks independent of speed.
// LOCALKIT_RUNNER_FOLDER names another scripts folder to test, such as the one of an older version.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { alteredServer } from '../altered-server.mjs';
import { fillText, paste, processorTime } from '../browser.mjs';
import { browserPath } from '../target.mjs';

const scripts = process.env.LOCALKIT_RUNNER_FOLDER || fileURLToPath(new URL('../../', import.meta.url));

// Runs one of the two runners with one browser. The browser is killed when the page is asked for and `ends(n)` is true
// for the n-th time. `inPage` runs in every page before LocalKit does. When it asks for /end-tab, the process of its tab
// is killed. `altered` and `env` change the server and the settings of the run.
export async function runner(script, origin, args, ends, { inPage, altered, env } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'lkr-'));
  const [browser, pids] = [join(folder, 'browser'), join(folder, 'pids')];
  await writeFile(browser, `#!/bin/sh\necho $$ >> '${pids}'\nexec '${await browserPath()}' "$@"\n`);
  await chmod(browser, 0o755);
  let pages = 0;
  const onRequest = async (path) => {
    if (path === '/end-tab') {
      const parents = new Map(execFileSync('ps', ['-eo', 'pid=,ppid=,args='], { maxBuffer: 1e9 }).toString().trim().split('\n').map((line) => line.trim().match(/^(\d+)\s+(\d+)\s*(.*)$/).slice(1)).map(([pid, parent, command]) => [pid, { parent, command }]));
      const main = (await readFile(pids, 'utf8')).trim().split('\n').at(-1);
      const below = (pid) => pid === main || (parents.has(pid) && below(parents.get(pid).parent));
      for (const [pid, { command }] of parents) if (command.includes('--type=renderer') && below(pid)) process.kill(Number(pid), 'SIGKILL');
    }
    if (path !== '/' || !ends(pages++)) return;
    process.kill(Number((await readFile(pids, 'utf8')).trim().split('\n').at(-1)), 'SIGKILL');
  };
  const server = await alteredServer(origin, { onRequest, script: inPage, ...altered });
  const { LOCALKIT_CHECKS_JOB, LOCALKIT_TEST_PASSWORD, LOCALKIT_TEST_RESULTS, ...inherited } = process.env;
  try {
    const child = spawn(process.execPath, [join(scripts, script), '--jobs', '1', ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...inherited, TMPDIR: folder, LOCALKIT_TEST_ORIGIN: server.origin, LOCALKIT_TEST_CHROMIUM: browser, ...env },
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (part) => (output += part));
    const code = await new Promise((resolve) => child.on('close', (code, signal) => resolve(signal ?? code)));
    return { code, output };
  } finally {
    server.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

// The first request comes from the look at the server before the run.
const once = (n) => n === 1;
const always = (n) => n > 0;

export const checks = [
  {
    name: 'verify:checks repeats a check whose browser ended, and goes on with a new browser',
    async run({ origin }) {
      const { code, output } = await runner('verify-checks.mjs', origin, ['compose-generator'], once);
      assert.match(output, /^The browser ended during this check, so it is repeated: quoting \/ compose-generator /m, output);
      assert.doesNotMatch(output, /FAIL/);
      assert.match(output, /(\d+) of \1 checks passed/);
      assert.equal(code, 0, output);
    },
  },
  {
    name: 'verify:checks names a check whose browser ends every time',
    async run({ origin }) {
      const { code, output } = await runner('verify-checks.mjs', origin, ['compose-generator'], always);
      const [, failed, all] = output.match(/^(\d+) of (\d+) checks passed/m) ?? assert.fail(output);
      assert.equal(output.match(/^FAIL .*\n +The browser ended during this check, twice\./gm)?.length, all - failed, output);
      assert.ok(all - failed > 0, output);
      assert.equal(code, 1);
    },
  },
  {
    name: 'verify:checks --again gives a check that failed a second try and names it',
    async run({ origin }) {
      const failing = (times) => ({ inPage: () => (times-- > 0 ? "setTimeout(() => { throw new Error('as if by chance'); });" : '') });
      const all = ['quoting / docker-run-builder', 'quoting / compose-generator / LK-181'], words = ['LK-180', 'LK-181'];
      const once = await runner('verify-checks.mjs', origin, [...words, '--again'], () => false, failing(1));
      assert.match(once.output, /^Failed the first time: quoting \/ docker-run-builder \/ LK-180 [^]*as if by chance[^]*^Passed the second time: quoting \/ docker-run-builder \/ LK-180 .*\n2 of 2 checks passed, 1 of them the second time$/m, once.output);
      assert.doesNotMatch(once.output, /FAIL/);
      assert.equal(once.code, 0, once.output);
      const always = await runner('verify-checks.mjs', origin, [...words, '--again'], () => false, failing(1000));
      for (const name of all) assert.equal(always.output.split('\n').filter((line) => line.startsWith('Failed the first time: ' + name) || line.startsWith('FAIL ' + name)).length, 2, always.output);
      assert.match(always.output, /^0 of 2 checks passed$/m, always.output);
      assert.equal(always.code, 1);
      const usual = await runner('verify-checks.mjs', origin, words, () => false, failing(1));
      assert.match(usual.output, /^FAIL quoting \/ docker-run-builder \/ LK-180 [^]*^1 of 2 checks passed$/m, usual.output);
      assert.equal(usual.code, 1);
    },
  },
  {
    name: 'verify repeats a tool whose browser ended, and goes on with a new browser',
    async run({ origin }) {
      const { code, output } = await runner('verify-tools.mjs', origin, ['word-counter', 'json-minifier', 'crc32-tool'], once);
      assert.match(output, /^The browser ended during [\w-]+, so it is repeated\.$/m, output);
      assert.match(output, /^3 tools checked: 3 gave the exact result, .* 0 failed$/m, output);
      assert.equal(code, 0, output);
    },
  },
  {
    tool: 'sort-lines',
    name: 'a long text is pasted into a field at once, and the page takes it over',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('sort-lines');
      const input = page.locator('#tool-form [name="input"]');
      await input.evaluate((node) => {
        window.events = [];
        node.addEventListener('input', (event) => window.events.push(event.inputType));
      });
      const lines = Array.from({ length: 5000 }, (_, i) => 'line ' + String(5000 - i).padStart(4, '0'));
      const time = await processorTime(page, () => fillText(input, lines.join('\n')));
      assert.deepEqual(await page.evaluate(() => window.events), ['insertFromPaste']);
      assert.equal(await input.inputValue(), lines.join('\n'));
      assert.ok(time < 5000, `${time} ms`);
      // The tool runs by itself after the change.
      await page.waitForFunction(() => /^line 0001\nline 0002\n/.test(document.querySelector('#result .text-output')?.textContent));
      await paste(input, 'b\na');
      await page.waitForFunction(() => document.querySelector('#result .text-output')?.textContent.trim() === 'a\nb');
    },
  },
  {
    name: 'the processor time of a page leaves out the time in which it waits',
    async run({ open }) {
      const { page } = await open();
      const work = (steps) => page.evaluate((steps) => { let sum = 0; for (let i = 0; i < steps; i++) sum = (sum + i * 3) | 0; return sum; }, steps);
      const waiting = await processorTime(page, () => page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1500))));
      const busy = await processorTime(page, () => work(3e8));
      assert.ok(waiting < 300, `${waiting} ms for waiting`);
      assert.ok(busy > 50, `${busy} ms for a long loop`);
    },
  },
];
