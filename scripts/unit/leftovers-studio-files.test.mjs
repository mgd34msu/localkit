// Parts of Data, Vector and Vault Studio that work without a browser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeVaults, readVault, sameVault, startOfOldTab, vaultText, withEntry, withSeen } from '../../src/shared/vault-data.js';

const entry = (id, values = {}) => ({ id, title: id, username: '', password: '', url: '', category: '', notes: '', totpSecret: '', ...values });
const vaultOf = (...entries) => ({ label: '', entries, files: [], keys: [], seen: {} });
// What a tab with version 1.1.0 stores after a change to what it has read.
const byOld = (stored, change) => { const { label, entries, files, keys } = JSON.parse(vaultText(stored)); return change({ label, entries, files, keys }); };
const read = vault => readVault(JSON.stringify(vault));
test('A stored vault says in its items what a tab with version 1.1.0 has read, and an open one does not hold that', () => {
  const vault = withSeen(withSeen(vaultOf(...Array.from({ length: 30 }, (_, i) => entry('e' + i))), 'a', 3), 'b', 7), open = readVault(vaultText(vault));
  assert.deepEqual(open, vault);
  const stored = read(byOld(vault, old => ({ ...old, entries: old.entries.slice(3).map(item => item.id === 'e9' ? { ...item, password: 'x' } : item) })));
  assert.deepEqual(stored.seen, { a: 3, b: 7 });
  assert.equal(stored.entries.some(item => 'seen' in item), false);
  assert.equal(startOfOldTab(open, [vault]), null);
  assert.equal(startOfOldTab(stored, [withSeen(vault, 'a', 2), vault, withSeen(vault, 'b', 8)]), vault);
  const other = readVault(vaultText(vault), vault);
  assert.ok(other.entries.every((item, i) => item === vault.entries[i]));
});
test('A field that a tab with version 1.1.0 has changed keeps that value, and what it has not read stays', () => {
  const first = withSeen(vaultOf(entry('a'), entry('b', { password: 'old' })), 't', 1), now = withSeen({ ...first, entries: [entry('c'), ...first.entries] }, 't', 2);
  const theirs = read(byOld(first, old => ({ ...old, entries: old.entries.filter(({ id }) => id !== 'a').map(item => ({ ...item, password: 'new' })) })));
  const joined = mergeVaults(startOfOldTab(theirs, [first, now]), theirs, now);
  assert.deepEqual(joined.entries.map(({ id, password, notes }) => [id, password, notes]), [['c', '', ''], ['b', 'new', '']]);
  // Without the vault it has read, everything on both sides stays.
  const unsure = mergeVaults(startOfOldTab(theirs, [now]), theirs, withEntry(now, 'b', { password: 'mine' }));
  assert.deepEqual(unsure.entries.map(({ id }) => id).sort(), ['a', 'b', 'c']);
  assert.deepEqual([unsure.entries.find(({ id }) => id === 'b')].map(({ password, notes }) => [password, notes]), [['mine', 'Password from another tab: new']]);
});
test('A vault that a tab with version 1.1.0 has emptied takes no entry away that this tab never knew', () => {
  const first = withSeen(vaultOf(entry('a')), 't', 1), now = withSeen({ ...first, entries: [entry('c'), ...first.entries] }, 't', 2);
  const emptied = stored => read(byOld(stored, old => ({ ...old, entries: [] })));
  // Both texts are the same, whether the tab has read "a" alone or "a" and "c", so nothing says which entries it means.
  assert.deepEqual(emptied(first), emptied({ ...now, entries: [entry('a'), entry('c')] }));
  const joined = mergeVaults(startOfOldTab(emptied(first), [first, now]), emptied(first), now);
  assert.deepEqual(joined.entries.map(({ id }) => id), ['c', 'a']);
});
test('With several tabs of version 1.1.0 no entry is lost and no value of a field', () => {
  let state = 5;
  const random = count => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 65536) % count; };
  for (let round = 0; round < 300; round++) {
    let vault = withSeen(vaultOf(entry('first')), 'page', 1), versions = [vault], count = 1, made = 0;
    const tabs = [], added = ['first'], typed = [];
    for (let step = 0; step < 14; step++) {
      const id = `n${made++}`, value = `v${made}`, add = item => { added.push(id); return [item(id)]; };
      if (!random(3)) {
        vault = withSeen(random(2) ? { ...vault, entries: [...add(entry), ...vault.entries] } : withEntry(vault, vault.entries[random(vault.entries.length)].id, { username: value }), 'page', ++count);
        versions = [...versions, vault];
      } else if (tabs.length < 3 && !random(2)) tabs.push(byOld(vault, old => old));
      else if (tabs.length) {
        const at = random(tabs.length), old = tabs[at];
        if (random(2)) tabs[at] = { ...old, entries: [...add(entry), ...old.entries] };
        else {
          const chosen = random(old.entries.length);
          tabs[at] = { ...old, entries: old.entries.map((item, i) => i === chosen ? { ...item, password: value } : item) };
          typed.push([old.entries[chosen].id, value]);
        }
        const theirs = read(tabs[at]), joined = mergeVaults(startOfOldTab(theirs, versions), theirs, vault);
        versions = [...versions, theirs];
        if (typed.at(-1)?.[1] === value) {
          const found = joined.entries.find(({ id }) => id === typed.at(-1)[0]);
          assert.ok(found.password === value || found.notes.includes(value), `round ${round}: ${value} in ${JSON.stringify(found)}`);
        }
        if (!sameVault(joined, theirs)) { vault = withSeen(joined, 'page', ++count); versions = [...versions, vault]; } else vault = joined;
      }
      assert.deepEqual(vault.entries.map(({ id }) => id).sort(), [...added].sort(), `round ${round}, step ${step}`);
    }
  }
});
