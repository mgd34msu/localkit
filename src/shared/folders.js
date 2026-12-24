// Reads folders with everything in them. The usual folder picker of a browser gives only a list of
// files, so folders without files never show up in it. Folders that are dropped on the page, or
// opened with showDirectoryPicker(), can be read in full.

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
// direct files and subfolders. With `foldersOnly` the list itself stays empty.
async function readTree(roots, { foldersOnly = false } = {}) {
  const files = [], folders = [], pending = roots.map(node => ({ node, path: node.name })).reverse();
  while (pending.length) {
    const { node, path } = pending.pop();
    if (!node.folder) { files.push(await node.file()); continue; }
    const found = { path, files: 0, folders: 0, unread: false };
    folders.push(found);
    let children = [];
    try { children = await node.children(); } catch { found.unread = true; }
    children.sort((a, b) => a.name < b.name ? -1 : 1);
    const inside = children.filter(child => !child.folder);
    found.files = inside.length;
    found.folders = children.length - inside.length;
    if (!foldersOnly) for (const file of await Promise.all(inside.map(child => child.file().catch(() => { found.unread = true; })))) {
      if (file) files.push(Object.defineProperty(file, 'webkitRelativePath', { value: `${path}/${file.name}`, configurable: true }));
    }
    pending.push(...children.filter(child => child.folder).map(child => ({ node: child, path: `${path}/${child.name}` })).reverse());
  }
  files.folders = folders;
  return files;
}
// Both are for a drop event and have to be called directly in it, because the browser clears the data
// afterwards. droppedFolders() gives a promise as above, or null when no folder was dropped.
const entriesOf = transfer => Array.from(transfer.items || [], item => item.kind === 'file' ? item.webkitGetAsEntry?.() : null).filter(Boolean);
export const hasFolder = transfer => entriesOf(transfer).some(entry => entry.isDirectory);
export const droppedFolders = (transfer, options) => hasFolder(transfer) ? readTree(entriesOf(transfer).map(dropped), options) : null;
export const openedFolder = (handle, options) => readTree([opened(handle)], options);
