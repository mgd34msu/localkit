// Video Studio: timeline editor over the bundled ffmpeg engine, in the
// house editor chrome. Stack clips on a draggable timeline, trim/speed/
// volume/fades/rotate/flip per clip, crop and place overlay text by dragging
// on a preview that shows rotation and flips live, burn in subtitles, then
// export MP4/WebM/MKV/GIF, MP3 audio, or a PNG frame. New Project dialog
// sets the canvas aspect the timeline is letterboxed to. Undo history
// covers clip operations and edits. Preview uses <video>; rendering is ffmpeg.
import { icon } from './icons.js';
import { makeAutosaver, autosaveBlobPut, autosaveBlobGet, autosaveBlobDelete, autosaveBlobIds } from './autosave.js';
import { engineTask, playableDuration, pictureArgs, audioArgs } from './shared/media.js';
import { burnSubtitles } from './shared/subtitles.js';
import { bindMenus, bindShortcuts, esc, fileLinks, makeDialog, onFiles, takeFiles, undoKeys, VIDEOS } from './shared/studio.js';
const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const fmtT = s => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
const tempoChain = speed => {
  const parts = [];
  for (let v = speed; v > 2; v /= 2) parts.push('atempo=2');
  for (let v = speed; v < 0.5; v *= 2) parts.push('atempo=0.5');
  parts.push('atempo=' + speed.toFixed(4));
  return parts.join(',');
};
const even = n => Math.max(2, Math.round(n / 2) * 2);
const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
const MENUS = [
  ['File', [['New project…', 'create'], ['Add clips…', 'add'], ['Clear timeline', 'clear'], ['Export settings…', 'exp-settings'], ['Export timeline', 'export'], ['Export audio (MP3)', 'export-audio'], ['Save frame (PNG)', 'frame']]],
  ['Edit', [['Undo', 'undo'], ['Redo', 'redo'], ['Duplicate clip', 'dup'], ['Remove clip', 'del']]],
  ['Clip', [['Rotate left', 'rotl'], ['Rotate right', 'rotr'], ['Flip horizontal', 'fliph'], ['Flip vertical', 'flipv'], ['Move clip left', 'left'], ['Move clip right', 'right'], ['Crop tool', 'tool:crop'], ['Text tool', 'tool:text']]],
  ['View', [['Preview fit', 'pv:fit'], ['Preview 50%', 'pv:50'], ['Preview 100%', 'pv:100'], ['Hand tool', 'tool:hand']]],
  ['Project', [['Load subtitles (.srt)…', 'subs'], ['Toggle burn subtitles', 'burn-subs']]],
  ['Help', [['Keyboard shortcuts', 'shortcuts'], ['About Video Studio', 'about']]],
];

