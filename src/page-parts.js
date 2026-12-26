// Small helpers that several parts of the page use: messages, addresses, headings, types of files, drawing a part of the page again.
// Nothing here knows the tools or what the page holds: that is in src/main.js, which imports this file and is never imported.
import { isWatched } from './shared/changed-files.js';
import { icon } from './icons.js';
import { groups } from './catalog.js';
import { fieldFit, typeOf, typesInFile } from './shared/file-routing.js';
import { copyAndSay, esc, oneStop, reasonOf } from './shared/studio.js';
import { loadProblem, pageBuild, serverBuild } from './shared/loading.js';
import { currentId } from './shared/retired.js';
import { sayMessage } from './shared/spoken.js';

export const app = document.querySelector('#app');

export const toolHref = id => '#/tool/' + encodeURIComponent(id);
export const groupHref = id => '#/category/' + encodeURIComponent(id);
export const size = value => value < 1024 ? `${value} B` : value < 1048576 ? `${(value / 1024).toFixed(1)} KB` : `${(value / 1048576).toFixed(1)} MB`;
let notifier, untilDrawn;
const sniffedExts = new WeakMap();
// Download addresses made outside a tool's result, such as a profile export.
export const resultURLs = new Set();
// Results of tools that make or decrypt secrets, and of tools that were given such a result, are never stored.
// `secret` in a result says so for this one result.
export const holdsSecret = pane => Boolean(pane?.item.secret || pane?.secretInput || pane?.output?.secret);

