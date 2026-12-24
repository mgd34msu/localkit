// PDF Studio: full page workspace in the house editor chrome. Create a blank
// document or open a PDF, organize pages from a thumbnail rail (drag to
// reorder, multi-select, rotate, duplicate, delete), annotate the page with
// text, freehand ink, highlight, shapes, and image stamps, crop visually or
// numerically, stamp watermarks/headers/footers/page numbers on every page,
// edit metadata, then export, extract pages, or split to a ZIP of PDFs.
// Rendering uses the bundled pdf.js; assembly uses pdf-lib. Undo history
// covers page operations and annotation edits.
import { icon } from './icons.js';
import { packageFiles } from './tools/files.js';
import { canvasFile, contentOf, makeAutosaver, sameContent, watchedCanvas } from './autosave.js';
import { pictureOf, PICTURES } from './shared/pictures.js';
import { bindMenus, bindShortcuts, fileLinks, fileOpener, makeDialog, onFiles, undoKeys } from './shared/studio.js';
import { assemblePdf, assemblyNote, documentInfo, drawFormValues, drawOnView, openPdf, pageView, pdfSource, removeUnused } from './shared/pdf-pages.js';
const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return watchedCanvas(c); };
const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
const MENUS = [
  ['File', [['New document…', 'create'], ['Open PDF…', 'open'], ['Merge another PDF…', 'merge'], ['Add blank page', 'add-blank'], ['Document settings…', 'doc-settings'], ['Export PDF', 'export'], ['Export selected pages', 'extract'], ['Split to separate PDFs (ZIP)', 'split']]],
  ['Edit', [['Undo', 'undo'], ['Redo', 'redo'], ['Clear page annotations', 'clear-anno']]],
  ['Page', [['Duplicate page', 'dup'], ['Delete page', 'del'], ['Rotate left', 'rotl'], ['Rotate right', 'rotr'], ['Move earlier', 'left'], ['Move later', 'right'], ['Select all pages', 'sel-all'], ['Deselect', 'sel-none']]],
  ['Annotate', [['Select tool', 'tool:select'], ['Hand tool', 'tool:hand'], ['Text annotation', 'tool:text'], ['Freehand draw', 'tool:draw'], ['Highlight', 'tool:highlight'], ['Rectangle', 'tool:rect'], ['Ellipse', 'tool:ellipse'], ['Line', 'tool:line'], ['Image stamp', 'tool:image'], ['Crop tool', 'tool:crop']]],
  ['View', [['Zoom to fit', 'zoom-fit'], ['Zoom 100%', 'zoom-100'], ['Zoom 200%', 'zoom-200']]],
  ['Help', [['Keyboard shortcuts', 'shortcuts'], ['About PDF Studio', 'about']]],
];

