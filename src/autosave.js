// Saves what the user makes in the Studios and brings it back at the next visit.
//
// A project is stored under 'autosave-<slot>' as { savedAt, projectTitle, ...state }. The slot is the name of the Studio, with
// a number for further projects: 'image', 'image2'. Pictures, sound and video are files named '<slot>-<kind>-<id>'.
// A file gets a new id whenever its content is new, and is never written again. A save writes the files that are
// missing, then the description, and then deletes the files that the description does not name. So whenever a page
// closes, it leaves a whole project behind: the older one or the newer one.
//
// A page that closes cannot finish files. If all files are there, it writes the description. If not, the description and
// the missing files go into the database in one transaction, as '<slot>-leaving', and the next visit turns them into files.
// A small project that was just begun is stored nowhere, and a busy computer may end a tab before it can do anything. So
// it is stored like this right away, and as usual a moment later.
//
// Safari, and every browser on an iPhone, drops what is handed over while a page closes, and keeps only localStorage. There
// a change is handed over like this a moment after it was made, so only what is younger than that can be lost. Files from
// disk are not handed over there. They are stored as files at that moment, because Safari reads a file from the database
// through the entry that it had first, for as long as the page holds it. When the next visit stored such a file once more
// and deleted '<slot>-leaving', its content could not be read any more until the page was loaded again.
//
// Browsers write localStorage to disk some seconds later, so after a crash an older description is back, but deleted files
// stay deleted. That is why '<slot>-leaving' also gets a copy of the new description before files are deleted. The next
// visit takes what is newer.
//
// An open Studio marks its slot under 'localkit-open:<profile>:<slot>', so that another tab leaves that project alone.
// 'localkit-closed:<profile>:<slot>' is the time when the project was last open.
import { icon } from './icons.js';
import { describeFile, fitsDescription } from './shared/changed-files.js';
import { pngOf } from './shared/png.js';
import { usablePart } from './shared/stored.js';
import { changeBetween, describeAs, restOf, wholeText } from './shared/studio-files.js';
import { characters } from './shared/words.js';
import { cachedFile, currentProfile, deleteFiles, fileInfo, fileName, fingerprint, fullKey, isStorageFull, listProfiles, openFiles, profileKeys, saveText, splitKey, storedFiles, takesBlobs } from './storage.js';

const DELAY = 1200, FIRST_DELAY = 300, LONGEST_DELAY = 5000;
// localStorage holds about 5 million characters for all of LocalKit, so a longer description goes into a file, and
// localStorage keeps only { savedAt, projectTitle, inFile: <id> }, and what a closing page has changed since (src/shared/studio-files.js).
const LARGE_STATE = 250000;
// Bytes that a page can hand to the database while its tab closes: browsers give it half a second.
const LEAVING_BYTES = 64 * 1024 ** 2;
// A reload waits longer than a closing tab, so more than that is still tried.
const LEAVING_MOST = 3 * LEAVING_BYTES;
// Bytes of files from disk that the browser copies on its own while the tab closes.
const LEAVING_FILES = 256 * 1024 ** 2;
// Bytes of a project just begun that are handed over at once, and not only when the page closes.
const BEGUN_BYTES = 16 * 1024 ** 2;
// The browser that needs a change early (see above), and the pause after a change. More than BEGUN_BYTES take about 0.1 seconds,
// so they wait until the user has rested for longer, and the next brush stroke is not held up.
const NEEDS_EARLY = 'GestureEvent' in globalThis, EARLY_DELAY = 100, EARLY_REST = 500;
// Projects that stay stored besides those that are open.
const EARLIER = 5;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const parse = text => { try { return JSON.parse(text); } catch { return null; } };

const savers = new Set(); // of the Studios on this page, and of those just left that still save
const prepared = new Map(); // Studio -> what prepareAutosave() has read for it

// ---- Stored projects
const keyOf = slot => 'autosave-' + slot;
const studioOf = slot => slot.replace(/(?<!\d)\d+$/, '');
const textOf = (slot, profile) => { try { return localStorage.getItem(fullKey(keyOf(slot), profile)); } catch { return null; } };
const leavingId = slot => slot + '-leaving';
const isEmpty = state => !state || state.projectTitle === '';
const EMPTY = '{"empty":true}';
const shortTitle = title => characters(title.trim().slice(0, 1000)).slice(0, 60).join('');
// All projects of a Studio, the newest first. Version 1.1.0 stored one project, without a time and a title.
function projectsOf(studio) {
  return profileKeys().map(key => splitKey(key).name).filter(name => name.startsWith('autosave-') && studioOf(name.slice(9)) === studio)
    .map(name => { const state = parse(textOf(name.slice(9))); return { slot: name.slice(9), state, savedAt: state?.savedAt || 0 }; })
    .sort((a, b) => b.savedAt - a.savedAt);
}
const bases = new WeakMap(); // state -> the file that its description is in: { id, rest }
async function readState(slot) {
  let state = parse(textOf(slot)), base = null;
  if (state?.inFile) {
    const text = await autosaveBlobGet(state.inFile).then(file => file.text()).catch(() => '');
    base = { id: state.inFile, rest: restOf(text) };
    state = parse(wholeText(state, text));
  }
  state = usablePart(keyOf(slot), state) ?? null;
  if (state && base?.rest) bases.set(state, base);
  return state;
}
async function removeProject(slot) {
  try { localStorage.removeItem(fullKey(keyOf(slot))); localStorage.removeItem(closedKey(slot)); } catch { return; }
  await deleteFiles({ profile: currentProfile(), kind: 'autosave', start: slot + '-' }).catch(() => {});
}

