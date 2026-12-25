import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { browserPath, testServer } from './target.mjs';

// Reaching the test server under this name gives the page the same limits as plain HTTP on a
// local network address: no crypto.subtle, clipboard, camera or private file storage.
const LAN_HOST = 'lan.test';

// `origin` counts as a secure address in this browser, so camera, clipboard and file storage also work
// on a server of the local network. `scrollbars` shows scrollbars, which a browser without a window hides otherwise.
export async function launchBrowser({ origin, scrollbars = false, args = [], ...options } = {}) {
  const host = origin ? new URL(origin).hostname : '127.0.0.1';
  return chromium.launch({
    headless: true,
    executablePath: await browserPath(),
    ...(scrollbars ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {}),
    ...options,
    args: [
      '--no-sandbox',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--mute-audio',
      `--host-resolver-rules=MAP ${LAN_HOST} ${host}`,
      ...(origin?.startsWith('http:') ? ['--unsafely-treat-insecure-origin-as-secure=' + origin] : []),
      ...args,
    ],
  });
}

// Context settings for the server under test: its password and self-signed certificate.
export function serverAccess(origin) {
  const server = testServer();
  return {
    ignoreHTTPSErrors: true,
    ...(server.credentials && server.origin === origin ? { httpCredentials: server.credentials } : {}),
  };
}

// Everything the result area of a tool shows. With `canvases`, drawn pictures are added as PNG files.
// With `broken`, every shown value is replaced by BROKEN first, while labels and headings stay.
export async function readResult(page, { canvases = false, broken = false } = {}) {
  const shown = await page.locator('#result').evaluate(
    async (result, { canvases, broken }) => {
      if (broken) {
        const values =
          '.stats dd, td, .text-output, .diff-output, .result-note, .tree, .prose-preview, .swatch, .error';
        for (const node of result.querySelectorAll(values)) node.textContent = 'BROKEN';
      }
      const base64 = async (blob) => {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        return btoa(binary);
      };
      const files = [];
      if (!broken)
        for (const link of result.querySelectorAll('a.download-link')) {
          const blob = await (await fetch(link.href)).blob();
          files.push({ name: link.download, type: blob.type, base64: await base64(blob) });
        }
      const pictures = [];
      if (canvases && !broken)
        for (const canvas of result.querySelectorAll('canvas')) {
          const blob = await new Promise((resolve) => canvas.toBlob(resolve));
          pictures.push({ size: [canvas.width, canvas.height], base64: blob && (await base64(blob)) });
        }
      const cells = (row) => [...row.cells].map((cell) => cell.textContent);
      return {
        error: result.querySelector('.error')?.textContent,
        note: result.querySelector('.result-note')?.textContent,
        text: result.querySelector('.text-output, .diff-output')?.textContent,
        content: result.textContent,
        stats: Object.fromEntries(
          [...result.querySelectorAll('.stats div')].map((node) => [node.querySelector('dt')?.textContent, node.querySelector('dd')?.textContent]),
        ),
        headers: [...result.querySelectorAll('thead tr')].map(cells)[0],
        table: [...result.querySelectorAll('tbody tr')].map(cells),
        tree: result.querySelector('.tree')?.textContent,
        html: result.querySelector('.prose-preview')?.innerHTML,
        preview: result.querySelector('iframe')?.srcdoc,
        swatches: [...result.querySelectorAll('.swatch')].map((node) => node.dataset.copyValue),
        canvas: result.querySelector('canvas') ? true : undefined,
        pictures,
        files,
      };
    },
    { canvases, broken },
  );
  // A typed page runs in a frame that the page around it cannot read.
  const live = page.locator('#result iframe[data-live-preview]');
  if (await live.count()) shown.preview = await live.contentFrame().locator('html').innerHTML();
  const decode = ({ base64, ...file }) => ({ ...file, bytes: Buffer.from(base64 || '', 'base64') });
  return { ...shown, files: shown.files.map(decode), pictures: shown.pictures.map(decode) };
}

