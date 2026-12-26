// Behaviour that the Studios, the widgets and the app share: text for markup, keyboard shortcuts,
// dialogs and menus, file pickers, copying, file links and undo history.
// Nothing touches the page until a function is called, so Node can import and test this file.
import { goneNote, holdFiles, isGone } from './changed-files.js';

// ---- Text ----

// Text or a name, made safe for markup and for quoted attributes.
export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

// A message in which a name or value with a point at its end stands in front of a full stop: "the last name Smith Jr.." gets one
// point. Three points and the folder in "/data/.." stay. Every place that shows a note, an error or a status line uses this.
export const oneStop = text => typeof text === 'string' ? text.replace(/([^\s./])\.\.(?!\S)/g, '$1.') : text;

// What browsers say when a text or a list is too long for them, each in its own words.
const TOO_LONG = /\b(?:Maximum call stack size exceeded|too much recursion|too many function arguments|Invalid (?:string|array|array buffer|typed array) length(?:: \d+)?|Array buffer allocation failed|allocation size overflow|Cannot allocate a buffer of this size|repeat count must be less than infinity and not overflow maximum string size|Array length must be a positive integer of safe magnitude|(?:Failed to construct 'ImageData': )?Out of memory(?: at ImageData creation)?(?=\.?$))\.?/gi;
// The reason that an error gives, for a message.
// The Markdown reader asks everybody to report to its makers.
export const reasonOf = error => String(error?.message || error).replace(TOO_LONG, 'This is too much for the browser to work on at once. Try a smaller part of it.').replace(/(?<!\s)\s*Please report this to https:\S+$/, '');

export const NEEDS_SECURE = 'This needs localhost or HTTPS.';
export const COPY_FAILED = 'Could not copy. Select the text and copy it yourself.';

// The message for a browser feature that is missing or failed: over plain HTTP the address is the reason.
export const whyUnavailable = otherwise => globalThis.isSecureContext ? otherwise : NEEDS_SECURE;

// ---- Copying ----

// Copies text and returns whether that worked. Browsers offer the clipboard API only on localhost
// and HTTPS, so plain HTTP copies from a temporary text box.
export async function copyText(value) {
  const text = String(value ?? '');
  if (globalThis.isSecureContext && navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* Not allowed: try the text box. */ }
  }
  const before = document.activeElement;
  const box = document.createElement('textarea');
  box.className = 'clipboard-helper';
  box.readOnly = true;
  box.value = text;
  // Outside an open modal dialog nothing can be selected.
  ([...document.querySelectorAll('dialog[open]')].at(-1) || document.body).append(box);
  box.focus({ preventScroll: true });
  box.setSelectionRange(0, text.length);
  let copied = false;
  try { copied = document.execCommand('copy'); } catch { /* Reported by the result. */ }
  box.remove();
  if (before?.isConnected) before.focus({ preventScroll: true });
  return copied;
}

// Copies text and says how it went: `say` gets `done` or the failure message, or `nothing` when there is no text. Then the
// clipboard keeps what it has.
export async function copyAndSay(value, say, done = 'Copied.', nothing = 'There is nothing to copy yet.') {
  if (String(value ?? '') === '') { say(nothing); return false; }
  const copied = await copyText(value);
  say(copied ? done : COPY_FAILED);
  return copied;
}

// ---- Dialogs and menus ----

const layers = []; // open dialogs and menus, the top one last
let watching = false;

const visible = node => Boolean(node?.isConnected && node.getClientRects().length);
const canFocus = node => visible(node) && node.checkVisibility?.({ visibilityProperty: true }) !== false && !node.closest('[inert]');
const topLayer = () => {
  while (layers.length && !visible(layers.at(-1).element)) layers.pop().close();
  return layers.at(-1);
};
export const layerOpen = () => Boolean(topLayer() || document.querySelector('dialog[open]'));

// Controls that Tab reaches inside an element, in order.
export function focusableIn(element) {
  const nodes = [...element.querySelectorAll('a[href], button, input, select, textarea, summary, audio[controls], video[controls], [tabindex], [contenteditable]')];
  return nodes.filter(node => node.tabIndex >= 0 && node.type !== 'hidden' && !node.matches(':disabled') && canFocus(node)
    && !(node.type === 'radio' && !node.checked && nodes.some(other => other.type === 'radio' && other.name === node.name && other.form === node.form && other.checked)));
}
// On Apple systems, Safari and Firefox go with Tab only to text fields and lists, unless the user has changed that in the settings.
// From the last field of a dialog they would go on to a field behind it, or to the address bar. WebKit on Linux passes over colors.
const passesOver = () => (onMac() || navigator.vendor.startsWith('Apple')) && !/Chrome\//.test(navigator.userAgent);
const isField = node => node.matches('select, textarea, [contenteditable]') || node.matches('input') && TEXT_INPUTS.test(node.type);
// In these, Tab has steps of its own, such as the day, the month and the year.
const hasSteps = node => node.matches('audio, video, input:is([type=date], [type=month], [type=week], [type=time], [type=datetime-local])');
let leaving = null; // what Tab is leaving on the browser's own way, and where it has to lead

