// Document Studio: one builder for every business document, in the house
// editor chrome. Pick a template (invoice, bill, receipt, quote, pro forma,
// expense report, credit note, purchase order, packing slip), edit line
// items in a live table with totals, duplicate and reorder items, apply the
// shared branding kit (title, header text/image, watermark image or text
// with opacity, footer, accent color), preview the first rendered PDF page,
// and export a polished PDF. Includes recurring packs (a run of monthly
// documents zipped), JSON spec save/load, and undo history over the spec.
import { brandFrom, brandPicture, documentPDF } from './tools/business.js';
import { packageFiles } from './tools/files.js';
import { load, save, saveProblem, saveText } from './storage.js';
import { makeAutosaver, storedAs } from './autosave.js';
import { fromBase64, localDate, toBase64 } from './tools/schema.js';
import { imageBlob, keptContext } from './shared/canvas.js';
import { CURRENCIES, documentBlocks, documentSpec, documentTotals, ENTRIES, entryValue, moneyText, PAPERS, priceText, readEntry, readItems, settleItems, TEMPLATES } from './shared/invoice.js';
import { viewPdf } from './shared/pdf-view.js';
import { contentFormat, pictureOf, PICTURES } from './shared/pictures.js';
import { bindMenus, bindShortcuts, createHistory, esc, fileLinks, fileOffer, fileOpener, makeDialog, onePress, onFiles, oneStop, reasonOf, sameState, showPresets, showUndoButtons, undoKeys } from './shared/studio.js';
import { fileName, slug } from './shared/words.js';
import { loadProblem } from './shared/loading.js';

const optionsOf = names => names.map(name => `<option>${name}</option>`).join('');
// Where the parts of a document are on the page: <part>: 'data-<name>'. The items and Landscape are apart.
const CONTROLS = {
  template: 'template', docTitle: 'doc-title', identifier: 'identifier', date: 'date', currency: 'currency', paper: 'paper',
  sender: 'sender', recipient: 'recipient', discount: 'discount', tax: 'tax', notes: 'notes',
  headerText: 'header-text', watermarkText: 'watermark-text', watermarkOpacity: 'watermark-opacity', footerText: 'footer-text', accent: 'accent',
  startMonth: 'start-month', months: 'months', prefix: 'prefix',
};
const PICTURE_PARTS = { logo: 'logo', watermark: 'watermark image' };
// Bytes of a picture that is saved with a document in localStorage, which has about 5 million characters for all of LocalKit.
const SAVED_PICTURE = 800000;
// A text field for one of ENTRIES, because number fields drop the comma of 8,1.
const entryField = (part, value) => `<input type="text" inputmode="${ENTRIES[part].whole ? 'numeric' : 'decimal'}" autocomplete="off" data-${CONTROLS[part]} data-entry="${part}" value="${value}">`;
const MENUS = [
  ['File', [['New document…', 'create'], ['Save spec (browser)', 'save-spec'], ['Load saved spec', 'load-spec'], ['Download spec (.json)', 'exp-spec'], ['Open spec…', 'open-spec']]],
  ['Edit', [['Undo', 'undo'], ['Redo', 'redo'], ['Add item', 'add-item']]],
  ['Template', Object.entries(TEMPLATES).map(([k, v]) => [v.label, 'tpl:' + k])],
  ['Export', [['Generate PDF', 'generate'], ['Document & branding…', 'doc-settings'], ['Preview PDF page', 'preview'], ['Generate monthly pack (ZIP)', 'pack']]],
  ['Help', [['Keyboard shortcuts', 'shortcuts'], ['About Document Studio', 'about']]],
];

