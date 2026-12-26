import { toBase64, fromBase64 } from './tools/schema.js';
import { hasChanged, isWatched } from './shared/changed-files.js';
import { aesDecrypt, aesEncrypt, DecryptError, pbkdf2 } from './shared/crypto.js';
import { markOfText, usablePart } from './shared/stored.js';
import { isOwnName } from './shared/studio-files.js';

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
// The key in localStorage for a short name in this profile, or in another one.
export const fullKey = (name, profile = profileName) => prefixFor(profile) + name;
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

const textOf = key => { try { return localStorage.getItem(prefix + key); } catch { return null; } };
const kindOf = value => Array.isArray(value) ? 'list' : typeof value;
// Leaves out the parts of a stored value that do not fit (src/shared/stored.js).
export const load = (key, fallback) => read(key, textOf(key), fallback);
function read(key, text, fallback) {
  try {
    const value = usablePart(key, JSON.parse(text)) ?? fallback;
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
// Thrown when a browser with room for a file does not take it, as some do in a private window.
class NoFileStorage extends Error {
  name = 'NoFileStorage';
}
function failed(name, error) {
  problem = isStorageFull(error) ? 'Browser storage is full.'
    : error instanceof UnreadableFile ? 'A file can no longer be read, because it was changed, moved or deleted. Open it again.'
      : error instanceof NoFileStorage ? 'This browser keeps no files here, as in some private windows. Export your work before you close or reload this page.' : 'This browser does not let LocalKit store data.';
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
export function saveText(key, text, quiet = false, profile = profileName) {
  const name = fullKey(key, profile);
  try { localStorage.setItem(name, text); }
  catch (error) { return quiet ? false : failed(name, error); }
  // For tabs that still show version 1.1.0. This version listens to storage events.
  try { channel?.postMessage({ key, profile }); } catch { /* no channel */ }
  return worked(name);
}
// After an import or after erasing: the other tabs read all values again. A page also gets its own messages.
export const pageId = Math.random();
// A tab in which a vault was open notes its last changes under 'localkit-left:<profile>:<tab>', encrypted like the vault,
// because another tab may replace them in the same moment. The next unlocking or another open tab adds what is missing.
// Where localStorage has no room, the note is in sessionStorage.
export const LEFT = `localkit-left:${profileName}:`;
export const VAULT_LEFT = 'localkit-vault-left';
// What Vault Studio hands on when its page is reloaded: this and the full key of the vault.
export const VAULT_PASSED = 'localkit-vault-passed:';
// What a widget could not store when the user left it, by key. The page keeps it until the tool is opened again.
export const unstored = new Map();
export const leftKeys = (start = LEFT) => { try { return Object.keys(localStorage).filter(key => key.startsWith(start)); } catch { return []; } };
// These notes belong to the values from before. Those of a vault that is gone go too.
const dropLeft = () => {
  unstored.clear();
  try { for (const key of Object.keys(sessionStorage)) if (key === VAULT_LEFT || key.startsWith(VAULT_PASSED)) sessionStorage.removeItem(key); } catch { /* storage is blocked */ }
  const isGone = (profile, name) => localStorage.getItem(prefixFor(profile) + name) === null;
  for (const key of leftKeys('localkit-left:')) try { if (isGone(key.split(':')[1], 'vault-suite-blob')) localStorage.removeItem(key); } catch { /* storage is blocked */ }
  dropLast();
  if (textOf('vault-suite-blob') === null) void vaultCopy('delete').catch(() => {});
};
// What src/older-tabs.js keeps about a value goes with the value. Version 1.1.0 erases only the value.
export function dropLast() {
  for (const key of leftKeys('localkit-last:')) try {
    const [, profile, name] = key.match(/^localkit-last:([^:]+):([\s\S]*)$/) || [];
    if (!name || localStorage.getItem(prefixFor(profile) + name) === null) localStorage.removeItem(key);
  } catch { /* storage is blocked */ }
}
export function announceChange() {
  dropLeft();
  for (const key of [...ownChanges.keys()]) if (textOf(key) === null) resetHere(key, null);
  try { channel?.postMessage({ key: '*', page: pageId }); } catch { /* no channel */ }
}
// The text of a backup as it is stored. The white space at its end tells the other tabs that this text counts, and not what
// they have just changed in the old one. It is another one each time, so that a second import of the same backup is no
// repetition of the first. A Studio compares the texts of its projects, so those stay as they are.
const isImported = text => /\s/.test(text?.at(-1) || '');
const newMark = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => ' \n\t\r'[byte % 4]).join('');
export const withMark = (name, text) => text === null || splitKey(name).name.startsWith('autosave-') ? text : text.trimEnd() + newMark();
// Stores such a text under its full key, or takes the value away with null.
export function storeImported(name, text) {
  if (text === null) { localStorage.removeItem(name); return; }
  localStorage.setItem(name, text);
  const { profile, name: key } = splitKey(name);
  if (profile === profileName) resetHere(key, text);
}
// Throws when the values, [[full key, text or null]], do not fit. Nothing is replaced, so the other tabs notice nothing. Some
// browsers count characters, others one or two bytes for each. The smaller sum is tried, so that nothing is refused that fits.
// With `isSure` it is the larger one, so that what passes does fit.
export function checkRoom(values, isSure = false) {
  const bytes = text => text.length * (/[^\0-\xff]/.test(text) ? 2 : 1), probe = 'localkit-room';
  let characters = 0, size = 0;
  for (const [key, text] of values) {
    const count = (value, measure) => value === null ? 0 : measure(key) + measure(value), old = localStorage.getItem(key), length = value => value.length;
    characters += count(text, length) - count(old, length);
    size += count(text, bytes) - count(old, bytes);
  }
  const more = isSure ? Math.max(characters, size) : Math.min(characters, size), name = probe.slice(0, Math.max(0, more));
  if (name) try { localStorage.setItem(name, 'x'.repeat(more - name.length)); } finally { localStorage.removeItem(name); }
}
export const LEAVING = 'localkit-leaving:';
// Removes the settings and texts of one profile, or of all profiles with clearPreferences(null).
export function clearPreferences(name = profileName) {
  (name === null ? localKitKeys() : profileKeys(name)).forEach(key => localStorage.removeItem(key));
  // src/autosave.js notes here which projects are open, when the others were, and what a closing page could not store as usual, and src/older-tabs.js what it has seen last.
  const notes = ['localkit-open:', 'localkit-closed:', LEAVING, 'localkit-last:'].map(note => name === null ? note : `${note}${name}:`);
  try { Object.keys(localStorage).filter(key => notes.some(note => key.startsWith(note))).forEach(key => localStorage.removeItem(key)); } catch { /* storage is blocked */ }
}

// ---- Values that several open tabs change
// changeStored() reads the newest value, applies one change to it and stores the result, so that every tab keeps what
// the others have added. Browsers offer locks only on localhost and HTTPS. So when two tabs change a value in the same
// moment, both start from the same text and the browser keeps one of the results. To notice that, every tab says on the
// channel which change has made which text out of which. From this each tab knows the changes that are in the stored text,
// and applies its own once more when they are missing. Two steps to the same text count as one.
// A tab that was closed or stands still cannot do that. Then another one applies its own change to the text of that tab.
const KEPT = 3500, GRACE = 1500, SETTLED = 150, ALONE = 1000; // milliseconds
const ownChanges = new Map(); // key -> [{ id, change, fallback }] of the last moment
const knownSteps = new Map(); // key -> [{ id, page, from, to }] of this tab and of the others, those of one tab in their order
const otherTexts = new Map(); // key -> [{ text }] stored by other tabs while this one has changes of its own
const arrivals = new Map(); // key -> [{ to, own, time, step }] the texts of other tabs, the own changes before, and what made the text
const settling = new Set(); // keys that are looked at in a moment
const redoing = new Set(); // keys with a change that takes time
const resets = new Map(); // key -> { text, mark, old } of a value that was erased or imported in the last moment
const watchers = new Map(); // key -> set of listeners
const reporters = new Map(); // key -> what onReported() has got
const followers = new Map(); // key -> what followStored() has got
let changes = 0;
// Tells two texts apart. The text that was stored last is mostly the one that is changed next, and a Vault with files is long.
let marked = { text: null, mark: '' };
export function fingerprint(text) {
  if (text === marked.text) return marked.mark;
  marked = { text, mark: text === null ? '' : markOfText(text) };
  return marked.mark;
}
// Node does not wait for these timers.
const soon = (action, time) => { setTimeout(action, time).unref?.(); };
// The same for an action that needs the newest text. When the timer comes late, the tab stood still, and what the others
// have stored meanwhile arrives only now.
function soonWithNews(action, time) {
  const due = Date.now() + time;
  soon(() => { if (Date.now() > due + SETTLED) soon(action, SETTLED); else action(); }, time);
}
// `old` is the entry whose place the new one takes. A change can hold the passphrase of a vault, which must not stay in
// memory for longer. A tab that stood still gets the messages of the others only when it goes on, so the time ends in two
// steps, and the second begins after that.
function addRecent(map, key, entry, old) {
  const list = map.get(key) || [];
  map.set(key, list.includes(old) ? list.map(item => item === old ? entry : item) : [...list, entry]);
  const drop = () => { const left = (map.get(key) || []).filter(item => item !== entry); if (left.length) map.set(key, left); else map.delete(key); };
  soon(() => soon(drop, GRACE), KEPT);
}
// After an import or after erasing, what was changed before must not come back. `old` is the fingerprint of the text before.
function noteReset(key, reset) {
  resets.set(key, reset);
  otherTexts.delete(key);
  arrivals.delete(key);
  soon(() => soon(() => { if (resets.get(key) === reset) resets.delete(key); }, GRACE), KEPT);
}
function resetHere(key, text) {
  for (const entry of ownChanges.get(key) || []) entry.isPast = true;
  noteReset(key, { text, mark: fingerprint(text), old: '' });
}
// Another tab has erased or imported the value. This tab can have changed the old one in the same moment, so that its change
// was stored last. What the user has changed here meanwhile is kept, but not what repairChanges() has applied once more.
function resetElsewhere(key, text, old) {
  const reset = { text, mark: fingerprint(text), old: fingerprint(old) };
  // The other tab only puts the value back in giveWay().
  if (text === null ? old === ERASED_AGAIN : resets.get(key)?.mark === reset.mark) return;
  noteReset(key, reset);
  const own = ownChanges.get(key), steps = knownSteps.get(key) || [], here = wayTo(steps, fingerprint(textOf(key))), before = wayTo(steps, reset.old);
  if (!own) return;
  const isAfter = text === null ? !shared(here, before, true) : here.marks.has(reset.mark), isMine = steps.some(({ page, to }) => page === pageId && here.end === to);
  const last = new Set(here.steps.slice(here.steps.findLastIndex(({ page }) => page !== pageId) + 1).map(({ id }) => id));
  const kept = text === null ? new Set() : new Set(steps.filter(({ to }) => wayTo(steps, to).marks.has(reset.mark)).map(({ id }) => id));
  // What an earlier erasure or import has ended stays so, also when the user has made the same texts again since then.
  for (const entry of own) entry.isPast ||= !(kept.has(entry.id) || (isAfter && here.ids.has(entry.id)) || (isMine && last.has(entry.id) && !before.ids.has(entry.id) && !entry.isRepeated));
  reset.isOpen = isMine;
  giveWay(key);
  // repairChanges() tries again while the steps to the text are not known yet.
  reset.isOpen &&= !here.marks.has('');
}
// Whether both ways have a text in common. Every list begins with an empty storage, so that says nothing about an erased value.
const shared = (one, other, isErased) => [...one.marks].some(mark => !(isErased && !mark) && other.marks.has(mark));
// Puts an erased or imported value back when this tab has overwritten it with a change of the old one. An erased one gets a
// short text first. It tells the other tabs that the user has not erased the value a second time.
const ERASED_AGAIN = '0 ';
function giveWay(key) {
  const reset = resets.get(key), steps = knownSteps.get(key) || [], here = wayTo(steps, fingerprint(textOf(key)));
  if (!reset || reset.isDone || (reset.text === null && !reset.isOpen) || !steps.some(({ page, to }) => page === pageId && here.end === to)) return false;
  const before = wayTo(steps, reset.old);
  if ((reset.mark && here.marks.has(reset.mark)) || !shared(here, before, !reset.mark)) return false;
  reset.isDone = true;
  try {
    localStorage.setItem(prefix + key, reset.text ?? ERASED_AGAIN);
    if (reset.text === null) localStorage.removeItem(prefix + key);
  } catch { return false; }
  const own = ownChanges.get(key) || [];
  for (const entry of own) if (before.ids.has(entry.id)) entry.isPast = true;
  tellWatchers(key);
  for (const entry of own) if (!entry.isPast) applyChange(key, entry);
  return true;
}
const tellWatchers = key => { for (const listener of [...watchers.get(key) || []]) listener(); };

// `again`: the change was applied before. Then the others hear also that it has nothing to do any more. `base` is the text of
// another tab that takes the place of the stored one.
function applyChange(key, entry, again = false, base = null) {
  const start = textOf(key), before = base ?? start, value = entry.change(read(key, before, structuredClone(entry.fallback)));
  if (typeof value?.then !== 'function') return storeChange(key, entry, before, value, again);
  return value.then(result => {
    if (textOf(key) === start || (result === undefined && !again)) return storeChange(key, entry, before, result, again);
    // Another tab can have brought the change back meanwhile, so repairChanges() looks once more.
    return again || applyChange(key, entry);
  });
}
function storeChange(key, entry, before, value, again) {
  const text = value === undefined ? before : JSON.stringify(value);
  if (text === before && (!again || text === null)) return true;
  const isNew = text !== textOf(key);
  // The change does not fit the text of the other tab.
  if (isNew && value === undefined) return false;
  const takeBack = isNew ? followers.get(key)?.(textOf(key), text) : null;
  if (isNew && !saveText(key, text)) { takeBack?.(); return false; }
  const step = { id: entry.id, page: pageId, from: fingerprint(before), to: fingerprint(text) };
  addRecent(ownChanges, key, { ...entry, isRepeated: again || entry.isRepeated }, entry);
  addRecent(knownSteps, key, step);
  try { channel?.postMessage({ key, profile: profileName, ...step }); } catch { /* no channel */ }
  if (isNew) tellWatchers(key);
  return true;
}
// `change` gets the newest value, or a copy of `fallback`, and returns the value to store, or undefined to leave it as it
// is. It can run more than once, so it must not do anything else. Returns whether the value is stored, as save() does.
// When `change` is async, so is the result; it starts again when the value changes meanwhile.
export function changeStored(key, fallback, change) {
  // The value was erased on this page.
  if (textOf(key) === null && ownChanges.get(key)?.some(({ isPast }) => !isPast)) resetHere(key, null);
  return applyChange(key, { id: `${pageId}.${++changes}`, change, fallback });
}
// Everything that led to a text: the steps, the ids of the changes that are in it, and the texts before.
function wayTo(steps, end) {
  const found = new Set(), marks = new Set([end]), open = [{ mark: end }];
  for (const { mark, next } of open) steps.forEach((step, i) => {
    // When a text comes back, as after adding and deleting, a later step of the same tab cannot have led to an earlier one.
    if (step.to !== mark || found.has(step) || (next?.page === step.page && steps.indexOf(next) < i)) return;
    found.add(step);
    marks.add(step.from);
    open.push({ mark: step.from, next: step });
  });
  return { end, steps: steps.filter(step => found.has(step)), ids: new Set([...found].map(({ id }) => id)), marks };
}
// A tab that still runs version 1.1.0 names no steps, and neither does save(). What it has stored counts. That must also be so
// when the text is one that was there a moment ago, such as an empty list, or what was deleted there would come back. So each
// text that arrives needs the step of another tab, and each step stands for one text. Returns the ids of the own changes that
// ended with a text without a step, or null while its step can still come.
function endedChanges(key) {
  const steps = knownSteps.get(key) || [], ended = new Set();
  for (const arrival of arrivals.get(key) || []) {
    arrival.step ||= steps.find(({ page, to, isTaken }) => page !== pageId && to === arrival.to && !isTaken);
    if (arrival.step) arrival.step.isTaken = true;
    else if (Date.now() < arrival.time + SETTLED) return null;
    else arrival.own.forEach(({ id }) => ended.add(id));
  }
  return ended;
}
function repairChanges(key) {
  settling.delete(key);
  const ended = endedChanges(key);
  if (!ended) { checkChanges(key); return; }
  const own = ownChanges.get(key), steps = knownSteps.get(key), now = fingerprint(textOf(key));
  // Without a step to it the value was imported or erased, and that counts.
  if (!own || redoing.has(key) || !steps?.some(({ to }) => to === now) || giveWay(key)) return;
  const here = wayTo(steps, now), isBeside = step => !here.ids.has(step.id) && [...wayTo(steps, step.to).marks].some(mark => here.marks.has(mark));
  const lost = own.find(({ id, isPast }) => !isPast && !ended.has(id) && steps.some(step => step.id === id && isBeside(step)));
  if (lost) { redo(key, lost); return; }
  // What other tabs changed before an import looks the same as what they changed after it.
  if (resets.has(key)) return;
  // Changes of other tabs that are missing, although those tabs had the time to apply them once more.
  const missing = steps.filter(step => step.page !== pageId && !step.isTried && isBeside(step));
  for (const step of missing) {
    if (step.isWaiting) continue;
    step.isWaiting = true;
    soonWithNews(() => { step.isLate = true; repairChanges(key); }, ALONE);
  }
  const last = missing.at(-1);
  if (!last?.isLate) return;
  const there = wayTo(steps, last.to), base = otherTexts.get(key)?.find(({ text }) => fingerprint(text) === last.to);
  const first = own.find(({ id }) => here.ids.has(id) && !there.ids.has(id));
  if (!base) return;
  // Once only, because two such tabs would take turns.
  for (const step of missing) if (there.ids.has(step.id)) step.isTried = true;
  if (first) redo(key, first, base.text);
  // This tab stored something in the meantime without having seen that text, which holds everything.
  else if ([...here.ids].every(id => there.ids.has(id)) && saveText(key, base.text)) {
    try { channel?.postMessage({ key, profile: profileName, id: last.id, page: pageId, from: last.from, to: last.to }); } catch { /* no channel */ }
    tellWatchers(key);
    repairChanges(key);
  }
}
function redo(key, entry, base) {
  const result = applyChange(key, entry, true, base);
  if (typeof result?.then !== 'function') { if (result) repairChanges(key); return; }
  redoing.add(key);
  void result.finally(() => redoing.delete(key)).then(isStored => { if (isStored) repairChanges(key); });
}
// Does not begin again with every message, because they can follow each other without a pause.
function checkChanges(key) {
  if (!ownChanges.has(key) || settling.has(key)) return;
  settling.add(key);
  soonWithNews(() => repairChanges(key), SETTLED);
}
channel?.addEventListener('message', ({ data }) => {
  if (data?.key === '*') dropLeft();
  if (!data?.to || data.profile !== profileName) return;
  const { key, id, page, from, to } = data;
  addRecent(knownSteps, key, { id, page, from, to });
  checkChanges(key);
});
globalThis.addEventListener?.('storage', ({ key: name, newValue, oldValue }) => {
  if (name === null) { reporters.forEach(listener => listener(null, null)); [...ownChanges.keys()].forEach(key => resetHere(key, null)); [...watchers.keys()].forEach(tellWatchers); return; }
  if (!name.startsWith('localkit:') || splitKey(name).profile !== profileName) return;
  const key = splitKey(name).name;
  reporters.get(key)?.(oldValue, newValue);
  if (newValue === ERASED_AGAIN) return;
  if (newValue === null || isImported(newValue)) resetElsewhere(key, newValue, oldValue);
  else if (ownChanges.has(key)) {
    addRecent(otherTexts, key, { text: newValue });
    addRecent(arrivals, key, { to: fingerprint(newValue), own: ownChanges.get(key), time: Date.now() });
  }
  checkChanges(key);
  tellWatchers(key);
});
// Whether anything is stored under the key, also an empty value.
export const isStored = key => textOf(key) !== null;
// There is no time to wait when the page closes.
globalThis.addEventListener?.('pagehide', () => { for (const key of [...settling]) repairChanges(key); });
// Calls `listener` with the text before and after each time the browser reports that another tab has stored or deleted the
// value, before the listeners of watchStored() hear of it. A listener of its own on the window can come too late: Chromium
// calls those in the order in which they were added, also the ones with `capture`.
export function onReported(key, listener) { reporters.set(key, listener); }
// Calls `listener` each time changeStored() has stored something in this page and each time another tab has stored or
// deleted the value. Returns a function that ends it.
export function watchStored(key, listener) {
  if (!watchers.has(key)) watchers.set(key, new Set());
  watchers.get(key).add(listener);
  return () => { watchers.get(key).delete(listener); };
}

// Calls `listener` with the stored text and the new one right before changeStored() stores that. When there is no room for it,
// the function that the listener returns is called.
export const followStored = (key, listener) => { followers.set(key, listener); };
export { isImported, read as readText, textOf as storedText };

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
// Safari keeps a page that the user leaves in memory, together with a transaction that is still open there. Every later page then
// waits for it without end. So all transactions with one step get a commit() at once, and this gives up the others with the page.
const inSteps = new Set();
export function givenUpWithPage(transaction) {
  inSteps.add(transaction);
  for (const type of ['complete', 'abort']) transaction.addEventListener(type, () => inSteps.delete(transaction));
  return transaction;
}
globalThis.addEventListener?.('pagehide', () => { for (const transaction of inSteps) try { transaction.abort(); } catch { /* it is about to end */ } });
// Why a transaction has ended. A request that was still waiting then does not let anyone read its error.
const abortReason = (transaction, request) => transaction.error || (request.readyState === 'done' && request.error) || new DOMException('The browser ended the transaction.', 'AbortError');
async function cachedFileIdb(action, id, file) {
  const database = await openFiles();
  try {
    return await new Promise((resolve, reject) => {
      const store = database.transaction('files', action.startsWith('get') ? 'readonly' : 'readwrite').objectStore('files');
      const request = ['put', 'add'].includes(action) ? store[action](file, id) : store[action](id);
      let result;
      request.onsuccess = () => { result = request.result; };
      store.transaction.oncomplete = () => resolve(result);
      // An error event comes before the transaction has its error, so wait for the abort that follows it.
      store.transaction.onabort = () => reject(abortReason(store.transaction, request));
      store.transaction.commit?.();
    });
  } finally {
    database.close();
  }
}
// The vault as this version has stored it last, as an object in the database, where it takes no room from localStorage and goes
// with the files of its profile. A tab of version 1.1.0 can replace the stored one while no page of Vault Studio is open.
export const vaultCopy = (action, value) => cachedFileIdb(action, fileName('autosave', 'last-vault-suite-blob'), value);
// Whether the database takes a Blob. A storage that is only full at the moment counts as one that does. The transaction is
// undone, so nothing is stored.
export const takesBlobs = database => new Promise(resolve => {
  try {
    const transaction = givenUpWithPage(database.transaction('files', 'readwrite')), request = transaction.objectStore('files').put(new Blob(['x']), 'test');
    request.onsuccess = () => { resolve(true); transaction.abort(); };
    transaction.onabort = () => resolve(isStorageFull(abortReason(transaction, request)));
  } catch (error) { resolve(isStorageFull(error)); }
});
// WebKit takes no Blob in a private window, but it takes bytes. Such a file is { type, bytes } in the database.
// A file that came out of the database and is stored under another name stays tied to its first entry in WebKit. When that is
// deleted, both are gone for good. So there the database gets a copy of everything that is not a file from disk.
// With 'add' as `action`, a file that another tab has stored under this name meanwhile stays, and the result is false.
const TIES_FILES = 'GestureEvent' in globalThis;
async function putInDatabase(id, given, action) {
  const copy = TIES_FILES && given instanceof Blob && !isWatched(given) ? await copyOf(given).catch(() => null) : null;
  const file = !copy ? given : given instanceof File ? new File([copy], given.name, { type: given.type, lastModified: given.lastModified }) : copy;
  const isThere = error => action === 'add' && error?.name === 'ConstraintError';
  try { await cachedFileIdb(action, id, file); }
  catch (error) {
    if (isThere(error)) return false;
    if (isStorageFull(error)) throw error;
    try { await cachedFileIdb(action, id, { type: file.type, bytes: await file.arrayBuffer() }); }
    catch (second) { if (isThere(second)) return false; throw isStorageFull(second) ? second : new NoFileStorage('This browser keeps no files here.', { cause: error }); }
  }
  return true;
}
// Calls `read` with every key and value, one after the other, because files that are stored as bytes can be large.
async function readDatabase(read) {
  const database = await openFiles();
  try {
    await new Promise((resolve, reject) => {
      const request = givenUpWithPage(database.transaction('files')).objectStore('files').openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) { resolve(); return; }
        read(String(cursor.key), cursor.value);
        cursor.continue();
      };
      request.onerror = () => reject(request.error);
    });
  } finally { database.close(); }
}
const isFile = value => value instanceof Blob || value?.bytes instanceof ArrayBuffer;
const asFile = value => value instanceof Blob || !isFile(value) ? value : new Blob([value.bytes], { type: value.type });
async function openDirectory() {
  try { return await navigator.storage.getDirectory(); } catch { return null; }
}
const decodeName = name => { try { return decodeURIComponent(name); } catch { return name; } };
async function checkReadable(file) {
  try { await file.slice(0, 1).arrayBuffer(); return file; } catch { throw new UnreadableFile('The content of this file is gone.'); }
}
const canWriteFiles = () => typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype;
async function putFile(id, file, action = 'put') {
  const directory = await openDirectory(), name = encodeURIComponent(id);
  let handle, writable;
  if (directory && canWriteFiles()) {
    try {
      handle = await directory.getFileHandle(name, { create: true });
      writable = await handle.createWritable();
      await writable.write(file);
      if (await hasChanged(file)) throw new UnreadableFile('The content of this file is gone.');
      await writable.close();
      await cachedFileIdb('delete', id).catch(() => {});
      return;
    } catch { await writable?.abort().catch(() => {}); /* Fall through to IndexedDB. */ }
  }
  try {
    // IndexedDB would take a file without its content, and the file that is stored under this name would be lost.
    await checkReadable(file);
    const isStored = await putInDatabase(id, file, action);
    if (await hasChanged(file)) {
      if (isStored) await cachedFileIdb('delete', id).catch(() => {});
      throw new UnreadableFile('The content of this file is gone.');
    }
  } catch (error) {
    // Do not leave the empty file that getFileHandle() has created.
    if (handle && !(await handle.getFile().catch(() => null))?.size) await directory.removeEntry(name).catch(() => {});
    throw error;
  }
  // An older file of the same name would be found first.
  await directory?.removeEntry(name).catch(() => {});
}
// ---- Files that another tab still needs
// A file from private file storage, and in Firefox and older Safari one from the database, cannot be read any more once its entry
// is deleted or written again, also not by a tab that has it open. So a file of a Studio project is never written twice, and
// src/autosave.js notes under 'localkit-held:<profile>:<slot>:<id of the Studio>' when that Studio had the project last. The files
// that the project had by then are not deleted by anyone else. A record '<name>~deleted' hides them instead, and deleteUnheld()
// deletes both as soon as nobody holds the project any more.
const HELD = 'localkit-held:', DELETED = '~deleted';
// There is a record of that kind. For a page that would not open the database otherwise. 'now' when the user has deleted the files.
export const DELETED_NOTE = 'localkit-deleted';
export const heldKey = (slot, holder, profile = profileName) => `${HELD}${profile}:${slot}:${holder}`;
// All such notes: [{ key, holder, until }]
export function heldNotes(start = HELD) {
  try { return Object.keys(localStorage).filter(key => key.startsWith(start)).map(key => ({ key, holder: key.split(':').at(-1), until: Number(localStorage.getItem(key)) || 0 })); } catch { return []; }
}
// The id of a file ends with the time when it was made. Those of version 1.1.0 have none.
const madeAt = id => parseInt(/-([a-z0-9]{8})[a-z0-9]*$/.exec(id)?.[1], 36) || 0;
// Whether anyone but the Studio `except` holds the file. Descriptions are read at once, so nobody holds them.
function isHeld(name, except) {
  const { profile, kind, id } = fileInfo(name), slot = id.split('-')[0];
  if (kind !== 'autosave' || id.endsWith(DELETED) || /^[^-]*-(leaving|state)(-|$)/.test(id)) return false;
  return heldNotes(heldKey(slot, '', profile)).some(({ holder, until }) => holder !== except && madeAt(id) <= until);
}
async function deleteForGood(name) {
  await (await openDirectory())?.removeEntry(encodeURIComponent(name)).catch(() => {});
  await cachedFileIdb('delete', name);
}
async function deleteFile(name, except) {
  if (!isHeld(name, except)) { await deleteForGood(name); return; }
  // Without room for the record the file stays as it is, and the next visit to its project deletes it.
  await cachedFileIdb('add', name + DELETED, { by: except }).catch(() => {});
  try { if (!waitsForTab()) localStorage.setItem(DELETED_NOTE, '1'); } catch { /* no room: every visit to a Studio looks as well */ }
}
export const waitsForTab = () => { try { return Boolean(localStorage.getItem(DELETED_NOTE)); } catch { return false; } };
export async function deleteUnheld() {
  try {
    const marked = (await cachedFileIdb('getAllKeys')).map(String).filter(name => name.endsWith(DELETED));
    let left = marked.length;
    for (const mark of marked) {
      const name = mark.slice(0, -DELETED.length), record = await cachedFileIdb('get', mark);
      if (record && isHeld(name, record.by)) continue;
      // Not when another tab has just stored the file again.
      if (record) await deleteForGood(name);
      await cachedFileIdb('delete', mark);
      left--;
    }
    if (!left) localStorage.removeItem(DELETED_NOTE);
  } catch { /* the next visit tries again */ }
}
const isHidden = async name => fileInfo(name).kind === 'autosave' && Boolean(await cachedFileIdb('get', name + DELETED).catch(() => null));
// The names of these files are never used again for another content. A file that is there already stays as it is, because
// another tab can have it open.
async function putProjectFile(name, file) {
  const there = await readFile(name).catch(() => null);
  if (!there || (!there.size && file.size)) await putFile(name, file, there === undefined ? 'add' : 'put');
  await cachedFileIdb('delete', name + DELETED).catch(() => {});
}
// Throws when the content of the file is gone.
const getFile = async (id, copy) => await isHidden(id) ? undefined : readFile(id, copy);
async function readFile(id, copy = file => file) {
  const directory = await openDirectory();
  const file = await directory?.getFileHandle(encodeURIComponent(id)).then(handle => handle.getFile()).catch(() => undefined);
  // Version 1.1.0 left an empty file here and the content in IndexedDB when the browser could not write.
  if (file?.size) return copy(file);
  const stored = asFile(await cachedFileIdb('get', id).catch(error => { if (!file) throw error; }));
  return stored ? copy(await checkReadable(stored)) : file && copy(file);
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
// written again or deleted, and neither can one from the database in Firefox and older Safari. So this returns a copy, or the
// file itself when there is no room for one.
export const fileCopy = id => getFile(id, stored => copyOf(stored).catch(() => stored));
// 'get' is for reading a file at once, fileCopy() for keeping it. Both return undefined when there is none.
// 'put' throws when the file cannot be stored. It tells the user why, unless `quiet` is set. For the copy of a recent file,
// which is on the user's disk as well, the caller says when the browser takes no files.
// 'delete' takes the id of the Studio that deletes a file of its own project in place of the file.
export async function cachedFile(action, id, file, quiet = false) {
  if (action === 'put') {
    const { kind, id: own } = fileInfo(id);
    try { await (kind === 'autosave' && isOwnName(own) ? putProjectFile : putFile)(id, file); worked('files'); }
    catch (error) { if (!quiet && !(error instanceof NoFileStorage && fileInfo(id).kind === 'recent')) failed('files', error); throw error; }
    return undefined;
  }
  if (action === 'get') return getFile(id);
  if (action === 'clear') { await deleteFiles(); return undefined; }
  return deleteFile(id, file);
}
// All stored files, or those of one profile and kind: [{ name, profile, kind, id, size }]. With `records` also what
// src/autosave.js notes in the database under names of the same form. Files that only wait for another tab are left out.
export async function storedFiles({ profile, kind, records = false } = {}) {
  const found = new Map();
  const add = (name, size) => { if (!(found.get(name) > size)) found.set(name, size); };
  const directory = await openDirectory();
  if (directory) {
    for await (const [name, handle] of directory.entries()) {
      if (handle.kind === 'file') add(decodeName(name), (await handle.getFile().catch(() => null))?.size || 0);
    }
  }
  const hidden = new Set();
  await readDatabase((name, value) => {
    if (name.endsWith(DELETED)) hidden.add(name).add(name.slice(0, -DELETED.length));
    if (records || isFile(value)) add(name, value?.bytes?.byteLength ?? value?.size ?? 0);
  }).catch(() => {});
  hidden.forEach(name => found.delete(name));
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
  if (!kind || kind === 'autosave') for (const key of leftKeys(LEAVING)) {
    const [, owner, slot] = key.split(':');
    if ((!profile || owner === profile) && `${slot}-leaving`.startsWith(start)) localStorage.removeItem(key);
  }
  const chosen = (await storedFiles({ records: true })).filter(file => file.id.startsWith(start) && (!kind || file.kind === kind)
    && !inUse.has(file.name) && (!profile || file.profile === profile || !profiles.includes(file.profile)));
  await Promise.all(chosen.map(file => cachedFile('delete', file.name).catch(() => {})));
  await deleteUnheld();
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
