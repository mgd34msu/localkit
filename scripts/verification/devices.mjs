// Browsers that Playwright cannot start with a new profile for each check:
//
//   ENGINE=iphone    Safari in the simulator of an iPhone or iPad on a Mac. ios_webkit_debug_proxy makes its open tab
//                    reachable, and Playwright connects to that. ENGINE_SERVER is its address, http://127.0.0.1:9222 if not given.
//   ENGINE=android   Chrome on the Android phone or emulator that adb knows. scripts/android.sh starts one and makes its
//                    Chrome reachable. ENGINE_SERVER is the address, http://127.0.0.1:9222 if not given.
//   ENGINE=safari    Safari of this Mac through safaridriver. ENGINE_SERVER is its address, http://127.0.0.1:4723 if not given.
//                    Playwright has no way into it, so SafariPage has the functions of a Playwright page that the checks of
//                    the tools use.
//
// All of them have one browser with one profile. So every session opens LocalKit at an address of its own, whose storage is
// empty at first. On an iPhone and in Safari the sessions take turns with the one tab, and in Safari a second page of a session
// gets a window of its own. Run these with --jobs 1.
import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, relative } from 'node:path';
import { runInNewContext } from 'node:vm';

export const devices = ['iphone', 'android', 'safari'];
export const oneTab = 'This browser has only one tab.', noPhone = 'Safari on a Mac has no touch screen.';
const wait = (time) => new Promise((done) => setTimeout(done, time));

// The checks name the keys of Windows and Linux. Apple systems have others for the same, and Tab reaches every control only with Option.
const appleKeys = { 'Control+ArrowRight': 'Alt+ArrowRight', 'Control+ArrowLeft': 'Alt+ArrowLeft', 'Control+Backspace': 'Alt+Backspace', 'Control+Delete': 'Alt+Delete', 'Control+y': 'Meta+Shift+z' };
export const allControls = { Tab: 'Alt+Tab', 'Shift+Tab': 'Alt+Shift+Tab' };
// Home and End only scroll there, and in a text Cmd and an arrow key move the caret instead. Lists, sliders and menus take
// Home and End as they are. The cells of Data Studio know Cmd+Home and Cmd+End.
const caretKeys = { Home: 'ArrowLeft', End: 'ArrowRight', 'Control+Home': 'ArrowUp', 'Control+End': 'ArrowDown' };
const withoutShift = (name) => name.replace('Shift+', '');
export const movesCaret = (name) => Object.hasOwn(caretKeys, withoutShift(name));
export const needsPlace = (name) => movesCaret(name) || Object.hasOwn(allControls, name);
/** The key of an Apple system for a key of Windows and Linux. `place` is what placeOfKeys() returns in the page. */
export function appleKey(name, place = 'text') {
  if (movesCaret(name) && (place === 'text' || (place === 'cell' && !name.startsWith('Control+')))) return `Meta+${name.includes('Shift+') ? 'Shift+' : ''}${caretKeys[withoutShift(name)]}`;
  if (place === 'cell' && Object.hasOwn(allControls, name)) return name; // The table goes on to the next cell itself.
  return allControls[name] ?? appleKeys[name] ?? name.replace(/^Control\+/, 'Meta+');
}
/** Runs in the page. Says whether what has the focus is a text, a cell of Data Studio, or something else. */
export function placeOfKeys() {
  let node = document.activeElement;
  while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
  const noText = /^(?:button|checkbox|color|file|image|radio|range|reset|submit)$/;
  if (!node || !(node.isContentEditable || node.localName === 'textarea' || (node.localName === 'input' && !noText.test(node.type)))) return 'elsewhere';
  return node.dataset.cellR ? 'cell' : 'text';
}
// Runs in the page. A phone has no such keys, so the caret goes to its place without one.
function moveCaret([name, place]) {
  if (place !== 'text' && (place !== 'cell' || name.startsWith('Control+'))) return false;
  getSelection().modify(name.includes('Shift+') ? 'extend' : 'move', name.endsWith('End') ? 'forward' : 'backward', name.startsWith('Control+') ? 'documentboundary' : 'lineboundary');
  return true;
}

// ---- What the page keeps for the checks

// Safari saves a file without telling Playwright or safaridriver. So the page keeps what it would save, and what went wrong.
// It also keeps the text that it has copied.
export function keepSaved() {
  if (window.kept) return;
  window.kept = { saved: [], errors: [], calls: [], answers: [] };
  const base64 = async (blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer()), parts = [];
    for (let i = 0; i < bytes.length; i += 32768) parts.push(String.fromCharCode(...bytes.subarray(i, i + 32768)));
    return btoa(parts.join(''));
  };
  const keep = (link) => {
    const file = { name: link.download, id: crypto.getRandomValues(new Uint32Array(2)).join() };
    // Asked for at once, because the page may take the address back.
    fetch(link.href).then((answer) => answer.blob()).then(async (blob) => { file.base64 = await base64(blob); }, (error) => { file.error = String(error); }).then(() => window.kept.saved.push(file));
  };
  addEventListener('click', (event) => {
    const link = event.composedPath().find((node) => node.localName === 'a' && node.hasAttribute('download'));
    if (!link || event.defaultPrevented) return;
    event.preventDefault();
    keep(link);
  });
  const { click } = HTMLAnchorElement.prototype;
  HTMLAnchorElement.prototype.click = function () {
    if (this.hasAttribute('download') && !this.isConnected) keep(this);
    else click.call(this);
  };
  // Phones and Safari ask the user before a page may read the clipboard. What the page has written there is known without that.
  if (navigator.clipboard) {
    const { clipboard } = navigator, { writeText } = clipboard;
    let last = '';
    clipboard.writeText = async (text) => { await writeText.call(clipboard, text); last = String(text); };
    clipboard.readText = async () => last;
  }
}
// Runs in the page. Returns the files that the check does not have yet.
function savedFiles(told) {
  if (!window.kept) return [];
  window.kept.saved = window.kept.saved.filter(({ id }) => !told.includes(id));
  return window.kept.saved;
}
// For Safari on a Mac, where nobody tells about errors either
function keepErrors() {
  const add = (kind, text) => window.kept.errors.push([kind, String(text).slice(0, 400)]);
  addEventListener('error', (event) => event.message && add('pageerror', event.message));
  addEventListener('unhandledrejection', (event) => add('pageerror', event.reason?.message ?? event.reason));
  // A library that asks whether it may make functions from text gets its answer that way.
  document.addEventListener('securitypolicyviolation', (event) => event.blockedURI !== 'eval' && add('error', `Content Security Policy: ${event.violatedDirective} ${event.blockedURI}`));
  for (const kind of ['error', 'warn']) {
    const tell = console[kind];
    console[kind] = (...parts) => { add(kind === 'warn' ? 'warning' : kind, parts.map((part) => part?.message ?? part).join(' ')); tell.apply(console, parts); };
  }
}
// With Shift, an arrow key of safaridriver has a sign without a shape as its name. A key that a person presses has the right one.
function nameKeys() {
  const { get } = Object.getOwnPropertyDescriptor(KeyboardEvent.prototype, 'key');
  Object.defineProperty(KeyboardEvent.prototype, 'key', { configurable: true, get() { const key = get.call(this); return /^[\p{Cc}\p{Co}]$/u.test(key) ? this.code : key; } });
}
// A question of the page would stop everything on an iPhone and in Safari. It gets the answer yes.
function answerQuestions() {
  const add = (kind, text) => window.kept.errors.push([kind, String(text).slice(0, 400)]);
  // Playwright's own answers on an iPhone, always "no", cannot be replaced by a plain assignment.
  const answer = (name, value) => Object.defineProperty(window, name, { configurable: true, writable: true, value });
  answer('alert', (text) => { add('dialog alert', text); });
  answer('confirm', (text) => { add('dialog confirm', text); return window.kept.accept !== false; });
  answer('prompt', (text, value = '') => { add('dialog prompt', text); return window.kept.accept === false ? null : value; });
}
// On an iPhone, Playwright's mouse consists of events that a script makes, and it leaves out pointerdown and pointerup. Nothing
// of the browser follows an element that asks for all further events of such a pointer either.
function addPointers() {
  if (window.hasPointers) return;
  window.hasPointers = true;
  const POINTER = 1, { setPointerCapture, releasePointerCapture, hasPointerCapture } = Element.prototype;
  let holder = null;
  const tell = (node, name) => node.dispatchEvent(new PointerEvent(name, { bubbles: true, composed: true, pointerId: POINTER, pointerType: 'mouse', isPrimary: true }));
  const release = () => { const node = holder; holder = null; if (node?.isConnected) tell(node, 'lostpointercapture'); };
  Element.prototype.setPointerCapture = function (id) {
    if (id !== POINTER) return setPointerCapture.call(this, id);
    if (holder === this) return;
    release();
    holder = this;
    tell(this, 'gotpointercapture');
  };
  Element.prototype.releasePointerCapture = function (id) { if (id !== POINTER) releasePointerCapture.call(this, id); else if (holder === this) release(); };
  Element.prototype.hasPointerCapture = function (id) { return id === POINTER ? holder === this : hasPointerCapture.call(this, id); };
  const values = ({ clientX, clientY, screenX, screenY, button, buttons, ctrlKey, shiftKey, altKey, metaKey, detail }) => ({ bubbles: true, cancelable: true, composed: true, view: window, clientX, clientY, screenX, screenY, button, buttons, ctrlKey, shiftKey, altKey, metaKey, detail });
  const pointer = (name, event, node) => node.dispatchEvent(new PointerEvent(name, { ...values(event), detail: 0, pointerId: POINTER, pointerType: 'mouse', isPrimary: true, pressure: event.buttons ? .5 : 0 }));
  let isStopped = false;
  for (const [name, own] of [['mousedown', 'pointerdown'], ['mouseup', 'pointerup']]) addEventListener(name, (event) => {
    if (!event.__pwTrustedSynthetic) return;
    const goal = pointer(own, event, holder?.isConnected ? holder : event.composedPath()[0]);
    // A page that has stopped pointerdown hears no mouse events until the button is up again.
    if (own === 'pointerdown') isStopped = !goal;
    if (isStopped) { event.stopImmediatePropagation(); event.preventDefault(); }
    if (own === 'pointerup') { isStopped = false; release(); }
  }, true);
  for (const name of ['pointermove', 'mousemove']) addEventListener(name, (event) => {
    if (!event.__pwTrustedSynthetic || !holder?.isConnected || event.composedPath()[0] === holder) return;
    event.stopImmediatePropagation();
    if (name === 'pointermove') pointer(name, event, holder); else if (!isStopped) holder.dispatchEvent(new MouseEvent(name, values(event)));
  }, true);
}
// Drag and drop as the page sees it. Neither a phone nor WebDriver begins one of the system for a mouse.
function dragByEvents(source, target, start, end) {
  const place = (node, position) => { const box = node.getBoundingClientRect(); return { node, clientX: Math.floor(box.x + (position?.x ?? box.width / 2)), clientY: Math.floor(box.y + (position?.y ?? box.height / 2)) }; };
  const dataTransfer = new DataTransfer(), send = (name, { node, clientX, clientY }) => node.dispatchEvent(new DragEvent(name, { bubbles: true, cancelable: true, composed: true, dataTransfer, clientX, clientY }));
  const dragged = { ...place(source, start), node: source.closest('[draggable=true]') };
  send('dragstart', dragged);
  return new Promise((done) => (window.__pwClock?.builtins ?? window).setTimeout(done, 50)).then(() => {
    const over = place(target, end), inside = document.elementFromPoint(over.clientX, over.clientY), goal = { ...over, node: over.node.contains(inside) ? inside : over.node };
    send('dragenter', goal);
    if (!send('dragover', goal)) send('drop', goal);
    send('dragend', dragged);
  });
}

