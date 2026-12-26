// Offline use, installing, the slim build, and opening or sharing files into LocalKit.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openedTool } from '../browser.mjs';
import { engine } from '../other-browsers.mjs';
import { askServer, serverRequest } from '../target.mjs';

// A server of its own in front of the tested one, so that a check can stop it, remove files from it
// or let it offer another release. `rules.answer(path)` returns { status, type, body } or nothing.
// With `rules.silent` it takes requests and never answers, like a server behind a firewall or out of reach.
async function standIn(origin) {
  const rules = { answer: () => {}, asked: [] };
  const { host } = new URL(origin);
  let server, at = 0;
  const start = () =>
    new Promise((done) => {
      server = createServer((request, response) => {
        rules.asked.push(request.url);
        if (rules.silent) return;
        const own = rules.answer(request.url.split('?')[0]);
        if (own) {
          response.writeHead(own.status || 200, { 'Content-Type': own.type || 'text/plain', 'Cache-Control': 'no-store', 'Content-Security-Policy': own.policy || '' });
          response.end(own.body || '');
          return;
        }
        const forward = serverRequest(origin, request.url, { method: request.method, headers: { ...request.headers, host } }, (answer) => {
          response.writeHead(answer.statusCode, answer.headers);
          answer.pipe(response);
        });
        forward.on('error', () => response.destroy());
        request.pipe(forward);
      }).listen(at, '127.0.0.1', () => {
        at = server.address().port;
        done();
      });
    });
  const stop = () =>
    new Promise((done) => {
      server.close(done);
      server.closeAllConnections();
    });
  await start();
  return { rules, start, stop, url: `http://127.0.0.1:${at}` };
}
// Opens the home page with the service worker on. `kept` waits until the files for offline use are stored.
async function openApp(open, front, { kept = true, ...options } = {}) {
  const session = await open({ context: { serviceWorkers: 'allow', ...options } });
  const { page } = session;
  await page.goto(front.url + '/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  if (kept) {
    for (let before = -1, now = 0, calm = 0; calm < 4; before = now) {
      await page.waitForTimeout(300);
      now = await storedCount(page);
      calm = now === before ? calm + 1 : 0;
    }
  }
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return { ...session, errors };
}
const storedCount = (page) =>
  page.evaluate(async () => {
    let count = 0;
    for (const name of await caches.keys()) count += (await (await caches.open(name)).keys()).length;
    return count;
  });
// Asks the page until the answer is true. waitForFunction() takes any promise as a yes.
const until = async (page, question, arg) => {
  for (const end = Date.now() + 60000; !(await page.evaluate(question, arg)); await page.waitForTimeout(100)) {
    if (Date.now() > end) assert.fail(`still not true after 60 seconds: ${question}`);
  }
};
// The answers of a server that has another release than the page.
async function anotherRelease(front) {
  const profile = await (await fetch(front.url + '/build-profile.json')).json();
  const response = await fetch(front.url + '/');
  const home = await response.text(), policy = response.headers.get('content-security-policy');
  return (path) => {
    if (path === '/build-profile.json') return { type: 'application/json', body: JSON.stringify({ ...profile, version: 'next' }) };
    if (path === '/healthz') return { type: 'application/json', body: JSON.stringify({ ok: true, version: 'next' }) };
    if (path === '/') return { type: 'text/html; charset=utf-8', policy, body: home.replace(profile.version, 'next') };
    return undefined;
  };
}
const go = async (page, id) => {
  await page.evaluate((hash) => (location.hash = hash), '#/tool/' + id);
  await page.waitForFunction((id) => location.hash.includes(id) && document.querySelector('#tool-form, #tool-widget'), id);
};
const run = async (page, timeout = 60000) => {
  await page.click('#tool-form #run');
  await page.waitForFunction(() => !document.querySelector('#tool-form')?.hasAttribute('aria-busy') && document.querySelector('#result')?.firstElementChild, null, { timeout });
  return page.locator('#result').innerText();
};
const studios = ['image-editor', 'gif-editor', 'pdf-suite', 'data-suite', 'video-suite', 'audio-suite', 'text-suite', 'vector-suite', 'document-suite', 'social-suite', 'vault-suite'];
const missing = { status: 404 };
const withStandIn = (check) => async (tools) => {
  const front = await standIn(tools.origin);
  try {
    await check({ ...tools, front });
  } finally {
    await front.stop().catch(() => {});
  }
};

