import { text, field, files, number, choice, toggle, tool, download, bytesOf, requireFile, asHex, basename, fromHex } from './schema.js';

export const tools = {};
const single = files();
const multi = files('', true);
const archive = files('application/zip,.zip', false, 'Choose a ZIP archive');
const key = field('password', 'Password (optional)', '', 'password', { optional: true });
const namesOnly = value => value.replaceAll('\\', '/').split('/').map(part => part.replace(/[<>:"|?*\u0000-\u001f]/g, '_')).filter(part => part && part !== '.' && part !== '..').join('/');
const EXTRACT_LIMIT = 536870912;
const plural = (count, word) => count === 1 ? `1 ${word}` : `${count} ${word.replace(/y$/, 'ie')}s`;
// Tools without a filter field extract as many files as fit in memory and say how many are left.
function withinLimit(entries) {
  let total = 0;
  const kept = entries.filter(entry => total + entry.size <= EXTRACT_LIMIT && ((total += entry.size), true));
  const left = entries.length - kept.length;
  return { kept, note: left ? `${plural(left, 'file')} did not fit in the 512 MB limit and ${left === 1 ? 'was' : 'were'} not extracted.` : '' };
}
// Gives repeated paths a number before the extension. The last copy keeps the plain name, because
// that is the one other programs leave behind when they unpack the archive.
function numberCopies(paths) {
  const taken = new Set(paths), last = new Map(paths.map((path, index) => [path, index]));
  return paths.map((path, index) => {
    if (last.get(path) === index) return path;
    const [, stem, extension] = path.match(/^(.*?[^/])(\.[^./]*)?$/s) || [null, path, ''];
    let name, number = 1;
    do name = `${stem} (${number++})${extension || ''}`; while (taken.has(name));
    taken.add(name);
    return name;
  });
}
const COPIES = 'All copies are offered. The last one keeps the plain name.';
function repeatedNote(entries, ending) {
  const counts = new Map();
  for (const entry of entries) if (entry.read) counts.set(entry.name, (counts.get(entry.name) || 0) + 1);
  const repeated = [...counts].filter(([, count]) => count > 1);
  if (!repeated.length) return '';
  const [[name, count]] = repeated;
  return (repeated.length === 1 ? `"${name}" is in this archive ${count} times. ` : `${repeated.length} paths are in this archive more than once, for example "${name}". `) + ending;
}
const entryKind = entry => ({ file: 'File', folder: 'Directory', symlink: entry.link ? 'Link to ' + entry.link : 'Link', hardlink: entry.link ? 'Same file as ' + entry.link : 'Hard link', other: 'Device or other special file' })[entry.type];
async function readTarFile(file) {
  const { readTar } = await import('../shared/tar.js');
  const { gunzip, isGzip } = await import('../shared/gzip.js');
  let bytes = await bytesOf(file), ignored = 0;
  const compressed = isGzip(bytes);
  if (compressed) ({ bytes, ignored } = await gunzip(bytes));
  const { entries, complete } = readTar(bytes);
  const links = entries.filter(entry => !entry.read && entry.type !== 'folder').length;
  const notes = [
    links ? `${plural(links, 'link or special file').replace('link or special files', 'links or special files')} ${links === 1 ? 'is' : 'are'} listed but cannot be downloaded.` : '',
    complete ? '' : 'The archive has no end mark. If it was cut off, files are missing from this list.',
    ignored ? `${plural(ignored, 'byte')} after the gzip data ${ignored === 1 ? 'was' : 'were'} ignored.` : '',
  ];
  return { entries, compressed, notes };
}
// Hard links in TAR files with xz or bzip2 compression, which libarchive.js reads without the target.
function hardLinkNote(entries) {
  const count = entries.filter(entry => entry.type === 'hardlink' && !entry.link).length;
  return count ? `${count === 1 ? '1 hard link (a second name for a file in this archive)' : count + ' hard links (second names for files in this archive)'} cannot be unpacked from this kind of archive. The ${count === 1 ? 'file itself is there under its' : 'files themselves are there under their'} other name${count === 1 ? '' : 's'}.` : '';
}
// Names and dates of the files in a ZIP, in the order of their data. libarchive.js does not give
// dates and reads every name as UTF-8. `own` marks names stored in another way, and `assumed` those
// that do not say how, which are read as CP437.
async function zipList(file) {
  const { ZipReader, BlobReader } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new BlobReader(file));
  try {
    return (await reader.getEntries()).sort((a, b) => a.offset - b.offset).map(entry => {
      const assumed = !entry.filenameUTF8 && /[^\0-\x7f]/.test(entry.filename);
      return { name: entry.filename, size: entry.uncompressedSize, assumed, own: assumed || entry.extraFieldUnicodePath?.valid, mtime: Math.floor(entry.lastModDate.getTime() / 1000) };
    });
  }
  catch { return []; }
  finally { await reader.close(); }
}
// Lists any archive as { entries, note }. The entries are like those of readTar(), but `mtime` is
// undefined when the date is not known. TAR files are read here, because libarchive.js does not give
// link targets.
async function readArchive(file) {
  const { isTar, readTar } = await import('../shared/tar.js');
  const { gunzip, isGzip } = await import('../shared/gzip.js');
  const head = await bytesOf(file.slice(0, 512));
  let tar = isTar(head) ? await bytesOf(file) : null;
  if (isGzip(head)) {
    const { bytes } = await gunzip(await bytesOf(file));
    if (isTar(bytes)) tar = bytes;
  }
  if (tar) return { entries: readTar(tar).entries, note: '' };
  let listed = [];
  if (head[0] === 0x50 && head[1] === 0x4b) {
    // Without the list at its end, libarchive.js reports every file of a ZIP with 0 bytes.
    const end = await bytesOf(file.slice(-65558));
    if (!end.some((byte, i) => byte === 0x50 && end[i + 1] === 0x4b && end[i + 2] === 5 && end[i + 3] === 6)) throw new Error('This ZIP archive is cut off: the list of files at its end is missing.');
    listed = await zipList(file);
  }
  const { Archive } = await import('libarchive.js');
  Archive.init({ workerUrl: '/libarchive/worker-bundle.js' });
  const archive = await Archive.open(file);
  try {
    // extractFiles() of the package builds an object keyed by path, which loses empty folders and
    // repeated paths. The list of its worker has every entry.
    const found = await archive.client.extractFiles();
    if (!found.length) throw new Error('No files could be read. The archive is empty, damaged or of an unknown kind.');
    const inOrder = listed.length === found.length && found.every(({ type, fileData }, i) => type !== 'FILE' || fileData.length === listed[i].size);
    const byName = new Map(listed.map(({ name, mtime }) => [name, mtime]));
    const entries = found.map(({ path, type, fileData }, i) => {
      // Hard links have no type in this list.
      const kind = type === 'DIR' || path.endsWith('/') ? 'folder' : type === 'FILE' ? 'file' : type === 'SYMBOLIC_LINK' ? 'symlink' : type ? 'other' : 'hardlink';
      return { name: inOrder && listed[i].own ? listed[i].name : path, type: kind, size: kind === 'file' ? fileData.length : 0, mtime: inOrder ? listed[i].mtime : byName.get(path), link: '', read: kind === 'file' ? () => fileData : null };
    });
    return { entries, note: inOrder && listed.some(entry => entry.assumed) ? 'Some file names in this ZIP do not say which encoding they use. They were read as CP437, the usual one, so some letters may be wrong.' : '' };
  } finally { await archive.close(); }
}
const mailHead = (mail, keys) => keys.map(name => mail.headers[name.toLowerCase()] ? `${name}: ${mail.headers[name.toLowerCase()]}` : null).filter(Boolean).join('\n');
tools['eml-viewer'] = tool('Read an email file: headers, body, and downloadable attachments.', [files('.eml', false, 'Choose an email (.eml)')], async ({ files: chosen }) => {
  const file = requireFile(chosen, 'email file');
  const { parseMail } = await import('../shared/mail.js');
  const mail = parseMail(await bytesOf(file));
  const { headers, bodyText, attachments, notes } = mail;
  if (!Object.keys(headers).length) throw new Error('No mail headers were found. The file may not be an email (.eml).');
  return { stats: { From: headers.from || '—', Subject: headers.subject || '—', Date: headers.date || '—', Attachments: attachments.length }, text: `${mailHead(mail, ['From', 'To', 'Cc', 'Subject', 'Date'])}\n\n${bodyText}`, files: attachments.map(part => download(part.filename, part.bytes, part.type)), note: notes.join(' ') };
});
tools['mbox-viewer'] = tool('List every message in an mbox mailbox file with readable bodies.', [files('.mbox', false, 'Choose an mbox file')], async ({ files: chosen }, { progress }) => {
  const file = requireFile(chosen, 'mbox file');
  const { parseMail, splitMbox } = await import('../shared/mail.js');
  const raw = splitMbox(await bytesOf(file));
  if (!raw.length) throw new Error('No messages were found. A mailbox file has a line such as "From name@example.com Mon Jan 1 10:00:00 2024" before each message.');
  const rows = [], bodies = [], notes = new Set();
  for (const [index, bytes] of raw.entries()) {
    if (index % 200 === 0) { progress?.(`Reading message ${index + 1} of ${raw.length}…`); await new Promise(resolve => setTimeout(resolve)); }
    const mail = parseMail(bytes);
    rows.push([mail.headers.from || '—', mail.headers.subject || '—', mail.headers.date || '—']);
    const names = mail.attachments.map(part => part.filename).join(', ');
    bodies.push([mailHead(mail, ['From', 'To', 'Subject', 'Date']), names && `Attachments: ${names}`].filter(Boolean).join('\n') + `\n\n${mail.bodyText}`);
    if (mail.notes.length) notes.add(`Message ${index + 1}: ${mail.notes.join(' ')}`);
  }
  // A page cannot show the text of a very large mailbox, so the rest goes into a file.
  let shown = 0;
  for (let length = 0; shown < bodies.length && (!shown || length + bodies[shown].length <= 1000000); shown++) length += bodies[shown].length;
  const divider = '\n\n---\n\n';
  const all = [...notes];
  if (all.length > 5) all.splice(5, all.length, `${all.length - 5} more messages have similar problems.`);
  if (shown < bodies.length) all.unshift(`The text shows the first ${shown} of ${bodies.length} messages. The file holds all of them.`);
  return { stats: { Messages: bodies.length }, table: { headers: ['From', 'Subject', 'Date'], rows }, text: bodies.slice(0, shown).join(divider), note: all.join(' '),
    ...(shown < bodies.length ? { files: [download(basename(file.name) + '.txt', new Blob(bodies.flatMap((body, i) => i ? [divider, body] : [body]), { type: 'text/plain' }))] } : {}) };
});
tools['7z-browser'] = tool('Browse and extract 7z and other libarchive archives (zip, tar, rar) locally.', [files('.7z,.zip,.tar,.tar.gz,.tgz,.rar', false, 'Choose an archive')], async ({ files: chosen }) => {
  const file = requireFile(chosen, 'archive');
  const { entries, note } = await readArchive(file);
  const found = entries.filter(entry => entry.read), folders = entries.filter(entry => entry.type === 'folder').length;
  const names = numberCopies(found.map(entry => entry.name));
  return { stats: { Files: found.length, ...(folders ? { Folders: folders } : {}) }, table: { headers: ['Path', 'Size (bytes)', 'Type'], rows: entries.map(entry => [entry.name, entry.size, entryKind(entry)]) }, files: found.map((entry, i) => download(namesOnly(names[i]) || 'file', entry.read())),
    note: [note, repeatedNote(entries, COPIES), hardLinkNote(entries)].filter(Boolean).join(' ') };
});
tools['archive-converter'] = tool('Convert an archive between ZIP and TAR without leaving the browser.', [files('.zip,.tar,.tgz,.tar.gz,.7z,.rar', false, 'Choose an archive'), choice('target', 'Convert to', ['ZIP', 'TAR'])], async ({ files: chosen, target }) => {
  const file = requireFile(chosen, 'archive');
  const { entries: listed, note: namesNote } = await readArchive(file);
  const entries = listed.map(entry => ({ ...entry, name: entry.name.replace(/^(\.?\/)+/, '') })).filter(entry => entry.name && entry.name !== '.');
  const names = numberCopies(entries.filter(entry => entry.read).map(entry => entry.name));
  const items = [], folders = new Set();
  const now = Math.floor(Date.now() / 1000);
  let left = 0;
  for (const { name, type, link, mode, mtime: stored, read } of entries) {
    const mtime = Number.isFinite(new Date(stored * 1000).getTime()) ? stored : now;
    const folder = name.replace(/\/*$/, '/');
    if (read) items.push({ name: names.shift(), data: read(), mode, mtime });
    else if (type === 'folder') { if (!folders.has(folder)) { folders.add(folder); items.push({ name: folder, type, mode, mtime }); } }
    else if (type === 'symlink' && link && target === 'TAR') items.push({ name, type, link, mode, mtime });
    else if (type !== 'hardlink' || link) left++;
  }
  const undated = entries.some(entry => entry.mtime === undefined && (entry.read || entry.type === 'folder'));
  const note = [namesNote, repeatedNote(entries, 'All copies were kept. The last one keeps the plain name.'), left ? `${left === 1 ? '1 link or special file was' : left + ' links or special files were'} left out.` : '', hardLinkNote(entries), undated ? 'The dates of the files could not be read from this kind of archive, so they have the current time.' : ''].filter(Boolean).join(' ');
  const base = basename(file.name.replace(/\.tar\.\w+$/i, '.tar')) || 'archive';
  if (target === 'ZIP') {
    const { ZipWriter, BlobWriter, BlobReader } = await import('@zip.js/zip.js');
    const writer = new ZipWriter(new BlobWriter('application/zip'));
    for (const item of items) await writer.add(item.name, item.type === 'folder' ? undefined : new BlobReader(new Blob([item.data])), { directory: item.type === 'folder', useWebWorkers: false, lastModDate: new Date(item.mtime * 1000) });
    return { stats: { Entries: items.length }, files: [download(`${base}.zip`, await writer.close(), 'application/zip')], note };
  }
  const { writeTar } = await import('../shared/tar.js');
  return { stats: { Entries: items.length }, files: [download(`${base}.tar`, new Blob(writeTar(items), { type: 'application/x-tar' }))], note };
});
tools['cbz-reader'] = tool('Read a comic archive (CBZ): page count, sizes, and dimensions.', [files('.cbz,.zip', false, 'Choose a CBZ file')], async ({ files: chosen }) => {
  const file = requireFile(chosen, 'CBZ file');
  const { ZipReader, BlobReader, BlobWriter } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new BlobReader(file));
  try {
    const entries = (await reader.getEntries()).filter(entry => !entry.directory);
    const rows = [];
    let total = 0;
    for (const [index, entry] of entries.entries()) {
      total += entry.uncompressedSize || 0;
      let dims = '—';
      try {
        const blob = await entry.getData(new BlobWriter());
        const bitmap = await createImageBitmap(blob);
        dims = `${bitmap.width}x${bitmap.height}`;
        bitmap.close?.();
      } catch { /* not an image entry */ }
      rows.push([index + 1, basename(entry.filename), entry.uncompressedSize, dims]);
    }
    return { stats: { Pages: entries.length, 'Total bytes': total }, table: { headers: ['Page', 'Entry', 'Bytes', 'Dimensions'], rows }, text: entries.map(entry => entry.filename).join('\n') };
  } finally { await reader.close(); }
});
tools['cbz-creator'] = tool('Pack page images into a CBZ comic archive.', [files('image/*', true, 'Choose page images'), field('name', 'Archive name', 'comic')], async ({ files: chosen, name }) => {
  const list = Array.isArray(chosen) ? chosen : chosen ? [chosen] : [];
  if (!list.length) throw new Error('Choose at least one page image.');
  const { ZipWriter, BlobWriter, BlobReader } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/x-cbz'));
  const seen = new Map();
  for (const file of list) {
    let entryName = basename(file.name) || 'page';
    if (seen.has(entryName)) { const n = seen.get(entryName) + 1; seen.set(entryName, n); entryName = entryName.replace(/(\.[^.]+)$/, `-${n}$1`); }
    else seen.set(entryName, 1);
    await writer.add(entryName, new BlobReader(file), { useWebWorkers: false });
  }
  const blob = await writer.close();
  return { stats: { Pages: list.length }, files: [download(`${name.trim() || 'comic'}.cbz`, blob, 'application/x-cbz')] };
});
tools['dicom-viewer'] = tool('Inspect a DICOM file: metadata elements and a pixel preview image.', [files('.dcm,.dicom', false, 'Choose a DICOM file')], async ({ files: chosen }) => {
  const file = requireFile(chosen, 'DICOM file');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const tag4 = offset => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (bytes.length < 132 || tag4(128) !== 'DICM') throw new Error('Not a DICOM file (missing DICM preamble).');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const textDecoder = new TextDecoder();
  const tagName = (g, e) => ({ '00080060': 'Modality', '00080020': 'StudyDate', '00080030': 'StudyTime', '00100010': 'PatientName', '00100020': 'PatientID', '00100030': 'PatientBirthDate', '00100040': 'PatientSex', '0020000d': 'StudyInstanceUID', '00280010': 'Rows', '00280011': 'Columns', '00280100': 'BitsAllocated', '00280103': 'PixelRepresentation', '00280002': 'SamplesPerPixel' }[`${g.toString(16).padStart(4, '0')}${e.toString(16).padStart(4, '0')}`] || '');
  const longVR = new Set(['OB', 'OW', 'OF', 'SQ', 'UC', 'UR', 'UT', 'UN']);
  const textVR = new Set(['PN', 'LO', 'CS', 'DA', 'TM', 'UI', 'SH', 'ST', 'LT', 'UT', 'AS', 'IS', 'DS', 'AE']);
  const display = (vr, start, len) => {
    if (vr === 'US') return String(view.getUint16(start, true));
    if (vr === 'UL') return String(view.getUint32(start, true));
    if (vr === 'OW' || vr === 'OB' || vr === 'OF') return `<${len} bytes>`;
    if (textVR.has(vr)) return textDecoder.decode(bytes.subarray(start, start + len)).replace(/[\0 ]+$/, '');
    return asHex(bytes.subarray(start, Math.min(start + len, start + 16))) + (len > 16 ? '…' : '');
  };
  const elements = [];
  let pixel = null, bigEndian = false;
  let pos = 132, explicit = true;
  while (pos + 8 <= bytes.length && elements.length < 2000) {
    const group = view.getUint16(pos, true), elem = view.getUint16(pos + 2, true);
    let vr = '', len, headerLen;
    if (explicit) {
      vr = String.fromCharCode(bytes[pos + 4], bytes[pos + 5]);
      if (longVR.has(vr)) { len = view.getUint32(pos + 8, true); headerLen = 12; }
      else { len = view.getUint16(pos + 6, true); headerLen = 8; }
    } else { len = view.getUint32(pos + 4, true); headerLen = 8; }
    if (len === 0xffffffff) throw new Error('DICOM element with undefined length is not supported.');
    const start = pos + headerLen;
    if (start + len > bytes.length) throw new Error('DICOM file is truncated.');
    elements.push({ tag: `${group.toString(16).padStart(4, '0')},${elem.toString(16).padStart(4, '0')}`, name: tagName(group, elem), vr, value: display(vr, start, len) });
    if (group === 2 && elem === 0x0010) {
      const ts = textDecoder.decode(bytes.subarray(start, start + len)).replace(/\0+$/, '');
      if (ts === '1.2.840.10008.1.2') explicit = false;
      else if (ts === '1.2.840.10008.1.2.2') bigEndian = true;
    }
    if (group === 0x7fe0 && elem === 0x0010) pixel = { start, len };
    pos = start + len;
  }
  const byName = name => elements.find(entry => entry.name === name)?.value;
  const filesOut = [];
  const rows = Number(byName('Rows')), cols = Number(byName('Columns')), bits = Number(byName('BitsAllocated')) || 8, samples = Math.max(1, Number(byName('SamplesPerPixel')) || 1);
  if (pixel && rows > 0 && cols > 0) {
    const canvas = document.createElement('canvas');
    canvas.width = cols; canvas.height = rows;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(cols, rows);
    for (let i = 0; i < rows * cols; i++) {
      let gray;
      if (bits === 16) gray = view.getUint16(pixel.start + i * samples * 2, !bigEndian) >> 8;
      else gray = bytes[pixel.start + i * samples] || 0;
      const out = i * 4;
      image.data[out] = gray; image.data[out + 1] = gray; image.data[out + 2] = gray; image.data[out + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    let outCanvas = canvas;
    const scale = Math.max(1, Math.min(64, Math.floor(512 / Math.max(rows, cols)) || 1));
    if (scale > 1) {
      const big = document.createElement('canvas');
      big.width = cols * scale; big.height = rows * scale;
      const bctx = big.getContext('2d');
      bctx.imageSmoothingEnabled = false;
      bctx.drawImage(canvas, 0, 0, big.width, big.height);
      outCanvas = big;
    }
    const blob = await new Promise(resolve => outCanvas.toBlob(resolve, 'image/png'));
    if (blob) filesOut.push(download('dicom-preview.png', blob, 'image/png'));
  }
  const stats = {};
  for (const key of ['Modality', 'PatientName', 'PatientID', 'StudyDate', 'Rows', 'Columns', 'BitsAllocated']) {
    const value = byName(key);
    if (value !== undefined) stats[key] = value;
  }
  stats.Elements = elements.length;
  return { stats, table: { headers: ['Tag', 'Element', 'VR', 'Value'], rows: elements.map(entry => [entry.tag, entry.name || '—', entry.vr || '—', entry.value]) }, files: filesOut };
});
export async function packageFiles(items, title = 'archive', password = '') {
  const { ZipWriter, BlobWriter, BlobReader } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/zip'));
  const used = new Set();
  for (const [index, item] of items.entries()) {
    const original = namesOnly(item.name) || 'file';
    let name = original, suffix = 1;
    while (used.has(name)) name = original.replace(/[^/]*$/, file => `${index + 1}-${suffix++}-${file}`);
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

tools['checksum-manifest'] = tool('Generate a SHA256SUMS manifest, or verify files against one.', [choice('mode', 'Mode', ['Generate manifest', 'Verify manifest']), multi, text('manifest', 'Manifest to verify (one "hash  filename" per line)', '361047ceaff1adbef29551ac6f99b950615581fb4a83f36ae5cea10e82f2b220  alpha.txt')], async ({ mode, files, manifest }, { progress }) => {
  requireFile(files, 'file');
  if (mode === 'Generate manifest') {
    const linesOut = [];
    for (const [index, file] of files.entries()) {
      progress?.(`Hashing ${index + 1} of ${files.length}…`);
      linesOut.push(`${await fileHash(file)}  ${file.webkitRelativePath || file.name}`);
    }
    const text = linesOut.join('\n') + '\n';
    return { stats: { Files: files.length }, text, files: [download('SHA256SUMS', text, 'text/plain')] };
  }
  const expected = new Map();
  for (const raw of manifest.split(/\r?\n/)) {
    const match = raw.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/i);
    if (match) expected.set(match[2].trim().replace(/^\.\//, ''), match[1].toLowerCase());
  }
  if (!expected.size) throw new Error('No SHA-256 entries were found in the manifest.');
  const present = new Map(files.map(file => [file.webkitRelativePath || file.name, file]));
  const rows = [];
  for (const [name, hash] of expected) {
    const file = present.get(name) || present.get(name.split('/').at(-1));
    if (!file) { rows.push([name, hash, 'Missing']); continue; }
    const actual = await fileHash(file);
    rows.push([name, hash, actual === hash ? 'OK' : 'MISMATCH']);
  }
  return { stats: { Entries: rows.length, OK: rows.filter(row => row[2] === 'OK').length, Problems: rows.filter(row => row[2] !== 'OK').length }, table: { headers: ['File', 'Expected SHA-256', 'Result'], rows }, text: rows.some(row => row[2] !== 'OK') ? undefined : 'Every file matches the manifest.' };
});
tools['tar-tool'] = tool('Create or browse TAR and TAR.GZ archives.', [choice('mode', 'Mode', ['Create', 'Browse']), multi, files('.tar,.tar.gz,.tgz', false, 'Archive to browse', 'archiveFile'), toggle('gzip', 'Gzip the archive (create mode)', true), field('name', 'Archive name', 'archive')], async ({ mode, files, archiveFile, gzip, name }, { progress }) => {
  if (mode === 'Browse') {
    const { entries, notes } = await readTarFile(requireFile(archiveFile, 'TAR archive'));
    const { kept, note } = withinLimit(entries.filter(entry => entry.read));
    const names = numberCopies(kept.map(entry => entry.name));
    const outputs = kept.map((entry, i) => download(namesOnly(names[i]) || 'file', entry.read()));
    return { stats: { Entries: entries.length }, table: { headers: ['Entry', 'Bytes', 'Type'], rows: entries.map(entry => [entry.name, entry.size, entryKind(entry)]) }, files: outputs.length > 5 ? [await packageFiles(outputs, 'extracted')] : outputs, note: [note && note + ' TAR Browser can extract them in smaller groups with its filter.', repeatedNote(kept, COPIES), ...notes].filter(Boolean).join(' ') };
  }
  if (mode === 'Create') {
    requireFile(files, 'file');
    const { writeTar } = await import('../shared/tar.js');
    const paths = files.map(file => file.webkitRelativePath || file.name);
    const names = numberCopies([...paths].reverse()).reverse();
    const renamed = paths.find((path, i) => path !== names[i]);
    const items = [];
    for (const [index, file] of files.entries()) {
      progress?.(`Adding ${index + 1} of ${files.length}…`);
      items.push({ name: names[index], data: await bytesOf(file), mtime: Math.floor(file.lastModified / 1000) || 0 });
    }
    let archive = new Blob(writeTar(items), { type: 'application/x-tar' });
    if (gzip) archive = await new Response(archive.stream().pipeThrough(new CompressionStream('gzip')), { headers: { 'Content-Type': 'application/gzip' } }).blob();
    const title = (name.trim() || 'archive').replace(/\.(tar\.gz|tgz|tar)$/i, '');
    return { stats: { Files: files.length, 'Uncompressed bytes': items.reduce((sum, item) => sum + item.data.length, 0) }, files: [download(title + (gzip ? '.tar.gz' : '.tar'), archive)],
      note: renamed ? `Some chosen files have the same name, for example "${renamed}". The first one keeps it, and the others have a number in the archive.` : '' };
  }
  throw new Error('Choose an archive file to browse.');
});
tools['tar-browser'] = tool('List and extract entries from a TAR or TAR.GZ archive.', [files('.tar,.tar.gz,.tgz', false, 'Choose a TAR archive'), field('filter', 'Filename contains (optional)'), toggle('extract', 'Extract matching files', true)], async ({ files, filter, extract }, { progress }) => {
  const { entries: all, compressed, notes } = await readTarFile(requireFile(files, 'TAR archive'));
  const entries = all.filter(entry => entry.name.toLowerCase().includes((filter || '').toLowerCase()));
  if (!entries.length) throw new Error(`No entry name contains "${filter}".`);
  const downloadable = entries.filter(entry => entry.read);
  const outputs = [];
  if (extract) {
    if (downloadable.reduce((sum, entry) => sum + entry.size, 0) > EXTRACT_LIMIT) throw new Error('This selection expands beyond 512 MB. Filter the entries to extract a smaller group.');
    const names = numberCopies(downloadable.map(entry => entry.name));
    for (const [index, entry] of downloadable.entries()) {
      progress?.(`Extracting ${index + 1} of ${downloadable.length}…`);
      outputs.push(download(namesOnly(names[index]) || 'file', entry.read()));
    }
  }
  return { stats: { Entries: entries.length, Compressed: compressed ? 'gzip' : 'none' }, table: { headers: ['Entry', 'Bytes', 'Type'], rows: entries.map(entry => [entry.name, entry.size, entryKind(entry)]) }, files: outputs.length > 5 ? [await packageFiles(outputs, 'extracted')] : outputs, note: [extract && repeatedNote(entries, COPIES), ...notes].filter(Boolean).join(' ') };
});
tools['decompress-tool'] = tool('Compress or decompress files with gzip, deflate, or raw deflate streams.', [choice('mode', 'Mode', ['Decompress', 'Compress']), choice('format', 'Format', ['gzip', 'deflate', 'deflate-raw']), files('', false, 'Choose a file')], async ({ mode, format, files }) => {
  const file = requireFile(files, 'file');
  const bytes = await bytesOf(file);
  let output, ignored = 0;
  if (mode === 'Decompress' && format === 'gzip') {
    const { gunzip, isGzip } = await import('../shared/gzip.js');
    if (!isGzip(bytes)) throw new Error('This file could not be decompressed as gzip. Check the format matches the source.');
    ({ bytes: output, ignored } = await gunzip(bytes));
  } else {
    const stream = new Blob([bytes]).stream().pipeThrough(mode === 'Compress' ? new CompressionStream(format) : new DecompressionStream(format));
    try { output = new Uint8Array(await new Response(stream).arrayBuffer()); }
    catch { throw new Error('This file could not be decompressed as ' + format + '. Check the format matches the source.'); }
  }
  const base = file.name.replace(/\.(gz|deflate|zz)$/i, '').replace(/\.deflate-raw$/i, '');
  const name = mode === 'Decompress' ? (base === file.name ? file.name + '.out' : base) : file.name + (format === 'gzip' ? '.gz' : format === 'deflate' ? '.deflate' : '.deflate-raw');
  return { stats: { Input: bytes.length, Output: output.length, Format: format }, files: [download(name, output)], note: ignored ? `${plural(ignored, 'byte')} after the gzip data ${ignored === 1 ? 'was' : 'were'} ignored.` : '' };
});
tools['zip-doctor'] = tool('Verify every entry in a ZIP archive and report corrupt files.', [archive, key], async ({ files, password }, { progress }) => {
  const file = requireFile(files, 'ZIP archive');
  const { ZipReader, BlobReader, BlobWriter } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new BlobReader(file));
  try {
    const entries = await reader.getEntries();
    const rows = [];
    let ok = 0;
    for (const [index, entry] of entries.entries()) {
      progress?.(`Checking ${index + 1} of ${entries.length}…`);
      if (entry.directory) { rows.push([entry.filename, 'OK (directory)']); ok++; continue; }
      try {
        const data = await entry.getData(new BlobWriter(), { password: password || undefined, checkSignature: true, useWebWorkers: false });
        const status = data.size === entry.uncompressedSize ? 'OK' : `Size mismatch (${data.size} of ${entry.uncompressedSize})`;
        if (status === 'OK') ok++;
        rows.push([entry.filename, status]);
      } catch (error) { rows.push([entry.filename, 'Corrupt: ' + error.message]); }
    }
    return { stats: { Entries: entries.length, OK: ok, Corrupt: entries.length - ok }, table: { headers: ['Entry', 'Status'], rows }, text: entries.length === ok ? 'Every entry passed verification.' : undefined };
  } finally { await reader.close(); }
});
const folderList = value => Array.isArray(value) ? value : value ? [value] : [];
const relativePath = file => file.webkitRelativePath || file.name;
tools['folder-compare'] = tool('Compare two folders by path, size, and modification time.', [{ ...files('', true, 'Choose first folder', 'folderA'), directory: true }, { ...files('', true, 'Choose second folder', 'folderB'), directory: true }, field('labelA', 'First folder label', 'A'), field('labelB', 'Second folder label', 'B')], ({ folderA, folderB, labelA, labelB }) => {
  requireFile(folderA, 'first folder');
  requireFile(folderB, 'second folder');
  const mapA = new Map(folderList(folderA).map(file => [relativePath(file), file]));
  const mapB = new Map(folderList(folderB).map(file => [relativePath(file), file]));
  const rows = [];
  let same = 0, changed = 0, onlyA = 0, onlyB = 0;
  for (const [path, fileA] of mapA) {
    const fileB = mapB.get(path);
    if (!fileB) { onlyA++; rows.push([path, fileA.size, '—', `Only in ${labelA}`]); }
    else if (fileA.size === fileB.size && Math.round(fileA.lastModified / 1000) === Math.round(fileB.lastModified / 1000)) { same++; rows.push([path, fileA.size, fileB.size, 'Same']); }
    else { changed++; rows.push([path, fileA.size, fileB.size, 'Changed']); }
  }
  for (const [path, fileB] of mapB) if (!mapA.has(path)) { onlyB++; rows.push([path, '—', fileB.size, `Only in ${labelB}`]); }
  rows.sort((x, y) => String(x[0]).localeCompare(String(y[0])));
  return { stats: { [`Only in ${labelA}`]: onlyA, [`Only in ${labelB}`]: onlyB, Changed: changed, Same: same }, table: { headers: ['Path', `${labelA} bytes`, `${labelB} bytes`, 'Status'], rows: rows.slice(0, 500) }, text: rows.map(row => `${row[3]}: ${row[0]}`).join('\n') };
});
tools['empty-folders'] = tool('List folders in a picked tree that hold no files directly, only subfolders.', [{ ...files('', true, 'Choose a folder'), directory: true }], ({ files: chosen }) => {
  requireFile(chosen, 'folder');
  const dirs = new Map();
  const ensure = dir => { if (!dirs.has(dir)) dirs.set(dir, { direct: 0, total: 0 }); return dirs.get(dir); };
  for (const file of folderList(chosen)) {
    const parts = relativePath(file).split('/').filter(Boolean);
    for (let i = 1; i < parts.length; i++) ensure(parts.slice(0, i).join('/')).total++;
    if (parts.length > 1) ensure(parts.slice(0, -1).join('/')).direct++;
  }
  const rows = [...dirs.entries()].filter(([, v]) => v.direct === 0).map(([dir, v]) => [dir, v.total]).sort((a, b) => a[0].localeCompare(b[0]));
  return { stats: { Folders: dirs.size, 'No direct files': rows.length }, table: { headers: ['Folder', 'Files beneath'], rows } };
});
tools['sums-verifier'] = tool('Verify files against a SHA-256 checksum manifest in sha256sum format.', [files('.sha256sum,.sha256,.txt', false, 'Choose checksum file'), files('', true, 'Choose the files to check', 'data')], async ({ files: chosen, data }) => {
  const sumsFile = requireFile(chosen, 'checksum file');
  const available = new Map(folderList(data).map(file => [basename(file.name), file]));
  const rows = [];
  let verified = 0, failed = 0, missing = 0;
  for (const line of (await sumsFile.text()).split(/\r?\n/).map(l => l.trim()).filter(Boolean)) {
    const m = line.match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
    if (!m) continue;
    const [, expectedRaw, name] = m;
    const file = available.get(basename(name.trim()));
    if (!file) { missing++; rows.push([name, expectedRaw, '—', 'Missing']); continue; }
    const actual = asHex(new Uint8Array(await crypto.subtle.digest('SHA-256', await bytesOf(file))));
    const ok = actual.toLowerCase() === expectedRaw.toLowerCase();
    if (ok) verified++; else failed++;
    rows.push([name, expectedRaw, actual, ok ? 'OK' : 'Mismatch']);
  }
  return { stats: { Verified: verified, Failed: failed, Missing: missing }, table: { headers: ['File', 'Expected SHA-256', 'Actual', 'Status'], rows } };
});
tools['encoding-detector'] = tool('Detect a text file encoding from its byte order mark and UTF-8 validity.', [files('', false, 'Choose a text file')], async ({ files: chosen }) => {
  const file = requireFile(chosen, 'text file');
  const bytes = await bytesOf(file);
  const { decodeText, encodingNote, isUtf8 } = await import('../shared/decode.js');
  const found = decodeText(bytes);
  return { stats: { Encoding: found.certain ? found.label : found.label + ' (likely)', 'Byte order mark': found.bom ? found.label : 'None', 'Valid UTF-8': isUtf8(bytes) ? 'Yes' : 'No', Bytes: bytes.length }, text: found.text.slice(0, 400).toWellFormed(), note: encodingNote(found) };
});
tools['eol-fixer'] = tool('Normalize line endings and trailing whitespace in a text file.', [files('.txt,.md,.js,.ts,.py,.rb,.sh,.csv,.json,.yaml,.yml,.xml,.html,.css', false, 'Choose a text file'), choice('eol', 'Line endings', ['LF', 'CRLF', 'CR']), toggle('trim', 'Trim trailing whitespace', true), toggle('finalNewline', 'End with a single newline', true)], async ({ files: chosen, eol, trim, finalNewline }) => {
  const file = requireFile(chosen, 'text file');
  const { rewriteLines } = await import('../shared/decode.js');
  const { bytes } = rewriteLines(await bytesOf(file), { ending: { LF: '\n', CRLF: '\r\n', CR: '\r' }[eol], trim, finalNewline });
  return { files: [download(file.name, bytes, 'text/plain')] };
});
tools['folder-size-report'] = tool('Report the largest files, the folder tree, or a treemap of a dropped folder.', [{ ...files('', true, 'Choose a folder'), directory: true }, choice('mode', 'Report', ['Largest files', 'Tree', 'Treemap'])], ({ files, mode }) => {
  requireFile(files, 'folder');
  const named = files.map(file => ({ path: file.webkitRelativePath || file.name, size: file.size }));
  const totalBytes = named.reduce((sum, file) => sum + file.size, 0);
  if (mode === 'Largest files') {
    const rows = [...named].sort((a, b) => b.size - a.size).slice(0, 25).map(file => [file.path, file.size, totalBytes ? Math.round(file.size / totalBytes * 1000) / 10 + '%' : '—']);
    return { stats: { Files: named.length, 'Total bytes': totalBytes }, table: { headers: ['Path', 'Bytes', 'Share'], rows } };
  }
  if (mode === 'Tree') {
    const linesOut = [];
    const root = new Map();
    for (const file of [...named].sort((a, b) => a.path.localeCompare(b.path))) {
      const parts = file.path.split('/');
      let node = root;
      parts.forEach((part, depth) => {
        if (!node.has(part)) node.set(part, new Map());
        node = node.get(part);
        if (depth === parts.length - 1) linesOut.push('  '.repeat(depth) + part + '  (' + file.size + ' B)');
        else if (!linesOut.some(line => line.startsWith('  '.repeat(depth) + part + '/'))) linesOut.push('  '.repeat(depth) + part + '/');
      });
    }
    const text = [...new Set(linesOut)].join('\n') + '\n';
    return { stats: { Files: named.length }, text, files: [download('folder-tree.txt', text, 'text/plain')] };
  }
  const canvas = document.createElement('canvas');
  canvas.width = 760; canvas.height = 440;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#101512'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const palette = ['#d3f578', '#87d8d2', '#f2ada6', '#a5bcff', '#f2d982', '#e7add7', '#c9e981', '#f2a65a'];
  const sorted = [...named].sort((a, b) => b.size - a.size).slice(0, 60);
  let x = 8, y = 8, rowWidth = 0, rowHeight = 0, rowSum = 0;
  const flushRow = () => { x = 8; y += rowHeight + 4; rowWidth = 0; rowHeight = 0; rowSum = 0; };
  for (const [index, file] of sorted.entries()) {
    const w = Math.max(26, file.size / totalBytes * (canvas.width - 16));
    if (x + w > canvas.width - 8 && rowWidth > 0) flushRow();
    const h = Math.max(22, Math.min(90, 22 + file.size / Math.max(1, sorted[0].size) * 60));
    ctx.fillStyle = palette[index % palette.length];
    ctx.globalAlpha = 0.85;
    ctx.fillRect(x, y, w - 3, h - 3);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#101512';
    ctx.font = 'bold 11px sans-serif';
    const label = file.path.split('/').at(-1);
    if (w > 70) ctx.fillText(label.slice(0, Math.floor(w / 7)), x + 5, y + 16);
    x += w; rowWidth += w; rowSum += file.size;
    rowHeight = Math.max(rowHeight, h);
    if (y > canvas.height - 30) break;
  }
  return { canvas, stats: { Files: named.length, 'Total bytes': totalBytes, Shown: sorted.length }, note: 'Strip packing, largest first. File names show when a block is wide enough.' };
});

async function averageHash(file) {
  const [{ imageOf, canvasOf }, { flattenPixels }] = await Promise.all([import('./images.js'), import('../shared/canvas.js')]);
  const image = await imageOf(file);
  try {
    const canvas = canvasOf(8, 8);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, 8, 8);
    const data = flattenPixels(ctx.getImageData(0, 0, 8, 8).data);
    const luminance = [];
    for (let i = 0; i < 64; i++) luminance.push(data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114);
    const mean = luminance.reduce((sum, value) => sum + value, 0) / 64;
    return luminance.map(value => value > mean ? 1 : 0);
  } finally { image.close?.(); }
}
tools['perceptual-duplicate-finder'] = tool('Find visually similar images with an average-hash fingerprint.', [{ ...files('image/*', true, 'Choose images') }, number('threshold', 'Max Hamming distance (0-16)', 8, { min: 0, max: 32 })], async ({ files, threshold }, { progress }) => {
  requireFile(files, 'image');
  const hashes = [];
  for (const [index, file] of files.entries()) {
    progress?.(`Fingerprinting ${index + 1} of ${files.length}…`);
    hashes.push({ name: file.name, hash: await averageHash(file).catch(() => null) });
  }
  const rows = [];
  for (let i = 0; i < hashes.length; i++) {
    for (let j = i + 1; j < hashes.length; j++) {
      if (!hashes[i].hash || !hashes[j].hash) continue;
      const distance = hashes[i].hash.reduce((sum, bit, k) => sum + (bit !== hashes[j].hash[k] ? 1 : 0), 0);
      if (distance <= Number(threshold)) rows.push([hashes[i].name, hashes[j].name, distance]);
    }
  }
  return { stats: { Images: hashes.length, 'Similar pairs': rows.length }, table: rows.length ? { headers: ['First image', 'Second image', 'Hamming distance'], rows } : undefined, text: rows.length ? undefined : 'No images were similar within the chosen threshold.' };
});
tools['hex-patcher'] = tool('Patch bytes in a file at an offset, or insert bytes there.', [single, number('offset', 'Offset (bytes)', 0, { min: 0 }), text('patch', 'Replacement bytes as hex', 'deadbeef'), choice('mode', 'Mode', ['Replace', 'Insert'])], async ({ files, offset, patch, mode }) => {
  const file = requireFile(files, 'file');
  const original = await bytesOf(file);
  const replacement = fromHex(patch.replace(/\s+/g, ''));
  const at = Math.min(Number(offset), original.length);
  const output = mode === 'Replace'
    ? Uint8Array.from([...original.subarray(0, at), ...replacement, ...original.subarray(Math.min(original.length, at + replacement.length))])
    : Uint8Array.from([...original.subarray(0, at), ...replacement, ...original.subarray(at)]);
  return { stats: { Offset: at, 'Patched bytes': replacement.length, 'New size': output.length }, files: [download(file.name, output)] };
});
tools['binary-diff'] = tool('Show the differing byte ranges between two files.', [single, { ...single, id: 'other', label: 'Choose comparison file' }], async ({ files, other }) => {
  const a = requireFile(files, 'first file'), b = requireFile(other, 'second file');
  const [left, right] = await Promise.all([bytesOf(a), bytesOf(b)]);
  const limit = Math.max(left.length, right.length);
  const ranges = [];
  let start = -1;
  for (let i = 0; i < limit; i++) {
    const differs = left[i] !== right[i];
    if (differs && start < 0) start = i;
    if (!differs && start >= 0) { ranges.push([start, i - start]); start = -1; }
  }
  if (start >= 0) ranges.push([start, limit - start]);
  const merged = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range[0] - (last[0] + last[1]) <= 4) last[1] = range[0] + range[1] - last[0];
    else merged.push([...range]);
  }
  const rows = merged.slice(0, 200).map(([offset, length]) => [offset, length, asHex(left.subarray(offset, offset + Math.min(length, 16))) || '(missing)', asHex(right.subarray(offset, offset + Math.min(length, 16))) || '(missing)']);
  const sameBytes = left.filter((byte, i) => byte === right[i]).length;
  return {
    stats: { 'First bytes': left.length, 'Second bytes': right.length, 'Differing bytes': merged.reduce((sum, range) => sum + range[1], 0), Similarity: limit ? Math.round(sameBytes / limit * 1000) / 10 + '%' : '100%' },
    table: rows.length ? { headers: ['Offset', 'Length', 'First (max 16 bytes)', 'Second (max 16 bytes)'], rows } : undefined,
    text: rows.length ? undefined : 'The two files are byte-identical.',
    files: [download('binary-diff.txt', (rows.length ? rows.map(row => `${row[0]}\t${row[1]}\t${row[2]}\t${row[3]}`).join('\n') : 'The two files are byte-identical.') + '\n', 'text/plain')],
  };
});
tools['encoding-converter'] = tool('Normalize a text file to UTF-8, detecting BOM and common legacy encodings.', [single], async ({ files }) => {
  const file = requireFile(files, 'text file');
  const bytes = await bytesOf(file);
  const { decodeText, encodingNote } = await import('../shared/decode.js');
  const found = decodeText(bytes);
  const label = found.label.replace(/^(UTF-\d+) /, '$1');
  const detected = found.encoding === 'windows-1252' ? label + ' (fallback)' : found.bom ? label + ' with BOM' : label === 'UTF-8' ? label : label + ' without BOM' + (found.certain ? '' : ' (likely)');
  return { stats: { Detected: detected, 'Input bytes': bytes.length, 'Characters': [...found.text].length }, text: found.text, files: [download(basename(file.name) + '.utf8.txt', found.text, 'text/plain')], note: encodingNote(found) };
});
tools['line-ending-converter'] = tool('Convert line endings to LF, CRLF, or CR and report the mix per file.', [multi, choice('target', 'Target ending', ['LF', 'CRLF', 'CR'])], async ({ files, target }) => {
  requireFile(files, 'file');
  const { rewriteLines } = await import('../shared/decode.js');
  const ending = { LF: '\n', CRLF: '\r\n', CR: '\r' }[target];
  const rows = [], outputs = [];
  for (const file of files) {
    const { bytes, lf, crlf, cr } = rewriteLines(await bytesOf(file), { ending });
    rows.push([file.name, lf, crlf, cr]);
    outputs.push(download(file.name, bytes, 'text/plain'));
  }
  return { stats: { Files: files.length, Target: target }, table: { headers: ['File', 'LF', 'CRLF', 'CR'], rows }, files: outputs.length > 5 ? [await packageFiles(outputs, 'line-endings')] : outputs };
});
tools['mojibake-fixer'] = tool('Repair double-encoded UTF-8 text (mojibake).', [text('input', 'Mangled text', 'caf\u00c3\u00a9 \u00e2\u0080\u0094 d\u00c3\u00a9j\u00c3\u00a0vu')], async ({ input }) => {
  const { repairMojibake } = await import('../shared/decode.js');
  const { text, repaired } = repairMojibake(input);
  if (!repaired && /[^\0-\x7f]/.test(input)) throw new Error('This text could not be repaired as double-encoded UTF-8. It may already be correct.');
  return { text, stats: { Changed: repaired ? 'Yes' : 'No' } };
});
const windowsReserved = new Set(['CON', 'PRN', 'AUX', 'NUL', ...Array.from({ length: 9 }, (_, i) => 'COM' + (i + 1)), ...Array.from({ length: 9 }, (_, i) => 'LPT' + (i + 1))]);
function sanitizeFilename(name, mode) {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let clean = stem;
  if (mode === 'Slugify') clean = clean.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'file';
  else if (mode === 'Spaces to dashes') clean = clean.trim().replace(/\s+/g, '-');
  else clean = clean.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/\.+$/, '');
  if (windowsReserved.has(clean.toUpperCase())) clean += '_';
  const maxStem = Math.max(10, 200 - ext.length);
  clean = clean.slice(0, maxStem);
  return clean + ext;
}
tools['filename-sanitizer'] = tool('Sanitize file names for Windows, slugs, or dash spacing, and download the renamed copies.', [multi, choice('mode', 'Sanitizing', ['Windows-safe', 'Slugify', 'Spaces to dashes'])], async ({ files, mode }) => {
  requireFile(files, 'file');
  const items = files.map(file => ({ name: sanitizeFilename(file.name, mode), blob: file }));
  return { stats: { Files: items.length, Changed: items.filter(item => item.name !== item.blob.name).length }, table: { headers: ['Original', 'Sanitized'], rows: items.map(item => [item.blob.name, item.name]) }, files: [await packageFiles(items, 'sanitized-names')] };
});
tools['exif-date-renamer'] = tool('Rename photos by capture date from a filename template, delivered as a ZIP.', [files('image/*,.heic,.heif', true, 'Choose photos'), field('template', 'Name template', '{date}_{name}'), choice('fallback', 'Missing date', ['Use file date', 'Keep original name'])], async ({ files, template, fallback }) => {
  requireFile(files, 'photo');
  const { parse } = await import('exifr');
  const used = new Map();
  const items = [];
  for (const file of files) {
    const meta = await parse(file, { tiff: true, exif: true }).catch(() => null);
    const taken = meta?.DateTimeOriginal || meta?.CreateDate || meta?.ModifyDate;
    const date = taken instanceof Date ? taken : fallback === 'Use file date' ? new Date(file.lastModified) : null;
    const stamp = date ? `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}_${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}${String(date.getSeconds()).padStart(2, '0')}` : '';
    const ext = file.name.slice(file.name.lastIndexOf('.'));
    let name = template.replaceAll('{date}', stamp).replaceAll('{name}', basename(file.name)).replaceAll('{ext}', ext.replace(/^\./, ''));
    if (!name.includes('.')) name += ext;
    const count = used.get(name) || 0;
    used.set(name, count + 1);
    if (count) { const dot = name.lastIndexOf('.'); name = name.slice(0, dot) + '-' + (count + 1) + name.slice(dot); }
    items.push({ name: namesOnly(name), blob: file });
  }
  return { stats: { Files: files.length }, table: { headers: ['Original', 'Renamed'], rows: items.map(item => [item.blob.name, item.name]) }, files: [await packageFiles(items, 'by-date')] };
});
function parseIsoDirectory(bytes, extent, size) {
  const decoder = new TextDecoder();
  const entries = [];
  let offset = extent * 2048;
  const end = offset + size;
  while (offset + 34 <= end) {
    const recordLength = bytes[offset];
    if (!recordLength) { offset = offset - extent * 2048; offset = extent * 2048 + Math.ceil((offset + 1) / 2048) * 2048; continue; }
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, recordLength);
    const dataExtent = view.getUint32(2, true);
    const dataSize = view.getUint32(10, true);
    const flags = bytes[offset + 25];
    const nameLength = bytes[offset + 32];
    const rawName = decoder.decode(bytes.subarray(offset + 33, offset + 33 + nameLength));
    const name = rawName === '\x00' ? '.' : rawName === '\x01' ? '..' : rawName.replace(/;1$/, '');
    entries.push({ name, size: dataSize, extent: dataExtent, directory: Boolean(flags & 2), hidden: Boolean(flags & 1) });
    offset += recordLength;
  }
  return entries;
}
tools['iso-browser'] = tool('Browse files inside an ISO9660 image and extract entries.', [files('.iso', false, 'Choose an ISO image'), toggle('extract', 'Extract listed files', true)], async ({ files, extract }) => {
  const file = requireFile(files, 'ISO image');
  const bytes = await bytesOf(file);
  const sectorSize = 2048;
  const volumeOffset = 16 * sectorSize;
  if (bytes.length < volumeOffset + sectorSize || new TextDecoder().decode(bytes.subarray(volumeOffset + 1, volumeOffset + 6)) !== 'CD001') throw new Error('This does not look like an ISO9660 image (no primary volume descriptor).');
  const rootRecord = bytes.subarray(volumeOffset + 156, volumeOffset + 190);
  const view = new DataView(rootRecord.buffer, rootRecord.byteOffset, rootRecord.length);
  const rootExtent = view.getUint32(2, true);
  const rootSize = view.getUint32(10, true);
  const entries = parseIsoDirectory(bytes, rootExtent, rootSize).filter(entry => entry.name !== '.' && entry.name !== '..');
  const outputs = [];
  let note = '';
  if (extract) {
    const chosen = withinLimit(entries.filter(item => !item.directory));
    note = chosen.note;
    for (const entry of chosen.kept) {
      outputs.push(download(namesOnly(entry.name) || 'file', bytes.subarray(entry.extent * 2048, entry.extent * 2048 + entry.size)));
    }
  }
  return { stats: { Entries: entries.length, 'Root extent': rootExtent }, table: { headers: ['Name', 'Bytes', 'Kind', 'Extent'], rows: entries.map(entry => [entry.name, entry.size, entry.directory ? 'Directory' : 'File', entry.extent]) }, files: outputs.length > 5 ? [await packageFiles(outputs, 'iso-extract')] : outputs, note };
});