export function mountDocumentStudio(host) {
  host.innerHTML = `<div class="widget-panel document-studio document-editor">
    <div class="editor-menubar" data-menubar>
      ${MENUS.map(([name, items]) => `<div class="menu"><button type="button" data-menu="${name}" aria-haspopup="true">${name}</button><div class="menu-list" hidden>${items.map(([label, act]) => `<button type="button" data-menu-action="${act}">${label}</button>`).join('')}</div></div>`).join('')}
      <span class="spacer"></span>
      <button type="button" class="button primary-button" data-generate>Generate PDF</button>
      <span data-export-result></span>
    </div>
    <div class="editor-contextbar" data-contextbar>
      <span class="muted" data-doc-summary></span>
      <button type="button" class="button secondary-button" data-undo-btn>Undo</button>
      <button type="button" class="button secondary-button" data-redo-btn>Redo</button>
    </div>
    <p role="status">Ready. Title stays blank to use the template name, or set your own.</p>
    <div class="document-studio-layout">
      <div class="document-center-col">
        <div class="widget-controls">
          <label>Template <select data-template>${Object.entries(TEMPLATES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label>
          <label>Title <input type="text" data-doc-title placeholder="Blank uses the template name"></label>
          <label>Number <input type="text" data-identifier value="001"></label>
          <label>Date <input type="date" data-date></label>
          <span>
            <label>Currency <select data-currency>${optionsOf(CURRENCIES)}</select></label>
            <label>Paper <select data-paper>${optionsOf(PAPERS)}</select></label>
            <label class="switch"><input type="checkbox" data-landscape><span></span> Landscape</label>
          </span>
        </div>
        <div class="widget-controls">
          <label>From <textarea data-sender rows="3" placeholder="Your name and address"></textarea></label>
          <label>To <textarea data-recipient rows="3" placeholder="Client name and address"></textarea></label>
        </div>
        <div class="editor-group"><strong>Line items</strong>
          <div class="items-head"><span>Description</span><span>Qty</span><span>Unit price</span><span>Amount</span><span></span></div>
          <div data-items></div>
          <p class="muted" data-totals></p>
        </div>
        <label>Notes or payment terms <textarea data-notes rows="3"></textarea></label>
      </div>
      <aside class="document-side">
        <div class="editor-group" style="margin-top:0"><strong>Totals</strong>
          <div data-totals-panel class="muted">—</div>
        </div>
        <div class="editor-group"><strong>Items</strong>
          <div>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-add-item>Add item</button>
              <label>Discount % ${entryField('discount', '0')}</label>
              <label>Tax % ${entryField('tax', '0')}</label>
            </div>
            <p class="hint" data-entry-problem="discount tax" hidden></p>
            <p class="hint">Use the row buttons to duplicate, move, or delete an item. Discount applies before tax. Every line, the discount and the tax are rounded, and the total adds them up.</p>
          </div>
        </div>
        <div class="editor-group"><strong>Branding</strong>
          <div>
            <label>Header text <input type="text" data-header-text placeholder="Shown under the title"></label>
            <label>Header logo image <input type="file" accept="${PICTURES}" data-logo-image></label>
            <button type="button" class="text-button" data-remove-picture="logo" hidden>Remove logo</button>
            <label>Watermark image <input type="file" accept="${PICTURES}" data-watermark-image></label>
            <button type="button" class="text-button" data-remove-picture="watermark" hidden>Remove watermark image</button>
            <label>Watermark text <input type="text" data-watermark-text placeholder="DRAFT"></label>
            <label>Watermark opacity % ${entryField('watermarkOpacity', '10')}</label>
            <p class="hint" data-entry-problem="watermarkOpacity" hidden></p>
            <p class="hint">With an image and a text, the image is printed above the text. Pictures get up to 300 dots per inch in the PDF.</p>
            <label>Footer text <input type="text" data-footer-text placeholder="Shown on every page"></label>
            <label>Accent color <input type="color" data-accent value="#2f5d3a"></label>
          </div>
        </div>
        <div class="editor-group"><strong>Recurring pack</strong>
          <div>
            <div class="widget-controls">
              <label>Start month <input type="month" data-start-month></label>
              <label>Months ${entryField('months', '6')}</label>
              <label>Number prefix <input type="text" data-prefix value="INV"></label>
              <button type="button" class="button secondary-button" data-export-pack>Generate monthly pack (ZIP)</button>
            </div>
            <p class="hint" data-entry-problem="months" hidden></p>
            <p class="hint">One document per month, for up to 60 months, with sequential numbers like INV-2026-01.</p>
          </div>
        </div>
        <div class="editor-group"><strong>Preview</strong>
          <div class="widget-controls"><button type="button" class="button secondary-button" data-preview>Render first page</button></div>
          <p class="muted" data-preview-info>Render the exact PDF to see page one as it will export.</p>
          <canvas data-preview-canvas width="640" height="800" class="doc-preview-canvas" aria-label="Rendered first page preview" hidden></canvas>
        </div>
        <div class="editor-group"><strong>Document file and export</strong>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-create-open>New document…</button>
            <button type="button" class="button secondary-button" data-save-spec>Save document (browser)</button>
            <button type="button" class="button secondary-button" data-load-spec>Load saved document</button>
            <button type="button" class="button secondary-button" data-export-spec>Download spec (.json)</button>
            <label>Open spec <input type="file" accept=".json,application/json" data-open-spec></label>
            <span data-export-link></span>
          </div>
          <p class="hint">A document saved in the browser keeps its logo and watermark image. Spec files include every field and line item, but not these images.</p>
        </div>
      </aside>
    </div>
    <div class="create-dialog document-create-dialog" data-create-dialog hidden>
      <div class="create-panel" role="dialog" aria-label="Create new document">
        <div class="create-head"><strong>New document</strong><button type="button" class="icon-button" data-create-close aria-label="Close">✕</button></div>
        <div class="create-body"><div>
          <div class="create-tabs" role="tablist">
            <button type="button" role="tab" data-create-tab="templates" aria-selected="true">Templates</button>
            <button type="button" role="tab" data-create-tab="custom" aria-selected="false">Custom</button>
          </div>
          <div class="create-presets" data-create-presets></div>
          <p class="hint" data-create-summary></p>
        </div>
        <div>
          <label>Template <select data-create-template>${Object.entries(TEMPLATES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label>
          <label>Title <input type="text" data-create-title placeholder="Blank uses the template name"></label>
          <label>Number <input type="text" data-create-id value="001"></label>
          <label>Currency <select data-create-currency>${optionsOf(CURRENCIES)}</select></label>
          <label>Paper <select data-create-paper>${optionsOf(PAPERS)}</select></label>
          <label class="switch"><input type="checkbox" data-create-landscape><span></span> Landscape</label>
          <label class="switch"><input type="checkbox" data-create-sample checked><span></span> Prefill sample content</label>
          <label class="switch"><input type="checkbox" data-create-keep><span></span> Keep branding, images and recurring pack</label>
          <p class="hint">Creating replaces the current document. Undo brings it back.</p>
          <button type="button" class="button button-primary" data-create-go>Create document</button>
        </div></div>
      </div>
    </div>
  </div>`;
  const $ = sel => host.querySelector(sel);
  const status = host.querySelector('[role=status]');
  const say = text => { status.textContent = oneStop(text); };
  const links = fileLinks(), offer = fileOffer(links, $('[data-export-link]'), $('[data-export-result]'));
  let items = [{ description: 'Example item', qty: '1', price: '25.00' }];
  const pictures = { logo: null, watermark: null }; // the chosen files
  $('[data-date]').value = localDate();
  $('[data-start-month]').value = localDate().slice(0, 7);
  const priced = () => TEMPLATES[$('[data-template]').value].priced;
  const collectSpec = () => {
    const spec = Object.fromEntries(Object.entries(CONTROLS).map(([part, name]) => [part, $(`[data-${name}]`).value]));
    return { ...spec, landscape: $('[data-landscape]').checked, items: items.map(it => ({ ...it })) };
  };
  const applySpec = spec => {
    for (const [part, name] of Object.entries(CONTROLS)) $(`[data-${name}]`).value = spec[part];
    $('[data-landscape]').checked = spec.landscape;
    items = spec.items.map(it => ({ ...it }));
    renderItems();
    autosave.schedule();
  };
  const setPictures = chosen => {
    for (const [part, name] of Object.entries(PICTURE_PARTS)) {
      if (!(part in chosen)) continue;
      const file = chosen[part], input = $(`[data-${part}-image]`);
      pictures[part] = file;
      $(`[data-remove-picture=${part}]`).hidden = !file;
      if ((input.files[0]?.name || '') === (file?.name || '')) continue;
      input.value = '';
      if (!file) continue;
      try { const shown = new DataTransfer(); shown.items.add(file); input.files = shown.files; } catch { input.title = `The ${name} is ${file.name}`; }
    }
  };
  const syncHistBtns = (canUndo = history.canUndo) => showUndoButtons($('[data-undo-btn]'), $('[data-redo-btn]'), { canUndo, canRedo: history.canRedo });
  const capture = () => ({ spec: collectSpec(), ...pictures });
  const history = createHistory({
    capture,
    restore({ spec, ...chosen }) { applySpec(spec); setPictures(chosen); },
    onChange() { offer.clear(); syncHistBtns(); syncPreview(); },
  });
  // Text that was typed and not confirmed yet is a step of its own.
  const commitEdit = merge => history.commit('Edit document', { merge });
  const change = (label, act) => {
    commitEdit();
    act();
    history.commit(label);
    autosave.schedule();
  };
  const autosave = makeAutosaver('autosave-document', {
    host, say,
    capture(file) {
      const state = collectSpec();
      for (const part of Object.keys(PICTURE_PARTS)) {
        const picture = pictures[part];
        if (picture) state[part] = { id: file(part, picture, storedAs(picture)), name: picture.name, type: picture.type };
      }
      return state;
    },
    title: ({ docTitle, template, identifier }) => docTitle?.trim() || `${TEMPLATES[template]?.label || 'Document'} ${identifier || ''}`,
    async restore(state, session) {
      clearPreview();
      setPictures({ logo: null, watermark: null });
      applySpec(documentSpec(state, { repair: true }));
      history.reset();
      const lost = [];
      for (const [part, name] of Object.entries(PICTURE_PARTS)) {
        if (!state[part]?.id) continue;
        const stored = await session.file(state[part].id);
        // A copy in memory, so that Undo does not depend on the stored file.
        const bytes = await stored?.arrayBuffer().catch(() => null);
        if (session.stopped) return;
        if (!bytes) { lost.push(name); continue; }
        const picture = new File([bytes], state[part].name || part, { type: state[part].type || stored.type });
        session.link(picture, state[part].id);
        if (!pictures[part]) setPictures({ [part]: picture });
      }
      if (history.canUndo) history.commit('Restore pictures'); else history.reset();
      say('Restored your autosaved document.' + (lost.length ? ` The ${lost.join(' and the ')} could not be read. Choose ${lost.length > 1 ? 'them' : 'it'} again.` : ''));
    },
  });
  const undo = () => {
    commitEdit();
    if (!history.canUndo) { say('Nothing to undo.'); return; }
    const label = history.steps[history.index];
    history.undo();
    say('Undo: ' + label);
  };
  const redo = () => {
    commitEdit();
    if (!history.canRedo) { say('Nothing to redo.'); return; }
    history.redo();
    say('Redo: ' + history.steps[history.index]);
  };
  host.addEventListener('focusin', () => history.seal());
  host.addEventListener('input', event => {
    if (event.target.closest('[data-create-dialog]')) return;
    syncHistBtns(true);
    offer.clear();
    syncPreview();
  });
  host.addEventListener('change', event => {
    if (event.target.closest('[data-create-dialog]')) return;
    commitEdit();
    syncHistBtns();
  });
  const updateTotals = () => {
    const spec = collectSpec(), currency = spec.currency, shown = priced();
    const read = readItems(items, shown);
    const { discount, tax } = showEntries();
    const totals = documentTotals(read, { currency, discount: discount.value, tax: tax.value }), money = units => moneyText(units, currency);
    const unread = read.filter(item => item.quantityProblem || item.priceProblem).length;
    const left = [unread && `${unread} item${unread === 1 ? '' : 's'}`, discount.problem && 'discount', tax.problem && 'tax'].filter(Boolean).map(name => ` · ${name} not counted`).join('');
    const packed = `${items.length} line${items.length === 1 ? '' : 's'} to pack`;
    const rate = ({ value, problem }) => problem ? 'not counted' : Number(value) + '%';
    $('[data-totals]').textContent = shown ? `Subtotal ${money(totals.subtotal)} · Discount ${money(totals.discount)} · Tax ${money(totals.tax)} · Total ${money(totals.total)}${left}` : packed;
    $('[data-totals-panel]').innerHTML = shown
      ? `<div><span>Subtotal</span><strong>${money(totals.subtotal)}</strong></div><div><span>Discount (${rate(discount)})</span><strong>− ${money(totals.discount)}</strong></div><div><span>Tax (${rate(tax)})</span><strong>${money(totals.tax)}</strong></div><div><span>Total</span><strong>${money(totals.total)}</strong></div>`
      : `<div>${packed} (no prices on a packing slip)</div>`;
    $('[data-doc-summary]').textContent = `${TEMPLATES[spec.template].label} · ${items.length} item${items.length === 1 ? '' : 's'}${shown ? ` · Total ${money(totals.total)}` : ''} · ${spec.paper}${spec.landscape ? ' landscape' : ''}`;
    read.forEach((item, i) => {
      for (const [input, problem] of [[$(`[data-item-qty="${i}"]`), item.quantityProblem], [$(`[data-item-price="${i}"]`), item.priceProblem]]) {
        if (!input) continue;
        input.setAttribute('aria-invalid', String(Boolean(problem)));
        input.title = problem ? problem[0].toUpperCase() + problem.slice(1) + '.' : '';
      }
      const amount = $(`[data-item-amount="${i}"]`);
      if (!amount) return;
      const isRead = !item.quantityProblem && !item.priceProblem;
      amount.textContent = isRead && shown ? money(totals.lines[i]) : '—';
      // 1.500 is 1.5 or 1500, so the row says which.
      if (isRead && item.twoWays) amount.insertAdjacentHTML('beforeend', ` <small data-item-reading>${esc(shown ? `${Number(item.quantity)} × ${priceText(item.price, currency)}` : `Read as ${Number(item.quantity)}`)}</small>`);
    });
  };
  // Marks the fields for a single number that cannot be read, says why, and returns what they hold.
  const showEntries = () => {
    const read = Object.fromEntries(Object.entries(ENTRIES).map(([part, entry]) => [part, readEntry($(`[data-entry=${part}]`).value, entry)]));
    for (const [part, { problem }] of Object.entries(read)) $(`[data-entry=${part}]`).setAttribute('aria-invalid', String(Boolean(problem)));
    for (const note of host.querySelectorAll('[data-entry-problem]')) {
      const problems = note.dataset.entryProblem.split(' ').map(part => read[part].problem).filter(Boolean);
      note.hidden = !problems.length;
      note.textContent = problems.map(problem => problem + '.').join(' ');
    }
    return read;
  };
  const ITEM_PARTS = { itemDesc: 'description', itemQty: 'qty', itemPrice: 'price' };
  const itemPart = input => Object.keys(ITEM_PARTS).find(key => key in (input?.dataset || {}));
  const list = $('[data-items]');
  const renderItems = () => {
    const shown = priced(), focused = list.contains(document.activeElement) ? document.activeElement : null, part = itemPart(focused);
    list.innerHTML = items.map((it, i) => `<div class="item-row" data-item-row="${i}" role="group" aria-label="Item ${i + 1}">
      <input type="text" data-item-desc="${i}" value="${esc(it.description)}" placeholder="Description" aria-label="Description">
      <input type="text" inputmode="decimal" autocomplete="off" data-item-qty="${i}" value="${esc(it.qty)}" aria-label="Quantity">
      ${shown ? `<input type="text" inputmode="decimal" autocomplete="off" data-item-price="${i}" value="${esc(it.price)}" aria-label="Unit price"><span data-item-amount="${i}"></span>` : `<span>—</span><span data-item-amount="${i}"></span>`}
      <span class="item-btns">
        <button type="button" class="icon-button" data-item-up="${i}" title="Move item up" aria-label="Move item up">↑</button>
        <button type="button" class="icon-button" data-item-down="${i}" title="Move item down" aria-label="Move item down">↓</button>
        <button type="button" class="icon-button" data-item-dup="${i}" title="Duplicate item" aria-label="Duplicate item">⧉</button>
        <button type="button" class="icon-button" data-item-del="${i}" title="Remove item" aria-label="Remove item">✕</button>
      </span>
    </div>`).join('');
    updateTotals();
    if (part) focusItem(part, Math.min(Number(focused.dataset[part]), items.length - 1));
  };
  const focusItem = (key, i) => $(`[data-${key.replace(/[A-Z]/, letter => '-' + letter.toLowerCase())}="${i}"]`)?.focus({ preventScroll: true });
  list.addEventListener('input', ({ target }) => {
    const key = itemPart(target);
    if (!key) return;
    const index = Number(target.dataset[key]), part = ITEM_PARTS[key];
    items[index][part] = target.value;
    if (key === 'itemDesc') return;
    if (decimal) items[index][part + 'Decimal'] = decimal;
    items = settleItems(items, decimal ? undefined : { index, key: part });
    updateTotals();
  });
  for (const entry of host.querySelectorAll('[data-entry]')) entry.addEventListener('input', updateTotals);
  // Quantities, prices and rates are text fields, because number fields drop the comma of 7,25 or refuse 1,899.00.
  let decimal = ''; // the decimal separator of a number that an arrow key has changed
  host.addEventListener('keydown', event => {
    const input = event.target, key = itemPart(input), entry = ENTRIES[input.dataset?.entry], step = { ArrowUp: 1, ArrowDown: -1 }[event.key];
    if (!step || !entry && !['itemQty', 'itemPrice'].includes(key) || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const item = !entry && readItems(items, priced())[Number(input.dataset[key])];
    const { value, problem } = entry ? readEntry(input.value, entry) : key === 'itemQty' ? { value: item.quantity, problem: item.quantityProblem } : { value: item.price, problem: item.priceProblem };
    if (problem || value === '') return;
    const [whole, decimals = ''] = value.split('.'), next = Number(whole) + step, { min = 0, max = Infinity } = entry || {};
    if (next < min || Number(`${next}.${decimals || 0}`) > max) return;
    decimal = decimals && input.value[Math.max(input.value.lastIndexOf('.'), input.value.lastIndexOf(','))];
    input.value = next + (decimals && decimal + decimals);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    decimal = '';
    // Until the field is left, all steps are one change.
    commitEdit(input);
  });
  const newItem = () => ({ description: '', qty: '1', price: '0.00' });
  const move = (i, by) => {
    if (i + by < 0 || i + by >= items.length) return;
    change('Reorder item', () => { [items[i], items[i + by]] = [items[i + by], items[i]]; renderItems(); });
  };
  const ITEM_ACTIONS = {
    itemUp: i => { move(i, -1); focusItem('itemUp', Math.max(0, i - 1)); },
    itemDown: i => { move(i, 1); focusItem('itemDown', Math.min(items.length - 1, i + 1)); },
    itemDup: i => { change('Duplicate item', () => { items.splice(i + 1, 0, { ...items[i] }); renderItems(); }); focusItem('itemDup', i + 1); },
    itemDel: i => { change('Remove item', () => { items.splice(i, 1); if (!items.length) items = [newItem()]; renderItems(); }); focusItem('itemDel', Math.min(i, items.length - 1)); },
  };
  list.addEventListener('click', event => {
    const button = event.target.closest('button'), key = Object.keys(ITEM_ACTIONS).find(name => name in (button?.dataset || {}));
    if (key) ITEM_ACTIONS[key](Number(button.dataset[key]));
  });
  $('[data-add-item]').addEventListener('click', () => { change('Add item', () => { items.push(newItem()); renderItems(); }); });
  for (const name of ['template', 'currency']) $(`[data-${name}]`).addEventListener('change', renderItems);
  for (const name of ['paper', 'landscape']) $(`[data-${name}]`).addEventListener('change', updateTotals);
  // The change event reaches the Studio after this, and then the choice becomes a step. A picture that cannot be used is taken
  // out again, from all steps.
  const refused = new WeakMap(); // such a file, and the picture that was there before it
  for (const [part, name] of Object.entries(PICTURE_PARTS)) onFiles($(`[data-${part}-image]`), async ([file]) => {
    let before = pictures[part];
    const opening = `Opening ${file.name}…`;
    pictures[part] = file;
    $(`[data-remove-picture=${part}]`).hidden = false;
    say(opening);
    const problem = await preparePicture(part, file).then(() => '', reasonOf);
    if (!problem) { if (pictures[part] === file && status.textContent === opening) say(`${file.name} is the ${name}.`); return; }
    // The one before it can have been refused in the meantime.
    while (refused.has(before)) before = refused.get(before);
    refused.set(file, before);
    const isShown = pictures[part] === file;
    if (isShown) setPictures({ [part]: before });
    // No step keeps it, also when it was undone or replaced already. What was edited meanwhile stays a step of its own.
    history.revise(state => state[part] === file ? { ...state, [part]: before } : state);
    syncHistBtns(history.canUndo || !sameState(capture(), history.state));
    if (!isShown) return;
    autosave.schedule();
    say(`${file.name} cannot be the ${name}. ${problem}${before ? ` The ${name} is still ${before.name}.` : ''}`);
  }, { keep: true });
  host.addEventListener('click', event => {
    const part = event.target.closest('[data-remove-picture]')?.dataset.removePicture;
    if (!part) return;
    change(`Remove ${PICTURE_PARTS[part]}`, () => setPictures({ [part]: null }));
    $(`[data-${part}-image]`).focus();
    say(`Removed the ${PICTURE_PARTS[part]}.`);
  });
  // A PDF holds PNG and JPEG pictures. Photos in HEIC become a JPEG, which is much smaller; every other format a PNG.
  const pdfPicture = async file => {
    const format = await contentFormat(file);
    const type = { PNG: 'image/png', JPEG: 'image/jpeg' }[format];
    if (type) return file.type === type ? file : new File([file], file.name, { type });
    const bitmap = await pictureOf(file, { side: 2400 }); // enough for a drawing as watermark
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    const made = format === 'HEIC' ? 'image/jpeg' : 'image/png';
    if (made === 'image/jpeg') { context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); }
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    return new File([await imageBlob(canvas, made === 'image/jpeg' ? 'JPEG' : 'PNG', 92)], file.name, { type: made });
  };
  // What the PDF gets for each chosen file, because a large photo takes seconds: { file, made: { <use>: picture } }. A watermark
  // is prepared for its place on the page. A failure is forgotten: the server can be back at the next try.
  const prepared = new WeakMap();
  const preparePicture = async (part, file) => {
    const page = { paper: $('[data-paper]').value, landscape: $('[data-landscape]').checked, both: Boolean($('[data-watermark-text]').value.trim()) };
    if (!prepared.has(file)) prepared.set(file, { file: pdfPicture(file), made: {} });
    const own = prepared.get(file), { file: opened, made } = own, use = part === 'logo' ? part : JSON.stringify(page);
    return made[use] ??= opened.then(picture => brandPicture(picture, part, page)).catch(error => { if (prepared.get(file) === own) prepared.delete(file); throw error; });
  };
  const chosenPicture = async part => {
    const file = pictures[part];
    if (!file) return [];
    try { return [await preparePicture(part, file)]; } catch (error) { throw new Error(`The ${PICTURE_PARTS[part]} ${file.name} cannot be used. ${reasonOf(error)}`); }
  };
  const brand = async ({ paper, landscape }) => brandFrom({
    logoImage: await chosenPicture('logo'),
    watermarkImage: await chosenPicture('watermark'),
    watermarkText: $('[data-watermark-text]').value,
    watermarkOpacity: $('[data-watermark-opacity]').value,
    footerText: $('[data-footer-text]').value,
    accent: $('[data-accent]').value,
  }, { paper, landscape });
  // The document as it is printed. `number` and `date` are given for the documents of a pack.
  const buildDocument = (number, date) => {
    const spec = collectSpec(), { label } = TEMPLATES[spec.template];
    const read = readItems(items, priced()), wrong = read.findIndex(item => item.problem);
    if (wrong >= 0) throw new Error(`Item ${wrong + 1}${items[wrong].description.trim() ? ` (${items[wrong].description.trim().slice(0, 60)})` : ''}: ${read[wrong].problem}.`);
    const discount = entryValue(spec.discount, ENTRIES.discount), tax = entryValue(spec.tax, ENTRIES.tax);
    if (!date && $('[data-date]').validity.badInput) throw new Error('The date is not complete.');
    const title = spec.docTitle.trim() || label, shownNumber = number ?? spec.identifier.trim();
    const { blocks } = documentBlocks({
      title, number: [shownNumber && '#' + shownNumber, date ?? spec.date].filter(Boolean).join(' · '),
      headerText: spec.headerText, sender: spec.sender.trim(), recipient: spec.recipient.trim(), notes: spec.notes.trim(),
      items: read, priced: priced(), currency: spec.currency, discount, tax,
    });
    return { title, blocks, page: { title, paper: spec.paper, landscape: spec.landscape } };
  };
  // Whether the document is still as it was when a file was begun. If not, the user is told.
  const isCurrent = before => {
    if (before !== offer.changes) say('The document was changed while the file was being made. Generate it again.');
    return before === offer.changes;
  };
  const buildCurrentPdf = async () => {
    const { title, blocks, page } = buildDocument();
    let note = '';
    const pdf = await documentPDF(blocks, { ...page, brand: await brand(page), warn: message => { note = message; } });
    return { pdf, title, note };
  };
  const doGenerate = onePress(async () => {
    say('Generating the PDF…');
    commitEdit(); // Otherwise leaving the field later would count as a change.
    const before = offer.changes;
    try {
      const { pdf, title, note } = await buildCurrentPdf();
      if (!isCurrent(before)) return;
      offer.show(new Blob([pdf], { type: 'application/pdf' }), fileName(slug(title, { accents: true, max: 80, fallback: 'document' }) + '.pdf'));
      say(['Generated ' + title + ' PDF.', note].filter(Boolean).join(' '));
    } catch (error) { say('Could not generate: ' + reasonOf(error)); }
  }, capture);
  $('[data-generate]').addEventListener('click', doGenerate);
  $('[data-export-pack]').addEventListener('click', onePress(async () => {
    say('Generating the PDFs…');
    commitEdit();
    const before = offer.changes;
    try {
      const [startYear, startMonth] = $('[data-start-month]').value.split('-').map(Number);
      if (!(startMonth >= 1 && startMonth <= 12 && startYear > 999)) throw new Error('Choose a start month, such as 2026-01.');
      const count = Number(entryValue($('[data-months]').value, ENTRIES.months));
      const prefix = ($('[data-prefix]').value.trim() || 'INV').toUpperCase();
      const documents = Array.from({ length: count }, (_, i) => {
        const month = localDate(new Date(startYear, startMonth - 1 + i, 1)).slice(0, 7), number = `${prefix}-${month}`;
        return { number, ...buildDocument(number, `${month}-01`) };
      });
      const branding = await brand(documents[0].page), files = [];
      let note = '';
      for (const { number, blocks, page } of documents) {
        if (files.length) say(`Generating the PDFs… ${files.length} of ${count}`);
        const pdf = await documentPDF(blocks, { ...page, brand: branding, warn: message => { note = message; } });
        files.push({ name: fileName(number.toLowerCase() + '.pdf'), blob: new Blob([pdf], { type: 'application/pdf' }) });
      }
      const packed = await packageFiles(files, 'document-pack');
      if (!isCurrent(before)) return;
      offer.show(packed.blob, packed.name);
      say([`Generated ${count} monthly document${count === 1 ? '' : 's'} packed as ${packed.name}.`, note].filter(Boolean).join(' '));
    } catch (error) { say('Pack failed: ' + reasonOf(error)); }
  }, capture));
  // The preview belongs to the document as it was then. Later changes dim it, and another document takes it away.
  const preview = $('[data-preview-canvas]'), previewInfo = $('[data-preview-info]'), noPreview = previewInfo.textContent;
  let previewed = null; // { state, info }
  const printed = () => { const { spec: { startMonth, months, prefix, ...spec }, ...chosen } = capture(); return { spec, ...chosen }; };
  let previewRun = 0; // counts the previews, because rendering takes a moment
  function syncPreview() {
    if (!previewed) return;
    const isOld = !sameState(previewed.state, printed());
    preview.classList.toggle('is-old', isOld);
    previewInfo.textContent = isOld ? 'The document has changed since this preview. Render the first page again.' : previewed.info;
  }
  function clearPreview(info = noPreview) {
    previewRun++;
    previewed = null;
    preview.hidden = true;
    previewInfo.textContent = info;
  }
  const renderPreviewPdf = onePress(async () => {
    const run = previewRun, state = printed();
    previewInfo.textContent = 'Rendering PDF…';
    let doc;
    try {
      const { pdf, note } = await buildCurrentPdf();
      doc = await viewPdf(pdf.slice());
      const page = await doc.getPage(1);
      const viewport = page.getViewport({ scale: 640 / page.getViewport({ scale: 1 }).width });
      const drawn = document.createElement('canvas');
      drawn.width = Math.round(viewport.width);
      drawn.height = Math.round(viewport.height);
      await page.render({ canvasContext: drawn.getContext('2d'), viewport }).promise;
      page.cleanup();
      if (run !== previewRun) return false;
      preview.width = drawn.width;
      preview.height = drawn.height;
      keptContext(preview).drawImage(drawn, 0, 0);
      preview.hidden = false;
      previewed = { state, info: `Page 1 of ${doc.numPages} · ${(pdf.byteLength / 1024).toFixed(0)} KB · ${state.spec.paper}${state.spec.landscape ? ' landscape' : ''}` };
      syncPreview();
      say(['Preview rendered.', note].filter(Boolean).join(' '));
      return true;
    } catch (error) {
      if (run !== previewRun) return false;
      const problem = 'Preview failed: ' + (loadProblem(error) || reasonOf(error).slice(0, 300));
      clearPreview(problem);
      say(problem);
      return false;
    } finally { doc?.loadingTask.destroy(); }
  }, () => [previewRun, capture()]);
  $('[data-preview]').addEventListener('click', renderPreviewPdf);
  // From the menu the preview is far down the page, on a phone below everything else.
  const showPreview = async () => {
    const focused = document.activeElement;
    if (await renderPreviewPdf() && host.isConnected && document.activeElement === focused) preview.closest('.editor-group').scrollIntoView({ block: 'start' });
  };
  // A document saved in the browser has its pictures with it, as { name, type, data } in Base64, or { name } when a picture is
  // too large for that. What is stored is the picture as the PDF gets it, unless the file itself is smaller. Version 1.1.0 did
  // not store them.
  const savedPicture = async (part, file) => {
    const made = await preparePicture(part, file).catch(error => { if (loadProblem(error) && file.size > SAVED_PICTURE) throw error; return null; }), smaller = made && made.data.byteLength < file.size;
    if ((smaller ? made.data.byteLength : file.size) > SAVED_PICTURE) return { name: file.name };
    return { name: file.name, type: smaller ? made.type : file.type, data: toBase64(new Uint8Array(smaller ? made.data : await file.arrayBuffer())) };
  };
  const nameOf = spec => spec.docTitle?.trim() || `${TEMPLATES[spec.template]?.label || 'Document'} ${spec.identifier || ''}`.trim();
  const listed = pictures => Object.keys(pictures).map(part => `${PICTURE_PARTS[part]} (${pictures[part].name})`).join(' and the ');
  const saveDocument = onePress(async () => {
    const { spec, ...chosen } = capture(), saved = {};
    let missing = '';
    for (const part of Object.keys(PICTURE_PARTS)) if (chosen[part]) saved[part] = await savedPicture(part, chosen[part]).catch(error => { missing ||= loadProblem(error); return { name: chosen[part].name }; });
    const store = pictures => saveText('document-studio-spec', JSON.stringify({ ...spec, pictures }), true);
    const before = load('document-studio-spec', null), names = Object.fromEntries(Object.entries(saved).map(([part, { name }]) => [part, { name }]));
    const kept = store(saved) ? saved : store(names) ? names : null;
    if (!kept) { save('document-studio-spec', { ...spec, pictures: names }); say('The document was not saved. ' + saveProblem()); return; }
    const left = Object.fromEntries(Object.entries(kept).filter(([, picture]) => !picture.data)), several = Object.keys(left).length > 1;
    say('Document saved in this browser profile.' + (before && nameOf(before) !== nameOf(spec) ? ` It takes the place of “${nameOf(before)}”.` : '')
      + (!Object.keys(left).length ? '' : missing ? ` The ${listed(left)} ${several ? 'were' : 'was'} not saved with it. ${missing}`
        : ` The ${listed(left)} ${several ? 'are' : 'is'} too large to be saved with it. Choose ${several ? 'them' : 'it'} again after loading.`));
  }, capture);
  $('[data-save-spec]').addEventListener('click', saveDocument);
  const pictureFile = picture => { try { return picture?.data ? new File([fromBase64(picture.data)], String(picture.name || 'picture'), { type: String(picture.type || '') }) : null; } catch { return null; } };
  $('[data-load-spec]').addEventListener('click', event => {
    if (event.detail > 1) return; // the second click of a double click
    const saved = load('document-studio-spec', null);
    if (!saved) { say('No saved document in this profile yet.'); return; }
    commitEdit();
    autosave.startNew();
    const parts = saved.pictures && typeof saved.pictures === 'object' ? saved.pictures : null;
    const opened = Object.fromEntries(Object.keys(PICTURE_PARTS).map(part => [part, pictureFile(parts?.[part])]));
    const left = Object.fromEntries(Object.keys(PICTURE_PARTS).filter(part => parts?.[part] && !opened[part]).map(part => [part, parts[part]]));
    clearPreview();
    change('Load saved document', () => { applySpec(documentSpec(saved, { repair: true })); setPictures(opened); });
    say('Saved document loaded.' + (!parts ? ' It was saved without its images. If it had a logo or a watermark image, choose them again.'
      : Object.keys(left).length ? ` The ${listed(left)} ${Object.keys(left).length > 1 ? 'were' : 'was'} not saved with it. Choose ${Object.keys(left).length > 1 ? 'them' : 'it'} again.` : ''));
  });
  $('[data-export-spec]').addEventListener('click', () => {
    commitEdit();
    offer.show(new Blob([JSON.stringify(collectSpec(), null, 2)], { type: 'application/json' }), 'document-spec.json', { save: true });
    say('Spec downloaded. Logo and watermark images are not included in the spec file.');
  });
  const openSpec = fileOpener(async file => {
    try {
      const text = await file.text();
      let value;
      try { value = JSON.parse(text); } catch { throw new Error('This is not a JSON file.'); }
      return documentSpec(value);
    } catch (error) { throw new Error(`Could not open ${file.name}. ${reasonOf(error)} Your document is unchanged.`); }
  }, say);
  onFiles($('[data-open-spec]'), async ([file]) => {
    const spec = await openSpec(file);
    if (!spec) return;
    commitEdit();
    autosave.startNew();
    const gone = Object.keys(PICTURE_PARTS).filter(part => pictures[part]).map(part => PICTURE_PARTS[part]);
    clearPreview();
    change('Open spec', () => { applySpec(spec); setPictures({ logo: null, watermark: null }); });
    say('Spec loaded from ' + file.name + '.' + (gone.length ? ` The ${gone.join(' and the ')} of the document before ${gone.length > 1 ? 'do' : 'does'} not belong to it. Choose ${gone.length > 1 ? 'them' : 'it'} again if this document needs ${gone.length > 1 ? 'them' : 'it'}.` : ''));
  });
  $('[data-undo-btn]').addEventListener('click', undo);
  $('[data-redo-btn]').addEventListener('click', redo);
  const dialog = $('[data-create-dialog]');
  const renderPresets = () => {
    const grid = $('[data-create-presets]');
    const tmpl = $('[data-create-template]').value;
    showPresets(grid, Object.entries(TEMPLATES).map(([key, v]) => `<button type="button" class="create-preset ${tmpl === key ? 'is-active' : ''}" data-template-preset="${key}"><span class="preset-glyph">${v.priced ? '▭' : '▯'}</span><strong>${v.label}</strong><small>${v.priced ? 'Priced lines and totals' : 'Quantities only'}</small></button>`).join(''));
    grid.querySelectorAll('[data-template-preset]').forEach(btn => btn.addEventListener('click', () => {
      $('[data-create-template]').value = btn.dataset.templatePreset;
      renderPresets(); updateCreateSummary();
    }));
  };
  const updateCreateSummary = () => {
    const tmpl = $('[data-create-template]').value;
    $('[data-create-summary]').textContent = `${TEMPLATES[tmpl].label} · ${$('[data-create-paper]').value}${$('[data-create-landscape]').checked ? ' landscape' : ''} · ${$('[data-create-currency]').value}`;
  };
  const createDialog = makeDialog(dialog, { closer: '[data-create-close]', first: '[data-create-title]', submit: '[data-create-go]' });
  const openCreateDialog = () => {
    // What was entered for the last document does not belong to the next one.
    if (!createDialog.isOpen) { $('[data-create-title]').value = ''; $('[data-create-id]').value = '001'; $('[data-create-keep]').checked = false; }
    renderPresets();
    updateCreateSummary();
    createDialog.open();
  };
  const closeCreateDialog = createDialog.close;
  $('[data-create-open]').addEventListener('click', openCreateDialog);
  host.querySelectorAll('[data-create-tab]').forEach(btn => btn.addEventListener('click', () => {
    host.querySelectorAll('[data-create-tab]').forEach(b => b.setAttribute('aria-selected', String(b === btn)));
    $('[data-create-presets]').style.display = btn.dataset.createTab === 'custom' ? 'none' : '';
  }));
  $('[data-create-template]').addEventListener('change', () => { renderPresets(); updateCreateSummary(); });
  $('[data-create-paper]').addEventListener('change', updateCreateSummary);
  $('[data-create-currency]').addEventListener('change', updateCreateSummary);
  $('[data-create-landscape]').addEventListener('change', updateCreateSummary);
  $('[data-create-go]').addEventListener('click', () => {
    const tmpl = $('[data-create-template]').value;
    const sample = $('[data-create-sample]').checked;
    commitEdit();
    autosave.startNew();
    const start = $('[data-create-keep]').checked ? collectSpec() : documentSpec({}, { repair: true });
    clearPreview();
    change('New document', () => {
      applySpec({
        ...start,
        template: tmpl, docTitle: $('[data-create-title]').value.trim(), identifier: $('[data-create-id]').value.trim() || '001', date: localDate(),
        currency: $('[data-create-currency]').value, paper: $('[data-create-paper]').value, landscape: $('[data-create-landscape]').checked,
        sender: sample ? 'Your Studio\n123 Main Street\nSpringfield' : '', recipient: sample ? 'Example Client\n456 Oak Avenue\nSpringfield' : '',
        items: sample ? [{ description: 'Design services', qty: '1', price: '500.00' }, { description: 'Hosting (monthly)', qty: '2', price: '25.00' }] : [newItem()],
        notes: sample ? 'Payment due within 14 days. Thank you.' : '', discount: '0', tax: '0',
      });
      if (!$('[data-create-keep]').checked) setPictures({ logo: null, watermark: null });
    });
    closeCreateDialog();
    dockDialog.close();
    say(`Created ${TEMPLATES[tmpl].label} document.`);
  });
  const shortcuts = bindShortcuts(host, [
    ...undoKeys(undo, redo, { inFields: true }),
  ]);
  const dockModal = document.createElement('div');
  dockModal.className = 'create-dialog dock-dialog';
  dockModal.hidden = true;
  dockModal.innerHTML = `<div class="create-panel" role="dialog" aria-label="Document and branding"><div class="create-head"><strong>Document &amp; branding</strong><button type="button" class="icon-button" data-dock-close aria-label="Close">✕</button></div><div data-dock-modal-body></div></div>`;
  $('.document-editor').append(dockModal);
  dockModal.querySelector('[data-dock-modal-body]').append($('[data-header-text]')?.closest('.editor-group'), $('[data-export-pack]')?.closest('.editor-group'), $('[data-save-spec]')?.closest('.editor-group'));
  const dockDialog = makeDialog(dockModal, { closer: '[data-dock-close]' });
  const runMenuAction = act => {
    if (act === 'doc-settings') dockDialog.open();
    else if (act === 'create') openCreateDialog();
    else if (act === 'save-spec') $('[data-save-spec]')?.click();
    else if (act === 'load-spec') $('[data-load-spec]')?.click();
    else if (act === 'exp-spec') $('[data-export-spec]')?.click();
    else if (act === 'open-spec') $('[data-open-spec]')?.click();
    else if (act === 'undo') undo();
    else if (act === 'redo') redo();
    else if (act === 'add-item') $('[data-add-item]')?.click();
    else if (act.startsWith('tpl:')) {
      const key = act.slice(4);
      if (TEMPLATES[key] && $('[data-template]').value !== key) {
        change('Switch template', () => { $('[data-template]').value = key; renderItems(); });
        say('Template: ' + TEMPLATES[key].label + '.');
      }
    }
    else if (act === 'generate') doGenerate();
    else if (act === 'preview') showPreview();
    else if (act === 'pack') $('[data-export-pack]')?.click();
    else if (act === 'shortcuts') say(shortcuts.text() + ' Text fields keep their own undo while you type. Row buttons duplicate, move, and delete items.');
    else if (act === 'about') say('Document Studio: invoices, bills, receipts, quotes, and more with live totals, branding, PDF preview, recurring packs, and spec save/load, entirely in your browser.');
  };
  bindMenus($('[data-menubar]'), runMenuAction);
  renderItems();
  history.reset();
  autosave.restore();
  return () => { autosave.close(); openSpec.close(); shortcuts.dispose(); links.clear(); };
}
