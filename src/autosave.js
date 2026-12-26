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
// a page that closes leaves the description and the missing files in localStorage, under
// 'localkit-leaving:<profile>:<slot>', and the next page of LocalKit that is shown turns them into files, whatever tool it
// shows, because other tools need the room. localStorage has room for 5 MB, so larger content is handed over to the
// database as soon as it is there, and the browser asks before the page closes earlier than that. An iPhone asks nothing,
// so the page says there that it has to stay open, when that takes longer than a moment. Files from disk are not handed
// over there. They are stored as files at once, because Safari reads a file from the database through the entry that it had
// first, for as long as the page holds it. When the next visit stored such a file once more and deleted '<slot>-leaving',
// its content could not be read any more until the page was loaded again. Firefox ends a closing tab before the database
// has taken more than a little, so it uses localStorage as well, but it takes files from disk.
//
// Browsers write localStorage to disk some seconds later, so after a crash an older description is back, but deleted files
// stay deleted. That is why '<slot>-leaving' also gets a copy of the new description before files are deleted. The next
// visit takes what is newer.
//
// A tab that still runs version 1.1.0 stores its only project under the name of the Studio, whatever is there. An open Studio
// then saves its own project under another number. For one that nobody has open, '<slot>-leaving' also gets a copy of every
// description that is stored there, and the next visit makes a project of its own out of it.
//
// An open Studio marks its slot under 'localkit-open:<profile>:<slot>', so that another tab leaves that project alone.
// 'localkit-closed:<profile>:<slot>' is the time when the project was last open. A tab that stands still does not answer, and
// another one takes over its project. 'localkit-held:…' says that it may still need the files (src/storage.js).
import { icon } from './icons.js';
import { describeFile, fitsDescription } from './shared/changed-files.js';
import { pngOf } from './shared/png.js';
import { NEVER_ASKS, sayKeepOpen } from './shared/leaving.js';
import { usablePart } from './shared/stored.js';
import { showRows } from './shared/studio.js';
import { changeBetween, describeAs, restOf, studioFiles, wholeText, withChanges } from './shared/studio-files.js';
import { characters } from './shared/words.js';
import { cachedFile, currentProfile, DELETED_NOTE, deleteFiles, deleteUnheld, fileInfo, fileName, fingerprint, fullKey, givenUpWithPage, heldKey, heldNotes, isStorageFull, LEAVING, leftKeys, listProfiles, openFiles, profileKeys, saveText, splitKey, storedFiles, takesBlobs, waitsForTab } from './storage.js';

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
// The browser that needs a change early (see above), and the least time between two of them. More than BEGUN_BYTES take about
// 0.1 seconds, so they wait until the user has rested for longer, and the next brush stroke is not held up.
const NEEDS_EARLY = 'GestureEvent' in globalThis, EARLY_DELAY = 100, EARLY_REST = 500;
const IS_FIREFOX = 'mozInnerScreenX' in globalThis;
// Browsers whose database does not get much from a closing page.
const KEEPS_LITTLE = NEEDS_EARLY || IS_FIREFOX;
// Bytes of files that a closing page leaves in localStorage, which counts one for each character up to U+00FF, and what stays
// free there for the texts that other parts of the page store at the same moment. Packing a picture takes about 0.1 seconds
// for a million pixels, and in Safari three times as long.
const HERE_BYTES = 5 * 1024 ** 2, HERE_FREE = 300000, HERE_PIXELS = 32 * 1024 ** 2;
// The same before the browser can ask, because Firefox closes the tab without a question when that takes a second. After
// Cmd+Q, Safari sends the page nothing but `beforeunload`, and waits less than 0.1 seconds for the answer.
const ASK_PIXELS = (NEEDS_EARLY ? 1 : 10) * 1024 ** 2;
// How long the files of a tab that neither answers nor has closed are kept. After a power failure nobody can tell it from one
// that stands still.
const HELD_FOR = 7 * 24 * 3600 * 1000;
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
const setMark = (slot, id, profile) => { try { localStorage.setItem(markKey(slot, profile), id); } catch { /* no room: the stored text shows a change by another tab */ } };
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
let lookUntil = 0; // see ensureListeners()
// Whether a Studio shows this project now. A mark can be left over from a tab that crashed, so its owner is asked.
async function inUse(slot, profile) {
  const holder = markOf(slot, profile);
  if (!holder) return false;
  if ([...savers].some(saver => saver.id === holder)) return true;
  const answered = await answerOf(holder);
  if (!answered) { clearMark(slot, holder, profile); lookUntil = Date.now() + 30000; }
  return answered;
}
// A browser that is ended by force, as phones do it, leaves marks also where nothing is stored.
const askAllMarks = studio => {
  const start = markKey('');
  return Promise.all(leftKeys(start).filter(key => studioOf(key.slice(start.length)) === studio).map(key => inUse(key.slice(start.length))));
};
// Slots of projects whose last state could not be taken over, with the reason: NO_ROOM, or '' for one that may be gone next time.
const waitingSlots = new Map();
function freeSlot(studio, profile) {
  for (let number = 1; ; number++) {
    const slot = studio + (number > 1 ? number : '');
    if (!markOf(slot, profile) && isEmpty(parse(textOf(slot, profile))) && !waitingSlots.has(slot)) return slot;
  }
}

// Deletes files that were kept for tabs which are gone. `isAll` counts every tab that does not answer as gone. Without it, one
// that may only stand still has more time, unless it was the page before this one in the same tab.
const ownList = 'localkit-studios';
let before = [];
try { before = (sessionStorage.getItem(ownList) || '').split(' '); } catch { /* storage is blocked */ }
const noteOwn = () => { try { sessionStorage.setItem(ownList, [...savers].map(saver => saver.id).join(' ')); } catch { /* no room */ } };
export async function releaseFiles(isAll = false) {
  const own = new Set([...savers].map(saver => saver.id));
  await Promise.all(heldNotes().filter(({ holder, until }) => !own.has(holder) && (isAll || before.includes(holder) || until < Date.now() - HELD_FOR))
    .map(async ({ key, holder }) => { if (!await answerOf(holder)) localStorage.removeItem(key); }));
  await deleteUnheld();
}
// When the storage is full, the files that only wait for a tab which does not answer make room.
async function putFile(id, file, quiet, profile) {
  const name = fileName('autosave', id, profile);
  if (waitsForTab()) try { return await cachedFile('put', name, file, true); } catch (error) { if (isStorageFull(error)) await releaseFiles(true); }
  return cachedFile('put', name, file, quiet);
}
// Call it when the user has deleted files. Those that another tab has open go when it closes. About one of a hundred closing tabs in
// Firefox cannot take back its note any more, so there the tabs are asked again and again.
const ASK_AGAIN = 4000;
let isAsking = false;
export function deleteWhenClosed() {
  if (!IS_FIREFOX || !waitsForTab()) return;
  try { localStorage.setItem(DELETED_NOTE, 'now'); } catch { return; }
  askAgain();
}
function askAgain() {
  if (isAsking) return;
  isAsking = true;
  setTimeout(async () => {
    await releaseFiles(true);
    isAsking = false;
    if (waitsForTab()) askAgain();
  }, ASK_AGAIN);
}
try { if (localStorage.getItem(DELETED_NOTE) === 'now') askAgain(); } catch { /* storage is blocked */ }
// At the start of a page, where most have nothing to delete.
if (waitsForTab()) setTimeout(releaseFiles, 2000);
globalThis.addEventListener?.('storage', ({ key, newValue }) => { if (key?.startsWith('localkit-held:') && newValue === null && waitsForTab()) void deleteUnheld(); });

