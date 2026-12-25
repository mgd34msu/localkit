import { toBase64, fromBase64 } from './tools/schema.js';
import { aesDecrypt, aesEncrypt, DecryptError, pbkdf2 } from './shared/crypto.js';
import { usablePart } from './shared/stored.js';

// ---- Profiles and settings (localStorage)
// Keys of the profile 'main' start with 'localkit:', keys of any other profile with 'localkit:p:<name>:'.
const PROFILE_NAME = /^[a-z0-9][a-z0-9-]{0,23}$/;
const SHARED_KEYS = ['localkit:profiles', 'localkit:active-profile'];
let profileName = 'main';
try {
  const active = JSON.parse(localStorage.getItem('localkit:active-profile'));
  if (typeof active === 'string' && PROFILE_NAME.test(active)) profileName = active;
} catch { /* default profile */ }
const prefixFor = name => name === 'main' ? 'localkit:' : `localkit:p:${name}:`;
const prefix = prefixFor(profileName);
// The key in localStorage for a short name in this profile.
export const fullKey = name => prefix + name;
let channel = null;
try { channel = new BroadcastChannel('localkit-state'); } catch { channel = null; }

// None when the browser blocks storage.
export function localKitKeys() {
  try { return Object.keys(localStorage).filter(key => key.startsWith('localkit:')); } catch { return []; }
}
// The profile and the short name of a stored key. Keys shared by all profiles have no profile.
export function splitKey(key) {
  if (SHARED_KEYS.includes(key)) return { profile: null, name: key.slice(9) };
  const other = key.match(/^localkit:p:([^:]+):([\s\S]*)$/);
  return other ? { profile: other[1], name: other[2] } : { profile: 'main', name: key.slice(9) };
}
export function currentProfile() { return profileName; }
export function profileKeys(name = profileName) { return localKitKeys().filter(key => splitKey(key).profile === name); }
export function listProfiles() {
  try {
    let registry = [];
    try { registry = JSON.parse(localStorage.getItem('localkit:profiles')); } catch { /* found by their keys below */ }
    const names = [...(Array.isArray(registry) ? registry : []), ...localKitKeys().map(key => splitKey(key).profile)];
    return [...new Set(['main', ...names.filter(name => typeof name === 'string' && PROFILE_NAME.test(name))])];
  } catch { return ['main']; }
}
export function createProfile(name) {
  const clean = String(name || '').trim().toLowerCase();
  return PROFILE_NAME.test(clean) && clean !== 'main' && clean;
}
// The next page load uses the profile. Until then this page keeps its own, so that a Studio which is still saving
// does not write into the other profile. Returns false when the choice cannot be stored.
export function setProfile(name) {
  try {
    localStorage.setItem('localkit:profiles', JSON.stringify([...new Set([...listProfiles(), name])]));
    localStorage.setItem('localkit:active-profile', JSON.stringify(name));
  } catch (error) { return failed('active-profile', error); }
  return worked('active-profile');
}

const kindOf = value => Array.isArray(value) ? 'list' : typeof value;
// Leaves out the parts of a stored value that do not fit (src/shared/stored.js).
export function load(key, fallback) {
  try {
    const value = usablePart(key, JSON.parse(localStorage.getItem(prefix + key))) ?? fallback;
    return fallback == null || kindOf(value) === kindOf(fallback) ? value : fallback;
  } catch { return fallback; }
}

