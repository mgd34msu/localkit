// Document Studio: one builder for every business document, in the house
// editor chrome. Pick a template (invoice, bill, receipt, quote, pro forma,
// expense report, credit note, purchase order, packing slip), edit line
// items in a live table with totals, duplicate and reorder items, apply the
// shared branding kit (title, header text/image, watermark image or text
// with opacity, footer, accent color), preview the first rendered PDF page,
// and export a polished PDF. Includes recurring packs (a run of monthly
// documents zipped), JSON spec save/load, and undo history over the spec.
import { documentPDF, brandFrom } from './tools/business.js';
import { packageFiles } from './tools/files.js';
import { load, save, saveProblem } from './storage.js';
import { makeAutosaver } from './autosave.js';
import { contentFormat, pictureOf, PICTURES } from './shared/pictures.js';
import { bindMenus, bindShortcuts, esc, fileLinks, makeDialog, onFiles, undoKeys } from './shared/studio.js';

const TEMPLATES = {
  invoice: { label: 'Invoice', priced: true },
  bill: { label: 'Bill', priced: true },
  receipt: { label: 'Receipt', priced: true },
  quote: { label: 'Quote', priced: true },
  proforma: { label: 'Pro forma invoice', priced: true },
  'credit-note': { label: 'Credit note', priced: true },
  'purchase-order': { label: 'Purchase order', priced: true },
  'expense-report': { label: 'Expense report', priced: true },
  'packing-slip': { label: 'Packing slip', priced: false },
};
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
          <label>Title <input type="text" data-doc-title placeholder="Custom title (blank uses template name)"></label>
          <label>Number <input type="text" data-identifier value="001"></label>
          <label>Date <input type="date" data-date></label>
          <span>
            <label>Currency <select data-currency><option>USD</option><option>EUR</option><option>GBP</option><option>CAD</option><option>AUD</option><option>JPY</option><option>INR</option><option>CHF</option></select></label>
            <label>Paper <select data-paper><option>Letter</option><option>A4</option><option>Legal</option></select></label>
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
              <label>Discount % <input type="number" data-discount value="0" min="0" max="100"></label>
              <label>Tax % <input type="number" data-tax value="0" min="0" max="100"></label>
            </div>
            <p class="hint">Use the row buttons to duplicate, move, or delete an item. Discount applies before tax.</p>
          </div>
        </div>
        <div class="editor-group"><strong>Branding</strong>
          <div>
            <label>Header text <input type="text" data-header-text placeholder="Shown under the title"></label>
            <label>Header logo image <input type="file" accept="${PICTURES}" data-logo-image></label>
            <label>Watermark image <input type="file" accept="${PICTURES}" data-watermark-image></label>
            <label>Watermark text <input type="text" data-watermark-text placeholder="DRAFT"></label>
            <label>Watermark opacity % <input type="number" data-watermark-opacity value="10" min="0" max="100"></label>
            <label>Footer text <input type="text" data-footer-text placeholder="Shown on every page"></label>
            <label>Accent color <input type="color" data-accent value="#2f5d3a"></label>
          </div>
        </div>
        <div class="editor-group"><strong>Recurring pack</strong>
          <div>
            <div class="widget-controls">
              <label>Start month <input type="month" data-start-month></label>
              <label>Months <input type="number" data-months value="6" min="1" max="60"></label>
              <label>Number prefix <input type="text" data-prefix value="INV"></label>
              <button type="button" class="button secondary-button" data-export-pack>Generate monthly pack (ZIP)</button>
            </div>
            <p class="hint">One document per month with sequential numbers like INV-2026-01.</p>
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
          <p class="hint">Spec files include every field and line item, but not logo or watermark images.</p>
        </div>
      </aside>
    </div>
    <div class="create-dialog document-create-dialog" data-create-dialog hidden>
      <div class="create-panel" role="dialog" aria-label="Create new document">
        <div class="create-head"><strong>New document</strong><button type="button" class="icon-button" data-create-close aria-label="Close">✕</button></div>
        <div class="create-body"><div>
          <div class="create-tabs" role="tablist">
            <button type="button" role="tab" data-create-tab="templates" aria-pressed="true">Templates</button>
            <button type="button" role="tab" data-create-tab="custom" aria-pressed="false">Custom</button>
          </div>
          <div class="create-presets" data-create-presets></div>
          <p class="hint" data-create-summary></p>
        </div>
        <div>
          <label>Template <select data-create-template>${Object.entries(TEMPLATES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label>
          <label>Title <input type="text" data-create-title placeholder="Blank uses the template name"></label>
          <label>Number <input type="text" data-create-id value="001"></label>
          <label>Currency <select data-create-currency><option>USD</option><option>EUR</option><option>GBP</option><option>CAD</option><option>AUD</option><option>JPY</option><option>INR</option><option>CHF</option></select></label>
          <label>Paper <select data-create-paper><option>Letter</option><option>A4</option><option>Legal</option></select></label>
          <label class="switch"><input type="checkbox" data-create-landscape><span></span> Landscape</label>
          <label class="switch"><input type="checkbox" data-create-sample checked><span></span> Prefill sample content</label>
          <p class="hint">Creating replaces the current document. Undo brings it back.</p>
          <button type="button" class="button button-primary" data-create-go>Create document</button>
        </div></div>
      </div>
    </div>
  </div>`;
  const $ = sel => host.querySelector(sel);
  const status = host.querySelector('[role=status]');
  const say = text => { status.textContent = text; };
  const links = fileLinks();
  let items = [{ description: 'Example item', qty: '1', price: '25.00' }];
  $('[data-date]').value = new Date().toISOString().slice(0, 10);
  $('[data-start-month]').value = new Date().toISOString().slice(0, 7);
  const moneyFmt = () => new Intl.NumberFormat('en-US', { style: 'currency', currency: $('[data-currency]').value });
  const totals = () => {
    const subtotal = items.reduce((sum, it) => sum + (Number(it.qty) || 0) * (Number(it.price) || 0), 0);
    const discountPct = Math.min(100, Math.max(0, Number($('[data-discount]').value) || 0));
    const taxPct = Math.max(0, Number($('[data-tax]').value) || 0);
    const taxed = subtotal * (1 - discountPct / 100);
    const total = taxed * (1 + taxPct / 100);
    return { subtotal, discounted: subtotal - taxed, tax: total - taxed, total, discountPct, taxPct };
  };
  const collectSpec = () => ({
    template: $('[data-template]').value, docTitle: $('[data-doc-title]').value,
    identifier: $('[data-identifier]').value, date: $('[data-date]').value,
    currency: $('[data-currency]').value, paper: $('[data-paper]').value, landscape: $('[data-landscape]').checked,
    sender: $('[data-sender]').value, recipient: $('[data-recipient]').value,
    items: items.map(it => ({ ...it })), discount: $('[data-discount]').value, tax: $('[data-tax]').value, notes: $('[data-notes]').value,
    headerText: $('[data-header-text]').value, watermarkText: $('[data-watermark-text]').value,
    watermarkOpacity: $('[data-watermark-opacity]').value, footerText: $('[data-footer-text]').value,
    accent: $('[data-accent]').value,
  });
  const applySpec = spec => {
    if (!spec || typeof spec !== 'object') throw new Error('bad spec');
    if (spec.template && TEMPLATES[spec.template]) $('[data-template]').value = spec.template;
    $('[data-doc-title]').value = spec.docTitle || '';
    $('[data-identifier]').value = spec.identifier || '001';
    if (spec.date) $('[data-date]').value = spec.date;
    if (spec.currency) $('[data-currency]').value = spec.currency;
    if (spec.paper) $('[data-paper]').value = spec.paper;
    $('[data-landscape]').checked = !!spec.landscape;
    $('[data-sender]').value = spec.sender || '';
    $('[data-recipient]').value = spec.recipient || '';
    if (Array.isArray(spec.items) && spec.items.length) items = spec.items.map(it => ({ description: String(it.description || ''), qty: String(it.qty ?? '1'), price: String(it.price ?? '0.00') }));
    $('[data-discount]').value = spec.discount ?? 0;
    $('[data-tax]').value = spec.tax ?? 0;
    $('[data-notes]').value = spec.notes || '';
    $('[data-header-text]').value = spec.headerText || '';
    $('[data-watermark-text]').value = spec.watermarkText || '';
    $('[data-watermark-opacity]').value = spec.watermarkOpacity ?? 10;
    $('[data-footer-text]').value = spec.footerText || '';
    if (spec.accent) $('[data-accent]').value = spec.accent;
    renderItems();
    autosave.schedule();
  };
  let past = [], future = [];
  const snap = () => JSON.parse(JSON.stringify(collectSpec()));
  const autosave = makeAutosaver('autosave-document', {
    host, say,
    capture: collectSpec,
    title: ({ docTitle, template, identifier }) => docTitle?.trim() || `${TEMPLATES[template]?.label || 'Document'} ${identifier || ''}`,
    restore(spec) {
      applySpec(spec);
      past = [];
      future = [];
      syncHistBtns();
      say('Restored your autosaved document.');
    },
  });
  const syncHistBtns = () => { $('[data-undo-btn]').disabled = !past.length; $('[data-redo-btn]').disabled = !future.length; };
  const pushHistory = (label, preSnap = null) => {
    past.push({ label, snap: preSnap || snap() });
    if (past.length > 25) past.shift();
    future = [];
    syncHistBtns();
  };
  const undo = () => {
    if (!past.length) { say('Nothing to undo.'); return; }
    const prev = past.pop();
    future.push({ label: prev.label, snap: snap() });
    applySpec(prev.snap);
    syncHistBtns();
    say('Undo: ' + prev.label);
  };
  const redo = () => {
    if (!future.length) { say('Nothing to redo.'); return; }
    const nxt = future.pop();
    past.push({ label: nxt.label, snap: snap() });
    applySpec(nxt.snap);
    syncHistBtns();
    say('Redo: ' + nxt.label);
  };
  let pendingSnap = null;
  host.addEventListener('focusin', event => {
    if (!pendingSnap && event.target.closest?.('input,select,textarea')) pendingSnap = snap();
  });
  host.addEventListener('change', event => {
    if (pendingSnap && host.contains(event.target)) {
      pushHistory('Edit document', pendingSnap);
      pendingSnap = null;
    }
  });
  const updateTotals = () => {
    const priced = TEMPLATES[$('[data-template]').value].priced;
    const t = totals();
    const m = moneyFmt();
    $('[data-totals]').textContent = priced ? `Subtotal ${m.format(t.subtotal)} · Discount ${m.format(t.discounted)} · Tax ${m.format(t.tax)} · Total ${m.format(t.total)}` : `${items.length} lines to pack`;
    const panel = $('[data-totals-panel]');
    if (panel) {
      panel.innerHTML = priced
        ? `<div><span>Subtotal</span><strong>${m.format(t.subtotal)}</strong></div><div><span>Discount (${t.discountPct}%)</span><strong>− ${m.format(t.discounted)}</strong></div><div><span>Tax (${t.taxPct}%)</span><strong>${m.format(t.tax)}</strong></div><div><span>Total</span><strong>${m.format(t.total)}</strong></div>`
        : `<div>${items.length} lines to pack (no prices on a packing slip)</div>`;
    }
    const tplLabel = TEMPLATES[$('[data-template]').value].label;
    $('[data-doc-summary]').textContent = `${tplLabel} · ${items.length} item${items.length === 1 ? '' : 's'}${priced ? ` · Total ${m.format(t.total)}` : ''} · ${$('[data-paper]').value}${$('[data-landscape]').checked ? ' landscape' : ''}`;
    items.forEach((it, i) => {
      const span = host.querySelector(`[data-item-amount="${i}"]`);
      if (span) span.textContent = m.format((Number(it.qty) || 0) * (Number(it.price) || 0));
    });
  };
  const renderItems = () => {
    const priced = TEMPLATES[$('[data-template]').value].priced;
    $('[data-items]').innerHTML = items.map((it, i) => `<div class="item-row" data-item-row="${i}">
      <input type="text" data-item-desc="${i}" value="${esc(it.description)}" placeholder="Description" aria-label="Description">
      <input type="number" data-item-qty="${i}" value="${esc(it.qty)}" min="0" step="any" aria-label="Quantity">
      ${priced ? `<input type="number" data-item-price="${i}" value="${esc(it.price)}" min="0" step="any" aria-label="Unit price"><span data-item-amount="${i}">${moneyFmt().format((Number(it.qty) || 0) * (Number(it.price) || 0))}</span>` : '<span>—</span><span>—</span>'}
      <span class="item-btns">
        <button type="button" class="icon-button" data-item-up="${i}" title="Move up" aria-label="Move item up">↑</button>
        <button type="button" class="icon-button" data-item-down="${i}" title="Move down" aria-label="Move item down">↓</button>
        <button type="button" class="icon-button" data-item-dup="${i}" title="Duplicate item" aria-label="Duplicate item">⧉</button>
        <button type="button" class="icon-button" data-item-del="${i}" title="Remove item" aria-label="Remove item">✕</button>
      </span>
    </div>`).join('');
    updateTotals();
    host.querySelectorAll('[data-item-desc]').forEach(inp => inp.addEventListener('input', () => { items[Number(inp.dataset.itemDesc)].description = inp.value; }));
    host.querySelectorAll('[data-item-qty]').forEach(inp => inp.addEventListener('input', () => { items[Number(inp.dataset.itemQty)].qty = inp.value; updateTotals(); }));
    host.querySelectorAll('[data-item-price]').forEach(inp => inp.addEventListener('input', () => { items[Number(inp.dataset.itemPrice)].price = inp.value; updateTotals(); }));
    host.querySelectorAll('[data-item-del]').forEach(btn => btn.addEventListener('click', () => {
      pushHistory('Remove item');
      items.splice(Number(btn.dataset.itemDel), 1);
      if (!items.length) items = [{ description: '', qty: '1', price: '0.00' }];
      renderItems();
    }));
    host.querySelectorAll('[data-item-dup]').forEach(btn => btn.addEventListener('click', () => {
      pushHistory('Duplicate item');
      const i = Number(btn.dataset.itemDup);
      items.splice(i + 1, 0, { ...items[i] });
      renderItems();
    }));
    const moveItem = (btn, dir) => {
      const i = Number(dir > 0 ? btn.dataset.itemDown : btn.dataset.itemUp);
      const j = i + dir;
      if (j < 0 || j >= items.length) return;
      pushHistory('Reorder item');
      [items[i], items[j]] = [items[j], items[i]];
      renderItems();
    };
    host.querySelectorAll('[data-item-up]').forEach(btn => btn.addEventListener('click', () => moveItem(btn, -1)));
    host.querySelectorAll('[data-item-down]').forEach(btn => btn.addEventListener('click', () => moveItem(btn, 1)));
  };
  $('[data-add-item]').addEventListener('click', () => { pushHistory('Add item'); items.push({ description: '', qty: '1', price: '0.00' }); renderItems(); });
  $('[data-template]').addEventListener('change', renderItems);
  $('[data-currency]').addEventListener('change', renderItems);
  $('[data-discount]').addEventListener('input', updateTotals);
  $('[data-tax]').addEventListener('input', updateTotals);
  $('[data-paper]').addEventListener('change', updateTotals);
  $('[data-landscape]').addEventListener('change', updateTotals);
  for (const input of [$('[data-logo-image]'), $('[data-watermark-image]')]) onFiles(input, () => {}, { keep: true });
  // A PDF holds PNG and JPEG pictures. Photos in HEIC become a JPEG, which is much smaller; every other format a PNG.
  const pdfPicture = async file => {
    const format = await contentFormat(file);
    const type = { PNG: 'image/png', JPEG: 'image/jpeg' }[format];
    if (type) return file.type === type ? file : new File([file], file.name, { type });
    const bitmap = await pictureOf(file, { side: 1200 });
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    const made = format === 'HEIC' ? 'image/jpeg' : 'image/png';
    if (made === 'image/jpeg') { context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); }
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    return new File([await new Promise(resolve => canvas.toBlob(resolve, made, 0.92))], file.name, { type: made });
  };
  const pdfPictures = new WeakMap(); // by chosen file, because a large photo takes seconds
  const brandPicture = async input => {
    const [file] = input.files;
    if (!file) return [];
    if (!pdfPictures.has(file)) pdfPictures.set(file, pdfPicture(file));
    return [await pdfPictures.get(file)];
  };
  const brand = async () => brandFrom({
    logoImage: await brandPicture($('[data-logo-image]')),
    watermarkImage: await brandPicture($('[data-watermark-image]')),
    watermarkText: $('[data-watermark-text]').value,
    watermarkOpacity: $('[data-watermark-opacity]').value,
    footerText: $('[data-footer-text]').value,
    accent: $('[data-accent]').value,
  });
  const buildBlocks = (titleText, identifier, dateValue, pricedOnly) => {
    const tpl = TEMPLATES[$('[data-template]').value];
    const priced = pricedOnly ?? tpl.priced;
    const m = moneyFmt();
    const t = totals();
    const rows = items.map(it => priced
      ? [it.description, Number(it.qty) || 0, m.format(Number(it.price) || 0), m.format((Number(it.qty) || 0) * (Number(it.price) || 0))]
      : [it.description, Number(it.qty) || 0]);
    const table = {
      type: 'table',
      headers: priced ? ['Item', 'Qty', 'Unit amount', 'Amount'] : ['Item', 'Qty'],
      rows,
      widths: priced ? [0.47, 0.1, 0.21, 0.22] : [0.8, 0.2],
    };
    const sender = $('[data-sender]').value.trim();
    const recipient = $('[data-recipient]').value.trim();
    const notes = $('[data-notes]').value.trim();
    const headerText = $('[data-header-text]').value.trim();
    return {
      titleText,
      blocks: [
        { text: titleText, type: 'heading', size: 30 },
        { text: [identifier && '#' + identifier, dateValue].filter(Boolean).join(' · '), type: 'muted' },
        ...(headerText ? [{ text: headerText, type: 'muted' }] : []),
        ...(sender ? [{ type: 'heading', text: 'From', size: 13 }, { text: sender }] : []),
        ...(recipient ? [{ type: 'heading', text: 'To', size: 13 }, { text: recipient }] : []),
        table,
        ...(priced ? [
          { text: `Subtotal  ${m.format(t.subtotal)}\nDiscount  ${m.format(t.discounted)}\nTax  ${m.format(t.tax)}` },
          { type: 'heading', text: `Total  ${m.format(t.total)}`, size: 16 },
        ] : []),
        ...(notes ? [{ type: 'heading', text: 'Notes', size: 13 }, { text: notes }] : []),
      ],
    };
  };
  const validateItems = priced => {
    if (!items.length) throw new Error('Add at least one line item.');
    for (const it of items) {
      if (!it.description.trim()) throw new Error('Every item needs a description.');
      if (!Number.isFinite(Number(it.qty)) || Number(it.qty) < 0) throw new Error('Quantities must be nonnegative numbers.');
      if (priced && (!Number.isFinite(Number(it.price)) || Number(it.price) < 0)) throw new Error('Unit prices must be nonnegative numbers.');
    }
  };
  const showDownload = (blob, name) => {
    const link = links.link(blob, name);
    link.className = 'button primary-button';
    link.textContent = 'Download ' + name;
    const holder = $('[data-export-link]');
    holder.innerHTML = '';
    holder.append(link);
    // The save-spec group lives in the closed Document & branding modal, so
    // mirror the link next to the visible Generate PDF button.
    const visible = $('[data-export-result]');
    if (visible) { visible.innerHTML = ''; visible.append(link.cloneNode(true)); }
  };
  const buildCurrentPdf = async (identifierOverride = null, dateOverride = null) => {
    const tpl = TEMPLATES[$('[data-template]').value];
    const custom = $('[data-doc-title]').value.trim();
    const titleText = custom || tpl.label;
    validateItems(tpl.priced);
    const { blocks } = buildBlocks(titleText, identifierOverride ?? $('[data-identifier]').value.trim(), dateOverride ?? $('[data-date]').value, tpl.priced);
    let note = '';
    const pdf = await documentPDF(blocks, {
      title: titleText,
      paper: $('[data-paper]').value,
      landscape: $('[data-landscape]').checked,
      brand: await brand(),
      warn: message => { note = message; },
    });
    return { pdf, titleText, note };
  };
  const doGenerate = async () => {
    say('Generating the PDF…');
    try {
      const { pdf, titleText, note } = await buildCurrentPdf();
      const slug = titleText.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'document';
      showDownload(new Blob([pdf], { type: 'application/pdf' }), slug + '.pdf');
      say(['Generated ' + titleText + ' PDF.', note].filter(Boolean).join(' '));
    } catch (error) { say('Could not generate: ' + (error.message || error)); }
  };
  $('[data-generate]').addEventListener('click', doGenerate);
  $('[data-export-pack]').addEventListener('click', async () => {
    say('Generating the PDFs…');
    try {
      validateItems(TEMPLATES[$('[data-template]').value].priced);
      const startMonth = $('[data-start-month]').value || new Date().toISOString().slice(0, 7);
      const count = Math.min(60, Math.max(1, Number($('[data-months]').value) || 1));
      const prefix = ($('[data-prefix]').value.trim() || 'INV').toUpperCase();
      const [startYear, startMo] = startMonth.split('-').map(Number);
      const brandObj = await brand();
      const files = [];
      let note = '';
      for (let i = 0; i < count; i++) {
        const d = new Date(startYear, startMo - 1 + i, 1);
        const label = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const identifier = `${prefix}-${label}`;
        const dateStr = `${label}-01`;
        const savedItems = items;
        const tpl = TEMPLATES[$('[data-template]').value];
        const custom = $('[data-doc-title]').value.trim();
        const titleText = custom || tpl.label;
        const { blocks } = buildBlocks(titleText, identifier, dateStr, tpl.priced);
        const pdf = await documentPDF(blocks, { title: titleText, paper: $('[data-paper]').value, landscape: $('[data-landscape]').checked, brand: brandObj, warn: message => { note = message; } });
        void savedItems;
        files.push({ name: identifier.toLowerCase() + '.pdf', blob: new Blob([pdf], { type: 'application/pdf' }) });
      }
      const packed = await packageFiles(files, 'document-pack');
      showDownload(packed.blob, packed.name);
      say([`Generated ${count} monthly documents packed as ${packed.name}.`, note].filter(Boolean).join(' '));
    } catch (error) { say('Pack failed: ' + (error.message || error)); }
  });
  const renderPreviewPdf = async () => {
    const info = $('[data-preview-info]');
    info.textContent = 'Rendering PDF…';
    try {
      const { pdf, note } = await buildCurrentPdf();
      const [{ getDocument, GlobalWorkerOptions }, { default: workerUrl }] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ]);
      GlobalWorkerOptions.workerSrc = workerUrl;
      const doc = await getDocument({ data: pdf.slice(), standardFontDataUrl: '/pdf-assets/standard_fonts/' }).promise;
      const page = await doc.getPage(1);
      const canvas = $('[data-preview-canvas]');
      const viewport = page.getViewport({ scale: 640 / page.getViewport({ scale: 1 }).width });
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      page.cleanup();
      canvas.hidden = false;
      info.textContent = `Page 1 of ${doc.numPages} · ${(pdf.byteLength / 1024).toFixed(0)} KB · ${$('[data-paper]').value}${$('[data-landscape]').checked ? ' landscape' : ''}`;
      say(['Preview rendered.', note].filter(Boolean).join(' '));
    } catch (error) {
      info.textContent = 'Preview failed: ' + (error.message || error).toString().slice(0, 120);
    }
  };
  $('[data-preview]').addEventListener('click', renderPreviewPdf);
  $('[data-save-spec]').addEventListener('click', () => { say(save('document-studio-spec', collectSpec()) ? 'Document saved in this browser profile.' : 'The document was not saved. ' + saveProblem()); });
  $('[data-load-spec]').addEventListener('click', () => {
    const spec = load('document-studio-spec', null);
    if (!spec) { say('No saved document in this profile yet.'); return; }
    autosave.startNew();
    pushHistory('Load saved document');
    applySpec(spec);
    say('Saved document loaded.');
  });
  $('[data-export-spec]').addEventListener('click', () => {
    showDownload(new Blob([JSON.stringify(collectSpec(), null, 2)], { type: 'application/json' }), 'document-spec.json');
    say('Spec downloaded. Logo and watermark images are not included in the spec file.');
  });
  onFiles($('[data-open-spec]'), async ([file]) => {
    try {
      const spec = JSON.parse(await file.text());
      if (!spec || typeof spec !== 'object') throw new Error('bad spec');
      autosave.startNew();
      pushHistory('Open spec');
      applySpec(spec);
      say('Spec loaded from ' + file.name + '.');
    } catch { say('Could not read that spec file.'); }
  });
  $('[data-undo-btn]').addEventListener('click', undo);
  $('[data-redo-btn]').addEventListener('click', redo);
  const dialog = $('[data-create-dialog]');
  const renderPresets = () => {
    const grid = $('[data-create-presets]');
    const tmpl = $('[data-create-template]').value;
    grid.innerHTML = Object.entries(TEMPLATES).map(([key, v]) => `<button type="button" class="create-preset ${tmpl === key ? 'is-active' : ''}" data-template-preset="${key}"><span class="preset-glyph">${v.priced ? '▭' : '▯'}</span><strong>${v.label}</strong><small>${v.priced ? 'Priced lines and totals' : 'Quantities only'}</small></button>`).join('');
    grid.querySelectorAll('[data-template-preset]').forEach(btn => btn.addEventListener('click', () => {
      $('[data-create-template]').value = btn.dataset.templatePreset;
      renderPresets(); updateCreateSummary();
    }));
  };
  const updateCreateSummary = () => {
    const tmpl = $('[data-create-template]').value;
    $('[data-create-summary]').textContent = `${TEMPLATES[tmpl].label} · ${$('[data-create-paper]').value}${$('[data-create-landscape]').checked ? ' landscape' : ''} · ${$('[data-create-currency]').value}`;
  };
  const createDialog = makeDialog(dialog, { closer: '[data-create-close]', first: '[data-create-title]' });
  const openCreateDialog = () => { renderPresets(); updateCreateSummary(); createDialog.open(); };
  const closeCreateDialog = createDialog.close;
  $('[data-create-open]').addEventListener('click', openCreateDialog);
  host.querySelectorAll('[data-create-tab]').forEach(btn => btn.addEventListener('click', () => {
    host.querySelectorAll('[data-create-tab]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
    $('[data-create-presets]').style.display = btn.dataset.createTab === 'custom' ? 'none' : '';
  }));
  $('[data-create-template]').addEventListener('change', () => { renderPresets(); updateCreateSummary(); });
  $('[data-create-paper]').addEventListener('change', updateCreateSummary);
  $('[data-create-currency]').addEventListener('change', updateCreateSummary);
  $('[data-create-landscape]').addEventListener('change', updateCreateSummary);
  $('[data-create-go]').addEventListener('click', () => {
    const tmpl = $('[data-create-template]').value;
    const sample = $('[data-create-sample]').checked;
    autosave.startNew();
    pushHistory('New document');
    $('[data-template]').value = tmpl;
    $('[data-doc-title]').value = $('[data-create-title]').value.trim();
    $('[data-identifier]').value = $('[data-create-id]').value.trim() || '001';
    $('[data-currency]').value = $('[data-create-currency]').value;
    $('[data-paper]').value = $('[data-create-paper]').value;
    $('[data-landscape]').checked = $('[data-create-landscape]').checked;
    $('[data-date]').value = new Date().toISOString().slice(0, 10);
    if (sample) {
      $('[data-sender]').value = 'Your Studio\n123 Main Street\nSpringfield';
      $('[data-recipient]').value = 'Example Client\n456 Oak Avenue\nSpringfield';
      items = [
        { description: 'Design services', qty: '1', price: '500.00' },
        { description: 'Hosting (monthly)', qty: '2', price: '25.00' },
      ];
      $('[data-notes]').value = 'Payment due within 14 days. Thank you.';
    } else {
      $('[data-sender]').value = '';
      $('[data-recipient]').value = '';
      items = [{ description: '', qty: '1', price: '0.00' }];
      $('[data-notes]').value = '';
    }
    $('[data-discount]').value = 0;
    $('[data-tax]').value = 0;
    renderItems();
    closeCreateDialog();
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
  const openDockModal = makeDialog(dockModal, { closer: '[data-dock-close]' }).open;
  const runMenuAction = act => {
    if (act === 'doc-settings') openDockModal();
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
        pushHistory('Switch template');
        $('[data-template]').value = key;
        renderItems();
        say('Template: ' + TEMPLATES[key].label + '.');
      }
    }
    else if (act === 'generate') doGenerate();
    else if (act === 'preview') renderPreviewPdf();
    else if (act === 'pack') $('[data-export-pack]')?.click();
    else if (act === 'shortcuts') say(shortcuts.text() + ' Text fields keep their own undo while you type. Row buttons duplicate, move, and delete items.');
    else if (act === 'about') say('Document Studio: invoices, bills, receipts, quotes, and more with live totals, branding, PDF preview, recurring packs, and spec save/load, entirely in your browser.');
  };
  bindMenus($('[data-menubar]'), runMenuAction);
  syncHistBtns();
  renderItems();
  autosave.restore();
  return () => { autosave.close(); shortcuts.dispose(); links.clear(); };
}