// ---- Tabs
const markKey = (slot, profile = currentProfile()) => `localkit-open:${profile}:${slot}`;
const markOf = (slot, profile) => { try { return localStorage.getItem(markKey(slot, profile)); } catch { return null; } };
const setMark = (slot, id) => { try { localStorage.setItem(markKey(slot), id); } catch { /* no room: the stored text shows a change by another tab */ } };
const closedKey = (slot, profile = currentProfile()) => `localkit-closed:${profile}:${slot}`;
const clearMark = (slot, id, profile) => {
  if (markOf(slot, profile) !== id) return;
  localStorage.removeItem(markKey(slot, profile));
  try { if (textOf(slot, profile)) localStorage.setItem(closedKey(slot, profile), Date.now()); } catch { /* no room: the time of the last save counts */ }
};
const rememberKey = studio => `localkit-project:${currentProfile()}:${studio}`;
const remembered = studio => { try { return sessionStorage.getItem(rememberKey(studio)); } catch { return null; } };
const questions = new Map(); // id of a Studio in another tab -> { answer, end } while it is asked
let channel = null;
try {
  channel = new BroadcastChannel('localkit-projects');
  channel.onmessage = ({ data }) => {
    const asked = [...savers].find(saver => saver.id === data?.ask);
    if (asked) {
      channel.postMessage({ here: data.ask });
      asked.mark(); // an earlier answer may have come too late
    }
    questions.get(data?.here)?.end(true);
  };
} catch { channel = null; }
// Whoever asks for the same Studio at the same time gets the same answer.
function answerOf(holder) {
  if (!questions.has(holder)) {
    let end;
    const answer = new Promise(resolve => { end = resolve; }).finally(() => questions.delete(holder));
    questions.set(holder, { answer, end });
    setTimeout(end, 1000, false);
    channel?.postMessage({ ask: holder });
  }
  return questions.get(holder).answer;
}
// Whether a Studio shows this project now. A mark can be left over from a tab that crashed, so its owner is asked.
async function inUse(slot, profile) {
  const holder = markOf(slot, profile);
  if (!holder) return false;
  if ([...savers].some(saver => saver.id === holder)) return true;
  const answered = await answerOf(holder);
  if (!answered) clearMark(slot, holder, profile);
  return answered;
}
// A browser that is ended by force, as phones do it, leaves marks also where nothing is stored.
const askAllMarks = studio => {
  const start = markKey('');
  return Promise.all(Object.keys(localStorage).filter(key => key.startsWith(start) && studioOf(key.slice(start.length)) === studio).map(key => inUse(key.slice(start.length))));
};
function freeSlot(studio) {
  for (let number = 1; ; number++) {
    const slot = studio + (number > 1 ? number : '');
    if (!markOf(slot) && isEmpty(parse(textOf(slot)))) return slot;
  }
}

// ---- '<slot>-leaving': a record with a description and a list of files, and '<slot>-leaving-<n>' with the content in parts.
// `over` is the fingerprint of a description of version 1.1.0 that it takes the place of. Those have no time.
// Chromium hands over a value above 64 KB later than the page may live, so every part is smaller.
const PART = 60000;
const partName = (name, index) => `${name}-${String(index).padStart(6, '0')}`;
// Everything of one slot, and without its record
const leftRange = name => IDBKeyRange.bound(name, name + '\uffff'), partsRange = name => IDBKeyRange.bound(name, name + '\uffff', true);
function writeLeft(slot, { text, files, ...record }, options, profile) {
  const name = fileName('autosave', leavingId(slot), profile), transaction = database.transaction('files', 'readwrite', options), store = transaction.objectStore('files');
  const contents = [];
  let count = 0;
  const cut = (value, length) => {
    contents.push({ value, length, first: count });
    return [count, count += Math.ceil(value.length / length)];
  };
  const list = files.map(({ data, ...file }) => data instanceof Blob ? { ...file, data } : { ...file, parts: cut(data instanceof ArrayBuffer ? new Uint8Array(data) : data, PART) });
  // The record goes first. When WebKit refuses a Blob behind another request, that transaction never ends, and everything
  // that is written later waits for it.
  store.put({ ...record, text: cut(text, PART / 2), files: list }, name);
  store.delete(partsRange(name));
  for (const { value, length, first } of contents) for (let at = 0; at < value.length; at += length) store.put({ size: length, data: value.slice(at, at + length) }, partName(name, first + at / length));
  transaction.commit?.();
  const own = writing = { until: performance.now() + 400 };
  transaction.oncomplete = transaction.onabort = () => { own.until = 0; };
  return transaction;
}
// The browser drops a transaction that has not ended when the page is gone. So the page waits a moment, unless it knows
// that the transaction has ended. On a busy computer even a short text takes a while.
let writing = { until: 0 };
const waitForWriting = () => { while (performance.now() < writing.until) { /* no event can arrive now */ } };
// It needs a connection that is open already.
let database = null;
// Whether files from disk can be handed over. Safari cannot do it (see the top), and some browsers take no Blob there in a
// private window. So it is until the browser has answered.
let takesFiles = false;
async function connect() {
  if (database && (takesFiles || NEEDS_EARLY)) return;
  try {
    if (!database) {
      const opened = await openFiles();
      opened.onclose = opened.onversionchange = () => { opened.close(); if (database === opened) database = null; };
      if (database) { opened.close(); return; }
      database = opened;
    }
    // Asked again each time, because a refusal can have had a reason that is gone.
    takesFiles = !NEEDS_EARLY && await takesBlobs(database);
  } catch { /* this browser has no database */ }
}
async function records(action, ...values) {
  await connect();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('files', action === 'delete' ? 'readwrite' : 'readonly');
    const request = transaction.objectStore('files')[action](...values);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}
