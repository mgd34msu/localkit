// What tabs with version 1.1.0 have deleted in a vault, without a browser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerDoubts, doubtsOf, isOfOldTab, joinOldTab, mergeVaults, readVault, sameVault, vaultText, withEntry, withSeen } from '../../src/shared/vault-data.js';

const entry = (id, values = {}) => ({ id, title: id, username: '', password: '', url: '', category: '', notes: '', totpSecret: '', ...values });
const fileOf = (id) => ({ id, name: `${id}.txt`, type: 'text/plain', data: 'aGk=' });
const keyOf = (id) => ({ id, name: id, type: 'Ed25519', publicKey: 'cA==', privateKey: 'cQ==', createdAt: '2026-01-01T00:00:00.000Z' });
const vaultOf = (...entries) => ({ label: '', entries, files: [], keys: [], seen: {} });
// What version 1.1.0 keeps of a stored text, and what it stores.
const opened = (text) => { const { label, entries, files, keys } = JSON.parse(text); return { label: String(label || ''), entries, files, keys }; };
const stored = (old) => readVault(JSON.stringify(old));
const without = (old, id) => ({ ...old, entries: old.entries.filter((item) => item.id !== id), files: old.files.filter((item) => item.id !== id), keys: old.keys.filter((item) => item.id !== id) });
const ids = (vault) => ['entries', 'files', 'keys'].flatMap((list) => vault[list].map(({ id }) => id));
const doubts = (vault) => doubtsOf(vault).map(({ item, why }) => `${item.id} ${why}`);
// As version 1.2.0 stored a vault: nothing behind the name.
const text120 = (vault) => JSON.stringify({ ...JSON.parse(vaultText(vault)), label: vault.label });