// A file that the page kept, as Playwright gives a download
function download({ name, base64, error }) {
  let path;
  const save = () => (path ??= join(mkdtempSync(join(tmpdir(), 'localkit-saved-')), 'file'), writeFileSync(path, Buffer.from(base64 ?? '', 'base64')), path);
  return { suggestedFilename: () => name, failure: async () => error ?? null, path: async () => { if (error) throw new Error(error); return save(); }, saveAs: async (to) => copyFileSync(save(), to) };
}
// Adds waitForEvent(), on() and once() for downloads to a page, by asking it again and again while somebody listens.
class Downloads extends EventEmitter {
  constructor(ask) {
    super();
    Object.assign(this, { ask, told: [] });
    this.on('newListener', () => this.watch());
  }
  async watch() {
    if (this.watching) return;
    this.watching = true;
    await wait(0);
    while (this.listenerCount('download')) {
      // An answer can get lost while the page does something else. So a file stays there until the next question names it.
      const saved = await this.ask(this.told).catch(() => []);
      for (const file of saved ?? []) if (!this.told.includes(file.id)) { this.told.push(file.id); this.emit('download', download(file)); }
      await wait(150);
    }
    this.watching = false;
  }
  next(timeout) {
    return new Promise((resolve, reject) => {
      const late = setTimeout(() => { this.off('download', done); reject(new Error(`Timeout ${timeout}ms exceeded while waiting for a download`)); }, timeout);
      const done = (file) => { clearTimeout(late); resolve(file); };
      this.once('download', done);
    });
  }
}

// ---- Phones, with Playwright

// The list of Safari's tabs. iOS 18 also names service workers there. Playwright would connect to them too, and they never answer.
let tabList;
const tabsOnly = (address) => tabList ??= new Promise((resolve, reject) => {
  const server = createServer(async (request, response) => {
    try {
      const tabs = await (await fetch(address + request.url)).json();
      response.end(JSON.stringify(tabs.filter((tab) => tab.title !== 'ServiceWorker')));
    } catch (error) { response.writeHead(502).end(error.message); }
  }).once('error', reject).listen(0, '127.0.0.1', () => { server.unref(); resolve(`http://127.0.0.1:${server.address().port}`); });
});
// Starts the connection and returns { page, context, close }.
async function connectPhone() {
  const { webkit } = await import('playwright');
  const browser = await webkit.connectOverCDP(await tabsOnly(process.env.ENGINE_SERVER || 'http://127.0.0.1:9222'), { timeout: 60000 });
  const [context] = browser.contexts();
  // Safari may have further tabs behind the one that is shown.
  const isShown = (page) => Promise.race([page.evaluate(() => document.visibilityState === 'visible').catch(() => false), wait(5000)]);
  let [page] = context.pages();
  for (const other of context.pages().length > 1 ? context.pages() : []) if (await isShown(other)) { page = other; break; }
  return { context, page, close: () => browser.close() };
}
// Chrome on Android makes no second profile, but tabs. Every session has one, and scripts and routes belong to its page. Chrome
// answers the questions of a page with no while another tab is in front.
let android, front;
async function connectAndroid() {
  const { chromium } = await import('playwright');
  if (!android) {
    android = await chromium.connectOverCDP(process.env.ENGINE_SERVER || 'http://127.0.0.1:9222', { timeout: 60000 });
    // Nobody is there to answer the question of the browser.
    await android.contexts()[0].grantPermissions(['clipboard-read', 'clipboard-write', 'camera', 'microphone']);
  }
  const page = await android.contexts()[0].newPage();
  return { context: page, page, close: () => page.close() };
}

