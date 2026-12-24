import { icon } from './icons.js';
import { canvasFile, contentOf, makeAutosaver, sameContent, watchedCanvas } from './autosave.js';
import { drawFiltered, imageBlob, isOpaque } from './shared/canvas.js';
import { PIXEL_BLENDS, blendPixels, psdNotes, readPsdFile, trimPixels, writePsdFile } from './shared/psd.js';
import { pictureOf, PICTURES } from './shared/pictures.js';
import { bindMenus, bindShortcuts, esc, fileLinks, fileOpener, makeDialog, onFiles, undoKeys } from './shared/studio.js';
// Pixlr-class layered image editor: layers, blend modes, selections, painting,
// clone/heal, adjustments, pixel filters, history. Document model: raster
// layer canvases plus vector text/shape descriptors, composited bottom-to-top
// onto the stage. Raster canvases are doc-size, except layers from a PSD: they
// keep their own size and offset until bakeOffset() makes them doc-size.
const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return watchedCanvas(c); };
const cloneCanvas = src => { const c = mkCanvas(src.width, src.height); c.getContext('2d').drawImage(src, 0, 0); return sameContent(c, src); };
const BLENDS = ['source-over', 'dissolve', 'darken', 'multiply', 'color-burn', 'linear-burn', 'darker-color', 'lighten', 'screen', 'color-dodge', 'linear-dodge', 'lighter-color', 'overlay', 'soft-light', 'hard-light', 'vivid-light', 'linear-light', 'pin-light', 'hard-mix', 'difference', 'exclusion', 'subtract', 'divide', 'hue', 'saturation', 'color', 'luminosity'];
const blendLabel = blend => blend === 'source-over' ? 'Normal' : blend === 'linear-dodge' ? 'Linear dodge (add)' : blend[0].toUpperCase() + blend.slice(1).replaceAll('-', ' ');
const DEFAULT_FILTER = () => ({ brightness: 100, contrast: 100, saturation: 100, hue: 0, blur: 0, gray: 0, sepia: 0, invert: false });
const filterString = f => filterIsDefault(f) ? '' : `brightness(${f.brightness}%) contrast(${f.contrast}%) saturate(${f.saturation}%) hue-rotate(${f.hue}deg) blur(${f.blur}px) grayscale(${f.gray}%) sepia(${f.sepia}%)${f.invert ? ' invert(100%)' : ''}`;
const filterIsDefault = f => f.brightness === 100 && f.contrast === 100 && f.saturation === 100 && f.hue === 0 && f.blur === 0 && f.gray === 0 && f.sepia === 0 && !f.invert;
const EFFECTS = [
  ['Original', {}], ['B&W', { gray: 100, contrast: 115 }], ['Sepia', { sepia: 85, contrast: 105 }],
  ['Vintage', { sepia: 45, contrast: 92, brightness: 94, saturation: 72 }], ['Vivid', { saturation: 165, contrast: 112 }],
  ['Invert', { invert: true }], ['Cyber', { hue: 35, saturation: 160, contrast: 118, brightness: 102 }],
  ['Warm', { sepia: 25, hue: -15, brightness: 106 }], ['Cool', { hue: 18, saturation: 78, brightness: 102 }],
  ['Faded', { contrast: 80, brightness: 112, saturation: 68 }], ['Mono high-contrast', { gray: 65, contrast: 135, brightness: 105 }],
  ['Soft glow', { brightness: 108, contrast: 94, saturation: 92, blur: 1 }],
];
let layerSeq = 0;

