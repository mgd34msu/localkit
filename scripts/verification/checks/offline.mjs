// Offline use, installing, the slim build, and opening or sharing files into LocalKit.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request as ask, createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A server of its own in front of the tested one, so that a check can stop it, remove files from it
// or let it offer another release. `rules.answer(path)` returns { status, type, body } or nothing.
async function standIn(origin) {
  const rules = { answer: () => {}, asked: [] };
  const { hostname, port } = new URL(origin);
  let server, at = 0;
  const start = () =>
    new Promise((done) => {
      server = createServer((request, response) => {
        rules.asked.push(request.url);
        const own = rules.answer(request.url.split('?')[0]);
        if (own) {
          response.writeHead(own.status || 200, { 'Content-Type': own.type || 'text/plain', 'Cache-Control': 'no-store', 'Content-Security-Policy': own.policy || '' });
          response.end(own.body || '');
          return;
        }
        const forward = ask({ hostname, port, method: request.method, path: request.url, headers: { ...request.headers, host: `${hostname}:${port}` } }, (answer) => {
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
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 15000 });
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
  for (const end = Date.now() + 15000; !(await page.evaluate(question, arg)); await page.waitForTimeout(100)) {
    if (Date.now() > end) assert.fail(`still not true after 15 seconds: ${question}`);
  }
};
const go = async (page, id) => {
  await page.evaluate((hash) => (location.hash = hash), '#/tool/' + id);
  await page.waitForFunction((id) => location.hash.includes(id) && document.querySelector('#tool-form, #tool-widget'), id);
};
const run = async (page, timeout = 20000) => {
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
        await page.waitForSelector('#tool-form, #tool-widget > *');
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
        await page.waitForFunction(() => document.querySelector('#tool-widget')?.querySelector('button, canvas, textarea'), null, { timeout: 8000 }).catch(() => assert.fail(`${id} did not open: ${errors}`));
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
      for (const [id, file, expected] of [['pdf-merge', ['document.pdf', 'document.pdf'], /\.pdf/], ['7z-browser', ['sample.7z'], /Files/], ['sqlite-viewer', ['sample.sqlite'], /rows/i], ['javascript-playground', null, /4,\s*9,\s*25/]]) {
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
        return run(page, 40000);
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
      for (const path of ['/favicon.svg', '/manifest.webmanifest']) await tab.goto(front.url + path);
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
    name: 'LK-320 a recipe names the engine that is missing',
    run: withStandIn(async ({ open, fixtures, front }) => {
      const folder = await fixtures();
      front.rules.answer = (path) => (/ffmpeg-core|^\/ocr\//.test(path) ? missing : undefined);
      const { page } = await open();
      await page.goto(front.url + '/#/recipes');
      for (const [id, file, engine] of [['ocr-studio', 'contrast.png', 'OCR'], ['audio-converter', 'sound.wav', 'FFmpeg']]) {
        await page.selectOption('[data-step-tool] >> nth=0', id);
        await page.setInputFiles('#recipe-files', join(folder, file));
        await page.click('[data-recipe-run-draft]');
        await page.waitForFunction(() => /Failed:/.test(document.querySelector('#recipe-log').textContent), null, { timeout: 15000 });
        assert.match(await page.locator('#recipe-log').innerText(), new RegExp(`Failed: Step 1 \\([^)]+\\): ${engine} could not be loaded\\. Check`), id);
        assert.match(await page.locator('#notice').innerText(), new RegExp(`Recipe failed: Step 1 \\([^)]+\\): ${engine} could not`), id);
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
        assert.match(await run(page, 6000), /archive engine could not be loaded/i, id);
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
    name: 'LK-320 an open tab moves to the new release when its own files are gone, and says so',
    run: withStandIn(async ({ open, fixtures, front }) => {
      const folder = await fixtures();
      const { page } = await open();
      await page.goto(front.url + '/#/tool/pdf-to-text');
      await page.waitForSelector('#tool-form');
      await page.evaluate(() => (window.sameLoad = true));
      await page.setInputFiles('#tool-form input[type=file]', join(folder, 'document.pdf'));
      const profile = await (await fetch(front.url + '/build-profile.json')).json();
      const home = await (await fetch(front.url + '/')).text();
      const policy = (await fetch(front.url + '/')).headers.get('content-security-policy');
      front.rules.answer = (path) => {
        if (path === '/build-profile.json') return { type: 'application/json', body: JSON.stringify({ ...profile, version: 'next' }) };
        if (path === '/healthz') return { type: 'application/json', body: JSON.stringify({ ok: true, version: 'next' }) };
        if (path === '/') return { type: 'text/html; charset=utf-8', policy, body: home.replace(profile.version, 'next') };
        return path.startsWith('/assets/pdf') ? missing : undefined;
      };
      await page.click('#tool-form #run');
      await page.waitForFunction(() => !window.sameLoad && document.querySelector('#tool-form'));
      assert.match(await page.locator('#notice').innerText({ timeout: 3000 }), /updated/);
      await page.evaluate(() => (window.sameLoad = true));
      await page.setInputFiles('#tool-form input[type=file]', join(folder, 'document.pdf'));
      assert.match(await run(page), /could not be loaded/, 'the page is up to date now');
      await page.waitForTimeout(400);
      assert.ok(await page.evaluate(() => window.sameLoad));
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
        assert.match(await alert.innerText({ timeout: 8000 }), /could not be loaded\. Check/, id);
        const box = await alert.boundingBox();
        assert.ok(box.width > 200 && box.x >= 0 && box.x + box.width <= 390, id + ' ' + JSON.stringify(box));
        await page.evaluate(() => (window.firstAlert = document.querySelector('#tool-widget [role=alert]')));
        await page.locator('#tool-widget').getByRole('button', { name: 'Try again' }).focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => !window.firstAlert.isConnected && document.querySelector('#tool-widget [role=alert]'), null, { timeout: 8000 });
        assert.match(await alert.innerText(), /could not be loaded/, id);
        assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Try again', id + ': the focus stays on the button');
        front.rules.answer = () => {};
        await page.locator('#tool-widget').getByRole('button', { name: 'Try again' }).click();
        await page.waitForFunction(() => document.querySelector('#tool-widget button') && !document.querySelector('#tool-widget [role=alert]'), null, { timeout: 8000 });
      }
    }),
  },
  {
    name: 'LK-731 the Server page shows the version and names the engines that were left out',
    async run({ open, origin }) {
      const { version, appVersion } = await (await fetch(origin + '/healthz')).json();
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
