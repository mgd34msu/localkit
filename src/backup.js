// Profile backups. A backup is one JSON object that holds every 'localkit:' key with its stored text and, since
// version 1.2, files: [{ name, type, lastModified, data }] with the stored files in base64. Version 1.1.0 ignores
// that field, and its own backups have no files.
import { toBase64, fromBase64 } from './tools/schema.js';
import { faultIn, usablePart } from './shared/stored.js';
import { isOwnName, studioFiles, wholeText } from './shared/studio-files.js';
import { cachedFile, checkRoom, copyName, currentProfile, deleteFiles, fileInfo, fileName, isStorageFull, LIBRARY_LIMIT, listProfiles, localKitKeys, RECENT_LIMIT, rowsOf, splitKey, storedFiles, storeImported, withMark } from './storage.js';

// More would need over a gigabyte of memory while an encrypted backup is read.
export const BACKUP_FILES_LIMIT = 50 * 1024 ** 2;
const parse = text => { try { return JSON.parse(text); } catch { return undefined; } };
const studioOf = name => name.startsWith('autosave-') ? name.slice(9) : null; // with a number for further projects: 'image2'
const ofStudio = (files, profile, studio) => files.filter(file => file.profile === profile && file.kind === 'autosave' && file.id.startsWith(studio + '-'));
// An empty file belongs only to a row that says so; version 1.1.0 left others behind when a browser could not write.
const isFileOf = (row, size) => size > 0 || (size === 0 && !row.size);
// Leaves out files whose content is gone. Video Studio of version 1.1.0 left such files behind.
async function readableFiles(files) {
  const blobs = await Promise.all(files.map(({ name }) => cachedFile('get', name).catch(() => null)));
  return files.filter((_, index) => blobs[index]);
}
const bytesOf = files => files.reduce((sum, file) => sum + file.size, 0);
// The files of a Studio project as { files, partly } (src/shared/studio-files.js). `read` returns the text of a file, for a
// description that is one itself.
async function neededFiles(slot, state, read) {
  if (!state?.inFile) return studioFiles(slot, state);
  const { files } = studioFiles(slot, parse(wholeText(state, await read(state.inFile).catch(() => '') || '')));
  return { files: [state.inFile, ...files], partly: false };
}
const projectOf = (slot, profile, state) => ({ slot, profile, title: typeof state?.projectTitle === 'string' ? state.projectTitle : '' });