const deleteLeft = async (slot, profile) => { try { await records('delete', leftRange(fileName('autosave', leavingId(slot), profile))); } catch { /* there is no database */ } };
// Returns when the copy is on the disk. Without a database, or without room, everything goes on without it.
async function copyDescription(slot, over, isOld = () => false, profile = currentProfile()) {
  await connect();
  const text = textOf(slot, profile), { savedAt, projectTitle: title } = parse(text) || {};
  if (!savedAt || !database || isOld()) return;
  try {
    const transaction = writeLeft(slot, { savedAt, title, over, text, files: [] }, { durability: 'strict' }, profile);
    await new Promise(resolve => ['complete', 'abort'].forEach(type => transaction.addEventListener(type, resolve)));
  } catch { /* the connection was closed */ }
}
// A worker takes care of large pictures, and a small one is stored before a worker has started. `isSame` as for pngOf().
async function toPng(canvas, isSame = () => true) {
  const blob = canvas.width * canvas.height < 2e6 ? await new Promise(resolve => canvas.toBlob(resolve, 'image/png')) : await pngOf(canvas, isSame);
  if (!blob && isSame()) throw new Error('This browser could not store a picture.');
  return blob;
}
const pixelsOf = canvas => HTMLCanvasElement.prototype.getContext.call(canvas, '2d').getImageData(0, 0, canvas.width, canvas.height).data;
async function pictureFile(width, height, data) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return toPng(canvas);
}
// Version 1.1.0 has stored a text without a time later, unless it is the one that the record takes the place of.
function isNewer(record, text) {
  const known = parse(text)?.savedAt || 0;
  return text && !known ? record.over === fingerprint(text) : record.savedAt > known;
}
// `onProgress` gets the number of files that are stored and of all.
async function takeOver(slot, onProgress = () => {}, profile = currentProfile()) {
  const name = fileName('autosave', leavingId(slot), profile), record = await records('get', name).catch(() => null);
  const old = textOf(slot, profile);
  if (!record || (record.savedAt === (parse(old)?.savedAt || 0) && !record.files.length)) return;
  const contentOfParts = async ([first, end]) => {
    const parts = first === end ? [] : await records('getAll', IDBKeyRange.bound(partName(name, first), partName(name, end - 1)));
    // Another tab that does the same has finished.
    if (parts.length !== end - first) throw new Error('A part is missing.');
    return parts.map(part => part.data);
  };
  try {
    if (isNewer(record, old)) {
      const waiting = [...record.files], count = waiting.length;
      let done = 0;
      await Promise.all(Array.from({ length: 6 }, async () => {
        for (let next = waiting.shift(); next; next = waiting.shift()) {
          const { id, type, width, height, data, parts, seen } = next;
          if (data && !await fitsDescription(data, seen)) throw new Error('This file has changed since it was chosen.');
          const file = data || new Blob(await contentOfParts(parts), { type });
          await cachedFile('put', fileName('autosave', id, profile), width ? await pictureFile(width, height, await file.arrayBuffer()) : file, true);
          onProgress(++done, count);
        }
      }));
      await writeDescription(slot, { ...record, text: (await contentOfParts(record.text)).join('') }, undefined, profile);
    }
  } catch (error) {
    // There may be room at the next visit. Everything else means that a file is lost, and the older project stays.
    if (isStorageFull(error) || error?.name === 'NoFileStorage') return;
  }
  await (parse(textOf(slot, profile))?.savedAt ? copyDescription(slot, record.over, undefined, profile) : deleteLeft(slot, profile));
}
// Of one Studio, or of all. A backup holds every profile, so finishAutosaves() does it for all `profiles`.
async function takeOverLeft(studio, onProgress, profiles = [currentProfile()]) {
  const names = await records('getAllKeys').catch(() => []), waiting = [];
  for (const { profile, kind, id } of names.map(name => fileInfo(String(name)))) {
    const slot = id.slice(0, -leavingId('').length);
    if (!profiles.includes(profile) || kind !== 'autosave' || id !== leavingId(slot) || (studio && studioOf(slot) !== studio)) continue;
    waiting.push({ slot, profile });
    if (!await inUse(slot, profile)) await takeOver(slot, onProgress, profile);
  }
  return waiting;
}

// Stores { savedAt, title, text } and returns the id of the file that holds the text, if there is one. Throws when there
// is no room; saveText() tells the user. When `isOld` says that something newer was stored meanwhile, that stays.
async function writeDescription(slot, { savedAt, title, text }, isOld = () => false, profile = currentProfile()) {
  if (text.length <= LARGE_STATE && saveText(keyOf(slot), text, true, profile)) return null;
  const id = `${slot}-state-${newId()}`;
  const stored = await cachedFile('put', fileName('autosave', id, profile), new Blob([text], { type: 'application/json' }), true).then(() => true, () => false);
  if (isOld()) return stored ? id : null;
  if (!saveText(keyOf(slot), stored ? JSON.stringify({ savedAt, projectTitle: title, inFile: id }) : text, false, profile)) throw new Error('No room.');
  return stored ? id : null;
}

