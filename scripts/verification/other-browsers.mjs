// The checks run in Chromium. Some cannot work in Firefox or WebKit although LocalKit is right there, because the browser
// or Playwright lacks what the check itself uses. This list says why, and verify-checks.mjs leaves them out there.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allControls, appleKey, devices, launchDevice, needsPlace, noPhone, placeOfKeys } from './devices.mjs';

// 'firefox' or 'webkit' when the checks run there, or one of the devices in devices.mjs
export const engine = process.env.ENGINE;
export const onDevice = devices.includes(engine);
// WebKit under Playwright on a Mac has one private file storage for all profiles. There, as on a device, every session gets
// an address of its own.
export const inWebKit = engine === 'webkit';
export const onMac = inWebKit && process.platform === 'darwin';
export const ownAddress = onDevice || onMac;
/** The canvas on an iPhone or a Mac turns the colors of a picture into others and back, so a value can be one step higher or lower. */
export const roundedColors = engine === 'iphone' || onMac ? 1 : 0;
// Safari compiles no script on a page that comes over plain HTTP from another computer. Everything takes nine times as long
// there, and a call takes twice the room on the stack.
export const compilesNothing = async (page) => (onMac || engine === 'safari') && !(await page.evaluate(() => isSecureContext));
/** Firefox and WebKit give the pointer whole pixels, and cut off what a check adds to them. */
export const wholePixels = ['firefox', 'webkit', 'safari'].includes(engine);
// WebKit on Linux has no MediaRecorder.
export const hasRecorder = !inWebKit || onMac;
/** Safari plays no MKV files. WebKit on Linux does. */
export const noMkv = onMac || engine === 'safari' || engine === 'iphone';

const noRecorder = 'WebKit on Linux has no MediaRecorder, and on a Mac Playwright gives it neither a camera nor a microphone.';
const noCamera = 'WebKit under Playwright has neither a camera nor a microphone on a Mac. On Linux it has made-up ones.';
const crashes = 'The check ends a tab or a browser on purpose, and that works only in Chromium.';
const noTimes = 'The browser does not tell when a picture begins, and the check hides the lists of the file that say so.';
const noWorkers = 'Playwright shows the service worker of a page only in Chromium.';

const noOutput = 'Firefox starts no sound on a computer without a sound output.';
const noScreen = 'The check starts a screen that nobody sees with Xvfb, and macOS has none.';
const closedList = 'On a Mac an arrow key opens a closed list and chooses nothing, and the check changes it that way.';

const noWideFilms = 'Safari puts the numbers of films with other primaries on a canvas as they are, but not on the screen.';
const noDisk = 'No page can read a file that safaridriver has chosen, so the checks make the files in the page, and those cannot change on the disk.';