function onLayerKey(event) {
  leaving = null;
  if (event.isComposing || (event.key !== 'Escape' && event.key !== 'Tab')) return;
  if (!layers.length || document.querySelector('dialog[open]')) return;
  const layer = topLayer();
  if (!layer) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    layer.close();
    return;
  }
  const from = document.activeElement, { stop, around } = nextStop(layer, from, event.shiftKey);
  if (stop && !around && !layer.extra) {
    if (!passesOver()) return;
    if (isField(stop) || hasSteps(from)) { leaving = { from, stop, inside: layer.element }; return; }
  }
  event.preventDefault();
  stop?.focus();
}
// Where Tab leads from a control or from another place in the dialog. `around`: from the end to the start, or the other way.
function nextStop({ element, extra }, from, back) {
  const stops = [...(extra || []), ...focusableIn(element)], at = stops.indexOf(from), count = stops.length;
  if (!count) return {};
  if (at >= 0) return { stop: stops[(at + (back ? -1 : 1) + count) % count], around: at === (back ? 0 : count - 1) };
  const wanted = back ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  const near = element.contains(from) ? stops[back ? 'findLast' : 'find'](stop => from.compareDocumentPosition(stop) & wanted) : null;
  return { stop: near || stops.at(back ? -1 : 0), around: !near };
}
function onLayerFocus({ target }) {
  if (!leaving || target === leaving.from) return;
  const { stop, inside } = leaving;
  leaving = null;
  if (target !== stop && inside.contains(stop) && (topLayer()?.element || document.body) === inside) stop.focus();
}
let hearsLeaving = false;
function hearLeaving() {
  if (hearsLeaving) return;
  hearsLeaving = true;
  document.addEventListener('focusin', onLayerFocus, true);
  for (const type of ['keyup', 'pointerdown']) document.addEventListener(type, () => { leaving = null; }, true);
}
const skipsColors = 'GestureEvent' in globalThis; // Only WebKit knows it.
// Outside dialogs, Tab goes to the color fields too. On a Mac this is for Option+Tab, the keys for all controls. The window
// hears a key last, so an editor that has its own use for Tab keeps it.
export function followColorFields(page) {
  if (!skipsColors) return;
  hearLeaving();
  page.addEventListener('keydown', event => {
    if (event.key !== 'Tab' || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey !== onMac() || !document.querySelector('input[type=color]') || layerOpen()) return;
    const from = document.activeElement, inside = document.body, { stop, around } = nextStop({ element: inside }, from, event.shiftKey);
    if (around || stop?.type !== 'color') return;
    if (hasSteps(from)) { leaving = { from, stop, inside }; return; }
    event.preventDefault();
    stop.focus();
  });
}
// Shows all of a field that a key has reached in a box that scrolls sideways, such as a cell of a table. WebKit scrolls only
// until the text cursor can be seen, which leaves 4 of 118 pixels, and Firefox cuts off a part of every fourth field.
export function showFocused(page) {
  let byKey = false;
  page.addEventListener('pointerdown', () => { byKey = false; }, true);
  page.addEventListener('keydown', ({ key }) => { byKey = /^(?:Tab|Arrow|Home|End)/.test(key); }, true);
  page.addEventListener('focusin', ({ target }) => {
    if (!byKey) return;
    let box = target.parentElement;
    while (box && !(box.scrollWidth > box.clientWidth && /auto|scroll/.test(getComputedStyle(box).overflowX))) box = box.parentElement;
    if (!box) return;
    const own = target.getBoundingClientRect(), view = box.getBoundingClientRect(), scale = view.width / box.offsetWidth || 1;
    const left = view.left + box.clientLeft * scale, right = left + box.clientWidth * scale;
    const by = own.width > right - left ? 0 : own.right > right ? own.right - right : Math.min(0, own.left - left);
    if (Math.abs(by) > 0.5) box.scrollBy({ left: by / scale, behavior: 'instant' });
  });
}

// The Back button of Android closes what lies on top of the page, as Escape does on a keyboard, and goes to the page before only
// when nothing is open. Returns a function that gives the button back. Browsers without CloseWatcher have no such button.
export function onBackButton(close) {
  if (!('CloseWatcher' in window)) return () => {};
  const watcher = new CloseWatcher();
  watcher.addEventListener('close', close);
  return () => watcher.destroy();
}

// Puts an element that has just been shown on top: Escape and the Back button of Android call `close`, Tab stays inside. Returns
// a function that hides it again and gives the focus back to the control that had it.
function addLayer({ element, close, opener = document.activeElement, extra }) {
  if (!watching) {
    watching = true;
    document.addEventListener('keydown', onLayerKey, true);
    hearLeaving();
  }
  const layer = { element, close, extra }, noBack = onBackButton(close);
  layers.push(layer);
  return () => {
    noBack();
    const at = layers.indexOf(layer);
    if (at >= 0) layers.splice(at, 1);
    const active = document.activeElement;
    const free = !active || active === document.body || element.contains(active);
    element.hidden = true;
    if (free && opener && opener !== document.body) (visible(opener) ? opener : document.getElementById('main'))?.focus({ preventScroll: true });
  };
}

// Shows what the status line of a Studio says at the bottom of a dialog that covers it. A dialog that has a line of its own
// for that keeps it. Meanwhile the lines behind it are silent, because some screen readers would read both. Returns a function that ends this.
function repeatStatus(element, panel) {
  const lines = [...element.parentElement?.closest('.widget-panel')?.querySelectorAll('[role=status]') || []].filter(line => !panel.contains(line));
  const status = lines.find(line => !line.closest('[role=dialog]')), loud = lines.filter(line => !line.hasAttribute('aria-live'));
  if (!status) return () => {};
  for (const line of loud) line.setAttribute('aria-live', 'off');
  const end = () => { for (const line of loud) line.removeAttribute('aria-live'); };
  if (panel.querySelector('[role=status]:not(.dialog-status), [role=alert], [data-dialog-note]')) return end;
  let line = panel.querySelector('.dialog-status');
  if (!line) {
    line = document.createElement('p');
    line.className = 'dialog-status';
    line.setAttribute('role', 'status');
    panel.append(line);
  }
  const watcher = new MutationObserver(() => { line.textContent = status.textContent; });
  watcher.observe(status, { childList: true, characterData: true, subtree: true });
  return () => { watcher.disconnect(); line.textContent = ''; end(); };
}

