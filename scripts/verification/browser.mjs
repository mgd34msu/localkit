import { readFile } from 'node:fs/promises';
import { alteredServer } from './altered-server.mjs';
import { openPort, scriptText } from './devices.mjs';
import { engine, forOther, inWebKit, launchOther, onDevice, ownAddress, prepareOther, pressAgain } from './other-browsers.mjs';
import { browserPath, notStarted, signIn, startProblem } from './target.mjs';

// Playwright listens for the end of this process once per open browser, and a test may open many. Node.js would warn at eleven.
process.setMaxListeners(0);

// Reaching the test server under this name gives the page the same limits as plain HTTP on a
// local network address: no crypto.subtle, clipboard, camera or private file storage.
const LAN_HOST = 'lan.test';
// LOCALKIT_TEST_PLAIN_HTTP=1 opens every page under it, as other devices of the network do.
const alwaysPlain = process.env.LOCALKIT_TEST_PLAIN_HTTP === '1';

// `origin` counts as a secure address in this browser, so camera, clipboard and file storage also work
// on a server of the local network. `scrollbars` shows scrollbars, which a browser without a window hides otherwise.
export async function launchBrowser({ origin, scrollbars = false, args = [], ...options } = {}) {
  if (engine) return launchOther(options.prefs);
  // A server with HTTPS gets a stand-in on this computer for plain HTTP, see openSession().
  const host = origin?.startsWith('http:') ? new URL(origin).hostname : '127.0.0.1';
  const { chromium } = await import('playwright');
  const executablePath = await browserPath();
  const settings = {
    headless: true,
    executablePath,
    timeout: 45000,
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
  };
  // On a busy computer Chromium sometimes hangs at its start, although it works. Another start helps.
  const hung = (error) => (/Timeout \d+ms exceeded/.test(error.message) ? chromium.launch({ ...settings, timeout: 60000 }) : Promise.reject(error));
  return chromium.launch(settings).catch(hung).catch((error) => {
    throw new Error(startProblem(error, executablePath));
  });
}

// Puts a text into a field as a paste does: all at once, with one input event. fill() types it line by line, which takes
// seconds for some hundred lines on a busy computer.
export async function paste(field, text) {
  await field.waitFor();
  await field.evaluate((node, text) => {
    const before = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertFromPaste', data: text });
    node.focus();
    if (!node.dispatchEvent(before)) return;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value').set.call(node, text);
    if (node.tagName === 'TEXTAREA') node.setSelectionRange(node.value.length, node.value.length);
    node.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: text }));
  }, String(text));
}
const isLong = (text) => text.length > 5000 || text.split('\n').length > 50;
// Fills a text field and takes the quick way for a long text.
export const fillText = (field, value, options) => (isLong(String(value)) ? paste(field, value) : field.fill(String(value), options));

// What the clipboard holds, read by pasting into a text box. This also works over plain HTTP, and in browsers that let no
// script read the clipboard.
export async function pasted(page) {
  await page.evaluate(() => {
    const box = Object.assign(document.createElement('textarea'), { id: 'paste-here' });
    document.body.append(box);
    box.focus();
  });
  await page.keyboard.press('Control+v');
  return page.evaluate(() => {
    const box = document.querySelector('#paste-here'), text = box.value;
    box.remove();
    return text;
  });
}

// The processor time in milliseconds that the page's own thread needs for `act`. Unlike the clock it does not count the
// time in which other programs work.
export async function processorTime(page, act) {
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable', { timeDomain: 'threadTicks' });
  const read = async () => (await session.send('Performance.getMetrics')).metrics.find(({ name }) => name === 'TaskDuration').value * 1000;
  const before = await read();
  await act();
  const time = (await read()) - before;
  await session.detach();
  return time;
}