// The listener gets a message each time saving something else begins to fail, and '' when everything is saved again.
let problem = '', tell = () => {};
const failing = new Set();
export function onSaveProblem(listener) { tell = listener; if (failing.size) tell(problem); }
// Why the last save failed, as a sentence for the user.
export const saveProblem = () => problem;
export const isStorageFull = error => ['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'].includes(error?.name) || [22, 1014].includes(error?.code);
// Thrown when the content of a file is gone. A file from disk cannot be read any more after another program has changed,
// moved or deleted it.
class UnreadableFile extends Error {
  name = 'UnreadableFile';
}
function failed(name, error) {
  problem = isStorageFull(error) ? 'Browser storage is full.'
    : error instanceof UnreadableFile ? 'A file can no longer be read, because it was changed, moved or deleted. Open it again.' : 'This browser does not let LocalKit store data.';
  if (!failing.has(name)) { failing.add(name); tell(problem); }
  return false;
}
function worked(name) {
  if (failing.delete(name) && !failing.size) tell('');
  return true;
}
// Returns true when the value is stored. If not, saveProblem() says why.
export const save = (key, value) => saveText(key, JSON.stringify(value));
// The same for a value that is JSON text already. `quiet` is for callers that have another place for the value: they
// tell the user only when that fails too.
export function saveText(key, text, quiet = false) {
  const name = prefix + key;
  try { localStorage.setItem(name, text); }
  catch (error) { return quiet ? false : failed(name, error); }
  // For tabs that still show version 1.1.0. This version listens to storage events.
  try { channel?.postMessage({ key, profile: profileName }); } catch { /* no channel */ }
  return worked(name);
}
// After an import or after erasing: the other tabs read all values again. A page also gets its own messages.
export const pageId = Math.random();
// In sessionStorage: what the Vault keeps for the next unlocking in this tab. It belongs to the values from before.
export const VAULT_LEFT = 'localkit-vault-left';
const dropLeft = () => { try { sessionStorage.removeItem(VAULT_LEFT); } catch { /* storage is blocked */ } };
export function announceChange() { dropLeft(); try { channel?.postMessage({ key: '*', page: pageId }); } catch { /* no channel */ } }
// Removes the settings and texts of one profile, or of all profiles with clearPreferences(null).
export function clearPreferences(name = profileName) {
  (name === null ? localKitKeys() : profileKeys(name)).forEach(key => localStorage.removeItem(key));
  // src/autosave.js notes here which projects are open, and when the others were.
  const notes = ['localkit-open:', 'localkit-closed:'].map(note => name === null ? note : `${note}${name}:`);
  try { Object.keys(localStorage).filter(key => notes.some(note => key.startsWith(note))).forEach(key => localStorage.removeItem(key)); } catch { /* storage is blocked */ }
}

// ---- Values that several open tabs change
// changeStored() reads the newest value, applies one change to it and stores the result, so that every tab keeps what
// the others have added. Browsers offer locks only on localhost and HTTPS. So when two tabs change a value in the same
// moment, both start from the same text and the browser keeps one of the results. To notice that, every tab says on the
// channel which text it has changed into which, and the tab whose text was dropped applies its change once more.
const MOMENT = 5000, SETTLED = 150; // milliseconds
const ownChanges = new Map(); // key -> [{ change, fallback, from, to, time }] of the last moment
const knownSteps = new Map(); // key -> [{ from, to, other, time }] of this tab and of the others
const settling = new Map(); // key -> timer
const watchers = new Map(); // key -> set of listeners
const textOf = key => { try { return localStorage.getItem(prefix + key); } catch { return null; } };
// Tells two texts apart. The text that was stored last is mostly the one that is changed next, and a Vault with files is long.
let marked = { text: null, mark: '' };
export function fingerprint(text) {
  if (text === marked.text) return marked.mark;
  let a = 0x811c9dc5, b = 5381;
  for (let i = 0; i < text?.length; i++) { a = Math.imul(a ^ text.charCodeAt(i), 0x01000193); b = Math.imul(b, 33) + text.charCodeAt(i) | 0; }
  marked = { text, mark: text === null ? '' : `${text.length}.${a >>> 0}.${b >>> 0}` };
  return marked.mark;
}
function addRecent(map, key, entry) {
  const recent = () => (map.get(key) || []).filter(({ time }) => time > Date.now() - MOMENT);
  map.set(key, [...recent(), { ...entry, time: Date.now() }]);
  // A change can hold the passphrase of a vault, which must not stay in memory for longer.
  setTimeout(() => { const left = recent(); if (left.length) map.set(key, left); else map.delete(key); }, MOMENT + 50).unref?.();
}
const tellWatchers = key => { for (const listener of [...watchers.get(key) || []]) listener(); };