// Makes a dialog out of a hidden backdrop element with a [role=dialog] panel in it. It closes with
// Escape, with a press on the backdrop and with any control that matches `closer`. `first` is the field
// that gets the focus; without it the panel does, so that a phone does not open its keyboard. On a touch screen only a password
// gets it, because the keyboard would cover the rest of the dialog. `submit` is the button that
// Enter presses in the text and number fields of the dialog. A dialog that is opened from another one lies above it.
export function makeDialog(element, { closer, first, submit, onClose } = {}) {
  const panel = element.matches('[role=dialog]') ? element : element.querySelector('[role=dialog]') || element;
  panel.setAttribute('aria-modal', 'true');
  panel.tabIndex = -1;
  let leave = null;
  let pressed = false;
  let quiet = null;
  const close = () => {
    if (!leave) return;
    const done = leave;
    leave = null;
    quiet();
    done();
    element.style.zIndex = '';
    onClose?.();
  };
  const open = () => {
    element.hidden = false;
    if (leave) return;
    const below = topLayer()?.element;
    if (below) element.style.zIndex = (Number(getComputedStyle(below).zIndex) || 0) + 1;
    leave = addLayer({ element, close });
    quiet = repeatStatus(element, panel);
    const field = first && panel.querySelector(first);
    (field && !(isField(field) && field.type !== 'password' && matchMedia('(pointer: coarse)').matches) ? field : panel).focus({ preventScroll: true });
  };
  element.addEventListener('pointerdown', event => { pressed = event.target === element; });
  element.addEventListener('click', event => {
    if ((pressed && event.target === element) || (closer && event.target.closest(closer))) close();
  });
  if (submit) onEnter(panel, () => panel.querySelector(submit).click());
  return { open, close, get isOpen() { return Boolean(leave); } };
}

// Enter in a text or number field does what the button beside it does, as in every form. `where` is the field, a list of
// them or a part of the page. A key that is held down does it once.
export function onEnter(where, run) {
  for (const part of [where].flat()) part.addEventListener('keydown', event => {
    if (!event.target.matches('input:not([type=checkbox], [type=radio], [type=file], [type=color], [type=range], [type=button])')) return;
    if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing || event.repeat || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    run(event);
  });
}

// The menu button that has the focus again after a choice with the mouse. Nobody has gone there with the keyboard, so the
// shortcuts of the Studio go first there.
let rested = null;

// Runs a menu bar made of `.menu` parts, each a [data-menu] button followed by a hidden `.menu-list`.
// A menu closes with Escape, a press anywhere else or a choice, which calls `choose` with the
// button's data-menu-action. Arrow keys move through the bar and the menus.
export function bindMenus(bar, choose) {
  const heads = [...bar.querySelectorAll('[data-menu]')], menus = document.createElement('div');
  // The menus get a part of their own, because the bar has other buttons too. VoiceOver with Chrome says nothing about a
  // button that has a menu when an arrow key or Escape goes there, unless it is in a menu bar.
  menus.className = 'menus';
  menus.setAttribute('role', 'menubar');
  menus.append(...heads.map(head => head.parentElement));
  bar.prepend(menus);
  const listOf = head => head.parentElement.querySelector('.menu-list');
  let current = null;
  let leave = null;
  // VoiceOver says at once that the button which had the focus has changed, and breaks off the entry which has it now. A moment
  // later it has left the button and says nothing about it.
  const later = new Map();
  const tell = (head, isOpen, wait) => {
    const write = () => head.setAttribute('aria-expanded', String(isOpen));
    clearTimeout(later.get(head));
    if (wait) later.set(head, setTimeout(write, 300)); else write();
  };
  const outside = event => { if (!listOf(current).contains(event.target) && !current.contains(event.target)) close(); };
  function close(isOnNext) {
    if (!current) return;
    document.removeEventListener('pointerdown', outside, true);
    const head = current, done = leave;
    current = leave = null;
    tell(head, false, isOnNext === true);
    done();
  }
  // `at` is the place of the entry that gets the focus. It has it before another menu closes. The button of that one would
  // have it for a moment otherwise, and VoiceOver would read out the button and not the entry.
  function open(head, at) {
    const list = listOf(head);
    list.hidden = false;
    if (at !== undefined) focusableIn(list).at(at)?.focus();
    const isInside = list.contains(document.activeElement);
    close(isInside);
    rested = null;
    current = head;
    tell(head, true, isInside);
    leave = addLayer({ element: list, close, opener: head, extra: [head] });
    document.addEventListener('pointerdown', outside, true);
  }
  for (const head of heads) {
    const list = listOf(head);
    head.setAttribute('role', 'menuitem');
    head.setAttribute('aria-haspopup', 'menu');
    head.setAttribute('aria-expanded', 'false');
    list.setAttribute('role', 'menu');
    list.setAttribute('aria-label', head.textContent.trim());
    for (const item of list.querySelectorAll('[data-menu-action]')) item.setAttribute('role', 'menuitem');
  }
  bar.addEventListener('click', event => {
    const head = event.target.closest('[data-menu]');
    // Enter and Space go on to the first entry. VoiceOver says nothing about a menu that opens while the focus stays where it is.
    if (head) { if (current === head) close(); else open(head, event.detail ? undefined : 0); return; }
    const item = event.target.closest('[data-menu-action]');
    if (item) { const opened = current; close(); rested = event.detail && document.activeElement === opened ? opened : null; choose(item.dataset.menuAction, item); }
  });
  bar.addEventListener('focusout', () => { rested = null; });
  bar.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    const head = event.target.closest('[data-menu]') || (current && listOf(current).contains(event.target) ? current : null);
    if (!head) return;
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (step) {
      event.preventDefault();
      const next = heads[(heads.indexOf(head) + step + heads.length) % heads.length];
      if (current) open(next, 0); else next.focus();
      return;
    }
    if (current !== head) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); open(head, event.key === 'ArrowDown' ? 0 : -1); }
      if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); heads.at(event.key === 'Home' ? 0 : -1).focus(); }
      return;
    }
    const items = focusableIn(listOf(head));
    const at = items.indexOf(document.activeElement);
    const target = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[event.key];
    if (target === undefined || !items.length) return;
    event.preventDefault();
    items[(target + items.length) % items.length].focus();
  });
  return { close };
}

// ---- Keyboard shortcuts ----

const KEY_NAMES = { space: ' ', left: 'arrowleft', right: 'arrowright', up: 'arrowup', down: 'arrowdown', del: 'delete' };
const parseKeys = text => {
  const parts = text.split('+');
  const key = parts.pop().toLowerCase();
  return { mod: parts.includes('Ctrl'), shift: parts.includes('Shift'), alt: parts.includes('Alt'), key: KEY_NAMES[key] || key };
};

