// The checks run in Chromium. Some cannot work in Firefox or WebKit although LocalKit is right there, because the browser
// or Playwright lacks what the check itself uses. This list says why, and verify-checks.mjs leaves them out there.
const noCustomTools = 'Under Playwright\'s bypassCSP, WebKit does not run tools that the user added. With LOCALKIT_ALLOW_CUSTOM_TOOLS=1 they run.';
const noCamera = 'WebKit under Playwright has neither a camera nor a microphone, not even a made-up one.';
const wholePixels = 'Firefox and WebKit give the pointer whole pixels here, which is less exact than the check expects at this zoom.';
const noPlaces = 'document.caretPositionFromPoint() of WebKit names wrong characters in a text box.';
const noVoices = 'The stand-in for the voices of the system has no effect in WebKit.';

// Browser, check file, how the names of the checks begin, reason
export const cannotWork = [
  ['firefox', 'leftovers-widgets', 'a camera that has gone is no longer called on', 'Firefox gives the listeners of a camera only events of its own, none made by a script.'],
  ['firefox', 'offline', 'LK-698 a file of the app opened in a tab', 'Firefox downloads this file instead of showing it.'],
  ['firefox', 'recorders-trackers', 'LK-486 tones come in time', 'The sound output starts up to 1.5 seconds late, so the first tone cannot be compared with the others.'],
  ['firefox', 'recorders-trackers', 'LK-487 a recorder that makes MP4', 'Firefox cannot record MP4.'],
  ['firefox', 'vector-studio-drawing', 'LK-430 what is drawn lies under the pointer', wholePixels],
  ['firefox', 'text-tools', 'LK-677 JSON strings are valid', 'Firefox takes control characters out of a text that a script types into a field.'],
  ['webkit', 'audio-studio', 'LK-350 pressing Record twice', noCamera],
  ['webkit', 'audio-studio', 'LK-350 a microphone that is allowed after leaving', noCamera],
  ['webkit', 'av-studios', 'rest-34 024 A recording', noCamera],
  ['webkit', 'av-studios', 'rest-34 032 No two recordings', noCamera],
  ['webkit', 'leftovers-audio', 'a recording that the browser cannot decode', noCamera],
  ['webkit', 'leftovers-start', 'a camera or screen picture that the browser cannot save', noCamera],
  ['webkit', 'leftovers-widgets', 'a camera that has gone is no longer called on', noCamera],
  ['webkit', 'navigation', 'LK-330 the camera goes off', noCamera],
  ['webkit', 'recorders-trackers', 'LK-136', noCamera],
  ['webkit', 'recorders-trackers', 'LK-487 a recorder that makes MP4', noCamera],
  ['webkit', 'recorders-trackers', 'LK-491', noCamera],
  ['webkit', 'recorders-trackers', 'LK-259 the camera reads a bar code', noCamera],
  ['webkit', 'shared-controls', 'LK-296 the camera window', noCamera],
  ['webkit', 'widgets-use', 'photos have different names', noCamera],
  ['webkit', 'leftovers-network', 'the time limit starts when', 'WebKit gives up such an expression by itself, long before the time limit.'],
  ['webkit', 'recipes', 'a chart that a recipe shows without a file', noCustomTools],
  ['webkit', 'running-tools', 'LK-321 in a custom tool only a number', noCustomTools],
  ['webkit', 'running-tools', 'LK-324 a failed run, Stop and Reset', noCustomTools],
  ['webkit', 'running-tools', 'LK-324 a result for earlier input says so', noCustomTools],
  ['webkit', 'security', 'a tree has the same entries as its copied text', noCustomTools],
  ['webkit', 'running-tools', 'notes and unreadable input are shown', noCustomTools],
  ['webkit', 'text-studio', 'LK-409 every line has its number beside it', noPlaces],
  ['webkit', 'text-studio', 'LK-813 files keep names', 'WebKit writes _ for the blanks in the name of a download.'],
  ['webkit', 'timers-planners', 'LK-262 a phone that lies flat', 'A script cannot make a DeviceOrientationEvent in WebKit.'],
  ['webkit', 'timers-planners', 'LK-959 the voice of the browser\'s language', noVoices],
  ['webkit', 'timers-planners', 'LK-960 Stop and a second Speak', noVoices],
  ['webkit', 'vector-studio-drawing', 'LK-097 the Pen makes corners', wholePixels],
  ['webkit', 'vector-studio-drawing', 'LK-430 what is drawn lies under the pointer', wholePixels],
];
// For pages: Firefox sends no `change` for a number field that comes back to the value of its last one. It compares with the value of that event,
// not with what the page has written since then.
export function silentNumbers() {
  const last = new WeakMap();
  window.addEventListener('change', (event) => {
    if (!event.isTrusted || event.target.type !== 'number') return;
    if (last.get(event.target) === event.target.value) event.stopImmediatePropagation(); else last.set(event.target, event.target.value);
  }, true);
}
export const whyNot = (engine, { area, name }) => cannotWork.find(([browser, file, begin]) => browser === engine && file === area && name.startsWith(begin))?.[3];
// What Playwright says about newCDPSession() and page.pdf() in other browsers.
export const needsChromium = (message) => /CDP session is only available in Chromium|PDF generation is only supported/.test(message);