export function mountPdfStudio(host) {
  host.innerHTML = `<div class="widget-panel pdf-studio pdf-editor">
    <div class="editor-menubar" data-menubar>
      ${MENUS.map(([name, items]) => `<div class="menu"><button type="button" data-menu="${name}" aria-haspopup="true">${name}</button><div class="menu-list" hidden>${items.map(([label, act]) => `<button type="button" data-menu-action="${act}">${label}</button>`).join('')}</div></div>`).join('')}
      <span class="spacer"></span>
      <button type="button" class="button primary-button" data-export disabled>Export PDF</button>
    </div>
    <div class="editor-contextbar" data-contextbar>
      <button type="button" class="button secondary-button" data-page-prev aria-label="Previous page">‹</button>
      <label style="margin:0;white-space:nowrap;display:inline-flex;align-items:center;gap:6px">Page <input type="number" data-page-jump value="1" min="1" style="width:64px"> <span data-page-count class="muted">of 0</span></label>
      <button type="button" class="button secondary-button" data-page-next aria-label="Next page">›</button>
      <span data-context-slot data-context-slot>          <div data-opt-pdf="text" hidden>
            <label>Text <input type="text" data-anno-text value="Note"></label>
            <label>Size <input type="number" data-anno-size value="18" min="6" max="200"></label>
            <label>Color <input type="color" data-anno-color value="#d92d20"></label>
            <p class="hint">Click the page to place the text. Drag it with the Select tool.</p>
          </div>
          <div data-opt-pdf="draw" hidden>
            <label>Pen color <input type="color" data-draw-color value="#d92d20"></label>
            <label>Pen size <input type="number" data-pen-size value="3" min="1" max="24"></label>
            <p class="hint">Drag on the page to draw freehand ink.</p>
          </div>
          <div data-opt-pdf="shape" hidden>
            <label>Stroke color <input type="color" data-shape-color value="#2563eb"></label>
            <label>Stroke width <input type="number" data-shape-size value="2" min="1" max="24"></label>
            <label class="switch"><input type="checkbox" data-shape-fill><span></span> Fill shape</label>
            <p class="hint">Drag on the page to draw. Rectangles and ellipses fill at 25% when Fill is on; hold Shift while dragging a rectangle or ellipse for a square or circle.</p>
          </div>
          <div data-opt-pdf="highlight" hidden>
            <label>Highlight opacity <input type="range" min="10" max="80" value="35" data-hl-opacity> <span data-hl-opacity-value>35%</span></label>
            <p class="hint">Drag a rectangle over the text to highlight it.</p>
          </div>
          <div data-opt-pdf="image" hidden>
            <label>Stamp image <input type="file" accept="${PICTURES}" data-stamp-file></label>
            <label>Stamp width (% of page) <input type="number" data-stamp-width value="33" min="5" max="100"></label>
            <p class="hint">Choose an image, then click the page to place it. Drag with the Select tool to move.</p>
          </div>
          <div data-opt-pdf="crop" hidden>
            <div class="widget-controls">
              <label>Top % <input type="number" data-crop-top value="0" min="0" max="90"></label>
              <label>Bottom % <input type="number" data-crop-bottom value="0" min="0" max="90"></label>
              <label>Left % <input type="number" data-crop-left value="0" min="0" max="90"></label>
              <label>Right % <input type="number" data-crop-right value="0" min="0" max="90"></label>
            </div>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-apply-cropbox disabled>Apply crop box</button>
              <button type="button" class="button secondary-button" data-clear-cropbox disabled>Clear crop</button>
            </div>
            <p class="hint">Drag on the page to crop visually, or type percentages and Apply. The crop box shows on the preview and applies on export.</p>
          </div>
          <div data-opt-pdf="select">
            <p class="hint">Select tool: drag text, image stamps, shapes, and highlights to move them. Pick a tool on the left to annotate.</p>
            <button type="button" class="button secondary-button" data-clear-anno disabled>Clear page annotations</button>
          </div>
          <div data-opt-pdf="hand" hidden>
            <p class="hint">Hand tool: drag the page view to pan when zoomed in.</p>
          </div>
      </span>
      <label style="margin:0;min-width:0;white-space:nowrap;display:inline-flex;align-items:center;gap:6px">Zoom <input type="range" min="10" max="400" value="100" data-zoom-slider aria-label="Zoom level" style="flex:0 1 170px;width:170px;min-width:60px"> <span data-zoom-pct>Fit</span></label>
      <button type="button" class="button secondary-button" data-zoom-fit>Fit</button>
      <button type="button" class="button secondary-button" data-zoom-actual>100%</button>
    </div>
    <p role="status">Open a PDF or create a new document to start.</p>
    <div class="pdf-studio-layout">
      <div class="editor-toolbar pdf-toolbar" role="toolbar" aria-label="Annotation tools">
        <button type="button" class="button button-ghost" data-pdf-tool="select" aria-pressed="true" title="Select / move annotations (V)">${icon('cursor', 20)}<span class="sr-only">Select</span></button>
        <button type="button" class="button button-ghost" data-pdf-tool="hand" aria-pressed="false" title="Hand tool: drag to pan (H)">${icon('hand', 20)}<span class="sr-only">Hand</span></button>
        <button type="button" class="button button-ghost" data-pdf-tool="text" aria-pressed="false" title="Text annotation (T)">${icon('text', 20)}<span class="sr-only">Text</span></button>
        <button type="button" class="button button-ghost" data-pdf-tool="draw" aria-pressed="false" title="Freehand draw (D)">${icon('draw', 20)}<span class="sr-only">Draw</span></button>
        <button type="button" class="button button-ghost" data-pdf-tool="highlight" aria-pressed="false" title="Highlight (R)">${icon('highlight', 20)}<span class="sr-only">Highlight</span></button>
        <button type="button" class="button button-ghost" data-pdf-tool="rect" aria-pressed="false" title="Rectangle (E)">${icon('rect', 20)}<span class="sr-only">Rect</span></button>
        <button type="button" class="button button-ghost" data-pdf-tool="ellipse" aria-pressed="false" title="Ellipse">${icon('ellipse', 20)}<span class="sr-only">Ellipse</span></button>
        <button type="button" class="button button-ghost" data-pdf-tool="line" aria-pressed="false" title="Line (L)">${icon('line', 20)}<span class="sr-only">Line</span></button>
        <button type="button" class="button button-ghost" data-pdf-tool="image" aria-pressed="false" title="Image stamp (I)">${icon('images', 20)}<span class="sr-only">Image</span></button>
        <button type="button" class="button button-ghost" data-pdf-tool="crop" aria-pressed="false" title="Crop tool: drag on the page (C)">${icon('crop', 20)}<span class="sr-only">Crop</span></button>
      </div>
      <div class="pdf-pages-rail">
        <div class="pdf-rail-head"><strong>Pages</strong><span class="muted" data-rail-count></span></div>
        <div class="widget-controls">
          <button type="button" class="button secondary-button" data-add-blank>Add blank</button>
          <button type="button" class="button secondary-button" data-page-op="dup" disabled>Duplicate</button>
          <button type="button" class="button secondary-button" data-page-op="del" disabled>Delete</button>
        </div>
        <div class="page-grid pdf-page-grid" data-page-grid></div>
        <p class="hint">Drag thumbnails to reorder. Click selects, Ctrl/Cmd-click adds, Shift-click selects a range.</p>
      </div>
      <div class="pdf-center-col">
        <div class="pdf-preview-wrap" data-preview-wrap hidden>
          <div class="pdf-rotor" data-rotor>
            <div class="pdf-inner" data-inner>
              <canvas data-preview></canvas>
              <canvas data-scribble class="scribble-layer"></canvas>
              <div data-annotations class="annotation-layer"></div>
              <div data-crop-box class="crop-box" hidden></div>
            </div>
          </div>
        </div>
        <p class="muted" data-page-info>No pages yet. Create a document or open a PDF.</p>
        </div>
      <div class="pdf-side">
        <div class="editor-group" style="margin-top:0"><strong>Page</strong>
          <p class="muted" data-page-panel-info>—</p>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-page-op="left" disabled>Move earlier</button>
            <button type="button" class="button secondary-button" data-page-op="right" disabled>Move later</button>
            <button type="button" class="button secondary-button" data-page-op="rotl" disabled>Rotate left</button>
            <button type="button" class="button secondary-button" data-page-op="rotr" disabled>Rotate right</button>
          </div>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-extract disabled>Export selected pages</button>
            <button type="button" class="button secondary-button" data-split disabled>Split to separate PDFs (ZIP)</button>
          </div>
          <span data-export-result></span>
          <p class="hint">Rotate, duplicate, and delete apply to every selected page in the rail.</p>
        </div>
        <div class="editor-group"><strong>Stamps on every page</strong>
          <label>Watermark text <input type="text" data-stamp-watermark placeholder="DRAFT"></label>
          <div class="widget-controls">
            <label>Color <input type="color" data-stamp-wm-color value="#9aa0a6"></label>
            <label>Opacity <input type="range" min="5" max="100" value="32" data-stamp-wm-opacity> <span data-stamp-wm-opacity-value>32%</span></label>
            <label>Size (% of page) <input type="number" data-stamp-wm-size value="14" min="2" max="60"></label>
          </div>
          <label>Header text <input type="text" data-stamp-header placeholder=""></label>
          <label>Footer text <input type="text" data-stamp-footer placeholder=""></label>
          <div class="widget-controls">
            <label>Header/footer size <input type="number" data-stamp-hf-size value="10" min="6" max="36"></label>
            <label>Align <select data-stamp-hf-align><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
          </div>
          <div class="widget-controls">
            <label class="switch"><input type="checkbox" data-stamp-numbers><span></span> Page numbers</label>
            <label>Format <select data-number-format><option value="plain">1</option><option value="of">1 of 12</option><option value="page">Page 1</option></select></label>
            <label>Start at <input type="number" data-stamp-num-start value="1" min="0" max="9999"></label>
            <label>Position <select data-stamp-num-pos><option value="br">Bottom right</option><option value="bc">Bottom center</option><option value="tr">Top right</option><option value="bl">Bottom left</option></select></label>
          </div>
        </div>
        <div class="editor-group"><strong>Metadata</strong>
          <label>Title <input type="text" data-meta-title></label>
          <label>Author <input type="text" data-meta-author></label>
          <label>Subject <input type="text" data-meta-subject></label>
          <label>Keywords <input type="text" data-meta-keywords></label>
          <button type="button" class="button secondary-button" data-apply-meta>Apply metadata</button>
        </div>
        <div class="editor-group"><strong>Document</strong>
          <label>Open PDF <input type="file" accept="application/pdf" data-open></label>
          <label>Merge another PDF <input type="file" accept="application/pdf" data-merge-file></label>
          <label>Export filename <input type="text" data-export-name value="edited-document.pdf"></label>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-add-blank2>Add blank page</button>
            <button type="button" class="button secondary-button" data-create-open>Create new…</button>
          </div>
          <span data-export-link></span>
        </div>
      </div>
    </div>
    <div class="create-dialog pdf-create-dialog" data-create-dialog hidden>
      <div class="create-panel" role="dialog" aria-label="Create new PDF document">
        <div class="create-head"><strong>Create new document</strong><button type="button" class="icon-button" data-create-close aria-label="Close">✕</button></div>
        <div class="create-body"><div>
          <div class="create-tabs" role="tablist">
            <button type="button" role="tab" data-create-tab="sizes" aria-pressed="true">Page sizes</button>
            <button type="button" role="tab" data-create-tab="custom" aria-pressed="false">Custom</button>
          </div>
          <div class="create-presets" data-create-presets></div>
          <p class="hint" data-create-summary></p>
        </div>
        <div>
          <label>Document name <input type="text" data-create-name value="Untitled document"></label>
          <label>Width (pt) <input type="number" data-create-w min="72" max="2880" step="1" value="612"></label>
          <label>Height (pt) <input type="number" data-create-h min="72" max="2880" step="1" value="792"></label>
          <label>Orientation <select data-create-orient><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
          <label>Blank pages <input type="number" data-create-pages min="1" max="100" step="1" value="1"></label>
          <p class="hint">Presets are standard paper sizes. Custom width and height are PDF points (72 pt = 1 inch): Letter is 8.5 × 11 in, A4 is 210 × 297 mm.</p>
          <button type="button" class="button button-primary" data-create-go>Create</button>
        </div></div>
      </div>
    </div>
  </div>`;
  const $ = sel => host.querySelector(sel);
  const status = host.querySelector('[role=status]');
  const say = text => { status.textContent = text; };
  const links = fileLinks();
  let pdfjsLib = null, srcDoc = null, lib = null, workDoc = null;
  let order = []; // {src: workDoc page index, rot, crop:{t,b,l,r}|null}
  let annotations = []; // per page: {texts, images, shapes, scribble}
  let selected = 0;
  let selectedSet = new Set();
  let annoTool = 'select';
  let pendingStamp = null;
  let dragState = null;
  let zoomFit = true, zoomScale = 1;
  let past = [], future = [];
  const blankAnno = () => ({ texts: [], images: [], shapes: [], scribble: null });
  const ensureAnno = idx => annotations[idx] || (annotations[idx] = blankAnno());
  const cloneCanvasCopy = c => { if (!c) return null; const n = mkCanvas(c.width, c.height); n.getContext('2d').drawImage(c, 0, 0); return sameContent(n, c); };
  const cloneAnno = a => ({
    texts: (a.texts || []).map(t => ({ ...t })),
    images: (a.images || []).map(im => ({ ...im })),
    shapes: (a.shapes || []).map(s => ({ ...s })),
    scribble: cloneCanvasCopy(a.scribble),
  });
  // The documents as the autosave stores them. A document that was changed gets a new object, so that it is stored again.
  const contents = new WeakMap(); // PDFDocument -> { bytes, saving }
  const saveDocument = doc => {
    const content = { bytes: null };
    content.saving = doc.save().then(bytes => content.bytes = bytes);
    contents.set(doc, content);
    return content.saving;
  };
  const storedDocument = content => ({
    size: content.bytes?.length || 0,
    blob: async () => new Blob([await content.saving], { type: 'application/pdf' }),
    now() { if (!content.bytes) throw new Error('This document is still being prepared.'); return { data: content.bytes, type: 'application/pdf' }; },
  });
  const PRINTED = ['[data-stamp-watermark]', '[data-stamp-header]', '[data-stamp-footer]', '[data-stamp-numbers]'];
  const FIELDS = ['[data-meta-title]', '[data-meta-author]', '[data-meta-subject]', '[data-meta-keywords]', '[data-export-name]', ...PRINTED, '[data-stamp-wm-color]', '[data-stamp-wm-opacity]', '[data-stamp-wm-size]', '[data-stamp-hf-size]', '[data-stamp-hf-align]', '[data-number-format]', '[data-stamp-num-start]', '[data-stamp-num-pos]'];
  const setField = (sel, value) => { const el = $(sel); if (el?.type === 'checkbox') el.checked = Boolean(value); else if (el) el.value = value; };
  let documentName = '';
  const autosave = makeAutosaver('autosave-pdf', {
    host, say,
    capture: file => workDoc ? {
      asSeen: true, name: documentName,
      source: file('src', contents.get(workDoc), storedDocument(contents.get(workDoc))),
      order: order.map(o => ({ src: o.src, rot: o.rot || 0, crop: o.crop ? { ...o.crop } : null })),
      annotations: order.map((_, i) => annotations[i] || blankAnno()).map(a => ({
        texts: a.texts.map(t => ({ ...t })), shapes: a.shapes.map(s => ({ ...s })),
        images: a.images.map(({ canvas, ...place }) => ({ ...place, blob: file('stamp', contentOf(canvas), canvasFile(canvas)) })),
        scribble: a.scribble ? file('scribble', contentOf(a.scribble), canvasFile(a.scribble)) : false,
      })),
      fields: Object.fromEntries(FIELDS.filter(sel => $(sel)).map(sel => [sel, $(sel).type === 'checkbox' ? $(sel).checked : $(sel).value])),
    } : null,
    title: ({ order: pages, name }) => pages?.length ? `${name || 'Document'}, ${pages.length} page${pages.length === 1 ? '' : 's'}` : '',
    async restore(state, session) {
      const own = ++opened;
      const over = () => session.stopped || own !== opened;
      if (workDoc) {
        workDoc = srcDoc = null;
        order = [];
        annotations = [];
        selected = 0;
        selectedSet = new Set();
        await refreshAll();
      }
      if (over() || !state.order?.length) return;
      const pictureIn = async name => {
        const blob = name && await session.file(name), bitmap = blob && await createImageBitmap(blob).catch(() => null);
        if (!bitmap) { gone++; return null; }
        const canvas = mkCanvas(bitmap.width, bitmap.height);
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        bitmap.close();
        session.link(contentOf(canvas), name);
        return canvas;
      };
      let gone = 0;
      const name = state.source || 'pdf-src', blob = await session.file(name);
      if (over()) return;
      if (!blob) { say('Your autosaved PDF is no longer stored. Open it again.'); return; }
      await ensureLibs();
      const bytes = new Uint8Array(await blob.arrayBuffer()), doc = await openPdf(bytes), shown = await openPreview(doc, bytes);
      const pages = [], annos = [];
      for (const [i, { src, rot, crop }] of state.order.entries()) {
        if (over()) return;
        if (!(src < doc.getPageCount())) continue;
        const page = doc.getPage(src), saved = state.annotations?.[i] || {};
        const anno = { ...blankAnno(), texts: saved.texts || [], shapes: saved.shapes || [] };
        for (const { blob: picture, ...place } of saved.images || []) {
          const canvas = await pictureIn(picture);
          if (canvas) anno.images.push({ ...place, canvas });
        }
        if (saved.scribble) anno.scribble = await pictureIn(saved.scribble);
        // Up to version 1.1.0 the points were those of the unturned, uncropped page. Keep everything where it was seen.
        if (!state.asSeen) {
          const factor = pageView(page).width / page.getWidth();
          for (const item of [...anno.texts, ...anno.shapes, ...anno.images]) {
            for (const key of ['x', 'y', 'w', 'h', 'x2', 'y2', 'size', 'width']) if (Number.isFinite(item[key])) item[key] *= factor;
          }
        }
        pages.push({ src, rot: rot || 0, crop: crop && cropFits(crop) ? { ...crop } : null });
        annos.push(anno);
      }
      if (over()) return;
      const content = { bytes, saving: Promise.resolve(bytes) };
      contents.set(doc, content);
      session.link(content, name);
      workDoc = doc;
      srcDoc = shown;
      order = pages;
      annotations = annos;
      documentName = state.name || '';
      selected = 0;
      selectedSet = new Set(order.length ? [0] : []);
      resetHistory();
      syncMetaInputs();
      for (const [sel, value] of Object.entries(state.fields || {})) setField(sel, value);
      $('[data-stamp-wm-opacity-value]').textContent = $('[data-stamp-wm-opacity]').value + '%';
      await refreshAll();
      if (!over()) say(`Restored your autosaved PDF.${gone ? ` ${gone} picture${gone === 1 ? ' is' : 's are'} no longer stored.` : ''}`);
    },
  });
  // Annotations are kept in points of the page as the preview shows it, before the page is turned or cropped here.
  const pageSize = idx => {
    const i = order[idx];
    if (!i || !workDoc) return { w: 612, h: 792 };
    const { width, height } = pageView(workDoc.getPage(i.src));
    return { w: width, h: height };
  };
  // Text and images that would reach below the page are moved up until they fit, here and in the file.
  const shownY = (item, pageHeight) => Math.min(item.y, pageHeight - (item.h ?? item.size));
  const cropFits = c => c.l + c.r < 100 && c.t + c.b < 100;
  const snap = () => ({
    workDoc, srcDoc,
    order: order.map(o => ({ ...o, crop: o.crop ? { ...o.crop } : null })),
    annotations: annotations.map(cloneAnno),
    selected, sel: [...selectedSet],
  });
  const restoreSnap = s => {
    ({ workDoc, srcDoc } = s);
    order = s.order.map(o => ({ ...o, crop: o.crop ? { ...o.crop } : null }));
    annotations = s.annotations.map(cloneAnno);
    selected = clampN(s.selected, 0, Math.max(0, order.length - 1));
    selectedSet = new Set(s.sel.filter(i => i >= 0 && i < order.length));
    if (!selectedSet.size && order.length) selectedSet.add(selected);
  };
  const syncHistBtns = () => {};
  const pushHistory = label => { past.push({ label, snap: snap() }); if (past.length > 25) past.shift(); future = []; syncHistBtns(); };
  const resetHistory = () => { past = []; future = []; pushHistory('Open document'); past = []; syncHistBtns(); };
  const undo = async () => { if (!past.length) return; const prev = past.pop(); future.push({ label: prev.label, snap: snap() }); restoreSnap(prev.snap); syncHistBtns(); await refreshAll(); say('Undo: ' + prev.label); };
  const redo = async () => { if (!future.length) return; const nxt = future.pop(); past.push({ label: nxt.label, snap: snap() }); restoreSnap(nxt.snap); syncHistBtns(); await refreshAll(); say('Redo: ' + nxt.label); };
  const renderPageTo = async (srcIndex, canvas, targetW, orderIndex = selected) => {
    if (!srcDoc) {
      const { w, h } = pageSize(orderIndex);
      canvas.width = targetW; canvas.height = Math.round(targetW * h / w);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#999'; ctx.font = '14px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('(blank page)', canvas.width / 2, canvas.height / 2);
      return;
    }
    const page = await srcDoc.getPage(srcIndex + 1);
    const vw = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: targetW / vw.width });
    const off = mkCanvas(Math.round(vp.width), Math.round(vp.height));
    await page.render({ canvasContext: off.getContext('2d'), viewport: vp }).promise;
    page.cleanup();
    canvas.width = off.width; canvas.height = off.height;
    canvas.getContext('2d').drawImage(off, 0, 0);
  };
  const syncZoomReadout = () => {
    const pct = $('[data-zoom-pct]');
    if (pct) pct.textContent = zoomFit ? 'Fit' : Math.round(zoomScale * 100) + '%';
    const sl = $('[data-zoom-slider]');
    if (sl && document.activeElement !== sl) sl.value = String(Math.round((zoomFit ? 1 : zoomScale) * 100));
  };
  const renderThumbs = async () => {
    const grid = $('[data-page-grid]');
    grid.innerHTML = '';
    if (!order.length) { grid.innerHTML = '<p class="muted">No pages. Open a PDF or create a document.</p>'; }
    for (let i = 0; i < order.length; i++) {
      const rot = order[i].rot % 360;
      const card = document.createElement('div');
      card.className = 'page-card' + (i === selected ? ' is-active' : '') + (selectedSet.has(i) && selectedSet.size > 1 ? ' is-multi' : '');
      card.dataset.page = i;
      card.draggable = true;
      card.title = 'Drag to reorder';
      const c = mkCanvas(150, 190);
      card.append(c);
      const label = document.createElement('small');
      label.textContent = 'Page ' + (i + 1) + (rot ? ` · ${rot}°` : '') + (order[i].crop ? ' · cropped' : '');
      card.append(label);
      card.addEventListener('click', event => selectPage(i, event));
      card.addEventListener('dragstart', event => { event.dataTransfer.setData('text/plain', String(i)); event.dataTransfer.effectAllowed = 'move'; });
      card.addEventListener('dragover', event => { event.preventDefault(); card.classList.add('is-drop'); });
      card.addEventListener('dragleave', () => card.classList.remove('is-drop'));
      card.addEventListener('drop', event => { event.preventDefault(); card.classList.remove('is-drop'); const from = Number(event.dataTransfer.getData('text/plain')); if (Number.isFinite(from) && from !== i) movePageTo(from, i); });
      grid.append(card);
      await renderPageTo(order[i].src, c, 150, i);
      if (rot === 90 || rot === 270) {
        const t = mkCanvas(c.height, c.width);
        const tctx = t.getContext('2d');
        tctx.translate(t.width / 2, t.height / 2);
        tctx.rotate(rot * Math.PI / 180);
        tctx.drawImage(c, -c.width / 2, -c.height / 2);
        c.width = t.width; c.height = t.height;
        c.getContext('2d').drawImage(t, 0, 0);
      } else if (rot === 180) {
        const t = mkCanvas(c.width, c.height);
        const tctx = t.getContext('2d');
        tctx.translate(c.width / 2, c.height / 2);
        tctx.rotate(Math.PI);
        tctx.drawImage(c, -c.width / 2, -c.height / 2);
        c.getContext('2d').clearRect(0, 0, c.width, c.height);
        c.getContext('2d').drawImage(t, 0, 0);
      }
    }
    const has = order.length > 0;
    $('[data-rail-count]').textContent = has ? `${order.length} page${order.length === 1 ? '' : 's'}${selectedSet.size > 1 ? ` · ${selectedSet.size} selected` : ''}` : '';
    host.querySelectorAll('[data-page-op]').forEach(b => b.disabled = !has);
    $('[data-extract]').disabled = !has;
    $('[data-split]').disabled = !has;
    $('[data-export]').disabled = !has;
    syncHistBtns();
  };
  const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };
  const updateCropOverlay = () => {
    const box = $('[data-crop-box]');
    const item = order[selected];
    const pv = $('[data-preview]');
    if (!item?.crop || !pv.width) { box.hidden = true; return; }
    const { w, h } = pageSize(selected);
    const dw = pv.width, dh = pv.height;
    box.hidden = false;
    box.style.left = (item.crop.l / 100 * w) * dw / w + 'px';
    box.style.top = (item.crop.t / 100 * h) * dh / h + 'px';
    box.style.width = ((100 - item.crop.l - item.crop.r) / 100 * dw) + 'px';
    box.style.height = ((100 - item.crop.t - item.crop.b) / 100 * dh) + 'px';
  };
  const drawAnnotationLayer = scale => {
    const layer = $('[data-annotations]');
    const anno = ensureAnno(selected);
    const { h: pageHeight } = pageSize(selected);
    layer.innerHTML = '';
    layer.style.width = '100%';
    layer.style.height = '100%';
    for (const t of anno.texts) {
      const el = document.createElement('div');
      el.className = 'anno-text';
      el.textContent = t.str;
      el.style.left = t.x * scale + 'px';
      el.style.top = shownY(t, pageHeight) * scale + 'px';
      el.style.fontSize = Math.max(8, t.size * scale) + 'px';
      el.style.color = t.color;
      el.dataset.kind = 'text';
      layer.append(el);
    }
    for (const im of anno.images) {
      const el = document.createElement('img');
      el.className = 'anno-img';
      el.src = im.canvas.toDataURL();
      el.style.left = im.x * scale + 'px';
      el.style.top = shownY(im, pageHeight) * scale + 'px';
      el.style.width = im.w * scale + 'px';
      el.style.height = im.h * scale + 'px';
      el.dataset.kind = 'image';
      layer.append(el);
    }
    for (const s of anno.shapes) {
      const el = document.createElement('div');
      el.className = 'shape-el';
      el.dataset.kind = 'shape';
      if (s.kind === 'line') {
        const len = Math.hypot(s.x2 - s.x, s.y2 - s.y);
        const ang = Math.atan2(s.y2 - s.y, s.x2 - s.x) * 180 / Math.PI;
        el.style.left = s.x * scale + 'px';
        el.style.top = s.y * scale + 'px';
        el.style.width = len * scale + 'px';
        el.style.height = '0';
        el.style.borderTop = `${Math.max(1, s.width * scale)}px solid ${s.color}`;
        el.style.transformOrigin = '0 0';
        el.style.transform = `rotate(${ang}deg)`;
        el.style.opacity = String(s.opacity ?? 1);
      } else {
        el.style.left = s.x * scale + 'px';
        el.style.top = s.y * scale + 'px';
        el.style.width = Math.max(1, s.w * scale) + 'px';
        el.style.height = Math.max(1, s.h * scale) + 'px';
        if (s.kind === 'ellipse') el.style.borderRadius = '50%';
        if (s.fillOnly) {
          el.style.background = rgba(s.color, s.opacity ?? 0.35);
          el.style.border = 'none';
        } else {
          el.style.border = `${Math.max(1, s.width * scale)}px solid ${s.color}`;
          if (s.fill) el.style.background = rgba(s.color, 0.25);
        }
      }
      layer.append(el);
    }
    layer.querySelectorAll('.anno-text,.anno-img,.shape-el').forEach(el => {
      el.addEventListener('pointerdown', event => {
        if (annoTool !== 'select') return;
        event.preventDefault();
        event.stopPropagation();
        const p = toPoints(event);
        const annoNow = ensureAnno(selected);
        const list = el.dataset.kind === 'text' ? annoNow.texts : el.dataset.kind === 'image' ? annoNow.images : annoNow.shapes;
        const idx = [...layer.children].filter(c => c.dataset.kind === el.dataset.kind).indexOf(el);
        const item = list[idx];
        if (!item) return;
        if (el.dataset.kind !== 'shape') item.y = shownY(item, pageHeight);
        dragState = { item, kind: el.dataset.kind, offX: p.x - item.x, offY: p.y - item.y, pushed: false };
        try { el.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
      });
    });
  };
  let previewQueue = Promise.resolve();
  const renderPreview = () => { previewQueue = previewQueue.then(runPreviewRender, runPreviewRender); return previewQueue; };
  const runPreviewRender = async () => {
    const wrap = $('[data-preview-wrap]');
    const info = $('[data-page-info]');
    if (!order.length) {
      wrap.hidden = true;
      info.textContent = 'No pages yet. Create a document or open a PDF.';
      $('[data-page-panel-info]').textContent = '—';
      $('[data-page-count]').textContent = 'of 0';
      $('[data-clear-anno]').disabled = true;
      syncZoomReadout();
      return;
    }
    wrap.hidden = false;
    const item = order[selected];
    const { w, h } = pageSize(selected);
    const availW = Math.max(220, wrap.clientWidth - 28);
    const fitSwapped = item.rot % 360 === 90 || item.rot % 360 === 270;
    const fitW = zoomFit ? (fitSwapped ? availW * w / h : availW) : w * zoomScale;
    const targetW = clampN(Math.round(fitW), 160, 2600);
    const pv = $('[data-preview]');
    await renderPageTo(item.src, pv, targetW, selected);
    const rot = item.rot % 360;
    const rotor = $('[data-rotor]');
    const inner = $('[data-inner]');
    const swapped = rot === 90 || rot === 270;
    rotor.style.width = (swapped ? pv.height : pv.width) + 'px';
    rotor.style.height = (swapped ? pv.width : pv.height) + 'px';
    inner.style.width = pv.width + 'px';
    inner.style.height = pv.height + 'px';
    inner.style.transform = `translate(-50%, -50%) rotate(${rot}deg)`;
    const scribble = $('[data-scribble]');
    scribble.width = pv.width; scribble.height = pv.height;
    scribble.style.width = '100%'; scribble.style.height = '100%';
    const anno = ensureAnno(selected);
    if (anno.scribble) {
      const sctx = scribble.getContext('2d');
      if (anno.scribble.width !== scribble.width || anno.scribble.height !== scribble.height) {
        const scaled = mkCanvas(scribble.width, scribble.height);
        scaled.getContext('2d').drawImage(anno.scribble, 0, 0, scribble.width, scribble.height);
        anno.scribble = scaled;
      }
      sctx.drawImage(anno.scribble, 0, 0);
    }
    drawAnnotationLayer(pv.width / w);
    updateCropOverlay();
    const multi = selectedSet.size > 1 ? ` · ${selectedSet.size} pages selected` : '';
    info.textContent = `Page ${selected + 1} of ${order.length} · ${Math.round(w)}×${Math.round(h)} pt` +
      (rot ? ` · rotated ${rot}°` : '') +
      (item.crop ? ` · cropped T${item.crop.t}% B${item.crop.b}% L${item.crop.l}% R${item.crop.r}%` : '') +
      ` · ${anno.texts.length} text, ${anno.images.length} image stamps, ${anno.shapes.length} shapes` + (anno.scribble ? ' · ink' : '') + multi;
    $('[data-page-panel-info]').textContent = `Page ${selected + 1} · ${Math.round(w)}×${Math.round(h)} pt${rot ? ` · ${rot}°` : ''}${item.crop ? ' · cropped' : ''}`;
    $('[data-page-count]').textContent = `of ${order.length}`;
    $('[data-page-jump]').value = selected + 1;
    $('[data-page-jump]').max = order.length;
    $('[data-clear-anno]').disabled = !(anno.texts.length || anno.images.length || anno.shapes.length || anno.scribble);
    $('[data-apply-cropbox]').disabled = false;
    $('[data-clear-cropbox]').disabled = !item.crop;
    if (item.crop) {
      $('[data-crop-top]').value = item.crop.t;
      $('[data-crop-bottom]').value = item.crop.b;
      $('[data-crop-left]').value = item.crop.l;
      $('[data-crop-right]').value = item.crop.r;
    }
    syncZoomReadout();
    autosave.schedule();
  };
  const refreshAll = async () => { await renderThumbs(); await renderPreview(); autosave.schedule(); };
  const selectPage = async (i, event) => {
    if (event?.shiftKey && selectedSet.size) {
      const a = Math.min(selected, i), b = Math.max(selected, i);
      for (let k = a; k <= b; k++) selectedSet.add(k);
    } else if ((event?.ctrlKey || event?.metaKey) && selectedSet.has(i)) {
      selectedSet.delete(i); selected = i; if (selectedSet.size) selected = selectedSet.has(i) ? i : [...selectedSet][0];
      selectedSet.add(selected);
    } else if (event?.ctrlKey || event?.metaKey) {
      if (!selectedSet.size) selectedSet = new Set([selected]);
      selectedSet.add(i); selected = i;
    } else {
      selectedSet = new Set([i]); selected = i;
    }
    if (!selectedSet.has(selected)) selected = [...selectedSet][0] ?? selected;
    await renderThumbs();
    await renderPreview();
  };
  const goToPage = async i => {
    if (!order.length) return;
    selected = clampN(i, 0, order.length - 1);
    selectedSet = new Set([selected]);
    await renderThumbs();
    await renderPreview();
  };
  const toPoints = event => {
    const inner = $('[data-inner]');
    const rect = inner.getBoundingClientRect();
    const { w, h } = pageSize(selected);
    const rot = (order[selected]?.rot || 0) % 360;
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    const dx = event.clientX - cx, dy = event.clientY - cy;
    const th = rot * Math.PI / 180;
    const cos = Math.round(Math.cos(th)), sin = Math.round(Math.sin(th));
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    const dispW = $('[data-preview]').width || rect.width;
    const dispH = $('[data-preview]').height || rect.height;
    return {
      x: clampN((lx + dispW / 2) * w / dispW, 0, w),
      y: clampN((ly + dispH / 2) * h / dispH, 0, h),
    };
  };
  const ensureLibs = async () => {
    if (pdfjsLib && lib) return;
    const [pdfjsMod, workerMod] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
    pdfjsMod.GlobalWorkerOptions.workerSrc = workerMod.default;
    pdfjsLib = pdfjsMod;
    lib = await import('pdf-lib');
  };
  const syncMetaInputs = () => {
    if (!workDoc) return;
    for (const [name, value] of Object.entries(documentInfo(workDoc))) $(`[data-meta-${name.toLowerCase()}]`).value = value;
  };
  // Opens a saved copy of a document for the preview. pdf.js shows a ticked box as empty if its drawing has another name
  // than the box asks for, as in forms made by LibreOffice, so the copy gets the tick under that name.
  const openPreview = async (doc, bytes) => {
    let data = bytes.slice();
    if (doc.catalog.has(lib.PDFName.of('AcroForm'))) {
      const copy = await openPdf(bytes);
      if ((await drawFormValues(copy, copy.getPageIndices())).ticked) data = await copy.save();
    }
    return pdfjsLib.getDocument({ data }).promise;
  };
  let opened = 0; // counts opened and created documents: only the last one is shown
  // What the user can have worked on: every edit of the pages is a step in the history.
  const work = () => [workDoc, past.at(-1), past.length, future.length, dragState, ...['title', 'author', 'subject', 'keywords'].map(name => $(`[data-meta-${name}]`).value)];
  const adoptDocument = async (doc, name, own = ++opened, before = work()) => {
    autosave.interrupt();
    const bytes = await saveDocument(doc);
    const shown = await openPreview(doc, bytes);
    if (own !== opened) return;
    if (work().some((value, i) => value !== before[i])) {
      autosave.keepWork();
      say(`${name} was not opened, because you changed the document in the meantime. Open it again to replace the document.`);
      return;
    }
    autosave.startNew();
    // What was printed onto the last document does not belong on this one.
    if (workDoc) for (const sel of PRINTED) setField(sel, '');
    workDoc = doc;
    documentName = name;
    srcDoc = shown;
    order = workDoc.getPages().map((_, i) => ({ src: i, rot: 0, crop: null }));
    annotations = order.map(() => blankAnno());
    selected = 0;
    selectedSet = new Set(order.length ? [0] : []);
    resetHistory();
    syncMetaInputs();
    say(`Loaded ${name} — ${order.length} pages.`);
    await refreshAll();
    autosave.flush();
  };
  const loadPdf = async file => {
    say('Loading PDF…');
    autosave.interrupt();
    const own = ++opened;
    const before = work();
    try {
      await ensureLibs();
      await adoptDocument(await openPdf(await file.arrayBuffer()), file.name, own, before);
    } catch {
      if (own !== opened) return;
      const resumed = autosave.resume();
      const now = opened;
      await resumed;
      if (now === opened) say('Could not open that PDF.');
    }
  };
  onFiles($('[data-open]'), ([file]) => loadPdf(file), { keep: true });
  const reloadSource = async () => { srcDoc = await openPreview(workDoc, await saveDocument(workDoc)); };
  const addBlankPage = async (afterIndex = null) => {
    if (!workDoc) { say('Open a PDF first.'); return; }
    pushHistory('Add blank page');
    const page = workDoc.addPage([612, 792]);
    await reloadSource();
    const entry = { src: workDoc.getPageCount() - 1, rot: 0, crop: null };
    const at = afterIndex == null ? order.length : clampN(afterIndex + 1, 0, order.length);
    order.splice(at, 0, entry);
    annotations.splice(at, 0, blankAnno());
    selected = at;
    selectedSet = new Set([at]);
    await refreshAll();
    say('Blank page added at position ' + (at + 1) + '.');
    void page;
  };
  $('[data-add-blank]').addEventListener('click', () => addBlankPage());
  $('[data-add-blank2]').addEventListener('click', () => addBlankPage());
  onFiles($('[data-merge-file]'), async ([f]) => {
    if (!workDoc) { say('Open a PDF first, then merge into it.'); return; }
    try {
      pushHistory('Merge PDF');
      const extra = await openPdf(await f.arrayBuffer());
      const base = workDoc.getPageCount();
      const added = extra.getPageIndices();
      const { document, report } = await assemblePdf([workDoc, extra].flatMap(source => source.getPageIndices().map(index => ({ document: source, index }))), { main: workDoc });
      saveDocument(document);
      workDoc = document;
      added.forEach(i => order.push({ src: base + i, rot: 0, crop: null }));
      annotations.push(...added.map(() => blankAnno()));
      await reloadSource();
      say(`Merged ${f.name} — now ${order.length} pages. ${assemblyNote(report)}`.trim());
      await refreshAll();
    } catch { say('Could not merge that PDF.'); }
  });
  const movePageTo = async (from, to) => {
    if (from === to || from < 0 || to < 0 || from >= order.length || to >= order.length) return;
    pushHistory('Reorder page');
    const [entry] = order.splice(from, 1);
    const [anno] = annotations.splice(from, 1);
    order.splice(to, 0, entry);
    annotations.splice(to, 0, anno);
    const remap = i => i === from ? to : i > from && i <= to ? i - 1 : i < from && i >= to ? i + 1 : i;
    selected = remap(selected);
    selectedSet = new Set([...selectedSet].map(remap));
    await refreshAll();
  };
  const targetIndices = () => selectedSet.size ? [...selectedSet].sort((a, b) => a - b) : [selected];
  const pageOp = async op => {
    if (!order.length) return;
    const targets = targetIndices();
    if (op === 'left' || op === 'right') {
      const dir = op === 'left' ? -1 : 1;
      const i = selected, j = i + dir;
      if (j < 0 || j >= order.length) return;
      pushHistory(op === 'left' ? 'Move page earlier' : 'Move page later');
      [order[i], order[j]] = [order[j], order[i]];
      [annotations[i], annotations[j]] = [annotations[j], annotations[i]];
      selected = j;
      selectedSet = new Set([...selectedSet].map(k => k === i ? j : k === j ? i : k));
    } else if (op === 'rotl' || op === 'rotr') {
      pushHistory(op === 'rotl' ? 'Rotate left' : 'Rotate right');
      for (const i of targets) order[i].rot = (order[i].rot + (op === 'rotr' ? 90 : 270)) % 360;
    } else if (op === 'dup') {
      pushHistory('Duplicate page');
      for (const i of [...targets].sort((a, b) => b - a)) {
        order.splice(i + 1, 0, { ...order[i], crop: order[i].crop ? { ...order[i].crop } : null });
        annotations.splice(i + 1, 0, cloneAnno(annotations[i]));
      }
      const copies = targets.map((t, idx) => t + 1 + idx);
      selected = copies[0] ?? selected;
      selectedSet = new Set(copies);
    } else if (op === 'del') {
      if (targets.length >= order.length) { say('Keep at least one page.'); return; }
      pushHistory('Delete page');
      for (const i of [...targets].sort((a, b) => b - a)) { order.splice(i, 1); annotations.splice(i, 1); }
      selected = clampN(Math.min(...targets), 0, order.length - 1);
      selectedSet = new Set([selected]);
    }
    await refreshAll();
  };
  host.querySelectorAll('[data-page-op]').forEach(btn => btn.addEventListener('click', () => pageOp(btn.dataset.pageOp)));
  const PRESETS = [['Letter', 612, 792, '8.5 × 11 in'], ['A4', 595, 842, '210 × 297 mm'], ['Legal', 612, 1008, '8.5 × 14 in'], ['Tabloid', 792, 1224, '11 × 17 in'], ['Half Letter', 396, 612, '5.5 × 8.5 in'], ['Square', 612, 612, '8.5 × 8.5 in'], ['Wide 16:9', 960, 540, '13.3 × 7.5 in'], ['Postcard', 288, 432, '4 × 6 in']];
  const dialog = $('[data-create-dialog]');
  const renderPresets = () => {
    const grid = $('[data-create-presets]');
    const wIn = $('[data-create-w]'), hIn = $('[data-create-h]');
    grid.innerHTML = PRESETS.map(([name, w, h, display]) => {
      const active = Number(wIn.value) === w && Number(hIn.value) === h;
      const glyph = w === h ? '◼' : w > h ? '▭' : '▯';
      return `<button type="button" class="create-preset ${active ? 'is-active' : ''}" data-preset="${w}x${h}" title="${w} × ${h} pt"><span class="preset-glyph">${glyph}</span><strong>${name}</strong><small>${display}</small></button>`;
    }).join('');
    grid.querySelectorAll('[data-preset]').forEach(btn => btn.addEventListener('click', () => {
      const [w, h] = btn.dataset.preset.split('x').map(Number);
      wIn.value = String(w); hIn.value = String(h);
      $('[data-create-orient]').value = w > h ? 'landscape' : 'portrait';
      renderPresets(); updateCreateSummary();
    }));
  };
  const inchFmt = pt => { const v = Number(pt) / 72; return (Math.round(v * 100) / 100).toString(); };
  const updateCreateSummary = () => {
    const w = $('[data-create-w]').value, h = $('[data-create-h]').value, n = $('[data-create-pages]').value;
    $('[data-create-summary]').textContent = `${inchFmt(w)} × ${inchFmt(h)} in (${w} × ${h} pt) · ${n} blank page${Number(n) === 1 ? '' : 's'}`;
  };
  const createDialog = makeDialog(dialog, { closer: '[data-create-close]', first: '[data-create-name]' });
  const openCreateDialog = () => { renderPresets(); updateCreateSummary(); createDialog.open(); };
  const closeCreateDialog = createDialog.close;
  $('[data-create-open]').addEventListener('click', openCreateDialog);
  host.querySelectorAll('[data-create-tab]').forEach(btn => btn.addEventListener('click', () => {
    host.querySelectorAll('[data-create-tab]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
    $('[data-create-presets]').style.display = btn.dataset.createTab === 'custom' ? 'none' : '';
  }));
  $('[data-create-w]').addEventListener('input', () => { renderPresets(); updateCreateSummary(); });
  $('[data-create-h]').addEventListener('input', () => { renderPresets(); updateCreateSummary(); });
  $('[data-create-pages]').addEventListener('input', updateCreateSummary);
  $('[data-create-go]').addEventListener('click', async () => {
    try {
      await ensureLibs();
      let w = clampN(Math.round(Number($('[data-create-w]').value) || 612), 72, 2880);
      let h = clampN(Math.round(Number($('[data-create-h]').value) || 792), 72, 2880);
      if ($('[data-create-orient]').value === 'landscape' && w < h) [w, h] = [h, w];
      if ($('[data-create-orient]').value === 'portrait' && w > h) [w, h] = [h, w];
      const pages = clampN(Math.round(Number($('[data-create-pages]').value) || 1), 1, 100);
      const name = $('[data-create-name]').value.trim() || 'Untitled document';
      const doc = await lib.PDFDocument.create();
      for (let i = 0; i < pages; i++) doc.addPage([w, h]);
      doc.setTitle(name);
      doc.setProducer('LocalKit PDF Studio');
      doc.setCreationDate(new Date());
      doc.setModificationDate(new Date());
      await adoptDocument(doc, name);
      closeCreateDialog();
      say(`Created "${name}" — ${pages} blank page${pages === 1 ? '' : 's'} at ${inchFmt(w)}×${inchFmt(h)} in (${w}×${h} pt).`);
    } catch { say('Could not create that document.'); }
  });
  const shapeGroup = t => (t === 'rect' || t === 'ellipse' || t === 'line') ? 'shape' : t === 'highlight' ? 'highlight' : t;
  const setAnnoTool = next => {
    annoTool = next;
    host.querySelectorAll('[data-pdf-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.pdfTool === next)));
    const group = shapeGroup(next);
    const slot = host.querySelector('[data-context-slot]');
    if (slot) {
      const g = host.querySelector(`[data-opt-pdf="${group}"]`);
      if (g && g.parentElement !== slot) slot.append(g);
      host.querySelectorAll('[data-context-slot] > [data-opt-pdf]').forEach(el => { el.hidden = el !== g; });
    }
    host.querySelectorAll('[data-opt-pdf]').forEach(el => { el.hidden = el.dataset.optPdf !== group; });
    const label = host.querySelector('[data-context-slot]');
    if (label) label.querySelectorAll('p.hint').forEach(p => { p.hidden = true; });
    $('[data-annotations]').style.pointerEvents = next === 'select' ? 'auto' : 'none';
    $('[data-scribble]').style.pointerEvents = 'none';
    $('[data-preview]').style.cursor = next === 'draw' || next === 'rect' || next === 'ellipse' || next === 'line' || next === 'highlight' ? 'crosshair' : next === 'hand' ? 'grab' : next === 'select' ? 'default' : 'copy';
  };
  host.querySelectorAll('[data-pdf-tool]').forEach(btn => btn.addEventListener('click', () => setAnnoTool(btn.dataset.pdfTool)));
  const openStamp = fileOpener(file => pictureOf(file, { side: 1200 }), say);
  onFiles($('[data-stamp-file]'), async ([f]) => {
    const bitmap = await openStamp(f);
    if (!bitmap) return;
    const c = mkCanvas(bitmap.width, bitmap.height);
    c.getContext('2d').drawImage(bitmap, 0, 0);
    bitmap.close();
    pendingStamp = c;
    say('Stamp image ready. Click the page to place it.');
  }, { keep: true });
  $('[data-clear-anno]').addEventListener('click', () => {
    if (!order.length) return;
    pushHistory('Clear annotations');
    annotations[selected] = blankAnno();
    renderPreview();
    say('Page annotations cleared.');
  });
  const readCropInputs = () => ({
    t: clampN(Number($('[data-crop-top]').value) || 0, 0, 90),
    b: clampN(Number($('[data-crop-bottom]').value) || 0, 0, 90),
    l: clampN(Number($('[data-crop-left]').value) || 0, 0, 90),
    r: clampN(Number($('[data-crop-right]').value) || 0, 0, 90),
  });
  $('[data-apply-cropbox]').addEventListener('click', () => {
    if (!order.length) return;
    const crop = readCropInputs();
    if (!cropFits(crop)) { say('This crop would leave nothing of the page. Left and right together, and top and bottom together, must stay below 100%.'); return; }
    pushHistory('Apply crop');
    order[selected].crop = crop;
    renderPreview();
    renderThumbs();
    say('Crop box set for page ' + (selected + 1) + '. It applies on export.');
  });
  $('[data-clear-cropbox]').addEventListener('click', () => {
    if (!order.length) return;
    pushHistory('Clear crop');
    order[selected].crop = null;
    $('[data-crop-top]').value = 0; $('[data-crop-bottom]').value = 0; $('[data-crop-left]').value = 0; $('[data-crop-right]').value = 0;
    renderPreview();
    renderThumbs();
  });
  $('[data-apply-meta]').addEventListener('click', () => {
    if (!workDoc) { say('Open a PDF first.'); return; }
    workDoc.setTitle($('[data-meta-title]').value);
    workDoc.setAuthor($('[data-meta-author]').value);
    workDoc.setSubject($('[data-meta-subject]').value);
    workDoc.setKeywords($('[data-meta-keywords]').value.split(',').map(s => s.trim()).filter(Boolean));
    workDoc.setProducer('LocalKit PDF Studio');
    workDoc.setModificationDate(new Date());
    saveDocument(workDoc);
    say('Metadata applied. It saves on export.');
  });
  const scribbleScale = () => $('[data-scribble]').width / pageSize(selected).w;
  const ensureScribble = () => {
    const anno = ensureAnno(selected);
    const s = $('[data-scribble]');
    if (!anno.scribble || anno.scribble.width !== s.width || anno.scribble.height !== s.height) {
      const next = mkCanvas(s.width, s.height);
      if (anno.scribble) next.getContext('2d').drawImage(anno.scribble, 0, 0, s.width, s.height);
      anno.scribble = next;
    }
    return anno.scribble;
  };
  const strokeTo = (targetCtx, from, to, color, widthPt) => {
    const scale = scribbleScale();
    targetCtx.strokeStyle = color;
    targetCtx.lineWidth = Math.max(1, widthPt * scale);
    targetCtx.lineCap = 'round';
    targetCtx.lineJoin = 'round';
    targetCtx.beginPath();
    targetCtx.moveTo(from.x * scale, from.y * scale);
    targetCtx.lineTo(to.x * scale, to.y * scale);
    targetCtx.stroke();
  };
  const innerEl = $('[data-inner]');
  innerEl.addEventListener('pointerdown', event => {
    if (!order.length) return;
    const p = toPoints(event);
    const anno = ensureAnno(selected);
    try { innerEl.setPointerCapture(event.pointerId); } catch { /* synthetic */ }
    if (annoTool === 'hand') {
      const wrapEl = $('[data-preview-wrap]');
      dragState = { pan: { x: event.clientX, y: event.clientY, sl: wrapEl.scrollLeft, st: wrapEl.scrollTop } };
      return;
    }
    if (annoTool === 'crop') {
      dragState = { cropStart: p, pushed: false };
      return;
    }
    if (annoTool === 'text') {
      const str = $('[data-anno-text]').value.trim();
      if (!str) { say('Type annotation text first.'); return; }
      pushHistory('Add text annotation');
      anno.texts.push({ x: p.x, y: p.y, str, size: Number($('[data-anno-size]').value) || 18, color: $('[data-anno-color]').value });
      renderPreview();
      return;
    }
    if (annoTool === 'image') {
      if (!pendingStamp) { say('Choose a stamp image first.'); return; }
      pushHistory('Add image stamp');
      const { w } = pageSize(selected);
      const width = w * clampN(Number($('[data-stamp-width]').value) || 33, 5, 100) / 100;
      anno.images.push({ x: p.x, y: p.y, w: width, h: width * pendingStamp.height / pendingStamp.width, canvas: pendingStamp });
      renderPreview();
      return;
    }
    if (annoTool === 'draw') {
      pushHistory('Draw ink');
      dragState = { drawing: true, last: p };
      const target = ensureScribble();
      strokeTo(target.getContext('2d'), p, p, $('[data-draw-color]').value, Number($('[data-pen-size]').value) || 3);
      strokeTo($('[data-scribble]').getContext('2d'), p, p, $('[data-draw-color]').value, Number($('[data-pen-size]').value) || 3);
      return;
    }
    if (annoTool === 'rect' || annoTool === 'ellipse' || annoTool === 'line' || annoTool === 'highlight') {
      dragState = { shapeKind: annoTool, start: p, el: document.createElement('div') };
      dragState.el.className = 'shape-preview';
      innerEl.append(dragState.el);
    }
  });
  const normRect = (a, b, event) => {
    let x2 = b.x, y2 = b.y;
    if (event.shiftKey) { const side = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)); x2 = a.x + Math.sign(b.x - a.x || 1) * side; y2 = a.y + Math.sign(b.y - a.y || 1) * side; }
    return { x: Math.min(a.x, x2), y: Math.min(a.y, y2), w: Math.abs(x2 - a.x), h: Math.abs(y2 - a.y), x2, y2 };
  };
  innerEl.addEventListener('pointermove', event => {
    if (!dragState || !order.length) return;
    const wrapEl = $('[data-preview-wrap]');
    if (dragState.pan) {
      wrapEl.scrollLeft = dragState.pan.sl - (event.clientX - dragState.pan.x);
      wrapEl.scrollTop = dragState.pan.st - (event.clientY - dragState.pan.y);
      return;
    }
    const p = toPoints(event);
    if (dragState.item) {
      if (!dragState.pushed) { pushHistory('Move annotation'); dragState.pushed = true; }
      const it = dragState.item;
      const { w, h } = pageSize(selected);
      it.x = clampN(p.x - dragState.offX, 0, w);
      it.y = clampN(p.y - dragState.offY, 0, h);
      renderPreview();
      return;
    }
    if (dragState.drawing) {
      const anno = ensureAnno(selected);
      const color = $('[data-draw-color]').value;
      const widthPt = Number($('[data-pen-size]').value) || 3;
      strokeTo(anno.scribble.getContext('2d'), dragState.last, p, color, widthPt);
      strokeTo($('[data-scribble]').getContext('2d'), dragState.last, p, color, widthPt);
      dragState.last = p;
      return;
    }
    if (dragState.shapeKind) {
      const scale = $('[data-preview]').width / pageSize(selected).w;
      const r = normRect(dragState.start, p, event);
      const el = dragState.el;
      if (dragState.shapeKind === 'line') {
        const len = Math.hypot(p.x - dragState.start.x, p.y - dragState.start.y);
        el.style.left = dragState.start.x * scale + 'px';
        el.style.top = dragState.start.y * scale + 'px';
        el.style.width = len * scale + 'px'; el.style.height = '0';
        el.style.borderTop = '2px solid #9fe870';
        el.style.transform = `rotate(${Math.atan2(p.y - dragState.start.y, p.x - dragState.start.x) * 180 / Math.PI}deg)`;
        el.style.transformOrigin = '0 0';
      } else {
        el.style.left = r.x * scale + 'px'; el.style.top = r.y * scale + 'px';
        el.style.width = Math.max(1, r.w * scale) + 'px'; el.style.height = Math.max(1, r.h * scale) + 'px';
        el.style.border = '2px solid #9fe870'; el.style.background = 'rgba(159,232,112,0.18)';
        if (dragState.shapeKind === 'ellipse') el.style.borderRadius = '50%';
      }
      dragState.rect = r;
      return;
    }
    if (dragState.cropStart) {
      const r = normRect(dragState.cropStart, p, event);
      const pv = $('[data-preview]');
      const scale = pv.width / pageSize(selected).w;
      const box = $('[data-crop-box]');
      box.hidden = false;
      box.style.left = r.x * scale + 'px'; box.style.top = r.y * scale + 'px';
      box.style.width = Math.max(2, r.w * scale) + 'px'; box.style.height = Math.max(2, r.h * scale) + 'px';
      const { w, h } = pageSize(selected);
      $('[data-crop-left]').value = Math.round(r.x / w * 100);
      $('[data-crop-top]').value = Math.round(r.y / h * 100);
      $('[data-crop-right]').value = Math.round((w - (r.x + r.w)) / w * 100);
      $('[data-crop-bottom]').value = Math.round((h - (r.y + r.h)) / h * 100);
      dragState.rect = r;
    }
  });
  const endAnnoDrag = event => {
    if (!dragState) return;
    const st = dragState;
    dragState = null;
    if (st.shapeKind) {
      st.el?.remove();
      const anno = ensureAnno(selected);
      if (st.rect && (st.rect.w > 4 || st.shapeKind === 'line')) {
        pushHistory('Add ' + st.shapeKind);
        if (st.shapeKind === 'line') {
          anno.shapes.push({ kind: 'line', x: st.start.x, y: st.start.y, x2: st.rect.x2, y2: st.rect.y2, color: $('[data-shape-color]').value, width: Number($('[data-shape-size]').value) || 2, opacity: 1 });
        } else if (st.shapeKind === 'highlight') {
          anno.shapes.push({ kind: 'rect', x: st.rect.x, y: st.rect.y, w: st.rect.w, h: st.rect.h, color: '#ffe45e', width: 0, fillOnly: true, opacity: clampN(Number($('[data-hl-opacity]').value) || 35, 10, 80) / 100 });
        } else {
          anno.shapes.push({ kind: st.shapeKind, x: st.rect.x, y: st.rect.y, w: st.rect.w, h: st.rect.h, color: $('[data-shape-color]').value, width: Number($('[data-shape-size]').value) || 2, fill: $('[data-shape-fill]').checked, opacity: 1 });
        }
      }
      renderPreview();
      return;
    }
    if (st.cropStart) {
      const { w, h } = pageSize(selected);
      const crop = st.rect && {
        t: clampN(Math.round(st.rect.y / h * 100), 0, 90),
        b: clampN(Math.round((h - (st.rect.y + st.rect.h)) / h * 100), 0, 90),
        l: clampN(Math.round(st.rect.x / w * 100), 0, 90),
        r: clampN(Math.round((w - (st.rect.x + st.rect.w)) / w * 100), 0, 90),
      };
      if (crop && st.rect.w > 8 && st.rect.h > 8 && cropFits(crop)) {
        pushHistory('Crop page');
        order[selected].crop = crop;
        renderThumbs();
        say('Crop set for page ' + (selected + 1) + ' by dragging. Adjust percentages or Clear crop to undo it.');
      }
      renderPreview();
      return;
    }
    if (st.item) renderPreview();
    void event;
  };
  innerEl.addEventListener('pointerup', endAnnoDrag);
  innerEl.addEventListener('pointercancel', endAnnoDrag);
  $('[data-hl-opacity]').addEventListener('input', e => { $('[data-hl-opacity-value]').textContent = e.target.value + '%'; });
  $('[data-stamp-wm-opacity]').addEventListener('input', e => { $('[data-stamp-wm-opacity-value]').textContent = e.target.value + '%'; });
  let zoomTimer = null;
  const scheduleZoomRender = () => { clearTimeout(zoomTimer); zoomTimer = setTimeout(() => renderPreview(), 90); };
  $('[data-zoom-slider]').addEventListener('input', e => { zoomFit = false; zoomScale = Number(e.target.value) / 100; syncZoomReadout(); scheduleZoomRender(); });
  $('[data-zoom-fit]').addEventListener('click', () => { zoomFit = true; syncZoomReadout(); renderPreview(); });
  $('[data-zoom-actual]').addEventListener('click', () => { zoomFit = false; zoomScale = 1; syncZoomReadout(); renderPreview(); });
  $('[data-page-prev]').addEventListener('click', () => goToPage(selected - 1));
  $('[data-page-next]').addEventListener('click', () => goToPage(selected + 1));
  $('[data-page-jump]').addEventListener('change', e => goToPage(Number(e.target.value) - 1 || 0));
  let resizeTimer = null;
  const resizeObs = new ResizeObserver(() => { if (!zoomFit) return; clearTimeout(resizeTimer); resizeTimer = setTimeout(() => renderPreview(), 160); });
  resizeObs.observe($('[data-preview-wrap]'));
  const shortcuts = bindShortcuts(host, [
    { keys: 'V', label: 'Select', run: () => setAnnoTool('select') },
    { keys: 'H', label: 'Hand', run: () => setAnnoTool('hand') },
    { keys: 'T', label: 'Text', run: () => setAnnoTool('text') },
    { keys: 'D', label: 'Draw', run: () => setAnnoTool('draw') },
    { keys: 'R', label: 'Highlight', run: () => setAnnoTool('highlight') },
    { keys: 'E', label: 'Rectangle', run: () => setAnnoTool('rect') },
    { keys: 'L', label: 'Line', run: () => setAnnoTool('line') },
    { keys: 'I', label: 'Image stamp', run: () => setAnnoTool('image') },
    { keys: 'C', label: 'Crop', run: () => setAnnoTool('crop') },
    { keys: 'Left', label: 'Previous page', run: () => goToPage(selected - 1) },
    { keys: 'Right', label: 'Next page', run: () => goToPage(selected + 1) },
    ...undoKeys(undo, redo),
  ]);
  const dockModal = document.createElement('div');
  dockModal.className = 'create-dialog dock-dialog';
  dockModal.hidden = true;
  dockModal.innerHTML = `<div class="create-panel" role="dialog" aria-label="Document settings"><div class="create-head"><strong>Document settings</strong><button type="button" class="icon-button" data-dock-close aria-label="Close">✕</button></div><div data-dock-modal-body></div></div>`;
  $('.pdf-editor').append(dockModal);
  dockModal.querySelector('[data-dock-modal-body]').append($('[data-meta-title]')?.closest('.editor-group'), $('[data-open]')?.closest('.editor-group'));
  const openDockModal = makeDialog(dockModal, { closer: '[data-dock-close]' }).open;
  const hexRgb = hex => { const n = parseInt(hex.slice(1), 16); return lib.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };
  const embedCanvas = async (doc, canvas) => {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    return doc.embedPng(new Uint8Array(await blob.arrayBuffer()));
  };
  const exportName = fallback => {
    const raw = $('[data-export-name]').value.trim() || fallback;
    return raw.toLowerCase().endsWith('.pdf') ? raw : raw + '.pdf';
  };
  const alignedX = (font, text, size, pw, align, margin = 36) => {
    const tw = font.widthOfTextAtSize(text, size);
    if (align === 'center') return (pw - tw) / 2;
    if (align === 'right') return pw - margin - tw;
    return margin;
  };
  // `part`: the pages leave the document, so its attachments stay behind.
  const buildPdf = async (indices, { part = false, source = workDoc } = {}) => {
    const { document: out, report } = await assemblePdf(indices.map(idx => ({ document: source, index: order[idx].src })), { part });
    const font = await out.embedFont(lib.StandardFonts.Helvetica);
    const fontBold = await out.embedFont(lib.StandardFonts.HelveticaBold);
    const watermark = $('[data-stamp-watermark]').value.trim();
    const header = $('[data-stamp-header]').value.trim();
    const footer = $('[data-stamp-footer]').value.trim();
    const numbers = $('[data-stamp-numbers]').checked;
    const fmt = $('[data-number-format]').value;
    const numStart = Number($('[data-stamp-num-start]').value) || 1;
    const numPos = $('[data-stamp-num-pos]').value;
    const hfSize = clampN(Number($('[data-stamp-hf-size]').value) || 10, 6, 36);
    const hfAlign = $('[data-stamp-hf-align]').value;
    const wmOpacity = clampN(Number($('[data-stamp-wm-opacity]').value) || 32, 5, 100) / 100;
    const wmSizePct = clampN(Number($('[data-stamp-wm-size]').value) || 14, 2, 60);
    const wmColor = $('[data-stamp-wm-color]').value;
    for (let n = 0; n < indices.length; n++) {
      const idx = indices[n];
      const item = order[idx];
      const page = out.getPage(n);
      const anno = annotations[idx] || blankAnno();
      if (anno.texts.length || anno.images.length || anno.shapes.length || anno.scribble) await drawOnView(page, async ({ width: pw, height: ph }) => {
        for (const t of anno.texts) {
          page.drawText(t.str, { x: t.x, y: ph - shownY(t, ph) - t.size, size: t.size, font, color: hexRgb(t.color) });
        }
        for (const im of anno.images) {
          const emb = await embedCanvas(out, im.canvas);
          page.drawImage(emb, { x: im.x, y: ph - shownY(im, ph) - im.h, width: im.w, height: im.h });
        }
        for (const s of anno.shapes) {
          if (s.kind === 'line') {
            page.drawLine({ start: { x: s.x, y: ph - s.y }, end: { x: s.x2, y: ph - s.y2 }, color: hexRgb(s.color), thickness: s.width, opacity: s.opacity ?? 1 });
          } else if (s.kind === 'ellipse') {
            page.drawEllipse({ x: s.x + s.w / 2, y: ph - (s.y + s.h / 2), xRadius: Math.max(1, s.w / 2), yRadius: Math.max(1, s.h / 2), borderColor: hexRgb(s.color), borderWidth: s.width, color: s.fill ? hexRgb(s.color) : undefined, opacity: s.fill ? 0.25 : (s.opacity ?? 1) });
          } else if (s.fillOnly) {
            page.drawRectangle({ x: s.x, y: ph - (s.y + s.h), width: s.w, height: s.h, color: hexRgb(s.color), opacity: s.opacity ?? 0.35 });
          } else {
            page.drawRectangle({ x: s.x, y: ph - (s.y + s.h), width: s.w, height: s.h, borderColor: hexRgb(s.color), borderWidth: s.width, color: s.fill ? hexRgb(s.color) : undefined, opacity: s.fill ? 0.25 : 1 });
          }
        }
        if (anno.scribble) {
          const emb = await embedCanvas(out, anno.scribble);
          page.drawImage(emb, { x: 0, y: 0, width: pw, height: ph });
        }
      });
      const { width, height, rotation, areaToFile } = pageView(page);
      if (item.crop) {
        const c = item.crop;
        const area = areaToFile({ x: width * c.l / 100, y: height * c.t / 100, width: width * (100 - c.l - c.r) / 100, height: height * (100 - c.t - c.b) / 100 });
        page.setCropBox(area.x, area.y, area.width, area.height);
      }
      if (item.rot) page.setRotation(lib.degrees((rotation + item.rot) % 360));
      if (!watermark && !header && !footer && !numbers) continue;
      await drawOnView(page, ({ width: pw, height: ph }) => {
        if (watermark) {
          const size = Math.min(pw, ph) * wmSizePct / 100;
          const tw = fontBold.widthOfTextAtSize(watermark, size);
          page.drawText(watermark, {
            x: pw / 2 - tw / 2, y: ph * 0.42, size, font: fontBold,
            color: hexRgb(wmColor), opacity: wmOpacity, rotate: lib.degrees(45),
          });
        }
        const gray = lib.rgb(0.35, 0.35, 0.35);
        if (header) page.drawText(header, { x: alignedX(font, header, hfSize, pw, hfAlign), y: ph - 28, size: hfSize, font, color: gray });
        if (footer) page.drawText(footer, { x: alignedX(font, footer, hfSize, pw, hfAlign), y: 24, size: hfSize, font, color: gray });
        if (numbers) {
          const num = numStart + n;
          const label = fmt === 'of' ? `${num} of ${indices.length}` : fmt === 'page' ? `Page ${num}` : `${num}`;
          let x = pw - 36 - font.widthOfTextAtSize(label, hfSize);
          let y = 24;
          if (numPos === 'bc') { x = (pw - font.widthOfTextAtSize(label, hfSize)) / 2; }
          else if (numPos === 'bl') { x = 36; }
          else if (numPos === 'tr') { y = ph - 28; }
          page.drawText(label, { x, y, size: hfSize, font, color: gray });
        }
      });
    }
    const info = documentInfo(workDoc);
    out.setTitle($('[data-meta-title]').value || info.Title);
    out.setAuthor($('[data-meta-author]').value || info.Author);
    out.setSubject($('[data-meta-subject]').value || info.Subject);
    out.setKeywords(($('[data-meta-keywords]').value || info.Keywords).split(',').map(s => s.trim()).filter(Boolean));
    out.setProducer('LocalKit PDF Studio');
    out.setModificationDate(new Date());
    if (!out.context.lookup(out.context.trailerInfo.Info).has(lib.PDFName.of('CreationDate'))) out.setCreationDate(new Date());
    // The XMP copy of these entries still has the old values.
    out.catalog.delete(lib.PDFName.of('Metadata'));
    await removeUnused(out);
    return { bytes: await out.save({ useObjectStreams: true }), report };
  };
  const showDownload = (bytes, name, label) => {
    const link = links.link(new Blob([bytes], { type: 'application/pdf' }), name);
    link.className = 'button primary-button';
    link.textContent = label || ('Download ' + name);
    const holder = $('[data-export-link]');
    holder.innerHTML = '';
    holder.append(link);
    // The Document group lives in the Document settings modal, which is closed
    // during a quick export. Mirror the link into the visible Page group so
    // the finished file is reachable without opening the modal first.
    const visible = $('[data-export-result]');
    if (visible) { visible.innerHTML = ''; visible.append(link.cloneNode(true)); }
  };
  const doExport = async () => {
    if (!order.length) return;
    say('Building PDF…');
    try {
      const { bytes, report } = await buildPdf(order.map((_, i) => i));
      showDownload(bytes, exportName('edited-document.pdf'));
      say(`Exported ${order.length} pages. ${assemblyNote(report)}`.trim());
    } catch (error) { say('Export failed: ' + String(error?.message || error).slice(0, 180)); }
  };
  const doExtract = async () => {
    if (!order.length) return;
    const indices = targetIndices();
    say('Building selected pages PDF…');
    try {
      const { bytes, report } = await buildPdf(indices, { part: true });
      const name = indices.length === 1 ? `page-${indices[0] + 1}.pdf` : exportName('selected-pages.pdf');
      showDownload(bytes, name);
      say(`Exported ${indices.length} page${indices.length === 1 ? '' : 's'} as a new PDF. ${assemblyNote(report)}`.trim());
    } catch { say('Export failed.'); }
  };
  const doSplit = async () => {
    if (!order.length) return;
    say('Splitting pages…');
    try {
      const files = [], reports = [];
      const source = await pdfSource(workDoc);
      for (let i = 0; i < order.length; i++) {
        const { bytes, report } = await buildPdf([i], { part: true, source });
        reports.push(report);
        files.push({ name: `page-${String(i + 1).padStart(3, '0')}.pdf`, blob: new Blob([bytes], { type: 'application/pdf' }) });
      }
      const packed = await packageFiles(files, 'pdf-pages');
      const link = links.link(packed.blob, packed.name);
      link.className = 'button primary-button';
      link.textContent = 'Download ' + packed.name;
      const holder = $('[data-export-link]');
      holder.innerHTML = '';
      holder.append(link);
      const visible = $('[data-export-result]');
      if (visible) { visible.innerHTML = ''; visible.append(link.cloneNode(true)); }
      say(`Split into ${files.length} PDFs, packed as ${packed.name}. ${assemblyNote(reports)}`.trim());
    } catch { say('Split failed.'); }
  };
  $('[data-export]').addEventListener('click', doExport);
  $('[data-extract]').addEventListener('click', doExtract);
  $('[data-split]').addEventListener('click', doSplit);
  const runMenuAction = act => {
    if (act === 'doc-settings') openDockModal();
    else if (act === 'create') openCreateDialog();
    else if (act === 'open') $('[data-open]')?.click();
    else if (act === 'merge') $('[data-merge-file]')?.click();
    else if (act === 'add-blank') addBlankPage();
    else if (act === 'export') doExport();
    else if (act === 'extract') doExtract();
    else if (act === 'split') doSplit();
    else if (act === 'undo') undo();
    else if (act === 'redo') redo();
    else if (act === 'clear-anno') $('[data-clear-anno]')?.click();
    else if (act === 'sel-all') { selectedSet = new Set(order.map((_, i) => i)); renderThumbs(); }
    else if (act === 'sel-none') { selectedSet = new Set(order.length ? [selected] : []); renderThumbs(); }
    else if (act === 'zoom-fit') { zoomFit = true; syncZoomReadout(); renderPreview(); }
    else if (act === 'zoom-100') { zoomFit = false; zoomScale = 1; syncZoomReadout(); renderPreview(); }
    else if (act === 'zoom-200') { zoomFit = false; zoomScale = 2; syncZoomReadout(); renderPreview(); }
    else if (act === 'shortcuts') say(shortcuts.text());
    else if (act === 'about') say('PDF Studio: page organization, annotations, stamps, crop boxes, and metadata, assembled locally with pdf-lib. Files never leave this device.');
    else if (act.startsWith('tool:')) setAnnoTool(act.slice(5));
    else pageOp(act);
  };
  bindMenus($('[data-menubar]'), runMenuAction);
  setAnnoTool('select');
  syncHistBtns();
  renderThumbs();
  renderPreview();
  autosave.restore();
  return () => {
    autosave.close();
    opened++;
    openStamp.close();
    shortcuts.dispose();
    links.clear();
    resizeObs.disconnect();
    clearTimeout(zoomTimer);
    clearTimeout(resizeTimer);
  };
}