// Whether a key press is the one described, such as 'V', 'Space', 'Delete' or 'Ctrl+Shift+Z'. Ctrl also
// stands for Cmd. Single keys count with or without Shift. Letters also work on layouts without them.
export function matchesKeys(event, keys) {
  const want = parseKeys(keys);
  const typed = event.getModifierState?.('AltGraph'); // AltGr reports itself as Ctrl+Alt on Windows
  const mod = !typed && Boolean(event.ctrlKey || event.metaKey);
  if (mod !== want.mod || (!typed && Boolean(event.altKey) !== want.alt)) return false;
  if ((mod || want.shift) && Boolean(event.shiftKey) !== want.shift) return false;
  const key = String(event.key || '').toLowerCase();
  if (key === want.key) return true;
  return /^[a-z]$/.test(want.key) && !/^[a-z]$/.test(key) && key.length === 1 && key.charCodeAt(0) > 127 && event.code === 'Key' + want.key.toUpperCase();
}

const TEXT_INPUTS = /^(?:text|search|url|tel|email|password|number|date|month|week|time|datetime-local)$/;

// Whether the control needs this key itself: typing, choosing from a list, moving a slider, pressing a button.
export function controlUsesKey(control, event) {
  const node = control?.closest?.('input, textarea, select, button, a[href], summary, audio, video, [contenteditable], [role=button], [role=tab], [role=option], [role=menuitem], [role=slider]');
  if (!node || node === rested) return false;
  if (node.isContentEditable || node.matches('textarea') || (node.matches('input') && TEXT_INPUTS.test(node.type))) return true;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  const arrows = /^(?:Arrow|Home|End|Page)/.test(event.key);
  const press = event.key === ' ' || event.key === 'Enter';
  if (node.matches('select')) return arrows || press || event.key.length === 1;
  if (node.matches('input[type=range], [role=slider]')) return arrows;
  if (node.matches('audio, video')) return node.controls && (arrows || press);
  if (node.matches('input[type=radio], [role=tab], [role=option], [role=menuitem]')) return arrows || press;
  return press;
}

// ---- Undo in number, date and time fields ----

// Chromium and WebKit cannot take back what the arrow keys, the mouse wheel or the small buttons of such a field have
// changed, and no browser can undo a date or a time. followFieldSteps() does that: Ctrl+Z and Ctrl+Shift+Z or Ctrl+Y go
// through the values of a field one step after the other. A run of typing is one step.
const STEPPED_INPUTS = /^(?:number|date|time|datetime-local|month|week)$/;
const fieldSteps = new WeakMap(); // field -> { value, told, undo, redo, typing }
let place = null; // the step at which the history of createHistory() stands

const isStepped = node => Boolean(node?.matches?.('input') && STEPPED_INPUTS.test(node.type) && !node.disabled && !node.readOnly);
// What is known about a field. Another value than the one seen last was written by the page, such as by the Undo of a
// Studio or by a preset, so the steps before it lead nowhere. `told` is the value of the last `change` event.
function stepsOf(field) {
  let steps = fieldSteps.get(field);
  if (steps?.value !== field.value) fieldSteps.set(field, steps = { value: field.value, told: field.value, undo: [], redo: [], typing: false });
  return steps;
}
// Whether Ctrl+Z or Ctrl+Y belongs to the field, although a Studio has a history: the field has a step that was made where
// that history stands now, as in a setting for what is done next. So the field and the history are taken back, and done
// again, in the order in which the user did things.
function holdsStep(node, redo) {
  const steps = fieldSteps.get(node);
  return steps !== undefined && steps.value === node.value && (redo ? steps.redo : steps.undo).at(-1)?.place === place;
}

// Called once for the whole app. `page` is the window, which hears a key after every Studio had it.
export function followFieldSteps(page) {
  let typing = false; // whether the last key in a field was one of typing
  const on = (name, listener, capture = true) => page.addEventListener(name, listener, capture);
  const look = node => isStepped(node) ? stepsOf(node) : null;
  const endRun = node => { const steps = look(node); if (steps) steps.typing = false; };
  on('focusin', ({ target }) => look(target));
  on('focusout', ({ target }) => endRun(target));
  for (const name of ['pointerdown', 'wheel']) on(name, ({ target }) => { typing = false; endRun(target); }, { capture: true, passive: true });
  on('keydown', ({ target, key, ctrlKey, metaKey }) => {
    if (['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock'].includes(key)) return;
    typing = !ctrlKey && !metaKey && (key.length === 1 || ['Backspace', 'Delete', 'Unidentified'].includes(key));
    if (!typing) endRun(target); else look(target);
  });
  on('input', event => {
    const field = event.target, steps = fieldSteps.get(field);
    if (!event.isTrusted || !isStepped(field)) return;
    if (!steps) { stepsOf(field); return; }
    if (steps.value === field.value) return;
    // Arrow keys send no kind of input, or in Firefox "insertReplacementText". Dates send none while they are typed.
    const typed = event.inputType ? /^(?:insertText|delete)/.test(event.inputType) : typing;
    if (!(typed && steps.typing)) steps.undo.push({ value: steps.value, place });
    if (steps.undo.length > 200) steps.undo.shift();
    Object.assign(steps, { value: field.value, redo: [], typing: typed });
  });
  on('change', ({ target }) => { const steps = fieldSteps.get(target); if (steps) steps.told = target.value; });
  // After the page has had the event, which may have written the value in its own form or moved it into its limits.
  for (const name of ['input', 'change']) on(name, ({ target }) => {
    const steps = fieldSteps.get(target);
    if (!steps) return;
    steps.value = target.value;
    if (name === 'change') steps.told = target.value;
  }, false);
  on('keydown', event => {
    const field = event.target, redo = matchesKeys(event, 'Ctrl+Shift+Z') || matchesKeys(event, 'Ctrl+Y');
    if (event.defaultPrevented || event.isComposing || !isStepped(field) || !(redo || matchesKeys(event, 'Ctrl+Z'))) return;
    const steps = stepsOf(field), from = redo ? steps.redo : steps.undo;
    if (!from.length) return; // the browser's own, as before
    event.preventDefault();
    const { value } = from.pop();
    (redo ? steps.undo : steps.redo).push({ value: steps.value, place });
    // Noted before the field is written: WebKit then reports the focus of a date anew, which must not find another value.
    Object.assign(steps, { value, typing: false });
    field.value = value;
    steps.value = field.value;
    field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: redo ? 'historyRedo' : 'historyUndo' }));
    // As the browser would: a change only where the page was told another value.
    if (field.value !== steps.told) field.dispatchEvent(new Event('change', { bubbles: true }));
  }, false);
}