// Browser, check file, how the names of the checks begin, reason. 'mac' is WebKit on a Mac, 'silent' Firefox on a Linux
// computer without a sound output.
export const cannotWork = [
  ...['firefox', 'webkit', 'mac', 'safari', 'android', 'iphone'].map((browser) => [browser, 'limits-android', 'what is on a canvas stays', 'Only Chromium on a computer can be told to end its process for graphics.']),
  ['android', 'pdf-studio', 'LK-391 choosing a page keeps the rail where it is', 'The check scrolls the pages down as in a wide window. On a phone they are one row.'],
  ['android', 'pdf-studio', 'the tools and side panels of the Studios stay in view', 'The check needs a wide window. On a phone the panels lie below the page.'],
  ['android', 'pdf-studio', 'on a phone the finished file is offered under the message', 'The check needs a window of 390 × 844. A phone has a size of its own.'],
  ['android', 'pdf-studio', 'the page, its ink and the thumbnails have as many pixels', 'The check needs a screen with a pixel ratio of 3. This phone has 2.625, and the page has 2.625 times its size.'],
  ['android', 'pdf-studio', 'a line, a thin highlight or a small text on top of a larger mark can be grabbed from beside it with a mouse', 'The check presses 14 pixels beside the middle of a text, which is outside of it in the small page of a phone.'],
  ['android', 'pdf-studio', 'a press on the page while a page number is being typed', 'The mouse of the test makes Chrome take away its bar for text fields, and the page moves under the press. A finger does not.'],
  ['android', 'social-studio', 'LK-406', 'The check changes the size of the window. A phone has a size of its own.'],
  ['android', 'shared-controls', 'LK-096 in the fields of Document Studio', 'The check changes a date with the arrow keys. The date field of Android opens a calendar and takes no arrow keys.'],
  ['android', 'limits-android', 'the second tap of a double tap', 'A tap over the connection to the phone takes up to 0.6 seconds, and Android counts a double tap only up to 0.3.'],
  ...['safari', 'iphone'].map((browser) => [browser, 'browsers-films', 'pictures, joined films and letters', noWideFilms]),
  ['android', 'limits-android', 'with a mouse', 'A phone has a touch screen.'],
  ['iphone', 'limits-android', 'with a mouse', 'A phone has a touch screen.'],
  ['firefox', 'av-studios', 'rest-40 021 One press is one picture where pictures stand for seconds, also', noTimes],
  ['firefox', 'check-runner', 'verify:checks ', crashes],
  ['firefox', 'check-runner', 'verify repeats', crashes],
  ['firefox', 'leftovers-1', 'a tap on the notification of a finished tool', noWorkers],
  ['firefox', 'leftovers-test-programs', 'when a tab crashes', crashes],
  ['firefox', 'recorders-trackers', 'LK-487 a recorder that makes MP4', 'Firefox cannot record MP4.'],
  ['webkit', 'audio-studio', 'LK-350 pressing Record twice', noRecorder],
  ['webkit', 'audio-studio', 'LK-350 a microphone that is allowed after leaving', noRecorder],
  ['webkit', 'av-studios', 'rest-34 024 A recording', noRecorder],
  ['webkit', 'av-studios', 'rest-34 032 No two recordings', noRecorder],
  ['webkit', 'av-studios', 'rest-34 024 The line says at once', noRecorder],
  ['webkit', 'av-studios', 'rest-34 032 Names of files do not count', noRecorder],
  ['webkit', 'av-studios', 'rest-34 032 Recordings go on from those', noRecorder],
  ['webkit', 'widgets', 'Audio Studio goes on saying', noRecorder],
  ['webkit', 'av-studios', 'rest-40 021 One press is one picture where pictures stand for seconds, also', noTimes],
  ['webkit', 'av-studios', 'A clip that this browser cannot show has the shape', 'WebKit on Linux plays the MPEG-4 film of the check, and gives turned films with wide pixels a wrong shape itself.'],
  ['webkit', 'av-studios', 'The aspect of a crop', 'Typing letters does not choose an entry of a closed list in WebKit on Linux.'],
  ['webkit', 'check-runner', 'verify:checks ', crashes],
  ['webkit', 'check-runner', 'verify repeats', crashes],
  ['webkit', 'color-vision-webcam', 'a recording that is still running', noRecorder],
  ['webkit', 'leftovers-audio', 'a recording that the browser cannot decode', noRecorder],
  ['webkit', 'leftovers-1', 'a tap on the notification of a finished tool', noWorkers],
  ['webkit', 'limits-iphone', 'an iPhone never asks before a page closes, so the page says', noRecorder],
  ['webkit', 'recorders-trackers', 'LK-136', noRecorder],
  ['webkit', 'recorders-trackers', 'LK-487 a recorder that makes MP4', noRecorder],
  ['webkit', 'screens', 'files with pictures are the same on a screen with another', 'A screen of WebKit on Linux has a size and a place, but no color profile.'],
  ['webkit', 'widgets-use', 'a recording has a length', noRecorder],
  ['webkit', 'widgets-use', 'a recorder says that it records', noRecorder],
  ['webkit', 'leftovers-test-programs', 'when a tab crashes', crashes],
  ['webkit', 'leftovers-widgets', 'while a recording runs', noRecorder],
  ['mac', 'leftovers-start', 'a camera or screen picture that the browser cannot save', noCamera],
  ['mac', 'leftovers-widgets', 'a camera that has gone is no longer called on', noCamera],
  ['mac', 'navigation', 'LK-330 the camera goes off', noCamera],
  ['mac', 'recorders-trackers', 'LK-491', noCamera],
  ['mac', 'recorders-trackers', 'LK-259 the camera reads a bar code', noCamera],
  ['mac', 'shared-controls', 'LK-296 the camera window', noCamera],
  ['mac', 'widgets-use', 'a picture that the browser cannot save', noCamera],
  ['mac', 'widgets-use', 'photos have different names', noCamera],
  ['mac', 'business-documents', 'LK-384 LK-791 Undo takes back one step', 'All keys that Playwright sends are one undo step of macOS. With those of a keyboard, Safari goes back step by step.'],
  ['silent', 'browsers-films', 'a clip without a preview', noOutput],
  ['silent', 'audio-studio', 'LK-058 ', noOutput],
  ['silent', 'audio-studio', 'LK-354 pressing Play twice', noOutput],
  ['silent', 'audio-studio', 'LK-777 ', noOutput],
  ['silent', 'shared-controls', 'LK-830 ', noOutput],
  ['silent', 'offline', 'LK-698 ', noOutput],
  ['silent', 'recorders-trackers', 'LK-486 ', noOutput],
  ['mac', 'recipes', 'LK-053 a changed setting', closedList],
  ['mac', 'running-tools', 'LK-006 choosing tools under Send output', closedList],
  ['mac', 'screens', 'the text on a real screen', noScreen],
  ['mac', 'screens', 'a recording shows the real screen', noScreen],
  ['mac', 'social-studio', 'LK-401 every change of a control', closedList],
  ['mac', 'test-programs', 'when the tab of the tools with a form ends', crashes],
  ['mac', 'verifier', 'LK-273 a game that counts double fails, and the calendars', 'The time zone of the browser is always the one of the system there, whatever the variable TZ says.'],
  ['mac', 'verifier', 'LK-700 a server at another address', 'macOS has the address 127.0.0.2 only when an administrator adds it.'],
  ['mac', 'widgets', 'a double click on Take photo', noCamera],
  ['mac', 'widgets', 'a first chapter that starts later', 'The chapters of the check need an MKV file, and Safari plays none.'],
  ['mac', 'widgets', 'the focus goes from Start to Stop', noCamera],
  ['safari', 'browsers-files', 'A file that has changed on disk', noDisk],
  ['safari', 'browsers-files', 'A large file that is written while it is read', noDisk],
  ['safari', 'browsers-files', 'The check of a file of 3 GB', noDisk],
  ['safari', 'browsers-files', 'A result that holds a chosen file', noDisk],
];
// Starts this browser for launchBrowser(). Every context has a profile on disk, because a private window keeps no files. On a
// Playwright server the contexts are private windows.
// `prefs` are more settings of Firefox.
export async function launchOther(prefs) {
  if (onDevice) return launchDevice(engine);
  const type = { firefox: 1, webkit: 1 }[engine] && (await import('playwright'))[engine];
  if (!type) throw new Error(`ENGINE must be firefox, webkit, ${devices.join(', ')}, not "${engine}".`);
  // Chromium gets the same by its options: a made-up camera and microphone, and lan.test as a name of this computer. For
  // WebKit, that name has to be in the hosts file.
  // The settings that Playwright gives Firefox show every picture without its color profile. These are Firefox's own.
  // The clock of its sound starts only with a sound output. In a container or on GitHub, PULSE_SERVER names a PulseAudio with a silent one.
  const settings = engine === 'firefox' ? { firefoxUserPrefs: { 'gfx.color_management.mode': 2, 'gfx.color_management.rendering_intent': 0, 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true, 'network.dns.localDomains': 'lan.test', ...prefs } } : {};
  if (process.env.ENGINE_SERVER) return type.connect(process.env.ENGINE_SERVER, { headers: { 'x-playwright-launch-options': JSON.stringify(settings) }, timeout: 90000 });
  let hasEnded = false;
  const contexts = new Set(), browser = {
    isConnected: () => !hasEnded, on() {}, once() {}, off() {}, version: () => engine, browserType: () => type,
    contexts: () => [...contexts],
    async newContext(options = {}) {
      // Firefox writes a few files again after it was closed, and WebKit leaves files of 5 MB and more in the folder for temporary files.
      const profile = mkdtempSync(join(tmpdir(), 'localkit-profile-')), remove = () => rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
      process.once('exit', remove);
      const context = await type.launchPersistentContext(profile, { ...options, ...settings, ...(process.platform === 'linux' && { env: { ...process.env, TMPDIR: profile } }) });
      contexts.add(context);
      context.browser = () => browser;
      // Each one has a process of its own. When nobody has closed it, that process has ended by itself.
      const { close } = context;
      let isAsked = false;
      context.close = (...given) => { isAsked = true; return close.apply(context, given); };
      context.on('close', () => { contexts.delete(context); remove(); hasEnded ||= !isAsked; });
      return context;
    },
    async newPage(options) { return (await this.newContext(options)).newPage(); },
    async close() { await Promise.all([...contexts].map((context) => context.close().catch(() => {}))); },
  };
  return browser;
}
// Firefox under Playwright loses a press of the mouse now and then while the computer is busy. The page gets no event of it at all,
// and Playwright does not say so. A person would press once more, and so do the checks. The report of the run names each one.
const PRESSES = ['pointerdown', 'mousedown', 'touchstart', 'click'], LATE = 300; // milliseconds in which an event can still come
const patched = new WeakSet(), pageOf = new WeakMap(), lastPlace = new WeakMap();
// In the page: listens in the window of a part, or at a place unless a frame with a window of its own is there.
const listenFor = (node, types) => {
  const state = { heard: false };
  for (const type of types) node.ownerDocument.defaultView.addEventListener(type, () => { state.heard = true; }, { capture: true, once: true });
  return state;
};
const listenAt = ([types, place]) => {
  const state = { heard: ['iframe', 'embed', 'object'].includes(place && document.elementFromPoint(place.x, place.y)?.localName) };
  for (const type of types) addEventListener(type, () => { state.heard = true; }, { capture: true, once: true });
  return state;
};
async function orAgain(press, listening, what) {
  const own = await listening.catch(() => null);
  const result = await press();
  // Without an answer the page has gone on, so it has heard of the press.
  const isLost = async () => Boolean(own) && !(await own.evaluate((state) => state.heard).catch(() => true));
  if (!(await isLost())) return result;
  await new Promise((resolve) => setTimeout(resolve, LATE));
  if (!(await isLost())) return result;
  console.log(`Firefox has lost a press, so it was made again: ${what}`);
  return press();
}
/** Makes every press again that the page has not heard of. Call it for each page. */
export function pressAgain(page) {
  pageOf.set(page.mouse, page);
  const frame = Object.getPrototypeOf(page.mainFrame()), mouse = Object.getPrototypeOf(page.mouse);
  if (patched.has(frame)) return;
  patched.add(frame);
  for (const name of ['click', 'dblclick', 'tap']) {
    const act = frame[name];
    frame[name] = function (selector, options = {}) {
      const press = () => act.call(this, selector, options);
      return options.trial ? press() : orAgain(press, this.locator(selector).first().evaluateHandle(listenFor, PRESSES, { timeout: options.timeout }), selector);
    };
  }
  // Playwright looks at a check box after its press, and says when nothing has changed.
  for (const name of ['check', 'uncheck']) {
    const act = frame[name];
    frame[name] = async function (selector, options) {
      try { return await act.call(this, selector, options); } catch (error) {
        if (!/did not change its state/.test(error.message)) throw error;
        console.log(`Firefox has lost a press, so it was made again: ${selector}`);
        return act.call(this, selector, options);
      }
    };
  }
  const { move, down, click } = mouse, at = (own, press) => {
    const page = pageOf.get(own), place = lastPlace.get(own);
    return page ? orAgain(press, page.evaluateHandle(listenAt, [PRESSES, place]), `at ${place?.x}, ${place?.y}`) : press();
  };
  mouse.move = function (x, y, options) { lastPlace.set(this, { x, y }); return move.call(this, x, y, options); };
  mouse.down = function (options) { return at(this, () => down.call(this, options)); };
  mouse.click = function (x, y, options) { lastPlace.set(this, { x, y }); return at(this, () => click.call(this, x, y, options)); };
}
// The options of a context without what this browser refuses. WebKit gets its service workers from prepareOther(), because the
// script with which Playwright blocks them ends with an error in frames that have none.
export function forOther({ isMobile, permissions = inWebKit && !onMac ? ['camera', 'microphone'] : undefined, ...context }) {
  const allowed = engine === 'webkit' ? ['camera', 'microphone', 'clipboard-read'] : [];
  return {
    ...context,
    ...(engine === 'webkit' && { serviceWorkers: 'allow', ...(isMobile !== undefined && { isMobile }) }),
    ...(permissions && { permissions: permissions.filter((name) => allowed.includes(name)) }),
  };
}
// With the usual settings, Tab goes only to text fields and lists there, and with Option to every control, as elsewhere. A check that wants the
// plain key opens its session with `plainTab: true`.
let plainTab = false;
function pressMacKeys(page) {
  for (const kind of [page.keyboard, page.locator('body'), page].map(Object.getPrototypeOf)) {
    if (kind.hasMacKeys) continue;
    kind.hasMacKeys = true;
    const { press } = kind;
    // The keys are the first value of keyboard.press() and locator.press(), and the second one of page.press().
    const at = kind === Object.getPrototypeOf(page) ? 1 : 0;
    kind.press = async function (...given) {
      const name = given[at];
      if (Object.hasOwn(allControls, name) && plainTab) return press.apply(this, given);
      if (needsPlace(name)) {
        // What has the focus decides. A keyboard knows its page only under this name.
        const target = at ? this.locator(given[0]).first() : this.focus ? this : null, own = at ? this : (this._page ?? this.page());
        await target?.focus();
        given[at] = appleKey(name, await own.evaluate(placeOfKeys));
      } else if (name.startsWith('Control+')) given[at] = appleKey(name);
      return press.apply(this, given);
    };
  }
}
// On a Mac, WebKit loads a page over plain HTTP once more when its address changes from outside, also when only the part after
// the # is another one. A link in the page does not do that, and people go from tool to tool by links.
function goByLinks(page) {
  const { goto } = page;
  page.goto = async (address, options) => {
    const here = page.url(), there = new URL(address, here).href;
    if (there === here || !there.includes('#') || there.split('#')[0] !== here.split('#')[0]) return goto.call(page, address, options);
    await page.evaluate((there) => { location.href = there; }, there);
    return null;
  };
}
function withoutWorkers() {
  try { if (navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {}); } catch { /* a frame without them */ }
}
// Gives the pages of a context what the checks use and this browser lacks.
export async function prepareOther(context, { serviceWorkers, plainTab: plain = false } = {}) {
  plainTab = plain;
  if (onMac) context.on('page', (page) => { pressMacKeys(page); goByLinks(page); });
  if (onDevice) return serviceWorkers === 'allow' ? undefined : context.addInitScript(withoutWorkers);
  if (engine === 'webkit') {
    if (serviceWorkers !== 'allow') await context.addInitScript(withoutWorkers);
    await context.addInitScript(() => {
      window.requestIdleCallback ??= (done) => setTimeout(done, 50);
      // WebKit makes this object anew when nothing holds it, without what a check has set on it.
      Object.defineProperty(window, 'heldForChecks', { value: navigator.mediaDevices });
    });
  } else {
    // Firefox leaves out the content that a script gives to a paste event.
    await context.addInitScript(() => {
      const Made = window.ClipboardEvent;
      if (Made) window.ClipboardEvent = class extends Made {
        constructor(type, options) { super(type, options); if (options?.clipboardData) Object.defineProperty(this, 'clipboardData', { value: options.clipboardData }); }
      };
      // Without a window it also keeps only the text that a page copies, and drops what the page adds in a format of its own.
      // With one it keeps both, so here the page itself remembers the rest for as long as the text is the same.
      const { getData, setData } = DataTransfer.prototype;
      let own = {};
      DataTransfer.prototype.setData = function (type, value) {
        if (type === 'text/plain') own = { text: value }; else if (!/^(?:text|url$)/i.test(type)) own[type] = value;
        return setData.call(this, type, value);
      };
      DataTransfer.prototype.getData = function (type) {
        return getData.call(this, type) || (Object.hasOwn(own, type) && getData.call(this, 'text/plain') === own.text ? own[type] : '');
      };
    });
  }
  // A download from a Playwright server has no path here. A copy has one.
  if (process.env.ENGINE_SERVER) context.on('page', (page) => page.on('download', (download) => {
    const kind = Object.getPrototypeOf(download);
    if (kind.hasCopies) return;
    kind.hasCopies = true;
    kind.path = async function () { const copy = join(mkdtempSync(join(tmpdir(), 'localkit-saved-')), 'file'); await this.saveAs(copy); return copy; };
  }));
}
// For pages: Firefox sends no `change` for a number field that comes back to the value of its last one. It compares with the value of that event,
// not with what the page has written since then.
export function silentNumbers() {
  const last = new WeakMap();
  window.addEventListener('change', (event) => {
    if (!event.isTrusted || event.target.type !== 'number') return;
    if (last.get(event.target) === event.target.value) event.stopImmediatePropagation(); else last.set(event.target, event.target.value);
  }, true);
}
// 'mac' is for what WebKit cannot do only there.
export const whyNot = (browser, { area, name }) => cannotWork.find(([where, file, begin]) => where === browser && file === area && name.startsWith(begin))?.[3];
const isSilent = engine === 'firefox' && process.platform === 'linux' && !process.env.PULSE_SERVER && !existsSync('/dev/snd') && !existsSync(`/run/user/${process.getuid()}/pulse/native`);
export const leftOut = (check) => whyNot(engine, check) ?? (onMac ? whyNot('mac', check) : isSilent ? whyNot('silent', check) : undefined);
// What Playwright says about newCDPSession() and page.pdf() in other browsers, and devices.mjs about a phone in Safari of a Mac.
export const needsChromium = (message) => /CDP session is only available in Chromium|PDF generation is only supported/.test(message) || message.includes(noPhone);