// These answer at once. Everything else that a page can do waits until its session has the tab.
const atOnce = new Set(['mainFrame', 'frames', 'frame', 'url', 'isClosed', 'viewportSize', 'video', 'workers']);
const inputs = new Set(['keyboard', 'mouse', 'touchscreen', 'clock']);
// These lead from a page or a locator to another locator.
const toLocator = new Set(['locator', 'getByRole', 'getByText', 'getByLabel', 'getByPlaceholder', 'getByAltText', 'getByTitle', 'getByTestId', 'frameLocator', 'contentFrame', 'owner', 'first', 'last', 'nth', 'filter', 'and', 'or']);
const nothing = async () => {};
// A locator that stays good while the tab goes from session to session: it keeps its steps and takes them again for every use.
const stepsOf = Symbol('steps');
function follow(page, steps) {
  const real = (value) => (value?.[stepsOf] ? follow(page, value[stepsOf]) : value && Object.getPrototypeOf(value) === Object.prototype ? Object.fromEntries(Object.entries(value).map(([key, part]) => [key, real(part)])) : value);
  return steps.reduce((from, [name, given]) => from[name](...given.map(real)), page);
}
function lasting(session, steps) {
  return new Proxy({}, {
    get: (_, key) => {
      if (key === stepsOf) return steps;
      if (key === 'then' || typeof key === 'symbol') return undefined;
      if (key === 'page') return () => session.page;
      if (toLocator.has(key)) return (...given) => lasting(session, [...steps, [key, given]]);
      // On an iPhone, Playwright sets the value of a field by a script. Safari then sends no `change` when the field is left, an
      // empty text changes nothing, and in a number field the new number stands behind the old one.
      if (key === 'fill') return async (value, options) => {
        const field = follow((await session.hold()).page, steps);
        if (session.connect === connectAndroid) { if (!(await field.evaluate(fillDirectly, String(value), options))) await field.fill(value, options); return; }
        for (const end = Date.now() + (options?.timeout ?? session.time); !(await field.evaluate(fillTyped, String(value), options)); await wait(60))
          if (Date.now() > end) throw new Error('Timeout exceeded. The field cannot be changed.');
      };
      // A phone has no folders to choose.
      if (key === 'setInputFiles') return async (given, options) => {
        const field = follow((await session.hold()).page, steps);
        if ([given].flat().some((file) => typeof file === 'string' && statSync(file).isDirectory())) await field.evaluate(putFiles, filesFor(given));
        else await field.setInputFiles(given, options);
      };
      if (key === 'tap' && session.connect === connectAndroid) return async (options) => {
        const { page } = await session.hold(), field = follow(page, steps);
        await field.click({ ...options, trial: true });
        const { x, y, width, height } = await field.boundingBox();
        await touch(page, x + width / 2, y + height / 2);
      };
      if (key === 'press' && session.connect !== connectAndroid) return async (name, options) => {
        const { page } = await session.hold(), field = follow(page, steps);
        if (movesCaret(name)) {
          await field.focus(options);
          if (await page.evaluate(moveCaret, [name, await page.evaluate(placeOfKeys)])) return;
        }
        await field.press(name, options);
      };
      if (key === 'dragTo') return async (target, options = {}) => {
        const { page } = await session.hold(), from = follow(page, steps), to = follow(page, target[stepsOf]);
        if (!(await from.evaluate((node) => Boolean(node.closest('[draggable=true]'))))) return from.dragTo(to, options);
        await to.scrollIntoViewIfNeeded();
        // Playwright calls only what is a function here, not a text that makes one there.
        await from.evaluate(new Function('from', 'given', `return (${dragByEvents})(from, ...given);`), [await to.elementHandle(), options.sourcePosition, options.targetPosition]);
      };
      return async (...given) => follow((await session.hold()).page, [...steps, [key, given]]);
    },
  });
}
// Playwright touches only pages that it has opened itself with a touch screen. The click comes a moment after the finger has
// left, and not at all where the page does something else with the touch.
const touching = new WeakMap(); // One connection for each page, because a double tap leaves no time for another one
async function touch(page, x, y) {
  if (!touching.has(page)) touching.set(page, await page.context().newCDPSession(page));
  const session = touching.get(page);
  await page.evaluate(() => { window.afterTouch = new Promise((done) => addEventListener('click', () => setTimeout(done), { capture: true, once: true })); });
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.evaluate(() => Promise.race([window.afterTouch, new Promise((done) => setTimeout(done, 400))]));
}
// Not for a field that a person types in: `change` comes when such a field is left, and would be one more step for Undo here.
function fillDirectly(node, value) {
  if (node.tagName === 'LABEL') node = node.control;
  if (node.tagName !== 'INPUT' || ['text', 'search', 'password', 'email', 'url', 'tel', 'number'].includes(node.type)) return false;
  node.focus();
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value').set.call(node, value);
  for (const name of ['input', 'change']) node.dispatchEvent(new Event(name, { bubbles: true }));
  return true;
}

// Returns whether the field could be changed. As typed: the browser sends `input` now and `change` when the field is left.
function fillTyped(node, value) {
  if (node.tagName === 'LABEL') node = node.control;
  if (node.disabled || node.readOnly || !node.checkVisibility()) return false;
  if (!node.isContentEditable && node.localName !== 'textarea' && !['text', 'search', 'password', 'email', 'url', 'tel'].includes(node.type)) {
    // A date field with the focus opens the wheels of the iPhone, and these put in the time of now.
    if (['date', 'datetime-local', 'month', 'time', 'week'].includes(node.type)) document.activeElement?.blur(); else node.focus();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value').set.call(node, value);
    for (const name of ['input', 'change']) node.dispatchEvent(new Event(name, { bubbles: true }));
    return true;
  }
  node.focus();
  if (node.isContentEditable) getSelection().selectAllChildren(node); else node.select();
  if (value) document.execCommand('insertText', false, value); else document.execCommand('delete');
  return true;
}