// ---- Events of the page
let listening = false;
function ensureListeners() {
  if (listening) return;
  listening = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    savers.forEach(saver => saver.leave(LEAVING_BYTES));
    savers.forEach(saver => saver.flush());
  });
  // These events go to the window only.
  addEventListener('pagehide', () => {
    savers.forEach(saver => { saver.leave(LEAVING_MOST); saver.unmark(); });
    waitForWriting();
  });
  addEventListener('pageshow', ({ persisted }) => { if (persisted) savers.forEach(saver => saver.mark()); });
  addEventListener('beforeunload', event => {
    if ([...savers].some(saver => saver.needsTime())) event.preventDefault();
    else savers.forEach(saver => saver.leave(LEAVING_BYTES));
  });
  let timer = null;
  addEventListener('storage', ({ key }) => {
    if (!/^localkit(-open:|:.*autosave-)/.test(key || '')) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!savers.size) return;
      await takeOverLeft(); // of a tab that was closed
      savers.forEach(saver => saver.showEarlier());
    }, 300);
  });
}
// Saves everything that is still waiting and returns when it is stored. For actions that export, replace or erase
// the stored data. Returns { slot, profile, title } of the projects whose last state still waits in the database, because
// another tab is storing it or because there is no room.
export async function finishAutosaves() {
  await Promise.all([...savers].map(saver => saver.flush()));
  const late = [];
  for (const { slot, profile } of await takeOverLeft(undefined, undefined, listProfiles())) {
    const record = await records('get', fileName('autosave', leavingId(slot), profile)).catch(() => null);
    if (record && isNewer(record, textOf(slot, profile))) late.push({ slot, profile, title: record.title || '' });
  }
  return late;
}
// After data was erased or replaced: drops what could not be stored before, of one key or of all.
export function discardAutosaves(only) {
  for (const saver of savers) if (!only || only === keyOf(saver.slot)) saver.discard();
}
// Stops saving what an open Studio holds until the Studio is opened again, for content that must not be stored, such
// as a password passed on by another tool. Changes made before the call are still saved.
export const stopAutosave = key => Promise.all([...savers].filter(saver => saver.isOpen && keyOf(saver.studio) === key).map(saver => saver.stop()));

// Reads the project that a Studio opens with. Call it before makeAutosaver(). A tab that is reloaded gets its own
// project back, any other tab the last one, unless that is open elsewhere. `say` shows what it is waiting for, when that
// takes more than a moment.
export async function prepareAutosave(key, say = () => {}) {
  const studio = key.slice(9);
  for (const saver of savers) if (saver.studio === studio && !saver.host.isConnected) saver.close();
  await Promise.all([...savers].filter(saver => saver.studio === studio && !saver.isOpen).map(saver => saver.flush()));
  const started = Date.now();
  await takeOverLeft(studio, (done, count) => { if (Date.now() - started > 700 && done < count) say(`Storing what was open when you left: ${done} of ${count} files…`); });
  const projects = projectsOf(studio), own = remembered(studio);
  let project = projects.find(({ slot }) => slot === own);
  if (!project || await inUse(own)) [project] = projects;
  let state = null, note = '';
  if (project && await inUse(project.slot)) [project, note] = [null, 'Your last project is open in another tab. This tab starts a new one, and both are saved.'];
  else if (project && !isEmpty(project.state)) {
    state = await readState(project.slot);
    if (!state) [project, note] = [null, 'Your last project cannot be read. This is a new one.'];
  }
  prepared.set(studio, { slot: project?.slot || freeSlot(studio), state, note });
}

