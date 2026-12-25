// Says what was left out of a file. main.js needs this for every tool, and svg.js only loads with a run.
export const removedNote = (removed, name = 'this SVG') => removed.length ? `Left out of ${name}: ${removed.join(', ')}.` : undefined;

// What imageOf() had to leave out of each SVG file, so that every tool can say it, whatever else its result holds.
const leftOut = new WeakMap();
export const rememberRemoved = (file, removed) => { if (removed.length) leftOut.set(file, removed); };
// The same for a sentence about another kind of file, such as a TIFF that ends early.
export const rememberNote = (file, note) => { leftOut.set(file, note); };
// One sentence for all files with the same note, with the names of the first five.
function notesOn(files, several) {
  const groups = new Map();
  for (const file of files) {
    const about = String(leftOut.get(file));
    groups.set(about, [...groups.get(about) || [], file]);
  }
  const lists = [...groups.values()], more = lists.slice(5).flat().length;
  const notes = lists.slice(0, 5).map(list => {
    const kept = leftOut.get(list[0]), names = several ? list.slice(0, 5).map(file => file.name).join(', ') + (list.length > 5 ? ` and ${list.length - 5} more ${list.length === 6 ? 'file' : 'files'}` : '') : undefined;
    return typeof kept === 'string' ? (names ? names + ': ' : '') + kept : removedNote(kept, names);
  });
  return more ? [...notes, `${more} more ${more === 1 ? 'file was' : 'files were'} not used completely either.`] : notes;
}
// Returns the tools with a run() that adds the note about left-out parts to the result.
export const withRemovedNotes = tools => Object.fromEntries(Object.entries(tools).map(([id, item]) => [id, !item.run || !item.fields?.some(field => field.type === 'files') ? item : { ...item, async run(values, ...rest) {
  const chosen = Object.values(values).flat().filter(value => value instanceof Blob);
  for (const file of chosen) leftOut.delete(file);
  const result = await item.run(values, ...rest);
  const changed = [...new Set(chosen)].filter(file => leftOut.has(file));
  if (!changed.length) return result;
  const shown = result && typeof result === 'object' ? result : { text: String(result ?? '') };
  return { ...shown, note: [shown.note, ...notesOn(changed, chosen.length > 1)].filter(Boolean).join(' ') };
} }]));
