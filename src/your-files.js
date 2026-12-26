// Your Files, and the choice of tools for a file, a text or a result.
import { hasChanged } from './shared/changed-files.js';
import { icon } from './icons.js';
import { customIcons, aliases } from './catalog.js';
import { load, save, saveProblem, cachedFile, currentProfile, deleteFiles, fileCopy, isFileGone, fileName as storedName, LIBRARY_LIMIT, releaseLibraryFiles } from './storage.js';
import { packageFiles } from './tools/files.js';
import { fileRouter } from './shared/file-routing.js';
import { textKind } from './shared/text-kind.js';
import { once } from './shared/once.js';
import { esc } from './shared/studio.js';
import { mainTextField } from './shared/fields.js';
import { resultText, handover } from './shared/results.js';
import { resultFiles, worksOnText } from './shared/recipes.js';
import { fitDrawing, fromDisk, toast, typesOf, holdsSecret, learnAll, explainFailure, shownType, learnTypes, currentRoute, toolHref, size, empty, heading, pageStart, resultURL, glyph } from './page-parts.js';

// What this file needs from src/main.js. createYourFiles() receives it once, when the page starts.
let state, catalog, byID, paneOf, navigate, drawWhenFree, drawNow, drawSoon;
// src/main.js calls this once, before anything else here is used. The page listens for downloads from then on.
export function createYourFiles(page) {
  ({ state, catalog, byID, paneOf, navigate, drawWhenFree, drawNow, drawSoon } = page);
  document.addEventListener('click', event => recordBlobAnchor(event.target.closest?.('a[download]')), true);
  // Library download anchors keep href="#" until their blob URL is hydrated;
  // stop a click in that window from downloading the page itself under the file name.
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[data-lib-download]');
    if (link && link.getAttribute('href') === '#') { event.preventDefault(); toast('Preparing that file, try again in a moment.'); }
  }, true);
  // Many tools render a download link instead of clicking it (for example GIF
  // export). Record blob anchors as they appear, not only when clicked.
  if (document.body) {
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches?.('a[download]')) recordBlobAnchor(node);
        node.querySelectorAll?.('a[download]').forEach(recordBlobAnchor);
      }
    }).observe(document.body, { childList: true, subtree: true });
  }
}