// The saver of a Studio. `host` is its element, `say` shows a message.
//
// capture(file)   returns the project as plain data, or null when there is none. It must not wait for anything.
//                 file(kind, source, how) returns the id for a file of the project. `source` is the object that holds the
//                 content, such as a File or what contentOf() returns; it has to be another object when the content is new.
//                 `how` says how to store it: blob() returns a promise for a Blob, or for null when the content has
//                 changed meanwhile. now() returns { data, type } or { width, height, data } at once, for a page that closes.
//                 `size` is the number of bytes that now() takes from memory, `onDisk` those in a File or Blob.
// restore(state, session)   shows a project in place of the current one and may be async. `await session.file(id)` returns
//                 a stored file or null, and session.link(source, id) says that it is the content of `source`.
//                 After each await: when session.stopped is true, the user has opened something else.
// title(state)    names the project for the list of earlier projects, or returns '' when it is not worth keeping.
// keep()          sources whose files must stay although the project does not name them, such as those that Undo needs
export function makeAutosaver(key, { host, capture, restore, title = () => 'Project', say = () => {}, keep = () => [] }) {
  ensureListeners();
  connect();
  const studio = key.slice(9), id = newId();
  const first = prepared.get(studio) || { slot: freeSlot(studio), state: null, note: '' };
  prepared.delete(studio);

  // `known` is the stored description as this tab knows it, `body` the state in it, `names` the ids of all files once
  // they were listed, `used` the ids that the description names, once this tab has stored one. `base` is the file of a
  // long description as { id, rest }. `entries` finds the file of a source, `written` the entry of a stored file. A file counts only while its entry carries the `home` of the project.
  const projectAt = slot => {
    const known = textOf(slot);
    const savedAt = parse(known)?.savedAt || 0;
    return { slot, known, over: known && !savedAt ? fingerprint(known) : undefined, home: {}, body: null, base: null, savedAt, leftAt: 0, leftBody: null, entries: new WeakMap(), written: new Map(), names: null, used: null, unused: '' };
  };
  let project = null;
  let isOpen = true;
  let isStopped = false; // by stopAutosave()
  let session = null; // while a project is being restored
  let restoring = false, unfinished = null; // the state whose restore has not ended
  let touched = false; // whether the user did something meanwhile
  let blank = null; // the state of an empty Studio
  let timer = null, earlyTimer = null, firstDirtyAt = 0;
  let jobs = [], current = null; // states to store that cannot be captured again, and the one that is being stored
  let running = Promise.resolve();

  const use = slot => {
    project = projectAt(slot);
    setMark(slot, id);
    try { sessionStorage.setItem(rememberKey(studio), slot); } catch { /* a reload opens the newest project then */ }
  };
  // Another tab has opened this project, stored something in its place or erased it.
  const isTaken = ({ slot, known }) => ![id, null].includes(markOf(slot)) || textOf(slot) !== known;
  // The state as it is now, or null when it is stored already.
  const take = () => {
    if (!isOpen || isStopped || restoring) return null;
    const files = new Set();
    const state = capture((kind, source, how) => {
      let entry = project.entries.get(source);
      if (!entry || entry.deleted || entry.home !== project.home) project.entries.set(source, entry = { id: `${project.slot}-${kind}-${newId()}`, home: project.home, stored: false });
      entry.how = how;
      files.add(entry);
      return entry.id;
    });
    const body = state ? JSON.stringify(state) : EMPTY, name = state && body !== blank ? shortTitle(title(state)) : '';
    if (body === project.body || (!name && project.known === null && !project.isNew)) return null;
    return { project, body, title: name, files: [...files], savedAt: Math.max(Date.now(), project.savedAt + 1) };
  };
  const describe = job => ({ savedAt: job.savedAt, title: job.title, text: describeAs(job.savedAt, job.title, job.body) });
  const stored = job => {
    Object.assign(job.project, { known: textOf(job.project.slot), body: job.body, savedAt: job.savedAt, used: new Set(job.files.map(entry => entry.id)) });
  };
  // Gives the project of this tab a slot of its own. What the other tab has stored stays as it is.
  const moveAway = job => {
    const { project: moved } = job, old = moved.slot;
    clearMark(old, id);
    // Version 1.1.0 has stored something there, without a time. The copy of what was there before must not come back.
    if (textOf(old) && !parse(textOf(old))?.savedAt) deleteLeft(old);
    const slot = freeSlot(studio), waiting = [...new Set([job, current, ...jobs])].filter(other => other?.project === moved);
    Object.assign(moved, { slot, known: textOf(slot), over: undefined, home: {}, body: null, base: null, leftAt: 0, leftBody: null, names: null, used: null, unused: '' });
    setMark(slot, id);
    for (const entry of new Set(waiting.flatMap(other => other.files))) {
      const fresh = `${slot}${entry.id.slice(old.length).replace(/-[^-]*$/, '')}-${newId()}`;
      for (const other of waiting) other.body = other.body.replaceAll(JSON.stringify(entry.id), JSON.stringify(fresh));
      Object.assign(entry, { id: fresh, home: moved.home, stored: false });
    }
    if (moved !== project || !isOpen) return;
    try { sessionStorage.setItem(rememberKey(studio), slot); } catch { /* see use() */ }
    say('Another tab has changed the saved project. This tab now saves its own copy.');
  };

  // Deletes the files of a project that `used` does not name. It ends as soon as something newer is stored.
  const deleteUnused = async (of, used, savedAt) => {
    of.names ||= new Set(await autosaveBlobIds(of.slot + '-'));
    const isOld = () => of.savedAt !== savedAt || of.leftAt > savedAt;
    const isNeeded = name => used.has(name) || (isOpen && of === project && keep().some(source => of.entries.get(source)?.id === name));
    const unused = [...of.names].filter(name => !used.has(name));
    // A file that only Undo needs stays, but the lasting copy has to say once that the project is without it.
    if (isOld() || (!of.leftBody && of.unused === unused.join() && unused.every(isNeeded))) return;
    await copyDescription(of.slot, of.over, isOld);
    if (isOld()) return;
    of.leftBody = null;
    of.unused = unused.filter(isNeeded).join();
    for (const name of [...of.names]) {
      if (isOld()) return;
      if (isNeeded(name) || !of.names.delete(name)) continue;
      const entry = of.written.get(name);
      if (entry) entry.deleted = true;
      of.written.delete(name);
      await autosaveBlobDelete(name);
    }
  };
  // Deletes the files that only Undo needed, for a project whose steps are gone: it was opened again, or left. What the
  // stored description names stays, also a file that the Studio could not read. Version 1.1.0 did not name its files.
  const tidy = async of => {
    if (!of.savedAt || of.leftAt > of.savedAt) return;
    const { savedAt } = of, names = await autosaveBlobIds(of.slot + '-');
    if (!names.length || isTaken(of)) return;
    const { inFile } = parse(of.known) || {}, text = of.known + (inFile ? wholeText(parse(of.known), await (await autosaveBlobGet(inFile)).text()) : '');
    const used = new Set(names.filter(name => text.includes(JSON.stringify(name))));
    if (used.size === names.length || of.savedAt !== savedAt || isTaken(of)) return;
    of.names = new Set(names);
    await deleteUnused(of, used, savedAt);
  };
  const tidyLater = of => { running = running.then(() => tidy(of)).catch(() => {}); };
  // Stores the missing files, or only those from disk. Returns false when the content of one has changed meanwhile.
  const storeFiles = async (job, fromDisk) => {
    const { project: of } = job;
    for (;;) {
      if (isTaken(of)) moveAway(job);
      const missing = job.files.find(entry => !entry.stored && (!fromDisk || entry.how.onDisk));
      if (!missing) return true;
      const blob = await missing.how.blob();
      if (!blob) return false;
      await cachedFile('put', fileName('autosave', missing.id), blob);
      missing.stored = true;
      of.written.set(missing.id, missing);
      of.names?.add(missing.id);
    }
  };
  // Returns false when the job was not stored.
  const store = async job => {
    const { project: of } = job;
    try {
      if (!await storeFiles(job)) return false;
      // A page that was hidden meanwhile has stored something newer.
      if (job.savedAt <= of.savedAt) return true;
      const inFile = await writeDescription(of.slot, describe(job), () => job.savedAt <= of.savedAt);
      if (inFile) of.names?.add(inFile);
      if (job.savedAt <= of.savedAt) return true;
      stored(job);
      of.base = inFile ? { id: inFile, rest: job.body } : null;
      if (inFile) of.used.add(inFile);
      await deleteUnused(of, of.used, job.savedAt);
      return true;
    } catch { return false; /* storage.js tells the user when storage is full */ }
  };
  const work = async () => {
    while (jobs.length) {
      current = jobs.shift();
      await store(current);
      if (current.project !== project) clearMark(current.project.slot, id);
      current = null;
    }
    const job = take();
    if (job) {
      current = job;
      // Content that changed while it was stored has started the timer again.
      await store(job);
      current = null;
    }
    // What leave() has stored needs no files of before.
    else if (project.used && !isTaken(project)) await deleteUnused(project, project.used, project.savedAt).catch(() => {});
    // Once the Studio is left, nobody can undo any more, so the files kept for Undo go too.
    if (!isOpen && project.used && !isTaken(project)) await deleteUnused(project, project.used, project.savedAt).catch(() => {});
  };
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    firstDirtyAt = 0;
    running = running.then(work, work);
    return running;
  };
  const schedule = () => {
    if (restoring || isStopped || !isOpen) return;
    connect();
    const now = Date.now();
    firstDirtyAt ||= now;
    clearTimeout(timer);
    // What was just begun is stored nowhere yet.
    const isBegun = project.body === null ? project.known === null : project.body === EMPTY;
    timer = setTimeout(flush, now - firstDirtyAt > LONGEST_DELAY ? 0 : isBegun ? FIRST_DELAY : DELAY);
    if (isBegun) connect().then(handOver);
    if (!NEEDS_EARLY) return;
    clearTimeout(earlyTimer);
    earlyTimer = setTimeout(leaveEarly, EARLY_DELAY, false);
  };
  // Once, and again when there are more files, because it reads every picture.
  const handOver = async () => {
    const files = take()?.files.length ?? -1;
    if (files <= (project.handedOver ?? -1)) return;
    project.handedOver = files;
    if (NEEDS_EARLY) await storeFromDisk();
    leave(BEGUN_BYTES, BEGUN_BYTES);
  };

  // What is not stored yet. The state of the open project is captured again.
  const unsaved = () => [...[current, ...jobs].filter(job => job && (job.project !== project || !isOpen || isStopped)), take()].filter(job => job && job.savedAt > job.project.savedAt);
  const missingBytes = (job, of = 'size') => job.files.reduce((sum, entry) => sum + (entry.stored ? 0 : entry.how[of] || 0), 0);
  // Stores it at once, except for more bytes than `most`, or than `mostOnDisk` in files from disk.
  const leave = (most, mostOnDisk = Infinity) => {
    for (const job of unsaved()) {
      const { project: of } = job;
      if (isTaken(of)) moveAway(job);
      if (job.body === of.leftBody && of.leftAt > of.savedAt) continue;
      const missing = job.files.filter(entry => !entry.stored), description = describe(job);
      if (!missing.length) {
        const put = text => text.length <= LARGE_STATE && saveText(keyOf(of.slot), text, true), { base } = of;
        // The file of the longer description before is no longer needed, so work() deletes it and nothing may build on it.
        if (put(description.text)) { stored(job); of.base = null; continue; }
        // Of a description that is in a file only the change.
        if (base && put(JSON.stringify({ savedAt: job.savedAt, projectTitle: job.title, inFile: base.id, change: changeBetween(base.rest, job.body) }))) {
          stored(job);
          of.used.add(base.id);
          continue;
        }
      }
      const bytes = missingBytes(job);
      if (!database || bytes > most || missingBytes(job, 'onDisk') > (takesFiles ? mostOnDisk : 0)) continue;
      try {
        writeLeft(of.slot, { ...description, over: of.over, files: missing.map(entry => ({ id: entry.id, ...entry.how.now() })) });
        Object.assign(of, { leftAt: job.savedAt, leftBody: job.body });
      } catch { /* the older project stays */ }
    }
  };

  const storeFromDisk = async () => {
    if (!unsaved().some(job => missingBytes(job, 'onDisk'))) return;
    running = running.then(async () => { for (const job of unsaved()) await storeFiles(job, true); }).catch(() => {});
    await running;
  };
  const leaveEarly = async rested => {
    await connect();
    if (timer !== null) await storeFromDisk();
    if (timer === null) return; // it was stored meanwhile, or is being stored
    if (!rested && unsaved().some(job => missingBytes(job) > BEGUN_BYTES)) { clearTimeout(earlyTimer); earlyTimer = setTimeout(leaveEarly, EARLY_REST, true); }
    else leave(LEAVING_BYTES);
  };

  // ---- Restoring, and more than one project
  const show = state => {
    const of = project;
    of.base = bases.get(state) || null;
    const own = session = {
      stopped: false,
      file: name => autosaveBlobGet(name).catch(() => null).then(file => file || null),
      link(source, name) {
        const entry = of.written.get(name) || { id: name, home: of.home, stored: true };
        of.entries.set(source, entry);
        of.written.set(name, entry);
      },
    };
    restoring = true;
    unfinished = state;
    touched = false;
    const end = failed => {
      if (own.stopped) return;
      if (failed) {
        // The project stays as it is, and the next edit does not replace it.
        change(freeSlot(studio));
        project.isNew = true;
        say('This project cannot be shown. It stays stored, and a new one was started.');
        showEarlier();
        return;
      }
      session = unfinished = null;
      restoring = false;
      // Without an edit the stored project stays as it is.
      const now = touched ? null : take();
      if (now) project.body = now.body; else if (touched) schedule();
      tidyLater(of);
      showEarlier();
    };
    let result = null;
    try { result = restore(state, own); } catch { return end(true); }
    return result?.then ? result.then(() => end(), () => end(true)) : end();
  };
  const interrupt = () => {
    if (!session) return;
    session.stopped = true;
    session = null;
  };
  // Leaves the current project stored as it is and goes on in another slot.
  const change = slot => {
    interrupt();
    const job = take(), old = project;
    if (job) jobs.push(job); else { clearMark(old.slot, id); tidyLater(old); }
    use(slot);
    restoring = false;
    unfinished = null;
    if (job) flush().then(showEarlier);
  };
  const startNew = () => {
    const job = restoring ? null : take();
    if (!restoring && !(job ? job.title : !isEmpty(parse(project.known)))) return;
    change(freeSlot(studio));
    project.isNew = true; // saved also while it is empty, so that the next visit does not start with the one before
    showEarlier();
    flush().then(showEarlier);
  };
  const openEarlier = async slot => {
    if (markOf(slot) === id) await running; // it was left a moment ago and is still being stored
    if (slot === project.slot) return;
    if (await inUse(slot)) { say('That project is open in another tab.'); showEarlier(); return; }
    const state = await readState(slot);
    if (!isOpen || slot === project.slot) return;
    if (!state) { say('That project cannot be read.'); return; }
    change(slot);
    const own = project;
    await show(state);
    if (own !== project || !isOpen) return;
    // The next visit starts with the project that was opened last.
    project.body = null;
    schedule();
  };
  const bar = document.createElement('div');
  bar.className = 'earlier-projects';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Earlier projects');
  bar.hidden = true;
  const earlier = async () => {
    await askAllMarks(studio);
    const found = [];
    for (const { slot, state, savedAt } of projectsOf(studio)) {
      if (slot === project.slot || isEmpty(state) || await inUse(slot)) continue;
      found.push({ slot, savedAt, closedAt: Number(localStorage.getItem(closedKey(slot))) || 0, name: state.projectTitle || (state.inFile ? '' : title(state)) || 'Project' });
    }
    return found;
  };
  let shown = 0, listed = '';
  const showEarlier = async () => {
    const own = ++shown, found = await earlier().catch(() => []);
    if (own !== shown || !isOpen) return;
    // The time when a project was last open counts, not only when it was last saved.
    const kept = [...found].sort((a, b) => Math.max(b.savedAt, b.closedAt) - Math.max(a.savedAt, a.closedAt)).slice(0, EARLIER);
    for (const project of found) if (!kept.includes(project)) await removeProject(project.slot);
    const list = found.filter(project => kept.includes(project)).map(({ slot, savedAt, name }) => ({ slot, savedAt, name }));
    if (!bar.isConnected) host.querySelector('[role=status]')?.after(bar);
    // The list is made again only when it changes, so that the focus stays on its buttons.
    if (listed === (listed = JSON.stringify(list))) return;
    const label = document.createElement('span');
    label.textContent = list.length < 2 ? 'Earlier project:' : list.length < EARLIER ? 'Earlier projects:' : `Earlier projects (the last ${EARLIER} are kept):`;
    bar.replaceChildren(label, ...list.map(({ slot, savedAt, name }) => {
      const item = document.createElement('span'), open = document.createElement('button'), remove = document.createElement('button');
      open.type = remove.type = 'button';
      open.className = 'text-button';
      open.textContent = 'Open ' + name;
      if (savedAt) open.title = 'Saved ' + new Date(savedAt).toLocaleString();
      open.addEventListener('click', () => openEarlier(slot));
      remove.className = 'icon-button';
      remove.setAttribute('aria-label', 'Delete the earlier project ' + name);
      remove.innerHTML = icon('trash', 14);
      remove.addEventListener('click', async () => {
        if (!confirm(`Delete the earlier project “${name}”? This cannot be undone.`)) return;
        if (!await inUse(slot)) await removeProject(slot);
        await showEarlier();
        (bar.querySelector('button') || host.querySelector('button'))?.focus();
      });
      item.append(open, remove);
      return item;
    }));
    bar.hidden = !list.length;
  };

  const saver = {
    id, studio, host, flush, leave, showEarlier,
    get slot() { return project.slot; },
    get isOpen() { return isOpen; },
    needsTime: () => unsaved().some(job => missingBytes(job) > LEAVING_BYTES || missingBytes(job, 'onDisk') > LEAVING_FILES || (!database && job.files.some(entry => !entry.stored)) || (!takesFiles && missingBytes(job, 'onDisk') > 0)),
    mark() { if (!markOf(project.slot)) setMark(project.slot, id); },
    unmark() { [project, ...jobs.map(job => job.project)].forEach(({ slot }) => clearMark(slot, id)); },
    discard() {
      jobs = [];
      clearTimeout(timer);
      timer = null;
      Object.assign(project, { known: textOf(project.slot), over: undefined, home: {}, names: null, used: null, unused: '', body: null, base: null }); // the files may be gone
      const job = take();
      if (job) project.body = job.body;
    },
    stop() {
      const job = take();
      isStopped = true;
      if (job) jobs.push(job);
      return flush();
    },
    close() {
      if (!isOpen) return;
      const job = take();
      interrupt();
      isOpen = false;
      if (job) jobs.push(job);
      flush().then(() => { clearMark(project.slot, id); savers.delete(saver); });
    },
  };
  use(first.slot);
  savers.add(saver);
  for (const type of ['input', 'change', 'click', 'pointerup', 'keyup', 'drop']) host.addEventListener(type, () => { touched = true; schedule(); });
  return {
    schedule,
    flush,
    close: saver.close,
    // Call it when the Studio is ready. Returns a promise when that takes time.
    restore() {
      if (!isOpen) return undefined;
      if (blank === null) { try { blank = JSON.stringify(capture(() => '')); } catch { blank = ''; } }
      if (first.note) say(first.note);
      if (!first.state || isEmpty(first.state)) { showEarlier(); return undefined; }
      return show(first.state);
    },
    // Stops a restore because the user opens something else. Nothing is saved until startNew(), resume() or keepWork().
    interrupt,
    // Restores again what interrupt() has stopped, for when nothing else was opened.
    resume: () => isOpen && unfinished && !session ? show(unfinished) : undefined,
    // For when nothing else was opened because the user has begun something after interrupt(). That becomes a new project.
    keepWork: () => { if (isOpen && unfinished && !session) startNew(); },
    // Call it right before something else takes the place of the whole project. What was there stays as an earlier project.
    startNew,
  };
}