class PhoneSession {
  constructor(tab, connect) {
    Object.assign(this, { tab, connect, scripts: connect === connectAndroid ? [[keepSaved]] : [[keepSaved], [answerQuestions], [addPointers]], listeners: [], routes: [], time: 60000 });
    this.downloads = new Downloads((told) => (this.live ? this.live.page.evaluate(savedFiles, told) : []));
    const own = {
      context: () => this.context,
      on: (name, act) => { this.listen(name, act); return this.page; },
      once: (name, act) => { this.listen(name, act, true); return this.page; },
      off: (name, act) => { this.unlisten(name, act); return this.page; },
      removeListener: (name, act) => { this.unlisten(name, act); return this.page; },
      waitForEvent: async (name, options = {}) => {
        const timeout = (typeof options === 'object' && options.timeout) || this.time;
        if (name === 'download') return this.downloads.next(timeout);
        return (await this.hold()).page.waitForEvent(name, options);
      },
      goto: (address, options) => this.goto(address, options),
      addInitScript: (...script) => this.addInitScript(...script),
      route: (...route) => this.route(...route),
      setDefaultTimeout: (time) => this.setDefaultTimeout(time),
      setViewportSize: nothing,
      bringToFront: nothing,
      close: () => this.close(),
      press: (selector, name, options) => this.page.locator(selector).first().press(name, options),
      // All tabs share one context, and the clock of Playwright would stay in it for good.
      clock: ownClock(connect === connectAndroid ? 'chromium' : 'webkit', (script) => this.addInitScript(script), async (script) => (await this.hold()).page.evaluate(`(async () => { ${script} })()`)),
    };
    this.page = new Proxy({}, {
      get: (_, key) => {
        if (key in own) return own[key];
        if (key === 'then' || typeof key === 'symbol') return undefined;
        if (toLocator.has(key)) return (...given) => lasting(this, [[key, given]]);
        if (inputs.has(key)) return new Proxy({}, {
          get: (_, name) => async (...given) => {
            const { page } = await this.hold();
            if (key === 'touchscreen' && this.connect === connectAndroid) return touch(page, ...given);
            if (name === 'press' && this.connect !== connectAndroid && movesCaret(given[0]) && await page.evaluate(moveCaret, [given[0], await page.evaluate(placeOfKeys)])) return;
            return page[key][name](...given);
          },
        });
        const { live } = this;
        if (!atOnce.has(key) && (!live || typeof live.page[key] === 'function')) return async (...given) => (await this.hold()).page[key](...given);
        if (!live) throw new Error(`page.${key} was used before the page was opened.`);
        const value = live.page[key];
        return typeof value === 'function' ? value.bind(live.page) : value;
      },
    });
    this.context = {
      pages: () => [this.page],
      newPage: async () => {
        if (!this.given) {
          this.given = true;
          return this.page;
        }
        if (this.connect !== connectAndroid) throw new Error(oneTab);
        const { page } = await connectAndroid();
        page.setDefaultTimeout(this.time);
        for (const script of this.scripts) await page.addInitScript(...script);
        for (const route of this.routes) await page.route(...route);
        return page;
      },
      addInitScript: (...script) => this.addInitScript(...script),
      route: (...route) => this.route(...route),
      setDefaultTimeout: (time) => this.setDefaultTimeout(time),
      grantPermissions: nothing, clearPermissions: nothing, on() {}, once() {}, off() {},
      browser: () => null,
      newCDPSession: async () => { throw new Error('CDP session is only available in Chromium'); },
      close: () => this.close(),
    };
  }
  // Takes the tab from the session that has it, or brings the own one to the front.
  async hold() {
    if (this.live && this.connect === connectAndroid && front !== this) {
      front = this;
      await this.live.page.bringToFront();
    }
    if (this.live) return this.live;
    if (this.closed) throw new Error('Target page, context or browser has been closed');
    await this.tab.holder?.leave();
    this.tab.holder = this;
    const live = await this.connect();
    live.context.setDefaultTimeout(this.time);
    for (const script of this.scripts) await live.context.addInitScript(...script);
    for (const route of this.routes) await live.context.route(...route);
    for (const { name, act } of this.listeners) live.page.on(name, act);
    front = this;
    if (this.connect === connectAndroid) await live.page.bringToFront();
    return (this.live = live);
  }
  async leave() {
    const { live } = this;
    this.live = null;
    if (this.tab.holder === this) this.tab.holder = null;
    await live?.close().catch(() => {});
  }
  async close() {
    if (this.closed) return;
    await this.live?.page.goto('about:blank').catch(() => {});
    await this.leave();
    this.closed = true;
    this.downloads.removeAllListeners('download');
  }
  listen(name, act, once) {
    if (name === 'download') return void this.downloads[once ? 'once' : 'on'](name, act);
    const entry = { name, given: act, act };
    if (once) entry.act = (...news) => { this.unlisten(name, act); act(...news); };
    this.listeners.push(entry);
    this.live?.page.on(name, entry.act);
  }
  unlisten(name, act) {
    if (name === 'download') return void this.downloads.off(name, act);
    const index = this.listeners.findIndex((entry) => entry.name === name && entry.given === act);
    if (index < 0) return;
    this.live?.page.off(name, this.listeners[index].act);
    this.listeners.splice(index, 1);
  }
  async addInitScript(...script) {
    this.scripts.push(script);
    await this.live?.context.addInitScript(...script);
  }
  async route(...route) {
    this.routes.push(route);
    await this.live?.context.route(...route);
  }
  setDefaultTimeout(time) {
    this.time = time;
    this.live?.context.setDefaultTimeout(time);
  }
  // Playwright waits in vain when only the part after the # changes.
  async goto(address, options) {
    const { page } = await this.hold(), there = new URL(address, page.url()).href;
    if (!there.includes('#') || there.split('#')[0] !== page.url().split('#')[0]) return page.goto(there, options);
    await page.evaluate((there) => { location.href = there; }, there);
    return null;
  }
}

// ---- Safari of this Mac

const driver = () => process.env.ENGINE_SERVER || 'http://127.0.0.1:4723';
async function send(method, path, body) {
  const answer = await fetch(driver() + path, { method, headers: { 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) });
  const { value } = await answer.json();
  if (value?.error) throw Object.assign(new Error(`${value.error}: ${value.message}`), { kind: value.error });
  return value;
}
// The driver has one session with one current window. A page puts the name of its window behind that of the session, as in
// /session/12~page-3/url. While there are several windows, one question after another is sent, each to its own window.
const windows = { open: [], current: null, last: Promise.resolve() };
async function ask(method, path, body) {
  const [, session, handle, rest] = /^(\/session\/[^/~]+)~([^/]+)(.*)$/.exec(path) ?? [];
  if (!handle) return send(method, path, body);
  if (windows.open.length < 2 && windows.current === handle) return send(method, session + rest, body);
  const turn = windows.last.then(async () => {
    for (let isAgain = false; ; isAgain = true) {
      try {
        if (windows.current !== handle) await send('POST', session + '/window', { handle });
        windows.current = handle;
        return await send(method, session + rest, body);
      } catch (error) {
        // Right after another window has closed, the driver can lose the one that it was just given.
        if (isAgain || error.kind !== 'no such window' || !windows.open.some((other) => other.handle === handle)) throw error;
        windows.current = null;
      }
    }
  });
  windows.last = turn.catch(nothing);
  return turn;
}
async function closeWindow(session, own) {
  windows.open = windows.open.filter((other) => other !== own);
  await ask('DELETE', `${session}~${own.handle}/window`);
  windows.current = null;
}
const elementKey = 'element-6066-11e4-a52e-4f735466cecf';

// Values that JSON does not know go to the page and back as { $: kind }.
const pack = (value) => JSON.stringify(value, (_, part) => (part === undefined ? { $: 'undefined' } : typeof part === 'number' && !Number.isFinite(part) ? { $: String(part) } : part));
const unpack = (text) => {
  const open = (part) => {
    if (Array.isArray(part)) return part.map(open);
    if (!part || typeof part !== 'object') return part;
    if (part.$ === 'undefined') return undefined;
    if (part.$) return Number(part.$);
    return Object.fromEntries(Object.entries(part).map(([key, value]) => [key, open(value)]));
  };
  return open(JSON.parse(text));
};

// Playwright's own code for selectors and for the clock of a page. It is packed into one file, as texts.
const bundle = createRequire(import.meta.url).resolve('playwright-core/package.json').replace('package.json', 'lib/coreBundle.js');
const packed = (name) => {
  const text = readFileSync(bundle, 'utf8'), start = text.indexOf(`"packages/playwright-core/src/generated/${name}.ts"() {`);
  const [, source] = /^[^\n]*\n\s*"use strict";\n\s*\w+ = ([\s\S]*?);\n  \}\n\}\);/.exec(text.slice(start)) ?? [];
  if (!source) throw new Error(`This version of Playwright keeps ${name} in another place.`);
  return runInNewContext(source);
};
// A clock as Playwright's page.clock, for one page alone. Every step also stays as a script for the next address of the page.
function ownClock(browser, addInitScript, runNow) {
  let clocked;
  const clock = async (step, ...values) => {
    if (!clocked) {
      clocked = `(() => { const module = {}; ${packed('clockSource')}; window.__pwClock ??= (module.exports.inject())(globalThis, '${browser}'); })();`;
      await addInitScript(clocked);
      await runNow(clocked);
    }
    await addInitScript(`window.__pwClock.controller.log(${[JSON.stringify(step), Date.now(), ...values].join(', ')});`);
    await runNow(`await window.__pwClock.controller.${step}(${values.join(', ')});`);
  };
  return {
    install: ({ time } = {}) => clock('install', time === undefined ? Date.now() : new Date(time).getTime()),
    pauseAt: (time) => clock('pauseAt', new Date(time).getTime()),
    runFor: (time) => clock('runFor', time),
    fastForward: (time) => clock('fastForward', time),
    resume: () => clock('resume'),
    setFixedTime: (time) => clock('setFixedTime', new Date(time).getTime()),
    setSystemTime: (time) => clock('setSystemTime', new Date(time).getTime()),
  };
}
const selectorScript = () => `window.elementsOf = (selector) => {
  const own = window.elementsOf.own ??= (() => { const module = {}; ${packed('injectedScriptSource')}; return new (module.exports.InjectedScript())(globalThis, { isUnderTest: false, sdkLanguage: 'javascript', testIdAttributeName: 'data-testid', stableRafCount: 1, browserName: 'webkit', isUtilityWorld: false, customEngines: [] }); })();
  return own.querySelectorAll(own.parseSelector(selector), document);
};`;
const { iso } = createRequire(import.meta.url)(bundle);
const words = (text, exact = false) => iso.escapeForTextSelector(text, exact), attribute = (text, exact = false) => iso.escapeForAttributeSelector(text, exact);

