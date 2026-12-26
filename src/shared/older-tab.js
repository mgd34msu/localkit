// Lists beside a tab that still runs version 1.1.0. Such a tab reads a list once and stores all of it with every change. So it
// drops what was added elsewhere since then, and brings back what was deleted there. Which of the two it was cannot be seen in
// the list, so the user is asked. This compares the lists. No page access.
//
// A list comes as parts, [{ id, name, item, without }]: `id` is the same for equal items and does not say what is in them,
// so that nothing deleted stays readable. `name` is for the user, and without() returns the whole value without this item. A note holds
//   missing  [{ id, name, item }], what such a tab has dropped and nobody has decided about yet,
//   back     ids of what was deleted and such a tab has stored again,
//   gone     ids of what was deleted, for as long as such a tab may still have it.
import { markOfText } from './stored.js';
import { sameState } from './studio.js';

const GONE = 100;
export const emptyNote = () => ({ missing: [], back: [], gone: [] });
// The parts of `list` that `other` does not have. An item can be there more than once.
function rest(list, other) {
  const counts = new Map();
  for (const { id } of other) counts.set(id, (counts.get(id) || 0) + 1);
  return list.filter(({ id }) => { const count = counts.get(id) || 0; if (count) counts.set(id, count - 1); return !count; });
}
const short = ({ id, name, item }) => ({ id, name, item });
// An older tab has stored `after` in the place of `before`. With `isLive` nothing else was stored in between. Then a list
// that lacks one item and is the same otherwise comes from a tab that has read `before` and deleted this item.
export function afterOlderTab(note, before, after, value, isLive) {
  const lost = rest(before, after).filter(({ id }) => !note.back.includes(id)), here = new Set(after.map(({ id }) => id));
  const isSure = isLive && lost.length === 1 && sameState(lost[0].without(), value);
  const back = [...new Set([...note.back, ...rest(after, before).map(({ id }) => id).filter(id => note.gone.includes(id))])].filter(id => here.has(id));
  return {
    missing: [...rest(note.missing, rest(after, before)), ...(isSure ? [] : lost.map(short))],
    back,
    gone: note.gone.filter(id => !back.includes(id)),
  };
}
// This version has stored `after` in the place of `before`.
export function afterOwnChange(note, before, after) {
  const added = rest(after, before), here = new Set(after.map(({ id }) => id)), fresh = new Set(added.map(({ id }) => id));
  const lost = rest(before, after).filter(({ isDraft }) => !isDraft).map(({ id }) => id);
  return {
    missing: rest(note.missing, added),
    back: note.back.filter(id => here.has(id)),
    gone: [...new Set([...note.gone, ...lost])].filter(id => !fresh.has(id)).slice(-GONE),
  };
}
// The user does not want these missing items, or wants to keep these that are back.
export const withoutMissing = (note, ids) => ({ ...note, missing: note.missing.filter(({ id }) => !ids.includes(id)), gone: [...note.gone, ...note.missing.map(({ id }) => id).filter(id => ids.includes(id))].slice(-GONE) });
export const withoutBack = (note, ids) => ({ ...note, back: note.back.filter(id => !ids.includes(id)) });

// ---- How to take the stored values apart, and how to put an item back
const idOf = item => markOfText(JSON.stringify(item));
export const listParts = (nameOf = String, toId = idOf) => ({
  parts: list => list.map((item, index) => ({ id: toId(item), name: nameOf(item), item, without: () => list.toSpliced(index, 1) })),
  add: (list, item) => [...list, item],
});
// { todo: [text], … }. A card that was only moved is still there.
export const boardParts = columns => ({
  parts: board => columns.flatMap(column => (board[column] || []).map((text, index, cards) => ({ id: idOf(text), name: String(text), item: { column, text }, without: () => ({ ...board, [column]: cards.toSpliced(index, 1) }) }))),
  add: (board, { column, text }) => ({ ...board, [column]: [...board[column] || [], text] }),
});
// { '2026-01-31': note }
export const dayParts = {
  parts: days => Object.entries(days).map(([day, text]) => ({ id: idOf([day, text]), name: `${day}: ${text}`, item: [day, text], without: () => { const { [day]: _, ...others } = days; return others; } })),
  add: (days, [day, text]) => ({ ...days, [day]: days[day] ? `${days[day]}\n${text}` : text }),
};
// The lines of a text. A line that was only typed on is still there, and deleted ones are not noted.
export const lineParts = {
  isText: true,
  parts: text => text.split('\n').map((line, index, lines) => ({ id: idOf(line), name: line, item: line, isDraft: true, without: () => lines.toSpliced(index, 1).join('\n') })).filter(({ item }) => item.trim()),
  add: (text, line) => text + (text && !text.endsWith('\n') ? '\n' : '') + line,
};
// What is missing without the lines that now stand in the text with something more or less at their end.
export const reallyMissing = (missing, text) => { const lines = text.split('\n').filter(line => line.trim()); return missing.filter(({ item }) => !lines.some(line => line.startsWith(item) || item.startsWith(line))); };