// ---- What a closing page leaves in localStorage: a record { savedAt, title, over, text, files } as JSON, a line break, and the content
// of the files, one character for each byte. files: [{ id, type, at: [start, end] }], or { id } for one that is in '<slot>-leaving'.
const hereKey = (slot, profile = currentProfile()) => `${LEAVING}${profile}:${slot}`;
const dropHere = (slot, profile) => { try { localStorage.removeItem(hereKey(slot, profile)); } catch { /* storage is blocked */ } };
function readHere(slot, profile) {
  try {
    const all = localStorage.getItem(hereKey(slot, profile)), end = all.indexOf('\n');
    return { ...JSON.parse(all.slice(0, end)), contents: all.slice(end + 1) };
  } catch { return null; }
}
// Returns false when there is no room. What was there stays then.
function writeHere(slot, { contents, ...record }, profile) {
  // One character above U+00FF would double the size of all.
  const head = JSON.stringify(record), all = (contents ? head.replace(/[^\0-\xff]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0')) : head) + '\n' + contents;
  try {
    if (all.length > HERE_FREE / 3) localStorage.setItem('localkit-room', ' '.repeat(HERE_FREE));
    localStorage.setItem(hereKey(slot, profile), all);
    return true;
  } catch { return false; } finally { try { localStorage.removeItem('localkit-room'); } catch { /* storage is blocked */ } }
}
const charactersOf = bytes => {
  let text = '';
  for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode.apply(null, bytes.subarray(at, at + 32768));
  return text;
};
const bytesIn = text => Uint8Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
// A page cannot wait for the content of a file from disk while it closes, so small ones are read as soon as they are there.
const readAhead = new WeakMap(); // File -> its content as characters, or '' until it was read
function readSoon(files) {
  if (files.reduce((sum, file) => sum + file.size, 0) > HERE_BYTES) return;
  for (const file of files) {
    if (readAhead.has(file)) continue;
    readAhead.set(file, '');
    file.arrayBuffer().then(data => { if (readAhead.has(file)) readAhead.set(file, charactersOf(new Uint8Array(data))); }).catch(() => {});
  }
}
function contentNow({ size, file, png, now }) {
  if (file) return file.size ? readAhead.get(file) && { type: file.type, contents: readAhead.get(file) } : { type: file.type, contents: '' };
  if (!png && size > HERE_BYTES) return null;
  if (png) return { type: 'image/png', contents: atob(png().split(',')[1]) };
  const { data, type } = now();
  return { type, contents: charactersOf(new Uint8Array(data.buffer || data, data.byteOffset || 0, data.byteLength)) };
}

// ---- '<slot>-leaving': a record with a description and a list of files, and '<slot>-leaving-<n>' with the content in parts.
// `by` is the id of the Studio that has left it. `over` is the fingerprint of a description of version 1.1.0 that it takes the
// place of. Those have no time.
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
    const transaction = database.transaction('files', ['delete', 'put'].includes(action) ? 'readwrite' : 'readonly');
    const request = transaction.objectStore('files')[action](...values);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
    transaction.commit?.();
  });
}
const deleteLeft = async (slot, profile) => { try { await records('delete', leftRange(fileName('autosave', leavingId(slot), profile))); } catch { /* there is no database */ } };
// Returns when the copy is on the disk. Without a database, or without room, everything goes on without it.
async function copyDescription(slot, over, isOld = () => false, profile = currentProfile(), durability = 'strict') {
  await connect();
  const text = textOf(slot, profile), { savedAt, projectTitle: title } = parse(text) || {};
  if (!savedAt || !database || isOld()) return;
  try {
    const transaction = writeLeft(slot, { savedAt, title, over, text, files: [] }, { durability }, profile);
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
// Notes that this tab moves the record, so that no other one does it too. When the page is left meanwhile, the record is still
// there, and the note counts no longer than it takes to move one.
const CLAIMED_FOR = 60000, claimOf = name => name + '-claim';
async function claim(name, { savedAt }, isHere) {
  await connect();
  if (!database) return true;
  return new Promise((resolve, reject) => {
    const transaction = givenUpWithPage(database.transaction('files', 'readwrite')), store = transaction.objectStore('files'), record = store.get(name), claimed = store.get(claimOf(name));
    let isMine = false;
    claimed.onsuccess = () => {
      const other = claimed.result, now = Date.now();
      isMine = (isHere || record.result?.savedAt === savedAt) && !(other?.savedAt === savedAt && now - other.time < CLAIMED_FOR);
      if (isMine) store.put({ savedAt, time: now }, claimOf(name));
    };
    transaction.oncomplete = () => resolve(isMine);
    transaction.onabort = () => reject(transaction.error);
  });
}
// A description without its time and the names of its files, which differ when a project was only stored in another slot.
const workOf = (slot, text) => { const { savedAt, ...state } = parse(text); return JSON.stringify(state).replace(new RegExp(`"${slot}(-[^"]*)?-[^"-]*"`, 'g'), '"$1"'); };
// Makes a project of its own out of a record whose slot version 1.1.0 has taken. Its files get new names, because those of a
// slot go with the project there. Returns false when another tab does it.
async function moveRecord(slot, record, { here, blobOf, textIn }, profile) {
  const name = fileName('autosave', leavingId(slot), profile), isHere = record === here;
  if (!await claim(name, record, isHere)) return false;
  if (isHere && readHere(slot, profile)?.savedAt !== record.savedAt) { await records('delete', claimOf(name)).catch(() => {}); return false; }
  const get = id => cachedFile('get', fileName('autosave', id, profile)), mark = newId();
  const drop = async () => { if (isHere) dropHere(slot, profile); else await records('delete', name); return true; };
  let target = null;
  try {
    let text = await textIn(record);
    const { inFile } = parse(text);
    if (inFile) {
      const file = await get(inFile);
      if (!file) throw new LostFile('A file is missing.');
      text = wholeText(parse(text), await file.text());
    }
    if (!parse(text)) throw new LostFile('This description cannot be read.');
    // The tab that had it open has stored it in another slot already, and was closed before this copy was deleted.
    const others = profileKeys(profile).map(key => splitKey(key).name).filter(key => key.startsWith('autosave-')).map(key => key.slice(9)).filter(other => other !== slot && studioOf(other) === studioOf(slot) && parse(textOf(other, profile))?.savedAt);
    for (const other of others) {
      const there = parse(textOf(other, profile)), file = there.inFile && await get(there.inFile);
      if (there.inFile && !file) continue;
      if (workOf(other, file ? wholeText(there, await file.text()) : JSON.stringify(there)) === workOf(slot, text)) return await drop();
    }
    target = freeSlot(studioOf(slot), profile);
    setMark(target, mark, profile);
    const waiting = new Map(record.files.map(file => [file.id, file]));
    const names = new Set([...(await storedFiles({ profile, kind: 'autosave' })).map(({ id }) => id), ...waiting.keys()]);
    for (const id of names) {
      if (!id.startsWith(slot + '-') || !text.includes(JSON.stringify(id))) continue;
      const file = waiting.has(id) ? await blobOf(waiting.get(id)) : await get(id), fresh = freshId(id, slot, target);
      if (file) await putFile(fresh, file, true, profile);
      text = text.replaceAll(JSON.stringify(id), JSON.stringify(fresh));
    }
    await writeDescription(target, { ...record, text }, undefined, profile);
    // What version 1.1.0 has stored is the later one of the two, and the next visit starts with it.
    const state = parse(textOf(slot, profile));
    if (state && !state.savedAt) saveText(keyOf(slot), JSON.stringify({ savedAt: record.savedAt + 1, ...state }), true, profile);
    return await drop();
  } finally {
    if (target) clearMark(target, mark, profile);
    if (database) await records('delete', claimOf(name)).catch(() => {});
  }
}
// One after the other for each project, in all tabs where the browser has locks, and otherwise in this one. Another tab that has
// the lock and stands still must not hold up this one for ever.
const turns = new Map(), LOCK_WAIT = 20000;
function inTurn(name, act) {
  let isStarted = false;
  const run = () => { isStarted = true; return act(); };
  const locked = async () => {
    if (!navigator.locks?.request) return run();
    try { return await navigator.locks.request(name, { signal: AbortSignal.timeout(LOCK_WAIT) }, run); } catch (error) { if (isStarted) throw error; return run(); }
  };
  const turn = (turns.get(name) || Promise.resolve()).then(locked);
  turns.set(name, turn.catch(() => {}));
  return turn;
}
// Returns the reason when something newer waits for the next visit. `onProgress` gets the number of files that are stored and of all. Another tab can do the same without locks, finish first, and
// go on with the project. Its mark says so, and then everything stays as that tab has it.
const takeOver = (slot, onProgress = () => {}, profile = currentProfile()) => inTurn(hereKey(slot, profile), () => takeOverNow(slot, onProgress, profile));
async function takeOverNow(slot, onProgress, profile) {
  const isOpened = () => Boolean(markOf(slot, profile));
  if (isOpened()) return;
  const left = await readLeft(slot, profile), { here, inDatabase, blobOf, textIn } = left;
  let isMoved = false;
  const waitingRecords = [here, inDatabase].filter(Boolean).sort((a, b) => b.savedAt - a.savedAt), tried = new Set();
  for (let record = waitingRecords.shift(); record; record = waitingRecords.shift()) {
    const old = textOf(slot, profile), isLost = !isMoved && old && !parse(old)?.savedAt && record.title;
    if (!isNewer(record, old) && !isLost) continue;
    try {
      if (!isNewer(record, old)) {
        if (!await moveRecord(slot, record, left, profile)) return;
        isMoved = true;
        continue;
      }
      const waiting = [...record.files], count = waiting.length;
      let done = 0;
      await Promise.all(Array.from({ length: 6 }, async () => {
        for (let next = waiting.shift(); next; next = waiting.shift()) {
          await putFile(next.id, await blobOf(next), true, profile);
          onProgress(++done, count);
        }
      }));
      const text = await textIn(record);
      if (isOpened()) return;
      if (!isNewer(record, textOf(slot, profile))) continue;
      // The description may need the room that the files have taken.
      if (record === here && here.contents) writeHere(slot, { ...here, files: [], contents: '' }, profile);
      await writeDescription(slot, { ...record, text }, undefined, profile);
    } catch (error) {
      // There may be room at the next visit.
      if (isNoRoom(error)) return NO_ROOM;
      // While a page is left, Safari can read nothing any more, as if the files were lost. Such a page does not come to the
      // second try. The browser may also have refused only once.
      if (!tried.has(record)) { tried.add(record); waitingRecords.unshift(record); await pause(); continue; }
      // When a file is lost, the older project stays.
      if (!hasLostFile(error)) return '';
    }
  }
  if (here && readHere(slot, profile)?.savedAt === here.savedAt) dropHere(slot, profile);
  if (isOpened()) return;
  if (!inDatabase || (inDatabase.savedAt === (parse(textOf(slot, profile))?.savedAt || 0) && !inDatabase.files.length)) return;
  await (parse(textOf(slot, profile))?.savedAt ? copyDescription(slot, inDatabase.over, isOpened, profile) : deleteLeft(slot, profile));
}
// What a closing page has left cannot be put together any more. A file from disk may have changed since.
class LostFile extends Error {}
const pause = () => new Promise(resolve => { setTimeout(resolve, 700); });
const hasLostFile = error => error instanceof LostFile || ['NotReadableError', 'NotFoundError', 'UnreadableFile'].includes(error?.name);
const isNoRoom = error => isStorageFull(error) || error?.name === 'NoFileStorage' || error?.message === NO_ROOM;
// Both records of a slot, with blobOf(file) and textIn(record) for what they hold.
async function readLeft(slot, profile = currentProfile()) {
  const inDatabase = await recordOf(slot, profile), here = readHere(slot, profile), name = fileName('autosave', leavingId(slot), profile);
  const contentOfParts = async ([first, end]) => {
    const parts = first === end ? [] : await records('getAll', IDBKeyRange.bound(partName(name, first), partName(name, end - 1)));
    // Another tab that does the same has finished.
    if (parts.length !== end - first) throw new LostFile('A part is missing.');
    return parts.map(part => part.data);
  };
  const blobOf = async ({ id, type, width, height, data, parts, at, seen }) => {
    if (at) return new Blob([bytesIn(here.contents.slice(...at))], { type });
    if (!data && !parts) {
      const other = inDatabase?.files.find(file => file.id === id), stored = other ? await blobOf(other) : await cachedFile('get', fileName('autosave', id, profile));
      if (!stored) throw new LostFile('A file is missing.');
      return stored;
    }
    if (data && !await fitsDescription(data, seen)) throw new LostFile('This file has changed since it was chosen.');
    const file = data || new Blob(await contentOfParts(parts), { type });
    return width ? pictureFile(width, height, await file.arrayBuffer()) : file;
  };
  return { here, inDatabase, blobOf, textIn: async record => record === here ? here.text : (await contentOfParts(record.text)).join('') };
}
// A busy tab may not have answered in time, so that another one has opened its project, and then it closed and left its last
// state. That becomes a project of its own. The tab that has the project now takes care of it.
const giveOwnSlot = slot => inTurn(hereKey(slot), () => giveOwnSlotNow(slot));
async function giveOwnSlotNow(slot) {
  const saver = [...savers].find(({ id }) => id === markOf(slot));
  if (!saver) return;
  const { here, inDatabase, blobOf, textIn } = await readLeft(slot), given = new Set();
  for (const record of [here, inDatabase].filter(Boolean).sort((a, b) => b.savedAt - a.savedAt)) {
    if (!record.by || record.by === saver.id || await answerOf(record.by)) continue;
    const drop = async () => {
      if (record === here) dropHere(slot);
      else if ((await recordOf(slot))?.by === record.by) await deleteLeft(slot);
    };
    // An older state of the same tab, or one that is stored already
    if (given.has(record.by) || record.savedAt === parse(textOf(slot))?.savedAt) { await drop(); continue; }
    const to = freeSlot(studioOf(slot));
    setMark(to, saver.id);
    try {
      let text = await textIn(record);
      const left = new Map(record.files.map(file => [file.id, file]));
      for (const id of new Set([...left.keys(), ...studioFiles(slot, parse(text)).files])) {
        // One that is stored already can be lost, as in every project.
        const file = left.has(id) ? await blobOf(left.get(id)) : await cachedFile('get', fileName('autosave', id)).catch(() => null), fresh = freshId(id, slot, to);
        if (!file) continue;
        await putFile(fresh, file, true);
        text = text.replaceAll(JSON.stringify(id), JSON.stringify(fresh));
      }
      await writeDescription(to, { ...record, text });
      given.add(record.by);
      saver.say('A tab that has just closed had newer changes of this project. They are listed as an earlier project.');
    } catch (error) {
      if (isNoRoom(error) || !hasLostFile(error)) return;
      await pause(); // as in takeOverNow()
    } finally { clearMark(to, saver.id); }
    await drop();
  }
}
const freshId = (id, from, to) => `${to}${id.slice(from.length).replace(/-[^-]*$/, '')}-${newId()}`;
const recordOf = (slot, profile) => records('get', fileName('autosave', leavingId(slot), profile)).then(record => record || null, () => null);
// What a page has left of a project that is newer than the stored one, or undefined
const newerLeft = async (slot, profile) => [readHere(slot, profile), await recordOf(slot, profile)].find(record => record && isNewer(record, textOf(slot, profile)));
// Of one Studio, or of all. A backup holds every profile, so finishAutosaves() does it for all `profiles`.
async function takeOverLeft(studio, onProgress, profiles = [currentProfile()]) {
  const names = await records('getAllKeys').catch(() => []), found = new Map();
  for (const { profile, kind, id } of names.map(name => fileInfo(String(name)))) {
    const slot = id.slice(0, -leavingId('').length);
    if (kind === 'autosave' && id === leavingId(slot)) found.set(hereKey(slot, profile), { slot, profile });
  }
  for (const key of leftKeys(LEAVING)) { const [, profile, slot] = key.split(':'); found.set(key, { slot, profile }); }
  const waiting = [...found.values()].filter(({ slot, profile }) => profiles.includes(profile) && (!studio || studioOf(slot) === studio));
  for (const { slot, profile } of waiting) {
    if (await inUse(slot, profile)) { if (profile === currentProfile()) await giveOwnSlot(slot); continue; }
    const problem = await takeOver(slot, onProgress, profile);
    if (profile !== currentProfile()) continue;
    if (await newerLeft(slot, profile) && !markOf(slot)) waitingSlots.set(slot, problem || ''); else waitingSlots.delete(slot);
  }
  return waiting;
}

// What a page has left takes the room of everything else in localStorage, so every page of LocalKit stores it as usual, also when
// nobody opens a Studio. Not every browser tells the other tabs what a closing one has stored, so they look when they are shown.
let looking = null;
function takeOverSoon() {
  if (looking !== null || !leftKeys(LEAVING).length) return;
  looking = setTimeout(() => {
    looking = null;
    takeOverLeft(undefined, undefined, listProfiles()).then(() => savers.forEach(saver => saver.showEarlier()), () => {});
  }, 1000);
}
globalThis.addEventListener?.('storage', ({ key }) => { if (/^localkit-(open|leaving):/.test(key || '')) takeOverSoon(); });
globalThis.document?.addEventListener?.('visibilitychange', () => { if (document.visibilityState === 'visible') takeOverSoon(); });
takeOverSoon();

const NO_ROOM = 'No room.';
// Stores { savedAt, title, text } and returns the id of the file that holds the text, if there is one. Throws when there
// is no room; saveText() tells the user. When `isOld` says that something newer was stored meanwhile, that stays.
async function writeDescription(slot, { savedAt, title, text }, isOld = () => false, profile = currentProfile()) {
  if (text.length <= LARGE_STATE && saveText(keyOf(slot), text, true, profile)) return null;
  const id = `${slot}-state-${newId()}`;
  const stored = await putFile(id, new Blob([text], { type: 'application/json' }), true, profile).then(() => true, () => false);
  if (isOld()) return stored ? id : null;
  if (!saveText(keyOf(slot), stored ? JSON.stringify({ savedAt, projectTitle: title, inFile: id }) : text, false, profile)) throw new Error(NO_ROOM);
  return stored ? id : null;
}

// ---- Events of the page
let listening = false;
let isPressed = false; // whether a mouse button, a finger or a pen is down, in browsers that need changes early
function ensureListeners() {
  if (listening) return;
  listening = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    savers.forEach(saver => saver.leave(LEAVING_BYTES));
    savers.forEach(saver => saver.flush());
  });
  // These events go to the window only.
  addEventListener('pagehide', event => {
    savers.forEach(saver => { saver.leave(LEAVING_MOST); saver.unmark(); });
    // A page that the browser keeps for the Back button still needs its files.
    if (event?.persisted) try { sessionStorage.removeItem(ownList); } catch { /* storage is blocked */ }
    else savers.forEach(saver => saver.release());
    waitForWriting();
  });
  addEventListener('pageshow', ({ persisted }) => { if (persisted) { savers.forEach(saver => saver.mark()); noteOwn(); } });
  if (NEEDS_EARLY) for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) addEventListener(type, ({ buttons }) => {
    const before = isPressed;
    isPressed = type === 'pointerdown' || type === 'pointermove' && isPressed && buttons > 0;
    // The Studio hears of this event only after it.
    if (before && !isPressed) setTimeout(() => savers.forEach(saver => saver.pointerIsUp()));
  }, { capture: true, passive: true });
  addEventListener('beforeunload', event => {
    if ([...savers].some(saver => saver.needsTime())) event.preventDefault();
    else savers.forEach(saver => saver.leave(LEAVING_BYTES));
  });
  void releaseFiles();
  const takeLate = async () => {
    if (!savers.size || !leftKeys(LEAVING).length) return;
    await takeOverLeft(); // of a tab that was closed
    savers.forEach(saver => saver.showEarlier());
  };
  // A busy tab that did not answer can still close and leave its last state. Firefox sends no event for that.
  setInterval(() => { if (Date.now() < lookUntil) void takeLate(); }, 1500).unref?.();
  let timer = null;
  addEventListener('storage', ({ key }) => {
    if (!/^localkit(-open:|-held:|-leaving:|:.*autosave-)/.test(key || '')) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!savers.size) return;
      savers.forEach(saver => saver.keepOwn());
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
    const record = await newerLeft(slot, profile);
    if (record) late.push({ slot, profile, title: record.title || '' });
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
  // What a tab left while it closed can reach this one later than its mark goes. As long as the mark is there, the tab is asked.
  await askAllMarks(studio);
  await takeOverLeft(studio, (done, count) => { if (Date.now() - started > 700 && done < count) say(`Storing what was open when you left: ${done} of ${count} files…`); });
  const projects = projectsOf(studio), own = remembered(studio);
  let project = projects.find(({ slot }) => slot === own);
  if (!project || await inUse(own)) [project] = projects;
  let state = null, note = '';
  if (project && await inUse(project.slot)) [project, note] = [null, 'Your last project is open in another tab. This tab starts a new one, and both are saved.'];
  // An edit of the older state would take the place of the newer one.
  else if (project ? waitingSlots.has(project.slot) : [...waitingSlots.keys()].some(slot => studioOf(slot) === studio)) [project, note] = [null, ([...waitingSlots].some(([slot, reason]) => reason && studioOf(slot) === studio) ? 'There is no room to bring back the last changes of your project. Delete something in Settings, then open this Studio again.' : 'The last changes of your project are still stored, but could not be brought back now. Reload the page to try again.') + ' This is a new project.'];
  else if (project && !isEmpty(project.state)) {
    state = await readState(project.slot);
    if (!state) [project, note] = [null, 'Your last project cannot be read. This is a new one.'];
  }
  prepared.set(studio, { slot: project?.slot || freeSlot(studio), state, note });
}