const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.tif': 'image/tiff', '.tiff': 'image/tiff', '.heic': 'image/heic', '.pdf': 'application/pdf', '.txt': 'text/plain', '.csv': 'text/csv', '.json': 'application/json', '.html': 'text/html', '.md': 'text/markdown', '.xml': 'text/xml', '.zip': 'application/zip', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.epub': 'application/epub+zip' };
// What a file field gets for a path, a folder or a file of the check
function filesFor(given) {
  const read = (path, folder) => ({ name: basename(path), type: types[extname(path).toLowerCase()] ?? '', data: readFileSync(path).toString('base64'), changed: Math.floor(statSync(path).mtimeMs), ...(folder && { place: relative(dirname(folder), path) }) });
  return [given].flat().flatMap((file) => {
    if (typeof file !== 'string') return { name: file.name, type: file.mimeType, data: file.buffer.toString('base64') };
    if (!statSync(file).isDirectory()) return read(file);
    return readdirSync(file, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => read(join(entry.parentPath, entry.name), file));
  });
}

// For the page: puts such files into a file field
function putFiles(node, files) {
  if (node.tagName === 'LABEL') node = node.control;
  const list = new DataTransfer();
  for (const { name, type, data, changed, place } of files) {
    const file = new File([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], name, { type, lastModified: changed });
    if (place) Object.defineProperty(file, 'webkitRelativePath', { value: place });
    list.items.add(file);
  }
  node.files = list.files;
  // The list makes files of its own, without the place in the folder.
  if (files.some(({ place }) => place)) files.forEach(({ place }, i) => Object.defineProperty(node.files[i], 'webkitRelativePath', { value: place }));
  for (const name of ['input', 'change']) node.dispatchEvent(new Event(name, { bubbles: true }));
}

