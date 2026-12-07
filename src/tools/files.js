import { text, field, files, number, choice, toggle, tool, download, bytesOf, requireFile, asHex, basename } from './schema.js';

export const tools = {};
const single = files();
const multi = files('', true);
const archive = files('application/zip,.zip', false, 'Choose a ZIP archive');
const key = field('password', 'Password (optional)', '', 'password');
const namesOnly = value => value.replaceAll('\\', '/').split('/').map(part => part.replace(/[<>:"|?*\u0000-\u001f]/g, '_')).filter(part => part && part !== '.' && part !== '..').join('/');
export async function packageFiles(items, title = 'archive', password = '') {
  const { ZipWriter, BlobWriter, BlobReader } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/zip'));
  const used = new Set();
  for (const [index, item] of items.entries()) {
    const original = namesOnly(item.name) || 'file';
    let name = original, suffix = 1;
    while (used.has(name)) name = `${index + 1}-${suffix++}-${original}`;
    used.add(name);
    await writer.add(name, new BlobReader(item.blob), { useWebWorkers: false, ...(password ? { password, encryptionStrength: 3 } : {}) });
  }
  return download(title + '.zip', await writer.close());
}
tools['zip-create'] = tool('Bundle files into a ZIP archive with optional AES encryption.', [multi, { ...files('', true, 'Add a folder', 'folder'), directory: true }, key, field('name', 'ZIP name', 'archive')], async ({ files, folder, name, password }) => {
  const items = [...files, ...folder];
  requireFile(items);
  return { stats: { Files: items.length }, files: [await packageFiles(items.map(blob => ({ name: blob.webkitRelativePath || blob.name, blob })), namesOnly(name).split('/').at(-1) || 'archive', password)] };
});
for (const id of ['zip-tool', 'zip-browser']) tools[id] = tool('Inspect ZIP entries and extract matching files.', [archive, key, field('filter', 'Filename contains (optional)'), toggle('extract', 'Extract matching files', id === 'zip-tool')], async ({ files, password, filter, extract }, { progress }) => {
  const file = requireFile(files, 'ZIP archive');
  const { ZipReader, BlobReader, BlobWriter } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new BlobReader(file));
  try {
    const entries = (await reader.getEntries()).filter(entry => entry.filename.toLowerCase().includes(filter.toLowerCase()));
    const downloadable = entries.filter(entry => !entry.directory);
    const declaredSize = downloadable.reduce((sum, entry) => sum + entry.uncompressedSize, 0);
    if (extract && declaredSize > 536870912) throw new Error('This selection expands beyond 512 MB. Filter the entries to extract a smaller group.');
    const results = [];
    if (extract) for (const [i, entry] of downloadable.entries()) {
      progress(`Extracting ${i + 1} of ${downloadable.length}…`);
      const value = await entry.getData(new BlobWriter(), { password: password || undefined, checkSignature: true, useWebWorkers: false });
      results.push(download(namesOnly(entry.filename) || 'file', value));
    }
    return { stats: { Entries: entries.length, 'Expanded bytes': declaredSize }, table: { headers: ['Entry', 'Bytes', 'Compressed', 'Encrypted'], rows: entries.map(entry => [entry.filename, entry.uncompressedSize, entry.compressedSize, entry.encrypted ? 'Yes' : 'No']) }, files: results.length > 5 ? [await packageFiles(results, 'extracted')] : results };
  } finally { await reader.close(); }
});
function hexGrid(bytes, offset = 0) {
  const rows = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const row = bytes.subarray(i, i + 16);
    rows.push((offset + i).toString(16).padStart(8, '0') + '  ' + asHex(row).match(/../g).join(' ').padEnd(47) + '  |' + Array.from(row, byte => byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : '.').join('') + '|');
  }
  return rows.join('\n');
}
for (const id of ['file-inspector', 'file-type-detector', 'hex-viewer']) {
  tools[id] = tool(id === 'file-type-detector' ? 'Identify recognized file signatures independently of the filename.' : 'Inspect file metadata and view raw bytes in hexadecimal.', [single, ...(id !== 'file-type-detector' ? [number('offset', 'Start byte', 0, { min: 0 }), number('length', 'Bytes to show', 512, { min: 1, max: 65536 })] : [])], async ({ files, offset = 0, length }) => {
    const file = requireFile(files);
    const { fileTypeFromBlob } = await import('file-type');
    const signature = await fileTypeFromBlob(file).catch(() => null);
    return { stats: { Name: file.name, Bytes: file.size, 'Reported MIME': file.type || '—', 'Detected MIME': signature?.mime || 'Unknown', 'Detected extension': signature?.ext || '—', Modified: new Date(file.lastModified).toLocaleString() },
      ...(length ? { text: hexGrid(await bytesOf(file.slice(offset, offset + length)), offset) } : {}) };
  });
}
for (const id of ['folder-inspector', 'file-size-analyzer']) tools[id] = tool('List file sizes, relative paths and the combined total.', [id === 'folder-inspector' ? { ...files('', true, 'Choose a folder'), directory: true } : multi], ({ files }) => {
  requireFile(files);
  const table = files.map(file => [file.webkitRelativePath || file.name, file.size, file.type || 'Unknown']).sort((a, b) => b[1] - a[1]);
  return { stats: { Files: files.length, Bytes: files.reduce((sum, file) => sum + file.size, 0) }, table: { headers: ['Name', 'Bytes', 'Type'], rows: table } };
});
tools['batch-rename'] = tool('Rename a group of files and download the renamed copies in a ZIP archive.', [multi, field('find', 'Replace text'), field('replace', 'Replacement'), field('prefix', 'Prefix'), field('suffix', 'Suffix'), toggle('sequence', 'Add sequence numbers'), choice('letterCase', 'Filename case', ['Keep', 'Lowercase', 'Uppercase'])], async ({ files, find, replace, prefix, suffix, sequence, letterCase }) => {
  requireFile(files);
  const items = files.map((blob, index) => {
    const name = basename(blob.name);
    const extension = blob.name.slice(name.length);
    const renamed = prefix + (sequence ? String(index + 1).padStart(3, '0') + '-' : '') + (find ? name.replaceAll(find, () => replace) : name) + suffix;
    const output = letterCase === 'Lowercase' ? renamed.toLowerCase() : letterCase === 'Uppercase' ? renamed.toUpperCase() : renamed;
    return { name: output + extension, blob };
  });
  return { table: { headers: ['Original', 'Renamed'], rows: items.map(item => [item.blob.name, item.name]) }, files: [await packageFiles(items, 'renamed')] };
});
async function fileHash(file) {
  const { sha256 } = await import('@noble/hashes/sha2.js');
  const hash = sha256.create();
  const reader = file.stream().getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
    }
    return asHex(hash.digest());
  } finally { reader.releaseLock(); }
}
tools['duplicate-files'] = tool('Find files with the same content using SHA-256.', [multi], async ({ files }, { progress }) => {
  const groups = new Map();
  for (const [i, file] of files.entries()) {
    progress(`Hashing file ${i + 1} of ${files.length}…`);
    const hash = await fileHash(file);
    if (!groups.has(hash)) groups.set(hash, []);
    groups.get(hash).push(file.name);
  }
  const rows = [...groups].filter(([, names]) => names.length > 1).map(([hash, names]) => [names.join(', '), names.length, hash]);
  return { stats: { 'Duplicate groups': rows.length }, table: { headers: ['Files', 'Count', 'SHA-256'], rows } };
});
tools['file-compare'] = tool('Compare two files by size, SHA-256 and first differing byte.', [single, { ...single, id: 'other', label: 'Choose comparison file' }], async ({ files, other }) => {
  const a = requireFile(files, 'first file'), b = requireFile(other, 'second file');
  const [aHash, bHash] = await Promise.all([fileHash(a), fileHash(b)]);
  let offset = 0;
  if (aHash !== bHash) {
    const chunkSize = 1024 * 1024;
    outer: while (offset < Math.min(a.size, b.size)) {
      const [left, right] = await Promise.all([bytesOf(a.slice(offset, offset + chunkSize)), bytesOf(b.slice(offset, offset + chunkSize))]);
      for (let i = 0; i < Math.min(left.length, right.length); i++) {
        if (left[i] !== right[i]) { offset += i; break outer; }
      }
      offset += Math.min(left.length, right.length);
    }
  }
  return { stats: { Identical: aHash === bHash && a.size === b.size ? 'Yes' : 'No', 'First difference': aHash === bHash ? '—' : offset, 'First bytes': a.size, 'Second bytes': b.size }, table: { headers: ['File', 'SHA-256'], rows: [[a.name, aHash], [b.name, bHash]] } };
});
