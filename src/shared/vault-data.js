// What a Vault holds: { label, entries, files, keys, seen }. Every entry, file and key has an id. Every tab counts what it
// stores, and `seen` says up to which number the vault holds the work of each tab. A vault is never changed in place: a
// change makes a new one, which shares all other parts with the old one. No page access.
import { mergeText } from './merge-text.js';
import { sameState } from './studio.js';

const FIELDS = {
  entries: ['title', 'username', 'password', 'url', 'category', 'notes', 'totpSecret'],
  files: ['name', 'type', 'data'],
  keys: ['name', 'type', 'publicKey', 'privateKey', 'createdAt'],
};
const LABELS = { title: 'Title', username: 'Username', password: 'Password', url: 'URL', category: 'Category', totpSecret: 'TOTP secret' };
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Thrown when a file or a stored text opens but holds something else. The message is for the user.
export class NotAVault extends Error {
  name = 'NotAVault';
}
// Tabs that still run version 1.1.0 store only the lists of a vault, but every item as they have read it. So while a vault
// is stored, the first items hold a copy of `seen`, which says what such a tab has read.
const STAMPED = 20, STAMP_TABS = 10;
const stampOf = ({ seen }) => Object.fromEntries(Object.entries(seen || {}).slice(-STAMP_TABS));
export function vaultText(vault) {
  const seen = stampOf(vault);
  if (!Object.keys(seen).length) return JSON.stringify(vault);
  return JSON.stringify({ ...vault, ...Object.fromEntries(Object.keys(FIELDS).map(name => [name, vault[name].map((item, index) => index < STAMPED ? { ...item, seen } : item)])) });
}
const byOldTab = new WeakSet();
// The vault in a decrypted text. Everything that is missing or has the wrong type becomes empty text or an empty list.
// Items that `like`, another vault, has as well are taken from there, so that they are in memory only once.
export function readVault(text, like) {
  const value = JSON.parse(text);
  if (isObject(value) && Object.keys(value).some(key => key.startsWith('localkit:'))) throw new NotAVault('This is a profile backup from Settings, not a vault. Import it in Settings.');
  if (!isObject(value) || !Array.isArray(value.entries)) throw new NotAVault('This does not hold a vault.');
  const stamped = Object.keys(FIELDS).flatMap(name => Array.isArray(value[name]) ? value[name] : []).find(item => isObject(item?.seen));
  const seen = isObject(value.seen) ? value.seen : stamped?.seen || {};
  const vault = { ...value, label: String(value.label ?? ''), seen: Object.fromEntries(Object.entries(seen).filter(([, count]) => Number.isInteger(count))) };
  if (!isObject(value.seen)) byOldTab.add(vault);
  for (const [name, fields] of Object.entries(FIELDS)) {
    const used = new Set(), known = new Map(like?.[name].map(item => [item.id, item]));
    vault[name] = (Array.isArray(value[name]) ? value[name] : []).filter(isObject).map(({ seen, ...item }, index) => {
      let id = String(item.id || `${name}-${index}`);
      while (used.has(id)) id += '-2';
      used.add(id);
      const made = { ...item, id, ...Object.fromEntries(fields.map(field => [field, String(item[field] ?? '')])) };
      return sameState(known.get(id), made) ? known.get(id) : made;
    });
  }
  return vault;
}