// The saver of a Studio. `host` is its element, `say` shows a message.
//
// capture(file, isRestoring)   returns the project as plain data, or null when there is none. It must not wait for anything.
//                 file(kind, source, how) returns the id for a file of the project. `source` is the object that holds the
//                 content, such as a File or what contentOf() returns; it has to be another object when the content is new.
//                 `how` says how to store it: blob() returns a promise for a Blob, or for null when the content has
//                 changed meanwhile. now() returns { data, type } or { width, height, data } at once, for a page that closes.
//                 `size` is the number of bytes that now() takes from memory, `onDisk` those in a File or Blob, which is `file`.
//                 For a picture, png() returns it as a data URL at once.
//                 `isRestoring` is true while the files of a stored project are still being read. Then it returns what the Studio
//                 has of the project already, and what the user changes in that is stored with the rest of it when the page closes.
// restore(state, session)   shows a project in place of the current one and may be async. `await session.file(id)` returns
//                 a stored file or null, and session.link(source, id) says that it is the content of `source`.
//                 After each await: when session.stopped is true, the user has opened something else. A Studio that goes on after
//                 the whole project is there sets session.isWhole.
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
  // long description as { id, rest }. `leftAt` and `leftBody` are what '<slot>-leaving' has, `isLeft` says that it is on the disk,
  // with the content of `leftFiles`. `hereAt` and `hereBody` are what is in localStorage. `heldBefore` are the slots that the project
  // had before. `entries` finds the file of a source, `written` the entry of a stored file. A file counts only while its entry
  // carries the `home` of the project.
  const projectAt = slot => {
    const known = textOf(slot);
    const savedAt = parse(known)?.savedAt || 0;
    return { slot, known, over: known && !savedAt ? fingerprint(known) : undefined, home: {}, body: null, base: null, savedAt, leftAt: 0, leftBody: null, isLeft: false, leftFiles: new Set(), hereAt: 0, hereBody: null, heldBefore: [], entries: new WeakMap(), written: new Map(), names: null, used: null, unused: '' };
  };
  let project = null;
  let isOpen = true;
  let isAtRisk = false; // where the browser never asks: a page that closes now would lose something
  const endSaying = sayKeepOpen(() => isAtRisk);
  let isStopped = false; // by stopAutosave()
  let session = null; // while a project is being restored
  let restoring = false, unfinished = null; // the state whose restore has not ended
  let begun = null; // what the Studio had of it at the start, while its files are still being read
  let touched = false; // whether the user did something meanwhile
  let blank = null; // the state of an empty Studio
  let timer = null, earlyTimer = null, restTimer = null, lastEarly = 0, waitsForPointer = false, firstDirtyAt = 0;
  let jobs = [], current = null; // states to store that cannot be captured again, and the one that is being stored
  let running = Promise.resolve();

  // Notes that this Studio has the project now, and later that it needs only the files of those that it still stores.
  const holding = new Set();
  const hold = slot => { holding.add(slot); try { localStorage.setItem(heldKey(slot, id), Date.now()); } catch { /* no room */ } };
  const release = (needed = []) => {
    const slots = new Set(needed.flatMap(of => [of.slot, ...of.heldBefore])), left = [...holding].filter(slot => !slots.has(slot));
    for (const slot of left) { holding.delete(slot); try { localStorage.removeItem(heldKey(slot, id)); } catch { /* storage is blocked */ } }
    return left.length > 0;
  };
  const releaseOthers = () => { if (release([project, ...[current, ...jobs].filter(Boolean).map(job => job.project)])) void deleteUnheld(); };
  const use = slot => {
    project = projectAt(slot);
    setMark(slot, id);
    hold(slot);
    try { sessionStorage.setItem(rememberKey(studio), slot); } catch { /* a reload opens the newest project then */ }
  };
  // Another tab has opened this project, stored something in its place or erased it.
  const isTaken = of => {
    const text = textOf(of.slot);
    if (![id, null].includes(markOf(of.slot))) return true;
    if (text === of.known) return false;
    // Unless it is what this tab has left itself, before the browser let it stand still.
    const { savedAt, inFile } = parse(text) || {}, body = savedAt && { [of.leftAt]: of.leftBody, [of.hereAt]: of.hereBody }[savedAt];
    if (!body || (!inFile && restOf(text) !== body)) return true;
    forgetHere(of);
    Object.assign(of, { known: text, body, base: null, savedAt, names: null, used: null });
    return false;
  };
  // The state as it is now, or null when it is stored already. As long as the project is being restored, there is one only when
  // it is left: the stored state with what the user has changed since.
  const take = (isLeft = false) => {
    if (!isOpen || isStopped) return null;
    if (restoring && !(isLeft && session && touched && (begun || session.isWhole) && !isTaken(project))) return null;
    const files = new Set();
    let state = capture((kind, source, how) => {
      let entry = project.entries.get(source);
      if (!entry || entry.deleted || entry.home !== project.home) project.entries.set(source, entry = { id: `${project.slot}-${kind}-${newId()}`, home: project.home, stored: false });
      entry.how = how;
      files.add(entry);
      return entry.id;
    }, restoring);
    if (restoring && !session.isWhole) {
      const { savedAt, projectTitle, ...whole } = unfinished, changed = state && withChanges(whole, begun, state);
      if (!changed || changed === whole) return null;
      state = changed;
      // Those that the Studio has not read yet belong to it as well.
      const named = new Set([...files].map(entry => entry.id));
      for (const id of studioFiles(project.slot, state).files) if (!named.has(id)) {
        const entry = project.written.get(id) || { id, home: project.home, stored: true };
        entry.how ||= { blob: () => autosaveBlobGet(id) };
        project.written.set(id, entry);
        files.add(entry);
      }
    }
    const body = state ? JSON.stringify(state) : EMPTY, name = state && body !== blank ? shortTitle(title(state)) : '';
    // What was handed over and undone since then has to be stored without it, or the next visit would bring it back.
    if (!hasNewer(project) && (body === project.body || (!name && project.known === null && !project.isNew))) return null;
    return { project, body, title: name, files: [...files], savedAt: Math.max(Date.now(), ...[project.savedAt, project.leftAt, project.hereAt].map(time => time + 1)) };
  };
  const describe = job => ({ savedAt: job.savedAt, title: job.title, text: describeAs(job.savedAt, job.title, job.body) });
  const forgetHere = of => {
    if (of.hereAt && readHere(of.slot)?.savedAt === of.hereAt) dropHere(of.slot);
    Object.assign(of, { hereAt: 0, hereBody: null });
  };
  const stored = job => {
    forgetHere(job.project);
    Object.assign(job.project, { known: textOf(job.project.slot), body: job.body, savedAt: job.savedAt, used: new Set(job.files.map(entry => entry.id)) });
  };
  // Gives the project of this tab a slot of its own. What the other tab has stored stays as it is.
  const moveAway = job => {
    const { project: moved } = job, old = moved.slot;
    forgetHere(moved);
    // Version 1.1.0 has stored something there, without a time. The copy of what was there before must not come back, so other
    // tabs leave that alone until it is gone.
    if (textOf(old) && !parse(textOf(old))?.savedAt) deleteLeft(old).then(() => { clearMark(old, id); showEarlier(); });
    else clearMark(old, id);
    const slot = freeSlot(studio), waiting = [...new Set([job, current, ...jobs])].filter(other => other?.project === moved);
    Object.assign(moved, { slot, known: textOf(slot), over: undefined, home: {}, body: null, base: null, leftAt: 0, leftBody: null, isLeft: false, leftFiles: new Set(), heldBefore: [...moved.heldBefore, old], names: null, used: null, unused: '' });
    setMark(slot, id);
    hold(slot);
    for (const entry of new Set(waiting.flatMap(other => other.files))) {
      const fresh = freshId(entry.id, old, slot);
      for (const other of waiting) other.body = other.body.replaceAll(JSON.stringify(entry.id), JSON.stringify(fresh));
      Object.assign(entry, { id: fresh, home: moved.home, stored: false });
    }
    if (moved !== project || !isOpen) return;
    try { sessionStorage.setItem(rememberKey(studio), slot); } catch { /* see use() */ }
    say('Another tab has changed the saved project. This tab now saves its own copy.');
  };

  // Whether a closing page would leave something newer than the stored description. A save that began a moment before the project
  // was handed over has an older time, but it stores the same.
  const hasNewer = of => Boolean((of.leftAt > of.savedAt && of.leftBody !== of.body) || (of.hereAt > of.savedAt && of.hereBody !== of.body));
  // Deletes the files of a project that `used` does not name. It ends as soon as something newer is stored.
  const deleteUnused = async (of, used, savedAt) => {
    of.names ||= new Set(await autosaveBlobIds(of.slot + '-'));
    const isOld = () => of.savedAt !== savedAt || hasNewer(of);
    const isNeeded = name => used.has(name) || (isOpen && of === project && keep().some(source => of.entries.get(source)?.id === name));
    const unused = [...of.names].filter(name => !used.has(name));
    // A file that only Undo needs stays, but the lasting copy has to say once that the project is without it.
    if (isOld() || (!of.leftBody && of.unused === unused.join() && unused.every(isNeeded))) return;
    of.leftFiles = new Set();
    await copyDescription(of.slot, of.over, isOld);
    if (isOld()) return;
    Object.assign(of, { leftAt: 0, leftBody: null });
    of.unused = unused.filter(isNeeded).join();
    for (const name of [...of.names]) {
      if (isOld()) return;
      if (isNeeded(name) || !of.names.delete(name)) continue;
      const entry = of.written.get(name);
      if (entry) entry.deleted = true;
      of.written.delete(name);
      await autosaveBlobDelete(name, id);
    }
  };
  // Deletes the files that only Undo needed, for a project whose steps are gone: it was opened again, or left. What the
  // stored description names stays, also a file that the Studio could not read. Version 1.1.0 did not name its files.
  const tidy = async of => {
    if (!of.savedAt || hasNewer(of)) return;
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
      const blob = await missing.how.blob(), read = readAhead.get(missing.how.file);
      if (!blob) return false;
      // The file can have changed on the disk after its content was read.
      const isStored = read && await putFile(missing.id, blob, true).then(() => true, () => false);
      if (!isStored) await putFile(missing.id, read ? new Blob([bytesIn(read)], { type: blob.type }) : blob);
      missing.stored = true;
      readAhead.delete(missing.how.file);
      hold(of.slot);
      of.written.set(missing.id, missing);
      of.names?.add(missing.id);
    }
  };
  // Returns false when the job was not stored.
  const store = async job => {
    const { project: of } = job;
    try {
      if (!await storeFiles(job)) return false;
      // leave() has stored this meanwhile, or something newer. The files of before and the copy in '<slot>-leaving' are still there.
      const isDone = async () => {
        if (job.savedAt > of.savedAt) return false;
        if (of.used && !isTaken(of)) await deleteUnused(of, of.used, of.savedAt);
        return true;
      };
      if (await isDone()) return true;
      const inFile = await writeDescription(of.slot, describe(job), () => job.savedAt <= of.savedAt);
      if (inFile) of.names?.add(inFile);
      if (await isDone()) return true;
      stored(job);
      of.base = inFile ? { id: inFile, rest: job.body } : null;
      if (inFile) of.used.add(inFile);
      if (of.slot === studio) await copyDescription(of.slot, of.over, () => job.savedAt !== of.savedAt, undefined, 'relaxed');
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
      releaseOthers();
    }
    const job = take();
    if (job) {
      current = job;
      // Content that changed while it was stored has started the timer again.
      await store(job);
      current = null;
    }
    // What leave() has stored needs no files of before.
    else if (!restoring && project.used && !isTaken(project)) await deleteUnused(project, project.used, project.savedAt).catch(() => {});
    if (timer === null) isAtRisk = false; // otherwise there is something newer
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
    if (restTimer !== null) rest();
    // The first change goes at once, and further ones while the user goes on.
    earlyTimer ??= setTimeout(leaveEarly, Math.max(0, lastEarly + EARLY_DELAY - now));
  };
  // Once, and again when there are more files, because it reads every picture.
  const handOver = async () => {
    const files = take()?.files.length ?? -1;
    if (files <= (project.handedOver ?? -1)) return;
    project.handedOver = files;
    if (NEEDS_EARLY) await storeFromDisk();
    leave(NEEDS_EARLY ? LEAVING_BYTES : BEGUN_BYTES, { mostOnDisk: BEGUN_BYTES, closing: false });
  };

  // What is not stored yet. The state of the open project is captured again.
  const unsaved = () => [...[current, ...jobs].filter(job => job && (job.project !== project || !isOpen || isStopped)), take(true)].filter(job => job && job.savedAt > job.project.savedAt);
  const missingBytes = (job, of = 'size') => job.files.reduce((sum, entry) => sum + (entry.stored ? 0 : entry.how[of] || 0), 0);
  const canHandOver = (job, most, mostOnDisk) => database && missingBytes(job) <= most && missingBytes(job, 'onDisk') <= (takesFiles ? mostOnDisk : 0);
  // Leaves it in localStorage. Returns false when that has no room, or when a file cannot be read at once.
  const leaveHere = (job, pixels = HERE_PIXELS) => {
    const { project: of } = job, missing = job.files.filter(entry => !entry.stored), files = [];
    if (missing.reduce((sum, { id, how }) => sum + (how.png && !of.leftFiles.has(id) ? how.size : 0), 0) > pixels) return false;
    // The page asks up to three times while it closes, and packing takes a while.
    const tried = job.body + missing.map(entry => entry.id).join();
    if (of.tooLarge === tried) return false;
    let contents = '';
    try {
      for (const { id, how } of missing) {
        if (of.leftFiles.has(id)) { files.push({ id }); continue; }
        const content = contentNow(how);
        if (!content) return false;
        if (contents.length + content.contents.length > HERE_BYTES) { of.tooLarge = tried; return false; }
        files.push({ id, type: content.type, at: [contents.length, contents.length + content.contents.length] });
        contents += content.contents;
      }
    } catch { return false; /* a document that is still being prepared */ }
    if (!writeHere(of.slot, { ...describe(job), over: of.over, by: id, files, contents })) { of.tooLarge = tried; return false; }
    Object.assign(of, { hereAt: job.savedAt, hereBody: job.body, tooLarge: null });
    return true;
  };
  // Stores it at once, except for more bytes than `most`, or than `mostOnDisk` in files from disk. When the page is `closing`,
  // what the database would not get any more goes into localStorage, but no more than `pixels` bytes of pictures when the browser
  // can still ask. Returns whether everything is stored or handed over.
  const leave = (most, { mostOnDisk = Infinity, closing = true, pixels } = {}) => {
    let isSafe = true;
    for (const job of unsaved()) {
      const { project: of } = job;
      if (isTaken(of)) moveAway(job);
      // The newer one of the two counts at the next visit.
      if (of.hereAt > Math.max(of.savedAt, of.leftAt) ? job.body === of.hereBody : job.body === of.leftBody && of.leftAt > of.savedAt && (of.isLeft || !closing || !KEEPS_LITTLE)) continue;
      const missing = job.files.filter(entry => !entry.stored), description = describe(job);
      if (!missing.length) {
        const { base } = of, put = text => {
          if (text.length > LARGE_STATE || !saveText(keyOf(of.slot), text, true)) return false;
          // The page does not wait for this copy. Without it the one of the last save stays.
          const waited = writing;
          if (of.slot === studio && database) try { writeLeft(of.slot, { ...description, text, over: of.over, files: [] }); } catch { /* the connection was closed */ }
          writing = waited;
          return true;
        };
        // The file of the longer description before is no longer needed, so work() deletes it and nothing may build on it.
        if (put(description.text)) { stored(job); of.base = null; continue; }
        // Of a description that is in a file only the change.
        if (base && put(JSON.stringify({ savedAt: job.savedAt, projectTitle: job.title, inFile: base.id, change: changeBetween(base.rest, job.body) }))) {
          stored(job);
          of.used.add(base.id);
          continue;
        }
      }
      const isTold = canHandOver(job, most, mostOnDisk);
      if (closing && (KEEPS_LITTLE || !isTold)) {
        if (leaveHere(job, pixels)) continue;
        if (NEEDS_EARLY || missingBytes(job)) isSafe = false;
        // The browser is about to ask, and pagehide follows if the user leaves anyway.
        if (pixels && !isSafe) continue;
      }
      if (!isTold) { isSafe = false; continue; }
      try {
        const { slot } = of, files = missing.map(entry => ({ id: entry.id, ...entry.how.now() })), ids = new Set(files.map(file => file.id));
        const transaction = writeLeft(slot, { ...description, over: of.over, by: id, files });
        // Until it has ended, either record can be the one that stays.
        Object.assign(of, { leftAt: job.savedAt, leftBody: job.body, isLeft: false, leftFiles: new Set([...of.leftFiles].filter(id => ids.has(id))) });
        transaction.addEventListener?.('complete', () => { if (of.slot === slot && of.leftAt === job.savedAt && of.leftBody === job.body) { Object.assign(of, { isLeft: true, leftFiles: ids }); isAtRisk = false; } });
      } catch { isSafe = false; /* the older project stays */ }
    }
    return isSafe;
  };

  // A tab of version 1.1.0 has stored its project in the place of this one, which is then stored nowhere else.
  const keepOwn = () => {
    const text = textOf(project.slot), now = parse(text);
    if (!isOpen || isStopped || !now || now.savedAt || text === project.known || !project.savedAt) return;
    if (restoring) { setTimeout(keepOwn, 500); return; }
    project.body = null;
    flush();
  };
  const storeFromDisk = async () => {
    const files = unsaved().flatMap(job => job.files).filter(entry => !entry.stored && entry.how.onDisk);
    if (!files.length) return;
    readSoon(files.map(entry => entry.how.file).filter(Boolean));
    running = running.then(async () => { for (const job of unsaved()) await storeFiles(job, true); }).catch(() => {});
    await running;
  };
  const rest = () => {
    clearTimeout(restTimer);
    restTimer = setTimeout(() => { restTimer = null; if (timer !== null) leave(LEAVING_BYTES, { closing: false }); }, EARLY_REST);
  };
  const leaveEarly = async () => {
    earlyTimer = null;
    waitsForPointer = false;
    lastEarly = Date.now();
    await connect();
    const most = NEVER_ASKS ? Math.max(0, ...unsaved().map(job => missingBytes(job) + missingBytes(job, 'onDisk'))) : 0;
    isAtRisk = most > HERE_BYTES; // localStorage has no room for it
    if (timer !== null) await storeFromDisk();
    if (timer === null) return; // it was stored meanwhile, or is being stored
    const bytes = Math.max(0, ...unsaved().map(job => missingBytes(job)));
    // A stroke changes the picture with every movement, and each time the whole picture would be read and stored.
    if (bytes && isPressed) waitsForPointer = true;
    else if (bytes <= BEGUN_BYTES) leave(LEAVING_BYTES, { closing: false });
    else if (restTimer === null) rest();
  };

  const pointerIsUp = () => {
    if (!waitsForPointer) return;
    waitsForPointer = false;
    earlyTimer ??= setTimeout(leaveEarly);
  };

  // ---- Restoring, and more than one project
  const show = state => {
    const of = project;
    of.base = bases.get(state) || null;
    const own = session = {
      stopped: false, isWhole: false,
      file: name => autosaveBlobGet(name).catch(() => null).then(file => file || null),
      link(source, name) {
        const entry = of.written.get(name) || { id: name, home: of.home, stored: true };
        of.entries.set(source, entry);
        of.written.set(name, entry);
      },
    };
    restoring = true;
    unfinished = state;
    begun = null;
    touched = false;
    const end = failed => {
      if (own.stopped) return;
      if (failed) {
        // The project stays as it is, and the next edit does not replace it.
        touched = false;
        change(freeSlot(studio));
        project.isNew = true;
        say('This project cannot be shown. It stays stored, and a new one was started.');
        showEarlier();
        return;
      }
      session = unfinished = begun = null;
      restoring = false;
      // Without an edit the stored project stays as it is.
      const now = touched ? null : take();
      if (now) project.body = now.body; else if (touched) schedule();
      tidyLater(of);
      showEarlier();
    };
    let result = null;
    try { result = restore(state, own); } catch { return end(true); }
    if (!result?.then) return end();
    try { begun = parse(JSON.stringify(capture(() => '', true))); } catch { /* then such changes wait until the files are there */ }
    return result.then(() => end(), () => end(true));
  };
  const interrupt = () => {
    if (!session) return;
    session.stopped = true;
    session = null;
  };
  // Leaves the current project stored as it is and goes on in another slot.
  const change = slot => {
    const job = take(true), old = project;
    interrupt();
    if (job) jobs.push(job); else { clearMark(old.slot, id); tidyLater(old); }
    use(slot);
    if (!job) running = running.then(releaseOthers);
    restoring = false;
    unfinished = begun = null;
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
      if (slot === project.slot || isEmpty(state) || waitingSlots.has(slot) || await inUse(slot)) continue;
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
    const label = document.createElement('span'), hadFocus = bar.contains(document.activeElement);
    label.textContent = list.length < 2 ? 'Earlier project:' : list.length < EARLIER ? 'Earlier projects:' : `Earlier projects (the last ${EARLIER} are kept):`;
    showRows(bar, [label, ...list.map(({ slot, savedAt, name }) => {
      const item = document.createElement('span'), open = document.createElement('button'), remove = document.createElement('button');
      open.type = remove.type = 'button';
      open.dataset.openEarlier = remove.dataset.deleteEarlier = '';
      open.className = 'text-button';
      open.textContent = 'Open ' + name;
      if (savedAt) open.title = 'Saved ' + new Date(savedAt).toLocaleString();
      open.addEventListener('click', () => openEarlier(slot));
      remove.className = 'icon-button';
      remove.setAttribute('aria-label', 'Delete the earlier project ' + name);
      remove.innerHTML = icon('trash', 14);
      remove.addEventListener('click', async () => {
        if (!confirm(`Delete the earlier project “${name}”? This cannot be undone.`)) return;
        if (!await inUse(slot)) { await releaseFiles(true); await removeProject(slot); deleteWhenClosed(); }
        await showEarlier();
      });
      item.append(open, remove);
      return item;
    })]);
    bar.hidden = !list.length;
    if (hadFocus && bar.hidden) host.querySelector('button')?.focus({ preventScroll: true });
  };

  const saver = {
    id, studio, host, say, flush, leave, showEarlier, keepOwn, pointerIsUp,
    get slot() { return project.slot; },
    get isOpen() { return isOpen; },
    // Whether something would be lost if the page closed now
    needsTime: () => KEEPS_LITTLE ? !leave(LEAVING_BYTES, { mostOnDisk: LEAVING_FILES, pixels: ASK_PIXELS }) : unsaved().some(job => job.files.some(entry => !entry.stored) && !canHandOver(job, LEAVING_BYTES, LEAVING_FILES) && !leaveHere(job, ASK_PIXELS)),
    mark() {
      if (!markOf(project.slot)) setMark(project.slot, id);
      if (markOf(project.slot) === id) hold(project.slot);
    },
    release: () => release(),
    unmark() { [project, ...jobs.map(job => job.project)].forEach(({ slot }) => clearMark(slot, id)); },
    discard() {
      jobs = [];
      clearTimeout(timer);
      timer = null;
      Object.assign(project, { known: textOf(project.slot), over: undefined, home: {}, leftAt: 0, leftBody: null, isLeft: false, leftFiles: new Set(), hereAt: 0, hereBody: null, names: null, used: null, unused: '', body: null, base: null }); // the files may be gone
      const job = take();
      if (job) project.body = job.body;
    },
    stop() {
      const job = take(true);
      isStopped = true;
      if (job) jobs.push(job);
      return flush();
    },
    close() {
      if (!isOpen) return;
      const job = take(true);
      interrupt();
      isOpen = false;
      if (job) jobs.push(job);
      flush().then(() => { clearMark(project.slot, id); if (release()) void deleteUnheld(); savers.delete(saver); endSaying(); noteOwn(); });
    },
  };
  use(first.slot);
  savers.add(saver);
  noteOwn();
  // While the Studio still opens what was chosen.
  if (NEEDS_EARLY) for (const type of ['change', 'drop']) host.addEventListener(type, event => readSoon([...event?.target?.files || event?.dataTransfer?.files || []]), true);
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
// `studio` is the id of the Studio whose own project no longer needs it.
export const autosaveBlobDelete = (id, studio) => cachedFile('delete', fileName('autosave', id), studio).catch(() => {});
// The ids of the stored files that begin with the text.
export const autosaveBlobIds = async start => (await storedFiles({ profile: currentProfile(), kind: 'autosave' })).map(file => file.id).filter(id => id.startsWith(start));

