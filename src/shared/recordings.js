// What happens to recordings and photos: their names, and where they go when the user leaves.
import { localDate } from '../tools/schema.js';

const ENDINGS = [[/mp4/, 'mp4'], [/ogg/, 'ogg'], [/matroska/, 'mkv'], [/png/, 'png']];
// A file name with the local date and time and the ending that belongs to the type, such as
// 'camera-recording-2026-01-31T09-05-00.webm'. A browser reports the type only once it has recorded something.
export function recordingName(what, type, time = new Date()) {
  const ending = /^audio\/mp4/.test(type) ? 'm4a' : ENDINGS.find(([pattern]) => pattern.test(type))?.[1] || 'webm';
  return `${what}-${localDate(time)}T${[time.getHours(), time.getMinutes(), time.getSeconds()].map(part => String(part).padStart(2, '0')).join('-')}.${ending}`;
}

// Lets the browser ask before the page is reloaded or closed while `unsaved()` is true. Returns a function that ends it.
export function askBeforeLeaving(unsaved) {
  const ask = event => { if (unsaved()) { event.preventDefault(); event.returnValue = true; } };
  addEventListener('beforeunload', ask);
  return () => removeEventListener('beforeunload', ask);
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

// Keeps what a page has recorded and offers as download links. add() stores a file in Your Files and resolves to whether
// that worked. What was neither kept nor downloaded is open(): the browser asks before a reload, and leave() downloads it.
export function recordingKeeper(app, busy = () => false) {
  const files = new Map(); // link -> { blob, name, refused }
  let left = false;
  const endAsking = askBeforeLeaving(() => busy() || files.size > 0);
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
