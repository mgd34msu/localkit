import { text, field, files, number, choice, toggle, tool, download, bytesOf, requireFile, asHex, basename, encoder, fromHex, usedWith } from './schema.js';
import { nameCounter, pathsInFolder, splitName, uniqueNames } from '../shared/file-names.js';
import { areaMarks, drawKey, shortNames, wrapText, writeText } from '../shared/chart-names.js';
import { isMissingPart } from '../shared/loading.js';
import { checkStop } from '../shared/stop.js';

export const tools = {};
const single = files();
const multi = files('', true);
const archive = files('application/zip,.zip', false, 'Choose a ZIP archive');
const key = field('password', 'Password (optional)', '', 'password', { optional: true });
const namesOnly = value => value.replaceAll('\\', '/').split('/').map(part => part.replace(/[<>:"|?*\u0000-\u001f]/g, '_')).filter(part => part && part !== '.' && part !== '..').join('/');
const EXTRACT_LIMIT = 536870912;
const nameList = names => names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '');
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
  const freeName = nameCounter({ first: 1, write(path, number) {
    const [, stem, extension] = path.match(/^(.*?[^/])(\.[^./]*)?$/s) || [null, path, ''];
    return `${stem} (${number})${extension || ''}`;
  } });
  return paths.map((path, index) => {
    if (last.get(path) === index) return path;
    const name = freeName(path, other => taken.has(other));
    taken.add(name);
    return name;
  });
}
// The names under which extracted entries are offered.
const safeNames = entries => numberCopies(entries.map(entry => namesOnly(entry.name) || 'file'));
// An extracted entry for the results. `time` is its date in the archive, which packageFiles() keeps.
const extracted = (name, { read, mtime }) => ({ ...download(name, read()), ...mtime === undefined ? {} : { time: mtime * 1000 } });
// Says that such a name differs from the one in the archive.
function safeNote(entries) {
  const changed = [...new Set(entries.filter(entry => entry.read).map(entry => entry.name))].filter(name => (namesOnly(name) || 'file') !== name.replace(/^(\.?\/)+/, ''));
  if (!changed.length) return '';
  return `${changed.length === 1 ? '1 name has' : `${changed.length} names have`} characters that Windows does not accept, or parts that lead to another folder, and ${changed.length === 1 ? 'was' : 'were'} changed, for example "${changed[0]}" to "${namesOnly(changed[0]) || 'file'}".`;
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
// Says that files with the same name were given different ones.
function repeatNote(wanted, names) {
  const changed = names.filter((name, i) => name !== wanted[i]).length;
  return changed ? `${changed === 1 ? '1 file has' : `${changed} files have`} a number added to the name, because the name was already taken.` : '';
}
const ROWS_SHOWN = 2000;
const entryKind = entry => ({ file: 'File', folder: 'Directory', symlink: entry.link ? 'Link to ' + entry.link : 'Link', hardlink: entry.link ? 'Same file as ' + entry.link : 'Hard link', other: 'Device or other special file' })[entry.type];
// Reads a TAR file, which may be packed with gzip, or returns null for another file. `notes` says what is missing.
// { any: true } takes a file with a header anywhere, for the tools that read nothing else.
async function readTarData(file, signal, { any = false } = {}) {
  const { startsLikeTar, readTar } = await import('../shared/tar-files.js');
  const { gunzip, isGzip } = await import('../shared/gzip.js');
  let bytes = await bytesOf(file), ignored = 0, cut = '';
  const compressed = isGzip(bytes);
  if (compressed) {
    try { ({ bytes, ignored } = await gunzip(bytes, { signal })); }
    catch (error) {
      if (!error.data || !startsLikeTar(error.data)) throw error;
      bytes = error.data; cut = error.message;
    }
  }
  if (!any && !startsLikeTar(bytes)) return null;
  const { entries, complete, problem } = readTar(bytes);
  return { entries, compressed, notes: [cut, problem || (complete ? '' : 'The archive has no end mark. If it was cut off, files are missing from this list.'), ignored ? `${plural(ignored, 'byte')} after the gzip data ${ignored === 1 ? 'was' : 'were'} ignored.` : ''].filter(Boolean) };
}
async function readTarFile(file, signal) {
  const tar = await readTarData(file, signal, { any: true });
  const links = tar.entries.filter(entry => !entry.read && entry.type !== 'folder').length;
  if (links) tar.notes.unshift(`${plural(links, 'link or special file').replace('link or special files', 'links or special files')} ${links === 1 ? 'is' : 'are'} listed but cannot be downloaded.`);
  return tar;
}
// Hard links in TAR files with xz or bzip2 compression, which libarchive.js reads without the target.
function hardLinkNote(entries) {
  const count = entries.filter(entry => entry.type === 'hardlink' && !entry.link).length;
  return count ? `${count === 1 ? '1 hard link (a second name for a file in this archive)' : count + ' hard links (second names for files in this archive)'} cannot be unpacked from this kind of archive. The ${count === 1 ? 'file itself is there under its' : 'files themselves are there under their'} other name${count === 1 ? '' : 's'}.` : '';
}
// Names in a ZIP that do not say which encoding they use are read as CP437.
const assumedName = entry => !entry.filenameUTF8 && /[^\0-\x7f]/.test(entry.filename);
const ASSUMED = 'Some file names in this ZIP do not say which encoding they use. They were read as CP437, the usual one, so some letters may be wrong.';
// Names, dates and checksums of the files in a ZIP, in the order of their data. libarchive.js does not give
// dates, does not compare checksums and reads every name as UTF-8. `own` marks names stored in another way.
async function zipList(file) {
  const { openZip } = await import('../shared/zip.js');
  let zip;
  // libarchive.js can read some archives that zip.js refuses. Without the list at the end it reports every
  // file with 0 bytes.
  try { zip = await openZip(file); }
  catch (error) { if (error.cut || isMissingPart(error)) throw error; return []; }
  await zip.close();
  return zip.entries.sort((a, b) => a.offset - b.offset).map(entry => {
    const assumed = assumedName(entry);
    return { name: entry.filename, size: entry.uncompressedSize, crc: entry.signature, assumed, own: assumed || entry.extraFieldUnicodePath?.valid, mtime: Math.floor(entry.lastModDate.getTime() / 1000) };
  });
}
// Lists any archive as { entries, note }. The entries are like those of readTar(), but `mtime` is
// undefined when the date is not known. TAR files are read here, because libarchive.js does not give
// link targets.
async function readArchive(file, signal) {
  const { headerLike } = await import('../shared/tar-files.js');
  const { isGzip, sumSteps } = await import('../shared/gzip.js');
  const { inTurns } = await import('../shared/turns.js');
  const head = await bytesOf(file.slice(0, 512));
  const tar = isGzip(head) || headerLike(head) ? await readTarData(file, signal) : null;
  if (tar) return { entries: tar.entries, note: tar.notes.join(' ') };
  const listed = head[0] === 0x50 && head[1] === 0x4b ? await zipList(file) : [];
  const { needFiles, ofEngine } = await import('../shared/loading.js');
  await needFiles('The archive engine', ['/libarchive/worker-bundle.js', '/libarchive/libarchive.wasm']);
  const { Archive } = await ofEngine('The archive engine', import('libarchive.js'));
  Archive.init({ workerUrl: '/libarchive/worker-bundle.js' });
  const archive = await Archive.open(file);
  try {
    // extractFiles() of the package builds an object keyed by path, which loses empty folders and
    // repeated paths. The list of its worker has every entry.
    const found = await archive.client.extractFiles().catch(error => {
      const message = String(error?.message || error);
      throw new Error(/passphrase|crypt/i.test(message) ? `"${file.name}" is protected by a password, which cannot be entered here. ${listed.length ? 'ZIP Tool can extract its files with the password.' : 'LocalKit opens files with a password only in ZIP archives.'}`
        : `"${file.name}" could not be read. It is ${/truncated/i.test(message) ? 'cut off' : 'damaged or of a kind that cannot be read here'}.`);
    });
    if (!found.length) throw new Error('No files could be read. The archive is empty, damaged or of an unknown kind.');
    const inOrder = listed.length === found.length && found.every(({ type, fileData }, i) => type !== 'FILE' || fileData.length === listed[i].size);
    const byName = new Map(listed.map(({ name, mtime }) => [name, mtime]));
    const entries = found.map(({ path, type, fileData }, i) => {
      // Hard links have no type in this list.
      const kind = type === 'DIR' || path.endsWith('/') ? 'folder' : type === 'FILE' ? 'file' : type === 'SYMBOLIC_LINK' ? 'symlink' : type ? 'other' : 'hardlink';
      return { name: inOrder && listed[i].own ? listed[i].name : path, type: kind, size: kind === 'file' ? fileData.length : 0, mtime: inOrder ? listed[i].mtime : byName.get(path), link: '', read: kind === 'file' ? () => fileData : null };
    });
    const damaged = [];
    if (inOrder) await inTurns(function* () {
      for (const [i, entry] of entries.entries()) if (entry.read && (yield* sumSteps(entry.read())) !== listed[i].crc) damaged.push(entry.name);
    }(), { signal });
    return { entries, note: [inOrder && listed.some(entry => entry.assumed) ? ASSUMED : '', damaged.length ? `${damaged.length === 1 ? 'This file is' : 'These files are'} damaged, because the checksum does not match: ${nameList(damaged)}.` : ''].filter(Boolean).join(' ') };
  } finally { await archive.close(); }
}
const mailHead = (mail, keys) => keys.map(name => mail.headers[name.toLowerCase()] ? `${name}: ${mail.headers[name.toLowerCase()]}` : null).filter(Boolean).join('\n');
tools['eml-viewer'] = tool('Read an email file: headers, body, and downloadable attachments.', [files('.eml', false, 'Choose an email (.eml)')], async ({ files: chosen }) => {
  const file = requireFile(chosen, 'email file');
  const [{ parseMail }, { chosenEncoding, noteReading }] = await Promise.all([import('../shared/mail.js'), import('../shared/decode.js')]);
  const mail = parseMail(await bytesOf(file), chosenEncoding(file));
  if (mail.assumed) noteReading(file, mail.assumed, mail.assumed.sample.slice(0, 65536));
  const { headers, bodyText, attachments, notes } = mail;
  if (!Object.keys(headers).length) throw new Error('No mail headers were found. The file may not be an email (.eml).');
  return { stats: { From: headers.from || '—', Subject: headers.subject || '—', Date: headers.date || '—', Attachments: attachments.length }, text: `${mailHead(mail, ['From', 'To', 'Cc', 'Subject', 'Date'])}\n\n${bodyText}`, files: attachments.map(part => download(part.filename, part.bytes, part.type)), note: notes.join(' ') };
});
tools['mbox-viewer'] = tool('List every message in an mbox mailbox file with readable bodies.', [files('.mbox', false, 'Choose an mbox file')], async ({ files: chosen }, { progress }) => {
  const file = requireFile(chosen, 'mbox file');
  const [{ parseMail, splitMbox }, { chosenEncoding, noteReading }, { nextTurn }] = await Promise.all([import('../shared/mail.js'), import('../shared/decode.js'), import('../shared/turns.js')]);
  const raw = splitMbox(await bytesOf(file));
  if (!raw.length) throw new Error('No messages were found. A mailbox file has a line such as "From name@example.com Mon Jan 1 10:00:00 2024" before each message.');
  const rows = [], bodies = [], notes = new Set();
  let assumed;
  for (const [index, bytes] of raw.entries()) {
    if (index % 200 === 0) { progress?.(`Reading message ${index + 1} of ${raw.length}…`); await nextTurn(); }
    const mail = parseMail(bytes, chosenEncoding(file));
    assumed ??= mail.assumed;
    rows.push([mail.headers.from || '—', mail.headers.subject || '—', mail.headers.date || '—']);
    const names = mail.attachments.map(part => part.filename).join(', ');
    bodies.push([mailHead(mail, ['From', 'To', 'Subject', 'Date']), names && `Attachments: ${names}`].filter(Boolean).join('\n') + `\n\n${mail.bodyText}`);
    if (mail.notes.length) notes.add(`Message ${index + 1}: ${mail.notes.join(' ')}`);
  }
  if (assumed) noteReading(file, assumed, assumed.sample.slice(0, 65536));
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
tools['7z-browser'] = tool('Browse and extract 7z and other libarchive archives (zip, tar, rar) locally.', [files('.7z,.zip,.tar,.tar.gz,.tgz,.rar', false, 'Choose an archive')], async ({ files: chosen }, { signal } = {}) => {
  const file = requireFile(chosen, 'archive');
  const { entries, note } = await readArchive(file, signal);
  const found = entries.filter(entry => entry.read), folders = entries.filter(entry => entry.type === 'folder').length;
  const names = safeNames(found);
  return { stats: { Files: found.length, ...(folders ? { Folders: folders } : {}) }, table: { headers: ['Path', 'Size (bytes)', 'Type'], rows: entries.map(entry => [entry.name, entry.size, entryKind(entry)]) }, files: found.map((entry, i) => extracted(names[i], entry)),
    note: [note, repeatedNote(entries, COPIES), safeNote(entries), hardLinkNote(entries)].filter(Boolean).join(' ') };
});
tools['archive-converter'] = tool('Turn a ZIP, TAR, TGZ, 7Z or RAR archive into a ZIP or TAR archive.', [files('.zip,.tar,.tgz,.tar.gz,.7z,.rar', false, 'Choose an archive'), choice('target', 'Convert to', ['ZIP', 'TAR'])], async ({ files: chosen, target }, { signal } = {}) => {
  const file = requireFile(chosen, 'archive');
  const { entries: listed, note: namesNote } = await readArchive(file, signal);
  // Other programs refuse names that lead out of the folder they unpack into.
  const outside = [], inside = name => {
    const plain = path => path.replace(/^(\.?\/)+/, '');
    const changed = plain(name.split('/').filter(part => part !== '..').join('/')).replace(/^([a-z]):(?=[\\/])/i, '$1_');
    if (changed !== plain(name)) outside.push(name);
    return changed;
  };
  const entries = listed.map(entry => ({ ...entry, name: inside(entry.name) })).filter(entry => entry.name && entry.name !== '.');
  const names = numberCopies(entries.filter(entry => entry.read).map(entry => entry.name));
  const items = [], folders = new Set();
  const now = Math.floor(Date.now() / 1000);
  let left = 0;
  for (const { name, type, link, mode, mtime: stored, read } of entries) {
    const mtime = Number.isFinite(new Date(stored * 1000).getTime()) ? stored : now;
    const folder = name.replace(/(?<!\/)\/*$/, '/');
    if (read) items.push({ name: names.shift(), data: read(), mode, mtime });
    else if (type === 'folder') { if (!folders.has(folder)) { folders.add(folder); items.push({ name: folder, type, mode, mtime }); } }
    else if (type === 'symlink' && link && target === 'TAR') items.push({ name, type, link, mode, mtime });
    else if (type !== 'hardlink' || link) left++;
  }
  const undated = entries.some(entry => entry.mtime === undefined && (entry.read || entry.type === 'folder'));
  const note = [namesNote, repeatedNote(entries, 'All copies were kept. The last one keeps the plain name.'), left ? `${left === 1 ? '1 link or special file was' : left + ' links or special files were'} left out.` : '', hardLinkNote(entries), outside.length ? `${outside.length === 1 ? '1 name leads' : outside.length + ' names lead'} out of the folder that an archive is unpacked into and ${outside.length === 1 ? 'was' : 'were'} changed, for example "${outside[0]}".` : '', undated ? 'The dates of the files could not be read from this kind of archive, so they have the current time.' : ''].filter(Boolean).join(' ');
  const base = basename(file.name.replace(/\.tar\.\w+$/i, '.tar')) || 'archive';
  if (target === 'ZIP') {
    const { ZipWriter, BlobWriter, BlobReader } = await import('@zip.js/zip.js');
    const writer = new ZipWriter(new BlobWriter('application/zip'));
    for (const item of items) await writer.add(item.name, item.type === 'folder' ? undefined : new BlobReader(new Blob([item.data])), { directory: item.type === 'folder', useWebWorkers: false, lastModDate: new Date(item.mtime * 1000) });
    return { stats: { Entries: items.length }, files: [download(`${base}.zip`, await writer.close(), 'application/zip')], note };
  }
  const { writeTar } = await import('../shared/tar-files.js');
  return { stats: { Entries: items.length }, files: [download(`${base}.tar`, new Blob(writeTar(items), { type: 'application/x-tar' }))], note };
});
const relativePath = file => file.webkitRelativePath || file.name;
const pageName = /\.(?:jpe?g|jpe|jfif|png|gif|webp|avif|bmp|tiff?|jxl|jp2|heic|heif)$/i;
tools['cbz-reader'] = tool('List the pages of a comic archive (CBZ) with their sizes and dimensions.', [files('.cbz,.zip', false, 'Choose a CBZ file')], async ({ files: chosen }) => {
  const file = requireFile(chosen, 'CBZ file');
  const { BlobWriter } = await import('@zip.js/zip.js');
  const zip = await (await import('../shared/zip.js')).openZip(file);
  try {
    const { compare } = new Intl.Collator('en', { numeric: true });
    const entries = zip.entries.filter(entry => !entry.directory).sort((a, b) => compare(a.filename, b.filename));
    const rows = [], pages = [], others = [];
    let total = 0;
    for (const entry of entries) {
      const name = entry.filename.split('/').at(-1);
      // macOS adds a hidden "._" file for each page. CBZ Creator in LocalKit 1.1.0 left out the
      // extension of its pages, so files without one are pages when they show a picture.
      const named = pageName.test(name) && !name.startsWith('._') && !entry.filename.startsWith('__MACOSX/');
      if (!named && name.includes('.')) { others.push(entry.filename); continue; }
      let dims = '—';
      try {
        const bitmap = await createImageBitmap(await entry.getData(new BlobWriter()));
        dims = `${bitmap.width}x${bitmap.height}`;
        bitmap.close?.();
      } catch { if (!named) { others.push(entry.filename); continue; } }
      total += entry.uncompressedSize || 0;
      pages.push(entry.filename);
      rows.push([pages.length, entry.filename, entry.uncompressedSize, dims]);
    }
    return { stats: { Pages: pages.length, 'Total bytes': total }, table: { headers: ['Page', 'Entry', 'Bytes', 'Dimensions'], rows }, text: pages.join('\n'),
      note: others.length ? `Not counted as ${others.length === 1 ? 'a page' : 'pages'}: ${others.slice(0, 5).join(', ')}${others.length > 5 ? ` and ${others.length - 5} more files` : ''}.` : '' };
  } finally { await zip.close(); }
});
// zip.js refuses a date that does not exist.
function fileDate(time) {
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}
tools['cbz-creator'] = tool('Pack page images into a CBZ comic archive.', [{ ...files('image/*', true, 'Choose page images'), folders: true }, field('name', 'Archive name', 'comic')], async ({ files: chosen, name }) => {
  const list = Array.isArray(chosen) ? chosen : chosen ? [chosen] : [];
  if (!list.length) throw new Error('Choose at least one page image.');
  const { ZipWriter, BlobWriter, BlobReader } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/x-cbz'));
  // Comic readers find the pages by their extension.
  const typed = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'image/avif': '.avif', 'image/bmp': '.bmp' };
  const wanted = list.map(file => { const page = namesOnly(relativePath(file)) || 'page'; return splitName(page).extension ? page : page + (typed[file.type] || ''); });
  const names = uniqueNames(wanted);
  for (const [index, file] of list.entries()) await writer.add(names[index], new BlobReader(file), { useWebWorkers: false, lastModDate: fileDate(file.lastModified) });
  const blob = await writer.close();
  return { stats: { Pages: list.length }, files: [download(`${namesOnly(name.trim()).split('/').at(-1) || 'comic'}.cbz`, blob, 'application/x-cbz')], note: repeatNote(wanted, names) };
});
tools['dicom-viewer'] = tool('Inspect a DICOM file: metadata elements and a pixel preview image.', [files('.dcm,.dicom', false, 'Choose a DICOM file')], async ({ files: chosen }) => {
  const file = requireFile(chosen, 'DICOM file');
  const [{ readDicom, dicomPicture }, { canvasOf, imageBlob }] = await Promise.all([import('../shared/dicom.js'), import('../shared/canvas.js')]);
  const dicom = await readDicom(await bytesOf(file));
  const { elements, format, cut } = dicom;
  const notes = [cut ? 'The file is cut off or damaged, so elements are missing.' : ''], filesOut = [];
  let picture = null;
  try {
    picture = await dicomPicture(dicom, async jpeg => {
      const bitmap = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }), { colorSpaceConversion: 'none' });
      const canvas = canvasOf(bitmap.width, bitmap.height), ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close?.();
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    });
    if (!picture) notes.push('The file holds no picture.');
  } catch (error) { notes.push(`No preview: ${error.message[0].toLowerCase()}${error.message.slice(1)} The details of the file are listed below.`); }
  if (picture) {
    const { width, height, data, frames, gaps } = picture;
    const canvas = canvasOf(width, height);
    canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
    let outCanvas = canvas;
    const scale = Math.max(1, Math.min(64, Math.floor(512 / Math.max(height, width)) || 1));
    if (scale > 1) {
      outCanvas = canvasOf(width * scale, height * scale);
      const ctx = outCanvas.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(canvas, 0, 0, outCanvas.width, outCanvas.height);
    }
    filesOut.push(download('dicom-preview.png', await imageBlob(outCanvas), 'image/png'));
    if (frames > 1) notes.push(`The preview is the first of ${frames} pictures in this file.`);
    if (gaps) notes.push('Part of the picture data is missing and shown in one colour.');
  }
  const stats = {};
  for (const key of ['Modality', 'PatientName', 'PatientID', 'StudyDate', 'Rows', 'Columns', 'BitsAllocated']) {
    const value = elements.find(entry => entry.name === key && !entry.depth)?.value;
    if (value !== undefined) stats[key] = value;
  }
  if (format) stats.Compression = format;
  if (picture?.range) stats['Black to white'] = picture.range;
  stats.Elements = elements.length;
  if (elements.length > ROWS_SHOWN) notes.push(`The table shows the first ${ROWS_SHOWN} of ${elements.length} elements.`);
  return { stats, table: { headers: ['Tag', 'Element', 'VR', 'Value'], rows: elements.slice(0, ROWS_SHOWN).map(entry => ['>'.repeat(entry.depth) + entry.tag, entry.name || '—', entry.vr || '—', entry.value]) }, files: filesOut, note: notes.filter(Boolean).join(' ') };
});
// Repeated names get a number, and the returned `note` says so. So do names that differ only in capital letters, because
// Windows and macOS keep one of them when the ZIP is unpacked. { keepCase: true } leaves those as they are, for the user's
// own folders.
// Each file keeps its date: `time` in milliseconds, or the date of a file that the user chose. Other results are dated now.
export async function packageFiles(items, title = 'archive', password = '', { keepCase = false } = {}) {
  const { ZipWriter, BlobWriter, BlobReader } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/zip'));
  const wanted = items.map(item => namesOnly(item.name) || 'file'), names = uniqueNames(wanted, { ignoreCase: !keepCase });
  for (const [index, item] of items.entries()) {
    await writer.add(names[index], new BlobReader(item.blob), { useWebWorkers: false, lastModDate: fileDate(item.time ?? item.blob.lastModified), ...(password ? { password, encryptionStrength: 3 } : {}) });
  }
  const changed = wanted.findIndex((name, i) => name !== names[i]);
  return { ...download(title + '.zip', await writer.close()), ...changed < 0 ? {} : { note: `"${wanted[changed]}" is "${names[changed]}" in the ZIP file${wanted.filter((name, i) => name !== names[i]).length > 1 ? ', and more names have such a number' : ''}, because another file has the same name or one that differs only in capital letters. Windows and macOS would keep only one of them.` } };
}
tools['zip-create'] = tool('Bundle files into a ZIP archive with optional AES encryption.', [multi, { ...files('', true, 'Add a folder', 'folder'), directory: true }, key, field('name', 'ZIP name', 'archive')], async ({ files, folder, name, password }) => {
  const items = [...files, ...folder];
  requireFile(items);
  const paths = items.map(relativePath), alike = new Map();
  for (const path of new Set(paths)) alike.set(path.toLowerCase(), [...alike.get(path.toLowerCase()) || [], path]);
  const pairs = [...alike.values()].filter(list => list.length > 1).map(list => list.join(' and '));
  return { stats: { Files: items.length }, files: [await packageFiles(items.map((blob, i) => ({ name: paths[i], blob })), namesOnly(name).split('/').at(-1) || 'archive', password, { keepCase: true })],
    note: pairs.length ? `These names differ only in capital letters: ${pairs.slice(0, 5).join(', ')}${pairs.length > 5 ? ` and ${pairs.length - 5} more` : ''}. Windows and macOS keep only one of them when the ZIP is unpacked.` : undefined };
});
for (const [id, about] of Object.entries({
  'zip-tool': 'Unpack all files of a ZIP archive, or only those with a certain name, also with a password.',
  'zip-browser': 'List the files in a ZIP archive with their sizes without unpacking it, and extract some if you want.',
})) tools[id] = tool(about, [archive, key, field('filter', 'Filename contains (optional)'), toggle('extract', 'Extract matching files', id === 'zip-tool')], async ({ files, password, filter, extract }, { progress }) => {
  const file = requireFile(files, 'ZIP archive');
  const { BlobWriter } = await import('@zip.js/zip.js');
  const zip = await (await import('../shared/zip.js')).openZip(file);
  try {
    const entries = zip.entries.filter(entry => entry.filename.toLowerCase().includes(filter.toLowerCase()));
    const downloadable = entries.filter(entry => !entry.directory);
    const declaredSize = downloadable.reduce((sum, entry) => sum + entry.uncompressedSize, 0);
    if (extract && declaredSize > 536870912) throw new Error('This selection expands beyond 512 MB. Filter the entries to extract a smaller group.');
    const results = [], stored = downloadable.map(entry => ({ name: entry.filename, read: true })), names = safeNames(stored);
    if (extract) for (const [i, entry] of downloadable.entries()) {
      progress(`Extracting ${i + 1} of ${downloadable.length}…`);
      const value = await entry.getData(new BlobWriter(), { password: password || undefined, checkSignature: true, useWebWorkers: false })
        .catch(error => {
          const reason = zip.reason(error);
          throw new Error(zip.problem(entry, error) + (/compression/.test(reason) ? ' 7z Browser reads more kinds.' : !reason && downloadable.length > 1 ? ' Other files can be extracted with the filter.' : ''));
        });
      results.push({ ...download(names[i], value), time: entry.lastModDate.getTime() });
    }
    return { stats: { Entries: entries.length, 'Expanded bytes': declaredSize }, table: { headers: ['Entry', 'Bytes', 'Compressed', 'Encrypted'], rows: entries.map(entry => [entry.filename, entry.uncompressedSize, entry.compressedSize, entry.encrypted ? 'Yes' : 'No']) }, files: results.length > 5 ? [await packageFiles(results, 'extracted')] : results,
      note: [entries.some(assumedName) ? ASSUMED : '', extract && repeatedNote(stored, COPIES), extract && safeNote(stored)].filter(Boolean).join(' ') };
  } finally { await zip.close(); }
});
function hexGrid(bytes, offset = 0) {
  const rows = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const row = bytes.subarray(i, i + 16);
    rows.push((offset + i).toString(16).padStart(8, '0') + '  ' + asHex(row).match(/../g).join(' ').padEnd(47) + '  |' + Array.from(row, byte => byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : '.').join('') + '|');
  }
  return rows.join('\n');
}
for (const [id, about] of Object.entries({
  'file-inspector': 'Show the name, size, date and detected type of a file together with its first bytes.',
  'file-type-detector': 'Find out the real type of a file from its first bytes, even when its extension is wrong.',
  'hex-viewer': 'Show the raw bytes of any part of a file in hexadecimal and as characters.',
})) {
  tools[id] = tool(about, [single, ...(id !== 'file-type-detector' ? [number('offset', 'Start byte', 0, { min: 0 }), number('length', 'Bytes to show', 512, { min: 1, max: 65536 })] : [])], async ({ files, offset = 0, length }) => {
    const file = requireFile(files);
    const { fileTypeFromBlob } = await import('file-type');
    const signature = await fileTypeFromBlob(file).catch(() => null);
    return { stats: { Name: file.name, Bytes: file.size, 'Reported MIME': file.type || '—', 'Detected MIME': signature?.mime || 'Unknown', 'Detected extension': signature?.ext || '—', Modified: new Date(file.lastModified).toLocaleString() },
      ...(length ? { text: hexGrid(await bytesOf(file.slice(offset, offset + length)), offset) } : {}) };
  });
}
for (const [id, about] of Object.entries({
  'folder-inspector': 'List all files of a folder with their paths, sizes and types, and the total size.',
  'file-size-analyzer': 'List the sizes of the chosen files, the largest first, and add them up.',
})) tools[id] = tool(about, [id === 'folder-inspector' ? { ...files('', true, 'Choose a folder'), directory: true } : multi], async ({ files }) => {
  requireFile(files);
  const { typeOfName } = await import('../shared/results.js');
  const table = files.map(file => [file.webkitRelativePath || file.name, file.size, file.type || typeOfName(file.name) || 'Unknown']).sort((a, b) => b[1] - a[1]);
  return { stats: { Files: files.length, Bytes: files.reduce((sum, file) => sum + file.size, 0) }, table: { headers: ['Name', 'Bytes', 'Type'], rows: table } };
});
// The table has the names that the files have in the ZIP.
async function renamedFiles(files, wanted, names, heading, title) {
  return { table: { headers: ['Original', heading], rows: files.map((file, i) => [relativePath(file), names[i]]) }, files: [await packageFiles(files.map((blob, i) => ({ name: names[i], blob })), title)], note: repeatNote(wanted, names) };
}
tools['batch-rename'] = tool('Rename many files at once: replace text, add a prefix, a suffix or numbers, or change the case.', [multi, field('find', 'Replace text'), field('replace', 'Replacement'), field('prefix', 'Prefix'), field('suffix', 'Suffix'), toggle('sequence', 'Add sequence numbers'), choice('letterCase', 'Filename case', ['Keep', 'Lowercase', 'Uppercase'])], async ({ files, find, replace, prefix, suffix, sequence, letterCase }) => {
  requireFile(files);
  const wanted = files.map((file, index) => {
    const { folder, stem, extension } = splitName(relativePath(file));
    const renamed = prefix + (sequence ? String(index + 1).padStart(3, '0') + '-' : '') + (find ? stem.replaceAll(find, () => replace) : stem) + suffix;
    const output = letterCase === 'Lowercase' ? renamed.toLowerCase() : letterCase === 'Uppercase' ? renamed.toUpperCase() : renamed;
    return namesOnly(folder + (output || 'file') + extension) || 'file';
  });
  return renamedFiles(files, wanted, uniqueNames(wanted, { ignoreCase: true }), 'Renamed', 'renamed');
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
    groups.get(hash).push(relativePath(file));
  }
  const rows = [...groups].filter(([, names]) => names.length > 1).map(([hash, names]) => [names.join(', '), names.length, hash]);
  return { stats: { 'Duplicate groups': rows.length }, table: { headers: ['Files', 'Count', 'SHA-256'], rows } };
});
tools['file-compare'] = tool('Check whether two files are identical, and show the first byte that differs and both SHA-256 sums.', [single, { ...single, id: 'other', label: 'Choose comparison file' }], async ({ files, other }) => {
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

async function verifyManifest(manifest, files, progress) {
  const { readManifest, checkManifest } = await import('../shared/checksums.js');
  const { entries, skipped } = readManifest(manifest);
  if (!entries.length) throw new Error('No SHA-256 entries were found. Each line needs a checksum of 64 characters and a file name.');
  let hashed = 0;
  const checked = await checkManifest(entries, files, file => { progress?.(`Hashing file ${++hashed}…`); return fileHash(file); });
  const namesakes = checked.filter(row => row.namesake), [first] = namesakes;
  return { checked, note: [
    skipped ? `${skipped === 1 ? '1 line is' : `${skipped} lines are`} not a SHA-256 entry and ${skipped === 1 ? 'was' : 'were'} skipped.` : '',
    first ? `${first.name} is not at its place. ${first.namesake} has the same name but other contents.${namesakes.length > 1 ? ` The same is true for ${plural(namesakes.length - 1, 'more file')}.` : ''}` : '',
  ].filter(Boolean).join(' ') };
}
tools['checksum-manifest'] = tool('Generate a SHA256SUMS manifest, or verify files against one.', [choice('mode', 'Mode', ['Generate manifest', 'Verify manifest']), multi, text('manifest', 'Manifest to verify (one "hash  filename" per line)', '361047ceaff1adbef29551ac6f99b950615581fb4a83f36ae5cea10e82f2b220  alpha.txt')], async ({ mode, files, manifest }, { progress }) => {
  requireFile(files, 'file');
  if (mode === 'Generate manifest') {
    const { manifestLine } = await import('../shared/checksums.js'), linesOut = [];
    for (const [index, file] of files.entries()) {
      progress?.(`Hashing ${index + 1} of ${files.length}…`);
      linesOut.push(manifestLine(await fileHash(file), file.webkitRelativePath || file.name));
    }
    const text = linesOut.join('\n') + '\n';
    return { stats: { Files: files.length }, text, files: [download('SHA256SUMS', text, 'text/plain')] };
  }
  const { checked, note } = await verifyManifest(manifest, files, progress);
  const rows = checked.map(row => [row.name, row.hash, row.status === 'Mismatch' ? 'MISMATCH' : row.status]);
  return { note, stats: { Entries: rows.length, OK: rows.filter(row => row[2] === 'OK').length, Problems: rows.filter(row => row[2] !== 'OK').length }, table: { headers: ['File', 'Expected SHA-256', 'Result'], rows }, text: rows.some(row => row[2] !== 'OK') ? undefined : 'Every file matches the manifest.' };
});
tools['tar-tool'] = tool('Create or browse TAR and TAR.GZ archives.', [choice('mode', 'Mode', ['Create', 'Browse']), usedWith({ mode: 'Create' }, multi), usedWith({ mode: 'Browse' }, files('.tar,.tar.gz,.tgz', false, 'Archive to browse', 'archiveFile')), toggle('gzip', 'Gzip the archive (create mode)', true), field('name', 'Archive name', 'archive')], async ({ mode, files, archiveFile, gzip, name }, { progress, signal } = {}) => {
  if (mode === 'Browse') {
    const { entries, notes } = await readTarFile(requireFile(archiveFile, 'TAR archive'), signal);
    const { kept, note } = withinLimit(entries.filter(entry => entry.read));
    const names = safeNames(kept);
    const outputs = kept.map((entry, i) => extracted(names[i], entry));
    return { stats: { Entries: entries.length }, table: { headers: ['Entry', 'Bytes', 'Type'], rows: entries.map(entry => [entry.name, entry.size, entryKind(entry)]) }, files: outputs.length > 5 ? [await packageFiles(outputs, 'extracted')] : outputs, note: [note && note + ' TAR Browser can extract them in smaller groups with its filter.', repeatedNote(kept, COPIES), safeNote(kept), ...notes].filter(Boolean).join(' ') };
  }
  if (mode === 'Create') {
    requireFile(files, 'file');
    const { writeTar } = await import('../shared/tar-files.js');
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
tools['tar-browser'] = tool('List and extract entries from a TAR or TAR.GZ archive.', [files('.tar,.tar.gz,.tgz', false, 'Choose a TAR archive'), field('filter', 'Filename contains (optional)'), toggle('extract', 'Extract matching files', true)], async ({ files, filter, extract }, { progress, signal } = {}) => {
  const { entries: all, compressed, notes } = await readTarFile(requireFile(files, 'TAR archive'), signal);
  const entries = all.filter(entry => entry.name.toLowerCase().includes((filter || '').toLowerCase()));
  if (!entries.length) throw new Error(`No entry name contains "${filter}".`);
  const downloadable = entries.filter(entry => entry.read);
  const outputs = [];
  if (extract) {
    if (downloadable.reduce((sum, entry) => sum + entry.size, 0) > EXTRACT_LIMIT) throw new Error('This selection expands beyond 512 MB. Filter the entries to extract a smaller group.');
    const names = safeNames(downloadable);
    for (const [index, entry] of downloadable.entries()) {
      progress?.(`Extracting ${index + 1} of ${downloadable.length}…`);
      outputs.push(extracted(names[index], entry));
    }
  }
  return { stats: { Entries: entries.length, Compressed: compressed ? 'gzip' : 'none' }, table: { headers: ['Entry', 'Bytes', 'Type'], rows: entries.map(entry => [entry.name, entry.size, entryKind(entry)]) }, files: outputs.length > 5 ? [await packageFiles(outputs, 'extracted')] : outputs, note: [extract && repeatedNote(entries, COPIES), extract && safeNote(entries), ...notes].filter(Boolean).join(' ') };
});
tools['decompress-tool'] = tool('Compress a single file to GZ, or unpack a GZ or deflate file.', [choice('mode', 'Mode', ['Decompress', 'Compress']), choice('format', 'Format', ['gzip', 'deflate', 'deflate-raw']), files('', false, 'Choose a file')], async ({ mode, format, files }, { signal } = {}) => {
  const file = requireFile(files, 'file');
  const bytes = await bytesOf(file);
  let output, ignored = 0;
  if (mode === 'Decompress' && format === 'gzip') {
    const { gunzip, isGzip } = await import('../shared/gzip.js');
    if (!isGzip(bytes)) throw new Error('This file could not be decompressed as gzip. Check the format matches the source.');
    ({ bytes: output, ignored } = await gunzip(bytes, { signal }));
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
  const { BlobWriter } = await import('@zip.js/zip.js');
  const zip = await (await import('../shared/zip.js')).openZip(file);
  try {
    const { entries } = zip;
    const checked = [];
    for (const [index, entry] of entries.entries()) {
      progress?.(`Checking ${index + 1} of ${entries.length}…`);
      const locked = entry.encrypted;
      if (entry.directory) { checked.push({ status: 'OK', shown: 'OK (directory)' }); continue; }
      try {
        const data = await entry.getData(new BlobWriter(), { password: password || undefined, checkSignature: true, useWebWorkers: false });
        checked.push(data.size === entry.uncompressedSize ? { status: 'OK', shown: 'OK', locked } : { status: 'Corrupt', shown: `Size mismatch (${data.size} of ${entry.uncompressedSize})` });
      } catch (error) {
        const reason = zip.reason(error);
        checked.push(reason ? { status: 'Not checked', shown: 'Not checked: ' + reason } : { status: 'Corrupt', shown: 'Corrupt: ' + zip.damage(error), locked });
      }
    }
    // The older ZIP encryption lets one wrong password in 256 pass, and the data then looks damaged. Only
    // a password that opened another entry shows that the data is.
    const opened = checked.some(entry => entry.status === 'OK' && entry.locked);
    for (const entry of checked) if (entry.status === 'Corrupt' && entry.locked && !opened) Object.assign(entry, { status: 'Not checked', shown: 'Not checked: the password is wrong or the data is damaged' });
    const count = status => checked.filter(entry => entry.status === status).length, left = count('Not checked');
    return { stats: { Entries: entries.length, OK: count('OK'), Corrupt: count('Corrupt'), ...(left ? { 'Not checked': left } : {}) }, table: { headers: ['Entry', 'Status'], rows: checked.map((entry, i) => [entries[i].filename, entry.shown]) }, text: count('OK') === entries.length ? 'Every entry passed verification.' : undefined };
  } finally { await zip.close(); }
});
const folderList = value => Array.isArray(value) ? value : value ? [value] : [];
// Files by their path inside the chosen folder. Two copies of a folder often have different names.
function byInsidePath(files) {
  const paths = pathsInFolder(files) || files.map(relativePath);
  return new Map(files.map((file, i) => [paths[i], file]));
}
async function sameBytes(a, b, progress) {
  const step = 4 * 1024 * 1024;
  for (let at = 0; at < a.size; at += step) {
    if (at) progress?.(` (${Math.round(at / a.size * 100)}%)`);
    const [left, right] = await Promise.all([bytesOf(a.slice(at, at + step)), bytesOf(b.slice(at, at + step))]);
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
  }
  return true;
}
tools['folder-compare'] = tool('Compare two folders: which files are missing, changed or the same. Files that differ only in their time are compared byte by byte, or every file if you want.', [{ ...files('', true, 'Choose first folder', 'folderA'), directory: true }, { ...files('', true, 'Choose second folder', 'folderB'), directory: true }, field('labelA', 'First folder label', 'A'), field('labelB', 'Second folder label', 'B'), toggle('contents', 'Compare the contents of every file')], async ({ folderA, folderB, labelA, labelB, contents }, { progress }) => {
  requireFile(folderA, 'first folder');
  requireFile(folderB, 'second folder');
  const mapA = byInsidePath(folderList(folderA));
  const mapB = byInsidePath(folderList(folderB));
  const rows = [], unread = [];
  const counts = { [`Only in ${labelA}`]: 0, [`Only in ${labelB}`]: 0, Changed: 0, 'Same contents': 0, ...(contents ? {} : { 'Same size and date': 0 }) };
  let redated = 0, done = 0;
  const add = (path, sizeA, sizeB, status) => { counts[status] = (counts[status] || 0) + 1; rows.push([path, sizeA, sizeB, status]); };
  for (const [path, fileA] of mapA) {
    const step = `Comparing file ${++done} of ${mapA.size}`;
    if (done % 100 === 0) progress?.(step + '…');
    const fileB = mapB.get(path);
    if (!fileB) { add(path, fileA.size, '—', `Only in ${labelA}`); continue; }
    const sameTime = Math.round(fileA.lastModified / 1000) === Math.round(fileB.lastModified / 1000);
    let status = 'Changed';
    if (fileA.size === fileB.size) {
      if (sameTime && !contents && fileA.size) status = 'Same size and date';
      else try { if (await sameBytes(fileA, fileB, part => progress?.(step + part + '…'))) status = 'Same contents'; }
      catch { status = 'Not read'; unread.push(path); }
    }
    if (status === 'Same contents' && !sameTime) redated++;
    add(path, fileA.size, fileB.size, status);
  }
  for (const [path, fileB] of mapB) if (!mapA.has(path)) add(path, '—', fileB.size, `Only in ${labelB}`);
  rows.sort((x, y) => String(x[0]).localeCompare(String(y[0])));
  return { stats: counts, table: { headers: ['Path', `${labelA} bytes`, `${labelB} bytes`, 'Status'], rows: rows.slice(0, 500) }, text: rows.map(row => `${row[3]}: ${row[0]}`).join('\n'),
    note: [unread.length ? `${unread.length === 1 ? 'This file' : 'These files'} could not be read: ${nameList(unread)}.` : '',
      counts['Same size and date'] ? '“Same size and date” means that the contents were not read. A damaged copy can look like this. “Compare the contents of every file” reads them.' : '',
      redated ? `${redated === 1 ? '1 file counts' : `${redated} files count`} as the same with another modification time, because the contents are equal.` : '', rows.length > 500 ? `The table shows the first 500 of ${rows.length} files. The text lists all of them.` : ''].filter(Boolean).join(' ') };
});
tools['empty-folders'] = tool('List the folders in a tree that are empty or hold only subfolders.', [{ ...files('', true, 'Choose or drop a folder'), directory: true, foldersOnly: true }], ({ files: chosen }) => {
  // The page reads the folders themselves where the browser allows it. Its simple folder picker gives
  // only a list of files.
  const complete = Boolean(chosen.folders);
  if (!complete) requireFile(chosen, 'folder');
  const dirs = new Map();
  const ensure = dir => { if (!dirs.has(dir)) dirs.set(dir, { direct: 0, total: 0, folders: 0, unread: false }); return dirs.get(dir); };
  const parents = path => { const parts = path.split('/'); return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/')); };
  if (complete) for (const { path, files: count, folders, unread } of chosen.folders) {
    Object.assign(ensure(path), { direct: count, folders, unread });
    for (const dir of [...parents(path), path]) ensure(dir).total += count;
  }
  else for (const file of folderList(chosen)) {
    const above = parents(relativePath(file));
    for (const dir of above) ensure(dir).total++;
    if (above.length) ensure(above.at(-1)).direct++;
  }
  if (!dirs.size) throw new Error('Choose or drop a folder, not single files.');
  const kind = ({ total, folders }) => total || !complete ? 'Only subfolders' : folders ? 'Only empty subfolders' : 'Empty';
  const found = [...dirs].filter(([, dir]) => !dir.direct && !dir.unread).sort((a, b) => a[0].localeCompare(b[0]));
  const unread = [...dirs].filter(([, dir]) => dir.unread).map(([dir]) => dir);
  return { stats: { Folders: dirs.size, ...(complete ? { Empty: found.filter(([, dir]) => kind(dir) === 'Empty').length } : {}), 'No direct files': found.length }, table: { headers: ['Folder', 'Contents', 'Files beneath'], rows: found.map(([dir, info]) => [dir, kind(info), info.total]) },
    note: [complete ? '' : 'This folder picker reports only files, so folders without any file in them are missing here. To find them, drop the folder onto the field above.', unread.length ? `${unread.length === 1 ? '1 folder' : `${unread.length} folders`} could not be read completely, for example "${unread[0]}".` : ''].filter(Boolean).join(' ') };
});
tools['sums-verifier'] = tool('Verify files against a SHA-256 checksum manifest in sha256sum format.', [files('.sha256sum,.sha256sums,.sha256,.txt', false, 'Choose checksum file'), files('', true, 'Choose the files to check', 'data')], async ({ files: chosen, data }, { progress }) => {
  const sumsFile = requireFile(chosen, 'checksum file');
  const { encodingNote, readFileText } = await import('../shared/decode.js');
  const manifest = await readFileText(sumsFile), { checked, note: found } = await verifyManifest(manifest.text, folderList(data), progress);
  const note = [found, encodingNote(manifest)].filter(Boolean).join(' ');
  const count = status => checked.filter(row => row.status === status).length;
  return { stats: { Verified: count('OK'), Failed: count('Mismatch'), Missing: count('Missing') }, table: { headers: ['File', 'Expected SHA-256', 'Actual', 'Status'], rows: checked.map(row => [row.name, row.hash, row.actual || '—', row.status]) }, note };
});
tools['encoding-detector'] = tool('Find out whether a text file is UTF-8, UTF-16 or an older encoding, and whether it has a BOM.', [files('', false, 'Choose a text file')], async ({ files: chosen }) => {
  const file = requireFile(chosen, 'text file');
  const { encodingNote, isUtf8, readFileText } = await import('../shared/decode.js');
  const found = await readFileText(file), { bytes } = found;
  return { stats: { Encoding: found.chosen ? found.label + ' (your choice)' : found.certain ? found.label : found.label + ' (likely)', 'Byte order mark': found.bom ? found.label : 'None', 'Valid UTF-8': isUtf8(bytes) ? 'Yes' : 'No', Bytes: bytes.length }, text: found.text.slice(0, 400).toWellFormed(), note: encodingNote(found) };
});
// Other line ends would damage a picture or an archive. Text of any encoding is text, and so is an empty file.
async function isTextFile(file) {
  const { readTypes } = await import('../shared/file-routing.js');
  return !file.size || (await readTypes(file)).includes('txt');
}
tools['eol-fixer'] = tool('Set the line endings of a text file to LF, CRLF or CR and trim trailing spaces.', [files('.txt,.md,.js,.ts,.py,.rb,.sh,.csv,.json,.yaml,.yml,.xml,.html,.css', false, 'Choose a text file'), choice('eol', 'Line endings', ['LF', 'CRLF', 'CR']), toggle('trim', 'Trim trailing whitespace', true), toggle('finalNewline', 'End with a single newline', true)], async ({ files: chosen, eol, trim, finalNewline }) => {
  const file = requireFile(chosen, 'text file');
  if (!await isTextFile(file)) throw new Error(`${file.name} is not a text file.`);
  const { readForLines, rewriteLines } = await import('../shared/decode.js');
  const source = await bytesOf(file), { encoding, note } = readForLines(file, source);
  const { bytes } = rewriteLines(source, { encoding, ending: { LF: '\n', CRLF: '\r\n', CR: '\r' }[eol], trim, finalNewline });
  return { files: [download(file.name, bytes, 'text/plain')], ...(note ? { note } : {}) };
});
tools['folder-size-report'] = tool('Report the largest files, the folder tree, or a treemap of a dropped folder.', [{ ...files('', true, 'Choose a folder'), directory: true }, choice('mode', 'Report', ['Largest files', 'Tree', 'Treemap'])], ({ files, mode }) => {
  requireFile(files, 'folder');
  const named = files.map(file => ({ path: file.webkitRelativePath || file.name, size: file.size }));
  const totalBytes = named.reduce((sum, file) => sum + file.size, 0);
  if (mode === 'Largest files') {
    const rows = [...named].sort((a, b) => b.size - a.size).slice(0, 25).map(file => [file.path, file.size, totalBytes ? Math.round(file.size / totalBytes * 1000) / 10 + '%' : '—']);
    return { stats: { Files: named.length, 'Total bytes': totalBytes }, table: { headers: ['Path', 'Bytes', 'Share'], rows }, note: named.length > rows.length ? `The table shows the ${rows.length} largest of ${named.length} files.` : '' };
  }
  if (mode === 'Tree') {
    const newFolder = () => ({ folders: new Map(), files: [] }), root = newFolder();
    for (const { path, size } of named) {
      const parts = path.split('/'), name = parts.pop();
      let node = root;
      for (const part of parts) { if (!node.folders.has(part)) node.folders.set(part, newFolder()); node = node.folders.get(part); }
      node.files.push([name, size]);
    }
    const linesOut = [], { compare } = new Intl.Collator();
    const print = (node, depth) => {
      for (const [name, inside] of [...node.folders, ...node.files].sort(([a], [b]) => compare(a, b))) {
        linesOut.push('  '.repeat(depth) + name + (typeof inside === 'number' ? `  (${inside} B)` : '/'));
        if (typeof inside !== 'number') print(inside, depth + 1);
      }
    };
    print(root, 0);
    const text = linesOut.join('\n') + '\n';
    return { stats: { Files: named.length }, text, files: [download('folder-tree.txt', text, 'text/plain')] };
  }
  const canvas = document.createElement('canvas');
  canvas.width = 760; canvas.height = 440;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#101512'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const palette = ['#d3f578', '#87d8d2', '#f2ada6', '#a5bcff', '#f2d982', '#e7add7', '#c9e981', '#f2a65a'];
  const sorted = [...named].sort((a, b) => b.size - a.size).slice(0, 60);
  let x = 8, y = 8, rowWidth = 0, rowHeight = 0;
  const flushRow = () => { x = 8; y += rowHeight + 4; rowWidth = 0; rowHeight = 0; };
  const blocks = [];
  for (const [index, file] of sorted.entries()) {
    const w = Math.max(26, file.size / (totalBytes || 1) * (canvas.width - 16));
    if (x + w > canvas.width - 8 && rowWidth > 0) flushRow();
    if (y > canvas.height - 30) break;
    const h = Math.max(22, Math.min(90, 22 + file.size / Math.max(1, sorted[0].size) * 60));
    blocks.push({ index, file, x, y, w, h });
    x += w; rowWidth += w;
    rowHeight = Math.max(rowHeight, h);
  }
  const shown = blocks.length;
  const FONT = 'bold 11px sans-serif';
  ctx.font = FONT;
  const names = blockNames(ctx, blocks);
  const height = canvas.height, key = names.flatMap(({ mark }, i) => mark === null ? [] : [[mark, blocks[i].file.path]]);
  canvas.height = height + drawKey(ctx, key, { top: height, size: 11, draw: false });
  ctx.fillStyle = '#101512'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = FONT;
  drawKey(ctx, key, { top: height, size: 11, ink: 'rgba(255,255,255,.9)' });
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  blocks.forEach(({ index, file, x, y, w, h }, i) => {
    ctx.fillStyle = palette[index % palette.length];
    ctx.globalAlpha = 0.85;
    ctx.fillRect(x, y, w - 3, h - 3);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#101512';
    names[i].lines.forEach((line, k) => writeText(ctx, line, x + 5, y + 16 + k * 13, file.path));
  });
  canvas.chartMarks = areaMarks(blocks.map(({ file, x, y, w, h }) => ({ name: file.path, value: `${file.size} bytes`, area: [x, y, w - 3, h - 3] })));
  return { canvas, stats: { Files: named.length, 'Total bytes': totalBytes, Shown: shown }, note: 'Strip packing, largest first. File names show when a block is wide enough.' };
});

// What stands in each block of a treemap that is wide enough: the file name, with as many folders in front as tell it from
// the others. Returns [{ lines, mark }], with a mark for those that are not written whole.
function blockNames(ctx, blocks) {
  const parts = blocks.map(({ file }) => file.path.split('/')), depths = parts.map(() => 1);
  const nameOf = i => parts[i].slice(-depths[i]).join('/');
  for (let again = true; again;) {
    const paths = new Map();
    blocks.forEach(({ file }, i) => paths.set(nameOf(i), (paths.get(nameOf(i)) ?? new Set()).add(file.path)));
    again = false;
    parts.forEach((list, i) => { if (depths[i] < list.length && paths.get(nameOf(i)).size > 1) { depths[i]++; again = true; } });
  }
  const out = blocks.map(({ w, h }, i) => {
    if (w <= 70) return { lines: [], mark: null };
    const rows = Math.max(1, Math.floor((h - 9) / 13)), lines = wrapText(ctx, nameOf(i), w - 11, { most: rows, split: rows > 1 });
    return lines ? { lines, mark: null } : null;
  });
  const long = out.flatMap((found, i) => found ? [] : [i]);
  shortNames(ctx, long.map(nameOf), long.map(i => blocks[i].w - 11)).forEach((cut, k) => {
    const i = long[k];
    out[i] = cut === null ? { lines: [`#${i + 1}`], mark: `#${i + 1}` } : { lines: [cut], mark: '' };
  });
  return out;
}

async function averageHash(file) {
  const [{ cellAverages, imageOf, pixelsToCompare }, { flattenPixels }] = await Promise.all([import('./images.js'), import('../shared/canvas.js')]);
  const image = await imageOf(file);
  try {
    const pixels = pixelsToCompare(image);
    flattenPixels(pixels.data);
    const { gray } = cellAverages(pixels, 8, 8), mean = gray.reduce((sum, value) => sum + value, 0) / 64;
    return gray.map(value => value > mean ? 1 : 0);
  } finally { image.close?.(); }
}
tools['perceptual-duplicate-finder'] = tool('Find pairs of images that look alike, with an adjustable limit for the difference.', [{ ...files('image/*', true, 'Choose images'), folders: true }, number('threshold', 'Max Hamming distance (0-32)', 8, { min: 0, max: 32 })], async ({ files, threshold }, { signal, progress } = {}) => {
  requireFile(files, 'image');
  const hashes = [], unread = [];
  for (const [index, file] of files.entries()) {
    checkStop(signal);
    progress?.(`Fingerprinting ${index + 1} of ${files.length}…`);
    try { hashes.push({ name: relativePath(file), hash: await averageHash(file) }); }
    catch (error) {
      if (isMissingPart(error)) throw error;
      unread.push(relativePath(file));
    }
  }
  if (!hashes.length) throw new Error(`${unread.length === 1 ? 'This file' : 'These files'} could not be read as ${unread.length === 1 ? 'an image' : 'images'}: ${nameList(unread)}.`);
  const rows = [];
  for (let i = 0; i < hashes.length; i++) {
    for (let j = i + 1; j < hashes.length; j++) {
      const distance = hashes[i].hash.reduce((sum, bit, k) => sum + (bit !== hashes[j].hash[k] ? 1 : 0), 0);
      if (distance <= Number(threshold)) rows.push([hashes[i].name, hashes[j].name, distance]);
    }
  }
  return { stats: { Images: hashes.length, ...(unread.length ? { 'Not read': unread.length } : {}), 'Similar pairs': rows.length }, table: rows.length ? { headers: ['First image', 'Second image', 'Hamming distance'], rows } : undefined, text: rows.length ? undefined : 'No images were similar within the chosen threshold.',
    note: unread.length ? `Not compared, because ${unread.length === 1 ? 'this file' : 'these files'} could not be read: ${nameList(unread)}.` : '' };
});
tools['hex-patcher'] = tool('Patch bytes in a file at an offset, or insert bytes there.', [single, number('offset', 'Offset (bytes)', 0, { min: 0 }), text('patch', 'Replacement bytes as hex', 'deadbeef'), choice('mode', 'Mode', ['Replace', 'Insert'])], async ({ files, offset, patch, mode }) => {
  const file = requireFile(files, 'file');
  const replacement = fromHex(patch);
  const at = Math.min(Number(offset), file.size);
  // The unchanged parts are taken from the file itself, so its size does not matter.
  const output = new Blob([file.slice(0, at), replacement, file.slice(mode === 'Replace' ? at + replacement.length : at)], { type: 'application/octet-stream' });
  return { stats: { Offset: at, 'Patched bytes': replacement.length, 'New size': output.size }, files: [download(file.name, output)], note: at < Number(offset) ? `The file has only ${plural(file.size, 'byte')}, so the bytes were added at its end.` : '' };
});
const DIFF_ROWS = 200, DIFF_LIMIT = 1000000;
tools['binary-diff'] = tool('Show the differing byte ranges between two files.', [single, { ...single, id: 'other', label: 'Choose comparison file' }], async ({ files, other }, { progress }) => {
  const a = requireFile(files, 'first file'), b = requireFile(other, 'second file');
  const { differingRanges } = await import('../shared/byte-ranges.js');
  const { differing, ranges, count } = await differingRanges(a, b, { limit: DIFF_LIMIT, progress: (at, size) => progress?.(`Comparing ${Math.round(at / size * 100)} %…`) });
  const size = Math.max(a.size, b.size), similarity = size ? Math.round((size - differing) / size * 1000) / 10 : 100;
  const joined = ranges.reduce((sum, range) => sum + range[1], 0) > differing;
  const report = [];
  if (!count) report.push('The two files are byte-identical.\n');
  for (let i = 0; i < ranges.length; i += 10000) report.push(ranges.slice(i, i + 10000).map(range => range.join('\t') + '\n').join(''));
  if (count > ranges.length) report.push(`${count - ranges.length} more ranges are not listed.\n`);
  return {
    stats: { 'First bytes': a.size, 'Second bytes': b.size, 'Differing bytes': differing, Ranges: count, Similarity: differing && similarity === 100 ? 'over 99.9%' : similarity + '%' },
    table: count ? { headers: ['Offset', 'Length', 'First (max 16 bytes)', 'Second (max 16 bytes)'], rows: ranges.slice(0, DIFF_ROWS) } : undefined,
    text: count ? undefined : 'The two files are byte-identical.',
    files: [download('binary-diff.txt', new Blob(report, { type: 'text/plain' }))],
    note: [joined ? 'Differences with up to 4 equal bytes between them are listed as one range, so the lengths add up to more than the differing bytes.' : '',
      count > DIFF_ROWS ? `The table shows the first ${DIFF_ROWS} of ${count} ranges. The file binary-diff.txt has ${count > ranges.length ? `the first ${ranges.length}` : 'all of them'}.` : ''].filter(Boolean).join(' '),
  };
});
tools['encoding-converter'] = tool('Convert a text file from UTF-16, Windows-1252 or another old encoding to UTF-8.', [single], async ({ files }) => {
  const file = requireFile(files, 'text file');
  const { encodingNote, readFileText } = await import('../shared/decode.js');
  const found = await readFileText(file), { bytes } = found;
  const label = found.label.replace(/^(UTF-\d+) /, '$1');
  const detected = found.chosen ? label + ' (your choice)' : found.encoding === 'windows-1252' ? label + ' (fallback)' : found.bom ? label + ' with BOM' : label === 'UTF-8' ? label + (found.certain ? '' : ' (likely)') : label + ' without BOM' + (found.certain ? '' : ' (likely)');
  return { stats: { Detected: detected, 'Input bytes': bytes.length, 'Characters': [...found.text].length }, text: found.text, files: [download(basename(file.name) + '.utf8.txt', found.text, 'text/plain')], note: encodingNote(found) };
});
tools['line-ending-converter'] = tool('Convert line endings to LF, CRLF, or CR and report the mix per file.', [multi, choice('target', 'Target ending', ['LF', 'CRLF', 'CR'])], async ({ files, target }) => {
  requireFile(files, 'file');
  const { readForLines, rewriteLines } = await import('../shared/decode.js');
  const ending = { LF: '\n', CRLF: '\r\n', CR: '\r' }[target];
  const rows = [], outputs = [], others = [], notes = [];
  for (const file of files) {
    if (!await isTextFile(file)) { others.push(relativePath(file)); continue; }
    const source = await bytesOf(file), { encoding, note } = readForLines(file, source);
    const { bytes, lf, crlf, cr } = rewriteLines(source, { ending, encoding });
    if (note) notes.push(`${relativePath(file)}: ${note}`);
    rows.push([relativePath(file), lf, crlf, cr]);
    outputs.push(download(namesOnly(relativePath(file)) || 'file', bytes, 'text/plain'));
  }
  const notText = others.length ? `${nameList(others)} ${others.length === 1 ? 'is not a text file' : 'are not text files'}` : '';
  if (!rows.length) throw new Error(notText + '.');
  return { stats: { Files: rows.length, Target: target }, table: { headers: ['File', 'LF', 'CRLF', 'CR'], rows }, files: outputs.length > 5 ? [await packageFiles(outputs, 'line-endings')] : outputs, note: [notText && `${notText} and ${others.length === 1 ? 'was' : 'were'} left out.`, ...notes].filter(Boolean).join(' ') };
});
tools['mojibake-fixer'] = tool('Repair text with broken characters such as "Ã©" instead of "é" (UTF-8 read in a wrong encoding).', [text('input', 'Mangled text', 'caf\u00c3\u00a9 \u00e2\u0080\u0094 d\u00c3\u00a9j\u00c3\u00a0vu')], async ({ input }) => {
  const { repairMojibake } = await import('../shared/decode.js');
  const { text, repaired } = repairMojibake(input);
  if (!repaired && /[^\0-\x7f]/.test(input)) throw new Error('This text could not be repaired as double-encoded UTF-8. It may already be correct.');
  return { text, stats: { Changed: repaired ? 'Yes' : 'No' } };
});
const windowsReserved = new Set(['CON', 'PRN', 'AUX', 'NUL', ...Array.from({ length: 9 }, (_, i) => 'COM' + (i + 1)), ...Array.from({ length: 9 }, (_, i) => 'LPT' + (i + 1))]);
const unsafe = part => part.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
function sanitizePart(name, mode, { characters, slug }) {
  let { stem, extension } = splitName(name.trim());
  if (mode === 'Slugify') stem = slug(stem, { fallback: 'file' });
  else if (mode === 'Spaces to dashes') stem = stem.trim().replace(/\s+/g, '-');
  else { stem = unsafe(stem).trim().replace(/(?<![. ])[. ]+$/, ''); extension = unsafe(extension); }
  // Windows also refuses these names with an extension, as in "con.tar.gz".
  if (windowsReserved.has(stem.split('.')[0].trim().toUpperCase())) stem = stem.replace(/^[^.]*/, '$&_');
  // Most file systems take 255 bytes or characters.
  const size = value => encoder.encode(value).length;
  if (size(stem + extension) > 200) {
    let short = '';
    for (const char of characters(stem)) { if (size(short + char + extension) > 200) break; short += char; }
    stem = short;
  }
  return (stem || 'file') + extension;
}
const sanitizeFilename = (path, mode, words) => path.split('/').filter(part => part && part !== '.' && part !== '..').map(part => sanitizePart(part, mode, words)).join('/') || 'file';
tools['filename-sanitizer'] = tool('Remove characters from file names that Windows forbids, or turn the names into slugs, in a ZIP.', [multi, choice('mode', 'Sanitizing', ['Windows-safe', 'Slugify', 'Spaces to dashes'])], async ({ files, mode }) => {
  requireFile(files, 'file');
  const words = await import('../shared/words.js');
  const wanted = files.map(file => namesOnly(sanitizeFilename(relativePath(file), mode, words)));
  const names = uniqueNames(wanted, { ignoreCase: true });
  return { stats: { Files: files.length, Changed: files.filter((file, i) => relativePath(file) !== names[i]).length }, ...await renamedFiles(files, wanted, names, 'Sanitized', 'sanitized-names') };
});
const captureTime = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?:\D+(\d\d)\D(\d\d)(?:\D(\d\d))?)?/;
tools['exif-date-renamer'] = tool('Rename photos by capture date from a filename template, delivered as a ZIP.', [{ ...files('image/*,.heic,.heif', true, 'Choose photos'), folders: true }, field('template', 'Name template ({date}, {name} and {ext})', '{date}_{name}'), choice('fallback', 'Missing date', ['Use file date', 'Keep original name'])], async ({ files, template, fallback }, { progress } = {}) => {
  requireFile(files, 'photo');
  const { readImageMetadata } = await import('../image-metadata.js');
  const wanted = [], undated = [];
  for (const [index, file] of files.entries()) {
    progress?.(`Reading photo ${index + 1} of ${files.length}…`);
    // The time as the camera wrote it. As a Date it would move by an hour where the clock of this computer skips one in spring.
    const { metadata: meta } = await readImageMetadata(file, { tiff: true, exif: true });
    const taken = [meta?.DateTimeOriginal, meta?.CreateDate, meta?.ModifyDate].map(date => captureTime.exec(date)).find(Boolean);
    if (!taken) undated.push(relativePath(file));
    const date = !taken && fallback === 'Use file date' ? new Date(file.lastModified) : null;
    if (!taken && !date && template.includes('{date}')) { wanted.push(namesOnly(relativePath(file)) || 'photo'); continue; }
    const [year, ...others] = taken ? taken.slice(1) : date ? [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()] : [];
    const [month, day, hour, minute, second] = others.map(part => String(part ?? 0).padStart(2, '0')), stamp = year ? `${year}${month}${day}_${hour}${minute}${second}` : '';
    const { folder, stem, extension } = splitName(relativePath(file));
    const parts = { date: stamp, name: stem, ext: extension.slice(1) };
    const complete = Boolean(extension) && template.replaceAll('{ext}', () => parts.ext).toLowerCase().endsWith(extension.toLowerCase());
    let name = template.replace(/\{(date|name|ext)\}/g, (_, part) => parts[part]);
    if (!extension && template.endsWith('.{ext}')) name = name.slice(0, -1);
    if (!complete) name += extension;
    wanted.push(namesOnly(folder + (name && name !== extension ? name : stem + extension)) || 'photo');
  }
  const result = await renamedFiles(files, wanted, uniqueNames(wanted, { ignoreCase: true }), 'Renamed', 'by-date');
  if (!template.includes('{date}') || !undated.length) return { stats: { Files: files.length }, ...result };
  const missing = `No capture date was found in ${nameList(undated)}. ` + (fallback === 'Use file date' ? `The date of the ${undated.length === 1 ? 'file' : 'files'} was used, which is often the day of the download or copy.` : `${undated.length === 1 ? 'The name was' : 'The names were'} kept.`);
  return { stats: { Files: files.length, 'Without capture date': undated.length }, ...result, note: [missing, result.note].filter(Boolean).join(' ') };
});
tools['iso-browser'] = tool('Browse files inside an ISO9660 image and extract entries.', [files('.iso', false, 'Choose an ISO image'), field('filter', 'Path contains (optional)'), toggle('extract', 'Extract listed files', true)], async ({ files, filter = '', extract }) => {
  const file = requireFile(files, 'ISO image');
  const { readIso } = await import('../shared/iso.js');
  const { entries: all, root, names, udf, cut } = await readIso(file);
  const entries = all.filter(entry => entry.name.toLowerCase().includes(filter.toLowerCase()));
  if (all.length && !entries.length) throw new Error(`No path contains "${filter}".`);
  const kinds = { file: 'File', folder: 'Directory', other: 'Device or other special file' };
  const count = test => entries.filter(test).length;
  const packed = count(entry => entry.zisofs), links = count(entry => entry.type === 'link' || entry.type === 'other'), split = count(entry => entry.interleaved && entry.type === 'file');
  const notes = [udf ? 'This image also has a UDF file system, which is not read. Files that are only there are missing.' : '',
    cut ? `The image is cut off or damaged: the data of ${plural(cut, 'entry')} is missing.` : '',
    packed ? `${packed === 1 ? '1 file is' : `${packed} files are`} stored compressed (zisofs) and stay${packed === 1 ? 's' : ''} so when extracted.` : '',
    extract && links ? `${links === 1 ? '1 link or special file is' : `${links} links or special files are`} listed but cannot be extracted.` : '',
    extract && split ? `${split === 1 ? '1 file is' : `${split} files are`} stored in interleaved form, which cannot be read here, and ${split === 1 ? 'was' : 'were'} not extracted.` : ''];
  let outputs = [];
  if (extract) {
    const { kept, note } = withinLimit(entries.filter(entry => entry.read));
    if (note) notes.unshift(note + ' Use the path field to extract a smaller group.');
    const paths = safeNames(kept);
    notes.push(repeatedNote(kept, COPIES), safeNote(kept));
    outputs = kept.map((entry, i) => extracted(paths[i], entry));
  }
  return { stats: { Entries: entries.length, Files: count(entry => entry.type === 'file'), Folders: count(entry => entry.type === 'folder'), Names: names, 'Root extent': root }, table: { headers: ['Name', 'Bytes', 'Kind', 'Extent'], rows: entries.map(entry => [entry.name, entry.size, entry.type === 'link' ? 'Link to ' + entry.link : kinds[entry.type], entry.size ? entry.extent : '—']) }, files: outputs.length > 5 ? [await packageFiles(outputs, 'iso-extract')] : outputs, note: notes.filter(Boolean).join(' ') };
});

tools['torrent-viewer'] = tool('Inspect a .torrent file: trackers, files, piece map, and a magnet link.', [files('.torrent', false, 'Torrent file')], async ({ files: picked }) => {
  const file = requireFile(picked, 'torrent file');
  const { readTorrent } = await import('../shared/torrent.js');
  const { stats, rows, text, json } = await readTorrent(await bytesOf(file));
  return { stats, table: { headers: ['Path', 'Bytes'], rows }, text, files: [download(basename(file.name) + '.json', json, 'application/json')] };
});