test('A vault is stored with a hidden list of its items behind the name, and opens without it', () => {
  for (const label of ['', 'Home', 'Love \u2764\ufe0f', 'Vault']) {
    const vault = withSeen({ ...vaultOf(entry('a'), entry('b')), label }, 't', 1), old = opened(vaultText(vault));
    assert.deepEqual(readVault(vaultText(vault)), vault);
    assert.equal(old.label.replace(/\u2060[\ufe00-\ufe0f]*\u2060?$/, ''), label || 'Vault');
    assert.equal(old.label.slice((label || 'Vault').length).replace(/\p{Default_Ignorable_Code_Point}/gu, ''), '', 'no browser shows it');
    assert.equal(stored(old).label, label);
    assert.deepEqual([isOfOldTab(stored(old)), isOfOldTab(readVault(vaultText(vault)))], [true, false]);
  }
});
test('An emptied vault keeps its entries, files and keys with a question about those that the old tab had read', () => {
  const first = withSeen({ ...vaultOf(entry('a')), files: [fileOf('f')], keys: [keyOf('k')] }, 't', 1), now = withSeen({ ...first, entries: [entry('c'), ...first.entries] }, 't', 2);
  let old = opened(vaultText(first)), vault = now, versions = [first, now];
  const seen = [];
  for (const id of ['f', 'k', 'a']) {
    old = without(old, id);
    const theirs = stored(old);
    vault = joinOldTab(theirs, versions, vault);
    versions = [...versions, theirs];
    seen.push([ids(vault).join(), doubts(vault).join()]);
  }
  // As long as something is left, it says what the old tab has read.
  assert.deepEqual(seen, [['c,a,k', ''], ['c,a', ''], ['c,a', 'a deleted']]);
  // The same when this tab has seen nothing in between, as after a reload.
  const late = joinOldTab(stored(old), [now], now);
  assert.deepEqual([ids(late), doubts(late)], [['c', 'a', 'f', 'k'], ['a deleted', 'f deleted', 'k deleted']]);
});
test('An answer counts from then on, also without the vaults from before, and can be undone', () => {
  const now = withSeen(vaultOf(entry('a'), entry('b')), 't', 1), old = opened(vaultText(now)), empty = without(without(old, 'a'), 'b');
  const asked = joinOldTab(stored(empty), [now], now), name = 'entries:a';
  assert.deepEqual(doubts(asked), ['a deleted', 'b deleted']);
  assert.deepEqual(doubts(readVault(vaultText(asked))), doubts(asked), 'the question is stored');
  const gone = answerDoubts(asked, [name], true), kept = answerDoubts(asked, [name], false);
  assert.deepEqual([ids(gone), doubts(gone), ids(kept), doubts(kept)], [['b'], ['b deleted'], ['a', 'b'], ['b deleted']]);
  // The old tab goes on.
  const more = stored({ ...empty, entries: [entry('x')] }), again = stored(old);
  for (const versions of [[now, stored(empty)], [withSeen(vaultOf(entry('q')), 'z', 3)]]) {
    assert.deepEqual([ids(joinOldTab(more, versions, kept)), doubts(joinOldTab(more, versions, kept))], [['a', 'b', 'x'], ['b deleted']]);
    assert.deepEqual(ids(joinOldTab(more, versions, gone)), ['b', 'x']);
  }
  // The same when another tab was faster, so that this one has not seen the empty vault.
  assert.deepEqual([ids(joinOldTab(more, [now], kept)), doubts(joinOldTab(more, [now], kept))], [['a', 'b', 'x'], ['b deleted']]);
  // Another old tab still has "a" and stores it once more.
  const back = joinOldTab(again, [withSeen(vaultOf(entry('q')), 'z', 3)], gone);
  assert.deepEqual([ids(back), doubts(back)], [['b'], ['b deleted']]);
  const undone = mergeVaults(gone, gone, asked, true);
  assert.deepEqual([ids(undone).sort(), doubts(undone).sort()], [['a', 'b'], ['a deleted', 'b deleted']]);
});
test('An answer in one tab counts in the other, and neither tab asks again', () => {
  const now = withSeen(vaultOf(entry('a'), entry('c')), 't', 1), empty = stored({ ...opened(vaultText(now)), entries: [] });
  const one = joinOldTab(empty, [now], now), two = joinOldTab(empty, [now], now);
  assert.ok(sameVault(one, two));
  for (const isDeleted of [true, false]) {
    const answered = answerDoubts(one, ['entries:a'], isDeleted), other = mergeVaults(two, readVault(vaultText(answered)), two);
    assert.deepEqual([ids(other), doubts(other)], [isDeleted ? ['c'] : ['a', 'c'], ['c deleted']]);
  }
});
test('An old tab that adds an entry and deletes the others does not bring one back', () => {
  const now = withSeen(vaultOf(entry('a'), entry('b')), 't', 1);
  let old = opened(vaultText(now)), vault = now, versions = [now];
  const steps = [(it) => ({ ...it, entries: [entry('x'), ...it.entries] }), (it) => without(it, 'a'), (it) => without(it, 'b')];
  for (const step of steps) { old = step(old); const theirs = stored(old); vault = joinOldTab(theirs, versions, vault); versions = [...versions, theirs]; }
  assert.deepEqual([ids(vault), doubts(vault)], [['x'], []]);
});
test('An entry that was deleted here comes back only with a question when the vaults from before are not known', () => {
  const first = withSeen(vaultOf(entry('a'), entry('b')), 't', 1), now = withSeen(vaultOf(entry('a')), 't', 2);
  const old = opened(vaultText(first)), theirs = stored({ ...old, entries: [entry('n'), ...old.entries] });
  const known = joinOldTab(theirs, [first, now], now), late = joinOldTab(theirs, [now], now);
  assert.deepEqual([ids(known), doubts(known)], [['n', 'a'], []]);
  assert.deepEqual([ids(late), doubts(late)], [['n', 'a', 'b'], ['b back']]);
});
test('Where two old tabs are as likely, nothing is deleted without a question', () => {
  // One tab has deleted "b" and added "y". What the other one stores after deleting "b" could be either of them.
  const now = withSeen(vaultOf(entry('a'), entry('b')), 't', 1), old = opened(vaultText(now)), one = { ...without(old, 'b'), entries: [entry('y'), entry('a')] };
  const versions = [now, stored(without(old, 'b')), stored(one)], vault = joinOldTab(versions[2], versions.slice(0, 2), vaultOf(entry('a')));
  const joined = joinOldTab(stored(without(old, 'b')), versions, vault);
  assert.deepEqual([ids(joined), doubts(joined)], [['y', 'a'], ['y maybe']]);
});
test('A vault that 1.2.0 or 1.1.0 has stored says less, so the question names what can have been there', () => {
  const first = withSeen(vaultOf(entry('a')), 't', 1), now = withSeen({ ...first, entries: [entry('c'), ...first.entries] }, 't', 2);
  const versions = [first, now].map((vault) => readVault(text120(vault))), empty = stored({ ...opened(text120(first)), entries: [] });
  // The tab stores after every deletion, and nothing with one entry was there but the first vault.
  const joined = joinOldTab(empty, versions, versions[1]);
  assert.deepEqual([ids(joined), doubts(joined)], [['c', 'a'], ['a deleted']]);
  const late = joinOldTab(empty, versions.slice(1), versions[1]);
  assert.deepEqual([ids(late), doubts(late)], [['c', 'a'], ['c maybe', 'a maybe']]);
  // Two old tabs: this one knew only "a", and what the other has stored without any mark is no reason to delete.
  const plain = stored(opened(JSON.stringify(vaultOf(entry('a'), entry('b'), entry('d'))))), theirs = stored(opened(JSON.stringify(vaultOf(entry('x'), entry('a')))));
  const guess = joinOldTab(theirs, [plain], plain);
  assert.deepEqual([ids(guess), doubts(guess)], [['x', 'a', 'b', 'd'], ['b maybe', 'd maybe']]);
});
test('With several old tabs, locking and reloading, nothing is lost and nothing that was deleted comes back without a question', () => {
  let state = 11;
  const random = (count) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 65536) % count; };
  let asked = 0, told = 0;
  for (let round = 0; round < 500; round++) {
    let vault = withSeen(vaultOf(entry('p0'), entry('p1')), 'page', 1), text = vaultText(vault), versions = [vault], count = 1, made = 0;
    // The user has chosen to keep those in `kept`, and is not asked about them again.
    const tabs = [], all = new Set(['p0', 'p1']), deleted = new Set(), kept = new Set(), read = new Set(), log = [];
    const store = (next) => { vault = withSeen(next, 'page', ++count); text = vaultText(vault); versions = [...versions, vault]; };
    for (let step = 0; step < 18; step++) {
      const at = random(tabs.length || 1), old = tabs[at], what = random(9);
      if (what === 0) { all.add(`n${made}`); log.push(`page adds n${made}`); store({ ...vault, entries: [entry(`n${made++}`), ...vault.entries] }); }
      else if (what === 1 && vault.entries.length) { const { id } = vault.entries[random(vault.entries.length)]; deleted.add(id); kept.delete(id); store(without(vault, id)); log.push(`page deletes ${id}`); }
      else if (what === 2 && tabs.length < 3) { log.push(`open ${tabs.length}: ${ids(readVault(text))}`); tabs.push(opened(text)); tabs.at(-1).entries.forEach(({ id }) => read.add(id)); }
      else if (what === 3) { vault = readVault(text); versions = [vault]; log.push('reload'); }
      else if (what === 4 && doubtsOf(vault).length) {
        const { name, item } = doubtsOf(vault)[0], isDeleted = Boolean(random(2));
        if (isDeleted) { deleted.add(item.id); kept.delete(item.id); } else kept.add(item.id);
        store(answerDoubts(vault, [name], isDeleted));
        log.push(`answer ${item.id} ${isDeleted}`);
      } else if (old) {
        if (random(3) && old.entries.length) { const { id } = old.entries[random(old.entries.length)]; deleted.add(id); tabs[at] = without(old, id); log.push(`tab ${at} deletes ${id}`); }
        else { const item = entry(`o${made++}`); read.add(item.id); all.add(item.id); tabs[at] = { ...old, entries: [item, ...old.entries] }; log.push(`tab ${at} adds ${item.id}`); }
        text = JSON.stringify(tabs[at]);
        const theirs = readVault(text), joined = joinOldTab(theirs, versions, vault);
        versions = [...versions, theirs];
        store(joined);
      }
      const open = new Map(doubtsOf(vault).map(({ item, why }) => [item.id, why])), here = new Set(ids(vault)), say = `round ${round}, step ${step}: ${ids(vault)} | ${doubts(vault)} | ${log.join(', ')}`;
      for (const id of here) if (deleted.has(id) && !kept.has(id)) assert.ok(open.has(id), `${id} is back. ${say}`);
      for (const id of all) if (!deleted.has(id)) assert.ok(here.has(id), `${id} is lost. ${say}`);
      for (const [id, why] of open) { asked++; assert.ok(read.has(id), `${id} was never in an old tab. ${say}`); if (why === 'deleted') { told++; assert.ok(deleted.has(id), `${id} was not deleted. ${say}`); } }
    }
  }
  assert.ok(asked > 500 && told > 300, `${asked} questions, ${told} of them sure`);
});