// Tools that can take the output of another tool: they have a text or file field, or are a widget that opens files.
const FILE_WIDGETS = new Set(['barcode-scanner', 'font-specimen', 'm3u-player', 'audio-trim-widget', 'video-trim-widget', 'bpm-key-finder', 'colorblind-simulator', 'image-editor', 'gif-editor', 'pdf-suite', 'data-suite', 'video-suite', 'audio-suite', 'text-suite', 'vector-suite', 'document-suite', 'social-suite']);
export const canReceive = item => item.run ? item.fields.some(field => ['files', 'textarea', 'text'].includes(field.type)) : FILE_WIDGETS.has(item.widget);
export function detectKind(text) {
  const kind = textKind(text);
  return kind && { ...kind, ids: kind.ids.filter(id => byID.has(id)) };
}
export const router = once(() => fileRouter(catalog, aliases));
export const dropCandidates = files => router().candidates(files, { rules: state.prefs.dropRules, defaults: state.prefs.defaultTools, usage: state.usage, typesOf });
const LIBRARY_KINDS = [
  { id: 'images', label: 'Images', icon: 'imageplus', test: e => (e.mime || '').startsWith('image/') },
  { id: 'video', label: 'Video', icon: 'video', test: e => (e.mime || '').startsWith('video/') },
  { id: 'audio', label: 'Audio', icon: 'media', test: e => (e.mime || '').startsWith('audio/') },
  { id: 'documents', label: 'Documents', icon: 'filetext', test: e => /\.pdf$/i.test(e.name) || e.mime === 'application/pdf' },
  { id: 'data', label: 'Data & spreadsheets', icon: 'database', test: e => /\.(csv|tsv|xlsx|xls|json|ndjson|parquet)$/i.test(e.name) },
  { id: 'text', label: 'Text & code', icon: 'text', test: e => (e.mime || '').startsWith('text/') || /\.(md|markdown|txt|html?|css|js|xml|ya?ml|toml|log)$/i.test(e.name) },
  { id: 'archives', label: 'Archives', icon: 'archive', test: e => /\.(zip|tar|gz|bz2|xz|7z)$/i.test(e.name) || /(zip|tar|gzip)/.test(e.mime || '') },
  { id: 'other', label: 'Other files', icon: 'file', test: () => true },
];
const libraryKindOf = entry => LIBRARY_KINDS.find(kind => kind.test(entry))?.id || 'other';
const LIBRARY_MAX_BLOB = 100 * 1024 * 1024;
function loadLibrary() {
  let entries = load('your-files', []);
  const legacy = load('result-gallery', []);
  if (legacy.length) {
    const migrated = legacy.filter(e => e.text != null).map(e => ({
      id: 'legacy-' + e.time, name: `${e.tool}-result.txt`, tool: e.tool, toolName: e.name || e.tool,
      time: e.time, size: e.text.length, mime: 'text/plain', text: e.text, blobId: null,
    }));
    entries = [...migrated, ...entries].slice(0, LIBRARY_LIMIT);
    if (save('your-files', entries)) save('result-gallery', []);
  }
  return entries;
}
export async function recordLibraryFile({ blob, name, toolId, toolName }) {
  try {
    if (state.prefs.keepResults === false) return null;
    if (!blob || blob.size > LIBRARY_MAX_BLOB) return null;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const blobId = storedName('library', id);
    await cachedFile('put', blobId, blob);
    const entry = { id, name: name || 'download', tool: toolId || 'download', toolName: toolName || 'Download', time: Date.now(), size: blob.size, mime: blob.type || '', blobId };
    const entries = [entry, ...load('your-files', [])];
    const evicted = entries.slice(LIBRARY_LIMIT);
    if (!save('your-files', entries.slice(0, LIBRARY_LIMIT))) { await cachedFile('delete', blobId).catch(() => {}); return null; }
    await releaseLibraryFiles(evicted);
    redrawGallery();
    return entry;
  } catch { return null; }
}
export async function recordGallery(pane, output) {
  if (holdsSecret(pane) || output?.secret) return;
  const { item } = pane;
  try {
    const own = output?.files || [], files = await resultFiles(output, `${item.id}-result.txt`);
    // A text that is no file of the result is kept up to this length.
    const kept = files.filter(file => own.includes(file) || resultText(output).length <= 200000);
    await Promise.all(kept.map(({ blob, name }) => recordLibraryFile({ blob, name, toolId: item.id, toolName: item.name })));
  } catch { /* library recording is best-effort */ }
}
// The content of a row of Your Files, or null when it is not found. isFileGone() tells whether that is for good.
async function libraryFile(entry, read = id => cachedFile('get', id)) {
  if (entry.blobId) {
    const blob = await read(entry.blobId).catch(error => { if (error?.name !== 'UnreadableFile') throw error; });
    if (blob?.size || (blob && !entry.size)) return blob;
  }
  return entry.text != null ? new Blob([entry.text], { type: entry.mime || 'text/plain' }) : null;
}
const libraryBlob = (entry, read) => libraryFile(entry, read).catch(() => null);
const recordedDownloadHrefs = new Set();
function recordBlobAnchor(link) {
  if (!link || link.hasAttribute('data-no-library') || link.hasAttribute('data-library-download')) return;
  const href = link.getAttribute('href') || '';
  if (!href.startsWith('blob:') || recordedDownloadHrefs.has(href) || state.prefs.keepResults === false) return;
  recordedDownloadHrefs.add(href);
  const name = link.getAttribute('download') || 'download';
  const pane = paneOf(link);
  if (holdsSecret(pane)) return;
  const tool = pane?.item;
  const disk = fromDisk.get(href);
  fetch(href).then(async response => {
    // The size is known before the content is read.
    if (Number(response.headers.get('content-length')) > LIBRARY_MAX_BLOB) await response.body?.cancel();
    else {
      const blob = await response.blob();
      if (!disk || !await hasChanged(disk)) await recordLibraryFile({ blob, name, toolId: tool?.id || 'download', toolName: tool?.name || 'Download' });
    }
  }).catch(() => {});
}
const STUDIO_ACCEPTS = {
  'image-editor': e => (e.mime || '').startsWith('image/') && !/\.gif$/i.test(e.name),
  'gif-editor': e => /\.gif$/i.test(e.name) || (e.mime || '').startsWith('image/'),
  'pdf-suite': e => /\.pdf$/i.test(e.name),
  'data-suite': e => /\.(csv|tsv|xlsx|json|ndjson|jsonl)$/i.test(e.name),
  'video-suite': e => (e.mime || '').startsWith('video/'),
  'audio-suite': e => (e.mime || '').startsWith('audio/'),
  'text-suite': e => (e.mime || '').startsWith('text/') || /\.(md|txt|html?|log)$/i.test(e.name),
  'vector-suite': e => /\.svg$/i.test(e.name),
  // Other JSON files are no documents. The Studio saves its own as document-spec.json, and Your Files knows who made a file.
  'document-suite': e => /\.json$/i.test(e.name) && (e.tool === 'document-suite' || /^document-spec\b/i.test(e.name)),
  'social-suite': e => (e.mime || '').startsWith('image/') && !/photoshop|psd/.test(e.mime),
  // Only version 1.1.0 kept backups of a vault in Your Files.
  'vault-suite': e => /\.json$/i.test(e.name) && e.tool === 'vault-suite',
};
// What to say when a file is dropped that a Studio does not take.
export const STUDIO_TAKES = {
  'image-editor': 'pictures and Photoshop files', 'gif-editor': 'GIFs and pictures', 'pdf-suite': 'PDF files and pictures', 'data-suite': 'CSV, TSV, JSON and Excel files (.xlsx)',
  'video-suite': 'videos and subtitles (.srt, .vtt)', 'audio-suite': 'sound files', 'text-suite': 'text files such as Markdown, JSON, CSV, XML and HTML', 'vector-suite': 'SVG files',
  'document-suite': 'document specs (.json) and pictures', 'social-suite': 'pictures', 'vault-suite': 'files only through its own buttons',
};
function defaultEditorFor(entry) {
  if (/\.svg$/i.test(entry.name)) return 'vector-suite';
  if (/\.gif$/i.test(entry.name)) return 'gif-editor';
  if (/\.pdf$/i.test(entry.name)) return 'pdf-suite';
  if ((entry.mime || '').startsWith('image/')) return 'image-editor';
  if ((entry.mime || '').startsWith('video/')) return 'video-suite';
  if ((entry.mime || '').startsWith('audio/')) return 'audio-suite';
  if (/\.(csv|tsv|xlsx)$/i.test(entry.name)) return 'data-suite';
  if (/\.json$/i.test(entry.name)) return 'data-suite';
  if ((entry.mime || '').startsWith('text/') || /\.(md|markdown|txt|html?|log)$/i.test(entry.name)) return 'text-suite';
  return null;
}
// The tools to choose from for a file or a result: favorites first, then the ones that fit best.
const offered = (ids, from) => {
  const list = [...new Set(ids)].filter(id => byID.has(id) && id !== from?.id), isFavorite = id => state.favorites.includes(id);
  return [...list.filter(isFavorite), ...list.filter(id => !isFavorite(id))].map(id => byID.get(id));
};
// As many as 'Send result to another tool' shows of each kind, and as many as 'Open with…' shows. More than 100 tools take pictures.
const SEND_LIMIT = 14, OPEN_LIMIT = 30;
// The Studios that open a file. `tool` made it, if that is known.
const studiosFor = (file, tool) => Object.keys(STUDIO_ACCEPTS).filter(id => STUDIO_ACCEPTS[id]({ name: file.name, mime: shownType(file), tool }));
// The tools for a file of Your Files, the same as on the home page and the Studios. File Inspector takes every file.
function toolsForEntry(entry, file) {
  const list = offered([...studiosFor(file, entry.tool), ...dropCandidates([file])]), shown = list.slice(0, OPEN_LIMIT), inspector = byID.get('file-inspector');
  return shown.includes(inspector) ? shown : [...shown.slice(0, OPEN_LIMIT - 1), inspector];
}
// What a result hands to another tool. The content of its files says which field takes them.
export async function handedOver(output) {
  const given = await handover(output);
  await learnAll(given.files);
  return given;
}
// The same, or null after saying that its files cannot be read.
export async function passedOn(pane) {
  try { return await handedOver(pane.output); } catch (error) { toast(`The result cannot be passed on: ${explainFailure(error)}`, 8000); return null; }
}
export function toolsForText(text, from) {
  const worksOn = ({ fields }) => fields && mainTextField(fields)?.type === 'textarea' && worksOnText(fields);
  return offered([...(detectKind(text)?.ids || []), ...catalog.filter(worksOn).map(tool => tool.id)], from).slice(0, SEND_LIMIT);
}
// The Studios that open several files together: clips, sounds, and pictures that become the frames of a GIF.
const TAKES_SEVERAL = { 'video-suite': () => true, 'audio-suite': () => true, 'gif-editor': files => !files.some(({ name }) => /\.gif$/i.test(name)) };
// The files of a result that this tool gets. The other Studios open one file, and would drop the rest without a word.
export function openedBy(id, files) {
  const fitting = STUDIO_ACCEPTS[id] ? files.filter(file => studiosFor(file).includes(id)) : [];
  if (!fitting.length) return files;
  return TAKES_SEVERAL[id]?.(fitting) ? fitting : fitting.slice(0, 1);
}
// Whether several files are one result in different formats, such as data.csv and data.json.
const isOneResult = files => new Set(files.map(file => file.name)).size === files.length && new Set(files.map(file => file.name.replace(/\.[^.]*$/, ''))).size === 1;
// First the tools for all of the files, then the Studios that open only some of them.
export async function toolsForFiles(files, from) {
  await learnAll(files);
  const studios = [...new Set(files.flatMap(file => studiosFor(file)))].filter(id => canReceive(byID.get(id)));
  const isWhole = id => openedBy(id, files).length === files.length || isOneResult(files) && files.every(file => studiosFor(file).includes(id));
  const others = offered(studios.filter(id => !isWhole(id)), from);
  return [...offered([...studios.filter(isWhole), ...dropCandidates(files)], from).slice(0, SEND_LIMIT - others.length), ...others];
}
// The file of a row with its types learned, or null after saying why there is none.
async function storedFile(entry, read) {
  const blob = await libraryBlob(entry, read);
  if (!blob) {
    toast(!entry.blobId || await isFileGone(entry.blobId) ? 'That file is no longer stored. Re-run its tool to regenerate it.' : 'The browser cannot read that file on this page. Try again, or open LocalKit over localhost or HTTPS.');
    return null;
  }
  const file = new File([blob], entry.name, { type: entry.mime || blob.type });
  await learnTypes(file);
  return file;
}
// Opens a file in the given tool, else in its Studio, else in the tool that opens it when it is dropped on the home page.
async function openLibraryEntry(entry, targetId) {
  // The row can leave the list, and its file with it, while the tool still uses the file.
  const file = await storedFile(entry, fileCopy);
  if (file) navigate(targetId || defaultEditorFor({ ...entry, mime: shownType(file) }) || dropCandidates([file])[0], { files: [file] });
}
let libraryUrls = [];
export function hydrateLibrary() {
  libraryUrls.forEach(url => URL.revokeObjectURL(url));
  libraryUrls = [];
  const checks = loadLibrary().map(async entry => {
    const blob = await libraryFile(entry);
    if (!blob) return entry.blobId && await isFileGone(entry.blobId) && entry.id;
    const dl = document.querySelector(`[data-lib-download="${CSS.escape(entry.id)}"]`);
    if (!dl) return null;
    const url = URL.createObjectURL(blob);
    libraryUrls.push(url);
    // The file can have a new name by now. libraryRow() and the renaming set the one it is saved under.
    dl.href = url;
    const thumb = libraryKindOf(entry) === 'images' && document.querySelector(`[data-lib-thumb="${CSS.escape(entry.id)}"]`);
    if (thumb && !thumb.querySelector('img')) {
      const img = document.createElement('img');
      img.src = url;
      img.alt = '';
      img.loading = 'lazy';
      thumb.replaceChildren(img);
      fitDrawing(img, blob, { add: address => libraryUrls.push(address) });
    }
    return null;
  });
  // Rows whose file is gone for good, for example because the browser has cleared its storage, leave the list.
  Promise.all(checks.map(check => check.catch(() => null))).then(ids => {
    const gone = new Set(ids.filter(Boolean)), entries = loadLibrary(), left = entries.filter(entry => !gone.has(entry.id));
    if (left.length === entries.length || !save('your-files', left)) return;
    const count = entries.length - left.length;
    toast(count === 1 ? 'One file is no longer in this browser, so it was taken off the list.' : `${count} files are no longer in this browser, so they were taken off the list.`, 8000);
    redrawGallery();
  });
}
// Draws Your Files again after the list has changed.
function redrawGallery() { if (currentRoute()[0] === 'gallery') drawWhenFree(); }
function sayDeleted() {
  document.querySelector('#lib-open-dialog')?.close();
  toast('That file was deleted.');
  redrawGallery();
}
function libraryRow(entry) {
  const kind = LIBRARY_KINDS.find(k => k.id === libraryKindOf(entry)) || LIBRARY_KINDS[LIBRARY_KINDS.length - 1];
  return `<article class="library-row" data-lib-row="${esc(entry.id)}">
    <span class="library-thumb" data-lib-thumb="${esc(entry.id)}" aria-hidden="true">${icon(kind.icon, 20)}</span>
    <div class="library-meta"><h3 data-lib-name="${esc(entry.id)}">${esc(entry.name)}</h3>
    <p><a href="${toolHref(entry.tool)}" data-lib-tool="${esc(entry.id)}">${esc(byID.get(entry.tool)?.name || entry.toolName || entry.tool)}</a> · ${size(entry.size || 0)} · ${new Date(entry.time).toLocaleString()}</p></div>
    <div class="library-actions">
      <button type="button" class="button secondary-button" data-action="lib-open" data-id="${esc(entry.id)}" aria-label="Open ${esc(entry.name)}">Open</button>
      <button type="button" class="button secondary-button" data-action="lib-open-with" data-id="${esc(entry.id)}" aria-label="Open with… ${esc(entry.name)}">Open with…</button>
      <button type="button" class="button secondary-button" data-action="lib-rename" data-id="${esc(entry.id)}" aria-label="Rename ${esc(entry.name)}">Rename</button>
      <a class="button secondary-button" data-library-download data-lib-download="${esc(entry.id)}" href="#" download="${esc(entry.name)}" aria-label="Download ${esc(entry.name)}">Download</a>
      <button type="button" class="icon-button library-delete" data-action="lib-delete" data-id="${esc(entry.id)}" title="Delete ${esc(entry.name)}" aria-label="Delete ${esc(entry.name)}">${icon('trash', 16)}</button>
    </div>
  </article>`;
}
export function galleryPage() {
  const entries = loadLibrary();
  // Version 1.1.0 also kept the results of these tools.
  const secret = entries.filter(entry => byID.get(entry.tool)?.secret).length;
  const groups = LIBRARY_KINDS.map(kind => ({ ...kind, items: entries.filter(e => libraryKindOf(e) === kind.id) })).filter(g => g.items.length);
  const body = groups.length ? groups.map(g => `<section class="browse-section"><div class="browse-subhead"><h2>${g.label}</h2><span>${g.items.length} file${g.items.length === 1 ? '' : 's'}</span></div><div class="library-list">${g.items.map(libraryRow).join('')}</div></section>`).join('')
    : `<section>${empty('archive', 'No files yet', state.prefs.keepResults === false ? 'Keeping results is switched off in Settings.' : 'Run any tool and its results will be kept here, grouped by type.')}</section>`;
  return heading('Your files', 'Results of the tools you ran, kept in this browser profile.') + `<div class="settings-list"><section><div><h2>Library</h2><p>Newest ${LIBRARY_LIMIT} files are kept in this browser (up to 100 MB each). Results that hold passwords, keys or decrypted text are not kept. Clear the list any time.${state.prefs.keepResults === false && entries.length ? ' Keeping results is switched off in <a href="#/settings">Settings</a>, so nothing new is added.' : ''}</p>${secret ? `<p data-old-secrets>${secret === 1 ? 'One file here comes' : `${secret} files here come`} from tools that make or decrypt passwords, keys or text. An earlier version kept them. Delete them if you do not need them.</p>` : ''}</div><span class="recipe-row-actions"><button type="button" class="button secondary-button" data-action="backup-gallery" ${entries.length ? '' : 'disabled'}>Download backup (ZIP)</button><button type="button" class="button danger-button" data-action="clear-gallery" ${entries.length ? '' : 'disabled'}>Clear library</button></span></section>${body}</div>
  <dialog id="lib-open-dialog" class="lib-dialog" aria-label="Open with">
    <form method="dialog">
      <h3 data-lib-dialog-title>Open with…</h3>
      <div class="lib-targets" data-lib-targets></div>
      <div class="create-actions"><button class="button ghost-button" value="cancel">Cancel</button></div>
    </form>
  </dialog>`;
}
// The press of 'Open with…' that is waiting for its file.
let openWith;
// The buttons of Your Files.
export async function libraryAction(control) {
  switch (control.dataset.action) {
    case 'backup-gallery': {
      const entries = loadLibrary();
      if (!entries.length) break;
      const files = [];
      let skipped = 0;
      for (const entry of entries) {
        const blob = await libraryBlob(entry);
        if (!blob) { skipped++; continue; }
        files.push({ name: entry.name || 'file', blob, time: entry.time });
      }
      if (!files.length) { toast('No readable files in the library to back up.'); break; }
      const packed = await packageFiles(files, 'localkit-library-backup');
      const link = document.createElement('a');
      link.href = resultURL(packed.blob);
      link.download = packed.name;
      link.setAttribute('data-no-library', '');
      document.body.append(link);
      link.click();
      link.remove();
      toast(`Library backup downloaded (${files.length} file${files.length === 1 ? '' : 's'}${skipped ? `, ${skipped} skipped` : ''}).${packed.note ? ' ' + packed.note : ''}`);
      break;
    }
    case 'clear-gallery': {
      const count = loadLibrary().length;
      if (!count || !confirm(`Delete ${count === 1 ? 'the file' : `all ${count} files`} in Your Files? This cannot be undone.`)) break;
      const rows = loadLibrary();
      if (!save('your-files', []) || !save('result-gallery', [])) { toast('Nothing was deleted. ' + saveProblem()); break; }
      await deleteFiles({ profile: currentProfile(), kind: 'library' }).catch(() => {});
      await releaseLibraryFiles(rows);
      redrawGallery();
      toast('Your Files is empty now.');
      break;
    }
    case 'lib-delete': {
      const entries = loadLibrary(), entry = entries.find(row => row.id === control.dataset.id);
      if (!entry) { sayDeleted(); break; }
      if (!confirm(`Delete “${entry.name}” from Your Files? This cannot be undone.`)) break;
      const buttons = () => [...document.querySelectorAll('[data-action="lib-delete"]')], position = buttons().indexOf(control);
      // Another tab may have changed the list while the question was open.
      if (!save('your-files', loadLibrary().filter(row => row.id !== entry.id))) { toast('The file was not deleted. ' + saveProblem()); break; }
      await releaseLibraryFiles([entry]);
      redrawGallery();
      (buttons()[position] || buttons().at(-1) || pageStart()).focus({ preventScroll: true });
      toast(`Deleted ${entry.name}.`);
      break;
    }
    case 'lib-open': {
      const entry = loadLibrary().find(e => e.id === control.dataset.id);
      if (entry) openLibraryEntry(entry); else sayDeleted();
      break;
    }
    case 'lib-open-with': {
      const entry = loadLibrary().find(e => e.id === control.dataset.id);
      if (!entry) { sayDeleted(); break; }
      // Of two buttons pressed one after the other, only the last one counts.
      const asked = openWith = {}, file = await storedFile(entry), dialog = document.querySelector('#lib-open-dialog');
      if (!file || !dialog || asked !== openWith) break;
      dialog.querySelector('[data-lib-dialog-title]').textContent = `Open "${entry.name}" with…`;
      dialog.querySelector('[data-lib-targets]').innerHTML = toolsForEntry(entry, file).map(tool => `<button type="button" class="button secondary-button" data-action="lib-open-target" data-id="${esc(entry.id)}" data-lib-target="${esc(tool.id)}">${glyph(tool.group, customIcons[tool.id])} ${esc(tool.name)}</button>`).join('');
      dialog.showModal();
      break;
    }
    case 'lib-open-target': {
      const entry = loadLibrary().find(e => e.id === control.dataset.id);
      document.querySelector('#lib-open-dialog')?.close();
      if (entry) openLibraryEntry(entry, control.dataset.libTarget); else sayDeleted();
      break;
    }
    case 'lib-rename': {
      const id = control.dataset.id;
      const entry = loadLibrary().find(e => e.id === id);
      const headingEl = document.querySelector(`[data-lib-name="${id}"]`);
      if (!entry) sayDeleted();
      if (!entry || !headingEl) break;
      const input = document.createElement('input');
      input.type = 'text';
      input.value = entry.name;
      input.setAttribute('aria-label', 'File name');
      input.dataset.libRenameInput = id;
      headingEl.replaceWith(input);
      input.focus();
      input.select();
      const row = input.closest('[data-lib-row]');
      const ended = new AbortController();
      let finished = false, pressed = false;
      const show = () => {
        ended.abort();
        if (input.isConnected) {
          const back = document.activeElement === input;
          input.replaceWith(headingEl);
          if (back) row.querySelector('[data-action="lib-rename"]').focus({ preventScroll: true });
          // The new name can belong to another group.
          if (libraryKindOf({ ...entry, name: headingEl.textContent }) !== libraryKindOf(entry)) drawSoon();
        }
        setTimeout(drawNow);
      };
      const finish = name => {
        if (finished) return;
        finished = true;
        if (name !== entry.name && !save('your-files', loadLibrary().map(e => e.id === id ? { ...e, name } : e))) {
          toast('Not renamed. ' + saveProblem());
          name = entry.name;
        }
        // The labels of the buttons end with the name of the file.
        for (const control of row.querySelectorAll('.library-actions [aria-label]')) {
          const label = control.getAttribute('aria-label');
          control.setAttribute('aria-label', label.slice(0, label.length - headingEl.textContent.length) + name);
        }
        headingEl.textContent = name;
        row.querySelector('[data-lib-download]').download = name;
        if (!pressed) show();
      };
      // A press on another button ends the renaming too. The buttons must not move until its click has arrived, which
      // is right after the mouse button goes up. A menu or a drag can take the place of that.
      const during = (type, use) => addEventListener(type, use, { capture: true, signal: ended.signal });
      during('mousedown', () => { pressed = true; });
      for (const type of ['mouseup', 'contextmenu', 'dragend']) during(type, () => { pressed = false; if (finished) setTimeout(show); });
      const newName = () => input.value.trim() || entry.name;
      input.addEventListener('keydown', e => { if (e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); finish(newName()); } else if (e.key === 'Escape') finish(entry.name); });
      // When only the window loses the focus, the field keeps it and the renaming goes on.
      input.addEventListener('blur', () => { if (document.activeElement !== input) finish(newName()); });
      break;
    }
  }
}
