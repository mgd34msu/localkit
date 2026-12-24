import { load, save, cachedFile, currentProfile } from './storage.js';

// Transparent autosave for Studios: capture the working state on a debounce
// while the user edits, and flush it when the tab hides. One registry entry
// per studio key, so remounting a studio replaces its flusher instead of
// accumulating document listeners. Saving is always best-effort.
const flushers = new Map();
let listening = false;
// Stops saving what an open Studio holds until the Studio is opened again, for content that must not be stored, such
// as a password passed on by another tool. Changes made before the call are still saved.
const stoppers = new Map();
export const stopAutosave = key => stoppers.get(key)?.();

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
  let stopped = false, saving = null;
  stoppers.set(key, async () => {
    flush();
    await saving;
    clearTimeout(timer);
    timer = null;
    stopped = true;
  });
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
    saving = run();
  };
  flushers.set(key, flush);
  return {
    load: () => load(key, null),
    schedule() {
      if (restoring || stopped) return;
      const now = Date.now();
      if (!firstDirtyAt) firstDirtyAt = now;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { saving = run(); }, now - firstDirtyAt > 10000 ? 0 : delay);
    },
    flush,
    setRestoring(value) { restoring = value; },
  };
}

export const autosaveBlobPut = (id, blob) => cachedFile('put', `${currentProfile()}:autosave:${id}`, blob);
export const autosaveBlobGet = id => cachedFile('get', `${currentProfile()}:autosave:${id}`);
export const autosaveBlobDelete = id => cachedFile('delete', `${currentProfile()}:autosave:${id}`).catch(() => {});
