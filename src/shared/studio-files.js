// What src/autosave.js stores of a Studio project: which files belong to it, and descriptions that are too long for
// localStorage. No page access.
// Each function gets the description that a Studio has stored and returns the ids of the files it names. Version 1.1.0
// named them by their place in the project and did not always write the name down.
const list = value => Array.isArray(value) ? value : [];
const named = {
  image: ({ layers }) => list(layers).flatMap((layer, i) => [layer?.file || (layer?.hasCanvas && `image-layer-${i}`), layer?.filterMask?.file]),
  pdf: ({ order, source, annotations }) => list(order).length ? [source || 'pdf-src', ...list(annotations).flatMap(page => [...list(page?.images).map(image => image?.blob), page?.scribble])] : [],
  audio: ({ tracks }) => list(tracks).map((track, i) => track?.file || `audio-track-${i}`),
  video: ({ clips, subFile, subName }) => [...list(clips).map((clip, i) => clip?.fileId || `video-clip-${i}`), subFile || (subName && 'video-subs')],
  gif: ({ delays, files }) => list(delays).map((_, i) => files?.[i] || `gif-frame-${i}`),
  social: ({ hasSubject, subjectFile }) => [hasSubject && (subjectFile || 'social-subject')],
  document: ({ logo, watermark }) => [logo?.id, watermark?.id],
};
// What is left of a project without its files: a design without its picture, or the text layers of an image.
const partly = { image: ({ layers }) => list(layers).some(layer => layer && !layer.file && !layer.hasCanvas), social: () => true, document: () => true };

// Returns { files, partly }. `slot` is the name of the Studio, with a number for further projects.
export function studioFiles(slot, state) {
  const studio = slot.replace(/(?<!\d)\d+$/, ''), files = named[studio]?.(state || {}) || [];
  return { files: [...new Set(files.filter(id => typeof id === 'string' && id))], partly: Boolean(partly[studio]?.(state || {})) };
}
// ---- A project whose files are still being read
// A Studio shows a stored project before its files are there: a design without its picture, or a timeline without its clips.
// `begun` is what it had then, and `now` is what it has at this moment. Returns the stored state with what the user has changed
// since, or the stored state itself when that is nothing. What was added to a list that is still empty comes behind the stored
// entries, as in the Studios.
const isPlain = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
export function withChanges(stored, begun, now) {
  if (JSON.stringify(begun) === JSON.stringify(now)) return stored;
  if ([stored, begun, now].every(Array.isArray) && !begun.length) return [...stored, ...now];
  if (![stored, begun, now].every(isPlain)) return now;
  return Object.fromEntries(Object.keys({ ...stored, ...now }).map(key => [key, withChanges(stored[key], begun[key], now[key])]));
}
// The names of files are never used again for another content. Those of version 1.1.0 were.
export const isOwnName = id => /-[a-z0-9]{8,}$/.test(id);

// ---- Long descriptions
// src/autosave.js stores a long description { savedAt, projectTitle, ...rest } in a file and keeps { savedAt, projectTitle,
// inFile } in localStorage. A page that closes cannot finish a new file. It adds `change` instead: [start, end, text], the
// number of characters that stayed the same at the start and at the end of the rest, and what is between them now.
const HEAD = /^\{"savedAt":\d+,"projectTitle":"(?:[^"\\]|\\.)*",/;
export const describeAs = (savedAt, title, rest) => `{"savedAt":${savedAt},"projectTitle":${JSON.stringify(title)},${rest.slice(1)}`;
// The rest as JSON, or '' when the text does not begin like that.
export const restOf = text => { const [head] = HEAD.exec(text) || []; return head ? '{' + text.slice(head.length) : ''; };
export function changeBetween(old, now) {
  const most = Math.min(old.length, now.length);
  let start = 0, end = 0;
  while (start < most && old.charCodeAt(start) === now.charCodeAt(start)) start++;
  while (end < most - start && old.charCodeAt(old.length - 1 - end) === now.charCodeAt(now.length - 1 - end)) end++;
  return [start, end, now.slice(start, now.length - end)];
}
// The whole description as text, from the short one and the text in its file.
export function wholeText({ savedAt, projectTitle, change }, inFile) {
  const rest = Array.isArray(change) ? restOf(inFile) : '';
  if (!rest) return Array.isArray(change) ? '' : inFile;
  const [start, end, text] = change;
  return describeAs(savedAt, projectTitle, rest.slice(0, start) + text + rest.slice(rest.length - end));
}
