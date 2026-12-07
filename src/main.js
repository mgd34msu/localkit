import '@fontsource-variable/manrope/wght.css';
import '@fontsource-variable/space-grotesk/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './style.css';
import { icon } from './icons.js';
import { groups, quick, customIcons, aliases, referenceEntries } from './catalog.js';
import { load, save, clearPreferences, cachedFile } from './storage.js';

const modules = import.meta.glob(['./tools/*.js', '!./tools/*-worker.js', '!./tools/schema.js'], { eager: true, import: 'tools' });
const definitions = Object.assign({}, ...Object.values(modules).filter(Boolean));
const catalog = [...new Map(referenceEntries.filter(([id]) => definitions[id]).map(([id, name, group]) => [id, { id, name, group, ...definitions[id] }])).values()];
const byID = new Map(catalog.map(item => [item.id, item]));
const app = document.querySelector('#app');
const state = {
  favorites: load('favorites', []), history: load('history', []), recent: load('recent', []),
  prefs: load('preferences', { theme: 'dark', remember: true, copies: false, collapsed: false }),
  mobileNav: false, pending: null, controller: null,
};

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const toolHref = id => '#/tool/' + encodeURIComponent(id);
const groupHref = id => '#/category/' + encodeURIComponent(id);
const size = value => value < 1024 ? `${value} B` : value < 1048576 ? `${(value / 1024).toFixed(1)} KB` : `${(value / 1048576).toFixed(1)} MB`;
const hotkey = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
let notifier;
let cleanupWidget;
let runSequence = 0;
let renderSequence = 0;
const resultURLs = new Set();

function currentRoute() {
  const [, view = '', raw = ''] = location.hash.split('/');
  try { return [view, decodeURIComponent(raw)]; }
  catch { return ['', '']; }
}

function applyTheme() {
  const value = state.prefs.theme;
  document.documentElement.dataset.theme = value === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : value;
  document.querySelector('meta[name="theme-color"]').content = document.documentElement.dataset.theme === 'light' ? '#f2f3ee' : '#131615';
}
matchMedia('(prefers-color-scheme: light)').addEventListener('change', applyTheme);
applyTheme();

