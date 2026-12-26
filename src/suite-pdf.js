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
import { makeAutosaver, storedAs } from './autosave.js';
import { canvasOf, drawSmooth, imageBlob, isOpaque, keptContext, keptPicture } from './shared/canvas.js';
import { loadProblem } from './shared/loading.js';
import { pageStamps, paintText, prepareText, styleText, textFonts, textWidth, textWriter } from './shared/page-text.js';
import { embedPicture, pictureForPDF } from './shared/pdf-image.js';
import { boxShape, coveredNote, frameShapes, layUnder, lineShape } from './shared/pdf-covered.js';
import { placeOnPage, placeSeen, turnedSize } from './shared/pdf-places.js';
import { barcodeNote, undrawnBarcodes, viewPdf } from './shared/pdf-view.js';
import { contentFormat, isPicture, pictureOf, PICTURES } from './shared/pictures.js';
import { bindMenus, bindShortcuts, fileLinks, fileOffer, fileOpener, makeDialog, onEnter, onePress, onFiles, oneStop, sameState, setDisabled, showPresets, undoKeys } from './shared/studio.js';
import { fileName } from './shared/words.js';
import { checkEnd, isCutOff } from './shared/pdf-open.js';
import { assemblePdf, assemblyNote, documentInfo, drawFormValues, drawOnView, openPdf, pageView, pdfSource, removeUnused } from './shared/pdf-pages.js';
const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
const count = (number, what) => `${number} ${what}${number === 1 ? '' : 's'}`;
// The fields for the place of a mark in percent of the page as it is seen, and the button that puts it there: [name, label, value]
const placeFields = fields => `<span role="group" aria-label="Place on the page">${fields.map(([name, label, value]) => `<label>${label} % <input type="number" data-place-${name} value="${value}" min="0" max="100" step="any"></label>`).join('')}</span>`;
const ADD_MARK = '<button type="button" class="button secondary-button" data-add-mark disabled title="Puts it there without a pointer. The arrow keys move it then.">Add to page</button>';
const MENUS = [
  ['File', [['New document…', 'create'], ['Open PDF…', 'open'], ['Merge another PDF…', 'merge'], ['Add blank page', 'add-blank'], ['Document settings…', 'doc-settings'], ['Export PDF', 'export'], ['Export selected pages', 'extract'], ['Split to separate PDFs (ZIP)', 'split']]],
  ['Edit', [['Undo', 'undo'], ['Redo', 'redo'], ['Delete selected mark', 'del-mark'], ['Clear page annotations', 'clear-anno']]],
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
      <span data-context-slot>          <div data-opt-pdf="text" hidden>
            <label>Text <input type="text" data-anno-text value="Note"></label>
            <label>Size <input type="number" data-anno-size value="18" min="6" max="200"></label>
            <label>Color <input type="color" data-anno-color value="#d92d20"></label>
            ${placeFields([['left', 'Left', 10], ['top', 'Top', 10]])}
            ${ADD_MARK}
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
            <span data-place-box>${placeFields([['left', 'Left', 25], ['top', 'Top', 25], ['width', 'Width', 50], ['height', 'Height', 25]])}</span>
            <span data-place-line hidden>${placeFields([['from-left', 'From left', 25], ['from-top', 'From top', 50], ['to-left', 'To left', 75], ['to-top', 'To top', 50]])}</span>
            ${ADD_MARK}
            <p class="hint">Drag on the page to draw. Rectangles and ellipses fill at 25% when Fill is on; hold Shift while dragging a rectangle or ellipse for a square or circle.</p>
          </div>
          <div data-opt-pdf="highlight" hidden>
            <label>Highlight opacity <input type="range" min="10" max="80" value="35" data-hl-opacity> <span data-hl-opacity-value>35%</span></label>
            ${placeFields([['left', 'Left', 10], ['top', 'Top', 10], ['width', 'Width', 50], ['height', 'Height', 4]])}
            ${ADD_MARK}
            <p class="hint">Drag a rectangle over the text to highlight it.</p>
          </div>
          <div data-opt-pdf="image" hidden>
            <label>Stamp image <input type="file" accept="${PICTURES}" data-stamp-file></label>
            <label>Stamp width (% of page) <input type="number" data-stamp-width value="33" min="5" max="100"></label>
            ${placeFields([['left', 'Left', 10], ['top', 'Top', 10]])}
            ${ADD_MARK}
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
            <p class="hint">Select tool: drag text, image stamps, shapes, and highlights to move them, or click one and press Delete. Pick a tool in the toolbar to annotate.</p>
            <button type="button" class="button secondary-button" data-delete-mark disabled title="Deletes the mark that was clicked last. The Delete key does the same.">Delete mark</button>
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
    <div class="pdf-offer" data-export-offer></div>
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
        <p class="hint">Drag thumbnails to reorder. Click shows a page, its box selects more than one, Shift-click selects a range. With the keyboard: arrow keys, Space, Shift and arrow keys. A PDF dropped here is added at the end.</p>
      </div>
      <div class="pdf-center-col">
        <div class="pdf-preview-wrap" data-preview-wrap hidden>
          <div class="pdf-rotor" data-rotor>
            <div class="pdf-inner" data-inner>
              <canvas data-preview></canvas>
              <div data-annotations class="annotation-layer"></div>
              <canvas data-scribble class="scribble-layer"></canvas>
              <canvas data-stamps class="stamp-layer" aria-hidden="true"></canvas>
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
          <p class="hint">Split files keep the page numbers of this document. Selected pages are numbered from “Start at”.</p>
        </div>
        <div class="editor-group"><strong>Metadata</strong>
          <label>Title <input type="text" data-meta-title></label>
          <label>Author <input type="text" data-meta-author></label>
          <label>Subject <input type="text" data-meta-subject></label>
          <label>Keywords <input type="text" data-meta-keywords></label>
          <button type="button" class="button secondary-button" data-apply-meta>Apply metadata</button>
        </div>
        <div class="editor-group"><strong>Document</strong>
          <label>Open PDF <input type="file" accept="application/pdf,.pdf" data-open></label>
          <label>Merge another PDF <input type="file" accept="application/pdf,.pdf" data-merge-file></label>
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
            <button type="button" role="tab" data-create-tab="sizes" aria-selected="true">Page sizes</button>
            <button type="button" role="tab" data-create-tab="custom" aria-selected="false">Custom</button>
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
    <div class="create-dialog dock-dialog pdf-password-dialog" data-password-dialog hidden>
      <form class="create-panel" role="dialog" aria-label="Password of the PDF" data-password-form>
        <div class="create-head"><strong>Password needed</strong><button type="button" class="icon-button" data-password-close aria-label="Close">✕</button></div>
        <p data-password-text id="pdf-password-text"></p>
        <label>Password <input type="password" data-password autocomplete="off" required aria-describedby="pdf-password-text"></label>
        <div class="widget-controls">
          <button type="submit" class="button primary-button">Open</button>
          <button type="button" class="button secondary-button" data-password-close>Cancel</button>
        </div>
      </form>
    </div>
  </div>`;
  const $ = sel => host.querySelector(sel);
  const status = host.querySelector('[role=status]');
  let moveTimer = null; // for the message about a move, which comes a moment later and must not replace a newer one
  const say = text => { clearTimeout(moveTimer); status.textContent = oneStop(text); };
  const sentence = (...parts) => parts.filter(Boolean).join(' ');
  // The Document group is in the Document settings, which are closed during a quick export, so the Page group shows the
  // link as well. Where everything stands in one column, that group is far below, and the link is also under the message.
  const links = fileLinks(), result = fileOffer(links, $('[data-export-link]'), $('[data-export-result]'), $('[data-export-offer]'));
  let lib = null, workDoc = null;
  // The document that the preview draws. It holds every page that the current state and the steps of the history use, at
  // the same index as in their workDoc, so one is enough: it runs a worker and is closed when another takes its place.
  let srcDoc = null;
  let pages = []; // for every page of srcDoc an object that stays the same as long as the page does
  let order = []; // {src: workDoc page index, rot, crop:{t,b,l,r}|null}
  // Per page: {texts, images, shapes, ink, scribble}. All places and sizes are points of the page as the reader sees it.
  // A stroke of ink is {color, width, points: [x, y, x, y, …]} and never changes once it is drawn. An image has a stamp
  // {blob, width, height}: a PNG or JPEG file and its size in pixels. The scribble is the ink of version 1.1.0, one
  // picture {blob, bitmap} that covers the page.
  let annotations = [];
  let selected = 0;
  let selectedSet = new Set();
  let annoTool = 'select';
  let pendingStamp = null;
  let dragState = null;
  let zoomFit = true, zoomScale = 1;
  let past = [], future = [];
  let left = false; // after the user has gone to another page
  const blankAnno = () => ({ texts: [], images: [], shapes: [], ink: [], scribble: null });
  const ensureAnno = idx => annotations[idx] || (annotations[idx] = blankAnno());
  const cloneAnno = a => ({
    texts: (a.texts || []).map(t => ({ ...t })),
    images: (a.images || []).map(im => ({ ...im })),
    shapes: (a.shapes || []).map(s => ({ ...s })),
    ink: [...(a.ink || [])],
    scribble: a.scribble,
  });
  const isMarked = a => Boolean(a.texts.length || a.images.length || a.shapes.length || a.ink.length || a.scribble);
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
  // What belongs to one document only: the name of its file and the text on every page.
  const OWN_FIELDS = ['[data-export-name]', '[data-stamp-watermark]', '[data-stamp-header]', '[data-stamp-footer]', '[data-stamp-numbers]', '[data-stamp-wm-color]', '[data-stamp-wm-opacity]', '[data-stamp-wm-size]', '[data-stamp-hf-size]', '[data-stamp-hf-align]', '[data-number-format]', '[data-stamp-num-start]', '[data-stamp-num-pos]'];
  const FIELDS = ['[data-meta-title]', '[data-meta-author]', '[data-meta-subject]', '[data-meta-keywords]', ...OWN_FIELDS];
  // The finished file is offered as long as an export would give the same one. Every change calls clearDownload().
  let offered = '';
  const clearDownload = () => { offered = ''; result.clear(); };
  const setField = (sel, value) => { const el = $(sel); if (el?.type === 'checkbox') el.checked = Boolean(value); else if (el) el.value = value; };
  const valueOf = sel => $(sel).type === 'checkbox' ? $(sel).checked : $(sel).value;
  const showOpacity = () => { $('[data-stamp-wm-opacity-value]').textContent = $('[data-stamp-wm-opacity]').value + '%'; };
  // As the fields are when PDF Studio opens
  const initial = OWN_FIELDS.map(sel => [sel, valueOf(sel)]);
  let documentName = '';
  const fieldsNow = () => Object.fromEntries(FIELDS.map(sel => [sel, valueOf(sel)]));
  const autosave = makeAutosaver('autosave-pdf', {
    host, say,
    // Until the stored document is there, the user can already type into the fields.
    capture: (file, isRestoring) => workDoc ? {
      asSeen: true, name: documentName,
      source: file('src', contents.get(workDoc), storedDocument(contents.get(workDoc))),
      order: order.map(o => ({ src: o.src, rot: o.rot || 0, crop: o.crop ? { ...o.crop } : null })),
      annotations: order.map((_, i) => annotations[i] || blankAnno()).map(a => ({
        texts: a.texts, shapes: a.shapes, ink: a.ink,
        images: a.images.map(({ stamp, ...place }) => ({ ...place, blob: file('stamp', stamp, storedAs(stamp.blob)) })),
        scribble: a.scribble ? file('scribble', a.scribble, storedAs(a.scribble.blob)) : false,
      })),
      fields: fieldsNow(),
    } : isRestoring ? { fields: fieldsNow() } : null,
    title: ({ order: pages, name }) => pages?.length ? `${name || 'Document'}, ${count(pages.length, 'page')}` : '',
    async restore(state, session) {
      const own = ++opened;
      const over = () => session.stopped || own !== opened;
      const before = fieldsNow();
      clearDownload();
      if (workDoc) {
        workDoc = null;
        order = [];
        annotations = [];
        selected = 0;
        selectedSet = new Set();
        await refreshAll();
      }
      if (over() || !state.order?.length) return;
      const read = new Map(); // a stamp can be on many pages
      const pictureIn = async (name, keepBitmap) => {
        if (read.has(name)) return read.get(name);
        const stored = name && await session.file(name), bitmap = stored && await createImageBitmap(stored).catch(() => null);
        read.set(name, null);
        if (!bitmap) { gone++; return null; }
        // A copy in memory, because the stored file is deleted when the picture leaves the document, and Undo brings it back.
        const picture = { blob: new Blob([await stored.arrayBuffer()], { type: stored.type || 'image/png' }), width: bitmap.width, height: bitmap.height };
        if (keepBitmap) picture.bitmap = keptPicture(bitmap); else bitmap.close();
        session.link(picture, name);
        read.set(name, picture);
        return picture;
      };
      let gone = 0;
      const name = state.source || 'pdf-src', blob = await session.file(name);
      if (over()) return;
      if (!blob) { say('Your autosaved PDF is no longer stored. Open it again.'); return; }
      await ensureLibs();
      const bytes = new Uint8Array(await blob.arrayBuffer()), doc = await openPdf(bytes);
      const found = [], annos = [];
      for (const [i, { src, rot, crop }] of state.order.entries()) {
        if (over()) return;
        if (!(src < doc.getPageCount())) continue;
        const page = doc.getPage(src), saved = state.annotations?.[i] || {};
        const anno = { ...blankAnno(), texts: saved.texts || [], shapes: saved.shapes || [], ink: saved.ink || [] };
        for (const { blob: picture, ...place } of saved.images || []) {
          const stamp = await pictureIn(picture);
          if (stamp) anno.images.push({ ...place, stamp });
        }
        if (saved.scribble) anno.scribble = await pictureIn(saved.scribble, true);
        // Up to version 1.1.0 the points were those of the unturned, uncropped page. Keep everything where it was seen.
        if (!state.asSeen) {
          const view = pageView(page), factor = view.width / page.getWidth();
          // It took the size of a page whose corners are stored in reverse for negative, and put every mark at that corner.
          const reversed = page.getWidth() < 0 || page.getHeight() < 0;
          for (const item of [...anno.texts, ...anno.shapes, ...anno.images]) {
            for (const key of ['x', 'y', 'w', 'h', 'x2', 'y2', 'size', 'width']) if (Number.isFinite(item[key])) item[key] = reversed ? Math.abs(item[key] * factor) : item[key] * factor;
            if (reversed) {
              item.x = clampN(item.x, 0, Math.max(0, view.width - (item.w ?? textWidth(item.str, item))));
              item.y = clampN(item.y, 0, Math.max(0, view.height - (item.h ?? item.size ?? 0)));
            }
          }
        }
        found.push({ src, rot: rot || 0, crop: crop && cropFits(crop) ? { ...crop } : null });
        annos.push(anno);
      }
      if (over()) return;
      const view = await openPreview(doc, bytes), missing = await previewNote(doc, view);
      if (over()) { close(view); return; }
      const content = { bytes, saving: Promise.resolve(bytes) };
      contents.set(doc, content);
      session.link(content, name);
      workDoc = doc;
      showSource(view);
      order = found;
      annotations = annos;
      documentName = state.name || '';
      selected = 0;
      selectedSet = new Set(order.length ? [0] : []);
      resetHistory();
      const typed = Object.entries(fieldsNow()).filter(([sel, value]) => value !== before[sel]);
      syncMetaInputs();
      for (const [sel, value] of [...Object.entries(state.fields || {}), ...typed]) setField(sel, value);
      showOpacity();
      session.isWhole = true;
      await refreshAll();
      if (!over()) say(sentence('Restored your autosaved PDF.', gone && `${count(gone, 'picture')} ${gone === 1 ? 'is' : 'are'} no longer stored.`, missing));
    },
  });
  // Annotations are kept in points of the page as the preview shows it, before the page is turned or cropped here.
  const pageSize = idx => {
    const i = order[idx];
    if (!i || !workDoc) return { w: 612, h: 792 };
    const { width, height } = pageView(workDoc.getPage(i.src));
    return { w: width, h: height };
  };
  // A text or picture stands upright for the user who adds it. It remembers as `turn` by how many degrees the page was turned
  // then, and its x, y, w and h are those on the page as it was seen then. What version 1.1.0 stored has no turn.
  const turnOf = item => item.turn || 0;
  const sizeOf = item => item.stamp ? { w: item.w, h: item.h } : { w: textWidth(item.str, item), h: item.size };
  // Its upper left corner. What would reach below the page is moved up until it fits, here and in the file, and a text is
  // moved left as well. What is larger than the page begins at its edge.
  const cornerOf = (item, size) => {
    const seen = turnedSize(size, turnOf(item)), { w, h } = sizeOf(item);
    return { x: item.stamp ? item.x : Math.min(item.x, Math.max(0, seen.w - w)), y: Math.min(item.y, Math.max(0, seen.h - h)) };
  };
  // Its four corners on the page itself, the upper left one first
  const outlineOf = (item, size, { w, h } = sizeOf(item)) => {
    const { x, y } = cornerOf(item, size);
    return boxShape(x, y, w, h).map(corner => placeOnPage(...corner, turnOf(item), size));
  };
  const isTooWide = (item, size) => sizeOf(item).w > turnedSize(size, turnOf(item)).w;
  const wideNote = number => number && `${number === 1 ? 'A text is wider than its page, so its' : `${number} texts are wider than their pages, so their`} end is cut off. Make it smaller or split it.`;
  // The size of a page as it leaves the Studio, cropped and turned.
  const finalSize = idx => {
    const { w, h } = pageSize(idx), { crop, rot = 0 } = order[idx] || {}, { t, b, l, r } = crop || { t: 0, b: 0, l: 0, r: 0 };
    const size = [w * (100 - l - r) / 100, h * (100 - t - b) / 100];
    if (rot % 180) size.reverse();
    return { w: size[0], h: size[1] };
  };
  // The sides of a crop are those of the page before it is turned here. The fields and messages name them as the page is
  // seen, turned to the right by `rot` degrees. With -rot the way back.
  const SIDES = ['t', 'r', 'b', 'l'], NO_CROP = { t: 0, r: 0, b: 0, l: 0 };
  const turnCrop = (crop, rot) => Object.fromEntries(SIDES.map((side, i) => [SIDES[(i + rot / 90 + 4) % 4], crop[side]]));
  const cropFits = c => c.l + c.r < 100 && c.t + c.b < 100;
  const snap = () => ({
    workDoc,
    order: order.map(o => ({ ...o, crop: o.crop ? { ...o.crop } : null })),
    annotations: annotations.map(cloneAnno),
    selected, sel: [...selectedSet], meta: workDoc && documentInfo(workDoc),
  });
  const restoreSnap = s => {
    ({ workDoc } = s);
    order = s.order.map(o => ({ ...o, crop: o.crop ? { ...o.crop } : null }));
    annotations = s.annotations.map(cloneAnno);
    selected = clampN(s.selected, 0, Math.max(0, order.length - 1));
    selectedSet = new Set(s.sel.filter(i => i >= 0 && i < order.length));
    if (!selectedSet.size && order.length) selectedSet.add(selected);
    if (!s.meta || sameState(s.meta, documentInfo(workDoc))) return;
    writeInfo(workDoc, META.map(name => s.meta[name]));
    saveDocument(workDoc);
    syncMetaInputs();
  };
  // `isMoving`: a pointer drags something. The link to the last file leaves the page when it is let go, so that nothing shifts.
  const pushHistory = (label, isMoving = false) => { if (!isMoving) clearDownload(); past.push({ label, snap: snap() }); if (past.length > 25) past.shift(); future = []; };
  const resetHistory = () => { past = []; future = []; pushHistory('Open document'); past = []; };
  const undo = async () => { finishDrag(); if (!past.length) return; clearDownload(); const prev = past.pop(); future.push({ label: prev.label, snap: snap() }); restoreSnap(prev.snap); await refreshAll(); say('Undo: ' + prev.label); };
  const redo = async () => { finishDrag(); if (!future.length) return; clearDownload(); const nxt = future.pop(); past.push({ label: nxt.label, snap: snap() }); restoreSnap(nxt.snap); await refreshAll(); say('Redo: ' + nxt.label); };
  // Draws a page of srcDoc, turned by so many degrees more than the file says.
  const drawPage = async (index, width, turn = 0) => {
    const page = await srcDoc.getPage(index + 1);
    const rotation = (page.rotate + turn) % 360;
    const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1, rotation }).width, rotation });
    const canvas = canvasOf(viewport.width, Math.max(1, viewport.height));
    await page.render({ canvas, viewport }).promise;
    page.cleanup();
    return canvas;
  };
  const putInto = (canvas, picture) => {
    canvas.width = picture.width;
    canvas.height = picture.height;
    keptContext(canvas).drawImage(picture, 0, 0);
  };
  // Browsers draw nothing on a larger canvas, and a page can be very long.
  const widestFor = ({ w, h }) => Math.max(1, Math.floor(Math.min(2600, 16000 * w / h, Math.sqrt(6e7 * w / h))));
  // The width of the page on the screen. It has limits, so the zoom that is shown can differ from the one that was chosen.
  const shownWidth = scale => { const size = pageSize(selected); return Math.min(clampN(Math.round(size.w * scale), 160, 2600), widestFor(size)); };
  // A screen can have several pixels for each one that the page counts. Pictures get as many as it has, up to 16 million.
  const density = () => Math.max(1, devicePixelRatio || 1);
  const pixelsFor = (width, size) => Math.max(width, Math.round(Math.min(width * density(), widestFor(size), Math.sqrt(1.6e7 * size.w / size.h))));
  const syncZoomReadout = () => {
    const pct = $('[data-zoom-pct]');
    const actual = zoomFit ? 1 : order.length ? shownWidth(zoomScale) / pageSize(selected).w : zoomScale;
    if (pct) pct.textContent = zoomFit ? 'Fit' : Math.round(actual * 100) + '%';
    const sl = $('[data-zoom-slider]');
    if (sl && document.activeElement !== sl) sl.value = String(Math.round(actual * 100));
  };
  // ---- The rail. A page keeps its card when it moves, and a card is drawn when it comes near the visible part.
  const grid = $('[data-page-grid]'), rail = $('.pdf-pages-rail');
  let cards = []; // in the order of the pages: { el, canvas, label, page, rot, size, drawn, isNear }
  const nearCards = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) { const card = cards.find(({ el }) => el === target); if (card) card.isNear = isIntersecting; }
    drawThumbs();
  }, { rootMargin: '300px' });
  const makeCard = page => {
    const [el, canvas, label, box] = ['div', 'canvas', 'small', 'span'].map(name => document.createElement(name));
    el.className = 'page-card';
    el.draggable = true;
    el.title = 'Drag to reorder';
    el.setAttribute('role', 'option');
    // With the keyboard Space does what this box is for.
    box.className = 'page-box';
    box.title = 'Select this page as well';
    box.setAttribute('aria-hidden', 'true');
    el.append(canvas, label, box);
    nearCards.observe(el);
    return { el, canvas, label, page, rot: null, drawn: false, isNear: false };
  };
  const renderThumbs = () => {
    const spare = new Map();
    for (const card of cards) spare.set(card.page, [...(spare.get(card.page) || []), card]);
    const before = cards;
    cards = order.map((item, i) => {
      const card = spare.get(pages[item.src])?.shift() || makeCard(pages[item.src]), rot = item.rot % 360;
      if (card.rot !== rot) {
        const size = turnedSize(pageSize(i), rot);
        Object.assign(card, { rot, size, drawn: false });
        card.canvas.style.setProperty('--shape', size.w / size.h);
        card.canvas.width = Math.min(150, widestFor(size));
        card.canvas.height = Math.max(1, Math.round(card.canvas.width * size.h / size.w));
      }
      card.el.dataset.page = i;
      card.label.textContent = 'Page ' + (i + 1) + (rot ? ` · ${rot}°` : '') + (item.crop ? ' · cropped' : '');
      return card;
    });
    for (const list of spare.values()) for (const { el } of list) nearCards.unobserve(el);
    const names = { role: 'listbox', 'aria-label': 'Pages', 'aria-multiselectable': 'true' };
    for (const [name, value] of Object.entries(names)) if (cards.length) grid.setAttribute(name, value); else grid.removeAttribute(name);
    if (!cards.length) grid.innerHTML = '<p class="muted">No pages. Open a PDF or create a document.</p>';
    else if (cards.length !== before.length || cards.some((card, i) => card !== before[i])) {
      const { scrollTop } = rail, { scrollLeft } = grid, focused = before.find(({ el }) => el === document.activeElement);
      grid.replaceChildren(...cards.map(({ el }) => el));
      if (focused) (cards.includes(focused) ? focused : cards[Math.min(selected, cards.length - 1)]).el.focus({ preventScroll: true });
      rail.scrollTop = scrollTop;
      grid.scrollLeft = scrollLeft;
    }
    markCards();
    drawThumbs();
  };
  // Shows which pages are selected.
  const markCards = () => {
    // Tab goes to one card, and the arrow keys go from there.
    const focused = cards.findIndex(({ el }) => el === document.activeElement), stop = focused < 0 ? selected : focused;
    cards.forEach(({ el }, i) => {
      el.tabIndex = i === stop ? 0 : -1;
      el.setAttribute('aria-selected', String(selectedSet.has(i)));
      if (i === selected) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
      el.classList.toggle('is-active', i === selected);
      el.classList.toggle('is-multi', selectedSet.has(i) && selectedSet.size > 1);
    });
    const has = order.length > 0;
    $('[data-rail-count]').textContent = has ? `${count(order.length, 'page')}${selectedSet.size > 1 ? ` · ${selectedSet.size} selected` : ''}` : '';
    for (const button of host.querySelectorAll('[data-page-op], [data-extract], [data-split], [data-export], [data-add-mark]')) setDisabled(button, !has);
    if (offered && offered !== targetIndices().join()) clearDownload();
  };
  const thumbWidth = ({ canvas, size }) => Math.min(widestFor(size), Math.max(150, Math.ceil(canvas.clientWidth * density())));
  // Draws those again that have become too coarse.
  const sharpenThumbs = () => {
    for (const card of cards) if (card.drawn && card.canvas.width < thumbWidth(card) * .9) card.drawn = false;
    drawThumbs();
  };
  let drawingThumbs = false;
  const drawThumbs = async () => {
    if (drawingThumbs) return;
    drawingThumbs = true;
    for (let card; !left && srcDoc && (card = cards.find(({ isNear, drawn }) => isNear && !drawn));) {
      // The page itself comes first.
      while (waiting) await waiting;
      await drawing;
      const { rot, page } = card, doc = srcDoc;
      if (left || !doc || !cards.includes(card)) continue;
      const picture = await drawPage(pages.indexOf(page), thumbWidth(card), rot).catch(() => null);
      if (card.rot !== rot || (!picture && doc !== srcDoc)) continue;
      if (picture) putInto(card.canvas, picture);
      card.drawn = true;
    }
    drawingThumbs = false;
  };
  // Scrolls the rail, and nothing else, until the card of a page is visible. In one column the cards are a row that scrolls
  // sideways.
  const revealCard = (index = selected) => {
    const card = cards[index]?.el.getBoundingClientRect(), view = rail.getBoundingClientRect();
    if (!card) return;
    if (card.top < view.top) rail.scrollTop -= view.top - card.top + 8;
    else if (card.bottom > view.bottom) rail.scrollTop += card.bottom - view.bottom + 8;
    const row = grid.getBoundingClientRect();
    if (card.left < row.left) grid.scrollLeft -= row.left - card.left + 8;
    else if (card.right > row.right) grid.scrollLeft += card.right - row.right + 8;
  };
  const cardAt = target => cards.findIndex(({ el }) => el === target.closest?.('.page-card'));
  grid.addEventListener('click', event => {
    const i = cardAt(event.target), { shiftKey } = event;
    if (i >= 0) selectPage(i, event.target.closest('.page-box') ? { shiftKey, ctrlKey: true } : event);
  });
  grid.addEventListener('focusin', markCards);
  // As in the file lists of desktops: the arrow keys go to a page, with Shift they select those on the way, and with Ctrl or
  // Cmd they only move the focus. Space adds a page to the selection or takes it out.
  grid.addEventListener('keydown', event => {
    const at = cardAt(event.target), isApart = event.ctrlKey || event.metaKey;
    if (at < 0 || event.altKey) return;
    const to = { ArrowUp: at - 1, ArrowLeft: at - 1, ArrowDown: at + 1, ArrowRight: at + 1, Home: 0, End: cards.length - 1 }[event.key];
    const isAll = isApart && event.key.toLowerCase() === 'a';
    if (to === undefined && !isAll && event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    if (isAll) selectAll();
    else if (event.key === ' ') { if (!event.repeat) selectPage(at, { ctrlKey: true }); }
    else if (event.key === 'Enter') goToPage(at);
    else if (cards[to]) {
      if (event.shiftKey) selectPage(to, { shiftKey: true }); else if (!isApart) goToPage(to);
      cards[to].el.focus({ preventScroll: true });
      revealCard(to);
    }
  });
  let dragged = null; // the card that is being dragged, not anything else that is dragged over the page
  const unmarkDrop = () => grid.querySelectorAll('.is-drop').forEach(el => el.classList.remove('is-drop'));
  grid.addEventListener('dragstart', event => {
    dragged = cards[cardAt(event.target)] || null;
    if (!dragged) return;
    event.dataTransfer.setData('application/x-localkit-page', String(cards.indexOf(dragged) + 1));
    event.dataTransfer.effectAllowed = 'move';
  });
  grid.addEventListener('dragover', event => {
    const over = cardAt(event.target);
    if (!dragged || over < 0 || event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if (!cards[over].el.classList.contains('is-drop')) { unmarkDrop(); cards[over].el.classList.add('is-drop'); }
  });
  grid.addEventListener('dragleave', event => { if (!cards[cardAt(event.target)]?.el.contains(event.relatedTarget)) unmarkDrop(); });
  grid.addEventListener('drop', event => {
    if (!dragged || event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    const from = cards.indexOf(dragged), to = cardAt(event.target);
    dragged = null;
    unmarkDrop();
    if (from >= 0 && to >= 0) movePageTo(from, to);
  });
  grid.addEventListener('dragend', () => { dragged = null; unmarkDrop(); });
  const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };
  const updateCropOverlay = () => {
    const box = $('[data-crop-box]');
    const item = order[selected];
    if (!item?.crop || !shown) { box.hidden = true; return; }
    const { w, h } = pageSize(selected);
    const { width: dw, height: dh } = shown;
    box.hidden = false;
    box.style.left = (item.crop.l / 100 * w) * dw / w + 'px';
    box.style.top = (item.crop.t / 100 * h) * dh / h + 'px';
    box.style.width = ((100 - item.crop.l - item.crop.r) / 100 * dw) + 'px';
    box.style.height = ((100 - item.crop.t - item.crop.b) / 100 * dh) + 'px';
  };
  // The line around a shape lies half inside and half outside of it, as in the file.
  const lineOf = (shape, scale) => shape.fillOnly ? 0 : Math.max(1, shape.width * scale);
  // Puts the element of a mark where the mark is.
  const placeMark = (el, item, scale) => {
    const { style } = el, line = item.kind ? lineOf(item, scale) : 0, [x, y] = item.kind ? [item.x, item.y] : outlineOf(item, pageSize(selected))[0];
    style.left = x * scale - (item.kind === 'line' ? 0 : line / 2) + 'px';
    style.top = y * scale - line / 2 + 'px';
    if (!item.kind) { style.transformOrigin = '0 0'; style.transform = turnOf(item) ? `rotate(${-turnOf(item)}deg)` : ''; }
    if (el.dataset.kind === 'text') style.fontSize = item.size * scale + 'px';
    else if (item.kind === 'line') {
      style.width = Math.hypot(item.x2 - item.x, item.y2 - item.y) * scale + 'px';
      style.transform = `rotate(${Math.atan2(item.y2 - item.y, item.x2 - item.x) * 180 / Math.PI}deg)`;
    } else {
      style.width = Math.max(1, item.w * scale + line) + 'px';
      style.height = Math.max(1, item.h * scale + line) + 'px';
    }
  };
  // ---- Marks and the keyboard. The mark that has the focus is the selected one.
  const NAMES = { rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line' };
  const nameOf = item => item.str !== undefined ? `Text "${item.str}"` : item.stamp ? 'Image stamp' : item.fillOnly ? 'Highlight' : NAMES[item.kind];
  // Where the part of a mark that is on the page is seen, for people
  const placeText = item => {
    const size = pageSize(selected), { rot } = order[selected], seen = turnedSize(size, rot);
    const ends = item.kind === 'line' ? [[item.x, item.y], [item.x2, item.y2]] : item.kind ? [[item.x, item.y], [item.x + item.w, item.y + item.h]] : outlineOf(item, size).filter((_, i) => i % 2 === 0);
    const [a, b] = ends.map(([x, y]) => placeSeen(x, y, rot, size)), percent = (value, whole) => `${Math.round(Math.max(0, value) / whole * 1000) / 10}%`;
    return `${percent(Math.min(a[0], b[0]), seen.w)} from the left and ${percent(Math.min(a[1], b[1]), seen.h)} from the top`;
  };
  let picked = null; // the mark that had the focus last. Pressing "Delete mark" takes the focus from it.
  const pick = item => {
    picked = item;
    for (const [el, mark] of marks) el.classList.toggle('is-picked', mark === item);
    $('[data-delete-mark]').disabled = !item;
  };
  const nameMark = (el, item) => el.setAttribute('aria-label', `${nameOf(item)}, ${placeText(item)}`);
  let marks = new Map(); // element -> mark
  const focusMark = item => [...marks].find(([, mark]) => mark === item)?.[0].focus({ preventScroll: true });
  // Leaves the marks for the button that adds one, or for the tool.
  const leaveMarks = () => ($('[data-opt-pdf]:not([hidden]) [data-add-mark]') || $('[data-pdf-tool][aria-pressed=true]')).focus({ preventScroll: true });
  const drawAnnotationLayer = scale => {
    const layer = $('[data-annotations]'), anno = ensureAnno(selected);
    // The focus stays on its mark. Undo and Redo put copies in the place of all marks.
    const focused = [...marks.keys()].find(el => el === document.activeElement), before = marks.get(focused);
    const nth = [...marks.keys()].filter(el => el.dataset.kind === focused?.dataset.kind).indexOf(focused);
    layer.innerHTML = '';
    layer.style.width = '100%';
    layer.style.height = '100%';
    marks = new Map();
    const add = (el, kind, item) => {
      el.dataset.kind = kind;
      el.tabIndex = 0;
      // The role lets a screen reader pass the arrow keys on.
      el.setAttribute('role', 'application');
      el.setAttribute('aria-roledescription', 'movable mark');
      nameMark(el, item);
      placeMark(el, item, scale);
      marks.set(el, item);
      layer.append(el);
    };
    for (const t of anno.texts) {
      const el = document.createElement('div');
      el.className = 'anno-text';
      styleText(el, t.str);
      el.style.color = t.color;
      add(el, 'text', t);
    }
    for (const im of anno.images) {
      const el = document.createElement('img');
      el.className = 'anno-img';
      el.alt = '';
      el.draggable = false;
      el.src = im.stamp.url ||= links.url(im.stamp.blob, im.stamp);
      add(el, 'image', im);
    }
    for (const s of anno.shapes) {
      const el = document.createElement('div');
      el.className = 'shape-el';
      if (s.kind === 'line') {
        el.style.height = '0';
        el.style.borderTop = `${lineOf(s, scale)}px solid ${s.color}`;
        el.style.transformOrigin = '0 50%';
        el.style.opacity = String(s.opacity ?? 1);
      } else {
        if (s.kind === 'ellipse') el.style.borderRadius = '50%';
        if (s.fillOnly) {
          el.classList.add('is-highlight');
          el.style.background = rgba(s.color, s.opacity ?? 0.35);
          el.style.border = 'none';
        } else {
          el.style.border = `${lineOf(s, scale)}px solid ${s.color}`;
          if (s.fill) el.style.background = rgba(s.color, 0.25);
        }
      }
      add(el, 'shape', s);
    }
    pick([...marks.values()].includes(picked) ? picked : null);
    if (!focused) return;
    const next = [...marks.values()].includes(before) ? before : marks.get(layer.querySelectorAll(`[data-kind="${focused.dataset.kind}"]`)[nth]);
    if (next) focusMark(next); else leaveMarks();
  };
  // Draws a stroke, or its last part while it is being drawn. A click without a movement is a dot, which a canvas does not
  // draw as a line.
  const paintStroke = (ctx, { color, width, points }, scale, first = 0) => {
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = Math.max(1, width * scale);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (points.length === 2) {
      ctx.arc(points[0] * scale, points[1] * scale, ctx.lineWidth / 2, 0, 2 * Math.PI);
      ctx.fill();
      return;
    }
    ctx.moveTo(points[first] * scale, points[first + 1] * scale);
    for (let i = first; i < points.length; i += 2) ctx.lineTo(points[i] * scale, points[i + 1] * scale);
    ctx.stroke();
  };
  // Pixels of the preview for each point of the page
  const pixelScale = () => $('[data-preview]').width / pageSize(selected).w;
  const drawInk = () => {
    const canvas = $('[data-scribble]'), pv = $('[data-preview]'), anno = ensureAnno(selected), scale = pixelScale();
    canvas.width = pv.width;
    canvas.height = pv.height;
    const ctx = canvas.getContext('2d');
    if (anno.scribble) ctx.drawImage(anno.scribble.bitmap, 0, 0, canvas.width, canvas.height);
    for (const stroke of anno.ink) paintStroke(ctx, stroke, scale);
    if (dragState?.stroke) paintStroke(ctx, dragState.stroke, scale);
  };
  $('[data-scribble]').addEventListener('contextrestored', () => { if (shown) drawInk(); });
  // What the fields say about the text on every page. An empty 'Start at' is 1, and 0 is a number like any other.
  const stampFields = () => {
    const text = name => $(`[data-stamp-${name}]`).value.trim(), number = (name, otherwise) => Number($(`[data-stamp-${name}]`).value) || otherwise;
    const start = $('[data-stamp-num-start]').value.trim();
    return {
      watermark: text('watermark'), markColor: $('[data-stamp-wm-color]').value, markOpacity: clampN(number('wm-opacity', 32), 5, 100) / 100, markSize: clampN(number('wm-size', 14), 2, 60),
      header: text('header'), footer: text('footer'), size: clampN(number('hf-size', 10), 6, 36), align: $('[data-stamp-hf-align]').value,
      numbers: $('[data-stamp-numbers]').checked, format: $('[data-number-format]').value, place: $('[data-stamp-num-pos]').value,
      start: start === '' || !Number.isFinite(Number(start)) ? 1 : Math.round(Number(start)),
    };
  };
  const hasStamps = fields => Boolean(fields.watermark || fields.header || fields.footer || fields.numbers);
  const loadStampFonts = fields => Promise.all([textFonts([fields.watermark], { bold: true }), textFonts([fields.header, fields.footer, fields.numbers && 'Page 1'])]);
  // Shows that text on the page as it leaves the Studio: upright, and inside the crop.
  const drawStamps = () => {
    const canvas = $('[data-stamps]'), item = order[selected], fields = stampFields();
    canvas.hidden = !item || !hasStamps(fields);
    if (canvas.hidden) return;
    const scale = pixelScale(), { w, h } = finalSize(selected), { t, b, l, r } = item.crop || { t: 0, b: 0, l: 0, r: 0 };
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.style.width = w * previewScale() + 'px';
    canvas.style.height = h * previewScale() + 'px';
    canvas.style.left = `${(100 + l - r) / 2}%`;
    canvas.style.top = `${(100 + t - b) / 2}%`;
    canvas.style.transform = `translate(-50%, -50%) rotate(${-item.rot}deg)`;
    const ctx = keptContext(canvas);
    for (const { text, x, y, size, ...look } of pageStamps({ width: w, height: h }, { ...fields, number: fields.start + selected, last: fields.start + order.length - 1 })) {
      paintText(ctx, text, { ...look, x: x * scale, y: (h - y) * scale, size: size * scale });
    }
  };
  host.addEventListener('input', event => {
    if (!FIELDS.some(sel => event.target.matches(sel))) return;
    clearDownload();
    if (order.length) loadStampFonts(stampFields()).then(() => { if (!left) drawStamps(); });
  });
  // The fields show the crop of the page. What was typed there stays until another page or crop is shown.
  const CROP_FIELDS = { t: '[data-crop-top]', b: '[data-crop-bottom]', l: '[data-crop-left]', r: '[data-crop-right]' };
  let cropShown = null;
  const showCrop = (crop, rot) => { for (const [side, value] of Object.entries(turnCrop(crop, rot))) $(CROP_FIELDS[side]).value = value; };
  // What is in the fields, for the page before it is turned
  const readCropInputs = (rot = cropShown?.rot ?? order[selected].rot) =>
    turnCrop(Object.fromEntries(SIDES.map(side => [side, clampN(Number($(CROP_FIELDS[side]).value) || 0, 0, 90)])), -rot);
  const syncCropFields = () => {
    const item = order[selected], { crop, rot } = item, stays = cropShown?.item === item && cropShown.crop === crop;
    if (stays && cropShown.rot === rot) return;
    showCrop(stays ? readCropInputs() : crop || NO_CROP, rot);
    cropShown = { item, crop, rot };
  };
  // One drawing at a time. All calls made while one runs share the next one, which shows what is current then.
  let drawing = Promise.resolve(), waiting = null;
  let shown = null; // the page that the preview shows, and how large: { page, width, height, pixels }
  let marked = null; // the entry of `order` whose marks it shows. A page can be in the document twice.
  const renderPreview = () => waiting ||= drawing.then(() => {
    waiting = null;
    return drawing = runPreviewRender().catch(error => { if (!left) say(loadProblem(error) || `Page ${selected + 1} could not be shown. It may be damaged.`); });
  });
  const jump = $('[data-page-jump]');
  let isJumpTyped = false; // while a page number is being typed, which stays until it is used
  const runPreviewRender = async () => {
    if (left) return;
    const wrap = $('[data-preview-wrap]');
    const info = $('[data-page-info]');
    if (!order.length) {
      wrap.hidden = true;
      shown = marked = null;
      info.textContent = 'No pages yet. Create a document or open a PDF.';
      $('[data-page-panel-info]').textContent = '—';
      $('[data-page-count]').textContent = 'of 0';
      setDisabled($('[data-clear-anno]'), true);
      syncZoomReadout();
      return;
    }
    wrap.hidden = false;
    const item = order[selected], stampText = stampFields();
    const { w, h } = pageSize(selected);
    const availW = Math.max(220, wrap.clientWidth - 28);
    const fitSwapped = item.rot % 360 === 90 || item.rot % 360 === 270;
    const targetW = shownWidth(zoomFit ? (fitSwapped ? availW / h : availW / w) : zoomScale);
    const pv = $('[data-preview]'), page = pages[item.src], pixels = pixelsFor(targetW, { w, h });
    // The fonts of the notes and stamps come with the first text. Another page can be chosen in that time.
    if (ensureAnno(selected).texts.length || hasStamps(stampText)) {
      let late = false;
      const fonts = Promise.all([textFonts(ensureAnno(selected).texts.map(({ str }) => str)), loadStampFonts(stampText)]).then(() => { if (late && !left) drawStamps(); });
      // The page does not wait for them when the server is slow.
      await Promise.race([fonts, new Promise(resolve => setTimeout(resolve, 1500))]);
      late = true;
      if (left || order[selected] !== item) return;
    }
    if (shown?.page !== page || shown.width !== targetW || shown.pixels !== pixels) {
      const doc = srcDoc;
      const picture = await drawPage(item.src, pixels).catch(error => { if (doc === srcDoc) throw error; });
      // Another page was chosen meanwhile, and the next drawing shows it.
      if (left || !picture || order[selected] !== item) return;
      putInto(pv, picture);
      shown = { page, width: targetW, height: pixels === targetW ? pv.height : pv.height * targetW / pv.width, pixels };
    }
    const rot = item.rot % 360;
    const rotor = $('[data-rotor]');
    const inner = $('[data-inner]');
    const swapped = rot === 90 || rot === 270;
    rotor.style.width = (swapped ? shown.height : shown.width) + 'px';
    rotor.style.height = (swapped ? shown.width : shown.height) + 'px';
    inner.style.width = shown.width + 'px';
    inner.style.height = shown.height + 'px';
    inner.style.transform = `translate(-50%, -50%) rotate(${rot}deg)`;
    const anno = ensureAnno(selected);
    drawInk();
    marked = item;
    // The element that is being dragged stays.
    if (!dragState?.item) drawAnnotationLayer(previewScale());
    updateCropOverlay();
    drawStamps();
    const seen = item.crop && turnCrop(item.crop, rot), multi = selectedSet.size > 1 ? ` · ${selectedSet.size} pages selected` : '';
    info.textContent = `Page ${selected + 1} of ${order.length} · ${Math.round(w)}×${Math.round(h)} pt` +
      (rot ? ` · rotated ${rot}°` : '') +
      (seen ? ` · cropped T${seen.t}% B${seen.b}% L${seen.l}% R${seen.r}%` : '') +
      ` · ${anno.texts.length} text, ${count(anno.images.length, 'image stamp')}, ${count(anno.shapes.length, 'shape')}` + (anno.ink.length || anno.scribble ? ' · ink' : '') + multi;
    $('[data-page-panel-info]').textContent = `Page ${selected + 1} · ${Math.round(w)}×${Math.round(h)} pt${rot ? ` · ${rot}°` : ''}${item.crop ? ' · cropped' : ''}`;
    $('[data-page-count]').textContent = `of ${order.length}`;
    if (!isJumpTyped && Number(jump.value) !== selected + 1) jump.value = selected + 1;
    jump.max = order.length;
    setDisabled($('[data-clear-anno]'), !isMarked(anno));
    $('[data-apply-cropbox]').disabled = false;
    setDisabled($('[data-clear-cropbox]'), !item.crop);
    syncCropFields();
    syncZoomReadout();
    autosave.schedule();
  };
  const refreshAll = async () => { renderThumbs(); await renderPreview(); autosave.schedule(); };
  const selectPage = async (i, event) => {
    finishDrag();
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
    markCards();
    await renderPreview();
  };
  const selectAll = () => { selectedSet = new Set(order.map((_, i) => i)); markCards(); };
  const goToPage = async i => {
    if (!order.length) return;
    finishDrag();
    selected = clampN(Math.round(i), 0, order.length - 1);
    selectedSet = new Set([selected]);
    markCards();
    revealCard();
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
    const { width: dispW, height: dispH } = shown || rect;
    return {
      x: clampN((lx + dispW / 2) * w / dispW, 0, w),
      y: clampN((ly + dispH / 2) * h / dispH, 0, h),
    };
  };
  const ensureLibs = async () => { prepareText(); lib ||= await import('pdf-lib'); };
  const syncMetaInputs = () => {
    if (!workDoc) return;
    for (const [name, value] of Object.entries(documentInfo(workDoc))) $(`[data-meta-${name.toLowerCase()}]`).value = value;
  };
  const META = ['Title', 'Author', 'Subject', 'Keywords'];
  // Writes the fields into a document as they are. An empty field removes the entry. pdf-lib joins a list of keywords with
  // spaces, so they are one text.
  const writeInfo = (doc, values) => {
    const info = documentInfo(doc);
    doc.setProducer('LocalKit PDF Studio');
    doc.setModificationDate(new Date());
    for (const [i, name] of META.entries()) {
      // A field shows a text without its line breaks. As long as nothing else was changed, they stay.
      const value = values[i] === info[name].replace(/[\r\n]/g, '') ? info[name] : values[i].trim();
      if (value) doc['set' + name](name === 'Keywords' ? [value] : value);
      else doc.context.lookup(doc.context.trailerInfo.Info).delete(lib.PDFName.of(name));
    }
  };
  const metaValues = () => META.map(name => $(`[data-meta-${name.toLowerCase()}]`).value);
  // Opens a saved copy of a document for the preview. pdf.js shows a ticked box as empty if its drawing has another name
  // than the box asks for, as in forms made by LibreOffice, so the copy gets the tick under that name.
  const openPreview = async (doc, bytes) => {
    let data = bytes.slice();
    if (doc.catalog.has(lib.PDFName.of('AcroForm'))) {
      const copy = await openPdf(bytes);
      if ((await drawFormValues(copy, copy.getPageIndices())).ticked) data = await copy.save();
    }
    return viewPdf(data);
  };
  // What the preview cannot show. `from`: the first page to look at.
  const previewNote = async (doc, view, from = 0) => (doc.catalog.has(lib.PDFName.of('AcroForm'))
    ? barcodeNote(await undrawnBarcodes(view, Array.from({ length: view.numPages - from }, (_, i) => from + i)), 'the preview') : '');
  const close = view => { view?.loadingTask.destroy().catch(() => {}); };
  // Shows a document in the preview. Its first `kept` pages are those that were shown before.
  const showSource = (view, kept = 0) => {
    const old = srcDoc;
    srcDoc = view;
    pages = Array.from({ length: view.numPages }, (_, i) => i < kept ? pages[i] : {});
    if (!kept) rail.scrollTop = grid.scrollLeft = 0;
    close(old);
  };

  // ---- Files with a password
  let answer = null; // passes on what the user enters, or null
  const passwordField = $('[data-password]');
  const passwordDialog = makeDialog($('[data-password-dialog]'), {
    closer: '[data-password-close]', first: '[data-password]',
    onClose() { passwordField.value = ''; answer?.(null); answer = null; },
  });
  const askPassword = (name, wrong) => new Promise(resolve => {
    answer?.(null);
    answer = resolve;
    $('[data-password-text]').textContent = wrong ? `That is not the password of ${name}. Check it and try again.` : `${name} needs a password to open.`;
    passwordDialog.open();
  });
  $('[data-password-form]').addEventListener('submit', event => {
    event.preventDefault();
    const given = passwordField.value, pass = answer;
    answer = null;
    passwordDialog.close();
    pass?.(given);
  });
  const endNote = file => isCutOff(file) ? `The end of “${file.name}” is missing. Everything that could be found was used, but pages or parts of them can be missing.` : '';
  // Reads a file for changes. Returns null when it needs a password and the user gives none. `note` says what else to know.
  const readPdf = async file => {
    await ensureLibs();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const read = async data => {
      const doc = await openPdf(data);
      if (!doc.getPageCount()) throw new Error('This file has no pages.');
      checkEnd(file, bytes);
      return doc;
    };
    try { return { doc: await read(bytes), note: endNote(file) }; } catch { /* Protected, or written in a way that pdf-lib does not know. */ }
    let password = '', isProtected = false;
    for (;;) {
      try {
        const view = await viewPdf(bytes.slice(), password);
        isProtected = Boolean((await view.getMetadata().catch(() => null))?.info.EncryptFilterName);
        close(view);
        break;
      } catch (error) {
        if (error.name !== 'PasswordException') throw error;
        password = await askPassword(file.name, password !== '');
        if (password === null) return null;
      }
    }
    // QPDF writes the file anew without the protection.
    const { tools } = await import('./tools/pdf.js');
    const { files: [plain] } = await tools['pdf-unlock'].run({ files: [file], password }, { progress() {} });
    const doc = await read(new Uint8Array(await plain.blob.arrayBuffer()));
    return { doc, note: sentence(endNote(file), isProtected && `The password protection or restrictions of “${file.name}” are not part of what you export here.`) };
  };

  // What to say about a file that could not be read. Of several files each one is named, and what they have in common once.
  const unread = (file, what, error) => {
    const problem = loadProblem(error);
    return problem ? [problem, `${file.name} was not ${what}.`] : [`${file.name} was not ${what}, because it is damaged or not a PDF file.`];
  };

  let keyMoves = 0; // counts the moves with the arrow keys, because many of them are one step in the history
  let opened = 0; // counts opened and created documents: only the last one is shown
  // What the user can have worked on: every edit of the pages is a step in the history. Opening a document replaces what is
  // in the fields for the metadata, and in the others if there was a document before.
  const work = () => [workDoc, past.at(-1), past.length, future.length, dragState, keyMoves, ...metaValues(), ...(workDoc ? OWN_FIELDS : []).map(valueOf)];
  let reading = null; // { before }: what work() returned when the file or new document that is being opened was asked for
  const isUnchanged = ({ before }) => work().every((value, i) => value === before[i]);
  // Adding pages takes a moment, so one addition waits for the other. `add` gets the `reading` of the time when it was asked for.
  let adding = Promise.resolve();
  const inTurn = add => { const during = reading, start = () => add(during); return adding = adding.then(start, start); };
  // Makes the change of an addition. It keeps a file from being opened only when that was asked for before the addition.
  const applyAddition = (during, change) => {
    const isEarlier = reading && reading !== during && isUnchanged(reading);
    change();
    if (isEarlier) reading.before = work();
  };
  // Puts a document in the place of the current one, which stays as an earlier project. Returns whether it did. `names` are
  // the files that wait for that, `note` tells about this one, and `notes` and `aside` are those of loadPdf().
  const adoptDocument = async (doc, name, own, { names = [name], note = '', notes = [], aside = '' } = {}) => {
    autosave.interrupt();
    const bytes = await saveDocument(doc);
    if (own !== opened) return false;
    const view = await openPreview(doc, bytes), missing = await previewNote(doc, view);
    // Pages that are being added belong to the document on the screen, so they come first.
    for (let last; last !== adding;) { last = adding; await last; }
    if (own !== opened) { close(view); return false; }
    if (!isUnchanged(reading)) {
      close(view);
      autosave.keepWork();
      const [verb, them] = names.length === 1 ? ['was', 'it'] : ['were', 'them'];
      say(sentence(...notes, `${new Intl.ListFormat('en').format(names)} ${verb} not opened, because you changed the document in the meantime. Open ${them} again to replace the document.`, aside));
      return false;
    }
    autosave.startNew();
    // The file name of the last document and what was printed onto it do not belong to this one.
    if (workDoc) for (const [sel, value] of initial) setField(sel, value);
    showOpacity();
    workDoc = doc;
    documentName = name;
    showSource(view);
    order = workDoc.getPages().map((_, i) => ({ src: i, rot: 0, crop: null }));
    annotations = order.map(() => blankAnno());
    selected = 0;
    selectedSet = new Set(order.length ? [0] : []);
    resetHistory();
    syncMetaInputs();
    notes.push(note, missing);
    say(sentence(`Loaded ${name} — ${count(order.length, 'page')}.`, ...new Set(notes), aside));
    await refreshAll();
    autosave.flush();
    return true;
  };
  // Opens the first of these files that can be opened and returns those behind it, or none when no file was opened. `notes`
  // collects what to know about each file, for the message about the next one, and `aside` tells about the choice.
  const loadPdf = async (files, { notes = [], aside = '' } = {}) => {
    say('Loading PDF…');
    autosave.interrupt();
    const own = ++opened;
    reading = { before: work() };
    for (const [i, file] of files.entries()) {
      try {
        const found = await readPdf(file);
        if (own !== opened) return [];
        if (found) return await adoptDocument(found.doc, file.name, own, { names: files.slice(i).map(({ name }) => name), note: found.note, notes, aside }) ? files.slice(i + 1) : [];
        notes.push(`${file.name} was not opened, because it needs a password.`);
      } catch (error) { notes.push(...unread(file, 'opened', error)); }
      if (own !== opened) return [];
    }
    const resumed = autosave.resume();
    const now = opened;
    await resumed;
    if (now === opened) say(sentence(...new Set(notes), aside));
    return [];
  };
  onFiles($('[data-open]'), ([file]) => loadPdf([file]), { keep: true });
  const addBlankPage = (afterIndex = null) => inTurn(async during => {
    const doc = workDoc;
    if (!doc) { say('Open a PDF first.'); return; }
    try {
      const src = doc.getPageCount();
      // As large as the last page. A PDF page can be 14400 points long.
      const { w, h } = order.length ? finalSize(order.length - 1) : { w: 612, h: 792 }, fit = Math.min(1, 14400 / Math.max(w, h));
      doc.addPage([w, h].map(side => Math.max(3, Math.round(side * fit * 100) / 100)));
      const view = await openPreview(doc, await saveDocument(doc));
      // A merge was undone, or an earlier project opened.
      if (left || workDoc !== doc) { close(view); if (!left) say('The blank page was not added, because you changed the document in the meantime. Add it again.'); return; }
      let at;
      applyAddition(during, () => {
        finishDrag();
        pushHistory('Add blank page');
        showSource(view, src);
        at = afterIndex == null ? order.length : clampN(afterIndex + 1, 0, order.length);
        order.splice(at, 0, { src, rot: 0, crop: null });
        annotations.splice(at, 0, blankAnno());
        selected = at;
        selectedSet = new Set([at]);
      });
      renderThumbs();
      revealCard();
      await refreshAll();
      say('Blank page added at position ' + (at + 1) + '.');
    } catch (error) { if (!left) say(loadProblem(error) || 'Could not add a page.'); }
  });
  $('[data-add-blank]').addEventListener('click', () => addBlankPage());
  $('[data-add-blank2]').addEventListener('click', () => addBlankPage());
  // `notes` and `aside` as for loadPdf()
  const mergePdf = (file, { notes = [], aside = '' } = {}) => {
    if (!workDoc) { say('Open a PDF first, then merge into it.'); return undefined; }
    const begin = () => say(`Merging ${file.name}…`);
    begin();
    return inTurn(async during => {
      if (!left) begin(); // It can have waited for another one.
      const main = workDoc;
      const refuse = (...why) => { notes.push(...why); say(sentence(...new Set(notes), aside)); };
      const because = why => refuse(`${file.name} was not merged, because ${why}`);
      try {
        const extra = await readPdf(file);
        if (left) return;
        if (!extra) { because('it needs a password.'); return; }
        const sources = [main, extra.doc].flatMap(source => source.getPageIndices().map(index => ({ document: source, index })));
        const { document, report } = await assemblePdf(sources, { main });
        const view = await openPreview(document, await saveDocument(document)), missing = await previewNote(document, view, main.getPageCount());
        if (left || workDoc !== main) { close(view); if (!left) because('you changed the document in the meantime. Merge it again.'); return; }
        applyAddition(during, () => {
          finishDrag();
          pushHistory('Merge PDF');
          const base = main.getPageCount(), added = extra.doc.getPageIndices();
          showSource(view, base);
          workDoc = document;
          order.push(...added.map(i => ({ src: base + i, rot: 0, crop: null })));
          annotations.push(...added.map(() => blankAnno()));
        });
        notes.push(assemblyNote(report), extra.note, missing);
        say(sentence(`Merged ${file.name} — now ${order.length} pages.`, ...new Set(notes), aside));
        await refreshAll();
      } catch (error) { if (!left) refuse(...unread(file, 'merged', error)); }
    });
  };
  onFiles($('[data-merge-file]'), ([file]) => mergePdf(file));
  // Files from the desktop: a PDF on the rail is added to the document, elsewhere it is opened, and a picture is a stamp.
  host.addEventListener('drop', async event => {
    const files = [...(event.dataTransfer?.files || [])], pdfs = files.filter(file => /pdf$/i.test(file.type) || /\.pdf$/i.test(file.name));
    if (!pdfs.length && !(files.length && isPicture(files[0]) && order.length)) return;
    event.preventDefault();
    event.stopPropagation();
    const isAre = number => number === 1 ? 'is' : 'are', others = files.length - pdfs.length;
    if (!pdfs.length) { if (await loadStamp(files[0], files.length > 1 && `Only ${files[0].name} was taken, because there is one stamp at a time.`)) setAnnoTool('image'); return; }
    const ignored = others && `${count(others, 'file')} ${isAre(others)} not a PDF and ${isAre(others)} not used.`;
    const toList = event.target.closest('.pdf-pages-rail, [data-merge-file]'), [first, ...more] = pdfs;
    if (!toList) {
      const waiting = more.length === 1 ? `${more[0].name} was not opened, because one PDF is open at a time. Drop it` : more.length && `The other ${more.length} PDFs were not opened, because one is open at a time. Drop them`;
      loadPdf([first], { aside: sentence(waiting && `${waiting} on the page list to add ${more.length === 1 ? 'it' : 'them'} to the document.`, ignored) });
      return;
    }
    const about = { notes: [], aside: ignored };
    for (const file of workDoc ? pdfs : await loadPdf(pdfs, about)) if (!left) await mergePdf(file, about);
  });
  const movePageTo = async (from, to) => {
    if (from === to || from < 0 || to < 0 || from >= order.length || to >= order.length) return;
    finishDrag();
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
    finishDrag();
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
    showPresets(grid, PRESETS.map(([name, w, h, display]) => {
      const active = Number(wIn.value) === w && Number(hIn.value) === h;
      const glyph = w === h ? '◼' : w > h ? '▭' : '▯';
      return `<button type="button" class="create-preset ${active ? 'is-active' : ''}" data-preset="${w}x${h}" title="${w} × ${h} pt"><span class="preset-glyph">${glyph}</span><strong>${name}</strong><small>${display}</small></button>`;
    }).join(''));
    grid.querySelectorAll('[data-preset]').forEach(btn => btn.addEventListener('click', () => {
      const [w, h] = btn.dataset.preset.split('x').map(Number);
      wIn.value = String(w); hIn.value = String(h);
      renderPresets(); updateCreateSummary();
    }));
  };
  const inchFmt = pt => { const v = Number(pt) / 72; return (Math.round(v * 100) / 100).toString(); };
  const createSize = () => {
    const [w, h] = [['w', 612], ['h', 792]].map(([side, usual]) => clampN(Math.round(Number($(`[data-create-${side}]`).value) || usual), 72, 2880));
    return { w, h, n: clampN(Math.round(Number($('[data-create-pages]').value) || 1), 1, 100) };
  };
  const updateCreateSummary = () => {
    const { w, h, n } = createSize();
    if (w !== h) $('[data-create-orient]').value = w > h ? 'landscape' : 'portrait';
    $('[data-create-summary]').textContent = `${inchFmt(w)} × ${inchFmt(h)} in (${w} × ${h} pt) · ${count(n, 'blank page')}`;
  };
  const createDialog = makeDialog(dialog, { closer: '[data-create-close]', first: '[data-create-name]', submit: '[data-create-go]' });
  const openCreateDialog = () => { renderPresets(); updateCreateSummary(); createDialog.open(); };
  const closeCreateDialog = createDialog.close;
  $('[data-create-open]').addEventListener('click', openCreateDialog);
  host.querySelectorAll('[data-create-tab]').forEach(btn => btn.addEventListener('click', () => {
    host.querySelectorAll('[data-create-tab]').forEach(b => b.setAttribute('aria-selected', String(b === btn)));
    $('[data-create-presets]').style.display = btn.dataset.createTab === 'custom' ? 'none' : '';
  }));
  $('[data-create-w]').addEventListener('input', () => { renderPresets(); updateCreateSummary(); });
  $('[data-create-h]').addEventListener('input', () => { renderPresets(); updateCreateSummary(); });
  $('[data-create-pages]').addEventListener('input', updateCreateSummary);
  $('[data-create-orient]').addEventListener('change', event => {
    const { w, h } = createSize();
    if (w !== h && (event.target.value === 'landscape') !== w > h) { $('[data-create-w]').value = h; $('[data-create-h]').value = w; }
    renderPresets();
    updateCreateSummary();
  });
  $('[data-create-go]').addEventListener('click', async () => {
    autosave.interrupt();
    const own = ++opened;
    reading = { before: work() };
    try {
      await ensureLibs();
      const { w, h, n: pages } = createSize();
      const name = $('[data-create-name]').value.trim() || 'Untitled document';
      const doc = await lib.PDFDocument.create();
      for (let i = 0; i < pages; i++) doc.addPage([w, h]);
      doc.setTitle(name);
      doc.setProducer('LocalKit PDF Studio');
      doc.setCreationDate(new Date());
      doc.setModificationDate(new Date());
      const isShown = await adoptDocument(doc, name, own);
      closeCreateDialog();
      if (!isShown) return;
      say(`Created "${name}" — ${count(pages, 'blank page')} at ${inchFmt(w)}×${inchFmt(h)} in (${w}×${h} pt).`);
    } catch (error) {
      if (own !== opened) return;
      autosave.resume();
      say(loadProblem(error) || 'Could not create that document.');
    }
  });
  const shapeGroup = t => (t === 'rect' || t === 'ellipse' || t === 'line') ? 'shape' : t === 'highlight' ? 'highlight' : t;
  const setAnnoTool = next => {
    annoTool = next;
    if (next !== 'select') pick(null);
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
    $('[data-place-line]').hidden = next !== 'line';
    $('[data-place-box]').hidden = next === 'line';
    $('[data-annotations]').style.pointerEvents = next === 'select' ? 'auto' : 'none';
    $('[data-scribble]').style.pointerEvents = 'none';
    $('[data-preview]').style.cursor = next === 'draw' || next === 'rect' || next === 'ellipse' || next === 'line' || next === 'highlight' ? 'crosshair' : next === 'hand' ? 'grab' : next === 'select' ? 'default' : 'copy';
  };
  host.querySelectorAll('[data-pdf-tool]').forEach(btn => btn.addEventListener('click', () => setAnnoTool(btn.dataset.pdfTool)));
  // A stamp keeps a PNG or JPEG file as it is, so that the exported file grows by no more than that, unless
  // pictureForPDF() has to change its colours, which is done once, here. Other pictures are stored anew: photos as JPEG,
  // small and see-through ones as PNG, which are limited to 300 dpi on a Letter page.
  const readStamp = async file => {
    const bitmap = await pictureOf(file, { side: 1200 });
    try {
      if (['PNG', 'JPEG'].includes(await contentFormat(file))) {
        const { data, type } = await pictureForPDF(file, file.name);
        return { blob: new Blob([data], { type }), width: bitmap.width, height: bitmap.height };
      }
      const draw = scale => {
        const canvas = canvasOf(bitmap.width * scale, bitmap.height * scale);
        drawSmooth(canvas.getContext('2d'), bitmap, 0, 0, canvas.width, canvas.height);
        return canvas;
      };
      const longest = Math.max(bitmap.width, bitmap.height), full = draw(1);
      const isPhoto = bitmap.width * bitmap.height > 1e6 && isOpaque(full.getContext('2d').getImageData(0, 0, full.width, full.height).data);
      const canvas = !isPhoto && longest > 2550 ? draw(2550 / longest) : full;
      const blob = await imageBlob(canvas, isPhoto ? 'JPEG' : 'PNG', 92);
      return { blob, width: canvas.width, height: canvas.height, note: canvas === full ? '' : `It was reduced from ${bitmap.width} × ${bitmap.height} to ${canvas.width} × ${canvas.height} pixels. ` };
    } finally { bitmap.close(); }
  };
  const openStamp = fileOpener(readStamp, say);
  const loadStamp = async (file, aside = '') => {
    const stamp = await openStamp(file);
    if (!stamp) return false;
    const { note = '', ...picture } = stamp;
    pendingStamp = picture;
    say(sentence(`Stamp image ready. ${note}Click the page or press Add to page to place it.`, aside));
    return true;
  };
  onFiles($('[data-stamp-file]'), ([file]) => loadStamp(file), { keep: true });
  $('[data-clear-anno]').addEventListener('click', () => {
    if (!order.length) return;
    pushHistory('Clear annotations');
    annotations[selected] = blankAnno();
    renderPreview();
    say('Page annotations cleared.');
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
    showCrop(NO_CROP, 0);
    renderPreview();
    renderThumbs();
  });
  $('[data-apply-meta]').addEventListener('click', () => {
    if (!workDoc) { say('Open a PDF first.'); return; }
    const values = metaValues(), info = documentInfo(workDoc);
    if (META.some((name, i) => values[i].trim() !== info[name].replace(/[\r\n]/g, '').trim())) {
      pushHistory('Apply metadata');
      writeInfo(workDoc, values);
      saveDocument(workDoc);
      autosave.schedule();
    }
    say('Metadata applied. It saves on export.');
  });
  // ---- New marks, as the fields of their tool describe them. Without a text or picture there is a message and no mark.
  const newText = () => {
    const str = $('[data-anno-text]').value.trim();
    if (!str) { say('Type annotation text first.'); return null; }
    return { str, size: Math.max(1, Number($('[data-anno-size]').value) || 18), color: $('[data-anno-color]').value, turn: order[selected].rot % 360 };
  };
  const newStamp = () => {
    if (!pendingStamp) { say('Choose a stamp image first.'); return null; }
    const turn = order[selected].rot % 360, width = turnedSize(pageSize(selected), turn).w * clampN(Number($('[data-stamp-width]').value) || 33, 5, 100) / 100;
    return { w: width, h: width * pendingStamp.height / pendingStamp.width, stamp: pendingStamp, turn };
  };
  // Puts the upper left corner of a new text or picture somewhere on the page as it is seen, or as near as it fits.
  const putMark = (mark, x, y) => Object.assign(mark, { x, y }, mark.stamp && { x: Math.min(x, Math.max(0, turnedSize(pageSize(selected), mark.turn).w - mark.w)) });
  const placedNote = mark => mark.str !== undefined && isTooWide(mark, pageSize(selected)) && wideNote(1);
  const newShape = tool => {
    if (tool === 'highlight') return { kind: 'rect', color: '#ffe45e', width: 0, fillOnly: true, opacity: clampN(Number($('[data-hl-opacity]').value) || 35, 10, 80) / 100 };
    return { kind: tool, color: $('[data-shape-color]').value, width: Math.max(1, Number($('[data-shape-size]').value) || 2), opacity: 1, ...(tool !== 'line' && { fill: $('[data-shape-fill]').checked }) };
  };
  const ADDS = { text: ['texts', 'Add text annotation'], image: ['images', 'Add image stamp'] };
  // Puts the mark of the current tool where the fields for the place say, or as near as it fits on the page.
  const addMark = async () => {
    if (!order.length) { say('Open a PDF first.'); return; }
    finishDrag();
    const panel = $(`[data-opt-pdf="${shapeGroup(annoTool)}"]`), size = pageSize(selected), { rot } = order[selected], seen = turnedSize(size, rot);
    const along = (name, side) => clampN(Number(panel.querySelector(`[data-place-${name}]`).value) || 0, 0, 100) / 100 * seen[side];
    const mark = annoTool === 'text' ? newText() : annoTool === 'image' ? newStamp() : newShape(annoTool);
    if (!mark) return;
    if (annoTool === 'line') {
      const [from, to] = ['from', 'to'].map(end => placeOnPage(along(end + '-left', 'w'), along(end + '-top', 'h'), rot, size));
      if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 1) { say('The line starts and ends at the same place. Change one of the ends.'); return; }
      Object.assign(mark, { x: from[0], y: from[1], x2: to[0], y2: to[1] });
    } else if (!mark.kind) putMark(mark, along('left', 'w'), along('top', 'h'));
    else {
      const box = { w: Math.max(1, along('width', 'w')), h: Math.max(1, along('height', 'h')) };
      const x = clampN(along('left', 'w'), 0, Math.max(0, seen.w - box.w)), y = clampN(along('top', 'h'), 0, Math.max(0, seen.h - box.h));
      const [a, b] = [placeOnPage(x, y, rot, size), placeOnPage(x + box.w, y + box.h, rot, size)];
      const [w, h] = [0, 1].map(side => Math.abs(a[side] - b[side]));
      Object.assign(mark, { x: Math.max(0, Math.min(a[0], b[0])), y: Math.max(0, Math.min(a[1], b[1])), w, h });
    }
    const [list, label] = ADDS[annoTool] || ['shapes', 'Add ' + annoTool], page = order[selected];
    pushHistory(label);
    ensureAnno(selected)[list].push(mark);
    say(sentence(`${nameOf(mark)} added to page ${selected + 1}, ${placeText(mark)}. The arrow keys move it.`, placedNote(mark)));
    await renderPreview();
    if (left || order[selected] !== page) return;
    focusMark(mark);
    const el = document.activeElement;
    if (marks.has(el)) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  host.querySelectorAll('[data-opt-pdf]').forEach(panel => {
    const button = panel.querySelector('[data-add-mark]');
    if (!button) return;
    // Another place, text or page is another mark.
    const add = onePress(addMark, () => [annoTool, order[selected]?.src, selected, ...[...panel.querySelectorAll('input')].map(input => input.type === 'checkbox' ? input.checked : input.value)]);
    button.addEventListener('click', add);
    onEnter(panel, add);
  });
  // How far a mark can be moved from where it was at `start`, in its own x and y. The first corner of a shape stays on the
  // page, and a text or picture stays whole. A mark that is outside is not put back by a movement in another direction.
  const NOWHERE = { w: 0, h: 0 }; // for turning a distance instead of a place
  const within = (start, dx, dy) => {
    const size = pageSize(selected), limit = (value, at, end) => clampN(value, Math.min(0, -at), Math.max(0, end - at));
    if (start.kind) return [limit(dx, Math.min(start.x, start.x2 ?? start.x), size.w), limit(dy, Math.min(start.y, start.y2 ?? start.y), size.h)];
    const seen = turnedSize(size, turnOf(start)), { w, h } = sizeOf(start), [x, y] = placeSeen(dx, dy, turnOf(start), NOWHERE);
    return [limit(x, start.x, seen.w - w), limit(y, start.y, seen.h - h)];
  };
  const moveMark = (el, item, start, dx, dy) => {
    item.x = start.x + dx;
    item.y = start.y + dy;
    if (item.kind === 'line') { item.x2 = start.x2 + dx; item.y2 = start.y2 + dy; }
    placeMark(el, item, previewScale());
  };
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  let keyMove = null; // { step, item }: what the arrow keys moved last, and its step in the history
  const deleteMark = () => {
    if (order.length && marked !== order[selected]) return; // The marks of this page are not shown yet.
    finishDrag();
    const item = picked, anno = ensureAnno(selected);
    if (!item) { say('Click a text, image stamp, shape or highlight with the Select tool first.'); return; }
    pushHistory('Delete annotation');
    for (const list of ['texts', 'images', 'shapes']) anno[list] = anno[list].filter(mark => mark !== item);
    // The next mark must not get the focus, because the key would delete it as well.
    if (document.activeElement.matches('[data-delete-mark], [data-annotations] > *')) leaveMarks();
    pick(null);
    renderPreview();
    say(`${nameOf(item)} deleted from page ${selected + 1}. Undo brings it back.`);
  };
  $('[data-delete-mark]').addEventListener('click', deleteMark);
  $('[data-annotations]').addEventListener('focusin', event => pick(marks.get(event.target) || null));
  $('[data-annotations]').addEventListener('keydown', event => {
    const el = event.target, item = marks.get(el), arrow = ARROWS[event.key];
    if (!item || dragState || marked !== order[selected] || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') { event.preventDefault(); leaveMarks(); pick(null); return; }
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); pick(item); deleteMark(); return; }
    if (!arrow) return;
    event.preventDefault();
    // In points of the page, in the direction in which the page is seen
    const far = event.shiftKey ? 10 : 1, [x, y] = placeOnPage(arrow[0] * far, arrow[1] * far, order[selected].rot);
    const start = { ...item, ...(!item.kind && cornerOf(item, pageSize(selected))) }, [dx, dy] = within(start, x, y);
    if (!dx && !dy) return;
    if (keyMove?.item === item && keyMove.step === past.at(-1)) clearDownload();
    else { pushHistory('Move annotation'); keyMove = { item, step: past.at(-1) }; }
    keyMoves++;
    moveMark(el, item, start, dx, dy);
    nameMark(el, item);
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    autosave.schedule();
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => { if ([...marks.values()].includes(item)) say(`${nameOf(item)} moved: ${placeText(item)}.`); }, 400);
  });
  const innerEl = $('[data-inner]');
  // The mark that a pointer gets: the one that it is on, or else the nearest of those that are so thin or small that a place
  // of 24 pixels, or 44 for a finger, is kept around them. Where such a mark lies on top of a larger one, it has that place
  // there too, but no more than leaves half of the larger one to grab. `at` is an event or a touch.
  const markAt = (at, isTouch = at.pointerType === 'touch') => {
    // Not at.target: for a finger Chromium puts a neighbour there that is a few pixels away.
    const found = document.elementFromPoint(at.clientX, at.clientY)?.closest('[data-annotations] > *'), hit = marks.has(found) ? found : null;
    const p = toPoints(at), scale = previewScale(), all = [...marks], [px, py] = [p.x * scale, p.y * scale];
    // A mark as a box to the right of the middle of its left side. A line is turned around that place, a text or picture
    // around its upper left corner.
    const shapeOf = (el, item) => {
      const isLine = item.kind === 'line', angle = isLine ? Math.atan2(item.y2 - item.y, item.x2 - item.x) : -turnOf(item) * Math.PI / 180, half = el.offsetHeight / 2;
      return { angle, long: el.offsetWidth, half, x: el.offsetLeft - (isLine ? 0 : Math.sin(angle) * half), y: el.offsetTop + (isLine ? 1 : Math.cos(angle)) * half };
    };
    const seenFrom = ({ angle, x, y }, atX, atY) => [(atX - x) * Math.cos(angle) + (atY - y) * Math.sin(angle), (atY - y) * Math.cos(angle) - (atX - x) * Math.sin(angle)];
    const below = hit && shapeOf(hit, marks.get(hit)), most = Math.min(isTouch ? 22 : 12, below ? Math.min(below.long, below.half * 2) / 4 : Infinity);
    let nearest = null, least = Infinity;
    for (const [el, item] of hit ? all.slice(all.findIndex(([el]) => el === hit) + 1) : all) {
      const own = shapeOf(el, item), [along, across] = seenFrom(own, px, py);
      const beside = [Math.max(-along, along - own.long), Math.abs(across) - own.half], reach = half => Math.max(0, most - (item.kind === 'line' ? 0 : half));
      const away = Math.hypot(...beside.map(distance => Math.max(0, distance)));
      if (beside[0] > reach(own.long / 2) || beside[1] > reach(own.half) || away > least) continue;
      if (below) {
        // Only where its nearest place is on the larger mark
        const [a, b] = [clampN(along, 0, own.long), clampN(across, -own.half, own.half)], [cos, sin] = [Math.cos(own.angle), Math.sin(own.angle)];
        const [x, y] = seenFrom(below, own.x + a * cos - b * sin, own.y + a * sin + b * cos);
        if (x < 0 || x > below.long || Math.abs(y) > below.half) continue;
      }
      nearest = el;
      least = away;
    }
    return nearest || hit;
  };
  // A finger that moves a mark does not scroll the page. The style sheet says that only for a finger on the mark itself.
  innerEl.addEventListener('touchstart', event => {
    if (annoTool === 'select' && order.length && event.touches.length === 1 && markAt(event.touches[0], true)) event.preventDefault();
  }, { passive: false });
  // One mark, stroke, shape or crop is drawn or moved at a time, by one pointer. The pointer is captured by innerEl, which
  // stays in the page, so that its events arrive also when it leaves the page.
  innerEl.addEventListener('pointerdown', event => {
    if (dragState && dragState.pointerId === event.pointerId) finishDrag();
    // A page that is not shown yet
    const isLate = () => shown?.page !== pages[order[selected].src] || marked !== order[selected];
    // Another finger or mouse button
    if (!order.length || dragState || event.button > 0 || isLate()) return;
    const el = annoTool === 'select' ? markAt(event) : null, item = marks.get(el);
    if (annoTool === 'select' && !item) { pick(null); return; }
    // A page number that is still being typed counts first. When it turns the page, the press does nothing else.
    if (annoTool !== 'hand') jump.blur();
    if (isLate()) return;
    const p = toPoints(event), { pointerId } = event;
    const anno = ensureAnno(selected);
    try { innerEl.setPointerCapture(pointerId); } catch { /* synthetic */ }
    if (item) {
      event.preventDefault();
      el.focus({ preventScroll: true });
      if (!item.kind) Object.assign(item, cornerOf(item, pageSize(selected)));
      dragState = { pointerId, item, el, from: p, start: { ...item }, pushed: false };
      return;
    }
    if (annoTool === 'hand') {
      const wrapEl = $('[data-preview-wrap]');
      dragState = { pointerId, pan: { x: event.clientX, y: event.clientY, sl: wrapEl.scrollLeft, st: wrapEl.scrollTop } };
      return;
    }
    if (annoTool === 'crop') {
      dragState = { pointerId, cropStart: p };
      return;
    }
    if (annoTool === 'text') {
      const text = newText();
      if (!text) return;
      pushHistory('Add text annotation');
      anno.texts.push(putMark(text, ...placeSeen(p.x, p.y, text.turn, pageSize(selected))));
      renderPreview();
      if (placedNote(text)) say(placedNote(text));
      return;
    }
    if (annoTool === 'image') {
      const stamp = newStamp();
      if (!stamp) return;
      pushHistory('Add image stamp');
      anno.images.push(putMark(stamp, ...placeSeen(p.x, p.y, stamp.turn, pageSize(selected))));
      renderPreview();
      return;
    }
    if (annoTool === 'draw') {
      dragState = { pointerId, stroke: { color: $('[data-draw-color]').value, width: Math.max(1, Number($('[data-pen-size]').value) || 3), points: [] } };
      drawTo(p);
      return;
    }
    if (annoTool === 'rect' || annoTool === 'ellipse' || annoTool === 'line' || annoTool === 'highlight') {
      dragState = { pointerId, shapeKind: annoTool, start: p, el: document.createElement('div') };
      dragState.el.className = 'shape-preview';
      innerEl.append(dragState.el);
    }
  });
  const previewScale = () => (shown || $('[data-preview]')).width / pageSize(selected).w;
  const drawTo = p => {
    const { points } = dragState.stroke, [x, y] = [p.x, p.y].map(value => Math.round(value * 100) / 100);
    if (points.at(-2) === x && points.at(-1) === y) return;
    points.push(x, y);
    paintStroke($('[data-scribble]').getContext('2d'), dragState.stroke, pixelScale(), Math.max(0, points.length - 4));
  };
  const normRect = (a, b, event) => {
    let x2 = b.x, y2 = b.y;
    if (event.shiftKey) { const side = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)); x2 = a.x + Math.sign(b.x - a.x || 1) * side; y2 = a.y + Math.sign(b.y - a.y || 1) * side; }
    return { x: Math.min(a.x, x2), y: Math.min(a.y, y2), w: Math.abs(x2 - a.x), h: Math.abs(y2 - a.y), x2, y2 };
  };
  innerEl.addEventListener('pointermove', event => {
    if (!dragState || !order.length || event.pointerId !== dragState.pointerId) return;
    // The button was released where the page could not notice it.
    if (event.pointerType && !event.buttons) { finishDrag(); return; }
    const wrapEl = $('[data-preview-wrap]');
    if (dragState.pan) {
      wrapEl.scrollLeft = dragState.pan.sl - (event.clientX - dragState.pan.x);
      wrapEl.scrollTop = dragState.pan.st - (event.clientY - dragState.pan.y);
      return;
    }
    const p = toPoints(event);
    if (dragState.item) {
      const { item, el, from, start } = dragState, [dx, dy] = within(start, p.x - from.x, p.y - from.y);
      if (!dragState.pushed && !dx && !dy) return;
      if (!dragState.pushed) { pushHistory('Move annotation', true); dragState.pushed = true; }
      moveMark(el, item, start, dx, dy);
      return;
    }
    if (dragState.stroke) { drawTo(p); return; }
    if (dragState.shapeKind) {
      const scale = previewScale();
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
      const scale = previewScale();
      const box = $('[data-crop-box]');
      box.hidden = false;
      box.style.left = r.x * scale + 'px'; box.style.top = r.y * scale + 'px';
      box.style.width = Math.max(2, r.w * scale) + 'px'; box.style.height = Math.max(2, r.h * scale) + 'px';
      const { w, h } = pageSize(selected);
      showCrop({ t: Math.round(r.y / h * 100), b: Math.round((h - (r.y + r.h)) / h * 100), l: Math.round(r.x / w * 100), r: Math.round((w - (r.x + r.w)) / w * 100) }, order[selected].rot);
      dragState.rect = r;
    }
  });
  const finishDrag = () => {
    if (!dragState) return;
    const st = dragState;
    dragState = null;
    if (st.stroke) {
      pushHistory('Draw ink');
      ensureAnno(selected).ink.push(st.stroke);
      renderPreview();
      return;
    }
    if (st.shapeKind) {
      st.el?.remove();
      const anno = ensureAnno(selected);
      if (st.rect && (Math.max(st.rect.w, st.rect.h) > 4 || st.shapeKind === 'line')) {
        pushHistory('Add ' + st.shapeKind);
        for (const side of ['w', 'h']) st.rect[side] = Math.max(1, st.rect[side]);
        const { x, y, w, h, x2, y2 } = st.rect;
        anno.shapes.push({ ...newShape(st.shapeKind), ...(st.shapeKind === 'line' ? { x: st.start.x, y: st.start.y, x2, y2 } : { x, y, w, h }) });
      } else say('Drag on the page to draw the shape.');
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
      cropShown = null; // the fields followed the pointer
      renderPreview();
      return;
    }
    if (!st.item) return;
    if (st.pushed) clearDownload();
    renderPreview();
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) innerEl.addEventListener(type, event => { if (event.pointerId === dragState?.pointerId) finishDrag(); });
  $('[data-hl-opacity]').addEventListener('input', e => { $('[data-hl-opacity-value]').textContent = e.target.value + '%'; });
  $('[data-stamp-wm-opacity]').addEventListener('input', showOpacity);
  let zoomTimer = null;
  const scheduleZoomRender = () => { clearTimeout(zoomTimer); zoomTimer = setTimeout(() => renderPreview(), 90); };
  $('[data-zoom-slider]').addEventListener('input', e => { zoomFit = false; zoomScale = Number(e.target.value) / 100; syncZoomReadout(); scheduleZoomRender(); });
  $('[data-zoom-fit]').addEventListener('click', () => { zoomFit = true; syncZoomReadout(); renderPreview(); });
  $('[data-zoom-actual]').addEventListener('click', () => { zoomFit = false; zoomScale = 1; syncZoomReadout(); renderPreview(); });
  $('[data-page-prev]').addEventListener('click', () => goToPage(selected - 1));
  $('[data-page-next]').addEventListener('click', () => goToPage(selected + 1));
  jump.addEventListener('input', () => { isJumpTyped = true; });
  jump.addEventListener('change', () => { isJumpTyped = false; goToPage(Number(jump.value) - 1 || 0); });
  jump.addEventListener('blur', () => { isJumpTyped = false; if (order.length) jump.value = selected + 1; });
  let resizeTimer = null;
  const drawAgain = () => {
    if (zoomFit || (shown && shown.pixels !== pixelsFor(shown.width, pageSize(selected)))) renderPreview();
    sharpenThumbs();
  };
  const resizeObs = new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(drawAgain, 160); });
  resizeObs.observe($('[data-preview-wrap]'));
  // The zoom of the browser or a move to another screen changes how many pixels there are.
  let screenIs = null;
  const onDensity = () => {
    screenIs?.removeEventListener('change', onDensity);
    screenIs = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
    screenIs.addEventListener('change', onDensity);
    drawAgain();
  };
  onDensity();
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
    { keys: 'Arrow keys', label: 'Move the selected mark (Shift: ten times as far)' },
    { keys: ['Delete', 'Backspace'], label: 'Delete the selected mark' },
    { keys: 'Space', label: 'On a thumbnail: add its page to the selection or take it out' },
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
  // `ending` keeps a part of the document from getting the name of the whole one.
  const exportName = (fallback, ending = '') => {
    const typed = $('[data-export-name]').value.trim().replace(/\.pdf$/i, '');
    return fileName(typed + (typed && ending), { fallback }) + '.pdf';
  };
  // Where the marks of a page are, for layUnder()
  const shapesOf = (anno, { w, h }) => {
    const shapes = [
      ...anno.texts.map(t => outlineOf(t, { w, h }, { w: sizeOf(t).w, h: t.size * 1.2 })),
      ...anno.images.map(im => outlineOf(im, { w, h })),
      ...anno.shapes.flatMap(s => s.kind === 'line' ? [lineShape(s.x, s.y, s.x2, s.y2, s.width)] : s.fillOnly || s.fill ? [boxShape(s.x, s.y, s.w, s.h)] : frameShapes(s.x, s.y, s.w, s.h, s.width, s.kind === 'ellipse')),
      ...anno.ink.flatMap(({ width, points }) => Array.from({ length: Math.max(1, points.length / 2 - 1) }, (_, i) => lineShape(points[i * 2], points[i * 2 + 1], points[i * 2 + 2] ?? points[0], points[i * 2 + 3] ?? points[1], width))),
    ];
    if (anno.scribble) {
      // The ink of version 1.1.0 is a picture as large as the page: every row of it that is not empty, in pieces.
      const canvas = canvasOf(200, Math.max(1, Math.round(200 * h / w))), ctx = canvas.getContext('2d'), { width, height } = canvas;
      drawSmooth(ctx, anno.scribble.bitmap, 0, 0, width, height);
      const { data } = ctx.getImageData(0, 0, width, height), isInk = (x, y) => x < width && data[(y * width + x) * 4 + 3] > 8;
      for (let y = 0; y < height; y++) for (let x = 0, end; x < width; x = end + 1) {
        end = x;
        while (isInk(end, y)) end++;
        if (end > x) shapes.push(boxShape(x * w / width, y * h / height, (end - x) * w / width, h / height));
      }
    }
    return shapes;
  };
  // Everything that an export needs, as it is now. The document can be changed while the file is being made.
  const exportState = () => ({ ...snap(), stamps: stampFields(), info: metaValues() });
  // `part`: the pages leave the document, so its attachments stay behind. `first` and `total` number the pages: how many
  // come before these, and how many there are.
  const buildPdf = async (state, indices, { part = false, source = state.workDoc, first = 0, total = indices.length } = {}) => {
    const { stamps } = state, isStamped = hasStamps(stamps);
    const { document: out, report } = await assemblePdf(indices.map(idx => ({ document: source, index: state.order[idx].src })), { part });
    const hasText = isStamped || indices.some(idx => state.annotations[idx]?.texts.length);
    const notes = indices.flatMap(idx => state.annotations[idx]?.texts.map(({ str }) => str) || []);
    const [write] = hasText ? await Promise.all([
      textWriter(out, { plain: [...notes, stamps.header, stamps.footer, stamps.numbers && 'Page 0123456789 of'], bold: [stamps.watermark] }),
      loadStampFonts(stamps), textFonts(notes),
    ]) : [];
    const laid = await pdfSource(out), covered = { fields: 0, notes: 0, above: 0 };
    let wide = 0;
    // Fields and annotations would lie above everything that is drawn here.
    const lay = async (n, shapes, options) => {
      const found = await layUnder(laid, n, shapes, options);
      for (const name of Object.keys(covered)) covered[name] += found[name];
      for (const name of ['lost', 'older', 'unformatted']) report[name] += found[name] || 0;
      if (found.pictures) report.pictures = true;
      if (found.missing) report.missing = [...new Set([...report.missing || [], ...found.missing])];
    };
    const pictures = new Map(); // a picture that is used more than once is stored once
    const embed = ({ blob }) => {
      if (!pictures.has(blob)) pictures.set(blob, pictureForPDF(blob, 'A picture on the page').then(picture => embedPicture(out, picture)));
      return pictures.get(blob);
    };
    for (let n = 0; n < indices.length; n++) {
      const idx = indices[n];
      const item = state.order[idx];
      const page = out.getPage(n);
      const anno = state.annotations[idx] || blankAnno();
      if (isMarked(anno)) { const { width: w, height: h } = pageView(page); await lay(n, shapesOf(anno, { w, h })); }
      if (isMarked(anno)) await drawOnView(page, async ({ width: pw, height: ph }) => {
        // Both are drawn from their lower left corner.
        const start = item => { const [x, y] = outlineOf(item, { w: pw, h: ph })[3]; return { x, y: ph - y }; };
        for (const t of anno.texts) {
          if (isTooWide(t, { w: pw, h: ph })) wide++;
          await write(page, t.str, { ...start(t), size: t.size, color: t.color, angle: turnOf(t) });
        }
        for (const im of anno.images) page.drawImage(await embed(im.stamp), { ...start(im), width: im.w, height: im.h, rotate: lib.degrees(turnOf(im)) });
        for (const s of anno.shapes) {
          if (s.kind === 'line') {
            page.drawLine({ start: { x: s.x, y: ph - s.y }, end: { x: s.x2, y: ph - s.y2 }, color: hexRgb(s.color), thickness: s.width, opacity: s.opacity ?? 1 });
          } else if (s.kind === 'ellipse') {
            page.drawEllipse({ x: s.x + s.w / 2, y: ph - (s.y + s.h / 2), xScale: s.w / 2, yScale: s.h / 2, borderColor: hexRgb(s.color), borderWidth: s.width, color: s.fill ? hexRgb(s.color) : undefined, opacity: s.fill ? 0.25 : (s.opacity ?? 1) });
          } else if (s.fillOnly) {
            page.drawRectangle({ x: s.x, y: ph - (s.y + s.h), width: s.w, height: s.h, color: hexRgb(s.color), opacity: s.opacity ?? 0.35, blendMode: lib.BlendMode.Multiply });
          } else {
            page.drawRectangle({ x: s.x, y: ph - (s.y + s.h), width: s.w, height: s.h, borderColor: hexRgb(s.color), borderWidth: s.width, color: s.fill ? hexRgb(s.color) : undefined, opacity: s.fill ? 0.25 : 1 });
          }
        }
        if (anno.scribble) page.drawImage(await embed(anno.scribble), { x: 0, y: 0, width: pw, height: ph });
        for (const { color, width, points } of anno.ink) {
          page.pushOperators(lib.pushGraphicsState(), lib.setLineCap(lib.LineCapStyle.Round), lib.setLineJoin(lib.LineJoinStyle.Round), lib.setStrokingColor(hexRgb(color)), lib.setLineWidth(width), lib.moveTo(points[0], ph - points[1]));
          for (let i = 0; i < points.length; i += 2) page.pushOperators(lib.lineTo(points[i], ph - points[i + 1]));
          page.pushOperators(lib.stroke(), lib.popGraphicsState());
        }
      });
      const { width, height, rotation, areaToFile } = pageView(page);
      if (item.crop) {
        const c = item.crop;
        const area = areaToFile({ x: width * c.l / 100, y: height * c.t / 100, width: width * (100 - c.l - c.r) / 100, height: height * (100 - c.t - c.b) / 100 });
        page.setCropBox(area.x, area.y, area.width, area.height);
      }
      if (item.rot) page.setRotation(lib.degrees((rotation + item.rot) % 360));
      if (isStamped) {
        const { width: w, height: h } = pageView(page), texts = pageStamps({ width: w, height: h }, { ...stamps, number: stamps.start + first + n, last: stamps.start + total - 1 });
        // A field does not stop being one because of a watermark.
        await lay(n, texts.map(({ text, x, y, size, bold, angle = 0 }) => {
          const turn = -angle * Math.PI / 180, up = size * .3, along = textWidth(text, { size, bold });
          const [x1, y1] = [x + Math.sin(turn) * up, h - y - Math.cos(turn) * up];
          return lineShape(x1, y1, x1 + Math.cos(turn) * along, y1 + Math.sin(turn) * along, size);
        }), { fields: false });
        await drawOnView(page, async () => { for (const { text, ...place } of texts) await write(page, text, place); });
      }
    }
    writeInfo(out, state.info);
    if (!out.context.lookup(out.context.trailerInfo.Info).has(lib.PDFName.of('CreationDate'))) out.setCreationDate(new Date());
    // The XMP copy of these entries still has the old values.
    out.catalog.delete(lib.PDFName.of('Metadata'));
    await removeUnused(out);
    return { bytes: await out.save({ useObjectStreams: true }), report, covered, wide, note: write?.note() || '' };
  };
  // Makes a file and offers it, unless the document was changed in the meantime. `make` returns { blob, name, done }, and
  // `selection` holds the pages that the file is made of when it depends on which are selected.
  let lastExport = 0;
  const offer = async (doing, failed, make, selection = '') => {
    finishDrag();
    clearDownload();
    say(doing);
    const own = ++lastExport, before = result.changes;
    try {
      const { blob, name, done } = await make(exportState());
      if (left || own !== lastExport) return;
      if (before !== result.changes || dragState?.pushed || (selection && selection !== targetIndices().join())) { say('The document was changed while the file was being made. Export it again.'); return; }
      status.after($('[data-export-offer]')); // The list of earlier projects is put there, too.
      result.show(blob, name);
      offered = selection;
      say(done);
    } catch (error) { if (!left && own === lastExport) say(`${failed}: ${loadProblem(error) || String(error?.message || error).slice(0, 180)}`); }
  };
  const pdfBlob = bytes => new Blob([bytes], { type: 'application/pdf' });
  const doExport = async () => {
    if (!order.length) return;
    await offer('Building PDF…', 'Export failed', async state => {
      const { bytes, report, covered, wide, note } = await buildPdf(state, state.order.map((_, i) => i));
      return { blob: pdfBlob(bytes), name: exportName('edited-document'), done: sentence(`Exported ${count(state.order.length, 'page')}.`, wideNote(wide), note, coveredNote(covered), assemblyNote(report)) };
    });
  };
  const doExtract = async () => {
    if (!order.length) return;
    const indices = targetIndices(), { length } = indices;
    await offer('Building selected pages PDF…', 'Export failed', async state => {
      const { bytes, report, covered, wide, note } = await buildPdf(state, indices, { part: true });
      return { blob: pdfBlob(bytes), name: length === 1 ? `page-${indices[0] + 1}.pdf` : exportName('selected-pages', '-selected-pages'), done: sentence(`Exported ${count(length, 'page')} as a new PDF.`, wideNote(wide), note, coveredNote(covered), assemblyNote(report)) };
    }, length === 1 ? '' : indices.join());
  };
  const doSplit = async () => {
    if (!order.length) return;
    await offer('Splitting pages…', 'Split failed', async state => {
      const files = [], reports = [], covered = { fields: 0, notes: 0, above: 0 }, total = state.order.length;
      const source = await pdfSource(state.workDoc);
      let note = '', wide = 0;
      for (let i = 0; i < total; i++) {
        const made = await buildPdf(state, [i], { part: true, source, first: i, total });
        reports.push(made.report);
        note ||= made.note;
        wide += made.wide;
        for (const name of Object.keys(covered)) covered[name] += made.covered[name];
        files.push({ name: `page-${String(i + 1).padStart(3, '0')}.pdf`, blob: pdfBlob(made.bytes) });
      }
      const packed = await packageFiles(files, 'pdf-pages');
      return { ...packed, done: sentence(`Split into ${count(files.length, 'PDF')}, packed as ${packed.name}.`, wideNote(wide), note, coveredNote(covered), assemblyNote(reports)) };
    });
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
    else if (act === 'del-mark') deleteMark();
    else if (act === 'clear-anno') $('[data-clear-anno]')?.click();
    else if (act === 'sel-all') selectAll();
    else if (act === 'sel-none') { selectedSet = new Set(order.length ? [selected] : []); markCards(); }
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
  renderThumbs();
  renderPreview();
  autosave.restore();
  return () => {
    finishDrag();
    autosave.close();
    left = true;
    opened++;
    answer?.(null);
    openStamp.close();
    nearCards.disconnect();
    close(srcDoc);
    srcDoc = null;
    shortcuts.dispose();
    links.clear();
    resizeObs.disconnect();
    screenIs.removeEventListener('change', onDensity);
    clearTimeout(zoomTimer);
    clearTimeout(resizeTimer);
    clearTimeout(moveTimer);
  };
}