// Whether the browser has ended, by itself or because the system stopped it. A page may notice it a moment earlier.
export async function hasEnded(browser, message) {
  for (let i = 0; i < 20 && browser.isConnected() && /has been closed|crashed/.test(message); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  return !browser.isConnected();
}

// Waits for `work`, but not when the browser ends meanwhile. A newPage() at that moment may never answer.
async function whileRunning(browser, work) {
  let ended;
  const end = new Promise((_, reject) => {
    ended = () => reject(new Error('The browser has been closed.'));
    browser.once('disconnected', ended);
  });
  try {
    return await Promise.race([work, end]);
  } finally {
    browser.off('disconnected', ended);
  }
}

// Starts a browser with `start` and opens its first page with `open`. One that ends before the page is there is started once more.
export async function firstPage(start, open) {
  for (let again = true; ; again = false) {
    const browser = await start();
    try {
      return await open();
    } catch (error) {
      if (!(await hasEnded(browser, error.message))) throw error;
      if (!again) throw new Error(notStarted(await browserPath(), 'It ended before its first page was open'));
    }
  }
}

// Context settings for the server under test: its password and self-signed certificate.
function serverAccess(origin) {
  const httpCredentials = signIn(origin);
  return { ignoreHTTPSErrors: true, ...(httpCredentials ? { httpCredentials } : {}) };
}

// Everything the result area of a tool shows. With `canvases`, drawn pictures are added as PNG files.
// With `broken`, every shown value is replaced by BROKEN first, while labels and headings stay.
export async function readResult(page, { canvases = false, broken = false } = {}) {
  const shown = await page.locator('#result').evaluate(
    async (result, { canvases, broken }) => {
      // The box shows the first million characters of a longer text.
      for (let more; (more = result.querySelector('[data-hidden-part] button')); ) more.click();
      if (broken) {
        const values =
          '.stats dd, td, .text-output, .diff-output, .result-note, .tree, .prose-preview, .swatch, .error, .chart-names bdi';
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
    const found = await page.evaluate((old) => {
      if (window.savedLinks > 0) return 'saved';
      const link = [...document.querySelectorAll('#tool-widget a[download]')].find((node) => !old.includes(node.href) && node.checkVisibility());
      link?.setAttribute('data-to-save', '');
      return link && 'link';
    }, old);
    if (found === 'link') await page.locator('[data-to-save]').first().click();
    if (found) old.push(...(await page.locator('#tool-widget a[download]').evaluateAll((nodes) => nodes.map((node) => { node.removeAttribute('data-to-save'); return node.href; }))));
    await page.waitForTimeout(100);
  }
  if (!download) throw new Error('Nothing was exported');
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) };
}

// What stands on the page when a tool, widget or Studio is there, or the message that its code could not be loaded. While
// the code is on its way, "Loading…" stands in its place.
export const openedTool = '#tool-form, #tool-widget > :not([data-studio-wait])';

// An empty page beside `page`. An iPhone has no room for one, and a page on an Android phone has the size of its screen. So the
// same kind of browser on this computer draws it.
export async function blankPage(page) {
  if (!['iphone', 'android'].includes(engine)) return page.context().newPage();
  const { webkit, chromium } = await import('playwright');
  const browser = engine === 'iphone' ? await webkit.launch() : await chromium.launch({ executablePath: await browserPath(), args: ['--no-sandbox'] }), other = await browser.newPage();
  other.once('close', () => browser.close().catch(() => {}));
  return other;
}

// Waits until the browser can hold a file of this many megabytes. Chromium has room for about 500 in the first seconds
// after the first file of a new browser, before it looks how much the computer has. The pages of one session share the room.
export async function roomForFile(context, megabytes) {
  const page = await context.newPage();
  try {
    await page.evaluate(async (megabytes) => {
      await new Blob(['a']).arrayBuffer();
      const part = new Uint8Array(8 * 2 ** 20).fill(7);
      for (const end = performance.now() + 40000; ; await new Promise((done) => setTimeout(done, 2000))) {
        const file = new Blob(Array.from({ length: Math.ceil(megabytes / 8) }, () => new Blob([part])));
        const last = await file.slice(-65536).arrayBuffer().catch((error) => error);
        if (last instanceof ArrayBuffer) return;
        if (performance.now() > end) throw new Error(`This browser cannot hold a file of ${megabytes} MB: ${last.message}`);
      }
    }, megabytes);
  } finally {
    await page.close();
  }
}

// How long the page may take for one step. Only a page that hangs reaches it, so it leaves room for a very busy computer.
// LOCALKIT_TEST_SLOWER=4 waits four times as long, for a slow computer or browser. That counts for the limits that a check
// states itself, too.
export const slower = Number(process.env.LOCALKIT_TEST_SLOWER) || 1;
const patience = 60000;
const waiting = ['waitForFunction', 'waitForSelector', 'waitForEvent', 'waitForURL', 'waitForLoadState', 'waitForRequest', 'waitForResponse', 'waitFor', 'goto', 'reload', 'goBack', 'goForward',
  'click', 'dblclick', 'tap', 'hover', 'fill', 'press', 'pressSequentially', 'check', 'uncheck', 'setChecked', 'selectOption', 'setInputFiles', 'dragTo', 'innerText', 'textContent', 'inputValue', 'screenshot'];
const longer = new WeakSet();
let isCounted = false;
/** Lets the limits in the options of these methods, and those of setDefaultTimeout(), count `times` as long on all objects of the same kinds. */
export function waitLonger(times, ...objects) {
  for (const kind of objects.map(Object.getPrototypeOf)) {
    if (longer.has(kind)) continue;
    longer.add(kind);
    const change = (name, make) => { if (Object.hasOwn(kind, name)) kind[name] = make(kind[name]); };
    change('setDefaultTimeout', (method) => function (time) { return method.call(this, time * times); });
    for (const name of waiting) change(name, (method) => function (...given) {
      const options = given.at(-1);
      // A page hands its work on to its frame, and a locator does that too. Each limit counts once.
      if (isCounted || !Number.isFinite(options?.timeout)) return method.apply(this, given);
      isCounted = true;
      try { return method.apply(this, [...given.slice(0, -1), { ...options, timeout: options.timeout * times }]); } finally { isCounted = false; }
    });
  }
}
/** Waits until `read` returns something that `accept` likes, and fails with the last value otherwise. */
export async function until(read, accept, label, timeout = patience) {
  for (const end = Date.now() + timeout * slower; ; await new Promise((resolve) => setTimeout(resolve, 60))) {
    const value = await read();
    if (accept(value)) return value;
    if (Date.now() > end) throw new Error(`${label}; last seen: ${JSON.stringify(value)?.slice(0, 500)}`);
  }
}

// How Chromium, Firefox and WebKit call a request that the page gave up, because it was left or needs the answer no more.
// A server that does not answer has other words.
const givenUp = /^(net::ERR_ABORTED|NS_BINDING_ABORTED|cancelled|Load request cancelled)$/;
// WebKit writes this about the address of a file in memory that the page took back while it was still read. The page itself
// notices that and goes on.
// The same words follow a file of the app that was still on its way when the page was left. A file that really fails comes as `requestfailed`.
// A ResizeObserver whose work changes a size again gets the rest with the next picture. Chromium keeps that to itself.
export const isHarmless = (text, origin) => /\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12} due to access control checks\.$|^ResizeObserver loop completed with undelivered notifications\.$/.test(text)
  || / due to access control checks\.$/.test(text) && ['127.0.0.1', 'localhost', 'lan.test'].some((name) => text.includes(`/${name}:${new URL(origin).port}/`));

