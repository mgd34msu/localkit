import { icon } from './icons.js';
import { slug } from './shared/words.js';
import { makeAutosaver } from './autosave.js';
import { canvasWorks, imageBlob } from './shared/canvas.js';
import { bindMenus, bindShortcuts, esc, fileLinks, fileOpener, makeDialog, onFiles, undoKeys } from './shared/studio.js';
import { removedNote, svgText } from './shared/svg.js';
import { readDrawing, readKept } from './shared/svg-drawing.js';
import { ellipsePoints, IDENTITY, mappedBox, mappedPoints, pathBox, pathText, pointOn, rectPoints, rounded, segmentsOf, splitSegment, tracePath, withoutPoint } from './shared/svg-path.js';
// Vector Studio: an SVG editor with a real element model, in the house
// editor chrome. Draw rectangles, ellipses, lines, polygons, pen paths
// (with curve handles), and text; import existing SVGs element by element
// (src/shared/svg-drawing.js describes the elements);
// select, move, align, reorder, and edit path nodes (drag anchors,
// alt-click to delete, double-click a segment to split it). Undo history
// covers every edit. Export clean SVG or a raster PNG at 1x to 4x.
const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
const isSeen = paint => Boolean(paint) && paint !== 'none';
let colorProbe = null;
// A color as browsers write it: '#rrggbb', or 'rgba(...)' when it is partly transparent. null when a canvas does not know it.
const plainColor = value => {
  colorProbe ??= mkCanvas(1, 1).getContext('2d');
  // A canvas keeps the color it had when the new one is unknown.
  const [read, again] = ['#000000', '#ffffff'].map(before => { colorProbe.fillStyle = before; colorProbe.fillStyle = value; return colorProbe.fillStyle; });
  return read === again ? read : null;
};
// A picture has no page around it that could give it a color, so currentColor is black on the artboard and in PNG files.
const inkOf = paint => paint === 'currentColor' ? '#000000' : paint;
const hexColor = value => {
  const color = plainColor(value) ?? '#000000';
  return color[0] === '#' ? color : '#' + color.match(/[\d.]+/g).slice(0, 3).map(part => Math.round(part).toString(16).padStart(2, '0')).join('');
};
// The Elements panel shows this many rows at a time.
const ROWS = 200;
let elSeq = 0;
const MENUS = [
  ['File', [['New artboard…', 'create'], ['Open SVG…', 'open'], ['Export settings…', 'exp-settings'], ['Export SVG', 'exp:svg'], ['Export PNG', 'exp:png']]],
  ['Edit', [['Undo', 'undo'], ['Redo', 'redo'], ['Duplicate selected', 'dup'], ['Delete selected', 'del'], ['Bring forward', 'forward'], ['Send backward', 'backward']]],
  ['Element', [['Convert to path', 'topath'], ['Edit nodes', 'tool:nodes'], ['Finish shape', 'finish']]],
  ['View', [['Zoom to fit', 'zoom-fit'], ['Zoom 100%', 'zoom-100'], ['Zoom 200%', 'zoom-200'], ['Hand tool', 'tool:hand']]],
  ['Help', [['Keyboard shortcuts', 'shortcuts'], ['About Vector Studio', 'about']]],
];

