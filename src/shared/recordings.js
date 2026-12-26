// What happens to recordings and photos: their names, and where they go when the user leaves.
import { localDate } from '../tools/schema.js';
import { askBeforeLeaving } from './leaving.js';

const ENDINGS = [[/mp4/, 'mp4'], [/ogg/, 'ogg'], [/matroska/, 'mkv'], [/png/, 'png']];
// A file name with the local date and time and the ending that belongs to the type, such as
// 'camera-recording-2026-01-31T09-05-00.webm'. A browser reports the type only once it has recorded something.
export function recordingName(what, type, time = new Date()) {
  const ending = /^audio\/mp4/.test(type) ? 'm4a' : ENDINGS.find(([pattern]) => pattern.test(type))?.[1] || 'webm';
  return `${what}-${localDate(time)}T${[time.getHours(), time.getMinutes(), time.getSeconds()].map(part => String(part).padStart(2, '0')).join('-')}.${ending}`;
}

export function downloadFile(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
export function downloadInstead(app, blob, name) {
  downloadFile(blob, name);
  app.say(`${name} was downloaded, because it is not kept in Your Files.`);
}
// For a recording whose page the user has left: it goes into Your Files or, if that keeps nothing, is downloaded. `app` is
// what mountWidget() gets: keep(blob, name) stores a file in Your Files and resolves to whether that worked, say(text)
// shows a message.
export async function rescue(app, blob, name) {
  if (await app.keep(blob, name)) { app.say(`${name} was saved in Your Files.`); return; }
  downloadInstead(app, blob, name);
}

// Safari gives a film in parts of about a second. When a recording is stopped before the first part, all of it is lost, and with a
// camera and a microphone Safari does not even say that it has ended. Of longer ones the last part can be missing, when Safari is
// just making it or when the camera goes off at the same moment. So there this waits for the first part, and then stops only after a
// short break. Call it before the recorder gets its listeners. Returns a function that ends the recording. Camera and microphone
// may go off at the event `stop`, not before.
const isSafari = 'GestureEvent' in globalThis, FIRST_PART = 3000, BREAK = 300, LAST_PART = 2000; // milliseconds
const pause = time => new Promise(resolve => { setTimeout(resolve, time); });
export function recordingEnd(recorder) {
  let isEnding = false, hasEnded = false, tell;
  const first = new Promise(resolve => { tell = resolve; });
  recorder.addEventListener('dataavailable', event => { if (event.data.size) tell(); });
  recorder.addEventListener('stop', event => { if (hasEnded) event.stopImmediatePropagation(); hasEnded = true; });
  return async () => {
    if (isEnding || recorder.state === 'inactive') return;
    isEnding = true;
    if (!isSafari) { recorder.stop(); return; }
    await Promise.race([first, pause(FIRST_PART)]);
    if (recorder.state === 'recording') { recorder.pause(); await pause(BREAK); }
    if (recorder.state !== 'inactive') recorder.stop();
    await pause(LAST_PART);
    if (!hasEnded) recorder.dispatchEvent(new Event('stop'));
  };
}

// Calls `act` when the recording has begun, so that nothing is missing of what is said from then on. Firefox opens the microphone only
// after start(), and it can send its event `start` two seconds before the first sound arrives. So there the first piece of the
// recording says it. Safari gives that only after a second or later, and there and in Chromium `start` is right.
const isFirefox = 'mozInnerScreenX' in globalThis;
export function whenRecording(recorder, act) {
  const type = isFirefox ? 'dataavailable' : 'start';
  recorder.addEventListener(type, function begun({ data }) {
    if (data && !data.size) return;
    recorder.removeEventListener(type, begun);
    if (recorder.state === 'recording') act();
  });
}

// Keeps what a page has recorded and offers as download links. add() stores a file in Your Files and resolves to whether
// that worked. What was neither kept nor downloaded is open(): the browser asks before a reload, and leave() downloads it.
export function recordingKeeper(app, busy = () => false) {
  const files = new Map(); // link -> { blob, name, refused }
  let left = false;
  const endAsking = askBeforeLeaving(() => busy() || files.size > 0, () => files.size > 0);
  return {
    open: link => files.has(link),
    async add(link, blob, name) {
      const file = { blob, name, refused: false };
      link.dataset.noLibrary = ''; // the app does not have to pick it up from the link
      files.set(link, file);
      link.addEventListener('click', () => files.delete(link));
      const kept = await app.keep(blob, name);
      if (kept) files.delete(link);
      else if (left && files.delete(link)) downloadInstead(app, blob, name);
      file.refused = !kept;
      return kept;
    },
    leave() {
      left = true;
      endAsking();
      for (const [link, { blob, name, refused }] of files) if (refused) { files.delete(link); downloadInstead(app, blob, name); }
    },
  };
}