class SafariLocator {
  constructor(page, selector) { Object.assign(this, { page_: page, selector }); }
  with(part) { return new SafariLocator(this.page_, this.selector ? `${this.selector} >> ${part}` : part); }
  locator(inner, conditions = {}) { return this.with(typeof inner === 'string' ? inner : 'internal:chain=' + JSON.stringify(inner.selector)).filter(conditions); }
  first() { return this.with('nth=0'); }
  last() { return this.with('nth=-1'); }
  nth(place) { return this.with('nth=' + place); }
  filter({ hasText, hasNotText, has, visible }) {
    let found = this;
    if (hasText !== undefined) found = found.with('internal:has-text=' + words(hasText));
    if (hasNotText !== undefined) found = found.with('internal:has-not-text=' + words(hasNotText));
    if (has) found = found.with('internal:has=' + JSON.stringify(has.selector));
    if (visible !== undefined) found = found.with('visible=' + visible);
    return found;
  }
  and(other) { return this.with('internal:and=' + JSON.stringify(other.selector)); }
  or(other) { return this.with('internal:or=' + JSON.stringify(other.selector)); }
  getByRole(role, { name, exact, ...rest } = {}) { return this.with(`internal:role=${role}${Object.entries(rest).map(([key, value]) => `[${key}=${value}]`).join('')}${name === undefined ? '' : `[name=${attribute(name, exact)}]`}`); }
  getByText(text, { exact } = {}) { return this.with('internal:text=' + words(text, exact)); }
  getByLabel(text, { exact } = {}) { return this.with('internal:label=' + words(text, exact)); }
  getByPlaceholder(text, { exact } = {}) { return this.with(`internal:attr=[placeholder=${attribute(text, exact)}]`); }
  getByTitle(text, { exact } = {}) { return this.with(`internal:attr=[title=${attribute(text, exact)}]`); }
  page() { return this.page_; }
  // Runs `act` with all elements, as soon as there are any. A page that has only just begun to load has no scripts of a session yet.
  async withAll(act, given, { timeout = this.page_.time, none = false } = {}) {
    const end = Date.now() + timeout;
    for (;;) {
      const answer = await this.page_.run_(`async (selector, given) => { const nodes = window.elementsOf?.(selector); if (!nodes) return null; return nodes.length || ${none} ? { done: await (${act})(nodes, given) } : null; }`, [this.selector, given]);
      if (answer) return answer.done;
      if (Date.now() > end) throw new Error(`Timeout ${timeout}ms exceeded. Nothing is there: ${this.selector}`);
      await wait(60);
    }
  }
  one(act, given, options) {
    return this.withAll(`(nodes, given) => { if (nodes.length > 1) throw new Error('strict mode violation: ' + nodes.length + ' elements for ' + ${JSON.stringify(this.selector)}); return (${act})(nodes[0], given); }`, given, options);
  }
  evaluate(act, given, options) { return this.one(act, given, options); }
  evaluateAll(act, given) { return this.withAll(act, given, { none: true }); }
  count() { return this.withAll((nodes) => nodes.length, null, { none: true }); }
  async all() { return Array.from({ length: await this.count() }, (_, i) => this.nth(i)); }
  textContent(options) { return this.one((node) => node.textContent, null, options); }
  innerText(options) { return this.one((node) => node.innerText, null, options); }
  innerHTML(options) { return this.one((node) => node.innerHTML, null, options); }
  inputValue(options) { return this.one((node) => (node.tagName === 'LABEL' ? node.control : node).value, null, options); }
  getAttribute(name, options) { return this.one((node, name) => node.getAttribute(name), name, options); }
  focus() { return this.one((node) => node.focus()); }
  blur() { return this.one((node) => node.blur()); }
  isDisabled(options) { return this.one((node) => Boolean(node.disabled), null, options); }
  isEnabled(options) { return this.one((node) => !node.disabled, null, options); }
  isChecked(options) { return this.one((node) => (node.tagName === 'LABEL' ? node.control : node).checked, null, options); }
  isVisible() { return this.withAll((nodes) => nodes.length > 0 && nodes[0].checkVisibility({ visibilityProperty: true }), null, { none: true }); }
  async isHidden() { return !(await this.isVisible()); }
  allTextContents() { return this.evaluateAll((nodes) => nodes.map((node) => node.textContent)); }
  allInnerTexts() { return this.evaluateAll((nodes) => nodes.map((node) => node.innerText)); }
  dispatchEvent(name, detail = {}) {
    return this.one((node, [name, detail]) => {
      const kind = /^(mouse|click|dblclick|contextmenu)/.test(name) ? MouseEvent : name.startsWith('pointer') ? PointerEvent : name.startsWith('key') ? KeyboardEvent : name === 'wheel' ? WheelEvent : Event;
      node.dispatchEvent(new kind(name, { bubbles: true, cancelable: true, composed: true, ...detail }));
    }, [name, detail]);
  }
  boundingBox(options) { return this.one((node) => { const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height }; }, null, options); }
  scrollIntoViewIfNeeded() { return this.one((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' })); }
  async waitFor({ state = 'visible', timeout = this.page_.time } = {}) {
    const end = Date.now() + timeout;
    for (;;) {
      const seen = state === 'attached' || state === 'detached' ? (await this.count()) > 0 : await this.isVisible();
      if (seen === ['visible', 'attached'].includes(state)) return;
      if (Date.now() > end) throw new Error(`Timeout ${timeout}ms exceeded while waiting for ${this.selector} to be ${state}`);
      await wait(60);
    }
  }
  // Where the pointer has to go, as soon as nothing covers the element any more
  async place({ timeout = this.page_.time, position, force = false, guard = false } = {}) {
    const end = Date.now() + timeout;
    for (let tries = 0; ; tries++) {
      const place = await this.one(async (node, [position, force, guard, tries]) => {
        if (!node.checkVisibility({ visibilityProperty: true })) return { why: 'It is not shown.' };
        if (node.disabled && !force) return { why: 'It is switched off.' };
        const seen = node.getBoundingClientRect();
        // A part of the page that scrolls by itself, or a bar that stays at the edge, can hide it as well.
        if (tries || seen.top < 0 || seen.left < 0 || seen.bottom > innerHeight || seen.right > innerWidth) node.scrollIntoView({ block: ['center', 'start', 'end'][tries % 3], inline: 'center', behavior: 'instant' });
        // A check may have stopped the clock of the page.
        const { requestAnimationFrame } = window.__pwClock?.builtins ?? window;
        await new Promise((done) => requestAnimationFrame.call(window, () => requestAnimationFrame.call(window, done)));
        const box = node.getBoundingClientRect(), x = Math.floor(box.x + (position?.x ?? box.width / 2)), y = Math.floor(box.y + (position?.y ?? box.height / 2)), top = document.elementFromPoint(x, y);
        const fits = (top) => top && (node.contains(top) || top.contains(node) || top.closest('label')?.control === node);
        if (!force && !fits(top)) return { why: `At ${x}, ${y} is ${top ? `<${top.localName} class="${top.getAttribute('class') ?? ''}">` : 'nothing'}.` };
        // A picture above that comes meanwhile may push the element away. Then nothing else gets the click.
        if (guard) {
          let isMissed;
          const names = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'contextmenu', 'auxclick'];
          const look = (event) => { if (!event.isTrusted) return; isMissed ??= !event.composedPath().includes(node) && !fits(event.target); if (isMissed) { event.stopImmediatePropagation(); event.preventDefault(); } };
          for (const name of names) window.addEventListener(name, look, true);
          window.endGuard = () => { for (const name of names) window.removeEventListener(name, look, true); return isMissed; };
        }
        return { x, y };
      }, [position, force, guard && !force, tries], { timeout });
      if (!place.why) return place;
      if (Date.now() > end) throw new Error(`Timeout ${timeout}ms exceeded. ${this.selector} cannot be clicked. ${place.why}`);
      await wait(60);
    }
  }
  // Real clicks, which count as actions of the user
  async click(options = {}) {
    for (const end = Date.now() + (options.timeout ?? this.page_.time); ;) {
      const { x, y } = await this.place({ ...options, guard: true });
      await this.page_.mouse.click(x, y, options);
      if (!(await this.page_.run_('async () => { const isMissed = window.endGuard?.(); delete window.endGuard; return isMissed; }'))) return;
      if (Date.now() > end) throw new Error(`Timeout exceeded. ${this.selector} moves away from every click.`);
    }
  }
  dblclick(options) { return this.click({ ...options, clickCount: 2 }); }
  tap(options) { return this.click(options); }
  async hover(options) { const { x, y } = await this.place(options); await this.page_.mouse.move(x, y); }
  async dragTo(target, { sourcePosition, targetPosition } = {}) {
    const from = await this.place({ position: sourcePosition }), { mouse } = this.page_;
    if (await this.one((node) => Boolean(node.closest('[draggable=true]')))) {
      await target.scrollIntoViewIfNeeded();
      return this.page_.run_(`async (from, to, start, end) => (${dragByEvents})(window.elementsOf(from)[0], window.elementsOf(to)[0], start, end)`, [this.selector, target.selector, sourcePosition, targetPosition]);
    }
    await mouse.move(from.x, from.y);
    await mouse.down();
    const to = await target.place({ position: targetPosition, force: true });
    await mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
    await mouse.move(to.x, to.y, { steps: 10 });
    await mouse.up();
  }
  async fill(value, options) {
    for (const end = Date.now() + (options?.timeout ?? this.page_.time); ; await wait(60)) {
      const isDone = await this.one((node, value) => {
        if (node.tagName === 'LABEL') node = node.control;
        if (node.disabled || node.readOnly) return false;
        node.focus();
        if (node.isContentEditable || ['textarea', 'text', 'search', 'password', 'email', 'tel', 'url'].includes(node.type)) {
          // As typed: the browser sends `input` now and `change` when the field is left, and keeps to the longest text allowed.
          if (node.isContentEditable) getSelection().selectAllChildren(node); else node.select();
          if (value) document.execCommand('insertText', false, value); else document.execCommand('delete');
          return true;
        }
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value').set.call(node, value);
        for (const name of ['input', 'change']) node.dispatchEvent(new Event(name, { bubbles: true }));
        return true;
      }, String(value), options);
      if (isDone) return;
      if (Date.now() > end) throw new Error(`Timeout exceeded. ${this.selector} cannot be changed.`);
    }
  }
  clear(options) { return this.fill('', options); }
  async press(key) { await this.focus(); await this.page_.keyboard.press(key); }
  async pressSequentially(text) { await this.focus(); await this.page_.keyboard.type(text); }
  async setChecked(wanted, options) { if ((await this.isChecked()) !== wanted) await this.click(options); }
  check(options) { return this.setChecked(true, options); }
  uncheck(options) { return this.setChecked(false, options); }
  selectOption(wanted) {
    return this.one((node, wanted) => {
      if (node.tagName === 'LABEL') node = node.control;
      const fits = (option, one) => (typeof one === 'object' ? (one.value === undefined || option.value === one.value) && (one.label === undefined || option.label === one.label) && (one.index === undefined || option.index === one.index) : option.value === one || option.label === one);
      const chosen = [...node.options].filter((option) => wanted.some((one) => fits(option, one)));
      if (!chosen.length) throw new Error('There is no choice ' + JSON.stringify(wanted));
      if (node.multiple) for (const option of node.options) option.selected = chosen.includes(option); else node.value = chosen[0].value;
      if (!node.multiple && node.selectedOptions[0] !== chosen[0]) chosen[0].selected = true;
      for (const name of ['input', 'change']) node.dispatchEvent(new Event(name, { bubbles: true }));
      return chosen.map((option) => option.value);
    }, [wanted].flat());
  }
  // What stands in a frame of another address, which no script of the page can read
  contentFrame() {
    const inside = async (source) => {
      const frame = Object.values(await ask('POST', this.page_.session + '/execute/sync', { script: 'return window.elementsOf(arguments[0])[0];', args: [this.selector] }))[0];
      await ask('POST', this.page_.session + '/frame', { id: { [elementKey]: frame } });
      try { return await ask('POST', this.page_.session + '/execute/sync', { script: source, args: [] }); }
      finally { await ask('POST', this.page_.session + '/frame', { id: null }); }
    };
    return { locator: (css) => ({ innerHTML: () => inside(`return document.querySelector(${JSON.stringify(css)}).innerHTML;`), innerText: () => inside(`return document.querySelector(${JSON.stringify(css)}).innerText;`), textContent: () => inside(`return document.querySelector(${JSON.stringify(css)}).textContent;`) }) };
  }
  // Made by the page. A file that safaridriver chooses cannot be read by any page: "The I/O read operation failed."
  async setInputFiles(given) { return this.one(putFiles, filesFor(given)); }
}

const keys = { Enter: '\uE007', Tab: '\uE004', Escape: '\uE00C', Backspace: '\uE003', Delete: '\uE017', Insert: '\uE016', ArrowLeft: '\uE012', ArrowUp: '\uE013', ArrowRight: '\uE014', ArrowDown: '\uE015', Home: '\uE011', End: '\uE010', PageUp: '\uE00E', PageDown: '\uE00F', Shift: '\uE008', Control: '\uE009', Alt: '\uE00A', Meta: '\uE03D', Space: ' ', ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['F' + (i + 1), String.fromCharCode(0xe031 + i)])) };
const keyOf = (name) => keys[name] ?? (/^Key[A-Z]$/.test(name) ? name[3].toLowerCase() : /^Digit\d$/.test(name) ? name[5] : name);