function mergeItem(before = {}, theirs, mine, undoing) {
  const result = { ...theirs }, lost = [];
  for (const field of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    if (sameState(mine[field], theirs[field]) || sameState(mine[field], before[field])) continue;
    const both = !sameState(theirs[field], before[field]);
    if (both && field === 'notes') { result.notes = mergeText(before.notes || '', theirs.notes || '', mine.notes || ''); continue; }
    if (both && undoing) continue;
    if (both && theirs[field] && LABELS[field]) lost.push(`${LABELS[field]} from another tab: ${theirs[field]}`);
    if (mine[field] === undefined) delete result[field]; else result[field] = mine[field];
  }
  if (lost.length) result.notes = [result.notes, ...lost].filter(Boolean).join('\n');
  return result;
}
function mergeList(before, theirs, mine, undoing) {
  if (sameState(before, theirs)) return mine;
  if (sameState(before, mine)) return theirs;
  const byId = list => new Map(list.map(item => [item.id, item]));
  const olds = byId(before), others = byId(theirs), owns = byId(mine), kept = [];
  for (const item of theirs) {
    const old = olds.get(item.id), own = owns.get(item.id);
    if (own) kept.push(mergeItem(old, item, own, undoing));
    // Deleted here. It stays when the other tab has changed it.
    else if (!old || !sameState(old, item)) kept.push(item);
  }
  // The own items stand behind the one that they follow here: its id -> [items], or null for the start.
  const added = new Map();
  let front = null;
  for (const item of mine) {
    if (others.has(item.id)) { front = item.id; continue; }
    // Deleted in the other tab. It stays when it was changed here.
    const old = olds.get(item.id);
    if (old && sameState(old, item)) continue;
    if (added.has(front)) added.get(front).push(item); else added.set(front, [item]);
  }
  const result = [...added.get(null) || []];
  for (const item of kept) result.push(item, ...added.get(item.id) || []);
  return result;
}
// Joins the changes that two tabs have made to `before`. Nothing gets lost: an entry that one tab has changed and the other
// has deleted stays, and when both have changed the same field, the value of the other tab goes into the notes.
// `undoing` is for taking back a step: mergeVaults(after the step, now, before the step, true) leaves alone what has
// changed since then.
export function mergeVaults(before, theirs, mine, undoing = false) {
  const result = { ...theirs };
  if (mine.label !== before.label && (theirs.label === before.label || !undoing)) result.label = mine.label;
  for (const name of Object.keys(FIELDS)) result[name] = mergeList(before[name], theirs[name], mine[name], undoing);
  return result;
}
const stampText = vault => JSON.stringify(Object.entries(stampOf(vault)).sort(([a], [b]) => a < b ? -1 : 1));
// How many items and fields differ.
function distance(a, b) {
  let count = Number(a.label !== b.label);
  for (const name of Object.keys(FIELDS)) {
    const rest = new Map(b[name].map(item => [item.id, item]));
    for (const item of a[name]) {
      const other = rest.get(item.id);
      rest.delete(item.id);
      if (!other) count++;
      else if (item !== other) for (const field of new Set([...Object.keys(item), ...Object.keys(other)])) if (!sameState(item[field], other[field])) count++;
    }
    count += rest.size;
  }
  return count;
}
// A tab with version 1.1.0 always stores what it has once read, with its own changes, and drops everything that others
// have stored since. Returns null for a vault of a newer tab, and else the vault that such a tab has changed, for
// mergeVaults(): the one of `versions`, the vaults that were stored before, with the same `seen` and the fewest
// differences. When none of them is that vault, an empty one is returned, so that everything on both sides is kept.
// That is also so when such a tab has deleted the last item, because no item is left to say what it has read. An entry
// that comes back can be deleted once more, but one that such a tab never knew would be gone for good.
export function startOfOldTab(theirs, versions) {
  if (!byOldTab.has(theirs)) return null;
  const mark = stampText(theirs), near = versions.filter(version => stampText(version) === mark).map(version => ({ version, away: distance(version, theirs) }));
  // It stores only after a change. Of several that are as near, the last one is most likely its own.
  const changed = near.some(({ away }) => away) ? near.filter(({ away }) => away) : near;
  const best = changed.reduce((found, next) => !found || next.away <= found.away ? next : found, null);
  return best?.version || { ...theirs, ...Object.fromEntries(Object.keys(FIELDS).map(name => [name, []])) };
}
// The vault with other values in one entry. A value that is undefined removes the field.
export const withEntry = (vault, id, values) => ({ ...vault, entries: vault.entries.map(entry => {
  if (entry.id !== id) return entry;
  return Object.fromEntries(Object.entries({ ...entry, ...values }).filter(([, value]) => value !== undefined));
}) });
// The vault with the note that it holds the work of `tab` up to number `count`. The 50 tabs that stored last are kept.
export const withSeen = (vault, tab, count) => ({ ...vault, seen: Object.fromEntries([...Object.entries(vault.seen || {}).filter(([id]) => id !== tab), [tab, count]].slice(-50)) });
// Adds the steps [{ count, from, to }] of `tab` that the vault does not hold yet.
export const withSteps = (vault, tab, steps) => steps.filter(({ count }) => !(vault.seen?.[tab] >= count)).reduce((now, { from, to }) => mergeVaults(from, now, to), vault);
// A step without the entries, files and keys that it leaves alone, except those in front of new ones, which give them their
// place. withSteps() does the same with it.
export const onlyChanges = ({ count, from, to }) => {
  const lists = { from: { ...from }, to: { ...to } };
  for (const name of Object.keys(FIELDS)) {
    const old = new Map(from[name].map(item => [item.id, item])), next = new Map(to[name].map(item => [item.id, item]));
    const wanted = new Set([...old.keys(), ...next.keys()].filter(id => !sameState(old.get(id), next.get(id))));
    to[name].forEach(({ id }, index) => { if (index && !old.has(id)) wanted.add(to[name][index - 1].id); });
    lists.from[name] = from[name].filter(({ id }) => wanted.has(id));
    lists.to[name] = to[name].filter(({ id }) => wanted.has(id));
  }
  return { count, ...lists };
};
// Whether two vaults hold the same, no matter which tab has stored it.
export const sameVault = (a, b) => sameState({ ...a, seen: null }, { ...b, seen: null });
