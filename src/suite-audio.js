// Audio Studio: multitrack editor over WebAudio, in the house editor
// chrome. Decode audio files (or generate demo tones) onto timeline tracks
// aligned by start offset, trim by dragging waveform edges, move clips by
// dragging their bodies, per-track gain/pan/EQ/fades/speed/reverse/mute/
// solo, a master bus with meter and a playhead ruler, normalize, mic
// recording, undo history, and WAV/MP3 export (MP3 via the bundled ffmpeg).
// Play and the exports use the same rendered mix.
import { icon } from './icons.js';
import { andMore, makeAutosaver, storedAs } from './autosave.js';
import { engineTask, stopped } from './shared/media.js';
import { askBeforeLeaving } from './shared/leaving.js';
import { downloadFile, recordingEnd, recordingName, rescue } from './shared/recordings.js';
import { channelsOf, decibels, edgeFades, fitFades, gainOf, openSound, peakOf, stereoOf, waveform, wavBlob, wavBytes, wavParts } from './shared/sound.js';
import { keptContext } from './shared/canvas.js';
import { bindMenus, bindShortcuts, createHistory, fileLinks, fileOffer, goneNote, isGone, keptRows, makeDialog, onFiles, oneStop, sameState, showPresets, showUndoButtons, SOUNDS, undoKeys, whyUnavailable } from './shared/studio.js';
import { reportEveryNumber } from './shared/number-fields.js';
import { nextTurn } from './shared/turns.js';
import { slug } from './shared/words.js';
// A thousandth is added, so that a second that lacks a few samples is not shown as 0.9.
const fmtT = s => { const t = Math.max(0, s) + 0.001; return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}.${Math.floor((t % 1) * 10)}`; };
const SR = 44100;
const SHORTEST = 0.05; // seconds that trimming leaves of a clip
const PEAK = gainOf(-1); // of a normalized mix
const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
const thousandths = v => Math.round(v * 1000) / 1000;
const RULER_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
// Decodes at the rate of the mix, so that sound is converted once at most, and without opening an audio device.
const decode = data => openSound(data, SR);
const copyTrack = t => ({ ...t, eq: { ...t.eq } });
// Changes are heard while the mix plays, unless it is longer than this. The old and the new mix are in memory for a
// moment, and ten minutes take 200 MB each.
const LIVE = 600;
// The reason why a mix was not made. When memory or the room for files is used up, browsers speak of permissions or
// unsupported operations.
const whyNoMix = error => error.name === 'NotSupportedError' || /NotReadableError|allocation failed/i.test(`${error.name} ${error.message}`)
  ? 'The browser has no room for a mix of this length. Close other tabs and try again, or make the mix in shorter parts.' : error.message;
let lastKey = 0; // tells the tracks apart, also after Undo, and is not stored
const newTrack = (name, buffer, source = null) => ({
  key: ++lastKey, name, buffer, source, trimStart: 0, trimEnd: buffer.duration,
  offset: 0, gainDb: 0, pan: 0, speed: 1, fadeIn: 0, fadeOut: 0,
  mute: false, solo: false, reverse: false, eq: { low: 0, mid: 0, high: 0 },
  recording: 0, // the number of what was recorded here
});
// Projects of earlier versions have the number of a recording only in its name. Longer numbers are dates in names of files.
const recordingOf = t => t.recording ?? Number(/^Recording (\d{1,3})(?: copy)*$/.exec(t.name)?.[1] || 0);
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
      <label class="switch" style="margin:0" title="Brings the peak of the whole mix to -1 dBFS, for playing and for exports"><input type="checkbox" data-normalize><span></span> Normalize</label>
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
        <label class="timeline-place" data-view-place hidden>Show from <input type="range" data-view-from min="0" max="0" step="1" value="0"> <span data-view-from-value></span></label>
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
            <button type="button" class="button secondary-button" data-export-mp3 disabled>Export MP3</button>
            <span data-export-link></span>
          </div>
          <progress data-export-progress max="100" value="0" style="width:100%" hidden></progress>
          <p class="muted" data-export-status>Exports sound like Play mix. Normalize and Master in the bar at the top of the Studio set their level.</p>
        </div>
      </aside>
    </div>
    <div class="create-dialog audio-create-dialog" data-create-dialog hidden>
      <div class="create-panel" role="dialog" aria-label="Create new audio project">
        <div class="create-head"><strong>New project</strong><button type="button" class="icon-button" data-create-close aria-label="Close">✕</button></div>
        <div class="create-body"><div>
          <div class="create-tabs" role="tablist">
            <button type="button" role="tab" data-create-tab="templates" aria-selected="true">Templates</button>
            <button type="button" role="tab" data-create-tab="blank" aria-selected="false">Blank</button>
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
  const say = text => { status.textContent = oneStop(text); };
  const STARTING = 'Starting the recording…', RECORDING = 'Recording… click again to stop.';
  // For what ends by itself, maybe after a recording has begun: the line goes on saying that the microphone is on.
  const sayDone = text => say(recording?.recorder.state === 'recording' ? `${text} ${recording.hasBegun ? RECORDING : STARTING}` : text);
  // The export settings are in a dialog that is mostly closed, so the menu bar shows the link as well.
  const links = fileLinks(), offer = fileOffer(links, $('[data-export-link]'), $('[data-export-result]'));
  let actx = null;
  let left = false;
  const endAsking = askBeforeLeaving(() => Boolean(recording || unsaved), () => Boolean(unsaved));
  const audioCtx = () => actx ||= new (window.AudioContext || window.webkitAudioContext)();
  let tracks = [];
  let selected = -1;
  const recent = new Set(); // the keys of the tracks that were selected, the last one at the end
  let playing = null;
  let preparing = false;
  let playRun = 0; // counts starts and stops, so that a mix that was rendered for an earlier one does not play
  let normalize = false;
  let viewWindow = 'auto';
  let viewFrom = 0; // the second at which a timeline window of a fixed length begins
  let projectName = '';
  let dragView = null; // the length of the timeline while a clip is dragged
  // The tracks of a session that is still loading. The steps made meanwhile hold this list and get the tracks when they are there.
  let loading = null;
  let expected = []; // these tracks as they are stored
  let drag = null; // { key, id, part, x, from, old, moved } while a waveform is dragged
  let changes = 0; // counts the changes to the mix, so that one is heard that comes while the mix is rendered
  const track = () => tracks[selected] || null;
  const anySolo = () => tracks.some(t => t.solo);
  const audible = t => !t.mute && (!anySolo() || t.solo);
  const totalLength = () => tracks.reduce((m, t) => Math.max(m, t.offset + (t.trimEnd - t.trimStart) / t.speed), 0);
  const viewLen = () => dragView ?? (viewWindow === 'auto' ? Math.max(1, totalLength()) : Number(viewWindow));
  const stepTracks = step => [...(step.before || []), ...step.tracks];
  const masterNow = () => ({ volume: $('[data-master-volume]').value, mute: $('[data-master-mute]').checked });
  const setMaster = ({ volume = 100, mute = false } = {}) => {
    $('[data-master-volume]').value = volume;
    $('[data-master-mute]').checked = mute;
  };
  const setWindow = value => {
    viewWindow = $('[data-view-window]').value = String(value);
    viewFrom = 0;
  };
  let mixed = null; // the tracks of the last step, because a change of the level alone needs no other mix
  const history = createHistory({
    capture: () => ({ tracks: tracks.map(copyTrack), before: loading, normalize, master: masterNow() }),
    restore(step) {
      const before = new Map(tracks.map(t => [t.key, t])), shown = track();
      drag = null;
      tracks = stepTracks(step).map(copyTrack);
      // The track that changed or came back is selected, of several the one that was selected last, otherwise the one that is
      // selected now.
      const changed = tracks.filter(t => !sameState(before.get(t.key), t)).map(t => t.key), last = [...recent].findLast(key => changed.includes(key)) ?? changed[0] ?? shown?.key;
      const at = tracks.findIndex(t => t.key === last);
      selected = at >= 0 ? at : clampN(selected, 0, tracks.length - 1);
      normalize = step.normalize;
      setMaster(step.master);
      if (!tracks.length) stopPlayback();
      syncLevel();
      renderTrackList();
      syncTrackFields(track());
    },
    same: (a, b) => a.normalize === b.normalize && sameState(a.master, b.master) && sameState(stepTracks(a), stepTracks(b)),
    maxBytes: 1024 ** 3,
    onChange: now => { if (!sameState(mixed, mixed = stepTracks(now.state))) hearChanges(); offer.clear(); showUndoButtons($('[data-undo-btn]'), $('[data-redo-btn]'), now); },
  });
  const undo = () => { finishTyping(); const label = history.steps[history.index]; say(history.undo() ? 'Undo: ' + label : 'Nothing to undo.'); };
  const redo = () => { finishTyping(); say(history.redo() ? 'Redo: ' + history.steps[history.index] : 'Nothing to redo.'); };
  const trackWav = buffer => wavBlob(channelsOf(buffer), buffer.sampleRate);
  // The file that a track came from is stored as it is. A track that was made here, or whose file is gone, becomes a WAV.
  const trackFile = ({ source, buffer }) => source ? {
    ...storedAs(source),
    blob: async () => { try { await source.slice(0, 1).arrayBuffer(); return source; } catch { return trackWav(buffer); } },
  } : { size: buffer.length * buffer.numberOfChannels * 2, blob: async () => trackWav(buffer), now: () => ({ data: wavBytes(channelsOf(buffer), buffer.sampleRate), type: 'audio/wav' }) };
  const autosave = makeAutosaver('autosave-audio', {
    host, say,
    capture: file => ({
      tracks: tracks.map(({ buffer, source, key, ...t }) => ({ ...t, eq: { ...t.eq }, file: file('track', source || buffer, trackFile({ source, buffer })) })),
      selected, normalize, viewWindow, projectName, fadesAsHeard: true, exportName: $('[data-export-name]').value,
      master: masterNow(),
    }),
    // Undo and Redo need the files of removed tracks.
    keep: () => history.states.flatMap(step => stepTracks(step).map(t => t.source || t.buffer)),
    title: ({ tracks: list = [], projectName: name }) => list.length ? name || andMore(list.map(t => t.name || 'Track')) : '',
    async restore(state, session) {
      stopPlayback();
      finishTyping();
      const unreadNote = stopReading('Opening the project…');
      const list = expected = state.tracks || [], before = loading = [];
      tracks = [];
      selected = -1;
      // Version 1.1.0 stored the gain that its Normalize button had set.
      normalize = Boolean(list.length && (state.normalize ?? (state.normalizeGain ?? 1) !== 1));
      setWindow(state.viewWindow ?? 'auto');
      projectName = state.projectName || '';
      if (state.exportName) $('[data-export-name]').value = state.exportName;
      setMaster(state.master || {});
      history.reset();
      syncLevel();
      renderTrackList();
      syncTrackFields(null);
      const restored = [];
      for (const [i, { file: name = `audio-track-${i}`, ...t }] of list.entries()) {
        const known = restored.find(other => other.file === name); // a duplicated track
        const source = known?.source || await session.file(name);
        const buffer = known?.buffer || source && await decode(await source.arrayBuffer().catch(() => new ArrayBuffer())).catch(() => null);
        if (session.stopped) return;
        if (!buffer) continue;
        session.link(source, name);
        // Earlier versions divided the fades by the speed when they made the mix.
        if (!state.fadesAsHeard) for (const fade of ['fadeIn', 'fadeOut']) t[fade] = (t[fade] || 0) / (t.speed || 1);
        // Decoding again can give a few samples more or less.
        const whole = Math.abs(t.trimEnd - buffer.duration) < 0.001 || !(t.trimEnd <= buffer.duration);
        restored.push({ ...newTrack('Track', buffer), ...t, trimEnd: whole ? buffer.duration : t.trimEnd, file: name, buffer, source, recording: recordingOf(t) });
      }
      // What the user has added in the meantime comes after them, also for Undo and Redo.
      const added = tracks.length;
      tracks = [...restored, ...tracks];
      before.push(...restored.map(copyTrack));
      loading = null;
      expected = [];
      offer.clear();
      selected = added ? Math.max(0, selected) + restored.length : clampN(state.selected ?? -1, -1, tracks.length - 1);
      renderTrackList();
      if (tracks.length) selectTrack(selected);
      const gone = list.length - restored.length;
      opened((restored.length || !list.length ? `Restored your autosaved session.${gone ? ` The audio of ${gone} track${gone === 1 ? ' is' : 's is'} no longer stored.` : ''}` : 'The tracks of your autosaved session are no longer stored. Add them again.') + unreadNote);
    },
  });
  const waves = new WeakMap();
  const waveOf = buffer => {
    if (!waves.has(buffer)) waves.set(buffer, waveform(channelsOf(buffer)));
    return waves.get(buffer);
  };
  // Where a clip begins and ends in the timeline, in seconds.
  const spanOf = t => [t.offset, t.offset + (t.trimEnd - t.trimStart) / t.speed];
  const isOutside = t => { const [from, to] = spanOf(t); return from >= viewFrom + viewLen() || to <= viewFrom; };
  const drawWave = (canvas, t) => {
    const ctx = keptContext(canvas);
    const { width: w, height: h } = canvas;
    const vl = viewLen();
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#10130f';
    ctx.fillRect(0, 0, w, h);
    const peak = waveOf(t.buffer);
    const sr = t.buffer.sampleRate;
    const [x0, x1] = spanOf(t).map(at => (at - viewFrom) / vl * w);
    ctx.fillStyle = '#1a2113';
    ctx.fillRect(x0, 0, Math.max(0, x1 - x0), h);
    ctx.fillStyle = t.mute ? '#5a6257' : '#d3f578';
    // Seconds of the file at a place of the canvas. A reversed clip runs backwards.
    const fileAt = x => {
      const played = clampN((viewFrom + x / w * vl - t.offset) * t.speed, 0, t.trimEnd - t.trimStart);
      return t.reverse ? t.trimEnd - played : t.trimStart + played;
    };
    for (let px = Math.max(0, Math.floor(x0)); px < Math.min(w, x1); px++) {
      const from = fileAt(px) * sr, to = fileAt(px + 1) * sr;
      const hh = Math.max(1, Math.min(1, peak(Math.min(from, to), Math.max(from, to))) * h * 0.92);
      ctx.fillRect(px, (h - hh) / 2, 1, hh);
    }
    ctx.fillStyle = '#ff4fa3';
    ctx.fillRect(x0, 0, 2, h);
    ctx.fillRect(x1 - 2, 0, 2, h);
    if (t.reverse) {
      ctx.fillStyle = '#cfd6c8';
      ctx.font = '10px sans-serif';
      ctx.fillText('REVERSED', x0 + 6, 12);
    }
    if (isOutside(t)) {
      // The page shows the canvas narrower or wider than it is, for example on a phone. The letters keep their shape.
      const isLater = x0 >= w, shown = canvas.clientWidth || w;
      ctx.save();
      ctx.scale(w / shown, 1);
      ctx.fillStyle = '#cfd6c8';
      ctx.font = '13px sans-serif';
      ctx.textAlign = isLater ? 'right' : 'left';
      ctx.fillText(isLater ? `Begins at ${fmtT(spanOf(t)[0])} ▶\ufe0e` : `◀\ufe0e Ends at ${fmtT(spanOf(t)[1])}`, isLater ? shown - 10 : 10, h / 2 + 5);
      ctx.restore();
    }
  };
  const drawRuler = (playheadSec = null) => {
    const canvas = $('[data-ruler]');
    if (!canvas) return;
    if (canvas.clientWidth && canvas.width !== canvas.clientWidth) canvas.width = canvas.clientWidth; // readable on a phone too
    const ctx = keptContext(canvas);
    const { width: w, height: h } = canvas;
    const vl = viewLen();
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#141810';
    ctx.fillRect(0, 0, w, h);
    const major = RULER_STEPS.find(step => step / vl * w >= 48) || Math.ceil(vl / w * 48 / 3600) * 3600;
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'left';
    for (let s = Math.ceil(viewFrom / major * 5) * major / 5; s <= viewFrom + vl + 0.001; s += major / 5) {
      const x = (s - viewFrom) / vl * w;
      const isMajor = Math.abs(s / major - Math.round(s / major)) < 0.01;
      ctx.fillStyle = isMajor ? '#8a9484' : '#3a4038';
      ctx.fillRect(x, isMajor ? h - 12 : h - 7, 1, isMajor ? 12 : 7);
      if (isMajor) {
        ctx.fillStyle = '#cfd6c8';
        ctx.fillText(fmtT(s).slice(0, -2), x + 3, 11);
      }
    }
    if (playheadSec != null && playheadSec >= viewFrom && playheadSec <= viewFrom + vl) {
      const x = (playheadSec - viewFrom) / vl * w;
      ctx.fillStyle = '#ff4fa3';
      ctx.fillRect(x - 1, 0, 2, h);
      ctx.beginPath();
      ctx.moveTo(x - 5, 0); ctx.lineTo(x + 5, 0); ctx.lineTo(x, 7); ctx.closePath(); ctx.fill();
    }
  };
  let typing = null; // the number field whose new value is not reported yet
  host.addEventListener('input', ({ target }) => { if (target.matches('[type=number]')) typing = target; }, true);
  for (const name of ['change', 'focusout']) host.addEventListener(name, ({ target }) => { if (target === typing) typing = null; }, true);
  reportEveryNumber(host);
  const NO_TRACK = newTrack('', { duration: 0 });
  // Without a track they show what a new one begins with, and cannot be used.
  const syncTrackFields = t => {
    const { offset, gainDb, pan, speed, fadeIn, fadeOut, mute, solo, reverse, trimStart, trimEnd, eq } = t || NO_TRACK, written = typing?.value;
    $('[data-offset]').value = thousandths(offset);
    $('[data-gain]').value = gainDb;
    $('[data-pan]').value = Math.round(pan * 100);
    $('[data-speed]').value = speed;
    $('[data-fade-in]').value = thousandths(fadeIn);
    $('[data-fade-out]').value = thousandths(fadeOut);
    $('[data-mute]').checked = mute;
    $('[data-solo]').checked = solo;
    $('[data-reverse]').checked = reverse;
    $('[data-trim-start]').value = thousandths(trimStart);
    $('[data-trim-end]').value = thousandths(trimEnd);
    host.querySelectorAll('[data-eq]').forEach(s => { s.value = eq[s.dataset.eq]; });
    host.querySelectorAll('[data-eq-value]').forEach(s => { s.textContent = eq[s.dataset.eqValue]; });
    if (t && typing) typing.value = written;
    if (t) { recent.delete(t.key); recent.add(t.key); }
    const fields = [...host.querySelectorAll('[data-opt-audio] input')];
    // A field that is disabled would lose the focus to the page, for example after Ctrl+Z.
    if (!t && fields.includes(document.activeElement)) $('[data-audio-tool][aria-pressed=true]').focus({ preventScroll: true });
    for (const field of fields) field.disabled = !t;
    syncTrackInfo();
  };
  const syncTrackInfo = () => {
    const t = track();
    if (!t) { $('[data-track-info]').textContent = 'No track selected.'; return; }
    $('[data-track-info]').textContent = `${t.name} · trim ${fmtT(t.trimStart)} → ${fmtT(t.trimEnd)} (${fmtT(t.trimEnd - t.trimStart)}) · offset ${t.offset.toFixed(1)}s · total mix ${fmtT(totalLength())}`;
  };
  // A value that is still being typed belongs to the track that is selected now.
  const finishTyping = () => typing?.dispatchEvent(new Event('change', { bubbles: true }));
  const selectTrack = (i, soft = false) => {
    if (i !== selected) finishTyping();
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
  // The rows stay in the page as long as their track does, so that a press on one is not lost when a field reports its value.
  const indexOf = key => tracks.findIndex(t => t.key === key);
  const showRows = keptRows($('[data-track-list]'), {
    make({ key }) {
      const row = document.createElement('div');
      row.setAttribute('role', 'group');
      row.innerHTML = `<div class="track-head">
        <input type="text" data-track-name aria-label="Track name">
        <small></small>
        <span class="track-btns">
          <button type="button" data-track-mute title="Mute" aria-label="Mute">M</button>
          <button type="button" data-track-solo title="Solo" aria-label="Solo">S</button>
          <button type="button" data-track-dup title="Duplicate track" aria-label="Duplicate track">⧉</button>
          <button type="button" data-track-del title="Remove track" aria-label="Remove track">✕</button>
        </span>
      </div>
      <canvas data-wave width="900" height="64" role="img"></canvas>`;
      const on = (name, type, run) => row.querySelector(`[data-${name}]`).addEventListener(type, run);
      row.addEventListener('click', event => { if (!event.target.closest('button,input')) selectTrack(indexOf(key)); });
      on('track-name', 'change', ({ target: input }) => {
        const t = tracks[indexOf(key)], name = input.value.trim();
        input.value = name || t.name;
        if (!name || name === t.name) return;
        t.name = name;
        renderTrackList();
        syncTrackInfo();
        history.commit('Rename track');
        say('Track renamed to ' + name + '.');
      });
      on('track-name', 'focus', () => { if (indexOf(key) !== selected) selectTrack(indexOf(key), true); });
      for (const kind of ['mute', 'solo']) on('track-' + kind, 'click', () => { selectTrack(indexOf(key), true); toggleTrack(kind); });
      on('track-dup', 'click', () => duplicateTrack(indexOf(key)));
      on('track-del', 'click', () => deleteTrack(indexOf(key)));
      dragWave(row.querySelector('canvas'), key);
      return row;
    },
    update(row, t, i) {
      const input = row.querySelector('[data-track-name]'), wave = row.querySelector('canvas');
      row.className = `track-row ${i === selected ? 'is-active' : ''}`;
      row.dataset.trackRow = i;
      row.setAttribute('aria-label', t.name);
      for (const name of ['name', 'mute', 'solo', 'dup', 'del']) row.querySelector(`[data-track-${name}]`).setAttribute('data-track-' + name, i);
      // A name that is being typed stays.
      if (input !== document.activeElement) input.value = t.name;
      row.querySelector('small').textContent = `${fmtT(t.buffer.duration)} · ${t.buffer.numberOfChannels}ch · ${t.offset.toFixed(1)}s offset · ${Math.round(t.gainDb * 10) / 10}dB${t.mute ? ' · muted' : ''}${t.solo ? ' · solo' : ''}${t.reverse ? ' · reversed' : ''}${isOutside(t) ? ' · outside of the window' : ''}`;
      for (const kind of ['mute', 'solo']) row.querySelector(`[data-track-${kind}]`).setAttribute('aria-pressed', t[kind]);
      wave.dataset.wave = i;
      wave.setAttribute('aria-label', `Waveform for ${t.name}. ${isOutside(t) ? `It lies outside of the timeline window, from ${spanOf(t).map(fmtT).join(' to ')}.` : 'Drag edges to trim, drag body to move.'}`);
      drawWave(wave, t);
    },
    empty: '<p class="muted">No tracks yet. Add files or create a project with the demo groove.</p>',
  });
  const dragWave = (canvas, key) => {
    const own = () => tracks[indexOf(key)];
    const secondsAt = event => { const { left: from, width } = canvas.getBoundingClientRect(); return viewFrom + (event.clientX - from) / width * viewLen(); };
    // Edges are caught within some pixels on the screen, but never on more than half of a short clip.
    const partAt = event => {
      const second = canvas.getBoundingClientRect().width / viewLen(), at = secondsAt(event), [from, to] = spanOf(own());
      const near = Math.min(event.pointerType === 'touch' ? 20 : 8, (to - from) * second / 4) / second;
      const [toStart, toEnd] = [Math.abs(at - from), Math.abs(at - to)], most = 8 / second;
      if (toStart > (at < from ? most : near) && toEnd > (at > to ? most : near)) return 'move';
      return toStart < toEnd ? 'start' : 'end';
    };
    const showPart = part => { canvas.style.cursor = part === 'move' ? 'grab' : 'ew-resize'; };
    canvas.addEventListener('pointerdown', event => {
      if (drag || event.button) return;
      finishTyping();
      if (indexOf(key) !== selected) selectTrack(indexOf(key), true);
      const { trimStart, trimEnd, offset } = own();
      try { canvas.setPointerCapture(event.pointerId); } catch { /* synthetic */ }
      drag = { key, id: event.pointerId, part: partAt(event), x: event.clientX, from: secondsAt(event), old: { trimStart, trimEnd, offset }, moved: false };
      canvas.dataset.drag = drag.part;
      showPart(drag.part);
    });
    const isDragged = event => drag?.key === key && event.pointerId === drag.id;
    canvas.addEventListener('pointermove', event => {
      if (!drag) { showPart(partAt(event)); return; }
      if (!isDragged(event) || (!drag.moved && Math.abs(event.clientX - drag.x) < 2)) return;
      drag.moved = true;
      dragView ??= viewLen();
      const t = own(), { old, part } = drag, by = secondsAt(event) - drag.from;
      if (part === 'move') t.offset = clampN(old.offset + by, 0, 3600);
      else if (part === 'end') trimTo(t, t.reverse ? { trimStart: old.trimStart - by * t.speed } : { trimEnd: old.trimEnd + by * t.speed });
      else {
        // The rest of the clip keeps its place, so the left edge can go back to the start of the timeline at most.
        const cut = clampN(by, -old.offset, 3600 - old.offset) * t.speed;
        trimTo(t, t.reverse ? { trimEnd: old.trimEnd - cut } : { trimStart: old.trimStart + cut });
        t.offset = Math.max(0, old.offset + (t.reverse ? old.trimEnd - t.trimEnd : t.trimStart - old.trimStart) / t.speed);
        drag.stuck = by < -old.offset && (t.reverse ? t.trimEnd < t.buffer.duration : t.trimStart > 0);
      }
      drawWave(canvas, t);
      drawRuler();
      syncTrackFields(t);
    });
    const end = event => {
      delete canvas.dataset.drag;
      if (!isDragged(event)) return;
      const { moved, part, old, stuck } = drag;
      drag = null;
      if (!moved) return;
      // The browser has taken over the touch, for example to scroll.
      if (event.type === 'pointercancel') Object.assign(own(), old);
      else history.commit(part === 'move' ? 'Move clip' : 'Trim clip');
      renderTrackList();
      syncTrackFields(track());
      if (stuck && event.type === 'pointerup') say('The clip begins at the start of the timeline. To get back more of its beginning, move it to the right first or type a ' + (own().reverse ? 'later Trim end.' : 'smaller Trim start.'));
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  };
  const renderTrackList = () => {
    const box = $('[data-track-list]');
    if (drag && indexOf(drag.key) < 0) drag = null; // its track is gone
    if (!drag) {
      dragView = null;
      const last = viewWindow === 'auto' ? 0 : Math.max(0, Math.ceil(totalLength() - viewLen() - 0.001)), place = $('[data-view-from]');
      viewFrom = Math.min(viewFrom, last);
      place.max = last;
      place.value = viewFrom;
      const shown = [viewFrom, viewFrom + viewLen()].map(at => fmtT(at).slice(0, -2)).join(' to ');
      place.setAttribute('aria-valuetext', shown);
      $('[data-view-from-value]').textContent = shown;
      $('[data-view-place]').hidden = !last;
    }
    const focused = box.contains(document.activeElement) && document.activeElement;
    const name = focused && [...focused.attributes].map(({ name }) => name).find(name => name.startsWith('data-track-')), at = selected;
    showRows(tracks);
    // The control that had the focus is gone with its track. The same one of the track in its place gets it.
    if (focused && !focused.isConnected) box.querySelector(`[${name}="${at}"]`)?.focus({ preventScroll: true });
    $('[data-export-wav]').disabled = !tracks.length;
    $('[data-export-mp3]').disabled = !tracks.length;
    const outside = tracks.filter(isOutside).length;
    $('[data-timeline-info]').textContent = tracks.length ? `${tracks.length} track${tracks.length === 1 ? '' : 's'} · mix length ${fmtT(totalLength())} · window ${viewWindow === 'auto' ? 'auto-fit' : `${viewFrom ? fmtT(viewFrom) + ' to ' : ''}${fmtT(viewFrom + viewLen())}`}${outside ? ` · ${outside} clip${outside === 1 ? '' : 's'} outside of it` : ''}` : 'No tracks yet.';
    if (!playing) $('[data-playback-time]').textContent = `0:00.0 / ${fmtT(totalLength())}`;
    showProject();
    drawRuler();
    autosave.schedule();
  };
  const showProject = () => {
    $('[data-project-info]').textContent = projectName || tracks.length ? `${projectName ? `Project "${projectName}"` : 'Project without a name'} · ${tracks.length} track${tracks.length === 1 ? '' : 's'} · mix ${fmtT(totalLength())}.` : 'No project yet. Tracks play in parallel from their offsets.';
  };
  const addTracks = (added, label) => {
    tracks.push(...added);
    if (selected < 0) selected = 0;
    renderTrackList();
    syncTrackFields(track());
    if (label) history.commit(label);
    autosave.flush();
  };
  // Limits a new start or end of a clip to its file and to the other end.
  const trimTo = (t, { trimStart, trimEnd }) => {
    const { duration } = t.buffer;
    if (trimStart !== undefined) t.trimStart = clampN(trimStart, 0, Math.max(0, t.trimEnd - SHORTEST));
    if (trimEnd !== undefined) t.trimEnd = clampN(trimEnd, Math.min(duration, t.trimStart + SHORTEST), duration);
  };
  // Without tracks nothing is left to normalize, and the next ones start at their own level.
  const emptied = () => {
    if (tracks.length) return;
    stopPlayback();
    normalize = false;
    syncLevel();
  };
  const noTrack = () => say(tracks.length ? 'Select a track first.' : 'Add tracks first.');
  const deleteTrack = i => {
    finishTyping();
    const idx = i ?? selected;
    if (idx < 0) { noTrack(); return; }
    tracks.splice(idx, 1);
    selected = Math.min(idx, tracks.length - 1);
    emptied();
    renderTrackList();
    syncTrackFields(track());
    history.commit('Remove track');
    say('Track removed. Undo restores it.');
  };
  const duplicateTrack = i => {
    finishTyping();
    const idx = i ?? selected;
    const src = tracks[idx];
    if (!src) { noTrack(); return; }
    tracks.splice(idx + 1, 0, { ...copyTrack(src), key: ++lastKey, name: src.name + ' copy' });
    selected = idx + 1;
    selectTrack(selected);
    history.commit('Duplicate track');
    say('Track duplicated.');
  };
  // For another project: files that were chosen for the one before and its recording do not get into it. `text` is shown
  // until the project is there, because what the line said about them is no longer true. Returns a sentence about the files.
  // The one about the recording comes later, and not before the project is there and opened() says so.
  let reading = new AbortController(), unfinished = [], opening = false, aside = '';
  const opened = text => {
    opening = false;
    sayDone(text + aside);
    aside = '';
  };
  const sayAside = text => { if (opening) aside += text; else say(status.textContent + text); };
  const stopReading = text => {
    opening = true;
    say(text);
    if (recording) endRecording();
    const names = unfinished.map(file => file.name), one = names.length === 1;
    reading.abort();
    [reading, unfinished] = [new AbortController(), []];
    return names.length ? ` Not added, because ${one ? 'it was' : 'they were'} still being read: ${andMore(names)}. Add ${one ? 'it' : 'them'} again.` : '';
  };
  onFiles($('[data-add-tracks]'), async files => {
    const added = [], unread = [], empty = [], gone = [], { signal } = reading;
    unfinished.push(...files);
    say(files.length === 1 ? `Opening ${files[0].name}…` : `Opening ${files.length} files…`);
    for (const file of files) {
      try { added.push(newTrack(file.name.replace(/\.[^.]+$/, ''), await decode(await file.arrayBuffer()), file)); } catch { (!file.size ? empty : await isGone(file) ? gone : unread).push(file.name); }
      if (signal.aborted) return;
    }
    unfinished = unfinished.filter(file => !files.includes(file));
    if (added.length) addTracks(added, 'Add tracks');
    sayDone([
      added.length && `Added ${added.length} track${added.length === 1 ? '' : 's'}.`,
      gone.length && goneNote(gone.join(', '), { many: gone.length > 1, again: 'Add' }),
      empty.length && `Could not read ${empty.join(', ')}. ${empty.length === 1 ? 'The file is' : 'The files are'} empty.`,
      unread.length && `Could not decode ${unread.join(', ')}. Audio Converter can turn many other formats into WAV.`,
    ].filter(Boolean).join(' '));
  });
  const recordButton = $('[data-record]');
  let recording = null; // { recorder, end } while the microphone is on
  let unsaved = 0; // recordings that have ended and are no tracks yet
  let asking = false;
  // Also counts those that Undo brings back or that are still being opened. A file can have the name already.
  const nextRecording = () => {
    const known = [...history.states.flatMap(stepTracks), ...tracks, ...expected];
    let number = 1 + Math.max(0, ...known.map(recordingOf));
    while (known.some(t => t.name === `Recording ${number}`)) number++;
    return number;
  };
  const microphoneOff = stream => stream.getTracks().forEach(t => t.stop());
  const endRecording = () => recording.end();
  recordButton.addEventListener('click', async () => {
    if (recording) { endRecording(); return; }
    if (asking) return;
    asking = recordButton.disabled = true;
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (left) { microphoneOff(stream); return; }
      const recorder = new MediaRecorder(stream), end = recordingEnd(recorder), parts = [], { signal } = reading;
      recorder.ondataavailable = event => parts.push(event.data);
      // Firefox opens the microphone after start(), and that can take two seconds. What was said before this event is not in the file.
      recorder.onstart = () => {
        if (recording?.recorder !== recorder || recorder.state !== 'recording') return;
        recording.hasBegun = true;
        if (status.textContent.includes(STARTING)) say(status.textContent.replace(STARTING, RECORDING));
      };
      recorder.onstop = async () => {
        microphoneOff(stream);
        recording = null;
        recordButton.textContent = 'Record mic';
        recordButton.setAttribute('aria-pressed', 'false');
        const blob = new Blob(parts, { type: recorder.mimeType || 'audio/webm' });
        if (!blob.size) { if (signal.aborted) sayAside(' Nothing was recorded.'); else say('Nothing was recorded.'); return; }
        const file = recordingName('audio-recording', blob.type);
        unsaved++;
        try {
          if (!signal.aborted) say('Opening the recording…');
          const buffer = signal.aborted ? null : await decode(await blob.arrayBuffer()).catch(() => null);
          if (left) { await rescue(app, blob, file); return; }
          if (!buffer || signal.aborted) {
            const kept = await app.keep(blob, file);
            if (!kept) downloadFile(blob, file);
            const where = kept ? `It is kept in Your Files as ${file}.` : `It was downloaded as ${file}, because Your Files does not keep it.`;
            if (signal.aborted) sayAside(` The recording for the project before has ended. ${where}`);
            else sayDone(`This browser cannot open the recording as a track. ${where}`);
            return;
          }
          const number = nextRecording(), name = `Recording ${number}`;
          addTracks([{ ...newTrack(name, buffer, blob), recording: number }], 'Add recording');
          selectTrack(tracks.length - 1);
          sayDone(`Added ${name} (${fmtT(buffer.duration)}).`);
        } finally { unsaved--; }
      };
      recorder.start(200);
      recording = { recorder, end, hasBegun: false };
      recordButton.textContent = 'Stop recording';
      recordButton.setAttribute('aria-pressed', 'true');
      say(STARTING);
    } catch {
      if (stream) microphoneOff(stream);
      say(whyUnavailable('Microphone access was denied or unavailable.'));
    } finally {
      asking = recordButton.disabled = false;
      if (document.activeElement === document.body && recordButton.getClientRects().length) recordButton.focus({ preventScroll: true });
    }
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
  const withTrack = (label, fn) => {
    const t = track();
    if (!t) { noTrack(); return false; }
    fn(t);
    renderTrackList();
    syncTrackFields(t);
    history.commit(label);
    return true;
  };
  // An empty field changes nothing and shows the value again.
  const onNumber = (sel, label, set) => $(sel).addEventListener('change', event => withTrack(label, t => { if (event.target.value.trim()) set(t, Number(event.target.value) || 0); }));
  onNumber('[data-offset]', 'Move clip', (t, v) => { t.offset = clampN(v, 0, 3600); });
  onNumber('[data-trim-start]', 'Trim start', (t, v) => trimTo(t, { trimStart: v }));
  onNumber('[data-trim-end]', 'Trim end', (t, v) => trimTo(t, { trimEnd: v }));
  onNumber('[data-gain]', 'Gain', (t, v) => { t.gainDb = clampN(v, -40, 24); });
  onNumber('[data-speed]', 'Speed', (t, v) => { t.speed = clampN(v, 0.25, 3); });
  onNumber('[data-fade-in]', 'Fade in', (t, v) => { t.fadeIn = clampN(v, 0, 60); });
  onNumber('[data-fade-out]', 'Fade out', (t, v) => { t.fadeOut = clampN(v, 0, 60); });
  // A slider makes one step for Undo from the press to the release. Firefox sends no `change` when it comes back to the
  // value of its last one, as after Undo, so the next press begins a step as well.
  const oneStep = slider => { for (const type of ['change', 'keydown', 'pointerdown']) slider.addEventListener(type, history.seal); };
  const onSlider = (slider, label, set) => {
    slider.addEventListener('input', () => {
      const t = track();
      if (!t) return;
      set(t, Number(slider.value));
      history.commit(label, { merge: `${label} ${selected}` });
    });
    oneStep(slider);
  };
  onSlider($('[data-pan]'), 'Pan', (t, v) => { t.pan = clampN(v / 100, -1, 1); });
  host.querySelectorAll('[data-eq]').forEach(slider => onSlider(slider, 'EQ ' + slider.dataset.eq, (t, v) => {
    t.eq[slider.dataset.eq] = v;
    $(`[data-eq-value="${slider.dataset.eq}"]`).textContent = v;
  }));
  const TOGGLES = { mute: ['Mute track', 'Unmute track'], solo: ['Solo track', 'Unsolo track'], reverse: ['Reverse track', 'Unreverse track'] };
  const toggleTrack = (key, on = !track()?.[key]) => withTrack(TOGGLES[key][on ? 0 : 1], t => { t[key] = on; });
  for (const key of Object.keys(TOGGLES)) $(`[data-${key}]`).addEventListener('change', event => toggleTrack(key, event.target.checked));
  const resetEq = () => withTrack('Reset EQ', t => { t.eq = { low: 0, mid: 0, high: 0 }; });
  $('[data-eq-reset]').addEventListener('click', resetEq);
  host.querySelectorAll('[data-fade-preset]').forEach(btn => btn.addEventListener('click', () => {
    const v = Number(btn.dataset.fadePreset);
    if (withTrack('Fade preset', t => { t.fadeIn = v; t.fadeOut = v; })) say(`Fades set to ${v}s in and out.`);
  }));
  $('[data-track-del]').addEventListener('click', () => deleteTrack(selected));
  $('[data-dup-track]').addEventListener('click', () => duplicateTrack(selected));
  $('[data-clear-tracks]').addEventListener('click', () => {
    if (!tracks.length) { say('No tracks to clear.'); return; }
    tracks = [];
    selected = -1;
    emptied();
    renderTrackList();
    syncTrackFields(null);
    history.commit('Clear tracks');
    say('Tracks cleared. Undo restores them.');
  });
  // The level of the whole mix, which Normalize sets from its peak and Master and Mute by hand.
  const levelOf = ({ peak }) => {
    if ($('[data-master-mute]').checked) return 0;
    if (normalize) return peak ? PEAK / peak : 1;
    return Number($('[data-master-volume]').value) / 100;
  };
  const syncLevel = () => {
    const volume = $('[data-master-volume]');
    $('[data-normalize]').checked = normalize;
    volume.disabled = normalize;
    volume.title = normalize ? 'Normalize sets the level of the mix.' : '';
    $('[data-master-volume-value]').textContent = volume.value + '%';
    // Quickly, but without a click.
    if (playing) playing.gain.gain.setTargetAtTime(levelOf(playing.mix), actx.currentTime, 0.01);
  };
  // What a listener should know about the level, for the message after playing and exporting.
  const levelNote = mix => {
    const level = levelOf(mix), over = decibels(mix.peak * level);
    if (!mix.peak) return ' It is silent.';
    if (!level) return ' It is silent, because Master is muted or at 0.';
    if (normalize) return ` Normalize changed its level by ${decibels(level).toFixed(1)} dB.`;
    return over > 0.05 ? ` It is ${over.toFixed(1)} dB too loud, so its peaks are cut off. Lower Master or turn on Normalize.` : '';
  };
  const setNormalize = on => {
    if (on && !tracks.length) { say('Add tracks first.'); syncLevel(); return; }
    normalize = on;
    syncLevel();
    history.commit('Normalize');
    say(on ? 'Normalize is on: the peak of the mix is at -1 dBFS when it plays and in exports.' : 'Normalize is off: Master sets the level again.');
  };
  $('[data-normalize]').addEventListener('change', event => setNormalize(event.target.checked));
  $('[data-master-volume]').addEventListener('input', () => { syncLevel(); history.commit('Master volume', { merge: 'Master volume' }); });
  oneStep($('[data-master-volume]'));
  $('[data-master-mute]').addEventListener('change', ({ target }) => { syncLevel(); history.commit(target.checked ? 'Mute Master' : 'Unmute Master'); });
  $('[data-export-name]').addEventListener('input', offer.clear);
  const showWindow = value => { setWindow(value); renderTrackList(); };
  $('[data-view-window]').addEventListener('change', event => showWindow(event.target.value));
  $('[data-view-from]').addEventListener('input', event => { viewFrom = Number(event.target.value); renderTrackList(); });
  // What a track plays: two channels where the browser would drop some, and backwards if chosen.
  const soundOf = t => {
    let channels = stereoOf(channelsOf(t.buffer));
    if (!channels && !t.reverse) return t.buffer;
    channels ||= channelsOf(t.buffer).map(data => data.slice());
    if (t.reverse) channels.forEach(data => data.reverse());
    const sound = new AudioBuffer({ numberOfChannels: channels.length, length: t.buffer.length, sampleRate: t.buffer.sampleRate });
    channels.forEach((data, i) => sound.copyToChannel(data, i));
    return sound;
  };
  // One channel, or two that are the same, as version 1.1.0 stored such a file.
  const isMono = sound => {
    const [left, right] = channelsOf(sound);
    for (let i = 0; right && i < left.length; i++) if (left[i] !== right[i]) return false;
    return sound.numberOfChannels < 3;
  };
  // The whole mix and its peak. The level is applied afterwards, so that it can change while the mix plays.
  const renderMix = async () => {
    const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(totalLength() * SR - 0.01)), SR);
    for (const t of tracks) {
      if (!audible(t)) continue;
      const src = ctx.createBufferSource();
      const segDur = t.trimEnd - t.trimStart;
      src.buffer = soundOf(t);
      src.playbackRate.value = t.speed;
      const gain = ctx.createGain();
      // One and two channels take the same way, and 5.1 is mixed to two before the pan.
      gain.channelCount = 2;
      gain.channelCountMode = 'explicit';
      const g = gainOf(t.gainDb);
      const [t0, t1] = spanOf(t), [leastIn, leastOut] = edgeFades({ from: t.trimStart, to: t.trimEnd, length: t.buffer.duration, reverse: t.reverse });
      // Firefox moves the ends of a ramp to whole samples, so they are there already.
      const whole = time => Math.round(time * SR) / SR;
      const [fadeIn, fadeOut] = fitFades(t1 - t0, Math.max(leastIn, t.fadeIn), Math.max(leastOut, t.fadeOut));
      gain.gain.setValueAtTime(fadeIn ? 0 : g, whole(t0));
      if (fadeIn) gain.gain.linearRampToValueAtTime(g, whole(t0 + fadeIn));
      if (fadeOut) {
        // A ramp from g to g, because a value set at a time ends a ramp that is still running.
        gain.gain.linearRampToValueAtTime(g, whole(Math.max(t0 + fadeIn, t1 - fadeOut)));
        gain.gain.linearRampToValueAtTime(0, whole(t1));
      }
      const chain = [src, gain];
      for (const [type, frequency, db] of [['lowshelf', 200, t.eq.low], ['peaking', 1000, t.eq.mid], ['highshelf', 4000, t.eq.high]]) {
        if (!db) continue;
        const filter = ctx.createBiquadFilter();
        filter.type = type;
        filter.frequency.value = frequency;
        filter.gain.value = db;
        if (type === 'peaking') filter.Q.value = 0.9;
        chain.push(filter);
      }
      const last = chain.reduce((from, to) => from.connect(to));
      if (t.pan && isMono(src.buffer)) {
        // The panner would add one side to the other, which makes the same sound on both up to twice as loud.
        const sides = ctx.createChannelMerger(2);
        [t.pan, -t.pan].forEach((away, i) => {
          const side = ctx.createGain();
          side.channelCount = 1;
          side.channelCountMode = 'explicit';
          side.gain.value = away > 0 ? Math.cos(away * Math.PI / 2) : 1;
          last.connect(side).connect(sides, 0, i);
        });
        sides.connect(ctx.destination);
      } else {
        const pan = ctx.createStereoPanner();
        pan.pan.value = t.pan;
        last.connect(pan).connect(ctx.destination);
      }
      src.start(t0, t.reverse ? t.buffer.duration - t.trimEnd : t.trimStart, segDur);
    }
    const buffer = await ctx.startRendering();
    return { buffer, peak: peakOf(channelsOf(buffer)) };
  };
  const drawMeter = level => {
    const canvas = $('[data-meter]');
    if (!canvas) return;
    const ctx = keptContext(canvas);
    ctx.fillStyle = '#10130f';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const w = Math.min(canvas.width, level * canvas.width);
    ctx.fillStyle = level > 0.9 ? '#ff5d5d' : '#d3f578';
    ctx.fillRect(0, 0, w, canvas.height);
  };
  // Only one of Play and Stop can be used. The focus goes from one to the other.
  const showPlaying = on => {
    const [use, rest] = on ? [$('[data-stop]'), $('[data-play]')] : [$('[data-play]'), $('[data-stop]')];
    use.disabled = false;
    if (document.activeElement === rest) use.focus({ preventScroll: true });
    rest.disabled = true;
  };
  // Says so only where the line still tells that the mix plays, and nothing else that has happened since.
  const stopPlayback = (why = 'Stopped.') => {
    playRun++;
    if (preparing || playing?.said === status.textContent) sayDone(why);
    preparing = false;
    if (playing) {
      try { playing.source.stop(); } catch { /* already stopped */ }
      cancelAnimationFrame(playing.raf);
      playing = null;
    }
    showPlaying(false);
    drawMeter(0);
    drawRuler();
    $('[data-playback-time]').textContent = `0:00.0 / ${fmtT(totalLength())}`;
  };
  // The sound that is to begin now has to be told a moment earlier. Otherwise it begins late and is behind the time shown.
  const AHEAD = 0.03;
  // Plays a mix from the place on that belongs to `when`, a time of the audio context. `gain` is its level.
  const playFrom = (mix, when, gain) => {
    const source = actx.createBufferSource();
    source.buffer = mix.buffer;
    source.connect(gain).connect(playing.analyser);
    source.onended = () => { if (playing?.source === source) stopPlayback('The mix has ended.'); };
    source.start(when, when - playing.startedAt);
    Object.assign(playing, { source, gain, mix });
  };
  // Called for every change to the mix. While it plays, it is made again and goes on where it was, one after the other
  // until the last change is heard.
  let hearing = false;
  const hearChanges = async () => {
    changes++;
    if (!playing || hearing) return;
    hearing = true;
    try {
      while (playing && playing.changes !== changes) {
        // Moves of a slider come one after the other. What else is said about the change comes first.
        await new Promise(resolve => setTimeout(resolve, 60));
        if (!playing) return;
        if (Math.max(totalLength(), playing.mix.buffer.duration) > LIVE) {
          playing.changes = changes;
          if (playing.isTold) continue;
          const before = status.textContent === playing.said ? '' : status.textContent + ' ';
          playing.isTold = true;
          say(before + 'The mix is longer than 10 minutes, so changes are heard from the next Play mix on.');
          playing.said = status.textContent;
          continue;
        }
        const own = playRun, now = changes, mix = await renderMix().catch(() => null);
        if (own !== playRun || !playing) continue;
        playing.changes = now;
        if (!mix) continue;
        const from = Math.max(playing.startedAt, actx.currentTime + AHEAD), end = from + 0.015, { source: old, gain: faded } = playing, isShown = status.textContent === playing.said;
        if (from - playing.startedAt >= mix.buffer.duration) { stopPlayback('The mix has ended.'); return; }
        // One goes over into the other within some milliseconds, so that nothing clicks.
        const gain = actx.createGain();
        gain.gain.setValueAtTime(0, from);
        gain.gain.linearRampToValueAtTime(levelOf(mix), end);
        faded.gain.cancelScheduledValues(0);
        faded.gain.setValueAtTime(levelOf(playing.mix), from);
        faded.gain.linearRampToValueAtTime(0, end);
        playFrom(mix, from, gain);
        old.stop(end);
        playing.said = playingText(mix);
        if (isShown) say(playing.said);
      }
    } finally { hearing = false; }
  };
  const playingText = mix => `Playing mix (${fmtT(mix.buffer.duration)}).${levelNote(mix)}`;
  const startPlayback = async () => {
    if (!tracks.length) { say('Add tracks first.'); return; }
    stopPlayback();
    const own = playRun, now = changes;
    preparing = true;
    showPlaying(true);
    say('Rendering preview mix…');
    try {
      const mix = await renderMix();
      if (own !== playRun) return;
      const ctx = audioCtx();
      // Firefox never answers on a computer without a sound output.
      const starts = await Promise.race([ctx.resume().then(() => true), new Promise(late => setTimeout(late, 5000))]);
      if (own !== playRun) return;
      if (!starts) {
        preparing = false;
        stopPlayback();
        say('This browser found no sound output. Connect headphones or speakers, or export the mix.');
        return;
      }
      const gain = ctx.createGain(), analyser = ctx.createAnalyser();
      gain.gain.value = levelOf(mix);
      analyser.fftSize = 512;
      analyser.connect(ctx.destination);
      const data = new Float32Array(analyser.fftSize);
      const tick = () => {
        if (playing?.analyser !== analyser) return;
        analyser.getFloatTimeDomainData(data);
        drawMeter(peakOf([data]));
        const pos = ctx.currentTime - playing.startedAt;
        drawRuler(pos);
        $('[data-playback-time]').textContent = `${fmtT(pos)} / ${fmtT(playing.mix.buffer.duration)}`;
        playing.raf = requestAnimationFrame(tick);
      };
      playing = { analyser, startedAt: ctx.currentTime + AHEAD, changes: now, said: playingText(mix), raf: requestAnimationFrame(tick) };
      playFrom(mix, playing.startedAt, gain);
      preparing = false;
      say(playing.said);
      // Something may have been changed while the mix was rendered.
      if (now !== changes) hearChanges();
    } catch (error) {
      if (own !== playRun) return;
      preparing = false;
      stopPlayback();
      say('Preview render failed. ' + whyNoMix(error));
    }
  };
  $('[data-play]').addEventListener('click', startPlayback);
  $('[data-stop]').addEventListener('click', () => stopPlayback());
  let controller = null;
  const exportStop = $('[data-export-stop]');
  exportStop.addEventListener('click', () => controller?.abort());
  const exportStatus = text => { $('[data-export-status]').textContent = oneStop(text); };
  const setExportProgress = text => {
    const bar = $('[data-export-progress]');
    const m = String(text || '').match(/(?<!\d)(\d+(?:\.\d+)?)\s*%/);
    if (m) { bar.hidden = false; bar.value = Math.round(Number(m[1])); }
  };
  const exportBaseName = () => (($('[data-export-name]').value.trim() || 'mixdown').replace(/\.(wav|mp3)$/i, '').trim() || 'mixdown');
  // The mix as a WAV file at its level, made in parts so that the page stays usable and Stop works.
  const mixWav = async signal => {
    const mix = await renderMix(), parts = [];
    const note = levelNote(mix), seconds = mix.buffer.duration;
    // A part for which the browser has no room looks like any other until it is read.
    let read = 0;
    const checkParts = () => Promise.all(parts.slice(read, read = parts.length).map(part => part.slice(0, 1).arrayBuffer()));
    for (const part of wavParts(channelsOf(mix.buffer), SR, levelOf(mix))) {
      parts.push(new Blob([part]));
      if (parts.length % 8 === 0) { await checkParts(); await nextTurn(); }
      if (signal.aborted) throw stopped();
    }
    await checkParts();
    return { wav: new File(parts, 'mixdown.wav', { type: 'audio/wav' }), note, seconds };
  };
  const exportMix = async format => {
    if (!tracks.length) { say('Add tracks first.'); return; }
    controller?.abort();
    const run = controller = new AbortController(), { signal } = run;
    const bar = $('[data-export-progress]'), name = `${exportBaseName()}.${format.toLowerCase()}`, since = offer.changes;
    const report = text => { exportStatus(text); say(text); };
    bar.hidden = exportStop.hidden = false;
    bar.value = 10;
    report('Rendering mix…');
    try {
      const { wav, note, seconds } = await mixWav(signal);
      const blob = format === 'WAV' ? wav : await engineTask([wav], async job => {
        await job.exec(['-i', job.names[0], '-c:a', 'libmp3lame', '-b:a', '192k', 'mixdown.mp3'], { seconds });
        return new Blob([await job.result('mixdown.mp3', { audio: true })], { type: 'audio/mpeg' });
      }, { signal, inPlace: true, progress: text => { report(text); setExportProgress(text); } });
      await blob.slice(0, 1).arrayBuffer(); // There can be no room for the finished file either.
      if (signal.aborted) throw stopped();
      bar.value = 100;
      // When something was changed meanwhile, the file is saved at once, because the work of minutes should not be lost.
      const isCurrent = since === offer.changes;
      offer.show(blob, name, { save: !isCurrent, since });
      exportStatus(`${format} exported (${fmtT(seconds)}).${note}`);
      sayDone(isCurrent ? `Export ready: ${name}.${note}` : `Downloaded ${name}. It is the mix from before your last changes.${note}`);
    } catch (error) {
      if (run !== controller) return;
      bar.hidden = true;
      report(error.name === 'AbortError' ? `${format} export stopped.` : `${format} export failed. ${whyNoMix(error)}`);
    } finally {
      if (run === controller) {
        if (document.activeElement === exportStop) $('[data-export-wav]').focus({ preventScroll: true });
        exportStop.hidden = true;
      }
    }
  };
  $('[data-export-wav]').addEventListener('click', () => exportMix('WAV'));
  $('[data-export-mp3]').addEventListener('click', () => exportMix('MP3'));
  const setAudioTool = next => {
    host.querySelectorAll('[data-audio-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.audioTool === next)));
    host.querySelectorAll('[data-opt-audio]').forEach(el => { el.hidden = el.dataset.optAudio !== next; });
  };
  // The same for the user, who then sees the settings of the tool, also on a phone, where they stand far below the button.
  // Select is used on the waveforms.
  const openAudioTool = next => {
    setAudioTool(next);
    if (next === 'select') return;
    const options = $(`[data-opt-audio="${next}"]`), { top, height } = options.getBoundingClientRect();
    if (top >= (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0) - 1 && top + Math.min(height, 160) <= innerHeight) return;
    options.closest('.editor-group').scrollIntoView({ block: 'start' });
    // The next Tab goes to the first of them.
    options.tabIndex = -1;
    options.setAttribute('role', 'group');
    options.setAttribute('aria-label', $(`[data-audio-tool="${next}"]`).textContent);
    options.focus({ preventScroll: true });
  };
  host.querySelectorAll('[data-audio-tool]').forEach(btn => btn.addEventListener('click', () => openAudioTool(btn.dataset.audioTool)));
  $('[data-undo-btn]').addEventListener('click', undo);
  $('[data-redo-btn]').addEventListener('click', redo);
  const PRESETS = [['Blank project', 'blank', 'Start empty, then add tracks'], ['Demo groove', 'groove', 'Generated 4s bass and melody'], ['Test tones', 'tones', '440 Hz then 880 Hz reference']];
  const dialog = $('[data-create-dialog]');
  const renderPresets = () => {
    const grid = $('[data-create-presets]');
    const tmpl = $('[data-create-template]').value;
    showPresets(grid, PRESETS.map(([name, key, detail]) => `<button type="button" class="create-preset ${tmpl === key ? 'is-active' : ''}" data-template-preset="${key}"><span class="preset-glyph">${key === 'blank' ? '▦' : key === 'groove' ? '♫' : '♩'}</span><strong>${name}</strong><small>${detail}</small></button>`).join(''));
    grid.querySelectorAll('[data-template-preset]').forEach(btn => btn.addEventListener('click', () => {
      $('[data-create-template]').value = btn.dataset.templatePreset;
      renderPresets(); updateCreateSummary();
    }));
  };
  const updateCreateSummary = () => {
    const tmpl = $('[data-create-template]').value;
    $('[data-create-summary]').textContent = tmpl === 'blank' ? 'Empty timeline, ready for your tracks' : tmpl === 'groove' ? 'One generated groove track, 4 seconds, stereo' : 'One generated tones track, 4 seconds, stereo';
  };
  const createDialog = makeDialog(dialog, { closer: '[data-create-close]', first: '[data-create-name]', submit: '[data-create-go]' });
  const openCreateDialog = () => { renderPresets(); updateCreateSummary(); createDialog.open(); };
  const closeCreateDialog = createDialog.close;
  $('[data-create-open]').addEventListener('click', openCreateDialog);
  const showCreateTab = tab => {
    host.querySelectorAll('[data-create-tab]').forEach(btn => btn.setAttribute('aria-selected', String(btn.dataset.createTab === tab)));
    if (tab === 'blank') $('[data-create-template]').value = 'blank';
    $('[data-create-presets]').style.display = tab === 'blank' ? 'none' : '';
    renderPresets(); updateCreateSummary();
  };
  host.querySelectorAll('[data-create-tab]').forEach(btn => btn.addEventListener('click', () => showCreateTab(btn.dataset.createTab)));
  $('[data-create-template]').addEventListener('change', ({ target }) => {
    if (target.value === 'blank') { renderPresets(); updateCreateSummary(); } else showCreateTab('templates');
  });
  $('[data-create-go]').addEventListener('click', async () => {
    const tmpl = $('[data-create-template]').value;
    const name = $('[data-create-name]').value.trim() || 'Untitled mix';
    finishTyping();
    const unreadNote = stopReading('Creating the project…'), { signal } = reading;
    autosave.startNew();
    projectName = name;
    tracks = [];
    selected = -1;
    loading = null;
    expected = [];
    setMaster();
    setWindow('auto');
    emptied();
    $('[data-export-name]').value = slug(name, { fallback: 'mixdown' });
    renderTrackList();
    syncTrackFields(null);
    history.reset();
    let failed = false;
    if (tmpl !== 'blank') {
      const sound = await generateBuffer(tmpl).catch(() => null);
      if (signal.aborted) return; // another project was created or opened, or the Studio was left
      failed = !sound;
      if (sound) {
        const own = newTrack(tmpl === 'groove' ? 'Demo groove' : 'Test tones', sound), isFirst = !tracks.length;
        // What the user has added meanwhile stays a step of its own.
        addTracks([own], isFirst ? '' : 'Add template');
        if (isFirst) history.reset();
      }
    }
    closeCreateDialog();
    opened(`Created project "${name}"${failed ? ' without its template, because this browser could not make the sound. The project has no tracks yet' : ''}.${unreadNote}`);
  });
  $('[data-create-open-tracks]').addEventListener('click', () => { closeCreateDialog(); $('[data-add-tracks]')?.click(); });
  const shortcuts = bindShortcuts(host, [
    { keys: 'Space', label: 'Play or stop', hold: false, run: () => { if (playing || preparing) stopPlayback(); else startPlayback(); } },
    { keys: 'V', label: 'Select tool', run: () => openAudioTool('select') },
    { keys: 'E', label: 'EQ', run: () => openAudioTool('eq') },
    { keys: 'F', label: 'Fades', run: () => openAudioTool('fades') },
    { keys: 'M', label: 'Mute the track', run: () => toggleTrack('mute') },
    { keys: 'S', label: 'Solo the track', run: () => toggleTrack('solo') },
    // The fields of a new project are no part of what can be undone.
    ...undoKeys(undo, redo, { inFields: field => !dialog.contains(field) }),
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
    else if (act.startsWith('exp:')) exportMix(act.slice(4).toUpperCase());
    else if (act === 'undo') undo();
    else if (act === 'redo') redo();
    else if (act === 'dup') duplicateTrack(selected);
    else if (act === 'del') deleteTrack(selected);
    else if (act === 'mute') toggleTrack('mute');
    else if (act === 'solo') toggleTrack('solo');
    else if (act === 'reverse') toggleTrack('reverse');
    else if (act === 'eq-reset') resetEq();
    else if (act === 'play') startPlayback();
    else if (act === 'stop') stopPlayback();
    else if (act === 'normalize') setNormalize(!normalize);
    else if (act.startsWith('view:')) showWindow(act.slice(5));
    else if (act === 'shortcuts') say(shortcuts.text());
    else if (act === 'about') say('Audio Studio: multitrack mixing with trim, EQ, fades, normalize, and WAV or MP3 export, entirely in your browser. Files never leave this device.');
  };
  bindMenus($('[data-menubar]'), runMenuAction);
  setAudioTool('select');
  history.reset();
  renderTrackList();
  syncTrackFields(null);
  drawMeter(0);
  return Object.assign(() => {
    autosave.close();
    left = true;
    reading.abort();
    endAsking();
    shortcuts.dispose();
    controller?.abort();
    stopPlayback();
    if (recording) endRecording(); // This turns the microphone off as well.
    actx?.close();
    links.clear();
  }, { restored: autosave.restore() });
}