function storeChange(key, fallback, change, before, value) {
  if (value === undefined) return true;
  const text = JSON.stringify(value);
  if (text === before) return true;
  if (!saveText(key, text)) return false;
  const step = { from: fingerprint(before), to: fingerprint(text) };
  addRecent(ownChanges, key, { ...step, change, fallback });
  addRecent(knownSteps, key, step);
  try { channel?.postMessage({ key, profile: profileName, page: pageId, ...step }); } catch { /* no channel */ }
  tellWatchers(key);
  return true;
}
// `change` gets the newest value, or a copy of `fallback`, and returns the value to store, or undefined to leave it as it
// is. It can run more than once, so it must not do anything else. Returns whether the value is stored, as save() does.
// When `change` is async, so is the result; it starts again when the value changes meanwhile.
export function changeStored(key, fallback, change) {
  const before = textOf(key), value = change(load(key, structuredClone(fallback)));
  if (typeof value?.then !== 'function') return storeChange(key, fallback, change, before, value);
  return value.then(result => textOf(key) === before || result === undefined ? storeChange(key, fallback, change, before, result) : changeStored(key, fallback, change));
}
function repairChanges(key) {
  settling.delete(key);
  const steps = knownSteps.get(key) || [], now = fingerprint(textOf(key));
  const reached = new Set([now]);
  for (const mark of reached) for (const step of steps) if (step.to === mark) reached.add(step.from);
  const own = ownChanges.get(key) || [], lost = own.filter(({ to }) => !reached.has(to));
  // Otherwise the value was imported or erased, and that counts.
  if (!lost.length || !reached.has(lost[0].from) || !steps.some(({ to, other }) => other && to === now)) return;
  ownChanges.set(key, own.filter(change => !lost.includes(change)));
  for (const { change, fallback } of lost) void changeStored(key, fallback, change);
}
function checkChanges(key) {
  if (!(ownChanges.get(key) || []).some(({ time }) => time > Date.now() - MOMENT)) return;
  clearTimeout(settling.get(key));
  settling.set(key, setTimeout(repairChanges, SETTLED, key));
}
channel?.addEventListener('message', ({ data }) => {
  if (data?.key === '*') dropLeft();
  if (!data?.to || data.profile !== profileName) return;
  addRecent(knownSteps, data.key, { from: data.from, to: data.to, other: true });
  checkChanges(data.key);
});
globalThis.addEventListener?.('storage', ({ key: name }) => {
  if (name === null) { [...watchers.keys()].forEach(tellWatchers); return; }
  if (!name.startsWith('localkit:') || splitKey(name).profile !== profileName) return;
  checkChanges(splitKey(name).name);
  tellWatchers(splitKey(name).name);
});
// Whether anything is stored under the key, also an empty value.
export const isStored = key => textOf(key) !== null;
// Calls `listener` each time changeStored() has stored something in this page and each time another tab has stored or
// deleted the value. Returns a function that ends it.
export function watchStored(key, listener) {
  if (!watchers.has(key)) watchers.set(key, new Set());
  watchers.get(key).add(listener);
  return () => { watchers.get(key).delete(listener); };
}

// The lists of recent files and of Your Files hold at most this many rows.
export const RECENT_LIMIT = 24;
export const LIBRARY_LIMIT = 100;

// ---- Files (private file storage, or IndexedDB where a page cannot write there: plain HTTP and older Safari)
// Every file is named '<profile>:<kind>:<id>'. Version 1.1.0 wrote Studio autosaves the same way, but library
// files as '<profile>:<time>-<random>' and recent copies as '<name>~<size>~<date>' without a profile.
export const fileName = (kind, id, profile = profileName) => `${profile}:${kind}:${id}`;
export function fileInfo(name) {
  const [, profile, kind, id] = name.match(/^([a-z0-9][a-z0-9-]{0,23}):(recent|library|autosave):([\s\S]*)$/) || [];
  if (kind) return { profile, kind, id };
  const [, owner, old] = name.match(/^([a-z0-9][a-z0-9-]{0,23}):(\d{13}-[a-z0-9]*)$/) || [];
  return owner ? { profile: owner, kind: 'library', id: old } : { profile: null, kind: 'recent', id: name };
}
// The stored file of a row in the recent list.
export const copyName = row => row.copy || row.id;