// Returns { profile, left, unreadable }. `left` counts the stored files that are not in the backup, and has { slot, profile, title } of the
// Studio projects that are not, and of those that are there without their pictures.
// `unreadable` names, in words, the stored values that are not in the backup, or only in part, because they are damaged.
// When not everything has room, the last project of each Studio comes first, then Your Files, earlier projects, and at last
// the copies of recent files, which are on the user's disk as well.
export async function createBackup(withFiles = true) {
  const profile = {}, files = [], left = { files: 0, projects: [], pictures: [] }, unreadable = new Set();
  const stored = await readableFiles(await storedFiles());
  const byName = new Map(stored.map(file => [file.name, file]));
  let room = BACKUP_FILES_LIMIT;
  // Adds all of the files or none of them.
  const add = async group => {
    const bytes = bytesOf(group);
    if (!withFiles || !group.length || bytes > room) return false;
    const read = [];
    for (const { name } of group) {
      const blob = await cachedFile('get', name).catch(() => null);
      if (!blob) return false;
      read.push({ name, type: blob.type, lastModified: blob.lastModified, data: toBase64(new Uint8Array(await blob.arrayBuffer())) });
    }
    room -= bytes;
    files.push(...read);
    return true;
  };
  const keys = localKitKeys().map(key => ({ key, ...splitKey(key) })).filter(({ key, name, profile: owner }) => {
    const text = localStorage.getItem(key), value = parse(text);
    // An import refuses damaged data, so it does not go into a backup.
    const usable = faultIn(name, value) ? usablePart(name, value) : value;
    const isLost = usable === undefined || Boolean(faultIn(name, usable));
    // The list of profiles is made again from the keys.
    if (owner && (isLost || usable !== value)) unreadable.add(inProfile((isLost ? '' : 'part of ') + partName(name), owner));
    if (isLost) return false;
    profile[key] = usable === value ? text.trimEnd() : JSON.stringify(usable);
    return true;
  });
  const newest = [], earlier = [], seen = new Set();
  const projects = keys.filter(entry => studioOf(entry.name)).map(({ key, name, profile: owner }) => ({ key, slot: studioOf(name), owner, state: parse(profile[key]) }))
    .sort((a, b) => (b.state?.savedAt || 0) - (a.state?.savedAt || 0));
  for (const project of projects) {
    const studio = `${project.owner} ${project.slot.replace(/(?<!\d)\d+$/, '')}`;
    // An emptied project would only take the place of another one.
    if (project.state?.projectTitle === '') delete profile[project.key];
    else { (seen.has(studio) ? earlier : newest).push(project); seen.add(studio); }
  }
  const addProjects = async some => {
    for (const { key, slot, owner, state } of some) {
      const nameOf = id => fileName('autosave', id, owner);
      const needed = await neededFiles(slot, state, async id => (await cachedFile('get', nameOf(id)))?.text());
      const group = needed.files.map(id => byName.get(nameOf(id))).filter(Boolean);
      // Files that this browser has lost as well are named when the backup is imported.
      if (!group.length || await add(group)) continue;
      if (!needed.partly) delete profile[key];
      // A design keeps the note that it had a picture, so that the import can say what is missing, and the size of the
      // picture, so that the import can recognise it.
      else if (state.hasSubject) profile[key] = JSON.stringify({ ...state, pictureSize: bytesOf(group) });
      left[needed.partly ? 'pictures' : 'projects'].push(projectOf(slot, owner, state));
    }
  };
  await addProjects(newest);
  for (const { key, profile: owner } of keys.filter(entry => entry.name === 'your-files')) {
    const rows = [];
    for (const row of rowsOf('your-files', owner)) {
      const file = byName.get(row.blobId), usable = isFileOf(row, file?.size);
      if (row.text != null || (usable && await add([file]))) rows.push(row);
      else if (usable) left.files++;
    }
    profile[key] = JSON.stringify(rows);
  }
  await addProjects(earlier);
  for (const { key, profile: owner } of keys.filter(entry => entry.name === 'recent')) {
    const rows = [];
    for (const { copy, ...row } of rowsOf('recent', owner)) {
      const file = row.saved && byName.get(copy || row.id);
      if (file && await add([file])) rows.push(copy ? { ...row, copy } : row);
      else { rows.push({ ...row, saved: false }); if (file) left.files++; }
    }
    profile[key] = JSON.stringify(rows);
  }
  if (files.length) profile.files = files;
  return { profile, left, unreadable: [...unreadable] };
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// Rows that are already here stay. Imported rows fill the list up to its limit.
function mergeRows(local, imported, limit) {
  const here = new Set(local.map(row => row.id)), newer = new Map(imported.map(row => [row.id, row]));
  const kept = local.map(row => newer.get(row.id) || row), added = imported.filter(row => !here.has(row.id));
  return [...kept, ...added.slice(0, Math.max(0, limit - kept.length))].sort((a, b) => (b.time || 0) - (a.time || 0));
}

// Names the vaults that an import would replace and nobody could bring back without their password.
function vaultsReplacedBy(backup) {
  const names = [];
  for (const [key, value] of Object.entries(isObject(backup) ? backup : {})) {
    const { profile, name } = splitKey(key), here = localStorage.getItem(key);
    if (!key.startsWith('localkit:') || !['vault-suite-blob', 'vault'].includes(name) || typeof value !== 'string') continue;
    const old = parse(here ?? 'null');
    if (old === null || here === value || (old?.data && old.data === parse(value)?.data)) continue;
    names.push((name === 'vault' ? 'Secure Notes' : 'the Vault') + (profile === currentProfile() ? '' : ` in the profile “${profile}”`));
  }
  return names;
}
// What else an import can overwrite that the user has made, by key.
const PARTS = {
  favorites: 'favorites', presets: 'presets', scratchpad: 'the scratchpad', snippets: 'snippets', kanban: 'the kanban board', habits: 'habits',
  budget: 'the budget', countdowns: 'countdowns', 'custom-tools': 'custom tools', 'widget:calendar-notes': 'calendar notes', 'widget:subscriptions': 'subscriptions', 'widget:flashcards-text': 'flashcards', 'document-studio-spec': 'the document in Document Studio',
};
// The rest of what a backup can lack.
const MORE_PARTS = { vault: 'Secure Notes', 'vault-suite-blob': 'the Vault', 'vault-suite-earlier': 'earlier vaults', preferences: 'settings', 'your-files': 'the list of Your Files', recent: 'recent files', history: 'recent tools', usage: 'most used tools', 'recipe-draft': 'the recipe draft',
  'clipboard-history': 'the clipboard history', 'result-gallery': 'results of an older version', 'widget:whiteboard': 'the whiteboard', 'widget:days-until': 'the days-until counter', 'widget:world-clock': 'the zone of World Clock', 'widget:eyedropper': 'picked colors', 'widget:flashcards-known': 'which flashcards are known' };
const partName = name => PARTS[name] || MORE_PARTS[name] || (studioOf(name) ? 'a Studio project' : name.startsWith('draft:') ? 'a draft' : `a value that this version does not know (“${name}”)`);
const inProfile = (part, profile) => profile && profile !== 'main' ? `${part} (${profile})` : part;
const PREFERENCES = { recipes: 'recipes', collections: 'collections', services: 'the services wall', dropRules: 'drop rules', watchRules: 'watch rules', defaultTools: 'default tools', pinnedTools: 'pinned tools' };
const hasContent = value => Array.isArray(value) ? value.length > 0 : isObject(value) ? Object.values(value).some(hasContent) : Boolean(value);
// Whether everything in `old` is still there in `next`, which may hold more.
const keeps = (old, next) => Array.isArray(old) ? Array.isArray(next) && keepsList(old, next)
  : isObject(old) ? isObject(next) && Object.keys(old).every(key => keeps(old[key], next[key])) : old === next;
// The same text for equal values, whatever the order of their names.
const textOf = value => JSON.stringify(value, (_, part) => isObject(part) ? Object.fromEntries(Object.keys(part).sort().map(key => [key, part[key]])) : part);
// Most rows are in both lists as they are. One that has only got more to it, as with another version of LocalKit, is looked
// for from the place of the last one on, because the order is the same as a rule. A list of thousands of rows in another
// order would freeze the page, so the search has a limit, and the user is asked.
function keepsList(old, next) {
  const same = new Set(next.map(textOf));
  let at = 0, left = next.length * 20 + 10000;
  return old.every(item => {
    if (same.has(textOf(item))) return true;
    if (item === null || typeof item !== 'object') return false;
    for (let tried = 0; tried < next.length && left-- > 0; tried++, at++) {
      if (at >= next.length) at = 0;
      if (keeps(item, next[at])) return true;
    }
    return false;
  });
}
function replacedParts(values) {
  const parts = [...values].flatMap(([key, text]) => {
    if (localStorage.getItem(key) === text) return [];
    const { name, profile } = splitKey(key), old = parse(localStorage.getItem(key)), next = parse(text), lost = (was, is) => hasContent(was) && !keeps(was, is);
    const found = name === 'preferences' ? Object.keys(PREFERENCES).filter(part => lost(old?.[part], next?.[part])).map(part => PREFERENCES[part])
      : (Object.hasOwn(PARTS, name) || studioOf(name)) && lost(old, next) ? [PARTS[name] || 'open Studio projects'] : [];
    return found.map(part => inProfile(part, profile));
  });
  return [...new Set(parts)];
}
function newTools(key, text) {
  const here = new Set(rowsOf('custom-tools', splitKey(key).profile).map(tool => JSON.stringify([tool.id, tool.run])));
  return (parse(text) || []).filter(tool => !here.has(JSON.stringify([tool.id, tool.run]))).map(tool => tool.name || tool.id);
}

// Checks a whole backup first and then stores it. If anything cannot be stored, everything is put back and an
// error is thrown. Returns { missing, projects, pictures, tooMany }: how many files, which Studio projects and the pictures
// of which projects were not in the backup, as createBackup() names them, and how many files did not fit into Your Files.
// `ask` is called before anything is stored, with { replaces, tools }: what would be lost here, in words, and the names
// of custom tools that are new here. It returns null to stop, which this function then returns too, or { tools } to say
// whether the custom tools may be stored.
export async function restoreBackup(backup, ask = () => ({ tools: true })) {
  const entries = Object.entries(isObject(backup) ? backup : {})
    .filter(([key, value]) => key.startsWith('localkit:') && typeof value === 'string' && value !== 'undefined')
    .map(([key, value]) => ({ key, value, content: parse(value), ...splitKey(key) }));
  if (!entries.length) throw new Error('That file is not a LocalKit profile.');
  for (const { name, content } of entries) {
    const fault = content === undefined ? `"${name}" is not readable` : faultIn(name, content);
    if (fault) throw new Error(`That profile file is damaged: ${fault}. Nothing was imported.`);
  }
  const attached = backup.files ?? [];
  if (!Array.isArray(attached) || !attached.every(file => typeof file?.name === 'string' && typeof file.data === 'string')) throw new Error('That profile file is damaged: its stored files are not readable. Nothing was imported.');
  const files = new Map(attached.map(file => [file.name, { ...file, ...fileInfo(file.name) }]));
  const stored = await storedFiles(), here = new Map((await readableFiles(stored)).map(file => [file.name, file.size]));
  const values = new Map(), names = new Set(), replaced = [], result = { missing: 0, projects: [], pictures: [], tooMany: 0 };
  for (const { key, name, value, content, profile } of entries) {
    const studio = studioOf(name);
    if (name === 'profiles' && !profile) values.set(key, JSON.stringify([...new Set([...listProfiles(), ...(content || [])])]));
    else if (studio) {
      const nameOf = id => fileName('autosave', id, profile), old = ofStudio(stored, profile, studio), text = localStorage.getItem(key);
      const needed = await neededFiles(studio, content, async id => files.has(nameOf(id)) ? new TextDecoder().decode(fromBase64(files.get(nameOf(id)).data)) : (await cachedFile('get', nameOf(id)))?.text());
      const own = needed.files.map(nameOf).filter(file => files.has(file));
      // Files that are still in this browser and belong to the imported project stay.
      const kept = needed.files.filter(id => !files.has(nameOf(id)) && here.has(nameOf(id)) && (isOwnName(id) || text === value)).map(nameOf);
      const missing = !needed.files.length || own.length || kept.length ? '' : needed.partly ? 'pictures' : 'projects';
      own.forEach(file => names.add(file));
      if (missing) result[missing].push(projectOf(studio, profile, content));
      if (missing === 'projects') continue;
      // The picture of a design stays when this browser has it under another name. Backups of version 1.1.0 name only its file.
      const { pictureSize, ...design } = content || {};
      const local = parse(text), isDesign = missing && design.hasSubject;
      const keepsPicture = Boolean(isDesign && old.length && local?.hasSubject)
        && (pictureSize ? bytesOf(old) === pictureSize : local.state?.subjectName === design.state?.subjectName);
      if (!keepsPicture) replaced.push(...old.filter(file => !kept.includes(file.name)));
      if (isDesign) Object.assign(design, { hasSubject: keepsPicture, subjectFile: keepsPicture ? local.subjectFile : undefined });
      values.set(key, isDesign || pictureSize !== undefined ? JSON.stringify(design) : value);
    } else if (name === 'your-files') {
      const listed = content || [], readable = listed.filter(row => row.text != null || files.has(row.blobId) || isFileOf(row, here.get(row.blobId)));
      const rows = mergeRows(rowsOf(name, profile), readable, LIBRARY_LIMIT);
      result.tooMany += readable.filter(row => !rows.includes(row)).length;
      result.missing += listed.length - readable.length;
      rows.forEach(row => files.has(row.blobId) && names.add(row.blobId));
      values.set(key, JSON.stringify(rows));
    } else if (name === 'recent') {
      const local = rowsOf(name, profile);
      // A copy that is already in this browser stays, whatever the backup says about that file.
      const copies = new Map(local.filter(row => row.saved && isFileOf(row, here.get(copyName(row)))).map(row => [row.id, copyName(row)]));
      const rows = (content || []).map(({ copy, ...row }) => {
        const file = copies.get(row.id) || copy || row.id;
        return copies.has(row.id) || (row.saved && (files.has(file) || isFileOf(row, here.get(file)))) ? { ...row, saved: true, copy: file } : { ...row, saved: false };
      });
      const merged = mergeRows(local, rows, RECENT_LIMIT);
      merged.forEach(row => row.saved && !copies.has(row.id) && files.has(copyName(row)) && names.add(copyName(row)));
      values.set(key, JSON.stringify(merged));
    } else if (name === 'vault-suite-earlier') {
      const local = rowsOf(name, profile), known = new Set(local.map(row => row.sealed.data)), added = (content || []).filter(row => !known.has(row.sealed.data));
      values.set(key, JSON.stringify([...local, ...added]));
    } else if (name === 'vault-suite-blob') {
      // A Vault that is open in another tab sees by a new `line` that its vault was replaced on purpose.
      const old = parse(localStorage.getItem(key) ?? 'null');
      values.set(key, !old || old.data === content?.data ? value : JSON.stringify({ ...content, line: crypto.getRandomValues(new Uint32Array(3)).join('-') }));
    } else values.set(key, value);
  }
  let blobs;
  try { blobs = [...names].map(name => [name, new Blob([fromBase64(files.get(name).data)], { type: String(files.get(name).type || '') })]); }
  catch { throw new Error('That profile file is damaged: its stored files are not readable. Nothing was imported.'); }

  const tools = [...values].filter(([key]) => splitKey(key).name === 'custom-tools').map(([key, value]) => ({ key, added: newTools(key, value) })).filter(({ added }) => added.length);
  const answer = ask({ replaces: [...vaultsReplacedBy(backup), ...replacedParts(values)], tools: tools.flatMap(({ added }) => added) });
  if (!answer) return null;
  if (!answer.tools) for (const { key } of tools) values.delete(key);

  const oldFiles = new Map(), oldValues = new Map();
  // The marks for the other tabs take room as well. When only they do not fit, the values are stored without them.
  const marked = map => {
    const texts = [...map].map(([key, value]) => [key, withMark(key, value)]);
    try { checkRoom(texts, true); return texts; } catch { return [...map]; }
  };
  // Writes over the old values, because an open tab takes a key that is gone for erased. What gets shorter comes first, so
  // that this never needs more room than the old values or the new ones. Not every browser counts by characters, so what has
  // no room yet is tried again as long as others find theirs. Returns the error of what is left, or null.
  const writeValues = (texts, store) => {
    const growth = ([key, value]) => (value?.length || 0) - (localStorage.getItem(key)?.length || 0);
    let left = texts.map(entry => [entry, growth(entry)]).sort((a, b) => a[1] - b[1]).map(([entry]) => entry), before, problem;
    do {
      before = left.length;
      problem = null;
      left = left.filter(([key, value]) => { try { store(key, value); return false; } catch (error) { problem = error; return true; } });
    } while (left.length && left.length < before);
    return problem;
  };
  try {
    checkRoom(values);
    for (const [name, blob] of blobs) {
      const old = here.has(name) && await cachedFile('get', name);
      oldFiles.set(name, old && new Blob([await old.arrayBuffer()], { type: old.type }));
      await cachedFile('put', name, blob);
    }
    // Only what this import has replaced is put back, as it was at that moment.
    const problem = writeValues(marked(values), (key, value) => { const old = localStorage.getItem(key); storeImported(key, value); oldValues.set(key, old); });
    if (problem) throw problem;
  } catch (error) {
    // For the other tabs an old value counts like an imported one. They would take it for a change that has overwritten the
    // import otherwise. When another tab has used the room for the marks meanwhile, they are put back without them.
    if (writeValues(marked(oldValues), storeImported)) writeValues([...oldValues], storeImported);
    for (const [name, old] of oldFiles) await (old ? cachedFile('put', name, old) : cachedFile('delete', name)).catch(() => {});
    throw new Error(isStorageFull(error) ? 'Browser storage does not have enough space for this backup. Nothing was imported.' : 'This browser could not store the backup. Nothing was imported.');
  }
  // Files of Studio projects that the backup has replaced.
  await Promise.all(replaced.filter(file => !names.has(file.name)).map(file => cachedFile('delete', file.name).catch(() => {})));
  // A newer state of such a project that src/autosave.js has noted besides the files would come back instead.
  for (const { key, name, profile } of entries) if (studioOf(name) && values.has(key)) await deleteFiles({ profile, kind: 'autosave', start: studioOf(name) + '-leaving' }).catch(() => {});
  return result;
}