class SafariPage {
  constructor(session, context, tab) {
    Object.assign(this, { session: `/session/${session}~${tab.handle}`, context_: context, tab, time: 60000, news: new EventEmitter() });
    this.downloads = new Downloads((told) => this.evaluate(savedFiles, told));
    const act = (actions) => ask('POST', this.session + '/actions', { actions });
    const pointer = (...steps) => act([{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: steps }]);
    const at = (x, y, duration = 0) => ({ type: 'pointerMove', duration, x: Math.round(x), y: Math.round(y) });
    const buttons = { left: 0, middle: 1, right: 2 };
    this.mouse = {
      click: async (x, y, { button = 'left', clickCount = 1, modifiers = [] } = {}) => {
        for (const name of modifiers) await this.keyboard.down(name);
        await pointer(at(x, y), ...Array.from({ length: clickCount }, () => [{ type: 'pointerDown', button: buttons[button] }, { type: 'pointerUp', button: buttons[button] }]).flat());
        for (const name of modifiers) await this.keyboard.up(name);
      },
      dblclick: (x, y) => this.mouse.click(x, y, { clickCount: 2 }),
      // The pointer may stand there already since the check before, and then no page would hear of it.
      move: (x, y, { steps = 1 } = {}) => { const isFirst = !this.isPointed; this.isPointed = true; return pointer(...(isFirst ? [at(x + 1, y)] : []), at(x, y, steps * 16)); },
      down: ({ button = 'left' } = {}) => pointer({ type: 'pointerDown', button: buttons[button] }),
      up: ({ button = 'left' } = {}) => pointer({ type: 'pointerUp', button: buttons[button] }),
    };
    const typed = (...steps) => act([{ type: 'key', id: 'keys', actions: steps }]);
    this.keyboard = {
      down: (name) => typed({ type: 'keyDown', value: keyOf(name) }),
      up: (name) => typed({ type: 'keyUp', value: keyOf(name) }),
      press: async (given) => {
        const combination = appleKey(given, needsPlace(given) ? await this.evaluate(placeOfKeys) : undefined);
        const parts = (combination.endsWith('++') ? [...combination.slice(0, -2).split('+'), '+'] : combination === '+' ? ['+'] : combination.split('+')).map(keyOf);
        return typed(...parts.map((value) => ({ type: 'keyDown', value })), ...parts.toReversed().map((value) => ({ type: 'keyUp', value })));
      },
      type: (text) => typed(...[...text].map((letter) => (letter === '\n' ? keys.Enter : letter)).flatMap((value) => [{ type: 'keyDown', value }, { type: 'keyUp', value }])),
      insertText: (text) => this.run_("async (text) => document.execCommand('insertText', false, text)", [text]),
    };
    // safaridriver measures the time of a script with the clock of the page. A step of more than its 240 seconds would end the script.
    const limit = (script) => ask('POST', this.session + '/timeouts', { script });
    this.clock = ownClock('webkit', (script) => this.addInitScript(script), async (script) => {
      await limit(2e9);
      try { await this.run_(`async () => { ${script} }`); } finally { await limit(240000); }
    });
    this.functions = {};
  }
  // Runs a function in the page and tells the listeners what has gone wrong there meanwhile. The function may wait for the
  // answer of an exposed function. Then the script ends early, and another one goes on with it.
  async run_(source, given = []) {
    const script = (work) => `const done = arguments[arguments.length - 1];
      const pack = ${pack}, unpack = ${unpack}, kept = window.kept ?? {};
      const news = () => [kept.errors?.splice(0) ?? [], kept.calls?.splice(0) ?? []];
      const work = ${work};
      const called = new Promise((tell) => { kept.tell = tell; if (kept.calls?.length) tell(); });
      Promise.race([work, called]).then((end) => { kept.tell = null; kept.work = end ? null : work; done([end ?? null, news()]); });`;
    const run = (work, args = []) => ask('POST', this.session + '/execute/async', { script: script(work), args });
    let [result, news] = await run(`Promise.resolve().then(() => (${source})(...unpack(arguments[0]))).then((value) => [pack(value)], (error) => [null, String(error?.message ?? error)])`, [pack(given)]);
    for (;;) {
      const [errors, calls] = news;
      for (const [kind, text] of errors) {
        if (kind === 'pageerror') this.news.emit('pageerror', new Error(text));
        else if (kind.startsWith('dialog')) this.news.emit('dialog', { type: () => kind.slice(7), message: () => text, accept: nothing, dismiss: nothing });
        else this.news.emit('console', { type: () => kind, text: () => text });
      }
      const answers = [];
      for (const [name, id, values] of calls) answers.push([id, await this.functions[name](...values)]);
      const answer = 'for (const [id, value] of unpack(arguments[0])) kept.answers[id](value);';
      if (result && !answers.length) break;
      const [next, more] = await run(`(() => { const { work } = kept; ${answer} return ${result ? '[]' : "work ?? [null, 'The page was left meanwhile.']"}; })()`, [pack(answers)]);
      result ??= next;
      news = more;
    }
    if (result.length > 1) throw new Error(result[1]);
    return unpack(result[0]);
  }
  context() { return this.context_; }
  url() { return this.tab.address ?? 'about:blank'; }
  isClosed() { return Boolean(this.closed); }
  setDefaultTimeout(time) { this.time = time; }
  async goto(address) {
    const here = this.url(), there = new URL(address, here).href;
    this.tab.address = there;
    if (there.includes('#') && there.split('#')[0] === here.split('#')[0]) return void (await this.run_('async (there) => { location.href = there; }', [there]));
    await ask('POST', this.session + '/url', { url: there });
  }
  evaluate(act, given) { return this.run_(typeof act === 'string' ? `async () => (${act})` : `async (given) => (${act})(given)`, [given]); }
  async waitForFunction(act, given, { timeout = this.time } = {}) {
    for (const end = Date.now() + timeout; ; await wait(60)) {
      // While a page is loaded, there is a document without a body for a moment.
      if (await this.run_(`async (given) => Boolean(document.body && await (${act})(given))`, [given])) return { jsonValue: () => this.evaluate(act, given) };
      if (Date.now() > end) throw new Error(`page.waitForFunction: Timeout ${timeout}ms exceeded.`);
    }
  }
  waitForTimeout(time) { return wait(time); }
  async waitForSelector(selector, options) { await this.locator(selector).first().waitFor(options); }
  locator(selector, conditions) { return new SafariLocator(this, '').locator(selector, conditions); }
  textContent(selector, options) { return this.locator(selector).first().textContent(options); }
  isVisible(selector) { return this.locator(selector).first().isVisible(); }
  $eval(selector, act, given) { return this.locator(selector).first().evaluate(act, given); }
  $$eval(selector, act, given) { return this.locator(selector).evaluateAll(act, given); }
  waitForLoadState() { return this.waitForFunction(() => document.readyState === 'complete'); }
  title() { return this.evaluate(() => document.title); }
  content() { return this.evaluate(() => document.documentElement.outerHTML); }
  viewportSize() { return null; }
  bringToFront() { return nothing(); }
  async reload() { await ask('POST', this.session + '/refresh', {}); }
  async exposeFunction(name, act) {
    this.functions[name] = act;
    const script = `window[${JSON.stringify(name)}] = (...values) => new Promise((done) => window.kept.calls.push([${JSON.stringify(name)}, window.kept.answers.push(done) - 1, values]) && window.kept.tell?.());`;
    await this.addInitScript(script);
    await this.run_(`async () => { ${script} }`);
  }
  on(name, act) { (name === 'download' ? this.downloads : this.news).on(name, act); return this; }
  once(name, act) { (name === 'download' ? this.downloads : this.news).once(name, act); return this; }
  off(name, act) { (name === 'download' ? this.downloads : this.news).off(name, act); return this; }
  waitForEvent(name, { timeout = this.time } = {}) { return name === 'download' ? this.downloads.next(timeout) : new Promise((done) => this.news.once(name, done)); }
  async screenshot({ clip, path, omitBackground } = {}) {
    if (omitBackground) {
      // What is clear differs between a photo on black and one on white.
      const on = async (color) => {
        await this.run_('async (color) => { document.documentElement.style.background = color; }', [color]);
        return this.screenshot({ clip });
      };
      const [black, white] = [await on('#000'), await on('#fff')], folder = mkdtempSync(join(tmpdir(), 'localkit-photo-'));
      await on('');
      try {
        writeFileSync(join(folder, 'black.png'), black);
        writeFileSync(join(folder, 'white.png'), white);
        const [dark, light] = ['black.png', 'white.png'].map((name) => execFileSync('magick', [join(folder, name), '-depth', '8', 'rgb:-'], { maxBuffer: 1 << 28 }));
        const pixels = Buffer.alloc(dark.length / 3 * 4);
        for (let i = 0, k = 0; i < dark.length; i += 3, k += 4) {
          const solid = 255 - Math.max(0, ...[0, 1, 2].map((c) => light[i + c] - dark[i + c]));
          for (let c = 0; c < 3; c++) pixels[k + c] = solid ? Math.min(255, Math.round(dark[i + c] * 255 / solid)) : 0;
          pixels[k + 3] = solid;
        }
        const size = `${black.readUInt32BE(16)}x${black.readUInt32BE(20)}`, picture = execFileSync('magick', ['-size', size, '-depth', '8', 'rgba:-', 'png:-'], { input: pixels, maxBuffer: 1 << 28 });
        if (path) writeFileSync(path, picture);
        return picture;
      } finally { rmSync(folder, { recursive: true, force: true }); }
    }
    // Safari draws the shadow of its bar on the first line of the page and cuts the corners of the window.
    const edge = clip && Math.min(clip.x, clip.y) < 20 ? 20 : 0, move = (padding) => this.run_('async (padding) => { document.documentElement.style.padding = padding; }', [padding]);
    if (edge) await move(edge + 'px');
    await this.run_('async () => { const { requestAnimationFrame } = window.__pwClock?.builtins ?? window; for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame.call(window, done)); }');
    let picture = Buffer.from(await ask('GET', this.session + '/screenshot'), 'base64');
    if (edge) await move('');
    if (clip) picture = execFileSync('magick', ['-', '-crop', `${clip.width}x${clip.height}+${clip.x + edge}+${clip.y + edge}`, '+repage', 'png:-'], { input: picture, maxBuffer: 1 << 26 });
    if (path) writeFileSync(path, picture);
    return picture;
  }
  addInitScript(...script) { return this.context_.addInitScript(...script); }
  addStyleTag({ content }) { return this.run_("async (text) => { document.head.append(Object.assign(document.createElement('style'), { textContent: text })); }", [content]); }
  setContent(html) { return this.goto('about:blank').then(() => this.run_('async (html) => { document.open(); document.write(html); document.close(); }', [html])).then(() => this.waitForLoadState()); }
  // The window has a bar above the page, whose height is only known from the difference.
  async setViewportSize({ width, height }) {
    const [bar, side] = await this.run_('async () => [outerHeight - innerHeight, outerWidth - innerWidth]');
    await ask('POST', this.session + '/window/rect', { x: 0, y: 0, width: width + side, height: height + bar });
    await this.waitForFunction(([width, height]) => innerWidth === width && innerHeight === height, [width, height], { timeout: 5000 });
  }
  // The last window stays for the next session.
  async close() {
    if (this.closed || windows.open.length < 2) return;
    this.closed = true;
    await closeWindow(this.session.split('~')[0], this.tab);
    this.context_.pages_ = this.context_.pages_.filter((page) => page !== this);
    this.news.emit('close', this);
  }
}