export function currentRoute() {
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
// A tool with `upgrade` converts the values that version 1.1.0 stored in drafts, presets, recipes and links.
// Values stored since then carry this mark, because fields with the same name can mean the same old default or a choice.
const upToDate = '@form';
export const freshValues = item => item?.upgrade ? { [upToDate]: 2 } : {};
export const currentValues = (item, values) => item?.upgrade && values && !values[upToDate] ? { ...item.upgrade(values), ...freshValues(item) } : values;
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
// Long messages need more time to read. The time begins when the message is on the screen, because a page that is busy for some
// seconds would hide it before anyone has seen it. With `quiet`, screen readers get the same words from another place.
export function toast(message, duration = Math.min(Math.max(3800, String(message).length * 60), 15000), { quiet = false } = {}) {
  clearTimeout(notifier);
  cancelAnimationFrame(untilDrawn);
  let node = document.querySelector('#notice');
  if (!node) {
    node = document.createElement('div');
    node.id = 'notice';
    node.className = 'toast';
    noticeArea().prepend(node);
  }
  node.textContent = oneStop(message);
  node.hidden = false;
  if (!quiet) sayMessage(node.textContent);
  untilDrawn = requestAnimationFrame(() => { untilDrawn = requestAnimationFrame(() => { notifier = setTimeout(() => { node.hidden = true; }, duration); }); });
}
// A notice that stays until it is dismissed. A newer one with the same id takes its place. An `urgent` one interrupts
// screen readers.
export function showNotice(id, urgent, text, control = '') {
  document.getElementById(id)?.remove();
  const node = document.createElement('div');
  node.id = id;
  node.className = 'toast staying-notice';
  if (urgent) node.setAttribute('role', 'alert');
  node.innerHTML = `<p>${esc(oneStop(text))}</p><div class="widget-controls">${control}<button type="button" class="button secondary-button" data-dismiss>Dismiss</button></div>`;
  node.querySelector('[data-dismiss]').addEventListener('click', () => node.remove());
  noticeArea().append(node);
  if (!urgent) sayMessage(oneStop(text));
  return node;
}
// The server has another version than this page. Loading the page again takes away chosen files and text that is not
// stored, so that is left to the user. `isNeeded`: a part of the version of this page is gone from the server.
export function offerReload(isNeeded) {
  if (!isNeeded && document.querySelector('#update-notice')) return;
  const node = showNotice('update-notice', false, isNeeded
    ? 'LocalKit was updated on the server, and this page needs a part that only its own version had. Copy text that you still need, then reload the page.'
    : 'LocalKit was updated. Reload the page to use the new version. Files that you chose have to be chosen again.', '<button type="button" class="button primary-button" data-reload>Reload</button>');
  node.querySelector('[data-reload]').addEventListener('click', () => location.reload());
}

export function glyph(group, name, extra = '') {
  return `<span class="glyph ${groups[group]?.color || 'lime'} ${extra}">${icon(name || group, 19)}</span>`;
}

export function heading(title, subtitle, group) {
  return `<div class="page-title">${group ? glyph(group) : ''}<div><h1 tabindex="-1">${esc(title)}</h1><p>${esc(subtitle)}</p></div></div>`;
}
// Where the focus goes on a new page, and when what had it is gone: the title. Screen readers read it out then, while most say
// nothing about <main>.
export const pageStart = () => document.querySelector('#main h1') ?? document.querySelector('#main');
export function empty(symbol, title, description) {
  return `<div class="empty">${icon(symbol, 30)}<h2>${title}</h2><p>${description}</p><a class="button secondary-button" href="#/browse">Browse tools</a></div>`;
}

export const numberLimits = ({ min, max, step, type, value, inputmode }) => `${inputmode ? `inputmode="${esc(inputmode)}"` : ''} ${min != null ? `min="${esc(min)}"` : ''} ${max != null ? `max="${esc(max)}"` : ''} ${type === 'number' ? `step="${step ?? (Number.isInteger(value) ? 1 : 'any')}"` : ''}`;
// Runs `draw`, which replaces the control that has the focus, and gives the focus to the control that took its
// place, or to the first one that matches `otherwise`, or to the title of the page. Chromium reports a change of a half-filled field that is taken
// away. Handlers of changes ignore it while `drawing`, because what the field belonged to may have changed.
export let drawing = false;
export function keepFocus(draw, otherwise) {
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
  (next && !next.disabled ? next : otherwise ? document.querySelector(otherwise) : pageStart()).focus({ preventScroll: true });
}
// Gives `now` the content of `next`. What is the same in both is left alone, with the focus and what is typed there.
export function updateChildren(now, next) {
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
export function refreshParts(html, parts) {
  const fresh = document.createElement('template');
  fresh.innerHTML = html;
  for (const part of parts) {
    const now = document.querySelector(part);
    if (now) updateChildren(now, fresh.content.querySelector(part));
  }
  return fresh.content;
}
// What the content of a file shows about its type. Learned once, before a file is routed.
export const typesOf = file => sniffedExts.get(file) || [];
// What a file is, for places that go by its type. A text can have the type of a film: Chromium gives one to some .ts files.
export const shownType = file => typeOf(file, typesOf(file)) || (typesOf(file).includes('txt') ? 'text/plain' : '');
export async function learnTypes(file) { if (!sniffedExts.has(file)) sniffedExts.set(file, await typesInFile(file)); }
export const learnAll = files => Promise.all([...files].map(learnTypes));
// How well a field takes a file, 0 if it does not. place() uses the field that fits best.
export const fieldAccepts = (field, file) => fieldFit(field, file, typesOf(file));
// What the browser says about a number on the page of a tool, or ''.
export function numberProblem(field, value) {
  const box = document.createElement('div');
  box.innerHTML = `<input type="number" ${numberLimits(field)} value="${esc(field.value ?? '')}">`;
  const input = box.firstChild;
  input.value = value;
  return input.validationMessage;
}

// Results that hold a chosen file or a part of it, such as those of File Splitter, by their address. The browser reads them
// from disk when they are saved.
export const fromDisk = new Map();
export const CHANGED_SINCE = 'A chosen file was changed, moved or deleted after this result was made, so it cannot be saved. Choose the file and run the tool again.';
export function resultURL(blob, urls = resultURLs) {
  const url = URL.createObjectURL(blob);
  urls.add(url);
  if (isWatched(blob)) fromDisk.set(url, blob);
  return url;
}
// Browsers do not make all lengths in a drawing smaller when they show it smaller, so an <img> of the page gets a drawing in
// which these are shares of the picture. The file to save stays as it is. One after the other, because it takes a while.
let fitting = Promise.resolve();
export function fitDrawing(image, file, urls = resultURLs) {
  if (file.type !== 'image/svg+xml') return;
  const shown = image.src, isWaiting = () => image.isConnected && image.src === shown;
  fitting = fitting.then(async () => {
    if (!isWaiting()) return;
    const { steadyFile } = await import('./shared/svg-frame.js'), steady = await steadyFile(file);
    if (steady !== file && isWaiting()) image.src = resultURL(steady, urls);
  }).catch(() => {}); // Then it stays as the browser draws it.
}
export function revokeURLs(urls) {
  for (const url of urls) { URL.revokeObjectURL(url); fromDisk.delete(url); }
  urls.clear();
}
export const copyText = (value, message = 'Copied to clipboard.') => copyAndSay(value, toast, message);
// The text of an error. When a part of LocalKit could not be loaded, it names the part.
export function explainFailure(error, again) {
  const problem = loadProblem(error, pageBuild().leftOut, again);
  // A new release can remove the files that an open tab still needs.
  if (problem) void isReplaced().then(yes => { if (yes) offerReload(true); });
  return problem || oneStop(reasonOf(error));
}
export async function isReplaced() {
  const { version } = pageBuild();
  const offered = version && (await serverBuild())?.version;
  return Boolean(offered && offered !== version);
}