// Bencode parser shared by the torrent viewer (values keep raw byte spans for hashing).
function bdecode(bytes, offset = 0) {
  const token = bytes[offset];
  if (token === 105) { // i
    const end = bytes.indexOf(101, offset);
    if (end < 0) throw new Error('Malformed bencode: unterminated integer.');
    return { value: Number(new TextDecoder().decode(bytes.subarray(offset + 1, end))), next: end + 1 };
  }
  if (token === 108) { // l
    const list = [];
    let cursor = offset + 1;
    while (bytes[cursor] !== 101) {
      const item = bdecode(bytes, cursor);
      list.push(item.value);
      cursor = item.next;
    }
    return { value: list, next: cursor + 1 };
  }
  if (token === 100) { // d
    const dict = {};
    const spans = {};
    let cursor = offset + 1;
    while (bytes[cursor] !== 101) {
      const keyItem = bdecode(bytes, cursor);
      const key = btext(keyItem.value);
      const valueItem = bdecode(bytes, cursor = keyItem.next);
      dict[key] = valueItem.value;
      spans[key] = [keyItem.next, valueItem.next];
      cursor = valueItem.next;
    }
    return { value: dict, next: cursor + 1, spans };
  }
  const colon = bytes.indexOf(58, offset);
  if (colon < 0) throw new Error('Malformed bencode: missing string length separator.');
  const length = Number(new TextDecoder().decode(bytes.subarray(offset, colon)));
  if (!Number.isInteger(length) || length < 0 || colon + 1 + length > bytes.length) throw new Error('Malformed bencode: invalid string length.');
  return { value: bytes.subarray(colon + 1, colon + 1 + length), next: colon + 1 + length };
}
const btext = value => value instanceof Uint8Array ? new TextDecoder().decode(value) : String(value ?? '');
tools['torrent-viewer'] = tool('Inspect a .torrent file: trackers, files, piece map, and a magnet link.', [files('.torrent', false, 'Torrent file')], async ({ files: picked }) => {
  const file = requireFile(picked, 'torrent file');
  const bytes = await bytesOf(file);
  const parsed = bdecode(bytes);
  const root = parsed.value;
  if (!root || typeof root !== 'object' || Array.isArray(root) || !root.info) throw new Error('That file is not a torrent metainfo dictionary.');
  const info = root.info;
  const infoSpan = parsed.spans?.info;
  const infoHash = infoSpan ? asHex(new Uint8Array(await crypto.subtle.digest('SHA-1', bytes.subarray(infoSpan[0], infoSpan[1])))) : '';
  const fileRows = [];
  let total = 0;
  const visit = (node, prefix) => {
    if (Array.isArray(node.files)) node.files.forEach(child => visit(child, prefix ? prefix + '/' : ''));
    else { const path = prefix + (node.path ? node.path.map(part => btext(part)).join('/') : btext(node.name)); total += node.length || 0; fileRows.push([path, node.length ?? 0]); }
  };
  visit(info, '');
  const pieces = info.pieces instanceof Uint8Array ? info.pieces.length / 20 : 0;
  const trackers = new Set();
  if (root.announce) trackers.add(btext(root.announce));
  const tiers = root['announce-list'];
  if (Array.isArray(tiers)) tiers.flat().forEach(url => trackers.add(btext(url)));
  const magnet = infoHash ? `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(btext(info.name))}${[...trackers].map(url => '&tr=' + encodeURIComponent(url)).join('')}` : '';
  const report = { name: btext(info.name), announce: btext(root.announce), trackers: [...trackers], infoHash, pieceLength: info['piece length'], pieceCount: pieces, totalSize: total, private: Boolean(info.private), creationDate: root['creation date'] ? new Date(root['creation date'] * 1000).toISOString() : undefined, createdBy: btext(root['created by']) || undefined, comment: btext(root.comment) || undefined, encoding: btext(root.encoding) || undefined, files: fileRows.map(([path, length]) => ({ path, length })) };
  const stats = { Name: report.name, 'Total size (bytes)': total, Files: fileRows.length, Pieces: pieces, 'Piece length (bytes)': info['piece length'] ?? '', 'Info hash (SHA-1)': infoHash || 'n/a' };
  return { stats, table: { headers: ['Path', 'Bytes'], rows: fileRows }, text: (magnet ? magnet + '\n\n' : '') + JSON.stringify(report, null, 2), files: [download(basename(file.name) + '.json', JSON.stringify(report, null, 2), 'application/json')] };
});
