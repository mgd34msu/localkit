// What a tab with version 1.1.0 drops from a stored list or brings back, without a browser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { afterOlderTab, afterOwnChange, boardParts, dayParts, emptyNote, lineParts, listParts, reallyMissing, withoutBack, withoutMissing } from '../../src/shared/older-tab.js';

const names = (note) => note.missing.map(({ name }) => name);
const kinds = {
  list: [listParts(({ name }) => name), (...texts) => texts.map((name) => ({ name }))],
  board: [boardParts(['todo', 'doing']), (...texts) => ({ todo: texts, doing: [] })],
  days: [dayParts, (...texts) => Object.fromEntries(texts.map((text) => [`day ${text}`, text]))],
};
for (const [kind, [{ parts, add }, make]] of Object.entries(kinds)) {
  const older = (note, before, after, isLive = true) => afterOlderTab(note, parts(before), parts(after), after, isLive), own = (note, before, after) => afterOwnChange(note, parts(before), parts(after));
  const is = (note) => names(note).map((name) => name.split(' ').at(-1));
  test(`${kind}: what an older tab did not know is missing, and one deleted item is not`, () => {
    assert.deepEqual(is(older(emptyNote(), make('a', 'b'), make('a', 'x'))), ['b']);
    assert.deepEqual(is(older(emptyNote(), make('a', 'b'), make('a'))), [], 'deleted there');
    assert.deepEqual(is(older(emptyNote(), make('a', 'b'), make('a'), false)), ['b'], 'nobody has seen what was stored in between');
    assert.deepEqual(is(older(emptyNote(), make('a', 'b', 'c'), make('a'))), ['b', 'c']);
  });
  test(`${kind}: a missing item stays in question until it is there again or left out`, () => {
    const note = older(emptyNote(), make('a', 'b'), make('a', 'x')), [{ item, id }] = note.missing;
    assert.deepEqual(is(older(note, make('a', 'x'), make('a'))), ['b'], 'the older tab goes on');
    assert.deepEqual(is(own(note, make('a', 'x'), make('a', 'x', 'y'))), ['b'], 'a change here');
    const back = add(make('a', 'x'), item);
    assert.deepEqual(parts(back).map((part) => part.id).sort(), parts(make('a', 'b', 'x')).map((part) => part.id).sort());
    assert.deepEqual(is(own(note, make('a', 'x'), back)), []);
    const left = withoutMissing(note, [id]);
    assert.deepEqual([is(left), left.gone], [[], [id]]);
    assert.deepEqual(older(left, make('a', 'x'), make('a', 'x', 'b')).back, [id], 'another older tab still has it');
  });
  test(`${kind}: what was deleted here comes back only with a question`, () => {
    const [{ id }] = parts(make('b')), deleted = own(emptyNote(), make('a', 'b'), make('a')), note = older(deleted, make('a'), make('a', 'b', 'x'));
    assert.deepEqual([note.back, note.gone, is(note)], [[id], [], []]);
    assert.deepEqual(withoutBack(note, [id]).back, []);
    assert.deepEqual(own(note, make('a', 'b', 'x'), make('a', 'x')), { missing: [], back: [], gone: [id] });
    // Added again here, it is no longer a deleted one.
    assert.deepEqual(own(deleted, make('a'), make('a', 'b')).gone, []);
  });
}
test('The note about deleted items does not hold what was in them', () => {
  const { parts } = listParts(({ name }) => name), before = [{ name: 'Private' }, { name: 'Other' }], note = afterOwnChange(emptyNote(), parts(before), parts(before.slice(1)));
  assert.equal(note.gone.length, 1);
  assert.ok(!JSON.stringify(note).includes('Private'));
  const line = afterOlderTab(emptyNote(), lineParts.parts('a\nPrivate'), lineParts.parts('b'), 'b', true);
  assert.ok(!JSON.stringify(withoutMissing(line, line.missing.map(({ id }) => id))).includes('Private'));
});
test('A card that an older tab has moved is still there, and a new one that it did not know is missing', () => {
  const { parts } = boardParts(['todo', 'doing']), after = { todo: [], doing: ['a'] }, note = afterOlderTab(emptyNote(), parts({ todo: ['a', 'b'], doing: [] }), parts(after), after, true);
  assert.deepEqual(names(note), ['b']);
});
test('Lines that were only typed on are not missing', () => {
  const { parts, add } = lineParts, check = (before, after) => names({ missing: reallyMissing(afterOlderTab(emptyNote(), parts(before), parts(after), after, true).missing, after) });
  assert.deepEqual(check('one\nimportant', 'one!'), ['important']);
  assert.deepEqual(check('one\ntwo', 'one\ntwo and more'), []);
  assert.deepEqual(check('one\ntwo', 'one'), []);
  assert.equal(add(add('', 'a'), 'b'), 'a\nb');
  assert.equal(add('a\n', 'b'), 'a\nb');
});