// ---- Files of the projects
export const autosaveBlobGet = id => cachedFile('get', fileName('autosave', id));
export const autosaveBlobDelete = id => cachedFile('delete', fileName('autosave', id)).catch(() => {});
// The ids of the stored files that begin with the text.
export const autosaveBlobIds = async start => (await storedFiles({ profile: currentProfile(), kind: 'autosave' })).map(file => file.id).filter(id => id.startsWith(start));

// ---- How to store what a Studio holds: `how` in capture()
export const storedAs = file => ({ size: 0, onDisk: file.size, blob: async () => file, now: () => {
  const seen = describeFile(file);
  if (seen?.gone) throw new Error('The content of this file is gone.');
  return { data: file, seen };
} });
// For titles: 'a.mp4 and 2 more'
export const andMore = names => names.length > 1 ? `${names[0]} and ${names.length - 1} more` : names[0] || '';
const contents = new WeakMap();
// An object that stands for the pixels of a canvas. It is another one when they may have changed.
export function contentOf(canvas) {
  if (!contents.has(canvas)) contents.set(canvas, {});
  return contents.get(canvas);
}
// Takes every request for the context as a change. Reading counts as well: that costs one more file, but a change that
// nobody notices would be lost.
export function watchedCanvas(canvas) {
  const getContext = canvas.getContext;
  canvas.getContext = function (...values) { contents.delete(canvas); return getContext.apply(canvas, values); };
  return canvas;
}
// For an exact copy: it needs no file of its own.
export const sameContent = (copy, source) => { contents.set(copy, contentOf(source)); return copy; };
export function canvasFile(canvas) {
  const content = contentOf(canvas), { width, height } = canvas;
  return {
    size: width * height * 4,
    blob: async () => { const isSame = () => contentOf(canvas) === content; return isSame() ? toPng(canvas, isSame) : null; },
    now: () => ({ width, height, data: pixelsOf(canvas) }),
  };
}
// For an ImageBitmap
export function bitmapFile(bitmap) {
  const { width, height } = bitmap;
  const drawn = () => {
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width, height }).getContext('2d').drawImage(bitmap, 0, 0);
    return canvas;
  };
  return { size: width * height * 4, blob: () => toPng(drawn()), now: () => ({ width, height, data: pixelsOf(drawn()) }) };
}

// For text that is stored while the user types: calls `store` after a pause of 0.3 seconds and once a second while the
// typing goes on. What still waits is stored at once when the page is hidden, reloaded or closed, and by close().
export function saveSoon(store, pause = 300, longest = 1000) {
  let timer = null, since = 0;
  const flush = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    store();
  };
  const hidden = () => { if (document.visibilityState === 'hidden') flush(); };
  document.addEventListener('visibilitychange', hidden);
  addEventListener('pagehide', flush);
  return {
    later() {
      const now = Date.now();
      if (timer === null) since = now;
      clearTimeout(timer);
      timer = setTimeout(flush, Math.max(0, Math.min(pause, since + longest - now)));
    },
    flush,
    get waiting() { return timer !== null; },
    close() {
      flush();
      document.removeEventListener('visibilitychange', hidden);
      removeEventListener('pagehide', flush);
    },
  };
}