// Follows the text field that has the focus. What was typed there and not confirmed yet (no `change` event)
// can be undone by the browser itself; numbers and dates changed with the arrow keys cannot.
function watchTyping(host) {
  let field = null, start = '', undo = false, redo = false;
  const valueOf = node => node?.value ?? node?.textContent;
  const begin = node => { field = node; start = valueOf(node); undo = redo = false; };
  const onFocus = ({ target }) => { if (target !== field) begin(target); };
  const onChange = ({ target }) => { if (target === field) begin(target); };
  const onInput = ({ target, inputType }) => {
    if (target !== field) return;
    if (!inputType) begin(target);
    else if (inputType === 'historyUndo') { undo = valueOf(target) !== start; redo = true; }
    else { undo = true; redo = inputType === 'historyRedo'; }
  };
  const events = [['focusin', onFocus], ['input', onInput], ['change', onChange]];
  events.forEach(([name, listener]) => host.addEventListener(name, listener));
  return {
    canUndo: node => node === field && undo || holdsStep(node),
    canRedo: node => node === field && (undo || redo) || holdsStep(node, true),
    restart: () => begin(field),
    dispose: () => events.forEach(([name, listener]) => host.removeEventListener(name, listener)),
  };
}

const bound = new Set();
const onMac = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || '');
const keyLabel = keys => [keys].flat().map(name => onMac() ? name.replace('Ctrl', '⌘') : name).join(' or ');

// Runs a Studio's shortcuts from a table and lists them from the same table:
//   { keys: 'V', label: 'Move', run }            keys may be a list of alternatives
//   when: () => Boolean                          only then; the key is left alone otherwise
//   typing: true or control => Boolean           also while that control has the focus and uses the key
//   typing: 'undo' or 'redo'                     also in a text field where neither the browser nor followFieldSteps()
//                                                has anything to undo or redo
//   fields: control => Boolean                   with that, only in these text fields
//   over: true                                   also while a dialog or menu of the Studio is open
//   no run                                       only listed; something else handles the key
//   hold: false                                  once per press, however long the key is held
// A shortcut runs while the focus is in the Studio, or where a click on a canvas leaves it, or on the title of the page, which has it
// when the Studio opens.
export function bindShortcuts(host, table) {
  const typed = table.some(row => row.typing === 'undo' || row.typing === 'redo') ? watchTyping(host) : null;
  const allowed = ({ typing, fields }, control) => fields && !fields(control) ? false : typeof typing === 'function' ? typing(control)
    : typing === 'undo' ? !typed.canUndo(control) : typing === 'redo' ? !typed.canRedo(control) : typing;
  const covered = entry => {
    if (document.querySelector('dialog[open]')) return true;
    const layer = topLayer();
    return Boolean(layer && !(entry.over && host.contains(layer.element)));
  };
  const onKey = event => {
    if (event.defaultPrevented || event.isComposing || !host.isConnected) return;
    const target = event.target;
    if (!host.contains(target) && !target?.contains?.(host) && !target?.matches?.('#main h1')) return;
    const entry = table.find(row => row.run && [row.keys].flat().some(keys => matchesKeys(event, keys)) && (!row.when || row.when()));
    if (!entry || covered(entry)) return;
    if (controlUsesKey(target, event) && !allowed(entry, target)) return;
    event.preventDefault();
    if (entry.hold === false && event.repeat) return;
    entry.run(event);
    typed?.restart();
  };
  document.addEventListener('keydown', onKey);
  const binding = {
    host,
    list: () => table.filter(row => row.label).map(row => ({ keys: keyLabel(row.keys), label: row.label })),
    text: () => 'Shortcuts: ' + binding.list().map(row => `${row.keys} ${row.label}`).join(' · ') + '.',
    dispose() { document.removeEventListener('keydown', onKey); typed?.dispose(); bound.delete(binding); },
  };
  bound.add(binding);
  return binding;
}

// The rows for undo and redo. A change made in a dialog can be undone while that dialog is open.
//   inFields: true   also in text fields, or a function that says in which. What was typed there last is left to the
//                    browser's own undo, and a number that the history does not hold to followFieldSteps().
export const undoKeys = (undo, redo, { inFields = false } = {}) => [
  { keys: 'Ctrl+Z', label: 'Undo', run: undo, over: true, typing: inFields && 'undo', ...(typeof inFields === 'function' && { fields: inFields }) },
  { keys: ['Ctrl+Shift+Z', 'Ctrl+Y'], label: 'Redo', run: redo, over: true, typing: inFields && 'redo', ...(typeof inFields === 'function' && { fields: inFields }) },
];

// Shortcuts of the Studio that is on the page now, for the app's own list of shortcuts.
export const activeShortcuts = () => [...bound].filter(binding => binding.host.isConnected).flatMap(binding => binding.list());

// ---- Work that a button starts ----

// Calls `work` when a button is pressed, but not again while it runs, and not for the second click of a double click.
// `stateOf` returns what the work depends on: when that has changed, it does start again.
export function onePress(work, stateOf = () => null) {
  let running = null;
  return event => {
    if (event?.detail > 1) return running?.done;
    const state = stateOf();
    if (running && sameState(running.state, state)) return running.done;
    const own = running = { state };
    own.done = Promise.resolve(work(event)).finally(() => { if (running === own) running = null; });
    return own.done;
  };
}

// ---- Files ----