// The place of a part on the screen, for pressing and dragging in it. It may lie below the window.
export async function boxOnScreen(page, part) {
  // Chrome on Android shows a bar of 48 pixels while a text field is in use. The press of a mouse ends it, and the page moves
  // under the drag. A finger that draws leaves the field in use, so nothing moves for a person.
  if (engine === 'android') {
    await page.evaluate(() => document.activeElement?.blur());
    await page.waitForFunction(() => Math.abs(visualViewport.height * visualViewport.scale - innerHeight) < 1);
  }
  await part.scrollIntoViewIfNeeded();
  return part.boundingBox();
}
// From one place of a part to another, each as a share of its width and height
export async function dragOn(page, part, from, to) {
  const box = await boxOnScreen(page, part);
  const place = ([x, y]) => [box.x + x * box.width, box.y + y * box.height];
  await page.mouse.move(...place(from));
  await page.mouse.down();
  await page.mouse.move(...place(to), { steps: 6 });
  await page.mouse.up();
}

// Opens a fresh browser profile. `log` collects page errors, console errors, failed requests except canceled ones, and
// dialogs. Dialogs are accepted unless `dialogs` is 'dismiss'. With `slow: 6` the processor seems six times slower.
export async function openSession(browser, origin, options = {}) {
  const { plainHttp = alwaysPlain, viewport = { width: 1280, height: 800 }, dialogs = 'accept', slow = 1, init, context = {} } = options;
  let browserContext;
  // Where all sessions have one storage, an address of its own gives each of them an empty one.
  // Tools that the user added run only when the server allows it. Where Playwright's bypassCSP does not help with that, the server says so.
  const customTools = (inWebKit || engine === 'safari') && context.bypassCSP;
  const standIn = customTools || ownAddress ? await alteredServer(origin, { customTools, ...(engine === 'safari' && { script: () => scriptText(browserContext.scripts) }) }) : plainHttp && origin.startsWith('https:') ? await alteredServer(origin) : null;
  if (onDevice) openPort(engine, new URL(standIn.origin).port);
  const address = new URL(standIn?.origin ?? origin);
  // Safari takes the name from the hosts file. A phone would ask the network for it. The emulator of Android reaches this
  // computer at 10.0.2.2 too, which is an address in a network like any other.
  if (plainHttp && engine === 'android') address.hostname = '10.0.2.2';
  else if (plainHttp && (!onDevice || engine === 'safari')) address.hostname = LAN_HOST;
  const target = address.origin;
  browserContext = await browser.newContext({
    viewport,
    acceptDownloads: true,
    serviceWorkers: 'block',
    ...serverAccess(origin),
    ...(engine ? forOther(context) : context),
  });
  if (engine) await prepareOther(browserContext, { ...context, plainTab: options.plainTab });
  // Where the page answers its questions itself, see answerQuestions() in devices.mjs
  if (onDevice && dialogs === 'dismiss') await browserContext.addInitScript(() => { window.kept.accept = false; });
  if (init) await browserContext.addInitScript(init);
  browserContext.setDefaultTimeout(patience * slower);
  const slowDown = async (page) => (await browserContext.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: slow });
  if (slow > 1) browserContext.on('page', (page) => slowDown(page).catch(() => {}));
  if (engine === 'firefox') browserContext.on('page', pressAgain);
  const page = await whileRunning(browser, browserContext.newPage());
  if (slower !== 1) waitLonger(slower, page, page.mainFrame?.() ?? page, page.locator?.('body') ?? page);
  // Another address after the # loads nothing. The browser tells the app of it, which then draws the page. In Firefox that can come after goto()
  // has returned, so the next step waits for one more message of the page.
  if (!onDevice) {
    const goto = page.goto.bind(page);
    page.goto = async (address, given) => {
      const response = await goto(address, given);
      if (!response && address !== 'about:blank') await page.evaluate(() => new Promise((resolve) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); resolve(); }; port2.postMessage(0); })).catch(() => {});
      return response;
    };
  }
  const log = [];
  page.on('pageerror', (error) => { if (!isHarmless(error.message, origin)) log.push('pageerror: ' + error.message); });
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type()) && !isHarmless(message.text(), origin)) log.push(`console.${message.type()}: ${message.text().slice(0, 400)}`);
  });
  // Chromium says ERR_ABORTED, too, when the server does not deliver the file of a worker. When a script is given up because
  // the page is left, the news of the next page come in the same moment, and its line is taken out again.
  const doubtful = new Set();
  page.on('requestfailed', (request) => {
    const reason = request.failure()?.errorText, line = `requestfailed: ${request.url().slice(0, 200)} ${reason}`;
    if (givenUp.test(reason)) {
      if (reason !== 'net::ERR_ABORTED' || request.resourceType() !== 'script' || request.frame() !== page.mainFrame()) return;
      doubtful.add(line);
      setTimeout(() => doubtful.delete(line), 100);
    }
    log.push(line);
  });
  page.on('framenavigated', (frame) => {
    if (frame !== page.mainFrame()) return;
    for (const line of doubtful) if (log.includes(line)) log.splice(log.lastIndexOf(line), 1);
    doubtful.clear();
  });
  page.on('dialog', (dialog) => {
    log.push(`dialog ${dialog.type()}: ${dialog.message().slice(0, 300)}`);
    (dialogs === 'dismiss' ? dialog.dismiss() : dialog.accept()).catch(() => {});
  });

  // Opens a tool, widget or Studio by its catalog id and waits until it is on the page. A check that holds back its code
  // goes on at once with `loading: true`.
  async function openTool(id, { loading = false } = {}) {
    await page.goto('about:blank');
    await page.goto(`${target}/#/tool/${id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction((shown) => document.querySelector(shown), loading ? '#tool-form, #tool-widget' : openedTool);
    return page;
  }

  // Fills a tool's form through the page, presses Run and returns what the page shows.
  // Values are keyed by field id. A file field takes one path or a list of paths.
  async function runTool(id, values = {}, { timeout = patience } = {}) {
    await openTool(id);
    for (const [key, value] of Object.entries(values)) {
      const control = page.locator(`#tool-form [name="${key}"]`).first();
      const { tag, type } = await control.evaluate((node) => ({ tag: node.tagName, type: node.type }));
      if (type === 'file') await control.setInputFiles(value);
      else if (type === 'checkbox') await control.setChecked(Boolean(value));
      else if (tag === 'SELECT') await control.selectOption(String(value));
      else await fillText(control, value);
    }
    // Click the real button. The result of a run that followed the filling does not count, also when it comes just before the press.
    await page.locator('#tool-form').evaluate((form) => {
      delete form.dataset.pressed;
      delete form.dataset.heard;
      addEventListener('mousedown', ({ target }) => { form.dataset.heard = target.id || target.localName; }, { capture: true, once: true });
      const press = (event) => {
        if (!event.target.closest('#run')) return;
        removeEventListener('click', press, true);
        for (const part of document.querySelector('#result').children) part.dataset.earlier = '';
        form.dataset.pressed = '';
      };
      // Before every other part of the page hears of it
      addEventListener('click', press, true);
    });
    await page.locator('#tool-form #run').click();
    await page.waitForFunction(
      () => {
        const form = document.querySelector('#tool-form');
        const part = document.querySelector('#result')?.firstElementChild;
        return form?.matches('[data-pressed]:not([aria-busy])') && part && !part.matches('[data-earlier], .result-empty');
      },
      null,
      { timeout },
    ).catch(async (error) => {
      const state = await page.evaluate(() => {
        const form = document.querySelector('#tool-form'), result = document.querySelector('#result');
        return `${form?.dataset.pressed === undefined ? `Run was not pressed, but ${form?.dataset.heard ?? 'nothing'}` : 'Run was pressed'}, ${form?.hasAttribute('aria-busy') ? 'the tool works' : 'the tool does not work'}, the page shows ${result?.firstElementChild?.outerHTML.slice(0, 200) ?? 'no result'}`;
      }).catch(() => 'the page does not answer');
      throw Object.assign(error, { message: `${error.message} ${id}: ${state}` });
    });
    return readResult(page);
  }

  const close = () => browserContext.close().finally(() => standIn?.close());
  return { page, context: browserContext, origin: target, log, openTool, runTool, close };
}