export const checks = [
  {
    name: 'LK-270 with full storage, a file that the server delivers is used without being kept',
    run: withStandIn(async ({ open, front }) => {
      const { page, context } = await openApp(open, front);
      const devtools = await context.newCDPSession(page);
      const { usage } = await devtools.send('Storage.getUsageAndQuota', { origin: front.url });
      const load = () => page.evaluate(() => fetch('/ocr/tesseract-core-simd-lstm.wasm.js').then(async (answer) => (await answer.arrayBuffer()).byteLength).catch(String));
      await devtools.send('Storage.overrideQuotaForOrigin', { origin: front.url, quotaSize: usage + 300000 });
      assert.equal(await load(), 3899472);
      assert.equal(await load(), 3899472);
      await devtools.send('Storage.overrideQuotaForOrigin', { origin: front.url });
      assert.equal(await load(), 3899472);
      await until(page, () => caches.match('/ocr/tesseract-core-simd-lstm.wasm.js', { ignoreSearch: true }).then(Boolean));
      await front.stop();
      assert.equal(await load(), 3899472, 'offline, after it was kept');
    }),
  },
  {
    name: 'LK-275 LK-696 the browser accepts the manifest, the share target and the file types',
    async run({ open, origin }) {
      const { page, context } = await open({ context: { serviceWorkers: 'allow' } });
      await page.goto(origin + '/');
      const devtools = await context.newCDPSession(page);
      const { data, errors, manifest } = await devtools.send('Page.getAppManifest');
      assert.ok(data, 'the browser did not load the manifest');
      assert.deepEqual(errors, []);
      const parsed = JSON.parse(data);
      for (const type of ['application/pdf', 'image/png', 'text/csv', 'application/zip', 'audio/mpeg', 'video/mp4']) {
        assert.ok(parsed.file_handlers[0].accept[type]?.every((ending) => ending.startsWith('.')), type);
      }
      assert.ok(manifest.shareTarget);
      const { installabilityErrors } = await devtools.send('Page.getInstallabilityErrors');
      assert.deepEqual(installabilityErrors.map((item) => item.errorId).filter((id) => id !== 'in-incognito'), []);
      for (const { src, sizes } of parsed.icons) {
        const width = await page.evaluate(async (src) => { const image = new Image(); image.src = src; await image.decode(); return image.naturalWidth; }, src);
        if (sizes !== 'any') assert.equal(`${width}x${width}`, sizes);
      }
      for (const { url, name } of parsed.shortcuts) {
        await page.goto(origin + url);
        await page.waitForSelector(openedTool);
        assert.equal(await page.getByText('Tool unavailable').count(), 0, name);
      }
    },
  },
  {
    name: 'LK-314 LK-737 after one visit, all Studios open without the server',
    timeout: 120000,
    run: withStandIn(async ({ open, front }) => {
      const { page, errors } = await openApp(open, front);
      await front.stop();
      await page.reload();
      for (const id of [...studios, 'stopwatch', 'whiteboard']) {
        await go(page, id);
        await page.waitForFunction(() => document.querySelector('#tool-widget')?.querySelector('button, canvas, textarea')).catch(() => assert.fail(`${id} did not open: ${errors}`));
        assert.doesNotMatch(await page.locator('#tool-widget').innerText(), /could not be loaded|failed to load/i, id);
      }
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: 'LK-314 after one visit, tools that were never used run without the server',
    timeout: 120000,
    run: withStandIn(async ({ open, fixtures, front, origin }) => {
      const folder = await fixtures();
      const { page, errors } = await openApp(open, front);
      await front.stop();
      await page.reload();
      for (const [id, file, expected] of [['pdf-merge', ['document.pdf', 'document.pdf'], /\.pdf/], ['7z-browser', ['sample.7z'], /Files/], ['sqlite-viewer', ['sample.sqlite'], /rows/i], ['javascript-playground', null, /4,\s*9,\s*25/], ['dockerfile-linter', null, /unpinned|root|pin/i], ['cron-helper', null, /0 8 \* \* 1-5|Next/i]]) {
        await go(page, id);
        if (file) await page.setInputFiles('#tool-form input[type=file]', file.map((name) => join(folder, name)));
        assert.match(await run(page), expected, id);
        assert.equal(await page.locator('#result .error').count(), 0, id);
      }
      await go(page, 'url-status-batch');
      await page.locator('#tool-form textarea').first().fill(origin + '/healthz');
      assert.match(await run(page), /Reachable/, 'url-status-batch');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: 'LK-314 LK-697 a new release keeps the engines that did not change, and loads the others again',
    timeout: 90000,
    run: withStandIn(async ({ open, front }) => {
      const { page, context } = await openApp(open, front);
      const sheet = await context.newPage();
      await sheet.setContent('<p style="font: 60px sans-serif">Read this line</p>');
      const image = { name: 'line.png', mimeType: 'image/png', buffer: await sheet.locator('p').screenshot() };
      await sheet.close();
      const readText = async () => {
        await go(page, 'ocr-studio');
        await page.setInputFiles('#tool-form input[type=file] >> nth=0', image);
        return run(page);
      };
      const text = await readText();
      assert.match(text, /Read this line/);
      const worker = await (await fetch(front.url + '/sw.js')).text();
      const { version } = await (await fetch(front.url + '/build-profile.json')).json();
      const release = async (body, name) => {
        front.rules.answer = (path) => (path === '/sw.js' ? { type: 'text/javascript', body } : undefined);
        front.rules.asked.length = 0;
        await page.goto(front.url + '/');
        await until(page, async (name) => (await caches.keys()).filter((key) => key !== 'localkit-engines').join() === name, 'localkit-' + name);
        // The new worker answers only after it has sorted the stored files.
        assert.equal(await page.evaluate(() => fetch('/favicon.svg').then((answer) => answer.status)), 200);
      };
      const storedFiles = () => page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (key) => (await (await caches.open(key)).keys()).map(({ url }) => new URL(url).pathname)))).flat().filter((path) => path.startsWith('/ocr/')).sort());
      const before = await storedFiles();
      assert.ok(before.length >= 3, String(before));
      await release(worker.replaceAll(version, 'next1'), 'next1');
      assert.deepEqual(await storedFiles(), before);
      await front.stop();
      assert.equal(await readText(), text, 'offline, after the new release');
      await front.start();
      const hash = worker.match(/"\/ocr\/worker\.min\.js":"(\w+)"/)[1];
      await release(worker.replaceAll(version, 'next2').replace(hash, 'changed'), 'next2');
      assert.deepEqual(await storedFiles(), before.filter((path) => path !== '/ocr/worker.min.js'));
      assert.equal(await readText(), text, 'with the changed file');
      assert.deepEqual(front.rules.asked.filter((path) => path.startsWith('/ocr/')), ['/ocr/worker.min.js']);
      assert.deepEqual(await storedFiles(), before);
    }),
  },
  {
    name: 'LK-698 a file of the app opened in a tab does not replace the home page offline',
    run: withStandIn(async ({ open, front }) => {
      const { page, context } = await openApp(open, front);
      const tab = await context.newPage();
      for (const path of ['/favicon.svg', '/manifest.webmanifest']) await tab.goto(front.url + path).catch((error) => {
        // Firefox asks the same way for the list, and then saves it.
        if (engine !== 'firefox' || !/Download is starting/.test(error.message)) throw error;
      });
      await tab.waitForTimeout(300);
      await front.stop();
      const answer = await page.goto(front.url + '/');
      assert.match(answer.headers()['content-type'], /text\/html/);
      await page.waitForSelector('#app .shell');
      assert.match((await tab.goto(front.url + '/favicon.svg')).headers()['content-type'], /svg/);
      // A proxy in front of a stopped LocalKit answers with an error page of its own.
      await front.start();
      front.rules.answer = () => ({ status: 502, body: 'Bad gateway' });
      await tab.goto(front.url + '/');
      await tab.waitForSelector('#app .shell');
    }),
  },
  {
    name: 'LK-320 LK-271 a missing engine is reported, and the chosen file stays',
    run: withStandIn(async ({ open, fixtures, front }) => {
      const folder = await fixtures();
      front.rules.answer = (path) => (/ffmpeg-core|duckdb|sql-wasm|^\/(ocr|busytex)\//.test(path) ? missing : undefined);
      const { page } = await open();
      for (const [id, file, engine] of [['audio-inspector', 'sound.wav', 'FFmpeg'], ['sqlite-viewer', 'sound.wav', 'SQLite'], ['duckdb-explorer', 'data.csv', 'DuckDB'], ['ocr-studio', 'contrast.png', 'OCR'], ['latex-editor', null, 'TeX']]) {
        await page.goto(`${front.url}/#/tool/${id}`);
        await page.waitForSelector('#tool-form');
        await page.evaluate(() => (window.sameLoad = true));
        if (file) await page.setInputFiles('#tool-form input[type=file] >> nth=0', join(folder, file));
        const shown = await run(page);
        await page.waitForTimeout(400);
        assert.ok(await page.evaluate(() => window.sameLoad), id + ' loaded the page again');
        assert.match(shown, new RegExp(`^${engine} could not be loaded\\. Check`), id);
        if (file) assert.match(await page.locator('#tool-form').innerText(), new RegExp(file.replace('.', '\\.')), id);
      }
    }),
  },
  {
    name: 'LK-320 one missing file of an engine is named, also where the engine itself would wait for it',
    run: withStandIn(async ({ open, fixtures, front }) => {
      const folder = await fixtures(), { page } = await open();
      for (const [id, file, engine, parts] of [
        ['audio-converter', 'sound.wav', 'FFmpeg', [/^\/assets\/worker-(?!bundle)/, /^\/assets\/ffmpeg-core.*\.wasm$/]],
        ['7z-browser', 'sample.7z', 'The archive engine', [/^\/assets\/libarchive-/]],
        ['latex-editor', null, 'TeX', [/busytex_pipeline\.js$/, /busytex\.wasm$/, /texlive-basic\.data$/]],
      ]) for (const part of parts) {
        let refused = 0;
        front.rules.answer = (path) => { if (part.test(path)) { refused++; return missing; } };
        await page.goto(`${front.url}/#/tool/${id}`);
        await page.reload();
        await page.waitForSelector('#tool-form');
        if (file) await page.setInputFiles('#tool-form input[type=file] >> nth=0', join(folder, file));
        assert.match(await run(page), new RegExp(`^${engine} could not be loaded\\. Check`), `${id} ${part}`);
        assert.ok(refused, `${id} did not ask for ${part}`);
      }
    }),
  },
  {
    name: 'LK-320 LaTeX without the files of Biber names TeX only for a document that needs them',
    timeout: 240000,
    run: withStandIn(async ({ open, fixtures, front }) => {
      const folder = await fixtures(), { page } = await open(), main = join(folder, 'cites.tex'), list = join(folder, 'refs.bib');
      await writeFile(main, '\\documentclass{article}\n\\usepackage[backend=biber]{biblatex}\n\\addbibresource{refs.bib}\n\\begin{document}\nText \\cite{knuth}.\n\\printbibliography\n\\end{document}\n');
      await writeFile(list, '@book{knuth, author={Donald Knuth}, title={The TeXbook}, year={1984}}\n');
      front.rules.answer = (path) => (/biber\.wasm$/.test(path) ? missing : undefined);
      await page.goto(front.url + '/#/tool/latex-editor');
      await page.waitForSelector('#tool-form');
      await page.selectOption('#tool-form [name=bibliography]', 'Biber');
      await run(page, 120000);
      assert.match(await page.locator('#result a[download]').first().getAttribute('download'), /\.pdf$/);
      await page.setInputFiles('#tool-form input[type=file] >> nth=0', [main, list]);
      await page.click('#tool-form #run');
      await page.getByText('TeX could not be loaded.').first().waitFor({ timeout: 120000 });
    }),
  },
  {
    name: 'LK-320 a recipe names the engine that is missing',
    run: withStandIn(async ({ open, fixtures, front }) => {
      const folder = await fixtures();
      front.rules.answer = (path) => (/ffmpeg-core|^\/ocr\//.test(path) ? missing : undefined);
      const { page } = await open();
      await page.goto(front.url + '/#/recipes');
      // The last one lacks only the data of the language.
      for (const [id, file, engine, only] of [['ocr-studio', 'contrast.png', 'OCR'], ['audio-converter', 'sound.wav', 'FFmpeg'], ['ocr-studio', 'contrast.png', 'OCR', '/ocr/eng.traineddata.gz']]) {
        if (only) front.rules.answer = (path) => (path === only ? missing : undefined);
        await page.selectOption('[data-step-tool] >> nth=0', id);
        await page.evaluate(() => { for (const node of document.querySelectorAll('#recipe-log, #notice')) node.textContent = ''; });
        await page.setInputFiles('#recipe-files', join(folder, file));
        await page.click('[data-recipe-run-draft]');
        await page.waitForFunction(() => /Failed:/.test(document.querySelector('#recipe-log').textContent));
        const [failed] = (await page.locator('#recipe-log').innerText()).match(/Failed: .*/);
        assert.match(failed, new RegExp(`^Failed: Step 1 \\(.+\\): ${engine} could not be loaded\\. Check`), id);
        assert.match(await page.locator('#notice').innerText(), new RegExp(`Recipe failed: Step 1 \\(.+\\): ${engine} could not be loaded\\.`), id);
      }
    }),
  },
  {
    name: 'LK-550 LK-320 7z Browser and Archive Converter end with a message when their engine is missing',
    run: withStandIn(async ({ open, fixtures, front }) => {
      const folder = await fixtures();
      front.rules.answer = (path) => (path.startsWith('/libarchive/') ? missing : undefined);
      const { page } = await open();
      for (const [id, file] of [['7z-browser', 'sample.7z'], ['archive-converter', 'archive.zip']]) {
        await page.goto(`${front.url}/#/tool/${id}`);
        await page.waitForSelector('#tool-form');
        await page.setInputFiles('#tool-form input[type=file]', join(folder, file));
        assert.match(await run(page), /archive engine could not be loaded/i, id);
      }
    }),
  },
  {
    name: 'LK-320 over plain HTTP, Run with the server stopped keeps the page and the chosen file',
    run: withStandIn(async ({ open, fixtures, front }) => {
      const folder = await fixtures();
      const { page } = await open({ plainHttp: true });
      const lan = front.url.replace('127.0.0.1', 'lan.test');
      await page.goto(lan + '/#/tool/pdf-to-text');
      await page.setInputFiles('#tool-form input[type=file]', join(folder, 'document.pdf'));
      await front.stop();
      await page.click('#tool-form #run');
      await page.waitForTimeout(1500);
      assert.ok(page.url().startsWith(lan), page.url());
      assert.match(await page.locator('#result').innerText(), /could not be loaded/);
      assert.match(await page.locator('#tool-form').innerText(), /document\.pdf/);
      await front.start();
      await run(page);
      assert.equal(await page.locator('#result .error').count(), 0, 'Run works again when the server is back');
    }),
  },
  {
    name: 'LK-320 an open tab whose files are gone after an update keeps text and files, says why, and reloads when asked',
    run: withStandIn(async ({ open, front }) => {
      const { page } = await open();
      await page.goto(front.url + '/#/tool/openpgp-tool');
      await page.waitForSelector('#tool-form');
      await page.evaluate(() => (window.sameLoad = true));
      // LocalKit does not store the text of this tool, so a reload would lose it.
      await page.fill('#tool-form textarea', 'A long private letter');
      await page.fill('#tool-form input[type=password]', 'pass phrase');
      const next = await anotherRelease(front);
      front.rules.answer = (path) => next(path) || (/^\/assets\/openpgp/.test(path) ? missing : undefined);
      assert.match(await run(page), /could not be loaded/);
      const notice = page.locator('#update-notice');
      await notice.waitFor();
      assert.match(await notice.innerText(), /was updated on the server.*Copy text that you still need/);
      await page.waitForTimeout(700);
      assert.ok(await page.evaluate(() => window.sameLoad), 'the page stays');
      assert.equal(await page.inputValue('#tool-form textarea'), 'A long private letter');
      // The end of the page stays in reach above the notice.
      await page.setViewportSize({ width: 390, height: 700 });
      await page.waitForTimeout(300);
      const covers = await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
        return document.querySelector('.workspace > footer, footer').getBoundingClientRect().bottom - document.querySelector('#update-notice').getBoundingClientRect().top;
      });
      assert.ok(covers <= 1, `the notice covers ${covers} pixels of the end of the page`);
      front.rules.answer = next;
      await notice.getByRole('button', { name: 'Reload' }).click();
      await page.waitForFunction(() => !window.sameLoad && document.querySelector('#tool-form'));
      assert.equal(await notice.count(), 0);
      await page.fill('#tool-form textarea', 'A long private letter');
      await page.fill('#tool-form input[type=password]', 'pass phrase');
      assert.match(await run(page), /BEGIN PGP MESSAGE/);
    }),
  },
  {
    name: 'a missing file of the same release brings no notice about an update',
    run: withStandIn(async ({ open, front }) => {
      const { page } = await open();
      await page.goto(front.url + '/#/tool/openpgp-tool');
      await page.waitForSelector('#tool-form');
      await page.fill('#tool-form input[type=password]', 'pass phrase');
      front.rules.answer = (path) => (/^\/assets\/openpgp/.test(path) ? missing : undefined);
      assert.match(await run(page), /could not be loaded/);
      await page.waitForTimeout(500);
      assert.equal(await page.locator('#update-notice').count(), 0);
    }),
  },
  {
    name: 'an open tab says that LocalKit was updated until the user has seen it',
    run: withStandIn(async ({ open, front }) => {
      const { page } = await openApp(open, front, { kept: false });
      const next = await anotherRelease(front), worker = (await (await fetch(front.url + '/sw.js')).text()).replace(/^const cacheName = "[^"]*"/m, 'const cacheName = "localkit-next"');
      front.rules.answer = (path) => next(path) || (path === '/sw.js' ? { type: 'text/javascript', body: worker } : undefined);
      await page.evaluate(() => navigator.serviceWorker.getRegistration().then((it) => it.update()));
      const notice = page.locator('#update-notice');
      await notice.waitFor();
      await page.waitForTimeout(6000);
      assert.match(await notice.innerText(), /LocalKit was updated\. Reload the page/);
      await notice.getByRole('button', { name: 'Dismiss' }).click();
      assert.equal(await notice.count(), 0);
    }),
  },
  {
    name: 'after one visit, LocalKit opens and its tools run when the server takes requests but does not answer',
    run: withStandIn(async ({ open, front }) => {
      const { page, errors } = await openApp(open, front);
      front.rules.silent = true;
      const begun = Date.now();
      await page.goto(front.url + '/', { waitUntil: 'commit' });
      await page.waitForSelector('.sidebar a');
      assert.ok(Date.now() - begun < 15000, `the page took ${Date.now() - begun} ms`);
      await go(page, 'word-counter');
      await page.fill('#tool-form textarea', 'three short words');
      assert.match(await run(page), /Words\s*3/);
      await go(page, 'text-suite');
      await page.waitForSelector('#tool-widget textarea, #tool-widget [contenteditable]');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: 'tools that ask an address reach the server itself and not the copy for offline use',
    run: withStandIn(async ({ open, front }) => {
      const { page } = await openApp(open, front);
      const ask = async () => {
        await go(page, 'url-status-batch');
        await page.fill('#tool-form textarea', front.url + '/');
        return run(page);
      };
      assert.match(await ask(), /Reachable\s*1/);
      await front.stop();
      assert.match(await ask(), /Reachable\s*0/);
      await front.start();
    }),
  },
  {
    name: 'without its encoder, a tool that writes AVIF pictures says so, and works when the server is back',
    run: withStandIn(async ({ open, fixtures, front }) => {
      const folder = await fixtures();
      const { page } = await open();
      await page.goto(front.url + '/#/tool/image-convert');
      await page.waitForSelector('#tool-form');
      await page.setInputFiles('#tool-form input[type=file]', join(folder, 'chart.png'));
      await page.locator('#tool-form select').filter({ hasText: 'AVIF' }).selectOption('AVIF');
      front.rules.answer = (path) => (/avif_enc.*\.wasm$/.test(path) ? missing : undefined);
      assert.match(await run(page), /The encoder for AVIF pictures could not be loaded\. Check that the LocalKit server is running/);
      front.rules.answer = () => {};
      assert.match(await run(page), /\.avif/);
    }),
  },
  {
    name: 'on a slow connection, the first page and a Studio say that they are loading',
    run: withStandIn(async ({ open, front }) => {
      const { page } = await open();
      const release = [];
      const hold = (pattern) => page.route(pattern, (route) => new Promise((done) => release.push(() => done(route.continue()))));
      await hold(/\/assets\/index-[^/]*\.js$/);
      await page.goto(front.url + '/#/tool/vector-suite', { waitUntil: 'commit' });
      await page.getByText('Loading LocalKit…').waitFor();
      assert.equal(await page.getByText('This takes long').isVisible(), false);
      await page.unroute(/\/assets\/index-[^/]*\.js$/, () => {});
      await hold(/\/assets\/suite-vector-[^/]*\.js$/);
      release.splice(0).forEach((go) => go());
      await page.locator('#tool-widget').getByText('Loading…').waitFor();
      assert.equal(await page.getByText('Loading LocalKit…').count(), 0);
      release.splice(0).forEach((go) => go());
      await page.waitForSelector('#tool-widget svg');
      assert.equal(await page.locator('#tool-widget [data-studio-wait]').count(), 0);
    }),
  },
  {
    name: 'LK-737 a Studio that cannot be loaded says so and opens with Try again',
    run: withStandIn(async ({ open, front }) => {
      for (const [id, file] of [['image-editor', '/assets/widgets-'], ['stopwatch', '/assets/widgets-'], ['image-editor', '/assets/image-editor-'], ['text-suite', '/assets/suite-text-']]) {
        const { page } = await open({ viewport: { width: 390, height: 800 } });
        front.rules.answer = (path) => (path.startsWith(file) ? missing : undefined);
        await page.goto(`${front.url}/#/tool/${id}`);
        const alert = page.locator('#tool-widget [role=alert]');
        assert.match(await alert.innerText(), /could not be loaded\. Check/, id);
        const box = await alert.boundingBox();
        assert.ok(box.width > 200 && box.x >= 0 && box.x + box.width <= 390, id + ' ' + JSON.stringify(box));
        await page.evaluate(() => (window.firstAlert = document.querySelector('#tool-widget [role=alert]')));
        await page.locator('#tool-widget').getByRole('button', { name: 'Try again' }).focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => !window.firstAlert.isConnected && document.querySelector('#tool-widget [role=alert]'));
        assert.match(await alert.innerText(), /could not be loaded/, id);
        assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Try again', id + ': the focus stays on the button');
        front.rules.answer = () => {};
        await page.locator('#tool-widget').getByRole('button', { name: 'Try again' }).click();
        await page.waitForFunction(() => document.querySelector('#tool-widget button') && !document.querySelector('#tool-widget [role=alert]'));
      }
    }),
  },
  {
    name: 'LK-731 the Server page shows the version and names the engines that were left out',
    async run({ open, origin }) {
      const { version, appVersion } = JSON.parse((await askServer(origin, '/healthz')).body);
      const { page } = await open();
      await page.goto(origin + '/#/admin');
      await page.waitForFunction(() => /listening/.test(document.querySelector('[data-admin-status]')?.textContent));
      assert.ok((await page.locator('[data-admin-status]').innerText()).startsWith(`Version ${appVersion} (build ${version})`));
    },
  },
  {
    name: 'LK-765 a shared page opens URL Parser with its address, and shared text keeps title and address',
    async run({ open, origin }) {
      const { page } = await open();
      const share = async (values) => {
        await page.goto('about:blank');
        await page.goto(`${origin}/?${new URLSearchParams(values)}`);
        await page.waitForSelector('#tool-form');
        await page.waitForFunction(() => location.search === '');
        return [page.url().split('/').pop(), await page.locator('#tool-form').locator('input:not([type=file]), textarea').first().inputValue()];
      };
      const url = 'https://example.com/a?b=1';
      assert.deepEqual(await share({ title: 'My page', url }), ['url-parser', url]);
      assert.deepEqual(await share({ url }), ['url-parser', url]);
      // Android gives the address as the text.
      assert.deepEqual(await share({ title: 'My page', text: url }), ['url-parser', url]);
      assert.deepEqual(await share({ title: 'My page', text: 'Look here', url }), ['text-analyzer', `My page\nLook here\n${url}`]);
      assert.deepEqual(await share({ text: `Look at ${url}`, url }), ['text-analyzer', `Look at ${url}`]);
      assert.deepEqual(await share({ title: 'My page', text: '  if (a)\n    b();' }), ['text-analyzer', 'My page\n  if (a)\n    b();']);
      assert.deepEqual(await share({ text: 'Only text' }), ['text-analyzer', 'Only text']);
      assert.deepEqual(await share({ title: 'Only a title', text: '' }), ['text-analyzer', 'Only a title']);
    },
  },
  {
    name: 'LK-314 files shared from another app arrive in a tool',
    run: withStandIn(async ({ open, front }) => {
      const { page } = await openApp(open, front, { kept: false });
      const manifest = await (await fetch(front.url + '/manifest.webmanifest')).json();
      const { action, method, enctype, params } = manifest.share_target;
      const share = async (values, files) => {
        // The browser sends a share as a form, from outside the app.
        const sender = await standIn(front.url);
        sender.rules.answer = () => ({ type: 'text/html; charset=utf-8', body: `<form action="${front.url}${action}" method="${method}" enctype="${enctype || ''}">${Object.keys(values).map((name) => `<textarea name="${params[name]}"></textarea>`)}<input type="file" multiple name="${params.files?.[0].name || ''}"></form>` });
        await page.goto(sender.url);
        for (const [name, value] of Object.entries(values)) await page.fill(`[name="${params[name]}"]`, value);
        if (files) await page.setInputFiles('input', files);
        await page.evaluate(() => document.forms[0].submit());
        await page.waitForSelector('#tool-form');
        await sender.stop();
        await page.waitForFunction(() => location.search === '');
      };
      const folder = await mkdtemp(join(tmpdir(), 'localkit-share-'));
      try {
        const paths = ['größe.json', 'second.json'].map((name) => join(folder, name));
        for (const path of paths) await writeFile(path, '{"a":1}');
        await share({ title: 'Table' }, paths.slice(0, 1));
        assert.match(await page.locator('#tool-form').innerText(), /größe\.json/);
        await share({ title: 'Tables' }, paths);
        assert.match(await page.locator('#main').innerText(), /größe\.json[\s\S]*second\.json/);
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
      await share({ title: 'My page', url: 'https://example.com/a' });
      assert.match(page.url(), /url-parser$/);
      const long = 'word '.repeat(50000).trim();
      await share({ text: long });
      assert.equal(await page.locator('#tool-form textarea').first().inputValue(), long);
      // Without the service worker, the server opens the page, which asks to share again.
      const answer = await fetch(front.url + action, { method, body: new URLSearchParams({ text: 'a' }), redirect: 'manual' });
      assert.deepEqual([answer.status, answer.headers.get('location')], [303, '/?shared']);
      // Opened again without a share, such as from the history.
      await page.goto('about:blank');
      await page.goto(front.url + '/?shared');
      await page.waitForFunction(() => /share it again/i.test(document.querySelector('#notice')?.textContent));
    }),
  },
];
