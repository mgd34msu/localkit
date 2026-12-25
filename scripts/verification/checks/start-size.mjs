// The code that only a run needs is loaded with the run: when it loads, what the page shows meanwhile, and what happens
// when it is stopped, changed or cannot be loaded.
import assert from 'node:assert/strict';
import { join } from 'node:path';

const file = (name) => new RegExp(`/assets/${name}-[\\w-]+\\.js$`);
// Holds back a file of the app until release() is called.
async function hold(page, name) {
  let release;
  const free = new Promise((done) => { release = done; });
  await page.route(file(name), async (route) => { await free; await route.continue().catch(() => {}); });
  return release;
}
// Returns wanted(), which waits until the page asks for a file of the app, also when it has done that already.
function watch(page, name) {
  const isIt = (request) => file(name).test(new URL(request.url()).pathname);
  let seen = null;
  page.on('request', (request) => { if (isIt(request)) seen ||= request; });
  return async () => seen || page.waitForRequest(isIt);
}
// Waits until the page has got this file, or has failed to, and has done what follows from it.
async function settled(page, request) {
  await request.response();
  await page.evaluate((path) => import(path).then(() => {}, () => {}), new URL(request.url()).pathname);
  await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => setTimeout(done)); }));
}
const missing = 'This part of LocalKit could not be loaded. Check that the LocalKit server is running and that this device reaches it, then try again.';
const faults = ({ log }) => log.filter((line) => !line.includes('Service Worker'));
const result = (page) => page.locator('#result').innerText();

