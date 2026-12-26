// Social Studio: one design, every platform, in the house editor chrome.
// Load a subject image, style a solid, gradient, or patterned background,
// place draggable headline text with safe-area guides, align and weight
// headlines, zoom and pan the preview, and export the current platform size
// or all of them as a ZIP. Includes the caption and hashtag kit with
// per-platform counters. Undo history covers design edits.
import { icon } from './icons.js';
import { packageFiles } from './tools/files.js';
import { drawSmooth, imageBlob, keptPicture } from './shared/canvas.js';
import { placeHeadline } from './shared/headline.js';
import { limitsUsed } from './shared/social-text.js';
import { countCharacters, slug } from './shared/words.js';
import { bitmapFile, makeAutosaver } from './autosave.js';
import { isPicture, pictureOf, PICTURES } from './shared/pictures.js';
import { bindMenus, bindShortcuts, copyAndSay, createHistory, esc, fileLinks, fileOffer, fileOpener, makeDialog, onFiles, oneStop, reasonOf, sameState, scrollsExcept, showUndoButtons, undoKeys } from './shared/studio.js';
const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const PRESETS = [
  ['Instagram post', 1080, 1080], ['Instagram story', 1080, 1920], ['X post', 1600, 900],
  ['X header', 1500, 500], ['LinkedIn post', 1200, 627], ['LinkedIn banner', 1584, 396],
  ['YouTube thumbnail', 1280, 720], ['YouTube banner', 2560, 1440], ['OG image', 1200, 630],
  ['Profile picture', 512, 512],
];
// The dashed guides: headlines stay inside the first one.
const GUIDES = [0.05, 0.14];
const ALIGN_AT = { left: GUIDES[0], center: 0.5, right: 1 - GUIDES[0] };
const headlineOf = (str, y) => ({ str, x: 0.5, y, size: 0.07, color: '#ffffff', align: 'center', weight: '800' });
const MENUS = [
  ['File', [['New design…', 'create'], ['Open subject image…', 'open'], ['Export this size (PNG)', 'exp-current'], ['Export all sizes (ZIP)', 'exp-all']]],
  ['Edit', [['Undo', 'undo'], ['Redo', 'redo'], ['Add headline', 'add-text'], ['Duplicate headline', 'dup-text'], ['Delete headline', 'del-text']]],
  ['Design', PRESETS.map(([n, w, h], i) => [`${n} · ${w}×${h}`, 'preset:' + i])],
  ['View', [['Zoom fit', 'zoom-fit'], ['Zoom 100%', 'zoom-100'], ['Hand tool', 'tool:hand'], ['Toggle safe-area guides', 'guides']]],
  ['Help', [['Keyboard shortcuts', 'shortcuts'], ['About Social Studio', 'about']]],
];

