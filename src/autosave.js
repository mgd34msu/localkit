import { load, save, cachedFile, currentProfile } from './storage.js';

// Transparent autosave for Studios: capture the working state on a debounce
// while the user edits, and flush it when the tab hides. One registry entry
// per studio key, so remounting a studio replaces its flusher instead of
// accumulating document listeners. Saving is always best-effort.
const flushers = new Map();
let listening = false;
function ensureListener() {
  if (listening) return;
  listening = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') for (const flush of flushers.values()) flush();
  });
  document.addEventListener('pagehide', () => {
    for (const flush of flushers.values()) flush();
  });
}

export function makeAutosaver(key, capture, delay = 1200) {
  ensureListener();
  let timer = null;
  let firstDirtyAt = 0;
  let restoring = false;
  const run = async () => {
    timer = null;
    firstDirtyAt = 0;
    try {
      const state = await capture();
      if (state != null) save(key, state);
    } catch { /* autosave is best-effort */ }
  };
  const flush = () => {
    if (!timer) return;
    clearTimeout(timer);
    run();
  };
  flushers.set(key, flush);
  return {
    load: () => load(key, null),
    schedule() {
      if (restoring) return;
      const now = Date.now();
      if (!firstDirtyAt) firstDirtyAt = now;
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, now - firstDirtyAt > 10000 ? 0 : delay);
    },
    flush,
    setRestoring(value) { restoring = value; },
  };
}

export const autosaveBlobPut = (id, blob) => cachedFile('put', `${currentProfile()}:autosave:${id}`, blob);
export const autosaveBlobGet = id => cachedFile('get', `${currentProfile()}:autosave:${id}`);
export const autosaveBlobDelete = id => cachedFile('delete', `${currentProfile()}:autosave:${id}`).catch(() => {});
