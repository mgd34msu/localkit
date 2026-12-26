import './shared/canvas-memory.js';
import '@fontsource-variable/manrope/wght.css';
import '@fontsource-variable/space-grotesk/wght.css';
import './styles/code-font.css';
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
import { goneFiles, hasChanged, watchFiles } from './shared/changed-files.js';
import { icon } from './icons.js';
import { groups, groupSections, quick, customIcons, aliases, referenceEntries, subcategoryOf, subcategoryRules } from './catalog.js';
import { load, save, saveProblem, onSaveProblem, announceChange, pageId, clearPreferences, dropLast, cachedFile, copyName, currentProfile, deleteFiles, fileCopy, fileName as storedName, leftoverFiles, LIBRARY_LIMIT, listProfiles, createProfile, profileKeys, RECENT_LIMIT, releaseCopies, rowsOf, setProfile, splitKey, storedFiles, waitsForTab, encryptText, decryptText } from './storage.js';
import { BACKUP_FILES_LIMIT, createBackup, restoreBackup } from './backup.js';
import { deleteWhenClosed, discardAutosaves, finishAutosaves, releaseFiles } from './autosave.js';
import { droppedFolders, hasFolder, openedFolder } from './shared/folders.js';
import { filesFor, fitText, shareFiles } from './shared/file-routing.js';
import { watchFolder } from './shared/folder-watch.js';
import { customToolName, readCustomTool } from './shared/custom-tools.js';
import { readText } from './shared/decode.js';
import { imageBlob } from './shared/canvas.js';
import { base64url, localDateTime, utf8 } from './tools/schema.js';
import { openShownLink } from './shared/shown-links.js';
import { followTextFile, openedFile, textFileField } from './shared/open-text.js';
import { setDirection } from './shared/direction.js';
import { withRemovedNotes } from './shared/removed-notes.js';
import { checkAddresses, isNewer, latestRelease } from './shared/requests.js';
import { changedSettings, describeChange, lastingNotes, listensOn } from './shared/server-settings.js';
import { activeShortcuts, esc, followColorFields, followFieldSteps, layerOpen, makeDialog, onBackButton, onFiles, setDisabled, showFocused, takeFiles, whyUnavailable } from './shared/studio.js';
import { dropStrayPresses } from './shared/second-press.js';
import { isSecret, isSecretValue, collectValues, storedStep, removeStoredSecrets, toStep, fromStep, mainTextField, fileInsteadOfText, controlName, controlOf, fieldOf } from './shared/fields.js';
import { fileText } from './shared/results.js';
import { say, sayMessage, sayMissed, resultInWords } from './shared/spoken.js';
import { forgetReading } from './shared/decode.js';
import { showEncodings } from './shared/encoding-choice.js';
import { amount, choiceFor, fillStep, freeTitle, keepsDefault, place, runSteps, stepTextField, worksOnText } from './shared/recipes.js';
import { withLongWork } from './shared/long-work.js';
import { loadProblem, needFiles, ofEngine, showLoading, showLoadProblem } from './shared/loading.js';
import { createToolSearch, useSearchWords } from './shared/search.js';
import searchWordsUrl from './search-words.json?url';
import { currentId, RETIRED } from './shared/retired.js';
import { playStream } from './shared/stream-video.js';
import { KEEP_OPEN } from './shared/leaving.js';
import { isTouchSafari } from './shared/touch-safari.js';
import { CHANGED_SINCE, fitDrawing, fromDisk, freshValues, currentValues, toast, resultURL, size, showNotice, groupHref, glyph, toolHref, currentRoute, heading, numberLimits, typesOf, shownType, revokeURLs, resultURLs, app, empty, keepFocus, pageStart, updateChildren, refreshParts, holdsSecret, learnAll, fieldAccepts, numberProblem, explainFailure, learnTypes, copyText, drawing, isReplaced, offerReload } from './page-parts.js';
import { router, canReceive, galleryPage, hydrateLibrary, dropCandidates, handedOver, openedBy, recordGallery, createYourFiles, passedOn, recordLibraryFile, libraryAction, STUDIO_TAKES, detectKind } from './your-files.js';
import { pinnedIn, markOutdated, createResultView, presentationControls, showProblem, showResult, showOutdated, resultAction, loadsUnasked } from './result-view.js';
import { recipePanes, allPipelines, allRecipes, recipeStepsOf, createRecipesPage, closeRecipeResults, recipesPage, wireRecipesPage, recipeRun, withSecrets, explainStep, takeStoredDraft, recipeStep, draftErased, recipesRoot, refreshRecipes } from './recipes-page.js';

