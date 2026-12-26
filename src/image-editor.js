import { showEncodings } from './shared/encoding-choice.js';
import { icon } from './icons.js';
import { canvasFile, contentOf, makeAutosaver, sameContent, watchedCanvas } from './autosave.js';
import { canvasWorks, drawFiltered, drawSmooth, imageBlob, isOpaque, keptContext, sizeInFile } from './shared/canvas.js';
import { around, aroundPoints, cutPixels, mixPixels, overlap, pastePixels } from './shared/pixels.js';
import { PIXEL_BLENDS, blendPixels, psdNotes, readPsdFile, trimPixels, writePsdFile } from './shared/psd.js';
import { pictureNote, pictureOf, PICTURES } from './shared/pictures.js';
import { convolvePixels, healPixels, joinCover, paintPixels, posterizePixels, similarPixels } from './shared/retouch.js';
import { characters } from './shared/words.js';
import { reportEveryNumber } from './shared/number-fields.js';
import { bindMenus, bindShortcuts, createHistory, esc, fileLinks, fileOffer, fileOpener, inPlace, makeDialog, onFiles, oneStop, reasonOf, sameState, showPresets, undoKeys } from './shared/studio.js';
import { loadProblem } from './shared/loading.js';
// Pixlr-class layered image editor: layers, blend modes, selections, painting,
// clone/heal, adjustments, pixel filters, history. Document model: raster
// layer canvases plus vector text/shape descriptors, composited bottom-to-top
// onto the stage. A raster layer has its own size and place, in whole pixels,
// and can reach outside the document. Before something is painted on it, it
// grows to cover the document.
// Each finished action is one step of the history. It stores the document after
// the action and shares all pixels that did not change with the step before.
// Pixels are read and written all the time, so the canvases stay in memory instead of on the graphics card.
const mkCanvas = (w, h) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  c.getContext('2d', { willReadFrequently: true });
  return watchedCanvas(c);
};
// A new canvas with what draw(ctx) puts on it. Its context is left as it was, because more can be drawn on it later.
const drawn = (w, h, draw) => { const c = mkCanvas(w, h), ctx = c.getContext('2d'); ctx.save(); draw(ctx, c); ctx.restore(); return c; };
// Gives the memory of a canvas back at once. Browsers wait with that, and those of a large photo add up.
const release = canvas => { canvas.width = canvas.height = 0; };
const cloneCanvas = src => { const c = mkCanvas(src.width, src.height); c.getContext('2d').drawImage(src, 0, 0); return sameContent(c, src); };
const BLENDS = ['source-over', 'dissolve', 'darken', 'multiply', 'color-burn', 'linear-burn', 'darker-color', 'lighten', 'screen', 'color-dodge', 'linear-dodge', 'lighter-color', 'overlay', 'soft-light', 'hard-light', 'vivid-light', 'linear-light', 'pin-light', 'hard-mix', 'difference', 'exclusion', 'subtract', 'divide', 'hue', 'saturation', 'color', 'luminosity'];
const blendLabel = blend => blend === 'source-over' ? 'Normal' : blend === 'linear-dodge' ? 'Linear dodge (add)' : blend[0].toUpperCase() + blend.slice(1).replaceAll('-', ' ');
const DEFAULT_FILTER = () => ({ brightness: 100, contrast: 100, saturation: 100, hue: 0, blur: 0, gray: 0, sepia: 0, invert: false });
// Only the parts that change something: the browser works through the whole picture for each one.
const filterString = f => Object.entries({
  brightness: `brightness(${f.brightness}%)`, contrast: `contrast(${f.contrast}%)`, saturation: `saturate(${f.saturation}%)`, hue: `hue-rotate(${f.hue}deg)`,
  blur: `blur(${f.blur}px)`, gray: `grayscale(${f.gray}%)`, sepia: `sepia(${f.sepia}%)`, invert: 'invert(100%)',
}).filter(([key]) => f[key] !== DEFAULT_FILTER()[key]).map(([, part]) => part).join(' ');
const filterIsDefault = f => f.brightness === 100 && f.contrast === 100 && f.saturation === 100 && f.hue === 0 && f.blur === 0 && f.gray === 0 && f.sepia === 0 && !f.invert;
const EFFECTS = [
  ['Original', {}], ['B&W', { gray: 100, contrast: 115 }], ['Sepia', { sepia: 85, contrast: 105 }],
  ['Vintage', { sepia: 45, contrast: 92, brightness: 94, saturation: 72 }], ['Vivid', { saturation: 165, contrast: 112 }],
  ['Invert', { invert: true }], ['Cyber', { hue: 35, saturation: 160, contrast: 118, brightness: 102 }],
  ['Warm', { sepia: 25, hue: -15, brightness: 106 }], ['Cool', { hue: 18, saturation: 78, brightness: 102 }],
  ['Faded', { contrast: 80, brightness: 112, saturation: 68 }], ['Mono high-contrast', { gray: 65, contrast: 135, brightness: 105 }],
  ['Soft glow', { brightness: 108, contrast: 94, saturation: 92, blur: 1 }],
];
const MOST_BLUR = 20; // pixels, the end of the slider
const LONGEST = 4000; // pixels for a side of the document when it is created or resized
// Memory for undo steps. Browsers tell how much there is only over HTTPS, so other phones and tablets count as small.
const undoBytes = () => (navigator.deviceMemory ? navigator.deviceMemory < 4 : matchMedia('(hover: none) and (pointer: coarse)').matches) ? 128 * 1024 ** 2 : 400 * 1024 ** 2;
// A picture is opened with up to this many pixels, 52 or 16 million: two steps that change all of them fit into that memory.
const mostPixels = () => undoBytes() / 8;
const SHAPE_NAMES = { rect: 'rectangle', ellipse: 'ellipse', line: 'line' }; // by tool
let layerSeq = 0;
// The place and size of a crop, a selection or a shape in document pixels. Which of the tools has it, says the panel around it.
const FRAME_FIELDS = `<span class="frame-fields" role="group" aria-label="Place and size in pixels">${[['x', 'X'], ['y', 'Y'], ['w', 'Width'], ['h', 'Height']]
  .map(([side, label]) => `<label><span>${label}</span> <input type="number" step="1" data-frame="${side}" disabled></label>`).join('')}</span>`;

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
              <button type="button" class="button secondary-button" data-tool="clone" title="Clone stamp: choose where to copy from with Set source or Alt-click, then paint">${icon('stamp', 20)}<span class="sr-only">Clone</span></button>
              <button type="button" class="button secondary-button" data-tool="heal" title="Healing brush: like the clone stamp, but the copied spot takes on the color and light around it">${icon('heal', 20)}<span class="sr-only">Heal</span></button>
              <button type="button" class="button secondary-button" data-tool="bucket" title="Fill a color region">${icon('bucket', 20)}<span class="sr-only">Fill</span></button>
              <button type="button" class="button secondary-button" data-tool="gradient" title="Drag to lay a gradient on the active layer">${icon('gradient', 20)}<span class="sr-only">Gradient</span></button>
              <button type="button" class="button secondary-button" data-tool="eyedropper" title="Pick a color from the image">${icon('picker', 20)}<span class="sr-only">Picker</span></button>
              <button type="button" class="button secondary-button" data-tool="rect" title="Rectangle shape layer">${icon('rect', 20)}<span class="sr-only">Rect</span></button>
              <button type="button" class="button secondary-button" data-tool="ellipse" title="Ellipse shape layer">${icon('ellipse', 20)}<span class="sr-only">Ellipse</span></button>
              <button type="button" class="button secondary-button" data-tool="line" title="Line shape layer">${icon('line', 20)}<span class="sr-only">Line</span></button>
              <button type="button" class="button secondary-button" data-tool="text" title="Click to place a text layer">${icon('text', 20)}<span class="sr-only">Text</span></button>
              <button type="button" class="button secondary-button" data-tool="crop" title="Drag a crop rectangle or type its numbers, then Apply crop">${icon('crop', 20)}<span class="sr-only">Crop</span></button>
              <button type="button" class="button secondary-button" data-tool="sel-rect" title="Rectangular selection">${icon('selrect', 20)}<span class="sr-only">Sel rect</span></button>
              <button type="button" class="button secondary-button" data-tool="sel-ellipse" title="Elliptical selection">${icon('selellipse', 20)}<span class="sr-only">Sel ellipse</span></button>
              <button type="button" class="button secondary-button" data-tool="lasso" title="Freehand selection">${icon('lasso', 20)}<span class="sr-only">Lasso</span></button>
              <button type="button" class="button secondary-button" data-tool="wand" title="Select similar colors. Set tolerance in options">${icon('wand', 20)}<span class="sr-only">Wand</span></button>
            </div>
            <div data-opt="paint">
              <label>Brush color <input type="color" data-brush-color value="#d3f578"></label>
              <label>Brush size <input type="range" data-brush-size min="1" max="80" value="8"><span data-brush-size-value>8</span></label>
              <button type="button" class="button secondary-button" data-clone-pick aria-pressed="false" hidden>Set source</button>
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
              <span class="muted" data-frame-of>New rectangle</span>
              ${FRAME_FIELDS}
              <button type="button" class="button secondary-button" data-add-shape>Add rectangle</button>
            </div>
            <div data-opt="text" hidden>
              <label>Text <input type="text" data-text-value placeholder="Caption" value="Caption"></label>
              <label>Size <input type="number" data-text-size value="64" min="8" max="400"></label>
              <label>Color <input type="color" data-text-color value="#ffffff"></label>
              <label>Font <select data-text-font><option>sans-serif</option><option>serif</option><option>monospace</option><option>cursive</option><option>Impact, sans-serif</option><option>Georgia, serif</option></select></label>
              <label>Weight <select data-text-weight><option value="400">Regular</option><option value="700" selected>Bold</option><option value="900">Black</option></select></label>
              <p class="hint">New text is black on light places and white on dark ones, until you choose a color.</p>
            </div>
            <div data-opt="select" hidden>
              <p class="muted">Drag to select<span data-frame-hint>, type numbers</span>, or click (Wand). Selection actions:</p>
              ${FRAME_FIELDS}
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
              <p class="muted">Drag a rectangle on the image or type numbers, then apply. Applies to every layer.</p>
              ${FRAME_FIELDS}
              <button type="button" class="button secondary-button" data-apply-crop disabled>Apply crop</button>
              <button type="button" class="button secondary-button" data-cancel-crop disabled>Cancel crop</button>
            </div>
            <div data-opt="transform" hidden>
              <label class="switch"><input type="checkbox" data-keep-ratio checked><span></span> Keep proportions</label>
            </div>
          </div>
          <div class="editor-group"><strong>Adjust active layer</strong>
            <p class="muted" data-adjust-why hidden></p>
            <fieldset data-adjust-fieldset>
              <p class="muted" data-adjust-area hidden>Only the selected area changes.</p>
              <label>Brightness <input type="range" data-adj="brightness" min="0" max="200" value="100"></label>
              <label>Contrast <input type="range" data-adj="contrast" min="0" max="200" value="100"></label>
              <label>Saturation <input type="range" data-adj="saturation" min="0" max="300" value="100"></label>
              <label>Hue <input type="range" data-adj="hue" min="-180" max="180" value="0"></label>
              <label>Blur <input type="range" data-adj="blur" min="0" max="${MOST_BLUR}" value="0"></label>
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
    <div class="encoding-choices" data-encodings hidden></div>
  </div>`;
  const $ = sel => host.querySelector(sel);
  const stage = $('[data-stage]');
  const sctx = stage.getContext('2d', { willReadFrequently: true });
  const status = host.querySelector('[role=status]');
  const composite = mkCanvas(1, 1);
  const cctx = composite.getContext('2d');
  let doc = { w: 640, h: 420 };
  let layers = [];
  let activeId = null;
  let tool = 'move';
  let selection = null; // { mask }, a canvas as large as the document. It never changes: a new selection gets a new one.
  let cropRect = null, marquee = null, lasso = null; // drawn over the picture: the crop, and a selection while it is dragged
  let newShape = null; // what was typed as the place of the next shape. Until then the shape tools suggest one.
  const frames = {}; // the number fields for place and size: crop, select and shape
  const keepRatio = { raster: true, shape: false }; // whether Transform keeps the proportions of such a layer
  let cloneSource = null; // where Clone and Heal copy from
  let grid = 0; // another number after each crop, turn or new size: places from before are somewhere else now
  let choosing = true; // whether the next click with Clone or Heal sets that place
  let gesture = null; // what the pressed pointer does: { move(point, event), end() }
  let pointer = -1; // the last one pressed on the canvas
  let projects = 0; // counts opened, created and restored pictures
  let drawMinimap = () => {};
  let syncReadout = () => {}; // the place and size of the active layer beside the minimap
  let syncZoomReadout = () => {};
  let original = null; // the state that 'Reset to opened image' brings back
  let zoomFit = true, zoomScale = 1;
  let shown = { w: 0, h: 0, scale: 1 }; // the size of the document when it was last fitted into the panel, and how large a pixel of it is
  const clearProject = () => { startProject('Start', { w: 640, h: 420 }, []); original = null; };
  const autosave = makeAutosaver('autosave-image', {
    host, say: text => say(text),
    capture: file => layers.length ? {
      doc: { ...doc }, activeId,
      layers: layers.map(({ canvas, _box, filterMask, ...meta }) => ({
        ...meta, filter: { ...meta.filter }, text: meta.text ? { ...meta.text } : null, shape: meta.shape ? { ...meta.shape } : null,
        ...(canvas && { file: file('layer', contentOf(canvas), canvasFile(canvas)) }),
        ...(filterMask && { filterMask: { x: filterMask.x, y: filterMask.y, repeat: filterMask.repeat, file: file('mask', contentOf(filterMask.canvas), canvasFile(filterMask.canvas)) } }),
      })),
    } : null,
    title: ({ layers: list, doc: size }) => list?.length ? `${list[0].name || 'Picture'}, ${size?.w} × ${size?.h}` : '',
    async restore(state, session) {
      if (layers.length) clearProject();
      if (!state.layers?.length || !state.doc) return;
      const { w, h } = state.doc;
      if (!(w >= 1 && h >= 1) || (tooLarge(w, h) && !canvasWorks(mkCanvas(w, h)))) throw new Error('No size of a picture');
      const restored = [];
      let gone = 0, shownId = null;
      const pictureIn = async name => {
        const blob = await session.file(name);
        const bitmap = blob && await createImageBitmap(blob).catch(() => null);
        if (!bitmap || session.stopped) return null;
        const canvas = mkCanvas(bitmap.width, bitmap.height);
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        bitmap.close();
        session.link(contentOf(canvas), name);
        return canvas;
      };
      for (const [i, { hasCanvas, file: name = hasCanvas && `image-layer-${i}`, filterMask, ...meta }] of state.layers.entries()) {
        const canvas = name ? await pictureIn(name) : null;
        const mask = filterMask && await pictureIn(filterMask.file);
        if (session.stopped) return;
        const { kind, text, shape: s } = meta;
        if (kind === 'text' ? typeof text?.str !== 'string' : kind === 'shape' ? !s : !canvas) { gone++; continue; }
        // Version 1.1.0 cut the names of text layers through the middle of an emoji.
        if (kind === 'text' && meta.name === 'Text: ' + text.str.slice(0, 18)) meta.name = textName(text.str);
        if (kind === 'text') Object.assign(text, { size: text.size > 0 ? text.size : 64, color: /^#[\da-f]{6}$/i.test(text.color) ? text.color : '#ffffff' });
        // It also kept shapes with a negative size.
        if (s?.w < 0) Object.assign(s, { x: s.x + s.w, w: -s.w });
        if (s?.h < 0) Object.assign(s, { y: s.y + s.h, h: -s.h });
        restored.push({
          ...meta, id: ++layerSeq, kind: kind === 'text' || kind === 'shape' ? kind : 'raster', x: Math.round(meta.x) || 0, y: Math.round(meta.y) || 0, canvas,
          name: String(meta.name ?? 'Layer'), blend: BLENDS.includes(meta.blend) ? meta.blend : 'source-over',
          // Without the area that it was made for, an adjustment would change the whole layer.
          filter: { ...DEFAULT_FILTER(), ...(!filterMask || mask) && meta.filter }, filterMask: mask ? { x: filterMask.x, y: filterMask.y, repeat: filterMask.repeat, canvas: mask } : null,
        });
        if (meta.id === state.activeId) shownId = layerSeq;
      }
      if (!restored.length) { say('The layers of your autosaved image are no longer stored. Open it again.'); return; }
      startProject('Restored autosave', { ...state.doc }, restored, shownId);
      say(`Restored your autosaved image.${gone ? ` ${gone} layer${gone === 1 ? ' is' : 's are'} no longer stored.` : ''}`);
    },
  });
  const say = text => { status.textContent = oneStop(text); };
  const links = fileLinks(), offer = fileOffer(links, $('[data-export-link]'));
  const byId = id => layers.find(l => l.id === id);
  const active = () => byId(activeId) || layers[layers.length - 1] || null;
  const newLayer = (name, kind, extra = {}) => ({
    id: ++layerSeq, name, kind, x: 0, y: 0, opacity: 1, blend: 'source-over', visible: true,
    canvas: null, filter: DEFAULT_FILTER(), filterMask: null, text: null, shape: null, ...extra,
  });
  const rasterLayer = (name, canvas, extra = {}) => { const l = newLayer(name, 'raster', extra); l.canvas = canvas; return l; };
  const textName = str => 'Text: ' + characters(str).slice(0, 18).join('');
  const textLayer = (str) => newLayer(textName(str), 'text', {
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

  // ---- Pixels
  // Reads a canvas without telling the autosave that it may have changed.
  const quiet = canvas => HTMLCanvasElement.prototype.getContext.call(canvas, '2d', { willReadFrequently: true });
  const bytesAt = (canvas, { x, y, w, h }) => quiet(canvas).getImageData(x, y, w, h);
  const frameOf = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
  const moved = ({ x, y, w, h }, dx, dy) => ({ x: x + dx, y: y + dy, w, h });
  const grown = ({ x, y, w, h }, by) => ({ x: x - by, y: y - by, w: w + by * 2, h: h + by * 2 });
  const wholeOf = canvas => ({ x: 0, y: 0, w: canvas.width, h: canvas.height });
  const wholeDocument = () => ({ x: 0, y: 0, w: doc.w, h: doc.h });
  // A copy in another size. By default browsers skip pixels when they make a picture much smaller.
  const scaled = (image, w, h) => drawn(w, h, (ctx, c) => drawSmooth(ctx, image, 0, 0, c.width, c.height));
  // A PSD file can be larger than that, and then its layers can be as well.
  const tooLarge = (w, h) => w > Math.max(16384, doc.w) || h > Math.max(16384, doc.h) || w * h > Math.max(120e6, doc.w * doc.h);
  // A canvas of this size, or null when it is too large for this browser.
  const canvasIn = ({ w, h }) => { const c = tooLarge(w, h) ? null : mkCanvas(w, h); return c && canvasWorks(c) ? c : null; };

  // What the history has of a canvas: { pixels, content, area }. `area` is where drawOn() has changed it since then.
  const known = new WeakMap();
  // The pixels of a canvas for the history: the same object as long as nothing changes.
  const pixelsOf = canvas => {
    const entry = known.get(canvas), sure = entry?.content === contentOf(canvas);
    if (sure && !entry.area) return entry.pixels;
    const pixels = cutPixels(quiet(canvas), entry?.pixels, sure ? entry.area : null);
    if (pixels === entry?.pixels) sameContent(canvas, pixels); else sameContent(pixels, canvas);
    known.set(canvas, { pixels, content: contentOf(canvas), area: null });
    return pixels;
  };
  // A canvas that shows pixels of the history. `old` is one that may be drawn on for that.
  const canvasOf = (pixels, old) => {
    const entry = old && known.get(old), sure = entry && !entry.area && entry.content === contentOf(old);
    if (sure && entry.pixels === pixels) return old;
    const reused = sure && old.width === pixels.width && old.height === pixels.height;
    const canvas = reused ? old : mkCanvas(pixels.width, pixels.height);
    pastePixels(quiet(canvas), pixels, reused ? entry.pixels : null);
    sameContent(canvas, pixels);
    known.set(canvas, { pixels, content: contentOf(canvas), area: null });
    return canvas;
  };
  // Changes a canvas with draw(ctx), but nothing outside of `area`.
  const drawOn = (canvas, area, draw) => {
    const entry = known.get(canvas), sure = entry?.content === contentOf(canvas);
    draw(canvas.getContext('2d'));
    if (sure) Object.assign(entry, { area: around(entry.area, area), content: contentOf(canvas) });
  };

  // ---- Selections
  const bounds = new WeakMap(); // mask -> { area: where anything is selected, outline: where that can be seen }
  const boundsOf = mask => {
    if (!bounds.has(mask)) {
      const { width, height } = mask, { data } = bytesAt(mask, wholeOf(mask));
      const boxAbove = level => {
        let left = width, top = height, right = -1, bottom = -1;
        for (let y = 0, i = 3; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
          if (data[i] > level) { if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; bottom = y; }
        }
        return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
      };
      bounds.set(mask, { area: boxAbove(0), outline: boxAbove(10) });
    }
    return bounds.get(mask);
  };
  const tintOf = chosen => {
    if (!chosen.tint) {
      chosen.tint = drawn(doc.w, doc.h, ctx => {
        ctx.drawImage(chosen.mask, 0, 0);
        ctx.globalCompositeOperation = 'source-in';
        ctx.fillStyle = 'rgba(211,245,120,0.35)';
        ctx.fillRect(0, 0, doc.w, doc.h);
      });
    }
    return chosen.tint;
  };

  // ---- Drawing the document
  const drawTextInto = (ctx, l) => {
    const t = l.text;
    ctx.save();
    ctx.font = `${t.weight} ${t.size}px ${t.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = t.color;
    ctx.translate(t.x, t.y);
    for (let i = 0; i < (t.turn || 0); i++) ctx.transform(0, 1, -1, 0, 0, 0);
    ctx.fillText(t.str, 0, 0);
    ctx.restore();
  };
  const drawShapeInto = (ctx, l) => {
    const s = l.shape;
    ctx.save();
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
    const [x2, y2] = s.type === 'line' ? [s.x2, s.y2] : [s.x + s.w, s.y + s.h];
    return frameOf(s, { x: x2, y: y2 });
  };
  const measure = mkCanvas(1, 1).getContext('2d');
  // The frame of a layer. A raster layer can be larger than the document or lie outside of it.
  const boxOf = l => {
    if (l._box) return l._box;
    if (l.kind === 'raster') return { x: l.x, y: l.y, w: l.canvas.width, h: l.canvas.height };
    if (l.kind !== 'text') return bboxOfShape(l);
    measure.font = `${l.text.weight} ${l.text.size}px ${l.text.font}`;
    const length = Math.max(10, measure.measureText(l.text.str).width), [w, h] = l.text.turn % 2 ? [l.text.size, length] : [length, l.text.size];
    return { x: l.text.x - w / 2, y: l.text.y - h / 2, w, h };
  };
  // Everything that a layer can draw on: letters and outlines reach beyond the frame.
  const reachOf = l => {
    const { x, y, w, h } = boxOf(l), margin = l.kind === 'text' ? l.text.size : l.kind === 'shape' ? l.shape.strokeW + 2 : 1;
    return aroundPoints([{ x, y }, { x: x + w, y: y + h }], margin);
  };
  // Blurring a layer that fills the document must not make the borders of the document transparent.
  const fillsDocument = ({ x, y, w, h }) => x <= 0 && y <= 0 && x + w >= doc.w && y + h >= doc.h;
  // For a selected part that is decided when it is adjusted: its layer may have grown for the blur, and a crop can end there.
  // Autosaves from before that have no such value.
  const repeatsEdges = l => l.filterMask?.repeat ?? fillsDocument(boxOf(l));
  const blurReach = blur => Math.ceil(blur * 3) + 1;
  // Everything that a raster layer shows: its frame, and around it the soft border that a blur draws there while it is still
  // an adjustment. What turns a layer into pixels or cuts it has to work with this, or the picture changes at the edges.
  const seenOf = l => {
    const box = boxOf(l);
    return l.filter.blur && !l.filterMask && !fillsDocument(box) ? grown(box, blurReach(l.filter.blur)) : box;
  };
  // Draws the adjustments of a layer on a canvas with its pixels, but only where something was selected for them:
  // l.filterMask is { canvas, x, y, repeat }, the mask of that selection, its place on the layer, and whether a blur repeats
  // the border pixels of the layer.
  const adjustInside = (canvas, l) => {
    const { canvas: mask, x, y } = l.filterMask, whole = wholeOf(canvas), selected = boundsOf(mask).area;
    const area = selected && overlap(whole, moved(selected, x, y));
    if (!area) return;
    const wide = overlap(whole, grown(area, blurReach(l.filter.blur))), work = mkCanvas(wide.w, wide.h);
    drawFiltered(work.getContext('2d'), canvas, filterString(l.filter), [wide.x, wide.y, wide.w, wide.h, 0, 0, wide.w, wide.h], { repeatEdges: repeatsEdges(l) });
    const after = bytesAt(work, moved(area, -wide.x, -wide.y));
    mixPixels(bytesAt(canvas, area).data, after.data, bytesAt(mask, moved(area, -x, -y)).data);
    drawOn(canvas, area, ctx => ctx.putImageData(after, area.x, area.y));
  };
  const adjusted = new WeakMap(); // canvas -> the last result of adjustInside() for it
  // The picture of a raster layer, and the adjustments that are still to be drawn with it.
  const pictureOfLayer = l => {
    if (!l.filterMask) return { image: l.canvas, filter: filterString(l.filter) };
    const now = { content: contentOf(l.canvas), adjust: filterString(l.filter), mask: l.filterMask.canvas, x: l.filterMask.x, y: l.filterMask.y, repeat: repeatsEdges(l) };
    const last = adjusted.get(l.canvas);
    if (last && Object.keys(now).every(key => last[key] === now[key])) return last;
    const image = cloneCanvas(l.canvas);
    adjustInside(image, l);
    adjusted.set(l.canvas, { ...now, image, filter: '' });
    return adjusted.get(l.canvas);
  };
  // Text and shapes as pixels. Edges that are drawn again within a smaller area can come out a little different, and a
  // half transparent shape would show its fill through its outline. A finished picture has neither problem.
  const drawings = new WeakMap(); // layer -> { key: what it was drawn from, area, image }
  const drawVectorInto = (ctx, l) => { if (l.kind === 'text') drawTextInto(ctx, l); else drawShapeInto(ctx, l); };
  const drawingOf = l => {
    const key = JSON.stringify([doc, l.text, l.shape]);
    if (drawings.get(l)?.key !== key) {
      const area = overlap(reachOf(l), wholeDocument()), image = area && drawn(area.w, area.h, ctx => {
        ctx.translate(-area.x, -area.y);
        drawVectorInto(ctx, l);
      });
      drawings.set(l, { key, area, image });
    }
    return drawings.get(l);
  };
  const renderLayerInto = (ctx, l) => {
    if (l.kind === 'raster' && l.canvas) {
      const box = boxOf(l), { image, filter } = pictureOfLayer(l);
      drawFiltered(ctx, image, filter, [box.x, box.y, box.w, box.h], { repeatEdges: fillsDocument(box) });
      return;
    }
    const { area, image } = drawingOf(l);
    if (area) ctx.drawImage(image, area.x, area.y);
  };
  // Blend modes that Photoshop has and a canvas does not are calculated pixel by pixel. A small layer needs only its
  // own area, but the speckle of Dissolve starts at the document's corner.
  const drawPixelBlend = (ctx, l, part) => {
    const box = l.kind === 'raster' && l.blend !== 'dissolve' ? overlap(part, seenOf(l)) : part;
    if (!box) return;
    const { x, y, w, h } = box;
    const frame = mkCanvas(w, h).getContext('2d');
    frame.translate(-x, -y);
    renderLayerInto(frame, l);
    const below = ctx.getImageData(x, y, w, h);
    blendPixels(below, frame.getImageData(0, 0, w, h), { opacity: l.opacity, blend: l.blend });
    ctx.putImageData(below, x, y);
  };
  const checkered = mkCanvas(32, 32);
  for (const [color, ...squares] of [['#171a17', [0, 0, 32, 32]], ['#1f231f', [0, 0, 16, 16], [16, 16, 16, 16]]]) {
    checkered.getContext('2d').fillStyle = color;
    for (const square of squares) checkered.getContext('2d').fillRect(...square);
  }
  const clipped = (ctx, { x, y, w, h }, draw) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    draw();
    ctx.restore();
  };
  const perPixel = () => 1 / shown.scale; // document pixels for one on the screen
  const drawOverlays = () => {
    const unit = perPixel(); // Lines keep their width on the screen.
    if (selection) {
      sctx.drawImage(tintOf(selection), 0, 0);
      const { outline } = boundsOf(selection.mask);
      sctx.save();
      sctx.strokeStyle = '#d3f578';
      sctx.lineWidth = 2 * unit;
      sctx.setLineDash([8 * unit, 6 * unit]);
      if (outline) sctx.strokeRect(outline.x, outline.y, outline.w, outline.h);
      sctx.restore();
    }
    if (cropRect || marquee) {
      const { x, y, w, h } = cropRect || marquee;
      sctx.fillStyle = 'rgba(8,10,8,0.55)';
      sctx.fillRect(0, 0, doc.w, y);
      sctx.fillRect(0, y + h, doc.w, doc.h - y - h);
      sctx.fillRect(0, y, x, h);
      sctx.fillRect(x + w, y, doc.w - x - w, h);
      sctx.strokeStyle = '#d3f578';
      sctx.lineWidth = 2 * unit;
      sctx.strokeRect(x, y, w, h);
    }
    if (cloneSource && (tool === 'clone' || tool === 'heal')) {
      sctx.strokeStyle = '#d3f578';
      sctx.lineWidth = 1.5 * unit;
      sctx.beginPath();
      sctx.arc(cloneSource.x, cloneSource.y, Math.max(3 * unit, Number($('[data-brush-size]').value) / 2), 0, Math.PI * 2);
      sctx.stroke();
    }
    if (lasso) {
      sctx.strokeStyle = '#d3f578';
      sctx.lineWidth = 2 * unit;
      sctx.beginPath();
      lasso.forEach((pt, i) => i ? sctx.lineTo(pt.x, pt.y) : sctx.moveTo(pt.x, pt.y));
      sctx.stroke();
    }
    if (tool === 'transform') drawTransformHandles();
  };
  // Shows the finished picture with the selection, the crop and the handles, all of it or a part.
  const showStage = (part = wholeDocument()) => {
    if (stage.width !== doc.w || stage.height !== doc.h) {
      stage.width = doc.w;
      stage.height = doc.h;
      part = wholeDocument();
    }
    clipped(sctx, part, () => {
      sctx.fillStyle = sctx.createPattern(checkered, 'repeat');
      sctx.fillRect(part.x, part.y, part.w, part.h);
      sctx.drawImage(composite, part.x, part.y, part.w, part.h, part.x, part.y, part.w, part.h);
      drawOverlays();
    });
  };
  const brightness = (r, g, b) => r * .299 + g * .587 + b * .114;
  // Until a color is chosen for the Text tool, a new text is black where the picture is light and white where it is dark.
  let textColorChosen = false;
  const colorText = l => {
    const field = $('[data-text-color]');
    if (!textColorChosen) {
      const { x, y, w, h } = boxOf(l), all = wholeDocument(), area = overlap(aroundPoints([{ x, y }, { x: x + w, y: y + h }]), all) || all;
      const small = drawn(Math.min(64, area.w), Math.min(64, area.h), (ctx, c) => {
        ctx.fillStyle = ctx.createPattern(checkered, 'repeat');
        ctx.fillRect(0, 0, c.width, c.height);
        drawSmooth(ctx, composite, area.x, area.y, area.w, area.h, 0, 0, c.width, c.height);
      });
      const { data } = bytesAt(small, wholeOf(small));
      let light = 0;
      for (let i = 0; i < data.length; i += 4) light += brightness(data[i], data[i + 1], data[i + 2]);
      field.value = light / (data.length / 4) > 127.5 ? '#000000' : '#ffffff';
    }
    l.text.color = field.value;
    return l;
  };
  let minimapFrame = 0, outdated = null; // the area that has changed since the minimap was drawn
  const drawMinimapSoon = () => { minimapFrame ||= requestAnimationFrame(() => { minimapFrame = 0; drawMinimap(); }); };
  // Draws the document again, or only the area that has changed.
  const render = area => {
    if (composite.width !== doc.w || composite.height !== doc.h) {
      composite.width = doc.w;
      composite.height = doc.h;
      area = outdated = null;
    }
    // A blur reaches beyond the area, and the speckle of Dissolve starts at the corner of the document.
    if (layers.some(l => l.visible && (l.filter.blur || l.blend === 'dissolve'))) area = null;
    const part = overlap(area || wholeDocument(), wholeDocument());
    if (part) {
      outdated = around(outdated, part);
      clipped(cctx, part, () => {
        cctx.clearRect(part.x, part.y, part.w, part.h);
        for (const l of layers) {
          if (!l.visible || l.opacity <= 0) continue;
          if (PIXEL_BLENDS.includes(l.blend)) { drawPixelBlend(cctx, l, part); continue; }
          cctx.save();
          cctx.globalAlpha = l.opacity;
          cctx.globalCompositeOperation = l.blend;
          renderLayerInto(cctx, l);
          cctx.restore();
        }
      });
      showStage(tool === 'transform' ? undefined : part); // The handles lie around the area.
    }
    autosave.schedule();
    if (area) {
      syncReadout();
      drawMinimapSoon();
      return;
    }
    const startPanel = $('[data-start-panel]');
    if (startPanel) startPanel.hidden = layers.length > 0;
    const navPanelEl = host.querySelector('.navigate-panel');
    if (navPanelEl) navPanelEl.hidden = !layers.length;
    applyZoom();
    drawMinimap();
  };

  // ---- Undo and redo
  const cloneLayer = l => ({
    ...l, canvas: l.canvas ? cloneCanvas(l.canvas) : null,
    filter: { ...l.filter }, text: l.text ? { ...l.text } : null, shape: l.shape ? { ...l.shape } : null,
  });
  let captured = null; // the last result of capture()
  const capture = () => captured = {
    doc: { ...doc }, grid, activeId, mask: selection && pixelsOf(selection.mask),
    layers: layers.map(({ canvas, _box, filterMask, ...meta }) => ({
      ...meta, filter: { ...meta.filter }, text: meta.text ? { ...meta.text } : null, shape: meta.shape ? { ...meta.shape } : null,
      pixels: canvas ? pixelsOf(canvas) : null, filterMask: filterMask && { x: filterMask.x, y: filterMask.y, repeat: filterMask.repeat, pixels: pixelsOf(filterMask.canvas) },
    })),
  };
  // Shows a stored state. Layers and the selection keep their canvases as far as they show it already.
  const showState = state => {
    const canvases = new Map(layers.map(l => [l.id, l.canvas]));
    selection = !state.mask ? null : selection && pixelsOf(selection.mask) === state.mask ? selection : { mask: canvasOf(state.mask) };
    gesture = cropRect = marquee = lasso = null;
    if (state.grid !== grid) setSource(null);
    grid = state.grid;
    showProject({ ...state.doc }, state.layers.map(({ pixels, filterMask, ...meta }) => ({
      ...meta, filter: { ...meta.filter }, text: meta.text ? { ...meta.text } : null, shape: meta.shape ? { ...meta.shape } : null,
      canvas: pixels && canvasOf(pixels, canvases.get(meta.id)), filterMask: filterMask && { x: filterMask.x, y: filterMask.y, repeat: filterMask.repeat, canvas: canvasOf(filterMask.pixels) },
    })), state.activeId);
  };
  const showProject = (size, list, id) => {
    if (size.w !== doc.w || size.h !== doc.h) newShape = null;
    doc = size;
    layers = list;
    activeId = id;
    if (!layers.length) selection = null;
    syncCrop();
    syncDocInputs();
    render();
    syncPanels();
    syncHistory();
  };
  // Which layer is active is stored with each step, but choosing another one is no step.
  const history = createHistory({
    capture, restore: showState, maxBytes: undoBytes(), onChange() { offer.clear(); syncHistory(); },
    same: (a, b) => sameState({ ...a, activeId: 0, grid: 0 }, { ...b, activeId: 0, grid: 0 }),
  });
  const historyList = $('[data-history-list]');
  const syncHistory = () => {
    const steps = layers.length ? history.steps : [], focused = historyList.contains(document.activeElement);
    historyList.innerHTML = steps.map((label, i) =>
      `<li><button type="button" class="${i === history.index ? 'is-current' : ''}" ${i === history.index ? 'aria-current="step"' : ''} data-hist="${i}">${esc(label)}<span class="hist-ico">${icon('file', 14)}</span></button></li>`).join('');
    const current = historyList.querySelector('.is-current');
    if (current) historyList.scrollTop = current.parentElement.offsetTop - historyList.offsetTop - historyList.clientHeight / 2;
    if (focused) current?.focus({ preventScroll: true });
  };
  historyList.addEventListener('click', event => {
    const at = event.target.closest('[data-hist]')?.dataset.hist;
    if (at === undefined) return;
    history.goTo(Number(at));
    say('History: ' + history.steps[history.index] + sourceNote('.'));
  });
  const syncPanels = () => { renderLayers(); renderProps(); syncAdjustSliders(); syncOptions(); };
  // Ends an action: it becomes one step of the history, and the panels show the result.
  const finish = (label, options) => {
    const changed = history.commit(label, options);
    syncPanels();
    autosave.schedule();
    return changed;
  };
  // An unfinished drag is dropped first.
  const dropGesture = () => { const running = Boolean(gesture); if (running) showState(history.state); return running; };
  const undo = () => {
    if (dropGesture()) { say('Cancelled.'); return; }
    const label = history.steps[history.index];
    say(history.undo() ? 'Undo: ' + label + sourceNote('.') : 'Nothing to undo.');
  };
  const redo = () => {
    if (dropGesture()) { say('Cancelled.'); return; }
    say(history.redo() ? 'Redo: ' + history.steps[history.index] + sourceNote('.') : 'Nothing to redo.');
  };
  // A new document in place of the current one, shown as a whole. Undo does not lead back to the one before.
  const startProject = (label, size, list, id) => {
    projects++;
    zoomFit = true;
    selection = cropRect = gesture = marquee = lasso = null;
    setSource(null);
    showProject(size, list, list.some(l => l.id === id) ? id : list.at(-1)?.id ?? null);
    history.reset(label);
    original = history.state;
  };
  reportEveryNumber(host);
  // What is done with one control becomes one step until it is let go of, also while an arrow key is held.
  const stepPerUse = box => {
    let byArrows = false, used = null;
    box.addEventListener('input', event => { used = event.target; });
    box.addEventListener('keydown', event => { byArrows = /^(?:Arrow|Page|Home|End)/.test(event.key); });
    box.addEventListener('pointerdown', () => { byArrows = false; history.seal(); });
    box.addEventListener('change', () => { if (!byArrows) history.seal(); });
    // A press on a slider changes its value first and moves the focus after that.
    box.addEventListener('focusout', event => { if (event.target === used) history.seal(); });
  };
  // The place that is suggested for a new shape follows the part of the picture that is seen.
  const syncSuggestion = () => { if (SHAPE_NAMES[tool] && !newShape) frames.shape?.sync(); };
  const applyZoom = () => {
    const wrap = $('[data-stage-wrap]'), { w, h, scale: before } = shown;
    const middle = { x: (wrap.scrollLeft + wrap.clientWidth / 2 - stage.offsetLeft) / before, y: (wrap.scrollTop + wrap.clientHeight / 2 - stage.offsetTop) / before };
    let scale = zoomScale;
    if (zoomFit) {
      const style = getComputedStyle(wrap), pixels = (...names) => names.reduce((sum, name) => sum + (parseFloat(style[name]) || 0), 0);
      const wide = wrap.clientWidth - pixels('paddingLeft', 'paddingRight');
      const high = (pixels('maxHeight') || Infinity) - pixels('paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth');
      scale = Math.max(0.001, Math.min(wide / doc.w, high / doc.h));
    }
    shown = { w: doc.w, h: doc.h, scale };
    stage.style.width = doc.w * scale + 'px';
    stage.style.maxWidth = 'none';
    syncZoomReadout();
    syncSuggestion();
    if (w === doc.w && h === doc.h && scale === before) return;
    // What was in the middle of the panel stays there.
    if (w === doc.w && h === doc.h) {
      wrap.scrollLeft = middle.x * scale + stage.offsetLeft - wrap.clientWidth / 2;
      wrap.scrollTop = middle.y * scale + stage.offsetTop - wrap.clientHeight / 2;
    }
    if (layers.length && (selection || cropRect || cloneSource || tool === 'transform')) showStage();
    drawMinimapSoon();
  };
  // The longest side for a new size of the document. A larger document that was opened may stay as large as it is.
  const longestSide = now => Math.max(LONGEST, now);
  const syncDocInputs = () => {
    for (const [input, now] of [[$('[data-doc-width]'), doc.w], [$('[data-doc-height]'), doc.h]]) {
      input.max = longestSide(now);
      input.value = now;
    }
    // The brush can be as large in a large photo, compared with the photo, as in a small one.
    const slider = $('[data-brush-size]');
    slider.max = Math.max(80, Math.round(Math.max(doc.w, doc.h) / 25));
    $('[data-brush-size-value]').textContent = slider.value;
    say(`${doc.w}×${doc.h}px · ${layers.length} layer${layers.length === 1 ? '' : 's'}`);
  };

  // ---- Layers panel
  const drawThumb = (canvas, l) => {
    const ctx = canvas.getContext('2d');
    // Dark text could not be seen on the dark ground of the other layers.
    const dark = l.kind === 'text' && brightness(...[1, 3, 5].map(i => parseInt(l.text.color.slice(i, i + 2), 16))) < 64;
    ctx.fillStyle = dark ? '#e6e9e2' : '#10130f';
    ctx.fillRect(0, 0, 56, 40);
    const s = Math.min(56 / doc.w, 40 / doc.h);
    ctx.save();
    ctx.translate(28, 20);
    ctx.scale(s, s);
    ctx.translate(-doc.w / 2, -doc.h / 2);
    if (l.kind !== 'raster') { drawVectorInto(ctx, l); ctx.restore(); return; }
    ctx.restore();
    // The adjustments are drawn in the small size, which is much faster, so the blur has to become smaller too.
    const { image, filter } = pictureOfLayer(l), box = boxOf(l);
    drawFiltered(ctx, image, filter && filterString({ ...l.filter, blur: l.filter.blur * s }), [28 + (box.x - doc.w / 2) * s, 20 + (box.y - doc.h / 2) * s, box.w * s, box.h * s], { repeatEdges: fillsDocument(box) });
  };
  const moveLayer = (id, dir) => {
    const lockedLayer = byId(id);
    if (lockedLayer?.locked) { say('Layer is locked in position. Unlock it to reorder.'); return; }
    const i = layers.findIndex(l => l.id === id);
    const j = i + dir;
    if (i < 0) return;
    if (!layers[j]) { say(`This layer is at the ${dir > 0 ? 'top' : 'bottom'} already.`); return; }
    [layers[i], layers[j]] = [layers[j], layers[i]];
    render();
    finish('Reorder layers');
  };
  const reverseLayers = () => {
    if (layers.length < 2) { say('Reversing the order needs at least two layers.'); return; }
    if (layers.some(l => l.locked)) { say('A layer is locked in position. Unlock it to reorder.'); return; }
    layers.reverse();
    render();
    finish('Reverse layer order');
    say('Layer order reversed.');
  };
  // Puts layers on top, or above another one, and makes the last of them the active one.
  const insertLayers = (added, label, above = layers[layers.length - 1]) => {
    layers.splice(layers.indexOf(above) + 1, 0, ...added);
    activeId = added.at(-1).id;
    render();
    finish(label);
  };
  const duplicateLayer = l => {
    if (!l) return;
    const copy = { ...cloneLayer(l), id: ++layerSeq, name: l.name + ' copy', locked: false };
    placeLayer(copy, l, 8, 8);
    insertLayers([copy], 'Duplicate layer', l);
  };
  const deleteLayer = id => {
    if (byId(id)?.locked) { say('Layer is locked. Unlock it to delete.'); return; }
    if (layers.length <= 1) { say('Keep at least one layer.'); return; }
    layers = layers.filter(l => l.id !== id);
    if (activeId === id) activeId = layers[layers.length - 1].id;
    render();
    finish('Delete layer');
  };
  // Makes a layer the active one. The step that is shown remembers it.
  const activate = id => {
    if (id === activeId || gesture) return;
    history.seal();
    activeId = id;
    history.state.activeId = id;
    autosave.schedule();
    if (tool === 'transform') showStage();
    syncPanels();
    drawMinimap();
  };
  const listBox = $('[data-layer-list]');
  const rows = new Map(); // layer id -> its row. Rows stay, so that the focus and a click that is under way are not lost.
  let renaming = null; // the name field in which the user types
  const makeRow = id => {
    const row = document.createElement('div');
    row.dataset.row = id;
    row.innerHTML = `<span></span>
      <span class="layer-meta"><input type="text"><span class="layer-kind"></span></span>
      <button type="button"></button>`;
    row.firstElementChild.dataset.thumb = row.querySelector('input').dataset.layerName = row.querySelector('button').dataset.layerVis = id;
    row.firstElementChild.append(mkCanvas(56, 40));
    return row;
  };
  // What the controls of a row call their layer. Those with the same name are counted from the top of the list.
  const layerLabels = () => {
    const totals = new Map(), passed = new Map(), count = (map, name) => map.set(name, (map.get(name) ?? 0) + 1).get(name);
    for (const { name } of layers) count(totals, name);
    return new Map([...layers].reverse().map(l => { const at = count(passed, l.name), all = totals.get(l.name); return [l, all > 1 ? `${l.name} (${at} of ${all})` : l.name]; }));
  };
  const renderLayers = () => {
    const lbSync = host.querySelector('[data-lock-btn]');
    if (lbSync) lbSync.textContent = active()?.locked ? 'Unlock layer' : 'Lock layer position';
    for (const id of [...rows.keys()]) if (!byId(id)) rows.delete(id);
    const labels = layerLabels();
    const ordered = [...layers].reverse().map(l => {
      if (!rows.has(l.id)) rows.set(l.id, makeRow(l.id));
      const row = rows.get(l.id), name = row.querySelector('input'), eye = row.querySelector('button');
      row.className = `layer-row ${l === active() ? 'is-active' : ''}`;
      drawThumb(row.querySelector('canvas'), l);
      if (name.value !== l.name && name !== renaming) name.value = l.name;
      name.setAttribute('aria-label', 'Name of ' + labels.get(l));
      eye.title = 'Toggle visibility of ' + labels.get(l);
      eye.setAttribute('aria-label', eye.title);
      row.querySelector('.layer-kind').textContent = `${l.kind === 'text' ? 'Text' : l.kind === 'shape' ? 'Shape' : 'Image'}${l.locked ? ' · Locked' : ''}${l.visible ? '' : ' · Hidden'}`;
      if (eye.getAttribute('aria-pressed') !== String(l.visible)) {
        eye.className = `icon-button ${l.visible ? '' : 'is-off'}`;
        eye.setAttribute('aria-pressed', l.visible);
        eye.innerHTML = icon(l.visible ? 'eye' : 'eyeoff', 17);
      }
      return row;
    });
    if (!ordered.length) listBox.innerHTML = '<p class="muted">No layers. Open an image to start.</p>';
    else if (listBox.children.length !== ordered.length || ordered.some((row, i) => row !== listBox.children[i])) {
      const focused = listBox.contains(document.activeElement) ? document.activeElement : null;
      listBox.replaceChildren(...ordered);
      focused?.focus({ preventScroll: true });
    }
  };
  listBox.addEventListener('click', event => {
    const id = Number(event.target.closest('[data-row]')?.dataset.row), l = byId(id);
    if (!l || event.target.closest('input')) return;
    if (!event.target.closest('button')) { activate(id); return; }
    l.visible = !l.visible;
    render();
    finish(l.visible ? 'Show layer' : 'Hide layer');
  });
  listBox.addEventListener('focusin', event => { if (event.target.matches('[data-layer-name]')) activate(Number(event.target.dataset.layerName)); });
  listBox.addEventListener('input', event => { renaming = event.target; });
  listBox.addEventListener('focusout', () => { renaming = null; });
  listBox.addEventListener('change', event => {
    renaming = null;
    const l = byId(Number(event.target.dataset.layerName));
    if (!l) return;
    l.name = event.target.value.trim() || l.name;
    event.target.value = l.name;
    finish('Rename layer');
    syncReadout();
  });
  host.querySelectorAll('[data-layer-foot]').forEach(btn => btn.addEventListener('click', () => {
    const l = active();
    if (!l) { say('Open an image first.'); return; }
    const act = btn.dataset.layerFoot;
    if (act === 'up') moveLayer(l.id, 1);
    else if (act === 'down') moveLayer(l.id, -1);
    else if (act === 'dup') duplicateLayer(l);
    else if (act === 'del') deleteLayer(l.id);
  }));

  // ---- Layer properties
  const shiftVectors = (l, dx, dy, sx = 1, sy = 1) => {
    if (l.kind === 'text') { l.text.x = l.text.x * sx + dx; l.text.y = l.text.y * sy + dy; l.text.size *= Math.sqrt(sx * sy); }
    else if (l.kind === 'shape') {
      l.shape.x = l.shape.x * sx + dx; l.shape.y = l.shape.y * sy + dy;
      l.shape.w *= sx; l.shape.h *= sy;
      l.shape.x2 = l.shape.x2 * sx + dx; l.shape.y2 = l.shape.y2 * sy + dy;
      l.shape.strokeW *= Math.sqrt(sx * sy);
    }
  };
  // Puts a layer dx, dy away from where it is in `start`, a copy of it or another layer.
  const placeLayer = (l, start, dx, dy) => {
    if (l.kind === 'raster') { l.x = start.x + dx; l.y = start.y + dy; return; }
    if (l.kind === 'text') l.text = { ...l.text, x: start.text.x, y: start.text.y };
    else l.shape = { ...l.shape, x: start.shape.x, y: start.shape.y, x2: start.shape.x2, y2: start.shape.y2 };
    shiftVectors(l, dx, dy);
  };
  // A line runs from (x, y) to (x2, y2) in any direction. Its fields show the frame around it, like those of other shapes.
  const setFrame = (s, side, length, value) => {
    const end = side + '2';
    if (s.type !== 'line') { s[length === null ? side : length] = value; return; }
    const [low, high] = s[side] <= s[end] ? [side, end] : [end, side];
    if (length === null) { s[high] += value - s[low]; s[low] = value; } else s[high] = s[low] + value;
  };
  const place = (axis, length = null) => ({
    label: length ? 'Resize shape' : 'Move layer', place: true,
    get: l => Math.round(l.kind === 'raster' ? l[axis] : l.kind === 'text' ? l.text[axis] : bboxOfShape(l)[length || axis]),
    set: (l, value) => {
      if (l.kind === 'raster') l[axis] = Math.round(value);
      else if (l.kind === 'text') l.text[axis] = value;
      else setFrame(l.shape, axis, length, length ? Math.max(l.shape.type === 'line' ? 0 : 1, value) : value);
    },
  });
  const look = (label, part, key, change = value => value) => ({ label, get: l => typeof l[part][key] === 'number' ? Math.round(l[part][key] * 10) / 10 : l[part][key], set: (l, value) => { l[part][key] = change(value); } });
  // The fields of the Layer panel by the end of their data-prop-… attribute. `place` marks those that a lock switches off.
  const PROPS = {
    opacity: { label: 'Opacity', get: l => Math.round(l.opacity * 100), set: (l, value) => { l.opacity = value / 100; } },
    blend: { label: 'Blend mode', get: l => l.blend, set: (l, value) => { l.blend = value; } },
    x: place('x'), y: place('y'), 'shape-x': place('x'), 'shape-y': place('y'), 'shape-w': place('x', 'w'), 'shape-h': place('y', 'h'),
    text: {
      label: 'Edit text', get: l => l.text.str,
      set: (l, value) => { if (l.name === textName(l.text.str)) l.name = textName(value); l.text.str = value; },
    },
    'text-size': look('Text size', 'text', 'size', value => Math.max(8, value)), 'text-color': look('Text color', 'text', 'color'),
    'shape-fill': look('Fill color', 'shape', 'fill'), 'shape-stroke': look('Stroke color', 'shape', 'stroke'),
    'shape-width': look('Stroke width', 'shape', 'strokeW', value => Math.max(0, value)),
  };
  const propsBox = $('[data-layer-props]');
  const dockHead = () => `<div class="dock-head"><span class="dock-title">Layer</span><span class="dock-sub"></span><button type="button" class="dock-toggle" data-dock-toggle aria-expanded="${!propsBox.classList.contains('is-collapsed')}" aria-label="Collapse Layer panel">${icon('down', 15)}</button></div>`;
  const propsFor = l => {
    const pair = (...labels) => `<div class="dock-pair">${labels.map(([label, key, more = '']) => `<label>${label} <input type="number" step="any" data-prop-${key} ${more}></label>`).join('')}</div>`;
    const extra = l.kind === 'text' ? `<label>Text <input type="text" data-prop-text></label>
        <div class="dock-pair"><label>Size <input type="number" step="any" data-prop-text-size min="8" max="600"></label><label>Color <input type="color" data-prop-text-color></label></div>
        ${pair(['X', 'x'], ['Y', 'y'])}`
      : l.kind === 'shape' ? `<label>Fill <input type="color" data-prop-shape-fill></label>
        <label>Stroke <input type="color" data-prop-shape-stroke></label>
        <label>Stroke width <input type="number" step="any" data-prop-shape-width min="0" max="100"></label>
        ${pair(['X', 'shape-x'], ['Y', 'shape-y'])}${pair(['Width', 'shape-w', 'min="0"'], ['Height', 'shape-h', 'min="0"'])}`
        : pair(['X', 'x'], ['Y', 'y']);
    return `${dockHead()}
      <div class="dock-body">
      <label>Opacity <input type="range" data-prop-opacity min="0" max="100"><span data-prop-opacity-value></span></label>
      <label>Blend mode <select data-prop-blend>${BLENDS.map(b => `<option value="${b}">${blendLabel(b)}</option>`).join('')}</select></label>
      ${extra}
      <div class="dock-actions">
        <button type="button" class="button secondary-button" data-layer-flip="h">${icon('fliph', 14)} Flip H</button>
        <button type="button" class="button secondary-button" data-layer-flip="v">${icon('flipv', 14)} Flip V</button>
        <button type="button" class="button secondary-button" data-layer-rot="-90">${icon('rotl', 14)} Rotate left</button>
        <button type="button" class="button secondary-button" data-layer-rot="90">${icon('rotate', 14)} Rotate right</button>
        <button type="button" class="button secondary-button" data-layer-clear>${icon('trash', 14)} Clear layer</button>
      </div>
      </div>`;
  };
  // Fills in the fields, except the one that the user is changing.
  const syncProps = editing => {
    const l = active();
    if (!l) return;
    propsBox.querySelector('.dock-sub').textContent = l.name;
    propsBox.querySelector('[data-prop-opacity-value]').textContent = Math.round(l.opacity * 100) + '%';
    for (const [key, prop] of Object.entries(PROPS)) {
      const input = propsBox.querySelector(`[data-prop-${key}]`);
      if (!input) continue;
      input.disabled = Boolean(prop.place && l.locked);
      const value = String(prop.get(l));
      if (input !== editing && input.value !== value) input.value = value;
    }
  };
  let propsShown = null;
  const renderProps = () => {
    const l = active(), wanted = l ? `${l.id} ${l.kind}` : '';
    if (propsShown !== wanted) {
      propsShown = wanted;
      propsBox.innerHTML = l ? propsFor(l) : `${dockHead()}<div class="dock-body"><p class="muted">No layer selected.</p></div>`;
    }
    syncProps();
  };
  stepPerUse(propsBox);
  // One change of a field, while it is being used
  const changeLayer = (l, label, key, change) => {
    const before = reachOf(l);
    change();
    render(around(before, reachOf(l)));
    history.commit(label, { merge: `${key} ${l.id}` });
    renderLayers();
  };
  propsBox.addEventListener('input', event => {
    const input = event.target, l = active();
    const key = input.getAttributeNames().find(name => name.startsWith('data-prop-'))?.slice(10);
    if (!l || !PROPS[key]) return;
    const isNumber = /^(?:number|range)$/.test(input.type), value = isNumber ? Number(input.value) : input.value;
    if (isNumber && (input.value === '' || !Number.isFinite(value))) return; // a number is being typed
    if (PROPS[key].place && l.locked) { syncProps(); return; }
    changeLayer(l, PROPS[key].label, key, () => PROPS[key].set(l, value));
    syncProps(input);
    syncOptions();
  });
  propsBox.addEventListener('change', () => syncProps());
  // Changes the pixel grid of a layer. Adjustments for a part of it are applied first, because they are tied to its pixels.
  const redrawLayer = (l, w, h, draw) => {
    if (l.filterMask) bakeFilterInto(l);
    l.canvas = drawn(w, h, ctx => draw(ctx, l.canvas));
  };
  const turned = (image, right) => drawn(image.height, image.width, ctx => {
    if (right) ctx.transform(0, 1, -1, 0, image.height, 0); else ctx.transform(0, -1, 1, 0, 0, image.width);
    ctx.drawImage(image, 0, 0);
  });
  // A quarter turn of a layer. `x` and `y` are the new corner of its frame.
  const turnLayer = (l, right, { x, y }) => {
    const box = boxOf(l), { text, shape: s } = l;
    if (l.kind === 'raster') {
      if (l.filterMask) bakeFilterInto(l);
      Object.assign(l, { canvas: turned(l.canvas, right), x, y });
    } else if (text) l.text = { ...text, x: x + box.h / 2, y: y + box.w / 2, turn: ((text.turn || 0) + (right ? 1 : 3)) % 4 };
    else if (s.type !== 'line') l.shape = { ...s, x, y, w: s.h, h: s.w };
    else {
      const end = (px, py) => right ? [x + box.y + box.h - py, y + px - box.x] : [x + py - box.y, y + box.x + box.w - px];
      const [from, to] = [end(s.x, s.y), end(s.x2, s.y2)];
      l.shape = { ...s, x: from[0], y: from[1], x2: to[0], y2: to[1] };
    }
  };
  const turnDocument = right => {
    if (!layers.length) { say('Open an image first.'); return; }
    const { w, h } = doc;
    for (const l of layers) {
      const box = boxOf(l);
      turnLayer(l, right, right ? { x: h - box.y - box.h, y: box.x } : { x: box.y, y: w - box.x - box.w });
    }
    showNewSize({ w: h, h: w }, selection && turned(selection.mask, right), 'Rotate picture');
    say(`Picture rotated. It is ${doc.w}×${doc.h}px now.${sourceNote()}`);
  };
  propsBox.addEventListener('click', event => {
    const btn = event.target.closest('[data-layer-flip], [data-layer-rot], [data-layer-clear]'), l = active();
    if (!btn || !l) return;
    const { layerFlip: flip, layerRot: turn } = btn.dataset, action = flip ? 'Flip' : turn ? 'Rotate' : 'Clear';
    if (turn && layers.length === 1) { turnDocument(turn > 0); return; }
    if (!turn && l.kind !== 'raster') { say(ONLY_IMAGES); return; }
    if (turn && l.locked) { say('Layer is locked in position. Unlock it to rotate.'); return; }
    const { width, height } = l.canvas || {};
    let note = '';
    if (flip) {
      redrawLayer(l, width, height, (ctx, image) => {
        if (flip === 'h') { ctx.translate(width, 0); ctx.scale(-1, 1); } else { ctx.translate(0, height); ctx.scale(1, -1); }
        ctx.drawImage(image, 0, 0);
      });
    } else if (turn) {
      // The layer turns around its middle. Its sides swap, so nothing is cut off.
      const half = l.kind === 'raster' ? Math.trunc : value => value;
      const after = () => { const { x, y, w, h } = boxOf(l); return { x: x + half((w - h) / 2), y: y + half((h - w) / 2), w: h, h: w }; };
      // A blur has soft borders only on a layer that does not fill the document. They stay as they are.
      if (l.filter.blur && fillsDocument(boxOf(l)) !== fillsDocument(after()) && !settle(l)) return;
      turnLayer(l, turn > 0, after());
      note = `“${l.name}” rotated. To rotate all layers with the picture, use Image > Rotate ${turn > 0 ? 'right' : 'left'}.`;
    } else {
      drawOn(l.canvas, wholeOf(l.canvas), ctx => ctx.clearRect(0, 0, width, height));
    }
    render();
    finish(action + ' layer');
    if (note) say(note);
  });
  // ---- Changing the pixels of a layer
  const ONLY_IMAGES = 'This works on image layers. Select an image layer or add a blank layer.';
  const requireRaster = () => {
    const l = active();
    if (l?.kind === 'raster') return l;
    say(l ? ONLY_IMAGES : 'Open an image first.');
    return null;
  };
  // Whether anything of a layer is selected. Otherwise it says so, because nothing would change.
  const isSelected = l => {
    if (!selection || overlap(boundsOf(selection.mask).area, seenOf(l))) return true;
    say(`“${l.name}” has nothing in the selected area.`);
    return false;
  };
  // Drops what was changed since the last step, and says why.
  const takeBack = why => { showState(history.state); say(why); };
  // Makes the frame of a layer larger. What it shows stays in its place. false when that is too large for a canvas.
  const enlarge = (l, box) => {
    const now = boxOf(l);
    if (box.w === now.w && box.h === now.h) return true;
    const c = canvasIn(box);
    if (!c) return false;
    c.getContext('2d').drawImage(l.canvas, now.x - box.x, now.y - box.y);
    if (l.filterMask) l.filterMask = { ...l.filterMask, x: l.filterMask.x + now.x - box.x, y: l.filterMask.y + now.y - box.y };
    Object.assign(l, { canvas: c, x: box.x, y: box.y });
    return true;
  };
  // Prepares a layer for a tool that draws on it, or says why that is impossible. A chosen color has to appear as it was
  // chosen, so open adjustments become pixels first. For other tools they can stay open, but not a blur or adjustments of a
  // selected part. With `cover` the layer grows over the whole document, so that every spot can be painted.
  const readyToPaint = (l, { color = false, cover = true } = {}) => {
    if ((color || l.filter.blur || l.filterMask) && !settle(l)) return false;
    if (!cover || enlarge(l, around(boxOf(l), wholeDocument()))) return true;
    takeBack(`“${l.name}” reaches too far outside the picture to be painted on. Move it closer first.`);
    return false;
  };
  // Draws on a layer with draw(ctx), in document coordinates, but only what is selected.
  const drawSelected = (l, draw) => {
    const box = boxOf(l), mask = selection?.mask, area = overlap(box, mask ? boundsOf(mask).area : wholeDocument());
    if (!area) return;
    const place = moved(area, -box.x, -box.y), before = mask && bytesAt(l.canvas, place);
    drawOn(l.canvas, place, ctx => clipped(ctx, place, () => { ctx.translate(-box.x, -box.y); draw(ctx); }));
    if (mask) {
      const after = bytesAt(l.canvas, place);
      mixPixels(before.data, after.data, bytesAt(mask, area).data);
      drawOn(l.canvas, place, ctx => ctx.putImageData(after, place.x, place.y));
    }
    render(area);
  };
  // Replaces the pixels of a layer with change(image, area, mask), but only what is selected. `area` is where the image lies
  // in the document. `reach` is how far a new pixel depends on others, and `within` can be a smaller area to work on. With
  // `rows` the work is done in strips, so that a large photo needs little memory for it.
  const changePixels = (l, change, { reach = 0, within = boxOf(l), rows = Infinity } = {}) => {
    const box = boxOf(l), mask = selection?.mask, wanted = overlap(box, mask ? boundsOf(mask).area : within);
    if (!wanted) return;
    let write = () => {}; // for the last strip. The one after it still has to read the old pixels.
    for (let y = wanted.y; y < wanted.y + wanted.h; y += rows) {
      const strip = { ...wanted, y, h: Math.min(rows, wanted.y + wanted.h - y) };
      const area = overlap(box, grown(strip, reach)), place = moved(area, -box.x, -box.y);
      const image = bytesAt(l.canvas, place), before = mask && new Uint8ClampedArray(image.data), selected = mask && bytesAt(mask, area).data;
      const after = change(image, area, selected);
      if (mask) mixPixels(before, after.data, selected);
      write();
      write = () => drawOn(l.canvas, moved(strip, -box.x, -box.y), ctx => ctx.putImageData(after, place.x, place.y, strip.x - area.x, strip.y - area.y, strip.w, strip.h));
    }
    write();
  };

  // ---- Adjustments
  // Turns the adjustments of a layer into its pixels. It looks the same after that: when a blur reaches beyond the frame, the
  // layer grows. Returns false when that is too large for a canvas, and then nothing has changed.
  const bakeFilterInto = l => {
    if (l.filterMask) adjustInside(l.canvas, l);
    else if (!filterIsDefault(l.filter)) {
      const box = boxOf(l), all = seenOf(l), same = area => area.w === box.w && area.h === box.h;
      let c = null, area = all;
      // Everything, or at least what lies within the document
      for (area of [all, around(box, overlap(all, wholeDocument()))]) if ((c = same(area) ? mkCanvas(box.w, box.h) : canvasIn(area))) break;
      if (!c) return false;
      const ctx = c.getContext('2d');
      ctx.save();
      ctx.translate(-area.x, -area.y);
      renderLayerInto(ctx, l);
      ctx.restore();
      if (!same(area)) Object.assign(l, { canvas: c, x: area.x, y: area.y });
      else {
        const own = l.canvas.getContext('2d');
        own.clearRect(0, 0, area.w, area.h);
        own.drawImage(c, 0, 0);
        release(c);
      }
    }
    l.filter = DEFAULT_FILTER();
    l.filterMask = null;
    return true;
  };
  // The same for an action that ends when it is impossible.
  const settle = l => bakeFilterInto(l) || (takeBack(`“${l.name}” is too large to apply its adjustments. Make it smaller first.`), false);
  // Whether the adjustments of a layer were made for what is selected now.
  const adjustsSelection = l => {
    const { filterMask } = l;
    if (!filterMask || !selection) return !filterMask && !selection;
    return filterMask.x === -l.x && filterMask.y === -l.y && pixelsOf(filterMask.canvas) === pixelsOf(selection.mask);
  };
  // Changes the adjustments of a layer. Those made for another selection become pixels first.
  const adjust = (l, change, label, key) => {
    if (!isSelected(l)) { syncAdjustSliders(); return false; }
    if (!adjustsSelection(l) && !settle(l)) return false;
    const repeat = repeatsEdges(l), hasRoom = l.filterMask && l.filter.blur;
    change(l);
    // A selected part is adjusted within the frame of the layer, so a blur needs room there for its soft border.
    if (selection && l.filter.blur && !hasRoom && !repeat) {
      const box = boxOf(l), { canvas } = l;
      enlarge(l, around(box, overlap(grown(box, blurReach(MOST_BLUR)), boundsOf(selection.mask).area)));
      if (l.canvas !== canvas) grownFrom.set(contentOf(l.canvas), { pixels: pixelsOf(canvas), x: box.x - l.x, y: box.y - l.y });
    } else if (!l.filter.blur) giveBackRoom(l);
    l.filterMask = selection && !filterIsDefault(l.filter) ? { canvas: selection.mask, x: -l.x, y: -l.y, repeat } : null;
    render();
    history.commit(label, { merge: key });
    if (history.state === captured) adjustSteps.set(captured, l.id);
    syncPanels();
    return true;
  };
  // The content of a canvas that adjust() has made larger -> the pixels that the layer had before, and their place on it
  const grownFrom = new WeakMap();
  // Gives a layer its former frame when nothing is left of the blur that made it larger.
  const giveBackRoom = l => {
    const from = grownFrom.get(contentOf(l.canvas));
    if (from) Object.assign(l, { canvas: canvasOf(from.pixels), x: l.x + from.x, y: l.y + from.y });
  };
  const adjustSteps = new WeakMap(); // the state of a step that adjusted a layer -> the id of the layer
  const adjustForm = $('[data-adjust-fieldset]');
  const syncAdjustSliders = () => {
    const l = active();
    const raster = l?.kind === 'raster';
    adjustForm.disabled = !raster;
    $('[data-adjust-why]').hidden = raster;
    $('[data-adjust-why]').textContent = l ? ONLY_IMAGES : 'Open an image first.';
    $('[data-adjust-area]').hidden = !raster || !selection;
    const shown = raster && adjustsSelection(l) ? l.filter : DEFAULT_FILTER();
    host.querySelectorAll('[data-adj]').forEach(slider => { slider.value = shown[slider.dataset.adj]; });
  };
  stepPerUse(adjustForm);
  host.querySelectorAll('[data-adj]').forEach(slider => slider.addEventListener('input', () => {
    const l = active(), key = slider.dataset.adj, value = Number(slider.value);
    if (l?.kind !== 'raster') return;
    adjust(l, () => { l.filter[key] = value; }, slider.closest('label').textContent.trim(), `${key} ${l.id}`);
  }));
  const presetBox = $('[data-presets]');
  presetBox.innerHTML = EFFECTS.map(([name]) => `<button type="button" class="button secondary-button" data-effect="${name}">${name}</button>`).join('');
  // Shows a layer without its open adjustments, or only the selected part of it when they were made for more than that.
  // Then they become pixels in the rest of the layer.
  const clearAdjustments = (l, label) => {
    if (!isSelected(l)) return '';
    const part = Boolean(selection) && !filterIsDefault(l.filter) && !adjustsSelection(l);
    if (part) {
      const plain = cloneCanvas(l.canvas), { x, y } = l;
      if (!settle(l)) return '';
      changePixels(l, (image, area) => bytesAt(plain, moved(area, -x, -y)));
      release(plain);
    }
    l.filter = DEFAULT_FILTER();
    l.filterMask = null;
    giveBackRoom(l);
    render();
    finish(label);
    return part ? 'The selected part is shown without adjustments.' : `“${l.name}” is shown without adjustments.`;
  };
  presetBox.querySelectorAll('[data-effect]').forEach(btn => btn.addEventListener('click', () => {
    const l = requireRaster(), name = btn.dataset.effect, spec = EFFECTS.find(([n]) => n === name)[1], label = 'Effect: ' + name;
    if (!l) return;
    if (!Object.keys(spec).length) { const result = clearAdjustments(l, label); if (result) say(`${label}. ${result}`); return; }
    if (adjust(l, () => { l.filter = { ...DEFAULT_FILTER(), ...spec }; }, label)) say(label + '. Apply adjustments to bake it in.');
  }));
  const applyAdjustments = () => {
    const l = requireRaster();
    if (!l || !settle(l)) return;
    render();
    // This looks the same as before, so one Undo takes back the last adjustment as well.
    finish('Apply adjustments', { amend: adjustSteps.get(history.state) === l.id });
    say('Adjustments applied to ' + l.name + '.');
  };
  $('[data-apply-adjust]').addEventListener('click', applyAdjustments);
  const convolve = ({ data, width, height }, kernel) => new ImageData(convolvePixels(data, width, height, kernel), width, height);
  const pixelOps = {
    posterize(img) { posterizePixels(img.data); return img; },
    threshold(img) { const d = img.data; for (let i = 0; i < d.length; i += 4) { const v = (d[i] + d[i + 1] + d[i + 2]) / 3 > 128 ? 255 : 0; d[i] = d[i + 1] = d[i + 2] = v; } return img; },
    solarize(img) { const d = img.data; for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) if (d[i + c] > 128) d[i + c] = 255 - d[i + c]; return img; },
    sharpen(img) { return convolve(img, [0, -1, 0, -1, 5, -1, 0, -1, 0]); },
    emboss(img) { return convolve(img, [-2, -1, 0, -1, 1, 1, 0, 1, 2]); },
  };
  host.querySelectorAll('[data-pixel-op]').forEach(btn => btn.addEventListener('click', () => {
    const l = requireRaster(), name = btn.textContent.trim();
    if (!l || !isSelected(l) || !settle(l)) return;
    changePixels(l, pixelOps[btn.dataset.pixelOp], { reach: 1, rows: 512 });
    render();
    finish(name);
    say(name + ' applied to ' + l.name + '.');
  }));
  // A mask canvas in white: from draw(ctx), or from one number per pixel.
  const maskFrom = source => drawn(doc.w, doc.h, ctx => {
    ctx.fillStyle = '#fff';
    if (typeof source === 'function') { source(ctx); return; }
    const img = ctx.createImageData(doc.w, doc.h), words = new Uint32Array(img.data.buffer);
    for (let i = 0; i < source.length; i++) if (source[i]) words[i] = 0xffffffff;
    ctx.putImageData(img, 0, 0);
  });
  // Selects what a mask shows, or nothing. A mask in which nothing can be seen counts as nothing.
  const choose = (mask, label, options) => {
    selection = mask && boundsOf(mask).outline ? { mask } : null;
    marquee = null;
    showStage();
    finish(label, options);
    return Boolean(selection);
  };
  const applySelectionOp = op => {
    if (!selection) { say('Make a selection first.'); return; }
    const { mask } = selection;
    if (op === 'Invert') {
      const some = choose(maskFrom(ctx => {
        ctx.fillRect(0, 0, doc.w, doc.h);
        ctx.globalCompositeOperation = 'destination-out';
        ctx.drawImage(mask, 0, 0);
      }), 'Invert selection');
      say(some ? 'Selection inverted.' : 'Everything was selected, so nothing is selected now.');
      return;
    }
    if (op === 'Feather') {
      const soft = maskFrom(ctx => drawFiltered(ctx, mask, 'blur(6px)'));
      if (!boundsOf(soft).outline) { say('This selection is too small to feather. It stays as it is.'); return; }
      choose(soft, 'Feather selection');
      say('Selection feathered.');
      return;
    }
    const l = requireRaster();
    if (!l) return;
    if (op === 'Copy to new layer') {
      if (!isSelected(l)) return;
      const area = overlap(boundsOf(mask).area, seenOf(l));
      const c = drawn(area.w, area.h, ctx => {
        ctx.translate(-area.x, -area.y);
        renderLayerInto(ctx, l);
        ctx.globalCompositeOperation = 'destination-in';
        ctx.drawImage(mask, 0, 0);
      });
      insertLayers([rasterLayer('Selection copy', c, { x: area.x, y: area.y })], op, l);
      say('Selection copied to a new layer above ' + l.name + '.');
      return;
    }
    const erase = op === 'Clear inside';
    if (erase && !isSelected(l)) return;
    if (!readyToPaint(l, { color: !erase, cover: !erase })) return;
    drawSelected(l, ctx => { ctx.fillStyle = $('[data-fill-color]').value; ctx[erase ? 'clearRect' : 'fillRect'](0, 0, doc.w, doc.h); });
    finish(op);
  };
  host.querySelector('[data-sel-fill]').addEventListener('click', () => applySelectionOp('Fill with fill color'));
  host.querySelector('[data-sel-delete]').addEventListener('click', () => applySelectionOp('Clear inside'));
  host.querySelector('[data-sel-invert]').addEventListener('click', () => applySelectionOp('Invert'));
  host.querySelector('[data-sel-feather]').addEventListener('click', () => applySelectionOp('Feather'));
  host.querySelector('[data-sel-copy]').addEventListener('click', () => applySelectionOp('Copy to new layer'));
  host.querySelector('[data-sel-none]').addEventListener('click', () => { if (selection) choose(null, 'Deselect'); say('Selection cleared.'); });
  host.querySelector('[data-sel-all]').addEventListener('click', () => {
    if (!layers.length) { say('Open an image first.'); return; }
    choose(maskFrom(ctx => ctx.fillRect(0, 0, doc.w, doc.h)), 'Select all');
    say('Selected all.');
  });

  // ---- Tools
  // Places on the canvas: toDoc() also gives those outside of it, for a drag that leaves the canvas.
  const toDoc = event => {
    const rect = stage.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * doc.w / rect.width,
      y: (event.clientY - rect.top) * doc.h / rect.height,
    };
  };
  // The nearest border between pixels, for frames, and the pixel under the pointer, for tools that read one.
  const edgeAt = p => ({ x: Math.min(doc.w, Math.max(0, Math.round(p.x))), y: Math.min(doc.h, Math.max(0, Math.round(p.y))) });
  const pixelAt = p => ({ x: Math.min(doc.w - 1, Math.max(0, Math.floor(p.x))), y: Math.min(doc.h - 1, Math.max(0, Math.floor(p.y))) });
  const syncCrop = () => {
    const buttons = [$('[data-apply-crop]'), $('[data-cancel-crop]')];
    // A disabled button would take the keyboard's place on the page with it.
    if (!cropRect && buttons.includes(document.activeElement)) host.querySelector('[data-tool="crop"]').focus({ preventScroll: true });
    for (const button of buttons) button.disabled = !cropRect;
    frames.crop?.sync();
  };
  const cancelCrop = () => {
    if (!cropRect) return;
    cropRect = null;
    syncCrop();
    showStage();
  };
  // The options of the tool that belong to the selection or the active layer
  const syncOptions = () => {
    if (tool === 'crop') frames.crop.sync();
    else if (tool === 'sel-rect' || tool === 'sel-ellipse' || tool === 'lasso') {
      frames.select.box.hidden = $('[data-frame-hint]').hidden = tool === 'lasso';
      frames.select.sync();
    } else if (SHAPE_NAMES[tool]) {
      $('[data-add-shape]').textContent = 'Add ' + SHAPE_NAMES[tool];
      $('[data-frame-of]').textContent = `${chosenShape() ? 'Selected' : 'New'} ${SHAPE_NAMES[tool]}`;
      frames.shape.sync();
    } else if (tool === 'transform') {
      const input = $('[data-keep-ratio]'), kind = active()?.kind;
      input.checked = kind === 'text' || (keepRatio[kind] ?? true);
      input.disabled = kind === 'text' || !kind;
    }
  };
  $('[data-keep-ratio]').addEventListener('change', event => { const l = active(); if (l) keepRatio[l.kind] = event.target.checked; });
  const setTool = next => {
    endPointer();
    tool = next;
    newShape = marquee = null;
    if (tool !== 'crop') cancelCrop();
    choosing = !cloneSource;
    syncSource();
    if (layers.length && choosing && (tool === 'clone' || tool === 'heal')) say('Click where to copy from, then paint. Alt-click chooses another place.');
    if (layers.length) showStage(); // the handles of Transform and the source of Clone
    host.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === tool)));
    const group = { brush: 'paint', eraser: 'paint', clone: 'paint', heal: 'paint', bucket: 'fill', wand: 'fill', gradient: 'gradient', rect: 'shape', ellipse: 'shape', line: 'shape', text: 'text', transform: 'transform' }[tool];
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
    syncOptions();
    stage.style.cursor = ['brush', 'eraser', 'clone', 'heal', 'bucket', 'wand', 'lasso'].includes(tool) ? 'crosshair' : tool === 'move' ? 'move' : 'default';
  };
  host.querySelectorAll('[data-tool]').forEach(btn => btn.addEventListener('click', () => setTool(btn.dataset.tool)));
  const brushSize = () => Number($('[data-brush-size]').value);
  const tolerance = () => { const { value } = $('[data-tolerance]'); return value === '' ? 40 : Math.min(255, Math.max(0, Number(value))); };
  $('[data-brush-size]').addEventListener('input', e => {
    $('[data-brush-size-value]').textContent = e.target.value;
    if (cloneSource) showStage();
  });
  // A line of a brush through points, in white
  const strokeLine = (ctx, points, size) => {
    ctx.strokeStyle = ctx.fillStyle = '#fff';
    ctx.lineWidth = size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const [{ x, y }] = points;
    if (points.every(point => point.x === x && point.y === y)) { // A click. Canvases skip lines without a length.
      ctx.arc(x, y, size / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      points.forEach((point, i) => i ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y));
      ctx.stroke();
    }
  };
  // A stroke of Brush, Eraser, Clone or Heal on a layer. Each movement of the pointer adds a piece. A pixel counts by the piece
  // that covers it most, and it is always painted on what was there before the stroke. So the stroke has the same
  // strength everywhere, however often its pieces overlap. inkOf(area, before) returns the RGBA bytes to paint with, or null
  // to erase. before(area) are the bytes of the layer before the stroke. Both areas count from the corner of the layer.
  const strokeOn = (l, start, inkOf) => {
    const box = boxOf(l), whole = wholeOf(l.canvas), size = brushSize(), mask = selection?.mask, limit = mask ? overlap(box, boundsOf(mask).area) : box;
    const old = mkCanvas(box.w, box.h), kept = new Set(), cover = new Uint8Array(box.w * box.h), square = 256;
    let last = start, touched = null;
    // The old picture is copied in squares as they are needed, so that a stroke on a large photo begins at once.
    const before = area => {
      const { x, y, w, h } = overlap(area, whole) || { x: 0, y: 0, w: 0, h: 0 };
      for (let top = y - y % square; top < y + h; top += square) for (let left = x - x % square; left < x + w; left += square) {
        const key = top * box.w + left;
        if (kept.has(key)) continue;
        kept.add(key);
        quiet(old).drawImage(l.canvas, left, top, square, square, left, top, square, square);
      }
      return bytesAt(old, area).data;
    };
    // Shows new bytes for a part of the document, as far as it is selected.
    const put = (area, place, bytes) => {
      if (mask) mixPixels(before(place), bytes, bytesAt(mask, area).data);
      drawOn(l.canvas, place, ctx => ctx.putImageData(new ImageData(bytes, area.w, area.h), place.x, place.y));
      touched = around(touched, area);
    };
    const add = points => {
      const area = overlap(limit, aroundPoints(points, size / 2 + 2));
      if (!area) return;
      const place = moved(area, -box.x, -box.y), piece = drawn(area.w, area.h, ctx => { ctx.translate(-area.x, -area.y); strokeLine(ctx, points, size); });
      const line = bytesAt(piece, wholeOf(piece)).data;
      release(piece);
      if (joinCover(cover, box.w, place, line)) put(area, place, paintPixels(before(place), inkOf(place, before), line));
    };
    const move = p => {
      // A long piece is cut into short ones: the frame around a long slanted one would hold many pixels.
      const from = last, steps = Math.max(1, Math.ceil(Math.hypot(p.x - from.x, p.y - from.y) / Math.max(square, size)));
      const at = share => ({ x: from.x + (p.x - from.x) * share, y: from.y + (p.y - from.y) * share });
      for (let i = 0; i < steps; i++) add([at(i / steps), at((i + 1) / steps)]);
      last = p;
      const area = overlap(limit, aroundPoints([from, p], size / 2 + 2));
      if (area) render(area);
    };
    move(start);
    return {
      move,
      // Paints the whole stroke anew with change(before, place, painted). `painted` are RGBA bytes with the covering as their opacity.
      redo(change) {
        const area = touched && overlap(grown(touched, 2), box); // with some pixels around it
        if (!area) return;
        const place = moved(area, -box.x, -box.y), painted = new Uint8ClampedArray(area.w * area.h * 4);
        joinCover(cover, box.w, place, painted);
        put(area, place, change(before, place, painted));
        render(area);
      },
      end(label) {
        release(old);
        if (touched) finish(label); else takeBack(mask ? 'Nothing was painted there. Only the selected area changes.' : `“${l.name}” has nothing there.`);
      },
    };
  };
  const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  // What a tool does from the press on the canvas until the pointer is let go of: { move(point, event), end(dragged) },
  // or nothing when the press alone did it. The document changes at once, and end() makes that one step.
  const paintWith = (step, erase) => start => {
    const l = requireRaster();
    if (!l || !readyToPaint(l, { color: !erase, cover: !erase })) return null;
    const [color] = new Uint32Array(Uint8Array.of(...rgbOf($('[data-brush-color]').value), 255).buffer);
    const { move, end } = strokeOn(l, start, ({ w, h }) => erase ? null : new Uint8ClampedArray(new Uint32Array(w * h).fill(color).buffer));
    return { move, end: () => end(step) };
  };
  const setSource = point => {
    cloneSource = point;
    choosing = !point;
    syncSource();
  };
  // For messages after a change that made Clone and Heal forget where to copy from
  const sourceNote = (end = '') => layers.length && choosing && (tool === 'clone' || tool === 'heal') ? end + ' Click where to copy from.' : '';
  const syncSource = () => {
    const button = $('[data-clone-pick]');
    button.hidden = !(tool === 'clone' || tool === 'heal');
    button.setAttribute('aria-pressed', choosing);
  };
  $('[data-clone-pick]').addEventListener('click', () => {
    choosing = !choosing || !cloneSource;
    syncSource();
    say(choosing ? 'Click where to copy from.' : 'Paint where the copy belongs.');
  });
  // Each stroke begins with what is at the source. The healing brush shows a plain copy while it is drawn, and at the end
  // fits it to its surroundings.
  const cloneWith = (label, heal) => (start, event) => {
    if (event.altKey || choosing) {
      setSource(start);
      say('Source set. Now paint where the copy belongs.');
      showStage();
      return null;
    }
    const l = requireRaster();
    if (!l || !readyToPaint(l)) return null;
    const away = { x: Math.round(start.x - cloneSource.x), y: Math.round(start.y - cloneSource.y) };
    const from = (area, before) => before(moved(area, -away.x, -away.y));
    const stroke = strokeOn(l, start, from);
    return {
      move: stroke.move,
      end() {
        if (heal) stroke.redo((before, place, painted) => healPixels(before(place), from(place, before), painted, place.w, place.h));
        stroke.end(label);
      },
    };
  };
  const dragLayer = (l, from, label) => {
    const start = { ...l };
    return {
      move(p) {
        const before = reachOf(l);
        placeLayer(l, start, Math.round(p.x - from.x), Math.round(p.y - from.y));
        render(around(before, reachOf(l)));
      },
      end: () => finish(label),
    };
  };
  const drawShape = p => {
    const from = edgeAt(p), l = shapeLayer(tool), s = l.shape;
    Object.assign(s, { ...from, x2: from.x, y2: from.y });
    layers.push(l);
    activeId = l.id;
    return {
      move(q) {
        const to = edgeAt(q), before = reachOf(l);
        Object.assign(s, s.type === 'line' ? { x2: to.x, y2: to.y } : frameOf(from, to));
        render(around(before, reachOf(l)));
      },
      end(dragged) {
        const { w, h } = boxOf(l);
        if (dragged && (s.type === 'line' ? w || h : w && h)) { finish('Add shape'); return; }
        showState(history.state); // without the empty layer
        say('Drag on the picture to draw a shape.');
      },
    };
  };
  const dragFrame = use => p => {
    const from = edgeAt(p);
    cancelCrop();
    return {
      move(q) {
        const before = marquee;
        marquee = frameOf(from, edgeAt(q));
        // The shade around both frames stays as it is.
        showStage(before ? overlap(grown(around(before, marquee), Math.ceil(3 * perPixel())), wholeDocument()) : undefined);
      },
      end() {
        const frame = marquee;
        marquee = null;
        use(frame?.w >= 2 && frame.h >= 2 ? frame : null);
      },
    };
  };
  const frameMask = ({ x, y, w, h }, ellipse) => maskFrom(ctx => {
    if (!ellipse) { ctx.fillRect(x, y, w, h); return; }
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.fill();
  });
  const selectFrame = ellipse => dragFrame(frame => {
    choose(frame && frameMask(frame, ellipse), frame ? 'Select' : 'Deselect');
    say(frame ? 'Selection made. Use the selection actions.' : 'Selection too small.');
  });
  const TOOLS = {
    move(p) {
      const l = active();
      if (l.locked) { say('Layer is locked in position. Unlock it to move or transform.'); return null; }
      return dragLayer(l, p, 'Move layer');
    },
    transform: (p, event) => startTransform(p, event),
    hand(p, { clientX, clientY }) {
      const { scrollLeft, scrollTop } = wrap;
      return { move(q, event) { wrap.scrollLeft = scrollLeft - (event.clientX - clientX); wrap.scrollTop = scrollTop - (event.clientY - clientY); } };
    },
    brush: paintWith('Brush stroke', false), eraser: paintWith('Erase stroke', true),
    clone: cloneWith('Clone stamp', false), heal: cloneWith('Healing brush', true),
    bucket(p) {
      const l = requireRaster(), at = pixelAt(p), [r, g, b] = rgbOf($('[data-fill-color]').value);
      if (l && selection && !bytesAt(selection.mask, { ...at, w: 1, h: 1 }).data[3]) { say('Click inside the selection to fill there.'); return; }
      if (!l || !readyToPaint(l, { color: true })) return;
      changePixels(l, (img, area, selected) => {
        const d = img.data, mask = similarPixels(d, img.width, img.height, at.x - area.x, at.y - area.y, tolerance(), selected);
        for (let i = 0; i < mask.length; i++) if (mask[i]) { d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = 255; }
        return img;
      }, { within: wholeDocument() });
      render();
      finish('Fill');
    },
    gradient(from) {
      const l = requireRaster();
      if (!l) return null;
      let to = from;
      return {
        move(p) { to = p; },
        end(dragged) {
          if (!dragged) { say('Drag across the picture to lay a gradient.'); return; }
          if (!readyToPaint(l, { color: true })) return;
          drawSelected(l, ctx => {
            ctx.fillStyle = ctx.createLinearGradient(from.x, from.y, to.x, to.y);
            ctx.fillStyle.addColorStop(0, $('[data-grad-a]').value);
            ctx.fillStyle.addColorStop(1, $('[data-grad-b]').value);
            ctx.fillRect(0, 0, doc.w, doc.h);
          });
          finish('Gradient');
        },
      };
    },
    eyedropper(p) {
      const [r, g, b, opacity] = bytesAt(composite, { ...pixelAt(p), w: 1, h: 1 }).data;
      if (!opacity) { say('This spot is transparent, so there is no color to pick.'); return; }
      const hex = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
      $('[data-brush-color]').value = hex;
      $('[data-fill-color]').value = hex;
      say('Picked ' + hex + '.');
    },
    text(p) {
      const str = $('[data-text-value]').value.trim();
      if (!str) { say('Type the text in the Text options first.'); return; }
      const l = textLayer(str);
      Object.assign(l.text, edgeAt(p));
      inPlace(wrap, () => {
        insertLayers([colorText(l)], 'Add text');
        setTool('move');
      });
      say('Text placed. Drag with Move, edit in Layer properties.');
    },
    rect: drawShape, ellipse: drawShape, line: drawShape,
    crop: dragFrame(frame => {
      cropRect = frame;
      syncCrop();
      showStage();
      say(frame ? 'Crop rectangle set. Apply crop when ready.' : 'Crop rectangle too small.');
    }),
    'sel-rect': selectFrame(false), 'sel-ellipse': selectFrame(true),
    lasso(p) {
      const inside = ({ x, y }) => ({ x: Math.min(doc.w, Math.max(0, x)), y: Math.min(doc.h, Math.max(0, y)) });
      const points = lasso = [inside(p)];
      return {
        move(q) { points.push(inside(q)); showStage(overlap(aroundPoints(points.slice(-2), 3 * perPixel()), wholeDocument())); },
        end() {
          lasso = null;
          if (points.length < 3) { showStage(); return; }
          const some = choose(maskFrom(ctx => {
            ctx.beginPath();
            points.forEach(({ x, y }, i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
            ctx.closePath();
            ctx.fill();
          }), 'Lasso selection');
          say(some ? 'Lasso selection made.' : 'Selection too small.');
        },
      };
    },
    wand(p) {
      const { x, y } = pixelAt(p);
      choose(maskFrom(similarPixels(bytesAt(composite, wholeDocument()).data, doc.w, doc.h, x, y, tolerance())), 'Wand selection');
      say('Wand selection made. Actions are in the selection options.');
    },
  };
  const endPointer = () => {
    const ended = gesture;
    gesture = null;
    ended?.end?.(ended.dragged);
  };
  // One pointer at a time: a second finger or another mouse button does not disturb the drag.
  stage.addEventListener('pointerdown', event => {
    if (!layers.length || gesture || event.button) return;
    pointer = event.pointerId;
    try { stage.setPointerCapture(pointer); } catch { /* synthetic or already-released pointer */ }
    const begun = TOOLS[tool]?.(toDoc(event), event);
    if (begun) gesture = { ...begun, x: event.clientX, y: event.clientY, dragged: false };
  });
  stage.addEventListener('pointermove', event => {
    if (!gesture || event.pointerId !== pointer) return;
    gesture.dragged ||= Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) >= 3;
    gesture.move(toDoc(event), event);
  });
  for (const type of ['pointerup', 'pointercancel']) stage.addEventListener(type, event => { if (event.pointerId === pointer) endPointer(); });
  // A control that is used during a drag, such as with a key, finds the drag finished, and so a number that is being typed.
  host.addEventListener('click', event => {
    endPointer();
    for (const { box, finish } of Object.values(frames)) if (!box.contains(event.target)) finish();
  }, true);
  setTool('move');
  const wrap = host.querySelector('[data-stage-wrap]');

  // ---- Place and size in numbers, for work without a pointer and for exact sizes
  const inWords = ({ x, y, w, h }) => `${w}×${h} px at X ${x}, Y ${y}`;
  const insideDocument = ({ x, y, w, h }) => w > 0 && h > 0 ? overlap({ x, y, w, h }, wholeDocument()) : null;
  // The fields of one panel. get() returns what they show. While a number is typed, set(frame, side) shows what it makes, and
  // returns false when it leaves no frame. Then, and while there is no number, back(made) brings back what stood there before;
  // made() is what set() has changed. At the end done(isEnter) runs, or back() for the numbers from before. What is cut off
  // at the border of the document comes back when the number that moved it there is corrected, as long as the field keeps
  // the focus.
  const frameFields = (name, { get, made, back, set, done, labels, least }) => {
    const box = $(`[data-opt="${name}"] .frame-fields`), inputs = [...box.querySelectorAll('input')], sides = inputs.map(input => input.dataset.frame);
    const label = input => input.previousElementSibling.textContent;
    let typed = null; // { wanted, shown }: what the numbers said, and what became of it
    // The number that is being typed: { input, frame, wanted, before, made, problem }. It is over when the field is left, also
    // without a change event, which does not come for the same number as before, and when something else changes the frame.
    let entry = null;
    const same = (a, b) => sides.every(side => a[side] === b[side]);
    const sync = () => {
      if (entry && !entry.setting && entry.made !== made()) entry = null;
      const now = get();
      inputs.forEach((input, i) => {
        const text = labels?.()[i], [min, value] = [least?.()[i] ?? '', layers.length ? String(now[sides[i]]) : ''];
        if (text) input.previousElementSibling.textContent = text;
        input.disabled = !layers.length;
        input.min = min;
        if (input !== entry?.input && input.value !== value) input.value = value;
      });
    };
    const finish = (isEnter = false) => {
      const own = entry && entry.made === made() ? entry : null;
      entry = null;
      if (own?.problem) say(own.problem());
      else if (own && !isEnter && same(own.frame, get())) back(own.before);
      else if (own || isEnter) {
        done(isEnter);
        typed = own && !isEnter ? { wanted: own.wanted, shown: get() } : null;
      }
      if (own || isEnter) sync();
    };
    stepPerUse(box);
    box.addEventListener('input', ({ target: input }) => {
      if (entry && (entry.input !== input || entry.made !== made())) entry = null;
      if (!entry) {
        const frame = get();
        entry = { input, frame, from: typed && same(typed.shown, frame) ? typed.wanted : frame, before: made() };
      }
      const side = input.dataset.frame, number = Math.round(Number(input.value)), { frame, from } = entry, stays = `${label(input)} stays ${frame[side]}.`;
      entry.setting = true;
      entry.wanted = { ...from, [side]: number };
      if (input.value === '' || !Number.isFinite(number)) entry.problem = () => `No number was typed, so ${stays}`;
      else if (set(entry.wanted, side)) entry.problem = null;
      else entry.problem = () => number < 1 && (side === 'w' || side === 'h') ? `${label(input)} has to be at least 1, so ${stays}`
        : `With ${label(input)} ${number} the frame lies outside of the picture, which is ${doc.w}×${doc.h} px, so ${stays}`;
      if (entry.problem) back(entry.before, side, frame);
      entry.made = made();
      entry.setting = false;
      sync();
    });
    box.addEventListener('change', () => finish());
    box.addEventListener('focusout', () => { finish(); typed = null; });
    box.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      finish(true);
      event.target.dispatchEvent(new Event('change', { bubbles: true })); // The number is final, so Undo takes back the step now and no typing.
    });
    return { get, sync, finish, box };
  };
  const cropLabel = () => `Crop rectangle: ${inWords(cropRect)}. Apply crop when ready.`;
  // The shape that the fields change: the active one, when it is of the kind that the tool draws. Otherwise they say where
  // 'Add' puts a new one. A line has two ends in place of a corner and a size.
  const chosenShape = () => { const l = active(); return l?.shape?.type === tool && !l.locked ? l : null; };
  const LINE_ENDS = { x: 'x', y: 'y', w: 'x2', h: 'y2' };
  const shapeFrame = l => l.shape.type === 'line' ? Object.fromEntries(Object.entries(LINE_ENDS).map(([side, key]) => [side, Math.round(l.shape[key])]))
    : Object.fromEntries(Object.entries(bboxOfShape(l)).map(([side, value]) => [side, Math.round(value)]));
  // Half as large as the part of the document that is seen, in its middle. One more in the same place would hide the other
  // one, so it stands a little to the side.
  const suggestedFrame = () => {
    const wrap = $('[data-stage-wrap]').getBoundingClientRect(), at = (x, y) => edgeAt(toDoc({ clientX: x, clientY: y })), isLine = tool === 'line';
    const seen = frameOf(at(wrap.left, wrap.top), at(wrap.right, wrap.bottom)), w = Math.max(1, Math.round(seen.w / 2)), h = Math.max(1, Math.round(seen.h / 2));
    const x = Math.round(seen.x + (seen.w - w) / 2), y = Math.round(seen.y + (seen.h - h) / 2), place = isLine ? { x, y, w: x + w, h: y + h } : { x, y, w, h };
    const step = Math.max(1, Math.min(10, Math.round(seen.w / 20))), others = layers.filter(l => l.shape?.type === tool).map(shapeFrame);
    while (others.some(other => sameState(other, place))) for (const side of isLine ? ['x', 'y', 'w', 'h'] : ['x', 'y']) place[side] += step;
    return place;
  };
  const addShape = () => {
    if (!layers.length) { say('Open an image first.'); return; }
    const isLine = tool === 'line', place = !chosenShape() && newShape || suggestedFrame(), { x, y, w, h } = place, l = shapeLayer(tool);
    Object.assign(l.shape, isLine ? { x, y, x2: w, y2: h } : { x, y, w, h, x2: x, y2: y });
    newShape = null;
    insertLayers([l], 'Add shape');
    say(isLine ? `Added a line from ${x}, ${y} to ${w}, ${h}. The numbers of the tool move its ends.` : `Added ${tool === 'ellipse' ? 'an' : 'a'} ${SHAPE_NAMES[tool]}: ${inWords(place)}. The numbers of the tool change it.`);
  };
  $('[data-add-shape]').addEventListener('click', addShape);
  const showCrop = rect => { cropRect = rect; syncCrop(); showStage(); };
  const showMarquee = rect => { marquee = rect; showStage(); };
  const showInside = (wanted, show) => { const rect = insideDocument(wanted); if (rect) show(rect); return Boolean(rect); };
  const setShape = (wanted, side) => {
    const l = chosenShape(), isLine = tool === 'line', value = isLine || side === 'x' || side === 'y' ? wanted[side] : Math.max(1, wanted[side]);
    if (!l) newShape = { ...wanted, [side]: value };
    else if (isLine) changeLayer(l, 'Move end of line', 'line-' + side, () => { l.shape[LINE_ENDS[side]] = value; });
    else changeLayer(l, PROPS['shape-' + side].label, 'shape-' + side, () => PROPS['shape-' + side].set(l, value));
    renderProps();
    return true;
  };
  Object.assign(frames, {
    crop: frameFields('crop', {
      get: () => cropRect || wholeDocument(), least: () => [0, 0, 1, 1], made: () => cropRect,
      back: showCrop, set: wanted => showInside(wanted, showCrop),
      done(isEnter) {
        if (cropRect && isEnter) $('[data-apply-crop]').click();
        else if (cropRect) say(cropLabel());
      },
    }),
    // While a number is typed, the frame is shown as during a drag. Then it is selected in the shape of the tool.
    select: frameFields('select', {
      get: () => marquee || selection && boundsOf(selection.mask).outline || wholeDocument(), least: () => [0, 0, 1, 1], made: () => marquee,
      back: showMarquee, set: wanted => showInside(wanted, showMarquee),
      done() {
        const frame = frames.select.get(), ellipse = tool === 'sel-ellipse';
        choose(frameMask(frame, ellipse), 'Select', { merge: 'select by numbers' });
        say(`Selected ${ellipse ? 'an ellipse' : 'a rectangle'}: ${inWords(frame)}.`);
      },
    }),
    shape: frameFields('shape', {
      get() { const l = chosenShape(); return l ? shapeFrame(l) : newShape || suggestedFrame(); },
      made: () => chosenShape()?.shape || newShape,
      labels: () => tool === 'line' ? ['From X', 'From Y', 'To X', 'To Y'] : ['X', 'Y', 'Width', 'Height'], least: () => tool === 'line' ? [] : ['', '', 1, 1],
      set: setShape,
      back(before, side, frame) {
        if (!side) return; // The number that was suggested has been typed, so it stays.
        const l = chosenShape();
        if (!l) newShape = before;
        else if (shapeFrame(l)[side] !== frame[side]) setShape(frame, side); // The fields show whole numbers only.
      },
      done(isEnter) { if (isEnter && !chosenShape()) addShape(); },
    }),
  });

  // ---- Transform
  // The corners of a layer. One that lies outside of the document is shown at its border, so that it can be reached.
  const handlesOf = l => {
    const { x, y, w, h } = boxOf(l);
    return [[0, 0], [1, 0], [0, 1], [1, 1]].map(([right, below]) => ({ right, below, x: Math.min(doc.w, Math.max(0, x + w * right)), y: Math.min(doc.h, Math.max(0, y + h * below)) }));
  };
  const startTransform = (p, event) => {
    const l = active(), { x, y, w, h } = boxOf(l);
    if (l.locked) { say('Layer is locked in position. Unlock it to transform.'); return null; }
    const near = (event.pointerType === 'touch' ? 24 : 14) * perPixel(), far = ({ x: hx, y: hy }) => Math.hypot(p.x - hx, p.y - hy);
    const [corner] = handlesOf(l).filter(handle => far(handle) <= near).sort((a, b) => far(a) - far(b));
    if (corner) return scaleLayer(l, p, corner);
    if (p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h) return dragLayer(l, p, 'Transform layer');
    say('Drag a corner handle to resize, or drag inside the layer to move it.');
    return null;
  };
  // Moves one corner with the pointer. The opposite corner stays where it is.
  const scaleLayer = (l, from, { right, below }) => {
    const box = boxOf(l), { text, shape } = l;
    const least = text ? Math.min(1, 8 / text.size) : 1 / Math.max(box.h, 1); // the smallest share of the size when both sides change evenly
    return {
      move(p, event) {
        const before = reachOf(l);
        let w = box.w + (p.x - from.x) * (right ? 1 : -1), h = box.h + (p.y - from.y) * (below ? 1 : -1);
        if (text || keepRatio[l.kind] !== event.shiftKey) {
          // The point on the diagonal that is nearest to the pointer
          const share = Math.max((w * box.w + h * box.h) / (box.w ** 2 + box.h ** 2 || 1), least);
          w = box.w * share;
          h = box.h * share;
        }
        if (l.kind === 'raster') { w = Math.round(w); h = Math.round(h); }
        // A line that runs straight across or down has no size in the other direction.
        w = box.w ? Math.max(1, w) : 0;
        h = box.h ? Math.max(1, h) : 0;
        if (tooLarge(w, h)) return;
        const x = right ? box.x : box.x + box.w - w, y = below ? box.y : box.y + box.h - h;
        const sx = box.w ? w / box.w : 1, sy = box.h ? h / box.h : 1;
        const toX = value => x + (value - box.x) * sx, toY = value => y + (value - box.y) * sy;
        if (l.kind === 'raster') l._box = { x, y, w, h };
        else if (text) l.text = { ...text, x: x + w / 2, y: y + h / 2, size: text.size * sx };
        else l.shape = { ...shape, x: toX(shape.x), y: toY(shape.y), x2: toX(shape.x2), y2: toY(shape.y2), w: shape.w * sx, h: shape.h * sy, strokeW: shape.strokeW * Math.sqrt(sx * sy) };
        render(around(before, reachOf(l)));
      },
      end() {
        const { _box } = l;
        delete l._box;
        if (_box && (_box.w !== box.w || _box.h !== box.h)) {
          if (l.filterMask) bakeFilterInto(l);
          Object.assign(l, { canvas: scaled(l.canvas, _box.w, _box.h), x: _box.x, y: _box.y });
        }
        render();
        if (finish('Transform layer')) say('Transform applied.');
      },
    };
  };
  const drawTransformHandles = () => {
    const l = active();
    if (!l) return;
    const { x, y, w, h } = boxOf(l), unit = perPixel(), s = 10 * unit;
    sctx.save();
    sctx.strokeStyle = '#9fe870';
    sctx.lineWidth = 2 * unit;
    sctx.setLineDash([10 * unit, 6 * unit]);
    sctx.strokeRect(x, y, w, h);
    sctx.setLineDash([]);
    sctx.fillStyle = '#9fe870';
    for (const handle of handlesOf(l)) sctx.fillRect(handle.x - s / 2, handle.y - s / 2, s, s);
    sctx.restore();
  };
  const panel = host.querySelector('.pixlr-editor');
  const topbar = host.querySelector('.editor-topbar');
  const MENUS = {
    File: [['New…', 'create'], ['Open image…', 'open'], ['Export…', 'export'], ['Canvas size…', 'canvas-size'], ['Flatten image', 'flatten']],
    Edit: [['Undo', 'undo'], ['Redo', 'redo'], ['Reset to opened image', 'reset']],
    Image: [['Rotate right', 'rotate-right'], ['Rotate left', 'rotate-left']],
    Layer: [['Add image layer…', 'add-image'], ['Add text layer', 'add-text'], ['Add fill layer', 'add-fill'], ['Add blank layer', 'add-blank'], ['Add rectangle', 'add-rect'], ['Add ellipse', 'add-ellipse'], ['Add line', 'add-line'], ['Duplicate layer', 'dup'], ['Delete layer', 'del'], ['Bring forward', 'forward'], ['Send backward', 'backward'], ['Reverse layer order', 'reverse-layers']],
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
    else if (act === 'rotate-right' || act === 'rotate-left') turnDocument(act === 'rotate-right');
    else if (act === 'add-image') clickSel('[data-add-image]');
    else if (act === 'add-text') clickSel('[data-add-text]');
    else if (act === 'add-fill') clickSel('[data-add-fill]');
    else if (act === 'add-blank') clickSel('[data-add-blank]');
    else if (act === 'add-rect' || act === 'add-ellipse' || act === 'add-line') { setTool(act.slice(4)); addShape(); }
    else if (act === 'dup') clickSel('[data-layer-foot="dup"]');
    else if (act === 'del') clickSel('[data-layer-foot="del"]');
    else if (act === 'forward') clickSel('[data-layer-foot="up"]');
    else if (act === 'backward') clickSel('[data-layer-foot="down"]');
    else if (act === 'reverse-layers') reverseLayers();
    else if (act === 'sel-all') clickSel('[data-sel-all]');
    else if (act === 'sel-none') clickSel('[data-sel-none]');
    else if (act === 'sel-invert') clickSel('[data-sel-invert]');
    else if (act === 'sel-feather') clickSel('[data-sel-feather]');
    else if (act === 'adjustments') openAdjustModal();
    else if (act === 'apply-adjust') applyAdjustments();
    else if (act === 'clear-adjust') {
      const l = requireRaster(), result = l && clearAdjustments(l, 'Clear adjustments');
      if (result) say('Adjustments cleared. ' + result);
    }
    else if (act === 'zoom-fit') { zoomFit = true; applyZoom(); }
    else if (act === 'zoom-100') { zoomFit = false; zoomScale = 1; applyZoom(); }
    else if (act === 'zoom-200') { zoomFit = false; zoomScale = 2; applyZoom(); }
    else if (act === 'hand') setTool('hand');
    else if (act === 'shortcuts') say(shortcuts.text());
    else if (act === 'about') say('Image Editor: layered canvas editing with adjustments, selections, text, shapes and free transform, entirely in your browser. Files never leave this device.');
  };
  bindMenus(menubar, runMenuAction);
  const zoomText = () => (zoomFit ? 'Fit, ' : '') + (shown.scale < 0.1 ? Math.round(shown.scale * 1000) / 10 : Math.round(shown.scale * 100)) + '%';
  syncZoomReadout = () => {
    const pct = host.querySelector('[data-zoom-pct]');
    if (pct) pct.textContent = zoomText();
    const sl = host.querySelector('[data-zoom-slider]');
    if (sl && document.activeElement !== sl) sl.value = String(Math.round(shown.scale * 100));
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
      if (!l) { say('Open an image first.'); return; }
      l.locked = !l.locked;
      finish(l.locked ? 'Lock layer' : 'Unlock layer');
      say(l.locked ? `Locked "${l.name}" in position. Painting still works.` : `Unlocked "${l.name}".`);
    });
    const dupBtn = document.createElement('button');
    dupBtn.type = 'button'; dupBtn.className = 'button button-ghost'; dupBtn.textContent = 'Duplicate layer';
    dupBtn.addEventListener('click', () => clickSel('[data-layer-foot="dup"]'));
    topbar.append(lockBtn, dupBtn);
  }
  const layout = host.querySelector('.editor-layout');
  if (layout) {
    const toolbar = document.createElement('div');
    toolbar.className = 'editor-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', 'Tools');
    host.querySelectorAll('[data-tool]').forEach(btn => toolbar.append(btn));
    const mkTool = (id, label, title) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'button button-ghost'; b.dataset.tool = id;
      b.innerHTML = (id === 'transform' ? icon('transform', 20) : icon('hand', 20)) + `<span class="sr-only">${label.replace(/^[^\w]+/, '')}</span>`; b.title = title; b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => setTool(id));
      return b;
    };
    const tBtn = mkTool('transform', '⇤ Transform', 'Transform: drag corner handles to resize, drag inside to move. Shift turns Keep proportions round while you drag.');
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
  const ZOOMS = [0.05, 0.1, 0.15, 0.2, 0.25, 0.33, ...Array.from({ length: 15 }, (_, i) => 0.5 + i * 0.25)];
  const mini = navPanel.querySelector('[data-minimap]');
  navPanel.querySelector('[data-zoom-slider]').addEventListener('input', e => { zoomFit = false; zoomScale = Number(e.target.value) / 100; applyZoom(); });
  navPanel.querySelectorAll('[data-nav-step]').forEach(btn => btn.addEventListener('click', () => {
    const { scale } = shown;
    const next = btn.dataset.navStep > 0 ? ZOOMS.find(zoom => zoom > scale * 1.001) : ZOOMS.findLast(zoom => zoom < scale * 0.999);
    if (!next) return;
    zoomScale = next;
    zoomFit = false;
    applyZoom();
  }));
  // The document in the size of the minimap. Only what has changed is made smaller again, because that takes time.
  const small = mkCanvas(mini.width, mini.height);
  const drawSmall = (sc, left, top) => {
    const ctx = small.getContext('2d'), whole = wholeDocument(), { x, y, w, h } = outdated, isWhole = w >= doc.w && h >= doc.h;
    const placed = margin => [{ x: left + x * sc - margin, y: top + y * sc - margin }, { x: left + (x + w) * sc + margin, y: top + (y + h) * sc + margin }];
    const area = isWhole ? { x: 0, y: 0, w: small.width, h: small.height } : aroundPoints(placed(1));
    // A little more than the area is read, because smoothing uses the pixels around it. drawSmooth() may halve the picture
    // several times, and with this step the same pixels come together as in the whole document.
    const step = 2 ** Math.max(0, Math.ceil(-Math.log2(sc))), [from, to] = placed(4).map(point => [(point.x - left) / sc / step, (point.y - top) / sc / step]);
    const [fromX, fromY] = from.map(value => Math.floor(value) * step), read = isWhole ? whole : overlap({ x: fromX, y: fromY, w: Math.ceil(to[0]) * step - fromX, h: Math.ceil(to[1]) * step - fromY }, whole);
    clipped(ctx, area, () => {
      ctx.clearRect(area.x, area.y, area.w, area.h);
      if (read) drawSmooth(ctx, composite, read.x, read.y, read.w, read.h, left + read.x * sc, top + read.y * sc, read.w * sc, read.h * sc);
    });
    outdated = null;
  };
  drawMinimap = () => {
    if (!layers.length || !wrap) return;
    const mw = mini.width, mh = mini.height;
    const sc = Math.min(mw / Math.max(1, doc.w), mh / Math.max(1, doc.h));
    const dw = doc.w * sc, dh = doc.h * sc;
    const mx = keptContext(mini);
    mx.fillStyle = '#10130f';
    mx.fillRect(0, 0, mw, mh);
    if (outdated) drawSmall(sc, (mw - dw) / 2, (mh - dh) / 2);
    mx.drawImage(small, 0, 0);
    const wr = wrap.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    const eff = sr.width / doc.w;
    if (sr.width > 0 && eff > 0) {
      const vx = (mw - dw) / 2 + ((wr.left - sr.left) / eff) * sc;
      const vy = (mh - dh) / 2 + ((wr.top - sr.top) / eff) * sc;
      mx.strokeStyle = '#9fe870';
      mx.lineWidth = 1.5;
      mx.strokeRect(vx, vy, Math.max(4, (wr.width / eff) * sc), Math.max(4, (wr.height / eff) * sc));
    }
    syncReadout();
  };
  syncReadout = () => {
    const l = active();
    const bb = l ? boxOf(l) : null;
    navPanel.querySelector('[data-nav-readout]').textContent = l && bb
      ? `${doc.w}×${doc.h} · ${l.name} · X ${Math.round(bb.x)} Y ${Math.round(bb.y)} W ${Math.round(bb.w)} H ${Math.round(bb.h)} · ${zoomText()}`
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
    const cx = (fx * mini.width - (mini.width - dw) / 2) / sc;
    const cy = (fy * mini.height - (mini.height - dh) / 2) / sc;
    wrap.scrollLeft = cx * shown.scale + stage.offsetLeft - wrap.clientWidth / 2;
    wrap.scrollTop = cy * shown.scale + stage.offsetTop - wrap.clientHeight / 2;
  });
  const onWrapScroll = () => requestAnimationFrame(() => { drawMinimap(); syncSuggestion(); });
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
      <div class="create-tabs" role="tablist">${Object.keys(PRESETS).map((t, i) => `<button type="button" role="tab" data-create-tab="${t}" aria-selected="${i === 0}">${t}</button>`).join('')}</div>
      <div class="create-presets" data-create-presets></div>
    </div>
    <div>
      <label>Name <input type="text" data-create-name value="Untitled design"></label>
      <label>Width (px) <input type="number" data-create-w min="1" max="${LONGEST}" step="1" value="1920"></label>
      <label>Height (px) <input type="number" data-create-h min="1" max="${LONGEST}" step="1" value="1080"></label>
      <label><input type="checkbox" data-create-bg checked> Background layer</label>
      <label>Background color <input type="color" data-create-color value="#ffffff"></label>
      <p class="hint">A new image can have up to ${LONGEST} px on each side.</p>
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
  const openCanvasModal = makeDialog(canvasModal, { closer: '[data-canvas-close]', submit: '[data-doc-resize]' }).open;
  let createTab = 'Recommended';
  const renderPresets = () => {
    const grid = dialog.querySelector('[data-create-presets]');
    const wIn = dialog.querySelector('[data-create-w]'), hIn = dialog.querySelector('[data-create-h]');
    showPresets(grid, PRESETS[createTab].map(([name, w, h]) => {
      const glyph = w === h ? '◼' : w > h ? '▭' : '▯';
      const active = Number(wIn.value) === w && Number(hIn.value) === h;
      return `<button type="button" class="create-preset ${active ? 'is-active' : ''}" data-create-preset="${w}x${h}"><span class="preset-glyph">${glyph}</span><strong>${name}</strong><small>${w} × ${h} px</small></button>`;
    }).join(''));
    grid.querySelectorAll('[data-create-preset]').forEach(btn => btn.addEventListener('click', () => {
      const [w, h] = btn.dataset.createPreset.split('x').map(Number);
      wIn.value = String(w); hIn.value = String(h);
      renderPresets(); updateCreateSummary();
    }));
  };
  const createSides = ['w', 'h'].map(side => dialog.querySelector(`[data-create-${side}]`));
  const updateCreateSummary = () => {
    const [w, h] = createSides.map(input => input.value);
    dialog.querySelector('[data-create-summary]').textContent = `${w} × ${h} px`;
  };
  const createDialog = makeDialog(dialog, { closer: '[data-create-close]', first: '[data-create-name]', submit: '[data-create-go]' });
  const openCreateDialog = () => { renderPresets(); updateCreateSummary(); createDialog.open(); };
  $('[data-start-open]')?.addEventListener('click', () => $('[data-open]')?.click());
  $('[data-start-create]')?.addEventListener('click', openCreateDialog);
  const closeCreateDialog = createDialog.close;
  dialog.querySelectorAll('[data-create-tab]').forEach(btn => btn.addEventListener('click', () => {
    createTab = btn.dataset.createTab;
    dialog.querySelectorAll('[data-create-tab]').forEach(b => b.setAttribute('aria-selected', String(b === btn)));
    renderPresets();
  }));
  dialog.querySelector('[data-create-w]').addEventListener('input', () => { renderPresets(); updateCreateSummary(); });
  dialog.querySelector('[data-create-h]').addEventListener('input', () => { renderPresets(); updateCreateSummary(); });
  dialog.querySelector('[data-create-go]').addEventListener('click', () => {
    const asked = createSides.map(input => Math.round(Number(input.value))), missing = createSides[asked.findIndex(side => !(side >= 1))];
    if (missing) {
      const what = `Type a width and a height from 1 to ${LONGEST} pixels.`;
      dialog.querySelector('[data-create-summary]').textContent = what;
      say(what);
      missing.focus();
      return;
    }
    const [w, h] = asked.map(side => Math.min(LONGEST, side));
    const name = dialog.querySelector('[data-create-name]').value.trim() || 'Untitled design';
    const useBg = dialog.querySelector('[data-create-bg]').checked;
    const color = dialog.querySelector('[data-create-color]').value;
    autosave.startNew();
    const canvas = mkCanvas(w, h);
    if (useBg) { const x = canvas.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, w, h); }
    setTool('move');
    startProject('New image', { w, h }, [rasterLayer(name, canvas)]);
    closeCreateDialog();
    say(`Created "${name}" — ${w}×${h}px.${w < asked[0] || h < asked[1] ? ` ${asked.join('×')} was asked for, but a side can have at most ${LONGEST} pixels.` : ''}`);
  });
  const resizeBrush = step => {
    const slider = host.querySelector('[data-brush-size]');
    if (!slider) return;
    slider.value = String(Number(slider.value) + step * slider.max / 80);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const shortcuts = bindShortcuts(host, [
    { keys: 'V', label: 'Move', run: () => setTool('move') },
    { keys: 'H', label: 'Hand', run: () => setTool('hand') },
    { keys: 'B', label: 'Brush', run: () => setTool('brush') },
    { keys: 'E', label: 'Eraser', run: () => setTool('eraser') },
    { keys: 'M', label: 'Crop', run: () => setTool('crop') },
    { keys: 'T', label: 'Text', run: () => setTool('text') },
    { keys: 'G', label: 'Shape', run: () => setTool('rect') },
    { keys: 'I', label: 'Picker', run: () => setTool('eyedropper') },
    { keys: 'W', label: 'Wand', run: () => setTool('wand') },
    { keys: 'L', label: 'Lasso', run: () => setTool('lasso') },
    { keys: '[', label: 'Smaller brush', run: () => resizeBrush(-4) },
    { keys: ']', label: 'Larger brush', run: () => resizeBrush(4) },
    ...undoKeys(undo, redo, { inFields: true }),
    { keys: 'Enter', label: 'Apply the crop', when: () => cropRect && !gesture, typing: control => control.matches('[data-tool="crop"]'), run: () => clickSel('[data-apply-crop]') },
    { keys: 'Escape', label: 'Cancel a drag or a crop', when: () => gesture || cropRect, typing: control => control.matches('[data-frame]'), run: () => { if (dropGesture()) say('Cancelled.'); else { cancelCrop(); say('Crop cancelled.'); } } },
    { keys: 'Ctrl+D', label: 'Deselect', run: () => clickSel('[data-sel-none]') },
    { keys: ['Delete', 'Backspace'], label: 'Clear inside the selection', when: () => selection, run: () => clickSel('[data-sel-delete]') },
  ]);
  // Keeps only the part of a layer inside a rectangle.
  const cutLayer = (l, rect) => {
    const seen = seenOf(l), part = overlap(seen, rect) || { x: rect.x, y: rect.y, w: 1, h: 1 };
    if (part.w === seen.w && part.h === seen.h) return;
    // A blur depends on the pixels beyond the cut, and the adjustments of a selected part on their place. Both become pixels.
    const settled = l.filter.blur || l.filterMask;
    const canvas = drawn(part.w, part.h, ctx => { ctx.translate(-part.x, -part.y); if (settled) renderLayerInto(ctx, l); else ctx.drawImage(l.canvas, l.x, l.y); });
    Object.assign(l, { canvas, x: part.x, y: part.y }, settled && { filter: DEFAULT_FILTER(), filterMask: null });
  };
  $('[data-cancel-crop]').addEventListener('click', () => { cancelCrop(); say('Crop cancelled.'); });
  $('[data-apply-crop]').addEventListener('click', () => {
    if (!cropRect) return;
    const { x, y, w, h } = cropRect, places = Boolean(x || y || w !== doc.w || h !== doc.h);
    for (const l of layers) {
      if (l.kind === 'raster') cutLayer(l, cropRect);
      placeLayer(l, l, -x, -y);
    }
    showNewSize({ w, h }, null, 'Crop document', places);
    say(`Document cropped to ${doc.w}×${doc.h}.${sourceNote()}`);
  });
  // Ends a crop, a turn or a new size. `places` is false when everything has stayed where it was.
  const showNewSize = (size, mask, label, places = true) => {
    const before = [grid, cloneSource, choosing];
    doc = size;
    newShape = marquee = null;
    selection = mask && boundsOf(mask).outline ? { mask } : null;
    cropRect = null;
    if (places) { grid++; setSource(null); }
    syncCrop();
    syncDocInputs();
    render();
    if (finish(label) || !places) return;
    // Without a step, as for a turned picture that looks the same, the stored state still has the old number.
    [grid, cloneSource, choosing] = before;
    syncSource();
    showStage();
  };
  $('[data-doc-resize]').addEventListener('click', () => {
    if (!layers.length) { say('Open an image first.'); return; }
    const wanted = (input, now) => input.value.trim() && Number.isFinite(Number(input.value)) ? Math.round(Number(input.value)) : now;
    const asked = { w: wanted($('[data-doc-width]'), doc.w), h: wanted($('[data-doc-height]'), doc.h) }, most = { w: longestSide(doc.w), h: longestSide(doc.h) };
    const stays = reason => { syncDocInputs(); say(`The document stays at ${doc.w}×${doc.h}. ${reason}`); };
    if (asked.w < 1 || asked.h < 1) { stays('Width and height need at least 1 pixel.'); return; }
    const size = { w: Math.min(asked.w, most.w), h: Math.min(asked.h, most.h) }, overWide = size.w < asked.w, overHigh = size.h < asked.h;
    const limit = overWide && overHigh && most.w !== most.h ? `the width can be at most ${most.w} and the height at most ${most.h} pixels`
      : most.w === most.h ? `a side can have at most ${most.w} pixels` : `the ${overWide ? `width can be at most ${most.w}` : `height can be at most ${most.h}`} pixels`;
    const reduced = overWide || overHigh ? `${asked.w}×${asked.h} was asked for, but ${limit} here.` : '';
    if (size.w === doc.w && size.h === doc.h) { if (reduced) stays(reduced); else syncDocInputs(); return; }
    // The same limit as for a photo that is opened
    if (size.w * size.h > Math.max(mostPixels(), doc.w * doc.h)) { stays(`${size.w}×${size.h} has more pixels than this browser can edit.`); return; }
    const sx = size.w / doc.w, sy = size.h / doc.h, notes = [reduced], hadSelection = Boolean(selection);
    for (const l of layers) {
      if (l.kind !== 'raster') { shiftVectors(l, 0, 0, sx, sy); continue; }
      const seen = seenOf(l);
      if (tooLarge(seen.w * Math.max(1, sx), seen.h * Math.max(1, sy))) {
        cutLayer(l, wholeDocument());
        notes.push(`“${l.name}” was cut to the picture, because it would become too large.`);
      }
      // A blur has its strength in pixels, so it has to be a part of the picture that is scaled.
      if (l.filter.blur || l.filterMask) bakeFilterInto(l);
      const x = Math.round(l.x * sx), y = Math.round(l.y * sy);
      const w = Math.max(1, Math.round((l.x + l.canvas.width) * sx) - x), h = Math.max(1, Math.round((l.y + l.canvas.height) * sy) - y);
      Object.assign(l, { canvas: scaled(l.canvas, w, h), x, y });
    }
    showNewSize(size, selection && scaled(selection.mask, size.w, size.h), 'Resize document');
    if (hadSelection && !selection) notes.push('The selection became too small to be seen, so nothing is selected now.');
    say([`Document resized to ${doc.w}×${doc.h}.`, ...notes].filter(Boolean).join(' ') + sourceNote());
  });
  $('[data-flatten]').addEventListener('click', () => {
    if (layers.length < 2) { say('Nothing to flatten yet.'); return; }
    const c = mkCanvas(doc.w, doc.h);
    c.getContext('2d').drawImage(composite, 0, 0);
    layers = [rasterLayer('Flattened', c)];
    activeId = layers[0].id;
    selection = null;
    render();
    finish('Flatten');
    say('Layers flattened into one.');
  });
  // Choosing the color that the field already shows sends no input event, only the click that opens the colors.
  for (const type of ['input', 'click']) $('[data-text-color]').addEventListener(type, () => { textColorChosen = true; });
  $('[data-add-text]').addEventListener('click', () => {
    if (!layers.length) { say('Open an image first.'); return; }
    const str = $('[data-text-value]').value.trim() || 'Text';
    insertLayers([colorText(textLayer(str))], 'Add text layer');
    say('Text layer added. Edit it in the layer properties, drag with Move.');
  });
  $('[data-add-fill]').addEventListener('click', () => {
    if (!layers.length) { say('Open an image first.'); return; }
    const c = mkCanvas(doc.w, doc.h);
    c.getContext('2d').fillStyle = $('[data-fill-color]').value;
    c.getContext('2d').fillRect(0, 0, doc.w, doc.h);
    insertLayers([rasterLayer('Color fill', c)], 'Add fill layer');
  });
  $('[data-add-blank]').addEventListener('click', () => {
    if (!layers.length) { say('Open an image first.'); return; }
    insertLayers([blankRaster('Layer ' + (layers.length + 1))], 'Add blank layer');
  });
  $('[data-add-image]').addEventListener('click', () => $('[data-add-image-file]').click());
  // A large photo takes seconds to open. What is done meanwhile must not be lost or split in two.
  const strokeEnd = async () => { while (stage.hasPointerCapture(pointer)) await new Promise(resolve => setTimeout(resolve, 50)); };
  const nameOf = file => file.name.replace(/\.[^.]+$/, '');
  // The picture on a canvas, in full size if this browser can work with it. Otherwise it is made smaller.
  const canvasFor = bitmap => {
    const { width, height } = bitmap;
    for (let most = mostPixels(); most > 1e6; most /= 2) {
      const scale = Math.min(1, 16384 / Math.max(width, height), Math.sqrt(most / (width * height)));
      const c = mkCanvas(width * scale, height * scale), ctx = c.getContext('2d');
      if (!canvasWorks(c)) { release(c); continue; }
      drawSmooth(ctx, bitmap, 0, 0, c.width, c.height);
      return c;
    }
    return null;
  };
  const showBitmap = (bitmap, file) => {
    const { width, height } = bitmap, note = pictureNote(bitmap), c = canvasFor(bitmap);
    bitmap.close?.();
    if (!c) return `${file.name} is too large to edit in this browser.`;
    openedNotes = [(c.width < width || c.height < height) && `${file.name} was reduced from ${width}×${height} to ${c.width}×${c.height}, because larger pictures need too much memory here.`, note].filter(Boolean);
    autosave.startNew();
    startProject('Open image', { w: c.width, h: c.height }, [rasterLayer(nameOf(file), c)]);
    say([c.width === width && c.height === height ? `Loaded ${doc.w}×${doc.h}px.` : `Loaded ${doc.w}×${doc.h}px, reduced from ${width}×${height}px, because larger pictures need too much memory here.`, 'Pick a tool in the toolbar, and a layer in the Layers panel.', note].filter(Boolean).join(' '));
    autosave.flush();
    return '';
  };
  const isPsd = file => /\.psd$/i.test(file.name) || (file.type || '').includes('photoshop');
  const openPsd = async file => {
    // Reading a large file blocks the page, so the message has to be drawn first.
    if (file.size > 4e6) await new Promise(resolve => setTimeout(resolve, 50));
    return { psd: await readPsdFile(await file.arrayBuffer()) };
  };
  const psdLayers = (psd, dx = 0, dy = 0) => psd.layers.map(({ name, left, top, width, height, data, opacity, blend, visible }) => {
    const c = mkCanvas(width, height);
    if (!canvasWorks(c)) throw new Error('too large');
    if (width && height) c.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
    return rasterLayer(name, c, { x: left + dx, y: top + dy, opacity, blend, visible });
  });
  const showPsd = psd => {
    const notes = psdNotes(psd);
    if (!psd.layers.length) return notes.join(' ');
    try {
      if (!canvasWorks(mkCanvas(psd.width, psd.height))) throw new Error('too large');
      const imported = psdLayers(psd);
      autosave.startNew();
      startProject('Open PSD', { w: psd.width, h: psd.height }, imported);
      openedNotes = notes;
      say([`Loaded PSD ${doc.w}×${doc.h}px with ${layers.length} layer${layers.length === 1 ? '' : 's'}.`, ...notes].join(' '));
      autosave.flush();
      return '';
    } catch { return 'This PSD is too large to edit in this browser.'; }
  };
  const openFile = fileOpener(async file => {
    const opened = await (isPsd(file) ? openPsd(file) : pictureOf(file));
    await strokeEnd();
    return opened;
  }, say);
  // What the user can have worked on. Each change is a new step of the history, with a state of its own.
  const work = () => [history.state, cropRect];
  let opens = 0, opening = null, openedNotes = []; // openedNotes: what has to be known about the picture that was opened last
  // Opens a file in place of the document. Returns { file } and { problem }, a sentence when that failed, and { other: true }
  // when the user has opened or begun something else in the meantime. `other` without a problem: the file was not wanted any more.
  const loadFile = file => opening = (async () => {
    const own = ++opens;
    autosave.interrupt();
    const before = work(), changed = () => work().some((value, i) => value !== before[i]);
    const opened = await openFile(file);
    if (!opened && own !== opens) return { file, other: true };
    if (opened && changed()) {
      opened.close?.();
      autosave.keepWork();
      return { file, other: true, late: true, problem: `${file.name} was not opened, because you changed the picture in the meantime. Open it again to replace the picture.` };
    }
    const problem = opened ? opened.psd ? showPsd(opened.psd) : showBitmap(opened, file) : status.textContent, other = !opened && changed();
    if (!problem) return { file };
    await autosave.resume();
    return own === opens ? { file, problem, other } : { file, problem, other: true };
  })();
  // An SVG drawing is a text. Where its encoding is not clear, another answer opens it again.
  const openChosen = async file => {
    const own = opens + 1, { problem } = await loadFile(file);
    if (own !== opens) return;
    if (problem) say(problem);
    showEncodings($('[data-encodings]'), [file], ([file]) => openChosen(file));
  };
  onFiles($('[data-open]'), ([file]) => openChosen(file));
  const listOf = files => files.map(file => file.name).join(', ');
  const leftOut = (files, done) => `${listOf(files)} ${files.length === 1 ? 'was' : 'were'} not ${done}, because another picture was opened in the meantime.`;
  // Of several files each problem says which one it is about.
  const about = (file, text, several) => !several || text.includes(file.name) ? text : `${file.name}: ${text}`;
  // Adds pictures to the open document as layers of their own, in one step. `problems` are those of files before them.
  const addPictures = async (files, problems = [], several = files.length > 1) => {
    const project = projects;
    say(`Opening ${listOf(files)}…`);
    const opened = [];
    for (const file of files) {
      try { opened.push({ file, ...(isPsd(file) ? await openPsd(file) : { bitmap: await pictureOf(file) }) }); } catch (error) { problems.push(about(file, reasonOf(error), several)); }
    }
    await strokeEnd();
    const done = () => opened.forEach(({ bitmap }) => bitmap?.close?.());
    if (project !== projects) {
      done();
      if (host.isConnected) say([leftOut(files, 'added'), ...problems].join(' '));
      return;
    }
    const added = [], names = [];
    for (const { file, psd, bitmap } of opened) {
      try {
        if (psd) {
          const notes = psdNotes(psd), found = psdLayers(psd, Math.round((doc.w - psd.width) / 2), Math.round((doc.h - psd.height) / 2));
          if (notes.length) problems.push(about(file, notes.join(' '), several));
          if (found.length) names.push(file);
          added.push(...found);
          continue;
        }
        // In the middle, and small enough to be seen as a whole
        const scale = Math.min(1, doc.w / bitmap.width, doc.h / bitmap.height), c = scaled(bitmap, bitmap.width * scale, bitmap.height * scale);
        added.push(rasterLayer(nameOf(file), c, { x: Math.round((doc.w - c.width) / 2), y: Math.round((doc.h - c.height) / 2) }));
        names.push(file);
        if (scale < 1) problems.push(`${file.name} was reduced from ${bitmap.width}×${bitmap.height} to ${c.width}×${c.height} to fit into the picture.`);
        if (pictureNote(bitmap)) problems.push(about(file, pictureNote(bitmap), several));
      } catch { problems.push(`${file.name} is too large to edit in this browser.`); }
    }
    done();
    if (added.length) insertLayers(added, added.length === 1 ? 'Add image layer' : 'Add image layers');
    say([added.length && `Added ${listOf(names)} as ${added.length === 1 ? 'a layer' : `${added.length} layers`}.`, ...problems].filter(Boolean).join(' '));
  };
  // Without an open document the first picture becomes one, and the others become its layers.
  const takeFiles = async given => {
    const rest = [...given], several = rest.length > 1, problems = [];
    let loaded = '';
    while (rest.length && !layers.length) {
      const file = rest.shift(), { problem, other, late } = await loadFile(file), failed = problem && !late;
      if (!host.isConnected) return;
      if (failed) problems.push(about(file, problem, several));
      if (other) {
        // The other picture may still be on its way. Its message comes first.
        let found = null;
        for (let last = null; last !== opening;) { last = opening; found = await last; }
        if (!host.isConnected) return;
        const left = failed ? rest : [file, ...rest];
        if (layers.length) { say([failed ? '' : status.textContent, ...problems, left.length && leftOut(left, 'opened')].filter(Boolean).join(' ')); return; }
        // It could not be opened, so its place is still free for these files.
        if (found.file !== file) problems.push(about(found.file, status.textContent, true));
        rest.splice(0, rest.length, ...left);
        continue;
      }
      if (!problem) { loaded = status.textContent; if (rest.length) problems.push(...openedNotes.map(note => about(file, note, several))); }
    }
    if (rest.length) await addPictures(rest, problems, several);
    else if (problems.length) say([loaded, ...problems].filter(Boolean).join(' '));
  };
  onFiles($('[data-add-image-file]'), takeFiles);
  // Files that are dropped on the editor or pasted stay here. Otherwise the app opens them in a tool of their own.
  host.addEventListener('dragover', event => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); });
  host.addEventListener('drop', event => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    event.stopPropagation();
    takeFiles(event.dataTransfer.files);
  });
  const onPaste = event => {
    const files = event.clipboardData?.files, { target } = event;
    if (!files?.length || !host.isConnected || !(host.contains(target) || target.contains(host))) return;
    // Text with a picture of it, such as cells of a table, belongs into a text field.
    if (target.closest?.('input, textarea') && event.clipboardData.getData('text')) return;
    event.preventDefault();
    takeFiles(files);
  };
  document.addEventListener('paste', onPaste, true); // before the app's own listener
  // A layer as pixels for a file with layers, also what lies outside of the document. When that is too large, only the part
  // inside is left, and `cut` is true.
  const layerPixels = l => {
    const all = l.kind === 'raster' ? seenOf(l) : reachOf(l), inside = overlap(all, wholeDocument());
    const read = (c, area) => {
      const ctx = c.getContext('2d');
      ctx.translate(-area.x, -area.y);
      if (l.kind === 'raster') renderLayerInto(ctx, l); else drawVectorInto(ctx, l);
      const pixels = trimPixels(bytesAt(c, wholeOf(c)), area.x, area.y);
      release(c);
      return pixels;
    };
    const c = canvasIn(all);
    if (c) try { return read(c, all); } catch { release(c); /* not enough memory */ }
    return { ...(inside ? read(mkCanvas(inside.w, inside.h), inside) : { left: 0, top: 0, width: 0, height: 0 }), cut: true };
  };
  const qualityInput = $('[data-quality]');
  qualityInput.addEventListener('input', () => { $('[data-quality-value]').textContent = qualityInput.value; });
  $('[data-format]').addEventListener('change', event => { $('[data-export-background]').hidden = event.target.value !== 'image/jpeg'; });
  $('[data-export]').addEventListener('click', async () => {
    if (!layers.length) { say('Open an image first.'); return; }
    // A layer name that was just typed counts too, also when the button does not take the focus.
    if (document.activeElement?.matches('[data-layer-name]')) document.activeElement.blur();
    const format = $('[data-format]').value, before = offer.changes;
    let blob = null;
    let fileName = 'edited-image.png';
    const notes = [];
    let size = { width: doc.w, height: doc.h };
    if (format === 'psd') {
      try {
        const bytes = await writePsdFile({
          width: doc.w, height: doc.h, merged: bytesAt(composite, wholeDocument()),
          layers: layers.map(l => {
            const { cut, ...pixels } = layerPixels(l);
            if (cut) notes.push(`“${l.name}” is too large to be exported as a whole, so its part outside of the picture was left out.`);
            return { ...pixels, name: l.name, opacity: l.opacity, blend: l.blend, visible: l.visible };
          }),
        });
        blob = new Blob([bytes], { type: 'image/vnd.adobe.photoshop' });
        fileName = 'edited-image.psd';
      } catch (error) { say(loadProblem(error) || 'PSD export failed in this browser.'); return; }
    } else {
      const type = { 'image/png': 'PNG', 'image/jpeg': 'JPEG', 'image/webp': 'WebP' }[format];
      if (type === 'JPEG' && !isOpaque(bytesAt(composite, wholeDocument()).data)) notes.push('Transparent parts have the background color.');
      size = sizeInFile(doc.w, doc.h, type);
      if (size.width < doc.w || size.height < doc.h) notes.push(`The picture was reduced from ${doc.w}×${doc.h}, because a side can have at most 16383 pixels in this format.`);
      try { blob = await imageBlob(composite, type, Number(qualityInput.value), $('[data-export-background] input').value); }
      catch (error) { say('Export failed: ' + reasonOf(error)); return; }
      const ext = format.split('/')[1].replace('jpeg', 'jpg');
      fileName = 'edited-image.' + ext;
    }
    if (!blob) { say('Export failed in this browser.'); return; }
    if (before !== offer.changes) { say('The picture was changed while the file was being made. Export it again.'); return; }
    offer.show(blob, fileName);
    say([`Exported ${size.width}×${size.height} ${format === 'psd' ? 'PSD' : fileName.split('.').pop().toUpperCase()}.`, ...notes].join(' '));
  });
  const doReset = () => {
    if (!original) { say('Open an image first.'); return; }
    showState(original);
    const changed = finish('Reset to opened image');
    if (!changed) grid = history.state.grid; // as after four quarter turns
    say((changed ? 'Reset to the opened image. Undo brings your work back.' : 'Nothing has changed since the image was opened.') + sourceNote());
  };
  const observer = new ResizeObserver(() => applyZoom());
  observer.observe($('[data-stage-wrap]'));
  window.addEventListener('resize', applyZoom); // The panel does not grow by itself when the window becomes taller.
  syncDocInputs();
  render();
  syncPanels();
  say('Open an image, drop one onto the canvas, or paste one.');
  autosave.restore();
  return () => { autosave.close(); openFile.close(); projects++; document.removeEventListener('paste', onPaste, true); cancelAnimationFrame(minimapFrame); observer.disconnect(); window.removeEventListener('resize', applyZoom); shortcuts.dispose(); links.clear(); wrap.removeEventListener('scroll', onWrapScroll); };
}