for (const name of ['getByRole', 'getByText', 'getByLabel', 'getByPlaceholder', 'getByTitle']) SafariPage.prototype[name] = function (...given) { return new SafariLocator(this, '')[name](...given); };
for (const name of ['click', 'dblclick', 'hover', 'fill', 'press', 'type', 'check', 'uncheck', 'setChecked', 'selectOption', 'setInputFiles', 'focus', 'inputValue', 'innerText', 'innerHTML', 'getAttribute', 'isChecked', 'dispatchEvent'])
  SafariPage.prototype[name] = function (selector, ...given) { return this.locator(selector).first()[name === 'type' ? 'pressSequentially' : name](...given); };

// ---- What launchBrowser() returns

export async function launchDevice(engine) {
  if (engine === 'safari') return launchSafari();
  const tab = { holder: null }, sessions = new Set();
  const connect = engine === 'iphone' ? connectPhone : connectAndroid;
  return {
    isConnected: () => true, on() {}, once() {}, off() {}, version: () => engine,
    contexts: () => [...sessions].map((session) => session.context),
    async newContext() {
      const session = new PhoneSession(engine === 'iphone' ? tab : { holder: null }, connect);
      sessions.add(session);
      return session.context;
    },
    async close() {
      for (const session of sessions) await session.close().catch(() => {});
      await android?.close();
      android = null;
    },
  };
}
// Safari clears these away while nobody uses them, and makes new ones without what a check has put in place of their functions.
const holdParts = () => { window.heldParts = ['mediaDevices', 'clipboard', 'storage', 'serviceWorker', 'wakeLock'].map((name) => navigator[name]); };
async function launchSafari() {
  const start = () => ask('POST', '/session', { capabilities: { alwaysMatch: JSON.parse(process.env.ENGINE_OPTIONS || '{"browserName":"safari","webkit:alwaysAllowAutoplay":true}') } });
  // There can be one session only, and a page that does not answer any more keeps it for good.
  const { sessionId } = await start().catch(async (error) => {
    if (!/already paired/.test(error.message)) throw error;
    for (const name of ['safaridriver', 'Safari']) try { execFileSync('pkill', ['-9', '-x', name]); } catch { /* It has ended. */ }
    spawn('safaridriver', ['-p', new URL(driver()).port], { detached: true, stdio: 'ignore' }).unref();
    await wait(4000);
    return start();
  });
  await ask('POST', `/session/${sessionId}/timeouts`, { script: 240000, pageLoad: 60000 });
  const wide = (own = '') => ask('POST', `/session/${sessionId}${own}/window/rect`, { x: 0, y: 0, width: 1300, height: 950 });
  await wide();
  let isOther = false; // whether a check has changed the size of the window
  const session = '/session/' + sessionId, selectors = selectorScript();
  windows.current = await ask('GET', session + '/window');
  windows.open = [{ handle: windows.current }];
  const closeOthers = async () => { while (windows.open.length > 1) await closeWindow(session, windows.open.at(-1)); };
  return {
    isConnected: () => true, on() {}, once() {}, off() {}, version: () => 'safari', contexts: () => [],
    async newContext({ viewport, hasTouch } = {}) {
      if (hasTouch) throw new Error(noPhone);
      const context = {
        scripts: [[holdParts], [keepSaved], [keepErrors], [nameKeys], [answerQuestions], [selectors]],
        pages_: [], pages: () => [...context.pages_],
        // The first page of a session has the window that is open. Another one gets a window of its own.
        newPage: async () => {
          if (context.pages_.length) {
            const { handle } = await ask('POST', `${session}~${context.pages_[0].tab.handle}/window/new`, { type: 'window' });
            windows.open.push({ handle });
          } else await closeOthers();
          const page = new SafariPage(sessionId, context, windows.open.at(-1));
          context.pages_.push(page);
          if (isOther) await wide('~' + page.tab.handle);
          isOther = Boolean(viewport) && (viewport.width !== 1280 || viewport.height !== 800);
          // A window cannot be larger than the screen.
          if (isOther) await page.setViewportSize(viewport).catch(nothing);
          return page;
        },
        // Scripts of a page run in the order in which they came.
        addInitScript: async (script, given) => { context.scripts.push([script, given]); },
        setDefaultTimeout: (time) => { for (const page of context.pages_) page.setDefaultTimeout(time); },
        newCDPSession: async () => { throw new Error('CDP session is only available in Chromium'); },
        route: nothing, grantPermissions: nothing, on() {}, once() {}, off() {}, browser: () => null,
        close: closeOthers,
      };
      return context;
    },
    close: () => ask('DELETE', '/session/' + sessionId),
  };
}

// The scripts of a session as one text, for a browser that cannot run them before those of the page. alteredServer() adds it.
export const scriptText = (scripts) => scripts.map(([script, given]) => (typeof script === 'function' ? `(${script})(${JSON.stringify(given)});` : script)).join('\n');
// Lets the phone reach a port of this computer under 127.0.0.1.
export function openPort(engine, port) {
  if (engine !== 'android') return;
  const open = () => execFileSync('adb', ['reverse', `tcp:${port}`, `tcp:${port}`], { stdio: 'ignore', timeout: 20000 });
  try { open(); } catch {
    // The emulator ends now and then. This starts it again.
    console.log('The Android phone does not answer any more and is started again.');
    execFileSync('bash', [new URL('../android.sh', import.meta.url).pathname], { stdio: 'ignore', timeout: 600000 });
    open();
  }
}
