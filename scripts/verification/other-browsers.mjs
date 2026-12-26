// The checks run in Chromium. Some cannot work in Firefox or WebKit although LocalKit is right there, because the browser
// or Playwright lacks what the check itself uses. This list says why, and verify-checks.mjs leaves them out there.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allControls, appleKey, devices, launchDevice, needsPlace, placeOfKeys } from './devices.mjs';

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
/** Safari plays no MKV files. WebKit on Linux does. */
export const noMkv = onMac || engine === 'safari' || engine === 'iphone';

const noCustomTools = 'Under Playwright\'s bypassCSP, WebKit does not run tools that the user added. With LOCALKIT_ALLOW_CUSTOM_TOOLS=1 they run.';
const noCamera = 'WebKit under Playwright has neither a camera nor a microphone, not even a made-up one.';
const wholePixels = 'Firefox and WebKit give the pointer whole pixels here, which is less exact than the check expects at this zoom.';
const noPlaces = 'document.caretPositionFromPoint() of WebKit names wrong characters in a text box.';
const crashes = 'The check ends a tab or a browser on purpose, and that works only in Chromium.';
const noTimes = 'The browser does not tell when a picture begins, and the check hides the lists of the file that say so.';
const noWorkers = 'Playwright shows the service worker of a page only in Chromium.';
const ownSizes = 'The browser states the size of the stored answer, or its private window keeps none. Counted at the server, nothing is sent again.';
const noProfiles = 'The browser of Playwright shows some pictures without their color profile, and the check compares with them.';
const ownWords = 'The message is in the words of the browser.';
const noVoices = 'The stand-in for the voices of the system has no effect in WebKit.';
const stillWheel = 'The mouse wheel does not change a number field in Firefox and WebKit, and Ctrl+Z after it is what the check is about.';

const neverFull = 'The private file storage of WebKit on a Mac never says that it is full.';
const closedList = 'On a Mac an arrow key opens a closed list and chooses nothing, and the check changes it that way.';

