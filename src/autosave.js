import { load, save, saveText, cachedFile, currentProfile, fileName, storedFiles } from './storage.js';

// Transparent autosave for Studios: capture the working state on a debounce
// while the user edits, and flush it when the tab hides. One registry entry
// per studio key, so remounting a studio replaces its flusher instead of
// accumulating document listeners.
const flushers = new Map();
let listening = false;
// True while the page is hidden or being closed.
let leaving = false;
// Stops saving what an open Studio holds until the Studio is opened again, for content that must not be stored, such
// as a password passed on by another tool. Changes made before the call are still saved.
const stoppers = new Map();
export const stopAutosave = key => stoppers.get(key)?.();

function ensureListener() {
  if (listening) return;
  listening = true;
  const leave = () => {
    // A page that closes is hidden as well, so this can run twice.
    if (!leaving) waiting.forEach((text, key) => keep(key));
    leaving = true;
    for (const { flush } of flushers.values()) flush();
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leave(); else leaving = false; });
  // This event goes to the window only.
  addEventListener('pagehide', leave);
  addEventListener('pageshow', () => { leaving = false; });
}
// Saves everything that is still waiting and returns when it is stored. For actions that export, replace or erase
// the stored data.
export async function finishAutosaves() {
  await Promise.all([...flushers.values()].map(({ flush }) => flush()));
  await writing;
}
// After data was erased or replaced: drops what could not be stored before, of one key or of all.
export function discardAutosaves(only) {
  for (const [key, { discard }] of flushers) {
    if (only && key !== only) continue;
    discard();
    waiting.delete(key);
  }
}

// localStorage holds about 5 million characters for all of LocalKit, so a larger state goes into file storage and
// localStorage keeps only { inFile: <id>, mark }. File ids begin with the Studio's name, like the keys.
// A file cannot be finished while the page closes. Then localStorage takes the newest state: all of it if it fits,
// or else { inFile, mark, change: [from, to, text] } with the part that differs from the file. The first line of the
// file is its mark, so that a change is applied only to the state it was made for.
const LARGE_STATE = 250000;
const stateFile = key => key.replace(/^autosave-/, '') + '-state';
const written = new Map(); // key -> { mark, text } of the file, or null when there is none
const waiting = new Map(); // key -> text of a state that is newer than the file
const fromFile = new Map(); // key -> state for the Studio that opens next
let writing = Promise.resolve();
function changeFrom(old, text) {
  const most = Math.min(old.length, text.length);
  let start = 0, end = 0;
  while (start < most && old.charCodeAt(start) === text.charCodeAt(start)) start++;
  while (end < most - start && old.charCodeAt(old.length - 1 - end) === text.charCodeAt(text.length - 1 - end)) end++;
  return [start, old.length - end, text.slice(start, text.length - end)];
}
// Stores the waiting state in localStorage. Returns false when there is no room even for the change.
function keep(key) {
  const text = waiting.get(key), file = written.get(key);
  return saveText(key, text, true) || (Boolean(file)
    && saveText(key, JSON.stringify({ inFile: stateFile(key), mark: file.mark, change: changeFrom(file.text, text) }), true));
}
async function writeState(key) {
  const text = waiting.get(key);
  if (text == null) return;
  const file = { mark: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), text };
  try { await cachedFile('put', fileName('autosave', stateFile(key)), new Blob([file.mark, '\n', text]), true); }
  catch {
    if (waiting.get(key) !== text) return;
    // saveText() tells the user that there is no room anywhere.
    if (keep(key)) waiting.delete(key); else saveText(key, text);
    return;
  }
  // A small state has been stored meanwhile.
  if (!waiting.has(key)) return;
  written.set(key, file);
  if (waiting.get(key) === text) waiting.delete(key);
  if (!waiting.has(key) || !leaving || !keep(key)) save(key, { inFile: stateFile(key), mark: file.mark });
}
function saveState(key, state) {
  const text = JSON.stringify(state);
  if (text.length <= LARGE_STATE && saveText(key, text, true)) {
    waiting.delete(key);
    if (written.get(key) === null) return;
    written.set(key, null);
    writing = writing.then(() => written.get(key) === null && autosaveBlobDelete(stateFile(key)));
    return;
  }
  waiting.set(key, text);
  if (leaving) keep(key);
  // One file at a time, always with the newest state.
  writing = writing.then(() => writeState(key));
}
// Reads a state that is kept in a file, so that load() can return it at once. Call it before a Studio opens.
export async function prepareAutosave(key) {
  await writing;
  fromFile.delete(key);
  // What could not be stored is still in this page.
  if (waiting.has(key)) { fromFile.set(key, JSON.parse(waiting.get(key))); return; }
  written.delete(key);
  const { inFile: id, mark, change } = load(key, null) || {};
  if (!id) return;
  try {
    const stored = await (await autosaveBlobGet(id)).text(), line = stored.indexOf('\n');
    const file = { mark: stored.slice(0, line), text: stored.slice(line + 1) };
    fromFile.set(key, JSON.parse(change && mark === file.mark ? file.text.slice(0, change[0]) + change[2] + file.text.slice(change[1]) : file.text));
    written.set(key, file);
  } catch { /* the file is gone */ }
}
function loadState(key) {
  const state = fromFile.get(key) ?? load(key, null);
  fromFile.delete(key);
  return state?.inFile ? null : state;
}

export function makeAutosaver(key, capture, delay = 1200) {
  ensureListener();
  let timer = null;
  let firstDirtyAt = 0;
  let restoring = false;
  let stopped = false;
  let running = Promise.resolve();
  stoppers.set(key, async () => {
    await flush();
    clearTimeout(timer);
    timer = null;
    stopped = true;
  });
  const run = () => {
    timer = null;
    firstDirtyAt = 0;
    running = (async () => {
      try {
        const state = await capture();
        if (state != null) saveState(key, state);
      } catch { /* storage.js tells the user when storage is full */ }
    })();
  };
  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      run();
    }
    return running;
  };
  flushers.set(key, { flush, discard: () => { clearTimeout(timer); timer = null; } });
  return {
    load: () => loadState(key),
    schedule() {
      if (restoring || stopped) return;
      const now = Date.now();
      if (!firstDirtyAt) firstDirtyAt = now;
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, now - firstDirtyAt > 10000 ? 0 : delay);
    },
    flush,
    setRestoring(value) { restoring = value; },
  };
}

export const autosaveBlobPut = (id, blob) => cachedFile('put', fileName('autosave', id), blob);
// The result can be read until the same id is written again or deleted. A Studio that keeps it must do neither.
export const autosaveBlobGet = id => cachedFile('get', fileName('autosave', id));
export const autosaveBlobDelete = id => cachedFile('delete', fileName('autosave', id)).catch(() => {});
// The ids of the stored files that begin with the text.
export const autosaveBlobIds = async start => (await storedFiles({ profile: currentProfile(), kind: 'autosave' })).map(file => file.id).filter(id => id.startsWith(start));