// ---- How to store what a Studio holds: `how` in capture()
export const storedAs = file => ({ size: 0, onDisk: file.size, file, blob: async () => file, now: () => {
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
    png: () => canvas.toDataURL('image/png'),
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
  return { size: width * height * 4, blob: () => toPng(drawn()), now: () => ({ width, height, data: pixelsOf(drawn()) }), png: () => drawn().toDataURL('image/png') };
}

// For text that is stored while the user types: calls `store` at once for the first change, then after a pause of 0.3 seconds and
// once a second while the typing goes on. What still waits is stored at once when the page is hidden, reloaded or closed, and by close().
export function saveSoon(store, pause = 300, longest = 1000) {
  let timer = null, since = 0, last = 0;
  const flush = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    last = Date.now();
    store();
  };
  const hidden = () => { if (document.visibilityState === 'hidden') flush(); };
  document.addEventListener('visibilitychange', hidden);
  const leaving = ['pagehide', 'beforeunload']; // Safari sends only the second one when the user quits it.
  for (const name of leaving) addEventListener(name, flush);
  return {
    later() {
      const now = Date.now();
      if (timer === null) since = now;
      else clearTimeout(timer);
      timer = setTimeout(flush, timer === null && now - last > pause ? 0 : Math.max(0, Math.min(pause, since + longest - now)));
    },
    flush,
    get waiting() { return timer !== null; },
    close() {
      flush();
      document.removeEventListener('visibilitychange', hidden);
      for (const name of leaving) removeEventListener(name, flush);
    },
  };
}