// For file inputs: sound and video that browsers play. (`audio/*` and `video/*` would also offer WMA, AVI and others.)
export const SOUNDS = 'audio/mpeg,audio/wav,audio/x-wav,audio/ogg,audio/opus,audio/flac,audio/x-flac,audio/mp4,audio/x-m4a,audio/x-m4b,audio/x-m4r,audio/aac,audio/webm,audio/matroska,audio/x-matroska,audio/3gpp,audio/3gpp2,.mp3,.mpga,.mpa,.wav,.wave,.ogg,.oga,.opus,.flac,.m4a,.m4b,.m4r,.aac,.adts,.weba,.mka,.3gp,.3ga,.3g2';
export const VIDEOS = 'video/mp4,video/x-m4v,video/webm,video/ogg,video/quicktime,video/matroska,video/x-matroska,video/matroska-3d,video/3gpp,video/3gpp2,.mp4,.mp4v,.mpg4,.m4v,.f4v,.webm,.ogv,.mov,.qt,.mkv,.mk3d,.3gp,.3g2';

// The files just chosen in a file input. The browser reports nothing when the same file is chosen again,
// so the input is emptied. With `keep` it holds copies instead, for inputs that show the chosen name or
// are read later.
export function takeFiles(input, { keep = false } = {}) {
  const files = [...input.files];
  if (!files.length) return files;
  if (keep) showFiles(input, files); else { input.value = ''; holdFiles(input); }
  return files;
}
// Shows files in a file input, or that it holds none. This does not count as a choice, so no event follows.
export function showFiles(input, files) {
  input.value = '';
  try {
    const copies = new DataTransfer();
    for (const file of files) copies.items.add(new File([file], file.name, { type: file.type, lastModified: file.lastModified }));
    input.files = copies.files;
    holdFiles(input);
  } catch { /* Only the shown name is missing. */ }
}

export { goneNote, isGone };

// Lets a finger scroll the page on a `surface` that takes up most of a phone, except where a drag begins there: takes(touch).
export function scrollsExcept(surface, takes) {
  surface.style.touchAction = 'manipulation';
  surface.addEventListener('touchstart', event => { if (event.touches.length === 1 && takes(event.touches[0])) event.preventDefault(); }, { passive: false });
}

// Calls `use(files)` for every choice in a file input, also when the same file is chosen again.
export function onFiles(input, use, options) {
  input.addEventListener('change', () => {
    const files = takeFiles(input, options);
    if (files.length) use(files);
  });
}

// Opens files for one place in the page. `read(file)` can take seconds, for a large photo for example, so
// `say` tells at once what happens. Only the file chosen last counts: for the others, after an error (which
// `say` shows) and after `close`, for when the page is left, the result is null.
export function fileOpener(read, say) {
  let last = 0;
  let closed = false;
  const open = async file => {
    if (closed) return null;
    const own = ++last;
    const counts = () => own === last && !closed;
    say(`Opening ${file.name}…`);
    try {
      const result = await read(file);
      if (counts()) return result;
      result?.close?.();
    } catch (error) {
      const gone = await isGone(file);
      if (counts()) say(gone ? goneNote(file.name) : reasonOf(error));
    }
    return null;
  };
  return Object.assign(open, { close() { closed = true; } });
}

// Links to files made in the page. Each slot holds one file; `clear` frees them all when the page is left.
// Work that ends after that still gets a link, for a minute.
export function fileLinks() {
  const held = new Map();
  let left = false;
  const release = slot => {
    if (held.has(slot)) URL.revokeObjectURL(held.get(slot));
    held.delete(slot);
  };
  const url = (blob, slot = 'file') => {
    release(slot);
    const made = URL.createObjectURL(blob);
    if (left) setTimeout(() => URL.revokeObjectURL(made), 60000); else held.set(slot, made);
    return made;
  };
  const link = (blob, name, slot) => {
    const anchor = document.createElement('a');
    anchor.href = url(blob, slot);
    anchor.download = name;
    return anchor;
  };
  return { url, link, release, clear() { left = true; [...held.keys()].forEach(release); } };
}

// The link to the file that a Studio made last, in one or more `places` of the page:
//   const offer = fileOffer(links, $('[data-export-link]'));   with `links` from fileLinks()
//   offer.show(blob, name)   With `save` the download starts as well.
//   offer.clear()            Call it at every change of the work, because the file does not have that change.
// `changes` counts the changes. Making a file takes a moment, so note the number before that and give it as `since`:
// a file that is outdated already is only saved, not shown. What is saved is also kept in Your Files.
export function fileOffer(links, ...places) {
  const offer = {
    changes: 0,
    clear() {
      offer.changes++;
      links.release('file');
      for (const place of places) place.replaceChildren();
    },
    show(blob, name, { save = false, since = offer.changes } = {}) {
      const isCurrent = since === offer.changes, link = links.link(blob, name, isCurrent ? 'file' : 'outdated file');
      link.className = 'button primary-button download-link';
      link.textContent = 'Download ' + name;
      if (isCurrent) for (const place of places) place.replaceChildren(link.cloneNode(true));
      if (save) startDownload(link, places[0]);
    },
  };
  return offer;
}
// Starts the download of a link. The app keeps the file in Your Files when a link inside of a tool is pressed, and `place`
// tells it which tool that is. Once the user has left the tool, the file is only downloaded.
function startDownload(link, place) {
  const pressed = link.cloneNode();
  pressed.hidden = true;
  if (!place.isConnected) pressed.setAttribute('data-no-library', '');
  (place.isConnected ? place : document.body).append(pressed);
  pressed.click();
  pressed.remove();
}

// ---- Lists ----

