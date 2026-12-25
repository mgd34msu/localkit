// Checks the programs that test LocalKit: tabs and servers that behave in an unusual way, and results that must not pass.
// LOCALKIT_RUNNER_FOLDER names another scripts folder to test, such as the one of an older version.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gpsJpeg, pixel } from '../metadata-samples.mjs';
import { leave } from '../studio.mjs';
import { runner } from './check-runner.mjs';

const never = () => false;
// Runs in the page and ends its tab as soon as the tool shows what `wanted` selects.
const endTab = (tool, wanted) => `setInterval(() => {
  if (location.hash !== '#/tool/${tool}' || !document.querySelector('${wanted}') || window.asked) return;
  window.asked = true;
  fetch('/end-tab').catch(() => {});
});`;
const failures = (output) => output.split('\n').filter((line) => line.startsWith('FAIL'));
const three = ['word-counter', 'raid-calculator', 'hash-identifier'];

export const checks = [
  // After the result, the next tool may already have begun when the tab ends. Its line names the one before, too.
  ...[
    ['while it works', '#tool-form', /^FAIL word-counter The tab of the browser crashed or was closed\./m],
    ['after its result', '#result > :not(.result-empty)', /^FAIL (word-counter|raid-calculator|hash-identifier) .*The tab of the browser crashed or was closed\./m],
  ].map(([when, wanted, line]) => ({
    name: `when a tab crashes in a tool ${when}, verify reports one tool, and the others pass`,
    timeout: 240000,
    async run({ origin }) {
      const { code, output } = await runner('verify-tools.mjs', origin, three, never, { inPage: endTab('word-counter', wanted) });
      assert.equal(failures(output).length, 1, output);
      assert.match(output, line);
      assert.match(output, /^3 tools checked: 2 gave the exact result, .* 1 failed/m, output);
      assert.equal(code, 1, output);
    },
  })),
  // One check over plain HTTP and one that also asks the server without a browser
  ...[
    ['verify-tools.mjs', three, /^3 tools checked: 3 gave the exact result, .* 0 failed/m],
    ['verify-checks.mjs', ['rates guessable passwords low', 'lk-219 mistakes'], /^(\d+) of \1 checks passed/m],
  ].map(([script, names, passed]) => ({
    name: `${script} reaches a server with HTTPS, a password and an IPv6 address`,
    timeout: 400000,
    async run({ origin }) {
      const options = { altered: { host: '::1', secure: true, password: 'a secret' }, env: { LOCALKIT_TEST_PASSWORD: 'a secret' } };
      const { code, output } = await runner(script, origin, names, never, options);
      assert.match(output, passed, output);
      assert.equal(code, 0, output);
    },
  })),
  {
    tool: 'pomodoro-timer',
    name: 'a widget that shows NaN or undefined does not pass',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('pomodoro-timer');
      await page.evaluate(() => document.querySelector('#tool-widget').append(Object.assign(document.createElement('p'), { textContent: 'Rest: NaN minutes', className: 'planted' })));
      await assert.rejects(leave(session), /Rest: NaN minutes/);
      await page.evaluate(() => document.querySelector('.planted').remove());
      await leave(session);
    },
  },
  {
    tool: 'gps-map-plot',
    name: 'advises to remove the position only when a photo has one, and names the tool for it',
    async run({ open }) {
      const folder = await mkdtemp(join(tmpdir(), 'lkg-'));
      try {
        const paths = Object.fromEntries(['one', 'two', 'none'].map((name) => [name, join(folder, name + '.jpg')]));
        for (const [name, path] of Object.entries(paths)) await writeFile(path, name === 'none' ? pixel : gpsJpeg(48.85, 2.29));
        const session = await open();
        const run = (names) => session.runTool('gps-map-plot', { files: names.map((name) => paths[name]) });
        const without = await run(['none']);
        assert.equal(without.text, 'None of these photos carried GPS coordinates.');
        assert.doesNotMatch(without.content, /Remove Metadata/);
        assert.match((await run(['one', 'none'])).content, /One photo shows where it was taken\. Remove Metadata deletes the position from JPEG, PNG and WebP files, so that you can share them without it\./);
        assert.match((await run(['one', 'two'])).content, /2 photos show where they were taken\. Remove Metadata/);
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },
  },
];
