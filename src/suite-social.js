// Social Studio: one design, every platform, in the house editor chrome.
// Load a subject image, style a solid, gradient, or patterned background,
// place draggable headline text with safe-area guides, align and weight
// headlines, zoom and pan the preview, and export the current platform size
// or all of them as a ZIP. Includes the caption and hashtag kit with
// per-platform counters. Undo history covers design edits.
import { icon } from './icons.js';
import { packageFiles } from './tools/files.js';
import { imageBlob } from './shared/canvas.js';
import { makeAutosaver, autosaveBlobPut, autosaveBlobGet } from './autosave.js';
const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const dl = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; return a; };
const PRESETS = [
  ['Instagram post', 1080, 1080], ['Instagram story', 1080, 1920], ['X post', 1600, 900],
  ['X header', 1500, 500], ['LinkedIn post', 1200, 627], ['LinkedIn banner', 1584, 396],
  ['YouTube thumbnail', 1280, 720], ['YouTube banner', 2560, 1440], ['OG image', 1200, 630],
  ['Profile picture', 512, 512],
];
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'social-design';
const MENUS = [
  ['File', [['New design…', 'create'], ['Open subject image…', 'open'], ['Export this size (PNG)', 'exp-current'], ['Export all sizes (ZIP)', 'exp-all']]],
  ['Edit', [['Undo', 'undo'], ['Redo', 'redo'], ['Add headline', 'add-text'], ['Duplicate headline', 'dup-text'], ['Delete headline', 'del-text']]],
  ['Design', PRESETS.map(([n, w, h], i) => [`${n} · ${w}×${h}`, 'preset:' + i])],
  ['View', [['Zoom fit', 'zoom-fit'], ['Zoom 100%', 'zoom-100'], ['Hand tool', 'tool:hand'], ['Toggle safe-area guides', 'guides']]],
  ['Help', [['Keyboard shortcuts', 'shortcuts'], ['About Social Studio', 'about']]],
];