// Saves what `act` exports. Some tools save at once, others show a link first.
export async function exportedFile(page, act, { timeout = 60000 } = {}) {
  const old = await page.evaluate(() => {
    if (window.savedLinks === undefined) {
      const { click } = HTMLAnchorElement.prototype;
      HTMLAnchorElement.prototype.click = function () {
        if (this.hasAttribute('download')) window.savedLinks++;
        return click.call(this);
      };
    }
    window.savedLinks = 0;
    return [...document.querySelectorAll('#tool-widget a[download]')].map((node) => node.href);
  });
  let download;
  page.once('download', (file) => (download = file));
  await act();
  const started = Date.now();
  while (!download && Date.now() - started < timeout) {
    const link = await page.evaluateHandle(
      (old) =>
        window.savedLinks > 0 ||
        [...document.querySelectorAll('#tool-widget a[download]')].find((node) => !old.includes(node.href) && node.checkVisibility()),
      old,
    );
    if (link.asElement()) await link.asElement().click();
    if (await link.evaluate((found) => Boolean(found))) old.push(...(await page.locator('#tool-widget a[download]').evaluateAll((nodes) => nodes.map((node) => node.href))));
    await page.waitForTimeout(100);
  }
  if (!download) throw new Error('Nothing was exported');
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) };
}

// Opens a fresh browser profile. `log` collects page errors, console errors, failed requests and
// dialogs. Dialogs are accepted unless `dialogs` is 'dismiss'.
export async function openSession(browser, origin, options = {}) {
  const { plainHttp = false, viewport = { width: 1280, height: 800 }, dialogs = 'accept', init, context = {} } = options;
  const target = plainHttp ? origin.replace(/\/\/[^:/]+/, '//' + LAN_HOST) : origin;
  const browserContext = await browser.newContext({
    viewport,
    acceptDownloads: true,
    serviceWorkers: 'block',
    ...serverAccess(origin),
    ...context,
  });
  if (init) await browserContext.addInitScript(init);
  const page = await browserContext.newPage();
  page.setDefaultTimeout(15000);
  const log = [];
  page.on('pageerror', (error) => log.push('pageerror: ' + error.message));
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) log.push(`console.${message.type()}: ${message.text().slice(0, 400)}`);
  });
  page.on('requestfailed', (request) => log.push(`requestfailed: ${request.url().slice(0, 200)} ${request.failure()?.errorText}`));
  page.on('dialog', (dialog) => {
    log.push(`dialog ${dialog.type()}: ${dialog.message().slice(0, 300)}`);
    (dialogs === 'dismiss' ? dialog.dismiss() : dialog.accept()).catch(() => {});
  });

  // Opens a tool, widget or Studio by its catalog id and waits until it is on the page.
  async function openTool(id) {
    await page.goto('about:blank');
    await page.goto(`${target}/#/tool/${id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#tool-form, #tool-widget > *'), null, { timeout: 20000 });
    return page;
  }

  // Fills a tool's form through the page, presses Run and returns what the page shows.
  // Values are keyed by field id. A file field takes one path or a list of paths.
  async function runTool(id, values = {}, { timeout = 30000 } = {}) {
    await openTool(id);
    for (const [key, value] of Object.entries(values)) {
      const control = page.locator(`#tool-form [name="${key}"]`).first();
      const { tag, type } = await control.evaluate((node) => ({ tag: node.tagName, type: node.type }));
      if (type === 'file') await control.setInputFiles(value);
      else if (type === 'checkbox') await control.setChecked(Boolean(value));
      else if (tag === 'SELECT') await control.selectOption(String(value));
      else await control.fill(String(value));
    }
    // Filling the form may already have shown a result, which does not count.
    await page.locator('#result').evaluate((result) => {
      for (const part of result.children) part.dataset.earlier = '';
    });
    await page.locator('#tool-form #run').click();
    await page.waitForFunction(
      () => {
        const form = document.querySelector('#tool-form');
        const part = document.querySelector('#result')?.firstElementChild;
        return form && !form.hasAttribute('aria-busy') && part && !part.matches('[data-earlier], .result-empty');
      },
      null,
      { timeout },
    );
    return readResult(page);
  }

  return { page, context: browserContext, origin: target, log, openTool, runTool, close: () => browserContext.close() };
}