// Browser, check file, how the names of the checks begin, reason. 'mac' is WebKit on a Mac.
export const cannotWork = [
  ['firefox', 'limits-fields', 'Ctrl+Z takes back what the mouse wheel', stillWheel],
  ['webkit', 'limits-fields', 'Ctrl+Z takes back what the mouse wheel', stillWheel],
  ['firefox', 'av-studios', 'rest-40 021 One press is one picture where pictures stand for seconds, also', noTimes],
  ['firefox', 'check-runner', 'verify:checks ', crashes],
  ['firefox', 'check-runner', 'verify repeats', crashes],
  ['firefox', 'leftovers-1', 'a tap on the notification of a finished tool', noWorkers],
  ['firefox', 'leftovers-app', 'a number of a step outside of its limits', ownWords],
  ['firefox', 'leftovers-test-programs', 'when a tab crashes', crashes],
  ['firefox', 'leftovers-widgets', 'a camera that has gone is no longer called on', 'Firefox gives the listeners of a camera only events of its own, none made by a script.'],
  ['firefox', 'offline', 'LK-698 a file of the app opened in a tab', 'Firefox downloads this file instead of showing it.'],
  ['firefox', 'pdf-studio', 'LK-388 stamps with a colour profile', noProfiles],
  ['firefox', 'recorders-trackers', 'LK-486 tones come in time', 'The sound output starts up to 1.5 seconds late, so the first tone cannot be compared with the others.'],
  ['firefox', 'recorders-trackers', 'LK-487 a recorder that makes MP4', 'Firefox cannot record MP4.'],
  ['firefox', 'server', 'LK-282 a file is not downloaded again', ownSizes],
  ['firefox', 'vector-studio-drawing', 'LK-430 what is drawn lies under the pointer', wholePixels],
  ['firefox', 'text-tools', 'LK-677 JSON strings are valid', 'Firefox takes control characters out of a text that a script types into a field.'],
  ['webkit', 'audio-studio', 'LK-350 pressing Record twice', noCamera],
  ['webkit', 'audio-studio', 'LK-350 a microphone that is allowed after leaving', noCamera],
  ['webkit', 'av-studios', 'rest-34 024 A recording', noCamera],
  ['webkit', 'av-studios', 'rest-34 032 No two recordings', noCamera],
  ['webkit', 'av-studios', 'rest-40 021 One press is one picture where pictures stand for seconds, also', noTimes],
  ['webkit', 'av-studios', 'The aspect of a crop', 'Typing letters does not choose an entry of a closed list in WebKit on Linux.'],
  ['webkit', 'check-runner', 'verify:checks ', crashes],
  ['webkit', 'check-runner', 'verify repeats', crashes],
  ['webkit', 'color-vision-webcam', 'a recording that is still running', noCamera],
  ['webkit', 'files-intake', 'LK-310 a list of accepted types', noCustomTools],
  ['webkit', 'files-intake', 'LK-754 a definition with the id', noCustomTools],
  ['webkit', 'image-formats-design', 'LK-202', 'The font that WebKit takes for half blocks in the container of Playwright draws them twice as wide.'],
  ['webkit', 'leftovers-audio', 'a recording that the browser cannot decode', noCamera],
  ['webkit', 'leftovers-1', 'a tap on the notification of a finished tool', noWorkers],
  ['webkit', 'leftovers-security', 'a custom tool runs whatever its fields are called', noCustomTools],
  ['webkit', 'leftovers-security', 'hidden fields of a custom tool stay hidden', noCustomTools],
  ['webkit', 'leftovers-security', 'values that version 1.1.0 stored for fields with any id', noCustomTools],
  ['webkit', 'leftovers-start', 'a camera or screen picture that the browser cannot save', noCamera],
  ['webkit', 'leftovers-widgets', 'a camera that has gone is no longer called on', noCamera],
  ['webkit', 'navigation', 'LK-330 the camera goes off', noCamera],
  ['webkit', 'pdf-studio', 'LK-388 stamps with a colour profile', noProfiles],
  ['webkit', 'recorders-trackers', 'LK-136', noCamera],
  ['webkit', 'recorders-trackers', 'LK-487 a recorder that makes MP4', noCamera],
  ['webkit', 'recorders-trackers', 'LK-491', noCamera],
  ['webkit', 'recorders-trackers', 'LK-259 the camera reads a bar code', noCamera],
  ['webkit', 'shared-controls', 'LK-296 the camera window', noCamera],
  ['webkit', 'widgets-use', 'a picture that the browser cannot save', noCamera],
  ['webkit', 'widgets-use', 'a recording has a length', noCamera],
  ['webkit', 'widgets-use', 'photos have different names', noCamera],
  ['webkit', 'leftovers-network', 'the time limit starts when', 'WebKit gives up such an expression by itself, long before the time limit.'],
  ['webkit', 'leftovers-test-programs', 'when a tab crashes', crashes],
  ['webkit', 'leftovers-widgets', 'while a recording runs', noCamera],
  ['webkit', 'recipes', 'a chart that a recipe shows without a file', noCustomTools],
  ['webkit', 'running-tools', 'LK-321 in a custom tool only a number', noCustomTools],
  ['webkit', 'running-tools', 'LK-324 a failed run, Stop and Reset', noCustomTools],
  ['webkit', 'running-tools', 'LK-324 a result for earlier input says so', noCustomTools],
  ['webkit', 'security', 'a tree has the same entries as its copied text', noCustomTools],
  ['webkit', 'running-tools', 'notes and unreadable input are shown', noCustomTools],
  ['webkit', 'server', 'LK-282 a file is not downloaded again', ownSizes],
  ['webkit', 'text-studio', 'LK-409 every line has its number beside it', noPlaces],
  ['webkit', 'text-studio', 'LK-813 files keep names', 'WebKit writes _ for the blanks in the name of a download.'],
  ['webkit', 'text-studios', 'a picture whose reader could not be loaded once', 'WebKit takes the file from its cache, where Playwright cannot hold it back.'],
  ['webkit', 'text-studios', 'Enter in the Find field goes from match to match', noPlaces],
  ['webkit', 'timers-planners', 'LK-262 a phone that lies flat', 'A script cannot make a DeviceOrientationEvent in WebKit.'],
  ['webkit', 'timers-planners', 'LK-959 the voice of the browser\'s language', noVoices],
  ['webkit', 'timers-planners', 'LK-960 Stop and a second Speak', noVoices],
  ['webkit', 'vector-studio-drawing', 'LK-097 the Pen makes corners', wholePixels],
  ['webkit', 'vector-studio-drawing', 'LK-430 what is drawn lies under the pointer', wholePixels],
  ['mac', 'av-studios', 'Exports for which the browser has no room', neverFull],
  ['mac', 'av-studios', 'rest-34 024 The line says at once', noCamera],
  ['mac', 'av-studios', 'rest-34 032 Names of files do not count', noCamera],
  ['mac', 'av-studios', 'rest-34 032 Recordings go on from those', noCamera],
  ['mac', 'business-documents', 'LK-384 LK-791 Undo takes back one step', 'All keys that Playwright sends are one undo step of macOS. With those of a keyboard, Safari goes back step by step.'],
  ['mac', 'leftovers-data-vector-sound', 'Properties and Elements show a polygon', wholePixels],
  ['mac', 'recipes', 'LK-053 a changed setting', closedList],
  ['mac', 'running-tools', 'LK-006 choosing tools under Send output', closedList],
  ['mac', 'social-studio', 'LK-401 every change of a control', closedList],
  ['mac', 'test-programs', 'when the tab of the tools with a form ends', crashes],
  ['mac', 'vector-studio-files', 'LK-817 a shape that is undone', wholePixels],
  ['mac', 'verifier', 'LK-273 a game that counts double fails, and the calendars', 'The time zone of the browser is always the one of the system there, whatever the variable TZ says.'],
  ['mac', 'verifier', 'LK-700 a server at another address', 'macOS has the address 127.0.0.2 only when an administrator adds it.'],
  ['mac', 'widgets', 'a double click on Take photo', noCamera],
  ['mac', 'widgets', 'a first chapter that starts later', 'The chapters of the check need an MKV file, and Safari plays none.'],
  ['mac', 'widgets', 'Audio Studio goes on saying', noCamera],
  ['mac', 'widgets', 'the focus goes from Start to Stop', noCamera],
];
// Starts this browser for launchBrowser(). Every context has a profile on disk, because a private window keeps no files. On a
// Playwright server the contexts are private windows.
export async function launchOther() {
  if (onDevice) return launchDevice(engine);
  const type = { firefox: 1, webkit: 1 }[engine] && (await import('playwright'))[engine];
  if (!type) throw new Error(`ENGINE must be firefox, webkit, ${devices.join(', ')}, not "${engine}".`);
  // Chromium gets the same by its options: a made-up camera and microphone, and lan.test as a name of this computer. For
  // WebKit, that name has to be in the hosts file.
  const settings = engine === 'firefox' ? { firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true, 'network.dns.localDomains': 'lan.test' } } : {};
  if (process.env.ENGINE_SERVER) return type.connect(process.env.ENGINE_SERVER, { headers: { 'x-playwright-launch-options': JSON.stringify(settings) }, timeout: 90000 });
  const contexts = new Set();
  return {
    isConnected: () => true, on() {}, once() {}, off() {}, version: () => engine,
    contexts: () => [...contexts],
    async newContext(options = {}) {
      const profile = mkdtempSync(join(tmpdir(), 'localkit-profile-')), context = await type.launchPersistentContext(profile, { ...options, ...settings });
      contexts.add(context);
      context.on('close', () => { contexts.delete(context); rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); });
      return context;
    },
    async newPage(options) { return (await this.newContext(options)).newPage(); },
    async close() { await Promise.all([...contexts].map((context) => context.close().catch(() => {}))); },
  };
}
// The options of a context without what this browser refuses. WebKit gets its service workers from prepareOther(), because the
// script with which Playwright blocks them ends with an error in frames that have none.
export function forOther({ isMobile, permissions, ...context }) {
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
    await context.addInitScript(() => { window.requestIdleCallback ??= (done) => setTimeout(done, 50); });
  } else {
    // Firefox leaves out the content that a script gives to a paste event.
    await context.addInitScript(() => {
      const Made = window.ClipboardEvent;
      if (Made) window.ClipboardEvent = class extends Made {
        constructor(type, options) { super(type, options); if (options?.clipboardData) Object.defineProperty(this, 'clipboardData', { value: options.clipboardData }); }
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
export const leftOut = (check) => whyNot(engine, check) ?? (onMac ? whyNot('mac', check) : undefined);
// What Playwright says about newCDPSession() and page.pdf() in other browsers.
export const needsChromium = (message) => /CDP session is only available in Chromium|PDF generation is only supported/.test(message);