export function mountSocialStudio(host) {
  host.innerHTML = `<div class="widget-panel social-studio social-editor">
    <div class="editor-menubar" data-menubar>
      ${MENUS.map(([name, items]) => `<div class="menu"><button type="button" data-menu="${name}" aria-haspopup="true">${name}</button><div class="menu-list" hidden>${items.map(([label, act]) => `<button type="button" data-menu-action="${act}">${label}</button>`).join('')}</div></div>`).join('')}
      <span class="spacer"></span>
      <button type="button" class="button primary-button" data-export-current>Export this size</button>
    </div>
    <div class="editor-contextbar" data-contextbar>
      <span class="muted" data-design-summary></span>
      <button type="button" class="button secondary-button" data-undo-btn>Undo</button>
      <button type="button" class="button secondary-button" data-redo-btn>Redo</button>
      <label style="margin:0">Zoom <input type="range" min="25" max="300" value="100" data-zoom-slider aria-label="Preview zoom"> <span data-zoom-pct>Fit</span></label>
      <button type="button" class="button secondary-button" data-zoom-fit>Fit</button>
    </div>
    <p role="status">Open a subject image or design on the gradient alone.</p>
    <div class="social-studio-layout">
      <div class="editor-toolbar social-toolbar" role="toolbar" aria-label="Design tools">
        <button type="button" class="button button-ghost" data-social-tool="select" aria-pressed="true" title="Select and drag headlines (V)">${icon('cursor', 20)}<span class="sr-only">Select</span></button>
        <button type="button" class="button button-ghost" data-social-tool="hand" aria-pressed="false" title="Hand tool: drag to pan (H)">${icon('hand', 20)}<span class="sr-only">Hand</span></button>
        <button type="button" class="button button-ghost" data-social-tool="text" aria-pressed="false" title="Text tool: click the preview to place the selected headline (T)">${icon('text', 20)}<span class="sr-only">Text</span></button>
        <button type="button" class="button button-ghost" data-social-tool="design" aria-pressed="false" title="Platform, fit, and effects">${icon('layout', 20)}<span class="sr-only">Design</span></button>
        <button type="button" class="button button-ghost" data-social-tool="background" aria-pressed="false" title="Background color, gradient, pattern">${icon('background', 20)}<span class="sr-only">Background</span></button>
        <button type="button" class="button button-ghost" data-social-tool="textfx" aria-pressed="false" title="Headline alignment and weight">${icon('textfx', 20)}<span class="sr-only">Text fx</span></button>
        <button type="button" class="button button-ghost" data-social-tool="caption" aria-pressed="false" title="Caption and hashtag kit">${icon('caption', 20)}<span class="sr-only">Caption</span></button>
      </div>
      <div class="social-center-col">
        <div class="stage-scroll" data-stage-wrap><canvas data-stage width="720" height="720" aria-label="Social design preview"></canvas></div>
        <p class="muted">Drag the selected headline on the preview to position it. Drop an image file on the preview to load it as the subject.</p>
        <div class="widget-controls">
          <label>Subject image <input type="file" accept="image/*" data-subject></label>
          <button type="button" class="button secondary-button" data-create-open>New design…</button>
          <span data-export-link></span>
        </div>
      </div>
      <aside class="social-inspector">
        <div class="social-panel">
          <h4>Design</h4>
          <div data-opt-social="design" data-opt-group>
            <div class="widget-controls">
              <label>Platform <select data-preset>${PRESETS.map(([n, w, h], i) => `<option value="${i}">${n} · ${w}×${h}</option>`).join('')}</select></label>
              <label>Subject fit <select data-fit><option value="cover">Cover (fill, crop)</option><option value="contain">Contain (whole subject)</option></select></label>
              <label>Circle crop <input type="checkbox" data-circle></label>
              <label>Safe-area guides <input type="checkbox" checked data-guides></label>
              <label>Vignette <input type="range" min="0" max="100" value="0" data-vignette></label>
            </div>
          </div>
        </div>
        <div class="social-panel">
          <h4>Background</h4>
          <div data-opt-social="background" data-opt-group>
            <div class="widget-controls">
              <label>Mode <select data-bg-mode><option value="gradient">Gradient</option><option value="solid">Solid</option><option value="pattern">Pattern</option><option value="none">None (transparent)</option></select></label>
              <label>From <input type="color" value="#1d4ed8" data-bg-a></label>
              <label>To <input type="color" value="#7c3aed" data-bg-b></label>
              <label>Pattern <select data-pattern><option value="dots">Dots</option><option value="stripes">Diagonal stripes</option><option value="grid">Grid</option></select></label>
            </div>
          </div>
        </div>
        <div class="social-panel">
          <h4>Headlines</h4>
          <div data-opt-social="textfx" data-opt-group>
            <div class="widget-controls" style="margin-bottom:8px">
              <span role="group" aria-label="Headline alignment">
                <button type="button" class="button secondary-button" data-text-align="left">Left</button>
                <button type="button" class="button secondary-button" data-text-align="center">Center</button>
                <button type="button" class="button secondary-button" data-text-align="right">Right</button>
              </span>
              <label>Weight <select data-text-weight aria-label="Selected headline weight"><option value="400">Regular</option><option value="600">Semibold</option><option value="800">Bold</option><option value="900">Black</option></select></label>
            </div>
          </div>
          <p class="muted">Click a headline row to select it; drag it on the preview to move it.</p>
          <div data-text-list></div>
          <button type="button" class="button secondary-button" data-add-text>Add headline</button>
        </div>
        <div class="social-panel">
          <h4>Caption kit</h4>
          <div data-opt-social="caption" data-opt-group>
            <div class="widget-controls">
              <label>Caption <textarea rows="3" data-caption placeholder="Write a caption…"></textarea></label>
              <label>Hashtags <input type="text" data-hashtags placeholder="#design, #launch"></label>
              <button type="button" class="button secondary-button" data-copy-caption>Copy caption + hashtags</button>
            </div>
            <p class="muted" data-caption-counts></p>
          </div>
        </div>
        <div class="social-panel">
          <h4>Export</h4>
          <p class="muted" data-export-name>Current file: —</p>
          <div class="widget-controls">
            <button type="button" class="button primary-button" data-exp-current>Export this size (PNG)</button>
            <button type="button" class="button secondary-button" data-exp-all>Export all platform sizes (ZIP)</button>
          </div>
        </div>
      </aside>
    </div>
    <div class="create-backdrop" data-create-backdrop hidden>
      <div class="create-dialog" role="dialog" aria-modal="true" aria-label="New design">
        <h3>New design</h3>
        <p class="muted">Pick a platform size, background, and opening headline. The subject image stays loaded.</p>
        <div class="widget-controls">
          <label>Design name <input type="text" data-create-name placeholder="launch-announcement"></label>
          <label>Platform <select data-create-preset>${PRESETS.map(([n, w, h], i) => `<option value="${i}">${n} · ${w}×${h}</option>`).join('')}</select></label>
          <label>Background <select data-create-bg><option value="gradient">Gradient</option><option value="solid">Solid</option><option value="pattern">Pattern</option></select></label>
          <label>Headline <input type="text" data-create-headline placeholder="Big launch day"></label>
        </div>
        <div class="create-actions">
          <button type="button" class="button secondary-button" data-create-open-subject>Open subject instead</button>
          <button type="button" class="button ghost-button" data-create-cancel>Cancel</button>
          <button type="button" class="button primary-button" data-create-go>Create design</button>
        </div>
      </div>
    </div>
  </div>
  <style>
    .social-editor { font-size: 14px; }
    .social-editor .social-panel { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
    .social-editor [data-opt-social="background"] label { flex: 1 1 42%; }
    .social-editor [data-opt-social="background"] input[type="color"] { width: 100%; }
    .social-editor .social-studio-layout { display: grid; grid-template-columns: 84px 320px minmax(0, 1fr); gap: 12px; align-items: start; }
    .social-editor .social-toolbar { display: flex; flex-direction: column; gap: 2px; position: sticky; top: 8px; }
    .social-editor .social-toolbar button { width: 100%; font-size: 11px; padding: 6px 2px; }
    .social-editor .social-center-col { min-width: 0; grid-column: 3; grid-row: 1; }
    .social-editor .social-inspector { grid-column: 2; grid-row: 1; }
    .social-editor .stage-scroll { overflow: auto; max-height: 560px; background: var(--rail); border-radius: 8px; padding: 10px; display: grid; place-items: center; }
    .social-editor [data-stage] { max-width: none; border-radius: 6px; box-shadow: 0 2px 14px rgba(0,0,0,.35); cursor: grab; touch-action: none; }
    .social-editor [data-stage].panning { cursor: grabbing; }
    .social-editor .social-inspector { display: flex; flex-direction: column; gap: 12px; }
    .social-editor .create-backdrop { position: fixed; inset: 0; background: rgba(8,10,16,.72); display: grid; place-items: center; z-index: 120; }
    .social-editor .create-backdrop[hidden] { display: none; }
    .social-editor .create-dialog { background: var(--panel); border-radius: 12px; padding: 22px; width: min(560px, calc(100vw - 32px)); }
    .social-editor .create-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 16px; flex-wrap: wrap; }
    .social-studio .editor-menubar { display: flex; gap: 2px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; position: relative; z-index: 30; }
    .social-studio .menu { position: relative; }
    .social-studio .menu > button { background: none; border: 0; color: inherit; padding: 6px 10px; border-radius: 6px; cursor: pointer; font: inherit; }
    .social-studio .menu > button:hover { background: var(--rail); }
    .social-studio .menu-list { position: absolute; top: calc(100% + 2px); left: 0; min-width: 230px; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; box-shadow: 0 10px 30px rgba(0,0,0,.4); padding: 4px; z-index: 60; }
    .social-studio .menu-list button { display: block; width: 100%; text-align: left; background: none; border: 0; color: inherit; padding: 7px 10px; border-radius: 6px; cursor: pointer; font: inherit; }
    .social-studio .menu-list button:hover { background: var(--rail); }
    .social-studio .editor-contextbar { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 6px 10px; border: 1px solid var(--border); border-radius: 8px; margin-bottom: 10px; }
    .social-studio .spacer { flex: 1; }
    @media (max-width: 900px) { .social-editor .social-studio-layout { grid-template-columns: 1fr; } .social-editor .social-center-col, .social-editor .social-inspector { grid-column: auto; } .social-editor .social-toolbar { flex-direction: row; flex-wrap: wrap; position: static; } }
  </style>`;
  const $ = (s, r = host) => r.querySelector(s);
  const $$ = (s, r = host) => [...r.querySelectorAll(s)];
  const stage = $('[data-stage]'), wrap = $('[data-stage-wrap]'), status = $('[role=status]');
  const setStatus = t => { status.textContent = t; };
  let subject = null, subjectName = '', designName = '';
  let texts = [{ str: 'Big launch day', x: 0.5, y: 0.82, size: 0.07, color: '#ffffff', align: 'center', weight: '800' }];
  let selectedText = 0, tool = 'select', zoomFactor = 1;
  let undoStack = [], redoStack = [];
  const snapshot = () => JSON.stringify({
    subjectName, designName, texts, selectedText,
    preset: +$('[data-preset]').value, fit: $('[data-fit]').value, circle: $('[data-circle]').checked,
    guides: $('[data-guides]').checked, vignette: +$('[data-vignette]').value,
    bgMode: $('[data-bg-mode]').value, bgA: $('[data-bg-a]').value, bgB: $('[data-bg-b]').value,
    pattern: $('[data-pattern]').value, caption: $('[data-caption]').value, hashtags: $('[data-hashtags]').value,
  });
  const bitmapRef = () => subject;
  function applyState(json, keepBitmap) {
    const s = JSON.parse(json);
    if (!keepBitmap && s.subjectName !== subjectName) { subject = null; subjectName = s.subjectName || ''; }
    designName = s.designName || '';
    texts = s.texts; selectedText = Math.min(s.selectedText || 0, texts.length - 1);
    $('[data-preset]').value = String(s.preset ?? 0);
    if (s.fit) $('[data-fit]').value = s.fit;
    $('[data-circle]').checked = !!s.circle;
    $('[data-guides]').checked = s.guides !== false;
    $('[data-vignette]').value = s.vignette ?? 0;
    if (s.bgMode) $('[data-bg-mode]').value = s.bgMode;
    if (s.bgA) $('[data-bg-a]').value = s.bgA;
    if (s.bgB) $('[data-bg-b]').value = s.bgB;
    if (s.pattern) $('[data-pattern]').value = s.pattern;
    $('[data-caption]').value = s.caption || ''; $('[data-hashtags]').value = s.hashtags || '';
    refreshAll();
  }
  function pushHistory() { undoStack.push({ json: snapshot(), bmp: bitmapRef() }); if (undoStack.length > 40) undoStack.shift(); redoStack = []; syncUndoButtons(); }
  const autosave = makeAutosaver('autosave-social', async () => {
    const state = JSON.parse(snapshot());
    let hasSubject = false;
    if (subject && subject.width) {
      const c = document.createElement('canvas');
      c.width = subject.width; c.height = subject.height;
      c.getContext('2d').drawImage(subject, 0, 0);
      const blob = await new Promise(resolve => c.toBlob(resolve, 'image/png'));
      if (blob) { await autosaveBlobPut('social-subject', blob); hasSubject = true; }
    }
    return { state, hasSubject };
  });
  function undo() { if (!undoStack.length) { setStatus('Nothing to undo.'); return; } const cur = { json: snapshot(), bmp: bitmapRef() }; const prev = undoStack.pop(); redoStack.push(cur); subject = prev.bmp; applyState(prev.json, true); syncUndoButtons(); setStatus('Undone.'); }
  function redo() { if (!redoStack.length) { setStatus('Nothing to redo.'); return; } const cur = { json: snapshot(), bmp: bitmapRef() }; const next = redoStack.pop(); undoStack.push(cur); subject = next.bmp; applyState(next.json, true); syncUndoButtons(); setStatus('Redone.'); }
  function syncUndoButtons() { $('[data-undo-btn]').disabled = !undoStack.length; $('[data-redo-btn]').disabled = !redoStack.length; }
  let pendingSnap = null;
  host.addEventListener('focusin', e => { if (e.target.matches('input, select, textarea')) pendingSnap = snapshot(); });
  host.addEventListener('change', e => {
    if (pendingSnap && e.target.matches('[data-preset], [data-fit], [data-circle], [data-guides], [data-vignette], [data-bg-mode], [data-bg-a], [data-bg-b], [data-pattern], [data-caption], [data-hashtags], [data-text-weight], [data-text-str], [data-text-color], [data-text-size], [data-text-y]')) {
      undoStack.push({ json: pendingSnap, bmp: bitmapRef() }); if (undoStack.length > 40) undoStack.shift(); redoStack = []; syncUndoButtons(); pendingSnap = null;
      if (e.target.matches('[data-text-weight]')) { const t = texts[selectedText]; if (t) { t.weight = e.target.value; renderPreview(); } }
    }
  });

  function paintDesign(ctx, pw, ph) {
    const preset = PRESETS[+$('[data-preset]').value] || PRESETS[0];
    const [bgA, bgB] = [$('[data-bg-a]').value, $('[data-bg-b]').value];
    const mode = $('[data-bg-mode]').value;
    if (mode === 'solid') { ctx.fillStyle = bgA; ctx.fillRect(0, 0, pw, ph); }
    else if (mode === 'gradient') { const g = ctx.createLinearGradient(0, 0, pw, ph); g.addColorStop(0, bgA); g.addColorStop(1, bgB); ctx.fillStyle = g; ctx.fillRect(0, 0, pw, ph); }
    else if (mode === 'pattern') {
      ctx.fillStyle = bgB; ctx.fillRect(0, 0, pw, ph);
      ctx.fillStyle = bgA; ctx.globalAlpha = 0.35;
      const pat = $('[data-pattern]').value, step = Math.max(24, pw * 0.045);
      if (pat === 'dots') { for (let x = step / 2; x < pw; x += step) for (let y = step / 2; y < ph; y += step) { ctx.beginPath(); ctx.arc(x, y, step * 0.16, 0, Math.PI * 2); ctx.fill(); } }
      else if (pat === 'stripes') { ctx.save(); ctx.beginPath(); ctx.rect(0, 0, pw, ph); ctx.clip(); ctx.translate(pw / 2, ph / 2); ctx.rotate(-Math.PI / 5); for (let x = -pw; x < pw; x += step * 1.6) ctx.fillRect(x, -ph, step * 0.55, ph * 2); ctx.restore(); }
      else { ctx.lineWidth = Math.max(1, pw * 0.002); for (let x = 0; x <= pw; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, ph); ctx.stroke(); } for (let y = 0; y <= ph; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke(); } }
      ctx.globalAlpha = 1;
    }
    if (subject) {
      ctx.save();
      if ($('[data-circle]').checked) { ctx.beginPath(); ctx.arc(pw / 2, ph / 2, Math.min(pw, ph) / 2, 0, Math.PI * 2); ctx.clip(); }
      if ($('[data-fit]').value === 'cover') {
        const sc = Math.max(pw / subject.width, ph / subject.height);
        ctx.drawImage(subject, (pw - subject.width * sc) / 2, (ph - subject.height * sc) / 2, subject.width * sc, subject.height * sc);
      } else {
        const sc = Math.min(pw / subject.width, ph / subject.height);
        ctx.drawImage(subject, (pw - subject.width * sc) / 2, (ph - subject.height * sc) / 2, subject.width * sc, subject.height * sc);
      }
      ctx.restore();
    }
    const vig = +$('[data-vignette]').value;
    if (vig > 0) { const g = ctx.createRadialGradient(pw / 2, ph / 2, Math.min(pw, ph) / 2, pw / 2, ph / 2, Math.max(pw, ph) * 0.72); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${(vig / 100 * 0.55).toFixed(2)})`); ctx.fillStyle = g; ctx.fillRect(0, 0, pw, ph); }
    for (const t of texts) {
      if (!t.str.trim()) continue;
      ctx.fillStyle = t.color; ctx.textAlign = t.align || 'center'; ctx.textBaseline = 'middle';
      ctx.font = `${t.weight || '800'} ${t.size * ph}px system-ui, sans-serif`;
      ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = ph * 0.008;
      ctx.fillText(t.str, t.x * pw, t.y * ph, pw * 0.92);
      ctx.shadowBlur = 0;
    }
    if ($('[data-guides]').checked) {
      ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = Math.max(1, pw * 0.0015); ctx.setLineDash([pw * 0.012, pw * 0.008]);
      for (const f of [0.05, 0.14, 0.86, 0.95]) { ctx.strokeRect(pw * f, ph * f, pw * (1 - 2 * f), ph * (1 - 2 * f)); }
      ctx.setLineDash([]);
    }
    return preset;
  }
  function renderPreview() {
    const preset = PRESETS[+$('[data-preset]').value] || PRESETS[0];
    const [, pw, ph] = preset;
    const base = Math.min(760 / pw, 760 / ph, 1);
    let scale = base * zoomFactor;
    if (pw * scale > 2600 || ph * scale > 2600) scale = Math.min(2600 / pw, 2600 / ph);
    const off = mkCanvas(pw, ph);
    paintDesign(off.getContext('2d'), pw, ph);
    stage.width = Math.round(pw * scale); stage.height = Math.round(ph * scale);
    const ctx = stage.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(off, 0, 0, stage.width, stage.height);
    // selection box around the selected headline (display space)
    const t = texts[selectedText];
    if (t && t.str.trim()) {
      ctx.strokeStyle = '#ffb020'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
      const w = Math.min(stage.width * 0.92, ctx.measureText(t.str).width + 260 * scale);
      const h = t.size * ph * scale * 1.5 + 12;
      const cx = t.x * stage.width, cy = t.y * stage.height;
      const x = t.align === 'left' ? cx : t.align === 'right' ? cx - w : cx - w / 2;
      ctx.strokeRect(x, cy - h / 2, w, h); ctx.setLineDash([]);
    }
    $('[data-design-summary]').textContent = `${preset[0]} · ${preset[1]}×${preset[2]}${subject ? ` · ${subjectName}` : ''}${texts[selectedText] ? ` · headline: ${texts[selectedText].str.slice(0, 24)}` : ''}`;
    $('[data-export-name]').textContent = `Current file: ${exportBase()}-${slug(preset[0])}.png`;
    $('[data-zoom-pct]').textContent = zoomFactor === 1 ? 'Fit' : `${Math.round(zoomFactor * 100)}%`;
    autosave.schedule();
  }
  function exportBase() { return slug(designName || (subjectName ? subjectName.replace(/\.[^.]+$/, '') : 'social-design')); }
  function compose(pw, ph) { const c = mkCanvas(pw, ph); paintDesign(c.getContext('2d'), pw, ph); return c; }
  function renderTextList() {
    const list = $('[data-text-list]');
    list.innerHTML = texts.map((t, i) => `<div class="social-panel" style="margin:6px 0;${i === selectedText ? 'outline:2px solid #ffb020' : ''}">
      <div class="widget-controls">
        <button type="button" class="button secondary-button" data-text-select="${i}" aria-pressed="${i === selectedText}">Select</button>
        <label style="flex:1">Text <input type="text" data-text-str="${i}" value="${t.str.replace(/"/g, '&quot;')}"></label>
        <label>Color <input type="color" data-text-color="${i}" value="${t.color}"></label>
        <label>Size % <input type="range" min="2" max="18" value="${Math.round(t.size * 100)}" data-text-size="${i}"></label>
        <label>Vertical % <input type="range" min="4" max="96" value="${Math.round(t.y * 100)}" data-text-y="${i}"></label>
        <button type="button" class="button secondary-button" data-text-dup="${i}" title="Duplicate headline">Duplicate</button>
        <button type="button" class="button secondary-button" data-text-del="${i}" title="Delete headline">Delete</button>
      </div></div>`).join('') || '<p class="muted">No headlines yet.</p>';
    $$('[data-text-select]', list).forEach(b => b.addEventListener('click', () => { selectedText = +b.dataset.textSelect; renderTextList(); renderPreview(); syncTextControls(); }));
    $$('[data-text-del]', list).forEach(b => b.addEventListener('click', () => { pushHistory(); texts.splice(+b.dataset.textDel, 1); selectedText = Math.max(0, Math.min(selectedText, texts.length - 1)); renderTextList(); renderPreview(); syncTextControls(); setStatus('Headline deleted.'); }));
    $$('[data-text-dup]', list).forEach(b => b.addEventListener('click', () => { pushHistory(); const i = +b.dataset.textDup; const copy = { ...texts[i], y: Math.min(0.95, texts[i].y + 0.08) }; texts.splice(i + 1, 0, copy); selectedText = i + 1; renderTextList(); renderPreview(); syncTextControls(); setStatus('Headline duplicated.'); }));
    $$('[data-text-str]', list).forEach(inp => inp.addEventListener('input', () => { texts[+inp.dataset.textStr].str = inp.value; selectedText = +inp.dataset.textStr; renderPreview(); }));
    $$('[data-text-color]', list).forEach(inp => inp.addEventListener('input', () => { texts[+inp.dataset.textColor].color = inp.value; selectedText = +inp.dataset.textColor; renderPreview(); }));
    $$('[data-text-size]', list).forEach(inp => inp.addEventListener('input', () => { texts[+inp.dataset.textSize].size = +inp.value / 100; selectedText = +inp.dataset.textSize; renderPreview(); }));
    $$('[data-text-y]', list).forEach(inp => inp.addEventListener('input', () => { texts[+inp.dataset.textY].y = +inp.value / 100; selectedText = +inp.dataset.textY; renderPreview(); }));
  }
  function syncTextControls() {
    const t = texts[selectedText];
    const w = $('[data-text-weight]');
    if (w) w.value = t?.weight || '800';
    $$('[data-text-align]').forEach(b => { b.setAttribute('aria-pressed', String(t?.align === b.dataset.textAlign || (!t && b.dataset.textAlign === 'center'))); b.classList.toggle('primary-button', !!t && (t.align || 'center') === b.dataset.textAlign); });
  }
  function updateCaptionCounts() {
    const c = $('[data-caption]').value, tags = $('[data-hashtags]').value.split(',').map(s => s.trim()).filter(Boolean);
    const total = c.length + tags.join(' ').length + (c && tags.length ? 1 : 0);
    $('[data-caption-counts]').textContent = `Caption ${[...c].length} chars · ${tags.length} hashtags · total ${[...(c + (tags.length ? ' ' + tags.join(' ') : ''))].length} / 2200 (X) · 2000 (LinkedIn) · 125 chars ideal for X`;
  }
  function refreshAll() { renderTextList(); syncTextControls(); renderPreview(); updateCaptionCounts(); syncUndoButtons(); }
  function stagePos(e) {
    const r = stage.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }
  let drag = null, pan = null;
  function onStageDown(e) {
    if (tool === 'hand') { pan = { x: e.clientX, y: e.clientY, sl: wrap.scrollLeft, st: wrap.scrollTop }; stage.classList.add('panning'); try { stage.setPointerCapture(e.pointerId); } catch (_) {} return; }
    const p = stagePos(e);
    if (tool === 'text') {
      const t = texts[selectedText];
      if (!t) { setStatus('Add a headline first.'); return; }
      pushHistory();
      t.x = Math.min(0.97, Math.max(0.03, p.x)); t.y = Math.min(0.97, Math.max(0.03, p.y));
      renderPreview(); renderTextList(); setStatus('Headline placed.');
      return;
    }
    // select tool: pick nearest headline within its band
    let best = -1, bestD = 1e9;
    texts.forEach((t, i) => { const d = Math.hypot(p.x - t.x, (p.y - t.y) * 1.4); if (d < bestD) { bestD = d; best = i; } });
    if (best >= 0 && bestD < 0.35) {
      pushHistory();
      selectedText = best;
      drag = { dx: p.x - texts[best].x, dy: p.y - texts[best].y };
      try { stage.setPointerCapture(e.pointerId); } catch (_) {}
      renderPreview(); syncTextControls();
    }
  }
  function onStageMove(e) {
    if (pan) { wrap.scrollLeft = pan.sl - (e.clientX - pan.x); wrap.scrollTop = pan.st - (e.clientY - pan.y); return; }
    if (!drag) return;
    const p = stagePos(e), t = texts[selectedText];
    if (!t) return;
    t.x = Math.min(0.97, Math.max(0.03, p.x - drag.dx));
    t.y = Math.min(0.97, Math.max(0.03, p.y - drag.dy));
    renderPreview();
  }
  function onStageUp() { if (drag) { drag = null; renderTextList(); } pan = null; stage.classList.remove('panning'); }
  stage.addEventListener('pointerdown', onStageDown);
  stage.addEventListener('pointermove', onStageMove);
  stage.addEventListener('pointerup', onStageUp);
  stage.addEventListener('pointercancel', onStageUp);

  async function loadSubject(file) {
    if (!file || !file.type.startsWith('image/')) { setStatus('Choose an image file for the subject.'); return; }
    pushHistory();
    const bmp = await createImageBitmap(file).catch(() => null);
    if (!bmp) { setStatus('Could not read that image.'); return; }
    subject = bmp; subjectName = file.name;
    renderPreview();
    setStatus(`Subject loaded: ${file.name} (${bmp.width}×${bmp.height}).`);
  }
  $('[data-subject]').addEventListener('change', e => { loadSubject(e.target.files[0]); e.target.value = ''; });
  stage.addEventListener('dragover', e => e.preventDefault());
  stage.addEventListener('drop', e => { e.preventDefault(); loadSubject(e.dataTransfer?.files?.[0]); });

  for (const sel of ['[data-preset]', '[data-fit]', '[data-circle]', '[data-guides]', '[data-vignette]', '[data-bg-mode]', '[data-bg-a]', '[data-bg-b]', '[data-pattern]']) {
    $(sel).addEventListener('input', renderPreview);
    $(sel).addEventListener('change', renderPreview);
  }
  $('[data-add-text]').addEventListener('click', () => {
    pushHistory();
    texts.push({ str: 'New headline', x: 0.5, y: 0.5, size: 0.07, color: '#ffffff', align: 'center', weight: '800' });
    selectedText = texts.length - 1;
    renderTextList(); renderPreview(); syncTextControls();
    setStatus('Headline added. Drag it on the preview to position it.');
  });
  $$('[data-text-align]').forEach(b => b.addEventListener('click', () => {
    const t = texts[selectedText]; if (!t) { setStatus('No headline selected.'); return; }
    pushHistory(); t.align = b.dataset.textAlign;
    renderPreview(); syncTextControls();
    setStatus(`Headline aligned ${t.align}.`);
  }));
  $('[data-text-weight]').addEventListener('input', () => { const t = texts[selectedText]; if (t) { t.weight = $('[data-text-weight]').value; renderPreview(); } });
  $('[data-caption]').addEventListener('input', updateCaptionCounts);
  $('[data-hashtags]').addEventListener('input', updateCaptionCounts);
  $('[data-copy-caption]').addEventListener('click', async () => {
    const tags = $('[data-hashtags]').value.split(',').map(s => s.trim()).filter(Boolean);
    const out = [$('[data-caption]').value.trim(), tags.join(' ')].filter(Boolean).join('\n\n');
    if (!out) { setStatus('Write a caption first.'); return; }
    try { await navigator.clipboard.writeText(out); setStatus('Caption copied to the clipboard.'); }
    catch (_) { setStatus(out); }
  });

  async function exportCurrent() {
    const preset = PRESETS[+$('[data-preset]').value] || PRESETS[0];
    const blob = await imageBlob(compose(preset[1], preset[2]));
    const name = `${exportBase()}-${slug(preset[0])}.png`;
    const a = dl(blob, name);
    a.setAttribute('data-no-library', '');
    document.body.append(a); a.click(); a.remove();
    const link = $('[data-export-link]');
    link.innerHTML = '';
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(blob); anchor.download = name; anchor.textContent = `Download ${name}`;
    link.append(anchor);
    setStatus(`Exported ${name}.`);
    return { blob, name };
  }
  async function exportAll() {
    setStatus('Rendering every platform size…');
    const files = [];
    for (const [name, w, h] of PRESETS) files.push({ name: `${slug(name)}-${w}x${h}.png`, blob: await imageBlob(compose(w, h)) });
    const packed = await packageFiles(files, slug(designName || 'social-sizes'));
    const a = dl(packed.blob, packed.name);
    document.body.append(a); a.click(); a.remove();
    setStatus(`Exported ${packed.name} with ${files.length} platform sizes.`);
  }
  const exportBackdrop = document.createElement('div');
  exportBackdrop.className = 'create-backdrop';
  exportBackdrop.hidden = true;
  exportBackdrop.innerHTML = `<div class="create-dialog" role="dialog" aria-label="Download design"><h3>Download</h3><div data-dock-modal-body></div><div class="create-actions"><button type="button" class="button ghost-button" data-export-cancel>Cancel</button></div></div>`;
  $('.social-editor').append(exportBackdrop);
  exportBackdrop.querySelector('[data-dock-modal-body]').append($('[data-exp-current]')?.closest('.social-panel'));
  const openExportModal = () => { exportBackdrop.hidden = false; };
  exportBackdrop.querySelector('[data-export-cancel]').addEventListener('click', () => { exportBackdrop.hidden = true; });
  exportBackdrop.addEventListener('pointerdown', e => { if (e.target === exportBackdrop) exportBackdrop.hidden = true; });
  const exporting = run => () => run().catch(error => setStatus('Export failed: ' + error.message));
  $('[data-exp-current]').addEventListener('click', exporting(exportCurrent));
  $('[data-export-current]').addEventListener('click', openExportModal);
  $('[data-exp-all]').addEventListener('click', exporting(exportAll));

  // Canvas tools act on the preview; panel tools scroll their inspector panel into view.
  const panelTools = { design: 'design', background: 'background', textfx: 'textfx', caption: 'caption' };
  function setTool(name) {
    tool = name;
    $$('[data-social-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.socialTool === name)));
    stage.style.cursor = name === 'hand' ? 'grab' : name === 'text' ? 'crosshair' : 'default';
    const panel = panelTools[name] ? host.querySelector(`[data-opt-social="${panelTools[name]}"]`) : null;
    if (panel) panel.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  $$('[data-social-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.socialTool)));
  $('[data-undo-btn]').addEventListener('click', undo);
  $('[data-redo-btn]').addEventListener('click', redo);
  $('[data-zoom-slider]').addEventListener('input', e => { zoomFactor = +e.target.value / 100; renderPreview(); });
  $('[data-zoom-fit]').addEventListener('click', () => { zoomFactor = 1; $('[data-zoom-slider]').value = '100'; renderPreview(); });

  // create dialog
  const backdrop = $('[data-create-backdrop]');
  const openCreate = () => { backdrop.hidden = false; $('[data-create-name]').focus(); };
  const closeCreate = () => { backdrop.hidden = true; };
  $('[data-create-open]').addEventListener('click', openCreate);
  $('[data-create-cancel]').addEventListener('click', closeCreate);
  backdrop.addEventListener('pointerdown', e => { if (e.target === backdrop) closeCreate(); });
  $('[data-create-open-subject]').addEventListener('click', () => { closeCreate(); $('[data-subject]').click(); });
  $('[data-create-go]').addEventListener('click', () => {
    pushHistory();
    designName = $('[data-create-name]').value.trim();
    $('[data-preset]').value = $('[data-create-preset]').value;
    $('[data-bg-mode]').value = $('[data-create-bg]').value;
    const headline = $('[data-create-headline]').value.trim();
    if (headline) { texts = [{ str: headline, x: 0.5, y: 0.82, size: 0.07, color: '#ffffff', align: 'center', weight: '800' }]; selectedText = 0; }
    closeCreate();
    refreshAll();
    const p = PRESETS[+$('[data-preset]').value];
    setStatus(`New design: ${p[0]} (${p[1]}×${p[2]}).`);
  });

  // menubar
  $$('[data-menu]').forEach(btn => btn.addEventListener('click', e => {
    e.stopPropagation();
    const list = btn.nextElementSibling, was = list.hidden;
    $$('.menu-list', host).forEach(m => { m.hidden = true; });
    if (was) list.hidden = false;
  }));
  document.addEventListener('pointerdown', onDocDown);
  function onDocDown(e) { if (!host.contains(e.target)) $$('.menu-list', host).forEach(m => { m.hidden = true; }); }
  $$('[data-menu-action]').forEach(b => b.addEventListener('click', () => {
    $$('.menu-list', host).forEach(m => { m.hidden = true; });
    const act = b.dataset.menuAction;
    if (act.startsWith('preset:')) { pushHistory(); $('[data-preset]').value = act.slice(7); renderTextList(); renderPreview(); setStatus(`Platform: ${PRESETS[+act.slice(7)][0]}.`); }
    else if (act.startsWith('tool:')) setTool(act.slice(5));
    else if (act === 'create') openCreate();
    else if (act === 'open') $('[data-subject]').click();
    else if (act === 'exp-current') openExportModal();
    else if (act === 'exp-all') openExportModal();
    else if (act === 'undo') undo();
    else if (act === 'redo') redo();
    else if (act === 'add-text') $('[data-add-text]').click();
    else if (act === 'dup-text') { const t = texts[selectedText]; if (t) { pushHistory(); texts.splice(selectedText + 1, 0, { ...t, y: Math.min(0.95, t.y + 0.08) }); selectedText++; renderTextList(); renderPreview(); syncTextControls(); } }
    else if (act === 'del-text') { if (texts.length) { pushHistory(); texts.splice(selectedText, 1); selectedText = Math.max(0, Math.min(selectedText, texts.length - 1)); renderTextList(); renderPreview(); syncTextControls(); } }
    else if (act === 'zoom-fit') { zoomFactor = 1; $('[data-zoom-slider]').value = '100'; renderPreview(); }
    else if (act === 'zoom-100') { zoomFactor = 1 / Math.min(760 / PRESETS[+$('[data-preset]').value][1], 760 / PRESETS[+$('[data-preset]').value][2], 1); $('[data-zoom-slider]').value = String(Math.round(zoomFactor * 100)); renderPreview(); }
    else if (act === 'guides') { $('[data-guides]').checked = !$('[data-guides]').checked; renderPreview(); }
    else if (act === 'shortcuts') setStatus('Shortcuts: V select, H hand, T text; Ctrl+Z undo, Ctrl+Shift+Z / Ctrl+Y redo; drag headlines on the preview.');
    else if (act === 'about') setStatus('Social Studio: one design exported at every platform size, with caption kit and safe-area guides. Undo covers design edits.');
  }));

  // keyboard
  function onKey(e) {
    const t = e.target;
    const typing = t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !['range', 'color', 'checkbox', 'file'].includes(t.type)));
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      if (typing) return;
      e.preventDefault(); if (e.shiftKey) redo(); else undo(); return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { if (typing) return; e.preventDefault(); redo(); return; }
    if (typing || t === document.body && (e.ctrlKey || e.metaKey || e.altKey)) { /* no-op */ }
    if (typing) return;
    if (!host.contains(t) && t !== document.body) return;
    const k = e.key.toLowerCase();
    if (k === 'v') setTool('select');
    else if (k === 'h') setTool('hand');
    else if (k === 't') setTool('text');
  }
  document.addEventListener('keydown', onKey);

  tool = 'select';
  refreshAll();
  setStatus('Open a subject image or design on the gradient alone.');
  const savedSocial = autosave.load();
  if (savedSocial?.state) {
    autosave.setRestoring(true);
    subjectName = savedSocial.state.subjectName || '';
    applyState(JSON.stringify(savedSocial.state), true);
    autosave.setRestoring(false);
    setStatus('Restored your autosaved design.');
    if (savedSocial.hasSubject) {
      autosaveBlobGet('social-subject').then(async blob => {
        if (!blob) return;
        subject = await createImageBitmap(blob).catch(() => null);
        if (subject) refreshAll();
      }).catch(() => {});
    }
  }

  return () => {
    document.removeEventListener('pointerdown', onDocDown);
    document.removeEventListener('keydown', onKey);
  };
}
