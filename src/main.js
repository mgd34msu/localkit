import '@fontsource-variable/manrope/wght.css';
import '@fontsource-variable/space-grotesk/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
// Later files win over earlier ones where both have a rule for the same thing.
import './styles/app.css';
import './styles/widgets.css';
import './styles/editors.css';
import './styles/pdf-studio.css';
import './styles/data-studio.css';
import './styles/video-studio.css';
import './styles/audio-studio.css';
import './styles/text-studio.css';
import './styles/vector-studio.css';
import './styles/document-studio.css';
import './styles/panels.css';
import './styles/library.css';
import './styles/print.css';
import { icon } from './icons.js';
import { groups, groupSections, quick, customIcons, aliases, referenceEntries, subcategoryOf, subcategoryRules } from './catalog.js';
import { load, save, saveProblem, onSaveProblem, announceChange, pageId, clearPreferences, cachedFile, copyName, currentProfile, deleteFiles, fileCopy, isFileGone, fileName as storedName, leftoverFiles, LIBRARY_LIMIT, listProfiles, createProfile, profileKeys, RECENT_LIMIT, releaseCopies, releaseLibraryFiles, rowsOf, setProfile, splitKey, storedFiles, encryptText, decryptText } from './storage.js';
import { BACKUP_FILES_LIMIT, createBackup, restoreBackup } from './backup.js';
import { discardAutosaves, finishAutosaves } from './autosave.js';
import { packageFiles } from './tools/files.js';
import { droppedFolders, hasFolder, openedFolder, saveToFolder } from './shared/folders.js';
import { fieldFit, fileRouter, filesFor, nameTypes, shareFiles, typeOf, typesInFile } from './shared/file-routing.js';
import { watchFolder } from './shared/folder-watch.js';
import { customToolName, readCustomTool } from './shared/custom-tools.js';
import { textKind } from './shared/text-kind.js';
import { readText } from './shared/decode.js';
import { imageBlob } from './shared/canvas.js';
import { extent, isNested, stringifyJSON } from './shared/numbers.js';
import { sortedIndexes, tableMarkup } from './shared/tables.js';
import { base64url, localDateTime, utf8 } from './tools/schema.js';
import { openShownLink } from './shared/shown-links.js';
import { followTextFile, openedFile, textFileField } from './shared/open-text.js';
import { withRemovedNotes } from './shared/removed-notes.js';
import { once } from './shared/once.js';
import { diffTextLines } from './shared/diff.js';
import { checkAddresses, isNewer, latestRelease } from './shared/requests.js';
import { changedSettings, describeChange, lastingNotes, listensOn } from './shared/server-settings.js';
import { activeShortcuts, copyAndSay, esc, layerOpen, makeDialog, onFiles, takeFiles, whyUnavailable } from './shared/studio.js';
import { isSecret, isSecretValue, collectValues, storedStep, secretsToAsk, removeStoredSecrets, toStep, fromStep, mainTextField, fileInsteadOfText, controlName, controlOf, fieldOf } from './shared/fields.js';
import { anyDate, fileText, resultText, resultNotes, handover } from './shared/results.js';
import { amount, choiceFor, fillStep, keepsDefault, place, resultFiles, runSteps, StepError, stepTextField, worksOnText } from './shared/recipes.js';
import { loadProblem, needFiles, pageBuild, serverBuild, showLoading, showLoadProblem } from './shared/loading.js';
import { createToolSearch, useSearchWords } from './shared/search.js';
import searchWordsUrl from './search-words.json?url';
import { currentId, RETIRED } from './shared/retired.js';

// Counts the parts that load without a wish of the user. When one of them is missing, the page stays as it is.
let loadsUnasked = 0;
const modules = import.meta.glob(['./tools/*.js', '!./tools/*-worker.js', '!./tools/schema.js'], { eager: true, import: 'tools' });
const definitions = withRemovedNotes(Object.assign({}, ...Object.values(modules).filter(Boolean)));
// The id of a removed tool still leads to its successor.
const isTaken = id => Object.hasOwn(definitions, id) || Object.hasOwn(RETIRED, id);
const isBuiltIn = id => isTaken(id) && !customDefs?.[id];
// Why a stored definition was not loaded, by its id. Settings shows it.
const customProblems = new Map();
function loadCustomTools() {
  const defs = {};
  const meta = new Map();
  for (const entry of load('custom-tools', [])) {
    try {
      const { id, name, group, description, fields, start } = readCustomTool(entry, isTaken, { stored: true });
      if (Object.hasOwn(defs, id)) continue;
      defs[id] = { description, fields, run: start };
      meta.set(id, { name, group });
    } catch (error) { customProblems.set(entry.id, error.message); }
  }
  return { defs, meta };
}
let customDefs, customMeta;
({ defs: customDefs, meta: customMeta } = loadCustomTools());
Object.assign(definitions, customDefs);
const knownEntries = new Map(referenceEntries.map(([id, name, group]) => [id, { name, group }]));
const orphanEntries = Object.keys(definitions).filter(id => !knownEntries.has(id)).map(id => [id, customMeta.get(id)?.name || id.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' '), customMeta.get(id)?.group && groups[customMeta.get(id).group] ? customMeta.get(id).group : 'utilities']);
const catalog = [...new Map([...referenceEntries, ...orphanEntries].filter(([id]) => definitions[id]).map(([id, name, group]) => [id, { id, name, group, ...definitions[id] }])).values()];
const byID = new Map(catalog.map(item => [item.id, item]));
// Built-in sample inputs for the Try sample button on tools that ship without one.
const SAMPLES = {
  'json-formatter': { input: '{"name":"Ada","tags":["math","code"],"score":9}' },
  'text-analyzer': { input: 'LocalKit runs entirely in your browser.\n\nPaste text, pick a file, or drop one anywhere to analyze it.' },
  'word-counter': { input: 'One two three. Four five!' },
  'url-encoder': { input: 'https://example.test/search?q=hello world&lang=en' },
  'csv-to-json': { input: 'name,city,score\nAda,London,9\nBo,Oslo,7' },
  'case-converter': { input: 'LocalKit offline tools', style: 'title-case' },
  'hash-generator': { input: 'hello localkit', algorithm: 'SHA-256' },
  'markdown-preview': { input: '# Heading\n\nSome **bold** text and a [link](https://example.test).' },
  'sql-formatter': { input: 'select name,score from people where score>5 order by score desc', dialect: 'sql' },
  'regex-tester': { input: 'Order 42 shipped on 2026-01-05', pattern: '\\d{4}-\\d{2}-\\d{2}', flags: 'g' },
  'semver-parser': { input: 'v1.4.2-beta.1+build.7' },
  'jwt-decoder': { token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFkYSIsImlhdCI6MTc2NzIyMDgwMH0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c' },
  'toml-converter': { input: 'title = "fixture"\ncount = 3\n', mode: 'TOML to JSON' },
  'ascii-table': { input: 'name,city,score\nAda,London,9\nBo,Oslo,7' },
  'editorconfig-generator': { maxLine: '100' },
  'git-commands': { query: 'branch' },
  'http-headers-reference': { query: 'cache' },
  'wifi-qr': { ssid: 'Home network' },
};
for (const [id, sample] of Object.entries(SAMPLES)) {
  const item = byID.get(id);
  if (item && !item.sample) item.sample = sample;
}
// Auto-samples for single-text-input tools that ship with an empty field:
// one click on "Try sample" loads input the tool can actually process.
const AUTO_SAMPLE_PATTERNS = [
  [/html-decode/, '&lt;p&gt;Fish &amp;amp; chips &copy; 2026&lt;/p&gt;'],
  [/html-minifier/, '<!-- Greeting -->\n<p>\n  Hello   <b>World</b>\n</p>\n'],
  [/url-decoder/, 'https%3A%2F%2Fexample.test%2Fsearch%3Fq%3Dhello%20world'],
  [/(?:url|utm)-cleaner/, 'https://example.test/article?id=7&utm_source=newsletter&utm_medium=email&fbclid=abc123'],
  [/query-string-builder/, 'q=hello world\nlang=en\npage=2'],
  [/sql-minifier/, '-- Best scores\nSELECT name,\n       score\nFROM people\nWHERE score > 5;'],
  [/markdown-formatter/, 'Shopping\n===\n* milk\n* bread\n\nSome __bold__ text.'],
  [/duplicate-word|repeated-phrase/, 'The blue sky is clear today. We flew under the blue sky until noon.'],
  [/duplicate-lines|sort-lines|random-picker/, 'pear\napple\nfig\napple\nbanana'],
  [/extra-spaces|trim-whitespace|text-cleaner/, '  Too   many    spaces  \n\n\n  in  this   text.  '],
  [/smart-quotes/, '“It’s ready,” she said.'],
  [/invisible-char/, 'pass\u200bword and\u00a0a hidden space'],
  [/unicode-normalizer/, 'Cafe\u0301 ﬁne №5'],
  [/fancy-to-plain/, '𝐋𝐨𝐜𝐚𝐥𝐊𝐢𝐭 𝓇𝓊𝓃𝓈 ⓞⓕⓕⓛⓘⓝⓔ'],
  [/jwt/, SAMPLES['jwt-decoder'].token],
  [/github-url/, 'https://github.com/nodejs/node/tree/main/doc'],
  [/markdown-(?:toc|link)/, '# Guide\n\n## Install\n\nRead the [manual](https://example.test/manual).\n\n## Use\n\nSee the [examples](https://example.test/examples "Examples").'],
  [/base64-decode/, 'SGVsbG8sIHdvcmxkIQ=='],
  [/hex-decoder/, '48656c6c6f'],
  [/sql-in-clause/, 'Ada\nGrace\nEdsger'],
  [/extract-url/, 'See https://example.test/docs and https://localkit.dev/guide'],
  [/extract-emails/, 'Write to ada@example.test or grace@example.org'],
  [/extract-hashtags/, 'Shipping #offline and #privacy today'],
  [/extract-mentions/, 'Thanks @ada and @grace for the review'],
  [/extract-ips/, 'Server at 192.168.0.42 and 10.0.0.8'],
  [/extract-mac/, 'Adapters: 00:1A:2B:3C:4D:5E'],
  [/extract-uuids/, 'ID 550e8400-e29b-41d4-a716-446655440000'],
  [/extract-hex-colors/, 'Palette: #ec3d25, #297cfc and #ffffff'],
  [/extract-phone/, 'Call 415-555-0132 any time'],
  [/extract-dates/, 'Meet on 2026-01-05 and again on 12/20/2026'],
  [/extract-numbers|statistics|standard-deviation|percentile/, '12, 45, 7, 99, 23, 45, 61, 3'],
  [/semver/, 'v1.4.2-beta.1+build.7'],
  [/^sql-/, 'select name,score from people where score>5 order by score desc'],
  [/yaml/, 'owner:\n  name: Ada\nport: 8080\n'],
  [/xml/, '<root><name>Ada</name><score>9</score></root>'],
  [/html/, '<p>Hello <b>World</b></p>'],
  [/css/, 'body { color: #333; margin: 0; }'],
  [/json-escape/, '{"quote":"say \\"hi\\""}'],
  [/json-unescape/, '"He said \\"hello\\".\\nThen he left."'],
  [/timestamp|unix|iso-8601/, '2026-01-05T12:30:00Z'],
  [/mime-lookup/, 'image/png'],
  [/http-status/, '200'],
  [/user-agent/, 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'],
  [/curl-converter/, 'curl -X POST https://example.test/api -H "Content-Type: application/json" -d \'{"a":1}\''],
  [/git-branch/, 'fix/login-redirect'],
  [/morse/, 'HELLO WORLD'],
  [/braille/, 'hello'],
  [/nato/, 'LocalKit'],
  [/url|query-string|utm/, 'https://example.test/search?q=hello world&lang=en'],
  [/qr/, 'https://example.test'],
];
const AUTO_SAMPLE_SKIP = new Set(['decrypt-text', 'working-days', 'placeholder-image']);
const AUTO_SAMPLE_TEXT = 'LocalKit runs entirely in your browser.\n\nPaste text, pick a file, or drop one anywhere to analyze it.';
for (const item of catalog) {
  if (item.sample || !item.run || AUTO_SAMPLE_SKIP.has(item.id)) continue;
  const fields = item.fields || [];
  const textFields = fields.filter(field => field.type === 'textarea' || field.type === 'text');
  if (textFields.length !== 1 || fields.some(field => field.type === 'files')) continue;
  const primary = textFields[0];
  if (primary.value) continue;
  const matched = AUTO_SAMPLE_PATTERNS.find(([pattern]) => pattern.test(item.id));
  item.sample = { [primary.id]: matched ? matched[1] : AUTO_SAMPLE_TEXT };
}
// What this tab keeps until it is closed. A browser that blocks site data refuses every access.
const tabStore = {
  take(key) {
    try {
      const value = sessionStorage.getItem(key);
      sessionStorage.removeItem(key);
      return value;
    } catch { return null; }
  },
  put(key, value) { try { sessionStorage.setItem(key, value); return true; } catch { return false; } },
};
let secretsRemoved = false;
try { secretsRemoved = removeStoredSecrets(localStorage, id => definitions[id]?.fields); } catch { /* storage unavailable */ }
const app = document.querySelector('#app');
const DEFAULT_PREFS = { theme: 'dark', remember: true, copies: false, collapsed: false, drafts: true, uiScale: '100', motion: 'auto', defaultTools: {}, homeOrder: 'default', simpleMode: false, focusMode: false, wakeLock: false, letterKeys: true, pinnedTools: [], dropRules: [], keepResults: true };
// Everything that the pages show from browser storage.
const storedState = () => ({
  favorites: load('favorites', []), history: load('history', []), recent: rowsOf('recent'),
  prefs: { ...DEFAULT_PREFS, ...load('preferences', {}) }, presets: load('presets', {}), usage: load('usage', {}),
});
const state = {
  ...storedState(),
  mobileNav: false, pending: null,
  runHistory: [], pinned: null,
};

const toolHref = id => '#/tool/' + encodeURIComponent(id);
const groupHref = id => '#/category/' + encodeURIComponent(id);
const size = value => value < 1024 ? `${value} B` : value < 1048576 ? `${(value / 1024).toFixed(1)} KB` : `${(value / 1048576).toFixed(1)} MB`;
const hotkey = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
let notifier;
let dropState = null;
let lastCountedTool = null;
const sniffedExts = new WeakMap();
// Download addresses made outside a tool's result, such as a profile export.
const resultURLs = new Set();
// The tools on a tool page. Pane 0 is the tool in the address, each following pane receives the output of the one
// before it. A pane holds everything that belongs to its tool: element, form, result, run counter, download addresses.
let panes = [];
// The results on the Recipes page, one for each file of a batch. They work like panes without a form.
let recipePanes = [];
const paneOf = element => [...panes, ...recipePanes].find(pane => pane.root.contains(element)) || panes[0];
// Results of tools that make or decrypt secrets, and of tools that were given such a result, are never stored.
// `secret` in a result says so for this one result.
const holdsSecret = pane => Boolean(pane?.item.secret || pane?.secretInput || pane?.output?.secret);

function currentRoute() {
  const [, rawView = '', raw = ''] = location.hash.split('/');
  try {
    const view = rawView.split('?')[0];
    const decoded = decodeURIComponent(raw);
    const [written, query = ''] = decoded.split('?');
    const id = view === 'tool' ? currentId(written) : written;
    const viewQuery = rawView.includes('?') ? rawView.slice(rawView.indexOf('?') + 1) : '';
    return [view, id, new URLSearchParams(query).get('d'), new URLSearchParams(viewQuery || query)];
  }
  catch { return ['', '', null, new URLSearchParams()]; }
}
// The values of a form for its link, or null when they are too long for one.
function encodeState(values) {
  const json = JSON.stringify(values);
  const encoded = json.length > 8000 ? '' : base64url(utf8(json));
  return encoded && encoded.length <= 8000 ? encoded : null;
}
const decodeState = value => new TextDecoder().decode(Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(value.length / 4) * 4, '=')), char => char.charCodeAt(0)));
// What a form holds, by field id. A cleared number is ''. `files` is the map of chosen files.
function enteredValues(item, form, files) {
  return Object.fromEntries(item.fields.map(field => {
    if (field.type === 'files') return [field.id, files?.get(field.id) || []];
    const control = controlOf(form, field.id);
    if (!control) return [field.id, undefined];
    return [field.id, field.type === 'checkbox' ? control.checked : field.type === 'number' && control.value !== '' ? control.valueAsNumber : control.value];
  }));
}
// A tool with `upgrade` converts the values that version 1.1.0 stored in drafts, presets, recipes and links.
// Values stored since then carry this mark, because fields with the same name can mean the same old default or a choice.
const upToDate = '@form';
const freshValues = item => item?.upgrade ? { [upToDate]: 2 } : {};
const currentValues = (item, values) => item?.upgrade && values && !values[upToDate] ? { ...item.upgrade(values), ...freshValues(item) } : values;
// The file whose text a tool shows in its text box, or null.
const openedInTool = form => openedFile(form && controlOf(form, 'input'));
// Drafts, presets and links leave out secret fields, hidden ones, whose value belongs to the tool, and the text that a tool for passwords or keys passed on.
const notStored = (pane, field) => isSecretValue(field, controlOf(pane.form, field.id)?.value) || pane.secretText && [mainTextField(pane.item.fields), pane.secretField].includes(field);
const storableValues = pane => ({ ...enteredValues({ fields: pane.item.fields.filter(field => !['files', 'hidden'].includes(field.type) && !notStored(pane, field)) }, pane.form), ...freshValues(pane.item) });
// keepFile: an opened file and its text stay, and the text among the values waits until the file is removed.
function applyValues(item, form, values, { keepFile = false } = {}) {
  values = currentValues(item, values);
  const opened = keepFile && openedInTool(form);
  for (const [key, value] of Object.entries(values || {})) {
    const field = item.fields.find(itemField => itemField.id === key);
    const control = controlOf(form, key);
    if (!field || !control || value == null || ['files', 'password', 'hidden'].includes(field.type)) continue;
    if (field.type === 'checkbox') control.checked = Boolean(value);
    else if (opened && key === 'input') opened.earlier = String(value);
    else {
      const before = control.value;
      control.value = value;
      if (control.value !== before) control.dispatchEvent(new Event('lk-filled'));
    }
  }
}

function applyTheme() {
  const value = state.prefs.theme;
  document.documentElement.dataset.theme = value === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : value;
  document.querySelector('meta[name="theme-color"]').content = document.documentElement.dataset.theme === 'light' ? '#f2f3ee' : '#131615';
  document.documentElement.dataset.motion = state.prefs.motion || 'auto';
  const zoom = (Number(state.prefs.uiScale) || 100) / 100;
  document.documentElement.style.setProperty('--ui-zoom', zoom);
  if (document.body) document.body.style.zoom = zoom;
}
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { applyTheme(); showThemeButton(); });
applyTheme();

// Names of the Studios as their autosave keys spell them.
const STUDIO_NAMES = { image: 'Image Editor', pdf: 'PDF Studio', audio: 'Audio Studio', video: 'Video Studio', gif: 'GIF Editor', social: 'Social Studio', data: 'Data Studio', text: 'Text Studio', vector: 'Vector Studio', document: 'Document Studio' };
const inWords = parts => [parts.slice(0, -1).join(', '), parts.at(-1)].filter(Boolean).join(' and ');
// Names what a backup does not hold, such as '2 files and the project “photo, 60 × 40” in Image Editor'.
function missingText(files, { projects, pictures }) {
  const studioName = ({ slot, profile }) => (STUDIO_NAMES[slot.replace(/\d+$/, '')] || slot) + (profile === currentProfile() ? '' : ` (profile ${profile})`);
  const unnamed = projects.filter(({ title }) => !title), studios = list => [...new Set(list.map(studioName))].join(', ');
  const parts = [...new Set(projects.map(studioName))].map(studio => {
    const titles = projects.filter(project => project.title && studioName(project) === studio).map(({ title }) => `“${title}”`);
    return titles.length && `the project${titles.length > 1 ? 's' : ''} ${inWords(titles)} in ${studio}`;
  });
  return inWords([files, ...parts, unnamed.length && `the project in ${studios(unnamed)}`, pictures.length && `the picture in ${studios(pictures)}`].filter(Boolean));
}
async function exportProfile(passphrase) {
  toast('Preparing the backup…');
  try {
    const late = await finishAutosaves();
    const withFiles = document.querySelector('[data-backup-files]')?.checked ?? true;
    const { profile, left, unreadable } = await createBackup(withFiles);
    const content = passphrase ? await encryptText(JSON.stringify(profile), passphrase) : profile;
    const link = document.createElement('a');
    link.href = resultURL(new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }));
    link.download = passphrase ? 'localkit-profile.enc.json' : 'localkit-profile.json';
    link.click();
    const missing = missingText(left.files && `${left.files} stored file${left.files === 1 ? '' : 's'}`, left);
    const more = (late.length ? ` The last changes of ${missingText('', { projects: late, pictures: [] })} are not in the backup, because another tab still has them or browser storage is full.` : '')
      + (unreadable.length ? ` Not in the backup, because it is damaged in this browser: ${inWords(unreadable)}.` : '');
    toast((missing ? `Profile exported without ${missing}${withFiles ? `: a backup holds up to ${size(BACKUP_FILES_LIMIT)} of files` : ''}.` : 'Profile exported.') + more, missing || more ? Math.min(Math.max(12000, (missing + more).length * 60), 60000) : undefined);
  } catch (error) {
    console.error('Profile export failed', error);
    toast(loadProblem(error) || 'The profile could not be exported. Try again without the stored files.', 8000);
  }
}
// Some notices stay, so pages and the side menu end above them (--notice-room in src/styles/app.css).
const noticeRoom = new ResizeObserver(() => {
  const heights = [...document.querySelectorAll('.staying-notice')].map(node => getComputedStyle(node).height);
  document.documentElement.style.setProperty('--notice-room', heights.length ? `calc(${heights.join(' + ')} + ${16 + 8 * heights.length}px)` : '0px');
});
// Toasts and the notices that stay stack in one corner, so that none covers another. Toasts come first, so that the
// others keep their place.
function noticeArea() {
  let area = document.querySelector('#notices');
  if (!area) {
    area = document.createElement('div');
    area.id = 'notices';
    document.body.append(area);
    noticeRoom.observe(area);
  }
  return area;
}
// Long messages need more time to read.
function toast(message, duration = Math.min(Math.max(3800, String(message).length * 60), 15000)) {
  clearTimeout(notifier);
  let node = document.querySelector('#notice');
  if (!node) {
    node = document.createElement('div');
    node.id = 'notice';
    node.className = 'toast';
    node.setAttribute('role', 'status');
    noticeArea().prepend(node);
  }
  node.textContent = message;
  node.hidden = false;
  notifier = setTimeout(() => { node.hidden = true; }, duration);
}
// A notice that stays until it is dismissed. A newer one with the same id takes its place.
function showNotice(id, role, text, control) {
  document.getElementById(id)?.remove();
  const node = document.createElement('div');
  node.id = id;
  node.className = 'toast staying-notice';
  node.setAttribute('role', role);
  node.innerHTML = `<p>${esc(text)}</p><div class="widget-controls">${control}<button type="button" class="button secondary-button" data-dismiss>Dismiss</button></div>`;
  node.querySelector('[data-dismiss]').addEventListener('click', () => node.remove());
  noticeArea().append(node);
  return node;
}
// Also goes when everything is saved again.
onSaveProblem(message => {
  if (!message) { document.querySelector('#storage-notice')?.remove(); return; }
  showNotice('storage-notice', 'alert', `${message} Your last change or file copy was not saved.`, '<a class="button secondary-button" href="#/settings">Open Settings</a>');
});
// The server has another version than this page. Loading the page again takes away chosen files and text that is not
// stored, so that is left to the user. `isNeeded`: a part of the version of this page is gone from the server.
function offerReload(isNeeded) {
  if (!isNeeded && document.querySelector('#update-notice')) return;
  const node = showNotice('update-notice', 'status', isNeeded
    ? 'LocalKit was updated on the server, and this page needs a part that only its own version had. Copy text that you still need, then reload the page.'
    : 'LocalKit was updated. Reload the page to use the new version. Files that you chose have to be chosen again.', '<button type="button" class="button primary-button" data-reload>Reload</button>');
  node.querySelector('[data-reload]').addEventListener('click', () => location.reload());
}
// Changes preferences and stores them. If that fails, the user is told, and the change is taken back. With `keep` it
// stays in use until the page closes.
let prefsStored = true;
function changePrefs(values, keep = false) {
  const before = state.prefs;
  state.prefs = { ...before, ...values };
  if (save('preferences', state.prefs)) { prefsStored = true; return true; }
  if (keep) {
    prefsStored = false;
    toast(`Not saved. ${saveProblem()} The change lasts until you close this page.`, 8000);
  } else {
    state.prefs = before;
    toast('Not saved. ' + saveProblem());
  }
  return false;
}

function glyph(group, name, extra = '') {
  return `<span class="glyph ${groups[group]?.color || 'lime'} ${extra}">${icon(name || group, 19)}</span>`;
}
function brand() {
  return '<a class="brand" href="#/" aria-label="LocalKit home"><span class="brand-mark"><i></i><i></i></span><span class="brand-name">Local<span>Kit</span></span></a>';
}
function navLink(href, name, type, active) {
  return `<a class="nav-link ${active ? 'current' : ''}" href="${href}" title="${name}" ${active ? 'aria-current="page"' : ''}>${icon(type, 18)}<span>${name}</span></a>`;
}
const isGroup = id => Object.hasOwn(groups, id);
const PAGES = new Map(Object.entries({ '': 'Workspace', browse: 'All tools', favorites: 'Favorites', recent: 'Recent', recipes: 'Recipes', 'whats-new': "What's new", gallery: 'Your files', guide: 'Self-host guide', admin: 'Server', settings: 'Settings', privacy: 'Privacy' }));
function pageTitle(view, arg, item) {
  const { collection } = listing();
  return item?.name || (collection != null ? `Collection: ${collection}` : view === 'category' && isGroup(arg) ? groups[arg].name : PAGES.get(view) || 'Tool unavailable');
}
function shell(view, arg, activeTool) {
  const activeGroup = activeTool?.group || (view === 'category' ? arg : '');
  const title = pageTitle(view, arg, activeTool);
  return `<div class="shell ${state.prefs.collapsed ? 'collapsed' : ''}">
    <aside class="sidebar" id="sidebar" aria-label="Sidebar">
      <div class="identity">${brand()}<button class="icon-button rail-toggle" data-action="collapse" aria-label="Toggle sidebar" title="Toggle sidebar">${icon('sidebar', 17)}</button></div>
      <nav class="primary" aria-label="Workspace">
        ${navLink('#/', 'Workspace', 'home', !view)}
        ${navLink('#/browse', 'All tools', 'layout', view === 'browse')}
        ${navLink('#/favorites', 'Favorites', 'star', view === 'favorites')}
        ${navLink('#/recent', 'Recent', 'clock', view === 'recent')}
        ${navLink('#/recipes', 'Recipes', 'layers', view === 'recipes')}
      </nav>
      <div class="rail-label">Categories</div>
      <nav class="category-nav" aria-label="Categories">${groupSections.map(section => {
        const links = section.groups.filter(id => groups[id] && catalog.some(tool => tool.group === id)).map(id => `<a class="nav-link category-link ${id === activeGroup ? 'current' : ''}" href="${groupHref(id)}" title="${groups[id].name}" ${view === 'category' && id === arg ? 'aria-current="page"' : ''}>${glyph(id, id, 'mini')}<span>${groups[id].name}</span><small>${catalog.filter(tool => tool.group === id).length}</small></a>`).join('');
        return section.label && links ? `<div class="nav-group-divider" aria-hidden="true"><span>${section.label}</span></div>${links}` : links;
      }).join('')}</nav>
      <nav class="rail-foot" aria-label="Preferences">${navLink('#/whats-new', "What's new", 'zap', view === 'whats-new')}${navLink('#/gallery', 'Your Files', 'archive', view === 'gallery')}${navLink('#/guide', 'Self-host guide', 'help', view === 'guide')}${navLink('#/admin', 'Server', 'server', view === 'admin')}${navLink('#/settings', 'Settings', 'settings', view === 'settings')}${navLink('#/privacy', 'Privacy', 'security', view === 'privacy')}</nav>
    </aside>
    <button class="scrim" data-action="mobile" aria-label="Close navigation"></button>
    <div class="workspace">
      <header class="topbar">
        <button class="icon-button menu-toggle" data-action="mobile" aria-label="Toggle navigation" aria-expanded="false" aria-controls="sidebar">${icon('menu')}</button>
        <div class="breadcrumb">${activeTool ? `<a href="${groupHref(activeTool.group)}">${groups[activeTool.group].name}</a>${icon('chevron', 14)}` : ''}<span>${esc(title)}</span></div>
        <button class="global-search" data-action="search" aria-label="Search tools">${icon('search', 17)}<span>Search tools…</span><kbd>${hotkey} K</kbd></button>
        <div class="top-actions"><button data-action="random-tool" class="icon-button" aria-label="Open a random tool" title="Random tool (R)">${icon('shuffle', 18)}</button><button data-action="shortcuts" class="icon-button" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">${icon('keyboard', 18)}</button><button data-action="theme" class="icon-button theme-button" aria-label="Toggle light and dark mode" title="Toggle theme">${icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', 18)}</button></div>
      </header>
      <main id="main" tabindex="-1" aria-label="${esc(title)}"></main>
      <footer class="foot"><span>LocalKit</span><a href="#/privacy">${icon('lock', 14)} On-device processing</a></footer>
    </div>
  </div>
  <dialog id="search-dialog" class="search-dialog" aria-label="Search tools">
    <div class="search-entry">${icon('search')}<input id="search-input" type="search" autocomplete="off" placeholder="Find a tool…" aria-label="Find a tool" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="search-results"><button class="icon-button" data-action="close-search" aria-label="Close search">${icon('close', 17)}</button></div>
    <div id="search-results" class="search-results" role="listbox" aria-label="Results" tabindex="-1"></div>
    <div class="search-footer"><span><kbd>↑</kbd> <kbd>↓</kbd> Navigate</span><span><kbd>Enter</kbd> Open</span><span class="search-hint">Narrow it with <code>ext:pdf</code> or <code>group:media</code></span><span id="search-status" role="status"></span></div>
  </dialog>
  <dialog id="shortcuts-dialog" class="search-dialog" aria-label="Keyboard shortcuts">
    <div class="search-entry"><strong>Keyboard shortcuts</strong><button class="icon-button" data-action="close-shortcuts" aria-label="Close shortcuts">${icon('close', 17)}</button></div>
    <table class="shortcuts-table"><tbody>
      <tr><td><kbd>${hotkey} K</kbd></td><td>Search tools</td></tr>
      <tr><td><kbd>J</kbd> / <kbd>K</kbd></td><td>Move between tool cards on listing pages</td></tr>
      <tr><td><kbd>Enter</kbd></td><td>Open the highlighted card</td></tr>
      <tr><td><kbd>R</kbd></td><td>Open a random tool, except on a tool's own page</td></tr>
      <tr><td><kbd>?</kbd></td><td>This shortcuts list</td></tr>
      <tr><td><kbd>Esc</kbd></td><td>Close dialogs and menus</td></tr>
    </tbody><tbody data-own-shortcuts></tbody></table>
    <p class="muted">J, K, R and ? can be turned off in Settings.</p>
  </dialog>`;
}

function card(item, compact = false) {
  if (!item) return '';
  const saved = state.favorites.includes(item.id);
  return `<article class="tool-card ${compact ? 'compact-card' : ''}"><a href="${toolHref(item.id)}" class="card-link">
    ${glyph(item.group, customIcons[item.id])}<div><h3>${esc(item.name)}</h3>${compact ? '' : `<p>${esc(item.description)}</p>`}</div></a>
    <button type="button" data-star="${esc(item.id)}" class="icon-button favorite ${saved ? 'is-favorite' : ''}" aria-pressed="${saved}" aria-label="${saved ? 'Remove' : 'Add'} favorite ${esc(item.name)}" title="${saved ? 'Remove favorite' : 'Add favorite'}">${icon('star', 17)}</button>
  </article>`;
}
function cards(items, compact = false) { return `<div class="tool-grid ${compact ? 'compact-grid' : ''}">${items.map(item => card(item, compact)).join('')}</div>`; }
function browseSection(label, items) {
  return `<section class="browse-section"><div class="browse-subhead"><h2>${esc(label)}</h2><span>${countTools(items.length)}</span></div>${cards(items)}</section>`;
}
// Grouped rendering for category pages (by subcategory) and All tools (by category).
// Studios and collections stay on the flat grid. `ranked` items come best first, and so do their sections.
function browseItemsHtml(items, group, flat = false, ranked = false) {
  if (!items.length) return '<p class="result-note">No matching tools.</p>';
  if (flat || group === 'studios') return cards(items);
  const inOrder = sections => ranked ? sections.sort(([, a], [, b]) => items.indexOf(a[0]) - items.indexOf(b[0])) : sections;
  if (group) {
    const rules = subcategoryRules[group];
    if (!rules) return cards(items);
    const buckets = new Map(rules.map(rule => [rule.label, []]));
    for (const item of items) { const label = subcategoryOf(item); if (!buckets.has(label)) buckets.set(label, []); buckets.get(label).push(item); }
    return inOrder([...buckets.entries()].filter(([, list]) => list.length)).map(([label, list]) => browseSection(label, list)).join('');
  }
  return inOrder(Object.keys(groups).map(id => [id, items.filter(item => item.group === id)]).filter(([, list]) => list.length)).map(([id, list]) => browseSection(groups[id].name, list)).join('') || cards(items);
}