// Shows a list with one element per item and keeps the elements when it is shown again. So the focus stays, and a press
// that has just begun still becomes a click or a drag: when the user types in a field and then presses a row, the field
// first reports its new value, which mostly shows the list again.
//   const show = keptRows(box, { make: item => element, update: (element, item, index) => { … }, empty: '<p>…</p>' });
//   show(items)   Every item has a `key` that no other one has.
// What `update` makes again inside of a row should not take presses itself (pointer-events: none), and listeners belong to
// `box` or to the row, not to what is made again.
export function keptRows(box, { make, update, empty = '' }) {
  const rows = new Map();
  return items => {
    const keys = new Set(items.map(item => item.key));
    for (const key of [...rows.keys()]) if (!keys.has(key)) rows.delete(key);
    const list = items.map((item, i) => {
      if (!rows.has(item.key)) rows.set(item.key, make(item));
      update(rows.get(item.key), item, i);
      return rows.get(item.key);
    });
    for (const child of [...box.childNodes]) if (!list.includes(child)) child.remove();
    // Only rows that are new or have moved are put into the page, because the others would lose the press.
    list.forEach((row, i) => { if (box.childNodes[i] !== row) box.insertBefore(row, box.childNodes[i] || null); });
    if (!list.length) box.innerHTML = empty;
  };
}

// ---- Undo history ----

function binarySize(value) {
  if (typeof value.historyBytes === 'number') return value.historyBytes;
  if (typeof File !== 'undefined' && value instanceof File) return 0; // stays on disk
  if (typeof Blob !== 'undefined' && value instanceof Blob) return value.size;
  if (ArrayBuffer.isView(value)) return value.buffer.byteLength;
  if (value instanceof ArrayBuffer) return value.byteLength;
  if (ArrayBuffer.isView(value.data) && value.width >= 0) return value.data.byteLength;
  if (typeof value.getChannelData === 'function') return value.length * value.numberOfChannels * 4; // AudioBuffer
  if ((typeof value.getContext === 'function' || typeof value.close === 'function') && value.width >= 0) return value.width * value.height * 4;
  return undefined;
}

// Bytes of the plain part of a state. Binary parts and long texts go into `parts`, because several
// steps can hold the same one.
function weigh(value, parts) {
  if (typeof value === 'string') {
    if (value.length <= 512) return 8 + value.length * 2;
    parts.set(value, value.length * 2);
    return 8;
  }
  if (value === null || typeof value !== 'object') return 8;
  const bytes = binarySize(value);
  if (bytes !== undefined) { parts.set(ArrayBuffer.isView(value) ? value.buffer : value, bytes); return 8; }
  let sum = 16;
  if (value instanceof Map) for (const [key, item] of value) sum += weigh(key, parts) + weigh(item, parts);
  else if (Array.isArray(value) || value instanceof Set) for (const item of value) sum += weigh(item, parts);
  else for (const key of Object.keys(value)) sum += 8 + key.length * 2 + weigh(value[key], parts);
  return sum;
}

// Whether two states are equal. Canvases, bitmaps, blobs and decoded sound are compared by identity, not by content.
export function sameState(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || a.constructor !== b.constructor) return false;
  if (ArrayBuffer.isView(a) && !(a instanceof DataView)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
    return true;
  }
  if (a instanceof ArrayBuffer) return sameState(new Uint8Array(a), new Uint8Array(b));
  if (ArrayBuffer.isView(a.data) && a.width >= 0) return a.width === b.width && a.height === b.height && sameState(a.data, b.data);
  if (a instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof Map) return a.size === b.size && [...a].every(([key, value]) => b.has(key) && sameState(value, b.get(key)));
  if (a instanceof Set) return a.size === b.size && [...a].every(value => b.has(value));
  if (Array.isArray(a)) return a.length === b.length && a.every((value, i) => sameState(value, b[i]));
  if (binarySize(a) !== undefined) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameState(a[key], b[key]));
}

// Does what a tap on the drawing area leads to. When the options of a tool go away above the drawing, the page moves along, so
// that the drawing stays where it is under the finger.
export function inPlace(stage, work) {
  const topOf = () => stage.getBoundingClientRect().top, before = topOf();
  work();
  const by = topOf() - before;
  if (Math.abs(by) >= 1) window.scrollBy({ top: by, behavior: 'instant' });
}
// For a button that has got the focus from one that Enter has pressed. Enter held down on that one does not press this one, too.
export const ignoreHeld = event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); };
// Shows new rows and leaves the keyboard focus at the same place: on the nearest button of the same kind, such as Delete, or
// on another one that can be pressed.
// Firefox tells the screen reader NVDA about new rows 0.1 seconds later. With the focus on one of them before that, NVDA reads
// pieces of other words, for example "elete, button" or a part of the menu. So there the focus comes a moment later, unless it
// is elsewhere by then. `awaited` holds the place for a list that is shown once more meanwhile.
const IS_FIREFOX = 'mozInnerScreenX' in globalThis, awaited = new WeakMap();
export function showRows(list, rows) {
  const kindOf = button => Object.keys(button.dataset)[0], at = [...list.querySelectorAll('button')].indexOf(document.activeElement), before = list.textContent;
  const wanted = at < 0 ? awaited.has(list) && { ...awaited.get(list) } : { place: at, kind: kindOf(document.activeElement) }, { place, kind } = wanted;
  if (typeof rows === 'string') list.innerHTML = rows; else list.replaceChildren(...rows);
  if (!wanted) return;
  const [next] = [...list.querySelectorAll('button')].map((button, i) => ({ button, isOther: kindOf(button) !== kind, away: Math.abs(i - place) })).filter(({ button }) => !button.disabled)
    .sort((a, b) => a.isOther - b.isOther || a.away - b.away);
  if (!next) list.tabIndex = -1; // It says that nothing is left.
  next?.button.addEventListener('keydown', ignoreHeld);
  const focus = () => (next?.button || list).focus({ preventScroll: true });
  if (!IS_FIREFOX || (list.textContent === before && !awaited.has(list))) { focus(); return; }
  awaited.set(list, wanted);
  setTimeout(() => {
    if (awaited.get(list) !== wanted) return;
    awaited.delete(list);
    if (document.activeElement === document.body) focus();
  }, 200);
}
// Shows the presets in the dialog for a new project. The one that is pressed keeps the focus, and screen readers hear which one
// is chosen.
export function showPresets(grid, html) {
  showRows(grid, html);
  for (const button of grid.children) button.setAttribute('aria-pressed', String(button.classList.contains('is-active')));
}
// While its work goes on, a button takes no clicks. It is not disabled, because the page would get the focus then, and a
// keyboard or screen reader would begin at the top again. Returns what ends that.
export function holdButton(button, answers = false) {
  const ignore = event => { if (!answers) event.stopImmediatePropagation(); };
  button.setAttribute('aria-disabled', 'true');
  button.addEventListener('click', ignore, true);
  return () => { button.removeAttribute('aria-disabled'); button.removeEventListener('click', ignore, true); };
}