export function mountImageEditor(host) {
  host.innerHTML = `<div class="widget-panel pixlr-editor">
    <div class="widget-controls editor-topbar">
      <input type="file" accept="${PICTURES},.psd,image/vnd.adobe.photoshop" data-open hidden>
    </div>
    <div class="editor-layout">
      <div class="stage-scroll" data-stage-wrap><canvas data-stage width="640" height="420" aria-label="Editable image canvas"></canvas><div class="editor-start" data-start-panel><div class="editor-start-card">${icon('imageplus', 44)}<button type="button" class="button primary-button" data-start-open>Open image</button><button type="button" class="button secondary-button" data-start-create>Create new</button><p class="muted">Open an image, create a blank canvas, or drop a file onto the canvas.</p></div></div></div>
      <aside class="editor-side">
        <section data-studio-panel>
          <div class="editor-group"><strong>Tools</strong>
            <div class="editor-tool-grid" role="group" aria-label="Editing tools">
              <button type="button" class="button secondary-button" data-tool="move" title="Move active layer">${icon('move', 20)}<span class="sr-only">Move</span></button>
              <button type="button" class="button secondary-button" data-tool="brush" title="Paint on the active layer">${icon('brush', 20)}<span class="sr-only">Brush</span></button>
              <button type="button" class="button secondary-button" data-tool="eraser" title="Erase on the active layer">${icon('eraser', 20)}<span class="sr-only">Eraser</span></button>
              <button type="button" class="button secondary-button" data-tool="clone" title="Clone stamp: Alt-click sets the source, then drag to paint">${icon('stamp', 20)}<span class="sr-only">Clone</span></button>
              <button type="button" class="button secondary-button" data-tool="heal" title="Healing brush: soft-blend clone">${icon('heal', 20)}<span class="sr-only">Heal</span></button>
              <button type="button" class="button secondary-button" data-tool="bucket" title="Fill a color region">${icon('bucket', 20)}<span class="sr-only">Fill</span></button>
              <button type="button" class="button secondary-button" data-tool="gradient" title="Drag to lay a gradient on the active layer">${icon('gradient', 20)}<span class="sr-only">Gradient</span></button>
              <button type="button" class="button secondary-button" data-tool="eyedropper" title="Pick a color from the image">${icon('picker', 20)}<span class="sr-only">Picker</span></button>
              <button type="button" class="button secondary-button" data-tool="rect" title="Rectangle shape layer">${icon('rect', 20)}<span class="sr-only">Rect</span></button>
              <button type="button" class="button secondary-button" data-tool="ellipse" title="Ellipse shape layer">${icon('ellipse', 20)}<span class="sr-only">Ellipse</span></button>
              <button type="button" class="button secondary-button" data-tool="line" title="Line shape layer">${icon('line', 20)}<span class="sr-only">Line</span></button>
              <button type="button" class="button secondary-button" data-tool="text" title="Click to place a text layer">${icon('text', 20)}<span class="sr-only">Text</span></button>
              <button type="button" class="button secondary-button" data-tool="crop" title="Drag a crop rectangle, then Apply crop">${icon('crop', 20)}<span class="sr-only">Crop</span></button>
              <button type="button" class="button secondary-button" data-tool="sel-rect" title="Rectangular selection">${icon('selrect', 20)}<span class="sr-only">Sel rect</span></button>
              <button type="button" class="button secondary-button" data-tool="sel-ellipse" title="Elliptical selection">${icon('selellipse', 20)}<span class="sr-only">Sel ellipse</span></button>
              <button type="button" class="button secondary-button" data-tool="lasso" title="Freehand selection">${icon('lasso', 20)}<span class="sr-only">Lasso</span></button>
              <button type="button" class="button secondary-button" data-tool="wand" title="Select similar colors. Set tolerance in options">${icon('wand', 20)}<span class="sr-only">Wand</span></button>
            </div>
            <div data-opt="paint">
              <label>Brush color <input type="color" data-brush-color value="#d3f578"></label>
              <label>Brush size <input type="range" data-brush-size min="1" max="80" value="8"><span data-brush-size-value>8</span></label>
            </div>
            <div data-opt="fill" hidden>
              <label>Fill color <input type="color" data-fill-color value="#ff4fa3"></label>
              <label>Tolerance <input type="number" data-tolerance value="40" min="0" max="255"></label>
            </div>
            <div data-opt="gradient" hidden>
              <label>From <input type="color" data-grad-a value="#d3f578"></label>
              <label>To <input type="color" data-grad-b value="#3b82f6"></label>
            </div>
            <div data-opt="shape" hidden>
              <label>Fill <input type="color" data-shape-fill value="#3b82f6"></label>
              <label>Stroke <input type="color" data-shape-stroke value="#ffffff"></label>
              <label>Stroke width <input type="number" data-shape-width value="3" min="0" max="100"></label>
            </div>
            <div data-opt="text" hidden>
              <label>Text <input type="text" data-text-value placeholder="Caption" value="Caption"></label>
              <label>Size <input type="number" data-text-size value="64" min="8" max="400"></label>
              <label>Color <input type="color" data-text-color value="#ffffff"></label>
              <label>Font <select data-text-font><option>sans-serif</option><option>serif</option><option>monospace</option><option>cursive</option><option>Impact, sans-serif</option><option>Georgia, serif</option></select></label>
              <label>Weight <select data-text-weight><option value="400">Regular</option><option value="700" selected>Bold</option><option value="900">Black</option></select></label>
            </div>
            <div data-opt="select" hidden>
              <p class="muted">Drag to select, or click (Wand). Selection actions:</p>
              <div class="widget-controls">
                <button type="button" class="button secondary-button" data-sel-fill>Fill with fill color</button>
                <button type="button" class="button secondary-button" data-sel-delete>Clear inside</button>
                <button type="button" class="button secondary-button" data-sel-invert>Invert</button>
                <button type="button" class="button secondary-button" data-sel-feather>Feather</button>
                <button type="button" class="button secondary-button" data-sel-copy>Copy to new layer</button>
                <button type="button" class="button secondary-button" data-sel-all>All</button>
                <button type="button" class="button secondary-button" data-sel-none>None</button>
              </div>
            </div>
            <div data-opt="crop" hidden>
              <p class="muted">Drag a rectangle on the image, then apply. Applies to every layer.</p>
              <button type="button" class="button secondary-button" data-apply-crop disabled>Apply crop</button>
            </div>
          </div>
          <div class="editor-group"><strong>Adjust active layer</strong>
            <fieldset data-adjust-fieldset>
              <label>Brightness <input type="range" data-adj="brightness" min="0" max="200" value="100"></label>
              <label>Contrast <input type="range" data-adj="contrast" min="0" max="200" value="100"></label>
              <label>Saturation <input type="range" data-adj="saturation" min="0" max="300" value="100"></label>
              <label>Hue <input type="range" data-adj="hue" min="-180" max="180" value="0"></label>
              <label>Blur <input type="range" data-adj="blur" min="0" max="20" value="0"></label>
              <label>Grayscale <input type="range" data-adj="gray" min="0" max="100" value="0"></label>
              <label>Sepia <input type="range" data-adj="sepia" min="0" max="100" value="0"></label>
              <div class="widget-controls" data-presets></div>
              <div class="widget-controls">
                <button type="button" class="button secondary-button" data-pixel-op="posterize">Posterize</button>
                <button type="button" class="button secondary-button" data-pixel-op="threshold">Threshold</button>
                <button type="button" class="button secondary-button" data-pixel-op="solarize">Solarize</button>
                <button type="button" class="button secondary-button" data-pixel-op="sharpen">Sharpen</button>
                <button type="button" class="button secondary-button" data-pixel-op="emboss">Emboss</button>
                <button type="button" class="button primary-button" data-apply-adjust>Apply adjustments</button>
              </div>
            </fieldset>
          </div>
        </section>
        <section data-layers-panel>
          <div class="editor-group"><strong>Layers</strong>
            <div class="layer-list" data-layer-list></div>
            <div class="dock-foot" role="group" aria-label="Layer actions">
              <button type="button" class="icon-button" data-add-image title="Add image layer" aria-label="Add image layer">${icon('imageplus', 17)}</button>
              <button type="button" class="icon-button" data-add-text title="Add text layer" aria-label="Add text layer">${icon('text', 17)}</button>
              <button type="button" class="icon-button" data-add-fill title="Add fill layer" aria-label="Add fill layer">${icon('rect', 17)}</button>
              <button type="button" class="icon-button" data-add-blank title="Add blank layer" aria-label="Add blank layer">${icon('plus', 17)}</button>
              <input type="file" accept="${PICTURES}" data-add-image-file hidden>
              <span class="spacer"></span>
              <button type="button" class="icon-button" data-layer-foot="up" title="Bring layer forward" aria-label="Bring layer forward">${icon('uparr', 16)}</button>
              <button type="button" class="icon-button" data-layer-foot="down" title="Send layer backward" aria-label="Send layer backward">${icon('downarr', 16)}</button>
              <button type="button" class="icon-button" data-layer-foot="dup" title="Duplicate layer" aria-label="Duplicate layer">${icon('copy', 16)}</button>
              <button type="button" class="icon-button" data-layer-foot="del" title="Delete layer" aria-label="Delete layer">${icon('trash', 16)}</button>
            </div>
          </div>
          <div class="editor-group dock-panel" data-layer-props></div>
          <div class="editor-group"><strong>Document</strong>
            <div class="widget-controls">
              <label>Width (px) <input type="number" data-doc-width min="1" max="4000"></label>
              <label>Height (px) <input type="number" data-doc-height min="1" max="4000"></label>
              <button type="button" class="button secondary-button" data-doc-resize>Resize document</button>
              <button type="button" class="button secondary-button" data-flatten>Flatten</button>
            </div>
          </div>
          <div class="editor-group"><strong>History</strong><ol class="history-list" data-history-list></ol></div>
        </section>
      </aside>
    </div>
    <div class="editor-group editor-export"><strong>Export</strong>
      <label>Format <select data-format><option value="image/png">PNG</option><option value="image/jpeg">JPEG</option><option value="image/webp">WebP</option><option value="psd">Photoshop PSD (.psd)</option></select></label>
      <label>Quality <input type="range" data-quality min="1" max="100" value="92"><span data-quality-value>92</span></label>
      <label data-export-background hidden>Background <input type="color" value="#ffffff"> <span class="muted">JPEG has no transparency</span></label>
      <button type="button" class="button primary-button" data-export>Download image</button>
      <span data-export-link></span>
    </div>
    <p role="status">Open an image, drop one onto the canvas, or paste one.</p>
  </div>`;
  const $ = sel => host.querySelector(sel);
  const stage = $('[data-stage]');
  const sctx = stage.getContext('2d', { willReadFrequently: true });
  const status = host.querySelector('[role=status]');
  const composite = mkCanvas(1, 1);
  let doc = { w: 640, h: 420 };
  let layers = [];
  let activeId = null;
  let tool = 'move';
  let selection = null; // { mask: canvas }
  let cropRect = null, cropAnchor = null;
  let cloneSource = null, cloneStamp = null, cloneOffset = null;
  let strokeLast = null;
  let shapeDrag = null; // { layer, kind, x0, y0 }
  let lassoPoints = null;
  let moveDrag = null;
  let gradDrag = null;
  let panDrag = null, tfDrag = null;
  let pointer = -1; // the last one pressed on the canvas
  let projects = 0; // counts opened and created pictures
  let drawMinimap = () => {};
  let syncZoomReadout = () => {};
  let hist = [], histIndex = -1;
  let originalSnapshot = null;
  let borderState = null;
  let mode = 'studio';
  let zoomFit = true, zoomScale = 1;
  const clearProject = () => restore({ doc: { w: 640, h: 420 }, layers: [], activeId: null });
  const autosave = makeAutosaver('autosave-image', {
    host, say: text => say(text),
    capture: file => layers.length ? {
      doc: { ...doc }, activeId,
      layers: layers.map(({ canvas, _tf, ...meta }) => ({
        ...meta, filter: { ...meta.filter }, text: meta.text ? { ...meta.text } : null, shape: meta.shape ? { ...meta.shape } : null,
        ...(canvas && { file: file('layer', contentOf(canvas), canvasFile(canvas)) }),
      })),
    } : null,
    title: ({ layers: list, doc: size }) => list?.length ? `${list[0].name || 'Picture'}, ${size?.w} × ${size?.h}` : '',
    async restore(state, session) {
      if (layers.length) { clearProject(); originalSnapshot = null; hist = []; histIndex = -1; syncHistory(); }
      if (!state.layers?.length || !state.doc) return;
      const restored = [];
      let gone = 0;
      for (const [i, { hasCanvas, file: name = hasCanvas && `image-layer-${i}`, ...meta }] of state.layers.entries()) {
        let canvas = null;
        if (name) {
          const blob = await session.file(name);
          const bitmap = blob && await createImageBitmap(blob).catch(() => null);
          if (session.stopped) return;
          if (bitmap) {
            canvas = mkCanvas(bitmap.width, bitmap.height);
            canvas.getContext('2d').drawImage(bitmap, 0, 0);
            bitmap.close();
            session.link(contentOf(canvas), name);
          } else gone++;
        }
        if (canvas || !name) restored.push({ ...meta, canvas });
      }
      if (!restored.length) { say('The layers of your autosaved image are no longer stored. Open it again.'); return; }
      restore({ doc: state.doc, layers: restored, activeId: state.activeId ?? null, selectionMask: null, borderState: null });
      layerSeq = layers.reduce((max, l) => Math.max(max, l.id || 0), layerSeq);
      originalSnapshot = snapshot();
      resetHistory('Restored autosave');
      say(`Restored your autosaved image.${gone ? ` ${gone} layer${gone === 1 ? ' is' : 's are'} no longer stored.` : ''}`);
    },
  });
  const say = text => { status.textContent = text; };
  const links = fileLinks();
  const byId = id => layers.find(l => l.id === id);
  const active = () => byId(activeId) || layers[layers.length - 1] || null;
  const newLayer = (name, kind, extra = {}) => ({
    id: ++layerSeq, name, kind, x: 0, y: 0, opacity: 1, blend: 'source-over', visible: true,
    canvas: null, filter: DEFAULT_FILTER(), text: null, shape: null, ...extra,
  });
  const rasterLayer = (name, canvas, extra = {}) => { const l = newLayer(name, 'raster', extra); l.canvas = canvas; return l; };
  const textLayer = (str) => newLayer('Text: ' + str.slice(0, 18), 'text', {
    text: {
      str, x: doc.w / 2, y: doc.h / 2, size: Number($('[data-text-size]').value) || 64,
      color: $('[data-text-color]').value, font: $('[data-text-font]').value, weight: $('[data-text-weight]').value,
    },
  });
  const shapeLayer = (kind) => newLayer(kind[0].toUpperCase() + kind.slice(1), 'shape', {
    shape: {
      type: kind, x: 0, y: 0, w: 0, h: 0, x2: 0, y2: 0,
      fill: $('[data-shape-fill]').value, stroke: $('[data-shape-stroke]').value,
      strokeW: Math.max(0, Number($('[data-shape-width]').value) || 0),
    },
  });
  const blankRaster = name => rasterLayer(name, mkCanvas(doc.w, doc.h));
  const drawTextInto = (ctx, l) => {
    const t = l.text;
    ctx.save();
    if (l._tf) {
      ctx.translate(t.x + l._tf.dx, t.y + l._tf.dy);
      ctx.scale(l._tf.sx, l._tf.sy);
    }
    ctx.font = `${t.weight} ${t.size}px ${t.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = t.color;
    ctx.fillText(t.str, l._tf ? 0 : t.x, l._tf ? 0 : t.y);
    ctx.restore();
  };
  const drawShapeInto = (ctx, l) => {
    const s = l.shape;
    ctx.save();
    if (l._tf) {
      const bb = bboxOfShape(l);
      const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
      ctx.translate(cx + l._tf.dx, cy + l._tf.dy);
      ctx.scale(l._tf.sx, l._tf.sy);
      ctx.translate(-cx, -cy);
    }
    ctx.fillStyle = s.fill;
    ctx.strokeStyle = s.stroke;
    ctx.lineWidth = s.strokeW;
    ctx.lineCap = 'round';
    if (s.type === 'rect') { ctx.fillRect(s.x, s.y, s.w, s.h); if (s.strokeW) ctx.strokeRect(s.x, s.y, s.w, s.h); }
    else if (s.type === 'ellipse') { ctx.beginPath(); ctx.ellipse(s.x + s.w / 2, s.y + s.h / 2, Math.abs(s.w / 2), Math.abs(s.h / 2), 0, 0, Math.PI * 2); ctx.fill(); if (s.strokeW) ctx.stroke(); }
    else if (s.type === 'line') { ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x2, s.y2); ctx.strokeStyle = s.fill; ctx.lineWidth = Math.max(1, s.strokeW); ctx.stroke(); }
    ctx.restore();
  };
  const bboxOfShape = l => {
    const s = l.shape;
    if (s.type === 'line') return { x: Math.min(s.x, s.x2), y: Math.min(s.y, s.y2), w: Math.abs(s.x2 - s.x), h: Math.abs(s.y2 - s.y) };
    if (s.type === 'polygon') {
      const xs = s.points.map(p => p.x), ys = s.points.map(p => p.y);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
    return { x: s.x, y: s.y, w: s.w, h: s.h };
  };
  // Blurring a layer that fills the document must not make the borders of the document transparent.
  const fillsDocument = (x, y, width, height) => x <= 0 && y <= 0 && x + width >= doc.w && y + height >= doc.h;
  const renderLayerInto = (ctx, l) => {
    if (l.kind === 'raster' && l.canvas) {
      const tf = l._tf;
      const dw = l.canvas.width * (tf ? tf.sx : 1);
      const dh = l.canvas.height * (tf ? tf.sy : 1);
      const cx = (tf ? tf.cx : l.x + dw / 2) + (tf ? tf.dx : 0);
      const cy = (tf ? tf.cy : l.y + dh / 2) + (tf ? tf.dy : 0);
      const x = cx - dw / 2, y = cy - dh / 2;
      drawFiltered(ctx, l.canvas, filterString(l.filter), [x, y, dw, dh], { repeatEdges: fillsDocument(x, y, dw, dh) });
    } else if (l.kind === 'text') drawTextInto(ctx, l);
    else if (l.kind === 'shape') drawShapeInto(ctx, l);
  };
  // Blend modes that Photoshop has and a canvas does not are calculated pixel by pixel. A small layer needs only its
  // own area, but filters and transforms can draw outside it, and the speckle of Dissolve starts at the document's corner.
  const drawPixelBlend = (ctx, l) => {
    const small = l.kind === 'raster' && l.canvas && !l._tf && filterIsDefault(l.filter) && l.blend !== 'dissolve';
    const [x, y, right, bottom] = small ? [Math.max(0, Math.floor(l.x)), Math.max(0, Math.floor(l.y)), Math.min(doc.w, Math.ceil(l.x + l.canvas.width)), Math.min(doc.h, Math.ceil(l.y + l.canvas.height))] : [0, 0, doc.w, doc.h];
    const w = right - x, h = bottom - y;
    if (w <= 0 || h <= 0) return;
    const frame = mkCanvas(w, h).getContext('2d', { willReadFrequently: true });
    frame.translate(-x, -y);
    renderLayerInto(frame, l);
    const below = ctx.getImageData(x, y, w, h);
    blendPixels(below, frame.getImageData(0, 0, w, h), { opacity: l.opacity, blend: l.blend });
    ctx.putImageData(below, x, y);
  };
  const checker = (ctx, w, h) => {
    ctx.fillStyle = '#171a17';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1f231f';
    const s = 16;
    for (let y = 0; y < h; y += s) for (let x = (y / s) % 2 ? s : 0; x < w; x += s * 2) ctx.fillRect(x, y, s, s);
  };
  const render = () => {
    const startPanel = $('[data-start-panel]');
    if (startPanel) startPanel.hidden = layers.length > 0;
    const navPanelEl = host.querySelector('.navigate-panel');
    if (navPanelEl) navPanelEl.hidden = !layers.length;
    composite.width = doc.w;
    composite.height = doc.h;
    const cctx = composite.getContext('2d', { willReadFrequently: true });
    cctx.clearRect(0, 0, doc.w, doc.h);
    for (const l of layers) {
      if (!l.visible || l.opacity <= 0) continue;
      if (PIXEL_BLENDS.includes(l.blend)) { drawPixelBlend(cctx, l); continue; }
      cctx.save();
      cctx.globalAlpha = l.opacity;
      cctx.globalCompositeOperation = l.blend;
      renderLayerInto(cctx, l);
      cctx.restore();
    }
    stage.width = doc.w;
    stage.height = doc.h;
    checker(sctx, doc.w, doc.h);
    sctx.drawImage(composite, 0, 0);
    if (selection?.mask) {
      const tint = mkCanvas(doc.w, doc.h);
      const tctx = tint.getContext('2d');
      tctx.drawImage(selection.mask, 0, 0);
      tctx.globalCompositeOperation = 'source-in';
      tctx.fillStyle = 'rgba(211,245,120,0.35)';
      tctx.fillRect(0, 0, doc.w, doc.h);
      sctx.drawImage(tint, 0, 0);
      sctx.save();
      sctx.strokeStyle = '#d3f578';
      sctx.lineWidth = Math.max(1, doc.w / 600);
      sctx.setLineDash([8, 6]);
      const b = maskBounds(selection.mask);
      if (b) sctx.strokeRect(b.x, b.y, b.w, b.h);
      sctx.restore();
    }
    if (cropRect) {
      const { x, y, width, height } = cropRect;
      sctx.fillStyle = 'rgba(8,10,8,0.55)';
      sctx.fillRect(0, 0, doc.w, y);
      sctx.fillRect(0, y + height, doc.w, doc.h - y - height);
      sctx.fillRect(0, y, x, height);
      sctx.fillRect(x + width, y, doc.w - x - width, height);
      sctx.strokeStyle = '#d3f578';
      sctx.lineWidth = 2;
      sctx.strokeRect(x, y, width, height);
    }
    if (cloneSource && (tool === 'clone' || tool === 'heal')) {
      sctx.strokeStyle = '#d3f578';
      sctx.beginPath();
      sctx.arc(cloneSource.x, cloneSource.y, Math.max(3, Number($('[data-brush-size]').value) / 2), 0, Math.PI * 2);
      sctx.stroke();
    }
    if (tool === 'transform') drawTransformHandles();
    applyZoom();
    drawMinimap();
    autosave.schedule();
  };
  const maskBounds = mask => {
    const { data } = mask.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, mask.width, mask.height);
    let minX = mask.width, minY = mask.height, maxX = -1, maxY = -1;
    for (let y = 0; y < mask.height; y++) for (let x = 0; x < mask.width; x++) {
      if (data[(y * mask.width + x) * 4 + 3] > 10) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    }
    return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  };
  const cloneLayer = l => ({
    ...l, canvas: l.canvas ? cloneCanvas(l.canvas) : null,
    filter: { ...l.filter }, text: l.text ? { ...l.text } : null, shape: l.shape ? { ...l.shape } : null,
  });
  const snapshot = () => ({
    doc: { ...doc }, layers: layers.map(cloneLayer), activeId,
    selectionMask: selection?.mask ? cloneCanvas(selection.mask) : null,
    borderState: borderState ? { ...borderState } : null,
  });
  const restore = snap => {
    doc = { ...snap.doc };
    layers = snap.layers.map(cloneLayer);
    activeId = snap.activeId;
    selection = snap.selectionMask ? { mask: cloneCanvas(snap.selectionMask) } : null;
    borderState = snap.borderState ? { ...snap.borderState } : null;
    cropRect = null;
    syncDocInputs();
    render();
    renderLayers();
    renderProps();
    syncAdjustSliders();
  };
  const pushHistory = label => {
    hist = hist.slice(0, histIndex + 1);
    hist.push({ label, snap: snapshot() });
    if (hist.length > 14) hist.shift();
    histIndex = hist.length - 1;
    syncHistory();
  };
  const resetHistory = label => { hist = [{ label, snap: snapshot() }]; histIndex = 0; syncHistory(); };
  const syncHistory = () => {
    const undoBtn = $('[data-undo]'); if (undoBtn) undoBtn.disabled = histIndex <= 0;
    const redoBtn = $('[data-redo]'); if (redoBtn) redoBtn.disabled = histIndex >= hist.length - 1;
    $('[data-history-list]').innerHTML = hist.map((h, i) =>
      `<li><button type="button" class="${i === histIndex ? 'is-current' : ''}" data-hist="${i}">${esc(h.label)}<span class="hist-ico">${icon('file', 14)}</span></button></li>`).join('');
    host.querySelectorAll('[data-hist]').forEach(btn => btn.addEventListener('click', () => {
      histIndex = Number(btn.dataset.hist);
      restore(hist[histIndex].snap);
      syncHistory();
      say('History: ' + hist[histIndex].label);
    }));
  };
  const undo = () => { if (histIndex > 0) { histIndex--; restore(hist[histIndex].snap); syncHistory(); say('Undo: ' + hist[histIndex + 1].label); } };
  const redo = () => { if (histIndex < hist.length - 1) { histIndex++; restore(hist[histIndex].snap); syncHistory(); say('Redo: ' + hist[histIndex].label); } };
  const applyZoom = () => {
    const wrap = $('[data-stage-wrap]');
    if (zoomFit) {
      const w = Math.max(200, wrap.clientWidth - 4);
      stage.style.width = w + 'px';
      stage.style.height = 'auto';
      stage.style.maxWidth = '';
    } else {
      stage.style.width = Math.round(doc.w * zoomScale) + 'px';
      stage.style.height = 'auto';
      stage.style.maxWidth = 'none';
    }
    syncZoomReadout();
  };
  const syncDocInputs = () => {
    $('[data-doc-width]').value = doc.w;
    $('[data-doc-height]').value = doc.h;
    say(`${doc.w}×${doc.h}px · ${layers.length} layer${layers.length === 1 ? '' : 's'}`);
  };
  const layerThumb = l => {
    const c = mkCanvas(56, 40);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#10130f';
    ctx.fillRect(0, 0, 56, 40);
    const s = Math.min(56 / doc.w, 40 / doc.h);
    ctx.save();
    ctx.translate(28, 20);
    ctx.scale(s, s);
    ctx.translate(-doc.w / 2, -doc.h / 2);
    if (l.kind === 'raster' && l.canvas) ctx.drawImage(l.canvas, l.x, l.y);
    else if (l.kind === 'text') drawTextInto(ctx, l);
    else if (l.kind === 'shape') drawShapeInto(ctx, l);
    ctx.restore();
    return c;
  };
  const moveLayer = (id, dir) => {
    const lockedLayer = byId(id);
    if (lockedLayer?.locked) { say('Layer is locked in position. Unlock it to reorder.'); return; }
    const i = layers.findIndex(l => l.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= layers.length) return;
    pushHistory('Reorder layers');
    [layers[i], layers[j]] = [layers[j], layers[i]];
    render();
    renderLayers();
  };
  const reverseLayers = () => {
    if (layers.length < 2) { say('Reversing the order needs at least two layers.'); return; }
    if (layers.some(l => l.locked)) { say('A layer is locked in position. Unlock it to reorder.'); return; }
    pushHistory('Reverse layer order');
    layers.reverse();
    render();
    renderLayers();
    say('Layer order reversed.');
  };
  const duplicateLayer = l => {
    if (!l) return;
    pushHistory('Duplicate layer');
    const copy = cloneLayer(l);
    copy.locked = false;
    copy.id = ++layerSeq;
    copy.name = l.name + ' copy';
    copy.x += 8;
    copy.y += 8;
    layers.splice(layers.indexOf(l) + 1, 0, copy);
    activeId = copy.id;
    render();
    renderLayers();
    renderProps();
    syncAdjustSliders();
  };
  const deleteLayer = id => {
    if (byId(id)?.locked) { say('Layer is locked. Unlock it to delete.'); return; }
    if (layers.length <= 1) { say('Keep at least one layer.'); return; }
    pushHistory('Delete layer');
    layers = layers.filter(l => l.id !== id);
    if (activeId === id) activeId = layers[layers.length - 1].id;
    render();
    renderLayers();
    renderProps();
    syncAdjustSliders();
  };
  const renderLayers = () => {
    const lbSync = host.querySelector('[data-lock-btn]');
    if (lbSync) lbSync.textContent = active()?.locked ? 'Unlock layer' : 'Lock layer position';
    const list = $('[data-layer-list]');
    const ordered = [...layers].reverse();
    list.innerHTML = ordered.map(l => `<div class="layer-row ${l.id === activeId ? 'is-active' : ''}" data-row="${l.id}">
      <span data-thumb="${l.id}"></span>
      <span class="layer-meta"><input type="text" data-layer-name="${l.id}" value="${esc(l.name)}" aria-label="Layer name"><span class="layer-kind">${l.kind === 'text' ? 'Text' : l.kind === 'shape' ? 'Shape' : 'Image'}${l.locked ? ' · Locked' : ''}${l.visible ? '' : ' · Hidden'}</span></span>
      <button type="button" class="icon-button ${l.visible ? '' : 'is-off'}" data-layer-vis="${l.id}" title="Toggle visibility" aria-pressed="${l.visible}" aria-label="Toggle visibility">${icon(l.visible ? 'eye' : 'eyeoff', 17)}</button>
    </div>`).join('') || '<p class="muted">No layers. Open an image to start.</p>';
    list.querySelectorAll('[data-thumb]').forEach(span => {
      const l = byId(Number(span.dataset.thumb));
      if (l) span.append(layerThumb(l));
    });
    list.querySelectorAll('[data-row]').forEach(row => row.addEventListener('click', event => {
      if (event.target.closest('button,input')) return;
      activeId = Number(row.dataset.row);
      renderLayers();
      renderProps();
      syncAdjustSliders();
    }));
    list.querySelectorAll('[data-layer-name]').forEach(input => input.addEventListener('focus', () => {
      activeId = Number(input.dataset.layerName);
      renderLayers();
      renderProps();
      syncAdjustSliders();
    }));
    list.querySelectorAll('[data-layer-name]').forEach(input => input.addEventListener('change', () => {
      const l = byId(Number(input.dataset.layerName));
      if (l) { l.name = input.value; }
    }));
    list.querySelectorAll('[data-layer-vis]').forEach(btn => btn.addEventListener('click', () => {
      const l = byId(Number(btn.dataset.layerVis));
      l.visible = !l.visible;
      render();
      renderLayers();
    }));
  };
  host.querySelectorAll('[data-layer-foot]').forEach(btn => btn.addEventListener('click', () => {
    const l = active();
    if (!l) { say('No layer selected.'); return; }
    const act = btn.dataset.layerFoot;
    if (act === 'up') moveLayer(l.id, 1);
    else if (act === 'down') moveLayer(l.id, -1);
    else if (act === 'dup') duplicateLayer(l);
    else if (act === 'del') deleteLayer(l.id);
  }));
  const renderProps = () => {
    const box = $('[data-layer-props]');
    const l = active();
    if (!l) { box.innerHTML = `<div class="dock-head"><span class="dock-title">Layer</span><button type="button" class="dock-toggle" data-dock-toggle aria-expanded="true" aria-label="Collapse Layer panel">${icon('down', 15)}</button></div><div class="dock-body"><p class="muted">No layer selected.</p></div>`; return; }
    const blendOpts = BLENDS.map(b => `<option value="${b}" ${l.blend === b ? 'selected' : ''}>${blendLabel(b)}</option>`).join('');
    let extra = '';
    if (l.kind === 'text') {
      extra = `<label>Text <input type="text" data-prop-text value="${esc(l.text.str)}"></label>
        <div class="dock-pair"><label>Size <input type="number" data-prop-text-size value="${esc(l.text.size)}" min="8" max="600"></label><label>Color <input type="color" data-prop-text-color value="${esc(l.text.color)}"></label></div>
        <div class="dock-pair"><label>X <input type="number" data-prop-x value="${Math.round(l.text.x)}"></label><label>Y <input type="number" data-prop-y value="${Math.round(l.text.y)}"></label></div>`;
    } else if (l.kind === 'shape') {
      extra = `<label>Fill <input type="color" data-prop-shape-fill value="${esc(l.shape.fill)}"></label>
        <label>Stroke <input type="color" data-prop-shape-stroke value="${esc(l.shape.stroke)}"></label>
        <label>Stroke width <input type="number" data-prop-shape-width value="${esc(l.shape.strokeW)}" min="0" max="100"></label>
        <div class="dock-pair"><label>X <input type="number" data-prop-shape-x value="${Math.round(l.shape.x)}"></label><label>Y <input type="number" data-prop-shape-y value="${Math.round(l.shape.y)}"></label></div>
        <div class="dock-pair"><label>Width <input type="number" data-prop-shape-w value="${Math.round(l.shape.w)}"></label><label>Height <input type="number" data-prop-shape-h value="${Math.round(l.shape.h)}"></label></div>`;
    } else {
      extra = `<div class="dock-pair"><label>X <input type="number" data-prop-x value="${Math.round(l.x)}"></label><label>Y <input type="number" data-prop-y value="${Math.round(l.y)}"></label></div>`;
    }
    box.innerHTML = `<div class="dock-head"><span class="dock-title">Layer</span><span class="dock-sub">${esc(l.name)}</span><button type="button" class="dock-toggle" data-dock-toggle aria-expanded="true" aria-label="Collapse Layer panel">${icon('down', 15)}</button></div>
      <div class="dock-body">
      <label>Opacity <input type="range" data-prop-opacity min="0" max="100" value="${Math.round(l.opacity * 100)}"><span data-prop-opacity-value>${Math.round(l.opacity * 100)}%</span></label>
      <label>Blend mode <select data-prop-blend>${blendOpts}</select></label>
      ${extra}
      <div class="dock-actions">
        <button type="button" class="button secondary-button" data-layer-flip="h">${icon('fliph', 14)} Flip H</button>
        <button type="button" class="button secondary-button" data-layer-flip="v">${icon('flipv', 14)} Flip V</button>
        <button type="button" class="button secondary-button" data-layer-rot="-90">${icon('rotl', 14)} Rotate left</button>
        <button type="button" class="button secondary-button" data-layer-rot="90">${icon('rotate', 14)} Rotate right</button>
        <button type="button" class="button secondary-button" data-layer-clear>${icon('trash', 14)} Clear layer</button>
      </div>
      </div>`;
    const on = (sel, fn) => box.querySelector(sel)?.addEventListener('input', fn);
    on('[data-prop-opacity]', e => { l.opacity = Number(e.target.value) / 100; box.querySelector('[data-prop-opacity-value]').textContent = e.target.value + '%'; render(); });
    on('[data-prop-blend]', e => { l.blend = e.target.value; render(); });
    on('[data-prop-x]', e => { const v = Number(e.target.value) || 0; if (l.kind === 'text') l.text.x = v; else l.x = v; render(); });
    on('[data-prop-y]', e => { const v = Number(e.target.value) || 0; if (l.kind === 'text') l.text.y = v; else l.y = v; render(); });
    on('[data-prop-text]', e => { l.text.str = e.target.value; l.name = 'Text: ' + e.target.value.slice(0, 18); render(); });
    on('[data-prop-text-size]', e => { l.text.size = Math.max(8, Number(e.target.value) || 64); render(); });
    on('[data-prop-text-color]', e => { l.text.color = e.target.value; render(); });
    on('[data-prop-shape-fill]', e => { l.shape.fill = e.target.value; render(); });
    on('[data-prop-shape-stroke]', e => { l.shape.stroke = e.target.value; render(); });
    on('[data-prop-shape-width]', e => { l.shape.strokeW = Math.max(0, Number(e.target.value) || 0); render(); });
    on('[data-prop-shape-x]', e => { l.shape.x = Number(e.target.value) || 0; render(); });
    on('[data-prop-shape-y]', e => { l.shape.y = Number(e.target.value) || 0; render(); });
    on('[data-prop-shape-w]', e => { l.shape.w = Number(e.target.value) || 0; render(); });
    on('[data-prop-shape-h]', e => { l.shape.h = Number(e.target.value) || 0; render(); });
    box.querySelectorAll('[data-layer-flip]').forEach(btn => btn.addEventListener('click', () => {
      if (l.kind !== 'raster') { say('Flip applies to raster layers.'); return; }
      pushHistory('Flip layer');
      bakeOffset(l);
      const t = cloneCanvas(l.canvas);
      const ctx = l.canvas.getContext('2d');
      ctx.clearRect(0, 0, l.canvas.width, l.canvas.height);
      ctx.save();
      if (btn.dataset.layerFlip === 'h') { ctx.translate(l.canvas.width, 0); ctx.scale(-1, 1); } else { ctx.translate(0, l.canvas.height); ctx.scale(1, -1); }
      ctx.drawImage(t, 0, 0);
      ctx.restore();
      render(); renderLayers();
    }));
    box.querySelectorAll('[data-layer-rot]').forEach(btn => btn.addEventListener('click', () => {
      if (l.kind !== 'raster') { say('Rotate applies to raster layers.'); return; }
      pushHistory('Rotate layer');
      bakeOffset(l);
      const src = l.canvas;
      const out = mkCanvas(src.height, src.width);
      const octx = out.getContext('2d');
      octx.translate(out.width / 2, out.height / 2);
      octx.rotate(Number(btn.dataset.layerRot) * Math.PI / 180);
      octx.drawImage(src, -src.width / 2, -src.height / 2);
      const fitted = mkCanvas(src.width, src.height);
      const fctx = fitted.getContext('2d');
      fctx.drawImage(out, (src.width - out.width) / 2, (src.height - out.height) / 2);
      l.canvas.getContext('2d').clearRect(0, 0, src.width, src.height);
      l.canvas.getContext('2d').drawImage(fitted, 0, 0);
      render(); renderLayers();
    }));
    box.querySelector('[data-layer-clear]').addEventListener('click', () => {
      if (l.kind !== 'raster') { say('Clear applies to raster layers.'); return; }
      pushHistory('Clear layer');
      l.canvas.getContext('2d').clearRect(0, 0, l.canvas.width, l.canvas.height);
      render(); renderLayers();
    });
  };
  // Makes a raster layer doc-size with its pixels where they are shown, which every painting tool relies on.
  const bakeOffset = l => {
    if (!l.canvas || (l.x === 0 && l.y === 0 && l.canvas.width === doc.w && l.canvas.height === doc.h)) return;
    const t = mkCanvas(doc.w, doc.h);
    t.getContext('2d').drawImage(l.canvas, l.x, l.y);
    l.canvas = t;
    l.x = 0;
    l.y = 0;
  };
  const syncAdjustSliders = () => {
    const l = active();
    const fieldset = $('[data-adjust-fieldset]');
    const raster = l?.kind === 'raster';
    fieldset.disabled = !raster;
    host.querySelectorAll('[data-adj]').forEach(slider => {
      slider.value = raster ? l.filter[slider.dataset.adj] : 100;
    });
  };
  const requireRaster = action => {
    const l = active();
    if (!l) { say('Open an image first.'); return null; }
    if (l.kind !== 'raster') { say(`${action} needs a raster layer. Select the image layer or add a blank layer.`); return null; }
    bakeOffset(l);
    return l;
  };
  const bakeFilterInto = l => {
    if (filterIsDefault(l.filter)) return;
    const t = mkCanvas(l.canvas.width, l.canvas.height);
    const tctx = t.getContext('2d');
    drawFiltered(tctx, l.canvas, filterString(l.filter), [0, 0], { repeatEdges: fillsDocument(l.x, l.y, t.width, t.height) });
    const ctx = l.canvas.getContext('2d');
    ctx.clearRect(0, 0, l.canvas.width, l.canvas.height);
    ctx.drawImage(t, 0, 0);
    l.filter = DEFAULT_FILTER();
  };
  host.querySelectorAll('[data-adj]').forEach(slider => slider.addEventListener('input', () => {
    const l = active();
    if (l?.kind !== 'raster') return;
    l.filter[slider.dataset.adj] = Number(slider.value);
    render();
  }));
  const presetBox = $('[data-presets]');
  presetBox.innerHTML = EFFECTS.map(([name]) => `<button type="button" class="button secondary-button" data-effect="${name}">${name}</button>`).join('');
  const applyEffectTo = (l, name) => {
    const spec = EFFECTS.find(([n]) => n === name)?.[1] || {};
    l.filter = { ...DEFAULT_FILTER(), ...spec };
  };
  presetBox.querySelectorAll('[data-effect]').forEach(btn => btn.addEventListener('click', () => {
    const l = active();
    if (l?.kind !== 'raster') { say('Effects apply to the active raster layer.'); return; }
    applyEffectTo(l, btn.dataset.effect);
    syncAdjustSliders();
    render();
    say('Effect: ' + btn.dataset.effect + '. Apply adjustments to bake it in.');
  }));
  $('[data-apply-adjust]').addEventListener('click', () => {
    const l = requireRaster('Apply adjustments');
    if (!l) return;
    pushHistory('Apply adjustments');
    bakeFilterInto(l);
    syncAdjustSliders();
    render();
    renderLayers();
    say('Adjustments applied to ' + l.name + '.');
  });
  const pixelData = l => l.canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, l.canvas.width, l.canvas.height);
  const putPixels = (l, img) => l.canvas.getContext('2d').putImageData(img, 0, 0);
  const convolve = (img, kernel) => {
    const { width: w, height: h, data } = img;
    const out = new ImageData(new Uint8ClampedArray(data), w, h);
    const r = (kernel.length - 1) / 2;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let R = 0, G = 0, B = 0;
      for (let ky = -r; ky <= r; ky++) for (let kx = -r; kx <= r; kx++) {
        const px = Math.min(w - 1, Math.max(0, x + kx)), py = Math.min(h - 1, Math.max(0, y + ky));
        const i = (py * w + px) * 4, k = kernel[(ky + r) * kernel.length + (kx + r)];
        R += data[i] * k; G += data[i + 1] * k; B += data[i + 2] * k;
      }
      const o = (y * w + x) * 4;
      out.data[o] = R; out.data[o + 1] = G; out.data[o + 2] = B;
    }
    return out;
  };
  const pixelOps = {
    posterize(img) { const d = img.data; for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) d[i + c] = Math.round(d[i + c] / 64) * 64 + 32; return img; },
    threshold(img) { const d = img.data; for (let i = 0; i < d.length; i += 4) { const v = (d[i] + d[i + 1] + d[i + 2]) / 3 > 128 ? 255 : 0; d[i] = d[i + 1] = d[i + 2] = v; } return img; },
    solarize(img) { const d = img.data; for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) if (d[i + c] > 128) d[i + c] = 255 - d[i + c]; return img; },
    sharpen(img) { return convolve(img, [0, -1, 0, -1, 5, -1, 0, -1, 0]); },
    emboss(img) { return convolve(img, [-2, -1, 0, -1, 1, 1, 0, 1, 2]); },
  };
  host.querySelectorAll('[data-pixel-op]').forEach(btn => btn.addEventListener('click', () => {
    const l = requireRaster('Pixel filters');
    if (!l) return;
    pushHistory(btn.textContent.trim());
    bakeFilterInto(l);
    putPixels(l, pixelOps[btn.dataset.pixelOp](pixelData(l)));
    render();
    renderLayers();
    say(btn.textContent.trim() + ' applied to ' + l.name + '.');
  }));
  const floodMask = (img, sx, sy, tolerance) => {
    const { width: w, height: h, data } = img;
    const mask = new Uint8Array(w * h);
    const si = (sy * w + sx) * 4;
    const tr = data[si], tg = data[si + 1], tb = data[si + 2], ta = data[si + 3];
    const stack = [sx, sy];
    const tol2 = tolerance * tolerance * 3;
    while (stack.length) {
      const y = stack.pop(), x = stack.pop();
      const idx = y * w + x;
      if (mask[idx]) continue;
      const i = idx * 4;
      const dr = data[i] - tr, dg = data[i + 1] - tg, db = data[i + 2] - tb, da = data[i + 3] - ta;
      if (dr * dr + dg * dg + db * db + da * da > tol2) continue;
      mask[idx] = 1;
      if (x > 0) stack.push(x - 1, y);
      if (x < w - 1) stack.push(x + 1, y);
      if (y > 0) stack.push(x, y - 1);
      if (y < h - 1) stack.push(x, y + 1);
    }
    return mask;
  };
  const maskCanvasFrom = maskArr => {
    const c = mkCanvas(doc.w, doc.h);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(doc.w, doc.h);
    for (let i = 0; i < maskArr.length; i++) if (maskArr[i]) { img.data[i * 4 + 3] = 255; img.data[i * 4] = 255; img.data[i * 4 + 1] = 255; img.data[i * 4 + 2] = 255; }
    ctx.putImageData(img, 0, 0);
    return c;
  };
  const rectMask = (x, y, w, h, ellipse = false) => {
    const c = mkCanvas(doc.w, doc.h);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    if (ellipse) { ctx.beginPath(); ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2); ctx.fill(); }
    else ctx.fillRect(x, y, w, h);
    return c;
  };
  const maskedRegion = (sourceCanvas, mask) => {
    const region = cloneCanvas(sourceCanvas);
    const ctx = region.getContext('2d');
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(mask, 0, 0);
    return region;
  };
  const applySelectionOp = op => {
    if (!selection?.mask) { say('Make a selection first.'); return; }
    const l = requireRaster('Selection actions');
    if (!l) return;
    const mask = selection.mask;
    pushHistory(op);
    const ctx = l.canvas.getContext('2d');
    if (op === 'Fill with fill color') {
      const fill = mkCanvas(doc.w, doc.h);
      const fctx = fill.getContext('2d');
      fctx.fillStyle = $('[data-fill-color]').value;
      fctx.fillRect(0, 0, doc.w, doc.h);
      fctx.globalCompositeOperation = 'destination-in';
      fctx.drawImage(mask, 0, 0);
      ctx.drawImage(fill, 0, 0);
    } else if (op === 'Clear inside') {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.drawImage(mask, 0, 0);
      ctx.restore();
    } else if (op === 'Invert') {
      const inv = mkCanvas(doc.w, doc.h);
      const ictx = inv.getContext('2d');
      ictx.fillStyle = '#fff';
      ictx.fillRect(0, 0, doc.w, doc.h);
      ictx.globalCompositeOperation = 'destination-out';
      ictx.drawImage(mask, 0, 0);
      selection = { mask: inv };
    } else if (op === 'Feather') {
      const soft = mkCanvas(doc.w, doc.h);
      const sctx2 = soft.getContext('2d');
      drawFiltered(sctx2, mask, 'blur(6px)');
      selection = { mask: soft };
    } else if (op === 'Copy to new layer') {
      const copy = rasterLayer('Selection copy', maskedRegion(l.canvas, mask));
      layers.splice(layers.indexOf(l) + 1, 0, copy);
      activeId = copy.id;
      say('Selection copied to a new layer above ' + l.name + '.');
    }
    render();
    renderLayers();
    renderProps();
    syncAdjustSliders();
  };
  host.querySelector('[data-sel-fill]').addEventListener('click', () => applySelectionOp('Fill with fill color'));
  host.querySelector('[data-sel-delete]').addEventListener('click', () => applySelectionOp('Clear inside'));
  host.querySelector('[data-sel-invert]').addEventListener('click', () => applySelectionOp('Invert'));
  host.querySelector('[data-sel-feather]').addEventListener('click', () => applySelectionOp('Feather'));
  host.querySelector('[data-sel-copy]').addEventListener('click', () => applySelectionOp('Copy to new layer'));
  host.querySelector('[data-sel-none]').addEventListener('click', () => { selection = null; render(); say('Selection cleared.'); });
  host.querySelector('[data-sel-all]').addEventListener('click', () => { selection = { mask: rectMask(0, 0, doc.w, doc.h) }; render(); say('Selected all.'); });
  const toDoc = event => {
    const rect = stage.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * doc.w / rect.width,
      y: (event.clientY - rect.top) * doc.h / rect.height,
    };
  };
  const clampPt = p => ({ x: Math.min(doc.w - 1, Math.max(0, p.x)), y: Math.min(doc.h - 1, Math.max(0, p.y)) });
  const setTool = next => {
    tool = next;
    host.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === tool)));
    const group = { brush: 'paint', eraser: 'paint', clone: 'paint', heal: 'paint', bucket: 'fill', wand: 'fill', gradient: 'gradient', rect: 'shape', ellipse: 'shape', line: 'shape', text: 'text' }[tool];
    host.querySelectorAll('[data-opt]').forEach(el => { el.hidden = el.dataset.opt !== group && !(tool.startsWith('sel-') || tool === 'lasso' ? el.dataset.opt === 'select' : false) && !(tool === 'crop' ? el.dataset.opt === 'crop' : false); });
    if (tool.startsWith('sel-') || tool === 'lasso') host.querySelector('[data-opt="select"]').hidden = false;
    if (tool === 'crop') host.querySelector('[data-opt="crop"]').hidden = false;
    const slot = host.querySelector('[data-context-slot]');
    if (slot) {
      const key = group || (tool.startsWith('sel-') || tool === 'lasso' ? 'select' : tool === 'crop' ? 'crop' : null);
      const g = key ? host.querySelector(`[data-opt="${key}"]`) : null;
      if (g && g.parentElement !== slot) slot.append(g);
      host.querySelectorAll('[data-context-slot] > [data-opt]').forEach(el => { el.hidden = el !== g; });
    }
    stage.style.cursor = ['brush', 'eraser', 'clone', 'heal', 'bucket', 'wand', 'lasso'].includes(tool) ? 'crosshair' : tool === 'move' ? 'move' : 'default';
  };
  host.querySelectorAll('[data-tool]').forEach(btn => btn.addEventListener('click', () => setTool(btn.dataset.tool)));
  $('[data-brush-size]').addEventListener('input', e => { $('[data-brush-size-value]').textContent = e.target.value; });
  const strokeSegment = (ctx, a, b, size, color, erase) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (erase) ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
  };
  const stampClone = (l, from, to, size, heal) => {
    const ctx = l.canvas.getContext('2d');
    const r = size / 2;
    ctx.save();
    if (heal) ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.arc(to.x, to.y, r, 0, Math.PI * 2);
    ctx.clip();
    drawFiltered(ctx, cloneStamp, heal ? 'blur(3px)' : '', [from.x - cloneOffset.x - r, from.y - cloneOffset.y - r, size, size, to.x - r, to.y - r, size, size]);
    ctx.restore();
  };
  stage.addEventListener('pointerdown', event => {
    if (!layers.length) return;
    const p = clampPt(toDoc(event));
    pointer = event.pointerId;
    try { stage.setPointerCapture(pointer); } catch { /* synthetic or already-released pointer */ }
    if (mode === 'studio' && tool === 'hand') { panDrag = { x: event.clientX, y: event.clientY, sl: wrap.scrollLeft, st: wrap.scrollTop }; return; }
    if (mode === 'studio' && tool === 'transform') { startTransform(p); return; }
    if (tool === 'move') {
      const l = active();
      if (!l) return;
      if (l.locked) { say('Layer is locked in position. Unlock it to move or transform.'); return; }
      const lx = l.kind === 'text' ? l.text.x : l.kind === 'shape' ? l.shape.x : l.x;
      const ly = l.kind === 'text' ? l.text.y : l.kind === 'shape' ? l.shape.y : l.y;
      moveDrag = { layer: l, dx: lx - p.x, dy: ly - p.y, pushed: false };
    } else if (tool === 'brush' || tool === 'eraser') {
      const l = requireRaster(tool === 'brush' ? 'Brush' : 'Eraser');
      if (!l) return;
      pushHistory(tool === 'brush' ? 'Brush stroke' : 'Erase stroke');
      strokeLast = p;
      strokeSegment(l.canvas.getContext('2d'), p, p, Number($('[data-brush-size]').value), $('[data-brush-color]').value, tool === 'eraser');
      render();
    } else if (tool === 'clone' || tool === 'heal') {
      if (event.altKey) {
        cloneSource = p;
        say('Clone source set. Drag to paint from it.');
        render();
        return;
      }
      const l = requireRaster(tool === 'clone' ? 'Clone stamp' : 'Healing brush');
      if (!l) return;
      if (!cloneSource) { say('Alt-click the image to set the clone source first.'); return; }
      pushHistory(tool === 'clone' ? 'Clone stamp' : 'Healing brush');
      cloneStamp = cloneCanvas(l.canvas);
      cloneOffset = { x: cloneSource.x - p.x, y: cloneSource.y - p.y };
      strokeLast = p;
      stampClone(l, cloneSource, p, Number($('[data-brush-size]').value), tool === 'heal');
      render();
    } else if (tool === 'bucket') {
      const l = requireRaster('Fill');
      if (!l) return;
      pushHistory('Fill');
      bakeFilterInto(l);
      const img = pixelData(l);
      const mask = floodMask(img, Math.round(p.x), Math.round(p.y), Number($('[data-tolerance]').value) || 40);
      const hex = $('[data-fill-color]').value;
      const fr = parseInt(hex.slice(1, 3), 16), fg = parseInt(hex.slice(3, 5), 16), fb = parseInt(hex.slice(5, 7), 16);
      const d = img.data;
      for (let i = 0; i < mask.length; i++) if (mask[i]) { d[i * 4] = fr; d[i * 4 + 1] = fg; d[i * 4 + 2] = fb; d[i * 4 + 3] = 255; }
      putPixels(l, img);
      render();
      renderLayers();
    } else if (tool === 'gradient') {
      const l = requireRaster('Gradient');
      if (!l) return;
      gradDrag = { layer: l, from: p };
    } else if (tool === 'eyedropper') {
      const img = composite.getContext('2d', { willReadFrequently: true }).getImageData(Math.round(p.x), Math.round(p.y), 1, 1).data;
      const hex = '#' + [img[0], img[1], img[2]].map(v => v.toString(16).padStart(2, '0')).join('');
      $('[data-brush-color]').value = hex;
      $('[data-fill-color]').value = hex;
      say('Picked ' + hex + '.');
    } else if (tool === 'text') {
      const str = $('[data-text-value]').value.trim();
      if (!str) { say('Type the text in the Text options first.'); return; }
      pushHistory('Add text');
      const l = textLayer(str);
      l.text.x = p.x;
      l.text.y = p.y;
      layers.push(l);
      activeId = l.id;
      setTool('move');
      render();
      renderLayers();
      renderProps();
      syncAdjustSliders();
      say('Text placed. Drag with Move, edit in Layer properties.');
    } else if (tool === 'rect' || tool === 'ellipse' || tool === 'line') {
      pushHistory('Add shape');
      const l = shapeLayer(tool);
      l.shape.x = p.x;
      l.shape.y = p.y;
      l.shape.x2 = p.x;
      l.shape.y2 = p.y;
      layers.push(l);
      activeId = l.id;
      shapeDrag = { layer: l, x0: p.x, y0: p.y };
      render();
      renderLayers();
    } else if (tool === 'crop') {
      cropAnchor = p;
      cropRect = { x: p.x, y: p.y, width: 0, height: 0 };
      render();
    } else if (tool === 'sel-rect' || tool === 'sel-ellipse') {
      cropAnchor = p;
      cropRect = { x: p.x, y: p.y, width: 0, height: 0, ellipse: tool === 'sel-ellipse' };
      render();
    } else if (tool === 'lasso') {
      lassoPoints = [p];
    } else if (tool === 'wand') {
      const tol = Number($('[data-tolerance]').value) || 40;
      const img = composite.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, doc.w, doc.h);
      selection = { mask: maskCanvasFrom(floodMask(img, Math.round(p.x), Math.round(p.y), tol)) };
      render();
      say('Wand selection made. Actions are in the selection options.');
    }
  });
  stage.addEventListener('pointermove', event => {
    if (!layers.length) return;
    const p = clampPt(toDoc(event));
    if (tfDrag) { updateTransform(p, event); return; }
    if (panDrag) { wrap.scrollLeft = panDrag.sl - (event.clientX - panDrag.x); wrap.scrollTop = panDrag.st - (event.clientY - panDrag.y); return; }
    if (moveDrag) {
      const l = moveDrag.layer;
      if (l.kind === 'text') { l.text.x = p.x + moveDrag.dx; l.text.y = p.y + moveDrag.dy; }
      else if (l.kind === 'shape') { const dx = p.x + moveDrag.dx - l.shape.x, dy = p.y + moveDrag.dy - l.shape.y; l.shape.x += dx; l.shape.y += dy; l.shape.x2 += dx; l.shape.y2 += dy; }
      else { l.x = Math.round(p.x + moveDrag.dx); l.y = Math.round(p.y + moveDrag.dy); }
      render();
      return;
    }
    if (tool === 'brush' || tool === 'eraser') {
      if (!strokeLast) return;
      const l = active();
      if (l?.kind !== 'raster') return;
      strokeSegment(l.canvas.getContext('2d'), strokeLast, p, Number($('[data-brush-size]').value), $('[data-brush-color]').value, tool === 'eraser');
      strokeLast = p;
      render();
    } else if ((tool === 'clone' || tool === 'heal') && strokeLast && cloneStamp) {
      const l = active();
      if (l?.kind !== 'raster') return;
      const from = { x: p.x + cloneOffset.x, y: p.y + cloneOffset.y };
      stampClone(l, from, p, Number($('[data-brush-size]').value), tool === 'heal');
      strokeLast = p;
      render();
    } else if (shapeDrag) {
      const s = shapeDrag.layer.shape;
      if (s.type === 'line') { s.x2 = p.x; s.y2 = p.y; }
      else { s.x = Math.min(shapeDrag.x0, p.x); s.y = Math.min(shapeDrag.y0, p.y); s.w = Math.abs(p.x - shapeDrag.x0); s.h = Math.abs(p.y - shapeDrag.y0); }
      render();
    } else if ((tool === 'crop' || tool === 'sel-rect' || tool === 'sel-ellipse') && cropRect && cropAnchor) {
      cropRect = {
        ...cropRect,
        x: Math.min(cropAnchor.x, p.x), y: Math.min(cropAnchor.y, p.y),
        width: Math.abs(p.x - cropAnchor.x), height: Math.abs(p.y - cropAnchor.y),
      };
      render();
    } else if (tool === 'lasso' && lassoPoints) {
      lassoPoints.push(p);
      render();
      sctx.save();
      sctx.strokeStyle = '#d3f578';
      sctx.lineWidth = 2;
      sctx.beginPath();
      lassoPoints.forEach((pt, i) => i ? sctx.lineTo(pt.x, pt.y) : sctx.moveTo(pt.x, pt.y));
      sctx.stroke();
      sctx.restore();
    }
  });
  const endPointer = () => {
    if (tfDrag) { tfDrag = null; commitTransform(); }
    if (panDrag) panDrag = null;
    if (moveDrag) {
      const l = moveDrag.layer;
      if (l.kind === 'raster' && (l.x || l.y)) renderProps();
      moveDrag = null;
      renderLayers();
    }
    if (tool === 'brush' || tool === 'eraser' || tool === 'clone' || tool === 'heal') {
      strokeLast = null;
      cloneStamp = null;
      renderLayers();
    }
    if (shapeDrag) { shapeDrag = null; renderProps(); renderLayers(); }
    if (gradDrag) {
      const { layer: l, from } = gradDrag;
      gradDrag = null;
      const to = l._gradTo || from;
      delete l._gradTo;
      pushHistory('Gradient');
      bakeOffset(l);
      const gradCanvas = mkCanvas(doc.w, doc.h);
      const gctx = gradCanvas.getContext('2d');
      const grad = gctx.createLinearGradient(from.x, from.y, to.x, to.y);
      grad.addColorStop(0, $('[data-grad-a]').value);
      grad.addColorStop(1, $('[data-grad-b]').value);
      gctx.fillStyle = grad;
      gctx.fillRect(0, 0, doc.w, doc.h);
      const ctx = l.canvas.getContext('2d');
      if (selection?.mask) {
        const region = maskedRegion(gradCanvas, selection.mask);
        ctx.drawImage(region, 0, 0);
      } else ctx.drawImage(gradCanvas, 0, 0);
      render();
      renderLayers();
    }
    if ((tool === 'crop' || tool.startsWith('sel-')) && cropRect && cropAnchor) {
      cropRect.x = Math.max(0, Math.round(cropRect.x));
      cropRect.y = Math.max(0, Math.round(cropRect.y));
      cropRect.width = Math.round(cropRect.width);
      cropRect.height = Math.round(cropRect.height);
      if (tool === 'crop') {
        $('[data-apply-crop]').disabled = cropRect.width < 2 || cropRect.height < 2;
        say('Crop rectangle set. Apply crop when ready.');
      } else {
        selection = cropRect.width >= 2 && cropRect.height >= 2 ? { mask: rectMask(cropRect.x, cropRect.y, cropRect.width, cropRect.height, !!cropRect.ellipse) } : null;
        cropRect = null;
        cropAnchor = null;
        say(selection ? 'Selection made. Use the selection actions.' : 'Selection too small.');
      }
      render();
    }
    if (tool === 'lasso' && lassoPoints) {
      if (lassoPoints.length > 2) {
        const c = mkCanvas(doc.w, doc.h);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        lassoPoints.forEach((pt, i) => i ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y));
        ctx.closePath();
        ctx.fill();
        selection = { mask: c };
        say('Lasso selection made.');
      }
      lassoPoints = null;
      render();
    }
  };
  stage.addEventListener('pointerup', endPointer);
  stage.addEventListener('pointermove', event => { if (gradDrag) active()._gradTo = clampPt(toDoc(event)); });
  stage.addEventListener('pointercancel', endPointer);
  setTool('move');
  const wrap = host.querySelector('[data-stage-wrap]');
  const layerBBox = l => {
    if (!l) return null;
    let bb;
    if (l.kind === 'raster' && l.canvas) { bakeOffset(l); bb = { x: l.x, y: l.y, w: l.canvas.width, h: l.canvas.height }; }
    else if (l.kind === 'text') {
      const c = mkCanvas(2, 2), x = c.getContext('2d');
      x.font = `${l.text.weight} ${l.text.size}px ${l.text.font}`;
      const w = Math.max(10, x.measureText(l.text.str).width);
      bb = { x: l.text.x - w / 2, y: l.text.y - l.text.size / 2, w, h: l.text.size };
    } else bb = bboxOfShape(l);
    if (l._tf) {
      const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
      return { x: cx - (bb.w * l._tf.sx) / 2 + l._tf.dx, y: cy - (bb.h * l._tf.sy) / 2 + l._tf.dy, w: bb.w * l._tf.sx, h: bb.h * l._tf.sy };
    }
    return bb;
  };
  const startTransform = p => {
    const l = active();
    if (!l) { say('Select a layer first.'); return; }
    if (l.locked) { say('Layer is locked in position. Unlock it to transform.'); return; }
    if (l.kind === 'raster') bakeOffset(l);
    const bb = layerBBox(l);
    const corners = { nw: [bb.x, bb.y], ne: [bb.x + bb.w, bb.y], sw: [bb.x, bb.y + bb.h], se: [bb.x + bb.w, bb.y + bb.h] };
    const tol = Math.max(12, doc.w / 55);
    let corner = null;
    for (const [k, [cx, cy]] of Object.entries(corners)) if (Math.hypot(p.x - cx, p.y - cy) <= tol) corner = k;
    const inside = p.x >= bb.x && p.x <= bb.x + bb.w && p.y >= bb.y && p.y <= bb.y + bb.h;
    if (!corner && !inside) { say('Drag a corner handle to resize, or drag inside the layer to move it. Hold Shift for proportional scale.'); render(); return; }
    pushHistory('Transform layer');
    l._tf = { cx: bb.x + bb.w / 2, cy: bb.y + bb.h / 2, sx: 1, sy: 1, dx: 0, dy: 0 };
    if (corner) {
      const opp = { nw: 'se', ne: 'sw', sw: 'ne', se: 'nw' }[corner];
      tfDrag = { mode: 'scale', corner, anchor: { x: corners[opp][0], y: corners[opp][1] }, start: { x: corners[corner][0], y: corners[corner][1] } };
    } else tfDrag = { mode: 'tmove', x0: p.x, y0: p.y };
    render();
  };
  const updateTransform = (p, event) => {
    const l = active();
    if (!l?._tf || !tfDrag) return;
    if (tfDrag.mode === 'tmove') { l._tf.dx = p.x - tfDrag.x0; l._tf.dy = p.y - tfDrag.y0; }
    else {
      const a = tfDrag.anchor, s = tfDrag.start;
      let sx = Math.abs(s.x - a.x) > 1 ? (p.x - a.x) / (s.x - a.x) : 1;
      let sy = Math.abs(s.y - a.y) > 1 ? (p.y - a.y) / (s.y - a.y) : 1;
      sx = Math.min(8, Math.max(0.05, sx)); sy = Math.min(8, Math.max(0.05, sy));
      if (event.shiftKey) sy = sx;
      l._tf.sx = sx; l._tf.sy = sy;
    }
    render();
  };
  const commitTransform = () => {
    const l = active();
    if (!l?._tf) return;
    const tf = l._tf;
    delete l._tf;
    if (l.kind === 'raster' && l.canvas) {
      const src = l.canvas;
      const out = mkCanvas(src.width, src.height);
      const o = out.getContext('2d');
      o.translate(tf.cx + tf.dx, tf.cy + tf.dy);
      o.scale(tf.sx, tf.sy);
      o.translate(-tf.cx, -tf.cy);
      o.drawImage(src, 0, 0);
      l.canvas = out;
    } else if (l.kind === 'text') {
      l.text.x += tf.dx; l.text.y += tf.dy;
      l.text.size = Math.max(6, Math.round(l.text.size * (tf.sx + tf.sy) / 2));
    } else if (l.kind === 'shape') {
      const s = l.shape;
      const mp = pt => ({ x: tf.cx + (pt.x - tf.cx) * tf.sx + tf.dx, y: tf.cy + (pt.y - tf.cy) * tf.sy + tf.dy });
      if (s.type === 'line') { const a = mp(s), b = mp({ x: s.x2, y: s.y2 }); s.x = a.x; s.y = a.y; s.x2 = b.x; s.y2 = b.y; }
      else { const n = mp(s); s.x = n.x; s.y = n.y; if (s.points) s.points.forEach(pt => { const m = mp(pt); pt.x = m.x; pt.y = m.y; }); }
      s.strokeW = Math.max(1, s.strokeW * (tf.sx + tf.sy) / 2);
    }
    render(); renderLayers(); renderProps();
    say('Transform applied.');
  };
  const drawTransformHandles = () => {
    const l = active();
    if (!l) return;
    const bb = layerBBox(l);
    if (!bb) return;
    const s = Math.max(8, doc.w / 80);
    sctx.save();
    sctx.strokeStyle = '#9fe870';
    sctx.lineWidth = Math.max(2, doc.w / 500);
    sctx.setLineDash([doc.w / 90, doc.w / 140]);
    sctx.strokeRect(bb.x, bb.y, bb.w, bb.h);
    sctx.setLineDash([]);
    sctx.fillStyle = '#9fe870';
    for (const [cx, cy] of [[bb.x, bb.y], [bb.x + bb.w, bb.y], [bb.x, bb.y + bb.h], [bb.x + bb.w, bb.y + bb.h]]) sctx.fillRect(cx - s / 2, cy - s / 2, s, s);
    sctx.restore();
  };
  const panel = host.querySelector('.pixlr-editor');
  const topbar = host.querySelector('.editor-topbar');
  const MENUS = {
    File: [['New…', 'create'], ['Open image…', 'open'], ['Export…', 'export'], ['Canvas size…', 'canvas-size'], ['Flatten image', 'flatten']],
    Edit: [['Undo', 'undo'], ['Redo', 'redo'], ['Reset to opened image', 'reset']],
    Layer: [['Add image layer…', 'add-image'], ['Add text layer', 'add-text'], ['Add fill layer', 'add-fill'], ['Add blank layer', 'add-blank'], ['Duplicate layer', 'dup'], ['Delete layer', 'del'], ['Bring forward', 'forward'], ['Send backward', 'backward'], ['Reverse layer order', 'reverse-layers']],
    Select: [['Select all', 'sel-all'], ['Deselect', 'sel-none'], ['Invert selection', 'sel-invert'], ['Feather selection…', 'sel-feather']],
    Adjustment: [['Adjustments…', 'adjustments'], ['Apply adjustments to layer', 'apply-adjust'], ['Clear adjustments', 'clear-adjust']],
    View: [['Zoom to fit', 'zoom-fit'], ['Zoom 100%', 'zoom-100'], ['Zoom 200%', 'zoom-200'], ['Hand tool', 'hand']],
    Help: [['Keyboard shortcuts', 'shortcuts'], ['About this editor', 'about']],
  };
  const menubar = document.createElement('div');
  menubar.className = 'editor-menubar';
  menubar.innerHTML = Object.entries(MENUS).map(([name, items]) => `<div class="menu"><button type="button" data-menu="${name}" aria-haspopup="true">${name}</button><div class="menu-list" hidden>${items.map(([label, act]) => `<button type="button" data-menu-action="${act}">${label}</button>`).join('')}</div></div>`).join('') + '<span class="spacer"></span>';
  if (panel && topbar) panel.insertBefore(menubar, topbar);
  const clickSel = sel => host.querySelector(sel)?.click();
  const runMenuAction = act => {
    if (act === 'create') openCreateDialog();
    else if (act === 'open') clickSel('[data-open]');
    else if (act === 'export') openExportModal();
    else if (act === 'flatten') clickSel('[data-flatten]');
    else if (act === 'canvas-size') openCanvasModal();
    else if (act === 'undo') undo();
    else if (act === 'redo') redo();
    else if (act === 'reset') doReset();
    else if (act === 'add-image') clickSel('[data-add-image]');
    else if (act === 'add-text') clickSel('[data-add-text]');
    else if (act === 'add-fill') clickSel('[data-add-fill]');
    else if (act === 'add-blank') clickSel('[data-add-blank]');
    else if (act === 'dup') { if (activeId != null) clickSel('[data-layer-foot="dup"]'); }
    else if (act === 'del') { if (activeId != null) clickSel('[data-layer-foot="del"]'); }
    else if (act === 'forward') { if (activeId != null) clickSel('[data-layer-foot="up"]'); }
    else if (act === 'backward') { if (activeId != null) clickSel('[data-layer-foot="down"]'); }
    else if (act === 'reverse-layers') reverseLayers();
    else if (act === 'sel-all') clickSel('[data-sel-all]');
    else if (act === 'sel-none') clickSel('[data-sel-none]');
    else if (act === 'sel-invert') clickSel('[data-sel-invert]');
    else if (act === 'sel-feather') clickSel('[data-sel-feather]');
    else if (act === 'adjustments') openAdjustModal();
    else if (act === 'apply-adjust') clickSel('[data-apply-adjust]');
    else if (act === 'clear-adjust') {
      const l = active();
      if (l?.kind === 'raster') { l.filter = DEFAULT_FILTER(); syncAdjustSliders(); render(); say('Adjustments cleared on ' + l.name + '.'); }
      else say('Select a raster layer to clear adjustments.');
    }
    else if (act === 'zoom-fit') { zoomFit = true; applyZoom(); }
    else if (act === 'zoom-100') { zoomFit = false; zoomScale = 1; applyZoom(); }
    else if (act === 'zoom-200') { zoomFit = false; zoomScale = 2; applyZoom(); }
    else if (act === 'hand') setTool('hand');
    else if (act === 'shortcuts') say(shortcuts.text());
    else if (act === 'about') say('Image Editor: layered canvas editing with adjustments, selections, text, shapes and free transform, entirely in your browser. Files never leave this device.');
  };
  bindMenus(menubar, runMenuAction);
  syncZoomReadout = () => {
    const pct = host.querySelector('[data-zoom-pct]');
    if (pct) pct.textContent = zoomFit ? 'Fit' : Math.round(zoomScale * 100) + '%';
    const sl = host.querySelector('[data-zoom-slider]');
    if (sl && document.activeElement !== sl) sl.value = String(Math.round((zoomFit ? 1 : zoomScale) * 100));
  };
  if (topbar && !topbar.classList.contains('editor-contextbar')) {
    topbar.classList.add('editor-contextbar');
    const slot = document.createElement('span');
    slot.dataset.contextSlot = '';
    topbar.append(slot);
    const lockBtn = document.createElement('button');
    lockBtn.type = 'button'; lockBtn.className = 'button button-ghost'; lockBtn.dataset.lockBtn = ''; lockBtn.textContent = 'Lock layer position';
    lockBtn.addEventListener('click', () => {
      const l = active();
      if (!l) { say('No layer selected.'); return; }
      pushHistory(l.locked ? 'Unlock layer' : 'Lock layer');
      l.locked = !l.locked; renderLayers();
      say(l.locked ? `Locked "${l.name}" in position. Painting still works.` : `Unlocked "${l.name}".`);
    });
    const dupBtn = document.createElement('button');
    dupBtn.type = 'button'; dupBtn.className = 'button button-ghost'; dupBtn.textContent = 'Duplicate layer';
    dupBtn.addEventListener('click', () => { if (activeId != null) clickSel('[data-layer-foot="dup"]'); });
    topbar.append(lockBtn, dupBtn);
  }
  const layout = host.querySelector('.editor-layout');
  if (layout) {
    const toolbar = document.createElement('div');
    toolbar.className = 'editor-toolbar';
    toolbar.setAttribute('aria-label', 'Tools');
    host.querySelectorAll('[data-tool]').forEach(btn => toolbar.append(btn));
    const mkTool = (id, label, title) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'button button-ghost'; b.dataset.tool = id;
      b.innerHTML = (id === 'transform' ? icon('transform', 20) : icon('hand', 20)) + `<span class="sr-only">${label.replace(/^[^\w]+/, '')}</span>`; b.title = title; b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => setTool(id));
      return b;
    };
    const tBtn = mkTool('transform', '⇤ Transform', 'Transform: drag corner handles to resize, drag inside to move. Hold Shift for proportional scale.');
    const hBtn = mkTool('hand', '✋ Hand', 'Hand tool (H): drag to pan the canvas.');
    toolbar.insertBefore(tBtn, toolbar.firstElementChild?.nextSibling || null);
    toolbar.insertBefore(hBtn, tBtn.nextSibling);
    layout.insertBefore(toolbar, layout.firstElementChild);
    const toolsGroup = host.querySelector('.editor-tool-grid')?.closest('.editor-group');
    if (toolsGroup) toolsGroup.hidden = true;
  }
  const listEl = host.querySelector('[data-layer-list]');
  const layerGroup = listEl?.closest('.editor-group');
  const navPanel = document.createElement('section');
  navPanel.className = 'editor-group dock-panel navigate-panel';
  navPanel.innerHTML = `<div class="dock-head"><span class="dock-title">Navigate</span><button type="button" class="dock-toggle" data-dock-toggle aria-expanded="true" aria-label="Collapse Navigate panel">${icon('down', 15)}</button></div>
    <div class="dock-body">
      <div class="nav-grid"><canvas data-minimap width="300" height="260" aria-label="Canvas minimap" title="Click to center the view"></canvas>
      <dl class="nav-readout"><div><dt>X</dt><dd data-nav-x>—</dd></div><div><dt>Y</dt><dd data-nav-y>—</dd></div><div><dt>W</dt><dd data-nav-w>—</dd></div><div><dt>H</dt><dd data-nav-h>—</dd></div></dl></div>
      <div class="nav-zoom"><button type="button" class="icon-button" data-nav-step="-1" aria-label="Zoom out">−</button><input type="range" min="5" max="400" value="100" data-zoom-slider aria-label="Zoom level"><button type="button" class="icon-button" data-nav-step="1" aria-label="Zoom in">+</button><span data-zoom-pct>Fit</span></div>
      <span class="sr-only" data-nav-readout>—</span>
    </div>`;
  if (layerGroup?.parentElement) layerGroup.parentElement.insertBefore(navPanel, layerGroup);
  const mini = navPanel.querySelector('[data-minimap]');
  navPanel.querySelector('[data-zoom-slider]').addEventListener('input', e => { zoomFit = false; zoomScale = Number(e.target.value) / 100; applyZoom(); });
  navPanel.querySelectorAll('[data-nav-step]').forEach(btn => btn.addEventListener('click', () => {
    const dir = Number(btn.dataset.navStep);
    zoomScale = Math.min(4, Math.max(0.05, (zoomFit ? 1 : zoomScale) + dir * 0.25));
    zoomFit = false;
    applyZoom();
  }));
  drawMinimap = () => {
    if (!layers.length || !wrap) return;
    const mw = mini.width, mh = mini.height;
    const sc = Math.min(mw / Math.max(1, doc.w), mh / Math.max(1, doc.h));
    const dw = doc.w * sc, dh = doc.h * sc;
    const mx = mini.getContext('2d');
    mx.fillStyle = '#10130f';
    mx.fillRect(0, 0, mw, mh);
    try { mx.drawImage(composite, (mw - dw) / 2, (mh - dh) / 2, dw, dh); } catch { /* composite not ready */ }
    const wr = wrap.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    const eff = zoomFit ? (wr.width || doc.w) / Math.max(1, doc.w) : zoomScale;
    if (sr.width > 0 && eff > 0) {
      const vx = (mw - dw) / 2 + ((wr.left - sr.left) / eff) * sc;
      const vy = (mh - dh) / 2 + ((wr.top - sr.top) / eff) * sc;
      mx.strokeStyle = '#9fe870';
      mx.lineWidth = 1.5;
      mx.strokeRect(vx, vy, Math.max(4, (wr.width / eff) * sc), Math.max(4, (wr.height / eff) * sc));
    }
    const l = active();
    const bb = l ? layerBBox(l) : null;
    navPanel.querySelector('[data-nav-readout]').textContent = l && bb
      ? `${doc.w}×${doc.h} · ${l.name} · X ${Math.round(bb.x)} Y ${Math.round(bb.y)} W ${Math.round(bb.w)} H ${Math.round(bb.h)} · ${zoomFit ? 'Fit' : Math.round(zoomScale * 100) + '%'}`
      : `${doc.w}×${doc.h}`;
    const box = l && bb ? bb : { x: 0, y: 0, w: doc.w, h: doc.h };
    const setCell = (sel, v) => { const el = navPanel.querySelector(sel); if (el) el.textContent = v; };
    setCell('[data-nav-x]', Math.round(box.x));
    setCell('[data-nav-y]', Math.round(box.y));
    setCell('[data-nav-w]', Math.round(box.w));
    setCell('[data-nav-h]', Math.round(box.h));
  };
  mini.addEventListener('pointerdown', e => {
    const r = mini.getBoundingClientRect();
    const sc = Math.min(mini.width / Math.max(1, doc.w), mini.height / Math.max(1, doc.h));
    const dw = doc.w * sc, dh = doc.h * sc;
    const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
    const eff = zoomFit ? (wrap.clientWidth || doc.w) / Math.max(1, doc.w) : zoomScale;
    const cx = (fx * mini.width - (mini.width - dw) / 2) / sc;
    const cy = (fy * mini.height - (mini.height - dh) / 2) / sc;
    wrap.scrollLeft = cx * eff - wrap.clientWidth / 2;
    wrap.scrollTop = cy * eff - wrap.clientHeight / 2;
  });
  const onWrapScroll = () => requestAnimationFrame(drawMinimap);
  wrap?.addEventListener('scroll', onWrapScroll);
  const PRESETS = {
    Recommended: [['HD Photo', 1920, 1080], ['Square Post', 1080, 1080], ['Portrait', 1080, 1350], ['Story', 1080, 1920], ['Banner', 1500, 500], ['Thumbnail', 1280, 720]],
    Photo: [['Full HD', 1920, 1080], ['HD', 1280, 720], ['Large', 2000, 1500], ['Medium', 1600, 1200], ['Small', 800, 600]],
    Social: [['Instagram Post', 1080, 1080], ['Story / Reel', 1080, 1920], ['Facebook Cover', 1640, 924], ['Profile Header', 1500, 500], ['YouTube Thumbnail', 1280, 720], ['Pinterest Pin', 1000, 1500]],
    Web: [['Hero Banner', 1920, 800], ['Open Graph', 1200, 630], ['Blog Featured', 1200, 675], ['Email Header', 1200, 400], ['App Icon', 512, 512]],
    Print: [['Large Poster', 2000, 1414], ['A4 (150dpi)', 1754, 1240], ['A4 (96dpi)', 1123, 794], ['Letter', 1275, 1650], ['Business Card', 1050, 600]],
    Video: [['HD 1080p', 1920, 1080], ['Vertical', 1080, 1920], ['HD 720p', 1280, 720], ['Square', 1080, 1080], ['Portrait 4:5', 1080, 1350]],
  };
  const dialog = document.createElement('div');
  dialog.className = 'create-dialog';
  dialog.hidden = true;
  dialog.innerHTML = `<div class="create-panel" role="dialog" aria-label="Create new image">
    <div class="create-head"><strong>Create new</strong><button type="button" class="icon-button" data-create-close aria-label="Close">✕</button></div>
    <div class="create-body"><div>
      <div class="create-tabs" role="tablist">${Object.keys(PRESETS).map((t, i) => `<button type="button" role="tab" data-create-tab="${t}" aria-pressed="${i === 0}">${t}</button>`).join('')}</div>
      <div class="create-presets" data-create-presets></div>
    </div>
    <div>
      <label>Name <input type="text" data-create-name value="Untitled design"></label>
      <label>Width (px) <input type="number" data-create-w min="1" max="2000" step="1" value="1920"></label>
      <label>Height (px) <input type="number" data-create-h min="1" max="2000" step="1" value="1080"></label>
      <label><input type="checkbox" data-create-bg checked> Background layer</label>
      <label>Background color <input type="color" data-create-color value="#ffffff"></label>
      <p class="hint">Canvas is capped at 2000×2000 px so editing stays smooth in the browser.</p>
      <p class="hint" data-create-summary></p>
      <button type="button" class="button button-primary" data-create-go>Create</button>
    </div></div></div>`;
  if (panel) panel.append(dialog);
  const adjustModal = document.createElement('div');
  adjustModal.className = 'create-dialog';
  adjustModal.hidden = true;
  adjustModal.innerHTML = `<div class="create-panel" role="dialog" aria-label="Adjustments"><div class="create-head"><strong>Adjust active layer</strong><button type="button" class="icon-button" data-adjust-close aria-label="Close">✕</button></div><div data-adjust-modal-body></div></div>`;
  if (panel) panel.append(adjustModal);
  const adjGroup = $('[data-adjust-fieldset]')?.closest('.editor-group');
  if (adjGroup) adjustModal.querySelector('[data-adjust-modal-body]').append(adjGroup);
  const openAdjustModal = makeDialog(adjustModal, { closer: '[data-adjust-close]' }).open;
  const exportModal = document.createElement('div');
  exportModal.className = 'create-dialog';
  exportModal.hidden = true;
  exportModal.innerHTML = `<div class="create-panel" role="dialog" aria-label="Export image"><div class="create-head"><strong>Export image</strong><button type="button" class="icon-button" data-export-close aria-label="Close">✕</button></div><div data-export-modal-body></div></div>`;
  if (panel) panel.append(exportModal);
  const expGroup = host.querySelector('.editor-export');
  if (expGroup) exportModal.querySelector('[data-export-modal-body]').append(expGroup);
  const openExportModal = makeDialog(exportModal, { closer: '[data-export-close]' }).open;
  const canvasModal = document.createElement('div');
  canvasModal.className = 'create-dialog';
  canvasModal.hidden = true;
  canvasModal.innerHTML = `<div class="create-panel" role="dialog" aria-label="Canvas size"><div class="create-head"><strong>Canvas size</strong><button type="button" class="icon-button" data-canvas-close aria-label="Close">✕</button></div><div data-canvas-modal-body></div></div>`;
  if (panel) panel.append(canvasModal);
  const docGroup = $('[data-doc-width]')?.closest('.editor-group');
  if (docGroup) canvasModal.querySelector('[data-canvas-modal-body]').append(docGroup);
  const openCanvasModal = makeDialog(canvasModal, { closer: '[data-canvas-close]' }).open;
  let createTab = 'Recommended';
  const renderPresets = () => {
    const grid = dialog.querySelector('[data-create-presets]');
    const wIn = dialog.querySelector('[data-create-w]'), hIn = dialog.querySelector('[data-create-h]');
    grid.innerHTML = PRESETS[createTab].map(([name, w, h]) => {
      const glyph = w === h ? '◼' : w > h ? '▭' : '▯';
      const active = Number(wIn.value) === w && Number(hIn.value) === h;
      return `<button type="button" class="create-preset ${active ? 'is-active' : ''}" data-create-preset="${w}x${h}"><span class="preset-glyph">${glyph}</span><strong>${name}</strong><small>${w} × ${h} px</small></button>`;
    }).join('');
    grid.querySelectorAll('[data-create-preset]').forEach(btn => btn.addEventListener('click', () => {
      const [w, h] = btn.dataset.createPreset.split('x').map(Number);
      wIn.value = String(w); hIn.value = String(h);
      renderPresets(); updateCreateSummary();
    }));
  };
  const updateCreateSummary = () => {
    const w = dialog.querySelector('[data-create-w]').value, h = dialog.querySelector('[data-create-h]').value;
    dialog.querySelector('[data-create-summary]').textContent = `${w} × ${h} px`;
  };
  const createDialog = makeDialog(dialog, { closer: '[data-create-close]', first: '[data-create-name]' });
  const openCreateDialog = () => { renderPresets(); updateCreateSummary(); createDialog.open(); };
  $('[data-start-open]')?.addEventListener('click', () => $('[data-open]')?.click());
  $('[data-start-create]')?.addEventListener('click', openCreateDialog);
  const closeCreateDialog = createDialog.close;
  dialog.querySelectorAll('[data-create-tab]').forEach(btn => btn.addEventListener('click', () => {
    createTab = btn.dataset.createTab;
    dialog.querySelectorAll('[data-create-tab]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
    renderPresets();
  }));
  dialog.querySelector('[data-create-w]').addEventListener('input', () => { renderPresets(); updateCreateSummary(); });
  dialog.querySelector('[data-create-h]').addEventListener('input', () => { renderPresets(); updateCreateSummary(); });
  dialog.querySelector('[data-create-go]').addEventListener('click', () => {
    const w = Math.min(2000, Math.max(1, Math.round(Number(dialog.querySelector('[data-create-w]').value) || 1920)));
    const h = Math.min(2000, Math.max(1, Math.round(Number(dialog.querySelector('[data-create-h]').value) || 1080)));
    const name = dialog.querySelector('[data-create-name]').value.trim() || 'Untitled design';
    const useBg = dialog.querySelector('[data-create-bg]').checked;
    const color = dialog.querySelector('[data-create-color]').value;
    autosave.startNew();
    pushHistory('New image');
    projects++;
    doc.w = w; doc.h = h; syncDocInputs();
    const canvas = mkCanvas(w, h);
    if (useBg) { const x = canvas.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, w, h); }
    layers = [rasterLayer(name, canvas)];
    activeId = layers[0].id;
    selection = null;
    const sp = host.querySelector('[data-sel-preview]');
    if (sp) { const x = sp.getContext('2d'); if (x) x.clearRect(0, 0, sp.width, sp.height); }
    zoomFit = true;
    setTool('move');
    render(); renderLayers(); renderProps(); syncAdjustSliders(); applyZoom();
    closeCreateDialog();
    say(`Created "${name}" — ${w}×${h}px.`);
  });
  const inStudio = () => mode === 'studio';
  const resizeBrush = step => {
    const slider = host.querySelector('[data-brush-size]');
    if (!slider) return;
    slider.value = String(Math.min(80, Math.max(1, Number(slider.value) + step)));
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const shortcuts = bindShortcuts(host, [
    { keys: 'V', label: 'Move', when: inStudio, run: () => setTool('move') },
    { keys: 'H', label: 'Hand', when: inStudio, run: () => setTool('hand') },
    { keys: 'B', label: 'Brush', when: inStudio, run: () => setTool('brush') },
    { keys: 'E', label: 'Eraser', when: inStudio, run: () => setTool('eraser') },
    { keys: 'M', label: 'Crop', when: inStudio, run: () => setTool('crop') },
    { keys: 'T', label: 'Text', when: inStudio, run: () => setTool('text') },
    { keys: 'G', label: 'Shape', when: inStudio, run: () => setTool('shape') },
    { keys: 'I', label: 'Picker', when: inStudio, run: () => setTool('picker') },
    { keys: 'W', label: 'Wand', when: inStudio, run: () => setTool('sel-wand') },
    { keys: 'L', label: 'Lasso', when: inStudio, run: () => setTool('lasso') },
    { keys: '[', label: 'Smaller brush', run: () => resizeBrush(-4) },
    { keys: ']', label: 'Larger brush', run: () => resizeBrush(4) },
    ...undoKeys(undo, redo),
    { keys: 'Ctrl+D', label: 'Deselect', run: () => clickSel('[data-sel-none]') },
    { keys: ['Delete', 'Backspace'], label: 'Clear inside the selection', when: () => selection, run: () => clickSel('[data-sel-delete]') },
  ]);
  const shiftVectors = (l, dx, dy, sx = 1, sy = 1) => {
    if (l.kind === 'text') { l.text.x = l.text.x * sx + dx; l.text.y = l.text.y * sy + dy; l.text.size *= Math.sqrt(sx * sy); }
    else if (l.kind === 'shape') {
      l.shape.x = l.shape.x * sx + dx; l.shape.y = l.shape.y * sy + dy;
      l.shape.w *= sx; l.shape.h *= sy;
      l.shape.x2 = l.shape.x2 * sx + dx; l.shape.y2 = l.shape.y2 * sy + dy;
    }
  };
  const cropDocument = rect => {
    const { x: cx, y: cy, width: cw, height: ch } = rect;
    for (const l of layers) {
      if (l.kind === 'raster' && l.canvas) {
        bakeOffset(l);
        const t = mkCanvas(cw, ch);
        t.getContext('2d').drawImage(l.canvas, cx, cy, cw, ch, 0, 0, cw, ch);
        l.canvas = t;
      } else shiftVectors(l, -cx, -cy);
    }
    doc = { w: cw, h: ch };
    selection = null;
    borderState = null;
    syncDocInputs();
  };
  $('[data-apply-crop]').addEventListener('click', () => {
    if (!cropRect || cropRect.width < 2 || cropRect.height < 2) return;
    pushHistory('Crop document');
    cropDocument(cropRect);
    cropRect = null;
    $('[data-apply-crop]').disabled = true;
    render();
    renderLayers();
    renderProps();
    say('Document cropped to ' + doc.w + '×' + doc.h + '.');
  });
  $('[data-doc-resize]').addEventListener('click', () => {
    const nw = Math.max(1, Math.round(Number($('[data-doc-width]').value) || doc.w));
    const nh = Math.max(1, Math.round(Number($('[data-doc-height]').value) || doc.h));
    if (nw === doc.w && nh === doc.h) return;
    pushHistory('Resize document');
    const sx = nw / doc.w, sy = nh / doc.h;
    for (const l of layers) {
      if (l.kind === 'raster' && l.canvas) {
        bakeOffset(l);
        const t = mkCanvas(nw, nh);
        t.getContext('2d').drawImage(l.canvas, 0, 0, nw, nh);
        l.canvas = t;
      } else shiftVectors(l, 0, 0, sx, sy);
    }
    if (selection?.mask) {
      const t = mkCanvas(nw, nh);
      t.getContext('2d').drawImage(selection.mask, 0, 0, nw, nh);
      selection = { mask: t };
    }
    doc = { w: nw, h: nh };
    borderState = null;
    render();
    renderLayers();
    renderProps();
    say('Document resized to ' + nw + '×' + nh + '.');
  });
  const flattenDoc = () => {
    if (!layers.length) return;
    render();
    const flat = rasterLayer('Flattened', cloneCanvas(composite));
    layers = [flat];
    activeId = flat.id;
    selection = null;
    borderState = null;
  };
  $('[data-flatten]').addEventListener('click', () => {
    if (layers.length < 2) { say('Nothing to flatten yet.'); return; }
    pushHistory('Flatten');
    flattenDoc();
    render();
    renderLayers();
    renderProps();
    syncAdjustSliders();
    say('Layers flattened into one.');
  });
  const padDocument = (pads, color) => {
    const { l: pl, t: pt, r: pr, b: pb } = pads;
    const nw = doc.w + pl + pr, nh = doc.h + pt + pb;
    const borderLayer = rasterLayer('Border', mkCanvas(nw, nh));
    borderLayer.canvas.getContext('2d').fillStyle = color;
    borderLayer.canvas.getContext('2d').fillRect(0, 0, nw, nh);
    const moved = layers.map(l => {
      if (l.kind === 'raster' && l.canvas) {
        const t = mkCanvas(nw, nh);
        t.getContext('2d').drawImage(l.canvas, l.x + pl, l.y + pt);
        l.canvas = t;
        l.x = 0; l.y = 0;
      } else shiftVectors(l, pl, pt);
      return l;
    });
    doc = { w: nw, h: nh };
    layers = [borderLayer, ...moved];
    borderState = { ...pads, layerId: borderLayer.id };
  };
  const unpadDocument = () => {
    if (!borderState) return;
    const { l: pl, t: pt, r: pr, b: pb, layerId } = borderState;
    layers = layers.filter(l => l.id !== layerId);
    cropDocument({ x: pl, y: pt, width: doc.w - pl - pr, height: doc.h - pt - pb });
  };
  const addLayer = (layer, label) => {
    pushHistory(label);
    layers.push(layer);
    activeId = layer.id;
    render();
    renderLayers();
    renderProps();
    syncAdjustSliders();
  };
  $('[data-add-text]').addEventListener('click', () => {
    if (!layers.length) { say('Open an image first.'); return; }
    const str = $('[data-text-value]').value.trim() || 'Text';
    addLayer(textLayer(str), 'Add text layer');
    say('Text layer added. Edit it in the layer properties, drag with Move.');
  });
  $('[data-add-fill]').addEventListener('click', () => {
    if (!layers.length) { say('Open an image first.'); return; }
    const c = mkCanvas(doc.w, doc.h);
    c.getContext('2d').fillStyle = $('[data-fill-color]').value;
    c.getContext('2d').fillRect(0, 0, doc.w, doc.h);
    addLayer(rasterLayer('Color fill', c), 'Add fill layer');
  });
  $('[data-add-blank]').addEventListener('click', () => {
    if (!layers.length) { say('Open an image first.'); return; }
    addLayer(blankRaster('Layer ' + (layers.length + 1)), 'Add blank layer');
  });
  $('[data-add-image]').addEventListener('click', () => $('[data-add-image-file]').click());
  // A large photo takes seconds to open. What is done meanwhile must not be lost or split in two.
  const strokeEnd = async () => { while (stage.hasPointerCapture(pointer)) await new Promise(resolve => setTimeout(resolve, 50)); };
  onFiles($('[data-add-image-file]'), async ([file]) => {
    if (!layers.length) return;
    const project = projects;
    say(`Opening ${file.name}…`);
    try {
      const bitmap = await pictureOf(file);
      await strokeEnd();
      if (project !== projects) {
        bitmap.close();
        say(`${file.name} was not added, because another picture was opened in the meantime.`);
        return;
      }
      const scale = Math.min(1, Math.max(doc.w, doc.h) / Math.max(bitmap.width, bitmap.height));
      const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
      const c = mkCanvas(doc.w, doc.h);
      c.getContext('2d').drawImage(bitmap, (doc.w - w) / 2, (doc.h - h) / 2, w, h);
      bitmap.close?.();
      addLayer(rasterLayer(file.name.replace(/\.[^.]+$/, ''), c), 'Add image layer');
      say(`Added ${file.name} as a layer.`);
    } catch (error) { say(error.message); }
  });
  const showBitmap = (bitmap, name) => {
    autosave.startNew();
    projects++;
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale)), h = Math.max(1, Math.round(bitmap.height * scale));
    const c = mkCanvas(w, h);
    c.getContext('2d').drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    doc = { w, h };
    layers = [rasterLayer(name, c)];
    activeId = layers[0].id;
    selection = null;
    cropRect = null;
    cloneSource = null;
    borderState = null;
    originalSnapshot = snapshot();
    resetHistory('Open image');
    syncDocInputs();
    render();
    renderLayers();
    renderProps();
    syncAdjustSliders();
    say(`Loaded ${w}×${h}px. Studio tools on the left, layers on the right.`);
    autosave.flush();
  };
  const openPsd = async file => {
    // Reading a large file blocks the page, so the message has to be drawn first.
    if (file.size > 4e6) await new Promise(resolve => setTimeout(resolve, 50));
    return { psd: await readPsdFile(await file.arrayBuffer()) };
  };
  const notShown = async problem => { await autosave.resume(); say(problem); };
  const showPsd = psd => {
    if (!psd.layers.length) { notShown(psdNotes(psd).join(' ')); return; }
    try {
      const imported = psd.layers.map(({ name, left, top, width, height, data, opacity, blend, visible }) => {
        const c = mkCanvas(width, height);
        if (width && height) c.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
        return rasterLayer(name, c, { x: left, y: top, opacity, blend, visible });
      });
      autosave.startNew();
      projects++;
      doc = { w: psd.width, h: psd.height };
      layers = imported;
      activeId = layers[layers.length - 1].id;
      selection = null;
      cropRect = null;
      cloneSource = null;
      borderState = null;
      originalSnapshot = snapshot();
      resetHistory('Open PSD');
      syncDocInputs();
      render();
      renderLayers();
      renderProps();
      syncAdjustSliders();
      say([`Loaded PSD ${doc.w}×${doc.h}px with ${layers.length} layer${layers.length === 1 ? '' : 's'}.`, ...psdNotes(psd)].join(' '));
      autosave.flush();
    } catch { notShown('This PSD is too large to edit in this browser.'); }
  };
  const openFile = fileOpener(async file => {
    const psd = /\.psd$/i.test(file.name) || (file.type || '').includes('photoshop');
    const opened = await (psd ? openPsd(file) : pictureOf(file));
    await strokeEnd();
    return opened;
  }, say);
  // What the user can have worked on. Pixels change with a new step in the history; other values change without one.
  const work = () => [hist, histIndex, selection, cropRect, JSON.stringify([doc, layers.map(({ canvas, ...rest }) => rest)])];
  let opens = 0;
  const loadFile = async file => {
    const own = ++opens;
    autosave.interrupt();
    const before = work();
    const opened = await openFile(file);
    if (!opened) {
      if (own !== opens) return;
      const problem = status.textContent;
      await autosave.resume();
      if (own === opens) say(problem);
      return;
    }
    if (work().some((value, i) => value !== before[i])) {
      opened.close?.();
      autosave.keepWork();
      say(`${file.name} was not opened, because you changed the picture in the meantime. Open it again to replace the picture.`);
    } else if (opened.psd) showPsd(opened.psd);
    else showBitmap(opened, file.name.replace(/\.[^.]+$/, ''));
  };
  onFiles($('[data-open]'), ([file]) => loadFile(file));
  stage.addEventListener('dragover', event => event.preventDefault());
  stage.addEventListener('drop', event => { event.preventDefault(); const f = event.dataTransfer.files[0]; if (f) loadFile(f); });
  const onPaste = event => { const f = [...(event.clipboardData?.files || [])][0]; if (f && host.isConnected) loadFile(f); };
  document.addEventListener('paste', onPaste);
  const qualityInput = $('[data-quality]');
  qualityInput.addEventListener('input', () => { $('[data-quality-value]').textContent = qualityInput.value; });
  $('[data-format]').addEventListener('change', event => { $('[data-export-background]').hidden = event.target.value !== 'image/jpeg'; });
  $('[data-export]').addEventListener('click', async () => {
    if (!layers.length) { say('Open an image first.'); return; }
    render();
    const format = $('[data-format]').value;
    let blob = null;
    let fileName = 'edited-image.png';
    let filled = false;
    if (format === 'psd') {
      try {
        const pixelsOf = canvas => canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
        const bytes = await writePsdFile({
          width: doc.w, height: doc.h, merged: pixelsOf(composite),
          layers: layers.map(l => {
            const frame = mkCanvas(doc.w, doc.h);
            renderLayerInto(frame.getContext('2d'), l);
            return { ...trimPixels(pixelsOf(frame)), name: l.name, opacity: l.opacity, blend: l.blend, visible: l.visible };
          }),
        });
        blob = new Blob([bytes], { type: 'image/vnd.adobe.photoshop' });
        fileName = 'edited-image.psd';
      } catch { say('PSD export failed in this browser.'); return; }
    } else {
      const type = { 'image/png': 'PNG', 'image/jpeg': 'JPEG', 'image/webp': 'WebP' }[format];
      filled = type === 'JPEG' && !isOpaque(composite.getContext('2d').getImageData(0, 0, composite.width, composite.height).data);
      try { blob = await imageBlob(composite, type, Number(qualityInput.value), $('[data-export-background] input').value); }
      catch (error) { say('Export failed: ' + error.message); return; }
      const ext = format.split('/')[1].replace('jpeg', 'jpg');
      fileName = 'edited-image.' + ext;
    }
    if (!blob) { say('Export failed in this browser.'); return; }
    const link = links.link(blob, fileName);
    link.className = 'button primary-button';
    link.textContent = 'Download ' + fileName;
    const holder = $('[data-export-link]');
    holder.innerHTML = '';
    holder.append(link);
    say(`Exported ${doc.w}×${doc.h} ${format === 'psd' ? 'PSD' : fileName.split('.').pop().toUpperCase()}.${filled ? ' Transparent parts have the background color.' : ''}`);
  });
  const doReset = () => {
    if (!originalSnapshot) { say('Open an image first.'); return; }
    restore(originalSnapshot);
    resetHistory('Reset to opened image');
    syncHistory();
    say('Reset to the opened image.');
  };
  const observer = new ResizeObserver(() => applyZoom());
  observer.observe($('[data-stage-wrap]'));
  syncDocInputs();
  render();
  renderLayers();
  renderProps();
  syncHistory();
  syncAdjustSliders();
  say('Open an image, drop one onto the canvas, or paste one.');
  autosave.restore();
  return () => { autosave.close(); openFile.close(); projects++; document.removeEventListener('paste', onPaste); observer.disconnect(); shortcuts.dispose(); links.clear(); wrap.removeEventListener('scroll', onWrapScroll); };
}