function home() {
  const favorites = state.favorites.map(id => byID.get(id)).filter(Boolean);
  const mostUsed = Object.entries(state.usage || {}).sort((a, b) => b[1] - a[1]).map(([id]) => byID.get(id)).filter(Boolean).slice(0, 6);
  const mostUsedHtml = mostUsed.length >= 3 ? `<section class="section"><div class="section-head"><div><h2>${icon('clock', 20)} Most used</h2><p>Your most opened tools in this profile.</p></div></div>${cards(mostUsed, true)}</section>` : '';
  const onboard = state.prefs.onboard || {};
  const onboardItems = [['drop', 'Drop a file anywhere'], ['star', 'Star a tool'], ['preset', 'Save a preset'], ['pipeline', 'Run a pipeline']];
  const onboardHtml = state.prefs.onboardDismissed || onboardItems.every(([key]) => onboard[key]) ? '' : `<section class="section"><div class="section-head"><div><h2>${icon('sparkles', 20)} Getting started</h2><p>Four quick things to try.</p></div><button type="button" class="text-button" data-action="onboard-dismiss">Dismiss</button></div><ul class="onboard-list">${onboardItems.map(([key, label]) => `<li class="${onboard[key] ? 'done' : ''}">${icon('check', 15)} ${label}</li>`).join('')}</ul></section>`;
  const collections = state.prefs.collections || {};
  const collectionsHtml = `<section class="section"><div class="section-head"><div><h2>${icon('layers', 20)} Collections</h2><p>Save your favorites as a named set for quick filtering.</p></div></div><div class="widget-controls"><input data-collection-name placeholder="Collection name" aria-label="Collection name"><button type="button" class="button secondary-button" data-action="create-collection" ${favorites.length ? '' : 'disabled'}>Save favorites as collection</button></div>${Object.entries(collections).map(([name, ids]) => `<div class="collection-row"><div class="section-head"><h3>${esc(name)}</h3><span><a class="subtle-link" href="#/browse?collection=${encodeURIComponent(name)}">View all</a> <button type="button" class="text-button" data-action="delete-collection" data-collection-name="${esc(name)}">Delete</button></span></div>${cards(ids.map(id => byID.get(id)).filter(Boolean).slice(0, 8), true)}</div>`).join('')}</section>`;
  const tray = state.recent.filter(row => row.saved);
  const trayHtml = tray.length ? `<section class="section"><div class="section-head"><div><h2>${icon('file', 20)} File tray</h2><p>Saved copies kept in this browser. Tick files and open them in a tool.</p></div></div><div class="tray-list">${tray.map(row => `<label class="tray-row"><input type="checkbox" data-tray-check value="${esc(row.id)}"><span><strong>${esc(row.name)}</strong><small>${size(row.size)}</small></span></label>`).join('')}</div><button type="button" class="button primary-button" data-action="tray-open">Open ticked files</button></section>` : '';
  const pipelineCards = allPipelines().map(p => `<button type="button" class="tool-card compact-card pipeline-card" data-action="pipeline" data-recipe="${esc(p.id)}"><span class="card-link"><span class="glyph ${esc(p.glyph || 'lime')}">${icon(p.icon || 'layers', 19)}</span><span><h3>${esc(p.title)}</h3><p>${esc(p.text)}</p></span></span></button>`).join('');
  const toolChoices = predicate => catalog.filter(predicate).map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  const recipeBuilder = `<div class="recipe-builder"><label class="recipe-field">Name<input data-recipe-name placeholder="Recipe name"></label><label class="recipe-field recipe-field-main">First tool<select data-recipe-step1>${toolChoices(t => t.fields?.some(f => f.type === 'files'))}</select></label><span class="recipe-arrow" aria-hidden="true">→</span><label class="recipe-field recipe-field-main">Then<select data-recipe-step2>${toolChoices(t => t.fields?.some(f => f.type === 'textarea' || f.type === 'files'))}</select></label><label class="recipe-field recipe-field-kind">Pass on<select data-recipe-kind aria-label="What to pass on"><option value="text">text result</option><option value="files">result files</option></select></label><button type="button" class="button secondary-button" data-action="save-recipe">Save recipe</button></div>${(state.prefs.recipes || []).map(r => `<p class="muted">${esc(r.title)} <button type="button" class="text-button" data-action="delete-recipe" data-recipe-id="${esc(r.id)}">delete</button></p>`).join('')}`;
  const services = state.prefs.services || [];
  const servicesHtml = services.length ? `<section class="section"><div class="section-head"><div><h2>${icon('network', 20)} Services</h2><p>Your homelab shortcuts. Dots show reachability from this browser.</p></div><a class="subtle-link" href="#/settings">Manage</a></div><div class="category-grid">${services.map(service => `<a class="category-card" href="${esc(service.url)}" target="_blank" rel="noreferrer">${glyph('homelab')}<div><h3>${esc(service.name)}</h3><p>${esc(service.url.replace(/^https?:\/\//, ''))}</p></div><span class="service-dot" data-service-url="${esc(service.url)}" title="Checking…"></span></a>`).join('')}</div></section>` : '';
  const pinnedTools = (state.prefs.pinnedTools || []).map(id => byID.get(id)).filter(Boolean);
  const pinnedHtml = pinnedTools.length ? `<section class="section"><div class="section-head"><div><h2>${icon('pin', 20)} Pinned</h2><p>Tools you pinned to the home page.</p></div></div>${cards(pinnedTools, true)}</section>` : '';
  const simple = Boolean(state.prefs.simpleMode);
  const categoriesHtml = `<section class="section"><div class="section-head"><div><h2>${icon('grid', 22)} Browse by category</h2></div></div>
  <div class="category-grid">${Object.entries(groups).filter(([id]) => catalog.some(tool => tool.group === id)).map(([id, group]) => `<a class="category-card" href="${groupHref(id)}">${glyph(id)}<div><h3>${group.name}</h3><p>${group.summary}</p></div>${icon('chevron', 17)}</a>`).join('')}</div></section>`;
  const pipelinesHtml = simple ? '' : `<section class="section"><div class="section-head"><div><h2>${icon('layers', 20)} Pipelines</h2><p>Chain tools together. Run the first step, and the others follow with its result.</p></div></div>
  <div class="pipeline-grid">
    ${pipelineCards}
  </div>
  ${recipeBuilder}
  </section>`;
  const favoritesHtml = favorites.length ? `<section class="section"><div class="section-head"><h2>${icon('star', 20)} Favorites</h2></div>${cards(favorites.slice(0, 6))}</section>` : '';
  const recentHtml = state.recent.length ? `<section class="section"><div class="section-head"><h2>${icon('clock', 20)} Recent files</h2><a class="subtle-link" href="#/recent">View recent ${icon('chevron', 16)}</a></div>${recentFiles(state.recent.slice(0, 4))}</section>` : '';
  const blocks = { most: mostUsedHtml, pipe: pipelinesHtml, fav: favoritesHtml, coll: simple ? '' : collectionsHtml, tray: simple ? '' : trayHtml, serv: simple ? '' : servicesHtml, recent: recentHtml };
  const orderName = state.prefs.homeOrder || 'default';
  const orderedHtml = (orderName === 'recent-first' ? [blocks.recent, blocks.most, blocks.fav, blocks.pipe, blocks.coll, blocks.tray, blocks.serv] : orderName === 'favorites-first' ? [blocks.fav, blocks.most, blocks.recent, blocks.pipe, blocks.coll, blocks.tray, blocks.serv] : [blocks.most, blocks.pipe, blocks.fav, blocks.coll, blocks.tray, blocks.serv, blocks.recent]).join('');
  const categoriesFirst = orderName === 'categories-first';
  return `<section class="hero">
    <div class="hero-copy">
      <div class="hero-kicker">${icon('network', 16)} <span>SELF-HOSTED TOOLBOX</span></div>
      <h1>Keep your data <em>yours<span>.</span></em></h1>
      <p>Edit PDFs and images, format data, and tackle everyday tasks. Everything runs in the browser on your local network.</p>
      <div class="hero-actions"><a class="button primary-button" href="#/browse">${icon('layout', 18)} Browse all tools</a><button class="button secondary-button" data-action="search">${icon('search', 17)} Find a tool</button></div>
      <p class="muted" data-server-status></p>
    </div>
    <div class="drop-panel" id="universal-drop">
      <div class="drop-caption">${icon('upload', 15)} OPEN A FILE</div>
      <div class="drop-content">
        <div class="drop-art" aria-hidden="true"><span>${icon('images', 26)}</span><span>${icon('pdf', 31)}</span><span>${icon('braces', 26)}</span></div>
        <h2>Drop a file here</h2>
        <p>LocalKit opens a matching tool and lists other tools that accept this file.</p>
        <label class="button primary-button upload-button">${icon('plus', 17)} Choose file<input id="universal-file" type="file" multiple></label>
        <button type="button" class="button secondary-button" data-action="camera-intake">${icon('images', 16)} Use camera</button>
      </div>
      <div class="drop-types"><span>PDF</span><span>Images</span><span>Data</span><span>Spreadsheets</span><span>Archives</span><span>Media</span></div>
    </div>
  </section>
  ${pinnedHtml}
  ${simple ? '' : onboardHtml}
  ${categoriesFirst ? categoriesHtml : ''}
  <section class="section"><div class="section-head"><div><h2>${icon('zap', 23)} Quick actions</h2><p>Jump straight into a tool.</p></div><a class="subtle-link" href="#/browse">All ${catalog.length} tools ${icon('chevron', 16)}</a></div>
  ${cards(quick.map(id => byID.get(id)).filter(Boolean), true)}</section>
  ${categoriesFirst ? '' : categoriesHtml}
  ${orderedHtml}`;
}

function heading(title, subtitle, group) {
  return `<div class="page-title">${group ? glyph(group) : ''}<div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div></div>`;
}
// What a listing page is about: a collection, a category or every tool.
function listing() {
  const [view, arg, , params] = currentRoute();
  const name = view === 'browse' ? params.get('collection') : null;
  const ids = name && Object.hasOwn(state.prefs.collections || {}, name) ? state.prefs.collections[name] : null;
  const group = view === 'category' && isGroup(arg) ? arg : '';
  return { group, collection: ids ? name : null, items: ids ? ids.map(id => byID.get(id)).filter(Boolean) : group ? catalog.filter(tool => tool.group === group) : catalog };
}
const countTools = count => `${count} tool${count === 1 ? '' : 's'}`;
function browse() {
  const { group, collection, items } = listing();
  const title = pageTitle(...currentRoute().slice(0, 2));
  const subtitle = collection != null ? `${items.length} saved tool${items.length === 1 ? '' : 's'}.` : group ? groups[group].summary : 'Find a tool to run directly in this browser.';
  return `${heading(title, subtitle, group)}
    <div class="filter-bar"><label class="filter-input">${icon('search', 17)}<input id="catalog-filter" type="search" placeholder="Filter ${esc(collection != null ? collection.toLowerCase() : group ? groups[group].name.toLowerCase() : 'tools')}…" aria-label="Filter tools"></label><span id="filter-count" role="status">${countTools(items.length)}</span></div>
    <div id="catalog-items">${browseItemsHtml(items, group, collection != null)}</div>`;
}
function filterListing(query) {
  const { group, collection, items } = listing();
  const found = searchTools(query)?.filter(item => items.includes(item)), shown = found || items;
  document.querySelector('#catalog-items').innerHTML = browseItemsHtml(shown, group, collection != null, Boolean(found));
  document.querySelector('#filter-count').textContent = countTools(shown.length);
}
function empty(symbol, title, description) {
  return `<div class="empty">${icon(symbol, 30)}<h2>${title}</h2><p>${description}</p><a class="button secondary-button" href="#/browse">Browse tools</a></div>`;
}
function recentFiles(entries) {
  return `<div class="recent-list">${entries.map(file => `<div class="recent-row">${glyph(byID.get(file.tool)?.group || 'files')}<div><strong>${esc(file.name)}</strong><small>${size(file.size)} · ${esc(new Date(file.time).toLocaleDateString())}</small></div><button class="button secondary-button" data-reopen="${esc(file.id)}">${file.saved ? 'Reopen' : 'Open tool'}</button></div>`).join('')}</div>`;
}
const CUSTOM_EXAMPLE = JSON.stringify([{ id: 'hello-tool', name: 'Hello Tool', group: 'utilities', description: 'Echo the input in capitals.', fields: [{ id: 'input', label: 'Text', type: 'textarea', value: 'hello' }], run: "async ({ input }) => ({ text: String(input).toUpperCase() })" }], null, 1);
function customListHtml() {
  const stored = load('custom-tools', []);
  if (!stored.length) return '<p class="muted">No custom tools yet.</p>';
  return stored.map(entry => `<p class="muted">${esc(entry.name || entry.id)} <code>${esc(entry.id)}</code> ${customProblems.has(entry.id) ? `<span data-custom-problem>Not in use: ${esc(customProblems.get(entry.id))}.</span> ` : ''}<button type="button" class="text-button" data-action="delete-custom" data-custom-id="${esc(entry.id)}" aria-label="Delete ${esc(entry.name || entry.id)}">delete</button></p>`).join('');
}
// Settings that need the browser's help: why this browser refuses, or '' if it does not.
const blocked = {
  notify: () => !('Notification' in window) ? whyUnavailable('This browser cannot show notifications.') : Notification.permission === 'granted' ? '' : whyUnavailable(Notification.permission === 'denied' ? 'This browser blocks notifications from LocalKit. Allow them in its settings for this address, then turn this on again.' : 'Notifications were not allowed.'),
  wakeLock: () => navigator.wakeLock ? '' : whyUnavailable('This browser cannot keep the screen on.'),
};
const isOn = key => Boolean(state.prefs[key] && !blocked[key]());
const blockedNote = key => `<p data-blocked="${key}" role="status">${state.prefs[key] ? esc(blocked[key]()) : ''}</p>`;
function watchRulesHtml() {
  const options = selected => `<option value="drop" ${selected === 'drop' ? 'selected' : ''}>Matching tool (drop routing)</option>${allPipelines().map(p => `<option value="recipe:${esc(p.id)}" ${selected === 'recipe:' + p.id ? 'selected' : ''}>Recipe: ${esc(p.title)}</option>`).join('')}${catalog.filter(t => t.fields?.some(f => f.type === 'files')).map(t => `<option value="tool:${esc(t.id)}" ${selected === 'tool:' + t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}`;
  return (state.prefs.watchRules || []).map((rule, index) => `<div class="widget-controls watch-rule-row"><label class="settings-field">Extension<input data-rule-ext="${index}" value="${esc(rule.ext || '')}" placeholder="log"></label><label class="settings-field watch-rule-action">Then<select data-rule-action="${index}">${options(rule.action || 'drop')}</select></label><button type="button" class="text-button" data-action="delete-watch-rule" data-rule-index="${index}">Remove</button></div>`).join('');
}
function settings() {
  const { theme, remember, copies, collapsed, drafts, keepResults } = state.prefs;
  const services = state.prefs.services || [];
  return `${heading('Settings', 'Preferences and history belong to this browser profile.')}<div class="settings-list">
  <section><div><h2>Theme</h2><p>Choose the workspace appearance.</p></div><label><span class="sr-only">Theme</span><select data-preference="theme">${['dark', 'light', 'contrast', 'system'].map(option => `<option ${option === theme ? 'selected' : ''}>${option}</option>`).join('')}</select></label></section>
  <section class="watch-section"><div><h2>Server &amp; HTTPS</h2><p>Which interfaces and ports the LocalKit server listens on. <span data-bind-current>…</span> <span data-tls-status>…</span> “This machine only” keeps the server on 127.0.0.1 and disconnects other devices; “Local network” opens it on 0.0.0.0. Upload a PEM certificate and key to enable HTTPS. Favorites, files and drafts belong to the address you open, so export a profile backup before you change a port.</p><p data-server-saving></p><div data-setup-code-section hidden><p>No server password is set, so a change from another device needs the setup code. The server shows it in its log when it starts. In Docker, run <code>docker compose logs</code> or <code>docker logs</code> with the container name.</p><div class="settings-controls"><label class="settings-field">Setup code<input data-setup-code autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXXX-XXXXX"></label></div></div><div class="settings-controls"><label class="settings-field">Listen on<select data-bind-select><option value="127.0.0.1">This machine only (127.0.0.1)</option><option value="0.0.0.0">Local network (0.0.0.0)</option></select></label><label class="settings-field">HTTP port<input type="number" min="1" max="65535" value="8318" data-http-port aria-label="HTTP port"></label><label class="settings-field">HTTPS port<input type="number" min="1" max="65535" value="443" data-https-port aria-label="HTTPS port"></label><label class="switch"><input type="checkbox" data-https-enabled aria-label="Enable HTTPS"><span></span> HTTPS</label><label class="button secondary-button upload-button"><span>Certificate<span data-chosen></span></span><input type="file" accept=".pem,.crt,.cer,.cert" data-tls-cert-file></label><label class="button secondary-button upload-button"><span>Key<span data-chosen></span></span><input type="file" accept=".pem,.key" data-tls-key-file></label><button type="button" class="button secondary-button" data-action="save-server">Apply server settings</button></div><div class="settings-controls"><label class="settings-field">Server password<input type="password" data-server-password aria-label="New server password" autocomplete="new-password"></label><button type="button" class="button secondary-button" data-action="server-set-password">Set password</button><button type="button" class="button secondary-button" data-action="server-clear-password">Remove password</button><span data-password-status>…</span></div><p class="server-notice" data-server-notice role="status"></p><p class="muted">Optional password asks every visitor for credentials (any username). Prefer HTTPS or a trusted network with it, because Basic auth sends the password with each request. Set <code>LOCALKIT_PASSWORD</code> in the environment or <code>.env</code> instead to manage it outside Settings.</p></div></section>
  <section class="watch-section"><div><h2>Profile</h2><p>Separate favorites, presets, settings and history per profile. Stored only in this browser.</p><div class="settings-controls"><label class="settings-field">Active<select data-profile-select aria-label="Active profile">${listProfiles().map(name => `<option ${name === currentProfile() ? 'selected' : ''} value="${esc(name)}">${esc(name)}</option>`).join('')}</select></label> <input data-profile-name placeholder="New profile name" aria-label="New profile name"><button type="button" class="button secondary-button" data-action="create-profile">Create and switch</button></div></div></section>
  <section><div><h2>Interface size</h2><p>Scale text and controls.</p></div><label><span class="sr-only">Interface size</span><select data-preference="uiScale">${['90', '100', '110', '125'].map(value => `<option value="${value}" ${String(state.prefs.uiScale || '100') === value ? 'selected' : ''}>${value}%</option>`).join('')}</select></label></section>
  <section><div><h2>Motion</h2><p>Follow the system, or always show or reduce animation.</p></div><label><span class="sr-only">Motion</span><select data-preference="motion">${[['auto', 'Follow system'], ['full', 'Full motion'], ['reduce', 'Reduced']].map(([value, label]) => `<option value="${value}" ${state.prefs.motion === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label></section>
  <section><div><h2>Job notifications</h2><p>Notify when a tool finishes while this tab is in the background.</p>${blockedNote('notify')}</div><label class="switch"><input aria-label="Job notifications" data-preference="notify" type="checkbox" ${isOn('notify') ? 'checked' : ''}><span></span></label></section>
  <section class="watch-section"><div><h2>Watch folder</h2><p>Open or auto-run tools on new files in a folder (Chromium). Status: <span data-watch-status>${watchStatus()}</span>. Rules match by extension. Files that arrive together are opened one after another, and they wait while you type or a tool runs. A tab with LocalKit has to stay open.</p><div data-watch-rules>${watchRulesHtml()}</div><div class="widget-controls"><button type="button" class="button secondary-button" data-action="watch-pick">Pick folder</button><button type="button" class="button secondary-button" data-action="watch-stop">Stop watching</button><button type="button" class="button secondary-button" data-action="add-watch-rule">Add rule</button></div></div></section>
  <section><div><h2>Recent files</h2><p>Remember file names, types and sizes.</p></div><label class="switch"><input aria-label="Remember recent files" data-preference="remember" type="checkbox" ${remember ? 'checked' : ''}><span></span></label></section>
  <section><div><h2>Keep file copies</h2><p>Save file copies in this browser for reopening.</p></div><label class="switch"><input aria-label="Keep file copies" data-preference="copies" type="checkbox" ${copies ? 'checked' : ''} ${remember ? '' : 'disabled'}><span></span></label></section>
  <section><div><h2>Keep tool results</h2><p>Save the results of runs you start, and files you download, in Your Files. Results that hold passwords, keys or decrypted text are never kept. Turning this off keeps what is already there.</p></div><label class="switch"><input aria-label="Keep tool results" data-preference="keepResults" type="checkbox" ${keepResults === false ? '' : 'checked'}><span></span></label></section>
  <section><div><h2>Compact sidebar</h2><p>Show category icons on desktop.</p></div><label class="switch"><input aria-label="Compact sidebar" data-preference="collapsed" type="checkbox" ${collapsed ? 'checked' : ''}><span></span></label></section>
  <section><div><h2>Autosave drafts</h2><p>Restore tool inputs after a refresh. Fields for passwords, keys and recovery phrases are never saved. When you turn this off, LocalKit asks whether to delete the inputs stored so far.</p></div><label class="switch"><input aria-label="Autosave drafts" data-preference="drafts" type="checkbox" ${drafts === false ? '' : 'checked'}><span></span></label></section>
  <section class="watch-section"><div><h2>Services wall</h2><p>Shortcuts shown on the home page, with reachability dots. <span data-services>${services.map((service, index) => `${esc(service.name)} <button type="button" class="text-button" data-action="delete-service" data-service-index="${index}" aria-label="Remove ${esc(service.name)}">remove</button>`).join(' · ') || 'None yet.'}</span></p><div class="settings-controls"><input data-service-name placeholder="Name" aria-label="Service name"><input data-service-url placeholder="https://…" aria-label="Service URL"><button type="button" class="button secondary-button" data-action="add-service">Add</button></div></div></section>
  <section class="watch-section"><div><h2>Custom tools</h2><p>Definitions you provide live in this profile and join the catalog. They run JavaScript you supply, locally in this tab, so only import definitions you trust. Enabling this requires the server to run with LOCALKIT_ALLOW_CUSTOM_TOOLS=1, which relaxes the script policy for this origin. Each entry needs an id and a run function taking the field values object and a context with progress. A number field that has a value must be filled in, unless it has “optional”: true.</p><div class="widget-controls"><button type="button" class="button secondary-button" data-action="import-custom">Import definitions</button><button type="button" class="button secondary-button" data-action="export-custom">Export definitions</button></div><textarea class="settings-textarea" data-custom-json rows="7" aria-label="Custom tool definitions">${esc(CUSTOM_EXAMPLE)}</textarea><div data-custom-list>${customListHtml()}</div></div></section>
  <section class="watch-section"><div><h2>Profile backup</h2><p>Export everything in all profiles as JSON, optionally encrypted with a passphrase: favorites, presets, settings, history, notes and the vault. With stored files it also holds Your Files, saved copies and Studio projects, up to ${size(BACKUP_FILES_LIMIT)}. Encrypted imports need the same passphrase in the field below.</p><label class="check-field"><input type="checkbox" data-backup-files checked> <span>Include stored files</span></label><div class="settings-controls"><input type="password" data-backup-pass placeholder="Backup passphrase" aria-label="Backup passphrase"><button type="button" class="button secondary-button" data-action="export-profile">Export profile</button><button type="button" class="button secondary-button" data-action="export-profile-enc">Export encrypted</button><label class="button secondary-button upload-button"><span>Import<span data-chosen></span></span><input id="profile-import" type="file" accept=".json,application/json"></label></div></div></section>
  <section><div><h2>Home layout</h2><p>Order of sections on the home page.</p></div><label><span class="sr-only">Home section order</span><select data-preference="homeOrder">${[['default', 'Default order'], ['categories-first', 'Categories first'], ['recent-first', 'Recent first'], ['favorites-first', 'Favorites first']].map(([value, label]) => `<option value="${value}" ${(state.prefs.homeOrder || 'default') === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label></section>
  <section><div><h2>Simple mode</h2><p>Hide onboarding, pipelines, collections, the file tray, and services on the home page.</p></div><label class="switch"><input aria-label="Simple mode" data-preference="simpleMode" type="checkbox" ${state.prefs.simpleMode ? 'checked' : ''}><span></span></label></section>
  <section><div><h2>Focus mode</h2><p>Fade the sidebar and footer so the current tool gets the stage.</p></div><label class="switch"><input aria-label="Focus mode" data-preference="focusMode" type="checkbox" ${state.prefs.focusMode ? 'checked' : ''}><span></span></label></section>
  <section><div><h2>Single-letter shortcuts</h2><p>R opens a random tool, J and K move between tool cards, and ? lists all shortcuts. Turn them off if you use voice input or often press keys by accident.</p></div><label class="switch"><input aria-label="Single-letter shortcuts" data-preference="letterKeys" type="checkbox" ${state.prefs.letterKeys ? 'checked' : ''}><span></span></label></section>
  <section><div><h2>Keep screen awake</h2><p>Keep the screen on while LocalKit is open and visible. The browser can still turn it off to save power.</p>${blockedNote('wakeLock')}</div><label class="switch"><input aria-label="Keep screen awake" data-preference="wakeLock" type="checkbox" ${isOn('wakeLock') ? 'checked' : ''}><span></span></label></section>
  <section class="watch-section"><div><h2>Drop rules</h2><p>Force a tool for a file type when dropped, one rule per line as extension=tool-id. Rules beat the automatic routing. Several files dropped together follow a rule if it fits all of them and its tool takes several files. Find tool ids in the catalog or search.</p><div class="settings-controls"><textarea class="settings-textarea" data-drop-rules rows="3" aria-label="Drop rules">${esc(dropRulesText())}</textarea><button type="button" class="button secondary-button" data-action="save-drop-rules">Save rules</button></div></div></section>
  <section class="watch-section"><div><h2>Browser storage</h2><p>Everything stored in this profile, by size, with the files that belong to it. Deleting a key removes that data and its files.</p><div class="settings-controls"><button class="button secondary-button" data-action="storage-info">Show storage inventory</button></div><div id="storage-info" role="status"></div></div></section>
  <section><div><h2>History</h2><p>Clear recent tools, most used tools and recent files, with their saved copies. Your Files and Studio projects stay.</p></div><button class="button secondary-button" data-action="clear-history">Clear history</button></section>
  <section class="watch-section"><div><h2>Local data</h2><p>Delete everything stored in ${listProfiles().length > 1 ? `the profile “${esc(currentProfile())}”` : 'this browser'}: favorites, presets, settings, history, notes, the vault, Your Files, saved copies and Studio projects.</p><div class="settings-controls"><button class="button danger-button" data-action="erase">Erase local data</button>${listProfiles().length > 1 ? '<button class="button danger-button" data-action="erase-all">Erase all profiles</button>' : ''}</div></section></div>`;
}
function whatsNew() {
  return `${heading("What's new", 'Recent additions to this LocalKit build.')}
  <div class="settings-list info-list">
    <section><div><h2>Drop a file, smarter routing</h2><p>Routing derives from every tool's accepted types, sniffs file contents, remembers your per-type defaults and most-used tools, and lists alternatives on the tool page.</p></div>${icon('upload')}</section>
    <section><div><h2>Pipelines that chain themselves</h2><p>Recipes can auto-run their second step, custom recipes can be built on the home page, and the drop banner offers matching pipelines.</p></div>${icon('layers')}</section>
    <section><div><h2>Automation</h2><p>Watch a folder and auto-run tools or recipes on new files. Long jobs can notify you when they finish, in any tab.</p></div>${icon('clock')}</section>
    <section><div><h2>Profiles and sync</h2><p>Multiple local profiles, open tabs that stay in sync, file copies in OPFS storage, and encrypted profile backups.</p></div>${icon('settings')}</section>
    <section><div><h2>Find tools faster</h2><p>Search by file type or plain words, save collections, see your most-used tools, and open any page by QR code.</p></div>${icon('search')}</section>
    <section><div><h2>New tools and widgets</h2><p>Barcode scanner, secure notes vault, font specimen, regex explainer, noise mixer, clipboard manager, snippets, habit and budget trackers, plus email and 7z viewers.</p></div>${icon('sparkles')}</section>
  </div>`;
}
function privacy() {
  return `${heading('Privacy', 'Your browser does the work.')}
  <div class="settings-list info-list">
    <section><div><h2>File processing</h2><p>The host serves LocalKit’s code and assets. Tools read your files in the tab and generate downloads on your device.</p></div>${icon('file')}</section>
    <section><div><h2>Local network</h2><p>Use LocalKit while connected to your homelab network, even when the internet is unavailable. On a secure origin, the browser can also cache the app and previously loaded engines for use away from the host.</p></div>${icon('network')}</section>
    <section><div><h2>Browser storage</h2><p>Preferences, favorites and history are stored in this browser. So are the inputs of tools you used, the work you have open in a Studio and the results of runs you started, which you find in Your Files. Copies of the files you open are only kept if you turn that on. What you enter in fields for passwords, keys, recovery phrases, request headers and cURL commands is not stored, and neither are the results of tools that make them. In Settings you can switch off tool results, tool inputs, recent files and file copies, clear the history, and erase everything.</p></div><a class="button secondary-button" href="#/settings">Settings</a></section>
  </div>`;
}

const numberLimits = ({ min, max, step, type, value, inputmode }) => `${inputmode ? `inputmode="${esc(inputmode)}"` : ''} ${min != null ? `min="${esc(min)}"` : ''} ${max != null ? `max="${esc(max)}"` : ''} ${type === 'number' ? `step="${step ?? (Number.isInteger(value) ? 1 : 'any')}"` : ''}`;
function fieldMarkup(field) {
  const { id, label, type, value, options, accept, multiple, placeholder } = field;
  const name = esc(controlName(id)), secret = isSecret(field) ? 'data-secret autocomplete="off" spellcheck="false"' : '';
  if (type === 'hidden') return `<input name="${name}" type="hidden" value="${esc(value)}">`;
  if (type === 'files') return `<div class="form-field file-field"><label class="file-select">${icon('upload', 20)}<span>${esc(label)}</span><input name="${name}" type="file" ${accept ? `accept="${esc(accept)}"` : ''} ${multiple ? 'multiple' : ''} ${field.directory ? 'webkitdirectory multiple' : ''}></label><div class="selected-files" data-selected="${esc(id)}"></div></div>`;
  if (type === 'checkbox') return `<label class="check-field"><input name="${name}" type="checkbox" ${value ? 'checked' : ''}> <span>${esc(label)}</span></label>`;
  const attrs = numberLimits(field);
  return `<label class="form-field"><span>${esc(label)}</span>${type === 'textarea' ? `<textarea name="${name}" placeholder="${esc(placeholder)}" ${secret || 'spellcheck="false"'}>${esc(value)}</textarea>` : type === 'select' ? `<select name="${name}">${options.map(option => { const [key, display] = Array.isArray(option) ? option : [option, option]; return `<option value="${esc(key)}" ${String(key) === String(value) ? 'selected' : ''}>${esc(display)}</option>`; }).join('')}</select>` : `<input name="${name}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${attrs} ${secret}>${type === 'password' ? '<button type="button" class="text-button password-toggle" data-password-toggle aria-label="Show password">Show</button>' : ''}</label>`}${type === 'number' || !['textarea', 'select'].includes(type) ? '' : '</label>'}`;
}
const PIPELINES = [
  { id: 'pdf-text', title: 'PDF text to keywords', text: 'Extract PDF text, then send it to the keyword extractor.', glyph: 'rose', icon: 'pdf', steps: ['pdf-to-text', 'keyword-extractor'], kind: 'text' },
  { id: 'ocr-text', title: 'Scan to summary', text: 'OCR an image, then send the text to the summarizer.', glyph: 'violet', icon: 'scan', steps: ['ocr-studio', 'text-summarizer'], kind: 'text' },
  { id: 'zip-secret', title: 'Archive secret scan', text: 'Look for keys, tokens and passwords in the files of a ZIP.', glyph: 'lime', icon: 'archive', steps: [{ id: 'secret-scanner', values: { mode: 'ZIP archive' }, kind: 'files' }] },
  { id: 'csv-sql', title: 'CSV to SQL query', text: 'Load CSV files into the SQL playground and chart the result.', glyph: 'cyan', icon: 'database', steps: ['sql-playground', 'csv-chart'], kind: 'text' },
];
function allPipelines() { return [...PIPELINES, ...(state.prefs.recipes || [])]; }
const recipeStep = (id = '', kind = 'auto', values = {}) => ({ id, values: { ...values, ...freshValues(byID.get(id)) }, kind, into: mainTextField(byID.get(id)?.fields || [])?.id });
function recipeStepsOf(recipe) {
  return (recipe?.steps || []).map((step, index) => {
    if (typeof step === 'string') return recipeStep(step, index === 1 && recipe.kind ? recipe.kind : 'auto');
    return { ...step, values: currentValues(byID.get(step.id), step.values || {}), kind: step.kind || 'auto' };
  }).filter(step => step.id);
}
function recipeTextOf(recipe) {
  return recipe?.text || recipeStepsOf(recipe).map(step => byID.get(step.id)?.name || step.id).join(' → ');
}
const RECIPE_PRESETS = [
  { id: 'preset-pdf-compress-linearize', title: 'PDF: compress, then linearize', text: 'Shrink a PDF, then restructure it for fast web viewing.', glyph: 'rose', icon: 'pdf', steps: [{ id: 'pdf-compress', values: {}, kind: 'auto' }, { id: 'pdf-linearize', values: {}, kind: 'files' }] },
  { id: 'preset-json-xml', title: 'JSON to XML', text: 'Convert JSON to pretty XML in a single run.', glyph: 'cyan', icon: 'database', steps: [{ id: 'json-to-xml', values: {}, kind: 'auto' }] },
];
function allRecipes() { return [...RECIPE_PRESETS, ...allPipelines()]; }
function dropBanner(item) {
  if (!dropState?.files?.length) return '';
  const files = dropState.files;
  const label = files.length === 1 ? `${esc(files[0].name)} (${size(files[0].size)})` : `${files.length} files`;
  const alternatives = dropState.candidates.filter(id => id !== item.id && byID.has(id)).slice(0, 6);
  const ext = router().type(files[0], typesOf(files[0]));
  const buttons = alternatives.map(id => `<span class="drop-alt"><button type="button" class="button secondary-button" data-action="drop-alt" data-drop-tool="${esc(id)}">${esc(byID.get(id).name)}</button><button type="button" class="icon-button" data-action="drop-default" data-drop-tool="${esc(id)}" data-drop-ext="${esc(ext)}" title="Always open .${esc(ext)} files here" aria-label="Always open .${esc(ext)} files in ${esc(byID.get(id).name)}">${icon('star', 13)}</button></span>`).join('');
  const seen = files.length === 1 ? state.recent.find(row => row.name === files[0].name && row.size === files[0].size) : null;
  const seenText = seen && seen.tool !== item.id && byID.has(seen.tool) ? ` Last opened in ${esc(byID.get(seen.tool).name)}.` : '';
  const pipelineButtons = allPipelines().filter(p => dropState.candidates.includes(recipeStepsOf(p)[0]?.id)).map(p => `<button type="button" class="button secondary-button" data-action="drop-pipeline" data-recipe="${esc(p.id)}">Pipeline: ${esc(p.title)}</button>`).join('');
  return `<div class="drop-banner">${icon('file', 16)}<span>Dropped <strong>${label}</strong> <span data-drop-preview></span>${alternatives.length ? ' — also works in:' : ' — no other tool accepts this file type.'}${seenText}</span><span class="drop-alts">${buttons}</span>${pipelineButtons}<button type="button" class="button secondary-button" data-action="drop-send-tab">Send to another tab</button><button type="button" class="icon-button" data-action="drop-dismiss" aria-label="Dismiss">${icon('close', 15)}</button></div>`;
}
function serverAdmin() {
  return `${heading('Server', 'Status for the LocalKit host serving this page.')}
  <div class="settings-list info-list">
    <section><div><h2>Status</h2><p data-admin-status>Loading…</p></div>${icon('server')}</section>
    <section><div><h2>Most requested paths</h2><div data-admin-paths><p>Loading…</p></div></div>${icon('layers')}</section>
    <section><div><h2>Build profile</h2><p data-admin-profile>Loading…</p></div>${icon('settings')}</section>
    <section><div><h2>Updates</h2><p data-update-status>Check GitHub for a newer LocalKit release. This sends one request to the GitHub API; nothing is downloaded automatically.</p></div><button type="button" class="button secondary-button" data-action="check-update">Check for updates</button></section>
  </div>`;
}
// What the server last said about itself, the next setup code it gave this page, the message under its settings,
// and the message that names the new address when this page can no longer reach the server.
const serverPage = { info: null, code: '', notice: null, moved: null, busy: false };
// Kept for this tab, because the service worker still opens the app at the closed address after a reload.
try { serverPage.moved = JSON.parse(sessionStorage.getItem('lk-server-moved')); } catch { /* storage is blocked */ }
function setServerMoved(notice) {
  serverPage.moved = notice;
  try { sessionStorage.setItem('lk-server-moved', JSON.stringify(notice)); } catch { /* storage is blocked */ }
}
function fillServerAdmin() {
  const status = document.querySelector('[data-admin-status]');
  const current = document.querySelector('[data-bind-current]');
  if (!status && !current) return;
  // The form must not show its default values as settings of the server, even when it cannot be asked now.
  if (serverPage.info) showServerInfo(serverPage.info);
  showServerNotice(serverPage.moved || (serverPage.notice?.links?.length ? serverPage.notice : { text: [] }));
  const known = serverPage.info;
  // Without an answer now or earlier, nothing on the page is known.
  const showUnknown = (reason, settingsReason = reason) => {
    if (status) status.textContent = reason;
    if (current) current.textContent = settingsReason;
    if (serverPage.info) return;
    for (const [name, text] of [['admin-paths', reason], ['admin-profile', reason], ['tls-status', ''], ['password-status', '']]) {
      const node = document.querySelector(`[data-${name}]`);
      if (node) (node.querySelector('p') || node).textContent = text;
    }
  };
  // A static host can answer with its start page.
  fetch('/api/stats').then(r => r.ok ? r.json().catch(() => null) : null).then(info => {
    // A change that was applied meanwhile is newer than this answer.
    if (known && serverPage.info !== known) return;
    if (info && serverPage.moved) {
      setServerMoved(null);
      showServerNotice({ text: [] });
    }
    if (info) { showServerInfo(info); return; }
    showUnknown('This server does not report its status, as with static hosting.', 'This server does not report its settings, as with static hosting.');
  }).catch(() => showUnknown('Could not reach the server.', 'Could not reach the server at this address.'));
}
function showServerInfo(info) {
  serverPage.info = info;
  const show = (name, text) => { const node = document.querySelector(`[data-${name}]`); if (node) node.textContent = text; };
  const change = (name, values) => { const node = document.querySelector(`[data-${name}]`); if (node) Object.assign(node, values); };
  show('admin-status', `Version ${info.appVersion || 'unknown'} (build ${info.version}) · profile ${info.profile} · listening on ${listensOn(info)} · up ${Math.floor(info.uptimeSec / 60)} min · ${info.requests} requests · ${(info.bytesServed / 1048576).toFixed(1)} MB served`);
  show('bind-current', `Currently listening on ${listensOn(info)}.`);
  const select = document.querySelector('[data-bind-select]');
  if (select) {
    const names = { '127.0.0.1': 'This machine only (127.0.0.1)', '::1': 'This machine only, IPv6 (::1)', '0.0.0.0': 'Local network (0.0.0.0)', '::': 'Local network, also IPv6 (::)' };
    select.replaceChildren(...[...new Set(['127.0.0.1', '0.0.0.0', ...(info.hosts || []), info.host])].map(host => {
      const option = new Option(names[host] || `Only ${host}`, host, false, host === info.host);
      option.disabled = Boolean(info.container) && host === '127.0.0.1' && host !== info.host;
      return option;
    }));
  }
  change('http-port', { value: info.port, disabled: Boolean(info.container) });
  change('https-port', { value: info.httpsPort });
  change('https-enabled', { checked: info.httpsEnabled || Boolean(info.httpsProblem) });
  change('setup-code-section', { hidden: !info.needsSetupCode || Boolean(serverPage.code) });
  show('server-saving', [
    info.canSave === false ? 'This server cannot write its settings file, so changes here last only until it restarts.' : 'Changes are saved on the server and survive restarts. Environment variables (HOST, PORT, HTTPS_PORT, HTTPS_ENABLED, TLS_CERT, TLS_KEY) and a .env file next to server.mjs override them at startup.',
    info.container ? 'It runs in a container: set LOCALKIT_BIND and LOCALKIT_PORT for docker compose to change where it can be reached, and publish the HTTPS port in compose.yaml.' : '',
  ].join(' '));
  show('password-status', !info.hasPassword ? 'No server password set.' : info.passwordSource === 'env' ? 'Password protection is on (set by the server environment; manage it there).' : 'Password protection is on.');
  show('tls-status', info.httpsProblem ? `HTTPS is switched on but could not start. ${info.httpsProblem}` : info.httpsEnabled ? `HTTPS on :${info.httpsPort}${info.tlsHasCert ? ' with certificate' : ''}.` : info.tlsHasCert ? 'Certificate saved; HTTPS is off.' : 'HTTPS is off; no certificate saved.');
  const paths = document.querySelector('[data-admin-paths]');
  if (paths) paths.innerHTML = info.topPaths?.length ? `<pre class="text-output">${esc(info.topPaths.map(([p, n]) => `${n}\t${p}`).join('\n'))}</pre>` : '<p>None yet.</p>';
  show('admin-profile', info.removedEngines?.length ? `${info.profile} build. Engines not included: ${info.removedEngines.join(', ')}. Tools that need one of them say so when they run.` : `${info.profile} build, all bundled engines present. Rebuild with LOCALKIT_PROFILE=slim npm run build for a lite instance.`);
}
// After a new port, the link to the new address is the only way there, so it stays beside every later message.
function showServerNotice(notice) {
  serverPage.notice = notice;
  const node = document.querySelector('[data-server-notice]');
  if (!node) return;
  const { moved } = serverPage;
  const { text, links = [] } = moved && notice !== moved ? { text: [...notice.text, moved.moved], links: moved.links } : notice;
  node.replaceChildren(text.join(' '), ...links.flatMap(address => {
    const link = document.createElement('a');
    Object.assign(link, { href: address + '#/settings', textContent: address });
    return [' ', link];
  }));
}
async function changeServer(changes, describe) {
  if (serverPage.busy) return false;
  serverPage.busy = true;
  showServerNotice({ text: ['Applying…'] });
  const field = document.querySelector('[data-setup-code]');
  const setupCode = field?.value.trim() || serverPage.code;
  const before = serverPage.info;
  try {
    const response = await fetch('/api/server', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...changes, ...(setupCode ? { setupCode } : {}) }) });
    if (response.status === 401) throw new Error('The server password has changed. Reload this page and sign in.');
    const reply = await response.json().catch(() => null);
    if (!reply?.ok) {
      if (reply?.needsSetupCode) {
        serverPage.code = '';
        const section = document.querySelector('[data-setup-code-section]');
        if (section) section.hidden = false;
        field?.focus();
      }
      if (reply?.needsSetupCode && !setupCode) throw new Error('Enter the setup code from the server log, then try again.');
      throw new Error(reply?.error || `The server refused this change (status ${response.status}).`);
    }
    serverPage.code = reply.setupCode || '';
    if (field) field.value = '';
    showServerInfo({ ...before, ...reply, canSave: reply.saved ?? before?.canSave, needsSetupCode: Boolean(reply.setupCode) });
    const notice = describe(before, reply);
    setServerMoved(notice.moved ? notice : null);
    showServerNotice(notice);
    return true;
  } catch (error) {
    showServerNotice({ text: [error instanceof TypeError ? 'Could not reach the server to change its settings.' : error.message] });
    return false;
  } finally { serverPage.busy = false; }
}
function pingServices() {
  const dots = [...document.querySelectorAll('.service-dot[data-service-url]')];
  if (dots.length) checkAddresses(dots.map(dot => dot.dataset.serviceUrl), { onAnswer({ problem, reached }, index) {
    if (!problem) dots[index].classList.add(reached ? 'up' : 'down');
    dots[index].title = problem || (reached ? 'Reachable' : 'Unreachable');
  } }).catch(error => dots.forEach(dot => { dot.title = `Not checked: ${error.message}`; }));
  const status = document.querySelector('[data-server-status]');
  if (status) {
    const fmtUptime = s => {
      const total = Math.max(0, Math.floor(s || 0));
      if (total < 60) return `${total} s`;
      const minutes = Math.floor(total / 60);
      if (minutes < 60) return `${minutes} min`;
      const hours = Math.floor(minutes / 60);
      if (hours < 24) return `${hours} h ${minutes % 60} min`;
      return `${Math.floor(hours / 24)} d ${hours % 24} h`;
    };
    const loadHealth = () => fetch('/healthz').then(r => r.ok ? r.json() : null).then(info => {
      status.textContent = info ? `Server online · uptime ${fmtUptime(info.uptimeSec)}` : 'Server status unavailable';
    }).catch(() => { status.textContent = 'Server status unavailable'; });
    loadHealth();
    clearInterval(window.__localkitHealthTimer);
    window.__localkitHealthTimer = setInterval(() => {
      if (document.querySelector('[data-server-status]')) loadHealth();
      else clearInterval(window.__localkitHealthTimer);
    }, 30000);
  }
}
function fillDropPreview() {
  const host = document.querySelector('[data-drop-preview]');
  const file = dropState?.files?.[0];
  if (!host || !file) return;
  const type = shownType(file);
  if (type.startsWith('image/')) {
    const url = resultURL(file);
    host.innerHTML = `<img src="${url}" alt="" style="height:32px;border-radius:6px;vertical-align:middle">`;
  } else if (typesOf(file).includes('txt') || !typesOf(file).length && (type.startsWith('text/') || /\.(json|csv|md|txt|html|xml|ya?ml|toml|log|ndjson)$/i.test(file.name))) {
    readText(file.slice(0, 2048)).then(text => { if (host.isConnected) host.textContent = '"' + text.replace(/\s+/g, ' ').trim().slice(0, 70) + '"'; }).catch(() => {});
  }
}
// Tools that can take the output of another tool: they have a text or file field, or are a widget that opens files.
const FILE_WIDGETS = new Set(['barcode-scanner', 'font-specimen', 'm3u-player', 'audio-trim-widget', 'video-trim-widget', 'bpm-key-finder', 'colorblind-simulator', 'image-editor', 'gif-editor', 'pdf-suite', 'data-suite', 'video-suite', 'audio-suite', 'text-suite', 'vector-suite', 'document-suite', 'social-suite']);
const canReceive = item => item.run ? item.fields.some(field => ['files', 'textarea', 'text'].includes(field.type)) : FILE_WIDGETS.has(item.widget);
const receiverOptions = nextId => catalog.filter(item => canReceive(item) || item.id === nextId).map(item => `<option value="${esc(item.id)}" ${nextId === item.id ? 'selected' : ''}>${esc(item.name)}</option>`).join('');
const presetOptions = item => `<option value="">Choose a preset…</option>${Object.keys(state.presets[item.id] || {}).map(name => `<option value="${esc(name)}">${esc(name)}</option>`).join('')}`;
function toolPage(item, paneIndex = 0, nextId = '') {
  const saved = state.favorites.includes(item.id);
  const pinnedTool = (state.prefs.pinnedTools || []).includes(item.id);
  return `<div class="tool-heading">${heading(item.name, item.description, item.group)}
    <button class="button secondary-button" data-action="copy-link" title="Copy a link with these inputs">${icon('share', 17)}<span>Copy link</span></button>
    <button class="button secondary-button" data-action="qr-page" title="QR code for this page">${icon('qr', 17)}<span>QR</span></button>
    <button class="button secondary-button" data-action="pin-tool" aria-pressed="${pinnedTool}" title="Pin this tool to the home page">${icon('pin', 17)}<span>${pinnedTool ? 'Pinned' : 'Pin to home'}</span></button>
    <button class="button secondary-button" data-action="popout" title="Open this tool in a separate window">${icon('external', 17)}<span>Pop out</span></button>
    <button class="button secondary-button favorite ${saved ? 'is-favorite' : ''}" data-star="${esc(item.id)}" aria-pressed="${saved}" aria-label="${saved ? 'Saved' : 'Favorite'}">${icon('star', 18)}<span>${saved ? 'Saved' : 'Favorite'}</span></button></div>
  ${item.run ? `<div class="preset-bar"><label>Preset <select id="preset-select" aria-label="Load a saved preset">${presetOptions(item)}</select></label><button type="button" class="button secondary-button" data-action="save-preset">Save preset</button><button type="button" class="button secondary-button" data-action="delete-preset" ${Object.keys(state.presets[item.id] || {}).length ? '' : 'disabled'}>Delete preset</button><label>Send output to <select data-send-output data-pane="${paneIndex}"><option value="">None</option>${receiverOptions(nextId)}</select></label>${item.sample ? '<button type="button" class="button secondary-button" data-action="sample-tool">Try sample</button>' : ''}<button type="button" class="button secondary-button" data-action="save-chain-recipe" ${nextId ? '' : 'hidden'}>Save chain as recipe</button></div>` : ''}
  ${paneIndex ? '' : dropBanner(item)}
  <div id="tool-widget"></div>
  ${item.run ? `<div class="tool-layout"><section class="tool-panel"><div class="panel-heading"><h2>Input</h2><button data-action="reset-tool" class="text-button">Reset</button></div>
  <form id="tool-form" novalidate>${item.fields.map(fieldMarkup).join('')}<div class="form-actions"><button class="button primary-button" id="run" type="submit">${icon('zap', 17)} ${esc(item.action || 'Run tool')}</button>${item.preview ? `<button class="button secondary-button" data-tool-preview type="button">${icon('images', 16)} Preview</button>` : ''}<button class="button secondary-button" id="stop-run" type="button" hidden>Stop</button></div></form></section>
  <section class="tool-panel output-panel"><div class="panel-heading"><h2>Result</h2><span class="result-tools"><button data-action="speak-result" class="icon-button" aria-label="Listen to result" title="Listen to result">${icon('media', 17)}</button><button data-action="print-result" class="icon-button" aria-label="Print result" title="Print result">${icon('printer', 17)}</button><button data-action="send-to" class="icon-button" aria-label="Send result to another tool" title="Send result to another tool">${icon('arrow', 17)}</button><button data-action="pin-result" class="icon-button" aria-pressed="${pinnedIn({ item, index: paneIndex })}" aria-label="Pin this result for comparison" title="Pin this result for comparison">${icon('pin', 17)}</button><button data-action="copy-rich" class="icon-button" aria-label="Copy result as rich text" title="Copy as rich text" hidden>${icon('clipboard', 17)}</button><button data-action="qr-result" class="icon-button" aria-label="Show result as QR code" title="Result QR code" hidden>${icon('qr', 17)}</button><button data-action="ics-export" class="icon-button" aria-label="Export dates in the result as a calendar file" title="Export dates (.ics)" hidden>${icon('calendar', 17)}</button><button data-action="save-folder" class="icon-button" aria-label="Save all result files into a folder" title="Save all files to a folder" hidden>${icon('folder', 17)}</button><button data-action="screen-ocr" class="icon-button" aria-label="OCR text from a screen capture" title="OCR screen capture">${icon('scan', 17)}</button><button data-action="download-all" class="icon-button" aria-label="Download all files as a ZIP archive" title="Download all files as a ZIP archive" hidden>${icon('archive', 17)}</button><button data-action="copy" class="icon-button" aria-label="Copy result" title="Copy result" hidden>${icon('copy', 17)}</button></span></div><div id="send-to-panel" class="send-panel" hidden></div><div id="result" class="result" aria-live="polite"><div class="result-empty">${icon('layers', 25)}<p>Results appear here.</p></div></div>${item.secret ? '<p class="muted not-kept">Results of this tool are not kept in Your Files.</p>' : ''}<details class="log-drawer"><summary>Progress log</summary><ol id="tool-log"></ol></details></section></div>
  <section id="run-history" class="section" hidden><div class="section-head"><h2>Run history</h2><p>Restore an earlier result from this visit.</p></div><div class="history-chips"></div></section>` : ''}
  <section class="section related"><div class="section-head"><h2>Related tools</h2><a class="subtle-link" href="${groupHref(item.group)}">${groups[item.group].name} ${icon('chevron', 15)}</a></div>
  ${cards(catalog.filter(tool => tool.group === item.group && tool.id !== item.id).slice(0, 6), true)}</section>`;
}
function paneMarkup(item, index, nextId) {
  const page = toolPage(item, index, nextId);
  return index ? `<div class="section-head"><h2>Next tool</h2><button type="button" class="button secondary-button" data-action="split-close">Close</button></div>${page}` : page;
}
const emptyRecipe = () => ({ name: '', steps: [recipeStep()] });
function storedDraft() {
  const draft = load('recipe-draft', null) || emptyRecipe();
  return { ...draft, steps: draft.steps.map(step => ({ ...step, values: currentValues(byID.get(step.id), step.values || {}) })) };
}
const draftToStore = () => ({ ...recipeDraft, steps: recipeDraft.steps.map(step => storedStep(step, byID.get(step.id)?.fields)) });
let recipeDraft = storedDraft(), draftStored = true;
const isEmptyDraft = () => !recipeDraft.name && recipeDraft.steps.every(step => !step.id);
// The input of the Recipes page and its latest run. Both stay when the page is left or drawn again.
const recipeInput = { text: '', files: [], batch: false };
let recipeRun = null;
function detectKind(text) {
  const kind = textKind(text);
  return kind && { ...kind, ids: kind.ids.filter(id => byID.has(id)) };
}
const secretInput = (field, attributes, value = '') => (field.type === 'textarea'
  ? `<textarea ${attributes} data-secret rows="3" autocomplete="off" spellcheck="false">${esc(value ?? '')}</textarea>`
  : `<input type="password" ${attributes} data-secret autocomplete="off" value="${esc(value ?? '')}">`) + '<small class="muted">Not stored. You are asked for it when the recipe runs.</small>';
function recipeFieldEditors(item, step, index) {
  const fields = item.fields || [], values = step.values || {}, entered = fromStep(fields, values);
  const receiver = stepTextField(step, fields), takesFiles = fields.some(field => field.type === 'files');
  return fields.filter(field => !['files', 'hidden'].includes(field.type) && (field !== receiver || takesFiles || keepsDefault(fields, field))).map(field => {
    // Text that the step can also receive is not filled in with the example of the tool, except where that is a setting.
    const receives = field === receiver && worksOnText(fields, receiver), optional = receives && takesFiles;
    const current = Object.hasOwn(values, field.id) ? entered[field.id] : field.type === 'password' || optional ? '' : field.value;
    const key = `data-step-field="${index}:${esc(field.id)}"`;
    let control;
    if (field.type === 'checkbox') control = `<input type="checkbox" ${key} ${current ? 'checked' : ''}>`;
    else if (field.type === 'number') control = `<input type="number" ${key} ${numberLimits(field)} value="${esc(current ?? '')}">`;
    else if (field.type === 'select') {
      const options = (field.options || []).map(option => {
        const [value, label] = Array.isArray(option) ? option : [option, option];
        return `<option value="${esc(value)}" ${String(value) === String(current ?? '') ? 'selected' : ''}>${esc(label)}</option>`;
      }).join('');
      control = `<select ${key}>${options}</select>`;
    } else if (field.type === 'color') control = `<input type="color" ${key} value="${esc(current || '#000000')}">`;
    else if (isSecretValue(field, current) || !current && step.ask?.includes(field.id)) control = secretInput(field, key, current);
    else if (field.type === 'textarea') control = `<textarea ${key} rows="3" spellcheck="false">${esc(current ?? '')}</textarea>`;
    else control = `<input type="${esc(field.type)}" ${key} value="${esc(current ?? '')}">`;
    return `<label class="recipe-field">${esc(field.label)}${control}${optional ? '<small class="muted">Leave this empty to use what the step receives.</small>' : receives ? '<small class="muted">Used when the step receives no text. If you change it, it is always used.</small>' : ''}</label>`;
  }).join('');
}
function recipeStepRows() {
  const runnable = catalog.filter(tool => tool.run);
  return recipeDraft.steps.map((step, index) => {
    const item = byID.get(step.id);
    const options = `<option value="">Choose a tool…</option>` + runnable.map(tool => `<option value="${esc(tool.id)}" ${tool.id === step.id ? 'selected' : ''}>${esc(tool.name)}</option>`).join('');
    const kindSelect = index > 0 ? `<select data-step-kind="${index}" aria-label="Step ${index + 1} input kind">${[['auto', 'Auto'], ['text', 'Text'], ['files', 'Files']].map(([value, label]) => `<option value="${value}" ${step.kind === value ? 'selected' : ''}>${label}</option>`).join('')}</select>` : '';
    const editors = item ? `<details class="recipe-step-values"><summary>Step values</summary><div class="recipe-step-fields">${recipeFieldEditors(item, step, index) || '<p class="muted">No extra values.</p>'}</div></details>` : '';
    return `<div class="recipe-step-row"><span class="recipe-step-num">${index + 1}</span><select data-step-tool="${index}" aria-label="Step ${index + 1} tool">${options}</select>${kindSelect}<span class="recipe-step-actions"><button type="button" class="text-button" data-step-move="-1" data-step="${index}" aria-label="Move step up">↑</button><button type="button" class="text-button" data-step-move="1" data-step="${index}" aria-label="Move step down">↓</button><button type="button" class="text-button" data-step-remove="${index}" aria-label="Remove step">×</button></span>${editors}</div>`;
  }).join('');
}
function recipesPage() {
  const customIds = new Set((state.prefs.recipes || []).map(recipe => recipe.id));
  const rows = allRecipes().map(recipe => `
    <div class="recipe-row">
      <div class="recipe-row-main"><strong>${esc(recipe.title)}</strong><span class="muted">${esc(recipeTextOf(recipe))}</span></div>
      <span class="recipe-row-actions">
        <button type="button" class="button secondary-button" data-recipe-run="${esc(recipe.id)}" aria-label="Run ${esc(recipe.title)}">Run</button>
        <button type="button" class="button secondary-button" data-recipe-load="${esc(recipe.id)}" aria-label="Edit ${esc(recipe.title)}">Edit</button>
        ${customIds.has(recipe.id) ? `<button type="button" class="text-button" data-recipe-delete="${esc(recipe.id)}" aria-label="Delete ${esc(recipe.title)}">Delete</button>` : ''}
      </span>
    </div>`).join('');
  return `<div data-recipes-page>
    ${heading('Recipes', 'Chain runnable tools headlessly. Each step’s output feeds the next step, and only the final result comes back.')}
    <section class="section"><div class="section-head"><h2>Your recipes and presets</h2><p>Run uses the input below. Edit loads a copy into the builder.</p></div><div class="recipe-list">${rows}</div></section>
    <section class="section"><div class="section-head"><h2>Builder</h2><p>The main text or file input of each step is fed by the chain. Set the other values per step. Drafts save automatically.</p></div>
      <label class="recipe-field recipe-name-field">Recipe name<input data-recipe-draft-name value="${esc(recipeDraft.name || '')}" placeholder="My recipe"></label>
      <div id="recipe-steps">${recipeStepRows()}</div>
      <div class="recipe-builder-actions"><button type="button" class="button secondary-button" data-recipe-add-step>+ Add step</button><button type="button" class="button secondary-button" data-recipe-save>Save recipe</button></div>
    </section>
    <section class="section"><div class="section-head"><h2>Input</h2><p>Paste text or pick files. Batch runs the recipe once per file and packs the results into a ZIP.</p></div>
      <label class="recipe-field recipe-input-field">Text input<textarea id="recipe-input" rows="5" placeholder="Paste text, JSON, a URL…">${esc(recipeInput.text)}</textarea></label>
      <div class="recipe-input-row"><label class="recipe-field">Files<input type="file" id="recipe-files" multiple></label><button type="button" class="button secondary-button" data-recipe-clear-files hidden>Remove files</button><label class="recipe-check"><input type="checkbox" id="recipe-batch" ${recipeInput.batch ? 'checked' : ''}> Batch: run per file, ZIP the results</label></div>
      <p class="muted" id="recipe-detect" role="status"></p>
      <div class="recipe-run-row"><button type="button" class="button primary-button" data-recipe-run-draft>Run recipe</button><button type="button" class="button secondary-button" data-recipe-stop hidden>Stop</button></div>
      <ol id="recipe-log" class="recipe-log"></ol>
      <div id="recipe-result" class="recipe-result" aria-live="polite"></div>
    </section>
  </div>`;
}
// Asks for the passwords and keys that the steps need, for one run. Resolves to the completed recipe, or to null if
// the user cancels.
function withSecrets(recipe) {
  const steps = recipeStepsOf(recipe).map(step => ({ ...step, values: { ...step.values } }));
  const needed = steps.flatMap((step, index) => {
    const fields = byID.get(step.id)?.fields || [];
    return secretsToAsk(step, fields).filter(field => step.ask?.includes(field.id) || field !== stepTextField(step, fields)).map(field => ({ index, field }));
  });
  if (!needed.length) return Promise.resolve({ ...recipe, steps });
  const dialog = document.createElement('dialog');
  dialog.className = 'lib-dialog secrets-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-labelledby', 'secrets-title');
  dialog.innerHTML = `<form method="dialog"><h3 id="secrets-title">Passwords and keys for this recipe</h3>
    <p class="muted">They are used for this run and are not stored.</p>
    ${needed.map(({ index, field }, position) => `<label class="recipe-field">Step ${index + 1}, ${esc(byID.get(steps[index].id).name)}: ${esc(field.label)}${secretInput(field, `name="secret-${position}"`).replace(/<small.*/, '')}</label>`).join('')}
    <div class="create-actions"><button class="button primary-button" value="run">Run recipe</button><button class="button ghost-button" value="cancel" formnovalidate>Cancel</button></div></form>`;
  document.body.append(dialog);
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      needed.forEach(({ index, field }, position) => {
        const { value } = dialog.querySelector(`[name="secret-${position}"]`);
        if (value || field.type === 'password') steps[index].values = { ...steps[index].values, [field.id]: value };
      });
      dialog.remove();
      resolve(dialog.returnValue === 'run' ? { ...recipe, steps } : null);
    });
    dialog.showModal();
  });
}
// The message for a run that failed, with the step it failed in.
const explainStep = error => error instanceof StepError ? `${error.step}: ${explainFailure(error.cause)}` : explainFailure(error);
const recipesRoot = () => document.querySelector('[data-recipes-page]');
function recipeLog(run, message) {
  run.log = [...run.log, message].slice(-200);
  if (run !== recipeRun) return;
  const list = recipesRoot()?.querySelector('#recipe-log');
  if (!list) return;
  const entry = document.createElement('li');
  entry.textContent = message;
  list.append(entry);
  while (list.children.length > 200) list.firstElementChild.remove();
}
function closeRecipeResults() {
  for (const pane of recipePanes) { pane.takeEdits?.(); pane.entry.output = pane.output; revokeURLs(pane.urls); }
  recipePanes = [];
}
// Shows one result of a run: the only one, or that of one file of a batch.
function drawRecipeResult(run, entry) {
  const host = recipesRoot()?.querySelector('#recipe-result');
  if (!host || run !== recipeRun) return;
  const box = document.createElement(run.batch ? 'details' : 'div');
  box.className = 'recipe-file-result';
  box.innerHTML = `${run.batch ? `<summary>${esc(entry.name)}${entry.error ? ': failed' : ''}</summary>` : ''}<div class="result"></div>`;
  const result = box.querySelector('.result');
  const show = () => {
    if (result.childElementCount) return;
    if (entry.error) { result.innerHTML = `<p class="error">${esc(entry.error)}</p>`; return; }
    const pane = { index: -1, item: run.item, root: box, result, urls: new Set(), output: null, outdated: '', secretInput: run.secret, entry };
    recipePanes.push(pane);
    showResult(pane, entry.output);
  };
  const zip = host.querySelector('[data-recipe-zip]')?.parentElement;
  if (zip) zip.before(box); else host.append(box);
  if (!run.batch) { show(); return; }
  // Hundreds of tables and pictures at once would stop the page, so later ones are drawn when they are opened.
  box.addEventListener('toggle', () => { if (box.open) show(); });
  if (run.results.indexOf(entry) < 10) { show(); box.open = true; }
}
// Offers all files of a run as one archive, and the results of a batch that are not files as files.
function drawRecipeZip(run) {
  const host = recipesRoot()?.querySelector('#recipe-result');
  if (!host || run !== recipeRun || run.files < 2) return;
  host.insertAdjacentHTML('afterbegin', `<p><button type="button" class="button secondary-button" data-recipe-zip>${icon('archive', 17)} Download all (${run.files} files, ZIP)</button></p>`);
}
function drawRecipeRun() {
  const root = recipesRoot();
  if (!root) return;
  closeRecipeResults();
  root.querySelector('[data-recipe-stop]').hidden = !recipeRun?.running;
  root.querySelector('#recipe-log').innerHTML = (recipeRun?.log || []).map(line => `<li>${esc(line)}</li>`).join('');
  root.querySelector('#recipe-result').innerHTML = '';
  for (const entry of recipeRun?.results || []) drawRecipeResult(recipeRun, entry);
  if (recipeRun) drawRecipeZip(recipeRun);
}
// A chart or drawing as a picture and a rendered document as a page, for the archive of a batch.
async function shownAsFile(output, name) {
  const title = name.replace(/(?!^)\.[^.]+$/, '');
  const markup = output?.html || output?.preview;
  if (markup) return [{ name: title + '.html', blob: new Blob([/<html[\s>]/i.test(markup) ? markup : `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title></head><body>${markup}</body></html>`], { type: 'text/html' }) }];
  let { canvas } = output || {};
  if (output?.chart) {
    canvas = Object.assign(document.createElement('canvas'), { width: 720, height: 340 });
    const context = canvas.getContext('2d');
    context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--panel').trim();
    context.fillRect(0, 0, 720, 340);
    drawChart(canvas, output.chart);
  }
  const blob = canvas?.toBlob ? await imageBlob(canvas).catch(error => { toast(`${title}: ${error.message}`); }) : null;
  return blob ? [{ name: title + '.png', blob }] : [];
}
async function filesOfRun(run) {
  if (!run.batch) return run.results[0]?.output?.files || [];
  const lists = await Promise.all(run.results.filter(entry => !entry.error).map(async ({ output, name }) => {
    const files = await resultFiles(output, name);
    return files.length ? files : shownAsFile(output, name);
  }));
  return lists.flat();
}
async function downloadRecipeZip() {
  for (const pane of recipePanes) { pane.takeEdits?.(); pane.entry.output = pane.output; }
  const packed = await packageFiles(await filesOfRun(recipeRun), 'recipe-results');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(packed.blob);
  link.download = packed.name;
  link.dataset.noLibrary = '';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  if (packed.note) toast(packed.note);
}
async function keepRecipeResults(run) {
  if (run.secret || !run.results.some(entry => !entry.error)) return;
  const { item } = run;
  if (!run.batch) { recordGallery({ item }, run.results[0].output); return; }
  const files = await filesOfRun({ ...run, results: run.results.filter(({ output }) => !output?.secret) });
  // A long batch would push everything else out of Your Files.
  for (const { blob, name } of files.length > 20 ? [await packageFiles(files, 'recipe-results')] : files) await recordLibraryFile({ blob, name, toolId: item.id, toolName: item.name });
}
async function startRecipe(chosen) {
  const busy = () => { if (recipeRun?.running) toast('A recipe is already running.'); return recipeRun?.running; };
  if (busy()) return;
  const recipe = await withSecrets(chosen);
  if (!recipe || busy()) return;
  const title = recipe.title || 'Untitled', { text, files } = recipeInput, batch = recipeInput.batch && files.length > 1;
  const controller = new AbortController(), { signal } = controller;
  const items = recipe.steps.map(step => byID.get(step.id));
  const run = recipeRun = { title, batch, controller, running: true, secret: items.some(item => item?.secret), item: items.at(-1), log: [], results: [], files: 0 };
  drawRecipeRun();
  const log = message => { if (run.running) recipeLog(run, message); };
  const runWith = input => runSteps(recipe.steps, input, { find: id => byID.get(id), accepts: fieldAccepts, passOn: handedOver, check: numberProblem, signal, say: log });
  const finish = entry => { run.results.push(entry); drawRecipeResult(run, entry); };
  let failed = 0, message = '';
  try {
    log(`Recipe: ${title}`);
    if (files.length && text.trim()) log('The text input is not used, because files are chosen.');
    await learnAll(files);
    if (!batch) finish({ output: await runWith(files.length ? { files } : { text }) });
    else for (const [index, file] of files.entries()) {
      if (signal.aborted) break;
      log(`File ${index + 1}/${files.length}: ${file.name}`);
      try { finish({ name: file.name, output: await runWith({ files: [file] }) }); }
      catch (error) {
        if (signal.aborted) break;
        failed++;
        const reason = explainStep(error);
        log(`  Failed: ${reason}`);
        finish({ name: file.name, error: reason });
      }
    }
  } catch (error) {
    if (!signal.aborted) {
      failed = 1;
      message = `Failed: ${explainStep(error)}`;
      finish({ error: message.slice(8) });
    }
  }
  const done = run.results.length - failed;
  if (signal.aborted) message = `Stopped.${batch ? ` ${done} of ${files.length} files were finished.` : ''}`;
  else if (batch) message = done ? `Done. ${done} of ${files.length} files worked${failed ? `, ${failed} failed` : ''}.` : `Failed: none of the ${files.length} files worked.`;
  log(message || 'Done.');
  run.files = (await filesOfRun(run).catch(() => [])).length;
  run.running = false;
  if (run === recipeRun) {
    const stop = recipesRoot()?.querySelector('[data-recipe-stop]');
    if (stop) {
      const focused = document.activeElement === stop;
      stop.hidden = true;
      if (focused) recipesRoot().querySelector('[data-recipe-run-draft]').focus({ preventScroll: true });
    }
    drawRecipeZip(run);
  }
  const outcome = signal.aborted ? `Recipe stopped: ${title}.` : message.startsWith('Failed') ? `Recipe failed: ${message.slice(8)}` : `Recipe finished: ${title}${failed ? `. ${failed} of ${files.length} files failed.` : ''}`;
  toast(recipesRoot() ? outcome : `${outcome.replace(/[.]?$/, '.')} Open Recipes to see ${done ? 'the result' : 'what happened'}.`);
  void keepRecipeResults(run).catch(() => {});
}
const refreshRecipes = (part = '.recipe-list') => keepFocus(() => refreshParts(recipesPage(), [part]));
function wireRecipesPage() {
  const root = document.querySelector('[data-recipes-page]');
  if (!root) return;
  const stepsEl = root.querySelector('#recipe-steps');
  const detectEl = root.querySelector('#recipe-detect');
  const fileInput = root.querySelector('#recipe-files'), clearButton = root.querySelector('[data-recipe-clear-files]');
  const persistDraft = () => { draftStored = save('recipe-draft', draftToStore()); };
  const renderSteps = () => keepFocus(() => { stepsEl.innerHTML = recipeStepRows(); }, '[data-recipe-add-step]');
  const showDetect = () => {
    const value = root.querySelector('#recipe-input')?.value || '';
    const detected = detectKind(value);
    if (!detected) { detectEl.textContent = ''; return; }
    const buttons = detected.ids.map(id => `<button type="button" class="text-button" data-detect-pick="${esc(id)}">${esc(byID.get(id)?.name || id)}</button>`).join(' ');
    detectEl.innerHTML = `${esc(detected.label)}${buttons ? ` — start with: ${buttons}` : ''}`;
  };
  const showFileDetect = files => {
    if (!files.length) return;
    const candidates = dropCandidates(files).slice(0, 3);
    if (!candidates.length) return;
    const buttons = candidates.map(id => `<button type="button" class="text-button" data-detect-pick="${esc(id)}">${esc(byID.get(id)?.name || id)}</button>`).join(' ');
    detectEl.innerHTML = `File looks like ${esc(files[0].name)} — start with: ${buttons}`;
  };
  const showFiles = () => { clearButton.hidden = !recipeInput.files.length; };
  if (recipeInput.files.length) {
    const files = new DataTransfer();
    for (const file of recipeInput.files) files.items.add(file);
    fileInput.files = files.files;
  }
  showFiles();
  if (recipeInput.files.length) showFileDetect(recipeInput.files); else showDetect();
  drawRecipeRun();
  function setStepValue(input) {
    const [, at, fieldId] = input.dataset.stepField.match(/^(\d+):([^]*)$/), step = recipeDraft.steps[at], fields = byID.get(step?.id)?.fields || [];
    const field = fields.find(candidate => candidate.id === fieldId);
    if (!field) return;
    // Emptied text that the step can also receive counts as not set, and so does the default value of a setting.
    const unset = fields.some(other => other.type === 'files') ? '' : field.value;
    if (input.value === unset && field === stepTextField(step, fields) && worksOnText(fields, field)) delete step.values[fieldId];
    else step.values = { ...step.values, [fieldId]: field.type === 'checkbox' ? input.checked : field.type === 'number' ? (input.value === '' ? null : input.valueAsNumber) : input.value };
    persistDraft();
  }
  root.addEventListener('change', event => {
    if (drawing) return;
    const toolSelect = event.target.closest('[data-step-tool]');
    if (toolSelect) {
      const index = Number(toolSelect.dataset.stepTool);
      recipeDraft.steps[index] = recipeStep(toolSelect.value, recipeDraft.steps[index]?.kind);
      persistDraft(); renderSteps(); return;
    }
    const kindSelect = event.target.closest('[data-step-kind]');
    if (kindSelect) {
      recipeDraft.steps[Number(kindSelect.dataset.stepKind)].kind = kindSelect.value;
      persistDraft(); return;
    }
    if (event.target.matches('[data-step-field]')) { setStepValue(event.target); return; }
    if (event.target.id === 'recipe-batch') recipeInput.batch = event.target.checked;
    if (event.target.id === 'recipe-files') {
      recipeInput.files = [...event.target.files];
      showFiles();
      if (recipeInput.files.length) showFileDetect(recipeInput.files); else showDetect();
    }
  });
  root.addEventListener('input', event => {
    if (event.target.id === 'recipe-input') { recipeInput.text = event.target.value; showDetect(); }
    if (event.target.matches('[data-recipe-draft-name]')) { recipeDraft.name = event.target.value; persistDraft(); }
    if (event.target.matches('[data-step-field]:is(textarea, [type="text"], [type="password"])')) setStepValue(event.target);
  });
  root.addEventListener('click', event => {
    const remove = event.target.closest('[data-step-remove]');
    if (remove) {
      recipeDraft.steps.splice(Number(remove.dataset.stepRemove), 1);
      if (!recipeDraft.steps.length) recipeDraft.steps.push(recipeStep());
      persistDraft(); renderSteps(); return;
    }
    const move = event.target.closest('[data-step-move]');
    if (move) {
      const index = Number(move.dataset.step);
      const target = index + Number(move.dataset.stepMove);
      if (target < 0 || target >= recipeDraft.steps.length) return;
      [recipeDraft.steps[index], recipeDraft.steps[target]] = [recipeDraft.steps[target], recipeDraft.steps[index]];
      persistDraft(); renderSteps();
      // The focus stays with the step that moved.
      const buttons = [...stepsEl.querySelectorAll(`[data-step-move][data-step="${target}"]`)].filter(button => !button.disabled);
      (buttons.find(button => button.dataset.stepMove === move.dataset.stepMove) || buttons[0])?.focus();
      return;
    }
    if (event.target.closest('[data-recipe-add-step]')) {
      recipeDraft.steps.push(recipeStep());
      persistDraft(); renderSteps(); return;
    }
    const pick = event.target.closest('[data-detect-pick]');
    if (pick) {
      if (!recipeDraft.steps[0] || recipeDraft.steps[0].id) recipeDraft.steps.unshift(recipeStep(pick.dataset.detectPick));
      else recipeDraft.steps[0] = recipeStep(pick.dataset.detectPick);
      persistDraft(); renderSteps();
      root.querySelector('#recipe-steps')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const loadButton = event.target.closest('[data-recipe-load]');
    if (loadButton) {
      const recipe = allRecipes().find(candidate => candidate.id === loadButton.dataset.recipeLoad);
      if (!recipe) return;
      recipeDraft = { name: recipe.title, steps: recipeStepsOf(recipe).map(step => ({ ...step, values: { ...step.values } })) };
      if (!recipeDraft.steps.length) recipeDraft.steps.push(recipeStep());
      const nameInput = root.querySelector('[data-recipe-draft-name]');
      if (nameInput) nameInput.value = recipeDraft.name;
      persistDraft(); renderSteps();
      root.querySelector('#recipe-steps')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      nameInput?.focus({ preventScroll: true });
      return;
    }
    const deleteButton = event.target.closest('[data-recipe-delete]');
    if (deleteButton) {
      if (changePrefs({ recipes: (state.prefs.recipes || []).filter(recipe => recipe.id !== deleteButton.dataset.recipeDelete) })) refreshRecipes();
      return;
    }
    if (event.target.closest('[data-recipe-save]')) {
      const name = (root.querySelector('[data-recipe-draft-name]')?.value || recipeDraft.name || '').trim();
      const steps = recipeDraft.steps.filter(step => step.id && byID.get(step.id)?.run);
      if (!name || !steps.length) { toast('Name the recipe and pick at least one runnable tool.'); return; }
      recipeDraft.name = name;
      const recipe = { id: 'custom-' + Date.now(), title: name, text: steps.map(step => byID.get(step.id).name).join(' → '), steps: steps.map(step => storedStep({ ...step, kind: step.kind || 'auto' }, byID.get(step.id).fields)), glyph: 'cyan', icon: 'layers' };
      if (!changePrefs({ recipes: [...(state.prefs.recipes || []), recipe] })) return;
      persistDraft();
      toast(`Recipe "${name}" saved.`);
      refreshRecipes();
      return;
    }
    if (event.target.closest('[data-recipe-stop]')) { recipeRun?.controller.abort(); return; }
    if (event.target.closest('[data-recipe-zip]')) { downloadRecipeZip().catch(error => toast(explainFailure(error))); return; }
    if (event.target.closest('[data-recipe-clear-files]')) {
      recipeInput.files = [];
      fileInput.value = '';
      showFiles();
      showDetect();
      fileInput.focus();
      return;
    }
    const runDraft = event.target.closest('[data-recipe-run-draft]');
    if (runDraft) {
      const steps = recipeDraft.steps.filter(step => step.id && byID.get(step.id)?.run);
      if (!steps.length) { toast('Pick at least one runnable tool first.'); return; }
      void startRecipe({ title: recipeDraft.name || 'Draft recipe', steps });
      return;
    }
    const runSaved = event.target.closest('[data-recipe-run]');
    if (runSaved) {
      const recipe = allRecipes().find(candidate => candidate.id === runSaved.dataset.recipeRun);
      if (recipe) void startRecipe(recipe);
    }
  });
}
function render() {
  setNav(false);
  closeRecipeResults(); // Takes over the last edits, which needs the page they were made on.
  closePanes(0);
  revokeURLs(resultURLs);
  const [view, arg, routeState] = currentRoute();
  document.body.classList.toggle('popout-mode', view === 'tool' && currentRoute()[3]?.get('popout') === '1');
  document.body.classList.toggle('studio-app', view === 'tool' && byID.get(arg)?.group === 'studios');
  if (document.body.classList.contains('studio-app')) window.scrollTo(0, 0);
  document.body.classList.toggle('focus-mode', Boolean(state.prefs.focusMode));
  navigator.setAppBadge?.(0).catch(() => {});
  const item = view === 'tool' ? byID.get(arg) : null;
  if (item && routeState && state.pending?.id !== item.id) {
    try { state.pending = { id: item.id, values: JSON.parse(decodeState(routeState)) }; }
    catch { /* A malformed deep link simply opens the tool with defaults. */ }
  }
  if (item && state.history[0] !== item.id) {
    state.history = [item.id, ...state.history.filter(id => id !== item.id)].slice(0, 35);
    save('history', state.history);
  }
  if (item && lastCountedTool !== item.id) {
    lastCountedTool = item.id;
    state.usage[item.id] = (state.usage[item.id] || 0) + 1;
    save('usage', state.usage);
  }
  document.title = view ? pageTitle(view, arg, item) + ' · LocalKit' : 'LocalKit — Local toolbox';
  if (state.pending?.dropCandidates) dropState = { files: state.pending.files || state.pending.pipeline?.given?.files || [], candidates: state.pending.dropCandidates, route: location.hash };
  else if (dropState && dropState.route !== location.hash) dropState = null;
  app.innerHTML = shell(view, arg, item);
  const main = document.querySelector('#main');
  if (item) {
    const chain = routeChain();
    main.innerHTML = `<div data-pane="0">${paneMarkup(item, 0, chain[0])}</div>`;
    const pending = state.pending?.id === item.id ? state.pending : null;
    state.pending = null;
    openRoute = { id: item.id, values: routeState, popout: document.body.classList.contains('popout-mode') };
    openPane(item, main.firstElementChild, pending);
    chain.forEach((id, index) => addPane(id, chain[index + 1]));
    for (const pane of [...panes]) pane.start?.();
  }
  else main.innerHTML = pageMarkup(view, arg);
  shownAt = location.hash;
  drawLater = false;
  fillPage(view);
  applyChromePrefs();
}
// The address of the page that is shown.
let shownAt = null;
// What the pages without a tool show.
function pageMarkup(view, arg) {
  if (view === 'browse' || view === 'category' && isGroup(arg)) return browse();
  if (view === 'favorites') {
    const favorites = state.favorites.map(id => byID.get(id)).filter(Boolean);
    return heading('Favorites', 'Keep your go-to tools in one place.') + (favorites.length ? cards(favorites) : empty('star', 'No favorites yet', 'Use the star beside a tool to save it here.'));
  }
  if (view === 'recent') {
    const history = state.history.map(id => byID.get(id)).filter(Boolean);
    return heading('Recent', 'Pick up with a recent tool or file.') + (history.length || state.recent.length ? `${state.recent.length ? `<section class="section"><h2>Files</h2>${recentFiles(state.recent)}</section>` : ''}${history.length ? `<section class="section"><h2>Tools</h2>${cards(history, true)}</section>` : ''}` : empty('clock', 'Nothing here yet', 'Opened tools and files will appear here.'));
  }
  if (view === 'settings') return settings();
  if (view === 'privacy') return privacy();
  if (view === 'whats-new') return whatsNew();
  if (view === 'admin') return serverAdmin();
  if (view === 'gallery') return galleryPage();
  if (view === 'guide') return guidePage();
  if (view === 'recipes') return recipesPage();
  if (view) return heading('Tool unavailable', 'Browse the tools that are available in this LocalKit build.') + '<a class="button primary-button" href="#/browse">Browse tools</a>';
  return home();
}
// Adds to a page what is read or asked for after it is drawn.
function fillPage(view) {
  if (view === 'gallery') hydrateLibrary();
  if (view === 'recipes') wireRecipesPage();
  fillDropPreview();
  pingServices();
  fillServerAdmin();
}
// Runs `draw`, which replaces the control that has the focus, and gives the focus to the control that took its
// place, or to the first one that matches `otherwise`. Chromium reports a change of a half-filled field that is taken
// away. Handlers of changes ignore it while `drawing`, because what the field belonged to may have changed.
let drawing = false;
function keepFocus(draw, otherwise = '#main') {
  const active = document.activeElement;
  if (!app.contains(active)) { draw(); return; }
  const kind = active.id ? '#' + CSS.escape(active.id) : active.dataset.action ? `[data-action="${active.dataset.action}"]` : active.dataset.star ? '[data-star]' : active.tagName + active.getAttributeNames().filter(name => name.startsWith('data-')).map(name => `[${name}]`).join('');
  const same = node => JSON.stringify([node.getAttribute('href'), node.dataset]);
  const at = [...app.querySelectorAll(kind)].indexOf(active), was = same(active);
  drawing = true;
  try { draw(); } finally { drawing = false; }
  if (active.isConnected) return;
  const nodes = [...app.querySelectorAll(kind)];
  // A page can hold the same control several times, such as a tool that is a favorite and used often.
  const away = node => Math.abs(nodes.indexOf(node) - at);
  const next = nodes.filter(node => same(node) === was).sort((a, b) => away(a) - away(b))[0] || nodes[Math.min(at, nodes.length - 1)];
  (next && !next.disabled ? next : document.querySelector(otherwise)).focus({ preventScroll: true });
}
// Draws a page without a tool again where it is. The menu and the windows around it stay as they are. `typed` also
// keeps what is filled in, for changes that another tab or another section of the page made.
function redraw({ typed = false } = {}) {
  // The address has changed already, so the next page is about to be drawn.
  if (location.hash !== shownAt) return;
  drawLater = false;
  const [view, arg] = currentRoute();
  const main = document.querySelector('#main');
  const controls = () => [...main.querySelectorAll('input:not([type="file"]), textarea, select')].map(control => [JSON.stringify([control.tagName, control.id, control.getAttribute('value'), control.dataset]), control]);
  closeRecipeResults();
  const before = new Map(typed ? controls().map(([name, control]) => [name, { control, value: control.value, checked: control.checked, from: control.selectionStart, to: control.selectionEnd }]) : []);
  keepFocus(() => {
    const fresh = document.createElement('template');
    fresh.innerHTML = pageMarkup(view, arg);
    if (typed) updateChildren(main, fresh.content); else main.replaceChildren(fresh.content);
    for (const [name, control] of typed ? controls() : []) {
      const was = before.get(name);
      if (!was || was.control === control) continue;
      Object.assign(control, { value: was.value, checked: was.checked });
      if (was.from != null) control.setSelectionRange(was.from, was.to);
    }
    const filter = main.querySelector('#catalog-filter');
    if (filter?.value) filterListing(filter.value);
  });
  // The title names a collection only as long as it exists.
  const title = pageTitle(view, arg);
  if (view) document.title = title + ' · LocalKit';
  document.querySelector('.breadcrumb span').textContent = title;
  main.setAttribute('aria-label', title);
  fillPage(view);
}
// A file that is being renamed or an open window on the page is not interrupted. The page is drawn after that.
let drawLater = false;
function drawWhenFree() {
  if (document.querySelector('#main :is(dialog[open], [data-lib-rename-input])')) drawLater = true;
  else redraw({ typed: true });
}
const drawNow = () => { if (drawLater) drawWhenFree(); };
app.addEventListener('close', drawNow, true);
function emptyFields(selector) {
  for (const field of document.querySelectorAll(selector)) {
    if (field.matches('select')) field.selectedIndex = 0;
    else field.value = '';
  }
}
// Gives `now` the content of `next`. What is the same in both is left alone, with the focus and what is typed there.
function updateChildren(now, next) {
  const wanted = [...next.childNodes];
  wanted.forEach((node, at) => {
    const old = now.childNodes[at];
    if (!old) now.append(node);
    else if (old.isEqualNode(node)) return;
    else if (old instanceof Element && old.cloneNode().isEqualNode(node.cloneNode())) updateChildren(old, node);
    else old.replaceWith(node);
  });
  while (now.childNodes.length > wanted.length) now.lastChild.remove();
}
// Brings parts of the page up to date with `html`.
function refreshParts(html, parts) {
  const fresh = document.createElement('template');
  fresh.innerHTML = html;
  for (const part of parts) {
    const now = document.querySelector(part);
    if (now) updateChildren(now, fresh.content.querySelector(part));
  }
  return fresh.content;
}
const dropRulesText = () => (state.prefs.dropRules || []).map(rule => `${rule.ext}=${rule.tool}`).join('\n');
// Settings are never drawn again as a whole, so what is typed or chosen there stays.
function refreshSettings(otherwise) {
  if (currentRoute()[0] !== 'settings') return;
  const rules = document.querySelector('[data-drop-rules]');
  const rulesSaved = rules && rules.value === rules.defaultValue;
  keepFocus(() => {
    const fresh = refreshParts(settings(), ['[data-watch-status]', '[data-watch-rules]', '[data-services]', '[data-custom-list]', '[data-drop-rules]', '[data-blocked="notify"]', '[data-blocked="wakeLock"]']);
    for (const control of document.querySelectorAll('[data-preference]')) {
      const { value, checked, disabled } = fresh.querySelector(`[data-preference="${control.dataset.preference}"]`);
      if (control.type !== 'checkbox') control.value = value;
      Object.assign(control, { checked, disabled });
    }
    // Once something was typed in it, a text area no longer follows its default text.
    if (rulesSaved) rules.value = rules.defaultValue;
  }, otherwise);
}
function routeChain() {
  const params = currentRoute()[3];
  return (params?.has('chain') ? params.get('chain').split(',') : [params?.get('second')]).map(currentId).filter(id => byID.has(id));
}
let openRoute = null;
// The values of a link stay in the address, for a reload or a bookmark, until the user changes something. After that
// they would replace what the user typed.
function dropLinkValues() {
  const [view, id, values, params] = currentRoute();
  if (view !== 'tool' || !values) return;
  params.delete('d');
  const rest = String(params);
  history.replaceState(history.state, '', toolHref(id) + (rest ? '?' + rest : ''));
  openRoute.values = null;
}
function openPane(item, root, pending) {
  const pane = {
    index: panes.length, item, root, form: null, result: null, runID: 0, controller: null, urls: new Set(), output: null,
    // The draft belongs to the first pane of a tool, in case the tool is used twice in a chain.
    hasDraft: panes.every(open => open.item.id !== item.id), secretInput: Boolean(pending?.secret), secretText: false,
    outdated: '', cleanup: null, closed: false, refocus: false, fed: 0, pipeline: item.run && pending?.pipeline || null,
  };
  panes.push(pane);
  Object.assign(pane, item.run ? wireForm(pane, pending) : wireWidget(pane, pending?.files));
  return pane;
}
function addPane(id, nextId) {
  const root = document.createElement('section');
  root.className = 'second-tool';
  root.dataset.pane = panes.length;
  if (panes.length === 1) root.id = 'second-tool';
  root.innerHTML = paneMarkup(byID.get(id), panes.length, nextId);
  document.querySelector('#main').append(root);
  return openPane(byID.get(id), root, null);
}
function closePane(pane) {
  pane.save?.();
  pane.stop?.();
  pane.closed = true;
  pane.controller?.abort();
  pane.cleanup?.();
  revokeURLs(pane.urls);
}
function closePanes(from) {
  for (const pane of panes.splice(from)) { closePane(pane); pane.root.remove(); }
}
function resetPane(pane) {
  pane.end?.('stopped');
  pane.stop?.();
  closePane(pane);
  if (pane.hasDraft) save('draft:' + pane.item.id, null);
  const following = panes.splice(pane.index);
  pane.root.innerHTML = paneMarkup(pane.item, pane.index, following[1]?.item.id);
  if (pane.index === 0) dropLinkValues();
  const fresh = openPane(pane.item, pane.root, pane.pipeline && { pipeline: { ...pane.pipeline, given: null } });
  panes.push(...following.slice(1));
  markOutdated(pane.index + 1, `${pane.item.name} was reset. This result is for earlier input.`);
  fillDropPreview();
  fresh.start?.();
  pane.root.querySelector('[data-action="reset-tool"]')?.focus({ preventScroll: true });
}
function chainHref(ids) {
  const params = [openRoute.popout && 'popout=1', ids.length && 'chain=' + ids.map(id => encodeURIComponent(id)).join(',')].filter(Boolean);
  return toolHref(panes[0].item.id) + (params.length ? '?' + params.join('&') : '');
}
// Adds and removes tools behind the first one without touching the tools that stay, so their files and results
// remain. Returns false if the address now names something else and the page has to be drawn again.
let chosenPane = 0;
function updateChain() {
  const [view, id, values, params] = currentRoute();
  const chosen = chosenPane;
  chosenPane = 0;
  if (view !== 'tool' || !panes.length || state.pending || id !== openRoute.id || values && values !== openRoute.values || (params.get('popout') === '1') !== openRoute.popout) return false;
  const chain = routeChain();
  const open = panes.slice(1).map(pane => pane.item.id);
  let same = 0;
  while (same < chain.length && chain[same] === open[same]) same++;
  const focusLost = panes.slice(same + 1).some(pane => pane.root.contains(document.activeElement));
  closePanes(same + 1);
  const added = chain.slice(same).map((next, index) => addPane(next, chain[same + index + 1]));
  for (const pane of panes) {
    const next = chain[pane.index] || '';
    const select = pane.root.querySelector('[data-send-output]');
    if (!select) continue;
    if (![...select.options].some(option => option.value === next)) select.insertAdjacentHTML('beforeend', receiverOptions(next));
    select.value = next;
    pane.root.querySelector('[data-action="save-chain-recipe"]').hidden = !next;
  }
  if (focusLost) panes[same].root.querySelector('[data-send-output]')?.focus();
  if (dropState) dropState.route = location.hash;
  for (const pane of added) pane.start?.();
  if (added.length && panes[same].output) feedNextPane(panes[same], { added: true });
  if (chosen && panes[chosen]) requestAnimationFrame(() => panes[chosen]?.root.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  return true;
}
function notifyFinished(item) {
  const title = `LocalKit: ${item.name} finished`;
  const options = { body: 'Open LocalKit to see the result.', tag: 'localkit-' + item.id };
  try {
    const note = new Notification(title, options);
    note.onclick = () => { window.focus(); note.close(); };
  } catch { navigator.serviceWorker?.ready.then(worker => worker.showNotification(title, options)).catch(() => {}); /* Android only shows them this way. */ }
}
// `keep` leaves the chosen preset in the list.
function refreshPresets(id, keep = false) {
  for (const pane of panes) {
    if (pane.item.id !== id) continue;
    const select = pane.root.querySelector('#preset-select');
    if (!select) continue;
    const chosen = select.value;
    select.innerHTML = presetOptions(pane.item);
    if (keep && Object.hasOwn(state.presets[id] || {}, chosen)) select.value = chosen;
    pane.root.querySelector('[data-action="delete-preset"]').disabled = select.options.length < 2;
  }
}
// Labels of the filled-in fields that are not stored, for telling the user.
const omittedSecrets = pane => pane.item.fields.filter(field => notStored(pane, field) && ![undefined, '', field.value].includes(controlOf(pane.form, field.id)?.value)).map(field => field.label);
// Names what a preset or link leaves out, or returns undefined.
const leftOut = (what, labels, file) => labels.length ? `${what} without: ${[...labels, ...(file ? [`text of ${file.name}`] : [])].join(', ')}.` : file ? `${what} without the text of ${file.name}.` : undefined;
function navigate(id, payload = {}) {
  if (!byID.has(id)) id = 'file-inspector';
  state.pending?.onEnd?.('left'); // It never got to its tool.
  state.pending = { ...payload, id };
  if (location.hash === toolHref(id)) openPage();
  else location.hash = toolHref(id);
}
// Goes through the steps of a recipe on their own pages. The first step waits for the user, or runs at once with the
// given files; each further step opens with the result of the one before it and runs. The recipe belongs to the opened
// tool and ends when the user opens another one. Returns false if there is nothing to open.
function startPipeline(recipe, { files, dropCandidates } = {}) {
  const steps = recipeStepsOf(recipe);
  if (!byID.get(steps[0]?.id)?.run) { toast(`The first tool of ${recipe.title} is not in this LocalKit build.`); return false; }
  navigate(steps[0].id, { pipeline: { title: recipe.title, steps, index: 0, given: files ? { files } : null }, dropCandidates });
  return true;
}
// Opens the tool of the next step. Returns false after the last one.
function nextStep(pane, given) {
  const { pipeline, stepNote } = pane, index = pipeline.index + 1, step = pipeline.steps[index];
  const tell = message => toast(stepNote ? `${message}. ${stepNote}` : message);
  pane.stepNote = '';
  if (!step) { tell(`Recipe finished: ${pipeline.title}`); return false; }
  const item = byID.get(step.id);
  if (!item?.run) { toast(`The recipe ends here: step ${index + 1} (${step.id}) is not a runnable tool.`); return false; }
  navigate(step.id, { pipeline: { ...pipeline, index, given }, secret: holdsSecret(pane) });
  tell(`Next: ${item.name}`);
  return true;
}
function pipelineBar({ pipeline: { title, steps, index }, item }) {
  const next = steps[index + 1], name = byID.get(next?.id)?.name || next?.id;
  const bar = document.createElement('div');
  bar.className = 'drop-banner pipeline-bar';
  bar.innerHTML = `${icon('layers', 16)}<span>Recipe <strong>${esc(title)}</strong>, step ${index + 1} of ${steps.length}. ${next ? `Press ${esc(item.action || 'Run tool')} to pass the result on to ${esc(name)}.` : 'This is the last step.'}</span><button type="button" class="button secondary-button" data-leave-recipe>Leave recipe</button>`;
  return bar;
}
const catalogOrder = new Map(catalog.map((entry, index) => [entry.id, index]));
const router = once(() => fileRouter(catalog, aliases));
// What the content of a file shows about its type. Learned once, before a file is routed.
const typesOf = file => sniffedExts.get(file) || [];
// What a file is, for places that go by its type. A text can have the type of a film: Chromium gives one to some .ts files.
const shownType = file => typeOf(file, typesOf(file)) || (typesOf(file).includes('txt') ? 'text/plain' : '');
async function learnTypes(file) { if (!sniffedExts.has(file)) sniffedExts.set(file, await typesInFile(file)); }
const learnAll = files => Promise.all([...files].map(learnTypes));
// How well a field takes a file, 0 if it does not. place() uses the field that fits best.
const fieldAccepts = (field, file) => fieldFit(field, file, typesOf(file));
// What the browser says about a number on the page of a tool, or ''.
function numberProblem(field, value) {
  const box = document.createElement('div');
  box.innerHTML = `<input type="number" ${numberLimits(field)} value="${esc(field.value ?? '')}">`;
  const input = box.firstChild;
  input.value = value;
  return input.validationMessage;
}
const dropCandidates = files => router().candidates(files, { rules: state.prefs.dropRules, defaults: state.prefs.defaultTools, usage: state.usage, typesOf });
async function intake(input) {
  const files = Array.from(input || []);
  if (!files.length) return;
  onboardDone('drop');
  await learnAll(files);
  const candidates = dropCandidates(files);
  navigate(candidates[0] || 'file-inspector', { files, dropCandidates: candidates });
}
// One channel for sending and listening: a page does not hear what it sends itself. A tab that takes files says so.
let fileChannel = null;
const taken = new Map();
try {
  fileChannel = new BroadcastChannel('localkit-files');
  fileChannel.addEventListener('message', ({ data }) => {
    if (taken.has(data?.taken)) taken.set(data.taken, taken.get(data.taken) + 1);
    if (!data?.files?.length) return;
    if (data.id) fileChannel.postMessage({ taken: data.id });
    void intake(data.files);
  });
} catch { /* BroadcastChannel unavailable */ }
async function sendToTabs(files) {
  const id = crypto.getRandomValues(new Uint32Array(2)).join('-');
  try { fileChannel.postMessage({ files, id }); } catch { toast('Could not send the file to other tabs.'); return; }
  taken.set(id, 0);
  await new Promise(resolve => setTimeout(resolve, 600));
  const tabs = taken.get(id);
  taken.delete(id);
  toast(tabs ? `Sent to ${tabs === 1 ? 'another LocalKit tab' : `${tabs} other LocalKit tabs`}.` : 'No other LocalKit tab has answered. Open one in this browser, then send again.');
}
// `work` is aborted when watching ends, also while the folder or one of its files is still being read.
const watchState = { handle: null, watcher: null, work: null, release: null, queued: null, other: false, waiting: '', done: [] };
const watchRuleFor = file => router().matching(file, typesOf(file), (state.prefs.watchRules || []).filter(rule => rule.ext).map(rule => [String(rule.ext).toLowerCase().replace(/^\./, ''), rule.action || 'drop']));
const watchStatus = () => watchState.handle ? `watching "${esc(watchState.handle.name)}"${watchState.waiting ? `, ${watchState.waiting}` : ''}`
  : watchState.other ? 'another LocalKit tab is watching' : state.prefs.watchName ? `"${esc(state.prefs.watchName)}" saved, use Pick folder to resume` : 'not watching';
function showWatchStatus() {
  const line = document.querySelector('[data-watch-status]');
  if (line) line.innerHTML = watchStatus();
}
const namesOf = files => files.length === 1 ? files[0].name : files.length <= 3 ? files.map(file => file.name).join(', ') : `${files.slice(0, 2).map(file => file.name).join(', ')} and ${files.length - 2} more`;
// The last time the user did something on the page that is open.
let lastTouched = 0;
for (const type of ['pointerdown', 'keydown', 'input']) document.addEventListener(type, event => { if (event.isTrusted) lastTouched = Date.now(); }, true);
// The text boxes in Settings that the user has typed into, by their data attribute. LocalKit fills in others itself.
const typedHere = new Set();
document.addEventListener('input', event => { const name = event.target.getAttributeNames?.().find(attribute => attribute.startsWith('data-')); if (name) typedHere.add(name); }, true);
window.addEventListener('hashchange', () => typedHere.clear());
// Whether opening another tool now would interrupt the user or lose what is on the page.
function pageInUse() {
  const [view] = currentRoute();
  if (layerOpen() || recipeRun?.running || watchRecipe || panes.some(pane => pane.form?.hasAttribute('aria-busy'))) return true;
  if (Date.now() - lastTouched < 30000 && document.activeElement?.matches('#main :is(input:not([type=checkbox], [type=file]), textarea)')) return true;
  if (view === 'settings') return [...typedHere].some(name => {
    const node = document.querySelector(`.settings-list :is(input, textarea)[${name}]`);
    return node && node.value !== node.defaultValue;
  });
  if (view === 'gallery') return Boolean(document.querySelector('[data-lib-rename-input]'));
  return view === 'tool' && Boolean(panes[0]?.item.widget) || ['tool', 'recipes'].includes(view) && Date.now() - lastTouched < 30000;
}
let watchRecipe = false;
// Ends the list of files that were processed one after another. Returns the names of those that failed, and why.
function endBatch() {
  const failed = watchState.done.filter(entry => entry.failed), reasons = failed.filter(entry => entry.reason).slice(0, 3);
  watchState.done = [];
  if (!failed.length) return '';
  const why = reasons.map(({ name, reason }) => `${failed.length > 1 ? ` ${name}:` : ''} ${reason.length > 200 ? reason.slice(0, 200) + '…' : reason.replace(/[^.!?]$/, '$&.')}`);
  return ` Failed: ${failed.map(entry => entry.name).join(', ')}.${why.join('')}`;
}
function reportBatch() {
  const count = watchState.done.length, good = watchState.done.filter(entry => !entry.failed).length;
  const kept = state.prefs.keepResults !== false && !watchState.done.some(entry => entry.secret), failed = endBatch();
  if (failed) toast(`Watch: ${good} of ${count} files processed.${failed}`, 15000);
  else if (count > 1) toast(`Watch: ${count} files processed.${kept ? ' The results are in Your Files.' : ''}`);
}
// Opens one waiting file at a time, so that its tool can finish. Files without a rule are opened together, as if they
// had been dropped together, after all others.
async function openWatched(files, signal) {
  await learnAll(files);
  if (signal.aborted) return { done: [] };
  const planned = files.map(file => {
    const [, kind, id] = (watchRuleFor(file) || '').match(/^(recipe|tool):(.*)$/) || [];
    const recipe = kind === 'recipe' && allPipelines().find(entry => entry.id === id), steps = recipe ? recipeStepsOf(recipe) : [];
    return { file, recipe: steps.length && steps.every(step => byID.get(step.id)?.run) ? recipe : null, tool: kind === 'tool' && byID.get(id)?.run ? id : null };
  });
  const next = planned.find(entry => entry.recipe || entry.tool);
  if (!next) {
    const failed = endBatch();
    toast(`Watch: ${namesOf(files)} opened in the matching tool${failed && '.' + failed}`, failed ? 15000 : undefined);
    await intake(files);
    return { done: files };
  }
  const { file, recipe, tool } = next, more = files.length > 1 ? ` (${files.length - 1} more waiting)` : '';
  toast(`Watch: ${file.name} → ${recipe ? recipe.title : byID.get(tool).name}${more}`);
  const { outcome, ...details } = recipe ? await watchedRecipe(recipe, file, signal) : await new Promise(resolve => navigate(tool, { files: [file], autoRun: true, dropCandidates: dropCandidates([file]), onEnd: (outcome, reason) => resolve({ outcome, reason, secret: holdsSecret(panes[0]) }) }));
  // The user went to another page while the tool was running.
  if (outcome === 'left') return { done: [], failed: [file] };
  if (signal.aborted) return { done: [] };
  // A file that the user stopped has neither failed nor been processed.
  if (outcome !== 'stopped') watchState.done.push({ name: file.name, failed: outcome === 'failed', ...details });
  return { done: [file] };
}
// Runs a whole recipe and then shows its result in its last tool.
async function watchedRecipe(recipe, file, signal) {
  watchRecipe = true;
  try {
    const ready = await withSecrets(recipe);
    if (!ready) { toast(`Watch: ${file.name} was not processed, because the recipe was cancelled.`); return { outcome: 'stopped' }; }
    const output = await runSteps(recipeStepsOf(ready), { files: [file] }, { find: id => byID.get(id), accepts: fieldAccepts, passOn: handedOver, signal, check: numberProblem, left: message => toast(`Watch: ${message}`) });
    const steps = recipeStepsOf(ready).map(step => byID.get(step.id)), secret = steps.some(item => item.secret) || output?.secret;
    if (!secret) recordGallery({ item: steps.at(-1) }, output);
    watchRecipe = false;
    // The recipe ran in the background, so the user may have begun something else.
    if (pageInUse() && !secret && state.prefs.keepResults !== false) toast(`Watch: ${recipe.title} has finished with ${file.name}. The result is in Your Files.`);
    else navigate(steps.at(-1).id, { output, secret });
    return { outcome: 'done', secret };
  } catch (error) {
    if (signal.aborted) return { outcome: 'stopped' };
    const reason = explainStep(error);
    toast(`Watch: ${file.name}: ${reason}`, 8000);
    return { outcome: 'failed', reason };
  } finally { watchRecipe = false; }
}
function stopWatching() {
  watchState.work?.abort();
  watchState.watcher?.stop();
  watchState.release?.();
  watchState.queued?.abort();
  Object.assign(watchState, { handle: null, watcher: null, work: null, release: null, queued: null, other: false, waiting: '', done: [] });
}
// Only one tab watches, so that a file is not processed twice. The tab in which the user picks a folder takes over.
async function startWatching(handle, picked = true) {
  stopWatching();
  watchState.work = new AbortController();
  const { signal } = watchState.work;
  if (navigator.locks) {
    await new Promise(granted => {
      if (!picked) watchState.queued = new AbortController();
      const held = () => signal.aborted ? granted() : new Promise(release => { Object.assign(watchState, { release, queued: null, other: false }); granted(); });
      navigator.locks.request('localkit-watch-folder', picked ? { steal: true } : { signal: watchState.queued.signal }, held).catch(async () => {
        if (watchState.handle !== handle) return;
        stopWatching();
        watchState.other = Boolean(await watchIdb('get').catch(() => null));
        showWatchStatus();
      });
      if (!picked) navigator.locks.query().then(({ held: locks }) => { if (watchState.queued) { watchState.other = locks.some(lock => lock.name === 'localkit-watch-folder'); showWatchStatus(); } });
    });
    // Another tab may have chosen another folder or stopped in the meantime.
    if (!picked) handle = await watchIdb('get').catch(() => null);
    if (signal.aborted) return;
    if (!handle) { stopWatching(); showWatchStatus(); return; }
  }
  watchState.handle = handle;
  changePrefs({ watchName: handle.name }, true);
  try {
    const watcher = await watchFolder(handle, {
      open: files => openWatched(files, signal),
      mayOpen: () => {
        if (pageInUse()) return false;
        if (watchState.waiting) { watchState.waiting = ''; showWatchStatus(); }
        return true;
      },
      onWait(files) {
        const waiting = `${files.length} file${files.length === 1 ? '' : 's'} waiting`;
        if (waiting === watchState.waiting) return;
        watchState.waiting = waiting;
        showWatchStatus();
        toast(`Watch: ${namesOf(files)} ${files.length === 1 ? 'waits' : 'wait'} until you are done on this page.`, 8000);
      },
      onSkip: names => toast(`Watch: ${names.join(', ')} not processed, because the page was left each time the tool ran. Open ${names.length === 1 ? 'it' : 'them'} yourself.${watchState.watcher?.waiting ? '' : endBatch()}`, 12000),
      onEnd: reportBatch,
      onLost() { stopWatching(); showWatchStatus(); toast(`The folder "${handle.name}" can no longer be read, so it is not watched any more.`, 8000); },
    });
    // The user pressed Stop or picked another folder while this one was read for the first time.
    if (signal.aborted) { watcher.stop(); return; }
    watchState.watcher = watcher;
  } catch {
    if (signal.aborted) return;
    stopWatching();
    toast(`The folder "${handle.name}" could not be read.`);
  }
  if (watchState.handle && picked) toast(`Watching folder "${handle.name}".`);
  refreshSettings();
}
function watchDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('localkit-handles', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('handles');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function watchIdb(action, value) {
  const db = await watchDb();
  return new Promise((resolve, reject) => {
    const store = db.transaction('handles', action === 'get' ? 'readonly' : 'readwrite').objectStore('handles');
    const request = action === 'set' ? store.put(value, 'watch-folder') : action === 'delete' ? store.delete('watch-folder') : store.get('watch-folder');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
// Files that savedCopy() gave to a tool, each with the name of its stored copy.
const reopened = new WeakMap();
// Lists the files at once and notes each copy when it is written. Every way of clearing takes the rows out of the stored
// list, here or in another tab, so a file that is no longer in it stays away and its copy is deleted.
async function remember(files, item) {
  if (!state.prefs.remember || !files.length) return;
  // More would leave the list again at once, after their copies were written for nothing.
  const before = rowsOf('recent'), chosen = files.slice(-RECENT_LIMIT), written = [];
  const idOf = file => [file.name, file.size, file.lastModified].join('~');
  const rows = chosen.map(file => {
    const id = idOf(file), old = before.find(row => row.id === id && row.saved);
    return { id, name: file.name, size: file.size, type: file.type, lastModified: file.lastModified, time: Date.now(), saved: Boolean(old), tool: item.id, ...(old && { copy: copyName(old) }) };
  });
  const listed = [...new Map([...before, ...rows].map(row => [row.id, row])).values()].sort((a, b) => b.time - a.time).slice(0, RECENT_LIMIT);
  if (!save('recent', listed)) return;
  state.recent = listed;
  // The user may have gone there already.
  showStored('recent');
  for (const file of chosen) {
    if (file.size > (navigator.storage?.getDirectory ? 200 : 25) * 1024 ** 2) continue;
    const id = idOf(file), wanted = () => state.prefs.copies && rowsOf('recent').some(row => row.id === id);
    if (!wanted()) continue;
    const known = reopened.get(file), there = known && await cachedFile('get', known).catch(() => null);
    const copy = there ? known : storedName('recent', id);
    try { if (!there) await cachedFile('put', copy, file); }
    catch { toast('This browser could not save a file copy.'); continue; }
    written.push({ saved: true, copy });
    if (!wanted()) continue;
    const noted = rowsOf('recent').map(row => row.id === id ? { ...row, saved: true, copy } : row);
    if (save('recent', noted)) state.recent = noted;
  }
  if (written.length) showStored('recent');
  await releaseCopies([...before, ...written]);
}
// The saved copy of a recent file under its own name, type and date, or null when it is gone.
async function savedCopy(row) {
  const copy = row.saved && await fileCopy(copyName(row)).catch(() => null);
  if (!copy || (!copy.size && row.size)) return null;
  // Version 1.1.0 kept the date only at the end of the id.
  const file = new File([copy], row.name, { type: row.type ?? copy.type, lastModified: row.lastModified ?? (Number(row.id.split('~').at(-1)) || Date.now()) });
  reopened.set(file, copyName(row));
  return file;
}

function resultURL(blob, urls = resultURLs) {
  const url = URL.createObjectURL(blob);
  urls.add(url);
  return url;
}
function revokeURLs(urls) {
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
}
const pinnedIn = pane => state.pinned?.pane === pane.index && state.pinned.tool === pane.item.id;
// Copy also offers the names of result files when there is nothing else to copy.
const copyableText = result => resultText(result) ?? (result?.files?.length && !result.html ? result.files.map(file => file.name).join('\n') : null);
const HISTORY_LIMIT = 8;
let historyID = 0;
// Whether two runs had the same input: the same values, and the same files in the same order.
const sameInput = (one, other) => Boolean(one && other) && Object.keys(other).every(id => one[id] === other[id]
  || Array.isArray(one[id]) && Array.isArray(other[id]) && one[id].length === other[id].length && one[id].every((file, index) => file === other[id][index]));
function rememberRun(pane, output, { durationMs, bytes, typed, values }) {
  const own = entry => entry.pane === pane.index && entry.tool === pane.item.id;
  const last = state.runHistory.find(own);
  // One entry for a stretch of typing, not one for every pause, also when Run ends it or repeats it later.
  if (last?.typed && (Date.now() - last.time < 10000 || sameInput(last.values, values))) state.runHistory.splice(state.runHistory.indexOf(last), 1);
  state.runHistory.unshift({ id: ++historyID, pane: pane.index, tool: pane.item.id, output, time: Date.now(), durationMs, bytes, typed, values });
  if (last) last.values = null; // Only the latest run is compared.
  let kept = 0;
  state.runHistory = state.runHistory.filter(entry => !own(entry) || ++kept <= HISTORY_LIMIT).slice(0, HISTORY_LIMIT * panes.length);
  renderRunHistory(pane);
}
function renderRunHistory(pane) {
  const section = pane.root.querySelector('#run-history');
  if (!section) return;
  const entries = state.runHistory.filter(entry => entry.tool === pane.item.id && entry.pane === pane.index);
  section.hidden = entries.length < 2;
  section.querySelector('.history-chips').innerHTML = entries.map(entry => `<button type="button" class="button secondary-button" data-run-history="${entry.id}" title="${entry.durationMs ? `${Math.round(entry.durationMs)} ms${entry.bytes ? ' · ' + size(entry.bytes) : ''}` : ''}">${new Date(entry.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}${entry.durationMs ? ` · ${Math.round(entry.durationMs)} ms` : ''}</button>`).join('');
}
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
async function recordLibraryFile({ blob, name, toolId, toolName }) {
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
async function recordGallery(pane, output) {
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
  fetch(href).then(async response => {
    // The size is known before the content is read.
    if (Number(response.headers.get('content-length')) > LIBRARY_MAX_BLOB) await response.body?.cancel();
    else await recordLibraryFile({ blob: await response.blob(), name, toolId: tool?.id || 'download', toolName: tool?.name || 'Download' });
  }).catch(() => {});
}
// Registered before every other click handler, so that shown documents cannot reach the app's actions.
for (const type of ['click', 'auxclick']) document.addEventListener(type, openShownLink, true);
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
  'social-suite': e => (e.mime || '').startsWith('image/'),
  // Only version 1.1.0 kept backups of a vault in Your Files.
  'vault-suite': e => /\.json$/i.test(e.name) && e.tool === 'vault-suite',
};
// What to say when a file is dropped that a Studio does not take.
const STUDIO_TAKES = {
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
function compatibleTools(entry) {
  const ids = new Set();
  for (const [toolId, test] of Object.entries(STUDIO_ACCEPTS)) if (test(entry)) ids.add(toolId);
  for (const type of [entry.mime, ...nameTypes(entry.name)]) for (const id of type ? router().toolsFor(type) : []) ids.add(id);
  ids.add('file-inspector');
  const studioIds = new Set(Object.keys(STUDIO_ACCEPTS));
  return [...ids].map(id => byID.get(id)).filter(Boolean).sort((a, b) => {
    const studioRank = tool => studioIds.has(tool.id) && STUDIO_ACCEPTS[tool.id](entry) ? 0 : 1;
    return (studioRank(a) - studioRank(b)) || (Number(state.favorites.includes(b.id)) - Number(state.favorites.includes(a.id))) || ((catalogOrder.get(a.id) ?? 0) - (catalogOrder.get(b.id) ?? 0));
  }).slice(0, 14);
}
// The tools that 'Send result to another tool' offers: favorites first, then the ones that fit best.
const offered = (ids, from) => {
  const list = [...new Set(ids)].filter(id => byID.has(id) && id !== from.id), isFavorite = id => state.favorites.includes(id);
  return [...list.filter(isFavorite), ...list.filter(id => !isFavorite(id))].slice(0, 14).map(id => byID.get(id));
};
// What a result hands to another tool. The content of its files says which field takes them.
async function handedOver(output) {
  const given = await handover(output);
  await learnAll(given.files);
  return given;
}
// The same, or null after saying that its files cannot be read.
async function passedOn(pane) {
  try { return await handedOver(pane.output); } catch (error) { toast(`The result cannot be passed on: ${explainFailure(error)}`, 8000); return null; }
}
function toolsForText(text, from) {
  const worksOn = ({ fields }) => fields && mainTextField(fields)?.type === 'textarea' && worksOnText(fields);
  return offered([...(detectKind(text)?.ids || []), ...catalog.filter(worksOn).map(tool => tool.id)], from);
}
async function toolsForFiles(files, from) {
  await learnAll(files);
  const several = files.length === 1 ? null : ['video-suite', 'audio-suite'];
  const studios = Object.keys(STUDIO_ACCEPTS).filter(id => canReceive(byID.get(id)) && (!several || several.includes(id)) && files.every(file => STUDIO_ACCEPTS[id]({ name: file.name, mime: shownType(file) })));
  return offered([...studios, ...dropCandidates(files)], from);
}
async function openLibraryEntry(entry, targetId) {
  // The row can leave the list, and its file with it, while the tool still uses the file.
  const blob = await libraryBlob(entry, fileCopy);
  if (!blob) {
    toast(!entry.blobId || await isFileGone(entry.blobId) ? 'That file is no longer stored. Re-run its tool to regenerate it.' : 'The browser cannot read that file on this page. Try again, or open LocalKit over localhost or HTTPS.');
    return;
  }
  const file = new File([blob], entry.name, { type: entry.mime || blob.type });
  await learnTypes(file);
  const target = targetId || defaultEditorFor({ ...entry, mime: shownType(file) });
  if (!target) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = entry.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
    return;
  }
  navigate(target, { files: [file] });
}
let libraryUrls = [];
function hydrateLibrary() {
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
      <button type="button" class="icon-button library-delete" data-action="lib-delete" data-id="${esc(entry.id)}" title="Delete file" aria-label="Delete ${esc(entry.name)}">${icon('trash', 16)}</button>
    </div>
  </article>`;
}
function galleryPage() {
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
function guidePage() {
  return heading('Self-host guide', 'Run LocalKit on your own network.') + `<div class="settings-list info-list">
    <section><div><h2>Run it</h2><p><code>npm install</code>, then <code>npm run build</code> and <code>node server.mjs</code>. The server listens on <code>PORT</code> (default 8318) and <code>HOST</code> (default 0.0.0.0). Set <code>HTTPS_PORT</code> (default 443), <code>TLS_CERT</code>, and <code>TLS_KEY</code> to serve HTTPS too, or put the same keys in a <code>.env</code> file next to server.mjs. Bind, ports, and uploaded certificates can also be changed live in Settings under Server &amp; HTTPS. While no password is set, a change from another device needs the setup code from the server log. Check <code>/healthz</code> and the Server admin page in the sidebar for build profile and cache status.</p></div>${icon('server')}</section>
    <section><div><h2>Slim builds</h2><p>Set <code>LOCALKIT_PROFILE=slim</code> before building to leave out the TeX, OCR, FFmpeg, DuckDB, and SQLite engines on low-power hosts. Tools that need one of them say so when they run.</p></div>${icon('zap')}</section>
    <section><div><h2>Profiles and data</h2><p>Everything user-specific (favorites, presets, history, file copies) lives in browser storage for this origin, scoped by profile. Keep serving the same origin to keep data, or export a profile backup from Settings and import it elsewhere. A backup can include up to ${size(BACKUP_FILES_LIMIT)} of stored files.</p></div>${icon('lock')}</section>
    <section><div><h2>Custom tools</h2><p>Tools you define run arbitrary JavaScript in the page, so they stay off unless the server starts with <code>LOCALKIT_ALLOW_CUSTOM_TOOLS=1</code>. Import definitions from the Custom tools section in Settings.</p></div>${icon('terminal')}</section>
    <section><div><h2>Offline and PWA</h2><p>On localhost or HTTPS, the browser keeps LocalKit for offline use: after the first visit it loads the app, the tools and the Studios in the background (about 25 MB, if there is enough free space). The large engines (TeX, OCR, FFmpeg, DuckDB, HEIC, AVIF) are kept once you have used them. You can install LocalKit as an app from the browser's menu. In browsers that support it, other apps can then share files, links and text to LocalKit.</p></div>${icon('download')}</section>
    <section><div><h2>Behind a proxy</h2><p>Put any reverse proxy in front of the Node server. Let it pass on the original Host header, and set <code>LOCALKIT_PASSWORD</code>, because LocalKit cannot tell visitors apart behind it. Prefer HTTPS or localhost origins when you need camera, microphone, serial, or clipboard APIs.</p></div>${icon('network')}</section>
  </div>`;
}
const SHOWN_ROWS = 500, SHOWN_COLUMNS = 200;
// Decides where a cell of a result table may break: not inside dates, numbers, codes and shortened words, but inside
// very long words, such as addresses, which would make the table endlessly wide.
function cellClass(cell) {
  const text = String(cell ?? '');
  if (/\S{30}/.test(text)) return ' class="long-word"';
  return text.length <= 30 && /[\p{Nd}…]/u.test(text) && !/\p{Lo}|\p{L}\S*\s.*\p{L}/u.test(text) ? ' class="unbroken"' : '';
}
// Adds a filter, a row count and sorting by column to a table. `data` holds the rows of a result table, of which the
// page shows the first 500, or fewer when they are wide, and of those the first 200 cells. Without it the table is part of a shown document and all its rows are on the page.
function enhanceTable(table, data) {
  if (!data && !table.tBodies[0]?.rows.length) return;
  const nodes = data ? null : [...table.tBodies].flatMap(part => [...part.rows]);
  const rows = data ? data.rows : nodes.map(row => [...row.cells].map(cell => cell.textContent));
  const body = table.tBodies[0];
  const tools = document.createElement('div');
  tools.className = 'table-tools';
  tools.innerHTML = '<input type="search" data-table-filter placeholder="Filter rows…" aria-label="Filter table rows"><span data-table-count></span>';
  const box = table.closest('.table-wrap');
  (data ? box : table).before(tools);
  const count = tools.querySelector('[data-table-count]');
  const note = document.createElement('p');
  note.className = 'muted';
  if (data) box.after(note);
  const width = data ? rows.reduce((most, row) => Math.max(most, row.length), data.headers.length) : 0, columns = Math.min(width, SHOWN_COLUMNS), limit = Math.min(SHOWN_ROWS, Math.floor((width > SHOWN_COLUMNS ? 20000 : 50000) / Math.max(1, columns)));
  let order = rows.map((_, i) => i), query = '', texts;
  function draw() {
    // Cells are kept apart by a line break, which nobody can type into the filter.
    if (query) texts ??= rows.map(row => row.map(cell => cell ?? '').join('\n').toLowerCase());
    const found = query ? order.filter(i => texts[i].includes(query)) : order;
    count.textContent = `${found.length} of ${rows.length} rows`;
    if (data) {
      body.innerHTML = found.slice(0, limit).map(i => `<tr>${rows[i].slice(0, SHOWN_COLUMNS).map(cell => `<td${cellClass(cell)}>${esc(cell)}</td>`).join('')}</tr>`).join('');
      const parts = [found.length > limit && `${limit} ${query ? 'matching ' : ''}rows`, width > columns && `${columns} of ${width.toLocaleString('en')} columns`].filter(Boolean);
      note.hidden = !parts.length;
      note.textContent = note.hidden ? '' : `Preview shows the first ${parts.join(' and the first ')}.`;
      box.scrollTop = 0;
    } else {
      const shown = new Set(found);
      nodes.forEach((row, i) => { row.hidden = !shown.has(i); });
    }
  }
  draw();
  // A screen reader hears the new count, not all the rows again.
  if (box) box.setAttribute('aria-live', 'off');
  tools.querySelector('input').addEventListener('input', event => {
    query = event.target.value.toLowerCase();
    draw();
  });
  const headings = [...table.querySelectorAll('thead th')];
  headings.forEach((cell, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sort-button';
    button.title = 'Sort by this column';
    // A heading with a link in it gets a button of its own beside the link.
    if (cell.querySelector('a, button, input')) button.setAttribute('aria-label', 'Sort by ' + cell.textContent.trim());
    else {
      if (!cell.textContent.trim()) button.setAttribute('aria-label', `Column ${index + 1}`);
      button.append(...cell.childNodes);
    }
    cell.append(button);
    cell.dataset.sortable = 'true';
    // Reached with a click anywhere in the heading, and with Enter or Space on the button.
    cell.addEventListener('click', event => {
      if (event.target.closest('a, input')) return;
      const descending = cell.getAttribute('aria-sort') === 'ascending';
      for (const other of headings) other.removeAttribute('aria-sort');
      cell.setAttribute('aria-sort', descending ? 'descending' : 'ascending');
      order = sortedIndexes(rows.map(row => row[index]), { descending, marks: data?.marks });
      if (nodes) body.append(...order.map(i => nodes[i]));
      draw();
    });
  });
}
function notesMarkup(result) {
  const { notes, skipped } = resultNotes(result);
  const shown = skipped.slice(0, 20);
  return notes.map(note => `<p class="result-note">${esc(note)}</p>`).join('') + (skipped.length
    ? `<div class="result-skipped"><p>${skipped.length === 1 ? 'One entry could not be read:' : `${skipped.length} entries could not be read:`}</p><ul>${shown.map(({ input, reason }) => `<li><code>${esc(input.length > 200 ? input.slice(0, 200) + '…' : input)}</code>${reason ? ` ${esc(reason)}` : ''}</li>`).join('')}</ul>${skipped.length > shown.length ? `<p>and ${skipped.length - shown.length} more</p>` : ''}</div>` : '');
}
// The part that reads dates loads for the first result that seems to hold one, so the button may appear a moment later.
async function offerCalendar(pane, text) {
  const button = pane.root.querySelector('.result-tools [data-action="ics-export"]');
  if (!button) return;
  const { output } = pane;
  let found = false;
  if (text && anyDate.test(text)) {
    loadsUnasked++;
    try { found = (await import('./shared/ics.js')).holdsDates(text); } catch { /* The result itself is there. */ }
    loadsUnasked--;
  }
  if (pane.output === output) button.hidden = !found;
}
function updateResultButtons(pane) {
  const text = resultText(pane.output);
  const files = pane.output?.files?.length || 0;
  const visible = {
    copy: text != null || copyableText(pane.output) != null, 'copy-rich': text != null, 'qr-result': text != null,
    'download-all': files > 1, 'save-folder': files > 1 && 'showDirectoryPicker' in window,
  };
  for (const [action, show] of Object.entries(visible)) {
    const button = pane.root.querySelector(`.result-tools [data-action="${action}"]`);
    if (button) button.hidden = !show;
  }
  offerCalendar(pane, text);
  const panel = pane.root.querySelector('#send-to-panel');
  if (panel) { panel.hidden = true; panel.innerHTML = ''; }
}
// Replaces a result with a message. `urgent` is for runs that the user started; it interrupts screen readers.
// `printed` is what the tool had to say before it failed.
function showProblem(pane, message, urgent, look = 'error', printed = '') {
  revokeURLs(pane.urls);
  pane.output = null;
  pane.result.innerHTML = `<p class="${look}" ${urgent ? 'role="alert"' : ''}>${esc(message)}</p>`;
  if (printed) {
    const text = document.createElement('pre');
    text.className = 'text-output';
    text.textContent = printed;
    pane.result.prepend(text);
  }
  showOutdated(pane);
  updateResultButtons(pane);
}
// The panes from `index` on show results or errors for input that has changed since. A tool that is still working gets
// the note when it is done. `rest` is the message for the panes after the first of them.
function markOutdated(index, message, rest = message) {
  for (const pane of panes.slice(index)) {
    pane.withdraw?.();
    const busy = Boolean(pane.form?.hasAttribute('aria-busy'));
    // Widgets and Studios have no result area.
    if (!pane.output && !pane.outdated && !busy && !pane.result?.querySelector(':scope > .error')) continue;
    pane.outdated = pane.index === index ? message : rest;
    if (!busy) showOutdated(pane);
  }
}
function showOutdated(pane) {
  pane.result.classList.toggle('outdated', Boolean(pane.outdated));
  let note = pane.result.querySelector('[data-outdated]');
  if (!pane.outdated) return note?.remove();
  if (!note) {
    note = document.createElement('p');
    note.className = 'result-note';
    note.dataset.outdated = '';
    pane.result.prepend(note);
  }
  if (note.textContent !== pane.outdated) note.textContent = pane.outdated;
}
// The result text can be edited. pane.output then holds the edited text, so that copying, passing on and all other
// actions use it, and files that held the same text get the new one. Returns a function that takes over the latest edits.
function followEdits(pane, box, original) {
  // Without pasted colours and fonts, where the browser offers that.
  try { box.contentEditable = 'plaintext-only'; } catch { /* Stays an ordinary editable box. */ }
  const text = String(original.text), files = original.files || [], sameText = new Set();
  let changed = false, compared = false, timer;
  async function compare() {
    compared = true;
    const length = new Blob([text]).size;
    for (const file of files) if (file.blob.size === length && await file.blob.text() === text) sameText.add(file);
    if (sameText.size && pane.output !== original) { changed = true; take(); }
  }
  function take() {
    clearTimeout(timer);
    if (!changed || !box.isConnected) return;
    changed = false;
    let edited = box.innerText;
    // Browsers keep a last line break only to give the caret a place.
    if (box.lastChild?.nodeName === 'BR' && edited.endsWith('\n')) edited = edited.slice(0, -1);
    const links = pane.result.querySelectorAll('.download-list a.download-link');
    pane.output = { ...original, text: edited, ...(files.length ? { files: files.map((file, i) => {
      if (!sameText.has(file)) return file;
      const blob = new Blob([edited], { type: file.blob.type }), before = links[i].getAttribute('href');
      URL.revokeObjectURL(before);
      pane.urls.delete(before);
      links[i].href = resultURL(blob, pane.urls);
      links[i].querySelector('small').textContent = size(blob.size);
      const picture = links[i].closest('.download-list > div').querySelector('img');
      if (picture) picture.src = links[i].href;
      return { ...file, blob };
    }) } : {}) };
    offerCalendar(pane, edited);
    void feedNextPane(pane);
  }
  box.addEventListener('focus', () => { if (!compared) void compare(); });
  box.addEventListener('input', () => {
    changed = true;
    if (!compared) void compare();
    clearTimeout(timer);
    timer = setTimeout(take, 400);
  });
  return take;
}
function showResult(pane, value) {
  const node = pane.result;
  revokeURLs(pane.urls);
  const result = typeof value === 'string' || typeof value === 'number' ? { text: String(value) } : value ?? {};
  pane.output = result;
  const pieces = [];
  pieces.push(notesMarkup(result));
  if (result.stats) pieces.push(`<dl class="stats">${Object.entries(result.stats).map(([key, val]) => `<div><dt>${esc(key)}</dt><dd>${esc(val)}</dd></div>`).join('')}</dl>`);
  if (result.swatches) pieces.push(`<div class="swatches">${result.swatches.map(value => /^#[0-9a-f]{3,8}$/i.test(value) ? `<button data-copy-value="${esc(value)}" class="swatch" style="--swatch:${esc(value)}">${esc(value)}</button>` : '').join('')}</div>`);
  if (result.canvas) pieces.push('<div class="canvas-output"></div>');
  if (result.chart) pieces.push('<canvas class="chart" width="720" height="340" aria-label="Chart of the result"></canvas>');
  if (result.html) pieces.push(`<div class="prose-preview shown-document">${result.html}</div>`);
  const live = result.preview instanceof Element ? result.preview : null, place = pieces.length;
  if (result.preview) pieces.push(live ? '<div data-live></div>' : '<iframe class="preview-frame" sandbox title="Local preview"></iframe>');
  if (result.table) {
    pieces.push(`<div class="table-wrap" data-result-table><table><thead><tr>${result.table.headers.slice(0, SHOWN_COLUMNS).map(cell => `<th${cellClass(cell)}>${esc(cell)}</th>`).join('')}</tr></thead><tbody></tbody></table></div>`);
  }
  if (result.tree !== undefined) pieces.push('<div class="tree" data-result-tree></div>');
  if (result.diff) pieces.push(`<pre class="diff-output">${result.diff.map(part => `<span class="${part.added ? 'added' : part.removed ? 'removed' : ''}">${esc(part.value)}</span>`).join('')}</pre>`);
  if (result.text != null) pieces.push(`<pre class="text-output" role="textbox" aria-multiline="true" contenteditable="true" spellcheck="false" aria-label="Result text. You can edit this copy before copying or downloading.">${esc(result.text)}</pre>`);
  if (result.files?.length) pieces.push(`<div class="download-list">${result.files.map((file, index) => {
    const url = resultURL(file.blob, pane.urls);
    const filename = esc(file.name);
    const preview = file.blob.type.startsWith('image/') ? `<img src="${url}" alt="${filename}" loading="lazy">`
      : file.blob.type.startsWith('audio/') ? `<audio src="${url}" controls></audio>`
      : file.blob.type.startsWith('video/') ? `<video src="${url}" controls playsinline></video>` : '';
    const saveBack = 'showSaveFilePicker' in window ? `<button type="button" class="button secondary-button" data-action="save-back" data-save-index="${index}">Save to file…</button>` : '';
    return `<div>${preview}<div class="download-row"><a class="button secondary-button download-link" data-no-library download="${filename}" href="${url}">${icon('download', 17)} <span>${filename}</span><small>${size(file.blob.size)}</small></a>${saveBack}</div></div>`;
  }).join('')}</div>`);
  const pinned = pinnedIn(pane) ? state.pinned : null;
  if (pinned && resultText(result) != null) pieces.push('<div id="pinned-diff"></div>');
  if (live?.parentNode === node) {
    // Browsers load a frame again when it is moved, so the rest is put around it.
    for (const other of [...node.childNodes]) if (other !== live) other.remove();
    live.insertAdjacentHTML('beforebegin', pieces.slice(0, place).join(''));
    live.insertAdjacentHTML('afterend', pieces.slice(place + 1).join(''));
  } else {
    node.innerHTML = pieces.join('') || '<p class="result-note">No output.</p>';
    if (live) node.querySelector('[data-live]').replaceWith(live);
  }
  const textNode = node.querySelector('.text-output');
  if (textNode) textNode.textContent = String(result.text);
  if (result.canvas) node.querySelector('.canvas-output').append(result.canvas);
  if (result.table) enhanceTable(node.querySelector('[data-result-table] table'), result.table);
  else if (result.html && node.querySelector('.shown-document table')) enhanceTable(node.querySelector('.shown-document table'));
  if (result.tree !== undefined) showTree(node.querySelector('[data-result-tree]'), result.tree);
  pane.takeEdits = textNode ? followEdits(pane, textNode, result) : null;
  if (result.chart) drawChart(node.querySelector('canvas'), result.chart);
  if (result.preview && !live) node.querySelector('iframe').srcdoc = result.preview;
  result.follow?.(text => {
    if (pane.output !== result) return;
    result.text = text;
    let shown = node.querySelector('.text-output');
    if (!shown) {
      shown = document.createElement('pre');
      shown.className = 'text-output';
      live.after(shown);
    }
    shown.textContent = text;
    updateResultButtons(pane);
  });
  showOutdated(pane);
  updateResultButtons(pane);
  const copyable = resultText(result);
  if (pinned && copyable != null && pinned.text !== copyable) {
    const host = node.querySelector('#pinned-diff');
    // Long results that have little in common would keep the page busy for minutes.
    diffTextLines(pinned.text, copyable, { timeout: 2000 }).then(parts => {
      if (!host?.isConnected) return;
      if (!parts) host.innerHTML = '<p class="result-note">This result differs too much from the pinned one to list the changes.</p>';
      else host.innerHTML = `<details><summary>Changes since pinned ${esc(pinned.tool)} run</summary><pre class="diff-output">${parts.map(part => `<span class="${part.added ? 'added' : part.removed ? 'removed' : ''}">${esc(part.value)}</span>`).join('')}</pre></details>`;
    }).catch(error => {
      const problem = loadProblem(error);
      if (problem && host?.isConnected) host.innerHTML = `<p class="result-note">The changes since the pinned result are not listed. ${esc(problem)}</p>`;
    });
  }
}
const TREE_STEP = 250;
// The markup of a JSON value as nested lists. Long lists and deep levels end in a button, and `more` receives what is
// behind each of them.
function tree(value, more, name = 'Root', depth = 0, path = '$') {
  const key = `<b data-path="${esc(path)}" title="Copy JSONPath">${esc(name)}</b><button type="button" class="copy-path" data-path="${esc(path)}" aria-label="Copy the path ${esc(path)}" title="Copy JSONPath"></button>`;
  if (!isNested(value)) return `<div>${key} ${esc(stringifyJSON(value))}</div>`;
  const entries = Object.entries(value), isArray = Array.isArray(value);
  const list = { entries, isArray, path, from: 0, depth: depth + 1 };
  return `<details ${depth < 2 ? 'open' : ''}><summary>${key} ${isArray ? 'Array' : 'Object'} · ${entries.length}</summary>${depth < 10 ? treeEntries(list, more) : moreEntries({ ...list, depth: 0 }, more)}</details>`;
}
function treeEntries({ entries, isArray, path, from, depth }, more) {
  const childPath = key => isArray ? `${path}[${key}]` : /^[A-Za-z_$][\w$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
  return entries.slice(from, from + TREE_STEP).map(([key, child]) => tree(child, more, key, depth, childPath(key))).join('') + moreEntries({ entries, isArray, path, from: from + TREE_STEP, depth }, more);
}
function moreEntries(list, more) {
  const { entries, isArray, from } = list, left = entries.length - from, kind = isArray ? ['item', 'items'] : ['key', 'keys'];
  if (left <= 0) return '';
  const next = Math.min(left, TREE_STEP);
  return `<div class="tree-more">${from ? `${left} more ${kind[left === 1 ? 0 : 1]} not shown. ` : ''}<button type="button" class="text-button" data-tree-more="${more.push(list) - 1}">Show ${from && next < left ? 'the next ' : ''}${next} ${kind[next === 1 ? 0 : 1]}</button></div>`;
}
function showTree(box, value) {
  const more = [];
  box.innerHTML = tree(value, more);
  box.addEventListener('click', event => {
    const button = event.target.closest('[data-tree-more]');
    if (!button) return;
    const row = button.parentElement, part = document.createElement('template');
    part.innerHTML = treeEntries(more[button.dataset.treeMore], more);
    const first = part.content.firstElementChild;
    row.replaceWith(part.content);
    (first.matches('details') ? first.firstElementChild : first.querySelector('button')).focus({ preventScroll: true });
  });
}
function drawChart(canvas, { mode, points, label }) {
  const ctx = canvas.getContext('2d');
  const width = canvas.width, height = canvas.height;
  const color = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  const foreground = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim();
  const values = points.map(([, value]) => value);
  if (!values.length) return;
  let [min, max] = extent([0, ...values]);
  if (min === max) max = 1;
  ctx.font = '14px sans-serif';
  ctx.fillStyle = foreground;
  ctx.fillText(label || '', 22, 24);
  if (mode === 'Pie') {
    const total = values.reduce((sum, value) => sum + Math.max(value, 0), 0);
    let start = -Math.PI / 2;
    points.forEach(([name, value], i) => {
      if (!total || value <= 0) return;
      const end = start + 2 * Math.PI * value / total;
      ctx.fillStyle = `hsl(${i * 137.5}, 63%, 59%)`;
      ctx.beginPath(); ctx.moveTo(215, 177); ctx.arc(215, 177, 130, start, end); ctx.fill();
      if (i < 12) { ctx.fillRect(390, 55 + i * 21, 12, 12); ctx.fillStyle = foreground; ctx.fillText(String(name).slice(0, 35), 414, 65 + i * 21); }
      start = end;
    });
    return;
  }
  // The largest and the smallest value and the zero line are named on the left, where they do not overlap.
  const largest = Math.max(max, -min), format = new Intl.NumberFormat('en', { notation: largest < 0.0001 || largest >= 1e15 ? 'scientific' : 'compact', maximumSignificantDigits: 3 });
  const named = [...new Set([max, 0, min])].map(value => [value, value ? format.format(value) : '0']);
  const left = Math.max(60, ...named.map(([, text]) => Math.ceil(ctx.measureText(text).width) + 14));
  const step = (width - left - 35) / values.length;
  const y = value => height - 54 - (value - min) / (max - min) * (height - 102);
  ctx.strokeStyle = foreground;
  ctx.globalAlpha = 0.35;
  ctx.beginPath(); ctx.moveTo(left, y(0)); ctx.lineTo(width - 20, y(0)); ctx.stroke(); ctx.globalAlpha = 1;
  ctx.fillStyle = foreground;
  ctx.textAlign = 'right';
  for (const [value, text] of named) if (value === 0 || Math.abs(y(value) - y(0)) > 14) ctx.fillText(text, left - 6, y(value) + 5);
  ctx.textAlign = 'left';
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  values.forEach((value, i) => {
    const x = left + (i + 0.5) * step;
    if (mode === 'Line') { if (i) ctx.lineTo(x, y(value)); else ctx.moveTo(x, y(value)); }
    else if (mode === 'Scatter') { ctx.moveTo(x + 3, y(value)); ctx.arc(x, y(value), 3, 0, 2 * Math.PI); }
    else ctx.fillRect(x - step * .33, Math.min(y(value), y(0)), Math.max(1, step * .66), Math.abs(y(0) - y(value)));
  });
  if (mode === 'Line') ctx.stroke();
  if (mode === 'Scatter') ctx.fill();
  ctx.fillStyle = foreground;
  ctx.textAlign = 'center';
  points.forEach(([name], i) => { if (i % Math.ceil(points.length / 9) === 0) ctx.fillText(String(name).slice(0, 9), left + (i + 0.5) * step, height - 23); });
}
function presentationControls(panel, form, goToPage) {
  const controls = document.createElement('div');
  controls.className = 'presentation-controls';
  controls.hidden = true;
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'PDF presentation controls');
  controls.innerHTML = `<button class="button secondary-button" data-prev>Previous</button>
    <span aria-live="polite"></span><button class="button secondary-button" data-next>Next</button>
    <button class="button secondary-button" data-fullscreen>Full screen</button>`;
  panel.querySelector('#result').before(controls);
  panel.tabIndex = -1;
  const label = controls.querySelector('span');
  const previous = controls.querySelector('[data-prev]');
  const next = controls.querySelector('[data-next]');
  const fullscreen = controls.querySelector('[data-fullscreen]');
  let current;
  function jump(page) {
    if (!current || page < 1 || page > current.pages || page === current.page) return;
    form.elements.namedItem('page').value = page;
    goToPage();
  }
  previous.addEventListener('click', () => jump(current.page - 1));
  next.addEventListener('click', () => jump(current.page + 1));
  fullscreen.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement === panel) await document.exitFullscreen();
      else { await panel.requestFullscreen(); panel.focus(); }
    } catch { toast('This browser could not enter full screen.'); }
  });
  panel.addEventListener('fullscreenchange', () => {
    fullscreen.textContent = document.fullscreenElement === panel ? 'Exit full screen' : 'Full screen';
  });
  panel.addEventListener('keydown', event => {
    if (!current || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === ' ' && event.target.closest('button')) return;
    const target = {
      ArrowRight: current.page + 1, ArrowDown: current.page + 1, PageDown: current.page + 1, ' ': current.page + 1,
      ArrowLeft: current.page - 1, ArrowUp: current.page - 1, PageUp: current.page - 1,
      Home: 1, End: current.pages,
    }[event.key];
    if (target == null) return;
    event.preventDefault();
    jump(target);
  });
  return (output, restored) => {
    current = output?.presentation;
    controls.hidden = !current;
    if (!current) return;
    if (restored) form.elements.namedItem('page').value = current.page;
    label.textContent = `Page ${current.page} of ${current.pages}`;
    previous.disabled = current.page <= 1;
    next.disabled = current.page >= current.pages;
  };
}
// Passes a finished result on to the next tool. `pressed` is true when the user started the run in this pane, `keep`
// when the user started a run anywhere before it in the chain, `added` when the next tool has only just been added.
async function feedNextPane(pane, { pressed = false, keep = false, added = false } = {}) {
  const next = panes[pane.index + 1];
  if (!next) return;
  pane.takeEdits?.();
  const ticket = ++next.fed;
  const passed = await passedOn(pane);
  if (!passed || next.closed || ticket !== next.fed) return;
  // Not awaited: this tool can run again while the next one is still working.
  void next.feed({ ...passed, keep, added, secret: holdsSecret(pane), from: pane.item.name, outdated: Boolean(pane.outdated) });
  if (pressed) next.root.scrollIntoView({ behavior: 'auto', block: 'start' });
}
// On a narrow screen the result is below the form.
const resultPanel = pane => pane.result.closest('.output-panel');
const isBelow = pane => resultPanel(pane).getBoundingClientRect().top > innerHeight - 160;
// The page moves to a result that is out of sight, unless the user has scrolled or gone to another field since the start.
function showBelow(pane, { scrolled, focused }) {
  const now = document.activeElement;
  if (!isBelow(pane) || Math.abs(window.scrollY - scrolled) > 2 || now !== focused && now?.matches('input, select, textarea, [contenteditable="true"]')) return;
  resultPanel(pane).scrollIntoView({ block: 'start' });
}
// Studios and widgets take files. They open the result of a run that the user started. Any other result, for example
// after typing or choosing the Studio in 'Send output to', is offered in a line above them, because opening it can
// replace what is being edited there, and Studios save that by themselves. A widget that was only just added is empty.
function wireWidget(pane, files) {
  const host = pane.root.querySelector('#tool-widget');
  // Ends when the widget is there, also if that takes a 'Try again'. What is given to it until then waits.
  const mounted = new Promise(done => {
    setTimeout(() => { if (!pane.closed) showLoading(host); }, 400);
    const load = () => import('./widgets.js').then(module => {
      if (!pane.closed) {
        host.replaceChildren();
        pane.cleanup = module.mountWidget(host, pane.item.widget, pane.secretInput ? null : files, {
          keep: async (blob, name) => Boolean(await recordLibraryFile({ blob, name, toolId: pane.item.id, toolName: pane.item.name })),
          say: toast,
        });
      }
      done(module);
    }).catch(error => { if (!pane.closed) showLoadProblem(host, error, load); });
    load();
  });
  // Studios save what they hold by themselves. That stops before they open the result of a tool for passwords or keys.
  async function open(given, secret, isResult = false) {
    withdraw();
    pane.secretInput ||= secret;
    const module = await mounted;
    const opened = given.length > 0 && canReceive(pane.item) && await module.feedWidget(host, given, { closed: () => pane.closed, stopSaving: pane.secretInput ? pane.item.widget : '', isResult, restored: pane.cleanup?.restored });
    if (opened && opened !== true && opened.length < given.length) toast(`${pane.item.name} uses ${amount(opened)} of the ${given.length} files.`);
    if (opened && pane.secretInput && pane.item.group === 'studios' && !pane.root.querySelector('.not-kept')) {
      host.insertAdjacentHTML('beforebegin', `<p class="muted not-kept" role="status">Autosave is off, because ${esc(pane.item.name)} was given the result of a tool for passwords, keys or encrypted data. Download your work to keep it.</p>`);
    }
    return opened;
  }
  const openOrSay = async ({ given, from, secret }) => { if (!await open(given, secret, true)) toast(`${pane.item.name} cannot open the result of ${from}.`); };
  let waiting = null;
  function withdraw() {
    waiting?.line?.remove();
    waiting = null;
  }
  async function offer(result) {
    const next = waiting = { ...result, line: waiting?.line };
    const over = () => pane.closed || waiting !== next;
    const module = await mounted;
    const usable = Boolean(next.given.length && canReceive(pane.item) && await module.inputFor(host, next.given, over));
    if (over() || next.line?.dataset.offer === String(usable)) return;
    next.line?.remove();
    next.line = document.createElement('p');
    next.line.className = 'result-offer';
    next.line.dataset.offer = usable;
    next.line.setAttribute('role', 'status');
    next.line.innerHTML = usable
      ? `<span>The result of ${esc(next.from)} is not open here yet. ${pane.item.widget === 'data-suite' ? 'Data Studio adds it as a new sheet.' : `Opening it can replace what is in ${esc(pane.item.name)}.`}</span> <button type="button" class="button secondary-button">Open it here</button>`
      : `<span>${esc(pane.item.name)} cannot open the result of ${esc(next.from)}.</span>`;
    next.line.querySelector('button')?.addEventListener('click', () => {
      void openOrSay(waiting);
      // The button that had the keyboard focus is gone.
      host.tabIndex = -1;
      host.addEventListener('blur', () => host.removeAttribute('tabindex'), { once: true });
      host.focus({ preventScroll: true });
    });
    host.before(next.line);
  }
  if (pane.secretInput && files?.length) void open(files, true);
  return {
    withdraw,
    open: given => open(given, false),
    feed({ text, files, keep, added, secret, from }) {
      const result = { given: files.length || text == null ? files : [new File([text], 'result.txt', { type: 'text/plain' })], from, secret };
      return keep || added && pane.item.group !== 'studios' ? openOrSay(result) : offer(result);
    },
  };
}
const DRAFT_LIMIT = 200000;
function wireForm(pane, pending) {
  const { item, root } = pane;
  const form = root.querySelector('#tool-form');
  const result = root.querySelector('#result');
  const button = root.querySelector('#run');
  const stopButton = root.querySelector('#stop-run');
  let stopTimer, shown = true; // `shown` is false until the latest run has a result or an error
  const showStop = running => {
    clearTimeout(stopTimer);
    if (running) stopTimer = setTimeout(() => { stopButton.hidden = false; }, 400);
    else {
      if (document.activeElement === stopButton) { button.disabled = false; button.focus(); }
      stopButton.hidden = true;
    }
  };
  const selected = new Map();
  const updatePresentation = item.id === 'pdf-presentation'
    ? presentationControls(result.closest('.output-panel'), form, () => run())
    : null;
  let debounce, draftTimer = null, tooLong = false;
  // Tells the watched folder how the run of its file ended.
  let report = pending?.onEnd;
  const ended = (outcome, reason) => { report?.(outcome, reason); report = null; };
  let textComing = false; // The text of an opened file is still being read.
  const openField = textFileField(item.fields);
  const reading = new Map(); // The folder that is still being read, for each file field.
  // What was read from folders that were dropped or opened. The other picker gives only files. Tools
  // that need just the folders show how many there are, the others how many listed files are from them.
  function folderLine(files, foldersOnly) {
    if (!files.folders) return '';
    const { folders } = files, names = folders.filter(folder => !folder.path.includes('/')).map(folder => folder.path).join(', ');
    const count = foldersOnly ? folders.reduce((sum, folder) => sum + folder.files, 0) : files.filter(file => file.webkitRelativePath).length;
    return `<div>${icon('folder', 15)} <span>${esc(names)}</span><small>${foldersOnly ? `${folders.length} ${folders.length === 1 ? 'folder' : 'folders'} · ` : ''}${count} ${count === 1 ? 'file' : 'files'}</small><button type="button" class="icon-button" data-remove-file="all" aria-label="Remove ${esc(names)}" title="Remove">${icon('close', 15)}</button></div>`;
  }
  function drawFiles(id) {
    form.querySelector(`[data-selected="${CSS.escape(id)}"]`).innerHTML = folderLine(selected.get(id), item.fields.find(field => field.id === id).foldersOnly) + selected.get(id).map((file, i) => `<div>${icon('file', 15)} <span>${esc(file.name)}</span><small>${file.edited ? 'Edited · ' : ''}${size(file.size)}</small><button type="button" class="icon-button" data-remove-file="${i}" aria-label="Remove ${esc(file.name)}" title="Remove">${icon('close', 15)}</button></div>`).join('');
  }
  const fileChanged = openField && followTextFile(controlOf(form, 'input'), () => selected.get(openField.id)?.[0], file => {
    selected.set(openField.id, file ? [file] : []);
    if (!file) controlOf(form, openField.id).value = ''; // Lets the user choose the same file again.
    drawFiles(openField.id);
  });
  // Some tools use a field only with a certain choice in another one, such as ZIP archive instead of Text.
  // `automatic` holds the choices that were made here and not by the user.
  const deciding = new Set(item.fields.flatMap(field => Object.keys(field.when || {}))), picked = new Set(), automatic = new Map();
  form.addEventListener('change', ({ target }) => { const id = fieldOf(target); if (deciding.has(id)) { picked.add(id); automatic.delete(id); } });
  const chooseFor = field => {
    for (const [id, choice] of Object.entries(choiceFor(field))) {
      const control = controlOf(form, id);
      if (control.value === choice) continue;
      control.value = choice;
      picked.delete(id);
      automatic.set(id, choice);
    }
  };
  const ownChoices = () => Object.fromEntries([...deciding].map(id => [id, controlOf(form, id).value])
    .filter(([id, value]) => picked.has(id) || value !== item.fields.find(field => field.id === id).value && automatic.get(id) !== value));
  function setFiles(id, files) {
    reading.delete(id); // The last choice counts.
    selected.set(id, files);
    if (files.length) chooseFor(item.fields.find(field => field.id === id));
    drawFiles(id);
    if (id !== openField?.id) return;
    if (files.length) pane.secretText = pane.secretInput; // Its text is shown in the box.
    fileChanged();
  }
  // The user can stop a run that takes long. What the tool still returns after that is ignored.
  stopButton?.addEventListener('click', () => {
    const unfinished = !shown;
    pane.refocus = false;
    cancel();
    if (!unfinished) return;
    showProblem(pane, 'Stopped.', false, 'result-note');
    markOutdated(pane.index + 1, `${item.name} was stopped. This result is for earlier input.`);
  });
  // `pressed` is a run that the user started here: it reports problems at once and scrolls to the next tool. Other runs
  // follow typing, a chained result, a turned page or the opening of the page. Only results with `keep` go to Your
  // Files. `outdated` says that the input came from a result which is itself outdated.
  async function run({ pressed = false, keep = pressed, preview = false, outdated = false } = {}) {
    if (pane.closed) return;
    clearTimeout(debounce);
    pane.outdated = outdated ? 'This result is for earlier input.' : '';
    const runID = ++pane.runID;
    pane.controller?.abort();
    pane.controller = new AbortController();
    const signal = pane.controller.signal;
    const current = () => runID === pane.runID && !pane.closed;
    pane.refocus ||= pressed && document.activeElement === button;
    while (reading.size) await Promise.allSettled(reading.values());
    if (!current()) return;
    let failed = '', start = null;
    try {
      const invalid = [...form.elements].find(control => control.willValidate && !control.validity.valid);
      const { values, missing } = collectValues(item.fields, enteredValues(item, form, selected));
      const unusable = invalid && fieldOf(invalid) || missing[0]?.id;
      if (unusable) {
        const label = item.fields.find(field => field.id === unusable)?.label;
        if (pressed) controlOf(form, unusable)?.focus();
        if (pressed && invalid) invalid.reportValidity();
        pane.refocus = false;
        if (pressed && !invalid && isBelow(pane)) toast(missing.map(entry => entry.message).join(' '));
        throw new Error(invalid ? `${label ? label + ': ' : ''}${invalid.validationMessage}` : missing.map(entry => entry.message).join(' '));
      }
      if (pressed) start = { scrolled: window.scrollY, focused: document.activeElement };
      button.disabled = !item.live;
      form.setAttribute('aria-busy', 'true');
      shown = false;
      if (keep) showStop(true);
      const progress = message => {
        const log = root.querySelector('#tool-log');
        if (log) {
          const entry = document.createElement('li');
          entry.textContent = message;
          log.append(entry);
          while (log.children.length > 100) log.firstElementChild.remove();
        }
        if (!current()) return;
        result.classList.remove('outdated');
        result.innerHTML = `<p class="result-note">${esc(message)}</p>`;
      };
      const runStarted = performance.now();
      if (pressed) progress('Working…');
      const stage = element => { if (current()) { revokeURLs(pane.urls); result.replaceChildren(element); } };
      const output = await (preview ? item.preview : item.run)(values, { signal, progress, stage });
      if (!current()) return;
      showResult(pane, output);
      shown = true;
      const durationMs = Math.round(performance.now() - runStarted);
      const bytes = (output?.files || []).reduce((sum, file) => sum + (file.blob?.size || 0), 0);
      rememberRun(pane, output, { durationMs, bytes, typed: !keep, values: preview ? null : values });
      if (keep && !preview) recordGallery(pane, output);
      if (document.hidden && isOn('notify')) notifyFinished(item);
      updatePresentation?.(output);
      if (pressed && !preview && pane.pipeline) {
        const given = await handedOver(output);
        if (!current() || nextStep(pane, given)) return;
      }
      if (!preview) await feedNextPane(pane, { pressed, keep });
      if ((preview || !pressed) && output?.visual) attachVisual(output);
      if (output?.placement) {
        const canvas = output.canvas;
        canvas.classList.add('placement-canvas');
        canvas.addEventListener('click', event => {
          const box = canvas.getBoundingClientRect();
          form.elements.namedItem('x').value = Math.max(0, Math.round((event.clientX - box.left) / box.width * canvas.width / output.placement.scale));
          form.elements.namedItem('y').value = Math.max(0, Math.round((event.clientY - box.top) / box.height * canvas.height / output.placement.scale));
          run({ pressed: true, preview: true });
        });
      }
    } catch (error) {
      if (!current()) return;
      failed = explainFailure(error);
      showProblem(pane, failed, pressed, 'error', error?.printed);
      shown = true;
      markOutdated(pane.index + 1, `${item.name} has no result for its current input. This result is for earlier input.`);
    } finally {
      if (current()) {
        button.disabled = false;
        form.removeAttribute('aria-busy');
        showStop(false);
        showOutdated(pane);
        // Disabling the button took the keyboard focus away from it.
        if (pane.refocus && [null, document.body].includes(document.activeElement)) button.focus({ preventScroll: true });
        pane.refocus = false;
        if (start && !panes[pane.index + 1]) showBelow(pane, start);
        ended(failed ? 'failed' : 'done', failed);
      }
    }
  }
  function attachVisual(output) {
    const canvas = output.canvas;
    const visual = output.visual;
    if (!canvas?.getContext || canvas.dataset.visualDrag) return;
    canvas.dataset.visualDrag = '1';
    canvas.style.touchAction = 'none';
    canvas.style.cursor = visual.kind === 'crop' ? 'crosshair' : visual.kind === 'resize' ? 'nwse-resize' : 'grab';
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let snapshot = null, drag = null;
    const toCanvas = event => {
      const rect = canvas.getBoundingClientRect();
      return { x: (event.clientX - rect.left) * canvas.width / rect.width, y: (event.clientY - rect.top) * canvas.height / rect.height };
    };
    const field = id => form.elements.namedItem(id);
    const numField = id => { const c = field(id); const v = c ? Number(c.value) : 0; return Number.isFinite(v) ? v : 0; };
    const setField = (id, value) => { const c = field(id); if (c) c.value = String(value); };
    // Whole pixels inside the picture. A drawn area is at least 8 pixels large, or less where a pixel is shown larger.
    const drawnLeast = Math.max(1, Math.min(8, Math.round(8 / visual.scale)));
    const clampRect = (rect, least = 1) => {
      const span = (from, length, limit) => {
        const start = Math.max(0, Math.min(Math.round(from), limit - Math.min(least, limit)));
        return [start, Math.max(Math.min(least, limit), Math.min(Math.round(from + length), limit) - start)];
      };
      [rect.x, rect.width] = span(rect.x, rect.width, visual.srcW);
      [rect.y, rect.height] = span(rect.y, rect.height, visual.srcH);
      return rect;
    };
    const currentRect = () => clampRect({
      x: numField('x'), y: numField('y'),
      width: numField('width') || visual.srcW - numField('x'),
      height: numField('height') || visual.srcH - numField('y'),
    });
    const hitHandle = (sp, rect) => {
      const t = 14 / visual.scale;
      if (sp.x < rect.x - t || sp.x > rect.x + rect.width + t || sp.y < rect.y - t || sp.y > rect.y + rect.height + t) return '';
      const nearX = Math.abs(sp.x - rect.x) <= t ? 'w' : Math.abs(sp.x - (rect.x + rect.width)) <= t ? 'e' : '';
      const nearY = Math.abs(sp.y - rect.y) <= t ? 'n' : Math.abs(sp.y - (rect.y + rect.height)) <= t ? 's' : '';
      if (nearX && nearY) return nearY + nearX === 'ns' || nearY + nearX === 'sn' ? '' : (nearY === 'n' ? 'n' : 's') + nearX;
      if (nearY) return nearY;
      if (nearX) return nearX;
      return sp.x >= rect.x && sp.x <= rect.x + rect.width && sp.y >= rect.y && sp.y <= rect.y + rect.height ? 'inside' : '';
    };
    const applyCropRect = rect => {
      setField('x', Math.round(rect.x));
      setField('y', Math.round(rect.y));
      setField(visual.wField || 'width', Math.round(rect.width));
      setField(visual.hField || 'height', Math.round(rect.height));
    };
    canvas.addEventListener('pointerdown', event => {
      const p = toCanvas(event);
      snapshot = ctx.getImageData(0, 0, canvas.width, canvas.height);
      canvas.setPointerCapture(event.pointerId);
      if (visual.kind === 'crop') {
        const sp = { x: p.x / visual.scale, y: p.y / visual.scale };
        const rect = currentRect();
        const hit = hitHandle(sp, rect);
        if (hit === 'inside') drag = { mode: 'move', start: sp, rect };
        else if (hit) drag = { mode: 'resize', handle: hit, rect };
        else drag = { mode: 'new', anchor: sp, rect: { x: sp.x, y: sp.y, width: 0, height: 0 } };
      } else if (visual.kind === 'resize') {
        drag = { mode: 'resize' };
      } else if (visual.kind === 'rotate') {
        drag = { mode: 'rotate', startPointer: Math.atan2(p.y - canvas.height / 2, p.x - canvas.width / 2), startAngle: numField('angle') };
      }
      if (drag) event.preventDefault();
    });
    canvas.addEventListener('pointermove', event => {
      if (!drag || !snapshot) return;
      const p = toCanvas(event);
      ctx.putImageData(snapshot, 0, 0);
      if (visual.kind === 'crop') {
        const sp = { x: p.x / visual.scale, y: p.y / visual.scale };
        let rect;
        if (drag.mode === 'new') {
          rect = clampRect({ x: Math.min(drag.anchor.x, sp.x), y: Math.min(drag.anchor.y, sp.y), width: Math.abs(sp.x - drag.anchor.x), height: Math.abs(sp.y - drag.anchor.y) }, drawnLeast);
        } else if (drag.mode === 'move') {
          rect = clampRect({ ...drag.rect, x: Math.max(0, Math.min(drag.rect.x + sp.x - drag.start.x, visual.srcW - drag.rect.width)), y: Math.max(0, Math.min(drag.rect.y + sp.y - drag.start.y, visual.srcH - drag.rect.height)) });
        } else {
          rect = { ...drag.rect };
          if (drag.handle.includes('e')) rect.width = sp.x - rect.x;
          if (drag.handle.includes('s')) rect.height = sp.y - rect.y;
          if (drag.handle.includes('w')) { rect.width = rect.x + rect.width - sp.x; rect.x = sp.x; }
          if (drag.handle.includes('n')) { rect.height = rect.y + rect.height - sp.y; rect.y = sp.y; }
          rect = clampRect(rect, drawnLeast);
        }
        applyCropRect(rect);
        visual.paint(rect);
      } else if (visual.kind === 'resize') {
        const outScale = visual.outScale || 1;
        let newW = Math.max(1, Math.round(p.x / outScale));
        let newH = Math.max(1, Math.round(p.y / outScale));
        const keepControl = field('keep');
        const keep = keepControl ? keepControl.checked : true;
        if (keep) newH = Math.max(1, Math.round(newW * visual.srcH / visual.srcW));
        const modeControl = field('resizeMode');
        if (modeControl?.value === 'Percentage') setField('scale', Math.round(newW / visual.srcW * 1000) / 10);
        else { setField('width', newW); setField('height', newH); }
        ctx.strokeStyle = '#d3f578';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(1, 1, newW * outScale - 2, newH * outScale - 2);
        ctx.setLineDash([]);
      } else if (visual.kind === 'rotate') {
        const angle = Math.atan2(p.y - canvas.height / 2, p.x - canvas.width / 2);
        const value = Math.max(-360, Math.min(360, drag.startAngle + (angle - drag.startPointer) * 180 / Math.PI));
        setField('angle', Math.round(value * 10) / 10);
        ctx.strokeStyle = '#d3f578';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(canvas.width / 2, canvas.height / 2);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
    });
    const finish = () => {
      if (!drag) return;
      drag = null;
      snapshot = null;
      run({ preview: true });
    };
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
  }
  function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = null;
    if (state.prefs.drafts === false || pane.secretInput || !pane.hasDraft) return;
    const values = storableValues(pane), opened = openedInTool(form);
    if (opened && !opened.file.edited && 'input' in values) values.input = opened.earlier; // Only text that the user wrote is a draft.
    const fits = JSON.stringify(values).length <= DRAFT_LIMIT;
    // Otherwise an older text would come back as if it were the last one.
    save('draft:' + item.id, fits ? values : null);
    if (!fits && !tooLong) toast(`This input is too long to be kept as a draft (more than ${DRAFT_LIMIT.toLocaleString()} characters). It is gone when you leave this tool or load the page again.`, 8000);
    tooLong = !fits;
  }
  form.querySelector('[data-tool-preview]')?.addEventListener('click', () => run({ pressed: true, preview: true }));
  form.addEventListener('submit', event => { event.preventDefault(); run({ pressed: true }); });
  form.addEventListener('input', event => {
    if (event.target.type === 'file') return;
    if (pane.index === 0) dropLinkValues();
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 250);
    if (!item.live) return;
    clearTimeout(debounce);
    debounce = setTimeout(run, 160);
  });
  function chooseFiles(field, files) { shareOut([{ field, files: field.multiple || field.directory ? files : files.slice(0, 1) }]); }
  function shareOut(shares) {
    for (const { field, files } of shares) setFiles(field.id, files);
    remember(shares.flatMap(share => share.files), item);
    if (item.live) run({ pressed: true });
  }
  for (const fileField of item.fields.filter(field => field.type === 'files')) {
    const control = controlOf(form, fileField.id);
    const accept = input => {
      const chosen = Array.from(input);
      if (input.folders) chosen.folders = input.folders;
      if (chosen.length > 1 && !fileField.multiple && !fileField.directory) toast(`${item.name} uses only ${chosen[0].name}.`);
      chooseFiles(fileField, chosen);
    };
    const takesFolders = fileField.directory || fileField.folders || (fileField.multiple && !fileField.accept);
    async function acceptFolder(folder) {
      const { id } = fileField, shown = form.querySelector(`[data-selected="${CSS.escape(id)}"]`);
      shown.innerHTML = '<div><span>Reading the folder…</span></div>';
      reading.set(id, folder);
      const found = await folder.catch(() => null);
      if (reading.get(id) !== folder) return;
      reading.delete(id);
      if (pane.closed) return;
      const fitting = found?.filter(file => !file.webkitRelativePath || fieldAccepts(fileField, file)) || [], left = found ? found.length - fitting.length : 0;
      const unread = found?.unread || [], notRead = unread.length ? `The browser could not read ${inWords(unread.length > 4 ? [...unread.slice(0, 3), `${unread.length - 3} more files`] : unread)}.` : '';
      if (!found || (left && !fitting.length)) {
        if (selected.has(id)) drawFiles(id); else shown.replaceChildren();
        toast(!found ? 'The browser could not read that folder.' : notRead ? `${notRead} No other file fits here.` : 'No file in that folder fits here.');
        return;
      }
      accept(Object.assign(fitting, { folders: found.folders }));
      const leftOut = !left ? '' : left === 1 ? '1 file of the folder does not fit here and was left out.' : `${left} files of the folder do not fit here and were left out.`;
      if (leftOut || notRead) toast([leftOut, notRead].filter(Boolean).join(' '));
    }
    onFiles(control, accept, { keep: !fileField.directory });
    // Tools that need the folders themselves use the picker that reports empty ones, where there is one.
    if (fileField.foldersOnly && window.showDirectoryPicker) control.addEventListener('click', async event => {
      event.preventDefault();
      const folder = await window.showDirectoryPicker({ mode: 'read' }).catch(error => { if (error.name !== 'AbortError') toast('The browser could not open a folder. Drop it here instead.'); });
      if (folder) acceptFolder(openedFolder(folder, fileField));
    });
    form.querySelector(`[data-selected="${CSS.escape(fileField.id)}"]`).addEventListener('click', event => {
      const index = event.target.closest('[data-remove-file]')?.dataset.removeFile;
      if (index === undefined) return;
      const { folders } = selected.get(fileField.id), left = index === 'all' ? [] : selected.get(fileField.id).filter((_, i) => i !== Number(index));
      if (folders && index !== 'all') {
        // A folder is named as long as one of its files is in the list.
        const roots = new Set(left.map(file => file.webkitRelativePath.split('/')[0])), remaining = fileField.foldersOnly ? folders : folders.filter(folder => roots.has(folder.path.split('/')[0]));
        if (remaining.length) left.folders = remaining;
      }
      setFiles(fileField.id, left);
      control.value = '';
      control.focus();
      if (item.live) run();
    });
    control.closest('.file-select').addEventListener('dragover', event => { event.preventDefault(); });
    control.closest('.file-select').addEventListener('drop', event => {
      event.preventDefault();
      event.stopPropagation();
      if (!hasFolder(event.dataTransfer)) {
        // Marked text and links come without files and change nothing.
        if (event.dataTransfer.files.length) accept(event.dataTransfer.files);
      } else if (takesFolders) acceptFolder(droppedFolders(event.dataTransfer, fileField));
      else toast(`A folder cannot be used here. Drop ${fileField.multiple ? 'the files in it' : 'a file'} instead.`);
    });
  }
  if (state.prefs.drafts !== false && pane.hasDraft) applyValues(item, form, load('draft:' + item.id, null));
  applyValues(item, form, pending?.values);
  const textField = mainTextField(item.fields);
  const fileFields = item.fields.filter(field => field.type === 'files');
  // Text from another tool takes the place of a chosen file that this tool would read instead of the text.
  function replaceFile(from, keep) {
    const field = fileInsteadOfText(item.fields);
    const chosen = field && selected.get(field.id) || [];
    if (field?.multiple) {
      // A LaTeX project: its files belong together, so they stay.
      const main = chosen.find(file => /\.tex$/i.test(file.name));
      if (main && keep) toast(`${item.name} uses ${main.name}, not the text from ${from}. Press Reset there to use the text.`);
    } else if (chosen.length) {
      setFiles(field.id, []);
      controlOf(form, field.id).value = '';
      toast(`${item.name} now uses the text from ${from} instead of ${chosen[0].name}.`);
    }
  }
  const fillText = (field, value) => {
    controlOf(form, field.id).value = value;
    chooseFor(field);
    pane.secretText = pane.secretInput;
    pane.secretField = field;
  };
  const receive = ({ field, value }) => { if (field.type === 'files') setFiles(field.id, value); else fillText(field, value); };
  const placed = pending?.text != null && place(item.fields, { text: pending.text });
  if (placed) receive(placed);
  if (pane.pipeline) {
    const { steps, index } = pane.pipeline, step = steps[index], receiver = stepTextField(step, item.fields);
    // What an earlier visit left in the options of this tool does not belong to the recipe.
    const defaults = Object.fromEntries(item.fields.filter(field => field.type !== 'files' && field !== receiver && field.value != null).map(field => [field.id, field.value]));
    applyValues(item, form, { ...defaults, ...fromStep(item.fields, step.values), ...freshValues(item) });
    const bar = pipelineBar(pane);
    root.querySelector('#tool-widget').before(bar);
    bar.querySelector('[data-leave-recipe]').addEventListener('click', () => { pane.pipeline = null; bar.remove(); button.focus({ preventScroll: true }); });
  }
  // Fills in what the step before made, or the files of the user, and runs the tool.
  async function runStep({ steps, index, given }) {
    try {
      const { values, notes } = await fillStep(item, steps[index], index, given, fieldAccepts);
      if (pane.closed) return;
      if (notes.length) {
        // The message about the next step follows at once and repeats it.
        pane.stepNote = notes.map(note => `${item.name} ${note}`).join(' ');
        toast(pane.stepNote);
        root.querySelector('.pipeline-bar span')?.append(` ${pane.stepNote}`);
      }
      const chosen = item.fields.filter(field => field.type === 'files' && values[field.id]?.length);
      if (chosen.includes(openField)) delete values.input; // The box shows the text of the opened file.
      for (const field of chosen) setFiles(field.id, values[field.id]);
      applyValues(item, form, values);
      pane.secretText = pane.secretInput;
      if (index === 0) for (const field of chosen) remember(values[field.id], item);
    } catch (error) {
      if (!pane.closed) showProblem(pane, explainFailure(error), true);
      return;
    }
    await run({ pressed: true });
  }
  let opening = item.auto || (pending?.text != null || pending?.values) && item.live ? {} : null;
  if (pending?.files?.length) {
    // Text goes into the text box when no file field takes it.
    const readable = textField && typesOf(pending.files[0]).includes('txt');
    let shares = shareFiles(item.fields, pending.files, { typesOf });
    if (!shares.length && !readable && fileFields.length) shares = [{ field: fileFields[0], files: filesFor(fileFields[0], pending.files, typesOf) }];
    if (shares.length) {
      const files = shares.flatMap(share => share.files);
      for (const share of shares) setFiles(share.field.id, share.files);
      if (!pane.secretInput) remember(files, item);
      if (files.length < pending.files.length) toast(files.length === 1 ? `${item.name} uses ${files[0].name} only.` : `${item.name} uses ${files.length} of the ${pending.files.length} files.`);
      if (pending.autoRun || item.live || ['image-viewer', 'file-inspector', 'audio-inspector', 'video-inspector', 'font-inspector'].includes(item.id)) opening = { pressed: true };
    } else {
      const editor = mainTextField(item.fields);
      const [file] = pending.files;
      const refuse = message => { toast(message); ended('failed', message); };
      if (editor && file.size <= 25 * 1024 ** 2) {
        textComing = true;
        learnTypes(file).then(() => fileText(file)).then(value => {
          if (pane.closed) return;
          if (value === null) { refuse(`${item.name} works on text, and ${file.name} is not a text file.`); return; }
          fillText(editor, value);
          if (!pane.secretInput) remember([file], item);
          if (item.live || pending.autoRun) run({ pressed: true });
          else ended('done');
        }).catch(() => refuse('The browser could not read that text file.'));
      } else refuse('Choose a file supported by this tool.');
    }
  }
  let said = ''; // The last message about files that this tool left out.
  function cancel() {
    ended('stopped');
    clearTimeout(debounce);
    pane.outdated = '';
    pane.runID++;
    pane.controller?.abort();
    button.disabled = false;
    form.removeAttribute('aria-busy');
    shown = true;
    showStop(false);
  }
  return {
    form, result, run, end: ended,
    // Shows a result that did not come from a run of this form, such as one from the run history.
    show(output, options) {
      cancel();
      showResult(pane, output);
      updatePresentation?.(output, true);
      return feedNextPane(pane, options);
    },
    start() {
      if (pane.pipeline?.given) void runStep(pane.pipeline);
      else if (pending?.output) {
        rememberRun(pane, pending.output, {});
        this.show(pending.output);
      } else if (opening) run(opening);
      else if (!textComing) ended('done');
    },
    save() { if (draftTimer) saveDraft(); },
    stop() { ended('left'); clearTimeout(debounce); clearTimeout(draftTimer); draftTimer = null; },
    values: () => storableValues(pane),
    // Fills the form with stored values, as if they had been typed.
    fill(values, options) {
      applyValues(item, form, values, options);
      form.dispatchEvent(new Event('input', { bubbles: true }));
    },
    // Returns how many of the files the tool uses.
    attach(files) {
      let shares = shareFiles(item.fields, files, { typesOf, values: ownChoices() });
      if (!shares.length && fileFields.length) shares = [{ field: fileFields[0], files: filesFor(fileFields[0], files, typesOf) }];
      if (shares.length) shareOut(shares);
      return shares.reduce((sum, share) => sum + share.files.length, 0);
    },
    // Receives what the tool before this one in the chain made. It is not saved as a draft, because nobody typed it.
    feed({ text, files, keep, secret, from, outdated }) {
      pane.secretInput = secret;
      // A file of an unknown type is worth a try where there is no text to use instead.
      const values = ownChoices(), options = { accepts: fieldAccepts, anyFile: files.every(file => file.type === 'application/octet-stream') };
      const placed = place(item.fields, { text, files }, { ...options, values });
      if (placed?.field.type === 'files') {
        setFiles(placed.field.id, placed.value);
        const uses = placed.left ? `${item.name} uses ${amount(placed.value)} of the ${files.length} files from ${from}.` : '';
        if (uses && (keep || uses !== said)) toast(uses);
        said = uses;
        if (keep && !pane.secretInput && files.length) remember(placed.value, item);
      } else if (placed) {
        replaceFile(from, keep);
        fillText(placed.field, text);
      } else {
        cancel();
        // Another choice in this tool would do, but the user's stays.
        const other = place(item.fields, { text, files }, options), chosen = Object.keys(other?.field.when || {}).filter(id => id in values).map(id => `${item.fields.find(field => field.id === id).label} set to ${values[id]}`).join(' and ');
        showProblem(pane, `${from} passed on no text or file that ${item.name} can use${chosen && ` with ${chosen}`}.`, false);
        markOutdated(pane.index + 1, 'This result is for earlier input.');
        return undefined;
      }
      if (item.live) return run({ keep, outdated });
      markOutdated(pane.index, `${from} has a new result. Press ${item.action || 'Run tool'} to use it here.`, 'This result is for earlier input.');
      return undefined;
    },
  };
}

let findTools;
// The tools for a query, the best first, or null if the query says nothing yet.
const searchTools = query => (findTools ??= createToolSearch(catalog, { groupName: id => groups[id]?.name || '', opens: aliases }))(query, state);
// The words that people use for each tool are loaded when a search is used for the first time, or before that when the
// browser has nothing else to do. Until then, and when they cannot be loaded, names and descriptions answer alone.
let searchWords;
const loadSearchWords = () => searchWords ??= fetch(searchWordsUrl).then(response => response.ok ? response.json() : Promise.reject(new Error(String(response.status)))).then(words => {
  useSearchWords(words);
  redrawSearches();
}).catch(() => { searchWords = undefined; }); // The next use of a search tries again.
// Searches that are on the page now are answered again. A result that was chosen with the arrow keys stays chosen.
function redrawSearches() {
  if (document.querySelector('#search-dialog')?.open && document.querySelector('#search-input').value.trim()) {
    const chosen = searchIndex > 0 && document.querySelector('#search-results .highlight strong')?.textContent;
    drawSearch();
    const at = chosen ? [...document.querySelectorAll('#search-results .search-item')].findIndex(item => item.querySelector('strong').textContent === chosen) : 0;
    if (at > 0) chooseSearchItem(at);
  }
  const filter = document.querySelector('#catalog-filter');
  if (filter?.value.trim()) keepFocus(() => filterListing(filter.value));
}
const suggestedTools = () => [...new Set([...state.favorites, ...state.history, ...quick, ...catalog.map(item => item.id)])].map(id => byID.get(id)).filter(Boolean).slice(0, 12);
let searchIndex = 0;
const PALETTE_ACTIONS = [
  { id: 'palette-theme', label: 'Toggle light and dark theme', hint: 'Appearance', icon: 'sun', keywords: 'theme dark light contrast mode' },
  { id: 'palette-export', label: 'Export profile backup', hint: 'Downloads a JSON backup', icon: 'download', keywords: 'export backup download profile' },
  { id: 'palette-settings', label: 'Open Settings', hint: 'Preferences and data', icon: 'settings', keywords: 'settings preferences options' },
  { id: 'palette-recent', label: 'Open Recent files', hint: 'Recently opened files', icon: 'clock', keywords: 'recent files history' },
  { id: 'palette-favorites', label: 'Open Favorites', hint: 'Starred tools', icon: 'star', keywords: 'favorites starred saved' },
  { id: 'palette-whatsnew', label: "Open What's new", hint: 'Recent additions', icon: 'zap', keywords: 'whats new changelog updates' },
  { id: 'palette-admin', label: 'Open Server status', hint: 'Host stats and profile', icon: 'server', keywords: 'server status admin health stats' },
];
const SEARCH_SHOWN = 18;
function drawSearch() {
  const input = document.querySelector('#search-input');
  const found = searchTools(input.value);
  const items = found ? found.slice(0, SEARCH_SHOWN) : suggestedTools();
  const query = input.value.toLowerCase().trim().replace(/\s+/g, ' ');
  const actions = PALETTE_ACTIONS.filter(action => !query || query.split(/\s+/).every(term => `${action.label} ${action.keywords}`.toLowerCase().includes(term)));
  const rows = [
    ...items.map(item => ({ html: `<a href="${toolHref(item.id)}" class="search-item"`, body: `${glyph(item.group, customIcons[item.id])}<span><strong>${esc(item.name)}</strong><small>${esc(item.description)}</small></span><small class="search-category">${groups[item.group].name}</small></a>` })),
    ...actions.map(action => ({ action: true, html: `<button type="button" data-action="${action.id}" class="search-item"`, body: `${icon(action.icon, 17)}<span><strong>${esc(action.label)}</strong><small>${esc(action.hint)}</small></span><small class="search-category">Action</small></button>` })),
  ];
  // "settings", "open recent files" or "theme" means the page or action of that name, unless a tool is called that too.
  const topic = query.replace(/^open /, '');
  if (actions.some(action => action.label.toLowerCase() === query || topic.split(' ').every(word => action.keywords.split(' ').includes(word))) && !items.some(item => item.name.toLowerCase().includes(topic))) rows.sort((a, b) => Boolean(b.action) - Boolean(a.action));
  document.querySelector('#search-results').innerHTML = rows.map(({ html, body }, at) => `${html} id="search-item-${at}" role="option" tabindex="-1">${body}`).join('') || '<p class="result-note" role="option" aria-disabled="true">No matching tools.</p>';
  input.setAttribute('aria-expanded', String(rows.length > 0));
  document.querySelector('#search-status').textContent = !rows.length ? 'No matching tools' : found ? [countTools(found.length) + (found.length > items.length ? `, first ${items.length} shown` : ''), ...(actions.length ? [`${actions.length} action${actions.length === 1 ? '' : 's'}`] : [])].join(' · ') : `${countTools(items.length)} suggested`;
  chooseSearchItem(0);
}
// Marks a result, for the eye and for screen readers. The focus stays in the search field.
function chooseSearchItem(at) {
  searchIndex = at;
  const items = [...document.querySelectorAll('#search-results .search-item')];
  items.forEach((item, index) => { item.classList.toggle('highlight', index === at); item.setAttribute('aria-selected', String(index === at)); });
  const input = document.querySelector('#search-input');
  if (items[at]) input.setAttribute('aria-activedescendant', items[at].id); else input.removeAttribute('aria-activedescendant');
  items[at]?.scrollIntoView({ block: 'nearest' });
}
function openSearch() {
  const dialog = document.querySelector('#search-dialog');
  if (dialog.open) return;
  setNav(false);
  dialog.showModal();
  const input = document.querySelector('#search-input');
  input.value = '';
  drawSearch();
  input.focus();
}
// The menu of narrow screens. While it is open, Tab stays in it, and Escape closes it.
function setNav(open) {
  if (state.mobileNav === open) return;
  state.mobileNav = open;
  const shell = document.querySelector('.shell');
  const inside = shell.querySelector('.sidebar').contains(document.activeElement) || document.activeElement?.matches('.scrim');
  shell.classList.toggle('nav-open', open);
  for (const behind of [shell.querySelector('.workspace'), document.querySelector('.skip'), document.querySelector('#notices')]) if (behind) behind.inert = open;
  const toggle = shell.querySelector('.menu-toggle');
  toggle.setAttribute('aria-expanded', String(open));
  if (open) shell.querySelector('.sidebar a').focus(); else if (inside) toggle.focus();
}
matchMedia('(max-width: 950px)').addEventListener('change', ({ matches }) => { if (!matches) setNav(false); });
const copyText = (value, message = 'Copied to clipboard.') => copyAndSay(value, toast, message);
// The app's shortcuts, followed by those of the Studio on the page.
function openShortcuts() {
  const dialog = document.querySelector('#shortcuts-dialog');
  if (!dialog) return;
  dialog.querySelector('[data-own-shortcuts]').innerHTML = activeShortcuts().map(({ keys, label }, i) => `${i ? '' : '<tr><th colspan="2" scope="rowgroup">In this Studio</th></tr>'}<tr><td><kbd>${esc(keys)}</kbd></td><td>${esc(label)}</td></tr>`).join('');
  dialog.showModal();
}
function openRandomTool() {
  const item = catalog[Math.floor(Math.random() * catalog.length)];
  if (item) location.hash = toolHref(item.id);
}
function updateStar(button) {
  const id = button.dataset.star;
  const saved = state.favorites.includes(id), before = state.favorites;
  state.favorites = saved ? before.filter(value => value !== id) : [id, ...before];
  if (!save('favorites', state.favorites)) { state.favorites = before; toast('Favorites were not changed. ' + saveProblem()); return; }
  if (!saved) onboardDone('star');
  showStars();
  showStored('favorites');
  toast(saved ? 'Removed from favorites.' : 'Saved to favorites.');
}
// Brings the star buttons on the page up to date.
function showStars() {
  for (const button of document.querySelectorAll('[data-star]')) {
    const saved = state.favorites.includes(button.dataset.star);
    if (button.getAttribute('aria-pressed') === String(saved)) continue;
    button.classList.toggle('is-favorite', saved);
    button.setAttribute('aria-pressed', String(saved));
    const label = button.querySelector('span');
    if (label) label.textContent = saved ? 'Saved' : 'Favorite';
    button.setAttribute('aria-label', label ? label.textContent : `${saved ? 'Remove' : 'Add'} favorite ${byID.get(button.dataset.star).name}`);
    if (!label) button.title = saved ? 'Remove favorite' : 'Add favorite';
  }
}
// Brings the "Pin to home" buttons on the page up to date.
function showPins() {
  for (const button of document.querySelectorAll('[data-action="pin-tool"]')) {
    const on = (state.prefs.pinnedTools || []).includes(paneOf(button).item.id);
    button.setAttribute('aria-pressed', String(on));
    button.querySelector('span').textContent = on ? 'Pinned' : 'Pin to home';
  }
}
function onboardDone(key) {
  state.prefs.onboard = { ...(state.prefs.onboard || {}), [key]: true };
  prefsStored = save('preferences', state.prefs);
}
// Applies the preferences to the page that is open.
function showPreferences() {
  applyTheme();
  showThemeButton();
  document.querySelector('.shell').classList.toggle('collapsed', Boolean(state.prefs.collapsed));
  applyChromePrefs();
  refreshSettings();
}
// Takes over what is stored under `name` now, also when it was deleted. Without this, the next change on this page
// would store the old data again.
function takeStored(name, fresh = storedState()) {
  const part = name === 'preferences' ? 'prefs' : name;
  if (Object.hasOwn(fresh, part)) state[part] = fresh[part];
  if (name === 'favorites') showStars();
  else if (name === 'presets') for (const id of new Set(panes.map(pane => pane.item.id))) refreshPresets(id, true);
  else if (name === 'preferences') { prefsStored = true; showPreferences(); showPins(); }
  // A draft that could not be stored exists only on this page.
  // Each tab has its own draft of a recipe, so another one never takes the place of what is filled in here.
  else if (name === 'recipe-draft' && draftStored && (!load(name, null) || isEmptyDraft())) {
    recipeDraft = storedDraft();
    const field = document.querySelector('[data-recipe-draft-name]');
    if (field) { field.value = recipeDraft.name; keepFocus(() => { document.querySelector('#recipe-steps').innerHTML = recipeStepRows(); }); }
  }
}
const showThemeButton = () => { document.querySelector('.theme-button').innerHTML = icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', 18); };
function toggleTheme() {
  changePrefs({ theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' }, true);
  showPreferences();
}
function applyChromePrefs() {
  document.body.classList.toggle('focus-mode', Boolean(state.prefs.focusMode));
  keepScreenOn();
}
// Asks for one wake lock at a time. The browser ends it whenever the page is hidden, so it is asked again after that.
const screenLock = { held: null, asking: false, again: false };
async function keepScreenOn() {
  if (!navigator.wakeLock) return;
  if (screenLock.asking) { screenLock.again = true; return; }
  const { held } = screenLock;
  if (!state.prefs.wakeLock) {
    screenLock.held = null;
    held?.release().catch(() => {});
    return;
  }
  if (document.visibilityState !== 'visible' || held && !held.released) return;
  Object.assign(screenLock, { asking: true, again: false });
  screenLock.held = await navigator.wakeLock.request('screen').catch(() => null);
  screenLock.asking = false;
  // The setting or the page changed while the browser answered.
  if (screenLock.again) keepScreenOn();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') applyChromePrefs(); });
// Which stored files belong to a key.
function filesOfKey(name) {
  if (name === 'your-files') return { kind: 'library', start: '' };
  if (name === 'recent') return { kind: 'recent', start: '' };
  return name.startsWith('autosave-') ? { kind: 'autosave', start: name.slice(9) + '-' } : null;
}
async function renderStorageInventory() {
  const host = document.querySelector('#storage-info');
  if (!host) return;
  await finishAutosaves();
  const [files, leftover] = await Promise.all([storedFiles(), leftoverFiles()]);
  const copies = state.recent.filter(row => row.saved).map(copyName);
  const mine = file => file.profile === currentProfile() || (!file.profile && copies.includes(file.name));
  const bytesOf = list => list.reduce((sum, file) => sum + file.size, 0);
  const about = list => `${list.length} file${list.length === 1 ? '' : 's'}, ${size(bytesOf(list))}`;
  const free = files.filter(file => leftover.some(other => other.name === file.name));
  const entries = profileKeys().map(key => {
    const short = splitKey(key).name, text = (localStorage.getItem(key) || '').length;
    const which = filesOfKey(short);
    const own = which ? files.filter(file => mine(file) && file.kind === which.kind && file.id.startsWith(which.start) && !free.includes(file)) : [];
    return { key, short, text, own, bytes: text + bytesOf(own) };
  }).sort((a, b) => b.bytes - a.bytes);
  const total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  host.innerHTML = `<p class="muted">${entries.length} keys · ${size(total)} in the profile “${esc(currentProfile())}”.</p>`
    + entries.map(entry => `<div class="storage-row"><span><code>${esc(entry.short)}</code> · ${size(entry.text)}${entry.own.length ? ` and ${about(entry.own)}` : ''}</span><button type="button" class="text-button" data-action="delete-storage-key" data-key="${esc(entry.key)}" aria-label="Delete ${esc(entry.short)}">Delete</button></div>`).join('')
    + (free.length ? `<div class="storage-row"><span>Left-over files that no list shows · ${about(free)}</span><button type="button" class="text-button" data-action="delete-leftover-files" aria-label="Delete left-over files">Delete</button></div>` : '');
}
// Called when 'Autosave drafts' is turned off.
async function askAboutDrafts() {
  const keys = profileKeys().filter(key => { const { name } = splitKey(key); return name.startsWith('draft:') && load(name, null); });
  if (!keys.length) return;
  const count = keys.length === 1 ? 'The input of 1 tool is' : `The inputs of ${keys.length} tools are`;
  if (!confirm(`${count} still stored in this browser. Delete ${keys.length === 1 ? 'it' : 'them'}? If you cancel, ${keys.length === 1 ? 'it stays and comes' : 'they stay and come'} back when you turn drafts on again.`)) { toast('No new drafts are saved. The stored ones stay.'); return; }
  for (const key of keys) localStorage.removeItem(key);
  if (document.querySelector('.storage-row')) await renderStorageInventory();
  toast('The stored drafts were deleted.');
}
async function clearHistory() {
  if (!confirm('Clear recent tools, most used tools and recent files, with their saved copies?')) return;
  state.history = [];
  state.recent = [];
  state.usage = {};
  lastCountedTool = null;
  save('history', []);
  save('recent', []);
  save('usage', {});
  const left = await deleteFiles({ profile: currentProfile(), kind: 'recent' }).catch(() => [null]);
  if (document.querySelector('.storage-row')) await renderStorageInventory();
  toast(left.length ? 'History cleared, but some saved copies could not be deleted.' : 'History cleared.');
}
async function eraseData(everything) {
  const profile = currentProfile(), profiles = listProfiles();
  const whose = everything ? `all profiles (${profiles.join(', ')})` : profiles.length > 1 ? `the profile “${profile}”` : 'this browser';
  if (!confirm(`Erase everything LocalKit stores in ${whose}? This deletes favorites, presets, settings, history, notes, the vault, Your Files, saved copies and Studio projects.${!everything && profiles.length > 1 ? ' Other profiles stay.' : ''} It cannot be undone.`)) return;
  await finishAutosaves();
  if (everything || state.prefs.watchName) await watchIdb('delete').catch(() => {});
  stopWatching();
  clearPreferences(everything ? null : profile);
  const left = await deleteFiles(everything ? {} : { profile }).catch(() => [null]);
  discardAutosaves();
  announceChange();
  const message = left.length ? 'Settings and texts were erased, but some stored files could not be deleted. Close other LocalKit tabs and erase again.' : everything ? 'All profiles erased.' : profiles.length > 1 ? `Profile “${profile}” erased.` : 'Local data erased.';
  // The reload also drops what the page still holds in memory.
  reloadWith(message);
}
async function importProfile(file) {
  let backup;
  try { backup = JSON.parse(await file.text()); } catch { throw new Error(`${file.name} is not a LocalKit profile.`); }
  if (backup?.app === 'localkit-backup') {
    const field = document.querySelector('[data-backup-pass]');
    const askAgain = message => { field?.focus(); field?.select(); return new Error(message); };
    if (!field?.value) throw askAgain(`${file.name} is encrypted. Enter its backup passphrase, then import it again.`);
    try { backup = JSON.parse(await decryptText(backup, field.value)); }
    catch (error) { throw error.name === 'DecryptError' ? askAgain(`Wrong passphrase for ${file.name}. Check the backup passphrase, then import it again.`) : new Error(loadProblem(error) || `${file.name} is damaged and cannot be read.`); }
  }
  await finishAutosaves();
  let leftTools = false;
  const result = await restoreBackup(backup, ({ replaces, tools }) => {
    if (replaces.length && !confirm(`This backup replaces ${replaces.join(', ')} in this browser. What is there now is lost, unless you have a backup of it. Import the profile?`)) return null;
    const some = tools.slice(0, 5).join(', ') + (tools.length > 5 ? ` and ${tools.length - 5} more` : '');
    leftTools = tools.length > 0 && !confirm(`The backup also contains ${tools.length === 1 ? 'a custom tool' : `${tools.length} custom tools`}: ${some}. A custom tool is JavaScript that can read everything LocalKit stores here and runs each time LocalKit is opened, if the server allows custom tools. Add ${tools.length === 1 ? 'it' : 'them'} only if you trust the person who made the backup. Cancel imports everything else.`);
    return { tools: !leftTools };
  });
  if (!result) { toast('Nothing was imported.'); return; }
  const { missing, tooMany } = result;
  discardAutosaves();
  announceChange();
  const files = count => `${count} file${count === 1 ? '' : 's'}`;
  const without = missingText(missing && `${files(missing)} of Your Files`, result);
  reloadWith(`Profile imported.${without ? ` The backup does not contain ${without}.` : ''}${tooMany ? ` ${files(tooMany)} did not fit into Your Files, which holds ${LIBRARY_LIMIT}.` : ''}${leftTools ? ' Its custom tools were left out.' : ''}`);
}
// Shows the message after the reload.
function reloadWith(message) {
  tabStore.put('lk-message', message);
  location.reload();
}
// What a camera or a shared screen shows now, as a PNG file. The picture is taken at once.
function videoPicture(video) {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth || 1280;
  canvas.height = video.videoHeight || 720;
  canvas.getContext('2d').drawImage(video, 0, 0);
  return imageBlob(canvas);
}
app.addEventListener('click', async event => {
  const pathElement = event.target.closest('[data-path]');
  if (pathElement) copyText(pathElement.dataset.path);
  const control = event.target.closest('button, a');
  if (!control) return;
  if (panes.length) paneOf(control)?.takeEdits?.();
  if (control.dataset.runHistory != null) {
    const entry = state.runHistory.find(run => run.id === Number(control.dataset.runHistory));
    if (entry) paneOf(control)?.show?.(entry.output);
  }
  if (control.dataset.sendTo) {
    const target = byID.get(control.dataset.sendTo);
    if (!target) return;
    const pane = paneOf(control), given = await passedOn(pane);
    if (!given) return;
    const { files, text } = given;
    navigate(target.id, { ...(control.dataset.kind === 'files' ? { files } : { text: text ?? '' }), secret: holdsSecret(pane) });
    return;
  }
  const dialog = document.querySelector('#search-dialog');
  if (control.classList.contains('search-item')) dialog.close();
  if (control.dataset.star) updateStar(control);
  if (control.dataset.copyValue != null) copyText(control.dataset.copyValue);
  if (control.dataset.reopen) {
    const entry = state.recent.find(file => file.id === control.dataset.reopen);
    if (!entry) return;
    const file = await savedCopy(entry);
    if (file) await learnTypes(file);
    navigate(entry.tool, file ? { files: [file] } : {});
    if (entry.saved && !file) toast(`The saved copy of ${entry.name} is no longer in this browser.`);
  }
  switch (control.dataset.action) {
    case 'search': openSearch(); break;
    case 'close-search': dialog.close(); break;
    case 'close-shortcuts': document.querySelector('#shortcuts-dialog')?.close(); break;
    case 'shortcuts': openShortcuts(); break;
    case 'random-tool': openRandomTool(); break;
    case 'pin-tool': {
      const routeId = paneOf(control).item.id;
      const pinned = new Set(state.prefs.pinnedTools || []);
      if (pinned.has(routeId)) pinned.delete(routeId); else pinned.add(routeId);
      if (!changePrefs({ pinnedTools: [...pinned] })) break;
      showPins();
      toast(pinned.has(routeId) ? 'Pinned to the home page.' : 'Unpinned from the home page.');
      break;
    }
    case 'popout': {
      const routeId = paneOf(control).item.id;
      window.open(location.pathname + '#/tool/' + encodeURIComponent(routeId) + '?popout=1', '_blank', 'width=920,height=760');
      break;
    }
    case 'copy-rich': {
      const { output } = paneOf(control), text = resultText(output);
      if (text == null) break;
      const markup = output.text == null && output.table ? tableMarkup(output.table.headers, output.table.rows) : '<pre>' + esc(text) + '</pre>';
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([markup], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
        toast('Copied as rich text.');
      } catch { copyText(text); }
      break;
    }
    case 'qr-result': {
      const text = resultText(paneOf(control)?.output);
      if (text == null) break;
      const tooLong = 'Result is too long for a QR code.';
      if (text.length > 1200) { toast(tooLong); break; }
      try {
        const { default: QRCode } = await import('qrcode');
        const url = await QRCode.toDataURL(text, { width: 320, margin: 2 });
        let qrDialog = document.querySelector('#qr-result-dialog');
        if (!qrDialog) {
          qrDialog = document.createElement('dialog');
          qrDialog.id = 'qr-result-dialog';
          qrDialog.className = 'search-dialog qr-dialog';
          qrDialog.innerHTML = '<img alt="QR code of the result"><div class="widget-controls"><button class="button secondary-button" data-close-qr>Close</button></div>';
          qrDialog.querySelector('[data-close-qr]').addEventListener('click', () => qrDialog.close());
          document.body.append(qrDialog);
        }
        qrDialog.querySelector('img').src = url;
        qrDialog.showModal();
      } catch (error) {
        // How many characters fit depends on the script, so the package decides.
        toast(/too big/.test(error?.message) ? tooLong : loadProblem(error) || 'Could not build the QR code.');
      }
      break;
    }
    case 'ics-export': {
      const text = resultText(paneOf(control)?.output);
      const { datesToEvents, writeCalendar } = await import('./shared/ics.js');
      const { events, skipped, unclear, unzoned, shifted, endless } = datesToEvents(text || '');
      const left = skipped.length ? ` Left out, because the calendar has no such date or time: ${skipped.slice(0, 3).join(', ')}${skipped.length > 3 ? ` and ${skipped.length - 3} more` : ''}.` : '';
      if (!events.length) { toast('No dates found in the result.' + left); break; }
      const link = document.createElement('a');
      link.href = resultURL(new Blob([writeCalendar(events, { product: 'Result Dates' })], { type: 'text/calendar' }));
      link.download = 'result-dates.ics';
      link.click();
      const notes = [
        unclear && ` Dates such as ${unclear} were read with the month first.`,
        unzoned && ` Times such as ${unzoned} were taken as local time, because their zone is not known.`,
        shifted && ` Times such as ${shifted} were read as one time with its offset from UTC, not as a time range.`,
        endless && ` Events such as ${endless} last one hour, because the zones of the start and the end are not both known.`,
      ].filter(Boolean).join('');
      toast(`Exported ${events.length} date(s) as result-dates.ics.${notes}${left}`);
      break;
    }
    case 'save-folder': {
      const files = paneOf(control)?.output?.files || [];
      if (!files.length) break;
      try {
        const directory = await window.showDirectoryPicker({ mode: 'readwrite' });
        const { saved, renamed, failed } = await saveToFolder(directory, files);
        if (failed.length) console.warn('Not saved to the folder', failed);
        const some = names => names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');
        toast(`Saved ${saved.length}${failed.length ? ` of ${files.length} files` : saved.length === 1 ? ' file' : ' files'} to the chosen folder.`
          + (renamed.length ? ` New names, because the old ones were taken: ${some(renamed)}.` : '') + (failed.length ? ` Not saved: ${some(failed.map(file => file.name))}.` : ''));
      } catch (error) { if (error?.name !== 'AbortError') toast('Could not save to that folder.'); }
      break;
    }
    case 'screen-ocr': {
      if (!navigator.mediaDevices?.getDisplayMedia) { toast(whyUnavailable('This browser cannot capture the screen.')); break; }
      const pane = paneOf(control);
      try {
        toast('Choose a screen or window to OCR…');
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const video = document.createElement('video');
        video.srcObject = stream;
        await video.play().catch(() => {});
        await new Promise(resolve => { video.onloadedmetadata = resolve; setTimeout(resolve, 1500); });
        const picture = videoPicture(video);
        stream.getTracks().forEach(track => track.stop());
        const blob = await picture.catch(() => { throw new Error('The browser could not save a picture of the screen. Choose a smaller window.'); });
        const { default: Tesseract } = await import('tesseract.js');
        await needFiles('OCR', ['/ocr/worker.min.js']);
        const worker = await Tesseract.createWorker('eng', 1, { workerPath: '/ocr/worker.min.js', corePath: '/ocr', langPath: '/ocr', gzip: true, cacheMethod: 'none' });
        try {
          const { data } = await worker.recognize(blob);
          if (!pane.closed) pane.show({ text: data.text || '(no text recognized)' }, { pressed: true });
        } finally { await worker.terminate().catch(() => {}); }
      } catch (error) { if (error?.name !== 'NotAllowedError') toast('Screen OCR failed: ' + explainFailure(error)); }
      break;
    }
    case 'collapse':
      changePrefs({ collapsed: !state.prefs.collapsed }, true);
      document.querySelector('.shell').classList.toggle('collapsed', state.prefs.collapsed);
      break;
    case 'mobile': setNav(!state.mobileNav); break;
    case 'theme': toggleTheme(); break;
    case 'copy': {
      const pane = paneOf(control);
      copyText(copyableText(pane.output) ?? '');
      break;
    }
    case 'reset-tool': resetPane(paneOf(control)); break;
    case 'copy-link': {
      const pane = paneOf(control);
      if (!pane.form) { copyText(location.origin + location.pathname + toolHref(pane.item.id)); break; }
      const values = pane.values(), opened = 'input' in values && openedInTool(pane.form);
      let encoded = encodeState(values);
      const without = opened && (opened.file.loaded === undefined || !encoded);
      if (without) { delete values.input; encoded = encodeState(values); }
      if (!encoded) { toast('These inputs are too large for a link.'); break; }
      copyText(location.origin + location.pathname + toolHref(pane.item.id) + '?d=' + encoded, leftOut('Link copied', omittedSecrets(pane), without ? opened.file : null));
      break;
    }
    case 'save-preset': {
      const pane = paneOf(control);
      const { item } = pane;
      const name = prompt('Preset name for ' + item.name + ':')?.trim();
      if (!name) break;
      const omitted = omittedSecrets(pane), values = pane.values(), opened = 'input' in values && openedInTool(pane.form);
      if (opened) delete values.input;
      const before = state.presets;
      state.presets = { ...before, [item.id]: { ...(before[item.id] || {}), [name]: values } };
      if (!save('presets', state.presets)) { state.presets = before; toast('Preset not saved. ' + saveProblem()); break; }
      onboardDone('preset');
      refreshPresets(item.id);
      toast(leftOut('Preset saved', omitted, opened?.file) || 'Preset saved.');
      break;
    }
    case 'delete-preset': {
      const pane = paneOf(control);
      const name = pane.root.querySelector('#preset-select').value;
      if (!name) { toast('Choose a preset first.'); break; }
      delete state.presets[pane.item.id]?.[name];
      save('presets', state.presets);
      refreshPresets(pane.item.id);
      toast('Preset deleted.');
      break;
    }
    case 'sample-tool': {
      const pane = paneOf(control);
      if (!pane.item.sample) break;
      if (pane.index === 0) dropLinkValues();
      pane.fill(pane.item.sample);
      const empty = pane.item.fields.find(field => field.type === 'password' && !controlOf(pane.form, field.id).value);
      if (empty) toast(`Sample loaded. Fill in "${empty.label}" and run the tool.`);
      else if (!pane.item.live) toast('Sample loaded. Run the tool.');
      break;
    }
    case 'pin-result': {
      const pane = paneOf(control), text = resultText(pane.output);
      if (pinnedIn(pane)) {
        state.pinned = null;
        pane.result.querySelector('#pinned-diff')?.remove();
        toast('Pin removed.');
      } else if (text == null) toast('Run the tool first, then pin its result.');
      else {
        state.pinned = { tool: pane.item.id, pane: pane.index, text };
        toast('Pinned. Run again to see changes since this run.');
      }
      for (const open of panes) open.root.querySelector('[data-action="pin-result"]')?.setAttribute('aria-pressed', String(pinnedIn(open)));
      break;
    }
    case 'download-all': {
      const files = paneOf(control)?.output?.files || [];
      if (!files.length) break;
      const packed = await packageFiles(files, 'results');
      const url = resultURL(packed.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = packed.name;
      link.click();
      if (packed.note) toast(packed.note);
      break;
    }
    case 'save-back': {
      const file = paneOf(control)?.output?.files?.[Number(control.dataset.saveIndex)];
      if (!file || !window.showSaveFilePicker) break;
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: file.name });
        const writable = await handle.createWritable();
        await writable.write(file.blob);
        await writable.close();
        toast('Saved ' + file.name + '.');
      } catch (error) {
        if (error?.name !== 'AbortError') toast('Save failed: ' + (error?.message || 'unknown error'));
      }
      break;
    }
    case 'send-to': {
      const pane = paneOf(control);
      const panel = pane.root.querySelector('#send-to-panel');
      if (!panel.hidden) { panel.hidden = true; break; }
      const given = await passedOn(pane);
      if (!given) break;
      const { files, text } = given;
      const textTools = text != null ? toolsForText(text, pane.item) : [];
      const fileTools = files.length ? await toolsForFiles(files, pane.item) : [];
      panel.innerHTML = [
        ...textTools.map(tool => `<button type="button" class="button secondary-button" data-send-to="${esc(tool.id)}" data-kind="text">${esc(tool.name)}</button>`),
        ...fileTools.map(tool => `<button type="button" class="button secondary-button" data-send-to="${esc(tool.id)}" data-kind="files">${esc(tool.name)}</button>`),
      ].join('') || `<span class="result-note">${pane.output == null ? 'Run the tool first.' : 'This result holds no text or file that another tool could use.'}</span>`;
      panel.hidden = false;
      break;
    }
    case 'pipeline': {
      const recipe = allPipelines().find(p => p.id === control.dataset.recipe), steps = recipe ? recipeStepsOf(recipe) : [];
      if (!steps.length || !startPipeline(recipe)) break;
      onboardDone('pipeline');
      const [first, second] = steps.map(step => byID.get(step.id)?.name || step.id);
      toast(steps.length === 1 ? `Pipeline: run ${first}.` : `Pipeline: run ${first}, then ${steps.length === 2 ? `${second} runs` : `the other ${steps.length - 1} steps run`} automatically.`);
      break;
    }
    case 'create-collection': {
      const name = document.querySelector('[data-collection-name]')?.value?.trim();
      if (!name) { toast('Give the collection a name first.'); break; }
      if (!changePrefs({ collections: { ...(state.prefs.collections || {}), [name]: [...state.favorites] } })) break;
      toast(`Collection "${name}" saved from your favorites.`);
      emptyFields('input[data-collection-name]');
      redraw({ typed: true });
      break;
    }
    case 'delete-collection': {
      const { [control.dataset.collectionName]: removed, ...collections } = state.prefs.collections || {};
      if (removed && changePrefs({ collections })) redraw({ typed: true });
      break;
    }
    case 'add-service': {
      const name = document.querySelector('[data-service-name]')?.value?.trim();
      const url = document.querySelector('[data-service-url]')?.value?.trim();
      if (!name || !/^https?:\/\//i.test(url || '')) { toast('Give the service a name and an http(s) URL.'); break; }
      if (!changePrefs({ services: [...(state.prefs.services || []), { name, url }] })) break;
      toast('Service added.');
      emptyFields('[data-service-name], [data-service-url]');
      refreshSettings();
      break;
    }
    case 'delete-service':
      if (changePrefs({ services: (state.prefs.services || []).filter((_, index) => index !== Number(control.dataset.serviceIndex)) })) refreshSettings('[data-service-name]');
      break;
    case 'onboard-dismiss':
      changePrefs({ onboardDismissed: true }, true);
      redraw({ typed: true });
      break;
    case 'tray-open': {
      const ids = [...document.querySelectorAll('[data-tray-check]:checked')].map(input => input.value);
      if (!ids.length) { toast('Tick at least one saved file first.'); break; }
      const files = [];
      for (const row of state.recent.filter(entry => ids.includes(entry.id))) files.push(await savedCopy(row));
      if (!files.some(Boolean)) { toast('Those saved copies are no longer in this browser.'); break; }
      await intake(files.filter(Boolean));
      break;
    }
    case 'save-chain-recipe': {
      const chain = panes.filter(pane => pane.item.run);
      if (chain.length < 2) { toast('Recipes need at least two runnable tools in the chain.'); break; }
      const title = chain.map(pane => pane.item.name).join(' → ');
      const steps = chain.map(pane => {
        const { fields, id } = pane.item;
        // The text a step works on comes from the step before it, or from the input of the Recipes page. That input also
        // decides on choices such as Text or ZIP archive, unless the user made one.
        const fed = worksOnText(fields) ? mainTextField(fields) : null, choices = fields.flatMap(field => Object.keys(field.when || {}));
        const values = enteredValues({ fields: fields.filter(field => !['files', 'hidden'].includes(field.type) && field !== fed) }, pane.form);
        for (const field of fields) if (choices.includes(field.id) && values[field.id] === field.value) delete values[field.id];
        return storedStep(recipeStep(id, 'auto', toStep(fields, values)), fields);
      });
      if (!changePrefs({ recipes: [...(state.prefs.recipes || []), { id: 'custom-' + Date.now(), title, text: title, steps, glyph: 'cyan', icon: 'layers' }] })) break;
      const [{ item: { fields }, form }] = chain, main = mainTextField(fields);
      const open = keepsDefault(fields, main) && controlOf(form, main.id).value !== main.value ? ` The recipe takes its input as ${main.label}, so what you entered there is not stored. Set it under Step values to keep it.` : '';
      toast(`Saved as recipe "${title}". Rename or edit it on the Recipes page.${open}`);
      break;
    }
    case 'save-recipe': {
      const title = document.querySelector('[data-recipe-name]')?.value?.trim();
      const stepIds = [document.querySelector('[data-recipe-step1]')?.value, document.querySelector('[data-recipe-step2]')?.value];
      const kind = document.querySelector('[data-recipe-kind]')?.value === 'files' ? 'files' : 'text';
      if (!title || stepIds.some(id => !byID.has(id))) { toast('Name the recipe and pick two tools.'); break; }
      if (!changePrefs({ recipes: [...(state.prefs.recipes || []), { id: 'custom-' + Date.now(), title, text: `${byID.get(stepIds[0]).name} → ${byID.get(stepIds[1]).name}`, steps: [recipeStep(stepIds[0]), recipeStep(stepIds[1], kind)], glyph: 'cyan', icon: 'layers' }] })) break;
      toast(`Recipe "${title}" saved.`);
      emptyFields('[data-recipe-name], [data-recipe-step1], [data-recipe-step2], [data-recipe-kind]');
      redraw({ typed: true });
      break;
    }
    case 'delete-recipe':
      if (changePrefs({ recipes: (state.prefs.recipes || []).filter(r => r.id !== control.dataset.recipeId) })) redraw({ typed: true });
      break;
    case 'drop-pipeline': {
      const recipe = allPipelines().find(p => p.id === control.dataset.recipe);
      if (!recipe || !dropState) break;
      if (startPipeline(recipe, { files: dropState.files, dropCandidates: dropState.candidates })) onboardDone('pipeline');
      break;
    }
    case 'watch-pick': {
      if (!window.showDirectoryPicker) { toast(whyUnavailable('Folder watching needs Chromium with File System Access.')); break; }
      try {
        // The stored folder is for resuming. While a folder is watched, the button changes it.
        const stored = !watchState.handle && !watchState.other && await watchIdb('get').catch(() => null);
        if (stored && await stored.requestPermission({ mode: 'read' }).catch(() => 'denied') === 'granted') {
          await startWatching(stored);
          break;
        }
        const handle = await window.showDirectoryPicker({ mode: 'read' });
        await watchIdb('set', handle).catch(() => {});
        await startWatching(handle);
      } catch { toast('Folder pick cancelled.'); }
      break;
    }
    case 'watch-stop':
      // First of all, so that no other tab goes on with it.
      await watchIdb('delete').catch(() => {});
      // Taking the lock ends watching in another tab as well.
      if (watchState.other) await navigator.locks.request('localkit-watch-folder', { steal: true }, () => {});
      stopWatching();
      changePrefs({ watchName: undefined }, true);
      toast('Folder watching stopped.');
      refreshSettings();
      break;
    case 'add-watch-rule':
      changePrefs({ watchRules: [...(state.prefs.watchRules || []), { ext: '', action: 'drop' }] }, true);
      refreshSettings();
      [...document.querySelectorAll('[data-rule-ext]')].at(-1)?.focus();
      break;
    case 'delete-watch-rule':
      changePrefs({ watchRules: (state.prefs.watchRules || []).filter((_, i) => i !== Number(control.dataset.ruleIndex)) }, true);
      refreshSettings('[data-action="add-watch-rule"]');
      break;
    case 'import-custom': {
      try { new Function('return 1'); }
      catch { toast('Custom tools are disabled by this server security policy. Restart the server with LOCALKIT_ALLOW_CUSTOM_TOOLS=1 to enable them.'); break; }
      let parsed;
      try { parsed = JSON.parse(document.querySelector('[data-custom-json]')?.value || ''); }
      catch { toast('Those definitions are not valid JSON.'); break; }
      const valid = new Map(), refused = [];
      for (const entry of Array.isArray(parsed) ? parsed : [parsed]) {
        try {
          const { start, ...tool } = readCustomTool(entry, isBuiltIn);
          valid.set(tool.id, tool);
        } catch (error) { refused.push(`${customToolName(entry)}, because ${error.message}`); }
      }
      const without = refused.length ? ` Not imported: ${refused.slice(0, 3).join('; ')}${refused.length > 3 ? ` and ${refused.length - 3} more` : ''}.` : '';
      if (!valid.size) { toast(without.trim() || 'No tool definitions found. Each entry needs an id and a run function.', 12000); break; }
      if (!save('custom-tools', [...load('custom-tools', []).filter(entry => !valid.has(entry.id)), ...valid.values()])) { toast('The tools were not imported. ' + saveProblem()); break; }
      reloadWith(`Imported ${valid.size} custom tool${valid.size === 1 ? '' : 's'}.${without}`);
      break;
    }
    case 'export-custom': {
      const url = resultURL(new Blob([JSON.stringify(load('custom-tools', []), null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'localkit-custom-tools.json';
      link.click();
      break;
    }
    case 'delete-custom': {
      const tools = load('custom-tools', []), id = control.dataset.customId;
      if (!confirm(`Delete the custom tool “${customToolName(tools.find(entry => entry.id === id))}”? Export the definitions first if you want to keep it.`)) break;
      if (!save('custom-tools', tools.filter(entry => entry.id !== id))) { toast('The tool was not deleted. ' + saveProblem()); break; }
      reloadWith('Custom tool deleted.');
      break;
    }
    case 'speak-result': {
      if (speechSynthesis.speaking) { speechSynthesis.cancel(); break; }
      const text = resultText(paneOf(control)?.output);
      if (!text) { toast('Nothing to read yet. Run the tool first.'); break; }
      speechSynthesis.cancel();
      speechSynthesis.speak(new SpeechSynthesisUtterance(text.slice(0, 5000)));
      break;
    }
    case 'print-result': {
      // With several tools on the page, only the one whose button was pressed is printed.
      const pane = control.closest('.second-tool');
      pane?.classList.add('is-printed');
      document.body.classList.toggle('print-pane', Boolean(pane));
      addEventListener('afterprint', () => { pane?.classList.remove('is-printed'); document.body.classList.remove('print-pane'); }, { once: true });
      window.print();
      break;
    }
    case 'palette-theme': toggleTheme(); break;
    case 'palette-export': exportProfile(); break;
    case 'palette-settings':
    case 'palette-recent':
    case 'palette-favorites':
    case 'palette-whatsnew':
    case 'palette-admin': {
      const routes = { 'palette-settings': '#/settings', 'palette-recent': '#/recent', 'palette-favorites': '#/favorites', 'palette-whatsnew': '#/whats-new', 'palette-admin': '#/admin' };
      location.hash = routes[control.dataset.action];
      break;
    }
    case 'split-close': {
      location.hash = chainHref(panes.slice(1, paneOf(control).index).map(pane => pane.item.id));
      break;
    }
    case 'qr-page': navigate('qr-generator', { text: location.href }); break;
    case 'drop-default': {
      const ext = control.dataset.dropExt;
      const tool = byID.get(control.dataset.dropTool);
      if (ext && tool) {
        if (changePrefs({ defaultTools: { ...(state.prefs.defaultTools || {}), [ext]: tool.id } })) toast(`Default for .${ext}: ${tool.name}`);
      }
      break;
    }
    case 'drop-send-tab':
      sendToTabs(dropState?.files || []);
      break;
    case 'camera-intake': {
      if (state.cameraAsked) break;
      const askedOn = location.hash;
      let stream;
      state.cameraAsked = true;
      try { stream = await navigator.mediaDevices.getUserMedia({ video: true }); }
      catch { toast(whyUnavailable('Camera access was denied or unavailable.')); break; }
      finally { state.cameraAsked = false; }
      // The question can still be open when the page is left.
      if (location.hash !== askedOn) { stream.getTracks().forEach(track => track.stop()); break; }
      const overlay = document.createElement('div');
      overlay.className = 'camera-intake';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-label', 'Take a photo');
      overlay.innerHTML = '<video autoplay playsinline muted></video><div class="widget-controls"><button type="button" class="button primary-button" data-capture>Capture photo</button><button type="button" class="button secondary-button" data-cancel>Cancel</button></div>';
      document.body.append(overlay);
      const video = overlay.querySelector('video');
      video.srcObject = stream;
      const camera = makeDialog(overlay, { closer: '[data-cancel]', first: '[data-capture]', onClose() { stream.getTracks().forEach(track => track.stop()); overlay.remove(); } });
      camera.open();
      addEventListener('hashchange', camera.close, { once: true });
      const finish = file => { camera.close(); if (file) intake([file]); };
      overlay.querySelector('[data-capture]').addEventListener('click', () => {
        videoPicture(video).then(blob => finish(new File([blob], `camera-${localDateTime().replaceAll(':', '-')}.png`, { type: 'image/png' })), () => { finish(); toast('The browser could not save the photo. Try again.'); });
      });
      break;
    }
    case 'create-profile': {
      const name = createProfile(document.querySelector('[data-profile-name]')?.value);
      if (!name) { toast('Use 1–24 letters, numbers or dashes, and not "main".'); break; }
      await finishAutosaves();
      if (!setProfile(name)) { toast('The profile was not created. ' + saveProblem()); break; }
      toast(`Profile "${name}" created. Reloading…`);
      setTimeout(() => location.reload(), 300);
      break;
    }
    case 'drop-alt': navigate(control.dataset.dropTool, { files: dropState?.files || [], dropCandidates: dropState?.candidates || [] }); break;
    case 'drop-dismiss': dropState = null; control.closest('.drop-banner')?.remove(); break;
    case 'export-profile':
      exportProfile();
      break;
    case 'export-profile-enc': {
      const passphrase = document.querySelector('[data-backup-pass]')?.value || '';
      if (passphrase.length < 6) { toast('Enter a backup passphrase of at least 6 characters first.'); break; }
      await exportProfile(passphrase);
      break;
    }
    case 'storage-info': renderStorageInventory(); break;
    case 'delete-storage-key': {
      const { key } = control.dataset, name = splitKey(key).name;
      if (!confirm(`Delete everything stored under "${name}"? This cannot be undone.`)) break;
      const files = filesOfKey(name), rowButtons = () => [...document.querySelectorAll('.storage-row button')], position = rowButtons().indexOf(control);
      await finishAutosaves();
      localStorage.removeItem(key);
      // Before anything else on this page can store the old value again.
      if (name === 'recipe-draft') draftStored = true;
      takeStored(name);
      const left = files ? await deleteFiles({ profile: currentProfile(), ...files }).catch(() => [null]) : [];
      discardAutosaves(name);
      announceChange();
      // There may be room now for a setting that could not be stored before.
      if (!prefsStored) changePrefs({}, true);
      if (name === 'custom-tools') refreshSettings();
      await renderStorageInventory();
      (rowButtons()[position] || rowButtons().at(-1) || document.querySelector('[data-action="storage-info"]'))?.focus();
      toast(left.length ? `Deleted ${name}, but some of its files could not be deleted.` : files ? `Deleted ${name} and its files.` : `Deleted ${name}.`);
      break;
    }
    case 'delete-leftover-files':
      await Promise.all((await leftoverFiles()).map(file => cachedFile('delete', file.name).catch(() => {})));
      await renderStorageInventory();
      toast('Left-over files deleted.');
      break;
    case 'save-drop-rules': {
      const area = document.querySelector('[data-drop-rules]');
      const rules = [], skipped = [];
      for (const line of area.value.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const match = trimmed.match(/^([a-z0-9.]+)\s*=\s*(\S+)$/i);
        if (match && byID.has(currentId(match[2]))) rules.push({ ext: match[1].toLowerCase().replace(/^\./, ''), tool: currentId(match[2]) });
        else skipped.push(trimmed);
      }
      if (!changePrefs({ dropRules: rules })) break;
      area.defaultValue = dropRulesText();
      // Skipped lines stay in the field to be corrected.
      if (!skipped.length) area.value = area.defaultValue;
      toast(`Saved ${rules.length} drop rule${rules.length === 1 ? '' : 's'}.${skipped.length ? ` Skipped, because each line needs the form extension=tool-id with the id of a tool: ${skipped.join(', ')}` : ''}`);
      break;
    }
    case 'backup-gallery': {
      const entries = loadLibrary();
      if (!entries.length) break;
      const files = [];
      let skipped = 0;
      for (const entry of entries) {
        const blob = await libraryBlob(entry);
        if (!blob) { skipped++; continue; }
        files.push({ name: entry.name || 'file', blob });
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
    case 'check-update': {
      const status = document.querySelector('[data-update-status]');
      const setStatus = html => { if (status) status.innerHTML = html; };
      setStatus('Checking GitHub for the latest release…');
      try {
        const reply = await fetch('/healthz').catch(() => null);
        if (!reply || reply.status >= 500) { setStatus('Could not reach the LocalKit server. Check that it is running. If its address or port was changed, open LocalKit at the new one.'); break; }
        const health = reply.ok ? await reply.json().catch(() => null) : null;
        if (!health) { setStatus('This server does not report a LocalKit version (static hosting?), so update checks do not apply.'); break; }
        const current = String(health.appVersion || health.version || 'dev').replace(/^v/, '');
        if (!/^\d+\.\d+\.\d+/.test(current)) { setStatus('This is a dev build without a version tag, so update checks do not apply.'); break; }
        const latest = await latestRelease();
        if (!latest.reached) { setStatus('Could not reach GitHub to check for updates. Check the internet connection of this device.'); break; }
        if (latest.status === 404) { setStatus('GitHub lists no published LocalKit release yet.'); break; }
        if (!latest.tag) { setStatus(`GitHub did not answer with a release (status ${esc(latest.status)}). It limits how often it can be asked, so try again later.`); break; }
        const tag = String(latest.tag).replace(/^v/, '');
        if (isNewer(tag, current)) setStatus(`Version ${esc(tag)} is available — you have ${esc(current)}. <a href="${esc(latest.url)}" target="_blank" rel="noreferrer">View the release</a>.`);
        else setStatus(`You are up to date: version ${esc(current)} is the latest release.`);
      } catch (error) {
        setStatus(`Could not check for updates: ${esc(error.message)}`);
      }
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
      (buttons()[position] || buttons().at(-1) || document.querySelector('#main')).focus({ preventScroll: true });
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
      const dialog = document.querySelector('#lib-open-dialog');
      if (!entry) sayDeleted();
      if (!entry || !dialog) break;
      dialog.querySelector('[data-lib-dialog-title]').textContent = `Open "${entry.name}" with…`;
      dialog.querySelector('[data-lib-targets]').innerHTML = compatibleTools(entry).map(tool => `<button type="button" class="button secondary-button" data-action="lib-open-target" data-id="${esc(entry.id)}" data-lib-target="${esc(tool.id)}">${glyph(tool.group, customIcons[tool.id])} ${esc(tool.name)}</button>`).join('');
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
          if (libraryKindOf({ ...entry, name: headingEl.textContent }) !== libraryKindOf(entry)) drawLater = true;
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
        headingEl.textContent = name;
        row.querySelector('[data-lib-download]').download = name;
        row.querySelector('[data-action="lib-delete"]').setAttribute('aria-label', `Delete ${name}`);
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
    case 'server-set-password': {
      const input = document.querySelector('[data-server-password]');
      const password = input?.value || '';
      if (password.length < 8) { showServerNotice({ text: ['Password must be at least 8 characters.'] }); input?.focus(); break; }
      if (!confirm('Set this server password? Everyone who uses this LocalKit will have to sign in with it.')) break;
      if (await changeServer({ password }, (_, reply) => ({ text: ['Server password set. Reload the page to sign in with it.', ...lastingNotes(reply)] }))) input.value = '';
      break;
    }
    case 'server-clear-password':
      if (!confirm('Remove the server password? Everyone who can reach this LocalKit can then open it.')) break;
      await changeServer({ clearPassword: true }, (_, reply) => ({ text: ['Server password removed.', ...lastingNotes(reply)] }));
      break;
    case 'save-server': {
      const section = control.closest('section');
      const find = name => section.querySelector(`[data-${name}]`);
      if (!serverPage.info) { showServerNotice({ text: ['The current server settings are not known yet. Try again in a moment, or reload the page.'] }); break; }
      try {
        const [certText, keyText] = await Promise.all(['tls-cert-file', 'tls-key-file'].map(name => find(name).files[0]?.text()));
        const changes = changedSettings({ host: find('bind-select').value, httpPort: find('http-port').value, httpsPort: find('https-port').value, httpsEnabled: find('https-enabled').checked, certText, keyText }, serverPage.info);
        if (!Object.keys(changes).length) { showServerNotice({ text: ['Nothing to apply: these are the current settings.'] }); break; }
        if (await changeServer(changes, (before, reply) => describeChange(before, reply, location))) for (const input of [find('tls-cert-file'), find('tls-key-file')]) { input.value = ''; showChosen(input); }
      } catch (error) { showServerNotice({ text: [error.message] }); }
      break;
    }
    case 'clear-history': clearHistory(); break;
    case 'erase': eraseData(false); break;
    case 'erase-all': eraseData(true); break;
  }
});
// Shows the name of the chosen file beside the label of its button.
const showChosen = (input, name = input.files[0]?.name) => { const label = input.closest('.upload-button')?.querySelector('[data-chosen]'); if (label) label.textContent = name ? `: ${name}` : ''; };
app.addEventListener('change', async ({ target }) => {
  if (drawing) return;
  if (target.id === 'universal-file') intake(takeFiles(target));
  if (target.matches?.('#recipe-files, [data-tls-cert-file], [data-tls-key-file]')) { takeFiles(target, { keep: true }); showChosen(target); }
  if (target.hasAttribute?.('data-send-output')) {
    const pane = paneOf(target);
    const chain = panes.slice(1, pane.index + 1).map(open => open.item.id);
    if (target.value) chain.push(target.value);
    if (chain.length > 6) {
      toast('Six chained tools is the limit.');
      target.value = '';
      return;
    }
    chosenPane = target.value ? pane.index + 1 : 0;
    location.hash = chainHref(chain);
    return;
  }
  if (target.hasAttribute?.('data-profile-select')) {
    await finishAutosaves();
    if (!setProfile(target.value)) { toast('The profile was not changed. ' + saveProblem()); target.value = currentProfile(); return; }
    toast(`Profile "${target.value}" active. Reloading…`);
    setTimeout(() => location.reload(), 300);
    return;
  }
  if (target.id === 'preset-select' && target.value) {
    const pane = paneOf(target);
    const preset = state.presets[pane.item.id]?.[target.value], opened = openedInTool(pane.form);
    if (pane.index === 0) dropLinkValues();
    pane.fill(preset, { keepFile: true });
    const kept = opened && Object.hasOwn(preset || {}, 'input') ? ` ${opened.file.name} stays open, so its text is used.` : '';
    if (kept || !pane.item.live) toast(`Preset loaded.${kept}${pane.item.live ? '' : ' Run the tool.'}`);
    return;
  }
  if (target.id === 'profile-import') {
    const [file] = takeFiles(target);
    if (!file) return;
    showChosen(target, file.name);
    try { await importProfile(file); }
    catch (error) { toast(error.message, 8000); }
    target.value = '';
    showChosen(target, '');
    return;
  }
  if (target.hasAttribute?.('data-rule-ext') || target.hasAttribute?.('data-rule-action')) {
    changePrefs({ watchRules: (state.prefs.watchRules || []).map((rule, index) => ({
      ext: document.querySelector(`[data-rule-ext="${index}"]`)?.value.trim().toLowerCase().replace(/^\./, '') ?? rule.ext ?? '',
      action: document.querySelector(`[data-rule-action="${index}"]`)?.value || rule.action || 'drop',
    })) }, true);
    // The rows now show what is stored, so refreshSettings() leaves them alone.
    for (const row of document.querySelectorAll('.watch-rule-row')) {
      const { ext, action } = state.prefs.watchRules[row.querySelector('[data-rule-ext]').dataset.ruleExt];
      row.querySelector('[data-rule-ext]').defaultValue = ext;
      for (const option of row.querySelector('[data-rule-action]').options) option.defaultSelected = option.value === action;
    }
    return;
  }
  const key = target.dataset.preference;
  if (!key) return;
  const value = target.type === 'checkbox' ? target.checked : target.value;
  const forget = (key === 'copies' || key === 'remember') && !value;
  if (forget) {
    state.recent = key === 'remember' ? [] : state.recent.map(({ copy, ...row }) => ({ ...row, saved: false }));
    save('recent', state.recent);
  }
  if (Object.hasOwn(blocked, key) && value) {
    if (key === 'notify' && globalThis.Notification?.permission === 'default') await Notification.requestPermission().catch(() => {});
    const reason = blocked[key]();
    if (reason) {
      changePrefs({ [key]: false }, true);
      showPreferences();
      toast(reason);
      const note = document.querySelector(`[data-blocked="${key}"]`);
      if (note) note.textContent = reason;
      return;
    }
  }
  changePrefs({ [key]: value, ...(key === 'remember' && !value && { copies: false }) }, true);
  if (forget) await deleteFiles({ profile: currentProfile(), kind: 'recent' }).catch(() => {});
  showPreferences();
  if (key === 'drafts' && !value) await askAboutDrafts();
});
app.addEventListener('focusin', ({ target }) => { if (['search-input', 'catalog-filter'].includes(target.id)) void loadSearchWords(); });
app.addEventListener('input', ({ target }) => {
  if (['search-input', 'catalog-filter'].includes(target.id)) void loadSearchWords();
  if (target.id === 'search-input') drawSearch();
  if (target.id === 'catalog-filter') filterListing(target.value);
});
// On window, so that a Studio on the page handles its own shortcuts first.
window.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !event.defaultPrevented) { event.preventDefault(); openSearch(); return; }
  if (event.key === 'Escape' && state.mobileNav && !event.defaultPrevented) { event.preventDefault(); setNav(false); return; }
  const dialog = document.querySelector('#search-dialog');
  if (!dialog?.open || event.isComposing) return;
  const items = [...dialog.querySelectorAll('.search-item')];
  if (event.key === 'Enter' && document.activeElement.id === 'search-input' && items[searchIndex]) {
    event.preventDefault();
    items[searchIndex].click();
  }
  if (['ArrowDown', 'ArrowUp'].includes(event.key) && items.length) {
    event.preventDefault();
    chooseSearchItem((searchIndex + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
  }
});
document.addEventListener('dragover', event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  document.querySelector('#universal-drop')?.classList.add('dragging');
});
document.addEventListener('dragleave', event => {
  if (!event.relatedTarget) document.querySelector('#universal-drop')?.classList.remove('dragging');
});
document.addEventListener('drop', event => {
  // Areas of a Studio that open a dropped file themselves prevent the default.
  if (!event.dataTransfer.files.length || event.defaultPrevented) return;
  event.preventDefault();
  document.querySelector('#universal-drop')?.classList.remove('dragging');
  if (hasFolder(event.dataTransfer)) toast('To use a folder, drop it on the file field of a tool, such as Folder Size Report.');
  else if (!givenToPage(event.target, [...event.dataTransfer.files])) intake(event.dataTransfer.files);
});
// Files that are dropped or pasted on a page that can use them itself. Returns false if they open a tool.
function givenToPage(target, files) {
  const pane = paneOf(target), input = recipesRoot()?.querySelector('#recipe-files');
  if (input) {
    const chosen = new DataTransfer();
    for (const file of files) chosen.items.add(file);
    input.files = chosen.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    toast(`Input of the recipe: ${namesOf(files)}.`);
    return true;
  }
  if (!pane?.open || !canReceive(pane.item) && pane.item.group !== 'studios') return false;
  void giveToWidget(pane, files);
  return true;
}
// An open Studio keeps the page: it opens the file or says that it cannot.
async function giveToWidget(pane, files) {
  if (await pane.open(files)) return;
  if (pane.item.group === 'studios') toast(`${pane.item.name} cannot open ${namesOf(files)} here. It takes ${STUDIO_TAKES[pane.item.id]}. For another tool, use the home page.`);
  else await intake(files);
}
// On Linux the browser pastes the marked text after a middle click. Outside of a field that is no wish to open it.
let middleClick = false;
addEventListener('mouseup', event => {
  if (event.button !== 1) return;
  middleClick = true;
  setTimeout(() => { middleClick = false; });
}, true);
document.addEventListener('paste', event => {
  if (event.defaultPrevented) return; // a Studio took it
  if (middleClick) return;
  const field = event.target.closest?.('input, textarea, [contenteditable]'), pasted = [...event.clipboardData.files];
  const takesFiles = pane => pane?.attach && pasted.every(file => pane.item.fields.some(field => field.type === 'files' && fieldAccepts(field, file)));
  const pane = pasted.length ? [paneOf(event.target), ...panes].find(takesFiles) : null;
  // A field takes text. Files without text go from there to the recipe, or to a tool on the page that can use them.
  if (field && (!pasted.length || event.clipboardData.getData('text') || !(recipesRoot()?.contains(field) || pane && panes.some(({ root }) => root.contains(field))))) return;
  if (pasted.length) {
    event.preventDefault();
    if (pane) {
      const used = pane.attach(pasted);
      toast(used < pasted.length ? `${pane.item.name} uses ${used} of the ${pasted.length} files.` : `Added to ${pane.item.name}`);
    } else if (!givenToPage(event.target, pasted)) intake(pasted);
    return;
  }
  else {
    const text = event.clipboardData.getData('text'), [view] = currentRoute();
    if (!text.trim()) {
      if (view !== 'tool') toast('The clipboard holds no text or file that LocalKit can open.');
      return;
    }
    if (view === 'tool') {
      event.preventDefault();
      if (!showPasteSuggestions(text, panes[0]?.form)) toast('To use this text here, click into a text field and paste again.');
      return;
    }
    event.preventDefault();
    let id = 'text-analyzer';
    try { JSON.parse(text); id = 'json-studio'; }
    catch { id = detectKind(text)?.ids[0] || id; }
    navigate(id, { text });
  }
});
function showPasteSuggestions(text, anchorEl) {
  document.querySelector('.clipboard-suggest-bar')?.remove();
  const detected = detectKind(text);
  if (!detected) return false;
  const current = anchorEl ? paneOf(anchorEl)?.item.id : currentRoute()[1];
  const ids = detected.ids.filter(id => id !== current).slice(0, 3);
  if (!ids.length) return false;
  const bar = document.createElement('div');
  bar.className = 'clipboard-suggest-bar';
  bar.innerHTML = `<span>${esc(detected.label)}.</span><span>Open in:</span>` +
    ids.map(id => `<button type="button" class="button secondary-button" data-paste-tool="${esc(id)}">${esc(byID.get(id)?.name || id)}</button>`).join('') +
    `<button type="button" class="text-button" data-paste-dismiss>Dismiss</button>`;
  bar.querySelectorAll('[data-paste-tool]').forEach(button => {
    button.onclick = () => navigate(button.dataset.pasteTool, { text });
  });
  bar.querySelector('[data-paste-dismiss]').onclick = () => bar.remove();
  const panel = anchorEl?.closest('.tool-panel') || document.querySelector('#main');
  panel?.prepend(bar);
  return Boolean(panel);
}
document.addEventListener('click', event => {
  const toggle = event.target.closest?.('[data-password-toggle]');
  if (!toggle) return;
  const input = toggle.closest('label')?.querySelector('input');
  if (!input) return;
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  toggle.textContent = show ? 'Hide' : 'Show';
  toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
});
document.addEventListener('paste', event => {
  const form = event.target.closest?.('#tool-form');
  if (!form || event.defaultPrevented) return; // Files went to the tool.
  const element = event.target;
  if (element.hasAttribute('data-secret')) return;
  setTimeout(() => {
    if (!element.isConnected || !element.value?.trim()) return;
    showPasteSuggestions(element.value, form);
  }, 0);
});
// Browsers shrink a page that is too wide for the paper only up to a limit. Tables of results and of rendered documents that
// would still be cut may break their long words, and those with very many columns every word.
addEventListener('beforeprint', () => {
  const tables = [...document.querySelectorAll('.shown-document table, .table-wrap table')];
  const tooWide = () => tables.filter((table) => table.offsetWidth > 850);
  document.body.classList.add('is-measured');
  for (const table of tooWide()) for (const cell of table.querySelectorAll('td, th')) cell.classList.toggle('breaks-words', /\S{30}/.test(cell.textContent));
  for (const table of tooWide()) table.classList.add('breaks-words');
  document.body.classList.remove('is-measured');
});
addEventListener('afterprint', () => { for (const node of document.querySelectorAll('.breaks-words')) node.classList.remove('breaks-words'); });
// The text of an error. When a part of LocalKit could not be loaded, it names the part.
function explainFailure(error, again) {
  const problem = loadProblem(error, pageBuild().leftOut, again);
  // A new release can remove the files that an open tab still needs.
  if (problem) void isReplaced().then(yes => { if (yes) offerReload(true); });
  return problem || String(error?.message || error);
}
async function isReplaced() {
  const { version } = pageBuild();
  const offered = version && (await serverBuild())?.version;
  return Boolean(offered && offered !== version);
}
// Vite reports every import that fails here before the code that asked for it gets the error.
// What the user did not ask for needs no message.
const failedParts = new Set();
window.addEventListener('vite:preloadError', ({ payload }) => {
  if (loadsUnasked) return;
  const part = String(payload?.message), message = explainFailure(payload, failedParts.has(part));
  failedParts.add(part);
  try { payload.message = message; } catch { /* the original text stays */ }
});
window.addEventListener('keydown', event => {
  const target = event.target;
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName) || target?.isContentEditable;
  if (typing || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || layerOpen() || state.mobileNav) return;
  if (!state.prefs.letterKeys) return;
  const view = currentRoute()[0];
  if ((event.key === 'j' || event.key === 'k') && ['', 'browse', 'category', 'favorites', 'recent'].includes(view)) {
    const cards = [...document.querySelectorAll('#main .card-link, #main .category-card')].filter(el => el.offsetParent !== null);
    if (!cards.length) return;
    event.preventDefault();
    // From the marked card, or from the one that Tab reached.
    const control = el => el.closest('a, button');
    const focused = cards.findIndex(el => control(el) === document.activeElement);
    const at = focused >= 0 ? focused : cards.findIndex(el => el.classList.contains('jk-focus'));
    const next = cards[event.key === 'j' ? Math.min(at + 1, cards.length - 1) : Math.max(at - 1, 0)];
    cards.forEach(el => el.classList.toggle('jk-focus', el === next));
    control(next).focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (event.key === 'Enter' && (document.activeElement === document.body || document.activeElement?.id === 'main')) {
    const focused = document.querySelector('#main .jk-focus');
    if (focused) { event.preventDefault(); focused.click(); return; }
  }
  // Studios, games and other widgets use single letters themselves; [data-own-keys] marks one that needs every key.
  if (event.key === '?' && !document.querySelector('[data-own-keys]')) { openShortcuts(); return; }
  if (event.key === 'r' && view !== 'tool') openRandomTool();
});
document.addEventListener('click', event => {
  if (event.target.closest('[data-create-go], [data-create]')) setTimeout(() => window.scrollTo(0, 0), 80);
});
window.addEventListener('pagehide', () => { for (const pane of panes) pane.save?.(); });
// What another app shared, from the service worker, or null.
function takeShare() {
  const worker = navigator.serviceWorker?.controller;
  if (!worker) return Promise.resolve(null);
  return new Promise(done => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }) => done(data);
    worker.postMessage('shared', [port2]);
  });
}
function openShare({ title = '', text = '', url = '', files = [] }) {
  if (files.length) { void intake(files); return; }
  // Android has no field for an address. It arrives as the text.
  if (!url && /^\s*https?:\/\/\S+\s*$/i.test(text)) { url = text.trim(); text = ''; }
  if (url && !text.trim()) { navigate('url-parser', { text: url }); return; }
  // Some apps repeat the title or the address in the text.
  const all = [text.includes(title) ? '' : title, text, text.includes(url) ? '' : url].filter(part => part.trim()).join('\n');
  if (all) navigate('text-analyzer', { text: all });
}
// The place in each page of this tab's history. Browsers go back to it before the page is drawn again, which leaves
// a long list at its top.
const places = new Map();
let historyEntry, historyEntries = 0, leaving = false;
function placeInHistory() {
  historyEntry = history.state?.entry;
  if (!historyEntry) history.replaceState({ ...history.state, entry: historyEntry = `${pageId}.${++historyEntries}` }, '');
  leaving = false;
  return currentRoute()[0] === 'tool' ? 0 : places.get(historyEntry);
}
window.addEventListener('popstate', () => { leaving = true; });
window.addEventListener('scroll', () => { if (!leaving) places.set(historyEntry, window.scrollY); }, { passive: true });
// Shows the page that the address names. The focus moves to its start, unless a control outside the page or on the
// new page has it.
function openPage(place = 0) {
  render();
  window.scrollTo(0, place);
  if (!document.activeElement || document.activeElement === document.body) document.querySelector('#main').focus({ preventScroll: true });
}
window.addEventListener('hashchange', () => {
  for (const dialog of document.querySelectorAll('body > dialog[open]')) dialog.close('cancel');
  setNav(false);
  const place = placeInHistory();
  if (!updateChain()) openPage(place);
});
// The menu also closes when its link leads to the page that is already open.
app.addEventListener('click', event => { if (event.target.closest('.sidebar a')) setNav(false); });
document.querySelector('.skip').addEventListener('click', event => {
  event.preventDefault();
  document.querySelector('#main').focus();
});
// The pages that show a stored value. Star buttons are brought up to date everywhere.
const SHOWN_ON = { favorites: ['', 'favorites'], history: ['recent'], recent: ['', 'recent'], usage: [''], preferences: ['', 'browse', 'gallery'], 'your-files': ['gallery'] };
// Draws the open page again if it shows one of these values.
function showStored(...names) { if (names.some(name => SHOWN_ON[name]?.includes(currentRoute()[0]))) drawWhenFree(); }
// Shows what another tab has stored. This tab can read a new value once the storage event has come; a message can come
// before that. '*' stands for an import or for erasing, which can change everything.
const SHARED_VALUES = ['favorites', 'history', 'recent', 'presets', 'usage', 'preferences', 'your-files', 'recipe-draft'];
const changedValues = new Set();
let everythingUntil = 0;
function takeOver(name) {
  if (!changedValues.size) setTimeout(() => {
    const names = changedValues.has('*') ? SHARED_VALUES : [...changedValues], fresh = storedState(), [view] = currentRoute();
    changedValues.clear();
    for (const name of names) takeStored(name, fresh);
    showStored(...names);
    if (view === 'recipes' && names.includes('preferences')) refreshRecipes();
  }, 50);
  changedValues.add(name);
}
window.addEventListener('storage', ({ key, newValue }) => {
  if (!key?.startsWith('localkit:') || splitKey(key).profile !== currentProfile()) return;
  const { name } = splitKey(key);
  if (Date.now() < everythingUntil) takeOver('*');
  // Each tab has its own draft of a recipe. Only an erased one is taken over.
  else if (SHARED_VALUES.includes(name) && (name !== 'recipe-draft' || newValue === null)) takeOver(name);
});
try {
  new BroadcastChannel('localkit-state').addEventListener('message', ({ data }) => {
    if (data?.key !== '*' || data.page === pageId) return;
    everythingUntil = Date.now() + 5000;
    takeOver('*');
  });
} catch { /* BroadcastChannel unavailable */ }
(async () => {
  try {
    const handle = await watchIdb('get');
    // Version 1.1.0 forgot the folder on 'Stop watching' but kept its name.
    if (!handle && state.prefs.watchName) { changePrefs({ watchName: undefined }, true); showWatchStatus(); }
    if (handle && await handle.queryPermission({ mode: 'read' }) === 'granted') await startWatching(handle, false);
  } catch { /* no saved watch folder */ }
})();
placeInHistory();
render();
const news = secretsRemoved ? ['Passwords and keys are no longer stored. They were removed from your presets and recipes.'] : [];
const message = tabStore.take('lk-message');
if (message) news.unshift(message);
if (news.length) toast(news.join(' '), news.join(' ').length > 40 ? 12000 : undefined);
{
  const query = new URLSearchParams(location.search);
  if (['shared', 'title', 'text', 'url'].some(name => query.has(name))) {
    history.replaceState(history.state, '', location.pathname + location.hash);
    if (query.has('shared')) void takeShare().then(share => share ? openShare(share) : toast('Nothing arrived. Please share it again.'));
    else openShare(Object.fromEntries(query));
  }
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async params => {
      const handles = params?.files || [];
      if (!handles.length) return;
      const files = await Promise.all(handles.map(handle => handle.getFile().catch(() => null)));
      intake(files.filter(Boolean));
    });
  }
}
(window.requestIdleCallback || (action => setTimeout(action, 2000)))(loadSearchWords);
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const keepForOffline = () => navigator.serviceWorker.ready.then(({ active }) => active.postMessage('keep'));
  navigator.serviceWorker.addEventListener('controllerchange', async () => {
    void keepForOffline();
    if (!await isReplaced()) return;
    navigator.setAppBadge?.(1).catch(() => {});
    offerReload(false);
  });
  navigator.serviceWorker.register('/sw.js').then(keepForOffline).catch(() => {});
}