const RIGHT_TO_LEFT = /^\P{L}*[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
const NAMING = { accents: true, max: 60 };
// "#one, two" as ['#one', '#two']
const readHashtags = value => value.split(/[\s,，、;；]+|(?<=[^\s#＃])(?=[#＃][^\s#＃])/).map(tag => tag.replace(/^[#＃]+/, '')).filter(Boolean).map(tag => '#' + tag);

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
      <label style="margin:0">Zoom <input type="range" min="5" max="300" value="100" data-zoom-slider aria-label="Preview zoom"> <span data-zoom-pct>Fit</span></label>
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
          <label>Subject image <input type="file" accept="${PICTURES}" data-subject></label>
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
    .social-editor .social-center-col .widget-controls > label { flex: 0 1 260px; min-width: 0; margin: 0; }
    .social-editor .social-center-col .widget-controls > label > input { width: 100%; }
    .social-editor .social-studio-layout { display: grid; grid-template-columns: 84px 320px minmax(0, 1fr); gap: 12px; align-items: start; }
    .social-editor .social-center-col { min-width: 0; grid-column: 3; grid-row: 1; }
    .social-editor .social-inspector { grid-column: 2; grid-row: 1; }
    .social-editor .stage-scroll { overflow: auto; max-height: clamp(260px, 74 * var(--vh), 760px); background: var(--rail); border-radius: 8px; padding: 10px; display: grid; place-items: safe center; }
    .social-editor [data-stage] { max-width: none; border-radius: 6px; box-shadow: 0 2px 14px rgba(0,0,0,.35); cursor: grab; }
    .social-editor [data-stage].panning { cursor: grabbing; }
    .social-editor .social-inspector { display: flex; flex-direction: column; gap: 12px; }
    .social-editor .create-backdrop { position: fixed; inset: 0; background: rgba(8,10,16,.72); display: grid; place-items: center; z-index: 120; }
    .social-editor .create-backdrop[hidden] { display: none; }
    .social-editor .create-dialog { position: static; display: block; place-items: normal; background: var(--panel); border-radius: 12px; padding: 22px; width: min(560px, calc(100% - 32px)); max-height: calc(100% - 32px); overflow: auto; }
    .social-editor .create-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 16px; flex-wrap: wrap; }
    .social-studio .menu { position: relative; }
    .social-studio .menu > button { background: none; border: 0; color: inherit; padding: 6px 7px; border-radius: 6px; cursor: pointer; font: inherit; }
    .social-studio .menu > button:hover { background: var(--rail); }
    .social-studio .menu-list { position: absolute; top: calc(100% + 2px); left: 0; min-width: 230px; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; box-shadow: 0 10px 30px rgba(0,0,0,.4); padding: 4px; z-index: 60; }
    .social-studio .menu-list button { display: block; width: 100%; text-align: left; background: none; border: 0; color: inherit; padding: 7px 10px; border-radius: 6px; cursor: pointer; font: inherit; }
    .social-studio .menu-list button:hover { background: var(--rail); }
    .social-studio .editor-contextbar { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 6px 10px; border: 1px solid var(--border); border-radius: 8px; margin-bottom: 10px; }
    .social-studio .spacer { flex: 1; }
    .social-studio .button[aria-disabled=true] { opacity: .55; cursor: default; }
    @media (max-width: 900px) { .social-editor .social-studio-layout { grid-template-columns: 1fr; } .social-editor .social-center-col, .social-editor .social-inspector { grid-area: auto; } }
  </style>`;
  const $ = (s, r = host) => r.querySelector(s);
  const $$ = (s, r = host) => [...r.querySelectorAll(s)];
  const stage = $('[data-stage]'), wrap = $('[data-stage-wrap]'), status = $('[role=status]');
  const setStatus = t => { status.textContent = oneStop(t); };
  const links = fileLinks(), offer = fileOffer(links, $('[data-export-link]'));
  // The picture is { name, bitmap }. While the picture of a stored design is still being read, `bitmap` is null.
  let subject = null, designName = '';
  let texts = [headlineOf('Big launch day', 0.82)], placed = [];
  let selectedText = 0, tool = 'select';
  let zoom = null; // null fits the preview into its box, 1 shows one pixel of the picture as one pixel
  const design = () => ({
    designName, texts: texts.map(t => ({ ...t })),
    preset: +$('[data-preset]').value, fit: $('[data-fit]').value, circle: $('[data-circle]').checked,
    guides: $('[data-guides]').checked, vignette: +$('[data-vignette]').value,
    bgMode: $('[data-bg-mode]').value, bgA: $('[data-bg-a]').value, bgB: $('[data-bg-b]').value,
    pattern: $('[data-pattern]').value, caption: $('[data-caption]').value, hashtags: $('[data-hashtags]').value,
  });
  function showDesign(s) {
    designName = s.designName || '';
    texts = s.texts.map(t => ({ ...t }));
    selectedText = Math.max(0, Math.min(selectedText, texts.length - 1));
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
  // Which headline is selected is no step of its own. Undo and redo select the one that they change.
  const history = createHistory({
    limit: 40,
    capture: () => ({ ...design(), subject }),
    restore(state) {
      const changed = state.texts.findIndex((t, i) => !sameState(t, texts[i]));
      if (changed >= 0) selectedText = changed;
      subject = state.subject;
      drag = null;
      showDesign(state);
    },
    onChange: now => { offer.clear(); showUndoButtons($('[data-undo-btn]'), $('[data-redo-btn]'), now); },
  });
  let restored; // ends when the picture of the stored design is there
  let projects = 0; // counts the designs that were opened or begun
  const autosave = makeAutosaver('autosave-social', {
    host, say: setStatus,
    capture: file => ({
      state: { subjectName: subject?.name || '', selectedText, ...design() }, hasSubject: Boolean(subject?.bitmap),
      ...(subject?.bitmap && { subjectFile: file('subject', subject.bitmap, bitmapFile(subject.bitmap)) }),
    }),
    title: ({ state }) => state?.designName || state?.subjectName || state?.texts?.find(t => t.str?.trim())?.str || 'Design',
    restore({ state, hasSubject, subjectFile = 'social-subject' }, session) {
      if (!Array.isArray(state?.texts)) return undefined;
      state.texts = state.texts.filter(t => typeof t?.str === 'string');
      projects++;
      const own = subject = hasSubject ? { name: state.subjectName || '', bitmap: null } : null;
      selectedText = state.selectedText || 0;
      showDesign(state);
      history.reset();
      setStatus('Restored your autosaved design.');
      if (!own) return undefined;
      restored = (async () => {
        const blob = await session.file(subjectFile);
        own.bitmap = blob && await createImageBitmap(blob).then(keptPicture, () => null);
        if (session.stopped) { if (subject === own) refreshAll(); return; }
        if (own.bitmap) session.link(own.bitmap, subjectFile);
        else { own.name = ''; setStatus('Restored your autosaved design. Its picture is no longer stored.'); }
        refreshAll();
      })();
      return restored;
    },
  });
  const undo = () => { if (!history.canUndo) { setStatus('Nothing to undo.'); return; } history.undo(); setStatus('Undone.'); };
  const redo = () => { if (!history.canRedo) { setStatus('Nothing to redo.'); return; } history.redo(); setStatus('Redone.'); };
  // Moving a slider, choosing a color and typing are one step each: `change` tells that they have ended. A press on a
  // slider moves it before the text field that had the focus reports its change, which does not end the new step.
  const CONTROLS = ['preset', 'fit', 'circle', 'guides', 'vignette', 'bg-mode', 'bg-a', 'bg-b', 'pattern', 'caption', 'hashtags', 'text-weight', 'text-str', 'text-color', 'text-size', 'text-y'];
  let moving = '';
  const onControl = ({ target, type }) => {
    const name = CONTROLS.find(name => target.hasAttribute(`data-${name}`));
    if (!name) return;
    const merge = `${name} ${target.getAttribute(`data-${name}`) || selectedText}`;
    if (history.commit(name, { merge })) moving = merge;
    if (type === 'change' && moving === merge) history.seal();
  };
  host.addEventListener('input', onControl);
  host.addEventListener('change', onControl);
  // Firefox sends no `change` when a control comes back to the value of its last one, as after Undo. So the next press of
  // a key or of the pointer begins a step as well.
  for (const type of ['keydown', 'pointerdown']) host.addEventListener(type, ({ target }) => { if (target.matches('select, [type=range], [type=color], [type=checkbox]')) history.seal(); });

  const drawQuick = (ctx, ...rest) => ctx.drawImage(...rest);
  // Draws the design as it is exported and returns where the headlines are.
  function paintDesign(ctx, pw, ph, draw = drawSmooth) {
    const [bgA, bgB] = [$('[data-bg-a]').value, $('[data-bg-b]').value];
    const mode = $('[data-bg-mode]').value;
    if (mode === 'solid') { ctx.fillStyle = bgA; ctx.fillRect(0, 0, pw, ph); }
    else if (mode === 'gradient') { const g = ctx.createLinearGradient(0, 0, pw, ph); g.addColorStop(0, bgA); g.addColorStop(1, bgB); ctx.fillStyle = g; ctx.fillRect(0, 0, pw, ph); }
    else if (mode === 'pattern') {
      ctx.fillStyle = bgB; ctx.fillRect(0, 0, pw, ph);
      ctx.fillStyle = ctx.strokeStyle = bgA; ctx.globalAlpha = 0.35;
      const pat = $('[data-pattern]').value, step = Math.max(24, pw * 0.045);
      if (pat === 'dots') { for (let x = step / 2; x < pw; x += step) for (let y = step / 2; y < ph; y += step) { ctx.beginPath(); ctx.arc(x, y, step * 0.16, 0, Math.PI * 2); ctx.fill(); } }
      else if (pat === 'stripes') { ctx.save(); ctx.beginPath(); ctx.rect(0, 0, pw, ph); ctx.clip(); ctx.translate(pw / 2, ph / 2); ctx.rotate(-Math.PI / 5); const reach = Math.hypot(pw, ph) / 2, gap = step * 1.6; for (let x = -pw + Math.floor((pw - reach) / gap) * gap; x < reach; x += gap) ctx.fillRect(x, -reach, step * 0.55, reach * 2); ctx.restore(); }
      else { ctx.lineWidth = Math.max(1, pw * 0.002); for (let x = 0; x <= pw; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, ph); ctx.stroke(); } for (let y = 0; y <= ph; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke(); } }
      ctx.globalAlpha = 1;
    }
    const picture = subject?.bitmap;
    if (picture) {
      ctx.save();
      if ($('[data-circle]').checked) { ctx.beginPath(); ctx.arc(pw / 2, ph / 2, Math.min(pw, ph) / 2, 0, Math.PI * 2); ctx.clip(); }
      const sc = Math[$('[data-fit]').value === 'cover' ? 'max' : 'min'](pw / picture.width, ph / picture.height);
      draw(ctx, picture, (pw - picture.width * sc) / 2, (ph - picture.height * sc) / 2, picture.width * sc, picture.height * sc);
      ctx.restore();
    }
    const vig = +$('[data-vignette]').value;
    if (vig > 0) { const g = ctx.createRadialGradient(pw / 2, ph / 2, Math.min(pw, ph) / 2, pw / 2, ph / 2, Math.max(pw, ph) * 0.72); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${(vig / 100 * 0.55).toFixed(2)})`); ctx.fillStyle = g; ctx.fillRect(0, 0, pw, ph); }
    return texts.map(t => {
      const weight = t.weight || '800';
      const useSize = size => { ctx.font = `${weight} ${size}px system-ui, sans-serif`; };
      const at = placeHeadline({ text: t.str, x: t.x * pw, y: t.y * ph, size: t.size * ph, align: t.align || 'center', width: pw, height: ph, margin: GUIDES[0] }, (part, size) => { useSize(size); return ctx.measureText(part).width; });
      if (!at) return null;
      useSize(at.size);
      ctx.fillStyle = t.color; ctx.textAlign = t.align || 'center'; ctx.textBaseline = 'middle';
      ctx.direction = RIGHT_TO_LEFT.test(t.str) ? 'rtl' : 'ltr';
      ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = ph * 0.008;
      for (const line of at.lines) ctx.fillText(line.text, at.x, line.y);
      ctx.shadowBlur = 0;
      return at;
    });
  }
  const presetNow = () => PRESETS[+$('[data-preset]').value] || PRESETS[0];
  function fitScale(pw, ph) {
    const style = getComputedStyle(wrap), px = name => parseFloat(style[name]) || 0;
    const across = wrap.offsetWidth - px('paddingLeft') - px('paddingRight') - px('borderLeftWidth') - px('borderRightWidth');
    const down = px('maxHeight') - px('paddingTop') - px('paddingBottom') - px('borderTopWidth') - px('borderBottomWidth');
    return Math.min(1, Math.max(40, across) / pw, Math.max(40, down) / ph);
  }
  let drag = null, pan = null; // while the pointer moves a headline or the picture
  let fitted = 0; // the scale that the preview fits its box with
  function renderPreview() {
    const preset = presetNow(), [, pw, ph] = preset;
    fitted = fitScale(pw, ph);
    const scale = zoom ?? fitted;
    const full = mkCanvas(pw, ph), draw = drag ? drawQuick : drawSmooth; // A large photo would hold up the pointer.
    placed = paintDesign(full.getContext('2d'), pw, ph, draw);
    // Above this size the preview is stretched on screen instead of getting more pixels.
    const drawn = Math.min(scale, 2600 / pw, 2600 / ph);
    stage.width = Math.round(pw * drawn); stage.height = Math.round(ph * drawn);
    stage.style.width = `${Math.round(pw * scale)}px`; stage.style.height = `${Math.round(ph * scale)}px`;
    const ctx = stage.getContext('2d');
    draw(ctx, full, 0, 0, stage.width, stage.height);
    // Guides and the frame around the selected headline belong to the preview only.
    if ($('[data-guides]').checked) {
      ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = Math.max(1, pw * 0.0015 * drawn); ctx.setLineDash([pw * 0.012 * drawn, pw * 0.008 * drawn]);
      for (const f of GUIDES) ctx.strokeRect(stage.width * f, stage.height * f, stage.width * (1 - 2 * f), stage.height * (1 - 2 * f));
    }
    const at = placed[selectedText];
    if (at) {
      ctx.strokeStyle = '#ffb020'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
      ctx.strokeRect(at.left * drawn - 6, at.top * drawn - 2, at.width * drawn + 12, at.height * drawn + 4);
    }
    const { str, size } = texts[selectedText] || {};
    // The name of the picture can be long, so it comes last.
    $('[data-design-summary]').textContent = [preset[0], `${pw}×${ph}`, at && `headline: ${str.slice(0, 24)}${at.size < size * ph - 0.5 ? ' (smaller, to fit)' : ''}`, subject?.name].filter(Boolean).join(' · ');
    $('[data-export-name]').textContent = `Current file: ${exportName()}`;
    $('[data-zoom-pct]').textContent = zoom === null ? 'Fit' : `${Math.round(scale * 100)}%`;
    $('[data-zoom-slider]').value = String(Math.round(scale * 100));
    autosave.schedule();
  }
  // Names of designs and pictures keep the letters of every script.
  const exportName = () => `${slug(designName, NAMING) || slug((subject?.name || '').replace(/\.[^.]+$/, ''), NAMING) || 'social-design'}-${slug(presetNow()[0])}.png`;
  function compose(pw, ph) { const c = mkCanvas(pw, ph); paintDesign(c.getContext('2d'), pw, ph); return c; }
  function renderTextList() {
    const list = $('[data-text-list]');
    // The control that has the focus is made again. The focus goes to its successor.
    const active = list.contains(document.activeElement) ? document.activeElement : null;
    const kind = active?.getAttributeNames().find(name => name.startsWith('data-text-')), at = kind && active.getAttribute(kind);
    list.innerHTML = texts.map((t, i) => `<div class="social-panel" role="group" aria-label="Headline ${i + 1}" style="margin:6px 0;${i === selectedText ? 'outline:2px solid #ffb020' : ''}">
      <div class="widget-controls">
        <button type="button" class="button secondary-button" data-text-select="${i}" aria-pressed="${i === selectedText}">Select</button>
        <label style="flex:1 1 100%">Text <input type="text" data-text-str="${i}" value="${esc(t.str)}"></label>
        <label>Color <input type="color" data-text-color="${i}" value="${esc(t.color)}"></label>
        <label>Size % <input type="range" min="2" max="18" value="${Math.round(t.size * 100)}" data-text-size="${i}"></label>
        <label>Vertical % <input type="range" min="4" max="96" value="${Math.round(t.y * 100)}" data-text-y="${i}"></label>
        <button type="button" class="button secondary-button" data-text-dup="${i}" title="Duplicate headline">Duplicate</button>
        <button type="button" class="button secondary-button" data-text-del="${i}" title="Delete headline">Delete</button>
      </div></div>`).join('') || '<p class="muted">No headlines yet.</p>';
    if (kind) (list.querySelector(`[${kind}="${at}"]`) || $('[data-add-text]')).focus({ preventScroll: true });
    $$('[data-text-select]', list).forEach(b => b.addEventListener('click', () => { select(+b.dataset.textSelect); renderPreview(); }));
    $$('[data-text-del]', list).forEach(b => b.addEventListener('click', () => deleteText(+b.dataset.textDel)));
    $$('[data-text-dup]', list).forEach(b => b.addEventListener('click', () => duplicateText(+b.dataset.textDup)));
    $$('[data-text-str]', list).forEach(inp => inp.addEventListener('input', () => { texts[+inp.dataset.textStr].str = inp.value; select(+inp.dataset.textStr); renderPreview(); }));
    $$('[data-text-color]', list).forEach(inp => inp.addEventListener('input', () => { texts[+inp.dataset.textColor].color = inp.value; select(+inp.dataset.textColor); renderPreview(); }));
    $$('[data-text-size]', list).forEach(inp => inp.addEventListener('input', () => { texts[+inp.dataset.textSize].size = +inp.value / 100; select(+inp.dataset.textSize); renderPreview(); }));
    $$('[data-text-y]', list).forEach(inp => inp.addEventListener('input', () => { texts[+inp.dataset.textY].y = +inp.value / 100; select(+inp.dataset.textY); renderPreview(); }));
  }
  function select(index) {
    selectedText = index;
    $$('[data-text-select]').forEach(b => { const own = +b.dataset.textSelect === index; b.setAttribute('aria-pressed', String(own)); b.closest('.social-panel').style.outline = own ? '2px solid #ffb020' : ''; });
    syncTextControls();
  }
  // For changes in the number or order of the headlines.
  function changeTexts(label, message) {
    selectedText = Math.max(0, Math.min(selectedText, texts.length - 1));
    renderTextList(); renderPreview(); syncTextControls();
    history.commit(label);
    setStatus(message);
  }
  function deleteText(index) {
    if (!texts[index]) { setStatus('No headline selected.'); return; }
    texts.splice(index, 1);
    changeTexts('Delete headline', 'Headline deleted.');
  }
  function duplicateText(index) {
    const t = texts[index];
    if (!t) { setStatus('No headline selected.'); return; }
    texts.splice(index + 1, 0, { ...t, y: Math.min(0.95, t.y + 0.08) });
    selectedText = index + 1;
    changeTexts('Duplicate headline', 'Headline duplicated.');
  }
  function syncTextControls() {
    const t = texts[selectedText];
    const w = $('[data-text-weight]');
    if (w) w.value = t?.weight || '800';
    $$('[data-text-align]').forEach(b => { b.setAttribute('aria-pressed', String(t?.align === b.dataset.textAlign || (!t && b.dataset.textAlign === 'center'))); b.classList.toggle('primary-button', !!t && (t.align || 'center') === b.dataset.textAlign); });
  }
  const captionText = () => [$('[data-caption]').value.trim(), readHashtags($('[data-hashtags]').value).join(' ')].filter(Boolean).join('\n\n');
  function updateCaptionCounts() {
    const all = captionText(), tags = readHashtags($('[data-hashtags]').value).length;
    const characters = text => `${countCharacters(text)} ${countCharacters(text) === 1 ? 'character' : 'characters'}`;
    const limits = limitsUsed(all).filter(([name]) => name !== 'SEO description' && name !== 'YouTube title');
    $('[data-caption-counts]').textContent = `Caption: ${characters($('[data-caption]').value.trim())} · ${tags} ${tags === 1 ? 'hashtag' : 'hashtags'} · ${characters(all)} together. `
      + limits.map(([name, used, limit]) => `${name}: ${used} of ${limit}${used > limit ? `, ${used - limit} too many` : ''}`).join(' · ');
  }
  function refreshAll() { renderTextList(); syncTextControls(); renderPreview(); updateCaptionCounts(); }
  function stagePos(e) {
    const r = stage.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }
  function onStageDown(e) {
    if (tool === 'hand' && e.pointerType === 'touch') return; // It scrolls as everywhere else.
    if (tool === 'hand') { pan = { x: e.clientX, y: e.clientY, sl: wrap.scrollLeft, st: wrap.scrollTop }; stage.classList.add('panning'); try { stage.setPointerCapture(e.pointerId); } catch { /* a pointer that is gone */ } return; }
    const p = stagePos(e);
    if (tool === 'text') {
      const t = texts[selectedText];
      if (!t) { setStatus('Add a headline first.'); return; }
      moveText(p.x, p.y);
      renderTextList();
      history.commit('Place headline');
      setStatus('Headline placed.');
      return;
    }
    const best = headlineAt(p, e.pointerType === 'touch');
    if (best < 0) return;
    const [, pw, ph] = presetNow();
    select(best);
    renderPreview();
    drag = { dx: p.x - placed[best].x / pw, dy: p.y - placed[best].y / ph };
    try { stage.setPointerCapture(e.pointerId); } catch { /* a pointer that is gone */ }
  }
  // For the Select tool: the nearest headline, the top one of several below the pointer. A finger has to be close to it.
  function headlineAt(p, isFinger) {
    const [, pw, ph] = presetNow();
    let best = -1, nearest = isFinger ? 24 / stage.getBoundingClientRect().width : 0.35;
    placed.forEach((at, i) => {
      if (!at) return;
      const away = (value, from, length) => Math.max(from - value, value - from - length, 0);
      const d = Math.hypot(away(p.x * pw, at.left, at.width) / pw, away(p.y * ph, at.top, at.height) / ph);
      if (d < nearest || (d === 0 && nearest === 0)) { nearest = d; best = i; }
    });
    return best;
  }
  // Puts the selected headline at a place of the picture. It stops where it would leave the safe area.
  function moveText(x, y) {
    const t = texts[selectedText], [, pw, ph] = presetNow();
    t.x = Math.min(0.97, Math.max(0.03, x)); t.y = Math.min(0.97, Math.max(0.03, y));
    // How far several lines may go depends on the place that was asked for. The place where they stopped is asked for once
    // more, so that the next drawing and the export have them where they are shown now.
    for (let i = 0; i < 2; i++) {
      renderPreview();
      const at = placed[selectedText];
      if (!at) return;
      const isThere = Math.abs(at.x / pw - t.x) + Math.abs(at.y / ph - t.y) < 1e-4;
      t.x = at.x / pw; t.y = at.y / ph;
      if (isThere) return;
    }
  }
  function onStageMove(e) {
    if (pan) { wrap.scrollLeft = pan.sl - (e.clientX - pan.x); wrap.scrollTop = pan.st - (e.clientY - pan.y); return; }
    if (!drag || !texts[selectedText]) return;
    const p = stagePos(e);
    moveText(p.x - drag.dx, p.y - drag.dy);
  }
  function onStageUp() { if (drag) { drag = null; renderPreview(); renderTextList(); history.commit('Move headline'); } pan = null; stage.classList.remove('panning'); }
  scrollsExcept(stage, touch => tool === 'text' || (tool !== 'hand' && headlineAt(stagePos(touch), true) >= 0));
  stage.addEventListener('pointerdown', onStageDown);
  stage.addEventListener('pointermove', onStageMove);
  stage.addEventListener('pointerup', onStageUp);
  stage.addEventListener('pointercancel', onStageUp);

  let aside = ''; // what to say about the files that were dropped together with this one
  const openSubject = fileOpener(file => pictureOf(file, { side: 1600 }), text => setStatus(text + aside));
  async function loadSubject(file, others = '') {
    if (!file || !isPicture(file)) { setStatus('Choose an image file for the subject.'); return; }
    aside = others;
    const project = projects;
    await restored;
    const bmp = await openSubject(file);
    if (!bmp) return;
    if (project !== projects) { bmp.close?.(); setStatus(`${file.name} was not opened, because you went on to another design in the meantime. Open it again.` + others); return; }
    const { width, height } = bmp;
    subject = { name: file.name, bitmap: keptPicture(bmp) };
    renderPreview();
    history.commit('Picture');
    setStatus(`Subject loaded: ${file.name} (${width}×${height}).${others}`);
  }
  onFiles($('[data-subject]'), ([file]) => loadSubject(file));
  stage.addEventListener('dragover', e => e.preventDefault());
  // The app must not open the file in another tool as well.
  stage.addEventListener('drop', e => {
    e.preventDefault();
    e.stopPropagation();
    const files = [...(e.dataTransfer?.files || [])], file = files.find(isPicture);
    loadSubject(file, files.length > 1 ? ` Only ${file?.name} was taken, because a design has one subject.` : '');
  });

  for (const sel of ['[data-preset]', '[data-fit]', '[data-circle]', '[data-guides]', '[data-vignette]', '[data-bg-mode]', '[data-bg-a]', '[data-bg-b]', '[data-pattern]']) {
    $(sel).addEventListener('input', renderPreview);
    $(sel).addEventListener('change', renderPreview);
  }
  $('[data-add-text]').addEventListener('click', () => {
    selectedText = texts.push(headlineOf('New headline', 0.5)) - 1;
    changeTexts('Add headline', 'Headline added. Drag it on the preview to position it.');
  });
  $$('[data-text-align]').forEach(b => b.addEventListener('click', () => {
    const t = texts[selectedText]; if (!t) { setStatus('No headline selected.'); return; }
    t.align = b.dataset.textAlign;
    t.x = ALIGN_AT[t.align];
    renderPreview(); syncTextControls();
    history.commit('Align headline');
    setStatus(`Headline aligned ${t.align}.`);
  }));
  $('[data-text-weight]').addEventListener('input', () => { const t = texts[selectedText]; if (t) { t.weight = $('[data-text-weight]').value; renderPreview(); } });
  $('[data-caption]').addEventListener('input', updateCaptionCounts);
  $('[data-hashtags]').addEventListener('input', updateCaptionCounts);
  $('[data-copy-caption]').addEventListener('click', async () => {
    const out = captionText();
    if (!out) { setStatus('Write a caption first.'); return; }
    await copyAndSay(out, setStatus, 'Caption copied to the clipboard.');
  });

  // A stored design is shown before its picture has been read. Returns a sentence when the picture cannot be read.
  async function pictureRead() {
    if (subject && !subject.bitmap) { setStatus('Opening the picture of this design…'); await restored; }
    return subject && !subject.bitmap ? ' It has no picture, because that is no longer stored.' : '';
  }
  async function exportCurrent() {
    const note = await pictureRead(), [, width, height] = presetNow(), name = exportName(), since = offer.changes;
    offer.show(await imageBlob(compose(width, height)), name, { save: true, since });
    setStatus(`Exported ${name}.${note}`);
  }
  async function exportAll() {
    const note = await pictureRead();
    setStatus('Rendering every platform size…');
    const files = [];
    for (const [name, w, h] of PRESETS) files.push({ name: `${slug(name)}-${w}x${h}.png`, blob: await imageBlob(compose(w, h)) });
    const packed = await packageFiles(files, slug(designName, NAMING) || 'social-sizes');
    const a = links.link(packed.blob, packed.name, 'zip');
    document.body.append(a); a.click(); a.remove();
    setStatus(`Exported ${packed.name} with ${files.length} platform sizes.${note}`);
  }
  const exportBackdrop = document.createElement('div');
  exportBackdrop.className = 'create-backdrop';
  exportBackdrop.hidden = true;
  exportBackdrop.innerHTML = `<div class="create-dialog" role="dialog" aria-label="Download design"><h3>Download</h3><div data-dock-modal-body></div><div class="create-actions"><button type="button" class="button ghost-button" data-export-cancel>Cancel</button></div></div>`;
  $('.social-editor').append(exportBackdrop);
  exportBackdrop.querySelector('[data-dock-modal-body]').append($('[data-exp-current]')?.closest('.social-panel'));
  const openExportModal = makeDialog(exportBackdrop, { closer: '[data-export-cancel]' }).open;
  const exporting = run => () => run().catch(error => setStatus('Export failed: ' + reasonOf(error)));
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
    // With the title of the panel, which stands around this part.
    if (panel) (panel.closest('.dock-panel') || panel).scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  $$('[data-social-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.socialTool)));
  $('[data-undo-btn]').addEventListener('click', undo);
  $('[data-redo-btn]').addEventListener('click', redo);
  const setZoom = value => { zoom = value; renderPreview(); };
  const refit = () => { const [, pw, ph] = presetNow(); if (zoom === null && fitScale(pw, ph) !== fitted) renderPreview(); };
  const observer = new ResizeObserver(refit);
  observer.observe(wrap);
  window.addEventListener('resize', refit);
  stage.addEventListener('contextrestored', renderPreview);
  $('[data-zoom-slider]').addEventListener('input', e => setZoom(+e.target.value / 100));
  $('[data-zoom-fit]').addEventListener('click', () => setZoom(null));

  // create dialog
  const { open: openCreate, close: closeCreate } = makeDialog($('[data-create-backdrop]'), { closer: '[data-create-cancel]', first: '[data-create-name]', submit: '[data-create-go]' });
  $('[data-create-open]').addEventListener('click', openCreate);
  $('[data-create-open-subject]').addEventListener('click', () => { closeCreate(); $('[data-subject]').click(); });
  $('[data-create-go]').addEventListener('click', () => {
    autosave.startNew();
    projects++;
    designName = $('[data-create-name]').value.trim();
    $('[data-preset]').value = $('[data-create-preset]').value;
    $('[data-bg-mode]').value = $('[data-create-bg]').value;
    const headline = $('[data-create-headline]').value.trim();
    if (headline) { texts = [headlineOf(headline, 0.82)]; selectedText = 0; }
    closeCreate();
    refreshAll();
    history.commit('New design');
    const p = presetNow();
    setStatus(`New design: ${p[0]} (${p[1]}×${p[2]}).`);
  });

  // menubar
  bindMenus($('[data-menubar]'), act => {
    if (act.startsWith('preset:')) { $('[data-preset]').value = act.slice(7); renderPreview(); history.commit('Platform'); setStatus(`Platform: ${PRESETS[+act.slice(7)][0]}.`); }
    else if (act.startsWith('tool:')) setTool(act.slice(5));
    else if (act === 'create') openCreate();
    else if (act === 'open') $('[data-subject]').click();
    else if (act === 'exp-current') openExportModal();
    else if (act === 'exp-all') openExportModal();
    else if (act === 'undo') undo();
    else if (act === 'redo') redo();
    else if (act === 'add-text') $('[data-add-text]').click();
    else if (act === 'dup-text') duplicateText(selectedText);
    else if (act === 'del-text') deleteText(selectedText);
    else if (act === 'zoom-fit') setZoom(null);
    else if (act === 'zoom-100') setZoom(1);
    else if (act === 'guides') { $('[data-guides]').checked = !$('[data-guides]').checked; renderPreview(); history.commit('Guides'); }
    else if (act === 'shortcuts') setStatus(shortcuts.text() + ' Drag headlines on the preview.');
    else if (act === 'about') setStatus('Social Studio: one design exported at every platform size, with caption kit and safe-area guides. Undo covers design edits.');
  });

  // keyboard
  const shortcuts = bindShortcuts(host, [
    { keys: 'V', label: 'Select', run: () => setTool('select') },
    { keys: 'H', label: 'Hand', run: () => setTool('hand') },
    { keys: 'T', label: 'Text', run: () => setTool('text') },
    ...undoKeys(undo, redo),
  ]);

  refreshAll();
  history.reset();
  setStatus('Open a subject image or design on the gradient alone.');
  autosave.restore();

  return Object.assign(() => {
    autosave.close();
    openSubject.close();
    observer.disconnect();
    window.removeEventListener('resize', refit);
    shortcuts.dispose();
    links.clear();
  }, { restored });
}
