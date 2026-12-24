import { icon } from './icons.js';
import { makeAutosaver } from './autosave.js';
import { canvasWorks, imageBlob } from './shared/canvas.js';
// Vector Studio: an SVG editor with a real element model, in the house
// editor chrome. Draw rectangles, ellipses, lines, polygons, pen paths
// (with curve handles), and text; import existing SVGs element by element;
// select, move, align, reorder, and edit path nodes (drag anchors,
// alt-click to delete, double-click a segment to split it). Undo history
// covers every edit. Export clean SVG or a raster PNG at 1x to 4x.
const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const dl = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; return a; };
const escXml = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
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
        <div class="stage-scroll" data-stage-wrap><canvas data-stage width="800" height="600" aria-label="Vector canvas"></canvas></div>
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
  let board = { w: 800, h: 600 };
  let boardBg = 'dark';
  let elements = [];
  let selectedId = null;
  let tool = 'select';
  let drag = null;
  let panDrag = null;
  let shaping = null;
  let zoomFit = true, zoomScale = 1;
  let past = [], future = [];
  const byId = id => elements.find(e => e.id === id);
  const selected = () => byId(selectedId);
  const cloneEl = el => {
    const c = JSON.parse(JSON.stringify(el, (k, v) => k === 'img' ? undefined : v));
    if (el.type === 'raw') c.img = el.img;
    return c;
  };
  const snap = () => ({ elements: elements.map(cloneEl), selectedId, board: { ...board }, boardBg });
  const restoreSnap = s => {
    elements = s.elements.map(cloneEl);
    selectedId = s.selectedId;
    board = { ...s.board };
    boardBg = s.boardBg || 'dark';
    $('[data-board-w]').value = board.w;
    $('[data-board-h]').value = board.h;
    $('[data-board-bg]').value = boardBg;
  };
  const autosave = makeAutosaver('autosave-vector', () => ({
    elements: elements.map(el => { const c = cloneEl(el); if (c.type === 'raw') delete c.img; return c; }),
    selectedId, board: { ...board }, boardBg,
  }));
  const syncHistBtns = () => {};
  const pushHistory = label => { past.push({ label, snap: snap() }); if (past.length > 25) past.shift(); future = []; syncHistBtns(); };
  const undo = () => { if (!past.length) return; const prev = past.pop(); future.push({ label: prev.label, snap: snap() }); restoreSnap(prev.snap); syncHistBtns(); shaping = null; renderElements(); renderProps(); render(); say('Undo: ' + prev.label); };
  const redo = () => { if (!future.length) return; const nxt = future.pop(); past.push({ label: nxt.label, snap: snap() }); restoreSnap(nxt.snap); syncHistBtns(); shaping = null; renderElements(); renderProps(); render(); say('Redo: ' + nxt.label); };
  const r2 = n => Math.round(n * 100) / 100;
  const pathD = pts => pts.map((p, i) => {
    if (i === 0) return `M${r2(p.x)} ${r2(p.y)}`;
    if (p.c1 && p.c2) return `C${r2(p.c1.x)} ${r2(p.c1.y)} ${r2(p.c2.x)} ${r2(p.c2.y)} ${r2(p.x)} ${r2(p.y)}`;
    return `L${r2(p.x)} ${r2(p.y)}`;
  }).join(' ');
  const pathFromD = d => {
    const tokens = d.match(/[MLCQAZ]|-?\d*\.?\d+(?:e-?\d+)?/gi) || [];
    let i = 0;
    let cx = 0, cy = 0, sx = 0, sy = 0;
    let cmd = '';
    const pts = [];
    const num = () => { const v = Number(tokens[i++]); return Number.isFinite(v) ? v : 0; };
    while (i < tokens.length) {
      const t = tokens[i];
      if (/[MLCQAZ]/i.test(t) && t.length === 1) { cmd = t.toUpperCase(); i++; if (cmd === 'Z') { pts.push({ x: sx, y: sy }); cx = sx; cy = sy; } continue; }
      if (cmd === 'M') { cx = num(); cy = num(); sx = cx; sy = cy; pts.push({ x: cx, y: cy }); cmd = 'L'; }
      else if (cmd === 'L') { cx = num(); cy = num(); pts.push({ x: cx, y: cy }); }
      else if (cmd === 'C') {
        const c1x = num(), c1y = num(), c2x = num(), c2y = num();
        cx = num(); cy = num();
        pts.push({ x: cx, y: cy, c1: { x: c1x, y: c1y }, c2: { x: c2x, y: c2y } });
      } else if (cmd === 'Q') {
        const qx = num(), qy = num();
        cx = num(); cy = num();
        pts.push({ x: cx, y: cy, c1: { x: (qx + cx) / 2 + (qx - (pts.at(-1)?.x ?? qx)) / 3, y: (qy + cy) / 2 + (qy - (pts.at(-1)?.y ?? qy)) / 3 }, c2: { x: qx, y: qy } });
      } else { i++; }
    }
    return pts;
  };
  const bboxOf = el => {
    if (!el) return null;
    if (el.type === 'rect' || el.type === 'ellipse') return { x: el.x, y: el.y, w: el.w, h: el.h };
    if (el.type === 'line') return { x: Math.min(el.x, el.x2), y: Math.min(el.y, el.y2), w: Math.abs(el.x2 - el.x), h: Math.abs(el.y2 - el.y) };
    if (el.type === 'text') { const w = el.str.length * el.size * 0.55; return { x: el.x, y: el.y - el.size, w, h: el.size * 1.2 }; }
    if (el.type === 'polygon') {
      const xs = el.points.map(p => p.x), ys = el.points.map(p => p.y);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
    if (el.type === 'path') {
      const xs = [], ys = [];
      for (const p of el.points) { xs.push(p.x, p.c1?.x ?? p.x, p.c2?.x ?? p.x); ys.push(p.y, p.c1?.y ?? p.y, p.c2?.y ?? p.y); }
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
    return el.bbox || { x: 0, y: 0, w: 0, h: 0 };
  };
  const drawEl = (ctx, el) => {
    ctx.save();
    ctx.globalAlpha = el.opacity ?? 1;
    if (el.type === 'raw') {
      if (el.img && el.img.complete) ctx.drawImage(el.img, el.bbox.x, el.bbox.y, el.bbox.w, el.bbox.h);
      ctx.restore();
      return;
    }
    ctx.fillStyle = el.fill;
    ctx.strokeStyle = el.stroke;
    ctx.lineWidth = el.strokeW || 0;
    if (el.type === 'rect') { ctx.fillRect(el.x, el.y, el.w, el.h); if (el.strokeW) ctx.strokeRect(el.x, el.y, el.w, el.h); }
    else if (el.type === 'ellipse') { ctx.beginPath(); ctx.ellipse(el.x + el.w / 2, el.y + el.h / 2, Math.abs(el.w / 2), Math.abs(el.h / 2), 0, 0, Math.PI * 2); ctx.fill(); if (el.strokeW) ctx.stroke(); }
    else if (el.type === 'line') { ctx.lineCap = 'round'; ctx.strokeStyle = el.fill; ctx.lineWidth = Math.max(1, el.strokeW); ctx.beginPath(); ctx.moveTo(el.x, el.y); ctx.lineTo(el.x2, el.y2); ctx.stroke(); }
    else if (el.type === 'polygon') {
      ctx.beginPath();
      el.points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
      ctx.closePath();
      if (el.points.length > 2) ctx.fill();
      if (el.strokeW) ctx.stroke();
    } else if (el.type === 'path') {
      const p2d = new Path2D(pathD(el.points) + (el.closed ? ' Z' : ''));
      ctx.fill(p2d);
      if (el.strokeW) ctx.stroke(p2d);
    } else if (el.type === 'text') {
      ctx.font = `700 ${el.size}px ${el.font}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(el.str, el.x, el.y);
    }
    ctx.restore();
  };
  const syncSelectionReadout = () => {
    const el = selected();
    const out = $('[data-selection-readout]');
    if (!el) { out.textContent = 'Nothing selected'; return; }
    const bb = bboxOf(el);
    out.textContent = `${el.name} · ${bb ? `${Math.round(bb.x)},${Math.round(bb.y)} ${Math.round(bb.w)}×${Math.round(bb.h)}` : ''}`;
  };
  const syncZoomReadout = () => {
    const pct = $('[data-zoom-pct]');
    if (pct) pct.textContent = zoomFit ? 'Fit' : Math.round(zoomScale * 100) + '%';
    const sl = $('[data-zoom-slider]');
    if (sl && document.activeElement !== sl) sl.value = String(Math.round((zoomFit ? 1 : zoomScale) * 100));
  };
  const render = () => {
    const wrap = $('[data-stage-wrap]');
    const availW = Math.max(200, wrap.clientWidth - 24);
    const displayW = zoomFit ? availW : Math.round(board.w * zoomScale);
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
    const cs = 16;
    for (let y = 0; y < board.h; y += cs) for (let x = (y / cs) % 2 ? cs : 0; x < board.w; x += cs * 2) sctx.fillRect(x, y, cs, cs);
    for (const el of elements) drawEl(sctx, el);
    const sel = selected();
    if (sel) {
      const bb = bboxOf(sel);
      if (bb) {
        sctx.save();
        sctx.strokeStyle = '#d3f578';
        sctx.lineWidth = Math.max(1, board.w / 800);
        sctx.setLineDash([6, 4]);
        sctx.strokeRect(bb.x - 3, bb.y - 3, bb.w + 6, bb.h + 6);
        sctx.restore();
      }
    }
    if (tool === 'nodes' && sel?.type === 'path') drawNodes(sel);
    stage.style.width = Math.max(1, Math.round(displayW)) + 'px';
    stage.style.maxWidth = 'none'; // The style sheet limits canvases to the panel, which would undo any zoom above Fit.
    stage.style.height = 'auto';
    syncZoomReadout();
    syncSelectionReadout();
    autosave.schedule();
  };
  const drawNodes = el => {
    sctx.save();
    for (const p of el.points) {
      if (p.c1) { sctx.strokeStyle = '#ff4fa3'; sctx.beginPath(); sctx.moveTo(p.x, p.y); sctx.lineTo(p.c1.x, p.c1.y); sctx.stroke(); }
      if (p.c2) { sctx.strokeStyle = '#ff4fa3'; sctx.beginPath(); sctx.moveTo(p.x, p.y); sctx.lineTo(p.c2.x, p.c2.y); sctx.stroke(); }
    }
    for (const p of el.points) {
      sctx.fillStyle = '#d3f578';
      sctx.beginPath();
      sctx.arc(p.x, p.y, Math.max(3, board.w / 400), 0, Math.PI * 2);
      sctx.fill();
      sctx.fillStyle = '#111';
      sctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
    }
    sctx.restore();
  };
  const duplicateElement = id => {
    const el = byId(id ?? selectedId);
    if (!el) return;
    pushHistory('Duplicate element');
    const copy = cloneEl(el);
    copy.id = ++elSeq;
    copy.name = el.name + ' copy';
    if (el.type === 'raw') { copy.bbox = { ...el.bbox, x: el.bbox.x + 12, y: el.bbox.y + 12 }; }
    else {
      copy.x = (copy.x || 0) + 12; copy.y = (copy.y || 0) + 12;
      if (copy.x2 !== undefined) copy.x2 += 12;
      if (copy.y2 !== undefined) copy.y2 += 12;
      if (copy.points) copy.points = copy.points.map(p => ({ ...p, c1: p.c1 ? { ...p.c1, x: p.c1.x + 12, y: p.c1.y + 12 } : undefined, c2: p.c2 ? { ...p.c2, x: p.c2.x + 12, y: p.c2.y + 12 } : undefined, x: p.x + 12, y: p.y + 12 }));
    }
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
    if (selectedId === target) selectedId = null;
    renderElements();
    renderProps();
    render();
  };
  const renderElements = () => {
    const box = $('[data-element-list]');
    box.innerHTML = [...elements].reverse().map(el => `<div class="layer-row ${el.id === selectedId ? 'is-active' : ''}" data-el-row="${el.id}">
      <span class="el-kind">${el.type}</span>
      <input type="text" data-el-name="${el.id}" value="${el.name.replaceAll('"', '&quot;')}" aria-label="Element name">
      <button type="button" class="icon-button" data-el-forward="${el.id}" title="Bring forward" aria-label="Bring forward">↑</button>
      <button type="button" class="icon-button" data-el-back="${el.id}" title="Send backward" aria-label="Send backward">↓</button>
      <button type="button" class="icon-button" data-el-dup="${el.id}" title="Duplicate" aria-label="Duplicate element">⧉</button>
      <button type="button" class="icon-button" data-el-del="${el.id}" title="Delete" aria-label="Delete element">✕</button>
    </div>`).join('') || '<p class="muted">No elements yet.</p>';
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
      if (el) { pushHistory('Rename element'); el.name = input.value; syncSelectionReadout(); }
    }));
  };
  const renderProps = () => {
    const box = $('[data-props]');
    const el = selected();
    if (!el) { box.innerHTML = `<div class="dock-head"><span class="dock-title">Properties</span><button type="button" class="dock-toggle" data-dock-toggle aria-expanded="true" aria-label="Collapse Properties panel">${icon('down', 15)}</button></div><div class="dock-body"><p class="muted">Nothing selected.</p></div>`; syncSelectionReadout(); return; }
    const bb = bboxOf(el) || { x: 0, y: 0, w: 0, h: 0 };
    let extra = '';
    if (el.type === 'text') {
      extra = `<label>Text <input type="text" data-pr-text value="${el.str.replaceAll('"', '&quot;')}"></label>
        <label>Size <input type="number" data-pr-size value="${el.size}" min="6" max="500"></label>`;
    } else if (el.type === 'rect' || el.type === 'ellipse') {
      extra = `<div class="dock-pair"><label>X <input type="number" data-pr-x value="${Math.round(el.x)}"></label><label>Y <input type="number" data-pr-y value="${Math.round(el.y)}"></label></div>
        <div class="dock-pair"><label>Width <input type="number" data-pr-w value="${Math.round(el.w)}"></label><label>Height <input type="number" data-pr-h value="${Math.round(el.h)}"></label></div>`;
    } else if (el.type === 'line') {
      extra = `<div class="dock-pair"><label>X1 <input type="number" data-pr-x value="${Math.round(el.x)}"></label><label>Y1 <input type="number" data-pr-y value="${Math.round(el.y)}"></label></div>
        <div class="dock-pair"><label>X2 <input type="number" data-pr-x2 value="${Math.round(el.x2)}"></label><label>Y2 <input type="number" data-pr-y2 value="${Math.round(el.y2)}"></label></div>`;
    } else if (el.type === 'raw') {
      extra = `<p class="muted">Imported element (${el.rawTag}). Move with Select, or delete and redraw.</p>
        <div class="dock-pair"><label>X <input type="number" data-pr-x value="${Math.round(bb.x)}"></label><label>Y <input type="number" data-pr-y value="${Math.round(bb.y)}"></label></div>`;
    } else {
      extra = `<p class="muted">Bounding box ${Math.round(bb.x)},${Math.round(bb.y)} ${Math.round(bb.w)}×${Math.round(bb.h)}. Use Nodes tool for paths.</p>`;
    }
    box.innerHTML = `<div class="dock-head"><span class="dock-title">Properties</span><span class="dock-sub">${el.name}</span><button type="button" class="dock-toggle" data-dock-toggle aria-expanded="true" aria-label="Collapse Properties panel">${icon('down', 15)}</button></div>
      <div class="dock-body">
      <label>Fill <input type="color" data-pr-fill value="${el.fill || '#3b82f6'}"></label>
      <label>Stroke <input type="color" data-pr-stroke value="${el.stroke || '#ffffff'}"></label>
      <label>Stroke width <input type="number" data-pr-sw value="${el.strokeW || 0}" min="0" max="100"></label>
      <label>Opacity <input type="range" data-pr-opacity min="0" max="100" value="${Math.round((el.opacity ?? 1) * 100)}"><span data-pr-opacity-value>${Math.round((el.opacity ?? 1) * 100)}%</span></label>
      ${extra}
      <div class="dock-actions">
        <button type="button" class="button secondary-button" data-pr-topath>Convert to path</button>
        <button type="button" class="button secondary-button" data-pr-nodes>Edit nodes</button>
      </div>
      </div>`;
    let focusSnap = null;
    box.addEventListener('focusin', () => { focusSnap = snap(); });
    box.addEventListener('change', () => {
      if (focusSnap) {
        past.push({ label: 'Edit properties', snap: focusSnap });
        if (past.length > 25) past.shift();
        future = [];
        syncHistBtns();
        focusSnap = null;
      }
    });
    const on = (sel, fn) => box.querySelector(sel)?.addEventListener('input', fn);
    on('[data-pr-fill]', e => { el.fill = e.target.value; render(); });
    on('[data-pr-stroke]', e => { el.stroke = e.target.value; render(); });
    on('[data-pr-sw]', e => { el.strokeW = Math.max(0, Number(e.target.value) || 0); render(); });
    on('[data-pr-opacity]', e => { el.opacity = Number(e.target.value) / 100; box.querySelector('[data-pr-opacity-value]').textContent = e.target.value + '%'; render(); });
    on('[data-pr-text]', e => { el.str = e.target.value; render(); });
    on('[data-pr-size]', e => { el.size = Math.max(6, Number(e.target.value) || 48); render(); });
    on('[data-pr-x]', e => {
      const v = Number(e.target.value) || 0;
      if (el.type === 'raw') { const dx = v - bb.x; el.bbox.x = v; el._dx = (el._dx || 0) + dx; }
      else el.x = v;
      render();
    });
    on('[data-pr-y]', e => {
      const v = Number(e.target.value) || 0;
      if (el.type === 'raw') el.bbox.y = v;
      else el.y = v;
      render();
    });
    on('[data-pr-w]', e => { el.w = Math.max(1, Number(e.target.value) || 1); render(); });
    on('[data-pr-h]', e => { el.h = Math.max(1, Number(e.target.value) || 1); render(); });
    on('[data-pr-x2]', e => { el.x2 = Number(e.target.value) || 0; render(); });
    on('[data-pr-y2]', e => { el.y2 = Number(e.target.value) || 0; render(); });
    box.querySelector('[data-pr-topath]').addEventListener('click', () => convertSelected());
    box.querySelector('[data-pr-nodes]').addEventListener('click', () => {
      if (el.type !== 'path') { say('Select a path element for node editing.'); return; }
      setTool('nodes');
    });
    syncSelectionReadout();
  };
  const toPath = el => {
    let pts = null;
    if (el.type === 'rect') {
      const { x, y, w: ww, h: hh } = el;
      pts = [{ x, y }, { x: x + ww, y }, { x: x + ww, y: y + hh }, { x, y: y + hh }];
    } else if (el.type === 'ellipse') {
      const cx = el.x + el.w / 2, cy = el.y + el.h / 2, rx = el.w / 2, ry = el.h / 2, k = 0.5523;
      pts = [
        { x: cx + rx, y: cy },
        { x: cx, y: cy + ry, c1: { x: cx + rx * k, y: cy + ry }, c2: { x: cx + rx * k, y: cy + ry } },
        { x: cx - rx, y: cy, c1: { x: cx - rx * k, y: cy + ry }, c2: { x: cx - rx * k, y: cy + ry } },
        { x: cx, y: cy - ry, c1: { x: cx - rx * k, y: cy - ry }, c2: { x: cx - rx * k, y: cy - ry } },
        { x: cx + rx, y: cy, c1: { x: cx + rx * k, y: cy - ry }, c2: { x: cx + rx * k, y: cy - ry } },
      ];
    } else if (el.type === 'polygon') pts = el.points.map(p => ({ ...p }));
    else if (el.type === 'line') pts = [{ x: el.x, y: el.y }, { x: el.x2, y: el.y2 }];
    else return null;
    return {
      id: ++elSeq, name: el.name + ' path', type: 'path', points: pts,
      closed: el.type !== 'line', fill: el.fill, stroke: el.stroke, strokeW: el.strokeW, opacity: el.opacity ?? 1,
    };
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
    moveEl(el, dx, dy);
    renderProps();
    render();
    say('Aligned ' + el.name + '.');
  };
  host.querySelectorAll('[data-align]').forEach(btn => btn.addEventListener('click', () => alignSelected(btn.dataset.align)));
  const toBoard = event => {
    const rect = stage.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * board.w / rect.width, y: (event.clientY - rect.top) * board.h / rect.height };
  };
  const baseStyle = () => ({
    fill: $('[data-fill]').value, stroke: $('[data-stroke]').value,
    strokeW: Math.max(0, Number($('[data-stroke-w]').value) || 0), opacity: 1,
  });
  const hitTest = p => {
    for (let i = elements.length - 1; i >= 0; i--) {
      const el = elements[i];
      const bb = bboxOf(el);
      if (!bb) continue;
      const pad = Math.max(4, el.strokeW || 0);
      if (el.type === 'ellipse') {
        const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
        const dx = (p.x - cx) / Math.max(1, Math.abs(el.w / 2)), dy = (p.y - cy) / Math.max(1, Math.abs(el.h / 2));
        if (dx * dx + dy * dy <= 1.1) return el;
        continue;
      }
      if (el.type === 'line') {
        const dx = el.x2 - el.x, dy = el.y2 - el.y;
        const len2 = dx * dx + dy * dy || 1;
        let t = ((p.x - el.x) * dx + (p.y - el.y) * dy) / len2;
        t = Math.max(0, Math.min(1, t));
        const dist = Math.hypot(p.x - (el.x + dx * t), p.y - (el.y + dy * t));
        if (dist <= Math.max(5, el.strokeW)) return el;
        continue;
      }
      if (el.type === 'polygon') {
        let inside = false;
        const pts = el.points;
        for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) {
          if ((pts[a].y > p.y) !== (pts[b].y > p.y) && p.x < (pts[b].x - pts[a].x) * (p.y - pts[a].y) / (pts[b].y - pts[a].y) + pts[a].x) inside = !inside;
        }
        if (inside) return el;
        continue;
      }
      if (p.x >= bb.x - pad && p.x <= bb.x + bb.w + pad && p.y >= bb.y - pad && p.y <= bb.y + bb.h + pad) return el;
    }
    return null;
  };
  const moveEl = (el, dx, dy) => {
    if (el.type === 'raw') { el.bbox.x += dx; el.bbox.y += dy; return; }
    if (el.type === 'path' || el.type === 'polygon') {
      for (const p of el.points) {
        p.x += dx; p.y += dy;
        if (p.c1) { p.c1.x += dx; p.c1.y += dy; }
        if (p.c2) { p.c2.x += dx; p.c2.y += dy; }
      }
      return;
    }
    el.x += dx;
    el.y += dy;
    if (el.x2 !== undefined) { el.x2 += dx; el.y2 += dy; }
  };
  const finishShaping = () => {
    if (shaping) {
      const el = shaping.el;
      if (el.type === 'polygon' && el.points.length < 3) elements = elements.filter(e => e !== el);
      if (el.type === 'path' && el.points.length < 2) elements = elements.filter(e => e !== el);
      shaping = null;
      renderElements();
      renderProps();
      render();
    }
  };
  $('[data-finish]').addEventListener('click', () => { finishShaping(); setTool('select'); });
  const onKeyDown = event => {
    if (!host.isConnected) return;
    const t = document.activeElement;
    const typing = /INPUT|TEXTAREA|SELECT/.test(t?.tagName || '');
    if ((event.key === 'Enter') && shaping && !typing) { finishShaping(); setTool('select'); return; }
    if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId && !typing) {
      deleteElement(selectedId);
      return;
    }
    if (!host.contains(t) && t !== document.body) return;
    if (typing) return;
    const mod = event.ctrlKey || event.metaKey;
    const k = event.key.toLowerCase();
    if (mod && k === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); return; }
    if (mod && k === 'y') { event.preventDefault(); redo(); return; }
    if (mod || event.altKey) return;
    const map = { v: 'select', h: 'hand', r: 'rect', e: 'ellipse', l: 'line', p: 'pen', n: 'nodes', t: 'text' };
    if (map[k]) setTool(map[k]);
  };
  document.addEventListener('keydown', onKeyDown);
  const nearFirstPoint = (el, p) => {
    const pts = el.points;
    if (!pts?.length) return false;
    return Math.hypot(p.x - pts[0].x, p.y - pts[0].y) < 10 && pts.length >= 3;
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
      if (el) { pushHistory('Move element'); drag = { mode: 'move', el, dx: p.x, dy: p.y, lx: p.x, ly: p.y }; }
    } else if (tool === 'rect' || tool === 'ellipse') {
      pushHistory('Draw ' + (tool === 'rect' ? 'rectangle' : 'ellipse'));
      const el = { id: ++elSeq, name: tool === 'rect' ? 'Rectangle' : 'Ellipse', type: tool, x: p.x, y: p.y, w: 0, h: 0, ...baseStyle() };
      elements.push(el);
      selectedId = el.id;
      drag = { mode: 'shape', el, x0: p.x, y0: p.y };
      render();
    } else if (tool === 'line') {
      pushHistory('Draw line');
      const el = { id: ++elSeq, name: 'Line', type: 'line', x: p.x, y: p.y, x2: p.x, y2: p.y, ...baseStyle() };
      elements.push(el);
      selectedId = el.id;
      drag = { mode: 'line', el };
      render();
    } else if (tool === 'polygon') {
      pushHistory(shaping ? 'Add polygon point' : 'Start polygon');
      if (!shaping) {
        const el = { id: ++elSeq, name: 'Polygon', type: 'polygon', points: [], ...baseStyle() };
        elements.push(el);
        shaping = { el };
        selectedId = el.id;
      }
      if (nearFirstPoint(shaping.el, p)) { shaping.el.points.pop(); finishShaping(); setTool('select'); return; }
      shaping.el.points.push({ x: p.x, y: p.y });
      render();
    } else if (tool === 'pen') {
      pushHistory(shaping ? 'Add path point' : 'Start path');
      if (!shaping) {
        const el = { id: ++elSeq, name: 'Path', type: 'path', points: [{ x: p.x, y: p.y }], closed: false, ...baseStyle() };
        elements.push(el);
        shaping = { el };
        selectedId = el.id;
      }
      if (nearFirstPoint(shaping.el, p)) { shaping.el.points.pop(); shaping.el.closed = true; finishShaping(); setTool('select'); return; }
      const pt = { x: p.x, y: p.y };
      shaping.el.points.push(pt);
      drag = { mode: 'pen-curve', el: shaping.el, pt, x0: p.x };
      render();
    } else if (tool === 'nodes') {
      const el = selected();
      if (!el || el.type !== 'path') { say('Select a path element first (Select tool), then use Nodes.'); return; }
      let best = -1, bestD = 1e9;
      el.points.forEach((pt, i) => { const d = Math.hypot(p.x - pt.x, p.y - pt.y); if (d < bestD) { bestD = d; best = i; } });
      if (bestD < 12) {
        if (event.altKey) {
          if (el.points.length > 2) { pushHistory('Delete anchor'); el.points.splice(best, 1); say('Anchor deleted.'); render(); }
          return;
        }
        pushHistory('Move anchor');
        drag = { mode: 'node', el, index: best, lx: p.x, ly: p.y, orig: { ...el.points[best], c1: el.points[best].c1 ? { ...el.points[best].c1 } : null, c2: el.points[best].c2 ? { ...el.points[best].c2 } : null }, x0: p.x, y0: p.y };
      }
    } else if (tool === 'text') {
      const str = $('[data-text-value]').value;
      if (!str.trim()) { say('Type text in the Text field first.'); return; }
      pushHistory('Add text');
      const el = {
        id: ++elSeq, name: 'Text: ' + str.slice(0, 16), type: 'text', str,
        x: p.x, y: p.y, size: Number($('[data-text-size]').value) || 48,
        font: $('[data-text-font]').value, fill: $('[data-text-fill]').value, stroke: $('[data-stroke]').value, strokeW: 0, opacity: 1,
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
    const p = toBoard(event);
    if (drag.mode === 'move') {
      moveEl(drag.el, p.x - drag.lx, p.y - drag.ly);
      drag.lx = p.x; drag.ly = p.y;
      render();
    } else if (drag.mode === 'shape') {
      const el = drag.el;
      el.x = Math.min(drag.x0, p.x);
      el.y = Math.min(drag.y0, p.y);
      el.w = Math.abs(p.x - drag.x0);
      el.h = Math.abs(p.y - drag.y0);
      render();
    } else if (drag.mode === 'line') {
      drag.el.x2 = p.x;
      drag.el.y2 = p.y;
      render();
    } else if (drag.mode === 'pen-curve') {
      const pt = drag.pt;
      const vx = p.x - drag.x0, vy = p.y - drag.y0;
      if (Math.abs(vx) + Math.abs(vy) > 1) {
        pt.c1 = { x: pt.x + vx, y: pt.y + vy };
        pt.c2 = { x: pt.x - vx, y: pt.y - vy };
      }
      render();
    } else if (drag.mode === 'node') {
      const pt = drag.el.points[drag.index];
      const dx = p.x - drag.x0, dy = p.y - drag.y0;
      pt.x = drag.orig.x + dx;
      pt.y = drag.orig.y + dy;
      if (pt.c1 && drag.orig.c1) { pt.c1.x = drag.orig.c1.x + dx; pt.c1.y = drag.orig.c1.y + dy; }
      if (pt.c2 && drag.orig.c2) { pt.c2.x = drag.orig.c2.x + dx; pt.c2.y = drag.orig.c2.y + dy; }
      render();
    }
  });
  stage.addEventListener('pointerup', () => {
    panDrag = null;
    if (drag?.mode === 'shape' || drag?.mode === 'line') {
      const el = drag.el;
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
      if (shaping?.el.type === 'path') shaping.el.points.pop();
      finishShaping();
      setTool('select');
      return;
    }
    if (tool === 'nodes') {
      const el = selected();
      if (!el || el.type !== 'path' || el.points.length < 2) return;
      let best = -1, bestD = 1e9;
      for (let i = 1; i < el.points.length; i++) {
        const a = el.points[i - 1], b = el.points[i];
        const dx = b.x - a.x, dy = b.y - a.y;
        const len2 = dx * dx + dy * dy || 1;
        let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
        t = Math.max(0, Math.min(1, t));
        const dist = Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
        if (dist < bestD) { bestD = dist; best = i; }
      }
      if (best < 0 || bestD > 14) return;
      pushHistory('Split segment');
      const A = el.points[best - 1], B = el.points[best];
      if (B.c1 && B.c2) {
        const mid = (u, v) => ({ x: (u.x + v.x) / 2, y: (u.y + v.y) / 2 });
        const q0 = mid(A, B.c1), q1 = mid(B.c1, B.c2), q2 = mid(B.c2, B);
        const r0 = mid(q0, q1), r1 = mid(q1, q2), m = mid(r0, r1);
        const newPt = { x: m.x, y: m.y, c1: q0, c2: r0 };
        B.c1 = r1;
        B.c2 = q2;
        el.points.splice(best, 0, newPt);
      } else {
        el.points.splice(best, 0, { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 });
      }
      render();
      say('Segment split. Drag the new anchor.');
    }
  });
  const serializeEl = el => {
    const common = `fill="${el.fill}" stroke="${el.stroke}" stroke-width="${el.strokeW || 0}" opacity="${el.opacity ?? 1}"`;
    if (el.type === 'rect') return `<rect x="${r2(el.x)}" y="${r2(el.y)}" width="${r2(el.w)}" height="${r2(el.h)}" ${common}/>`;
    if (el.type === 'ellipse') return `<ellipse cx="${r2(el.x + el.w / 2)}" cy="${r2(el.y + el.h / 2)}" rx="${r2(Math.abs(el.w / 2))}" ry="${r2(Math.abs(el.h / 2))}" ${common}/>`;
    if (el.type === 'line') return `<line x1="${r2(el.x)}" y1="${r2(el.y)}" x2="${r2(el.x2)}" y2="${r2(el.y2)}" stroke="${el.fill}" stroke-width="${Math.max(1, el.strokeW)}" stroke-linecap="round" opacity="${el.opacity ?? 1}"/>`;
    if (el.type === 'polygon') return `<polygon points="${el.points.map(p => `${r2(p.x)},${r2(p.y)}`).join(' ')}" ${common}/>`;
    if (el.type === 'path') return `<path d="${pathD(el.points)}${el.closed ? ' Z' : ''}" ${common}/>`;
    if (el.type === 'text') return `<text x="${r2(el.x)}" y="${r2(el.y)}" font-size="${el.size}" font-family="${escXml(el.font)}" fill="${el.fill}" opacity="${el.opacity ?? 1}">${escXml(el.str)}</text>`;
    if (el.type === 'raw') return `<svg x="${r2(el.bbox.x)}" y="${r2(el.bbox.y)}" width="${r2(el.bbox.w)}" height="${r2(el.bbox.h)}" viewBox="${r2(el.bbox.x)} ${r2(el.bbox.y)} ${r2(el.bbox.w)} ${r2(el.bbox.h)}">${el.rawInner}</svg>`;
    return '';
  };
  const showDownload = (blob, name) => {
    const link = dl(blob, name);
    link.className = 'button primary-button';
    link.textContent = 'Download ' + name;
    const holder = $('[data-export-link]');
    holder.innerHTML = '';
    holder.append(link);
    const visible = $('[data-export-result]');
    if (visible) { visible.innerHTML = ''; visible.append(link.cloneNode(true)); }
  };
  const exportBaseName = () => (($('[data-export-name]').value.trim() || 'vector-artwork').replace(/\.(svg|png)$/i, '').trim() || 'vector-artwork');
  const doExportSvg = () => {
    const bg = boardBg === 'white' ? `<rect width="${board.w}" height="${board.h}" fill="#ffffff"/>\n` : '';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${board.w} ${board.h}" width="${board.w}" height="${board.h}">\n${bg}${elements.map(serializeEl).join('\n')}\n</svg>`;
    showDownload(new Blob([svg], { type: 'image/svg+xml' }), exportBaseName() + '.svg');
    say('SVG exported with ' + elements.length + ' elements.');
  };
  const doExportPng = async () => {
    const scale = clampN(Number($('[data-png-scale]').value) || 2, 1, 4);
    const canvas = mkCanvas(board.w * scale, board.h * scale);
    if (!canvasWorks(canvas)) {
      say(`This browser cannot create a PNG of ${canvas.width}×${canvas.height} pixels. Choose a smaller ${scale > 1 ? 'PNG scale' : 'artboard'}.`);
      return;
    }
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    if (boardBg === 'white') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, board.w, board.h); }
    for (const el of elements) drawEl(ctx, el);
    let blob;
    try { blob = await imageBlob(canvas); }
    catch (error) { say(error.message); return; }
    showDownload(blob, exportBaseName() + '.png');
    say('PNG exported at ' + scale + '× (' + canvas.width + '×' + canvas.height + ').');
  };
  $('[data-export-svg]').addEventListener('click', doExportSvg);
  $('[data-export-svg2]').addEventListener('click', doExportSvg);
  $('[data-export-png]').addEventListener('click', doExportPng);
  $('[data-apply-board]').addEventListener('click', () => {
    pushHistory('Resize artboard');
    board = { w: Math.max(10, Number($('[data-board-w]').value) || board.w), h: Math.max(10, Number($('[data-board-h]').value) || board.h) };
    render();
    say('Artboard resized to ' + board.w + '×' + board.h + '.');
  });
  $('[data-board-bg]').addEventListener('change', e => { pushHistory('Artboard background'); boardBg = e.target.value; render(); });
  $('[data-zoom-slider]').addEventListener('input', e => { zoomFit = false; zoomScale = Number(e.target.value) / 100; render(); });
  $('[data-zoom-fit]').addEventListener('click', () => { zoomFit = true; render(); });
  const styleOf = node => {
    const style = {};
    const attr = node.getAttribute('style') || '';
    for (const part of attr.split(';')) {
      const [k, v] = part.split(':').map(s => s?.trim());
      if (k && v) style[k] = v;
    }
    return {
      fill: node.getAttribute('fill') || style.fill || '#000000',
      stroke: node.getAttribute('stroke') || style.stroke || 'none',
      strokeW: Number(node.getAttribute('stroke-width') || style['stroke-width'] || 0) || 0,
      opacity: Number(node.getAttribute('opacity') || style.opacity || 1) || 1,
    };
  };
  $('[data-open]').addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
      const root = doc.querySelector('svg');
      if (!root || doc.querySelector('parsererror')) throw new Error('parse');
      pushHistory('Open SVG');
      const vb = (root.getAttribute('viewBox') || '').split(/\s+/).map(Number);
      if (vb.length === 4 && vb.every(Number.isFinite)) board = { w: Math.round(vb[2]), h: Math.round(vb[3]) };
      else board = { w: Math.round(Number(root.getAttribute('width')) || 800), h: Math.round(Number(root.getAttribute('height')) || 600) };
      $('[data-board-w]').value = board.w;
      $('[data-board-h]').value = board.h;
      const nodes = [];
      const collect = parent => {
        for (const child of parent.children) {
          if (child.tagName.toLowerCase() === 'g') collect(child);
          else if (['rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text'].includes(child.tagName.toLowerCase())) nodes.push(child);
        }
      };
      collect(root);
      const scratch = document.createElement('div');
      scratch.style.cssText = 'position:absolute;visibility:hidden;width:1px;height:1px;overflow:hidden';
      host.append(scratch);
      const scratchSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      scratchSvg.setAttribute('viewBox', `0 0 ${board.w} ${board.h}`);
      scratch.append(scratchSvg);
      const imported = [];
      for (const node of nodes) {
        const tag = node.tagName.toLowerCase();
        const transform = node.getAttribute('transform') || '';
        const complexTransform = /(rotate|scale|matrix|skew)/.test(transform);
        const st = styleOf(node);
        const a = name => Number(node.getAttribute(name)) || 0;
        let el = null;
        if (!complexTransform) {
          if (tag === 'rect') el = { type: 'rect', x: a('x'), y: a('y'), w: a('width'), h: a('height'), ...st };
          else if (tag === 'circle') el = { type: 'ellipse', x: a('cx') - a('r'), y: a('cy') - a('r'), w: a('r') * 2, h: a('r') * 2, ...st };
          else if (tag === 'ellipse') el = { type: 'ellipse', x: a('cx') - a('rx'), y: a('cy') - a('ry'), w: a('rx') * 2, h: a('ry') * 2, ...st };
          else if (tag === 'line') el = { type: 'line', x: a('x1'), y: a('y1'), x2: a('x2'), y2: a('y2'), ...st };
          else if (tag === 'polygon' || tag === 'polyline') {
            const pts = (node.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
            const points = [];
            for (let i = 0; i + 1 < pts.length; i += 2) points.push({ x: pts[i], y: pts[i + 1] });
            el = { type: 'polygon', points, ...st };
          } else if (tag === 'path') {
            const d = node.getAttribute('d') || '';
            el = { type: 'path', points: pathFromD(d), closed: /z/i.test(d), ...st };
          } else if (tag === 'text') {
            el = {
              type: 'text', str: node.textContent || '', x: a('x'), y: a('y'),
              size: a('font-size') || 16, font: node.getAttribute('font-family') || 'sans-serif', ...st,
            };
          }
        }
        if (!el) {
          scratchSvg.innerHTML = new XMLSerializer().serializeToString(node);
          let bb = null;
          try { bb = scratchSvg.firstElementChild.getBBox(); } catch { bb = null; }
          if (!bb || !bb.width) continue;
          const inner = new XMLSerializer().serializeToString(node);
          const standalone = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bb.x} ${bb.y} ${bb.width} ${bb.height}" width="${bb.width}" height="${bb.height}">${inner}</svg>`;
          const img = new Image();
          img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(standalone);
          el = { type: 'raw', rawTag: tag, rawInner: inner, bbox: { x: bb.x, y: bb.y, w: bb.width, h: bb.h }, img, fill: '#000000', stroke: 'none', strokeW: 0, opacity: 1 };
        }
        el.id = ++elSeq;
        el.name = tag + ' ' + elSeq;
        imported.push(el);
      }
      scratch.remove();
      elements = imported;
      selectedId = elements[0]?.id ?? null;
      zoomFit = true;
      renderElements();
      renderProps();
      render();
      say(`Imported ${file.name}: ${imported.length} elements on a ${board.w}×${board.h} artboard.`);
    } catch { say('Could not parse that SVG.'); }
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
  const openCreateDialog = () => { dialog.hidden = false; renderPresets(); updateCreateSummary(); $('[data-create-name]')?.focus(); };
  const closeCreateDialog = () => { dialog.hidden = true; };
  $('[data-create-open]').addEventListener('click', openCreateDialog);
  $('[data-create-close]').addEventListener('click', closeCreateDialog);
  dialog.addEventListener('pointerdown', e => { if (e.target === dialog) closeCreateDialog(); });
  host.querySelectorAll('[data-create-tab]').forEach(btn => btn.addEventListener('click', () => {
    host.querySelectorAll('[data-create-tab]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
    $('[data-create-presets]').style.display = btn.dataset.createTab === 'custom' ? 'none' : '';
  }));
  $('[data-create-w]').addEventListener('input', () => { renderPresets(); updateCreateSummary(); });
  $('[data-create-h]').addEventListener('input', () => { renderPresets(); updateCreateSummary(); });
  $('[data-create-bg]').addEventListener('change', updateCreateSummary);
  $('[data-create-go]').addEventListener('click', () => {
    const name = $('[data-create-name]').value.trim() || 'Untitled artwork';
    pushHistory('New artboard');
    board = {
      w: clampN(Math.round(Number($('[data-create-w]').value) || 800), 10, 8000),
      h: clampN(Math.round(Number($('[data-create-h]').value) || 600), 10, 8000),
    };
    boardBg = $('[data-create-bg]').value;
    elements = [];
    selectedId = null;
    shaping = null;
    drag = null;
    zoomFit = true;
    $('[data-board-w]').value = board.w;
    $('[data-board-h]').value = board.h;
    $('[data-board-bg]').value = boardBg;
    $('[data-export-name]').value = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'vector-artwork';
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
  const openDockModal = () => { dockModal.hidden = false; };
  dockModal.querySelector('[data-dock-close]').addEventListener('click', () => { dockModal.hidden = true; });
  dockModal.addEventListener('pointerdown', e => { if (e.target === dockModal) dockModal.hidden = true; });
  const menubar = $('[data-menubar]');
  const closeMenus = () => menubar.querySelectorAll('.menu-list').forEach(el => { el.hidden = true; });
  host.addEventListener('pointerdown', e => { if (!e.target.closest('.menu')) closeMenus(); });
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
    else if (act === 'shortcuts') say('Shortcuts: V Select · H Hand · R Rectangle · E Ellipse · L Line · P Pen · N Nodes · T Text · Enter finishes a shape · Delete removes the selection · Ctrl+Z undo · Ctrl+Y redo.');
    else if (act === 'about') say('Vector Studio: element-based SVG drawing with pen paths, node editing, alignment, and SVG or PNG export, entirely in your browser.');
  };
  menubar.addEventListener('click', event => {
    const head = event.target.closest('[data-menu]');
    if (head) { const list = head.parentElement.querySelector('.menu-list'); const was = list.hidden; closeMenus(); list.hidden = !was; return; }
    const act = event.target.closest('[data-menu-action]');
    if (act) { closeMenus(); runMenuAction(act.dataset.menuAction); }
  });
  const observer = new ResizeObserver(() => { if (zoomFit) render(); });
  observer.observe($('[data-stage-wrap]'));
  setTool('select');
  syncHistBtns();
  const savedVector = autosave.load();
  if (savedVector && Array.isArray(savedVector.elements) && savedVector.board) {
    autosave.setRestoring(true);
    restoreSnap(savedVector);
    elSeq = elements.reduce((max, el) => Math.max(max, Number(el.id) || 0), elSeq);
    for (const el of elements) {
      if (el.type === 'raw' && el.rawInner && !el.img) {
        const bb = el.bbox || { x: 0, y: 0, w: 10, h: 10 };
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" x="${bb.x}" y="${bb.y}" width="${bb.w}" height="${bb.h}" viewBox="${bb.x} ${bb.y} ${bb.w} ${bb.h}">${el.rawInner}</svg>`;
        const im = new Image();
        im.onload = () => render();
        im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        el.img = im;
      }
    }
    autosave.setRestoring(false);
    say('Restored your autosaved artwork.');
  }
  renderElements();
  renderProps();
  render();
  return () => { observer.disconnect(); document.removeEventListener('keydown', onKeyDown); };
}