// Switches a button off or on. A disabled button would lose the focus to the page, and a screen reader would begin at the top
// again. So one that has the focus is only marked as unavailable, and leaving it disables it. Until then it takes no clicks,
// unless it `answers` them by saying that nothing is left to do.
const marked = new WeakMap();
export function setDisabled(button, isDisabled, { answers = false } = {}) {
  const end = marked.get(button);
  if (!isDisabled || button !== document.activeElement) { end?.(); button.disabled = isDisabled; return; }
  if (end) return;
  const release = holdButton(button, answers);
  const leave = () => {
    // Changing to another window leaves the focus where it is.
    if (button !== document.activeElement) setDisabled(button, true);
  };
  button.addEventListener('blur', leave);
  marked.set(button, () => { release(); button.removeEventListener('blur', leave); marked.delete(button); });
}
// Shows on the Undo and Redo buttons whether there is something to undo or redo.
export function showUndoButtons(undo, redo, { canUndo, canRedo }) {
  setDisabled(undo, !canUndo, { answers: true });
  setDisabled(redo, !canRedo, { answers: true });
}

// Undo and redo for one document. It stores the state after each finished action:
//   const history = createHistory({ capture: () => structuredClone(doc), restore: state => show(state), onChange: syncButtons });
//   doc.title = 'New'; history.commit('Rename');
//   history.commit('Opacity', { merge: 'opacity:3' });   while a slider moves; history.seal() when it is let go
//
// capture()   returns a copy of the state: plain data, which may hold canvases, blobs or typed arrays.
//             Parts that did not change may be the same objects as in the step before. A part that is too large to be
//             walked through at every step, such as a table, can say its own size in `historyBytes`. It is then compared
//             by identity.
// restore(state, step)   shows a stored state without changing it. It may be async.
// limit       number of undo steps kept
// maxBytes    memory that all steps may hold besides the current one. One undo step always stays.
// commit      returns false when nothing changed. Changes with the same `merge` key in a row become one
//             step, and that step goes away when the value ends where it began. With `amend: true` the change becomes
//             part of the current step, for work that the user does not see as a step of its own.
// revise      puts change(state) in the place of every stored state, for what no step may keep. Steps that then change
//             nothing go away. It does not show the present state again.
// state       the stored state of the current step
// states      those of all steps, for example to find the files that Undo and Redo need
export function createHistory({ capture, restore, limit = 100, maxBytes = 256 * 1024 * 1024, same = sameState, onChange = () => {} }) {
  let steps = [];
  let index = -1;
  let sealed = true;
  let restoring = null;
  let inRestore = false;

  const makeStep = (label, state, merge) => {
    const parts = new Map();
    return { label, state, merge, own: weigh(state, parts), parts };
  };
  const bytes = () => {
    const seen = new Set(steps[index]?.parts.keys());
    let sum = 0;
    steps.forEach((step, i) => {
      if (i === index) return;
      sum += step.own;
      for (const [part, size] of step.parts) if (!seen.has(part)) { seen.add(part); sum += size; }
    });
    return sum;
  };
  const trim = () => {
    while (steps.length > limit + 1 || (steps.length > 2 && bytes() > maxBytes)) { steps.shift(); index--; }
  };
  function reset(label = 'Open') {
    steps = [makeStep(label, capture())];
    index = 0;
    sealed = true;
    place = steps[index];
    onChange(history);
  }
  function commit(label, { merge, amend = false } = {}) {
    if (inRestore || restoring) return false;
    if (index < 0) { reset(label); return true; }
    const state = capture();
    if (same(state, steps[index].state)) return false;
    if (index > 0 && (amend || (merge !== undefined && !sealed && steps[index].merge === merge))) {
      steps.length = index + 1;
      if (same(state, steps[index - 1].state)) { steps.length = index; index--; sealed = true; }
      else { steps[index] = makeStep(label, state, merge); if (amend) sealed = true; }
    } else {
      steps.length = index + 1;
      steps.push(makeStep(label, state, merge));
      index++;
      sealed = merge === undefined;
    }
    trim();
    place = steps[index];
    onChange(history);
    return true;
  }
  function revise(change) {
    const kept = [];
    let at = index;
    steps.forEach(({ label, state, merge }, i) => {
      const next = change(state);
      if (kept.length && same(next, kept.at(-1).state)) { if (i <= index) at--; if (i === index) sealed = true; return; }
      kept.push(next === state ? steps[i] : makeStep(label, next, merge));
    });
    steps = kept;
    index = at;
    place = steps[index];
    onChange(history);
  }
  const show = () => {
    inRestore = true;
    try { return restore(steps[index].state, { label: steps[index].label, index }); } finally { inRestore = false; }
  };
  function goTo(position) {
    if (!(position >= 0 && position < steps.length) || position === index) return false;
    index = position;
    place = steps[index];
    sealed = true;
    if (!restoring) {
      const result = show();
      // Steps taken while a slow restore runs are shown when it ends.
      if (typeof result?.then === 'function') restoring = (async () => {
        let shown = index;
        try {
          await result;
          while (shown !== index) { shown = index; await show(); }
        } finally { restoring = null; }
      })();
    }
    onChange(history);
    return restoring ? restoring.then(() => true) : true;
  }
  const history = {
    reset,
    commit,
    revise,
    seal() { sealed = true; },
    undo: () => goTo(index - 1),
    redo: () => goTo(index + 1),
    goTo,
    get canUndo() { return index > 0; },
    get canRedo() { return index < steps.length - 1; },
    get steps() { return steps.map(step => step.label); },
    get index() { return index; },
    get state() { return steps[index]?.state; },
    get states() { return steps.map(step => step.state); },
    get bytes() { return bytes(); },
  };
  return history;
}