export const checks = [
  {
    name: '001 a part that only a run needs is loaded by the first run that uses it',
    async run({ open }) {
      const session = await open(), { page } = session, asked = [];
      page.on('request', (request) => asked.push(new URL(request.url()).pathname));
      const loaded = (name) => asked.some((path) => file(name).test(path));
      await page.goto(session.origin + '/');
      await page.waitForSelector('#main > *');
      await session.openTool('dockerfile-linter');
      for (const name of ['dockerfile', 'pdf-pages', 'extract', 'psd', 'svg', 'subtitles', 'autosave', 'backup']) assert.equal(loaded(name), false, name);
      await page.click('#run');
      await page.waitForSelector('#result table');
      assert.ok(loaded('dockerfile'), 'dockerfile is not a file of its own');
      assert.equal(loaded('pdf-pages'), false);
      assert.deepEqual(faults(session), []);
    },
  },
  {
    name: '001 a run says that it works while a part loads, and Stop ends it without an error',
    async run({ open }) {
      const session = await open(), { page } = session;
      const release = await hold(page, 'dockerfile'), wanted = watch(page, 'dockerfile');
      await session.openTool('dockerfile-linter');
      await page.click('#run');
      const request = await wanted();
      assert.equal(await result(page), 'Working…');
      await page.click('#stop-run');
      assert.equal(await result(page), 'Stopped.');
      release();
      await settled(page, request);
      assert.equal(await result(page), 'Stopped.');
      assert.equal(await page.locator('#result .error').count(), 0);
      await page.click('#run');
      await page.waitForSelector('#result table');
      assert.deepEqual(faults(session), []);
    },
  },
  {
    name: '001 results while typing come in the right order and do not flicker',
    async run({ open }) {
      const session = await open(), { page } = session;
      const release = await hold(page, 'extract'), wanted = watch(page, 'extract');
      await session.openTool('extract-urls');
      const input = page.locator('#tool-form [name=input]');
      await input.fill('https://one.example');
      await wanted();
      // The next run ends the one before it.
      await page.evaluate(() => {
        const { abort } = AbortController.prototype;
        AbortController.prototype.abort = function (...reason) { window.ended = true; return abort.apply(this, reason); };
      });
      await input.fill('https://two.example');
      await page.waitForFunction(() => window.ended);
      release();
      await page.waitForFunction(() => document.querySelector('#result').innerText.includes('two.example'));
      assert.doesNotMatch(await result(page), /one\.example/);
      // Every picture that the page draws while the next letters are typed shows a result.
      await page.evaluate(() => {
        window.shown = [];
        const look = () => { window.shown.push(document.querySelector('#result').innerText); if (window.shown.length < 5000) requestAnimationFrame(look); };
        look();
      });
      await input.press('End');
      await input.pressSequentially('/abcdef', { delay: 120 });
      await page.waitForFunction(() => document.querySelector('#result').innerText.includes('two.example/abcdef'));
      const shown = [...new Set(await page.evaluate(() => window.shown))];
      assert.deepEqual(shown.filter((text) => !text.includes('https://two.example')), []);
    },
  },
  {
    name: '001 a run whose part cannot be loaded says so, and other tools go on',
    async run({ open }) {
      const session = await open({ plainHttp: true }), { page } = session;
      await page.route(file('dockerfile'), (route) => route.abort());
      const { error } = await session.runTool('dockerfile-linter');
      assert.match(String(error), /could not be loaded\. Check that the LocalKit server is running/);
      assert.equal((await session.runTool('proxy-config-checker')).error, undefined);
    },
  },
  {
    name: '001 a result with a date offers the calendar file, and a missing part for it does not load the page again',
    async run({ open }) {
      const session = await open(), { page } = session, button = page.locator('.result-tools [data-action="ics-export"]');
      const input = '{"day":"2026-05-06"}';
      await session.runTool('json-formatter', { input });
      await button.waitFor({ state: 'visible' });
      const [saved] = await Promise.all([page.waitForEvent('download'), button.click()]);
      assert.equal(saved.suggestedFilename(), 'result-dates.ics');
      await page.locator('#tool-form [name=input]').fill('{"day":7}');
      await page.click('#run');
      await button.waitFor({ state: 'hidden' });
      // The page of an earlier release: the server has another build, and the file is gone.
      const old = await open();
      const wanted = watch(old.page, 'ics');
      await old.page.route(file('ics'), (route) => route.fulfill({ status: 404 }));
      await old.page.route('**/build-profile.json', (route) => route.fulfill({ json: { version: 'next' } }));
      await old.openTool('json-formatter');
      await old.page.evaluate(() => { window.stays = true; });
      await old.page.locator('#tool-form [name=input]').fill(input);
      await old.page.click('#run');
      await settled(old.page, await wanted());
      assert.equal(await old.page.evaluate(() => window.stays), true);
      assert.match(await result(old.page), /2026-05-06/);
      assert.equal(await old.page.locator('.result-tools [data-action="ics-export"]').isVisible(), false);
    },
  },
  {
    name: '001 a part that is missing for pictures is named once, and no file is blamed for it',
    async run({ open, fixtures }) {
      const samples = await fixtures(), session = await open({ plainHttp: true }), { page } = session;
      await page.route(file('(?:pictures|image-metadata)'), (route) => route.abort());
      const files = ['chart.png', 'cutout.png'].map((name) => join(samples, name));
      for (const id of ['perceptual-duplicate-finder', 'phash-duplicates', 'batch-resize', 'image-combine', 'images-to-pdf', 'gif-maker', 'metadata-scrubber', 'sticker-maker']) {
        const { error } = await session.runTool(id, { files: id === 'sticker-maker' ? files.slice(0, 1) : files });
        assert.equal(String(error).trim(), missing, id);
      }
      // The reader of TIFF files is a part of its own. The media engine opens them without it.
      const other = await open({ plainHttp: true });
      await other.page.route(file('UTIF'), (route) => route.abort());
      for (const id of ['image-convert', 'batch-resize']) assert.equal(String((await other.runTool(id, { files: [join(samples, 'sample.tiff')] })).error).trim(), missing, id);
      assert.equal((await other.runTool('sticker-maker', { files: [join(samples, 'sample.tiff')] })).error, undefined);
    },
  },
  {
    name: '001 stored data can be listed, exported, deleted and erased while the server does not answer',
    async run({ open }) {
      const session = await open({ plainHttp: true }), { page } = session;
      await session.runTool('json-formatter', { input: '{"a":1}' });
      // A server that is switched off leaves every request open. The page that loads after erasing gets its answers again.
      let gone = false;
      await page.route('**/*', (route) => {
        if (route.request().isNavigationRequest()) gone = false;
        return gone ? undefined : route.continue();
      });
      await page.evaluate(() => { location.hash = '#/settings'; });
      await page.waitForSelector('[data-action="storage-info"]');
      gone = true;
      const [saved] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="export-profile"]')]);
      assert.equal(saved.suggestedFilename(), 'localkit-profile.json');
      await page.click('[data-action=storage-info]');
      const row = page.locator('.storage-row', { hasText: 'your-files' });
      await row.locator('button').click();
      await row.waitFor({ state: 'detached' });
      await page.evaluate(() => localStorage.setItem('localkit:notes', '"left"'));
      await Promise.all([page.waitForEvent('load'), page.locator('[data-action^="erase"]').first().click()]);
      assert.equal(await page.evaluate(() => localStorage.getItem('localkit:notes')), null);
    },
  },
];