const modules = import.meta.glob(['./tools/*.js', '!./tools/*-worker.js', '!./tools/schema.js'], { eager: true, import: 'tools' });
const definitions = withRemovedNotes(withLongWork(Object.assign({}, ...Object.values(modules).filter(Boolean))));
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
  'wifi-qr': { ssid: 'Home network', pass: 'example password' },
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
  list(key) { try { return JSON.parse(this.take(key)) || []; } catch { return []; } },
  put(key, value) { try { sessionStorage.setItem(key, value); return true; } catch { return false; } },
};
let secretsRemoved = false;
try { secretsRemoved = removeStoredSecrets(localStorage, id => definitions[id]?.fields); } catch { /* storage unavailable */ }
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
// Safari on an iPhone zooms in on every field with letters below 16 pixels and stays that way, so that the page is cut off
// at the right. This keeps it from doing that, and two fingers still zoom. Other browsers would also stop the fingers.
if (isTouchSafari) document.querySelector('meta[name=viewport]').content += ', maximum-scale=1';
const hotkey = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
let dropState = null;
let lastCountedTool = null;
// The tools on a tool page. Pane 0 is the tool in the address, each following pane receives the output of the one
// before it. A pane holds everything that belongs to its tool: element, form, result, run counter, download addresses.
const panes = [];
const paneOf = element => [...panes, ...recipePanes].find(pane => pane.root.contains(element)) || panes[0];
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
// The file whose text a tool shows in its text box, or null.
const openedInTool = form => openedFile(form && controlOf(form, 'input'));
// Drafts, presets and links leave out secret fields, hidden ones, whose value belongs to the tool, and the text that a tool for passwords or keys passed on.
const notStored = (pane, field) => isSecretValue(field, controlOf(pane.form, field.id)?.value) || pane.secretText && [mainTextField(pane.item.fields), pane.secretField].includes(field);
const storableValues = pane => ({ ...enteredValues({ fields: pane.item.fields.filter(field => !['files', 'hidden'].includes(field.type) && !notStored(pane, field)) }, pane.form), ...freshValues(pane.item) });
// keepFile: an opened file and its text stay, and the text among the values waits until the file is removed. passwords: an
// empty password field is filled too, which only a sample does.
function applyValues(item, form, values, { keepFile = false, passwords = false } = {}) {
  values = currentValues(item, values);
  const opened = keepFile && openedInTool(form);
  for (const [key, value] of Object.entries(values || {})) {
    const field = item.fields.find(itemField => itemField.id === key);
    const control = controlOf(form, key);
    if (!field || !control || value == null || ['files', 'hidden'].includes(field.type) || field.type === 'password' && (!passwords || control.value)) continue;
    if (field.type === 'checkbox') control.checked = Boolean(value);
    else if (opened && key === 'input') opened.earlier = String(value);
    else {
      const before = control.value;
      control.value = value;
      setDirection(control);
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
  const studioName = ({ slot, profile }) => (STUDIO_NAMES[slot.replace(/(?<!\d)\d+$/, '')] || slot) + (profile === currentProfile() ? '' : ` (profile ${profile})`);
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
// Also goes when everything is saved again.
onSaveProblem(message => {
  if (!message) { document.querySelector('#storage-notice')?.remove(); return; }
  showNotice('storage-notice', true, `${message} Your last change or file copy was not saved.`, '<a class="button secondary-button" href="#/settings">Open Settings</a>');
});
// An iPhone does not ask before it closes a page.
addEventListener(KEEP_OPEN, ({ detail: isUnsaved }) => {
  if (isUnsaved) showNotice('keep-open-notice', false, 'Something on this page is not saved yet. Keep the page open, or it is lost.');
  else document.querySelector('#keep-open-notice')?.remove();
});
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
        <div class="top-actions"><button data-action="random-tool" class="icon-button" aria-label="Open a random tool" title="Random tool (R)">${icon('shuffle', 18)}</button><button data-action="shortcuts" class="icon-button" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">${icon('keyboard', 18)}</button><button data-action="theme" class="icon-button theme-button" aria-label="Toggle light and dark mode" title="Toggle light and dark mode">${icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', 18)}</button></div>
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
    <button type="button" data-star="${esc(item.id)}" class="icon-button favorite ${saved ? 'is-favorite' : ''}" aria-pressed="${saved}" aria-label="${saved ? 'Remove' : 'Add'} favorite ${esc(item.name)}" title="${saved ? 'Remove' : 'Add'} favorite ${esc(item.name)}">${icon('star', 17)}</button>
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
  const collectionsHtml = `<section class="section"><div class="section-head"><div><h2>${icon('layers', 20)} Collections</h2><p>Save your favorites as a named set for quick filtering.</p></div></div><div class="widget-controls"><input data-collection-name placeholder="Collection name" aria-label="Collection name"><button type="button" class="button secondary-button" data-action="create-collection" ${favorites.length ? '' : 'disabled'}>Save favorites as collection</button></div>${Object.entries(collections).map(([name, ids]) => `<div class="collection-row"><div class="section-head"><h3>${esc(name)}</h3><span><a class="subtle-link" href="#/browse?collection=${encodeURIComponent(name)}" aria-label="View all in ${esc(name)}">View all</a> <button type="button" class="text-button" data-action="delete-collection" data-collection-name="${esc(name)}" aria-label="Delete ${esc(name)}">Delete</button></span></div>${cards(ids.map(id => byID.get(id)).filter(Boolean).slice(0, 8), true)}</div>`).join('')}</section>`;
  const tray = state.recent.filter(row => row.saved);
  const trayHtml = tray.length ? `<section class="section"><div class="section-head"><div><h2>${icon('file', 20)} File tray</h2><p>Saved copies kept in this browser. Tick files and open them in a tool.</p></div></div><div class="tray-list">${tray.map(row => `<label class="tray-row"><input type="checkbox" data-tray-check value="${esc(row.id)}"><span><strong>${esc(row.name)}</strong><small>${size(row.size)}</small></span></label>`).join('')}</div><button type="button" class="button primary-button" data-action="tray-open">Open ticked files</button></section>` : '';
  const pipelineCards = allPipelines().map(p => `<button type="button" class="tool-card compact-card pipeline-card" data-action="pipeline" data-recipe="${esc(p.id)}"><span class="card-link"><span class="glyph ${esc(p.glyph || 'lime')}">${icon(p.icon || 'layers', 19)}</span><span><h3>${esc(p.title)}</h3><p>${esc(p.text)}</p></span></span></button>`).join('');
  const toolChoices = predicate => catalog.filter(predicate).map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  const recipeBuilder = `<div class="recipe-builder"><label class="recipe-field">Name<input data-recipe-name placeholder="Recipe name"></label><label class="recipe-field recipe-field-main">First tool<select data-recipe-step1>${toolChoices(t => t.fields?.some(f => f.type === 'files'))}</select></label><span class="recipe-arrow" aria-hidden="true">→</span><label class="recipe-field recipe-field-main">Then<select data-recipe-step2>${toolChoices(t => t.fields?.some(f => f.type === 'textarea' || f.type === 'files'))}</select></label><label class="recipe-field recipe-field-kind">Pass on<select data-recipe-kind aria-label="What to pass on"><option value="text">text result</option><option value="files">result files</option></select></label><button type="button" class="button secondary-button" data-action="save-recipe">Save recipe</button></div>${(state.prefs.recipes || []).map(r => `<p class="muted own-recipe">${esc(r.title)} <button type="button" class="text-button" data-action="delete-recipe" data-recipe-id="${esc(r.id)}" aria-label="Delete ${esc(r.title)}">delete</button></p>`).join('')}`;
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
      <h1 tabindex="-1">Keep your data <em>yours<span>.</span></em></h1>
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
// Fills in the filter of a listing again.
function showFiltered(query) {
  const filter = query && document.querySelector('#catalog-filter');
  if (!filter) return;
  filter.value = query;
  filterListing(query);
}
function recentFiles(entries) {
  return `<div class="recent-list">${entries.map(file => `<div class="recent-row">${glyph(byID.get(file.tool)?.group || 'files')}<div><strong>${esc(file.name)}</strong><small>${size(file.size)} · ${esc(new Date(file.time).toLocaleDateString())}</small></div><button class="button secondary-button" data-reopen="${esc(file.id)}" aria-label="${file.saved ? 'Reopen' : 'Open tool for'} ${esc(file.name)}">${file.saved ? 'Reopen' : 'Open tool'}</button></div>`).join('')}</div>`;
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
// Several rules can have the same extension, or none yet, so their buttons and fields say the number too.
const removeRuleName = (ext, index) => `Remove rule ${index + 1}${ext ? ` for ${ext}` : ''}`;
function watchRulesHtml() {
  const options = selected => `<option value="drop" ${selected === 'drop' ? 'selected' : ''}>Matching tool (drop routing)</option>${allPipelines().map(p => `<option value="recipe:${esc(p.id)}" ${selected === 'recipe:' + p.id ? 'selected' : ''}>Recipe: ${esc(p.title)}</option>`).join('')}${catalog.filter(t => t.fields?.some(f => f.type === 'files')).map(t => `<option value="tool:${esc(t.id)}" ${selected === 'tool:' + t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}`;
  return (state.prefs.watchRules || []).map((rule, index) => `<div class="widget-controls watch-rule-row" role="group" aria-label="Rule ${index + 1}"><label class="settings-field">Extension<input data-rule-ext="${index}" value="${esc(rule.ext || '')}" placeholder="log"></label><label class="settings-field watch-rule-action">Then<select data-rule-action="${index}">${options(rule.action || 'drop')}</select></label><button type="button" class="text-button" data-action="delete-watch-rule" data-rule-index="${index}" aria-label="${esc(removeRuleName(rule.ext, index))}">Remove</button></div>`).join('');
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
  return `${heading("What's new", 'What version 1.2.0 changed.')}
  <div class="settings-list info-list">
    <section><div><h2>Correct results</h2><p>Every tool and Studio was reviewed and tested, many of them against other programs, and what was wrong is corrected. Redacted, deleted and left-out PDF content is really gone from the file, long numbers and amounts stay exact, and tools name what they could not read or keep.</p></div>${icon('check')}</section>
    <section><div><h2>Your work stays</h2><p>Studios store an edit a moment after you make it, also when the page closes then. The last five projects of each Studio can be opened again, and two open tabs no longer overwrite each other.</p></div>${icon('layers')}</section>
    <section><div><h2>Secrets are not stored</h2><p>Passwords, keys, tokens and recovery phrases no longer end up in drafts, presets, links, recipes or Your Files. A recipe asks for them when it runs.</p></div>${icon('lock')}</section>
    <section><div><h2>Files</h2><p>Tools open more files: old text encodings, HEIC, TIFF and Photoshop pictures, damaged archives, protected PDFs. Your Files keeps the results of runs that you start, and a switch in Settings turns that off.</p></div>${icon('upload')}</section>
    <section><div><h2>Offline</h2><p>On localhost or HTTPS, LocalKit works offline after the first visit. The large engines, such as FFmpeg and TeX, are kept once you have used them. When a part of LocalKit cannot be loaded, the tool says so and can be run again.</p></div>${icon('download')}</section>
    <section><div><h2>For whoever runs the server</h2><p>Without a password, another device needs the setup code from the server log to change server settings. In Docker, settings and certificates stay in a volume. The self-host guide has the details.</p></div>${icon('server')}</section>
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
// The text of a text box is not part of the markup, because Safari takes a minute to read 500,000 lines there. wireForm() fills it in.
function fieldMarkup(field) {
  const { id, label, type, value, options, accept, multiple, placeholder } = field;
  const name = esc(controlName(id)), secret = isSecret(field) ? 'data-secret autocomplete="off" spellcheck="false"' : '';
  if (type === 'hidden') return `<input name="${name}" type="hidden" value="${esc(value)}">`;
  if (type === 'files') return `<div class="form-field file-field"><label class="file-select">${icon('upload', 20)}<span>${esc(label)}</span><input name="${name}" type="file" ${accept ? `accept="${esc(accept)}"` : ''} ${multiple ? 'multiple' : ''} ${field.directory ? 'webkitdirectory multiple' : ''}></label><div class="selected-files" data-selected="${esc(id)}"></div></div>`;
  if (type === 'checkbox') return `<label class="check-field"><input name="${name}" type="checkbox" ${value ? 'checked' : ''}> <span>${esc(label)}</span></label>`;
  const attrs = numberLimits(field);
  return `<label class="form-field"><span>${esc(label)}</span>${type === 'textarea' ? `<textarea name="${name}" data-direction placeholder="${esc(placeholder)}" ${secret || 'spellcheck="false"'}></textarea>` : type === 'select' ? `<select name="${name}">${options.map(option => { const [key, display] = Array.isArray(option) ? option : [option, option]; return `<option value="${esc(key)}" ${String(key) === String(value) ? 'selected' : ''}>${esc(display)}</option>`; }).join('')}</select>` : `<input name="${name}" type="${type}" ${['text', 'search'].includes(type) ? 'data-direction' : ''} value="${esc(value)}" placeholder="${esc(placeholder)}" ${attrs} ${secret}>${type === 'password' ? '<button type="button" class="text-button password-toggle" data-password-toggle aria-label="Show password">Show</button>' : ''}</label>`}${type === 'number' || !['textarea', 'select'].includes(type) ? '' : '</label>'}`;
}
function dropBanner(item) {
  if (!dropState?.files?.length) return '';
  const files = dropState.files;
  const label = files.length === 1 ? `${esc(files[0].name)} (${size(files[0].size)})` : `${files.length} files`;
  const alternatives = dropState.candidates.filter(id => id !== item.id && byID.has(id)).slice(0, 6);
  const ext = router().type(files[0], typesOf(files[0]));
  const buttons = alternatives.map(id => `<span class="drop-alt"><button type="button" class="button secondary-button" data-action="drop-alt" data-drop-tool="${esc(id)}">${esc(byID.get(id).name)}</button><button type="button" class="icon-button" data-action="drop-default" data-drop-tool="${esc(id)}" data-drop-ext="${esc(ext)}" title="Always open .${esc(ext)} files in ${esc(byID.get(id).name)}" aria-label="Always open .${esc(ext)} files in ${esc(byID.get(id).name)}">${icon('star', 13)}</button></span>`).join('');
  const seen = files.length === 1 ? state.recent.find(row => row.name === files[0].name && row.size === files[0].size) : null;
  const seenText = seen && seen.tool !== item.id && byID.has(seen.tool) ? `, last opened in ${esc(byID.get(seen.tool).name)}` : '';
  const pipelineButtons = allPipelines().filter(p => dropState.candidates.includes(recipeStepsOf(p)[0]?.id)).map(p => `<button type="button" class="button secondary-button" data-action="drop-pipeline" data-recipe="${esc(p.id)}">Pipeline: ${esc(p.title)}</button>`).join('');
  return `<div class="drop-banner">${icon('file', 16)}<span>Dropped <strong>${label}</strong>${seenText} <span data-drop-preview></span>${alternatives.length ? ' — also works in:' : ' — no other tool accepts this file type.'}</span><span class="drop-alts">${buttons}</span>${pipelineButtons}<button type="button" class="button secondary-button" data-action="drop-send-tab">Send to another tab</button><button type="button" class="icon-button" data-action="drop-dismiss" aria-label="Dismiss">${icon('close', 15)}</button></div>`;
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
    fitDrawing(host.firstChild, type === file.type ? file : new Blob([file], { type }));
  } else if (typesOf(file).includes('txt') || !typesOf(file).length && (type.startsWith('text/') || /\.(json|csv|md|txt|html|xml|ya?ml|toml|log|ndjson)$/i.test(file.name))) {
    readText(file.slice(0, 2048)).then(text => { if (host.isConnected) host.textContent = '"' + text.replace(/\s+/g, ' ').trim().slice(0, 70) + '"'; }).catch(() => {});
  }
}
const receiverOptions = nextId => catalog.filter(item => canReceive(item) || item.id === nextId).map(item => `<option value="${esc(item.id)}" ${nextId === item.id ? 'selected' : ''}>${esc(item.name)}</option>`).join('');
const presetOptions = item => `<option value="">Choose a preset…</option>${Object.keys(state.presets[item.id] || {}).map(name => `<option value="${esc(name)}">${esc(name)}</option>`).join('')}`;
// Tools of the same subcategory first, the others of the category after them, each time those next to the tool in the catalog.
function relatedTools(item) {
  const group = catalog.filter(tool => tool.group === item.group), at = group.indexOf(item), kind = subcategoryOf(item);
  const away = new Map(group.map((tool, index) => [tool, Math.abs(index - at) + (subcategoryOf(tool) === kind ? 0 : group.length)]));
  return group.filter(tool => tool !== item).sort((a, b) => away.get(a) - away.get(b)).slice(0, 6);
}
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
  <section class="tool-panel output-panel"><div class="panel-heading"><h2>Result</h2><span class="result-tools"><button data-action="speak-result" class="icon-button" aria-label="Listen to result" title="Listen to result">${icon('media', 17)}</button><button data-action="print-result" class="icon-button" aria-label="Print result" title="Print result">${icon('printer', 17)}</button><button data-action="send-to" class="icon-button" aria-label="Send result to another tool" title="Send result to another tool">${icon('arrow', 17)}</button><button data-action="pin-result" class="icon-button" aria-pressed="${pinnedIn({ item, index: paneIndex })}" aria-label="Pin this result for comparison" title="Pin this result for comparison">${icon('pin', 17)}</button><button data-action="copy-rich" class="icon-button" aria-label="Copy result as rich text" title="Copy result as rich text" hidden>${icon('clipboard', 17)}</button><button data-action="qr-result" class="icon-button" aria-label="Show result as QR code" title="Show result as QR code" hidden>${icon('qr', 17)}</button><button data-action="ics-export" class="icon-button" aria-label="Export dates in the result as a calendar file" title="Export dates in the result as a calendar file" hidden>${icon('calendar', 17)}</button><button data-action="save-folder" class="icon-button" aria-label="Save all result files into a folder" title="Save all result files into a folder" hidden>${icon('folder', 17)}</button><button data-action="screen-ocr" class="icon-button" aria-label="OCR text from a screen capture" title="OCR text from a screen capture">${icon('scan', 17)}</button><button data-action="download-all" class="icon-button" aria-label="Download all files as a ZIP archive" title="Download all files as a ZIP archive" hidden>${icon('archive', 17)}</button><button data-action="copy" class="icon-button" aria-label="Copy result" title="Copy result" hidden>${icon('copy', 17)}</button></span></div><div id="send-to-panel" class="send-panel" hidden></div><div class="encoding-choices" data-encodings hidden></div><div id="result" class="result"><div class="result-empty">${icon('layers', 25)}<p>Results appear here.</p></div></div>${item.secret ? '<p class="muted not-kept">Results of this tool are not kept in Your Files.</p>' : ''}<details class="log-drawer"><summary>Progress log</summary><ol id="tool-log"></ol></details></section></div>
  <section id="run-history" class="section" hidden><div class="section-head"><h2>Run history</h2><p>Restore an earlier result from this visit.</p></div><div class="history-chips"></div></section>` : ''}
  <section class="section related"><div class="section-head"><h2>Related tools</h2><a class="subtle-link" href="${groupHref(item.group)}">${groups[item.group].name} ${icon('chevron', 15)}</a></div>
  ${cards(relatedTools(item), true)}</section>`;
}
function paneMarkup(item, index, nextId) {
  const page = toolPage(item, index, nextId);
  return index ? `<div class="section-head"><h2>Next tool</h2><button type="button" class="button secondary-button" data-action="split-close">Close</button></div>${page}` : page;
}
createRecipesPage({ state, catalog, byID, changePrefs });
function render() {
  setNav(false);
  closeRecipeResults(); // Takes over the last edits, which needs the page they were made on.
  closePanes(0);
  closedValues.clear();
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
    const keys = history.state?.panes || [];
    openPane(item, main.firstElementChild, pending, keys[0]);
    chain.forEach((id, index) => addPane(id, chain[index + 1], keys[index + 1]));
    notePanes();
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
  shownAt = location.hash;
}
// Each entry of the browser's history names the tools of its chain by `key`, so that Back and Forward find the right one of
// two equal tools. `closedValues` holds what was entered in a tool that was closed on this page, for the case that it comes back.
let paneCount = 0;
const newKey = () => `${pageId}.${++paneCount}`, closedValues = new Map();
const notePanes = () => history.replaceState({ ...history.state, panes: panes.map(pane => pane.key) }, '');
function openPane(item, root, pending, key = newKey()) {
  const pane = {
    index: panes.length, item, root, key, form: null, result: null, runID: 0, controller: null, urls: new Set(), output: null,
    // The draft belongs to the first pane of a tool, in case the tool is used twice in a chain.
    hasDraft: panes.every(open => open.item.id !== item.id), secretInput: Boolean(pending?.secret), secretText: false,
    outdated: '', inputNote: '', cleanup: null, closed: false, refocus: false, fed: 0, pipeline: item.run && pending?.pipeline || null,
  };
  panes.push(pane);
  Object.assign(pane, item.run ? wireForm(pane, pending) : wireWidget(pane, pending?.files));
  return pane;
}
function addPane(id, nextId, key, before = null) {
  const root = document.createElement('section');
  root.className = 'second-tool';
  root.dataset.pane = panes.length;
  if (panes.length === 1) root.id = 'second-tool';
  root.innerHTML = paneMarkup(byID.get(id), panes.length, nextId);
  document.querySelector('#main').insertBefore(root, before);
  return openPane(byID.get(id), root, null, key);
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
// Gives the last tools of a chain their new places, from `first` on, when the number of tools before them changes. Their
// earlier runs and their pinned result go with them, and take the place of those of an equal tool that was there.
function movePanes(following, first) {
  const name = (pane, tool) => `${pane} ${tool}`, taken = new Set(following.map((pane, at) => name(first + at, pane.item.id)));
  const places = new Map(following.map((pane, at) => [name(pane.index, pane.item.id), first + at]));
  const move = kept => {
    const old = name(kept.pane, kept.tool);
    if (!places.has(old)) return !taken.has(old);
    kept.pane = places.get(old);
    return true;
  };
  state.runHistory = state.runHistory.filter(move);
  if (state.pinned && !move(state.pinned)) state.pinned = null;
  following.forEach((pane, at) => {
    pane.index = pane.root.dataset.pane = first + at;
    pane.root.id = pane.index === 1 ? 'second-tool' : '';
    const select = pane.root.querySelector('[data-send-output]');
    if (select) select.dataset.pane = pane.index;
  });
}
function resetPane(pane) {
  pane.end?.('stopped');
  pane.stop?.();
  closePane(pane);
  if (pane.hasDraft) save('draft:' + pane.item.id, null);
  const following = panes.splice(pane.index);
  pane.root.innerHTML = paneMarkup(pane.item, pane.index, following[1]?.item.id);
  if (pane.index === 0) dropLinkValues();
  const fresh = openPane(pane.item, pane.root, pane.pipeline && { pipeline: { ...pane.pipeline, given: null } }, pane.key);
  panes.push(...following.slice(1));
  noteEarlier(pane.index + 1, `${pane.item.name} was reset. This result is for earlier input.`);
  fillDropPreview();
  fresh.start?.();
  pane.root.querySelector('[data-action="reset-tool"]')?.focus({ preventScroll: true });
}
function chainHref(ids) {
  const params = [openRoute.popout && 'popout=1', ids.length && 'chain=' + ids.map(id => encodeURIComponent(id)).join(',')].filter(Boolean);
  return toolHref(panes[0].item.id) + (params.length ? '?' + params.join('&') : '');
}
// Adds and removes tools behind the first one without touching the tools that stay, so their files and results
// remain, also behind a tool that was closed or replaced. Returns false if the address now names something else and
// the page has to be drawn again. Which of two equal tools goes is said by `closedPane` when one was closed, and by the entry
// of the browser's history after Back and Forward.
let chosenPane = 0, closedPane = null;
function updateChain() {
  const [view, id, values, params] = currentRoute();
  const chosen = chosenPane, closed = closedPane;
  chosenPane = 0;
  closedPane = null;
  if (view !== 'tool' || !panes.length || state.pending || id !== openRoute.id || values && values !== openRoute.values || (params.get('popout') === '1') !== openRoute.popout) return false;
  const chain = routeChain();
  const noted = history.state?.panes, keys = noted?.length === chain.length + 1 ? noted.slice(1) : [];
  // Whether the tool at `from` places from the end of the chain, or from its start, is the one that is open there.
  const stays = from => { const pane = panes.slice(1).at(from); return pane?.item.id === chain.at(from) && pane !== closed && (!keys.length || keys.at(from) === pane.key); };
  const both = Math.min(chain.length, panes.length - 1);
  let same = 0, kept = 0;
  while (same < both && stays(same)) same++;
  while (same + kept < both && stays(-1 - kept)) kept++;
  const following = panes.splice(panes.length - kept);
  const focusLost = panes.slice(same + 1).some(pane => pane.root.contains(document.activeElement));
  for (const pane of panes.slice(same + 1)) if (pane.draft && state.prefs.drafts !== false && !pane.secretInput) closedValues.set(pane.key, pane.draft());
  closePanes(same + 1);
  movePanes(following, chain.length - kept + 1);
  const added = chain.slice(same, chain.length - kept).map((next, index) => addPane(next, chain[same + index + 1], keys[same + index], following[0]?.root));
  for (const pane of added) if (closedValues.delete(pane.key) && pane.hasDraft) pane.keepDraft();
  for (const pane of following) {
    const hadDraft = pane.hasDraft;
    pane.hasDraft = panes.every(open => open.item.id !== pane.item.id);
    panes.push(pane);
    // The draft still holds what was entered in the equal tool that is gone.
    if (pane.hasDraft && !hadDraft) pane.keepDraft?.();
  }
  notePanes();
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
  if (kept) noteEarlier(following[0].index, 'This result is for earlier input.');
  if ((added.length || kept) && panes[same].output) feedNextPane(panes[same], { added: added.length > 0 });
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
    setDisabled(pane.root.querySelector('[data-action="delete-preset"]'), select.options.length < 2);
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
    watchFiles(data.files);
    if (data.id) fileChannel.postMessage({ taken: data.id });
    void intake(data.files);
  });
} catch { /* BroadcastChannel unavailable */ }
async function sendToTabs(files) {
  const gone = await goneFiles(files);
  if (gone) { toast(gone, 8000); return; }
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
  const { outcome, ...details } = recipe ? await watchedRecipe(recipe, file, signal) : await new Promise(resolve => navigate(tool, { files: [file], autoRun: true, dropCandidates: dropCandidates([file]), signal, onEnd: (outcome, reason) => resolve({ outcome, reason, secret: holdsSecret(panes[0]) }) }));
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
    const reason = await explainStep(error, [file]);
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
// Only one tab watches, so that a file is not processed twice. The tab in which the user picks a folder takes over. The others
// wait in a queue for its end, also those that were open before.
let watchChannel = null;
try {
  watchChannel = new BroadcastChannel('localkit-watch-folder');
  watchChannel.addEventListener('message', () => { void joinWatching(); });
} catch { /* BroadcastChannel unavailable */ }
async function joinWatching() {
  try {
    const handle = await watchIdb('get');
    // Version 1.1.0 forgot the folder on 'Stop watching' but kept its name.
    if (!handle && state.prefs.watchName) { changePrefs({ watchName: undefined }, true); showWatchStatus(); }
    if (handle && await handle.queryPermission({ mode: 'read' }) === 'granted' && !watchState.work) await startWatching(handle, false);
  } catch { /* no saved watch folder */ }
}
async function startWatching(handle, picked = true) {
  stopWatching();
  watchState.work = new AbortController();
  const { signal } = watchState.work;
  if (navigator.locks) {
    await new Promise(granted => {
      if (!picked) watchState.queued = new AbortController();
      const held = () => signal.aborted ? granted() : new Promise(release => { Object.assign(watchState, { release, queued: null, other: false }); granted(); });
      navigator.locks.request('localkit-watch-folder', picked ? { steal: true } : { signal: watchState.queued.signal }, held).catch(error => {
        granted();
        if (signal.aborted) return;
        // Another tab took over, maybe before this one began to read the folder.
        stopWatching();
        showWatchStatus();
        if (error.name === 'AbortError') void joinWatching();
      });
      if (!picked) navigator.locks.query().then(({ held: locks }) => { if (watchState.queued) { watchState.other = locks.some(lock => lock.name === 'localkit-watch-folder'); showWatchStatus(); } });
    });
    // Another tab may have chosen another folder or stopped in the meantime.
    if (!picked) handle = await watchIdb('get').catch(() => null);
    if (signal.aborted) return;
    if (!handle) { stopWatching(); showWatchStatus(); return; }
    if (picked) watchChannel?.postMessage('picked');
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
    request.transaction.commit?.(); // See givenUpWithPage().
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
const HISTORY_LIMIT = 8;
let historyID = 0;
// Whether two runs had the same input: the same values, and the same files in the same order.
const sameInput = (one, other) => Boolean(one && other) && Object.keys(other).every(id => one[id] === other[id]
  || Array.isArray(one[id]) && Array.isArray(other[id]) && one[id].length === other[id].length && one[id].every((file, index) => file === other[id][index]));
function rememberRun(pane, output, { durationMs, bytes, typed, values, preview }) {
  const own = entry => entry.pane === pane.index && entry.tool === pane.item.id;
  const last = state.runHistory.find(own);
  // One entry for a stretch of typing, not one for every pause, also when Run ends it or repeats it later.
  if (last?.typed && (Date.now() - last.time < 10000 || !preview && !last.preview && sameInput(last.values, values))) state.runHistory.splice(state.runHistory.indexOf(last), 1);
  state.runHistory.unshift({ id: ++historyID, pane: pane.index, tool: pane.item.id, output, time: Date.now(), durationMs, bytes, typed, values, preview });
  // Every open tool keeps its own runs. Those of closed tools, which Back can open again, get the room that is left.
  const isOpen = entry => panes[entry.pane]?.item.id === entry.tool;
  let kept = 0;
  const entries = state.runHistory.filter(entry => !own(entry) || ++kept <= HISTORY_LIMIT);
  let room = HISTORY_LIMIT * panes.length - entries.filter(isOpen).length;
  state.runHistory = entries.filter(entry => isOpen(entry) || --room >= 0);
  renderRunHistory(pane);
}
function renderRunHistory(pane) {
  const section = pane.root.querySelector('#run-history');
  if (!section) return;
  const entries = state.runHistory.filter(entry => entry.tool === pane.item.id && entry.pane === pane.index);
  section.hidden = entries.length < 2;
  section.querySelector('.history-chips').innerHTML = entries.map(entry => `<button type="button" class="button secondary-button" data-run-history="${entry.id}" title="${entry.durationMs ? `${Math.round(entry.durationMs)} ms${entry.bytes ? ' · ' + size(entry.bytes) : ''}` : ''}">${new Date(entry.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}${entry.durationMs ? ` · ${Math.round(entry.durationMs)} ms` : ''}</button>`).join('');
}
// Registered before every other click handler, so that shown documents cannot reach the app's actions.
for (const type of ['click', 'auxclick']) document.addEventListener(type, openShownLink, true);
createYourFiles({ state, catalog, byID, paneOf, navigate, drawWhenFree, drawNow, drawSoon() { drawLater = true; } });
function guidePage() {
  return heading('Self-host guide', 'Run LocalKit on your own network.') + `<div class="settings-list info-list">
    <section><div><h2>Run it</h2><p><code>npm ci</code>, then <code>npm run build</code> and <code>npm start</code>. The server listens on <code>PORT</code> (default 8318) and <code>HOST</code> (default 0.0.0.0). Set <code>HTTPS_PORT</code> (default 443), <code>TLS_CERT</code>, and <code>TLS_KEY</code> to serve HTTPS too, or put the same keys in a <code>.env</code> file next to server.mjs. Bind, ports, and uploaded certificates can also be changed live in Settings under Server &amp; HTTPS. While no password is set, a change from another device needs the setup code from the server log. Check <code>/healthz</code> and the Server admin page in the sidebar for build profile and cache status.</p></div>${icon('server')}</section>
    <section><div><h2>Slim builds</h2><p>Set <code>LOCALKIT_PROFILE=slim</code> before building to leave out the TeX, OCR, FFmpeg, DuckDB, and SQLite engines on low-power hosts. Tools that need one of them say so when they run.</p></div>${icon('zap')}</section>
    <section><div><h2>Profiles and data</h2><p>Everything user-specific (favorites, presets, history, file copies) lives in browser storage for this origin, scoped by profile. Keep serving the same origin to keep data, or export a profile backup from Settings and import it elsewhere. A backup can include up to ${size(BACKUP_FILES_LIMIT)} of stored files.</p></div>${icon('lock')}</section>
    <section><div><h2>Custom tools</h2><p>Tools you define run arbitrary JavaScript in the page, so they stay off unless the server starts with <code>LOCALKIT_ALLOW_CUSTOM_TOOLS=1</code>. Import definitions from the Custom tools section in Settings.</p></div>${icon('terminal')}</section>
    <section><div><h2>Offline and PWA</h2><p>On localhost or HTTPS, the browser keeps LocalKit for offline use: after the first visit it loads the app, the tools and the Studios in the background (about 25 MB, if there is enough free space). The large engines (TeX, OCR, FFmpeg, DuckDB, HEIC, AVIF) are kept once you have used them. You can install LocalKit as an app from the browser's menu. In browsers that support it, other apps can then share files, links and text to LocalKit.</p></div>${icon('download')}</section>
    <section><div><h2>Behind a proxy</h2><p>Put any reverse proxy in front of the Node server. Let it pass on the original Host header, and set <code>LOCALKIT_PASSWORD</code>, because LocalKit cannot tell visitors apart behind it. Browsers allow the camera, the microphone, recording the screen, reading the clipboard, serial ports, offline use and the OpenPGP Tool only on localhost or over HTTPS.</p></div>${icon('network')}</section>
  </div>`;
}
createResultView({ state, panes, paneOf, feedNextPane });
// Marks the results from the pane at `index` on, because the tool before it has another input or no result now. Each pane
// remembers in `inputNote` what this says about the input in its form, for a run from its history with the same input.
function noteEarlier(index, message, rest = message) {
  markOutdated(index, message, rest);
  for (const pane of panes.slice(index)) pane.inputNote = pane.index === index ? message : rest;
}
// Passes a finished result on to the next tool. `pressed` is true when the user started the run in this pane, `keep`
// when the user started a run anywhere before it in the chain, `added` when the next tool has only just been added, `typed`
// when the run followed typing.
async function feedNextPane(pane, { pressed = false, keep = false, added = false, typed = false } = {}) {
  const next = panes[pane.index + 1];
  if (!next) return;
  pane.takeEdits?.();
  const ticket = ++next.fed;
  const passed = await passedOn(pane);
  if (!passed || pane.closed || panes[pane.index + 1] !== next || ticket !== next.fed) return;
  // Not awaited: this tool can run again while the next one is still working.
  void next.feed({ ...passed, keep, added, typed, secret: holdsSecret(pane), from: pane.item.name, outdated: Boolean(pane.outdated) });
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
      const note = document.createElement('p');
      note.className = 'muted not-kept';
      note.textContent = `Autosave is off, because ${pane.item.name} was given the result of a tool for passwords, keys or encrypted data. Download your work to keep it.`;
      host.before(note);
      sayMessage(note.textContent);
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
    sayMessage(next.line.textContent);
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
  for (const field of item.fields) if (['textarea', 'text', 'search'].includes(field.type)) {
    const control = controlOf(form, field.id);
    if (field.type === 'textarea') control.value = field.value ?? '';
    setDirection(control);
  }
  let stopTimer, shown = true; // `shown` is false until the latest run has a result or an error
  const showStop = (running, wait = 400) => {
    clearTimeout(stopTimer);
    if (running) stopTimer = setTimeout(() => { stopButton.hidden = false; }, wait);
    else {
      if (document.activeElement === stopButton) { button.disabled = false; button.focus(); }
      stopButton.hidden = true;
    }
  };
  const selected = new Map();
  const updatePresentation = item.id === 'pdf-presentation'
    ? presentationControls(result.closest('.output-panel'), form, () => run())
    : null;
  // The file whose text was put into a text box, and how to put it there again.
  let boxFile = null;
  const chosenFiles = () => [...selected.values()].flatMap(files => [...files]);
  // Asks about the encoding of files where the bytes do not decide it. Another answer reads the file again.
  const askEncodings = () => {
    // Text that was changed or replaced since does not come from the file any more.
    if (boxFile && boxFile.control.value !== boxFile.text) boxFile = null;
    // A run that still works has read the file in the encoding from before.
    const hasRun = () => item.live || running || pane.output || result.querySelector(':scope > .error');
    showEncodings(root.querySelector('[data-encodings]'), [...chosenFiles(), ...boxFile ? [boxFile.file] : []], async files => {
      if (files.includes(boxFile?.file)) await boxFile.again();
      if (openField && files.includes(selected.get(openField.id)?.[0])) await fileChanged({ again: true });
      if (hasRun()) await run({ pressed: true });
      if (!pane.closed) askEncodings();
    });
  };
  let debounce, draftTimer = null, tooLong = false, running = 0; // `running` is the number of the run that still works
  // Tells the watched folder how the run of its file ended.
  let report = pending?.onEnd;
  const ended = (outcome, reason) => {
    pending?.signal?.removeEventListener('abort', stopWatched);
    report?.(outcome, reason);
    report = null;
  };
  let textComing = false; // The text of an opened file is still being read.
  let watchedRun = null; // The number of the run for the file of a watched folder. Later ones are the user's.
  // The end of watching, also in another tab, ends the work on its file.
  const stopWatched = () => { if (watchedRun === null || watchedRun === pane.runID) stopRun('Stopped, because the folder is no longer watched.'); };
  pending?.signal?.addEventListener('abort', stopWatched, { once: true });
  const openField = textFileField(item.fields);
  const reading = new Map(); // The folder that is still being read, for each file field.
  // What was read from folders that were dropped or opened. The other picker gives only files. Tools
  // that need just the folders show how many there are, the others how many listed files are from them.
  function folderLine(files, foldersOnly) {
    if (!files.folders) return '';
    const { folders } = files, names = folders.filter(folder => !folder.path.includes('/')).map(folder => folder.path).join(', ');
    const count = foldersOnly ? folders.reduce((sum, folder) => sum + folder.files, 0) : files.filter(file => file.webkitRelativePath).length;
    return `<div>${icon('folder', 15)} <span>${esc(names)}</span><small>${foldersOnly ? `${folders.length} ${folders.length === 1 ? 'folder' : 'folders'} · ` : ''}${count} ${count === 1 ? 'file' : 'files'}</small><button type="button" class="icon-button" data-remove-file="all" aria-label="Remove ${esc(names)}" title="Remove ${esc(names)}">${icon('close', 15)}</button></div>`;
  }
  function drawFiles(id) {
    const field = item.fields.find(field => field.id === id), files = selected.get(id), several = field.multiple && !field.directory;
    const mover = (file, i, to, way) => `<button type="button" class="icon-button" data-move-file="${i}" data-to="${to}" aria-label="Move ${way} ${esc(file.name)} (${i + 1} of ${files.length})" title="Move ${way} ${esc(file.name)} (${i + 1} of ${files.length})" ${files[to] ? '' : 'disabled'}>${icon(way === 'up' ? 'uparr' : 'downarr', 15)}</button>`;
    form.querySelector(`[data-selected="${CSS.escape(id)}"]`).innerHTML = folderLine(files, field.foldersOnly) + files.map((file, i) => `<div>${icon('file', 15)} <span>${esc(file.name)}</span><small>${file.edited ? 'Edited · ' : ''}${size(file.size)}</small>${several && files.length > 1 ? mover(file, i, i - 1, 'up') + mover(file, i, i + 1, 'down') : ''}<button type="button" class="icon-button" data-remove-file="${i}" aria-label="Remove ${esc(file.name)}" title="Remove ${esc(file.name)}">${icon('close', 15)}</button></div>`).join('')
      + (several && files.length ? `<div><button type="button" class="button secondary-button" data-add-files>${icon('plus', 15)} Add more files</button></div>` : '');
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
    askEncodings();
    if (id !== openField?.id) return;
    if (files.length) pane.secretText = pane.secretInput; // Its text is shown in the box.
    fileChanged().then(() => { if (!pane.closed && !form.hasAttribute('aria-busy')) askEncodings(); });
  }
  // The user can stop a run that takes long. What the tool still returns after that is ignored.
  function stopRun(message) {
    const unfinished = !shown || textComing;
    pane.refocus = false;
    cancel();
    if (!unfinished) return;
    showProblem(pane, message, false, 'result-note');
    noteEarlier(pane.index + 1, `${item.name} was stopped. This result is for earlier input.`);
    say(message);
  }
  stopButton?.addEventListener('click', () => stopRun('Stopped.'));
  // `pressed` is a run that the user started here: it reports problems at once and scrolls to the next tool. Other runs
  // follow typing, a chained result, a turned page or the opening of the page. Only results with `keep` go to Your
  // Files. `outdated` says that the input came from a result which is itself outdated, `typed` that it is what the user has
  // just typed or chosen, here or in a tool before this one.
  async function run({ pressed = false, keep = pressed, preview = false, outdated = false, typed = false } = {}) {
    if (pane.closed) return;
    clearTimeout(debounce);
    pane.outdated = pane.inputNote = outdated ? 'This result is for earlier input.' : '';
    // How a run went is said at once if the user started it, and after a pause if it follows typing. Of a chain, the last
    // tool has the last word. What comes with the page itself stays silent.
    const started = pressed || keep, pause = started ? 100 : typed ? 1200 : null;
    const tell = words => { if (pause) say((panes.length > 1 ? item.name + '. ' : '') + words, pause); };
    let heard = performance.now();
    const runID = ++pane.runID;
    pane.controller?.abort();
    pane.controller = new AbortController();
    const signal = pane.controller.signal;
    const current = () => runID === pane.runID && !pane.closed;
    pane.refocus ||= pressed && document.activeElement === button;
    running = runID;
    while (reading.size) await Promise.allSettled(reading.values());
    if (!current()) { if (running === runID) running = 0; return; }
    let failed = '', start = null, given = [];
    try {
      const invalid = [...form.elements].find(control => control.willValidate && !control.validity.valid);
      const { values, missing } = collectValues(item.fields, enteredValues(item, form, selected));
      const unusable = invalid && fieldOf(invalid) || missing[0]?.id;
      if (unusable) {
        const label = item.fields.find(field => field.id === unusable)?.label;
        if (pressed) controlOf(form, unusable)?.focus();
        if (pressed && invalid) invalid.reportValidity();
        pane.refocus = false;
        if (pressed && !invalid && isBelow(pane)) toast(missing.map(entry => entry.message).join(' '), undefined, { quiet: true });
        throw new Error(invalid ? `${label ? label + ': ' : ''}${invalid.validationMessage}` : missing.map(entry => entry.message).join(' '));
      }
      given = Object.values(values).flat().filter(value => value instanceof Blob);
      if (pressed) start = { scrolled: window.scrollY, focused: document.activeElement };
      button.disabled = !item.live;
      form.setAttribute('aria-busy', 'true');
      shown = false;
      showStop(true, keep ? 400 : 1500); // While someone types, a button that comes and goes would be a bother.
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
        // Each step of a long run would be too much to listen to.
        if (!started || performance.now() - heard < 10000) return;
        heard = performance.now();
        say(message);
      };
      // Files that the tool reads as text say so anew. The one whose text is in the text box has been read already.
      if (!preview) for (const [id, files] of selected) if (id !== openField?.id) files.forEach(forgetReading);
      const runStarted = performance.now();
      if (pressed) {
        progress('Working…');
        say('Working…', 800);
      }
      const stage = element => { if (current()) { revokeURLs(pane.urls); result.replaceChildren(element); } };
      const output = await (preview ? item.preview : item.run)(values, { signal, progress, stage });
      if (!current()) return;
      showResult(pane, output);
      shown = true;
      tell([resultInWords(output, { size, hidden: holdsSecret(pane) || Boolean(output?.secret) }), pane.outdated].filter(Boolean).join(' '));
      const durationMs = Math.round(performance.now() - runStarted);
      const bytes = (output?.files || []).reduce((sum, file) => sum + (file.blob?.size || 0), 0);
      rememberRun(pane, output, { durationMs, bytes, typed: !keep, values, preview });
      if (keep && !preview) recordGallery(pane, output);
      if (document.hidden && keep && isOn('notify')) notifyFinished(item);
      updatePresentation?.(output);
      if (pressed && !preview && pane.pipeline) {
        const given = await handedOver(output);
        if (!current() || nextStep(pane, given)) return;
      }
      if (!preview) await feedNextPane(pane, { pressed, keep, typed });
      if ((preview || !pressed) && output?.visual) attachVisual(output);
      output?.canvas?.addEventListener('contextrestored', () => { if (current()) void run({ preview }); });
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
      // Whatever a tool says about a file that is gone, that is the reason.
      const gone = given.length ? await goneFiles(given) : '';
      if (!current()) return;
      failed = gone || explainFailure(error);
      showProblem(pane, failed, pressed, 'error', error?.printed);
      shown = true;
      if (pressed) say(''); // The message is read out as an alert.
      else tell(failed);
      noteEarlier(pane.index + 1, `${item.name} has no result for its current input. This result is for earlier input.`);
    } finally {
      if (current()) {
        running = 0;
        button.disabled = false;
        form.removeAttribute('aria-busy');
        showStop(false);
        showOutdated(pane);
        askEncodings();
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
  function draft() {
    const values = storableValues(pane), opened = openedInTool(form);
    if (opened && !opened.file.edited && 'input' in values) values.input = opened.earlier; // Only text that the user wrote is a draft.
    return values;
  }
  let fedText = null; // The text that the tool before this one put into a field
  // What is stored as the draft: without text that this tool was only given.
  function ownDraft() {
    const values = draft();
    if (fedText && values[fedText.id] === fedText.text) delete values[fedText.id];
    return values;
  }
  function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = null;
    if (state.prefs.drafts === false || pane.secretInput || !pane.hasDraft) return;
    storeDraft(ownDraft());
  }
  function storeDraft(values) {
    const fits = JSON.stringify(values).length <= DRAFT_LIMIT;
    // Otherwise an older text would come back as if it were the last one.
    save('draft:' + item.id, fits ? values : null);
    if (!fits && !tooLong) toast(`This input is too long to be kept as a draft (more than ${DRAFT_LIMIT.toLocaleString()} characters). It is gone when you leave this tool or load the page again.`, 8000);
    tooLong = !fits;
  }
  form.querySelector('[data-tool-preview]')?.addEventListener('click', () => run({ pressed: true, preview: true }));
  form.addEventListener('submit', event => { event.preventDefault(); run({ pressed: true }); });
  form.addEventListener('input', event => {
    const { target } = event;
    if (target.type === 'file') return;
    // Whoever types or picks something wants it to be used. fill() sends this event to the form itself, with the choices of the user.
    if (!root.querySelector('[data-encodings]').hidden) askEncodings();
    if (target !== form && target.value) chooseFor(item.fields.find(field => field.id === fieldOf(target)));
    if (pane.index === 0) dropLinkValues();
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 250);
    if (!item.live) return;
    clearTimeout(debounce);
    debounce = setTimeout(run, 160, { typed: true });
  });
  function chooseFiles(field, files) { shareOut([{ field, files: field.multiple || field.directory ? files : files.slice(0, 1) }]); }
  function shareOut(shares) {
    for (const { field, files } of shares) setFiles(field.id, files);
    const chosen = shares.flatMap(share => share.files);
    remember(chosen, item);
    if (item.live) run({ pressed: true });
    else if (chosen.length) say(`${chosen.length > 1 ? chosen.length + ' files' : chosen[0].name} chosen.`);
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
    const list = form.querySelector(`[data-selected="${CSS.escape(fileField.id)}"]`);
    const listed = files => Object.assign(files, selected.get(fileField.id).folders && { folders: selected.get(fileField.id).folders });
    function moveFile(from, to) {
      const files = listed([...selected.get(fileField.id)]), back = to < from;
      files.splice(to, 0, ...files.splice(from, 1));
      setFiles(fileField.id, files);
      // The focus stays on the file. At the end of the list only the way back is left.
      const [up, down] = list.querySelectorAll(`[data-move-file="${to}"]`), same = back ? up : down;
      (same.disabled ? back ? down : up : same).focus();
      if (item.live) run({ typed: true });
    }
    // Choosing files in the field itself replaces the list.
    function addFiles(after) {
      list.querySelector('input')?.remove();
      const picker = Object.assign(document.createElement('input'), { type: 'file', multiple: true, hidden: true, accept: control.accept });
      onFiles(picker, files => {
        if (pane.closed) return;
        setFiles(fileField.id, listed([...selected.get(fileField.id), ...files]));
        list.querySelector('[data-add-files]').focus();
        remember(files, item);
        if (item.live) run({ pressed: true });
      });
      after.after(picker);
      picker.click();
    }
    list.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (button?.dataset.moveFile) { moveFile(Number(button.dataset.moveFile), Number(button.dataset.to)); return; }
      if (button && 'addFiles' in button.dataset) { addFiles(button); return; }
      const index = button?.dataset.removeFile;
      if (index === undefined) return;
      const { folders } = selected.get(fileField.id), left = selected.get(fileField.id).filter((file, i) => index === 'all' ? !file.webkitRelativePath : i !== Number(index));
      if (folders && index !== 'all') {
        // A folder is named as long as one of its files is in the list.
        const roots = new Set(left.map(file => file.webkitRelativePath.split('/')[0])), remaining = fileField.foldersOnly ? folders : folders.filter(folder => roots.has(folder.path.split('/')[0]));
        if (remaining.length) left.folders = remaining;
      }
      setFiles(fileField.id, left);
      control.value = '';
      control.focus();
      if (item.live) run({ typed: true });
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
  const comesBack = closedValues.get(pane.key);
  if (comesBack) applyValues(item, form, comesBack);
  else if (state.prefs.drafts !== false && pane.hasDraft) applyValues(item, form, load('draft:' + item.id, null));
  applyValues(item, form, pending?.values);
  const holdsText = item.fields.some(field => ['textarea', 'text'].includes(field.type) && ![field.value ?? '', ''].includes(controlOf(form, field.id).value));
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
    const control = controlOf(form, field.id);
    control.value = value;
    setDirection(control);
    chooseFor(field);
    pane.secretText = pane.secretInput;
    pane.secretField = field;
  };
  // Fills in text that another tool made or that a file holds. Returns what the user has to know, if a field of one line
  // cannot hold all of it.
  const receiveText = (field, value) => {
    const { text, lines } = fitText(field, value);
    fillText(field, text);
    return lines > 1 ? `${item.name} takes one line and uses the first of the ${lines} lines.` : '';
  };
  const placed = pending?.text == null ? null : place(item.fields, { text: pending.text });
  if (placed?.field.type === 'files') setFiles(placed.field.id, placed.value);
  else if (placed) {
    const cut = receiveText(placed.field, placed.value);
    if (cut) toast(cut);
  }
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
  // A tool that shows its result while the user types shows it for a text from an earlier visit as well.
  let opening = item.auto || (pending?.text != null || pending?.values || holdsText && !pending?.files?.length) && item.live ? {} : null;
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
      // The text of an earlier visit stays, so its result is shown as if no file had come.
      const refuse = message => {
        if (pending.signal?.aborted) return;
        toast(message);
        ended('failed', message);
        if (item.live && holdsText) { if (textComing) run(); else opening ??= {}; }
        textComing = false;
      };
      if (editor && file.size <= 25 * 1024 ** 2) {
        textComing = true;
        learnTypes(file).then(() => fileText(file)).then(value => {
          if (pane.closed || pending.signal?.aborted) return;
          if (value === null) { refuse(`${item.name} works on text, and ${file.name} is not a text file.`); return; }
          const cut = receiveText(editor, value);
          if (cut) toast(cut);
          const control = controlOf(form, editor.id), filled = again => { boxFile = { file, control, text: control.value, again }; };
          filled(async function again() {
            const text = await fileText(file).catch(() => null);
            if (text === null || pane.closed) return;
            receiveText(editor, text);
            filled(again);
          });
          askEncodings();
          if (!pane.secretInput) remember([file], item);
          textComing = false;
          if (item.live || pending.autoRun) { run({ pressed: true }); watchedRun = pane.runID; }
          else ended('done');
        }).catch(() => refuse('The browser could not read that text file.'));
      } else refuse('Choose a file supported by this tool.');
    }
  }
  let said = ''; // The last message about files or lines that this tool left out.
  const sayOnce = (message, always) => { if (message && (always || message !== said)) toast(message); said = message; };
  function cancel() {
    ended('stopped');
    clearTimeout(debounce);
    pane.outdated = '';
    pane.runID++;
    running = 0;
    pane.controller?.abort();
    button.disabled = false;
    form.removeAttribute('aria-busy');
    shown = true;
    showStop(false);
  }
  return {
    form, result, run, end: ended,
    // Shows a result that did not come from a run of this form. `ranWith` is the input of an earlier run.
    show(output, { ranWith, ...options } = {}) {
      cancel();
      if (ranWith) pane.outdated = sameInput(ranWith, collectValues(item.fields, enteredValues(item, form, selected)).values) ? pane.inputNote : 'This result is for earlier input.';
      showResult(pane, output);
      updatePresentation?.(output, true);
      return feedNextPane(pane, options);
    },
    start() {
      if (pending?.signal?.aborted) ended('stopped');
      else if (pane.pipeline?.given) void runStep(pane.pipeline);
      else if (pending?.output) {
        rememberRun(pane, pending.output, {});
        this.show(pending.output);
      } else if (opening) {
        run(opening);
        if (pending?.signal) watchedRun = pane.runID;
      }
      else if (!textComing) ended('done');
    },
    save() { if (draftTimer) saveDraft(); },
    draft,
    // This tool has taken the draft over from an equal one.
    keepDraft() {
      if (state.prefs.drafts === false) return;
      if (!pane.secretInput) storeDraft(ownDraft()); else save('draft:' + item.id, null);
    },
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
    feed({ text, files, keep, typed, secret, from, outdated }) {
      pane.secretInput = secret;
      // A file of an unknown type is worth a try where there is no text to use instead.
      const values = ownChoices(), options = { accepts: fieldAccepts, anyFile: files.every(file => file.type === 'application/octet-stream') };
      const placed = place(item.fields, { text, files }, { ...options, values });
      if (placed?.field.type === 'files') {
        setFiles(placed.field.id, placed.value);
        sayOnce(placed.left ? `${item.name} uses ${amount(placed.value)} of the ${files.length} files from ${from}.` : '', keep);
        if (keep && !pane.secretInput && files.length) remember(placed.value, item);
      } else if (placed) {
        replaceFile(from, keep);
        sayOnce(receiveText(placed.field, text), keep);
        fedText = { id: placed.field.id, text: controlOf(form, placed.field.id).value };
      } else {
        cancel();
        // Another choice in this tool would do, but the user's stays.
        const other = place(item.fields, { text, files }, options), chosen = Object.keys(other?.field.when || {}).filter(id => id in values).map(id => `${item.fields.find(field => field.id === id).label} set to ${values[id]}`).join(' and ');
        const refusal = `${from} passed on no text or file that ${item.name} can use${chosen && ` with ${chosen}`}.`;
        showProblem(pane, refusal, false);
        if (keep || typed) say(refusal, keep ? 100 : 1200);
        noteEarlier(pane.index + 1, 'This result is for earlier input.');
        return undefined;
      }
      if (item.live) return run({ keep, outdated, typed });
      noteEarlier(pane.index, `${from} has a new result. Press ${item.action || 'Run tool'} to use it here.`, 'This result is for earlier input.');
      pane.inputNote = outdated ? 'This result is for earlier input.' : '';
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
  if (!filter?.value.trim()) return;
  // The list keeps its place. It may have been too short for the one that Back returned to.
  const top = held?.top ?? window.scrollY;
  keepFocus(() => filterListing(filter.value));
  window.scrollTo(0, top);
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
  chooseSearchItem(0, Boolean(query));
}
// Marks a result, for the eye and for screen readers. The focus stays in the search field. Screen readers read out the marked
// result instead of the field, so nothing is `told` until the user has typed something or pressed an arrow key.
function chooseSearchItem(at, told = true) {
  searchIndex = at;
  const items = [...document.querySelectorAll('#search-results .search-item')];
  items.forEach((item, index) => { item.classList.toggle('highlight', index === at); item.setAttribute('aria-selected', String(index === at)); });
  const input = document.querySelector('#search-input');
  if (told && items[at]) input.setAttribute('aria-activedescendant', items[at].id); else input.removeAttribute('aria-activedescendant');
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
// The menu of narrow screens. While it is open, Tab stays in it, and Escape or the Back button of Android closes it.
let keepsBack = null;
function setNav(open) {
  if (state.mobileNav === open) return;
  state.mobileNav = open;
  keepsBack?.();
  keepsBack = open ? onBackButton(() => setNav(false)) : null;
  const shell = document.querySelector('.shell');
  const inside = shell.querySelector('.sidebar').contains(document.activeElement) || document.activeElement?.matches('.scrim');
  shell.classList.toggle('nav-open', open);
  for (const behind of [shell.querySelector('.workspace'), document.querySelector('.skip'), document.querySelector('#notices')]) if (behind) behind.inert = open;
  const toggle = shell.querySelector('.menu-toggle');
  toggle.setAttribute('aria-expanded', String(open));
  if (open) shell.querySelector('.sidebar a').focus(); else if (inside) toggle.focus();
}
matchMedia('(max-width: 950px)').addEventListener('change', ({ matches }) => { if (!matches) setNav(false); });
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
    if (!label) button.title = button.getAttribute('aria-label');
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
  else if (name === 'recipe-draft') takeStoredDraft();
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
  host.innerHTML = `<p class="muted">${entries.length === 1 ? '1 key' : `${entries.length} keys`} · ${size(total)} in the profile “${esc(currentProfile())}”.</p>`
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
  await releaseFiles(true);
  clearPreferences(everything ? null : profile);
  const left = await deleteFiles(everything ? {} : { profile }).catch(() => [null]);
  deleteWhenClosed();
  discardAutosaves();
  announceChange();
  const message = (left.length ? 'Settings and texts were erased, but some stored files could not be deleted. Close other LocalKit tabs and erase again.' : everything ? 'All profiles erased.' : profiles.length > 1 ? `Profile “${profile}” erased.` : 'Local data erased.') + (waitsForTab() ? ' The files that another tab still has open go when you close it.' : '');
  places.clear();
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
// Two recipes with the same name cannot be told apart in the lists.
const newRecipeTitle = name => freeTitle(name, allRecipes().map(recipe => recipe.title));
const otherTitle = (name, title) => `Another recipe has the name "${name}", so this one is saved as "${title}".`;
app.addEventListener('click', async event => {
  const pathElement = event.target.closest('[data-path]');
  if (pathElement) copyText(pathElement.dataset.path);
  const control = event.target.closest('button, a');
  if (!control) return;
  if (panes.length) paneOf(control)?.takeEdits?.();
  if (control.dataset.runHistory != null) {
    const entry = state.runHistory.find(run => run.id === Number(control.dataset.runHistory));
    if (entry) paneOf(control)?.show?.(entry.output, { ranWith: entry.values });
  }
  if (control.dataset.sendTo) {
    const target = byID.get(control.dataset.sendTo);
    if (!target) return;
    const pane = paneOf(control), given = await passedOn(pane);
    if (!given) return;
    const { files, text } = given, used = control.dataset.kind === 'files' && openedBy(target.id, files);
    navigate(target.id, { ...(used ? { files: used } : { text: text ?? '' }), secret: holdsSecret(pane) });
    if (used && used.length < files.length) toast(`${target.name} uses ${amount(used)} of the ${files.length} files.`);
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
    case 'screen-ocr': {
      if (!navigator.mediaDevices?.getDisplayMedia) { toast(whyUnavailable('This browser cannot capture the screen.')); break; }
      const pane = paneOf(control);
      try {
        toast('Choose a screen or window to OCR…');
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
        // Safari draws an empty picture of a video that is not in the page, or that could not be seen there.
        video.setAttribute('aria-hidden', 'true');
        video.style.cssText = 'position: fixed; left: 0; top: 0; width: 1px; height: 1px; opacity: 0; pointer-events: none';
        let picture;
        try {
          document.body.append(video);
          await playStream(video, stream);
          await new Promise(resolve => { video.onloadedmetadata = resolve; setTimeout(resolve, 1500); });
          if (!video.videoWidth) throw new Error('No picture of the screen arrived. Try again, or choose another window.');
          picture = videoPicture(video);
        } finally {
          stream.getTracks().forEach(track => track.stop());
          video.remove();
        }
        const blob = await picture.catch(() => { throw new Error('The browser could not save a picture of the screen. Choose a smaller window.'); });
        const [{ default: Tesseract }, { pageText }] = await Promise.all([ofEngine('OCR', import('tesseract.js')), import('./tools/images.js')]);
        await needFiles('OCR', ['/ocr/worker.min.js', '/ocr/eng.traineddata.gz']);
        const worker = await ofEngine('OCR', Tesseract.createWorker('eng', 1, { workerPath: '/ocr/worker.min.js', corePath: '/ocr', langPath: '/ocr', gzip: true, cacheMethod: 'none' }));
        try {
          // As in ocr-studio: the engine looks for the places with text, and takes the picture for one block only if it sees none.
          const read = async mode => {
            await worker.setParameters({ tessedit_pageseg_mode: mode });
            const { data } = await worker.recognize(blob, {}, { text: true, blocks: true });
            return { text: pageText(data), confidence: data.confidence };
          };
          let found = await read(Tesseract.PSM.SINGLE_COLUMN);
          if (!found.text && !found.confidence) {
            const block = await read(Tesseract.PSM.SINGLE_BLOCK);
            if (block.confidence >= 60) found = block;
          }
          if (!pane.closed) pane.show(found.text ? { text: found.text } : { text: '', note: 'No text was recognized. Enlarge the text on the screen and try again.' }, { pressed: true });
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
    case 'reset-tool': resetPane(paneOf(control)); break;
    case 'copy-link': {
      const pane = paneOf(control), behind = panes.slice(pane.index + 1).map(open => open.item);
      const link = encoded => {
        const params = [encoded && 'd=' + encoded, behind.length && 'chain=' + behind.map(({ id }) => encodeURIComponent(id)).join(',')].filter(Boolean);
        return location.origin + location.pathname + toolHref(pane.item.id) + (params.length ? '?' + params.join('&') : '');
      };
      // A link holds what is entered in one tool only, and starts with that tool.
      const about = [behind.length && `It also opens ${inWords(behind.map(({ name }) => name))}, without what is set there.`, pane.index && `It starts with ${pane.item.name}, not with ${panes[0].item.name}.`].filter(Boolean).join(' ');
      const message = start => about ? `${start || 'Link copied.'} ${about}` : start;
      if (!pane.form) { copyText(link(), message()); break; }
      const values = pane.values(), opened = 'input' in values && openedInTool(pane.form);
      let encoded = encodeState(values);
      const without = opened && (opened.file.loaded === undefined || !encoded);
      if (without) { delete values.input; encoded = encodeState(values); }
      if (!encoded) { toast('These inputs are too large for a link.'); break; }
      copyText(link(encoded), message(leftOut('Link copied', omittedSecrets(pane), without ? opened.file : null)));
      break;
    }
    case 'save-preset': {
      const pane = paneOf(control);
      const { item } = pane;
      const name = prompt('Preset name for ' + item.name + ':')?.trim();
      if (!name) break;
      const isUsed = Object.hasOwn(state.presets[item.id] || {}, name);
      if (isUsed && !confirm(`${item.name} already has a preset “${name}”. Replace it with what the form holds now?`)) break;
      const omitted = omittedSecrets(pane), values = pane.values(), opened = 'input' in values && openedInTool(pane.form);
      if (opened) delete values.input;
      const before = state.presets;
      state.presets = { ...before, [item.id]: { ...(before[item.id] || {}), [name]: values } };
      if (!save('presets', state.presets)) { state.presets = before; toast('Preset not saved. ' + saveProblem()); break; }
      onboardDone('preset');
      refreshPresets(item.id);
      const what = isUsed ? 'Preset replaced' : 'Preset saved';
      toast(leftOut(what, omitted, opened?.file) || what + '.');
      break;
    }
    case 'delete-preset': {
      const pane = paneOf(control);
      const name = pane.root.querySelector('#preset-select').value;
      if (!name) { toast('Choose a preset first.'); break; }
      if (!confirm(`Delete the preset “${name}” of ${pane.item.name}? This cannot be undone.`)) break;
      const before = state.presets, { [name]: removed, ...others } = before[pane.item.id] || {};
      state.presets = { ...before, [pane.item.id]: others };
      if (!save('presets', state.presets)) { state.presets = before; toast('Preset not deleted. ' + saveProblem()); break; }
      refreshPresets(pane.item.id);
      toast('Preset deleted.');
      break;
    }
    case 'sample-tool': {
      const pane = paneOf(control);
      if (!pane.item.sample) break;
      if (pane.index === 0) dropLinkValues();
      pane.fill(pane.item.sample, { passwords: true });
      const empty = pane.item.fields.find(field => field.type === 'password' && !controlOf(pane.form, field.id).value);
      if (empty) toast(`Sample loaded. Fill in "${empty.label}" and run the tool.`);
      else if (!pane.item.live) toast('Sample loaded. Run the tool.');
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
      if (Object.hasOwn(state.prefs.collections || {}, name) && !confirm(`There is already a collection “${name}”. Replace it with your favorites?`)) break;
      if (!changePrefs({ collections: { ...(state.prefs.collections || {}), [name]: [...state.favorites] } })) break;
      toast(`Collection "${name}" saved from your favorites.`);
      emptyFields('input[data-collection-name]');
      redraw({ typed: true });
      break;
    }
    case 'delete-collection': {
      const name = control.dataset.collectionName, { [name]: removed, ...collections } = state.prefs.collections || {};
      if (!removed || !confirm(`Delete the collection “${name}”? This cannot be undone.`) || !changePrefs({ collections })) break;
      toast(`Collection "${name}" deleted.`);
      redraw({ typed: true });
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
    case 'delete-service': {
      const services = state.prefs.services || [], removed = services[control.dataset.serviceIndex];
      if (!removed || !confirm(`Delete the service “${removed.name}” (${removed.url})?`)) break;
      if (changePrefs({ services: services.filter(service => service !== removed) })) refreshSettings('[data-service-name]');
      break;
    }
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
      const name = chain.map(pane => pane.item.name).join(' → '), title = newRecipeTitle(name);
      const steps = chain.map(pane => {
        const { fields, id } = pane.item;
        // The text a step works on comes from the step before it, or from the input of the Recipes page. That input also
        // decides on choices such as Text or ZIP archive, unless the user made one.
        const fed = worksOnText(fields) ? mainTextField(fields) : null, choices = fields.flatMap(field => Object.keys(field.when || {}));
        const values = enteredValues({ fields: fields.filter(field => !['files', 'hidden'].includes(field.type) && field !== fed) }, pane.form);
        for (const field of fields) if (choices.includes(field.id) && values[field.id] === field.value) delete values[field.id];
        return storedStep(recipeStep(id, 'auto', toStep(fields, values)), fields);
      });
      if (!changePrefs({ recipes: [...(state.prefs.recipes || []), { id: 'custom-' + Date.now(), title, text: name, steps, glyph: 'cyan', icon: 'layers' }] })) break;
      const [{ item: { fields }, form }] = chain, main = mainTextField(fields);
      const open = keepsDefault(fields, main) && controlOf(form, main.id).value !== main.value ? ` The recipe takes its input as ${main.label}, so what you entered there is not stored. Set it under Step values to keep it.` : '';
      toast(`${title === name ? `Saved as recipe "${title}".` : otherTitle(name, title)} Rename or edit it on the Recipes page.${open}`);
      break;
    }
    case 'save-recipe': {
      const name = document.querySelector('[data-recipe-name]')?.value?.trim(), title = name && newRecipeTitle(name);
      const stepIds = [document.querySelector('[data-recipe-step1]')?.value, document.querySelector('[data-recipe-step2]')?.value];
      const kind = document.querySelector('[data-recipe-kind]')?.value === 'files' ? 'files' : 'text';
      if (!title || stepIds.some(id => !byID.has(id))) { toast('Name the recipe and pick two tools.'); break; }
      if (!changePrefs({ recipes: [...(state.prefs.recipes || []), { id: 'custom-' + Date.now(), title, text: `${byID.get(stepIds[0]).name} → ${byID.get(stepIds[1]).name}`, steps: [recipeStep(stepIds[0]), recipeStep(stepIds[1], kind)], glyph: 'cyan', icon: 'layers' }] })) break;
      toast(title === name ? `Recipe "${title}" saved.` : otherTitle(name, title));
      emptyFields('[data-recipe-name], [data-recipe-step1], [data-recipe-step2], [data-recipe-kind]');
      redraw({ typed: true });
      break;
    }
    case 'delete-recipe': {
      const recipes = state.prefs.recipes || [], removed = recipes.find(recipe => recipe.id === control.dataset.recipeId);
      if (!removed || !confirm(`Delete the recipe “${removed.title}”? This cannot be undone.`)) break;
      if (!changePrefs({ recipes: recipes.filter(recipe => recipe !== removed) })) break;
      toast(`Recipe "${removed.title}" deleted.`);
      redraw({ typed: true });
      break;
    }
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
      // Taking the lock ends watching in another tab as well, also when this one was open before the folder was picked there.
      if (navigator.locks && !watchState.handle) await navigator.locks.request('localkit-watch-folder', { steal: true }, () => {});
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
      closedPane = paneOf(control);
      location.hash = chainHref(panes.slice(1).filter(pane => pane !== closedPane).map(pane => pane.item.id));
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
      void playStream(video, stream);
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
      if (files) await releaseFiles(true);
      localStorage.removeItem(key);
      // Before anything else on this page can store the old value again.
      if (name === 'recipe-draft') draftErased();
      takeStored(name);
      const left = files ? await deleteFiles({ profile: currentProfile(), ...files }).catch(() => [null]) : [];
      if (files) deleteWhenClosed();
      discardAutosaves(name);
      announceChange();
      // There may be room now for a setting that could not be stored before.
      if (!prefsStored) changePrefs({}, true);
      if (name === 'custom-tools') refreshSettings();
      await renderStorageInventory();
      (rowButtons()[position] || rowButtons().at(-1) || document.querySelector('[data-action="storage-info"]'))?.focus();
      toast(left.length ? `Deleted ${name}, but some of its files could not be deleted.` : files ? `Deleted ${name} and its files.${waitsForTab() ? ' Those that another tab still has open go when you close it.' : ''}` : `Deleted ${name}.`);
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
        else setStatus(`You are up to date: ${tag === current ? `version ${esc(current)} is the latest release` : `you have version ${esc(current)}, and the latest release is ${esc(tag)}`}.`);
      } catch (error) {
        setStatus(`Could not check for updates: ${esc(error.message)}`);
      }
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
    // Results and Your Files have actions of their own.
    default: await Promise.all([resultAction(control), libraryAction(control)]);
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
    const chain = panes.slice(1, pane.index + 1).map(open => open.item.id), next = panes[pane.index + 1], behind = panes.slice(pane.index + 2);
    // Another tool takes the place of the next one. If it is the one behind that already, the next one only goes.
    if (target.value) chain.push(target.value, ...behind.slice(behind[0]?.item.id === target.value ? 1 : 0).map(open => open.item.id));
    if (chain.length > 6) {
      toast('Six chained tools is the limit.');
      target.value = next?.item.id || '';
      return;
    }
    if (!target.value && behind.length) toast(`${inWords([next, ...behind].map(open => open.item.name))} were closed.`);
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
      const index = Number(row.querySelector('[data-rule-ext]').dataset.ruleExt), { ext, action } = state.prefs.watchRules[index];
      row.querySelector('[data-action="delete-watch-rule"]').setAttribute('aria-label', removeRuleName(ext, index));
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
// Ctrl+Z in number, date and time fields. On the window, which hears a key after the Studios had it on the document.
followFieldSteps(window);
dropStrayPresses(window);
followColorFields(window);
showFocused(window);
// Firefox leaves an element that got the focus where it is as long as a part of it is in view, also when the top bar or a
// notice lies over that part. After a click nothing moves, because a tall text field would jump.
let byTab = false;
addEventListener('keydown', event => { byTab = event.key === 'Tab'; }, true);
addEventListener('pointerdown', () => { byTab = false; }, true);
document.addEventListener('focusin', ({ target }) => {
  if (!byTab) return;
  byTab = false;
  requestAnimationFrame(() => {
    if (target !== document.activeElement) return;
    const box = target.getBoundingClientRect(), isCovered = [...document.querySelectorAll('.topbar, .staying-notice')].some(cover => {
      const over = cover.getBoundingClientRect(), left = Math.max(box.left, over.left), top = Math.max(box.top, over.top), right = Math.min(box.right, over.right), bottom = Math.min(box.bottom, over.bottom);
      // What is in the bar itself, or in a layer above it, is not covered.
      return right > left && bottom > top && !cover.contains(target) && cover.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
    });
    if (isCovered) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
});
// Before all others, because some of them measure the text.
app.addEventListener('input', ({ target }) => setDirection(target), true);
app.addEventListener('focusin', ({ target }) => { if (['search-input', 'catalog-filter'].includes(target.id)) void loadSearchWords(); });
app.addEventListener('input', ({ target }) => {
  if (['search-input', 'catalog-filter'].includes(target.id)) void loadSearchWords();
  if (target.id === 'search-input') drawSearch();
  if (target.id === 'catalog-filter') { filterListing(target.value); notePlace({ filter: target.value }); }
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
// Before the listener that keeps downloads in Your Files.
let unchanged = null;
addEventListener('click', async event => {
  const link = event.target.closest?.('a[download]'), blob = link && fromDisk.get(link.href);
  if (!blob || link === unchanged) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (await hasChanged(blob)) { toast(CHANGED_SINCE, 8000); return; }
  unchanged = link;
  try { link.click(); } finally { unchanged = null; }
}, true);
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
document.addEventListener('paste', async event => {
  if (event.defaultPrevented) return; // a Studio took it
  if (middleClick) return;
  const field = event.target.closest?.('input, textarea, [contenteditable]'), pasted = [...event.clipboardData.files];
  const withFiles = pane => pane?.attach && pane.item.fields.some(field => field.type === 'files');
  const inTool = field && panes.some(withFiles) && panes.some(({ root }) => root.contains(field));
  // A field takes text. Files without text go from there to the recipe, or to a tool on the page that can use them.
  if (field && (!pasted.length || event.clipboardData.getData('text') || !recipesRoot()?.contains(field) && !inTool)) return;
  if (pasted.length) {
    event.preventDefault();
    await learnAll(pasted);
    const pane = [paneOf(event.target), ...panes].find(pane => withFiles(pane) && pasted.every(file => pane.item.fields.some(field => field.type === 'files' && fieldAccepts(field, file))));
    if (!pane && inTool) { toast(`${namesOf(pasted)} cannot be used here. ${pasted.length > 1 ? 'They do' : 'It does'} not fit a tool on this page.`); return; }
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
  if (event.key === 'Enter' && (document.activeElement === document.body || document.activeElement?.matches('#main, #main h1'))) {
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
// Safari sends only `beforeunload` when the user quits it.
for (const name of ['pagehide', 'beforeunload']) window.addEventListener(name, () => { for (const pane of panes) pane.save?.(); });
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
const places = new Map(tabStore.list('lk-places'));
let historyEntry, historyEntries = 0, leaving = false;
function placeInHistory() {
  historyEntry = history.state?.entry;
  if (!historyEntry) history.replaceState({ ...history.state, entry: historyEntry = `${pageId}.${++historyEntries}` }, '');
  leaving = false;
  return currentRoute()[0] === 'tool' ? undefined : places.get(historyEntry);
}
function notePlace(values) {
  const place = { ...places.get(historyEntry), ...values };
  places.delete(historyEntry); // The last one used stands at the end.
  places.set(historyEntry, place);
}
window.addEventListener('popstate', () => { leaving = location.hash !== shownAt; });
// A link to the page that is open already would only take away what is noted in its entry of the browser's history.
document.addEventListener('click', event => {
  const link = event.target.closest?.('a[href^="#"]');
  if (link?.getAttribute('href') === location.hash && !link.target && !(event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) event.preventDefault();
});
window.addEventListener('scroll', () => {
  if (leaving) return;
  holdPlace();
  if (held && window.scrollY === held.seen) return;
  held = null;
  notePlace({ top: window.scrollY });
}, { passive: true });
// A tool can be loaded again before the user goes back from it.
window.addEventListener('pagehide', () => { tabStore.put('lk-places', JSON.stringify([...places].slice(-50))); });
// Brings back what was noted when the user left the open page: the filter of a list and how far the page was scrolled.
// Parts of a page that are read or asked for after it is drawn can move what stands below them. So the page is held at
// its place until the user does something or scrolls, for half a minute at most.
let held = null; // The place, the one that the page had room for, and the size of the page at that time
function putToPlace() {
  window.scrollTo(0, held.top);
  Object.assign(held, { seen: window.scrollY, height: app.offsetHeight });
}
function holdPlace() {
  if (!held || leaving || app.offsetHeight === held.height) return;
  if (window.innerWidth !== held.width || performance.now() > held.until) held = null;
  else putToPlace();
}
// A part above the view that is filled in later would push away what is being read. Chromium and Firefox move the page along
// with it. Safari does not, or no longer once the user has scrolled.
const KEEPS_SIGHT = 'GestureEvent' in globalThis;
let sight = null, sightTimer = null; // what stands at the top of the view, and where
const topOf = node => node.getBoundingClientRect().top;
function noteSight() {
  sight = null;
  if (held || leaving || !window.scrollY) return;
  const under = document.querySelector('.topbar')?.getBoundingClientRect().bottom || 0, { left, width } = app.getBoundingClientRect();
  for (let y = under + 4; y < window.innerHeight; y += 20) {
    const node = document.elementFromPoint(left + width / 2, y);
    if (app.contains(node) && topOf(node) >= under - 40) { sight = { node, top: topOf(node), scrolled: window.scrollY, width: window.innerWidth }; return; }
  }
}
function keepSight() {
  if (sight?.node.isConnected && !leaving && !held && window.scrollY === sight.scrolled && window.innerWidth === sight.width) {
    const by = topOf(sight.node) - sight.top;
    if (Math.abs(by) > 1) window.scrollBy({ top: by, behavior: 'instant' });
  }
  noteSight();
}
new ResizeObserver(() => { holdPlace(); if (KEEPS_SIGHT) keepSight(); }).observe(app);
if (KEEPS_SIGHT) window.addEventListener('scroll', () => {
  sight = null;
  clearTimeout(sightTimer);
  sightTimer = setTimeout(noteSight, 100);
}, { passive: true });
for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown', 'input']) window.addEventListener(type, () => { held = null; }, { capture: true, passive: true });
function goTo({ top = 0, filter } = {}) {
  sight = null;
  showFiltered(filter);
  held = { top, width: window.innerWidth, until: performance.now() + 30000 };
  putToPlace();
  if (!top) held = null;
  if (filter) void loadSearchWords(); // This can find other tools, see redrawSearches().
}
// Shows the page that the address names. The focus moves to its start, unless a control outside the page or on the
// new page has it. The link that skips to the content gets it back when the search closes, and does not keep it.
function openPage(place) {
  say('');
  render();
  goTo(place);
  if (!document.activeElement || document.activeElement.matches('body, .skip')) pageStart().focus({ preventScroll: true });
}
window.addEventListener('hashchange', () => {
  for (const dialog of document.querySelectorAll('body > dialog[open]')) dialog.close('cancel');
  setNav(false);
  const place = placeInHistory();
  shownAt = location.hash;
  if (!updateChain()) openPage(place);
});
// The menu also closes when its link leads to the page that is already open.
app.addEventListener('click', event => { if (event.target.closest('.sidebar a')) setNav(false); });
document.querySelector('.skip').addEventListener('click', event => {
  event.preventDefault();
  pageStart().focus();
});
// Safari does not give the focus to a button that is clicked, but to what stands around it. Menus and windows return the focus to
// the button that opened them, so it gets it here, as in other browsers. A control that keeps the focus on purpose, such as a text
// box beside its toolbar, is left alone.
let takesFocus = false;
window.addEventListener('pointerdown', () => { takesFocus = false; }, true);
window.addEventListener('mousedown', event => { takesFocus = !event.defaultPrevented; });
document.addEventListener('click', ({ target }) => {
  const control = takesFocus && target.closest?.('button, summary, input'), around = document.activeElement ?? document.body;
  takesFocus = false;
  if (control && control !== around && around.contains(control)) control.focus({ preventScroll: true });
}, true);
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
void joinWatching();
sayMissed();
const placeAtStart = placeInHistory();
render();
if (placeAtStart) goTo(placeAtStart);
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
      const files = (await Promise.all(handles.map(handle => handle.getFile().catch(() => null)))).filter(Boolean);
      watchFiles(files);
      intake(files);
    });
  }
}
dropLast();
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
