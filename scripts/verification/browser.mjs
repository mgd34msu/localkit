import { existsSync } from 'node:fs';
import { chromium } from 'playwright';

// Reaching the test server under this name gives the page the same limits as plain HTTP on a
// local network address: no crypto.subtle, clipboard, camera or private file storage.
const LAN_HOST = 'lan.test';

// `scrollbars` shows scrollbars, which a browser without a window hides otherwise.
export function launchBrowser({ scrollbars = false } = {}) {
  const browserPath = [
    process.env.LOCALKIT_TEST_CHROMIUM,
    chromium.executablePath(),
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ].find((path) => path && existsSync(path));
  return chromium.launch({
    headless: true,
    ...(scrollbars ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {}),
    ...(browserPath ? { executablePath: browserPath } : {}),
    args: [
      '--no-sandbox',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--mute-audio',
      `--host-resolver-rules=MAP ${LAN_HOST} 127.0.0.1`,
    ],
  });
}

// Opens a fresh browser profile. `log` collects page errors, console errors, failed requests and
// dialogs. Dialogs are accepted unless `dialogs` is 'dismiss'.
export async function openSession(browser, origin, options = {}) {
  const { plainHttp = false, viewport = { width: 1280, height: 800 }, dialogs = 'accept', init, context = {} } = options;
  const target = plainHttp ? origin.replace(/\/\/[^:/]+/, '//' + LAN_HOST) : origin;
  const browserContext = await browser.newContext({ viewport, acceptDownloads: true, serviceWorkers: 'block', ...context });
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
    await page.locator('#tool-form #run').click();
    await page.waitForFunction(
      () => {
        const form = document.querySelector('#tool-form');
        const result = document.querySelector('#result');
        return form && !form.hasAttribute('aria-busy') && result?.firstElementChild && !result.querySelector('.result-empty');
      },
      null,
      { timeout },
    );
    const shown = await page.locator('#result').evaluate(async (result) => {
      const files = [];
      for (const link of result.querySelectorAll('a.download-link')) {
        const blob = await (await fetch(link.href)).blob();
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        files.push({ name: link.download, type: blob.type, base64: btoa(binary) });
      }
      return {
        error: result.querySelector('.error')?.textContent,
        text: result.querySelector('.text-output, .diff-output')?.textContent,
        content: result.textContent,
        stats: Object.fromEntries(
          [...result.querySelectorAll('.stats div')].map((node) => [node.querySelector('dt')?.textContent, node.querySelector('dd')?.textContent]),
        ),
        table: [...result.querySelectorAll('tbody tr')].map((row) => [...row.cells].map((cell) => cell.textContent)),
        files,
      };
    });
    shown.files = shown.files.map(({ base64, ...file }) => ({ ...file, bytes: Buffer.from(base64, 'base64') }));
    return shown;
  }

  return { page, context: browserContext, origin: target, log, openTool, runTool, close: () => browserContext.close() };
}
