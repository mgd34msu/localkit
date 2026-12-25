// Says what was left out of a file. main.js needs this for every tool, and svg.js only loads with a run.
export const removedNote = (removed, name = 'this SVG') => removed.length ? `Left out of ${name}: ${removed.join(', ')}.` : undefined;

// What imageOf() had to leave out of each SVG file, so that every tool can say it, whatever else its result holds.
const leftOut = new WeakMap();
export const rememberRemoved = (file, removed) => { if (removed.length) leftOut.set(file, removed); };
// The same for a sentence about another kind of file, such as a TIFF that ends early.
export const rememberNote = (file, note) => { leftOut.set(file, note); };
// Returns the tools with a run() that adds the note about left-out parts to the result.
export const withRemovedNotes = tools => Object.fromEntries(Object.entries(tools).map(([id, item]) => [id, !item.run || !item.fields?.some(field => field.type === 'files') ? item : { ...item, async run(values, ...rest) {
  const chosen = Object.values(values).flat().filter(value => value instanceof Blob);
  for (const file of chosen) leftOut.delete(file);
  const result = await item.run(values, ...rest);
  const changed = [...new Set(chosen)].filter(file => leftOut.has(file));
  if (!changed.length) return result;
  const several = chosen.length > 1;
  const notes = changed.slice(0, 5).map(file => typeof leftOut.get(file) === 'string' ? (several ? file.name + ': ' : '') + leftOut.get(file) : removedNote(leftOut.get(file), several ? file.name : undefined));
  if (changed.length > 5) notes.push(`Parts are also missing from ${changed.length - 5} more files.`);
  const shown = result && typeof result === 'object' ? result : { text: String(result ?? '') };
  return { ...shown, note: [shown.note, ...notes].filter(Boolean).join(' ') };
} }]));
