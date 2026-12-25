// Reads folders with everything in them. The usual folder picker of a browser gives only a list of
// files, so folders without files never show up in it. Folders that are dropped on the page, or
// opened with showDirectoryPicker(), can be read in full.
// Also writes files into a folder that was opened that way.
import { watchFiles } from './changed-files.js';
import { splitName } from './file-names.js';
import { fileName } from './words.js';

const dropped = entry => ({
  name: entry.name,
  folder: entry.isDirectory,
  file: () => new Promise((resolve, reject) => entry.file(resolve, reject)),
  async children() {
    const reader = entry.createReader(), all = [];
    // Each call gives at most 100 entries.
    for (;;) {
      const some = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
      if (!some.length) return all.map(dropped);
      all.push(...some);
    }
  },
});
const opened = handle => ({
  name: handle.name,
  folder: handle.kind === 'directory',
  file: () => handle.getFile(),
  async children() {
    const all = [];
    for await (const child of handle.values()) all.push(opened(child));
    return all;
  },
});

// Returns a list of files whose webkitRelativePath is set as by the folder picker. The list has the
// extra property `folders`: { path, files, folders, unread } for each folder, with the numbers of its
// direct files and subfolders. `unread` has the paths of files that could not be read and are not in the list.
// With `foldersOnly` the list has only the files that lie beside the folders.
async function readTree(roots, { foldersOnly = false } = {}) {
  const files = [], folders = [], unread = [], pending = roots.map(node => ({ node, path: node.name })).reverse();
  while (pending.length) {
    const { node, path } = pending.pop();
    if (!node.folder) {
      try { files.push(await node.file()); } catch { unread.push(path); }
      continue;
    }
    const found = { path, files: 0, folders: 0, unread: false };
    folders.push(found);
    let children = [];
    try { children = await node.children(); } catch { found.unread = true; }
    children.sort((a, b) => a.name < b.name ? -1 : 1);
    const inside = children.filter(child => !child.folder);
    found.files = inside.length;
    found.folders = children.length - inside.length;
    if (!foldersOnly) for (const file of await Promise.all(inside.map(child => child.file().catch(() => { found.unread = true; unread.push(`${path}/${child.name}`); })))) {
      if (file) files.push(Object.defineProperty(file, 'webkitRelativePath', { value: `${path}/${file.name}`, configurable: true }));
    }
    pending.push(...children.filter(child => child.folder).map(child => ({ node: child, path: `${path}/${child.name}` })).reverse());
  }
  watchFiles(files);
  return Object.assign(files, { folders, unread });
}
// Both are for a drop event and have to be called directly in it, because the browser clears the data
// afterwards. droppedFolders() gives a promise as above, or null when no folder was dropped.
const entriesOf = transfer => Array.from(transfer.items || [], item => item.kind === 'file' ? item.webkitGetAsEntry?.() : null).filter(Boolean);
export const hasFolder = transfer => entriesOf(transfer).some(entry => entry.isDirectory);
export const droppedFolders = (transfer, options) => hasFolder(transfer) ? readTree(entriesOf(transfer).map(dropped), options) : null;
export const openedFolder = (handle, options) => readTree([opened(handle)], options);

const isThere = async read => {
  try { await read(); return true; } catch (error) {
    if (error?.name === 'NotFoundError') return false;
    if (error?.name === 'TypeMismatchError') return true;
    throw error;
  }
};
// Writes result files ([{ name, blob }]) into an opened folder. Paths such as 'en/readme.txt' become subfolders. Files that
// are there already stay: the new file gets a number, as in 'readme-2.txt'. Returns { saved, renamed, failed }: the paths
// written, those among them that got a number, and [{ name, error }] for files that could not be written.
export async function saveToFolder(folder, files) {
  const saved = [], renamed = [], failed = [], folders = new Map([['', { handle: folder, path: '' }]]);
  const numbers = new Map();
  // The first free name; `isFree` is asked for each one.
  async function freeName(key, name, isFree) {
    const { stem, extension } = splitName(name);
    for (let number = numbers.get(key) || 1; ; number++) {
      const next = number === 1 ? name : `${stem}-${number}${extension}`;
      if (await isFree(next)) { numbers.set(key, number + 1); return next; }
    }
  }
  async function subfolder(parent, part, key) {
    if (!folders.has(key)) {
      let handle;
      // A file can have the name of the folder.
      const name = await freeName('/' + key, part, async next => {
        try { handle = await parent.handle.getDirectoryHandle(next, { create: true }); return true; } catch (error) { if (error?.name === 'TypeMismatchError') return false; throw error; }
      });
      folders.set(key, { handle, path: `${parent.path}${name}/` });
    }
    return folders.get(key);
  }
  for (const [index, { name, blob }] of files.entries()) {
    try {
      const parts = name.split('/').filter(part => part.trim() && !['.', '..'].includes(part.trim())).map(part => fileName(part)), last = parts.pop() || 'file';
      let target = folders.get(''), key = '';
      for (const part of parts) target = await subfolder(target, part, key += (key && '/') + part);
      const { handle, path } = target;
      const free = await freeName(`${path}${last}`.toLowerCase(), last, async next => !await isThere(() => handle.getFileHandle(next)));
      const file = await handle.getFileHandle(free, { create: true });
      let writable;
      try {
        writable = await file.createWritable();
        await writable.write(blob);
        await writable.close();
      } catch (error) {
        await writable?.abort?.().catch(() => {});
        // Do not leave an empty file behind.
        await handle.removeEntry?.(free).catch(() => {});
        throw error;
      }
      saved.push(path + free);
      if (path + free !== [...parts, last].join('/')) renamed.push(path + free);
    } catch (error) {
      failed.push({ name, error });
      // The rest would fail for the same reason.
      if (['NotAllowedError', 'QuotaExceededError'].includes(error?.name)) { failed.push(...files.slice(index + 1).map(file => ({ name: file.name, error }))); break; }
    }
  }
  return { saved, renamed, failed };
}
