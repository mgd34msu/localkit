// Checks "npm run verify" itself: a LocalKit that is broken on purpose must not pass.
// LOCALKIT_VERIFIER_SCRIPT names another verify-tools.mjs to test, such as the one of an older version.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { alteredServer } from '../altered-server.mjs';
import { slower } from '../browser.mjs';
import { engine } from '../other-browsers.mjs';
import { browserPath } from '../target.mjs';

const script = process.env.LOCALKIT_VERIFIER_SCRIPT || fileURLToPath(new URL('../../verify-tools.mjs', import.meta.url));

// Runs the verifier against `origin`, altered as described in altered-server.mjs. A run ends after `seconds` at the
// latest, which is long, because a busy computer needs several times as long. Two browsers for each run are enough,
// because several checks run side by side.
// `stopAt` is an output after which the run gets the signal to stop, twice, as npm does it. `stopWhen` is a file or
// folder of the run instead, such as "fixtures".
const seconds = 230;
export async function verify(origin, args, { stopAt, stopWhen, env = {}, ...altered } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'lkv-'));
  const server = await alteredServer(origin, altered);
  const { LOCALKIT_CHECKS_JOB, LOCALKIT_TEST_PASSWORD, LOCALKIT_TEST_RESULTS, ...inherited } = process.env;
  try {
    const child = spawn(process.execPath, [script, ...(args.includes('--jobs') ? [] : ['--jobs', '2']), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...inherited, TMPDIR: folder, LOCALKIT_TEST_ORIGIN: server.origin, LOCALKIT_TEST_CHROMIUM: await browserPath(), ...env },
    });
    let output = '', isTwice = false;
    const stop = () => child.kill('SIGTERM');
    const read = (part) => {
      output += part;
      // A second signal while the browsers are closed changes nothing. All of that can take less than 50 ms.
      if (!isTwice && /^Stopped after/m.test(output)) { isTwice = true; stop(); }
      if (!stopAt?.test(output)) return;
      stopAt = null;
      stop();
    };
    const look = setInterval(async () => {
      if (!stopWhen) return clearInterval(look);
      for (const name of await readdir(folder))
        if (stopWhen && (await readdir(join(folder, name)).catch(() => [])).includes(stopWhen)) {
          stopWhen = undefined;
          stop();
        }
    }, 20);
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', read);
    const timer = setTimeout(() => child.kill('SIGKILL'), seconds * 1000);
    const code = await new Promise((resolve) => child.on('close', (code, signal) => resolve(signal ?? code)));
    clearTimeout(timer);
    clearInterval(look);
    const folders = (await readdir(folder)).filter((name) => name.startsWith('localkit-'));
    const left = [];
    const results = {};
    for (const name of folders) {
      left.push(...(await readdir(join(folder, name))));
      const file = await readFile(join(folder, name, 'results.json'), 'utf8').catch(() => '{"results":[]}');
      for (const row of JSON.parse(file).results) results[row.id] = row;
    }
    return { code, output, folders, left, results };
  } finally {
    server.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
export const passed = (run, id) => assert.equal(run.results[id]?.status, 'pass', `${id}: ${run.output}`);
export const failed = (run, id, reason) => {
  assert.equal(run.results[id]?.status, 'fail', `${id} should fail: ${run.output}`);
  if (reason) assert.match(run.results[id].error, reason);
};

const inTool = (id) => `location.hash.includes('/tool/${id}')`;
// Changes the settings of a tool in the moment when it is started.
const otherSettings = (tools) => `
  document.addEventListener('click', (event) => {
    if (!event.target.closest?.('#run')) return;
    const other = Object.entries(${JSON.stringify(tools)}).find(([id]) => location.hash.endsWith('/tool/' + id))?.[1] ?? {};
    for (const [name, value] of Object.entries(other)) document.querySelector('#tool-form').elements.namedItem(name).value = value;
  }, true);`;

const all = [
  {
    tool: 'crc32-tool',
    name: 'LK-272 tools that show BROKEN instead of every value fail',
    async run({ origin }) {
      const ids = ['crc32-tool', 'raid-calculator', 'snowflake-decoder', 'late-fee-calculator', 'voltage-drop-calculator'];
      const run = await verify(origin, ids, {
        script: `new MutationObserver(() => {
          const values = '#result .stats dd, #result tbody td, #result .text-output, #result .result-note';
          for (const node of document.querySelectorAll(values)) if (node.textContent !== 'BROKEN') node.textContent = 'BROKEN';
        }).observe(document, { subtree: true, childList: true });`,
      });
      for (const id of ids) failed(run, id);
      assert.equal(run.code, 1);
    },
  },
  {
    tool: 'raid-calculator',
    name: 'LK-272 one wrong value among right ones makes a tool fail',
    async run({ origin }) {
      // [the value as it should be, what is shown instead], and where
      const wrong = {
        'raid-calculator': ['dd', '67%', '60%'],
        'battery-runtime-calculator': ['dd', '3.8 h', '7.5 h'],
        'word-counter': ['dd', '1 min', '5 min'],
        'sleep-calculator': ['td', '6 cycles (9.0 h)', '6 cycles (90.0 h)'],
        'csv-missing': ['td', '0', '3'],
        'http-status': ['td', 'Internal Server Error', 'Not Implemented'],
        'mime-lookup': ['td', 'application/pdf', 'text/pdf'],
      };
      const run = await verify(origin, Object.keys(wrong), {
        script: `new MutationObserver(() => {
          const [cell, from, to] = ${JSON.stringify(wrong)}[location.hash.split('/tool/')[1]] ?? [];
          for (const node of cell ? document.querySelectorAll('#result ' + cell) : []) if (node.textContent === from) node.textContent = to;
        }).observe(document, { subtree: true, childList: true });`,
      });
      for (const id of Object.keys(wrong)) failed(run, id);
    },
  },
  {
    tool: 'pdf-n-up',
    name: 'LK-272 PDF pages with words at another place or another part of the paper make a tool fail',
    async run({ origin }) {
      const other = {
        'pdf-header-footer': { header: 'Footer fixture', footer: 'Header fixture' },
        'pdf-crop': { x: 100 },
        'pdf-watermark': { size: 12 },
        'crop-marks': { length: 1 },
        'pdf-redact': { height: 10 },
      };
      const run = await verify(origin, Object.keys(other), { script: otherSettings(other) });
      for (const id of Object.keys(other)) failed(run, id);
    },
  },
  {
    tool: 'image-watermark',
    name: 'LK-272 other words in a picture, other loudness and another kind of noise make a tool fail',
    async run({ origin }) {
      const run = await verify(origin, ['image-watermark', 'instagram-post-image', 'normalize-audio', 'noise-generator', 'tone-generator'], {
        script:
          otherSettings({ 'normalize-audio': { level: -10 }, 'noise-generator': { shape: 'Brown' }, 'tone-generator': { volume: 15 } }) +
          `const { fillText, strokeText } = CanvasRenderingContext2D.prototype;
          const backwards = (draw) => function (text, ...rest) {
            return draw.call(this, new Error().stack.includes('/assets/') ? [...text].reverse().join('') : text, ...rest);
          };
          Object.assign(CanvasRenderingContext2D.prototype, { fillText: backwards(fillText), strokeText: backwards(strokeText) });`,
      });
      for (const id of ['image-watermark', 'instagram-post-image', 'normalize-audio', 'noise-generator', 'tone-generator']) failed(run, id);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-273 Studios that do nothing or export nothing fail',
    async run({ origin }) {
      const run = await verify(origin, ['vector-suite', 'data-suite', 'pdf-suite'], {
        script: `
          setInterval(() => {
            const panel = document.querySelector('#tool-widget .widget-panel:not([data-empty])');
            if (panel && ${inTool('vector-suite')}) panel.parentElement.innerHTML = '<div class="widget-panel" data-empty>nothing works here</div>';
          }, 20);
          const RealBlob = Blob;
          window.Blob = class extends RealBlob {
            constructor(parts, options) {
              super(/csv|pdf/.test(options?.type) ? [] : parts, options);
            }
          };`,
      });
      for (const id of ['vector-suite', 'data-suite', 'pdf-suite']) failed(run, id);
      assert.equal(run.code, 1);
    },
  },
  {
    tool: 'image-editor',
    name: 'LK-273 a Studio that saves no picture or refuses the right password and a widget that does not react fail',
    async run({ origin }) {
      const run = await verify(origin, ['image-editor', 'vault-suite', 'logic-gates'], {
        script: `
          HTMLCanvasElement.prototype.toBlob = (done) => done(null);
          crypto.subtle.deriveBits = async () => crypto.getRandomValues(new Uint8Array(32)).buffer;
          document.addEventListener('change', (event) => event.target.matches('[data-gate]') && event.stopImmediatePropagation(), true);`,
      });
      for (const id of ['image-editor', 'vault-suite', 'logic-gates']) failed(run, id);
      assert.equal(run.code, 1);
    },
  },
  {
    tool: 'snake-game',
    name: 'LK-273 a game that counts double fails, and the calendars pass where the next day has begun',
    async run({ origin }) {
      const run = await verify(origin, ['snake-game', 'habit-tracker', 'calendar-planner'], {
        env: { TZ: 'Pacific/Auckland' },
        script: `new MutationObserver(() => {
          const status = ${inTool('snake-game')} && document.querySelector('#tool-widget [role=status]');
          if (status && /Score 10/.test(status.textContent)) status.textContent = status.textContent.replace('Score 10', 'Score 20');
        }).observe(document, { subtree: true, childList: true });`,
      });
      failed(run, 'snake-game', /It eats and grows/);
      passed(run, 'habit-tracker');
      passed(run, 'calendar-planner');
    },
  },
  {
    tool: 'pdf-suite',
    name: 'LK-273 an error shortly after a Studio opened or after a tool showed its result makes it fail',
    async run({ origin }) {
      const run = await verify(origin, ['pdf-suite', 'json-formatter', '--jobs', '2'], {
        script: `
          const later = (time) => setTimeout(() => { throw new Error('late fault'); }, time);
          new MutationObserver((_, observer) => {
            if (!${inTool('pdf-suite')} || !document.querySelector('#tool-widget .widget-panel')) return;
            observer.disconnect();
            later(400);
          }).observe(document, { subtree: true, childList: true });
          new MutationObserver((_, observer) => {
            if (!${inTool('json-formatter')} || !document.querySelector('#result .text-output')) return;
            observer.disconnect();
            later(300);
          }).observe(document, { subtree: true, childList: true });`,
      });
      failed(run, 'pdf-suite', /late fault/);
      failed(run, 'json-formatter', /late fault/);
      assert.equal(run.code, 1);
    },
  },
  {
    tool: 'url-status-batch',
    name: 'LK-854 a running server shown as Unreachable and a step that the page policy stops make a tool fail',
    async run({ origin }) {
      const run = await verify(origin, ['url-status-batch', 'json-formatter'], {
        script: `
          // The page asks other servers through the worker lan-request.js, version 1.1.0 did it itself.
          const { fetch } = window;
          window.fetch = (address, ...rest) =>
            /^http/.test(address) && new URL(address).origin !== location.origin ? Promise.reject(new TypeError('Failed to fetch')) : fetch(address, ...rest);
          const RealWorker = Worker;
          window.Worker = function (address, options) {
            if (!String(address).includes('lan-request')) return new RealWorker(address, options);
            const silent = { postMessage: ({ id }) => setTimeout(() => silent.onmessage({ data: { id, reached: false, status: null, ms: 1 } })), terminate() {} };
            return silent;
          };
          document.addEventListener('click', (event) => {
            if (event.target.closest?.('#run') && ${inTool('json-formatter')}) event.target.setAttribute('onclick', 'void 0');
          }, true);`,
      });
      failed(run, 'url-status-batch');
      failed(run, 'json-formatter', /page policy/);
    },
  },
  {
    tool: 'json-formatter',
    name: 'LK-700 a server at another address, with a password and a self-signed certificate, is tested itself',
    async run({ origin }) {
      const run = await verify(origin, ['json-formatter', 'countdown-timer'], {
        host: '127.0.0.2',
        secure: true,
        password: 'verify me',
        env: { LOCALKIT_TEST_PASSWORD: 'verify me' },
      });
      passed(run, 'json-formatter');
      passed(run, 'countdown-timer');
      assert.equal(run.code, 0);
    },
  },
  {
    tool: 'json-formatter',
    name: 'LK-701 a run without failures leaves only results.json',
    async run({ origin }) {
      const run = await verify(origin, ['json-formatter']);
      passed(run, 'json-formatter');
      assert.deepEqual(run.left, ['results.json']);
    },
  },
  {
    tool: 'csv-studio',
    name: 'LK-701 a stopped run names the tool it was at and keeps the results',
    async run({ origin }) {
      const run = await verify(origin, ['csv-studio', 'json-formatter', '--jobs', '2'], {
        stopAt: /FAIL json-formatter/,
        script: `document.addEventListener('click', (event) => {
          if (!event.target.closest?.('#run')) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          if (${inTool('json-formatter')}) document.querySelector('#result').innerHTML = '<p class="error">Stopped here</p>';
        }, true);`,
      });
      assert.match(run.output, /Stopped after 1 of 2 tools\. Still running: csv-studio/);
      failed(run, 'json-formatter');
      assert.doesNotMatch(run.output, /has been closed|\n +at /);
      assert.deepEqual(run.left.sort(), ['fixtures', 'results.json']);
      assert.equal(run.code, 1);
    },
  },
  {
    tool: 'crc32-tool',
    name: 'LK-701 a run without a working browser or stopped while the samples are made leaves no folder',
    async run({ origin }) {
      const none = await verify(origin, ['crc32-tool'], { env: { LOCALKIT_TEST_CHROMIUM: '/bin/false', ...(engine && { ENGINE_SERVER: 'ws://127.0.0.1:9' }) } });
      assert.equal(none.code, 2, none.output);
      assert.doesNotMatch(none.output, /\n +at /);
      assert.deepEqual(none.folders, []);
      const stopped = await verify(origin, ['crc32-tool'], { stopWhen: 'fixtures' });
      assert.match(stopped.output, /^Stopped while the sample files were made\.\n$/);
      assert.deepEqual(stopped.folders, []);
    },
  },
  {
    tool: 'reverse-lines',
    name: 'LK-703 a tool that freezes while its form is filled fails alone',
    async run({ origin }) {
      const run = await verify(origin, ['reverse-lines', 'sort-lines', 'line-numbers', 'uppercase', '--jobs', '1'], {
        script: `document.addEventListener('input', () => { while (${inTool('reverse-lines')}); }, true);`,
      });
      failed(run, 'reverse-lines', /does not answer any more/);
      for (const id of ['sort-lines', 'line-numbers', 'uppercase']) passed(run, id);
      assert.equal(run.code, 1);
    },
  },
  {
    tool: 'csv-studio',
    name: 'LK-703 a tool in an endless loop is named and the run goes on',
    async run({ origin }) {
      const run = await verify(origin, ['csv-studio', 'json-formatter', '--timeout', '20'], {
        script: `document.addEventListener('click', (event) => {
          if (!event.target.closest?.('#run') || !location.hash.includes('csv-studio')) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          setTimeout(() => { for (;;); }, 200);
        }, true);`,
      });
      failed(run, 'csv-studio', new RegExp(`No answer after ${20 * slower} seconds`));
      assert.match(run.output, /FAIL csv-studio No answer/);
      passed(run, 'json-formatter');
      assert.equal(run.code, 1);
    },
  },
];
export const checks = all.map((check) => ({ timeout: (seconds + 10) * 1000, ...check }));