export function mountVideoStudio(host) {
  host.innerHTML = `<div class="widget-panel video-studio video-editor">
    <div class="editor-menubar" data-menubar>
      ${MENUS.map(([name, items]) => `<div class="menu"><button type="button" data-menu="${name}" aria-haspopup="true">${name}</button><div class="menu-list" hidden>${items.map(([label, act]) => `<button type="button" data-menu-action="${act}">${label}</button>`).join('')}</div></div>`).join('')}
      <span class="spacer"></span>
      <span data-export-result></span>
      <button type="button" class="button secondary-button" data-export-stop hidden>Stop export</button>
      <button type="button" class="button primary-button" data-export>Export timeline</button>
    </div>
    <div class="editor-contextbar" data-contextbar>
      <label style="margin:0">Preview <select data-preview-zoom><option value="fit">Fit</option><option value="50">50%</option><option value="100">100%</option></select></label>
    </div>
    <p role="status">Add video clips to build the timeline.</p>
    <div class="video-studio-layout">
      <div class="editor-toolbar video-toolbar" role="toolbar" aria-label="Editing tools">
        <button type="button" class="button button-ghost" data-video-tool="select" aria-pressed="true" title="Select and trim clips (V)">${icon('cursor', 20)}<span class="sr-only">Select</span></button>
        <button type="button" class="button button-ghost" data-video-tool="hand" aria-pressed="false" title="Hand tool: drag to pan the preview (H)">${icon('hand', 20)}<span class="sr-only">Hand</span></button>
        <button type="button" class="button button-ghost" data-video-tool="crop" aria-pressed="false" title="Crop: drag a rectangle on the preview (C)">${icon('crop', 20)}<span class="sr-only">Crop</span></button>
        <button type="button" class="button button-ghost" data-video-tool="text" aria-pressed="false" title="Overlay text: drag on the preview to place (T)">${icon('text', 20)}<span class="sr-only">Text</span></button>
        <button type="button" class="button button-ghost" data-video-tool="transform" aria-pressed="false" title="Speed, volume, fades, rotate, flip">${icon('transform', 20)}<span class="sr-only">Clip fx</span></button>
      </div>
      <div class="video-center-col">
        <div class="video-preview-wrap" data-preview-wrap>
          <div class="video-zoombox" data-zoombox>
            <div class="video-stage" data-stage>
              <video data-preview playsinline></video>
              <div class="crop-box" data-crop-box hidden></div>
              <div class="text-marker" data-text-marker hidden></div>
            </div>
          </div>
        </div>
        <div class="transport-bar">
          <button type="button" class="button secondary-button" data-play>Play</button>
          <button type="button" class="button secondary-button" data-stop>Stop</button>
          <button type="button" class="button secondary-button" data-step-back title="Back 1 second">−1s</button>
          <button type="button" class="button secondary-button" data-frame-back title="Previous frame">◀︎</button>
          <button type="button" class="button secondary-button" data-frame-fwd title="Next frame">▶︎</button>
          <button type="button" class="button secondary-button" data-step-fwd title="Forward 1 second">+1s</button>
          <input type="range" min="0" max="1000" value="0" data-seek aria-label="Seek" style="flex:1;min-width:120px">
          <span class="muted" data-time-display>0:00 / 0:00</span>
        </div>
        <p class="muted" data-timeline-info>Timeline empty.</p>
        <div class="timeline" data-timeline role="list" aria-label="Timeline clips"></div>
        <p class="hint">Drag timeline cards to reorder. Click a card to select it.</p>
      </div>
      <aside class="video-side">
        <div class="editor-group" style="margin-top:0"><strong>Selected clip</strong>
          <p class="muted" data-clip-info>No clip selected.</p>
          <div data-opt-video="select">
            <div class="widget-controls">
              <label>Trim start <input type="number" data-trim-start value="0" min="0" step="0.1"></label>
              <label>Trim end <input type="number" data-trim-end value="0" min="0" step="0.1"></label>
            </div>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-trim-set-start>Set start at playhead</button>
              <button type="button" class="button secondary-button" data-trim-set-end>Set end at playhead</button>
            </div>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-clip-left>Move clip left</button>
              <button type="button" class="button secondary-button" data-clip-right>Move clip right</button>
              <button type="button" class="button secondary-button" data-clip-dup>Duplicate clip</button>
              <button type="button" class="button secondary-button" data-clip-del>Remove clip</button>
            </div>
          </div>
          <div data-opt-video="transform" hidden>
            <label>Speed <input type="number" data-speed value="1" min="0.1" max="4" step="0.1"></label>
            <label>Volume % <input type="number" data-volume value="100" min="0" max="400"></label>
            <label>Fade in (s) <input type="number" data-fade-in value="0" min="0" max="30" step="0.5"></label>
            <label>Fade out (s) <input type="number" data-fade-out value="0" min="0" max="30" step="0.5"></label>
            <label class="switch"><input type="checkbox" data-mute><span></span> Mute clip audio</label>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-rot="-90">Rotate left</button>
              <button type="button" class="button secondary-button" data-rot="90">Rotate right</button>
              <button type="button" class="button secondary-button" data-flip="h">Flip H</button>
              <button type="button" class="button secondary-button" data-flip="v">Flip V</button>
            </div>
            <p class="hint">Rotation and flips preview live and bake into the export.</p>
          </div>
          <div data-opt-video="crop" hidden>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-crop-mode aria-pressed="false">Drag crop on preview</button>
              <button type="button" class="button secondary-button" data-clear-crop>Clear crop</button>
            </div>
            <p class="muted" data-crop-info>No crop set.</p>
            <label>Aspect preset <select data-crop-aspect>
              <option value="">Free drag</option>
              <option value="16:9">16:9 landscape</option>
              <option value="9:16">9:16 portrait</option>
              <option value="1:1">Square 1:1</option>
              <option value="4:3">4:3</option>
              <option value="3:4">3:4 portrait</option>
            </select></label>
            <p class="hint">Drag a rectangle on the preview. An aspect preset keeps that ratio.</p>
          </div>
          <div data-opt-video="text" hidden>
            <label>Overlay text <input type="text" data-overlay-text placeholder="Lower-third text"></label>
            <label>Text size <input type="number" data-overlay-size value="42" min="10" max="200"></label>
            <label>Text color <input type="color" data-overlay-color value="#ffffff"></label>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-place-text aria-pressed="false">Place text (drag on preview)</button>
              <button type="button" class="button secondary-button" data-clear-text>Clear text</button>
            </div>
            <p class="hint">Drag on the preview to place the text, then drag it to move.</p>
          </div>
          <div data-opt-video="hand" hidden>
            <p class="hint">Hand tool: drag to pan the preview when zoomed past Fit.</p>
          </div>
        </div>
        <div class="editor-group"><strong>Project</strong>
          <p class="muted" data-project-info>No project aspect set; exports letterbox to the first clip.</p>
          <label>Add clips <input type="file" accept="${VIDEOS}" multiple data-add-clips></label>
          <label>Subtitle (.srt) <input type="file" accept=".srt,.vtt" data-sub-file></label>
          <label class="switch"><input type="checkbox" data-burn-subs><span></span> Burn subtitles</label>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-create-open>New project…</button>
            <button type="button" class="button secondary-button" data-clear-clips>Clear timeline</button>
          </div>
        </div>
        <div class="editor-group"><strong>Export</strong>
          <label>Resolution <select data-resolution><option value="orig">Original</option><option value="1080">1080p</option><option value="720">720p</option><option value="480">480p</option></select></label>
          <label>Format <select data-format><option value="mp4">MP4</option><option value="webm">WebM</option><option value="mkv">MKV</option><option value="gif">GIF</option></select></label>
          <label>Quality (CRF, lower is better) <input type="number" data-crf value="23" min="0" max="51"></label>
          <label>Export filename <input type="text" data-export-name value="video-studio"></label>
          <progress data-export-progress max="100" value="0" style="width:100%" hidden></progress>
          <div class="widget-controls">
            <button type="button" class="button primary-button" data-export2>Export timeline</button>
            <button type="button" class="button secondary-button" data-export-audio>Export audio (MP3)</button>
            <button type="button" class="button secondary-button" data-export-frame>Save frame (PNG)</button>
            <span data-export-link></span>
          </div>
          <p class="muted" data-export-status>Exports render on this device with ffmpeg.</p>
        </div>
      </aside>
    </div>
    <div class="create-dialog video-create-dialog" data-create-dialog hidden>
      <div class="create-panel" role="dialog" aria-label="Create new video project">
        <div class="create-head"><strong>New project</strong><button type="button" class="icon-button" data-create-close aria-label="Close">✕</button></div>
        <div class="create-body"><div>
          <div class="create-tabs" role="tablist">
            <button type="button" role="tab" data-create-tab="aspect" aria-pressed="true">Aspect</button>
            <button type="button" role="tab" data-create-tab="custom" aria-pressed="false">Custom</button>
          </div>
          <div class="create-presets" data-create-presets></div>
          <p class="hint" data-create-summary></p>
        </div>
        <div>
          <label>Project name <input type="text" data-create-name value="Untitled video"></label>
          <label>Aspect width <input type="number" data-create-aw min="1" max="16" step="1" value="16"></label>
          <label>Aspect height <input type="number" data-create-ah min="1" max="16" step="1" value="9"></label>
          <label>Export height <select data-create-res><option value="1080">1080p</option><option value="720">720p</option><option value="480">480p</option><option value="orig">Match first clip</option></select></label>
          <p class="hint">Clips are scaled and letterboxed to this aspect on export. Creating a project clears the current timeline (Undo is not kept across projects).</p>
          <div class="widget-controls">
            <button type="button" class="button button-primary" data-create-go>Create project</button>
            <button type="button" class="button secondary-button" data-create-open-clips>Open clips instead</button>
          </div>
        </div></div>
      </div>
    </div>
  </div>`;
  const $ = sel => host.querySelector(sel);
  const status = host.querySelector('[role=status]');
  const say = text => { status.textContent = text; };
  const links = fileLinks();
  const video = $('[data-preview]');
  const stageEl = $('[data-stage]');
  let clips = [];
  let selected = -1;
  let subFile = null;
  let controller = new AbortController();
  let cropDrag = null, textDrag = null, panDrag = null;
  let placingText = false;
  let cropArmed = false;
  let videoTool = 'select';
  let project = null; // {name, aspect: number|null, res: string}
  let past = [], future = [];
  let clipCount = 0;
  const clip = () => clips[selected] || null;
  const segLen = c => Math.max(0.1, (c.trimEnd ?? c.duration) - (c.trimStart || 0));
  const snap = () => ({
    clips: clips.map(c => ({ ...c, crop: c.crop ? { ...c.crop } : null, text: c.text ? { ...c.text } : null })),
    selected,
  });
  const restoreSnap = s => {
    const keep = new Set(s.clips.map(c => c.url));
    clips.forEach(c => { if (!keep.has(c.url)) URL.revokeObjectURL(c.url); });
    clips = s.clips.map(c => ({ ...c, crop: c.crop ? { ...c.crop } : null, text: c.text ? { ...c.text } : null }));
    selected = clampN(s.selected, -1, clips.length - 1);
  };
  // Each source file is stored once, under an id that its clips share, and never written again: a restored clip reads the
  // stored file. Version 1.1.0 stored the clips by position and without a fileId.
  const fileIds = new Map(); // File -> id
  let storedSubs = null;
  const storedId = (meta, i) => meta.fileId || `video-clip-${i}`;
  const storeFile = async file => {
    if (!fileIds.has(file)) fileIds.set(file, `video-clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    const id = fileIds.get(file);
    if ((await autosaveBlobGet(id).catch(() => null))?.size !== file.size) await autosaveBlobPut(id, file);
    return id;
  };
  // Deletes files that neither the timeline, nor Undo and Redo, nor the stored project, nor the one that is about to
  // replace it needs. The first time it also looks for files that earlier visits left behind: those older than a day,
  // because a new one may belong to another tab.
  let lookedForOld = false;
  const deleteUnused = async next => {
    const saved = autosave.load()?.clips;
    if (!saved) return;
    const old = lookedForOld ? [] : (await autosaveBlobIds('video-clip-')).filter(id => Date.now() - id.split('-')[2] > 86400000);
    lookedForOld = true;
    const kept = [clips, ...[...past, ...future].map(step => step.snap.clips)].flat();
    const used = new Set([...[...saved, ...next].map(storedId), ...kept.map(c => fileIds.get(c.file))]);
    const mine = [...fileIds].filter(([, id]) => !used.has(id));
    mine.forEach(([file]) => fileIds.delete(file));
    await Promise.all([...old.filter(id => !used.has(id)), ...mine.map(([, id]) => id)].map(autosaveBlobDelete));
  };
  const autosave = makeAutosaver('autosave-video', async () => {
    if (!clips.length) return null;
    const metas = [];
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      metas.push({
        fileId: await storeFile(c.file), name: c.name, duration: c.duration, w: c.w, h: c.h,
        trimStart: c.trimStart, trimEnd: c.trimEnd, speed: c.speed, volume: c.volume,
        fadeIn: c.fadeIn, fadeOut: c.fadeOut, mute: c.mute, rot: c.rot,
        flipH: c.flipH, flipV: c.flipV,
        crop: c.crop ? { ...c.crop } : null, text: c.text ? { ...c.text } : null,
      });
    }
    if (subFile && subFile !== storedSubs) { const file = subFile; await autosaveBlobPut('video-subs', file); storedSubs = file; }
    await deleteUnused(metas).catch(() => {});
    const val = sel => $(sel)?.value;
    return {
      clips: metas, selected, subName: subFile ? subFile.name : null,
      fields: {
        resolution: val('[data-resolution]'), format: val('[data-format]'),
        crf: val('[data-crf]'), exportName: val('[data-export-name]'),
        burnSubs: $('[data-burn-subs]')?.checked || false,
      },
    };
  });
  const syncHistBtns = () => {};
  const pushHistory = label => { past.push({ label, snap: snap() }); if (past.length > 25) past.shift(); future = []; syncHistBtns(); };
  const undo = () => { if (!past.length) return; const prev = past.pop(); future.push({ label: prev.label, snap: snap() }); restoreSnap(prev.snap); syncHistBtns(); refreshSelection(); say('Undo: ' + prev.label); };
  const redo = () => { if (!future.length) return; const nxt = future.pop(); past.push({ label: nxt.label, snap: snap() }); restoreSnap(nxt.snap); syncHistBtns(); refreshSelection(); say('Redo: ' + nxt.label); };
  const probeVideo = file => new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    const url = URL.createObjectURL(file);
    const done = () => { URL.revokeObjectURL(url); v.removeAttribute('src'); };
    v.onloadedmetadata = async () => { const duration = await playableDuration(v); resolve({ duration: duration || 0, w: v.videoWidth || 640, h: v.videoHeight || 360 }); done(); };
    v.onerror = () => { reject(new Error('probe')); done(); };
    v.src = url;
  });
  const makeThumb = async c => {
    try {
      const v = document.createElement('video');
      v.muted = true;
      v.src = c.url;
      await new Promise(res => { v.onloadedmetadata = res; setTimeout(res, 4000); });
      v.currentTime = Math.min(c.duration * 0.25, Math.max(0, c.duration - 0.2));
      await new Promise(res => { v.onseeked = res; setTimeout(res, 3000); });
      const canvas = mkCanvas(160, Math.max(1, Math.round(160 * c.h / c.w)));
      canvas.getContext('2d').drawImage(v, 0, 0, canvas.width, canvas.height);
      c.thumb = canvas.toDataURL('image/jpeg', 0.7);
      renderTimeline();
    } catch { c.thumb = ''; }
  };
  const totalDuration = () => clips.reduce((a, c) => a + segLen(c), 0);
  const renderTimeline = () => {
    const tl = $('[data-timeline]');
    tl.innerHTML = clips.map((c, i) => `<div class="clip-card ${i === selected ? 'is-active' : ''}" role="listitem" data-clip="${i}" tabindex="0" draggable="true" title="Drag to reorder">
      ${c.thumb ? `<img src="${c.thumb}" alt="">` : '<div class="clip-thumb-ph">Video</div>'}
      <strong>${i + 1}. ${esc(c.name)}</strong>
      <small>${fmtT(segLen(c))} · ${c.w}×${c.h}${c.crop ? ' · cropped' : ''}${c.text ? ' · text' : ''}${c.rot ? ` · ${c.rot}°` : ''}${c.speed !== 1 ? ` · ${c.speed}×` : ''}</small>
    </div>`).join('') || '<p class="muted">Timeline empty. Add clips in the Project panel.</p>';
    tl.querySelectorAll('[data-clip]').forEach(card => {
      card.addEventListener('click', () => selectClip(Number(card.dataset.clip)));
      card.addEventListener('keydown', e => { if (e.key === 'Enter') selectClip(Number(card.dataset.clip)); });
      card.addEventListener('dragstart', event => { event.dataTransfer.setData('text/plain', card.dataset.clip); event.dataTransfer.effectAllowed = 'move'; });
      card.addEventListener('dragover', event => { event.preventDefault(); card.classList.add('is-drop'); });
      card.addEventListener('dragleave', () => card.classList.remove('is-drop'));
      card.addEventListener('drop', event => {
        event.preventDefault();
        card.classList.remove('is-drop');
        const from = Number(event.dataTransfer.getData('text/plain'));
        const to = Number(card.dataset.clip);
        if (Number.isFinite(from) && from !== to) moveClipTo(from, to);
      });
    });
    $('[data-timeline-info]').textContent = clips.length ? `Timeline: ${clips.length} clip${clips.length === 1 ? '' : 's'} · ${fmtT(totalDuration())} total${selected >= 0 ? ` · clip ${selected + 1} selected` : ''}` : 'Timeline empty.';
    syncHistBtns();
    autosave.schedule();
  };
  const applyStageTransform = () => {
    const c = clip();
    const rot = c?.rot || 0;
    const fx = c?.flipH ? -1 : 1;
    const fy = c?.flipV ? -1 : 1;
    let extra = 1;
    if ((rot === 90 || rot === 270) && c) extra = clampN(c.h / Math.max(1, c.w), 0.2, 1);
    stageEl.style.transform = `rotate(${rot}deg) scale(${(fx * extra).toFixed(4)}, ${(fy * extra).toFixed(4)})`;
  };
  const updateTimeDisplay = () => {
    const c = clip();
    const cur = video.currentTime || 0;
    const dur = c ? c.duration : 0;
    $('[data-time-display]').textContent = `${fmtT(cur)} / ${fmtT(dur)}${c ? ` · clip ${selected + 1}/${clips.length}` : ''}`;
    const seek = $('[data-seek]');
    if (document.activeElement !== seek) seek.value = dur > 0 ? String(Math.round(cur / dur * 1000)) : '0';
  };
  const selectClip = i => {
    selected = clampN(i, -1, clips.length - 1);
    const c = clip();
    renderTimeline();
    if (!c) {
      video.removeAttribute('src');
      video.load();
      $('[data-clip-info]').textContent = clips.length ? 'No clip selected.' : 'No clip selected.';
      updateCropUi();
      updateTextMarker();
      applyStageTransform();
      updateTimeDisplay();
      return;
    }
    if (video.getAttribute('src') !== c.url) video.src = c.url;
    video.currentTime = c.trimStart || 0;
    $('[data-clip-info]').textContent = `${c.name} · ${c.w}×${c.h} · ${fmtT(c.duration)}${c.hasAudio === false ? ' · no audio track detected' : ''}${c.rot ? ` · rotated ${c.rot}°` : ''}`;
    $('[data-trim-start]').value = c.trimStart || 0;
    $('[data-trim-end]').value = c.trimEnd ?? c.duration;
    $('[data-speed]').value = c.speed;
    $('[data-volume]').value = Math.round(c.volume * 100);
    $('[data-fade-in]').value = c.fadeIn;
    $('[data-fade-out]').value = c.fadeOut;
    $('[data-mute]').checked = c.mute;
    $('[data-overlay-text]').value = c.text?.str || '';
    $('[data-overlay-size]').value = c.text?.size || 42;
    $('[data-overlay-color]').value = c.text?.color || '#ffffff';
    updateCropUi();
    updateTextMarker();
    applyStageTransform();
    updateTimeDisplay();
  };
  const refreshSelection = () => {
    const keep = selected;
    selectClip(keep >= 0 ? keep : clips.length - 1);
    renderTimeline();
  };
  const updateCropUi = () => {
    const c = clip();
    const box = $('[data-crop-box]');
    if (!c?.crop) { box.hidden = true; $('[data-crop-info]').textContent = 'No crop set.'; return; }
    box.hidden = false;
    box.style.left = c.crop.x * 100 + '%';
    box.style.top = c.crop.y * 100 + '%';
    box.style.width = c.crop.w * 100 + '%';
    box.style.height = c.crop.h * 100 + '%';
    $('[data-crop-info]').textContent = `Crop ${Math.round(c.crop.x * 100)}%,${Math.round(c.crop.y * 100)}% → ${Math.round((c.crop.x + c.crop.w) * 100)}%,${Math.round((c.crop.y + c.crop.h) * 100)}%`;
  };
  const updateTextMarker = () => {
    const c = clip();
    const m = $('[data-text-marker]');
    if (!c?.text) { m.hidden = true; return; }
    m.hidden = false;
    m.textContent = c.text.str || 'Text';
    m.style.left = c.text.x * 100 + '%';
    m.style.top = c.text.y * 100 + '%';
    m.style.color = c.text.color;
    m.style.fontSize = Math.max(10, c.text.size * 0.55) + 'px';
  };
  const relPos = event => {
    const rect = stageEl.getBoundingClientRect();
    const c = clip();
    const rot = c?.rot || 0;
    const th = rot * Math.PI / 180;
    const cos = Math.round(Math.cos(th)), sin = Math.round(Math.sin(th));
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = event.clientY - (rect.top + rect.height / 2);
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    const dispW = stageEl.offsetWidth || rect.width;
    const dispH = stageEl.offsetHeight || rect.height;
    return {
      x: clampN((lx + dispW / 2) / dispW, 0, 1),
      y: clampN((ly + dispH / 2) / dispH, 0, 1),
    };
  };
  onFiles($('[data-add-clips]'), async files => {
    pushHistory('Add clips');
    let added = 0;
    for (const file of files) {
      try {
        const meta = await probeVideo(file);
        const c = {
          file, name: file.name, url: links.url(file, 'clip ' + (++clipCount)),
          duration: meta.duration, w: meta.w, h: meta.h,
          trimStart: 0, trimEnd: meta.duration, speed: 1, volume: 1,
          fadeIn: 0, fadeOut: 0, mute: false, rot: 0, flipH: false, flipV: false,
          crop: null, text: null, thumb: '',
        };
        clips.push(c);
        added++;
        makeThumb(c);
        if (selected < 0) selected = clips.length - 1;
      } catch { say('Could not read ' + file.name + '.'); }
    }
    renderTimeline();
    if (clips.length) selectClip(Math.max(0, selected));
    if (added) say(`Added ${added} clip${added === 1 ? '' : 's'} — timeline ${fmtT(totalDuration())}.`);
  });
  const clearTimeline = (revoke = false) => {
    if (revoke) clips.forEach(c => URL.revokeObjectURL(c.url));
    clips = [];
    selected = -1;
    video.removeAttribute('src');
    video.load();
    $('[data-clip-info]').textContent = 'No clip selected.';
    updateCropUi();
    updateTextMarker();
    applyStageTransform();
    renderTimeline();
    updateTimeDisplay();
  };
  $('[data-clear-clips]').addEventListener('click', () => {
    if (!clips.length) { say('Timeline already empty.'); return; }
    pushHistory('Clear timeline');
    clearTimeline(false);
    say('Timeline cleared. Undo restores it.');
  });
  $('[data-sub-file]').addEventListener('change', event => {
    [subFile = null] = takeFiles(event.target, { keep: true });
    say(subFile ? 'Subtitles loaded: ' + subFile.name + '. Tick Burn subtitles to render them in.' : 'Subtitles cleared.');
  });
  const setPlaying = playing => {
    const c = clip();
    if (!c) return;
    if (playing) {
      if (video.currentTime < (c.trimStart || 0) || video.currentTime >= (c.trimEnd ?? c.duration)) video.currentTime = c.trimStart || 0;
      video.play().catch(() => {});
      $('[data-play]').textContent = 'Pause';
    } else {
      video.pause();
      $('[data-play]').textContent = 'Play';
    }
  };
  $('[data-play]').addEventListener('click', () => setPlaying(video.paused));
  $('[data-stop]').addEventListener('click', () => { const c = clip(); video.pause(); $('[data-play]').textContent = 'Play'; if (c) video.currentTime = c.trimStart || 0; updateTimeDisplay(); });
  video.addEventListener('timeupdate', updateTimeDisplay);
  video.addEventListener('loadedmetadata', updateTimeDisplay);
  video.addEventListener('ended', () => { $('[data-play]').textContent = 'Play'; });
  $('[data-seek]').addEventListener('input', e => {
    const c = clip();
    if (!c || !c.duration) return;
    video.currentTime = Number(e.target.value) / 1000 * c.duration;
    updateTimeDisplay();
  });
  const stepBy = d => { const c = clip(); if (!c) return; video.pause(); $('[data-play]').textContent = 'Play'; video.currentTime = clampN((video.currentTime || 0) + d, 0, c.duration || 0); updateTimeDisplay(); };
  $('[data-step-back]').addEventListener('click', () => stepBy(-1));
  $('[data-step-fwd]').addEventListener('click', () => stepBy(1));
  $('[data-frame-back]').addEventListener('click', () => stepBy(-1 / 30));
  $('[data-frame-fwd]').addEventListener('click', () => stepBy(1 / 30));
  const num = sel => Number($(sel).value) || 0;
  $('[data-trim-start]').addEventListener('change', e => {
    const c = clip(); if (!c) return;
    pushHistory('Trim start');
    c.trimStart = clampN(num('[data-trim-start]'), 0, Math.max(0, (c.trimEnd ?? c.duration) - 0.1));
    if (c.trimEnd <= c.trimStart) c.trimEnd = Math.min(c.duration, c.trimStart + 0.5);
    e.target.value = c.trimStart; $('[data-trim-end]').value = c.trimEnd; video.currentTime = c.trimStart; renderTimeline();
  });
  $('[data-trim-end]').addEventListener('change', e => {
    const c = clip(); if (!c) return;
    pushHistory('Trim end');
    c.trimEnd = clampN(num('[data-trim-end]'), (c.trimStart || 0) + 0.1, c.duration);
    e.target.value = c.trimEnd; renderTimeline();
  });
  $('[data-trim-set-start]').addEventListener('click', () => {
    const c = clip(); if (!c) return;
    pushHistory('Trim start at playhead');
    c.trimStart = clampN(video.currentTime || 0, 0, Math.max(0, (c.trimEnd ?? c.duration) - 0.1));
    if (c.trimEnd <= c.trimStart) c.trimEnd = Math.min(c.duration, c.trimStart + 0.5);
    $('[data-trim-start]').value = c.trimStart; $('[data-trim-end]').value = c.trimEnd;
    renderTimeline();
    say('Trim start set at ' + fmtT(c.trimStart) + '.');
  });
  $('[data-trim-set-end]').addEventListener('click', () => {
    const c = clip(); if (!c) return;
    pushHistory('Trim end at playhead');
    c.trimEnd = clampN(video.currentTime || 0, (c.trimStart || 0) + 0.1, c.duration);
    $('[data-trim-end]').value = c.trimEnd;
    renderTimeline();
    say('Trim end set at ' + fmtT(c.trimEnd) + '.');
  });
  $('[data-speed]').addEventListener('change', e => { const c = clip(); if (c) { pushHistory('Change speed'); c.speed = clampN(num('[data-speed]') || 1, 0.1, 4); e.target.value = c.speed; renderTimeline(); } });
  $('[data-volume]').addEventListener('change', e => { const c = clip(); if (c) { pushHistory('Change volume'); c.volume = Math.max(0, num('[data-volume]')) / 100; } });
  $('[data-fade-in]').addEventListener('change', e => { const c = clip(); if (c) { pushHistory('Fade in'); c.fadeIn = Math.max(0, num('[data-fade-in]')); } });
  $('[data-fade-out]').addEventListener('change', e => { const c = clip(); if (c) { pushHistory('Fade out'); c.fadeOut = Math.max(0, num('[data-fade-out]')); } });
  $('[data-mute]').addEventListener('change', e => { const c = clip(); if (c) { pushHistory('Mute clip'); c.mute = e.target.checked; } });
  const rotateBy = deg => {
    const c = clip();
    if (!c) return;
    pushHistory('Rotate clip');
    c.rot = (c.rot + deg + 360) % 360;
    applyStageTransform();
    $('[data-clip-info]').textContent = `${c.name} · ${c.w}×${c.h} · ${fmtT(c.duration)}${c.rot ? ` · rotated ${c.rot}°` : ''}`;
    renderTimeline();
    say('Rotation ' + c.rot + '° (applies on export).');
  };
  host.querySelectorAll('[data-rot]').forEach(btn => btn.addEventListener('click', () => rotateBy(Number(btn.dataset.rot))));
  const flipBy = dir => {
    const c = clip();
    if (!c) return;
    pushHistory('Flip clip');
    if (dir === 'h') c.flipH = !c.flipH; else c.flipV = !c.flipV;
    applyStageTransform();
    say('Flip ' + (dir === 'h' ? 'horizontal' : 'vertical') + ' ' + ((dir === 'h' ? c.flipH : c.flipV) ? 'on' : 'off') + '.');
  };
  host.querySelectorAll('[data-flip]').forEach(btn => btn.addEventListener('click', () => flipBy(btn.dataset.flip)));
  const moveClipTo = (from, to) => {
    if (from === to || from < 0 || to < 0 || from >= clips.length || to >= clips.length) return;
    pushHistory('Reorder clip');
    const [entry] = clips.splice(from, 1);
    clips.splice(to, 0, entry);
    selected = selected === from ? to : selected > from && selected <= to ? selected - 1 : selected < from && selected >= to ? selected + 1 : selected;
    renderTimeline();
    say(`Moved clip to position ${to + 1}.`);
  };
  const moveClip = dir => moveClipTo(selected, selected + dir);
  $('[data-clip-left]').addEventListener('click', () => moveClip(-1));
  $('[data-clip-right]').addEventListener('click', () => moveClip(1));
  const duplicateClip = () => {
    const c = clip();
    if (!c) return;
    pushHistory('Duplicate clip');
    clips.splice(selected + 1, 0, { ...c, name: c.name.replace(/\.[^.]+$/, '') + ' copy' + (c.file?.name.match(/\.[^.]+$/)?.[0] || ''), crop: c.crop ? { ...c.crop } : null, text: c.text ? { ...c.text } : null });
    selected++;
    selectClip(selected);
    say('Clip duplicated at position ' + (selected + 1) + '.');
  };
  $('[data-clip-dup]').addEventListener('click', duplicateClip);
  const deleteClip = () => {
    if (selected < 0) return;
    pushHistory('Remove clip');
    clips.splice(selected, 1);
    selected = Math.min(selected, clips.length - 1);
    if (clips.length) selectClip(selected);
    else { $('[data-clip-info]').textContent = 'No clip selected.'; video.removeAttribute('src'); video.load(); renderTimeline(); }
    say('Clip removed. Undo restores it.');
  };
  $('[data-clip-del]').addEventListener('click', deleteClip);
  const setVideoTool = next => {
    videoTool = next;
    host.querySelectorAll('[data-video-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.videoTool === next)));
    host.querySelectorAll('[data-opt-video]').forEach(el => { el.hidden = el.dataset.optVideo !== next; });
    $('[data-preview-wrap]').style.cursor = next === 'hand' ? 'grab' : '';
  };
  host.querySelectorAll('[data-video-tool]').forEach(btn => btn.addEventListener('click', () => setVideoTool(btn.dataset.videoTool)));
  $('[data-preview-zoom]').addEventListener('change', e => {
    const v = e.target.value;
    const box = $('[data-zoombox]');
    box.style.width = v === 'fit' ? '100%' : v + '%';
    box.style.maxWidth = v === 'fit' ? '' : 'none';
    const c = clip();
    if (v === '100' && c) box.style.width = c.w + 'px';
  });
  $('[data-crop-mode]').addEventListener('click', e => {
    cropArmed = !cropArmed;
    e.currentTarget.setAttribute('aria-pressed', String(cropArmed));
    say(cropArmed ? 'Crop drag armed: drag a rectangle on the preview.' : 'Crop drag off.');
  });
  $('[data-clear-crop]').addEventListener('click', () => { const c = clip(); if (!c) return; pushHistory('Clear crop'); c.crop = null; updateCropUi(); renderTimeline(); });
  $('[data-place-text]').addEventListener('click', e => {
    placingText = !placingText;
    e.currentTarget.setAttribute('aria-pressed', String(placingText));
    say(placingText ? 'Text placement on: drag on the preview to place the overlay text.' : 'Text placement off.');
  });
  $('[data-clear-text]').addEventListener('click', () => { const c = clip(); if (!c) return; pushHistory('Clear text'); c.text = null; updateTextMarker(); renderTimeline(); });
  const fitCropAspect = (x0, y0, p) => {
    const sel = $('[data-crop-aspect]')?.value || '';
    if (!sel) return { x: Math.min(x0, p.x), y: Math.min(y0, p.y), w: Math.abs(p.x - x0), h: Math.abs(p.y - y0) };
    const [aw, ah] = sel.split(':').map(Number);
    const videoAspect = (clip()?.w || 16) / Math.max(1, clip()?.h || 9);
    const target = (aw / ah) / videoAspect; // h/w ratio in relative coords
    let w = Math.abs(p.x - x0);
    let h = w / target;
    if (h > Math.abs(p.y - y0) && Math.abs(p.y - y0) > 0.01) { h = Math.abs(p.y - y0); w = h * target; }
    const x = p.x >= x0 ? x0 : Math.max(0, x0 - w);
    const y = p.y >= y0 ? y0 : Math.max(0, y0 - h);
    return { x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) };
  };
  $('[data-preview-wrap]').addEventListener('pointerdown', event => {
    const c = clip();
    if (!c || event.target.closest('button')) return;
    const p = relPos(event);
    try { $('[data-preview-wrap]').setPointerCapture(event.pointerId); } catch { /* synthetic */ }
    if (videoTool === 'hand') {
      const wrapEl = $('[data-preview-wrap]');
      panDrag = { x: event.clientX, y: event.clientY, sl: wrapEl.scrollLeft, st: wrapEl.scrollTop };
      return;
    }
    if ((videoTool === 'crop' && cropArmed) || event.target.closest('[data-crop-box]')) {
      pushHistory('Crop clip');
      cropDrag = { x0: p.x, y0: p.y };
      return;
    }
    if (videoTool === 'text' && placingText) {
      const str = $('[data-overlay-text]').value.trim();
      if (!str) { say('Type overlay text first.'); return; }
      pushHistory('Place text');
      c.text = { str, size: Number($('[data-overlay-size]').value) || 42, color: $('[data-overlay-color]').value, x: p.x, y: p.y };
      textDrag = { x: p.x, y: p.y, pushed: true };
      updateTextMarker();
      renderTimeline();
      return;
    }
    if (c.text && event.target.closest('[data-text-marker]')) {
      textDrag = { x: c.text.x, y: c.text.y, pushed: false };
      textDrag.offX = p.x - c.text.x;
      textDrag.offY = p.y - c.text.y;
    }
  });
  $('[data-preview-wrap]').addEventListener('pointermove', event => {
    const c = clip();
    if (!c) return;
    if (panDrag) {
      const wrapEl = $('[data-preview-wrap]');
      wrapEl.scrollLeft = panDrag.sl - (event.clientX - panDrag.x);
      wrapEl.scrollTop = panDrag.st - (event.clientY - panDrag.y);
      return;
    }
    const p = relPos(event);
    if (cropDrag) {
      c.crop = fitCropAspect(cropDrag.x0, cropDrag.y0, p);
      updateCropUi();
    } else if (textDrag && c.text) {
      if (!textDrag.pushed) { pushHistory('Move text'); textDrag.pushed = true; }
      c.text.x = clampN(p.x - (textDrag.offX || 0), 0, 1);
      c.text.y = clampN(p.y - (textDrag.offY || 0), 0, 1);
      updateTextMarker();
    }
  });
  const endVDrag = () => {
    if (cropDrag) {
      const c = clip();
      if (c?.crop && (c.crop.w < 0.02 || c.crop.h < 0.02)) c.crop = null;
      cropDrag = null;
      updateCropUi();
      renderTimeline();
      if (c?.crop) say('Crop set. Clear crop removes it.');
    }
    textDrag = null;
    panDrag = null;
  };
  $('[data-preview-wrap]').addEventListener('pointerup', endVDrag);
  $('[data-preview-wrap]').addEventListener('pointercancel', endVDrag);
  $('[data-overlay-text]').addEventListener('change', () => {
    const c = clip();
    if (!c) return;
    const str = $('[data-overlay-text]').value.trim();
    pushHistory('Overlay text');
    if (str) c.text = { str, size: Number($('[data-overlay-size]').value) || 42, color: $('[data-overlay-color]').value, x: c.text?.x ?? 0.5, y: c.text?.y ?? 0.85 };
    else c.text = null;
    updateTextMarker();
    renderTimeline();
  });
  $('[data-overlay-size]').addEventListener('change', () => { const c = clip(); if (c?.text) { pushHistory('Text size'); c.text.size = Number($('[data-overlay-size]').value) || 42; updateTextMarker(); } });
  $('[data-overlay-color]').addEventListener('change', () => { const c = clip(); if (c?.text) { pushHistory('Text color'); c.text.color = $('[data-overlay-color]').value; updateTextMarker(); } });
  const outDims = c => {
    let w = c.crop ? c.w * c.crop.w : c.w;
    let h = c.crop ? c.h * c.crop.h : c.h;
    if (c.rot === 90 || c.rot === 270) [w, h] = [h, w];
    const res = $('[data-resolution]').value;
    if (project?.aspect) {
      const targetH = res !== 'orig' ? Number(res) : even(h);
      return { w: even(targetH * project.aspect), h: even(targetH) };
    }
    if (res !== 'orig') {
      const targetH = Number(res);
      w = even(w * targetH / h);
      h = targetH;
    }
    return { w: even(w), h: even(h) };
  };
  const textPngFor = c => {
    const { w, h } = outDims(clips[0] || c);
    const canvas = mkCanvas(w, h);
    const ctx = canvas.getContext('2d');
    const size = Math.round(c.text.size * (w / c.w));
    ctx.font = `700 ${size}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = Math.max(2, size / 10);
    ctx.fillStyle = c.text.color;
    ctx.fillText(c.text.str, c.text.x * w, c.text.y * h);
    return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  };
  const exportStop = $('[data-export-stop]');
  const exportStatus = text => { $('[data-export-status]').textContent = text; };
  const setExportProgress = text => {
    const bar = $('[data-export-progress]');
    const m = String(text || '').match(/(\d+(?:\.\d+)?)\s*%/);
    if (m) { bar.hidden = false; bar.value = Math.round(Number(m[1])); }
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
    return link;
  };
  const exportBaseName = () => (($('[data-export-name]').value.trim() || 'video-studio').replace(/\.(mp4|webm|mkv|gif|mp3)$/i, '').trim() || 'video-studio');
  // One job runs at a time, and a new one ends the one before.
  const startJob = () => {
    controller.abort();
    exportStop.hidden = false;
    return controller = new AbortController();
  };
  const endJob = run => { if (run === controller) exportStop.hidden = true; };
  const runExport = async ({ audioOnly = false } = {}) => {
    if (!clips.length) { say('Add clips first.'); return; }
    const format = audioOnly ? 'mp3' : $('[data-format]').value;
    const crf = clampN(Number($('[data-crf]').value) || 23, 0, 51);
    const burnSubs = !audioOnly && $('[data-burn-subs]').checked && subFile;
    exportStatus('Rendering with ffmpeg…');
    $('[data-export-progress]').hidden = false;
    $('[data-export-progress]').value = 0;
    const run = startJob();
    try {
      const textBlobs = [];
      const textInputOf = new Map();
      for (let i = 0; i < clips.length; i++) {
        if (clips[i].text?.str) {
          const blob = await textPngFor(clips[i]);
          textInputOf.set(i, clips.length + textBlobs.length);
          textBlobs.push(new File([blob], 'text' + i + '.png'));
        }
      }
      const files = [...clips.map(c => c.file), ...textBlobs];
      const result = await engineTask(files, async job => {
        const hasAudio = [];
        for (let i = 0; i < clips.length; i++) {
          const info = await job.probe(job.names[i]);
          hasAudio.push(info.streams.some(s => s.codec_type === 'audio'));
        }
        const target = outDims(clips[0]);
        const parts = [];
        clips.forEach((c, i) => {
          const S = (c.trimStart || 0).toFixed(3);
          const E = (c.trimEnd ?? c.duration).toFixed(3);
          if (!audioOnly) {
            const vf = [`[${i}:v]trim=start=${S}:end=${E}`, 'setpts=PTS-STARTPTS'];
            if (c.crop && c.crop.w > 0.01 && c.crop.h > 0.01) {
              vf.push(`crop=iw*${c.crop.w.toFixed(4)}:ih*${c.crop.h.toFixed(4)}:iw*${c.crop.x.toFixed(4)}:ih*${c.crop.y.toFixed(4)}`);
            }
            if (c.rot === 90) vf.push('transpose=1');
            else if (c.rot === 180) vf.push('hflip', 'vflip');
            else if (c.rot === 270) vf.push('transpose=2');
            if (c.flipH && c.rot !== 180) vf.push('hflip');
            if (c.flipV && c.rot !== 180) vf.push('vflip');
            vf.push(`scale=${target.w}:${target.h}:force_original_aspect_ratio=decrease`, `pad=${target.w}:${target.h}:(ow-iw)/2:(oh-ih)/2`);
            vf.push('setsar=1', 'fps=30', 'settb=AVTB', `setpts=PTS/${c.speed.toFixed(4)}`, 'format=yuv420p');
            const joined = vf.join(',');
            if (textInputOf.has(i)) {
              parts.push(`${joined}[vpre${i}]`);
              parts.push(`[vpre${i}][${textInputOf.get(i)}:v]overlay=0:0:eof_action=pass[v${i}]`);
            } else parts.push(`${joined}[v${i}]`);
          }
          const durOut = segLen(c) / c.speed;
          if (hasAudio[i]) {
            const af = [`[${i}:a]atrim=start=${S}:end=${E}`, 'asetpts=PTS-STARTPTS', tempoChain(c.speed), `volume=${c.mute ? 0 : c.volume}`];
            if (c.fadeIn > 0) af.push(`afade=t=in:st=0:d=${(c.fadeIn / c.speed).toFixed(3)}`);
            if (c.fadeOut > 0) af.push(`afade=t=out:st=${Math.max(0, durOut - c.fadeOut / c.speed).toFixed(3)}:d=${(c.fadeOut / c.speed).toFixed(3)}`);
            af.push('aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo');
            parts.push(`${af.join(',')}[a${i}]`);
          } else {
            parts.push(`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${durOut.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`);
          }
        });
        const n = clips.length;
        const concatInputs = clips.map((_, i) => (audioOnly ? `[a${i}]` : `[v${i}][a${i}]`)).join('');
        if (audioOnly) parts.push(`${concatInputs}concat=n=${n}:v=0:a=1[acat]`);
        else parts.push(`${concatInputs}concat=n=${n}:v=1:a=1[vcat][acat]`);
        let vLabel = 'vcat';
        if (!audioOnly && burnSubs) {
          parts.push(`[vcat]${await burnSubtitles(job, subFile, { width: target.w, height: target.h })}[vsub]`);
          vLabel = 'vsub';
        }
        if (!audioOnly && format === 'gif') {
          parts.push(`[${vLabel}]split[s0][s1]`);
          parts.push('[s0]palettegen=stats_mode=diff[p]');
          parts.push('[s1][p]paletteuse=dither=bayer:bayer_scale=3[vout]');
          vLabel = 'vout';
        }
        const outName = 'video-studio-out.' + format;
        const args = [];
        clips.forEach((_, i) => args.push('-i', job.names[i]));
        textBlobs.forEach((_, k) => args.push('-loop', '1', '-framerate', '30', '-i', job.names[clips.length + k]));
        args.push('-filter_complex', parts.join(';'));
        if (audioOnly) {
          args.push('-map', '[acat]', '-c:a', 'libmp3lame', '-b:a', '192k', outName);
        } else if (format === 'gif') {
          args.push('-map', `[${vLabel}]`, outName);
        } else if (format === 'webm') {
          args.push('-map', `[${vLabel}]`, '-map', '[acat]', ...pictureArgs('WebM', crf), ...audioArgs('WebM'), outName);
        } else {
          args.push('-map', `[${vLabel}]`, '-map', '[acat]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', outName);
        }
        await job.exec(args, { seconds: clips.reduce((total, c) => total + segLen(c) / c.speed, 0) });
        const data = await job.result(outName, { video: !audioOnly, audio: audioOnly });
        const mime = format === 'mp3' ? 'audio/mpeg' : format === 'gif' ? 'image/gif' : format === 'webm' ? 'video/webm' : format === 'mkv' ? 'video/x-matroska' : 'video/mp4';
        return new Blob([data], { type: mime });
      }, { signal: run.signal, progress: text => { exportStatus(text); setExportProgress(text); say(text); } });
      const name = exportBaseName() + '.' + format;
      $('[data-export-progress]').value = 100;
      showDownload(result, name);
      exportStatus('Exported ' + name + ' (' + (result.size / 1024).toFixed(0) + ' KB).');
      say('Export ready: ' + name);
    } catch (error) {
      if (run !== controller) return;
      if (error.name === 'AbortError') { $('[data-export-progress]').hidden = true; exportStatus('Export stopped.'); say('Export stopped.'); }
      else {
        exportStatus('Export failed: ' + String(error.message || error).slice(0, 300));
        say('Export failed. See the export status line.');
      }
    } finally { endJob(run); }
  };
  exportStop.addEventListener('click', () => controller.abort());
  const doExport = () => runExport();
  $('[data-export]').addEventListener('click', doExport);
  $('[data-export2]').addEventListener('click', doExport);
  $('[data-export-audio]').addEventListener('click', () => runExport({ audioOnly: true }));
  $('[data-export-frame]').addEventListener('click', async () => {
    const c = clip();
    if (!c) { say('Select a clip first.'); return; }
    const interrupted = exportStop.hidden ? '' : ' The export was stopped.';
    exportStatus('Grabbing frame…');
    const run = startJob();
    try {
      const blob = await engineTask([c.file], async job => {
        await job.exec(['-ss', String(video.currentTime || 0), '-i', job.names[0], '-frames:v', '1', 'frame.png']);
        const data = await job.ffmpeg.readFile('frame.png');
        return new Blob([data], { type: 'image/png' });
      }, { signal: run.signal, progress: exportStatus });
      showDownload(blob, 'frame.png');
      exportStatus('Frame saved at ' + Math.round(video.currentTime || 0) + 's.' + interrupted);
    } catch (error) {
      if (run !== controller) return;
      exportStatus((error.name === 'AbortError' ? 'Frame grab stopped.' : 'Frame grab failed.') + interrupted);
    } finally {
      if (run === controller) $('[data-export-progress]').hidden = true;
      endJob(run);
    }
  });
  const PRESETS = [['Landscape 16:9', 16, 9, '1080'], ['Portrait 9:16', 9, 16, '1080'], ['Square 1:1', 1, 1, '1080'], ['Classic 4:3', 4, 3, '1080'], ['Wide 21:9', 21, 9, '1080'], ['Match first clip', 16, 9, 'orig']];
  const dialog = $('[data-create-dialog]');
  const renderPresets = () => {
    const grid = $('[data-create-presets]');
    const aw = Number($('[data-create-aw]').value) || 16;
    const ah = Number($('[data-create-ah]').value) || 9;
    const res = $('[data-create-res]').value;
    grid.innerHTML = PRESETS.map(([name, w, h, r]) => {
      const glyph = w === h ? '◼' : w > h ? '▭' : '▯';
      const active = aw === w && ah === h && res === r;
      return `<button type="button" class="create-preset ${active ? 'is-active' : ''}" data-project-preset="${w}x${h}:${r}"><span class="preset-glyph">${glyph}</span><strong>${name}</strong><small>${w}:${h}${r !== 'orig' ? ' · ' + r + 'p' : ' · original height'}</small></button>`;
    }).join('');
    grid.querySelectorAll('[data-project-preset]').forEach(btn => btn.addEventListener('click', () => {
      const [dims, r] = btn.dataset.projectPreset.split(':');
      const [w, h] = dims.split('x').map(Number);
      $('[data-create-aw]').value = String(w);
      $('[data-create-ah]').value = String(h);
      $('[data-create-res]').value = r;
      renderPresets(); updateCreateSummary();
    }));
  };
  const updateCreateSummary = () => {
    const aw = $('[data-create-aw]').value, ah = $('[data-create-ah]').value, res = $('[data-create-res]').value;
    $('[data-create-summary]').textContent = res === 'orig' ? `Match first clip height · aspect ${aw}:${ah}` : `${aw}:${ah} at ${res}p height`;
  };
  const createDialog = makeDialog(dialog, { closer: '[data-create-close]', first: '[data-create-name]' });
  const openCreateDialog = () => { renderPresets(); updateCreateSummary(); createDialog.open(); };
  const closeCreateDialog = createDialog.close;
  $('[data-create-open]').addEventListener('click', openCreateDialog);
  host.querySelectorAll('[data-create-tab]').forEach(btn => btn.addEventListener('click', () => {
    host.querySelectorAll('[data-create-tab]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
    $('[data-create-presets]').style.display = btn.dataset.createTab === 'custom' ? 'none' : '';
  }));
  $('[data-create-aw]').addEventListener('input', () => { renderPresets(); updateCreateSummary(); });
  $('[data-create-ah]').addEventListener('input', () => { renderPresets(); updateCreateSummary(); });
  $('[data-create-res]').addEventListener('change', () => { renderPresets(); updateCreateSummary(); });
  $('[data-create-go]').addEventListener('click', () => {
    const aw = clampN(Math.round(Number($('[data-create-aw]').value) || 16), 1, 16);
    const ah = clampN(Math.round(Number($('[data-create-ah]').value) || 9), 1, 16);
    const res = $('[data-create-res]').value;
    const name = $('[data-create-name]').value.trim() || 'Untitled video';
    const isOriginal = res === 'orig';
    project = { name, aspect: isOriginal ? null : aw / ah, res };
    clearTimeline(true);
    past = [];
    future = [];
    syncHistBtns();
    $('[data-resolution]').value = res;
    $('[data-export-name]').value = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'video-studio';
    $('[data-project-info]').textContent = `Project "${name}" · ${isOriginal ? 'matches first clip' : `aspect ${aw}:${ah} at ${res}p`}. Add clips to begin.`;
    closeCreateDialog();
    say(`Created project "${name}". Add clips to the timeline.`);
  });
  $('[data-create-open-clips]').addEventListener('click', () => { closeCreateDialog(); $('[data-add-clips]')?.click(); });
  const shortcuts = bindShortcuts(host, [
    { keys: 'Space', label: 'Play or pause', hold: false, run: () => setPlaying(video.paused) },
    { keys: 'Left', label: 'Back 1 second', run: () => stepBy(-1) },
    { keys: 'Right', label: 'Forward 1 second', run: () => stepBy(1) },
    { keys: 'V', label: 'Select', run: () => setVideoTool('select') },
    { keys: 'H', label: 'Hand', run: () => setVideoTool('hand') },
    { keys: 'C', label: 'Crop', run: () => setVideoTool('crop') },
    { keys: 'T', label: 'Text', run: () => setVideoTool('text') },
    ...undoKeys(undo, redo),
  ]);
  const dockModal = document.createElement('div');
  dockModal.className = 'create-dialog dock-dialog';
  dockModal.hidden = true;
  dockModal.innerHTML = `<div class="create-panel" role="dialog" aria-label="Export timeline settings"><div class="create-head"><strong>Export timeline settings</strong><button type="button" class="icon-button" data-dock-close aria-label="Close">✕</button></div><div data-dock-modal-body></div></div>`;
  $('.video-editor').append(dockModal);
  dockModal.querySelector('[data-dock-modal-body]').append($('[data-export2]')?.closest('.editor-group'));
  const openDockModal = makeDialog(dockModal, { closer: '[data-dock-close]' }).open;
  const runMenuAction = act => {
    if (act === 'exp-settings') openDockModal();
    else if (act === 'create') openCreateDialog();
    else if (act === 'add') $('[data-add-clips]')?.click();
    else if (act === 'clear') $('[data-clear-clips]')?.click();
    else if (act === 'export') doExport();
    else if (act === 'export-audio') runExport({ audioOnly: true });
    else if (act === 'frame') $('[data-export-frame]')?.click();
    else if (act === 'undo') undo();
    else if (act === 'redo') redo();
    else if (act === 'dup') duplicateClip();
    else if (act === 'del') deleteClip();
    else if (act === 'rotl') rotateBy(-90);
    else if (act === 'rotr') rotateBy(90);
    else if (act === 'fliph') flipBy('h');
    else if (act === 'flipv') flipBy('v');
    else if (act === 'left') moveClip(-1);
    else if (act === 'right') moveClip(1);
    else if (act.startsWith('tool:')) setVideoTool(act.slice(5));
    else if (act.startsWith('pv:')) {
      const v = act.slice(3);
      $('[data-preview-zoom]').value = v;
      $('[data-preview-zoom]').dispatchEvent(new Event('change', { bubbles: true }));
    }
    else if (act === 'subs') $('[data-sub-file]')?.click();
    else if (act === 'burn-subs') { const b = $('[data-burn-subs]'); b.checked = !b.checked; say(b.checked ? 'Subtitles will burn in on export.' : 'Subtitle burn-in off.'); }
    else if (act === 'shortcuts') say(shortcuts.text());
    else if (act === 'about') say('Video Studio: timeline editing with trim, crop, text overlays, subtitles, and ffmpeg export, entirely in your browser. Files never leave this device.');
  };
  bindMenus($('[data-menubar]'), runMenuAction);
  setVideoTool('select');
  syncHistBtns();
  const lastSession = (async () => {
    const savedVideo = autosave.load();
    if (!savedVideo?.clips?.length) return;
    autosave.setRestoring(true);
    try {
      const restored = [];
      for (let i = 0; i < savedVideo.clips.length; i++) {
        const blob = await autosaveBlobGet(storedId(savedVideo.clips[i], i)).catch(() => null);
        if (!blob?.size) continue;
        const meta = savedVideo.clips[i];
        const file = new File([blob], meta.name || `clip-${i + 1}`, { type: blob.type || 'video/mp4' });
        const c = { ...meta, file, url: links.url(file, 'clip ' + (++clipCount)), thumb: '' };
        fileIds.set(file, storedId(meta, i));
        // Version 1.1.0 stored browser recordings without their length and the end that follows from it.
        if (!(c.duration > 0)) {
          c.duration = (await probeVideo(file).catch(() => null))?.duration || 0;
          c.trimEnd = c.trimEnd > (c.trimStart || 0) ? Math.min(c.trimEnd, c.duration) : c.duration;
        }
        restored.push(c);
        makeThumb(c);
      }
      if (restored.length) {
        clips = restored;
        selected = clampN(savedVideo.selected ?? -1, -1, clips.length - 1);
        if (savedVideo.subName) {
          const sb = await autosaveBlobGet('video-subs').catch(() => null);
          if (sb) storedSubs = subFile = new File([sb], savedVideo.subName, { type: sb.type || 'text/plain' });
        }
        const f = savedVideo.fields || {};
        const setVal = (sel, v) => { const el = $(sel); if (el && v !== undefined && v !== null) el.value = v; };
        setVal('[data-resolution]', f.resolution);
        setVal('[data-format]', f.format);
        setVal('[data-crf]', f.crf);
        setVal('[data-export-name]', f.exportName);
        const burn = $('[data-burn-subs]');
        if (burn) burn.checked = !!f.burnSubs;
        renderTimeline();
        if (clips.length) selectClip(Math.max(0, selected));
        const gone = savedVideo.clips.length - restored.length;
        say(`Restored your autosaved timeline.${gone ? ` The ${gone === 1 ? 'file of 1 clip is' : `files of ${gone} clips are`} no longer stored.` : ''}`);
      } else say('The clips of your autosaved timeline are no longer stored. Add them again.');
    } catch { /* stale autosave */ }
    autosave.setRestoring(false);
  })();
  renderTimeline();
  updateTimeDisplay();
  return Object.assign(() => {
    shortcuts.dispose();
    controller.abort();
    links.clear();
    clips.forEach(c => URL.revokeObjectURL(c.url));
  }, { restored: lastSession });
}