export function mountVectorStudio(host) {
  host.innerHTML = `<div class="widget-panel vector-studio vector-editor">
    <div class="editor-menubar" data-menubar>
      ${MENUS.map(([name, items]) => `<div class="menu"><button type="button" data-menu="${name}" aria-haspopup="true">${name}</button><div class="menu-list" hidden>${items.map(([label, act]) => `<button type="button" data-menu-action="${act}">${label}</button>`).join('')}</div></div>`).join('')}
      <span class="spacer"></span>
      <span data-export-result></span>
      <button type="button" class="button primary-button" data-export-svg>Export SVG</button>
    </div>
    <div class="editor-contextbar" data-contextbar>
      <span class="muted" data-selection-readout>Nothing selected</span>
      <label style="margin:0">Zoom <input type="range" min="10" max="400" value="100" data-zoom-slider aria-label="Zoom level"> <span data-zoom-pct>Fit</span></label>
      <button type="button" class="button secondary-button" data-zoom-fit>Fit</button>
    </div>
    <p role="status">Open an SVG or draw something. Rect, ellipse, line, polygon, pen, and text tools are at left.</p>
    <div class="vector-studio-layout">
      <div class="editor-toolbar vector-toolbar" role="toolbar" aria-label="Drawing tools">
        <button type="button" class="button button-ghost" data-vector-tool="select" aria-pressed="true" title="Select and move elements (V)">${icon('cursor', 20)}<span class="sr-only">Select</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="hand" aria-pressed="false" title="Hand tool: drag to pan (H)">${icon('hand', 20)}<span class="sr-only">Hand</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="rect" aria-pressed="false" title="Rectangle (R)">${icon('rect', 20)}<span class="sr-only">Rect</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="ellipse" aria-pressed="false" title="Ellipse (E)">${icon('ellipse', 20)}<span class="sr-only">Ellipse</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="line" aria-pressed="false" title="Line (L)">${icon('line', 20)}<span class="sr-only">Line</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="polygon" aria-pressed="false" title="Polygon: click points, Enter finishes">${icon('polygon', 20)}<span class="sr-only">Polygon</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="pen" aria-pressed="false" title="Pen path (P): click adds a point, drag curves it">${icon('pen', 20)}<span class="sr-only">Pen</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="nodes" aria-pressed="false" title="Edit path nodes (N)">${icon('nodes', 20)}<span class="sr-only">Nodes</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="text" aria-pressed="false" title="Text (T): click the artboard to place">${icon('text', 20)}<span class="sr-only">Text</span></button>
      </div>
      <div class="vector-center-col">
        <div class="stage-scroll" data-stage-wrap><canvas data-stage width="800" height="600" aria-label="Vector canvas" style="display:block;margin:0 auto"></canvas></div>
      </div>
      <aside class="vector-side">
        <div class="editor-group" style="margin-top:0"><strong>Tools</strong>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-finish hidden>Finish shape (Enter)</button>
          </div>
          <div data-opt-vector="style">
            <label>Fill <input type="color" data-fill value="#3b82f6"></label>
            <label>Stroke <input type="color" data-stroke value="#ffffff"></label>
            <label>Stroke width <input type="number" data-stroke-w value="2" min="0" max="100"></label>
          </div>
          <div data-opt-vector="text" hidden>
            <label>Text <input type="text" data-text-value value="Label"></label>
            <label>Text size <input type="number" data-text-size value="48" min="6" max="400"></label>
            <label>Font <select data-text-font><option>sans-serif</option><option>serif</option><option>monospace</option><option>cursive</option><option>Impact, sans-serif</option></select></label>
            <label>Fill <input type="color" data-text-fill value="#ffffff"></label>
          </div>
          <div data-opt-vector="select" hidden>
            <p class="hint">Align the selected element to the artboard:</p>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-align="left">Align left</button>
              <button type="button" class="button secondary-button" data-align="center-x">Center H</button>
              <button type="button" class="button secondary-button" data-align="right">Align right</button>
              <button type="button" class="button secondary-button" data-align="top">Align top</button>
              <button type="button" class="button secondary-button" data-align="center-y">Center V</button>
              <button type="button" class="button secondary-button" data-align="bottom">Align bottom</button>
            </div>
          </div>
          <div data-opt-vector="nodes" hidden>
            <p class="hint">Nodes: drag anchors to reshape. Alt-click an anchor deletes it. Double-click a segment splits it.</p>
          </div>
          <div data-opt-vector="hand" hidden>
            <p class="hint">Hand tool: drag to pan the artboard when zoomed past Fit.</p>
          </div>
          <p class="muted" data-tool-hint>Select tool: click an element, drag to move.</p>
        </div>
        <div class="editor-group dock-panel" data-props><strong>Properties</strong><p class="muted">Nothing selected.</p></div>
        <div class="editor-group"><strong>Elements</strong><div data-element-list></div></div>
        <div class="editor-group"><strong>Artboard</strong>
          <label>Width (px) <input type="number" data-board-w value="800" min="10" max="8000"></label>
          <label>Height (px) <input type="number" data-board-h value="600" min="10" max="8000"></label>
          <label>Background <select data-board-bg>
            <option value="dark">Dark grid</option>
            <option value="white">White</option>
            <option value="transparent">Transparent</option>
          </select></label>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-apply-board>Resize artboard</button>
            <button type="button" class="button secondary-button" data-create-open>New artboard…</button>
          </div>
          <label>Open SVG <input type="file" accept=".svg,image/svg+xml" data-open></label>
        </div>
        <div class="editor-group"><strong>Export</strong>
          <label>File name <input type="text" data-export-name value="vector-artwork"></label>
          <label>PNG scale <select data-png-scale><option value="1">1×</option><option value="2" selected>2×</option><option value="3">3×</option><option value="4">4×</option></select></label>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-export-svg2>Export SVG</button>
            <button type="button" class="button secondary-button" data-export-png>Export PNG</button>
            <span data-export-link></span>
          </div>
        </div>
      </aside>
    </div>
    <div class="create-dialog vector-create-dialog" data-create-dialog hidden>
      <div class="create-panel" role="dialog" aria-label="Create new artboard">
        <div class="create-head"><strong>New artboard</strong><button type="button" class="icon-button" data-create-close aria-label="Close">✕</button></div>
        <div class="create-body"><div>
          <div class="create-tabs" role="tablist">
            <button type="button" role="tab" data-create-tab="sizes" aria-pressed="true">Artboard sizes</button>
            <button type="button" role="tab" data-create-tab="custom" aria-pressed="false">Custom</button>
          </div>
          <div class="create-presets" data-create-presets></div>
          <p class="hint" data-create-summary></p>
        </div>
        <div>
          <label>Name <input type="text" data-create-name value="Untitled artwork"></label>
          <label>Width (px) <input type="number" data-create-w min="10" max="8000" step="1" value="800"></label>
          <label>Height (px) <input type="number" data-create-h min="10" max="8000" step="1" value="600"></label>
          <label>Background <select data-create-bg>
            <option value="dark">Dark grid</option>
            <option value="white">White</option>
            <option value="transparent">Transparent</option>
          </select></label>
          <p class="hint">Creating clears the current elements. Undo brings them back.</p>
          <button type="button" class="button button-primary" data-create-go>Create artboard</button>
        </div></div>
      </div>
    </div>
  </div>`;
  const $ = sel => host.querySelector(sel);
  const stage = $('[data-stage]');
  const sctx = stage.getContext('2d');
  const status = host.querySelector('[role=status]');
  const say = text => { status.textContent = text; };
  const links = fileLinks();
  let board = { w: 800, h: 600 };
  let boardBg = 'dark';
  // Elements are never changed in place, because the undo steps hold the same objects: change() and replace() put a copy there.
  let elements = [];
  // Definitions, style rules and descriptions of the opened file, for elements that are kept as they were.
  let extras = {};
  let selectedId = null;
  let tool = 'select';
  let drag = null;
  let panDrag = null;
  let shaping = null;
  let zoomFit = true, zoomScale = 1;
  let past = [], future = [];
  const showBoard = () => { $('[data-board-w]').value = rounded(board.w); $('[data-board-h]').value = rounded(board.h); };
  const byId = id => elements.find(e => e.id === id);
  const selected = () => byId(selectedId);
  const replace = (el, next) => { const at = elements.indexOf(el); if (at >= 0) elements[at] = next; return next; };
  const change = (el, values) => replace(el, { ...el, ...values });
  const snap = () => ({ elements: [...elements], selectedId, board: { ...board }, boardBg, extras });
  const restoreSnap = s => {
    elements = [...s.elements];
    selectedId = s.selectedId;
    board = { ...s.board };
    boardBg = s.boardBg || 'dark';
    extras = s.extras || {};
    shaping = null;
    drag = null;
    showBoard();
    $('[data-board-bg]').value = boardBg;
  };
  // Elements as version 1.1.0 stored them. It painted lines with the fill color, or with the stroke color when a canvas
  // does not know the fill, as with 'none'. It painted all text in bold and without an outline, and in black what has no
  // color that a canvas knows. For files without a stroke width it stored 0, where 1 is meant. The first point of a path
  // can still have handles from the time when there was a point before it. It closed such a path with a line.
  const oldColor = value => /^\s*currentcolor\s*$/i.test(value) ? 'currentColor' : plainColor(value);
  const fromOld = el => {
    // It kept turned and scaled shapes as markup that it could not draw. They are hidden until readOld() has read them.
    if (el.type === 'raw') return { ...el, m: IDENTITY, needs: [], view: null, hidden: true, old: true, bbox: { x: 0, y: 0, w: 0, h: 0, ...el.bbox } };
    const next = { ...el };
    if (el.type === 'line') return { ...next, stroke: oldColor(el.fill) ?? oldColor(el.stroke) ?? '#000000', fill: 'none', strokeW: Math.max(1, el.strokeW || 0), cap: 'round' };
    for (const key of ['fill', 'stroke']) if (el[key]) next[key] = /^\s*none\s*$/i.test(el[key]) ? 'none' : oldColor(el[key]) ?? '#000000';
    // Without a fill, the outline is all that shows an element.
    if (!isSeen(next.fill)) next.strokeW ||= 1;
    else if (el.type === 'text') next.strokeW = 0;
    if (el.type === 'text') next.weight = 700;
    if (el.type === 'path') next.points = el.points.map((point, i) => i ? point : { x: point.x, y: point.y });
    return next;
  };
  // Puts the shapes that 1.1.0 kept as markup in place of their hidden elements, also in the undo steps, because the
  // artwork can be edited meanwhile. What cannot be read stays hidden until the next visit tries again.
  const readOld = async () => {
    const found = await readKept([...new Set(elements.filter(el => el.old).map(el => el.rawInner))], board, host), read = new Map();
    if (!host.isConnected) return;
    const inPlace = el => {
      if (!el.old || !found.has(el.rawInner)) return el;
      if (!read.has(el)) {
        const { element, box } = found.get(el.rawInner);
        // The user has moved it by what its box is away from where the browser reports it.
        const isSame = box && Math.abs(el.bbox.w - box.w) <= box.w * 1e-4, by = key => isSame ? (el.bbox[key] ?? box[key]) - box[key] : 0;
        read.set(el, { ...moved(element, by('x'), by('y')), id: el.id, name: el.name, opacity: (element.opacity ?? 1) * (el.opacity ?? 1) });
      }
      return read.get(el);
    };
    elements = elements.map(inPlace);
    for (const state of [beforeEdit, ...[...past, ...future].map(step => step.snap)]) if (state) state.elements = state.elements.map(inPlace);
    layers = null;
    if (!$('[data-element-list]').contains(document.activeElement)) renderElements();
    render();
  };
  let reading = null; // the promise of readOld() while it works
  const autosave = makeAutosaver('autosave-vector', {
    host, say,
    capture: () => ({ version: 2, elements, selectedId, board: { ...board }, boardBg, extras, name: $('[data-export-name]').value }),
    title: ({ elements: list, board: size, name }) => name && name !== 'vector-artwork' ? name : `${!list?.length ? 'Empty artboard' : list.length === 1 ? '1 element' : list.length + ' elements'}, ${rounded(size?.w ?? 800)} × ${rounded(size?.h ?? 600)}`,
    restore(state) {
      if (!Array.isArray(state.elements) || !state.board) return;
      const list = state.version ? state.elements : state.elements.map(fromOld);
      const unseen = state.version ? 0 : list.filter(el => el.type !== 'raw' && !isSeen(el.fill) && !isSeen(el.stroke)).length;
      const said = 'Restored your autosaved artwork.' + (unseen ? ` ${count(unseen, 'element has', 'elements have')} no fill and no stroke, so ${unseen === 1 ? 'it' : 'they'} cannot be seen. Version 1.1.0 painted ${unseen === 1 ? 'it' : 'them'} black.` : '');
      const waiting = list.filter(el => el.old).length, saidFirst = waiting ? `${said} Reading ${count(waiting, 'turned shape')}…` : said;
      restoreSnap({ ...state, elements: list });
      if (state.name) $('[data-export-name]').value = state.name;
      elSeq = elements.reduce((max, el) => Math.max(max, Number(el.id) || 0), elSeq);
      past = [];
      future = [];
      const own = reading = waiting ? readOld().then(() => {
        if (reading === own) reading = null;
        if ($('[data-still-reading]')) renderProps();
        if (status.textContent === saidFirst) say(said);
      }) : null;
      renderElements();
      renderProps();
      render();
      say(saidFirst);
    },
  });
  const syncHistBtns = () => {};
  const pushHistory = label => { past.push({ label, snap: snap() }); if (past.length > 25) past.shift(); future = []; syncHistBtns(); };
  // Every finished change in the Properties panel is one undo step, also while the focus stays on the control.
  let beforeEdit = null;
  $('[data-props]').addEventListener('focusin', () => { beforeEdit = snap(); });
  $('[data-props]').addEventListener('change', () => {
    if (!beforeEdit) return;
    past.push({ label: 'Edit properties', snap: beforeEdit });
    if (past.length > 25) past.shift();
    future = [];
    syncHistBtns();
    beforeEdit = snap();
  });
  const undo = () => { if (!past.length) return; const prev = past.pop(); future.push({ label: prev.label, snap: snap() }); restoreSnap(prev.snap); syncHistBtns(); renderElements(); renderProps(); render(); say('Undo: ' + prev.label); };
  const redo = () => { if (!future.length) return; const nxt = future.pop(); past.push({ label: nxt.label, snap: snap() }); restoreSnap(nxt.snap); syncHistBtns(); renderElements(); renderProps(); render(); say('Redo: ' + nxt.label); };
  // Places of decimals for coordinates: small artboards such as those of icons need more.
  const places = () => Math.max(board.w, board.h) < 100 ? 4 : 3;
  const num = value => rounded(value, places());
  // Numbers in the panels. On small artboards, whole numbers would be too coarse.
  const shown = value => rounded(value, Math.max(board.w, board.h) >= 400 ? 0 : Math.max(board.w, board.h) >= 50 ? 1 : 2);

  // Lines drawn here have sharp corners up to ten times their width, as on a canvas. In a file 4 is what is meant without a value.
  const miterOf = el => el.miter ?? (el.points ? 10 : 4);
  const setFont = (ctx, el) => {
    ctx.font = `${el.italic ? 'italic ' : ''}${el.weight ?? 700} ${el.size}px ${el.font}`;
    ctx.fontKerning = 'normal'; // Otherwise Chromium leaves out the kerning beside spaces, which text in an SVG file has.
  };
  // Elements never change, so what was worked out for one stays valid.
  const outlines = new WeakMap(), boxes = new WeakMap();
  const outlineOf = el => {
    let path = outlines.get(el);
    if (path) return path;
    path = new Path2D();
    if (el.type === 'rect') { if (el.rx && el.ry) path.roundRect(el.x, el.y, el.w, el.h, { x: el.rx, y: el.ry }); else path.rect(el.x, el.y, el.w, el.h); }
    else if (el.type === 'ellipse') path.ellipse(el.x + el.w / 2, el.y + el.h / 2, Math.abs(el.w / 2), Math.abs(el.h / 2), 0, 0, Math.PI * 2);
    else {
      const points = el.type === 'line' ? [{ x: el.x, y: el.y }, { x: el.x2, y: el.y2 }] : el.points;
      const box = isSeen(el.cap) && el.cap !== 'butt' ? pathBox(points, false) : null;
      // A canvas leaves out a line without a length. In a file, one with round ends is a dot.
      if (box && !box.w && !box.h) { path.moveTo(box.x, box.y); path.lineTo(box.x + .001, box.y); }
      else tracePath(path, points, el.type === 'polygon' ? !el.open : el.type === 'path' && el.closed);
    }
    outlines.set(el, path);
    return path;
  };
  const bboxOf = el => {
    if (!el) return null;
    if (el.type === 'rect' || el.type === 'ellipse') return { x: el.x, y: el.y, w: el.w, h: el.h };
    if (el.type === 'line') return { x: Math.min(el.x, el.x2), y: Math.min(el.y, el.y2), w: Math.abs(el.x2 - el.x), h: Math.abs(el.y2 - el.y) };
    if (el.type === 'raw') return el.bbox || { x: 0, y: 0, w: 0, h: 0 };
    let box = boxes.get(el);
    if (!box) {
      if (el.type === 'text') {
        colorProbe ??= mkCanvas(1, 1).getContext('2d');
        setFont(colorProbe, el);
        const w = colorProbe.measureText(el.str).width;
        box = { x: el.x - (el.anchor === 'middle' ? w / 2 : el.anchor === 'end' ? w : 0), y: el.y - el.size, w, h: el.size * 1.2 };
      } else box = pathBox(el.points, el.type === 'polygon' || el.closed);
      boxes.set(el, box);
    }
    return box;
  };
  // Pictures of the elements that are kept as they were, by definitions and markup, because the same markup looks
  // different with the definitions of another file.
  const pictures = new WeakMap();
  // How many pictures are being loaded, and whether one of them was missing when it was to be drawn. The artboard is drawn
  // again when all are there, and not for each of them.
  let loading = 0, isMissing = false;
  const pictureOf = (el, from = extras) => {
    if (!pictures.has(from)) pictures.set(from, new Map());
    const known = pictures.get(from);
    if (known.has(el.rawInner)) return known.get(el.rawInner);
    const { x, y, w, h } = el.view, scale = el.rawInner.includes('vector-effect') ? 1 : 2000 / Math.max(w, h);
    // Browsers draw such a picture as lines and areas at every size, but only whole pixels keep its proportions.
    const wide = Math.max(1, Math.ceil(w * scale)), high = Math.max(1, Math.ceil(h * scale));
    const image = new Image(), picture = { image, area: [x, y, wide / scale, high / scale], loaded: false, failed: false };
    loading++;
    picture.ready = new Promise(resolve => {
      const end = state => {
        picture[state] = true;
        resolve();
        if (--loading || !isMissing) return;
        isMissing = false;
        layers = null;
        if (host.isConnected) render();
      };
      image.onload = () => end('loaded');
      image.onerror = () => end('failed');
    });
    const { defs = {}, sheet = '' } = from;
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${wide}" height="${high}" viewBox="${x} ${y} ${wide / scale} ${high / scale}">${styleBlock(sheet)}<defs>${(el.needs ?? []).map(id => defs[id] ?? '').join('')}</defs>${el.rawInner}</svg>`);
    known.set(el.rawInner, picture);
    return picture;
  };
  const styleBlock = sheet => sheet ? `<style>${sheet.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</style>` : '';
  // Draws on a layer of its own and lays that over the rest, for an opacity that counts for a fill and its outline together.
  const asGroup = (ctx, box, opacity, paint) => {
    const { a, b, c, d, e, f } = ctx.getTransform(), area = mappedBox([a, b, c, d, e, f], box);
    const left = Math.max(0, Math.floor(area.x)), top = Math.max(0, Math.floor(area.y));
    const right = Math.min(ctx.canvas.width, Math.ceil(area.x + area.w)), bottom = Math.min(ctx.canvas.height, Math.ceil(area.y + area.h));
    if (right <= left || bottom <= top) return;
    const layer = mkCanvas(right - left, bottom - top), to = layer.getContext('2d');
    to.setTransform(a, b, c, d, e - left, f - top);
    paint(to, 1);
    ctx.resetTransform();
    ctx.globalAlpha = opacity;
    ctx.drawImage(layer, left, top);
  };
  const drawEl = (ctx, el) => {
    if (el.hidden) return;
    const opacity = el.opacity ?? 1;
    ctx.save();
    if (el.type === 'raw') {
      const { image, area, loaded, failed } = pictureOf(el);
      if (!loaded && !failed) isMissing = true;
      ctx.globalAlpha = opacity;
      if (el.blend) ctx.globalCompositeOperation = el.blend === 'plus-lighter' ? 'lighter' : el.blend;
      ctx.transform(...el.m);
      if (loaded) ctx.drawImage(image, ...area);
      ctx.restore();
      return;
    }
    const isFilled = isSeen(el.fill) && el.type !== 'line', isLined = isSeen(el.stroke) && el.strokeW > 0;
    const path = el.type === 'text' ? null : outlineOf(el);
    const paint = (to, alpha) => {
      if (!path) {
        setFont(to, el);
        to.textAlign = { middle: 'center', end: 'right' }[el.anchor] ?? 'left';
        to.textBaseline = 'alphabetic';
      }
      if (isFilled) {
        to.globalAlpha = alpha * (el.fillOpacity ?? 1);
        to.fillStyle = inkOf(el.fill);
        if (path) to.fill(path, el.rule || 'nonzero'); else to.fillText(el.str, el.x, el.y);
      }
      if (isLined) {
        to.globalAlpha = alpha * (el.strokeOpacity ?? 1);
        to.strokeStyle = inkOf(el.stroke);
        to.lineWidth = el.strokeW;
        to.lineCap = el.cap || 'butt';
        to.lineJoin = el.join || 'miter';
        to.miterLimit = miterOf(el);
        to.setLineDash(el.dash || []);
        to.lineDashOffset = el.dashOffset || 0;
        if (path) to.stroke(path); else to.strokeText(el.str, el.x, el.y);
      }
    };
    if (isFilled && isLined && opacity < 1) {
      const { x, y, w, h } = bboxOf(el), by = el.strokeW * miterOf(el) + (path ? 0 : el.size);
      asGroup(ctx, { x: x - by, y: y - by, w: w + by * 2, h: h + by * 2 }, opacity, paint);
    } else paint(ctx, opacity);
    ctx.restore();
  };
  const drawAll = ctx => {
    if (!elements.some(el => el.blend)) { for (const el of elements) drawEl(ctx, el); return; }
    // Colors mix with what the drawing itself has below, and not with the grid of the editor.
    const layer = mkCanvas(ctx.canvas.width, ctx.canvas.height), to = layer.getContext('2d');
    to.setTransform(ctx.getTransform());
    if (boardBg === 'white') { to.fillStyle = '#ffffff'; to.fillRect(0, 0, board.w, board.h); }
    for (const el of elements) drawEl(to, el);
    ctx.save();
    ctx.resetTransform();
    ctx.drawImage(layer, 0, 0);
    ctx.restore();
  };
  // While one of many elements is moved, those below and above it are drawn once and kept as two pictures.
  let layers = null;
  const drawAround = ctx => {
    const { width, height } = ctx.canvas, at = elements.findIndex(el => el.id === drag.id);
    if (layers?.drag !== drag || layers.width !== width) {
      const pictured = list => {
        const layer = mkCanvas(width, height), to = layer.getContext('2d');
        to.setTransform(ctx.getTransform());
        for (const el of list) drawEl(to, el);
        return layer;
      };
      layers = { drag, width, below: pictured(elements.slice(0, at)), above: pictured(elements.slice(at + 1)) };
    }
    const lay = layer => { ctx.save(); ctx.resetTransform(); ctx.drawImage(layer, 0, 0); ctx.restore(); };
    lay(layers.below);
    drawEl(ctx, elements[at]);
    lay(layers.above);
  };
  const syncSelectionReadout = () => {
    const el = selected();
    const out = $('[data-selection-readout]');
    if (!el) { out.textContent = 'Nothing selected'; return; }
    const bb = bboxOf(el);
    out.textContent = `${el.name} · ${bb ? `${shown(bb.x)},${shown(bb.y)} ${shown(bb.w)}×${shown(bb.h)}` : ''}`;
  };
  const syncZoomReadout = () => {
    const pct = $('[data-zoom-pct]');
    if (pct) pct.textContent = zoomFit ? 'Fit' : Math.round(zoomScale * 100) + '%';
    const sl = $('[data-zoom-slider]');
    if (sl && document.activeElement !== sl) sl.value = String(Math.round((zoomFit ? 1 : zoomScale) * 100));
  };
  const render = () => {
    const wrap = $('[data-stage-wrap]');
    // Fit shows the whole artboard: the box is as wide as the page allows and as high as its style sheet allows.
    const roomW = Math.max(200, wrap.clientWidth - 24), roomH = Math.max(100, (parseFloat(getComputedStyle(wrap).maxHeight) || Infinity) - 24);
    const displayW = zoomFit ? Math.max(1, Math.round(Math.min(roomW, roomH * board.w / board.h))) : Math.round(board.w * zoomScale);
    const viewScale = displayW / board.w;
    // Browsers cannot create very large canvases, so a big artboard is drawn smaller and stretched on screen.
    const drawScale = Math.min(viewScale, 16384 / board.w, 16384 / board.h, Math.sqrt(64000000 / (board.w * board.h)));
    stage.width = Math.max(1, Math.round(board.w * drawScale));
    stage.height = Math.max(1, Math.round(board.h * drawScale));
    sctx.setTransform(drawScale, 0, 0, drawScale, 0, 0);
    sctx.clearRect(0, 0, board.w, board.h);
    if (boardBg === 'white') {
      sctx.fillStyle = '#ffffff';
      sctx.fillRect(0, 0, board.w, board.h);
      sctx.fillStyle = '#ececec';
    } else if (boardBg === 'transparent') {
      sctx.fillStyle = '#20241f';
      sctx.fillRect(0, 0, board.w, board.h);
      sctx.fillStyle = '#2c312b';
    } else {
      sctx.fillStyle = '#171a17';
      sctx.fillRect(0, 0, board.w, board.h);
      sctx.fillStyle = '#1f231f';
    }
    // Everything that belongs to the editor and not to the drawing has its size on the screen.
    const pixel = 1 / viewScale;
    const cs = 16 * pixel;
    for (let row = 0; row * cs < board.h; row++) for (let x = row % 2 ? cs : 0; x < board.w; x += cs * 2) sctx.fillRect(x, row * cs, cs, cs);
    if (elements.length > 300 && byId(drag?.id) && !elements.some(el => el.blend)) drawAround(sctx);
    else { layers = null; drawAll(sctx); }
    const sel = selected();
    if (sel && !sel.hidden) {
      const bb = bboxOf(sel);
      sctx.save();
      sctx.strokeStyle = '#d3f578';
      sctx.lineWidth = pixel;
      sctx.setLineDash([6 * pixel, 4 * pixel]);
      sctx.strokeRect(bb.x - 3 * pixel, bb.y - 3 * pixel, bb.w + 6 * pixel, bb.h + 6 * pixel);
      sctx.restore();
    }
    if (tool === 'nodes' && sel?.type === 'path') drawNodes(sel, pixel);
    stage.style.width = Math.max(1, Math.round(displayW)) + 'px';
    stage.style.maxWidth = 'none'; // The style sheet limits canvases to the panel, which would undo any zoom above Fit.
    stage.style.height = 'auto';
    syncZoomReadout();
    syncSelectionReadout();
    autosave.schedule();
  };
  const drawNodes = (el, pixel) => {
    sctx.save();
    sctx.lineWidth = pixel;
    for (const p of el.points) {
      if (p.c1) { sctx.strokeStyle = '#ff4fa3'; sctx.beginPath(); sctx.moveTo(p.x, p.y); sctx.lineTo(p.c1.x, p.c1.y); sctx.stroke(); }
      if (p.c2) { sctx.strokeStyle = '#ff4fa3'; sctx.beginPath(); sctx.moveTo(p.x, p.y); sctx.lineTo(p.c2.x, p.c2.y); sctx.stroke(); }
    }
    for (const p of el.points) {
      sctx.fillStyle = '#d3f578';
      sctx.beginPath();
      sctx.arc(p.x, p.y, 4 * pixel, 0, Math.PI * 2);
      sctx.fill();
      sctx.fillStyle = '#111';
      sctx.fillRect(p.x - 1.5 * pixel, p.y - 1.5 * pixel, 3 * pixel, 3 * pixel);
    }
    sctx.restore();
  };
  const duplicateElement = id => {
    const el = byId(id ?? selectedId);
    if (!el) return;
    pushHistory('Duplicate element');
    const { svgId, ...copy } = moved(el, 12, 12);
    copy.id = ++elSeq;
    copy.name = el.name + ' copy';
    elements.splice(elements.indexOf(el) + 1, 0, copy);
    selectedId = copy.id;
    renderElements();
    renderProps();
    render();
  };
  const deleteElement = id => {
    const target = id ?? selectedId;
    if (!target) return;
    pushHistory('Delete element');
    elements = elements.filter(e => e.id !== target);
    // It may be the one that is being drawn or moved.
    if (shaping?.id === target) shaping = null;
    if (drag?.id === target) drag = null;
    if (selectedId === target) selectedId = null;
    renderElements();
    renderProps();
    render();
  };
  let listFrom = 0;
  const renderElements = () => {
    const box = $('[data-element-list]');
    // Thousands of rows would take the browser seconds, so the list shows a part, with the selected element in it.
    const all = [...elements].reverse(), at = all.findIndex(el => el.id === selectedId);
    if (at >= 0 && (at < listFrom || at >= listFrom + ROWS)) listFrom = Math.floor(at / ROWS) * ROWS;
    if (listFrom >= all.length) listFrom = Math.max(0, Math.floor((all.length - 1) / ROWS) * ROWS);
    const pages = all.length <= ROWS ? '' : `<div class="widget-controls"><button type="button" class="button secondary-button" data-list-step="-1" ${listFrom ? '' : 'disabled'}>Previous</button><span class="muted">${listFrom + 1} to ${Math.min(all.length, listFrom + ROWS)} of ${all.length}</span><button type="button" class="button secondary-button" data-list-step="1" ${listFrom + ROWS < all.length ? '' : 'disabled'}>Next</button></div>`;
    box.innerHTML = pages + all.slice(listFrom, listFrom + ROWS).map(el => `<div class="layer-row ${el.id === selectedId ? 'is-active' : ''}" data-el-row="${el.id}">
      <span class="el-kind">${esc(el.type === 'raw' ? el.rawTag : el.type)}</span>
      <input type="text" data-el-name="${el.id}" value="${esc(el.name)}" aria-label="Element name">
      <button type="button" class="icon-button" data-el-forward="${el.id}" title="Bring forward" aria-label="Bring forward">↑</button>
      <button type="button" class="icon-button" data-el-back="${el.id}" title="Send backward" aria-label="Send backward">↓</button>
      <button type="button" class="icon-button" data-el-dup="${el.id}" title="Duplicate" aria-label="Duplicate element">⧉</button>
      <button type="button" class="icon-button" data-el-del="${el.id}" title="Delete" aria-label="Delete element">✕</button>
    </div>`).join('') || '<p class="muted">No elements yet.</p>';
    box.querySelectorAll('[data-list-step]').forEach(b => b.addEventListener('click', () => {
      listFrom += Number(b.dataset.listStep) * ROWS;
      selectedId = all[listFrom].id;
      renderElements();
      renderProps();
      render();
      (box.querySelector(`[data-list-step="${b.dataset.listStep}"]:enabled`) ?? box.querySelector('[data-list-step]:enabled')).focus();
    }));
    box.querySelectorAll('[data-el-row]').forEach(row => row.addEventListener('click', event => {
      if (event.target.closest('button,input')) return;
      selectedId = Number(row.dataset.elRow);
      renderElements();
      renderProps();
      render();
    }));
    const swapWith = (id, dir) => {
      const i = elements.findIndex(e => e.id === id);
      const j = i + dir;
      if (j < 0 || j >= elements.length) return;
      pushHistory(dir > 0 ? 'Bring forward' : 'Send backward');
      [elements[i], elements[j]] = [elements[j], elements[i]];
      renderElements();
      render();
    };
    box.querySelectorAll('[data-el-forward]').forEach(b => b.addEventListener('click', () => swapWith(Number(b.dataset.elForward), 1)));
    box.querySelectorAll('[data-el-back]').forEach(b => b.addEventListener('click', () => swapWith(Number(b.dataset.elBack), -1)));
    box.querySelectorAll('[data-el-dup]').forEach(b => b.addEventListener('click', () => duplicateElement(Number(b.dataset.elDup))));
    box.querySelectorAll('[data-el-del]').forEach(b => b.addEventListener('click', () => deleteElement(Number(b.dataset.elDel))));
    box.querySelectorAll('[data-el-name]').forEach(input => input.addEventListener('change', () => {
      const el = byId(Number(input.dataset.elName));
      if (el) { pushHistory('Rename element'); change(el, { name: input.value }); syncSelectionReadout(); }
    }));
  };
  const paintControls = (el, key, label) => `<label>${label} <input type="color" data-pr-${key} value="${esc(hexColor(isSeen(el[key]) ? el[key] : '#000000'))}"></label>
      <label class="switch"><input type="checkbox" data-pr-no-${key} ${isSeen(el[key]) ? '' : 'checked'}><span></span> No ${label.toLowerCase()}</label>`;
  const renderProps = () => {
    const box = $('[data-props]');
    const el = selected();
    if (!el) { box.innerHTML = `<div class="dock-head"><span class="dock-title">Properties</span><button type="button" class="dock-toggle" data-dock-toggle aria-expanded="true" aria-label="Collapse Properties panel">${icon('down', 15)}</button></div><div class="dock-body"><p class="muted">Nothing selected.</p></div>`; syncSelectionReadout(); return; }
    const bb = bboxOf(el) || { x: 0, y: 0, w: 0, h: 0 };
    let extra = '';
    if (el.type === 'text') {
      extra = `<label>Text <input type="text" data-pr-text value="${esc(el.str)}"></label>
        <label>Size <input type="number" data-pr-size value="${esc(shown(el.size))}" min="6" max="500"></label>
        <label class="switch"><input type="checkbox" data-pr-bold ${(el.weight ?? 700) >= 600 ? 'checked' : ''}><span></span> Bold</label>`;
    } else if (el.type === 'rect' || el.type === 'ellipse') {
      extra = `<div class="dock-pair"><label>X <input type="number" data-pr-x value="${shown(el.x)}"></label><label>Y <input type="number" data-pr-y value="${shown(el.y)}"></label></div>
        <div class="dock-pair"><label>Width <input type="number" data-pr-w value="${shown(el.w)}"></label><label>Height <input type="number" data-pr-h value="${shown(el.h)}"></label></div>`;
    } else if (el.type === 'line') {
      extra = `<div class="dock-pair"><label>X1 <input type="number" data-pr-x value="${shown(el.x)}"></label><label>Y1 <input type="number" data-pr-y value="${shown(el.y)}"></label></div>
        <div class="dock-pair"><label>X2 <input type="number" data-pr-x2 value="${shown(el.x2)}"></label><label>Y2 <input type="number" data-pr-y2 value="${shown(el.y2)}"></label></div>`;
    } else if (el.type === 'raw') {
      extra = el.old ? reading ? '<p class="muted" data-still-reading>This shape is still being read.</p>' : '<p class="muted">This shape cannot be read. The exported SVG still has it.</p>' : el.hidden ? `<p class="muted">Hidden in the opened file (${esc(el.rawTag)}). It stays hidden in the exported SVG until you delete it.</p>` : `<p class="muted">Kept as it was in the opened file (${esc(el.rawTag)}). Move it with Select, change its opacity, or delete it.</p>
        <div class="dock-pair"><label>X <input type="number" data-pr-x value="${shown(bb.x)}"></label><label>Y <input type="number" data-pr-y value="${shown(bb.y)}"></label></div>`;
    } else {
      extra = `<p class="muted">Bounding box ${shown(bb.x)},${shown(bb.y)} ${shown(bb.w)}×${shown(bb.h)}. Use Nodes tool for paths.</p>`;
    }
    box.innerHTML = `<div class="dock-head"><span class="dock-title">Properties</span><span class="dock-sub">${esc(el.name)}</span><button type="button" class="dock-toggle" data-dock-toggle aria-expanded="true" aria-label="Collapse Properties panel">${icon('down', 15)}</button></div>
      <div class="dock-body">
      ${el.type === 'raw' ? '' : `${el.type === 'line' ? '' : paintControls(el, 'fill', 'Fill')}
      ${paintControls(el, 'stroke', el.type === 'line' ? 'Color' : 'Stroke')}
      <label>Stroke width <input type="number" data-pr-sw value="${esc(el.strokeW || 0)}" min="0" max="100" step="any"></label>`}
      <label>Opacity <input type="range" data-pr-opacity min="0" max="100" value="${Math.round((el.opacity ?? 1) * 100)}"><span data-pr-opacity-value>${Math.round((el.opacity ?? 1) * 100)}%</span></label>
      ${extra}
      ${el.type === 'raw' ? '' : `<div class="dock-actions">
        <button type="button" class="button secondary-button" data-pr-topath>Convert to path</button>
        <button type="button" class="button secondary-button" data-pr-nodes>Edit nodes</button>
      </div>`}
      </div>`;
    const on = (sel, fn) => box.querySelector(sel)?.addEventListener('input', fn);
    // The element as it is now: el is what it was when the panel was made.
    const set = values => { const now = byId(el.id); if (now) { change(now, values); render(); } };
    for (const key of ['fill', 'stroke']) {
      on(`[data-pr-${key}]`, e => { set({ [key]: e.target.value }); box.querySelector(`[data-pr-no-${key}]`).checked = false; });
      on(`[data-pr-no-${key}]`, e => set({ [key]: e.target.checked ? 'none' : box.querySelector(`[data-pr-${key}]`).value }));
    }
    on('[data-pr-sw]', e => set({ strokeW: Math.max(0, Number(e.target.value) || 0) }));
    on('[data-pr-opacity]', e => { box.querySelector('[data-pr-opacity-value]').textContent = e.target.value + '%'; set({ opacity: Number(e.target.value) / 100 }); });
    on('[data-pr-text]', e => set({ str: e.target.value }));
    on('[data-pr-size]', e => set({ size: Number(e.target.value) > 0 ? Number(e.target.value) : 48 }));
    on('[data-pr-bold]', e => set({ weight: e.target.checked ? 700 : 400 }));
    for (const [key, axis] of [['x', 0], ['y', 1]]) on(`[data-pr-${key}]`, e => {
      const now = byId(el.id), value = Number(e.target.value) || 0;
      if (now?.type !== 'raw') { set({ [key]: value }); return; }
      const by = value - now.bbox[key];
      replace(now, moved(now, axis ? 0 : by, axis ? by : 0));
      render();
    });
    on('[data-pr-w]', e => set({ w: Number(e.target.value) > 0 ? Number(e.target.value) : 1 }));
    on('[data-pr-h]', e => set({ h: Number(e.target.value) > 0 ? Number(e.target.value) : 1 }));
    on('[data-pr-x2]', e => set({ x2: Number(e.target.value) || 0 }));
    on('[data-pr-y2]', e => set({ y2: Number(e.target.value) || 0 }));
    box.querySelector('[data-pr-topath]')?.addEventListener('click', () => convertSelected());
    box.querySelector('[data-pr-nodes]')?.addEventListener('click', () => {
      if (el.type !== 'path') { say('Select a path element for node editing.'); return; }
      setTool('nodes');
    });
    syncSelectionReadout();
  };
  const toPath = el => {
    let pts = null;
    if (el.type === 'rect') pts = rectPoints(el.x, el.y, el.w, el.h, el.rx, el.ry);
    else if (el.type === 'ellipse') pts = ellipsePoints(el.x + el.w / 2, el.y + el.h / 2, Math.abs(el.w / 2), Math.abs(el.h / 2));
    else if (el.type === 'polygon') pts = el.points;
    else if (el.type === 'line') pts = [{ x: el.x, y: el.y }, { x: el.x2, y: el.y2 }];
    else return null;
    // What describes the shape goes. Colors, lines, dashes and opacity stay.
    const { x, y, w, h, x2, y2, rx, ry, open, ...style } = el;
    return { ...style, id: ++elSeq, name: el.name + ' path', type: 'path', points: pts, closed: el.type !== 'line' && !open };
  };
  const convertSelected = () => {
    const el = selected();
    if (!el) return;
    const conv = toPath(el);
    if (!conv) { say('This element cannot convert to a path.'); return; }
    pushHistory('Convert to path');
    elements[elements.indexOf(el)] = conv;
    selectedId = conv.id;
    renderElements();
    renderProps();
    render();
    say('Converted to path. Use the Nodes tool to edit it.');
  };
  const toolGroup = t => (t === 'rect' || t === 'ellipse' || t === 'line' || t === 'polygon' || t === 'pen') ? 'style' : t;
  const setTool = next => {
    finishShaping();
    tool = next;
    host.querySelectorAll('[data-vector-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.vectorTool === tool)));
    $('[data-finish]').hidden = !(tool === 'polygon' || tool === 'pen');
    const group = toolGroup(next);
    host.querySelectorAll('[data-opt-vector]').forEach(elm => { elm.hidden = elm.dataset.optVector !== group; });
    const hints = {
      select: 'Select tool: click an element, drag to move.',
      hand: 'Hand tool: drag to pan the artboard.',
      rect: 'Drag to draw a rectangle.',
      ellipse: 'Drag to draw an ellipse.',
      line: 'Drag to draw a line.',
      polygon: 'Click to add points. Enter or Finish closes the polygon.',
      pen: 'Pen: click adds a point, drag curves it. Double-click or Enter finishes.',
      nodes: 'Nodes: drag anchors to reshape. Alt-click an anchor deletes it. Double-click a segment splits it.',
      text: 'Click the artboard to place text.',
    };
    $('[data-tool-hint]').textContent = hints[tool] || '';
    stage.style.cursor = tool === 'hand' ? 'grab' : tool === 'select' ? 'move' : 'crosshair';
    render();
  };
  host.querySelectorAll('[data-vector-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.vectorTool)));
  const alignSelected = mode => {
    const el = selected();
    if (!el) { say('Select an element first.'); return; }
    const bb = bboxOf(el);
    if (!bb) return;
    pushHistory('Align element');
    let dx = 0, dy = 0;
    if (mode === 'left') dx = -bb.x;
    else if (mode === 'right') dx = board.w - (bb.x + bb.w);
    else if (mode === 'center-x') dx = (board.w - bb.w) / 2 - bb.x;
    else if (mode === 'top') dy = -bb.y;
    else if (mode === 'bottom') dy = board.h - (bb.y + bb.h);
    else if (mode === 'center-y') dy = (board.h - bb.h) / 2 - bb.y;
    replace(el, moved(el, dx, dy));
    renderProps();
    render();
    say('Aligned ' + el.name + '.');
  };
  host.querySelectorAll('[data-align]').forEach(btn => btn.addEventListener('click', () => alignSelected(btn.dataset.align)));
  // The length of one pixel of the screen on the artboard.
  const screenPixel = () => board.w / stage.getBoundingClientRect().width;
  const toBoard = event => {
    const rect = stage.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * board.w / rect.width, y: (event.clientY - rect.top) * board.h / rect.height };
  };
  const baseStyle = () => ({
    fill: $('[data-fill]').value, stroke: $('[data-stroke]').value,
    strokeW: Math.max(0, Number($('[data-stroke-w]').value) || 0), opacity: 1,
  });
  // The topmost element at a place: first one that is painted there, then one with a line close by, then one whose empty
  // inside is there.
  const hitTest = p => {
    const unit = screenPixel();
    const isIn = (box, pad) => p.x >= box.x - pad && p.x <= box.x + box.w + pad && p.y >= box.y - pad && p.y <= box.y + box.h + pad;
    const probe = mkCanvas(3, 3).getContext('2d', { willReadFrequently: true });
    const isPainted = (el, reach) => {
      const box = bboxOf(el);
      if (el.type === 'text') return isIn(box, 4 * unit);
      if (el.type === 'raw') {
        if (!isIn(box, 4 * unit)) return false;
        probe.setTransform(1 / unit, 0, 0, 1 / unit, 1.5 - p.x / unit, 1.5 - p.y / unit);
        drawEl(probe, { ...el, opacity: 1, blend: '' });
        const isHit = probe.getImageData(0, 0, 3, 3).data.some((value, i) => i % 4 === 3 && value);
        probe.resetTransform();
        probe.clearRect(0, 0, 3, 3);
        return isHit;
      }
      const path = outlineOf(el);
      if (isSeen(el.fill) && el.type !== 'line' && probe.isPointInPath(path, p.x, p.y, el.rule || 'nonzero')) return true;
      if (!isSeen(el.stroke) || !(el.strokeW > 0)) return false;
      probe.lineWidth = Math.max(el.strokeW, reach);
      return probe.isPointInStroke(path, p.x, p.y);
    };
    const isAround = el => el.type !== 'line' && (isSeen(el.fill) || isSeen(el.stroke) || el.type === 'raw') && (['path', 'raw'].includes(el.type) ? isIn(bboxOf(el), 4 * unit) : el.type !== 'text' && probe.isPointInPath(outlineOf(el), p.x, p.y));
    const shownOnes = elements.filter(el => !el.hidden);
    return shownOnes.findLast(el => isPainted(el, unit)) ?? shownOnes.findLast(el => isPainted(el, 10 * unit)) ?? shownOnes.findLast(isAround) ?? null;
  };
  // A copy of an element in another place.
  const moved = (el, dx, dy) => {
    if (el.type === 'raw') { const [a, b, c, d, e, f] = el.m; return { ...el, m: [a, b, c, d, e + dx, f + dy], bbox: { ...el.bbox, x: el.bbox.x + dx, y: el.bbox.y + dy } }; }
    if (el.points) return { ...el, points: mappedPoints([1, 0, 0, 1, dx, dy], el.points) };
    const next = { ...el, x: el.x + dx, y: el.y + dy };
    if (el.x2 !== undefined) { next.x2 += dx; next.y2 += dy; }
    return next;
  };
  // The polygon or pen path that is being drawn.
  const shapingEl = () => shaping && byId(shaping.id);
  const finishShaping = () => {
    if (shaping) {
      const el = shapingEl();
      if (el && el.points.length < (el.type === 'polygon' ? 3 : 2)) elements = elements.filter(e => e !== el);
      shaping = null;
      renderElements();
      renderProps();
      render();
    }
  };
  $('[data-finish]').addEventListener('click', () => { finishShaping(); setTool('select'); });
  const shortcuts = bindShortcuts(host, [
    { keys: 'V', label: 'Select', run: () => setTool('select') },
    { keys: 'H', label: 'Hand', run: () => setTool('hand') },
    { keys: 'R', label: 'Rectangle', run: () => setTool('rect') },
    { keys: 'E', label: 'Ellipse', run: () => setTool('ellipse') },
    { keys: 'L', label: 'Line', run: () => setTool('line') },
    { keys: 'P', label: 'Pen', run: () => setTool('pen') },
    { keys: 'N', label: 'Nodes', run: () => setTool('nodes') },
    { keys: 'T', label: 'Text', run: () => setTool('text') },
    { keys: 'Enter', label: 'Finish the shape', when: () => shaping, run: () => { finishShaping(); setTool('select'); } },
    { keys: ['Delete', 'Backspace'], label: 'Remove the selection', when: () => selectedId, run: () => deleteElement(selectedId) },
    ...undoKeys(undo, redo),
  ]);
  const nearFirstPoint = (el, p) => {
    const pts = el.points;
    if (!pts?.length) return false;
    return Math.hypot(p.x - pts[0].x, p.y - pts[0].y) < 10 * screenPixel() && pts.length >= 3;
  };
  stage.addEventListener('pointerdown', event => {
    const p = toBoard(event);
    try { stage.setPointerCapture(event.pointerId); } catch { /* synthetic */ }
    if (tool === 'hand') {
      const wrap = $('[data-stage-wrap]');
      panDrag = { x: event.clientX, y: event.clientY, sl: wrap.scrollLeft, st: wrap.scrollTop };
      return;
    }
    if (tool === 'select') {
      const el = hitTest(p);
      selectedId = el?.id ?? null;
      renderElements();
      renderProps();
      render();
      if (el) { pushHistory('Move element'); drag = { mode: 'move', id: el.id, lx: p.x, ly: p.y }; }
    } else if (tool === 'rect' || tool === 'ellipse') {
      pushHistory('Draw ' + (tool === 'rect' ? 'rectangle' : 'ellipse'));
      const el = { id: ++elSeq, name: tool === 'rect' ? 'Rectangle' : 'Ellipse', type: tool, x: p.x, y: p.y, w: 0, h: 0, ...baseStyle() };
      elements.push(el);
      selectedId = el.id;
      drag = { mode: 'shape', id: el.id, x0: p.x, y0: p.y };
      render();
    } else if (tool === 'line') {
      pushHistory('Draw line');
      const { fill, ...style } = baseStyle(); // A line has the color that is chosen for fills.
      const el = { id: ++elSeq, name: 'Line', type: 'line', x: p.x, y: p.y, x2: p.x, y2: p.y, ...style, stroke: fill, fill: 'none', strokeW: Math.max(1, style.strokeW), cap: 'round' };
      elements.push(el);
      selectedId = el.id;
      drag = { mode: 'line', id: el.id };
      render();
    } else if (tool === 'polygon') {
      let el = shapingEl();
      pushHistory(el ? 'Add polygon point' : 'Start polygon');
      if (!el) {
        el = { id: ++elSeq, name: 'Polygon', type: 'polygon', points: [], ...baseStyle() };
        elements.push(el);
        shaping = { id: el.id };
        selectedId = el.id;
      }
      if (nearFirstPoint(el, p)) { change(el, { points: el.points.slice(0, -1) }); finishShaping(); setTool('select'); return; }
      change(el, { points: [...el.points, { x: p.x, y: p.y }] });
      render();
    } else if (tool === 'pen') {
      let el = shapingEl();
      pushHistory(el ? 'Add path point' : 'Start path');
      if (!el) {
        el = { id: ++elSeq, name: 'Path', type: 'path', points: [{ x: p.x, y: p.y }], closed: false, ...baseStyle() };
        elements.push(el);
        shaping = { id: el.id };
        selectedId = el.id;
      }
      if (nearFirstPoint(el, p)) { change(el, { points: el.points.slice(0, -1), closed: true }); finishShaping(); setTool('select'); return; }
      change(el, { points: [...el.points, { x: p.x, y: p.y }] });
      drag = { mode: 'pen-curve', id: el.id, index: el.points.length, x0: p.x };
      render();
    } else if (tool === 'nodes') {
      const el = selected();
      if (!el || el.type !== 'path') { say('Select a path element first (Select tool), then use Nodes.'); return; }
      let best = -1, bestD = 1e9;
      el.points.forEach((pt, i) => { const d = Math.hypot(p.x - pt.x, p.y - pt.y); if (d < bestD) { bestD = d; best = i; } });
      if (bestD < 12 * screenPixel()) {
        if (event.altKey) {
          if (el.points.length > 2) { pushHistory('Delete anchor'); change(el, { points: withoutPoint(el.points, best) }); say('Anchor deleted.'); render(); }
          return;
        }
        pushHistory('Move anchor');
        drag = { mode: 'node', id: el.id, index: best, orig: el.points[best], x0: p.x, y0: p.y };
      }
    } else if (tool === 'text') {
      const str = $('[data-text-value]').value;
      if (!str.trim()) { say('Type text in the Text field first.'); return; }
      pushHistory('Add text');
      const el = {
        id: ++elSeq, name: 'Text: ' + str.slice(0, 16), type: 'text', str,
        x: p.x, y: p.y, size: Number($('[data-text-size]').value) || 48,
        font: $('[data-text-font]').value, weight: 700, fill: $('[data-text-fill]').value, stroke: $('[data-stroke]').value, strokeW: 0, opacity: 1,
      };
      elements.push(el);
      selectedId = el.id;
      renderElements();
      renderProps();
      render();
      setTool('select');
    }
  });
  stage.addEventListener('pointermove', event => {
    if (panDrag) {
      const wrap = $('[data-stage-wrap]');
      wrap.scrollLeft = panDrag.sl - (event.clientX - panDrag.x);
      wrap.scrollTop = panDrag.st - (event.clientY - panDrag.y);
      return;
    }
    if (!drag) return;
    const p = toBoard(event), el = byId(drag.id);
    if (!el) return;
    if (drag.mode === 'move') {
      replace(el, moved(el, p.x - drag.lx, p.y - drag.ly));
      drag.lx = p.x; drag.ly = p.y;
    } else if (drag.mode === 'shape') {
      change(el, { x: Math.min(drag.x0, p.x), y: Math.min(drag.y0, p.y), w: Math.abs(p.x - drag.x0), h: Math.abs(p.y - drag.y0) });
    } else if (drag.mode === 'line') {
      change(el, { x2: p.x, y2: p.y });
    } else {
      const put = values => change(el, { points: el.points.map((point, i) => i === drag.index ? { ...point, ...values } : point) });
      if (drag.mode === 'pen-curve') {
        const pt = el.points[drag.index], vx = p.x - drag.x0, vy = p.y - drag.y0;
        if (Math.abs(vx) + Math.abs(vy) > 1) put({ c1: { x: pt.x + vx, y: pt.y + vy }, c2: { x: pt.x - vx, y: pt.y - vy } });
      } else if (drag.mode === 'node') {
        const { orig } = drag, dx = p.x - drag.x0, dy = p.y - drag.y0, by = point => ({ x: point.x + dx, y: point.y + dy });
        put({ ...by(orig), ...orig.c1 ? { c1: by(orig.c1) } : {}, ...orig.c2 ? { c2: by(orig.c2) } : {} });
      }
    }
    render();
  });
  stage.addEventListener('pointerup', () => {
    panDrag = null;
    const el = byId(drag?.id);
    if (el && ['shape', 'line'].includes(drag.mode)) {
      const tiny = el.type === 'line' ? Math.hypot(el.x2 - el.x, el.y2 - el.y) < 3 : el.w < 3 || el.h < 3;
      if (tiny) elements = elements.filter(e => e !== el);
      else { renderElements(); renderProps(); }
    }
    drag = null;
    render();
  });
  stage.addEventListener('dblclick', event => {
    const p = toBoard(event);
    if (tool === 'pen' || tool === 'polygon') {
      const el = shapingEl();
      if (el?.type === 'path') change(el, { points: el.points.slice(0, -1) });
      finishShaping();
      setTool('select');
      return;
    }
    if (tool === 'nodes') {
      const el = selected();
      if (!el || el.type !== 'path' || el.points.length < 2) return;
      let best = null, bestD = 14 * screenPixel();
      for (const segment of segmentsOf(el.points, el.closed)) {
        const [from, to] = segment.map(i => el.points[i]), steps = to.c1 ? 16 : 1;
        // A curve is looked at as short lines.
        for (let i = 0, a = from; i < steps; i++) {
          const b = i === steps - 1 ? to : pointOn(from, to, (i + 1) / steps), dx = b.x - a.x, dy = b.y - a.y;
          const t = clampN(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
          const dist = Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
          if (dist < bestD) { bestD = dist; best = segment; }
          a = b;
        }
      }
      if (!best) return;
      pushHistory('Split segment');
      change(el, { points: splitSegment(el.points, best) });
      render();
      say('Segment split. Drag the new anchor.');
    }
  });
  const attributes = values => Object.entries(values).map(([name, value]) => value === undefined || value === '' ? '' : ` ${name}="${esc(value)}"`).join('');
  // Values that a file without them means anyway are left out.
  const other = (value, usual) => value === undefined || value === usual ? undefined : value;
  const styleOf = el => {
    const isLined = isSeen(el.stroke) && el.strokeW > 0, isFilled = el.type !== 'line';
    return attributes({
      ...isFilled ? { fill: isSeen(el.fill) ? el.fill : 'none', 'fill-opacity': other(el.fillOpacity, 1), 'fill-rule': el.rule } : {},
      ...isLined ? {
        stroke: el.stroke, 'stroke-width': num(el.strokeW), 'stroke-opacity': other(el.strokeOpacity, 1), 'stroke-linecap': other(el.cap, 'butt'), 'stroke-linejoin': other(el.join, 'miter'),
        'stroke-miterlimit': other(miterOf(el), 4), 'stroke-dasharray': el.dash?.map(part => rounded(part, 6)).join(' '), 'stroke-dashoffset': el.dashOffset && num(el.dashOffset),
      } : {},
      opacity: other(el.opacity, 1), 'shape-rendering': el.crisp && 'crispEdges',
    });
  };
  const serializeEl = (el, usedIds = new Set()) => {
    const id = other(usedIds.has(el.svgId) ? undefined : el.svgId);
    const title = el.title ? `<title>${esc(el.title)}</title>` : '';
    const tag = (name, place) => `<${name}${attributes({ id, ...place })}${styleOf(el)}${title ? `>${title}</${name}>` : '/>'}`;
    if (el.type === 'rect') return tag('rect', { x: num(el.x), y: num(el.y), width: num(el.w), height: num(el.h), rx: el.rx && num(el.rx), ry: el.ry && num(el.ry) });
    if (el.type === 'ellipse') return tag('ellipse', { cx: num(el.x + el.w / 2), cy: num(el.y + el.h / 2), rx: num(Math.abs(el.w / 2)), ry: num(Math.abs(el.h / 2)) });
    if (el.type === 'line') return tag('line', { x1: num(el.x), y1: num(el.y), x2: num(el.x2), y2: num(el.y2) });
    if (el.type === 'polygon') return tag(el.open ? 'polyline' : 'polygon', { points: el.points.map(p => `${num(p.x)},${num(p.y)}`).join(' ') });
    if (el.type === 'path') return tag('path', { d: pathText(el.points, el.closed, places()) });
    if (el.type === 'text') {
      const place = { x: num(el.x), y: num(el.y), 'font-size': num(el.size), 'font-family': el.font, 'font-weight': el.weight ?? 700, 'font-style': el.italic && 'italic', 'text-anchor': el.anchor, 'xml:space': /^\s|\s$|\s\s/.test(el.str) ? 'preserve' : undefined };
      return `<text${attributes({ id, ...place })}${styleOf(el)}>${title}${esc(el.str)}</text>`;
    }
    if (el.type === 'raw') {
      const m = el.m.map((value, i) => i < 4 ? Number(value.toPrecision(8)) : num(value)), isMoved = m.slice(0, 4).join() === '1,0,0,1';
      const transform = m.join() === IDENTITY.join() ? undefined : isMoved ? `translate(${m[4]} ${m[5]})` : `matrix(${m.join(' ')})`;
      const around = attributes({ transform, opacity: other(el.opacity, 1) });
      return around ? `<g${around}>${el.rawInner}</g>` : el.rawInner;
    }
    return '';
  };
  const showDownload = (blob, name) => {
    const link = links.link(blob, name);
    link.className = 'button primary-button';
    link.textContent = 'Download ' + name;
    const holder = $('[data-export-link]');
    holder.innerHTML = '';
    holder.append(link);
    const visible = $('[data-export-result]');
    if (visible) { visible.innerHTML = ''; visible.append(link.cloneNode(true)); }
  };
  const exportBaseName = () => (($('[data-export-name]').value.trim() || 'vector-artwork').replace(/\.(svg|png)$/i, '').trim() || 'vector-artwork');
  const doExportSvg = async () => {
    if (reading) await reading;
    const px = board.px ?? 1, bg = boardBg === 'white' ? `<rect width="${board.w}" height="${board.h}" fill="#ffffff"/>\n` : '';
    const raws = elements.filter(el => el.type === 'raw'), { defs = {}, sheet = '', about = '' } = extras;
    const inside = new Set(raws.flatMap(el => [...el.rawInner.matchAll(/ id="([^"]*)"/g)].map(match => match[1].replace(/'/g, '&#39;'))));
    const ids = new Set(raws.flatMap(el => el.needs ?? []).filter(id => Object.hasOwn(defs, id) && !inside.has(esc(id))));
    const head = [about, raws.length ? styleBlock(sheet) : '', ids.size ? `<defs>${[...ids].map(id => defs[id]).join('')}</defs>` : ''].filter(Boolean).map(part => part + '\n').join('');
    const body = elements.map(el => serializeEl(el, ids)).join('\n');
    const xlink = /\sxlink:/.test(head + body) ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : '';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"${xlink} viewBox="0 0 ${board.w} ${board.h}" width="${rounded(board.w * px, 3)}" height="${rounded(board.h * px, 3)}">\n${head}${bg}${body}\n</svg>`;
    showDownload(new Blob([svg], { type: 'image/svg+xml' }), exportBaseName() + '.svg');
    say('SVG exported with ' + elements.length + ' elements.');
  };
  const doExportPng = async () => {
    if (reading) await reading;
    const scale = clampN(Number($('[data-png-scale]').value) || 2, 1, 4);
    // At 1x, a drawing whose file asks for more than one pixel per unit gets as many as that, within reason.
    const size = scale * Math.max(1, Math.min(board.px ?? 1, 4096 / Math.max(board.w, board.h))), canvas = mkCanvas(board.w * size, board.h * size);
    const waiting = elements.filter(el => el.type === 'raw' && !el.hidden).map(el => pictureOf(el));
    await Promise.all(waiting.map(({ ready }) => ready));
    if (!canvasWorks(canvas)) {
      say(`This browser cannot create a PNG of ${canvas.width}×${canvas.height} pixels. Choose a smaller ${scale > 1 ? 'PNG scale' : 'artboard'}.`);
      return;
    }
    const ctx = canvas.getContext('2d');
    ctx.scale(canvas.width / board.w, canvas.height / board.h);
    if (boardBg === 'white') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, board.w, board.h); }
    drawAll(ctx);
    let blob;
    try { blob = await imageBlob(canvas); }
    catch (error) { say(error.message); return; }
    showDownload(blob, exportBaseName() + '.png');
    const missing = waiting.filter(({ failed }) => failed).length;
    say('PNG exported at ' + scale + '× (' + canvas.width + '×' + canvas.height + ').' + (missing ? ` This browser could not draw ${missing} of the kept parts.` : ''));
  };
  $('[data-export-svg]').addEventListener('click', doExportSvg);
  $('[data-export-svg2]').addEventListener('click', doExportSvg);
  $('[data-export-png]').addEventListener('click', doExportPng);
  $('[data-apply-board]').addEventListener('click', () => {
    pushHistory('Resize artboard');
    const side = (key, now) => { const value = Number($(`[data-board-${key}]`).value) || now; return Math.max(Math.min(10, now), value); };
    board = { ...board, w: side('w', board.w), h: side('h', board.h) };
    renderProps();
    render();
    say('Artboard resized to ' + board.w + '×' + board.h + '.');
  });
  $('[data-board-bg]').addEventListener('change', e => { pushHistory('Artboard background'); boardBg = e.target.value; render(); });
  $('[data-zoom-slider]').addEventListener('input', e => { zoomFit = false; zoomScale = Number(e.target.value) / 100; render(); });
  $('[data-zoom-fit]').addEventListener('click', () => { zoomFit = true; render(); });
  const readFile = fileOpener(async file => {
    const drawing = await readDrawing(await svgText(file)).catch(error => { throw new Error(`${file.name} cannot be opened: ${error.message}`); });
    const { defs, sheet, about } = drawing, from = Object.keys(defs).length || sheet || about ? { defs, sheet, about } : {};
    const pictureList = drawing.elements.filter(el => el.type === 'raw' && !el.hidden).map(el => pictureOf(el, from));
    await Promise.all(pictureList.map(({ ready }) => ready));
    return { ...drawing, from, failed: pictureList.filter(({ failed }) => failed).length };
  }, say);
  const count = (number, one, many = one + 's') => `${number} ${number === 1 ? one : many}`;
  onFiles($('[data-open]'), async ([file]) => {
    const drawing = await readFile(file);
    if (!drawing) return;
    finishShaping();
    autosave.startNew();
    pushHistory('Open SVG');
    board = drawing.board;
    extras = drawing.from;
    showBoard();
    elements = drawing.elements.map(el => { const id = ++elSeq; return { ...el, id, name: el.name || `${el.type === 'raw' ? el.rawTag : el.type} ${id}` }; });
    selectedId = elements[0]?.id ?? null;
    drag = null;
    zoomFit = true;
    renderElements();
    renderProps();
    render();
    const kept = drawing.fixed.reduce((sum, { count: number }) => sum + number, 0), raws = elements.filter(el => el.type === 'raw').length;
    const reasons = drawing.fixed.sort((a, b) => b.count - a.count).map(({ reason }) => reason);
    say([
      `Imported ${file.name}: ${count(elements.length, 'element')} on a ${rounded(board.w)}×${rounded(board.h)} artboard.`,
      kept && `${count(kept, 'part')} ${kept === 1 ? 'stays' : 'stay'} as in the file and can be moved, but not edited: ${reasons.slice(0, 4).join(', ')}${reasons.length > 4 ? ' and more' : ''}.`,
      raws < kept && `There are so many of them that they are put together into ${count(raws, 'element')}.`,
      removedNote(drawing.removed, file.name),
      drawing.failed && `This browser could not draw ${count(drawing.failed, 'part')}. The exported SVG still has ${drawing.failed === 1 ? 'it' : 'them'}.`,
    ].filter(Boolean).join(' '));
  });
  const PRESETS = [['Standard 800×600', 800, 600], ['Square 1080×1080', 1080, 1080], ['Landscape 1920×1080', 1920, 1080], ['Portrait 1080×1920', 1080, 1920], ['Social 1200×630', 1200, 630], ['Poster A4 2480×3508', 2480, 3508]];
  const dialog = $('[data-create-dialog]');
  const renderPresets = () => {
    const grid = $('[data-create-presets]');
    const wIn = $('[data-create-w]'), hIn = $('[data-create-h]');
    grid.innerHTML = PRESETS.map(([name, w, h]) => {
      const glyph = w === h ? '◼' : w > h ? '▭' : '▯';
      const active = Number(wIn.value) === w && Number(hIn.value) === h;
      return `<button type="button" class="create-preset ${active ? 'is-active' : ''}" data-board-preset="${w}x${h}"><span class="preset-glyph">${glyph}</span><strong>${name}</strong><small>${w} × ${h}</small></button>`;
    }).join('');
    grid.querySelectorAll('[data-board-preset]').forEach(btn => btn.addEventListener('click', () => {
      const [w, h] = btn.dataset.boardPreset.split('x').map(Number);
      wIn.value = String(w); hIn.value = String(h);
      renderPresets(); updateCreateSummary();
    }));
  };
  const updateCreateSummary = () => {
    $('[data-create-summary]').textContent = `${$('[data-create-w]').value} × ${$('[data-create-h]').value} · ${$('[data-create-bg]').value}`;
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
  $('[data-create-bg]').addEventListener('change', updateCreateSummary);
  $('[data-create-go]').addEventListener('click', () => {
    const name = $('[data-create-name]').value.trim() || 'Untitled artwork';
    autosave.startNew();
    pushHistory('New artboard');
    board = {
      w: clampN(Math.round(Number($('[data-create-w]').value) || 800), 10, 8000),
      h: clampN(Math.round(Number($('[data-create-h]').value) || 600), 10, 8000),
    };
    boardBg = $('[data-create-bg]').value;
    elements = [];
    extras = {};
    selectedId = null;
    shaping = null;
    drag = null;
    zoomFit = true;
    showBoard();
    $('[data-board-bg]').value = boardBg;
    $('[data-export-name]').value = slug(name, { accents: true, max: 60, fallback: 'vector-artwork' });
    renderElements();
    renderProps();
    render();
    closeCreateDialog();
    say(`Created artboard "${name}" — ${board.w}×${board.h}, ${boardBg} background.`);
  });
  const dockModal = document.createElement('div');
  dockModal.className = 'create-dialog dock-dialog';
  dockModal.hidden = true;
  dockModal.innerHTML = `<div class="create-panel" role="dialog" aria-label="Export"><div class="create-head"><strong>Export</strong><button type="button" class="icon-button" data-dock-close aria-label="Close">✕</button></div><div data-dock-modal-body></div></div>`;
  $('.vector-editor').append(dockModal);
  dockModal.querySelector('[data-dock-modal-body]').append($('[data-export-svg2]')?.closest('.editor-group'));
  const openDockModal = makeDialog(dockModal, { closer: '[data-dock-close]' }).open;
  const runMenuAction = act => {
    if (act === 'exp-settings') openDockModal();
    else if (act === 'create') openCreateDialog();
    else if (act === 'open') $('[data-open]')?.click();
    else if (act === 'exp:svg') doExportSvg();
    else if (act === 'exp:png') doExportPng();
    else if (act === 'undo') undo();
    else if (act === 'redo') redo();
    else if (act === 'dup') duplicateElement(selectedId);
    else if (act === 'del') deleteElement(selectedId);
    else if (act === 'forward' || act === 'backward') {
      const el = selected();
      if (el) {
        const i = elements.indexOf(el);
        const j = i + (act === 'forward' ? 1 : -1);
        if (j >= 0 && j < elements.length) { pushHistory(act === 'forward' ? 'Bring forward' : 'Send backward'); [elements[i], elements[j]] = [elements[j], elements[i]]; renderElements(); render(); }
      }
    }
    else if (act === 'topath') convertSelected();
    else if (act === 'finish') { finishShaping(); setTool('select'); }
    else if (act.startsWith('tool:')) setTool(act.slice(5));
    else if (act === 'zoom-fit') { zoomFit = true; render(); }
    else if (act === 'zoom-100') { zoomFit = false; zoomScale = 1; render(); }
    else if (act === 'zoom-200') { zoomFit = false; zoomScale = 2; render(); }
    else if (act === 'shortcuts') say(shortcuts.text());
    else if (act === 'about') say('Vector Studio: element-based SVG drawing with pen paths, node editing, alignment, and SVG or PNG export, entirely in your browser.');
  };
  bindMenus($('[data-menubar]'), runMenuAction);
  const refit = () => { if (zoomFit) render(); };
  const observer = new ResizeObserver(refit);
  window.addEventListener('resize', refit); // A higher window gives the box more room without changing its size.
  observer.observe($('[data-stage-wrap]'));
  setTool('select');
  syncHistBtns();
  renderElements();
  renderProps();
  render();
  autosave.restore();
  return () => { autosave.close(); readFile.close(); observer.disconnect(); window.removeEventListener('resize', refit); shortcuts.dispose(); links.clear(); };
}
