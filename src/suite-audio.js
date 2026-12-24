// Audio Studio: multitrack editor over WebAudio, in the house editor
// chrome. Decode audio files (or generate demo tones) onto timeline tracks
// aligned by start offset, trim by dragging waveform edges, move clips by
// dragging their bodies, per-track gain/pan/EQ/fades/speed/reverse/mute/
// solo, a master bus with meter and a playhead ruler, offline mixdown
// preview, normalize, mic recording, undo history, and WAV/MP3 export
// (MP3 via the bundled ffmpeg).
import { icon } from './icons.js';
import { andMore, makeAutosaver, storedAs } from './autosave.js';
import { engineTask, stopped } from './shared/media.js';
import { askBeforeLeaving, recordingName, rescue } from './shared/recordings.js';
import { bindMenus, bindShortcuts, esc, fileLinks, makeDialog, onFiles, SOUNDS, undoKeys, whyUnavailable } from './shared/studio.js';
const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const fmtT = s => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}.${Math.floor((Math.max(0, s) % 1) * 10)}`;
const SR = 44100;
const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
const MENUS = [
  ['File', [['New project…', 'create'], ['Add tracks…', 'add'], ['Record mic', 'record'], ['Clear tracks', 'clear'], ['Mixdown settings…', 'mix-settings'], ['Export WAV', 'exp:wav'], ['Export MP3', 'exp:mp3']]],
  ['Edit', [['Undo', 'undo'], ['Redo', 'redo'], ['Duplicate track', 'dup'], ['Remove track', 'del']]],
  ['Track', [['Mute selected', 'mute'], ['Solo selected', 'solo'], ['Reverse selected', 'reverse'], ['Reset EQ', 'eq-reset']]],
  ['Mix', [['Play mix', 'play'], ['Stop', 'stop'], ['Normalize to -1 dBFS', 'normalize']]],
  ['View', [['Timeline auto-fit', 'view:auto'], ['Timeline 30 seconds', 'view:30'], ['Timeline 60 seconds', 'view:60'], ['Timeline 5 minutes', 'view:300']]],
  ['Help', [['Keyboard shortcuts', 'shortcuts'], ['About Audio Studio', 'about']]],
];

export function mountAudioStudio(host, app) {
  host.innerHTML = `<div class="widget-panel audio-studio audio-editor">
    <div class="editor-menubar" data-menubar>
      ${MENUS.map(([name, items]) => `<div class="menu"><button type="button" data-menu="${name}" aria-haspopup="true">${name}</button><div class="menu-list" hidden>${items.map(([label, act]) => `<button type="button" data-menu-action="${act}">${label}</button>`).join('')}</div></div>`).join('')}
      <span class="spacer"></span>
      <span data-export-result></span>
      <button type="button" class="button secondary-button" data-export-stop hidden>Stop export</button>
      <button type="button" class="button primary-button" data-export-wav disabled>Export WAV</button>
    </div>
    <div class="editor-contextbar" data-contextbar>
      <button type="button" class="button secondary-button" data-play>Play mix</button>
      <button type="button" class="button secondary-button" data-stop disabled>Stop</button>
      <span class="muted" data-playback-time>0:00.0 / 0:00.0</span>
      <button type="button" class="button secondary-button" data-undo-btn>Undo</button>
      <button type="button" class="button secondary-button" data-redo-btn>Redo</button>
      <label style="margin:0">Master <input type="range" data-master-volume min="0" max="200" value="100"><span data-master-volume-value>100%</span></label>
      <label class="switch" style="margin:0"><input type="checkbox" data-master-mute><span></span> Mute</label>
      <canvas data-meter width="180" height="18" aria-label="Output level meter"></canvas>
    </div>
    <p role="status">Add audio files to create tracks. Drag waveform edges to trim, drag the clip body to move it in time.</p>
    <div class="audio-studio-layout">
      <div class="editor-toolbar audio-toolbar" role="toolbar" aria-label="Editing tools">
        <button type="button" class="button button-ghost" data-audio-tool="select" aria-pressed="true" title="Select, trim, and move clips (V)">${icon('cursor', 20)}<span class="sr-only">Select</span></button>
        <button type="button" class="button button-ghost" data-audio-tool="fx" aria-pressed="false" title="Gain, pan, speed, mute, solo, reverse">${icon('fx', 20)}<span class="sr-only">Clip fx</span></button>
        <button type="button" class="button button-ghost" data-audio-tool="eq" aria-pressed="false" title="Three-band EQ (E)">${icon('eq', 20)}<span class="sr-only">EQ</span></button>
        <button type="button" class="button button-ghost" data-audio-tool="fades" aria-pressed="false" title="Fade in and out (F)">${icon('fades', 20)}<span class="sr-only">Fades</span></button>
      </div>
      <div class="audio-center-col">
        <canvas data-ruler width="900" height="28" class="track-ruler" aria-label="Timeline ruler"></canvas>
        <div data-track-list></div>
        <p class="muted" data-timeline-info>No tracks yet.</p>
      </div>
      <aside class="audio-side">
        <div class="editor-group" style="margin-top:0"><strong>Selected track</strong>
          <p class="muted" data-track-info>No track selected.</p>
          <div data-opt-audio="select">
            <div class="widget-controls">
              <label>Trim start (s) <input type="number" data-trim-start value="0" min="0" step="0.1"></label>
              <label>Trim end (s) <input type="number" data-trim-end value="0" min="0" step="0.1"></label>
              <label>Start offset (s) <input type="number" data-offset value="0" min="0" max="3600" step="0.1"></label>
            </div>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-dup-track>Duplicate track</button>
              <button type="button" class="button secondary-button" data-track-del>Remove track</button>
            </div>
            <p class="hint">Drag waveform edges to trim; drag the clip to move it.</p>
          </div>
          <div data-opt-audio="fx" hidden>
            <div class="widget-controls">
              <label>Gain (dB) <input type="number" data-gain value="0" min="-40" max="24" step="1"></label>
              <label>Pan <input type="range" data-pan min="-100" max="100" value="0"></label>
              <label>Speed <input type="number" data-speed value="1" min="0.25" max="3" step="0.05"></label>
            </div>
            <div class="widget-controls">
              <label class="switch"><input type="checkbox" data-mute><span></span> Mute</label>
              <label class="switch"><input type="checkbox" data-solo><span></span> Solo</label>
              <label class="switch"><input type="checkbox" data-reverse><span></span> Reverse</label>
            </div>
          </div>
          <div data-opt-audio="eq" hidden>
            <label>Low shelf (dB) <input type="range" data-eq="low" min="-15" max="15" value="0"> <span data-eq-value="low">0</span></label>
            <label>Mid peak (dB) <input type="range" data-eq="mid" min="-15" max="15" value="0"> <span data-eq-value="mid">0</span></label>
            <label>High shelf (dB) <input type="range" data-eq="high" min="-15" max="15" value="0"> <span data-eq-value="high">0</span></label>
            <button type="button" class="button secondary-button" data-eq-reset>Reset EQ</button>
          </div>
          <div data-opt-audio="fades" hidden>
            <div class="widget-controls">
              <label>Fade in (s) <input type="number" data-fade-in value="0" min="0" max="60" step="0.5"></label>
              <label>Fade out (s) <input type="number" data-fade-out value="0" min="0" max="60" step="0.5"></label>
            </div>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-fade-preset="0.5">0.5s fades</button>
              <button type="button" class="button secondary-button" data-fade-preset="2">2s fades</button>
              <button type="button" class="button secondary-button" data-fade-preset="5">5s fades</button>
              <button type="button" class="button secondary-button" data-fade-preset="0">No fades</button>
            </div>
          </div>
        </div>
        <div class="editor-group"><strong>Project</strong>
          <p class="muted" data-project-info>No project yet. Tracks play in parallel from their offsets.</p>
          <label>Add tracks <input type="file" accept="${SOUNDS}" multiple data-add-tracks></label>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-record aria-pressed="false">Record mic</button>
            <button type="button" class="button secondary-button" data-create-open>New project…</button>
            <button type="button" class="button secondary-button" data-clear-tracks>Clear tracks</button>
          </div>
          <label>Timeline window <select data-view-window>
            <option value="auto">Auto-fit mix</option>
            <option value="30">30 seconds</option>
            <option value="60">60 seconds</option>
            <option value="300">5 minutes</option>
          </select></label>
        </div>
        <div class="editor-group"><strong>Mixdown and export</strong>
          <label>Export filename <input type="text" data-export-name value="mixdown"></label>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-normalize>Normalize to -1 dBFS</button>
            <button type="button" class="button secondary-button" data-export-mp3 disabled>Export MP3</button>
            <span data-export-link></span>
          </div>
          <progress data-export-progress max="100" value="0" style="width:100%" hidden></progress>
          <p class="muted" data-export-status>Mixdown renders offline with WebAudio. MP3 encodes with the bundled ffmpeg.</p>
        </div>
      </aside>
    </div>
    <div class="create-dialog audio-create-dialog" data-create-dialog hidden>
      <div class="create-panel" role="dialog" aria-label="Create new audio project">
        <div class="create-head"><strong>New project</strong><button type="button" class="icon-button" data-create-close aria-label="Close">✕</button></div>
        <div class="create-body"><div>
          <div class="create-tabs" role="tablist">
            <button type="button" role="tab" data-create-tab="templates" aria-pressed="true">Templates</button>
            <button type="button" role="tab" data-create-tab="blank" aria-pressed="false">Blank</button>
          </div>
          <div class="create-presets" data-create-presets></div>
          <p class="hint" data-create-summary></p>
        </div>
        <div>
          <label>Project name <input type="text" data-create-name value="Untitled mix"></label>
          <label>Template <select data-create-template>
            <option value="blank">Blank project</option>
            <option value="groove">Demo groove (generated)</option>
            <option value="tones">Test tones (generated)</option>
          </select></label>
          <p class="hint">Generated templates synthesize audio in your browser: a four-second bass and melody groove, or reference tones. Creating a project clears the current tracks.</p>
          <div class="widget-controls">
            <button type="button" class="button button-primary" data-create-go>Create project</button>
            <button type="button" class="button secondary-button" data-create-open-tracks>Open tracks instead</button>
          </div>
        </div></div>
      </div>
    </div>
  </div>`;
  const $ = sel => host.querySelector(sel);
  const status = host.querySelector('[role=status]');
  const say = text => { status.textContent = text; };
  const links = fileLinks();
  let actx = null;
  let left = false;
  const endAsking = askBeforeLeaving(() => recorder?.state === 'recording');
  const audioCtx = () => {
    if (!actx) {
      actx = new (window.AudioContext || window.webkitAudioContext)();
      if (left) actx.close(); // still decodes for work that was running, without holding an audio device
    }
    return actx;
  };
  let tracks = [];
  let selected = -1;
  let playing = null;
  let normalizeGain = 1;
  let recorder = null, recordedChunks = [];
  let viewWindow = 'auto';
  let projectName = '';
  let past = [], future = [];
  const track = () => tracks[selected] || null;
  const anySolo = () => tracks.some(t => t.solo);
  const audible = t => !t.mute && (!anySolo() || t.solo);
  const totalLength = () => tracks.reduce((m, t) => Math.max(m, t.offset + (t.trimEnd - t.trimStart) / t.speed), 0);
  const viewLen = () => viewWindow === 'auto' ? Math.max(1, totalLength()) : Number(viewWindow);
  const snap = () => ({
    tracks: tracks.map(t => ({ ...t, eq: { ...t.eq } })),
    selected, normalizeGain,
  });
  const restoreSnap = s => {
    tracks = s.tracks.map(t => ({ ...t, eq: { ...t.eq } }));
    selected = clampN(s.selected, -1, tracks.length - 1);
    normalizeGain = s.normalizeGain ?? 1;
  };
  // The file that a track came from is stored as it is. A track that was made here, or whose file is gone, becomes a WAV.
  const trackFile = ({ source, buffer }) => source ? {
    ...storedAs(source),
    blob: async () => { try { await source.slice(0, 1).arrayBuffer(); return source; } catch { return encodeWav(buffer); } },
  } : { size: buffer.length * 4, blob: async () => encodeWav(buffer), now: () => ({ data: encodeWav(buffer), type: 'audio/wav' }) };
  const autosave = makeAutosaver('autosave-audio', {
    host, say,
    capture: file => ({
      tracks: tracks.map(({ buffer, source, ...t }) => ({ ...t, eq: { ...t.eq }, file: file('track', source || buffer, trackFile({ source, buffer })) })),
      selected, normalizeGain, viewWindow, projectName, exportName: $('[data-export-name]').value,
      master: { volume: $('[data-master-volume]').value, mute: $('[data-master-mute]').checked },
    }),
    title: ({ tracks: list = [], projectName: name }) => list.length ? name || andMore(list.map(t => t.name || 'Track')) : '',
    async restore(state, session) {
      stopPlayback();
      tracks = [];
      selected = -1;
      past = [];
      future = [];
      normalizeGain = state.normalizeGain ?? 1;
      viewWindow = state.viewWindow ?? 'auto';
      $('[data-view-window]').value = String(viewWindow);
      projectName = state.projectName || '';
      if (state.exportName) $('[data-export-name]').value = state.exportName;
      $('[data-master-volume]').value = state.master?.volume ?? 100;
      $('[data-master-volume-value]').textContent = $('[data-master-volume]').value + '%';
      $('[data-master-mute]').checked = Boolean(state.master?.mute);
      syncHistBtns();
      renderTrackList();
      const restored = [], list = state.tracks || [];
      for (const [i, { file: name = `audio-track-${i}`, ...t }] of list.entries()) {
        const known = restored.find(other => other.file === name); // a duplicated track
        const source = known?.source || await session.file(name);
        const buffer = known?.buffer || source && await audioCtx().decodeAudioData(await source.arrayBuffer().catch(() => new ArrayBuffer())).catch(() => null);
        if (session.stopped) return;
        if (!buffer) continue;
        session.link(source, name);
        restored.push({ ...t, file: name, buffer, source });
      }
      // What the user has added in the meantime comes after them, also for Undo and Redo.
      const added = tracks.length;
      tracks = [...restored, ...tracks];
      for (const { snap: step } of [...past, ...future]) step.tracks = [...restored.map(t => ({ ...t, eq: { ...t.eq } })), ...step.tracks];
      selected = added ? Math.max(0, selected) + restored.length : clampN(state.selected ?? -1, -1, tracks.length - 1);
      renderTrackList();
      if (tracks.length) selectTrack(selected);
      const gone = list.length - restored.length;
      say(restored.length ? `Restored your autosaved session.${gone ? ` The audio of ${gone} track${gone === 1 ? ' is' : 's is'} no longer stored.` : ''}` : 'The tracks of your autosaved session are no longer stored. Add them again.');
    },
  });
  const syncHistBtns = () => { $('[data-undo-btn]').disabled = !past.length; $('[data-redo-btn]').disabled = !future.length; };
  const pushHistory = label => { past.push({ label, snap: snap() }); if (past.length > 25) past.shift(); future = []; syncHistBtns(); };
  const undo = () => { if (!past.length) return; const prev = past.pop(); future.push({ label: prev.label, snap: snap() }); restoreSnap(prev.snap); syncHistBtns(); renderTrackList(); if (tracks.length) selectTrack(selected); say('Undo: ' + prev.label); };
  const redo = () => { if (!future.length) return; const nxt = future.pop(); past.push({ label: nxt.label, snap: snap() }); restoreSnap(nxt.snap); syncHistBtns(); renderTrackList(); if (tracks.length) selectTrack(selected); say('Redo: ' + nxt.label); };
  const drawWave = (canvas, t) => {
    const ctx = canvas.getContext('2d');
    const { width: w, height: h } = canvas;
    const vl = viewLen();
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#10130f';
    ctx.fillRect(0, 0, w, h);
    const data = t.buffer.getChannelData(0);
    const sr = t.buffer.sampleRate;
    const segDurTl = (t.trimEnd - t.trimStart) / t.speed;
    const x0 = t.offset / vl * w;
    const x1 = (t.offset + segDurTl) / vl * w;
    ctx.fillStyle = '#1a2113';
    ctx.fillRect(x0, 0, Math.max(0, x1 - x0), h);
    ctx.fillStyle = t.mute ? '#5a6257' : '#d3f578';
    const step = Math.max(1, Math.floor(w / 900));
    for (let px = Math.max(0, Math.floor(x0)); px < Math.min(w, x1); px += step) {
      const tlSec = px / w * vl;
      const srcSec = t.trimStart + (tlSec - t.offset) * t.speed;
      const idx = Math.floor(srcSec * sr);
      let peak = 0;
      const span = Math.max(1, Math.floor(step * vl / w * t.speed * sr / 8));
      for (let i = idx; i < Math.min(data.length, idx + span); i += 8) {
        const v = Math.abs(data[i] || 0);
        if (v > peak) peak = v;
      }
      const hh = Math.max(1, peak * h * 0.92);
      ctx.fillRect(px, (h - hh) / 2, Math.max(1, step - 1), hh);
    }
    ctx.fillStyle = '#ff4fa3';
    ctx.fillRect(x0, 0, 2, h);
    ctx.fillRect(x1 - 2, 0, 2, h);
    if (t.reverse) {
      ctx.fillStyle = '#cfd6c8';
      ctx.font = '10px sans-serif';
      ctx.fillText('REVERSED', x0 + 6, 12);
    }
  };
  const drawRuler = (playheadSec = null) => {
    const canvas = $('[data-ruler]');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const { width: w, height: h } = canvas;
    const vl = viewLen();
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#141810';
    ctx.fillRect(0, 0, w, h);
    const major = vl > 120 ? 10 : vl > 30 ? 5 : 1;
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'left';
    for (let s = 0; s <= vl + 0.001; s += major / 5) {
      const x = s / vl * w;
      const isMajor = Math.abs(s / major - Math.round(s / major)) < 0.01;
      ctx.fillStyle = isMajor ? '#8a9484' : '#3a4038';
      ctx.fillRect(x, isMajor ? h - 12 : h - 7, 1, isMajor ? 12 : 7);
      if (isMajor) {
        ctx.fillStyle = '#cfd6c8';
        ctx.fillText(fmtT(s).slice(0, 5), x + 3, 11);
      }
    }
    if (playheadSec != null && playheadSec >= 0 && playheadSec <= vl) {
      const x = playheadSec / vl * w;
      ctx.fillStyle = '#ff4fa3';
      ctx.fillRect(x - 1, 0, 2, h);
      ctx.beginPath();
      ctx.moveTo(x - 5, 0); ctx.lineTo(x + 5, 0); ctx.lineTo(x, 7); ctx.closePath(); ctx.fill();
    }
  };
  const syncTrackFields = t => {
    if (!t) { $('[data-track-info]').textContent = 'No track selected.'; return; }
    $('[data-offset]').value = t.offset;
    $('[data-gain]').value = t.gainDb;
    $('[data-pan]').value = t.pan * 100;
    $('[data-speed]').value = t.speed;
    $('[data-fade-in]').value = t.fadeIn;
    $('[data-fade-out]').value = t.fadeOut;
    $('[data-mute]').checked = t.mute;
    $('[data-solo]').checked = t.solo;
    $('[data-reverse]').checked = t.reverse;
    $('[data-trim-start]').value = Math.round(t.trimStart * 10) / 10;
    $('[data-trim-end]').value = Math.round(t.trimEnd * 10) / 10;
    host.querySelectorAll('[data-eq]').forEach(s => { s.value = t.eq[s.dataset.eq]; });
    host.querySelectorAll('[data-eq-value]').forEach(s => { s.textContent = t.eq[s.dataset.eqValue]; });
    syncTrackInfo();
  };
  const syncTrackInfo = () => {
    const t = track();
    if (!t) { $('[data-track-info]').textContent = 'No track selected.'; return; }
    $('[data-track-info]').textContent = `${t.name} · trim ${fmtT(t.trimStart)} → ${fmtT(t.trimEnd)} (${fmtT(t.trimEnd - t.trimStart)}) · offset ${t.offset.toFixed(1)}s · total mix ${fmtT(totalLength())}`;
  };
  const selectTrack = (i, soft = false) => {
    selected = i;
    const t = track();
    if (soft) {
      host.querySelectorAll('[data-track-row]').forEach((row, j) => row.classList.toggle('is-active', j === i));
      syncTrackFields(t);
      return;
    }
    renderTrackList();
    syncTrackFields(t);
  };
  const renderTrackList = () => {
    const box = $('[data-track-list]');
    box.innerHTML = tracks.map((t, i) => `<div class="track-row ${i === selected ? 'is-active' : ''}" data-track-row="${i}">
      <div class="track-head">
        <input type="text" data-track-name="${i}" value="${esc(t.name)}" aria-label="Track name">
        <small>${fmtT(t.buffer.duration)} · ${t.buffer.numberOfChannels}ch · ${t.offset.toFixed(1)}s offset · ${t.gainDb.toFixed(0)}dB${t.mute ? ' · muted' : ''}${t.solo ? ' · solo' : ''}${t.reverse ? ' · reversed' : ''}</small>
        <span class="track-btns">
          <button type="button" data-track-mute="${i}" aria-pressed="${t.mute}" title="Mute">M</button>
          <button type="button" data-track-solo="${i}" aria-pressed="${t.solo}" title="Solo">S</button>
          <button type="button" data-track-dup="${i}" title="Duplicate track" aria-label="Duplicate track">⧉</button>
          <button type="button" data-track-del="${i}" title="Remove track" aria-label="Remove track">✕</button>
        </span>
      </div>
      <canvas data-wave="${i}" width="900" height="64" aria-label="Waveform for ${esc(t.name)}. Drag edges to trim, drag body to move."></canvas>
    </div>`).join('') || '<p class="muted">No tracks yet. Add files or create a project with the demo groove.</p>';
    box.querySelectorAll('[data-track-row]').forEach(row => row.addEventListener('click', event => {
      if (event.target.closest('button,input')) return;
      selectTrack(Number(row.dataset.trackRow));
    }));
    box.querySelectorAll('[data-track-name]').forEach(input => input.addEventListener('change', () => {
      const t = tracks[Number(input.dataset.trackName)];
      if (!t) return;
      const name = input.value.trim();
      if (!name || name === t.name) { input.value = t.name; return; }
      pushHistory('Rename track');
      t.name = name;
      say('Track renamed to ' + name + '.');
    }));
    box.querySelectorAll('[data-track-mute]').forEach(btn => btn.addEventListener('click', () => { const i = Number(btn.dataset.trackMute); pushHistory('Mute track'); tracks[i].mute = !tracks[i].mute; selectTrack(i, true); renderTrackList(); }));
    box.querySelectorAll('[data-track-solo]').forEach(btn => btn.addEventListener('click', () => { const i = Number(btn.dataset.trackSolo); pushHistory('Solo track'); tracks[i].solo = !tracks[i].solo; selectTrack(i, true); renderTrackList(); }));
    box.querySelectorAll('[data-track-dup]').forEach(btn => btn.addEventListener('click', () => duplicateTrack(Number(btn.dataset.trackDup))));
    box.querySelectorAll('[data-track-del]').forEach(btn => btn.addEventListener('click', () => deleteTrack(Number(btn.dataset.trackDel))));
    box.querySelectorAll('[data-wave]').forEach(canvas => {
      const i = Number(canvas.dataset.wave);
      drawWave(canvas, tracks[i]);
      canvas.addEventListener('pointerdown', event => {
        if (i !== selected) selectTrack(i, true);
        const t = tracks[i];
        if (!t) return;
        try { canvas.setPointerCapture(event.pointerId); } catch { /* synthetic */ }
        const rect = canvas.getBoundingClientRect();
        const vl = viewLen();
        const tlSec = (event.clientX - rect.left) / rect.width * vl;
        const startTl = t.offset;
        const endTl = t.offset + (t.trimEnd - t.trimStart) / t.speed;
        const mode = Math.abs(tlSec - startTl) * t.speed < 0.35 ? 'start' : Math.abs(tlSec - endTl) * t.speed < 0.35 ? 'end' : 'move';
        canvas.dataset.drag = mode;
        canvas.dataset.viewLen = vl;
        canvas.dataset.startTl = tlSec;
        canvas.dataset.origStart = t.trimStart;
        canvas.dataset.origEnd = t.trimEnd;
        canvas.dataset.origOffset = t.offset;
        pushHistory(mode === 'move' ? 'Move clip' : 'Trim clip');
      });
      canvas.addEventListener('pointermove', event => {
        const mode = canvas.dataset.drag;
        if (!mode) return;
        const t = tracks[i];
        const rect = canvas.getBoundingClientRect();
        const vl = Number(canvas.dataset.viewLen) || viewLen();
        const tlSec = (event.clientX - rect.left) / rect.width * vl;
        const deltaTl = tlSec - Number(canvas.dataset.startTl);
        if (mode === 'start') t.trimStart = clampN(Number(canvas.dataset.origStart) + deltaTl * t.speed, 0, Number(canvas.dataset.origEnd) - 0.05);
        else if (mode === 'end') t.trimEnd = clampN(Number(canvas.dataset.origEnd) + deltaTl * t.speed, Number(canvas.dataset.origStart) + 0.05, t.buffer.duration);
        else t.offset = Math.max(0, Number(canvas.dataset.origOffset) + deltaTl);
        drawWave(canvas, t);
        drawRuler();
        syncTrackFields(t);
      });
      const end = () => { delete canvas.dataset.drag; syncTrackInfo(); drawRuler(); };
      canvas.addEventListener('pointerup', end);
      canvas.addEventListener('pointercancel', end);
    });
    $('[data-export-wav]').disabled = !tracks.length;
    $('[data-export-mp3]').disabled = !tracks.length;
    $('[data-timeline-info]').textContent = tracks.length ? `${tracks.length} track${tracks.length === 1 ? '' : 's'} · mix length ${fmtT(totalLength())} · window ${viewWindow === 'auto' ? 'auto-fit' : fmtT(Number(viewWindow))}` : 'No tracks yet.';
    drawRuler();
    autosave.schedule();
  };
  const addBuffer = async (buffer, name, selectIt = true, source = null) => {
    tracks.push({
      name, buffer, source, trimStart: 0, trimEnd: buffer.duration,
      offset: 0, gainDb: 0, pan: 0, speed: 1, fadeIn: 0, fadeOut: 0,
      mute: false, solo: false, reverse: false, eq: { low: 0, mid: 0, high: 0 },
    });
    if (selected < 0) selected = 0;
    renderTrackList();
    if (selectIt) selectTrack(selected);
    say(`Added ${name} (${fmtT(buffer.duration)}).`);
    autosave.flush();
  };
  const deleteTrack = i => {
    const idx = i ?? selected;
    if (idx < 0) return;
    pushHistory('Remove track');
    tracks.splice(idx, 1);
    selected = Math.min(idx, tracks.length - 1);
    renderTrackList();
    if (tracks.length) selectTrack(selected);
    else { $('[data-track-info]').textContent = 'No track selected.'; }
    say('Track removed. Undo restores it.');
  };
  const duplicateTrack = i => {
    const idx = i ?? selected;
    const src = tracks[idx];
    if (!src) return;
    pushHistory('Duplicate track');
    tracks.splice(idx + 1, 0, { ...src, name: src.name + ' copy', eq: { ...src.eq }, trimStart: src.trimStart, trimEnd: src.trimEnd });
    selected = idx + 1;
    renderTrackList();
    selectTrack(selected);
    say('Track duplicated.');
  };
  onFiles($('[data-add-tracks]'), async files => {
    pushHistory('Add tracks');
    let added = 0;
    for (const file of files) {
      try {
        const buffer = await audioCtx().decodeAudioData(await file.arrayBuffer());
        tracks.push({
          name: file.name.replace(/\.[^.]+$/, ''), buffer, source: file, trimStart: 0, trimEnd: buffer.duration,
          offset: 0, gainDb: 0, pan: 0, speed: 1, fadeIn: 0, fadeOut: 0,
          mute: false, solo: false, reverse: false, eq: { low: 0, mid: 0, high: 0 },
        });
        added++;
        if (selected < 0) selected = tracks.length - 1;
      } catch { say('Could not decode ' + file.name + '.'); }
    }
    renderTrackList();
    if (tracks.length) selectTrack(selected);
    if (added) say(`Added ${added} track${added === 1 ? '' : 's'}.`);
    autosave.flush();
  });
  $('[data-record]').addEventListener('click', async event => {
    const btn = event.currentTarget;
    if (recorder?.state === 'recording') { recorder.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (left) { stream.getTracks().forEach(t => t.stop()); return; }
      recordedChunks = [];
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = e => recordedChunks.push(e.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        btn.textContent = 'Record mic';
        btn.setAttribute('aria-pressed', 'false');
        const blob = new Blob(recordedChunks, { type: recorder.mimeType || 'audio/webm' });
        if (left) { if (blob.size) await rescue(app, blob, recordingName('audio-recording', blob.type)); return; }
        try {
          pushHistory('Add recording');
          const buffer = await audioCtx().decodeAudioData(await blob.arrayBuffer());
          await addBuffer(buffer, 'Recording ' + tracks.length, true, blob);
        } catch { say('Recording could not be decoded.'); }
      };
      recorder.start();
      btn.textContent = 'Stop recording';
      btn.setAttribute('aria-pressed', 'true');
      say('Recording… click again to stop.');
    } catch { say(whyUnavailable('Microphone access was denied or unavailable.')); }
  });
  const generateBuffer = async kind => {
    const dur = 4;
    const ctx = new OfflineAudioContext(2, SR * dur, SR);
    const master = ctx.createGain();
    master.gain.value = 0.8;
    master.connect(ctx.destination);
    const tone = (freq, t0, len, type = 'sine', vol = 0.3) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + 0.02);
      g.gain.setValueAtTime(vol, t0 + len - 0.05);
      g.gain.linearRampToValueAtTime(0, t0 + len);
      osc.connect(g).connect(master);
      osc.start(t0);
      osc.stop(t0 + len + 0.05);
    };
    if (kind === 'tones') {
      tone(440, 0, 2, 'sine', 0.4);
      tone(880, 2, 2, 'sine', 0.4);
    } else {
      const bass = [110, 110, 164.81, 196];
      bass.forEach((f, i) => tone(f, i, 1, 'triangle', 0.45));
      const melody = [440, 523.25, 659.25, 783.99, 659.25, 523.25, 440, 392];
      melody.forEach((f, i) => tone(f, i * 0.5, 0.45, 'sine', 0.25));
    }
    return ctx.startRendering();
  };
  const num = sel => Number($(sel).value) || 0;
  const withTrack = (label, fn) => { const t = track(); if (!t) return; pushHistory(label); fn(t); };
  $('[data-offset]').addEventListener('change', () => withTrack('Move clip', t => { t.offset = clampN(num('[data-offset]'), 0, 3600); renderTrackList(); syncTrackFields(t); }));
  $('[data-trim-start]').addEventListener('change', () => withTrack('Trim start', t => { t.trimStart = clampN(num('[data-trim-start]'), 0, t.trimEnd - 0.05); renderTrackList(); syncTrackFields(t); }));
  $('[data-trim-end]').addEventListener('change', () => withTrack('Trim end', t => { t.trimEnd = clampN(num('[data-trim-end]'), t.trimStart + 0.05, t.buffer.duration); renderTrackList(); syncTrackFields(t); }));
  $('[data-gain]').addEventListener('change', () => withTrack('Gain', t => { t.gainDb = clampN(num('[data-gain]'), -40, 24); renderTrackList(); syncTrackFields(t); }));
  $('[data-pan]').addEventListener('input', () => { const t = track(); if (t) t.pan = clampN(num('[data-pan]') / 100, -1, 1); });
  $('[data-pan]').addEventListener('change', () => { const t = track(); if (t) { /* history pushed on next structural change; pan drags are transient */ } });
  $('[data-speed]').addEventListener('change', () => withTrack('Speed', t => { t.speed = clampN(num('[data-speed]') || 1, 0.25, 3); renderTrackList(); syncTrackFields(t); }));
  $('[data-fade-in]').addEventListener('change', () => withTrack('Fade in', t => { t.fadeIn = clampN(num('[data-fade-in]'), 0, 60); }));
  $('[data-fade-out]').addEventListener('change', () => withTrack('Fade out', t => { t.fadeOut = clampN(num('[data-fade-out]'), 0, 60); }));
  $('[data-mute]').addEventListener('change', e => withTrack(e.target.checked ? 'Mute track' : 'Unmute track', t => { t.mute = e.target.checked; renderTrackList(); }));
  $('[data-solo]').addEventListener('change', e => withTrack(e.target.checked ? 'Solo track' : 'Unsolo track', t => { t.solo = e.target.checked; renderTrackList(); }));
  $('[data-reverse]').addEventListener('change', e => withTrack(e.target.checked ? 'Reverse track' : 'Unreverse track', t => { t.reverse = e.target.checked; renderTrackList(); }));
  host.querySelectorAll('[data-eq]').forEach(s => s.addEventListener('input', () => { const t = track(); if (!t) return; t.eq[s.dataset.eq] = Number(s.value); const v = host.querySelector(`[data-eq-value="${s.dataset.eq}"]`); if (v) v.textContent = s.value; }));
  host.querySelectorAll('[data-eq]').forEach(s => s.addEventListener('change', () => { const t = track(); if (t) { /* EQ slider drags commit on release via history on next snapshot */ } }));
  const resetEq = () => withTrack('Reset EQ', t => { t.eq = { low: 0, mid: 0, high: 0 }; syncTrackFields(t); });
  $('[data-eq-reset]').addEventListener('click', resetEq);
  host.querySelectorAll('[data-fade-preset]').forEach(btn => btn.addEventListener('click', () => {
    const t = track();
    if (!t) return;
    const v = Number(btn.dataset.fadePreset);
    pushHistory('Fade preset');
    t.fadeIn = v; t.fadeOut = v;
    syncTrackFields(t);
    say(`Fades set to ${v}s in and out.`);
  }));
  $('[data-track-del]').addEventListener('click', () => deleteTrack(selected));
  $('[data-dup-track]').addEventListener('click', () => duplicateTrack(selected));
  $('[data-clear-tracks]').addEventListener('click', () => {
    if (!tracks.length) { say('No tracks to clear.'); return; }
    pushHistory('Clear tracks');
    tracks = [];
    selected = -1;
    renderTrackList();
    $('[data-track-info]').textContent = 'No track selected.';
    say('Tracks cleared. Undo restores them.');
  });
  $('[data-master-volume]').addEventListener('input', e => { $('[data-master-volume-value]').textContent = e.target.value + '%'; });
  $('[data-view-window]').addEventListener('change', e => { viewWindow = e.target.value; renderTrackList(); });
  const reversedBuffer = buffer => {
    const ctx = new OfflineAudioContext(buffer.numberOfChannels, 1, buffer.sampleRate);
    const out = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const src = buffer.getChannelData(ch);
      const dst = out.getChannelData(ch);
      for (let i = 0; i < src.length; i++) dst[i] = src[src.length - 1 - i];
    }
    return out;
  };
  const renderMix = async applyNormalize => {
    const length = Math.max(1, Math.ceil(totalLength() * SR));
    const ctx = new OfflineAudioContext(2, length, SR);
    const master = ctx.createGain();
    const masterVol = $('[data-master-mute]').checked ? 0 : Number($('[data-master-volume]').value) / 100;
    master.gain.value = masterVol * (applyNormalize ? normalizeGain : 1);
    master.connect(ctx.destination);
    for (const t of tracks) {
      if (!audible(t)) continue;
      const src = ctx.createBufferSource();
      const buffer = t.reverse ? reversedBuffer(t.buffer) : t.buffer;
      const trimStart = t.reverse ? buffer.duration - t.trimEnd : t.trimStart;
      const segDur = t.trimEnd - t.trimStart;
      src.buffer = buffer;
      src.playbackRate.value = t.speed;
      const gain = ctx.createGain();
      const g = Math.pow(10, t.gainDb / 20);
      const outDur = segDur / t.speed;
      const t0 = t.offset;
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(g, t0 + Math.max(0.01, Math.min(t.fadeIn / t.speed, outDur)));
      gain.gain.setValueAtTime(g, t0 + Math.max(0, outDur - t.fadeOut / t.speed));
      gain.gain.linearRampToValueAtTime(0, t0 + outDur);
      const low = ctx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 200; low.gain.value = t.eq.low;
      const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1000; mid.gain.value = t.eq.mid; mid.Q.value = 0.9;
      const high = ctx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 4000; high.gain.value = t.eq.high;
      const pan = ctx.createStereoPanner();
      pan.pan.value = t.pan;
      src.connect(gain).connect(low).connect(mid).connect(high).connect(pan).connect(master);
      src.start(t0, trimStart, segDur);
    }
    return ctx.startRendering();
  };
  const drawMeter = level => {
    const canvas = $('[data-meter]');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#10130f';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const w = Math.min(canvas.width, level * canvas.width);
    ctx.fillStyle = level > 0.9 ? '#ff5d5d' : '#d3f578';
    ctx.fillRect(0, 0, w, canvas.height);
  };
  const stopPlayback = () => {
    if (!playing) return;
    try { playing.source.stop(); } catch { /* already stopped */ }
    cancelAnimationFrame(playing.raf);
    playing = null;
    $('[data-play]').disabled = false;
    $('[data-stop]').disabled = true;
    drawMeter(0);
    drawRuler();
    $('[data-playback-time]').textContent = `0:00.0 / ${fmtT(totalLength())}`;
  };
  $('[data-play]').addEventListener('click', async () => {
    if (!tracks.length) { say('Add tracks first.'); return; }
    stopPlayback();
    say('Rendering preview mix…');
    try {
      const buffer = await renderMix(false);
      const ctx = audioCtx();
      await ctx.resume();
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = 1;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(gain).connect(analyser).connect(ctx.destination);
      const data = new Float32Array(analyser.fftSize);
      const startedAt = ctx.currentTime;
      const tick = () => {
        if (!playing) return;
        analyser.getFloatTimeDomainData(data);
        let peak = 0;
        for (const v of data) peak = Math.max(peak, Math.abs(v));
        drawMeter(peak);
        const pos = ctx.currentTime - startedAt;
        drawRuler(pos);
        $('[data-playback-time]').textContent = `${fmtT(pos)} / ${fmtT(buffer.duration)}`;
        playing.raf = requestAnimationFrame(tick);
      };
      source.onended = () => stopPlayback();
      source.start();
      playing = { source, gain, analyser, raf: requestAnimationFrame(tick) };
      $('[data-play]').disabled = true;
      $('[data-stop]').disabled = false;
      say('Playing mix (' + fmtT(buffer.duration) + ').');
    } catch { say('Preview render failed.'); }
  });
  $('[data-stop]').addEventListener('click', stopPlayback);
  $('[data-normalize]').addEventListener('click', async () => {
    if (!tracks.length) { say('Add tracks first.'); return; }
    say('Measuring mix…');
    try {
      const saved = normalizeGain;
      normalizeGain = 1;
      const buffer = await renderMix(false);
      normalizeGain = saved;
      let peak = 0;
      for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
        const d = buffer.getChannelData(ch);
        for (let i = 0; i < d.length; i += 16) peak = Math.max(peak, Math.abs(d[i]));
      }
      pushHistory('Normalize');
      normalizeGain = peak > 0 ? 0.891 / peak : 1;
      say(`Normalize gain set to ${(20 * Math.log10(normalizeGain)).toFixed(1)} dB (peak was ${(20 * Math.log10(peak || 1)).toFixed(1)} dBFS). Applies to exports.`);
    } catch { say('Normalize measurement failed.'); }
  });
  const encodeWav = buffer => {
    const channels = 2;
    const length = buffer.length * channels * 2 + 44;
    const out = new ArrayBuffer(length);
    const view = new DataView(out);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, 'RIFF');
    view.setUint32(4, length - 8, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, buffer.sampleRate, true);
    view.setUint32(28, buffer.sampleRate * channels * 2, true);
    view.setUint16(32, channels * 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, length - 44, true);
    const chans = [buffer.getChannelData(0), buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : buffer.getChannelData(0)];
    let off = 44;
    for (let i = 0; i < buffer.length; i++) {
      for (let ch = 0; ch < channels; ch++) {
        const v = Math.max(-1, Math.min(1, chans[ch][i]));
        view.setInt16(off, v < 0 ? v * 0x8000 : v * 0x7fff, true);
        off += 2;
      }
    }
    return new Blob([out], { type: 'audio/wav' });
  };
  let controller = null;
  const exportStop = $('[data-export-stop]');
  exportStop.addEventListener('click', () => controller?.abort());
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
  };
  const exportBaseName = () => (($('[data-export-name]').value.trim() || 'mixdown').replace(/\.(wav|mp3)$/i, '').trim() || 'mixdown');
  const doExportWav = async () => {
    if (!tracks.length) return;
    exportStatus('Rendering mix…');
    $('[data-export-progress]').hidden = false;
    $('[data-export-progress]').value = 40;
    try {
      const buffer = await renderMix(true);
      $('[data-export-progress]').value = 100;
      showDownload(encodeWav(buffer), exportBaseName() + '.wav');
      exportStatus('WAV exported (' + fmtT(buffer.duration) + ').');
      say('Export ready: ' + exportBaseName() + '.wav');
    } catch { exportStatus('WAV export failed.'); }
  };
  const doExportMp3 = async () => {
    if (!tracks.length) return;
    exportStatus('Rendering mix, then encoding MP3…');
    $('[data-export-progress]').hidden = false;
    $('[data-export-progress]').value = 10;
    controller?.abort();
    const run = controller = new AbortController();
    exportStop.hidden = false;
    try {
      const buffer = await renderMix(true);
      if (run.signal.aborted) throw stopped();
      const wav = encodeWav(buffer);
      const file = new File([wav], 'mixdown.wav');
      const blob = await engineTask([file], async job => {
        await job.exec(['-i', job.names[0], '-c:a', 'libmp3lame', '-b:a', '192k', 'mixdown.mp3'], { seconds: buffer.duration });
        const data = await job.ffmpeg.readFile('mixdown.mp3');
        return new Blob([data], { type: 'audio/mpeg' });
      }, { signal: run.signal, progress: text => { exportStatus(text); setExportProgress(text); say(text); } });
      $('[data-export-progress]').value = 100;
      showDownload(blob, exportBaseName() + '.mp3');
      exportStatus('MP3 exported.');
      say('Export ready: ' + exportBaseName() + '.mp3');
    } catch (error) {
      if (run !== controller) return;
      if (error.name === 'AbortError') $('[data-export-progress]').hidden = true;
      const message = error.name === 'AbortError' ? 'MP3 export stopped.' : 'MP3 export failed.';
      exportStatus(message); say(message);
    } finally { if (run === controller) exportStop.hidden = true; }
  };
  $('[data-export-wav]').addEventListener('click', doExportWav);
  $('[data-export-mp3]').addEventListener('click', doExportMp3);
  const setAudioTool = next => {
    host.querySelectorAll('[data-audio-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.audioTool === next)));
    host.querySelectorAll('[data-opt-audio]').forEach(el => { el.hidden = el.dataset.optAudio !== next; });
  };
  host.querySelectorAll('[data-audio-tool]').forEach(btn => btn.addEventListener('click', () => setAudioTool(btn.dataset.audioTool)));
  $('[data-undo-btn]').addEventListener('click', undo);
  $('[data-redo-btn]').addEventListener('click', redo);
  const PRESETS = [['Blank project', 'blank', 'Start empty, then add tracks'], ['Demo groove', 'groove', 'Generated 4s bass and melody'], ['Test tones', 'tones', '440 Hz then 880 Hz reference']];
  const dialog = $('[data-create-dialog]');
  const renderPresets = () => {
    const grid = $('[data-create-presets]');
    const tmpl = $('[data-create-template]').value;
    grid.innerHTML = PRESETS.map(([name, key, detail]) => `<button type="button" class="create-preset ${tmpl === key ? 'is-active' : ''}" data-template-preset="${key}"><span class="preset-glyph">${key === 'blank' ? '▦' : key === 'groove' ? '♫' : '♩'}</span><strong>${name}</strong><small>${detail}</small></button>`).join('');
    grid.querySelectorAll('[data-template-preset]').forEach(btn => btn.addEventListener('click', () => {
      $('[data-create-template]').value = btn.dataset.templatePreset;
      renderPresets(); updateCreateSummary();
    }));
  };
  const updateCreateSummary = () => {
    const tmpl = $('[data-create-template]').value;
    $('[data-create-summary]').textContent = tmpl === 'blank' ? 'Empty timeline, ready for your tracks' : tmpl === 'groove' ? 'One generated groove track, 4 seconds, stereo' : 'One generated tones track, 4 seconds, stereo';
  };
  const createDialog = makeDialog(dialog, { closer: '[data-create-close]', first: '[data-create-name]' });
  const openCreateDialog = () => { renderPresets(); updateCreateSummary(); createDialog.open(); };
  const closeCreateDialog = createDialog.close;
  $('[data-create-open]').addEventListener('click', openCreateDialog);
  host.querySelectorAll('[data-create-tab]').forEach(btn => btn.addEventListener('click', () => {
    host.querySelectorAll('[data-create-tab]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
    if (btn.dataset.createTab === 'blank') {
      $('[data-create-template]').value = 'blank';
      $('[data-create-presets]').style.display = 'none';
    } else $('[data-create-presets]').style.display = '';
    renderPresets(); updateCreateSummary();
  }));
  $('[data-create-template]').addEventListener('change', () => { renderPresets(); updateCreateSummary(); });
  $('[data-create-go]').addEventListener('click', async () => {
    const tmpl = $('[data-create-template]').value;
    const name = $('[data-create-name]').value.trim() || 'Untitled mix';
    autosave.startNew();
    projectName = name;
    tracks = [];
    selected = -1;
    past = [];
    future = [];
    normalizeGain = 1;
    $('[data-export-name]').value = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'mixdown';
    renderTrackList();
    syncHistBtns();
    if (tmpl !== 'blank') {
      try {
        const buffer = await generateBuffer(tmpl);
        await addBuffer(buffer, tmpl === 'groove' ? 'Demo groove' : 'Test tones');
      } catch { say('Template generation failed.'); }
    }
    $('[data-project-info]').textContent = `Project "${name}" · ${tracks.length} track${tracks.length === 1 ? '' : 's'} · mix ${fmtT(totalLength())}.`;
    closeCreateDialog();
    say(`Created project "${name}".`);
    syncHistBtns();
  });
  $('[data-create-open-tracks]').addEventListener('click', () => { closeCreateDialog(); $('[data-add-tracks]')?.click(); });
  const toggleTrack = (key, label) => {
    const tr = track();
    if (!tr) return;
    pushHistory(label);
    tr[key] = !tr[key];
    renderTrackList();
    syncTrackFields(tr);
  };
  const shortcuts = bindShortcuts(host, [
    { keys: 'Space', label: 'Play or stop', hold: false, run: () => { if (playing) stopPlayback(); else $('[data-play]').click(); } },
    { keys: 'V', label: 'Select tool', run: () => setAudioTool('select') },
    { keys: 'E', label: 'EQ', run: () => setAudioTool('eq') },
    { keys: 'F', label: 'Fades', run: () => setAudioTool('fades') },
    { keys: 'M', label: 'Mute the track', run: () => toggleTrack('mute', 'Mute track') },
    { keys: 'S', label: 'Solo the track', run: () => toggleTrack('solo', 'Solo track') },
    ...undoKeys(undo, redo),
  ]);
  const dockModal = document.createElement('div');
  dockModal.className = 'create-dialog dock-dialog';
  dockModal.hidden = true;
  dockModal.innerHTML = `<div class="create-panel" role="dialog" aria-label="Mixdown and export"><div class="create-head"><strong>Mixdown and export</strong><button type="button" class="icon-button" data-dock-close aria-label="Close">✕</button></div><div data-dock-modal-body></div></div>`;
  $('.audio-editor').append(dockModal);
  dockModal.querySelector('[data-dock-modal-body]').append($('[data-export-name]')?.closest('.editor-group'));
  const openDockModal = makeDialog(dockModal, { closer: '[data-dock-close]' }).open;
  const runMenuAction = act => {
    if (act === 'mix-settings') openDockModal();
    else if (act === 'create') openCreateDialog();
    else if (act === 'add') $('[data-add-tracks]')?.click();
    else if (act === 'record') $('[data-record]')?.click();
    else if (act === 'clear') $('[data-clear-tracks]')?.click();
    else if (act.startsWith('exp:')) { if (act === 'exp:wav') doExportWav(); else doExportMp3(); }
    else if (act === 'undo') undo();
    else if (act === 'redo') redo();
    else if (act === 'dup') duplicateTrack(selected);
    else if (act === 'del') deleteTrack(selected);
    else if (act === 'mute') toggleTrack('mute', 'Mute track');
    else if (act === 'solo') toggleTrack('solo', 'Solo track');
    else if (act === 'reverse') toggleTrack('reverse', 'Reverse track');
    else if (act === 'eq-reset') resetEq();
    else if (act === 'play') $('[data-play]')?.click();
    else if (act === 'stop') stopPlayback();
    else if (act === 'normalize') $('[data-normalize]')?.click();
    else if (act.startsWith('view:')) {
      const v = act.slice(5);
      viewWindow = v;
      const selEl = $('[data-view-window]');
      if (selEl) selEl.value = v;
      renderTrackList();
    }
    else if (act === 'shortcuts') say(shortcuts.text());
    else if (act === 'about') say('Audio Studio: multitrack mixing with trim, EQ, fades, normalize, and WAV or MP3 export, entirely in your browser. Files never leave this device.');
  };
  bindMenus($('[data-menubar]'), runMenuAction);
  setAudioTool('select');
  syncHistBtns();
  renderTrackList();
  drawMeter(0);
  return Object.assign(() => {
    autosave.close();
    left = true;
    endAsking();
    shortcuts.dispose();
    controller?.abort();
    stopPlayback();
    if (recorder?.state === 'recording') recorder.stop();
    if (actx && actx.state !== 'closed') actx.close();
    links.clear();
  }, { restored: autosave.restore() });
}
