// What a Vault holds: { label, entries, files, keys, seen, checks }. Every entry, file and key has an id. Every tab counts what
// it stores, and `seen` says up to which number the vault holds the work of each tab. `checks` is there when an older tab has
// left a question open (joinOldTab() below). A vault is never changed in place: a change makes a new one, which shares all
// other parts with the old one. No page access.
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
// Tabs that still run version 1.1.0 store only the name and the lists of a vault, but every item as they have read it. So while
// a vault is stored, the first items hold a copy of `seen`, which says what such a tab has read. That is gone when it has
// deleted these items. It never changes the name, so behind that stands which vault this is and which items it holds: 32 bits
// for `seen` and for each item, in characters that no browser shows. An empty name is stored as "Vault", which is what such a tab shows for it.
const STAMPED = 20, STAMP_TABS = 10;
const stampOf = ({ seen }) => Object.fromEntries(Object.entries(seen || {}).slice(-STAMP_TABS));
const stampText = vault => JSON.stringify(Object.entries(stampOf(vault)).sort(([a], [b]) => a < b ? -1 : 1));
const JOINER = '\u2060', MARK = /\u2060([\ufe00-\ufe0f]*)(\u2060?)$/;
const hash = text => { let a = 0x811c9dc5; for (let i = 0; i < text.length; i++) a = Math.imul(a ^ text.charCodeAt(i), 0x01000193); return (a >>> 0).toString(16).padStart(8, '0'); };
const nameOf = (list, id) => `${list}:${id}`;
const signs = text => hash(text).replace(/./g, digit => String.fromCharCode(0xfe00 + parseInt(digit, 16)));
const marks = new WeakMap(); // vault -> such a mark, or null when it was stored without one
const signOf = (list, id) => signs(nameOf(list, id));
// The mark that a stored vault gets, and the one with which it was stored.
export const newMark = vault => signs(stampText(vault)) + Object.keys(FIELDS).flatMap(name => vault[name].map(({ id }) => signOf(name, id))).join('');
export function markOf(vault) {
  if (!marks.has(vault)) marks.set(vault, newMark(vault));
  return marks.get(vault);
}
export function vaultText(vault) {
  const seen = stampOf(vault), marked = { ...vault, label: `${vault.label || 'Vault'}${JOINER}${newMark(vault)}${vault.label ? '' : JOINER}` };
  if (!Object.keys(seen).length) return JSON.stringify(marked);
  return JSON.stringify({ ...marked, ...Object.fromEntries(Object.keys(FIELDS).map(name => [name, vault[name].map((item, index) => index < STAMPED ? { ...item, seen } : item)])) });
}
const byOldTab = new WeakSet();
export const isOfOldTab = vault => byOldTab.has(vault);
// The vault in a decrypted text. Everything that is missing or has the wrong type becomes empty text or an empty list.
// Items that `like`, another vault, has as well are taken from there, so that they are in memory only once.
export function readVault(text, like) {
  const value = JSON.parse(text);
  if (isObject(value) && Object.keys(value).some(key => key.startsWith('localkit:'))) throw new NotAVault('This is a profile backup from Settings, not a vault. Import it in Settings.');
  if (!isObject(value) || !Array.isArray(value.entries)) throw new NotAVault('This does not hold a vault.');
  const stamped = Object.keys(FIELDS).flatMap(name => Array.isArray(value[name]) ? value[name] : []).find(item => isObject(item?.seen));
  const seen = isObject(value.seen) ? value.seen : stamped?.seen || {};
  const label = String(value.label ?? ''), [, mark, isUnnamed] = label.match(MARK) || [];
  const vault = { ...value, label: isUnnamed ? '' : label.replace(MARK, ''), seen: Object.fromEntries(Object.entries(seen).filter(([, count]) => Number.isInteger(count))) };
  if (!isObject(value.seen)) byOldTab.add(vault);
  marks.set(vault, mark ?? null);
  setChecks(vault, isObject(value.checks) ? value.checks : {});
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
  const checks = { ...theirs.checks };
  for (const name of Object.keys({ ...before.checks, ...mine.checks })) {
    const old = before.checks?.[name], own = mine.checks?.[name];
    if (own === old || (undoing && checks[name] !== old)) continue;
    if (own) checks[name] = own; else delete checks[name];
  }
  return setChecks(result, checks);
}
// Every item that an older tab has left in doubt, and every answer about one: 'entries:<id>' -> 'deleted' when that tab has
// deleted it, 'maybe' when it perhaps never had it, 'back' when it was deleted here and that tab has stored it again, 'kept',
// or 'gone <hash of its content>' for a deleted one. 'from entries:<id>' -> hash of the mark that such a tab had read when it
// added the item, because the mark does not hold that one. Changes the vault, so it is only for one that was just made.
function setChecks(vault, checks) {
  const all = Object.entries(checks).filter(([, state]) => typeof state === 'string'), isNote = ([name, state]) => name.startsWith('from ') || state.startsWith('gone ');
  const kept = [...all.filter(isNote).slice(-200), ...all.filter(entry => !isNote(entry))];
  if (kept.length) vault.checks = Object.fromEntries(kept); else delete vault.checks;
  return vault;
}
const OPEN = ['deleted', 'maybe', 'back'];
const contentOf = (name, item) => hash(JSON.stringify(FIELDS[name].map(field => item[field])));
// The items that wait for an answer, as [{ name, list, item, why }].
export const doubtsOf = vault => !vault.checks ? [] : Object.keys(FIELDS).flatMap(list => vault[list].map(item => ({ name: nameOf(list, item.id), list, item, why: vault.checks[nameOf(list, item.id)] }))).filter(({ why }) => OPEN.includes(why));
// The vault with the answer for the items of these names.
export function answerDoubts(vault, names, isDeleted) {
  const chosen = doubtsOf(vault).filter(({ name }) => names.includes(name)), items = new Set(isDeleted ? chosen.map(({ item }) => item) : []);
  const answers = Object.fromEntries(chosen.map(({ name, list, item }) => [name, isDeleted ? `gone ${contentOf(list, item)}` : 'kept']));
  return setChecks({ ...vault, ...Object.fromEntries(Object.keys(FIELDS).map(list => [list, vault[list].filter(item => !items.has(item))])) }, { ...vault.checks, ...answers });
}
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
// ---- Tabs of version 1.1.0
// Such a tab always stores what it has once read, with its own changes, and drops everything that others have stored since. It
// stores after every single change: one item more, one less, or another value in one field.
// Whether such a tab can have made `theirs` out of `version`.
function couldBe(version, theirs) {
  if (markOf(version) !== markOf(theirs)) return false;
  const stamps = stampText(theirs), own = stampText(version);
  if (stamps !== '[]') return own === stamps || (byOldTab.has(version) && own === '[]');
  // Without a stamp, all items that had one are gone.
  return own === '[]' || byOldTab.has(version) || Object.keys(FIELDS).every(name => {
    const left = new Set(theirs[name].map(({ id }) => id));
    return !version[name].slice(0, STAMPED).some(({ id }) => left.has(id));
  });
}
const followed = new WeakSet(); // vaults of old tabs that such a tab has changed since
// Joins `theirs`, the vault of such a tab, with `mine`. `versions` are the vaults that were stored before, as far as this tab
// has seen them. The one that the old tab has changed says what it has deleted. Nothing is deleted on a guess: where several of
// them are as likely, where none of them fits, and when nothing at all is left in `theirs`, the items stay and are noted in
// `checks`, so that the user is asked.
export function joinOldTab(theirs, versions, mine) {
  const mark = markOf(theirs), known = new Set(mark?.match(/.{8}/gs)), isEmpty = Object.keys(FIELDS).every(name => !theirs[name].length);
  const near = versions.filter(version => couldBe(version, theirs)).map(version => ({ version, away: distance(version, theirs) }));
  // It stores only after a change. One that it has changed already counts only when no other fits.
  const changed = near.some(({ away }) => away) ? near.filter(({ away }) => away) : near, last = changed.filter(({ version }) => !followed.has(version));
  const pool = last.some(({ away }) => away === 1) ? last : changed, least = Math.min(...pool.map(({ away }) => away));
  // Without any mark only a single change shows which one it was. More than one means that it has read something else, or has
  // stored something that this tab has not seen.
  const isProven = mark !== null || stampText(theirs) !== '[]', isOpen = least > 1 && (isEmpty || !isProven), all = pool.map(({ version }) => version);
  const starts = isOpen ? [] : pool.filter(({ away }) => away === least).map(({ version }) => version);
  const others = isOpen && all.length ? all : mark === null && !all.length ? versions.slice(0, 1) : [];
  // The vaults that it can have read. When there is one, this tab has also seen everything that old tabs have stored since then.
  // Otherwise an item that is not in the mark can be one that only another old tab has added.
  const readable = near.filter(({ version }) => !byOldTab.has(version)).map(({ version }) => version);
  const isSeen = least === 1 && readable.length > 0;
  if (starts.length === 1 && byOldTab.has(starts[0])) followed.add(starts[0]);
  const origin = hash(mark || ''), checks = { ...mine.checks }, before = { ...theirs, ...starts.at(-1) };
  for (const list of Object.keys(FIELDS)) {
    const idsOf = vault => new Map(vault[list].map(item => [item.id, item])), left = idsOf(theirs), here = idsOf(mine);
    const inStarts = starts.map(idsOf), inOthers = others.map(idsOf), couldRead = readable.map(idsOf), without = new Set(), dropped = [];
    for (const id of new Set([...here.keys(), ...left.keys()])) {
      const name = nameOf(list, id), item = left.get(id), hasRead = mark === null ? isProven && couldRead.some(ids => ids.has(id)) : known.has(signOf(list, id));
      // Whether a tab that has read the same has had it.
      const wasThere = hasRead || (mark !== null && checks[`from ${name}`] === origin);
      const count = inStarts.filter(ids => ids.has(id)).length, isInAll = count > 0 && count === starts.length;
      if (!item) {
        // It may have been deleted there before the question about it, which counts then.
        const isSure = isInAll && (hasRead || isSeen), isSettled = !isSeen && ['kept', ...OPEN].includes(checks[name]);
        if (isSure && !isEmpty && !isSettled) continue;
        const isAsked = !isSettled && (count || (checks[name] !== 'kept' && ((hasRead && isEmpty) || (wasThere && !isSeen) || inOthers.some(ids => ids.has(id)))));
        if (isAsked) checks[name] = hasRead || isSure ? 'deleted' : 'maybe';
        without.add(id);
      } else if (here.has(id)) {
        // The old tab has taken the deletion back.
        if (isSeen && !count && ['deleted', 'maybe'].includes(checks[name])) delete checks[name];
      } else if (!isInAll || (least !== 1 && !hasRead)) {
        // It was deleted here, or it is new there.
        without.add(id);
        if ((count || !starts.length) && checks[name] === `gone ${contentOf(list, item)}`) dropped.push(item);
        else if (count || (wasThere && !isSeen)) checks[name] = 'back';
        else { delete checks[name]; checks[`from ${name}`] = origin; }
      }
    }
    before[list] = [...(starts.at(-1)?.[list] || []).filter(({ id }) => !without.has(id)), ...dropped];
  }
  const joined = mergeVaults(before, theirs, mine), there = new Set(Object.keys(FIELDS).flatMap(list => joined[list].map(({ id }) => nameOf(list, id))));
  return setChecks(joined, Object.fromEntries(Object.entries(checks).filter(([name, state]) => name.startsWith('from ') || state.startsWith('gone ') !== there.has(name))));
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