function toast(message) {
  clearTimeout(notifier);
  let node = document.querySelector('#notice');
  if (!node) {
    node = document.createElement('div');
    node.id = 'notice';
    node.className = 'toast';
    node.setAttribute('role', 'status');
    document.body.append(node);
  }
  node.textContent = message;
  node.hidden = false;
  notifier = setTimeout(() => { node.hidden = true; }, 3800);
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
function shell(view, arg, activeTool) {
  const activeGroup = activeTool?.group || (view === 'category' ? arg : '');
  const title = activeTool?.name || groups[activeGroup]?.name || ({ browse: 'All tools', favorites: 'Favorites', recent: 'Recent', settings: 'Settings', privacy: 'Privacy' })[view] || 'Workspace';
  return `<div class="shell ${state.prefs.collapsed ? 'collapsed' : ''} ${state.mobileNav ? 'nav-open' : ''}">
    <aside class="sidebar" aria-label="Sidebar">
      <div class="identity">${brand()}<button class="icon-button rail-toggle" data-action="collapse" aria-label="Toggle sidebar" title="Toggle sidebar">${icon('sidebar', 17)}</button></div>
      <nav class="primary" aria-label="Workspace">
        ${navLink('#/', 'Workspace', 'home', !view)}
        ${navLink('#/browse', 'All tools', 'layout', view === 'browse')}
        ${navLink('#/favorites', 'Favorites', 'star', view === 'favorites')}
        ${navLink('#/recent', 'Recent', 'clock', view === 'recent')}
      </nav>
      <div class="rail-label">Categories</div>
      <nav class="category-nav" aria-label="Categories">${Object.entries(groups).filter(([id]) => catalog.some(tool => tool.group === id)).map(([id, group]) => `<a class="nav-link category-link ${id === activeGroup ? 'current' : ''}" href="${groupHref(id)}" title="${group.name}">${glyph(id, id, 'mini')}<span>${group.name}</span><small>${catalog.filter(tool => tool.group === id).length}</small></a>`).join('')}</nav>
      <nav class="rail-foot" aria-label="Preferences">${navLink('#/settings', 'Settings', 'settings', view === 'settings')}${navLink('#/privacy', 'Privacy', 'security', view === 'privacy')}</nav>
    </aside>
    <button class="scrim" data-action="mobile" aria-label="Close navigation"></button>
    <div class="workspace">
      <header class="topbar">
        <button class="icon-button menu-toggle" data-action="mobile" aria-label="Toggle navigation">${icon('menu')}</button>
        <div class="breadcrumb">${activeTool ? `<a href="${groupHref(activeTool.group)}">${groups[activeTool.group].name}</a>${icon('chevron', 14)}` : ''}<span>${esc(title)}</span></div>
        <button class="global-search" data-action="search">${icon('search', 17)}<span>Search tools…</span><kbd>${hotkey} K</kbd></button>
        <div class="top-actions"><span class="local-status" title="Processing stays in your browser"><i></i> <span>Local mode</span></span><button data-action="theme" class="icon-button theme-button" aria-label="Toggle light and dark mode" title="Toggle theme">${icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', 18)}</button></div>
      </header>
      <main id="main" tabindex="-1"></main>
      <footer class="foot"><span>LocalKit</span><a href="#/privacy">${icon('lock', 14)} On-device processing</a></footer>
    </div>
  </div>
  <dialog id="search-dialog" class="search-dialog" aria-label="Search tools">
    <div class="search-entry">${icon('search')}<input id="search-input" type="search" autocomplete="off" placeholder="Find a tool…" aria-label="Find a tool"><button class="icon-button" data-action="close-search" aria-label="Close search">${icon('close', 17)}</button></div>
    <div id="search-results" class="search-results"></div>
    <div class="search-footer"><span><kbd>↑</kbd> <kbd>↓</kbd> Navigate</span><span><kbd>Enter</kbd> Open</span></div>
  </dialog>`;
}

function card(item, compact = false) {
  if (!item) return '';
  const saved = state.favorites.includes(item.id);
  return `<article class="tool-card ${compact ? 'compact-card' : ''}"><a href="${toolHref(item.id)}" class="card-link">
    ${glyph(item.group, customIcons[item.id])}<div><h3>${esc(item.name)}</h3>${compact ? '' : `<p>${esc(item.description)}</p>`}</div></a>
    <button type="button" data-star="${item.id}" class="icon-button favorite ${saved ? 'is-favorite' : ''}" aria-pressed="${saved}" aria-label="${saved ? 'Remove' : 'Add'} favorite ${esc(item.name)}" title="${saved ? 'Remove favorite' : 'Add favorite'}">${icon('star', 17)}</button>
  </article>`;
}
function cards(items, compact = false) { return `<div class="tool-grid ${compact ? 'compact-grid' : ''}">${items.map(item => card(item, compact)).join('')}</div>`; }

function home() {
  const favorites = state.favorites.map(id => byID.get(id)).filter(Boolean);
  return `<section class="hero">
    <div class="hero-copy">
      <div class="hero-kicker">${icon('network', 16)} <span>SELF-HOSTED TOOLBOX</span></div>
      <h1>Your tools.<br><em>Your network.</em></h1>
      <p>Edit PDFs and images, format data, and tackle everyday tasks. Everything runs in the browser on your local network.</p>
      <div class="hero-actions"><a class="button primary-button" href="#/browse">${icon('layout', 18)} Browse all tools</a><button class="button secondary-button" data-action="search">${icon('search', 17)} Find a tool</button></div>
    </div>
    <div class="drop-panel" id="universal-drop">
      <div class="drop-caption">${icon('upload', 15)} OPEN A FILE</div>
      <div class="drop-content">
        <div class="drop-art" aria-hidden="true"><span>${icon('images', 26)}</span><span>${icon('pdf', 31)}</span><span>${icon('braces', 26)}</span></div>
        <h2>Drop a file here</h2>
        <p>LocalKit opens a matching tool.</p>
        <label class="button primary-button upload-button">${icon('plus', 17)} Choose file<input id="universal-file" type="file" multiple></label>
      </div>
      <div class="drop-types"><span>PDF</span><span>Images</span><span>CSV</span><span>JSON</span><span>ZIP</span><span>Media</span></div>
    </div>
  </section>
  <section class="section"><div class="section-head"><div><h2>${icon('zap', 23)} Quick actions</h2><p>Jump straight into a tool.</p></div><a class="subtle-link" href="#/browse">All ${catalog.length} tools ${icon('chevron', 16)}</a></div>
  ${cards(quick.map(id => byID.get(id)).filter(Boolean), true)}</section>
  <section class="section"><div class="section-head"><div><h2>${icon('grid', 22)} Browse by category</h2></div></div>
  <div class="category-grid">${Object.entries(groups).filter(([id]) => catalog.some(tool => tool.group === id)).map(([id, group]) => `<a class="category-card" href="${groupHref(id)}">${glyph(id)}<div><h3>${group.name}</h3><p>${group.summary}</p></div>${icon('chevron', 17)}</a>`).join('')}</div></section>
  ${favorites.length ? `<section class="section"><div class="section-head"><h2>${icon('star', 20)} Favorites</h2></div>${cards(favorites.slice(0, 6))}</section>` : ''}
  ${state.recent.length ? `<section class="section"><div class="section-head"><h2>${icon('clock', 20)} Recent files</h2><a class="subtle-link" href="#/recent">View recent ${icon('chevron', 16)}</a></div>${recentFiles(state.recent.slice(0, 4))}</section>` : ''}`;
}
function heading(title, subtitle, group) {
  return `<div class="page-title">${group ? glyph(group) : ''}<div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div></div>`;
}
function browse(group) {
  const items = group ? catalog.filter(tool => tool.group === group) : catalog;
  return `${heading(group ? groups[group].name : 'All tools', group ? groups[group].summary : 'Find a tool to run directly in this browser.', group)}
    <div class="filter-bar"><label class="filter-input">${icon('search', 17)}<input id="catalog-filter" type="search" placeholder="Filter ${group ? groups[group].name.toLowerCase() : 'tools'}…" aria-label="Filter tools"></label><span id="filter-count">${items.length} tools</span></div>
    <div id="catalog-items">${cards(items)}</div>`;
}
function empty(symbol, title, description) {
  return `<div class="empty">${icon(symbol, 30)}<h2>${title}</h2><p>${description}</p><a class="button secondary-button" href="#/browse">Browse tools</a></div>`;
}
function recentFiles(entries) {
  return `<div class="recent-list">${entries.map(file => `<div class="recent-row">${glyph(byID.get(file.tool)?.group || 'files')}<div><strong>${esc(file.name)}</strong><small>${size(file.size)} · ${esc(new Date(file.time).toLocaleDateString())}</small></div><button class="button secondary-button" data-reopen="${esc(file.id)}">${file.saved ? 'Reopen' : 'Open tool'}</button></div>`).join('')}</div>`;
}
function settings() {
  const { theme, remember, copies, collapsed } = state.prefs;
  return `${heading('Settings', 'Preferences and history belong to this browser profile.')}<div class="settings-list">
  <section><div><h2>Theme</h2><p>Choose the workspace appearance.</p></div><label><span class="sr-only">Theme</span><select data-preference="theme">${['dark', 'light', 'system'].map(option => `<option ${option === theme ? 'selected' : ''}>${option}</option>`).join('')}</select></label></section>
  <section><div><h2>Recent files</h2><p>Remember file names, types and sizes.</p></div><label class="switch"><input aria-label="Remember recent files" data-preference="remember" type="checkbox" ${remember ? 'checked' : ''}><span></span></label></section>
  <section><div><h2>Keep file copies</h2><p>Save files up to 25 MB in this browser for reopening.</p></div><label class="switch"><input aria-label="Keep file copies" data-preference="copies" type="checkbox" ${copies ? 'checked' : ''} ${remember ? '' : 'disabled'}><span></span></label></section>
  <section><div><h2>Compact sidebar</h2><p>Show category icons on desktop.</p></div><label class="switch"><input aria-label="Compact sidebar" data-preference="collapsed" type="checkbox" ${collapsed ? 'checked' : ''}><span></span></label></section>
  <section><div><h2>History</h2><p>Clear recent tools and file history.</p></div><button class="button secondary-button" data-action="clear-history">Clear history</button></section>
  <section><div><h2>Local data</h2><p>Clear favorites, settings, history and saved file copies.</p></div><button class="button danger-button" data-action="erase">Erase local data</button></section></div>`;
}
function privacy() {
  return `${heading('Privacy', 'Your browser does the work.')}
  <div class="settings-list info-list">
    <section><div><h2>File processing</h2><p>The host serves LocalKit’s code and assets. Tools read your files in the tab and generate downloads on your device.</p></div>${icon('file')}</section>
    <section><div><h2>Local network</h2><p>Use LocalKit while connected to your homelab network, even when the internet is unavailable. On a secure origin, the browser can also cache the app and previously loaded engines for use away from the host.</p></div>${icon('network')}</section>
    <section><div><h2>Browser storage</h2><p>Preferences, favorites and history are stored locally. File copies are optional and can be cleared in Settings.</p></div><a class="button secondary-button" href="#/settings">Settings</a></section>
  </div>`;
}

function fieldMarkup(field) {
  const { id, label, type, value, options, accept, multiple, placeholder, min, max, step } = field;
  if (type === 'files') return `<div class="form-field file-field"><label class="file-select">${icon('upload', 20)}<span>${esc(label)}</span><input name="${id}" type="file" ${accept ? `accept="${esc(accept)}"` : ''} ${multiple ? 'multiple' : ''} ${field.directory ? 'webkitdirectory multiple' : ''}></label><div class="selected-files" data-selected="${id}"></div></div>`;
  if (type === 'checkbox') return `<label class="check-field"><input name="${id}" type="checkbox" ${value ? 'checked' : ''}> <span>${esc(label)}</span></label>`;
  const attrs = `${min != null ? `min="${min}"` : ''} ${max != null ? `max="${max}"` : ''} ${type === 'number' ? `step="${step ?? (Number.isInteger(value) ? 1 : 'any')}"` : ''}`;
  return `<label class="form-field"><span>${esc(label)}</span>${type === 'textarea' ? `<textarea name="${id}" placeholder="${esc(placeholder)}" spellcheck="false">${esc(value)}</textarea>` : type === 'select' ? `<select name="${id}">${options.map(option => { const [key, display] = Array.isArray(option) ? option : [option, option]; return `<option value="${esc(key)}" ${String(key) === String(value) ? 'selected' : ''}>${esc(display)}</option>`; }).join('')}</select>` : `<input name="${id}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${attrs}></label>`}${type === 'number' || !['textarea', 'select'].includes(type) ? '' : '</label>'}`;
}
function toolPage(item) {
  const saved = state.favorites.includes(item.id);
  return `<div class="tool-heading">${heading(item.name, item.description, item.group)}
    <button class="button secondary-button favorite ${saved ? 'is-favorite' : ''}" data-star="${item.id}" aria-pressed="${saved}">${icon('star', 18)}<span>${saved ? 'Saved' : 'Favorite'}</span></button></div>
  <div id="tool-widget"></div>
  ${item.run ? `<div class="tool-layout"><section class="tool-panel"><div class="panel-heading"><h2>Input</h2><button data-action="reset-tool" class="text-button">Reset</button></div>
  <form id="tool-form" novalidate>${item.fields.map(fieldMarkup).join('')}<div class="form-actions"><button class="button primary-button" id="run" type="submit">${icon('zap', 17)} ${esc(item.action || 'Run tool')}</button>${item.preview ? `<button class="button secondary-button" data-tool-preview type="button">${icon('images', 16)} Preview</button>` : ''}</div></form></section>
  <section class="tool-panel output-panel"><div class="panel-heading"><h2>Result</h2><button data-action="copy" class="icon-button" aria-label="Copy result" title="Copy result" hidden>${icon('copy', 17)}</button></div><div id="result" class="result" aria-live="polite"><div class="result-empty">${icon('layers', 25)}<p>Results appear here.</p></div></div></section></div>` : ''}
  <section class="section related"><div class="section-head"><h2>Related tools</h2><a class="subtle-link" href="${groupHref(item.group)}">${groups[item.group].name} ${icon('chevron', 15)}</a></div>
  ${cards(catalog.filter(tool => tool.group === item.group && tool.id !== item.id).slice(0, 6), true)}</section>`;
}
function render() {
  const renderID = ++renderSequence;
  runSequence++;
  state.controller?.abort();
  cleanupWidget?.();
  cleanupWidget = null;
  for (const url of resultURLs) URL.revokeObjectURL(url);
  resultURLs.clear();
  const [view, arg] = currentRoute();
  const item = view === 'tool' ? byID.get(arg) : null;
  if (item && state.history[0] !== item.id) {
    state.history = [item.id, ...state.history.filter(id => id !== item.id)].slice(0, 35);
    save('history', state.history);
  }
  document.title = item ? item.name + ' · LocalKit' : 'LocalKit — Local toolbox';
  app.innerHTML = shell(view, arg, item);
  const main = document.querySelector('#main');
  if (item) main.innerHTML = toolPage(item);
  else if (view === 'browse' || view === 'category' && groups[arg]) main.innerHTML = browse(view === 'category' ? arg : '');
  else if (view === 'favorites') {
    const favorites = state.favorites.map(id => byID.get(id)).filter(Boolean);
    main.innerHTML = heading('Favorites', 'Keep your go-to tools in one place.') + (favorites.length ? cards(favorites) : empty('star', 'No favorites yet', 'Use the star beside a tool to save it here.'));
  } else if (view === 'recent') {
    const history = state.history.map(id => byID.get(id)).filter(Boolean);
    main.innerHTML = heading('Recent', 'Pick up with a recent tool or file.') + (history.length || state.recent.length ? `${state.recent.length ? `<section class="section"><h2>Files</h2>${recentFiles(state.recent)}</section>` : ''}${history.length ? `<section class="section"><h2>Tools</h2>${cards(history, true)}</section>` : ''}` : empty('clock', 'Nothing here yet', 'Opened tools and files will appear here.'));
  } else if (view === 'settings') main.innerHTML = settings();
  else if (view === 'privacy') main.innerHTML = privacy();
  else if (view) main.innerHTML = heading('Tool unavailable', 'Browse the tools that are available in this LocalKit build.') + '<a class="button primary-button" href="#/browse">Browse tools</a>';
  else main.innerHTML = home();
  if (item) {
    const pending = state.pending?.id === item.id ? state.pending : null;
    state.pending = null;
    if (item.run) wireForm(item, pending);
    if (item.widget) import('./widgets.js').then(({ mountWidget }) => {
      if (renderID === renderSequence) cleanupWidget = mountWidget(document.querySelector('#tool-widget'), item.widget);
    }).catch(error => { if (renderID === renderSequence) toast(error.message); });
  }
}
function navigate(id, payload = {}) {
  if (!byID.has(id)) id = 'file-inspector';
  state.pending = { ...payload, id };
  if (location.hash === toolHref(id)) render();
  else location.hash = toolHref(id);
}
function responsibleTool(input) {
  if (input.length > 1 && input.every(file => file.type === 'application/pdf' || /\.pdf$/i.test(file.name))) return 'pdf-merge';
  if (input.length > 1 && input.every(file => file.type.startsWith('image/'))) return 'batch-images';
  if (input.length > 1) return 'zip-create';
  const file = input[0];
  const ext = file.name.split('.').at(-1).toLowerCase();
  return aliases[ext] || (file.type.startsWith('image/') ? 'image-convert' : file.type.startsWith('audio/') ? 'audio-inspector' : file.type.startsWith('video/') ? 'video-inspector' : 'file-inspector');
}
function intake(input) {
  const files = Array.from(input || []);
  if (files.length) navigate(responsibleTool(files), { files });
}
async function remember(files, item) {
  if (!state.prefs.remember || !files.length) return;
  const rows = [];
  for (const file of files) {
    const id = [file.name, file.size, file.lastModified].join('~');
    let saved = false;
    if (state.prefs.copies && file.size <= 25 * 1024 ** 2) {
      try { await cachedFile('put', id, file); saved = true; }
      catch { toast('This browser could not save a file copy.'); }
    }
    rows.push({ id, name: file.name, size: file.size, time: Date.now(), saved, tool: item.id });
  }
  if (!state.prefs.remember) return;
  const next = [...new Map([...state.recent, ...rows].map(row => [row.id, row])).values()].sort((a, b) => b.time - a.time);
  state.recent = next.slice(0, 24);
  save('recent', state.recent);
  for (const row of next.slice(24).filter(row => row.saved)) cachedFile('delete', row.id).catch(() => {});
}

function resultURL(blob) {
  const url = URL.createObjectURL(blob);
  resultURLs.add(url);
  return url;
}
function showResult(node, value) {
  for (const url of resultURLs) URL.revokeObjectURL(url);
  resultURLs.clear();
  const result = typeof value === 'string' || typeof value === 'number' ? { text: String(value) } : value ?? {};
  const pieces = [];
  if (result.note) pieces.push(`<p class="result-note">${esc(result.note)}</p>`);
  if (result.stats) pieces.push(`<dl class="stats">${Object.entries(result.stats).map(([key, val]) => `<div><dt>${esc(key)}</dt><dd>${esc(val)}</dd></div>`).join('')}</dl>`);
  if (result.swatches) pieces.push(`<div class="swatches">${result.swatches.map(value => /^#[0-9a-f]{3,8}$/i.test(value) ? `<button data-copy-value="${esc(value)}" class="swatch" style="--swatch:${esc(value)}">${esc(value)}</button>` : '').join('')}</div>`);
  if (result.canvas) pieces.push('<div class="canvas-output"></div>');
  if (result.chart) pieces.push('<canvas class="chart" width="720" height="340" aria-label="Chart of the result"></canvas>');
  if (result.html) pieces.push(`<div class="prose-preview">${result.html}</div>`);
  if (result.preview) pieces.push('<iframe class="preview-frame" sandbox title="Local preview"></iframe>');
  if (result.table) {
    const { headers, rows } = result.table;
    pieces.push(`<div class="table-wrap"><table><thead><tr>${headers.map(cell => `<th>${esc(cell)}</th>`).join('')}</tr></thead><tbody>${rows.slice(0, 500).map(row => `<tr>${row.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${rows.length > 500 ? '<p class="muted">Preview shows the first 500 rows.</p>' : ''}`);
  }
  if (Object.hasOwn(result, 'tree')) pieces.push(`<div class="tree">${tree(result.tree)}</div>`);
  if (result.diff) pieces.push(`<pre class="diff-output">${result.diff.map(part => `<span class="${part.added ? 'added' : part.removed ? 'removed' : ''}">${esc(part.value)}</span>`).join('')}</pre>`);
  if (Object.hasOwn(result, 'text')) pieces.push(`<pre class="text-output">${esc(result.text)}</pre>`);
  if (result.files?.length) pieces.push(`<div class="download-list">${result.files.map(file => {
    const url = resultURL(file.blob);
    const filename = esc(file.name);
    const preview = file.blob.type.startsWith('image/') ? `<img src="${url}" alt="${filename}" loading="lazy">`
      : file.blob.type.startsWith('audio/') ? `<audio src="${url}" controls></audio>`
      : file.blob.type.startsWith('video/') ? `<video src="${url}" controls playsinline></video>` : '';
    return `<div>${preview}<a class="button secondary-button download-link" download="${filename}" href="${url}">${icon('download', 17)} <span>${filename}</span><small>${size(file.blob.size)}</small></a></div>`;
  }).join('')}</div>`);
  node.innerHTML = pieces.join('') || '<p class="result-note">No output.</p>';
  if (result.canvas) node.querySelector('.canvas-output').append(result.canvas);
  if (result.chart) drawChart(node.querySelector('canvas'), result.chart);
  if (result.preview) node.querySelector('iframe').srcdoc = result.preview;
  const copyable = Object.hasOwn(result, 'text') ? String(result.text) : result.stats ? Object.entries(result.stats).map(([key, val]) => key + ': ' + val).join('\n') : result.diff ? result.diff.map(part => part.value).join('') : null;
  const copy = document.querySelector('[data-action="copy"]');
  if (copy) {
    copy.hidden = copyable === null;
    copy.dataset.value = copyable ?? '';
  }
}
function tree(value, name = 'Root', depth = 0) {
  if (depth > 10) return '<div>…</div>';
  if (value === null || typeof value !== 'object') return `<div><b>${esc(name)}</b> ${esc(JSON.stringify(value))}</div>`;
  const entries = Object.entries(value);
  return `<details ${depth < 2 ? 'open' : ''}><summary><b>${esc(name)}</b> ${Array.isArray(value) ? 'Array' : 'Object'} · ${entries.length}</summary>${entries.slice(0, 250).map(([key, child]) => tree(child, key, depth + 1)).join('')}</details>`;
}
function drawChart(canvas, { mode, points, label }) {
  const ctx = canvas.getContext('2d');
  const width = canvas.width, height = canvas.height;
  const color = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  const foreground = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim();
  const values = points.map(([, value]) => value);
  if (!values.length) return;
  const min = Math.min(0, ...values), max = Math.max(1, ...values);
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
  const step = (width - 95) / values.length;
  const y = value => height - 54 - (value - min) / (max - min) * (height - 102);
  ctx.strokeStyle = foreground;
  ctx.globalAlpha = 0.35;
  ctx.beginPath(); ctx.moveTo(60, y(0)); ctx.lineTo(width - 20, y(0)); ctx.stroke(); ctx.globalAlpha = 1;
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  values.forEach((value, i) => {
    const x = 60 + (i + 0.5) * step;
    if (mode === 'Line') { if (i) ctx.lineTo(x, y(value)); else ctx.moveTo(x, y(value)); }
    else if (mode === 'Scatter') { ctx.moveTo(x + 3, y(value)); ctx.arc(x, y(value), 3, 0, 2 * Math.PI); }
    else ctx.fillRect(x - step * .33, Math.min(y(value), y(0)), Math.max(1, step * .66), Math.abs(y(0) - y(value)));
  });
  if (mode === 'Line') ctx.stroke();
  if (mode === 'Scatter') ctx.fill();
  ctx.fillStyle = foreground;
  points.forEach(([name], i) => { if (i % Math.ceil(points.length / 9) === 0) ctx.fillText(String(name).slice(0, 9), 53 + i * step, height - 23); });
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
  return output => {
    current = output?.presentation;
    controls.hidden = !current;
    if (!current) return;
    label.textContent = `Page ${current.page} of ${current.pages}`;
    previous.disabled = current.page <= 1;
    next.disabled = current.page >= current.pages;
  };
}
function wireForm(item, pending) {
  const form = document.querySelector('#tool-form');
  const result = document.querySelector('#result');
  const button = document.querySelector('#run');
  const selected = new Map();
  const updatePresentation = item.id === 'pdf-presentation'
    ? presentationControls(result.closest('.output-panel'), form, () => run())
    : null;
  let debounce;
  function setFiles(id, files) {
    selected.set(id, files);
    form.querySelector(`[data-selected="${id}"]`).innerHTML = files.map(file => `<div>${icon('file', 15)} <span>${esc(file.name)}</span><small>${size(file.size)}</small></div>`).join('');
  }
  async function run(reportErrors = true, preview = false) {
    if (!form.isConnected) return;
    if (!form.checkValidity()) {
      if (reportErrors) form.reportValidity();
      return;
    }
    const values = Object.fromEntries(item.fields.map(field => {
      const control = form.elements.namedItem(field.id);
      return [field.id, field.type === 'files' ? selected.get(field.id) || [] :
        field.type === 'checkbox' ? control.checked : field.type === 'number' ? (control.value === '' ? field.value : control.valueAsNumber) : control.value];
    }));
    const runID = ++runSequence;
    state.controller?.abort();
    state.controller = new AbortController();
    const signal = state.controller.signal;
    button.disabled = !item.live;
    form.setAttribute('aria-busy', 'true');
    const progress = message => {
      if (runID === runSequence) result.innerHTML = `<p class="result-note">${esc(message)}</p>`;
    };
    if (reportErrors) progress('Working…');
    try {
      const output = await (preview ? item.preview : item.run)(values, { signal, progress });
      if (runID !== runSequence) return;
      showResult(result, output);
      updatePresentation?.(output);
      if (output?.placement) {
        const canvas = output.canvas;
        canvas.classList.add('placement-canvas');
        canvas.addEventListener('click', event => {
          const box = canvas.getBoundingClientRect();
          form.elements.namedItem('x').value = Math.max(0, Math.round((event.clientX - box.left) / box.width * canvas.width / output.placement.scale));
          form.elements.namedItem('y').value = Math.max(0, Math.round((event.clientY - box.top) / box.height * canvas.height / output.placement.scale));
          run(true, true);
        });
      }
    } catch (error) {
      if (runID === runSequence && reportErrors) {
        const copy = document.querySelector('[data-action="copy"]');
        if (copy) copy.hidden = true;
        result.innerHTML = `<p class="error" role="alert">${esc(error.message || error)}</p>`;
      }
    } finally {
      if (runID === runSequence) {
        button.disabled = false;
        form.removeAttribute('aria-busy');
      }
    }
  }
  form.querySelector('[data-tool-preview]')?.addEventListener('click', () => { clearTimeout(debounce); run(true, true); });
  form.addEventListener('submit', event => { event.preventDefault(); clearTimeout(debounce); run(); });
  form.addEventListener('input', event => {
    if (!item.live || event.target.type === 'file') return;
    clearTimeout(debounce);
    debounce = setTimeout(() => run(false), 160);
  });
  for (const fileField of item.fields.filter(field => field.type === 'files')) {
    const control = form.elements.namedItem(fileField.id);
    function accept(input) {
      const chosen = Array.from(input);
      setFiles(fileField.id, fileField.multiple || fileField.directory ? chosen : chosen.slice(0, 1));
      remember(selected.get(fileField.id), item);
      if (item.live) run();
    }
    control.addEventListener('change', () => accept(control.files));
    control.closest('.file-select').addEventListener('dragover', event => { event.preventDefault(); });
    control.closest('.file-select').addEventListener('drop', event => {
      event.preventDefault();
      event.stopPropagation();
      accept(event.dataTransfer.files);
    });
  }
  if (pending?.text != null) {
    const first = item.fields.find(field => field.type === 'textarea');
    if (first) form.elements.namedItem(first.id).value = pending.text;
  }
  if (pending?.files?.length) {
    const first = item.fields.find(field => field.type === 'files');
    if (first) {
      setFiles(first.id, pending.files);
      remember(pending.files, item);
      if (item.live || ['image-viewer', 'file-inspector', 'audio-inspector', 'video-inspector', 'font-inspector'].includes(item.id)) run();
    } else {
      const editor = item.fields.find(field => field.type === 'textarea');
      const [file] = pending.files;
      if (editor && file.size <= 25 * 1024 ** 2) {
        file.text().then(value => {
          if (!form.isConnected) return;
          form.elements.namedItem(editor.id).value = value;
          remember([file], item);
          if (item.live) run();
        }).catch(() => toast('The browser could not read that text file.'));
      } else toast('Choose a file supported by this tool.');
    }
  }
  if (item.auto || pending?.text != null && item.live) run(false);
}

function searchItems(query) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [...new Set([...state.favorites, ...state.history, ...quick, ...catalog.map(item => item.id)])].map(id => byID.get(id)).filter(Boolean).slice(0, 12);
  return catalog.map(item => {
    const name = item.name.toLowerCase();
    const haystack = `${name} ${item.id} ${item.description.toLowerCase()} ${groups[item.group].name.toLowerCase()}`;
    let rank = 0;
    for (const term of terms) {
      if (!haystack.includes(term)) return [item, -1];
      rank += name === term ? 12 : name.startsWith(term) ? 8 : name.includes(term) ? 5 : 1;
    }
    return [item, rank + (state.favorites.includes(item.id) ? 3 : 0)];
  }).filter(([, rank]) => rank >= 0).sort((a, b) => b[1] - a[1]).map(([item]) => item);
}
let searchIndex = 0;
function drawSearch() {
  const host = document.querySelector('#search-results');
  const input = document.querySelector('#search-input');
  const items = searchItems(input.value).slice(0, 18);
  searchIndex = Math.max(0, Math.min(searchIndex, items.length - 1));
  host.innerHTML = items.length ? items.map((item, i) => `<a class="search-item ${i === searchIndex ? 'highlight' : ''}" href="${toolHref(item.id)}">${glyph(item.group, customIcons[item.id])}<span><strong>${esc(item.name)}</strong><small>${esc(item.description)}</small></span><small class="search-category">${groups[item.group].name}</small></a>`).join('') : '<p class="result-note">No matching tools.</p>';
}
function openSearch() {
  const dialog = document.querySelector('#search-dialog');
  if (dialog.open) return;
  dialog.showModal();
  const input = document.querySelector('#search-input');
  input.value = '';
  searchIndex = 0;
  drawSearch();
  input.focus();
}
async function copyText(value) {
  try {
    if (navigator.clipboard && isSecureContext) await navigator.clipboard.writeText(value);
    else {
      const element = document.createElement('textarea');
      element.className = 'clipboard-helper';
      element.value = value;
      document.body.append(element);
      element.select();
      const copied = document.execCommand('copy');
      element.remove();
      if (!copied) throw new Error('Clipboard unavailable.');
    }
    toast('Copied to clipboard.');
  } catch {
    toast('Clipboard unavailable. Select and copy the result.');
  }
}
function updateStar(button) {
  const id = button.dataset.star;
  const saved = state.favorites.includes(id);
  state.favorites = saved ? state.favorites.filter(value => value !== id) : [id, ...state.favorites];
  save('favorites', state.favorites);
  if (currentRoute()[0] === 'favorites') { render(); return; }
  for (const match of document.querySelectorAll(`[data-star="${id}"]`)) {
    match.classList.toggle('is-favorite', !saved);
    match.setAttribute('aria-pressed', String(!saved));
    match.setAttribute('aria-label', `${saved ? 'Add' : 'Remove'} favorite ${byID.get(id).name}`);
    const label = match.querySelector('span');
    if (label) label.textContent = saved ? 'Favorite' : 'Saved';
  }
  toast(saved ? 'Removed from favorites.' : 'Saved to favorites.');
}
function preference() {
  save('preferences', state.prefs);
  applyTheme();
  render();
}
async function purgeHistory(all = false) {
  if (!confirm(all ? 'Erase LocalKit data saved in this browser?' : 'Clear recent tools and file history?')) return;
  state.history = [];
  state.recent = [];
  if (all) {
    clearPreferences();
    state.favorites = [];
    state.prefs = { theme: 'dark', remember: true, copies: false, collapsed: false };
  }
  save('history', []);
  save('recent', []);
  await cachedFile('clear').catch(() => {});
  preference();
  toast(all ? 'Local data erased.' : 'History cleared.');
}
app.addEventListener('click', async event => {
  const control = event.target.closest('button, a');
  if (!control) return;
  const dialog = document.querySelector('#search-dialog');
  if (control.classList.contains('search-item')) dialog.close();
  if (control.dataset.star) updateStar(control);
  if (control.dataset.copyValue != null) copyText(control.dataset.copyValue);
  if (control.dataset.reopen) {
    const entry = state.recent.find(file => file.id === control.dataset.reopen);
    if (!entry) return;
    const file = entry.saved && await cachedFile('get', entry.id).catch(() => null);
    navigate(entry.tool, file ? { files: [file] } : {});
  }
  switch (control.dataset.action) {
    case 'search': openSearch(); break;
    case 'close-search': dialog.close(); break;
    case 'collapse':
      state.prefs.collapsed = !state.prefs.collapsed;
      save('preferences', state.prefs);
      document.querySelector('.shell').classList.toggle('collapsed', state.prefs.collapsed);
      break;
    case 'mobile': state.mobileNav = !state.mobileNav; document.querySelector('.shell').classList.toggle('nav-open', state.mobileNav); break;
    case 'theme':
      state.prefs.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      save('preferences', state.prefs);
      applyTheme();
      control.innerHTML = icon(state.prefs.theme === 'dark' ? 'sun' : 'moon', 18);
      if (currentRoute()[0] === 'settings') document.querySelector('[data-preference="theme"]').value = state.prefs.theme;
      break;
    case 'copy': copyText(control.dataset.value); break;
    case 'reset-tool': render(); break;
    case 'clear-history': purgeHistory(); break;
    case 'erase': purgeHistory(true); break;
  }
});
app.addEventListener('change', async ({ target }) => {
  if (target.id === 'universal-file') intake(target.files);
  const key = target.dataset.preference;
  if (!key) return;
  state.prefs[key] = target.type === 'checkbox' ? target.checked : target.value;
  if ((key === 'copies' || key === 'remember') && !target.checked) {
    if (key === 'remember') state.prefs.copies = false;
    state.recent = key === 'remember' ? [] : state.recent.map(row => ({ ...row, saved: false }));
    save('recent', state.recent);
    await cachedFile('clear').catch(() => {});
  }
  preference();
});
app.addEventListener('input', ({ target }) => {
  if (target.id === 'search-input') { searchIndex = 0; drawSearch(); }
  if (target.id === 'catalog-filter') {
    const [view, group] = currentRoute();
    const items = (target.value.trim() ? searchItems(target.value) : catalog).filter(item => view !== 'category' || item.group === group);
    document.querySelector('#catalog-items').innerHTML = items.length ? cards(items) : '<p class="result-note">No matching tools.</p>';
    document.querySelector('#filter-count').textContent = `${items.length} tools`;
  }
});
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); openSearch(); return; }
  const dialog = document.querySelector('#search-dialog');
  if (!dialog?.open) return;
  const items = [...dialog.querySelectorAll('.search-item')];
  if (event.key === 'Enter' && document.activeElement.id === 'search-input' && items[searchIndex]) {
    event.preventDefault();
    items[searchIndex].click();
  }
  if (['ArrowDown', 'ArrowUp'].includes(event.key) && items.length) {
    event.preventDefault();
    searchIndex = (searchIndex + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items.forEach((item, index) => item.classList.toggle('highlight', index === searchIndex));
    items[searchIndex].scrollIntoView({ block: 'nearest' });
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
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  document.querySelector('#universal-drop')?.classList.remove('dragging');
  intake(event.dataTransfer.files);
});
document.addEventListener('paste', event => {
  if (event.target.closest('input, textarea, [contenteditable]')) return;
  if (event.clipboardData.files.length) { event.preventDefault(); intake(event.clipboardData.files); }
  else if (!currentRoute()[0]) {
    const text = event.clipboardData.getData('text');
    if (!text.trim()) return;
    event.preventDefault();
    let id = 'text-analyzer';
    try { JSON.parse(text); id = 'json-studio'; }
    catch { if (text.includes('\n') && /[,\t]/.test(text.split('\n')[0])) id = 'csv-studio'; }
    navigate(id, { text });
  }
});
window.addEventListener('hashchange', () => {
  state.mobileNav = false;
  render();
  window.scrollTo(0, 0);
});
render();
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