// The caller closes the database.
export async function openFiles() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('localkit-files', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function cachedFileIdb(action, id, file) {
  const database = await openFiles();
  try {
    return await new Promise((resolve, reject) => {
      const store = database.transaction('files', ['get', 'getAll', 'getAllKeys'].includes(action) ? 'readonly' : 'readwrite').objectStore('files');
      const request = action === 'put' ? store.put(file, id) : store[action](id);
      let result;
      request.onsuccess = () => { result = request.result; };
      store.transaction.oncomplete = () => resolve(result);
      // An error event comes before the transaction has its error, so wait for the abort that follows it.
      store.transaction.onabort = () => reject(store.transaction.error || request.error);
    });
  } finally {
    database.close();
  }
}
async function openDirectory() {
  try { return await navigator.storage.getDirectory(); } catch { return null; }
}
const decodeName = name => { try { return decodeURIComponent(name); } catch { return name; } };
async function checkReadable(file) {
  try { await file.slice(0, 1).arrayBuffer(); return file; } catch { throw new UnreadableFile('The content of this file is gone.'); }
}
const canWriteFiles = () => typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype;
async function putFile(id, file) {
  const directory = await openDirectory(), name = encodeURIComponent(id);
  let handle, writable;
  if (directory && canWriteFiles()) {
    try {
      handle = await directory.getFileHandle(name, { create: true });
      writable = await handle.createWritable();
      await writable.write(file);
      await writable.close();
      await cachedFileIdb('delete', id).catch(() => {});
      return;
    } catch { await writable?.abort().catch(() => {}); /* Fall through to IndexedDB. */ }
  }
  try {
    // IndexedDB would take a file without its content, and the file that is stored under this name would be lost.
    await checkReadable(file);
    await cachedFileIdb('put', id, file);
  } catch (error) {
    // Do not leave the empty file that getFileHandle() has created.
    if (handle && !(await handle.getFile().catch(() => null))?.size) await directory.removeEntry(name).catch(() => {});
    throw error;
  }
  // An older file of the same name would be found first.
  await directory?.removeEntry(name).catch(() => {});
}
// Throws when the content of the file is gone.
async function getFile(id, copy = file => file) {
  const directory = await openDirectory();
  const file = await directory?.getFileHandle(encodeURIComponent(id)).then(handle => handle.getFile()).catch(() => undefined);
  // Version 1.1.0 left an empty file here and the content in IndexedDB when the browser could not write.
  if (file?.size) return copy(file);
  const stored = await cachedFileIdb('get', id).catch(error => { if (!file) throw error; });
  return stored ? checkReadable(stored) : file && copy(file);
}
// Whether a stored file is gone for good: both storages could be read, and neither has it. A page that cannot open private
// file storage, such as one over plain HTTP, cannot know that.
export async function isFileGone(id) {
  try {
    const directory = await navigator.storage.getDirectory();
    const inDirectory = await directory.getFileHandle(encodeURIComponent(id)).then(() => true, error => { if (error?.name !== 'NotFoundError') throw error; });
    return !inDirectory && await cachedFileIdb('get', id) === undefined;
  } catch { return false; }
}
// In steps, because one buffer cannot hold a large file.
const COPY_STEP = 16 * 1024 ** 2;
async function copyOf(file) {
  const parts = [];
  for (let at = 0; at < file.size; at += COPY_STEP) {
    const part = new Blob([await file.slice(at, at + COPY_STEP).arrayBuffer()]);
    // The browser gives a Blob that cannot be read when it has no room for the content.
    await checkReadable(part);
    parts.push(part);
  }
  return new Blob(parts, { type: file.type });
}
// The stored file for a tool that keeps it. A File from private file storage cannot be read any more once that file is
// written again or deleted, so this returns a copy, or the file itself when there is no room for one. What comes from
// IndexedDB stays readable.
export const fileCopy = id => getFile(id, stored => copyOf(stored).catch(() => stored));
// 'get' is for reading a file at once, fileCopy() for keeping it. Both return undefined when there is none.
// 'put' throws when the file cannot be stored. It tells the user when storage is full or the content of the file is
// gone, unless `quiet` is set.
export async function cachedFile(action, id, file, quiet = false) {
  if (action === 'put') {
    try { await putFile(id, file); worked('files'); }
    catch (error) { if (!quiet && (isStorageFull(error) || error instanceof UnreadableFile)) failed('files', error); throw error; }
    return undefined;
  }
  if (action === 'get') return getFile(id);
  if (action === 'clear') { await deleteFiles(); return undefined; }
  await (await openDirectory())?.removeEntry(encodeURIComponent(id)).catch(() => {});
  return cachedFileIdb('delete', id);
}
// All stored files, or those of one profile and kind: [{ name, profile, kind, id, size }]. With `records` also what
// src/autosave.js notes in the database under names of the same form.
export async function storedFiles({ profile, kind, records = false } = {}) {
  const found = new Map();
  const add = (name, size) => { if (!(found.get(name) > size)) found.set(name, size); };
  const directory = await openDirectory();
  if (directory) {
    for await (const [name, handle] of directory.entries()) {
      if (handle.kind === 'file') add(decodeName(name), (await handle.getFile().catch(() => null))?.size || 0);
    }
  }
  const [names, blobs] = await Promise.all([cachedFileIdb('getAllKeys'), cachedFileIdb('getAll')]).catch(() => [[], []]);
  names.forEach((name, index) => { if (records || blobs[index] instanceof Blob) add(String(name), blobs[index]?.size || 0); });
  return [...found].map(([name, size]) => ({ name, ...fileInfo(name), size }))
    .filter(file => (!profile || file.profile === profile) && (!kind || file.kind === kind));
}
export const rowsOf = (key, profile = profileName) => {
  try {
    const rows = usablePart(key, JSON.parse(localStorage.getItem(prefixFor(profile) + key)));
    return Array.isArray(rows) ? rows : [];
  } catch { return []; }
};
const recentCopies = profile => rowsOf('recent', profile).filter(row => row.saved).map(copyName);
const libraryNames = profile => rowsOf('your-files', profile).map(row => row.blobId);
// Files that no list and no Studio offers any more, such as those that 'Erase local data' of version 1.1.0 left behind.
export async function leftoverFiles() {
  const listed = new Set(listProfiles().flatMap(profile => [...recentCopies(profile), ...libraryNames(profile)]));
  return (await storedFiles()).filter(file => file.kind === 'autosave'
    ? !localStorage.getItem(`${prefixFor(file.profile)}autosave-${file.id.split('-')[0]}`) : !listed.has(file.name));
}
// Deletes the files of one profile and kind ('recent', 'library', 'autosave') from both storages. Without a kind it
// deletes all files of the profile, without a profile the files of every profile. `start` limits it to ids that begin
// with that text. Files without an owner go with any profile, and files that another profile lists stay. Returns the
// names that could not be deleted.
export async function deleteFiles({ profile, kind, start = '' } = {}) {
  const profiles = listProfiles();
  const inUse = new Set(profile ? profiles.filter(name => name !== profile).flatMap(name => [...recentCopies(name), ...libraryNames(name)]) : []);
  const chosen = (await storedFiles({ records: true })).filter(file => file.id.startsWith(start) && (!kind || file.kind === kind)
    && !inUse.has(file.name) && (!profile || file.profile === profile || !profiles.includes(file.profile)));
  await Promise.all(chosen.map(file => cachedFile('delete', file.name).catch(() => {})));
  if (!chosen.length) return [];
  const left = new Set((await storedFiles({ records: true })).map(file => file.name));
  return chosen.map(file => file.name).filter(name => left.has(name));
}
// Deletes the copies of rows that have left the recent list, except copies that some list still offers.
export async function releaseCopies(rows) {
  const inUse = new Set(listProfiles().flatMap(recentCopies));
  await Promise.all(rows.filter(row => row.saved && !inUse.has(copyName(row))).map(row => cachedFile('delete', copyName(row)).catch(() => {})));
}

// The same for rows that have left Your Files. A row can name a file of another profile, which stays while that lists it.
export async function releaseLibraryFiles(rows) {
  const inUse = new Set(listProfiles().flatMap(libraryNames));
  await Promise.all(rows.filter(row => row.blobId && !inUse.has(row.blobId)).map(row => cachedFile('delete', row.blobId).catch(() => {})));
}

// ---- Encryption with a passphrase: AES-GCM, key from PBKDF2 with SHA-256. Used by backups, the Vault and Secure Notes.
const backupKey = (passphrase, salt) => pbkdf2(passphrase, salt, { iterations: 150000 });
export async function encryptText(text, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await aesEncrypt('AES-GCM', await backupKey(passphrase, salt), iv, text);
  return { app: 'localkit-backup', v: 1, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(data) };
}
// Throws a DecryptError when the passphrase is wrong.
export async function decryptText(payload, passphrase) {
  if (payload?.app !== 'localkit-backup') throw new Error('Not an encrypted LocalKit backup.');
  const key = await backupKey(passphrase, fromBase64(payload.salt));
  return new TextDecoder().decode(await aesDecrypt('AES-GCM', key, fromBase64(payload.iv), fromBase64(payload.data)));
}
// The same form for a page that stores often and must finish while it closes. The slow step from the passphrase to the key
// runs once, here. After that seal(text) and open(payload) work at once, also over plain HTTP. `salt` is the salt of a
// payload to open; without it the key is a new one.
export async function sealer(passphrase, salt = toBase64(crypto.getRandomValues(new Uint8Array(16)))) {
  const [key, { gcm }] = await Promise.all([backupKey(passphrase, fromBase64(salt)), import('@noble/ciphers/aes.js')]);
  const newIv = () => crypto.getRandomValues(new Uint8Array(12));
  const payload = (iv, data) => ({ app: 'localkit-backup', v: 1, salt, iv: toBase64(iv), data: toBase64(data) });
  return {
    salt,
    seal(text, iv = newIv()) { return payload(iv, gcm(key, iv).encrypt(new TextEncoder().encode(text))); },
    // For a long text: the browser encrypts it, where it can, while the page goes on.
    async sealAside(text, iv = newIv()) { return payload(iv, await aesEncrypt('AES-GCM', key, iv, text)); },
    // Throws a DecryptError when the passphrase is wrong or the data was changed.
    open(payload) {
      const cipher = gcm(key, fromBase64(payload.iv)), data = fromBase64(payload.data);
      try { return new TextDecoder().decode(cipher.decrypt(data)); } catch { throw new DecryptError('Wrong passphrase, or the data was changed.'); }
    },
  };
}
