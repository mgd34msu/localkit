import { icon } from './icons.js';
import { characters, slug } from './shared/words.js';
import { makeAutosaver } from './autosave.js';
import { canvasWorks, imageBlob, keptPicture } from './shared/canvas.js';
import { reportEveryNumber } from './shared/number-fields.js';
import { bindMenus, bindShortcuts, createHistory, esc, fileLinks, fileOffer, fileOpener, makeDialog, onEnter, onFiles, oneStop, reasonOf, sameState, scrollsExcept, showPresets, undoKeys } from './shared/studio.js';
import { showEncodings } from './shared/encoding-choice.js';
import { idsOf, limitedCSS, removedNote, reusedInClass, svgText, withoutForbidden, withOtherIds } from './shared/svg.js';
import { innerPictures, withShadows } from './shared/ready-image.js';
import { framedPicture } from './shared/svg-frame.js';
import { loadProblem } from './shared/loading.js';
import { readDrawing, readKept } from './shared/svg-drawing.js';
import { ellipsePoints, freePlace, handlesOf, IDENTITY, mappedBox, mappedPoints, movedPoint, pathBox, pathText, pointOn, polygonPoints, rectPoints, resizedPoints, rounded, segmentsOf, splitSegment, tracePath, withoutPoint } from './shared/svg-path.js';
// Vector Studio: an SVG editor with a real element model, in the house
// editor chrome. Draw rectangles, ellipses, lines, polygons, pen paths
// (with curve handles), and text; import existing SVGs element by element
// (src/shared/svg-drawing.js describes the elements);
// select, move, align, reorder, and edit path nodes (drag, add and delete
// anchors). Everything works with the keyboard too: Enter puts what the tool
// draws in the middle, and the arrow keys move it. Undo history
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
  ['Element', [['Add to artboard', 'add'], ['Convert to path', 'topath'], ['Edit nodes', 'tool:nodes'], ['Add anchor', 'anchor-add'], ['Delete anchor', 'anchor-del'], ['Finish shape', 'finish']]],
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
      <span class="muted" data-selection-readout><span>Nothing selected</span><span></span></span>
      <label style="margin:0">Zoom <input type="range" min="10" max="400" value="100" data-zoom-slider aria-label="Zoom level"> <span data-zoom-pct>Fit</span></label>
      <button type="button" class="button secondary-button" data-zoom-fit>Fit</button>
    </div>
    <p role="status">Open an SVG or draw something. Rect, ellipse, line, polygon, pen, and text tools are in the toolbar.</p>
    <div class="encoding-choices" data-encodings hidden></div>
    <div class="vector-studio-layout">
      <div class="editor-toolbar vector-toolbar" role="toolbar" aria-label="Drawing tools">
        <button type="button" class="button button-ghost" data-vector-tool="select" aria-pressed="true" title="Select and move elements (V)">${icon('cursor', 20)}<span class="sr-only">Select</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="hand" aria-pressed="false" title="Hand tool: drag to pan (H)">${icon('hand', 20)}<span class="sr-only">Hand</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="rect" aria-pressed="false" title="Rectangle (R)">${icon('rect', 20)}<span class="sr-only">Rect</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="ellipse" aria-pressed="false" title="Ellipse (E)">${icon('ellipse', 20)}<span class="sr-only">Ellipse</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="line" aria-pressed="false" title="Line (L)">${icon('line', 20)}<span class="sr-only">Line</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="polygon" aria-pressed="false" title="Polygon: click the corners, then the first one or press Enter">${icon('polygon', 20)}<span class="sr-only">Polygon</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="pen" aria-pressed="false" title="Pen path (P): click for a corner, drag for a curve">${icon('pen', 20)}<span class="sr-only">Pen</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="nodes" aria-pressed="false" title="Edit path nodes (N)">${icon('nodes', 20)}<span class="sr-only">Nodes</span></button>
        <button type="button" class="button button-ghost" data-vector-tool="text" aria-pressed="false" title="Text (T): click the artboard to place">${icon('text', 20)}<span class="sr-only">Text</span></button>
      </div>
      <div class="vector-center-col">
        <div class="stage-scroll" data-stage-wrap><canvas data-stage width="800" height="600" tabindex="0" role="application" aria-label="Vector canvas" aria-describedby="vector-tool-hint" style="display:block;margin:0 auto"></canvas></div>
      </div>
      <aside class="vector-side">
        <div class="editor-group" style="margin-top:0"><strong>Tools</strong>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-add hidden>Add to artboard</button>
            <button type="button" class="button secondary-button" data-finish hidden>Finish shape (Enter)</button>
          </div>
          <div data-opt-vector="style">
            <label><span data-fill-name>Fill</span> <input type="color" data-fill value="#3b82f6"></label>
            <div data-two-colors><label>Stroke <input type="color" data-stroke value="#ffffff"></label></div>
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
            <p class="muted" data-anchor-readout></p>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-anchor-step="-1">Previous anchor</button>
              <button type="button" class="button secondary-button" data-anchor-step="1">Next anchor</button>
            </div>
            <div class="dock-pair"><label>Anchor X <input type="number" step="any" data-anchor-x></label><label>Anchor Y <input type="number" step="any" data-anchor-y></label></div>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-anchor-add>Add anchor</button>
              <button type="button" class="button secondary-button" data-anchor-delete>Delete anchor</button>
            </div>
          </div>
          <p class="muted" id="vector-tool-hint" data-tool-hint></p>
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
            <button type="button" role="tab" data-create-tab="sizes" aria-selected="true">Artboard sizes</button>
            <button type="button" role="tab" data-create-tab="custom" aria-selected="false">Custom</button>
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
  const say = text => { status.textContent = oneStop(text); };
  // The export settings are in a dialog that is mostly closed, so the menu bar shows the link as well.
  const links = fileLinks(), offer = fileOffer(links, $('[data-export-link]'), $('[data-export-result]'));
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
  // The polygon or pen path that is being drawn: { id, out, back }. `out` is the handle with which the next curve of a pen
  // path leaves its last point, and `back` the one with which a curve that closes the path arrives at the first.
  let shaping = null;
  const ended = new Set(); // ids of the shapes whose drawing has ended
  // The anchor that was chosen with the Nodes tool: { id, index }, with the id of its path.
  let anchor = null;
  let zoomFit = true, zoomScale = 1;
  const showBoard = () => { $('[data-board-w]').value = rounded(board.w); $('[data-board-h]').value = rounded(board.h); };
  const byId = id => elements.find(e => e.id === id);
  const selected = () => byId(selectedId);
  const replace = (el, next) => { const at = elements.indexOf(el); if (at >= 0) elements[at] = next; return next; };
  const change = (el, values) => replace(el, { ...el, ...values });
  // Two points make no polygon and one makes no path.
  const isUnfinished = el => el.points.length < (el.type === 'polygon' ? 3 : 2);
  // The elements without a shape that has only been begun.
  const wholeOnes = () => { const el = shapingEl(); return el && isUnfinished(el) ? elements.filter(one => one !== el) : elements; };
  // The undo steps share the elements that did not change, so a step weighs only what it adds.
  const weighed = new WeakSet();
  const weightOf = el => { if (weighed.has(el)) return 8; weighed.add(el); return 400 + (el.points?.length ?? 0) * 200; };
  const snap = () => ({
    elements: Object.assign([...elements], { historyBytes: elements.reduce((sum, el) => sum + weightOf(el), 0) }),
    markup: [...new Set(elements.flatMap(el => el.rawInner ?? []))], shaping, selectedId, board: { ...board }, boardBg, extras,
  });
  // The elements of an undo step. The first points of a shape stay in the steps when its drawing ends, so that Redo can
  // bring the others back, but nobody sees them.
  const artOf = s => {
    const begun = s.shaping && ended.has(s.shaping.id) ? s.elements.find(el => el.id === s.shaping.id) : null;
    return begun && isUnfinished(begun) ? s.elements.filter(el => el !== begun) : s.elements;
  };
  // Which element is selected and whether a shape is still being drawn is no change of the artwork.
  const isSameArt = (a, b) => {
    const [one, other] = [artOf(a), artOf(b)];
    return a.boardBg === b.boardBg && sameState(a.board, b.board) && sameState(a.extras, b.extras)
      && one.length === other.length && one.every((el, i) => sameState(inPlace(el), inPlace(other[i])));
  };
  const restoreSnap = s => {
    // Undo and redo go on with the shape that is being drawn, as long as its tool is chosen.
    shaping = s.shaping ?? null;
    if (shaping && TOOLS[s.elements.find(el => el.id === shaping.id)?.type] !== tool) ended.add(shaping.id);
    if (shaping && ended.has(shaping.id)) shaping = null;
    elements = artOf(s).map(inPlace);
    selectedId = s.selectedId;
    board = { ...s.board };
    boardBg = s.boardBg || 'dark';
    extras = s.extras || {};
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
    if (el.type === 'path') next.points = pointsFromOld(el);
    return next;
  };
  // It stored the first point of a pen path twice, and that of a closed path once more at the end. A path element without
  // path data has no points.
  const pointsFromOld = ({ points: [first, ...rest], closed }) => {
    if (!first) return [];
    const isFirst = point => point?.x === first.x && point.y === first.y, start = { x: first.x, y: first.y };
    if (rest.length > 1 && isFirst(rest[0]) && !rest[0].c1) rest.shift();
    while (closed && rest.length > 1 && isFirst(rest.at(-1)) && !start.c1) {
      const { c1, c2 } = rest.at(-1);
      if (c1 && c2) Object.assign(start, { c1, c2 });
      else if (rest.length === 2) break;
      rest.pop();
    }
    return [start, ...rest];
  };
  // Shapes that 1.1.0 kept as markup, as they were read, by their markup. inPlace() returns the element to show instead of
  // a hidden one, also in the undo steps, because the artwork can be edited meanwhile. What cannot be read stays hidden
  // until the next visit tries again.
  let readShapes = new Map(), turned = new WeakMap();
  const inPlace = el => {
    if (!el.old || !readShapes.has(el.rawInner)) return el;
    if (!turned.has(el)) {
      const { element, box } = readShapes.get(el.rawInner);
      // The user has moved it by what its box is away from where the browser reports it.
      const isSame = box && Math.abs(el.bbox.w - box.w) <= box.w * 1e-4, by = key => isSame ? (el.bbox[key] ?? box[key]) - box[key] : 0;
      turned.set(el, { ...moved(element, by('x'), by('y')), id: el.id, name: el.name, opacity: (element.opacity ?? 1) * (el.opacity ?? 1) });
    }
    return turned.get(el);
  };
  const readOld = async () => {
    const own = readShapes, found = await readKept([...new Set(elements.filter(el => el.old).map(el => el.rawInner))], board, host);
    if (!host.isConnected || own !== readShapes) return;
    readShapes = found;
    elements = elements.map(inPlace);
    layers = null;
    if (!document.activeElement?.matches('[data-el-name]')) renderElements(); // A name may be half typed.
    render();
  };
  // Numbers that are too large for a computer were stored as null.
  const withNumbers = (el, { w, h }) => {
    const isFull = values => values.every(value => Number.isFinite(value));
    if (el.type !== 'raw') {
      const lost = ['x', 'y', 'w', 'h', 'x2', 'y2', 'size', 'strokeW', 'opacity'].filter(key => el[key] === null);
      const points = el.points?.filter(point => isFull([point.x, point.y]));
      return lost.length || points && points.length < el.points.length ? { ...el, ...Object.fromEntries(lost.map(key => [key, { opacity: 1, size: 48 }[key] ?? 0])), ...points && { points } } : el;
    }
    // The boxes of shapes from version 1.1.0 are read together with their markup.
    if (el.old || isFull(el.m ?? []) && isFull(Object.values(el.bbox ?? {})) && isFull(Object.values(el.view ?? {}))) return el;
    const board = { x: 0, y: 0, w, h };
    return { ...el, m: isFull(el.m ?? []) ? el.m : IDENTITY, bbox: board, view: el.view && board };
  };
  let reading = null; // the promise of readOld() while it works
  const autosave = makeAutosaver('autosave-vector', {
    host, say,
    capture: () => ({ version: 2, elements: wholeOnes(), selectedId, board: { ...board }, boardBg, extras, name: $('[data-export-name]').value }),
    title: ({ elements: list, board: size, name }) => name && name !== 'vector-artwork' ? name : `${!list?.length ? 'Empty artboard' : list.length === 1 ? '1 element' : list.length + ' elements'}, ${rounded(size?.w ?? 800)} × ${rounded(size?.h ?? 600)}`,
    restore(state) {
      if (!Array.isArray(state.elements) || !state.board) return;
      const isSide = value => Number.isFinite(value) && value > 0, isBroken = !isSide(state.board.w) || !isSide(state.board.h);
      if (isBroken) state = { ...state, board: { w: 800, h: 600 } };
      const list = (state.version ? state.elements : state.elements.map(fromOld)).map(el => withNumbers(el, state.board));
      const unseen = state.version ? 0 : list.filter(el => el.type !== 'raw' && !isSeen(el.fill) && !isSeen(el.stroke)).length;
      const said = 'Restored your autosaved artwork.' + (isBroken ? ` The size of its artboard was lost, so it is 800×600 now.` : '') + (unseen ? ` ${count(unseen, 'element has', 'elements have')} no fill and no stroke, so ${unseen === 1 ? 'it' : 'they'} cannot be seen. Version 1.1.0 painted ${unseen === 1 ? 'it' : 'them'} black.` : '');
      const waiting = list.filter(el => el.old).length, saidFirst = waiting ? `${said} Reading ${count(waiting, 'turned shape')}…` : said;
      readShapes = new Map();
      restoreSnap({ ...state, elements: list });
      if (state.name) $('[data-export-name]').value = state.name;
      elSeq = elements.reduce((max, el) => Math.max(max, Number(el.id) || 0), elSeq);
      history.reset();
      const own = reading = waiting ? readOld().then(() => '', error => ` ${count(waiting, 'turned shape is', 'turned shapes are')} not shown. ${loadProblem(error) || reasonOf(error)}`).then(problem => {
        if (reading === own) reading = null;
        if ($('[data-still-reading]')) renderProps();
        if (status.textContent === saidFirst) say(said + problem);
      }) : null;
      renderElements();
      renderProps();
      render();
      say(saidFirst);
    },
  });
  // One drag or one change of a property is one step, and what changes nothing is none.
  const history = createHistory({ capture: snap, restore: restoreSnap, same: isSameArt, onChange: () => offer.clear() });
  const showAll = () => { renderElements(); renderProps(); render(); };
  // The step before a change remembers what was selected, so that Undo selects it again.
  const select = id => { selectedId = id; history.state.selectedId = id; };
  const travel = isBack => {
    endDrag();
    const before = snap(), move = isBack ? history.undo : history.redo;
    // Steps that look like what is there already are nothing to stop at.
    do {
      if (move()) continue;
      select(before.selectedId);
      say(`Nothing to ${isBack ? 'undo' : 'redo'}.`);
      return;
    } while (isSameArt(before, history.state));
    showAll();
    syncAnchor(true);
    say(`${isBack ? 'Undo' : 'Redo'}: ${history.steps[history.index + (isBack ? 1 : 0)]}`);
  };
  const undo = () => travel(true);
  const redo = () => travel(false);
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
        const { width, actualBoundingBoxLeft: before, actualBoundingBoxRight: after, actualBoundingBoxAscent: up, actualBoundingBoxDescent: down } = colorProbe.measureText(el.str);
        // The line of text, and what letters such as f, g and Å reach beyond it.
        const left = Math.max(0, before), top = Math.max(el.size, up);
        box = { x: el.x - (el.anchor === 'middle' ? width / 2 : el.anchor === 'end' ? width : 0) - left, y: el.y - top, w: left + Math.max(width, after), h: top + Math.max(el.size * .2, down) };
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
  // `size` is the number of pixels of a unit of the artboard in a file. There the picture is drawn without being scaled, and it begins and ends
  // at a whole unit, because browsers round the tiles of a pattern up: 20.000001 pixels become 21, with soft edges. Such pictures
  // are kept in `known`, and those for the screen as long as the file is open.
  const pictureOf = (el, from = extras, size = 0, known = pictures.get(from) ?? pictures.set(from, new Map()).get(from)) => {
    let { x, y, w, h } = el.view;
    const [a, b, c, d] = el.m, exact = size * Math.max(Math.hypot(a, b), Math.hypot(c, d)), longer = Math.max(w, h), isScaled = !(exact > 0 && exact * (longer + 2) <= 8192);
    const scale = el.rawInner.includes('vector-effect') ? 1 : isScaled ? 2000 / longer : exact, key = size ? `${scale} ${el.rawInner}` : el.rawInner;
    if (known.has(key)) return known.get(key);
    if (scale === exact && longer > 8) [x, y, w, h] = [Math.floor(x), Math.floor(y), Math.ceil(x + w) - Math.floor(x), Math.ceil(y + h) - Math.floor(y)];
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
      image.onload = () => withShadows(image, markup).then(drawn => { if (drawn !== image) picture.image = keptPicture(drawn); }).catch(() => {}).then(() => end('loaded'));
      image.onerror = () => end('failed');
    });
    const { defs = {}, sheet = '' } = from, kept = classFor(sheet, [el]), reused = kept && kept + '-reused', holder = holderOf(el, kept);
    // Where a group is reused in itself, browsers stop. A second one with the same id would be shown.
    const isInItself = (id, from = id, seen = new Set()) => [...(defs[from] ?? '').matchAll(/href="#([^"]+)"/g)].some(([, next]) => next === id || !seen.has(next) && isInItself(id, next, seen.add(next)));
    const { ids, inside } = neededBy([el], defs, sheet), needed = ids.filter(id => !(inside.has(id) && idsOf(defs[id]).some(part => inside.has(part) && isInItself(part)))).map(id => defs[id]).join(''), plain = `${kept ? inDefs(needed, kept, askedNames(from)) : `<defs>${needed}</defs>`}<${holder}${kept ? ` class="${kept}"` : ''}>${el.rawInner}</${holder}>`, drawn = kept ? reusedInClass(plain, reused) : plain;
    // Safari would blend what is in there with what the canvas shows already.
    const isolated = `${from.sheet} ${el.rawInner} ${needed}`.includes('mix-blend-mode') ? ' style="isolation:isolate"' : '';
    const own = [wide / scale, high / scale], made = by => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"${isolated} width="${own[0] * by}" height="${own[1] * by}" viewBox="${x} ${y} ${own.join(' ')}">${styleBlock(kept ? limitedTo(kept, sheet, drawn === plain ? '' : reused) : sheet)}${drawn}</svg>`;
    // Browsers do not let the shadows of text grow along with a drawing, only with a picture in it.
    const markup = [sheet, drawn].some(text => text.includes('text-shadow')) ? framedPicture(made(1), ...own, { by: scale }) : made(scale), show = () => { image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup); }, inner = innerPictures(markup);
    if (inner) inner.then(held => { picture.ready.then(() => { held.length = 0; }); show(); }); else show();
    known.set(key, picture);
    return picture;
  };
  // Rules of the opened file are for the parts that came with them, and not for other shapes or the background. So these
  // parts are in an element of a class that nothing else has, and what a <use> shows has another class. Without such rules
  // there is none.
  let limited = {}; // the rules that were used last, because every kept part needs the same ones
  const limitedTo = (name, sheet, reused = '') => {
    if (limited.name !== name || limited.sheet !== sheet || limited.reused !== reused) limited = { name, sheet, reused, css: limitedCSS(sheet, name, [], reused) };
    return limited.css;
  };
  const classFor = (sheet, raws) => {
    if (!raws.length || !sheet || !limitedTo('kept', sheet).includes('.kept')) return undefined;
    let name = 'kept';
    while (sheet.includes(name) || raws.some(el => el.rawInner.includes(name))) name += '-part';
    return name;
  };
  // The element around such a part. The file does not have it, so it is none that its rules name, as they do with g: a
  // switch, which shows its first part, or a link without an address for stored drawings that have several. Browsers draw no
  // link that is in another one.
  const holderOf = (el, kept) => !kept ? 'g' : !/<\/svg>\s*<svg\b/.test(el.rawInner) ? 'switch' : /<a\b/.test(el.rawInner) ? 'g' : 'a';
  // The ids of the definitions that kept parts need and do not hold themselves. Rules can need the id of a group whose parts
  // became several elements. It stands around each of them then, with only that part, and what reuses the group needs the
  // whole one. The definition can have groups around it for the rules. A group stands before what is in it: the first of
  // two gradients with the same id is the one that counts, and only in its group do the rules for that group reach it.
  const neededBy = (raws, defs, sheet) => {
    const inside = new Set(raws.flatMap(el => idsOf(el.rawInner)));
    const isPart = id => {
      const tag = sheet && [...defs[id].matchAll(/<(?:g|a|svg|switch)\b(?<!<(?:g|a|svg|switch)\b[^>]*?<(?:g|a|svg|switch))[^>]*>/g)].find(([text]) => idsOf(text).includes(id));
      return Boolean(tag) && !raws.some(el => el.rawInner.includes(defs[id].slice(tag.index, defs[id].length - [...defs[id].slice(0, tag.index).matchAll(/<([\w:]+)/g)].reduce((sum, [, name]) => sum + `</${name}>`.length, 0))));
    };
    const ids = [...new Set(raws.flatMap(el => el.needs ?? []))].filter(id => Object.hasOwn(defs, id) && (!inside.has(id) || isPart(id)));
    const sizes = sheet && new Map(ids.map(id => [id, idsOf(defs[id]).length]));
    return { inside, ids: sizes ? ids.sort((a, b) => sizes.get(b) - sizes.get(a)) : ids };
  };
  // The names of the opened drawing that its rules can ask for.
  const askedNames = ({ names = {}, sheet = '' }) => Object.fromEntries(Object.entries(names).filter(([name, value]) => name === 'id' ? sheet.includes('#' + CSS.escape(value)) || /\[\s*id\b/.test(sheet)
    : name === 'class' ? value.split(/\s+/).some(part => part && sheet.includes('.' + CSS.escape(part))) || /\[\s*class\b/.test(sheet) : sheet.includes(name)));
  // The definitions of such parts, in a picture as the parts themselves are, so that rules for the drawing reach them, also
  // those that ask for its names. `unique` is that of serializeEl().
  const inDefs = (markup, kept, names = {}, unique = text => text) => markup && `<defs class="${kept}">${unique(`<svg${attributes(names)}>`)}${markup}</svg></defs>`;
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
  let forFile = null; // the pictures for the file that is being drawn
  const drawEl = (ctx, el) => {
    if (el.hidden) return;
    const opacity = el.opacity ?? 1;
    ctx.save();
    if (el.type === 'raw') {
      const { image, area, loaded, failed } = forFile?.get(el) ?? pictureOf(el);
      if (!loaded && !failed) isMissing = true;
      ctx.globalAlpha = opacity;
      if (el.blend) ctx.globalCompositeOperation = el.blend === 'plus-lighter' ? 'lighter' : el.blend;
      ctx.transform(...el.m);
      const { a, b, c, d, e, f } = ctx.getTransform(), [x, y, w, h] = area;
      if (loaded && !b && !c && [w * a - image.width, h * d - image.height].every(rest => Math.abs(rest) < 1e-6)) {
        ctx.setTransform(1, 0, 0, 1, e + x * a, f + y * d);
        ctx.drawImage(image, 0, 0);
      } else if (loaded) ctx.drawImage(image, x, y, w, h);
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
  const drawAll = (ctx, list = elements) => {
    if (!list.some(el => el.blend)) { for (const el of list) drawEl(ctx, el); return; }
    // Colors mix with what the drawing itself has below, and not with the grid of the editor.
    const layer = mkCanvas(ctx.canvas.width, ctx.canvas.height), to = layer.getContext('2d');
    to.setTransform(ctx.getTransform());
    if (boardBg === 'white') { to.fillStyle = '#ffffff'; to.fillRect(0, 0, board.w, board.h); }
    for (const el of list) drawEl(to, el);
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
    const [name, place] = $('[data-selection-readout]').children, bb = el && bboxOf(el);
    name.textContent = el ? el.name : 'Nothing selected';
    place.textContent = el ? ` · ${el.hidden ? 'hidden' : bb ? `${shown(bb.x)},${shown(bb.y)} ${shown(bb.w)}×${shown(bb.h)}` : ''}` : '';
  };
  const syncZoomReadout = viewScale => {
    const percent = Math.round((zoomFit ? viewScale : zoomScale) * 100), slider = $('[data-zoom-slider]');
    $('[data-zoom-pct]').textContent = zoomFit ? 'Fit' : percent + '%';
    if (zoomFit) { // It can be far below or above the usual range, for a poster or an icon. The slider goes on from there.
      slider.min = Math.max(1, Math.min(10, Math.floor(percent / 2)));
      slider.max = Math.max(400, percent * 4);
    }
    if (zoomFit || document.activeElement !== slider) slider.value = percent;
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
    sctx.setTransform(stage.width / board.w, 0, 0, stage.height / board.h, 0, 0); // The artboard fills the rounded size.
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
    const drawing = shapingEl();
    if (drawing) drawNodes(drawing.points, handlesOf(drawing.points, false).concat([[drawing.points.at(-1), shaping.out], [drawing.points[0], shaping.back]].filter(([, handle]) => handle)), pixel);
    else if (tool === 'nodes' && sel?.type === 'path') drawNodes(sel.points, handlesOf(sel.points, sel.closed), pixel, sel.points[anchorOf(sel)]);
    stage.style.width = Math.max(1, Math.round(displayW)) + 'px';
    stage.style.maxWidth = 'none'; // The style sheet limits canvases to the panel, which would undo any zoom above Fit.
    stage.style.height = 'auto';
    syncZoomReadout(viewScale);
    syncSelectionReadout();
    syncAnchor();
    autosave.schedule();
  };
  const drawNodes = (points, handles, pixel, chosen) => {
    sctx.save();
    sctx.lineWidth = pixel;
    sctx.strokeStyle = '#ff4fa3';
    const isApart = (a, b, pixels) => Math.hypot(a.x - b.x, a.y - b.y) > pixels * pixel;
    for (const [point, handle] of handles) {
      if (!isApart(point, handle, 4)) continue; // The dot of the point covers it.
      sctx.beginPath();
      sctx.moveTo(point.x, point.y);
      sctx.lineTo(handle.x, handle.y);
      sctx.stroke();
    }
    let last = null;
    for (const p of points) {
      if (last && !isApart(p, last, .5)) continue;
      last = p;
      sctx.fillStyle = '#d3f578';
      sctx.beginPath();
      sctx.arc(p.x, p.y, 4 * pixel, 0, Math.PI * 2);
      sctx.fill();
      sctx.fillStyle = '#111';
      sctx.fillRect(p.x - 1.5 * pixel, p.y - 1.5 * pixel, 3 * pixel, 3 * pixel);
    }
    if (chosen) {
      sctx.beginPath();
      sctx.arc(chosen.x, chosen.y, 7 * pixel, 0, Math.PI * 2);
      sctx.fillStyle = '#ffffff';
      sctx.fill();
      sctx.lineWidth = 3 * pixel;
      sctx.stroke();
    }
    sctx.restore();
  };
  const sayNone = () => say('Select an element first.');
  // The first points of a shape cannot be seen in a copy, which nobody could finish either.
  const isTooEarly = el => {
    if (el !== shapingEl() || !isUnfinished(el)) return false;
    say(`Add more points first. ${el.type === 'polygon' ? 'A polygon needs three' : 'A path needs two'}.`);
    return true;
  };
  const duplicateElement = id => {
    endDrag();
    const el = byId(id ?? selectedId);
    if (!el) { sayNone(); return; }
    if (isTooEarly(el)) return;
    const by = Math.min(12, board.w / 10, board.h / 10), { svgId, ...copy } = moved(el, by, by);
    copy.id = ++elSeq;
    copy.name = el.name + ' copy';
    elements.splice(elements.indexOf(el) + 1, 0, copy);
    selectedId = copy.id;
    history.commit('Duplicate element');
    showAll();
  };
  const deleteElement = id => {
    endDrag();
    const target = id ?? selectedId;
    if (!byId(target)) { sayNone(); return; }
    elements = elements.filter(e => e.id !== target);
    // It may be the one that is being drawn.
    if (shaping?.id === target) { ended.add(target); shaping = null; }
    if (selectedId === target) selectedId = null;
    history.commit('Delete element');
    showAll();
  };
  const reorder = (id, by) => {
    endDrag();
    const i = elements.findIndex(e => e.id === id), j = i + by;
    if (i < 0) { sayNone(); return; }
    if (j < 0 || j >= elements.length) { say(`${elements[i].name} is at the ${by > 0 ? 'front' : 'back'} already.`); return; }
    [elements[i], elements[j]] = [elements[j], elements[i]];
    history.commit(by > 0 ? 'Bring forward' : 'Send backward');
    renderElements(id);
    render();
  };
  let listFrom = 0;
  const kindOf = el => el.type === 'raw' ? el.rawTag : el.type;
  // The label of every control in the list says which element it is for. Those with the same name are counted from the top
  // of the list.
  const labelRows = () => {
    const nameOf = el => el.name?.trim() || kindOf(el), totals = new Map(), passed = new Map(), labels = new Map();
    for (const name of elements.map(nameOf)) totals.set(name, (totals.get(name) ?? 0) + 1);
    for (const el of elements.toReversed()) {
      const name = nameOf(el), at = (passed.get(name) ?? 0) + 1;
      passed.set(name, at);
      labels.set(String(el.id), totals.get(name) > 1 ? `${name} (${at} of ${totals.get(name)})` : name);
    }
    for (const node of host.querySelectorAll('[data-label]')) node.setAttribute('aria-label', node.dataset.label.replace('*', () => labels.get(node.closest('[data-el-row]').dataset.elRow)));
  };
  // Builds a panel anew. The keyboard stays on the control that it was on, or goes to the one that has taken its place.
  const rebuild = (box, name, build) => {
    const now = box.contains(document.activeElement) ? document.activeElement : null, all = () => [...box.querySelectorAll('button,input')];
    const key = now?.getAttributeNames().find(key => key.startsWith(name)), value = now?.getAttribute(key ?? ''), sameKind = () => all().filter(node => node.hasAttribute(key)), place = key ? sameKind().indexOf(now) : -1;
    build();
    if (!key) return;
    const like = sameKind(), next = like.find(node => node.getAttribute(key) === value && value) ?? like[Math.min(place, like.length - 1)];
    const other = next ?? all().find(node => !node.disabled);
    if (!other) box.tabIndex = -1; // It says that nothing is left.
    if (!other?.disabled) (other ?? box).focus();
  };
  // `shownId` is the element that has to be on the list, instead of the selected one.
  const renderElements = shownId => rebuild($('[data-element-list]'), 'data-el-', () => listElements(shownId));
  const listElements = (shownId = selectedId) => {
    const box = $('[data-element-list]');
    // Thousands of rows would take the browser seconds, so the list shows a part, with the selected element in it.
    const all = [...elements].reverse(), at = all.findIndex(el => el.id === shownId);
    if (at >= 0 && (at < listFrom || at >= listFrom + ROWS)) listFrom = Math.floor(at / ROWS) * ROWS;
    if (listFrom >= all.length) listFrom = Math.max(0, Math.floor((all.length - 1) / ROWS) * ROWS);
    const pages = all.length <= ROWS ? '' : `<div class="widget-controls"><button type="button" class="button secondary-button" data-list-step="-1" ${listFrom ? '' : 'disabled'}>Previous</button><span class="muted">${listFrom + 1} to ${Math.min(all.length, listFrom + ROWS)} of ${all.length}</span><button type="button" class="button secondary-button" data-list-step="1" ${listFrom + ROWS < all.length ? '' : 'disabled'}>Next</button></div>`;
    box.innerHTML = pages + all.slice(listFrom, listFrom + ROWS).map(el => `<div class="layer-row ${el.id === selectedId ? 'is-active' : ''}" data-el-row="${el.id}">
      <button type="button" class="el-kind" data-el-select="${el.id}" data-label="${esc(kindOf(el))}, *" aria-pressed="${el.id === selectedId}" title="Select" style="border:0;padding:0;background:none;font-family:inherit;text-align:left;overflow:hidden;text-overflow:ellipsis;cursor:pointer">${esc(kindOf(el))}</button>
      <input type="text" data-el-name="${el.id}" value="${esc(el.name)}" data-label="Name of *">
      <button type="button" class="icon-button" data-el-forward="${el.id}" title="Bring forward" data-label="Bring * forward">↑</button>
      <button type="button" class="icon-button" data-el-back="${el.id}" title="Send backward" data-label="Send * backward">↓</button>
      <button type="button" class="icon-button" data-el-dup="${el.id}" title="Duplicate" data-label="Duplicate *">⧉</button>
      <button type="button" class="icon-button" data-el-del="${el.id}" title="Delete" data-label="Delete *">✕</button>
    </div>`).join('') || '<p class="muted">No elements yet.</p>';
    labelRows();
    box.querySelectorAll('[data-list-step]').forEach(b => b.addEventListener('click', () => {
      listFrom += Number(b.dataset.listStep) * ROWS;
      select(all[listFrom].id);
      showAll();
      (box.querySelector(`[data-list-step="${b.dataset.listStep}"]:enabled`) ?? box.querySelector('[data-list-step]:enabled')).focus();
    }));
    box.querySelectorAll('[data-el-row]').forEach(row => row.addEventListener('click', event => {
      if (event.target.closest('button:not([data-el-select]),input')) return;
      select(Number(row.dataset.elRow));
      anchor = null; // Whoever chooses the whole element means all of it.
      showAll();
    }));
    box.querySelectorAll('[data-el-forward]').forEach(b => b.addEventListener('click', () => reorder(Number(b.dataset.elForward), 1)));
    box.querySelectorAll('[data-el-back]').forEach(b => b.addEventListener('click', () => reorder(Number(b.dataset.elBack), -1)));
    box.querySelectorAll('[data-el-dup]').forEach(b => b.addEventListener('click', () => duplicateElement(Number(b.dataset.elDup))));
    box.querySelectorAll('[data-el-del]').forEach(b => b.addEventListener('click', () => deleteElement(Number(b.dataset.elDel))));
    box.querySelectorAll('[data-el-name]').forEach(input => input.addEventListener('change', () => {
      const el = byId(Number(input.dataset.elName));
      if (!el) return;
      change(el, { name: input.value });
      history.commit('Rename element');
      labelRows();
      syncSelectionReadout();
      if (el.id === selectedId) $('[data-props] .dock-sub').textContent = input.value;
    }));
  };
  // Without a width there is no outline, whatever its color.
  const hasPaint = (el, key) => isSeen(el[key]) && (key !== 'stroke' || el.strokeW > 0);
  const paintControls = (el, key, label) => `<label>${label} <input type="color" data-pr-${key} value="${esc(hexColor(isSeen(el[key]) ? el[key] : el[key + 'Before'] ?? '#000000'))}"></label>
      <label class="switch"><input type="checkbox" data-pr-no-${key} ${hasPaint(el, key) ? '' : 'checked'}><span></span> No ${label.toLowerCase()}</label>`;
  // The numbers for the place and the size of an element, with their labels. What is no rectangle, ellipse or line has
  // those of the box around it. Text has the size of its letters, and what is kept as in the file that of the file.
  const placeOf = el => {
    if (el.type === 'line') return [['X1', 'x', el.x], ['Y1', 'y', el.y], ['X2', 'x2', el.x2], ['Y2', 'y2', el.y2]];
    const { x, y, w, h } = bboxOf(el), size = el.type === 'text' || el.type === 'raw' ? [] : [['Width', 'w', w], ['Height', 'h', h]];
    return [['X', 'x', x], ['Y', 'y', y], ...size];
  };
  const placed = (el, key, value) => {
    if (key === 'w' || key === 'h') {
      const size = value > 0 ? value : 1;
      return el.points ? { ...el, points: resizedPoints(el.points, el.closed || el.type === 'polygon', { [key]: size }) } : { ...el, [key]: size };
    }
    if (['rect', 'ellipse', 'line'].includes(el.type)) return { ...el, [key]: value };
    const by = value - bboxOf(el)[key];
    return moved(el, key === 'x' ? by : 0, key === 'y' ? by : 0);
  };
  // A line that is upright has no width to change.
  const isFixed = (el, key, value) => Boolean(el.points) && (key === 'w' || key === 'h') && !num(value);
  // Writes the numbers of the selected element anew, but not into the field that somebody types in.
  const syncPlace = () => {
    const el = selected();
    if (el) for (const [, key, value] of placeOf(el)) {
      const field = $(`[data-pr-${key}]`);
      if (!field || field === document.activeElement) continue;
      field.value = shown(value);
      field.disabled = isFixed(el, key, value);
    }
  };
  const renderProps = () => rebuild($('[data-props]'), 'data-', buildProps);
  const buildProps = () => {
    const box = $('[data-props]');
    const el = selected();
    history.seal();
    if (!el) { box.innerHTML = `<div class="dock-head"><span class="dock-title">Properties</span><button type="button" class="dock-toggle" data-dock-toggle aria-expanded="true" aria-label="Collapse Properties panel">${icon('down', 15)}</button></div><div class="dock-body"><p class="muted">Nothing selected.</p></div>`; syncSelectionReadout(); return; }
    const bb = bboxOf(el) || { x: 0, y: 0, w: 0, h: 0 };
    let extra = '';
    if (el.type === 'text') {
      extra = `<label>Text <input type="text" data-pr-text value="${esc(el.str)}"></label>
        <label>Size <input type="number" data-pr-size value="${esc(shown(el.size))}" min="6" max="500"></label>
        <label class="switch"><input type="checkbox" data-pr-bold ${(el.weight ?? 700) >= 600 ? 'checked' : ''}><span></span> Bold</label>`;
    } else if (el.type === 'raw') {
      extra = el.old ? reading ? '<p class="muted" data-still-reading>This shape is still being read.</p>' : '<p class="muted">This shape cannot be read. The exported SVG still has it.</p>' : el.hidden ? `<p class="muted">Hidden in the opened file (${esc(el.rawTag)}). It stays hidden in the exported SVG until you delete it.</p>` : `<p class="muted">Kept as it was in the opened file (${esc(el.rawTag)}). Move it with Select, change its opacity, or delete it.</p>`;
    } else if (el === shapingEl()) extra = `<p class="muted">Bounding box ${shown(bb.x)},${shown(bb.y)} ${shown(bb.w)}×${shown(bb.h)}.</p>`;
    else if (el.points) extra = `<p class="muted">${el.type === 'path' ? 'Use the Nodes tool to change its anchors.' : 'Convert it to a path to change its corners with the Nodes tool.'}</p>`;
    const place = el.hidden || el === shapingEl() ? [] : placeOf(el).map(([label, key, value]) => `<label>${label} <input type="number" step="any" data-pr-${key} value="${shown(value)}" ${isFixed(el, key, value) ? 'disabled' : ''}></label>`);
    for (let i = 0; i < place.length; i += 2) extra += `<div class="dock-pair">${place[i]}${place[i + 1]}</div>`;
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
    const set = values => { const now = byId(el.id); if (now) { change(now, values); render(); syncPlace(); } };
    // Choosing a color turns a fill or an outline on, and an outline needs a width as well as a color.
    const paint = (key, value) => {
      const now = byId(el.id);
      if (!now) return;
      const isOutline = key === 'stroke' && isSeen(value) && !(now.strokeW > 0), { [key + 'Before']: before, ...rest } = now;
      replace(now, { ...rest, [key]: value, ...isOutline ? { strokeW: 1 } : {}, ...!isSeen(value) && isSeen(now[key]) ? { [key + 'Before']: now[key] } : {} });
      render();
      if (isOutline) box.querySelector('[data-pr-sw]').value = 1;
      box.querySelector(`[data-pr-no-${key}]`).checked = !isSeen(value);
    };
    // The color from before, which can be one that the color field cannot hold, such as currentColor.
    const colorOf = key => { const now = byId(el.id); return isSeen(now?.[key]) ? now[key] : now?.[key + 'Before'] ?? box.querySelector(`[data-pr-${key}]`).value; };
    for (const key of ['fill', 'stroke']) {
      on(`[data-pr-${key}]`, e => paint(key, e.target.value));
      on(`[data-pr-no-${key}]`, e => paint(key, e.target.checked ? 'none' : colorOf(key)));
    }
    on('[data-pr-sw]', e => {
      const strokeW = Math.max(0, Number(e.target.value) || 0);
      set({ strokeW });
      if (strokeW && !isSeen(byId(el.id)?.stroke)) paint('stroke', colorOf('stroke'));
      box.querySelector('[data-pr-no-stroke]').checked = !strokeW;
    });
    on('[data-pr-opacity]', e => { box.querySelector('[data-pr-opacity-value]').textContent = e.target.value + '%'; set({ opacity: Number(e.target.value) / 100 }); });
    on('[data-pr-text]', e => set({ str: withoutForbidden(e.target.value) }));
    on('[data-pr-size]', e => set({ size: textSize(e.target) }));
    on('[data-pr-bold]', e => set({ weight: e.target.checked ? 700 : 400 }));
    for (const [, key] of placeOf(el)) on(`[data-pr-${key}]`, e => {
      const now = byId(el.id);
      if (!now) return;
      replace(now, placed(now, key, Number(e.target.value) || 0));
      render();
    });
    box.querySelector('[data-pr-topath]')?.addEventListener('click', () => convertSelected());
    box.querySelector('[data-pr-nodes]')?.addEventListener('click', () => {
      if (el.type !== 'path') { say('Select a path element for node editing.'); return; }
      setTool('nodes');
    });
    syncSelectionReadout();
  };
  // The changes that one control makes until it reports `change` are one step.
  reportEveryNumber(host);
  $('[data-props]').addEventListener('input', ({ target }) => {
    const name = target.getAttributeNames().find(name => name.startsWith('data-pr-'));
    if (name) history.commit('Edit properties', { merge: `${selectedId} ${name}` });
  });
  $('[data-props]').addEventListener('change', () => history.seal());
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
    endDrag();
    const el = selected();
    if (!el) { sayNone(); return; }
    if (isTooEarly(el)) return;
    if (el.type === 'path') { say('This is already a path.'); return; }
    const conv = toPath(el);
    if (!conv) { say(el.type === 'text' ? 'Text cannot be converted to a path here.' : 'This part stays as it was in the opened file, so it cannot be converted to a path.'); return; }
    elements[elements.indexOf(el)] = conv;
    selectedId = conv.id;
    history.commit('Convert to path');
    showAll();
    say('Converted to path. Use the Nodes tool to edit it.');
  };
  const toolGroup = t => (t === 'rect' || t === 'ellipse' || t === 'line' || t === 'polygon' || t === 'pen') ? 'style' : t;
  const setTool = next => {
    endDrag();
    finishShaping();
    tool = next;
    host.querySelectorAll('[data-vector-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.vectorTool === tool)));
    $('[data-finish]').hidden = !(tool === 'polygon' || tool === 'pen');
    $('[data-add]').hidden = !DRAWS[tool];
    anchor = null;
    const group = toolGroup(next);
    host.querySelectorAll('[data-opt-vector]').forEach(elm => { elm.hidden = elm.dataset.optVector !== group; });
    // A line has one color, the one that is chosen for fills.
    $('[data-fill-name]').textContent = tool === 'line' ? 'Color' : 'Fill';
    $('[data-two-colors]').hidden = tool === 'line';
    const hints = {
      select: 'Select tool: click an element, drag to move. In the artboard, the arrow keys move it too.',
      hand: 'Hand tool: drag to pan the artboard when zoomed past Fit.',
      rect: 'Drag to draw a rectangle.',
      ellipse: 'Drag to draw an ellipse.',
      line: 'Drag to draw a line.',
      polygon: 'Click the corners. A click on the first one, Enter or Finish shape ends the polygon.',
      pen: 'Pen: click for a corner, drag for a curve. Click the first point to close the path. Enter, Escape or a double-click ends it.',
      nodes: 'Nodes: drag anchors to reshape. Double-click a segment to add an anchor. Delete or Alt-click removes one. In the artboard, Enter goes to the next anchor, and the arrow keys move it.',
      text: 'Click the artboard to place text.',
    };
    $('[data-tool-hint]').textContent = hints[tool] + (DRAWS[tool] ? ' Add to artboard, or Enter in the artboard, puts one in the middle.' : '');
    stage.style.cursor = tool === 'hand' ? 'grab' : tool === 'select' ? 'move' : 'crosshair';
    render();
  };
  host.querySelectorAll('[data-vector-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.vectorTool)));
  const alignSelected = mode => {
    endDrag();
    const el = selected();
    if (!el) { sayNone(); return; }
    if (el.hidden) { say(`${el.name} is hidden, so nobody can tell where it is. It was not aligned.`); return; }
    const bb = bboxOf(el);
    if (!bb) return;
    let dx = 0, dy = 0;
    if (mode === 'left') dx = -bb.x;
    else if (mode === 'right') dx = board.w - (bb.x + bb.w);
    else if (mode === 'center-x') dx = (board.w - bb.w) / 2 - bb.x;
    else if (mode === 'top') dy = -bb.y;
    else if (mode === 'bottom') dy = board.h - (bb.y + bb.h);
    else if (mode === 'center-y') dy = (board.h - bb.h) / 2 - bb.y;
    if (dx || dy) replace(el, moved(el, dx, dy));
    history.commit('Align element');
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
  const textSize = ({ value }) => Number(value) > 0 ? Number(value) : 48;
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
        if (!isIn(el.view ? mappedBox(el.m, el.view) : box, 4 * unit)) return false;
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
  const TOOLS = { polygon: 'polygon', path: 'pen' }; // which tool draws a shape point by point
  const shapingEl = () => shaping ? byId(shaping.id) : undefined;
  const finishShaping = () => {
    if (!shaping) return;
    const el = shapingEl();
    ended.add(shaping.id);
    if (el && isUnfinished(el)) {
      elements = elements.filter(e => e !== el);
      if (selectedId === el.id) selectedId = null;
    }
    shaping = null;
    showAll();
  };
  const finish = () => { endDrag(); finishShaping(); setTool('select'); };
  $('[data-finish]').addEventListener('click', finish);
  // ---- Drawing and moving without a pointer ----
  const DRAWS = { rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', polygon: 'Polygon', pen: 'Path', text: 'Text' };
  // The part of the artboard that can be seen in its box, which is smaller when it is zoomed.
  const visibleBoard = () => {
    const rect = stage.getBoundingClientRect(), wrap = $('[data-stage-wrap]').getBoundingClientRect(), unit = screenPixel();
    const left = Math.max(rect.left, wrap.left), top = Math.max(rect.top, wrap.top);
    return { x: (left - rect.left) * unit, y: (top - rect.top) * unit, w: (Math.min(rect.right, wrap.right) - left) * unit, h: (Math.min(rect.bottom, wrap.bottom) - top) * unit };
  };
  // Puts what the chosen tool draws in the middle of the visible part, a quarter as wide and high. The next one goes a
  // little further, so that it does not cover the last, and stays in that part.
  const addInMiddle = () => {
    if (!DRAWS[tool]) { say('Choose a drawing tool first.'); return; }
    endDrag();
    finishShaping();
    const seen = visibleBoard(), w = shown(seen.w / 4) || seen.w / 4, h = shown(seen.h / 4) || seen.h / 4, { fill, ...style } = baseStyle();
    let made;
    if (tool === 'text') {
      made = textOf();
      if (!made) return;
    } else if (tool === 'line') made = lineOf(style, fill, { x: 0, y: 0, x2: w, y2: 0 });
    else if (tool === 'polygon') made = { name: 'Polygon', type: 'polygon', points: polygonPoints(0, 0, Math.min(w, h) / 2, 5), fill, ...style };
    else if (tool === 'pen') made = { name: 'Path', type: 'path', closed: false, points: [{ x: 0, y: h / 2 }, { x: w / 2, y: h / 2, c1: { x: w / 6, y: 0 }, c2: { x: w / 3, y: 0 } }, { x: w, y: h / 2, c1: { x: w * 2 / 3, y: h }, c2: { x: w * 5 / 6, y: h } }], fill, ...style };
    else made = { name: DRAWS[tool], type: tool, x: 0, y: 0, w, h, fill, ...style };
    const box = bboxOf(made), step = Math.min(12, seen.w / 20, seen.h / 20), middle = freePlace(seen, box, step, [], shown);
    const place = freePlace(seen, box, step, elements.filter(el => !el.hidden).map(bboxOf), shown) ?? middle;
    const el = addElement(moved(made, place.x - box.x, place.y - box.y));
    history.commit(tool === 'text' ? 'Add text' : `Draw ${DRAWS[tool].toLowerCase()}`);
    showAll();
    if (TOOLS[el.type] || tool === 'text') setTool('select');
    stage.focus();
    say(`Added ${el.name} ${place.x === middle.x && place.y === middle.y ? 'in the middle, ' : ''}${whereIs(el)}. The arrow keys move it, with Shift ten times as far.`);
  };
  const whereIs = el => { const { x, y } = bboxOf(el); return `at ${shown(x)},${shown(y)}`; };
  // An arrow key moves by one unit, or by a tenth of one on artboards such as those of icons.
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  let nudged = null; // what is said when the key is let go
  const nudge = event => {
    const by = (event.shiftKey ? 10 : 1) * (places() > 3 ? .1 : 1), [dx, dy] = ARROWS[event.key].map(value => value * by);
    endDrag();
    const el = selected();
    if (!el) return;
    if (tool === 'nodes') {
      if (moveAnchor(dx, dy)) nudged = () => sayAnchor();
      return;
    }
    if (el.hidden) { say(`${el.name} is hidden, so nobody can tell where it is. It was not moved.`); return; }
    replace(el, moved(el, dx, dy));
    // What a held key does is one step.
    history.commit('Move element', { merge: `nudge ${el.id}` });
    render();
    syncPlace();
    nudged = () => { const now = selected(); if (now) say(`${now.name} moved, ${whereIs(now)}.`); };
  };
  const endNudge = () => { const tell = nudged; nudged = null; if (tell) { history.seal(); tell(); } };
  stage.addEventListener('keyup', event => { if (ARROWS[event.key]) endNudge(); });
  stage.addEventListener('blur', endNudge);
  $('[data-add]').addEventListener('click', addInMiddle);
  onEnter($('[data-opt-vector=text]'), addInMiddle);
  // ---- Anchors ----
  // Which anchor of an element is chosen, or -1.
  const anchorOf = el => tool === 'nodes' && el?.type === 'path' && anchor?.id === el.id && anchor.index < el.points.length ? anchor.index : -1;
  // The selected path, or a message and null. With `needsAnchor`, one of its anchors has to be chosen as well.
  const nodesPath = (needsAnchor = true) => {
    const el = selected();
    if (el?.type !== 'path') say('Select a path element first (Select tool), then use Nodes.');
    else if (needsAnchor && anchorOf(el) < 0) say('Choose an anchor first: click it, or use Next anchor.');
    else return el;
    return null;
  };
  // What somebody types stays, unless Undo or Redo brings another place.
  const syncAnchor = (isOther = false) => {
    if (tool !== 'nodes') return;
    const el = selected(), index = anchorOf(el), point = el?.points?.[index];
    $('[data-anchor-readout]').textContent = el?.type !== 'path' ? 'No path is selected.' : point ? `Anchor ${index + 1} of ${el.points.length}` : `${count(el.points.length, 'anchor')}, none chosen.`;
    for (const key of ['x', 'y']) {
      const field = $(`[data-anchor-${key}]`);
      field.disabled = !point;
      if (isOther || field !== document.activeElement || !point) field.value = point ? shown(point[key]) : '';
    }
  };
  const sayAnchor = (what = '') => {
    const el = selected(), index = anchorOf(el), point = el?.points?.[index];
    if (point) say(`${what}Anchor ${index + 1} of ${el.points.length} at ${shown(point.x)},${shown(point.y)}.`);
  };
  const stepAnchor = by => {
    endDrag();
    const el = nodesPath(false), total = el?.points.length;
    if (!total) return;
    const now = anchorOf(el);
    anchor = { id: el.id, index: now < 0 ? by > 0 ? 0 : total - 1 : (now + by + total) % total };
    render();
    sayAnchor();
  };
  const moveAnchor = (dx, dy) => {
    const el = nodesPath();
    if (!el) return false;
    change(el, { points: movedPoint(el.points, el.closed, anchor.index, dx, dy) });
    history.commit('Move anchor', { merge: `anchor ${el.id} ${anchor.index}` });
    render();
    syncPlace();
    return true;
  };
  const splitAt = (el, segment) => {
    change(el, { points: splitSegment(el.points, segment) });
    anchor = { id: el.id, index: segment[0] + 1 };
    history.commit('Split segment');
    renderProps();
    render();
  };
  // A new anchor in the middle of the segment behind the chosen one. The last one of an open path has only one before it.
  const addAnchor = () => {
    endDrag();
    const el = nodesPath();
    if (!el) return;
    const segments = segmentsOf(el.points, el.closed), segment = segments.find(([from]) => from === anchor.index) ?? segments.find(([, to]) => to === anchor.index);
    if (!segment) { say('This anchor has no segment beside it.'); return; }
    splitAt(el, segment);
    sayAnchor('Anchor added. ');
  };
  const deleteAnchor = () => {
    endDrag();
    const el = nodesPath();
    if (!el) return;
    if (el.points.length <= 2) { say('A path needs two anchors. To remove all of it, delete the element.'); return; }
    change(el, { points: withoutPoint(el.points, el.closed, anchor.index) });
    // The next one takes its place, or the one before the last.
    anchor = { id: el.id, index: Math.min(anchor.index, el.points.length - 2) };
    history.commit('Delete anchor');
    renderProps();
    render();
    sayAnchor('Anchor deleted. ');
  };
  // The commands of the Element menu work with any tool.
  const withNodes = run => { if (tool !== 'nodes') setTool('nodes'); run(); };
  host.querySelectorAll('[data-anchor-step]').forEach(b => b.addEventListener('click', () => stepAnchor(Number(b.dataset.anchorStep))));
  $('[data-anchor-add]').addEventListener('click', addAnchor);
  $('[data-anchor-delete]').addEventListener('click', deleteAnchor);
  for (const key of ['x', 'y']) {
    const field = $(`[data-anchor-${key}]`);
    field.addEventListener('input', () => {
      const point = selected()?.points?.[anchorOf(selected())];
      if (!point) return;
      const by = (Number(field.value) || 0) - point[key];
      moveAnchor(key === 'x' ? by : 0, key === 'y' ? by : 0);
    });
    field.addEventListener('change', () => history.seal());
  }
  const onStage = () => document.activeElement === stage;
  const isIn = name => Boolean(document.activeElement?.closest(name));
  const shortcuts = bindShortcuts(host, [
    { keys: 'V', label: 'Select', run: () => setTool('select') },
    { keys: 'H', label: 'Hand', run: () => setTool('hand') },
    { keys: 'R', label: 'Rectangle', run: () => setTool('rect') },
    { keys: 'E', label: 'Ellipse', run: () => setTool('ellipse') },
    { keys: 'L', label: 'Line', run: () => setTool('line') },
    { keys: 'P', label: 'Pen', run: () => setTool('pen') },
    { keys: 'N', label: 'Nodes', run: () => setTool('nodes') },
    { keys: 'T', label: 'Text', run: () => setTool('text') },
    { keys: 'Escape', when: () => drag, run: () => { restoreSnap(history.state); showAll(); } },
    { keys: ['Enter', 'Escape'], label: 'Finish the shape', when: () => shaping, run: finish },
    { keys: 'Enter', label: 'Add a shape in the middle, or go to the next anchor', hold: false, when: () => !isIn('input') && (DRAWS[tool] || (tool === 'nodes' && selected()?.type === 'path')), run: event => { if (tool === 'nodes') { stage.focus(); stepAnchor(event.shiftKey ? -1 : 1); } else addInMiddle(); } },
    // With the Hand tool, and without a selection, they scroll as everywhere else.
    { keys: Object.keys(ARROWS), label: 'Move the selection, with Shift ten times as far', when: () => onStage() && tool !== 'hand' && !shaping && selected(), run: nudge },
    // In the list of elements, they are for the whole element.
    { keys: ['Delete', 'Backspace'], when: () => anchorOf(selected()) >= 0 && !isIn('[data-element-list]'), run: deleteAnchor },
    { keys: ['Delete', 'Backspace'], label: 'Remove the selection', when: () => selectedId, run: () => deleteElement(selectedId) },
    // These fields change the drawing at once. The browser cannot take back what the arrow keys did in them.
    ...undoKeys(undo, redo, { inFields: field => field.matches('[data-props] input, [data-anchor-x], [data-anchor-y]') }),
  ]);
  // A distance in pixels of the screen, on the artboard. A finger is less exact than a mouse.
  const reach = (event, pixels) => pixels * (event.pointerType === 'touch' ? 2 : 1) * screenPixel();
  const isNear = (event, p, point, pixels) => Math.hypot(p.x - point.x, p.y - point.y) < reach(event, pixels);
  const at = ({ x, y }) => ({ x, y });
  const lineOf = (style, color, place) => ({ name: 'Line', type: 'line', ...style, stroke: color, fill: 'none', strokeW: Math.max(1, style.strokeW), cap: 'round', ...place });
  // The text of the tool at 0,0, or a message and null.
  const textOf = () => {
    const str = withoutForbidden($('[data-text-value]').value);
    if (!str.trim()) { say('Type text in the Text field first.'); return null; }
    return {
      name: 'Text: ' + characters(str).slice(0, 16).join(''), type: 'text', str, x: 0, y: 0, size: textSize($('[data-text-size]')),
      font: $('[data-text-font]').value, weight: 700, fill: $('[data-text-fill]').value, stroke: $('[data-stroke]').value, strokeW: 0, opacity: 1,
    };
  };
  const addElement = values => {
    const el = { id: ++elSeq, ...values };
    elements.push(el);
    selectedId = el.id;
    return el;
  };
  // The next point of the polygon or pen path that is being drawn, or the first one of a new shape.
  const addPoint = (event, p) => {
    const isPen = tool === 'pen', el = shapingEl(), points = el?.points ?? [], first = points[0], last = points.at(-1);
    const isClosable = points.length > 2 || (isPen && points.length === 2 && (points[1].c1 || shaping.out || shaping.back));
    if (isClosable && isNear(event, p, first, 10)) {
      if (!isPen) { finish(); return; }
      const { out, back } = shaping;
      change(el, { closed: true, points: [out || back ? { ...first, c1: out ?? at(last), c2: back ?? at(first) } : first, ...points.slice(1)] });
      drag = { mode: 'close', label: 'Close path', id: el.id, out: out ?? at(last) };
      return;
    }
    if (el) {
      const { out } = shaping;
      change(el, { points: [...points, out ? { ...p, c1: out, c2: at(p) } : p] });
      selectedId = el.id;
      shaping = { ...shaping, out: undefined };
      if (isPen) drag = { mode: 'curve', label: 'Add path point', id: el.id, index: points.length, out: out ?? at(last) };
      else history.commit('Add polygon point');
    } else {
      if (shaping) ended.add(shaping.id);
      const { id } = addElement({ name: isPen ? 'Path' : 'Polygon', type: isPen ? 'path' : 'polygon', points: [p], ...isPen ? { closed: false } : {}, ...baseStyle() });
      shaping = { id };
      if (isPen) drag = { mode: 'curve', label: 'Start path', id, index: 0 };
      else history.commit('Start polygon');
    }
    // The Pen shows them when its drag ends.
    if (!isPen) { renderElements(); renderProps(); }
    isDoubled = Boolean(el);
  };
  let isDoubled = false; // whether the last press added a further point, which a double-click takes back
  // Ends a drag. What it changed is one undo step.
  const endDrag = () => {
    panDrag = null;
    if (!drag) return;
    const { mode, label, id, before } = drag, el = byId(id);
    drag = null;
    if (el && (mode === 'shape' || mode === 'line')) {
      const unit = screenPixel(), box = bboxOf(el), size = Math.max(box.w, box.h);
      if (size < 3 * unit || (mode === 'shape' && !(box.w && box.h))) { elements = elements.filter(e => e !== el); selectedId = before; }
    }
    if (mode === 'close') { ended.add(id); shaping = null; }
    if (history.commit(label) || mode === 'close') { renderElements(); renderProps(); }
    if (mode === 'close') setTool('select');
    render();
  };
  // With the Hand tool, and beside the elements with the Select tool, a finger scrolls the artboard and the page as everywhere else.
  scrollsExcept(stage, touch => tool === 'select' ? Boolean(hitTest(toBoard(touch))) : tool !== 'hand');
  stage.addEventListener('pointerdown', event => {
    if (event.button || ((drag || panDrag) && (drag || panDrag).pointer !== event.pointerId)) return; // another button or finger
    endDrag();
    const p = toBoard(event);
    try { stage.setPointerCapture(event.pointerId); } catch { /* synthetic */ }
    if (tool === 'hand') {
      if (event.pointerType === 'touch') return;
      const wrap = $('[data-stage-wrap]');
      panDrag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, sl: wrap.scrollLeft, st: wrap.scrollTop };
      return;
    }
    if (tool === 'select') {
      const el = hitTest(p);
      select(el?.id ?? null);
      renderElements();
      renderProps();
      if (el) drag = { mode: 'move', label: 'Move element', id: el.id, orig: el };
    } else if (tool === 'rect' || tool === 'ellipse') drag = { mode: 'shape', label: `Draw ${tool === 'rect' ? 'rectangle' : 'ellipse'}`, before: selectedId };
    else if (tool === 'line') drag = { mode: 'line', label: 'Draw line', before: selectedId };
    else if (tool === 'polygon' || tool === 'pen') addPoint(event, p);
    else if (tool === 'nodes') {
      const el = selected();
      if (!el || el.type !== 'path') { say('Select a path element first (Select tool), then use Nodes.'); return; }
      let best = 0, bestD = Infinity;
      el.points.forEach((pt, i) => { const d = Math.hypot(p.x - pt.x, p.y - pt.y); if (d < bestD) { bestD = d; best = i; } });
      const isOnOne = el.points.length && isNear(event, p, el.points[best], 12);
      anchor = isOnOne ? { id: el.id, index: best } : null;
      if (isOnOne && event.altKey) deleteAnchor();
      else if (isOnOne) drag = { mode: 'node', label: 'Move anchor', id: el.id, index: best, orig: el };
    } else if (tool === 'text') {
      const made = textOf();
      if (!made) return;
      addElement({ ...made, x: p.x, y: p.y });
      history.commit('Add text');
      renderElements();
      renderProps();
      setTool('select');
    }
    if (drag) Object.assign(drag, { pointer: event.pointerId, from: p, clientX: event.clientX, clientY: event.clientY });
    render();
  });
  stage.addEventListener('pointermove', event => {
    if (panDrag?.pointer === event.pointerId) {
      const wrap = $('[data-stage-wrap]');
      wrap.scrollLeft = panDrag.sl - (event.clientX - panDrag.x);
      wrap.scrollTop = panDrag.st - (event.clientY - panDrag.y);
      return;
    }
    if (drag?.pointer !== event.pointerId) return;
    // A hand that clicks is never quite still, so a drag begins a little way off.
    drag.isOn ||= Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) >= (event.pointerType === 'touch' ? 6 : 3);
    if (!drag.isOn) return;
    const { mode, from, orig, index } = drag, p = toBoard(event), dx = p.x - from.x, dy = p.y - from.y;
    if (!drag.id) {
      const { fill, ...style } = baseStyle();
      drag.id = addElement(mode === 'shape' ? { name: tool === 'rect' ? 'Rectangle' : 'Ellipse', type: tool, fill, ...style }
        : lineOf(style, fill)).id;
    }
    const el = byId(drag.id);
    if (!el) return;
    if (mode === 'move') replace(el, moved(inPlace(orig), dx, dy));
    else if (mode === 'shape') change(el, { x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(dx), h: Math.abs(dy) });
    else if (mode === 'line') change(el, { x: from.x, y: from.y, x2: p.x, y2: p.y });
    else if (mode === 'node') change(el, { points: movedPoint(orig.points, orig.closed, index, dx, dy) });
    else {
      // The curves on both sides of a point leave it in opposite directions. The curve that closes a path arrives like
      // this at the first point, whose own curve stays.
      const point = el.points[index ?? 0], out = { x: point.x + dx, y: point.y + dy }, back = { x: point.x - dx, y: point.y - dy };
      if (mode === 'curve') shaping = { ...shaping, out, ...index ? {} : { back } };
      if (mode === 'close' || index) change(el, { points: el.points.with(index ?? 0, { ...point, c1: drag.out, c2: back }) });
    }
    render();
  });
  for (const type of ['pointerup', 'pointercancel']) stage.addEventListener(type, event => { if ((drag ?? panDrag)?.pointer === event.pointerId) endDrag(); });
  stage.addEventListener('dblclick', event => {
    const p = toBoard(event);
    if (tool === 'pen' || tool === 'polygon') {
      const el = shapingEl();
      if (!el) return;
      if (isDoubled) {
        change(el, { points: el.points.slice(0, -1) });
        history.commit(history.steps[history.index], { amend: true });
      }
      finish();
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
      splitAt(el, best);
      say('Segment split. Drag the new anchor.');
    }
  });
  const attributes = values => Object.entries(values).map(([name, value]) => value === undefined || value === '' ? '' : ` ${name}="${esc(withoutForbidden(String(value)))}"`).join('');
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
  const titleOf = el => el.title ? `<title>${esc(withoutForbidden(el.title))}</title>` : '';
  // `unique` gives markup whose ids are not in the file yet. Kept parts are in an element of the class `kept`, if there is one.
  const serializeEl = (el, usedIds, unique, kept) => {
    const id = el.type === 'raw' || usedIds.has(el.svgId) ? undefined : el.svgId;
    if (id) usedIds.add(id);
    // The labels of a shape can name the title in it, so both get the same ids.
    const about = `${attributes(el.names ?? {})}>${el.about ?? ''}`, [names, title] = (el.about ? unique('<g' + about).slice(2) : about).split(/>([^]*)/);
    const tag = (name, place) => `<${name}${attributes({ id, ...place })}${styleOf(el)}${names}${title || el.title ? `>${title || titleOf(el)}</${name}>` : '/>'}`;
    if (el.type === 'rect') return tag('rect', { x: num(el.x), y: num(el.y), width: num(el.w), height: num(el.h), rx: el.rx && num(el.rx), ry: el.ry && num(el.ry) });
    if (el.type === 'ellipse') return tag('ellipse', { cx: num(el.x + el.w / 2), cy: num(el.y + el.h / 2), rx: num(Math.abs(el.w / 2)), ry: num(Math.abs(el.h / 2)) });
    if (el.type === 'line') return tag('line', { x1: num(el.x), y1: num(el.y), x2: num(el.x2), y2: num(el.y2) });
    if (el.type === 'polygon') return tag(el.open ? 'polyline' : 'polygon', { points: el.points.map(p => `${num(p.x)},${num(p.y)}`).join(' ') });
    if (el.type === 'path') return tag('path', { d: pathText(el.points, el.closed, places()) });
    if (el.type === 'text') {
      const place = { x: num(el.x), y: num(el.y), 'font-size': num(el.size), 'font-family': el.font, 'font-weight': el.weight ?? 700, 'font-style': el.italic && 'italic', 'text-anchor': el.anchor, 'xml:space': /^\s|\s$|\s\s/.test(el.str) ? 'preserve' : undefined };
      return `<text${attributes({ id, ...place })}${styleOf(el)}${names}>${title || titleOf(el)}${esc(withoutForbidden(el.str))}</text>`;
    }
    if (el.type === 'raw') {
      const m = el.m.map((value, i) => i < 4 ? Number(value.toPrecision(8)) : num(value)), isMoved = m.slice(0, 4).join() === '1,0,0,1';
      const transform = m.join() === IDENTITY.join() ? undefined : isMoved ? `translate(${m[4]} ${m[5]})` : `matrix(${m.join(' ')})`;
      const opacity = other(el.opacity, 1), inner = unique(el.rawInner);
      // A group with an opacity keeps what is in it apart, and in Firefox one with a transform does, so it has to blend itself. So
      // do groups around the part that blends, and groups of isolated parts, which some stored artwork has.
      const first = el.rawInner.match(/^<[^>]*>/)?.[0] ?? '', isInside = /^<(?:g|a|svg|switch)\b/.test(first) && !first.includes('mix-blend-mode');
      const isApart = opacity !== undefined || transform || isInside || /isolation:\s*isolate/.test(el.rawInner);
      const around = attributes({ class: kept, transform, opacity, style: isApart && el.blend ? `mix-blend-mode:${el.blend}` : undefined });
      const holder = holderOf(el, kept);
      return around ? `<${holder}${around}>${inner}</${holder}>` : inner;
    }
    return '';
  };
  const exportBaseName = () => (($('[data-export-name]').value.trim() || 'vector-artwork').replace(/\.(svg|png)$/i, '').trim() || 'vector-artwork');
  const unfinishedNote = () => wholeOnes() === elements ? '' : ' The shape that is still being drawn is not in it.';
  // The SVG file with the elements of `list`. `from` has what else belongs to them, as `extras` does.
  const writtenSvg = (list, { board, from, below = '', style }) => {
    const px = board.px ?? 1, raws = list.filter(el => el.type === 'raw'), { defs = {}, sheet = '', about = '', names = {} } = from;
    const { inside, ids } = neededBy(raws, defs, sheet);
    // Every id is in the file once. The first element keeps it, and copies get new ones.
    const usedIds = new Set(), all = new Set([...inside, ...Object.keys(defs), ...idsOf(about), ...list.map(el => el.svgId)]), renamed = [];
    const unique = markup => {
      const twice = [...new Set(idsOf(markup))].filter(id => usedIds.has(id)), changes = Object.fromEntries(twice.map(id => {
        let next = id, i = 2;
        while (usedIds.has(next) || all.has(next)) next = `${id}-${i++}`;
        usedIds.add(next);
        return [id, next];
      }));
      for (const id of idsOf(markup)) usedIds.add(id);
      if (twice.length) renamed.push(changes);
      return twice.length ? withOtherIds(markup, changes) : markup;
    };
    const describes = unique(about), needed = ids.map(id => usedIds.has(id) ? '' : unique(defs[id])).join('');
    const kept = classFor(sheet, raws), reused = kept && kept + '-reused';
    const id = inside.has(names.id) || usedIds.has(names.id) ? undefined : names.id;
    if (id) usedIds.add(id);
    const shapes = list.map(el => serializeEl(el, usedIds, unique, kept)).join('\n'), reusable = kept ? inDefs(needed, kept, askedNames(from), unique) : needed && `<defs>${needed}</defs>`;
    // Both at once, because a part can reuse something in the definitions, and the other way round.
    const plain = `${reusable}\0${shapes}`, drawn = kept ? reusedInClass(plain, reused) : plain, [definitions, body] = drawn.split('\0');
    const rules = raws.length ? styleBlock(kept ? limitedCSS(sheet, kept, renamed, drawn === plain ? '' : reused) : sheet) : '';
    const head = [describes, rules, definitions].filter(Boolean).map(part => part + '\n').join('');
    const xlink = /\sxlink:/.test(head + body) ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : '';
    return `<svg xmlns="http://www.w3.org/2000/svg"${xlink} viewBox="0 0 ${board.w} ${board.h}" width="${rounded(board.w * px, 3)}" height="${rounded(board.h * px, 3)}"${attributes({ ...names, id, style })}>\n${head}${below}${body}\n</svg>`;
  };
  const doExportSvg = async () => {
    if (reading) await reading;
    const list = wholeOnes(), svg = writtenSvg(list, { board, from: extras, below: boardBg === 'white' ? `<rect width="${board.w}" height="${board.h}" fill="#ffffff"/>\n` : '' });
    offer.show(new Blob([svg], { type: 'image/svg+xml' }), exportBaseName() + '.svg');
    say(`SVG exported with ${count(list.length, 'element')}.${unfinishedNote()}`);
  };
  const doExportPng = async () => {
    if (reading) await reading;
    const scale = clampN(Number($('[data-png-scale]').value) || 2, 1, 4);
    // At 1x, a drawing whose file asks for more than one pixel per unit gets as many as that, within reason.
    const size = scale * Math.max(1, Math.min(board.px ?? 1, 4096 / Math.max(board.w, board.h))), canvas = mkCanvas(board.w * size, board.h * size);
    const list = wholeOnes(), left = unfinishedNote(), known = new Map(), pixels = canvas.width / board.w;
    const exact = new Map(list.filter(el => el.type === 'raw' && !el.hidden).map(el => [el, pictureOf(el, extras, pixels, known)])), waiting = [...exact.values()];
    await Promise.all(waiting.map(({ ready }) => ready));
    if (!canvasWorks(canvas)) {
      say(`This browser cannot create a PNG of ${canvas.width}×${canvas.height} pixels. Choose a smaller ${scale > 1 ? 'PNG scale' : 'artboard'}.`);
      return;
    }
    const ctx = canvas.getContext('2d'), before = offer.changes;
    ctx.scale(canvas.width / board.w, canvas.height / board.h);
    if (boardBg === 'white') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, board.w, board.h); }
    forFile = exact;
    try { drawAll(ctx, list); } finally { forFile = null; }
    let blob;
    try { blob = await imageBlob(canvas); }
    catch (error) { say(reasonOf(error)); return; }
    if (before !== offer.changes) { say('The drawing was changed while the file was being made. Export it again.'); return; }
    offer.show(blob, exportBaseName() + '.png');
    const missing = waiting.filter(({ failed }) => failed).length;
    say('PNG exported at ' + scale + '× (' + canvas.width + '×' + canvas.height + ').' + left + (missing ? ` This browser could not draw ${missing} of the kept parts.` : ''));
  };
  for (const name of ['export-name', 'png-scale']) $(`[data-${name}]`).addEventListener('input', offer.clear);
  $('[data-export-svg]').addEventListener('click', doExportSvg);
  $('[data-export-svg2]').addEventListener('click', doExportSvg);
  $('[data-export-png]').addEventListener('click', doExportPng);
  $('[data-apply-board]').addEventListener('click', () => {
    let isLimited = false;
    // An opened file can have an artboard of less than 10 pixels, which may stay.
    const side = (key, now) => { const value = Number($(`[data-board-${key}]`).value) || now, fits = clampN(value, Math.min(10, now), 8000); isLimited ||= fits !== value; return fits; };
    // The size that is entered is the size of the export, whatever the opened file said about the size of its units.
    board = { w: side('w', board.w), h: side('h', board.h) };
    history.commit('Resize artboard');
    showBoard();
    renderProps();
    render();
    say('Artboard resized to ' + board.w + '×' + board.h + '.' + (isLimited ? ' Each side can have 10 to 8000 pixels.' : ''));
  });
  $('[data-board-bg]').addEventListener('change', e => { boardBg = e.target.value; history.commit('Artboard background'); render(); });
  $('[data-zoom-slider]').addEventListener('input', e => { zoomFit = false; zoomScale = Number(e.target.value) / 100; render(); });
  $('[data-zoom-fit]').addEventListener('click', () => { zoomFit = true; render(); });
  const readFile = fileOpener(async file => {
    const drawing = await readDrawing(await svgText(file), (drawing, style) => writtenSvg(drawing.elements, { board: drawing.board, from: drawing, style })).catch(error => { throw new Error(`${file.name} cannot be opened: ${reasonOf(error)}`); });
    const { defs, sheet, about, names } = drawing, from = Object.keys(defs).length || sheet || about || Object.keys(names).length ? { defs, sheet, about, names } : {};
    const pictureList = drawing.elements.filter(el => el.type === 'raw' && !el.hidden).map(el => pictureOf(el, from));
    await Promise.all(pictureList.map(({ ready }) => ready));
    return { ...drawing, from, failed: pictureList.filter(({ failed }) => failed).length };
  }, say);
  const count = (number, one, many = one + 's') => `${number} ${number === 1 ? one : many}`;
  const openSvg = async (file, again) => {
    const drawing = await readFile(file);
    if (!drawing) return;
    showEncodings($('[data-encodings]'), [file], ([file]) => openSvg(file, true));
    endDrag();
    finishShaping();
    if (!again) autosave.startNew();
    board = drawing.board;
    extras = drawing.from;
    showBoard();
    elements = drawing.elements.map(el => { const id = ++elSeq; return { ...el, id, name: el.name || `${el.type === 'raw' ? el.rawTag : el.type} ${id}` }; });
    selectedId = elements[0]?.id ?? null;
    history.commit('Open SVG');
    zoomFit = true;
    renderElements();
    renderProps();
    render();
    const kept = drawing.fixed.reduce((sum, { count: number }) => sum + number, 0), raws = elements.filter(el => el.type === 'raw').length;
    const reasons = drawing.fixed.sort((a, b) => b.count - a.count).map(({ reason }) => reason);
    say([
      `Imported ${file.name}: ${count(elements.length, 'element')} on a ${rounded(board.w)}×${rounded(board.h)} artboard.${board.px ? ` The file asks for ${rounded(board.w * board.px)}×${rounded(board.h * board.px)} pixels, and exports keep that until you resize the artboard.` : ''}`,
      drawing.hasRoom && 'The artboard has room for the border and the padding of the drawing, as a web page has.',
      kept && `${count(kept, 'part')} ${kept === 1 ? 'stays' : 'stay'} as in the file and can be moved, but not edited: ${reasons.slice(0, 4).join(', ')}${reasons.length > 4 ? ' and more' : ''}.`,
      raws < kept && `They are put together into ${count(raws, 'element')}.`,
      removedNote(drawing.removed, file.name),
      drawing.failed && `This browser could not draw ${count(drawing.failed, 'part')}. The exported SVG still has ${drawing.failed === 1 ? 'it' : 'them'}.`,
    ].filter(Boolean).join(' '));
  };
  onFiles($('[data-open]'), ([file]) => openSvg(file));
  const PRESETS = [['Standard 800×600', 800, 600], ['Square 1080×1080', 1080, 1080], ['Landscape 1920×1080', 1920, 1080], ['Portrait 1080×1920', 1080, 1920], ['Social 1200×630', 1200, 630], ['Poster A4 2480×3508', 2480, 3508]];
  const dialog = $('[data-create-dialog]');
  const renderPresets = () => {
    const grid = $('[data-create-presets]');
    const wIn = $('[data-create-w]'), hIn = $('[data-create-h]');
    showPresets(grid, PRESETS.map(([name, w, h]) => {
      const glyph = w === h ? '◼' : w > h ? '▭' : '▯';
      const active = Number(wIn.value) === w && Number(hIn.value) === h;
      return `<button type="button" class="create-preset ${active ? 'is-active' : ''}" data-board-preset="${w}x${h}"><span class="preset-glyph">${glyph}</span><strong>${name}</strong><small>${w} × ${h}</small></button>`;
    }).join(''));
    grid.querySelectorAll('[data-board-preset]').forEach(btn => btn.addEventListener('click', () => {
      const [w, h] = btn.dataset.boardPreset.split('x').map(Number);
      wIn.value = String(w); hIn.value = String(h);
      renderPresets(); updateCreateSummary();
    }));
  };
  const updateCreateSummary = () => {
    $('[data-create-summary]').textContent = `${$('[data-create-w]').value} × ${$('[data-create-h]').value} · ${$('[data-create-bg]').value}`;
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
  $('[data-create-bg]').addEventListener('change', updateCreateSummary);
  $('[data-create-go]').addEventListener('click', () => {
    const name = $('[data-create-name]').value.trim() || 'Untitled artwork';
    endDrag();
    finishShaping();
    autosave.startNew();
    board = {
      w: clampN(Math.round(Number($('[data-create-w]').value) || 800), 10, 8000),
      h: clampN(Math.round(Number($('[data-create-h]').value) || 600), 10, 8000),
    };
    boardBg = $('[data-create-bg]').value;
    elements = [];
    extras = {};
    selectedId = null;
    history.commit('New artboard');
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
    else if (act === 'forward' || act === 'backward') reorder(selectedId, act === 'forward' ? 1 : -1);
    else if (act === 'topath') convertSelected();
    else if (act === 'finish') finish();
    else if (act === 'add') addInMiddle();
    else if (act === 'anchor-add') withNodes(addAnchor);
    else if (act === 'anchor-del') withNodes(deleteAnchor);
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
  stage.addEventListener('contextrestored', render);
  history.reset();
  setTool('select');
  renderElements();
  renderProps();
  render();
  autosave.restore();
  return () => { autosave.close(); readFile.close(); observer.disconnect(); window.removeEventListener('resize', refit); shortcuts.dispose(); links.clear(); };
}
