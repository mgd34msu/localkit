// Asks what to do with items that a tab of version 1.1.0 has dropped from a stored list, or has brought back (shared/older-tab.js
// says why). Beside each value that such a tab keeps in memory, 'localkit-last:<profile>:<key>' holds { text, ...note }. `text`
// is what this version has stored or seen last. It is written before the value, so any other text comes from an older tab.
import { changeStored, currentProfile, followStored, isImported, readText, storedText, watchStored } from './storage.js';
import { afterOlderTab, afterOwnChange, emptyNote, reallyMissing, withoutBack, withoutMissing } from './shared/older-tab.js';
import { esc } from './shared/studio.js';

const MOST = 300000; // characters. A longer value is not kept twice.
const SHOWN = 12;
const lastKey = key => `localkit-last:${currentProfile()}:${key}`;
export function readLast(key) {
  try {
    const last = JSON.parse(localStorage.getItem(lastKey(key)));
    return typeof last?.text === 'string' && [last.missing, last.back, last.gone].every(Array.isArray) ? last : null;
  } catch { return null; }
}
// A value without room for its copy has none. An older copy would make items look missing.
export function writeLast(key, last) {
  try {
    if (last && last.text.length <= MOST) localStorage.setItem(lastKey(key), JSON.stringify(last)); else localStorage.removeItem(lastKey(key));
    return;
  } catch { /* no room */ }
  try { localStorage.removeItem(lastKey(key)); } catch { /* storage is blocked */ }
}
// Calls `listener` when another tab has changed the note, as after an answer there. Returns a function that ends it.
export function watchLast(key, listener) {
  const onStorage = event => { if (event.key === lastKey(key)) listener(); };
  addEventListener('storage', onStorage);
  return () => removeEventListener('storage', onStorage);
}
// Shows the questions of a tool in its panel. `ask()` returns the note, or null, and `answer(ids, choice)` gets the ids of the
// items and 'add', 'drop', 'delete' or 'keep'. `nameOf(id)` names an item that is back.
export function questionBox(host, { nameOf, answer, isText = false }) {
  const box = document.createElement('div');
  box.dataset.older = '';
  box.setAttribute('aria-live', 'polite');
  let shown = '';
  const place = () => { const panel = host.querySelector('.widget-panel'); if (panel && !panel.contains(box)) panel.prepend(box); };
  const button = (label, choice, ids, name) => `<button type="button" class="button secondary-button" data-older-do="${choice}" data-ids="${esc(JSON.stringify(ids))}"${name === undefined ? '' : ` aria-label="${esc(`${label}: ${name}`)}"`}>${label}</button>`;
  const shortName = name => name.length > 120 ? name.slice(0, 120) + '…' : name.trim() || 'without a name';
  const rows = (items, about, [yes, yesLabel], [no, noLabel]) => !items.length ? '' : `<p>${about}</p>
    ${items.slice(0, SHOWN).map(({ id, name }) => `<div class="older-row"><strong>${esc(shortName(name))}</strong>${button(yesLabel, yes, [id], shortName(name))}${button(noLabel, no, [id], shortName(name))}</div>`).join('')}
    ${items.length > 1 ? `<div class="older-row"><span>${items.length > SHOWN ? `and ${items.length - SHOWN} more` : ''}</span>${button(`${yesLabel} all ${items.length}`, yes, items.map(({ id }) => id))}${button(`${noLabel} all ${items.length}`, no, items.map(({ id }) => id))}</div>` : ''}`;
  box.addEventListener('click', async event => {
    const { olderDo, ids } = event.target.closest('button')?.dataset || {};
    if (!olderDo) return;
    await answer(JSON.parse(ids), olderDo);
    (box.querySelector('button') || host.querySelector('input, textarea, button'))?.focus();
  });
  return {
    show(note) {
      place();
      const back = (note?.back || []).map(id => ({ id, name: nameOf(id) })).filter(({ name }) => name !== undefined), missing = note?.missing || [];
      const html = missing.length + back.length ? `<div class="older-question" role="group" aria-label="Changes from an older tab">
        <p><strong>An older tab has replaced what was stored here.</strong> It runs an older version of LocalKit, which does not notice what other tabs change. Reload that tab so that this does not happen again.</p>
        ${rows(missing, `${isText ? 'These lines are' : missing.length > 1 ? 'These are' : 'This is'} missing now. Either that tab did not know ${missing.length > 1 || isText ? 'them' : 'it'}, or ${missing.length > 1 || isText ? 'they were' : 'it was'} deleted there.`, ['add', 'Bring back'], ['drop', 'Leave out'])}
        ${rows(back, `${back.length > 1 ? 'These were' : 'This was'} deleted before, and that tab has stored ${back.length > 1 ? 'them' : 'it'} again.`, ['delete', 'Delete'], ['keep', 'Keep'])}</div>` : '';
      if (html !== shown) box.innerHTML = shown = html;
    },
  };
}
// Keeps such a note for a value that the tool reads with load(key, fallback) and changes with changeStored(). `kind` is one of
// those in shared/older-tab.js. Returns a function that ends it.
export function watchOlderTabs(host, key, fallback, kind) {
  const valueOf = text => readText(key, text, structuredClone(fallback)), partsOf = text => kind.parts(valueOf(text));
  // The note for what is stored now.
  const settle = isLive => {
    const text = storedText(key), last = readLast(key);
    if (last?.text === text) return last;
    let next = text === null ? null : { text, ...emptyNote() };
    if (next && last && !isImported(text)) {
      Object.assign(next, afterOlderTab(last, partsOf(last.text), partsOf(text), valueOf(text), isLive));
      if (kind.isText) next.missing = reallyMissing(next.missing, valueOf(text));
      // The oldest item of a full list goes when another one is added.
      if (partsOf(text).length >= kind.limit) next.missing = [];
    }
    writeLast(key, next);
    return next;
  };
  followStored(key, (before, text) => {
    const last = settle(true) || { text: before, ...emptyNote() };
    writeLast(key, { text, ...afterOwnChange(last, partsOf(before), partsOf(text)) });
    return () => writeLast(key, before === null ? null : last);
  });
  const change = edit => changeStored(key, fallback, edit);
  const box = questionBox(host, {
    isText: kind.isText,
    nameOf: id => partsOf(storedText(key)).find(part => part.id === id)?.name,
    answer(ids, choice) {
      const last = settle(true);
      if (!last) return;
      if (choice === 'add') {
        const items = last.missing.filter(({ id }) => ids.includes(id));
        change(value => items.reduce((now, { item }) => kind.add(now, item), value));
        // A line of a text can have changed its place in the list, and a day its text.
        const now = readLast(key);
        if (now && storedText(key) === now.text) writeLast(key, { ...now, missing: now.missing.filter(({ id }) => !ids.includes(id)) });
      } else if (choice === 'delete') change(value => ids.reduce((now, id) => kind.parts(now).find(part => part.id === id)?.without() ?? now, value));
      else writeLast(key, choice === 'drop' ? { ...last, ...withoutMissing(last, ids) } : { ...last, ...withoutBack(last, ids) });
      show();
    },
  });
  let settling = 0, showing = 0;
  const show = () => box.show(settle(true));
  // Another tab of this version stores first the note and then the value, and two of them that change the list in the same
  // moment need some time until all of it is stored.
  const later = () => {
    settling ||= setTimeout(() => { settling = 0; settle(true); }, 80);
    clearTimeout(showing);
    showing = setTimeout(show, 400);
  };
  const endWatches = [watchStored(key, later), watchLast(key, later)];
  box.show(settle(false));
  return () => { clearTimeout(settling); clearTimeout(showing); endWatches.forEach(end => end()); };
}
